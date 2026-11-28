import * as THREE from 'three';
import { tileIdx } from '../shared/constants.ts';
import { BUILDINGS } from '../shared/registry.ts';
import type {
  BuildingEntity,
  BuildingType,
  CoopPing,
  GhostEntity,
  ItemId,
  PlayerEntity,
  SimEvent,
  WorldState,
} from '../shared/types.ts';
import {
  type CharacterMaterialSet,
  createCharacterMaterialSet,
} from './characterAtlas.ts';
import {
  type AdaAutomatonRigInstance,
  type TiltRotorDroneRigInstance,
  createAdaAutomatonRig,
  createGridLogisticsDroneRig,
  createPersonalDroneRig,
  poseAdaAutomatonRig,
  poseTiltRotorDrone,
} from './characters/adaAndDronesRig.ts';
import {
  type CorruptionVisualInstance,
  createCorruptionVisual,
  updateCorruptionVisualPose,
} from './characters/corruptionRigs.ts';
import { terrainHeightAt } from './clientTypes.ts';
import type { WorldLabelItem } from './clientTypes.ts';
import { FACTORIO_ENGINEER_GRID, getWorldTextures } from './textureLibrary.ts';
import {
  createUvBoxGeometry,
  createUvCylinderGeometry,
} from './uvAtlas.ts';

const MAX_PULSE_BEADS = 256;
const GRID_DRONE_POOL_SIZE = 6;
const INITIAL_VFX_MAT_POOL = 40;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

const ENGINEER_SEG_X = 10;
const ENGINEER_SEG_Y = 12;
const ENGINEER_QUAD_W = 1.56;
const ENGINEER_QUAD_H = 2.0;
const ENGINEER_PX0 = 40;
const ENGINEER_PX1 = 216;
const ENGINEER_PY0 = 10;
const ENGINEER_PY1 = 236;
const ENGINEER_CELL_PX = 256;
const SUN_PERP_YAW = Math.atan2(56, 42);

function computeEngineerDirRow(smoothYaw: number): number {
  const twoPi = Math.PI * 2;
  const normYaw = ((smoothYaw % twoPi) + twoPi) % twoPi;
  return Math.round(normYaw / (Math.PI / 4)) % FACTORIO_ENGINEER_GRID.rows;
}

function updateEngineerSpriteUvs(
  geo: THREE.BufferGeometry,
  frameCol: number,
  dirRow: number
): void {
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uvAttr) return;

  const u0 =
    (frameCol + ENGINEER_PX0 / ENGINEER_CELL_PX) / FACTORIO_ENGINEER_GRID.cols;
  const u1 =
    (frameCol + ENGINEER_PX1 / ENGINEER_CELL_PX) / FACTORIO_ENGINEER_GRID.cols;
  const v1 =
    1 - (dirRow + ENGINEER_PY0 / ENGINEER_CELL_PX) / FACTORIO_ENGINEER_GRID.rows;
  const v0 =
    1 - (dirRow + ENGINEER_PY1 / ENGINEER_CELL_PX) / FACTORIO_ENGINEER_GRID.rows;
  const du = u1 - u0;
  const dv = v1 - v0;

  let vIdx = 0;
  for (let iy = 0; iy <= ENGINEER_SEG_Y; iy++) {
    const fy = iy / ENGINEER_SEG_Y;
    const v = v0 + fy * dv;
    for (let ix = 0; ix <= ENGINEER_SEG_X; ix++) {
      const fx = ix / ENGINEER_SEG_X;
      uvAttr.setXY(vIdx++, u0 + fx * du, v);
    }
  }
  uvAttr.needsUpdate = true;
}

function createEngineerReliefGeometry(): THREE.BufferGeometry {
  const cols = ENGINEER_SEG_X + 1;
  const rows = ENGINEER_SEG_Y + 1;
  const vertCount = cols * rows;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  let pIdx = 0;
  let nIdx = 0;
  for (let iy = 0; iy < rows; iy++) {
    const fy = iy / ENGINEER_SEG_Y;
    const y = fy * ENGINEER_QUAD_H;
    const archY = Math.sin(fy * Math.PI * 0.9);
    for (let ix = 0; ix < cols; ix++) {
      const fx = ix / ENGINEER_SEG_X;
      const x = (fx - 0.5) * ENGINEER_QUAD_W;
      const z = 0.14 * (1 - Math.pow(Math.abs(fx * 2 - 1), 1.4)) * archY;

      positions[pIdx++] = x;
      positions[pIdx++] = y;
      positions[pIdx++] = z;

      // Sky-tilted smooth 3D cylindrical normal so tiltX = -0.70 catches warm NW->SE sunlight cleanly
      const rawNx = (fx * 2 - 1) * 0.22;
      const rawNy = 0.765;
      const rawNz = 0.644;
      const invLen = 1 / Math.hypot(rawNx, rawNy, rawNz);
      normals[nIdx++] = rawNx * invLen;
      normals[nIdx++] = rawNy * invLen;
      normals[nIdx++] = rawNz * invLen;
    }
  }

  for (let iy = 0; iy < ENGINEER_SEG_Y; iy++) {
    for (let ix = 0; ix < ENGINEER_SEG_X; ix++) {
      const a = iy * cols + ix;
      const b = a + 1;
      const c = a + cols + 1;
      const d = a + cols;
      indices.push(a, b, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  const uvBuffer = new THREE.BufferAttribute(uvs, 2);
  uvBuffer.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('uv', uvBuffer);
  geo.setIndex(indices);
  updateEngineerSpriteUvs(geo, 0, 0);
  geo.computeBoundingSphere();
  return geo;
}

function getNodeAttachY(
  state: WorldState,
  buildingId: number,
  wx: number,
  wz: number
): number {
  const b = state.buildings[buildingId];
  const baseY = b
    ? terrainHeightAt(state, b.x + 0.5, b.z + 0.5)
    : terrainHeightAt(state, wx, wz);
  const attachOffset = b && b.type === 'relay_pylon' ? 3.5 : 3.2;
  return baseY + attachOffset;
}

function sampleCatenaryY(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  t: number
): number {
  const dist = Math.hypot(bx - ax, bz - az);
  const sag = Math.min(0.85, dist * 0.042);
  return ay + (by - ay) * t - 4 * sag * t * (1 - t);
}

function dampAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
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

function canAffordGhost(
  depot: Record<ItemId, number>,
  cost: Partial<Record<ItemId, number>>
): boolean {
  for (const [item, qty] of Object.entries(cost)) {
    if ((depot[item as ItemId] ?? 0) < (qty ?? 0)) {
      return false;
    }
  }
  return true;
}

function orientBeamBetween(
  mesh: THREE.Mesh,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  thickness: number,
  scratchDir: THREE.Vector3
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 0.001) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.scale.set(thickness, len, thickness);
  scratchDir.set(dx / len, dy / len, dz / len);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, scratchDir);
}

function orientLimbSegment(
  mesh: THREE.Mesh,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  sx: number,
  sz: number,
  scratchDir: THREE.Vector3
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.max(0.001, Math.hypot(dx, dy, dz));
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.scale.set(sx, len, sz);
  scratchDir.set(dx / len, dy / len, dz / len);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, scratchDir);
}

function createFeatheredPingPillarGeometry(): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(0.14, 0.34, 9.2, 16, 8, true);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = (pos.getY(i) + 4.6) / 9.2;
    const falloff = Math.pow(Math.max(0, 1 - t), 2.3);
    colors[i * 3] = falloff;
    colors[i * 3 + 1] = falloff;
    colors[i * 3 + 2] = falloff;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createSoftContactShadowTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r = Math.hypot(nx, ny);
      const alpha =
        r >= 1.0 ? 0 : Math.pow(1 - smoothstep01(0.28, 1.0, r), 1.25);
      const idx = (y * size + x) * 4;
      data[idx] = 3;
      data[idx + 1] = 2;
      data[idx + 2] = 2;
      data[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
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

interface VfxSharedAssets {
  charMats: CharacterMaterialSet;

  unitBox: THREE.BoxGeometry;
  unitCyl: THREE.CylinderGeometry;
  octGeo: THREE.OctahedronGeometry;
  ringFlat: THREE.RingGeometry;
  ringThin: THREE.RingGeometry;
  shadowDiscGeo: THREE.PlaneGeometry;
  shadowDiscTex: THREE.DataTexture;
  pingPillarGeo: THREE.CylinderGeometry;
  beadGeo: THREE.SphereGeometry;

  trolleyBodyGeo: THREE.BoxGeometry;
  trolleyStrutGeo: THREE.BoxGeometry;
  trolleyBrassCylGeo: THREE.CylinderGeometry;

  trolleyArmorMat: THREE.MeshStandardMaterial;
  trolleyBrassMat: THREE.MeshStandardMaterial;
  exoGlowMat: THREE.MeshStandardMaterial;
  exoRingMat: THREE.MeshBasicMaterial;
  carbineGlowMat: THREE.MeshStandardMaterial;
  cablePoweredMat: THREE.MeshStandardMaterial;
  cableUnpoweredMat: THREE.MeshStandardMaterial;
  beadMat: THREE.MeshBasicMaterial;
  hitFlashMat: THREE.MeshStandardMaterial;

  engineerMainMat: THREE.MeshStandardMaterial;
  engineerBackMat: THREE.MeshStandardMaterial;
  engineerShadowInvisibleMat: THREE.MeshBasicMaterial;
  engineerShadowDepthMat: THREE.MeshDepthMaterial;
}

function createVfxAssets(): VfxSharedAssets {
  const tex = getWorldTextures();
  const charMats = createCharacterMaterialSet();

  const ringFlat = new THREE.RingGeometry(0.36, 0.48, 28);
  ringFlat.rotateX(-Math.PI * 0.5);

  const ringThin = new THREE.RingGeometry(0.42, 0.5, 32);
  ringThin.rotateX(-Math.PI * 0.5);

  const shadowDiscGeo = new THREE.PlaneGeometry(1.44, 1.44);
  shadowDiscGeo.rotateX(-Math.PI * 0.5);
  const shadowDiscTex = createSoftContactShadowTexture();

  return {
    charMats,
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
    octGeo: new THREE.OctahedronGeometry(0.5, 0),
    ringFlat,
    ringThin,
    shadowDiscGeo,
    shadowDiscTex,
    pingPillarGeo: createFeatheredPingPillarGeometry(),
    beadGeo: new THREE.SphereGeometry(0.08, 10, 8),

    trolleyBodyGeo: createUvBoxGeometry(1, 1, 1, 'highvolt_carbon'),
    trolleyStrutGeo: createUvBoxGeometry(1, 1, 1, 'carbon_stealth_plate'),
    trolleyBrassCylGeo: createUvCylinderGeometry(
      0.5,
      0.5,
      1,
      10,
      'brass_instrument_trim',
      'brass_instrument_trim'
    ),

    trolleyArmorMat: new THREE.MeshStandardMaterial({
      color: 0xf8f6f2,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.025,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.88,
      metalness: 0.34,
    }),
    trolleyBrassMat: new THREE.MeshStandardMaterial({
      color: 0xffeec8,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.022,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.78,
      metalness: 0.66,
    }),
    exoGlowMat: new THREE.MeshStandardMaterial({
      color: 0xffb347,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.15,
      roughness: 0.22,
    }),
    exoRingMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    carbineGlowMat: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.05,
      roughness: 0.24,
    }),
    cablePoweredMat: new THREE.MeshStandardMaterial({
      color: 0xc87d3b,
      emissive: 0x3d1e06,
      emissiveIntensity: 0.16,
      roughness: 0.36,
      metalness: 0.82,
    }),
    cableUnpoweredMat: new THREE.MeshStandardMaterial({
      color: 0x3b3f46,
      emissive: 0x0c0e12,
      emissiveIntensity: 0.06,
      roughness: 0.78,
      metalness: 0.55,
    }),
    beadMat: new THREE.MeshBasicMaterial({
      color: 0xfde68a,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    hitFlashMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff1f2,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    }),

    engineerMainMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.factorioEngineerSheet,
      emissiveMap: tex.factorioEngineerEmissive,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      bumpMap: tex.factorioEngineerDepth,
      bumpScale: 0.042,
      alphaTest: 0.42,
      transparent: false,
      depthWrite: true,
      roughness: 0.62,
      metalness: 0.24,
    }),
    engineerBackMat: new THREE.MeshStandardMaterial({
      color: 0x262320,
      map: tex.factorioEngineerSheet,
      alphaTest: 0.44,
      transparent: false,
      depthWrite: true,
      roughness: 0.84,
      metalness: 0.28,
    }),
    engineerShadowInvisibleMat: new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: tex.factorioEngineerSheet,
      alphaTest: 0.42,
      transparent: true,
      opacity: 0,
      colorWrite: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    engineerShadowDepthMat: new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      map: tex.factorioEngineerSheet,
      alphaTest: 0.42,
      side: THREE.DoubleSide,
    }),
  };
}

interface PoweredSpan {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
}

interface PlayerVisual {
  id: string;
  colorHex: string;
  isBot: boolean;
  avatarRoot: THREE.Group;
  bodyRig: THREE.Group;
  groundShadow: THREE.Mesh;
  groundShadowMat: THREE.MeshBasicMaterial;
  footRing: THREE.Mesh;
  exoSpeedRing: THREE.Mesh;

  adaRig?: AdaAutomatonRigInstance;

  // 2.5D Animated Factorio Engineer Assembly (!isBot)
  engineerPivot?: THREE.Group;
  engineerSpriteGeo?: THREE.BufferGeometry;
  engineerShadowMesh?: THREE.Mesh;
  lastFrameCol: number;
  lastDirRow: number;
  smoothTiltX: number;
  smoothPivotZ: number;

  // Shared Squad Armory visual toggles
  harnessGroup: THREE.Group;
  bootThrusters: THREE.Mesh[];
  bootThrusterBaseMats: THREE.Material[];
  carbineTip: THREE.Mesh;
  arcUpgradeGroup: THREE.Group;

  // Zipline trolley, handlebar & tether
  ziplineGroup: THREE.Group;
  pulleyGroup: THREE.Group;
  pulleyDropStrut: THREE.Mesh;
  pulleyGripBar: THREE.Mesh;
  tetherMesh: THREE.Mesh;

  // Personal Tilt-Rotor Companion Drone
  droneRig: TiltRotorDroneRigInstance;
  droneGroup: THREE.Group;
  dronePos: THREE.Vector3;
  weldBeamOuter: THREE.Mesh;
  weldBeamInner: THREE.Mesh;
  weldSparkMesh: THREE.Mesh;

  // Remote cursor box
  cursorGroup: THREE.Group;
  cursorBox: THREE.Mesh;
  cursorPad: THREE.Mesh;

  // 60 FPS Client Smoothing & Recoil
  smoothX: number;
  smoothY: number;
  smoothZ: number;
  smoothYaw: number;
  smoothZipT: number;
  lastZipKey: string;
  initialized: boolean;
  walkPhase: number;
  lastFireCooldown: number;
  recoilTimer: number;
  disposables: THREE.Material[];
  disposableGeos: THREE.BufferGeometry[];
}

interface GridDroneVisual {
  index: number;
  rig: TiltRotorDroneRigInstance;
  group: THREE.Group;
  pos: THREE.Vector3;
  initialized: boolean;
  assignedGhostId: number | null;
  weldBeamOuter: THREE.Mesh;
  weldBeamInner: THREE.Mesh;
  weldSpark: THREE.Mesh;
}

interface PingVisual {
  id: number;
  colorHex: string;
  root: THREE.Group;
  ringMesh: THREE.Mesh;
  innerRingMesh: THREE.Mesh;
  diamondMesh: THREE.Mesh;
  pillarMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  disposables: THREE.Material[];
}

interface PooledMatPair {
  outerMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
}

interface ParticlePiece {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  alignVelocity: boolean;
}

interface ActiveSimVfx {
  kind: SimEvent['kind'];
  root: THREE.Group;
  mats: PooledMatPair;
  age: number;
  maxLife: number;
  baseThickness: number;
  outerBeamMesh?: THREE.Mesh;
  innerBeamMesh?: THREE.Mesh;
  ringMesh?: THREE.Mesh;
  secondaryRingMesh?: THREE.Mesh;
  coreFlash?: THREE.Mesh;
  muzzleFlash?: THREE.Mesh;
  particles: ParticlePiece[];
}

export class ZiplineAndCombatVfx {
  public group: THREE.Group;

  private assets: VfxSharedAssets;
  private cablesLayer: THREE.Group;
  private playersLayer: THREE.Group;
  private gridDronesLayer: THREE.Group;
  private enemiesLayer: THREE.Group;
  private pingsLayer: THREE.Group;
  private eventsLayer: THREE.Group;

  private cableSignature: string;
  private cableGeometries: THREE.BufferGeometry[];
  private poweredSpans: PoweredSpan[];
  private pulseBeadMesh: THREE.InstancedMesh;

  private playerVisuals: Map<string, PlayerVisual>;
  private gridDrones: GridDroneVisual[];
  private enemyVisuals: Map<number, CorruptionVisualInstance>;
  private pingVisuals: Map<number, PingVisual>;
  private activeVfx: ActiveSimVfx[];
  private vfxMatPool: PooledMatPair[];

  private dummyObj: THREE.Object3D;
  private scratchDir: THREE.Vector3;
  private scratchGoal: THREE.Vector3;

  public constructor() {
    this.group = new THREE.Group();
    this.group.name = 'ZiplineAndCombatVfx';

    this.assets = createVfxAssets();
    this.cablesLayer = new THREE.Group();
    this.playersLayer = new THREE.Group();
    this.gridDronesLayer = new THREE.Group();
    this.enemiesLayer = new THREE.Group();
    this.pingsLayer = new THREE.Group();
    this.eventsLayer = new THREE.Group();

    this.group.add(
      this.cablesLayer,
      this.playersLayer,
      this.gridDronesLayer,
      this.enemiesLayer,
      this.pingsLayer,
      this.eventsLayer
    );

    this.cableSignature = '';
    this.cableGeometries = [];
    this.poweredSpans = [];

    this.pulseBeadMesh = new THREE.InstancedMesh(
      this.assets.beadGeo,
      this.assets.beadMat,
      MAX_PULSE_BEADS
    );
    this.pulseBeadMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pulseBeadMesh.frustumCulled = false;
    this.pulseBeadMesh.count = 0;
    this.group.add(this.pulseBeadMesh);

    this.playerVisuals = new Map();
    this.enemyVisuals = new Map();
    this.pingVisuals = new Map();
    this.activeVfx = [];

    this.vfxMatPool = [];
    for (let i = 0; i < INITIAL_VFX_MAT_POOL; i++) {
      this.vfxMatPool.push(this.allocateMatPair());
    }

    this.dummyObj = new THREE.Object3D();
    this.scratchDir = new THREE.Vector3();
    this.scratchGoal = new THREE.Vector3();

    this.gridDrones = [];
    for (let i = 0; i < GRID_DRONE_POOL_SIZE; i++) {
      const rig = createGridLogisticsDroneRig(i, this.assets.charMats);
      const gd: GridDroneVisual = {
        index: i,
        rig,
        group: rig.group,
        pos: new THREE.Vector3(),
        initialized: false,
        assignedGhostId: null,
        weldBeamOuter: rig.weldBeamOuter,
        weldBeamInner: rig.weldBeamInner,
        weldSpark: rig.weldSpark,
      };
      this.gridDrones.push(gd);
      this.gridDronesLayer.add(
        gd.group,
        gd.weldBeamOuter,
        gd.weldBeamInner,
        gd.weldSpark
      );
    }
  }

  private allocateMatPair(): PooledMatPair {
    return {
      outerMat: new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      innerMat: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };
  }

  private acquireMatPair(hexColor: string): PooledMatPair {
    const pair = this.vfxMatPool.pop() ?? this.allocateMatPair();
    pair.outerMat.color.set(hexColor);
    pair.outerMat.opacity = 0.82;
    pair.innerMat.color.setHex(0xf8fafc).lerp(pair.outerMat.color, 0.2);
    pair.innerMat.opacity = 0.94;
    return pair;
  }

  public pushSimEvents(events: SimEvent[], state: WorldState): void {
    for (const ev of events) {
      this.spawnSimEventVfx(ev, state);
    }
  }

  public update(
    state: WorldState,
    localPlayerId: string,
    elapsedSec: number,
    dt: number,
    cameraMode: 'pioneer' | 'architect' = 'pioneer'
  ): WorldLabelItem[] {
    const safeDt = Math.min(0.1, Math.max(0.0005, dt));
    const labels: WorldLabelItem[] = [];

    this.updateCablesAndBeads(state, elapsedSec);
    this.updatePlayersAndDrones(
      state,
      localPlayerId,
      elapsedSec,
      safeDt,
      labels,
      cameraMode
    );
    this.updateGridDrones(state, elapsedSec, safeDt);
    this.updateEnemies(state, elapsedSec, safeDt);
    this.updatePings(state, elapsedSec, labels);
    this.updateActiveSimVfx(safeDt);
    this.collectLandmarkLabels(state, labels, cameraMode);

    return labels;
  }

  private updateCablesAndBeads(state: WorldState, elapsedSec: number): void {
    let sig = '';
    for (let i = 0; i < state.pylonLinks.length; i++) {
      const l = state.pylonLinks[i];
      sig += `${l.aId}:${l.bId}:${l.powered ? 1 : 0}:${l.ax.toFixed(1)},${l.az.toFixed(1)}-${l.bx.toFixed(1)},${l.bz.toFixed(1)}|`;
    }

    if (sig !== this.cableSignature) {
      this.cableSignature = sig;
      this.rebuildCables(state);
    }

    const anyZiplining = Object.values(state.players).some((p) => Boolean(p.zipline));
    if (!anyZiplining) {
      this.pulseBeadMesh.count = 0;
      this.pulseBeadMesh.instanceMatrix.needsUpdate = true;
      return;
    }

    let beadIdx = 0;
    for (let i = 0; i < this.poweredSpans.length; i++) {
      const span = this.poweredSpans[i];
      const yaw = Math.atan2(span.bx - span.ax, span.bz - span.az);
      for (let b = 0; b < 2; b++) {
        if (beadIdx >= MAX_PULSE_BEADS) break;
        const t = (elapsedSec * 0.52 + i * 0.29 + b * 0.5) % 1;
        const x = span.ax + (span.bx - span.ax) * t;
        const z = span.az + (span.bz - span.az) * t;
        const y = sampleCatenaryY(
          span.ax,
          span.ay,
          span.az,
          span.bx,
          span.by,
          span.bz,
          t
        );

        this.dummyObj.position.set(x, y, z);
        const pulseScale = 0.9 + Math.sin(elapsedSec * 9 + i + b) * 0.16;
        this.dummyObj.scale.set(
          pulseScale * 0.85,
          pulseScale * 0.85,
          pulseScale * 1.45
        );
        this.dummyObj.rotation.set(0, yaw, 0);
        this.dummyObj.updateMatrix();
        this.pulseBeadMesh.setMatrixAt(beadIdx++, this.dummyObj.matrix);
      }
    }

    this.pulseBeadMesh.count = beadIdx;
    this.pulseBeadMesh.instanceMatrix.needsUpdate = true;
  }

  private rebuildCables(state: WorldState): void {
    while (this.cablesLayer.children.length > 0) {
      this.cablesLayer.remove(this.cablesLayer.children[0]);
    }
    for (const geo of this.cableGeometries) {
      geo.dispose();
    }
    this.cableGeometries = [];
    this.poweredSpans = [];

    const samples = 14;
    for (const link of state.pylonLinks) {
      const ay = getNodeAttachY(state, link.aId, link.ax, link.az);
      const by = getNodeAttachY(state, link.bId, link.bx, link.bz);

      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= samples; s++) {
        const t = s / samples;
        const px = link.ax + (link.bx - link.ax) * t;
        const pz = link.az + (link.bz - link.az) * t;
        const py = sampleCatenaryY(link.ax, ay, link.az, link.bx, by, link.bz, t);
        pts.push(new THREE.Vector3(px, py, pz));
      }

      const curve = new THREE.CatmullRomCurve3(pts);
      const radius = link.powered ? 0.035 : 0.024;
      const tubeGeo = new THREE.TubeGeometry(curve, 20, radius, 6, false);
      this.cableGeometries.push(tubeGeo);

      const mat = link.powered
        ? this.assets.cablePoweredMat
        : this.assets.cableUnpoweredMat;
      const mesh = new THREE.Mesh(tubeGeo, mat);
      mesh.castShadow = true;
      this.cablesLayer.add(mesh);

      if (link.powered) {
        this.poweredSpans.push({
          ax: link.ax,
          ay,
          az: link.az,
          bx: link.bx,
          by,
          bz: link.bz,
        });
      }
    }
  }

  private createZiplineAndCursorSupport(
    squadHex: string,
    disposables: THREE.Material[]
  ): {
    ziplineGroup: THREE.Group;
    pulleyGroup: THREE.Group;
    pulleyDropStrut: THREE.Mesh;
    pulleyGripBar: THREE.Mesh;
    tetherMesh: THREE.Mesh;
    cursorGroup: THREE.Group;
    cursorBox: THREE.Mesh;
    cursorPad: THREE.Mesh;
  } {
    const squadColor = new THREE.Color(squadHex || '#f59e0b');
    const glowMat = new THREE.MeshStandardMaterial({
      color: squadColor,
      emissive: squadColor,
      emissiveIntensity: 0.85,
      roughness: 0.28,
    });
    const tetherMat = new THREE.MeshBasicMaterial({
      color: squadColor.clone().lerp(new THREE.Color(0xffffff), 0.22),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cursorWireMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      wireframe: true,
      transparent: true,
      opacity: 0.82,
    });
    const cursorFillMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    disposables.push(glowMat, tetherMat, cursorWireMat, cursorFillMat);

    const ziplineGroup = new THREE.Group();
    ziplineGroup.visible = false;
    const pulleyGroup = new THREE.Group();

    const trolleyBody = new THREE.Mesh(
      this.assets.trolleyBodyGeo,
      this.assets.trolleyArmorMat
    );
    trolleyBody.scale.set(0.14, 0.12, 0.3);
    pulleyGroup.add(trolleyBody);

    for (const rz of [-0.09, 0.09]) {
      const wheel = new THREE.Mesh(
        this.assets.trolleyBrassCylGeo,
        this.assets.trolleyBrassMat
      );
      wheel.rotation.z = Math.PI * 0.5;
      wheel.scale.set(0.068, 0.16, 0.068);
      wheel.position.set(0, 0.035, rz);
      pulleyGroup.add(wheel);
    }

    const pulleyDropStrut = new THREE.Mesh(
      this.assets.trolleyStrutGeo,
      this.assets.trolleyArmorMat
    );
    orientLimbSegment(
      pulleyDropStrut,
      0,
      -0.04,
      0,
      0,
      -0.26,
      0,
      0.036,
      0.042,
      this.scratchDir
    );
    pulleyGroup.add(pulleyDropStrut);

    const pulleyGripBar = new THREE.Mesh(
      this.assets.trolleyBrassCylGeo,
      this.assets.trolleyBrassMat
    );
    pulleyGripBar.rotation.z = Math.PI * 0.5;
    pulleyGripBar.scale.set(0.026, 0.28, 0.026);
    pulleyGripBar.position.set(0, -0.26, 0);
    pulleyGroup.add(pulleyGripBar);

    const trolleyGlow = new THREE.Mesh(this.assets.octGeo, glowMat);
    trolleyGlow.scale.setScalar(0.065);
    trolleyGlow.position.set(0, -0.065, 0);
    pulleyGroup.add(trolleyGlow);

    const tetherMesh = new THREE.Mesh(this.assets.unitCyl, tetherMat);
    ziplineGroup.add(pulleyGroup, tetherMesh);

    const cursorGroup = new THREE.Group();
    cursorGroup.visible = false;
    const cursorBox = new THREE.Mesh(this.assets.unitBox, cursorWireMat);
    cursorBox.position.y = 0.08;
    const cursorPad = new THREE.Mesh(this.assets.unitBox, cursorFillMat);
    cursorGroup.add(cursorBox, cursorPad);

    return {
      ziplineGroup,
      pulleyGroup,
      pulleyDropStrut,
      pulleyGripBar,
      tetherMesh,
      cursorGroup,
      cursorBox,
      cursorPad,
    };
  }

  private createPlayerVisual(p: PlayerEntity): PlayerVisual {
    const disposables: THREE.Material[] = [];
    const disposableGeos: THREE.BufferGeometry[] = [];
    const squadHex = p.color || '#f59e0b';
    const support = this.createZiplineAndCursorSupport(squadHex, disposables);
    const droneRig = createPersonalDroneRig(squadHex, this.assets.charMats);
    disposables.push(...droneRig.disposables);

    const groundShadowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: this.assets.shadowDiscTex,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    disposables.push(groundShadowMat);

    const groundShadow = new THREE.Mesh(
      this.assets.shadowDiscGeo,
      groundShadowMat
    );
    groundShadow.position.y = 0.025;
    groundShadow.renderOrder = 2;

    if (p.isBot) {
      const adaRig = createAdaAutomatonRig(p, this.assets.charMats);
      adaRig.bodyRig.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
        }
      });
      adaRig.avatarRoot.add(groundShadow);
      if (adaRig.footRing.material instanceof THREE.Material) {
        adaRig.footRing.material.opacity = 0.16;
      }
      disposables.push(...adaRig.disposables);
      return {
        id: p.id,
        colorHex: p.color,
        isBot: true,
        avatarRoot: adaRig.avatarRoot,
        bodyRig: adaRig.bodyRig,
        groundShadow,
        groundShadowMat,
        footRing: adaRig.footRing,
        exoSpeedRing: adaRig.exoSpeedRing,
        adaRig,
        lastFrameCol: -1,
        lastDirRow: -1,
        smoothTiltX: -0.7,
        smoothPivotZ: 0.38,
        harnessGroup: adaRig.harnessGroup,
        bootThrusters: adaRig.bootThrusters,
        bootThrusterBaseMats: adaRig.bootThrusters.map(
          (bt) => bt.material as THREE.Material
        ),
        carbineTip: adaRig.carbineTip,
        arcUpgradeGroup: adaRig.arcUpgradeGroup,
        ziplineGroup: support.ziplineGroup,
        pulleyGroup: support.pulleyGroup,
        pulleyDropStrut: support.pulleyDropStrut,
        pulleyGripBar: support.pulleyGripBar,
        tetherMesh: support.tetherMesh,
        droneRig,
        droneGroup: droneRig.group,
        dronePos: new THREE.Vector3(p.x + 0.8, 2.0, p.z + 0.8),
        weldBeamOuter: droneRig.weldBeamOuter,
        weldBeamInner: droneRig.weldBeamInner,
        weldSparkMesh: droneRig.weldSpark,
        cursorGroup: support.cursorGroup,
        cursorBox: support.cursorBox,
        cursorPad: support.cursorPad,
        smoothX: p.x,
        smoothY: 0,
        smoothZ: p.z,
        smoothYaw: p.facing,
        smoothZipT: 0,
        lastZipKey: '',
        initialized: false,
        walkPhase: 0,
        lastFireCooldown: p.fireCooldown,
        recoilTimer: 0,
        disposables,
        disposableGeos,
      };
    }

    // Animated 128-Frame (8-Dir x 16-Frame) 2.5D Factorio Engineer Assembly with 3D Relief & Frame-Synced Shadow
    const footRingMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(squadHex),
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    disposables.push(footRingMat);

    const avatarRoot = new THREE.Group();
    avatarRoot.add(groundShadow);

    const footRing = new THREE.Mesh(this.assets.ringFlat, footRingMat);
    footRing.position.y = 0.03;
    avatarRoot.add(footRing);

    const exoSpeedRing = new THREE.Mesh(
      this.assets.ringThin,
      this.assets.exoRingMat
    );
    exoSpeedRing.position.y = 0.045;
    exoSpeedRing.visible = false;
    avatarRoot.add(exoSpeedRing);

    const engineerSpriteGeo = createEngineerReliefGeometry();
    disposableGeos.push(engineerSpriteGeo);
    const initDirRow = computeEngineerDirRow(p.facing);
    updateEngineerSpriteUvs(engineerSpriteGeo, 0, initDirRow);

    const engineerPivot = new THREE.Group();
    engineerPivot.position.set(0, 0.01, 0.38);
    engineerPivot.rotation.x = -0.7;

    // Recessed silhouette thickness plate (-0.07m behind main quad) for close-up physical 3D depth
    const engineerBackMesh = new THREE.Mesh(
      engineerSpriteGeo,
      this.assets.engineerBackMat
    );
    engineerBackMesh.position.set(0, 0, -0.07);
    engineerBackMesh.castShadow = false;
    engineerBackMesh.receiveShadow = false;
    engineerPivot.add(engineerBackMesh);

    const engineerMainMesh = new THREE.Mesh(
      engineerSpriteGeo,
      this.assets.engineerMainMat
    );
    engineerMainMesh.castShadow = false;
    engineerMainMesh.receiveShadow = false;
    engineerPivot.add(engineerMainMesh);

    avatarRoot.add(engineerPivot);

    // Frame-synced vertical 4096x4096 SE directional shadow caster sharing the animated BufferGeometry
    const engineerShadowMesh = new THREE.Mesh(
      engineerSpriteGeo,
      this.assets.engineerShadowInvisibleMat
    );
    engineerShadowMesh.customDepthMaterial = this.assets.engineerShadowDepthMat;
    engineerShadowMesh.rotation.y = SUN_PERP_YAW;
    engineerShadowMesh.position.set(0, -0.15, 0);
    engineerShadowMesh.castShadow = true;
    engineerShadowMesh.receiveShadow = false;
    avatarRoot.add(engineerShadowMesh);

    // World-aligned rifle muzzle anchor in avatarRoot so combat/mining beams fire cleanly in all 8 directions
    const carbineTip = new THREE.Mesh(
      this.assets.unitCyl,
      this.assets.carbineGlowMat
    );
    carbineTip.visible = false;
    carbineTip.scale.setScalar(0.02);
    carbineTip.position.set(
      Math.sin(p.facing) * 0.52,
      0.86,
      Math.cos(p.facing) * 0.52
    );
    avatarRoot.add(carbineTip);

    const harnessGroup = new THREE.Group();
    const arcUpgradeGroup = new THREE.Group();

    return {
      id: p.id,
      colorHex: p.color,
      isBot: false,
      avatarRoot,
      bodyRig: engineerPivot,
      groundShadow,
      groundShadowMat,
      footRing,
      exoSpeedRing,
      engineerPivot,
      engineerSpriteGeo,
      engineerShadowMesh,
      lastFrameCol: 0,
      lastDirRow: initDirRow,
      smoothTiltX: -0.7,
      smoothPivotZ: 0.38,
      harnessGroup,
      bootThrusters: [],
      bootThrusterBaseMats: [],
      carbineTip,
      arcUpgradeGroup,
      ziplineGroup: support.ziplineGroup,
      pulleyGroup: support.pulleyGroup,
      pulleyDropStrut: support.pulleyDropStrut,
      pulleyGripBar: support.pulleyGripBar,
      tetherMesh: support.tetherMesh,
      droneRig,
      droneGroup: droneRig.group,
      dronePos: new THREE.Vector3(p.x + 0.8, 2.0, p.z + 0.8),
      weldBeamOuter: droneRig.weldBeamOuter,
      weldBeamInner: droneRig.weldBeamInner,
      weldSparkMesh: droneRig.weldSpark,
      cursorGroup: support.cursorGroup,
      cursorBox: support.cursorBox,
      cursorPad: support.cursorPad,
      smoothX: p.x,
      smoothY: 0,
      smoothZ: p.z,
      smoothYaw: p.facing,
      smoothZipT: 0,
      lastZipKey: '',
      initialized: false,
      walkPhase: 0,
      lastFireCooldown: p.fireCooldown,
      recoilTimer: 0,
      disposables,
      disposableGeos,
    };
  }

  private updatePlayersAndDrones(
    state: WorldState,
    localPlayerId: string,
    elapsedSec: number,
    dt: number,
    labels: WorldLabelItem[],
    cameraMode: 'pioneer' | 'architect' = 'pioneer'
  ): void {
    for (const [id, pVis] of this.playerVisuals.entries()) {
      const p = state.players[id];
      if (!p || p.color !== pVis.colorHex || Boolean(p.isBot) !== pVis.isBot) {
        this.playersLayer.remove(
          pVis.avatarRoot,
          pVis.ziplineGroup,
          pVis.droneGroup,
          pVis.weldBeamOuter,
          pVis.weldBeamInner,
          pVis.weldSparkMesh,
          pVis.cursorGroup
        );
        for (const mat of pVis.disposables) {
          mat.dispose();
        }
        for (const geo of pVis.disposableGeos) {
          geo.dispose();
        }
        this.playerVisuals.delete(id);
      }
    }

    const harnessUnlocked = state.unlockedGear.zipline_harness;
    const exoUnlocked = state.unlockedGear.exo_boots;
    const droneMk2Unlocked = state.unlockedGear.build_drone_mk2;
    const carbineUnlocked = state.unlockedGear.arc_carbine;

    const alphaXZ = 1 - Math.exp(-18 * dt);
    const alphaY = 1 - Math.exp(-18 * dt);
    const alphaYaw = 1 - Math.exp(-20 * dt);
    const alphaCamPose = 1 - Math.exp(-11 * dt);
    const targetTiltX = cameraMode === 'architect' ? -0.96 : -0.7;
    const targetPivotZ = cameraMode === 'architect' ? 0.56 : 0.38;

    let playerOrder = 0;
    for (const p of Object.values(state.players)) {
      playerOrder++;
      const playerIdx = playerOrder - 1;
      let vis = this.playerVisuals.get(p.id);
      if (!vis) {
        vis = this.createPlayerVisual(p);
        this.playerVisuals.set(p.id, vis);
        this.playersLayer.add(
          vis.avatarRoot,
          vis.ziplineGroup,
          vis.droneGroup,
          vis.weldBeamOuter,
          vis.weldBeamInner,
          vis.weldSparkMesh,
          vis.cursorGroup
        );
      }

      if (p.fireCooldown > vis.lastFireCooldown + 0.02) {
        vis.recoilTimer = 0.16;
      }
      vis.lastFireCooldown = p.fireCooldown;
      if (vis.recoilTimer > 0) {
        vis.recoilTimer = Math.max(0, vis.recoilTimer - dt);
      }
      const recoilKick =
        vis.recoilTimer > 0
          ? Math.sin((vis.recoilTimer / 0.16) * Math.PI)
          : 0;

      // Apply all 4 Squad Armory visual upgrades (COMP-7 deploys dorsal sky-clamp only while actively ziplining!)
      vis.harnessGroup.visible = vis.isBot
        ? Boolean(p.zipline)
        : harnessUnlocked || Boolean(p.zipline);
      vis.carbineTip.material = carbineUnlocked
        ? this.assets.carbineGlowMat
        : this.assets.trolleyBrassMat;
      vis.arcUpgradeGroup.visible = carbineUnlocked;
      vis.droneRig.mk2Group.visible = droneMk2Unlocked;

      const prevSmoothX = vis.smoothX;
      const prevSmoothZ = vis.smoothZ;
      const jumpDist2 = (p.x - vis.smoothX) ** 2 + (p.z - vis.smoothZ) ** 2;
      const shouldSnap = !vis.initialized || jumpDist2 > 64;
      if (shouldSnap) {
        vis.smoothX = p.x;
        vis.smoothZ = p.z;
        vis.smoothTiltX = targetTiltX;
        vis.smoothPivotZ = targetPivotZ;
      } else {
        vis.smoothX += (p.x - vis.smoothX) * alphaXZ;
        vis.smoothZ += (p.z - vis.smoothZ) * alphaXZ;
        vis.smoothTiltX += (targetTiltX - vis.smoothTiltX) * alphaCamPose;
        vis.smoothPivotZ += (targetPivotZ - vis.smoothPivotZ) * alphaCamPose;
      }

      let worldY: number;
      let isAirborneJump = false;
      const moveMag = Math.hypot(p.moveX, p.moveZ);
      const stepSpeed = shouldSnap
        ? 0
        : Math.hypot(vis.smoothX - prevSmoothX, vis.smoothZ - prevSmoothZ) /
          Math.max(0.001, dt);
      const moveSpeed = Math.max(moveMag, stepSpeed * 0.2);
      const targetGhost =
        p.droneTargetGhostId !== null
          ? state.ghosts[p.droneTargetGhostId]
          : undefined;
      const isConstructing = Boolean(targetGhost);

      if (p.zipline) {
        const z = p.zipline;
        const dxSpan = z.bx - z.ax;
        const dzSpan = z.bz - z.az;
        const spanLen2 = dxSpan * dxSpan + dzSpan * dzSpan;
        const zipKey = `${z.fromId}->${z.toId}`;
        const clampedTargetT = Math.max(0, Math.min(1, z.t));
        if (vis.lastZipKey !== zipKey || shouldSnap) {
          vis.smoothZipT = clampedTargetT;
          vis.lastZipKey = zipKey;
        } else {
          vis.smoothZipT += (clampedTargetT - vis.smoothZipT) * alphaXZ;
        }
        const smoothT = vis.smoothZipT;

        const rx = z.ax + dxSpan * smoothT;
        const rz = z.az + dzSpan * smoothT;
        const ay = getNodeAttachY(state, z.fromId, z.ax, z.az);
        const by = getNodeAttachY(state, z.toId, z.bx, z.bz);
        const cableY = sampleCatenaryY(z.ax, ay, z.az, z.bx, by, z.bz, smoothT);

        const tAhead = Math.min(1, smoothT + 0.03);
        const tBehind = Math.max(0, smoothT - 0.03);
        const yAhead = sampleCatenaryY(z.ax, ay, z.az, z.bx, by, z.bz, tAhead);
        const yBehind = sampleCatenaryY(z.ax, ay, z.az, z.bx, by, z.bz, tBehind);
        const rideYaw = Math.atan2(dxSpan, dzSpan);
        const spanDist = Math.sqrt(spanLen2) || 1;
        const cablePitch = Math.atan2(
          yAhead - yBehind,
          (tAhead - tBehind) * spanDist
        );

        const hangOffset = vis.isBot ? 1.54 : 1.64;
        worldY = cableY - hangOffset;
        vis.smoothX = rx;
        vis.smoothZ = rz;
        vis.smoothY = worldY;
        vis.smoothYaw = shouldSnap
          ? rideYaw
          : dampAngle(vis.smoothYaw, rideYaw, alphaYaw);
        vis.initialized = true;

        vis.ziplineGroup.visible = true;
        vis.pulleyDropStrut.visible = !vis.isBot;
        vis.pulleyGripBar.visible = !vis.isBot;
        vis.tetherMesh.visible = true;
        vis.pulleyGroup.position.set(rx, cableY, rz);
        vis.pulleyGroup.rotation.set(-cablePitch, rideYaw, 0, 'YXZ');

        vis.avatarRoot.position.set(rx, worldY, rz);
        vis.avatarRoot.rotation.y = vis.isBot ? vis.smoothYaw : 0;
        vis.groundShadow.visible = false;
        vis.footRing.visible = false;
        vis.exoSpeedRing.visible = false;

        if (vis.adaRig) {
          poseAdaAutomatonRig(
            vis.adaRig,
            moveMag,
            true,
            isConstructing,
            exoUnlocked,
            elapsedSec,
            dt,
            playerOrder,
            recoilKick
          );
          orientBeamBetween(
            vis.tetherMesh,
            rx,
            worldY + 1.32,
            rz,
            rx,
            cableY - 0.06,
            rz,
            0.026,
            this.scratchDir
          );
        } else if (vis.engineerPivot && vis.engineerSpriteGeo) {
          const zipSway = Math.sin(elapsedSec * 6.5 + playerOrder) * 0.015;
          vis.engineerPivot.rotation.x = vis.smoothTiltX;
          vis.engineerPivot.position.set(0, 0.01 + zipSway, vis.smoothPivotZ);
          if (vis.engineerShadowMesh) {
            vis.engineerShadowMesh.position.set(0, -0.02 + zipSway, 0);
          }
          vis.carbineTip.position.set(
            Math.sin(vis.smoothYaw) * 0.52,
            0.98,
            Math.cos(vis.smoothYaw) * 0.52
          );
          orientBeamBetween(
            vis.tetherMesh,
            rx,
            worldY + 1.38 + zipSway,
            rz,
            rx,
            cableY - 0.06,
            rz,
            0.028,
            this.scratchDir
          );

          const dirRow = computeEngineerDirRow(vis.smoothYaw);
          const frameCol = 15;
          if (frameCol !== vis.lastFrameCol || dirRow !== vis.lastDirRow) {
            updateEngineerSpriteUvs(vis.engineerSpriteGeo, frameCol, dirRow);
            vis.lastFrameCol = frameCol;
            vis.lastDirRow = dirRow;
          }
        }
      } else {
        vis.lastZipKey = '';
        const groundHereY = terrainHeightAt(state, vis.smoothX, vis.smoothZ);
        const targetSimY =
          p.y !== undefined ? Math.max(groundHereY, p.y) : groundHereY;
        if (shouldSnap) {
          vis.smoothY = targetSimY;
          vis.smoothYaw = p.facing;
          vis.initialized = true;
        } else {
          const yAlpha =
            Math.abs(targetSimY - vis.smoothY) > 0.03
              ? 1 - Math.exp(-28 * dt)
              : alphaY;
          vis.smoothY += (targetSimY - vis.smoothY) * yAlpha;
          vis.smoothYaw = dampAngle(vis.smoothYaw, p.facing, alphaYaw);
        }
        worldY = Math.max(groundHereY, vis.smoothY);
        const airHeight = Math.max(0, worldY - groundHereY);
        const simAirHeight = Math.max(0, (p.y ?? groundHereY) - groundHereY);
        const poseAirHeight = Math.max(airHeight, simAirHeight);
        isAirborneJump = poseAirHeight >= 0.18;

        vis.avatarRoot.position.set(vis.smoothX, worldY, vis.smoothZ);
        vis.avatarRoot.rotation.y = vis.isBot ? vis.smoothYaw : 0;
        vis.ziplineGroup.visible = false;

        // Pin soft contact groundShadow directly onto dirt at (smoothX, groundHereY + 0.028, smoothZ)
        // while avatarRoot + engineerShadowMesh rise into 3D air and cast a displaced SE sun shadow!
        const localGroundY = groundHereY - vis.avatarRoot.position.y;
        vis.groundShadow.visible = true;
        vis.groundShadow.position.y = localGroundY + 0.028;
        const airFade = Math.min(1, airHeight / 0.08);
        const airborneOpacity = Math.max(0.52, 0.68 / (1 + airHeight * 0.12));
        vis.groundShadowMat.opacity =
          0.56 * (1 - airFade) + airborneOpacity * airFade;
        const shadowShrink = Math.max(0.78, 1 / (1 + airHeight * 0.08));
        vis.groundShadow.scale.setScalar(shadowShrink);

        vis.footRing.visible = !p.zipline && poseAirHeight < 0.18;
        vis.footRing.position.y = localGroundY + 0.03;
        vis.exoSpeedRing.position.y = localGroundY + 0.045;

        if (exoUnlocked && poseAirHeight < 0.18) {
          vis.exoSpeedRing.visible = true;
          const speedPulse =
            moveSpeed > 0.15
              ? 1.05 + Math.sin(elapsedSec * 14 + playerOrder) * 0.12
              : 0.92 + Math.sin(elapsedSec * 4 + playerOrder) * 0.04;
          vis.exoSpeedRing.scale.setScalar(speedPulse);
        } else {
          vis.exoSpeedRing.visible = false;
        }

        if (vis.adaRig) {
          poseAdaAutomatonRig(
            vis.adaRig,
            moveMag,
            false,
            isConstructing,
            exoUnlocked,
            elapsedSec,
            dt,
            playerOrder,
            recoilKick
          );
          vis.adaRig.botHoverRing.position.y = localGroundY + 0.062;
          vis.adaRig.botHoverRing.visible = poseAirHeight < 0.18;
        } else if (vis.engineerPivot && vis.engineerSpriteGeo) {
          const dirRow = computeEngineerDirRow(vis.smoothYaw);
          let frameCol: number;
          let runBobY = 0;

          if (poseAirHeight > 0.16) {
            // Frame 12: rising cliff-leap / knee-tuck vault; Frame 13: descending landing brace
            frameCol = (p.vy ?? 0) >= -0.35 ? 12 : 13;
          } else if (vis.recoilTimer > 0.03) {
            // Frame 14: weapon firing / mining recoil stance
            frameCol = 14;
          } else if (moveSpeed > 0.15) {
            // Cols 4..11: ~12 FPS crisp stepped 8-frame Factorio heavy-boot run stride + 0.025m cadence
            vis.walkPhase += dt * (exoUnlocked ? 9.4 : 7.3);
            frameCol = 4 + (Math.floor(vis.walkPhase * 1.65) % 8);
            runBobY =
              Math.abs(Math.sin(((frameCol - 4) / 4) * Math.PI)) * 0.025;
          } else {
            // Cols 0..3: 3 FPS 4-frame idle breathing & weapon scan
            frameCol = Math.floor((elapsedSec + playerIdx * 0.7) * 3.0) % 4;
          }

          vis.engineerPivot.rotation.x = vis.smoothTiltX;
          vis.engineerPivot.position.set(
            0,
            0.01 + runBobY,
            vis.smoothPivotZ
          );
          if (vis.engineerShadowMesh) {
            const shadowEmbedY = -0.15 * Math.max(0, 1 - airHeight / 0.24);
            vis.engineerShadowMesh.position.set(0, shadowEmbedY + runBobY, 0);
          }
          vis.carbineTip.position.set(
            Math.sin(vis.smoothYaw) * 0.52,
            0.86,
            Math.cos(vis.smoothYaw) * 0.52
          );

          if (frameCol !== vis.lastFrameCol || dirRow !== vis.lastDirRow) {
            updateEngineerSpriteUvs(vis.engineerSpriteGeo, frameCol, dirRow);
            vis.lastFrameCol = frameCol;
            vis.lastDirRow = dirRow;
          }
        }
      }

      for (let i = 0; i < vis.bootThrusters.length; i++) {
        vis.bootThrusters[i].material =
          exoUnlocked || isAirborneJump
            ? this.assets.exoGlowMat
            : (vis.bootThrusterBaseMats[i] ?? this.assets.charMats.charSuitMat);
      }

      // Personal Tilt-Rotor Companion Drone (90-degree phase separation so squad drones never overlap)
      const orbitAngle = elapsedSec * 1.85 + playerOrder * (Math.PI * 0.5);
      const prevDroneX = vis.dronePos.x;
      const prevDroneZ = vis.dronePos.z;

      if (targetGhost) {
        vis.droneGroup.visible = true;
        const gx = targetGhost.x + targetGhost.w * 0.5;
        const gz = targetGhost.z + targetGhost.h * 0.5;
        const gy = terrainHeightAt(state, targetGhost.x + 0.5, targetGhost.z + 0.5);
        const maxH = ghostHeightForType(targetGhost.type);
        const hoverY = Math.max(gy + 2.15, gy + maxH + 0.75);

        this.scratchGoal.set(
          gx + Math.cos(orbitAngle * 1.45) * 0.88,
          hoverY + Math.sin(elapsedSec * 5.0) * 0.08,
          gz + Math.sin(orbitAngle * 1.45) * 0.88
        );
        vis.dronePos.lerp(this.scratchGoal, 1 - Math.exp(-10.5 * dt));
        vis.droneGroup.position.copy(vis.dronePos);
        const droneYaw = Math.atan2(gx - vis.dronePos.x, gz - vis.dronePos.z);
        vis.droneGroup.rotation.y = dampAngle(
          vis.droneGroup.rotation.y,
          droneYaw,
          1 - Math.exp(-14 * dt)
        );

        poseTiltRotorDrone(
          vis.droneRig,
          vis.dronePos.x - prevDroneX,
          vis.dronePos.z - prevDroneZ,
          vis.droneGroup.rotation.y,
          true,
          elapsedSec,
          dt
        );

        const prog = Math.max(0, Math.min(1, targetGhost.buildProgress));
        const sweepX =
          gx + Math.sin(elapsedSec * 11 + playerOrder) * 0.26 * targetGhost.w;
        const sweepZ =
          gz + Math.cos(elapsedSec * 9 + playerOrder) * 0.26 * targetGhost.h;
        const sweepY = gy + 0.06 + prog * (maxH - 0.06);

        const outerW = 0.042 + Math.sin(elapsedSec * 26) * 0.007;
        orientBeamBetween(
          vis.weldBeamOuter,
          vis.dronePos.x,
          vis.dronePos.y - 0.08,
          vis.dronePos.z,
          sweepX,
          sweepY,
          sweepZ,
          outerW,
          this.scratchDir
        );
        orientBeamBetween(
          vis.weldBeamInner,
          vis.dronePos.x,
          vis.dronePos.y - 0.08,
          vis.dronePos.z,
          sweepX,
          sweepY,
          sweepZ,
          outerW * 0.4,
          this.scratchDir
        );
        vis.weldSparkMesh.visible = true;
        vis.weldSparkMesh.position.set(sweepX, sweepY, sweepZ);
        vis.weldSparkMesh.rotation.set(elapsedSec * 9, elapsedSec * 13, 0);
        vis.weldSparkMesh.scale.setScalar(
          0.12 + Math.sin(elapsedSec * 30) * 0.035
        );
      } else {
        // Factorio personal construction bot docks cleanly inside backpack when no ghost is active!
        vis.dronePos.set(vis.smoothX, worldY + 1.15, vis.smoothZ);
        vis.droneGroup.visible = false;
        vis.weldBeamOuter.visible = false;
        vis.weldBeamInner.visible = false;
        vis.weldSparkMesh.visible = false;
      }

      if (
        p.id !== localPlayerId &&
        !p.isBot &&
        p.selectedTool !== null &&
        !p.zipline
      ) {
        vis.cursorGroup.visible = true;
        const toolDef = BUILDINGS[p.selectedTool];
        const cw = toolDef ? toolDef.w : 1;
        const ch = toolDef ? toolDef.h : 1;
        const cx = p.cursorX + cw * 0.5;
        const cz = p.cursorZ + ch * 0.5;
        const cy = terrainHeightAt(state, p.cursorX + 0.5, p.cursorZ + 0.5);

        vis.cursorGroup.position.set(cx, cy + 0.06, cz);
        const pulse = 1 + Math.sin(elapsedSec * 5 + playerOrder) * 0.03;
        vis.cursorBox.scale.set(cw * 0.96 * pulse, 0.16, ch * 0.96 * pulse);
        vis.cursorPad.scale.set(cw * 0.92, 0.02, ch * 0.92);
      } else {
        vis.cursorGroup.visible = false;
      }

      // Only render floating world nameplates for remote co-op players or in Tactical Map View
      // (local player & COMP-7 are already shown in the Squad Roster, keeping close-up machinery clean!)
      if (cameraMode === 'architect' || (p.id !== localPlayerId && !p.isBot)) {
        labels.push({
          id: `player-${p.id}`,
          worldX: vis.smoothX,
          worldY: worldY + (vis.isBot ? 1.92 : 2.08),
          worldZ: vis.smoothZ,
          text: p.name,
          color: p.color,
        });
      }
    }
  }

  private updateGridDrones(
    state: WorldState,
    elapsedSec: number,
    dt: number
  ): void {
    const mk2 = state.unlockedGear.build_drone_mk2;
    const maxActive = mk2 ? 6 : 3;

    let anchorCore: BuildingEntity | undefined;
    let outpostAlpha: BuildingEntity | undefined;
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') anchorCore = b;
      else if (b.type === 'outpost_alpha' && state.outpostReclaimed) {
        outpostAlpha = b;
      }
    }

    const playerClaimedGhosts = new Set<number>();
    for (const p of Object.values(state.players)) {
      if (p.droneTargetGhostId !== null) {
        playerClaimedGhosts.add(p.droneTargetGhostId);
      }
    }

    const eligibleGhosts: GhostEntity[] = [];
    for (const g of Object.values(state.ghosts)) {
      if (eligibleGhosts.length >= maxActive) break;
      if (playerClaimedGhosts.has(g.id)) continue;

      let inPower = false;
      for (let dz = 0; dz < g.h && !inPower; dz++) {
        for (let dx = 0; dx < g.w; dx++) {
          if (state.powerGrid[tileIdx(g.x + dx, g.z + dz)] === 1) {
            inPower = true;
            break;
          }
        }
      }
      if (!inPower) continue;
      if (!canAffordGhost(state.depot, BUILDINGS[g.type].cost)) continue;
      eligibleGhosts.push(g);
    }

    const eligibleById = new Map<number, GhostEntity>();
    for (const g of eligibleGhosts) {
      eligibleById.set(g.id, g);
    }

    const claimedThisFrame = new Set<number>();
    for (let i = 0; i < maxActive; i++) {
      const gd = this.gridDrones[i];
      if (gd.assignedGhostId !== null && eligibleById.has(gd.assignedGhostId)) {
        claimedThisFrame.add(gd.assignedGhostId);
      } else {
        gd.assignedGhostId = null;
      }
    }
    for (const g of eligibleGhosts) {
      if (claimedThisFrame.has(g.id)) continue;
      for (let i = 0; i < maxActive; i++) {
        const gd = this.gridDrones[i];
        if (gd.assignedGhostId === null) {
          gd.assignedGhostId = g.id;
          claimedThisFrame.add(g.id);
          break;
        }
      }
    }

    for (let i = 0; i < GRID_DRONE_POOL_SIZE; i++) {
      const gd = this.gridDrones[i];
      gd.rig.mk2Group.visible = mk2;

      if (i >= maxActive) {
        gd.group.visible = false;
        gd.weldBeamOuter.visible = false;
        gd.weldBeamInner.visible = false;
        gd.weldSpark.visible = false;
        gd.assignedGhostId = null;
        continue;
      }

      const targetGhost =
        gd.assignedGhostId !== null
          ? eligibleById.get(gd.assignedGhostId)
          : undefined;

      let idleHub: BuildingEntity | undefined;
      if (i < 3) {
        idleHub = !mk2 && outpostAlpha && i === 2 ? outpostAlpha : anchorCore;
      } else {
        idleHub = outpostAlpha;
      }

      if (!targetGhost && !idleHub) {
        gd.group.visible = false;
        gd.weldBeamOuter.visible = false;
        gd.weldBeamInner.visible = false;
        gd.weldSpark.visible = false;
        continue;
      }

      gd.group.visible = true;
      const prevX = gd.pos.x;
      const prevZ = gd.pos.z;

      if (targetGhost) {
        const gx = targetGhost.x + targetGhost.w * 0.5;
        const gz = targetGhost.z + targetGhost.h * 0.5;
        const gy = terrainHeightAt(state, targetGhost.x + 0.5, targetGhost.z + 0.5);
        const maxH = ghostHeightForType(targetGhost.type);
        const hoverY = Math.max(gy + 2.35, gy + maxH + 0.85);
        const angle = elapsedSec * 1.9 + i * 2.09;

        this.scratchGoal.set(
          gx + Math.cos(angle) * 0.95,
          hoverY + Math.sin(elapsedSec * 4.6 + i) * 0.09,
          gz + Math.sin(angle) * 0.95
        );
        if (!gd.initialized) {
          gd.pos.copy(this.scratchGoal);
          gd.initialized = true;
        } else {
          gd.pos.lerp(this.scratchGoal, 1 - Math.exp(-7.5 * dt));
        }

        gd.group.position.copy(gd.pos);
        const targetYaw = Math.atan2(gx - gd.pos.x, gz - gd.pos.z);
        gd.group.rotation.y = dampAngle(
          gd.group.rotation.y,
          targetYaw,
          1 - Math.exp(-12 * dt)
        );
        poseTiltRotorDrone(
          gd.rig,
          gd.pos.x - prevX,
          gd.pos.z - prevZ,
          gd.group.rotation.y,
          true,
          elapsedSec,
          dt
        );

        const prog = Math.max(0, Math.min(1, targetGhost.buildProgress));
        const sweepX = gx + Math.sin(elapsedSec * 10.5 + i * 1.7) * 0.27 * targetGhost.w;
        const sweepZ = gz + Math.cos(elapsedSec * 8.8 + i * 1.7) * 0.27 * targetGhost.h;
        const sweepY = gy + 0.06 + prog * (maxH - 0.06);

        const distToGhost2 = (gd.pos.x - gx) ** 2 + (gd.pos.z - gz) ** 2;
        if (distToGhost2 < 16) {
          const outerW = 0.044 + Math.sin(elapsedSec * 28 + i) * 0.007;
          orientBeamBetween(
            gd.weldBeamOuter,
            gd.pos.x,
            gd.pos.y - 0.1,
            gd.pos.z,
            sweepX,
            sweepY,
            sweepZ,
            outerW,
            this.scratchDir
          );
          orientBeamBetween(
            gd.weldBeamInner,
            gd.pos.x,
            gd.pos.y - 0.1,
            gd.pos.z,
            sweepX,
            sweepY,
            sweepZ,
            outerW * 0.4,
            this.scratchDir
          );
          gd.weldSpark.visible = true;
          gd.weldSpark.position.set(sweepX, sweepY, sweepZ);
          gd.weldSpark.rotation.set(elapsedSec * 10, elapsedSec * 14, 0);
          gd.weldSpark.scale.setScalar(0.13 + Math.sin(elapsedSec * 32 + i) * 0.035);
        } else {
          gd.weldBeamOuter.visible = false;
          gd.weldBeamInner.visible = false;
          gd.weldSpark.visible = false;
        }
      } else {
        if (idleHub) {
          gd.pos.set(
            idleHub.x + idleHub.w * 0.5,
            terrainHeightAt(state, idleHub.x + 0.5, idleHub.z + 0.5) + 2.4,
            idleHub.z + idleHub.h * 0.5
          );
          gd.initialized = true;
        }
        gd.group.visible = false;
        gd.weldBeamOuter.visible = false;
        gd.weldBeamInner.visible = false;
        gd.weldSpark.visible = false;
      }
    }
  }

  private updateEnemies(
    state: WorldState,
    elapsedSec: number,
    dt: number
  ): void {
    for (const [id, eVis] of this.enemyVisuals.entries()) {
      const e = state.enemies[id];
      if (!e || e.kind !== eVis.kind) {
        this.enemiesLayer.remove(eVis.root);
        for (const mat of eVis.disposables) {
          mat.dispose();
        }
        this.enemyVisuals.delete(id);
      }
    }

    const alphaXZ = 1 - Math.exp(-18 * dt);
    const alphaY = 1 - Math.exp(-18 * dt);
    const alphaYaw = 1 - Math.exp(-16 * dt);

    for (const e of Object.values(state.enemies)) {
      let vis = this.enemyVisuals.get(e.id);
      if (!vis) {
        vis = createCorruptionVisual(e, this.assets.charMats);
        this.enemyVisuals.set(e.id, vis);
        this.enemiesLayer.add(vis.root);
      }

      if (e.hp < vis.lastHp) {
        vis.hitFlashTimer = 0.14;
      }
      vis.lastHp = e.hp;

      if (vis.hitFlashTimer > 0) {
        vis.hitFlashTimer = Math.max(0, vis.hitFlashTimer - dt);
        if (!vis.isFlashing) {
          vis.isFlashing = true;
          for (const entry of vis.flashMeshes) {
            entry.mesh.material = this.assets.hitFlashMat;
          }
        }
      } else if (vis.isFlashing) {
        vis.isFlashing = false;
        for (const entry of vis.flashMeshes) {
          entry.mesh.material = entry.baseMat;
        }
      }

      const jumpDist2 = (e.x - vis.smoothX) ** 2 + (e.z - vis.smoothZ) ** 2;
      const prevSX = vis.smoothX;
      const prevSZ = vis.smoothZ;

      if (!vis.initialized || jumpDist2 > 64) {
        vis.smoothX = e.x;
        vis.smoothZ = e.z;
        vis.smoothY = terrainHeightAt(state, e.x, e.z);
        vis.snapX = e.x;
        vis.snapZ = e.z;
        vis.initialized = true;
      } else {
        const snapDx = e.x - vis.snapX;
        const snapDz = e.z - vis.snapZ;
        if (snapDx * snapDx + snapDz * snapDz > 0.000025) {
          vis.targetYaw = Math.atan2(snapDx, snapDz);
          vis.snapX = e.x;
          vis.snapZ = e.z;
        }
        vis.smoothX += (e.x - vis.smoothX) * alphaXZ;
        vis.smoothZ += (e.z - vis.smoothZ) * alphaXZ;
        const groundY = terrainHeightAt(state, vis.smoothX, vis.smoothZ);
        vis.smoothY += (groundY - vis.smoothY) * alphaY;
      }

      vis.root.position.set(vis.smoothX, vis.smoothY, vis.smoothZ);

      let stepDist = 0;
      let turnRate = 0;
      if (e.kind !== 'nest') {
        const prevYaw = vis.smoothYaw;
        vis.smoothYaw = dampAngle(vis.smoothYaw, vis.targetYaw, alphaYaw);
        turnRate = (vis.smoothYaw - prevYaw) / Math.max(0.001, dt);
        vis.bodyGroup.rotation.y = vis.smoothYaw;
        stepDist = Math.hypot(vis.smoothX - prevSX, vis.smoothZ - prevSZ);
      }

      updateCorruptionVisualPose(vis, e, stepDist, turnRate, elapsedSec, dt);

      if (e.hp < e.maxHp && e.hp > 0) {
        vis.hpGroup.visible = true;
        const ratio = Math.max(0.02, Math.min(1, e.hp / e.maxHp));
        const fillW = vis.hpBarWidth * ratio;
        const fillX = -vis.hpBarWidth * (1 - ratio) * 0.5;
        vis.hpFill.scale.x = fillW;
        vis.hpFill.position.x = fillX;
        vis.hpHighlight.scale.x = fillW;
        vis.hpHighlight.position.x = fillX;
      } else {
        vis.hpGroup.visible = false;
      }
    }
  }

  private updatePings(
    state: WorldState,
    elapsedSec: number,
    labels: WorldLabelItem[]
  ): void {
    const activeIds = new Set<number>();
    for (const ping of state.pings) {
      activeIds.add(ping.id);
    }

    for (const [id, pVis] of this.pingVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.pingsLayer.remove(pVis.root);
        for (const mat of pVis.disposables) {
          mat.dispose();
        }
        this.pingVisuals.delete(id);
      }
    }

    for (const ping of state.pings) {
      let vis = this.pingVisuals.get(ping.id);
      if (!vis || vis.colorHex !== ping.color) {
        if (vis) {
          this.pingsLayer.remove(vis.root);
          for (const mat of vis.disposables) mat.dispose();
        }
        vis = this.createPingVisual(ping);
        this.pingVisuals.set(ping.id, vis);
        this.pingsLayer.add(vis.root);
      }

      const groundY = terrainHeightAt(state, ping.x, ping.z);
      vis.root.position.set(ping.x, groundY, ping.z);

      const fade = Math.min(1, ping.ttl / 1.5);
      const wave = (elapsedSec * 1.35 + ping.id * 0.3) % 1;
      vis.ringMesh.scale.setScalar(0.9 + wave * 2.25);
      vis.ringMat.opacity = (1 - wave) * 0.78 * fade;
      vis.innerRingMesh.scale.setScalar(
        0.85 + Math.sin(elapsedSec * 6 + ping.id) * 0.08
      );
      vis.pillarMat.opacity = (0.34 + Math.sin(elapsedSec * 5) * 0.06) * fade;

      vis.diamondMesh.position.y = 2.15 + Math.sin(elapsedSec * 4 + ping.id) * 0.15;
      vis.diamondMesh.rotation.y = elapsedSec * 2.2;

      labels.push({
        id: `ping-${ping.id}`,
        worldX: ping.x,
        worldY: groundY + 3.05,
        worldZ: ping.z,
        text: `${ping.label} (${ping.author})`,
        color: ping.color,
        isPing: true,
      });
    }
  }

  private createPingVisual(ping: CoopPing): PingVisual {
    const root = new THREE.Group();
    const c = new THREE.Color(ping.color || '#38bdf8');

    const pillarMat = new THREE.MeshBasicMaterial({
      color: c,
      vertexColors: true,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: c,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const markerMat = new THREE.MeshBasicMaterial({
      color: c.clone().lerp(new THREE.Color(0xffffff), 0.32),
    });

    const pillar = new THREE.Mesh(this.assets.pingPillarGeo, pillarMat);
    pillar.position.y = 4.6;
    root.add(pillar);

    const ringMesh = new THREE.Mesh(this.assets.ringThin, ringMat);
    ringMesh.position.y = 0.06;
    root.add(ringMesh);

    const innerRingMesh = new THREE.Mesh(this.assets.ringFlat, markerMat);
    innerRingMesh.scale.setScalar(0.85);
    innerRingMesh.position.y = 0.05;
    root.add(innerRingMesh);

    const diamondMesh = new THREE.Mesh(this.assets.octGeo, markerMat);
    diamondMesh.scale.set(0.22, 0.36, 0.22);
    diamondMesh.position.y = 2.15;
    root.add(diamondMesh);

    return {
      id: ping.id,
      colorHex: ping.color,
      root,
      ringMesh,
      innerRingMesh,
      diamondMesh,
      pillarMat,
      ringMat,
      disposables: [pillarMat, ringMat, markerMat],
    };
  }

  private resolveTargetImpactY(
    state: WorldState,
    tx: number,
    tz: number
  ): number {
    const groundY = terrainHeightAt(state, tx, tz);
    for (const e of Object.values(state.enemies)) {
      const d2 = (e.x - tx) ** 2 + (e.z - tz) ** 2;
      if (d2 < 1.35) {
        const vis = this.enemyVisuals.get(e.id);
        if (vis) return groundY + vis.impactHeight;
        if (e.kind === 'warden') return groundY + 1.35;
        if (e.kind === 'nest') return groundY + 0.95;
        if (e.kind === 'stalker') return groundY + 0.85;
        return groundY + 0.38;
      }
    }
    return groundY + 0.56;
  }

  private spawnSimEventVfx(ev: SimEvent, state: WorldState): void {
    const root = new THREE.Group();
    const mats = this.acquireMatPair(ev.color || '#38bdf8');
    const y0 = terrainHeightAt(state, ev.x, ev.z);
    const particles: ParticlePiece[] = [];

    let maxLife = 0.35;
    let baseThickness = 0.065;
    let outerBeamMesh: THREE.Mesh | undefined;
    let innerBeamMesh: THREE.Mesh | undefined;
    let ringMesh: THREE.Mesh | undefined;
    let secondaryRingMesh: THREE.Mesh | undefined;
    let coreFlash: THREE.Mesh | undefined;
    let muzzleFlash: THREE.Mesh | undefined;

    switch (ev.kind) {
      case 'laser':
      case 'turret_bolt': {
        const tx = ev.tx ?? ev.x;
        const tz = ev.tz ?? ev.z;
        const endY = this.resolveTargetImpactY(state, tx, tz);

        let sx = ev.x;
        let sz = ev.z;
        let startY = y0 + 0.95;

        if (ev.kind === 'laser') {
          let matchedShooter: PlayerVisual | undefined;
          let bestD2 = 0.85 * 0.85;
          for (const pVis of this.playerVisuals.values()) {
            const p = state.players[pVis.id];
            if (!p) continue;
            const d2 = (p.x - ev.x) ** 2 + (p.z - ev.z) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              matchedShooter = pVis;
            }
          }

          if (matchedShooter) {
            const shooterPlayer = state.players[matchedShooter.id];
            const onZip = Boolean(shooterPlayer?.zipline);
            const aimYaw = Math.atan2(
              tx - matchedShooter.smoothX,
              tz - matchedShooter.smoothZ
            );
            matchedShooter.smoothYaw = onZip ? matchedShooter.smoothYaw : aimYaw;
            const shooterGroundY = terrainHeightAt(
              state,
              matchedShooter.smoothX,
              matchedShooter.smoothZ
            );
            const shooterY = onZip
              ? matchedShooter.smoothY
              : Math.max(
                  shooterGroundY,
                  shooterPlayer?.y ?? matchedShooter.smoothY
                );
            matchedShooter.smoothY = shooterY;
            matchedShooter.avatarRoot.position.set(
              matchedShooter.smoothX,
              shooterY,
              matchedShooter.smoothZ
            );
            matchedShooter.avatarRoot.rotation.y = matchedShooter.isBot
              ? matchedShooter.smoothYaw
              : 0;
            matchedShooter.recoilTimer = 0.16;

            if (matchedShooter.adaRig) {
              poseAdaAutomatonRig(
                matchedShooter.adaRig,
                0,
                onZip,
                false,
                state.unlockedGear.exo_boots,
                0,
                0.016,
                1,
                0.65
              );
            } else if (matchedShooter.engineerSpriteGeo) {
              matchedShooter.carbineTip.position.set(
                Math.sin(matchedShooter.smoothYaw) * 0.52,
                onZip ? 0.98 : 0.86,
                Math.cos(matchedShooter.smoothYaw) * 0.52
              );
              const dirRow = computeEngineerDirRow(matchedShooter.smoothYaw);
              const frameCol = onZip ? 15 : 14;
              if (
                frameCol !== matchedShooter.lastFrameCol ||
                dirRow !== matchedShooter.lastDirRow
              ) {
                updateEngineerSpriteUvs(
                  matchedShooter.engineerSpriteGeo,
                  frameCol,
                  dirRow
                );
                matchedShooter.lastFrameCol = frameCol;
                matchedShooter.lastDirRow = dirRow;
              }
            }

            matchedShooter.carbineTip.updateWorldMatrix(true, false);
            matchedShooter.carbineTip.getWorldPosition(this.scratchGoal);
            sx = this.scratchGoal.x;
            startY = this.scratchGoal.y;
            sz = this.scratchGoal.z;
          } else {
            startY = this.resolveTargetImpactY(state, ev.x, ev.z);
          }
          baseThickness = 0.072;
          maxLife = 0.24;
        } else {
          const dx = tx - ev.x;
          const dz = tz - ev.z;
          const dLen = Math.hypot(dx, dz) || 1;
          sx = ev.x + (dx / dLen) * 0.52;
          sz = ev.z + (dz / dLen) * 0.52;
          startY = y0 + 0.88;
          baseThickness = 0.09;
          maxLife = 0.22;
        }

        outerBeamMesh = new THREE.Mesh(this.assets.unitCyl, mats.outerMat);
        orientBeamBetween(
          outerBeamMesh,
          sx,
          startY,
          sz,
          tx,
          endY,
          tz,
          baseThickness,
          this.scratchDir
        );
        root.add(outerBeamMesh);

        innerBeamMesh = new THREE.Mesh(this.assets.unitCyl, mats.innerMat);
        orientBeamBetween(
          innerBeamMesh,
          sx,
          startY,
          sz,
          tx,
          endY,
          tz,
          baseThickness * 0.36,
          this.scratchDir
        );
        root.add(innerBeamMesh);

        muzzleFlash = new THREE.Mesh(this.assets.octGeo, mats.innerMat);
        muzzleFlash.position.set(sx, startY, sz);
        muzzleFlash.scale.setScalar(0.13);
        root.add(muzzleFlash);

        coreFlash = new THREE.Mesh(this.assets.octGeo, mats.innerMat);
        coreFlash.position.set(tx, endY, tz);
        coreFlash.scale.setScalar(0.16);
        root.add(coreFlash);

        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.4;
          const vx = Math.cos(a) * 2.8;
          const vy = 1.8 + (i % 2) * 0.9;
          const vz = Math.sin(a) * 2.8;
          const sp = new THREE.Mesh(this.assets.unitBox, mats.innerMat);
          sp.scale.set(0.032, 0.14, 0.032);
          sp.position.set(tx, endY, tz);
          this.scratchDir.set(vx, vy, vz).normalize();
          sp.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          root.add(sp);
          particles.push({
            mesh: sp,
            vx,
            vy,
            vz,
            alignVelocity: true,
          });
        }
        break;
      }

      case 'weld': {
        maxLife = 0.4;
        root.position.set(ev.x, y0 + 0.06, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);

        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const vx = Math.cos(a) * 2.2;
          const vy = 2.5 + (i % 2) * 0.7;
          const vz = Math.sin(a) * 2.2;
          const pMesh = new THREE.Mesh(this.assets.unitBox, mats.innerMat);
          pMesh.scale.set(0.036, 0.14, 0.036);
          pMesh.position.set(0, 0.16, 0);
          this.scratchDir.set(vx, vy, vz).normalize();
          pMesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          root.add(pMesh);
          particles.push({
            mesh: pMesh,
            vx,
            vy,
            vz,
            alignVelocity: true,
          });
        }
        break;
      }

      case 'harvest': {
        maxLife = 0.48;
        root.position.set(ev.x, y0 + 0.08, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);

        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + 0.3;
          const shard = new THREE.Mesh(
            this.assets.octGeo,
            i % 2 === 0 ? mats.outerMat : mats.innerMat
          );
          shard.scale.setScalar(0.105);
          shard.position.set(0, 0.22, 0);
          root.add(shard);
          particles.push({
            mesh: shard,
            vx: Math.cos(a) * 2.3,
            vy: 3.1 + (i % 3) * 0.55,
            vz: Math.sin(a) * 2.3,
            alignVelocity: false,
          });
        }
        break;
      }

      case 'explosion': {
        maxLife = 0.5;
        root.position.set(ev.x, y0 + 0.08, ev.z);

        coreFlash = new THREE.Mesh(this.assets.octGeo, mats.innerMat);
        coreFlash.position.y = 0.38;
        coreFlash.scale.setScalar(0.28);
        root.add(coreFlash);

        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);

        secondaryRingMesh = new THREE.Mesh(this.assets.ringThin, mats.innerMat);
        secondaryRingMesh.position.y = 0.28;
        secondaryRingMesh.rotation.set(0.32, 0, -0.24);
        root.add(secondaryRingMesh);

        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + 0.18;
          const vx = Math.cos(a) * (3.4 + (i % 3) * 0.8);
          const vy = 3.2 + (i % 3) * 0.85;
          const vz = Math.sin(a) * (3.4 + (i % 3) * 0.8);
          const spark = new THREE.Mesh(
            this.assets.unitBox,
            i % 2 === 0 ? mats.innerMat : mats.outerMat
          );
          spark.scale.set(0.042, 0.22, 0.042);
          spark.position.set(0, 0.34, 0);
          this.scratchDir.set(vx, vy, vz).normalize();
          spark.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          root.add(spark);
          particles.push({
            mesh: spark,
            vx,
            vy,
            vz,
            alignVelocity: true,
          });
        }
        break;
      }

      default: {
        this.vfxMatPool.push(mats);
        return;
      }
    }

    this.eventsLayer.add(root);
    this.activeVfx.push({
      kind: ev.kind,
      root,
      mats,
      age: 0,
      maxLife,
      baseThickness,
      outerBeamMesh,
      innerBeamMesh,
      ringMesh,
      secondaryRingMesh,
      coreFlash,
      muzzleFlash,
      particles,
    });
  }

  private updateActiveSimVfx(dt: number): void {
    for (let i = this.activeVfx.length - 1; i >= 0; i--) {
      const fx = this.activeVfx[i];
      fx.age += dt;
      if (fx.age >= fx.maxLife) {
        this.eventsLayer.remove(fx.root);
        this.vfxMatPool.push(fx.mats);
        this.activeVfx.splice(i, 1);
        continue;
      }

      const t = fx.age / fx.maxLife;
      const fade = Math.max(0, 1 - t * t);
      fx.mats.outerMat.opacity =
        (fx.kind === 'explosion' ? 0.74 : 0.82) * fade;
      fx.mats.innerMat.opacity = 0.92 * Math.max(0, 1 - t);

      if (fx.outerBeamMesh) {
        const w = fx.baseThickness * Math.max(0.06, 1 - t * 0.88);
        fx.outerBeamMesh.scale.x = w;
        fx.outerBeamMesh.scale.z = w;
      }
      if (fx.innerBeamMesh) {
        const w = fx.baseThickness * 0.36 * Math.max(0.05, 1 - t);
        fx.innerBeamMesh.scale.x = w;
        fx.innerBeamMesh.scale.z = w;
      }
      if (fx.muzzleFlash) {
        const ms = Math.max(0.001, 0.14 * (1 - Math.min(1, t * 2.2)));
        fx.muzzleFlash.scale.setScalar(ms);
        fx.muzzleFlash.rotation.z += 12 * dt;
      }
      if (fx.ringMesh) {
        const maxScale =
          fx.kind === 'explosion'
            ? 4.6
            : fx.kind === 'weld'
              ? 2.8
              : fx.kind === 'harvest'
                ? 3.1
                : 7.5;
        fx.ringMesh.scale.setScalar(0.55 + (1 - (1 - t) * (1 - t)) * maxScale);
      }
      if (fx.secondaryRingMesh) {
        fx.secondaryRingMesh.scale.setScalar(0.4 + t * 3.1);
      }
      if (fx.coreFlash) {
        if (fx.kind === 'explosion') {
          if (fx.age < 0.18) {
            const ct = fx.age / 0.18;
            const s = 0.24 + Math.sin(ct * Math.PI) * 0.38;
            fx.coreFlash.visible = true;
            fx.coreFlash.scale.setScalar(s);
            fx.coreFlash.rotation.y += 9 * dt;
          } else {
            fx.coreFlash.visible = false;
          }
        } else {
          fx.coreFlash.scale.setScalar(Math.max(0.01, 0.18 * (1 - t * 0.85)));
          fx.coreFlash.rotation.y += 10 * dt;
        }
      }

      for (const p of fx.particles) {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vy -= 9.8 * dt;
        if (p.alignVelocity) {
          this.scratchDir.set(p.vx, p.vy, p.vz);
          if (this.scratchDir.lengthSq() > 0.001) {
            this.scratchDir.normalize();
            p.mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          }
        } else {
          p.mesh.rotation.x += 6.5 * dt;
          p.mesh.rotation.y += 5.5 * dt;
        }
      }
    }
  }

  private collectLandmarkLabels(
    state: WorldState,
    labels: WorldLabelItem[],
    cameraMode: 'pioneer' | 'architect' = 'pioneer'
  ): void {
    const isArchitect = cameraMode === 'architect';
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') {
        if (!isArchitect) continue;
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-core-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 0.6,
          worldZ: b.z - 0.55,
          text: 'Command Hub',
          color: '#f59e0b',
        });
      } else if (b.type === 'outpost_alpha') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-outpost-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: isArchitect ? y + 0.6 : y + 3.95,
          worldZ: isArchitect ? b.z - 0.55 : b.z + b.h * 0.5,
          text: state.outpostReclaimed
            ? 'Supply Outpost [Online]'
            : 'Supply Outpost [Offline]',
          color: state.outpostReclaimed ? '#34d399' : '#f59e0b',
        });
      } else if (b.type === 'orbital_spire') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-spire-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: isArchitect ? y + 0.6 : y + 5.75,
          worldZ: isArchitect ? b.z - 0.55 : b.z + b.h * 0.5,
          text: state.spireCompleted
            ? 'Rocket Silo [Launched]'
            : 'Rocket Stabilizer Silo',
          color: state.spireCompleted ? '#34d399' : '#fde047',
        });
      }
    }
  }
}
