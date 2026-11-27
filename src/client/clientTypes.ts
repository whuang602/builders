import { ELEVATION_HEIGHT, inBounds, MAP_SIZE, tileIdx } from '../shared/constants.ts';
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

export interface ClientToolState {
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
    cameraMode: 'pioneer',
    activeTool: 'belt',
    activeBlueprint: null,
    rotation: 0,
    selectedRecipeByMachine: {
      refiner: 'ferrium_smelting',
      assembler: 'mech_frame',
    },
    selectedStashFilter: null,
    selectedBuildingId: null,
    hoverTileX: 48,
    hoverTileZ: 68,
    hoverWorldX: 48.5,
    hoverWorldZ: 68.5,
    hoverValid: true,
    dragBeltPath: [],
    boxSelectStart: null,
    showPowerOverlay: false,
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

  // Smoothly blend ramp height across neighbor elevation differential
  const fx = x - ix;
  const fz = z - iz;
  const nN = inBounds(ix, iz - 1) ? state.elevations[tileIdx(ix, iz - 1)] : baseElev;
  const nS = inBounds(ix, iz + 1) ? state.elevations[tileIdx(ix, iz + 1)] : baseElev;
  const nW = inBounds(ix - 1, iz) ? state.elevations[tileIdx(ix - 1, iz)] : baseElev;
  const nE = inBounds(ix + 1, iz) ? state.elevations[tileIdx(ix + 1, iz)] : baseElev;

  if (nN !== nS) {
    const blended = nN * (1 - fz) + nS * fz;
    return blended * ELEVATION_HEIGHT;
  }
  if (nW !== nE) {
    const blended = nW * (1 - fx) + nE * fx;
    return blended * ELEVATION_HEIGHT;
  }
  return baseElev * ELEVATION_HEIGHT;
}
