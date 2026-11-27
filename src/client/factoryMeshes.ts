import * as THREE from 'three';
import {
  DIR_DX,
  DIR_DZ,
  oppositeDir,
  rotateDir,
  TURRET_RANGE,
} from '../shared/constants.ts';
import { BUILDINGS, ITEMS } from '../shared/registry.ts';
import type {
  BeltLaneItem,
  BuildingEntity,
  BuildingType,
  Dir,
  GhostEntity,
  ItemId,
  MachineStatus,
  WorldState,
} from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';

const MAX_BELT_ITEMS = 4096;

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
      return 3.7;
    case 'outpost_alpha':
      return 3.55;
    case 'orbital_spire':
      return 5.45;
    case 'relay_pylon':
      return 4.05;
    case 'mining_rig':
      return 2.25;
    case 'refiner':
      return 2.35;
    case 'assembler':
      return 2.15;
    case 'planter':
      return 1.95;
    case 'thermal_bank':
      return 2.05;
    case 'pulse_turret':
      return 1.55;
    case 'stash_port':
      return 1.15;
    default:
      return 0.9;
  }
}

function ghostHeightForType(type: BuildingType): number {
  switch (type) {
    case 'relay_pylon':
      return 3.6;
    case 'mining_rig':
    case 'refiner':
    case 'assembler':
    case 'thermal_bank':
      return 1.75;
    case 'planter':
      return 1.55;
    case 'pulse_turret':
      return 1.2;
    case 'stash_port':
      return 0.75;
    case 'belt_bridge':
      return 0.65;
    case 'splitter':
    case 'merger':
      return 0.48;
    case 'belt':
      return 0.24;
    default:
      return 2.2;
  }
}

interface SharedAssets {
  // Geometries
  unitBox: THREE.BoxGeometry;
  octBase: THREE.CylinderGeometry;
  cylUnit: THREE.CylinderGeometry;
  coneDrill: THREE.ConeGeometry;
  haloTorus: THREE.TorusGeometry;
  haloInnerTorus: THREE.TorusGeometry;
  pylonRing: THREE.TorusGeometry;
  stashVortex: THREE.TorusGeometry;
  planterDome: THREE.IcosahedronGeometry;
  pipGeo: THREE.OctahedronGeometry;
  floraPod: THREE.SphereGeometry;
  chevronGeo: THREE.ConeGeometry;
  dishGeo: THREE.CylinderGeometry;
  skyBeamInner: THREE.CylinderGeometry;
  skyBeamOuter: THREE.CylinderGeometry;
  itemCargoGeo: THREE.BoxGeometry;
  itemTrayGeo: THREE.BoxGeometry;

  // Materials
  slateDark: THREE.MeshStandardMaterial;
  slateMid: THREE.MeshStandardMaterial;
  slateLight: THREE.MeshStandardMaterial;
  steelTrim: THREE.MeshStandardMaterial;
  amberFrame: THREE.MeshStandardMaterial;
  rollerBed: THREE.MeshStandardMaterial;
  cyanGlow: THREE.MeshStandardMaterial;
  amberGlow: THREE.MeshStandardMaterial;
  emeraldGlow: THREE.MeshStandardMaterial;
  purpleGlow: THREE.MeshStandardMaterial;
  chevronCyan: THREE.MeshBasicMaterial;
  chevronAmber: THREE.MeshBasicMaterial;
  glassDome: THREE.MeshPhysicalMaterial;
  floraLeaf: THREE.MeshStandardMaterial;
  floraPodMat: THREE.MeshStandardMaterial;
  selectMat: THREE.MeshBasicMaterial;
  itemCargoMat: THREE.MeshStandardMaterial;
  itemTrayMat: THREE.MeshStandardMaterial;
}

function createSharedAssets(): SharedAssets {
  const chevronShape = new THREE.ConeGeometry(0.14, 0.22, 3);
  chevronShape.rotateX(-Math.PI * 0.5);

  return {
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    octBase: new THREE.CylinderGeometry(1, 1.06, 1, 8),
    cylUnit: new THREE.CylinderGeometry(1, 1, 1, 16),
    coneDrill: new THREE.ConeGeometry(0.42, 0.95, 8),
    haloTorus: new THREE.TorusGeometry(1.18, 0.055, 8, 32),
    haloInnerTorus: new THREE.TorusGeometry(0.86, 0.04, 8, 28),
    pylonRing: new THREE.TorusGeometry(0.28, 0.045, 8, 20),
    stashVortex: new THREE.TorusGeometry(0.32, 0.038, 8, 24),
    planterDome: new THREE.IcosahedronGeometry(0.84, 1),
    pipGeo: new THREE.OctahedronGeometry(0.11, 0),
    floraPod: new THREE.SphereGeometry(0.16, 10, 8),
    chevronGeo: chevronShape,
    dishGeo: new THREE.CylinderGeometry(0.46, 0.12, 0.18, 12, 1, true),
    skyBeamInner: new THREE.CylinderGeometry(0.34, 0.52, 28, 16, 1, true),
    skyBeamOuter: new THREE.CylinderGeometry(0.95, 1.25, 28, 16, 1, true),
    itemCargoGeo: new THREE.BoxGeometry(0.28, 0.19, 0.28),
    itemTrayGeo: new THREE.BoxGeometry(0.34, 0.05, 0.34),

    slateDark: new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.62,
      metalness: 0.48,
    }),
    slateMid: new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.52,
      metalness: 0.55,
    }),
    slateLight: new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.45,
      metalness: 0.6,
    }),
    steelTrim: new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.35,
      metalness: 0.75,
    }),
    amberFrame: new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.38,
      metalness: 0.42,
    }),
    rollerBed: new THREE.MeshStandardMaterial({
      color: 0x0b1220,
      roughness: 0.72,
      metalness: 0.35,
    }),
    cyanGlow: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.2,
    }),
    amberGlow: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.25,
      roughness: 0.28,
      metalness: 0.2,
    }),
    emeraldGlow: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 1.3,
      roughness: 0.28,
      metalness: 0.2,
    }),
    purpleGlow: new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0x9333ea,
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.25,
    }),
    chevronCyan: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
    }),
    chevronAmber: new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
    }),
    glassDome: new THREE.MeshPhysicalMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.28,
      roughness: 0.12,
      metalness: 0.1,
      transmission: 0.45,
      depthWrite: false,
    }),
    floraLeaf: new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x064e3b,
      emissiveIntensity: 0.45,
      roughness: 0.55,
      metalness: 0.08,
    }),
    floraPodMat: new THREE.MeshStandardMaterial({
      color: 0xa3e635,
      emissive: 0x34d399,
      emissiveIntensity: 0.95,
      roughness: 0.3,
      metalness: 0.1,
    }),
    selectMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
    }),
    itemCargoMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.32,
      metalness: 0.22,
    }),
    itemTrayMat: new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.65,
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
  // Animated sub-parts by building type
  haloOuter?: THREE.Mesh;
  haloInner?: THREE.Mesh;
  spoutMats?: [
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
    THREE.MeshStandardMaterial,
  ];
  radarPivot?: THREE.Group;
  dynamicCoreMat?: THREE.MeshStandardMaterial;
  beaconMat?: THREE.MeshStandardMaterial;
  skyBeamGroup?: THREE.Group;
  skyBeamInnerMat?: THREE.MeshBasicMaterial;
  skyBeamOuterMat?: THREE.MeshBasicMaterial;
  spireRingGroup?: THREE.Group;
  drillGroup?: THREE.Group;
  crucibleMat?: THREE.MeshStandardMaterial;
  floraGroup?: THREE.Group;
  armBase?: THREE.Group;
  armFore?: THREE.Group;
  armTipMat?: THREE.MeshStandardMaterial;
  pylonTopMat?: THREE.MeshStandardMaterial;
  turbineRotor?: THREE.Group;
  turretHead?: THREE.Group;
  turretYaw: number;
  stashVortexMesh?: THREE.Mesh;
  stashCoreMat?: THREE.MeshStandardMaterial;
  spinPhase: number;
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

export class FactoryMeshes {
  public group: THREE.Group;

  private assets: SharedAssets;
  private buildingsLayer: THREE.Group;
  private ghostsLayer: THREE.Group;
  private selectionGroup: THREE.Group;
  private selectionCorners: THREE.Mesh[];
  private selectionBars: THREE.Mesh[];

  private buildingVisuals: Map<number, BuildingVisual>;
  private ghostVisuals: Map<number, GhostVisual>;

  private beltCargoMesh: THREE.InstancedMesh;
  private beltTrayMesh: THREE.InstancedMesh;
  private itemColorCache: Map<ItemId, THREE.Color>;
  private dummyObj: THREE.Object3D;

  public constructor() {
    this.group = new THREE.Group();
    this.group.name = 'FactoryMeshes';

    this.assets = createSharedAssets();
    this.buildingsLayer = new THREE.Group();
    this.ghostsLayer = new THREE.Group();
    this.group.add(this.buildingsLayer);
    this.group.add(this.ghostsLayer);

    this.buildingVisuals = new Map();
    this.ghostVisuals = new Map();

    // Selected building highlight frame
    this.selectionGroup = new THREE.Group();
    this.selectionGroup.visible = false;
    this.selectionCorners = [];
    this.selectionBars = [];
    for (let i = 0; i < 4; i++) {
      const corner = new THREE.Mesh(this.assets.unitBox, this.assets.selectMat);
      this.selectionGroup.add(corner);
      this.selectionCorners.push(corner);

      const bar = new THREE.Mesh(this.assets.unitBox, this.assets.chevronAmber);
      this.selectionGroup.add(bar);
      this.selectionBars.push(bar);
    }
    this.group.add(this.selectionGroup);

    // Instanced Belt Items (Cargo crystal/crate + metallic carrier tray)
    this.beltCargoMesh = new THREE.InstancedMesh(
      this.assets.itemCargoGeo,
      this.assets.itemCargoMat,
      MAX_BELT_ITEMS
    );
    this.beltCargoMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beltCargoMesh.castShadow = true;
    this.beltCargoMesh.receiveShadow = true;
    this.beltCargoMesh.frustumCulled = false;
    this.beltCargoMesh.setColorAt(0, new THREE.Color(0xffffff));
    this.beltCargoMesh.count = 0;

    this.beltTrayMesh = new THREE.InstancedMesh(
      this.assets.itemTrayGeo,
      this.assets.itemTrayMat,
      MAX_BELT_ITEMS
    );
    this.beltTrayMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beltTrayMesh.frustumCulled = false;
    this.beltTrayMesh.count = 0;

    this.group.add(this.beltTrayMesh);
    this.group.add(this.beltCargoMesh);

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
    this.syncBuildings(state, elapsedSec, dt);
    this.syncGhosts(state, elapsedSec);
    this.updateSelectionRing(state, selectedBuildingId, elapsedSec);
    this.updateBeltItems(state, elapsedSec);
  }

  private syncBuildings(state: WorldState, elapsedSec: number, dt: number): void {
    // 1. Dispose removed buildings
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

    // 2. Create or update active buildings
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
      // belt_bridge routes NS along Z and EW along X in world coordinates regardless of b.dir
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

    // Status Pip update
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
        vis.pipMesh.position.y = baseH + Math.sin(elapsedSec * 3.2 + phase) * 0.05;
        vis.pipMesh.rotation.y = elapsedSec * 1.8 + phase;

        if (status === 'no_power') {
          const pulse = 0.55 + 0.45 * Math.sin(elapsedSec * 8.5 + phase);
          vis.pipMat.color.setHex(0xef4444);
          vis.pipMesh.scale.setScalar(0.95 + pulse * 0.35);
        } else if (status === 'starved') {
          vis.pipMat.color.setHex(0xf59e0b);
          vis.pipMesh.scale.setScalar(1.0);
        } else if (status === 'output_full') {
          vis.pipMat.color.setHex(0xf8fafc);
          vis.pipMesh.scale.setScalar(1.05);
        } else if (status === 'working') {
          vis.pipMat.color.setHex(0x34d399);
          vis.pipMesh.scale.setScalar(0.92 + Math.sin(elapsedSec * 4 + phase) * 0.1);
        } else {
          vis.pipMat.color.setHex(0x38bdf8);
          vis.pipMesh.scale.setScalar(0.82);
        }
      }
    }

    // Per-type animations
    switch (b.type) {
      case 'anchor_core': {
        if (vis.haloOuter) {
          vis.haloOuter.rotation.z = elapsedSec * 0.55;
          vis.haloOuter.position.y = 2.38 + Math.sin(elapsedSec * 1.8) * 0.05;
        }
        if (vis.haloInner) {
          vis.haloInner.rotation.z = -elapsedSec * 0.95;
          vis.haloInner.rotation.y = Math.sin(elapsedSec * 1.1) * 0.22;
        }
        if (vis.spoutMats && b.coreOutFilters) {
          for (let d = 0; d < 4; d++) {
            const filter = b.coreOutFilters[d];
            const mat = vis.spoutMats[d];
            if (filter) {
              const c = this.itemColorCache.get(filter)!;
              mat.color.copy(c);
              mat.emissive.copy(c);
              mat.emissiveIntensity = 1.4;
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
            vis.dynamicCoreMat.emissiveIntensity = 1.45 + Math.sin(elapsedSec * 3.0) * 0.2;
          } else {
            vis.dynamicCoreMat.color.setHex(0x475569);
            vis.dynamicCoreMat.emissive.setHex(0xb45309);
            vis.dynamicCoreMat.emissiveIntensity = b.powered ? 0.55 : 0.18;
          }
        }
        if (vis.beaconMat) {
          if (reclaimed) {
            vis.beaconMat.color.setHex(0x34d399);
            vis.beaconMat.emissive.setHex(0x10b981);
            vis.beaconMat.emissiveIntensity = 1.3;
          } else {
            const blink = Math.max(0.15, Math.sin(elapsedSec * 4.5));
            vis.beaconMat.color.setHex(0xf59e0b);
            vis.beaconMat.emissive.setHex(0xf59e0b);
            vis.beaconMat.emissiveIntensity = 0.3 + blink * 1.5;
          }
        }
        if (vis.radarPivot) {
          if (reclaimed) {
            vis.radarPivot.rotation.y = elapsedSec * 1.45;
          } else {
            vis.radarPivot.rotation.y = -0.5 + Math.sin(elapsedSec * 0.6) * 0.12;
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
              mat.emissiveIntensity = 1.35;
            } else if (reclaimed) {
              mat.color.setHex(0x38bdf8);
              mat.emissive.setHex(0x0284c7);
              mat.emissiveIntensity = 0.5;
            } else {
              mat.color.setHex(0x334155);
              mat.emissive.setHex(0x0f172a);
              mat.emissiveIntensity = 0.1;
            }
          }
        }
        break;
      }

      case 'orbital_spire': {
        const beamActive =
          (state.wave.kind === 'spire' && state.wave.active) || state.spireCompleted;
        if (vis.skyBeamGroup && vis.skyBeamInnerMat && vis.skyBeamOuterMat) {
          vis.skyBeamGroup.visible = beamActive;
          if (beamActive) {
            const pulse = 0.85 + Math.sin(elapsedSec * 6.5) * 0.15;
            vis.skyBeamInnerMat.opacity = 0.82 * pulse;
            vis.skyBeamOuterMat.opacity = 0.26 * pulse;
            vis.skyBeamGroup.rotation.y = elapsedSec * 0.8;
          }
        }
        if (vis.spireRingGroup) {
          const speed = beamActive ? 2.2 : b.powered ? 0.85 : 0.18;
          vis.spireRingGroup.rotation.y += dt * speed;
          vis.spireRingGroup.position.y =
            2.9 + Math.sin(elapsedSec * 2.2) * (beamActive ? 0.18 : 0.06);
        }
        if (vis.dynamicCoreMat) {
          const chargeRatio = Math.min(1, state.spireCoresDelivered / 20);
          if (beamActive) {
            vis.dynamicCoreMat.color.setHex(0x7dd3fc);
            vis.dynamicCoreMat.emissive.setHex(0x38bdf8);
            vis.dynamicCoreMat.emissiveIntensity = 2.1;
          } else if (b.powered) {
            vis.dynamicCoreMat.color.setHex(0xfde047);
            vis.dynamicCoreMat.emissive.setHex(0x38bdf8);
            vis.dynamicCoreMat.emissiveIntensity = 0.55 + chargeRatio * 1.1;
          } else {
            vis.dynamicCoreMat.color.setHex(0x334155);
            vis.dynamicCoreMat.emissive.setHex(0x0ea5e9);
            vis.dynamicCoreMat.emissiveIntensity = 0.2;
          }
        }
        break;
      }

      case 'mining_rig': {
        if (vis.drillGroup) {
          if (b.status === 'working') {
            vis.spinPhase += dt * 11.5;
            vis.drillGroup.rotation.y = vis.spinPhase;
            vis.drillGroup.position.y =
              0.62 + Math.abs(Math.sin(elapsedSec * 14 + phase)) * 0.09;
          } else {
            vis.drillGroup.position.y = 0.72;
          }
        }
        break;
      }

      case 'refiner': {
        if (vis.crucibleMat) {
          if (b.status === 'working') {
            const glow = 1.35 + Math.sin(elapsedSec * 6.2 + phase) * 0.45;
            vis.crucibleMat.color.setHex(0xfbbf24);
            vis.crucibleMat.emissive.setHex(0xf97316);
            vis.crucibleMat.emissiveIntensity = glow;
          } else {
            vis.crucibleMat.color.setHex(0x78350f);
            vis.crucibleMat.emissive.setHex(0x9a3412);
            vis.crucibleMat.emissiveIntensity = b.powered ? 0.35 : 0.08;
          }
        }
        break;
      }

      case 'planter': {
        if (vis.floraGroup) {
          const growScale =
            b.status === 'working' ? 0.72 + b.progress * 0.36 : b.powered ? 0.78 : 0.6;
          vis.floraGroup.scale.setScalar(growScale);
          vis.floraGroup.rotation.y = Math.sin(elapsedSec * 1.4 + phase) * 0.12;
        }
        break;
      }

      case 'assembler': {
        if (vis.armBase && vis.armFore && vis.armTipMat) {
          if (b.status === 'working') {
            vis.spinPhase += dt * 4.4;
            vis.armBase.rotation.y = Math.sin(vis.spinPhase) * 0.65;
            vis.armFore.rotation.x = -0.35 + Math.sin(vis.spinPhase * 2.0) * 0.32;
            vis.armTipMat.emissiveIntensity =
              1.6 + Math.sin(elapsedSec * 16 + phase) * 0.6;
          } else {
            vis.armBase.rotation.y = 0.2;
            vis.armFore.rotation.x = -0.18;
            vis.armTipMat.emissiveIntensity = b.powered ? 0.4 : 0.08;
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
              1.45 + Math.sin(elapsedSec * 3.5 + phase) * 0.2;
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
              2.0 + Math.sin(elapsedSec * 8 + phase) * 0.35;
          } else if (b.status === 'working' && b.fuelKind === 'vita_pod') {
            vis.dynamicCoreMat.color.setHex(0x6ee7b7);
            vis.dynamicCoreMat.emissive.setHex(0x10b981);
            vis.dynamicCoreMat.emissiveIntensity =
              1.45 + Math.sin(elapsedSec * 5 + phase) * 0.25;
          } else {
            vis.dynamicCoreMat.color.setHex(0x334155);
            vis.dynamicCoreMat.emissive.setHex(0x0f172a);
            vis.dynamicCoreMat.emissiveIntensity = 0.15;
          }
        }
        if (vis.turbineRotor && b.status === 'working') {
          const speed = b.fuelKind === 'power_cell' ? 11.0 : 5.5;
          vis.turbineRotor.rotation.y += dt * speed;
        }
        break;
      }

      case 'pulse_turret': {
        if (vis.turretHead) {
          let desiredLocalYaw = Math.sin(elapsedSec * 1.35 + phase) * 0.65;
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
              // Turret barrels face local -Z, so world angle toward (dx, dz) has rotY = atan2(-dx, -dz)
              const worldYaw = Math.atan2(-(targetEnemy.x - cx), -(targetEnemy.z - cz));
              desiredLocalYaw = worldYaw - vis.root.rotation.y;
            }
          } else {
            desiredLocalYaw = 0;
          }
          const blend = 1 - Math.exp(-9 * dt);
          vis.turretYaw += normalizeAngleDiff(desiredLocalYaw, vis.turretYaw) * blend;
          vis.turretHead.rotation.y = vis.turretYaw;
        }
        break;
      }

      case 'stash_port': {
        if (vis.stashVortexMesh) {
          const dirSign = b.filterItem ? 1 : -1;
          vis.stashVortexMesh.rotation.z += dt * 2.6 * dirSign;
        }
        if (vis.stashCoreMat) {
          if (!b.powered) {
            vis.stashCoreMat.color.setHex(0x475569);
            vis.stashCoreMat.emissive.setHex(0x1e293b);
            vis.stashCoreMat.emissiveIntensity = 0.2;
          } else if (b.filterItem) {
            const c = this.itemColorCache.get(b.filterItem)!;
            vis.stashCoreMat.color.copy(c);
            vis.stashCoreMat.emissive.copy(c);
            vis.stashCoreMat.emissiveIntensity = 1.5;
          } else {
            vis.stashCoreMat.color.setHex(0xc084fc);
            vis.stashCoreMat.emissive.setHex(0x38bdf8);
            vis.stashCoreMat.emissiveIntensity = 1.25;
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

  private buildAnchorCore(vis: BuildingVisual): void {
    const g = vis.root;
    // Tiered octagonal foundation (4x4)
    const base1 = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    base1.scale.set(1.92, 0.28, 1.92);
    base1.position.y = 0.14;
    base1.castShadow = true;
    base1.receiveShadow = true;
    g.add(base1);

    const base2 = new THREE.Mesh(this.assets.octBase, this.assets.slateMid);
    base2.scale.set(1.48, 0.42, 1.48);
    base2.position.y = 0.48;
    base2.castShadow = true;
    base2.receiveShadow = true;
    g.add(base2);

    // 4 Safety-Amber corner bumpers
    for (const sx of [-1.45, 1.45]) {
      for (const sz of [-1.45, 1.45]) {
        this.addBox(g, 0.42, 0.46, 0.42, sx, 0.26, sz, this.assets.amberFrame);
      }
    }

    // 4 Directional cargo bays & spout filter lights (0=N, 1=E, 2=S, 3=W)
    const spoutMats: THREE.MeshStandardMaterial[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const dx = DIR_DX[d];
      const dz = DIR_DZ[d];
      const bay = new THREE.Group();
      bay.position.set(dx * 1.62, 0, dz * 1.62);
      bay.rotation.y = dirToRotY(d);
      this.addBox(bay, 1.15, 0.56, 0.58, 0, 0.3, 0, this.assets.slateLight);
      this.addBox(bay, 0.85, 0.24, 0.64, 0, 0.16, -0.06, this.assets.rollerBed);

      const sMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.6,
        roughness: 0.25,
      });
      vis.disposables.push(sMat);
      spoutMats.push(sMat);
      this.addBox(bay, 0.78, 0.1, 0.14, 0, 0.54, -0.24, sMat, false);
      g.add(bay);
    }
    vis.spoutMats = spoutMats as BuildingVisual['spoutMats'];

    // Central PAC Pylon + glowing vertical conduits
    const pylon = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    pylon.scale.set(0.68, 2.55, 0.68);
    pylon.position.y = 1.85;
    pylon.castShadow = true;
    g.add(pylon);

    for (let d = 0; d < 4; d++) {
      const a = (d * Math.PI) / 2 + Math.PI / 4;
      this.addBox(
        g,
        0.12,
        2.1,
        0.12,
        Math.cos(a) * 0.62,
        1.8,
        Math.sin(a) * 0.62,
        this.assets.cyanGlow,
        false
      );
    }

    // Top cable tether crown at y = 3.2
    const crown = new THREE.Mesh(this.assets.octBase, this.assets.amberFrame);
    crown.scale.set(0.52, 0.24, 0.52);
    crown.position.y = 3.2;
    g.add(crown);

    const orb = new THREE.Mesh(this.assets.floraPod, this.assets.cyanGlow);
    orb.scale.setScalar(1.65);
    orb.position.y = 3.45;
    g.add(orb);

    // Animated rotating amber & cyan halo rings
    const haloOuter = new THREE.Mesh(this.assets.haloTorus, this.assets.amberGlow);
    haloOuter.rotation.x = Math.PI * 0.5;
    haloOuter.position.y = 2.38;
    g.add(haloOuter);
    vis.haloOuter = haloOuter;

    const haloInner = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.cyanGlow);
    haloInner.rotation.x = Math.PI * 0.42;
    haloInner.position.y = 2.42;
    g.add(haloInner);
    vis.haloInner = haloInner;
  }

  private buildOutpostAlpha(vis: BuildingVisual): void {
    const g = vis.root;
    // 3x3 Frontier Sub-Core
    const base = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    base.scale.set(1.42, 0.3, 1.42);
    base.position.y = 0.15;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const deck = new THREE.Mesh(this.assets.octBase, this.assets.slateMid);
    deck.scale.set(1.08, 0.42, 1.08);
    deck.position.y = 0.5;
    deck.castShadow = true;
    g.add(deck);

    // 4 directional sub-depot spouts
    const spoutMats: THREE.MeshStandardMaterial[] = [];
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      const bay = new THREE.Group();
      bay.position.set(DIR_DX[d] * 1.18, 0, DIR_DZ[d] * 1.18);
      bay.rotation.y = dirToRotY(d);
      this.addBox(bay, 0.85, 0.44, 0.45, 0, 0.24, 0, this.assets.slateLight);
      const sMat = new THREE.MeshStandardMaterial({
        color: 0x334155,
        emissive: 0x0f172a,
        emissiveIntensity: 0.15,
      });
      vis.disposables.push(sMat);
      spoutMats.push(sMat);
      this.addBox(bay, 0.58, 0.09, 0.12, 0, 0.44, -0.18, sMat, false);
      g.add(bay);
    }
    vis.spoutMats = spoutMats as BuildingVisual['spoutMats'];

    // Central reactor column (switches from weathered dim to bright cyan once reclaimed)
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      emissive: 0xb45309,
      emissiveIntensity: 0.25,
      roughness: 0.3,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    const coreCyl = new THREE.Mesh(this.assets.cylUnit, coreMat);
    coreCyl.scale.set(0.48, 1.85, 0.48);
    coreCyl.position.y = 1.62;
    coreCyl.castShadow = true;
    g.add(coreCyl);

    // Mast up to y = 3.2 cable anchor
    this.addBox(g, 0.26, 0.9, 0.26, 0, 2.85, 0, this.assets.steelTrim);

    // Hazard / Online beacon
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.2,
    });
    vis.disposables.push(beaconMat);
    vis.beaconMat = beaconMat;
    const beacon = new THREE.Mesh(this.assets.floraPod, beaconMat);
    beacon.scale.setScalar(1.2);
    beacon.position.set(0.55, 1.95, 0.55);
    g.add(beacon);

    // Spinning Radar Dish assembly atop mast
    const radarPivot = new THREE.Group();
    radarPivot.position.set(0, 3.22, 0);
    const dish = new THREE.Mesh(this.assets.dishGeo, this.assets.steelTrim);
    dish.rotation.z = 0.55;
    dish.position.set(0, 0.14, 0);
    radarPivot.add(dish);
    this.addBox(radarPivot, 0.08, 0.32, 0.08, 0.16, 0.22, 0, this.assets.amberFrame, false);
    g.add(radarPivot);
    vis.radarPivot = radarPivot;
  }

  private buildOrbitalSpire(vis: BuildingVisual): void {
    const g = vis.root;
    // Stepped 4x4 Anomaly Ridge plinth
    const plinth = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    plinth.scale.set(1.94, 0.36, 1.94);
    plinth.position.y = 0.18;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const tier2 = new THREE.Mesh(this.assets.octBase, this.assets.slateMid);
    tier2.scale.set(1.42, 0.52, 1.42);
    tier2.position.y = 0.6;
    tier2.castShadow = true;
    g.add(tier2);

    // 4 Stabilizer intake buttresses
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      this.addBox(
        g,
        d % 2 === 0 ? 0.9 : 0.52,
        0.55,
        d % 2 === 0 ? 0.52 : 0.9,
        DIR_DX[d] * 1.58,
        0.32,
        DIR_DZ[d] * 1.58,
        this.assets.amberFrame
      );
    }

    // Twin-Monolith Stabilizer Prongs
    for (const side of [-0.68, 0.68]) {
      const prong = this.addBox(
        g,
        0.44,
        4.55,
        0.64,
        side,
        2.85,
        0,
        this.assets.slateDark
      );
      prong.rotation.z = side < 0 ? -0.04 : 0.04;

      // Inner cyan resonance strip on each prong
      this.addBox(
        g,
        0.09,
        4.1,
        0.22,
        side * 0.68,
        2.85,
        0,
        this.assets.cyanGlow,
        false
      );
    }

    // Cable tether collar at y = 3.2
    const collar = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.amberFrame);
    collar.rotation.x = Math.PI * 0.5;
    collar.scale.setScalar(1.25);
    collar.position.y = 3.2;
    g.add(collar);

    // Floating resonance core & rings
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.7,
      roughness: 0.2,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    const spireRingGroup = new THREE.Group();
    spireRingGroup.position.y = 2.9;
    const coreOct = new THREE.Mesh(this.assets.pipGeo, coreMat);
    coreOct.scale.setScalar(2.8);
    spireRingGroup.add(coreOct);

    const r1 = new THREE.Mesh(this.assets.haloInnerTorus, coreMat);
    r1.rotation.x = Math.PI * 0.35;
    spireRingGroup.add(r1);
    g.add(spireRingGroup);
    vis.spireRingGroup = spireRingGroup;

    // Dramatic vertical cyan skybeam (toggled during Spire wave or victory)
    const skyBeamGroup = new THREE.Group();
    skyBeamGroup.position.y = 16.5;
    skyBeamGroup.visible = false;

    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    vis.disposables.push(innerMat, outerMat);
    vis.skyBeamInnerMat = innerMat;
    vis.skyBeamOuterMat = outerMat;

    skyBeamGroup.add(new THREE.Mesh(this.assets.skyBeamInner, innerMat));
    skyBeamGroup.add(new THREE.Mesh(this.assets.skyBeamOuter, outerMat));
    g.add(skyBeamGroup);
    vis.skyBeamGroup = skyBeamGroup;
  }

  private buildBeltBase(parent: THREE.Group): void {
    // Roller bed along Z
    this.addBox(parent, 0.74, 0.1, 0.98, 0, 0.05, 0, this.assets.rollerBed, false);
    // Side rails
    this.addBox(parent, 0.08, 0.15, 0.98, -0.39, 0.075, 0, this.assets.slateLight, false);
    this.addBox(parent, 0.08, 0.15, 0.98, 0.39, 0.075, 0, this.assets.slateLight, false);
  }

  private buildBelt(vis: BuildingVisual): void {
    const g = vis.root;
    this.buildBeltBase(g);

    // 2 crisp forward (-Z) directional chevrons
    for (const zOff of [-0.22, 0.22]) {
      const chev = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronCyan);
      chev.scale.set(1.15, 0.28, 1.0);
      chev.position.set(0, 0.115, zOff);
      g.add(chev);
    }
  }

  private buildSplitter(vis: BuildingVisual): void {
    const g = vis.root;
    this.buildBeltBase(g);
    // Cross roller bed for Left/Right outputs
    this.addBox(g, 0.98, 0.1, 0.68, 0, 0.052, 0, this.assets.rollerBed, false);

    // Safety-amber distribution housing
    this.addBox(g, 0.86, 0.28, 0.66, 0, 0.24, 0.02, this.assets.amberFrame);
    this.addBox(g, 0.72, 0.08, 0.52, 0, 0.4, 0.02, this.assets.slateDark);

    // 3 output chevrons (Front -Z, Left -X, Right +X)
    const cFront = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronAmber);
    cFront.scale.set(0.9, 0.25, 0.85);
    cFront.position.set(0, 0.45, -0.18);
    g.add(cFront);

    const cLeft = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronAmber);
    cLeft.scale.set(0.8, 0.25, 0.75);
    cLeft.rotation.y = Math.PI * 0.5;
    cLeft.position.set(-0.22, 0.45, 0.02);
    g.add(cLeft);

    const cRight = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronAmber);
    cRight.scale.set(0.8, 0.25, 0.75);
    cRight.rotation.y = -Math.PI * 0.5;
    cRight.position.set(0.22, 0.45, 0.02);
    g.add(cRight);
  }

  private buildMerger(vis: BuildingVisual): void {
    const g = vis.root;
    this.buildBeltBase(g);
    this.addBox(g, 0.98, 0.1, 0.68, 0, 0.052, 0, this.assets.rollerBed, false);

    // Sleek dark + cyan funnel housing
    this.addBox(g, 0.84, 0.26, 0.66, 0, 0.23, 0.02, this.assets.slateMid);
    this.addBox(g, 0.68, 0.08, 0.5, 0, 0.38, -0.02, this.assets.cyanGlow, false);

    // Prominent forward output chevron
    const cFront = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronCyan);
    cFront.scale.set(1.2, 0.3, 1.1);
    cFront.position.set(0, 0.44, -0.14);
    g.add(cFront);
  }

  private buildBeltBridge(vis: BuildingVisual): void {
    const g = vis.root;
    // Ground-level North-South roller bed along Z
    this.buildBeltBase(g);

    // 4 safety-amber corner support piers
    for (const sx of [-0.42, 0.42]) {
      for (const sz of [-0.4, 0.4]) {
        this.addBox(g, 0.12, 0.54, 0.12, sx, 0.27, sz, this.assets.amberFrame);
      }
    }

    // Elevated arched East-West overpass span along X peaking at y = 0.55
    this.addBox(g, 0.52, 0.07, 0.68, 0, 0.55, 0, this.assets.slateMid);
    this.addBox(g, 0.48, 0.03, 0.56, 0, 0.59, 0, this.assets.rollerBed, false);

    // Sloped EW entry/exit ramps on -X and +X
    const rampW = this.addBox(g, 0.32, 0.06, 0.64, -0.36, 0.34, 0, this.assets.slateMid);
    rampW.rotation.z = 0.72;
    const rampE = this.addBox(g, 0.32, 0.06, 0.64, 0.36, 0.34, 0, this.assets.slateMid);
    rampE.rotation.z = -0.72;

    // Overpass cyan side guardrails
    this.addBox(g, 0.56, 0.1, 0.06, 0, 0.6, -0.32, this.assets.cyanGlow, false);
    this.addBox(g, 0.56, 0.1, 0.06, 0, 0.6, 0.32, this.assets.cyanGlow, false);
  }

  private buildMiningRig(vis: BuildingVisual): void {
    const g = vis.root;
    // 4 heavy corner legs leaving open center over resource crater
    for (const sx of [-0.74, 0.74]) {
      for (const sz of [-0.74, 0.74]) {
        this.addBox(g, 0.34, 1.55, 0.34, sx, 0.775, sz, this.assets.slateDark);
        this.addBox(g, 0.38, 0.18, 0.38, sx, 0.12, sz, this.assets.amberFrame);
      }
    }

    // Upper gantry cross-housing
    this.addBox(g, 1.76, 0.32, 1.76, 0, 1.62, 0, this.assets.slateMid);
    this.addBox(g, 1.32, 0.18, 1.32, 0, 1.84, 0, this.assets.amberFrame);

    // Front output chute (-Z)
    this.addBox(g, 0.72, 0.38, 0.42, 0, 0.22, -0.86, this.assets.slateLight);
    const outChev = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronAmber);
    outChev.position.set(0, 0.43, -0.92);
    g.add(outChev);

    // Spinning vertical auger drill cone
    const drillGroup = new THREE.Group();
    drillGroup.position.set(0, 0.68, 0);

    const shaft = new THREE.Mesh(this.assets.cylUnit, this.assets.steelTrim);
    shaft.scale.set(0.18, 1.15, 0.18);
    shaft.position.y = 0.48;
    drillGroup.add(shaft);

    const cone = new THREE.Mesh(this.assets.coneDrill, this.assets.steelTrim);
    cone.rotation.x = Math.PI; // tip pointing down into ore patch
    cone.position.y = -0.05;
    cone.castShadow = true;
    drillGroup.add(cone);

    const augerRing = new THREE.Mesh(this.assets.pylonRing, this.assets.amberFrame);
    augerRing.rotation.x = Math.PI * 0.5;
    augerRing.scale.setScalar(1.2);
    augerRing.position.y = 0.18;
    drillGroup.add(augerRing);

    g.add(drillGroup);
    vis.drillGroup = drillGroup;
  }

  private buildRefiner(vis: BuildingVisual): void {
    const g = vis.root;
    // Heavy 2x2 foundry base & furnace hull
    this.addBox(g, 1.86, 0.24, 1.86, 0, 0.12, 0, this.assets.slateDark);
    this.addBox(g, 1.56, 0.95, 1.44, -0.08, 0.68, 0.04, this.assets.slateMid);
    this.addBox(g, 1.62, 0.14, 1.5, -0.08, 1.18, 0.04, this.assets.amberFrame);

    // Molten amber crucible core
    const crucibleMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xf97316,
      emissiveIntensity: 1.2,
      roughness: 0.25,
    });
    vis.disposables.push(crucibleMat);
    vis.crucibleMat = crucibleMat;

    const crucible = new THREE.Mesh(this.assets.cylUnit, crucibleMat);
    crucible.scale.set(0.46, 0.42, 0.46);
    crucible.position.set(-0.18, 1.24, -0.06);
    g.add(crucible);

    // Tall cylindrical exhaust stack
    const stack = new THREE.Mesh(this.assets.cylUnit, this.assets.slateDark);
    stack.scale.set(0.24, 1.95, 0.24);
    stack.position.set(0.52, 1.15, 0.44);
    stack.castShadow = true;
    g.add(stack);

    const stackCap = new THREE.Mesh(this.assets.cylUnit, this.assets.amberFrame);
    stackCap.scale.set(0.29, 0.14, 0.29);
    stackCap.position.set(0.52, 2.08, 0.44);
    g.add(stackCap);

    // 2 Rear input hoppers (+Z)
    for (const hx of [-0.46, 0.46]) {
      this.addBox(g, 0.52, 0.44, 0.36, hx, 0.28, 0.82, this.assets.slateLight);
    }

    // Front output chute (-Z)
    this.addBox(g, 0.68, 0.36, 0.4, 0, 0.22, -0.86, this.assets.slateLight);
    const outChev = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronAmber);
    outChev.position.set(0, 0.42, -0.92);
    g.add(outChev);
  }

  private buildPlanter(vis: BuildingVisual): void {
    const g = vis.root;
    // Octagonal planter base
    const rim = new THREE.Mesh(this.assets.octBase, this.assets.slateMid);
    rim.scale.set(0.92, 0.34, 0.92);
    rim.position.y = 0.17;
    rim.castShadow = true;
    rim.receiveShadow = true;
    g.add(rim);

    // Grow light ring
    const growRing = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.cyanGlow);
    growRing.rotation.x = Math.PI * 0.5;
    growRing.scale.setScalar(0.88);
    growRing.position.y = 0.36;
    g.add(growRing);

    // Rear seed port (+Z) & front Vita-Pod output chute (-Z)
    this.addBox(g, 0.54, 0.32, 0.34, 0, 0.2, 0.84, this.assets.slateLight);
    this.addBox(g, 0.64, 0.34, 0.38, 0, 0.2, -0.86, this.assets.slateLight);
    const outChev = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronCyan);
    outChev.position.set(0, 0.39, -0.92);
    g.add(outChev);

    // Lush Vita-Pod flora cluster inside
    const floraGroup = new THREE.Group();
    floraGroup.position.y = 0.34;
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2;
      const leaf = new THREE.Mesh(this.assets.coneDrill, this.assets.floraLeaf);
      leaf.scale.set(0.55, 0.52, 0.35);
      leaf.position.set(Math.cos(angle) * 0.26, 0.26, Math.sin(angle) * 0.26);
      leaf.rotation.z = Math.cos(angle) * -0.45;
      leaf.rotation.x = Math.sin(angle) * 0.45;
      floraGroup.add(leaf);
    }
    for (const [px, py, pz] of [
      [0, 0.48, 0],
      [-0.18, 0.34, 0.14],
      [0.2, 0.36, -0.12],
    ]) {
      const pod = new THREE.Mesh(this.assets.floraPod, this.assets.floraPodMat);
      pod.position.set(px, py, pz);
      floraGroup.add(pod);
    }
    g.add(floraGroup);
    vis.floraGroup = floraGroup;

    // Translucent geodesic dome + amber rib arches
    const dome = new THREE.Mesh(this.assets.planterDome, this.assets.glassDome);
    dome.scale.set(1.02, 0.95, 1.02);
    dome.position.y = 0.52;
    g.add(dome);

    const arch = new THREE.Mesh(this.assets.haloInnerTorus, this.assets.amberFrame);
    arch.scale.setScalar(1.02);
    arch.position.y = 0.38;
    g.add(arch);
  }

  private buildAssembler(vis: BuildingVisual): void {
    const g = vis.root;
    // Precision 2x2 worktable
    this.addBox(g, 1.88, 0.28, 1.88, 0, 0.14, 0, this.assets.slateDark);
    this.addBox(g, 1.38, 0.08, 1.32, 0, 0.31, 0, this.assets.slateMid);
    this.addBox(g, 0.88, 0.03, 0.88, 0, 0.36, 0, this.assets.cyanGlow, false);

    // Gantry frame pillars
    for (const sx of [-0.8, 0.8]) {
      this.addBox(g, 0.2, 1.45, 0.24, sx, 0.86, 0.1, this.assets.amberFrame);
    }
    this.addBox(g, 1.82, 0.22, 0.34, 0, 1.62, 0.1, this.assets.slateLight);

    // 2 Rear input hoppers (+Z) & front output chute (-Z)
    for (const hx of [-0.48, 0.48]) {
      this.addBox(g, 0.52, 0.42, 0.36, hx, 0.26, 0.82, this.assets.slateLight);
    }
    this.addBox(g, 0.7, 0.36, 0.4, 0, 0.22, -0.86, this.assets.slateLight);
    const outChev = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronCyan);
    outChev.position.set(0, 0.42, -0.92);
    g.add(outChev);

    // Articulating 3D robotic arm suspended from gantry
    const armBase = new THREE.Group();
    armBase.position.set(0, 1.5, 0.1);
    this.addBox(armBase, 0.32, 0.22, 0.32, 0, -0.06, 0, this.assets.steelTrim);
    this.addBox(armBase, 0.16, 0.48, 0.16, 0, -0.34, -0.06, this.assets.amberFrame);

    const armFore = new THREE.Group();
    armFore.position.set(0, -0.54, -0.06);
    this.addBox(armFore, 0.12, 0.46, 0.12, 0, -0.2, -0.08, this.assets.steelTrim);

    const tipMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.2,
    });
    vis.disposables.push(tipMat);
    vis.armTipMat = tipMat;

    const tip = new THREE.Mesh(this.assets.floraPod, tipMat);
    tip.scale.setScalar(0.68);
    tip.position.set(0, -0.44, -0.1);
    armFore.add(tip);

    armBase.add(armFore);
    g.add(armBase);
    vis.armBase = armBase;
    vis.armFore = armFore;
  }

  private buildRelayPylon(vis: BuildingVisual): void {
    const g = vis.root;
    // 1x1 heavy footing
    const pad = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    pad.scale.set(0.45, 0.22, 0.45);
    pad.position.y = 0.11;
    pad.castShadow = true;
    pad.receiveShadow = true;
    g.add(pad);

    // 4 tapered lattice struts rising to 3.45
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const strut = this.addBox(
          g,
          0.075,
          3.35,
          0.075,
          sx * 0.19,
          1.78,
          sz * 0.19,
          this.assets.slateLight
        );
        strut.rotation.z = sx * 0.045;
        strut.rotation.x = -sz * 0.045;
      }
    }

    // Horizontal lattice braces
    for (const bh of [0.95, 1.85, 2.75]) {
      const w = 0.46 - bh * 0.07;
      this.addBox(g, w, 0.07, w, 0, bh, 0, this.assets.amberFrame, false);
    }

    // Top glowing cyan insulator ring & orb at y + 3.6
    const topMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    vis.disposables.push(topMat);
    vis.pylonTopMat = topMat;

    const ring = new THREE.Mesh(this.assets.pylonRing, topMat);
    ring.rotation.x = Math.PI * 0.5;
    ring.position.y = 3.55;
    g.add(ring);

    const finial = new THREE.Mesh(this.assets.pipGeo, topMat);
    finial.scale.set(1.25, 1.8, 1.25);
    finial.position.y = 3.65;
    g.add(finial);
  }

  private buildThermalBank(vis: BuildingVisual): void {
    const g = vis.root;
    // 2x2 generator chassis & heat exchanger side fins
    this.addBox(g, 1.86, 0.28, 1.86, 0, 0.14, 0, this.assets.slateDark);
    for (const side of [-0.72, 0.72]) {
      this.addBox(g, 0.34, 1.15, 1.48, side, 0.72, 0, this.assets.slateMid);
      for (const fz of [-0.48, 0, 0.48]) {
        this.addBox(g, 0.4, 0.88, 0.12, side, 0.74, fz, this.assets.amberFrame);
      }
    }

    // Rear fuel intake hopper (+Z)
    this.addBox(g, 0.68, 0.44, 0.38, 0, 0.28, 0.84, this.assets.slateLight);

    // Central plasma/biomass core (emerald for vita_pod, electric cyan for power_cell)
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      emissive: 0x0f172a,
      emissiveIntensity: 0.2,
      roughness: 0.22,
    });
    vis.disposables.push(coreMat);
    vis.dynamicCoreMat = coreMat;

    const core = new THREE.Mesh(this.assets.cylUnit, coreMat);
    core.scale.set(0.46, 1.18, 0.46);
    core.position.y = 0.88;
    g.add(core);

    // Spinning top turbine rotor
    const rotor = new THREE.Group();
    rotor.position.y = 1.54;
    this.addBox(rotor, 0.92, 0.08, 0.18, 0, 0, 0, this.assets.steelTrim, false);
    this.addBox(rotor, 0.18, 0.08, 0.92, 0, 0, 0, this.assets.steelTrim, false);
    const cap = new THREE.Mesh(this.assets.cylUnit, this.assets.amberFrame);
    cap.scale.set(0.22, 0.16, 0.22);
    rotor.add(cap);
    g.add(rotor);
    vis.turbineRotor = rotor;
  }

  private buildPulseTurret(vis: BuildingVisual): void {
    const g = vis.root;
    // Armored 1x1 pedestal
    const base = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    base.scale.set(0.44, 0.32, 0.44);
    base.position.y = 0.16;
    base.castShadow = true;
    base.receiveShadow = true;
    g.add(base);

    const neck = new THREE.Mesh(this.assets.cylUnit, this.assets.amberFrame);
    neck.scale.set(0.26, 0.42, 0.26);
    neck.position.y = 0.52;
    neck.castShadow = true;
    g.add(neck);

    // Rotating twin-barrel turret head (barrels face local -Z)
    const head = new THREE.Group();
    head.position.y = 0.86;
    this.addBox(head, 0.52, 0.34, 0.58, 0, 0, 0.06, this.assets.slateMid);
    this.addBox(head, 0.38, 0.1, 0.42, 0, 0.2, 0.06, this.assets.amberFrame);

    for (const bx of [-0.15, 0.15]) {
      const barrel = new THREE.Mesh(this.assets.cylUnit, this.assets.steelTrim);
      barrel.rotation.x = Math.PI * 0.5;
      barrel.scale.set(0.065, 0.58, 0.065);
      barrel.position.set(bx, 0.02, -0.36);
      barrel.castShadow = true;
      head.add(barrel);

      this.addBox(head, 0.05, 0.05, 0.44, bx, 0.09, -0.32, this.assets.cyanGlow, false);
    }

    g.add(head);
    vis.turretHead = head;
  }

  private buildStashPort(vis: BuildingVisual): void {
    const g = vis.root;
    // 1x1 beveled quantum Depot pad
    const pad = new THREE.Mesh(this.assets.octBase, this.assets.slateDark);
    pad.scale.set(0.46, 0.2, 0.46);
    pad.position.y = 0.1;
    pad.castShadow = true;
    pad.receiveShadow = true;
    g.add(pad);

    // Directional spout indicator facing -Z
    this.addBox(g, 0.44, 0.24, 0.32, 0, 0.14, -0.34, this.assets.slateLight);
    const spoutChev = new THREE.Mesh(this.assets.chevronGeo, this.assets.chevronCyan);
    spoutChev.scale.set(0.95, 0.25, 0.9);
    spoutChev.position.set(0, 0.28, -0.4);
    g.add(spoutChev);

    // Glowing purple/cyan vortex ring
    const vortex = new THREE.Mesh(this.assets.stashVortex, this.assets.purpleGlow);
    vortex.rotation.x = Math.PI * 0.5;
    vortex.position.y = 0.28;
    g.add(vortex);
    vis.stashVortexMesh = vortex;

    // Inner status/item crystal
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0x38bdf8,
      emissiveIntensity: 1.2,
    });
    vis.disposables.push(coreMat);
    vis.stashCoreMat = coreMat;

    const crystal = new THREE.Mesh(this.assets.pipGeo, coreMat);
    crystal.scale.setScalar(1.45);
    crystal.position.y = 0.42;
    g.add(crystal);
  }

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
      gVis.fillMesh.position.y = (gVis.maxHeight * fillRatio) * 0.5 + 0.02;

      // Rising vertical build-progress laser band
      const shimmer = Math.sin(elapsedSec * 7 + g.id) * 0.025;
      gVis.bandGroup.position.y =
        0.05 + prog * (gVis.maxHeight - 0.06) + shimmer;
    }
  }

  private createGhostVisual(g: GhostEntity): GhostVisual {
    const root = new THREE.Group();
    const disposables: THREE.Material[] = [];
    const maxHeight = ghostHeightForType(g.type);
    const def = BUILDINGS[g.type];
    const fw = def.w * 0.88;
    const fh = def.h * 0.88;

    const tint = new THREE.Color(g.placedByColor || '#38bdf8');

    const shellMat = new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.18,
      wireframe: true,
    });
    const fillMat = new THREE.MeshBasicMaterial({
      color: tint,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const bandMat = new THREE.MeshBasicMaterial({
      color: tint.clone().lerp(new THREE.Color(0xffffff), 0.45),
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(shellMat, fillMat, bandMat);

    // Wireframe outer hologram envelope
    const shell = new THREE.Mesh(this.assets.unitBox, shellMat);
    shell.scale.set(fw, maxHeight, fh);
    shell.position.y = maxHeight * 0.5 + 0.02;
    root.add(shell);

    // Rising solidifying hologram volume
    const fillMesh = new THREE.Mesh(this.assets.unitBox, fillMat);
    fillMesh.scale.set(fw * 0.94, maxHeight * 0.1, fh * 0.94);
    fillMesh.position.y = maxHeight * 0.05 + 0.02;
    root.add(fillMesh);

    // Direction arrow on ground so players always read Ghost orientation
    if (g.type !== 'belt_bridge' && g.type !== 'relay_pylon') {
      const arrow = new THREE.Mesh(this.assets.chevronGeo, bandMat);
      arrow.scale.set(1.25, 0.3, 1.25);
      arrow.position.set(0, 0.12, -fh * 0.35);
      root.add(arrow);
    }

    // Rising 4-sided scan band
    const bandGroup = new THREE.Group();
    const thickness = 0.055;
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
    const pulse = 1 + Math.sin(elapsedSec * 5.0) * 0.025;
    const hw = (b.w * 0.5 + 0.08) * pulse;
    const hh = (b.h * 0.5 + 0.08) * pulse;

    this.selectionGroup.position.set(
      b.x + b.w * 0.5,
      groundY + 0.055,
      b.z + b.h * 0.5
    );

    const signs: Array<[number, number]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    for (let i = 0; i < 4; i++) {
      const [sx, sz] = signs[i];
      const corner = this.selectionCorners[i];
      corner.scale.set(0.24, 0.05, 0.24);
      corner.position.set(sx * hw, 0, sz * hh);
    }

    // North, South, West, East perimeter bars
    this.selectionBars[0].scale.set(hw * 1.6, 0.035, 0.045);
    this.selectionBars[0].position.set(0, 0, -hh);

    this.selectionBars[1].scale.set(hw * 1.6, 0.035, 0.045);
    this.selectionBars[1].position.set(0, 0, hh);

    this.selectionBars[2].scale.set(0.045, 0.035, hh * 1.6);
    this.selectionBars[2].position.set(-hw, 0, 0);

    this.selectionBars[3].scale.set(0.045, 0.035, hh * 1.6);
    this.selectionBars[3].position.set(hw, 0, 0);
  }

  private pushLaneItemInstance(
    index: number,
    cx: number,
    baseY: number,
    cz: number,
    lane: BeltLaneItem,
    outDir: Dir,
    archLift: number,
    elapsedSec: number
  ): number {
    if (index >= MAX_BELT_ITEMS) return index;

    const p = Math.max(0, Math.min(1, lane.progress));
    const entryX = DIR_DX[lane.fromDir] * 0.5;
    const entryZ = DIR_DZ[lane.fromDir] * 0.5;
    const exitX = DIR_DX[outDir] * 0.5;
    const exitZ = DIR_DZ[outDir] * 0.5;

    // Quadratic Bezier through center (0, 0): linear on straight belts, smooth arc on 90° turns
    const omt = 1 - p;
    const ox = omt * omt * entryX + p * p * exitX;
    const oz = omt * omt * entryZ + p * p * exitZ;

    // Tangent vector for crisp cargo alignment
    const tx = -2 * omt * entryX + 2 * p * exitX;
    const tz = -2 * omt * entryZ + 2 * p * exitZ;
    const yaw = Math.atan2(tx, tz);

    const hop = archLift > 0 ? Math.sin(p * Math.PI) * archLift : 0;
    const wy = baseY + 0.16 + hop;

    this.dummyObj.position.set(cx + ox, wy, cz + oz);
    this.dummyObj.rotation.set(0, yaw, 0);
    this.dummyObj.scale.setScalar(1);
    this.dummyObj.updateMatrix();
    this.beltTrayMesh.setMatrixAt(index, this.dummyObj.matrix);

    this.dummyObj.position.y = wy + 0.11 + Math.sin(elapsedSec * 4 + index) * 0.008;
    this.dummyObj.updateMatrix();
    this.beltCargoMesh.setMatrixAt(index, this.dummyObj.matrix);

    const color = this.itemColorCache.get(lane.item);
    if (color) {
      this.beltCargoMesh.setColorAt(index, color);
    }

    return index + 1;
  }

  private updateBeltItems(state: WorldState, elapsedSec: number): void {
    let count = 0;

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
          count = this.pushLaneItemInstance(
            count,
            cx,
            baseY,
            cz,
            b.bridgeNS,
            outNS,
            0,
            elapsedSec
          );
        }
        if (b.bridgeEW) {
          const outEW = oppositeDir(b.bridgeEW.fromDir);
          count = this.pushLaneItemInstance(
            count,
            cx,
            baseY,
            cz,
            b.bridgeEW,
            outEW,
            0.52,
            elapsedSec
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
        count = this.pushLaneItemInstance(
          count,
          cx,
          baseY,
          cz,
          b.beltItem,
          outDir,
          0,
          elapsedSec
        );
      }
    }

    this.beltCargoMesh.count = count;
    this.beltTrayMesh.count = count;
    this.beltCargoMesh.instanceMatrix.needsUpdate = true;
    this.beltTrayMesh.instanceMatrix.needsUpdate = true;
    if (this.beltCargoMesh.instanceColor) {
      this.beltCargoMesh.instanceColor.needsUpdate = true;
    }
  }
}
