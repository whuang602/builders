import type { Dir } from './types.ts';

export const MAP_SIZE = 96;
export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE; // 0.05s

export const ELEVATION_HEIGHT = 1.8;

export const BELT_SPEED = 1.0; // 1.0 tile/sec = 60 items/min
export const PLAYER_BASE_SPEED = 6.2;
export const PLAYER_EXO_SPEED = 9.0;
export const ZIPLINE_SPEED = 18.0;

export const PYLON_LINK_RANGE = 15.5;
export const PYLON_POWER_RADIUS = 8.5;
export const CORE_POWER_RADIUS = 13.5;
export const OUTPOST_POWER_RADIUS = 10.5;

export const CORE_BASE_POWER_KW = 120;
export const OUTPOST_BONUS_POWER_KW = 80;
export const THERMAL_VITA_KW = 60;
export const THERMAL_VITA_DURATION = 5.0;
export const THERMAL_CELL_KW = 350;
export const THERMAL_CELL_DURATION = 20.0;

export const DRONE_BASE_BUILD_RATE = 1.1; // ghosts built per second per drone
export const DRONE_MK2_BUILD_RATE = 2.4;
export const PLAYER_DRONE_RADIUS = 11.0;
export const PLAYER_MK2_DRONE_RADIUS = 16.5;

export const TURRET_RANGE = 11.5;
export const PLAYER_WEAPON_RANGE = 10.5;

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
  '#38bdf8', // Signal Cyan
  '#f59e0b', // Safety Amber
  '#34d399', // Emerald Mint
  '#fb7185', // Coral Rose
] as const;
