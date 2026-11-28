import { describe, expect, it } from 'vitest';
import {
  MAP_SIZE,
  OUTPOST_TILE_X,
  OUTPOST_TILE_Z,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
  tileIdx,
} from '../src/shared/constants.ts';
import { createInitialWorld, placeSolidBuilding } from '../src/shared/mapGen.ts';
import { applyCommand, ensurePlayer, stepWorld } from '../src/shared/simTick.ts';

describe('Anchorworks Shared Simulation Core (160x160 Factorio Frontier)', () => {
  it('starts without a preplaced Command Hub (0 kW) and deploys Command Hub via ghost construction', () => {
    const state = createInitialWorld('FRESH');
    const p1 = ensurePlayer(state, 'p1', 'Alex');
    expect(state.elevations).toHaveLength(MAP_SIZE * MAP_SIZE);
    expect(Object.values(state.buildings).some((b) => b.type === 'anchor_core')).toBe(false);
    expect(p1.selectedTool).toBe('anchor_core');

    stepWorld(state);
    expect(state.powerStats.generatedKw).toBe(0);

    // Deploy Command Hub near starter clearing (72, 114) and enforce maxCount = 1
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'anchor_core',
      x: 72,
      z: 114,
      dir: 0,
    });
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'anchor_core',
      x: 80,
      z: 114,
      dir: 0,
    });
    expect(Object.values(state.ghosts).filter((g) => g.type === 'anchor_core')).toHaveLength(1);

    for (let i = 0; i < 80; i++) {
      stepWorld(state);
    }
    expect(
      Object.values(state.buildings).some(
        (b) => b.type === 'anchor_core' && b.x === 72 && b.z === 114
      )
    ).toBe(true);
    expect(state.powerStats.generatedKw).toBe(120);
  });

  it('spreads resources unevenly across the 160x160 world instead of symmetrical starter rings', () => {
    const state = createInitialWorld('UNEVEN');
    // Immediate 10-tile ring around spawn (76, 116) should be clear landing dirt, NOT a pre-arranged resource circle
    let nearResources = 0;
    for (let z = STARTER_SPAWN_Z - 9; z <= STARTER_SPAWN_Z + 9; z++) {
      for (let x = STARTER_SPAWN_X - 9; x <= STARTER_SPAWN_X + 9; x++) {
        if (state.resources[tileIdx(x, z)] !== 'none') nearResources++;
      }
    }
    expect(nearResources).toBe(0);

    // Asymmetric starter Ferrium Iron seam to the WSW (~59, 120), Biomass to ENE (~104, 107), Quartz only on distant cliffs!
    expect(state.resources[tileIdx(59, 120)]).toBe('ferrium');
    expect(state.resources[tileIdx(104, 107)]).toBe('vita_patch');
    expect(state.resources[tileIdx(28, 104)]).toBe('ferrium');
    expect(state.resources[tileIdx(145, 40)]).toBe('quartz');
  });

  it('allows Pioneers to jump off sheer cliff ledges onto lower terrain under 3D gravity', () => {
    const state = createInitialWorld('LEDGE');
    const p1 = ensurePlayer(state, 'p1', 'Jumper');

    // Place Pioneer on top of the South-West Overlook Mesa rim (elev 1) just north of sheer southern cliff drop (elev 0)
    // At x = 24: z = 144 is elev 1, z = 146 is elev 0 (no ramp!)
    expect(state.elevations[tileIdx(24, 144)]).toBe(1);
    expect(state.elevations[tileIdx(24, 146)]).toBe(0);
    expect(state.ramps[tileIdx(24, 144)]).toBe(0);
    expect(state.ramps[tileIdx(24, 145)]).toBe(0);

    p1.x = 24.5;
    p1.z = 144.6;
    p1.y = 1.8;
    p1.vy = 0;

    // Walking toward sheer cliff WITHOUT jumping stops safely at the cliff edge
    applyCommand(state, {
      type: 'move_input',
      playerId: 'p1',
      moveX: 0,
      moveZ: 1,
      facing: 0,
    });
    for (let i = 0; i < 12; i++) stepWorld(state);
    expect(state.elevations[tileIdx(Math.floor(p1.x), Math.floor(p1.z))]).toBe(1);

    // Pressing Space (`jump`) launches Pioneer into a 3D arc right off the cliff ledge onto elev 0 below!
    applyCommand(state, { type: 'jump', playerId: 'p1' });
    stepWorld(state);
    expect((p1.vy ?? 0)).toBeGreaterThan(5);
    expect((p1.y ?? 0)).toBeGreaterThan(2.0);

    for (let i = 0; i < 35; i++) {
      stepWorld(state);
    }
    expect(state.elevations[tileIdx(Math.floor(p1.x), Math.floor(p1.z))]).toBe(0);
    expect(p1.z).toBeGreaterThan(145.5);
    expect(p1.y ?? 0).toBeCloseTo(0, 2);
  });

  it('materializes collaborative ghosts via Construction Bots and runs Drill -> Blast Smelter -> Hub loop', () => {
    const state = createInitialWorld('TEST');
    const p1 = ensurePlayer(state, 'p1', 'Alex');
    const p2 = ensurePlayer(state, 'p2', 'Sam');
    p1.x = 60;
    p1.z = 120;
    p2.x = 68;
    p2.z = 120;

    // Player 2 deploys the Command Hub at (68, 118)
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p2',
      buildingType: 'anchor_core',
      x: 68,
      z: 118,
      dir: 0,
    });

    // Place Electric Mining Drill ghost on starter Ferrium vein at (59, 119) facing East (dir = 1)
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'mining_rig',
      x: 59,
      z: 119,
      dir: 1,
    });

    // Belt from (61, 119) .. (62, 119) into Blast Smelter at (63, 119) facing East (dir = 1)
    for (let x = 61; x <= 62; x++) {
      applyCommand(state, {
        type: 'place_ghost',
        playerId: 'p1',
        buildingType: 'belt',
        x,
        z: 119,
        dir: 1,
      });
    }
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p2',
      buildingType: 'refiner',
      x: 63,
      z: 119,
      dir: 1,
      recipeId: 'ferrium_smelting',
    });

    // Belt from Blast Smelter front (65, 119) .. (67, 119) straight into Command Hub at (68, 118..121)
    for (let x = 65; x <= 67; x++) {
      applyCommand(state, {
        type: 'place_ghost',
        playerId: 'p2',
        buildingType: 'belt',
        x,
        z: 119,
        dir: 1,
      });
    }
    // Power & Zipline Pole at (62, 117) to ensure full power coverage over Drill
    applyCommand(state, {
      type: 'place_ghost',
      playerId: 'p1',
      buildingType: 'relay_pylon',
      x: 62,
      z: 117,
      dir: 0,
    });

    expect(Object.keys(state.ghosts).length).toBeGreaterThan(5);

    for (let i = 0; i < 180; i++) {
      stepWorld(state);
    }
    expect(Object.keys(state.ghosts).length).toBe(0);

    const platesAfterBuild = state.depot.ferrium_plate;

    for (let i = 0; i < 600; i++) {
      stepWorld(state);
    }

    expect(state.depot.ferrium_plate).toBeGreaterThan(platesAfterBuild + 8);
    expect(state.bootstrapDone).toBe(true);
  });

  it('keeps North-South and East-West items isolated on a 3D Conveyor Overpass', () => {
    const state = createInitialWorld('BRIDGE');
    const westIn = placeSolidBuilding(state, 'belt', 79, 120, 1);
    placeSolidBuilding(state, 'belt_bridge', 80, 120, 0);
    const eastOut = placeSolidBuilding(state, 'belt', 81, 120, 1);

    const southIn = placeSolidBuilding(state, 'belt', 80, 121, 0);
    const northOut = placeSolidBuilding(state, 'belt', 80, 119, 0);

    westIn.beltItem = { item: 'ferrium_ore', progress: 0.9, fromDir: 3 };
    southIn.beltItem = { item: 'aether_quartz', progress: 0.9, fromDir: 2 };

    for (let i = 0; i < 30; i++) {
      stepWorld(state);
    }

    expect(eastOut.beltItem?.item).toBe('ferrium_ore');
    expect(northOut.beltItem?.item).toBe('aether_quartz');
  });

  it('produces net-positive Biomass Pods in a self-feeding Spore Smelter + 2 Bio-Greenhouses loop', () => {
    const state = createInitialWorld('VITA');
    placeSolidBuilding(state, 'anchor_core', 74, 112, 0);
    state.techTier = 2;

    const refiner = placeSolidBuilding(state, 'refiner', 70, 120, 0, 'seed_extraction');
    refiner.inputs.vita_pod = 3;

    placeSolidBuilding(state, 'splitter', 70, 119, 0);
    placeSolidBuilding(state, 'belt', 69, 119, 0);
    placeSolidBuilding(state, 'belt', 71, 119, 0);

    placeSolidBuilding(state, 'planter', 68, 117, 0);
    placeSolidBuilding(state, 'planter', 71, 117, 0);

    for (let x = 69; x <= 73; x++) {
      placeSolidBuilding(state, 'belt', x, 115, 1);
    }
    placeSolidBuilding(state, 'belt', 69, 116, 0);
    placeSolidBuilding(state, 'belt', 72, 116, 0);

    const initialVita = state.depot.vita_pod;
    for (let i = 0; i < 450; i++) {
      stepWorld(state);
    }
    expect(state.depot.vita_pod).toBe(initialVita + 6);
  });

  it('tethers Supply Outpost across cliffs via Power Poles, rides Ziplines, surges Boiler power, and completes Wave', () => {
    const state = createInitialWorld('OUTPOST');
    placeSolidBuilding(state, 'anchor_core', 72, 110, 0);
    const p1 = ensurePlayer(state, 'p1', 'Pioneer');

    // Chain Power & Zipline Poles (16.5m range) from Command Hub (74, 112) NW up to Supply Outpost (36.5, 44.5)
    const chain: Array<[number, number]> = [
      [67, 100],
      [60, 88],
      [53, 76],
      [47, 65],
      [41, 54],
    ];
    for (const [px, pz] of chain) {
      placeSolidBuilding(state, 'relay_pylon', px, pz, 0);
    }

    const bank = placeSolidBuilding(state, 'thermal_bank', 78, 112, 0);
    bank.inputs.power_cell = 1;

    stepWorld(state);
    stepWorld(state);

    const outpost = Object.values(state.buildings).find((b) => b.type === 'outpost_alpha')!;
    expect(outpost.powered).toBe(true);
    expect(state.powerStats.generatedKw).toBeGreaterThanOrEqual(470);

    p1.x = 67.5;
    p1.z = 100.5;
    applyCommand(state, {
      type: 'ride_zipline',
      playerId: 'p1',
      targetX: OUTPOST_TILE_X,
      targetZ: OUTPOST_TILE_Z,
    });
    stepWorld(state);
    expect(p1.zipline).not.toBeNull();

    for (let i = 0; i < 120; i++) {
      stepWorld(state);
    }
    expect(p1.z).toBeLessThan(55);

    state.depot.ferrium_plate = 100;
    state.depot.mech_frame = 40;
    applyCommand(state, {
      type: 'submit_contract',
      playerId: 'p1',
      contractId: 'tier2_outpost_alpha',
    });
    stepWorld(state);
    expect(state.wave.active).toBe(true);

    placeSolidBuilding(
      state,
      'pulse_turret',
      OUTPOST_TILE_X - 2,
      OUTPOST_TILE_Z + 3,
      0
    );
    placeSolidBuilding(
      state,
      'pulse_turret',
      OUTPOST_TILE_X + 4,
      OUTPOST_TILE_Z + 3,
      0
    );

    for (let i = 0; i < 940; i++) {
      stepWorld(state);
    }

    expect(state.wave.active).toBe(false);
    expect(state.outpostReclaimed).toBe(true);
    expect(state.techTier).toBe(2);
  });
});
