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

  it('sorts mixed cargo via Filtered Splitters directly into Belt-Fed Overdrive Turrets (+2m range)', () => {
    const state = createInitialWorld('TURRET_BELT');
    placeSolidBuilding(state, 'anchor_core', 72, 114, 0);
    const p1 = ensurePlayer(state, 'p1', 'Gunner');
    p1.x = 50;
    p1.z = 150; // Keep player out of auto-fire range so Turret does all the work

    // Mixed feeder belt (East -> Splitter at 70, 115 facing North dir = 0)
    const inBelt = placeSolidBuilding(state, 'belt', 70, 116, 0);
    const splitter = placeSolidBuilding(state, 'splitter', 70, 115, 0);
    const sideBelt = placeSolidBuilding(state, 'belt', 69, 115, 3); // Left lane for non-ammo
    const ammoBelt = placeSolidBuilding(state, 'belt', 70, 114, 0); // Front lane straight into Turret
    const turret = placeSolidBuilding(state, 'pulse_turret', 70, 113, 0);

    applyCommand(state, {
      type: 'configure_building',
      playerId: 'p1',
      buildingId: splitter.id,
      filterItem: 'pulse_cartridge',
    });

    // 1) Non-matching plate routes strictly out the side belt (69, 115)
    inBelt.beltItem = { item: 'ferrium_plate', progress: 0.95, fromDir: 2 };
    for (let i = 0; i < 30; i++) stepWorld(state);
    expect(sideBelt.beltItem?.item).toBe('ferrium_plate');
    expect(turret.inputs.pulse_cartridge ?? 0).toBe(0);

    // 2) Matching Autocannon Magazine routes strictly Front into the Turret's belt buffer!
    inBelt.beltItem = { item: 'pulse_cartridge', progress: 0.95, fromDir: 2 };
    for (let i = 0; i < 55; i++) stepWorld(state);
    expect(turret.inputs.pulse_cartridge).toBe(1);
    expect(ammoBelt.beltItem).toBeNull();

    // 3) Spawn a Stalker at 12.6m North of Turret (outside 11.5m base range, inside 13.5m Belt Overdrive range!)
    const stalkerId = state.nextEntityId++;
    state.enemies[stalkerId] = {
      id: stalkerId,
      kind: 'stalker',
      x: 70.5,
      z: 100.9, // dist = 12.6m
      hp: 85,
      maxHp: 85,
      speed: 0,
      cooldown: 10,
    };

    stepWorld(state);
    expect(state.enemies[stalkerId].hp).toBe(85 - 56); // 56 Armor-Piercing Belt Overdrive hit!
    for (let i = 0; i < 12; i++) stepWorld(state);
    expect(state.enemies[stalkerId]).toBeUndefined();
  });

  it('accumulates industrial smog from machines, scrubs smog with Bio-Greenhouses, triggers raids at 100%, and pacifies when nests are cleared', () => {
    const state = createInitialWorld('SMOG');
    placeSolidBuilding(state, 'anchor_core', 74, 114, 0);
    state.techTier = 2;

    const smelterA = placeSolidBuilding(state, 'refiner', 70, 114, 1, 'ferrium_smelting');
    const smelterB = placeSolidBuilding(state, 'refiner', 70, 117, 1, 'ferrium_smelting');
    smelterA.inputs.ferrium_ore = 10;
    smelterB.inputs.ferrium_ore = 10;

    for (let i = 0; i < 10; i++) stepWorld(state);
    expect(state.pollutionRate).toBeGreaterThan(10);
    expect(state.pollutionLevel ?? 0).toBeGreaterThan(0);

    // Add 2 working Bio-Greenhouses (-22/m) -> net pollutionRate turns negative!
    const gh1 = placeSolidBuilding(state, 'planter', 79, 114, 1);
    const gh2 = placeSolidBuilding(state, 'planter', 79, 117, 1);
    gh1.inputs.vita_seed = 6;
    gh2.inputs.vita_seed = 6;

    stepWorld(state);
    expect(state.pollutionRate).toBeLessThan(0);

    // When Greenhouses run out of spores, net smog rises again and hitting 100% dispatches a Biter Raid!
    gh1.inputs.vita_seed = 0;
    gh1.progress = 0;
    gh2.inputs.vita_seed = 0;
    gh2.progress = 0;
    const beforeMobile = Object.values(state.enemies).filter((e) => e.kind !== 'nest').length;
    expect(beforeMobile).toBe(0);
    state.pollutionLevel = 100;
    stepWorld(state);
    const raidBiters = Object.values(state.enemies).filter((e) => e.kind !== 'nest');
    expect(raidBiters.length).toBeGreaterThanOrEqual(3);
    expect(state.pollutionLevel).toBeLessThan(20);

    // Destroying all nests permanently pacifies smog raids (caps at 99%)
    state.enemies = {};
    state.pollutionLevel = 100;
    stepWorld(state);
    expect(Object.keys(state.enemies)).toHaveLength(0);
    expect(state.pollutionLevel).toBe(99);
  });

  it('repairs battle-damaged facilities via [F] field wrench command and idle Construction Bots', () => {
    const state = createInitialWorld('REPAIR');
    placeSolidBuilding(state, 'anchor_core', 72, 114, 0);
    const p1 = ensurePlayer(state, 'p1', 'Mechanic');
    p1.x = 70.5;
    p1.z = 113.5;

    const turret = placeSolidBuilding(state, 'pulse_turret', 70, 112, 0);
    turret.hp = 100;

    applyCommand(state, {
      type: 'repair_building',
      playerId: 'p1',
      buildingId: turret.id,
    });
    expect(turret.hp).toBe(180);

    // Idle bots weld the remaining 160 HP back to 340 maxHp
    for (let i = 0; i < 140; i++) stepWorld(state);
    expect(turret.hp).toBe(turret.maxHp);
  });

  it('researches Core Tool upgrades (Lv.1 -> Lv.4) with 100% cancel refund and scales Scanner, Deconstructor, and Blueprint perks', () => {
    const state = createInitialWorld('TOOL_LAB');
    placeSolidBuilding(state, 'anchor_core', 74, 114, 0);
    const p1 = ensurePlayer(state, 'p1', 'Researcher');
    state.depot.ferrium_plate = 60;
    state.depot.bio_fiber = 20;

    // 1) Start Scanner Lv.2 research -> deducts 20 plate & 8 bio_fiber
    applyCommand(state, { type: 'start_tool_research', playerId: 'p1', toolId: 'scanner' });
    expect(state.activeResearch?.toolId).toBe('scanner');
    expect(state.activeResearch?.targetLevel).toBe(2);
    expect(state.depot.ferrium_plate).toBe(40);
    expect(state.depot.bio_fiber).toBe(12);

    // 2) Cancel refunds 100% of materials
    applyCommand(state, { type: 'cancel_tool_research', playerId: 'p1' });
    expect(state.activeResearch).toBeNull();
    expect(state.depot.ferrium_plate).toBe(60);
    expect(state.depot.bio_fiber).toBe(20);

    // 3) Restart and step 10.5s (210 ticks at 20Hz) -> completes Lv.2 Scanner!
    applyCommand(state, { type: 'start_tool_research', playerId: 'p1', toolId: 'scanner' });
    for (let i = 0; i < 210; i++) stepWorld(state);
    expect(state.activeResearch).toBeNull();
    expect(state.toolLevels?.scanner).toBe(2);

    // Verify Lv.2 Scanner doubles [F] hand-harvest yield (+8 instead of +4) and deals 34 carbine damage
    let ferriumX = -1;
    let ferriumZ = -1;
    for (let z = 0; z < 160 && ferriumX < 0; z++) {
      for (let x = 0; x < 160; x++) {
        if (state.resources[z * 160 + x] === 'ferrium') {
          ferriumX = x;
          ferriumZ = z;
          break;
        }
      }
    }
    p1.x = ferriumX + 0.5;
    p1.z = ferriumZ + 0.5;
    const beforePlate = state.depot.ferrium_plate;
    applyCommand(state, { type: 'harvest_node', playerId: 'p1', x: ferriumX, z: ferriumZ });
    expect(state.depot.ferrium_plate - beforePlate).toBe(8);

    const biterId = state.nextEntityId++;
    state.enemies[biterId] = {
      id: biterId,
      kind: 'stalker',
      x: p1.x + 4,
      z: p1.z,
      hp: 100,
      maxHp: 100,
      speed: 0,
      cooldown: 5,
    };
    p1.fireCooldown = 0;
    applyCommand(state, {
      type: 'fire_weapon',
      playerId: 'p1',
      targetX: p1.x + 4,
      targetZ: p1.z,
    });
    expect(state.enemies[biterId].hp).toBe(100 - 34);

    // 4) Deconstructor Lv.2 cargo recovery + Lv.3 3x3 Shift-sweep
    state.toolLevels!.deconstructor = 3;
    const smelter = placeSolidBuilding(state, 'refiner', 68, 114, 1, 'ferrium_smelting');
    smelter.inputs.ferrium_ore = 7;
    smelter.outputItem = 'ferrium_plate';
    smelter.outputCount = 5;
    const oreBeforeDismantle = state.depot.ferrium_ore;
    const plateBeforeDismantle = state.depot.ferrium_plate;
    applyCommand(state, { type: 'demolish', playerId: 'p1', x: 68, z: 114 });
    // Build refund (10 plate) + 5 output buffer plates + 7 input buffer ores recovered!
    expect(state.depot.ferrium_ore - oreBeforeDismantle).toBe(7);
    expect(state.depot.ferrium_plate - plateBeforeDismantle).toBe(10 + 5);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        placeSolidBuilding(state, 'belt', 64 + dx, 114 + dz, 1);
      }
    }
    applyCommand(state, { type: 'demolish', playerId: 'p1', x: 64, z: 114, bulk: true });
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        expect(state.buildingGrid[(114 + dz) * 160 + (64 + dx)]).toBe(0);
      }
    }

    // 5) Blueprint Lv.3 in-place reconfig & Lv.4 instant powered belt stamp
    state.toolLevels!.blueprint = 4;
    state.techTier = 2;
    state.depot.ferrium_plate = 100;
    const splitter = placeSolidBuilding(state, 'splitter', 74, 111, 0);
    expect(splitter.filterItem).toBeNull();
    stepWorld(state); // refresh power coverage around anchor_core (radius 18)

    applyCommand(state, {
      type: 'place_blueprint',
      playerId: 'p1',
      x: 74,
      z: 110,
      rotation: 0,
      entries: [
        { dx: 0, dz: 1, type: 'splitter', dir: 0, filterItem: 'pulse_cartridge' }, // updates existing splitter!
        { dx: 0, dz: 0, type: 'belt', dir: 0 }, // instantly materializes solid belt in powered radius!
      ],
    });
    expect(splitter.filterItem).toBe('pulse_cartridge');
    const stampedBeltId = state.buildingGrid[110 * 160 + 74];
    expect(stampedBeltId).toBeGreaterThan(0);
    expect(state.buildings[stampedBeltId].type).toBe('belt');
  });
});
