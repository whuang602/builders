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
  removeBuilding,
  removeGhost,
} from './mapGen.ts';
import { updatePowerNetwork } from './powerSystem.ts';
import { ARMORY_GEAR, BUILDINGS, CONTRACTS } from './registry.ts';
import type {
  BuildingType,
  Dir,
  GameCommand,
  GhostEntity,
  ItemId,
  PlayerEntity,
  RecipeId,
  SyncSnapshot,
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
  filterItem?: ItemId | null
): boolean {
  if (!isBuildingUnlocked(state, buildingType)) return false;

  const def = BUILDINGS[buildingType];
  // If same-type belt already exists here, simply rotate its direction immediately!
  if (def.w === 1 && def.h === 1) {
    const existingBId = state.buildingGrid[tileIdx(x, z)];
    if (existingBId > 0) {
      const existingB = state.buildings[existingBId];
      if (existingB && existingB.type === buildingType) {
        existingB.dir = dir;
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

  const validRecipe =
    recipeId && isRecipeUnlocked(state, recipeId)
      ? recipeId
      : defaultRecipeForBuilding(buildingType);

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
        cmd.filterItem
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
          entry.filterItem
        );
      }
      break;
    }

    case 'demolish': {
      if (cmd.x < 0 || cmd.z < 0 || cmd.x >= MAP_SIZE || cmd.z >= MAP_SIZE) break;
      const idx = tileIdx(cmd.x, cmd.z);
      const gId = state.ghostGrid[idx];
      if (gId > 0) {
        removeGhost(state, gId);
        break;
      }
      const bId = state.buildingGrid[idx];
      if (bId > 0) {
        removeBuilding(state, bId, true);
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
      const cx = b.x + b.w * 0.5;
      const cz = b.z + b.h * 0.5;
      if ((cx - player.x) ** 2 + (cz - player.z) ** 2 > 14 * 14) break;
      if (b.hp < b.maxHp * 0.5 && (state.depot.ferrium_plate ?? 0) > 0) {
        state.depot.ferrium_plate--;
      }
      b.hp = Math.min(b.maxHp, b.hp + 80);
      state.events.push({ kind: 'weld', x: cx, z: cz, color: player.color });
      break;
    }

    case 'harvest_node': {
      if (cmd.x < 0 || cmd.z < 0 || cmd.x >= MAP_SIZE || cmd.z >= MAP_SIZE) break;
      const d2 = (cmd.x + 0.5 - player.x) ** 2 + (cmd.z + 0.5 - player.z) ** 2;
      if (d2 > 9.5 * 9.5) break;
      const res = state.resources[tileIdx(cmd.x, cmd.z)];
      if (res === 'ferrium') {
        recordDepotDeposit(state, 'ferrium_plate', 4);
        state.events.push({ kind: 'harvest', x: cmd.x + 0.5, z: cmd.z + 0.5, color: '#fbbf24' });
      } else if (res === 'quartz') {
        recordDepotDeposit(state, 'aether_quartz', 4);
        state.events.push({ kind: 'harvest', x: cmd.x + 0.5, z: cmd.z + 0.5, color: '#e2e8f0' });
      } else if (res === 'vita_patch') {
        recordDepotDeposit(state, 'vita_pod', 4);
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
      if (cmd.entries.length === 0 || cmd.entries.length > 80) break;
      state.blueprints.push({
        id: `bp-${state.nextEntityId++}`,
        name: cmd.name.slice(0, 28) || 'Custom Module',
        author: player.name,
        entries: cmd.entries,
      });
      if (state.blueprints.length > 8) state.blueprints.shift();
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
