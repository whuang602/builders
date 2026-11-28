import { describe, expect, it } from 'vitest';
import { createInitialWorld, placeSolidBuilding } from '../src/shared/mapGen.ts';
import { applyCommand, ensurePlayer, stepWorld } from '../src/shared/simTick.ts';

describe('Anchorworks Shared Simulation Core', () => {
  it('starts without a preplaced Anchor Core (0 kW) and deploys Anchor Core via ghost construction', () => {
    const state = createInitialWorld('FRESH');
    const p1 = ensurePlayer(state, 'p1', 'Alex');
    expect(Object.values(state.buildings).some((b) => b.type === 'anchor_core')).toBe(false);
    expect(p1.selectedTool).toBe('anchor_core');

    stepWorld(state);
    expect(state.powerStats.generatedKw).toBe(0);

    // Deploy Anchor Core anywhere on flat Safe Basin ground, e.g. (50, 66), and enforce maxCount = 1
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'anchor_core',
      x: 50,
      z: 66,
      dir: 0,
    });
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'anchor_core',
      x: 42,
      z: 66,
      dir: 0,
    });
    expect(Object.values(state.ghosts).filter((g) => g.type === 'anchor_core')).toHaveLength(1);

    for (let i = 0; i < 80; i++) {
      stepWorld(state);
    }
    expect(Object.values(state.buildings).some((b) => b.type === 'anchor_core' && b.x === 50 && b.z === 66)).toBe(true);
    expect(state.powerStats.generatedKw).toBe(120);
  });

  it('materializes collaborative ghosts via Build Drones and runs Mining -> Smelting -> Core loop', () => {
    const state = createInitialWorld('TEST');
    const p1 = ensurePlayer(state, 'p1', 'Alex');
    const p2 = ensurePlayer(state, 'p2', 'Sam');
    p1.x = 37;
    p1.z = 68;
    p2.x = 45;
    p2.z = 68;

    // Player 2 deploys the Anchor Core (PAC) at (46, 66) first!
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p2',
      buildingType: 'anchor_core',
      x: 46,
      z: 66,
      dir: 0,
    });

    // Place Mining Rig ghost on Ferrium crater at (35, 67) facing East (dir = 1)
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'mining_rig',
      x: 35,
      z: 67,
      dir: 1,
    });

    // Belt from (37, 67) .. (39, 67) into Refiner at (40, 67) facing East (dir = 1)
    for (let x = 37; x <= 39; x++) {
      applyCommand(state, {
        type: 'place_ghost',
        playerId: 'p1',
        buildingType: 'belt',
        x,
        z: 67,
        dir: 1,
      });
    }
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p2',
      buildingType: 'refiner',
      x: 40,
      z: 67,
      dir: 1,
      recipeId: 'ferrium_smelting',
    });

    // Belt from Refiner front (42, 67) .. (45, 67) straight into Anchor Core at (46, 66..69)
    for (let x = 42; x <= 45; x++) {
      applyCommand(state, {
        type: 'place_ghost',
        playerId: 'p2',
        buildingType: 'belt',
        x,
        z: 67,
        dir: 1,
      });
    }
    // Relay pylon at (39, 65) to ensure full power coverage over Mining Rig
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'relay_pylon',
      x: 39,
      z: 65,
      dir: 0,
    });

    expect(Object.keys(state.ghosts).length).toBeGreaterThan(5);

    // Step 9 seconds (180 ticks) so drones finish building Core + Mining/Smelting line
    for (let i = 0; i < 180; i++) {
      stepWorld(state);
    }
    expect(Object.keys(state.ghosts).length).toBe(0);

    const platesAfterBuild = state.depot.ferrium_plate;

    // Run 30 seconds (600 ticks) and verify automated Ferrium Plates arrive in Shared Depot
    for (let i = 0; i < 600; i++) {
      stepWorld(state);
    }

    expect(state.depot.ferrium_plate).toBeGreaterThan(platesAfterBuild + 8);
    expect(state.bootstrapDone).toBe(true);
  });

  it('keeps North-South and East-West items isolated on a 3D Cross-Bridge', () => {
    const state = createInitialWorld('BRIDGE');
    // Build cross at (52, 76)
    const westIn = placeSolidBuilding(state, 'belt', 51, 76, 1);
    placeSolidBuilding(state, 'belt_bridge', 52, 76, 0);
    const eastOut = placeSolidBuilding(state, 'belt', 53, 76, 1);

    const southIn = placeSolidBuilding(state, 'belt', 52, 77, 0);
    const northOut = placeSolidBuilding(state, 'belt', 52, 75, 0);

    westIn.beltItem = { item: 'ferrium_ore', progress: 0.9, fromDir: 3 };
    southIn.beltItem = { item: 'aether_quartz', progress: 0.9, fromDir: 2 };

    for (let i = 0; i < 30; i++) {
      stepWorld(state);
    }

    expect(eastOut.beltItem?.item).toBe('ferrium_ore');
    expect(northOut.beltItem?.item).toBe('aether_quartz');
  });

  it('produces net-positive Vita-Pods in a self-feeding Seed Refiner + 2 Planters loop', () => {
    const state = createInitialWorld('VITA');
    placeSolidBuilding(state, 'anchor_core', 46, 66, 0);
    state.techTier = 2;

    // Place Refiner (seed_extraction) at (42, 74) facing North (0)
    const refiner = placeSolidBuilding(state, 'refiner', 42, 74, 0, 'seed_extraction');
    refiner.inputs.vita_pod = 3;

    // Splitter at (42, 73) facing North -> Left (41, 73) & Right (43, 73) into 2 Planters
    placeSolidBuilding(state, 'splitter', 42, 73, 0);
    placeSolidBuilding(state, 'belt', 41, 73, 0);
    placeSolidBuilding(state, 'belt', 43, 73, 0);

    // Planters at (40, 71) and (43, 71) facing North (0)
    placeSolidBuilding(state, 'planter', 40, 71, 0);
    placeSolidBuilding(state, 'planter', 43, 71, 0);

    // Route Planter outputs into Anchor Core at (46, 66..69) for measurement
    for (let x = 41; x <= 45; x++) {
      placeSolidBuilding(state, 'belt', x, 69, 1);
    }
    placeSolidBuilding(state, 'belt', 41, 70, 0);
    placeSolidBuilding(state, 'belt', 44, 70, 0);

    const initialVita = state.depot.vita_pod;
    for (let i = 0; i < 450; i++) {
      stepWorld(state);
    }
    // 3 Vita-Pods -> 6 Vita-Seeds -> 6 Vita-Pods delivered to Core (+3 net gain!)
    expect(state.depot.vita_pod).toBe(initialVita + 6);
  });

  it('tethers Outpost Alpha across cliff via Relay Pylons, rides Ziplines, surges Thermal power, and completes Wave', () => {
    const state = createInitialWorld('OUTPOST');
    placeSolidBuilding(state, 'anchor_core', 46, 66, 0);
    const p1 = ensurePlayer(state, 'p1', 'Pioneer');

    // Chain Relay Pylons from Anchor Core (48, 68) up to Outpost Alpha (25.5, 25.5)
    const chain: Array<[number, number]> = [
      [42, 58],
      [36, 48],
      [31, 38],
      [27, 30],
    ];
    for (const [px, pz] of chain) {
      placeSolidBuilding(state, 'relay_pylon', px, pz, 0);
    }

    // Place Thermal Bank with a Power Cell inside Core radius
    const bank = placeSolidBuilding(state, 'thermal_bank', 52, 68, 0);
    bank.inputs.power_cell = 1;

    stepWorld(state);
    stepWorld(state);

    const outpost = Object.values(state.buildings).find((b) => b.type === 'outpost_alpha')!;
    expect(outpost.powered).toBe(true);
    expect(state.powerStats.generatedKw).toBeGreaterThanOrEqual(470); // 120 base + 350 cell

    // Ride zipline starting near first pylon (42, 58) heading NW toward Outpost Alpha!
    p1.x = 42.5;
    p1.z = 58.5;
    applyCommand(state, {
      type: 'ride_zipline',
      playerId: 'p1',
      targetX: 25,
      targetZ: 25,
    });
    stepWorld(state);
    expect(p1.zipline).not.toBeNull();

    for (let i = 0; i < 80; i++) {
      stepWorld(state);
    }
    // Player zipped all the way up to Canyon Frontier (elevation 1)!
    expect(p1.z).toBeLessThan(35);

    // Trigger Outpost Alpha Stabilization Contract
    state.depot.ferrium_plate = 100;
    state.depot.mech_frame = 40;
    applyCommand(state, {
      type: 'submit_contract',
      playerId: 'p1',
      contractId: 'tier2_outpost_alpha',
    });
    stepWorld(state);
    expect(state.wave.active).toBe(true);

    // Place Pulse Turrets around Outpost Alpha to defend wave
    placeSolidBuilding(state, 'pulse_turret', 23, 28, 0);
    placeSolidBuilding(state, 'pulse_turret', 28, 28, 0);

    for (let i = 0; i < 920; i++) {
      stepWorld(state);
    }

    expect(state.wave.active).toBe(false);
    expect(state.outpostReclaimed).toBe(true);
    expect(state.techTier).toBe(2);
  });
});
