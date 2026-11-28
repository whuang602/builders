---
name: strict-3d-visual-vetting
description: Parallel subagent 3D mesh/UI construction and ruthless independent headless WebGL visual vetting workflow. Use whenever building or overhauling 3D meshes, character rigs, shaders, animations, or game HUDs to catch clipping, Euler orientation bugs, UV bleed, floating geometry, and UI clutter before presenting to the user.
---

# Parallel 3D Asset Construction & Zero-Tolerance Visual Vetting

Use this skill whenever creating or refining 3D meshes, character/creature rigs, shaders, VFX, or HUD layouts so defects are systematically caught and fixed before showing screenshots to the user.

---

## 1. Parallel Subagent Architecture (Strict Disjoint File Ownership)

1. **Keep Shared Schemas & Registries in the Lead Agent**:
   - Define shared TypeScript interfaces, UV atlas cell IDs, and asset loaders in the main conversation first.
2. **Dispatch Parallel Builder/Fixer Subagents on Strictly Disjoint Files**:
   - Always pass `Model: 'inherit'` and `Workspace: 'inherit'`.
   - Give each subagent an explicit file allowlist (e.g., Subagent A owns `pioneerRig.ts` + `adaAndDronesRig.ts`; Subagent B owns `corruptionRigs.ts`; Lead owns `ziplineVfx.ts` + `characterAtlas.ts`).
   - Instruct subagents NOT to run `git` or server daemons concurrently; run `npm run build && npm test` once in the lead agent after all parallel subagents report back, then terminate idle subagents via `manage_subagents`.

---

## 2. Fast Headless Chrome SwiftShader WebGL Capture Protocol

Never rely on code inspection alone — Three.js Euler orders, UV seams, bloom thresholds, and cloth clearance must be verified in real WebGL renders:
1. **Launch Headless Chrome with SwiftShader WebGL**:
   - Use `/usr/bin/google-chrome` via Playwright with `--use-gl=angle --use-angle=swiftshader --enable-webgl --ignore-gpu-blocklist --no-sandbox` and `preserveDrawingBuffer: true` when `?capture=1` is present.
2. **Wait for GPU Texture Atlas Upload**:
   - Poll `performance.getEntriesByType('resource')` until all PBR atlas textures (`*_albedo.jpg`) have loaded before capturing, and set `wait_for_function` timeout to `90000ms` to accommodate cold SwiftShader shader compilation.
3. **Fast Simulation Pre-Stepping & `__PAUSE_RAF__` Compositor Isolation**:
   - Full `1600×960` SwiftShader `composer.render()` frames take seconds on CPU, whereas stepping simulation/spring-cloth/IK in JavaScript takes `< 0.5ms`.
   - Advance cloth, gait, and IK in a synchronous JS loop (`10–16` steps of `dt = 0.04s`), unpause `window.__PAUSE_RAF__ = false` for **2 `requestAnimationFrame`s** (`preserveDrawingBuffer: true`), then set `window.__PAUSE_RAF__ = true` *before* calling `page.screenshot()` so continuous SwiftShader rendering never starves Chrome's screenshot compositor or races loading watchdogs.
4. **Mandatory Multi-Angle & Viewport Coverage**:
   - Loading (`< 100%`) & Ready (`100%`) Start Screen states
   - Close-up hero lineup / 2.5D factory bus (`48°` pitch, zero border-clipped machines)
   - Action / cliff-leap / 3D zipline shot (verifies airborne posture, soft feathered contact shadow + directional 3D sun shadow)
   - `1600×960` Desktop Gameplay Camera (`48°–50°`) WITH full HUD (`>= 85%` open world)
   - `1280×800` Laptop Tactical Camera (`84°`) WITH full HUD (`>= 85%` open world, North-offset landmark tags, crisp pole/roof contrast)

---

## 3. Independent `visual_vetter` Audit Checklist (`>= 9.6 / 10` Unyielding Bar)

Spawn an independent **read-only** `visual_vetter` subagent ("do not yield or issue `PASS` unless every category and every screenshot genuinely achieves `>= 9.6 / 10` with zero P0/P1/P2 defects") checking BOTH the rendered PNGs (`view_file`) AND the source math against these frequent failure modes:

1. **Stale Visual Cache on Variant/Archetype Change**:
   - Whenever an entity's name, recipe, filter, or archetype changes, ensure the visual pool invalidates cached instances (not just checking `id` or `color`).
2. **Euler Order Twists (`'XYZ'` vs `'ZYX'`) & Cardinal vs `45°` Sprite Alignment**:
   - Curved `+Z` patches mounted on `±X` shoulders/flanks MUST use `'ZYX'` Euler order so `Ry(±90°)` runs before `Rz(±tilt)`.
   - Never lock `45°` diamond-painted `1×1` logistics sprites (`splitter`, `merger`, `stash_port`) onto a `0°/90°` cardinal belt grid — build rotatable `1×1` directional logistics blocks as true 3D PBR mechanical assemblies (`<= 0.90m` footprint) so intakes/outputs dock 100% flush.
3. **Cloth vs Backpack / Dorsal Spine Interpenetration**:
   - Verify mathematically that across the entire `[idle .. full sprint .. airborne leap]` pitch range, capes/scarves/capelets stay strictly behind (`z < packBackZ - 0.02`) or above dorsal packs and coat-tails.
4. **Flat Loft Crown Caps, Halo-Free Alpha & Hover Hologram Z-Occlusion**:
   - Verify all upward-facing lofts taper to `rx <= 0.015` at `t = 1.0`, `radialSegs` is an integer multiple of `circumferenceFolds`, and `uPad` excludes any painted cell border.
   - Make 2.5D placement hover sprites alpha-cutout opaque (`transparent: false, alphaTest: 0.44, depthWrite: true`) so rear perimeter bars and additive cursor grid lines are hardware Z-occluded behind the hologram rather than bleeding across it.
5. **Unclamped `cooldown` / `progress` Animation Explosions**:
   - Clamp any `1 - cooldown / period` term with `Math.max(0, Math.min(1, ...))` so large test/idle cooldowns (`999`) never blow meshes up to `100m`.
6. **Grounding, Non-Stacking `customDepthMaterial` Shadows & Zero Z-Fighting**:
   - Verify `y = 0.000m` boot/hoof/plinth contact with terrain (`terrainHeightAt`), `>= 0.006–0.015m` vertical separation between stacked ground layers, and explicit `mesh.customDepthMaterial` on invisible shadow-caster proxies (`depthWrite: false` on main material).
7. **HUD Breathing Room & Zero Border Guillotining**:
   - Ensure `>= 85%` of gameplay screen space remains unobstructed world at both `1600×960` and `1280×800`, zero truncated (`...`) inventory cards, zero console warnings/errors (`errors: []`), and zero half-chopped machines or power-pole crowns at frame borders.

