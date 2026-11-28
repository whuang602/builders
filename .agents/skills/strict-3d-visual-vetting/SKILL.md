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
3. **Fast Simulation Pre-Stepping Before Single-RAF Capture**:
   - Full `1600×960` SwiftShader `composer.render()` frames take seconds on CPU, whereas stepping simulation/spring-cloth/IK in JavaScript takes `< 0.5ms`.
   - Advance cloth, gait, and IK in a synchronous JS loop (`10–16` steps of `dt = 0.04s`), trigger any transient `SimEvent` VFX (such as `0.16s` muzzle-locked lasers) right *after* the pre-step loop, and then await a **single** `requestAnimationFrame` before calling `page.screenshot()`.
4. **Mandatory Multi-Angle & Viewport Coverage**:
   - Close-up front hero lineup (`18°–22°` pitch)
   - Rear-quarter sprint/motion pose (`22°–26°` pitch — exposes backpack/cape/capelet clipping!)
   - Action / 3D zipline / combat shot (verifies 2-bone IK grips & world-space muzzle-to-target beams)
   - `1600×960` Desktop Gameplay Camera (`50°`) WITH full HUD enabled
   - `1280×800` Laptop Top-Down Camera (`84°`) WITH full HUD enabled (exposes topbar/drawer overlap & roof silhouette contrast!)

---

## 3. Independent `visual_vetter` Audit Checklist (`< 8.5 / 10` = Automatic `FAIL`)

Spawn an independent **read-only** `visual_vetter` subagent ("vet every mesh, UV, pose, and HUD element as if your life depends on it; never rubber-stamp") checking BOTH the rendered PNGs (`view_file`) AND the source math against these 7 frequent failure modes:

1. **Stale Visual Cache on Variant/Archetype Change**:
   - Whenever an entity's name, recipe, filter, or archetype changes, ensure the visual pool invalidates cached instances (not just checking `id` or `color`).
2. **Euler Order Twists (`'XYZ'` vs `'ZYX'`)**:
   - Curved `+Z` patches mounted on `±X` shoulders/flanks MUST use `'ZYX'` Euler order so `Ry(±90°)` runs before `Rz(±tilt)`.
3. **Cloth vs Backpack / Dorsal Spine Interpenetration**:
   - Verify mathematically that across the entire `[idle .. full sprint]` pitch range, capes/scarves/capelets stay strictly behind (`z < packBackZ - 0.02`) or above dorsal packs and coat-tails.
4. **Flat Loft Crown Caps & UV Border Bleed**:
   - Verify all upward-facing lofts taper to `rx <= 0.015` at `t = 1.0`, `radialSegs` is an integer multiple of `circumferenceFolds`, and `uPad` excludes any painted cell border.
5. **Unclamped `cooldown` / `progress` Animation Explosions**:
   - Clamp any `1 - cooldown / period` term with `Math.max(0, Math.min(1, ...))` so large test/idle cooldowns (`999`) never blow meshes up to `100m`.
6. **Grounding & Zero Z-Fighting**:
   - Verify `y = 0.000m` boot/hoof/plinth contact with terrain (`terrainHeightAt`) and `>= 0.006–0.015m` vertical separation between stacked ground rings/aprons.
7. **HUD Breathing Room & Clean Framing**:
   - Ensure `>= 80%` of gameplay screen space remains unobstructed 3D world, zero overlapping labels/drawers at `1280×800`, and zero clipped limbs or distracting background clutter at showcase frame borders.
