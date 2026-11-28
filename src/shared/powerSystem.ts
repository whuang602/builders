import {
  CORE_BASE_POWER_KW,
  CORE_POWER_RADIUS,
  MAP_SIZE,
  OUTPOST_BONUS_POWER_KW,
  OUTPOST_POWER_RADIUS,
  PYLON_LINK_RANGE,
  PYLON_POWER_RADIUS,
  THERMAL_CELL_KW,
  THERMAL_VITA_KW,
  tileIdx,
} from './constants.ts';
import { BUILDINGS } from './registry.ts';
import type { BuildingEntity, PylonLink, WorldState } from './types.ts';

interface PowerNode {
  id: number;
  cx: number;
  cz: number;
  radius: number;
  isRoot: boolean;
  type: BuildingEntity['type'];
}

function stampPowerAura(powerGrid: number[], cx: number, cz: number, radius: number): void {
  const r2 = radius * radius;
  const minX = Math.max(0, Math.floor(cx - radius));
  const maxX = Math.min(MAP_SIZE - 1, Math.ceil(cx + radius));
  const minZ = Math.max(0, Math.floor(cz - radius));
  const maxZ = Math.min(MAP_SIZE - 1, Math.ceil(cz + radius));

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const dx = x + 0.5 - cx;
      const dz = z + 0.5 - cz;
      if (dx * dx + dz * dz <= r2) {
        powerGrid[tileIdx(x, z)] = 1;
      }
    }
  }
}

export function updatePowerNetwork(state: WorldState): void {
  state.powerGrid.fill(0);

  const nodes: PowerNode[] = [];
  for (const b of Object.values(state.buildings)) {
    if (b.type === 'anchor_core') {
      nodes.push({
        id: b.id,
        cx: b.x + b.w * 0.5,
        cz: b.z + b.h * 0.5,
        radius: CORE_POWER_RADIUS,
        isRoot: true,
        type: b.type,
      });
    } else if (b.type === 'outpost_alpha') {
      nodes.push({
        id: b.id,
        cx: b.x + b.w * 0.5,
        cz: b.z + b.h * 0.5,
        radius: state.outpostReclaimed ? OUTPOST_POWER_RADIUS : 2.5,
        isRoot: state.outpostReclaimed,
        type: b.type,
      });
    } else if (b.type === 'orbital_spire') {
      nodes.push({
        id: b.id,
        cx: b.x + b.w * 0.5,
        cz: b.z + b.h * 0.5,
        radius: 5.5,
        isRoot: false,
        type: b.type,
      });
    } else if (b.type === 'relay_pylon') {
      nodes.push({
        id: b.id,
        cx: b.x + 0.5,
        cz: b.z + 0.5,
        radius: PYLON_POWER_RADIUS,
        isRoot: false,
        type: b.type,
      });
    }
  }

  // Build clean neighbor graph (up to 3 closest neighbors within PYLON_LINK_RANGE per node)
  const adj = new Map<number, Set<number>>();
  for (const n of nodes) adj.set(n.id, new Set());

  const maxDist2 = PYLON_LINK_RANGE * PYLON_LINK_RANGE;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    const candidates: Array<{ b: PowerNode; d2: number }> = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const b = nodes[j];
      // Don't directly wire Anchor Core to Outpost/Spire unless through Relay Pylons
      if (a.type !== 'relay_pylon' && b.type !== 'relay_pylon') continue;
      const dx = a.cx - b.cx;
      const dz = a.cz - b.cz;
      const d2 = dx * dx + dz * dz;
      if (d2 <= maxDist2) {
        candidates.push({ b, d2 });
      }
    }
    candidates.sort((u, v) => u.d2 - v.d2);
    const limit = a.type === 'relay_pylon' ? 3 : 4;
    for (let k = 0; k < Math.min(limit, candidates.length); k++) {
      const target = candidates[k].b;
      adj.get(a.id)!.add(target.id);
      adj.get(target.id)!.add(a.id);
    }
  }

  // BFS from root power anchors
  const energized = new Set<number>();
  const queue: number[] = [];
  for (const n of nodes) {
    if (n.isRoot) {
      energized.add(n.id);
      queue.push(n.id);
    }
  }

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      if (!energized.has(nxt)) {
        energized.add(nxt);
        queue.push(nxt);
      }
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const links: PylonLink[] = [];
  const seenPairs = new Set<string>();

  for (const [aId, neighbors] of adj.entries()) {
    const a = nodeById.get(aId)!;
    for (const bId of neighbors) {
      const key = aId < bId ? `${aId}:${bId}` : `${bId}:${aId}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      const b = nodeById.get(bId)!;
      links.push({
        aId,
        bId,
        ax: a.cx,
        az: a.cz,
        bx: b.cx,
        bz: b.cz,
        powered: energized.has(aId) && energized.has(bId),
      });
    }
  }
  state.pylonLinks = links;

  // Stamp wireless power coverage onto powerGrid
  for (const n of nodes) {
    if (energized.has(n.id)) {
      if (n.type === 'outpost_alpha' && !state.outpostReclaimed) continue;
      stampPowerAura(state.powerGrid, n.cx, n.cz, n.radius);
    }
  }

  // Check coverage and compute generation vs load (120 kW Core power comes online once Anchor Core is deployed!)
  const hasAnchorCore = nodes.some((n) => n.type === 'anchor_core');
  let generatedKw =
    (hasAnchorCore ? CORE_BASE_POWER_KW : 0) +
    (state.outpostReclaimed ? OUTPOST_BONUS_POWER_KW : 0);
  let consumedKw = 0;

  for (const b of Object.values(state.buildings)) {
    let inAura = false;
    if (b.type === 'anchor_core') {
      inAura = true;
    } else if (b.type === 'outpost_alpha' || b.type === 'orbital_spire' || b.type === 'relay_pylon') {
      inAura = energized.has(b.id);
    } else {
      outer: for (let dz = 0; dz < b.h; dz++) {
        for (let dx = 0; dx < b.w; dx++) {
          if (state.powerGrid[tileIdx(b.x + dx, b.z + dz)] === 1) {
            inAura = true;
            break outer;
          }
        }
      }
    }

    b.powered = inAura;
    if (!inAura) continue;

    if (b.type === 'thermal_bank' && b.progress > 0) {
      generatedKw += b.fuelKind === 'power_cell' ? THERMAL_CELL_KW : THERMAL_VITA_KW;
    }

    const def = BUILDINGS[b.type];
    if (def.powerDrawKw > 0) {
      // Orbital Spire only draws heavy load once tethered and active/charging
      if (b.type === 'orbital_spire') {
        if (state.wave.active && state.wave.kind === 'spire') {
          consumedKw += def.powerDrawKw;
        }
      } else {
        consumedKw += def.powerDrawKw;
      }
    }
  }

  const satisfaction =
    consumedKw <= 0 ? 1 : Math.max(0.15, Math.min(1, generatedKw / consumedKw));

  state.powerStats = {
    generatedKw,
    consumedKw,
    satisfaction,
  };
}
