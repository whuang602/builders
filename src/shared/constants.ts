import type { Dir } from './types.ts';

export const MAP_SIZE = 160;
export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE; // 0.05s

export const ELEVATION_HEIGHT = 1.8;

export const STARTER_SPAWN_X = 76;
export const STARTER_SPAWN_Z = 116;
export const OUTPOST_TILE_X = 35;
export const OUTPOST_TILE_Z = 43;
export const SPIRE_TILE_X = 126;
export const SPIRE_TILE_Z = 24;

export const BELT_SPEED = 1.0; // 1.0 tile/sec = 60 items/min
export const PLAYER_BASE_SPEED = 6.6;
export const PLAYER_EXO_SPEED = 9.6;
export const ZIPLINE_SPEED = 19.5;

export const PLAYER_JUMP_VEL = 7.6; // ~1.44m jump arc — clears obstacles & launches cleanly off ledges!
export const PLAYER_EXO_JUMP_VEL = 9.6; // ~2.30m rocket-assisted arc — can vault UP 1.8m single-tier ledges!
export const PLAYER_GRAVITY = 20.0;

export const PYLON_LINK_RANGE = 16.5;
export const PYLON_POWER_RADIUS = 9.0;
export const CORE_POWER_RADIUS = 14.5;
export const OUTPOST_POWER_RADIUS = 11.5;

export const CORE_BASE_POWER_KW = 120;
export const OUTPOST_BONUS_POWER_KW = 80;
export const THERMAL_VITA_KW = 60;
export const THERMAL_VITA_DURATION = 5.0;
export const THERMAL_CELL_KW = 350;
export const THERMAL_CELL_DURATION = 20.0;

export const DRONE_BASE_BUILD_RATE = 1.15;
export const DRONE_MK2_BUILD_RATE = 2.5;
export const PLAYER_DRONE_RADIUS = 12.0;
export const PLAYER_MK2_DRONE_RADIUS = 18.0;

export const TURRET_RANGE = 12.0;
export const PLAYER_WEAPON_RANGE = 11.0;

// 0 = North (-Z), 1 = East (+X), 2 = South (+Z), 3 = West (-X)
export const DIR_DX: readonly [number, number, number, number] = [0, 1, 0, -1];
export const DIR_DZ: readonly [number, number, number, number] = [-1, 0, 1, 0];

export function oppositeDir(d: Dir): Dir {
  return ((d + 2) & 3) as Dir;
}

export function rotateDir(d: Dir, steps = 1): Dir {
  return ((d + steps) & 3) as Dir;
}

export function inBounds(x: number, z: number): boolean {
  return x >= 0 && x < MAP_SIZE && z >= 0 && z < MAP_SIZE;
}

export function tileIdx(x: number, z: number): number {
  return z * MAP_SIZE + x;
}

export const PLAYER_PALETTE = [
  '#f59e0b', // Factorio Industrial Amber
  '#eab308', // Brushed Brass Gold
  '#34d399', // Bio Emerald
  '#fb7185', // Hazard Coral
] as const;
