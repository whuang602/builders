import * as THREE from 'three';
import {
  BELT_SPEED,
  CORE_POWER_RADIUS,
  DIR_DX,
  DIR_DZ,
  ELEVATION_HEIGHT,
  inBounds,
  MAP_SIZE,
  oppositeDir,
  OUTPOST_POWER_RADIUS,
  OUTPOST_TILE_X,
  OUTPOST_TILE_Z,
  PYLON_LINK_RANGE,
  PYLON_POWER_RADIUS,
  rotateDir,
  SPIRE_TILE_X,
  SPIRE_TILE_Z,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
  tileIdx,
} from '../shared/constants.ts';
import { canPlaceBuilding, isBuildingUnlocked } from '../shared/mapGen.ts';
import { BUILDINGS } from '../shared/registry.ts';
import type { BuildingType, Dir, ResourceKind, WorldState } from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';
import type { ClientToolState } from './clientTypes.ts';
import {
  type BeltShapeSpec,
  type BeltSplineWorldPose,
  computeFactorioSpritePose,
  createBeltSplineGeometries,
  createFactorioSpriteQuadGeometry,
  createLogistics3DPreviewGeometry,
  createRelayPylon3DGeometry,
  dirToRotY,
  FACTORIO_MACHINE_SPRITE_SPECS,
  type FactorioMachineSpriteSpec,
  resolveBeltShapeSpec,
  sampleBeltSplineWorldPose,
  type VirtualBeltEntry,
} from './factoryMeshes.ts';
import { getWorldTextures } from './textureLibrary.ts';
import type { WorldTextureSet } from './textureLibrary.ts';
import {
  TOROIDAL_ATLAS_INNER_SPAN,
  TOROIDAL_QUAD_ORIGINS,
  createUvBoxGeometry,
  createUvCylinderGeometry,
} from './uvAtlas.ts';

interface BeltPreviewSlot {
  root: THREE.Group;
  treadMesh: THREE.Mesh;
  frameMesh: THREE.Mesh;
}

const TOTAL_TILES = MAP_SIZE * MAP_SIZE;
const MAX_PREVIEW_INSTANCES = 256;
const MAX_PREVIEW_FRAME_BARS = MAX_PREVIEW_INSTANCES * 4;
const MAX_POWER_BORDER_BARS = TOTAL_TILES * 2;
const MAX_POWER_NODES = 256;
const NODE_AURA_DASHES = 36;
const PYLON_RING_SEGMENTS = 72;
const MAX_PYLON_PREVIEW_LINKS = 8;
const PYLON_PREVIEW_CATENARY_STEPS = 10;
const MAX_PYLON_LINK_SEGMENTS = MAX_PYLON_PREVIEW_LINKS * PYLON_PREVIEW_CATENARY_STEPS + 4;
const CURSOR_GRID_SPAN = 10; // Covers up to 10x10 tiles centered on 1x1..4x4 footprints
const CURSOR_GRID_MAX_VERTS = (CURSOR_GRID_SPAN + 2) * (CURSOR_GRID_SPAN + 2) * 4 + 64;
const DIORAMA_SKIRT_Y = -2.4;
const NEST_CLEARANCE_RADIUS = 2.25;
const PROP_OCCUPANCY_CLEARANCE_RADIUS = 0.62;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

interface LandmarkPadSpec {
  readonly xMin: number;
  readonly xMax: number;
  readonly zMin: number;
  readonly zMax: number;
  readonly coreXMin: number;
  readonly coreXMax: number;
  readonly coreZMin: number;
  readonly coreZMax: number;
  readonly accentHex: number;
}

const LANDMARK_PADS: readonly LandmarkPadSpec[] = [
  // Supply Outpost (3x3 at OUTPOST_TILE_X..OUTPOST_TILE_X+2, OUTPOST_TILE_Z..OUTPOST_TILE_Z+2) -> 7x7 apron
  {
    xMin: OUTPOST_TILE_X - 2,
    xMax: OUTPOST_TILE_X + 4,
    zMin: OUTPOST_TILE_Z - 2,
    zMax: OUTPOST_TILE_Z + 4,
    coreXMin: OUTPOST_TILE_X,
    coreXMax: OUTPOST_TILE_X + 2,
    coreZMin: OUTPOST_TILE_Z,
    coreZMax: OUTPOST_TILE_Z + 2,
    accentHex: 0xf59e0b,
  },
  // Rocket Stabilizer Silo (4x4 at SPIRE_TILE_X..SPIRE_TILE_X+3, SPIRE_TILE_Z..SPIRE_TILE_Z+3) -> 8x8 apron
  {
    xMin: SPIRE_TILE_X - 2,
    xMax: SPIRE_TILE_X + 5,
    zMin: SPIRE_TILE_Z - 2,
    zMax: SPIRE_TILE_Z + 5,
    coreXMin: SPIRE_TILE_X,
    coreXMax: SPIRE_TILE_X + 3,
    coreZMin: SPIRE_TILE_Z,
    coreZMax: SPIRE_TILE_Z + 3,
    accentHex: 0x7dd3fc,
  },
];

interface RampSpanInfo {
  axis: 'ns' | 'ew' | 'flat';
  xStart: number;
  xEnd: number;
  zStart: number;
  zEnd: number;
  elevA: number; // North (for 'ns') or West (for 'ew')
  elevB: number; // South (for 'ns') or East (for 'ew')
}

interface ResourcePatch {
  kind: ResourceKind;
  elev: number;
  cx: number;
  cz: number;
  radius: number;
  tiles: Array<[number, number]>;
}

interface ClearablePropInstance {
  wx: number;
  wz: number;
  baseMatrix: THREE.Matrix4;
}

interface ClearableInstancedGroup {
  mesh: THREE.InstancedMesh;
  instances: ClearablePropInstance[];
}

interface SporeMoteSeed {
  wx: number;
  wy: number;
  wz: number;
  phase: number;
  speed: number;
  amp: number;
  orbit: number;
  scale: number;
  occluded: boolean;
}

interface AtmosphericMoteSeed {
  wx: number;
  wy: number;
  wz: number;
  phase: number;
  speed: number;
  driftX: number;
  driftY: number;
  driftZ: number;
  scale: number;
}

interface SwayFloraSeed {
  tileIndex: number;
  wx: number;
  wy: number;
  wz: number;
  yaw: number;
  scaleXZ: number;
  scaleY: number;
  phase: number;
  occluded: boolean;
}

function tileHash(x: number, z: number): number {
  let h = (x * 374761393 + z * 668265263) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function tileHash2(x: number, z: number, salt: number): number {
  let h = (x * 1103515245 + z * 12345 + salt * 2654435761) | 0;
  h = ((h ^ (h >>> 15)) * 2246822519) | 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967295;
}

function buildingHasDirectionalIo(type: BuildingType): boolean {
  return (
    type !== 'relay_pylon' &&
    type !== 'pulse_turret' &&
    type !== 'anchor_core' &&
    type !== 'outpost_alpha' &&
    type !== 'orbital_spire'
  );
}

/**
 * Expands the contiguous ramp rectangle [xStart..xEnd, zStart..zEnd] and uses majority
 * boundary voting so flanking side cliffs never tear edge columns of E-W or N-S ramps.
 */
function resolveRampSpan(state: WorldState, ix: number, iz: number): RampSpanInfo {
  const baseElev = state.elevations[tileIdx(ix, iz)];

  let xStart = ix;
  while (xStart > 0 && state.ramps[tileIdx(xStart - 1, iz)] === 1) xStart--;
  let xEnd = ix;
  while (xEnd < MAP_SIZE - 1 && state.ramps[tileIdx(xEnd + 1, iz)] === 1) xEnd++;

  let zStart = iz;
  while (zStart > 0 && state.ramps[tileIdx(ix, zStart - 1)] === 1) zStart--;
  let zEnd = iz;
  while (zEnd < MAP_SIZE - 1 && state.ramps[tileIdx(ix, zEnd + 1)] === 1) zEnd++;

  let nsVotes = 0;
  let votedElevN = baseElev;
  let votedElevS = baseElev;
  for (let tx = xStart; tx <= xEnd; tx++) {
    const nOk = inBounds(tx, zStart - 1) && state.ramps[tileIdx(tx, zStart - 1)] !== 1;
    const sOk = inBounds(tx, zEnd + 1) && state.ramps[tileIdx(tx, zEnd + 1)] !== 1;
    if (nOk && sOk) {
      const eN = state.elevations[tileIdx(tx, zStart - 1)];
      const eS = state.elevations[tileIdx(tx, zEnd + 1)];
      if (eN !== eS) {
        if (nsVotes === 0 || tx === ix) {
          votedElevN = eN;
          votedElevS = eS;
        }
        nsVotes++;
      }
    }
  }

  let ewVotes = 0;
  let votedElevW = baseElev;
  let votedElevE = baseElev;
  for (let tz = zStart; tz <= zEnd; tz++) {
    const wOk = inBounds(xStart - 1, tz) && state.ramps[tileIdx(xStart - 1, tz)] !== 1;
    const eOk = inBounds(xEnd + 1, tz) && state.ramps[tileIdx(xEnd + 1, tz)] !== 1;
    if (wOk && eOk) {
      const eW = state.elevations[tileIdx(xStart - 1, tz)];
      const eE = state.elevations[tileIdx(xEnd + 1, tz)];
      if (eW !== eE) {
        if (ewVotes === 0 || tz === iz) {
          votedElevW = eW;
          votedElevE = eE;
        }
        ewVotes++;
      }
    }
  }

  if (nsVotes >= ewVotes && nsVotes > 0) {
    return {
      axis: 'ns',
      xStart,
      xEnd,
      zStart,
      zEnd,
      elevA: votedElevN,
      elevB: votedElevS,
    };
  }

  if (ewVotes > 0) {
    return {
      axis: 'ew',
      xStart,
      xEnd,
      zStart,
      zEnd,
      elevA: votedElevW,
      elevB: votedElevE,
    };
  }

  return {
    axis: 'flat',
    xStart,
    xEnd,
    zStart,
    zEnd,
    elevA: baseElev,
    elevB: baseElev,
  };
}

function isTileInLandmarkPad(x: number, z: number): boolean {
  for (const pad of LANDMARK_PADS) {
    if (x >= pad.xMin && x <= pad.xMax && z >= pad.zMin && z <= pad.zMax) {
      return true;
    }
  }
  return false;
}

function mergeNonIndexedGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  let allHaveUv = true;
  for (const g of nonIndexed) {
    totalVerts += g.getAttribute('position').count;
    if (!g.getAttribute('uv')) {
      allHaveUv = false;
    }
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = allHaveUv ? new Float32Array(totalVerts * 2) : null;

  let offset3 = 0;
  let offset2 = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = g.getAttribute('normal') as THREE.BufferAttribute;

    positions.set(posAttr.array as Float32Array, offset3);
    normals.set(normAttr.array as Float32Array, offset3);

    if (uvs) {
      const uvAttr = g.getAttribute('uv') as THREE.BufferAttribute;
      uvs.set(uvAttr.array as Float32Array, offset2);
      offset2 += posAttr.count * 2;
    }
    offset3 += posAttr.count * 3;

    if (nonIndexed[i] !== parts[i]) {
      nonIndexed[i].dispose();
    }
    parts[i].dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  if (uvs) {
    merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  return merged;
}

function applyPlanarBoxUvs(geo: THREE.BufferGeometry, uvScale: number): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = norm ? Math.abs(norm.getY(i)) : 1;
    if (ny > 0.55) {
      uvs[i * 2] = x * uvScale;
      uvs[i * 2 + 1] = z * uvScale;
    } else {
      uvs[i * 2] = (x + z) * uvScale;
      uvs[i * 2 + 1] = 0.85 + y * uvScale;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

/**
 * Interlocking hexagonal columnar basalt buttress cluster hugging vertical cliff faces.
 * Local Y: 0 (cliff foot) -> 1.0 (normalized height), local +Z = outward from cliff wall.
 */
function createBasaltButtressGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const mainCol = new THREE.CylinderGeometry(0.125, 0.165, 0.92, 6);
  mainCol.scale(1.15, 1, 0.76);
  mainCol.translate(-0.09, 0.46, 0.06);
  parts.push(mainCol);

  const mainCap = new THREE.ConeGeometry(0.125, 0.1, 6);
  mainCap.scale(1.15, 1, 0.76);
  mainCap.rotateX(0.12);
  mainCap.translate(-0.09, 0.96, 0.058);
  parts.push(mainCap);

  const subCol = new THREE.CylinderGeometry(0.105, 0.14, 0.64, 6);
  subCol.scale(1.1, 1, 0.7);
  subCol.translate(0.14, 0.32, 0.052);
  parts.push(subCol);

  const subCap = new THREE.ConeGeometry(0.105, 0.09, 6);
  subCap.scale(1.1, 1, 0.7);
  subCap.rotateZ(-0.14);
  subCap.translate(0.14, 0.675, 0.052);
  parts.push(subCap);

  const merged = mergeNonIndexedGeometries(parts);
  applyPlanarBoxUvs(merged, 0.42);
  return merged;
}

/**
 * Broad-base cliff-toe talus boulders (sunk to y = -0.06 so zero undercut/floating).
 */
function createTalusScatterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const b1 = new THREE.CylinderGeometry(0.08, 0.16, 0.16, 6);
  b1.scale(1.25, 1, 0.88);
  b1.rotateZ(0.12);
  b1.translate(-0.14, 0.02, 0.02);
  parts.push(b1);

  const b2 = new THREE.CylinderGeometry(0.06, 0.125, 0.13, 5);
  b2.scale(1.1, 1, 0.92);
  b2.rotateX(-0.1);
  b2.translate(0.12, 0.01, 0.03);
  parts.push(b2);

  const b3 = new THREE.ConeGeometry(0.095, 0.14, 5);
  b3.scale(1.15, 1, 0.85);
  b3.translate(0.0, 0.02, -0.015);
  parts.push(b3);

  const merged = mergeNonIndexedGeometries(parts);
  applyPlanarBoxUvs(merged, 0.45);
  return merged;
}

function createSharedFacilityMaterial(tex: WorldTextureSet): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: tex.facilityAtlasAlbedo,
    bumpMap: tex.facilityAtlasBump,
    bumpScale: 0.035,
    roughnessMap: tex.facilityAtlasRoughness,
    roughness: 1.0,
    metalness: 0.16,
    emissiveMap: tex.facilityAtlasEmissive,
    emissive: 0xffffff,
    emissiveIntensity: 0.85,
  });
}

/**
 * Creates a MeshStandardMaterial that samples a toroidal-padded quadrant of a 2x2 ClampToEdge
 * PBR Atlas (`biomeAtlas`, `calmBiomeAtlas`, or `overlayAtlas`) via `textureGrad` with dFdx/dFdy
 * before `fract()`, preserving 100% seamless hardware anisotropic mipmapping & bump relief!
 */
function createToroidalAtlasMaterial(
  albedoAtlas: THREE.Texture,
  bumpAtlas: THREE.Texture,
  quadOrigin: THREE.Vector2,
  opts: {
    color?: number;
    vertexColors?: boolean;
    bumpScale?: number;
    roughness?: number;
    metalness?: number;
    flatShading?: boolean;
    samplingMode?: 'grid' | 'dualRotated' | 'strataHorizontal';
    cacheKey: string;
  }
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: opts.color ?? 0xffffff,
    vertexColors: opts.vertexColors ?? false,
    map: albedoAtlas,
    bumpMap: bumpAtlas,
    bumpScale: opts.bumpScale ?? 0.045,
    roughness: opts.roughness ?? 0.86,
    metalness: opts.metalness ?? 0.08,
    flatShading: opts.flatShading ?? false,
  });

  const ox = quadOrigin.x.toFixed(5);
  const oy = quadOrigin.y.toFixed(5);
  const span = TOROIDAL_ATLAS_INNER_SPAN.toFixed(4);
  const mode = opts.samplingMode ?? 'grid';

  mat.customProgramCacheKey = () => `toroidal-atlas-${opts.cacheKey}-${mode}-${ox}-${oy}`;
  mat.onBeforeCompile = (shader) => {
    const commonHelpers = `
const mat2 TOROIDAL_DUAL_ROT = mat2( 0.7986, -0.6018, 0.6018, 0.7986 );

float toroidalHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float toroidalVnoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = toroidalHash21( i );
  float b = toroidalHash21( i + vec2( 1.0, 0.0 ) );
  float c = toroidalHash21( i + vec2( 0.0, 1.0 ) );
  float d = toroidalHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float toroidalFbm2( vec2 p ) {
  float v = 0.65 * toroidalVnoise2( p );
  p = mat2( 0.80, -0.60, 0.60, 0.80 ) * p * 2.03 + vec2( 11.7, 5.3 );
  v += 0.35 * toroidalVnoise2( p );
  return v;
}

vec4 sampleToroidalCell( sampler2D atlas, vec2 quadOrigin, vec2 tileUV ) {
  vec2 dx = dFdx( tileUV ) * ${span};
  vec2 dy = dFdy( tileUV ) * ${span};
  vec2 uv = quadOrigin + fract( tileUV ) * ${span};
  return textureGrad( atlas, uv, dx, dy );
}`;

    const mapSampleExpr =
      mode === 'dualRotated'
        ? `vec2 uvA = vMapUv;
  vec2 uvB = TOROIDAL_DUAL_ROT * ( vMapUv * 0.43 ) + vec2( 17.31, 9.17 );
  float dualBlend = smoothstep( 0.32, 0.68, toroidalFbm2( vMapUv * 0.42 ) );
  vec4 sampledDiffuseColor = mix(
    sampleToroidalCell( map, vec2( ${ox}, ${oy} ), uvA ),
    sampleToroidalCell( map, vec2( ${ox}, ${oy} ), uvB ),
    dualBlend
  );
  float atmoWash = toroidalFbm2( vMapUv * 0.18 + vec2( 6.7, 19.3 ) );
  sampledDiffuseColor.rgb *= mix( vec3( 0.95, 0.98, 1.04 ), vec3( 1.05, 1.01, 0.95 ), atmoWash );`
        : mode === 'strataHorizontal'
          ? `vec2 uvA = vMapUv;
  vec2 uvB = vec2( vMapUv.x * 0.41 + 7.31, vMapUv.y * 0.94 + 0.03 );
  float strataBlend = smoothstep( 0.30, 0.70, toroidalFbm2( vec2( vMapUv.x * 0.34, vMapUv.y * 0.55 ) ) );
  vec4 sampledDiffuseColor = mix(
    sampleToroidalCell( map, vec2( ${ox}, ${oy} ), uvA ),
    sampleToroidalCell( map, vec2( ${ox}, ${oy} ), uvB ),
    strataBlend
  );`
          : `vec4 sampledDiffuseColor = sampleToroidalCell( map, vec2( ${ox}, ${oy} ), vMapUv );`;

    const bumpExpr =
      mode === 'dualRotated'
        ? `vec2 uvB = TOROIDAL_DUAL_ROT * ( vBumpMapUv * 0.43 ) + vec2( 17.31, 9.17 );
    vec2 dSTdxB = dFdx( uvB ) * ${span};
    vec2 dSTdyB = dFdy( uvB ) * ${span};
    vec2 uvBaseB = vec2( ${ox}, ${oy} ) + fract( uvB ) * ${span};
    float HllB = bumpScale * textureGrad( bumpMap, uvBaseB, dSTdxB, dSTdyB ).x;
    float dBxB = bumpScale * textureGrad( bumpMap, uvBaseB + dSTdxB, dSTdxB, dSTdyB ).x - HllB;
    float dByB = bumpScale * textureGrad( bumpMap, uvBaseB + dSTdyB, dSTdxB, dSTdyB ).x - HllB;
    float dualB = smoothstep( 0.32, 0.68, toroidalFbm2( vBumpMapUv * 0.42 ) );
    return mix( vec2( dBx, dBy ), vec2( dBxB, dByB ), dualB );`
        : mode === 'strataHorizontal'
          ? `vec2 uvB = vec2( vBumpMapUv.x * 0.41 + 7.31, vBumpMapUv.y * 0.94 + 0.03 );
    vec2 dSTdxB = dFdx( uvB ) * ${span};
    vec2 dSTdyB = dFdy( uvB ) * ${span};
    vec2 uvBaseB = vec2( ${ox}, ${oy} ) + fract( uvB ) * ${span};
    float HllB = bumpScale * textureGrad( bumpMap, uvBaseB, dSTdxB, dSTdyB ).x;
    float dBxB = bumpScale * textureGrad( bumpMap, uvBaseB + dSTdxB, dSTdxB, dSTdyB ).x - HllB;
    float dByB = bumpScale * textureGrad( bumpMap, uvBaseB + dSTdyB, dSTdxB, dSTdyB ).x - HllB;
    float strataB = smoothstep( 0.30, 0.70, toroidalFbm2( vec2( vBumpMapUv.x * 0.34, vBumpMapUv.y * 0.55 ) ) );
    return mix( vec2( dBx, dBy ), vec2( dBxB, dByB ), strataB );`
          : `return vec2( dBx, dBy );`;

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${commonHelpers}`)
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  ${mapSampleExpr}
  diffuseColor *= sampledDiffuseColor;
#endif`
      )
      .replace(
        '#include <bumpmap_pars_fragment>',
        `#ifdef USE_BUMPMAP
  uniform sampler2D bumpMap;
  uniform float bumpScale;

  vec2 dHdxy_fwd() {
    vec2 dSTdx = dFdx( vBumpMapUv ) * ${span};
    vec2 dSTdy = dFdy( vBumpMapUv ) * ${span};
    vec2 uvBase = vec2( ${ox}, ${oy} ) + fract( vBumpMapUv ) * ${span};
    float Hll = bumpScale * textureGrad( bumpMap, uvBase, dSTdx, dSTdy ).x;
    float dBx = bumpScale * textureGrad( bumpMap, uvBase + dSTdx, dSTdx, dSTdy ).x - Hll;
    float dBy = bumpScale * textureGrad( bumpMap, uvBase + dSTdy, dSTdx, dSTdy ).x - Hll;
    ${bumpExpr}
  }

  vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
    vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
    vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
    vec3 vN = surf_norm;
    vec3 R1 = cross( vSigmaY, vN );
    vec3 R2 = cross( vN, vSigmaX );
    float fDet = dot( vSigmaX, R1 ) * faceDirection;
    vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
    return normalize( abs( fDet ) * surf_norm - vGrad );
  }
#endif`
      );
  };

  return mat;
}

/**
 * Engineered Factorio/Endfield sloped ramp retaining wall (1.0m unit length along Z) mapped into
 * `facility_atlas`: stepped dressed-stone plinth, weathered dark-iron & corten retaining cheek wall,
 * riveted steel & hazard-chevron top coping beam (`y = +0.34m`), and vertical I-beam buttress ribs
 * so inclined ramps remain unmistakable even when a conveyor belt runs up the center!
 */
function createRampCurbGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // 1. Stepped dressed-stone & dark-iron basal plinth (y = -0.02 .. +0.10)
  const stonePlinth = createUvBoxGeometry(0.27, 0.12, 1.0, {
    px: 'plinth_pad',
    nx: 'plinth_pad',
    py: 'endfield_apron',
    all: 'highvolt_carbon',
  });
  stonePlinth.translate(0, 0.04, 0);
  parts.push(stonePlinth);

  // 2. Heavy weathered dark-iron & corten sloped cheek wall (y = +0.10 .. +0.29)
  const cheekRail = createUvBoxGeometry(0.225, 0.19, 1.0, {
    px: 'foundry_corten',
    nx: 'foundry_corten',
    py: 'slate_armor',
    pz: 'highvolt_carbon',
    nz: 'highvolt_carbon',
    ny: 'highvolt_carbon',
  });
  cheekRail.translate(0, 0.195, 0);
  parts.push(cheekRail);

  // 3. Riveted steel & hazard-chevron top coping rail (y = +0.29 .. +0.352)
  const topCoping = createUvBoxGeometry(0.246, 0.062, 1.0, {
    px: 'hazard_bumper',
    nx: 'hazard_bumper',
    py: 'steel_ribbing',
    pz: 'slate_armor',
    nz: 'slate_armor',
    ny: 'highvolt_carbon',
  });
  topCoping.translate(0, 0.321, 0);
  parts.push(topCoping);

  // 4. Deep sub-deck carbon-stone foundation skirt sealing underside into sloped ramp bank
  const lowerSkirt = createUvBoxGeometry(0.285, 0.36, 1.0, {
    px: 'plinth_pad',
    nx: 'plinth_pad',
    all: 'highvolt_carbon',
  });
  lowerSkirt.translate(0, -0.19, 0);
  parts.push(lowerSkirt);

  // 5. Two vertical exterior dark-iron / brass-capped I-beam buttress ribs per meter
  for (const zOff of [-0.28, 0.28]) {
    const rib = createUvBoxGeometry(0.305, 0.44, 0.13, {
      py: 'brass_instrument_trim',
      px: 'slate_armor',
      nx: 'slate_armor',
      all: 'highvolt_carbon',
    });
    rib.translate(0, 0.145, zOff);
    parts.push(rib);
  }

  return mergeNonIndexedGeometries(parts);
}

/**
 * Octagonal Endfield industrial ramp guide bollard mapped into `'highvolt_carbon'`, `'slate_armor'`,
 * `'vermilion_hazard_trim'`, self-illuminated `'aether_conduit'` beacon slit, and `'brass_instrument_trim'` cap.
 */
function createRampBollardGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const baseFlange = createUvCylinderGeometry(
    0.114,
    0.128,
    0.082,
    8,
    'highvolt_carbon',
    'brass_instrument_trim',
    false,
    2
  );
  baseFlange.translate(0, 0.041, 0);
  parts.push(baseFlange);

  const armorShaft = createUvCylinderGeometry(
    0.088,
    0.096,
    0.19,
    8,
    'slate_armor',
    'endfield_apron',
    false,
    2
  );
  armorShaft.translate(0, 0.177, 0);
  parts.push(armorShaft);

  const hazardCollar = createUvCylinderGeometry(
    0.092,
    0.092,
    0.078,
    8,
    'vermilion_hazard_trim',
    'amber_casing',
    false,
    2
  );
  hazardCollar.translate(0, 0.311, 0);
  parts.push(hazardCollar);

  const beaconBand = createUvCylinderGeometry(
    0.088,
    0.088,
    0.082,
    8,
    'aether_conduit',
    'brass_instrument_trim',
    false,
    2
  );
  beaconBand.translate(0, 0.391, 0);
  parts.push(beaconBand);

  const topCap = createUvCylinderGeometry(
    0.072,
    0.094,
    0.052,
    8,
    'brass_instrument_trim',
    'brass_instrument_trim',
    false,
    2
  );
  topCap.translate(0, 0.458, 0);
  parts.push(topCap);

  return mergeNonIndexedGeometries(parts);
}

/**
 * Broad-base angular basalt escarpment wedge for Ore Crater rims:
 * Sunk to y = -0.10 with zero undercut; steep jagged scarp faces inward (-Z)
 * toward the crater pit while a wide rocky apron flares outward (+Z) into the ground.
 */
function createCraterEscarpmentGeometry(): THREE.BufferGeometry {
  const buildPrismWedge = (
    halfW: number,
    crestH: number,
    inBaseZ: number,
    crestZ: number,
    outBaseZ: number,
    shiftX: number,
    yaw: number
  ): THREE.BufferGeometry => {
    // Cross-section in YZ extruded along X, with tapered outer ends so footprint flares wide
    const shape = new THREE.Shape();
    shape.moveTo(inBaseZ, -0.1);
    shape.lineTo(crestZ - 0.04, crestH * 0.78);
    shape.lineTo(crestZ + 0.03, crestH);
    shape.lineTo(crestZ + 0.18, crestH * 0.54);
    shape.lineTo(outBaseZ, -0.1);
    shape.closePath();

    const ext = new THREE.ExtrudeGeometry(shape, {
      depth: halfW * 2,
      bevelEnabled: true,
      bevelThickness: 0.06,
      bevelSize: 0.045,
      bevelSegments: 1,
    });
    // Map shape X -> local Z, shape Y -> local Y, extrude Z -> local X
    ext.rotateY(-Math.PI * 0.5);
    ext.translate(halfW + shiftX, 0, 0);
    ext.rotateY(yaw);

    // Flare bottom vertices outward so base is always wider than top (zero undercut!)
    const pos = ext.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      if (py < 0.02) {
        pos.setX(i, pos.getX(i) * 1.18);
        pos.setZ(i, pos.getZ(i) * 1.16);
        pos.setY(i, -0.1);
      }
    }
    const nonIdx = ext.index ? ext.toNonIndexed() : ext;
    if (nonIdx !== ext) ext.dispose();
    nonIdx.computeVertexNormals();
    return nonIdx;
  };

  const parts: THREE.BufferGeometry[] = [
    buildPrismWedge(0.36, 0.34, -0.22, -0.05, 0.48, -0.04, 0.04),
    buildPrismWedge(0.26, 0.25, -0.18, -0.02, 0.42, -0.34, 0.22),
    buildPrismWedge(0.24, 0.21, -0.16, 0.0, 0.38, 0.32, -0.2),
  ];

  const merged = mergeNonIndexedGeometries(parts);
  applyPlanarBoxUvs(merged, 0.38);
  return merged;
}

function createMagnetiteMatrixGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number, number]> = [
    [-0.14, 0.04, -0.1, 0.25, 1.35, 0.22],
    [0.16, 0.03, 0.12, 0.22, 1.18, 0.19],
    [0.02, 0.05, -0.02, 0.28, 1.25, 0.24],
    [-0.18, 0.02, 0.16, 0.17, 1.15, 0.16],
  ];
  for (const [ox, oy, oz, r, sx, h] of specs) {
    // Broad-base 6-sided truncated rock mound sunk to -0.06 (never floats!)
    const rock = new THREE.CylinderGeometry(r * 0.58, r, h, 6);
    rock.scale(sx, 1, 1.06);
    rock.rotateY(ox * 3.1);
    rock.translate(ox, oy, oz);
    parts.push(rock);
  }
  const merged = mergeNonIndexedGeometries(parts);
  applyPlanarBoxUvs(merged, 0.5);
  return merged;
}

function createFerriumClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number, number, number]> = [
    [0, 0.26, 0, 0.56, 0.15, 0.14, -0.12],
    [-0.18, 0.19, 0.11, 0.43, 0.125, -0.34, 0.26],
    [0.19, 0.21, -0.09, 0.46, 0.13, 0.3, -0.32],
    [0.05, 0.15, 0.19, 0.34, 0.11, 0.4, 0.16],
    [-0.08, 0.16, -0.17, 0.36, 0.115, -0.26, -0.24],
  ];

  for (const [ox, oy, oz, height, rad, rx, rz] of specs) {
    const bodyH = height * 0.72;
    const tipH = height * 0.28;

    const prism = new THREE.CylinderGeometry(rad * 0.72, rad, bodyH, 6);
    prism.translate(0, bodyH * 0.5, 0);

    const tip = new THREE.ConeGeometry(rad * 0.72, tipH, 6);
    tip.translate(0, bodyH + tipH * 0.5, 0);

    const blade = mergeNonIndexedGeometries([prism, tip]);
    blade.scale(1.15, 1, 0.78);
    blade.rotateX(rx);
    blade.rotateZ(rz);
    blade.translate(ox, oy - height * 0.34, oz);
    parts.push(blade);
  }
  return mergeNonIndexedGeometries(parts);
}

function createQuartzClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number, number, number]> = [
    [0, 0.0, 0, 0.86, 0.112, 0.08, -0.06],
    [-0.17, 0.0, 0.11, 0.64, 0.09, -0.32, 0.28],
    [0.18, 0.0, -0.09, 0.68, 0.095, 0.28, -0.31],
    [-0.05, 0.0, -0.19, 0.5, 0.078, -0.38, -0.14],
    [0.13, 0.0, 0.17, 0.46, 0.074, 0.36, 0.25],
    [-0.22, 0.0, -0.06, 0.38, 0.066, -0.2, 0.44],
  ];

  for (const [ox, oy, oz, height, rad, rx, rz] of specs) {
    const shaftH = height * 0.73;
    const apexH = height * 0.27;

    const shaft = new THREE.CylinderGeometry(rad * 0.86, rad, shaftH, 6);
    shaft.translate(0, shaftH * 0.5, 0);

    const apex = new THREE.ConeGeometry(rad * 0.86, apexH, 6);
    apex.translate(0, shaftH + apexH * 0.5, 0);

    const crystal = mergeNonIndexedGeometries([shaft, apex]);
    crystal.rotateX(rx);
    crystal.rotateZ(rz);
    crystal.translate(ox, oy - 0.05, oz);
    parts.push(crystal);
  }
  return mergeNonIndexedGeometries(parts);
}

function createVitaPadGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const p1 = new THREE.DodecahedronGeometry(0.42, 1);
  p1.scale(1.12, 0.24, 1.05);
  p1.translate(-0.04, 0.03, 0.03);
  parts.push(p1);

  const p2 = new THREE.DodecahedronGeometry(0.3, 1);
  p2.scale(1.08, 0.25, 0.98);
  p2.translate(0.22, 0.025, -0.15);
  parts.push(p2);

  const p3 = new THREE.DodecahedronGeometry(0.25, 1);
  p3.scale(0.96, 0.23, 1.1);
  p3.translate(-0.23, 0.022, -0.16);
  parts.push(p3);

  return mergeNonIndexedGeometries(parts);
}

/**
 * Tall arched alien fern/calyx rosette (height ~0.34..0.44m) cradling Vita-Bulbs.
 */
function createVitaFrondRosetteGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const frondCount = 7;

  for (let i = 0; i < frondCount; i++) {
    const yaw = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.21;
    const lenScale = i % 2 === 0 ? 1.12 : 0.86;
    const archScale = i % 3 === 0 ? 1.15 : 0.95;

    const seg1 = new THREE.BoxGeometry(0.125, 0.024, 0.22 * lenScale);
    seg1.rotateX(-0.78);
    seg1.translate(0, 0.11 * archScale, 0.14 * lenScale);

    const seg2 = new THREE.BoxGeometry(0.105, 0.02, 0.23 * lenScale);
    seg2.rotateX(-0.24);
    seg2.translate(0, 0.25 * archScale, 0.31 * lenScale);

    const seg3 = new THREE.ConeGeometry(0.06, 0.22 * lenScale, 4);
    seg3.scale(1.05, 0.28, 1.0);
    seg3.rotateX(Math.PI * 0.5 + 0.28);
    seg3.translate(0, 0.26 * archScale, 0.49 * lenScale);

    const frond = mergeNonIndexedGeometries([seg1, seg2, seg3]);
    frond.rotateY(yaw);
    parts.push(frond);
  }

  return mergeNonIndexedGeometries(parts);
}

function createVitaCalyxCollarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const c1 = new THREE.CylinderGeometry(0.18, 0.11, 0.13, 7);
  c1.translate(-0.05, 0.075, 0.03);
  parts.push(c1);

  const c2 = new THREE.CylinderGeometry(0.13, 0.08, 0.1, 6);
  c2.translate(0.18, 0.06, -0.12);
  parts.push(c2);

  return mergeNonIndexedGeometries(parts);
}

function createVitaBulbGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const b1 = new THREE.IcosahedronGeometry(0.16, 1);
  b1.scale(0.9, 1.38, 0.9);
  b1.translate(-0.05, 0.22, 0.03);
  parts.push(b1);

  const b2 = new THREE.IcosahedronGeometry(0.115, 1);
  b2.scale(0.94, 1.28, 0.94);
  b2.translate(0.18, 0.16, -0.12);
  parts.push(b2);

  const b3 = new THREE.IcosahedronGeometry(0.094, 1);
  b3.scale(0.94, 1.22, 0.94);
  b3.translate(-0.2, 0.13, -0.14);
  parts.push(b3);

  return mergeNonIndexedGeometries(parts);
}

/**
 * Multi-blade frontier grass / desert sedge tuft anchored at y = 0 for wind-sway animation.
 */
function createFrontierGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const blades: Array<[number, number, number, number, number]> = [
    [0, 0, 0.36, 0.12, 0.08],
    [-0.08, 0.05, 0.31, -0.26, 0.22],
    [0.09, -0.04, 0.33, 0.24, -0.25],
    [-0.05, -0.08, 0.27, -0.22, -0.28],
    [0.06, 0.08, 0.29, 0.28, 0.24],
    [-0.13, -0.01, 0.23, -0.38, 0.06],
    [0.12, 0.03, 0.24, 0.36, -0.08],
  ];

  for (const [ox, oz, h, rx, rz] of blades) {
    const blade = new THREE.ConeGeometry(0.042, h, 4);
    blade.scale(1.0, 1.0, 0.32);
    blade.translate(0, h * 0.5, 0);
    blade.rotateX(rx);
    blade.rotateZ(rz);
    blade.translate(ox, -0.02, oz);
    parts.push(blade);
  }
  return mergeNonIndexedGeometries(parts);
}

function createAmbientCrystalSproutGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number]> = [
    [0, 0, 0.34, 0.06, -0.08],
    [-0.08, 0.05, 0.24, -0.28, 0.24],
    [0.08, -0.04, 0.26, 0.25, -0.26],
  ];
  for (const [ox, oz, h, rx, rz] of specs) {
    const shaft = new THREE.CylinderGeometry(0.034, 0.048, h * 0.7, 6);
    shaft.translate(0, h * 0.35, 0);
    const tip = new THREE.ConeGeometry(0.034, h * 0.3, 6);
    tip.translate(0, h * 0.85, 0);
    const s = mergeNonIndexedGeometries([shaft, tip]);
    s.rotateX(rx);
    s.rotateZ(rz);
    s.translate(ox, -0.03, oz);
    parts.push(s);
  }
  return mergeNonIndexedGeometries(parts);
}

function createPowerNodeCollarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const ring = new THREE.RingGeometry(0.86, 0.97, 36);
  ring.rotateX(-Math.PI * 0.5);
  parts.push(ring);

  const innerHairline = new THREE.RingGeometry(0.72, 0.755, 36);
  innerHairline.rotateX(-Math.PI * 0.5);
  parts.push(innerHairline);

  for (let d = 0; d < 4; d++) {
    const tick = new THREE.PlaneGeometry(0.09, 0.22);
    tick.rotateX(-Math.PI * 0.5);
    tick.translate(0, 0.001, -0.92);
    tick.rotateY((d * Math.PI) / 2);
    parts.push(tick);
  }

  return mergeNonIndexedGeometries(parts);
}

function createDirectionalArrowGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Drawn in 2D XY pointing +Y, then rotated -90° around X so tip points North (-Z)
  shape.moveTo(0, 0.45);
  shape.lineTo(0.37, 0.03);
  shape.lineTo(0.15, 0.07);
  shape.lineTo(0.15, -0.35);
  shape.lineTo(0, -0.26);
  shape.lineTo(-0.15, -0.35);
  shape.lineTo(-0.15, 0.07);
  shape.lineTo(-0.37, 0.03);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.028,
    bevelSize: 0.024,
    bevelSegments: 2,
  });
  extrude.rotateX(-Math.PI * 0.5);
  const nonIdx = extrude.index ? extrude.toNonIndexed() : extrude;
  if (nonIdx !== extrude) extrude.dispose();
  nonIdx.computeVertexNormals();
  return nonIdx;
}

export class WorldRenderer {
  group: THREE.Group;

  private readonly staticGroup: THREE.Group;
  private readonly dynamicGroup: THREE.Group;

  private cornerHeights: Float32Array | null;
  private lastPowerChecksum: number;
  private lastPowerNodesChecksum: number;
  private lastOccupancyChecksum: number;
  private clearableResourceGroups: ClearableInstancedGroup[];
  private readonly zeroScaleMatrix: THREE.Matrix4;

  private quartzSpireMat: THREE.MeshStandardMaterial | null;
  private vitaBulbMat: THREE.MeshStandardMaterial | null;
  private vitaSporeMat: THREE.MeshBasicMaterial | null;
  private vitaSporeMesh: THREE.InstancedMesh | null;
  private sporeSeeds: SporeMoteSeed[];

  private floraMesh: THREE.InstancedMesh | null;
  private floraSeeds: SwayFloraSeed[];

  private atmoMoteMesh: THREE.InstancedMesh | null;
  private atmoMoteMat: THREE.MeshBasicMaterial | null;
  private atmoMoteSeeds: AtmosphericMoteSeed[];

  // Clean Power Coverage Overlay + Emitter Ground Rings (shown ONLY when power overlay or relay_pylon tool is active)
  private readonly powerInteriorMesh: THREE.InstancedMesh;
  private readonly powerInteriorMat: THREE.MeshBasicMaterial;

  private readonly powerBorderMesh: THREE.InstancedMesh;
  private readonly powerBorderMat: THREE.MeshBasicMaterial;

  private readonly powerNodeCollarMesh: THREE.InstancedMesh;
  private readonly powerNodeCollarMat: THREE.MeshBasicMaterial;

  private readonly powerNodeAuraLines: THREE.LineSegments;
  private readonly powerNodeAuraPositions: Float32Array;
  private readonly powerNodeAuraMat: THREE.LineBasicMaterial;

  // Local Distance-Fading Tactical Cursor Build Grid (edge-deduplicated & footprint-centered)
  private readonly cursorGridLines: THREE.LineSegments;
  private readonly cursorGridPositions: Float32Array;
  private readonly cursorGridColors: Float32Array;
  private readonly cursorGridMat: THREE.LineBasicMaterial;

  // Build / Footprint / Constant-Thickness Frame / Arrow / Marquee Previews
  private readonly previewBoxMesh: THREE.InstancedMesh;
  private readonly previewBoxMat: THREE.MeshBasicMaterial;

  private readonly previewFrameBarMesh: THREE.InstancedMesh;
  private readonly previewFrameMat: THREE.MeshStandardMaterial;

  private readonly previewArrowMesh: THREE.InstancedMesh;
  private readonly previewArrowMat: THREE.MeshStandardMaterial;

  private readonly singleHoverWire: THREE.LineSegments;
  private readonly singleHoverWireMat: THREE.LineBasicMaterial;

  private readonly marqueeMesh: THREE.Mesh;
  private readonly marqueeMat: THREE.MeshBasicMaterial;
  private readonly marqueeWire: THREE.LineSegments;
  private readonly marqueeWireMat: THREE.LineBasicMaterial;

  // Crisp 3D Relay Pylon Ground Coverage Ring & Overhead Catenary Beams
  private readonly pylonRingMesh: THREE.InstancedMesh;
  private readonly pylonRingMat: THREE.MeshBasicMaterial;

  private readonly pylonLinkMesh: THREE.InstancedMesh;
  private readonly pylonLinkMat: THREE.MeshBasicMaterial;

  // Live 3D Curved, Banked & Sloped Belt Spline Preview Pool
  private readonly beltTreadTex: THREE.Texture;
  private readonly beltPreviewGroup: THREE.Group;
  private readonly beltPreviewSlots: BeltPreviewSlot[];
  private activeBeltPreviewCount: number;
  private readonly beltPreviewGeoCache: Map<
    string,
    { treadGeo: THREE.BufferGeometry; frameGeo: THREE.BufferGeometry }
  >;
  private readonly virtualBeltMap: Map<number, VirtualBeltEntry>;
  private readonly scratchBeltPose: BeltSplineWorldPose;
  private readonly beltPreviewValidTreadMat: THREE.MeshStandardMaterial;
  private readonly beltPreviewInvalidTreadMat: THREE.MeshStandardMaterial;
  private readonly beltPreviewValidFrameMat: THREE.MeshStandardMaterial;
  private readonly beltPreviewInvalidFrameMat: THREE.MeshStandardMaterial;

  // Live Hover 2.5D Factorio Isometric Machine Sprite Preview + True 3D Lattice/Logistics Previews
  private readonly hoverSpriteRoot: THREE.Group;
  private readonly hoverSpritePivot: THREE.Group;
  private readonly hoverSpriteMesh: THREE.Mesh;
  private readonly hoverSpriteMat: THREE.MeshBasicMaterial;
  private readonly hoverSpriteGeoCache: Map<string, THREE.BufferGeometry>;
  private readonly hoverPylonRoot: THREE.Group;
  private readonly hoverPylonGeo: THREE.BufferGeometry;
  private readonly hoverPylonFillMat: THREE.MeshBasicMaterial;
  private readonly hoverPylonWireMat: THREE.MeshBasicMaterial;
  private readonly hoverLogisticsRoot: THREE.Group;
  private readonly hoverLogisticsFillMesh: THREE.Mesh;
  private readonly hoverLogisticsWireMesh: THREE.Mesh;
  private readonly hoverLogisticsFillMat: THREE.MeshBasicMaterial;
  private readonly hoverLogisticsWireMat: THREE.MeshBasicMaterial;
  private readonly hoverLogisticsGeoCache: Map<
    'splitter' | 'merger' | 'stash_port' | 'belt_bridge',
    THREE.BufferGeometry
  >;

  // Reusable scratch math objects (zero per-frame GC churn)
  private readonly dummyObj: THREE.Object3D;
  private readonly scratchVecA: THREE.Vector3;
  private readonly scratchVecB: THREE.Vector3;
  private readonly scratchDir: THREE.Vector3;
  private readonly scratchColor: THREE.Color;
  private readonly colorValidFill: THREE.Color;
  private readonly colorValidRim: THREE.Color;
  private readonly colorInvalidFill: THREE.Color;
  private readonly colorInvalidRim: THREE.Color;
  private readonly colorDemolishRim: THREE.Color;
  private readonly colorCyanArrow: THREE.Color;
  private readonly colorEmeraldArrow: THREE.Color;
  private readonly colorAmberArrow: THREE.Color;
  private readonly colorWarnArrow: THREE.Color;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'WorldRendererRoot';

    this.staticGroup = new THREE.Group();
    this.staticGroup.name = 'StaticSectorTerrain';
    this.group.add(this.staticGroup);

    this.dynamicGroup = new THREE.Group();
    this.dynamicGroup.name = 'DynamicTerrainOverlays';
    this.group.add(this.dynamicGroup);

    this.cornerHeights = null;
    this.lastPowerChecksum = -1;
    this.lastPowerNodesChecksum = -1;
    this.lastOccupancyChecksum = -1;
    this.clearableResourceGroups = [];
    this.zeroScaleMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

    this.quartzSpireMat = null;
    this.vitaBulbMat = null;
    this.vitaSporeMat = null;
    this.vitaSporeMesh = null;
    this.sporeSeeds = [];

    this.floraMesh = null;
    this.floraSeeds = [];

    this.atmoMoteMesh = null;
    this.atmoMoteMat = null;
    this.atmoMoteSeeds = [];

    this.dummyObj = new THREE.Object3D();
    this.scratchVecA = new THREE.Vector3();
    this.scratchVecB = new THREE.Vector3();
    this.scratchDir = new THREE.Vector3();
    this.scratchColor = new THREE.Color();
    this.colorValidFill = new THREE.Color(0x38bdf8);
    this.colorValidRim = new THREE.Color(0x38bdf8);
    this.colorInvalidFill = new THREE.Color(0xf43f5e);
    this.colorInvalidRim = new THREE.Color(0xf59e0b);
    this.colorDemolishRim = new THREE.Color(0xfb7185);
    this.colorCyanArrow = new THREE.Color(0x38bdf8);
    this.colorEmeraldArrow = new THREE.Color(0x34d399);
    this.colorAmberArrow = new THREE.Color(0xfbbf24);
    this.colorWarnArrow = new THREE.Color(0xfb7185);

    const white = new THREE.Color(0xffffff);

    // 1A. Clean Low-Opacity Power Interior Wash (flush 1x1 tiles, ~0.06 opacity)
    const powerPadGeo = new THREE.PlaneGeometry(1.0, 1.0);
    powerPadGeo.rotateX(-Math.PI * 0.5);
    this.powerInteriorMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.058,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.powerInteriorMesh = new THREE.InstancedMesh(
      powerPadGeo,
      this.powerInteriorMat,
      TOTAL_TILES
    );
    this.powerInteriorMesh.count = 0;
    this.powerInteriorMesh.frustumCulled = false;
    this.powerInteriorMesh.renderOrder = 2;
    this.powerInteriorMesh.visible = false;
    this.dynamicGroup.add(this.powerInteriorMesh);

    // 1B. Crisp Glowing Cyan Power Perimeter Border Bars (unit 1.0m length along X, 0.08m wide)
    const borderBarGeo = new THREE.BoxGeometry(1.0, 0.032, 0.08);
    this.powerBorderMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    this.powerBorderMesh = new THREE.InstancedMesh(
      borderBarGeo,
      this.powerBorderMat,
      MAX_POWER_BORDER_BARS
    );
    this.powerBorderMesh.count = 0;
    this.powerBorderMesh.frustumCulled = false;
    this.powerBorderMesh.renderOrder = 3;
    this.powerBorderMesh.visible = false;
    this.dynamicGroup.add(this.powerBorderMesh);

    // 1C. Emitter Ground Ring Decals (>= baseY + 0.042 + polygonOffset, hidden unless power overlay active)
    const nodeCollarGeo = createPowerNodeCollarGeometry();
    this.powerNodeCollarMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.powerNodeCollarMesh = new THREE.InstancedMesh(
      nodeCollarGeo,
      this.powerNodeCollarMat,
      MAX_POWER_NODES
    );
    this.powerNodeCollarMesh.setColorAt(0, white);
    this.powerNodeCollarMesh.count = 0;
    this.powerNodeCollarMesh.frustumCulled = false;
    this.powerNodeCollarMesh.renderOrder = 2;
    this.powerNodeCollarMesh.visible = false;
    this.dynamicGroup.add(this.powerNodeCollarMesh);

    const maxAuraVerts = MAX_POWER_NODES * NODE_AURA_DASHES * 2;
    this.powerNodeAuraPositions = new Float32Array(maxAuraVerts * 3);
    const auraGeo = new THREE.BufferGeometry();
    auraGeo.setAttribute('position', new THREE.BufferAttribute(this.powerNodeAuraPositions, 3));
    auraGeo.setDrawRange(0, 0);
    this.powerNodeAuraMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    this.powerNodeAuraLines = new THREE.LineSegments(auraGeo, this.powerNodeAuraMat);
    this.powerNodeAuraLines.frustumCulled = false;
    this.powerNodeAuraLines.renderOrder = 2;
    this.powerNodeAuraLines.visible = false;
    this.dynamicGroup.add(this.powerNodeAuraLines);

    // 2. Local Footprint-Centered Distance-Fading Tactical Cursor Build Grid
    this.cursorGridPositions = new Float32Array(CURSOR_GRID_MAX_VERTS * 3);
    this.cursorGridColors = new Float32Array(CURSOR_GRID_MAX_VERTS * 3);
    const cursorGridGeo = new THREE.BufferGeometry();
    cursorGridGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.cursorGridPositions, 3)
    );
    cursorGridGeo.setAttribute('color', new THREE.BufferAttribute(this.cursorGridColors, 3));
    cursorGridGeo.setDrawRange(0, 0);
    this.cursorGridMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.cursorGridLines = new THREE.LineSegments(cursorGridGeo, this.cursorGridMat);
    this.cursorGridLines.frustumCulled = false;
    this.cursorGridLines.visible = false;
    this.cursorGridLines.renderOrder = 2;
    this.dynamicGroup.add(this.cursorGridLines);

    // 3. Footprint Preview Translucent Volume Boxes
    const unitBoxGeo = new THREE.BoxGeometry(0.96, 1, 0.96);
    unitBoxGeo.translate(0, 0.5, 0);
    this.previewBoxMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.038,
      depthWrite: false,
    });
    this.previewBoxMesh = new THREE.InstancedMesh(
      unitBoxGeo,
      this.previewBoxMat,
      MAX_PREVIEW_INSTANCES
    );
    this.previewBoxMesh.setColorAt(0, white);
    this.previewBoxMesh.count = 0;
    this.previewBoxMesh.frustumCulled = false;
    this.previewBoxMesh.renderOrder = 3;
    this.dynamicGroup.add(this.previewBoxMesh);

    // 4. Constant-Thickness Lit 3D Ground Rim Frame Bars (1.0m unit length along X, 0.058m constant bar width)
    const frameBarGeo = new THREE.BoxGeometry(1.0, 0.052, 0.058);
    frameBarGeo.translate(0, 0.026, 0);
    this.previewFrameMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.44,
      roughness: 0.3,
      metalness: 0.35,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    this.previewFrameBarMesh = new THREE.InstancedMesh(
      frameBarGeo,
      this.previewFrameMat,
      MAX_PREVIEW_FRAME_BARS
    );
    this.previewFrameBarMesh.setColorAt(0, white);
    this.previewFrameBarMesh.count = 0;
    this.previewFrameBarMesh.frustumCulled = false;
    this.previewFrameBarMesh.renderOrder = 4;
    this.dynamicGroup.add(this.previewFrameBarMesh);

    // 5. Prominent Lit/Shaded 3D Directional Arrows / Belt Chevrons
    const arrowGeo = createDirectionalArrowGeometry();
    this.previewArrowMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.56,
      roughness: 0.24,
      metalness: 0.38,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
    });
    this.previewArrowMesh = new THREE.InstancedMesh(
      arrowGeo,
      this.previewArrowMat,
      MAX_PREVIEW_INSTANCES
    );
    this.previewArrowMesh.setColorAt(0, white);
    this.previewArrowMesh.count = 0;
    this.previewArrowMesh.frustumCulled = false;
    this.previewArrowMesh.renderOrder = 6;
    this.dynamicGroup.add(this.previewArrowMesh);

    // 6. Single Hovered Building 3D Wireframe Cage
    const wireUnitBox = new THREE.BoxGeometry(0.97, 1, 0.97);
    wireUnitBox.translate(0, 0.5, 0);
    const wireEdges = new THREE.EdgesGeometry(wireUnitBox);
    wireUnitBox.dispose();
    this.singleHoverWireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.singleHoverWire = new THREE.LineSegments(wireEdges, this.singleHoverWireMat);
    this.singleHoverWire.visible = false;
    this.singleHoverWire.renderOrder = 6;
    this.dynamicGroup.add(this.singleHoverWire);

    // 7. Box-Select 3D Marquee
    const marqueeBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    marqueeBoxGeo.translate(0, 0.5, 0);
    this.marqueeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    this.marqueeMesh = new THREE.Mesh(marqueeBoxGeo, this.marqueeMat);
    this.marqueeMesh.visible = false;
    this.marqueeMesh.renderOrder = 4;
    this.dynamicGroup.add(this.marqueeMesh);

    const marqueeEdges = new THREE.EdgesGeometry(marqueeBoxGeo);
    this.marqueeWireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.marqueeWire = new THREE.LineSegments(marqueeEdges, this.marqueeWireMat);
    this.marqueeWire.visible = false;
    this.marqueeWire.renderOrder = 6;
    this.dynamicGroup.add(this.marqueeWire);

    // 8. Crisp 3D Relay Pylon Ground Coverage Ring Segments (breaks cleanly across cliff drops!)
    const ringSegGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 6);
    this.pylonRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.pylonRingMesh = new THREE.InstancedMesh(
      ringSegGeo,
      this.pylonRingMat,
      PYLON_RING_SEGMENTS
    );
    this.pylonRingMesh.count = 0;
    this.pylonRingMesh.frustumCulled = false;
    this.pylonRingMesh.visible = false;
    this.pylonRingMesh.renderOrder = 6;
    this.dynamicGroup.add(this.pylonRingMesh);

    // 9. Crisp 3D Relay Pylon Overhead Catenary Link Preview Beams + Mast Guide
    const linkBeamGeo = new THREE.CylinderGeometry(0.024, 0.024, 1.0, 6);
    this.pylonLinkMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.pylonLinkMesh = new THREE.InstancedMesh(
      linkBeamGeo,
      this.pylonLinkMat,
      MAX_PYLON_LINK_SEGMENTS
    );
    this.pylonLinkMesh.count = 0;
    this.pylonLinkMesh.frustumCulled = false;
    this.pylonLinkMesh.visible = false;
    this.pylonLinkMesh.renderOrder = 6;
    this.dynamicGroup.add(this.pylonLinkMesh);

    // 10. Live 3D Curved, Banked & Sloped Belt Spline Preview Pool
    const tex = getWorldTextures();
    this.beltTreadTex = tex.beltTread;
    this.beltPreviewGroup = new THREE.Group();
    this.beltPreviewGroup.name = 'BeltSplinePreviewGroup';
    this.dynamicGroup.add(this.beltPreviewGroup);

    this.beltPreviewSlots = [];
    this.activeBeltPreviewCount = 0;
    this.beltPreviewGeoCache = new Map();
    this.virtualBeltMap = new Map();
    this.scratchBeltPose = {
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

    this.beltPreviewValidTreadMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      map: tex.beltTread,
      bumpMap: tex.beltTreadBump,
      bumpScale: 0.014,
      emissive: 0x0284c7,
      emissiveIntensity: 0.42,
      roughness: 0.55,
      metalness: 0.2,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.beltPreviewInvalidTreadMat = new THREE.MeshStandardMaterial({
      color: 0xfecdd3,
      map: tex.beltTread,
      bumpMap: tex.beltTreadBump,
      bumpScale: 0.014,
      emissive: 0xe11d48,
      emissiveIntensity: 0.48,
      roughness: 0.55,
      metalness: 0.2,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.beltPreviewValidFrameMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.02,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.5,
      roughness: 0.35,
      metalness: 0.35,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });
    this.beltPreviewInvalidFrameMat = new THREE.MeshStandardMaterial({
      color: 0xfda4af,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.02,
      emissive: 0xf43f5e,
      emissiveIntensity: 0.56,
      roughness: 0.35,
      metalness: 0.35,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });

    // 11. Live Hover 2.5D Factorio Isometric Machine Sprite Preview + True 3D Lattice/Logistics Previews
    this.hoverSpriteGeoCache = new Map();
    this.hoverSpriteMat = new THREE.MeshBasicMaterial({
      color: 0xbff4ff,
      map: tex.factorioSpritesAtlas,
      transparent: false,
      opacity: 1.0,
      alphaTest: 0.44,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
    });
    this.hoverSpriteMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.hoverSpriteMat);
    this.hoverSpriteMesh.renderOrder = 0;
    this.hoverSpritePivot = new THREE.Group();
    this.hoverSpritePivot.add(this.hoverSpriteMesh);
    this.hoverSpriteRoot = new THREE.Group();
    this.hoverSpriteRoot.name = 'FactorioHoverSpritePreview';
    this.hoverSpriteRoot.visible = false;
    this.hoverSpriteRoot.add(this.hoverSpritePivot);
    this.dynamicGroup.add(this.hoverSpriteRoot);

    this.hoverPylonGeo = createRelayPylon3DGeometry();
    this.hoverPylonFillMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.hoverPylonWireMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.34,
      wireframe: true,
      depthWrite: false,
    });
    this.hoverPylonRoot = new THREE.Group();
    this.hoverPylonRoot.name = 'FactorioHoverPylon3DPreview';
    this.hoverPylonRoot.visible = false;
    const hoverPylonFill = new THREE.Mesh(this.hoverPylonGeo, this.hoverPylonFillMat);
    hoverPylonFill.renderOrder = 7;
    const hoverPylonWire = new THREE.Mesh(this.hoverPylonGeo, this.hoverPylonWireMat);
    hoverPylonWire.renderOrder = 8;
    this.hoverPylonRoot.add(hoverPylonFill, hoverPylonWire);
    this.dynamicGroup.add(this.hoverPylonRoot);

    this.hoverLogisticsGeoCache = new Map();
    this.hoverLogisticsFillMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.hoverLogisticsWireMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.38,
      wireframe: true,
      depthWrite: false,
    });
    this.hoverLogisticsFillMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.hoverLogisticsFillMat
    );
    this.hoverLogisticsFillMesh.renderOrder = 7;
    this.hoverLogisticsWireMesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      this.hoverLogisticsWireMat
    );
    this.hoverLogisticsWireMesh.renderOrder = 8;
    this.hoverLogisticsRoot = new THREE.Group();
    this.hoverLogisticsRoot.name = 'FactorioHoverLogistics3DPreview';
    this.hoverLogisticsRoot.visible = false;
    this.hoverLogisticsRoot.add(this.hoverLogisticsFillMesh, this.hoverLogisticsWireMesh);
    this.dynamicGroup.add(this.hoverLogisticsRoot);
  }

  buildStaticTerrain(state: WorldState): void {
    this.clearStaticGroup();
    this.lastPowerChecksum = -1;
    this.lastPowerNodesChecksum = -1;
    this.lastOccupancyChecksum = -1;

    const tex = getWorldTextures();

    // Collect Corruption Nest positions so boulders/crystals/flora never clip through Nests
    const nestPositions: Array<[number, number]> = [];
    for (const enemy of Object.values(state.enemies)) {
      if (enemy.kind === 'nest') {
        nestPositions.push([enemy.x, enemy.z]);
      }
    }
    const isNearNest = (wx: number, wz: number, radius = NEST_CLEARANCE_RADIUS): boolean => {
      const r2 = radius * radius;
      for (let i = 0; i < nestPositions.length; i++) {
        const dx = wx - nestPositions[i][0];
        const dz = wz - nestPositions[i][1];
        if (dx * dx + dz * dz < r2) return true;
      }
      return false;
    };

    // Step 1: Compute exact per-tile 4-corner heights [NW, NE, SE, SW] using majority-voted
    // ramp bounding boxes + subtle interior crater dish relief (-0.06m).
    const gridW = MAP_SIZE + 1;
    const cornerDish = new Float32Array(gridW * gridW);

    for (let gz = 1; gz < MAP_SIZE; gz++) {
      for (let gx = 1; gx < MAP_SIZE; gx++) {
        const e00 = state.elevations[tileIdx(gx - 1, gz - 1)];
        const e10 = state.elevations[tileIdx(gx, gz - 1)];
        const e01 = state.elevations[tileIdx(gx - 1, gz)];
        const e11 = state.elevations[tileIdx(gx, gz)];
        if (e00 !== e10 || e00 !== e01 || e00 !== e11) continue;

        let nearRampOrBuilding = false;
        let oreCount = 0;
        for (let dz = -1; dz <= 0; dz++) {
          for (let dx = -1; dx <= 0; dx++) {
            const tIdx = tileIdx(gx + dx, gz + dz);
            if (state.ramps[tIdx] === 1 || state.buildingGrid[tIdx] > 0) {
              nearRampOrBuilding = true;
            }
            const r = state.resources[tIdx];
            if (r === 'ferrium' || r === 'quartz') {
              oreCount++;
            }
          }
        }
        if (!nearRampOrBuilding && oreCount >= 3 && !isNearNest(gx, gz, 2.0)) {
          cornerDish[gz * gridW + gx] = oreCount === 4 ? -0.065 : -0.032;
        }
      }
    }

    const corners = new Float32Array(TOTAL_TILES * 4);
    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        const baseY = state.elevations[idx] * ELEVATION_HEIGHT;
        const cBase = idx * 4;

        if (state.ramps[idx] !== 1) {
          corners[cBase] = baseY + cornerDish[z * gridW + x]; // NW
          corners[cBase + 1] = baseY + cornerDish[z * gridW + (x + 1)]; // NE
          corners[cBase + 2] = baseY + cornerDish[(z + 1) * gridW + (x + 1)]; // SE
          corners[cBase + 3] = baseY + cornerDish[(z + 1) * gridW + x]; // SW
          continue;
        }

        const spanInfo = resolveRampSpan(state, x, z);
        if (spanInfo.axis === 'ns') {
          const span = spanInfo.zEnd - spanInfo.zStart + 1;
          const yN =
            THREE.MathUtils.lerp(spanInfo.elevA, spanInfo.elevB, (z - spanInfo.zStart) / span) *
            ELEVATION_HEIGHT;
          const yS =
            THREE.MathUtils.lerp(
              spanInfo.elevA,
              spanInfo.elevB,
              (z + 1 - spanInfo.zStart) / span
            ) * ELEVATION_HEIGHT;
          corners[cBase] = yN;
          corners[cBase + 1] = yN;
          corners[cBase + 2] = yS;
          corners[cBase + 3] = yS;
        } else if (spanInfo.axis === 'ew') {
          const span = spanInfo.xEnd - spanInfo.xStart + 1;
          const yW =
            THREE.MathUtils.lerp(spanInfo.elevA, spanInfo.elevB, (x - spanInfo.xStart) / span) *
            ELEVATION_HEIGHT;
          const yE =
            THREE.MathUtils.lerp(
              spanInfo.elevA,
              spanInfo.elevB,
              (x + 1 - spanInfo.xStart) / span
            ) * ELEVATION_HEIGHT;
          corners[cBase] = yW;
          corners[cBase + 1] = yE;
          corners[cBase + 2] = yE;
          corners[cBase + 3] = yW;
        } else {
          corners[cBase] = baseY;
          corners[cBase + 1] = baseY;
          corners[cBase + 2] = baseY;
          corners[cBase + 3] = baseY;
        }
      }
    }
    this.cornerHeights = corners;

    // Pre-extract resource tiles & contiguous patches so vertex biome composition knows exact craters & groves
    const ferriumTiles: Array<[number, number]> = [];
    const quartzTiles: Array<[number, number]> = [];
    const vitaTiles: Array<[number, number]> = [];
    const tileCliffFlags = new Uint8Array(TOTAL_TILES); // 1 = cliffToe, 2 = cliffRim, 4 = outerMesaRim

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        const res = state.resources[idx];
        if (res === 'ferrium') ferriumTiles.push([x, z]);
        else if (res === 'quartz') quartzTiles.push([x, z]);
        else if (res === 'vita_patch') vitaTiles.push([x, z]);

        if (state.ramps[idx] === 0) {
          const elev = state.elevations[idx];
          let flags = 0;
          for (let d = 0; d < 4; d++) {
            const nx = x + DIR_DX[d];
            const nz = z + DIR_DZ[d];
            if (!inBounds(nx, nz)) {
              if (elev > 0) flags |= 4;
              continue;
            }
            const nIdx = tileIdx(nx, nz);
            if (state.ramps[nIdx] === 0) {
              const nElev = state.elevations[nIdx];
              if (nElev > elev) flags |= 1;
              else if (nElev < elev) flags |= 2;
            }
          }
          tileCliffFlags[idx] = flags;
        }
      }
    }

    // Resolve Landmark centers & Ramp mouth anchors dynamically from WorldState
    let hasAnchorCore = false;
    let anchorCx = STARTER_SPAWN_X;
    let anchorCz = STARTER_SPAWN_Z;
    let outpostCx = OUTPOST_TILE_X + 1.5;
    let outpostCz = OUTPOST_TILE_Z + 1.5;
    let spireCx = SPIRE_TILE_X + 2.0;
    let spireCz = SPIRE_TILE_Z + 2.0;
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') {
        hasAnchorCore = true;
        anchorCx = b.x + b.w * 0.5;
        anchorCz = b.z + b.h * 0.5;
      } else if (b.type === 'outpost_alpha') {
        outpostCx = b.x + b.w * 0.5;
        outpostCz = b.z + b.h * 0.5;
      } else if (b.type === 'orbital_spire') {
        spireCx = b.x + b.w * 0.5;
        spireCz = b.z + b.h * 0.5;
      }
    }

    interface RampMouthAnchor {
      wx: number;
      wz: number;
      elev: number;
    }
    const rampMouths: RampMouthAnchor[] = [];
    const visitedRampSpan = new Uint8Array(TOTAL_TILES);
    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        if (state.ramps[idx] !== 1 || visitedRampSpan[idx]) continue;
        const span = resolveRampSpan(state, x, z);
        for (let rz = span.zStart; rz <= span.zEnd; rz++) {
          for (let rx = span.xStart; rx <= span.xEnd; rx++) {
            visitedRampSpan[tileIdx(rx, rz)] = 1;
          }
        }
        if (span.axis === 'ns') {
          const midX = (span.xStart + span.xEnd + 1) * 0.5;
          rampMouths.push({ wx: midX, wz: span.zStart - 0.5, elev: span.elevA });
          rampMouths.push({ wx: midX, wz: span.zEnd + 1.5, elev: span.elevB });
        } else if (span.axis === 'ew') {
          const midZ = (span.zStart + span.zEnd + 1) * 0.5;
          rampMouths.push({ wx: span.xStart - 0.5, wz: midZ, elev: span.elevA });
          rampMouths.push({ wx: span.xEnd + 1.5, wz: midZ, elev: span.elevB });
        }
      }
    }

    // Build ONLY 2 narrow (halfWidth = 1.85m) arterial stone trails leading North from
    // Anchor Core North gate toward Ramp A and Ramp B ONLY if an `anchor_core` exists in `state.buildings`,
    // keeping Lowlands pure natural Factorio industrial earth before Hub deployment!
    interface BezierCorridor {
      ax: number;
      az: number;
      cx: number;
      cz: number;
      bx: number;
      bz: number;
      halfWidth: number;
    }
    const basinCorridors: BezierCorridor[] = [];
    if (hasAnchorCore) {
      const northGateZ = anchorCz - 4.0;
      const northBasinRamps = rampMouths
        .filter((m) => m.elev === 0 && m.wz < northGateZ)
        .sort((a, b) => a.wx - b.wx);

      const rampATargetX = northBasinRamps.length >= 1 ? northBasinRamps[0].wx - 0.5 : 45.5;
      const rampATargetZ = northBasinRamps.length >= 1 ? northBasinRamps[0].wz - 1.0 : 77.5;
      const rampBTargetX = northBasinRamps.length >= 2 ? northBasinRamps[1].wx - 0.5 : 85.5;
      const rampBTargetZ = northBasinRamps.length >= 2 ? northBasinRamps[1].wz - 1.0 : 76.5;

      // Trail 1: North gate -> Ramp A (curves gently NE around the (37, 56) Vita grove)
      const startAX = anchorCx - 0.9;
      basinCorridors.push({
        ax: startAX,
        az: northGateZ,
        cx: (startAX + rampATargetX) * 0.5 + 2.0,
        cz: (northGateZ + rampATargetZ) * 0.5 - 1.4,
        bx: rampATargetX,
        bz: rampATargetZ,
        halfWidth: 1.85,
      });

      // Trail 2: North gate -> Ramp B
      const startBX = anchorCx + 0.9;
      basinCorridors.push({
        ax: startBX,
        az: northGateZ,
        cx: (startBX + rampBTargetX) * 0.5 + 1.4,
        cz: (northGateZ + rampBTargetZ) * 0.5,
        bx: rampBTargetX,
        bz: rampBTargetZ,
        halfWidth: 1.85,
      });
    }

    const distToQuadraticBezier = (
      px: number,
      pz: number,
      c: BezierCorridor
    ): number => {
      let minD2 = Infinity;
      let prevX = c.ax;
      let prevZ = c.az;
      const steps = 8;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const omt = 1 - t;
        const curX = omt * omt * c.ax + 2 * omt * t * c.cx + t * t * c.bx;
        const curZ = omt * omt * c.az + 2 * omt * t * c.cz + t * t * c.bz;
        const vx = curX - prevX;
        const vz = curZ - prevZ;
        const wx = px - prevX;
        const wz = pz - prevZ;
        const segLen2 = vx * vx + vz * vz;
        const h = segLen2 > 1e-6 ? THREE.MathUtils.clamp((wx * vx + wz * vz) / segLen2, 0, 1) : 0;
        const dx = wx - vx * h;
        const dz = wz - vz * h;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD2) minD2 = d2;
        prevX = curX;
        prevZ = curZ;
      }
      return Math.sqrt(minD2);
    };

    // Step 2: Build TWO dedicated static terrain meshes:
    //   2A) terrainTopMesh (dual-scale stochastic calm negative-space + intentional geological features)
    //   2B) cliffStrataMesh (biome-tinted stratified cliff walls & diorama skirt with cliffToeAO)
    const topPositions: number[] = [];
    const topNormals: number[] = [];
    const topColors: number[] = [];
    const topUvs: number[] = [];
    const topBiomeWeights: number[] = []; // vec4(canyonW, ridgeW, padW, rampW)
    const topDetailWeights: number[] = []; // vec4(geoFeatureW, bioW, ferriumW, corruptW)
    const topSubBiomeData: number[] = []; // vec2(quartzW, arterySeedW)

    const wallPositions: number[] = [];
    const wallNormals: number[] = [];
    const wallColors: number[] = [];
    const wallUvs: number[] = [];

    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const edge1 = new THREE.Vector3();
    const edge2 = new THREE.Vector3();
    const faceNorm = new THREE.Vector3();

    interface TopVertexData {
      r: number;
      g: number;
      b: number;
      canyonW: number;
      ridgeW: number;
      padW: number;
      rampW: number;
      geoFeatureW: number;
      bioW: number;
      ferriumW: number;
      corruptW: number;
      quartzW: number;
      arterySeedW: number;
    }

    const makeVertData = (): TopVertexData => ({
      r: 1,
      g: 1,
      b: 1,
      canyonW: 0,
      ridgeW: 0,
      padW: 0,
      rampW: 0,
      geoFeatureW: 0,
      bioW: 0,
      ferriumW: 0,
      corruptW: 0,
      quartzW: 0,
      arterySeedW: 0,
    });

    const dNW = makeVertData();
    const dNE = makeVertData();
    const dSE = makeVertData();
    const dSW = makeVertData();
    const dCenter = makeVertData();

    const pushTopTri = (
      ax: number,
      ay: number,
      az: number,
      da: TopVertexData,
      bx: number,
      by: number,
      bz: number,
      db: TopVertexData,
      cx: number,
      cy: number,
      cz: number,
      dc: TopVertexData
    ): void => {
      vA.set(ax, ay, az);
      vB.set(bx, by, bz);
      vC.set(cx, cy, cz);
      edge1.subVectors(vB, vA);
      edge2.subVectors(vC, vA);
      faceNorm.crossVectors(edge1, edge2);
      if (faceNorm.lengthSq() < 1e-10) return;
      faceNorm.normalize();

      const nx = faceNorm.x;
      const ny = faceNorm.y;
      const nz = faceNorm.z;

      topPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      topNormals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      topColors.push(da.r, da.g, da.b, db.r, db.g, db.b, dc.r, dc.g, dc.b);
      topUvs.push(ax * 0.18, az * 0.18, bx * 0.18, bz * 0.18, cx * 0.18, cz * 0.18);
      topBiomeWeights.push(
        da.canyonW,
        da.ridgeW,
        da.padW,
        da.rampW,
        db.canyonW,
        db.ridgeW,
        db.padW,
        db.rampW,
        dc.canyonW,
        dc.ridgeW,
        dc.padW,
        dc.rampW
      );
      topDetailWeights.push(
        da.geoFeatureW,
        da.bioW,
        da.ferriumW,
        da.corruptW,
        db.geoFeatureW,
        db.bioW,
        db.ferriumW,
        db.corruptW,
        dc.geoFeatureW,
        dc.bioW,
        dc.ferriumW,
        dc.corruptW
      );
      topSubBiomeData.push(
        da.quartzW,
        da.arterySeedW,
        db.quartzW,
        db.arterySeedW,
        dc.quartzW,
        dc.arterySeedW
      );
    };

    const cliffRimCol = new THREE.Color();
    const cliffUpperMidCol = new THREE.Color();
    const cliffMidCol = new THREE.Color();
    const cliffFootCol = new THREE.Color();

    const pushWallTri = (
      ax: number,
      ay: number,
      az: number,
      au: number,
      av: number,
      ca: THREE.Color,
      bx: number,
      by: number,
      bz: number,
      bu: number,
      bv: number,
      cb: THREE.Color,
      cx: number,
      cy: number,
      cz: number,
      cu: number,
      cv: number,
      cc: THREE.Color
    ): void => {
      vA.set(ax, ay, az);
      vB.set(bx, by, bz);
      vC.set(cx, cy, cz);
      edge1.subVectors(vB, vA);
      edge2.subVectors(vC, vA);
      faceNorm.crossVectors(edge1, edge2);
      if (faceNorm.lengthSq() < 1e-10) return;
      faceNorm.normalize();

      const nx = faceNorm.x;
      const ny = faceNorm.y;
      const nz = faceNorm.z;

      wallPositions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      wallNormals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      wallColors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
      wallUvs.push(au, av, bu, bv, cu, cv);
    };

    const emitWallBand = (
      lx: number,
      lz: number,
      rx: number,
      rz: number,
      uL: number,
      uR: number,
      uvV: (y: number) => number,
      topYL: number,
      topYR: number,
      botYL: number,
      botYR: number,
      topCol: THREE.Color,
      botCol: THREE.Color
    ): void => {
      pushWallTri(
        lx,
        topYL,
        lz,
        uL,
        uvV(topYL),
        topCol,
        lx,
        botYL,
        lz,
        uL,
        uvV(botYL),
        botCol,
        rx,
        botYR,
        rz,
        uR,
        uvV(botYR),
        botCol
      );
      pushWallTri(
        lx,
        topYL,
        lz,
        uL,
        uvV(topYL),
        topCol,
        rx,
        botYR,
        rz,
        uR,
        uvV(botYR),
        botCol,
        rx,
        topYR,
        rz,
        uR,
        uvV(topYR),
        topCol
      );
    };

    const emitStrataWall = (
      lx: number,
      lz: number,
      rx: number,
      rz: number,
      topL: number,
      topR: number,
      botL: number,
      botR: number,
      elev: number
    ): void => {
      const tL = Math.max(topL, botL);
      const tR = Math.max(topR, botR);
      const maxDrop = Math.max(tL - botL, tR - botR);
      if (maxDrop <= 0.002) return;

      const isOuterSkirt = Math.min(botL, botR) <= DIORAMA_SKIRT_Y + 0.05;
      const wave = 0.03 * Math.sin((lx + rx) * 0.18 + (lz + rz) * 0.14);

      if (elev >= 2) {
        // Canyon -> High Crater Rim cliffs: sunlit ochre-slate lip + iron-sienna mid-strata + deep basalt cliffToeAO
        cliffRimCol.setRGB(1.06 + wave, 1.0 + wave, 0.92);
        cliffUpperMidCol.setRGB(0.98 + wave, 0.78 + wave, 0.64);
        cliffMidCol.setRGB(0.68 + wave, 0.58 + wave, 0.54);
        cliffFootCol.setRGB(0.32, 0.3, 0.34);
      } else if (elev === 1) {
        if (!isOuterSkirt) {
          // Lowlands -> Canyon Badlands interior cliffs: crisp sunlit rim + weathered ironstone/basalt strata + deep cliffToeAO
          cliffRimCol.setRGB(1.08 + wave, 0.99 + wave, 0.88);
          cliffUpperMidCol.setRGB(0.86 + wave, 0.76 + wave, 0.68);
          cliffMidCol.setRGB(0.64 + wave, 0.58 + wave, 0.55);
          cliffFootCol.setRGB(0.31, 0.29, 0.32);
        } else {
          // Outer Canyon diorama scarp
          cliffRimCol.setRGB(1.04 + wave, 0.95 + wave, 0.85);
          cliffUpperMidCol.setRGB(0.8 + wave, 0.72 + wave, 0.66);
          cliffMidCol.setRGB(0.58 + wave, 0.54 + wave, 0.54);
          cliffFootCol.setRGB(0.28, 0.28, 0.32);
        }
      } else {
        // Industrial Lowlands outer diorama skirt: weathered dark ironstone + deep grounded skirt AO
        cliffRimCol.setRGB(0.98 + wave, 0.92 + wave, 0.84);
        cliffUpperMidCol.setRGB(0.74 + wave, 0.69 + wave, 0.65);
        cliffMidCol.setRGB(0.54 + wave, 0.51 + wave, 0.5);
        cliffFootCol.setRGB(0.28, 0.27, 0.3);
      }

      const uL = (lx + lz) * 0.22;
      const uR = (rx + rz) * 0.22;
      const refTop = Math.max(tL, tR);
      const uvV = (y: number): number => 0.96 - (refTop - y) * 0.36;

      const yLipL = THREE.MathUtils.lerp(tL, botL, 0.22);
      const yLipR = THREE.MathUtils.lerp(tR, botR, 0.22);
      const yBaseL = THREE.MathUtils.lerp(tL, botL, 0.72);
      const yBaseR = THREE.MathUtils.lerp(tR, botR, 0.72);

      // 1. Crisp highlighted cliff-lip rim -> upper strata (0..22%)
      emitWallBand(lx, lz, rx, rz, uL, uR, uvV, tL, tR, yLipL, yLipR, cliffRimCol, cliffUpperMidCol);
      // 2. Biome-tinted sedimentary strata body (22..72%)
      emitWallBand(
        lx,
        lz,
        rx,
        rz,
        uL,
        uR,
        uvV,
        yLipL,
        yLipR,
        yBaseL,
        yBaseR,
        cliffUpperMidCol,
        cliffMidCol
      );
      // 3. Basal cliffToeAO grounding band (72..100%)
      emitWallBand(lx, lz, rx, rz, uL, uR, uvV, yBaseL, yBaseR, botL, botR, cliffMidCol, cliffFootCol);
    };

    const sampleTileCornerY = (nx: number, nz: number, gx: number, gz: number): number => {
      if (!inBounds(nx, nz)) return DIORAMA_SKIRT_Y;
      const base = tileIdx(nx, nz) * 4;
      const isEast = gx > nx;
      const isSouth = gz > nz;
      if (!isSouth) {
        return isEast ? corners[base + 1] : corners[base];
      }
      return isEast ? corners[base + 2] : corners[base + 3];
    };

    /**
     * Computes opinionated macro negative-space + intentional geological feature weights,
     * ramp stonework weights, and crisp cliffToeAO / cliff-lip lighting per corner vertex.
     */
    const computeTopCornerData = (
      gx: number,
      gz: number,
      myCornerY: number,
      elev: number,
      isRamp: boolean,
      out: TopVertexData
    ): void => {
      const canyonW = elev === 1 ? 1.0 : 0.0;
      const ridgeW = elev >= 2 ? 1.0 : 0.0;
      let padW = 0.0;
      let rampW = isRamp ? 1.0 : 0.0;
      let geoFeatureW = 0.0;
      let bioW = 0.0;
      let ferriumW = 0.0;
      let quartzW = 0.0;
      let arterySeedW = 0.0;

      if (!isRamp) {
        // Seamless ramp threshold stonework on level ramp-landing mouths (never across vertical side cliffs!)
        for (let dz = -1; dz <= 0; dz++) {
          for (let dx = -1; dx <= 0; dx++) {
            const nx = gx + dx;
            const nz = gz + dz;
            if (!inBounds(nx, nz)) continue;
            if (state.ramps[tileIdx(nx, nz)] === 1) {
              const nbY = sampleTileCornerY(nx, nz, gx, gz);
              if (Math.abs(nbY - myCornerY) < 0.08) {
                rampW = Math.max(rampW, 0.68);
              }
            }
          }
        }

        // Landmark apron splat weight
        for (const pad of LANDMARK_PADS) {
          if (gx >= pad.xMin && gx <= pad.xMax + 1 && gz >= pad.zMin && gz <= pad.zMax + 1) {
            const onOuterRim =
              gx === pad.xMin ||
              gx === pad.xMax + 1 ||
              gz === pad.zMin ||
              gz === pad.zMax + 1;
            padW = onOuterRim ? 0.52 : 1.0;
            break;
          }
        }

        // Smooth radial resource patch weights (eliminates 1x1 square ground blocks!)
        let fSum = 0;
        let qSum = 0;
        let vSum = 0;

        for (let nz = gz - 2; nz <= gz + 1; nz++) {
          for (let nx = gx - 2; nx <= gx + 1; nx++) {
            if (!inBounds(nx, nz)) continue;
            const nIdx = tileIdx(nx, nz);
            if (state.elevations[nIdx] !== elev) continue;
            const nRes = state.resources[nIdx];
            if (nRes === 'none') continue;

            const dist = Math.hypot(nx + 0.5 - gx, nz + 0.5 - gz);
            if (dist >= 2.05) continue;
            const falloff = 1 - dist / 2.05;
            const w = falloff * falloff;

            if (nRes === 'ferrium') fSum += w;
            else if (nRes === 'quartz') qSum += w;
            else if (nRes === 'vita_patch') vSum += w;
          }
        }

        if (fSum > 0.001) {
          ferriumW = THREE.MathUtils.clamp(fSum / 1.42, 0, 1);
        }
        if (vSum > 0.001) {
          bioW = THREE.MathUtils.clamp(vSum / 1.38, 0, 1);
        }
        if (qSum > 0.001) {
          quartzW = THREE.MathUtils.clamp(qSum / 1.42, 0, 1);
        }

        // Scan 5-tile neighborhood for exact distance to cliff toes & cliff rims on this elevation
        let minToeDist = 99;
        let minRimDist = 99;
        const z0 = Math.max(0, gz - 5);
        const z1 = Math.min(MAP_SIZE - 1, gz + 4);
        const x0 = Math.max(0, gx - 5);
        const x1 = Math.min(MAP_SIZE - 1, gx + 4);
        for (let tz = z0; tz <= z1; tz++) {
          for (let tx = x0; tx <= x1; tx++) {
            const tIdx = tileIdx(tx, tz);
            const flags = tileCliffFlags[tIdx];
            if (flags === 0 || state.elevations[tIdx] !== elev) continue;
            const d = Math.hypot(tx + 0.5 - gx, tz + 0.5 - gz);
            if ((flags & 1) !== 0 && d < minToeDist) minToeDist = d;
            if ((flags & 6) !== 0 && d < minRimDist) minRimDist = d;
          }
        }

        // Local 7x7 tile window scan for exact contour distance to nearest resource tile (zero circles!)
        let minResDist = 99;
        const baseTx = Math.floor(gx);
        const baseTz = Math.floor(gz);
        for (let dz = -3; dz <= 3; dz++) {
          const tz = baseTz + dz;
          if (tz < 0 || tz >= MAP_SIZE) continue;
          for (let dx = -3; dx <= 3; dx++) {
            const tx = baseTx + dx;
            if (tx < 0 || tx >= MAP_SIZE) continue;
            const rIdx = tileIdx(tx, tz);
            if (state.elevations[rIdx] !== elev || state.resources[rIdx] === 'none') continue;
            const d = Math.hypot(tx + 0.5 - gx, tz + 0.5 - gz);
            if (d < minResDist) minResDist = d;
          }
        }
        const resWarp =
          0.31 * Math.sin(gx * 0.7 + gz * 0.5) +
          0.14 * Math.cos(gx * 0.43 - gz * 0.81);
        const warpedResDist = minResDist + resWarp;

        if (elev === 0) {
          // Zone 1 Safe Basin:
          // 1) Active mossy basalt cobble (`geoFeatureW`) hugging cliff toes (~4.5m) & exact curved vein contours (`<= 1.65m`)
          let cobbleAffinity = 0;
          if (minToeDist < 5.05) {
            cobbleAffinity = Math.max(
              cobbleAffinity,
              THREE.MathUtils.clamp(1.0 - (minToeDist - 0.5) / 4.55, 0, 1)
            );
          }
          if (warpedResDist <= 1.65) {
            const contourW = THREE.MathUtils.clamp(
              1.0 - Math.max(0, warpedResDist - 0.52) / 1.13,
              0,
              1
            );
            cobbleAffinity = Math.max(cobbleAffinity, contourW * 0.92);
          }
          geoFeatureW = cobbleAffinity;

          // 2) Tight ~1.8m Anchor Core plaza forecourt halo (dAnchor fade 5.2..6.8) + ONLY 2 narrow Northern stone trails
          // Only carved/splatted if an `anchor_core` building actually exists in `state.buildings`!
          let artW = 0;
          if (hasAnchorCore) {
            const dAnchor = Math.hypot(gx - anchorCx, gz - anchorCz);
            if (dAnchor < 6.8) {
              artW = THREE.MathUtils.clamp(1.0 - Math.max(0, dAnchor - 5.2) / 1.6, 0, 1) * 0.95;
            }
            const meander =
              0.65 * Math.sin(gx * 0.14 + gz * 0.11) + 0.42 * Math.cos(gx * 0.22 - gz * 0.17);
            for (let i = 0; i < basinCorridors.length; i++) {
              const cor = basinCorridors[i];
              const dCor = distToQuadraticBezier(gx + meander * 0.45, gz - meander * 0.35, cor);
              if (dCor < cor.halfWidth + 1.2) {
                const w = THREE.MathUtils.clamp(
                  1.0 - Math.max(0, dCor - cor.halfWidth * 0.55) / (cor.halfWidth * 0.9),
                  0,
                  1
                );
                if (w > artW) artW = w;
              }
            }
          }
          // Suppress flagstones inside raw ore pits & Vita moss cores
          arterySeedW = artW * (1.0 - Math.max(ferriumW, bioW) * 0.85);
        } else if (elev === 1) {
          // Zone 2 Canyon Frontier:
          // Anchor sculpted terracotta-sienna `terrain_canyon` bedrock shelves around Outpost Alpha,
          // cliff rims/toes, ramp mouths, and exact Canyon vein contours (`<= 1.65m`)!
          let rockShelf = 0;
          const dOutpost = Math.hypot(gx - outpostCx, gz - outpostCz);
          if (dOutpost < 9.2) {
            rockShelf = Math.max(
              rockShelf,
              THREE.MathUtils.clamp(1.0 - Math.max(0, dOutpost - 4.2) / 5.0, 0, 1)
            );
          }
          if (minRimDist < 4.1) {
            rockShelf = Math.max(
              rockShelf,
              THREE.MathUtils.clamp(1.0 - (minRimDist - 0.5) / 3.6, 0, 1) * 0.94
            );
          }
          if (minToeDist < 4.2) {
            rockShelf = Math.max(
              rockShelf,
              THREE.MathUtils.clamp(1.0 - (minToeDist - 0.5) / 3.7, 0, 1) * 0.92
            );
          }
          for (let i = 0; i < rampMouths.length; i++) {
            const rm = rampMouths[i];
            if (rm.elev !== 1) continue;
            const dRm = Math.hypot(gx - rm.wx, gz - rm.wz);
            if (dRm < 5.6) {
              rockShelf = Math.max(rockShelf, THREE.MathUtils.clamp(1.0 - (dRm - 1.4) / 4.2, 0, 1) * 0.9);
            }
          }
          if (warpedResDist <= 1.65) {
            const contourW = THREE.MathUtils.clamp(
              1.0 - Math.max(0, warpedResDist - 0.52) / 1.13,
              0,
              1
            );
            rockShelf = Math.max(rockShelf, contourW * 0.92);
          }
          geoFeatureW = rockShelf;
        } else {
          // Zone 3 Anomaly Ridge: Spire & crater structural proximity
          const dSpire = Math.hypot(gx - spireCx, gz - spireCz);
          if (dSpire < 8.5) {
            geoFeatureW = THREE.MathUtils.clamp(1.0 - Math.max(0, dSpire - 4.2) / 4.3, 0, 1);
          }
        }
      }

      // Subtle continuous macro sun-dapple + grounded cliffToeAO & crisp cliff-lip rim highlight
      const macroShade =
        1.0 +
        0.03 * Math.sin(gx * 0.14 + gz * 0.11) +
        0.022 * Math.cos(gx * 0.27 - gz * 0.21);

      let higherCount = 0;
      let lowerCount = 0;
      let maxHigherDrop = 0;
      let maxLowerDrop = 0;

      for (let dz = -1; dz <= 0; dz++) {
        for (let dx = -1; dx <= 0; dx++) {
          const nbY = sampleTileCornerY(gx + dx, gz + dz, gx, gz);
          const diff = nbY - myCornerY;
          if (diff > 0.22) {
            higherCount++;
            if (diff > maxHigherDrop) maxHigherDrop = diff;
          } else if (diff < -0.22) {
            lowerCount++;
            if (-diff > maxLowerDrop) maxLowerDrop = -diff;
          }
        }
      }

      let shade = macroShade;
      if (higherCount > 0) {
        // Strong cliffToeAO grounding right where terrain meets vertical cliff base
        const dropScale = Math.min(1.25, maxHigherDrop / ELEVATION_HEIGHT);
        const cliffToeAO = Math.min(0.36, (0.12 + higherCount * 0.075) * dropScale);
        shade *= 1.0 - cliffToeAO;
      } else if (lowerCount > 0 && !isRamp) {
        // Crisp sunlit cliff-lip rim highlight along upper edges
        const dropScale = Math.min(1.18, maxLowerDrop / ELEVATION_HEIGHT);
        const boost = Math.min(0.095, (0.032 + lowerCount * 0.022) * dropScale);
        shade += boost;
      }

      let corruptW = 0;
      if (!isRamp) {
        for (let i = 0; i < nestPositions.length; i++) {
          const nd = Math.hypot(gx - nestPositions[i][0], gz - nestPositions[i][1]);
          if (nd < 3.4) {
            const cw = 1 - nd / 3.4;
            corruptW = Math.max(corruptW, cw * cw * 0.92);
          }
        }
      }

      shade = THREE.MathUtils.clamp(shade, 0.64, 1.1);
      out.r = shade;
      out.g = shade;
      out.b = shade;
      out.canyonW = canyonW;
      out.ridgeW = ridgeW;
      out.padW = padW;
      out.rampW = rampW;
      out.geoFeatureW = geoFeatureW;
      out.bioW = bioW;
      out.ferriumW = ferriumW;
      out.corruptW = corruptW;
      out.quartzW = quartzW;
      out.arterySeedW = arterySeedW;
    };

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        const elev = state.elevations[idx];
        const isRamp = state.ramps[idx] === 1;

        const cBase = idx * 4;
        const hNW = corners[cBase];
        const hNE = corners[cBase + 1];
        const hSE = corners[cBase + 2];
        const hSW = corners[cBase + 3];

        computeTopCornerData(x, z, hNW, elev, isRamp, dNW);
        computeTopCornerData(x + 1, z, hNE, elev, isRamp, dNE);
        computeTopCornerData(x + 1, z + 1, hSE, elev, isRamp, dSE);
        computeTopCornerData(x, z + 1, hSW, elev, isRamp, dSW);

        const hMid = (hNW + hNE + hSE + hSW) * 0.25;
        dCenter.r = (dNW.r + dNE.r + dSE.r + dSW.r) * 0.25;
        dCenter.g = (dNW.g + dNE.g + dSE.g + dSW.g) * 0.25;
        dCenter.b = (dNW.b + dNE.b + dSE.b + dSW.b) * 0.25;
        dCenter.canyonW = (dNW.canyonW + dNE.canyonW + dSE.canyonW + dSW.canyonW) * 0.25;
        dCenter.ridgeW = (dNW.ridgeW + dNE.ridgeW + dSE.ridgeW + dSW.ridgeW) * 0.25;
        dCenter.padW = (dNW.padW + dNE.padW + dSE.padW + dSW.padW) * 0.25;
        dCenter.rampW = (dNW.rampW + dNE.rampW + dSE.rampW + dSW.rampW) * 0.25;
        dCenter.geoFeatureW =
          (dNW.geoFeatureW + dNE.geoFeatureW + dSE.geoFeatureW + dSW.geoFeatureW) * 0.25;
        dCenter.bioW = (dNW.bioW + dNE.bioW + dSE.bioW + dSW.bioW) * 0.25;
        dCenter.ferriumW = (dNW.ferriumW + dNE.ferriumW + dSE.ferriumW + dSW.ferriumW) * 0.25;
        dCenter.corruptW = (dNW.corruptW + dNE.corruptW + dSE.corruptW + dSW.corruptW) * 0.25;
        dCenter.quartzW = (dNW.quartzW + dNE.quartzW + dSE.quartzW + dSW.quartzW) * 0.25;
        dCenter.arterySeedW =
          (dNW.arterySeedW + dNE.arterySeedW + dSE.arterySeedW + dSW.arterySeedW) * 0.25;

        const xM = x + 0.5;
        const zM = z + 0.5;

        // 4-way symmetric star triangulation
        pushTopTri(xM, hMid, zM, dCenter, x, hNW, z, dNW, x, hSW, z + 1, dSW);
        pushTopTri(xM, hMid, zM, dCenter, x, hSW, z + 1, dSW, x + 1, hSE, z + 1, dSE);
        pushTopTri(xM, hMid, zM, dCenter, x + 1, hSE, z + 1, dSE, x + 1, hNE, z, dNE);
        pushTopTri(xM, hMid, zM, dCenter, x + 1, hNE, z, dNE, x, hNW, z, dNW);

        // North cliff wall (facing -Z: Left = NE(x+1,z), Right = NW(x,z))
        const nbNorthBase = z > 0 ? tileIdx(x, z - 1) * 4 : -1;
        const bNorthL = nbNorthBase >= 0 ? corners[nbNorthBase + 2] : DIORAMA_SKIRT_Y;
        const bNorthR = nbNorthBase >= 0 ? corners[nbNorthBase + 3] : DIORAMA_SKIRT_Y;
        if (hNE > bNorthL + 0.002 || hNW > bNorthR + 0.002) {
          emitStrataWall(x + 1, z, x, z, hNE, hNW, bNorthL, bNorthR, elev);
        }

        // South cliff wall (facing +Z: Left = SW(x,z+1), Right = SE(x+1,z+1))
        const nbSouthBase = z < MAP_SIZE - 1 ? tileIdx(x, z + 1) * 4 : -1;
        const bSouthL = nbSouthBase >= 0 ? corners[nbSouthBase] : DIORAMA_SKIRT_Y;
        const bSouthR = nbSouthBase >= 0 ? corners[nbSouthBase + 1] : DIORAMA_SKIRT_Y;
        if (hSW > bSouthL + 0.002 || hSE > bSouthR + 0.002) {
          emitStrataWall(x, z + 1, x + 1, z + 1, hSW, hSE, bSouthL, bSouthR, elev);
        }

        // East cliff wall (facing +X: Left = SE(x+1,z+1), Right = NE(x+1,z))
        const nbEastBase = x < MAP_SIZE - 1 ? tileIdx(x + 1, z) * 4 : -1;
        const bEastL = nbEastBase >= 0 ? corners[nbEastBase + 3] : DIORAMA_SKIRT_Y;
        const bEastR = nbEastBase >= 0 ? corners[nbEastBase] : DIORAMA_SKIRT_Y;
        if (hSE > bEastL + 0.002 || hNE > bEastR + 0.002) {
          emitStrataWall(x + 1, z + 1, x + 1, z, hSE, hNE, bEastL, bEastR, elev);
        }

        // West cliff wall (facing -X: Left = NW(x,z), Right = SW(x,z+1))
        const nbWestBase = x > 0 ? tileIdx(x - 1, z) * 4 : -1;
        const bWestL = nbWestBase >= 0 ? corners[nbWestBase + 1] : DIORAMA_SKIRT_Y;
        const bWestR = nbWestBase >= 0 ? corners[nbWestBase + 2] : DIORAMA_SKIRT_Y;
        if (hNW > bWestL + 0.002 || hSW > bWestR + 0.002) {
          emitStrataWall(x, z, x, z + 1, hNW, hSW, bWestL, bWestR, elev);
        }
      }
    }

    // 2A. Multi-Biome Splatted Top Terrain Mesh (3 unified toroidal PBR Atlases + Dual-Scale Stochastic Anti-Tiling!)
    const terrainTopGeo = new THREE.BufferGeometry();
    terrainTopGeo.setAttribute('position', new THREE.Float32BufferAttribute(topPositions, 3));
    terrainTopGeo.setAttribute('normal', new THREE.Float32BufferAttribute(topNormals, 3));
    terrainTopGeo.setAttribute('color', new THREE.Float32BufferAttribute(topColors, 3));
    terrainTopGeo.setAttribute('uv', new THREE.Float32BufferAttribute(topUvs, 2));
    terrainTopGeo.setAttribute(
      'aBiomeWeights',
      new THREE.Float32BufferAttribute(topBiomeWeights, 4)
    );
    terrainTopGeo.setAttribute(
      'aDetailWeights',
      new THREE.Float32BufferAttribute(topDetailWeights, 4)
    );
    terrainTopGeo.setAttribute(
      'aSubBiomeData',
      new THREE.Float32BufferAttribute(topSubBiomeData, 2)
    );
    terrainTopGeo.computeBoundingSphere();

    const terrainTopMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      bumpMap: tex.biomeAtlasBump,
      bumpScale: 0.045,
      roughness: 0.86,
      metalness: 0.08,
    });

    const spanStr = TOROIDAL_ATLAS_INNER_SPAN.toFixed(4);
    const tlX = TOROIDAL_QUAD_ORIGINS.topLeft.x.toFixed(5);
    const tlY = TOROIDAL_QUAD_ORIGINS.topLeft.y.toFixed(5);
    const trX = TOROIDAL_QUAD_ORIGINS.topRight.x.toFixed(5);
    const trY = TOROIDAL_QUAD_ORIGINS.topRight.y.toFixed(5);
    const blX = TOROIDAL_QUAD_ORIGINS.bottomLeft.x.toFixed(5);
    const blY = TOROIDAL_QUAD_ORIGINS.bottomLeft.y.toFixed(5);
    const brX = TOROIDAL_QUAD_ORIGINS.bottomRight.x.toFixed(5);
    const brY = TOROIDAL_QUAD_ORIGINS.bottomRight.y.toFixed(5);
    const spireHubXStr = spireCx.toFixed(2);
    const spireHubZStr = spireCz.toFixed(2);

    terrainTopMat.customProgramCacheKey = () => 'sector-terrain-opinionated-triple-atlas-v6';
    terrainTopMat.onBeforeCompile = (shader) => {
      shader.uniforms.uBiomeAtlas = { value: tex.biomeAtlasAlbedo };
      shader.uniforms.uCalmBiomeAtlas = { value: tex.calmBiomeAtlasAlbedo };
      shader.uniforms.uCalmBiomeBump = { value: tex.calmBiomeAtlasBump };
      shader.uniforms.uOverlayAtlas = { value: tex.overlayAtlasAlbedo };
      shader.uniforms.uOverlayBump = { value: tex.overlayAtlasBump };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 aBiomeWeights;
attribute vec4 aDetailWeights;
attribute vec2 aSubBiomeData;
varying vec4 vBiomeWeights;
varying vec4 vDetailWeights;
varying vec2 vSubBiomeData;
varying vec2 vWorldXZ;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vBiomeWeights = aBiomeWeights;
vDetailWeights = aDetailWeights;
vSubBiomeData = aSubBiomeData;
vWorldXZ = position.xz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uBiomeAtlas;
uniform sampler2D uCalmBiomeAtlas;
uniform sampler2D uCalmBiomeBump;
uniform sampler2D uOverlayAtlas;
uniform sampler2D uOverlayBump;

varying vec4 vBiomeWeights;
varying vec4 vDetailWeights;
varying vec2 vSubBiomeData;
varying vec2 vWorldXZ;

const mat2 DUAL_ROT = mat2( 0.7986, -0.6018, 0.6018, 0.7986 );

float hash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float vnoise2( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = hash21( i );
  float b = hash21( i + vec2( 1.0, 0.0 ) );
  float c = hash21( i + vec2( 0.0, 1.0 ) );
  float d = hash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float fbm2( vec2 p ) {
  float v = 0.65 * vnoise2( p );
  p = mat2( 0.80, -0.60, 0.60, 0.80 ) * p * 2.03 + vec2( 11.7, 5.3 );
  v += 0.35 * vnoise2( p );
  return v;
}

float sdSegment2( vec2 p, vec2 a, vec2 b ) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp( dot( pa, ba ) / max( 0.0001, dot( ba, ba ) ), 0.0, 1.0 );
  return length( pa - ba * h );
}

vec4 sampleToroidalCellGrad( sampler2D atlas, vec2 quadOrigin, vec2 tileUV, vec2 dTileX, vec2 dTileY ) {
  vec2 dx = dTileX * ${spanStr};
  vec2 dy = dTileY * ${spanStr};
  vec2 uv = quadOrigin + fract( tileUV ) * ${spanStr};
  return textureGrad( atlas, uv, dx, dy );
}

vec4 sampleToroidalCell( sampler2D atlas, vec2 quadOrigin, vec2 tileUV ) {
  return sampleToroidalCellGrad( atlas, quadOrigin, tileUV, dFdx( tileUV ), dFdy( tileUV ) );
}

vec4 sampleToroidalDual(
  sampler2D atlas,
  vec2 quadOrigin,
  vec2 worldXZ,
  float baseFreq,
  float dualBlend,
  vec2 dWorldX,
  vec2 dWorldY
) {
  vec2 uvA = worldXZ * baseFreq;
  vec2 dAx = dWorldX * baseFreq;
  vec2 dAy = dWorldY * baseFreq;

  float macroFreq = baseFreq * 0.43;
  vec2 uvB = DUAL_ROT * ( worldXZ * macroFreq ) + vec2( 17.31, 9.17 );
  vec2 dBx = DUAL_ROT * ( dWorldX * macroFreq );
  vec2 dBy = DUAL_ROT * ( dWorldY * macroFreq );

  vec4 colA = sampleToroidalCellGrad( atlas, quadOrigin, uvA, dAx, dAy );
  vec4 colB = sampleToroidalCellGrad( atlas, quadOrigin, uvB, dBx, dBy );
  return mix( colA, colB, dualBlend );
}`
        )
        .replace(
          '#include <bumpmap_pars_fragment>',
          `#ifdef USE_BUMPMAP
  uniform sampler2D bumpMap;
  uniform float bumpScale;

  vec2 evalDualBumpGrad(
    sampler2D bumpTex,
    vec2 quadOrigin,
    vec2 worldXZ,
    float baseFreq,
    float dualBlend,
    float effScale,
    vec2 dWorldX,
    vec2 dWorldY,
    bool useDual
  ) {
    vec2 uvA = worldXZ * baseFreq;
    vec2 dSTdxA = ( dWorldX * baseFreq ) * ${spanStr};
    vec2 dSTdyA = ( dWorldY * baseFreq ) * ${spanStr};
    vec2 baseA = quadOrigin + fract( uvA ) * ${spanStr};
    float hA0 = textureGrad( bumpTex, baseA, dSTdxA, dSTdyA ).x;
    float hAx = textureGrad( bumpTex, baseA + dSTdxA, dSTdxA, dSTdyA ).x - hA0;
    float hAy = textureGrad( bumpTex, baseA + dSTdyA, dSTdxA, dSTdyA ).x - hA0;

    if ( !useDual ) {
      return vec2( hAx, hAy ) * effScale;
    }

    float macroFreq = baseFreq * 0.43;
    vec2 uvB = DUAL_ROT * ( worldXZ * macroFreq ) + vec2( 17.31, 9.17 );
    vec2 dSTdxB = ( DUAL_ROT * ( dWorldX * macroFreq ) ) * ${spanStr};
    vec2 dSTdyB = ( DUAL_ROT * ( dWorldY * macroFreq ) ) * ${spanStr};
    vec2 baseB = quadOrigin + fract( uvB ) * ${spanStr};
    float hB0 = textureGrad( bumpTex, baseB, dSTdxB, dSTdyB ).x;
    float hBx = textureGrad( bumpTex, baseB + dSTdxB, dSTdxB, dSTdyB ).x - hB0;
    float hBy = textureGrad( bumpTex, baseB + dSTdyB, dSTdxB, dSTdyB ).x - hB0;

    return mix( vec2( hAx, hAy ), vec2( hBx, hBy ), dualBlend ) * effScale;
  }

  vec3 perturbNormalArb( vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDirection ) {
    vec3 vSigmaX = normalize( dFdx( surf_pos.xyz ) );
    vec3 vSigmaY = normalize( dFdy( surf_pos.xyz ) );
    vec3 vN = surf_norm;
    vec3 R1 = cross( vSigmaY, vN );
    vec3 R2 = cross( vN, vSigmaX );
    float fDet = dot( vSigmaX, R1 ) * faceDirection;
    vec3 vGrad = sign( fDet ) * ( dHdxy.x * R1 + dHdxy.y * R2 );
    return normalize( abs( fDet ) * surf_norm - vGrad );
  }
#endif`
        )
        .replace(
          '#include <map_fragment>',
          `vec2 dWorldX = dFdx( vWorldXZ );
vec2 dWorldY = dFdy( vWorldXZ );
float dualBlend = smoothstep( 0.32, 0.68, fbm2( vWorldXZ * 0.075 ) );

float canyonW = clamp( vBiomeWeights.x, 0.0, 1.0 );
float ridgeW = clamp( vBiomeWeights.y, 0.0, 1.0 );
float padW = clamp( vBiomeWeights.z, 0.0, 1.0 );
float rampW = clamp( vBiomeWeights.w, 0.0, 1.0 );

float geoFeatureW = clamp( vDetailWeights.x, 0.0, 1.0 );
float bioW = clamp( vDetailWeights.y, 0.0, 1.0 );
float ferriumW = clamp( vDetailWeights.z, 0.0, 1.0 );
float corruptW = clamp( vDetailWeights.w, 0.0, 1.0 );

float quartzW = clamp( vSubBiomeData.x, 0.0, 1.0 );
float arterySeedW = clamp( vSubBiomeData.y, 0.0, 1.0 );

float basinW = max( 0.0, 1.0 - canyonW - ridgeW );
float biomeSum = max( 0.0001, basinW + canyonW + ridgeW );

// Zone 1 — Industrial Lowlands: ~80% calm weathered Factorio industrial earth + gravel cobble toes & tight Hub flagstones
float arteryNoise = fbm2( vWorldXZ * 0.14 + vec2( 21.4, 8.9 ) );
float ashFlagstoneW = smoothstep( 0.34, 0.68, arterySeedW + ( arteryNoise - 0.48 ) * 0.36 ) * smoothstep( 0.04, 0.16, arterySeedW );

float cobbleNoise = fbm2( vWorldXZ * 0.19 + vec2( 5.2, 13.7 ) );
float basinCobbleW = smoothstep( 0.25, 0.59, geoFeatureW + ( cobbleNoise - 0.48 ) * 0.42 ) * smoothstep( 0.02, 0.13, geoFeatureW );

vec3 basinCol = vec3( 0.0 );
float basinRough = 0.92;
float basinMetal = 0.04;
if ( basinW > 0.001 ) {
  vec3 siltCol = sampleToroidalDual( uCalmBiomeAtlas, vec2( ${tlX}, ${tlY} ), vWorldXZ, 0.155, dualBlend, dWorldX, dWorldY ).rgb;
  // Warm gritty Factorio olive-taupe / weathered industrial dirt grading so dark iron belts & SE shadows pop!
  basinCol = siltCol * vec3( 1.09, 0.98, 0.84 ) + vec3( 0.016, 0.011, 0.004 );
  if ( ashFlagstoneW > 0.002 ) {
    vec3 ashCol = sampleToroidalDual( uCalmBiomeAtlas, vec2( ${trX}, ${trY} ), vWorldXZ, 0.185, dualBlend, dWorldX, dWorldY ).rgb;
    ashCol *= vec3( 1.04, 0.98, 0.90 );
    basinCol = mix( basinCol, ashCol, ashFlagstoneW );
    basinRough = mix( basinRough, 0.80, ashFlagstoneW );
    basinMetal = mix( basinMetal, 0.10, ashFlagstoneW );
  }
  if ( basinCobbleW > 0.002 ) {
    vec3 cobbleCol = sampleToroidalDual( uBiomeAtlas, vec2( ${tlX}, ${tlY} ), vWorldXZ, 0.19, dualBlend, dWorldX, dWorldY ).rgb;
    cobbleCol *= vec3( 1.05, 0.97, 0.87 );
    basinCol = mix( basinCol, cobbleCol, basinCobbleW );
    basinRough = mix( basinRough, 0.78, basinCobbleW );
    basinMetal = mix( basinMetal, 0.08, basinCobbleW );
  }
}

// Zone 2 — Canyon Badlands: ~52% SW-to-NE diagonal sand_drift dunes + ~48% sculpted rusty-terracotta bedrock shelves
float windAlong = vWorldXZ.x * 0.788 - vWorldXZ.y * 0.616;
float windAcross = vWorldXZ.x * 0.616 + vWorldXZ.y * 0.788;
float duneWarp = ( fbm2( vec2( windAlong * 0.055, windAcross * 0.085 ) + vec2( 4.7, 12.3 ) ) - 0.5 ) * 7.5;
float duneBand = 0.5 + 0.5 * sin( ( windAcross + duneWarp ) * 0.34 );
float duneDetail = fbm2( vec2( windAlong * 0.11, windAcross * 0.19 ) + vec2( 19.1, 3.7 ) );
float rawSandField = duneBand * 0.66 + duneDetail * 0.34;
float sandField = rawSandField - geoFeatureW * 0.58 + 0.225;
float canyonSandW = smoothstep( 0.42, 0.58, sandField );

vec3 canyonCol = vec3( 0.0 );
float canyonRough = 0.85;
float canyonMetal = 0.06;
if ( canyonW > 0.001 ) {
  vec3 rockCol = sampleToroidalDual( uBiomeAtlas, vec2( ${trX}, ${trY} ), vWorldXZ, 0.18, dualBlend, dWorldX, dWorldY ).rgb;
  vec3 sandCol = sampleToroidalDual( uCalmBiomeAtlas, vec2( ${blX}, ${blY} ), vWorldXZ, 0.17, dualBlend, dWorldX, dWorldY ).rgb;
  rockCol *= vec3( 0.74, 0.69, 0.64 );
  sandCol *= vec3( 0.74, 0.68, 0.59 );
  sandCol = mix( sandCol, rockCol * 1.04, 0.22 );
  float sandLip = 4.0 * canyonSandW * ( 1.0 - canyonSandW );
  float rockShadow = smoothstep( 0.04, 0.30, canyonSandW ) * ( 1.0 - smoothstep( 0.30, 0.56, canyonSandW ) );
  canyonCol = mix( rockCol, sandCol, canyonSandW );
  canyonCol *= ( 1.0 - rockShadow * 0.14 );
  canyonCol = mix( canyonCol, canyonCol * vec3( 1.04, 0.94, 0.82 ), sandLip * 0.55 );
  canyonRough = mix( 0.82, 0.93, canyonSandW );
  canyonMetal = mix( 0.07, 0.03, canyonSandW );
}

// Zone 3 — High Crater Rim (160x160): dark volcanic basalt slate + crystalline blue Quartz ley-lines converging on Rocket Silo
vec2 faultWarp = vec2(
  fbm2( vWorldXZ * 0.13 + vec2( 3.1, 17.9 ) ) - 0.5,
  fbm2( vWorldXZ * 0.13 + vec2( 29.4, 8.3 ) ) - 0.5
) * 2.8;
vec2 wp = vWorldXZ + faultWarp;
vec2 spireHub = vec2( ${spireHubXStr}, ${spireHubZStr} );
vec2 qWest = vec2( 110.5, 48.0 );
vec2 qEast = vec2( 145.0, 40.0 );

// 4 converging tectonic fault arteries into Rocket Stabilizer Silo on 160x160 High Crater Rim
float dFault = sdSegment2( wp, qWest, spireHub );
dFault = min( dFault, sdSegment2( wp, vec2( 101.5, 54.0 ), qWest ) * 1.06 );
dFault = min( dFault, sdSegment2( wp, qEast, spireHub ) );
dFault = min( dFault, sdSegment2( wp, vec2( 153.5, 46.5 ), qEast ) * 1.08 );
dFault = min( dFault, sdSegment2( wp, vec2( 116.0, 14.0 ), spireHub ) * 1.02 );
dFault = min( dFault, sdSegment2( wp, vec2( 146.5, 11.5 ), spireHub ) * 1.02 );

float dSpire = length( wp - spireHub );
float spireHalo = 1.0 - smoothstep( 4.8, 8.8, dSpire );
float splayNoise = fbm2( vWorldXZ * 0.25 + vec2( 41.2, 15.6 ) );
float faultHalfWidth = 2.40 + splayNoise * 1.00;
float edgeFeather = ( fbm2( vWorldXZ * 0.44 + vec2( 13.7, 31.4 ) ) - 0.5 ) * 0.62;
float dFeathered = max( 0.0, dFault + edgeFeather );
float arteryCore = 1.0 - smoothstep( 0.0, faultHalfWidth * 0.50, dFault );
float arteryMask = 1.0 - smoothstep( faultHalfWidth * 0.56, faultHalfWidth, dFeathered );
float ridgeLeyW = clamp( max( max( arteryMask, spireHalo * 0.94 ), quartzW * 1.15 ), 0.0, 1.0 );

vec3 ridgeActiveSample = vec3( 0.0 );
vec3 ridgeCrystallineCol = vec3( 0.0 );
float ridgeCrystalVein = 0.0;
if ( ridgeW > 0.001 || quartzW > 0.002 ) {
  vec3 rColA = sampleToroidalCellGrad( uBiomeAtlas, vec2( ${blX}, ${blY} ), vWorldXZ * 0.19, dWorldX * 0.19, dWorldY * 0.19 ).rgb;
  vec3 rColB = sampleToroidalDual( uBiomeAtlas, vec2( ${blX}, ${blY} ), vWorldXZ, 0.19, dualBlend, dWorldX, dWorldY ).rgb;
  ridgeActiveSample = mix( rColB, max( rColA, rColB ), 0.55 );
  float veinLuma = dot( ridgeActiveSample, vec3( 0.20, 0.46, 0.34 ) );
  float cyanDelta = clamp( ( ridgeActiveSample.b + ridgeActiveSample.g * 0.55 ) - ridgeActiveSample.r * 1.18, 0.0, 1.0 );
  ridgeCrystalVein = clamp( smoothstep( 0.16, 0.44, veinLuma ) * 0.65 + smoothstep( 0.08, 0.32, cyanDelta ) * 0.55, 0.0, 1.0 );
  vec3 slateMatrix = ridgeActiveSample * vec3( 0.64, 0.80, 0.98 );
  vec3 crystalCyan = clamp( ridgeActiveSample * vec3( 0.52, 1.18, 1.62 ) + vec3( 0.01, 0.09, 0.18 ), vec3( 0.0 ), vec3( 0.84 ) );
  ridgeCrystallineCol = mix( slateMatrix, crystalCyan, ridgeCrystalVein );
}

vec3 ridgeCol = vec3( 0.0 );
float ridgeRough = 0.86;
float ridgeMetal = 0.10;
if ( ridgeW > 0.001 ) {
  vec3 frostSlateCol = sampleToroidalDual( uCalmBiomeAtlas, vec2( ${brX}, ${brY} ), vWorldXZ, 0.165, dualBlend, dWorldX, dWorldY ).rgb;
  frostSlateCol *= vec3( 0.92, 0.90, 0.88 );
  float coreBoost = max( arteryCore, spireHalo * 0.75 ) * ridgeLeyW;
  vec3 conduitCol = mix( ridgeCrystallineCol, clamp( ridgeCrystallineCol * vec3( 0.85, 1.12, 1.26 ) + vec3( 0.008, 0.048, 0.098 ), vec3( 0.0 ), vec3( 0.86 ) ), coreBoost * 0.65 );
  ridgeCol = mix( frostSlateCol, conduitCol, ridgeLeyW );
  ridgeRough = mix( 0.88, 0.58, ridgeLeyW );
  ridgeMetal = mix( 0.08, 0.16, ridgeLeyW );
}

vec3 splatAlbedo = ( basinCol * basinW + canyonCol * canyonW + ridgeCol * ridgeW ) / biomeSum;
float terrainRoughness = ( basinRough * basinW + canyonRough * canyonW + ridgeRough * ridgeW ) / biomeSum;
float terrainMetalness = ( basinMetal * basinW + canyonMetal * canyonW + ridgeMetal * ridgeW ) / biomeSum;
vec3 terrainEmissive = vec3( 0.0 );

// Expose fractured crystalline blue Quartz veins inside Quartz seams on any elevation
if ( quartzW > 0.002 ) {
  float qBlend = quartzW * ( 1.0 - ridgeW ) * 0.92;
  splatAlbedo = mix( splatAlbedo, ridgeCrystallineCol, qBlend );
  terrainRoughness = mix( terrainRoughness, 0.56, qBlend );
  terrainMetalness = mix( terrainMetalness, 0.18, qBlend );
}

// Crystalline Quartz vein emissive & low-roughness sheen ONLY inside active ley-line / quartz fissures!
float leyPresence = max( ridgeW * ridgeLeyW, quartzW * 0.95 );
if ( leyPresence > 0.01 ) {
  float coreGlow = ridgeW * arteryCore * 0.45;
  float activeFissure = clamp( leyPresence * max( ridgeCrystalVein, coreGlow ), 0.0, 1.0 );
  terrainRoughness = mix( terrainRoughness, 0.38, activeFissure );
  terrainMetalness = mix( terrainMetalness, 0.22, activeFissure );
  terrainEmissive += vec3( 0.025, 0.21, 0.36 ) * activeFissure;
}

// Subtle +-5.5% warm/cool atmospheric ground undulation across open natural terrain
float macroAtmo = fbm2( vWorldXZ * 0.032 + vec2( 9.4, 27.1 ) );
vec3 warmCoolWash = mix( vec3( 0.95, 0.97, 1.01 ), vec3( 1.06, 1.01, 0.93 ), macroAtmo );
splatAlbedo *= mix( warmCoolWash, vec3( 1.0 ), max( padW, rampW * 0.75 ) );

// Resource & Corruption Overlays (authentic Factorio rusty-copper Ferrium, lush Alien Biomass & Hive Magma)
if ( ferriumW > 0.002 ) {
  vec3 ferriumCol = sampleToroidalDual( uOverlayAtlas, vec2( ${blX}, ${blY} ), vWorldXZ, 0.25, dualBlend, dWorldX, dWorldY ).rgb;
  ferriumCol = ferriumCol * vec3( 1.18, 0.86, 0.62 ) + vec3( 0.032, 0.01, 0.0 );
  splatAlbedo = mix( splatAlbedo, ferriumCol, ferriumW );
  terrainRoughness = mix( terrainRoughness, 0.54, ferriumW );
  terrainMetalness = mix( terrainMetalness, 0.46, ferriumW );
}
if ( bioW > 0.002 ) {
  vec3 bioCol = sampleToroidalDual( uOverlayAtlas, vec2( ${trX}, ${trY} ), vWorldXZ, 0.28, dualBlend, dWorldX, dWorldY ).rgb;
  bioCol *= vec3( 0.88, 1.12, 0.92 );
  splatAlbedo = mix( splatAlbedo, bioCol, bioW );
  terrainRoughness = mix( terrainRoughness, 0.70, bioW );
  terrainMetalness = mix( terrainMetalness, 0.04, bioW );
  float bioGlow = clamp( bioCol.g - max( bioCol.r, bioCol.b ) * 0.85, 0.0, 1.0 );
  terrainEmissive += vec3( 0.018, 0.12, 0.07 ) * bioW * smoothstep( 0.08, 0.32, bioGlow );
}
if ( corruptW > 0.002 ) {
  vec3 corruptCol = sampleToroidalDual( uOverlayAtlas, vec2( ${brX}, ${brY} ), vWorldXZ, 0.26, dualBlend, dWorldX, dWorldY ).rgb;
  splatAlbedo = mix( splatAlbedo, corruptCol, corruptW );
  terrainRoughness = mix( terrainRoughness, 0.58, corruptW );
  terrainMetalness = mix( terrainMetalness, 0.18, corruptW );
  float magmaVein = clamp( corruptCol.r - max( corruptCol.g, corruptCol.b ) * 1.15, 0.0, 1.0 );
  terrainEmissive += vec3( 0.24, 0.028, 0.04 ) * corruptW * smoothstep( 0.08, 0.34, magmaVein );
}

// Engineered Walkable Ramp Stonework (organic flagstones on ramp landings; architectural pavers strictly on sloped ramp deck)
if ( rampW > 0.002 ) {
  vec3 rampAshCol = sampleToroidalDual( uCalmBiomeAtlas, vec2( ${trX}, ${trY} ), vWorldXZ, 0.22, dualBlend, dWorldX, dWorldY ).rgb;
  vec3 rampApronCol = sampleToroidalCellGrad( uOverlayAtlas, vec2( ${tlX}, ${tlY} ), vWorldXZ * 0.5, dWorldX * 0.5, dWorldY * 0.5 ).rgb;
  float deckOnly = smoothstep( 0.76, 0.98, rampW );
  vec3 rampStoneCol = mix( rampAshCol * vec3( 1.04, 1.02, 1.00 ), rampApronCol, deckOnly * 0.52 );
  splatAlbedo = mix( splatAlbedo, rampStoneCol, rampW * 0.92 );
  terrainRoughness = mix( terrainRoughness, 0.68, rampW * 0.92 );
  terrainMetalness = mix( terrainMetalness, 0.20, rampW * 0.92 );
}

// Landmark Architectural Plazas (endfield_apron crisp grid-aligned dark basalt + chamfered warm-bronze inlay)
if ( padW > 0.002 ) {
  vec3 padCol = sampleToroidalCellGrad( uOverlayAtlas, vec2( ${tlX}, ${tlY} ), vWorldXZ * 0.5, dWorldX * 0.5, dWorldY * 0.5 ).rgb;
  splatAlbedo = mix( splatAlbedo, padCol, padW );
  terrainRoughness = mix( terrainRoughness, 0.64, padW );
  terrainMetalness = mix( terrainMetalness, 0.26, padW );
}

vec2 terrainBumpDhdxy = vec2( 0.0 );
#ifdef USE_BUMPMAP
  if ( padW > 0.45 ) {
    terrainBumpDhdxy = evalDualBumpGrad( uOverlayBump, vec2( ${tlX}, ${tlY} ), vWorldXZ, 0.5, dualBlend, bumpScale * 0.82, dWorldX, dWorldY, false );
  } else if ( corruptW > 0.45 ) {
    terrainBumpDhdxy = evalDualBumpGrad( uOverlayBump, vec2( ${brX}, ${brY} ), vWorldXZ, 0.26, dualBlend, bumpScale * 1.22, dWorldX, dWorldY, true );
  } else if ( ferriumW > 0.45 ) {
    terrainBumpDhdxy = evalDualBumpGrad( uOverlayBump, vec2( ${blX}, ${blY} ), vWorldXZ, 0.25, dualBlend, bumpScale * 1.15, dWorldX, dWorldY, true );
  } else if ( bioW > 0.45 ) {
    terrainBumpDhdxy = evalDualBumpGrad( uOverlayBump, vec2( ${trX}, ${trY} ), vWorldXZ, 0.28, dualBlend, bumpScale * 0.84, dWorldX, dWorldY, true );
  } else if ( rampW > 0.48 ) {
    terrainBumpDhdxy = evalDualBumpGrad( uCalmBiomeBump, vec2( ${trX}, ${trY} ), vWorldXZ, 0.22, dualBlend, bumpScale * 0.78, dWorldX, dWorldY, true );
  } else if ( ridgeW >= max( basinW, canyonW ) ) {
    if ( ridgeLeyW > 0.42 ) {
      terrainBumpDhdxy = evalDualBumpGrad( bumpMap, vec2( ${blX}, ${blY} ), vWorldXZ, 0.19, dualBlend, bumpScale * 1.12, dWorldX, dWorldY, true );
    } else {
      terrainBumpDhdxy = evalDualBumpGrad( uCalmBiomeBump, vec2( ${brX}, ${brY} ), vWorldXZ, 0.165, dualBlend, bumpScale * 0.58, dWorldX, dWorldY, true );
    }
  } else if ( canyonW >= basinW ) {
    if ( quartzW > 0.45 ) {
      terrainBumpDhdxy = evalDualBumpGrad( bumpMap, vec2( ${blX}, ${blY} ), vWorldXZ, 0.19, dualBlend, bumpScale * 1.10, dWorldX, dWorldY, true );
    } else if ( canyonSandW > 0.5 ) {
      vec2 sandBump = evalDualBumpGrad( uCalmBiomeBump, vec2( ${blX}, ${blY} ), vWorldXZ, 0.17, dualBlend, bumpScale * 0.58, dWorldX, dWorldY, true );
      vec2 gritBump = evalDualBumpGrad( bumpMap, vec2( ${trX}, ${trY} ), vWorldXZ, 0.18, dualBlend, bumpScale * 0.95, dWorldX, dWorldY, true );
      terrainBumpDhdxy = mix( sandBump, gritBump, 0.22 );
    } else {
      terrainBumpDhdxy = evalDualBumpGrad( bumpMap, vec2( ${trX}, ${trY} ), vWorldXZ, 0.18, dualBlend, bumpScale * 1.15, dWorldX, dWorldY, true );
    }
  } else {
    if ( basinCobbleW > 0.45 ) {
      terrainBumpDhdxy = evalDualBumpGrad( bumpMap, vec2( ${tlX}, ${tlY} ), vWorldXZ, 0.19, dualBlend, bumpScale * 1.06, dWorldX, dWorldY, true );
    } else if ( ashFlagstoneW > 0.45 ) {
      terrainBumpDhdxy = evalDualBumpGrad( uCalmBiomeBump, vec2( ${trX}, ${trY} ), vWorldXZ, 0.185, dualBlend, bumpScale * 0.70, dWorldX, dWorldY, true );
    } else {
      terrainBumpDhdxy = evalDualBumpGrad( uCalmBiomeBump, vec2( ${tlX}, ${tlY} ), vWorldXZ, 0.155, dualBlend, bumpScale * 0.34, dWorldX, dWorldY, true );
    }
  }
#endif

diffuseColor.rgb *= splatAlbedo;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
roughnessFactor = terrainRoughness;`
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `#include <metalnessmap_fragment>
metalnessFactor = terrainMetalness;`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#ifdef USE_BUMPMAP
  normal = perturbNormalArb( - vViewPosition, normal, terrainBumpDhdxy, faceDirection );
#endif`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
totalEmissiveRadiance += terrainEmissive;`
        );
    };

    const terrainTopMesh = new THREE.Mesh(terrainTopGeo, terrainTopMat);
    terrainTopMesh.name = 'SectorTerrainMesh';
    terrainTopMesh.castShadow = true;
    terrainTopMesh.receiveShadow = true;
    this.staticGroup.add(terrainTopMesh);

    // 2B. Stratified Cliff Walls & Diorama Skirt Mesh (biomeAtlas bottomRight with horizontal anti-tiling!)
    const cliffStrataGeo = new THREE.BufferGeometry();
    cliffStrataGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPositions, 3));
    cliffStrataGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNormals, 3));
    cliffStrataGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallColors, 3));
    cliffStrataGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUvs, 2));
    cliffStrataGeo.computeBoundingSphere();

    const cliffStrataMat = createToroidalAtlasMaterial(
      tex.biomeAtlasAlbedo,
      tex.biomeAtlasBump,
      TOROIDAL_QUAD_ORIGINS.bottomRight,
      {
        vertexColors: true,
        bumpScale: 0.062,
        roughness: 0.82,
        metalness: 0.08,
        samplingMode: 'strataHorizontal',
        cacheKey: 'cliff-strata-wall',
      }
    );

    const cliffStrataMesh = new THREE.Mesh(cliffStrataGeo, cliffStrataMat);
    cliffStrataMesh.name = 'CliffStrataMesh';
    cliffStrataMesh.castShadow = true;
    cliffStrataMesh.receiveShadow = true;
    this.staticGroup.add(cliffStrataMesh);

    // Shared PBR Facility Atlas Material for all engineered curbs, bollards, plinths & aprons
    const facilityAtlasMat = createSharedFacilityMaterial(tex);

    // Step 3: Outer Sector Geological Horizon Shelf & Towering Stratified Mesas
    this.buildOuterHorizonShelf(facilityAtlasMat);

    // Step 4: Crisp Low-Profile Textured 3D Landmark Foundation Decks & Opinionated Bevel/Curb Trim
    this.buildLandmarkApronTrim(state, facilityAtlasMat);

    // Step 5: Seamless Mitered Cliff Cornice Lips (with 90° Corner Caps + Ramp Wing-Walls), Buttresses & Talus
    this.buildCliffArchitecture(state, corners, isNearNest);

    // Step 6: Textured 3D Industrial Ramp Retaining Curbs, Bollards & Deck Treads
    this.buildRampArchitecture(state, corners, facilityAtlasMat);

    // Step 7: Dramatic 3D Escarpment Ore Craters & Organic Wild Vita-Pod Groves
    this.buildResourceProps(state, ferriumTiles, quartzTiles, vitaTiles, isNearNest);

    // Step 8: Living Frontier Grass/Scrub Ecology & Drifting Atmospheric Dust / Aether Motes
    this.buildAmbientEcologyAndMotes(state, isNearNest);
  }

  private isPropOccludedByOccupancy(state: WorldState, wx: number, wz: number): boolean {
    const ix = Math.floor(wx);
    const iz = Math.floor(wz);
    const r2 = PROP_OCCUPANCY_CLEARANCE_RADIUS * PROP_OCCUPANCY_CLEARANCE_RADIUS;
    for (let tz = iz - 1; tz <= iz + 1; tz++) {
      if (tz < 0 || tz >= MAP_SIZE) continue;
      const dz = wz < tz ? tz - wz : wz > tz + 1 ? wz - (tz + 1) : 0;
      const dz2 = dz * dz;
      if (dz2 > r2) continue;
      const rowOff = tz * MAP_SIZE;
      for (let tx = ix - 1; tx <= ix + 1; tx++) {
        if (tx < 0 || tx >= MAP_SIZE) continue;
        const idx = rowOff + tx;
        if (state.buildingGrid[idx] <= 0 && state.ghostGrid[idx] <= 0) continue;
        const dx = wx < tx ? tx - wx : wx > tx + 1 ? wx - (tx + 1) : 0;
        if (dx * dx + dz2 <= r2) {
          return true;
        }
      }
    }
    return false;
  }

  private syncResourcePropClearance(state: WorldState): void {
    let checksum = 2166136261;
    let occCount = 0;
    const bGrid = state.buildingGrid;
    const gGrid = state.ghostGrid;
    for (let i = 0; i < TOTAL_TILES; i++) {
      const hasB = bGrid[i] > 0;
      const hasG = gGrid[i] > 0;
      if (hasB || hasG) {
        const mask = (hasB ? 1 : 0) | (hasG ? 2 : 0);
        checksum = Math.imul(checksum ^ (i * 4 + mask), 16777619);
        occCount++;
      }
    }
    checksum = (checksum ^ occCount) | 0;

    if (checksum === this.lastOccupancyChecksum) {
      return;
    }
    this.lastOccupancyChecksum = checksum;

    for (let g = 0; g < this.clearableResourceGroups.length; g++) {
      const group = this.clearableResourceGroups[g];
      const instances = group.instances;
      for (let i = 0; i < instances.length; i++) {
        const inst = instances[i];
        const occluded = this.isPropOccludedByOccupancy(state, inst.wx, inst.wz);
        group.mesh.setMatrixAt(i, occluded ? this.zeroScaleMatrix : inst.baseMatrix);
      }
      group.mesh.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < this.sporeSeeds.length; i++) {
      const sp = this.sporeSeeds[i];
      sp.occluded = this.isPropOccludedByOccupancy(state, sp.wx, sp.wz);
    }

    for (let i = 0; i < this.floraSeeds.length; i++) {
      const fl = this.floraSeeds[i];
      fl.occluded = this.isPropOccludedByOccupancy(state, fl.wx, fl.wz);
    }
  }

  updateDynamicOverlays(
    state: WorldState,
    tools: ClientToolState,
    elapsedSec: number
  ): void {
    // 0. Dynamically clear 3D ore rocks/crystals, escarpments & flora within 0.62m of any belt, building or ghost
    this.syncResourcePropClearance(state);

    // 0A. Subtle crystal & bioluminescent Vita-Bulb shimmer (kept balanced so facets never blow out)
    if (this.quartzSpireMat) {
      this.quartzSpireMat.emissiveIntensity = 0.34 + 0.04 * Math.sin(elapsedSec * 2.0);
    }
    if (this.vitaBulbMat) {
      this.vitaBulbMat.emissiveIntensity = 0.47 + 0.05 * Math.sin(elapsedSec * 2.6 + 1.1);
    }

    // 0B. Animate floating Vita spore motes
    if (this.vitaSporeMesh && this.sporeSeeds.length > 0) {
      if (this.vitaSporeMat) {
        this.vitaSporeMat.opacity = 0.68 + 0.18 * Math.sin(elapsedSec * 3.2);
      }
      for (let i = 0; i < this.sporeSeeds.length; i++) {
        const sp = this.sporeSeeds[i];
        if (sp.occluded) {
          this.vitaSporeMesh.setMatrixAt(i, this.zeroScaleMatrix);
          continue;
        }
        const t = elapsedSec * sp.speed + sp.phase;
        const bobY = sp.wy + Math.sin(t) * sp.amp;
        const swayX = sp.wx + Math.cos(t * 0.75) * sp.orbit;
        const swayZ = sp.wz + Math.sin(t * 0.85) * sp.orbit;
        const pulseScale = sp.scale * (0.84 + 0.22 * Math.sin(t * 1.5));

        this.dummyObj.position.set(swayX, bobY, swayZ);
        this.dummyObj.rotation.set(t * 0.6, t * 0.9, 0);
        this.dummyObj.scale.setScalar(pulseScale);
        this.dummyObj.updateMatrix();
        this.vitaSporeMesh.setMatrixAt(i, this.dummyObj.matrix);
      }
      this.vitaSporeMesh.instanceMatrix.needsUpdate = true;
    }

    // 0C. Gentle travelling wind breeze across frontier grass & scrub (auto-hides within 0.62m of buildings/belts!)
    if (this.floraMesh && this.floraSeeds.length > 0) {
      for (let i = 0; i < this.floraSeeds.length; i++) {
        const fl = this.floraSeeds[i];
        if (fl.occluded) {
          this.floraMesh.setMatrixAt(i, this.zeroScaleMatrix);
          continue;
        }
        const wind =
          Math.sin(elapsedSec * 1.75 + fl.wx * 0.21 + fl.wz * 0.16 + fl.phase) * 0.085;
        this.dummyObj.position.set(fl.wx, fl.wy, fl.wz);
        this.dummyObj.rotation.set(wind, fl.yaw, wind * 0.6);
        this.dummyObj.scale.set(fl.scaleXZ, fl.scaleY, fl.scaleXZ);
        this.dummyObj.updateMatrix();
        this.floraMesh.setMatrixAt(i, this.dummyObj.matrix);
      }
      this.floraMesh.instanceMatrix.needsUpdate = true;
    }

    // 0D. Lazy drifting golden dust & sky-cyan Aether motes across Sector 01
    if (this.atmoMoteMesh && this.atmoMoteSeeds.length > 0) {
      if (this.atmoMoteMat) {
        this.atmoMoteMat.opacity = 0.52 + 0.12 * Math.sin(elapsedSec * 1.9);
      }
      for (let i = 0; i < this.atmoMoteSeeds.length; i++) {
        const m = this.atmoMoteSeeds[i];
        const t = elapsedSec * m.speed + m.phase;
        const px = m.wx + Math.sin(t * 0.7) * m.driftX;
        const py = m.wy + Math.sin(t * 1.1) * m.driftY;
        const pz = m.wz + Math.cos(t * 0.65) * m.driftZ;
        const sc = m.scale * (0.8 + 0.25 * Math.sin(t * 1.8));

        this.dummyObj.position.set(px, py, pz);
        this.dummyObj.rotation.set(t * 0.4, t * 0.7, 0);
        this.dummyObj.scale.setScalar(sc);
        this.dummyObj.updateMatrix();
        this.atmoMoteMesh.setMatrixAt(i, this.dummyObj.matrix);
      }
      this.atmoMoteMesh.instanceMatrix.needsUpdate = true;
    }

    const allowInteractiveOverlays = Boolean(tools.gameStarted) && !tools.inventoryOpen;

    // 1. Clean Tactical Power Coverage Overlay — ONLY visible during active gameplay when showPowerOverlay === true OR activeTool === 'relay_pylon'
    const showPower =
      allowInteractiveOverlays &&
      (tools.showPowerOverlay === true || tools.activeTool === 'relay_pylon');
    this.powerNodeCollarMesh.visible = showPower;
    this.powerNodeAuraLines.visible = showPower;
    this.powerInteriorMesh.visible = showPower;
    this.powerBorderMesh.visible = showPower;
    if (showPower) {
      this.syncPermanentPowerNodeDecals(state);
      this.syncPowerOverlayInstances(state);
      this.powerNodeCollarMat.opacity = 0.54 + 0.06 * Math.sin(elapsedSec * 2.6);
      this.powerNodeAuraMat.opacity = 0.13 + 0.03 * Math.sin(elapsedSec * 2.4);
      this.powerInteriorMat.opacity = 0.056 + 0.01 * Math.sin(elapsedSec * 2.8);
      this.powerBorderMat.opacity = 0.84 + 0.1 * Math.sin(elapsedSec * 3.2);
    }

    if (!allowInteractiveOverlays) {
      this.cursorGridLines.visible = false;
      this.singleHoverWire.visible = false;
      this.hoverSpriteRoot.visible = false;
      this.hoverPylonRoot.visible = false;
      this.hoverLogisticsRoot.visible = false;
      this.marqueeMesh.visible = false;
      this.marqueeWire.visible = false;
      this.pylonRingMesh.visible = false;
      this.pylonRingMesh.count = 0;
      this.pylonLinkMesh.visible = false;
      this.pylonLinkMesh.count = 0;
      this.hideAllBeltPreviews();
      this.previewBoxMesh.count = 0;
      this.previewBoxMesh.visible = false;
      this.previewFrameBarMesh.count = 0;
      this.previewFrameBarMesh.visible = false;
      this.previewArrowMesh.count = 0;
      this.previewArrowMesh.visible = false;
      return;
    }

    // 2. Local Footprint-Centered & Deduplicated Tactical Cursor Build Grid
    const showCursorGrid =
      (tools.activeTool !== null || tools.activeBlueprint !== null) &&
      inBounds(tools.hoverTileX, tools.hoverTileZ);
    this.cursorGridLines.visible = showCursorGrid;
    if (showCursorGrid) {
      this.updateLocalCursorGrid(state, tools, elapsedSec);
    }

    // Reset per-frame dynamic preview visibility before populating active branch
    let boxCount = 0;
    let frameBarCount = 0;
    let arrowCount = 0;
    let validBoxCount = 0;
    let invalidBoxCount = 0;
    let validArrowCount = 0;
    let invalidArrowCount = 0;
    const isDemolishTool = tools.activeTool === 'demolish';

    this.singleHoverWire.visible = false;
    this.hoverSpriteRoot.visible = false;
    this.hoverPylonRoot.visible = false;
    this.hoverLogisticsRoot.visible = false;
    this.marqueeMesh.visible = false;
    this.marqueeWire.visible = false;
    this.pylonRingMesh.visible = false;
    this.pylonLinkMesh.visible = false;

    this.hideAllBeltPreviews();
    this.beltPreviewGroup.visible = true;

    const hoverPulse = 0.5 + 0.5 * Math.sin(elapsedSec * 4.5);
    this.beltTreadTex.offset.y = -((elapsedSec * BELT_SPEED) % 1);
    this.beltPreviewValidTreadMat.opacity = 0.66 + 0.14 * hoverPulse;
    this.beltPreviewInvalidTreadMat.opacity = 0.66 + 0.14 * hoverPulse;
    this.beltPreviewValidFrameMat.opacity = 0.78 + 0.14 * hoverPulse;
    this.beltPreviewInvalidFrameMat.opacity = 0.78 + 0.14 * hoverPulse;

    const pushPreviewBox = (
      tx: number,
      tz: number,
      w: number,
      h: number,
      boxHeight: number,
      valid: boolean,
      demolishStyle = false
    ): number => {
      const groundY = this.getMaxFootprintHeight(state, tx, tz, w, h);
      if (boxCount < MAX_PREVIEW_INSTANCES) {
        this.dummyObj.position.set(tx + w * 0.5, groundY + 0.045, tz + h * 0.5);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(w, boxHeight, h);
        this.dummyObj.updateMatrix();
        this.previewBoxMesh.setMatrixAt(boxCount, this.dummyObj.matrix);
        this.previewBoxMesh.setColorAt(
          boxCount,
          valid ? this.colorValidFill : this.colorInvalidFill
        );
        boxCount++;
        if (valid) validBoxCount++;
        else invalidBoxCount++;
      }

      // Emit 4 constant-thickness (0.058m) perimeter frame bars regardless of footprint w x h
      if (frameBarCount + 4 <= MAX_PREVIEW_FRAME_BARS) {
        const barThick = 0.058;
        const spanX = w - 0.04;
        const spanZ = h - 0.04;
        const cx = tx + w * 0.5;
        const cz = tz + h * 0.5;
        const fy = groundY + 0.048;
        const rimCol = valid
          ? this.colorValidRim
          : demolishStyle
            ? this.colorDemolishRim
            : this.colorInvalidRim;

        // North bar
        this.dummyObj.position.set(cx, fy, cz - spanZ * 0.5 + barThick * 0.5);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(spanX, 1, 1);
        this.dummyObj.updateMatrix();
        this.previewFrameBarMesh.setMatrixAt(frameBarCount, this.dummyObj.matrix);
        this.previewFrameBarMesh.setColorAt(frameBarCount++, rimCol);

        // South bar
        this.dummyObj.position.set(cx, fy, cz + spanZ * 0.5 - barThick * 0.5);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(spanX, 1, 1);
        this.dummyObj.updateMatrix();
        this.previewFrameBarMesh.setMatrixAt(frameBarCount, this.dummyObj.matrix);
        this.previewFrameBarMesh.setColorAt(frameBarCount++, rimCol);

        // West bar (trimmed cleanly between North & South bars)
        const innerZ = Math.max(0.1, spanZ - barThick * 2);
        this.dummyObj.position.set(cx - spanX * 0.5 + barThick * 0.5, fy, cz);
        this.dummyObj.rotation.set(0, Math.PI * 0.5, 0);
        this.dummyObj.scale.set(innerZ, 1, 1);
        this.dummyObj.updateMatrix();
        this.previewFrameBarMesh.setMatrixAt(frameBarCount, this.dummyObj.matrix);
        this.previewFrameBarMesh.setColorAt(frameBarCount++, rimCol);

        // East bar
        this.dummyObj.position.set(cx + spanX * 0.5 - barThick * 0.5, fy, cz);
        this.dummyObj.rotation.set(0, Math.PI * 0.5, 0);
        this.dummyObj.scale.set(innerZ, 1, 1);
        this.dummyObj.updateMatrix();
        this.previewFrameBarMesh.setMatrixAt(frameBarCount, this.dummyObj.matrix);
        this.previewFrameBarMesh.setColorAt(frameBarCount++, rimCol);
      }

      return groundY;
    };

    const pushDirectionalArrow = (
      wx: number,
      wy: number,
      wz: number,
      dir: Dir,
      scale: number,
      color: THREE.Color,
      valid: boolean
    ): void => {
      if (arrowCount >= MAX_PREVIEW_INSTANCES) return;
      this.dummyObj.position.set(wx, wy, wz);
      // 0=N (-Z), 1=E (+X), 2=S (+Z), 3=W (-X)
      this.dummyObj.rotation.set(0, -dir * (Math.PI * 0.5), 0);
      this.dummyObj.scale.set(scale, scale, scale);
      this.dummyObj.updateMatrix();
      this.previewArrowMesh.setMatrixAt(arrowCount, this.dummyObj.matrix);
      this.previewArrowMesh.setColorAt(arrowCount, color);
      arrowCount++;
      if (valid) validArrowCount++;
      else invalidArrowCount++;
    };

    const pushBeltSplinePreview = (
      bx: number,
      bz: number,
      dir: Dir,
      valid: boolean,
      virtualMap?: ReadonlyMap<number, VirtualBeltEntry>,
      withArrow = true
    ): void => {
      if (this.activeBeltPreviewCount >= MAX_PREVIEW_INSTANCES) return;
      const spec = resolveBeltShapeSpec(state, bx, bz, dir, true, virtualMap);
      const geos = this.getCachedBeltPreviewGeos(spec);
      const slot = this.acquireBeltPreviewSlot(geos.treadGeo, geos.frameGeo);
      slot.treadMesh.material = valid
        ? this.beltPreviewValidTreadMat
        : this.beltPreviewInvalidTreadMat;
      slot.frameMesh.material = valid
        ? this.beltPreviewValidFrameMat
        : this.beltPreviewInvalidFrameMat;

      const baseY = terrainHeightAt(state, bx + 0.5, bz + 0.5);
      slot.root.position.set(bx + 0.5, baseY + 0.008, bz + 0.5);
      slot.root.rotation.y = dirToRotY(dir);
      slot.root.visible = true;

      if (withArrow && arrowCount < MAX_PREVIEW_INSTANCES) {
        const pose = sampleBeltSplineWorldPose(
          state,
          bx,
          bz,
          dir,
          spec,
          0.52,
          this.scratchBeltPose
        );
        const arrowPitch = Math.atan2(pose.ty, Math.max(1e-5, Math.hypot(pose.tx, pose.tz)));
        const arrowYaw = Math.atan2(-pose.tx, -pose.tz);
        const arrowRoll = -pose.rollZ;

        this.dummyObj.position.set(
          pose.wx + pose.ux * 0.175,
          pose.wy + pose.uy * 0.175,
          pose.wz + pose.uz * 0.175
        );
        this.dummyObj.rotation.set(arrowPitch, arrowYaw, arrowRoll, 'YXZ');
        this.dummyObj.scale.setScalar(0.68);
        this.dummyObj.updateMatrix();
        this.dummyObj.rotation.set(0, 0, 0, 'XYZ');
        this.previewArrowMesh.setMatrixAt(arrowCount, this.dummyObj.matrix);
        this.previewArrowMesh.setColorAt(
          arrowCount,
          valid ? this.colorCyanArrow : this.colorWarnArrow
        );
        arrowCount++;
        if (valid) validArrowCount++;
        else invalidArrowCount++;
      }
    };

    // 3. Hover & Ghost Placement Preview
    if (tools.dragBeltPath.length > 0) {
      const limit = Math.min(tools.dragBeltPath.length, MAX_PREVIEW_INSTANCES);
      this.virtualBeltMap.clear();
      for (let i = 0; i < limit; i++) {
        const node = tools.dragBeltPath[i];
        if (inBounds(node.x, node.z)) {
          this.virtualBeltMap.set(tileIdx(node.x, node.z), {
            x: node.x,
            z: node.z,
            type: 'belt',
            dir: node.dir,
          });
        }
      }
      for (let i = 0; i < limit; i++) {
        const node = tools.dragBeltPath[i];
        const check = canPlaceBuilding(state, 'belt', node.x, node.z, {
          allowReplaceBelt: true,
          ignoreGhost: true,
        });
        pushBeltSplinePreview(node.x, node.z, node.dir, check.ok, this.virtualBeltMap, true);
      }
    } else if (tools.activeBlueprint) {
      this.virtualBeltMap.clear();
      for (const entry of tools.activeBlueprint.entries) {
        let rdx = entry.dx;
        let rdz = entry.dz;
        for (let r = 0; r < tools.rotation; r++) {
          const tmp = rdx;
          rdx = -rdz;
          rdz = tmp;
        }
        const bDir = rotateDir(entry.dir, tools.rotation);
        const bx = tools.hoverTileX + rdx;
        const bz = tools.hoverTileZ + rdz;
        const def = BUILDINGS[entry.type];
        for (let dz = 0; dz < def.h; dz++) {
          for (let dx = 0; dx < def.w; dx++) {
            if (inBounds(bx + dx, bz + dz)) {
              this.virtualBeltMap.set(tileIdx(bx + dx, bz + dz), {
                x: bx,
                z: bz,
                type: entry.type,
                dir: bDir,
              });
            }
          }
        }
      }

      for (const entry of tools.activeBlueprint.entries) {
        let rdx = entry.dx;
        let rdz = entry.dz;
        for (let r = 0; r < tools.rotation; r++) {
          const tmp = rdx;
          rdx = -rdz;
          rdz = tmp;
        }
        const bDir = rotateDir(entry.dir, tools.rotation);
        const bx = tools.hoverTileX + rdx;
        const bz = tools.hoverTileZ + rdz;
        const def = BUILDINGS[entry.type];

        const unlocked = isBuildingUnlocked(state, entry.type);
        const check = unlocked
          ? canPlaceBuilding(state, entry.type, bx, bz, {
              allowReplaceBelt: true,
              ignoreGhost: def.w === 1 && def.h === 1,
            })
          : { ok: false };

        if (entry.type === 'belt') {
          pushBeltSplinePreview(bx, bz, bDir, check.ok, this.virtualBeltMap, true);
          continue;
        }

        const hgt = 0.14;
        const groundY = pushPreviewBox(bx, bz, def.w, def.h, hgt, check.ok);

        if (buildingHasDirectionalIo(entry.type)) {
          const outOffset = def.w * 0.5 + 0.28;
          pushDirectionalArrow(
            bx + def.w * 0.5 + DIR_DX[bDir] * outOffset,
            groundY + 0.18,
            bz + def.h * 0.5 + DIR_DZ[bDir] * outOffset,
            bDir,
            def.w > 1 ? 0.85 : 0.68,
            check.ok ? this.colorEmeraldArrow : this.colorWarnArrow,
            check.ok
          );
        }
      }
    } else if (tools.boxSelectStart) {
      const minX = Math.max(0, Math.min(tools.boxSelectStart.x, tools.hoverTileX));
      const maxX = Math.min(MAP_SIZE - 1, Math.max(tools.boxSelectStart.x, tools.hoverTileX));
      const minZ = Math.max(0, Math.min(tools.boxSelectStart.z, tools.hoverTileZ));
      const maxZ = Math.min(MAP_SIZE - 1, Math.max(tools.boxSelectStart.z, tools.hoverTileZ));

      const spanW = maxX - minX + 1;
      const spanH = maxZ - minZ + 1;
      const baseElevY = this.getMaxFootprintHeight(
        state,
        minX,
        minZ,
        Math.min(spanW, 24),
        Math.min(spanH, 24)
      );
      const marqueeColor = isDemolishTool ? 0xfb7185 : 0x38bdf8;

      this.marqueeMat.color.setHex(marqueeColor);
      this.marqueeMat.opacity = 0.14 + 0.05 * hoverPulse;
      this.marqueeWireMat.color.setHex(marqueeColor);

      this.marqueeMesh.position.set(minX + spanW * 0.5, baseElevY + 0.045, minZ + spanH * 0.5);
      this.marqueeMesh.scale.set(spanW, 0.85, spanH);
      this.marqueeMesh.visible = true;

      this.marqueeWire.position.copy(this.marqueeMesh.position);
      this.marqueeWire.scale.copy(this.marqueeMesh.scale);
      this.marqueeWire.visible = true;
    } else if (
      tools.activeTool &&
      tools.activeTool !== 'demolish' &&
      tools.activeTool !== 'copy_bp'
    ) {
      const bType: BuildingType = tools.activeTool;
      const def = BUILDINGS[bType];
      const tx = tools.hoverTileX;
      const tz = tools.hoverTileZ;

      let valid = isBuildingUnlocked(state, bType);
      if (valid) {
        const check = canPlaceBuilding(state, bType, tx, tz, {
          allowReplaceBelt: true,
          ignoreGhost: def.w === 1 && def.h === 1,
        });
        valid = check.ok;
      }

      if (bType === 'belt') {
        this.virtualBeltMap.clear();
        if (inBounds(tx, tz)) {
          this.virtualBeltMap.set(tileIdx(tx, tz), {
            x: tx,
            z: tz,
            type: 'belt',
            dir: tools.rotation,
          });
        }
        pushBeltSplinePreview(tx, tz, tools.rotation, valid, this.virtualBeltMap, true);
      } else {
        // Low-profile flush footprint wash + crisp 3D perimeter rim bars (`previewFrameBarMesh`)
        const plinthHeight = 0.024;
        const groundY = pushPreviewBox(tx, tz, def.w, def.h, plinthHeight, valid);
        const centerX = tx + def.w * 0.5;
        const centerZ = tz + def.h * 0.5;

        const hoverSpec: FactorioMachineSpriteSpec | undefined =
          FACTORIO_MACHINE_SPRITE_SPECS[bType];

        if (bType === 'relay_pylon') {
          this.hoverPylonFillMat.color.setHex(valid ? 0x7dd3fc : 0xfda4af);
          this.hoverPylonFillMat.opacity = 0.36 + 0.1 * hoverPulse;
          this.hoverPylonWireMat.color.setHex(valid ? 0xe0f2fe : 0xfecdd3);
          this.hoverPylonWireMat.opacity = 0.34 + 0.1 * hoverPulse;
          this.hoverPylonRoot.position.set(centerX, groundY, centerZ);
          this.hoverPylonRoot.visible = true;
          this.singleHoverWire.visible = false;
        } else if (
          bType === 'splitter' ||
          bType === 'merger' ||
          bType === 'stash_port' ||
          bType === 'belt_bridge'
        ) {
          const logGeo = this.getCachedHoverLogisticsGeo(bType);
          this.hoverLogisticsFillMesh.geometry = logGeo;
          this.hoverLogisticsWireMesh.geometry = logGeo;
          this.hoverLogisticsFillMat.color.setHex(valid ? 0x7dd3fc : 0xfda4af);
          this.hoverLogisticsFillMat.opacity = 0.4 + 0.1 * hoverPulse;
          this.hoverLogisticsWireMat.color.setHex(valid ? 0xe0f2fe : 0xfecdd3);
          this.hoverLogisticsWireMat.opacity = 0.36 + 0.1 * hoverPulse;
          this.hoverLogisticsRoot.position.set(centerX, groundY, centerZ);
          this.hoverLogisticsRoot.rotation.y =
            bType === 'belt_bridge' ? 0 : dirToRotY(tools.rotation);
          this.hoverLogisticsRoot.visible = true;
          this.singleHoverWire.visible = false;
        } else if (hoverSpec) {
          const pitchEst =
            tools.cameraMode === 'architect'
              ? (84 * Math.PI) / 180
              : (48 * Math.PI) / 180;
          const pose = computeFactorioSpritePose(hoverSpec, def.h, pitchEst);
          this.hoverSpriteMesh.geometry = this.getCachedHoverSpriteGeo(hoverSpec);
          this.hoverSpriteMat.color.setHex(valid ? 0xcffafe : 0xfecdd3);
          this.hoverSpriteMat.opacity = 1.0;
          this.hoverSpriteRoot.position.set(centerX, groundY, centerZ);
          this.hoverSpriteRoot.rotation.y = 0;
          this.hoverSpritePivot.position.set(0, pose.hingeY, pose.hingeZ);
          this.hoverSpritePivot.rotation.x = pose.tiltX;
          this.hoverSpriteRoot.visible = true;
          // CRITICAL: `previewFrameBarMesh` already renders grounded 3D cyan border bars;
          // keep `singleHoverWire` hidden so its North top wire NEVER slices across `Command Hub`!
          this.singleHoverWire.visible = false;
        } else if (def.w === 1 && def.h === 1) {
          this.singleHoverWire.position.set(centerX, groundY + 0.045, centerZ);
          this.singleHoverWire.scale.set(def.w, 0.16, def.h);
          this.singleHoverWireMat.color.copy(valid ? this.colorValidRim : this.colorInvalidRim);
          this.singleHoverWireMat.opacity = 0.82 + 0.16 * hoverPulse;
          this.singleHoverWire.visible = true;
        }

        // Crisp Grounded Directional Intake (Amber) & Output (Emerald) Port Arrows
        const rot = tools.rotation;
        const slide = 0.055 * Math.sin(elapsedSec * 5.2);
        const arrowY = groundY + 0.18;
        const outColor = valid ? this.colorEmeraldArrow : this.colorWarnArrow;
        const inColor = valid ? this.colorAmberArrow : this.colorWarnArrow;

        if (bType === 'belt_bridge') {
          pushDirectionalArrow(centerX, arrowY, centerZ - 0.66, 0, 0.72, outColor, valid);
          pushDirectionalArrow(centerX + 0.66, arrowY, centerZ, 1, 0.72, this.colorCyanArrow, valid);
        } else if (bType === 'splitter') {
          const rear = oppositeDir(rot);
          const left = rotateDir(rot, 3);
          const right = rotateDir(rot, 1);
          pushDirectionalArrow(
            centerX + DIR_DX[rear] * (0.72 - slide),
            arrowY,
            centerZ + DIR_DZ[rear] * (0.72 - slide),
            rot,
            0.68,
            inColor,
            valid
          );
          for (const outD of [rot, left, right]) {
            pushDirectionalArrow(
              centerX + DIR_DX[outD] * (0.68 + slide),
              arrowY,
              centerZ + DIR_DZ[outD] * (0.68 + slide),
              outD,
              0.68,
              outColor,
              valid
            );
          }
        } else if (bType === 'merger') {
          const rear = oppositeDir(rot);
          const left = rotateDir(rot, 3);
          const right = rotateDir(rot, 1);
          for (const inD of [rear, left, right]) {
            pushDirectionalArrow(
              centerX + DIR_DX[inD] * (0.72 - slide),
              arrowY,
              centerZ + DIR_DZ[inD] * (0.72 - slide),
              oppositeDir(inD),
              0.66,
              inColor,
              valid
            );
          }
          pushDirectionalArrow(
            centerX + DIR_DX[rot] * (0.68 + slide),
            arrowY,
            centerZ + DIR_DZ[rot] * (0.68 + slide),
            rot,
            0.74,
            outColor,
            valid
          );
        } else if (bType === 'stash_port') {
          pushDirectionalArrow(
            centerX + DIR_DX[rot] * (0.68 + slide),
            arrowY,
            centerZ + DIR_DZ[rot] * (0.68 + slide),
            rot,
            0.76,
            valid ? this.colorCyanArrow : this.colorWarnArrow,
            valid
          );
        } else if (buildingHasDirectionalIo(bType)) {
          const frontDist = def.w * 0.5 + 0.36 + slide;
          if (bType !== 'thermal_bank') {
            pushDirectionalArrow(
              centerX + DIR_DX[rot] * frontDist,
              arrowY,
              centerZ + DIR_DZ[rot] * frontDist,
              rot,
              def.w > 1 ? 0.96 : 0.78,
              outColor,
              valid
            );
          }
          if (bType !== 'mining_rig') {
            const rear = oppositeDir(rot);
            const rearDist = def.w * 0.5 + 0.42 - slide;
            pushDirectionalArrow(
              centerX + DIR_DX[rear] * rearDist,
              arrowY,
              centerZ + DIR_DZ[rear] * rearDist,
              rot,
              def.w > 1 ? 0.88 : 0.72,
              inColor,
              valid
            );
          }
        }

        // Relay Pylon: crisp 3D ground coverage ring + overhead catenary link preview
        if (bType === 'relay_pylon') {
          this.updatePylonPreviewRingAndLinks(state, tx + 0.5, tz + 0.5, valid, hoverPulse);
        }
      }
    } else if (isDemolishTool) {
      const tx = tools.hoverTileX;
      const tz = tools.hoverTileZ;
      if (inBounds(tx, tz)) {
        const idx = tileIdx(tx, tz);
        const bId = state.buildingGrid[idx];
        const gId = state.ghostGrid[idx];
        const target = bId > 0 ? state.buildings[bId] : gId > 0 ? state.ghosts[gId] : null;
        if (target && target.type === 'belt') {
          pushBeltSplinePreview(target.x, target.z, target.dir, false, undefined, false);
        } else if (target) {
          pushPreviewBox(target.x, target.z, target.w, target.h, 0.9, false, true);
        } else {
          pushPreviewBox(tx, tz, 1, 1, 0.22, false, true);
        }
      }
    }

    // Flush instanced preview buffers
    this.previewBoxMesh.count = boxCount;
    this.previewBoxMesh.visible = boxCount > 0;
    if (boxCount > 0) {
      this.previewBoxMesh.instanceMatrix.needsUpdate = true;
      if (this.previewBoxMesh.instanceColor) {
        this.previewBoxMesh.instanceColor.needsUpdate = true;
      }
      this.previewBoxMat.opacity = isDemolishTool
        ? 0.18 + 0.06 * hoverPulse
        : 0.075 + 0.03 * hoverPulse;
    }

    this.previewFrameBarMesh.count = frameBarCount;
    this.previewFrameBarMesh.visible = frameBarCount > 0;
    if (frameBarCount > 0) {
      this.previewFrameBarMesh.instanceMatrix.needsUpdate = true;
      if (this.previewFrameBarMesh.instanceColor) {
        this.previewFrameBarMesh.instanceColor.needsUpdate = true;
      }
      if (isDemolishTool) {
        this.previewFrameMat.emissive.setHex(0xe11d48);
        this.previewFrameMat.emissiveIntensity = 0.56 + 0.2 * hoverPulse;
      } else if (invalidBoxCount > 0 && validBoxCount === 0) {
        this.previewFrameMat.emissive.setHex(0xd97706);
        this.previewFrameMat.emissiveIntensity = 0.44 + 0.16 * hoverPulse;
      } else if (validBoxCount > 0 && invalidBoxCount === 0) {
        this.previewFrameMat.emissive.setHex(0x0ea5e9);
        this.previewFrameMat.emissiveIntensity = 0.4 + 0.14 * hoverPulse;
      } else {
        this.previewFrameMat.emissive.setHex(0x334155);
        this.previewFrameMat.emissiveIntensity = 0.32;
      }
    }

    this.previewArrowMesh.count = arrowCount;
    this.previewArrowMesh.visible = arrowCount > 0;
    if (arrowCount > 0) {
      this.previewArrowMesh.instanceMatrix.needsUpdate = true;
      if (this.previewArrowMesh.instanceColor) {
        this.previewArrowMesh.instanceColor.needsUpdate = true;
      }
      if (invalidArrowCount === 0) {
        this.previewArrowMat.emissive.setHex(0x0d9488);
        this.previewArrowMat.emissiveIntensity = 0.52 + 0.2 * hoverPulse;
      } else if (validArrowCount === 0) {
        this.previewArrowMat.emissive.setHex(0xe11d48);
        this.previewArrowMat.emissiveIntensity = 0.52 + 0.2 * hoverPulse;
      } else {
        this.previewArrowMat.emissive.setHex(0x1e293b);
        this.previewArrowMat.emissiveIntensity = 0.32;
      }
    }
  }

  private hideAllBeltPreviews(): void {
    for (let i = 0; i < this.beltPreviewSlots.length; i++) {
      this.beltPreviewSlots[i].root.visible = false;
    }
    this.activeBeltPreviewCount = 0;
    this.beltPreviewGroup.visible = false;
  }

  private getCachedHoverSpriteGeo(spec: FactorioMachineSpriteSpec): THREE.BufferGeometry {
    let geo = this.hoverSpriteGeoCache.get(spec.spriteId);
    if (!geo) {
      geo = createFactorioSpriteQuadGeometry(spec);
      this.hoverSpriteGeoCache.set(spec.spriteId, geo);
    }
    return geo;
  }

  private getCachedHoverLogisticsGeo(
    type: 'splitter' | 'merger' | 'stash_port' | 'belt_bridge'
  ): THREE.BufferGeometry {
    let geo = this.hoverLogisticsGeoCache.get(type);
    if (!geo) {
      geo = createLogistics3DPreviewGeometry(type);
      this.hoverLogisticsGeoCache.set(type, geo);
    }
    return geo;
  }

  private getCachedBeltPreviewGeos(spec: BeltShapeSpec): {
    treadGeo: THREE.BufferGeometry;
    frameGeo: THREE.BufferGeometry;
  } {
    let entry = this.beltPreviewGeoCache.get(spec.key);
    if (!entry) {
      entry = createBeltSplineGeometries(spec);
      this.beltPreviewGeoCache.set(spec.key, entry);
    }
    return entry;
  }

  private acquireBeltPreviewSlot(
    treadGeo: THREE.BufferGeometry,
    frameGeo: THREE.BufferGeometry
  ): BeltPreviewSlot {
    const idx = this.activeBeltPreviewCount++;
    if (idx < this.beltPreviewSlots.length) {
      const existing = this.beltPreviewSlots[idx];
      existing.treadMesh.geometry = treadGeo;
      existing.frameMesh.geometry = frameGeo;
      return existing;
    }
    const root = new THREE.Group();
    const treadMesh = new THREE.Mesh(treadGeo, this.beltPreviewValidTreadMat);
    treadMesh.renderOrder = 4;
    const frameMesh = new THREE.Mesh(frameGeo, this.beltPreviewValidFrameMat);
    frameMesh.renderOrder = 5;
    root.add(treadMesh, frameMesh);
    this.beltPreviewGroup.add(root);
    const slot: BeltPreviewSlot = { root, treadMesh, frameMesh };
    this.beltPreviewSlots.push(slot);
    return slot;
  }

  /**
   * Builds a natural textured outer geological horizon floor, stepped diorama plinth,
   * and grand stratified outer mesas rising proudly (+3.2..+8.5m above y=0) around [0..160].
   */
  private buildOuterHorizonShelf(facilityAtlasMat: THREE.MeshStandardMaterial): void {
    const tex = getWorldTextures();

    // 1. Gritty dark earth outer sector floor plane at y = -2.42 sampled via dual-scale calmBiomeAtlas
    const shelfSpan = 680;
    const shelfGeo = new THREE.PlaneGeometry(shelfSpan, shelfSpan, 1, 1);
    shelfGeo.rotateX(-Math.PI * 0.5);
    const uvAttr = shelfGeo.getAttribute('uv') as THREE.BufferAttribute;
    const uvRepeats = shelfSpan * 0.13;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) * uvRepeats, uvAttr.getY(i) * uvRepeats);
    }

    const shelfMat = createToroidalAtlasMaterial(
      tex.calmBiomeAtlasAlbedo,
      tex.calmBiomeAtlasBump,
      TOROIDAL_QUAD_ORIGINS.topLeft,
      {
        color: 0x4d453b,
        bumpScale: 0.024,
        roughness: 0.94,
        metalness: 0.04,
        samplingMode: 'dualRotated',
        cacheKey: 'outer-basin-calm-silt',
      }
    );
    const shelfMesh = new THREE.Mesh(shelfGeo, shelfMat);
    shelfMesh.position.set(MAP_SIZE * 0.5, DIORAMA_SKIRT_Y - 0.02, MAP_SIZE * 0.5);
    shelfMesh.receiveShadow = true;
    this.staticGroup.add(shelfMesh);

    // 2. Stepped industrial diorama foundation plinth framing [0..160, 0..160] mapped into facility_atlas
    const plinthParts: THREE.BufferGeometry[] = [];
    const rimW = 0.95;
    const rimH = 0.36;
    const bayStep = 4;

    for (let x = 0; x < MAP_SIZE; x += bayStep) {
      const nBay = createUvBoxGeometry(bayStep, rimH, rimW, {
        py: 'brass_instrument_trim',
        nz: 'slate_armor',
        pz: 'highvolt_carbon',
        all: 'highvolt_carbon',
      });
      nBay.translate(x + bayStep * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, -rimW * 0.5);
      plinthParts.push(nBay);

      const sBay = createUvBoxGeometry(bayStep, rimH, rimW, {
        py: 'brass_instrument_trim',
        pz: 'slate_armor',
        nz: 'highvolt_carbon',
        all: 'highvolt_carbon',
      });
      sBay.translate(x + bayStep * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, MAP_SIZE + rimW * 0.5);
      plinthParts.push(sBay);
    }

    for (let z = 0; z < MAP_SIZE; z += bayStep) {
      const wBay = createUvBoxGeometry(rimW, rimH, bayStep, {
        py: 'brass_instrument_trim',
        nx: 'slate_armor',
        px: 'highvolt_carbon',
        all: 'highvolt_carbon',
      });
      wBay.translate(-rimW * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, z + bayStep * 0.5);
      plinthParts.push(wBay);

      const eBay = createUvBoxGeometry(rimW, rimH, bayStep, {
        py: 'brass_instrument_trim',
        px: 'slate_armor',
        nx: 'highvolt_carbon',
        all: 'highvolt_carbon',
      });
      eBay.translate(MAP_SIZE + rimW * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, z + bayStep * 0.5);
      plinthParts.push(eBay);
    }

    // 4 corner hazard & carbon monument plinth blocks
    for (const [cx, cz] of [
      [-rimW * 0.5, -rimW * 0.5],
      [MAP_SIZE + rimW * 0.5, -rimW * 0.5],
      [MAP_SIZE + rimW * 0.5, MAP_SIZE + rimW * 0.5],
      [-rimW * 0.5, MAP_SIZE + rimW * 0.5],
    ]) {
      const cBlock = createUvBoxGeometry(rimW * 1.06, rimH + 0.05, rimW * 1.06, {
        py: 'hazard_bumper',
        all: 'highvolt_carbon',
      });
      cBlock.translate(cx, DIORAMA_SKIRT_Y + (rimH + 0.05) * 0.5, cz);
      plinthParts.push(cBlock);
    }

    const plinthGeo = mergeNonIndexedGeometries(plinthParts);
    const plinthMesh = new THREE.Mesh(plinthGeo, facilityAtlasMat);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    this.staticGroup.add(plinthMesh);

    // 3. Towering stratified outer canyon mesas & buttes around [0..160, 0..160]
    const mesaParts: THREE.BufferGeometry[] = [];
    const mainTier = new THREE.CylinderGeometry(0.78, 1.28, 1.0, 7);
    mainTier.translate(0, 0.5, 0);
    mesaParts.push(mainTier);

    const shoulderTier = new THREE.CylinderGeometry(0.56, 0.92, 0.68, 6);
    shoulderTier.translate(0.52, 0.34, 0.22);
    mesaParts.push(shoulderTier);

    const mesaGeo = mergeNonIndexedGeometries(mesaParts);
    const mPos = mesaGeo.getAttribute('position') as THREE.BufferAttribute;
    const mNorm = mesaGeo.getAttribute('normal') as THREE.BufferAttribute;
    const mUvs = new Float32Array(mPos.count * 2);
    for (let i = 0; i < mPos.count; i++) {
      const px = mPos.getX(i);
      const py = mPos.getY(i);
      const pz = mPos.getZ(i);
      if (mNorm.getY(i) > 0.75) {
        mUvs[i * 2] = px * 0.6;
        mUvs[i * 2 + 1] = 0.94 + pz * 0.04;
      } else {
        const ang = Math.atan2(pz, px) / (Math.PI * 2);
        mUvs[i * 2] = ang * 3.0;
        mUvs[i * 2 + 1] = 0.12 + py * 0.84;
      }
    }
    mesaGeo.setAttribute('uv', new THREE.BufferAttribute(mUvs, 2));

    const mesaMat = createToroidalAtlasMaterial(
      tex.biomeAtlasAlbedo,
      tex.biomeAtlasBump,
      TOROIDAL_QUAD_ORIGINS.bottomRight,
      {
        bumpScale: 0.052,
        roughness: 0.88,
        metalness: 0.08,
        flatShading: true,
        samplingMode: 'strataHorizontal',
        cacheKey: 'outer-mesa-strata',
      }
    );

    const mesaCount = 64;
    const mesaInst = new THREE.InstancedMesh(mesaGeo, mesaMat, mesaCount);
    mesaInst.castShadow = true;
    mesaInst.receiveShadow = true;
    mesaInst.setColorAt(0, new THREE.Color(0xffffff));

    const half = MAP_SIZE * 0.5;
    for (let i = 0; i < mesaCount; i++) {
      const h1 = tileHash2(i, 7, 307);
      const h2 = tileHash2(i, 19, 613);
      const h3 = tileHash2(i, 31, 919);
      const angle = (i / mesaCount) * Math.PI * 2 + (h1 - 0.5) * 0.1;
      const chebRadius = half + 18 + h2 * 32;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const maxAbs = Math.max(Math.abs(cosA), Math.abs(sinA));
      const mx = half + (cosA / maxAbs) * chebRadius;
      const mz = half + (sinA / maxAbs) * chebRadius;

      const sx = 7.5 + h1 * 9.5;
      const sz = 6.5 + h2 * 8.5;
      const topAboveZero = 3.2 + h3 * 5.6;
      const totalH = topAboveZero - DIORAMA_SKIRT_Y;

      this.dummyObj.position.set(mx, DIORAMA_SKIRT_Y - 0.05, mz);
      this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
      this.dummyObj.scale.set(sx, totalH, sz);
      this.dummyObj.updateMatrix();
      mesaInst.setMatrixAt(i, this.dummyObj.matrix);

      if (mz < 68 && mx > 96) {
        this.scratchColor.setRGB(0.58, 0.56, 0.62);
      } else if (mz < 78) {
        this.scratchColor.setRGB(0.82, 0.64, 0.5);
      } else {
        this.scratchColor.setRGB(0.62, 0.56, 0.49);
      }
      mesaInst.setColorAt(i, this.scratchColor);
    }
    mesaInst.instanceMatrix.needsUpdate = true;
    if (mesaInst.instanceColor) mesaInst.instanceColor.needsUpdate = true;
    this.staticGroup.add(mesaInst);
  }

  /**
   * Builds crisp low-profile (y = padY + 0.014) 3D Endfield architectural plaza decks sampled from
   * `overlayAtlas` (`endfield_apron`) + opinionated division-styled bevel curbing, inner brass/ivory
   * trim inlays, cardinal energy approach guides, and low-profile octagonal corner bollards.
   */
  private buildLandmarkApronTrim(
    state: WorldState,
    facilityAtlasMat: THREE.MeshStandardMaterial
  ): void {
    const tex = getWorldTextures();

    const deckParts: THREE.BufferGeometry[] = [];
    const trimParts: THREE.BufferGeometry[] = [];
    const amberGlowParts: THREE.BufferGeometry[] = [];

    for (const pad of LANDMARK_PADS) {
      const cx = Math.floor((pad.coreXMin + pad.coreXMax) * 0.5);
      const cz = Math.floor((pad.coreZMin + pad.coreZMax) * 0.5);
      if (!inBounds(cx, cz)) continue;

      const isAmber = pad.accentHex === 0xf59e0b;
      const isSpire = pad.accentHex === 0x7dd3fc;
      const padY = state.elevations[tileIdx(cx, cz)] * ELEVATION_HEIGHT;
      const x0 = pad.xMin;
      const x1 = pad.xMax + 1;
      const z0 = pad.zMin;
      const z1 = pad.zMax + 1;
      const w = x1 - x0;
      const h = z1 - z0;
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;

      const curbTopCell = isSpire ? 'gold_quantum' : 'ivory_clean_trim';
      const curbOuterCell = isAmber
        ? 'foundry_corten'
        : isSpire
          ? 'highvolt_carbon'
          : 'endfield_ivory';
      const curbInnerCell = isAmber
        ? 'corten_warm_plate'
        : isSpire
          ? 'ivory_clean_trim'
          : 'highvolt_carbon';
      const innerBevelCell = isSpire ? 'ivory_clean_trim' : 'brass_instrument_trim';

      // 1. Low-profile 3D architectural Endfield apron slab (`endfield_apron` topLeft of overlayAtlas)
      const trimThick = 0.17;
      const deckW = w - trimThick * 2;
      const deckH = h - trimThick * 2;
      const slabH = 0.044;
      const deckSlab = new THREE.BoxGeometry(deckW, slabH, deckH);
      deckSlab.translate(midX, padY + 0.014 - slabH * 0.5, midZ);
      const sPos = deckSlab.getAttribute('position') as THREE.BufferAttribute;
      const sUv = deckSlab.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < sPos.count; i++) {
        sUv.setXY(i, sPos.getX(i) * 0.5, sPos.getZ(i) * 0.5);
      }
      deckParts.push(deckSlab);

      // 2. Modular 1m beveled perimeter curbing + recessed inner brass/ivory inlay strip
      const curbTop = padY + 0.024;
      const curbDepth = 0.058;
      const curbCenterY = curbTop - curbDepth * 0.5;
      const bevelW = 0.055;

      for (let ix = 0; ix < w; ix++) {
        const nSeg = createUvBoxGeometry(1.0, curbDepth, trimThick, {
          py: curbTopCell,
          nz: curbOuterCell,
          pz: curbInnerCell,
          all: curbOuterCell,
        });
        nSeg.translate(x0 + ix + 0.5, curbCenterY, z0 + trimThick * 0.5);
        trimParts.push(nSeg);

        const sSeg = createUvBoxGeometry(1.0, curbDepth, trimThick, {
          py: curbTopCell,
          pz: curbOuterCell,
          nz: curbInnerCell,
          all: curbOuterCell,
        });
        sSeg.translate(x0 + ix + 0.5, curbCenterY, z1 - trimThick * 0.5);
        trimParts.push(sSeg);
      }

      // Inner chamfered framing strips along North & South deck edges
      const nBevel = createUvBoxGeometry(deckW, 0.008, bevelW, innerBevelCell);
      nBevel.translate(midX, padY + 0.016, z0 + trimThick + bevelW * 0.5);
      trimParts.push(nBevel);

      const sBevel = createUvBoxGeometry(deckW, 0.008, bevelW, innerBevelCell);
      sBevel.translate(midX, padY + 0.016, z1 - trimThick - bevelW * 0.5);
      trimParts.push(sBevel);

      const innerSpanZ = h - trimThick * 2;
      const zSteps = Math.max(1, Math.round(innerSpanZ));
      const zStepLen = innerSpanZ / zSteps;
      for (let iz = 0; iz < zSteps; iz++) {
        const zPos = z0 + trimThick + (iz + 0.5) * zStepLen;
        const wSeg = createUvBoxGeometry(trimThick, curbDepth, zStepLen, {
          py: curbTopCell,
          nx: curbOuterCell,
          px: curbInnerCell,
          all: curbOuterCell,
        });
        wSeg.translate(x0 + trimThick * 0.5, curbCenterY, zPos);
        trimParts.push(wSeg);

        const eSeg = createUvBoxGeometry(trimThick, curbDepth, zStepLen, {
          py: curbTopCell,
          px: curbOuterCell,
          nx: curbInnerCell,
          all: curbOuterCell,
        });
        eSeg.translate(x1 - trimThick * 0.5, curbCenterY, zPos);
        trimParts.push(eSeg);
      }

      // Inner chamfered framing strips along West & East deck edges
      const weBevelLen = Math.max(0.2, deckH - bevelW * 2);
      const wBevel = createUvBoxGeometry(bevelW, 0.008, weBevelLen, innerBevelCell);
      wBevel.translate(x0 + trimThick + bevelW * 0.5, padY + 0.016, midZ);
      trimParts.push(wBevel);

      const eBevel = createUvBoxGeometry(bevelW, 0.008, weBevelLen, innerBevelCell);
      eBevel.translate(x1 - trimThick - bevelW * 0.5, padY + 0.016, midZ);
      trimParts.push(eBevel);

      // 3. Mitered L-angle corner brackets + compact octagonal Endfield corner bollards at outer vertices
      const cornerPlateCell = isAmber
        ? 'corten_warm_plate'
        : isSpire
          ? 'gold_quantum'
          : 'endfield_ivory';
      const bollardShaftCell = isAmber
        ? 'foundry_corten'
        : isSpire
          ? 'gold_quantum'
          : 'endfield_ivory';
      const bollardCapCell = isAmber
        ? 'brass_instrument_trim'
        : isSpire
          ? 'ivory_clean_trim'
          : 'gold_quantum';

      const cornerSpecs: Array<[number, number, number, number]> = [
        [x0, z0, 1, 1],
        [x1, z0, -1, 1],
        [x1, z1, -1, -1],
        [x0, z1, 1, -1],
      ];
      for (const [kx, kz, sxDir, szDir] of cornerSpecs) {
        const legA = createUvBoxGeometry(0.56, 0.012, 0.18, {
          py: cornerPlateCell,
          all: curbOuterCell,
        });
        legA.translate(kx + sxDir * 0.28, padY + 0.025, kz + szDir * 0.09);
        trimParts.push(legA);

        const legB = createUvBoxGeometry(0.18, 0.012, 0.38, {
          py: cornerPlateCell,
          all: curbOuterCell,
        });
        legB.translate(kx + sxDir * 0.09, padY + 0.025, kz + szDir * 0.29);
        trimParts.push(legB);

        // Low-profile octagonal architectural corner marker bollard seated right on the outer vertex
        const bx = kx + sxDir * 0.09;
        const bz = kz + szDir * 0.09;

        const bBase = createUvCylinderGeometry(
          0.096,
          0.108,
          0.06,
          8,
          'highvolt_carbon',
          bollardCapCell,
          false,
          2
        );
        bBase.translate(bx, padY + 0.05, bz);
        trimParts.push(bBase);

        const bShaft = createUvCylinderGeometry(
          0.076,
          0.084,
          0.13,
          8,
          bollardShaftCell,
          'ivory_clean_trim',
          false,
          2
        );
        bShaft.translate(bx, padY + 0.145, bz);
        trimParts.push(bShaft);

        if (isAmber) {
          const bGlow = new THREE.CylinderGeometry(0.078, 0.078, 0.048, 8);
          bGlow.translate(bx, padY + 0.234, bz);
          amberGlowParts.push(bGlow);

          const cornerPip = new THREE.BoxGeometry(0.13, 0.008, 0.13);
          cornerPip.translate(kx + sxDir * 0.25, padY + 0.022, kz + szDir * 0.25);
          amberGlowParts.push(cornerPip);
        } else {
          const bGlow = createUvCylinderGeometry(
            0.078,
            0.078,
            0.048,
            8,
            'aether_conduit',
            bollardCapCell,
            false,
            2
          );
          bGlow.translate(bx, padY + 0.234, bz);
          trimParts.push(bGlow);

          const cornerPip = createUvBoxGeometry(0.13, 0.008, 0.13, {
            py: 'aether_conduit',
            all: 'gold_quantum',
          });
          cornerPip.translate(kx + sxDir * 0.25, padY + 0.022, kz + szDir * 0.25);
          trimParts.push(cornerPip);
        }

        const bCap = createUvCylinderGeometry(
          0.06,
          0.082,
          0.038,
          8,
          bollardCapCell,
          'ivory_clean_trim',
          false,
          2
        );
        bCap.translate(bx, padY + 0.277, bz);
        trimParts.push(bCap);
      }

      // 4. Flush cardinal logistics approach guide inlays framed in ivory/gold/corten plates
      const ticks4: Array<[number, number, number, number, number]> = [
        [midX, z0 + 0.31, 1.44, 0.12, 1],
        [midX, z1 - 0.31, 1.44, 0.12, 1],
        [x0 + 0.31, midZ, 0.12, 1.44, 0],
        [x1 - 0.31, midZ, 0.12, 1.44, 0],
      ];
      for (const [tx, tz, tw, td, qRot] of ticks4) {
        const framePad = createUvBoxGeometry(tw + 0.12, 0.006, td + 0.08, {
          py: cornerPlateCell,
          all: 'highvolt_carbon',
        });
        framePad.translate(tx, padY + 0.015, tz);
        trimParts.push(framePad);

        if (isAmber) {
          const guide = new THREE.BoxGeometry(tw, 0.008, td);
          guide.translate(tx, padY + 0.018, tz);
          amberGlowParts.push(guide);
        } else {
          const guide = createUvBoxGeometry(
            tw,
            0.008,
            td,
            { py: 'aether_conduit', all: 'gold_quantum' },
            qRot
          );
          guide.translate(tx, padY + 0.018, tz);
          trimParts.push(guide);
        }
      }
    }

    if (deckParts.length > 0) {
      const deckGeo = mergeNonIndexedGeometries(deckParts);
      const deckMat = createToroidalAtlasMaterial(
        tex.overlayAtlasAlbedo,
        tex.overlayAtlasBump,
        TOROIDAL_QUAD_ORIGINS.topLeft,
        {
          bumpScale: 0.042,
          roughness: 0.64,
          metalness: 0.28,
          cacheKey: 'landmark-pad-endfield-apron',
        }
      );
      const deckMesh = new THREE.Mesh(deckGeo, deckMat);
      deckMesh.receiveShadow = true;
      this.staticGroup.add(deckMesh);
    }

    if (trimParts.length > 0) {
      const trimGeo = mergeNonIndexedGeometries(trimParts);
      const trimMesh = new THREE.Mesh(trimGeo, facilityAtlasMat);
      trimMesh.castShadow = true;
      trimMesh.receiveShadow = true;
      this.staticGroup.add(trimMesh);
    }

    if (amberGlowParts.length > 0) {
      const amberGeo = mergeNonIndexedGeometries(amberGlowParts);
      const amberMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xd97706,
        emissiveIntensity: 0.7,
        roughness: 0.28,
        metalness: 0.25,
      });
      this.staticGroup.add(new THREE.Mesh(amberGeo, amberMat));
    }
  }

  /**
   * Builds continuous seamless cliff rim cornices (with dedicated 90° convex corner caps,
   * clamped multi-tier overhangs, and tapered wing-wall lips alongside ramps!), plus
   * textured hexagonal basalt buttresses & cliff-toe talus boulders.
   */
  private buildCliffArchitecture(
    state: WorldState,
    corners: Float32Array,
    isNearNest: (wx: number, wz: number, r?: number) => boolean
  ): void {
    const tex = getWorldTextures();

    const rimPositions: number[] = [];
    const rimNormals: number[] = [];
    const rimColors: number[] = [];
    const rimUvs: number[] = [];

    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const e1 = new THREE.Vector3();
    const e2 = new THREE.Vector3();
    const fn = new THREE.Vector3();

    type RimProfile = Array<[number, number, number]>; // 5 points [x, y, z]

    const buildRimProfile = (
      px: number,
      py: number,
      pz: number,
      ox: number,
      oz: number,
      drop: number
    ): RimProfile => {
      // Smooth continuous world-space variation -> ZERO 1m step seams!
      const wave =
        0.96 +
        0.07 * Math.sin(px * 0.44 + pz * 0.38) +
        0.04 * Math.cos(px * 0.87 - pz * 0.69);
      const taper = THREE.MathUtils.clamp((drop - 0.14) / 0.62, 0, 1);
      const s = taper * wave;
      // Clamp overhang & skirt drop at multi-tier / shallow transitions
      const outNose = Math.min(0.135 * s, drop * 0.22);
      const noseDrop = Math.min(0.052 * s, drop * 0.2);
      const skirtDrop = Math.min(0.2 * s, drop * 0.42);

      return [
        [px - ox * 0.13 * s, py - 0.003, pz - oz * 0.13 * s],
        [px - ox * 0.025 * s, py + 0.052 * s, pz - oz * 0.025 * s],
        [px + ox * (outNose * 0.66), py + 0.038 * s, pz + oz * (outNose * 0.66)],
        [px + ox * outNose, py - noseDrop, pz + oz * outNose],
        [px - ox * 0.008, py - skirtDrop, pz - oz * 0.008],
      ];
    };

    const pushRimTri = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      colTop: THREE.Color,
      colBot: THREE.Color,
      bIsBot: boolean,
      cIsBot: boolean
    ): void => {
      vA.set(a[0], a[1], a[2]);
      vB.set(b[0], b[1], b[2]);
      vC.set(c[0], c[1], c[2]);
      e1.subVectors(vB, vA);
      e2.subVectors(vC, vA);
      fn.crossVectors(e1, e2);
      if (fn.lengthSq() < 1e-12) return;
      fn.normalize();

      const ca = colTop;
      const cb = bIsBot ? colBot : colTop;
      const cc = cIsBot ? colBot : colTop;

      rimPositions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      rimNormals.push(fn.x, fn.y, fn.z, fn.x, fn.y, fn.z, fn.x, fn.y, fn.z);
      rimColors.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
      rimUvs.push(
        (a[0] + a[2]) * 0.25,
        0.92,
        (b[0] + b[2]) * 0.25,
        bIsBot ? 0.84 : 0.92,
        (c[0] + c[2]) * 0.25,
        cIsBot ? 0.84 : 0.92
      );
    };

    const rimTopCol = new THREE.Color();
    const rimBotCol = new THREE.Color();

    const emitRimStrip = (profL: RimProfile, profR: RimProfile, elev: number): void => {
      const mx = (profL[1][0] + profR[1][0]) * 0.5;
      const mz = (profL[1][2] + profR[1][2]) * 0.5;
      const gentle = 0.03 * Math.sin(mx * 0.23 - mz * 0.19);

      if (elev >= 2) {
        // Anomaly Ridge cliff lip: crisp frosted alpine slate top -> warm iron-sienna underside
        rimTopCol.setRGB(1.02 + gentle, 1.08 + gentle, 1.16);
        rimBotCol.setRGB(0.94, 0.78, 0.68);
      } else if (elev === 1) {
        // Canyon -> Basin cliff lip: crisp sunlit rim -> cool basaltic slate underside
        rimTopCol.setRGB(1.05 + gentle, 1.03 + gentle, 1.05);
        rimBotCol.setRGB(0.74, 0.8, 0.9);
      } else {
        rimTopCol.setRGB(0.9 + gentle, 0.95 + gentle, 1.02);
        rimBotCol.setRGB(0.66, 0.72, 0.82);
      }

      for (let k = 0; k < 4; k++) {
        const isLowerBand = k >= 2;
        pushRimTri(profL[k], profL[k + 1], profR[k + 1], rimTopCol, rimBotCol, isLowerBand, isLowerBand);
        pushRimTri(profL[k], profR[k + 1], profR[k], rimTopCol, rimBotCol, isLowerBand, false);
      }
    };

    interface InteriorCliffSeg {
      wx: number;
      wz: number;
      yaw: number;
      drop: number;
      botY: number;
      elev: number;
      nbClearForTalus: boolean;
      hash: number;
      hash2: number;
      isCornerChamfer?: boolean;
    }
    const interiorSegs: InteriorCliffSeg[] = [];

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        if (state.ramps[idx] === 1) continue;

        const elev = state.elevations[idx];
        const cBase = idx * 4;
        const hNW = corners[cBase];
        const hNE = corners[cBase + 1];
        const hSE = corners[cBase + 2];
        const hSW = corners[cBase + 3];

        // Evaluate drops on all 4 edges (including alongside sloped ramps where drop > 0.18!)
        const nbN = z > 0 ? tileIdx(x, z - 1) : -1;
        const botN_NE = nbN >= 0 ? corners[nbN * 4 + 2] : DIORAMA_SKIRT_Y;
        const botN_NW = nbN >= 0 ? corners[nbN * 4 + 3] : DIORAMA_SKIRT_Y;
        const dN_L = hNE - botN_NE;
        const dN_R = hNW - botN_NW;
        const hasNorthLip = Math.max(dN_L, dN_R) > 0.18;

        const nbS = z < MAP_SIZE - 1 ? tileIdx(x, z + 1) : -1;
        const botS_SW = nbS >= 0 ? corners[nbS * 4] : DIORAMA_SKIRT_Y;
        const botS_SE = nbS >= 0 ? corners[nbS * 4 + 1] : DIORAMA_SKIRT_Y;
        const dS_L = hSW - botS_SW;
        const dS_R = hSE - botS_SE;
        const hasSouthLip = Math.max(dS_L, dS_R) > 0.18;

        const nbE = x < MAP_SIZE - 1 ? tileIdx(x + 1, z) : -1;
        const botE_SE = nbE >= 0 ? corners[nbE * 4 + 3] : DIORAMA_SKIRT_Y;
        const botE_NE = nbE >= 0 ? corners[nbE * 4] : DIORAMA_SKIRT_Y;
        const dE_L = hSE - botE_SE;
        const dE_R = hNE - botE_NE;
        const hasEastLip = Math.max(dE_L, dE_R) > 0.18;

        const nbW = x > 0 ? tileIdx(x - 1, z) : -1;
        const botW_NW = nbW >= 0 ? corners[nbW * 4 + 1] : DIORAMA_SKIRT_Y;
        const botW_SW = nbW >= 0 ? corners[nbW * 4 + 2] : DIORAMA_SKIRT_Y;
        const dW_L = hNW - botW_NW;
        const dW_R = hSW - botW_SW;
        const hasWestLip = Math.max(dW_L, dW_R) > 0.18;

        let profN_L: RimProfile | null = null;
        let profN_R: RimProfile | null = null;
        if (hasNorthLip) {
          profN_L = buildRimProfile(x + 1, hNE, z, 0, -1, Math.max(0, dN_L));
          profN_R = buildRimProfile(x, hNW, z, 0, -1, Math.max(0, dN_R));
          emitRimStrip(profN_L, profN_R, elev);
        }

        let profS_L: RimProfile | null = null;
        let profS_R: RimProfile | null = null;
        if (hasSouthLip) {
          profS_L = buildRimProfile(x, hSW, z + 1, 0, 1, Math.max(0, dS_L));
          profS_R = buildRimProfile(x + 1, hSE, z + 1, 0, 1, Math.max(0, dS_R));
          emitRimStrip(profS_L, profS_R, elev);
        }

        let profE_L: RimProfile | null = null;
        let profE_R: RimProfile | null = null;
        if (hasEastLip) {
          profE_L = buildRimProfile(x + 1, hSE, z + 1, 1, 0, Math.max(0, dE_L));
          profE_R = buildRimProfile(x + 1, hNE, z, 1, 0, Math.max(0, dE_R));
          emitRimStrip(profE_L, profE_R, elev);
        }

        let profW_L: RimProfile | null = null;
        let profW_R: RimProfile | null = null;
        if (hasWestLip) {
          profW_L = buildRimProfile(x, hNW, z, -1, 0, Math.max(0, dW_L));
          profW_R = buildRimProfile(x, hSW, z + 1, -1, 0, Math.max(0, dW_R));
          emitRimStrip(profW_L, profW_R, elev);
        }

        // Dedicated 90° Convex Outside Corner Caps (seals V-notches at NE, NW, SW, SE!)
        const diag = 0.84; // generous 45° chamfer bridge across corner vertex
        if (profE_R && profN_L && Math.min(dE_R, dN_L) > 0.18) {
          const mid = buildRimProfile(x + 1, hNE, z, diag, -diag, Math.min(dE_R, dN_L));
          emitRimStrip(profE_R, mid, elev);
          emitRimStrip(mid, profN_L, elev);
        }
        if (profN_R && profW_L && Math.min(dN_R, dW_L) > 0.18) {
          const mid = buildRimProfile(x, hNW, z, -diag, -diag, Math.min(dN_R, dW_L));
          emitRimStrip(profN_R, mid, elev);
          emitRimStrip(mid, profW_L, elev);
        }
        if (profW_R && profS_L && Math.min(dW_R, dS_L) > 0.18) {
          const mid = buildRimProfile(x, hSW, z + 1, -diag, diag, Math.min(dW_R, dS_L));
          emitRimStrip(profW_R, mid, elev);
          emitRimStrip(mid, profS_L, elev);
        }
        if (profS_R && profE_L && Math.min(dS_R, dE_L) > 0.18) {
          const mid = buildRimProfile(x + 1, hSE, z + 1, diag, diag, Math.min(dS_R, dE_L));
          emitRimStrip(profS_R, mid, elev);
          emitRimStrip(mid, profE_L, elev);
        }

        // Collect non-ramp interior cliff walls for basalt buttresses & cliff-toe talus
        const isInteriorCliffDrop = (nIdx: number, minDrop: number): boolean =>
          nIdx >= 0 && state.ramps[nIdx] === 0 && minDrop >= 0.95;

        const pushInteriorCandidate = (
          nIdx: number,
          minDrop: number,
          botY: number,
          wx: number,
          wz: number,
          yaw: number,
          salt: number
        ): void => {
          if (!isInteriorCliffDrop(nIdx, minDrop)) return;
          if (isNearNest(wx, wz, 2.3)) return;
          const nbClear = state.resources[nIdx] === 'none';
          interiorSegs.push({
            wx,
            wz,
            yaw,
            drop: minDrop,
            botY,
            elev,
            nbClearForTalus: nbClear,
            hash: tileHash2(x, z, salt),
            hash2: tileHash2(x, z, salt + 41),
          });
        };

        const minDropN = Math.min(dN_L, dN_R);
        const minDropS = Math.min(dS_L, dS_R);
        const minDropE = Math.min(dE_L, dE_R);
        const minDropW = Math.min(dW_L, dW_R);

        pushInteriorCandidate(nbN, minDropN, Math.max(botN_NE, botN_NW), x + 0.5, z, Math.PI, 101);
        pushInteriorCandidate(nbS, minDropS, Math.max(botS_SW, botS_SE), x + 0.5, z + 1, 0, 103);
        pushInteriorCandidate(
          nbE,
          minDropE,
          Math.max(botE_SE, botE_NE),
          x + 1,
          z + 0.5,
          Math.PI * 0.5,
          107
        );
        pushInteriorCandidate(
          nbW,
          minDropW,
          Math.max(botW_NW, botW_SW),
          x,
          z + 0.5,
          -Math.PI * 0.5,
          109
        );

        // 45°-rotated diagonal rock buttresses & talus across 90° OUTER convex cliff corners
        const pushOuterCornerChamfer = (
          nIdxA: number,
          dropA: number,
          nIdxB: number,
          dropB: number,
          botY: number,
          vx: number,
          vz: number,
          diagYaw: number,
          salt: number
        ): void => {
          if (!isInteriorCliffDrop(nIdxA, dropA) || !isInteriorCliffDrop(nIdxB, dropB)) return;
          if (isNearNest(vx, vz, 2.3)) return;
          const clearToe =
            state.resources[nIdxA] === 'none' && state.resources[nIdxB] === 'none';
          interiorSegs.push({
            wx: vx,
            wz: vz,
            yaw: diagYaw,
            drop: Math.min(dropA, dropB),
            botY,
            elev,
            nbClearForTalus: clearToe,
            hash: tileHash2(x, z, salt),
            hash2: tileHash2(x, z, salt + 53),
            isCornerChamfer: true,
          });
        };

        pushOuterCornerChamfer(
          nbN,
          minDropN,
          nbE,
          minDropE,
          Math.max(botN_NE, botE_NE),
          x + 1 + 0.03,
          z - 0.03,
          Math.PI * 0.75,
          211
        );
        pushOuterCornerChamfer(
          nbN,
          minDropN,
          nbW,
          minDropW,
          Math.max(botN_NW, botW_NW),
          x - 0.03,
          z - 0.03,
          -Math.PI * 0.75,
          223
        );
        pushOuterCornerChamfer(
          nbS,
          minDropS,
          nbW,
          minDropW,
          Math.max(botS_SW, botW_SW),
          x - 0.03,
          z + 1 + 0.03,
          -Math.PI * 0.25,
          227
        );
        pushOuterCornerChamfer(
          nbS,
          minDropS,
          nbE,
          minDropE,
          Math.max(botS_SE, botE_SE),
          x + 1 + 0.03,
          z + 1 + 0.03,
          Math.PI * 0.25,
          229
        );

        // 45°-rotated diagonal rock wedges across 90° INNER concave cliff nooks
        const isHigherCliffWall = (nIdx: number): number => {
          if (nIdx < 0 || state.ramps[nIdx] === 1) return 0;
          const nElev = state.elevations[nIdx];
          return nElev > elev ? (nElev - elev) * ELEVATION_HEIGHT : 0;
        };
        const riseN = isHigherCliffWall(nbN);
        const riseS = isHigherCliffWall(nbS);
        const riseE = isHigherCliffWall(nbE);
        const riseW = isHigherCliffWall(nbW);
        const selfClear = state.resources[idx] === 'none';

        const pushInnerCornerChamfer = (
          riseA: number,
          riseB: number,
          nIdxHi: number,
          myBotY: number,
          vx: number,
          vz: number,
          diagYaw: number,
          salt: number
        ): void => {
          if (riseA < 0.95 || riseB < 0.95 || nIdxHi < 0) return;
          if (isNearNest(vx, vz, 2.3)) return;
          interiorSegs.push({
            wx: vx,
            wz: vz,
            yaw: diagYaw,
            drop: Math.min(riseA, riseB),
            botY: myBotY,
            elev: state.elevations[nIdxHi],
            nbClearForTalus: selfClear,
            hash: tileHash2(x, z, salt),
            hash2: tileHash2(x, z, salt + 59),
            isCornerChamfer: true,
          });
        };

        pushInnerCornerChamfer(riseN, riseE, nbN, hNE, x + 1 - 0.1, z + 0.1, -Math.PI * 0.25, 241);
        pushInnerCornerChamfer(riseN, riseW, nbN, hNW, x + 0.1, z + 0.1, Math.PI * 0.25, 251);
        pushInnerCornerChamfer(
          riseS,
          riseW,
          nbS,
          hSW,
          x + 0.1,
          z + 1 - 0.1,
          Math.PI * 0.75,
          257
        );
        pushInnerCornerChamfer(
          riseS,
          riseE,
          nbS,
          hSE,
          x + 1 - 0.1,
          z + 1 - 0.1,
          -Math.PI * 0.75,
          263
        );
      }
    }

    if (rimPositions.length > 0) {
      const rimGeo = new THREE.BufferGeometry();
      rimGeo.setAttribute('position', new THREE.Float32BufferAttribute(rimPositions, 3));
      rimGeo.setAttribute('normal', new THREE.Float32BufferAttribute(rimNormals, 3));
      rimGeo.setAttribute('color', new THREE.Float32BufferAttribute(rimColors, 3));
      rimGeo.setAttribute('uv', new THREE.Float32BufferAttribute(rimUvs, 2));
      rimGeo.computeBoundingSphere();

      const rimMat = createToroidalAtlasMaterial(
        tex.biomeAtlasAlbedo,
        tex.biomeAtlasBump,
        TOROIDAL_QUAD_ORIGINS.bottomRight,
        {
          vertexColors: true,
          bumpScale: 0.042,
          roughness: 0.84,
          metalness: 0.1,
          samplingMode: 'strataHorizontal',
          cacheKey: 'cliff-cornice-rim',
        }
      );

      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.name = 'CliffCorniceMesh';
      rimMesh.castShadow = true;
      rimMesh.receiveShadow = true;
      this.staticGroup.add(rimMesh);
    }

    // 2. Faceted Columnar Basalt Buttresses along interior cliff walls + 45° diagonal corner chamfers
    const buttressCandidates = interiorSegs.filter((e) => e.isCornerChamfer || e.hash < 0.62);
    if (buttressCandidates.length > 0) {
      const buttressGeo = createBasaltButtressGeometry();
      const buttressMat = createToroidalAtlasMaterial(
        tex.biomeAtlasAlbedo,
        tex.biomeAtlasBump,
        TOROIDAL_QUAD_ORIGINS.bottomRight,
        {
          bumpScale: 0.045,
          roughness: 0.86,
          metalness: 0.1,
          flatShading: true,
          cacheKey: 'cliff-basalt-buttress',
        }
      );
      const buttressInst = new THREE.InstancedMesh(
        buttressGeo,
        buttressMat,
        buttressCandidates.length
      );
      buttressInst.castShadow = true;
      buttressInst.receiveShadow = true;
      buttressInst.setColorAt(0, new THREE.Color(0xffffff));

      for (let i = 0; i < buttressCandidates.length; i++) {
        const e = buttressCandidates[i];
        const alongShift = e.isCornerChamfer ? 0 : (e.hash2 - 0.5) * 0.24;
        const tx = e.wx + Math.cos(e.yaw) * alongShift;
        const tz = e.wz - Math.sin(e.yaw) * alongShift;

        this.dummyObj.position.set(tx, e.botY, tz);
        this.dummyObj.rotation.set(0, e.yaw, 0);
        const hScale = e.isCornerChamfer
          ? e.drop * (0.86 + e.hash * 0.12)
          : e.drop * (0.76 + e.hash * 0.18);
        const wScale = e.isCornerChamfer ? 1.32 + e.hash2 * 0.28 : 0.86 + e.hash2 * 0.3;
        const zScale = e.isCornerChamfer ? 1.12 + e.hash * 0.16 : 0.88 + e.hash * 0.2;
        this.dummyObj.scale.set(wScale, hScale, zScale);
        this.dummyObj.updateMatrix();
        buttressInst.setMatrixAt(i, this.dummyObj.matrix);

        if (e.elev >= 2) {
          this.scratchColor.setRGB(0.92, 0.82, 0.78);
        } else {
          this.scratchColor.setRGB(0.74, 0.8, 0.9);
        }
        buttressInst.setColorAt(i, this.scratchColor);
      }
      buttressInst.instanceMatrix.needsUpdate = true;
      if (buttressInst.instanceColor) buttressInst.instanceColor.needsUpdate = true;
      this.staticGroup.add(buttressInst);
    }

    // 3. Broad-base Cliff-Toe Talus Boulders + 45° Corner Talus Slabs
    const talusCandidates = interiorSegs.filter(
      (e) => e.nbClearForTalus && (e.isCornerChamfer || e.hash2 < 0.5)
    );
    if (talusCandidates.length > 0) {
      const talusGeo = createTalusScatterGeometry();
      const talusMat = createToroidalAtlasMaterial(
        tex.biomeAtlasAlbedo,
        tex.biomeAtlasBump,
        TOROIDAL_QUAD_ORIGINS.bottomRight,
        {
          bumpScale: 0.04,
          roughness: 0.88,
          metalness: 0.1,
          flatShading: true,
          cacheKey: 'cliff-toe-talus',
        }
      );
      const talusInst = new THREE.InstancedMesh(talusGeo, talusMat, talusCandidates.length);
      talusInst.castShadow = true;
      talusInst.receiveShadow = true;
      talusInst.setColorAt(0, new THREE.Color(0xffffff));
      const talusClearable: ClearablePropInstance[] = [];

      for (let i = 0; i < talusCandidates.length; i++) {
        const e = talusCandidates[i];
        const outDist = e.isCornerChamfer ? 0.16 + e.hash * 0.04 : 0.115 + e.hash * 0.025;
        const alongShift = e.isCornerChamfer ? 0 : (e.hash - 0.5) * 0.3;
        const bx = e.wx + Math.sin(e.yaw) * outDist + Math.cos(e.yaw) * alongShift;
        const bz = e.wz + Math.cos(e.yaw) * outDist - Math.sin(e.yaw) * alongShift;

        this.dummyObj.position.set(bx, e.botY, bz);
        const yawJitter = e.isCornerChamfer ? (e.hash2 - 0.5) * 0.2 : (e.hash2 - 0.5) * 0.45;
        this.dummyObj.rotation.set(0, e.yaw + yawJitter, 0);
        const s = (e.isCornerChamfer ? 1.05 : 0.8) + e.hash2 * 0.36;
        this.dummyObj.scale.set(
          e.isCornerChamfer ? s * 1.24 : s,
          s * (0.85 + e.hash * 0.25),
          e.isCornerChamfer ? s * 0.96 : s * 0.82
        );
        this.dummyObj.updateMatrix();
        talusInst.setMatrixAt(i, this.dummyObj.matrix);
        talusClearable.push({ wx: bx, wz: bz, baseMatrix: this.dummyObj.matrix.clone() });

        if (e.elev >= 2) {
          this.scratchColor.setRGB(0.86, 0.76, 0.72);
        } else {
          this.scratchColor.setRGB(0.68, 0.74, 0.84);
        }
        talusInst.setColorAt(i, this.scratchColor);
      }
      talusInst.instanceMatrix.needsUpdate = true;
      if (talusInst.instanceColor) talusInst.instanceColor.needsUpdate = true;
      this.clearableResourceGroups.push({ mesh: talusInst, instances: talusClearable });
      this.staticGroup.add(talusInst);
    }
  }

  /**
   * Builds per-face atlas-mapped 3D industrial ramp retaining walls, corner guide bollards,
   * and heavy weathered timber/dark-iron railroad cross-ties visible even beside conveyor belts.
   */
  private buildRampArchitecture(
    state: WorldState,
    corners: Float32Array,
    facilityAtlasMat: THREE.MeshStandardMaterial
  ): void {
    interface CurbPlacement {
      wx: number;
      wy: number;
      wz: number;
      yaw: number;
      pitch: number;
      slopeLen: number;
    }
    interface TreadPlacement {
      wx: number;
      wy: number;
      wz: number;
      yaw: number;
      pitch: number;
      width: number;
    }
    interface BollardPlacement {
      wx: number;
      wy: number;
      wz: number;
    }

    const curbs: CurbPlacement[] = [];
    const treads: TreadPlacement[] = [];
    const stringers: CurbPlacement[] = [];
    const bollards: BollardPlacement[] = [];

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        if (state.ramps[idx] !== 1) continue;

        const spanInfo = resolveRampSpan(state, x, z);
        const cBase = idx * 4;
        const hNW = corners[cBase];
        const hNE = corners[cBase + 1];
        const hSE = corners[cBase + 2];
        const hSW = corners[cBase + 3];

        if (spanInfo.axis === 'ns') {
          const pitch = Math.atan2(hNW - hSW, 1.0);
          const slopeLen = Math.hypot(1.0, hNW - hSW) + 0.03;
          const westOuter = x === spanInfo.xStart;
          const eastOuter = x === spanInfo.xEnd;
          const northEnd = z === spanInfo.zStart;
          const southEnd = z === spanInfo.zEnd;

          if (westOuter) {
            curbs.push({
              wx: x + 0.035,
              wy: (hNW + hSW) * 0.5,
              wz: z + 0.5,
              yaw: 0,
              pitch,
              slopeLen,
            });
            stringers.push({
              wx: x + 0.19,
              wy: (hNW + hSW) * 0.5 + 0.018,
              wz: z + 0.5,
              yaw: 0,
              pitch,
              slopeLen,
            });
            if (northEnd) bollards.push({ wx: x + 0.035, wy: hNW, wz: z + 0.05 });
            if (southEnd) bollards.push({ wx: x + 0.035, wy: hSW, wz: z + 0.95 });
          }

          if (eastOuter) {
            curbs.push({
              wx: x + 0.965,
              wy: (hNE + hSE) * 0.5,
              wz: z + 0.5,
              yaw: 0,
              pitch,
              slopeLen,
            });
            stringers.push({
              wx: x + 0.81,
              wy: (hNE + hSE) * 0.5 + 0.018,
              wz: z + 0.5,
              yaw: 0,
              pitch,
              slopeLen,
            });
            if (northEnd) bollards.push({ wx: x + 0.965, wy: hNE, wz: z + 0.05 });
            if (southEnd) bollards.push({ wx: x + 0.965, wy: hSE, wz: z + 0.95 });
          }

          const xLeft = westOuter ? 0.12 : 0.0;
          const xRight = eastOuter ? 0.88 : 1.0;
          const treadWidth = xRight - xLeft;
          const treadCx = x + (xLeft + xRight) * 0.5;

          for (const fz of [0.18, 0.5, 0.82]) {
            const ty = THREE.MathUtils.lerp(hNW, hSW, fz);
            treads.push({
              wx: treadCx,
              wy: ty + 0.016,
              wz: z + fz,
              yaw: 0,
              pitch,
              width: treadWidth,
            });
          }
        } else if (spanInfo.axis === 'ew') {
          const pitch = Math.atan2(hNW - hNE, 1.0);
          const slopeLen = Math.hypot(1.0, hNW - hNE) + 0.03;
          const northOuter = z === spanInfo.zStart;
          const southOuter = z === spanInfo.zEnd;
          const westEnd = x === spanInfo.xStart;
          const eastEnd = x === spanInfo.xEnd;

          if (northOuter) {
            curbs.push({
              wx: x + 0.5,
              wy: (hNW + hNE) * 0.5,
              wz: z + 0.035,
              yaw: Math.PI * 0.5,
              pitch,
              slopeLen,
            });
            stringers.push({
              wx: x + 0.5,
              wy: (hNW + hNE) * 0.5 + 0.018,
              wz: z + 0.19,
              yaw: Math.PI * 0.5,
              pitch,
              slopeLen,
            });
            if (westEnd) bollards.push({ wx: x + 0.05, wy: hNW, wz: z + 0.035 });
            if (eastEnd) bollards.push({ wx: x + 0.95, wy: hNE, wz: z + 0.035 });
          }

          if (southOuter) {
            curbs.push({
              wx: x + 0.5,
              wy: (hSW + hSE) * 0.5,
              wz: z + 0.965,
              yaw: Math.PI * 0.5,
              pitch,
              slopeLen,
            });
            stringers.push({
              wx: x + 0.5,
              wy: (hSW + hSE) * 0.5 + 0.018,
              wz: z + 0.81,
              yaw: Math.PI * 0.5,
              pitch,
              slopeLen,
            });
            if (westEnd) bollards.push({ wx: x + 0.05, wy: hSW, wz: z + 0.965 });
            if (eastEnd) bollards.push({ wx: x + 0.95, wy: hSE, wz: z + 0.965 });
          }

          const zTop = northOuter ? 0.12 : 0.0;
          const zBot = southOuter ? 0.88 : 1.0;
          const treadWidth = zBot - zTop;
          const treadCz = z + (zTop + zBot) * 0.5;

          for (const fx of [0.18, 0.5, 0.82]) {
            const ty = THREE.MathUtils.lerp(hNW, hNE, fx);
            treads.push({
              wx: x + fx,
              wy: ty + 0.016,
              wz: treadCz,
              yaw: Math.PI * 0.5,
              pitch,
              width: treadWidth,
            });
          }
        }
      }
    }

    this.dummyObj.rotation.order = 'YXZ';

    if (curbs.length > 0) {
      const curbGeo = createRampCurbGeometry();
      const curbInst = new THREE.InstancedMesh(curbGeo, facilityAtlasMat, curbs.length);
      curbInst.castShadow = true;
      curbInst.receiveShadow = true;

      for (let i = 0; i < curbs.length; i++) {
        const c = curbs[i];
        this.dummyObj.position.set(c.wx, c.wy, c.wz);
        this.dummyObj.rotation.set(c.pitch, c.yaw, 0);
        this.dummyObj.scale.set(1, 1, c.slopeLen);
        this.dummyObj.updateMatrix();
        curbInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      curbInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(curbInst);
    }

    if (stringers.length > 0) {
      const stringerGeo = createUvBoxGeometry(0.068, 0.036, 1.0, {
        py: 'brass_instrument_trim',
        all: 'highvolt_carbon',
      });
      const stringerInst = new THREE.InstancedMesh(
        stringerGeo,
        facilityAtlasMat,
        stringers.length
      );
      stringerInst.castShadow = true;
      stringerInst.receiveShadow = true;

      for (let i = 0; i < stringers.length; i++) {
        const st = stringers[i];
        this.dummyObj.position.set(st.wx, st.wy, st.wz);
        this.dummyObj.rotation.set(st.pitch, st.yaw, 0);
        this.dummyObj.scale.set(1, 1, st.slopeLen);
        this.dummyObj.updateMatrix();
        stringerInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      stringerInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(stringerInst);
    }

    if (treads.length > 0) {
      const treadGeo = createUvBoxGeometry(1.0, 0.044, 0.155, {
        py: 'foundry_corten',
        pz: 'highvolt_carbon',
        nz: 'highvolt_carbon',
        px: 'brass_instrument_trim',
        nx: 'brass_instrument_trim',
        all: 'slate_armor',
      });
      const treadInst = new THREE.InstancedMesh(treadGeo, facilityAtlasMat, treads.length);
      treadInst.castShadow = true;
      treadInst.receiveShadow = true;

      for (let i = 0; i < treads.length; i++) {
        const tr = treads[i];
        this.dummyObj.position.set(tr.wx, tr.wy, tr.wz);
        this.dummyObj.rotation.set(tr.pitch, tr.yaw, 0);
        this.dummyObj.scale.set(tr.width, 1, 1);
        this.dummyObj.updateMatrix();
        treadInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      treadInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(treadInst);
    }

    this.dummyObj.rotation.order = 'XYZ';

    if (bollards.length > 0) {
      const bollardGeo = createRampBollardGeometry();
      const bollardInst = new THREE.InstancedMesh(bollardGeo, facilityAtlasMat, bollards.length);
      bollardInst.castShadow = true;
      bollardInst.receiveShadow = true;

      for (let i = 0; i < bollards.length; i++) {
        const b = bollards[i];
        this.dummyObj.position.set(b.wx, b.wy, b.wz);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(1, 1, 1);
        this.dummyObj.updateMatrix();
        bollardInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      bollardInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(bollardInst);
    }
  }

  private extractResourcePatches(
    state: WorldState,
    kind: ResourceKind,
    tiles: Array<[number, number]>
  ): ResourcePatch[] {
    const patches: ResourcePatch[] = [];
    if (tiles.length === 0) return patches;

    const visited = new Uint8Array(TOTAL_TILES);

    for (const [sx, sz] of tiles) {
      const startIdx = tileIdx(sx, sz);
      if (visited[startIdx]) continue;

      const elev = state.elevations[startIdx];
      const comp: Array<[number, number]> = [];
      const queue: Array<[number, number]> = [[sx, sz]];
      visited[startIdx] = 1;

      let sumX = 0;
      let sumZ = 0;

      while (queue.length > 0) {
        const [cx, cz] = queue.pop()!;
        comp.push([cx, cz]);
        sumX += cx + 0.5;
        sumZ += cz + 0.5;

        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dz === 0) continue;
            const nx = cx + dx;
            const nz = cz + dz;
            if (!inBounds(nx, nz)) continue;
            const nIdx = tileIdx(nx, nz);
            if (visited[nIdx]) continue;
            if (state.resources[nIdx] === kind && state.elevations[nIdx] === elev) {
              visited[nIdx] = 1;
              queue.push([nx, nz]);
            }
          }
        }
      }

      const centerX = sumX / comp.length;
      const centerZ = sumZ / comp.length;
      let maxDist = 1.0;
      for (const [tx, tz] of comp) {
        const d = Math.hypot(tx + 0.5 - centerX, tz + 0.5 - centerZ);
        if (d + 0.55 > maxDist) maxDist = d + 0.55;
      }

      patches.push({
        kind,
        elev,
        cx: centerX,
        cz: centerZ,
        radius: maxDist,
        tiles: comp,
      });
    }

    return patches;
  }

  private buildResourceProps(
    state: WorldState,
    ferriumTiles: Array<[number, number]>,
    quartzTiles: Array<[number, number]>,
    vitaTiles: Array<[number, number]>,
    isNearNest: (wx: number, wz: number, r?: number) => boolean
  ): void {
    const tex = getWorldTextures();

    const ferriumPatches = this.extractResourcePatches(state, 'ferrium', ferriumTiles);
    const quartzPatches = this.extractResourcePatches(state, 'quartz', quartzTiles);
    const vitaPatches = this.extractResourcePatches(state, 'vita_patch', vitaTiles);

    // 1. Low-Profile Asymmetric Perimeter Rock Crags hugging actual resource seam contours (ZERO circles!)
    interface EscarpmentInstance {
      wx: number;
      wy: number;
      wz: number;
      yaw: number;
      sx: number;
      sy: number;
      sz: number;
      isQuartz: boolean;
      elev: number;
    }
    const escarpments: EscarpmentInstance[] = [];

    const allOrePatches = [...ferriumPatches, ...quartzPatches];
    for (let pIdx = 0; pIdx < allOrePatches.length; pIdx++) {
      const patch = allOrePatches[pIdx];
      // Leave one whole side of the seam open so mining rigs & conveyor belts have clean natural entry
      const openAngle = tileHash2(pIdx, 17, 311) * Math.PI * 2;
      const openDirX = Math.cos(openAngle);
      const openDirZ = Math.sin(openAngle);

      interface BoundaryTile {
        tx: number;
        tz: number;
        gxOut: number;
        gzOut: number;
        perimOrder: number;
      }
      const boundaryTiles: BoundaryTile[] = [];

      for (let i = 0; i < patch.tiles.length; i++) {
        const [tx, tz] = patch.tiles[i];
        let outX = 0;
        let outZ = 0;
        let hasEmptyNeighbor = false;

        for (let d = 0; d < 4; d++) {
          const nx = tx + DIR_DX[d];
          const nz = tz + DIR_DZ[d];
          if (!inBounds(nx, nz) || state.resources[tileIdx(nx, nz)] === 'none') {
            hasEmptyNeighbor = true;
            outX += DIR_DX[d];
            outZ += DIR_DZ[d];
          }
        }
        if (!hasEmptyNeighbor) continue;

        const relX = tx + 0.5 - patch.cx;
        const relZ = tz + 0.5 - patch.cz;
        const relLen = Math.max(0.5, Math.hypot(relX, relZ));
        if ((relX * openDirX + relZ * openDirZ) / relLen > 0.14) {
          // Skip this entire open side of the seam
          continue;
        }

        const outLen = Math.hypot(outX, outZ);
        const gxOut = outLen > 1e-4 ? outX / outLen : relX / relLen;
        const gzOut = outLen > 1e-4 ? outZ / outLen : relZ / relLen;

        boundaryTiles.push({
          tx,
          tz,
          gxOut,
          gzOut,
          perimOrder: Math.atan2(relZ, relX),
        });
      }

      boundaryTiles.sort((a, b) => a.perimOrder - b.perimOrder);

      // Irregularly subsample every 3rd-4th actual perimeter tile along the contour
      let bCursor = Math.floor(tileHash2(pIdx, 23, 401) * 2);
      while (bCursor < boundaryTiles.length) {
        const bt = boundaryTiles[bCursor];
        const hJitter = tileHash2(bt.tx, bt.tz, 503);
        const hJitter2 = tileHash2(bt.tx, bt.tz, 619);
        bCursor += hJitter > 0.48 ? 4 : 3;

        const outShift = 0.44 + (hJitter - 0.5) * 0.22;
        const tangShift = (hJitter2 - 0.5) * 0.34;
        const rx = bt.tx + 0.5 + bt.gxOut * outShift - bt.gzOut * tangShift;
        const rz = bt.tz + 0.5 + bt.gzOut * outShift + bt.gxOut * tangShift;
        const ix = Math.floor(rx);
        const iz = Math.floor(rz);
        if (!inBounds(ix, iz)) continue;

        const rIdx = tileIdx(ix, iz);
        if (state.elevations[rIdx] !== patch.elev || state.ramps[rIdx] !== 0) continue;
        if (isNearNest(rx, rz)) continue;

        const ry = this.sampleSurfaceHeight(state, rx, rz);
        const outYaw = Math.atan2(bt.gxOut, bt.gzOut) + (hJitter - 0.5) * 0.38;

        escarpments.push({
          wx: rx,
          wy: ry,
          wz: rz,
          yaw: outYaw,
          sx: (0.72 + hJitter * 0.36) * 0.9,
          sy: (0.82 + hJitter2 * 0.34) * 0.55,
          sz: (0.68 + hJitter * 0.28) * 0.88,
          isQuartz: patch.kind === 'quartz',
          elev: patch.elev,
        });
      }
    }

    if (escarpments.length > 0) {
      const escGeo = createCraterEscarpmentGeometry();
      const escMat = createToroidalAtlasMaterial(
        tex.biomeAtlasAlbedo,
        tex.biomeAtlasBump,
        TOROIDAL_QUAD_ORIGINS.bottomRight,
        {
          bumpScale: 0.045,
          roughness: 0.86,
          metalness: 0.12,
          flatShading: true,
          cacheKey: 'crater-escarpment-rim',
        }
      );
      const escInst = new THREE.InstancedMesh(escGeo, escMat, escarpments.length);
      escInst.castShadow = true;
      escInst.receiveShadow = true;
      escInst.setColorAt(0, new THREE.Color(0xffffff));
      const escClearable: ClearablePropInstance[] = [];

      for (let i = 0; i < escarpments.length; i++) {
        const esc = escarpments[i];
        this.dummyObj.position.set(esc.wx, esc.wy, esc.wz);
        this.dummyObj.rotation.set(0, esc.yaw, 0);
        this.dummyObj.scale.set(esc.sx, esc.sy, esc.sz);
        this.dummyObj.updateMatrix();
        escInst.setMatrixAt(i, this.dummyObj.matrix);
        escClearable.push({ wx: esc.wx, wz: esc.wz, baseMatrix: this.dummyObj.matrix.clone() });

        if (esc.isQuartz) {
          this.scratchColor.setRGB(0.74, 0.86, 0.96);
        } else if (esc.elev === 1) {
          this.scratchColor.setRGB(0.96, 0.82, 0.72);
        } else {
          this.scratchColor.setRGB(0.84, 0.76, 0.72);
        }
        escInst.setColorAt(i, this.scratchColor);
      }
      escInst.instanceMatrix.needsUpdate = true;
      if (escInst.instanceColor) escInst.instanceColor.needsUpdate = true;
      this.clearableResourceGroups.push({ mesh: escInst, instances: escClearable });
      this.staticGroup.add(escInst);
    }

    // 2. Ferrium Ore Seams: Low-Relief Craggy Rusty-Ironstone Matrix + Rusty-Copper Factorio Nuggets
    if (ferriumTiles.length > 0) {
      const maxFerriumInstances = ferriumTiles.length * 2;
      const matrixGeo = createMagnetiteMatrixGeometry();
      const matrixMat = createToroidalAtlasMaterial(
        tex.overlayAtlasAlbedo,
        tex.overlayAtlasBump,
        TOROIDAL_QUAD_ORIGINS.bottomLeft,
        {
          color: 0x6e5344,
          bumpScale: 0.045,
          roughness: 0.78,
          metalness: 0.44,
          flatShading: true,
          cacheKey: 'ferrium-magnetite-matrix',
        }
      );
      const matrixInst = new THREE.InstancedMesh(matrixGeo, matrixMat, maxFerriumInstances);
      matrixInst.castShadow = true;
      matrixInst.receiveShadow = true;

      const ferriumGeo = createFerriumClusterGeometry();
      const ferriumMat = new THREE.MeshStandardMaterial({
        color: 0xd97228,
        emissive: 0x5c2008,
        emissiveIntensity: 0.16,
        metalness: 0.78,
        roughness: 0.28,
        flatShading: true,
      });
      const ferriumInst = new THREE.InstancedMesh(ferriumGeo, ferriumMat, maxFerriumInstances);
      ferriumInst.castShadow = true;
      ferriumInst.receiveShadow = true;
      ferriumInst.setColorAt(0, new THREE.Color(0xffffff));

      const matrixClearable: ClearablePropInstance[] = [];
      const ferriumClearable: ClearablePropInstance[] = [];

      let writeIdx = 0;
      for (const patch of ferriumPatches) {
        for (const [tx, tz] of patch.tiles) {
          const h1 = tileHash(tx, tz);
          const h2 = tileHash2(tx, tz, 31);
          const wx = tx + 0.5 + (h1 - 0.5) * 0.54;
          const wz = tz + 0.5 + (h2 - 0.5) * 0.54;
          if (!isNearNest(wx, wz)) {
            const wy = this.sampleSurfaceHeight(state, wx, wz);
            const distRatio = Math.min(
              1,
              Math.hypot(wx - patch.cx, wz - patch.cz) / Math.max(1, patch.radius)
            );
            const richness = 1.26 - distRatio * 0.4;

            this.dummyObj.position.set(wx, wy, wz);
            this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
            const ms = (0.88 + h2 * 0.34) * richness;
            this.dummyObj.scale.set(ms * 0.82, ms * 0.9 * 0.52, ms * 0.82);
            this.dummyObj.updateMatrix();
            matrixInst.setMatrixAt(writeIdx, this.dummyObj.matrix);
            matrixClearable.push({ wx, wz, baseMatrix: this.dummyObj.matrix.clone() });

            this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
            const vs = (0.82 + h1 * 0.4) * richness;
            this.dummyObj.scale.set(vs * 0.82, vs * (0.95 + h2 * 0.32) * 0.52, vs * 0.82);
            this.dummyObj.updateMatrix();
            ferriumInst.setMatrixAt(writeIdx, this.dummyObj.matrix);
            ferriumClearable.push({ wx, wz, baseMatrix: this.dummyObj.matrix.clone() });

            this.scratchColor
              .setHex(0xffffff)
              .offsetHSL((h1 - 0.5) * 0.035, 0, (h2 - 0.5) * 0.12);
            ferriumInst.setColorAt(writeIdx, this.scratchColor);
            writeIdx++;
          }

          // Secondary interstitial rusty-copper ore cluster across tile seams for organic Factorio vein density!
          const h3 = tileHash2(tx, tz, 137);
          if (h3 < 0.54 && writeIdx < maxFerriumInstances) {
            const sx = tx + 0.94 + (h2 - 0.5) * 0.28;
            const sz = tz + 0.92 + (h1 - 0.5) * 0.28;
            const six = Math.floor(sx);
            const siz = Math.floor(sz);
            if (
              inBounds(six, siz) &&
              state.resources[tileIdx(six, siz)] === 'ferrium' &&
              !isNearNest(sx, sz)
            ) {
              const sy = this.sampleSurfaceHeight(state, sx, sz);
              const subS = 0.56 + h3 * 0.34;
              this.dummyObj.position.set(sx, sy, sz);
              this.dummyObj.rotation.set(0, h3 * Math.PI * 2, 0);
              this.dummyObj.scale.set(subS * 0.82, subS * 0.86 * 0.52, subS * 0.82);
              this.dummyObj.updateMatrix();
              const subBaseMat = this.dummyObj.matrix.clone();
              matrixInst.setMatrixAt(writeIdx, subBaseMat);
              ferriumInst.setMatrixAt(writeIdx, subBaseMat);
              matrixClearable.push({ wx: sx, wz: sz, baseMatrix: subBaseMat });
              ferriumClearable.push({ wx: sx, wz: sz, baseMatrix: subBaseMat.clone() });
              this.scratchColor.setHex(0xfbbf77);
              ferriumInst.setColorAt(writeIdx, this.scratchColor);
              writeIdx++;
            }
          }
        }
      }

      matrixInst.count = writeIdx;
      ferriumInst.count = writeIdx;
      matrixInst.instanceMatrix.needsUpdate = true;
      ferriumInst.instanceMatrix.needsUpdate = true;
      if (ferriumInst.instanceColor) ferriumInst.instanceColor.needsUpdate = true;
      if (writeIdx > 0) {
        this.clearableResourceGroups.push(
          { mesh: matrixInst, instances: matrixClearable },
          { mesh: ferriumInst, instances: ferriumClearable }
        );
      }
      this.staticGroup.add(matrixInst);
      this.staticGroup.add(ferriumInst);
    }

    // 3. Crystalline Blue Quartz Seams: Low-Relief Craggy Sapphire-Sky Prisms
    if (quartzTiles.length > 0) {
      const maxQuartzInstances = quartzTiles.length * 2;
      const geodeGeo = createMagnetiteMatrixGeometry();
      const geodeMat = new THREE.MeshStandardMaterial({
        color: 0x1e3244,
        roughness: 0.74,
        metalness: 0.28,
        flatShading: true,
      });
      const geodeInst = new THREE.InstancedMesh(geodeGeo, geodeMat, maxQuartzInstances);
      geodeInst.castShadow = true;
      geodeInst.receiveShadow = true;

      const quartzGeo = createQuartzClusterGeometry();
      this.quartzSpireMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.28,
        metalness: 0.18,
        roughness: 0.18,
        transparent: false,
        flatShading: true,
      });
      const quartzInst = new THREE.InstancedMesh(
        quartzGeo,
        this.quartzSpireMat,
        maxQuartzInstances
      );
      quartzInst.castShadow = true;
      quartzInst.receiveShadow = true;
      quartzInst.setColorAt(0, new THREE.Color(0xffffff));

      const geodeClearable: ClearablePropInstance[] = [];
      const quartzClearable: ClearablePropInstance[] = [];

      let writeIdx = 0;
      for (const patch of quartzPatches) {
        for (const [tx, tz] of patch.tiles) {
          const h1 = tileHash(tx, tz);
          const h2 = tileHash2(tx, tz, 53);
          const wx = tx + 0.5 + (h1 - 0.5) * 0.54;
          const wz = tz + 0.5 + (h2 - 0.5) * 0.54;
          if (!isNearNest(wx, wz)) {
            const wy = this.sampleSurfaceHeight(state, wx, wz);
            const distRatio = Math.min(
              1,
              Math.hypot(wx - patch.cx, wz - patch.cz) / Math.max(1, patch.radius)
            );
            const richness = 1.24 - distRatio * 0.42;

            this.dummyObj.position.set(wx, wy, wz);
            this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
            const gs = (0.8 + h1 * 0.28) * richness;
            this.dummyObj.scale.set(gs * 0.82, gs * 0.8 * 0.52, gs * 0.82);
            this.dummyObj.updateMatrix();
            geodeInst.setMatrixAt(writeIdx, this.dummyObj.matrix);
            geodeClearable.push({ wx, wz, baseMatrix: this.dummyObj.matrix.clone() });

            this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
            const qs = (0.8 + h2 * 0.42) * richness;
            this.dummyObj.scale.set(qs * 0.82, qs * (0.94 + h1 * 0.34) * 0.52, qs * 0.82);
            this.dummyObj.updateMatrix();
            quartzInst.setMatrixAt(writeIdx, this.dummyObj.matrix);
            quartzClearable.push({ wx, wz, baseMatrix: this.dummyObj.matrix.clone() });

            this.scratchColor
              .setHex(0xffffff)
              .offsetHSL((h2 - 0.5) * 0.035, 0, (h1 - 0.5) * 0.12);
            quartzInst.setColorAt(writeIdx, this.scratchColor);
            writeIdx++;
          }

          // Interstitial secondary crystal sprout across tile seam to break grid regularity
          const h3 = tileHash2(tx, tz, 179);
          if (h3 < 0.48 && writeIdx < maxQuartzInstances) {
            const sx = tx + 0.94 + (h2 - 0.5) * 0.25;
            const sz = tz + 0.92 + (h1 - 0.5) * 0.25;
            const six = Math.floor(sx);
            const siz = Math.floor(sz);
            if (
              inBounds(six, siz) &&
              state.resources[tileIdx(six, siz)] === 'quartz' &&
              !isNearNest(sx, sz)
            ) {
              const sy = this.sampleSurfaceHeight(state, sx, sz);
              const subS = 0.52 + h3 * 0.32;
              this.dummyObj.position.set(sx, sy, sz);
              this.dummyObj.rotation.set(0, h3 * Math.PI * 2, 0);
              this.dummyObj.scale.set(subS * 0.82, subS * 0.85 * 0.52, subS * 0.82);
              this.dummyObj.updateMatrix();
              const subBaseMat = this.dummyObj.matrix.clone();
              geodeInst.setMatrixAt(writeIdx, subBaseMat);
              quartzInst.setMatrixAt(writeIdx, subBaseMat);
              geodeClearable.push({ wx: sx, wz: sz, baseMatrix: subBaseMat });
              quartzClearable.push({ wx: sx, wz: sz, baseMatrix: subBaseMat.clone() });
              this.scratchColor.setHex(0xe0f7ff);
              quartzInst.setColorAt(writeIdx, this.scratchColor);
              writeIdx++;
            }
          }
        }
      }

      geodeInst.count = writeIdx;
      quartzInst.count = writeIdx;
      geodeInst.instanceMatrix.needsUpdate = true;
      quartzInst.instanceMatrix.needsUpdate = true;
      if (quartzInst.instanceColor) quartzInst.instanceColor.needsUpdate = true;
      if (writeIdx > 0) {
        this.clearableResourceGroups.push(
          { mesh: geodeInst, instances: geodeClearable },
          { mesh: quartzInst, instances: quartzClearable }
        );
      }
      this.staticGroup.add(geodeInst);
      this.staticGroup.add(quartzInst);
    }

    // 4. Organic Wild Vita-Pod Groves (wide jitter + interstitial seam clusters + dark moss/calyx contrast!)
    this.sporeSeeds = [];
    if (vitaTiles.length > 0) {
      const maxVitaInstances = vitaTiles.length * 2;

      const padGeo = createVitaPadGeometry();
      const padMat = new THREE.MeshStandardMaterial({
        color: 0x063e2e,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        roughness: 0.92,
        metalness: 0.02,
        flatShading: true,
      });
      const padInst = new THREE.InstancedMesh(padGeo, padMat, maxVitaInstances);
      padInst.receiveShadow = true;

      const frondGeo = createVitaFrondRosetteGeometry();
      const frondMat = new THREE.MeshStandardMaterial({
        color: 0x0f7654,
        emissive: 0x042f24,
        emissiveIntensity: 0.05,
        roughness: 0.52,
        metalness: 0.06,
        flatShading: true,
      });
      const frondInst = new THREE.InstancedMesh(frondGeo, frondMat, maxVitaInstances);
      frondInst.castShadow = true;
      frondInst.receiveShadow = true;
      frondInst.setColorAt(0, new THREE.Color(0xffffff));

      const calyxGeo = createVitaCalyxCollarGeometry();
      const calyxMat = new THREE.MeshStandardMaterial({
        color: 0x052e22,
        roughness: 0.82,
        metalness: 0.04,
        flatShading: true,
      });
      const calyxInst = new THREE.InstancedMesh(calyxGeo, calyxMat, maxVitaInstances);
      calyxInst.receiveShadow = true;

      const bulbGeo = createVitaBulbGeometry();
      this.vitaBulbMat = new THREE.MeshStandardMaterial({
        color: 0x10b981,
        emissive: 0x059669,
        emissiveIntensity: 0.46,
        roughness: 0.24,
        metalness: 0.08,
      });
      const bulbInst = new THREE.InstancedMesh(bulbGeo, this.vitaBulbMat, maxVitaInstances);
      bulbInst.castShadow = true;
      bulbInst.receiveShadow = true;
      bulbInst.setColorAt(0, new THREE.Color(0xffffff));

      const padClearable: ClearablePropInstance[] = [];
      const frondClearable: ClearablePropInstance[] = [];
      const calyxClearable: ClearablePropInstance[] = [];
      const bulbClearable: ClearablePropInstance[] = [];

      let padWrite = 0;
      let bulbWrite = 0;

      for (const patch of vitaPatches) {
        for (const [tx, tz] of patch.tiles) {
          const h1 = tileHash(tx, tz);
          const h2 = tileHash2(tx, tz, 79);
          // Generous +-0.28m jitter so groves never look like a 5x5 egg-carton grid!
          const wx = tx + 0.5 + (h1 - 0.5) * 0.56;
          const wz = tz + 0.5 + (h2 - 0.5) * 0.56;
          if (!isNearNest(wx, wz)) {
            const wy = this.sampleSurfaceHeight(state, wx, wz);
            const distRatio = Math.min(
              1,
              Math.hypot(wx - patch.cx, wz - patch.cz) / Math.max(1, patch.radius)
            );
            const lushScale = (0.78 + h2 * 0.44) * (1.22 - distRatio * 0.34);

            this.dummyObj.position.set(wx, wy, wz);
            this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
            this.dummyObj.scale.set(lushScale * 1.12, lushScale, lushScale * 1.12);
            this.dummyObj.updateMatrix();
            padInst.setMatrixAt(padWrite, this.dummyObj.matrix);
            padClearable.push({ wx, wz, baseMatrix: this.dummyObj.matrix.clone() });

            this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
            this.dummyObj.scale.set(lushScale * 1.06, lushScale * (0.95 + h1 * 0.28), lushScale * 1.06);
            this.dummyObj.updateMatrix();
            frondInst.setMatrixAt(padWrite, this.dummyObj.matrix);
            frondClearable.push({ wx, wz, baseMatrix: this.dummyObj.matrix.clone() });
            this.scratchColor
              .setHex(0xffffff)
              .offsetHSL((h1 - 0.5) * 0.05, 0, (h2 - 0.5) * 0.12);
            frondInst.setColorAt(padWrite, this.scratchColor);
            padWrite++;

            this.dummyObj.position.set(wx, wy, wz);
            this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
            this.dummyObj.scale.set(lushScale, lushScale, lushScale);
            this.dummyObj.updateMatrix();
            const bulbBaseMat = this.dummyObj.matrix.clone();
            calyxInst.setMatrixAt(bulbWrite, bulbBaseMat);
            bulbInst.setMatrixAt(bulbWrite, bulbBaseMat);
            calyxClearable.push({ wx, wz, baseMatrix: bulbBaseMat });
            bulbClearable.push({ wx, wz, baseMatrix: bulbBaseMat.clone() });
            bulbInst.setColorAt(bulbWrite, this.scratchColor);
            bulbWrite++;

            // Floating bioluminescent spore motes
            for (let m = 0; m < 2; m++) {
              const hm1 = tileHash2(tx * 13 + m, tz, 521);
              const hm2 = tileHash2(tx, tz * 17 + m, 733);
              this.sporeSeeds.push({
                wx: wx + (hm1 - 0.5) * 0.65,
                wy: wy + 0.42 + hm2 * 0.55,
                wz: wz + (hm2 - 0.5) * 0.65,
                phase: hm1 * Math.PI * 2,
                speed: 1.3 + hm2 * 1.2,
                amp: 0.08 + hm1 * 0.08,
                orbit: 0.05 + hm2 * 0.07,
                scale: 0.025 + hm1 * 0.018,
                occluded: false,
              });
            }
          }

          // Secondary interstitial moss & fern clusters bridging across tile boundaries
          const h3 = tileHash2(tx, tz, 263);
          if (h3 < 0.72 && padWrite < maxVitaInstances) {
            const ixPos = tx + 0.96 + (h2 - 0.5) * 0.3;
            const izPos = tz + 0.94 + (h1 - 0.5) * 0.3;
            const cix = Math.floor(ixPos);
            const ciz = Math.floor(izPos);
            if (
              inBounds(cix, ciz) &&
              state.elevations[tileIdx(cix, ciz)] === patch.elev &&
              state.ramps[tileIdx(cix, ciz)] === 0 &&
              !isNearNest(ixPos, izPos)
            ) {
              const iy = this.sampleSurfaceHeight(state, ixPos, izPos);
              const subS = 0.58 + h3 * 0.38;
              this.dummyObj.position.set(ixPos, iy, izPos);
              this.dummyObj.rotation.set(0, h3 * Math.PI * 2, 0);
              this.dummyObj.scale.set(subS * 1.15, subS * 0.85, subS * 1.15);
              this.dummyObj.updateMatrix();
              const subPadMat = this.dummyObj.matrix.clone();
              padInst.setMatrixAt(padWrite, subPadMat);
              frondInst.setMatrixAt(padWrite, subPadMat);
              padClearable.push({ wx: ixPos, wz: izPos, baseMatrix: subPadMat });
              frondClearable.push({ wx: ixPos, wz: izPos, baseMatrix: subPadMat.clone() });
              this.scratchColor.setHex(0xd1fae5).offsetHSL(-0.02, 0, -0.06);
              frondInst.setColorAt(padWrite, this.scratchColor);
              padWrite++;

              if (h3 < 0.32 && bulbWrite < maxVitaInstances) {
                this.dummyObj.scale.set(subS * 0.78, subS * 0.78, subS * 0.78);
                this.dummyObj.updateMatrix();
                const subBulbMat = this.dummyObj.matrix.clone();
                calyxInst.setMatrixAt(bulbWrite, subBulbMat);
                bulbInst.setMatrixAt(bulbWrite, subBulbMat);
                calyxClearable.push({ wx: ixPos, wz: izPos, baseMatrix: subBulbMat });
                bulbClearable.push({ wx: ixPos, wz: izPos, baseMatrix: subBulbMat.clone() });
                bulbInst.setColorAt(bulbWrite, this.scratchColor);
                bulbWrite++;
              }
            }
          }
        }
      }

      padInst.count = padWrite;
      frondInst.count = padWrite;
      calyxInst.count = bulbWrite;
      bulbInst.count = bulbWrite;
      padInst.instanceMatrix.needsUpdate = true;
      frondInst.instanceMatrix.needsUpdate = true;
      calyxInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      if (frondInst.instanceColor) frondInst.instanceColor.needsUpdate = true;
      if (bulbInst.instanceColor) bulbInst.instanceColor.needsUpdate = true;

      if (padWrite > 0) {
        this.clearableResourceGroups.push(
          { mesh: padInst, instances: padClearable },
          { mesh: frondInst, instances: frondClearable }
        );
      }
      if (bulbWrite > 0) {
        this.clearableResourceGroups.push(
          { mesh: calyxInst, instances: calyxClearable },
          { mesh: bulbInst, instances: bulbClearable }
        );
      }

      this.staticGroup.add(padInst);
      this.staticGroup.add(frondInst);
      this.staticGroup.add(calyxInst);
      this.staticGroup.add(bulbInst);

      if (this.sporeSeeds.length > 0) {
        const sporeGeo = new THREE.OctahedronGeometry(1, 0);
        this.vitaSporeMat = new THREE.MeshBasicMaterial({
          color: 0xa3e635,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
        });
        const sporeInst = new THREE.InstancedMesh(
          sporeGeo,
          this.vitaSporeMat,
          this.sporeSeeds.length
        );
        sporeInst.frustumCulled = false;
        sporeInst.setColorAt(0, new THREE.Color(0xffffff));

        for (let i = 0; i < this.sporeSeeds.length; i++) {
          const sp = this.sporeSeeds[i];
          this.dummyObj.position.set(sp.wx, sp.wy, sp.wz);
          this.dummyObj.rotation.set(0, 0, 0);
          this.dummyObj.scale.setScalar(sp.scale);
          this.dummyObj.updateMatrix();
          sporeInst.setMatrixAt(i, this.dummyObj.matrix);

          this.scratchColor.setHex(i % 2 === 0 ? 0xa3e635 : 0x34d399);
          sporeInst.setColorAt(i, this.scratchColor);
        }
        sporeInst.instanceMatrix.needsUpdate = true;
        if (sporeInst.instanceColor) sporeInst.instanceColor.needsUpdate = true;
        this.vitaSporeMesh = sporeInst;
        this.staticGroup.add(sporeInst);
      }
    }
  }

  /**
   * Scatters living swaying frontier grass/sedge tufts (Safe Basin & Canyon scrub),
   * small Anomaly Ridge Aether crystal sprouts, and drifting atmospheric dust / Aether motes.
   */
  private buildAmbientEcologyAndMotes(
    state: WorldState,
    isNearNest: (wx: number, wz: number, r?: number) => boolean
  ): void {
    this.floraSeeds = [];
    const floraColors: number[] = [];

    interface SproutSeed {
      wx: number;
      wy: number;
      wz: number;
      yaw: number;
      scale: number;
      tint: number;
    }
    const ridgeSprouts: SproutSeed[] = [];

    let spireCx = SPIRE_TILE_X + 2.0;
    let spireCz = SPIRE_TILE_Z + 2.0;
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'orbital_spire') {
        spireCx = b.x + b.w * 0.5;
        spireCz = b.z + b.h * 0.5;
      }
    }

    const distToSeg = (
      px: number,
      pz: number,
      ax: number,
      az: number,
      bx: number,
      bz: number
    ): number => {
      const vx = bx - ax;
      const vz = bz - az;
      const wx = px - ax;
      const wz = pz - az;
      const len2 = vx * vx + vz * vz;
      const h = len2 > 1e-5 ? THREE.MathUtils.clamp((wx * vx + wz * vz) / len2, 0, 1) : 0;
      return Math.hypot(wx - vx * h, wz - vz * h);
    };

    for (let z = 1; z < MAP_SIZE - 1; z++) {
      for (let x = 1; x < MAP_SIZE - 1; x++) {
        const idx = tileIdx(x, z);
        if (state.ramps[idx] === 1) continue;
        if (state.resources[idx] !== 'none') continue;
        if (isTileInLandmarkPad(x, z)) continue;

        const elev = state.elevations[idx];
        const h1 = tileHash2(x, z, 601);
        const h2 = tileHash2(x, z, 647);

        // Favor natural clusters near cliff bases, moisture pockets & organic noise bands
        const clusterWave =
          Math.sin(x * 0.24 + z * 0.19) * 0.5 + Math.cos(x * 0.17 - z * 0.29) * 0.5;
        let nearCliffOrVita = false;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nIdx = tileIdx(x + dx, z + dz);
            if (state.elevations[nIdx] !== elev || state.resources[nIdx] === 'vita_patch') {
              nearCliffOrVita = true;
            }
          }
        }

        const wx = x + 0.2 + h1 * 0.6;
        const wz = z + 0.2 + h2 * 0.6;
        if (isNearNest(wx, wz, 2.4)) continue;
        const wy = this.sampleSurfaceHeight(state, wx, wz);

        if (elev === 0) {
          // Keep open buildable Lowland flats calm & clean; cluster olive/sedge tufts along cliff toes & Biomass groves
          const chance = nearCliffOrVita ? 0.155 : clusterWave > 0.48 ? 0.022 : 0.003;
          if (h1 < chance) {
            this.floraSeeds.push({
              tileIndex: idx,
              wx,
              wy,
              wz,
              yaw: h2 * Math.PI * 2,
              scaleXZ: 0.78 + h2 * 0.45,
              scaleY: 0.8 + h1 * 0.55,
              phase: h2 * Math.PI * 2,
              occluded: false,
            });
            // Sun-weathered Factorio olive-sedge & mossy green hues
            this.scratchColor
              .setHex(h2 > 0.45 ? 0x3b6e44 : 0x5c6f3a)
              .offsetHSL((h1 - 0.5) * 0.05, 0, (h2 - 0.5) * 0.1);
            floraColors.push(this.scratchColor.r, this.scratchColor.g, this.scratchColor.b);
          }
        } else if (elev === 1) {
          // Keep sweeping SW-to-NE sand_drift crests uncluttered; cluster dry sage along terracotta rock shelves & cliffs
          const windAcross = wx * 0.616 + wz * 0.788;
          const inSandCrest = Math.sin(windAcross * 0.34) > 0.35 && !nearCliffOrVita;
          const chance = nearCliffOrVita
            ? 0.12
            : inSandCrest
              ? 0.002
              : clusterWave > 0.38
                ? 0.036
                : 0.006;
          if (h1 < chance) {
            this.floraSeeds.push({
              tileIndex: idx,
              wx,
              wy,
              wz,
              yaw: h2 * Math.PI * 2,
              scaleXZ: 0.72 + h2 * 0.42,
              scaleY: 0.68 + h1 * 0.42,
              phase: h2 * Math.PI * 2,
              occluded: false,
            });
            // Sun-cured canyon sage, dry olive & warm golden ochre sedge
            this.scratchColor
              .setHex(h2 > 0.5 ? 0x6e783d : 0x8f6938)
              .offsetHSL((h1 - 0.5) * 0.04, 0, (h2 - 0.5) * 0.08);
            floraColors.push(this.scratchColor.r, this.scratchColor.g, this.scratchColor.b);
          }
        } else if (elev >= 2) {
          // Channel 3D Quartz crystal sprouts along the 4 converging tectonic ley-lines feeding Rocket Silo on 160x160
          const warpX = wx + Math.sin(wx * 0.16 + wz * 0.13) * 1.4;
          const warpZ = wz + Math.cos(wx * 0.14 - wz * 0.17) * 1.4;
          const dLey = Math.min(
            distToSeg(warpX, warpZ, 110.5, 48.0, spireCx, spireCz),
            distToSeg(warpX, warpZ, 101.5, 54.0, 110.5, 48.0),
            distToSeg(warpX, warpZ, 145.0, 40.0, spireCx, spireCz),
            distToSeg(warpX, warpZ, 153.5, 46.5, 145.0, 40.0),
            distToSeg(warpX, warpZ, 116.0, 14.0, spireCx, spireCz),
            distToSeg(warpX, warpZ, 146.5, 11.5, spireCx, spireCz),
            Math.max(0, Math.hypot(warpX - spireCx, warpZ - spireCz) - 5.2)
          );
          const onLeyLine = dLey < 2.6;
          const chance = onLeyLine ? 0.135 : nearCliffOrVita ? 0.025 : 0.0025;
          if (h1 < chance) {
            ridgeSprouts.push({
              wx,
              wy,
              wz,
              yaw: h2 * Math.PI * 2,
              scale: (onLeyLine ? 0.74 : 0.58) + h2 * 0.48,
              tint: h2,
            });
          }
        }
      }
    }

    if (this.floraSeeds.length > 0) {
      const grassGeo = createFrontierGrassTuftGeometry();
      const grassMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.76,
        metalness: 0.04,
        flatShading: true,
      });
      const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, this.floraSeeds.length);
      grassInst.castShadow = true;
      grassInst.receiveShadow = true;
      grassInst.frustumCulled = false;
      grassInst.setColorAt(0, new THREE.Color(0xffffff));

      for (let i = 0; i < this.floraSeeds.length; i++) {
        const fl = this.floraSeeds[i];
        this.dummyObj.position.set(fl.wx, fl.wy, fl.wz);
        this.dummyObj.rotation.set(0, fl.yaw, 0);
        this.dummyObj.scale.set(fl.scaleXZ, fl.scaleY, fl.scaleXZ);
        this.dummyObj.updateMatrix();
        grassInst.setMatrixAt(i, this.dummyObj.matrix);

        this.scratchColor.setRGB(
          floraColors[i * 3],
          floraColors[i * 3 + 1],
          floraColors[i * 3 + 2]
        );
        grassInst.setColorAt(i, this.scratchColor);
      }
      grassInst.instanceMatrix.needsUpdate = true;
      if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
      this.floraMesh = grassInst;
      this.staticGroup.add(grassInst);
    }

    if (ridgeSprouts.length > 0) {
      const sproutGeo = createAmbientCrystalSproutGeometry();
      const sproutMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.25,
        roughness: 0.2,
        metalness: 0.16,
        flatShading: true,
      });
      const sproutInst = new THREE.InstancedMesh(sproutGeo, sproutMat, ridgeSprouts.length);
      sproutInst.castShadow = true;
      sproutInst.receiveShadow = true;
      sproutInst.setColorAt(0, new THREE.Color(0xffffff));
      const sproutClearable: ClearablePropInstance[] = [];

      for (let i = 0; i < ridgeSprouts.length; i++) {
        const sp = ridgeSprouts[i];
        this.dummyObj.position.set(sp.wx, sp.wy, sp.wz);
        this.dummyObj.rotation.set(0, sp.yaw, 0);
        this.dummyObj.scale.set(sp.scale * 0.85, sp.scale * 0.62, sp.scale * 0.85);
        this.dummyObj.updateMatrix();
        sproutInst.setMatrixAt(i, this.dummyObj.matrix);
        sproutClearable.push({ wx: sp.wx, wz: sp.wz, baseMatrix: this.dummyObj.matrix.clone() });

        this.scratchColor.setHex(0xffffff).offsetHSL((sp.tint - 0.5) * 0.04, 0, (sp.tint - 0.5) * 0.1);
        sproutInst.setColorAt(i, this.scratchColor);
      }
      sproutInst.instanceMatrix.needsUpdate = true;
      if (sproutInst.instanceColor) sproutInst.instanceColor.needsUpdate = true;
      this.clearableResourceGroups.push({ mesh: sproutInst, instances: sproutClearable });
      this.staticGroup.add(sproutInst);
    }

    // Drifting Atmospheric Dust (Lowlands & Badlands) & Sky-Cyan Quartz Motes (High Crater Rim)
    this.atmoMoteSeeds = [];
    const moteCount = 260;
    const moteGeo = new THREE.OctahedronGeometry(1, 0);
    this.atmoMoteMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const moteInst = new THREE.InstancedMesh(moteGeo, this.atmoMoteMat, moteCount);
    moteInst.frustumCulled = false;
    moteInst.setColorAt(0, new THREE.Color(0xffffff));

    for (let i = 0; i < moteCount; i++) {
      const h1 = tileHash2(i, 11, 809);
      const h2 = tileHash2(i, 23, 853);
      const h3 = tileHash2(i, 37, 907);

      const wx = 4 + h1 * (MAP_SIZE - 8);
      const wz = 4 + h2 * (MAP_SIZE - 8);
      const groundY = this.sampleSurfaceHeight(state, wx, wz);
      const elev = state.elevations[tileIdx(Math.floor(wx), Math.floor(wz))];
      const wy = groundY + 0.65 + h3 * 2.4;

      const seed: AtmosphericMoteSeed = {
        wx,
        wy,
        wz,
        phase: h1 * Math.PI * 2,
        speed: 0.55 + h2 * 0.65,
        driftX: 0.35 + h3 * 0.55,
        driftY: 0.16 + h1 * 0.22,
        driftZ: 0.35 + h2 * 0.55,
        scale: 0.022 + h3 * 0.02,
      };
      this.atmoMoteSeeds.push(seed);

      this.dummyObj.position.set(wx, wy, wz);
      this.dummyObj.rotation.set(0, 0, 0);
      this.dummyObj.scale.setScalar(seed.scale);
      this.dummyObj.updateMatrix();
      moteInst.setMatrixAt(i, this.dummyObj.matrix);

      if (elev >= 2) {
        this.scratchColor.setHex(i % 2 === 0 ? 0x7dd3fc : 0x38bdf8);
      } else if (elev === 1) {
        this.scratchColor.setHex(i % 2 === 0 ? 0xfbbf24 : 0xfed7aa);
      } else {
        this.scratchColor.setHex(i % 3 === 0 ? 0x6ee7b7 : 0xfde68a);
      }
      moteInst.setColorAt(i, this.scratchColor);
    }
    moteInst.instanceMatrix.needsUpdate = true;
    if (moteInst.instanceColor) moteInst.instanceColor.needsUpdate = true;
    this.atmoMoteMesh = moteInst;
    this.staticGroup.add(moteInst);
  }

  /**
   * Maintains permanent subtle ground ring decals around Anchor Core, reclaimed Outpost Alpha,
   * and powered Relay Pylons at >= baseY + 0.042 so zero coplanar Z-fighting ever occurs.
   */
  private syncPermanentPowerNodeDecals(state: WorldState): void {
    interface ActiveEmitter {
      cx: number;
      cz: number;
      baseScale: number;
      auraRadius: number;
      colorHex: number;
    }

    let checksum = 2166136261;
    const emitters: ActiveEmitter[] = [];

    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') {
        checksum = Math.imul(checksum ^ (b.id * 31 + 1), 16777619);
        emitters.push({
          cx: b.x + b.w * 0.5,
          cz: b.z + b.h * 0.5,
          baseScale: 2.85,
          auraRadius: CORE_POWER_RADIUS,
          colorHex: 0x38bdf8,
        });
      } else if (b.type === 'outpost_alpha' && (state.outpostReclaimed || b.powered)) {
        checksum = Math.imul(checksum ^ (b.id * 37 + 3), 16777619);
        emitters.push({
          cx: b.x + b.w * 0.5,
          cz: b.z + b.h * 0.5,
          baseScale: 2.25,
          auraRadius: OUTPOST_POWER_RADIUS,
          colorHex: 0x34d399,
        });
      } else if (b.type === 'relay_pylon' && b.powered) {
        checksum = Math.imul(checksum ^ (b.id * 41 + b.x * 97 + b.z), 16777619);
        emitters.push({
          cx: b.x + 0.5,
          cz: b.z + 0.5,
          baseScale: 0.82,
          auraRadius: PYLON_POWER_RADIUS,
          colorHex: 0x38bdf8,
        });
      }
    }
    checksum = (checksum ^ emitters.length) | 0;

    if (checksum === this.lastPowerNodesChecksum) {
      return;
    }
    this.lastPowerNodesChecksum = checksum;

    const nodeLimit = Math.min(emitters.length, MAX_POWER_NODES);
    let collarIdx = 0;
    let auraVertIdx = 0;
    const maxAuraVerts = this.powerNodeAuraPositions.length / 3;

    for (let i = 0; i < nodeLimit; i++) {
      const em = emitters[i];
      // Placed at baseY + 0.042 (well above Landmark Apron deck at +0.014..+0.020!)
      const baseY = this.sampleSurfaceHeight(state, em.cx, em.cz) + 0.042;

      this.dummyObj.position.set(em.cx, baseY, em.cz);
      this.dummyObj.rotation.set(0, 0, 0);
      this.dummyObj.scale.set(em.baseScale, 1, em.baseScale);
      this.dummyObj.updateMatrix();
      this.powerNodeCollarMesh.setMatrixAt(collarIdx, this.dummyObj.matrix);
      this.scratchColor.setHex(em.colorHex);
      this.powerNodeCollarMesh.setColorAt(collarIdx, this.scratchColor);
      collarIdx++;

      const stepAngle = (Math.PI * 2) / NODE_AURA_DASHES;
      for (let s = 0; s < NODE_AURA_DASHES; s++) {
        if (auraVertIdx + 2 > maxAuraVerts) break;
        const a0 = s * stepAngle;
        const a1 = a0 + stepAngle * 0.56;
        const aMid = (a0 + a1) * 0.5;

        const mx = em.cx + Math.cos(aMid) * em.auraRadius;
        const mz = em.cz + Math.sin(aMid) * em.auraRadius;
        if (!inBounds(Math.floor(mx), Math.floor(mz))) continue;

        let insideOther = false;
        for (let j = 0; j < nodeLimit; j++) {
          if (i === j) continue;
          const other = emitters[j];
          const dx = mx - other.cx;
          const dz = mz - other.cz;
          const clipR = other.auraRadius - 0.25;
          if (dx * dx + dz * dz < clipR * clipR) {
            insideOther = true;
            break;
          }
        }
        if (insideOther) continue;

        const x0 = em.cx + Math.cos(a0) * em.auraRadius;
        const z0 = em.cz + Math.sin(a0) * em.auraRadius;
        const x1 = em.cx + Math.cos(a1) * em.auraRadius;
        const z1 = em.cz + Math.sin(a1) * em.auraRadius;
        const y0 = this.sampleSurfaceHeight(state, x0, z0) + 0.048;
        const y1 = this.sampleSurfaceHeight(state, x1, z1) + 0.048;

        if (Math.abs(y0 - y1) > 0.45) continue;

        const pBase = auraVertIdx * 3;
        this.powerNodeAuraPositions[pBase] = x0;
        this.powerNodeAuraPositions[pBase + 1] = y0;
        this.powerNodeAuraPositions[pBase + 2] = z0;
        this.powerNodeAuraPositions[pBase + 3] = x1;
        this.powerNodeAuraPositions[pBase + 4] = y1;
        this.powerNodeAuraPositions[pBase + 5] = z1;
        auraVertIdx += 2;
      }
    }

    this.powerNodeCollarMesh.count = collarIdx;
    if (collarIdx > 0) {
      this.powerNodeCollarMesh.instanceMatrix.needsUpdate = true;
      if (this.powerNodeCollarMesh.instanceColor) {
        this.powerNodeCollarMesh.instanceColor.needsUpdate = true;
      }
    }

    const auraAttr = this.powerNodeAuraLines.geometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    auraAttr.needsUpdate = true;
    this.powerNodeAuraLines.geometry.setDrawRange(0, auraVertIdx);
  }

  /**
   * Rebuilds low-opacity interior tint tiles + cliff-inset, corner-trimmed glowing cyan
   * perimeter border bars (including ramp lateral edges!) whenever `state.powerGrid` changes.
   */
  private syncPowerOverlayInstances(state: WorldState): void {
    let checksum = 2166136261;
    let poweredCount = 0;
    const grid = state.powerGrid;
    for (let i = 0; i < TOTAL_TILES; i++) {
      if (grid[i] === 1) {
        checksum = Math.imul(checksum ^ i, 16777619);
        poweredCount++;
      }
    }
    checksum = (checksum ^ poweredCount) | 0;

    if (checksum === this.lastPowerChecksum) {
      return;
    }
    this.lastPowerChecksum = checksum;

    let interiorIdx = 0;
    let borderIdx = 0;
    const corners = this.cornerHeights;
    const barHalfW = 0.04;

    this.dummyObj.rotation.order = 'YXZ';

    // Edge classification helper: returns inset distance & Y lift for a boundary edge
    const evalBoundaryEdge = (
      elev: number,
      isRamp: boolean,
      nx: number,
      nz: number
    ): { active: boolean; inset: number; yLift: number } => {
      if (!inBounds(nx, nz)) {
        return { active: true, inset: 0.16, yLift: 0.095 };
      }
      const nIdx = tileIdx(nx, nz);
      const nPowered = grid[nIdx] === 1;
      const nRamp = state.ramps[nIdx] === 1;
      const nElev = state.elevations[nIdx];

      if (isRamp) {
        if (!nPowered || (!nRamp && nElev !== elev)) {
          return { active: true, inset: 0.22, yLift: 0.055 };
        }
        return { active: false, inset: 0, yLift: 0 };
      }

      if (!nRamp && nElev < elev) {
        // Upper cliff lip: inset 0.16m inward & raise to +0.095 above cliff cornice!
        return { active: true, inset: 0.16, yLift: 0.095 };
      }
      if (!nRamp && nElev > elev) {
        // Lower cliff toe: inset 0.24m out from cliff wall to clear buttresses & talus!
        return { active: true, inset: 0.24, yLift: 0.052 };
      }
      if (!nPowered) {
        return { active: true, inset: 0.05, yLift: 0.052 };
      }
      return { active: false, inset: 0, yLift: 0 };
    };

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        if (grid[idx] !== 1) continue;

        const elev = state.elevations[idx];
        const isRamp = state.ramps[idx] === 1;
        let wy = elev * ELEVATION_HEIGHT;
        let pitch = 0;
        let yaw = 0;
        let slopeScaleZ = 1;
        let rampAxis: 'ns' | 'ew' | 'flat' = 'flat';

        if (isRamp && corners) {
          const spanInfo = resolveRampSpan(state, x, z);
          rampAxis = spanInfo.axis;
          const cBase = idx * 4;
          const hNW = corners[cBase];
          const hNE = corners[cBase + 1];
          const hSE = corners[cBase + 2];
          const hSW = corners[cBase + 3];
          wy = (hNW + hNE + hSE + hSW) * 0.25;

          if (rampAxis === 'ns') {
            pitch = Math.atan2(hNW - hSW, 1.0);
            slopeScaleZ = Math.hypot(1.0, hNW - hSW);
          } else if (rampAxis === 'ew') {
            yaw = Math.PI * 0.5;
            pitch = Math.atan2(hNW - hNE, 1.0);
            slopeScaleZ = Math.hypot(1.0, hNW - hNE);
          }
        }

        this.dummyObj.position.set(x + 0.5, wy + 0.03, z + 0.5);
        this.dummyObj.rotation.set(pitch, yaw, 0);
        this.dummyObj.scale.set(1, 1, slopeScaleZ);
        this.dummyObj.updateMatrix();
        this.powerInteriorMesh.setMatrixAt(interiorIdx++, this.dummyObj.matrix);

        if (borderIdx + 4 > MAX_POWER_BORDER_BARS) continue;

        if (isRamp) {
          const cBase = idx * 4;
          if (rampAxis === 'ns') {
            const wEdge = evalBoundaryEdge(elev, true, x - 1, z);
            if (wEdge.active) {
              const yN = (corners ? corners[cBase] : wy) + wEdge.yLift;
              const yS = (corners ? corners[cBase + 3] : wy) + wEdge.yLift;
              this.placeBorderBarSegment(
                borderIdx++,
                x + wEdge.inset,
                yN,
                z + 0.03,
                x + wEdge.inset,
                yS,
                z + 0.97
              );
            }
            const eEdge = evalBoundaryEdge(elev, true, x + 1, z);
            if (eEdge.active) {
              const yN = (corners ? corners[cBase + 1] : wy) + eEdge.yLift;
              const yS = (corners ? corners[cBase + 2] : wy) + eEdge.yLift;
              this.placeBorderBarSegment(
                borderIdx++,
                x + 1 - eEdge.inset,
                yN,
                z + 0.03,
                x + 1 - eEdge.inset,
                yS,
                z + 0.97
              );
            }
            if (inBounds(x, z - 1) && grid[tileIdx(x, z - 1)] !== 1 && borderIdx < MAX_POWER_BORDER_BARS) {
              const yN = (corners ? corners[cBase] : wy) + 0.055;
              const x0 = x + (wEdge.active ? wEdge.inset : 0.03);
              const x1 = x + 1 - (eEdge.active ? eEdge.inset : 0.03);
              this.placeBorderBarSegment(borderIdx++, x0, yN, z + 0.06, x1, yN, z + 0.06);
            }
            if (inBounds(x, z + 1) && grid[tileIdx(x, z + 1)] !== 1 && borderIdx < MAX_POWER_BORDER_BARS) {
              const yS = (corners ? corners[cBase + 3] : wy) + 0.055;
              const x0 = x + (wEdge.active ? wEdge.inset : 0.03);
              const x1 = x + 1 - (eEdge.active ? eEdge.inset : 0.03);
              this.placeBorderBarSegment(borderIdx++, x0, yS, z + 0.94, x1, yS, z + 0.94);
            }
          } else if (rampAxis === 'ew') {
            const nEdge = evalBoundaryEdge(elev, true, x, z - 1);
            if (nEdge.active) {
              const yW = (corners ? corners[cBase] : wy) + nEdge.yLift;
              const yE = (corners ? corners[cBase + 1] : wy) + nEdge.yLift;
              this.placeBorderBarSegment(
                borderIdx++,
                x + 0.03,
                yW,
                z + nEdge.inset,
                x + 0.97,
                yE,
                z + nEdge.inset
              );
            }
            const sEdge = evalBoundaryEdge(elev, true, x, z + 1);
            if (sEdge.active) {
              const yW = (corners ? corners[cBase + 3] : wy) + sEdge.yLift;
              const yE = (corners ? corners[cBase + 2] : wy) + sEdge.yLift;
              this.placeBorderBarSegment(
                borderIdx++,
                x + 0.03,
                yW,
                z + 1 - sEdge.inset,
                x + 0.97,
                yE,
                z + 1 - sEdge.inset
              );
            }
            if (inBounds(x - 1, z) && grid[tileIdx(x - 1, z)] !== 1 && borderIdx < MAX_POWER_BORDER_BARS) {
              const yW = (corners ? corners[cBase] : wy) + 0.055;
              const z0 = z + (nEdge.active ? nEdge.inset : 0.03);
              const z1 = z + 1 - (sEdge.active ? sEdge.inset : 0.03);
              this.placeBorderBarSegment(borderIdx++, x + 0.06, yW, z0, x + 0.06, yW, z1);
            }
            if (inBounds(x + 1, z) && grid[tileIdx(x + 1, z)] !== 1 && borderIdx < MAX_POWER_BORDER_BARS) {
              const yE = (corners ? corners[cBase + 1] : wy) + 0.055;
              const z0 = z + (nEdge.active ? nEdge.inset : 0.03);
              const z1 = z + 1 - (sEdge.active ? sEdge.inset : 0.03);
              this.placeBorderBarSegment(borderIdx++, x + 0.94, yE, z0, x + 0.94, yE, z1);
            }
          }
          continue;
        }

        // Flat plateau powered tile: compute trimmed non-overlapping bars so 90° corners never double-alpha!
        const bN = evalBoundaryEdge(elev, false, x, z - 1);
        const bS = evalBoundaryEdge(elev, false, x, z + 1);
        const bW = evalBoundaryEdge(elev, false, x - 1, z);
        const bE = evalBoundaryEdge(elev, false, x + 1, z);

        if (bN.active) {
          const x0 = x + (bW.active ? bW.inset - barHalfW : 0.02);
          const x1 = x + 1 - (bE.active ? bE.inset - barHalfW : 0.02);
          const len = Math.max(0.12, x1 - x0);
          this.dummyObj.position.set((x0 + x1) * 0.5, wy + bN.yLift, z + bN.inset);
          this.dummyObj.rotation.set(0, 0, 0);
          this.dummyObj.scale.set(len, 1, 1);
          this.dummyObj.updateMatrix();
          this.powerBorderMesh.setMatrixAt(borderIdx++, this.dummyObj.matrix);
        }

        if (bS.active) {
          const x0 = x + (bW.active ? bW.inset - barHalfW : 0.02);
          const x1 = x + 1 - (bE.active ? bE.inset - barHalfW : 0.02);
          const len = Math.max(0.12, x1 - x0);
          this.dummyObj.position.set((x0 + x1) * 0.5, wy + bS.yLift, z + 1 - bS.inset);
          this.dummyObj.rotation.set(0, 0, 0);
          this.dummyObj.scale.set(len, 1, 1);
          this.dummyObj.updateMatrix();
          this.powerBorderMesh.setMatrixAt(borderIdx++, this.dummyObj.matrix);
        }

        if (bW.active) {
          // Trim North/South ends cleanly inside horizontal bars -> zero corner overlap!
          const z0 = z + (bN.active ? bN.inset + barHalfW : 0.02);
          const z1 = z + 1 - (bS.active ? bS.inset + barHalfW : 0.02);
          const len = Math.max(0.1, z1 - z0);
          this.dummyObj.position.set(x + bW.inset, wy + bW.yLift, (z0 + z1) * 0.5);
          this.dummyObj.rotation.set(0, Math.PI * 0.5, 0);
          this.dummyObj.scale.set(len, 1, 1);
          this.dummyObj.updateMatrix();
          this.powerBorderMesh.setMatrixAt(borderIdx++, this.dummyObj.matrix);
        }

        if (bE.active) {
          const z0 = z + (bN.active ? bN.inset + barHalfW : 0.02);
          const z1 = z + 1 - (bS.active ? bS.inset + barHalfW : 0.02);
          const len = Math.max(0.1, z1 - z0);
          this.dummyObj.position.set(x + 1 - bE.inset, wy + bE.yLift, (z0 + z1) * 0.5);
          this.dummyObj.rotation.set(0, Math.PI * 0.5, 0);
          this.dummyObj.scale.set(len, 1, 1);
          this.dummyObj.updateMatrix();
          this.powerBorderMesh.setMatrixAt(borderIdx++, this.dummyObj.matrix);
        }
      }
    }

    this.dummyObj.rotation.order = 'XYZ';

    this.powerInteriorMesh.count = interiorIdx;
    this.powerInteriorMesh.instanceMatrix.needsUpdate = true;

    this.powerBorderMesh.count = borderIdx;
    if (borderIdx > 0) {
      this.powerBorderMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private placeBorderBarSegment(
    writeIdx: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number
  ): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return;

    this.scratchDir.set(dx / len, dy / len, dz / len);
    // borderBarGeo has length 1.0 along +X
    this.scratchVecA.set(1, 0, 0);
    this.dummyObj.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    this.dummyObj.quaternion.setFromUnitVectors(this.scratchVecA, this.scratchDir);
    this.dummyObj.scale.set(len, 1, 1);
    this.dummyObj.updateMatrix();
    this.powerBorderMesh.setMatrixAt(writeIdx, this.dummyObj.matrix);
    this.dummyObj.rotation.set(0, 0, 0);
  }

  /**
   * Updates the footprint-centered, edge-deduplicated local tactical cursor build grid.
   */
  private updateLocalCursorGrid(
    state: WorldState,
    tools: ClientToolState,
    elapsedSec: number
  ): void {
    const corners = this.cornerHeights;
    if (!corners) {
      this.cursorGridLines.visible = false;
      return;
    }

    const hx = tools.hoverTileX;
    const hz = tools.hoverTileZ;

    let footW = 1;
    let footH = 1;
    if (
      tools.activeTool &&
      tools.activeTool !== 'demolish' &&
      tools.activeTool !== 'copy_bp' &&
      !tools.activeBlueprint
    ) {
      const def = BUILDINGS[tools.activeTool];
      footW = def.w;
      footH = def.h;
    }

    // Center symmetrically on (hx + w * 0.5, hz + h * 0.5)
    const centerX = hx + footW * 0.5;
    const centerZ = hz + footH * 0.5;
    const halfSpan = 3.5 + (Math.max(footW, footH) - 1) * 0.5;
    const maxDist = halfSpan + 0.45;

    const minTileX = Math.max(0, Math.floor(centerX - halfSpan));
    const maxTileX = Math.min(MAP_SIZE - 1, Math.ceil(centerX + halfSpan) - 1);
    const minTileZ = Math.max(0, Math.floor(centerZ - halfSpan));
    const maxTileZ = Math.min(MAP_SIZE - 1, Math.ceil(centerZ + halfSpan) - 1);

    const isDemolish = tools.activeTool === 'demolish';
    const baseElev = state.elevations[tileIdx(hx, hz)];
    const shimmer = 0.92 + 0.08 * Math.sin(elapsedSec * 4.0);
    const lift = 0.048;

    const isTileBlocked = (tx: number, tz: number): boolean => {
      if (!inBounds(tx, tz)) return true;
      const tIdx = tileIdx(tx, tz);
      return (
        state.ramps[tIdx] === 1 ||
        state.buildingGrid[tIdx] > 0 ||
        state.elevations[tIdx] !== baseElev
      );
    };

    let vOut = 0;

    const pushSeg = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      blocked: boolean
    ): void => {
      if (vOut + 2 > CURSOR_GRID_MAX_VERTS) return;

      const dA = Math.hypot(ax - centerX, az - centerZ);
      const dB = Math.hypot(bx - centerX, bz - centerZ);
      if (dA >= maxDist && dB >= maxDist) return;

      const tA = Math.max(0, 1 - dA / maxDist);
      const tB = Math.max(0, 1 - dB / maxDist);
      const wA = tA * tA * shimmer;
      const wB = tB * tB * shimmer;

      let rBase: number;
      let gBase: number;
      let bBase: number;

      if (isDemolish) {
        rBase = 0.98;
        gBase = 0.36;
        bBase = 0.46;
      } else if (blocked) {
        rBase = 0.85;
        gBase = 0.52;
        bBase = 0.2;
      } else {
        rBase = 0.22;
        gBase = 0.74;
        bBase = 0.98;
      }

      const pBase = vOut * 3;
      this.cursorGridPositions[pBase] = ax;
      this.cursorGridPositions[pBase + 1] = ay;
      this.cursorGridPositions[pBase + 2] = az;
      this.cursorGridPositions[pBase + 3] = bx;
      this.cursorGridPositions[pBase + 4] = by;
      this.cursorGridPositions[pBase + 5] = bz;

      this.cursorGridColors[pBase] = rBase * wA;
      this.cursorGridColors[pBase + 1] = gBase * wA;
      this.cursorGridColors[pBase + 2] = bBase * wA;
      this.cursorGridColors[pBase + 3] = rBase * wB;
      this.cursorGridColors[pBase + 4] = gBase * wB;
      this.cursorGridColors[pBase + 5] = bBase * wB;

      vOut += 2;
    };

    // Deduplicated grid emission: each interior shared edge is emitted ONCE!
    for (let tz = minTileZ; tz <= maxTileZ; tz++) {
      for (let tx = minTileX; tx <= maxTileX; tx++) {
        const idx = tileIdx(tx, tz);
        const cBase = idx * 4;
        const hNW = corners[cBase] + lift;
        const hNE = corners[cBase + 1] + lift;
        const hSE = corners[cBase + 2] + lift;
        const hSW = corners[cBase + 3] + lift;

        const hereBlocked = isTileBlocked(tx, tz);
        const insideMultiFootprintNorth =
          (footW > 1 || footH > 1) &&
          tx >= hx &&
          tx < hx + footW &&
          tz > hz &&
          tz < hz + footH;
        const insideMultiFootprintWest =
          (footW > 1 || footH > 1) &&
          tz >= hz &&
          tz < hz + footH &&
          tx > hx &&
          tx < hx + footW;

        // Always emit North edge (unless strictly interior to a multi-tile building hover footprint)
        if (!insideMultiFootprintNorth) {
          const northBlocked = hereBlocked || (tz > minTileZ && isTileBlocked(tx, tz - 1));
          pushSeg(tx, hNW, tz, tx + 1, hNE, tz, northBlocked);
        }

        // Always emit West edge (unless strictly interior to a multi-tile building hover footprint)
        if (!insideMultiFootprintWest) {
          const westBlocked = hereBlocked || (tx > minTileX && isTileBlocked(tx - 1, tz));
          pushSeg(tx, hNW, tz, tx, hSW, tz + 1, westBlocked);
        }

        // Emit South edge ONLY on outer row OR across a cliff height step
        if (tz === maxTileZ) {
          pushSeg(tx, hSW, tz + 1, tx + 1, hSE, tz + 1, hereBlocked);
        } else {
          const nbSBase = tileIdx(tx, tz + 1) * 4;
          const nbNW = corners[nbSBase] + lift;
          const nbNE = corners[nbSBase + 1] + lift;
          if (Math.abs(hSW - nbNW) > 0.08 || Math.abs(hSE - nbNE) > 0.08) {
            pushSeg(tx, hSW, tz + 1, tx + 1, hSE, tz + 1, true);
          }
        }

        // Emit East edge ONLY on outer column OR across a cliff height step
        if (tx === maxTileX) {
          pushSeg(tx + 1, hNE, tz, tx + 1, hSE, tz + 1, hereBlocked);
        } else {
          const nbEBase = tileIdx(tx + 1, tz) * 4;
          const nbNW = corners[nbEBase] + lift;
          const nbSW = corners[nbEBase + 3] + lift;
          if (Math.abs(hNE - nbNW) > 0.08 || Math.abs(hSE - nbSW) > 0.08) {
            pushSeg(tx + 1, hNE, tz, tx + 1, hSE, tz + 1, true);
          }
        }
      }
    }

    const posAttr = this.cursorGridLines.geometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    const colAttr = this.cursorGridLines.geometry.getAttribute('color') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    this.cursorGridLines.geometry.setDrawRange(0, vOut);
  }

  private orientCylBetween(
    mesh: THREE.InstancedMesh,
    writeIdx: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    radiusScale = 1.0
  ): boolean {
    this.scratchVecA.set(ax, ay, az);
    this.scratchVecB.set(bx, by, bz);
    this.scratchDir.subVectors(this.scratchVecB, this.scratchVecA);
    const len = this.scratchDir.length();
    if (len < 0.005) return false;

    this.scratchDir.divideScalar(len);
    this.dummyObj.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    this.dummyObj.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
    this.dummyObj.scale.set(radiusScale, len, radiusScale);
    this.dummyObj.updateMatrix();
    mesh.setMatrixAt(writeIdx, this.dummyObj.matrix);
    this.dummyObj.rotation.set(0, 0, 0);
    return true;
  }

  /**
   * Renders crisp 3D Relay Pylon ground coverage ring segments (breaking cleanly at cliffs)
   * and 3D overhead catenary preview cables matching exact Zipline/Pylon sag & anchor heights!
   */
  private updatePylonPreviewRingAndLinks(
    state: WorldState,
    cx: number,
    cz: number,
    valid: boolean,
    pulse: number
  ): void {
    // 1. Crisp 3D ground ring segments (breaks across cliff drops |y0 - y1| > 0.45)
    let ringSegWrite = 0;
    for (let i = 0; i < PYLON_RING_SEGMENTS; i++) {
      const a0 = (i / PYLON_RING_SEGMENTS) * Math.PI * 2;
      const a1 = ((i + 0.78) / PYLON_RING_SEGMENTS) * Math.PI * 2;

      const x0 = cx + Math.cos(a0) * PYLON_POWER_RADIUS;
      const z0 = cz + Math.sin(a0) * PYLON_POWER_RADIUS;
      const x1 = cx + Math.cos(a1) * PYLON_POWER_RADIUS;
      const z1 = cz + Math.sin(a1) * PYLON_POWER_RADIUS;

      if (!inBounds(Math.floor(x0), Math.floor(z0)) || !inBounds(Math.floor(x1), Math.floor(z1))) {
        continue;
      }

      const y0 = this.sampleSurfaceHeight(state, x0, z0) + 0.075;
      const y1 = this.sampleSurfaceHeight(state, x1, z1) + 0.075;
      if (Math.abs(y0 - y1) > 0.45) continue;

      if (this.orientCylBetween(this.pylonRingMesh, ringSegWrite, x0, y0, z0, x1, y1, z1, 1.0)) {
        ringSegWrite++;
      }
    }

    this.pylonRingMesh.count = ringSegWrite;
    if (ringSegWrite > 0) {
      this.pylonRingMesh.instanceMatrix.needsUpdate = true;
      this.pylonRingMat.color.setHex(valid ? 0x38bdf8 : 0xf59e0b);
      this.pylonRingMat.opacity = 0.78 + 0.18 * pulse;
      this.pylonRingMesh.visible = true;
    }

    // 2. Crisp 3D overhead catenary beams matching exact anchor heights & sag formula:
    //    y + 3.50 for relay_pylon, y + 3.20 for anchor_core / outpost_alpha / orbital_spire
    const maxD2 = PYLON_LINK_RANGE * PYLON_LINK_RANGE;
    const candidates: Array<{
      nx: number;
      nz: number;
      anchorY: number;
      d2: number;
    }> = [];

    for (const b of Object.values(state.buildings)) {
      if (
        b.type !== 'anchor_core' &&
        b.type !== 'outpost_alpha' &&
        b.type !== 'orbital_spire' &&
        b.type !== 'relay_pylon'
      ) {
        continue;
      }
      const nx = b.x + b.w * 0.5;
      const nz = b.z + b.h * 0.5;
      const dx = nx - cx;
      const dz = nz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.25 && d2 <= maxD2) {
        const nodeBaseY = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        const anchorOffset = b.type === 'relay_pylon' ? 3.5 : 3.2;
        candidates.push({
          nx,
          nz,
          anchorY: nodeBaseY + anchorOffset,
          d2,
        });
      }
    }

    candidates.sort((a, b) => a.d2 - b.d2);
    const linkCount = Math.min(3, candidates.length, MAX_PYLON_PREVIEW_LINKS);

    if (linkCount > 0) {
      const hoverGroundY = terrainHeightAt(state, cx, cz);
      const startY = hoverGroundY + 3.5;
      let segWrite = 0;

      // Vertical mast guide from top of 1.55m preview box up to y + 3.50 cable apex
      if (
        this.orientCylBetween(
          this.pylonLinkMesh,
          segWrite,
          cx,
          hoverGroundY + 1.55,
          cz,
          cx,
          startY,
          cz,
          0.75
        )
      ) {
        segWrite++;
      }

      for (let i = 0; i < linkCount; i++) {
        const c = candidates[i];
        const endY = c.anchorY;
        const dist = Math.hypot(c.nx - cx, c.nz - cz);
        const sag = Math.min(1.1, 0.16 + dist * 0.032);

        for (let s = 0; s < PYLON_PREVIEW_CATENARY_STEPS; s++) {
          if (segWrite >= MAX_PYLON_LINK_SEGMENTS) break;
          const t0 = s / PYLON_PREVIEW_CATENARY_STEPS;
          const t1 = (s + 1) / PYLON_PREVIEW_CATENARY_STEPS;

          const x0 = cx + (c.nx - cx) * t0;
          const z0 = cz + (c.nz - cz) * t0;
          const y0 = startY + (endY - startY) * t0 - sag * 4 * t0 * (1 - t0);

          const x1 = cx + (c.nx - cx) * t1;
          const z1 = cz + (c.nz - cz) * t1;
          const y1 = startY + (endY - startY) * t1 - sag * 4 * t1 * (1 - t1);

          if (this.orientCylBetween(this.pylonLinkMesh, segWrite, x0, y0, z0, x1, y1, z1, 1.0)) {
            segWrite++;
          }
        }
      }

      this.pylonLinkMesh.count = segWrite;
      if (segWrite > 0) {
        this.pylonLinkMesh.instanceMatrix.needsUpdate = true;
        this.pylonLinkMat.color.setHex(valid ? 0x7dd3fc : 0xfbbf24);
        this.pylonLinkMat.opacity = 0.68 + 0.24 * pulse;
        this.pylonLinkMesh.visible = true;
      }
    }
  }

  /**
   * Samples center AND all 4 tile corners across the footprint so hover preview frames
   * never sink halfway under sloped ramp surfaces!
   */
  private getMaxFootprintHeight(
    state: WorldState,
    x: number,
    z: number,
    w: number,
    h: number
  ): number {
    let maxY = -Infinity;
    const corners = this.cornerHeights;

    for (let dz = 0; dz < h; dz++) {
      for (let dx = 0; dx < w; dx++) {
        const tx = x + dx;
        const tz = z + dz;
        const centerY = this.sampleSurfaceHeight(state, tx + 0.5, tz + 0.5);
        if (centerY > maxY) maxY = centerY;

        if (corners && inBounds(tx, tz)) {
          const cBase = tileIdx(tx, tz) * 4;
          for (let k = 0; k < 4; k++) {
            const cy = corners[cBase + k];
            if (cy > maxY) maxY = cy;
          }
        }
      }
    }
    return Number.isFinite(maxY) ? maxY : 0;
  }

  private sampleSurfaceHeight(state: WorldState, wx: number, wz: number): number {
    const simY = terrainHeightAt(state, wx, wz);
    if (!this.cornerHeights) {
      return simY;
    }

    const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(wx)));
    const iz = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(wz)));
    const fx = THREE.MathUtils.clamp(wx - ix, 0, 1);
    const fz = THREE.MathUtils.clamp(wz - iz, 0, 1);

    const cBase = tileIdx(ix, iz) * 4;
    const hNW = this.cornerHeights[cBase];
    const hNE = this.cornerHeights[cBase + 1];
    const hSE = this.cornerHeights[cBase + 2];
    const hSW = this.cornerHeights[cBase + 3];

    const top = hNW + (hNE - hNW) * fx;
    const bot = hSW + (hSE - hSW) * fx;
    return top + (bot - top) * fz;
  }

  private clearStaticGroup(): void {
    this.clearableResourceGroups = [];
    this.lastOccupancyChecksum = -1;

    this.quartzSpireMat = null;
    this.vitaBulbMat = null;
    this.vitaSporeMat = null;
    this.vitaSporeMesh = null;
    this.sporeSeeds = [];

    this.floraMesh = null;
    this.floraSeeds = [];

    this.atmoMoteMesh = null;
    this.atmoMoteMat = null;
    this.atmoMoteSeeds = [];

    const disposedGeos = new Set<THREE.BufferGeometry>();
    const disposedMats = new Set<THREE.Material>();

    while (this.staticGroup.children.length > 0) {
      const child = this.staticGroup.children[0];
      this.staticGroup.remove(child);

      if (child instanceof THREE.Mesh) {
        if (!disposedGeos.has(child.geometry)) {
          disposedGeos.add(child.geometry);
          child.geometry.dispose();
        }
        if (Array.isArray(child.material)) {
          for (const m of child.material) {
            if (!disposedMats.has(m)) {
              disposedMats.add(m);
              m.dispose();
            }
          }
        } else if (!disposedMats.has(child.material)) {
          disposedMats.add(child.material);
          child.material.dispose();
        }
      }
    }
  }

  dispose(): void {
    this.clearStaticGroup();
    for (const pair of this.beltPreviewGeoCache.values()) {
      pair.treadGeo.dispose();
      pair.frameGeo.dispose();
    }
    this.beltPreviewGeoCache.clear();
    this.beltPreviewSlots.length = 0;
    this.activeBeltPreviewCount = 0;

    for (const geo of this.hoverSpriteGeoCache.values()) {
      geo.dispose();
    }
    this.hoverSpriteGeoCache.clear();
    this.hoverSpriteMat.dispose();
    this.hoverPylonGeo.dispose();
    this.hoverPylonFillMat.dispose();
    this.hoverPylonWireMat.dispose();

    for (const geo of this.hoverLogisticsGeoCache.values()) {
      geo.dispose();
    }
    this.hoverLogisticsGeoCache.clear();
    this.hoverLogisticsFillMat.dispose();
    this.hoverLogisticsWireMat.dispose();

    this.beltPreviewValidTreadMat.dispose();
    this.beltPreviewInvalidTreadMat.dispose();
    this.beltPreviewValidFrameMat.dispose();
    this.beltPreviewInvalidFrameMat.dispose();
  }
}
