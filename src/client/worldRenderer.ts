import * as THREE from 'three';
import {
  CORE_POWER_RADIUS,
  DIR_DX,
  DIR_DZ,
  ELEVATION_HEIGHT,
  inBounds,
  MAP_SIZE,
  OUTPOST_POWER_RADIUS,
  PYLON_LINK_RANGE,
  PYLON_POWER_RADIUS,
  rotateDir,
  tileIdx,
} from '../shared/constants.ts';
import { canPlaceBuilding, isBuildingUnlocked } from '../shared/mapGen.ts';
import { BUILDINGS } from '../shared/registry.ts';
import type { BuildingType, Dir, ResourceKind, WorldState } from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';
import type { ClientToolState } from './clientTypes.ts';
import { getWorldTextures } from './textureLibrary.ts';
import type { WorldTextureSet } from './textureLibrary.ts';
import {
  TOROIDAL_ATLAS_INNER_SPAN,
  TOROIDAL_QUAD_ORIGINS,
  createUvBoxGeometry,
  createUvCylinderGeometry,
  remapGeometryToAtlasCell,
} from './uvAtlas.ts';

const TOTAL_TILES = MAP_SIZE * MAP_SIZE;
const MAX_PREVIEW_INSTANCES = 160;
const MAX_PREVIEW_FRAME_BARS = MAX_PREVIEW_INSTANCES * 4;
const MAX_POWER_BORDER_BARS = TOTAL_TILES * 2;
const MAX_POWER_NODES = 128;
const NODE_AURA_DASHES = 36;
const PYLON_RING_SEGMENTS = 72;
const MAX_PYLON_PREVIEW_LINKS = 6;
const PYLON_PREVIEW_CATENARY_STEPS = 10;
const MAX_PYLON_LINK_SEGMENTS = MAX_PYLON_PREVIEW_LINKS * PYLON_PREVIEW_CATENARY_STEPS + 4;
const CURSOR_GRID_SPAN = 8; // Covers up to 8x8 tiles centered on 1x1 or 2x2 footprints
const CURSOR_GRID_MAX_VERTS = (CURSOR_GRID_SPAN + 2) * (CURSOR_GRID_SPAN + 2) * 4 + 64;
const DIORAMA_SKIRT_Y = -2.4;
const NEST_CLEARANCE_RADIUS = 2.25;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

const POWER_OVERLAY_TOOLS: ReadonlySet<string> = new Set([
  'relay_pylon',
  'mining_rig',
  'refiner',
  'assembler',
  'planter',
  'thermal_bank',
  'pulse_turret',
  'stash_port',
]);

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
  // Anchor Core (4x4 at 46..49, 66..69) -> 8x8 apron 44..51, 64..71
  {
    xMin: 44,
    xMax: 51,
    zMin: 64,
    zMax: 71,
    coreXMin: 46,
    coreXMax: 49,
    coreZMin: 66,
    coreZMax: 69,
    accentHex: 0x38bdf8,
  },
  // Outpost Alpha (3x3 at 24..26, 24..26) -> 7x7 apron 22..28, 22..28
  {
    xMin: 22,
    xMax: 28,
    zMin: 22,
    zMax: 28,
    coreXMin: 24,
    coreXMax: 26,
    coreZMin: 24,
    coreZMax: 26,
    accentHex: 0xf59e0b,
  },
  // Orbital Spire (4x4 at 74..77, 16..19) -> 8x8 apron 72..79, 14..21
  {
    xMin: 72,
    xMax: 79,
    zMin: 14,
    zMax: 21,
    coreXMin: 74,
    coreXMax: 77,
    coreZMin: 16,
    coreZMax: 19,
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

interface SporeMoteSeed {
  wx: number;
  wy: number;
  wz: number;
  phase: number;
  speed: number;
  amp: number;
  orbit: number;
  scale: number;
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
    metalness: 0.36,
    emissiveMap: tex.facilityAtlasEmissive,
    emissive: 0xffffff,
    emissiveIntensity: 0.85,
  });
}

/**
 * Creates a MeshStandardMaterial that samples a toroidal-padded quadrant of a 2x2 ClampToEdge
 * PBR Atlas (`biomeAtlas` or `overlayAtlas`) via `textureGrad` with dFdx/dFdy before `fract()`,
 * preserving 100% seamless hardware anisotropic mipmapping & bump relief with zero gutter seams!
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

  mat.customProgramCacheKey = () => `toroidal-atlas-${opts.cacheKey}-${ox}-${oy}`;
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
vec4 sampleToroidalAtlas(sampler2D atlas, vec2 worldTileUV, vec2 quadOrigin) {
  vec2 dx = dFdx(worldTileUV) * ${span};
  vec2 dy = dFdy(worldTileUV) * ${span};
  vec2 uv = quadOrigin + fract(worldTileUV) * ${span};
  return textureGrad(atlas, uv, dx, dy);
}`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec4 sampledDiffuseColor = sampleToroidalAtlas( map, vMapUv, vec2( ${ox}, ${oy} ) );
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
    return vec2( dBx, dBy );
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
 * Heavy sloped steel/concrete ramp retaining curb (1.0m unit length along Z) mapped into
 * `facility_atlas`: inner/outer vertical faces (`px`/`nx`) display `'hazard_bumper'`
 * (45° black-and-amber caution stripes framed by bolted steel rails!) and top face (`py`)
 * displays corrugated `'steel_ribbing'`, with bolted `'amber_casing'` top tie-plates.
 */
function createRampCurbGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Upper visible retaining rail (y = -0.01 .. +0.24)
  const upperRail = createUvBoxGeometry(0.19, 0.25, 1.0, {
    px: 'hazard_bumper',
    nx: 'hazard_bumper',
    py: 'steel_ribbing',
    pz: 'slate_armor',
    nz: 'slate_armor',
    ny: 'slate_armor',
  });
  upperRail.translate(0, 0.115, 0);
  parts.push(upperRail);

  // Lower sub-deck foundation skirt sealing underside into sloped ramp bank
  const lowerSkirt = createUvBoxGeometry(0.2, 0.27, 1.0, 'slate_armor');
  lowerSkirt.translate(0, -0.145, 0);
  parts.push(lowerSkirt);

  // Sheared top tie-cleats mapped to `'amber_casing'` via remapGeometryToAtlasCell
  const shearMat = new THREE.Matrix4().makeShear(0, 0, 0, 0, 0.42, 0);
  for (const zOff of [-0.34, 0.32]) {
    const cleat = new THREE.BoxGeometry(0.118, 0.024, 0.16);
    cleat.applyMatrix4(shearMat);
    remapGeometryToAtlasCell(cleat, 'amber_casing', true);
    cleat.translate(0, 0.248, zOff);
    parts.push(cleat);
  }

  return mergeNonIndexedGeometries(parts);
}

/**
 * Octagonal industrial ramp guide bollard mapped into `'hazard_bumper'`, `'amber_casing'`,
 * `'slate_armor'`, and self-illuminated `'louver_vent'` beacon slits in `facility_atlas`.
 */
function createRampBollardGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const baseFlange = createUvCylinderGeometry(
    0.112,
    0.124,
    0.08,
    8,
    'slate_armor',
    'slate_armor',
    false,
    2
  );
  baseFlange.translate(0, 0.04, 0);
  parts.push(baseFlange);

  const hazardShaft = createUvCylinderGeometry(
    0.086,
    0.094,
    0.26,
    8,
    'hazard_bumper',
    'amber_casing',
    false,
    2
  );
  hazardShaft.translate(0, 0.21, 0);
  parts.push(hazardShaft);

  const beaconBand = createUvCylinderGeometry(
    0.09,
    0.09,
    0.085,
    8,
    'louver_vent',
    'amber_casing',
    false,
    2
  );
  beaconBand.translate(0, 0.382, 0);
  parts.push(beaconBand);

  const topCap = createUvCylinderGeometry(
    0.072,
    0.092,
    0.048,
    8,
    'amber_casing',
    'roof_hatch',
    false,
    2
  );
  topCap.translate(0, 0.448, 0);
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

  // Clean Power Coverage Overlay + Permanent Emitter Ground Rings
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
    this.colorValidFill = new THREE.Color(0x10b981);
    this.colorValidRim = new THREE.Color(0x38bdf8);
    this.colorInvalidFill = new THREE.Color(0xf43f5e);
    this.colorInvalidRim = new THREE.Color(0xf59e0b);
    this.colorDemolishRim = new THREE.Color(0xfb7185);
    this.colorCyanArrow = new THREE.Color(0x38bdf8);
    this.colorEmeraldArrow = new THREE.Color(0x34d399);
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

    // 1C. Permanent Subtle Ground Ring Decals (>= baseY + 0.042 + polygonOffset for zero Z-fighting)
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
    this.cursorGridLines.renderOrder = 3;
    this.dynamicGroup.add(this.cursorGridLines);

    // 3. Footprint Preview Translucent Volume Boxes
    const unitBoxGeo = new THREE.BoxGeometry(0.96, 1, 0.96);
    unitBoxGeo.translate(0, 0.5, 0);
    this.previewBoxMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.22,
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
    this.previewBoxMesh.renderOrder = 4;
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
    this.previewFrameBarMesh.renderOrder = 5;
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
  }

  buildStaticTerrain(state: WorldState): void {
    this.clearStaticGroup();
    this.lastPowerChecksum = -1;
    this.lastPowerNodesChecksum = -1;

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

    // Step 2: Build TWO dedicated static terrain meshes:
    //   2A) terrainTopMesh (splatted multi-biome plateaus + ramps)
    //   2B) cliffStrataMesh (all stratified cliff walls & diorama skirt mapped with cliff_strata.jpg)
    const topPositions: number[] = [];
    const topNormals: number[] = [];
    const topColors: number[] = [];
    const topUvs: number[] = [];
    const topBiomeWeights: number[] = []; // vec4(canyonW, ridgeW, padW, bioMossW)
    const topFerriumWeights: number[] = []; // float
    const topCorruptionWeights: number[] = []; // float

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
      bioW: number;
      ferriumW: number;
      corruptW: number;
    }

    const makeVertData = (): TopVertexData => ({
      r: 1,
      g: 1,
      b: 1,
      canyonW: 0,
      ridgeW: 0,
      padW: 0,
      bioW: 0,
      ferriumW: 0,
      corruptW: 0,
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
        da.bioW,
        db.canyonW,
        db.ridgeW,
        db.padW,
        db.bioW,
        dc.canyonW,
        dc.ridgeW,
        dc.padW,
        dc.bioW
      );
      topFerriumWeights.push(da.ferriumW, db.ferriumW, dc.ferriumW);
      topCorruptionWeights.push(da.corruptW, db.corruptW, dc.corruptW);
    };

    const cliffRimCol = new THREE.Color();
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

      // Neutral/warm lighting tint in 0.76..1.06 so cliff_strata.jpg hand-painted colors shine!
      const wave = 0.03 * Math.sin((lx + rx) * 0.18 + (lz + rz) * 0.14);
      if (elev >= 2) {
        cliffRimCol.setRGB(0.96 + wave, 1.01 + wave, 1.08);
        cliffMidCol.setRGB(0.88 + wave, 0.93 + wave, 1.0);
        cliffFootCol.setRGB(0.68, 0.73, 0.8);
      } else if (elev === 1) {
        cliffRimCol.setRGB(1.06 + wave, 1.01 + wave, 0.95);
        cliffMidCol.setRGB(0.97 + wave, 0.94 + wave, 0.9);
        cliffFootCol.setRGB(0.72, 0.7, 0.72);
      } else {
        cliffRimCol.setRGB(0.92 + wave, 0.94 + wave, 0.98);
        cliffMidCol.setRGB(0.82 + wave, 0.85 + wave, 0.9);
        cliffFootCol.setRGB(0.62, 0.65, 0.72);
      }

      const uL = (lx + lz) * 0.22;
      const uR = (rx + rz) * 0.22;
      const refTop = Math.max(tL, tR);
      const uvV = (y: number): number => 0.96 - (refTop - y) * 0.36;

      const yMidL = THREE.MathUtils.lerp(tL, botL, 0.65);
      const yMidR = THREE.MathUtils.lerp(tR, botR, 0.65);

      // Upper 65% strata band
      pushWallTri(
        lx,
        tL,
        lz,
        uL,
        uvV(tL),
        cliffRimCol,
        lx,
        yMidL,
        lz,
        uL,
        uvV(yMidL),
        cliffMidCol,
        rx,
        yMidR,
        rz,
        uR,
        uvV(yMidR),
        cliffMidCol
      );
      pushWallTri(
        lx,
        tL,
        lz,
        uL,
        uvV(tL),
        cliffRimCol,
        rx,
        yMidR,
        rz,
        uR,
        uvV(yMidR),
        cliffMidCol,
        rx,
        tR,
        rz,
        uR,
        uvV(tR),
        cliffRimCol
      );

      // Basal 35% AO band
      pushWallTri(
        lx,
        yMidL,
        lz,
        uL,
        uvV(yMidL),
        cliffMidCol,
        lx,
        botL,
        lz,
        uL,
        uvV(botL),
        cliffFootCol,
        rx,
        botR,
        rz,
        uR,
        uvV(botR),
        cliffFootCol
      );
      pushWallTri(
        lx,
        yMidL,
        lz,
        uL,
        uvV(yMidL),
        cliffMidCol,
        rx,
        botR,
        rz,
        uR,
        uvV(botR),
        cliffFootCol,
        rx,
        yMidR,
        rz,
        uR,
        uvV(yMidR),
        cliffMidCol
      );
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
     * Computes multi-biome splat weights + clean neutral lighting/AO factor (0.72..1.08)
     * so vibrant hand-painted textures shine without dark vertex muddying!
     */
    const computeTopCornerData = (
      gx: number,
      gz: number,
      myCornerY: number,
      elev: number,
      isRamp: boolean,
      out: TopVertexData
    ): void => {
      let canyonW = elev === 1 ? 1.0 : 0.0;
      let ridgeW = elev >= 2 ? 1.0 : 0.0;
      let padW = isRamp ? 0.92 : 0.0;
      let bioW = 0.0;
      let ferriumW = 0.0;

      if (!isRamp) {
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
          // Aether Quartz craters reveal fractured cyan-veined Aether granite!
          const qSat = THREE.MathUtils.clamp(qSum / 1.42, 0, 1);
          ridgeW = THREE.MathUtils.lerp(ridgeW, 1.0, qSat * 0.92);
          canyonW *= 1 - qSat * 0.92;
        }
      }

      // Subtle continuous macro sun-dapple + per-vertex cliff AO / rim highlight (0.72..1.08)
      const macroShade =
        1.0 +
        0.035 * Math.sin(gx * 0.14 + gz * 0.11) +
        0.025 * Math.cos(gx * 0.27 - gz * 0.21);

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
        const dropScale = Math.min(1.2, maxHigherDrop / ELEVATION_HEIGHT);
        const ao = Math.min(0.28, (0.08 + higherCount * 0.065) * dropScale);
        shade *= 1.0 - ao;
      } else if (lowerCount > 0 && !isRamp) {
        const dropScale = Math.min(1.15, maxLowerDrop / ELEVATION_HEIGHT);
        const boost = Math.min(0.08, (0.025 + lowerCount * 0.018) * dropScale);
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

      shade = THREE.MathUtils.clamp(shade, 0.72, 1.08);
      out.r = shade;
      out.g = shade;
      out.b = shade;
      out.canyonW = canyonW;
      out.ridgeW = ridgeW;
      out.padW = padW;
      out.bioW = bioW;
      out.ferriumW = ferriumW;
      out.corruptW = corruptW;
    };

    const ferriumTiles: Array<[number, number]> = [];
    const quartzTiles: Array<[number, number]> = [];
    const vitaTiles: Array<[number, number]> = [];

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        const elev = state.elevations[idx];
        const isRamp = state.ramps[idx] === 1;
        const res = state.resources[idx];

        if (res === 'ferrium') ferriumTiles.push([x, z]);
        else if (res === 'quartz') quartzTiles.push([x, z]);
        else if (res === 'vita_patch') vitaTiles.push([x, z]);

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
        dCenter.bioW = (dNW.bioW + dNE.bioW + dSE.bioW + dSW.bioW) * 0.25;
        dCenter.ferriumW = (dNW.ferriumW + dNE.ferriumW + dSE.ferriumW + dSW.ferriumW) * 0.25;
        dCenter.corruptW = (dNW.corruptW + dNE.corruptW + dSE.corruptW + dSW.corruptW) * 0.25;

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

    // 2A. Multi-Biome Splatted Top Terrain Mesh (2 unified toroidal PBR Atlases via textureGrad!)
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
      'aFerriumWeight',
      new THREE.Float32BufferAttribute(topFerriumWeights, 1)
    );
    terrainTopGeo.setAttribute(
      'aCorruptionWeight',
      new THREE.Float32BufferAttribute(topCorruptionWeights, 1)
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

    terrainTopMat.customProgramCacheKey = () => 'sector-terrain-dual-atlas-splat-v3';
    terrainTopMat.onBeforeCompile = (shader) => {
      shader.uniforms.uBiomeAtlas = { value: tex.biomeAtlasAlbedo };
      shader.uniforms.uOverlayAtlas = { value: tex.overlayAtlasAlbedo };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 aBiomeWeights;
attribute float aFerriumWeight;
attribute float aCorruptionWeight;
varying vec4 vBiomeWeights;
varying float vFerriumWeight;
varying float vCorruptionWeight;
varying vec2 vWorldXZ;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vBiomeWeights = aBiomeWeights;
vFerriumWeight = aFerriumWeight;
vCorruptionWeight = aCorruptionWeight;
vWorldXZ = position.xz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uBiomeAtlas;
uniform sampler2D uOverlayAtlas;
varying vec4 vBiomeWeights;
varying float vFerriumWeight;
varying float vCorruptionWeight;
varying vec2 vWorldXZ;

vec4 sampleToroidalAtlas(sampler2D atlas, vec2 worldTileUV, vec2 quadOrigin) {
  vec2 dx = dFdx(worldTileUV) * ${spanStr};
  vec2 dy = dFdy(worldTileUV) * ${spanStr};
  vec2 uv = quadOrigin + fract(worldTileUV) * ${spanStr};
  return textureGrad(atlas, uv, dx, dy);
}`
        )
        .replace(
          '#include <bumpmap_pars_fragment>',
          `#ifdef USE_BUMPMAP
  uniform sampler2D bumpMap;
  uniform float bumpScale;

  vec2 dHdxy_fwd() {
    vec2 tileUV = vWorldXZ * 0.18;
    vec2 dSTdx = dFdx( tileUV ) * ${spanStr};
    vec2 dSTdy = dFdy( tileUV ) * ${spanStr};
    vec2 domOrigin = vBiomeWeights.y > 0.45
      ? vec2( ${blX}, ${blY} )
      : ( vBiomeWeights.x > 0.45 ? vec2( ${trX}, ${trY} ) : vec2( ${tlX}, ${tlY} ) );
    vec2 uvBase = domOrigin + fract( tileUV ) * ${spanStr};
    float Hll = bumpScale * textureGrad( bumpMap, uvBase, dSTdx, dSTdy ).x;
    float dBx = bumpScale * textureGrad( bumpMap, uvBase + dSTdx, dSTdx, dSTdy ).x - Hll;
    float dBy = bumpScale * textureGrad( bumpMap, uvBase + dSTdy, dSTdx, dSTdy ).x - Hll;
    return vec2( dBx, dBy );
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
          `vec2 biomeUV = vWorldXZ * 0.18;
vec3 basinCol = sampleToroidalAtlas( uBiomeAtlas, biomeUV, vec2( ${tlX}, ${tlY} ) ).rgb;
vec3 canyonCol = sampleToroidalAtlas( uBiomeAtlas, biomeUV, vec2( ${trX}, ${trY} ) ).rgb;
vec3 ridgeCol = sampleToroidalAtlas( uBiomeAtlas, biomeUV, vec2( ${blX}, ${blY} ) ).rgb;

vec3 padCol = sampleToroidalAtlas( uOverlayAtlas, vWorldXZ * 0.5, vec2( ${tlX}, ${tlY} ) ).rgb;
vec3 bioCol = sampleToroidalAtlas( uOverlayAtlas, vWorldXZ * 0.28, vec2( ${trX}, ${trY} ) ).rgb;
vec3 ferriumCol = sampleToroidalAtlas( uOverlayAtlas, vWorldXZ * 0.25, vec2( ${blX}, ${blY} ) ).rgb;
vec3 corruptCol = sampleToroidalAtlas( uOverlayAtlas, vWorldXZ * 0.26, vec2( ${brX}, ${brY} ) ).rgb;

float canyonW = clamp( vBiomeWeights.x, 0.0, 1.0 );
float ridgeW = clamp( vBiomeWeights.y, 0.0, 1.0 );
float padW = clamp( vBiomeWeights.z, 0.0, 1.0 );
float bioW = clamp( vBiomeWeights.w, 0.0, 1.0 );
float ferriumW = clamp( vFerriumWeight, 0.0, 1.0 );
float corruptW = clamp( vCorruptionWeight, 0.0, 1.0 );

float basinW = max( 0.0, 1.0 - canyonW - ridgeW );
float biomeSum = max( 0.0001, basinW + canyonW + ridgeW );
vec3 splatAlbedo = ( basinCol * basinW + canyonCol * canyonW + ridgeCol * ridgeW ) / biomeSum;

splatAlbedo = mix( splatAlbedo, ferriumCol, ferriumW );
splatAlbedo = mix( splatAlbedo, bioCol, bioW );
splatAlbedo = mix( splatAlbedo, corruptCol, corruptW );
splatAlbedo = mix( splatAlbedo, padCol, padW );

diffuseColor.rgb *= splatAlbedo;`
        );
    };

    const terrainTopMesh = new THREE.Mesh(terrainTopGeo, terrainTopMat);
    terrainTopMesh.name = 'SectorTerrainMesh';
    terrainTopMesh.castShadow = true;
    terrainTopMesh.receiveShadow = true;
    this.staticGroup.add(terrainTopMesh);

    // 2B. Stratified Cliff Walls & Diorama Skirt Mesh (biomeAtlas bottomRight quadrant!)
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
        bumpScale: 0.06,
        roughness: 0.82,
        metalness: 0.08,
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

    // Step 4: Crisp Low-Profile Textured 3D Landmark Foundation Decks & Flush Mitered Trim
    this.buildLandmarkApronTrim(state, facilityAtlasMat);

    // Step 5: Seamless Mitered Cliff Cornice Lips (with 90° Corner Caps + Ramp Wing-Walls), Buttresses & Talus
    this.buildCliffArchitecture(state, corners, isNearNest);

    // Step 6: Textured 3D Industrial Ramp Retaining Curbs, Safety-Amber Chevrons, Bollards & Deck Treads
    this.buildRampArchitecture(state, corners, facilityAtlasMat);

    // Step 7: Dramatic 3D Escarpment Ore Craters & Organic Wild Vita-Pod Groves
    this.buildResourceProps(state, ferriumTiles, quartzTiles, vitaTiles, isNearNest);

    // Step 8: Living Frontier Grass/Scrub Ecology & Drifting Atmospheric Dust / Aether Motes
    this.buildAmbientEcologyAndMotes(state, isNearNest);
  }

  updateDynamicOverlays(
    state: WorldState,
    tools: ClientToolState,
    elapsedSec: number
  ): void {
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

    // 0C. Gentle travelling wind breeze across frontier grass & scrub (auto-hides if built upon!)
    if (this.floraMesh && this.floraSeeds.length > 0) {
      for (let i = 0; i < this.floraSeeds.length; i++) {
        const fl = this.floraSeeds[i];
        if (state.buildingGrid[fl.tileIndex] > 0 || state.ghostGrid[fl.tileIndex] > 0) {
          this.dummyObj.scale.setScalar(0);
          this.dummyObj.position.set(fl.wx, fl.wy - 2, fl.wz);
          this.dummyObj.updateMatrix();
          this.floraMesh.setMatrixAt(i, this.dummyObj.matrix);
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

    // 1A. Permanent Subtle Ground Ring Decals around Anchor Core, Reclaimed Outpost & Powered Pylons
    this.syncPermanentPowerNodeDecals(state);

    // 1B. Clean Tactical Power Coverage Overlay (hide dashed node aura lines whenever showPower is active!)
    const showPower =
      tools.cameraMode === 'architect' ||
      tools.showPowerOverlay ||
      (tools.activeTool !== null && POWER_OVERLAY_TOOLS.has(tools.activeTool));

    this.powerNodeCollarMat.opacity =
      (showPower ? 0.56 : 0.36) + 0.06 * Math.sin(elapsedSec * 2.6);
    this.powerNodeAuraLines.visible = !showPower;
    if (!showPower) {
      this.powerNodeAuraMat.opacity = 0.13 + 0.03 * Math.sin(elapsedSec * 2.4);
    }

    this.powerInteriorMesh.visible = showPower;
    this.powerBorderMesh.visible = showPower;
    if (showPower) {
      this.syncPowerOverlayInstances(state);
      this.powerInteriorMat.opacity = 0.056 + 0.01 * Math.sin(elapsedSec * 2.8);
      this.powerBorderMat.opacity = 0.84 + 0.1 * Math.sin(elapsedSec * 3.2);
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
    this.marqueeMesh.visible = false;
    this.marqueeWire.visible = false;
    this.pylonRingMesh.visible = false;
    this.pylonLinkMesh.visible = false;

    const hoverPulse = 0.5 + 0.5 * Math.sin(elapsedSec * 4.5);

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

    // 3. Hover & Ghost Placement Preview
    if (tools.dragBeltPath.length > 0) {
      const limit = Math.min(tools.dragBeltPath.length, MAX_PREVIEW_INSTANCES);
      for (let i = 0; i < limit; i++) {
        const node = tools.dragBeltPath[i];
        const check = canPlaceBuilding(state, 'belt', node.x, node.z, {
          allowReplaceBelt: true,
          ignoreGhost: true,
        });
        const groundY = pushPreviewBox(node.x, node.z, 1, 1, 0.24, check.ok);
        pushDirectionalArrow(
          node.x + 0.5,
          groundY + 0.24,
          node.z + 0.5,
          node.dir,
          0.74,
          check.ok ? this.colorCyanArrow : this.colorWarnArrow,
          check.ok
        );
      }
    } else if (tools.activeBlueprint) {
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

        const hgt = def.w === 1 && def.h === 1 ? 0.34 : 0.95;
        const groundY = pushPreviewBox(bx, bz, def.w, def.h, hgt, check.ok);

        if (buildingHasDirectionalIo(entry.type)) {
          const outOffset = def.w * 0.32;
          pushDirectionalArrow(
            bx + def.w * 0.5 + DIR_DX[bDir] * outOffset,
            groundY + hgt + 0.09,
            bz + def.h * 0.5 + DIR_DZ[bDir] * outOffset,
            bDir,
            def.w > 1 ? 0.9 : 0.7,
            check.ok ? this.colorCyanArrow : this.colorWarnArrow,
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

      const boxHeight =
        bType === 'relay_pylon'
          ? 1.55
          : bType === 'pulse_turret'
            ? 1.15
            : def.w > 1 || def.h > 1
              ? 1.05
              : 0.34;

      const groundY = pushPreviewBox(tx, tz, def.w, def.h, boxHeight, valid);

      // Crisp 3D wireframe outline around hovered machine footprint
      this.singleHoverWire.position.set(tx + def.w * 0.5, groundY + 0.045, tz + def.h * 0.5);
      this.singleHoverWire.scale.set(def.w, boxHeight, def.h);
      this.singleHoverWireMat.color.copy(valid ? this.colorValidRim : this.colorInvalidRim);
      this.singleHoverWireMat.opacity = 0.78 + 0.2 * hoverPulse;
      this.singleHoverWire.visible = true;

      // ONLY draw directional output arrow for buildings with belt I/O ports
      // (NEVER for relay_pylon or pulse_turret!)
      if (buildingHasDirectionalIo(bType)) {
        const slide = 0.07 * Math.sin(elapsedSec * 5.2);
        const frontDist = (def.w * 0.5 + 0.36 + slide) * (def.w > 1 ? 1 : 0.84);
        const arrowX = tx + def.w * 0.5 + DIR_DX[tools.rotation] * frontDist;
        const arrowZ = tz + def.h * 0.5 + DIR_DZ[tools.rotation] * frontDist;
        const arrowY = groundY + Math.min(0.55, boxHeight * 0.65) + 0.15;

        pushDirectionalArrow(
          arrowX,
          arrowY,
          arrowZ,
          tools.rotation,
          def.w > 1 ? 1.1 : 0.86,
          valid ? this.colorEmeraldArrow : this.colorWarnArrow,
          valid
        );
      }

      // Relay Pylon: crisp 3D ground coverage ring + overhead catenary link preview
      if (bType === 'relay_pylon') {
        this.updatePylonPreviewRingAndLinks(state, tx + 0.5, tz + 0.5, valid, hoverPulse);
      }
    } else if (isDemolishTool) {
      const tx = tools.hoverTileX;
      const tz = tools.hoverTileZ;
      if (inBounds(tx, tz)) {
        const idx = tileIdx(tx, tz);
        const bId = state.buildingGrid[idx];
        const gId = state.ghostGrid[idx];
        const target = bId > 0 ? state.buildings[bId] : gId > 0 ? state.ghosts[gId] : null;
        if (target) {
          pushPreviewBox(target.x, target.z, target.w, target.h, 0.9, false, true);
        } else {
          pushPreviewBox(tx, tz, 1, 1, 0.22, false, true);
        }
      }
    }

    // Flush instanced preview buffers
    this.previewBoxMesh.count = boxCount;
    if (boxCount > 0) {
      this.previewBoxMesh.instanceMatrix.needsUpdate = true;
      if (this.previewBoxMesh.instanceColor) {
        this.previewBoxMesh.instanceColor.needsUpdate = true;
      }
      this.previewBoxMat.opacity = 0.2 + 0.07 * hoverPulse;
    }

    this.previewFrameBarMesh.count = frameBarCount;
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

  /**
   * Builds a natural textured outer geological horizon floor, stepped diorama plinth,
   * and grand stratified outer mesas rising proudly (+3.2..+8.5m above y=0) around [0..96].
   */
  private buildOuterHorizonShelf(facilityAtlasMat: THREE.MeshStandardMaterial): void {
    const tex = getWorldTextures();

    // 1. Natural basalt outer sector floor plane at y = -2.42 sampled from biomeAtlas topLeft
    const shelfSpan = 480;
    const shelfGeo = new THREE.PlaneGeometry(shelfSpan, shelfSpan, 1, 1);
    shelfGeo.rotateX(-Math.PI * 0.5);
    const uvAttr = shelfGeo.getAttribute('uv') as THREE.BufferAttribute;
    const uvRepeats = shelfSpan * 0.14;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setXY(i, uvAttr.getX(i) * uvRepeats, uvAttr.getY(i) * uvRepeats);
    }

    const shelfMat = createToroidalAtlasMaterial(
      tex.biomeAtlasAlbedo,
      tex.biomeAtlasBump,
      TOROIDAL_QUAD_ORIGINS.topLeft,
      {
        color: 0x3b4658,
        bumpScale: 0.04,
        roughness: 0.94,
        metalness: 0.06,
        cacheKey: 'outer-basin-floor',
      }
    );
    const shelfMesh = new THREE.Mesh(shelfGeo, shelfMat);
    shelfMesh.position.set(MAP_SIZE * 0.5, DIORAMA_SKIRT_Y - 0.02, MAP_SIZE * 0.5);
    shelfMesh.receiveShadow = true;
    this.staticGroup.add(shelfMesh);

    // 2. Stepped diorama foundation plinth framing [0..96, 0..96] mapped into facility_atlas
    const plinthParts: THREE.BufferGeometry[] = [];
    const rimW = 0.95;
    const rimH = 0.36;
    const bayStep = 4;

    for (let x = 0; x < MAP_SIZE; x += bayStep) {
      const nBay = createUvBoxGeometry(bayStep, rimH, rimW, {
        py: 'plinth_pad',
        nz: 'slate_armor',
        pz: 'slate_armor',
        all: 'slate_armor',
      });
      nBay.translate(x + bayStep * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, -rimW * 0.5);
      plinthParts.push(nBay);

      const sBay = createUvBoxGeometry(bayStep, rimH, rimW, {
        py: 'plinth_pad',
        pz: 'slate_armor',
        nz: 'slate_armor',
        all: 'slate_armor',
      });
      sBay.translate(x + bayStep * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, MAP_SIZE + rimW * 0.5);
      plinthParts.push(sBay);
    }

    for (let z = 0; z < MAP_SIZE; z += bayStep) {
      const wBay = createUvBoxGeometry(rimW, rimH, bayStep, {
        py: 'plinth_pad',
        nx: 'slate_armor',
        px: 'slate_armor',
        all: 'slate_armor',
      });
      wBay.translate(-rimW * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, z + bayStep * 0.5);
      plinthParts.push(wBay);

      const eBay = createUvBoxGeometry(rimW, rimH, bayStep, {
        py: 'plinth_pad',
        px: 'slate_armor',
        nx: 'slate_armor',
        all: 'slate_armor',
      });
      eBay.translate(MAP_SIZE + rimW * 0.5, DIORAMA_SKIRT_Y + rimH * 0.5, z + bayStep * 0.5);
      plinthParts.push(eBay);
    }

    // 4 corner plinth blocks
    for (const [cx, cz] of [
      [-rimW * 0.5, -rimW * 0.5],
      [MAP_SIZE + rimW * 0.5, -rimW * 0.5],
      [MAP_SIZE + rimW * 0.5, MAP_SIZE + rimW * 0.5],
      [-rimW * 0.5, MAP_SIZE + rimW * 0.5],
    ]) {
      const cBlock = createUvBoxGeometry(rimW, rimH, rimW, 'slate_armor');
      cBlock.translate(cx, DIORAMA_SKIRT_Y + rimH * 0.5, cz);
      plinthParts.push(cBlock);
    }

    const plinthGeo = mergeNonIndexedGeometries(plinthParts);
    const plinthMesh = new THREE.Mesh(plinthGeo, facilityAtlasMat);
    plinthMesh.castShadow = true;
    plinthMesh.receiveShadow = true;
    this.staticGroup.add(plinthMesh);

    // 3. Towering stratified outer canyon mesas & buttes sampled from biomeAtlas bottomRight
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
        bumpScale: 0.05,
        roughness: 0.88,
        metalness: 0.08,
        flatShading: true,
        cacheKey: 'outer-mesa-strata',
      }
    );

    const mesaCount = 44;
    const mesaInst = new THREE.InstancedMesh(mesaGeo, mesaMat, mesaCount);
    mesaInst.castShadow = true;
    mesaInst.receiveShadow = true;
    mesaInst.setColorAt(0, new THREE.Color(0xffffff));

    const half = MAP_SIZE * 0.5;
    for (let i = 0; i < mesaCount; i++) {
      const h1 = tileHash2(i, 7, 307);
      const h2 = tileHash2(i, 19, 613);
      const h3 = tileHash2(i, 31, 919);
      const angle = (i / mesaCount) * Math.PI * 2 + (h1 - 0.5) * 0.12;
      const chebRadius = half + 15 + h2 * 26;
      const cosA = Math.cos(angle);
      const sinA = Math.sin(angle);
      const maxAbs = Math.max(Math.abs(cosA), Math.abs(sinA));
      const mx = half + (cosA / maxAbs) * chebRadius;
      const mz = half + (sinA / maxAbs) * chebRadius;

      const sx = 6.5 + h1 * 8.5;
      const sz = 5.5 + h2 * 7.5;
      const topAboveZero = 3.2 + h3 * 5.3;
      const totalH = topAboveZero - DIORAMA_SKIRT_Y;

      this.dummyObj.position.set(mx, DIORAMA_SKIRT_Y - 0.05, mz);
      this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
      this.dummyObj.scale.set(sx, totalH, sz);
      this.dummyObj.updateMatrix();
      mesaInst.setMatrixAt(i, this.dummyObj.matrix);

      if (mz < 36 && mx > 50) {
        this.scratchColor.setRGB(0.62, 0.72, 0.85);
      } else if (mz < 44) {
        this.scratchColor.setRGB(0.76, 0.66, 0.58);
      } else {
        this.scratchColor.setRGB(0.52, 0.58, 0.68);
      }
      mesaInst.setColorAt(i, this.scratchColor);
    }
    mesaInst.instanceMatrix.needsUpdate = true;
    if (mesaInst.instanceColor) mesaInst.instanceColor.needsUpdate = true;
    this.staticGroup.add(mesaInst);
  }

  /**
   * Builds crisp low-profile (y = padY + 0.014) 3D architectural foundation decks sampled from
   * `overlayAtlas` (`foundationPad`) + flush mitered perimeter curbing mapped to `'plinth_pad'`,
   * `'slate_armor'`, `'amber_casing'`, and `'aether_conduit'` in `facility_atlas`.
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
      const padY = state.elevations[tileIdx(cx, cz)] * ELEVATION_HEIGHT;
      const x0 = pad.xMin;
      const x1 = pad.xMax + 1;
      const z0 = pad.zMin;
      const z1 = pad.zMax + 1;
      const w = x1 - x0;
      const h = z1 - z0;
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;

      // 1. Low-profile 3D architectural ferro-concrete foundation slab (top at padY + 0.014)
      const trimThick = 0.16;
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

      // 2. Modular 1m flush mitered perimeter curbing mapped to `'plinth_pad'` / `'slate_armor'`
      const curbTop = padY + 0.02;
      const curbDepth = 0.054;
      const curbCenterY = curbTop - curbDepth * 0.5;

      for (let ix = 0; ix < w; ix++) {
        const nSeg = createUvBoxGeometry(1.0, curbDepth, trimThick, {
          py: 'plinth_pad',
          nz: 'slate_armor',
          pz: 'slate_armor',
          all: 'slate_armor',
        });
        nSeg.translate(x0 + ix + 0.5, curbCenterY, z0 + trimThick * 0.5);
        trimParts.push(nSeg);

        const sSeg = createUvBoxGeometry(1.0, curbDepth, trimThick, {
          py: 'plinth_pad',
          pz: 'slate_armor',
          nz: 'slate_armor',
          all: 'slate_armor',
        });
        sSeg.translate(x0 + ix + 0.5, curbCenterY, z1 - trimThick * 0.5);
        trimParts.push(sSeg);
      }

      const innerSpanZ = h - trimThick * 2;
      const zSteps = Math.max(1, Math.round(innerSpanZ));
      const zStepLen = innerSpanZ / zSteps;
      for (let iz = 0; iz < zSteps; iz++) {
        const zPos = z0 + trimThick + (iz + 0.5) * zStepLen;
        const wSeg = createUvBoxGeometry(trimThick, curbDepth, zStepLen, {
          py: 'plinth_pad',
          nx: 'slate_armor',
          px: 'slate_armor',
          all: 'slate_armor',
        });
        wSeg.translate(x0 + trimThick * 0.5, curbCenterY, zPos);
        trimParts.push(wSeg);

        const eSeg = createUvBoxGeometry(trimThick, curbDepth, zStepLen, {
          py: 'plinth_pad',
          px: 'slate_armor',
          nx: 'slate_armor',
          all: 'slate_armor',
        });
        eSeg.translate(x1 - trimThick * 0.5, curbCenterY, zPos);
        trimParts.push(eSeg);
      }

      // Flush L-angle corner brackets mapped to `'slate_armor'` + `'aether_conduit'` / `'amber_casing'`
      const cornerSpecs: Array<[number, number, number, number]> = [
        [x0, z0, 1, 1],
        [x1, z0, -1, 1],
        [x1, z1, -1, -1],
        [x0, z1, 1, -1],
      ];
      for (const [kx, kz, sxDir, szDir] of cornerSpecs) {
        const legA = createUvBoxGeometry(0.52, 0.01, 0.16, {
          py: 'slate_armor',
          all: 'slate_armor',
        });
        legA.translate(kx + sxDir * 0.26, padY + 0.018, kz + szDir * 0.08);
        trimParts.push(legA);

        const legB = createUvBoxGeometry(0.16, 0.01, 0.36, {
          py: 'slate_armor',
          all: 'slate_armor',
        });
        legB.translate(kx + sxDir * 0.08, padY + 0.018, kz + szDir * 0.26);
        trimParts.push(legB);

        if (isAmber) {
          const cornerPip = new THREE.BoxGeometry(0.12, 0.008, 0.12);
          cornerPip.translate(kx + sxDir * 0.22, padY + 0.021, kz + szDir * 0.22);
          amberGlowParts.push(cornerPip);
        } else {
          const cornerPip = createUvBoxGeometry(0.13, 0.008, 0.13, {
            py: 'aether_conduit',
            all: 'slate_armor',
          });
          cornerPip.translate(kx + sxDir * 0.22, padY + 0.021, kz + szDir * 0.22);
          trimParts.push(cornerPip);
        }
      }

      // Flush cardinal logistics approach guide inlays (self-illuminated `'aether_conduit'` or warm amber!)
      const ticks4: Array<[number, number, number, number, number]> = [
        [midX, z0 + 0.28, 1.36, 0.11, 1],
        [midX, z1 - 0.28, 1.36, 0.11, 1],
        [x0 + 0.28, midZ, 0.11, 1.36, 0],
        [x1 - 0.28, midZ, 0.11, 1.36, 0],
      ];
      for (const [tx, tz, tw, td, qRot] of ticks4) {
        if (isAmber) {
          const guide = new THREE.BoxGeometry(tw, 0.008, td);
          guide.translate(tx, padY + 0.016, tz);
          amberGlowParts.push(guide);
        } else {
          const guide = createUvBoxGeometry(
            tw,
            0.008,
            td,
            { py: 'aether_conduit', all: 'slate_armor' },
            qRot
          );
          guide.translate(tx, padY + 0.016, tz);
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
          bumpScale: 0.038,
          roughness: 0.72,
          metalness: 0.26,
          cacheKey: 'landmark-pad-deck',
        }
      );
      const deckMesh = new THREE.Mesh(deckGeo, deckMat);
      deckMesh.receiveShadow = true;
      this.staticGroup.add(deckMesh);
    }

    if (trimParts.length > 0) {
      const trimGeo = mergeNonIndexedGeometries(trimParts);
      const trimMesh = new THREE.Mesh(trimGeo, facilityAtlasMat);
      trimMesh.receiveShadow = true;
      this.staticGroup.add(trimMesh);
    }

    if (amberGlowParts.length > 0) {
      const amberGeo = mergeNonIndexedGeometries(amberGlowParts);
      const amberMat = new THREE.MeshStandardMaterial({
        color: 0xfbbf24,
        emissive: 0xd97706,
        emissiveIntensity: 0.68,
        roughness: 0.3,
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
        rimTopCol.setRGB(0.94 + gentle, 1.0 + gentle, 1.08);
        rimBotCol.setRGB(0.76, 0.82, 0.9);
      } else if (elev === 1) {
        rimTopCol.setRGB(1.06 + gentle, 0.98 + gentle, 0.9);
        rimBotCol.setRGB(0.84, 0.78, 0.72);
      } else {
        rimTopCol.setRGB(0.86 + gentle, 0.9 + gentle, 0.96);
        rimBotCol.setRGB(0.68, 0.72, 0.78);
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
        const diag = 0.76; // slight chamfer boost so mitered 45° diagonal bridges full corner width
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
        const pushInteriorCandidate = (
          nIdx: number,
          minDrop: number,
          botY: number,
          wx: number,
          wz: number,
          yaw: number,
          salt: number
        ): void => {
          if (nIdx < 0 || state.ramps[nIdx] === 1 || minDrop < 0.95) return;
          if (isNearNest(wx, wz, 2.3)) return;
          const nbClear =
            state.resources[nIdx] === 'none' &&
            state.buildingGrid[nIdx] === 0;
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

        pushInteriorCandidate(
          nbN,
          Math.min(dN_L, dN_R),
          Math.max(botN_NE, botN_NW),
          x + 0.5,
          z,
          Math.PI,
          101
        );
        pushInteriorCandidate(
          nbS,
          Math.min(dS_L, dS_R),
          Math.max(botS_SW, botS_SE),
          x + 0.5,
          z + 1,
          0,
          103
        );
        pushInteriorCandidate(
          nbE,
          Math.min(dE_L, dE_R),
          Math.max(botE_SE, botE_NE),
          x + 1,
          z + 0.5,
          Math.PI * 0.5,
          107
        );
        pushInteriorCandidate(
          nbW,
          Math.min(dW_L, dW_R),
          Math.max(botW_NW, botW_SW),
          x,
          z + 0.5,
          -Math.PI * 0.5,
          109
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
          bumpScale: 0.04,
          roughness: 0.84,
          metalness: 0.1,
          cacheKey: 'cliff-cornice-rim',
        }
      );

      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.name = 'CliffCorniceMesh';
      rimMesh.castShadow = true;
      rimMesh.receiveShadow = true;
      this.staticGroup.add(rimMesh);
    }

    // 2. Faceted Columnar Basalt Buttresses along interior cliff walls
    const buttressCandidates = interiorSegs.filter((e) => e.hash < 0.62);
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
        const alongShift = (e.hash2 - 0.5) * 0.24;
        const tx = e.wx + Math.cos(e.yaw) * alongShift;
        const tz = e.wz - Math.sin(e.yaw) * alongShift;

        this.dummyObj.position.set(tx, e.botY, tz);
        this.dummyObj.rotation.set(0, e.yaw, 0);
        const hScale = e.drop * (0.76 + e.hash * 0.18);
        const wScale = 0.86 + e.hash2 * 0.3;
        this.dummyObj.scale.set(wScale, hScale, 0.88 + e.hash * 0.2);
        this.dummyObj.updateMatrix();
        buttressInst.setMatrixAt(i, this.dummyObj.matrix);

        if (e.elev >= 2) {
          this.scratchColor.setRGB(0.84, 0.9, 0.98);
        } else {
          this.scratchColor.setRGB(0.94, 0.88, 0.82);
        }
        buttressInst.setColorAt(i, this.scratchColor);
      }
      buttressInst.instanceMatrix.needsUpdate = true;
      if (buttressInst.instanceColor) buttressInst.instanceColor.needsUpdate = true;
      this.staticGroup.add(buttressInst);
    }

    // 3. Broad-base Cliff-Toe Talus Boulders tucked within 0.13m cliff toes
    const talusCandidates = interiorSegs.filter((e) => e.nbClearForTalus && e.hash2 < 0.5);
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

      for (let i = 0; i < talusCandidates.length; i++) {
        const e = talusCandidates[i];
        const outDist = 0.115 + e.hash * 0.025;
        const alongShift = (e.hash - 0.5) * 0.3;
        const bx = e.wx + Math.sin(e.yaw) * outDist + Math.cos(e.yaw) * alongShift;
        const bz = e.wz + Math.cos(e.yaw) * outDist - Math.sin(e.yaw) * alongShift;

        this.dummyObj.position.set(bx, e.botY, bz);
        this.dummyObj.rotation.set(0, e.yaw + (e.hash2 - 0.5) * 0.45, 0);
        const s = 0.8 + e.hash2 * 0.38;
        this.dummyObj.scale.set(s, s * (0.85 + e.hash * 0.25), s * 0.82);
        this.dummyObj.updateMatrix();
        talusInst.setMatrixAt(i, this.dummyObj.matrix);

        if (e.elev >= 2) {
          this.scratchColor.setRGB(0.8, 0.86, 0.94);
        } else {
          this.scratchColor.setRGB(0.88, 0.82, 0.76);
        }
        talusInst.setColorAt(i, this.scratchColor);
      }
      talusInst.instanceMatrix.needsUpdate = true;
      if (talusInst.instanceColor) talusInst.instanceColor.needsUpdate = true;
      this.staticGroup.add(talusInst);
    }
  }

  /**
   * Builds per-face atlas-mapped 3D industrial ramp retaining curbs (`hazard_bumper` + `steel_ribbing`),
   * corner guide bollards (`amber_casing` / `hazard_bumper` / `louver_vent`), and anti-slip deck tread ribs.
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
          const slopeLen = Math.hypot(1.0, hNW - hSW) + 0.025;
          const westOuter = x === spanInfo.xStart;
          const eastOuter = x === spanInfo.xEnd;
          const northEnd = z === spanInfo.zStart;
          const southEnd = z === spanInfo.zEnd;

          if (westOuter) {
            curbs.push({
              wx: x + 0.095,
              wy: (hNW + hSW) * 0.5,
              wz: z + 0.5,
              yaw: 0,
              pitch,
              slopeLen,
            });
            if (northEnd) bollards.push({ wx: x + 0.095, wy: hNW, wz: z + 0.06 });
            if (southEnd) bollards.push({ wx: x + 0.095, wy: hSW, wz: z + 0.94 });
          }

          if (eastOuter) {
            curbs.push({
              wx: x + 0.905,
              wy: (hNE + hSE) * 0.5,
              wz: z + 0.5,
              yaw: 0,
              pitch,
              slopeLen,
            });
            if (northEnd) bollards.push({ wx: x + 0.905, wy: hNE, wz: z + 0.06 });
            if (southEnd) bollards.push({ wx: x + 0.905, wy: hSE, wz: z + 0.94 });
          }

          const xLeft = westOuter ? 0.22 : 0.04;
          const xRight = eastOuter ? 0.78 : 0.96;
          const treadWidth = xRight - xLeft;
          const treadCx = x + (xLeft + xRight) * 0.5;

          for (const fz of [0.2, 0.5, 0.8]) {
            const ty = THREE.MathUtils.lerp(hNW, hSW, fz);
            treads.push({
              wx: treadCx,
              wy: ty + 0.012,
              wz: z + fz,
              yaw: 0,
              pitch,
              width: treadWidth,
            });
          }
        } else if (spanInfo.axis === 'ew') {
          const pitch = Math.atan2(hNW - hNE, 1.0);
          const slopeLen = Math.hypot(1.0, hNW - hNE) + 0.025;
          const northOuter = z === spanInfo.zStart;
          const southOuter = z === spanInfo.zEnd;
          const westEnd = x === spanInfo.xStart;
          const eastEnd = x === spanInfo.xEnd;

          if (northOuter) {
            curbs.push({
              wx: x + 0.5,
              wy: (hNW + hNE) * 0.5,
              wz: z + 0.095,
              yaw: Math.PI * 0.5,
              pitch,
              slopeLen,
            });
            if (westEnd) bollards.push({ wx: x + 0.06, wy: hNW, wz: z + 0.095 });
            if (eastEnd) bollards.push({ wx: x + 0.94, wy: hNE, wz: z + 0.095 });
          }

          if (southOuter) {
            curbs.push({
              wx: x + 0.5,
              wy: (hSW + hSE) * 0.5,
              wz: z + 0.905,
              yaw: Math.PI * 0.5,
              pitch,
              slopeLen,
            });
            if (westEnd) bollards.push({ wx: x + 0.06, wy: hSW, wz: z + 0.905 });
            if (eastEnd) bollards.push({ wx: x + 0.94, wy: hSE, wz: z + 0.905 });
          }

          const zTop = northOuter ? 0.22 : 0.04;
          const zBot = southOuter ? 0.78 : 0.96;
          const treadWidth = zBot - zTop;
          const treadCz = z + (zTop + zBot) * 0.5;

          for (const fx of [0.2, 0.5, 0.8]) {
            const ty = THREE.MathUtils.lerp(hNW, hNE, fx);
            treads.push({
              wx: x + fx,
              wy: ty + 0.012,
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

    if (treads.length > 0) {
      const treadGeo = createUvBoxGeometry(1.0, 0.024, 0.11, {
        py: 'steel_ribbing',
        pz: 'hazard_bumper',
        nz: 'hazard_bumper',
        all: 'slate_armor',
      });
      const treadInst = new THREE.InstancedMesh(treadGeo, facilityAtlasMat, treads.length);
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

    // 1. Broad-Base Angular Basalt Escarpment Ridges grouped into 3 natural overlapping arcs per crater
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
      const arcCount = 3;
      const basePhase = tileHash2(pIdx, 13, 311) * Math.PI * 2;

      for (let arc = 0; arc < arcCount; arc++) {
        const arcCenterAngle = basePhase + (arc / arcCount) * Math.PI * 2;
        // 5 overlapping wedges per ridge arc: low tail -> medium shoulder -> main crest -> shoulder -> tail
        const offsets: Array<[number, number, number]> = [
          [-0.42, 0.52, 0.56],
          [-0.21, 0.88, 0.86],
          [0.0, 1.18, 1.12],
          [0.21, 0.85, 0.82],
          [0.41, 0.5, 0.54],
        ];

        for (let k = 0; k < offsets.length; k++) {
          const [angOff, wScale, hScale] = offsets[k];
          const hJitter = tileHash2(pIdx * 29 + arc * 7 + k, k, 503);
          const angle = arcCenterAngle + angOff + (hJitter - 0.5) * 0.05;
          const rimR = patch.radius + 0.14 + (hJitter - 0.5) * 0.16;
          const rx = patch.cx + Math.cos(angle) * rimR;
          const rz = patch.cz + Math.sin(angle) * rimR;
          const ix = Math.floor(rx);
          const iz = Math.floor(rz);
          if (!inBounds(ix, iz)) continue;

          const rIdx = tileIdx(ix, iz);
          if (state.elevations[rIdx] !== patch.elev || state.ramps[rIdx] !== 0) continue;
          if (state.buildingGrid[rIdx] > 0 || isNearNest(rx, rz)) continue;

          const ry = this.sampleSurfaceHeight(state, rx, rz);
          // Orient local +Z radially outward so steep escarpment faces inward (-Z) toward crater pit
          const tangentOutYaw = Math.atan2(Math.cos(angle), Math.sin(angle));

          escarpments.push({
            wx: rx,
            wy: ry,
            wz: rz,
            yaw: tangentOutYaw + (hJitter - 0.5) * 0.16,
            sx: wScale * (0.95 + hJitter * 0.22),
            sy: hScale * (0.9 + hJitter * 0.25),
            sz: wScale * (0.92 + hJitter * 0.18),
            isQuartz: patch.kind === 'quartz',
            elev: patch.elev,
          });
        }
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

      for (let i = 0; i < escarpments.length; i++) {
        const esc = escarpments[i];
        this.dummyObj.position.set(esc.wx, esc.wy, esc.wz);
        this.dummyObj.rotation.set(0, esc.yaw, 0);
        this.dummyObj.scale.set(esc.sx, esc.sy, esc.sz);
        this.dummyObj.updateMatrix();
        escInst.setMatrixAt(i, this.dummyObj.matrix);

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
      this.staticGroup.add(escInst);
    }

    // 2. Ferrium Ore Craters: Broad Magnetite Host Matrix + Gleaming Copper-Amber Metallic Veins
    if (ferriumTiles.length > 0) {
      const matrixGeo = createMagnetiteMatrixGeometry();
      const matrixMat = createToroidalAtlasMaterial(
        tex.overlayAtlasAlbedo,
        tex.overlayAtlasBump,
        TOROIDAL_QUAD_ORIGINS.bottomLeft,
        {
          color: 0x8a7e78,
          bumpScale: 0.04,
          roughness: 0.72,
          metalness: 0.48,
          flatShading: true,
          cacheKey: 'ferrium-magnetite-matrix',
        }
      );
      const matrixInst = new THREE.InstancedMesh(matrixGeo, matrixMat, ferriumTiles.length);
      matrixInst.castShadow = true;
      matrixInst.receiveShadow = true;

      const ferriumGeo = createFerriumClusterGeometry();
      const ferriumMat = new THREE.MeshStandardMaterial({
        color: 0xea8b1e,
        emissive: 0x7c2d12,
        emissiveIntensity: 0.3,
        metalness: 0.85,
        roughness: 0.22,
        flatShading: true,
      });
      const ferriumInst = new THREE.InstancedMesh(ferriumGeo, ferriumMat, ferriumTiles.length);
      ferriumInst.castShadow = true;
      ferriumInst.receiveShadow = true;
      ferriumInst.setColorAt(0, new THREE.Color(0xffffff));

      let writeIdx = 0;
      for (const patch of ferriumPatches) {
        for (const [tx, tz] of patch.tiles) {
          const h1 = tileHash(tx, tz);
          const h2 = tileHash2(tx, tz, 31);
          const wx = tx + 0.5 + (h1 - 0.5) * 0.52;
          const wz = tz + 0.5 + (h2 - 0.5) * 0.52;
          if (isNearNest(wx, wz)) continue;

          const wy = this.sampleSurfaceHeight(state, wx, wz);
          const distRatio = Math.min(
            1,
            Math.hypot(wx - patch.cx, wz - patch.cz) / Math.max(1, patch.radius)
          );
          const richness = 1.24 - distRatio * 0.42;

          this.dummyObj.position.set(wx, wy, wz);
          this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
          const ms = (0.85 + h2 * 0.32) * richness;
          this.dummyObj.scale.set(ms, ms * 0.9, ms);
          this.dummyObj.updateMatrix();
          matrixInst.setMatrixAt(writeIdx, this.dummyObj.matrix);

          this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
          const vs = (0.78 + h1 * 0.38) * richness;
          this.dummyObj.scale.set(vs, vs * (0.95 + h2 * 0.32), vs);
          this.dummyObj.updateMatrix();
          ferriumInst.setMatrixAt(writeIdx, this.dummyObj.matrix);

          this.scratchColor
            .setHex(0xffffff)
            .offsetHSL((h1 - 0.5) * 0.03, 0, (h2 - 0.5) * 0.1);
          ferriumInst.setColorAt(writeIdx, this.scratchColor);
          writeIdx++;
        }
      }

      matrixInst.count = writeIdx;
      ferriumInst.count = writeIdx;
      matrixInst.instanceMatrix.needsUpdate = true;
      ferriumInst.instanceMatrix.needsUpdate = true;
      if (ferriumInst.instanceColor) ferriumInst.instanceColor.needsUpdate = true;
      this.staticGroup.add(matrixInst);
      this.staticGroup.add(ferriumInst);
    }

    // 3. Aether Quartz Craters: Opaque Deep Sapphire-Cyan Prisms (gleaming sunlit facets + jewel-teal shadows!)
    if (quartzTiles.length > 0) {
      const maxQuartzInstances = quartzTiles.length * 2;
      const geodeGeo = createMagnetiteMatrixGeometry();
      const geodeMat = new THREE.MeshStandardMaterial({
        color: 0x243b4d,
        roughness: 0.72,
        metalness: 0.26,
        flatShading: true,
      });
      const geodeInst = new THREE.InstancedMesh(geodeGeo, geodeMat, maxQuartzInstances);
      geodeInst.castShadow = true;
      geodeInst.receiveShadow = true;

      const quartzGeo = createQuartzClusterGeometry();
      this.quartzSpireMat = new THREE.MeshStandardMaterial({
        color: 0x2294c7,
        emissive: 0x0369a1,
        emissiveIntensity: 0.34,
        metalness: 0.15,
        roughness: 0.16,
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
            this.dummyObj.scale.set(gs, gs * 0.8, gs);
            this.dummyObj.updateMatrix();
            geodeInst.setMatrixAt(writeIdx, this.dummyObj.matrix);

            this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
            const qs = (0.8 + h2 * 0.42) * richness;
            this.dummyObj.scale.set(qs, qs * (0.94 + h1 * 0.34), qs);
            this.dummyObj.updateMatrix();
            quartzInst.setMatrixAt(writeIdx, this.dummyObj.matrix);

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
              this.dummyObj.scale.set(subS, subS * 0.85, subS);
              this.dummyObj.updateMatrix();
              geodeInst.setMatrixAt(writeIdx, this.dummyObj.matrix);
              quartzInst.setMatrixAt(writeIdx, this.dummyObj.matrix);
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

            this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
            this.dummyObj.scale.set(lushScale * 1.06, lushScale * (0.95 + h1 * 0.28), lushScale * 1.06);
            this.dummyObj.updateMatrix();
            frondInst.setMatrixAt(padWrite, this.dummyObj.matrix);
            this.scratchColor
              .setHex(0xffffff)
              .offsetHSL((h1 - 0.5) * 0.05, 0, (h2 - 0.5) * 0.12);
            frondInst.setColorAt(padWrite, this.scratchColor);
            padWrite++;

            this.dummyObj.position.set(wx, wy, wz);
            this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
            this.dummyObj.scale.set(lushScale, lushScale, lushScale);
            this.dummyObj.updateMatrix();
            calyxInst.setMatrixAt(bulbWrite, this.dummyObj.matrix);
            bulbInst.setMatrixAt(bulbWrite, this.dummyObj.matrix);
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
              padInst.setMatrixAt(padWrite, this.dummyObj.matrix);
              frondInst.setMatrixAt(padWrite, this.dummyObj.matrix);
              this.scratchColor.setHex(0xd1fae5).offsetHSL(-0.02, 0, -0.06);
              frondInst.setColorAt(padWrite, this.scratchColor);
              padWrite++;

              if (h3 < 0.32 && bulbWrite < maxVitaInstances) {
                this.dummyObj.scale.set(subS * 0.78, subS * 0.78, subS * 0.78);
                this.dummyObj.updateMatrix();
                calyxInst.setMatrixAt(bulbWrite, this.dummyObj.matrix);
                bulbInst.setMatrixAt(bulbWrite, this.dummyObj.matrix);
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

    for (let z = 1; z < MAP_SIZE - 1; z++) {
      for (let x = 1; x < MAP_SIZE - 1; x++) {
        const idx = tileIdx(x, z);
        if (state.ramps[idx] === 1 || state.buildingGrid[idx] > 0) continue;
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
          const chance = nearCliffOrVita ? 0.14 : clusterWave > 0.36 ? 0.045 : 0.008;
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
            });
            // Emerald-teal & mossy olive hues matching terrain_basin.jpg crevice moss
            this.scratchColor
              .setHex(h2 > 0.45 ? 0x16785a : 0x2f7d4e)
              .offsetHSL((h1 - 0.5) * 0.05, 0, (h2 - 0.5) * 0.1);
            floraColors.push(this.scratchColor.r, this.scratchColor.g, this.scratchColor.b);
          }
        } else if (elev === 1) {
          const chance = nearCliffOrVita ? 0.11 : clusterWave > 0.4 ? 0.038 : 0.006;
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
            });
            // Sun-cured canyon sage, dry olive & warm golden ochre sedge
            this.scratchColor
              .setHex(h2 > 0.5 ? 0x6e783d : 0x8f6938)
              .offsetHSL((h1 - 0.5) * 0.04, 0, (h2 - 0.5) * 0.08);
            floraColors.push(this.scratchColor.r, this.scratchColor.g, this.scratchColor.b);
          }
        } else if (elev >= 2) {
          // Small ambient Aether crystal sprouts along Anomaly Ridge
          const chance = nearCliffOrVita ? 0.08 : clusterWave > 0.42 ? 0.035 : 0.006;
          if (h1 < chance) {
            ridgeSprouts.push({
              wx,
              wy,
              wz,
              yaw: h2 * Math.PI * 2,
              scale: 0.65 + h2 * 0.5,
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
        color: 0x268ab8,
        emissive: 0x0369a1,
        emissiveIntensity: 0.28,
        roughness: 0.2,
        metalness: 0.14,
        flatShading: true,
      });
      const sproutInst = new THREE.InstancedMesh(sproutGeo, sproutMat, ridgeSprouts.length);
      sproutInst.castShadow = true;
      sproutInst.receiveShadow = true;
      sproutInst.setColorAt(0, new THREE.Color(0xffffff));

      for (let i = 0; i < ridgeSprouts.length; i++) {
        const sp = ridgeSprouts[i];
        this.dummyObj.position.set(sp.wx, sp.wy, sp.wz);
        this.dummyObj.rotation.set(0, sp.yaw, 0);
        this.dummyObj.scale.setScalar(sp.scale);
        this.dummyObj.updateMatrix();
        sproutInst.setMatrixAt(i, this.dummyObj.matrix);

        this.scratchColor.setHex(0xffffff).offsetHSL((sp.tint - 0.5) * 0.04, 0, (sp.tint - 0.5) * 0.1);
        sproutInst.setColorAt(i, this.scratchColor);
      }
      sproutInst.instanceMatrix.needsUpdate = true;
      if (sproutInst.instanceColor) sproutInst.instanceColor.needsUpdate = true;
      this.staticGroup.add(sproutInst);
    }

    // Drifting Atmospheric Dust (Safe Basin & Canyon) & Sky-Cyan Aether Motes (Anomaly Ridge)
    this.atmoMoteSeeds = [];
    const moteCount = 140;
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

        // Always emit North edge (deduplicated with tz - 1's South edge unless height steps!)
        const northBlocked = hereBlocked || (tz > minTileZ && isTileBlocked(tx, tz - 1));
        pushSeg(tx, hNW, tz, tx + 1, hNE, tz, northBlocked);

        // Always emit West edge
        const westBlocked = hereBlocked || (tx > minTileX && isTileBlocked(tx - 1, tz));
        pushSeg(tx, hNW, tz, tx, hSW, tz + 1, westBlocked);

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
}
