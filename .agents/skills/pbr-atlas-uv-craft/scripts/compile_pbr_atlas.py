#!/usr/bin/env python3
"""
Reusable Multi-Channel PBR Texture Atlas Compiler (`albedo`, `bump`, `roughness`, `emissive`)
with Edge-Extruded Mipmap Gutters and 4-Offset Variance-Preserving Seamless Toroidal Synthesis.

Usage example as a library or CLI:
  python3 compile_pbr_atlas.py --manifest atlas_manifest.json --out-dir public/textures/atlases --name facility_atlas
"""
from __future__ import annotations

import argparse
import json
import os
from typing import Any
import numpy as np
from PIL import Image, ImageFilter


def make_variance_preserving_seamless(img: Image.Image, crop_margin_frac: float = 0.06) -> Image.Image:
    """
    Converts a raw generated texture swatch into a seamless tileable texture WITHOUT
    blurry cross-fade bands by normalizing 4-offset raised-cosine weights by sqrt(sum(w_i^2)).
    """
    arr = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = arr.shape
    mx = int(w * crop_margin_frac)
    my = int(h * crop_margin_frac)
    if mx > 0 and my > 0:
        arr = arr[my : h - my, mx : w - mx]
        arr = np.asarray(
            Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8)).resize((w, h), Image.Resampling.LANCZOS),
            dtype=np.float32,
        )

    mean_color = arr.mean(axis=(0, 1), keepdims=True)
    delta = arr - mean_color

    u = np.linspace(0.0, 1.0, w, endpoint=False, dtype=np.float32)[None, :, None]
    v = np.linspace(0.0, 1.0, h, endpoint=False, dtype=np.float32)[:, None, None]

    wx0 = 0.5 - 0.5 * np.cos(2.0 * np.pi * u)
    wy0 = 0.5 - 0.5 * np.cos(2.0 * np.pi * v)
    wx1 = 0.5 - 0.5 * np.cos(2.0 * np.pi * ((u + 0.5) % 1.0))
    wy1 = 0.5 - 0.5 * np.cos(2.0 * np.pi * ((v + 0.5) % 1.0))

    w00 = wx0 * wy0
    w10 = wx1 * wy0
    w01 = wx0 * wy1
    w11 = wx1 * wy1

    d00 = delta
    d10 = np.roll(delta, shift=w // 2, axis=1)
    d01 = np.roll(delta, shift=h // 2, axis=0)
    d11 = np.roll(delta, shift=(h // 2, w // 2), axis=(0, 1))

    norm = np.sqrt(w00**2 + w10**2 + w01**2 + w11**2 + 1e-6)
    blended = mean_color + (w00 * d00 + w10 * d10 + w01 * d01 + w11 * d11) / norm
    return Image.fromarray(np.clip(blended, 0, 255).astype(np.uint8))


def pack_padded_cell(img: Image.Image, cell_size: int = 512, pad: int = 26) -> Image.Image:
    """Packs an image into `cell_size x cell_size` with `pad` pixels of edge-extruded mipmap gutter."""
    inner = cell_size - 2 * pad
    resized = np.asarray(img.convert("RGB").resize((inner, inner), Image.Resampling.LANCZOS), dtype=np.uint8)
    padded = np.pad(resized, ((pad, pad), (pad, pad), (0, 0)), mode="edge")
    return Image.fromarray(padded)


def derive_pbr_channels(
    albedo_rgb: np.ndarray,
    rough_base: float = 0.58,
    rough_contrast: float = 0.28,
    emissive_mode: str = "none",
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Derives grayscale bump, roughness, and RGB emissive maps from an RGB cell array [0..255]."""
    rgb = albedo_rgb.astype(np.float32) / 255.0
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    luma = 0.299 * r + 0.587 * g + 0.114 * b

    # High-pass micro-relief + broad luminance height for crisp bump normals
    blur = np.asarray(
        Image.fromarray((luma * 255.0).astype(np.uint8)).filter(ImageFilter.GaussianBlur(radius=3.0)),
        dtype=np.float32,
    ) / 255.0
    detail = luma - blur
    bump = np.clip(0.5 + detail * 2.2 + (luma - 0.5) * 0.35, 0.0, 1.0)

    # Roughness: recessed dark seams rougher, raised bright metallic/ceramic facets smoother
    rough = np.clip(rough_base - (luma - 0.5) * rough_contrast - detail * 0.25, 0.08, 0.96)

    # Selective emissive extraction
    emissive = np.zeros_like(rgb)
    if emissive_mode == "cyan_amber":
        sat = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
        mask = np.clip((luma - 0.48) * 3.0, 0.0, 1.0) * np.clip((sat - 0.28) * 3.2, 0.0, 1.0)
        emissive = rgb * mask[..., None] * 1.25
    elif emissive_mode == "molten":
        warm = np.clip((r - b * 1.15 - 0.22) * 2.8, 0.0, 1.0) * np.clip((luma - 0.24) * 2.5, 0.0, 1.0)
        emissive = rgb * warm[..., None] * 1.35

    return (
        (bump * 255.0).astype(np.uint8),
        (rough * 255.0).astype(np.uint8),
        (np.clip(emissive, 0.0, 1.0) * 255.0).astype(np.uint8),
    )


def compile_atlas(manifest: dict[str, Any], out_dir: str, name: str) -> None:
    cols = int(manifest["cols"])
    rows = int(manifest["rows"])
    cell_size = int(manifest.get("cellSize", 512))
    pad = int(manifest.get("pad", 26))

    atlas_w = cols * cell_size
    atlas_h = rows * cell_size
    albedo_atlas = np.zeros((atlas_h, atlas_w, 3), dtype=np.uint8)
    bump_atlas = np.full((atlas_h, atlas_w), 128, dtype=np.uint8)
    rough_atlas = np.full((atlas_h, atlas_w), 148, dtype=np.uint8)
    emissive_atlas = np.zeros((atlas_h, atlas_w, 3), dtype=np.uint8)

    for entry in manifest["cells"]:
        col, row = int(entry["col"]), int(entry["row"])
        src = Image.open(entry["path"]).convert("RGB")
        if entry.get("seamless", False):
            src = make_variance_preserving_seamless(src)
        cell_img = pack_padded_cell(src, cell_size=cell_size, pad=pad)
        cell_np = np.asarray(cell_img, dtype=np.uint8)
        bump_np, rough_np, emis_np = derive_pbr_channels(
            cell_np,
            rough_base=float(entry.get("roughBase", 0.56)),
            rough_contrast=float(entry.get("roughContrast", 0.28)),
            emissive_mode=str(entry.get("emissiveMode", "none")),
        )
        y0, y1 = row * cell_size, (row + 1) * cell_size
        x0, x1 = col * cell_size, (col + 1) * cell_size
        albedo_atlas[y0:y1, x0:x1] = cell_np
        bump_atlas[y0:y1, x0:x1] = bump_np
        rough_atlas[y0:y1, x0:x1] = rough_np
        emissive_atlas[y0:y1, x0:x1] = emis_np

    os.makedirs(out_dir, exist_ok=True)
    Image.fromarray(albedo_atlas).save(os.path.join(out_dir, f"{name}_albedo.jpg"), "JPEG", quality=92, optimize=True)
    Image.fromarray(bump_atlas).save(os.path.join(out_dir, f"{name}_bump.jpg"), "JPEG", quality=90, optimize=True)
    Image.fromarray(rough_atlas).save(os.path.join(out_dir, f"{name}_roughness.jpg"), "JPEG", quality=90, optimize=True)
    Image.fromarray(emissive_atlas).save(os.path.join(out_dir, f"{name}_emissive.jpg"), "JPEG", quality=90, optimize=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Compile multi-channel PBR texture atlas")
    parser.add_argument("--manifest", required=True, help="JSON manifest path")
    parser.add_argument("--out-dir", required=True, help="Output directory")
    parser.add_argument("--name", required=True, help="Atlas prefix name")
    args = parser.parse_args()
    with open(args.manifest, "r", encoding="utf-8") as f:
        compile_atlas(json.load(f), args.out_dir, args.name)
