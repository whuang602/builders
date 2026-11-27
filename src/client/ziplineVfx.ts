import * as THREE from 'three';
import { BUILDINGS } from '../shared/registry.ts';
import type {
  CoopPing,
  EnemyEntity,
  PlayerEntity,
  SimEvent,
  WorldState,
} from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';
import type { WorldLabelItem } from './clientTypes.ts';

const MAX_PULSE_BEADS = 256;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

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
  const offset = b && b.type !== 'relay_pylon' ? 3.2 : 3.5;
  return baseY + offset;
}

function sampleCatenaryY(ay: number, by: number, t: number): number {
  const linearY = ay + (by - ay) * t;
  const sag = -0.45 * 4 * t * (1 - t);
  return linearY + sag;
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
  scratchDir.set(bx - ax, by - ay, bz - az);
  const len = scratchDir.length();
  if (len < 0.001) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  scratchDir.divideScalar(len);
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, scratchDir);
  mesh.scale.set(thickness, len, thickness);
}

interface VfxSharedAssets {
  unitBox: THREE.BoxGeometry;
  unitCyl: THREE.CylinderGeometry;
  sphereGeo: THREE.SphereGeometry;
  octGeo: THREE.OctahedronGeometry;
  spikeCone: THREE.ConeGeometry;
  ringFlat: THREE.RingGeometry;
  pingPillarGeo: THREE.CylinderGeometry;
  rotorDiscGeo: THREE.CylinderGeometry;
  beadGeo: THREE.SphereGeometry;

  slateDark: THREE.MeshStandardMaterial;
  slateMid: THREE.MeshStandardMaterial;
  steelMat: THREE.MeshStandardMaterial;
  amberMat: THREE.MeshStandardMaterial;
  exoGlowMat: THREE.MeshStandardMaterial;
  carbineGlowMat: THREE.MeshStandardMaterial;
  cablePoweredMat: THREE.MeshStandardMaterial;
  cableUnpoweredMat: THREE.MeshStandardMaterial;
  beadMat: THREE.MeshBasicMaterial;
  rotorBlurMat: THREE.MeshBasicMaterial;
  obsidianMat: THREE.MeshStandardMaterial;
  crimsonGlowMat: THREE.MeshStandardMaterial;
  stalkerGlowMat: THREE.MeshStandardMaterial;
  wardenGlowMat: THREE.MeshStandardMaterial;
  hpBgMat: THREE.MeshBasicMaterial;
  hpFillMat: THREE.MeshBasicMaterial;
}

function createVfxAssets(): VfxSharedAssets {
  const ringFlat = new THREE.RingGeometry(0.36, 0.48, 24);
  ringFlat.rotateX(-Math.PI * 0.5);

  return {
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCyl: new THREE.CylinderGeometry(1, 1, 1, 12),
    sphereGeo: new THREE.SphereGeometry(1, 12, 10),
    octGeo: new THREE.OctahedronGeometry(1, 0),
    spikeCone: new THREE.ConeGeometry(0.24, 1.35, 5),
    ringFlat,
    pingPillarGeo: new THREE.CylinderGeometry(0.16, 0.34, 8.5, 16, 1, true),
    rotorDiscGeo: new THREE.CylinderGeometry(0.16, 0.16, 0.015, 12),
    beadGeo: new THREE.SphereGeometry(0.095, 8, 8),

    slateDark: new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.55,
      metalness: 0.5,
    }),
    slateMid: new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.55,
    }),
    steelMat: new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.32,
      metalness: 0.75,
    }),
    amberMat: new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      roughness: 0.38,
      metalness: 0.4,
    }),
    exoGlowMat: new THREE.MeshStandardMaterial({
      color: 0x34d399,
      emissive: 0x10b981,
      emissiveIntensity: 1.4,
    }),
    carbineGlowMat: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.5,
    }),
    cablePoweredMat: new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.45,
      roughness: 0.25,
      metalness: 0.2,
    }),
    cableUnpoweredMat: new THREE.MeshStandardMaterial({
      color: 0x475569,
      emissive: 0x92400e,
      emissiveIntensity: 0.22,
      roughness: 0.65,
      metalness: 0.4,
    }),
    beadMat: new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    rotorBlurMat: new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    }),
    obsidianMat: new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.42,
      metalness: 0.68,
    }),
    crimsonGlowMat: new THREE.MeshStandardMaterial({
      color: 0xf43f5e,
      emissive: 0xe11d48,
      emissiveIntensity: 1.45,
      roughness: 0.25,
    }),
    stalkerGlowMat: new THREE.MeshStandardMaterial({
      color: 0xfb7185,
      emissive: 0xf97316,
      emissiveIntensity: 1.4,
      roughness: 0.25,
    }),
    wardenGlowMat: new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      emissive: 0xe11d48,
      emissiveIntensity: 1.65,
      roughness: 0.22,
    }),
    hpBgMat: new THREE.MeshBasicMaterial({
      color: 0x090d16,
      transparent: true,
      opacity: 0.85,
    }),
    hpFillMat: new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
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
  avatarRoot: THREE.Group;
  bodyRig: THREE.Group;
  footRing: THREE.Mesh;
  legL: THREE.Group;
  legR: THREE.Group;
  bootTrimL: THREE.Mesh;
  bootTrimR: THREE.Mesh;
  carbineTip: THREE.Mesh;
  ziplineGroup: THREE.Group;
  pulleyMesh: THREE.Mesh;
  tetherMesh: THREE.Mesh;
  droneGroup: THREE.Group;
  dronePos: THREE.Vector3;
  weldBeamMesh: THREE.Mesh;
  weldSparkMesh: THREE.Mesh;
  cursorGroup: THREE.Group;
  cursorBox: THREE.Mesh;
  cursorPad: THREE.Mesh;
  smoothY: number;
  initialized: boolean;
  walkPhase: number;
  disposables: THREE.Material[];
}

interface EnemyVisual {
  id: number;
  kind: EnemyEntity['kind'];
  root: THREE.Group;
  bodyGroup: THREE.Group;
  wardenRing?: THREE.Mesh;
  nestCoreMat?: THREE.MeshStandardMaterial;
  hpGroup: THREE.Group;
  hpFill: THREE.Mesh;
  hpBarWidth: number;
  prevX: number;
  prevZ: number;
  facing: number;
  disposables: THREE.Material[];
}

interface PingVisual {
  id: number;
  colorHex: string;
  root: THREE.Group;
  ringMesh: THREE.Mesh;
  diamondMesh: THREE.Mesh;
  pillarMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  disposables: THREE.Material[];
}

interface ParticlePiece {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
}

interface ActiveSimVfx {
  kind: SimEvent['kind'];
  root: THREE.Group;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxLife: number;
  baseThickness: number;
  beamMesh?: THREE.Mesh;
  ringMesh?: THREE.Mesh;
  coreSphere?: THREE.Mesh;
  particles: ParticlePiece[];
}

export class ZiplineAndCombatVfx {
  public group: THREE.Group;

  private assets: VfxSharedAssets;
  private cablesLayer: THREE.Group;
  private playersLayer: THREE.Group;
  private enemiesLayer: THREE.Group;
  private pingsLayer: THREE.Group;
  private eventsLayer: THREE.Group;

  private cableSignature: string;
  private cableGeometries: THREE.BufferGeometry[];
  private poweredSpans: PoweredSpan[];
  private pulseBeadMesh: THREE.InstancedMesh;

  private playerVisuals: Map<string, PlayerVisual>;
  private enemyVisuals: Map<number, EnemyVisual>;
  private pingVisuals: Map<number, PingVisual>;
  private activeVfx: ActiveSimVfx[];

  private dummyObj: THREE.Object3D;
  private scratchDir: THREE.Vector3;
  private scratchGoal: THREE.Vector3;

  public constructor() {
    this.group = new THREE.Group();
    this.group.name = 'ZiplineAndCombatVfx';

    this.assets = createVfxAssets();
    this.cablesLayer = new THREE.Group();
    this.playersLayer = new THREE.Group();
    this.enemiesLayer = new THREE.Group();
    this.pingsLayer = new THREE.Group();
    this.eventsLayer = new THREE.Group();

    this.group.add(
      this.cablesLayer,
      this.playersLayer,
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

    this.dummyObj = new THREE.Object3D();
    this.scratchDir = new THREE.Vector3();
    this.scratchGoal = new THREE.Vector3();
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
    dt: number
  ): WorldLabelItem[] {
    const labels: WorldLabelItem[] = [];

    this.updateCablesAndBeads(state, elapsedSec);
    this.updatePlayersAndDrones(state, localPlayerId, elapsedSec, dt, labels);
    this.updateEnemies(state, elapsedSec, dt);
    this.updatePings(state, elapsedSec, labels);
    this.updateActiveSimVfx(dt);
    this.collectLandmarkLabels(state, labels);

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

    // Animate energy pulse beads along powered catenary spans
    let beadIdx = 0;
    for (let i = 0; i < this.poweredSpans.length; i++) {
      const span = this.poweredSpans[i];
      for (let b = 0; b < 2; b++) {
        if (beadIdx >= MAX_PULSE_BEADS) break;
        const t = (elapsedSec * 0.52 + i * 0.29 + b * 0.5) % 1;
        const x = span.ax + (span.bx - span.ax) * t;
        const z = span.az + (span.bz - span.az) * t;
        const y = sampleCatenaryY(span.ay, span.by, t);

        this.dummyObj.position.set(x, y, z);
        const pulseScale = 0.9 + Math.sin(elapsedSec * 9 + i + b) * 0.25;
        this.dummyObj.scale.setScalar(pulseScale);
        this.dummyObj.rotation.set(0, 0, 0);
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

    const samples = 10;
    for (const link of state.pylonLinks) {
      const ay = getNodeAttachY(state, link.aId, link.ax, link.az);
      const by = getNodeAttachY(state, link.bId, link.bx, link.bz);

      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= samples; s++) {
        const t = s / samples;
        const px = link.ax + (link.bx - link.ax) * t;
        const pz = link.az + (link.bz - link.az) * t;
        const py = sampleCatenaryY(ay, by, t);
        pts.push(new THREE.Vector3(px, py, pz));
      }

      const curve = new THREE.CatmullRomCurve3(pts);
      const radius = link.powered ? 0.046 : 0.034;
      const tubeGeo = new THREE.TubeGeometry(curve, 16, radius, 6, false);
      this.cableGeometries.push(tubeGeo);

      const mat = link.powered
        ? this.assets.cablePoweredMat
        : this.assets.cableUnpoweredMat;
      const mesh = new THREE.Mesh(tubeGeo, mat);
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

  private updatePlayersAndDrones(
    state: WorldState,
    localPlayerId: string,
    elapsedSec: number,
    dt: number,
    labels: WorldLabelItem[]
  ): void {
    // Cleanup departed players
    for (const [id, pVis] of this.playerVisuals.entries()) {
      const p = state.players[id];
      if (!p || p.color !== pVis.colorHex) {
        this.playersLayer.remove(
          pVis.avatarRoot,
          pVis.ziplineGroup,
          pVis.droneGroup,
          pVis.weldBeamMesh,
          pVis.weldSparkMesh,
          pVis.cursorGroup
        );
        for (const mat of pVis.disposables) {
          mat.dispose();
        }
        this.playerVisuals.delete(id);
      }
    }

    const exoUnlocked = state.unlockedGear.exo_boots;
    const carbineUnlocked = state.unlockedGear.arc_carbine;

    let playerOrder = 0;
    for (const p of Object.values(state.players)) {
      playerOrder++;
      let vis = this.playerVisuals.get(p.id);
      if (!vis) {
        vis = this.createPlayerVisual(p);
        this.playerVisuals.set(p.id, vis);
        this.playersLayer.add(
          vis.avatarRoot,
          vis.ziplineGroup,
          vis.droneGroup,
          vis.weldBeamMesh,
          vis.weldSparkMesh,
          vis.cursorGroup
        );
      }

      // Gear visual upgrades
      vis.bootTrimL.material = exoUnlocked ? this.assets.exoGlowMat : this.assets.slateMid;
      vis.bootTrimR.material = exoUnlocked ? this.assets.exoGlowMat : this.assets.slateMid;
      vis.carbineTip.material = carbineUnlocked
        ? this.assets.carbineGlowMat
        : this.assets.amberMat;

      let worldY: number;
      if (p.zipline) {
        const z = p.zipline;
        const clampedT = Math.max(0, Math.min(1, z.t));
        const ay = getNodeAttachY(state, z.fromId, z.ax, z.az);
        const by = getNodeAttachY(state, z.toId, z.bx, z.bz);
        const cableY = sampleCatenaryY(ay, by, clampedT);

        // Hang Pioneer avatar cleanly beneath the overhead catenary cable
        worldY = cableY - 1.72;
        vis.smoothY = worldY;
        vis.avatarRoot.position.set(p.x, worldY, p.z);
        vis.avatarRoot.rotation.y = Math.atan2(z.bx - z.ax, z.bz - z.az);

        vis.footRing.visible = false;
        vis.bodyRig.position.y = 0;
        vis.bodyRig.rotation.x = 0.24;
        vis.legL.rotation.x = -0.35;
        vis.legR.rotation.x = -0.22;

        // Overhead trolley & glowing zipline tether
        vis.ziplineGroup.visible = true;
        vis.pulleyMesh.position.set(p.x, cableY, p.z);
        orientBeamBetween(
          vis.tetherMesh,
          p.x,
          worldY + 1.15,
          p.z,
          p.x,
          cableY,
          p.z,
          0.032,
          this.scratchDir
        );
      } else {
        const groundY = terrainHeightAt(state, p.x, p.z);
        if (!vis.initialized) {
          vis.smoothY = groundY;
          vis.initialized = true;
        } else {
          vis.smoothY += (groundY - vis.smoothY) * (1 - Math.exp(-16 * dt));
        }
        worldY = vis.smoothY;

        vis.avatarRoot.position.set(p.x, worldY, p.z);
        vis.avatarRoot.rotation.y = p.facing;
        vis.footRing.visible = true;
        vis.ziplineGroup.visible = false;

        const moveMag = Math.hypot(p.moveX, p.moveZ);
        if (moveMag > 0.05) {
          vis.walkPhase += dt * (exoUnlocked ? 15 : 11);
          vis.bodyRig.position.y = Math.abs(Math.sin(vis.walkPhase)) * 0.07;
          vis.bodyRig.rotation.x = 0.08;
          vis.legL.rotation.x = Math.sin(vis.walkPhase) * 0.55;
          vis.legR.rotation.x = -Math.sin(vis.walkPhase) * 0.55;
        } else {
          vis.bodyRig.position.y = Math.sin(elapsedSec * 2.4 + playerOrder) * 0.025;
          vis.bodyRig.rotation.x = 0;
          vis.legL.rotation.x *= 0.82;
          vis.legR.rotation.x *= 0.82;
        }
      }

      // Personal Quad-Rotor Build Drone
      const orbitAngle = elapsedSec * 2.1 + playerOrder * 1.7;
      const targetGhost =
        p.droneTargetGhostId !== null ? state.ghosts[p.droneTargetGhostId] : undefined;

      if (targetGhost) {
        const gx = targetGhost.x + targetGhost.w * 0.5;
        const gz = targetGhost.z + targetGhost.h * 0.5;
        const gy = terrainHeightAt(state, targetGhost.x + 0.5, targetGhost.z + 0.5);

        this.scratchGoal.set(
          gx + Math.cos(orbitAngle * 1.4) * 0.85,
          gy + 2.25 + Math.sin(elapsedSec * 5.0) * 0.1,
          gz + Math.sin(orbitAngle * 1.4) * 0.85
        );
        vis.dronePos.lerp(this.scratchGoal, 1 - Math.exp(-9.5 * dt));
        vis.droneGroup.position.copy(vis.dronePos);
        vis.droneGroup.rotation.y = Math.atan2(
          gx - vis.dronePos.x,
          gz - vis.dronePos.z
        );

        // Project glowing 3D weld laser onto the ghost's rising construction plane
        const sweepX = gx + Math.sin(elapsedSec * 11 + playerOrder) * 0.25 * targetGhost.w;
        const sweepZ = gz + Math.cos(elapsedSec * 9 + playerOrder) * 0.25 * targetGhost.h;
        const sweepY = gy + 0.12 + targetGhost.buildProgress * 1.1;

        orientBeamBetween(
          vis.weldBeamMesh,
          vis.dronePos.x,
          vis.dronePos.y - 0.12,
          vis.dronePos.z,
          sweepX,
          sweepY,
          sweepZ,
          0.036 + Math.sin(elapsedSec * 24) * 0.008,
          this.scratchDir
        );
        vis.weldSparkMesh.visible = true;
        vis.weldSparkMesh.position.set(sweepX, sweepY, sweepZ);
        vis.weldSparkMesh.scale.setScalar(0.14 + Math.sin(elapsedSec * 28) * 0.05);
      } else {
        this.scratchGoal.set(
          p.x + Math.cos(orbitAngle) * 0.78,
          worldY + 2.05 + Math.sin(elapsedSec * 3.2 + playerOrder) * 0.11,
          p.z + Math.sin(orbitAngle) * 0.78
        );
        if (vis.dronePos.lengthSq() < 0.01) {
          vis.dronePos.copy(this.scratchGoal);
        } else {
          vis.dronePos.lerp(this.scratchGoal, 1 - Math.exp(-7.5 * dt));
        }
        vis.droneGroup.position.copy(vis.dronePos);
        vis.droneGroup.rotation.y = orbitAngle + Math.PI * 0.5;
        vis.weldBeamMesh.visible = false;
        vis.weldSparkMesh.visible = false;
      }

      // Remote teammate 3D grid cursor box
      if (p.id !== localPlayerId) {
        vis.cursorGroup.visible = true;
        const toolDef = p.selectedTool ? BUILDINGS[p.selectedTool] : undefined;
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

      labels.push({
        id: `player-${p.id}`,
        worldX: p.x,
        worldY: worldY + 2.05,
        worldZ: p.z,
        text: p.name,
        color: p.color,
      });
    }
  }

  private createPlayerVisual(p: PlayerEntity): PlayerVisual {
    const disposables: THREE.Material[] = [];
    const squadColor = new THREE.Color(p.color || '#38bdf8');

    const visorMat = new THREE.MeshStandardMaterial({
      color: squadColor,
      emissive: squadColor,
      emissiveIntensity: 1.55,
      roughness: 0.2,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: squadColor,
      roughness: 0.35,
      metalness: 0.35,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });
    const weldMat = new THREE.MeshBasicMaterial({
      color: squadColor.clone().lerp(new THREE.Color(0xffffff), 0.35),
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cursorWireMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      wireframe: true,
      transparent: true,
      opacity: 0.85,
    });
    const cursorFillMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    disposables.push(
      visorMat,
      trimMat,
      ringMat,
      weldMat,
      cursorWireMat,
      cursorFillMat
    );

    const avatarRoot = new THREE.Group();
    const footRing = new THREE.Mesh(this.assets.ringFlat, ringMat);
    footRing.position.y = 0.04;
    avatarRoot.add(footRing);

    const bodyRig = new THREE.Group();
    avatarRoot.add(bodyRig);

    // Legs & Exo-Boots (facing +Z)
    const makeLeg = (xOff: number): { leg: THREE.Group; trim: THREE.Mesh } => {
      const leg = new THREE.Group();
      leg.position.set(xOff, 0.48, 0);
      const shin = new THREE.Mesh(this.assets.unitBox, this.assets.slateDark);
      shin.scale.set(0.14, 0.46, 0.16);
      shin.position.y = -0.23;
      shin.castShadow = true;
      leg.add(shin);

      const trim = new THREE.Mesh(this.assets.unitBox, this.assets.slateMid);
      trim.scale.set(0.16, 0.12, 0.2);
      trim.position.set(0, -0.4, 0.02);
      leg.add(trim);
      bodyRig.add(leg);
      return { leg, trim };
    };
    const leftLeg = makeLeg(-0.12);
    const rightLeg = makeLeg(0.12);

    // Torso cylinder
    const torso = new THREE.Mesh(this.assets.unitCyl, this.assets.slateMid);
    torso.scale.set(0.22, 0.56, 0.18);
    torso.position.y = 0.76;
    torso.castShadow = true;
    bodyRig.add(torso);

    // Squad-colored chest plate & armored shoulders
    const chest = new THREE.Mesh(this.assets.unitBox, trimMat);
    chest.scale.set(0.3, 0.26, 0.08);
    chest.position.set(0, 0.84, 0.16);
    bodyRig.add(chest);

    for (const sx of [-0.27, 0.27]) {
      const pauldron = new THREE.Mesh(this.assets.unitBox, trimMat);
      pauldron.scale.set(0.16, 0.18, 0.22);
      pauldron.position.set(sx, 0.96, 0);
      pauldron.castShadow = true;
      bodyRig.add(pauldron);
    }

    // Tactical Backpack at -Z
    const pack = new THREE.Mesh(this.assets.unitBox, this.assets.slateDark);
    pack.scale.set(0.28, 0.38, 0.16);
    pack.position.set(0, 0.82, -0.2);
    pack.castShadow = true;
    bodyRig.add(pack);

    const packCore = new THREE.Mesh(this.assets.unitBox, visorMat);
    packCore.scale.set(0.08, 0.22, 0.05);
    packCore.position.set(0, 0.82, -0.29);
    bodyRig.add(packCore);

    // Side Carbine pointing +Z
    const carbineBody = new THREE.Mesh(this.assets.unitBox, this.assets.steelMat);
    carbineBody.scale.set(0.08, 0.1, 0.44);
    carbineBody.position.set(0.27, 0.74, 0.16);
    bodyRig.add(carbineBody);

    const carbineTip = new THREE.Mesh(this.assets.unitBox, this.assets.amberMat);
    carbineTip.scale.set(0.09, 0.09, 0.12);
    carbineTip.position.set(0.27, 0.74, 0.4);
    bodyRig.add(carbineTip);

    // Helmet & Glowing Visor facing +Z
    const head = new THREE.Mesh(this.assets.sphereGeo, this.assets.slateDark);
    head.scale.set(0.2, 0.21, 0.21);
    head.position.y = 1.24;
    head.castShadow = true;
    bodyRig.add(head);

    const visor = new THREE.Mesh(this.assets.unitBox, visorMat);
    visor.scale.set(0.26, 0.09, 0.12);
    visor.position.set(0, 1.25, 0.15);
    bodyRig.add(visor);

    // Overhead Zipline Pulley + Tether
    const ziplineGroup = new THREE.Group();
    ziplineGroup.visible = false;
    const pulleyMesh = new THREE.Mesh(this.assets.octGeo, visorMat);
    pulleyMesh.scale.setScalar(0.16);
    const tetherMesh = new THREE.Mesh(this.assets.unitCyl, weldMat);
    ziplineGroup.add(pulleyMesh, tetherMesh);

    // Hovering Quad-Rotor Personal Build Drone
    const droneGroup = new THREE.Group();
    const droneCore = new THREE.Mesh(this.assets.octGeo, this.assets.slateMid);
    droneCore.scale.set(0.2, 0.12, 0.2);
    droneCore.castShadow = true;
    droneGroup.add(droneCore);

    const droneCap = new THREE.Mesh(this.assets.sphereGeo, visorMat);
    droneCap.scale.set(0.12, 0.08, 0.12);
    droneCap.position.y = 0.08;
    droneGroup.add(droneCap);

    for (const rx of [-0.22, 0.22]) {
      for (const rz of [-0.22, 0.22]) {
        const arm = new THREE.Mesh(this.assets.unitBox, this.assets.steelMat);
        arm.scale.set(0.04, 0.03, 0.22);
        arm.position.set(rx * 0.55, 0.02, rz * 0.55);
        arm.rotation.y = Math.atan2(rx, rz);
        droneGroup.add(arm);

        const rotor = new THREE.Mesh(
          this.assets.rotorDiscGeo,
          this.assets.rotorBlurMat
        );
        rotor.position.set(rx, 0.05, rz);
        droneGroup.add(rotor);
      }
    }

    const weldBeamMesh = new THREE.Mesh(this.assets.unitCyl, weldMat);
    weldBeamMesh.visible = false;
    const weldSparkMesh = new THREE.Mesh(this.assets.octGeo, weldMat);
    weldSparkMesh.visible = false;

    // Remote teammate cursor box
    const cursorGroup = new THREE.Group();
    cursorGroup.visible = false;
    const cursorBox = new THREE.Mesh(this.assets.unitBox, cursorWireMat);
    cursorBox.position.y = 0.08;
    const cursorPad = new THREE.Mesh(this.assets.unitBox, cursorFillMat);
    cursorGroup.add(cursorBox, cursorPad);

    return {
      id: p.id,
      colorHex: p.color,
      avatarRoot,
      bodyRig,
      footRing,
      legL: leftLeg.leg,
      legR: rightLeg.leg,
      bootTrimL: leftLeg.trim,
      bootTrimR: rightLeg.trim,
      carbineTip,
      ziplineGroup,
      pulleyMesh,
      tetherMesh,
      droneGroup,
      dronePos: new THREE.Vector3(p.x, 2, p.z),
      weldBeamMesh,
      weldSparkMesh,
      cursorGroup,
      cursorBox,
      cursorPad,
      smoothY: 0,
      initialized: false,
      walkPhase: 0,
      disposables,
    };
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

    for (const e of Object.values(state.enemies)) {
      let vis = this.enemyVisuals.get(e.id);
      if (!vis) {
        vis = this.createEnemyVisual(e);
        this.enemyVisuals.set(e.id, vis);
        this.enemiesLayer.add(vis.root);
      }

      const groundY = terrainHeightAt(state, e.x, e.z);
      vis.root.position.set(e.x, groundY, e.z);

      if (e.kind === 'nest') {
        const pulse = 1 + Math.sin(elapsedSec * 3.4 + e.id) * 0.06;
        vis.bodyGroup.scale.set(pulse, 1 + Math.sin(elapsedSec * 3.4 + e.id) * 0.09, pulse);
        if (vis.nestCoreMat) {
          vis.nestCoreMat.emissiveIntensity =
            1.2 + Math.sin(elapsedSec * 4.5 + e.id) * 0.5;
        }
      } else {
        const vx = e.x - vis.prevX;
        const vz = e.z - vis.prevZ;
        if (vx * vx + vz * vz > 0.0001) {
          vis.facing = Math.atan2(vx, vz);
        }
        vis.prevX = e.x;
        vis.prevZ = e.z;
        vis.bodyGroup.rotation.y = vis.facing;

        if (e.kind === 'mite') {
          vis.bodyGroup.position.y =
            0.34 + Math.abs(Math.sin(elapsedSec * 12 + e.id)) * 0.08;
        } else if (e.kind === 'stalker') {
          vis.bodyGroup.position.y =
            0.62 + Math.sin(elapsedSec * 6.5 + e.id) * 0.1;
        } else if (e.kind === 'warden') {
          vis.bodyGroup.position.y =
            0.95 + Math.sin(elapsedSec * 3.2 + e.id) * 0.08;
          if (vis.wardenRing) {
            vis.wardenRing.rotation.z += dt * 2.4;
            vis.wardenRing.rotation.x = Math.PI * 0.35 + Math.sin(elapsedSec * 2) * 0.2;
          }
        }
      }

      // Floating 3D health bar strip above damaged enemies
      if (e.hp < e.maxHp && e.hp > 0) {
        vis.hpGroup.visible = true;
        const ratio = Math.max(0.02, Math.min(1, e.hp / e.maxHp));
        vis.hpFill.scale.x = vis.hpBarWidth * ratio;
        vis.hpFill.position.x = -vis.hpBarWidth * (1 - ratio) * 0.5;
      } else {
        vis.hpGroup.visible = false;
      }
    }
  }

  private createEnemyVisual(e: EnemyEntity): EnemyVisual {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);
    const disposables: THREE.Material[] = [];

    let hpY = 1.25;
    let hpBarWidth = 0.85;
    let wardenRing: THREE.Mesh | undefined;
    let nestCoreMat: THREE.MeshStandardMaterial | undefined;

    if (e.kind === 'nest') {
      hpY = 2.15;
      hpBarWidth = 1.5;

      // Obsidian corruption base mound
      const mound = new THREE.Mesh(this.assets.unitCyl, this.assets.obsidianMat);
      mound.scale.set(1.15, 0.32, 1.15);
      mound.position.y = 0.16;
      mound.castShadow = true;
      mound.receiveShadow = true;
      bodyGroup.add(mound);

      nestCoreMat = new THREE.MeshStandardMaterial({
        color: 0xf43f5e,
        emissive: 0xe11d48,
        emissiveIntensity: 1.4,
        roughness: 0.22,
      });
      disposables.push(nestCoreMat);

      // Central crystalline spire + 6 radial jagged spikes
      const centerSpike = new THREE.Mesh(this.assets.spikeCone, nestCoreMat);
      centerSpike.scale.set(1.45, 1.35, 1.45);
      centerSpike.position.y = 0.95;
      centerSpike.castShadow = true;
      bodyGroup.add(centerSpike);

      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const spike = new THREE.Mesh(
          this.assets.spikeCone,
          i % 2 === 0 ? nestCoreMat : this.assets.obsidianMat
        );
        const s = i % 2 === 0 ? 1.05 : 0.9;
        spike.scale.set(s, s, s);
        spike.position.set(Math.cos(angle) * 0.62, 0.58, Math.sin(angle) * 0.62);
        spike.rotation.z = -Math.cos(angle) * 0.48;
        spike.rotation.x = Math.sin(angle) * 0.48;
        spike.castShadow = true;
        bodyGroup.add(spike);
      }
    } else if (e.kind === 'mite') {
      hpY = 1.05;
      hpBarWidth = 0.72;
      bodyGroup.position.y = 0.34;

      const shell = new THREE.Mesh(this.assets.octGeo, this.assets.obsidianMat);
      shell.scale.set(0.32, 0.22, 0.4);
      shell.castShadow = true;
      bodyGroup.add(shell);

      const eye = new THREE.Mesh(this.assets.octGeo, this.assets.crimsonGlowMat);
      eye.scale.set(0.16, 0.14, 0.18);
      eye.position.set(0, 0.05, 0.26);
      bodyGroup.add(eye);

      for (const sx of [-0.26, 0.26]) {
        const prong = new THREE.Mesh(this.assets.unitBox, this.assets.crimsonGlowMat);
        prong.scale.set(0.08, 0.08, 0.36);
        prong.position.set(sx, -0.04, 0.14);
        prong.rotation.y = sx < 0 ? 0.28 : -0.28;
        bodyGroup.add(prong);
      }
    } else if (e.kind === 'stalker') {
      hpY = 1.5;
      hpBarWidth = 0.95;
      bodyGroup.position.y = 0.62;

      const hull = new THREE.Mesh(this.assets.octGeo, this.assets.obsidianMat);
      hull.scale.set(0.36, 0.28, 0.68);
      hull.castShadow = true;
      bodyGroup.add(hull);

      const core = new THREE.Mesh(this.assets.octGeo, this.assets.stalkerGlowMat);
      core.scale.set(0.22, 0.22, 0.34);
      core.position.set(0, 0.08, 0.15);
      bodyGroup.add(core);

      // Swept predatory blade wings
      for (const sx of [-1, 1]) {
        const wing = new THREE.Mesh(this.assets.unitBox, this.assets.stalkerGlowMat);
        wing.scale.set(0.54, 0.06, 0.22);
        wing.position.set(sx * 0.42, 0.04, -0.08);
        wing.rotation.y = sx * -0.42;
        wing.rotation.z = sx * 0.18;
        wing.castShadow = true;
        bodyGroup.add(wing);
      }
    } else {
      // Warden (Tier 3 juggernaut)
      hpY = 2.15;
      hpBarWidth = 1.35;
      bodyGroup.position.y = 0.95;

      const monolith = new THREE.Mesh(this.assets.octGeo, this.assets.obsidianMat);
      monolith.scale.set(0.56, 0.85, 0.56);
      monolith.castShadow = true;
      bodyGroup.add(monolith);

      const heart = new THREE.Mesh(this.assets.octGeo, this.assets.wardenGlowMat);
      heart.scale.setScalar(0.34);
      heart.position.set(0, 0.1, 0.28);
      bodyGroup.add(heart);

      for (const sx of [-0.62, 0.62]) {
        const shield = new THREE.Mesh(this.assets.unitBox, this.assets.obsidianMat);
        shield.scale.set(0.22, 0.92, 0.58);
        shield.position.set(sx, 0.06, 0.08);
        shield.castShadow = true;
        bodyGroup.add(shield);

        const edge = new THREE.Mesh(this.assets.unitBox, this.assets.wardenGlowMat);
        edge.scale.set(0.07, 0.82, 0.12);
        edge.position.set(sx * 1.12, 0.06, 0.34);
        bodyGroup.add(edge);
      }

      wardenRing = new THREE.Mesh(this.assets.ringFlat, this.assets.wardenGlowMat);
      wardenRing.scale.setScalar(1.85);
      bodyGroup.add(wardenRing);
    }

    // Floating 3D health bar
    const hpGroup = new THREE.Group();
    hpGroup.position.set(0, hpY, 0);
    hpGroup.rotation.x = -0.65;
    hpGroup.visible = false;

    const hpBg = new THREE.Mesh(this.assets.unitBox, this.assets.hpBgMat);
    hpBg.scale.set(hpBarWidth + 0.06, 0.13, 0.03);
    hpGroup.add(hpBg);

    const hpFill = new THREE.Mesh(this.assets.unitBox, this.assets.hpFillMat);
    hpFill.scale.set(hpBarWidth, 0.09, 0.04);
    hpFill.position.z = 0.01;
    hpGroup.add(hpFill);

    root.add(hpGroup);

    return {
      id: e.id,
      kind: e.kind,
      root,
      bodyGroup,
      wardenRing,
      nestCoreMat,
      hpGroup,
      hpFill,
      hpBarWidth,
      prevX: e.x,
      prevZ: e.z,
      facing: 0,
      disposables,
    };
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
      const wave = (elapsedSec * 1.4 + ping.id * 0.3) % 1;
      vis.ringMesh.scale.setScalar(1 + wave * 2.2);
      vis.ringMat.opacity = (1 - wave) * 0.75 * fade;
      vis.pillarMat.opacity = (0.28 + Math.sin(elapsedSec * 5) * 0.06) * fade;

      vis.diamondMesh.position.y = 2.15 + Math.sin(elapsedSec * 4 + ping.id) * 0.16;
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
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: c,
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const markerMat = new THREE.MeshBasicMaterial({
      color: c.clone().lerp(new THREE.Color(0xffffff), 0.35),
    });

    const pillar = new THREE.Mesh(this.assets.pingPillarGeo, pillarMat);
    pillar.position.y = 4.25;
    root.add(pillar);

    const ringMesh = new THREE.Mesh(this.assets.ringFlat, ringMat);
    ringMesh.position.y = 0.06;
    root.add(ringMesh);

    const diamondMesh = new THREE.Mesh(this.assets.octGeo, markerMat);
    diamondMesh.scale.set(0.24, 0.38, 0.24);
    diamondMesh.position.y = 2.15;
    root.add(diamondMesh);

    return {
      id: ping.id,
      colorHex: ping.color,
      root,
      ringMesh,
      diamondMesh,
      pillarMat,
      ringMat,
      disposables: [pillarMat, ringMat, markerMat],
    };
  }

  private spawnSimEventVfx(ev: SimEvent, state: WorldState): void {
    const root = new THREE.Group();
    const color = new THREE.Color(ev.color || '#38bdf8');
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const y0 = terrainHeightAt(state, ev.x, ev.z);
    const particles: ParticlePiece[] = [];
    let maxLife = 0.35;
    let baseThickness = 0.06;
    let beamMesh: THREE.Mesh | undefined;
    let ringMesh: THREE.Mesh | undefined;
    let coreSphere: THREE.Mesh | undefined;

    switch (ev.kind) {
      case 'laser':
      case 'turret_bolt': {
        const tx = ev.tx ?? ev.x;
        const tz = ev.tz ?? ev.z;
        const y1 = terrainHeightAt(state, tx, tz);
        const startY = y0 + (ev.kind === 'laser' ? 1.02 : 0.92);
        const endY = y1 + 0.58;
        baseThickness = ev.kind === 'turret_bolt' ? 0.075 : 0.055;
        maxLife = ev.kind === 'turret_bolt' ? 0.22 : 0.18;

        beamMesh = new THREE.Mesh(this.assets.unitCyl, mat);
        orientBeamBetween(
          beamMesh,
          ev.x,
          startY,
          ev.z,
          tx,
          endY,
          tz,
          baseThickness,
          this.scratchDir
        );
        root.add(beamMesh);

        coreSphere = new THREE.Mesh(this.assets.sphereGeo, mat);
        coreSphere.position.set(tx, endY, tz);
        coreSphere.scale.setScalar(0.22);
        root.add(coreSphere);
        break;
      }

      case 'weld': {
        maxLife = 0.45;
        root.position.set(ev.x, y0 + 0.08, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringFlat, mat);
        root.add(ringMesh);

        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          const pMesh = new THREE.Mesh(this.assets.unitBox, mat);
          pMesh.scale.setScalar(0.11);
          pMesh.position.set(0, 0.2, 0);
          root.add(pMesh);
          particles.push({
            mesh: pMesh,
            vx: Math.cos(a) * 2.1,
            vy: 2.6 + (i % 2) * 0.8,
            vz: Math.sin(a) * 2.1,
          });
        }
        break;
      }

      case 'harvest': {
        maxLife = 0.52;
        root.position.set(ev.x, y0 + 0.12, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringFlat, mat);
        root.add(ringMesh);

        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + 0.3;
          const shard = new THREE.Mesh(this.assets.octGeo, mat);
          shard.scale.setScalar(0.14);
          shard.position.set(0, 0.25, 0);
          root.add(shard);
          particles.push({
            mesh: shard,
            vx: Math.cos(a) * 2.4,
            vy: 3.4 + (i % 3) * 0.6,
            vz: Math.sin(a) * 2.4,
          });
        }
        break;
      }

      case 'explosion': {
        maxLife = 0.56;
        root.position.set(ev.x, y0 + 0.1, ev.z);

        coreSphere = new THREE.Mesh(this.assets.sphereGeo, mat);
        coreSphere.position.y = 0.38;
        coreSphere.scale.setScalar(0.35);
        root.add(coreSphere);

        ringMesh = new THREE.Mesh(this.assets.ringFlat, mat);
        root.add(ringMesh);

        for (let i = 0; i < 7; i++) {
          const a = (i / 7) * Math.PI * 2;
          const debris = new THREE.Mesh(this.assets.unitBox, mat);
          debris.scale.setScalar(0.16);
          debris.position.set(0, 0.35, 0);
          root.add(debris);
          particles.push({
            mesh: debris,
            vx: Math.cos(a) * 3.8,
            vy: 3.8 + (i % 3) * 0.9,
            vz: Math.sin(a) * 3.8,
          });
        }
        break;
      }

      default: {
        // Milestone / Wave Start celebratory shockwave ring
        maxLife = 0.85;
        root.position.set(ev.x, y0 + 0.12, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringFlat, mat);
        root.add(ringMesh);
        break;
      }
    }

    this.eventsLayer.add(root);
    this.activeVfx.push({
      kind: ev.kind,
      root,
      mat,
      age: 0,
      maxLife,
      baseThickness,
      beamMesh,
      ringMesh,
      coreSphere,
      particles,
    });
  }

  private updateActiveSimVfx(dt: number): void {
    for (let i = this.activeVfx.length - 1; i >= 0; i--) {
      const fx = this.activeVfx[i];
      fx.age += dt;
      if (fx.age >= fx.maxLife) {
        this.eventsLayer.remove(fx.root);
        fx.mat.dispose();
        this.activeVfx.splice(i, 1);
        continue;
      }

      const t = fx.age / fx.maxLife;
      fx.mat.opacity = Math.max(0, 1 - t * t);

      if (fx.beamMesh) {
        const w = fx.baseThickness * Math.max(0.05, 1 - t);
        fx.beamMesh.scale.x = w;
        fx.beamMesh.scale.z = w;
      }
      if (fx.ringMesh) {
        const maxScale =
          fx.kind === 'explosion' ? 4.2 : fx.kind === 'weld' ? 2.6 : 6.5;
        fx.ringMesh.scale.setScalar(0.6 + t * maxScale);
      }
      if (fx.coreSphere) {
        const s =
          fx.kind === 'explosion'
            ? 0.35 + Math.sin(t * Math.PI) * 1.45
            : 0.25 * (1 - t * 0.6);
        fx.coreSphere.scale.setScalar(s);
      }
      for (const p of fx.particles) {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vy -= 9.5 * dt;
        p.mesh.rotation.x += 6 * dt;
        p.mesh.rotation.y += 5 * dt;
      }
    }
  }

  private collectLandmarkLabels(state: WorldState, labels: WorldLabelItem[]): void {
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-core-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 4.15,
          worldZ: b.z + b.h * 0.5,
          text: 'Anchor Core',
          color: '#38bdf8',
        });
      } else if (b.type === 'outpost_alpha') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-outpost-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 3.95,
          worldZ: b.z + b.h * 0.5,
          text: state.outpostReclaimed
            ? 'Outpost Alpha [Online]'
            : 'Outpost Alpha [Offline]',
          color: state.outpostReclaimed ? '#38bdf8' : '#f59e0b',
        });
      } else if (b.type === 'orbital_spire') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-spire-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 5.75,
          worldZ: b.z + b.h * 0.5,
          text: state.spireCompleted ? 'Orbital Spire [Online]' : 'Orbital Spire',
          color: state.spireCompleted ? '#34d399' : '#fde047',
        });
      }
    }
  }
}
