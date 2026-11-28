import {
  ELEVATION_HEIGHT,
  inBounds,
  MAP_SIZE,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
  tileIdx,
} from '../shared/constants.ts';
import type {
  BuildingType,
  Dir,
  RecipeId,
  SharedBlueprint,
  WorldState,
} from '../shared/types.ts';

export interface DragBeltNode {
  x: number;
  z: number;
  dir: Dir;
}

export type QuickbarEntry = BuildingType | 'inspect' | 'demolish' | 'copy_bp';

export type InventoryTabId = 'kits' | 'research' | 'materials' | 'armory' | 'codex';

export interface ClientToolState {
  gameStarted: boolean;
  cameraMode: 'pioneer' | 'architect';
  activeTool: BuildingType | 'demolish' | 'copy_bp' | null;
  activeBlueprint: SharedBlueprint | null;
  rotation: Dir;
  selectedRecipeByMachine: Partial<Record<BuildingType, RecipeId>>;
  selectedStashFilter: string | null;
  selectedBuildingId: number | null;
  hoverTileX: number;
  hoverTileZ: number;
  hoverWorldX: number;
  hoverWorldZ: number;
  hoverValid: boolean;
  dragBeltPath: DragBeltNode[];
  boxSelectStart: { x: number; z: number } | null;
  showPowerOverlay: boolean;
  inventoryOpen: boolean;
  inventoryTab: InventoryTabId;
  quickbar: Array<QuickbarEntry | null>;
}

export interface WorldLabelItem {
  id: string;
  worldX: number;
  worldY: number;
  worldZ: number;
  text: string;
  color?: string;
  isPing?: boolean;
}

export function createInitialToolState(): ClientToolState {
  return {
    gameStarted: false,
    cameraMode: 'pioneer',
    activeTool: 'anchor_core',
    activeBlueprint: null,
    rotation: 0,
    selectedRecipeByMachine: {
      refiner: 'ferrium_smelting',
      assembler: 'mech_frame',
    },
    selectedStashFilter: null,
    selectedBuildingId: null,
    hoverTileX: STARTER_SPAWN_X - 2,
    hoverTileZ: STARTER_SPAWN_Z - 6,
    hoverWorldX: STARTER_SPAWN_X,
    hoverWorldZ: STARTER_SPAWN_Z - 4,
    hoverValid: true,
    dragBeltPath: [],
    boxSelectStart: null,
    showPowerOverlay: false,
    inventoryOpen: false,
    inventoryTab: 'kits',
    quickbar: [
      'anchor_core',
      'belt',
      'mining_rig',
      'refiner',
      'relay_pylon',
      'splitter',
      'inspect',
      'demolish',
    ],
  };
}

/**
 * Computes smooth 3D world Y elevation for any continuous (x, z) map coordinate,
 * including sloped ramps between plateaus.
 */
export function terrainHeightAt(state: WorldState, x: number, z: number): number {
  const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(x)));
  const iz = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(z)));
  const idx = tileIdx(ix, iz);
  const baseElev = state.elevations[idx];

  if (state.ramps[idx] !== 1) {
    return baseElev * ELEVATION_HEIGHT;
  }

  const fx = Math.max(0, Math.min(1, x - ix));
  const fz = Math.max(0, Math.min(1, z - iz));

  // Expand contiguous ramp bounding box [x0..x1, z0..z1] so flanking side cliffs
  // never trick an edge column of an E-W ramp (e.g. Ramp C at x=55..57, z=22..25) into N-S!
  let xStart = ix;
  while (xStart > 0 && state.ramps[tileIdx(xStart - 1, iz)] === 1) xStart--;
  let xEnd = ix;
  while (xEnd < MAP_SIZE - 1 && state.ramps[tileIdx(xEnd + 1, iz)] === 1) xEnd++;

  let zStart = iz;
  while (zStart > 0 && state.ramps[tileIdx(ix, zStart - 1)] === 1) zStart--;
  let zEnd = iz;
  while (zEnd < MAP_SIZE - 1 && state.ramps[tileIdx(ix, zEnd + 1)] === 1) zEnd++;

  let nsVotes = 0;
  for (let tx = xStart; tx <= xEnd; tx++) {
    const nOk = inBounds(tx, zStart - 1) && state.ramps[tileIdx(tx, zStart - 1)] !== 1;
    const sOk = inBounds(tx, zEnd + 1) && state.ramps[tileIdx(tx, zEnd + 1)] !== 1;
    if (nOk && sOk && state.elevations[tileIdx(tx, zStart - 1)] !== state.elevations[tileIdx(tx, zEnd + 1)]) {
      nsVotes++;
    }
  }

  let ewVotes = 0;
  for (let tz = zStart; tz <= zEnd; tz++) {
    const wOk = inBounds(xStart - 1, tz) && state.ramps[tileIdx(xStart - 1, tz)] !== 1;
    const eOk = inBounds(xEnd + 1, tz) && state.ramps[tileIdx(xEnd + 1, tz)] !== 1;
    if (wOk && eOk && state.elevations[tileIdx(xStart - 1, tz)] !== state.elevations[tileIdx(xEnd + 1, tz)]) {
      ewVotes++;
    }
  }

  if (nsVotes >= ewVotes && nsVotes > 0) {
    const elevN = inBounds(ix, zStart - 1) ? state.elevations[tileIdx(ix, zStart - 1)] : baseElev;
    const elevS = inBounds(ix, zEnd + 1) ? state.elevations[tileIdx(ix, zEnd + 1)] : baseElev;
    const span = zEnd - zStart + 1;
    const t = (iz - zStart + fz) / span;
    return (elevN + (elevS - elevN) * t) * ELEVATION_HEIGHT;
  }

  if (ewVotes > 0) {
    const elevW = inBounds(xStart - 1, iz) ? state.elevations[tileIdx(xStart - 1, iz)] : baseElev;
    const elevE = inBounds(xEnd + 1, iz) ? state.elevations[tileIdx(xEnd + 1, iz)] : baseElev;
    const span = xEnd - xStart + 1;
    const t = (ix - xStart + fx) / span;
    return (elevW + (elevE - elevW) * t) * ELEVATION_HEIGHT;
  }

  return baseElev * ELEVATION_HEIGHT;
}

