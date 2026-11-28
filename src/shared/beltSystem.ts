import {
  BELT_SPEED,
  DIR_DX,
  DIR_DZ,
  inBounds,
  oppositeDir,
  rotateDir,
  tileIdx,
} from './constants.ts';
import { RECIPES } from './registry.ts';
import type { BuildingEntity, Dir, ItemId, WorldState } from './types.ts';

export function recordDepotDeposit(state: WorldState, item: ItemId, count = 1): void {
  state.depot[item] = (state.depot[item] ?? 0) + count;
  state.depotHistory.push({ tick: state.tick, item, count });
}

export function tryAcceptItem(
  state: WorldState,
  target: BuildingEntity,
  item: ItemId,
  moveDir: Dir
): boolean {
  const enterFromDir = oppositeDir(moveDir);

  switch (target.type) {
    case 'belt': {
      if (enterFromDir === target.dir) return false;
      if (target.beltItem) return false;
      target.beltItem = { item, progress: 0, fromDir: enterFromDir };
      return true;
    }
    case 'splitter': {
      if (enterFromDir !== oppositeDir(target.dir)) return false;
      if (target.beltItem) return false;
      target.beltItem = { item, progress: 0, fromDir: enterFromDir };
      return true;
    }
    case 'merger': {
      if (enterFromDir === target.dir) return false;
      if (target.beltItem) return false;
      target.beltItem = { item, progress: 0, fromDir: enterFromDir };
      return true;
    }
    case 'belt_bridge': {
      const isNS = moveDir === 0 || moveDir === 2;
      if (isNS) {
        if (target.bridgeNS) return false;
        target.bridgeNS = { item, progress: 0, fromDir: enterFromDir };
        return true;
      } else {
        if (target.bridgeEW) return false;
        target.bridgeEW = { item, progress: 0, fromDir: enterFromDir };
        return true;
      }
    }
    case 'anchor_core': {
      recordDepotDeposit(state, item, 1);
      return true;
    }
    case 'outpost_alpha': {
      if (!state.outpostReclaimed && !target.powered) return false;
      recordDepotDeposit(state, item, 1);
      return true;
    }
    case 'orbital_spire': {
      if (item !== 'stabilizer_core') return false;
      recordDepotDeposit(state, item, 1);
      if (state.spireCoresDelivered < 20) {
        state.spireCoresDelivered++;
      }
      return true;
    }
    case 'stash_port': {
      if (!target.powered || target.filterItem) return false;
      recordDepotDeposit(state, item, 1);
      return true;
    }
    case 'refiner':
    case 'assembler': {
      if (enterFromDir === target.dir) return false;
      if (!target.recipeId) return false;
      const recipe = RECIPES[target.recipeId];
      const req = recipe.inputs[item];
      if (!req) return false;
      const current = target.inputs[item] ?? 0;
      if (current >= req * 4) return false;
      target.inputs[item] = current + 1;
      return true;
    }
    case 'planter': {
      if (enterFromDir === target.dir) return false;
      if (item !== 'vita_seed') return false;
      const current = target.inputs.vita_seed ?? 0;
      if (current >= 8) return false;
      target.inputs.vita_seed = current + 1;
      return true;
    }
    case 'thermal_bank': {
      if (enterFromDir === target.dir) return false;
      if (item !== 'vita_pod' && item !== 'power_cell') return false;
      const current = target.inputs[item] ?? 0;
      if (current >= 6) return false;
      target.inputs[item] = current + 1;
      return true;
    }
    case 'pulse_turret': {
      if (item !== 'pulse_cartridge') return false;
      const current = target.inputs.pulse_cartridge ?? 0;
      if (current >= 16) return false;
      target.inputs.pulse_cartridge = current + 1;
      return true;
    }
    default:
      return false;
  }
}

export function tryPushFromTile(
  state: WorldState,
  fromX: number,
  fromZ: number,
  moveDir: Dir,
  item: ItemId,
  sourceBuildingId: number
): boolean {
  const nx = fromX + DIR_DX[moveDir];
  const nz = fromZ + DIR_DZ[moveDir];
  if (!inBounds(nx, nz)) return false;
  const targetId = state.buildingGrid[tileIdx(nx, nz)];
  if (targetId <= 0 || targetId === sourceBuildingId) return false;
  const target = state.buildings[targetId];
  if (!target) return false;
  return tryAcceptItem(state, target, item, moveDir);
}

export function tickBelts(state: WorldState, dt: number): void {
  const step = BELT_SPEED * dt;
  const logistics: BuildingEntity[] = [];

  // Phase 1: Advance existing items along their current tile
  for (const b of Object.values(state.buildings)) {
    if (b.type === 'belt' || b.type === 'splitter' || b.type === 'merger') {
      if (b.beltItem) {
        b.beltItem.progress = Math.min(1, b.beltItem.progress + step);
        logistics.push(b);
      }
    } else if (b.type === 'belt_bridge') {
      let hasAny = false;
      if (b.bridgeNS) {
        b.bridgeNS.progress = Math.min(1, b.bridgeNS.progress + step);
        hasAny = true;
      }
      if (b.bridgeEW) {
        b.bridgeEW.progress = Math.min(1, b.bridgeEW.progress + step);
        hasAny = true;
      }
      if (hasAny) logistics.push(b);
    }
  }

  // Phase 2: Transfer ready items (progress >= 1.0) downstream without gaps
  let maxPasses = Math.min(64, logistics.length + 1);
  while (maxPasses-- > 0) {
    let movedAny = false;

    for (const b of logistics) {
      if (b.type === 'belt' || b.type === 'merger') {
        if (b.beltItem && b.beltItem.progress >= 1) {
          if (tryPushFromTile(state, b.x, b.z, b.dir, b.beltItem.item, b.id)) {
            b.beltItem = null;
            movedAny = true;
          }
        }
      } else if (b.type === 'splitter') {
        if (b.beltItem && b.beltItem.progress >= 1) {
          if (b.filterItem) {
            // Filtered Splitter: matching item routes strictly Front (b.dir); non-matching balances Left/Right!
            if (b.beltItem.item === b.filterItem) {
              if (tryPushFromTile(state, b.x, b.z, b.dir, b.beltItem.item, b.id)) {
                b.beltItem = null;
                movedAny = true;
              }
            } else {
              const sideDirs: Dir[] = [rotateDir(b.dir, 3), rotateDir(b.dir, 1)];
              for (let attempt = 0; attempt < 2; attempt++) {
                const outDir = sideDirs[(b.rrIndex + attempt) % 2];
                if (tryPushFromTile(state, b.x, b.z, outDir, b.beltItem.item, b.id)) {
                  b.rrIndex = (b.rrIndex + attempt + 1) % 2;
                  b.beltItem = null;
                  movedAny = true;
                  break;
                }
              }
            }
          } else {
            // Unfiltered Splitter: distribute round-robin across Front (0), Left (3), Right (1)
            const candidateDirs: Dir[] = [
              b.dir,
              rotateDir(b.dir, 3),
              rotateDir(b.dir, 1),
            ];
            for (let attempt = 0; attempt < 3; attempt++) {
              const outDir = candidateDirs[(b.rrIndex + attempt) % 3];
              if (tryPushFromTile(state, b.x, b.z, outDir, b.beltItem.item, b.id)) {
                b.rrIndex = (b.rrIndex + attempt + 1) % 3;
                b.beltItem = null;
                movedAny = true;
                break;
              }
            }
          }
        }
      } else if (b.type === 'belt_bridge') {
        if (b.bridgeNS && b.bridgeNS.progress >= 1) {
          const outDir = oppositeDir(b.bridgeNS.fromDir);
          if (tryPushFromTile(state, b.x, b.z, outDir, b.bridgeNS.item, b.id)) {
            b.bridgeNS = null;
            movedAny = true;
          }
        }
        if (b.bridgeEW && b.bridgeEW.progress >= 1) {
          const outDir = oppositeDir(b.bridgeEW.fromDir);
          if (tryPushFromTile(state, b.x, b.z, outDir, b.bridgeEW.item, b.id)) {
            b.bridgeEW = null;
            movedAny = true;
          }
        }
      }
    }

    if (!movedAny) break;
  }
}
