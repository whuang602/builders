#!/usr/bin/env python3
"""
Compiles halo-free RGBA Factorio-style 2.5D Isometric Machine Sprites, 2D Inventory Icons,
Factorio Single-Lane Roller Belt Tread, and Earthy Industrial Ground into `public/textures/`.
"""
from __future__ import annotations

from collections import deque
import glob
import json
import os
import numpy as np
from PIL import Image, ImageFilter

import sys
ART_DIR = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("ART_DIR", ".")
PUB_TEX = sys.argv[2] if len(sys.argv) > 2 else os.environ.get("PUB_TEX", "public/textures")


def find_art(prefix: str) -> str:
    matches = sorted(glob.glob(os.path.join(ART_DIR, f"{prefix}_*.jpg")) + glob.glob(os.path.join(ART_DIR, f"{prefix}_*.png")))
    if not matches:
        raise FileNotFoundError(f"Missing generated artifact for prefix: {prefix}")
    return matches[-1]


def extract_halo_free_rgba(
    img: Image.Image,
    strip_floor_shadow: bool = True,
    allow_enclosed_holes: bool = True,
) -> Image.Image:
    """
    Flood-fills exterior #FFFFFF background (and optional neutral studio cast-shadows),
    unmixes white from anti-aliased edge pixels, and dilates nearest opaque foreground RGB
    into transparent border texels so WebGL bilinear filtering has ZERO white halo!
    """
    rgb = np.asarray(img.convert("RGB"), dtype=np.float32)
    h, w, _ = rgb.shape
    luma = 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]
    chroma = rgb.max(axis=-1) - rgb.min(axis=-1)

    # Studio background + neutral cast shadow + pale white-backed glow halo criterion:
    # Pure white is luma > 224, chroma < 26. Studio floor shadow / truss backdrop grey is neutral (luma > 142, chroma < 14).
    # Pale white-washed glow halo on white studio bg has very high luma (> 218) and moderate cyan/green bleed (chroma < 62).
    if strip_floor_shadow:
        bg_cand = (
            ((luma > 224.0) & (chroma < 28.0))
            | ((luma > 142.0) & (chroma < 13.5))
            | ((luma > 226.0) & (chroma < 64.0) & (rgb[..., 2] > 220.0))
        )
    else:
        bg_cand = (luma > 226.0) & (chroma < 28.0)

    visited = np.zeros((h, w), dtype=bool)
    q: deque[tuple[int, int]] = deque()

    for x in range(w):
        if bg_cand[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if bg_cand[h - 1, x]:
            visited[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if bg_cand[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if bg_cand[y, w - 1] and not visited[y, w - 1]:
            visited[y, w - 1] = True
            q.append((y, w - 1))

    # Seed enclosed interior studio background holes (including shaded grey-white triangles inside steel lattice trusses!)
    max_chroma_local = np.asarray(
        Image.fromarray(np.clip(chroma, 0, 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(size=13)),
        dtype=np.float32,
    )
    if allow_enclosed_holes:
        enclosed_white_seeds = (luma > 192.0) & (chroma < 17.0) & (max_chroma_local < 70.0)
        seed_ys, seed_xs = np.where(enclosed_white_seeds & (~visited))
        for sy, sx in zip(seed_ys.tolist(), seed_xs.tolist()):
            visited[sy, sx] = True
            q.append((sy, sx))

    # Flood-fill from both exterior borders AND enclosed truss hole seeds through neutral white/light-grey pixels
    hole_cand = (luma > 176.0) & (chroma < 20.0) & (max_chroma_local < 76.0)
    while q:
        cy, cx = q.popleft()
        for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx]:
                if bg_cand[ny, nx] or (allow_enclosed_holes and hole_cand[ny, nx]):
                    visited[ny, nx] = True
                    q.append((ny, nx))

    # Compute smooth anti-aliased alpha along the 2px exterior boundary band
    alpha = np.where(visited, 0.0, 1.0).astype(np.float32)

    # Dilate `visited` by 2px to locate boundary edge pixels that blended with white
    bg_dil1 = visited.copy()
    for _ in range(2):
        step_dil = bg_dil1.copy()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            shifted = np.zeros_like(visited)
            sy0, sy1 = max(0, dy), h + min(0, dy)
            sx0, sx1 = max(0, dx), w + min(0, dx)
            shifted[sy0:sy1, sx0:sx1] = bg_dil1[sy0 - dy : sy1 - dy, sx0 - dx : sx1 - dx]
            step_dil |= shifted
        bg_dil1 = step_dil

    edge_band = bg_dil1 & (~visited)
    white_dist = np.sqrt(((255.0 - rgb) ** 2).mean(axis=-1))
    edge_alpha = np.clip((white_dist - 22.0) / 68.0, 0.0, 1.0)
    alpha = np.where(edge_band, np.minimum(alpha, edge_alpha), alpha)

    # Unmix white background contribution from semi-transparent edge pixels
    clean_rgb = rgb.copy()
    semi = (alpha > 0.02) & (alpha < 0.99)
    a_exp = alpha[..., None]
    unmixed = (rgb - (1.0 - a_exp) * 255.0) / np.maximum(a_exp, 0.22)
    clean_rgb = np.where(semi[..., None], np.clip(unmixed, 0.0, 255.0), clean_rgb)

    # CRITICAL ZERO-HALO STEP:
    # Propagate opaque (alpha >= 0.85) interior RGB outward 8 iterations into semi-transparent & alpha=0
    # border texels so bilinear/trilinear GPU sampling NEVER blends against white!
    solid_mask = alpha >= 0.85
    bleed_rgb = clean_rgb.copy()
    known = solid_mask.copy()
    for _ in range(8):
        acc = np.zeros_like(bleed_rgb)
        cnt = np.zeros((h, w, 1), dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            k_shift = np.zeros_like(known)
            rgb_shift = np.zeros_like(bleed_rgb)
            sy0, sy1 = max(0, dy), h + min(0, dy)
            sx0, sx1 = max(0, dx), w + min(0, dx)
            k_shift[sy0:sy1, sx0:sx1] = known[sy0 - dy : sy1 - dy, sx0 - dx : sx1 - dx]
            rgb_shift[sy0:sy1, sx0:sx1] = bleed_rgb[sy0 - dy : sy1 - dy, sx0 - dx : sx1 - dx]
            m = k_shift[..., None].astype(np.float32)
            acc += rgb_shift * m
            cnt += m
        newly_filled = (~known) & (cnt[..., 0] > 0)
        bleed_rgb = np.where(newly_filled[..., None], acc / np.maximum(cnt, 1.0), bleed_rgb)
        known |= newly_filled

    # Use bleed_rgb on transparent & faint-edge pixels so edges stay rich dark metal!
    final_rgb = np.where((alpha < 0.85)[..., None], bleed_rgb, clean_rgb)
    rgba = np.concatenate([np.clip(final_rgb, 0, 255).astype(np.uint8), (np.clip(alpha, 0, 1) * 255.0).astype(np.uint8)[..., None]], axis=-1)
    return Image.fromarray(rgba, mode="RGBA")


def pack_sprite_cell(rgba_img: Image.Image, cell_size: int = 640, pad: int = 20, bottom_align: bool = True) -> tuple[Image.Image, dict]:
    arr = np.asarray(rgba_img, dtype=np.uint8)
    ys, xs = np.where(arr[..., 3] > 16)
    if len(xs) == 0:
        return Image.new("RGBA", (cell_size, cell_size), (0, 0, 0, 0)), {"aspect": 1.0}
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = rgba_img.crop((x0, y0, x1, y1))
    cw, ch = cropped.size
    inner = cell_size - 2 * pad
    scale = min(inner / max(1, cw), inner / max(1, ch))
    nw = max(1, int(round(cw * scale)))
    nh = max(1, int(round(ch * scale)))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (cell_size, cell_size), (0, 0, 0, 0))
    px = (cell_size - nw) // 2
    py = (cell_size - pad - nh) if bottom_align else ((cell_size - nh) // 2)
    canvas.paste(resized, (px, py))
    return canvas, {"wFrac": nw / inner, "hFrac": nh / inner, "aspect": cw / max(1, ch)}


def split_2x2_icon_sheet(path: str) -> list[Image.Image]:
    """Splits a 2x2 icon sheet on #FFFFFF while painting out any central divider lines."""
    im = Image.open(path).convert("RGB")
    arr = np.asarray(im, dtype=np.uint8).copy()
    h, w, _ = arr.shape
    mid_x, mid_y = w // 2, h // 2
    band = max(10, int(w * 0.018))
    arr[mid_y - band : mid_y + band, :, :] = 255
    arr[:, mid_x - band : mid_x + band, :] = 255
    arr[:8, :, :] = 255
    arr[-8:, :, :] = 255
    arr[:, :8, :] = 255
    arr[:, -8:, :] = 255
    clean = Image.fromarray(arr)
    return [
        clean.crop((0, 0, mid_x, mid_y)),
        clean.crop((mid_x, 0, w, mid_y)),
        clean.crop((0, mid_y, mid_x, h)),
        clean.crop((mid_x, mid_y, w, h)),
    ]


def make_vertical_seamless_belt(img: Image.Image, out_size: int = 512) -> tuple[Image.Image, Image.Image]:
    """Ensures vertical top-to-bottom seamlessness on single-lane Factorio roller belt + bump map."""
    im = img.convert("RGB").resize((out_size, out_size), Image.Resampling.LANCZOS)
    arr = np.asarray(im, dtype=np.float32)
    # Subtle raised-cosine blend ONLY across the top/bottom 10% seam band with variance preservation
    band = int(out_size * 0.10)
    rolled = np.roll(arr, shift=out_size // 2, axis=0)
    mean = arr.mean(axis=(0, 1), keepdims=True)
    out = arr.copy()
    for i in range(band):
        t = (i + 0.5) / band  # 0 at edge -> 1 inside
        w_main = 0.5 - 0.5 * np.cos(np.pi * t)
        w_alt = 1.0 - w_main
        norm = np.sqrt(w_main**2 + w_alt**2)
        for y in (i, out_size - 1 - i):
            out[y] = mean[0] + (w_main * (arr[y] - mean[0]) + w_alt * (rolled[y] - mean[0])) / norm
    albedo = Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
    luma = (0.299 * out[..., 0] + 0.587 * out[..., 1] + 0.114 * out[..., 2]) / 255.0
    blur = np.asarray(Image.fromarray((luma * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2.5)), dtype=np.float32) / 255.0
    bump = np.clip(0.5 + (luma - blur) * 2.4 + (luma - 0.5) * 0.3, 0.0, 1.0)
    bump_img = Image.fromarray((bump * 255).astype(np.uint8))
    return albedo, bump_img


def main() -> None:
    os.makedirs(os.path.join(PUB_TEX, "atlases"), exist_ok=True)

    # 1. Compile 4x4 (2560x2560, 640px/cell) Factorio 2.5D Isometric Sprite Atlas (RGBA PNG + Emissive JPG)
    sprite_defs = [
        ("anchor_core", "fac_command_hub", (0, 0)),
        ("mining_rig", "fac_mining_drill", (1, 0)),
        ("refiner", "fac_blast_smelter", (2, 0)),
        ("assembler", "fac_assembler_mk1", (3, 0)),
        ("thermal_bank", "fac_boiler_generator", (0, 1)),
        ("planter", "fac_bio_greenhouse", (1, 1)),
        ("pulse_turret", "fac_autocannon_turret", (2, 1)),
        ("relay_pylon", "fac_power_pole_clean", (3, 1)),
        ("splitter", "fac_splitter_unit", (0, 2)),
        ("merger", "fac_merger_unit", (1, 2)),
        ("belt_bridge", "fac_belt_bridge_overpass", (2, 2)),
        ("stash_port", "fac_logistics_chest", (3, 2)),
        ("outpost_alpha", "fac_outpost_station", (0, 3)),
        ("orbital_spire", "fac_rocket_silo", (1, 3)),
        ("alien_nest", "fac_alien_spawner", (2, 3)),
    ]

    cell_sz = 640
    pad = 20
    sprite_atlas = Image.new("RGBA", (cell_sz * 4, cell_sz * 4), (0, 0, 0, 0))
    emissive_atlas = np.zeros((cell_sz * 4, cell_sz * 4, 3), dtype=np.uint8)
    sprite_meta: dict[str, dict] = {}
    extracted_building_rgba: dict[str, Image.Image] = {}

    for key, prefix, (col, row) in sprite_defs:
        raw = Image.open(find_art(prefix))
        rgba = extract_halo_free_rgba(raw, strip_floor_shadow=True)
        extracted_building_rgba[key] = rgba
        cell_img, meta = pack_sprite_cell(rgba, cell_size=cell_sz, pad=pad, bottom_align=True)
        sprite_atlas.paste(cell_img, (col * cell_sz, row * cell_sz))
        sprite_meta[key] = {"col": col, "row": row, **meta}

        # Derive selective emissive glow for furnace hearths, cyan vacuum tubes, emerald flora & alien sacs
        c_np = np.asarray(cell_img, dtype=np.float32) / 255.0
        r, g, b, a = c_np[..., 0], c_np[..., 1], c_np[..., 2], c_np[..., 3]
        luma = 0.299 * r + 0.587 * g + 0.114 * b
        sat = np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b)
        glow_mask = np.clip((luma - 0.42) * 2.8, 0.0, 1.0) * np.clip((sat - 0.34) * 3.4, 0.0, 1.0) * a
        emis_rgb = (np.clip(c_np[..., :3] * glow_mask[..., None] * 1.4, 0.0, 1.0) * 255.0).astype(np.uint8)
        emissive_atlas[row * cell_sz : (row + 1) * cell_sz, col * cell_sz : (col + 1) * cell_sz] = emis_rgb

    sprite_atlas_path = os.path.join(PUB_TEX, "atlases", "factorio_sprites_atlas.png")
    sprite_atlas.save(sprite_atlas_path, "PNG", optimize=True)
    Image.fromarray(emissive_atlas).save(
        os.path.join(PUB_TEX, "atlases", "factorio_sprites_emissive.jpg"), "JPEG", quality=90, optimize=True
    )

    # Save dark-backdrop preview in ART_DIR so we can visually inspect alpha edge cleanliness!
    preview_bg = Image.new("RGBA", sprite_atlas.size, (26, 29, 34, 255))
    preview_bg.alpha_composite(sprite_atlas)
    preview_bg.convert("RGB").resize((1600, 1600), Image.Resampling.LANCZOS).save(
        os.path.join(ART_DIR, "atlas_round5_factorio_sprites.jpg"), "JPEG", quality=92
    )

    # 2. Compile 6x6 (1536x1536, 256px/cell) Factorio 2D Inventory & Tool Icon Atlas (RGBA PNG)
    q_raw = split_2x2_icon_sheet(find_art("fac_icons_raw_plates"))
    q_comp = split_2x2_icon_sheet(find_art("fac_icons_components"))
    q_tools = split_2x2_icon_sheet(find_art("fac_icons_tools_gear"))
    q_proc = split_2x2_icon_sheet(find_art("fac_icons_processed"))
    q_arm = split_2x2_icon_sheet(find_art("fac_icons_armory_bots"))

    icon_entries: list[tuple[str, Image.Image, bool, bool]] = [
        # Items (11)
        ("item:ferrium_ore", q_raw[0], False, False),
        ("item:aether_quartz", q_raw[1], False, False),
        ("item:vita_pod", q_raw[2], False, False),
        ("item:ferrium_plate", q_raw[3], False, False),
        ("item:vita_seed", q_proc[0], False, False),
        ("item:quartz_powder", q_proc[1], False, True),
        ("item:bio_fiber", q_proc[2], False, False),
        ("item:mech_frame", q_comp[0], False, True),
        ("item:power_cell", q_comp[1], False, False),
        ("item:pulse_cartridge", q_comp[2], False, False),
        ("item:stabilizer_core", q_comp[3], False, True),
        # Tools (4)
        ("tool:inspect", q_tools[0], False, True),
        ("tool:demolish", q_tools[1], False, True),
        ("tool:copy_bp", q_tools[2], False, False),
        ("tool:inventory", q_tools[3], False, True),
        # Armory Gear (4)
        ("gear:zipline_harness", q_proc[3], False, True),
        ("gear:exo_boots", q_arm[0], False, False),
        ("gear:build_drone_mk2", q_arm[1], False, True),
        ("gear:arc_carbine", q_arm[2], False, True),
        # Belt icon + All Building Kits (15)
        ("building:belt", q_arm[3], False, False),
        ("building:anchor_core", extracted_building_rgba["anchor_core"], True, False),
        ("building:mining_rig", extracted_building_rgba["mining_rig"], True, False),
        ("building:refiner", extracted_building_rgba["refiner"], True, False),
        ("building:assembler", extracted_building_rgba["assembler"], True, False),
        ("building:thermal_bank", extracted_building_rgba["thermal_bank"], True, False),
        ("building:planter", extracted_building_rgba["planter"], True, False),
        ("building:pulse_turret", extracted_building_rgba["pulse_turret"], True, False),
        ("building:relay_pylon", extracted_building_rgba["relay_pylon"], True, False),
        ("building:splitter", extracted_building_rgba["splitter"], True, False),
        ("building:merger", extracted_building_rgba["merger"], True, False),
        ("building:belt_bridge", extracted_building_rgba["belt_bridge"], True, False),
        ("building:stash_port", extracted_building_rgba["stash_port"], True, False),
        ("building:outpost_alpha", extracted_building_rgba["outpost_alpha"], True, False),
        ("building:orbital_spire", extracted_building_rgba["orbital_spire"], True, False),
    ]

    icon_cell = 256
    icon_cols = 6
    icon_rows = 6
    icon_atlas = Image.new("RGBA", (icon_cell * icon_cols, icon_cell * icon_rows), (0, 0, 0, 0))
    icon_meta: dict[str, tuple[int, int]] = {}

    for idx, (icon_id, src_im, already_rgba, allow_holes) in enumerate(icon_entries):
        col = idx % icon_cols
        row = idx // icon_cols
        rgba = (
            src_im
            if already_rgba
            else extract_halo_free_rgba(src_im, strip_floor_shadow=True, allow_enclosed_holes=allow_holes)
        )
        packed, _ = pack_sprite_cell(rgba, cell_size=icon_cell, pad=12, bottom_align=False)
        icon_atlas.paste(packed, (col * icon_cell, row * icon_cell))
        icon_meta[icon_id] = (col, row)

    icon_atlas.save(os.path.join(PUB_TEX, "atlases", "factorio_icons_atlas.png"), "PNG", optimize=True)
    icon_prev = Image.new("RGBA", icon_atlas.size, (22, 25, 30, 255))
    icon_prev.alpha_composite(icon_atlas)
    icon_prev.convert("RGB").save(os.path.join(ART_DIR, "atlas_round5_factorio_icons.jpg"), "JPEG", quality=92)

    # 3. Update Factorio Single-Lane Roller Belt Tread (`belt_tread.jpg` & `belt_tread_bump.jpg`)
    belt_albedo, belt_bump = make_vertical_seamless_belt(Image.open(find_art("fac_belt_single_lane")), 512)
    belt_albedo.save(os.path.join(PUB_TEX, "belt_tread.jpg"), "JPEG", quality=92, optimize=True)
    belt_bump.save(os.path.join(PUB_TEX, "belt_tread_bump.jpg"), "JPEG", quality=90, optimize=True)

    # 4. Update Safe Basin cell [0,0] of `calm_biome_atlas` with Factorio earthy dirt & gravel!
    calm_path = os.path.join(PUB_TEX, "atlases", "calm_biome_atlas_albedo.jpg")
    calm_bump_path = os.path.join(PUB_TEX, "atlases", "calm_biome_atlas_bump.jpg")
    if os.path.exists(calm_path):
        import sys
        sys.path.insert(0, "/home/antigravity/whuang602/builders/.agents/skills/pbr-atlas-uv-craft/scripts")
        from compile_pbr_atlas import make_variance_preserving_seamless, pack_padded_cell, derive_pbr_channels

        earth_seamless = make_variance_preserving_seamless(Image.open(find_art("fac_ground_earth_gravel")))
        # Darken slightly by 0.78x so bright iron/copper/yellow machines & belts pop with high contrast!
        earth_np = np.clip(np.asarray(earth_seamless, dtype=np.float32) * 0.78, 0, 255).astype(np.uint8)
        earth_cell = pack_padded_cell(Image.fromarray(earth_np), cell_size=1024, pad=48)
        earth_bump, _, _ = derive_pbr_channels(np.asarray(earth_cell), rough_base=0.82, rough_contrast=0.18)

        calm_im = Image.open(calm_path).convert("RGB")
        calm_im.paste(earth_cell, (0, 0))
        calm_im.save(calm_path, "JPEG", quality=92, optimize=True)

        if os.path.exists(calm_bump_path):
            cb_im = Image.open(calm_bump_path).convert("L")
            cb_im.paste(Image.fromarray(earth_bump, mode="L"), (0, 0))
            cb_im.save(calm_bump_path, "JPEG", quality=90, optimize=True)

    print(json.dumps({"sprites": sprite_meta, "iconsCount": len(icon_meta)}, indent=2))


if __name__ == "__main__":
    main()
