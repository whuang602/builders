# Co-op Factory Action MVP Plan — *Anchorworks* (Working Title)

## 1. Locked-In Vision & Design Pillars

- **Platform & Stack:** Zero-install Browser Multiplayer (**TypeScript + Vite + Three.js + Node.js `ws` Room Server**). Share a room link/code (`?room=K7X2`) and play immediately with 2–4 friends.
- **Visuals & Camera:** **2.5D Stylized 3D Top-Down** (clean industrial sci-fi geometry: dark slate hulls, safety-amber & cyan emissive accents, stepped terrain plateaus, tall 3D Relay Pylons with overhead cables). Press `Tab` anytime to smoothly transition between **Pioneer Follow Cam** (50° angled 3D view) and **Architect Grid Cam** (top-down blueprint view with port arrows and power overlays).
- **Threat Pacing:** **Chill Safe Hub + Frontier Hazards & Triggered Waves.** Zero random attacks on your main base—friends can relax and refactor belts in peace. Pushing into outer zones involves clearing static Corruption Nodes, and leveling up Outposts or activating the final Sector Spire triggers exciting 90-second co-op defense waves.
- **All 4 Co-op & Progression Hooks Front-and-Center:**
  1. **Relay Pylons = Power Grid + Squad Ziplines** (soar over cliffs and factory lines on glowing overhead cables).
  2. **Collaborative Ghost Sketching + Build Drones** (draw translucent layouts together; player/Core drones auto-materialize them from shared storage).
  3. **Factory-Crafted Squad Gear** (no abstract science flasks—lines produce real Boots, Swarm Drones, Arc Carbines, and Power Cells for the whole party).
  4. **Outpost Supply Contracts** (feeding regional outposts visually upgrades the map, clears fog, and unlocks shared Tech Tiers).

---

## 2. World Layout & 3-Tier Progression Arc

The MVP takes place in **Sector 01 ("Shattered Basin")**, a `128 × 128` tile stylized 3D map with discrete elevation steps (`y = 0, 1, 2`) so cliffs block walking until bridged by **Relay Ziplines** or ramps.

```mermaid
flowchart TD
    subgraph Ring1["Zone 1: Safe Basin (Home Hub)"]
        Core["Anchor Core (4x4)\nShared Depot + 100 kW Base Power + Armory"]
        R1Res["Ferrium Craters + Wild Vita-Pods"]
    end

    subgraph Ring2["Zone 2: Canyon Frontier (Elevated y=1)"]
        OutpostA["Ruined Outpost Alpha\n(Sub-Depot Ports + Tech Tier 2 Unlock)"]
        R2Res["Aether Quartz Craters + Corruption Nests"]
    end

    subgraph Ring3["Zone 3: Anomaly Ridge (High Ground y=2)"]
        Spire["Orbital Stabilizer Spire\n(MVP Climax: Power + Cores + Final Defense)"]
    end

    Ring1 -- "Chain Relay Pylons\n& Zipline Up Cliffs" --> Ring2
    Ring2 -- "Complete Outpost Contracts\n& Defend 90s Stabilization Wave" --> Ring3
```

### Progression Tiers & Shared Milestones

| Tier | How Friends Unlock It | Unlocks (Buildings & Recipes) | Tangible Co-op Payoff |
| :--- | :--- | :--- | :--- |
| **Tier 1: Bootstrap** | Starting state + tutorial Contract (`30 Ferrium Plates` into Anchor Core). | Mining Rig, Conveyor Belt, Splitter, Merger, Refiner, Relay Pylon, **Zipline Harness Mk.I** | Manual mining ends; Relay chains let friends ride 3D ziplines up to the Canyon Frontier. |
| **Tier 2: Bio-Crystal & Gear** | Link power to **Outpost Alpha**, deliver `100 Ferrium Plates + 40 Mech Frames`, and survive a **60s Outpost Stabilization Wave**. | Planter Unit, Assembler, Thermal Bank, Belt Bridge, Pulse Turret, **Power Cells**, **Exo-Boots**, **Build Drone Mk.II**, **Arc Carbine** | Outpost Alpha lights up as a second Depot hub! Power grid jumps 6× with Power Cells; whole squad sprints faster and builds 2× faster. |
| **Tier 3: Sector Reclamation** | Fulfill Outpost Alpha Tier 2 Order (`80 Power Cells + 60 Mech Frames`). | **Stash Port** (compact wireless Depot I/O port), **Stabilizer Core** recipe, Spire Activation | Modular factory scales cleanly without cross-map spaghetti; squad powers & defends the **Orbital Spire** for a 90s finale to clear the Sector! |

---

## 3. Balanced Item, Recipe & Gear Graph

> [!TIP]
> Conveyor belts move at **`1.0 item/sec` (`60/min`)** in the MVP. Every machine timer is tuned to clean multiples (`0.5/s`, `1.0/s`) so players can intuitively spot ratios without external calculators.

### Raw Resources & Self-Feeding Loop
- **Ferrium Ore:** Extracted by *Mining Rig* at `0.5/s` (`30/min`) → **2 Rigs saturate 1 Belt**.
- **Aether Quartz:** Extracted by *Mining Rig* in Zone 2/3 at `0.5/s` (`30/min`).
- **Vita-Pod (Endfield Self-Sustaining Plant Loop):**
  - *Refiner (Seed Extraction):* `1 Vita-Pod` → `2 Vita-Seeds` (`2.0s`)
  - *Planter Unit:* `1 Vita-Seed` → `1 Vita-Pod` (`4.0s`)
  - **Clean Ratio:** `1 Refiner` feeding `2 Planters` loops half its output back and yields **net `+15 Vita-Pods/min` forever** with zero ore input!

### Processing & Assembly Table

| Machine | Recipe | Inputs | Output | Craft Time | Rate / Machine |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Refiner** | Ferrium Smelting | `1 Ferrium Ore` | `1 Ferrium Plate` | `2.0s` | `30/min` |
| **Refiner** | Quartz Crushing | `1 Aether Quartz` | `2 Quartz Powder` | `2.0s` | `60/min` |
| **Refiner** | Bio-Weaving | `1 Vita-Pod` | `1 Bio-Fiber` | `2.0s` | `30/min` |
| **Refiner** | Seed Extraction | `1 Vita-Pod` | `2 Vita-Seeds` | `2.0s` | `60/min` |
| **Assembler** | **Mech Frame** | `2 Ferrium Plate + 1 Bio-Fiber` | `1 Mech Frame` | `2.0s` | `30/min` |
| **Assembler** | **Power Cell** | `2 Quartz Powder + 1 Ferrium Plate` | `1 Power Cell` | `4.0s` | `15/min` |
| **Assembler** | **Pulse Cartridge** | `1 Ferrium Plate + 1 Quartz Powder` | `2 Pulse Cartridges` | `2.0s` | `60/min` |
| **Assembler** | **Stabilizer Core** | `2 Mech Frame + 2 Power Cell` | `1 Stabilizer Core` | `5.0s` | `12/min` |

### Power Grid Scaling (*Endfield* Thermal Bank Loop)
- **Anchor Core Baseline:** Generates `100 kW` free forever (always enough to bootstrap without soft-locking).
- **Thermal Bank:**
  - Fed raw *Vita-Pods*: `+60 kW` (consumes `1 every 5s`).
  - Fed crafted *Power Cells*: **`+350 kW`** (consumes `1 every 20s` — automating a single Power Cell line powers an entire mid-game industrial complex!).

### Factory-Crafted Squad Armory (Shared Team Upgrades)
Depositing finished goods into the Shared Armory permanently upgrades **every player in the co-op room** (including friends who join mid-session):
1. **Zipline Harness Mk.I** *(Tier 1)* — Interact (`E`) with any Relay Pylon to zip along 3D power cables across cliffs and factories at `3×` run speed.
2. **Exo-Strider Boots** *(Cost: `30 Mech Frames + 30 Bio-Fiber`)* — `+40%` movement speed and quick dodge-dash.
3. **Swarm Build Drone Mk.II** *(Cost: `40 Mech Frames + 25 Power Cells`)* — `+100%` ghost build speed, wider build radius, and `2` simultaneous personal drones per player.
4. **Arc Carbine Overclock** *(Cost: `30 Power Cells + 60 Pulse Cartridges`)* — Upgrades players' basic blaster into a chain-lightning carbine (consumes Depot/pocket Pulse Cartridges for heavy burst damage during Outpost/Spire waves).

---

## 4. Deep-Dive on the Co-op Systems

### A. Shared Anchor Core & Depot Manifold (Zero Spaghetti Wars)
- The **Anchor Core** (`4×4`) has **8 configurable I/O belt ports** around its perimeter (and **Outpost Alpha** adds 4 more once repaired; **Stash Ports** add 1×1 remote ports in Tier 3).
- Any port set to **Input** swallows belted items directly into the global **Shared Depot Inventory**.
- Any port set to **Output (Filter: Item X)** pushes that item onto an outgoing belt.
- **Why friends love this:** Player 1 can build a neat Ferrium Plate block on the west side of the Core, while Player 2 pulls Ferrium Plates out of the east side to build a Power Cell module—their builds compose automatically!

### B. Collaborative Ghost Sketching & Drone Construction
- **Instant Ghost Placement:** Clicking or dragging belts/machines places translucent cyan **Ghosts** onto the grid immediately (even if you have `0` resources right now). Teammates see your live 3D cursor, held blueprint, and ghost strokes in real time.
- **Drone Auto-Build:** Whenever a Ghost sits near any player **or** inside powered Relay Pylon coverage, an available **Build Drone** flies out, deducts the building's item cost (`Ferrium Plates` / `Mech Frames`) from the **Shared Depot**, plays a short 3D laser-weld beam, and solidifies the machine.
- **Shared Room Blueprints:** Box-select (`Ctrl+C`) any module (like a self-feeding Planter setup) to save it to a **Team Blueprint Bar** at the bottom of everyone's screen for 1-click stamping and rotation (`R`).

### C. Relay Pylons & 3D Ziplines
- Placing a **Relay Pylon** automatically links to the nearest powered Pylon/Core within `14 tiles` (line-of-sight across elevation steps), stringing a **glowing 3D catenary cable** between their tops and projecting a `7-tile` wireless power aura onto nearby machines.
- Pressing `E` near any Pylon latches your character onto the overhead cable network—press directional keys at pylon junctions to chain-zip all the way from your home Anchor Core up to Anomaly Ridge in seconds!

---

## 5. Multiplayer Technical Architecture

> [!IMPORTANT]
> The entire factory and combat simulation lives in `src/shared/` as pure deterministic TypeScript with **zero** Three.js or DOM imports. Both single-player/local mode and the Node.js WebSocket server execute the exact same `simTick(state, commands, dt)` function at **20 Hz (50 ms/tick)**.

```mermaid
flowchart LR
    subgraph Client["Browser Client (Vite + Three.js @ 60 FPS)"]
        Input["Input & Camera\n(Pioneer 50° <-> Architect 90°)"]
        GhostPreview["Local Ghost & Belt Drag Tool"]
        Instanced3D["Three.js Renderer\n(Instanced Belts/Items, Catenary Ziplines, VFX)"]
        HUD["HTML/CSS Overlay\n(Depot Bar, Contracts, Blueprints, Armory)"]
    end

    subgraph Shared["src/shared/ (Pure TS @ 20 Hz)"]
        Sim["WorldState + Command Reducer\nGrid | Belts | Machines | Power | Enemies"]
    end

    subgraph Server["src/server/ (Node + ws)"]
        Room["Room Host (?room=CODE)\nTick Loop + Snapshot Sync + JSON Autosave"]
    end

    Input -- "Intent Commands (JSON)" --> Room
    Room --> Sim
    Sim -- "20 Hz State Deltas + Player Poses" --> Instanced3D
    Sim -- "Inventory / Contract Updates" --> HUD
```

### Project Directory Structure
```text
anchorworks/
├── package.json              # Scripts: dev (runs Vite + WS server concurrently), build, test
├── tsconfig.json
├── src/
│   ├── shared/               # Pure TypeScript simulation & static game data
│   │   ├── constants.ts      # Grid size (128x128), tick rate (20 Hz), belt speed
│   │   ├── registry.ts       # Items, Recipes, Buildings, Armory Gear, Outpost Contracts
│   │   ├── types.ts          # WorldState, BuildingEntity, GhostEntity, BeltItem, NetMessages
│   │   ├── mapGen.ts         # Deterministic Sector 01 layout (3 elevation zones, craters, outposts)
│   │   ├── powerSystem.ts    # BFS connected components from Core/Thermal Banks via Relay Pylons
│   │   ├── beltSystem.ts     # Ordered topological/segment tick, Splitters, Mergers, Belt Bridges
│   │   ├── machineSystem.ts  # Mining Rigs, Planters, Refiners, Assemblers, Core/Stash Depot I/O
│   │   ├── droneSystem.ts    # Auto-materializes Ghosts using Shared Depot stock
│   │   ├── combatSystem.ts   # Static Corruption Nests, Triggered Outpost/Spire Waves, Turrets
│   │   └── simTick.ts        # Master deterministic step + player command reducer
│   ├── server/               # Lightweight Multiplayer Room Server
│   │   ├── index.ts          # HTTP/WS server, room code routing (?room=XXXX), 20 Hz loop
│   │   └── persistence.ts    # Periodic room save/load to ./saves/<roomCode>.json
│   └── client/               # Stylized 3D Top-Down Client
│       ├── index.html
│       ├── main.ts           # Bootstraps NetClient (or offline Loopback) + Scene + UI
│       ├── netClient.ts      # WebSocket sync, tick interpolation buffer, live teammate cursors
│       ├── cameraRig.ts      # Smooth Pioneer 50° isometric <-> Tab Architect 90° ortho-like rig
│       ├── worldRenderer.ts  # Stepped 3D terrain, Ore Craters, Power Aura rings, Fog/Outposts
│       ├── factoryMeshes.ts  # Procedural stylized 3D meshes + InstancedMesh belt items
│       ├── ziplineVfx.ts     # Catenary 3D power/zipline cables, drone weld beams, turret lasers
│       ├── buildController.ts# Click-drag belt pathing, rotation (R), ghost erase, copy/paste
│       ├── audioSynth.ts     # Zero-asset WebAudio synth (satisfactory clicks, hums, power-up chords)
│       └── ui/               # Clean sci-fi HUD (Depot stock, Contract card, Armory, Blueprints)
└── tests/
    └── sim.test.ts           # Headless tests verifying belt throughput, planter loop, power math
```

---

## 6. Phased Implementation Roadmap (Milestones)

1. **Milestone 1 — Playable Core Loop & 2.5D Grid Foundation:**
   - Scaffold Vite + TypeScript + Three.js + shared `20 Hz` simulation + Node `ws` multiplayer room server.
   - Stepped 3D Sector 01 map, Pioneer character movement, `Tab` Pioneer ↔ Architect camera toggle, live co-op player avatars & cursors.
   - **Anchor Core**, **Mining Rig**, **Conveyor Belt** (click-and-drag), **Refiner**, and **Collaborative Ghost + Build Drone** construction pulling from the Shared Depot.
2. **Milestone 2 — Power Relays, 3D Ziplines & Endfield Plant/Battery Loops:**
   - **Relay Pylons** with 3D catenary cables, power network graph satisfaction, and interactive **Squad Zipline** riding across elevation cliffs.
   - **Splitter, Merger, Belt Bridge**, **Planter Unit** (self-feeding Vita-Pod loop), **Assembler**, and **Thermal Bank** (Power Cell 6× power surge).
3. **Milestone 3 — Squad Armory, Frontier Hazards & Outpost Contracts:**
   - **Shared Armory UI** + craftable **Exo-Strider Boots**, **Build Drone Mk.II**, and **Arc Carbine**.
   - **Outpost Alpha** Supply Contracts, static Corruption Nests, **Pulse Turrets**, and the triggered **Outpost Stabilization Wave** that visually upgrades the outpost and unlocks Tier 2/3.
4. **Milestone 4 — Team Blueprints, Stash Ports & Sector Spire Climax:**
   - Box-select **Team Blueprint** copy/stamp bar, **Stash Ports** for modular late-game builds, and the **Zone 3 Orbital Spire** final activation & defense wave.
5. **Milestone 5 — Co-op Juice & Feel Polish:**
   - Bottleneck status badges (*Starved / Full / Unpowered*), Co-op Objective Pings, procedural WebAudio soundscape, and room save/resume persistence.
