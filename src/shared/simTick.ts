import { recordDepotDeposit, tickBelts } from './beltSystem.ts';
import {
  firePlayerWeaponAt,
  simGroundHeightAt,
  startPlayerZipline,
  tickPlayersAndCombat,
  triggerPlayerJump,
} from './combatSystem.ts';
import {
  MAP_SIZE,
  PLAYER_PALETTE,
  rotateDir,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
  TICK_DT,
  tileIdx,
} from './constants.ts';
import { canAffordCost, deductCost, tickDrones } from './droneSystem.ts';
import { tickMachines } from './machineSystem.ts';
import {
  canPlaceBuilding,
  defaultRecipeForBuilding,
  hasAnchorCoreDeployedOrQueued,
  isBuildingUnlocked,
  isRecipeUnlocked,
  placeSolidBuilding,
  removeBuilding,
  removeGhost,
} from './mapGen.ts';
import { updatePowerNetwork } from './powerSystem.ts';
import {
  ARMORY_GEAR,
  BUILDINGS,
  CONTRACTS,
  CORE_TOOL_RESEARCH,
  getToolLevel,
  MAX_TOOL_LEVEL,
} from './registry.ts';
import type {
  BuildingType,
  Dir,
  GameCommand,
  GhostEntity,
  ItemId,
  PlayerEntity,
  RecipeId,
  SyncSnapshot,
  ToolLevel,
  WorldState,
} from './types.ts';

export function ensurePlayer(
  state: WorldState,
  playerId: string,
  name?: string,
  isBot = false
): PlayerEntity {
  const existing = state.players[playerId];
  if (existing) return existing;

  const idx = Object.keys(state.players).length;
  const color = isBot
    ? '#f59e0b'
    : PLAYER_PALETTE[idx % PLAYER_PALETTE.length];
  const spawnOffset = (idx % 4) * 1.8 - 2.7;
  const sx = STARTER_SPAWN_X + spawnOffset;
  const sz = STARTER_SPAWN_Z;

  const p: PlayerEntity = {
    id: playerId,
    name: name ?? (isBot ? 'COMP-7 [Bot]' : `Engineer ${idx + 1}`),
    color,
    isBot,
    x: sx,
    y: simGroundHeightAt(state, sx, sz),
    vy: 0,
    z: sz,
    moveX: 0,
    moveZ: 0,
    facing: 0,
    hp: 100,
    maxHp: 100,
    fireCooldown: 0,
    cursorX: STARTER_SPAWN_X - 2,
    cursorZ: STARTER_SPAWN_Z - 6,
    selectedTool: hasAnchorCoreDeployedOrQueued(state) ? 'belt' : 'anchor_core',
    zipline: null,
    droneTargetGhostId: null,
  };
  state.players[playerId] = p;
  return p;
}

function enqueueGhost(
  state: WorldState,
  player: PlayerEntity,
  buildingType: BuildingType,
  x: number,
  z: number,
  dir: Dir,
  recipeId?: RecipeId,
  filterItem?: ItemId | null,
  fromBlueprint = false
): boolean {
  if (!isBuildingUnlocked(state, buildingType)) return false;

  const def = BUILDINGS[buildingType];
  const bpLvl = getToolLevel(state, 'blueprint');
  const validRecipe =
    recipeId && isRecipeUnlocked(state, recipeId)
      ? recipeId
      : defaultRecipeForBuilding(buildingType);

  // Blueprint Lv.3+: Stamping over an existing same-type facility updates its dir, recipe & filter in place!
  if (fromBlueprint && bpLvl >= 3 && inBounds(x, z)) {
    const existingBId = state.buildingGrid[tileIdx(x, z)];
    if (existingBId > 0) {
      const existingB = state.buildings[existingBId];
      if (existingB && existingB.type === buildingType && existingB.x === x && existingB.z === z) {
        existingB.dir = dir;
        if (validRecipe && (buildingType === 'refiner' || buildingType === 'assembler')) {
          existingB.recipeId = validRecipe;
        }
        if (filterItem !== undefined && (buildingType === 'splitter' || buildingType === 'stash_port')) {
          existingB.filterItem = filterItem;
        }
        return true;
      }
    }
  }

  // If same-type belt already exists here, simply rotate its direction immediately!
  if (def.w === 1 && def.h === 1 && inBounds(x, z)) {
    const existingBId = state.buildingGrid[tileIdx(x, z)];
    if (existingBId > 0) {
      const existingB = state.buildings[existingBId];
      if (existingB && existingB.type === buildingType) {
        existingB.dir = dir;
        if (filterItem !== undefined && (buildingType === 'splitter' || buildingType === 'stash_port')) {
          existingB.filterItem = filterItem;
        }
        return true;
      }
    }
    const existingGId = state.ghostGrid[tileIdx(x, z)];
    if (existingGId > 0) {
      const existingG = state.ghosts[existingGId];
      if (existingG && existingG.type === buildingType) {
        existingG.dir = dir;
        return true;
      }
      removeGhost(state, existingGId);
    }
  }

  const check = canPlaceBuilding(state, buildingType, x, z, {
    allowReplaceBelt: true,
    ignoreGhost: false,
  });
  if (!check.ok) return false;

  // Blueprint Lv.4: Instant Powered Belt/Splitter Nanoforge Stamp!
  const isLogistics =
    buildingType === 'belt' ||
    buildingType === 'splitter' ||
    buildingType === 'merger' ||
    buildingType === 'belt_bridge';
  if (
    fromBlueprint &&
    bpLvl >= 4 &&
    isLogistics &&
    state.powerGrid[tileIdx(x, z)] === 1 &&
    canAffordCost(state.depot, def.cost)
  ) {
    const prevId = state.buildingGrid[tileIdx(x, z)];
    if (prevId > 0) removeBuilding(state, prevId, true);
    deductCost(state.depot, def.cost);
    placeSolidBuilding(state, buildingType, x, z, dir, validRecipe, filterItem ?? null);
    state.events.push({ kind: 'weld', x: x + 0.5, z: z + 0.5, color: player.color });
    return true;
  }

  const id = state.nextEntityId++;
  const ghost: GhostEntity = {
    id,
    type: buildingType,
    x,
    z,
    w: def.w,
    h: def.h,
    dir,
    recipeId: validRecipe,
    filterItem: filterItem ?? null,
    fromBlueprint,
    placedBy: player.id,
    placedByColor: player.color,
    buildProgress: 0,
  };

  state.ghosts[id] = ghost;
  for (let dz = 0; dz < def.h; dz++) {
    for (let dx = 0; dx < def.w; dx++) {
      state.ghostGrid[tileIdx(x + dx, z + dz)] = id;
    }
  }
  return true;
}

function inBounds(x: number, z: number): boolean {
  return x >= 0 && z >= 0 && x < MAP_SIZE && z < MAP_SIZE;
}

export function applyCommand(state: WorldState, cmd: GameCommand): void {
  const player = state.players[cmd.playerId];
  if (!player) return;

  switch (cmd.type) {
    case 'move_input': {
      player.moveX = Math.max(-1, Math.min(1, cmd.moveX));
      player.moveZ = Math.max(-1, Math.min(1, cmd.moveZ));
      player.facing = cmd.facing;
      break;
    }

    case 'jump': {
      triggerPlayerJump(state, player);
      break;
    }

    case 'cursor_move': {
      player.cursorX = cmd.x;
      player.cursorZ = cmd.z;
      player.selectedTool = cmd.tool;
      break;
    }

    case 'place_ghost': {
      enqueueGhost(
        state,
        player,
        cmd.buildingType,
        cmd.x,
        cmd.z,
        cmd.dir,
        cmd.recipeId,
        cmd.filterItem,
        false
      );
      break;
    }

    case 'place_blueprint': {
      for (const entry of cmd.entries) {
        let rdx = entry.dx;
        let rdz = entry.dz;
        for (let r = 0; r < cmd.rotation; r++) {
          const tmp = rdx;
          rdx = -rdz;
          rdz = tmp;
        }
        const bDir = rotateDir(entry.dir, cmd.rotation);
        enqueueGhost(
          state,
          player,
          entry.type,
          cmd.x + rdx,
          cmd.z + rdz,
          bDir,
          entry.recipeId,
          entry.filterItem,
          true
        );
      }
      break;
    }

    case 'demolish': {
      if (!inBounds(cmd.x, cmd.z)) break;
      const deconLvl = getToolLevel(state, 'deconstructor');
      const radius = cmd.bulk ? (deconLvl >= 4 ? 2 : deconLvl >= 3 ? 1 : 0) : 0;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const tx = cmd.x + dx;
          const tz = cmd.z + dz;
          if (!inBounds(tx, tz)) continue;
          const idx = tileIdx(tx, tz);
          const gId = state.ghostGrid[idx];
          if (gId > 0) {
            removeGhost(state, gId);
            continue;
          }
          const bId = state.buildingGrid[idx];
          if (bId > 0) {
            removeBuilding(state, bId, true);
          }
        }
      }
      break;
    }

    case 'configure_building': {
      const b = state.buildings[cmd.buildingId];
      if (!b) break;
      if (cmd.recipeId !== undefined && isRecipeUnlocked(state, cmd.recipeId)) {
        b.recipeId = cmd.recipeId;
        b.progress = 0;
        b.inputs = {};
        b.outputItem = null;
        b.outputCount = 0;
      }
      if (cmd.filterItem !== undefined && (b.type === 'stash_port' || b.type === 'splitter')) {
        b.filterItem = cmd.filterItem;
      }
      if (cmd.coreSlot && b.coreOutFilters) {
        b.coreOutFilters[cmd.coreSlot.dir] = cmd.coreSlot.item;
      }
      break;
    }

    case 'repair_building': {
      const b = state.buildings[cmd.buildingId];
      if (!b || b.hp >= b.maxHp) break;
      const scanLvl = getToolLevel(state, 'scanner');
      const maxReach = 14 + (scanLvl - 1) * 2.0;
      const cx = b.x + b.w * 0.5;
      const cz = b.z + b.h * 0.5;
      if ((cx - player.x) ** 2 + (cz - player.z) ** 2 > maxReach * maxReach) break;
      if (scanLvl < 3 && b.hp < b.maxHp * 0.5 && (state.depot.ferrium_plate ?? 0) > 0) {
        state.depot.ferrium_plate--;
      }
      const healAmt = scanLvl >= 4 ? b.maxHp : scanLvl === 3 ? 200 : scanLvl === 2 ? 130 : 80;
      b.hp = Math.min(b.maxHp, b.hp + healAmt);
      state.events.push({ kind: 'weld', x: cx, z: cz, color: player.color });
      break;
    }

    case 'harvest_node': {
      if (!inBounds(cmd.x, cmd.z)) break;
      const scanLvl = getToolLevel(state, 'scanner');
      const maxRange = scanLvl === 4 ? 14.5 : scanLvl === 3 ? 13.0 : scanLvl === 2 ? 11.5 : 9.5;
      const d2 = (cmd.x + 0.5 - player.x) ** 2 + (cmd.z + 0.5 - player.z) ** 2;
      if (d2 > maxRange * maxRange) break;
      const yieldQty = scanLvl === 4 ? 22 : scanLvl === 3 ? 14 : scanLvl === 2 ? 8 : 4;
      const res = state.resources[tileIdx(cmd.x, cmd.z)];
      if (res === 'ferrium') {
        recordDepotDeposit(state, 'ferrium_plate', yieldQty);
        state.events.push({ kind: 'harvest', x: cmd.x + 0.5, z: cmd.z + 0.5, color: '#fbbf24' });
      } else if (res === 'quartz') {
        recordDepotDeposit(state, 'aether_quartz', yieldQty);
        state.events.push({ kind: 'harvest', x: cmd.x + 0.5, z: cmd.z + 0.5, color: '#e2e8f0' });
      } else if (res === 'vita_patch') {
        recordDepotDeposit(state, 'vita_pod', yieldQty);
        state.events.push({ kind: 'harvest', x: cmd.x + 0.5, z: cmd.z + 0.5, color: '#34d399' });
      }
      break;
    }

    case 'ride_zipline': {
      startPlayerZipline(state, player, cmd.targetX, cmd.targetZ);
      break;
    }

    case 'fire_weapon': {
      firePlayerWeaponAt(state, player, cmd.targetX, cmd.targetZ);
      break;
    }

    case 'unlock_gear': {
      const def = ARMORY_GEAR[cmd.gearId];
      if (!def || state.unlockedGear[cmd.gearId]) break;
      if (def.unlockTier > state.techTier) break;
      if (!canAffordCost(state.depot, def.cost)) break;
      deductCost(state.depot, def.cost);
      state.unlockedGear[cmd.gearId] = true;
      state.events.push({
        kind: 'milestone',
        x: player.x,
        z: player.z,
        text: `Squad Armory Upgraded: ${def.name} equipped for all players!`,
      });
      break;
    }

    case 'start_tool_research': {
      if (state.activeResearch) break;
      if (!hasAnchorCoreDeployedOrQueued(state, false)) break;
      const toolDef = CORE_TOOL_RESEARCH[cmd.toolId];
      if (!toolDef) break;
      if (!state.toolLevels) {
        state.toolLevels = { scanner: 1, deconstructor: 1, blueprint: 1, fabricator: 1 };
      }
      const curLvl = state.toolLevels[cmd.toolId] ?? 1;
      if (curLvl >= MAX_TOOL_LEVEL) break;
      const nextLvl = (curLvl + 1) as ToolLevel;
      const spec = toolDef.tiers[nextLvl];
      if (!spec || spec.unlockTier > state.techTier) break;
      if (!canAffordCost(state.depot, spec.cost)) break;

      deductCost(state.depot, spec.cost);
      state.activeResearch = {
        toolId: cmd.toolId,
        targetLevel: nextLvl,
        progress: 0,
        duration: spec.researchTime,
      };
      break;
    }

    case 'cancel_tool_research': {
      const res = state.activeResearch;
      if (!res) break;
      const spec = CORE_TOOL_RESEARCH[res.toolId]?.tiers[res.targetLevel];
      if (spec) {
        for (const [item, qty] of Object.entries(spec.cost)) {
          if (qty) {
            state.depot[item as ItemId] = (state.depot[item as ItemId] ?? 0) + qty;
          }
        }
      }
      state.activeResearch = null;
      break;
    }

    case 'submit_contract': {
      const c = CONTRACTS[cmd.contractId];
      if (!c || state.completedContracts[cmd.contractId] || state.wave.active) break;

      if (c.requiresOutpostPower) {
        const outpost = Object.values(state.buildings).find((b) => b.type === 'outpost_alpha');
        if (!outpost || !outpost.powered) break;
      }
      if (c.requiresSpirePower) {
        const spire = Object.values(state.buildings).find((b) => b.type === 'orbital_spire');
        if (!spire || !spire.powered) break;
      }
      if (!canAffordCost(state.depot, c.cost)) break;
      deductCost(state.depot, c.cost);

      if (cmd.contractId === 'tier1_bootstrap') {
        state.bootstrapDone = true;
        state.completedContracts.tier1_bootstrap = true;
        state.events.push({
          kind: 'milestone',
          x: 48,
          z: 68,
          text: 'Phase 1 Complete! Unlocked Assembler, Autocannon Turret, Steam Boiler & Overpass.',
        });
      } else if (cmd.contractId === 'tier3_logistics_grid') {
        state.techTier = 3;
        state.completedContracts.tier3_logistics_grid = true;
        state.events.push({
          kind: 'milestone',
          x: 25.5,
          z: 25.5,
          text: 'Tier 3 Unlocked! Protocol Stash Ports & Stabilizer Core Matrix ready!',
        });
      } else if (c.triggersWave) {
        const dur = c.triggersWave === 'outpost' ? 45 : 60;
        state.wave = {
          active: true,
          kind: c.triggersWave,
          timer: dur,
          duration: dur,
          spawnTimer: 0.8,
        };
        state.events.push({
          kind: 'wave_start',
          x: c.triggersWave === 'outpost' ? 25.5 : 76,
          z: c.triggersWave === 'outpost' ? 25.5 : 18,
          text:
            c.triggersWave === 'outpost'
              ? 'ALERT: Outpost Alpha Stabilization Wave initiated (45s)! Defend together!'
              : 'FINALE ALERT: Orbital Spire Resonance Wave initiated (60s)! Hold the ridge!',
        });
      }
      break;
    }

    case 'add_ping': {
      state.pings.push({
        id: state.nextEntityId++,
        x: cmd.x,
        z: cmd.z,
        label: cmd.label.slice(0, 48),
        color: player.color,
        author: player.name,
        ttl: 14,
      });
      if (state.pings.length > 8) state.pings.shift();
      break;
    }

    case 'save_blueprint': {
      const bpLvl = getToolLevel(state, 'blueprint');
      const maxEntries = bpLvl === 4 ? 340 : bpLvl === 3 ? 220 : bpLvl === 2 ? 140 : 80;
      const maxSlots = bpLvl === 4 ? 24 : bpLvl === 3 ? 16 : bpLvl === 2 ? 12 : 8;
      if (cmd.entries.length === 0 || cmd.entries.length > maxEntries) break;
      state.blueprints.push({
        id: `bp-${state.nextEntityId++}`,
        name: cmd.name.slice(0, 28) || 'Custom Module',
        author: player.name,
        entries: cmd.entries,
      });
      if (state.blueprints.length > maxSlots) state.blueprints.shift();
      break;
    }

    case 'toggle_bot': {
      const botId = 'bot-comp7';
      delete state.players['bot-ada7'];
      if (state.players[botId]) {
        delete state.players[botId];
      } else {
        ensurePlayer(state, botId, 'COMP-7 [Bot]', true);
      }
      break;
    }
  }
}

function tickToolResearch(state: WorldState, dt: number): void {
  const res = state.activeResearch;
  if (!res) return;
  if (!hasAnchorCoreDeployedOrQueued(state, false)) return;

  const gridFactor = Math.max(0.25, state.powerStats.satisfaction);
  const outpostLabBoost = state.outpostReclaimed ? 1.35 : 1.0;
  res.progress = Math.min(1, res.progress + (dt / Math.max(1, res.duration)) * gridFactor * outpostLabBoost);

  if (res.progress >= 1) {
    if (!state.toolLevels) {
      state.toolLevels = { scanner: 1, deconstructor: 1, blueprint: 1, fabricator: 1 };
    }
    state.toolLevels[res.toolId] = res.targetLevel;
    const def = CORE_TOOL_RESEARCH[res.toolId];
    const spec = def.tiers[res.targetLevel];
    state.activeResearch = null;
    const hub = Object.values(state.buildings).find((b) => b.type === 'anchor_core');
    state.events.push({
      kind: 'milestone',
      x: hub ? hub.x + 2 : STARTER_SPAWN_X,
      z: hub ? hub.z + 2 : STARTER_SPAWN_Z,
      text: `Research Complete: ${def.name} Lv.${res.targetLevel} (${spec.title})!`,
    });
  }
}

export function stepWorld(
  state: WorldState,
  commands: GameCommand[] = [],
  dt = TICK_DT
): void {
  state.events = [];
  for (const cmd of commands) {
    applyCommand(state, cmd);
  }

  state.tick++;

  updatePowerNetwork(state);
  tickDrones(state, dt);
  tickBelts(state, dt);
  tickMachines(state, dt);
  tickToolResearch(state, dt);
  tickPlayersAndCombat(state, dt);

  for (let i = state.pings.length - 1; i >= 0; i--) {
    state.pings[i].ttl -= dt;
    if (state.pings[i].ttl <= 0) {
      state.pings.splice(i, 1);
    }
  }
}

export function extractSnapshot(state: WorldState): SyncSnapshot {
  return {
    tick: state.tick,
    nextEntityId: state.nextEntityId,
    buildings: state.buildings,
    ghosts: state.ghosts,
    pylonLinks: state.pylonLinks,
    powerStats: state.powerStats,
    depot: state.depot,
    depotRates: state.depotRates,
    pollutionLevel: state.pollutionLevel ?? 0,
    pollutionRate: state.pollutionRate ?? 0,
    toolLevels: state.toolLevels ?? { scanner: 1, deconstructor: 1, blueprint: 1, fabricator: 1 },
    activeResearch: state.activeResearch ?? null,
    techTier: state.techTier,
    bootstrapDone: state.bootstrapDone,
    outpostReclaimed: state.outpostReclaimed,
    spireCoresDelivered: state.spireCoresDelivered,
    spireCompleted: state.spireCompleted,
    unlockedGear: state.unlockedGear,
    completedContracts: state.completedContracts,
    wave: state.wave,
    players: state.players,
    enemies: state.enemies,
    blueprints: state.blueprints,
    pings: state.pings,
    events: state.events,
  };
}
