import {
  ALL_ITEM_IDS,
  BUILDINGS,
  RECIPES,
  STARTER_BLUEPRINTS,
} from './registry.ts';
import {
  inBounds,
  MAP_SIZE,
  OUTPOST_TILE_X,
  OUTPOST_TILE_Z,
  SPIRE_TILE_X,
  SPIRE_TILE_Z,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
  tileIdx,
} from './constants.ts';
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

/**
 * Stamps an irregular, curved, branching Factorio-style geological ore seam
 * (bent spine + multi-harmonic boundary warp + angled secondary fork) so deposits NEVER look circular!
 */
function paintOrganicVein(
  grid: ResourceKind[],
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  angleRad: number,
  val: ResourceKind,
  predicate?: (x: number, z: number) => boolean
): void {
  const maxR = Math.max(rx, rz) + 5;
  const minX = Math.max(1, Math.floor(cx - maxR));
  const maxX = Math.min(MAP_SIZE - 2, Math.ceil(cx + maxR));
  const minZ = Math.max(1, Math.floor(cz - maxR));
  const maxZ = Math.min(MAP_SIZE - 2, Math.ceil(cz + maxR));
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dz = z - cz;
      const lx = dx * cosA + dz * sinA;
      // Curved geological fault-line spine (zero-phase at lx=0 so (cx, cz) is always rich core!)
      const bendSign = (cx + cz) % 2 === 0 ? 1 : -1;
      const spineBend =
        bendSign * rz * 0.56 * Math.sin((lx / Math.max(2.2, rx)) * 2.05);
      const lz = -dx * sinA + dz * cosA - spineBend;
      const theta = Math.atan2(lz, lx);
      const warp =
        1.0 +
        0.26 * Math.sin(theta * 3.0 + cx * 0.41) +
        0.18 * Math.cos(theta * 5.0 - cz * 0.33) +
        0.11 * Math.sin(x * 0.73 + z * 0.61);
      const dNorm = (lx / (rx * warp)) ** 2 + (lz / (rz * warp)) ** 2;

      // Angled secondary fork spur branching off one end of the seam
      const forkCos = 0.766;
      const forkSin = 0.643;
      const fx = (lx - rx * 0.42) * forkCos + (lz - rz * 0.55) * forkSin;
      const fz = -(lx - rx * 0.42) * forkSin + (lz - rz * 0.55) * forkCos;
      const dFork = (fx / (rx * 0.62)) ** 2 + (fz / (rz * 0.56)) ** 2;

      if (dNorm <= 1.0 || dFork <= 1.0) {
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

  // Sculpt wide 160x160 asymmetric stepped terrain:
  // - Expansive Southern & Eastern Industrial Lowlands (elev 0) with scattered elevated mesas (elev 1)
  // - North-Western Canyon Badlands (elev 1) with sheer jumpable cliff rims
  // - North-Eastern High Crater Plateau (elev 2)
  for (let z = 0; z < MAP_SIZE; z++) {
    for (let x = 0; x < MAP_SIZE; x++) {
      const cliffWave = Math.round(
        Math.sin(x * 0.085) * 4.2 + Math.cos(z * 0.07) * 2.8 + Math.sin((x + z) * 0.04) * 2.2
      );
      const canyonSouthZ = 74 + cliffWave;
      const ridgeWestX = 98 + Math.round(Math.sin(z * 0.09) * 4.0);
      const ridgeSouthZ = 66 + Math.round(Math.cos(x * 0.08) * 3.5);

      let elev = 0;
      // Multi-harmonic angular crag warp for South-West Overlook Butte (zero-phased at due South theta = PI/2 so (24,144)->(24,146) cliff-jump test stays exact!)
      const swDx = x - 24;
      const swDz = z - 134;
      const swTheta = Math.atan2(swDz, swDx);
      const swSouthPin = Math.cos(swTheta - Math.PI * 0.5); // 0 at due South (x=24, z>134), ±1 on E/W flanks
      const swCrag =
        1.0 +
        swSouthPin * (0.24 * Math.sin(swTheta * 3.0 + 0.6) + 0.15 * Math.cos(swTheta * 5.0 - 0.8)) +
        0.07 * Math.sin(x * 0.37 + z * 0.29) * Math.abs(swSouthPin);

      // Multi-harmonic angular crag warp for East-Central Iron Mesa (preserving West ramp connection at x=127, z=92..95)
      const ecDx = x - 138;
      const ecDz = z - 94;
      const ecTheta = Math.atan2(ecDz, ecDx);
      const ecCrag =
        1.0 +
        0.25 * Math.sin(ecTheta * 3.0 - 0.45) +
        0.16 * Math.cos(ecTheta * 4.0 + 1.1) +
        0.09 * Math.sin(ecTheta * 7.0 + 0.3) +
        0.06 * Math.cos(x * 0.31 - z * 0.27);

      if (x >= ridgeWestX && z < ridgeSouthZ) {
        elev = 2;
      } else if (z < canyonSouthZ && x < ridgeWestX + 6) {
        elev = 1;
      } else if (swDx * swDx / (196 * swCrag * swCrag) + swDz * swDz / (121 * swCrag * swCrag) <= 1.0) {
        elev = 1;
      } else if (ecDx * ecDx / (182 * ecCrag * ecCrag) + ecDz * ecDz / (144 * ecCrag * ecCrag) <= 1.0) {
        elev = 1;
      }
      elevations[tileIdx(x, z)] = elev;
    }
  }

  // Flatten buildable basins & landmark clearings
  paintCircle(elevations, STARTER_SPAWN_X, STARTER_SPAWN_Z - 4, 24, 0); // Crash Landing Clearing (no preplaced Core!)
  paintCircle(elevations, OUTPOST_TILE_X + 1, OUTPOST_TILE_Z + 1, 18, 1); // Supply Outpost Plateau
  paintCircle(elevations, SPIRE_TILE_X + 2, SPIRE_TILE_Z + 2, 18, 2); // Rocket Silo Crater Rim

  // Carve asymmetric walkable passes/ramps (leaving long stretches of sheer cliff ledges for Spacebar Ledge-Jumping!)
  // Ramp 1: Western Canyon Pass (elev 0 <-> elev 1) at x = 44..47
  for (let z = 69; z <= 81; z++) {
    for (let x = 44; x <= 47; x++) {
      elevations[tileIdx(x, z)] = z < 75 ? 1 : 0;
      if (z >= 74 && z <= 76) ramps[tileIdx(x, z)] = 1;
    }
  }
  // Ramp 2: Central Badlands Pass (elev 0 <-> elev 1) at x = 84..87
  for (let z = 68; z <= 80; z++) {
    for (let x = 84; x <= 87; x++) {
      elevations[tileIdx(x, z)] = z < 74 ? 1 : 0;
      if (z >= 73 && z <= 75) ramps[tileIdx(x, z)] = 1;
    }
  }
  // Ramp 3: High Ridge Ascent (elev 1 <-> elev 2) at z = 36..39, x = 93..103
  for (let z = 36; z <= 39; z++) {
    for (let x = 93; x <= 103; x++) {
      elevations[tileIdx(x, z)] = x >= 98 ? 2 : 1;
      if (x >= 97 && x <= 99) ramps[tileIdx(x, z)] = 1;
    }
  }
  // Ramp 4: SW Mesa Access Ramp (elev 0 <-> elev 1) at x = 35..38, z = 128..131
  for (let z = 129; z <= 132; z++) {
    for (let x = 33; x <= 40; x++) {
      elevations[tileIdx(x, z)] = x <= 36 ? 1 : 0;
      if (x >= 35 && x <= 37) ramps[tileIdx(x, z)] = 1;
    }
  }
  // Ramp 5: East Mesa Access Ramp (elev 0 <-> elev 1) at x = 126..133, z = 92..95
  for (let z = 92; z <= 95; z++) {
    for (let x = 123; x <= 130; x++) {
      elevations[tileIdx(x, z)] = x >= 127 ? 1 : 0;
      if (x >= 125 && x <= 127) ramps[tileIdx(x, z)] = 1;
    }
  }

  const sameElevNoRamp = (targetElev: number) => (x: number, z: number) =>
    elevations[tileIdx(x, z)] === targetElev && ramps[tileIdx(x, z)] === 0;
  const clearOfStarterRing = (x: number, z: number) =>
    sameElevNoRamp(0)(x, z) &&
    (Math.abs(x - STARTER_SPAWN_X) > 9 || Math.abs(z - STARTER_SPAWN_Z) > 9);

  // =========================================================================
  // UNEVEN, ELONGATED FACTORIO-STYLE GEOLOGICAL SEAMS (ZERO CIRCLES!)
  // =========================================================================
  // 1. Starter Landing Area (around 76, 116):
  //    Elongated curved Ferrium Iron seam WSW (~58, 119) & ragged Biomass thicket ENE (~104, 107)
  paintOrganicVein(resources, 58, 119, 5.4, 2.05, 1.15, 'ferrium', clearOfStarterRing);
  paintOrganicVein(resources, 104, 107, 5.8, 1.95, -0.62, 'vita_patch', clearOfStarterRing);

  // 2. Mid-Distance Uneven Lowland Expansion (40-65 tiles out — rewards long belt buses!):
  paintOrganicVein(resources, 28, 104, 7.4, 2.3, -0.62, 'ferrium', sameElevNoRamp(0)); // Rich West Motherlode
  paintOrganicVein(resources, 56, 148, 5.8, 1.95, 0.36, 'vita_patch', sameElevNoRamp(0)); // SW Marsh
  paintOrganicVein(resources, 118, 136, 6.6, 2.15, 0.72, 'ferrium', sameElevNoRamp(0)); // SE Iron Seam
  paintOrganicVein(resources, 142, 124, 6.2, 2.1, -0.48, 'vita_patch', sameElevNoRamp(0)); // Far East Biomass
  paintOrganicVein(resources, 140, 94, 5.4, 1.9, 0.38, 'ferrium', sameElevNoRamp(1)); // East Mesa High-Grade Seam
  paintOrganicVein(resources, 22, 134, 4.4, 1.65, -0.32, 'quartz', sameElevNoRamp(1)); // Early Risky SW Mesa Quartz!

  // 3. North-Western Canyon Badlands (elev 1 — Asymmetric Quartz & Iron Veins):
  paintOrganicVein(resources, 19, 56, 6.4, 2.05, 0.54, 'quartz', sameElevNoRamp(1));
  paintOrganicVein(resources, 62, 31, 6.8, 2.15, -0.44, 'quartz', sameElevNoRamp(1));
  paintOrganicVein(resources, 22, 20, 6.5, 2.1, 0.28, 'ferrium', sameElevNoRamp(1));
  paintOrganicVein(resources, 72, 54, 5.2, 1.8, -0.64, 'vita_patch', sameElevNoRamp(1));

  // 4. North-Eastern High Crater Rim (elev 2 — Deep Endgame Motherlodes):
  paintOrganicVein(resources, 110, 48, 7.2, 2.25, 0.42, 'quartz', sameElevNoRamp(2));
  paintOrganicVein(resources, 145, 40, 6.8, 2.15, -0.5, 'quartz', sameElevNoRamp(2));
  paintOrganicVein(resources, 116, 14, 7.0, 2.15, 0.22, 'ferrium', sameElevNoRamp(2));

  const depot = {} as Record<ItemId, number>;
  for (const id of ALL_ITEM_IDS) {
    depot[id] = 0;
  }
  // Bootstrap plates & fuel carried in drop-pod inventory to build your first drills, smelter & belts
  depot.ferrium_plate = 95;
  depot.vita_pod = 18;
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
    pollutionLevel: 0,
    pollutionRate: 0,
    toolLevels: {
      scanner: 1,
      deconstructor: 1,
      blueprint: 1,
      fabricator: 1,
    },
    activeResearch: null,
    techTier: 1,
    bootstrapDone: false,
    outpostReclaimed: false,
    spireCoresDelivered: 0,
    spireCompleted: false,
    unlockedGear: {
      zipline_harness: true,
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

  // Dormant Frontier Landmarks ONLY — Command Hub (anchor_core) is NEVER preplaced!
  placeSolidBuilding(state, 'outpost_alpha', OUTPOST_TILE_X, OUTPOST_TILE_Z, 0);
  placeSolidBuilding(state, 'orbital_spire', SPIRE_TILE_X, SPIRE_TILE_Z, 0);

  // Asymmetric Alien Biter Spawner Nests guarding lowland approaches & rich distant veins
  const nestCoords: Array<[number, number, number]> = [
    [34, 86, 160], // NW Lowland Badlands Outrider Nest (absorbs early factory smog!)
    [18, 136, 180], // SW Mesa Quartz guard
    [25, 50, 220], // NW Canyon Quartz guard
    [56, 33, 220], // Central Canyon Quartz guard
    [113, 43, 340], // NE Crater Rim guard
    [140, 34, 340], // Far NE Crater Rim guard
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

    const deconLvl = state.toolLevels?.deconstructor ?? 1;
    if (deconLvl >= 2) {
      if (b.beltItem) {
        state.depot[b.beltItem.item] = (state.depot[b.beltItem.item] ?? 0) + 1;
      }
      if (b.bridgeNS) {
        state.depot[b.bridgeNS.item] = (state.depot[b.bridgeNS.item] ?? 0) + 1;
      }
      if (b.bridgeEW) {
        state.depot[b.bridgeEW.item] = (state.depot[b.bridgeEW.item] ?? 0) + 1;
      }
      for (const [inItem, inQty] of Object.entries(b.inputs)) {
        if (inQty && inQty > 0) {
          state.depot[inItem as ItemId] = (state.depot[inItem as ItemId] ?? 0) + inQty;
        }
      }
      if (b.outputItem && b.outputCount > 0) {
        state.depot[b.outputItem] = (state.depot[b.outputItem] ?? 0) + b.outputCount;
      }
    }

    if (deconLvl >= 4 && b.progress >= 0.4) {
      if ((b.type === 'refiner' || b.type === 'assembler') && b.recipeId && RECIPES[b.recipeId]) {
        const rec = RECIPES[b.recipeId];
        state.depot[rec.output] = (state.depot[rec.output] ?? 0) + rec.outputCount;
      } else if (b.type === 'planter') {
        state.depot.vita_pod = (state.depot.vita_pod ?? 0) + 1;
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
