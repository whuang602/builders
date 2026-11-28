import * as THREE from 'three';
import {
  BELT_SPEED,
  DIR_DX,
  DIR_DZ,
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
  remapGeometryToAtlasCell,
} from './uvAtlas.ts';

const MAX_BELT_TRAYS = 4096;
const MAX_ITEMS_PER_KIND = 2048;
const MAX_SMOKE_PUFFS = 384;
const MAX_HEAT_RINGS = 192;
const MAX_SPARKS = 512;
const CARGO_VISUAL_SCALE = 1.14;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

function dirToRotY(dir: Dir): number {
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
      return 1.56;
    case 'thermal_bank':
      return 1.98;
    case 'pulse_turret':
      return 1.48;
    case 'stash_port':
      return 1.02;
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
      return 0.78;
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

/** Concave parabolic dish profile UV-mapped onto `steel_ribbing` in `facility_atlas`. */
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
  return remapGeometryToAtlasCell(geo, 'steel_ribbing');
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

  // Unified 16-Cell 2048x2048 PBR + Emissive Facility Atlas Materials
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

  const facilityAtlasParams: THREE.MeshStandardMaterialParameters = {
    color: 0xffffff,
    map: tex.facilityAtlasAlbedo,
    bumpMap: tex.facilityAtlasBump,
    bumpScale: 0.035,
    roughnessMap: tex.facilityAtlasRoughness,
    roughness: 0.95,
    metalness: 0.36,
    emissiveMap: tex.facilityAtlasEmissive,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.95,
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
      new THREE.TorusGeometry(0.855, 0.028, 8, 24, Math.PI),
      'steel_ribbing'
    ),
    meridianArchAmber: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.855, 0.028, 8, 24, Math.PI),
      'amber_casing'
    ),
    domeGlazeRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.682, 0.022, 8, 24),
      'steel_ribbing'
    ),
    anchorHaloOuter: new THREE.TorusGeometry(0.7, 0.04, 10, 32),
    anchorHaloInner: new THREE.TorusGeometry(0.49, 0.03, 8, 28),
    spireCollarRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.72, 0.04, 8, 28),
      'amber_casing'
    ),
    haloInnerTorus: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.56, 0.032, 8, 28),
      'amber_casing'
    ),
    pylonRing: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.3, 0.042, 10, 24),
      'amber_casing'
    ),
    augerFlightAmber: remapGeometryToAtlasCell(
      new THREE.TorusGeometry(0.28, 0.038, 7, 18),
      'amber_casing'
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
      'amber_casing'
    ),
    pipGeo: new THREE.OctahedronGeometry(0.11, 0),
    chevronGeo: createChevronGeometry(),
    skyBeamInner: createFeatheredBeamGeometry(0.09, 0.13, 30),
    skyBeamMid: createFeatheredBeamGeometry(0.2, 0.28, 30),
    skyBeamOuter: createFeatheredBeamGeometry(0.36, 0.46, 30),
    skyCoronaRing: new THREE.TorusGeometry(0.42, 0.026, 8, 24),
    smokePuffGeo: new THREE.IcosahedronGeometry(1, 1),
    heatRingGeo,
    sparkGeo: new THREE.OctahedronGeometry(1, 0),
    itemTrayGeo: createBeltTrayGeometry(),
    bespokeItems: createBespokeItemAssets(),

    // 16-Cell Facility PBR + Masked Emissive Atlas Materials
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
      emissiveIntensity: 1.05,
      roughness: 0.26,
      metalness: 0.2,
    }),
    cyanDimGlow: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.48,
      roughness: 0.3,
      metalness: 0.2,
    }),
    amberGlow: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.0,
      roughness: 0.28,
      metalness: 0.2,
    }),
    goldGlow: new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xfbbf24,
      emissiveIntensity: 0.98,
      roughness: 0.24,
      metalness: 0.24,
    }),
    stashGoldRingMat: new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.82,
      roughness: 0.26,
      metalness: 0.28,
    }),
    stashCyanRingMat: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.8,
      roughness: 0.26,
      metalness: 0.22,
    }),
    emeraldGlow: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 0.95,
      roughness: 0.28,
      metalness: 0.18,
    }),
    coralGlow: new THREE.MeshStandardMaterial({
      color: 0xfb7185,
      emissive: 0xf43f5e,
      emissiveIntensity: 0.95,
      roughness: 0.28,
      metalness: 0.2,
    }),
    chevronCyan: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.38,
      roughness: 0.32,
      metalness: 0.22,
    }),
    chevronAmber: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.48,
      roughness: 0.32,
      metalness: 0.22,
    }),
    glassDome: new THREE.MeshPhysicalMaterial({
      color: 0x0d283a,
      transparent: true,
      opacity: 0.11,
      roughness: 0.16,
      metalness: 0.0,
      reflectivity: 0.35,
      envMapIntensity: 0.3,
      flatShading: false,
      depthWrite: false,
    }),
    planterGrowMat: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.42,
      roughness: 0.34,
      metalness: 0.18,
    }),
    floraLeaf: new THREE.MeshStandardMaterial({
      color: 0x059669,
      emissive: 0x064e3b,
      emissiveIntensity: 0.22,
      roughness: 0.48,
      metalness: 0.06,
    }),
    floraPodMat: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x059669,
      emissiveIntensity: 0.62,
      roughness: 0.28,
      metalness: 0.08,
    }),
    floraStemMat: new THREE.MeshStandardMaterial({
      color: 0x064e3b,
      roughness: 0.68,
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
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      transparent: true,
      opacity: 0.32,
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
  skimmerPivot?: THREE.Group;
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
  bandGroup: THREE.Group;
  maxHeight: number;
  disposables: THREE.Material[];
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
        vis = this.createBuildingVisual(b);
        this.buildingVisuals.set(b.id, vis);
        this.buildingsLayer.add(vis.root);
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
            vis.skyBeamInnerMat.opacity = 0.55 * pulse;
            vis.skyBeamMidMat.opacity = 0.22 * pulse;
            vis.skyBeamOuterMat.opacity = 0.08 * pulse;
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
        let activeColor = 0xfbbf24;
        let activeEmissive = 0xf97316;
        let idleColor = 0x78350f;
        let idleEmissive = 0x9a3412;
        let emberHex = 0xf97316;
        let smokeHex = 0x94a3b8;

        if (rId === 'bio_weaving' || rId === 'seed_extraction') {
          activeColor = 0xa3e635;
          activeEmissive = 0x10b981;
          idleColor = 0x14532d;
          idleEmissive = 0x065f46;
          emberHex = 0x34d399;
          smokeHex = 0xa7f3d0;
        } else if (rId === 'quartz_crushing') {
          activeColor = 0x7dd3fc;
          activeEmissive = 0x0ea5e9;
          idleColor = 0x1e3a5f;
          idleEmissive = 0x0369a1;
          emberHex = 0x38bdf8;
          smokeHex = 0xbae6fd;
        }

        if (vis.crucibleMat) {
          if (b.status === 'working') {
            const glow = 0.88 + Math.sin(elapsedSec * 6.0 + phase) * 0.12;
            vis.crucibleMat.color.setHex(activeColor);
            vis.crucibleMat.emissive.setHex(activeEmissive);
            vis.crucibleMat.emissiveIntensity = glow;
          } else {
            vis.crucibleMat.color.setHex(idleColor);
            vis.crucibleMat.emissive.setHex(idleEmissive);
            vis.crucibleMat.emissiveIntensity = b.powered ? 0.3 : 0.08;
          }
        }
        if (vis.skimmerPivot) {
          if (b.status === 'working') {
            vis.skimmerPivot.rotation.y = Math.sin(elapsedSec * 2.8 + phase) * 0.48;
          } else {
            vis.skimmerPivot.rotation.y = 0;
          }
        }

        if (b.status === 'working') {
          vis.plumeTimer += dt;
          if (vis.plumeTimer >= 0.22) {
            vis.plumeTimer = 0;
            const cosR = Math.cos(rotY);
            const sinR = Math.sin(rotY);
            const useTall = Math.random() > 0.48;
            const lx = 0.5;
            const ly = useTall ? 2.3 : 2.06;
            const lz = useTall ? 0.28 : -0.22;
            const wx = rootX + lx * cosR + lz * sinR;
            const wz = rootZ - lx * sinR + lz * cosR;

            this.spawnSmoke(
              wx + (Math.random() - 0.5) * 0.05,
              rootY + ly,
              wz + (Math.random() - 0.5) * 0.05,
              0.12 + (Math.random() - 0.5) * 0.14,
              0.68 + Math.random() * 0.26,
              -0.08 + (Math.random() - 0.5) * 0.14,
              0.11,
              0.34,
              1.35 + Math.random() * 0.35,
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
              rootY + 0.32,
              rootZ + Math.sin(ang) * rad,
              (Math.random() - 0.5) * 0.08,
              0.32 + Math.random() * 0.14,
              (Math.random() - 0.5) * 0.08,
              0,
              0.024,
              1.45,
              Math.random() > 0.4 ? 0xa3e635 : 0x34d399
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
          vis.stashCrystal.position.y = 0.49 + Math.sin(elapsedSec * 3.0 + phase) * 0.025;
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

  private createBuildingVisual(b: BuildingEntity): BuildingVisual {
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
        this.buildBelt(vis);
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
   * (`roof_hatch` top cowl, `hazard_bumper` / `slate_armor` cheeks, live scrolling `beltTrackMat`).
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
    chevronMat?: THREE.Material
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
      px: 'slate_armor',
      nx: 'slate_armor',
      nz: 'hazard_bumper',
      pz: 'slate_armor',
      py: 'slate_armor',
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
      py: 'roof_hatch',
      nz: 'amber_casing',
      all: 'slate_armor',
    });
    this.addBox(
      hood,
      width + 0.03,
      0.04,
      0.055,
      0,
      height + 0.042,
      -depth * 0.5 + 0.025,
      this.assets.steelTrim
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
  // 1. ANCHOR CORE (4x4 Home Hub, PAC Reactor, Cable Crown y=3.20, Gimbals y=4.16)
  // ---------------------------------------------------------------------------

  private buildAnchorCore(vis: BuildingVisual): void {
    const g = vis.root;

    // Stepped octagonal armored plinth: `plinth_pad` decks + `hazard_bumper` / `slate_armor` sills
    this.addAtlasOct(g, 1.62, 0.28, 0, 0.14, 0, 'hazard_bumper', 'plinth_pad', true, 8);
    this.addAtlasOct(g, 1.44, 0.4, 0, 0.48, 0, 'slate_armor', 'plinth_pad', true, 4);
    this.addAtlasOct(g, 1.34, 0.07, 0, 0.715, 0, 'steel_ribbing', 'plinth_pad', false, 4);

    // 4 Corner Shock-Pylons & Hazard Bumpers (`hazard_bumper` caution stripes!)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * 1.54;
        const cz = sz * 1.54;
        this.addAtlasBox(g, 0.5, 0.16, 0.5, cx, 0.08, cz, {
          py: 'plinth_pad',
          all: 'slate_armor',
        });
        this.addAtlasBox(g, 0.42, 0.34, 0.42, cx, 0.33, cz, {
          py: 'roof_hatch',
          all: 'hazard_bumper',
        });
        this.addAtlasBox(g, 0.32, 0.08, 0.32, cx, 0.54, cz, 'steel_ribbing');
        this.addAtlasPipeBetween(
          g,
          sx * 1.44,
          0.54,
          sz * 1.44,
          sx * 0.96,
          0.98,
          sz * 0.96,
          0.085,
          'slate_armor'
        );
        this.addAtlasPipeBetween(
          g,
          sx * 1.28,
          0.68,
          sz * 1.28,
          sx * 0.88,
          1.06,
          sz * 0.88,
          0.055,
          'steel_ribbing'
        );
      }
    }

    // 4 Dual-Lane N/E/S/W Manifold Bays (`cx = +/-0.50`) with `telemetry_screen` cheek consoles & `roof_hatch` cowls
    const spoutMats: THREE.MeshStandardMaterial[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const bay = new THREE.Group();
      bay.position.set(DIR_DX[d] * 1.75, 0, DIR_DZ[d] * 1.75);
      bay.rotation.y = dirToRotY(d);

      for (const cx of [-1.05, 1.05]) {
        this.addAtlasBox(bay, 0.22, 0.56, 0.46, cx, 0.28, 0, {
          nz: 'telemetry_screen',
          px: cx > 0 ? 'telemetry_screen' : 'slate_armor',
          nx: cx < 0 ? 'telemetry_screen' : 'slate_armor',
          py: 'roof_hatch',
          all: 'slate_armor',
        });
        this.addAtlasBox(
          bay,
          0.08,
          0.46,
          0.48,
          cx + (cx < 0 ? -0.12 : 0.12),
          0.23,
          0,
          'hazard_bumper'
        );
      }
      this.addAtlasBox(bay, 0.07, 0.52, 0.44, 0, 0.26, 0.01, 'steel_ribbing');

      for (const lx of [-0.5, 0.5]) {
        this.addBox(bay, 0.88, 0.1, 0.46, lx, 0.05, 0, this.assets.beltTrackMat, false);
        this.addChevron(bay, lx, 0.695, -0.04, 0, 0.76, this.assets.chevronCyan);
      }

      this.addAtlasBox(bay, 2.28, 0.11, 0.48, 0, 0.615, 0.01, {
        py: 'roof_hatch',
        nz: 'slate_armor',
        all: 'slate_armor',
      });
      this.addBox(bay, 2.3, 0.04, 0.07, 0, 0.63, -0.21, this.assets.steelTrim);

      const sMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.48,
        roughness: 0.26,
        metalness: 0.2,
      });
      vis.disposables.push(sMat);
      spoutMats.push(sMat);
      this.addBox(bay, 1.82, 0.08, 0.08, 0, 0.53, -0.21, sMat, false);

      g.add(bay);
    }
    vis.spoutMats = spoutMats as BuildingVisual['spoutMats'];

    // Central PAC Reactor Tower (`aether_conduit` glowing cyan channels + `copper_coils` + `roof_hatch`)
    this.addAtlasOct(g, 1.06, 0.45, 0, 0.96, 0, 'louver_vent', 'roof_hatch', true, 4);
    this.addAtlasCyl(g, 0.9, 0.9, 0.18, 16, 0, 1.26, 0, 'copper_coils', 'roof_hatch', false, 4);
    this.addAtlasOct(g, 0.68, 2.38, 0, 1.94, 0, 'aether_conduit', 'roof_hatch', false, 4);

    for (const ry of [1.55, 2.05, 2.55, 2.95]) {
      this.addAtlasOct(g, 0.74, 0.09, 0, ry, 0, 'steel_ribbing', 'roof_hatch', false, 4);
    }

    // 4 Armored Buttress Fins
    for (let i = 0; i < 4; i++) {
      const diagAngle = (i * Math.PI) / 2 + Math.PI / 4;
      const fin = new THREE.Group();
      fin.rotation.y = diagAngle;
      this.addAtlasStrutBetween(fin, 0, 0.72, 1.18, 0, 2.75, 0.64, 0.18, 0.26, 'slate_armor');
      this.addAtlasStrutBetween(fin, 0, 0.74, 1.25, 0, 2.72, 0.71, 0.08, 0.08, 'amber_casing');
      g.add(fin);
    }

    // Cable Crown Collar at y = 3.20 + `copper_coils` magnetic emitter cup
    this.addAtlasOct(g, 0.6, 0.2, 0, 3.2, 0, 'amber_casing', 'roof_hatch', false, 4);
    const crownRing = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    crownRing.rotation.x = Math.PI * 0.5;
    crownRing.scale.setScalar(2.1);
    crownRing.position.y = 3.2;
    g.add(crownRing);
    this.addAtlasCyl(g, 0.36, 0.36, 0.08, 12, 0, 3.31, 0, 'copper_coils', 'gold_quantum', false, 2);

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
    haloOuter.add(new THREE.Mesh(this.assets.anchorHaloOuter, this.assets.amberGlow));
    for (const sx of [-0.7, 0.7]) {
      this.addAtlasBox(haloOuter, 0.11, 0.11, 0.13, sx, 0, 0, 'steel_ribbing', false);
    }
    g.add(haloOuter);
    vis.haloOuter = haloOuter;

    const haloInner = new THREE.Group();
    haloInner.position.y = 4.16;
    haloInner.add(new THREE.Mesh(this.assets.anchorHaloInner, this.assets.cyanGlow));
    for (const sy of [-0.49, 0.49]) {
      this.addAtlasBox(haloInner, 0.09, 0.09, 0.11, 0, sy, 0, 'gold_quantum', false);
    }
    g.add(haloInner);
    vis.haloInner = haloInner;

    const hubLight = new THREE.PointLight(0x38bdf8, 1.3, 11, 1.6);
    hubLight.position.set(0, 4.0, 0);
    g.add(hubLight);
    vis.pointLight = hubLight;
  }

  // ---------------------------------------------------------------------------
  // 2. OUTPOST ALPHA (3x3 Frontier Sub-Depot, Cable Anchor y=3.20, Radar Dish)
  // ---------------------------------------------------------------------------

  private buildOutpostAlpha(vis: BuildingVisual): void {
    const g = vis.root;

    // Frontier bunker base (`plinth_pad` + `hazard_bumper` / `slate_armor`)
    this.addAtlasOct(g, 1.16, 0.28, 0, 0.14, 0, 'hazard_bumper', 'plinth_pad', true, 4);
    this.addAtlasOct(g, 1.04, 0.36, 0, 0.46, 0, 'slate_armor', 'plinth_pad', true, 4);
    this.addAtlasOct(g, 0.96, 0.06, 0, 0.67, 0, 'steel_ribbing', 'plinth_pad', false, 4);

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.46, 0.14, 0.46, sx * 1.14, 0.07, sz * 1.14, {
          py: 'plinth_pad',
          all: 'slate_armor',
        });
        this.addAtlasBox(g, 0.36, 0.18, 0.36, sx * 1.08, 0.22, sz * 1.08, {
          py: 'roof_hatch',
          all: 'hazard_bumper',
        });
        this.addAtlasStrutBetween(
          g,
          sx * 1.04,
          0.28,
          sz * 1.04,
          sx * 0.72,
          0.66,
          sz * 0.72,
          0.11,
          0.11,
          'steel_ribbing'
        );
      }
    }

    // 4 Directional Sub-Depot Spouts with `telemetry_screen` consoles & `roof_hatch` cowls
    const spoutMats: THREE.MeshStandardMaterial[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const bay = new THREE.Group();
      bay.position.set(DIR_DX[d] * 1.28, 0, DIR_DZ[d] * 1.28);
      bay.rotation.y = dirToRotY(d);

      for (const cx of [-0.42, 0.42]) {
        this.addAtlasBox(bay, 0.16, 0.44, 0.38, cx, 0.22, 0, {
          nz: 'telemetry_screen',
          px: cx > 0 ? 'telemetry_screen' : 'slate_armor',
          nx: cx < 0 ? 'telemetry_screen' : 'slate_armor',
          all: 'slate_armor',
        });
      }
      this.addBox(bay, 0.68, 0.1, 0.38, 0, 0.05, 0, this.assets.beltTrackMat, false);
      this.addChevron(bay, 0, 0.515, -0.04, 0, 0.72, this.assets.chevronCyan);
      this.addAtlasBox(bay, 0.98, 0.09, 0.4, 0, 0.47, 0.01, {
        py: 'roof_hatch',
        all: 'slate_armor',
      });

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

    // Armored cylindrical reactor core + `louver_vent` / `copper_coils` collars + 4 rib cages
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      emissive: 0xd97706,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.2,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    this.addAtlasCyl(g, 0.58, 0.58, 0.16, 16, 0, 0.78, 0, 'louver_vent', 'roof_hatch', false, 4);
    this.addCyl(g, 0.44, 1.48, 0.44, 0, 1.56, 0, coreMat, false);
    this.addAtlasCyl(g, 0.58, 0.58, 0.18, 16, 0, 2.34, 0, 'louver_vent', 'roof_hatch', false, 4);
    this.addAtlasCyl(g, 0.52, 0.52, 0.1, 16, 0, 2.46, 0, 'copper_coils', 'roof_hatch', false, 4);

    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const rx = Math.cos(a) * 0.52;
      const rz = Math.sin(a) * 0.52;
      const rib = this.addAtlasBox(g, 0.11, 1.52, 0.14, rx, 1.56, rz, 'slate_armor');
      rib.rotation.y = -a;
      const trim = this.addAtlasBox(
        g,
        0.05,
        1.44,
        0.05,
        Math.cos(a) * 0.59,
        1.56,
        Math.sin(a) * 0.59,
        'steel_ribbing'
      );
      trim.rotation.y = -a;
    }
    for (const hy of [1.22, 1.9]) {
      const hoop = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.facilityAtlasMat);
      hoop.rotation.x = Math.PI * 0.5;
      hoop.scale.setScalar(0.98);
      hoop.position.y = hy;
      g.add(hoop);
    }

    // Comms Lattice Mast (`steel_ribbing`) rising to y = 3.20 cable anchor
    for (const sx of [-0.14, 0.14]) {
      for (const sz of [-0.14, 0.14]) {
        this.addAtlasBox(g, 0.055, 0.82, 0.055, sx, 2.86, sz, 'steel_ribbing');
      }
    }
    this.addAtlasBox(g, 0.34, 0.06, 0.34, 0, 2.78, 0, 'roof_hatch');
    this.addAtlasOct(g, 0.34, 0.16, 0, 3.2, 0, 'amber_casing', 'roof_hatch', false, 4);
    const cableCollar = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    cableCollar.rotation.x = Math.PI * 0.5;
    cableCollar.scale.setScalar(1.22);
    cableCollar.position.y = 3.2;
    g.add(cableCollar);

    // Compact inward bunker-shoulder beacon at (0.56, 1.52, 0.56)
    this.addAtlasCyl(g, 0.05, 0.05, 0.76, 10, 0.56, 1.05, 0.56, 'steel_ribbing');
    this.addAtlasCyl(g, 0.11, 0.11, 0.07, 10, 0.56, 1.42, 0.56, 'slate_armor', 'roof_hatch');
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.05,
      roughness: 0.24,
    });
    vis.disposables.push(beaconMat);
    vis.beaconMat = beaconMat;
    const beacon = new THREE.Mesh(this.assets.sphereUnit, beaconMat);
    beacon.scale.set(0.1, 0.13, 0.1);
    beacon.position.set(0.56, 1.52, 0.56);
    g.add(beacon);

    // Rotating Parabolic Radar Dish assembly (`steel_ribbing` dish + `telemetry_screen` counterweight)
    const radarPivot = new THREE.Group();
    radarPivot.position.set(0, 3.34, 0);
    this.addAtlasCyl(radarPivot, 0.18, 0.18, 0.12, 12, 0, 0.04, 0, 'slate_armor', 'roof_hatch');
    this.addAtlasBox(radarPivot, 0.18, 0.16, 0.22, 0, 0.18, 0.18, {
      pz: 'telemetry_screen',
      py: 'roof_hatch',
      all: 'slate_armor',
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
        this.assets.steelTrim,
        false
      );
    }
    this.addAtlasCyl(dishTilt, 0.055, 0.055, 0.09, 10, 0, 0.48, 0, 'copper_coils', 'roof_hatch', false, 2, false);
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
  // 3. ORBITAL SPIRE (4x4 Climax Megastructure, Confined Skybeam, Gimbals y=4.10)
  // ---------------------------------------------------------------------------

  private buildOrbitalSpire(vis: BuildingVisual): void {
    const g = vis.root;

    // Terraced 4x4 launch foundation (`plinth_pad` + `hazard_bumper`) + dark recessed resonance aperture
    this.addAtlasOct(g, 1.6, 0.34, 0, 0.17, 0, 'hazard_bumper', 'plinth_pad', true, 8);
    this.addAtlasOct(g, 1.42, 0.44, 0, 0.56, 0, 'slate_armor', 'plinth_pad', true, 4);
    this.addAtlasOct(g, 1.3, 0.08, 0, 0.82, 0, 'slate_armor', 'roof_hatch', false, 4);
    this.addCyl(g, 0.68, 0.03, 0.68, 0, 0.865, 0, this.assets.rollerBed, false);
    const wellGlow = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.cyanDimGlow);
    wellGlow.rotation.x = Math.PI * 0.5;
    wellGlow.scale.setScalar(1.06);
    wellGlow.position.y = 0.88;
    g.add(wellGlow);
    const goldRim = new THREE.Mesh(this.assets.spireCollarRing, this.assets.goldTrim);
    goldRim.rotation.x = Math.PI * 0.5;
    goldRim.scale.set(1.62, 1.62, 0.75);
    goldRim.position.y = 0.855;
    g.add(goldRim);

    // 4 Dual-Lane Stabilizer Core Intake Ports on N/E/S/W (`cx = +/-0.50`, inward gold chevrons!)
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const port = new THREE.Group();
      port.position.set(DIR_DX[d] * 1.75, 0, DIR_DZ[d] * 1.75);
      port.rotation.y = dirToRotY(d);

      for (const cx of [-1.05, 1.05]) {
        this.addAtlasBox(port, 0.2, 0.46, 0.44, cx, 0.23, 0, {
          nz: 'hazard_bumper',
          all: 'slate_armor',
        });
      }
      this.addAtlasBox(port, 0.07, 0.44, 0.42, 0, 0.22, 0.01, 'steel_ribbing');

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
      this.addAtlasBox(port, 2.26, 0.08, 0.46, 0, 0.5, 0.01, {
        py: 'roof_hatch',
        nz: 'gold_quantum',
        all: 'slate_armor',
      });
      this.addBox(port, 1.8, 0.05, 0.07, 0, 0.44, -0.2, this.assets.goldGlow, false);
      g.add(port);
    }

    // 4 Diagonal Hydraulic Anchor Struts (`hazard_bumper` blocks + `steel_ribbing` rams)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.5, 0.24, 0.5, sx * 1.54, 0.12, sz * 1.54, {
          py: 'plinth_pad',
          all: 'slate_armor',
        });
        this.addAtlasBox(g, 0.4, 0.2, 0.4, sx * 1.46, 0.32, sz * 1.46, {
          py: 'roof_hatch',
          all: 'hazard_bumper',
        });
        this.addAtlasPipeBetween(
          g,
          sx * 1.42,
          0.38,
          sz * 1.42,
          sx * 0.98,
          1.05,
          sz * 0.98,
          0.11,
          'slate_armor'
        );
        this.addAtlasPipeBetween(
          g,
          sx * 1.2,
          0.72,
          sz * 1.2,
          sx * 0.84,
          1.28,
          sz * 0.84,
          0.07,
          'steel_ribbing'
        );
      }
    }

    // Twin Tuning-Fork Monoliths (`px/nx: 'aether_conduit'`, `pz/nz: 'slate_armor'`, `py: 'roof_hatch'`)
    for (const side of [-1, 1]) {
      const prong = new THREE.Group();
      prong.position.set(side * 0.82, 0.78, 0);
      prong.rotation.z = side * 0.042;

      this.addAtlasBox(prong, 0.46, 4.25, 0.72, 0, 2.12, 0, {
        px: 'aether_conduit',
        nx: 'aether_conduit',
        pz: 'slate_armor',
        nz: 'slate_armor',
        py: 'roof_hatch',
      });
      this.addAtlasBox(prong, 0.28, 3.95, 0.84, side * 0.1, 1.98, 0, {
        px: 'louver_vent',
        nx: 'louver_vent',
        all: 'slate_armor',
      });
      const crownTip = this.addAtlasBox(
        prong,
        0.34,
        0.48,
        0.54,
        -side * 0.06,
        4.32,
        0,
        'steel_ribbing'
      );
      crownTip.rotation.z = side * 0.28;

      for (const ry of [0.65, 1.45, 2.25, 3.05, 3.9]) {
        this.addAtlasBox(prong, 0.52, 0.09, 0.78, 0, ry, 0, 'steel_ribbing');
      }

      // `copper_coils` induction coil collars along lower-mid flank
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
          'roof_hatch',
          false,
          2
        );
      }

      this.addAtlasBox(prong, 0.08, 0.34, 0.24, -side * 0.23, 3.3, 0, 'gold_quantum', false);
      g.add(prong);
    }

    // Clamped r = 0.72 Cable Collar + Central Cable-Anchor Hub at y = 3.20
    const collar = new THREE.Mesh(this.assets.spireCollarRing, this.assets.facilityAtlasMat);
    collar.rotation.x = Math.PI * 0.5;
    collar.position.y = 3.2;
    g.add(collar);
    this.addAtlasBox(g, 1.6, 0.09, 0.14, 0, 3.2, 0, 'steel_ribbing');
    this.addAtlasOct(g, 0.23, 0.18, 0, 3.2, 0, 'aether_conduit', 'roof_hatch', false, 4);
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

    // Confined, Feathered Triple-Sheath Skybeam strictly inside 1.0m monolith gap
    const skyBeamGroup = new THREE.Group();
    skyBeamGroup.position.y = 4.1;
    skyBeamGroup.visible = false;

    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const midMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      vertexColors: true,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      vertexColors: true,
      transparent: true,
      opacity: 0.08,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const coronaMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    vis.disposables.push(innerMat, midMat, outerMat, coronaMat);
    vis.skyBeamInnerMat = innerMat;
    vis.skyBeamMidMat = midMat;
    vis.skyBeamOuterMat = outerMat;

    const bInner = new THREE.Mesh(this.assets.skyBeamInner, innerMat);
    bInner.position.y = 15;
    const bMid = new THREE.Mesh(this.assets.skyBeamMid, midMat);
    bMid.position.y = 15;
    const bOuter = new THREE.Mesh(this.assets.skyBeamOuter, outerMat);
    bOuter.position.y = 15;
    const corona = new THREE.Mesh(this.assets.skyCoronaRing, coronaMat);
    corona.rotation.x = Math.PI * 0.5;

    skyBeamGroup.add(bInner, bMid, bOuter, corona);
    g.add(skyBeamGroup);
    vis.skyBeamGroup = skyBeamGroup;

    const spireLight = new THREE.PointLight(0x38bdf8, 0.7, 11, 1.6);
    spireLight.position.set(0, 4.1, 0);
    g.add(spireLight);
    vis.pointLight = spireLight;
  }

  // ---------------------------------------------------------------------------
  // 4. LOGISTICS SUITE: BELT, SPLITTER, MERGER, BELT_BRIDGE (1x1)
  // ---------------------------------------------------------------------------

  private buildBeltBase(parent: THREE.Group): void {
    // Live scrolling rubberized belt tread (`tex.beltTread`)
    this.addBox(parent, 0.78, 0.1, 0.996, 0, 0.05, 0, this.assets.beltTrackMat, false);

    // UV-mapped `steel_ribbing` side rails + `hazard_bumper` outer bolt stanchions
    for (const sx of [-1, 1]) {
      this.addAtlasBox(parent, 0.075, 0.16, 0.996, sx * 0.425, 0.08, 0, {
        py: 'steel_ribbing',
        all: 'slate_armor',
      }, false);
      this.addBox(parent, 0.05, 0.02, 0.996, sx * 0.425, 0.17, 0, this.assets.steelTrim, false);
      for (const sz of [-0.3, 0.3]) {
        this.addAtlasBox(parent, 0.04, 0.13, 0.08, sx * 0.472, 0.065, sz, 'hazard_bumper', false);
      }
    }
  }

  private buildBelt(vis: BuildingVisual): void {
    this.buildBeltBase(vis.root);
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

    // Grounded corner piers (`hazard_bumper`) & throat cowls
    for (const sx of [-0.41, 0.41]) {
      for (const sz of [-0.41, 0.41]) {
        this.addAtlasBox(g, 0.18, 0.34, 0.18, sx, 0.17, sz, {
          py: 'roof_hatch',
          all: 'hazard_bumper',
        });
      }
    }
    this.addAtlasBox(g, 0.84, 0.08, 0.14, 0, 0.31, 0.42, 'slate_armor');
    this.addAtlasBox(g, 0.84, 0.08, 0.14, 0, 0.31, -0.42, 'amber_casing');
    this.addAtlasBox(g, 0.14, 0.08, 0.84, -0.42, 0.31, 0, 'amber_casing');
    this.addAtlasBox(g, 0.14, 0.08, 0.84, 0.42, 0.31, 0, 'amber_casing');

    // Upper distribution manifold (`py: 'roof_hatch'`, walls `'amber_casing'`)
    this.addAtlasBox(g, 0.78, 0.2, 0.78, 0, 0.29, 0, {
      py: 'roof_hatch',
      pz: 'slate_armor',
      all: 'amber_casing',
    });
    this.addAtlasBox(g, 0.62, 0.045, 0.62, 0, 0.415, 0, {
      py: 'roof_hatch',
      all: 'amber_casing',
    });

    this.addChevron(g, 0, 0.442, -0.15, 0, 0.72, this.assets.chevronAmber);
    this.addChevron(g, -0.16, 0.442, 0.05, Math.PI * 0.5, 0.64, this.assets.chevronAmber);
    this.addChevron(g, 0.16, 0.442, 0.05, -Math.PI * 0.5, 0.64, this.assets.chevronAmber);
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

    for (const sx of [-0.41, 0.41]) {
      for (const sz of [-0.41, 0.41]) {
        this.addAtlasBox(g, 0.18, 0.32, 0.18, sx, 0.16, sz, {
          py: 'roof_hatch',
          all: 'hazard_bumper',
        });
      }
    }
    this.addAtlasBox(g, 0.84, 0.08, 0.14, 0, 0.3, 0.42, 'slate_armor');
    this.addAtlasBox(g, 0.14, 0.08, 0.84, -0.42, 0.3, 0, 'slate_armor');
    this.addAtlasBox(g, 0.14, 0.08, 0.84, 0.42, 0.3, 0, 'slate_armor');
    this.addAtlasBox(g, 0.84, 0.085, 0.14, 0, 0.305, -0.42, 'aether_conduit');

    // Converging collector housing (`py: 'roof_hatch'`, sides `'slate_armor'` + `'aether_conduit'`)
    this.addAtlasBox(g, 0.78, 0.19, 0.78, 0, 0.285, 0, {
      py: 'roof_hatch',
      px: 'aether_conduit',
      nx: 'aether_conduit',
      nz: 'aether_conduit',
      pz: 'slate_armor',
    });
    this.addAtlasBox(g, 0.62, 0.05, 0.62, 0, 0.405, -0.02, {
      py: 'roof_hatch',
      all: 'slate_armor',
    });

    this.addChevron(g, 0, 0.432, -0.06, 0, 0.98, this.assets.chevronCyan);
  }

  private buildBeltBridge(vis: BuildingVisual): void {
    const g = vis.root;
    this.buildBeltBase(g);

    // 4 `steel_ribbing` overpass truss piers on `hazard_bumper` footpads (clear soffit y = 0.53)
    for (const sx of [-0.43, 0.43]) {
      for (const sz of [-0.39, 0.39]) {
        this.addAtlasBox(g, 0.1, 0.55, 0.1, sx, 0.275, sz, 'steel_ribbing');
        this.addAtlasBox(g, 0.13, 0.1, 0.13, sx, 0.05, sz, 'hazard_bumper');
      }
    }
    for (const sz of [-0.39, 0.39]) {
      this.addAtlasBox(g, 0.42, 0.06, 0.08, 0, 0.54, sz, 'slate_armor');
    }

    // Flat center EW overpass span: x in [-0.16, +0.16], soffit y = 0.53, tread top y = 0.575
    this.addAtlasBox(g, 0.32, 0.03, 0.68, 0, 0.545, 0, 'slate_armor');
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

    // YXZ-pitched EW ramps connecting (+/-0.16, 0.575) down to (+/-0.49, 0.10)
    for (const side of [-1, 1]) {
      const ramp = new THREE.Group();
      ramp.position.set(side * 0.325, 0.332, 0);
      ramp.rotation.set(-side * 0.95, -Math.PI * 0.5, 0, 'YXZ');

      this.addAtlasBox(ramp, 0.68, 0.03, 0.55, 0, -0.012, 0, 'slate_armor');
      this.addBox(ramp, 0.62, 0.016, 0.55, 0, 0.01, 0, this.assets.beltTrackMat, false);
      this.addAtlasBox(ramp, 0.045, 0.05, 0.52, -0.33, 0.02, 0, 'amber_casing');
      this.addAtlasBox(ramp, 0.045, 0.05, 0.52, 0.33, 0.02, 0, 'amber_casing');
      g.add(ramp);
    }

    for (const sz of [-0.35, 0.35]) {
      this.addAtlasBox(g, 0.36, 0.08, 0.05, 0, 0.605, sz, 'amber_casing');
      this.addBox(g, 0.32, 0.026, 0.06, 0, 0.605, sz, this.assets.cyanDimGlow, false);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. MINING RIG (2x2 Open X-Truss Derrick, Kelly-Drive Gear, Grounded Collar)
  // ---------------------------------------------------------------------------

  private buildMiningRig(vis: BuildingVisual): void {
    const g = vis.root;

    // 4 grounded corner footpads (`hazard_bumper` caution sides + `plinth_pad` top)
    const footCoords: Array<[number, number]> = [
      [-0.78, -0.52],
      [0.78, -0.52],
      [-0.78, 0.76],
      [0.78, 0.76],
    ];
    for (const [fx, fz] of footCoords) {
      this.addAtlasBox(g, 0.38, 0.16, 0.34, fx, 0.08, fz, {
        py: 'plinth_pad',
        all: 'hazard_bumper',
      });
      this.addAtlasBox(g, 0.32, 0.1, 0.28, fx, 0.2, fz, {
        py: 'roof_hatch',
        all: 'amber_casing',
      });

      const topX = fx > 0 ? 0.56 : -0.56;
      const topZ = fz > 0 ? 0.54 : -0.44;
      this.addAtlasStrutBetween(g, fx, 0.2, fz, topX, 1.62, topZ, 0.16, 0.16, 'slate_armor');
      this.addAtlasStrutBetween(
        g,
        fx * 1.04,
        0.22,
        fz,
        topX * 1.08,
        1.6,
        topZ,
        0.06,
        0.06,
        'amber_casing'
      );
      this.addAtlasStrutBetween(
        g,
        fx * 0.48,
        0.13,
        fz * 0.45,
        fx,
        0.11,
        fz,
        0.09,
        0.09,
        'steel_ribbing'
      );
    }

    // Grounded Borehole Casing Collar bolted at y = 0.16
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
      'steel_ribbing',
      'roof_hatch',
      true,
      4
    );
    const casingFlange = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    casingFlange.rotation.x = Math.PI * 0.5;
    casingFlange.scale.setScalar(1.42);
    casingFlange.position.set(0, 0.22, boreholeZ);
    g.add(casingFlange);

    for (const sx of [-0.67, 0.67]) {
      this.addAtlasStrutBetween(g, sx, 0.9, -0.48, sx, 0.9, 0.65, 0.1, 0.1, 'steel_ribbing');
    }

    // Open Overhead Derrick Perimeter Ring + Open X-Truss Girders
    this.addAtlasBox(g, 1.26, 0.12, 0.12, 0, 1.64, -0.44, 'slate_armor');
    this.addAtlasBox(g, 1.26, 0.12, 0.12, 0, 1.64, 0.54, 'slate_armor');
    this.addAtlasBox(g, 0.12, 0.12, 1.1, -0.56, 1.64, 0.05, 'slate_armor');
    this.addAtlasBox(g, 0.12, 0.12, 1.1, 0.56, 1.64, 0.05, 'slate_armor');
    this.addAtlasStrutBetween(
      g,
      -0.56,
      1.64,
      -0.44,
      0,
      1.72,
      boreholeZ,
      0.09,
      0.09,
      'amber_casing'
    );
    this.addAtlasStrutBetween(
      g,
      0.56,
      1.64,
      -0.44,
      0,
      1.72,
      boreholeZ,
      0.09,
      0.09,
      'amber_casing'
    );
    this.addAtlasStrutBetween(
      g,
      -0.56,
      1.64,
      0.54,
      0,
      1.72,
      boreholeZ,
      0.09,
      0.09,
      'amber_casing'
    );
    this.addAtlasStrutBetween(
      g,
      0.56,
      1.64,
      0.54,
      0,
      1.72,
      boreholeZ,
      0.09,
      0.09,
      'amber_casing'
    );

    // Rotary Drive Head (`louver_vent` warm radiator slats + `roof_hatch` top) + Spinning Kelly-Drive Gear
    const kellyDriveGroup = new THREE.Group();
    kellyDriveGroup.position.set(0, 1.74, boreholeZ);
    this.addAtlasOct(kellyDriveGroup, 0.42, 0.22, 0, 0.08, 0, 'louver_vent', 'roof_hatch', true, 4);
    this.addAtlasCyl(
      kellyDriveGroup,
      0.18,
      0.18,
      0.26,
      12,
      0,
      0.18,
      0.28,
      'copper_coils',
      'roof_hatch',
      false,
      2
    );

    const kellyGear = new THREE.Group();
    kellyGear.position.set(0, 0.24, 0);
    const gearRim = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    gearRim.rotation.x = Math.PI * 0.5;
    gearRim.scale.setScalar(1.25);
    kellyGear.add(gearRim);
    this.addAtlasCyl(kellyGear, 0.16, 0.16, 0.1, 10, 0, 0.02, 0, 'slate_armor', 'roof_hatch');
    this.addAtlasBox(kellyGear, 0.72, 0.045, 0.07, 0, 0, 0, 'amber_casing');
    this.addAtlasBox(kellyGear, 0.07, 0.045, 0.72, 0, 0, 0, 'amber_casing');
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
        'steel_ribbing'
      );
      tooth.rotation.y = -ta;
    }
    kellyDriveGroup.add(kellyGear);
    g.add(kellyDriveGroup);
    vis.kellyDriveGroup = kellyDriveGroup;
    vis.kellyGear = kellyGear;

    for (const hx of [-0.36, 0.36]) {
      this.addAtlasCyl(g, 0.085, 0.085, 0.62, 12, hx, 1.32, boreholeZ, 'amber_casing', 'roof_hatch');
      this.addAtlasCyl(g, 0.048, 0.048, 0.85, 10, hx, 0.64, boreholeZ, 'steel_ribbing', 'roof_hatch');
    }

    // Rear Capacitor Pack (`pz: 'telemetry_screen'` glowing waveform display on rear face!)
    this.addAtlasBox(g, 0.96, 0.38, 0.3, 0, 1.22, 0.68, {
      pz: 'telemetry_screen',
      nz: 'louver_vent',
      py: 'roof_hatch',
      all: 'slate_armor',
    });
    this.addAtlasCyl(g, 0.11, 0.11, 0.32, 12, -0.28, 1.22, 0.82, 'copper_coils', 'roof_hatch');
    this.addAtlasCyl(g, 0.11, 0.11, 0.32, 12, 0.28, 1.22, 0.82, 'copper_coils', 'roof_hatch');

    // Twin Front (-Z) Output Hoods aligned dead-on at px = -0.50 & +0.50
    for (const px of [-0.5, 0.5]) {
      this.addAtlasStrutBetween(
        g,
        px * 0.45,
        0.26,
        -0.2,
        px,
        0.18,
        -0.72,
        0.42,
        0.08,
        'slate_armor'
      );
      this.addPortHood(g, px, -0.855, 0.88, 0.34, 0.28, 0, false, this.assets.chevronAmber);
    }

    // Rotating helical fluted auger drill assembly
    const drillGroup = new THREE.Group();
    drillGroup.position.set(0, 0.6, boreholeZ);

    this.addAtlasCyl(drillGroup, 0.11, 0.11, 1.24, 12, 0, 0.5, 0, 'steel_ribbing', 'roof_hatch');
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
  // 6. REFINER (2x2 Blast Furnace: `furnace_refractory` + `louver_vent` + `roof_hatch`)
  // ---------------------------------------------------------------------------

  private buildRefiner(vis: BuildingVisual): void {
    const g = vis.root;

    // Foundry plinth (`py: 'plinth_pad'`, side sills `'hazard_bumper'`)
    this.addAtlasBox(g, 1.9, 0.2, 1.4, 0, 0.1, 0, {
      py: 'plinth_pad',
      px: 'hazard_bumper',
      nx: 'hazard_bumper',
      all: 'slate_armor',
    });
    this.addAtlasBox(g, 1.78, 0.08, 1.32, 0, 0.24, 0, {
      py: 'plinth_pad',
      all: 'slate_armor',
    });

    // Blast-furnace chamber: `pz/nz: 'furnace_refractory'` (glowing molten channels!), `px/nx: 'louver_vent'`
    this.addAtlasBox(g, 1.14, 0.92, 1.24, -0.25, 0.74, 0, {
      pz: 'furnace_refractory',
      nz: 'furnace_refractory',
      px: 'louver_vent',
      nx: 'louver_vent',
      py: 'roof_hatch',
    });
    for (const rz of [-0.4, 0, 0.4]) {
      this.addAtlasBox(g, 1.2, 0.96, 0.1, -0.25, 0.74, rz, 'steel_ribbing');
    }
    // Beveled `roof_hatch` top + thin 0.075m `amber_casing` edge trim
    this.addAtlasBox(g, 1.18, 0.1, 1.26, -0.25, 1.23, 0, {
      py: 'roof_hatch',
      all: 'slate_armor',
    });
    this.addAtlasBox(g, 1.22, 0.06, 0.075, -0.25, 1.24, -0.61, 'amber_casing');
    this.addAtlasBox(g, 1.22, 0.06, 0.075, -0.25, 1.24, 0.61, 'amber_casing');
    this.addAtlasBox(g, 0.075, 0.06, 1.16, -0.82, 1.24, 0, 'amber_casing');

    // Recessed recipe-tinted molten crucible bath + animated slag skimmer arm
    const crucibleMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf97316,
      emissiveIntensity: 0.9,
      roughness: 0.24,
      metalness: 0.15,
    });
    vis.disposables.push(crucibleMat);
    vis.crucibleMat = crucibleMat;

    this.addAtlasOct(g, 0.46, 0.22, -0.25, 1.38, -0.04, 'slate_armor', 'roof_hatch', false, 4);
    this.addCyl(g, 0.36, 0.06, 0.36, -0.25, 1.475, -0.04, crucibleMat, false);

    const skimmerPivot = new THREE.Group();
    skimmerPivot.position.set(-0.67, 1.5, -0.04);
    this.addAtlasCyl(skimmerPivot, 0.06, 0.06, 0.16, 10, 0, 0.02, 0, 'steel_ribbing');
    this.addAtlasBox(skimmerPivot, 0.5, 0.04, 0.045, 0.25, 0.06, 0, 'amber_casing');
    this.addAtlasBox(skimmerPivot, 0.06, 0.09, 0.18, 0.45, 0.01, 0, 'steel_ribbing');
    g.add(skimmerPivot);
    vis.skimmerPivot = skimmerPivot;

    // Exhaust manifold + twin `steel_ribbing` smokestacks with `copper_coils` collars
    this.addAtlasBox(g, 0.48, 0.68, 1.16, 0.54, 0.62, 0.02, {
      px: 'louver_vent',
      py: 'roof_hatch',
      all: 'slate_armor',
    });
    const stacks: Array<[number, number]> = [
      [-0.22, 2.02],
      [0.28, 2.26],
    ];
    for (const [sz, topY] of stacks) {
      const h = topY - 0.88;
      const cy = 0.88 + h * 0.5;
      this.addAtlasCyl(g, 0.17, 0.17, h, 14, 0.5, cy, sz, 'steel_ribbing', 'roof_hatch', false, 2);
      this.addAtlasCyl(g, 0.22, 0.22, 0.24, 14, 0.5, 1.32, sz, 'copper_coils', 'roof_hatch', false, 2);
      this.addAtlasCyl(
        g,
        0.21,
        0.21,
        0.1,
        14,
        0.5,
        topY - 0.08,
        sz,
        'amber_casing',
        'roof_hatch',
        false,
        2
      );
      this.addAtlasCyl(g, 0.23, 0.23, 0.06, 14, 0.5, topY, sz, 'slate_armor', 'roof_hatch', false, 2);
      this.addCyl(g, 0.14, 0.03, 0.14, 0.5, topY + 0.02, sz, this.assets.rollerBed, false);
      this.addAtlasPipeBetween(g, 0.2, 1.08, sz, 0.5, 0.96, sz, 0.075, 'copper_coils');
    }

    // Twin Rear (+Z) Intakes & Twin Front (-Z) Ingot Outputs at px = -0.50 & +0.50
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
        this.assets.chevronCyan
      );
      this.addAtlasStrutBetween(
        g,
        px,
        0.36,
        0.72,
        px * 0.65,
        0.62,
        0.48,
        0.34,
        0.1,
        'slate_armor'
      );
      this.addPortHood(g, px, -0.855, 0.88, 0.36, 0.28, 0, false, this.assets.chevronAmber);
    }
  }

  // ---------------------------------------------------------------------------
  // 7. ASSEMBLER (2x2 CNC Workcell: `telemetry_screen` Consoles + Open Bridge)
  // ---------------------------------------------------------------------------

  private buildAssembler(vis: BuildingVisual): void {
    const g = vis.root;

    // CNC base plinth (`py: 'plinth_pad'`, side sills `'hazard_bumper'`)
    this.addAtlasBox(g, 1.9, 0.22, 1.4, 0, 0.11, 0, {
      py: 'plinth_pad',
      px: 'hazard_bumper',
      nx: 'hazard_bumper',
      all: 'slate_armor',
    });
    this.addAtlasBox(g, 1.54, 0.09, 1.32, 0, 0.265, 0, {
      py: 'plinth_pad',
      all: 'slate_armor',
    });

    // Illuminated cyan laser-etched assembly platen + workpiece fixture
    this.addBox(g, 0.98, 0.03, 0.94, 0, 0.325, 0, this.assets.rollerBed, false);
    this.addBox(g, 0.9, 0.012, 0.024, 0, 0.346, -0.42, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.9, 0.012, 0.024, 0, 0.346, 0.42, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.024, 0.012, 0.82, -0.42, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.024, 0.012, 0.82, 0.42, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.78, 0.01, 0.016, 0, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addBox(g, 0.016, 0.01, 0.78, 0, 0.346, 0, this.assets.cyanDimGlow, false);
    this.addAtlasOct(g, 0.22, 0.06, 0, 0.375, 0, 'steel_ribbing', 'roof_hatch', true, 4);
    this.addAtlasBox(g, 0.22, 0.05, 0.22, 0, 0.425, 0, 'gold_quantum');

    // 4-Post `amber_casing` Gantry Columns + `telemetry_screen` Side Control Cabinets + `copper_coils`
    for (const sx of [-0.79, 0.79]) {
      for (const sz of [-0.54, 0.54]) {
        this.addAtlasBox(g, 0.22, 0.22, 0.22, sx, 0.31, sz, 'hazard_bumper');
        this.addAtlasBox(g, 0.16, 1.32, 0.18, sx, 1.04, sz, 'amber_casing');
      }
      this.addAtlasBox(g, 0.2, 0.14, 1.32, sx, 1.72, 0, {
        py: 'roof_hatch',
        all: 'slate_armor',
      });
      this.addBox(g, 0.08, 0.04, 1.28, sx, 1.81, 0, this.assets.steelTrim);

      // Side CNC telemetry cabinets (`telemetry_screen` facing outward on -X and +X!)
      this.addAtlasBox(g, 0.22, 0.46, 0.72, sx, 0.52, 0, {
        px: sx > 0 ? 'telemetry_screen' : 'slate_armor',
        nx: sx < 0 ? 'telemetry_screen' : 'slate_armor',
        pz: 'louver_vent',
        nz: 'louver_vent',
        py: 'roof_hatch',
      });
      for (const cz of [-0.2, 0, 0.2]) {
        this.addAtlasCyl(g, 0.065, 0.065, 0.34, 10, sx, 0.88, cz, 'copper_coils', 'roof_hatch');
        this.addCyl(g, 0.045, 0.05, 0.045, sx, 1.07, cz, this.assets.cyanGlow, false);
      }
    }

    // Twin-Rail Open-Center Gantry Bridge (dz = +/-0.11)
    const gantryBridge = new THREE.Group();
    gantryBridge.position.set(0, 1.84, 0);
    for (const dz of [-0.11, 0.11]) {
      this.addAtlasBox(gantryBridge, 1.76, 0.11, 0.065, 0, 0.04, dz, 'steel_ribbing');
      this.addAtlasBox(gantryBridge, 1.44, 0.035, 0.072, 0, 0.105, dz, 'amber_casing');
    }
    this.addAtlasBox(gantryBridge, 0.22, 0.1, 0.32, -0.79, 0.01, 0, 'roof_hatch');
    this.addAtlasBox(gantryBridge, 0.22, 0.1, 0.32, 0.79, 0.01, 0, 'roof_hatch');

    const armBase = new THREE.Group();
    armBase.position.set(0, 0.02, 0);
    this.addAtlasCyl(armBase, 0.17, 0.17, 0.14, 12, 0, -0.05, 0, 'steel_ribbing', 'roof_hatch');
    this.addAtlasCyl(armBase, 0.2, 0.2, 0.05, 12, 0, -0.13, 0, 'copper_coils', 'roof_hatch');
    this.addAtlasStrutBetween(armBase, 0, -0.14, 0, 0, -0.62, 0.14, 0.15, 0.11, 'amber_casing');
    this.addAtlasPipeBetween(armBase, 0, -0.18, -0.08, 0, -0.56, 0.06, 0.04, 'steel_ribbing');

    const armFore = new THREE.Group();
    armFore.position.set(0, -0.62, 0.14);
    this.addAtlasCyl(armFore, 0.09, 0.09, 0.2, 10, 0, 0, 0, 'slate_armor', 'roof_hatch').rotation.z =
      Math.PI * 0.5;
    this.addAtlasStrutBetween(armFore, 0, 0, 0, 0, -0.44, -0.18, 0.1, 0.1, 'steel_ribbing');
    this.addAtlasCyl(armFore, 0.072, 0.072, 0.09, 10, 0, -0.46, -0.19, 'copper_coils', 'roof_hatch');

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
    tip.position.set(0, -0.56, -0.19);
    armFore.add(tip);

    armBase.add(armFore);
    gantryBridge.add(armBase);
    g.add(gantryBridge);
    vis.gantryBridge = gantryBridge;
    vis.armBase = armBase;
    vis.armFore = armFore;

    // Twin Rear (+Z) Component Hoppers & Twin Front (-Z) Output Hoods at px = -0.50 & +0.50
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
        this.assets.chevronAmber
      );
      this.addPortHood(g, px, -0.855, 0.88, 0.36, 0.28, 0, false, this.assets.chevronCyan);
    }
  }

  // ---------------------------------------------------------------------------
  // 8. PLANTER (2x2 Crystal-Clear Dome + Atlas `bio_moss` Bioluminescent Soil!)
  // ---------------------------------------------------------------------------

  private buildPlanter(vis: BuildingVisual): void {
    const g = vis.root;

    // Octagonal irrigated basin (`hazard_bumper` skirt + `louver_vent` / `slate_armor` walls)
    this.addAtlasOct(g, 0.78, 0.16, 0, 0.08, 0, 'hazard_bumper', 'plinth_pad', true, 4);
    this.addAtlasOct(g, 0.77, 0.22, 0, 0.26, 0, 'louver_vent', 'slate_armor', false, 4);
    this.addAtlasOct(g, 0.8, 0.05, 0, 0.385, 0, 'steel_ribbing', 'slate_armor', false, 4);

    // 4 `copper_coils` nutrient canisters on +/-X flanks (sx = +/-0.82, sz = +/-0.36)
    for (const sx of [-0.82, 0.82]) {
      for (const sz of [-0.36, 0.36]) {
        this.addAtlasCyl(g, 0.105, 0.105, 0.36, 12, sx, 0.18, sz, 'copper_coils', 'roof_hatch');
        this.addAtlasCyl(g, 0.115, 0.115, 0.05, 12, sx, 0.38, sz, 'slate_armor', 'roof_hatch');
        this.addAtlasPipeBetween(
          g,
          sx,
          0.26,
          sz,
          sx * 0.84,
          0.28,
          sz * 0.88,
          0.032,
          'steel_ribbing'
        );
      }
    }

    // Irrigated interior soil disc UV-mapped directly to `bio_moss` (glowing lime root veins in atlas!)
    this.addAtlasOct(g, 0.69, 0.22, 0, 0.11, 0, 'bio_moss', 'bio_moss', false, 2, false);

    // Subdued UV grow-ring
    const growRing = new THREE.Mesh(this.assets.anchorHaloOuter, this.assets.planterGrowMat);
    growRing.rotation.x = Math.PI * 0.5;
    growRing.scale.setScalar(0.96);
    growRing.position.y = 0.38;
    g.add(growRing);

    // Twin Rear (+Z) Seed Ports & Twin Front (-Z) Harvest Ports at px = -0.50 & +0.50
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
        this.assets.chevronAmber
      );
      this.addPortHood(g, px, -0.865, 0.84, 0.3, 0.25, 0, false, this.assets.chevronCyan);
    }

    // Vibrant two-tier alien flora rising up to y ~ 0.90 under dome
    const floraGroup = new THREE.Group();
    floraGroup.position.y = 0.22;

    this.addCyl(floraGroup, 0.15, 0.16, 0.18, 0, 0.07, 0, this.assets.floraStemMat, false);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const frondPivot = new THREE.Group();
      frondPivot.rotation.y = a;
      const blade = new THREE.Mesh(this.assets.coneDrill, this.assets.floraLeaf);
      const upperTier = i % 2 === 0;
      blade.scale.set(0.46, upperTier ? 0.66 : 0.54, 0.15);
      blade.position.set(0, upperTier ? 0.29 : 0.21, upperTier ? 0.2 : 0.27);
      blade.rotation.x = upperTier ? 0.46 : 0.72;
      frondPivot.add(blade);
      floraGroup.add(frondPivot);
    }

    const podOffsets: Array<[number, number, number]> = [
      [0, 0.5, 0],
      [-0.24, 0.35, 0.18],
      [0.25, 0.37, -0.16],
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
      body.scale.set(0.145, 0.18, 0.145);
      podGrp.add(body);
      const rib = new THREE.Mesh(this.assets.sphereUnit, this.assets.emeraldGlow);
      rib.scale.set(0.05, 0.186, 0.158);
      podGrp.add(rib);
      this.addCyl(podGrp, 0.05, 0.032, 0.05, 0, 0.18, 0, this.assets.floraStemMat, false);

      floraGroup.add(podGrp);
      floraPods.push(podGrp);
    }

    g.add(floraGroup);
    vis.floraGroup = floraGroup;
    vis.floraPods = floraPods;

    // Crystal-clear dark-tinted smooth architectural glass dome (opacity 0.11)
    const dome = new THREE.Mesh(this.assets.domeHemi, this.assets.glassDome);
    dome.scale.setScalar(0.9);
    dome.position.y = 0.39;
    g.add(dome);

    const midGlaze = new THREE.Mesh(this.assets.domeGlazeRing, this.assets.facilityAtlasMat);
    midGlaze.rotation.x = Math.PI * 0.5;
    midGlaze.position.y = 0.72;
    g.add(midGlaze);

    const archX = new THREE.Mesh(this.assets.meridianArch, this.assets.facilityAtlasMat);
    archX.scale.setScalar(0.9);
    archX.position.y = 0.39;
    g.add(archX);

    const archZ = new THREE.Mesh(this.assets.meridianArchAmber, this.assets.facilityAtlasMat);
    archZ.scale.setScalar(0.9);
    archZ.rotation.y = Math.PI * 0.5;
    archZ.position.y = 0.39;
    g.add(archZ);

    this.addAtlasOct(g, 0.22, 0.08, 0, 1.16, 0, 'slate_armor', 'roof_hatch', true, 4);
    this.addCyl(g, 0.13, 0.035, 0.13, 0, 1.21, 0, this.assets.emeraldGlow, false);
  }

  // ---------------------------------------------------------------------------
  // 9. THERMAL BANK (2x2 Generator: `furnace_refractory` + `copper_coils` Fins)
  // ---------------------------------------------------------------------------

  private buildThermalBank(vis: BuildingVisual): void {
    const g = vis.root;

    this.addAtlasBox(g, 1.9, 0.24, 1.62, 0, 0.12, -0.12, {
      py: 'plinth_pad',
      px: 'hazard_bumper',
      nx: 'hazard_bumper',
      nz: 'hazard_bumper',
      pz: 'slate_armor',
    });
    this.addAtlasBox(g, 1.74, 0.08, 1.5, 0, 0.28, -0.12, {
      py: 'plinth_pad',
      all: 'slate_armor',
    });

    // Twin radiator manifolds (`furnace_refractory` + `louver_vent`) & 2x5 `copper_coils` heat-sink fins
    for (const side of [-1, 1]) {
      const rx = side * 0.72;
      this.addAtlasBox(g, 0.26, 1.04, 1.4, side * 0.64, 0.82, -0.08, {
        px: 'furnace_refractory',
        nx: 'furnace_refractory',
        pz: 'louver_vent',
        nz: 'louver_vent',
        py: 'roof_hatch',
      });
      this.addAtlasCyl(
        g,
        0.055,
        0.055,
        1.44,
        10,
        side * 0.56,
        1.36,
        -0.08,
        'copper_coils',
        'roof_hatch'
      ).rotation.x = Math.PI * 0.5;

      for (let i = 0; i < 5; i++) {
        const fz = -0.6 + i * 0.26;
        const finGrp = new THREE.Group();
        finGrp.position.set(rx, 0.84, fz);
        finGrp.rotation.y = side * 0.14;
        this.addAtlasBox(finGrp, 0.34, 0.92, 0.075, 0, 0, 0, 'copper_coils');
        this.addAtlasBox(finGrp, 0.08, 0.86, 0.095, side * 0.16, 0, 0, 'amber_casing');
        g.add(finGrp);
      }
    }

    // Central plasma containment chamber + 8 `steel_ribbing` sight-bars
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x243244,
      emissive: 0x0f172a,
      emissiveIntensity: 0.12,
      roughness: 0.24,
      metalness: 0.2,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    this.addAtlasCyl(g, 0.52, 0.52, 0.14, 16, 0, 0.38, -0.06, 'slate_armor', 'roof_hatch', false, 4);
    this.addCyl(g, 0.41, 1.02, 0.41, 0, 0.92, -0.06, coreMat, false);
    this.addAtlasCyl(g, 0.54, 0.54, 0.14, 16, 0, 1.44, -0.06, 'slate_armor', 'roof_hatch', false, 4);

    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      this.addAtlasBox(
        g,
        0.05,
        1.04,
        0.05,
        Math.cos(a) * 0.47,
        0.92,
        -0.06 + Math.sin(a) * 0.47,
        'steel_ribbing'
      );
    }
    const midBand = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.facilityAtlasMat);
    midBand.rotation.x = Math.PI * 0.5;
    midBand.scale.setScalar(0.86);
    midBand.position.set(0, 0.92, -0.06);
    g.add(midBand);

    // Top turbine shroud (`louver_vent` / `roof_hatch`) + 6 `slate_armor` / `amber_casing` fan blades
    this.addAtlasCyl(
      g,
      0.56,
      0.56,
      0.2,
      20,
      0,
      1.58,
      -0.06,
      'louver_vent',
      'roof_hatch',
      true,
      4
    );
    const shroudRim = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.facilityAtlasMat);
    shroudRim.rotation.x = Math.PI * 0.5;
    shroudRim.scale.setScalar(1.0);
    shroudRim.position.set(0, 1.68, -0.06);
    g.add(shroudRim);

    this.addAtlasBox(g, 1.1, 0.035, 0.045, 0, 1.5, -0.06, 'steel_ribbing');
    this.addAtlasBox(g, 0.045, 0.035, 1.1, 0, 1.5, -0.06, 'steel_ribbing');

    const rotor = new THREE.Group();
    rotor.position.set(0, 1.57, -0.06);
    this.addAtlasCyl(rotor, 0.16, 0.16, 0.14, 12, 0, 0, 0, 'slate_armor', 'roof_hatch');
    this.addAtlasCyl(rotor, 0.09, 0.09, 0.18, 10, 0, 0.03, 0, 'steel_ribbing', 'roof_hatch');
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
        'slate_armor',
        false
      );
      blade.rotation.x = 0.42;
      const tip = this.addAtlasBox(
        bladePivot,
        0.06,
        0.026,
        0.13,
        0.46,
        0,
        0,
        'amber_casing',
        false
      );
      tip.rotation.x = 0.42;
      rotor.add(bladePivot);
    }
    g.add(rotor);
    vis.turbineRotor = rotor;

    // Twin Rear (+Z) Fuel Intake Hoppers at px = -0.50 & +0.50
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
        this.assets.chevronAmber
      );
      this.addAtlasPipeBetween(g, px, 0.38, 0.72, px * 0.35, 0.62, 0.34, 0.095, 'copper_coils');
    }
  }

  // ---------------------------------------------------------------------------
  // 10. RELAY PYLON (1x1 Tapered Steel Lattice, Capped Legs at y=3.46, Halo y=3.50)
  // ---------------------------------------------------------------------------

  private buildRelayPylon(vis: BuildingVisual): void {
    const g = vis.root;

    this.addAtlasOct(g, 0.47, 0.2, 0, 0.1, 0, 'hazard_bumper', 'plinth_pad', true, 4);
    this.addAtlasOct(g, 0.38, 0.1, 0, 0.25, 0, 'slate_armor', 'roof_hatch', true, 4);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const gusset = this.addAtlasBox(
        g,
        0.07,
        0.24,
        0.16,
        Math.cos(a) * 0.34,
        0.18,
        Math.sin(a) * 0.34,
        'amber_casing'
      );
      gusset.rotation.y = -a + Math.PI * 0.5;
    }

    const legPosAt = (y: number): number => {
      const t = (y - 0.24) / (3.46 - 0.24);
      return 0.25 * (1 - t) + 0.1 * t;
    };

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
          0.058,
          0.058,
          'steel_ribbing'
        );
      }
    }

    // Solid `roof_hatch` mast cap plate at y = 3.46
    this.addAtlasBox(g, 0.28, 0.06, 0.28, 0, 3.45, 0, {
      py: 'roof_hatch',
      all: 'slate_armor',
    });
    this.addAtlasBox(g, 0.3, 0.025, 0.3, 0, 3.48, 0, 'steel_ribbing');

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
        t === 1 ? 'amber_casing' : 'slate_armor',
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
          'steel_ribbing',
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
          'steel_ribbing',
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
          'steel_ribbing',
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
          'steel_ribbing',
          false
        );
      }
    }

    const topMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.05,
      roughness: 0.24,
      metalness: 0.2,
    });
    vis.disposables.push(topMat);
    vis.pylonTopMat = topMat;

    this.addAtlasCyl(g, 0.065, 0.065, 1.15, 10, 0, 3.18, 0, 'steel_ribbing');
    for (const [iy, ir] of [
      [2.88, 0.19],
      [3.08, 0.17],
      [3.28, 0.15],
    ]) {
      this.addCyl(g, ir, 0.055, ir, 0, iy, 0, topMat, false);
      this.addAtlasCyl(g, 0.095, 0.095, 0.05, 10, 0, iy - 0.055, 0, 'copper_coils');
    }

    const catchHalo = new THREE.Mesh(this.assets.pylonRing, this.assets.facilityAtlasMat);
    catchHalo.rotation.x = Math.PI * 0.5;
    catchHalo.position.y = 3.5;
    g.add(catchHalo);

    const innerGlowHalo = new THREE.Mesh(this.assets.stashInnerRing, topMat);
    innerGlowHalo.rotation.x = Math.PI * 0.5;
    innerGlowHalo.scale.setScalar(1.12);
    innerGlowHalo.position.y = 3.5;
    g.add(innerGlowHalo);

    this.addAtlasBox(g, 0.58, 0.04, 0.04, 0, 3.5, 0, 'steel_ribbing', false);
    this.addAtlasBox(g, 0.04, 0.04, 0.58, 0, 3.5, 0, 'steel_ribbing', false);

    const finial = new THREE.Mesh(this.assets.pipGeo, topMat);
    finial.scale.set(1.1, 1.65, 1.1);
    finial.position.y = 3.76;
    g.add(finial);
  }

  // ---------------------------------------------------------------------------
  // 11. PULSE TURRET (1x1 Pedestal, `roof_hatch` Gunhouse, `copper_coils` Drum)
  // ---------------------------------------------------------------------------

  private buildPulseTurret(vis: BuildingVisual): void {
    const g = vis.root;

    this.addAtlasOct(g, 0.46, 0.2, 0, 0.1, 0, 'hazard_bumper', 'plinth_pad', true, 4);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        this.addAtlasBox(g, 0.16, 0.12, 0.16, sx * 0.36, 0.06, sz * 0.36, 'hazard_bumper');
        this.addAtlasStrutBetween(
          g,
          sx * 0.36,
          0.1,
          sz * 0.36,
          sx * 0.22,
          0.36,
          sz * 0.22,
          0.075,
          0.075,
          'steel_ribbing'
        );
      }
    }

    this.addAtlasCyl(g, 0.33, 0.33, 0.24, 14, 0, 0.32, 0, 'louver_vent', 'roof_hatch', false, 3);
    this.addAtlasCyl(g, 0.35, 0.35, 0.07, 14, 0, 0.46, 0, 'amber_casing', 'roof_hatch', false, 3);
    this.addAtlasCyl(g, 0.25, 0.25, 0.18, 14, 0, 0.58, 0, 'copper_coils', 'roof_hatch', false, 2);

    const head = new THREE.Group();
    head.position.y = 0.78;

    // Rotating gunhouse (`py: 'roof_hatch'`, sides `'amber_casing'`)
    this.addAtlasBox(head, 0.5, 0.28, 0.46, 0, 0, 0.06, {
      py: 'roof_hatch',
      px: 'amber_casing',
      nx: 'amber_casing',
      all: 'slate_armor',
    });
    const glacis = this.addAtlasBox(head, 0.46, 0.21, 0.2, 0, -0.02, -0.18, 'slate_armor');
    glacis.rotation.x = 0.42;
    this.addAtlasBox(head, 0.3, 0.07, 0.38, 0, 0.17, 0.06, {
      py: 'roof_hatch',
      all: 'amber_casing',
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
      'roof_hatch',
      false,
      2
    );
    drum.rotation.z = Math.PI * 0.5;
    this.addBox(head, 0.3, 0.045, 0.05, 0, 0.13, 0.37, this.assets.coralGlow, false);

    // Side target-acquisition sensor pod (`px: 'telemetry_screen'`) + cyan lens
    this.addAtlasBox(head, 0.13, 0.15, 0.24, 0.3, 0.04, -0.02, {
      px: 'telemetry_screen',
      all: 'slate_armor',
    });
    const lens = this.addCyl(
      head,
      0.05,
      0.04,
      0.05,
      0.3,
      0.04,
      -0.15,
      this.assets.cyanGlow,
      false
    );
    lens.rotation.x = Math.PI * 0.5;

    const buildBarrel = (bx: number): THREE.Group => {
      this.addAtlasBox(head, 0.125, 0.135, 0.22, bx, 0.01, -0.22, {
        px: 'louver_vent',
        nx: 'louver_vent',
        all: 'slate_armor',
      });
      this.addAtlasBox(head, 0.14, 0.048, 0.055, bx, 0.01, -0.3, 'amber_casing');

      const barrelGrp = new THREE.Group();
      const tube = this.addAtlasCyl(
        barrelGrp,
        0.044,
        0.044,
        0.36,
        10,
        bx,
        0.01,
        -0.33,
        'steel_ribbing',
        'roof_hatch'
      );
      tube.rotation.x = Math.PI * 0.5;
      this.addBox(barrelGrp, 0.03, 0.03, 0.26, bx, 0.062, -0.35, this.assets.cyanGlow, false);
      this.addAtlasBox(barrelGrp, 0.088, 0.088, 0.09, bx, 0.01, -0.49, 'slate_armor');
      head.add(barrelGrp);
      return barrelGrp;
    };

    vis.turretBarrelL = buildBarrel(-0.145);
    vis.turretBarrelR = buildBarrel(0.145);

    g.add(head);
    vis.turretHead = head;
  }

  // ---------------------------------------------------------------------------
  // 12. STASH PORT (1x1 Quantum Depot — `gold_quantum` Pad & Clamps, 4-Side Sink)
  // ---------------------------------------------------------------------------

  private buildStashPort(vis: BuildingVisual): void {
    const g = vis.root;

    const padZ = 0.02;
    this.addAtlasOct(g, 0.36, 0.16, 0, 0.08, padZ, 'gold_quantum', 'gold_quantum', true, 4);
    this.addAtlasOct(g, 0.32, 0.08, 0, 0.2, padZ, 'slate_armor', 'gold_quantum', true, 4);
    this.addAtlasCyl(g, 0.25, 0.25, 0.05, 12, 0, 0.255, padZ, 'copper_coils', 'gold_quantum');

    // 4 `gold_quantum` corner emitter clamps
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cz = padZ + sz * 0.28;
        this.addAtlasBox(g, 0.11, 0.18, 0.11, sx * 0.29, 0.14, cz, 'gold_quantum');
        this.addAtlasStrutBetween(
          g,
          sx * 0.29,
          0.22,
          cz,
          sx * 0.21,
          0.35,
          padZ + sz * 0.2,
          0.055,
          0.055,
          'steel_ribbing'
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
      this.addAtlasBox(slot, 0.06, 0.14, 0.15, -0.27, 0.07, 0, 'gold_quantum');
      this.addAtlasBox(slot, 0.06, 0.14, 0.15, 0.27, 0.07, 0, 'gold_quantum');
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

    vis.stashChevron = this.addPortHood(g, 0, -0.39, 0.56, 0.21, 0.2, 0, false, spoutMat);

    const outerRing = new THREE.Mesh(this.assets.stashOuterRing, this.assets.stashGoldRingMat);
    outerRing.rotation.x = Math.PI * 0.5;
    outerRing.position.set(0, 0.34, padZ);
    g.add(outerRing);
    vis.stashVortexMesh = outerRing;

    const innerRing = new THREE.Mesh(this.assets.stashInnerRing, this.assets.stashCyanRingMat);
    innerRing.position.set(0, 0.49, padZ);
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
    crystal.position.set(0, 0.49, padZ);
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
      let gVis = this.ghostVisuals.get(g.id);
      if (!gVis) {
        gVis = this.createGhostVisual(g);
        this.ghostVisuals.set(g.id, gVis);
        this.ghostsLayer.add(gVis.root);
      }

      const groundY = terrainHeightAt(state, g.x + 0.5, g.z + 0.5);
      gVis.root.position.set(g.x + g.w * 0.5, groundY, g.z + g.h * 0.5);
      gVis.root.rotation.y = g.type === 'belt_bridge' ? 0 : dirToRotY(g.dir);

      const prog = Math.max(0, Math.min(1, g.buildProgress));
      const fillRatio = Math.max(0.08, prog);
      gVis.fillMesh.scale.y = gVis.maxHeight * fillRatio;
      gVis.fillMesh.position.y = gVis.maxHeight * fillRatio * 0.5 + 0.03;

      const shimmer = Math.sin(elapsedSec * 7 + g.id) * 0.022;
      gVis.bandGroup.position.y =
        0.06 + prog * (gVis.maxHeight - 0.07) + shimmer;
    }
  }

  private createGhostVisual(g: GhostEntity): GhostVisual {
    const root = new THREE.Group();
    const disposables: THREE.Material[] = [];
    const maxHeight = ghostHeightForType(g.type);
    const def = BUILDINGS[g.type];
    const fw = def.w * 0.9;
    const fh = def.h * 0.9;

    const tint = new THREE.Color(g.placedByColor || '#38bdf8');
    const brightTint = tint.clone().lerp(new THREE.Color(0xffffff), 0.45);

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
  // 11 Bespoke 3D Belt Cargo Items (1.14x) + Pitch-Aligned Overpass Pallets
  // ---------------------------------------------------------------------------

  private pushLaneItemInstance(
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

    const omt = 1 - p;
    const ox = omt * omt * entryX + p * p * exitX;
    const oz = omt * omt * entryZ + p * p * exitZ;

    const tx = -2 * omt * entryX + 2 * p * exitX;
    const tz = -2 * omt * entryZ + 2 * p * exitZ;
    const yaw = Math.atan2(tx, tz);

    let hop = 0;
    let pitchX = 0;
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
      hop =
        Math.max((hRear + hFront) * 0.5, hMid) +
        (1 - Math.cos(pitchX)) * 0.14;
    }

    const wy = baseY + 0.156 + hop;

    this.dummyObj.position.set(cx + ox, wy, cz + oz);
    this.dummyObj.rotation.set(pitchX, yaw, 0, 'YXZ');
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
