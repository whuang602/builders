# Builders (*Anchorworks* MVP)

A browser-based **2.5D Stylized 3D Top-Down Co-op Factory & Frontier Reclamation** game inspired by *Factorio* and *Arknights: Endfield*, built with **TypeScript, Three.js, Vite, and Node WebSockets (`ws`)**.

## Core Co-op & Progression Features

- **Shared Anchor Core & Sub-Depots:** Belt items into any edge of the Anchor Core (or reclaimed Outpost Alpha) to stock the Shared Team Depot; configure directional output spouts (`N / E / S / W`) or Tier 3 **Protocol Stash Ports** to stream items into modular production blocks without cross-map belt collisions.
- **Relay Pylons & 3D Squad Ziplines:** Chain Relay Pylons across stepped basalt cliffs to extend wireless grid power *and* ride overhead 3D catenary cables (`E`) at `3×` walk speed.
- **Collaborative Ghost Sketching & Build Drones:** Sketch translucent facility ghosts and L-path belts anywhere; personal Pioneer Build Drones and Base AIC Grid Drones automatically weld ghosts using Shared Depot stock.
- **Endfield Bio & Power Loops:** Pair `1 Seed Refiner` with `2 Planter Domes` for self-sustaining infinite biomass, and package **Power Cells** to surge **Thermal Banks** from `60 kW` to `350 kW`.
- **Factory-Crafted Squad Armory & Outpost Waves:** Craft **Exo-Strider Boots**, **Swarm Build Drone Mk.II**, and **Arc Carbine Overclock** upgrades for the entire co-op room, and defend **Outpost Alpha** and the **Orbital Stabilizer Spire** during triggered stabilization waves.

## Quick Start

```bash
npm install

# Development server (Vite + live /ws multiplayer rooms on port 5173)
npm run dev

# Run deterministic simulation & multi-client WebSocket test suites
npm test

# Build production bundle & run standalone HTTP + WebSocket room server
npm run build
npm run server
```

Join the same co-op room with friends by sharing the `?room=CODE` query string (e.g., `?room=ALPHA`), or press `B` (`+ Co-op Bot`) to summon **ADA-7** for solo co-op testing.

## Project Structure

```text
src/
├── shared/          # Pure 20 Hz deterministic simulation (zero DOM/Three.js imports)
│   ├── constants.ts
│   ├── registry.ts  # Items, Recipes, Facilities, Squad Armory, Contracts, Blueprints
│   ├── mapGen.ts    # Sector 01 3-elevation terrain, craters, ramps & landmarks
│   ├── powerSystem.ts
│   ├── beltSystem.ts
│   ├── machineSystem.ts
│   ├── droneSystem.ts
│   ├── combatSystem.ts
│   └── simTick.ts
├── server/          # WebSocket multiplayer room host & JSON room persistence
│   ├── roomManager.ts
│   └── standalone.ts
└── client/          # Three.js stylized 3D top-down renderer, controls, WebAudio & HUD
docs/
└── MVP_PLAN.md      # Full game design & balance specification
tests/
├── sim.test.ts
└── multiplayer.test.ts
```

## Controls

| Key / Mouse | Action |
| :--- | :--- |
| `W A S D` / Arrows | Move Pioneer (or pan camera freely in `Tab` Architect View) |
| `Tab` / `Space` | Toggle `50°` Pioneer Cam ↔ `84°` Architect View / Recenter on Pioneer |
| `Left-Click & Drag` | Route L-shaped Conveyor Belt path (`[1]`) or place Ghost |
| `Right-Click & Drag` | Cancel Ghost or demolish facility (`100%` refund to Shared Depot) |
| `R` | Rotate facility or blueprint (`90°`) |
| `E` | Ride / hop off nearest **Relay Pylon 3D Zipline** |
| `F` | Hand-harvest nearby Ore Crater or Wild Vita-Pod patch |
| `C` | Box-select built facilities to save a **Shared Team Blueprint** |
| `G` / `Alt + Click` | Drop a **Co-op Objective Ping** |
| `B` | Summon / dismiss **ADA-7 Co-op Companion Bot** |
| `Esc` + `Click` | Inspect facility to configure recipes or Depot Output Spouts |