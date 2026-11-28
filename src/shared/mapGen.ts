import {
  ALL_ITEM_IDS,
  BUILDINGS,
  RECIPES,
  STARTER_BLUEPRINTS,
} from './registry.ts';
import { inBounds, MAP_SIZE, tileIdx } from './constants.ts';
import type {
  BuildingEntity,
  BuildingType,
  Dir,
  ItemId,
  RecipeId,
  ResourceKind,
  WorldState,
} from './types.ts';

function paintCircle<T>(
  grid: T[],
  cx: number,
  cz: number,
  radius: number,
  val: T,
  predicate?: (x: number, z: number) => boolean
): void {
  const r2 = radius * radius;
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(MAP_SIZE - 1, Math.ceil(cx + radius));
  const minZ = Math.max(0, Math.floor(cz - radius));
  const maxZ = Math.min(MAP_SIZE - 1, Math.ceil(cz + radius));
  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz <= r2) {
        if (!predicate || predicate(x, z)) {
          grid[tileIdx(x, z)] = val;
        }
      }
    }
  }
}

export function createInitialWorld(roomCode: string): WorldState {
  const totalTiles = MAP_SIZE * MAP_SIZE;
  const elevations = new Array<number>(totalTiles).fill(0);
  const ramps = new Array<number>(totalTiles).fill(0);
  const resources = new Array<ResourceKind>(totalTiles).fill('none');
  const buildingGrid = new Array<number>(totalTiles).fill(0);
  const ghostGrid = new Array<number>(totalTiles).fill(0);
  const powerGrid = new Array<number>(totalTiles).fill(0);

  // Sculpt stepped 2.5D terrain:
  // Zone 1 (South / Central Safe Basin): elevation 0
  // Zone 2 (North-West Canyon Frontier): elevation 1
  // Zone 3 (North-East Anomaly Ridge): elevation 2
  for (let z = 0; z < MAP_SIZE; z++) {
    for (let x = 0; x < MAP_SIZE; x++) {
      // Gentle deterministic organic cliff curve
      const wave = Math.round(Math.sin(x * 0.14) * 2.2 + Math.cos(z * 0.12) * 1.6);
      const canyonCliffZ = 44 + wave;
      const ridgeBoundaryX = 56 + Math.round(Math.sin(z * 0.15) * 2.5);
      const ridgeSouthZ = 38 + Math.round(Math.cos(x * 0.13) * 2.0);

      let elev = 0;
      if (x >= ridgeBoundaryX && z < ridgeSouthZ) {
        elev = 2;
      } else if (z < canyonCliffZ && x < ridgeBoundaryX + 4) {
        elev = 1;
      } else if (z < 30 && x >= ridgeBoundaryX) {
        elev = 2;
      }
      elevations[tileIdx(x, z)] = elev;
    }
  }

  // Flatten generous plateaus around key landmarks so building feels crisp
  paintCircle(elevations, 48, 68, 20, 0); // Safe Basin Home Hub
  paintCircle(elevations, 25, 25, 16, 1); // Outpost Alpha Plateau
  paintCircle(elevations, 75, 18, 15, 2); // Orbital Spire Peak

  // Carve walkable 4-tile-wide ramps between Zone 1 <-> Zone 2 and Zone 2 <-> Zone 3
  // Ramp A: Safe Basin (0) -> Canyon Frontier (1) around x = 32..35
  for (let z = 40; z <= 48; z++) {
    for (let x = 32; x <= 35; x++) {
      elevations[tileIdx(x, z)] = z < 44 ? 1 : 0;
      if (z >= 43 && z <= 45) {
        ramps[tileIdx(x, z)] = 1;
      }
    }
  }
  // Ramp B: Central Pass (0) -> Canyon Frontier (1) around x = 49..52
  for (let z = 40; z <= 48; z++) {
    for (let x = 49; x <= 52; x++) {
      elevations[tileIdx(x, z)] = z < 44 ? 1 : 0;
      if (z >= 43 && z <= 45) {
        ramps[tileIdx(x, z)] = 1;
      }
    }
  }
  // Ramp C: Canyon Frontier (1) -> Anomaly Ridge (2) around z = 22..25, x = 53..59
  for (let z = 22; z <= 25; z++) {
    for (let x = 52; x <= 60; x++) {
      elevations[tileIdx(x, z)] = x >= 56 ? 2 : 1;
      if (x >= 55 && x <= 57) {
        ramps[tileIdx(x, z)] = 1;
      }
    }
  }

  const sameElevNoRamp = (targetElev: number) => (x: number, z: number) =>
    elevations[tileIdx(x, z)] === targetElev && ramps[tileIdx(x, z)] === 0;

  // Zone 1 Safe Basin Resources (Ferrium + Wild Vita-Pods)
  paintCircle(resources, 35, 68, 3.2, 'ferrium', sameElevNoRamp(0));
  paintCircle(resources, 61, 67, 3.2, 'ferrium', sameElevNoRamp(0));
  paintCircle(resources, 48, 81, 3.0, 'ferrium', sameElevNoRamp(0));
  paintCircle(resources, 37, 56, 2.8, 'vita_patch', sameElevNoRamp(0));
  paintCircle(resources, 59, 55, 2.8, 'vita_patch', sameElevNoRamp(0));

  // Zone 2 Canyon Frontier Resources (Aether Quartz + Ferrium + Vita)
  paintCircle(resources, 15, 27, 3.2, 'quartz', sameElevNoRamp(1));
  paintCircle(resources, 35, 17, 3.2, 'quartz', sameElevNoRamp(1));
  paintCircle(resources, 17, 15, 3.0, 'ferrium', sameElevNoRamp(1));
  paintCircle(resources, 36, 31, 2.6, 'vita_patch', sameElevNoRamp(1));

  // Zone 3 Anomaly Ridge Resources (Rich Quartz + Ferrium)
  paintCircle(resources, 65, 24, 3.2, 'quartz', sameElevNoRamp(2));
  paintCircle(resources, 85, 25, 3.2, 'quartz', sameElevNoRamp(2));
  paintCircle(resources, 68, 11, 3.0, 'ferrium', sameElevNoRamp(2));

  const depot = {} as Record<ItemId, number>;
  for (const id of ALL_ITEM_IDS) {
    depot[id] = 0;
  }
  // Generous co-op bootstrap stock so 2-4 friends can immediately start building side-by-side
  depot.ferrium_plate = 85;
  depot.vita_pod = 16;
  depot.bio_fiber = 10;

  const state: WorldState = {
    tick: 0,
    roomCode,
    nextEntityId: 1,
    elevations,
    ramps,
    resources,
    buildings: {},
    ghosts: {},
    buildingGrid,
    ghostGrid,
    powerGrid,
    pylonLinks: [],
    powerStats: { generatedKw: 0, consumedKw: 0, satisfaction: 1 },
    depot,
    depotRates: {},
    depotHistory: [],
    techTier: 1,
    bootstrapDone: false,
    outpostReclaimed: false,
    spireCoresDelivered: 0,
    spireCompleted: false,
    unlockedGear: {
      zipline_harness: true, // Available from minute 1 so Relay Ziplines shine right away!
      exo_boots: false,
      build_drone_mk2: false,
      arc_carbine: false,
    },
    completedContracts: {
      tier1_bootstrap: false,
      tier2_outpost_alpha: false,
      tier3_logistics_grid: false,
      spire_activation: false,
    },
    wave: {
      active: false,
      kind: 'outpost',
      timer: 0,
      duration: 45,
      spawnTimer: 0,
    },
    players: {},
    enemies: {},
    blueprints: structuredClone(STARTER_BLUEPRINTS),
    pings: [],
    events: [],
  };

  // Pre-place dormant Frontier Landmarks ONLY — Anchor Core (PAC) is deployed by the Pioneer squad!
  placeSolidBuilding(state, 'outpost_alpha', 24, 24, 0);
  placeSolidBuilding(state, 'orbital_spire', 74, 16, 0);

  // Place static Frontier Corruption Nests guarding Zone 2 & Zone 3 resources (never in Safe Basin!)
  const nestCoords: Array<[number, number, number]> = [
    [19, 28, 220],
    [32, 19, 220],
    [67, 22, 340],
    [81, 22, 340],
  ];
  for (const [nx, nz, hp] of nestCoords) {
    const id = state.nextEntityId++;
    state.enemies[id] = {
      id,
      kind: 'nest',
      x: nx + 0.5,
      z: nz + 0.5,
      hp,
      maxHp: hp,
      speed: 0,
      cooldown: 1.5,
    };
  }

  return state;
}

export function hasAnchorCoreDeployedOrQueued(
  state: WorldState,
  includeGhosts = true
): boolean {
  for (const b of Object.values(state.buildings)) {
    if (b.type === 'anchor_core') return true;
  }
  if (includeGhosts) {
    for (const g of Object.values(state.ghosts)) {
      if (g.type === 'anchor_core') return true;
    }
  }
  return false;
}

export function isBuildingUnlocked(state: WorldState, type: BuildingType): boolean {
  const def = BUILDINGS[type];
  if (!def.buildable) return false;
  if (def.unlockTier > state.techTier) return false;
  if (def.requireBootstrap && !state.bootstrapDone) return false;
  return true;
}

export function isRecipeUnlocked(state: WorldState, recipeId: RecipeId): boolean {
  const def = RECIPES[recipeId];
  if (def.unlockTier > state.techTier) return false;
  if (def.requireBootstrap && !state.bootstrapDone) return false;
  return true;
}

export function canPlaceBuilding(
  state: WorldState,
  type: BuildingType,
  x: number,
  z: number,
  options?: { allowReplaceBelt?: boolean; ignoreGhost?: boolean }
): { ok: boolean; reason?: string } {
  const def = BUILDINGS[type];
  if (!inBounds(x, z) || !inBounds(x + def.w - 1, z + def.h - 1)) {
    return { ok: false, reason: 'Out of sector bounds' };
  }

  if (def.maxCount !== undefined) {
    let activeCount = 0;
    for (const b of Object.values(state.buildings)) {
      if (b.type === type) activeCount++;
    }
    if (!options?.ignoreGhost) {
      for (const g of Object.values(state.ghosts)) {
        if (g.type === type) activeCount++;
      }
    }
    if (activeCount >= def.maxCount) {
      return { ok: false, reason: `${def.name} is already deployed in this sector` };
    }
  }

  const baseElev = state.elevations[tileIdx(x, z)];
  let hasValidResource = false;

  for (let dz = 0; dz < def.h; dz++) {
    for (let dx = 0; dx < def.w; dx++) {
      const tx = x + dx;
      const tz = z + dz;
      const idx = tileIdx(tx, tz);
      const allowBeltRamp = type === 'belt' && state.ramps[idx] === 1;
      if (!allowBeltRamp && (state.elevations[idx] !== baseElev || state.ramps[idx] !== 0)) {
        return { ok: false, reason: 'Requires flat terrain (cannot build on cliff/ramp)' };
      }

      const existingId = state.buildingGrid[idx];
      if (existingId > 0) {
        const existing = state.buildings[existingId];
        const canUpgradeLogistics =
          options?.allowReplaceBelt &&
          def.w === 1 &&
          def.h === 1 &&
          existing &&
          (existing.type === 'belt' ||
            existing.type === 'splitter' ||
            existing.type === 'merger' ||
            existing.type === 'belt_bridge');
        if (!canUpgradeLogistics) {
          return { ok: false, reason: 'Tile occupied' };
        }
      }

      if (!options?.ignoreGhost && state.ghostGrid[idx] > 0) {
        return { ok: false, reason: 'Ghost already queued here' };
      }

      const res = state.resources[idx];
      if (res === 'ferrium' || res === 'quartz' || res === 'vita_patch') {
        hasValidResource = true;
      }
    }
  }

  if (type === 'mining_rig' && !hasValidResource) {
    return { ok: false, reason: 'Mining Rig must overlap an Ore Crater or Vita Patch' };
  }

  return { ok: true };
}

export function defaultRecipeForBuilding(type: BuildingType): RecipeId | undefined {
  if (type === 'refiner') return 'ferrium_smelting';
  if (type === 'assembler') return 'mech_frame';
  return undefined;
}

export function placeSolidBuilding(
  state: WorldState,
  type: BuildingType,
  x: number,
  z: number,
  dir: Dir,
  recipeId?: RecipeId,
  filterItem?: ItemId | null
): BuildingEntity {
  const def = BUILDINGS[type];
  const id = state.nextEntityId++;

  const resolvedRecipe = recipeId ?? defaultRecipeForBuilding(type);
  const entity: BuildingEntity = {
    id,
    type,
    x,
    z,
    w: def.w,
    h: def.h,
    dir,
    recipeId: resolvedRecipe,
    filterItem: filterItem ?? null,
    coreOutFilters:
      type === 'anchor_core' || type === 'outpost_alpha'
        ? [null, null, null, null]
        : undefined,
    inputs: {},
    outputItem: null,
    outputCount: 0,
    progress: 0,
    fuelKind: null,
    beltItem: null,
    bridgeNS: null,
    bridgeEW: null,
    rrIndex: 0,
    powered: type === 'anchor_core',
    status: 'idle',
    hp: def.maxHp,
    maxHp: def.maxHp,
    cooldown: 0,
  };

  state.buildings[id] = entity;
  for (let dz = 0; dz < def.h; dz++) {
    for (let dx = 0; dx < def.w; dx++) {
      state.buildingGrid[tileIdx(x + dx, z + dz)] = id;
    }
  }
  return entity;
}

export function removeBuilding(state: WorldState, id: number, refundToDepot: boolean): boolean {
  const b = state.buildings[id];
  if (!b) return false;
  const def = BUILDINGS[b.type];
  if (!def.buildable) return false;

  for (let dz = 0; dz < b.h; dz++) {
    for (let dx = 0; dx < b.w; dx++) {
      const idx = tileIdx(b.x + dx, b.z + dz);
      if (state.buildingGrid[idx] === id) {
        state.buildingGrid[idx] = 0;
      }
    }
  }

  if (refundToDepot) {
    for (const [item, qty] of Object.entries(def.cost)) {
      if (qty) {
        state.depot[item as ItemId] = (state.depot[item as ItemId] ?? 0) + qty;
      }
    }
  }

  delete state.buildings[id];
  return true;
}

export function removeGhost(state: WorldState, ghostId: number): boolean {
  const g = state.ghosts[ghostId];
  if (!g) return false;
  for (let dz = 0; dz < g.h; dz++) {
    for (let dx = 0; dx < g.w; dx++) {
      const idx = tileIdx(g.x + dx, g.z + dz);
      if (state.ghostGrid[idx] === ghostId) {
        state.ghostGrid[idx] = 0;
      }
    }
  }
  delete state.ghosts[ghostId];
  return true;
}
