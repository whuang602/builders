import * as THREE from 'three';
import {
  BELT_SPEED,
  DIR_DX,
  DIR_DZ,
  inBounds,
  oppositeDir,
  rotateDir,
  TURRET_RANGE,
  tileIdx,
} from '../shared/constants.ts';
import { ALL_ITEM_IDS, BUILDINGS, ITEMS } from '../shared/registry.ts';
import type {
  BeltLaneItem,
  BuildingEntity,
  BuildingType,
  Dir,
  GhostEntity,
  ItemId,
  MachineStatus,
  ResourceKind,
  WorldState,
} from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';
import { createBeltTrayGeometry } from './itemGeometries.ts';
import {
  FACTORIO_ANIM_ROWS,
  FACTORIO_ICON_CELLS,
  FACTORIO_SPRITE_CELLS,
  type FactorioSpriteId,
  getWorldTextures,
} from './textureLibrary.ts';
import {
  type BoxFaceCells,
  createUvBoxGeometry,
  createUvCylinderGeometry,
  type FacilityAtlasCellId,
  getAtlasUvRect,
  remapGeometryToAtlasCell,
} from './uvAtlas.ts';

const MAX_BELT_TRAYS = 8192;
const MAX_ITEMS_PER_KIND = 4096;
const MAX_SMOKE_PUFFS = 768;
const MAX_HEAT_RINGS = 256;
const MAX_SPARKS = 768;
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const BELT_SPLINE_SEGMENTS = 14;
const BELT_PEAK_BANK_RAD = 0.145;

const PIONEER_PITCH_RAD = (48 * Math.PI) / 180;
const ARCHITECT_PITCH_RAD = (80 * Math.PI) / 180;
export const TOP_DOWN_3D_PITCH_RAD = (60 * Math.PI) / 180;

export type BeltRelIn = 'rear' | 'left' | 'right';

export interface BeltShapeSpec {
  relIn: BeltRelIn;
  primaryInDir: Dir;
  hasLeftMerge: boolean;
  hasRightMerge: boolean;
  qDyEntry: number;
  qDyExit: number;
  key: string;
}

export interface VirtualBeltEntry {
  x: number;
  z: number;
  type: BuildingType;
  dir: Dir;
}

export interface BeltSplineWorldPose {
  wx: number;
  wy: number;
  wz: number;
  tx: number;
  ty: number;
  tz: number;
  ux: number;
  uy: number;
  uz: number;
  pitchX: number;
  yaw: number;
  rollZ: number;
}

export interface FactorioMachineSpriteSpec {
  readonly spriteId: FactorioSpriteId;
  readonly spriteW: number;
  readonly spriteH: number;
  readonly baseZOffset: number;
  readonly px0: number;
  readonly px1: number;
  readonly py0: number;
  readonly py1: number;
  readonly tilt48: number;
  readonly tilt84: number;
  readonly hingeRatio48: number;
  readonly hingeRatio84: number;
}

/**
 * Calibrated 2.5D Isometric Sprite specs for every non-belt Factorio machine.
 * Pixel sub-rects `[px0..px1, py0..py1]` sit strictly inside the 640x640 cell's
 * 6px mipmap safety margin (`[6..634]`), horizontally centered at 320px and
 * bottom-aligned to `py1 = 622` so `(spriteW / spriteH) === ((px1 - px0) / (py1 - py0))`
 * with 100% undistorted 1:1 square texels and zero floating base gap.
 */
export const FACTORIO_MACHINE_SPRITE_SPECS: Partial<
  Record<BuildingType, FactorioMachineSpriteSpec>
> = {
  anchor_core: {
    spriteId: 'anchor_core',
    spriteW: 3.96,
    spriteH: 3.75,
    baseZOffset: 0.02,
    px0: 16,
    px1: 624,
    py0: 46,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.44,
    hingeRatio84: 0.44,
  },
  mining_rig: {
    spriteId: 'mining_rig',
    spriteW: 2.34,
    spriteH: 2.83,
    baseZOffset: 0.03,
    px0: 69,
    px1: 571,
    py0: 16,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.33,
    hingeRatio84: 0.36,
  },
  refiner: {
    spriteId: 'refiner',
    spriteW: 2.3,
    spriteH: 2.84,
    baseZOffset: 0.03,
    px0: 75,
    px1: 565,
    py0: 16,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.33,
    hingeRatio84: 0.36,
  },
  assembler: {
    spriteId: 'assembler',
    spriteW: 2.42,
    spriteH: 2.63,
    baseZOffset: 0.03,
    px0: 41,
    px1: 599,
    py0: 16,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.33,
    hingeRatio84: 0.36,
  },
  thermal_bank: {
    spriteId: 'thermal_bank',
    spriteW: 2.44,
    spriteH: 2.41,
    baseZOffset: 0.03,
    px0: 16,
    px1: 624,
    py0: 22,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.33,
    hingeRatio84: 0.36,
  },
  planter: {
    spriteId: 'planter',
    spriteW: 2.38,
    spriteH: 2.5,
    baseZOffset: 0.03,
    px0: 31,
    px1: 609,
    py0: 16,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.33,
    hingeRatio84: 0.36,
  },
  pulse_turret: {
    spriteId: 'pulse_turret',
    spriteW: 1.25,
    spriteH: 1.21,
    baseZOffset: 0.03,
    px0: 16,
    px1: 624,
    py0: 36,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.34,
    hingeRatio84: 0.36,
  },
  outpost_alpha: {
    spriteId: 'outpost_alpha',
    spriteW: 3.12,
    spriteH: 3.21,
    baseZOffset: 0.03,
    px0: 25,
    px1: 615,
    py0: 16,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.41,
    hingeRatio84: 0.42,
  },
  orbital_spire: {
    spriteId: 'orbital_spire',
    spriteW: 4.02,
    spriteH: 4.05,
    baseZOffset: 0.02,
    px0: 19,
    px1: 621,
    py0: 16,
    py1: 622,
    tilt48: -0.82,
    tilt84: -1.04,
    hingeRatio48: 0.44,
    hingeRatio84: 0.44,
  },
};

export function computeFactorioSpritePose(
  spec: FactorioMachineSpriteSpec,
  footH: number,
  cameraPitchRad: number
): { tiltX: number; hingeZ: number; hingeY: number } {
  const rawT = THREE.MathUtils.clamp(
    (cameraPitchRad - PIONEER_PITCH_RAD) / (ARCHITECT_PITCH_RAD - PIONEER_PITCH_RAD),
    0,
    1
  );
  const smoothT = rawT * rawT * (3 - 2 * rawT);
  const tiltX = THREE.MathUtils.lerp(spec.tilt48, spec.tilt84, smoothT);
  const hingeRatio = THREE.MathUtils.lerp(spec.hingeRatio48, spec.hingeRatio84, smoothT);
  return {
    tiltX,
    hingeZ: footH * hingeRatio + spec.baseZOffset,
    hingeY: 0.06,
  };
}

function evalSpriteAnalyticReliefZ(
  spec: FactorioMachineSpriteSpec,
  fx: number,
  fy: number
): number {
  const basePin = THREE.MathUtils.smoothstep(fy, 0.0, 0.14);
  const maxBulge = Math.min(0.38, 0.2 + spec.spriteW * 0.052);
  const tentX = Math.max(0, 1.0 - Math.pow(Math.abs(fx * 2 - 1), 1.25));
  const archY =
    Math.sin(Math.min(1, fy * 1.08) * Math.PI * 0.82) +
    0.05 * Math.cos(fy * Math.PI * 3.0) * basePin;
  return maxBulge * tentX * archY * basePin;
}

/**
 * Builds a bottom-hinged (`y = 0 .. spriteH`, `x = -spriteW/2 .. +spriteW/2`) `32x32` subdivided
 * isometric 3D corner-ridge & architectural tier relief geometry mapped into the 4x4 `2560x2560`
 * `factorioSpritesAtlas` (`flipY = true`, `v1` at top, `v0` at bottom).
 * Bottom edge (`fy = 0`) is strictly pinned to `z = 0` so the base never lifts off the plinth,
 * while smooth finite-difference normals give NW-lit (`nx < 0`) and SE-shaded (`nx > 0`) 3D flanks.
 */
export function createFactorioSpriteQuadGeometry(
  spec: FactorioMachineSpriteSpec,
  withRelief = true
): THREE.BufferGeometry {
  const { col, row } = FACTORIO_SPRITE_CELLS[spec.spriteId];
  const minInset = 6 / 2560;
  const u0 = Math.max(col * 0.25 + minInset, col * 0.25 + spec.px0 / 2560);
  const u1 = Math.min((col + 1) * 0.25 - minInset, col * 0.25 + spec.px1 / 2560);
  const v1 = Math.min(1 - (row * 0.25 + minInset), 1 - (row * 0.25 + spec.py0 / 2560));
  const v0 = Math.max(
    1 - ((row + 1) * 0.25 - minInset),
    1 - (row * 0.25 + spec.py1 / 2560)
  );

  const hw = spec.spriteW * 0.5;
  const h = spec.spriteH;
  const segs = 32;
  const cols = segs + 1;
  const vertCount = cols * cols;

  const zGrid = new Float32Array(vertCount);
  if (withRelief) {
    for (let iy = 0; iy <= segs; iy++) {
      const fy = iy / segs;
      for (let ix = 0; ix <= segs; ix++) {
        const fx = ix / segs;
        zGrid[iy * cols + ix] = evalSpriteAnalyticReliefZ(spec, fx, fy);
      }
    }
  }

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);

  for (let iy = 0; iy <= segs; iy++) {
    const fy = iy / segs;
    const py = fy * h;
    const v = v0 + fy * (v1 - v0);
    const iyB = Math.max(0, iy - 1);
    const iyT = Math.min(segs, iy + 1);
    const dySpan = Math.max(1e-5, ((iyT - iyB) / segs) * h);

    for (let ix = 0; ix <= segs; ix++) {
      const fx = ix / segs;
      const px = -hw + fx * spec.spriteW;
      const u = u0 + fx * (u1 - u0);
      const vIdx = iy * cols + ix;
      const pz = zGrid[vIdx];

      let dzDx = 0;
      let dzDy = 0;
      if (withRelief) {
        const ixL = Math.max(0, ix - 1);
        const ixR = Math.min(segs, ix + 1);
        const dxSpan = Math.max(1e-5, ((ixR - ixL) / segs) * spec.spriteW);
        dzDx = (zGrid[iy * cols + ixR] - zGrid[iy * cols + ixL]) / dxSpan;
        dzDy = (zGrid[iyT * cols + ix] - zGrid[iyB * cols + ix]) / dySpan;
      }

      const rawNx = -dzDx * 0.55;
      const rawNy = 0.765 - dzDy * 0.35;
      const rawNz = 0.644;
      const nLen = Math.max(1e-6, Math.hypot(rawNx, rawNy, rawNz));

      const p3 = vIdx * 3;
      positions[p3] = px;
      positions[p3 + 1] = py;
      positions[p3 + 2] = pz;

      normals[p3] = rawNx / nLen;
      normals[p3 + 1] = rawNy / nLen;
      normals[p3 + 2] = rawNz / nLen;

      const p2 = vIdx * 2;
      uvs[p2] = u;
      uvs[p2 + 1] = v;
    }
  }

  const indices = new Uint16Array(segs * segs * 6);
  let iPtr = 0;
  for (let iy = 0; iy < segs; iy++) {
    for (let ix = 0; ix < segs; ix++) {
      const i00 = iy * cols + ix;
      const i10 = i00 + 1;
      const i01 = (iy + 1) * cols + ix;
      const i11 = i01 + 1;
      indices[iPtr++] = i00;
      indices[iPtr++] = i10;
      indices[iPtr++] = i11;
      indices[iPtr++] = i00;
      indices[iPtr++] = i11;
      indices[iPtr++] = i01;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

interface FactorioMachineAnimSpec {
  readonly row: number;
  readonly bx0: number;
  readonly by0: number;
  readonly bx1: number;
  readonly by1: number;
}

/**
 * Exact 640x640 pixel sub-boxes `[bx0, by0, bx1, by1]` in `factorio_sprites_atlas.png`
 * from which each row of `factorio_anim_atlas.png` (`2048x2048`, `8 cols x 8 rows`) was compiled.
 */
const FACTORIO_MACHINE_ANIM_SPECS: Partial<Record<BuildingType, FactorioMachineAnimSpec>> = {
  mining_rig: { row: FACTORIO_ANIM_ROWS.mining_rig, bx0: 236, by0: 236, bx1: 372, by1: 488 },
  refiner: { row: FACTORIO_ANIM_ROWS.refiner, bx0: 168, by0: 396, bx1: 328, by1: 532 },
  assembler: { row: FACTORIO_ANIM_ROWS.assembler, bx0: 176, by0: 208, bx1: 456, by1: 476 },
  thermal_bank: { row: FACTORIO_ANIM_ROWS.thermal_bank, bx0: 72, by0: 280, bx1: 528, by1: 520 },
  planter: { row: FACTORIO_ANIM_ROWS.planter, bx0: 128, by0: 124, bx1: 512, by1: 436 },
  anchor_core: { row: FACTORIO_ANIM_ROWS.anchor_core, bx0: 224, by0: 76, bx1: 416, by1: 420 },
  pulse_turret: { row: FACTORIO_ANIM_ROWS.pulse_turret, bx0: 208, by0: 164, bx1: 552, by1: 396 },
  outpost_alpha: { row: FACTORIO_ANIM_ROWS.outpost_alpha, bx0: 176, by0: 92, bx1: 424, by1: 340 },
};

const ANIM_QUAD_SEGS = 10;
const ANIM_CELL_PAD = 1.5 / 256;

function updateFactorioAnimQuadUvs(
  geo: THREE.BufferGeometry,
  frameCol: number,
  row: number
): void {
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  const arr = uvAttr.array as Float32Array;

  let ptr = 0;
  for (let iy = 0; iy <= ANIM_QUAD_SEGS; iy++) {
    const vGrid = ANIM_CELL_PAD + (1 - 2 * ANIM_CELL_PAD) * (iy / ANIM_QUAD_SEGS);
    const v = 1 - (row + 1 - vGrid) / 8;
    for (let ix = 0; ix <= ANIM_QUAD_SEGS; ix++) {
      const uGrid = ANIM_CELL_PAD + (1 - 2 * ANIM_CELL_PAD) * (ix / ANIM_QUAD_SEGS);
      arr[ptr++] = (frameCol + uGrid) / 8;
      arr[ptr++] = v;
    }
  }
  uvAttr.needsUpdate = true;
}

/**
 * Builds a `10x10` (`11x11` vertices) sub-pixel-exact, surface-locked animated patch inside
 * `spritePivot` space conforming identically to `evalSpriteAnalyticReliefZ` + `uvDepth` in
 * `factorioSpritesDepth` so there is ZERO floating sticker gap and ZERO parallax detachment.
 */
function createFactorioAnimQuadGeometry(
  spriteSpec: FactorioMachineSpriteSpec,
  animSpec: FactorioMachineAnimSpec,
  initialCol: number
): THREE.BufferGeometry {
  const segs = ANIM_QUAD_SEGS;
  const cols = segs + 1;
  const vertCount = cols * cols;

  const { col: sCol, row: sRow } = FACTORIO_SPRITE_CELLS[spriteSpec.spriteId];
  const minInset = 6 / 2560;
  const uSprite0 = Math.max(sCol * 0.25 + minInset, sCol * 0.25 + spriteSpec.px0 / 2560);
  const uSprite1 = Math.min((sCol + 1) * 0.25 - minInset, sCol * 0.25 + spriteSpec.px1 / 2560);
  const vSprite1 = Math.min(
    1 - (sRow * 0.25 + minInset),
    1 - (sRow * 0.25 + spriteSpec.py0 / 2560)
  );
  const vSprite0 = Math.max(
    1 - ((sRow + 1) * 0.25 - minInset),
    1 - (sRow * 0.25 + spriteSpec.py1 / 2560)
  );

  const px0Eff = Math.max(6, spriteSpec.px0);
  const px1Eff = Math.min(634, spriteSpec.px1);
  const py0Eff = Math.max(6, spriteSpec.py0);
  const py1Eff = Math.min(634, spriteSpec.py1);

  const fx0 = (animSpec.bx0 - px0Eff) / Math.max(1, px1Eff - px0Eff);
  const fx1 = (animSpec.bx1 - px0Eff) / Math.max(1, px1Eff - px0Eff);
  const fy1 = (py1Eff - animSpec.by0) / Math.max(1, py1Eff - py0Eff);
  const fy0 = (py1Eff - animSpec.by1) / Math.max(1, py1Eff - py0Eff);

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const uvDepths = new Float32Array(vertCount * 2);
  const spriteFys = new Float32Array(vertCount);

  for (let iy = 0; iy <= segs; iy++) {
    const vGrid = ANIM_CELL_PAD + (1 - 2 * ANIM_CELL_PAD) * (iy / segs);
    const fyRaw = fy0 + (fy1 - fy0) * vGrid;
    const fy = THREE.MathUtils.clamp(fyRaw, 0, 1);
    const py = fyRaw * spriteSpec.spriteH;

    for (let ix = 0; ix <= segs; ix++) {
      const uGrid = ANIM_CELL_PAD + (1 - 2 * ANIM_CELL_PAD) * (ix / segs);
      const fxRaw = fx0 + (fx1 - fx0) * uGrid;
      const fx = THREE.MathUtils.clamp(fxRaw, 0, 1);
      const px = (fxRaw - 0.5) * spriteSpec.spriteW;
      const pz = evalSpriteAnalyticReliefZ(spriteSpec, fx, fy) + 0.012;

      const eps = 0.025;
      const fxL = Math.max(0, fx - eps);
      const fxR = Math.min(1, fx + eps);
      const fyB = Math.max(0, fy - eps);
      const fyT = Math.min(1, fy + eps);
      const dzDx =
        (evalSpriteAnalyticReliefZ(spriteSpec, fxR, fy) -
          evalSpriteAnalyticReliefZ(spriteSpec, fxL, fy)) /
        Math.max(1e-4, (fxR - fxL) * spriteSpec.spriteW);
      const dzDy =
        (evalSpriteAnalyticReliefZ(spriteSpec, fx, fyT) -
          evalSpriteAnalyticReliefZ(spriteSpec, fx, fyB)) /
        Math.max(1e-4, (fyT - fyB) * spriteSpec.spriteH);

      const rawNx = -dzDx * 0.55;
      const rawNy = 0.765 - dzDy * 0.35;
      const rawNz = 0.644;
      const nLen = Math.max(1e-6, Math.hypot(rawNx, rawNy, rawNz));

      const vIdx = iy * cols + ix;
      const p3 = vIdx * 3;
      positions[p3] = px;
      positions[p3 + 1] = py;
      positions[p3 + 2] = pz;
      normals[p3] = rawNx / nLen;
      normals[p3 + 1] = rawNy / nLen;
      normals[p3 + 2] = rawNz / nLen;

      const p2 = vIdx * 2;
      uvDepths[p2] = uSprite0 + fx * (uSprite1 - uSprite0);
      uvDepths[p2 + 1] = vSprite0 + fy * (vSprite1 - vSprite0);
      spriteFys[vIdx] = fy;
    }
  }

  const indices = new Uint16Array(segs * segs * 6);
  let iPtr = 0;
  for (let iy = 0; iy < segs; iy++) {
    for (let ix = 0; ix < segs; ix++) {
      const i00 = iy * cols + ix;
      const i10 = i00 + 1;
      const i01 = (iy + 1) * cols + ix;
      const i11 = i01 + 1;
      indices[iPtr++] = i00;
      indices[iPtr++] = i10;
      indices[iPtr++] = i11;
      indices[iPtr++] = i00;
      indices[iPtr++] = i11;
      indices[iPtr++] = i01;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  const uvAttr = new THREE.BufferAttribute(uvs, 2);
  uvAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('uv', uvAttr);
  geo.setAttribute('uvDepth', new THREE.BufferAttribute(uvDepths, 2));
  geo.setAttribute('aSpriteFy', new THREE.BufferAttribute(spriteFys, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  updateFactorioAnimQuadUvs(geo, initialCol, animSpec.row);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds a crisp 5-slice extruded 2.5D Factorio painted item stack (`0.52m x 0.52m`)
 * mapped from the `6x6` (`1536x1536`, `256px` cell, `10px` inset) `factorioIconsAtlas`.
 */
function createFactorioBeltItemStackGeometry(itemId: ItemId): THREE.BufferGeometry {
  const cell = FACTORIO_ICON_CELLS[`item:${itemId}`] ?? { col: 0, row: 0 };
  const inset = 10 / 256;
  const u0 = (cell.col + inset) / 6;
  const u1 = (cell.col + 1 - inset) / 6;
  const v1 = 1 - (cell.row + inset) / 6;
  const v0 = 1 - (cell.row + 1 - inset) / 6;

  const half = 0.26; // 0.52m x 0.52m
  const tiltX = -0.76;
  const cosT = Math.cos(tiltX);
  const sinT = Math.sin(tiltX);

  const nLen = Math.hypot(0.82, 0.57);
  const ny = 0.82 / nLen;
  const nz = 0.57 / nLen;

  // Seated flush on the moving rubber conveyor rollers while top clears belt_bridge soffit
  const localBaseY = 0.152;
  const localBaseZ = 0.085;

  const slices: ReadonlyArray<{ h: number; r: number; g: number; b: number }> = [
    { h: 0.006, r: 0.44, g: 0.42, b: 0.4 },
    { h: 0.019, r: 0.58, g: 0.56, b: 0.54 },
    { h: 0.032, r: 0.72, g: 0.71, b: 0.69 },
    { h: 0.045, r: 0.86, g: 0.85, b: 0.84 },
    { h: 0.058, r: 1.0, g: 1.0, b: 1.0 },
  ];

  const positions = new Float32Array(slices.length * 4 * 3);
  const normals = new Float32Array(slices.length * 4 * 3);
  const uvs = new Float32Array(slices.length * 4 * 2);
  const colors = new Float32Array(slices.length * 4 * 3);
  const indices = new Uint16Array(slices.length * 6);

  const corners: ReadonlyArray<readonly [number, number, number, number]> = [
    [-half, -half, u0, v0],
    [half, -half, u1, v0],
    [half, half, u1, v1],
    [-half, half, u0, v1],
  ];

  for (let s = 0; s < slices.length; s++) {
    const sl = slices[s];
    const baseVert = s * 4;
    for (let c = 0; c < 4; c++) {
      const [qx, qs, u, v] = corners[c];
      const vIdx = baseVert + c;
      const p3 = vIdx * 3;
      positions[p3] = qx;
      positions[p3 + 1] = localBaseY + qs * cosT + sl.h * ny;
      positions[p3 + 2] = localBaseZ + qs * sinT + sl.h * nz;

      normals[p3] = 0;
      normals[p3 + 1] = ny;
      normals[p3 + 2] = nz;

      colors[p3] = sl.r;
      colors[p3 + 1] = sl.g;
      colors[p3 + 2] = sl.b;

      const p2 = vIdx * 2;
      uvs[p2] = u;
      uvs[p2 + 1] = v;
    }

    const iBase = s * 6;
    indices[iBase] = baseVert;
    indices[iBase + 1] = baseVert + 1;
    indices[iBase + 2] = baseVert + 2;
    indices[iBase + 3] = baseVert;
    indices[iBase + 4] = baseVert + 2;
    indices[iBase + 5] = baseVert + 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

interface LocalSplineSample {
  px: number;
  py: number;
  pz: number;
  tx: number;
  ty: number;
  tz: number;
  rx: number;
  ry: number;
  rz: number;
  ux: number;
  uy: number;
  uz: number;
  horizSpeed: number;
  bankRad: number;
}

export function dirToRotY(dir: Dir): number {
  switch (dir) {
    case 0:
      return 0;
    case 1:
      return -Math.PI * 0.5;
    case 2:
      return Math.PI;
    case 3:
      return Math.PI * 0.5;
  }
}

export function quantizeBeltDeltaY(dy: number): number {
  const clamped = THREE.MathUtils.clamp(dy, -1.4, 1.4);
  const q = Math.round(clamped * 50) / 50;
  return Object.is(q, -0) ? 0 : q;
}

function doesEntityOutputToward(
  type: BuildingType,
  dir: Dir,
  feedDir: Dir,
  coreOutFilters?: [ItemId | null, ItemId | null, ItemId | null, ItemId | null],
  bridgeNS?: BeltLaneItem | null,
  bridgeEW?: BeltLaneItem | null,
  upstreamCheck?: (checkDir: Dir) => boolean
): boolean {
  switch (type) {
    case 'belt':
    case 'merger':
    case 'mining_rig':
    case 'refiner':
    case 'assembler':
    case 'planter':
    case 'stash_port':
      return dir === feedDir;
    case 'splitter':
      return feedDir !== oppositeDir(dir);
    case 'belt_bridge': {
      const isNS = feedDir === 0 || feedDir === 2;
      if (isNS && bridgeNS && oppositeDir(bridgeNS.fromDir) === feedDir) {
        return true;
      }
      if (!isNS && bridgeEW && oppositeDir(bridgeEW.fromDir) === feedDir) {
        return true;
      }
      if (upstreamCheck && upstreamCheck(feedDir)) {
        return true;
      }
      return dir === feedDir;
    }
    case 'anchor_core':
    case 'outpost_alpha':
      return Boolean(coreOutFilters?.[feedDir]);
    default:
      return false;
  }
}

function doesTileOutputInDir(
  state: WorldState,
  tx: number,
  tz: number,
  feedDir: Dir,
  includeGhosts: boolean,
  virtualEntries?: ReadonlyMap<number, VirtualBeltEntry>,
  bridgeDepth = 0
): boolean {
  if (!inBounds(tx, tz)) return false;
  const idx = tileIdx(tx, tz);

  const upstreamCheck =
    bridgeDepth < 2
      ? (checkDir: Dir): boolean =>
          doesTileOutputInDir(
            state,
            tx - DIR_DX[checkDir],
            tz - DIR_DZ[checkDir],
            checkDir,
            includeGhosts,
            virtualEntries,
            bridgeDepth + 1
          )
      : undefined;

  if (virtualEntries) {
    const vEntry = virtualEntries.get(idx);
    if (vEntry) {
      return doesEntityOutputToward(
        vEntry.type,
        vEntry.dir,
        feedDir,
        undefined,
        null,
        null,
        upstreamCheck
      );
    }
  }

  const bId = state.buildingGrid[idx];
  if (bId > 0) {
    const b = state.buildings[bId];
    if (b) {
      return doesEntityOutputToward(
        b.type,
        b.dir,
        feedDir,
        b.coreOutFilters,
        b.bridgeNS,
        b.bridgeEW,
        upstreamCheck
      );
    }
  }

  if (includeGhosts) {
    const gId = state.ghostGrid[idx];
    if (gId > 0) {
      const g = state.ghosts[gId];
      if (g) {
        return doesEntityOutputToward(
          g.type,
          g.dir,
          feedDir,
          undefined,
          null,
          null,
          upstreamCheck
        );
      }
    }
  }

  return false;
}

export function resolveBeltShapeSpec(
  state: WorldState,
  bx: number,
  bz: number,
  outDir: Dir,
  includeGhosts = true,
  virtualEntries?: ReadonlyMap<number, VirtualBeltEntry>
): BeltShapeSpec {
  const rear = oppositeDir(outDir);
  const left = rotateDir(outDir, 3);
  const right = rotateDir(outDir, 1);

  const rearFeeds = doesTileOutputInDir(
    state,
    bx + DIR_DX[rear],
    bz + DIR_DZ[rear],
    outDir,
    includeGhosts,
    virtualEntries
  );
  const leftFeeds = doesTileOutputInDir(
    state,
    bx + DIR_DX[left],
    bz + DIR_DZ[left],
    oppositeDir(left),
    includeGhosts,
    virtualEntries
  );
  const rightFeeds = doesTileOutputInDir(
    state,
    bx + DIR_DX[right],
    bz + DIR_DZ[right],
    oppositeDir(right),
    includeGhosts,
    virtualEntries
  );

  let relIn: BeltRelIn = 'rear';
  let primaryInDir: Dir = rear;
  let hasLeftMerge = false;
  let hasRightMerge = false;

  if (rearFeeds || (!leftFeeds && !rightFeeds)) {
    relIn = 'rear';
    primaryInDir = rear;
    hasLeftMerge = leftFeeds;
    hasRightMerge = rightFeeds;
  } else if (leftFeeds && !rightFeeds) {
    relIn = 'left';
    primaryInDir = left;
  } else if (!leftFeeds && rightFeeds) {
    relIn = 'right';
    primaryInDir = right;
  } else {
    relIn = 'left';
    primaryInDir = left;
    hasRightMerge = true;
  }

  const cx = bx + 0.5;
  const cz = bz + 0.5;
  const baseY = terrainHeightAt(state, cx, cz);
  const rawDyEntry =
    terrainHeightAt(state, cx + DIR_DX[primaryInDir] * 0.5, cz + DIR_DZ[primaryInDir] * 0.5) -
    baseY;
  const rawDyExit =
    terrainHeightAt(state, cx + DIR_DX[outDir] * 0.5, cz + DIR_DZ[outDir] * 0.5) - baseY;

  const qDyEntry = quantizeBeltDeltaY(rawDyEntry);
  const qDyExit = quantizeBeltDeltaY(rawDyExit);
  const qEntryStr = Math.round(qDyEntry * 50).toString();
  const qExitStr = Math.round(qDyExit * 50).toString();
  const key = `belt:${relIn}:${hasLeftMerge ? 1 : 0}:${hasRightMerge ? 1 : 0}:${qEntryStr}:${qExitStr}`;

  return {
    relIn,
    primaryInDir,
    hasLeftMerge,
    hasRightMerge,
    qDyEntry,
    qDyExit,
    key,
  };
}

function evalBeltLocalSplineFrame(
  relIn: BeltRelIn,
  qDyEntry: number,
  qDyExit: number,
  t: number,
  out: LocalSplineSample
): void {
  const ct = THREE.MathUtils.clamp(t, 0, 1);
  const omt = 1 - ct;

  // Smooth C1 Hermite / quadratic blending through (0, qDyEntry), (0.5, ~0), (1, qDyExit)
  const py = omt * omt * qDyEntry + ct * ct * qDyExit;
  const dyDt = -2 * omt * qDyEntry + 2 * ct * qDyExit;

  let px = 0;
  let pz = 0.5 - ct;
  let dxDt = 0;
  let dzDt = -1;
  let turnSign = 0;

  if (relIn === 'left' || relIn === 'right') {
    const sx = relIn === 'left' ? -1 : 1;
    turnSign = -sx; // +1 for left turn, -1 for right turn
    const halfPi = Math.PI * 0.5;
    const theta = ct * halfPi;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    px = sx * 0.5 * (1 - sinT);
    pz = -0.5 * (1 - cosT);
    dxDt = -sx * 0.5 * halfPi * cosT;
    dzDt = -0.5 * halfPi * sinT;
  }

  const horizSpeed = Math.max(1e-5, Math.hypot(dxDt, dzDt));
  const speed3D = Math.max(1e-5, Math.hypot(dxDt, dyDt, dzDt));
  const tx = dxDt / speed3D;
  const ty = dyDt / speed3D;
  const tz = dzDt / speed3D;

  // Unbanked horizontal Right vector R0 = normalize(T x Up) = normalize((-tz, 0, tx))
  const r0Len = Math.max(1e-5, Math.hypot(tx, tz));
  const r0x = -tz / r0Len;
  const r0z = tx / r0Len;

  // Unbanked Up vector U0 = R0 x T
  const u0x = -r0z * ty;
  const u0y = r0z * tx - r0x * tz;
  const u0z = r0x * ty;

  // Tactile inward banking roll (~8.3° peak at apex, 0.000 at t=0 and t=1) + subtle ramp torsion
  let bankRad = 0;
  if (turnSign !== 0) {
    const slopeTorsion = THREE.MathUtils.clamp((qDyExit - qDyEntry) * 0.08, -0.045, 0.045);
    bankRad = turnSign * (BELT_PEAK_BANK_RAD + slopeTorsion) * Math.sin(Math.PI * ct);
  }

  const cosB = Math.cos(bankRad);
  const sinB = Math.sin(bankRad);

  out.px = px;
  out.py = py;
  out.pz = pz;
  out.tx = tx;
  out.ty = ty;
  out.tz = tz;
  out.rx = r0x * cosB + u0x * sinB;
  out.ry = u0y * sinB;
  out.rz = r0z * cosB + u0z * sinB;
  out.ux = -r0x * sinB + u0x * cosB;
  out.uy = u0y * cosB;
  out.uz = -r0z * sinB + u0z * cosB;
  out.horizSpeed = horizSpeed;
  out.bankRad = bankRad;
}

const SCRATCH_POSE_SAMPLE: LocalSplineSample = {
  px: 0,
  py: 0,
  pz: 0,
  tx: 0,
  ty: 0,
  tz: -1,
  rx: 1,
  ry: 0,
  rz: 0,
  ux: 0,
  uy: 1,
  uz: 0,
  horizSpeed: 1,
  bankRad: 0,
};

export function sampleBeltSplineWorldPose(
  state: WorldState,
  bx: number,
  bz: number,
  outDir: Dir,
  spec: BeltShapeSpec,
  t: number,
  out?: BeltSplineWorldPose
): BeltSplineWorldPose {
  evalBeltLocalSplineFrame(spec.relIn, spec.qDyEntry, spec.qDyExit, t, SCRATCH_POSE_SAMPLE);
  const s = SCRATCH_POSE_SAMPLE;

  const rotY = dirToRotY(outDir);
  const cosR = Math.cos(rotY);
  const sinR = Math.sin(rotY);

  const cx = bx + 0.5;
  const cz = bz + 0.5;
  const baseY = terrainHeightAt(state, cx, cz);

  const wx = cx + s.px * cosR + s.pz * sinR;
  const wy = baseY + s.py;
  const wz = cz - s.px * sinR + s.pz * cosR;

  const wtx = s.tx * cosR + s.tz * sinR;
  const wty = s.ty;
  const wtz = -s.tx * sinR + s.tz * cosR;

  const wux = s.ux * cosR + s.uz * sinR;
  const wuy = s.uy;
  const wuz = -s.ux * sinR + s.uz * cosR;

  const horizT = Math.max(1e-5, Math.hypot(wtx, wtz));
  const yaw = Math.atan2(wtx, wtz);
  const pitchX = -Math.atan2(wty, horizT);
  const rollZ = -s.bankRad;

  const target: BeltSplineWorldPose = out ?? {
    wx: 0,
    wy: 0,
    wz: 0,
    tx: 0,
    ty: 0,
    tz: -1,
    ux: 0,
    uy: 1,
    uz: 0,
    pitchX: 0,
    yaw: 0,
    rollZ: 0,
  };
  target.wx = wx;
  target.wy = wy;
  target.wz = wz;
  target.tx = wtx;
  target.ty = wty;
  target.tz = wtz;
  target.ux = wux;
  target.uy = wuy;
  target.uz = wuz;
  target.pitchX = pitchX;
  target.yaw = yaw;
  target.rollZ = rollZ;
  return target;
}

interface MeshAccumulator {
  positions: number[];
  normals: number[];
  uvs: number[];
}

function pushAccTri(
  acc: MeshAccumulator,
  ax: number,
  ay: number,
  az: number,
  anx: number,
  any: number,
  anz: number,
  au: number,
  av: number,
  bx: number,
  by: number,
  bz: number,
  bnx: number,
  bny: number,
  bnz: number,
  bu: number,
  bv: number,
  cx: number,
  cy: number,
  cz: number,
  cnx: number,
  cny: number,
  cnz: number,
  cu: number,
  cv: number
): void {
  acc.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  acc.normals.push(anx, any, anz, bnx, bny, bnz, cnx, cny, cnz);
  acc.uvs.push(au, av, bu, bv, cu, cv);
}

function emitSweptBoxTube(
  acc: MeshAccumulator,
  samples: readonly LocalSplineSample[],
  segStart: number,
  segEnd: number,
  xL: number,
  xR: number,
  yBot: number,
  yTop: number,
  topUv: { u0: number; v0: number; u1: number; v1: number },
  botUv: { u0: number; v0: number; u1: number; v1: number },
  leftUv: { u0: number; v0: number; u1: number; v1: number },
  rightUv: { u0: number; v0: number; u1: number; v1: number },
  capUv: { u0: number; v0: number; u1: number; v1: number },
  capStart: boolean,
  capEnd: boolean
): void {
  const segCount = Math.max(1, segEnd - segStart);

  const emitEdgeStrip = (
    xA: number,
    yA: number,
    xB: number,
    yB: number,
    rect: { u0: number; v0: number; u1: number; v1: number }
  ): void => {
    const dx = xB - xA;
    const dy = yB - yA;
    const len = Math.max(1e-6, Math.hypot(dx, dy));
    const nr = -dy / len;
    const nu = dx / len;

    for (let i = segStart; i < segEnd; i++) {
      const s0 = samples[i];
      const s1 = samples[i + 1];

      const v0 = rect.v0 + ((i - segStart) / segCount) * (rect.v1 - rect.v0);
      const v1 = rect.v0 + ((i + 1 - segStart) / segCount) * (rect.v1 - rect.v0);

      const a0x = s0.px + xA * s0.rx + yA * s0.ux;
      const a0y = s0.py + xA * s0.ry + yA * s0.uy;
      const a0z = s0.pz + xA * s0.rz + yA * s0.uz;

      const b0x = s0.px + xB * s0.rx + yB * s0.ux;
      const b0y = s0.py + xB * s0.ry + yB * s0.uy;
      const b0z = s0.pz + xB * s0.rz + yB * s0.uz;

      const a1x = s1.px + xA * s1.rx + yA * s1.ux;
      const a1y = s1.py + xA * s1.ry + yA * s1.uy;
      const a1z = s1.pz + xA * s1.rz + yA * s1.uz;

      const b1x = s1.px + xB * s1.rx + yB * s1.ux;
      const b1y = s1.py + xB * s1.ry + yB * s1.uy;
      const b1z = s1.pz + xB * s1.rz + yB * s1.uz;

      const n0x = nr * s0.rx + nu * s0.ux;
      const n0y = nr * s0.ry + nu * s0.uy;
      const n0z = nr * s0.rz + nu * s0.uz;

      const n1x = nr * s1.rx + nu * s1.ux;
      const n1y = nr * s1.ry + nu * s1.uy;
      const n1z = nr * s1.rz + nu * s1.uz;

      pushAccTri(
        acc,
        a0x, a0y, a0z, n0x, n0y, n0z, rect.u0, v0,
        a1x, a1y, a1z, n1x, n1y, n1z, rect.u0, v1,
        b1x, b1y, b1z, n1x, n1y, n1z, rect.u1, v1
      );
      pushAccTri(
        acc,
        a0x, a0y, a0z, n0x, n0y, n0z, rect.u0, v0,
        b1x, b1y, b1z, n1x, n1y, n1z, rect.u1, v1,
        b0x, b0y, b0z, n0x, n0y, n0z, rect.u1, v0
      );
    }
  };

  emitEdgeStrip(xL, yTop, xR, yTop, topUv);
  emitEdgeStrip(xR, yTop, xR, yBot, rightUv);
  emitEdgeStrip(xR, yBot, xL, yBot, botUv);
  emitEdgeStrip(xL, yBot, xL, yTop, leftUv);

  const emitCap = (s: LocalSplineSample, isEnd: boolean): void => {
    const nx = isEnd ? s.tx : -s.tx;
    const ny = isEnd ? s.ty : -s.ty;
    const nz = isEnd ? s.tz : -s.tz;

    const blx = s.px + xL * s.rx + yBot * s.ux;
    const bly = s.py + xL * s.ry + yBot * s.uy;
    const blz = s.pz + xL * s.rz + yBot * s.uz;

    const brx = s.px + xR * s.rx + yBot * s.ux;
    const bry = s.py + xR * s.ry + yBot * s.uy;
    const brz = s.pz + xR * s.rz + yBot * s.uz;

    const trx = s.px + xR * s.rx + yTop * s.ux;
    const tryY = s.py + xR * s.ry + yTop * s.uy;
    const trz = s.pz + xR * s.rz + yTop * s.uz;

    const tlx = s.px + xL * s.rx + yTop * s.ux;
    const tly = s.py + xL * s.ry + yTop * s.uy;
    const tlz = s.pz + xL * s.rz + yTop * s.uz;

    if (!isEnd) {
      pushAccTri(
        acc,
        blx, bly, blz, nx, ny, nz, capUv.u0, capUv.v0,
        brx, bry, brz, nx, ny, nz, capUv.u1, capUv.v0,
        trx, tryY, trz, nx, ny, nz, capUv.u1, capUv.v1
      );
      pushAccTri(
        acc,
        blx, bly, blz, nx, ny, nz, capUv.u0, capUv.v0,
        trx, tryY, trz, nx, ny, nz, capUv.u1, capUv.v1,
        tlx, tly, tlz, nx, ny, nz, capUv.u0, capUv.v1
      );
    } else {
      pushAccTri(
        acc,
        blx, bly, blz, nx, ny, nz, capUv.u0, capUv.v0,
        trx, tryY, trz, nx, ny, nz, capUv.u1, capUv.v1,
        brx, bry, brz, nx, ny, nz, capUv.u1, capUv.v0
      );
      pushAccTri(
        acc,
        blx, bly, blz, nx, ny, nz, capUv.u0, capUv.v0,
        tlx, tly, tlz, nx, ny, nz, capUv.u0, capUv.v1,
        trx, tryY, trz, nx, ny, nz, capUv.u1, capUv.v1
      );
    }
  };

  if (capStart) emitCap(samples[segStart], false);
  if (capEnd) emitCap(samples[segEnd], true);
}

function appendTransformedGeo(acc: MeshAccumulator, geo: THREE.BufferGeometry): void {
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  if (!nonIdx.getAttribute('normal')) {
    nonIdx.computeVertexNormals();
  }
  const pos = nonIdx.getAttribute('position') as THREE.BufferAttribute;
  const norm = nonIdx.getAttribute('normal') as THREE.BufferAttribute;
  const uv = nonIdx.getAttribute('uv') as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    acc.positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    acc.normals.push(norm.getX(i), norm.getY(i), norm.getZ(i));
    acc.uvs.push(uv.getX(i), uv.getY(i));
  }

  if (nonIdx !== geo) nonIdx.dispose();
  geo.dispose();
}

function buildBufferGeoFromAcc(acc: MeshAccumulator): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uvs, 2));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds curved, banked, and sloped Factorio roller-belt spline geometries:
 * dark oiled cast-iron side channels (`slate_armor` / `highvolt_carbon`), warm riveted brass
 * guide rails (`brass_instrument_trim`), subtle yellow hazard stiffener cleats (`hazard_bumper`),
 * and grounded dark-steel stanchions.
 */
export function createBeltSplineGeometries(spec: BeltShapeSpec): {
  treadGeo: THREE.BufferGeometry;
  frameGeo: THREE.BufferGeometry;
} {
  const samples: LocalSplineSample[] = [];
  for (let i = 0; i <= BELT_SPLINE_SEGMENTS; i++) {
    const s: LocalSplineSample = {
      px: 0,
      py: 0,
      pz: 0,
      tx: 0,
      ty: 0,
      tz: -1,
      rx: 1,
      ry: 0,
      rz: 0,
      ux: 0,
      uy: 1,
      uz: 0,
      horizSpeed: 1,
      bankRad: 0,
    };
    evalBeltLocalSplineFrame(
      spec.relIn,
      spec.qDyEntry,
      spec.qDyExit,
      i / BELT_SPLINE_SEGMENTS,
      s
    );
    samples.push(s);
  }

  const treadAcc: MeshAccumulator = { positions: [], normals: [], uvs: [] };
  const frameAcc: MeshAccumulator = { positions: [], normals: [], uvs: [] };

  // 1. Continuous 14-segment Riveted Steel & Yellow-Chevron Scrolling Tread
  const fullTreadUv = { u0: 0, v0: 0, u1: 1, v1: 1 };
  const sideEdgeTreadUv = { u0: 0.04, v0: 0, u1: 0.14, v1: 1 };
  emitSweptBoxTube(
    treadAcc,
    samples,
    0,
    BELT_SPLINE_SEGMENTS,
    -0.37,
    0.37,
    0.01,
    0.1,
    fullTreadUv,
    fullTreadUv,
    sideEdgeTreadUv,
    sideEdgeTreadUv,
    sideEdgeTreadUv,
    true,
    true
  );

  const gunmetalRect = getAtlasUvRect('slate_armor');
  const brassRect = getAtlasUvRect('brass_instrument_trim');
  const oiledIronRect = getAtlasUvRect('highvolt_carbon');
  const hazardRect = getAtlasUvRect('hazard_bumper');

  const insetRect = (
    r: { u0: number; v0: number; u1: number; v1: number },
    fu0: number,
    fu1: number,
    fv0 = 0.04,
    fv1 = 0.96
  ) => {
    const su = r.u1 - r.u0;
    const sv = r.v1 - r.v0;
    return {
      u0: r.u0 + fu0 * su,
      u1: r.u0 + fu1 * su,
      v0: r.v0 + fv0 * sv,
      v1: r.v0 + fv1 * sv,
    };
  };

  const gunmetalStripUv = insetRect(gunmetalRect, 0.15, 0.85);
  const brassStripUv = insetRect(brassRect, 0.18, 0.82);
  const oiledIronStripUv = insetRect(oiledIronRect, 0.15, 0.85);
  const hazardStripUv = insetRect(hazardRect, 0.2, 0.8);

  // 2. Swept Dark Oiled-Iron Sub-Deck Chassis Pan under tread
  emitSweptBoxTube(
    frameAcc,
    samples,
    0,
    BELT_SPLINE_SEGMENTS,
    -0.39,
    0.39,
    -0.004,
    0.014,
    oiledIronStripUv,
    oiledIronStripUv,
    gunmetalStripUv,
    gunmetalStripUv,
    oiledIronStripUv,
    true,
    true
  );

  // 3. Swept Dark Gunmetal Side Channels + Warm Brass Riveted Guide Rails
  const emitSideChannelSpan = (
    side: -1 | 1,
    s0: number,
    s1: number,
    capA: boolean,
    capB: boolean
  ): void => {
    if (s1 <= s0) return;
    const chXL = side < 0 ? -0.452 : 0.37;
    const chXR = side < 0 ? -0.37 : 0.452;
    emitSweptBoxTube(
      frameAcc,
      samples,
      s0,
      s1,
      chXL,
      chXR,
      0.0,
      0.146,
      gunmetalStripUv,
      oiledIronStripUv,
      gunmetalStripUv,
      gunmetalStripUv,
      gunmetalStripUv,
      capA,
      capB
    );

    const railXL = side < 0 ? -0.443 : 0.379;
    const railXR = side < 0 ? -0.379 : 0.443;
    emitSweptBoxTube(
      frameAcc,
      samples,
      s0,
      s1,
      railXL,
      railXR,
      0.146,
      0.184,
      brassStripUv,
      gunmetalStripUv,
      brassStripUv,
      brassStripUv,
      brassStripUv,
      capA,
      capB
    );
  };

  for (const side of [-1, 1] as const) {
    const hasMerge = side < 0 ? spec.hasLeftMerge : spec.hasRightMerge;
    if (!hasMerge) {
      emitSideChannelSpan(side, 0, BELT_SPLINE_SEGMENTS, true, true);
      // 2 exterior riveted hazard/brass side stiffener cleats at segments 3..4 and 10..11
      for (const ribSeg of [3, 10]) {
        const ribXL = side < 0 ? -0.484 : 0.452;
        const ribXR = side < 0 ? -0.452 : 0.484;
        emitSweptBoxTube(
          frameAcc,
          samples,
          ribSeg,
          ribSeg + 1,
          ribXL,
          ribXR,
          0.012,
          0.142,
          hazardStripUv,
          oiledIronStripUv,
          gunmetalStripUv,
          gunmetalStripUv,
          brassStripUv,
          true,
          true
        );
      }
    } else {
      emitSideChannelSpan(side, 0, 2, true, true);
      emitSideChannelSpan(side, 12, BELT_SPLINE_SEGMENTS, true, true);
    }
  }

  // 4. Optional Curved Tributary Feeder Chutes (`hasLeftMerge` / `hasRightMerge`)
  const addTributaryChute = (side: -1 | 1): void => {
    const subSegs = 6;
    const subSamples: LocalSplineSample[] = [];
    const targetY = samples[10].py - 0.004;
    const halfPi = Math.PI * 0.5;
    const rSub = 0.34;

    for (let m = 0; m <= subSegs; m++) {
      const u = m / subSegs;
      const theta = u * halfPi;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);

      const px = side * (0.5 - rSub * sinT);
      const pz = -rSub * (1 - cosT);
      const py = u * u * targetY;

      const dx = -side * rSub * halfPi * cosT;
      const dz = -rSub * halfPi * sinT;
      const dy = 2 * u * targetY;
      const len3 = Math.max(1e-5, Math.hypot(dx, dy, dz));
      const tx = dx / len3;
      const ty = dy / len3;
      const tz = dz / len3;

      const rLen = Math.max(1e-5, Math.hypot(tx, tz));
      const rx = -tz / rLen;
      const rz = tx / rLen;
      const ux = -rz * ty;
      const uy = rz * tx - rx * tz;
      const uz = rx * ty;

      subSamples.push({
        px,
        py,
        pz,
        tx,
        ty,
        tz,
        rx,
        ry: 0,
        rz,
        ux,
        uy,
        uz,
        horizSpeed: Math.hypot(dx, dz),
        bankRad: 0,
      });
    }

    const tribTreadUv = { u0: 0.06, v0: 0, u1: 0.94, v1: 0.65 };
    emitSweptBoxTube(
      treadAcc,
      subSamples,
      0,
      subSegs,
      -0.31,
      0.31,
      0.008,
      0.096,
      tribTreadUv,
      tribTreadUv,
      sideEdgeTreadUv,
      sideEdgeTreadUv,
      sideEdgeTreadUv,
      true,
      true
    );

    const southIsRight = side < 0;
    const rXL = southIsRight ? 0.31 : -0.382;
    const rXR = southIsRight ? 0.382 : -0.31;
    emitSweptBoxTube(
      frameAcc,
      subSamples,
      0,
      3,
      rXL,
      rXR,
      0.0,
      0.144,
      gunmetalStripUv,
      oiledIronStripUv,
      gunmetalStripUv,
      gunmetalStripUv,
      gunmetalStripUv,
      true,
      true
    );
    emitSweptBoxTube(
      frameAcc,
      subSamples,
      0,
      3,
      southIsRight ? 0.318 : -0.374,
      southIsRight ? 0.374 : -0.318,
      0.144,
      0.18,
      brassStripUv,
      gunmetalStripUv,
      brassStripUv,
      brassStripUv,
      brassStripUv,
      true,
      true
    );

    const fXL = southIsRight ? -0.382 : 0.31;
    const fXR = southIsRight ? -0.31 : 0.382;
    emitSweptBoxTube(
      frameAcc,
      subSamples,
      0,
      2,
      fXL,
      fXR,
      0.0,
      0.144,
      gunmetalStripUv,
      oiledIronStripUv,
      gunmetalStripUv,
      gunmetalStripUv,
      gunmetalStripUv,
      true,
      true
    );
    emitSweptBoxTube(
      frameAcc,
      subSamples,
      0,
      2,
      southIsRight ? -0.374 : 0.318,
      southIsRight ? -0.318 : 0.374,
      0.144,
      0.18,
      hazardStripUv,
      gunmetalStripUv,
      brassStripUv,
      brassStripUv,
      brassStripUv,
      true,
      true
    );
  };

  if (spec.hasLeftMerge) addTributaryChute(-1);
  if (spec.hasRightMerge) addTributaryChute(1);

  // 5. Two Grounded Dark Cast-Iron Support Stanchions reaching down to min(0, dyEntry, dyExit)
  const groundFloorY = Math.min(0, spec.qDyEntry, spec.qDyExit) - 0.035;
  for (const stationIdx of [3, 11]) {
    const st = samples[stationIdx];
    const yaw = Math.atan2(-st.tx, -st.tz);
    const hrLen = Math.max(1e-5, Math.hypot(st.rx, st.rz));
    const hrx = st.rx / hrLen;
    const hrz = st.rz / hrLen;

    for (const legSide of [-1, 1] as const) {
      const legOffset = 0.385 * legSide;
      const lx = st.px + hrx * legOffset;
      const lz = st.pz + hrz * legOffset;
      const topY = st.py + legOffset * st.ry + 0.012;
      const legH = Math.max(0.04, topY - groundFloorY);

      const legBox = createUvBoxGeometry(0.082, legH, 0.092, 'highvolt_carbon');
      legBox.rotateY(yaw);
      legBox.translate(lx, groundFloorY + legH * 0.5, lz);
      appendTransformedGeo(frameAcc, legBox);

      const padBox = createUvBoxGeometry(0.116, 0.034, 0.126, {
        py: 'brass_instrument_trim',
        all: 'plinth_pad',
      });
      padBox.rotateY(yaw);
      padBox.translate(lx, groundFloorY + 0.017, lz);
      appendTransformedGeo(frameAcc, padBox);
    }

    if (st.py - groundFloorY > 0.15) {
      const braceY = groundFloorY + (st.py - groundFloorY) * 0.52;
      const braceBox = createUvBoxGeometry(0.76, 0.05, 0.06, 'slate_armor');
      braceBox.rotateY(yaw);
      braceBox.translate(st.px, braceY, st.pz);
      appendTransformedGeo(frameAcc, braceBox);
    }
  }

  return {
    treadGeo: buildBufferGeoFromAcc(treadAcc),
    frameGeo: buildBufferGeoFromAcc(frameAcc),
  };
}

function normalizeAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function ghostHeightForType(type: BuildingType): number {
  switch (type) {
    case 'relay_pylon':
      return 3.55;
    case 'orbital_spire':
      return 4.4;
    case 'anchor_core':
      return 3.4;
    case 'outpost_alpha':
      return 3.1;
    case 'mining_rig':
      return 2.15;
    case 'refiner':
      return 2.25;
    case 'assembler':
      return 1.95;
    case 'thermal_bank':
      return 1.85;
    case 'planter':
      return 1.85;
    case 'pulse_turret':
      return 1.25;
    case 'stash_port':
      return 0.95;
    case 'belt_bridge':
      return 0.68;
    case 'splitter':
    case 'merger':
      return 0.72;
    case 'belt':
      return 0.22;
    default:
      return 2.0;
  }
}

function serializeBoxFaces(faces: FacilityAtlasCellId | BoxFaceCells): string {
  if (typeof faces === 'string') return faces;
  return `${faces.px ?? ''}|${faces.nx ?? ''}|${faces.py ?? ''}|${faces.ny ?? ''}|${faces.pz ?? ''}|${faces.nz ?? ''}|${faces.all ?? ''}`;
}

/** Extrudes a crisp symmetric V-chevron pointing toward local `-Z` (base `y=0`, top `y=0.024`). */
function createChevronGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.125);
  shape.lineTo(0.155, -0.035);
  shape.lineTo(0.105, -0.088);
  shape.lineTo(0, 0.018);
  shape.lineTo(-0.105, -0.088);
  shape.lineTo(-0.155, -0.035);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.024,
    bevelEnabled: false,
  });
  geo.rotateX(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Concave parabolic micro-radar dish profile UV-mapped onto `brass_instrument_trim`. */
function createParabolicDishGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = 0.02 + t * 0.26;
    const y = t * t * 0.11;
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 16);
  geo.computeVertexNormals();
  return remapGeometryToAtlasCell(geo, 'brass_instrument_trim');
}

/** Vertical cylinder with baked vertex-color falloff so AdditiveBlending feathers smoothly. */
function createFeatheredBeamGeometry(
  rTop: number,
  rBot: number,
  height: number
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(rTop, rBot, height, 18, 12, true);
  const pos = geo.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, (y + height * 0.5) / height));
    const bottomRamp = Math.min(1, 0.35 + t * 8.0);
    const topFeather = Math.pow(1 - t, 1.45);
    const v = bottomRamp * topFeather;
    const idx = i * 3;
    colors[idx] = v;
    colors[idx + 1] = v;
    colors[idx + 2] = v;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Pure DataTexture (works in both browser & headless Node) generating a feathered
 * circular/elliptical Factorio soot/oil integration skirt decal (`64x64` RGBA)
 * with zero stark 90° square corners.
 */
function createSootSkirtTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const rCirc = Math.hypot(nx, ny);
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const rSoft = Math.pow(Math.pow(ax, 2.25) + Math.pow(ay, 2.25), 1 / 2.25);
      const d = rCirc * 0.78 + rSoft * 0.22;
      const falloff = 1 - THREE.MathUtils.smoothstep(d, 0.26, 0.94);
      const grain = 0.88 + 0.12 * Math.sin(x * 1.9 + y * 2.7) * Math.cos(x * 2.3 - y * 1.5);
      const alpha = Math.round(THREE.MathUtils.clamp(falloff * grain, 0, 1) * 255);
      const idx = (y * size + x) * 4;
      data[idx] = 18;
      data[idx + 1] = 15;
      data[idx + 2] = 13;
      data[idx + 3] = alpha;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural 128x128 RGBA multi-lobe turbulent smoke sprite DataTexture:
 * 6 overlapping radial soft-feathered lobes inside the disc with peak alpha 1.0 in center
 * and strict `alpha = 0` for `radius >= 0.92` so billboard quad edges NEVER clip!
 */
function createSmokeCloudTexture(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  // [cx, cy, lobeRadius, weight]
  const lobes: ReadonlyArray<readonly [number, number, number, number]> = [
    [0.0, 0.0, 0.56, 1.0],
    [-0.25, 0.19, 0.48, 0.82],
    [0.27, 0.15, 0.46, 0.78],
    [0.19, -0.25, 0.47, 0.8],
    [-0.22, -0.23, 0.45, 0.76],
    [0.02, 0.29, 0.43, 0.74],
  ];

  // Precompute center peak so normalized center reaches exact alpha = 1.0
  let centerUnion = 0;
  for (const [lx, ly, lr, lw] of lobes) {
    const dl = Math.hypot(-lx, -ly) / lr;
    if (dl < 1) {
      const f = 1 - dl * dl;
      centerUnion = 1 - (1 - centerUnion) * (1 - lw * f * f);
    }
  }
  const normInv = 1 / Math.max(0.5, centerUnion);

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const idx = (y * size + x) * 4;
      const rad = Math.hypot(nx, ny);
      if (rad >= 0.92) {
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 0;
        continue;
      }

      let unionVal = 0;
      for (let i = 0; i < lobes.length; i++) {
        const [lx, ly, lr, lw] = lobes[i];
        const dl = Math.hypot(nx - lx, ny - ly) / lr;
        if (dl < 1) {
          const f = 1 - dl * dl;
          unionVal = 1 - (1 - unionVal) * (1 - lw * f * f);
        }
      }

      const turb =
        0.9 +
        0.1 *
          Math.sin(nx * 5.3 + ny * 4.1) *
          Math.cos(nx * 3.9 - ny * 5.7);
      const outerEnvelope = 1 - THREE.MathUtils.smoothstep(rad, 0.54, 0.915);
      const aNorm = THREE.MathUtils.clamp(unionVal * normInv * turb * outerEnvelope, 0, 1);

      // Subtle NW-sunlit top-left highlight -> SE under-billow depth while preserving pure tintability
      const sunBias = THREE.MathUtils.clamp((-nx * 0.45 + ny * 0.55) * 0.5 + 0.5, 0, 1);
      const lum = Math.round(224 + 31 * sunBias);
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = Math.min(255, lum + 2);
      data[idx + 3] = Math.round(aNorm * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an 8-sided chamfered industrial foundation pad (`sx × sy × sz`) mapped into
 * `facility_atlas` so 45° isometric machine sprites never have stark 90° concrete corners sticking out.
 */
function createChamferedPadGeometry(
  sx: number,
  sy: number,
  sz: number,
  chamfer: number,
  topCell: FacilityAtlasCellId,
  sideCell: FacilityAtlasCellId
): THREE.BufferGeometry {
  const hx = sx * 0.5;
  const hz = sz * 0.5;
  const ch = Math.min(chamfer, hx * 0.46, hz * 0.46);
  const shape = new THREE.Shape();
  shape.moveTo(-hx + ch, -hz);
  shape.lineTo(hx - ch, -hz);
  shape.lineTo(hx, -hz + ch);
  shape.lineTo(hx, hz - ch);
  shape.lineTo(hx - ch, hz);
  shape.lineTo(-hx + ch, hz);
  shape.lineTo(-hx, hz - ch);
  shape.lineTo(-hx, -hz + ch);
  shape.closePath();

  const ext = new THREE.ExtrudeGeometry(shape, { depth: sy, bevelEnabled: false });
  ext.rotateX(Math.PI * 0.5);
  ext.translate(0, sy * 0.5, 0);
  const nonIdx = ext.index ? ext.toNonIndexed() : ext;
  if (nonIdx !== ext) ext.dispose();
  nonIdx.computeVertexNormals();

  const pos = nonIdx.getAttribute('position') as THREE.BufferAttribute;
  const norm = nonIdx.getAttribute('normal') as THREE.BufferAttribute;
  const topRect = getAtlasUvRect(topCell);
  const sideRect = getAtlasUvRect(sideCell);
  const uvs = new Float32Array(pos.count * 2);

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    if (Math.abs(norm.getY(i)) > 0.6) {
      const fu = THREE.MathUtils.clamp((px + hx) / Math.max(0.01, sx), 0, 1);
      const fv = THREE.MathUtils.clamp((pz + hz) / Math.max(0.01, sz), 0, 1);
      uvs[i * 2] = topRect.u0 + fu * (topRect.u1 - topRect.u0);
      uvs[i * 2 + 1] = topRect.v0 + fv * (topRect.v1 - topRect.v0);
    } else {
      const fu = THREE.MathUtils.clamp(((px + pz) / Math.max(0.01, sx + sz)) * 0.5 + 0.5, 0, 1);
      const fv = THREE.MathUtils.clamp((py + sy * 0.5) / Math.max(0.01, sy), 0, 1);
      uvs[i * 2] = sideRect.u0 + fu * (sideRect.u1 - sideRect.u0);
      uvs[i * 2 + 1] = sideRect.v0 + fv * (sideRect.v1 - sideRect.v0);
    }
  }
  nonIdx.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  nonIdx.computeBoundingSphere();
  return nonIdx;
}

/**
 * Builds an authentic, ultra-crisp 3D Tapered Riveted-Steel Factorio Electric Pole (`relay_pylon`)
 * centered at `(0, 0, 0)` with open-air X-braced trusses and exact cable terminal at `(0, 3.50, 0)`.
 */
export function createRelayPylon3DGeometry(): THREE.BufferGeometry {
  const acc: MeshAccumulator = { positions: [], normals: [], uvs: [] };
  const dirVec = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  const addBoxPart = (
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    faces: FacilityAtlasCellId | BoxFaceCells
  ): void => {
    const box = createUvBoxGeometry(sx, sy, sz, faces);
    box.translate(px, py, pz);
    appendTransformedGeo(acc, box);
  };

  const addCylPart = (
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    px: number,
    py: number,
    pz: number,
    sideCell: FacilityAtlasCellId,
    capCell: FacilityAtlasCellId,
    rotX = 0
  ): void => {
    const cyl = createUvCylinderGeometry(rTop, rBot, h, segs, sideCell, capCell, false, 2);
    if (rotX !== 0) cyl.rotateX(rotX);
    cyl.translate(px, py, pz);
    appendTransformedGeo(acc, cyl);
  };

  const addStrutPart = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    thickX: number,
    thickZ: number,
    cell: FacilityAtlasCellId
  ): void => {
    dirVec.set(bx - ax, by - ay, bz - az);
    const len = dirVec.length();
    if (len < 0.005) return;
    dirVec.divideScalar(len);
    quat.setFromUnitVectors(UP_AXIS, dirVec);
    const strut = createUvBoxGeometry(thickX, len, thickZ, cell);
    strut.applyQuaternion(quat);
    strut.translate((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    appendTransformedGeo(acc, strut);
  };

  // 1. Grounded 0.74m x 0.74m chamfered dark-iron footing + steel collar & hazard_bumper corner gussets
  const basePad = createChamferedPadGeometry(
    0.74,
    0.062,
    0.74,
    0.15,
    'highvolt_carbon',
    'plinth_pad'
  );
  basePad.translate(0, 0.031, 0);
  appendTransformedGeo(acc, basePad);

  const collarPad = createChamferedPadGeometry(
    0.64,
    0.052,
    0.64,
    0.12,
    'slate_armor',
    'hazard_bumper'
  );
  collarPad.translate(0, 0.084, 0);
  appendTransformedGeo(acc, collarPad);

  // 4 high-contrast bolted corner gusset shoes (hazard_bumper + brass_instrument_trim) + diagonal gusset fins
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBoxPart(0.145, 0.076, 0.145, sx * 0.27, 0.092, sz * 0.27, {
        py: 'hazard_bumper',
        px: 'hazard_bumper',
        nx: 'hazard_bumper',
        pz: 'hazard_bumper',
        nz: 'hazard_bumper',
        ny: 'slate_armor',
      });
      addBoxPart(0.088, 0.026, 0.088, sx * 0.27, 0.138, sz * 0.27, 'brass_instrument_trim');
      addStrutPart(
        sx * 0.31,
        0.095,
        sz * 0.31,
        sx * 0.255,
        0.28,
        sz * 0.255,
        0.048,
        0.048,
        'hazard_bumper'
      );
    }
  }

  // 2. 4 tapered oiled structural-steel corner L-girders (0.048m flange thickness) from +-0.28m at y=0.09 to +-0.115m at y=3.45
  const yBot = 0.09;
  const yTop = 3.45;
  const spanAtY = (y: number): number =>
    THREE.MathUtils.lerp(0.28, 0.115, THREE.MathUtils.clamp((y - yBot) / (yTop - yBot), 0, 1));

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addStrutPart(
        sx * 0.28,
        yBot,
        sz * (0.28 - 0.017),
        sx * 0.115,
        yTop,
        sz * (0.115 - 0.017),
        0.048,
        0.082,
        'slate_armor'
      );
      addStrutPart(
        sx * (0.28 - 0.017),
        yBot,
        sz * 0.28,
        sx * (0.115 - 0.017),
        yTop,
        sz * 0.115,
        0.082,
        0.048,
        'highvolt_carbon'
      );
    }
  }

  // 3. 4 tiers of crisp diagonal steel X-brace struts (0.038m) + riveted steel tie-girts (0.044m) on all 4 sides
  const tierBreaks = [0.14, 0.96, 1.78, 2.58, 3.34];
  for (let t = 0; t < 4; t++) {
    const ya = tierBreaks[t];
    const yb = tierBreaks[t + 1];
    const sa = spanAtY(ya);
    const sb = spanAtY(yb);

    // North (-Z) and South (+Z) faces
    for (const sz of [-1, 1]) {
      addStrutPart(-sa, ya, sz * sa, sb, yb, sz * sb, 0.038, 0.038, 'steel_ribbing');
      addStrutPart(sa, ya, sz * sa, -sb, yb, sz * sb, 0.038, 0.038, 'steel_ribbing');
      addStrutPart(-sb, yb, sz * sb, sb, yb, sz * sb, 0.044, 0.044, 'slate_armor');
    }
    // West (-X) and East (+X) faces
    for (const sx of [-1, 1]) {
      addStrutPart(sx * sa, ya, -sa, sx * sb, yb, sb, 0.038, 0.038, 'steel_ribbing');
      addStrutPart(sx * sa, ya, sa, sx * sb, yb, -sb, 0.038, 0.038, 'steel_ribbing');
      addStrutPart(sx * sb, yb, -sb, sx * sb, yb, sb, 0.044, 0.044, 'slate_armor');
    }
  }

  // 4. Weathered copper-brown transformer box + vertical brass conduit mounted on East side at y = 1.45m
  const trX = spanAtY(1.45) + 0.115;
  addBoxPart(0.21, 0.36, 0.28, trX, 1.45, 0.03, {
    px: 'louver_vent',
    py: 'brass_instrument_trim',
    pz: 'foundry_corten',
    nz: 'foundry_corten',
    all: 'corten_warm_plate',
  });
  addBoxPart(0.045, 0.24, 0.2, trX + 0.11, 1.45, 0.03, 'copper_coils');
  addBoxPart(0.14, 0.058, 0.04, trX, 1.54, 0.175, 'hazard_bumper');
  addBoxPart(0.13, 0.048, 0.22, trX - 0.06, 1.6, 0.03, 'slate_armor');
  addBoxPart(0.13, 0.048, 0.22, trX - 0.06, 1.3, 0.03, 'slate_armor');
  addCylPart(
    0.022,
    0.022,
    3.24,
    8,
    0.135,
    1.72,
    0.11,
    'brass_instrument_trim',
    'copper_coils'
  );

  // 5. Riveted dark-steel cross-arm (1.22 x 0.088 x 0.16) at y = 3.38m + diagonal knee-braces
  addBoxPart(1.22, 0.088, 0.16, 0, 3.38, 0, {
    py: 'steel_ribbing',
    pz: 'slate_armor',
    nz: 'slate_armor',
    px: 'hazard_bumper',
    nx: 'hazard_bumper',
    ny: 'highvolt_carbon',
  });
  addBoxPart(0.18, 0.072, 0.56, 0, 3.36, 0, {
    py: 'brass_instrument_trim',
    all: 'highvolt_carbon',
  });
  for (const sx of [-1, 1]) {
    addStrutPart(sx * 0.115, 3.02, 0, sx * 0.46, 3.35, 0, 0.042, 0.042, 'steel_ribbing');
  }

  // Brass zipline sheave pulley wheel + clevis bracket slung cleanly beneath cross-arm
  addBoxPart(0.085, 0.12, 0.085, 0, 3.28, 0.06, 'slate_armor');
  addCylPart(
    0.09,
    0.09,
    0.04,
    12,
    0,
    3.23,
    0.08,
    'brass_instrument_trim',
    'copper_coils',
    Math.PI * 0.5
  );

  // 6. 3 crisp ribbed brass/dark-ceramic & wound-copper insulators (x = -0.50, 0, +0.50) + brass crown cap at y = 3.50m
  for (const ix of [-0.5, 0, 0.5]) {
    const isCenter = ix === 0;
    const baseY = 3.424;
    const steps = 3;
    for (let s = 0; s < steps; s++) {
      const rSkirt = (isCenter ? 0.082 : 0.072) - s * 0.008;
      // Dark-glazed steel/brass insulator shed skirt
      addCylPart(
        rSkirt * 0.74,
        rSkirt,
        0.024,
        10,
        ix,
        baseY + 0.012 + s * 0.032,
        0,
        'slate_armor',
        'brass_instrument_trim'
      );
      // Wound-copper insulator neck ring between insulator sheds
      addCylPart(
        rSkirt * 0.5,
        rSkirt * 0.54,
        0.012,
        8,
        ix,
        baseY + 0.028 + s * 0.032,
        0,
        'copper_coils',
        'brass_instrument_trim'
      );
    }
    if (!isCenter) {
      addCylPart(
        0.032,
        0.042,
        0.042,
        8,
        ix,
        baseY + steps * 0.032 + 0.02,
        0,
        'brass_instrument_trim',
        'copper_coils'
      );
    }
  }

  // Prominent sculpted brass & wound-copper crown cap right at y = 3.50m for overhead cable termination
  addCylPart(0.068, 0.078, 0.036, 10, 0, 3.515, 0, 'brass_instrument_trim', 'brass_instrument_trim');
  addCylPart(0.042, 0.056, 0.032, 10, 0, 3.545, 0, 'copper_coils', 'brass_instrument_trim');

  return buildBufferGeoFromAcc(acc);
}

/**
 * Builds compact, unmistakable 3D silhouette geometries for rotatable 1x1 logistics units
 * (`splitter`, `merger`, `stash_port`, `belt_bridge`) used in placement hover holograms & blueprint ghosts.
 */
export function createLogistics3DPreviewGeometry(
  type: 'splitter' | 'merger' | 'stash_port' | 'belt_bridge'
): THREE.BufferGeometry {
  const acc: MeshAccumulator = { positions: [], normals: [], uvs: [] };

  const addBox = (
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    cell: FacilityAtlasCellId = 'slate_armor',
    rotY = 0
  ): void => {
    const b = createUvBoxGeometry(sx, sy, sz, cell);
    if (rotY !== 0) b.rotateY(rotY);
    b.translate(px, py, pz);
    appendTransformedGeo(acc, b);
  };

  const addCyl = (
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    px: number,
    py: number,
    pz: number,
    cell: FacilityAtlasCellId = 'brass_instrument_trim',
    rotX = 0,
    rotZ = 0
  ): void => {
    const c = createUvCylinderGeometry(rTop, rBot, h, segs, cell, cell, false, 2);
    if (rotX !== 0) c.rotateX(rotX);
    if (rotZ !== 0) c.rotateZ(rotZ);
    c.translate(px, py, pz);
    appendTransformedGeo(acc, c);
  };

  const addChev = (px: number, py: number, pz: number, rotY: number, scaleXZ: number): void => {
    const ch = remapGeometryToAtlasCell(createChevronGeometry(), 'brass_instrument_trim');
    ch.scale(scaleXZ, 1.2, scaleXZ);
    if (rotY !== 0) ch.rotateY(rotY);
    ch.translate(px, py, pz);
    appendTransformedGeo(acc, ch);
  };

  if (type === 'splitter') {
    const pad = createChamferedPadGeometry(0.88, 0.045, 0.88, 0.14, 'highvolt_carbon', 'slate_armor');
    pad.translate(0, 0.0225, 0);
    appendTransformedGeo(acc, pad);

    // N-S + Left + Right roller beds reaching +-0.48m
    addBox(0.62, 0.085, 0.96, 0, 0.065, 0, 'steel_ribbing');
    addBox(0.36, 0.085, 0.6, -0.3, 0.065, 0, 'steel_ribbing');
    addBox(0.36, 0.085, 0.6, 0.3, 0.065, 0, 'steel_ribbing');

    // 4 bridge stanchions + arched splitter gearbox bridge (y = 0.22..0.54m)
    for (const sx of [-0.37, 0.37]) {
      for (const sz of [-0.35, 0.35]) {
        addBox(0.11, 0.34, 0.11, sx, 0.21, sz, 'foundry_corten');
      }
    }
    addBox(0.84, 0.15, 0.54, 0, 0.41, 0, 'hazard_bumper');
    addBox(0.56, 0.08, 0.36, 0, 0.505, 0, 'foundry_corten');
    addCyl(0.125, 0.125, 0.05, 10, -0.14, 0.555, 0, 'brass_instrument_trim');
    addCyl(0.125, 0.125, 0.05, 10, 0.14, 0.555, 0, 'brass_instrument_trim');

    // 3 output chevrons (Front -Z, Left -X, Right +X)
    addChev(0, 0.125, -0.36, 0, 0.72);
    addChev(-0.36, 0.125, 0, Math.PI * 0.5, 0.62);
    addChev(0.36, 0.125, 0, -Math.PI * 0.5, 0.62);
  } else if (type === 'merger') {
    const pad = createChamferedPadGeometry(0.88, 0.045, 0.88, 0.14, 'highvolt_carbon', 'slate_armor');
    pad.translate(0, 0.0225, 0);
    appendTransformedGeo(acc, pad);

    // Rear, Left, Right intake roller beds converging to Front -Z output
    addBox(0.62, 0.085, 0.96, 0, 0.065, 0, 'steel_ribbing');
    addBox(0.36, 0.085, 0.6, -0.3, 0.065, 0, 'steel_ribbing');
    addBox(0.36, 0.085, 0.6, 0.3, 0.065, 0, 'steel_ribbing');

    // Tapered converging Corten/Slate collector hood + angled brass guide rails
    addBox(0.82, 0.15, 0.34, 0, 0.38, 0.14, 'foundry_corten');
    addBox(0.58, 0.14, 0.34, 0, 0.36, -0.18, 'slate_armor');
    addBox(0.075, 0.24, 0.56, -0.31, 0.24, -0.04, 'brass_instrument_trim', -0.28);
    addBox(0.075, 0.24, 0.56, 0.31, 0.24, -0.04, 'brass_instrument_trim', 0.28);
    addCyl(0.11, 0.11, 0.07, 10, -0.15, 0.48, 0.06, 'copper_coils');
    addCyl(0.11, 0.11, 0.07, 10, 0.15, 0.48, 0.06, 'copper_coils');

    // Prominent single Front -Z output chevron
    addChev(0, 0.13, -0.35, 0, 0.84);
  } else if (type === 'stash_port') {
    const pad = createChamferedPadGeometry(0.86, 0.06, 0.86, 0.12, 'highvolt_carbon', 'slate_armor');
    pad.translate(0, 0.03, 0);
    appendTransformedGeo(acc, pad);

    // Heavy Corten/cast-iron chest body + reinforced corner ribs + domed turbine-steel lid
    addBox(0.76, 0.38, 0.74, 0, 0.25, 0.02, 'foundry_corten');
    for (const sx of [-0.36, 0.36]) {
      for (const sz of [-0.33, 0.37]) {
        addBox(0.095, 0.44, 0.095, sx, 0.27, sz, 'slate_armor');
      }
    }
    addBox(0.78, 0.09, 0.74, 0, 0.485, 0.02, 'highvolt_carbon');
    addBox(0.62, 0.085, 0.66, 0, 0.57, 0.02, 'industrial_turbine_roof');
    addBox(0.38, 0.055, 0.56, 0, 0.635, 0.02, 'brass_instrument_trim');

    // Front -Z armored loader mouth & chevron
    addBox(0.56, 0.22, 0.18, 0, 0.13, -0.39, 'slate_armor');
    addChev(0, 0.25, -0.38, 0, 0.74);
  } else {
    // belt_bridge 3D overpass truss silhouette
    addBox(0.74, 0.09, 0.96, 0, 0.05, 0, 'steel_ribbing');
    for (const sx of [-0.41, 0.41]) {
      for (const sz of [-0.38, 0.38]) {
        addBox(0.11, 0.54, 0.11, sx, 0.28, sz, 'slate_armor');
      }
    }
    addBox(0.88, 0.08, 0.58, 0, 0.55, 0, 'hazard_bumper');
  }

  return buildBufferGeoFromAcc(acc);
}

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  s0: number;
  s1: number;
  r: number;
  g: number;
  b: number;
  spin: number;
}

function createParticlePool(size: number): ParticleSlot[] {
  const pool: ParticleSlot[] = [];
  for (let i = 0; i < size; i++) {
    pool.push({
      active: false,
      age: 0,
      life: 1,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 0,
      s0: 0.1,
      s1: 0.2,
      r: 1,
      g: 1,
      b: 1,
      spin: 0,
    });
  }
  return pool;
}

const HULL_SLICE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-0.33, 0.048],
  [-0.275, 0.04],
  [-0.22, 0.032],
  [-0.165, 0.024],
  [-0.11, 0.016],
  [-0.055, 0.008],
];

interface SharedAssets {
  factorioSpritesAtlas: THREE.Texture;
  factorioSpritesEmissive: THREE.Texture;
  factorioSpritesDepth: THREE.Texture;
  factorioSpritesBump: THREE.Texture;
  factorioAnimAtlas: THREE.Texture;
  factorioAnimEmissive: THREE.Texture;
  factorioIconsAtlas: THREE.Texture;
  beltTreadTex: THREE.Texture;
  beltTreadBumpTex: THREE.Texture;
  sootSkirtTex: THREE.DataTexture;
  smokeCloudTex: THREE.DataTexture;

  unitBox: THREE.BoxGeometry;
  cylUnit: THREE.CylinderGeometry;
  octUnit: THREE.CylinderGeometry;
  coneUnit: THREE.ConeGeometry;
  sphereUnit: THREE.SphereGeometry;
  sootPlaneGeo: THREE.PlaneGeometry;
  lampLensGeo: THREE.SphereGeometry;
  lampHaloGeo: THREE.RingGeometry;
  pylonCrownRing: THREE.TorusGeometry;
  radarDish: THREE.BufferGeometry;
  pipGeo: THREE.OctahedronGeometry;
  chevronGeo: THREE.BufferGeometry;
  skyBeamInner: THREE.BufferGeometry;
  skyBeamMid: THREE.BufferGeometry;
  skyBeamOuter: THREE.BufferGeometry;
  skyCoronaRing: THREE.TorusGeometry;
  smokePuffGeo: THREE.PlaneGeometry;
  smokeFadeAttr: THREE.InstancedBufferAttribute;
  heatRingGeo: THREE.TorusGeometry;
  sparkGeo: THREE.OctahedronGeometry;
  itemTrayGeo: THREE.BufferGeometry;
  beltCargoGeos: Record<ItemId, THREE.BufferGeometry>;

  facilityAtlasMat: THREE.MeshStandardMaterial;
  facilityDarkWeatheredMat: THREE.MeshStandardMaterial;
  rearSpriteHullMats: THREE.MeshStandardMaterial[];
  animFlipbookMat: THREE.MeshStandardMaterial;
  animFlipbookIdleMat: THREE.MeshStandardMaterial;
  beltItemSpriteMat: THREE.MeshStandardMaterial;
  beltItemDepthMat: THREE.MeshDepthMaterial;
  shadowCasterInvisibleMat: THREE.MeshBasicMaterial;
  spriteShadowCasterInvisibleMat: THREE.MeshBasicMaterial;
  solidShadowDepthMat: THREE.MeshDepthMaterial;
  spriteShadowDepthMat: THREE.MeshDepthMaterial;
  sootSkirtMat: THREE.MeshBasicMaterial;
  steelTrim: THREE.MeshStandardMaterial;
  brassTrim: THREE.MeshStandardMaterial;
  beltTrackMat: THREE.MeshStandardMaterial;

  chevronIntakeMat: THREE.MeshStandardMaterial;
  chevronOutputMat: THREE.MeshStandardMaterial;
  cyanGlow: THREE.MeshStandardMaterial;
  amberGlow: THREE.MeshStandardMaterial;
  selectMat: THREE.MeshBasicMaterial;
  selectAccentMat: THREE.MeshBasicMaterial;
  itemTrayMat: THREE.MeshStandardMaterial;

  smokePuffMat: THREE.MeshBasicMaterial;
  heatRingMat: THREE.MeshBasicMaterial;
  sparkMat: THREE.MeshBasicMaterial;
}

function createSharedAssets(): SharedAssets {
  const tex = getWorldTextures();
  const sootSkirtTex = createSootSkirtTexture();
  const smokeCloudTex = createSmokeCloudTexture();

  const sootPlaneGeo = new THREE.PlaneGeometry(1, 1);
  sootPlaneGeo.rotateX(-Math.PI * 0.5);

  const octUnit = new THREE.CylinderGeometry(1, 1.04, 1, 8);
  octUnit.rotateY(Math.PI * 0.125);

  // Shrunk by ~60% so status indicator reads like a crisp 3px Factorio diode rather than a neon orb
  const lampHaloGeo = new THREE.RingGeometry(0.032, 0.056, 14);
  lampHaloGeo.rotateX(-Math.PI * 0.5);

  const heatRingGeo = new THREE.TorusGeometry(1, 0.06, 6, 20);
  heatRingGeo.rotateX(Math.PI * 0.5);

  // Camera-facing soft multi-lobe 2D smoke billboard quad + per-instance smooth alpha fade
  const smokePuffGeo = new THREE.PlaneGeometry(1.5, 1.5);
  const smokeFadeArray = new Float32Array(MAX_SMOKE_PUFFS);
  smokeFadeArray.fill(1);
  const smokeFadeAttr = new THREE.InstancedBufferAttribute(smokeFadeArray, 1);
  smokeFadeAttr.setUsage(THREE.DynamicDrawUsage);
  smokePuffGeo.setAttribute('aSmokeFade', smokeFadeAttr);

  const smokePuffMat = new THREE.MeshBasicMaterial({
    map: smokeCloudTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  smokePuffMat.customProgramCacheKey = () => 'factorio-smoke-cloud-billboard-v1';
  smokePuffMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aSmokeFade;\nvarying float vSmokeFade;'
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSmokeFade = aSmokeFade;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSmokeFade;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.a *= vSmokeFade;'
      );
  };

  const beltCargoGeos = {} as Record<ItemId, THREE.BufferGeometry>;
  for (const itemId of ALL_ITEM_IDS) {
    beltCargoGeos[itemId] = createFactorioBeltItemStackGeometry(itemId);
  }

  const facilityAtlasParams: THREE.MeshStandardMaterialParameters = {
    color: 0xe6e1d8,
    map: tex.facilityAtlasAlbedo,
    bumpMap: tex.facilityAtlasBump,
    bumpScale: 0.036,
    roughnessMap: tex.facilityAtlasRoughness,
    roughness: 0.88,
    metalness: 0.3,
    emissiveMap: tex.facilityAtlasEmissive,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.92,
  };

  const facilityAtlasMat = new THREE.MeshStandardMaterial(facilityAtlasParams);
  const facilityDarkWeatheredMat = facilityAtlasMat.clone();
  facilityDarkWeatheredMat.color.setHex(0x9a9084);
  facilityDarkWeatheredMat.roughness = 0.74;
  facilityDarkWeatheredMat.metalness = 0.46;

  // 6-Slice Laminated 3D Cast-Iron Hull Backing Materials (-0.33m -> -0.055m)
  const rearHullHexes = [0x161412, 0x1e1b18, 0x27231f, 0x312c27, 0x3c362f, 0x484038];
  const rearSpriteHullMats = rearHullHexes.map(
    (hex) =>
      new THREE.MeshStandardMaterial({
        color: hex,
        map: tex.factorioSpritesAtlas,
        alphaTest: 0.44,
        transparent: false,
        depthWrite: true,
        roughness: 0.8,
        metalness: 0.45,
        side: THREE.DoubleSide,
      })
  );

  const attachAnimDepthRelief = (
    mat: THREE.MeshStandardMaterial,
    cacheKey: string
  ): THREE.MeshStandardMaterial => {
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uSpriteDepthMap = { value: tex.factorioSpritesDepth };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nattribute vec2 uvDepth;\nattribute float aSpriteFy;\nuniform sampler2D uSpriteDepthMap;'
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float spriteDepthSample = texture2D( uSpriteDepthMap, uvDepth ).r - 0.5;
transformed.z += spriteDepthSample * 0.06 * smoothstep( 0.0, 0.16, aSpriteFy );`
        );
    };
    return mat;
  };

  const animFlipbookMat = attachAnimDepthRelief(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.factorioAnimAtlas,
      emissiveMap: tex.factorioAnimEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 1.05,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      roughness: 0.68,
      metalness: 0.22,
      side: THREE.DoubleSide,
    }),
    'factorio-anim-depth-relief-active-v2'
  );

  const animFlipbookIdleMat = attachAnimDepthRelief(
    new THREE.MeshStandardMaterial({
      color: 0xd6d2cc,
      map: tex.factorioAnimAtlas,
      emissiveMap: tex.factorioAnimEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.08,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      roughness: 0.68,
      metalness: 0.22,
      side: THREE.DoubleSide,
    }),
    'factorio-anim-depth-relief-idle-v2'
  );

  return {
    factorioSpritesAtlas: tex.factorioSpritesAtlas,
    factorioSpritesEmissive: tex.factorioSpritesEmissive,
    factorioSpritesDepth: tex.factorioSpritesDepth,
    factorioSpritesBump: tex.factorioSpritesBump,
    factorioAnimAtlas: tex.factorioAnimAtlas,
    factorioAnimEmissive: tex.factorioAnimEmissive,
    factorioIconsAtlas: tex.factorioIconsAtlas,
    beltTreadTex: tex.beltTread,
    beltTreadBumpTex: tex.beltTreadBump,
    sootSkirtTex,
    smokeCloudTex,

    unitBox: new THREE.BoxGeometry(1, 1, 1),
    cylUnit: new THREE.CylinderGeometry(1, 1, 1, 14),
    octUnit,
    coneUnit: new THREE.ConeGeometry(1, 1, 10),
    sphereUnit: new THREE.SphereGeometry(1, 12, 10),
    sootPlaneGeo,
    lampLensGeo: new THREE.SphereGeometry(0.031, 10, 8),
    lampHaloGeo,
    pylonCrownRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.22, 0.032, 8, 20),
      'brass_instrument_trim'
    ),
    radarDish: createParabolicDishGeometry(),
    pipGeo: new THREE.OctahedronGeometry(0.11, 0),
    chevronGeo: createChevronGeometry(),
    skyBeamInner: createFeatheredBeamGeometry(0.065, 0.16, 7.2),
    skyBeamMid: createFeatheredBeamGeometry(0.14, 0.3, 7.2),
    skyBeamOuter: createFeatheredBeamGeometry(0.25, 0.46, 7.2),
    skyCoronaRing: new THREE.TorusGeometry(0.54, 0.03, 8, 24),
    smokePuffGeo,
    smokeFadeAttr,
    heatRingGeo,
    sparkGeo: new THREE.OctahedronGeometry(1, 0),
    itemTrayGeo: createBeltTrayGeometry(),
    beltCargoGeos,

    facilityAtlasMat,
    facilityDarkWeatheredMat,
    rearSpriteHullMats,
    animFlipbookMat,
    animFlipbookIdleMat,

    // 5-Slice Extruded 2.5D Factorio Painted Belt Cargo Material + Alpha Shadow Caster
    beltItemSpriteMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.factorioIconsAtlas,
      vertexColors: true,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      roughness: 0.56,
      metalness: 0.24,
      side: THREE.DoubleSide,
    }),
    beltItemDepthMat: new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: tex.factorioIconsAtlas,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    }),

    // Layer 3: Invisible in main color/depth buffer, paired with customDepthMaterial (depthWrite: true)
    // so WebGLShadowMap renders crisp SE volumetric + pixel-exact sprite alpha shadows!
    shadowCasterInvisibleMat: new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    }),
    spriteShadowCasterInvisibleMat: new THREE.MeshBasicMaterial({
      map: tex.factorioSpritesAtlas,
      alphaTest: 0.42,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    }),
    solidShadowDepthMat: new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      side: THREE.DoubleSide,
    }),
    spriteShadowDepthMat: new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: tex.factorioSpritesAtlas,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    }),

    // Layer 1: Grounded dark soot/oil integration skirt
    sootSkirtMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: sootSkirtTex,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),

    steelTrim: new THREE.MeshStandardMaterial({
      color: 0x4b5563,
      roughness: 0.46,
      metalness: 0.78,
    }),
    brassTrim: new THREE.MeshStandardMaterial({
      color: 0xc89333,
      roughness: 0.38,
      metalness: 0.74,
    }),
    beltTrackMat: new THREE.MeshStandardMaterial({
      color: 0xf4efe6,
      map: tex.beltTread,
      bumpMap: tex.beltTreadBump,
      bumpScale: 0.024,
      roughness: 0.66,
      metalness: 0.32,
    }),

    chevronIntakeMat: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.65,
      roughness: 0.34,
      metalness: 0.25,
    }),
    chevronOutputMat: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x059669,
      emissiveIntensity: 0.68,
      roughness: 0.34,
      metalness: 0.25,
    }),
    cyanGlow: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.08,
      roughness: 0.26,
      metalness: 0.2,
    }),
    amberGlow: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.08,
      roughness: 0.28,
      metalness: 0.2,
    }),
    selectMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.94,
    }),
    selectAccentMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
    }),
    itemTrayMat: new THREE.MeshStandardMaterial({
      color: 0x787470,
      vertexColors: true,
      roughness: 0.64,
      metalness: 0.48,
    }),

    smokePuffMat,
    heatRingMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    sparkMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };
}

interface PortCowlSlot {
  hood: THREE.Group;
  localX: number;
  localZ: number;
  localOutDir: Dir;
  rotatesWithBuilding: boolean;
  canIntake: boolean;
  canOutput: boolean;
  coreFilterDir?: Dir;
  isPrimarySpout?: boolean;
  chevron?: THREE.Mesh;
  tread?: THREE.Mesh;
}

interface LogisticsAnimParts {
  diverterGate?: THREE.Group;
  gearL?: THREE.Object3D;
  gearR?: THREE.Object3D;
  driveRollerL?: THREE.Object3D;
  driveRollerR?: THREE.Object3D;
  starWheel?: THREE.Object3D;
  loaderTread?: THREE.Mesh;
}

interface BuildingVisual {
  id: number;
  type: BuildingType;
  root: THREE.Group;
  disposables: THREE.Material[];

  // Layer 1: Directional 3D Port Cowls Group & Neighbor-Aware Port Cowl Slots
  portGroup?: THREE.Group;
  portCowls?: PortCowlSlot[];
  spoutMats?: [
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
  ];
  stashChevron?: THREE.Mesh;
  stashSpoutMat?: THREE.MeshStandardMaterial;

  // Mechanical 3D Logistics Animated Assemblies (`splitter`, `merger`, `stash_port`)
  animParts?: LogisticsAnimParts;

  // Layer 4: 6-Slice Laminated 3D Cast-Iron Hull Stack + Surface-Locked Flipbook
  spriteSpec?: FactorioMachineSpriteSpec;
  spritePivot?: THREE.Group;
  rearHullMeshes?: THREE.Mesh[];
  spriteMesh?: THREE.Mesh;
  spriteMat?: THREE.MeshStandardMaterial;
  animSpec?: FactorioMachineAnimSpec;
  animQuadGeo?: THREE.BufferGeometry;
  animQuadMesh?: THREE.Mesh;
  animAccum: number;
  lastAnimFrameCol: number;

  // Layer 4-3D: Full-Height Sculpted True 3D PBR Architecture for Steep/Top-Down Views (eliminates card flattening!)
  solid3DGroup?: THREE.Group;
  solid3DDrillShaft?: THREE.Object3D;
  solid3DRotor?: THREE.Object3D;
  solid3DArmL?: THREE.Object3D;
  solid3DArmR?: THREE.Object3D;
  solid3DGlowMat?: THREE.MeshStandardMaterial;

  // Layer 5: Bottleneck Status Lamp, Unpowered Alert Pip & Dynamic Working Accents
  lampLensMat?: THREE.MeshStandardMaterial;
  lampHaloMat?: THREE.MeshBasicMaterial;
  pipMesh?: THREE.Mesh;
  pipMat?: THREE.MeshBasicMaterial;

  radarPivot?: THREE.Group;
  beaconMesh?: THREE.Mesh;
  beaconMat?: THREE.MeshStandardMaterial;
  pylonCrownMat?: THREE.MeshStandardMaterial;

  turretHead?: THREE.Group;
  turretBarrelL?: THREE.Group;
  turretBarrelR?: THREE.Group;
  turretYaw: number;

  skyBeamGroup?: THREE.Group;
  skyBeamInnerMat?: THREE.MeshBasicMaterial;
  skyBeamMidMat?: THREE.MeshBasicMaterial;
  skyBeamOuterMat?: THREE.MeshBasicMaterial;
  spireCoronaRing?: THREE.Mesh;

  beltShapeKey?: string;
  spinPhase: number;
  plumeTimer: number;
  sparkTimer: number;
}

interface GhostVisual {
  id: number;
  type: BuildingType;
  colorHex: string;
  root: THREE.Group;
  portGroup?: THREE.Group;
  spriteSpec?: FactorioMachineSpriteSpec;
  spritePivot?: THREE.Group;
  spriteMat?: THREE.MeshBasicMaterial;
  fillMesh: THREE.Mesh;
  fillMat?: THREE.MeshBasicMaterial;
  bandGroup: THREE.Group;
  maxHeight: number;
  disposables: THREE.Material[];
  beltShapeKey?: string;
  beltDir?: Dir;
  isSplineBelt?: boolean;
}

function getUnderlyingResource(state: WorldState, b: BuildingEntity): ResourceKind {
  for (let dz = 0; dz < b.h; dz++) {
    for (let dx = 0; dx < b.w; dx++) {
      const res = state.resources?.[tileIdx(b.x + dx, b.z + dz)];
      if (res && res !== 'none') return res;
    }
  }
  return 'ferrium';
}

export class FactoryMeshes {
  public group: THREE.Group;

  private assets: SharedAssets;
  private atlasGeoCache: Map<string, THREE.BufferGeometry>;
  private buildingsLayer: THREE.Group;
  private ghostsLayer: THREE.Group;
  private selectionGroup: THREE.Group;
  private selectionCornerArms: THREE.Mesh[];
  private selectionBars: THREE.Mesh[];

  private buildingVisuals: Map<number, BuildingVisual>;
  private ghostVisuals: Map<number, GhostVisual>;

  private beltTrayMesh: THREE.InstancedMesh;
  private beltCargoMeshes: Record<ItemId, THREE.InstancedMesh>;
  private beltCargoCounts: Record<ItemId, number>;

  private smokeMesh: THREE.InstancedMesh;
  private heatRingMesh: THREE.InstancedMesh;
  private sparkMesh: THREE.InstancedMesh;
  private smokePool: ParticleSlot[];
  private sparkPool: ParticleSlot[];
  private smokeCursor: number;
  private sparkCursor: number;
  private scratchColor: THREE.Color;

  private itemColorCache: Map<ItemId, THREE.Color>;
  private dummyObj: THREE.Object3D;
  private scratchDir: THREE.Vector3;

  public constructor() {
    this.group = new THREE.Group();
    this.group.name = 'FactoryMeshes';

    this.assets = createSharedAssets();
    this.atlasGeoCache = new Map();
    this.buildingsLayer = new THREE.Group();
    this.ghostsLayer = new THREE.Group();
    this.group.add(this.buildingsLayer);
    this.group.add(this.ghostsLayer);

    this.buildingVisuals = new Map();
    this.ghostVisuals = new Map();
    this.scratchDir = new THREE.Vector3();
    this.scratchColor = new THREE.Color();

    // Selected building tactical L-bracket highlight frame
    this.selectionGroup = new THREE.Group();
    this.selectionGroup.visible = false;
    this.selectionCornerArms = [];
    this.selectionBars = [];
    for (let i = 0; i < 8; i++) {
      const arm = new THREE.Mesh(this.assets.unitBox, this.assets.selectMat);
      this.selectionGroup.add(arm);
      this.selectionCornerArms.push(arm);
    }
    for (let i = 0; i < 4; i++) {
      const bar = new THREE.Mesh(this.assets.unitBox, this.assets.selectAccentMat);
      this.selectionGroup.add(bar);
      this.selectionBars.push(bar);
    }
    this.group.add(this.selectionGroup);

    // Instanced compact dark oiled-rubber/cast-iron carrier coaster mesh
    this.beltTrayMesh = new THREE.InstancedMesh(
      this.assets.itemTrayGeo,
      this.assets.itemTrayMat,
      MAX_BELT_TRAYS
    );
    this.beltTrayMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beltTrayMesh.castShadow = true;
    this.beltTrayMesh.receiveShadow = true;
    this.beltTrayMesh.frustumCulled = false;
    this.beltTrayMesh.count = 0;
    this.beltTrayMesh.visible = false;
    this.group.add(this.beltTrayMesh);

    // 11 Extruded 3-Slice 2.5D Factorio Painted Belt Cargo InstancedMeshes
    const cargoMeshes = {} as Record<ItemId, THREE.InstancedMesh>;
    const cargoCounts = {} as Record<ItemId, number>;
    for (const itemId of ALL_ITEM_IDS) {
      const geo = this.assets.beltCargoGeos[itemId];
      const im = new THREE.InstancedMesh(
        geo,
        this.assets.beltItemSpriteMat,
        MAX_ITEMS_PER_KIND
      );
      im.customDepthMaterial = this.assets.beltItemDepthMat;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = true;
      im.receiveShadow = true;
      im.frustumCulled = false;
      im.count = 0;
      im.visible = false;
      this.group.add(im);
      cargoMeshes[itemId] = im;
      cargoCounts[itemId] = 0;
    }
    this.beltCargoMeshes = cargoMeshes;
    this.beltCargoCounts = cargoCounts;

    // Living Factorio Camera-Facing Multi-Lobe Charcoal-Soot Smoke, Steam Billboards & Sparks
    this.smokeMesh = new THREE.InstancedMesh(
      this.assets.smokePuffGeo,
      this.assets.smokePuffMat,
      MAX_SMOKE_PUFFS
    );
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 8;
    this.smokeMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    this.group.add(this.smokeMesh);

    this.heatRingMesh = new THREE.InstancedMesh(
      this.assets.heatRingGeo,
      this.assets.heatRingMat,
      MAX_HEAT_RINGS
    );
    this.heatRingMesh.count = 0;
    this.heatRingMesh.visible = false;

    this.sparkMesh = new THREE.InstancedMesh(
      this.assets.sparkGeo,
      this.assets.sparkMat,
      MAX_SPARKS
    );
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.sparkMesh.count = 0;
    this.sparkMesh.visible = false;
    this.group.add(this.sparkMesh);

    this.smokePool = createParticlePool(MAX_SMOKE_PUFFS);
    this.sparkPool = createParticlePool(MAX_SPARKS);
    this.smokeCursor = 0;
    this.sparkCursor = 0;

    this.itemColorCache = new Map();
    for (const [key, def] of Object.entries(ITEMS)) {
      this.itemColorCache.set(key as ItemId, new THREE.Color(def.color));
    }
    this.dummyObj = new THREE.Object3D();
  }

  public update(
    state: WorldState,
    selectedBuildingId: number | null,
    elapsedSec: number,
    dt: number,
    cameraPitchRad = PIONEER_PITCH_RAD
  ): void {
    // Live UV scroll along -Z forward transport direction on all conveyor belt treads
    const scroll = -((elapsedSec * BELT_SPEED) % 1);
    this.assets.beltTreadTex.offset.y = scroll;
    this.assets.beltTreadBumpTex.offset.y = scroll;

    this.syncBuildings(state, elapsedSec, dt, cameraPitchRad);
    this.syncGhosts(state, elapsedSec, cameraPitchRad);
    this.updateSelectionRing(state, selectedBuildingId, elapsedSec);
    this.updateBeltItems(state);
    this.updateParticles(dt, cameraPitchRad);
  }

  public dispose(): void {
    for (const vis of this.buildingVisuals.values()) {
      vis.animQuadGeo?.dispose();
      for (const mat of vis.disposables) mat.dispose();
    }
    this.buildingVisuals.clear();

    for (const gVis of this.ghostVisuals.values()) {
      for (const mat of gVis.disposables) mat.dispose();
    }
    this.ghostVisuals.clear();

    for (const geo of this.atlasGeoCache.values()) {
      geo.dispose();
    }
    this.atlasGeoCache.clear();

    for (const itemId of ALL_ITEM_IDS) {
      this.assets.beltCargoGeos[itemId].dispose();
      this.beltCargoMeshes[itemId].dispose();
    }
    this.beltTrayMesh.dispose();
    this.smokeMesh.dispose();
    this.heatRingMesh.dispose();
    this.sparkMesh.dispose();

    const a = this.assets;
    a.sootSkirtTex.dispose();
    a.smokeCloudTex.dispose();
    a.unitBox.dispose();
    a.cylUnit.dispose();
    a.octUnit.dispose();
    a.coneUnit.dispose();
    a.sphereUnit.dispose();
    a.sootPlaneGeo.dispose();
    a.lampLensGeo.dispose();
    a.lampHaloGeo.dispose();
    a.pylonCrownRing.dispose();
    a.radarDish.dispose();
    a.pipGeo.dispose();
    a.chevronGeo.dispose();
    a.skyBeamInner.dispose();
    a.skyBeamMid.dispose();
    a.skyBeamOuter.dispose();
    a.skyCoronaRing.dispose();
    a.smokePuffGeo.dispose();
    a.heatRingGeo.dispose();
    a.sparkGeo.dispose();
    a.itemTrayGeo.dispose();

    a.facilityAtlasMat.dispose();
    a.facilityDarkWeatheredMat.dispose();
    for (const mat of a.rearSpriteHullMats) {
      mat.dispose();
    }
    a.animFlipbookMat.dispose();
    a.animFlipbookIdleMat.dispose();
    a.beltItemSpriteMat.dispose();
    a.beltItemDepthMat.dispose();
    a.shadowCasterInvisibleMat.dispose();
    a.spriteShadowCasterInvisibleMat.dispose();
    a.solidShadowDepthMat.dispose();
    a.spriteShadowDepthMat.dispose();
    a.sootSkirtMat.dispose();
    a.steelTrim.dispose();
    a.brassTrim.dispose();
    a.beltTrackMat.dispose();
    a.chevronIntakeMat.dispose();
    a.chevronOutputMat.dispose();
    a.cyanGlow.dispose();
    a.amberGlow.dispose();
    a.selectMat.dispose();
    a.selectAccentMat.dispose();
    a.itemTrayMat.dispose();
    a.smokePuffMat.dispose();
    a.heatRingMat.dispose();
    a.sparkMat.dispose();
  }

  // ---------------------------------------------------------------------------
  // Particle VFX: Industrial Charcoal-Soot Smoke, Steam Plumes, Embers & Sparks
  // ---------------------------------------------------------------------------

  private spawnSmoke(
    wx: number,
    wy: number,
    wz: number,
    vx: number,
    vy: number,
    vz: number,
    s0: number,
    s1: number,
    life: number,
    hex: number
  ): void {
    const p = this.smokePool[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_PUFFS;
    this.scratchColor.setHex(hex);
    p.active = true;
    p.age = 0;
    p.life = life;
    p.x = wx;
    p.y = wy;
    p.z = wz;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = -0.08;
    p.s0 = s0;
    p.s1 = s1;
    p.r = this.scratchColor.r;
    p.g = this.scratchColor.g;
    p.b = this.scratchColor.b;
    p.spin = (Math.random() - 0.5) * 0.85;
  }

  private spawnSpark(
    wx: number,
    wy: number,
    wz: number,
    vx: number,
    vy: number,
    vz: number,
    gravity: number,
    scale: number,
    life: number,
    hex: number
  ): void {
    const p = this.sparkPool[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
    this.scratchColor.setHex(hex);
    p.active = true;
    p.age = 0;
    p.life = life;
    p.x = wx;
    p.y = wy;
    p.z = wz;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.s0 = scale;
    p.s1 = scale * 0.25;
    p.r = this.scratchColor.r;
    p.g = this.scratchColor.g;
    p.b = this.scratchColor.b;
    p.spin = (Math.random() - 0.5) * 6.0;
  }

  private updateParticles(dt: number, cameraPitchRad = PIONEER_PITCH_RAD): void {
    this.heatRingMesh.count = 0;
    this.heatRingMesh.visible = false;

    const fadeArr = this.assets.smokeFadeAttr.array as Float32Array;
    let smokeCount = 0;
    for (let i = 0; i < MAX_SMOKE_PUFFS; i++) {
      const p = this.smokePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const t = p.age / p.life;
      p.vy = Math.max(0.16, p.vy + p.gravity * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const birth = THREE.MathUtils.smoothstep(t, 0.0, 0.14);
      const decay = Math.pow(1 - t, 1.35);
      const alphaEnv = birth * decay;

      const s = p.s0 + (p.s1 - p.s0) * Math.pow(t, 0.76);
      this.dummyObj.position.set(p.x, p.y, p.z);
      // Camera always looks from +Z yaw 0 at pitch `cameraPitchRad` -> orient billboard cleanly toward camera!
      this.dummyObj.rotation.set(-cameraPitchRad, 0, p.age * p.spin, 'YXZ');
      this.dummyObj.scale.set(s, s, 1);
      this.dummyObj.updateMatrix();
      this.smokeMesh.setMatrixAt(smokeCount, this.dummyObj.matrix);

      // Gentle atmospheric dispersion brightening as plume rises, while `aSmokeFade` dissolves alpha smoothly to 0
      const disperse = 1 + t * 0.14;
      this.scratchColor.setRGB(
        Math.min(1, p.r * disperse),
        Math.min(1, p.g * disperse),
        Math.min(1, p.b * disperse)
      );
      this.smokeMesh.setColorAt(smokeCount, this.scratchColor);
      fadeArr[smokeCount] = alphaEnv;
      smokeCount++;
    }
    this.dummyObj.rotation.set(0, 0, 0, 'XYZ');

    this.smokeMesh.count = smokeCount;
    this.smokeMesh.visible = smokeCount > 0;
    if (smokeCount > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
      this.assets.smokeFadeAttr.needsUpdate = true;
    }

    let sparkCount = 0;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const t = p.age / p.life;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const s = p.s0 + (p.s1 - p.s0) * t;
      const fade = Math.sin(t * Math.PI);
      this.dummyObj.position.set(p.x, p.y, p.z);
      this.dummyObj.rotation.set(p.age * p.spin, p.age * 2.4, 0);
      this.dummyObj.scale.setScalar(Math.max(0.005, s));
      this.dummyObj.updateMatrix();
      this.sparkMesh.setMatrixAt(sparkCount, this.dummyObj.matrix);

      this.scratchColor.setRGB(p.r * fade, p.g * fade, p.b * fade);
      this.sparkMesh.setColorAt(sparkCount, this.scratchColor);
      sparkCount++;
    }
    this.sparkMesh.count = sparkCount;
    this.sparkMesh.visible = sparkCount > 0;
    if (sparkCount > 0) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Building Sync & 5-Layer Factorio 2.5D Animation Loop
  // ---------------------------------------------------------------------------

  private syncBuildings(
    state: WorldState,
    elapsedSec: number,
    dt: number,
    cameraPitchRad: number
  ): void {
    for (const [id, vis] of this.buildingVisuals.entries()) {
      const b = state.buildings[id];
      if (!b || b.type !== vis.type) {
        this.buildingsLayer.remove(vis.root);
        vis.animQuadGeo?.dispose();
        for (const mat of vis.disposables) {
          mat.dispose();
        }
        this.buildingVisuals.delete(id);
      }
    }

    const enemiesList = Object.values(state.enemies);
    const turretRange2 = TURRET_RANGE * TURRET_RANGE;

    for (const b of Object.values(state.buildings)) {
      let vis = this.buildingVisuals.get(b.id);
      if (!vis) {
        vis = this.createBuildingVisual(b, state);
        this.buildingVisuals.set(b.id, vis);
        this.buildingsLayer.add(vis.root);
      } else if (b.type === 'belt') {
        const nextSpec = resolveBeltShapeSpec(state, b.x, b.z, b.dir, true);
        if (vis.beltShapeKey !== nextSpec.key) {
          this.rebuildBeltVisual(vis, nextSpec);
        }
      }

      const groundY = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
      vis.root.position.set(b.x + b.w * 0.5, groundY, b.z + b.h * 0.5);

      // CRITICAL FACTORIO ORIENTATION RULE:
      // 3D rotatable logistics (`belt`, `splitter`, `merger`, `stash_port`) rotate `vis.root` directly.
      // 2.5D isometric machines keep `vis.root.rotation.y = 0` so NW->SE sun shading never flips,
      // while directional `vis.portGroup` rotates with `b.dir`!
      if (
        b.type === 'belt' ||
        b.type === 'splitter' ||
        b.type === 'merger' ||
        b.type === 'stash_port'
      ) {
        vis.root.rotation.y = dirToRotY(b.dir);
      } else {
        vis.root.rotation.y = 0;
        if (
          vis.portGroup &&
          b.type !== 'anchor_core' &&
          b.type !== 'outpost_alpha' &&
          b.type !== 'orbital_spire'
        ) {
          vis.portGroup.rotation.y = dirToRotY(b.dir);
        }
      }

      if (vis.portCowls) {
        this.updateBuildingPortCowls(vis, b, state);
      }

      this.animateBuildingVisual(
        vis,
        b,
        state,
        enemiesList,
        turretRange2,
        elapsedSec,
        dt,
        cameraPitchRad
      );
    }
  }

  private updateBuildingPortCowls(
    vis: BuildingVisual,
    b: BuildingEntity,
    state: WorldState
  ): void {
    const cowls = vis.portCowls;
    if (!cowls) return;

    const cx = b.x + b.w * 0.5;
    const cz = b.z + b.h * 0.5;

    for (let i = 0; i < cowls.length; i++) {
      const slot = cowls[i];
      const steps = slot.rotatesWithBuilding ? b.dir : (0 as Dir);
      const worldOutDir = rotateDir(slot.localOutDir, steps);
      const rotY = dirToRotY(steps);
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);

      const wx = cx + slot.localX * cosR + slot.localZ * sinR;
      const wz = cz - slot.localX * sinR + slot.localZ * cosR;
      const nx = Math.floor(wx + DIR_DX[worldOutDir] * 0.58);
      const nz = Math.floor(wz + DIR_DZ[worldOutDir] * 0.58);

      let feedsIn = false;
      let acceptsOut = false;

      if (inBounds(nx, nz)) {
        const nIdx = tileIdx(nx, nz);
        let nType: BuildingType | undefined;
        let nDir: Dir = 0;

        const nbId = state.buildingGrid[nIdx];
        if (nbId > 0 && nbId !== b.id) {
          const nb = state.buildings[nbId];
          if (nb) {
            nType = nb.type;
            nDir = nb.dir;
          }
        } else {
          const ngId = state.ghostGrid[nIdx];
          if (ngId > 0) {
            const ng = state.ghosts[ngId];
            if (ng) {
              nType = ng.type;
              nDir = ng.dir;
            }
          }
        }

        if (
          nType === 'belt' ||
          nType === 'splitter' ||
          nType === 'merger' ||
          nType === 'belt_bridge' ||
          nType === 'stash_port'
        ) {
          const intoMachineDir = oppositeDir(worldOutDir);
          if (nType === 'belt' || nType === 'merger' || nType === 'stash_port') {
            feedsIn = nDir === intoMachineDir;
          } else if (nType === 'splitter') {
            feedsIn = intoMachineDir !== oppositeDir(nDir);
          } else if (nType === 'belt_bridge') {
            feedsIn = true;
          }

          if (nType === 'belt' || nType === 'merger') {
            acceptsOut = nDir !== intoMachineDir;
          } else if (nType === 'splitter') {
            acceptsOut = nDir === worldOutDir;
          } else if (nType === 'belt_bridge' || nType === 'stash_port') {
            acceptsOut = true;
          }
        }
      }

      const connected = (slot.canIntake && feedsIn) || (slot.canOutput && acceptsOut);
      const hasActiveFilter =
        slot.coreFilterDir !== undefined && Boolean(b.coreOutFilters?.[slot.coreFilterDir]);

      if (slot.coreFilterDir !== undefined) {
        const show = connected || Boolean(hasActiveFilter && slot.isPrimarySpout);
        slot.hood.visible = show;
        if (show) {
          const flowInward = feedsIn && !hasActiveFilter;
          if (slot.chevron) slot.chevron.rotation.y = flowInward ? Math.PI : 0;
          if (slot.tread) slot.tread.rotation.y = flowInward ? Math.PI : 0;
        }
      } else {
        slot.hood.visible = connected;
      }
    }
  }

  private sampleSpriteFeatureWorldPos(
    rootX: number,
    rootY: number,
    rootZ: number,
    spec: FactorioMachineSpriteSpec,
    hingeY: number,
    hingeZ: number,
    tiltX: number,
    fx: number,
    fy: number
  ): { wx: number; wy: number; wz: number } {
    const s = fy * spec.spriteH;
    return {
      wx: rootX + fx * spec.spriteW,
      wy: rootY + hingeY + s * Math.cos(tiltX),
      wz: rootZ + hingeZ + s * Math.sin(tiltX),
    };
  }

  private resolveEffectiveStatus(b: BuildingEntity, state: WorldState): MachineStatus {
    if (b.type === 'anchor_core') return 'working';
    if (b.type === 'outpost_alpha') {
      if (state.outpostReclaimed) return 'working';
      return b.powered ? 'idle' : 'no_power';
    }
    if (b.type === 'orbital_spire') {
      if (state.spireCompleted) return 'working';
      if (!b.powered) return 'no_power';
      return state.spireCoresDelivered > 0 ? 'working' : 'idle';
    }
    if (b.type === 'relay_pylon') {
      return b.powered ? 'working' : 'no_power';
    }
    if (b.type === 'splitter' || b.type === 'merger') {
      return b.beltItem || (b.powered && b.status === 'working') ? 'working' : 'idle';
    }
    if (b.type === 'pulse_turret') {
      if (!b.powered) return 'no_power';
      return b.cooldown > 0.01 ? 'working' : 'idle';
    }
    return b.status;
  }

  private animateBuildingVisual(
    vis: BuildingVisual,
    b: BuildingEntity,
    state: WorldState,
    enemiesList: WorldState['enemies'][number][],
    turretRange2: number,
    elapsedSec: number,
    dt: number,
    cameraPitchRad: number
  ): void {
    if (b.type === 'belt' || b.type === 'belt_bridge') return;

    const phase = b.id * 0.73;
    const rootX = vis.root.position.x;
    const rootY = vis.root.position.y;
    const rootZ = vis.root.position.z;

    // 1. Update Layer 4 Camera-Pitch-Aware Mode:
    //    - Pioneer Isometric (< 60°): Crisp 6-Slice Painted Factorio Sprite + 8-Frame Flipbook
    //    - Top-Down Architect (>= 60°): Full-Height True 3D Sculpted PBR Architecture (ZERO card flattening!)
    let tiltX = -0.82;
    let hingeZ = b.h * 0.3;
    let hingeY = 0.06;
    const animBaseZ = 0.018;
    const useTopDown3D = Boolean(vis.solid3DGroup) && cameraPitchRad >= TOP_DOWN_3D_PITCH_RAD;

    if (vis.solid3DGroup) {
      vis.solid3DGroup.visible = useTopDown3D;
    }

    if (vis.spriteSpec && vis.spritePivot && vis.spriteMesh) {
      vis.spritePivot.visible = !useTopDown3D;
      const pose = computeFactorioSpritePose(vis.spriteSpec, b.h, cameraPitchRad);
      tiltX = pose.tiltX;
      hingeZ = pose.hingeZ;
      hingeY = pose.hingeY;
      if (!useTopDown3D) {
        vis.spritePivot.position.set(0, hingeY, hingeZ);
        vis.spritePivot.rotation.x = tiltX;
        vis.spriteMesh.position.set(0, 0, 0);
        vis.spriteMesh.scale.set(1, 1, 1);
        if (vis.rearHullMeshes) {
          for (let s = 0; s < vis.rearHullMeshes.length; s++) {
            const [offZ, offY] = HULL_SLICE_OFFSETS[s];
            vis.rearHullMeshes[s].position.set(0, offY, offZ);
            vis.rearHullMeshes[s].scale.set(1, 1, 1);
          }
        }
        if (vis.animQuadMesh) {
          vis.animQuadMesh.position.set(0, 0, animBaseZ);
          vis.animQuadMesh.scale.set(1, 1, 1);
        }
      }
    }

    const effStatus = this.resolveEffectiveStatus(b, state);

    // 2. Update Layer 5 Grounded 3-Color Factorio Bottleneck Status Diode (subdued 3px diode, zero neon halo!)
    //    Emerald #22c55e = working, Amber #f59e0b = idle/blocked/starved, Pulsing Red #ef4444 = no_power
    if (vis.lampLensMat && vis.lampHaloMat) {
      if (effStatus === 'no_power') {
        const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 8.5 + phase);
        vis.lampLensMat.color.setHex(0xef4444);
        vis.lampLensMat.emissive.setHex(0xb91c1c);
        vis.lampLensMat.emissiveIntensity = 0.35 + 0.78 * pulse;
        vis.lampHaloMat.color.setHex(0xef4444);
        vis.lampHaloMat.opacity = 0.05 + 0.09 * pulse;
      } else if (effStatus === 'working') {
        const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 3.8 + phase);
        vis.lampLensMat.color.setHex(0x22c55e);
        vis.lampLensMat.emissive.setHex(0x15803d);
        vis.lampLensMat.emissiveIntensity = 0.72 + 0.12 * pulse;
        vis.lampHaloMat.color.setHex(0x22c55e);
        vis.lampHaloMat.opacity = 0.1;
      } else {
        vis.lampLensMat.color.setHex(0xf59e0b);
        vis.lampLensMat.emissive.setHex(0xb45309);
        vis.lampLensMat.emissiveIntensity = 0.68;
        vis.lampHaloMat.color.setHex(0xf59e0b);
        vis.lampHaloMat.opacity = 0.09;
      }
    }

    // Floating alert pip ONLY flashes when unpowered so working factories stay clean & uncluttered
    if (vis.pipMesh && vis.pipMat) {
      const showUnpoweredAlert =
        effStatus === 'no_power' &&
        b.type !== 'outpost_alpha' &&
        b.type !== 'orbital_spire' &&
        b.type !== 'relay_pylon';
      vis.pipMesh.visible = showUnpoweredAlert;
      if (showUnpoweredAlert) {
        const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 8.5 + phase);
        vis.pipMat.color.setHex(0xef4444);
        vis.pipMesh.position.y =
          ghostHeightForType(b.type) + 0.35 + Math.sin(elapsedSec * 4.2 + phase) * 0.05;
        vis.pipMesh.rotation.y = elapsedSec * 2.2 + phase;
        vis.pipMesh.scale.set(0.88 + pulse * 0.28, 1.08 + pulse * 0.32, 0.88 + pulse * 0.28);
      }
    }

    // 3. Default Dynamic Selective Emissive Intensity on Layer 4 Sprite & Top-Down 3D Glow Materials
    const defaultGlow =
      effStatus === 'no_power'
        ? 0.06
        : effStatus === 'working'
          ? 1.05 + 0.12 * Math.sin(elapsedSec * 4.5 + phase)
          : 0.35;
    if (vis.spriteMat) {
      vis.spriteMat.emissiveIntensity = defaultGlow;
    }
    if (vis.solid3DGlowMat) {
      vis.solid3DGlowMat.emissiveIntensity = defaultGlow * 1.15;
    }

    let turretFiring = false;

    // 4. Per-Machine Layer 5 Working Visualisations, Soot/Steam Plumes & Mechanical Motion
    switch (b.type) {
      case 'refiner': {
        if (b.status === 'working') {
          // Warm flickering blast furnace hearth glow
          const hearthIntensity =
            0.95 +
            0.32 * Math.sin(elapsedSec * 9.4 + phase) +
            0.12 * Math.cos(elapsedSec * 21.0 + phase * 1.7);
          if (vis.spriteMat) vis.spriteMat.emissiveIntensity = hearthIntensity;
          if (vis.solid3DGlowMat) vis.solid3DGlowMat.emissiveIntensity = hearthIntensity * 1.45;

          vis.plumeTimer += dt;
          if (vis.plumeTimer >= 0.18 && vis.spriteSpec) {
            vis.plumeTimer = 0;
            // Alternate between the twin smokestack mouths
            const useTallStack = Math.random() > 0.45;
            const pos = useTopDown3D
              ? {
                  wx: rootX + (useTallStack ? 0.18 : 0.5),
                  wy: rootY + (useTallStack ? 2.86 : 2.72),
                  wz: rootZ + (useTallStack ? -0.34 : -0.08),
                }
              : this.sampleSpriteFeatureWorldPos(
                  rootX,
                  rootY,
                  rootZ,
                  vis.spriteSpec,
                  hingeY,
                  hingeZ,
                  tiltX,
                  useTallStack ? 0.098 : 0.265,
                  useTallStack ? 0.98 : 0.904
                );

            const isQuartz = b.recipeId === 'quartz_crushing';
            const isBio = b.recipeId === 'bio_weaving' || b.recipeId === 'seed_extraction';
            const sootHex = isQuartz
              ? 0x353e4a
              : isBio
                ? 0x313a34
                : Math.random() > 0.5
                  ? 0x282b30
                  : 0x3b3f47;

            this.spawnSmoke(
              pos.wx + (Math.random() - 0.5) * 0.06,
              pos.wy + 0.05,
              pos.wz + (Math.random() - 0.5) * 0.06,
              0.28 + (Math.random() - 0.5) * 0.1,
              0.78 + Math.random() * 0.26,
              0.2 + (Math.random() - 0.5) * 0.1,
              0.45,
              1.45,
              1.85 + Math.random() * 0.45,
              sootHex
            );

            if (Math.random() > 0.56) {
              const emberHex = isQuartz ? 0xe2e8f0 : isBio ? 0x84cc16 : 0xff7b29;
              this.spawnSpark(
                pos.wx + (Math.random() - 0.5) * 0.07,
                pos.wy + 0.04,
                pos.wz + (Math.random() - 0.5) * 0.07,
                0.14 + (Math.random() - 0.5) * 0.28,
                1.05 + Math.random() * 0.45,
                0.1 + (Math.random() - 0.5) * 0.28,
                -0.65,
                0.028,
                0.75 + Math.random() * 0.3,
                emberHex
              );
            }
          }
        }
        break;
      }

      case 'thermal_bank': {
        if (b.status === 'working') {
          const glow =
            0.98 +
            0.3 * Math.sin(elapsedSec * 8.2 + phase) +
            0.1 * Math.sin(elapsedSec * 19.5 + phase);
          if (vis.spriteMat) vis.spriteMat.emissiveIntensity = glow;
          if (vis.solid3DGlowMat) vis.solid3DGlowMat.emissiveIntensity = glow * 1.3;
          if (vis.solid3DRotor) vis.solid3DRotor.rotation.y += dt * 7.5;

          vis.plumeTimer += dt;
          const interval = b.fuelKind === 'power_cell' ? 0.16 : 0.22;
          if (vis.plumeTimer >= interval && vis.spriteSpec) {
            vis.plumeTimer = 0;
            const fromBoiler = Math.random() > 0.38;
            const pos = useTopDown3D
              ? {
                  wx: rootX + (fromBoiler ? -0.34 : 0.22),
                  wy: rootY + (fromBoiler ? 2.58 : 2.42),
                  wz: rootZ + (fromBoiler ? -0.28 : -0.24),
                }
              : this.sampleSpriteFeatureWorldPos(
                  rootX,
                  rootY,
                  rootZ,
                  vis.spriteSpec,
                  hingeY,
                  hingeZ,
                  tiltX,
                  fromBoiler ? -0.18 : 0.22,
                  fromBoiler ? 0.92 : 0.78
                );

            this.spawnSmoke(
              pos.wx + (Math.random() - 0.5) * 0.07,
              pos.wy + 0.04,
              pos.wz + (Math.random() - 0.5) * 0.07,
              0.22 + (Math.random() - 0.5) * 0.1,
              0.74 + Math.random() * 0.24,
              0.16 + (Math.random() - 0.5) * 0.1,
              0.34,
              0.95,
              1.45 + Math.random() * 0.35,
              0xadb5bf
            );
          }
        }
        break;
      }

      case 'mining_rig': {
        if (b.status === 'working' && vis.spriteMesh) {
          if (vis.solid3DDrillShaft) {
            vis.solid3DDrillShaft.rotation.y += dt * 11.5;
            vis.solid3DDrillShaft.position.y = 1.12 + Math.sin(elapsedSec * 14.0 + phase) * 0.14;
          }
          // Subtle high-frequency mechanical drill vibration (+-0.015m) across laminated hull + anim patch
          if (!useTopDown3D) {
            const vibX = Math.sin(elapsedSec * 47.0 + phase) * 0.015;
            const vibY = Math.abs(Math.cos(elapsedSec * 61.0 + phase)) * 0.012;
            vis.spriteMesh.position.set(vibX, vibY, 0);
            if (vis.rearHullMeshes) {
              for (let s = 0; s < vis.rearHullMeshes.length; s++) {
                const [offZ, offY] = HULL_SLICE_OFFSETS[s];
                vis.rearHullMeshes[s].position.set(vibX, offY + vibY, offZ);
              }
            }
            if (vis.animQuadMesh) vis.animQuadMesh.position.set(vibX, vibY, animBaseZ);
          }

          vis.sparkTimer += dt;
          if (vis.sparkTimer >= 0.09) {
            vis.sparkTimer = 0;
            const res = getUnderlyingResource(state, b);
            const sparkHex =
              res === 'quartz' ? 0xe2e8f0 : res === 'vita_patch' ? 0xa3e635 : 0xf59e0b;
            const ang = Math.random() * Math.PI * 2;
            const spd = 0.75 + Math.random() * 0.75;
            this.spawnSpark(
              rootX + Math.cos(ang) * 0.25,
              rootY + 0.22,
              rootZ + 0.08 + Math.sin(ang) * 0.25,
              Math.cos(ang) * spd,
              1.15 + Math.random() * 0.65,
              Math.sin(ang) * spd + 0.18,
              -4.8,
              0.036,
              0.36 + Math.random() * 0.16,
              sparkHex
            );

            if (Math.random() > 0.6) {
              const dustHex = res === 'quartz' ? 0x526070 : 0x574c41;
              this.spawnSmoke(
                rootX + (Math.random() - 0.5) * 0.42,
                rootY + 0.16,
                rootZ + 0.15 + (Math.random() - 0.5) * 0.35,
                0.16 + (Math.random() - 0.5) * 0.22,
                0.28 + Math.random() * 0.15,
                0.12 + (Math.random() - 0.5) * 0.2,
                0.26,
                0.62,
                0.82 + Math.random() * 0.22,
                dustHex
              );
            }
          }
        }
        break;
      }

      case 'assembler': {
        if (b.status === 'working' && vis.spriteMesh && vis.spriteSpec) {
          const workPulse = Math.sin(elapsedSec * 12.5 + phase);
          if (vis.solid3DArmL && vis.solid3DArmR) {
            vis.solid3DArmL.rotation.y = Math.sin(elapsedSec * 7.2 + phase) * 0.38;
            vis.solid3DArmL.rotation.x = Math.cos(elapsedSec * 9.6 + phase) * 0.18;
            vis.solid3DArmR.rotation.y = -Math.sin(elapsedSec * 7.2 + phase + 1.1) * 0.38;
            vis.solid3DArmR.rotation.x = Math.cos(elapsedSec * 9.6 + phase + 1.1) * 0.18;
          }
          if (!useTopDown3D) {
            const sx = 1 - workPulse * 0.007;
            const sy = 1 + workPulse * 0.01;
            vis.spriteMesh.scale.set(sx, sy, 1);
            if (vis.rearHullMeshes) {
              for (let s = 0; s < vis.rearHullMeshes.length; s++) {
                vis.rearHullMeshes[s].scale.set(sx, sy, 1);
              }
            }
            if (vis.animQuadMesh) vis.animQuadMesh.scale.set(sx, sy, 1);
          }
          const weldFlash = 1.05 + 0.28 * Math.max(0, Math.sin(elapsedSec * 18.0 + phase));
          if (vis.spriteMat) vis.spriteMat.emissiveIntensity = weldFlash;
          if (vis.solid3DGlowMat) vis.solid3DGlowMat.emissiveIntensity = weldFlash * 1.35;

          vis.sparkTimer += dt;
          if (vis.sparkTimer >= 0.13) {
            vis.sparkTimer = 0;
            const weldPos = useTopDown3D
              ? { wx: rootX, wy: rootY + 1.12, wz: rootZ + 0.08 }
              : this.sampleSpriteFeatureWorldPos(
                  rootX,
                  rootY,
                  rootZ,
                  vis.spriteSpec,
                  hingeY,
                  hingeZ,
                  tiltX,
                  0.04,
                  0.54
                );
            this.spawnSpark(
              weldPos.wx + (Math.random() - 0.5) * 0.16,
              weldPos.wy,
              weldPos.wz + 0.12,
              (Math.random() - 0.5) * 0.9,
              0.65 + Math.random() * 0.65,
              0.35 + Math.random() * 0.45,
              -4.2,
              0.03,
              0.28 + Math.random() * 0.15,
              Math.random() > 0.3 ? 0xfde047 : 0xfb923c
            );
          }
        }
        break;
      }

      case 'planter': {
        if (b.status === 'working') {
          const bioPulse = 0.98 + 0.24 * Math.sin(elapsedSec * 3.2 + phase);
          if (vis.spriteMat) vis.spriteMat.emissiveIntensity = bioPulse;
          if (vis.solid3DGlowMat) vis.solid3DGlowMat.emissiveIntensity = bioPulse * 1.25;
          vis.sparkTimer += dt;
          if (vis.sparkTimer >= 0.36 && vis.spriteSpec) {
            vis.sparkTimer = 0;
            const domePos = useTopDown3D
              ? {
                  wx: rootX + (Math.random() - 0.5) * 0.5,
                  wy: rootY + 1.45,
                  wz: rootZ + (Math.random() - 0.5) * 0.5,
                }
              : this.sampleSpriteFeatureWorldPos(
                  rootX,
                  rootY,
                  rootZ,
                  vis.spriteSpec,
                  hingeY,
                  hingeZ,
                  tiltX,
                  (Math.random() - 0.5) * 0.32,
                  0.55 + Math.random() * 0.25
                );
            this.spawnSpark(
              domePos.wx,
              domePos.wy,
              domePos.wz + 0.1,
              (Math.random() - 0.5) * 0.1,
              0.32 + Math.random() * 0.16,
              (Math.random() - 0.5) * 0.1,
              0,
              0.024,
              1.35,
              Math.random() > 0.4 ? 0xa3e635 : 0x34d399
            );
          }
        }
        break;
      }

      case 'anchor_core': {
        // Update 4-side Depot output filter spout colors
        if (vis.spoutMats && b.coreOutFilters) {
          for (let d = 0; d < 4; d++) {
            const filter = b.coreOutFilters[d];
            const mat = vis.spoutMats[d];
            if (filter) {
              const c = this.itemColorCache.get(filter)!;
              mat.color.copy(c);
              mat.emissive.copy(c);
              mat.emissiveIntensity = 1.05;
            } else {
              mat.color.setHex(0xfbbf24);
              mat.emissive.setHex(0xb45309);
              mat.emissiveIntensity = 0.38;
            }
          }
        }

        // Rotating 3D micro-radar dish + pulsing beacon locked to command tower crown
        if (vis.radarPivot && vis.spriteSpec) {
          if (useTopDown3D) {
            vis.radarPivot.position.set(0, 3.44, 0);
          } else {
            const topPos = this.sampleSpriteFeatureWorldPos(
              0,
              0,
              0,
              vis.spriteSpec,
              hingeY,
              hingeZ,
              tiltX,
              0.01,
              0.95
            );
            vis.radarPivot.position.set(topPos.wx, topPos.wy + 0.08, topPos.wz + 0.06);
          }
          vis.radarPivot.rotation.y = elapsedSec * 1.35;
        }
        if (vis.beaconMat) {
          vis.beaconMat.emissiveIntensity = 0.85 + 0.55 * (0.5 + 0.5 * Math.sin(elapsedSec * 4.2));
        }

        // Subtle periodic warm grey-white steam vent puffs from fortress exhaust stacks
        vis.plumeTimer += dt;
        if (vis.plumeTimer >= 0.46 && vis.spriteSpec) {
          vis.plumeTimer = 0;
          const sideSign = Math.random() > 0.5 ? 1 : -1;
          const ventPos = useTopDown3D
            ? { wx: rootX + sideSign * 0.96, wy: rootY + 2.74, wz: rootZ - 0.52 }
            : this.sampleSpriteFeatureWorldPos(
                rootX,
                rootY,
                rootZ,
                vis.spriteSpec,
                hingeY,
                hingeZ,
                tiltX,
                sideSign * 0.22,
                0.72
              );
          this.spawnSmoke(
            ventPos.wx,
            ventPos.wy,
            ventPos.wz,
            0.2 + sideSign * 0.05 + (Math.random() - 0.5) * 0.08,
            0.58 + Math.random() * 0.2,
            0.15 + (Math.random() - 0.5) * 0.08,
            0.34,
            0.92,
            1.35,
            0xadb5bf
          );
        }
        break;
      }

      case 'outpost_alpha': {
        if (vis.spoutMats && b.coreOutFilters) {
          for (let d = 0; d < 4; d++) {
            const filter = b.coreOutFilters[d];
            const mat = vis.spoutMats[d];
            if (filter && state.outpostReclaimed) {
              const c = this.itemColorCache.get(filter)!;
              mat.color.copy(c);
              mat.emissive.copy(c);
              mat.emissiveIntensity = 1.02;
            } else {
              mat.color.setHex(state.outpostReclaimed ? 0x34d399 : 0x64748b);
              mat.emissive.setHex(state.outpostReclaimed ? 0x059669 : 0x334155);
              mat.emissiveIntensity = state.outpostReclaimed ? 0.42 : 0.14;
            }
          }
        }
        if (vis.beaconMesh && vis.beaconMat && vis.spriteSpec) {
          if (useTopDown3D) {
            vis.beaconMesh.position.set(0.95, 3.48, 0.12);
          } else {
            const mastTop = this.sampleSpriteFeatureWorldPos(
              0,
              0,
              0,
              vis.spriteSpec,
              hingeY,
              hingeZ,
              tiltX,
              0.33,
              0.96
            );
            vis.beaconMesh.position.set(mastTop.wx, mastTop.wy, mastTop.wz + 0.05);
          }
          const blink = 0.5 + 0.5 * Math.sin(elapsedSec * 5.0 + phase);
          vis.beaconMat.color.setHex(state.outpostReclaimed ? 0x34d399 : 0xf59e0b);
          vis.beaconMat.emissive.setHex(state.outpostReclaimed ? 0x10b981 : 0xd97706);
          vis.beaconMat.emissiveIntensity = 0.5 + 0.95 * blink;
        }
        if (state.outpostReclaimed && vis.spriteSpec) {
          vis.plumeTimer += dt;
          if (vis.plumeTimer >= 0.52) {
            vis.plumeTimer = 0;
            const ventPos = useTopDown3D
              ? { wx: rootX - 0.82, wy: rootY + 2.02, wz: rootZ - 0.45 }
              : this.sampleSpriteFeatureWorldPos(
                  rootX,
                  rootY,
                  rootZ,
                  vis.spriteSpec,
                  hingeY,
                  hingeZ,
                  tiltX,
                  -0.25,
                  0.76
                );
            this.spawnSmoke(
              ventPos.wx,
              ventPos.wy,
              ventPos.wz,
              0.2,
              0.6,
              0.15,
              0.34,
              0.9,
              1.35,
              0xadb5bf
            );
          }
        }
        break;
      }

      case 'orbital_spire': {
        const beamActive =
          state.spireCompleted ||
          (b.powered && (state.spireCoresDelivered > 0 || state.wave.active));
        if (vis.skyBeamGroup) {
          vis.skyBeamGroup.visible = beamActive;
          if (beamActive) {
            const pulse = 0.85 + 0.15 * Math.sin(elapsedSec * 4.8);
            const boost = state.spireCompleted ? 1.0 : 0.55;
            if (vis.skyBeamInnerMat) vis.skyBeamInnerMat.opacity = 0.72 * pulse * boost;
            if (vis.skyBeamMidMat) vis.skyBeamMidMat.opacity = 0.36 * pulse * boost;
            if (vis.skyBeamOuterMat) vis.skyBeamOuterMat.opacity = 0.16 * pulse * boost;
            if (vis.spireCoronaRing) {
              vis.spireCoronaRing.rotation.z = elapsedSec * 1.4;
              vis.spireCoronaRing.scale.setScalar(0.95 + 0.08 * Math.sin(elapsedSec * 3.5));
            }
          }
        }
        break;
      }

      case 'relay_pylon': {
        if (vis.pylonCrownMat) {
          if (b.powered) {
            vis.pylonCrownMat.color.setHex(0xd97706);
            vis.pylonCrownMat.emissive.setHex(0xb45309);
            vis.pylonCrownMat.emissiveIntensity =
              0.52 + 0.12 * Math.sin(elapsedSec * 3.6 + phase);
          } else {
            vis.pylonCrownMat.color.setHex(0x57534e);
            vis.pylonCrownMat.emissive.setHex(0x292524);
            vis.pylonCrownMat.emissiveIntensity = 0.14;
          }
        }
        break;
      }

      case 'pulse_turret': {
        if (vis.turretHead && vis.spriteSpec) {
          if (useTopDown3D) {
            vis.turretHead.position.set(0, 0.88, 0);
            vis.turretHead.scale.setScalar(1.38);
          } else {
            const mountPos = this.sampleSpriteFeatureWorldPos(
              0,
              0,
              0,
              vis.spriteSpec,
              hingeY,
              hingeZ,
              tiltX,
              0,
              0.74
            );
            vis.turretHead.position.set(mountPos.wx, mountPos.wy + 0.08, mountPos.wz + 0.08);
            vis.turretHead.scale.setScalar(1.0);
          }

          let desiredWorldYaw = Math.sin(elapsedSec * 1.25 + phase) * 0.65;
          let hasTarget = false;
          if (b.powered) {
            const cx = b.x + 0.5;
            const cz = b.z + 0.5;
            let bestD2 = turretRange2;
            let targetEnemy: WorldState['enemies'][number] | null = null;
            for (const e of enemiesList) {
              const d2 = (e.x - cx) ** 2 + (e.z - cz) ** 2;
              if (d2 < bestD2) {
                bestD2 = d2;
                targetEnemy = e;
              }
            }
            if (targetEnemy) {
              hasTarget = true;
              desiredWorldYaw = Math.atan2(-(targetEnemy.x - cx), -(targetEnemy.z - cz));
            }
          } else {
            desiredWorldYaw = 0;
          }

          const blend = 1 - Math.exp(-10 * dt);
          vis.turretYaw += normalizeAngleDiff(desiredWorldYaw, vis.turretYaw) * blend;
          vis.turretHead.rotation.y = vis.turretYaw;

          const firing =
            b.powered && (hasTarget || (b.cooldown > 0.01 && b.cooldown < 0.6));
          turretFiring = firing;
          if (vis.turretBarrelL && vis.turretBarrelR) {
            if (firing) {
              const kickL = Math.max(0, Math.sin(elapsedSec * 20 + phase)) * 0.065;
              const kickR =
                Math.max(0, Math.sin(elapsedSec * 20 + phase + Math.PI)) * 0.065;
              vis.turretBarrelL.position.z = kickL;
              vis.turretBarrelR.position.z = kickR;

              vis.sparkTimer += dt;
              if (vis.sparkTimer >= 0.11) {
                vis.sparkTimer = 0;
                const fwdX = -Math.sin(vis.turretYaw);
                const fwdZ = -Math.cos(vis.turretYaw);
                this.spawnSpark(
                  rootX + vis.turretHead.position.x + fwdX * 0.42,
                  rootY + vis.turretHead.position.y,
                  rootZ + vis.turretHead.position.z + fwdZ * 0.42,
                  fwdX * 2.2 + (Math.random() - 0.5) * 0.4,
                  0.35 + Math.random() * 0.35,
                  fwdZ * 2.2 + (Math.random() - 0.5) * 0.4,
                  -2.5,
                  0.035,
                  0.16,
                  0xfbbf24
                );
              }
            } else {
              vis.turretBarrelL.position.z = 0;
              vis.turretBarrelR.position.z = 0;
            }
          }
        }
        break;
      }

      case 'splitter': {
        const anim = vis.animParts;
        if (anim) {
          if (effStatus === 'working') {
            const shuttle = Math.sin(elapsedSec * 6.8 + phase);
            if (anim.diverterGate) {
              anim.diverterGate.position.x = shuttle * 0.145;
              anim.diverterGate.rotation.y = shuttle * 0.42;
            }
            if (anim.gearL) anim.gearL.rotation.y += dt * 4.8;
            if (anim.gearR) anim.gearR.rotation.y -= dt * 4.8;
          } else if (anim.diverterGate) {
            const settle = Math.exp(-8 * dt);
            anim.diverterGate.position.x *= settle;
            anim.diverterGate.rotation.y *= settle;
          }
        }
        break;
      }

      case 'merger': {
        const anim = vis.animParts;
        if (anim && effStatus === 'working') {
          if (anim.driveRollerL) anim.driveRollerL.rotation.y += dt * 5.6;
          if (anim.driveRollerR) anim.driveRollerR.rotation.y -= dt * 5.6;
          if (anim.starWheel) anim.starWheel.rotation.y += dt * 6.2;
        }
        break;
      }

      case 'stash_port': {
        const isSource = Boolean(b.filterItem);
        if (vis.stashChevron) {
          vis.stashChevron.rotation.y = isSource ? 0 : Math.PI;
        }
        if (vis.animParts?.loaderTread) {
          vis.animParts.loaderTread.rotation.y = isSource ? 0 : Math.PI;
        }
        if (vis.stashSpoutMat) {
          if (!b.powered) {
            vis.stashSpoutMat.color.setHex(0x475569);
            vis.stashSpoutMat.emissive.setHex(0x1e293b);
            vis.stashSpoutMat.emissiveIntensity = 0.15;
          } else if (b.filterItem) {
            const c = this.itemColorCache.get(b.filterItem)!;
            vis.stashSpoutMat.color.copy(c);
            vis.stashSpoutMat.emissive.copy(c);
            vis.stashSpoutMat.emissiveIntensity = 0.95;
          } else {
            vis.stashSpoutMat.color.setHex(0xf59e0b);
            vis.stashSpoutMat.emissive.setHex(0xb45309);
            vis.stashSpoutMat.emissiveIntensity = 0.78;
          }
        }
        break;
      }

      default:
        break;
    }

    // 5. Stepped 8-Frame Factorio Mechanical Animation Flipbook Update (`10 FPS`, visible ONLY when working!)
    if (vis.animSpec && vis.animQuadGeo && vis.animQuadMesh) {
      let isWorking = false;
      let animFps = 10.0;
      if (b.type === 'anchor_core') {
        isWorking = true;
      } else if (b.type === 'outpost_alpha') {
        isWorking = Boolean(state.outpostReclaimed);
      } else if (b.type === 'pulse_turret') {
        isWorking = Boolean(b.powered && (turretFiring || effStatus === 'working'));
        animFps = 14.0;
      } else {
        isWorking = Boolean(b.powered && effStatus === 'working');
      }

      vis.animQuadMesh.visible = isWorking;
      if (isWorking) {
        vis.animAccum += dt * animFps;
        const frameCol = Math.floor(vis.animAccum) % 8;
        if (frameCol !== vis.lastAnimFrameCol) {
          updateFactorioAnimQuadUvs(vis.animQuadGeo, frameCol, vis.animSpec.row);
          vis.lastAnimFrameCol = frameCol;
        }
        if (vis.animQuadMesh.material !== this.assets.animFlipbookMat) {
          vis.animQuadMesh.material = this.assets.animFlipbookMat;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 5-Layer Factorio 2.5D Isometric Machine Construction + True 3D Assemblies
  // ---------------------------------------------------------------------------

  private createBuildingVisual(b: BuildingEntity, state: WorldState): BuildingVisual {
    const root = new THREE.Group();
    const disposables: THREE.Material[] = [];

    const vis: BuildingVisual = {
      id: b.id,
      type: b.type,
      root,
      disposables,
      animAccum: b.id * 0.37,
      lastAnimFrameCol: -1,
      turretYaw: 0,
      spinPhase: (b.id % 17) * 0.4,
      plumeTimer: (b.id % 7) * 0.04,
      sparkTimer: (b.id % 5) * 0.03,
    };

    if (b.type === 'belt') {
      this.buildBelt(vis, resolveBeltShapeSpec(state, b.x, b.z, b.dir, true));
      return vis;
    }

    if (b.type === 'belt_bridge') {
      this.buildBeltBridge(vis);
      return vis;
    }

    if (b.type === 'splitter') {
      this.buildSplitter3D(vis);
      return vis;
    }

    if (b.type === 'merger') {
      this.buildMerger3D(vis);
      return vis;
    }

    if (b.type === 'stash_port') {
      this.buildStashPort3D(vis);
      return vis;
    }

    if (b.type === 'relay_pylon') {
      this.buildRelayPylon3D(vis, b);
      return vis;
    }

    // Layer 1: Grounded Soot Skirt + Tightened Chamfered Foundation Pad + 3D Perimeter Hardware + Port Cowls
    this.buildLayer1FoundationAndPorts(vis, b);

    // Layer 3: Custom Per-Machine 3D Shadow-Caster Silhouette Proxy (casts crisp SE 3D shadows!)
    this.buildLayer3ShadowSilhouetteProxy(vis, b.type);

    // Layer 4: 5-Slice Laminated 3D Cast-Iron Hull Stack + Surface-Locked Mechanical Flipbook
    const spriteSpec = FACTORIO_MACHINE_SPRITE_SPECS[b.type];
    if (spriteSpec) {
      vis.spriteSpec = spriteSpec;
      const quadGeo = this.getCachedSpriteQuadGeo(spriteSpec, true);

      const spritePivot = new THREE.Group();
      const initPose = computeFactorioSpritePose(spriteSpec, b.h, PIONEER_PITCH_RAD);
      spritePivot.position.set(0, initPose.hingeY, initPose.hingeZ);
      spritePivot.rotation.x = initPose.tiltX;

      // Sub-Layer 4A: 4 closely-spaced laminated cast-iron backing plates (-20cm .. -5cm)
      const rearHullMeshes: THREE.Mesh[] = [];
      for (let s = 0; s < HULL_SLICE_OFFSETS.length; s++) {
        const [offZ, offY] = HULL_SLICE_OFFSETS[s];
        const hullMesh = new THREE.Mesh(quadGeo, this.assets.rearSpriteHullMats[s]);
        hullMesh.position.set(0, offY, offZ);
        hullMesh.castShadow = false;
        hullMesh.receiveShadow = false;
        spritePivot.add(hullMesh);
        rearHullMeshes.push(hullMesh);
      }
      vis.rearHullMeshes = rearHullMeshes;

      // Sub-Layer 4B: Main relief-displaced hull (`z = 0`) with rivet bump map + gentle 0.06 vertex depth relief
      const spriteMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xffffff),
        map: this.assets.factorioSpritesAtlas,
        emissiveMap: this.assets.factorioSpritesEmissive,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.85,
        bumpMap: this.assets.factorioSpritesBump,
        bumpScale: 0.048,
        alphaTest: 0.42,
        transparent: false,
        depthWrite: true,
        side: THREE.DoubleSide,
        roughness: 0.68,
        metalness: 0.22,
      });
      const depthTex = this.assets.factorioSpritesDepth;
      const spriteHVal = spriteSpec.spriteH;
      spriteMat.customProgramCacheKey = () => 'factorio-sprite-depth-relief-v2';
      spriteMat.onBeforeCompile = (shader) => {
        shader.uniforms.uSpriteDepthMap = { value: depthTex };
        shader.uniforms.uSpriteH = { value: spriteHVal };
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            '#include <common>\nuniform sampler2D uSpriteDepthMap;\nuniform float uSpriteH;'
          )
          .replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
float uvLocalY = clamp( position.y / max( 0.01, uSpriteH ), 0.0, 1.0 );
float spriteDepthSample = texture2D( uSpriteDepthMap, vMapUv ).r - 0.5;
transformed.z += spriteDepthSample * 0.06 * smoothstep( 0.0, 0.16, uvLocalY );`
          );
      };
      disposables.push(spriteMat);
      vis.spriteMat = spriteMat;

      const spriteMesh = new THREE.Mesh(quadGeo, spriteMat);
      // CRITICAL: prevents the 3D shadow proxy inside the same footprint from self-shadowing the sprite!
      spriteMesh.castShadow = false;
      spriteMesh.receiveShadow = false;
      spritePivot.add(spriteMesh);
      vis.spriteMesh = spriteMesh;

      // Sub-Layer 4C: Sub-pixel exact surface-locked 8-frame mechanical animation patch (visible ONLY when working)
      const animSpec = FACTORIO_MACHINE_ANIM_SPECS[b.type];
      if (animSpec) {
        const initCol = Math.floor(vis.animAccum) % 8;
        const animQuadGeo = createFactorioAnimQuadGeometry(spriteSpec, animSpec, initCol);
        const animQuadMesh = new THREE.Mesh(animQuadGeo, this.assets.animFlipbookMat);
        animQuadMesh.position.set(0, 0, 0.018);
        animQuadMesh.castShadow = false;
        animQuadMesh.receiveShadow = false;
        animQuadMesh.visible = false;
        spritePivot.add(animQuadMesh);
        vis.animSpec = animSpec;
        vis.animQuadGeo = animQuadGeo;
        vis.animQuadMesh = animQuadMesh;
        vis.lastAnimFrameCol = initCol;
      }

      root.add(spritePivot);
      vis.spritePivot = spritePivot;

      // Layer 4-3D: Full-Height Sculpted True 3D PBR Building Volume for Steep/Top-Down Views
      this.buildTrue3DTopDownArchitecture(vis, b);
    }

    // Layer 5: Bottleneck Status Lamp + Unpowered Alert Pip + Per-Machine Active 3D Accents
    this.buildLayer5WorkingVisualisations(vis, b);

    return vis;
  }

  private getCachedRelayPylonGeo(): THREE.BufferGeometry {
    const key = 'relay-pylon-true-3d-lattice-v3';
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createRelayPylon3DGeometry();
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  private getCachedLogisticsPreviewGeo(
    type: 'splitter' | 'merger' | 'stash_port' | 'belt_bridge'
  ): THREE.BufferGeometry {
    const key = `logistics-3d-preview-v2:${type}`;
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createLogistics3DPreviewGeometry(type);
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  private getCachedChamferedPadGeo(
    sx: number,
    sy: number,
    sz: number,
    chamfer: number,
    topCell: FacilityAtlasCellId,
    sideCell: FacilityAtlasCellId
  ): THREE.BufferGeometry {
    const key = `chamfer-pad:${sx.toFixed(3)}:${sy.toFixed(3)}:${sz.toFixed(3)}:${chamfer.toFixed(3)}:${topCell}:${sideCell}`;
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createChamferedPadGeometry(sx, sy, sz, chamfer, topCell, sideCell);
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  /**
   * Builds `relay_pylon` as a true 3D tapered riveted-steel Factorio lattice tower centered at `(0,0,0)`
   * with real open-air X-braces casting sharp 3D shadows and exact cable terminal at `(0, 3.50, 0)`.
   */
  private buildRelayPylon3D(vis: BuildingVisual, b: BuildingEntity): void {
    const g = vis.root;

    const skirt = new THREE.Mesh(this.assets.sootPlaneGeo, this.assets.sootSkirtMat);
    skirt.scale.set(1.22, 1, 1.22);
    skirt.position.y = 0.007;
    skirt.renderOrder = 1;
    g.add(skirt);

    const towerGeo = this.getCachedRelayPylonGeo();
    const towerMesh = new THREE.Mesh(towerGeo, this.assets.facilityDarkWeatheredMat);
    towerMesh.castShadow = true;
    towerMesh.receiveShadow = true;
    g.add(towerMesh);

    // Compact warm-amber/copper insulator terminal cap right at (0, 3.50, 0) — zero cyan-white blob!
    const crownMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      emissive: 0xb45309,
      emissiveIntensity: 0.55,
      roughness: 0.34,
      metalness: 0.55,
    });
    vis.disposables.push(crownMat);
    vis.pylonCrownMat = crownMat;

    const terminalCap = new THREE.Mesh(this.assets.lampLensGeo, crownMat);
    terminalCap.scale.set(1.38, 0.88, 1.38);
    terminalCap.position.set(0, 3.515, 0);
    g.add(terminalCap);

    // Tiny status diode tucked flush on front-right anchor shoe
    const lampLensMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x15803d,
      emissiveIntensity: 0.72,
      roughness: 0.25,
      metalness: 0.2,
    });
    const lampHaloMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    vis.disposables.push(lampLensMat, lampHaloMat);
    vis.lampLensMat = lampLensMat;
    vis.lampHaloMat = lampHaloMat;

    const diodeMesh = new THREE.Mesh(this.assets.lampLensGeo, lampLensMat);
    diodeMesh.scale.set(0.75, 0.65, 0.75);
    diodeMesh.position.set(0.275, 0.128, 0.275);
    g.add(diodeMesh);

    const haloMesh = new THREE.Mesh(this.assets.lampHaloGeo, lampHaloMat);
    haloMesh.scale.setScalar(0.75);
    haloMesh.position.set(0.275, 0.122, 0.275);
    g.add(haloMesh);

    void b;
  }

  private getCachedSpriteQuadGeo(
    spec: FactorioMachineSpriteSpec,
    withRelief = true
  ): THREE.BufferGeometry {
    const key = `factorio-sprite-32:${spec.spriteId}:${withRelief ? 'relief' : 'flat'}`;
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createFactorioSpriteQuadGeometry(spec, withRelief);
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  private getCachedBeltGeometries(spec: BeltShapeSpec): {
    treadGeo: THREE.BufferGeometry;
    frameGeo: THREE.BufferGeometry;
  } {
    const treadKey = `belt-tread:${spec.key}`;
    const frameKey = `belt-frame:${spec.key}`;
    let treadGeo = this.atlasGeoCache.get(treadKey);
    let frameGeo = this.atlasGeoCache.get(frameKey);
    if (!treadGeo || !frameGeo) {
      const built = createBeltSplineGeometries(spec);
      treadGeo = built.treadGeo;
      frameGeo = built.frameGeo;
      this.atlasGeoCache.set(treadKey, treadGeo);
      this.atlasGeoCache.set(frameKey, frameGeo);
    }
    return { treadGeo, frameGeo };
  }

  private getCachedAtlasBoxGeo(
    sx: number,
    sy: number,
    sz: number,
    faces: FacilityAtlasCellId | BoxFaceCells,
    rotateTopQuarterTurns = 0
  ): THREE.BufferGeometry {
    const key = `b:${sx.toFixed(3)}:${sy.toFixed(3)}:${sz.toFixed(3)}:${serializeBoxFaces(faces)}:${rotateTopQuarterTurns}`;
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createUvBoxGeometry(sx, sy, sz, faces, rotateTopQuarterTurns);
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  private getCachedAtlasCylGeo(
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    sideCell: FacilityAtlasCellId,
    capCell: FacilityAtlasCellId
  ): THREE.BufferGeometry {
    const key = `c:${rTop.toFixed(3)}:${rBot.toFixed(3)}:${h.toFixed(3)}:${segs}:${sideCell}:${capCell}`;
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createUvCylinderGeometry(rTop, rBot, h, segs, sideCell, capCell, false, 2);
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  private addAtlasBox(
    parent: THREE.Object3D,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    faces: FacilityAtlasCellId | BoxFaceCells,
    castShadow = true,
    rotateTopQuarterTurns = 0,
    mat: THREE.Material = this.assets.facilityAtlasMat
  ): THREE.Mesh {
    const geo = this.getCachedAtlasBoxGeo(sx, sy, sz, faces, rotateTopQuarterTurns);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private addAtlasStrut(
    parent: THREE.Object3D,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    thickX: number,
    thickZ: number,
    faces: FacilityAtlasCellId | BoxFaceCells,
    castShadow = true,
    mat: THREE.Material = this.assets.facilityAtlasMat
  ): THREE.Mesh | null {
    this.scratchDir.set(bx - ax, by - ay, bz - az);
    const len = this.scratchDir.length();
    if (len < 0.01) return null;
    this.scratchDir.divideScalar(len);
    const geo = this.getCachedAtlasBoxGeo(thickX, len, thickZ, faces);
    const m = new THREE.Mesh(geo, mat);
    m.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    m.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private addBox(
    parent: THREE.Object3D,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.assets.unitBox, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = receiveShadow;
    parent.add(m);
    return m;
  }

  private addChevron(
    parent: THREE.Object3D,
    px: number,
    py: number,
    pz: number,
    rotY: number,
    scaleXZ: number,
    mat: THREE.Material
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.assets.chevronGeo, mat);
    m.position.set(px, py, pz);
    m.rotation.y = rotY;
    m.scale.set(scaleXZ, 1, scaleXZ);
    parent.add(m);
    return m;
  }

  // ---------------------------------------------------------------------------
  // Layer 1: Grounded Foundation Pad, 3D Roof Chassis Core, Soot Skirt & Port Cowls
  // ---------------------------------------------------------------------------

  private buildLayer1FoundationAndPorts(vis: BuildingVisual, b: BuildingEntity): void {
    const g = vis.root;
    const w = b.w;
    const h = b.h;
    const padZ = w >= 4 ? -0.05 : w === 3 ? -0.05 : w === 2 ? -0.04 : -0.02;

    // 1A. Soft circular/elliptical soot/grime integration skirt (`y = 0.008m`)
    const skirt = new THREE.Mesh(this.assets.sootPlaneGeo, this.assets.sootSkirtMat);
    const skirtPad = w >= 3 ? 0.56 : w === 2 ? 0.46 : 0.34;
    skirt.scale.set(w + skirtPad, 1, h + skirtPad);
    skirt.position.set(0, 0.008, padZ * 0.5);
    skirt.renderOrder = 1;
    g.add(skirt);

    // 1B. 8-sided chamfered dark oiled gunmetal-slate foundation pad (`w - 0.12` on 4x4 = 3.88m)
    //     so calibrated `3.96m` octagonal Command Hub sits 100% grounded on its plinth!
    const outerMargin = w >= 4 ? 0.12 : w === 3 ? 0.16 : w === 2 ? 0.24 : 0.24;
    const outerW = Math.max(0.68, w - outerMargin);
    const outerH = Math.max(0.68, h - outerMargin);
    const chamferOuter = w >= 4 ? 0.54 : w === 3 ? 0.38 : w === 2 ? 0.24 : 0.16;
    const outerPadGeo = this.getCachedChamferedPadGeo(
      outerW,
      0.038,
      outerH,
      chamferOuter,
      'highvolt_carbon',
      'highvolt_carbon'
    );
    const outerPadMesh = new THREE.Mesh(outerPadGeo, this.assets.facilityDarkWeatheredMat);
    outerPadMesh.position.set(0, 0.022, padZ);
    outerPadMesh.castShadow = true;
    outerPadMesh.receiveShadow = true;
    g.add(outerPadMesh);

    const innerMargin = w >= 4 ? 0.28 : w === 3 ? 0.32 : 0.38;
    const deckW = Math.max(0.56, w - innerMargin);
    const deckH = Math.max(0.56, h - innerMargin);
    const innerPadGeo = this.getCachedChamferedPadGeo(
      deckW,
      0.032,
      deckH,
      chamferOuter * 0.82,
      'slate_armor',
      'highvolt_carbon'
    );
    const innerPadMesh = new THREE.Mesh(innerPadGeo, this.assets.facilityDarkWeatheredMat);
    innerPadMesh.position.set(0, 0.056, padZ);
    innerPadMesh.castShadow = true;
    innerPadMesh.receiveShadow = true;
    g.add(innerPadMesh);

    // 1B-2. Grounded 3D PBR exterior framing, corner stanchions, collars & rear chassis hardware
    this.buildGrounded3DRoofCore(g, b.type);

    // 1C. Neighbor-Aware Directional 3D Steel Conveyor Port Cowls inside `vis.portGroup`
    const portGroup = new THREE.Group();
    portGroup.rotation.y = dirToRotY(b.dir);
    g.add(portGroup);
    vis.portGroup = portGroup;
    const portCowls: PortCowlSlot[] = [];
    vis.portCowls = portCowls;

    const registerPortCowl = (
      localX: number,
      localZ: number,
      localOutDir: Dir,
      rotatesWithBuilding: boolean,
      flowInward: boolean,
      canIntake: boolean,
      canOutput: boolean,
      chevronMat?: THREE.Material,
      coreFilterDir?: Dir,
      isPrimarySpout = false
    ): void => {
      const built = this.addFactorioPortCowl(
        portGroup,
        localX,
        localZ,
        dirToRotY(localOutDir),
        flowInward,
        chevronMat
      );
      built.hood.visible = false;
      portCowls.push({
        hood: built.hood,
        localX,
        localZ,
        localOutDir,
        rotatesWithBuilding,
        canIntake,
        canOutput,
        coreFilterDir,
        isPrimarySpout,
        chevron: built.chevron,
        tread: built.tread,
      });
    };

    switch (b.type) {
      case 'mining_rig': {
        // Front 2-tile ore output cowls (`z = -0.91` at `x = -0.5, +0.5`) — shown ONLY when belt connects!
        registerPortCowl(-0.5, -0.91, 0, true, false, false, true, this.assets.chevronOutputMat);
        registerPortCowl(0.5, -0.91, 0, true, false, false, true, this.assets.chevronOutputMat);
        break;
      }

      case 'refiner':
      case 'assembler':
      case 'planter': {
        // Front output cowls + Rear/Left/Right intake cowls — shown ONLY on connected edges!
        for (const ox of [-0.5, 0.5]) {
          registerPortCowl(ox, -0.91, 0, true, false, false, true, this.assets.chevronOutputMat);
          registerPortCowl(ox, 0.91, 2, true, true, true, false, this.assets.chevronIntakeMat);
        }
        for (const oz of [-0.5, 0.5]) {
          registerPortCowl(-0.91, oz, 3, true, true, true, false, this.assets.chevronIntakeMat);
          registerPortCowl(0.91, oz, 1, true, true, true, false, this.assets.chevronIntakeMat);
        }
        break;
      }

      case 'thermal_bank': {
        // Fuel intake cowls ONLY on Rear/Left/Right when fed by a belt (zero unused front pass-through cowls!)
        for (const ox of [-0.5, 0.5]) {
          registerPortCowl(ox, 0.91, 2, true, true, true, false, this.assets.chevronIntakeMat);
        }
        for (const oz of [-0.5, 0.5]) {
          registerPortCowl(-0.91, oz, 3, true, true, true, false, this.assets.chevronIntakeMat);
          registerPortCowl(0.91, oz, 1, true, true, true, false, this.assets.chevronIntakeMat);
        }
        break;
      }

      case 'anchor_core': {
        // 4-side Depot intake/output port bays (`w = 4`) — visible ONLY when belt connects or coreOutFilters[d] is set!
        const mats: THREE.MeshStandardMaterial[] = [];
        const edgeDist = 1.88;
        for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
          const m = new THREE.MeshStandardMaterial({
            color: 0xfbbf24,
            emissive: 0xb45309,
            emissiveIntensity: 0.38,
            roughness: 0.3,
            metalness: 0.25,
          });
          vis.disposables.push(m);
          mats.push(m);

          for (const off of [-1.5, -0.5, 0.5, 1.5]) {
            const isPrimary = off === -0.5 || off === 0.5;
            const lx = d === 0 || d === 2 ? off : DIR_DX[d] * edgeDist;
            const lz = d === 0 || d === 2 ? DIR_DZ[d] * edgeDist : off;
            registerPortCowl(lx, lz, d, false, false, true, true, m, d, isPrimary);
          }
        }
        vis.spoutMats = mats as [
          THREE.MeshStandardMaterial,
          THREE.MeshStandardMaterial,
          THREE.MeshStandardMaterial,
          THREE.MeshStandardMaterial,
        ];
        portGroup.rotation.y = 0;
        break;
      }

      case 'outpost_alpha': {
        // 4-side Supply Outpost port bays (`w = 3`) — visible ONLY when belt connects or coreOutFilters[d] is set!
        const mats: THREE.MeshStandardMaterial[] = [];
        const edgeDist = 1.38;
        for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
          const m = new THREE.MeshStandardMaterial({
            color: 0x64748b,
            emissive: 0x334155,
            emissiveIntensity: 0.18,
            roughness: 0.3,
            metalness: 0.25,
          });
          vis.disposables.push(m);
          mats.push(m);

          for (const off of [-1, 0, 1]) {
            const lx = d === 0 || d === 2 ? off : DIR_DX[d] * edgeDist;
            const lz = d === 0 || d === 2 ? DIR_DZ[d] * edgeDist : off;
            registerPortCowl(lx, lz, d, false, false, true, true, m, d, off === 0);
          }
        }
        vis.spoutMats = mats as [
          THREE.MeshStandardMaterial,
          THREE.MeshStandardMaterial,
          THREE.MeshStandardMaterial,
          THREE.MeshStandardMaterial,
        ];
        portGroup.rotation.y = 0;
        break;
      }

      case 'orbital_spire': {
        // 4-side Rocket Control Core intake port bays (`w = 4`) — visible ONLY on connected belt tiles!
        const edgeDist = 1.88;
        for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
          for (const off of [-1.5, -0.5, 0.5, 1.5]) {
            const lx = d === 0 || d === 2 ? off : DIR_DX[d] * edgeDist;
            const lz = d === 0 || d === 2 ? DIR_DZ[d] * edgeDist : off;
            registerPortCowl(
              lx,
              lz,
              d,
              false,
              true,
              true,
              false,
              this.assets.chevronIntakeMat
            );
          }
        }
        portGroup.rotation.y = 0;
        break;
      }

      default:
        break;
    }
  }

  /**
   * Builds proud, grounded 3D PBR exterior framing, bolted dark-iron corner anchor shoes,
   * diagonal gusset brackets, side pipe flanges, tuyere manifolds, CNC stanchions, boiler saddles,
   * planter collars & fortress buttresses (`facilityDarkWeatheredMat`, `castShadow = true, receiveShadow = true`)
   * right around the visible plinth perimeter without blocking the front sprite artwork!
   */
  private buildGrounded3DRoofCore(parent: THREE.Object3D, type: BuildingType): void {
    const darkMat = this.assets.facilityDarkWeatheredMat;

    const addDarkBox = (
      sx: number,
      sy: number,
      sz: number,
      px: number,
      py: number,
      pz: number,
      faces: FacilityAtlasCellId | BoxFaceCells,
      castShadow = true
    ): THREE.Mesh =>
      this.addAtlasBox(parent, sx, sy, sz, px, py, pz, faces, castShadow, 0, darkMat);

    const addDarkStrut = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      thickX: number,
      thickZ: number,
      faces: FacilityAtlasCellId | BoxFaceCells,
      castShadow = true
    ): THREE.Mesh | null =>
      this.addAtlasStrut(parent, ax, ay, az, bx, by, bz, thickX, thickZ, faces, castShadow, darkMat);

    const addRoofCyl = (
      rTop: number,
      rBot: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      sideCell: FacilityAtlasCellId,
      capCell: FacilityAtlasCellId,
      castShadow = false,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ): THREE.Mesh => {
      const geo = this.getCachedAtlasCylGeo(rTop, rBot, h, segs, sideCell, capCell);
      const m = new THREE.Mesh(geo, darkMat);
      m.position.set(px, py, pz);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, rotY, rotZ);
      }
      m.castShadow = castShadow;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // Unmistakable 3D bolted dark-iron corner anchor shoes, diagonal gusset brackets & side pipe flanges
    // mounted right on the visible front/left/right/rear chamfered plinth perimeter (`|x| = 0.78..0.88, z = +0.56..+0.80, y = 0.04..0.28m` on 2x2; scaled for 3x3 & 4x4)
    const addPerimeterAnchorHardware = (wTiles: number, flankPipeZ: number): void => {
      const s = wTiles * 0.5;
      const shoeX = wTiles >= 4 ? 1.66 : wTiles === 3 ? 1.22 : wTiles === 2 ? 0.8 : 0.38;
      const shoeFrontZ = wTiles >= 4 ? 1.5 : wTiles === 3 ? 1.1 : wTiles === 2 ? 0.72 : 0.36;
      const shoeRearZ = wTiles >= 4 ? -1.52 : wTiles === 3 ? -1.12 : wTiles === 2 ? -0.74 : -0.37;
      const shoeW = 0.17 * Math.pow(s, 0.82);
      const shoeH = 0.095 * Math.pow(s, 0.72);
      const shoeD = 0.19 * Math.pow(s, 0.82);
      const shoeCenterY = 0.04 + shoeH * 0.5;
      const gussetTopY = wTiles >= 4 ? 0.46 : wTiles === 3 ? 0.37 : wTiles === 2 ? 0.275 : 0.195;
      const gussetInnerX = shoeX - 0.08 * s;
      const gussetFrontInnerZ = wTiles >= 4 ? 1.16 : wTiles === 3 ? 0.86 : wTiles === 2 ? 0.56 : 0.26;
      const gussetRearInnerZ = -gussetFrontInnerZ - 0.02;
      const gussetThick = 0.072 * Math.pow(s, 0.78);

      for (const sx of [-1, 1]) {
        for (const isFront of [true, false]) {
          const cz = isFront ? shoeFrontZ : shoeRearZ;
          const innerZ = isFront ? gussetFrontInnerZ : gussetRearInnerZ;

          // Bolted dark-iron corner anchor shoe
          addDarkBox(
            shoeW,
            shoeH,
            shoeD,
            sx * shoeX,
            shoeCenterY,
            cz,
            {
              py: 'brass_instrument_trim',
              pz: 'hazard_bumper',
              nz: 'hazard_bumper',
              all: 'highvolt_carbon',
            },
            true
          );

          // Twin hex hold-down anchor bolt caps on shoe deck
          const boltR = 0.024 * Math.pow(s, 0.72);
          const boltH = 0.028 * Math.pow(s, 0.72);
          const boltY = 0.04 + shoeH + boltH * 0.5;
          addRoofCyl(
            boltR,
            boltR * 1.12,
            boltH,
            8,
            sx * (shoeX + 0.036 * s),
            boltY,
            cz + (isFront ? 0.035 : -0.035) * s,
            'brass_instrument_trim',
            'brass_instrument_trim',
            true
          );
          if (!(isFront && sx > 0)) {
            addRoofCyl(
              boltR,
              boltR * 1.12,
              boltH,
              8,
              sx * (shoeX - 0.036 * s),
              boltY,
              cz + (isFront ? 0.042 : -0.042) * s,
              'brass_instrument_trim',
              'brass_instrument_trim',
              true
            );
          }

          // Proud 45° diagonal steel gusset bracket anchoring hull into plinth corner
          addDarkStrut(
            sx * (shoeX + 0.035 * s),
            shoeCenterY + 0.015,
            cz + (isFront ? 0.02 : -0.02) * s,
            sx * gussetInnerX,
            gussetTopY,
            innerZ,
            gussetThick,
            gussetThick * 1.28,
            {
              py: 'brass_instrument_trim',
              pz: 'foundry_corten',
              all: 'slate_armor',
            },
            true
          );
          addDarkBox(
            gussetThick * 1.45,
            0.044 * Math.pow(s, 0.7),
            gussetThick * 1.45,
            sx * gussetInnerX,
            gussetTopY,
            innerZ,
            'brass_instrument_trim',
            true
          );
        }

        // Visible side pipe manifold saddle + circular bolted pipe flange on Left (-X) & Right (+X) flanks
        const pipeX = wTiles >= 4 ? 1.74 : wTiles === 3 ? 1.28 : wTiles === 2 ? 0.82 : 0.4;
        const flangeOutX = pipeX + 0.058 * Math.pow(s, 0.72);
        const pipeR = 0.074 * Math.pow(s, 0.75);
        const flangeR = pipeR * 1.38;
        const pipeY = 0.06 + flangeR * 1.05;

        addDarkBox(
          0.13 * Math.pow(s, 0.75),
          pipeY - 0.03,
          flangeR * 1.7,
          sx * (pipeX - 0.015),
          0.035 + (pipeY - 0.03) * 0.5,
          flankPipeZ,
          { py: 'slate_armor', all: 'highvolt_carbon' },
          true
        );
        addRoofCyl(
          pipeR,
          pipeR,
          0.15 * Math.pow(s, 0.75),
          10,
          sx * pipeX,
          pipeY,
          flankPipeZ,
          'foundry_corten',
          'copper_coils',
          true,
          0,
          0,
          Math.PI * 0.5
        );
        addRoofCyl(
          flangeR,
          flangeR,
          0.034 * Math.pow(s, 0.72),
          12,
          sx * flangeOutX,
          pipeY,
          flankPipeZ,
          'brass_instrument_trim',
          'highvolt_carbon',
          true,
          0,
          0,
          Math.PI * 0.5
        );

        // Front-chamfer auxiliary pressure pipe flange union (`z = +0.60` on 2x2)
        if (wTiles >= 2) {
          const frontUnionZ = wTiles >= 4 ? 1.26 : wTiles === 3 ? 0.94 : 0.6;
          const frontUnionX = wTiles >= 4 ? 1.7 : wTiles === 3 ? 1.25 : 0.83;
          const subR = pipeR * 0.74;
          const subY = 0.055 + subR * 1.25;
          addRoofCyl(
            subR,
            subR,
            0.11 * Math.pow(s, 0.72),
            10,
            sx * frontUnionX,
            subY,
            frontUnionZ,
            'highvolt_carbon',
            'slate_armor',
            true,
            0,
            0,
            Math.PI * 0.5
          );
          addRoofCyl(
            subR * 1.38,
            subR * 1.38,
            0.028 * Math.pow(s, 0.72),
            10,
            sx * (frontUnionX + 0.046 * Math.pow(s, 0.72)),
            subY,
            frontUnionZ,
            'brass_instrument_trim',
            'foundry_corten',
            true,
            0,
            0,
            Math.PI * 0.5
          );
        }
      }
    };

    switch (type) {
      case 'mining_rig': {
        addPerimeterAnchorHardware(2, 0.0);
        addDarkBox(
          1.28,
          0.26,
          0.94,
          0,
          0.2,
          -0.16,
          { py: 'steel_ribbing', all: 'highvolt_carbon' },
          false
        );
        addDarkBox(
          0.72,
          0.14,
          0.58,
          0,
          0.4,
          -0.22,
          { py: 'roof_hatch', all: 'slate_armor' },
          false
        );

        // 4 angled Corten/hazard corner outrigger legs (`x = +-0.74, z = +-0.68, y = 0.08..0.68`)
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const topZ = sz > 0 ? -0.18 : -0.44;
            addDarkStrut(
              sx * 0.74,
              0.12,
              sz * 0.68,
              sx * 0.64,
              0.68,
              topZ,
              0.11,
              0.11,
              { py: 'brass_instrument_trim', nz: 'hazard_bumper', all: 'foundry_corten' },
              true
            );
            addDarkBox(
              0.14,
              0.055,
              0.14,
              sx * 0.64,
              0.68,
              topZ,
              'brass_instrument_trim',
              true
            );
          }
        }

        // Rear counterweight motor drum (`z = -0.52, y = 0.34`)
        for (const sx of [-0.28, 0.28]) {
          addDarkBox(0.12, 0.24, 0.24, sx, 0.2, -0.52, 'slate_armor', true);
        }
        addRoofCyl(
          0.19,
          0.19,
          0.66,
          12,
          0,
          0.34,
          -0.52,
          'copper_coils',
          'foundry_corten',
          true,
          0,
          0,
          Math.PI * 0.5
        );
        for (const sx of [-0.34, 0.34]) {
          addRoofCyl(
            0.21,
            0.21,
            0.045,
            12,
            sx,
            0.34,
            -0.52,
            'brass_instrument_trim',
            'brass_instrument_trim',
            true,
            0,
            0,
            Math.PI * 0.5
          );
        }
        break;
      }

      case 'refiner': {
        addPerimeterAnchorHardware(2, 0.0);
        addDarkBox(
          1.28,
          0.28,
          0.96,
          0,
          0.21,
          -0.16,
          { py: 'furnace_refractory', all: 'highvolt_carbon' },
          false
        );
        addDarkBox(
          0.92,
          0.12,
          0.44,
          -0.06,
          0.41,
          -0.26,
          { py: 'copper_coils', all: 'foundry_corten' },
          false
        );

        // 2 heavy side tuyere blast-air manifolds (`x = +-0.76, y = 0.36, z = 0.04`) with copper/brass collars
        for (const sx of [-1, 1]) {
          addDarkBox(
            0.18,
            0.26,
            0.26,
            sx * 0.76,
            0.21,
            0.04,
            { py: 'brass_instrument_trim', all: 'slate_armor' },
            true
          );
          addRoofCyl(
            0.145,
            0.145,
            0.24,
            10,
            sx * 0.76,
            0.36,
            0.04,
            'foundry_corten',
            'copper_coils',
            true,
            0,
            0,
            Math.PI * 0.5
          );
          addRoofCyl(
            0.168,
            0.168,
            0.048,
            10,
            sx * 0.85,
            0.36,
            0.04,
            'brass_instrument_trim',
            'copper_coils',
            true,
            0,
            0,
            Math.PI * 0.5
          );
        }

        // Rear refractory bustle pipe (`z = -0.56, y = 0.52`)
        for (const sx of [-0.42, 0.42]) {
          addDarkBox(0.13, 0.44, 0.16, sx, 0.29, -0.56, 'foundry_corten', true);
        }
        addRoofCyl(
          0.155,
          0.155,
          1.08,
          12,
          0,
          0.52,
          -0.56,
          'furnace_refractory',
          'brass_instrument_trim',
          true,
          0,
          0,
          Math.PI * 0.5
        );
        for (const sx of [-0.36, 0, 0.36]) {
          addRoofCyl(
            0.175,
            0.175,
            0.046,
            10,
            sx,
            0.52,
            -0.56,
            'copper_coils',
            'brass_instrument_trim',
            true,
            0,
            0,
            Math.PI * 0.5
          );
        }
        break;
      }

      case 'assembler': {
        addPerimeterAnchorHardware(2, 0.0);
        addDarkBox(
          1.34,
          0.28,
          0.98,
          0,
          0.21,
          -0.16,
          { py: 'industrial_turbine_roof', all: 'highvolt_carbon' },
          false
        );

        // 4 dark-steel & brass corner CNC gantry stanchions (`x = +-0.78, z = +-0.68, y = 0.08..0.82`)
        for (const sx of [-1, 1]) {
          addDarkStrut(
            sx * 0.78,
            0.14,
            0.66,
            sx * 0.76,
            0.82,
            -0.36,
            0.115,
            0.115,
            { py: 'brass_instrument_trim', all: 'slate_armor' },
            true
          );

          // Proud vertical rear CNC gantry stanchions + brass servo collars
          addDarkBox(
            0.13,
            0.74,
            0.13,
            sx * 0.78,
            0.45,
            -0.68,
            { py: 'brass_instrument_trim', all: 'highvolt_carbon' },
            true
          );
          addDarkBox(
            0.16,
            0.06,
            0.42,
            sx * 0.77,
            0.82,
            -0.52,
            'brass_instrument_trim',
            true
          );
        }

        // Rear servo bus cabinet (`z = -0.58, y = 0.08..0.64`)
        addDarkBox(
          0.86,
          0.54,
          0.26,
          0,
          0.35,
          -0.58,
          {
            py: 'brass_instrument_trim',
            pz: 'louver_vent',
            px: 'louver_vent',
            nx: 'louver_vent',
            all: 'slate_armor',
          },
          true
        );
        break;
      }

      case 'thermal_bank': {
        addPerimeterAnchorHardware(2, 0.0);
        addDarkBox(
          1.3,
          0.27,
          0.96,
          0,
          0.205,
          -0.16,
          { py: 'louver_vent', all: 'highvolt_carbon' },
          false
        );

        // Rear & side riveted Corten boiler saddle cradles (`x = 0.44, z = 0.48` & `-0.48`)
        addDarkBox(
          0.62,
          0.14,
          0.2,
          0.44,
          0.15,
          0.48,
          { py: 'brass_instrument_trim', all: 'foundry_corten' },
          true
        );
        addDarkBox(
          0.66,
          0.38,
          0.22,
          0.44,
          0.27,
          -0.48,
          { py: 'copper_coils', all: 'foundry_corten' },
          true
        );
        addDarkBox(
          0.14,
          0.18,
          1.08,
          0.73,
          0.17,
          0.0,
          { py: 'brass_instrument_trim', all: 'corten_warm_plate' },
          true
        );

        // Brass pressure relief manifold (`x = -0.74, y = 0.48`)
        addDarkBox(
          0.2,
          0.24,
          0.28,
          -0.74,
          0.2,
          -0.22,
          { py: 'brass_instrument_trim', all: 'highvolt_carbon' },
          true
        );
        addRoofCyl(
          0.11,
          0.125,
          0.52,
          10,
          -0.74,
          0.34,
          -0.22,
          'copper_coils',
          'brass_instrument_trim',
          true
        );
        addRoofCyl(
          0.068,
          0.078,
          0.16,
          8,
          -0.74,
          0.64,
          -0.22,
          'brass_instrument_trim',
          'slate_armor',
          true
        );
        break;
      }

      case 'planter': {
        addPerimeterAnchorHardware(2, 0.0);
        // Low 8-sided Celadon-Teal & brass planter retaining rim (`r = 0.88, y = 0.08..0.34`)
        addRoofCyl(
          0.86,
          0.88,
          0.14,
          8,
          0,
          0.15,
          -0.04,
          'botanical_teal',
          'brass_instrument_trim',
          true,
          0,
          Math.PI * 0.125,
          0
        );
        addRoofCyl(
          0.76,
          0.8,
          0.26,
          8,
          0,
          0.21,
          -0.22,
          'teal_enamel_plate',
          'brass_instrument_trim',
          true,
          0,
          Math.PI * 0.125,
          0
        );

        // 4 corner irrigation standpipes (`x = +-0.72, z = +-0.68, y = 0.42`)
        for (const sx of [-1, 1]) {
          // Rear standpipes
          addRoofCyl(
            0.068,
            0.082,
            0.42,
            8,
            sx * 0.72,
            0.28,
            -0.68,
            'brass_instrument_trim',
            'botanical_teal',
            true
          );
          addDarkBox(
            0.15,
            0.075,
            0.15,
            sx * 0.72,
            0.49,
            -0.68,
            { py: 'brass_instrument_trim', all: 'teal_enamel_plate' },
            true
          );

          // Front-corner irrigation standpipe bases + swept brass feeder manifolds
          addRoofCyl(
            0.068,
            0.082,
            0.18,
            8,
            sx * 0.72,
            0.16,
            0.68,
            'brass_instrument_trim',
            'botanical_teal',
            true
          );
          addDarkStrut(
            sx * 0.72,
            0.22,
            0.68,
            sx * 0.68,
            0.42,
            0.04,
            0.078,
            0.078,
            'brass_instrument_trim',
            true
          );
        }
        break;
      }

      case 'anchor_core': {
        addPerimeterAnchorHardware(4, 0.0);
        addRoofCyl(
          1.48,
          1.56,
          0.3,
          8,
          0,
          0.22,
          -0.18,
          'highvolt_carbon',
          'industrial_turbine_roof',
          false
        );
        addDarkBox(
          1.92,
          0.14,
          1.48,
          0,
          0.44,
          -0.24,
          { py: 'roof_hatch', all: 'slate_armor' },
          false
        );

        // 4 heavy diagonal weathered steel & brass fortress corner buttresses (`x = +-1.68, z = +-1.62, y = 0.08..0.88`)
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const topZ = sz > 0 ? 0.84 : -1.28;
            addDarkStrut(
              sx * 1.68,
              0.16,
              sz * 1.62,
              sx * 1.34,
              0.88,
              topZ,
              0.22,
              0.22,
              { py: 'brass_instrument_trim', all: 'foundry_corten' },
              true
            );
            addDarkBox(
              0.25,
              0.08,
              0.25,
              sx * 1.34,
              0.88,
              topZ,
              'brass_instrument_trim',
              true
            );
          }
        }
        break;
      }

      case 'outpost_alpha': {
        addPerimeterAnchorHardware(3, 0.5);
        addDarkBox(
          2.04,
          0.3,
          1.38,
          0,
          0.22,
          -0.18,
          { py: 'industrial_turbine_roof', all: 'highvolt_carbon' },
          false
        );

        // 4 corner supply-bunker steel bollards (`x = +-1.28, z = +-1.22, y = 0.08..0.68`)
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const bH = sz > 0 ? 0.44 : 0.6;
            addRoofCyl(
              0.095,
              0.108,
              bH,
              10,
              sx * 1.28,
              0.08 + bH * 0.5,
              sz * 1.22,
              'slate_armor',
              'brass_instrument_trim',
              true
            );
            addRoofCyl(
              0.112,
              0.112,
              0.05,
              10,
              sx * 1.28,
              0.08 + bH,
              sz * 1.22,
              'hazard_bumper',
              'brass_instrument_trim',
              true
            );
          }
        }

        // Rear cargo rack (`z = -1.12, y = 0.08..0.68`)
        for (const sx of [-0.78, 0, 0.78]) {
          addDarkBox(0.11, 0.6, 0.28, sx, 0.38, -1.12, 'foundry_corten', true);
        }
        addDarkBox(1.72, 0.06, 0.32, 0, 0.36, -1.12, 'steel_ribbing', true);
        addDarkBox(1.72, 0.06, 0.32, 0, 0.66, -1.12, 'brass_instrument_trim', true);
        addDarkBox(0.52, 0.22, 0.24, -0.4, 0.5, -1.12, 'corten_warm_plate', true);
        addDarkBox(0.52, 0.22, 0.24, 0.4, 0.5, -1.12, 'slate_armor', true);
        break;
      }

      case 'orbital_spire': {
        addPerimeterAnchorHardware(4, 0.0);
        addRoofCyl(
          1.52,
          1.6,
          0.3,
          8,
          0,
          0.22,
          -0.18,
          'highvolt_carbon',
          'industrial_turbine_roof',
          false
        );

        // 4 heavy corner launch-clamp anchor pylons (`x = +-1.72, z = +-1.66, y = 0.08..1.05`)
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            const topZ = sz > 0 ? 0.78 : -1.38;
            addDarkStrut(
              sx * 1.72,
              0.18,
              sz * 1.66,
              sx * 1.46,
              1.05,
              topZ,
              0.23,
              0.23,
              { py: 'brass_instrument_trim', all: 'slate_armor' },
              true
            );
            addDarkBox(
              0.28,
              0.11,
              0.28,
              sx * 1.56,
              0.68,
              (sz * 1.66 + topZ) * 0.5,
              { py: 'brass_instrument_trim', all: 'copper_coils' },
              true
            );
            addDarkBox(
              0.26,
              0.09,
              0.26,
              sx * 1.46,
              1.05,
              topZ,
              'brass_instrument_trim',
              true
            );
          }
        }
        break;
      }

      case 'pulse_turret': {
        addPerimeterAnchorHardware(1, 0.02);
        addRoofCyl(0.31, 0.34, 0.2, 8, 0, 0.17, -0.12, 'highvolt_carbon', 'slate_armor', false);
        break;
      }

      default:
        break;
    }
  }

  /**
   * Builds a grounded, low-profile (`y = 0.01..0.24m`) Factorio riveted-steel conveyor port cowl
   * with scrolling roller lip and optional 3D directional chevron.
   * `outwardRotY` points local `-Z` outward toward the connected adjacent tile!
   */
  private addFactorioPortCowl(
    parent: THREE.Object3D,
    px: number,
    pz: number,
    outwardRotY: number,
    flowInward: boolean,
    chevronMat?: THREE.Material,
    width = 0.64
  ): { hood: THREE.Group; tread: THREE.Mesh; chevron?: THREE.Mesh } {
    const hood = new THREE.Group();
    hood.position.set(px, 0, pz);
    hood.rotation.y = outwardRotY;
    parent.add(hood);

    const depth = 0.19;
    const height = 0.22;
    const cheekW = 0.072;
    const innerW = width - cheekW * 2;

    // Scrolling roller lip docking flush with adjacent belt spline
    const tread = this.addBox(
      hood,
      innerW,
      0.096,
      depth + 0.02,
      0,
      0.048,
      -0.01,
      this.assets.beltTrackMat,
      false,
      true
    );
    if (flowInward) {
      tread.rotation.y = Math.PI;
    }

    // Left & Right riveted gunmetal cheek plates
    for (const sx of [-1, 1]) {
      this.addAtlasBox(
        hood,
        cheekW,
        height,
        depth,
        sx * (innerW * 0.5 + cheekW * 0.5),
        height * 0.5,
        0,
        {
          py: 'brass_instrument_trim',
          nz: 'hazard_bumper',
          all: 'slate_armor',
        }
      );
    }

    // Top armored brow & brass lip
    this.addAtlasBox(hood, width + 0.02, 0.048, depth, 0, height + 0.018, 0.01, {
      py: 'slate_armor',
      nz: 'brass_instrument_trim',
      all: 'highvolt_carbon',
    });

    if (chevronMat) {
      const chevRot = flowInward ? Math.PI : 0;
      const chevron = this.addChevron(hood, 0, height + 0.044, 0.0, chevRot, 0.58, chevronMat);
      return { hood, tread, chevron };
    }
    return { hood, tread };
  }

  // ---------------------------------------------------------------------------
  // Layer 3: Invisible 3D Shadow-Caster Silhouette Proxy (Real SE 3D Shadows!)
  // ---------------------------------------------------------------------------

  private buildLayer3ShadowSilhouetteProxy(vis: BuildingVisual, type: BuildingType): void {
    const sg = new THREE.Group();
    sg.name = `ShadowProxy_${type}`;
    vis.root.add(sg);

    const mat = this.assets.shadowCasterInvisibleMat;
    const solidDepthMat = this.assets.solidShadowDepthMat;

    // 1. Pixel-exact vertical Factorio Sprite Alpha Shadow Caster facing perpendicular
    //    to our NW->SE sun ray (`sunOffset = (-56, 36, -42)`, yaw = `atan2(56, 42)` ~ 0.927 rad)
    const spriteSpec = FACTORIO_MACHINE_SPRITE_SPECS[type];
    if (spriteSpec) {
      const spriteShadowGeo = this.getCachedSpriteQuadGeo(spriteSpec, false);
      const spriteShadowMesh = new THREE.Mesh(
        spriteShadowGeo,
        this.assets.spriteShadowCasterInvisibleMat
      );
      spriteShadowMesh.customDepthMaterial = this.assets.spriteShadowDepthMat;
      spriteShadowMesh.position.set(0, 0.04, 0);
      spriteShadowMesh.rotation.y = Math.atan2(56, 42);
      spriteShadowMesh.castShadow = true;
      spriteShadowMesh.receiveShadow = false;
      sg.add(spriteShadowMesh);
    }

    const addShadowBox = (
      sx: number,
      sy: number,
      sz: number,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      ry = 0,
      rz = 0
    ): void => {
      const m = new THREE.Mesh(this.assets.unitBox, mat);
      m.customDepthMaterial = solidDepthMat;
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      m.receiveShadow = false;
      sg.add(m);
    };

    const addShadowCyl = (
      rTop: number,
      rBot: number,
      h: number,
      px: number,
      py: number,
      pz: number,
      useOct = false,
      rx = 0,
      rz = 0
    ): void => {
      const geo = useOct ? this.assets.octUnit : this.assets.cylUnit;
      const m = new THREE.Mesh(geo, mat);
      m.customDepthMaterial = solidDepthMat;
      const rAvg = (rTop + rBot) * 0.5;
      m.scale.set(rAvg, h, rAvg);
      m.position.set(px, py, pz);
      if (rx !== 0 || rz !== 0) m.rotation.set(rx, 0, rz);
      m.castShadow = true;
      m.receiveShadow = false;
      sg.add(m);
    };

    const addShadowStrut = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      thick: number
    ): void => {
      this.scratchDir.set(bx - ax, by - ay, bz - az);
      const len = this.scratchDir.length();
      if (len < 0.01) return;
      const m = new THREE.Mesh(this.assets.unitBox, mat);
      m.customDepthMaterial = solidDepthMat;
      m.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
      this.scratchDir.divideScalar(len);
      m.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
      m.scale.set(thick, len, thick);
      m.castShadow = true;
      m.receiveShadow = false;
      sg.add(m);
    };

    switch (type) {
      case 'refiner': {
        addShadowBox(1.52, 1.18, 1.46, -0.04, 0.6, 0.06);
        addShadowCyl(0.52, 0.6, 0.92, 0.02, 1.44, -0.02);
        addShadowCyl(0.19, 0.21, 2.85, 0.18, 1.425, -0.34);
        addShadowCyl(0.19, 0.21, 2.72, 0.5, 1.36, -0.1);
        break;
      }

      case 'mining_rig': {
        addShadowBox(1.54, 0.38, 1.48, 0, 0.2, 0.04);
        for (const sx of [-0.64, 0.64]) {
          for (const sz of [-0.58, 0.58]) {
            addShadowStrut(sx, 0.2, sz, sx * 0.52, 2.26, sz * 0.45, 0.15);
          }
        }
        addShadowCyl(0.25, 0.25, 2.22, 0, 1.13, 0.02);
        addShadowBox(0.92, 0.5, 0.78, 0.04, 2.25, -0.04);
        break;
      }

      case 'assembler': {
        addShadowBox(1.66, 1.78, 1.54, 0, 0.9, 0.02);
        addShadowBox(1.22, 0.42, 1.04, 0, 2.01, -0.04);
        break;
      }

      case 'thermal_bank': {
        addShadowBox(0.9, 1.66, 1.4, -0.38, 0.84, 0.02);
        addShadowCyl(0.52, 0.52, 1.22, 0.42, 0.72, 0.08, false, 0, Math.PI * 0.5);
        addShadowStrut(-0.34, 1.62, -0.08, 0.02, 2.12, -0.12, 0.22);
        addShadowStrut(0.02, 2.12, -0.12, 0.42, 1.32, 0.04, 0.22);
        addShadowCyl(0.18, 0.2, 2.55, -0.34, 1.275, -0.26);
        addShadowCyl(0.18, 0.2, 2.42, 0.22, 1.21, -0.22);
        break;
      }

      case 'planter': {
        addShadowCyl(0.92, 0.96, 0.64, 0, 0.33, 0, true);
        const dome = new THREE.Mesh(this.assets.sphereUnit, mat);
        dome.customDepthMaterial = solidDepthMat;
        dome.scale.set(0.88, 1.46, 0.88);
        dome.position.set(0, 0.66, 0);
        dome.castShadow = true;
        dome.receiveShadow = false;
        sg.add(dome);
        break;
      }

      case 'pulse_turret': {
        addShadowCyl(0.47, 0.5, 0.56, 0, 0.29, 0, true);
        addShadowBox(0.5, 0.5, 0.5, 0, 0.8, 0);
        addShadowStrut(-0.08, 0.92, 0, 0.26, 1.58, -0.24, 0.1);
        addShadowStrut(0.08, 0.92, 0, 0.4, 1.54, -0.16, 0.1);
        break;
      }

      case 'anchor_core': {
        addShadowCyl(1.82, 1.9, 0.96, 0, 0.48, 0, true);
        addShadowCyl(1.3, 1.4, 0.92, 0, 1.42, 0, true);
        addShadowCyl(0.7, 0.78, 1.32, 0, 2.52, -0.05, true);
        addShadowCyl(0.18, 0.22, 0.76, 0.04, 3.42, -0.06);
        addShadowBox(0.66, 0.26, 0.22, 0.08, 3.67, -0.06, 0.35, 0.4, 0);
        break;
      }

      case 'outpost_alpha': {
        addShadowBox(2.22, 1.68, 1.98, -0.15, 0.85, 0.06);
        addShadowCyl(0.42, 0.42, 1.96, -0.82, 0.99, -0.45);
        addShadowCyl(0.4, 0.4, 1.9, 0.45, 0.96, -0.58);
        addShadowStrut(-0.1, 1.72, 0.05, -0.82, 2.95, -0.36, 0.16);
        addShadowStrut(0.95, 0.1, 0.12, 0.95, 3.52, 0.12, 0.14);
        addShadowBox(0.44, 0.08, 0.1, 0.95, 3.05, 0.12);
        break;
      }

      case 'orbital_spire': {
        addShadowCyl(1.86, 1.94, 0.92, 0, 0.46, 0, true);
        for (const [tx, tz, th] of [
          [-0.96, -0.72, 4.48],
          [0.96, -0.72, 4.48],
          [-0.96, 0.56, 3.98],
          [0.96, 0.56, 3.98],
        ]) {
          addShadowBox(0.25, th, 0.25, tx, th * 0.5, tz);
          addShadowStrut(tx, th * 0.78, tz, tx * 0.35, th * 0.78, tz * 0.35, 0.11);
        }
        addShadowCyl(0.32, 0.5, 3.52, 0, 2.02, -0.05);
        const nose = new THREE.Mesh(this.assets.coneUnit, mat);
        nose.customDepthMaterial = solidDepthMat;
        nose.scale.set(0.32, 1.2, 0.32);
        nose.position.set(0, 4.34, -0.05);
        nose.castShadow = true;
        nose.receiveShadow = false;
        sg.add(nose);
        break;
      }

      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 4-3D: Full-Height Sculpted True 3D PBR Architecture (Top-Down View)
  // Prevents flat 2D sprite card thinning & perspective squash at steep angles!
  // ---------------------------------------------------------------------------

  private buildTrue3DTopDownArchitecture(vis: BuildingVisual, b: BuildingEntity): void {
    const g = new THREE.Group();
    g.name = `Solid3D_${b.type}`;
    g.visible = false;
    vis.root.add(g);
    vis.solid3DGroup = g;

    const darkMat = this.assets.facilityDarkWeatheredMat;
    const atlasMat = this.assets.facilityAtlasMat;

    const addBox = (
      parent: THREE.Object3D,
      sx: number,
      sy: number,
      sz: number,
      px: number,
      py: number,
      pz: number,
      faces: FacilityAtlasCellId | BoxFaceCells,
      mat: THREE.Material = darkMat,
      rx = 0,
      ry = 0,
      rz = 0
    ): THREE.Mesh => {
      const m = this.addAtlasBox(parent, sx, sy, sz, px, py, pz, faces, true, 0, mat);
      if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
      return m;
    };

    const addCyl = (
      parent: THREE.Object3D,
      rTop: number,
      rBot: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      sideCell: FacilityAtlasCellId,
      capCell: FacilityAtlasCellId,
      mat: THREE.Material = darkMat,
      rx = 0,
      ry = 0,
      rz = 0
    ): THREE.Mesh => {
      const geo = this.getCachedAtlasCylGeo(rTop, rBot, h, segs, sideCell, capCell);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    const addStrut = (
      parent: THREE.Object3D,
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      thick: number,
      faces: FacilityAtlasCellId | BoxFaceCells,
      mat: THREE.Material = darkMat
    ): void => {
      this.addAtlasStrut(parent, ax, ay, az, bx, by, bz, thick, thick, faces, true, mat);
    };

    switch (b.type) {
      case 'mining_rig': {
        // Heavy riveted steel bedplate + ore hopper pit
        addBox(g, 1.56, 0.3, 1.52, 0, 0.22, 0.02, {
          py: 'steel_ribbing',
          all: 'highvolt_carbon',
        });
        addBox(g, 0.92, 0.24, 0.86, 0, 0.44, 0.02, {
          py: 'hazard_bumper',
          all: 'foundry_corten',
        });
        // 4 tapered weathered Corten & brass A-frame derrick legs (`y = 0.2..2.22m`)
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addStrut(
              g,
              sx * 0.66,
              0.24,
              sz * 0.6,
              sx * 0.34,
              2.18,
              sz * 0.28,
              0.13,
              { py: 'brass_instrument_trim', all: 'foundry_corten' }
            );
          }
          // Side X-braces
          addStrut(g, sx * 0.56, 0.72, -0.5, sx * 0.44, 1.52, 0.38, 0.065, 'slate_armor');
          addStrut(g, sx * 0.56, 0.72, 0.5, sx * 0.44, 1.52, -0.38, 0.065, 'slate_armor');
        }
        // Mid crossbeam ring
        addBox(g, 1.06, 0.1, 0.94, 0, 1.24, 0, { py: 'hazard_bumper', all: 'slate_armor' });
        // Crown motor gearbox & twin coiled hydraulic drums (`y = 2.1..2.52m`)
        addBox(g, 0.96, 0.38, 0.82, 0, 2.26, -0.02, {
          py: 'industrial_turbine_roof',
          pz: 'louver_vent',
          all: 'slate_armor',
        });
        addCyl(
          g,
          0.16,
          0.16,
          0.98,
          12,
          0,
          2.48,
          -0.14,
          'copper_coils',
          'brass_instrument_trim',
          atlasMat,
          0,
          0,
          Math.PI * 0.5
        );
        // Animated rotating 3D auger bit & plunging shaft
        const drillGroup = new THREE.Group();
        drillGroup.position.set(0, 1.16, 0.02);
        addCyl(drillGroup, 0.12, 0.12, 1.9, 10, 0, 0, 0, 'brass_instrument_trim', 'slate_armor');
        for (let k = 0; k < 4; k++) {
          addBox(
            drillGroup,
            0.34 - k * 0.04,
            0.12,
            0.34 - k * 0.04,
            0,
            -0.25 - k * 0.2,
            0,
            'foundry_corten',
            atlasMat,
            0,
            k * 0.55,
            0
          );
        }
        g.add(drillGroup);
        vis.solid3DDrillShaft = drillGroup;
        break;
      }

      case 'refiner': {
        // Heavy riveted cast-iron blast furnace firebox (`y = 0.08..1.24m`)
        addBox(g, 1.56, 1.14, 1.48, -0.02, 0.65, 0.04, {
          py: 'furnace_refractory',
          pz: 'louver_vent',
          all: 'highvolt_carbon',
        });
        // Corner vertical iron ribs
        for (const sx of [-0.74, 0.7]) {
          for (const sz of [-0.66, 0.74]) {
            addBox(g, 0.14, 1.2, 0.14, sx, 0.68, sz, 'slate_armor');
          }
        }
        // Tapered refractory reduction dome + brass bustle collar (`y = 1.22..1.98m`)
        addCyl(
          g,
          0.54,
          0.68,
          0.74,
          12,
          -0.02,
          1.56,
          0.0,
          'foundry_corten',
          'furnace_refractory'
        );
        addCyl(g, 0.72, 0.72, 0.12, 12, -0.02, 1.32, 0.0, 'brass_instrument_trim', 'copper_coils', atlasMat);
        // Twin tall dark-iron smokestacks (`y = 2.82m & 2.66m`) with glowing ember collars
        addCyl(g, 0.19, 0.22, 1.65, 10, 0.18, 2.02, -0.34, 'highvolt_carbon', 'furnace_refractory');
        addCyl(g, 0.23, 0.23, 0.11, 10, 0.18, 2.74, -0.34, 'copper_coils', 'brass_instrument_trim', atlasMat);
        addCyl(g, 0.17, 0.2, 1.52, 10, 0.5, 1.94, -0.08, 'highvolt_carbon', 'furnace_refractory');
        addCyl(g, 0.21, 0.21, 0.1, 10, 0.5, 2.6, -0.08, 'copper_coils', 'brass_instrument_trim', atlasMat);

        // Glowing recessed blast-furnace hearth & roof vent (flickers warmly when smelting!)
        const hearthMat = new THREE.MeshStandardMaterial({
          color: 0xff9b3d,
          emissive: 0xff5a1f,
          emissiveIntensity: 1.4,
          roughness: 0.35,
          metalness: 0.1,
        });
        vis.disposables.push(hearthMat);
        vis.solid3DGlowMat = hearthMat;
        this.addBox(g, 0.64, 0.36, 0.1, -0.02, 0.44, 0.76, hearthMat, false, false);
        const topGlow = new THREE.Mesh(this.assets.cylUnit, hearthMat);
        topGlow.scale.set(0.32, 0.08, 0.32);
        topGlow.position.set(-0.02, 1.94, 0.0);
        g.add(topGlow);
        break;
      }

      case 'assembler': {
        // Heavy industrial olive-slate CNC housing (`y = 0.08..1.48m`) with open top fabrication bay
        addBox(g, 1.68, 0.88, 1.58, 0, 0.52, 0.02, {
          py: 'steel_ribbing',
          pz: 'louver_vent',
          all: 'slate_armor',
        });
        // Raised armored perimeter parapet framing an open top CNC weld pit
        addBox(g, 1.68, 0.56, 0.28, 0, 1.24, -0.62, {
          py: 'industrial_turbine_roof',
          all: 'highvolt_carbon',
        });
        addBox(g, 1.68, 0.44, 0.24, 0, 1.18, 0.68, {
          py: 'hazard_bumper',
          all: 'highvolt_carbon',
        });
        addBox(g, 0.28, 0.56, 1.18, -0.7, 1.24, 0.02, {
          py: 'brass_instrument_trim',
          all: 'slate_armor',
        });
        addBox(g, 0.28, 0.56, 1.18, 0.7, 1.24, 0.02, {
          py: 'brass_instrument_trim',
          all: 'slate_armor',
        });
        // Overhead CNC bridge gantry rail + top servo motor turret (`y = 1.6..1.98m`)
        addBox(g, 1.48, 0.16, 0.28, 0, 1.68, -0.26, {
          py: 'brass_instrument_trim',
          all: 'foundry_corten',
        });
        addCyl(g, 0.3, 0.34, 0.32, 10, 0, 1.88, -0.26, 'copper_coils', 'industrial_turbine_roof', atlasMat);

        // Glowing CNC weld platen inside the bay
        const weldMat = new THREE.MeshStandardMaterial({
          color: 0xfde047,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.9,
          roughness: 0.3,
          metalness: 0.3,
        });
        vis.disposables.push(weldMat);
        vis.solid3DGlowMat = weldMat;
        this.addBox(g, 0.52, 0.08, 0.46, 0, 1.0, 0.08, weldMat, false, false);

        // Animated dual yellow-amber 3D robotic welding arms visible straight from top-down!
        const makeArm = (sx: number): THREE.Group => {
          const armPivot = new THREE.Group();
          armPivot.position.set(sx * 0.52, 1.44, -0.14);
          addBox(armPivot, 0.16, 0.16, 0.16, 0, 0, 0, 'brass_instrument_trim', atlasMat);
          addBox(armPivot, 0.11, 0.11, 0.48, -sx * 0.12, -0.06, 0.22, 'hazard_bumper', atlasMat, 0.18, -sx * 0.35, 0);
          addBox(armPivot, 0.08, 0.26, 0.08, -sx * 0.26, -0.22, 0.4, 'copper_coils', atlasMat);
          g.add(armPivot);
          return armPivot;
        };
        vis.solid3DArmL = makeArm(-1);
        vis.solid3DArmR = makeArm(1);
        break;
      }

      case 'thermal_bank': {
        // Corten riveted boiler firebox (`-X`)
        addBox(g, 0.88, 1.54, 1.42, -0.38, 0.85, 0.02, {
          py: 'louver_vent',
          pz: 'furnace_refractory',
          all: 'foundry_corten',
        });
        // Horizontal copper-banded steam turbine pressure drum (`+X`)
        addCyl(
          g,
          0.46,
          0.46,
          1.26,
          14,
          0.4,
          0.74,
          0.06,
          'slate_armor',
          'brass_instrument_trim',
          darkMat,
          Math.PI * 0.5,
          0,
          0
        );
        for (const rz of [-0.36, 0.06, 0.48]) {
          addCyl(
            g,
            0.5,
            0.5,
            0.09,
            14,
            0.4,
            0.74,
            rz,
            'copper_coils',
            'brass_instrument_trim',
            atlasMat,
            Math.PI * 0.5,
            0,
            0
          );
        }
        // Overhead brass steam crossover pipe arch
        addStrut(g, -0.32, 1.58, -0.08, 0.04, 1.98, -0.08, 0.18, 'brass_instrument_trim', atlasMat);
        addStrut(g, 0.04, 1.98, -0.08, 0.4, 1.2, 0.04, 0.18, 'brass_instrument_trim', atlasMat);
        // Twin exhaust stacks (`y = 2.48m`)
        addCyl(g, 0.16, 0.19, 1.15, 10, -0.34, 1.98, -0.28, 'highvolt_carbon', 'brass_instrument_trim');
        addCyl(g, 0.15, 0.18, 1.05, 10, 0.22, 1.88, -0.24, 'highvolt_carbon', 'brass_instrument_trim');
        // Spinning 3D turbine rotor wheel mounted proudly on the turbine roof/front
        const rotor = new THREE.Group();
        rotor.position.set(0.4, 1.24, 0.06);
        addCyl(rotor, 0.22, 0.22, 0.14, 10, 0, 0, 0, 'brass_instrument_trim', 'copper_coils', atlasMat);
        addBox(rotor, 0.54, 0.06, 0.12, 0, 0.02, 0, 'hazard_bumper', atlasMat);
        addBox(rotor, 0.12, 0.06, 0.54, 0, 0.02, 0, 'hazard_bumper', atlasMat);
        g.add(rotor);
        vis.solid3DRotor = rotor;
        // Glowing boiler grate
        const boilerGlow = new THREE.MeshStandardMaterial({
          color: 0xffa94d,
          emissive: 0xea580c,
          emissiveIntensity: 1.25,
          roughness: 0.35,
        });
        vis.disposables.push(boilerGlow);
        vis.solid3DGlowMat = boilerGlow;
        this.addBox(g, 0.44, 0.34, 0.08, -0.38, 0.42, 0.74, boilerGlow, false, false);
        break;
      }

      case 'planter': {
        // Heavy octagonal Celadon-Teal & brass greenhouse ring base (`y = 0.08..0.72m`)
        addCyl(
          g,
          0.9,
          0.95,
          0.62,
          8,
          0,
          0.39,
          0,
          'botanical_teal',
          'teal_enamel_plate',
          atlasMat,
          0,
          Math.PI * 0.125,
          0
        );
        addCyl(
          g,
          0.93,
          0.93,
          0.1,
          8,
          0,
          0.72,
          0,
          'brass_instrument_trim',
          'brass_instrument_trim',
          atlasMat,
          0,
          Math.PI * 0.125,
          0
        );
        // Lush glowing emerald Vita bio-foliage core inside the dome
        const bioMat = new THREE.MeshStandardMaterial({
          color: 0x4ade80,
          emissive: 0x16a34a,
          emissiveIntensity: 1.15,
          roughness: 0.45,
          metalness: 0.05,
        });
        vis.disposables.push(bioMat);
        vis.solid3DGlowMat = bioMat;
        const bioCore = new THREE.Mesh(this.assets.sphereUnit, bioMat);
        bioCore.scale.set(0.68, 0.72, 0.68);
        bioCore.position.set(0, 0.92, 0);
        g.add(bioCore);
        // Translucent 3D geodesic glass dome shell + brass meridian ribs!
        const glassMat = new THREE.MeshStandardMaterial({
          color: 0x86efac,
          emissive: 0x14532d,
          emissiveIntensity: 0.32,
          transparent: true,
          opacity: 0.46,
          roughness: 0.18,
          metalness: 0.15,
          depthWrite: false,
        });
        vis.disposables.push(glassMat);
        const dome = new THREE.Mesh(this.assets.sphereUnit, glassMat);
        dome.scale.set(0.84, 1.16, 0.84);
        dome.position.set(0, 0.74, 0);
        g.add(dome);
        // 4 brass geodesic arch ribs + top ventilator cap
        for (let r = 0; r < 4; r++) {
          const ang = (r * Math.PI) / 4;
          addBox(
            g,
            1.66,
            0.06,
            0.07,
            0,
            1.44,
            0,
            'brass_instrument_trim',
            atlasMat,
            0,
            ang,
            0
          );
          addStrut(
            g,
            Math.cos(ang) * 0.84,
            0.74,
            Math.sin(ang) * 0.84,
            Math.cos(ang) * 0.24,
            1.86,
            Math.sin(ang) * 0.24,
            0.065,
            'brass_instrument_trim',
            atlasMat
          );
          addStrut(
            g,
            -Math.cos(ang) * 0.84,
            0.74,
            -Math.sin(ang) * 0.84,
            -Math.cos(ang) * 0.24,
            1.86,
            -Math.sin(ang) * 0.24,
            0.065,
            'brass_instrument_trim',
            atlasMat
          );
        }
        addCyl(g, 0.24, 0.28, 0.16, 8, 0, 1.9, 0, 'brass_instrument_trim', 'botanical_teal', atlasMat);
        break;
      }

      case 'pulse_turret': {
        // Armored octagonal gun emplacement pedestal (`y = 0.08..0.72m`)
        addCyl(
          g,
          0.42,
          0.48,
          0.44,
          8,
          0,
          0.3,
          0,
          'highvolt_carbon',
          'slate_armor',
          darkMat,
          0,
          Math.PI * 0.125,
          0
        );
        addCyl(
          g,
          0.36,
          0.4,
          0.22,
          8,
          0,
          0.62,
          0,
          'foundry_corten',
          'brass_instrument_trim',
          atlasMat,
          0,
          Math.PI * 0.125,
          0
        );
        // Armor collar ring under the tracking vis.turretHead (mounted at y = 0.82 in top-down mode!)
        addCyl(g, 0.28, 0.3, 0.12, 10, 0, 0.76, 0, 'brass_instrument_trim', 'highvolt_carbon', atlasMat);
        break;
      }

      case 'anchor_core': {
        // Massive 3-tier octagonal Factorio fortress Command Hub (`y = 0.08..3.32m`)
        addCyl(
          g,
          1.76,
          1.86,
          0.86,
          8,
          0,
          0.5,
          0,
          'highvolt_carbon',
          'industrial_turbine_roof',
          darkMat,
          0,
          Math.PI * 0.125,
          0
        );
        addCyl(
          g,
          1.32,
          1.44,
          0.88,
          8,
          0,
          1.34,
          0,
          'slate_armor',
          'roof_hatch',
          darkMat,
          0,
          Math.PI * 0.125,
          0
        );
        addCyl(
          g,
          0.74,
          0.84,
          1.12,
          8,
          0,
          2.32,
          0,
          'foundry_corten',
          'industrial_turbine_roof',
          atlasMat,
          0,
          Math.PI * 0.125,
          0
        );
        // 4 heavy armor ramparts bridging lower & upper tiers
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addStrut(
              g,
              sx * 1.56,
              0.42,
              sz * 1.56,
              sx * 0.92,
              1.74,
              sz * 0.92,
              0.24,
              { py: 'brass_instrument_trim', all: 'foundry_corten' }
            );
          }
        }
        // Twin exhaust stacks flanking command citadel
        for (const sx of [-0.96, 0.96]) {
          addCyl(g, 0.18, 0.22, 1.35, 10, sx, 2.02, -0.52, 'highvolt_carbon', 'brass_instrument_trim');
        }
        // Warm golden reactor ring around central turret deck
        const coreGlow = new THREE.MeshStandardMaterial({
          color: 0xfde047,
          emissive: 0xf59e0b,
          emissiveIntensity: 1.2,
          roughness: 0.25,
          metalness: 0.2,
        });
        vis.disposables.push(coreGlow);
        vis.solid3DGlowMat = coreGlow;
        const glowRing = new THREE.Mesh(this.assets.octUnit, coreGlow);
        glowRing.scale.set(0.86, 0.16, 0.86);
        glowRing.position.set(0, 1.82, 0);
        g.add(glowRing);
        // Upper radar pedestal collar (`y = 2.9..3.32m`; vis.radarPivot docks cleanly at y = 3.44!)
        addCyl(g, 0.32, 0.42, 0.44, 8, 0, 3.08, 0, 'brass_instrument_trim', 'copper_coils', atlasMat);
        break;
      }

      case 'outpost_alpha': {
        // Armored frontier logistics bunker (`3x3`, `y = 0.08..1.72m`)
        addBox(g, 2.22, 1.56, 1.94, -0.14, 0.86, 0.04, {
          py: 'industrial_turbine_roof',
          pz: 'louver_vent',
          all: 'slate_armor',
        });
        addBox(g, 1.42, 0.34, 1.24, -0.14, 1.78, -0.02, {
          py: 'roof_hatch',
          all: 'highvolt_carbon',
        });
        // Twin vertical fuel silos
        addCyl(g, 0.38, 0.4, 1.88, 12, -0.82, 1.02, -0.45, 'foundry_corten', 'brass_instrument_trim', atlasMat);
        addCyl(g, 0.36, 0.38, 1.82, 12, 0.46, 0.99, -0.56, 'foundry_corten', 'brass_instrument_trim', atlasMat);
        // Angled steel loading crane boom
        addStrut(g, -0.1, 1.72, 0.08, -0.84, 2.92, -0.34, 0.16, 'hazard_bumper', atlasMat);
        // Tall comms tower mast (`x = 0.95, y = 3.45m`; vis.beaconMesh docks at top!)
        addCyl(g, 0.09, 0.14, 3.32, 8, 0.95, 1.74, 0.12, 'highvolt_carbon', 'brass_instrument_trim');
        addBox(g, 0.56, 0.08, 0.1, 0.95, 2.98, 0.12, 'brass_instrument_trim', atlasMat);
        break;
      }

      case 'orbital_spire': {
        // Heavy octagonal blast-deflector pad (`r = 1.88m`)
        addCyl(
          g,
          1.82,
          1.92,
          0.86,
          8,
          0,
          0.5,
          0,
          'highvolt_carbon',
          'industrial_turbine_roof',
          darkMat,
          0,
          Math.PI * 0.125,
          0
        );
        // 4 tall steel launch gantry towers (`y = 4.35m`) with umbilical clamp arms
        for (const [tx, tz, th] of [
          [-0.98, -0.76, 4.35],
          [0.98, -0.76, 4.35],
          [-0.98, 0.62, 3.88],
          [0.98, 0.62, 3.88],
        ]) {
          addBox(g, 0.24, th, 0.24, tx, th * 0.5 + 0.08, tz, {
            py: 'brass_instrument_trim',
            all: 'foundry_corten',
          });
          addStrut(g, tx, th * 0.78, tz, tx * 0.34, th * 0.78, tz * 0.34, 0.12, 'hazard_bumper', atlasMat);
          addStrut(g, tx, th * 0.44, tz, tx * 0.42, th * 0.44, tz * 0.42, 0.1, 'slate_armor');
        }
        // Central multi-stage orbital rocket fuselage + brass collars + nose cone (`y = 0.5..4.95m`)
        addCyl(g, 0.36, 0.54, 3.42, 14, 0, 2.2, -0.05, 'slate_armor', 'brass_instrument_trim', atlasMat);
        addCyl(g, 0.48, 0.48, 0.18, 14, 0, 1.45, -0.05, 'hazard_bumper', 'brass_instrument_trim', atlasMat);
        addCyl(g, 0.42, 0.42, 0.16, 14, 0, 2.75, -0.05, 'copper_coils', 'brass_instrument_trim', atlasMat);
        const nose = new THREE.Mesh(this.assets.coneUnit, atlasMat);
        nose.scale.set(0.36, 1.25, 0.36);
        nose.position.set(0, 4.48, -0.05);
        nose.castShadow = true;
        nose.receiveShadow = true;
        g.add(nose);
        break;
      }

      default:
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 5: Compact 3px Bottleneck Status Diode & Dynamic 3D Machine Accents
  // ---------------------------------------------------------------------------

  private buildLayer5WorkingVisualisations(vis: BuildingVisual, b: BuildingEntity): void {
    const g = vis.root;

    // 5A. Subdued 3px Factorio Bottleneck Status Diode mounted onto front-right bolted anchor shoe
    const lampX = b.w >= 4 ? 1.58 : b.w === 3 ? 1.16 : b.w === 2 ? 0.76 : 0.36;
    const lampZ = b.h >= 4 ? 1.56 : b.h === 3 ? 1.15 : b.h === 2 ? 0.76 : 0.38;
    const pedBaseY = b.w >= 4 ? 0.205 : b.w === 3 ? 0.175 : b.w === 2 ? 0.145 : 0.115;
    const pedGeo = this.getCachedAtlasCylGeo(
      0.04,
      0.048,
      0.036,
      8,
      'highvolt_carbon',
      'brass_instrument_trim'
    );
    const pedMesh = new THREE.Mesh(pedGeo, this.assets.facilityDarkWeatheredMat);
    pedMesh.position.set(lampX, pedBaseY, lampZ);
    pedMesh.castShadow = true;
    pedMesh.receiveShadow = true;
    g.add(pedMesh);

    const lampLensMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x15803d,
      emissiveIntensity: 0.72,
      roughness: 0.24,
      metalness: 0.18,
    });
    const lampHaloMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    vis.disposables.push(lampLensMat, lampHaloMat);
    vis.lampLensMat = lampLensMat;
    vis.lampHaloMat = lampHaloMat;

    const lensMesh = new THREE.Mesh(this.assets.lampLensGeo, lampLensMat);
    lensMesh.scale.set(1.0, 0.76, 1.0);
    lensMesh.position.set(lampX, pedBaseY + 0.024, lampZ);
    g.add(lensMesh);

    const haloMesh = new THREE.Mesh(this.assets.lampHaloGeo, lampHaloMat);
    haloMesh.position.set(lampX, pedBaseY + 0.008, lampZ);
    g.add(haloMesh);

    // Unpowered floating alert pip (hidden during normal operation, flashes red when `no_power`)
    const pipMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    vis.disposables.push(pipMat);
    const pipMesh = new THREE.Mesh(this.assets.pipGeo, pipMat);
    pipMesh.visible = false;
    g.add(pipMesh);
    vis.pipMesh = pipMesh;
    vis.pipMat = pipMat;

    // 5B. Machine-Specific 3D Dynamic Accents
    if (b.type === 'anchor_core') {
      // Rotating 3D micro-radar dish + pulsing golden beacon
      const radarPivot = new THREE.Group();
      const dish = new THREE.Mesh(this.assets.radarDish, this.assets.facilityAtlasMat);
      dish.rotation.x = 0.58;
      radarPivot.add(dish);

      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xf59e0b,
        emissiveIntensity: 1.2,
        roughness: 0.2,
        metalness: 0.2,
      });
      vis.disposables.push(beaconMat);
      vis.beaconMat = beaconMat;

      const feedTip = new THREE.Mesh(this.assets.lampLensGeo, beaconMat);
      feedTip.scale.setScalar(1.65);
      feedTip.position.set(0, 0.14, 0.08);
      radarPivot.add(feedTip);

      g.add(radarPivot);
      vis.radarPivot = radarPivot;

      // Subtle 3D brass cable-catch ring at y = 3.20m where `ziplineVfx.ts` attaches power/zipline cables
      const catchRing = new THREE.Mesh(this.assets.pylonCrownRing, this.assets.facilityAtlasMat);
      catchRing.rotation.x = Math.PI * 0.5;
      catchRing.position.set(0, 3.2, 0);
      g.add(catchRing);
    } else if (b.type === 'outpost_alpha') {
      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: 1.1,
        roughness: 0.22,
        metalness: 0.2,
      });
      vis.disposables.push(beaconMat);
      vis.beaconMat = beaconMat;

      const beaconMesh = new THREE.Mesh(this.assets.lampLensGeo, beaconMat);
      beaconMesh.scale.setScalar(1.8);
      g.add(beaconMesh);
      vis.beaconMesh = beaconMesh;

      const catchRing = new THREE.Mesh(this.assets.pylonCrownRing, this.assets.facilityAtlasMat);
      catchRing.rotation.x = Math.PI * 0.5;
      catchRing.position.set(0, 3.2, 0);
      g.add(catchRing);
    } else if (b.type === 'pulse_turret') {
      // Subtle 3D rotating target-tracker & recoiling twin muzzle indicator above turret mount
      const head = new THREE.Group();
      this.addAtlasBox(
        head,
        0.22,
        0.09,
        0.24,
        0,
        0,
        0.02,
        {
          py: 'brass_instrument_trim',
          all: 'highvolt_carbon',
        },
        true,
        0,
        this.assets.facilityDarkWeatheredMat
      );
      const optic = this.addBox(head, 0.08, 0.06, 0.08, 0, 0.065, -0.06, this.assets.amberGlow, false);
      optic.rotation.x = 0.15;

      const buildBarrel = (bx: number): THREE.Group => {
        const bg = new THREE.Group();
        this.addAtlasBox(
          bg,
          0.048,
          0.048,
          0.34,
          bx,
          0.0,
          -0.22,
          'slate_armor',
          true,
          0,
          this.assets.facilityDarkWeatheredMat
        );
        this.addAtlasBox(
          bg,
          0.062,
          0.062,
          0.065,
          bx,
          0.0,
          -0.38,
          'hazard_bumper',
          true,
          0,
          this.assets.facilityDarkWeatheredMat
        );
        head.add(bg);
        return bg;
      };

      vis.turretBarrelL = buildBarrel(-0.068);
      vis.turretBarrelR = buildBarrel(0.068);
      g.add(head);
      vis.turretHead = head;
    } else if (b.type === 'orbital_spire') {
      // Grand Orbital Stabilizer Skybeam + Corona Ring (`y = 2.4..9.6m`)
      const beamGroup = new THREE.Group();
      beamGroup.visible = false;

      const innerMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        vertexColors: true,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const midMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        vertexColors: true,
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x0284c7,
        vertexColors: true,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      vis.disposables.push(innerMat, midMat, outerMat);
      vis.skyBeamInnerMat = innerMat;
      vis.skyBeamMidMat = midMat;
      vis.skyBeamOuterMat = outerMat;

      const bInner = new THREE.Mesh(this.assets.skyBeamInner, innerMat);
      bInner.position.y = 6.0;
      const bMid = new THREE.Mesh(this.assets.skyBeamMid, midMat);
      bMid.position.y = 6.0;
      const bOuter = new THREE.Mesh(this.assets.skyBeamOuter, outerMat);
      bOuter.position.y = 6.0;
      beamGroup.add(bInner, bMid, bOuter);

      const corona = new THREE.Mesh(this.assets.skyCoronaRing, this.assets.amberGlow);
      corona.rotation.x = Math.PI * 0.5;
      corona.position.y = 2.65;
      beamGroup.add(corona);
      vis.spireCoronaRing = corona;

      g.add(beamGroup);
      vis.skyBeamGroup = beamGroup;

      const catchRing = new THREE.Mesh(this.assets.pylonCrownRing, this.assets.facilityAtlasMat);
      catchRing.rotation.x = Math.PI * 0.5;
      catchRing.position.set(0, 3.2, 0);
      g.add(catchRing);
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 2: Organic 3D Roller Belts (`belt`) & Gritty Riveted Steel `belt_bridge`
  // ---------------------------------------------------------------------------

  private rebuildBeltVisual(vis: BuildingVisual, spec: BeltShapeSpec): void {
    while (vis.root.children.length > 0) {
      vis.root.remove(vis.root.children[0]);
    }
    const { treadGeo, frameGeo } = this.getCachedBeltGeometries(spec);

    const treadMesh = new THREE.Mesh(treadGeo, this.assets.beltTrackMat);
    treadMesh.castShadow = true;
    treadMesh.receiveShadow = true;
    vis.root.add(treadMesh);

    const frameMesh = new THREE.Mesh(frameGeo, this.assets.facilityAtlasMat);
    frameMesh.castShadow = true;
    frameMesh.receiveShadow = true;
    vis.root.add(frameMesh);

    vis.beltShapeKey = spec.key;
  }

  private buildBelt(vis: BuildingVisual, spec: BeltShapeSpec): void {
    this.rebuildBeltVisual(vis, spec);
  }

  private buildBeltBridge(vis: BuildingVisual): void {
    const g = vis.root;

    // Grounded soot skirt
    const skirt = new THREE.Mesh(this.assets.sootPlaneGeo, this.assets.sootSkirtMat);
    skirt.scale.set(1.28, 1, 1.28);
    skirt.position.y = 0.007;
    g.add(skirt);

    // Lower N-S Roller Belt Channel (`y = 0.0..0.18m`, receives shadows from upper truss & adjacent machines!)
    this.addBox(g, 0.76, 0.1, 0.996, 0, 0.05, 0, this.assets.beltTrackMat, true, true);
    for (const sx of [-1, 1]) {
      this.addAtlasBox(g, 0.075, 0.145, 0.996, sx * 0.422, 0.0725, 0, 'slate_armor');
      this.addAtlasBox(g, 0.062, 0.038, 0.996, sx * 0.422, 0.164, 0, 'brass_instrument_trim');
    }

    // 4 Riveted Dark-Iron Overpass Truss Piers on Yellow-Black Hazard Footpads (clear soffit y = 0.53)
    for (const sx of [-0.43, 0.43]) {
      for (const sz of [-0.39, 0.39]) {
        this.addAtlasBox(g, 0.11, 0.56, 0.11, sx, 0.28, sz, 'highvolt_carbon');
        this.addAtlasBox(g, 0.15, 0.1, 0.15, sx, 0.05, sz, 'hazard_bumper');
      }
    }
    for (const sz of [-0.39, 0.39]) {
      this.addAtlasBox(g, 0.9, 0.065, 0.085, 0, 0.565, sz, 'slate_armor');
    }

    // Flat Center E-W Overpass Span: x in [-0.165, +0.165], soffit y = 0.53, tread top y = 0.575
    this.addAtlasBox(g, 0.33, 0.032, 0.7, 0, 0.545, 0, 'highvolt_carbon');
    const topTread = this.addBox(
      g,
      0.64,
      0.02,
      0.33,
      0,
      0.566,
      0,
      this.assets.beltTrackMat,
      true,
      true
    );
    topTread.rotation.y = -Math.PI * 0.5;

    // Pitched E-W Ramps connecting (+/-0.165, 0.575) down to (+/-0.49, 0.10) so E-W items climb cleanly over N-S!
    for (const side of [-1, 1]) {
      const ramp = new THREE.Group();
      ramp.position.set(side * 0.325, 0.332, 0);
      ramp.rotation.set(-side * 0.95, -Math.PI * 0.5, 0, 'YXZ');

      this.addAtlasBox(ramp, 0.7, 0.032, 0.55, 0, -0.012, 0, 'slate_armor');
      this.addBox(ramp, 0.64, 0.018, 0.55, 0, 0.01, 0, this.assets.beltTrackMat, true, true);
      this.addAtlasBox(ramp, 0.055, 0.062, 0.53, -0.335, 0.024, 0, 'hazard_bumper');
      this.addAtlasBox(ramp, 0.055, 0.062, 0.53, 0.335, 0.024, 0, 'hazard_bumper');
      g.add(ramp);
    }

    // Gritty Factorio Arched Steel Truss Guardrails with Yellow-Black Hazard Stripes & Brass Rivets
    for (const sz of [-0.36, 0.36]) {
      this.addAtlasBox(g, 0.46, 0.1, 0.065, 0, 0.625, sz, {
        py: 'brass_instrument_trim',
        all: 'hazard_bumper',
      });
      this.addAtlasBox(g, 0.14, 0.08, 0.072, -0.27, 0.6, sz, 'slate_armor');
      this.addAtlasBox(g, 0.14, 0.08, 0.072, 0.27, 0.6, sz, 'slate_armor');
    }
  }

  private addCompactUnitStatusDiode(
    vis: BuildingVisual,
    parent: THREE.Object3D,
    lampX: number,
    lampY: number,
    lampZ: number,
    withAlertPip: boolean
  ): void {
    const pedGeo = this.getCachedAtlasCylGeo(
      0.036,
      0.044,
      0.036,
      8,
      'highvolt_carbon',
      'slate_armor'
    );
    const pedMesh = new THREE.Mesh(pedGeo, this.assets.facilityAtlasMat);
    pedMesh.position.set(lampX, lampY, lampZ);
    pedMesh.castShadow = true;
    pedMesh.receiveShadow = true;
    parent.add(pedMesh);

    const lampLensMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x15803d,
      emissiveIntensity: 0.72,
      roughness: 0.24,
      metalness: 0.18,
    });
    const lampHaloMat = new THREE.MeshBasicMaterial({
      color: 0x22c55e,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    vis.disposables.push(lampLensMat, lampHaloMat);
    vis.lampLensMat = lampLensMat;
    vis.lampHaloMat = lampHaloMat;

    const lensMesh = new THREE.Mesh(this.assets.lampLensGeo, lampLensMat);
    lensMesh.scale.set(0.86, 0.68, 0.86);
    lensMesh.position.set(lampX, lampY + 0.024, lampZ);
    parent.add(lensMesh);

    const haloMesh = new THREE.Mesh(this.assets.lampHaloGeo, lampHaloMat);
    haloMesh.scale.setScalar(0.82);
    haloMesh.position.set(lampX, lampY + 0.01, lampZ);
    parent.add(haloMesh);

    if (withAlertPip) {
      const pipMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
      vis.disposables.push(pipMat);
      const pipMesh = new THREE.Mesh(this.assets.pipGeo, pipMat);
      pipMesh.visible = false;
      parent.add(pipMesh);
      vis.pipMesh = pipMesh;
      vis.pipMat = pipMat;
    }
  }

  /**
   * True Rotatable 3D PBR Mechanical Splitter (`1x1`, solid plinth `0.90m x 0.90m`):
   * 1 Rear (`+Z`) scrolling roller intake + 3 scrolling roller outputs (Front `-Z`, Left `-X`, Right `+X`)
   * reaching `+-0.49m`, arched cast-iron & safety-yellow gearbox bridge (`y = 0.22..0.54m`),
   * counter-rotating brass bevel gears, and animated reciprocating diverter gate (`vis.animParts`).
   */
  private buildSplitter3D(vis: BuildingVisual): void {
    const g = vis.root;

    const skirt = new THREE.Mesh(this.assets.sootPlaneGeo, this.assets.sootSkirtMat);
    skirt.scale.set(1.04, 1, 1.04);
    skirt.position.y = 0.007;
    skirt.renderOrder = 1;
    g.add(skirt);

    // 1. Grounded 0.90m x 0.90m dark cast-iron chamfered plinth
    const plinthGeo = this.getCachedChamferedPadGeo(
      0.9,
      0.044,
      0.9,
      0.14,
      'highvolt_carbon',
      'slate_armor'
    );
    const plinth = new THREE.Mesh(plinthGeo, this.assets.facilityDarkWeatheredMat);
    plinth.position.y = 0.022;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    // 2. Scrolling beltTrackMat roller intake (+Z -> -Z) + 3 roller outputs (-Z, -X, +X) reaching +-0.49m
    //    Spine N-S tread scrolls toward -Z (both Rear intake and Front output flow along -Z!)
    this.addBox(g, 0.64, 0.092, 0.98, 0, 0.064, 0, this.assets.beltTrackMat, true, true);

    const leftOut = this.addBox(
      g,
      0.6,
      0.09,
      0.38,
      -0.3,
      0.063,
      0,
      this.assets.beltTrackMat,
      true,
      true
    );
    leftOut.rotation.y = Math.PI * 0.5; // scrolls outward toward -X

    const rightOut = this.addBox(
      g,
      0.6,
      0.09,
      0.38,
      0.3,
      0.063,
      0,
      this.assets.beltTrackMat,
      true,
      true
    );
    rightOut.rotation.y = -Math.PI * 0.5; // scrolls outward toward +X

    // 4 corner riveted cast-iron & brass guide rail bolsters + bridge piers (footprint <= 0.90m x 0.90m)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.13, 0.16, 0.13, sx * 0.385, 0.09, sz * 0.385, {
          py: 'brass_instrument_trim',
          all: 'slate_armor',
        });
        this.addAtlasBox(g, 0.11, 0.28, 0.11, sx * 0.375, 0.24, sz * 0.355, {
          py: 'slate_armor',
          all: 'foundry_corten',
        });
      }
    }

    // 3. Central Factorio heavy riveted cast-iron & safety-yellow splitter gearbox bridge (y = 0.34..0.54m)
    this.addAtlasBox(g, 0.85, 0.125, 0.54, 0, 0.402, 0, {
      py: 'industrial_turbine_roof',
      nz: 'hazard_bumper',
      pz: 'hazard_bumper',
      px: 'foundry_corten',
      nx: 'foundry_corten',
      ny: 'highvolt_carbon',
    });
    this.addAtlasBox(g, 0.58, 0.074, 0.36, 0, 0.501, 0, {
      py: 'roof_hatch',
      nz: 'foundry_corten',
      pz: 'foundry_corten',
      px: 'hazard_bumper',
      nx: 'hazard_bumper',
      ny: 'slate_armor',
    });
    for (const sz of [-0.285, 0.285]) {
      this.addAtlasBox(g, 0.66, 0.055, 0.05, 0, 0.37, sz, {
        py: 'brass_instrument_trim',
        all: 'hazard_bumper',
      });
    }

    // Exposed counter-rotating brass bevel gears on bridge crown
    const buildBevelGear = (gx: number): THREE.Group => {
      const gear = new THREE.Group();
      gear.position.set(gx, 0.548, 0);
      const wheelGeo = this.getCachedAtlasCylGeo(
        0.105,
        0.118,
        0.036,
        12,
        'copper_coils',
        'brass_instrument_trim'
      );
      const wheel = new THREE.Mesh(wheelGeo, this.assets.facilityAtlasMat);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      gear.add(wheel);

      const hubGeo = this.getCachedAtlasCylGeo(
        0.044,
        0.048,
        0.054,
        8,
        'slate_armor',
        'brass_instrument_trim'
      );
      const hub = new THREE.Mesh(hubGeo, this.assets.facilityAtlasMat);
      hub.castShadow = true;
      hub.receiveShadow = true;
      gear.add(hub);

      for (let k = 0; k < 4; k++) {
        const tooth = this.addAtlasBox(gear, 0.24, 0.022, 0.036, 0, 0, 0, 'brass_instrument_trim');
        tooth.rotation.y = (k * Math.PI) / 4;
      }
      g.add(gear);
      return gear;
    };

    const gearL = buildBevelGear(-0.132);
    const gearR = buildBevelGear(0.132);
    gearR.rotation.y = Math.PI / 8;

    // Animated reciprocating brass/steel diverter gate suspended under the gearbox arch
    const diverterGate = new THREE.Group();
    diverterGate.position.set(0, 0.24, 0.04);
    const rodGeo = this.getCachedAtlasCylGeo(
      0.032,
      0.032,
      0.22,
      8,
      'brass_instrument_trim',
      'slate_armor'
    );
    const rod = new THREE.Mesh(rodGeo, this.assets.facilityAtlasMat);
    rod.position.y = 0.06;
    rod.castShadow = true;
    rod.receiveShadow = true;
    diverterGate.add(rod);

    this.addAtlasBox(diverterGate, 0.068, 0.115, 0.27, 0, -0.025, -0.04, {
      py: 'brass_instrument_trim',
      nz: 'hazard_bumper',
      all: 'brass_instrument_trim',
    });
    g.add(diverterGate);

    vis.animParts = { diverterGate, gearL, gearR };

    // 4. Crisp 3D directional chevrons on port lips (1 amber rear intake -> 3 emerald outputs)
    this.addChevron(g, 0, 0.118, 0.4, 0, 0.56, this.assets.chevronIntakeMat);
    this.addChevron(g, 0, 0.118, -0.4, 0, 0.62, this.assets.chevronOutputMat);
    this.addChevron(g, -0.4, 0.118, 0, Math.PI * 0.5, 0.56, this.assets.chevronOutputMat);
    this.addChevron(g, 0.4, 0.118, 0, -Math.PI * 0.5, 0.56, this.assets.chevronOutputMat);

    this.addCompactUnitStatusDiode(vis, g, 0.375, 0.39, 0.355, false);
  }

  /**
   * True Rotatable 3D PBR Belt Merger (`1x1`, solid plinth `0.90m x 0.90m`):
   * 3 scrolling roller intakes (Rear `+Z`, Left `-X`, Right `+X`) converging into 1 Front (`-Z`)
   * scrolling roller output at `+-0.49m`, Corten-Iron, Slate & Brushed Brass tapered collector hood
   * (`y = 0.22..0.52m`), angled guide rails, top inspection grate, and animated feed rollers (`vis.animParts`).
   */
  private buildMerger3D(vis: BuildingVisual): void {
    const g = vis.root;

    const skirt = new THREE.Mesh(this.assets.sootPlaneGeo, this.assets.sootSkirtMat);
    skirt.scale.set(1.04, 1, 1.04);
    skirt.position.y = 0.007;
    skirt.renderOrder = 1;
    g.add(skirt);

    // 1. Grounded 0.90m x 0.90m dark cast-iron chamfered plinth
    const plinthGeo = this.getCachedChamferedPadGeo(
      0.9,
      0.044,
      0.9,
      0.14,
      'highvolt_carbon',
      'slate_armor'
    );
    const plinth = new THREE.Mesh(plinthGeo, this.assets.facilityDarkWeatheredMat);
    plinth.position.y = 0.022;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    // 2. 3 scrolling beltTrackMat roller intakes (Rear, Left, Right) -> 1 Front (-Z) output at +-0.49m
    this.addBox(g, 0.64, 0.092, 0.98, 0, 0.064, 0, this.assets.beltTrackMat, true, true);

    const leftIn = this.addBox(
      g,
      0.6,
      0.09,
      0.38,
      -0.3,
      0.063,
      0,
      this.assets.beltTrackMat,
      true,
      true
    );
    leftIn.rotation.y = -Math.PI * 0.5; // scrolls inward toward +X

    const rightIn = this.addBox(
      g,
      0.6,
      0.09,
      0.38,
      0.3,
      0.063,
      0,
      this.assets.beltTrackMat,
      true,
      true
    );
    rightIn.rotation.y = Math.PI * 0.5; // scrolls inward toward -X

    // Corner Corten & cast-iron guide cheek bolsters (footprint <= 0.90m x 0.90m)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.13, 0.16, 0.13, sx * 0.385, 0.09, sz * 0.385, {
          py: 'brass_instrument_trim',
          all: 'foundry_corten',
        });
      }
      this.addAtlasBox(g, 0.11, 0.28, 0.11, sx * 0.375, 0.24, 0.35, 'slate_armor');
      this.addAtlasBox(g, 0.105, 0.27, 0.11, sx * 0.285, 0.235, -0.33, 'highvolt_carbon');
    }

    // 3. Angled Brushed-Brass & Slate converging funnel guide rails channeling Left/Right into -Z throat
    for (const sx of [-1, 1]) {
      const rail = this.addAtlasBox(g, 0.068, 0.18, 0.48, sx * 0.315, 0.245, -0.11, {
        py: 'brass_instrument_trim',
        all: 'slate_armor',
      });
      rail.rotation.y = sx * 0.28;
    }

    // Tapered Corten-Iron, Slate & Brushed Brass converging hopper hood (wide 0.85m rear -> narrow 0.62m front, y = 0.34..0.52m)
    this.addAtlasBox(g, 0.85, 0.125, 0.34, 0, 0.4, 0.15, {
      py: 'slate_armor',
      pz: 'foundry_corten',
      px: 'foundry_corten',
      nx: 'foundry_corten',
      all: 'highvolt_carbon',
    });
    this.addAtlasBox(g, 0.62, 0.12, 0.36, 0, 0.395, -0.17, {
      py: 'foundry_corten',
      nz: 'brass_instrument_trim',
      px: 'slate_armor',
      nx: 'slate_armor',
      all: 'highvolt_carbon',
    });

    // Top inspection grate + wound-copper drive stator coils (y = 0.46..0.52m)
    this.addAtlasBox(g, 0.46, 0.056, 0.38, 0, 0.482, 0.01, {
      py: 'louver_vent',
      all: 'brass_instrument_trim',
    });
    this.addAtlasBox(g, 0.38, 0.04, 0.22, 0, 0.475, -0.22, {
      py: 'roof_hatch',
      all: 'slate_armor',
    });
    for (const sx of [-0.275, 0.275]) {
      const coilGeo = this.getCachedAtlasCylGeo(
        0.075,
        0.082,
        0.062,
        10,
        'copper_coils',
        'brass_instrument_trim'
      );
      const coil = new THREE.Mesh(coilGeo, this.assets.facilityAtlasMat);
      coil.position.set(sx, 0.492, 0.16);
      coil.castShadow = true;
      coil.receiveShadow = true;
      g.add(coil);
    }

    // Animated counter-rotating brass/copper feed rollers & central star-wheel
    const buildFeedRoller = (rx: number): THREE.Group => {
      const grp = new THREE.Group();
      grp.position.set(rx, 0.37, -0.09);
      const drumGeo = this.getCachedAtlasCylGeo(
        0.082,
        0.082,
        0.15,
        10,
        'copper_coils',
        'brass_instrument_trim'
      );
      const drum = new THREE.Mesh(drumGeo, this.assets.facilityAtlasMat);
      drum.castShadow = true;
      drum.receiveShadow = true;
      grp.add(drum);
      for (let k = 0; k < 3; k++) {
        const fin = this.addAtlasBox(grp, 0.185, 0.135, 0.024, 0, 0, 0, 'brass_instrument_trim');
        fin.rotation.y = (k * Math.PI) / 3;
      }
      g.add(grp);
      return grp;
    };

    const driveRollerL = buildFeedRoller(-0.185);
    const driveRollerR = buildFeedRoller(0.185);

    const starWheel = new THREE.Group();
    starWheel.position.set(0, 0.516, 0.01);
    const capGeo = this.getCachedAtlasCylGeo(
      0.068,
      0.076,
      0.028,
      8,
      'brass_instrument_trim',
      'copper_coils'
    );
    const cap = new THREE.Mesh(capGeo, this.assets.facilityAtlasMat);
    cap.castShadow = true;
    cap.receiveShadow = true;
    starWheel.add(cap);
    for (let k = 0; k < 3; k++) {
      const spoke = this.addAtlasBox(
        starWheel,
        0.17,
        0.02,
        0.026,
        0,
        0.008,
        0,
        'brass_instrument_trim'
      );
      spoke.rotation.y = (k * Math.PI) / 3;
    }
    g.add(starWheel);

    vis.animParts = { driveRollerL, driveRollerR, starWheel };

    // 4. Crisp 3D directional chevrons (3 amber intakes -> 1 prominent emerald Front output)
    this.addChevron(g, 0, 0.118, 0.4, 0, 0.56, this.assets.chevronIntakeMat);
    this.addChevron(g, -0.4, 0.118, 0, -Math.PI * 0.5, 0.56, this.assets.chevronIntakeMat);
    this.addChevron(g, 0.4, 0.118, 0, Math.PI * 0.5, 0.56, this.assets.chevronIntakeMat);
    this.addChevron(g, 0, 0.122, -0.4, 0, 0.68, this.assets.chevronOutputMat);

    this.addCompactUnitStatusDiode(vis, g, 0.375, 0.388, 0.35, false);
  }

  /**
   * True Rotatable 3D PBR Factorio Logistics Chest (`stash_port`, `1x1`, `0.86m x 0.86m`):
   * Heavy Corten-iron & dark-steel reinforced chest with 4 corner ribs, riveted barrel-domed vault lid
   * (`y = 0.10..0.66m`), brass lock clasps, warm industrial amber stock sight-glass on top, and a single
   * armored loader mouth facing local Front `-Z` (`b.dir`).
   */
  private buildStashPort3D(vis: BuildingVisual): void {
    const g = vis.root;

    const skirt = new THREE.Mesh(this.assets.sootPlaneGeo, this.assets.sootSkirtMat);
    skirt.scale.set(0.98, 1, 0.98);
    skirt.position.y = 0.007;
    skirt.renderOrder = 1;
    g.add(skirt);

    // 1. Grounded 0.86m x 0.86m heavy chamfered dark-iron plinth
    const plinthGeo = this.getCachedChamferedPadGeo(
      0.86,
      0.068,
      0.86,
      0.13,
      'highvolt_carbon',
      'slate_armor'
    );
    const plinth = new THREE.Mesh(plinthGeo, this.assets.facilityDarkWeatheredMat);
    plinth.position.set(0, 0.034, 0.02);
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    // 2. Heavy Corten/slate/carbon chest body + 4 reinforced corner ribs (strictly <= 0.86m x 0.86m)
    this.addAtlasBox(g, 0.78, 0.14, 0.76, 0, 0.135, 0.02, {
      all: 'highvolt_carbon',
      ny: 'highvolt_carbon',
    });
    this.addAtlasBox(g, 0.76, 0.25, 0.74, 0, 0.33, 0.02, {
      px: 'foundry_corten',
      nx: 'foundry_corten',
      pz: 'foundry_corten',
      nz: 'slate_armor',
      py: 'slate_armor',
      ny: 'highvolt_carbon',
    });

    for (const sx of [-1, 1]) {
      for (const sz of [-0.33, 0.37]) {
        this.addAtlasBox(g, 0.092, 0.41, 0.092, sx * 0.372, 0.27, sz, {
          py: 'brass_instrument_trim',
          all: 'slate_armor',
        });
      }
      // Side recessed hoist handles & louver vents
      this.addAtlasBox(g, 0.036, 0.12, 0.32, sx * 0.39, 0.31, 0.02, {
        px: 'louver_vent',
        nx: 'louver_vent',
        all: 'brass_instrument_trim',
      });
    }

    // 3. Riveted barrel-domed turbine-steel vault lid (y = 0.45..0.66m) + brass strapping bands & lock clasps
    this.addAtlasBox(g, 0.81, 0.058, 0.78, 0, 0.478, 0.02, {
      py: 'brass_instrument_trim',
      all: 'slate_armor',
    });
    this.addAtlasBox(g, 0.66, 0.074, 0.74, 0, 0.542, 0.02, {
      py: 'industrial_turbine_roof',
      all: 'slate_armor',
    });
    for (const sx of [-1, 1]) {
      const slope = this.addAtlasBox(g, 0.17, 0.052, 0.73, sx * 0.3, 0.525, 0.02, {
        py: 'industrial_turbine_roof',
        all: 'foundry_corten',
      });
      slope.rotation.z = -sx * 0.38;
    }
    this.addAtlasBox(g, 0.44, 0.058, 0.7, 0, 0.605, 0.02, {
      py: 'industrial_turbine_roof',
      all: 'highvolt_carbon',
    });

    // Transverse riveted brass lid strapping bands
    for (const bz of [-0.15, 0.19]) {
      this.addAtlasBox(g, 0.69, 0.082, 0.062, 0, 0.575, bz, 'brass_instrument_trim');
    }

    // Front & rear heavy brass lock clasps
    for (const lz of [-0.365, 0.405]) {
      this.addAtlasBox(g, 0.13, 0.12, 0.044, 0, 0.455, lz, 'brass_instrument_trim');
      this.addAtlasBox(g, 0.072, 0.068, 0.052, 0, 0.435, lz, 'amber_casing');
    }

    // 4. Compact warm industrial amber stock-level sight-glass on top + single Front (-Z) armored loader mouth
    const spoutMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xb45309,
      emissiveIntensity: 0.78,
      roughness: 0.28,
      metalness: 0.24,
    });
    vis.disposables.push(spoutMat);
    vis.stashSpoutMat = spoutMat;

    this.addAtlasBox(g, 0.27, 0.034, 0.18, 0, 0.642, 0.02, 'brass_instrument_trim');
    this.addBox(g, 0.21, 0.028, 0.11, 0, 0.658, 0.02, spoutMat, false, false);

    const loaderMouth = this.addFactorioPortCowl(g, 0, -0.39, 0, false, spoutMat, 0.58);
    vis.stashChevron = loaderMouth.chevron;
    vis.animParts = { loaderTread: loaderMouth.tread };

    this.addCompactUnitStatusDiode(vis, g, 0.372, 0.495, -0.33, true);
  }

  // ---------------------------------------------------------------------------
  // Collaborative 2.5D Factorio Blueprint Ghosts & Tactical Selection Reticle
  // ---------------------------------------------------------------------------

  private syncGhosts(
    state: WorldState,
    elapsedSec: number,
    cameraPitchRad: number
  ): void {
    for (const [id, gVis] of this.ghostVisuals.entries()) {
      const g = state.ghosts[id];
      if (!g || g.type !== gVis.type || g.placedByColor !== gVis.colorHex) {
        this.ghostsLayer.remove(gVis.root);
        for (const mat of gVis.disposables) {
          mat.dispose();
        }
        this.ghostVisuals.delete(id);
      }
    }

    for (const g of Object.values(state.ghosts)) {
      const beltSpec =
        g.type === 'belt' ? resolveBeltShapeSpec(state, g.x, g.z, g.dir, true) : undefined;

      let gVis = this.ghostVisuals.get(g.id);
      if (
        gVis &&
        g.type === 'belt' &&
        (gVis.beltShapeKey !== beltSpec?.key || gVis.beltDir !== g.dir)
      ) {
        this.ghostsLayer.remove(gVis.root);
        for (const mat of gVis.disposables) {
          mat.dispose();
        }
        this.ghostVisuals.delete(g.id);
        gVis = undefined;
      }

      if (!gVis) {
        gVis = this.createGhostVisual(g, beltSpec);
        this.ghostVisuals.set(g.id, gVis);
        this.ghostsLayer.add(gVis.root);
      }

      const groundY = terrainHeightAt(state, g.x + 0.5, g.z + 0.5);
      gVis.root.position.set(g.x + g.w * 0.5, groundY, g.z + g.h * 0.5);

      if (
        g.type === 'belt' ||
        g.type === 'splitter' ||
        g.type === 'merger' ||
        g.type === 'stash_port'
      ) {
        gVis.root.rotation.y = dirToRotY(g.dir);
        if (gVis.portGroup) {
          gVis.portGroup.rotation.y = 0;
        }
      } else {
        gVis.root.rotation.y = 0;
        if (
          gVis.portGroup &&
          g.type !== 'belt_bridge' &&
          g.type !== 'anchor_core' &&
          g.type !== 'outpost_alpha' &&
          g.type !== 'orbital_spire'
        ) {
          gVis.portGroup.rotation.y = dirToRotY(g.dir);
        }
      }

      const prog = Math.max(0, Math.min(1, g.buildProgress));
      const shimmer = Math.sin(elapsedSec * 7 + g.id) * 0.022;

      if (gVis.isSplineBelt) {
        if (gVis.fillMat) {
          gVis.fillMat.opacity = 0.2 + prog * 0.44 + shimmer * 1.4;
        }
        gVis.bandGroup.position.y = 0.008 + shimmer * 0.65;
      } else {
        if (gVis.spriteSpec && gVis.spritePivot && gVis.spriteMat) {
          const hideFlatGhost = cameraPitchRad >= TOP_DOWN_3D_PITCH_RAD;
          gVis.spritePivot.visible = !hideFlatGhost;
          if (!hideFlatGhost) {
            const pose = computeFactorioSpritePose(gVis.spriteSpec, g.h, cameraPitchRad);
            gVis.spritePivot.position.set(0, pose.hingeY, pose.hingeZ);
            gVis.spritePivot.rotation.x = pose.tiltX;
            gVis.spriteMat.opacity = 0.46 + prog * 0.36 + shimmer * 1.2;
          }
        }
        const fillRatio = Math.max(0.08, prog);
        gVis.fillMesh.scale.y = gVis.maxHeight * fillRatio;
        gVis.fillMesh.position.y = gVis.maxHeight * fillRatio * 0.5 + 0.03;
        gVis.bandGroup.position.y =
          0.06 + prog * (gVis.maxHeight - 0.07) + shimmer;
      }
    }
  }

  private createGhostVisual(g: GhostEntity, beltSpec?: BeltShapeSpec): GhostVisual {
    const root = new THREE.Group();
    const disposables: THREE.Material[] = [];
    const maxHeight = ghostHeightForType(g.type);
    const def = BUILDINGS[g.type];
    const fw = def.w * 0.92;
    const fh = def.h * 0.92;

    const tint = new THREE.Color(g.placedByColor || '#38bdf8');
    const brightTint = tint.clone().lerp(new THREE.Color(0xffffff), 0.45);

    if (g.type === 'belt' && beltSpec) {
      const { treadGeo, frameGeo } = this.getCachedBeltGeometries(beltSpec);

      const shellMat = new THREE.MeshBasicMaterial({
        color: tint,
        transparent: true,
        opacity: 0.22,
        wireframe: true,
        depthWrite: false,
      });
      const fillMat = new THREE.MeshBasicMaterial({
        color: tint,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const bandMat = new THREE.MeshBasicMaterial({
        color: brightTint,
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const chevMat = new THREE.MeshBasicMaterial({
        color: brightTint,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      disposables.push(shellMat, fillMat, bandMat, chevMat);

      const wireFrame = new THREE.Mesh(frameGeo, shellMat);
      wireFrame.position.y = 0.004;
      root.add(wireFrame);

      const glowFrame = new THREE.Mesh(frameGeo, bandMat);
      glowFrame.position.y = 0.005;
      root.add(glowFrame);

      const fillMesh = new THREE.Mesh(treadGeo, fillMat);
      fillMesh.position.y = 0.006;
      root.add(fillMesh);

      const bandGroup = new THREE.Group();
      evalBeltLocalSplineFrame(
        beltSpec.relIn,
        beltSpec.qDyEntry,
        beltSpec.qDyExit,
        0.5,
        SCRATCH_POSE_SAMPLE
      );
      const mid = SCRATCH_POSE_SAMPLE;
      const chev = new THREE.Mesh(this.assets.chevronGeo, chevMat);
      chev.position.set(
        mid.px + mid.ux * 0.135,
        mid.py + mid.uy * 0.135,
        mid.pz + mid.uz * 0.135
      );
      const chevYaw = Math.atan2(-mid.tx, -mid.tz);
      const chevPitch = Math.atan2(mid.ty, Math.max(1e-5, Math.hypot(mid.tx, mid.tz)));
      chev.rotation.set(chevPitch, chevYaw, mid.bankRad, 'YXZ');
      chev.scale.set(0.84, 1, 0.84);
      bandGroup.add(chev);
      root.add(bandGroup);

      return {
        id: g.id,
        type: g.type,
        colorHex: g.placedByColor,
        root,
        fillMesh,
        fillMat,
        bandGroup,
        maxHeight,
        disposables,
        beltShapeKey: beltSpec.key,
        beltDir: g.dir,
        isSplineBelt: true,
      };
    }

    const shellMat = new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.26,
      wireframe: true,
      depthWrite: false,
    });
    const fillMat = new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const bandMat = new THREE.MeshBasicMaterial({
      color: brightTint,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(shellMat, fillMat, bandMat);

    // Translucent Factorio Blueprint Hologram: True 3D silhouettes for pylon & 1x1 logistics, 2.5D Sprite for multi-tile/turret!
    const spriteSpec = FACTORIO_MACHINE_SPRITE_SPECS[g.type];
    const holoGeo =
      g.type === 'relay_pylon'
        ? this.getCachedRelayPylonGeo()
        : g.type === 'splitter' ||
            g.type === 'merger' ||
            g.type === 'stash_port' ||
            g.type === 'belt_bridge'
          ? this.getCachedLogisticsPreviewGeo(g.type)
          : undefined;
    const is3DHoloType = holoGeo !== undefined;

    let spritePivot: THREE.Group | undefined;
    let spriteMat: THREE.MeshBasicMaterial | undefined;
    if (holoGeo) {
      const holoFillMat = new THREE.MeshBasicMaterial({
        color: tint.clone().lerp(new THREE.Color(0xbae6fd), 0.35),
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      });
      const holoWireMat = new THREE.MeshBasicMaterial({
        color: brightTint,
        transparent: true,
        opacity: 0.34,
        wireframe: true,
        depthWrite: false,
      });
      disposables.push(holoFillMat, holoWireMat);

      const holoMesh = new THREE.Mesh(holoGeo, holoFillMat);
      holoMesh.renderOrder = 3;
      root.add(holoMesh);

      const wireMesh = new THREE.Mesh(holoGeo, holoWireMat);
      wireMesh.renderOrder = 4;
      root.add(wireMesh);
    } else if (spriteSpec) {
      const holoTint = tint.clone().lerp(new THREE.Color(0xbae6fd), 0.38);
      spriteMat = new THREE.MeshBasicMaterial({
        color: holoTint,
        map: this.assets.factorioSpritesAtlas,
        transparent: true,
        opacity: 0.64,
        alphaTest: 0.42,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      disposables.push(spriteMat);

      const quadGeo = this.getCachedSpriteQuadGeo(spriteSpec);
      const spriteMesh = new THREE.Mesh(quadGeo, spriteMat);
      spriteMesh.renderOrder = 5;

      spritePivot = new THREE.Group();
      const pose = computeFactorioSpritePose(spriteSpec, def.h, PIONEER_PITCH_RAD);
      spritePivot.position.set(0, pose.hingeY, pose.hingeZ);
      spritePivot.rotation.x = pose.tiltX;
      spritePivot.add(spriteMesh);
      root.add(spritePivot);
    }

    // Crisp footprint corner L-brackets
    const armLen = Math.min(0.28, fw * 0.34);
    const armThick = 0.045;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * fw * 0.5;
        const cz = sz * fh * 0.5;
        const armX = new THREE.Mesh(this.assets.unitBox, bandMat);
        armX.scale.set(armLen, 0.03, armThick);
        armX.position.set(cx - sx * armLen * 0.5, 0.025, cz);
        root.add(armX);

        const armZ = new THREE.Mesh(this.assets.unitBox, bandMat);
        armZ.scale.set(armThick, 0.03, armLen);
        armZ.position.set(cx, 0.025, cz - sz * armLen * 0.5);
        root.add(armZ);
      }
    }

    if (!is3DHoloType && !spriteSpec) {
      const shell = new THREE.Mesh(this.assets.unitBox, shellMat);
      shell.scale.set(fw * 0.98, Math.min(1.4, maxHeight * 0.65), fh * 0.98);
      shell.position.y = Math.min(1.4, maxHeight * 0.65) * 0.5 + 0.03;
      root.add(shell);
    }

    const fillSpan = g.type === 'relay_pylon' ? 0.38 : fw * 0.88;
    const fillMesh = new THREE.Mesh(this.assets.unitBox, fillMat);
    fillMesh.scale.set(fillSpan, maxHeight * 0.1, g.type === 'relay_pylon' ? 0.38 : fh * 0.88);
    fillMesh.position.y = maxHeight * 0.05 + 0.03;
    root.add(fillMesh);

    // Directional belt port chevrons inside `portGroup`
    const portGroup = new THREE.Group();
    if (
      g.type !== 'splitter' &&
      g.type !== 'merger' &&
      g.type !== 'stash_port' &&
      g.type !== 'belt_bridge'
    ) {
      portGroup.rotation.y = dirToRotY(g.dir);
    }
    root.add(portGroup);

    if (g.type === 'belt_bridge') {
      this.addChevron(portGroup, 0, 0.05, -0.34, 0, 0.72, bandMat);
      this.addChevron(portGroup, 0.34, 0.05, 0, -Math.PI * 0.5, 0.72, bandMat);
    } else if (g.type !== 'relay_pylon' && g.type !== 'pulse_turret') {
      if (def.w === 2) {
        this.addChevron(portGroup, -0.5, 0.05, -fh * 0.46, 0, 0.82, bandMat);
        this.addChevron(portGroup, 0.5, 0.05, -fh * 0.46, 0, 0.82, bandMat);
        if (g.type !== 'mining_rig' && g.type !== 'thermal_bank') {
          this.addChevron(portGroup, -0.5, 0.05, fh * 0.46, 0, 0.7, bandMat);
          this.addChevron(portGroup, 0.5, 0.05, fh * 0.46, 0, 0.7, bandMat);
        }
      } else if (def.w === 1) {
        this.addChevron(portGroup, 0, 0.05, -fh * 0.44, 0, 0.82, bandMat);
        if (g.type === 'splitter') {
          this.addChevron(portGroup, -fw * 0.42, 0.05, 0, Math.PI * 0.5, 0.68, bandMat);
          this.addChevron(portGroup, fw * 0.42, 0.05, 0, -Math.PI * 0.5, 0.68, bandMat);
        }
      }
    }

    const bandGroup = new THREE.Group();
    const thickness = 0.042;
    const nBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    nBar.scale.set(fw + 0.05, thickness, thickness);
    nBar.position.z = -fh * 0.5;
    const sBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    sBar.scale.set(fw + 0.05, thickness, thickness);
    sBar.position.z = fh * 0.5;
    const wBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    wBar.scale.set(thickness, thickness, fh + 0.05);
    wBar.position.x = -fw * 0.5;
    const eBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    eBar.scale.set(thickness, thickness, fh + 0.05);
    eBar.position.x = fw * 0.5;
    bandGroup.add(nBar, sBar, wBar, eBar);
    bandGroup.position.y = 0.06;
    root.add(bandGroup);

    return {
      id: g.id,
      type: g.type,
      colorHex: g.placedByColor,
      root,
      portGroup,
      spriteSpec,
      spritePivot,
      spriteMat,
      fillMesh,
      bandGroup,
      maxHeight,
      disposables,
    };
  }

  private updateSelectionRing(
    state: WorldState,
    selectedBuildingId: number | null,
    elapsedSec: number
  ): void {
    if (selectedBuildingId === null) {
      this.selectionGroup.visible = false;
      return;
    }
    const b = state.buildings[selectedBuildingId];
    if (!b) {
      this.selectionGroup.visible = false;
      return;
    }

    this.selectionGroup.visible = true;
    const groundY = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
    const pulse = 1 + Math.sin(elapsedSec * 5.0) * 0.022;
    const hw = (b.w * 0.5 + 0.09) * pulse;
    const hh = (b.h * 0.5 + 0.09) * pulse;

    this.selectionGroup.position.set(b.x + b.w * 0.5, groundY + 0.048, b.z + b.h * 0.5);

    const signs: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    const armLen = Math.min(0.38, hw * 0.48);
    for (let i = 0; i < 4; i++) {
      const [sx, sz] = signs[i];
      const cx = sx * hw;
      const cz = sz * hh;

      const armX = this.selectionCornerArms[i * 2];
      armX.scale.set(armLen, 0.042, 0.065);
      armX.position.set(cx - sx * armLen * 0.5, 0, cz);

      const armZ = this.selectionCornerArms[i * 2 + 1];
      armZ.scale.set(0.065, 0.042, armLen);
      armZ.position.set(cx, 0, cz - sz * armLen * 0.5);
    }

    const spanW = Math.max(0.12, (hw - armLen - 0.06) * 2);
    const spanH = Math.max(0.12, (hh - armLen - 0.06) * 2);
    this.selectionBars[0].scale.set(spanW, 0.03, 0.04);
    this.selectionBars[0].position.set(0, 0, -hh);

    this.selectionBars[1].scale.set(spanW, 0.03, 0.04);
    this.selectionBars[1].position.set(0, 0, hh);

    this.selectionBars[2].scale.set(0.04, 0.03, spanH);
    this.selectionBars[2].position.set(-hw, 0, 0);

    this.selectionBars[3].scale.set(0.04, 0.03, spanH);
    this.selectionBars[3].position.set(hw, 0, 0);
  }

  // ---------------------------------------------------------------------------
  // 11 Painted 3-Slice 2.5D Factorio Belt Cargo Stacks + Curved Spline Motion
  // ---------------------------------------------------------------------------

  private pushLaneItemInstance(
    state: WorldState,
    bType: BuildingType,
    trayIndex: number,
    cx: number,
    baseY: number,
    cz: number,
    lane: BeltLaneItem,
    outDir: Dir,
    archLift: number
  ): number {
    if (trayIndex >= MAX_BELT_TRAYS) return trayIndex;

    const p = Math.max(0, Math.min(1, lane.progress));
    const entryX = DIR_DX[lane.fromDir] * 0.5;
    const entryZ = DIR_DZ[lane.fromDir] * 0.5;
    const exitX = DIR_DX[outDir] * 0.5;
    const exitZ = DIR_DZ[outDir] * 0.5;

    const isOpposite = lane.fromDir === oppositeDir(outDir);
    const isTurn = !isOpposite && lane.fromDir !== outDir;

    let ox: number;
    let oz: number;
    let tx: number;
    let tz: number;

    if (isTurn) {
      const halfPi = Math.PI * 0.5;
      const theta = p * halfPi;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      ox = entryX * (1 - sinT) + exitX * (1 - cosT);
      oz = entryZ * (1 - sinT) + exitZ * (1 - cosT);
      tx = (-entryX * cosT + exitX * sinT) * halfPi;
      tz = (-entryZ * cosT + exitZ * sinT) * halfPi;
    } else {
      ox = entryX + (exitX - entryX) * p;
      oz = entryZ + (exitZ - entryZ) * p;
      tx = exitX - entryX;
      tz = exitZ - entryZ;
    }

    const yaw = Math.atan2(tx, tz);
    let pitchX = 0;
    let rollZ = 0;
    const coasterRideH = 0.122;
    let wx = cx + ox;
    let wy = baseY + coasterRideH;
    let wz = cz + oz;

    if (archLift > 0) {
      const bridgeDeckAt = (absX: number): number => {
        if (absX <= 0.165) return archLift;
        if (absX >= 0.49) return 0;
        const t = (0.49 - absX) / (0.49 - 0.165);
        return t * archLift;
      };
      const dirSignX = tx >= 0 ? 1 : -1;
      const halfSpan = 0.21;
      const hRear = bridgeDeckAt(Math.abs(ox - dirSignX * halfSpan));
      const hMid = bridgeDeckAt(Math.abs(ox));
      const hFront = bridgeDeckAt(Math.abs(ox + dirSignX * halfSpan));

      pitchX = -Math.atan2(hFront - hRear, halfSpan * 2);
      const hop =
        Math.max((hRear + hFront) * 0.5, hMid) + (1 - Math.cos(pitchX)) * 0.11;
      wy = baseY + coasterRideH + hop;
    } else if (bType === 'belt') {
      const qDyEntry = quantizeBeltDeltaY(
        terrainHeightAt(state, cx + entryX, cz + entryZ) - baseY
      );
      const qDyExit = quantizeBeltDeltaY(
        terrainHeightAt(state, cx + exitX, cz + exitZ) - baseY
      );
      const omt = 1 - p;
      const relY = omt * omt * qDyEntry + p * p * qDyExit;
      const ty = -2 * omt * qDyEntry + 2 * p * qDyExit;
      const horizSpeed = Math.max(1e-5, Math.hypot(tx, tz));
      pitchX = -Math.atan2(ty, horizSpeed);

      if (isTurn) {
        const inFwdX = -DIR_DX[lane.fromDir];
        const inFwdZ = -DIR_DZ[lane.fromDir];
        const outFwdX = DIR_DX[outDir];
        const outFwdZ = DIR_DZ[outDir];
        const turnCross = inFwdX * outFwdZ - inFwdZ * outFwdX;
        const slopeTorsion = THREE.MathUtils.clamp(
          (qDyExit - qDyEntry) * 0.08,
          -0.045,
          0.045
        );
        rollZ = turnCross * (BELT_PEAK_BANK_RAD + slopeTorsion) * Math.sin(Math.PI * p);
      }

      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitchX);
      const sinP = Math.sin(pitchX);
      const cosR = Math.cos(rollZ);
      const sinR = Math.sin(rollZ);

      const ux = -sinR * cosY + sinP * cosR * sinY;
      const uy = cosP * cosR;
      const uz = sinR * sinY + sinP * cosR * cosY;

      wx = cx + ox + ux * coasterRideH;
      wy = baseY + relY + uy * coasterRideH;
      wz = cz + oz + uz * coasterRideH;
    }

    // Crisp 5-slice 2.5D painted Factorio item stack seated flush on moving rubber rollers (zero grey coaster trays!)
    const itemKind = lane.item;
    const itemIdx = this.beltCargoCounts[itemKind];
    if (itemIdx < MAX_ITEMS_PER_KIND) {
      const wyCargo = wy - 0.034;
      this.dummyObj.position.set(wx, wyCargo, wz);
      const worldSlopeX = THREE.MathUtils.clamp(
        -Math.sin(yaw) * rollZ + Math.cos(yaw) * pitchX * 0.22,
        -0.14,
        0.14
      );
      const worldBankZ = THREE.MathUtils.clamp(
        Math.cos(yaw) * rollZ + Math.sin(yaw) * pitchX * 0.22,
        -0.14,
        0.14
      );
      this.dummyObj.rotation.set(worldSlopeX, 0, worldBankZ, 'XYZ');
      this.dummyObj.scale.setScalar(1);
      this.dummyObj.updateMatrix();
      this.beltCargoMeshes[itemKind].setMatrixAt(itemIdx, this.dummyObj.matrix);
      this.beltCargoCounts[itemKind] = itemIdx + 1;
    }

    this.dummyObj.rotation.set(0, 0, 0, 'XYZ');
    return trayIndex + 1;
  }

  private updateBeltItems(state: WorldState): void {
    let trayCount = 0;
    for (const itemId of ALL_ITEM_IDS) {
      this.beltCargoCounts[itemId] = 0;
    }

    for (const b of Object.values(state.buildings)) {
      if (
        b.type !== 'belt' &&
        b.type !== 'splitter' &&
        b.type !== 'merger' &&
        b.type !== 'belt_bridge'
      ) {
        continue;
      }

      const cx = b.x + 0.5;
      const cz = b.z + 0.5;
      const baseY = terrainHeightAt(state, cx, cz);

      if (b.type === 'belt_bridge') {
        if (b.bridgeNS) {
          const outNS = oppositeDir(b.bridgeNS.fromDir);
          trayCount = this.pushLaneItemInstance(
            state,
            b.type,
            trayCount,
            cx,
            baseY,
            cz,
            b.bridgeNS,
            outNS,
            0
          );
        }
        if (b.bridgeEW) {
          const outEW = oppositeDir(b.bridgeEW.fromDir);
          trayCount = this.pushLaneItemInstance(
            state,
            b.type,
            trayCount,
            cx,
            baseY,
            cz,
            b.bridgeEW,
            outEW,
            0.484
          );
        }
      } else if (b.beltItem) {
        let outDir: Dir = b.dir;
        if (b.type === 'splitter') {
          const splitDirs: [Dir, Dir, Dir] = [
            b.dir,
            rotateDir(b.dir, 3),
            rotateDir(b.dir, 1),
          ];
          outDir = splitDirs[b.rrIndex % 3];
        }
        trayCount = this.pushLaneItemInstance(
          state,
          b.type,
          trayCount,
          cx,
          baseY,
          cz,
          b.beltItem,
          outDir,
          0
        );
      }
    }

    void trayCount;
    this.beltTrayMesh.count = 0;
    this.beltTrayMesh.visible = false;

    for (const itemId of ALL_ITEM_IDS) {
      const c = this.beltCargoCounts[itemId];
      const mesh = this.beltCargoMeshes[itemId];
      mesh.count = c;
      mesh.visible = c > 0;
      if (c > 0) {
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }
}
