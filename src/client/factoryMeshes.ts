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
import {
  type BespokeItemAsset,
  createBeltTrayGeometry,
  createBespokeItemAssets,
} from './itemGeometries.ts';
import { getWorldTextures } from './textureLibrary.ts';
import {
  type BoxFaceCells,
  createUvBoxGeometry,
  createUvCylinderGeometry,
  type FacilityAtlasCellId,
  getAtlasUvRect,
  remapGeometryToAtlasCell,
} from './uvAtlas.ts';

const MAX_BELT_TRAYS = 4096;
const MAX_ITEMS_PER_KIND = 2048;
const MAX_SMOKE_PUFFS = 384;
const MAX_HEAT_RINGS = 192;
const MAX_SPARKS = 512;
const CARGO_VISUAL_SCALE = 1.14;
const UP_AXIS = new THREE.Vector3(0, 1, 0);
const BELT_SPLINE_SEGMENTS = 14;
const BELT_PEAK_BANK_RAD = 0.145;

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
  // Reduces algebraically to an exact straight ramp line whenever qDyExit === -qDyEntry!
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
  // In +Z-forward 'YXZ' item convention, rollZ = -bankRad tilts Up inward!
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

  // Helper to emit one longitudinal quad strip for profile edge (xA, yA) -> (xB, yB)
  // Outward normal in (R, U) is (-dy, +dx) normalized!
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
        a0x,
        a0y,
        a0z,
        n0x,
        n0y,
        n0z,
        rect.u0,
        v0,
        a1x,
        a1y,
        a1z,
        n1x,
        n1y,
        n1z,
        rect.u0,
        v1,
        b1x,
        b1y,
        b1z,
        n1x,
        n1y,
        n1z,
        rect.u1,
        v1
      );
      pushAccTri(
        acc,
        a0x,
        a0y,
        a0z,
        n0x,
        n0y,
        n0z,
        rect.u0,
        v0,
        b1x,
        b1y,
        b1z,
        n1x,
        n1y,
        n1z,
        rect.u1,
        v1,
        b0x,
        b0y,
        b0z,
        n0x,
        n0y,
        n0z,
        rect.u1,
        v0
      );
    }
  };

  // Top (+U), Right (+R), Bottom (-U), Left (-R)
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
        blx,
        bly,
        blz,
        nx,
        ny,
        nz,
        capUv.u0,
        capUv.v0,
        brx,
        bry,
        brz,
        nx,
        ny,
        nz,
        capUv.u1,
        capUv.v0,
        trx,
        tryY,
        trz,
        nx,
        ny,
        nz,
        capUv.u1,
        capUv.v1
      );
      pushAccTri(
        acc,
        blx,
        bly,
        blz,
        nx,
        ny,
        nz,
        capUv.u0,
        capUv.v0,
        trx,
        tryY,
        trz,
        nx,
        ny,
        nz,
        capUv.u1,
        capUv.v1,
        tlx,
        tly,
        tlz,
        nx,
        ny,
        nz,
        capUv.u0,
        capUv.v1
      );
    } else {
      pushAccTri(
        acc,
        blx,
        bly,
        blz,
        nx,
        ny,
        nz,
        capUv.u0,
        capUv.v0,
        trx,
        tryY,
        trz,
        nx,
        ny,
        nz,
        capUv.u1,
        capUv.v1,
        brx,
        bry,
        brz,
        nx,
        ny,
        nz,
        capUv.u1,
        capUv.v0
      );
      pushAccTri(
        acc,
        blx,
        bly,
        blz,
        nx,
        ny,
        nz,
        capUv.u0,
        capUv.v0,
        tlx,
        tly,
        tlz,
        nx,
        ny,
        nz,
        capUv.u0,
        capUv.v1,
        trx,
        tryY,
        trz,
        nx,
        ny,
        nz,
        capUv.u1,
        capUv.v1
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

  // 1. Continuous 14-segment Rubberized Scrolling Tread (width 0.74m, thickness 0.09m, top y(t) + 0.10m)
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

  const cobaltRect = getAtlasUvRect('cobalt_clean_plate');
  const ivoryRect = getAtlasUvRect('ivory_clean_trim');
  const stealthRect = getAtlasUvRect('carbon_stealth_plate');
  const conduitRect = getAtlasUvRect('aether_conduit');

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

  const cobaltStripUv = insetRect(cobaltRect, 0.15, 0.85);
  const ivoryStripUv = insetRect(ivoryRect, 0.18, 0.82);
  const stealthStripUv = insetRect(stealthRect, 0.15, 0.85);

  // 2. Swept Sub-Deck Chassis Pan under tread (seals underside on elevated/sloped ramps)
  emitSweptBoxTube(
    frameAcc,
    samples,
    0,
    BELT_SPLINE_SEGMENTS,
    -0.39,
    0.39,
    -0.004,
    0.014,
    stealthStripUv,
    stealthStripUv,
    cobaltStripUv,
    cobaltStripUv,
    stealthStripUv,
    true,
    true
  );

  // 3. Swept Cobalt-Steel Side Channels (`cobalt_clean_plate`) & Ivory/Titanium Top Guide Rails (`ivory_clean_trim` at +0.165m)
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
      cobaltStripUv,
      stealthStripUv,
      cobaltStripUv,
      cobaltStripUv,
      cobaltStripUv,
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
      ivoryStripUv,
      cobaltStripUv,
      ivoryStripUv,
      ivoryStripUv,
      ivoryStripUv,
      capA,
      capB
    );
  };

  for (const side of [-1, 1] as const) {
    const hasMerge = side < 0 ? spec.hasLeftMerge : spec.hasRightMerge;
    if (!hasMerge) {
      emitSideChannelSpan(side, 0, BELT_SPLINE_SEGMENTS, true, true);
      // 2 exterior machined side stiffener ribs at segments 3..4 and 10..11
      for (const ribSeg of [3, 10]) {
        const ribXL = side < 0 ? -0.482 : 0.452;
        const ribXR = side < 0 ? -0.452 : 0.482;
        emitSweptBoxTube(
          frameAcc,
          samples,
          ribSeg,
          ribSeg + 1,
          ribXL,
          ribXR,
          0.012,
          0.138,
          ivoryStripUv,
          stealthStripUv,
          cobaltStripUv,
          cobaltStripUv,
          cobaltStripUv,
          true,
          true
        );
      }
    } else {
      // Leave clean open merge throat in outer rail across segments 2..12 where tributary chute joins!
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

    // Upstream/South cheek rail curving smoothly from tile border into main belt's rear rail stub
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
      cobaltStripUv,
      stealthStripUv,
      cobaltStripUv,
      cobaltStripUv,
      cobaltStripUv,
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
      ivoryStripUv,
      cobaltStripUv,
      ivoryStripUv,
      ivoryStripUv,
      ivoryStripUv,
      true,
      true
    );

    // Downstream/North entry collar + `aether_conduit` merge lip indicator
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
      cobaltStripUv,
      stealthStripUv,
      cobaltStripUv,
      cobaltStripUv,
      cobaltStripUv,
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
      insetRect(conduitRect, 0.2, 0.8),
      cobaltStripUv,
      ivoryStripUv,
      ivoryStripUv,
      ivoryStripUv,
      true,
      true
    );
  };

  if (spec.hasLeftMerge) addTributaryChute(-1);
  if (spec.hasRightMerge) addTributaryChute(1);

  // 5. Two Grounded Cobalt Support Stanchions reaching down to min(0, dyEntry, dyExit)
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

      const legBox = createUvBoxGeometry(0.078, legH, 0.088, 'cobalt_clean_plate');
      legBox.rotateY(yaw);
      legBox.translate(lx, groundFloorY + legH * 0.5, lz);
      appendTransformedGeo(frameAcc, legBox);

      const padBox = createUvBoxGeometry(0.112, 0.032, 0.122, {
        py: 'endfield_apron',
        all: 'carbon_stealth_plate',
      });
      padBox.rotateY(yaw);
      padBox.translate(lx, groundFloorY + 0.016, lz);
      appendTransformedGeo(frameAcc, padBox);
    }

    if (st.py - groundFloorY > 0.15) {
      const braceY = groundFloorY + (st.py - groundFloorY) * 0.52;
      const braceBox = createUvBoxGeometry(0.76, 0.048, 0.058, 'carbon_stealth_plate');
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

function needsStatusPip(type: BuildingType): boolean {
  return (
    type === 'mining_rig' ||
    type === 'refiner' ||
    type === 'planter' ||
    type === 'assembler' ||
    type === 'thermal_bank' ||
    type === 'pulse_turret' ||
    type === 'stash_port' ||
    type === 'outpost_alpha' ||
    type === 'orbital_spire'
  );
}

function pipHeightForType(type: BuildingType): number {
  switch (type) {
    case 'anchor_core':
      return 4.95;
    case 'outpost_alpha':
      return 4.05;
    case 'orbital_spire':
      return 5.65;
    case 'relay_pylon':
      return 4.1;
    case 'mining_rig':
      return 2.42;
    case 'refiner':
      return 2.58;
    case 'assembler':
      return 2.18;
    case 'planter':
      return 1.58;
    case 'thermal_bank':
      return 1.98;
    case 'pulse_turret':
      return 1.48;
    case 'stash_port':
      return 1.08;
    default:
      return 0.9;
  }
}

function ghostHeightForType(type: BuildingType): number {
  switch (type) {
    case 'relay_pylon':
      return 3.65;
    case 'mining_rig':
      return 1.95;
    case 'refiner':
      return 2.15;
    case 'assembler':
      return 1.85;
    case 'thermal_bank':
      return 1.65;
    case 'planter':
      return 1.35;
    case 'pulse_turret':
      return 1.15;
    case 'stash_port':
      return 0.85;
    case 'belt_bridge':
      return 0.68;
    case 'splitter':
    case 'merger':
      return 0.48;
    case 'belt':
      return 0.22;
    default:
      return 2.2;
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

/** Concave parabolic dish profile UV-mapped onto `ivory_clean_trim` in `facility_atlas`. */
function createParabolicDishGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = 0.02 + t * 0.5;
    const y = t * t * 0.2;
    pts.push(new THREE.Vector2(r, y));
  }
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return remapGeometryToAtlasCell(geo, 'ivory_clean_trim');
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

interface SharedAssets {
  // Texture references for live UV scrolling on moving conveyor belts
  beltTreadTex: THREE.Texture;
  beltTreadBumpTex: THREE.Texture;

  // Shared Geometries
  unitBox: THREE.BoxGeometry;
  cylUnit: THREE.CylinderGeometry;
  coneDrill: THREE.ConeGeometry;
  sphereUnit: THREE.SphereGeometry;
  domeHemi: THREE.SphereGeometry;
  meridianArch: THREE.TorusGeometry;
  meridianArchAmber: THREE.TorusGeometry;
  domeGlazeRing: THREE.TorusGeometry;
  anchorHaloOuter: THREE.TorusGeometry;
  anchorHaloInner: THREE.TorusGeometry;
  spireCollarRing: THREE.TorusGeometry;
  haloInnerTorus: THREE.TorusGeometry;
  pylonRing: THREE.TorusGeometry;
  augerFlightAmber: THREE.TorusGeometry;
  augerFlightSteel: THREE.TorusGeometry;
  stashOuterRing: THREE.TorusGeometry;
  stashInnerRing: THREE.TorusGeometry;
  radarDish: THREE.BufferGeometry;
  radarRim: THREE.TorusGeometry;
  pipGeo: THREE.OctahedronGeometry;
  chevronGeo: THREE.BufferGeometry;
  skyBeamInner: THREE.BufferGeometry;
  skyBeamMid: THREE.BufferGeometry;
  skyBeamOuter: THREE.BufferGeometry;
  skyCoronaRing: THREE.TorusGeometry;
  smokePuffGeo: THREE.IcosahedronGeometry;
  heatRingGeo: THREE.TorusGeometry;
  sparkGeo: THREE.OctahedronGeometry;
  itemTrayGeo: THREE.BufferGeometry;
  bespokeItems: Record<ItemId, BespokeItemAsset>;

  // Unified 32-Cell 4096x2048 PBR + Emissive Opinionated Livery Facility Atlas Materials
  facilityAtlasMat: THREE.MeshStandardMaterial;
  facilityAtlasDoubleMat: THREE.MeshStandardMaterial;

  // Supporting Trim, Belt & Dynamic State Materials
  steelTrim: THREE.MeshStandardMaterial;
  copperMat: THREE.MeshStandardMaterial;
  goldTrim: THREE.MeshStandardMaterial;
  beltTrackMat: THREE.MeshStandardMaterial;
  rollerBed: THREE.MeshStandardMaterial;

  // Calibrated Emissives
  cyanGlow: THREE.MeshStandardMaterial;
  cyanDimGlow: THREE.MeshStandardMaterial;
  amberGlow: THREE.MeshStandardMaterial;
  goldGlow: THREE.MeshStandardMaterial;
  stashGoldRingMat: THREE.MeshStandardMaterial;
  stashCyanRingMat: THREE.MeshStandardMaterial;
  emeraldGlow: THREE.MeshStandardMaterial;
  coralGlow: THREE.MeshStandardMaterial;
  chevronCyan: THREE.MeshStandardMaterial;
  chevronAmber: THREE.MeshStandardMaterial;
  glassDome: THREE.MeshPhysicalMaterial;
  planterGrowMat: THREE.MeshStandardMaterial;
  floraLeaf: THREE.MeshStandardMaterial;
  floraTurquoiseLeaf: THREE.MeshStandardMaterial;
  floraPodMat: THREE.MeshStandardMaterial;
  floraStemMat: THREE.MeshStandardMaterial;
  selectMat: THREE.MeshBasicMaterial;
  selectAccentMat: THREE.MeshBasicMaterial;
  itemTrayMat: THREE.MeshStandardMaterial;

  // Particle VFX Materials
  smokePuffMat: THREE.MeshStandardMaterial;
  heatRingMat: THREE.MeshBasicMaterial;
  sparkMat: THREE.MeshBasicMaterial;
}

function createSharedAssets(): SharedAssets {
  const tex = getWorldTextures();

  const domeHemi = new THREE.SphereGeometry(0.84, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5);

  const heatRingGeo = new THREE.TorusGeometry(1, 0.06, 6, 20);
  heatRingGeo.rotateX(Math.PI * 0.5);

  // Pure un-mudded albedo (0xffffff) + crisp masked emissive response (1.12)
  const facilityAtlasParams: THREE.MeshStandardMaterialParameters = {
    color: 0xffffff,
    map: tex.facilityAtlasAlbedo,
    bumpMap: tex.facilityAtlasBump,
    bumpScale: 0.032,
    roughnessMap: tex.facilityAtlasRoughness,
    roughness: 0.88,
    metalness: 0.24,
    emissiveMap: tex.facilityAtlasEmissive,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.12,
  };

  return {
    beltTreadTex: tex.beltTread,
    beltTreadBumpTex: tex.beltTreadBump,

    unitBox: new THREE.BoxGeometry(1, 1, 1),
    cylUnit: new THREE.CylinderGeometry(1, 1, 1, 16),
    coneDrill: remapGeometryToAtlasCell(new THREE.ConeGeometry(0.36, 0.82, 10), 'steel_ribbing'),
    sphereUnit: new THREE.SphereGeometry(1, 14, 12),
    domeHemi,
    meridianArch: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.855, 0.026, 8, 24, Math.PI),
      'brass_instrument_trim'
    ),
    meridianArchAmber: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.855, 0.026, 8, 24, Math.PI),
      'brass_instrument_trim'
    ),
    domeGlazeRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.695, 0.024, 8, 24),
      'ivory_clean_trim'
    ),
    anchorHaloOuter: new THREE.TorusGeometry(0.7, 0.04, 10, 32),
    anchorHaloInner: new THREE.TorusGeometry(0.49, 0.03, 8, 28),
    spireCollarRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.72, 0.04, 8, 28),
      'brass_instrument_trim'
    ),
    haloInnerTorus: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.56, 0.032, 8, 28),
      'brass_instrument_trim'
    ),
    pylonRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.3, 0.042, 10, 24),
      'brass_instrument_trim'
    ),
    augerFlightAmber: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.28, 0.038, 7, 18),
      'brass_instrument_trim'
    ),
    augerFlightSteel: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.28, 0.038, 7, 18),
      'steel_ribbing'
    ),
    stashOuterRing: new THREE.TorusGeometry(0.29, 0.028, 8, 26),
    stashInnerRing: new THREE.TorusGeometry(0.2, 0.02, 8, 22),
    radarDish: createParabolicDishGeometry(),
    radarRim: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.52, 0.024, 8, 20),
      'vermilion_hazard_trim'
    ),
    pipGeo: new THREE.OctahedronGeometry(0.11, 0),
    chevronGeo: createChevronGeometry(),
    // Confined tapered skybeam spanning y = 1.8..8.8 (height = 7.0)
    skyBeamInner: createFeatheredBeamGeometry(0.055, 0.135, 7.0),
    skyBeamMid: createFeatheredBeamGeometry(0.12, 0.25, 7.0),
    skyBeamOuter: createFeatheredBeamGeometry(0.21, 0.38, 7.0),
    skyCoronaRing: new THREE.TorusGeometry(0.42, 0.026, 8, 24),
    smokePuffGeo: new THREE.IcosahedronGeometry(1, 1),
    heatRingGeo,
    sparkGeo: new THREE.OctahedronGeometry(1, 0),
    itemTrayGeo: createBeltTrayGeometry(),
    bespokeItems: createBespokeItemAssets(),

    // 32-Cell Opinionated Livery Facility PBR + Masked Emissive Atlas Materials
    facilityAtlasMat: new THREE.MeshStandardMaterial(facilityAtlasParams),
    facilityAtlasDoubleMat: new THREE.MeshStandardMaterial({
      ...facilityAtlasParams,
      side: THREE.DoubleSide,
    }),

    // Supporting Machined Metals & Live Scrolling Belt Tread
    steelTrim: new THREE.MeshStandardMaterial({
      color: 0x7c8ea3,
      roughness: 0.38,
      metalness: 0.76,
    }),
    copperMat: new THREE.MeshStandardMaterial({
      color: 0xc27838,
      roughness: 0.32,
      metalness: 0.76,
    }),
    goldTrim: new THREE.MeshStandardMaterial({
      color: 0xd9a01b,
      roughness: 0.34,
      metalness: 0.72,
    }),
    beltTrackMat: new THREE.MeshStandardMaterial({
      color: 0xdbeafe,
      map: tex.beltTread,
      bumpMap: tex.beltTreadBump,
      bumpScale: 0.018,
      roughness: 0.72,
      metalness: 0.22,
    }),
    rollerBed: new THREE.MeshStandardMaterial({
      color: 0x0f1520,
      roughness: 0.84,
      metalness: 0.12,
    }),

    // Calibrated Emissives (zero neon purple, zero bloom whiteout!)
    cyanGlow: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.08,
      roughness: 0.26,
      metalness: 0.2,
    }),
    cyanDimGlow: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.52,
      roughness: 0.3,
      metalness: 0.2,
    }),
    amberGlow: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.05,
      roughness: 0.28,
      metalness: 0.2,
    }),
    goldGlow: new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xfbbf24,
      emissiveIntensity: 1.02,
      roughness: 0.24,
      metalness: 0.24,
    }),
    stashGoldRingMat: new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.86,
      roughness: 0.26,
      metalness: 0.28,
    }),
    stashCyanRingMat: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.84,
      roughness: 0.26,
      metalness: 0.22,
    }),
    emeraldGlow: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.98,
      roughness: 0.28,
      metalness: 0.18,
    }),
    coralGlow: new THREE.MeshStandardMaterial({
      color: 0xfb7185,
      emissive: 0xf43f5e,
      emissiveIntensity: 0.98,
      roughness: 0.28,
      metalness: 0.2,
    }),
    chevronCyan: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.46,
      roughness: 0.32,
      metalness: 0.22,
    }),
    chevronAmber: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.54,
      roughness: 0.32,
      metalness: 0.22,
    }),
    glassDome: new THREE.MeshPhysicalMaterial({
      color: 0x12384a,
      transparent: true,
      opacity: 0.085,
      roughness: 0.24,
      metalness: 0.0,
      reflectivity: 0.28,
      envMapIntensity: 0.28,
      flatShading: false,
      depthWrite: false,
    }),
    planterGrowMat: new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x0d9488,
      emissiveIntensity: 0.46,
      roughness: 0.34,
      metalness: 0.18,
    }),
    floraLeaf: new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x047857,
      emissiveIntensity: 0.28,
      roughness: 0.44,
      metalness: 0.06,
    }),
    floraTurquoiseLeaf: new THREE.MeshStandardMaterial({
      color: 0x2dd4bf,
      emissive: 0x0f766e,
      emissiveIntensity: 0.32,
      roughness: 0.42,
      metalness: 0.06,
    }),
    floraPodMat: new THREE.MeshStandardMaterial({
      color: 0xbef264,
      emissive: 0x84cc16,
      emissiveIntensity: 0.78,
      roughness: 0.26,
      metalness: 0.08,
    }),
    floraStemMat: new THREE.MeshStandardMaterial({
      color: 0x065f46,
      roughness: 0.64,
      metalness: 0.08,
    }),
    selectMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.94,
    }),
    selectAccentMat: new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.9,
    }),
    itemTrayMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.58,
    }),

    smokePuffMat: new THREE.MeshStandardMaterial({
      color: 0xfffaf2,
      roughness: 0.9,
      metalness: 0.0,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    }),
    heatRingMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    sparkMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };
}

interface BuildingVisual {
  id: number;
  type: BuildingType;
  root: THREE.Group;
  disposables: THREE.Material[];
  pipMesh?: THREE.Mesh;
  pipMat?: THREE.MeshBasicMaterial;
  coreSphere?: THREE.Group;
  haloOuter?: THREE.Group;
  haloInner?: THREE.Group;
  spoutMats?: [
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
  ];
  pointLight?: THREE.PointLight;
  radarPivot?: THREE.Group;
  dynamicCoreMat?: THREE.MeshStandardMaterial;
  beaconMat?: THREE.MeshStandardMaterial;
  skyBeamGroup?: THREE.Group;
  skyBeamInnerMat?: THREE.MeshBasicMaterial;
  skyBeamMidMat?: THREE.MeshBasicMaterial;
  skyBeamOuterMat?: THREE.MeshBasicMaterial;
  spireRingGroup?: THREE.Group;
  spireGimbalA?: THREE.Mesh;
  spireGimbalB?: THREE.Mesh;
  drillGroup?: THREE.Group;
  kellyDriveGroup?: THREE.Group;
  kellyGear?: THREE.Group;
  crucibleMat?: THREE.MeshStandardMaterial;
  recipeMat?: THREE.MeshStandardMaterial;
  skimmerPivot?: THREE.Group;
  refinerFerriumGroup?: THREE.Group;
  refinerQuartzGroup?: THREE.Group;
  refinerBioGroup?: THREE.Group;
  refinerQuartzShutter?: THREE.Group;
  refinerBioShutter?: THREE.Group;
  floraGroup?: THREE.Group;
  floraPods?: THREE.Group[];
  gantryBridge?: THREE.Group;
  armBase?: THREE.Group;
  armFore?: THREE.Group;
  armTipMat?: THREE.MeshStandardMaterial;
  pylonTopMat?: THREE.MeshStandardMaterial;
  turbineRotor?: THREE.Group;
  turretHead?: THREE.Group;
  turretBarrelL?: THREE.Group;
  turretBarrelR?: THREE.Group;
  turretYaw: number;
  stashVortexMesh?: THREE.Mesh;
  stashInnerRing?: THREE.Mesh;
  stashCrystal?: THREE.Mesh;
  stashChevron?: THREE.Mesh;
  stashCoreMat?: THREE.MeshStandardMaterial;
  stashSpoutMat?: THREE.MeshStandardMaterial;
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
  private heatRingPool: ParticleSlot[];
  private sparkPool: ParticleSlot[];
  private smokeCursor: number;
  private heatRingCursor: number;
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

    // Instanced metallic carrier pallet mesh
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

    // 11 Bespoke vertex-colored 3D cargo InstancedMeshes (scaled 1.14x atop pallets)
    const cargoMeshes = {} as Record<ItemId, THREE.InstancedMesh>;
    const cargoCounts = {} as Record<ItemId, number>;
    for (const itemId of ALL_ITEM_IDS) {
      const asset = this.assets.bespokeItems[itemId];
      const im = new THREE.InstancedMesh(asset.geometry, asset.material, MAX_ITEMS_PER_KIND);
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

    // Living Factory Plumes, Heat Rings & Sparks
    this.smokeMesh = new THREE.InstancedMesh(
      this.assets.smokePuffGeo,
      this.assets.smokePuffMat,
      MAX_SMOKE_PUFFS
    );
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    this.group.add(this.smokeMesh);

    this.heatRingMesh = new THREE.InstancedMesh(
      this.assets.heatRingGeo,
      this.assets.heatRingMat,
      MAX_HEAT_RINGS
    );
    this.heatRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.heatRingMesh.frustumCulled = false;
    this.heatRingMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.heatRingMesh.count = 0;
    this.heatRingMesh.visible = false;
    this.group.add(this.heatRingMesh);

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
    this.heatRingPool = createParticlePool(MAX_HEAT_RINGS);
    this.sparkPool = createParticlePool(MAX_SPARKS);
    this.smokeCursor = 0;
    this.heatRingCursor = 0;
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
    dt: number
  ): void {
    // Live UV scroll along -Z forward transport direction on all conveyor belt treads
    const scroll = -((elapsedSec * BELT_SPEED) % 1);
    this.assets.beltTreadTex.offset.y = scroll;
    this.assets.beltTreadBumpTex.offset.y = scroll;

    this.syncBuildings(state, elapsedSec, dt);
    this.syncGhosts(state, elapsedSec);
    this.updateSelectionRing(state, selectedBuildingId, elapsedSec);
    this.updateBeltItems(state);
    this.updateParticles(dt);
  }

  public dispose(): void {
    for (const vis of this.buildingVisuals.values()) {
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
      const asset = this.assets.bespokeItems[itemId];
      asset.geometry.dispose();
      asset.material.dispose();
      this.beltCargoMeshes[itemId].dispose();
    }
    this.beltTrayMesh.dispose();
    this.smokeMesh.dispose();
    this.heatRingMesh.dispose();
    this.sparkMesh.dispose();

    const a = this.assets;
    a.unitBox.dispose();
    a.cylUnit.dispose();
    a.coneDrill.dispose();
    a.sphereUnit.dispose();
    a.domeHemi.dispose();
    a.meridianArch.dispose();
    a.meridianArchAmber.dispose();
    a.domeGlazeRing.dispose();
    a.anchorHaloOuter.dispose();
    a.anchorHaloInner.dispose();
    a.spireCollarRing.dispose();
    a.haloInnerTorus.dispose();
    a.pylonRing.dispose();
    a.augerFlightAmber.dispose();
    a.augerFlightSteel.dispose();
    a.stashOuterRing.dispose();
    a.stashInnerRing.dispose();
    a.radarDish.dispose();
    a.radarRim.dispose();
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
    a.facilityAtlasDoubleMat.dispose();
    a.steelTrim.dispose();
    a.copperMat.dispose();
    a.goldTrim.dispose();
    a.beltTrackMat.dispose();
    a.rollerBed.dispose();
    a.cyanGlow.dispose();
    a.cyanDimGlow.dispose();
    a.amberGlow.dispose();
    a.goldGlow.dispose();
    a.stashGoldRingMat.dispose();
    a.stashCyanRingMat.dispose();
    a.emeraldGlow.dispose();
    a.coralGlow.dispose();
    a.chevronCyan.dispose();
    a.chevronAmber.dispose();
    a.glassDome.dispose();
    a.planterGrowMat.dispose();
    a.floraLeaf.dispose();
    a.floraTurquoiseLeaf.dispose();
    a.floraPodMat.dispose();
    a.floraStemMat.dispose();
    a.selectMat.dispose();
    a.selectAccentMat.dispose();
    a.itemTrayMat.dispose();
    a.smokePuffMat.dispose();
    a.heatRingMat.dispose();
    a.sparkMat.dispose();
  }

  // ---------------------------------------------------------------------------
  // Living Industrial Smoke Plumes, Plasma Rings, Drill Sparks & Bio-Spores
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
    p.gravity = 0.12;
    p.s0 = s0;
    p.s1 = s1;
    p.r = this.scratchColor.r;
    p.g = this.scratchColor.g;
    p.b = this.scratchColor.b;
    p.spin = (Math.random() - 0.5) * 1.4;
  }

  private spawnHeatRing(
    wx: number,
    wy: number,
    wz: number,
    vy: number,
    s0: number,
    s1: number,
    life: number,
    hex: number
  ): void {
    const p = this.heatRingPool[this.heatRingCursor];
    this.heatRingCursor = (this.heatRingCursor + 1) % MAX_HEAT_RINGS;
    this.scratchColor.setHex(hex);
    p.active = true;
    p.age = 0;
    p.life = life;
    p.x = wx;
    p.y = wy;
    p.z = wz;
    p.vx = 0;
    p.vy = vy;
    p.vz = 0;
    p.gravity = 0;
    p.s0 = s0;
    p.s1 = s1;
    p.r = this.scratchColor.r;
    p.g = this.scratchColor.g;
    p.b = this.scratchColor.b;
    p.spin = 0;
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

  private updateParticles(dt: number): void {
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
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const env = Math.sin(Math.pow(t, 0.62) * Math.PI);
      const s = (p.s0 + (p.s1 - p.s0) * t) * Math.max(0.02, env);
      this.dummyObj.position.set(p.x, p.y, p.z);
      this.dummyObj.rotation.set(p.age * p.spin, p.age * 0.6, 0);
      this.dummyObj.scale.set(s, s * 0.82, s);
      this.dummyObj.updateMatrix();
      this.smokeMesh.setMatrixAt(smokeCount, this.dummyObj.matrix);

      const shade = 1 - t * 0.35;
      this.scratchColor.setRGB(p.r * shade, p.g * shade, p.b * shade);
      this.smokeMesh.setColorAt(smokeCount, this.scratchColor);
      smokeCount++;
    }
    this.smokeMesh.count = smokeCount;
    this.smokeMesh.visible = smokeCount > 0;
    if (smokeCount > 0) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    }

    let ringCount = 0;
    for (let i = 0; i < MAX_HEAT_RINGS; i++) {
      const p = this.heatRingPool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const t = p.age / p.life;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const s = p.s0 + (p.s1 - p.s0) * t;
      const fade = Math.sin(t * Math.PI) * (1 - t * 0.35);
      this.dummyObj.position.set(p.x, p.y, p.z);
      this.dummyObj.rotation.set(0, p.age * 1.2, 0);
      this.dummyObj.scale.set(s, Math.max(0.25, 1 - t * 0.6), s);
      this.dummyObj.updateMatrix();
      this.heatRingMesh.setMatrixAt(ringCount, this.dummyObj.matrix);

      this.scratchColor.setRGB(p.r * fade, p.g * fade, p.b * fade);
      this.heatRingMesh.setColorAt(ringCount, this.scratchColor);
      ringCount++;
    }
    this.heatRingMesh.count = ringCount;
    this.heatRingMesh.visible = ringCount > 0;
    if (ringCount > 0) {
      this.heatRingMesh.instanceMatrix.needsUpdate = true;
      if (this.heatRingMesh.instanceColor) this.heatRingMesh.instanceColor.needsUpdate = true;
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

  private syncBuildings(state: WorldState, elapsedSec: number, dt: number): void {
    for (const [id, vis] of this.buildingVisuals.entries()) {
      const b = state.buildings[id];
      if (!b || b.type !== vis.type) {
        this.buildingsLayer.remove(vis.root);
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
      vis.root.rotation.y = b.type === 'belt_bridge' ? 0 : dirToRotY(b.dir);

      this.animateBuildingVisual(vis, b, state, enemiesList, turretRange2, elapsedSec, dt);
    }
  }

  private animateBuildingVisual(
    vis: BuildingVisual,
    b: BuildingEntity,
    state: WorldState,
    enemiesList: WorldState['enemies'][number][],
    turretRange2: number,
    elapsedSec: number,
    dt: number
  ): void {
    const phase = b.id * 0.73;
    const rootX = vis.root.position.x;
    const rootY = vis.root.position.y;
    const rootZ = vis.root.position.z;
    const rotY = vis.root.rotation.y;

    if (vis.pipMesh && vis.pipMat) {
      let showPip = true;
      let status: MachineStatus = b.status;

      if (b.type === 'outpost_alpha') {
        showPip = !state.outpostReclaimed;
        status = b.powered ? 'working' : 'starved';
      } else if (b.type === 'orbital_spire') {
        showPip = !state.spireCompleted;
        status = b.powered ? 'working' : 'no_power';
      }

      vis.pipMesh.visible = showPip;
      if (showPip) {
        const baseH = pipHeightForType(b.type);
        vis.pipMesh.position.y = baseH + Math.sin(elapsedSec * 3.0 + phase) * 0.035;
        vis.pipMesh.rotation.y = elapsedSec * 1.6 + phase;

        if (status === 'no_power') {
          const pulse = 0.55 + 0.45 * Math.sin(elapsedSec * 8.5 + phase);
          vis.pipMat.color.setHex(0xef4444);
          vis.pipMesh.scale.set(0.95 + pulse * 0.3, 1.15 + pulse * 0.35, 0.95 + pulse * 0.3);
        } else if (status === 'starved') {
          vis.pipMat.color.setHex(0xf59e0b);
          vis.pipMesh.scale.set(0.88, 1.05, 0.88);
        } else if (status === 'output_full') {
          vis.pipMat.color.setHex(0xf8fafc);
          vis.pipMesh.scale.set(0.95, 1.12, 0.95);
        } else if (status === 'working') {
          vis.pipMat.color.setHex(0x34d399);
          const s = 0.54 + Math.sin(elapsedSec * 3.8 + phase) * 0.05;
          vis.pipMesh.scale.set(s, s * 1.2, s);
        } else {
          vis.pipMat.color.setHex(0x38bdf8);
          vis.pipMesh.scale.set(0.52, 0.62, 0.52);
        }
      }
    }

    switch (b.type) {
      case 'anchor_core': {
        const bob = Math.sin(elapsedSec * 2.0) * 0.04;
        if (vis.coreSphere) {
          vis.coreSphere.position.y = 4.16 + bob;
          vis.coreSphere.rotation.y = elapsedSec * 0.8;
        }
        if (vis.haloOuter) {
          vis.haloOuter.position.y = 4.16 + bob * 0.5;
          vis.haloOuter.rotation.y = elapsedSec * 0.55;
          vis.haloOuter.rotation.x = 0.46 + Math.sin(elapsedSec * 0.9) * 0.14;
        }
        if (vis.haloInner) {
          vis.haloInner.position.y = 4.16 + bob * 0.5;
          vis.haloInner.rotation.y = -elapsedSec * 1.05;
          vis.haloInner.rotation.z = -0.5 + Math.cos(elapsedSec * 1.15) * 0.16;
        }
        if (vis.spoutMats && b.coreOutFilters) {
          for (let d = 0; d < 4; d++) {
            const filter = b.coreOutFilters[d];
            const mat = vis.spoutMats[d];
            if (filter) {
              const c = this.itemColorCache.get(filter)!;
              mat.color.copy(c);
              mat.emissive.copy(c);
              mat.emissiveIntensity = 1.1;
            } else {
              mat.color.setHex(0x38bdf8);
              mat.emissive.setHex(0x0ea5e9);
              mat.emissiveIntensity = 0.45;
            }
          }
        }
        break;
      }

      case 'outpost_alpha': {
        const reclaimed = state.outpostReclaimed;
        if (vis.dynamicCoreMat) {
          if (reclaimed) {
            vis.dynamicCoreMat.color.setHex(0x38bdf8);
            vis.dynamicCoreMat.emissive.setHex(0x0ea5e9);
            vis.dynamicCoreMat.emissiveIntensity = 1.08 + Math.sin(elapsedSec * 3.0) * 0.12;
          } else {
            vis.dynamicCoreMat.color.setHex(0x475569);
            vis.dynamicCoreMat.emissive.setHex(0xd97706);
            vis.dynamicCoreMat.emissiveIntensity = b.powered ? 0.55 : 0.2;
          }
        }
        if (vis.pointLight) {
          if (reclaimed) {
            vis.pointLight.color.setHex(0x38bdf8);
            vis.pointLight.intensity = 1.15;
          } else {
            vis.pointLight.color.setHex(0xf59e0b);
            vis.pointLight.intensity = b.powered ? 0.42 : 0.12;
          }
        }
        if (vis.beaconMat) {
          if (reclaimed) {
            vis.beaconMat.color.setHex(0x34d399);
            vis.beaconMat.emissive.setHex(0x10b981);
            vis.beaconMat.emissiveIntensity = 1.05;
          } else {
            const blink = Math.max(0.1, Math.sin(elapsedSec * 4.6));
            vis.beaconMat.color.setHex(0xf59e0b);
            vis.beaconMat.emissive.setHex(0xf59e0b);
            vis.beaconMat.emissiveIntensity = 0.25 + blink * 1.05;
          }
        }
        if (vis.radarPivot) {
          if (reclaimed) {
            vis.radarPivot.rotation.y = elapsedSec * 1.45;
          } else {
            vis.radarPivot.rotation.y = -0.5 + Math.sin(elapsedSec * 0.65) * 0.16;
          }
        }
        if (vis.spoutMats && b.coreOutFilters) {
          for (let d = 0; d < 4; d++) {
            const filter = b.coreOutFilters[d];
            const mat = vis.spoutMats[d];
            if (reclaimed && filter) {
              const c = this.itemColorCache.get(filter)!;
              mat.color.copy(c);
              mat.emissive.copy(c);
              mat.emissiveIntensity = 1.08;
            } else if (reclaimed) {
              mat.color.setHex(0x38bdf8);
              mat.emissive.setHex(0x0284c7);
              mat.emissiveIntensity = 0.48;
            } else {
              mat.color.setHex(0x384b62);
              mat.emissive.setHex(0x92400e);
              mat.emissiveIntensity = 0.15;
            }
          }
        }
        break;
      }

      case 'orbital_spire': {
        const beamActive =
          (state.wave.kind === 'spire' && state.wave.active) || state.spireCompleted;
        const chargeRatio = Math.min(1, state.spireCoresDelivered / 20);

        if (
          vis.skyBeamGroup &&
          vis.skyBeamInnerMat &&
          vis.skyBeamMidMat &&
          vis.skyBeamOuterMat
        ) {
          vis.skyBeamGroup.visible = beamActive;
          if (beamActive) {
            const pulse = 0.88 + Math.sin(elapsedSec * 6.5) * 0.12;
            vis.skyBeamInnerMat.opacity = 0.15 * pulse;
            vis.skyBeamMidMat.opacity = 0.095 * pulse;
            vis.skyBeamOuterMat.opacity = 0.045 * pulse;
            vis.skyBeamGroup.rotation.y = elapsedSec * 0.85;
          }
        }

        const speedScale = beamActive
          ? 2.6
          : b.powered
            ? 0.55 + chargeRatio * 1.55
            : 0.18;
        if (vis.spireRingGroup) {
          vis.spireRingGroup.rotation.y += dt * speedScale;
          vis.spireRingGroup.position.y =
            4.1 + Math.sin(elapsedSec * 2.2) * (beamActive ? 0.08 : 0.04);
        }
        if (vis.spireGimbalA) {
          vis.spireGimbalA.rotation.x += dt * speedScale * 1.15;
        }
        if (vis.spireGimbalB) {
          vis.spireGimbalB.rotation.z -= dt * speedScale * 1.45;
        }
        if (vis.dynamicCoreMat) {
          if (beamActive) {
            vis.dynamicCoreMat.color.setHex(0xe0f2fe);
            vis.dynamicCoreMat.emissive.setHex(0x38bdf8);
            vis.dynamicCoreMat.emissiveIntensity = 1.28;
          } else if (b.powered) {
            vis.dynamicCoreMat.color.setHex(0xfde047);
            vis.dynamicCoreMat.emissive.setHex(0xfbbf24);
            vis.dynamicCoreMat.emissiveIntensity = 0.58 + chargeRatio * 0.65;
          } else {
            vis.dynamicCoreMat.color.setHex(0x475569);
            vis.dynamicCoreMat.emissive.setHex(0x0ea5e9);
            vis.dynamicCoreMat.emissiveIntensity = 0.2;
          }
        }
        if (vis.pointLight) {
          vis.pointLight.intensity = beamActive
            ? 1.65
            : b.powered
              ? 0.55 + chargeRatio * 0.75
              : 0.15;
        }
        break;
      }

      case 'mining_rig': {
        if (vis.drillGroup) {
          if (b.status === 'working') {
            vis.spinPhase += dt * 11.5;
            vis.drillGroup.rotation.y = vis.spinPhase;
            vis.drillGroup.position.y =
              0.55 + Math.abs(Math.sin(elapsedSec * 12 + phase)) * 0.1;

            if (vis.kellyDriveGroup) {
              vis.kellyDriveGroup.position.y =
                1.74 + Math.sin(elapsedSec * 18 + phase) * 0.015;
            }
            if (vis.kellyGear) {
              vis.kellyGear.rotation.y = vis.spinPhase;
            }

            vis.sparkTimer += dt;
            if (vis.sparkTimer >= 0.09) {
              vis.sparkTimer = 0;
              const res = getUnderlyingResource(state, b);
              const sparkHex =
                res === 'quartz'
                  ? 0x38bdf8
                  : res === 'vita_patch'
                    ? 0x34d399
                    : 0xf59e0b;
              const ang = Math.random() * Math.PI * 2;
              const spd = 0.75 + Math.random() * 0.7;
              this.spawnSpark(
                rootX + Math.cos(ang) * 0.26,
                rootY + 0.2,
                rootZ + Math.sin(ang) * 0.26,
                Math.cos(ang) * spd,
                1.15 + Math.random() * 0.65,
                Math.sin(ang) * spd,
                -4.8,
                0.036,
                0.36 + Math.random() * 0.16,
                sparkHex
              );
            }
          } else {
            vis.drillGroup.position.y = 0.65;
            if (vis.kellyDriveGroup) {
              vis.kellyDriveGroup.position.y = 1.74;
            }
          }
        }
        break;
      }

      case 'refiner': {
        const rId = b.recipeId;
        const isBio = rId === 'bio_weaving' || rId === 'seed_extraction';
        const isQuartz = rId === 'quartz_crushing';

        if (vis.refinerFerriumGroup) {
          vis.refinerFerriumGroup.visible = !isBio && !isQuartz;
        }
        if (vis.refinerQuartzGroup) {
          vis.refinerQuartzGroup.visible = isQuartz;
          if (isQuartz && b.status === 'working') {
            vis.refinerQuartzGroup.rotation.y = elapsedSec * 1.35 + phase;
          }
        }
        if (vis.refinerBioGroup) {
          vis.refinerBioGroup.visible = isBio;
          if (isBio && b.status === 'working') {
            const bioPulse = 1 + Math.sin(elapsedSec * 4.5 + phase) * 0.05;
            vis.refinerBioGroup.scale.set(bioPulse, 1 / bioPulse, bioPulse);
          } else if (isBio) {
            vis.refinerBioGroup.scale.setScalar(1);
          }
        }
        if (vis.refinerQuartzShutter) {
          vis.refinerQuartzShutter.visible = isQuartz;
        }
        if (vis.refinerBioShutter) {
          vis.refinerBioShutter.visible = isBio;
        }

        let activeColor = 0xfbbf24;
        let activeEmissive = 0xf59e0b;
        let idleColor = 0xf59e0b;
        let idleEmissive = 0xd97706;
        let emberHex = 0xf59e0b;
        let smokeHex = 0xe7dcd1; // warm foundry ash/steam

        if (isBio) {
          activeColor = 0x34d399;
          activeEmissive = 0x10b981;
          idleColor = 0x10b981;
          idleEmissive = 0x059669;
          emberHex = 0x34d399;
          smokeHex = 0xd1fae5;
        } else if (isQuartz) {
          activeColor = 0x7dd3fc;
          activeEmissive = 0x38bdf8;
          idleColor = 0x38bdf8;
          idleEmissive = 0x0284c7;
          emberHex = 0x38bdf8;
          smokeHex = 0xe0f2fe;
        }

        const rMat = vis.recipeMat ?? vis.crucibleMat;
        if (rMat) {
          if (b.status === 'working') {
            const glow = 1.04 + Math.sin(elapsedSec * 6.0 + phase) * 0.16;
            rMat.color.setHex(activeColor);
            rMat.emissive.setHex(activeEmissive);
            rMat.emissiveIntensity = glow;
          } else {
            rMat.color.setHex(idleColor);
            rMat.emissive.setHex(idleEmissive);
            rMat.emissiveIntensity = b.powered ? 0.68 : 0.38;
          }
        }
        if (vis.skimmerPivot) {
          if (b.status === 'working' && !isBio && !isQuartz) {
            vis.skimmerPivot.rotation.y = Math.sin(elapsedSec * 2.8 + phase) * 0.48;
          } else {
            vis.skimmerPivot.rotation.y = 0;
          }
        }

        if (b.status === 'working') {
          vis.plumeTimer += dt;
          if (vis.plumeTimer >= 0.2) {
            vis.plumeTimer = 0;
            const cosR = Math.cos(rotY);
            const sinR = Math.sin(rotY);
            const useTall = Math.random() > 0.48;
            const lx = 0.52;
            const ly = useTall ? 2.3 : 2.06;
            const lz = useTall ? 0.36 : 0.02;
            const wx = rootX + lx * cosR + lz * sinR;
            const wz = rootZ - lx * sinR + lz * cosR;

            this.spawnSmoke(
              wx + (Math.random() - 0.5) * 0.05,
              rootY + ly,
              wz + (Math.random() - 0.5) * 0.05,
              0.12 + (Math.random() - 0.5) * 0.14,
              0.72 + Math.random() * 0.26,
              -0.08 + (Math.random() - 0.5) * 0.14,
              0.12,
              0.36,
              1.4 + Math.random() * 0.35,
              smokeHex
            );

            if (Math.random() > 0.3) {
              this.spawnSpark(
                wx + (Math.random() - 0.5) * 0.08,
                rootY + ly,
                wz + (Math.random() - 0.5) * 0.08,
                (Math.random() - 0.5) * 0.28,
                0.95 + Math.random() * 0.45,
                (Math.random() - 0.5) * 0.28,
                -0.35,
                0.028,
                0.75 + Math.random() * 0.3,
                emberHex
              );
            }
          }
        }
        break;
      }

      case 'planter': {
        const prog = Math.max(0, Math.min(1, b.progress));
        if (vis.floraGroup) {
          const growScale =
            b.status === 'working'
              ? 0.68 + prog * 0.32
              : b.powered
                ? 0.76
                : 0.64;
          vis.floraGroup.scale.setScalar(growScale);
          vis.floraGroup.rotation.y = Math.sin(elapsedSec * 1.2 + phase) * 0.08;
        }
        if (vis.floraPods) {
          const podScale =
            b.status === 'working'
              ? 0.68 + prog * 0.38 + Math.sin(elapsedSec * 4.2 + phase) * 0.035
              : 0.75;
          for (const pod of vis.floraPods) {
            pod.scale.setScalar(podScale);
          }
        }
        if (b.status === 'working') {
          vis.sparkTimer += dt;
          if (vis.sparkTimer >= 0.32) {
            vis.sparkTimer = 0;
            const ang = Math.random() * Math.PI * 2;
            const rad = 0.12 + Math.random() * 0.34;
            this.spawnSpark(
              rootX + Math.cos(ang) * rad,
              rootY + 0.42,
              rootZ + Math.sin(ang) * rad,
              (Math.random() - 0.5) * 0.08,
              0.32 + Math.random() * 0.14,
              (Math.random() - 0.5) * 0.08,
              0,
              0.024,
              1.45,
              Math.random() > 0.4 ? 0xbef264 : 0x34d399
            );
          }
        }
        break;
      }

      case 'assembler': {
        if (vis.gantryBridge && vis.armBase && vis.armFore && vis.armTipMat) {
          if (b.status === 'working') {
            vis.spinPhase += dt * 4.2;
            const cycle = b.progress * Math.PI * 2 + vis.spinPhase * 0.35;
            vis.gantryBridge.position.z = Math.cos(cycle) * 0.2;
            vis.armBase.rotation.y = Math.sin(vis.spinPhase) * 0.68;
            vis.armFore.rotation.x = -0.32 + Math.sin(vis.spinPhase * 2.1) * 0.28;
            vis.armTipMat.emissiveIntensity =
              1.05 + Math.sin(elapsedSec * 16 + phase) * 0.25;
          } else {
            vis.gantryBridge.position.z = 0.06;
            vis.armBase.rotation.y = 0.22;
            vis.armFore.rotation.x = -0.18;
            vis.armTipMat.emissiveIntensity = b.powered ? 0.42 : 0.12;
          }
        }
        break;
      }

      case 'relay_pylon': {
        if (vis.pylonTopMat) {
          if (b.powered) {
            vis.pylonTopMat.color.setHex(0x38bdf8);
            vis.pylonTopMat.emissive.setHex(0x0ea5e9);
            vis.pylonTopMat.emissiveIntensity =
              1.05 + Math.sin(elapsedSec * 3.5 + phase) * 0.14;
          } else {
            vis.pylonTopMat.color.setHex(0x64748b);
            vis.pylonTopMat.emissive.setHex(0xd97706);
            vis.pylonTopMat.emissiveIntensity = 0.3;
          }
        }
        break;
      }

      case 'thermal_bank': {
        if (vis.dynamicCoreMat) {
          if (b.status === 'working' && b.fuelKind === 'power_cell') {
            vis.dynamicCoreMat.color.setHex(0x7dd3fc);
            vis.dynamicCoreMat.emissive.setHex(0x06b6d4);
            vis.dynamicCoreMat.emissiveIntensity =
              0.9 + Math.sin(elapsedSec * 8 + phase) * 0.12;
          } else if (b.status === 'working' && b.fuelKind === 'vita_pod') {
            vis.dynamicCoreMat.color.setHex(0x6ee7b7);
            vis.dynamicCoreMat.emissive.setHex(0x10b981);
            vis.dynamicCoreMat.emissiveIntensity =
              0.84 + Math.sin(elapsedSec * 5 + phase) * 0.1;
          } else {
            vis.dynamicCoreMat.color.setHex(0x243244);
            vis.dynamicCoreMat.emissive.setHex(0x0f172a);
            vis.dynamicCoreMat.emissiveIntensity = 0.12;
          }
        }
        if (vis.turbineRotor) {
          if (b.status === 'working') {
            const speed = b.fuelKind === 'power_cell' ? 12.5 : 6.0;
            vis.turbineRotor.rotation.y += dt * speed;
          } else if (b.powered) {
            vis.turbineRotor.rotation.y += dt * 0.45;
          }
        }
        if (b.powered && b.status === 'working' && b.fuelKind) {
          vis.plumeTimer += dt;
          const interval = b.fuelKind === 'power_cell' ? 0.42 : 0.62;
          if (vis.plumeTimer >= interval) {
            vis.plumeTimer = 0;
            const cosR = Math.cos(rotY);
            const sinR = Math.sin(rotY);
            const lz = -0.06;
            const wx = rootX + lz * sinR;
            const wz = rootZ + lz * cosR;
            const ringHex = b.fuelKind === 'power_cell' ? 0x38bdf8 : 0x34d399;
            this.spawnHeatRing(wx, rootY + 1.69, wz, 0.72, 0.36, 0.64, 1.05, ringHex);
          }
        }
        break;
      }

      case 'pulse_turret': {
        if (vis.turretHead) {
          let desiredLocalYaw = Math.sin(elapsedSec * 1.3 + phase) * 0.6;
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
              const worldYaw = Math.atan2(-(targetEnemy.x - cx), -(targetEnemy.z - cz));
              desiredLocalYaw = worldYaw - vis.root.rotation.y;
            }
          } else {
            desiredLocalYaw = 0;
          }
          const blend = 1 - Math.exp(-9 * dt);
          vis.turretYaw += normalizeAngleDiff(desiredLocalYaw, vis.turretYaw) * blend;
          vis.turretHead.rotation.y = vis.turretYaw;

          const firing =
            b.powered && (hasTarget || (b.cooldown > 0.01 && b.cooldown < 0.6));
          if (vis.turretBarrelL && vis.turretBarrelR) {
            if (firing) {
              const kickL = Math.max(0, Math.sin(elapsedSec * 18 + phase)) * 0.06;
              const kickR =
                Math.max(0, Math.sin(elapsedSec * 18 + phase + Math.PI)) * 0.06;
              vis.turretBarrelL.position.z = kickL;
              vis.turretBarrelR.position.z = kickR;
            } else {
              vis.turretBarrelL.position.z = 0;
              vis.turretBarrelR.position.z = 0;
            }
          }
        }
        break;
      }

      case 'stash_port': {
        const isSource = Boolean(b.filterItem);
        const dirSign = isSource ? 1 : -1;
        if (vis.stashVortexMesh) {
          vis.stashVortexMesh.rotation.z += dt * 2.4 * dirSign;
        }
        if (vis.stashInnerRing) {
          vis.stashInnerRing.rotation.y -= dt * 3.1 * dirSign;
          vis.stashInnerRing.rotation.x = 0.55 + Math.sin(elapsedSec * 2.5 + phase) * 0.2;
        }
        if (vis.stashCrystal) {
          vis.stashCrystal.rotation.y += dt * 1.8 * dirSign;
          vis.stashCrystal.position.y = 0.62 + Math.sin(elapsedSec * 3.0 + phase) * 0.025;
        }
        if (vis.stashChevron) {
          vis.stashChevron.rotation.y = isSource ? 0 : Math.PI;
        }
        if (vis.stashCoreMat && vis.stashSpoutMat) {
          if (!b.powered) {
            vis.stashCoreMat.color.setHex(0x475569);
            vis.stashCoreMat.emissive.setHex(0x1e293b);
            vis.stashCoreMat.emissiveIntensity = 0.18;
            vis.stashSpoutMat.color.setHex(0x475569);
            vis.stashSpoutMat.emissive.setHex(0x1e293b);
            vis.stashSpoutMat.emissiveIntensity = 0.18;
          } else if (b.filterItem) {
            const c = this.itemColorCache.get(b.filterItem)!;
            vis.stashCoreMat.color.copy(c);
            vis.stashCoreMat.emissive.copy(c);
            vis.stashCoreMat.emissiveIntensity = 0.9;
            vis.stashSpoutMat.color.setHex(0xfde047);
            vis.stashSpoutMat.emissive.setHex(0xfbbf24);
            vis.stashSpoutMat.emissiveIntensity = 0.85;
          } else {
            vis.stashCoreMat.color.setHex(0x7dd3fc);
            vis.stashCoreMat.emissive.setHex(0x0ea5e9);
            vis.stashCoreMat.emissiveIntensity = 0.84;
            vis.stashSpoutMat.color.setHex(0x38bdf8);
            vis.stashSpoutMat.emissive.setHex(0x0284c7);
            vis.stashSpoutMat.emissiveIntensity = 0.78;
          }
        }
        break;
      }

      default:
        break;
    }
  }

  private createBuildingVisual(b: BuildingEntity, state: WorldState): BuildingVisual {
    const root = new THREE.Group();
    const disposables: THREE.Material[] = [];

    const vis: BuildingVisual = {
      id: b.id,
      type: b.type,
      root,
      disposables,
      turretYaw: 0,
      spinPhase: (b.id % 17) * 0.4,
      plumeTimer: (b.id % 7) * 0.05,
      sparkTimer: (b.id % 5) * 0.04,
    };

    if (needsStatusPip(b.type)) {
      const pipMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      disposables.push(pipMat);
      const pipMesh = new THREE.Mesh(this.assets.pipGeo, pipMat);
      pipMesh.position.set(0, pipHeightForType(b.type), 0);
      root.add(pipMesh);
      vis.pipMesh = pipMesh;
      vis.pipMat = pipMat;
    }

    switch (b.type) {
      case 'anchor_core':
        this.buildAnchorCore(vis);
        break;
      case 'outpost_alpha':
        this.buildOutpostAlpha(vis);
        break;
      case 'orbital_spire':
        this.buildOrbitalSpire(vis);
        break;
      case 'belt':
        this.buildBelt(vis, resolveBeltShapeSpec(state, b.x, b.z, b.dir, true));
        break;
      case 'splitter':
        this.buildSplitter(vis);
        break;
      case 'merger':
        this.buildMerger(vis);
        break;
      case 'belt_bridge':
        this.buildBeltBridge(vis);
        break;
      case 'mining_rig':
        this.buildMiningRig(vis);
        break;
      case 'refiner':
        this.buildRefiner(vis);
        break;
      case 'planter':
        this.buildPlanter(vis);
        break;
      case 'assembler':
        this.buildAssembler(vis);
        break;
      case 'relay_pylon':
        this.buildRelayPylon(vis);
        break;
      case 'thermal_bank':
        this.buildThermalBank(vis);
        break;
      case 'pulse_turret':
        this.buildPulseTurret(vis);
        break;
      case 'stash_port':
        this.buildStashPort(vis);
        break;
    }

    return vis;
  }

  // ---------------------------------------------------------------------------
  // Cached Per-Face & Per-Cylinder UV-Mapped Facility Atlas Builders
  // ---------------------------------------------------------------------------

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
    capCell: FacilityAtlasCellId,
    openEnded: boolean,
    circumferencePanels: number,
    alignOctagon: boolean
  ): THREE.BufferGeometry {
    const key = `c:${rTop.toFixed(3)}:${rBot.toFixed(3)}:${h.toFixed(3)}:${segs}:${sideCell}:${capCell}:${openEnded ? 1 : 0}:${circumferencePanels}:${alignOctagon ? 1 : 0}`;
    let geo = this.atlasGeoCache.get(key);
    if (!geo) {
      geo = createUvCylinderGeometry(
        rTop,
        rBot,
        h,
        segs,
        sideCell,
        capCell,
        openEnded,
        circumferencePanels
      );
      if (alignOctagon) {
        geo.rotateY(Math.PI * 0.125);
      }
      this.atlasGeoCache.set(key, geo);
    }
    return geo;
  }

  /** Adds a real-dimension box with explicit per-face UV mapping onto `facility_atlas`. */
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
    rotateTopQuarterTurns = 0
  ): THREE.Mesh {
    const geo = this.getCachedAtlasBoxGeo(sx, sy, sz, faces, rotateTopQuarterTurns);
    const m = new THREE.Mesh(geo, this.assets.facilityAtlasMat);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** Adds a cylinder or prism with explicit wall & cap UV mapping onto `facility_atlas`. */
  private addAtlasCyl(
    parent: THREE.Object3D,
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    px: number,
    py: number,
    pz: number,
    sideCell: FacilityAtlasCellId,
    capCell: FacilityAtlasCellId = sideCell,
    openEnded = false,
    circumferencePanels = 2,
    castShadow = true
  ): THREE.Mesh {
    const geo = this.getCachedAtlasCylGeo(
      rTop,
      rBot,
      h,
      segs,
      sideCell,
      capCell,
      openEnded,
      circumferencePanels,
      false
    );
    const mat = openEnded
      ? this.assets.facilityAtlasDoubleMat
      : this.assets.facilityAtlasMat;
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** Adds an 8-sided N/E/S/W-aligned octagonal plinth/column UV-mapped onto `facility_atlas`. */
  private addAtlasOct(
    parent: THREE.Object3D,
    radius: number,
    sy: number,
    px: number,
    py: number,
    pz: number,
    sideCell: FacilityAtlasCellId,
    capCell: FacilityAtlasCellId = 'plinth_pad',
    tapered = true,
    circumferencePanels = 4,
    castShadow = true
  ): THREE.Mesh {
    const geo = this.getCachedAtlasCylGeo(
      radius,
      tapered ? radius * 1.05 : radius,
      sy,
      8,
      sideCell,
      capCell,
      false,
      circumferencePanels,
      true
    );
    const m = new THREE.Mesh(geo, this.assets.facilityAtlasMat);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** Connects `A -> B` with a real-dimension per-face UV-mapped structural box girder. */
  private addAtlasStrutBetween(
    parent: THREE.Object3D,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    sx: number,
    sz: number,
    faces: FacilityAtlasCellId | BoxFaceCells,
    castShadow = true
  ): THREE.Mesh {
    this.scratchDir.set(bx - ax, by - ay, bz - az);
    const rawLen = this.scratchDir.length();
    const snappedLen = Math.max(0.02, Math.round(rawLen * 200) / 200);
    const geo = this.getCachedAtlasBoxGeo(sx, snappedLen, sz, faces);
    const m = new THREE.Mesh(geo, this.assets.facilityAtlasMat);
    m.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    if (rawLen > 0.0001) {
      this.scratchDir.divideScalar(rawLen);
      m.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    }
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /** Connects `A -> B` with a UV-mapped cylindrical pipe / hydraulic piston. */
  private addAtlasPipeBetween(
    parent: THREE.Object3D,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radius: number,
    sideCell: FacilityAtlasCellId,
    capCell: FacilityAtlasCellId = 'roof_hatch',
    castShadow = true
  ): THREE.Mesh {
    this.scratchDir.set(bx - ax, by - ay, bz - az);
    const rawLen = this.scratchDir.length();
    const snappedLen = Math.max(0.02, Math.round(rawLen * 200) / 200);
    const geo = this.getCachedAtlasCylGeo(
      radius,
      radius,
      snappedLen,
      12,
      sideCell,
      capCell,
      false,
      2,
      false
    );
    const m = new THREE.Mesh(geo, this.assets.facilityAtlasMat);
    m.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    if (rawLen > 0.0001) {
      this.scratchDir.divideScalar(rawLen);
      m.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    }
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
    castShadow = true
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.assets.unitBox, mat);
    m.scale.set(sx, sy, sz);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private addCyl(
    parent: THREE.Object3D,
    rx: number,
    sy: number,
    rz: number,
    px: number,
    py: number,
    pz: number,
    mat: THREE.Material,
    castShadow = true
  ): THREE.Mesh {
    const m = new THREE.Mesh(this.assets.cylUnit, mat);
    m.scale.set(rx, sy, rz);
    m.position.set(px, py, pz);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  private addPipeBetween(
    parent: THREE.Object3D,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radius: number,
    mat: THREE.Material,
    castShadow = true
  ): THREE.Mesh {
    this.scratchDir.set(bx - ax, by - ay, bz - az);
    const len = this.scratchDir.length();
    const m = new THREE.Mesh(this.assets.cylUnit, mat);
    m.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    if (len > 0.0001) {
      this.scratchDir.divideScalar(len);
      m.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    }
    m.scale.set(radius, len, radius);
    m.castShadow = castShadow;
    m.receiveShadow = true;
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

  /**
   * Builds a direction-aware hooded conveyor port bay UV-mapped onto `facility_atlas`
   * with customizable division-matched cheek, brow, and roof trim cells.
   */
  private addPortHood(
    parent: THREE.Object3D,
    px: number,
    pz: number,
    width: number,
    height: number,
    depth: number,
    outwardRotY = 0,
    flowInward = false,
    chevronMat?: THREE.Material,
    cheekCell: FacilityAtlasCellId = 'cobalt_clean_plate',
    browCell: FacilityAtlasCellId = 'ivory_clean_trim',
    topCell: FacilityAtlasCellId = 'roof_hatch',
    trimMat: THREE.Material = this.assets.steelTrim
  ): THREE.Mesh | undefined {
    const hood = new THREE.Group();
    hood.position.set(px, 0, pz);
    hood.rotation.y = outwardRotY;
    parent.add(hood);

    const sideW = 0.075;
    const innerW = width - sideW * 2;
    const tread = this.addBox(
      hood,
      innerW,
      0.1,
      depth,
      0,
      0.05,
      0,
      this.assets.beltTrackMat,
      false
    );
    if (flowInward) {
      tread.rotation.y = Math.PI;
    }

    const cheekFaces: BoxFaceCells = {
      px: cheekCell,
      nx: cheekCell,
      nz: browCell,
      pz: cheekCell,
      py: cheekCell,
      ny: 'carbon_stealth_plate',
    };
    this.addAtlasBox(
      hood,
      sideW,
      height,
      depth,
      -width * 0.5 + sideW * 0.5,
      height * 0.5,
      0,
      cheekFaces
    );
    this.addAtlasBox(
      hood,
      sideW,
      height,
      depth,
      width * 0.5 - sideW * 0.5,
      height * 0.5,
      0,
      cheekFaces
    );
    this.addAtlasBox(hood, width + 0.02, 0.07, depth, 0, height + 0.035, 0, {
      py: topCell,
      nz: browCell,
      ny: 'carbon_stealth_plate',
      all: cheekCell,
    });
    this.addBox(
      hood,
      width + 0.03,
      0.04,
      0.055,
      0,
      height + 0.042,
      -depth * 0.5 + 0.025,
      trimMat
    );

    if (chevronMat) {
      return this.addChevron(
        hood,
        0,
        height + 0.072,
        -0.01,
        flowInward ? Math.PI : 0,
        0.78,
        chevronMat
      );
    }
    return undefined;
  }

  // ---------------------------------------------------------------------------
  // DIVISION 1 — ENDFIELD COMMAND & PROTOCOL
  // 1. ANCHOR CORE (4x4 Flagship Hub: Ceramic-Ivory, Obsidian, Gold & Cyan)
  // ---------------------------------------------------------------------------

  private buildAnchorCore(vis: BuildingVisual): void {
    const g = vis.root;

    // Grounded 3.94 x 3.94 ([-1.97..+1.97]) Endfield plaza foundation plinth (y = 0.00..0.055)
    // Brings its own crisp architectural apron & brass chamfered coping wherever deployed!
    this.addAtlasBox(g, 3.94, 0.048, 3.94, 0, 0.012, 0, 'carbon_stealth_plate');
    let apronTurn = 0;
    for (const qx of [-1, 1]) {
      for (const qz of [-1, 1]) {
        this.addAtlasBox(
          g,
          1.9,
          0.019,
          1.9,
          qx * 0.96,
          0.0455,
          qz * 0.96,
          {
            py: 'endfield_apron',
            all: 'carbon_stealth_plate',
          },
          false,
          apronTurn % 4
        );
        this.addAtlasBox(
          g,
          0.22,
          0.008,
          0.22,
          qx * 1.85,
          0.059,
          qz * 1.85,
          {
            py: 'gold_quantum',
            all: 'brass_instrument_trim',
          },
          false
        );
        apronTurn++;
      }
    }
    // Non-overlapping brass chamfered perimeter coping & cross-seam inlays at y = 0.036..0.055
    this.addAtlasBox(g, 3.94, 0.019, 0.06, 0, 0.0455, -1.94, 'brass_instrument_trim', false);
    this.addAtlasBox(g, 3.94, 0.019, 0.06, 0, 0.0455, 1.94, 'brass_instrument_trim', false);
    this.addAtlasBox(g, 0.06, 0.019, 3.82, -1.94, 0.0455, 0, 'brass_instrument_trim', false);
    this.addAtlasBox(g, 0.06, 0.019, 3.82, 1.94, 0.0455, 0, 'brass_instrument_trim', false);
    this.addAtlasBox(g, 3.82, 0.019, 0.02, 0, 0.0455, 0, 'brass_instrument_trim', false);
    this.addAtlasBox(g, 0.02, 0.019, 1.9, 0, 0.0455, -0.96, 'brass_instrument_trim', false);
    this.addAtlasBox(g, 0.02, 0.019, 1.9, 0, 0.0455, 0.96, 'brass_instrument_trim', false);

    // Architectural foundation pad (`endfield_apron`) + `carbon_stealth_plate` stepped sills
    this.addAtlasOct(g, 1.64, 0.28, 0, 0.14, 0, 'carbon_stealth_plate', 'endfield_apron', true, 8);
    this.addAtlasOct(g, 1.46, 0.4, 0, 0.48, 0, 'carbon_stealth_plate', 'endfield_apron', true, 4);
    this.addAtlasOct(g, 1.36, 0.07, 0, 0.715, 0, 'brass_instrument_trim', 'endfield_apron', false, 4);

    // Main Endfield Citadel Hull (`endfield_ivory` hero walls + `telemetry_screen` front + `endfield_ivory_roof`)
    const citadelFaces: BoxFaceCells = {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      pz: 'endfield_ivory',
      nz: 'telemetry_screen',
      py: 'endfield_ivory_roof',
      ny: 'carbon_stealth_plate',
    };
    this.addAtlasBox(g, 1.96, 0.82, 1.96, 0, 1.12, 0, citadelFaces, true, 0);

    // 4 Corner Bastions in Endfield Ivory + asymmetric rotated `endfield_ivory_roof` decks + `ivory_clean_trim` buttresses
    let cornerIdx = 0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * 1.52;
        const cz = sz * 1.52;
        this.addAtlasBox(g, 0.56, 0.18, 0.56, cx, 0.09, cz, {
          py: 'endfield_apron',
          all: 'carbon_stealth_plate',
        });
        this.addAtlasBox(
          g,
          0.48,
          0.56,
          0.48,
          cx,
          0.46,
          cz,
          citadelFaces,
          true,
          cornerIdx % 4
        );
        this.addAtlasBox(g, 0.36, 0.07, 0.36, cx, 0.775, cz, 'brass_instrument_trim');
        this.addAtlasPipeBetween(
          g,
          sx * 1.42,
          0.76,
          sz * 1.42,
          sx * 0.94,
          1.34,
          sz * 0.94,
          0.085,
          'ivory_clean_trim',
          'brass_instrument_trim'
        );
        this.addAtlasPipeBetween(
          g,
          sx * 1.26,
          0.88,
          sz * 1.26,
          sx * 0.86,
          1.46,
          sz * 0.86,
          0.052,
          'brass_instrument_trim',
          'brass_instrument_trim'
        );
        cornerIdx++;
      }
    }

    // 4 Dual-Lane N/E/S/W Manifold Bays (`lx = +/-0.50` strictly preserved!)
    const spoutMats: THREE.MeshStandardMaterial[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const bay = new THREE.Group();
      bay.position.set(DIR_DX[d] * 1.75, 0, DIR_DZ[d] * 1.75);
      bay.rotation.y = dirToRotY(d);

      for (const cx of [-1.05, 1.05]) {
        this.addAtlasBox(bay, 0.22, 0.58, 0.46, cx, 0.29, 0, {
          nz: 'telemetry_screen',
          px: cx > 0 ? 'endfield_ivory' : 'ivory_clean_trim',
          nx: cx < 0 ? 'endfield_ivory' : 'ivory_clean_trim',
          pz: 'ivory_clean_trim',
          py: 'endfield_ivory_roof',
          ny: 'carbon_stealth_plate',
        });
        this.addAtlasBox(
          bay,
          0.075,
          0.46,
          0.48,
          cx + (cx < 0 ? -0.12 : 0.12),
          0.23,
          0,
          'brass_instrument_trim'
        );
      }
      this.addAtlasBox(bay, 0.07, 0.54, 0.44, 0, 0.27, 0.01, 'ivory_clean_trim');

      for (const lx of [-0.5, 0.5]) {
        this.addBox(bay, 0.88, 0.1, 0.46, lx, 0.05, 0, this.assets.beltTrackMat, false);
        this.addChevron(bay, lx, 0.705, -0.04, 0, 0.76, this.assets.chevronCyan);
      }

      this.addAtlasBox(
        bay,
        2.28,
        0.11,
        0.48,
        0,
        0.625,
        0.01,
        {
          py: 'endfield_ivory_roof',
          nz: 'ivory_clean_trim',
          ny: 'carbon_stealth_plate',
          all: 'ivory_clean_trim',
        },
        true,
        d % 4
      );
      this.addBox(bay, 2.3, 0.042, 0.07, 0, 0.64, -0.21, this.assets.goldTrim);

      const sMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.48,
        roughness: 0.26,
        metalness: 0.2,
      });
      vis.disposables.push(sMat);
      spoutMats.push(sMat);
      this.addBox(bay, 1.82, 0.08, 0.08, 0, 0.54, -0.21, sMat, false);

      g.add(bay);
    }
    vis.spoutMats = spoutMats as BuildingVisual['spoutMats'];

    // Central PAC Quantum Spire (`aether_conduit` channels + `gold_quantum` core accents + `brass_instrument_trim` collars)
    this.addAtlasOct(g, 0.94, 0.26, 0, 1.64, 0, 'ivory_clean_trim', 'endfield_ivory_roof', true, 4);
    this.addAtlasCyl(g, 0.82, 0.82, 0.16, 16, 0, 1.83, 0, 'brass_instrument_trim', 'gold_quantum', false, 4);
    this.addAtlasOct(g, 0.66, 1.46, 0, 2.46, 0, 'aether_conduit', 'gold_quantum', false, 4);

    for (const ry of [2.04, 2.48, 2.92]) {
      this.addAtlasOct(g, 0.74, 0.09, 0, ry, 0, 'gold_quantum', 'brass_instrument_trim', false, 4);
    }

    // 4 Cardinal Quantum Reticle Escutcheons on Central Spire
    for (let d = 0; d < 4; d++) {
      const qa = (d * Math.PI) / 2;
      const qPlate = this.addAtlasBox(
        g,
        0.34,
        0.38,
        0.08,
        Math.sin(qa) * 0.67,
        2.26,
        Math.cos(qa) * 0.67,
        'gold_quantum'
      );
      qPlate.rotation.y = qa;
    }

    // 4 Buttress Arms in `ivory_clean_trim` + `brass_instrument_trim` collars
    for (let i = 0; i < 4; i++) {
      const diagAngle = (i * Math.PI) / 2 + Math.PI / 4;
      const fin = new THREE.Group();
      fin.rotation.y = diagAngle;
      this.addAtlasStrutBetween(fin, 0, 1.46, 1.24, 0, 2.86, 0.64, 0.18, 0.26, 'ivory_clean_trim');
      this.addAtlasStrutBetween(
        fin,
        0,
        1.48,
        1.32,
        0,
        2.84,
        0.72,
        0.08,
        0.08,
        'brass_instrument_trim'
      );
      this.addAtlasBox(fin, 0.24, 0.1, 0.32, 0, 2.16, 0.94, 'brass_instrument_trim');
      g.add(fin);
    }

    // Cable Crown Collar at y = 3.20 + `gold_quantum` quantum emitter cup
    this.addAtlasOct(g, 0.6, 0.2, 0, 3.2, 0, 'gold_quantum', 'endfield_ivory_roof', false, 4);
    const crownRing = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    crownRing.rotation.x = Math.PI * 0.5;
    crownRing.scale.setScalar(2.1);
    crownRing.position.y = 3.2;
    g.add(crownRing);
    this.addAtlasCyl(
      g,
      0.38,
      0.38,
      0.09,
      12,
      0,
      3.32,
      0,
      'brass_instrument_trim',
      'gold_quantum',
      false,
      2
    );

    // Levitating Aether Core Sphere + Dual Gimbal Rings at y = 4.16
    const coreSphere = new THREE.Group();
    coreSphere.position.y = 4.16;
    const innerSphere = new THREE.Mesh(this.assets.sphereUnit, this.assets.cyanGlow);
    innerSphere.scale.setScalar(0.26);
    coreSphere.add(innerSphere);
    const equatorialBand = new THREE.Mesh(this.assets.stashInnerRing, this.assets.goldTrim);
    equatorialBand.scale.setScalar(1.32);
    coreSphere.add(equatorialBand);
    g.add(coreSphere);
    vis.coreSphere = coreSphere;

    const haloOuter = new THREE.Group();
    haloOuter.position.y = 4.16;
    haloOuter.add(new THREE.Mesh(this.assets.anchorHaloOuter, this.assets.goldGlow));
    for (const sx of [-0.7, 0.7]) {
      this.addAtlasBox(haloOuter, 0.12, 0.12, 0.14, sx, 0, 0, 'brass_instrument_trim', false);
    }
    g.add(haloOuter);
    vis.haloOuter = haloOuter;

    const haloInner = new THREE.Group();
    haloInner.position.y = 4.16;
    haloInner.add(new THREE.Mesh(this.assets.anchorHaloInner, this.assets.cyanGlow));
    for (const sy of [-0.49, 0.49]) {
      this.addAtlasBox(haloInner, 0.1, 0.1, 0.12, 0, sy, 0, 'gold_quantum', false);
    }
    g.add(haloInner);
    vis.haloInner = haloInner;

    const hubLight = new THREE.PointLight(0x38bdf8, 1.3, 11, 1.6);
    hubLight.position.set(0, 4.0, 0);
    g.add(hubLight);
    vis.pointLight = hubLight;
  }

  // ---------------------------------------------------------------------------
  // 2. OUTPOST ALPHA (3x3 Ruggedized Expedition Command, Cable Anchor y=3.20)
  // ---------------------------------------------------------------------------

  private buildOutpostAlpha(vis: BuildingVisual): void {
    const g = vis.root;

    // Frontier Expedition Base (`endfield_apron` + `carbon_stealth_plate` / `pioneer_expedition_weave`)
    this.addAtlasOct(g, 1.18, 0.28, 0, 0.14, 0, 'carbon_stealth_plate', 'endfield_apron', true, 4);
    this.addAtlasOct(g, 1.06, 0.34, 0, 0.45, 0, 'pioneer_expedition_weave', 'endfield_apron', true, 4);
    this.addAtlasOct(g, 0.98, 0.06, 0, 0.65, 0, 'brass_instrument_trim', 'endfield_apron', false, 4);

    // 4 Corner Frontier Outriggers with `vermilion_hazard_trim` bumper accents & rotated `endfield_ivory_roof` caps
    let outIdx = 0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.46, 0.14, 0.46, sx * 1.14, 0.07, sz * 1.14, {
          py: 'endfield_apron',
          all: 'carbon_stealth_plate',
        });
        this.addAtlasBox(
          g,
          0.36,
          0.22,
          0.36,
          sx * 1.06,
          0.24,
          sz * 1.06,
          {
            py: 'endfield_ivory_roof',
            all: 'vermilion_hazard_trim',
          },
          true,
          outIdx % 4
        );
        this.addAtlasStrutBetween(
          g,
          sx * 1.02,
          0.32,
          sz * 1.02,
          sx * 0.72,
          0.74,
          sz * 0.72,
          0.11,
          0.11,
          'ivory_clean_trim'
        );
        outIdx++;
      }
    }

    // Asymmetric Multi-Volume Expedition Command Module (`endfield_ivory` + rotated `endfield_ivory_roof`)
    this.addAtlasBox(
      g,
      1.54,
      0.74,
      1.54,
      0,
      1.04,
      0,
      {
        px: 'endfield_ivory',
        nx: 'endfield_ivory',
        pz: 'endfield_ivory',
        nz: 'telemetry_screen',
        py: 'endfield_ivory_roof',
        ny: 'carbon_stealth_plate',
      },
      true,
      0
    );
    // Asymmetric NW Comms Annex (quarter-turn 1)
    this.addAtlasBox(
      g,
      0.66,
      0.56,
      0.66,
      -0.62,
      1.18,
      0.62,
      {
        px: 'ivory_clean_trim',
        nx: 'endfield_ivory',
        pz: 'endfield_ivory',
        nz: 'pioneer_expedition_weave',
        py: 'endfield_ivory_roof',
        ny: 'carbon_stealth_plate',
      },
      true,
      1
    );
    // Asymmetric NE Telemetry Bay (quarter-turn 2)
    this.addAtlasBox(
      g,
      0.62,
      0.48,
      0.62,
      0.62,
      1.12,
      -0.62,
      {
        px: 'endfield_ivory',
        nx: 'ivory_clean_trim',
        pz: 'ivory_clean_trim',
        nz: 'telemetry_screen',
        py: 'endfield_ivory_roof',
        ny: 'carbon_stealth_plate',
      },
      true,
      2
    );
    // SE Frontier Beacon Shoulder Pylon (`vermilion_hazard_trim` accent + quarter-turn 3 roof)
    this.addAtlasBox(
      g,
      0.52,
      0.64,
      0.52,
      0.62,
      1.18,
      0.62,
      {
        py: 'endfield_ivory_roof',
        ny: 'carbon_stealth_plate',
        all: 'vermilion_hazard_trim',
      },
      true,
      3
    );

    // 4 Directional Sub-Depot Spouts with `telemetry_screen` consoles & `endfield_ivory_roof` cowls
    const spoutMats: THREE.MeshStandardMaterial[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const bay = new THREE.Group();
      bay.position.set(DIR_DX[d] * 1.28, 0, DIR_DZ[d] * 1.28);
      bay.rotation.y = dirToRotY(d);

      for (const cx of [-0.42, 0.42]) {
        this.addAtlasBox(bay, 0.16, 0.44, 0.38, cx, 0.22, 0, {
          nz: 'telemetry_screen',
          px: cx > 0 ? 'endfield_ivory' : 'ivory_clean_trim',
          nx: cx < 0 ? 'endfield_ivory' : 'ivory_clean_trim',
          py: 'ivory_clean_trim',
          all: 'carbon_stealth_plate',
        });
      }
      this.addBox(bay, 0.68, 0.1, 0.38, 0, 0.05, 0, this.assets.beltTrackMat, false);
      this.addChevron(bay, 0, 0.515, -0.04, 0, 0.72, this.assets.chevronCyan);
      this.addAtlasBox(
        bay,
        0.98,
        0.09,
        0.4,
        0,
        0.47,
        0.01,
        {
          py: 'endfield_ivory_roof',
          nz: 'ivory_clean_trim',
          all: 'ivory_clean_trim',
        },
        true,
        d % 4
      );

      const sMat = new THREE.MeshStandardMaterial({
        color: 0x384b62,
        emissive: 0x92400e,
        emissiveIntensity: 0.18,
        roughness: 0.26,
      });
      vis.disposables.push(sMat);
      spoutMats.push(sMat);
      this.addBox(bay, 0.66, 0.075, 0.08, 0, 0.41, -0.17, sMat, false);
      g.add(bay);
    }
    vis.spoutMats = spoutMats as BuildingVisual['spoutMats'];

    // Upper cylindrical reactor core + `ivory_clean_trim` / `brass_instrument_trim` rib cage
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      emissive: 0xd97706,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.2,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    this.addAtlasCyl(
      g,
      0.58,
      0.58,
      0.14,
      16,
      0,
      1.46,
      0,
      'brass_instrument_trim',
      'endfield_ivory_roof',
      false,
      4
    );
    this.addCyl(g, 0.42, 0.92, 0.42, 0, 1.94, 0, coreMat, false);
    this.addAtlasCyl(
      g,
      0.56,
      0.56,
      0.16,
      16,
      0,
      2.42,
      0,
      'ivory_clean_trim',
      'gold_quantum',
      false,
      4
    );

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const rx = Math.cos(a) * 0.5;
      const rz = Math.sin(a) * 0.5;
      const rib = this.addAtlasBox(g, 0.11, 0.96, 0.14, rx, 1.94, rz, 'ivory_clean_trim');
      rib.rotation.y = -a;
      const trim = this.addAtlasBox(
        g,
        0.05,
        0.92,
        0.05,
        Math.cos(a) * 0.57,
        1.94,
        Math.sin(a) * 0.57,
        'brass_instrument_trim'
      );
      trim.rotation.y = -a;
    }
    const hoop = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.facilityAtlasMat);
    hoop.rotation.x = Math.PI * 0.5;
    hoop.scale.setScalar(0.96);
    hoop.position.y = 1.94;
    g.add(hoop);

    // Comms Radar Lattice Mast in `ivory_clean_trim` rising to y = 3.20 cable anchor
    for (const sx of [-0.15, 0.15]) {
      for (const sz of [-0.15, 0.15]) {
        this.addAtlasBox(g, 0.06, 0.78, 0.06, sx, 2.86, sz, 'ivory_clean_trim');
      }
    }
    this.addAtlasBox(g, 0.36, 0.06, 0.36, 0, 2.82, 0, 'brass_instrument_trim');
    this.addAtlasOct(g, 0.34, 0.16, 0, 3.2, 0, 'gold_quantum', 'endfield_ivory_roof', false, 4);
    const cableCollar = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    cableCollar.rotation.x = Math.PI * 0.5;
    cableCollar.scale.setScalar(1.22);
    cableCollar.position.y = 3.2;
    g.add(cableCollar);

    // Frontier Beacon Mast (`vermilion_hazard_trim` collar + glowing dome) on SE shoulder
    this.addAtlasCyl(g, 0.06, 0.06, 0.36, 10, 0.62, 1.64, 0.62, 'ivory_clean_trim');
    this.addAtlasCyl(
      g,
      0.13,
      0.13,
      0.09,
      10,
      0.62,
      1.82,
      0.62,
      'vermilion_hazard_trim',
      'brass_instrument_trim'
    );
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.05,
      roughness: 0.24,
    });
    vis.disposables.push(beaconMat);
    vis.beaconMat = beaconMat;
    const beacon = new THREE.Mesh(this.assets.sphereUnit, beaconMat);
    beacon.scale.set(0.11, 0.14, 0.11);
    beacon.position.set(0.62, 1.94, 0.62);
    g.add(beacon);

    // Rotating Parabolic Radar Dish (`ivory_clean_trim` dish + `vermilion_hazard_trim` rim + `endfield_ivory` pod)
    const radarPivot = new THREE.Group();
    radarPivot.position.set(0, 3.34, 0);
    this.addAtlasCyl(
      radarPivot,
      0.18,
      0.18,
      0.12,
      12,
      0,
      0.04,
      0,
      'ivory_clean_trim',
      'brass_instrument_trim'
    );
    this.addAtlasBox(radarPivot, 0.2, 0.17, 0.24, 0, 0.18, 0.18, {
      pz: 'telemetry_screen',
      py: 'endfield_ivory_roof',
      all: 'endfield_ivory',
    });

    const dishTilt = new THREE.Group();
    dishTilt.position.set(0, 0.24, -0.04);
    dishTilt.rotation.x = -0.92;

    const dishMesh = new THREE.Mesh(
      this.assets.radarDish,
      this.assets.facilityAtlasDoubleMat
    );
    dishMesh.castShadow = true;
    dishTilt.add(dishMesh);

    const rimMesh = new THREE.Mesh(this.assets.radarRim, this.assets.facilityAtlasMat);
    rimMesh.rotation.x = Math.PI * 0.5;
    rimMesh.position.y = 0.2;
    dishTilt.add(rimMesh);

    for (let k = 0; k < 3; k++) {
      const ka = (k * Math.PI * 2) / 3;
      this.addPipeBetween(
        dishTilt,
        Math.cos(ka) * 0.44,
        0.18,
        Math.sin(ka) * 0.44,
        0,
        0.48,
        0,
        0.018,
        this.assets.goldTrim,
        false
      );
    }
    this.addAtlasCyl(
      dishTilt,
      0.055,
      0.055,
      0.09,
      10,
      0,
      0.48,
      0,
      'brass_instrument_trim',
      'gold_quantum',
      false,
      2,
      false
    );
    this.addCyl(dishTilt, 0.038, 0.04, 0.038, 0, 0.43, 0, this.assets.cyanGlow, false);

    radarPivot.add(dishTilt);
    g.add(radarPivot);
    vis.radarPivot = radarPivot;

    const pLight = new THREE.PointLight(0xf59e0b, 0.4, 9.5, 1.6);
    pLight.position.set(0, 2.1, 0);
    g.add(pLight);
    vis.pointLight = pLight;
  }

  // ---------------------------------------------------------------------------
  // 3. ORBITAL SPIRE (4x4 Monumental Ivory & Gold Aerospace Launch Complex)
  // ---------------------------------------------------------------------------

  private buildOrbitalSpire(vis: BuildingVisual): void {
    const g = vis.root;

    // Terraced 4x4 aerospace launch foundation (`endfield_apron`) + `endfield_ivory_roof` upper launch deck
    this.addAtlasOct(g, 1.62, 0.34, 0, 0.17, 0, 'carbon_stealth_plate', 'endfield_apron', true, 8);
    this.addAtlasOct(g, 1.44, 0.44, 0, 0.56, 0, 'endfield_ivory', 'endfield_ivory_roof', true, 4);
    this.addAtlasOct(
      g,
      1.32,
      0.08,
      0,
      0.82,
      0,
      'brass_instrument_trim',
      'endfield_ivory_roof',
      false,
      4
    );

    // 4 Asymmetric Rotated Launch Deck Plates framing the central resonance well
    let deckTurn = 0;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(
          g,
          0.62,
          0.05,
          0.62,
          sx * 0.72,
          0.865,
          sz * 0.72,
          {
            py: 'endfield_ivory_roof',
            all: 'ivory_clean_trim',
          },
          false,
          deckTurn % 4
        );
        deckTurn++;
      }
    }

    this.addCyl(g, 0.68, 0.03, 0.68, 0, 0.875, 0, this.assets.rollerBed, false);
    const wellGlow = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.cyanDimGlow);
    wellGlow.rotation.x = Math.PI * 0.5;
    wellGlow.scale.setScalar(1.06);
    wellGlow.position.y = 0.89;
    g.add(wellGlow);
    const goldRim = new THREE.Mesh(this.assets.spireCollarRing, this.assets.goldTrim);
    goldRim.rotation.x = Math.PI * 0.5;
    goldRim.scale.set(1.62, 1.62, 0.75);
    goldRim.position.y = 0.865;
    g.add(goldRim);

    // 4 Dual-Lane Stabilizer Core Intake Ports on N/E/S/W (`lx = +/-0.50` strictly preserved!)
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const port = new THREE.Group();
      port.position.set(DIR_DX[d] * 1.75, 0, DIR_DZ[d] * 1.75);
      port.rotation.y = dirToRotY(d);

      for (const cx of [-1.05, 1.05]) {
        this.addAtlasBox(port, 0.2, 0.46, 0.44, cx, 0.23, 0, {
          nz: 'gold_quantum',
          py: 'endfield_ivory_roof',
          ny: 'carbon_stealth_plate',
          all: 'ivory_clean_trim',
        });
      }
      this.addAtlasBox(port, 0.07, 0.44, 0.42, 0, 0.22, 0.01, 'brass_instrument_trim');

      for (const lx of [-0.5, 0.5]) {
        const tread = this.addBox(
          port,
          0.88,
          0.1,
          0.44,
          lx,
          0.05,
          0,
          this.assets.beltTrackMat,
          false
        );
        tread.rotation.y = Math.PI;
        this.addChevron(port, lx, 0.545, -0.02, Math.PI, 0.76, this.assets.chevronAmber);
      }
      this.addAtlasBox(
        port,
        2.26,
        0.08,
        0.46,
        0,
        0.5,
        0.01,
        {
          py: 'endfield_ivory_roof',
          nz: 'gold_quantum',
          ny: 'carbon_stealth_plate',
          all: 'ivory_clean_trim',
        },
        true,
        d % 4
      );
      this.addBox(port, 1.8, 0.05, 0.07, 0, 0.44, -0.2, this.assets.goldGlow, false);
      g.add(port);
    }

    // 4 Diagonal Aerospace Buttresses in `ivory_clean_trim` + `brass_instrument_trim`
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.52, 0.24, 0.52, sx * 1.54, 0.12, sz * 1.54, {
          py: 'endfield_apron',
          all: 'carbon_stealth_plate',
        });
        this.addAtlasBox(g, 0.42, 0.24, 0.42, sx * 1.46, 0.34, sz * 1.46, {
          py: 'gold_quantum',
          all: 'endfield_ivory',
        });
        this.addAtlasStrutBetween(
          g,
          sx * 1.42,
          0.42,
          sz * 1.42,
          sx * 0.96,
          1.45,
          sz * 0.54,
          0.18,
          0.18,
          'ivory_clean_trim'
        );
        this.addAtlasPipeBetween(
          g,
          sx * 1.24,
          0.74,
          sz * 1.24,
          sx * 0.88,
          1.72,
          sz * 0.42,
          0.068,
          'brass_instrument_trim',
          'gold_quantum'
        );
      }
    }

    // Twin Primary Launch Pylons (`endfield_ivory` + `gold_quantum`, inner `aether_conduit` accelerator channels)
    for (const side of [-1, 1]) {
      const prong = new THREE.Group();
      prong.position.set(side * 0.82, 0.78, 0);
      prong.rotation.z = side * 0.042;

      this.addAtlasBox(
        prong,
        0.48,
        4.25,
        0.74,
        0,
        2.12,
        0,
        {
          px: side < 0 ? 'aether_conduit' : 'endfield_ivory',
          nx: side > 0 ? 'aether_conduit' : 'endfield_ivory',
          pz: 'endfield_ivory',
          nz: 'endfield_ivory',
          py: 'endfield_ivory_roof',
          ny: 'carbon_stealth_plate',
        },
        true,
        side > 0 ? 2 : 0
      );
      // Outer Gold-Quantum Aerospace Spine
      this.addAtlasBox(prong, 0.24, 3.88, 0.56, side * 0.16, 1.96, 0, {
        px: side > 0 ? 'gold_quantum' : 'ivory_clean_trim',
        nx: side < 0 ? 'gold_quantum' : 'ivory_clean_trim',
        py: 'endfield_ivory_roof',
        all: 'ivory_clean_trim',
      });
      const crownTip = this.addAtlasBox(
        prong,
        0.36,
        0.5,
        0.56,
        -side * 0.06,
        4.34,
        0,
        {
          py: 'endfield_ivory_roof',
          all: 'gold_quantum',
        }
      );
      crownTip.rotation.z = side * 0.28;

      for (const ry of [0.65, 1.45, 2.25, 3.05, 3.9]) {
        this.addAtlasBox(
          prong,
          0.54,
          0.09,
          0.8,
          0,
          ry,
          0,
          ry > 2.5 ? 'brass_instrument_trim' : 'ivory_clean_trim'
        );
      }

      // Induction coil collars along lower-mid flank
      for (const cy of [0.95, 1.2, 1.7, 1.95]) {
        this.addAtlasCyl(
          prong,
          0.3,
          0.3,
          0.14,
          12,
          side * 0.14,
          cy,
          0,
          'copper_coils',
          'brass_instrument_trim',
          false,
          2
        );
      }

      this.addAtlasBox(prong, 0.09, 0.42, 0.28, -side * 0.24, 3.3, 0, 'gold_quantum', false);
      g.add(prong);
    }

    // Clamped r = 0.72 Cable Collar + Central Cable-Anchor Hub at y = 3.20
    const collar = new THREE.Mesh(this.assets.spireCollarRing, this.assets.facilityAtlasMat);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.y = 3.2;
    g.add(collar);
    this.addAtlasBox(g, 1.6, 0.09, 0.14, 0, 3.2, 0, 'ivory_clean_trim');
    this.addAtlasOct(g, 0.24, 0.18, 0, 3.2, 0, 'aether_conduit', 'gold_quantum', false, 4);
    const hubInsulator = new THREE.Mesh(this.assets.pylonRing, this.assets.cyanGlow);
    hubInsulator.rotation.x = Math.PI * 0.5;
    hubInsulator.scale.setScalar(0.88);
    hubInsulator.position.y = 3.2;
    g.add(hubInsulator);

    // Multi-Gimbal Levitating Stabilizer Core Gyroscope at y = 4.10
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xfbbf24,
      emissiveIntensity: 0.7,
      roughness: 0.22,
      metalness: 0.26,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    const spireRingGroup = new THREE.Group();
    spireRingGroup.position.y = 4.1;

    const coreOct = new THREE.Mesh(this.assets.pipGeo, coreMat);
    coreOct.scale.set(2.6, 3.7, 2.6);
    spireRingGroup.add(coreOct);

    const gimbalA = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.goldGlow);
    gimbalA.scale.setScalar(0.96);
    gimbalA.rotation.x = 0.5;
    spireRingGroup.add(gimbalA);
    vis.spireGimbalA = gimbalA;

    const gimbalB = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.cyanGlow);
    gimbalB.scale.setScalar(0.76);
    gimbalB.rotation.y = Math.PI * 0.5;
    spireRingGroup.add(gimbalB);
    vis.spireGimbalB = gimbalB;

    g.add(spireRingGroup);
    vis.spireRingGroup = spireRingGroup;

    // Confined, Feathered Tapered Skybeam strictly within y = 1.8..8.8 (height = 7.0, opacity <= 0.16)
    const skyBeamGroup = new THREE.Group();
    skyBeamGroup.position.y = 1.8;
    skyBeamGroup.visible = false;

    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      vertexColors: true,
      transparent: true,
      opacity: 0.15,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const midMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      vertexColors: true,
      transparent: true,
      opacity: 0.095,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      vertexColors: true,
      transparent: true,
      opacity: 0.045,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const coronaMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    vis.disposables.push(innerMat, midMat, outerMat, coronaMat);
    vis.skyBeamInnerMat = innerMat;
    vis.skyBeamMidMat = midMat;
    vis.skyBeamOuterMat = outerMat;

    const bInner = new THREE.Mesh(this.assets.skyBeamInner, innerMat);
    bInner.position.y = 3.5; // local 1.8 + 3.5 +/- 3.5 => y = 1.8..8.8
    const bMid = new THREE.Mesh(this.assets.skyBeamMid, midMat);
    bMid.position.y = 3.5;
    const bOuter = new THREE.Mesh(this.assets.skyBeamOuter, outerMat);
    bOuter.position.y = 3.5;
    const corona = new THREE.Mesh(this.assets.skyCoronaRing, coronaMat);
    corona.rotation.x = Math.PI * 0.5;
    corona.position.y = 2.3; // y = 4.1 at gimbal core

    skyBeamGroup.add(bInner, bMid, bOuter, corona);
    g.add(skyBeamGroup);
    vis.skyBeamGroup = skyBeamGroup;

    const spireLight = new THREE.PointLight(0x38bdf8, 0.7, 11, 1.6);
    spireLight.position.set(0, 4.1, 0);
    g.add(spireLight);
    vis.pointLight = spireLight;
  }

  // ---------------------------------------------------------------------------
  // DIVISION 3 — COBALT PRECISION ROBOTICS & LOGISTICS
  // 4. LOGISTICS SUITE: BELT, SPLITTER, MERGER, BELT_BRIDGE (1x1)
  // ---------------------------------------------------------------------------

  private buildBeltBase(parent: THREE.Group): void {
    // Live scrolling rubberized belt tread (`tex.beltTread`)
    this.addBox(parent, 0.78, 0.1, 0.996, 0, 0.05, 0, this.assets.beltTrackMat, false);

    // Two-tone Cobalt-Steel (`cobalt_clean_plate`) channels + Ivory/Titanium (`ivory_clean_trim`) guide rails
    for (const sx of [-1, 1]) {
      this.addAtlasBox(
        parent,
        0.075,
        0.145,
        0.996,
        sx * 0.425,
        0.0725,
        0,
        'cobalt_clean_plate',
        false
      );
      this.addAtlasBox(
        parent,
        0.062,
        0.04,
        0.996,
        sx * 0.425,
        0.165,
        0,
        'ivory_clean_trim',
        false
      );
      for (const sz of [-0.3, 0.3]) {
        this.addAtlasBox(
          parent,
          0.04,
          0.13,
          0.08,
          sx * 0.472,
          0.065,
          sz,
          {
            py: 'ivory_clean_trim',
            all: 'cobalt_clean_plate',
          },
          false
        );
      }
    }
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

  private rebuildBeltVisual(vis: BuildingVisual, spec: BeltShapeSpec): void {
    while (vis.root.children.length > 0) {
      vis.root.remove(vis.root.children[0]);
    }
    const { treadGeo, frameGeo } = this.getCachedBeltGeometries(spec);

    const treadMesh = new THREE.Mesh(treadGeo, this.assets.beltTrackMat);
    treadMesh.castShadow = false;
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

  private buildSplitter(vis: BuildingVisual): void {
    const g = vis.root;
    this.addBox(g, 0.68, 0.1, 0.996, 0, 0.05, 0, this.assets.beltTrackMat, false);
    const leftTread = this.addBox(
      g,
      0.68,
      0.1,
      0.156,
      -0.42,
      0.05,
      0,
      this.assets.beltTrackMat,
      false
    );
    leftTread.rotation.y = Math.PI * 0.5;
    const rightTread = this.addBox(
      g,
      0.68,
      0.1,
      0.156,
      0.42,
      0.05,
      0,
      this.assets.beltTrackMat,
      false
    );
    rightTread.rotation.y = -Math.PI * 0.5;

    // Grounded Cobalt corner piers
    for (const sx of [-0.41, 0.41]) {
      for (const sz of [-0.41, 0.41]) {
        this.addAtlasBox(g, 0.18, 0.34, 0.18, sx, 0.17, sz, {
          py: 'cobalt_clean_plate',
          nz: sz < 0 ? 'vermilion_hazard_trim' : 'cobalt_clean_plate',
          all: 'cobalt_clean_plate',
        });
      }
    }

    // Rear single intake collar (`cobalt_clean_plate`) + 3 Signal-Vermilion/Amber output diverter hoods
    this.addAtlasBox(g, 0.84, 0.08, 0.14, 0, 0.31, 0.42, 'cobalt_clean_plate');
    this.addAtlasBox(g, 0.88, 0.095, 0.16, 0, 0.32, -0.42, 'vermilion_hazard_trim');
    this.addAtlasBox(g, 0.16, 0.095, 0.86, -0.42, 0.32, 0, 'vermilion_hazard_trim');
    this.addAtlasBox(g, 0.16, 0.095, 0.86, 0.42, 0.32, 0, 'vermilion_hazard_trim');

    // Deep `cobalt_robotics` side walls + `industrial_turbine_roof` diverter housing
    this.addAtlasBox(g, 0.78, 0.21, 0.78, 0, 0.285, 0, {
      px: 'cobalt_robotics',
      nx: 'cobalt_robotics',
      pz: 'cobalt_clean_plate',
      nz: 'vermilion_hazard_trim',
      py: 'industrial_turbine_roof',
      ny: 'cobalt_clean_plate',
    });

    // Flared Signal-Amber / Vermilion Y-Diverter Hood across front & sides (`1 -> 2/3` split silhouette!)
    this.addAtlasBox(g, 0.72, 0.055, 0.34, 0, 0.415, -0.18, {
      py: 'vermilion_hazard_trim',
      nz: 'amber_casing',
      all: 'amber_casing',
    });
    this.addAtlasBox(g, 0.26, 0.05, 0.48, -0.24, 0.41, 0.04, 'amber_casing');
    this.addAtlasBox(g, 0.26, 0.05, 0.48, 0.24, 0.41, 0.04, 'amber_casing');

    // Twin forward chevrons + side diverter chevrons
    this.addChevron(g, -0.14, 0.448, -0.19, 0, 0.62, this.assets.chevronAmber);
    this.addChevron(g, 0.14, 0.448, -0.19, 0, 0.62, this.assets.chevronAmber);
    this.addChevron(g, -0.25, 0.44, 0.06, Math.PI * 0.5, 0.62, this.assets.chevronAmber);
    this.addChevron(g, 0.25, 0.44, 0.06, -Math.PI * 0.5, 0.62, this.assets.chevronAmber);
  }

  private buildMerger(vis: BuildingVisual): void {
    const g = vis.root;
    this.addBox(g, 0.68, 0.1, 0.996, 0, 0.05, 0, this.assets.beltTrackMat, false);
    const leftTread = this.addBox(
      g,
      0.68,
      0.1,
      0.156,
      -0.42,
      0.05,
      0,
      this.assets.beltTrackMat,
      false
    );
    leftTread.rotation.y = -Math.PI * 0.5;
    const rightTread = this.addBox(
      g,
      0.68,
      0.1,
      0.156,
      0.42,
      0.05,
      0,
      this.assets.beltTrackMat,
      false
    );
    rightTread.rotation.y = Math.PI * 0.5;

    // Crisp Ivory corner piers
    for (const sx of [-0.41, 0.41]) {
      for (const sz of [-0.41, 0.41]) {
        this.addAtlasBox(g, 0.18, 0.32, 0.18, sx, 0.16, sz, {
          py: 'ivory_clean_trim',
          all: 'ivory_clean_trim',
        });
      }
    }

    // 3 Cobalt intake throats (+Z, -X, +X) converging into 1 glowing `aether_conduit` front nozzle (-Z)
    this.addAtlasBox(g, 0.84, 0.08, 0.14, 0, 0.3, 0.42, 'cobalt_clean_plate');
    this.addAtlasBox(g, 0.14, 0.08, 0.84, -0.42, 0.3, 0, 'cobalt_clean_plate');
    this.addAtlasBox(g, 0.14, 0.08, 0.84, 0.42, 0.3, 0, 'cobalt_clean_plate');
    this.addAtlasBox(g, 0.72, 0.095, 0.16, 0, 0.31, -0.42, 'aether_conduit');

    // Crisp `endfield_ivory` / `cobalt_clean_plate` collector housing
    this.addAtlasBox(g, 0.78, 0.195, 0.78, 0, 0.28, 0, {
      py: 'cobalt_clean_plate',
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      pz: 'endfield_ivory',
      nz: 'aether_conduit',
      ny: 'cobalt_clean_plate',
    });

    // Clean Cobalt (`cobalt_clean_plate` + `aether_conduit`) converging funnel crest (`3 -> 1` merge!)
    this.addAtlasBox(g, 0.54, 0.065, 0.56, 0, 0.405, -0.02, {
      py: 'cobalt_clean_plate',
      nz: 'aether_conduit',
      all: 'ivory_clean_trim',
    });
    this.addAtlasStrutBetween(
      g,
      -0.28,
      0.415,
      0.24,
      -0.11,
      0.42,
      -0.34,
      0.065,
      0.065,
      'aether_conduit'
    );
    this.addAtlasStrutBetween(
      g,
      0.28,
      0.415,
      0.24,
      0.11,
      0.42,
      -0.34,
      0.065,
      0.065,
      'aether_conduit'
    );

    this.addChevron(g, 0, 0.445, -0.14, 0, 0.96, this.assets.chevronCyan);
  }

  private buildBeltBridge(vis: BuildingVisual): void {
    const g = vis.root;
    this.buildBeltBase(g);

    // 4 `cobalt_robotics` overpass truss piers on `vermilion_hazard_trim` footpads (clear soffit y = 0.53)
    for (const sx of [-0.43, 0.43]) {
      for (const sz of [-0.39, 0.39]) {
        this.addAtlasBox(g, 0.105, 0.56, 0.105, sx, 0.28, sz, 'cobalt_robotics');
        this.addAtlasBox(g, 0.14, 0.1, 0.14, sx, 0.05, sz, 'vermilion_hazard_trim');
      }
    }
    for (const sz of [-0.39, 0.39]) {
      this.addAtlasBox(g, 0.88, 0.06, 0.08, 0, 0.56, sz, 'cobalt_robotics');
    }

    // Flat center EW overpass span: x in [-0.16, +0.16], soffit y = 0.53, tread top y = 0.575
    this.addAtlasBox(g, 0.32, 0.03, 0.68, 0, 0.545, 0, 'cobalt_clean_plate');
    const topTread = this.addBox(
      g,
      0.62,
      0.018,
      0.32,
      0,
      0.566,
      0,
      this.assets.beltTrackMat,
      false
    );
    topTread.rotation.y = -Math.PI * 0.5;

    // YXZ-pitched EW ramps connecting (+/-0.16, 0.575) down to (+/-0.49, 0.10) — two-axle ramp pitching preserved!
    for (const side of [-1, 1]) {
      const ramp = new THREE.Group();
      ramp.position.set(side * 0.325, 0.332, 0);
      ramp.rotation.set(-side * 0.95, -Math.PI * 0.5, 0, 'YXZ');

      this.addAtlasBox(ramp, 0.68, 0.03, 0.55, 0, -0.012, 0, 'cobalt_clean_plate');
      this.addBox(ramp, 0.62, 0.016, 0.55, 0, 0.01, 0, this.assets.beltTrackMat, false);
      this.addAtlasBox(ramp, 0.05, 0.055, 0.52, -0.33, 0.022, 0, 'vermilion_hazard_trim');
      this.addAtlasBox(ramp, 0.05, 0.055, 0.52, 0.33, 0.022, 0, 'vermilion_hazard_trim');
      g.add(ramp);
    }

    // Bold `vermilion_hazard_trim` + `cobalt_robotics` overhead truss arches so bridges pop over ground belts!
    for (const sz of [-0.35, 0.35]) {
      this.addAtlasBox(g, 0.44, 0.095, 0.06, 0, 0.615, sz, 'vermilion_hazard_trim');
      this.addAtlasBox(g, 0.12, 0.075, 0.07, -0.26, 0.595, sz, 'cobalt_robotics');
      this.addAtlasBox(g, 0.12, 0.075, 0.07, 0.26, 0.595, sz, 'cobalt_robotics');
      this.addBox(g, 0.34, 0.026, 0.068, 0, 0.615, sz, this.assets.cyanDimGlow, false);
    }
  }

  // ---------------------------------------------------------------------------
  // DIVISION 2 — VULCAN EXTRACTION & FOUNDRY
  // 5. MINING RIG (2x2 Heavy Gritty Corten Excavator + Turbine Roof + Brass Chuck)
  // ---------------------------------------------------------------------------

  private buildMiningRig(vis: BuildingVisual): void {
    const g = vis.root;

    // 4 heavy outrigger legs & derrick A-frame in `corten_warm_plate` & `carbon_stealth_plate`
    const footCoords: Array<[number, number]> = [
      [-0.78, -0.52],
      [0.78, -0.52],
      [-0.78, 0.76],
      [0.78, 0.76],
    ];
    for (const [fx, fz] of footCoords) {
      this.addAtlasBox(g, 0.4, 0.16, 0.36, fx, 0.08, fz, {
        py: 'endfield_apron',
        nz: fz < 0 ? 'hazard_bumper' : 'carbon_stealth_plate',
        all: 'carbon_stealth_plate',
      });
      this.addAtlasBox(g, 0.33, 0.12, 0.29, fx, 0.22, fz, {
        py: 'corten_warm_plate',
        all: 'corten_warm_plate',
      });

      const topX = fx > 0 ? 0.56 : -0.56;
      const topZ = fz > 0 ? 0.54 : -0.44;
      this.addAtlasStrutBetween(
        g,
        fx,
        0.22,
        fz,
        topX,
        1.62,
        topZ,
        0.17,
        0.17,
        'corten_warm_plate'
      );
      this.addAtlasStrutBetween(
        g,
        fx * 1.04,
        0.24,
        fz,
        topX * 1.08,
        1.6,
        topZ,
        0.065,
        0.065,
        'carbon_stealth_plate'
      );
      this.addAtlasStrutBetween(
        g,
        fx * 0.48,
        0.13,
        fz * 0.45,
        fx,
        0.11,
        fz,
        0.095,
        0.095,
        'carbon_stealth_plate'
      );
    }

    // Heavy front bumper beam in `hazard_bumper`
    this.addAtlasBox(g, 1.32, 0.15, 0.14, 0, 0.12, -0.58, 'hazard_bumper');

    // Grounded Borehole Casing & Drill Chuck in `brass_instrument_trim` + `carbon_stealth_plate`
    const boreholeZ = 0.08;
    this.addAtlasCyl(
      g,
      0.42,
      0.42,
      0.24,
      16,
      0,
      0.12,
      boreholeZ,
      'carbon_stealth_plate',
      'brass_instrument_trim',
      true,
      4
    );
    const casingFlange = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    casingFlange.rotation.x = Math.PI * 0.5;
    casingFlange.scale.setScalar(1.42);
    casingFlange.position.set(0, 0.22, boreholeZ);
    g.add(casingFlange);

    for (const sx of [-0.67, 0.67]) {
      this.addAtlasStrutBetween(
        g,
        sx,
        0.9,
        -0.48,
        sx,
        0.9,
        0.65,
        0.11,
        0.11,
        'carbon_stealth_plate'
      );
      // Flanking Corten Excavator Cowling Pods along derrick shoulders
      this.addAtlasBox(g, 0.22, 0.44, 0.72, sx * 0.92, 1.4, 0.05, {
        px: 'foundry_corten',
        nx: 'foundry_corten',
        py: 'corten_warm_plate',
        ny: 'carbon_stealth_plate',
        all: 'corten_warm_plate',
      });
    }

    // Overhead Derrick Perimeter Frame (`corten_warm_plate` & `carbon_stealth_plate`)
    this.addAtlasBox(g, 1.28, 0.13, 0.13, 0, 1.64, -0.44, 'corten_warm_plate');
    this.addAtlasBox(g, 1.28, 0.13, 0.13, 0, 1.64, 0.54, 'corten_warm_plate');
    this.addAtlasBox(g, 0.13, 0.13, 1.1, -0.56, 1.64, 0.05, 'carbon_stealth_plate');
    this.addAtlasBox(g, 0.13, 0.13, 1.1, 0.56, 1.64, 0.05, 'carbon_stealth_plate');
    this.addAtlasStrutBetween(
      g,
      -0.56,
      1.64,
      -0.44,
      0,
      1.72,
      boreholeZ,
      0.095,
      0.095,
      'corten_warm_plate'
    );
    this.addAtlasStrutBetween(
      g,
      0.56,
      1.64,
      -0.44,
      0,
      1.72,
      boreholeZ,
      0.095,
      0.095,
      'corten_warm_plate'
    );

    // Main Excavator Motor Housing in `foundry_corten` with `industrial_turbine_roof` top cooling fan!
    this.addAtlasBox(g, 1.12, 0.5, 0.68, 0, 1.48, 0.56, {
      px: 'foundry_corten',
      nx: 'foundry_corten',
      pz: 'foundry_corten',
      nz: 'louver_vent',
      py: 'industrial_turbine_roof',
      ny: 'carbon_stealth_plate',
    });
    this.addAtlasBox(g, 0.72, 0.26, 0.14, 0, 1.12, 0.82, {
      pz: 'telemetry_screen',
      all: 'carbon_stealth_plate',
    });
    for (const cx of [-0.34, 0.34]) {
      this.addAtlasCyl(
        g,
        0.12,
        0.12,
        0.38,
        12,
        cx,
        1.32,
        0.86,
        'copper_coils',
        'brass_instrument_trim'
      );
    }

    // Rotary Kelly-Drive Chuck (`brass_instrument_trim` + `copper_coils` motor coils)
    const kellyDriveGroup = new THREE.Group();
    kellyDriveGroup.position.set(0, 1.74, boreholeZ);
    this.addAtlasOct(
      kellyDriveGroup,
      0.4,
      0.22,
      0,
      0.08,
      0,
      'foundry_corten',
      'brass_instrument_trim',
      true,
      4
    );
    this.addAtlasCyl(
      kellyDriveGroup,
      0.19,
      0.19,
      0.26,
      12,
      0,
      0.18,
      0,
      'copper_coils',
      'brass_instrument_trim',
      false,
      2
    );

    const kellyGear = new THREE.Group();
    kellyGear.position.set(0, 0.26, 0);
    const gearRim = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    gearRim.rotation.x = Math.PI * 0.5;
    gearRim.scale.setScalar(1.25);
    kellyGear.add(gearRim);
    this.addAtlasCyl(
      kellyGear,
      0.16,
      0.16,
      0.1,
      10,
      0,
      0.02,
      0,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );
    this.addAtlasBox(kellyGear, 0.72, 0.045, 0.07, 0, 0, 0, 'brass_instrument_trim');
    this.addAtlasBox(kellyGear, 0.07, 0.045, 0.72, 0, 0, 0, 'brass_instrument_trim');
    for (let t = 0; t < 8; t++) {
      const ta = (t * Math.PI) / 4;
      const tooth = this.addAtlasBox(
        kellyGear,
        0.09,
        0.07,
        0.08,
        Math.cos(ta) * 0.41,
        0,
        Math.sin(ta) * 0.41,
        'carbon_stealth_plate'
      );
      tooth.rotation.y = -ta;
    }
    kellyDriveGroup.add(kellyGear);
    g.add(kellyDriveGroup);
    vis.kellyDriveGroup = kellyDriveGroup;
    vis.kellyGear = kellyGear;

    for (const hx of [-0.36, 0.36]) {
      this.addAtlasCyl(
        g,
        0.085,
        0.085,
        0.62,
        12,
        hx,
        1.32,
        boreholeZ,
        'corten_warm_plate',
        'brass_instrument_trim'
      );
      this.addAtlasCyl(
        g,
        0.048,
        0.048,
        0.85,
        10,
        hx,
        0.64,
        boreholeZ,
        'brass_instrument_trim',
        'brass_instrument_trim'
      );
    }

    // Twin Front (-Z) Output Hoods aligned dead-on at px = -0.50 & +0.50 (pure X-pitch chutes, dx = 0!)
    for (const px of [-0.5, 0.5]) {
      this.addAtlasStrutBetween(
        g,
        px,
        0.28,
        -0.2,
        px,
        0.19,
        -0.72,
        0.42,
        0.08,
        'corten_warm_plate'
      );
      this.addPortHood(
        g,
        px,
        -0.855,
        0.88,
        0.34,
        0.28,
        0,
        false,
        this.assets.chevronAmber,
        'corten_warm_plate',
        'hazard_bumper',
        'carbon_stealth_plate',
        this.assets.copperMat
      );
    }

    // Rotating helical fluted auger drill assembly (`brass_instrument_trim` chuck & flights)
    const drillGroup = new THREE.Group();
    drillGroup.position.set(0, 0.6, boreholeZ);

    this.addAtlasCyl(
      drillGroup,
      0.16,
      0.16,
      0.24,
      12,
      0,
      0.98,
      0,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );
    this.addAtlasCyl(
      drillGroup,
      0.11,
      0.11,
      1.16,
      12,
      0,
      0.44,
      0,
      'steel_ribbing',
      'brass_instrument_trim'
    );
    const cone = new THREE.Mesh(this.assets.coneDrill, this.assets.facilityAtlasMat);
    cone.rotation.x = Math.PI;
    cone.position.y = -0.06;
    cone.castShadow = true;
    drillGroup.add(cone);

    const carbideTip = new THREE.Mesh(this.assets.coneDrill, this.assets.steelTrim);
    carbideTip.rotation.x = Math.PI;
    carbideTip.scale.set(0.55, 0.5, 0.55);
    carbideTip.position.y = -0.28;
    drillGroup.add(carbideTip);

    const flightHeights = [-0.14, 0.06, 0.26, 0.46];
    const flightScales = [0.74, 1.04, 1.18, 0.96];
    for (let i = 0; i < 4; i++) {
      const flight = new THREE.Mesh(
        i % 2 === 0 ? this.assets.augerFlightAmber : this.assets.augerFlightSteel,
        this.assets.facilityAtlasMat
      );
      flight.rotation.x = Math.PI * 0.5 + 0.28;
      flight.rotation.z = (i * Math.PI) / 2;
      flight.scale.setScalar(flightScales[i]);
      flight.position.y = flightHeights[i];
      drillGroup.add(flight);
    }

    g.add(drillGroup);
    vis.drillGroup = drillGroup;
  }

  // ---------------------------------------------------------------------------
  // 6. REFINER (2x2 Blazing Corten & Cast-Iron Blast Smelter + Recipe Accent!)
  // ---------------------------------------------------------------------------

  private buildRefiner(vis: BuildingVisual): void {
    const g = vis.root;

    // Foundry plinth (`endfield_apron` + `corten_warm_plate` + `carbon_stealth_plate`)
    this.addAtlasBox(g, 1.9, 0.2, 1.4, 0, 0.1, 0, {
      py: 'endfield_apron',
      px: 'corten_warm_plate',
      nx: 'corten_warm_plate',
      nz: 'hazard_bumper',
      pz: 'carbon_stealth_plate',
      ny: 'carbon_stealth_plate',
    });
    this.addAtlasBox(g, 1.78, 0.08, 1.32, 0, 0.24, 0, {
      py: 'endfield_apron',
      all: 'carbon_stealth_plate',
    });

    // Primary Blast-Furnace Housing (`foundry_corten` walls, `furnace_refractory` front, `industrial_turbine_roof` top!)
    this.addAtlasBox(g, 1.16, 1.04, 1.24, -0.26, 0.8, 0, {
      px: 'foundry_corten',
      nx: 'foundry_corten',
      pz: 'louver_vent',
      nz: 'furnace_refractory',
      py: 'industrial_turbine_roof',
      ny: 'carbon_stealth_plate',
    });
    // Cast-iron corner buckstays + brass tie-rod collars (leaves hero `foundry_corten` & `industrial_turbine_roof` clean!)
    for (const cx of [-0.83, 0.31]) {
      for (const cz of [-0.61, 0.61]) {
        this.addAtlasBox(g, 0.09, 1.08, 0.09, cx, 0.8, cz, 'carbon_stealth_plate');
        this.addAtlasBox(g, 0.12, 0.08, 0.12, cx, 1.28, cz, 'brass_instrument_trim');
      }
    }

    // Dynamic Recipe-Aware Material (`ferrium_smelting` #f59e0b / `quartz_crushing` #38bdf8 / `bio_weaving` #10b981)
    const crucibleMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.04,
      roughness: 0.22,
      metalness: 0.15,
    });
    vis.disposables.push(crucibleMat);
    vis.crucibleMat = crucibleMat;
    vis.recipeMat = crucibleMat;

    // Front-Right Recipe Process Hearth / Vat Pedestal (x = 0.50, z = -0.34) + Front Brow & Side Sight-Gauge
    this.addAtlasOct(
      g,
      0.38,
      0.56,
      0.5,
      0.56,
      -0.34,
      'corten_warm_plate',
      'carbon_stealth_plate',
      true,
      4
    );
    this.addAtlasCyl(
      g,
      0.36,
      0.36,
      0.08,
      14,
      0.5,
      0.86,
      -0.34,
      'brass_instrument_trim',
      'carbon_stealth_plate'
    );
    this.addCyl(g, 0.29, 0.06, 0.29, 0.5, 0.91, -0.34, crucibleMat, false);
    // Glowing -Z & +Z recipe brow bars + outer flank indicator column
    this.addBox(g, 0.88, 0.075, 0.08, -0.26, 1.28, -0.61, crucibleMat, false);
    this.addBox(g, 0.86, 0.075, 0.08, -0.26, 1.28, 0.625, crucibleMat, false);
    this.addCyl(g, 0.055, 0.72, 0.055, -0.86, 0.8, -0.22, crucibleMat, false);
    this.addAtlasBox(g, 0.14, 0.08, 0.14, -0.86, 1.18, -0.22, 'brass_instrument_trim');
    this.addAtlasBox(g, 0.14, 0.08, 0.14, -0.86, 0.42, -0.22, 'brass_instrument_trim');

    // Bold +Z Rear Vertical Sight-Glass Manifold Column (x = 0, y = 0.95, z = 0.64) for default +Z camera!
    this.addAtlasBox(g, 0.22, 0.76, 0.06, 0, 0.94, 0.625, 'carbon_stealth_plate');
    this.addCyl(g, 0.082, 0.66, 0.082, 0, 0.95, 0.655, crucibleMat, false);
    this.addAtlasBox(g, 0.18, 0.065, 0.13, 0, 1.29, 0.645, 'brass_instrument_trim');
    this.addAtlasBox(g, 0.18, 0.065, 0.13, 0, 0.6, 0.645, 'brass_instrument_trim');
    this.addAtlasCyl(
      g,
      0.096,
      0.096,
      0.042,
      12,
      0,
      0.95,
      0.655,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );

    // Top-Deck Recipe Status Beacon Ring & Hub Cap around the `industrial_turbine_roof` fan (84° visibility!)
    const roofBeaconRing = new THREE.Mesh(this.assets.skyCoronaRing, crucibleMat);
    roofBeaconRing.rotation.x = Math.PI * 0.5;
    roofBeaconRing.scale.set(1.06, 1.06, 1.4);
    roofBeaconRing.position.set(-0.26, 1.345, 0);
    g.add(roofBeaconRing);
    this.addAtlasCyl(
      g,
      0.135,
      0.135,
      0.026,
      12,
      -0.26,
      1.333,
      0,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );
    this.addCyl(g, 0.095, 0.042, 0.095, -0.26, 1.352, 0, crucibleMat, false);
    for (let k = 0; k < 4; k++) {
      const ka = (k * Math.PI) / 2;
      const lug = this.addBox(
        g,
        0.075,
        0.042,
        0.105,
        -0.26 + Math.sin(ka) * 0.445,
        1.345,
        Math.cos(ka) * 0.445,
        crucibleMat,
        false
      );
      lug.rotation.y = ka;
    }

    // Recipe-Toggled Non-Thermal Shutters covering the -Z `furnace_refractory` molten iron grate + +Z badge
    const quartzShutterGrp = new THREE.Group();
    quartzShutterGrp.visible = false;
    this.addAtlasBox(quartzShutterGrp, 1.04, 0.94, 0.03, -0.26, 0.76, -0.632, {
      nz: 'aether_conduit',
      py: 'cobalt_clean_plate',
      all: 'cobalt_clean_plate',
    });
    this.addAtlasBox(quartzShutterGrp, 0.5, 0.54, 0.03, -0.48, 0.84, 0.632, {
      pz: 'aether_conduit',
      py: 'cobalt_clean_plate',
      all: 'cobalt_clean_plate',
    });
    g.add(quartzShutterGrp);
    vis.refinerQuartzShutter = quartzShutterGrp;

    const bioShutterGrp = new THREE.Group();
    bioShutterGrp.visible = false;
    this.addAtlasBox(bioShutterGrp, 1.04, 0.94, 0.03, -0.26, 0.76, -0.632, {
      nz: 'botanical_teal',
      py: 'teal_enamel_plate',
      all: 'teal_enamel_plate',
    });
    this.addAtlasBox(bioShutterGrp, 0.5, 0.54, 0.03, -0.48, 0.84, 0.632, {
      pz: 'botanical_teal',
      py: 'teal_enamel_plate',
      all: 'teal_enamel_plate',
    });
    g.add(bioShutterGrp);
    vis.refinerBioShutter = bioShutterGrp;

    // 1) Ferrium Smelting Accent Group: Molten Slag Crucible Rim + Animated Skimmer Arm
    const ferriumGrp = new THREE.Group();
    ferriumGrp.position.set(0.5, 0.94, -0.34);
    this.addCyl(ferriumGrp, 0.24, 0.08, 0.24, 0, 0.03, 0, this.assets.amberGlow, false);
    const skimmerPivot = new THREE.Group();
    skimmerPivot.position.set(-0.32, 0.06, 0);
    this.addAtlasCyl(
      skimmerPivot,
      0.055,
      0.055,
      0.16,
      10,
      0,
      0.02,
      0,
      'brass_instrument_trim'
    );
    this.addAtlasBox(skimmerPivot, 0.4, 0.04, 0.045, 0.2, 0.06, 0, 'corten_warm_plate');
    this.addAtlasBox(skimmerPivot, 0.055, 0.085, 0.16, 0.35, 0.01, 0, 'carbon_stealth_plate');
    ferriumGrp.add(skimmerPivot);
    vis.skimmerPivot = skimmerPivot;
    g.add(ferriumGrp);
    vis.refinerFerriumGroup = ferriumGrp;

    // 2) Quartz Crushing Accent Group: Icy Sky-Cyan Crystal Crusher Hopper & Faceted Shards
    const quartzGrp = new THREE.Group();
    quartzGrp.position.set(0.5, 0.96, -0.34);
    quartzGrp.visible = false;
    this.addAtlasCyl(
      quartzGrp,
      0.34,
      0.24,
      0.18,
      8,
      0,
      0.06,
      0,
      'cobalt_clean_plate',
      'brass_instrument_trim',
      true,
      4
    );
    const shardSpecs: Array<[number, number, number, number, number, number]> = [
      [0, 0.22, 0, 1.35, 2.35, 0],
      [-0.12, 0.15, 0.08, 0.95, 1.65, 0.32],
      [0.13, 0.16, -0.06, 1.0, 1.75, -0.28],
      [0.04, 0.13, 0.13, 0.85, 1.45, -0.22],
    ];
    for (const [sx, sy, sz, radS, hS, tilt] of shardSpecs) {
      const shard = new THREE.Mesh(this.assets.pipGeo, this.assets.cyanGlow);
      shard.position.set(sx, sy, sz);
      shard.scale.set(radS, hS, radS);
      shard.rotation.z = tilt;
      quartzGrp.add(shard);
    }
    g.add(quartzGrp);
    vis.refinerQuartzGroup = quartzGrp;

    // 3) Bio-Weaving / Seed Extraction Accent Group: Seafoam-Emerald Pressurized Bio-Vat
    const bioGrp = new THREE.Group();
    bioGrp.position.set(0.5, 0.94, -0.34);
    bioGrp.visible = false;
    this.addCyl(bioGrp, 0.25, 0.34, 0.25, 0, 0.18, 0, this.assets.emeraldGlow, false);
    const bioCap = new THREE.Mesh(this.assets.domeHemi, this.assets.glassDome);
    bioCap.scale.setScalar(0.35);
    bioCap.position.y = 0.28;
    bioGrp.add(bioCap);
    this.addAtlasCyl(
      bioGrp,
      0.29,
      0.29,
      0.06,
      12,
      0,
      0.34,
      0,
      'brass_instrument_trim',
      'botanical_teal'
    );
    g.add(bioGrp);
    vis.refinerBioGroup = bioGrp;

    // Exhaust manifold + twin smokestacks in `corten_warm_plate` with glowing recipe collar bands & brass crowns
    this.addAtlasBox(g, 0.5, 0.68, 0.78, 0.52, 0.62, 0.2, {
      px: 'foundry_corten',
      pz: 'louver_vent',
      py: 'corten_warm_plate',
      all: 'carbon_stealth_plate',
    });
    const stacks: Array<[number, number]> = [
      [0.02, 2.04],
      [0.36, 2.28],
    ];
    for (const [sz, topY] of stacks) {
      const h = topY - 0.9;
      const cy = 0.9 + h * 0.5;
      this.addAtlasCyl(
        g,
        0.165,
        0.175,
        h,
        14,
        0.52,
        cy,
        sz,
        'corten_warm_plate',
        'carbon_stealth_plate',
        false,
        2
      );
      this.addAtlasCyl(
        g,
        0.215,
        0.215,
        0.22,
        14,
        0.52,
        1.32,
        sz,
        'copper_coils',
        'brass_instrument_trim',
        false,
        2
      );
      // Glowing recipe-colored smokestack collar band near top of BOTH stacks (y ≈ 1.83 & 2.07)
      const collarY = topY - 0.21;
      this.addCyl(g, 0.212, 0.135, 0.212, 0.52, collarY, sz, crucibleMat, false);
      this.addAtlasCyl(
        g,
        0.22,
        0.22,
        0.028,
        14,
        0.52,
        collarY - 0.082,
        sz,
        'brass_instrument_trim',
        'brass_instrument_trim',
        false,
        2
      );
      this.addAtlasCyl(
        g,
        0.22,
        0.2,
        0.12,
        14,
        0.52,
        topY - 0.05,
        sz,
        'brass_instrument_trim',
        'carbon_stealth_plate',
        false,
        2
      );
      this.addCyl(g, 0.135, 0.03, 0.135, 0.52, topY + 0.02, sz, this.assets.rollerBed, false);
      this.addAtlasPipeBetween(
        g,
        0.22,
        1.08,
        sz,
        0.52,
        0.98,
        sz,
        0.075,
        'copper_coils',
        'brass_instrument_trim'
      );
    }

    // Twin Rear (+Z) Intakes & Twin Front (-Z) Ingot Outputs strictly at px = -0.50 & +0.50 (pure X-pitch chutes, dx = 0!)
    for (const px of [-0.5, 0.5]) {
      this.addPortHood(
        g,
        px,
        0.855,
        0.88,
        0.34,
        0.28,
        Math.PI,
        true,
        this.assets.chevronCyan,
        'corten_warm_plate',
        'brass_instrument_trim',
        'carbon_stealth_plate',
        this.assets.copperMat
      );
      this.addAtlasStrutBetween(
        g,
        px,
        0.36,
        0.72,
        px,
        0.62,
        0.48,
        0.34,
        0.09,
        'corten_warm_plate'
      );
      this.addPortHood(
        g,
        px,
        -0.855,
        0.88,
        0.36,
        0.28,
        0,
        false,
        this.assets.chevronAmber,
        'corten_warm_plate',
        'hazard_bumper',
        'carbon_stealth_plate',
        this.assets.copperMat
      );
    }
  }

  // ---------------------------------------------------------------------------
  // DIVISION 3 — COBALT PRECISION ROBOTICS & LOGISTICS
  // 7. ASSEMBLER (2x2 Clean-Room CNC Robotics Bay: `cobalt_robotics` + Vermilion Arm)
  // ---------------------------------------------------------------------------

  private buildAssembler(vis: BuildingVisual): void {
    const g = vis.root;

    // CNC base plinth (`endfield_apron` + `cobalt_clean_plate`)
    this.addAtlasBox(g, 1.9, 0.22, 1.4, 0, 0.11, 0, {
      py: 'endfield_apron',
      px: 'cobalt_clean_plate',
      nx: 'cobalt_clean_plate',
      all: 'carbon_stealth_plate',
    });
    this.addAtlasBox(g, 1.56, 0.09, 1.32, 0, 0.265, 0, {
      py: 'endfield_apron',
      all: 'cobalt_clean_plate',
    });

    // Illuminated cyan laser-etched assembly platen + workpiece fixture
    this.addBox(g, 0.98, 0.03, 0.94, 0, 0.325, 0, this.assets.rollerBed, false);
    this.addBox(g, 0.9, 0.012, 0.024, 0, 0.346, -0.42, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.9, 0.012, 0.024, 0, 0.346, 0.42, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.024, 0.012, 0.82, -0.42, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.024, 0.012, 0.82, 0.42, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.78, 0.01, 0.016, 0, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.016, 0.01, 0.78, 0, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addAtlasOct(
      g,
      0.22,
      0.06,
      0,
      0.375,
      0,
      'cobalt_clean_plate',
      'ivory_clean_trim',
      true,
      4
    );
    this.addAtlasBox(g, 0.22, 0.05, 0.22, 0, 0.425, 0, 'gold_quantum');

    // Main Gantry Enclosure Side Bays (`cobalt_robotics` walls & roofs so Deep Cobalt dominates 84°!)
    const gantryEnclosureFaces: BoxFaceCells = {
      px: 'cobalt_robotics',
      nx: 'cobalt_robotics',
      pz: 'cobalt_robotics',
      nz: 'cobalt_robotics',
      py: 'cobalt_robotics',
      ny: 'cobalt_clean_plate',
    };
    for (const side of [-1, 1]) {
      const sx = side * 0.74;
      this.addAtlasBox(
        g,
        0.36,
        1.22,
        1.34,
        sx,
        0.86,
        0,
        gantryEnclosureFaces,
        true,
        side > 0 ? 2 : 0
      );
      for (const rz of [-0.48, 0.48]) {
        this.addAtlasBox(g, 0.22, 0.14, 0.22, sx, 1.53, rz, 'cobalt_clean_plate');
      }
      // Overhead Gantry Linear Runner Beams in `cobalt_clean_plate` + `steel_ribbing`
      this.addAtlasBox(g, 0.26, 0.14, 1.36, sx, 1.66, 0, {
        py: 'cobalt_clean_plate',
        all: 'cobalt_clean_plate',
      });
      this.addAtlasBox(g, 0.1, 0.055, 1.32, sx, 1.76, 0, 'steel_ribbing');
    }

    // ~4:3 (0.42 x 0.32) Diagnostic Monitors mounted cleanly on Front/Rear/Side piers (zero squashing!)
    this.addAtlasBox(g, 0.42, 0.32, 0.08, -0.75, 0.92, -0.69, {
      nz: 'telemetry_screen',
      py: 'cobalt_clean_plate',
      all: 'cobalt_clean_plate',
    });
    this.addAtlasBox(g, 0.42, 0.32, 0.08, 0.75, 0.92, 0.69, {
      pz: 'telemetry_screen',
      py: 'cobalt_clean_plate',
      all: 'cobalt_clean_plate',
    });
    this.addAtlasBox(g, 0.08, 0.32, 0.42, 0.93, 0.92, -0.14, {
      px: 'telemetry_screen',
      py: 'cobalt_clean_plate',
      all: 'cobalt_clean_plate',
    });

    // Slimmed +Z Rear Upper CNC Cross-Header (sy = 0.18 at y = 1.48 for wide unobstructed arm & platen view!)
    this.addAtlasBox(
      g,
      1.12,
      0.18,
      0.32,
      0,
      1.48,
      0.5,
      {
        py: 'cobalt_clean_plate',
        pz: 'cobalt_robotics',
        nz: 'cobalt_robotics',
        all: 'cobalt_clean_plate',
      },
      true,
      1
    );

    // Twin-Rail Open-Center Robotic Gantry Bridge (`ivory_clean_trim` & `steel_ribbing`)
    const gantryBridge = new THREE.Group();
    gantryBridge.position.set(0, 1.84, 0);
    for (const dz of [-0.11, 0.11]) {
      this.addAtlasBox(gantryBridge, 1.76, 0.11, 0.068, 0, 0.04, dz, 'ivory_clean_trim');
      this.addAtlasBox(gantryBridge, 1.48, 0.038, 0.074, 0, 0.105, dz, 'steel_ribbing');
    }
    this.addAtlasBox(gantryBridge, 0.24, 0.11, 0.34, -0.74, 0.01, 0, 'cobalt_clean_plate');
    this.addAtlasBox(gantryBridge, 0.24, 0.11, 0.34, 0.74, 0.01, 0, 'cobalt_clean_plate');

    // Precision Articulated Robotic Arm & Wrist/Head (`vermilion_hazard_trim` + `brass_instrument_trim`!)
    const armBase = new THREE.Group();
    armBase.position.set(0, 0.02, 0);
    this.addAtlasCyl(
      armBase,
      0.18,
      0.18,
      0.14,
      12,
      0,
      -0.05,
      0,
      'ivory_clean_trim',
      'brass_instrument_trim'
    );
    this.addAtlasCyl(
      armBase,
      0.21,
      0.21,
      0.055,
      12,
      0,
      -0.13,
      0,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );
    this.addAtlasStrutBetween(
      armBase,
      0,
      -0.14,
      0,
      0,
      -0.62,
      0.14,
      0.155,
      0.115,
      'vermilion_hazard_trim'
    );
    this.addAtlasPipeBetween(
      armBase,
      0,
      -0.18,
      -0.08,
      0,
      -0.56,
      0.06,
      0.042,
      'brass_instrument_trim'
    );

    const armFore = new THREE.Group();
    armFore.position.set(0, -0.62, 0.14);
    this.addAtlasCyl(
      armFore,
      0.095,
      0.095,
      0.22,
      10,
      0,
      0,
      0,
      'brass_instrument_trim',
      'brass_instrument_trim'
    ).rotation.z = Math.PI * 0.5;
    this.addAtlasStrutBetween(
      armFore,
      0,
      0,
      0,
      0,
      -0.42,
      -0.18,
      0.11,
      0.11,
      'vermilion_hazard_trim'
    );
    this.addAtlasBox(armFore, 0.16, 0.1, 0.15, 0, -0.43, -0.18, 'vermilion_hazard_trim');
    this.addAtlasCyl(
      armFore,
      0.08,
      0.08,
      0.095,
      10,
      0,
      -0.48,
      -0.19,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );

    const tipMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.05,
      roughness: 0.22,
    });
    vis.disposables.push(tipMat);
    vis.armTipMat = tipMat;

    const tip = new THREE.Mesh(this.assets.coneDrill, tipMat);
    tip.rotation.x = Math.PI;
    tip.scale.set(0.24, 0.18, 0.24);
    tip.position.set(0, -0.57, -0.19);
    armFore.add(tip);

    armBase.add(armFore);
    gantryBridge.add(armBase);
    g.add(gantryBridge);
    vis.gantryBridge = gantryBridge;
    vis.armBase = armBase;
    vis.armFore = armFore;

    // Twin Rear (+Z) Component Hoppers & Twin Front (-Z) Output Hoods strictly at px = -0.50 & +0.50
    for (const px of [-0.5, 0.5]) {
      this.addPortHood(
        g,
        px,
        0.855,
        0.88,
        0.34,
        0.28,
        Math.PI,
        true,
        this.assets.chevronAmber,
        'cobalt_clean_plate',
        'ivory_clean_trim',
        'cobalt_clean_plate'
      );
      this.addPortHood(
        g,
        px,
        -0.855,
        0.88,
        0.36,
        0.28,
        0,
        false,
        this.assets.chevronCyan,
        'cobalt_clean_plate',
        'ivory_clean_trim',
        'cobalt_clean_plate'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // DIVISION 4 — VERDANT HYDRO-BOTANICAL
  // 8. PLANTER (2x2 Botanical Conservatory: `botanical_teal` + Brass + 0.085 Glass)
  // ---------------------------------------------------------------------------

  private buildPlanter(vis: BuildingVisual): void {
    const g = vis.root;

    // Stepped botanical plinth (`endfield_apron`) + octagonal `botanical_teal` conservatory tub (y_top = 0.40)!
    this.addAtlasOct(g, 0.84, 0.1, 0, 0.05, 0, 'teal_enamel_plate', 'endfield_apron', true, 4);
    this.addAtlasOct(g, 0.8, 0.32, 0, 0.24, 0, 'botanical_teal', 'teal_enamel_plate', false, 4);

    // Crisp vertical `botanical_teal` conservatory side panels on East/West flanks (34° & 84° readability!)
    for (const side of [-1, 1]) {
      this.addAtlasBox(
        g,
        0.22,
        0.34,
        0.76,
        side * 0.78,
        0.248,
        0,
        {
          px: 'botanical_teal',
          nx: 'botanical_teal',
          py: 'teal_enamel_plate',
          pz: 'teal_enamel_plate',
          nz: 'teal_enamel_plate',
          ny: 'carbon_stealth_plate',
        },
        true,
        side > 0 ? 2 : 0
      );
    }

    // Open hollow 8-segment octagonal conservatory rim ring (r ≈ 0.77 at y = 0.435 — leaves r < 0.71 100% open!)
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      const sinA = Math.sin(ang);
      const cosA = Math.cos(ang);
      const rimSeg = this.addAtlasBox(
        g,
        0.62,
        0.07,
        0.11,
        sinA * 0.77,
        0.435 + (k % 2) * 0.0006,
        cosA * 0.77,
        {
          py: 'teal_enamel_plate',
          all: 'teal_enamel_plate',
        }
      );
      rimSeg.rotation.y = ang;

      const innerLip = this.addAtlasBox(
        g,
        0.56,
        0.036,
        0.024,
        sinA * 0.722,
        0.455,
        cosA * 0.722,
        'brass_instrument_trim'
      );
      innerLip.rotation.y = ang;
    }

    // 4 `teal_enamel_plate` corner piers + `brass_instrument_trim` manifolds & irrigation nozzles
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * 0.74;
        const pz = sz * 0.44;
        this.addAtlasBox(g, 0.2, 0.36, 0.2, px, 0.18, pz, {
          py: 'teal_enamel_plate',
          all: 'teal_enamel_plate',
        });
        this.addAtlasCyl(
          g,
          0.085,
          0.085,
          0.08,
          10,
          px,
          0.39,
          pz,
          'brass_instrument_trim',
          'brass_instrument_trim'
        );
        // Polished brass irrigation feed nozzle arching over the conservatory rim
        this.addAtlasPipeBetween(
          g,
          px,
          0.42,
          pz,
          sx * 0.54,
          0.48,
          sz * 0.32,
          0.03,
          'brass_instrument_trim',
          'brass_instrument_trim'
        );
      }
    }

    // Rich irrigated `bio_moss` bioluminescent soil bed sitting proudly at y = 0.29, h = 0.26 (y_top = 0.42)!
    this.addAtlasOct(g, 0.73, 0.26, 0, 0.29, 0, 'bio_moss', 'bio_moss', false, 2, false);

    // Subdued turquoise-emerald grow-ring sitting cleanly atop the exposed moss bed
    const growRing = new THREE.Mesh(this.assets.anchorHaloOuter, this.assets.planterGrowMat);
    growRing.rotation.x = Math.PI * 0.5;
    growRing.scale.setScalar(0.95);
    growRing.position.y = 0.432;
    g.add(growRing);

    // Twin Rear (+Z) Seed Ports & Twin Front (-Z) Harvest Ports mapped to `teal_enamel_plate` & `botanical_teal`
    for (const px of [-0.5, 0.5]) {
      this.addPortHood(
        g,
        px,
        0.865,
        0.84,
        0.28,
        0.25,
        Math.PI,
        true,
        this.assets.chevronAmber,
        'teal_enamel_plate',
        'brass_instrument_trim',
        'botanical_teal',
        this.assets.goldTrim
      );
      this.addPortHood(
        g,
        px,
        -0.865,
        0.84,
        0.3,
        0.25,
        0,
        false,
        this.assets.chevronCyan,
        'teal_enamel_plate',
        'brass_instrument_trim',
        'botanical_teal',
        this.assets.goldTrim
      );
    }

    // Vibrant emerald & turquoise interior Vita fronds + glowing golden-lime pods
    const floraGroup = new THREE.Group();
    floraGroup.position.y = 0.36;

    this.addCyl(floraGroup, 0.15, 0.16, 0.18, 0, 0.07, 0, this.assets.floraStemMat, false);

    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const frondPivot = new THREE.Group();
      frondPivot.rotation.y = a;
      const upperTier = i % 2 === 0;
      const blade = new THREE.Mesh(
        this.assets.coneDrill,
        upperTier ? this.assets.floraLeaf : this.assets.floraTurquoiseLeaf
      );
      blade.scale.set(0.46, upperTier ? 0.68 : 0.56, 0.15);
      blade.position.set(0, upperTier ? 0.3 : 0.21, upperTier ? 0.2 : 0.28);
      blade.rotation.x = upperTier ? 0.44 : 0.72;
      frondPivot.add(blade);
      floraGroup.add(frondPivot);
    }

    const podOffsets: Array<[number, number, number]> = [
      [0, 0.52, 0],
      [-0.24, 0.36, 0.18],
      [0.25, 0.38, -0.16],
    ];
    const floraPods: THREE.Group[] = [];
    for (const [px, py, pz] of podOffsets) {
      this.addPipeBetween(
        floraGroup,
        px * 0.22,
        0.06,
        pz * 0.22,
        px,
        py - 0.05,
        pz,
        0.032,
        this.assets.floraStemMat,
        false
      );
      const podGrp = new THREE.Group();
      podGrp.position.set(px, py, pz);
      const body = new THREE.Mesh(this.assets.sphereUnit, this.assets.floraPodMat);
      body.scale.set(0.15, 0.185, 0.15);
      podGrp.add(body);
      const rib = new THREE.Mesh(this.assets.sphereUnit, this.assets.emeraldGlow);
      rib.scale.set(0.05, 0.19, 0.162);
      podGrp.add(rib);
      this.addCyl(podGrp, 0.05, 0.032, 0.05, 0, 0.185, 0, this.assets.floraStemMat, false);

      floraGroup.add(podGrp);
      floraPods.push(podGrp);
    }

    g.add(floraGroup);
    vis.floraGroup = floraGroup;
    vis.floraPods = floraPods;

    // Crystal-clear geodesic glass dome (`opacity: 0.085`) + `brass_instrument_trim` arched ribs
    const dome = new THREE.Mesh(this.assets.domeHemi, this.assets.glassDome);
    dome.scale.setScalar(0.92);
    dome.position.y = 0.45;
    g.add(dome);

    const midGlaze = new THREE.Mesh(this.assets.domeGlazeRing, this.assets.facilityAtlasMat);
    midGlaze.rotation.x = Math.PI * 0.5;
    midGlaze.position.y = 0.78;
    g.add(midGlaze);

    for (let k = 0; k < 4; k++) {
      const arch = new THREE.Mesh(this.assets.meridianArch, this.assets.facilityAtlasMat);
      arch.scale.setScalar(0.92);
      arch.rotation.y = (k * Math.PI) / 4;
      arch.position.y = 0.45;
      g.add(arch);
    }

    this.addAtlasOct(
      g,
      0.22,
      0.08,
      0,
      1.22,
      0,
      'brass_instrument_trim',
      'teal_enamel_plate',
      true,
      4
    );
    this.addCyl(g, 0.13, 0.035, 0.13, 0, 1.27, 0, this.assets.emeraldGlow, false);
  }

  // ---------------------------------------------------------------------------
  // DIVISION 5 — HIGH-ENERGY & FRONTIER DEFENSE
  // 9. THERMAL BANK (2x2 High-Voltage Capacitor Vault: `highvolt_carbon` + Turbine)
  // ---------------------------------------------------------------------------

  private buildThermalBank(vis: BuildingVisual): void {
    const g = vis.root;

    this.addAtlasBox(g, 1.9, 0.24, 1.62, 0, 0.12, -0.12, {
      py: 'endfield_apron',
      px: 'carbon_stealth_plate',
      nx: 'carbon_stealth_plate',
      nz: 'vermilion_hazard_trim',
      pz: 'carbon_stealth_plate',
      ny: 'carbon_stealth_plate',
    });
    this.addAtlasBox(g, 1.74, 0.08, 1.5, 0, 0.28, -0.12, {
      py: 'endfield_apron',
      all: 'carbon_stealth_plate',
    });

    // Outer Ballistic Blast Shields in `highvolt_carbon` + inner `copper_coils` induction fins
    for (const side of [-1, 1]) {
      this.addAtlasBox(g, 0.26, 1.08, 1.4, side * 0.73, 0.84, -0.08, {
        px: 'highvolt_carbon',
        nx: 'highvolt_carbon',
        pz: 'carbon_stealth_plate',
        nz: 'highvolt_carbon',
        py: 'industrial_turbine_roof',
        ny: 'carbon_stealth_plate',
      });
      // Secondary frame girders in `carbon_stealth_plate`
      this.addAtlasBox(g, 0.3, 0.1, 0.12, side * 0.72, 1.35, -0.74, 'carbon_stealth_plate');
      this.addAtlasBox(g, 0.3, 0.1, 0.12, side * 0.72, 1.35, 0.58, 'carbon_stealth_plate');

      this.addAtlasCyl(
        g,
        0.06,
        0.06,
        1.42,
        10,
        side * 0.56,
        1.34,
        -0.08,
        'copper_coils',
        'brass_instrument_trim'
      ).rotation.x = Math.PI * 0.5;

      for (let i = 0; i < 4; i++) {
        const fz = -0.52 + i * 0.3;
        this.addAtlasBox(g, 0.16, 0.88, 0.12, side * 0.55, 0.82, fz, 'copper_coils');
      }
    }

    // Central Induction Core (`copper_coils` + `furnace_refractory` / `aether_conduit`)
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x243244,
      emissive: 0x0f172a,
      emissiveIntensity: 0.12,
      roughness: 0.24,
      metalness: 0.2,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    this.addAtlasCyl(
      g,
      0.54,
      0.54,
      0.16,
      16,
      0,
      0.38,
      -0.06,
      'copper_coils',
      'carbon_stealth_plate',
      false,
      4
    );
    this.addCyl(g, 0.41, 1.02, 0.41, 0, 0.92, -0.06, coreMat, false);
    this.addAtlasCyl(
      g,
      0.55,
      0.55,
      0.15,
      16,
      0,
      1.42,
      -0.06,
      'copper_coils',
      'industrial_turbine_roof',
      false,
      4
    );

    // 4 Cardinal Induction Staves (`aether_conduit` & `furnace_refractory`) + 4 Diagonal `carbon_stealth_plate` Bars
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const isCardinal = i % 2 === 0;
      const cell: FacilityAtlasCellId = isCardinal
        ? i % 4 === 0
          ? 'aether_conduit'
          : 'furnace_refractory'
        : 'carbon_stealth_plate';
      const stave = this.addAtlasBox(
        g,
        isCardinal ? 0.12 : 0.055,
        1.02,
        0.065,
        Math.sin(a) * 0.47,
        0.9,
        -0.06 + Math.cos(a) * 0.47,
        cell
      );
      stave.rotation.y = a;
    }
    const midBand = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.facilityAtlasMat);
    midBand.rotation.x = Math.PI * 0.5;
    midBand.scale.setScalar(0.88);
    midBand.position.set(0, 0.92, -0.06);
    g.add(midBand);

    // Top Heat-Exchanger Deck in `industrial_turbine_roof` + Spinning 6-Blade Turbine Rotor
    this.addAtlasBox(g, 1.16, 0.08, 1.16, 0, 1.48, -0.06, {
      py: 'industrial_turbine_roof',
      ny: 'carbon_stealth_plate',
      all: 'carbon_stealth_plate',
    });
    this.addAtlasCyl(
      g,
      0.56,
      0.56,
      0.18,
      20,
      0,
      1.59,
      -0.06,
      'carbon_stealth_plate',
      'industrial_turbine_roof',
      true,
      4
    );
    const shroudRim = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.facilityAtlasMat);
    shroudRim.rotation.x = Math.PI * 0.5;
    shroudRim.scale.setScalar(1.0);
    shroudRim.position.set(0, 1.68, -0.06);
    g.add(shroudRim);

    const rotor = new THREE.Group();
    rotor.position.set(0, 1.58, -0.06);
    this.addAtlasCyl(
      rotor,
      0.16,
      0.16,
      0.14,
      12,
      0,
      0,
      0,
      'copper_coils',
      'brass_instrument_trim'
    );
    this.addAtlasCyl(
      rotor,
      0.09,
      0.09,
      0.18,
      10,
      0,
      0.03,
      0,
      'brass_instrument_trim',
      'brass_instrument_trim'
    );
    for (let i = 0; i < 6; i++) {
      const bladePivot = new THREE.Group();
      bladePivot.rotation.y = (i * Math.PI) / 3;
      const blade = this.addAtlasBox(
        bladePivot,
        0.3,
        0.024,
        0.13,
        0.28,
        0,
        0,
        'carbon_stealth_plate',
        false
      );
      blade.rotation.x = 0.42;
      const tip = this.addAtlasBox(
        bladePivot,
        0.065,
        0.026,
        0.13,
        0.46,
        0,
        0,
        'vermilion_hazard_trim',
        false
      );
      tip.rotation.x = 0.42;
      rotor.add(bladePivot);
    }
    g.add(rotor);
    vis.turbineRotor = rotor;

    // Twin Rear (+Z) Fuel Intake Hoppers strictly at px = -0.50 & +0.50
    for (const px of [-0.5, 0.5]) {
      this.addPortHood(
        g,
        px,
        0.855,
        0.88,
        0.34,
        0.28,
        Math.PI,
        true,
        this.assets.chevronAmber,
        'carbon_stealth_plate',
        'vermilion_hazard_trim',
        'roof_hatch',
        this.assets.copperMat
      );
      this.addAtlasPipeBetween(
        g,
        px,
        0.38,
        0.72,
        px * 0.35,
        0.62,
        0.34,
        0.095,
        'copper_coils',
        'brass_instrument_trim'
      );
    }
  }

  // ---------------------------------------------------------------------------
  // 10. RELAY PYLON (1x1 Highvolt Transformer Base + Ivory/Carbon Lattice + Halo y=3.50)
  // ---------------------------------------------------------------------------

  private buildRelayPylon(vis: BuildingVisual): void {
    const g = vis.root;

    // Base transformer pad in `highvolt_carbon` + `endfield_apron`
    this.addAtlasOct(g, 0.47, 0.22, 0, 0.11, 0, 'highvolt_carbon', 'endfield_apron', true, 4);
    this.addAtlasOct(
      g,
      0.38,
      0.14,
      0,
      0.27,
      0,
      'highvolt_carbon',
      'carbon_stealth_plate',
      true,
      4
    );
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const gusset = this.addAtlasBox(
        g,
        0.075,
        0.24,
        0.16,
        Math.cos(a) * 0.34,
        0.18,
        Math.sin(a) * 0.34,
        'carbon_stealth_plate'
      );
      gusset.rotation.y = -a + Math.PI * 0.5;
    }

    // `copper_coils` lower induction rings around the base transformer column
    this.addAtlasCyl(
      g,
      0.25,
      0.25,
      0.11,
      12,
      0,
      0.44,
      0,
      'copper_coils',
      'brass_instrument_trim',
      false,
      2
    );
    this.addAtlasCyl(
      g,
      0.22,
      0.22,
      0.1,
      12,
      0,
      0.62,
      0,
      'copper_coils',
      'brass_instrument_trim',
      false,
      2
    );

    const legPosAt = (y: number): number => {
      const t = (y - 0.24) / (3.46 - 0.24);
      return 0.25 * (1 - t) + 0.1 * t;
    };

    // Sleek lattice mast: 4 main legs in `ivory_clean_trim`
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasStrutBetween(
          g,
          sx * 0.25,
          0.24,
          sz * 0.25,
          sx * 0.1,
          3.46,
          sz * 0.1,
          0.06,
          0.06,
          'ivory_clean_trim'
        );
      }
    }

    // Mast cap plate at y = 3.46 in `gold_quantum` + `brass_instrument_trim`
    this.addAtlasBox(g, 0.28, 0.06, 0.28, 0, 3.45, 0, {
      py: 'gold_quantum',
      all: 'brass_instrument_trim',
    });
    this.addAtlasBox(g, 0.31, 0.025, 0.31, 0, 3.48, 0, 'ivory_clean_trim');

    // Cross-braces & tie-frames in `carbon_stealth_plate`
    const tiers = [0.28, 1.05, 1.85, 2.65];
    for (let t = 0; t < 3; t++) {
      const y0 = tiers[t];
      const y1 = tiers[t + 1];
      const r0 = legPosAt(y0);
      const r1 = legPosAt(y1);

      const w1 = r1 * 2 + 0.05;
      this.addAtlasBox(
        g,
        w1,
        0.048,
        w1,
        0,
        y1,
        0,
        t === 2 ? 'brass_instrument_trim' : 'carbon_stealth_plate',
        false
      );

      for (const side of [-1, 1]) {
        this.addAtlasStrutBetween(
          g,
          -r0,
          y0,
          side * r0,
          r1,
          y1,
          side * r1,
          0.026,
          0.026,
          'carbon_stealth_plate',
          false
        );
        this.addAtlasStrutBetween(
          g,
          r0,
          y0,
          side * r0,
          -r1,
          y1,
          side * r1,
          0.026,
          0.026,
          'carbon_stealth_plate',
          false
        );
        this.addAtlasStrutBetween(
          g,
          side * r0,
          y0,
          -r0,
          side * r1,
          y1,
          r1,
          0.026,
          0.026,
          'carbon_stealth_plate',
          false
        );
        this.addAtlasStrutBetween(
          g,
          side * r0,
          y0,
          r0,
          side * r1,
          y1,
          -r1,
          0.026,
          0.026,
          'carbon_stealth_plate',
          false
        );
      }
    }

    // Glowing `aether_conduit` / `gold_quantum` crown insulator (halo strictly at y = 3.50!)
    const topMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.05,
      roughness: 0.24,
      metalness: 0.2,
    });
    vis.disposables.push(topMat);
    vis.pylonTopMat = topMat;

    this.addAtlasCyl(
      g,
      0.085,
      0.085,
      0.95,
      10,
      0,
      3.16,
      0,
      'aether_conduit',
      'gold_quantum'
    );
    for (const [iy, ir] of [
      [2.88, 0.19],
      [3.08, 0.17],
      [3.28, 0.15],
    ]) {
      this.addCyl(g, ir, 0.055, ir, 0, iy, 0, topMat, false);
      this.addAtlasCyl(g, 0.1, 0.1, 0.05, 10, 0, iy - 0.055, 0, 'copper_coils');
    }

    this.addAtlasOct(g, 0.16, 0.14, 0, 3.56, 0, 'gold_quantum', 'gold_quantum', false, 4);

    const catchHalo = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    catchHalo.rotation.x = Math.PI * 0.5;
    catchHalo.position.y = 3.5;
    g.add(catchHalo);

    const innerGlowHalo = new THREE.Mesh(this.assets.stashInnerRing, topMat);
    innerGlowHalo.rotation.x = Math.PI * 0.5;
    innerGlowHalo.scale.setScalar(1.12);
    innerGlowHalo.position.y = 3.5;
    g.add(innerGlowHalo);

    this.addAtlasBox(g, 0.58, 0.04, 0.04, 0, 3.5, 0, 'ivory_clean_trim', false);
    this.addAtlasBox(g, 0.04, 0.04, 0.58, 0, 3.5, 0, 'ivory_clean_trim', false);

    const finial = new THREE.Mesh(this.assets.pipGeo, topMat);
    finial.scale.set(1.1, 1.65, 1.1);
    finial.position.y = 3.76;
    g.add(finial);
  }

  // ---------------------------------------------------------------------------
  // 11. PULSE TURRET (1x1 `highvolt_carbon` Base + Ivory/Vermilion Pods + Plasma Rails)
  // ---------------------------------------------------------------------------

  private buildPulseTurret(vis: BuildingVisual): void {
    const g = vis.root;

    // Octagonal armored base in `highvolt_carbon` + `endfield_apron`
    this.addAtlasOct(g, 0.46, 0.24, 0, 0.12, 0, 'highvolt_carbon', 'endfield_apron', true, 4);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.16, 0.13, 0.16, sx * 0.36, 0.065, sz * 0.36, 'carbon_stealth_plate');
        this.addAtlasStrutBetween(
          g,
          sx * 0.36,
          0.11,
          sz * 0.36,
          sx * 0.22,
          0.38,
          sz * 0.22,
          0.075,
          0.075,
          'carbon_stealth_plate'
        );
      }
    }

    this.addAtlasCyl(
      g,
      0.33,
      0.35,
      0.22,
      14,
      0,
      0.34,
      0,
      'carbon_stealth_plate',
      'carbon_stealth_plate',
      false,
      3
    );
    this.addAtlasCyl(
      g,
      0.36,
      0.36,
      0.065,
      14,
      0,
      0.47,
      0,
      'brass_instrument_trim',
      'carbon_stealth_plate',
      false,
      3
    );
    this.addAtlasCyl(
      g,
      0.25,
      0.25,
      0.18,
      14,
      0,
      0.58,
      0,
      'copper_coils',
      'carbon_stealth_plate',
      false,
      2
    );

    const head = new THREE.Group();
    head.position.y = 0.78;

    // Central stealth gunhouse + striking `endfield_ivory` & `vermilion_hazard_trim` cheek armor pods!
    this.addAtlasBox(head, 0.36, 0.27, 0.46, 0, 0, 0.06, {
      py: 'endfield_ivory_roof',
      all: 'carbon_stealth_plate',
    });
    for (const side of [-1, 1]) {
      this.addAtlasBox(
        head,
        0.13,
        0.29,
        0.48,
        side * 0.225,
        0.01,
        0.04,
        {
          px: 'endfield_ivory',
          nx: 'endfield_ivory',
          py: 'endfield_ivory_roof',
          nz: 'vermilion_hazard_trim',
          pz: 'endfield_ivory',
          ny: 'carbon_stealth_plate',
        },
        true,
        side > 0 ? 2 : 0
      );
      const winglet = this.addAtlasBox(
        head,
        0.08,
        0.07,
        0.34,
        side * 0.25,
        0.17,
        0.05,
        'vermilion_hazard_trim'
      );
      winglet.rotation.z = -side * 0.24;
    }

    const glacis = this.addAtlasBox(head, 0.36, 0.2, 0.2, 0, -0.02, -0.18, 'carbon_stealth_plate');
    glacis.rotation.x = 0.42;
    this.addAtlasBox(head, 0.26, 0.065, 0.38, 0, 0.165, 0.06, {
      py: 'endfield_ivory_roof',
      nz: 'vermilion_hazard_trim',
      all: 'ivory_clean_trim',
    });

    // Rear cylindrical munition drum mapped to `copper_coils`
    const drum = this.addAtlasCyl(
      head,
      0.14,
      0.14,
      0.44,
      12,
      0,
      0.02,
      0.29,
      'copper_coils',
      'brass_instrument_trim',
      false,
      2
    );
    drum.rotation.z = Math.PI * 0.5;
    this.addBox(head, 0.3, 0.045, 0.05, 0, 0.13, 0.37, this.assets.coralGlow, false);

    // Side target-acquisition sensor pod (`px: 'telemetry_screen'`) + cyan lens
    this.addAtlasBox(head, 0.12, 0.14, 0.24, 0.33, 0.04, -0.02, {
      px: 'telemetry_screen',
      py: 'ivory_clean_trim',
      all: 'carbon_stealth_plate',
    });
    const lens = this.addCyl(
      head,
      0.048,
      0.04,
      0.048,
      0.33,
      0.04,
      -0.15,
      this.assets.cyanGlow,
      false
    );
    lens.rotation.x = Math.PI * 0.5;

    // Twin Recoiling Rail-Barrels in `carbon_stealth_plate` + `aether_conduit` plasma rails!
    const buildBarrel = (bx: number): THREE.Group => {
      this.addAtlasBox(head, 0.125, 0.135, 0.22, bx, 0.01, -0.22, 'carbon_stealth_plate');
      this.addAtlasBox(head, 0.14, 0.05, 0.055, bx, 0.01, -0.31, 'vermilion_hazard_trim');

      const barrelGrp = new THREE.Group();
      // Upper & lower ballistic carbon rail-shrouds
      this.addAtlasBox(barrelGrp, 0.078, 0.032, 0.38, bx, 0.044, -0.34, 'carbon_stealth_plate');
      this.addAtlasBox(barrelGrp, 0.078, 0.032, 0.38, bx, -0.024, -0.34, 'carbon_stealth_plate');
      // Glowing `aether_conduit` plasma accelerator core rail
      const plasmaRail = this.addAtlasBox(
        barrelGrp,
        0.048,
        0.042,
        0.38,
        bx,
        0.01,
        -0.35,
        'aether_conduit',
        false
      );
      plasmaRail.rotation.x = 0;
      this.addBox(barrelGrp, 0.026, 0.022, 0.3, bx, 0.066, -0.36, this.assets.cyanGlow, false);
      this.addAtlasBox(barrelGrp, 0.09, 0.09, 0.085, bx, 0.01, -0.51, 'carbon_stealth_plate');
      head.add(barrelGrp);
      return barrelGrp;
    };

    vis.turretBarrelL = buildBarrel(-0.145);
    vis.turretBarrelR = buildBarrel(0.145);

    g.add(head);
    vis.turretHead = head;
  }

  // ---------------------------------------------------------------------------
  // DIVISION 1 — ENDFIELD COMMAND & PROTOCOL
  // 12. STASH PORT (1x1 Ceramic-Ivory & Gold Quartermaster Vault + Manifest Screen)
  // ---------------------------------------------------------------------------

  private buildStashPort(vis: BuildingVisual): void {
    const g = vis.root;

    const padZ = 0.03;
    // Architectural apron foundation pad
    this.addAtlasOct(g, 0.4, 0.1, 0, 0.05, padZ, 'carbon_stealth_plate', 'endfield_apron', true, 4);

    // Crisp Ceramic-Ivory & Gold Quartermaster Vault (`endfield_ivory` sides, `telemetry_screen` front, `gold_quantum` top hatch!)
    this.addAtlasBox(g, 0.58, 0.3, 0.54, 0, 0.24, padZ, {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      pz: 'endfield_ivory',
      nz: 'telemetry_screen',
      py: 'gold_quantum',
      ny: 'carbon_stealth_plate',
    });
    // Upper Quartermaster Hatch Bezel (`endfield_ivory_roof` + `gold_quantum` center deck)
    this.addAtlasBox(g, 0.48, 0.055, 0.46, 0, 0.415, padZ, {
      py: 'endfield_ivory_roof',
      all: 'ivory_clean_trim',
    });
    this.addAtlasCyl(
      g,
      0.22,
      0.22,
      0.04,
      12,
      0,
      0.45,
      padZ,
      'brass_instrument_trim',
      'gold_quantum'
    );

    // Upward-Angled Front Manifest Display Console (`telemetry_screen` tilted +0.42 toward overhead camera!)
    const manifestConsole = this.addAtlasBox(g, 0.36, 0.16, 0.08, 0, 0.37, -0.25, {
      nz: 'telemetry_screen',
      py: 'brass_instrument_trim',
      all: 'ivory_clean_trim',
    });
    manifestConsole.rotation.x = 0.42;

    // 4 `brass_instrument_trim` heavy vault latches & corner clamps
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cz = padZ + sz * 0.26;
        this.addAtlasBox(g, 0.1, 0.28, 0.1, sx * 0.28, 0.23, cz, 'brass_instrument_trim');
        this.addAtlasStrutBetween(
          g,
          sx * 0.28,
          0.35,
          cz,
          sx * 0.2,
          0.44,
          padZ + sz * 0.18,
          0.05,
          0.05,
          'brass_instrument_trim'
        );
      }
    }

    // Low-profile recessed Sink belt docking slots on +Z, -X, and +X edges
    for (const d of [1, 2, 3] as Dir[]) {
      const slot = new THREE.Group();
      slot.position.set(DIR_DX[d] * 0.42, 0, DIR_DZ[d] * 0.42);
      slot.rotation.y = dirToRotY(d);
      const inTread = this.addBox(
        slot,
        0.48,
        0.095,
        0.15,
        0,
        0.0475,
        0,
        this.assets.beltTrackMat,
        false
      );
      inTread.rotation.y = Math.PI;
      this.addAtlasBox(slot, 0.06, 0.15, 0.15, -0.27, 0.075, 0, 'brass_instrument_trim');
      this.addAtlasBox(slot, 0.06, 0.15, 0.15, 0.27, 0.075, 0, 'brass_instrument_trim');
      this.addAtlasBox(slot, 0.58, 0.045, 0.14, 0, 0.165, 0.01, 'ivory_clean_trim');
      g.add(slot);
    }

    const spoutMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.78,
      roughness: 0.28,
    });
    vis.disposables.push(spoutMat);
    vis.stashSpoutMat = spoutMat;

    vis.stashChevron = this.addPortHood(
      g,
      0,
      -0.39,
      0.56,
      0.21,
      0.2,
      0,
      false,
      spoutMat,
      'ivory_clean_trim',
      'brass_instrument_trim',
      'endfield_ivory_roof',
      this.assets.goldTrim
    );

    const outerRing = new THREE.Mesh(this.assets.stashOuterRing, this.assets.stashGoldRingMat);
    outerRing.rotation.x = Math.PI * 0.5;
    outerRing.position.set(0, 0.49, padZ);
    g.add(outerRing);
    vis.stashVortexMesh = outerRing;

    const innerRing = new THREE.Mesh(this.assets.stashInnerRing, this.assets.stashCyanRingMat);
    innerRing.position.set(0, 0.62, padZ);
    innerRing.rotation.x = 0.55;
    g.add(innerRing);
    vis.stashInnerRing = innerRing;

    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.84,
      roughness: 0.24,
      metalness: 0.25,
    });
    vis.disposables.push(coreMat);
    vis.stashCoreMat = coreMat;

    const crystal = new THREE.Mesh(this.assets.pipGeo, coreMat);
    crystal.scale.set(1.15, 1.65, 1.15);
    crystal.position.set(0, 0.62, padZ);
    g.add(crystal);
    vis.stashCrystal = crystal;
  }

  // ---------------------------------------------------------------------------
  // Sleek Holographic Ghosts & Tactical Selection Reticle
  // ---------------------------------------------------------------------------

  private syncGhosts(state: WorldState, elapsedSec: number): void {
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
      gVis.root.rotation.y = g.type === 'belt_bridge' ? 0 : dirToRotY(g.dir);

      const prog = Math.max(0, Math.min(1, g.buildProgress));
      const shimmer = Math.sin(elapsedSec * 7 + g.id) * 0.022;

      if (gVis.isSplineBelt) {
        if (gVis.fillMat) {
          gVis.fillMat.opacity = 0.18 + prog * 0.44 + shimmer * 1.4;
        }
        gVis.bandGroup.position.y = 0.008 + shimmer * 0.65;
      } else {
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
    const fw = def.w * 0.9;
    const fh = def.h * 0.9;

    const tint = new THREE.Color(g.placedByColor || '#38bdf8');
    const brightTint = tint.clone().lerp(new THREE.Color(0xffffff), 0.45);

    if (g.type === 'belt' && beltSpec) {
      const { treadGeo, frameGeo } = this.getCachedBeltGeometries(beltSpec);

      const shellMat = new THREE.MeshBasicMaterial({
        color: tint,
        transparent: true,
        opacity: 0.2,
        wireframe: true,
        depthWrite: false,
      });
      const fillMat = new THREE.MeshBasicMaterial({
        color: tint,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const bandMat = new THREE.MeshBasicMaterial({
        color: brightTint,
        transparent: true,
        opacity: 0.46,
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
      opacity: 0.22,
      wireframe: true,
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
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(shellMat, fillMat, bandMat);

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

        const post = new THREE.Mesh(this.assets.unitBox, fillMat);
        post.scale.set(0.028, maxHeight, 0.028);
        post.position.set(cx, maxHeight * 0.5 + 0.02, cz);
        root.add(post);
      }
    }

    const shell = new THREE.Mesh(this.assets.unitBox, shellMat);
    shell.scale.set(fw * 0.96, maxHeight, fh * 0.96);
    shell.position.y = maxHeight * 0.5 + 0.03;
    root.add(shell);

    const fillMesh = new THREE.Mesh(this.assets.unitBox, fillMat);
    fillMesh.scale.set(fw * 0.9, maxHeight * 0.1, fh * 0.9);
    fillMesh.position.y = maxHeight * 0.05 + 0.03;
    root.add(fillMesh);

    if (g.type === 'belt_bridge') {
      this.addChevron(root, 0, 0.045, -0.26, 0, 0.72, bandMat);
      this.addChevron(root, 0.26, 0.045, 0, -Math.PI * 0.5, 0.72, bandMat);
    } else if (g.type !== 'relay_pylon') {
      const chevScale = def.w > 1 ? 1.2 : 0.9;
      if (def.w === 2) {
        this.addChevron(root, -0.5, 0.045, -fh * 0.34, 0, 0.85, bandMat);
        this.addChevron(root, 0.5, 0.045, -fh * 0.34, 0, 0.85, bandMat);
      } else {
        this.addChevron(root, 0, 0.045, -fh * 0.34, 0, chevScale, bandMat);
      }
      if (g.type === 'splitter') {
        this.addChevron(root, -fw * 0.32, 0.045, 0.04, Math.PI * 0.5, 0.72, bandMat);
        this.addChevron(root, fw * 0.32, 0.045, 0.04, -Math.PI * 0.5, 0.72, bandMat);
      }
    }

    const bandGroup = new THREE.Group();
    const thickness = 0.045;
    const nBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    nBar.scale.set(fw + 0.06, thickness, thickness);
    nBar.position.z = -fh * 0.5;
    const sBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    sBar.scale.set(fw + 0.06, thickness, thickness);
    sBar.position.z = fh * 0.5;
    const wBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    wBar.scale.set(thickness, thickness, fh + 0.06);
    wBar.position.x = -fw * 0.5;
    const eBar = new THREE.Mesh(this.assets.unitBox, bandMat);
    eBar.scale.set(thickness, thickness, fh + 0.06);
    eBar.position.x = fw * 0.5;
    bandGroup.add(nBar, sBar, wBar, eBar);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const node = new THREE.Mesh(this.assets.unitBox, bandMat);
        node.scale.set(0.085, 0.085, 0.085);
        node.position.set(sx * fw * 0.5, 0, sz * fh * 0.5);
        bandGroup.add(node);
      }
    }
    bandGroup.position.y = 0.06;
    root.add(bandGroup);

    return {
      id: g.id,
      type: g.type,
      colorHex: g.placedByColor,
      root,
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

    this.selectionGroup.position.set(b.x + b.w * 0.5, groundY + 0.045, b.z + b.h * 0.5);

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
  // 11 Bespoke 3D Belt Cargo Items (1.14x) + Curved/Sloped/Banked Spline Motion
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
      // Exact quarter-circle arc matching 90° spline elbows (C1 position & perpendicular tangent continuity)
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
    let wx = cx + ox;
    let wy = baseY + 0.156;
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
        Math.max((hRear + hFront) * 0.5, hMid) +
        (1 - Math.cos(pitchX)) * 0.14;
      wy = baseY + 0.156 + hop;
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
        const turnCross = inFwdX * outFwdZ - inFwdZ * outFwdX; // -1 left turn, +1 right turn
        const slopeTorsion = THREE.MathUtils.clamp(
          (qDyExit - qDyEntry) * 0.08,
          -0.045,
          0.045
        );
        rollZ = turnCross * (BELT_PEAK_BANK_RAD + slopeTorsion) * Math.sin(Math.PI * p);
      }

      // Offset carrier pallet along the rotated banked/sloped Up normal (0.156m) so zero tread clipping occurs
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitchX);
      const sinP = Math.sin(pitchX);
      const cosR = Math.cos(rollZ);
      const sinR = Math.sin(rollZ);

      const ux = -sinR * cosY + sinP * cosR * sinY;
      const uy = cosP * cosR;
      const uz = sinR * sinY + sinP * cosR * cosY;

      wx = cx + ox + ux * 0.156;
      wy = baseY + relY + uy * 0.156;
      wz = cz + oz + uz * 0.156;
    }

    this.dummyObj.position.set(wx, wy, wz);
    this.dummyObj.rotation.set(pitchX, yaw, rollZ, 'YXZ');
    this.dummyObj.scale.setScalar(1);
    this.dummyObj.updateMatrix();
    this.beltTrayMesh.setMatrixAt(trayIndex, this.dummyObj.matrix);

    const itemKind = lane.item;
    const itemIdx = this.beltCargoCounts[itemKind];
    if (itemIdx < MAX_ITEMS_PER_KIND) {
      this.dummyObj.scale.setScalar(CARGO_VISUAL_SCALE);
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

    this.beltTrayMesh.count = trayCount;
    this.beltTrayMesh.visible = trayCount > 0;
    if (trayCount > 0) {
      this.beltTrayMesh.instanceMatrix.needsUpdate = true;
    }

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
