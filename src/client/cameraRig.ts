import * as THREE from 'three';
import {
  ELEVATION_HEIGHT,
  MAP_SIZE,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
} from '../shared/constants.ts';
import type { WorldState } from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';

const PIONEER_PITCH = (48 * Math.PI) / 180;
const ARCHITECT_PITCH = (80 * Math.PI) / 180;

// Ultra-telephoto near-orthographic focal distances (FOV 12° Pioneer / 16° Architect) eliminate
// close-up perspective pitch/yaw shear across the viewport while keeping identical zoom magnification!
const PIONEER_DEFAULT_DIST = 96;
const PIONEER_MIN_DIST = 52;
const PIONEER_MAX_DIST = 176;

const ARCHITECT_DEFAULT_DIST = 134;
const ARCHITECT_MIN_DIST = 58;
const ARCHITECT_MAX_DIST = 258;

const PIONEER_FOV = 12;
const ARCHITECT_FOV = 16;

export class CameraRig {
  camera: THREE.PerspectiveCamera;
  mode: 'pioneer' | 'architect';

  private targetX: number;
  private targetY: number;
  private targetZ: number;

  private currentX: number;
  private currentY: number;
  private currentZ: number;

  private pioneerDist: number;
  private architectDist: number;
  private currentDist: number;
  private currentPitch: number;

  private readonly raycaster: THREE.Raycaster;
  private readonly ndcVec: THREE.Vector2;

  constructor(aspect: number) {
    const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 16 / 9;
    this.camera = new THREE.PerspectiveCamera(PIONEER_FOV, safeAspect, 4, 900);
    this.mode = 'pioneer';

    // Default focus near starter landing clearing in 160x160 world
    this.targetX = STARTER_SPAWN_X;
    this.targetY = 0;
    this.targetZ = STARTER_SPAWN_Z - 2;

    this.currentX = this.targetX;
    this.currentY = this.targetY;
    this.currentZ = this.targetZ;

    this.pioneerDist = PIONEER_DEFAULT_DIST;
    this.architectDist = ARCHITECT_DEFAULT_DIST;
    this.currentDist = PIONEER_DEFAULT_DIST;
    this.currentPitch = PIONEER_PITCH;

    this.raycaster = new THREE.Raycaster();
    this.ndcVec = new THREE.Vector2();

    this.applyCameraTransform();
  }

  resize(aspect: number): void {
    const safeAspect = Number.isFinite(aspect) && aspect > 0.05 ? aspect : 16 / 9;
    this.camera.aspect = safeAspect;
    this.camera.updateProjectionMatrix();
  }

  setMode(mode: 'pioneer' | 'architect'): void {
    this.mode = mode;
  }

  getFocus(): { x: number; z: number } {
    return { x: this.currentX, z: this.currentZ };
  }

  getCurrentPitch(): number {
    return this.currentPitch;
  }

  zoomBy(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;

    // Normalize both raw WheelEvent.deltaY (~100) and pre-scaled step deltas (~1..4) for ultra-telephoto distances
    const abs = Math.abs(delta);
    const scaled = abs > 15 ? delta * 0.12 : abs <= 1.2 ? delta * 8.2 : delta * 3.4;
    const step = THREE.MathUtils.clamp(scaled, -34, 34);

    if (this.mode === 'pioneer') {
      this.pioneerDist = THREE.MathUtils.clamp(
        this.pioneerDist + step,
        PIONEER_MIN_DIST,
        PIONEER_MAX_DIST
      );
    } else {
      this.architectDist = THREE.MathUtils.clamp(
        this.architectDist + step,
        ARCHITECT_MIN_DIST,
        ARCHITECT_MAX_DIST
      );
    }
  }

  panArchitect(dx: number, dz: number, dt: number): void {
    if (this.mode !== 'architect') return;
    if (dx === 0 && dz === 0) return;

    const clampedDt = THREE.MathUtils.clamp(dt, 0, 0.1);
    const panSpeed = 28 + (this.currentDist - ARCHITECT_MIN_DIST) * 0.25;

    this.targetX = THREE.MathUtils.clamp(this.targetX + dx * panSpeed * clampedDt, 0, MAP_SIZE);
    this.targetZ = THREE.MathUtils.clamp(this.targetZ + dz * panSpeed * clampedDt, 0, MAP_SIZE);
  }

  focusOn(x: number, y: number, z: number): void {
    this.targetX = THREE.MathUtils.clamp(x, 0, MAP_SIZE);
    this.targetY = y;
    this.targetZ = THREE.MathUtils.clamp(z, 0, MAP_SIZE);

    this.currentX = this.targetX;
    this.currentY = this.targetY;
    this.currentZ = this.targetZ;

    this.applyCameraTransform();
  }

  update(dt: number, followX: number, followY: number, followZ: number): void {
    const clampedDt = THREE.MathUtils.clamp(dt, 0, 0.1);

    if (this.mode === 'pioneer') {
      this.targetX = THREE.MathUtils.clamp(followX, 0, MAP_SIZE);
      this.targetY = followY;
      this.targetZ = THREE.MathUtils.clamp(followZ, 0, MAP_SIZE);
    }

    const posAlpha = 1 - Math.exp(-10.5 * clampedDt);
    const rigAlpha = 1 - Math.exp(-8.5 * clampedDt);

    this.currentX += (this.targetX - this.currentX) * posAlpha;
    this.currentY += (this.targetY - this.currentY) * posAlpha;
    this.currentZ += (this.targetZ - this.currentZ) * posAlpha;

    const desiredPitch = this.mode === 'pioneer' ? PIONEER_PITCH : ARCHITECT_PITCH;
    const desiredDist = this.mode === 'pioneer' ? this.pioneerDist : this.architectDist;
    const desiredFov = this.mode === 'pioneer' ? PIONEER_FOV : ARCHITECT_FOV;

    this.currentPitch += (desiredPitch - this.currentPitch) * rigAlpha;
    this.currentDist += (desiredDist - this.currentDist) * rigAlpha;

    const nextFov = this.camera.fov + (desiredFov - this.camera.fov) * rigAlpha;
    if (Math.abs(nextFov - this.camera.fov) > 0.005) {
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }

    this.applyCameraTransform();
  }

  screenToWorldOnTerrain(
    ndcX: number,
    ndcY: number,
    state: WorldState
  ): { x: number; y: number; z: number; tileX: number; tileZ: number } | null {
    this.ndcVec.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.ndcVec, this.camera);

    const origin = this.raycaster.ray.origin;
    const dir = this.raycaster.ray.direction;

    if (dir.y >= -1e-4) {
      return null;
    }

    // Intersect ray with vertical bounding slab spanning all 3 elevation tiers
    const maxSlabY = ELEVATION_HEIGHT * 2 + 0.6;
    const minSlabY = -0.6;

    const tEnter = Math.max(0, (maxSlabY - origin.y) / dir.y);
    const tExit = (minSlabY - origin.y) / dir.y;
    if (tExit < 0 || tExit < tEnter) {
      return null;
    }

    const steps = 64;
    const stepT = (tExit - tEnter) / steps;

    let prevT = tEnter;
    let hitLo = tEnter;
    let hitHi = tExit;
    let foundCrossing = false;

    for (let i = 0; i <= steps; i++) {
      const t = tEnter + i * stepT;
      const rx = origin.x + dir.x * t;
      const ry = origin.y + dir.y * t;
      const rz = origin.z + dir.z * t;
      const groundY = terrainHeightAt(state, rx, rz);

      if (ry <= groundY) {
        hitLo = prevT;
        hitHi = t;
        foundCrossing = true;
        break;
      }
      prevT = t;
    }

    let finalT: number;
    if (foundCrossing) {
      for (let iter = 0; iter < 8; iter++) {
        const mid = 0.5 * (hitLo + hitHi);
        const mx = origin.x + dir.x * mid;
        const my = origin.y + dir.y * mid;
        const mz = origin.z + dir.z * mid;
        if (my <= terrainHeightAt(state, mx, mz)) {
          hitHi = mid;
        } else {
          hitLo = mid;
        }
      }
      finalT = hitHi;
    } else {
      // Fallback intersection against base plane y = 0
      finalT = -origin.y / dir.y;
      if (finalT < 0) return null;
    }

    const worldX = origin.x + dir.x * finalT;
    const worldZ = origin.z + dir.z * finalT;

    // Reject extreme out-of-sector horizon rays
    if (
      worldX < -24 ||
      worldX > MAP_SIZE + 24 ||
      worldZ < -24 ||
      worldZ > MAP_SIZE + 24
    ) {
      return null;
    }

    const worldY = terrainHeightAt(state, worldX, worldZ);
    const tileX = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(worldX)));
    const tileZ = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(worldZ)));

    return {
      x: worldX,
      y: worldY,
      z: worldZ,
      tileX,
      tileZ,
    };
  }

  private applyCameraTransform(): void {
    // yaw = 0 keeps North (-Z) strictly UP on screen and East (+X) strictly RIGHT
    const horizDist = Math.cos(this.currentPitch) * this.currentDist;
    const vertDist = Math.sin(this.currentPitch) * this.currentDist;

    this.camera.position.set(
      this.currentX,
      this.currentY + vertDist,
      this.currentZ + horizDist
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.currentX, this.currentY, this.currentZ);
    this.camera.updateMatrixWorld();
  }
}
