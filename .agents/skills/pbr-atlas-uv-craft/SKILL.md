---
name: pbr-atlas-uv-craft
description: Endfield-grade 2.5D/3D PBR texture atlas compilation (albedo, bump, roughness, emissive), explicit Three.js UV mapping, organic loft/visor sculpting, opinionated division liveries, and anti-tiling macro/micro terrain splatting. Use whenever creating or refining 3D game meshes, characters, buildings, terrain shaders, or texture atlases.
---

# PBR Texture Atlas, UV Mapping & Opinionated 3D Art Direction

Use this skill whenever building or refining 3D/2.5D web games, procedural Three.js assets, facilities, characters, creatures, or terrain so visuals feel rich, grounded, tactile, and immediately readable rather than flat untextured primitives or monotonous tiled images.

---

## 1. Core Doctrine: Compiled PBR Atlases + Explicit UV Mapping (Never Raw Repeating Images)

1. **Never slap raw `generate_image` outputs onto `BoxGeometry` with naive `RepeatWrapping`**:
   - Raw AI-generated images are rarely seamlessly tileable, have inconsistent value ranges, and produce obvious plaid seams or noisy visual soup when tiled across terrain or walls.
2. **Compile Dedicated Multi-Cell PBR Atlases (`albedo`, `bump`, `roughness`, `emissive`)**:
   - Generate purposeful, orthographic, shadow-free material swatches or trim panels via `generate_image`, then pack them via `scripts/compile_pbr_atlas.py` into power-of-two atlases (e.g., `4096×2048` `8×4` 32-cell Facility Atlas, `2048×2048` `4×4` 16-cell Character Atlas, `2048×2048` `2×2` Biome Atlas).
   - **Edge-Extruded Mipmap Gutters (`PAD = 24..26px`)**: Resize each source cell into `(CELL - 2*PAD)` and extrude its 1px border outward by `PAD` pixels on all 4 sides. Map UVs strictly inside the inner frame (`[col*CELL + PAD, (col+1)*CELL - PAD]`) so GPU trilinear mipmaps and `anisotropy = 8` never bleed across neighbor cells.
   - **Per-Cell Horizontal Margin Overrides (`uPad`)**: If an AI-generated swatch has decorative side borders wider than `PAD` (e.g., a frame around scales or twill), override `uPad` (e.g., `48–74px`) in your UV rect helper so seam crests (`fu = 0` or `1`) stay 100% inside pure material detail.
   - **Color Space Discipline**:
     - `albedo` and `emissive`: `THREE.SRGBColorSpace`
     - `bump` and `roughness`: Linear (`THREE.NoColorSpace`)

---

## 2. Anti-Monotony Color & Material Architecture

### A. Opinionated Functional Division Liveries (Structures & Props)
Never paint every structure in the same dark grey + orange hazard stripe. Assign every asset family to a distinct **industrial division livery** with clear roughness/metalness contrast so players identify any silhouette in `< 0.25s` at both oblique (`45°–50°`) and top-down (`80°–85°`) camera angles:
- **Command & Protocol**: Warm Ceramic-Ivory (`#e5dfd3`), Charcoal-Obsidian, Brushed Brass & Signal Gold.
- **Extraction & Foundry**: Weathered Burnt-Terracotta Corten Steel (`#9c4a2d`), Heavy Cast Iron & Safety-Yellow, with **recipe-reactive roof/core indicators** (e.g., amber for smelting, icy sky-cyan for crystal crushing, emerald for bio-weaving).
- **Precision CNC & Logistics**: Prussian Petrol-Cobalt Steel (`#1e3a5f`), Brushed Titanium & Sky-Cyan telemetry.
- **Hydro-Botanical / Life-Support**: Celadon-Jade & Seafoam-Teal Enamel (`#2a6f68`), Brass manifolds, and clear refractive glass (`opacity <= 0.26`, `depthWrite: false`) framing unobstructed bioluminescent interiors.
- **High-Voltage & Frontier Defense**: Matte Ballistic Carbon-Black (`#171b22`), Vermilion-Volt chevrons & Wound Copper coils.
- **Avoid Purple-on-Dark Clichés**: Use obsidian + molten crimson/amber (`#dc2626` / `#fb7185`) for corruption/hostiles and crisp sky-cyan (`#38bdf8`) / emerald (`#34d399`) / gold (`#fbbf24`) for clean tech telemetry.

### B. 75% Calm Negative Space / 25% Focal Detail Rule (Anti-Tiling Biomes)
- High-frequency textures tiled everywhere create exhausting visual noise that drowns out characters and belts.
- Pair a **Calm Negative-Space Macro-Biome Atlas** (velvety volcanic silt, broad wind-swept sand drifts, smooth dark alpine slate) covering **70–80%** of open ground with a **Focal Accent Biome Atlas** (cracked basalt strata, rocky outcrops, glowing Aether ley-lines) concentrated around cliffs, craters, and landmarks (**20–30%**).
- **4-Offset Variance-Preserving Toroidal Seam Synthesis**: When making continuous ground tiles seamless, never use a naive linear 50/50 cross-fade (`w1 + w2 = 1`), which cuts texture variance in half (`0.5 * σ²`) and creates blurry grid bands. Always normalize fluctuations by `sqrt(w1² + w2² + ...)` around the mean (implemented in `scripts/compile_pbr_atlas.py`) and sample dual world-space scales (`0.085` macro + `0.021` rotated FBM micro) in the terrain shader.

---

## 3. Procedural Three.js UV & Organic Sculpting Patterns

### A. Per-Face Box & Cylinder Atlas Mapping
- Map each box face (`+X, -X, +Y, -Y, +Z, -Z`) to purposeful atlas cells (`roof_deck` on `+Y`, `panel_louver` / `livery_wall` on sides, `foundation_apron` on plinths).
- On cylinders/octagons (`createUvCylinderGeometry`), ensure `radialSegments` is an **exact integer multiple** of `circumferencePanels` (e.g., `24` segs / `8` panels) so the seam vertex lands on a panel boundary without backwards single-triangle UV wrap.

### B. Sculpted Anatomical & Carapace Lofts (`createSculptedLoftGeometry`)
- Build character limbs, torsos, boots, helmets, and creature carapaces from multi-ring elliptical lofts (`{ t, rx, rz, oy, oz }`) rather than boxes/spheres.
- **Critical Apex Rule**: Never terminate an upward-facing dome, helmet, or carapace ring at a wide radius (e.g., `{ t: 1.0, rx: 0.24 }`) — closing that ring creates a flat horizontal polygon disc (`normal = (0, +1, 0)`) that glares chalky grey under directional sunlight! Always taper the final 2–3 rings smoothly down to `rx, rz <= 0.012` for continuous smooth vertex normals across the crown.

### C. Doubly-Curved Visors, Cuirasses & `'ZYX'` Deltoid Pauldrons
- Use spherical/cylindrical patch builders (`createCurvedVisorGeometry` facing local `+Z`) for OLED visors, chest cuirasses, upturned coat collars, and shoulder pauldrons.
- **Critical Euler Order Rule for Left/Right Shoulder Pauldrons**:
  - Never use Three.js default `'XYZ'` Euler order (`rotation.set(0, sx * 1.5, sx * -0.32)`) on a `+Z`-facing curved dome — `Rz` runs in-plane before `Ry`, twisting horizontal width into vertical bat-ears while leaving the outward normal flat horizontal!
  - Always use intrinsic **`'ZYX'`** order:
    ```ts
    pauldron.rotation.set(0, sx * Math.PI * 0.5, sx * 0.48, 'ZYX');
    ```
    Here `Ry(±90°)` first turns `+Z -> ±X` over the deltoid, and `Rz(±0.48)` then arches the normal smoothly upward-and-outward `(±cos θ, +sin θ, 0)` while tucking the top edge toward the neck.

### D. Calibrated HDR Bloom (`UnrealBloomPass`)
- Set bloom `threshold >= 1.22` and subtle `strength ~ 0.14–0.18` with `ACESFilmicToneMapping`. Keep painted ivory, sand, snow, and UI surfaces below `1.0` so they stay razor-sharp, while true emissives (`emissiveIntensity >= 1.35`) produce a clean halo.

---

## 4. 5-Layer Factorio 2.5D Isometric Sprite + 3D Shadow Layering

When aiming for a gritty *Factorio*-style 2.5D aesthetic ("intricate 2D isometric machine art + real 3D shadows & curved 3D logistics"), use a strict **5-pass vertical and render-order architecture** paired with a **near-orthographic telephoto lens** (`FOV = 24°–26°`, `48°` isometric pitch) and a **grazing `25°–28°` NW->SE sun**:

1. **Layer 1 — Ground Integration Patch (`sootSkirt` + Chamfered Pad + Directional 3D Port Cowls)**:
   - Place a soft radial-feathered grime/soot skirt (`depthWrite: false, polygonOffset`) beneath a recessed dark gunmetal plinth (`w - 0.24`), and attach **true 3D riveted-steel directional input/output port cowls** that rotate with `b.dir` while keeping the 2.5D sprite's NW->SE lighting fixed (`root.rotation.y = 0`).
2. **Layer 2 — Organic Curved/Banked/Sloped 3D Roller-Belts & Cargo**:
   - Build continuous Catmull-Rom / cubic spline roller-belt corridors (`resolveBeltShapeSpec`) that bend around `90°` turns, climb ramps smoothly, and carry 3D cargo items (`castShadow = true, receiveShadow = true`) cleanly into Layer 1's 3D port cowls.
3. **Layer 3 — Non-Stacking `4096×4096` Pixel-Exact 3D Shadow-Caster Proxies (`customDepthMaterial`)**:
   - **Critical Three.js `WebGLShadowMap` Gotcha**: Setting `depthWrite: false` on an invisible proxy mesh's main material causes `WebGLShadowMap` to copy `depthWrite = false` onto its internal shadow-depth material, producing **zero** shadows!
   - Instead, pair a color-invisible main material (`transparent: true, opacity: 0, colorWrite: false, depthWrite: false, map: spriteAtlas, alphaTest: 0.42`) with an explicit `mesh.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: spriteAtlas, alphaTest: 0.42, side: THREE.DoubleSide })` tilted perpendicular to the sun vector. Because Three.js shadow maps record minimum depth (`min(z)`), combining a recessed solid core proxy with a sprite-silhouette alpha card casts razor-sharp lattice/chimney/pipe shadows across terrain, belts, and characters with **zero shadow double-darkening**.
4. **Layer 4 — Halo-Free RGBA Isometric 2.5D Sprite Body + Hybrid 3D Lattice Poles**:
   - Extract sprites onto transparent RGBA atlases via outer border flood-fill + `1px` edge-color dilation (`alphaTest: 0.42`, `receiveShadow: false`, skyward normal `(0, 1, 0)`) so zero white/grey halos appear and self-shadows never double-darken painted shading.
   - Pair with a compact grounded 3D roof core for `84°` top-down readability, and keep tall open-truss power poles (`relay_pylon`) as **true 3D tapered dark-steel lattice geometry** so overhead copper catenary cables stay locked to insulator cross-arms at every camera pitch.
5. **Layer 5 — Soft Multi-Lobe 2D Smoke/Steam Billboards & Micro Status Diodes**:
   - Never use solid 3D spheres for factory smoke (they read as snowballs). Render camera-facing 2D quads mapped with a multi-lobe FBM alpha-feathered puff texture (`depthWrite: false`) drifting with wind shear and per-instance fade, paired with tiny (`<= 0.035m`) status LEDs.

---

## 5. Bundled Atlas Compiler Scripts

- `scripts/compile_pbr_atlas.py`: Synthesizes variance-preserving seamless tiles and compiles `albedo`, `bump`, `roughness`, and `emissive` JPEG/PNG atlases with edge-extruded mipmap gutters.
- `scripts/compile_factorio_sprites.py <artifact_dir> <public/textures>`: Flood-fills studio backgrounds (with per-icon `allow_enclosed_holes` control so truss cutouts clear cleanly while bright metallic highlights stay intact), unmixes anti-aliased white fringes, dilates edge RGBs, and compiles halo-free RGBA 2.5D isometric sprite & 2D inventory icon atlases.


