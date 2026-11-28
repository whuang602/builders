import {
  THERMAL_CELL_DURATION,
  THERMAL_VITA_DURATION,
  TICK_RATE,
  tileIdx,
} from './constants.ts';
import { tryPushFromTile } from './beltSystem.ts';
import { RECIPES } from './registry.ts';
import type { BuildingEntity, Dir, ItemId, ResourceKind, WorldState } from './types.ts';

function getFrontEdgeTiles(b: BuildingEntity, dir: Dir): Array<[number, number]> {
  const tiles: Array<[number, number]> = [];
  if (dir === 0) {
    for (let dx = 0; dx < b.w; dx++) tiles.push([b.x + dx, b.z]);
  } else if (dir === 1) {
    for (let dz = 0; dz < b.h; dz++) tiles.push([b.x + b.w - 1, b.z + dz]);
  } else if (dir === 2) {
    for (let dx = 0; dx < b.w; dx++) tiles.push([b.x + dx, b.z + b.h - 1]);
  } else {
    for (let dz = 0; dz < b.h; dz++) tiles.push([b.x, b.z + dz]);
  }
  return tiles;
}

function tryEjectBuildingOutput(state: WorldState, b: BuildingEntity): boolean {
  if (!b.outputItem || b.outputCount <= 0) return false;
  const edge = getFrontEdgeTiles(b, b.dir);
  for (let i = 0; i < edge.length; i++) {
    const [fx, fz] = edge[(b.rrIndex + i) % edge.length];
    if (tryPushFromTile(state, fx, fz, b.dir, b.outputItem, b.id)) {
      b.rrIndex = (b.rrIndex + i + 1) % edge.length;
      b.outputCount--;
      if (b.outputCount <= 0) {
        b.outputItem = null;
      }
      return true;
    }
  }
  return false;
}

function getMinedItem(state: WorldState, b: BuildingEntity): ItemId | null {
  let found: ResourceKind = 'none';
  for (let dz = 0; dz < b.h; dz++) {
    for (let dx = 0; dx < b.w; dx++) {
      const res = state.resources[tileIdx(b.x + dx, b.z + dz)];
      if (res !== 'none') {
        found = res;
        break;
      }
    }
    if (found !== 'none') break;
  }
  if (found === 'ferrium') return 'ferrium_ore';
  if (found === 'quartz') return 'aether_quartz';
  if (found === 'vita_patch') return 'vita_pod';
  return null;
}

export function tickMachines(state: WorldState, dt: number): void {
  const effDt = dt * state.powerStats.satisfaction;

  for (const b of Object.values(state.buildings)) {
    switch (b.type) {
      case 'anchor_core':
      case 'outpost_alpha': {
        if (b.type === 'outpost_alpha' && !state.outpostReclaimed) {
          b.status = b.powered ? 'idle' : 'no_power';
          break;
        }
        b.status = 'working';
        if (!b.coreOutFilters) break;
        // Stream configured items out of directional spouts at up to belt speed (1/sec)
        b.cooldown = Math.max(0, b.cooldown - dt);
        if (b.cooldown <= 0) {
          let pushedAny = false;
          for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
            const filter = b.coreOutFilters[d];
            if (!filter || (state.depot[filter] ?? 0) <= 0) continue;
            const edge = getFrontEdgeTiles(b, d);
            for (const [fx, fz] of edge) {
              if (tryPushFromTile(state, fx, fz, d, filter, b.id)) {
                state.depot[filter]--;
                pushedAny = true;
                break;
              }
            }
          }
          if (pushedAny) {
            b.cooldown = 0.95; // ~1 item/sec per spout cycle
          }
        }
        break;
      }

      case 'stash_port': {
        if (!b.powered) {
          b.status = 'no_power';
          break;
        }
        if (!b.filterItem) {
          b.status = 'idle'; // Sink mode
          break;
        }
        b.cooldown = Math.max(0, b.cooldown - effDt);
        if ((state.depot[b.filterItem] ?? 0) <= 0) {
          b.status = 'starved';
          break;
        }
        b.status = 'working';
        if (b.cooldown <= 0) {
          if (tryPushFromTile(state, b.x, b.z, b.dir, b.filterItem, b.id)) {
            state.depot[b.filterItem]--;
            b.cooldown = 0.98;
          } else {
            b.status = 'output_full';
          }
        }
        break;
      }

      case 'mining_rig': {
        if (!b.powered) {
          b.status = 'no_power';
          break;
        }
        tryEjectBuildingOutput(state, b);
        const mined = getMinedItem(state, b);
        if (!mined) {
          b.status = 'idle';
          break;
        }
        if (b.outputCount >= 4) {
          b.status = 'output_full';
          break;
        }
        b.status = 'working';
        // 2.0s per ore = 30/min (vita_patch 3.0s = 20/min)
        const cycleTime = mined === 'vita_pod' ? 3.0 : 2.0;
        b.progress += effDt / cycleTime;
        if (b.progress >= 1) {
          b.progress -= 1;
          b.outputItem = mined;
          b.outputCount++;
          tryEjectBuildingOutput(state, b);
        }
        break;
      }

      case 'planter': {
        if (!b.powered) {
          b.status = 'no_power';
          break;
        }
        tryEjectBuildingOutput(state, b);
        if (b.outputCount >= 4) {
          b.status = 'output_full';
          break;
        }
        const seeds = b.inputs.vita_seed ?? 0;
        if (b.progress === 0) {
          if (seeds < 1) {
            b.status = 'starved';
            break;
          }
          b.inputs.vita_seed = seeds - 1;
          b.progress = 0.001;
        }
        b.status = 'working';
        // 4.0s per Vita-Pod = 15/min -> 2 Planters consume 30 seeds/min and yield 30 pods/min!
        b.progress += effDt / 4.0;
        if (b.progress >= 1) {
          b.progress = 0;
          b.outputItem = 'vita_pod';
          b.outputCount++;
          tryEjectBuildingOutput(state, b);
        }
        break;
      }

      case 'refiner':
      case 'assembler': {
        if (!b.powered) {
          b.status = 'no_power';
          break;
        }
        tryEjectBuildingOutput(state, b);
        if (!b.recipeId) {
          b.status = 'idle';
          break;
        }
        const recipe = RECIPES[b.recipeId];
        if (b.outputItem && b.outputItem !== recipe.output) {
          // Clear stale output if recipe was reconfigured
          b.outputItem = null;
          b.outputCount = 0;
        }
        if (b.outputCount >= 6) {
          b.status = 'output_full';
          break;
        }

        if (b.progress === 0) {
          let hasAll = true;
          for (const [reqItem, qty] of Object.entries(recipe.inputs)) {
            if ((b.inputs[reqItem as ItemId] ?? 0) < (qty ?? 0)) {
              hasAll = false;
              break;
            }
          }
          if (!hasAll) {
            b.status = 'starved';
            break;
          }
          for (const [reqItem, qty] of Object.entries(recipe.inputs)) {
            const key = reqItem as ItemId;
            b.inputs[key] = (b.inputs[key] ?? 0) - (qty ?? 0);
          }
          b.progress = 0.001;
        }

        b.status = 'working';
        b.progress += effDt / recipe.craftTime;
        if (b.progress >= 1) {
          b.progress = 0;
          b.outputItem = recipe.output;
          b.outputCount += recipe.outputCount;
          tryEjectBuildingOutput(state, b);
        }
        break;
      }

      case 'thermal_bank': {
        if (!b.powered) {
          b.status = 'no_power';
          break;
        }
        if (b.progress > 0) {
          const dur =
            b.fuelKind === 'power_cell' ? THERMAL_CELL_DURATION : THERMAL_VITA_DURATION;
          b.progress = Math.max(0, b.progress - dt / dur);
          b.status = 'working';
          if (b.progress === 0) {
            b.fuelKind = null;
          }
        }
        if (b.progress === 0) {
          if ((b.inputs.power_cell ?? 0) >= 1) {
            b.inputs.power_cell!--;
            b.fuelKind = 'power_cell';
            b.progress = 1;
            b.status = 'working';
          } else if ((b.inputs.vita_pod ?? 0) >= 1) {
            b.inputs.vita_pod!--;
            b.fuelKind = 'vita_pod';
            b.progress = 1;
            b.status = 'working';
          } else {
            b.status = 'starved';
          }
        }
        break;
      }

      default:
        b.status = b.powered ? 'idle' : 'no_power';
        break;
    }
  }

  // Rolling 15-second telemetry for Depot incoming item/min rates
  const windowTicks = TICK_RATE * 15;
  const cutoff = state.tick - windowTicks;
  while (state.depotHistory.length > 0 && state.depotHistory[0].tick < cutoff) {
    state.depotHistory.shift();
  }
  const sums: Partial<Record<ItemId, number>> = {};
  for (const entry of state.depotHistory) {
    sums[entry.item] = (sums[entry.item] ?? 0) + entry.count;
  }
  const rates: Partial<Record<ItemId, number>> = {};
  for (const [k, v] of Object.entries(sums)) {
    if (v) rates[k as ItemId] = Math.round((v / 15) * 60);
  }
  state.depotRates = rates;

  // Industrial Emissions & Bio-Greenhouse Smog Scrubbing (Factorio Pollution -> Raid Loop)
  let rawEmissionsPerMin = 0;
  for (const b of Object.values(state.buildings)) {
    if (b.status !== 'working') continue;
    switch (b.type) {
      case 'mining_rig':
        rawEmissionsPerMin += 5;
        break;
      case 'refiner':
        rawEmissionsPerMin += 9;
        break;
      case 'assembler':
        rawEmissionsPerMin += 6;
        break;
      case 'thermal_bank':
        rawEmissionsPerMin += b.fuelKind === 'power_cell' ? 2 : 12;
        break;
      case 'planter':
        rawEmissionsPerMin -= 11;
        break;
    }
  }
  const curPoll = state.pollutionLevel ?? 0;
  const passiveSink = rawEmissionsPerMin > 0 || curPoll > 0 ? 3 : 0;
  const netEmissionsPerMin = rawEmissionsPerMin - passiveSink;
  state.pollutionRate = Math.round(netEmissionsPerMin);
  state.pollutionLevel = Math.max(
    0,
    Math.min(100, curPoll + (netEmissionsPerMin / 60) * dt)
  );

  // Auto-complete Phase 1 Bootstrap as soon as players accumulate/produce Ferrium Plates after placing a Rig or Refiner!
  if (!state.bootstrapDone) {
    let hasIndustry = false;
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'mining_rig' || b.type === 'refiner') {
        hasIndustry = true;
        break;
      }
    }
    if (hasIndustry && (state.depotRates.ferrium_plate ?? 0) > 0) {
      state.bootstrapDone = true;
      state.completedContracts.tier1_bootstrap = true;
      state.events.push({
        kind: 'milestone',
        x: 48,
        z: 68,
        text: 'Bootstrap Complete! Unlocked Assembler, Autocannon Turret, Steam Boiler & Overpass.',
      });
    }
  }
}
