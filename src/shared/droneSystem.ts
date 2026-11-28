import {
  DRONE_BASE_BUILD_RATE,
  DRONE_MK2_BUILD_RATE,
  PLAYER_DRONE_RADIUS,
  PLAYER_MK2_DRONE_RADIUS,
  tileIdx,
} from './constants.ts';
import { placeSolidBuilding, removeBuilding, removeGhost } from './mapGen.ts';
import { BUILDINGS } from './registry.ts';
import type { GhostEntity, ItemId, WorldState } from './types.ts';

export function canAffordCost(
  depot: Record<ItemId, number>,
  cost: Partial<Record<ItemId, number>>
): boolean {
  for (const [item, qty] of Object.entries(cost)) {
    if ((depot[item as ItemId] ?? 0) < (qty ?? 0)) {
      return false;
    }
  }
  return true;
}

export function deductCost(
  depot: Record<ItemId, number>,
  cost: Partial<Record<ItemId, number>>
): void {
  for (const [item, qty] of Object.entries(cost)) {
    const key = item as ItemId;
    depot[key] = Math.max(0, (depot[key] ?? 0) - (qty ?? 0));
  }
}

function finalizeGhost(state: WorldState, g: GhostEntity): void {
  const def = BUILDINGS[g.type];
  if (!canAffordCost(state.depot, def.cost)) return;

  // Check if upgrading/replacing a 1x1 belt/logistics tile
  if (def.w === 1 && def.h === 1) {
    const existingId = state.buildingGrid[tileIdx(g.x, g.z)];
    if (existingId > 0) {
      const existing = state.buildings[existingId];
      if (
        existing &&
        (existing.type === 'belt' ||
          existing.type === 'splitter' ||
          existing.type === 'merger' ||
          existing.type === 'belt_bridge')
      ) {
        removeBuilding(state, existingId, true);
      } else {
        removeGhost(state, g.id);
        return;
      }
    }
  } else {
    for (let dz = 0; dz < def.h; dz++) {
      for (let dx = 0; dx < def.w; dx++) {
        if (state.buildingGrid[tileIdx(g.x + dx, g.z + dz)] > 0) {
          removeGhost(state, g.id);
          return;
        }
      }
    }
  }

  deductCost(state.depot, def.cost);
  removeGhost(state, g.id);
  placeSolidBuilding(state, g.type, g.x, g.z, g.dir, g.recipeId, g.filterItem);
  state.events.push({
    kind: 'weld',
    x: g.x + def.w * 0.5,
    z: g.z + def.h * 0.5,
    color: g.placedByColor,
  });
  if (g.type === 'anchor_core') {
    state.events.push({
      kind: 'milestone',
      x: g.x + def.w * 0.5,
      z: g.z + def.h * 0.5,
      text: 'Anchor Core (PAC) Deployed — Shared Depot & 120 kW Grid Online!',
    });
  }
}

export function tickDrones(state: WorldState, dt: number): void {
  const ghostList = Object.values(state.ghosts);
  if (ghostList.length === 0) {
    for (const p of Object.values(state.players)) {
      p.droneTargetGhostId = null;
    }
    return;
  }

  const mk2 = state.unlockedGear.build_drone_mk2;
  const buildRate = mk2 ? DRONE_MK2_BUILD_RATE : DRONE_BASE_BUILD_RATE;
  const playerRadius = mk2 ? PLAYER_MK2_DRONE_RADIUS : PLAYER_DRONE_RADIUS;
  const playerRadius2 = playerRadius * playerRadius;

  const workedThisTick = new Set<number>();

  // 1. Player Personal Build Drones (work anywhere near players, including unpowered frontiers!)
  for (const p of Object.values(state.players)) {
    let best: GhostEntity | null = null;
    let bestD2 = Infinity;

    for (const g of ghostList) {
      if (!state.ghosts[g.id]) continue;
      const def = BUILDINGS[g.type];
      if (!canAffordCost(state.depot, def.cost)) continue;
      const gx = g.x + g.w * 0.5;
      const gz = g.z + g.h * 0.5;
      const dx = gx - p.x;
      const dz = gz - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= playerRadius2 && d2 < bestD2) {
        bestD2 = d2;
        best = g;
      }
    }

    if (best) {
      p.droneTargetGhostId = best.id;
      workedThisTick.add(best.id);
      const speedMult = best.type === 'belt' ? 3.2 : best.type === 'anchor_core' ? 1.85 : 1.35;
      best.buildProgress += buildRate * speedMult * dt;
      if (best.buildProgress >= 1) {
        finalizeGhost(state, best);
        p.droneTargetGhostId = null;
      }
    } else {
      p.droneTargetGhostId = null;
    }
  }

  // 2. Base AIC Grid Drones (auto-construct Ghosts inside powered Relay/Core coverage,
  // plus autonomous PAC drop-pod deployment for `anchor_core` anywhere!)
  const maxGridDrones = mk2 ? 6 : 3;
  let usedGridDrones = 0;

  for (const g of ghostList) {
    if (usedGridDrones >= maxGridDrones && g.type !== 'anchor_core') break;
    if (!state.ghosts[g.id] || workedThisTick.has(g.id)) continue;

    let inPower = g.type === 'anchor_core';
    for (let dz = 0; dz < g.h && !inPower; dz++) {
      for (let dx = 0; dx < g.w; dx++) {
        if (state.powerGrid[tileIdx(g.x + dx, g.z + dz)] === 1) {
          inPower = true;
          break;
        }
      }
    }
    if (!inPower) continue;

    const def = BUILDINGS[g.type];
    if (!canAffordCost(state.depot, def.cost)) continue;

    if (g.type !== 'anchor_core') {
      usedGridDrones++;
    }
    const speedMult = g.type === 'anchor_core' ? 1.85 : bestSpeedForType(g.type);
    g.buildProgress += buildRate * speedMult * dt;
    if (g.buildProgress >= 1) {
      finalizeGhost(state, g);
    }
  }
}

function bestSpeedForType(type: GhostEntity['type']): number {
  if (type === 'belt' || type === 'splitter' || type === 'merger' || type === 'belt_bridge') {
    return 3.0;
  }
  return 1.15;
}
