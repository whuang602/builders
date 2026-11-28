import {
  CORE_POWER_RADIUS,
  ELEVATION_HEIGHT,
  inBounds,
  MAP_SIZE,
  OUTPOST_POWER_RADIUS,
  PYLON_POWER_RADIUS,
  tileIdx,
} from '../../shared/constants.ts';
import type { WorldState } from '../../shared/types.ts';

const RADAR_CSS_SIZE = 164;

interface DebugCameraLike {
  position: { x: number; y: number; z: number };
  fov: number;
  aspect: number;
}

interface AnchorworksWindowHook {
  __ANCHORWORKS__?: {
    net?: { playerId?: string };
    cameraRig?: {
      camera?: DebugCameraLike;
      mode?: 'pioneer' | 'architect';
    };
  };
}

function computeTerrainSig(state: WorldState): string {
  const len = state.elevations.length;
  if (len === 0) return '';

  let hash = 2166136261;
  // Always include index 0 and stride with prime step 7 across all 25,600 tiles (160x160)
  for (let i = 0; i < len; i += 7) {
    const elev = state.elevations[i] ?? 0;
    const ramp = state.ramps[i] ?? 0;
    const res = state.resources[i];
    const resCode =
      res === 'ferrium' ? 1 : res === 'quartz' ? 2 : res === 'vita_patch' ? 3 : 0;
    hash ^= (elev << 4) | (ramp << 2) | resCode;
    hash = Math.imul(hash, 16777619);
  }
  return `${len}:${state.elevations[0] ?? 0}:${hash >>> 0}`;
}

export class TacticalMinimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bgCanvas: HTMLCanvasElement;
  private readonly auraCanvas: HTMLCanvasElement;
  private readonly auraCtx: CanvasRenderingContext2D;

  private currentDpr = 0;
  private lastTerrainSig = '';
  private elapsed = 0;
  private renderAccum = 0;
  private isDragging = false;
  private readonly onNavigate: (worldX: number, worldZ: number) => void;

  constructor(onNavigate: (worldX: number, worldZ: number) => void) {
    const el = document.getElementById('minimap-canvas') as HTMLCanvasElement | null;
    if (!el) throw new Error('Missing #minimap-canvas');
    this.canvas = el;
    const ctx = el.getContext('2d');
    if (!ctx) throw new Error('Failed to create 2D context for minimap');
    this.ctx = ctx;

    this.bgCanvas = document.createElement('canvas');
    this.auraCanvas = document.createElement('canvas');
    const actx = this.auraCanvas.getContext('2d');
    if (!actx) throw new Error('Failed to create offscreen aura context for minimap');
    this.auraCtx = actx;

    this.onNavigate = onNavigate;
    this.syncHiDpiBuffers();
    this.bindPointer();
  }

  private syncHiDpiBuffers(): void {
    const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
    if (Math.abs(dpr - this.currentDpr) < 0.01) return;

    this.currentDpr = dpr;
    const px = Math.round(RADAR_CSS_SIZE * dpr);
    this.canvas.width = px;
    this.canvas.height = px;
    this.bgCanvas.width = px;
    this.bgCanvas.height = px;
    this.auraCanvas.width = px;
    this.auraCanvas.height = px;
    this.lastTerrainSig = '';
  }

  private bindPointer(): void {
    const jumpFromEvent = (e: PointerEvent): void => {
      const rect = this.canvas.getBoundingClientRect();
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const nz = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      this.onNavigate(nx * MAP_SIZE, nz * MAP_SIZE);
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.isDragging = true;
      this.canvas.setPointerCapture(e.pointerId);
      jumpFromEvent(e);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      jumpFromEvent(e);
    });
    this.canvas.addEventListener('pointerup', () => {
      this.isDragging = false;
    });
  }

  private buildStaticBg(state: WorldState): void {
    const pxSize = this.bgCanvas.width;
    const dpr = this.currentDpr || 1;
    const bctx = this.bgCanvas.getContext('2d')!;
    const img = bctx.createImageData(pxSize, pxSize);
    const data = img.data;

    // 1. HiDPI Factorio Radar Cartography Base Terrain Pixels (160x160 world)
    for (let py = 0; py < pxSize; py++) {
      const tz = Math.min(MAP_SIZE - 1, Math.floor((py / pxSize) * MAP_SIZE));
      for (let px = 0; px < pxSize; px++) {
        const tx = Math.min(MAP_SIZE - 1, Math.floor((px / pxSize) * MAP_SIZE));
        const idx = tileIdx(tx, tz);
        const elev = state.elevations[idx];
        const ramp = state.ramps[idx];

        // elev 0: warm dark industrial earth (38, 33, 27)
        // elev 1: weathered canyon ochre-slate (58, 48, 38)
        // elev 2: high crater rim basalt (78, 70, 62)
        let r = 38;
        let g = 33;
        let b = 27;
        if (elev === 1) {
          r = 58;
          g = 48;
          b = 38;
        } else if (elev === 2) {
          r = 78;
          g = 70;
          b = 62;
        }

        if (ramp === 1) {
          // Striped graded ramp pass pattern in pixel space
          const period = Math.max(4, Math.round(4 * dpr));
          const stripe = (px + py) % period < Math.max(2, Math.round(2 * dpr));
          if (stripe) {
            r = 128;
            g = 99;
            b = 54;
          } else {
            r = 68;
            g = 57;
            b = 45;
          }
        }

        const p = (py * pxSize + px) * 4;
        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        data[p + 3] = 255;
      }
    }
    bctx.putImageData(img, 0, 0);

    // Switch to logical 164x164 vector coordinates scaled by dpr for razor-sharp cartography
    bctx.save();
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const scale = RADAR_CSS_SIZE / MAP_SIZE;

    // 2. Factorio Chunk & Sub-Sector Grid Lines (major every 32 tiles, minor every 16 tiles)
    for (let g = 16; g < MAP_SIZE; g += 16) {
      const pos = g * scale;
      const isMajor = g % 32 === 0;
      bctx.strokeStyle = isMajor ? 'rgba(217, 169, 98, 0.11)' : 'rgba(217, 169, 98, 0.045)';
      bctx.lineWidth = isMajor ? 0.7 : 0.5;
      bctx.beginPath();
      bctx.moveTo(pos, 0);
      bctx.lineTo(pos, RADAR_CSS_SIZE);
      bctx.moveTo(0, pos);
      bctx.lineTo(RADAR_CSS_SIZE, pos);
      bctx.stroke();
    }

    // 3. Crisp NW Sunlit Cliff-Rim Highlights & SE Cliff Drop-Shadows (Jumpable Ledges Read Immediately!)
    for (let tz = 0; tz < MAP_SIZE; tz++) {
      for (let tx = 0; tx < MAP_SIZE; tx++) {
        const idx = tileIdx(tx, tz);
        if (state.ramps[idx] === 1) continue;
        const elev = state.elevations[idx];
        const x0 = tx * scale;
        const z0 = tz * scale;
        const x1 = (tx + 1) * scale;
        const z1 = (tz + 1) * scale;

        // North edge sunlit highlight if higher than North neighbor
        if (tz > 0) {
          const nIdx = tileIdx(tx, tz - 1);
          const diffN = elev - state.elevations[nIdx];
          if (diffN > 0 && state.ramps[nIdx] !== 1) {
            bctx.strokeStyle =
              diffN > 1 ? 'rgba(252, 224, 168, 0.65)' : 'rgba(245, 208, 142, 0.45)';
            bctx.lineWidth = diffN > 1 ? 1.2 : 0.9;
            bctx.beginPath();
            bctx.moveTo(x0, z0);
            bctx.lineTo(x1, z0);
            bctx.stroke();
          }
        }

        // West edge sunlit highlight if higher than West neighbor
        if (tx > 0) {
          const wIdx = tileIdx(tx - 1, tz);
          const diffW = elev - state.elevations[wIdx];
          if (diffW > 0 && state.ramps[wIdx] !== 1) {
            bctx.strokeStyle =
              diffW > 1 ? 'rgba(252, 224, 168, 0.62)' : 'rgba(245, 208, 142, 0.45)';
            bctx.lineWidth = diffW > 1 ? 1.15 : 0.85;
            bctx.beginPath();
            bctx.moveTo(x0, z0);
            bctx.lineTo(x0, z1);
            bctx.stroke();
          }
        }

        // South edge cliff drop-shadow if higher than South neighbor
        if (tz < MAP_SIZE - 1) {
          const sIdx = tileIdx(tx, tz + 1);
          const diffS = elev - state.elevations[sIdx];
          if (diffS > 0 && state.ramps[sIdx] !== 1) {
            bctx.strokeStyle = diffS > 1 ? 'rgba(6, 7, 10, 0.86)' : 'rgba(8, 9, 12, 0.72)';
            bctx.lineWidth = diffS > 1 ? 1.75 : 1.3;
            bctx.beginPath();
            bctx.moveTo(x0, z1 + 0.35);
            bctx.lineTo(x1, z1 + 0.35);
            bctx.stroke();
          }
        }

        // East edge cliff drop-shadow if higher than East neighbor
        if (tx < MAP_SIZE - 1) {
          const eIdx = tileIdx(tx + 1, tz);
          const diffE = elev - state.elevations[eIdx];
          if (diffE > 0 && state.ramps[eIdx] !== 1) {
            bctx.strokeStyle = diffE > 1 ? 'rgba(6, 7, 10, 0.84)' : 'rgba(8, 9, 12, 0.72)';
            bctx.lineWidth = diffE > 1 ? 1.65 : 1.2;
            bctx.beginPath();
            bctx.moveTo(x1 + 0.35, z0);
            bctx.lineTo(x1 + 0.35, z1);
            bctx.stroke();
          }
        }
      }
    }

    // 4. Warm Amber Ramp Pass Guide Rails along Ramp Boundaries
    bctx.strokeStyle = 'rgba(245, 178, 56, 0.72)';
    bctx.lineWidth = 0.8;
    for (let tz = 0; tz < MAP_SIZE; tz++) {
      for (let tx = 0; tx < MAP_SIZE; tx++) {
        const idx = tileIdx(tx, tz);
        if (state.ramps[idx] !== 1) continue;
        const x0 = tx * scale;
        const z0 = tz * scale;
        const x1 = (tx + 1) * scale;
        const z1 = (tz + 1) * scale;

        if (tx > 0 && state.ramps[tileIdx(tx - 1, tz)] !== 1 && state.elevations[tileIdx(tx - 1, tz)] !== state.elevations[idx]) {
          bctx.beginPath();
          bctx.moveTo(x0, z0);
          bctx.lineTo(x0, z1);
          bctx.stroke();
        }
        if (tx < MAP_SIZE - 1 && state.ramps[tileIdx(tx + 1, tz)] !== 1 && state.elevations[tileIdx(tx + 1, tz)] !== state.elevations[idx]) {
          bctx.beginPath();
          bctx.moveTo(x1, z0);
          bctx.lineTo(x1, z1);
          bctx.stroke();
        }
        if (tz > 0 && state.ramps[tileIdx(tx, tz - 1)] !== 1 && state.elevations[tileIdx(tx, tz - 1)] !== state.elevations[idx]) {
          bctx.beginPath();
          bctx.moveTo(x0, z0);
          bctx.lineTo(x1, z0);
          bctx.stroke();
        }
        if (tz < MAP_SIZE - 1 && state.ramps[tileIdx(tx, tz + 1)] !== 1 && state.elevations[tileIdx(tx, tz + 1)] !== state.elevations[idx]) {
          bctx.beginPath();
          bctx.moveTo(x0, z1);
          bctx.lineTo(x1, z1);
          bctx.stroke();
        }
      }
    }

    // 5. Crisp Factorio Organic Ore Veins & Biomass Patches
    for (let tz = 0; tz < MAP_SIZE; tz++) {
      for (let tx = 0; tx < MAP_SIZE; tx++) {
        const res = state.resources[tileIdx(tx, tz)];
        if (res === 'none') continue;
        const rx = tx * scale;
        const rz = tz * scale;

        if (res === 'ferrium') {
          bctx.fillStyle = '#e07c24'; // Rich copper-amber Ferrium Iron seam
        } else if (res === 'quartz') {
          bctx.fillStyle = '#cbd5e1'; // Pale smoky silicate Quartz vein
        } else {
          bctx.fillStyle = '#34d399'; // Lush green Biomass patch
        }
        bctx.fillRect(rx, rz, scale + 0.25, scale + 0.25);
      }
    }

    bctx.restore();
  }

  private renderPowerCoverage(
    ctx: CanvasRenderingContext2D,
    state: WorldState,
    scale: number,
    dpr: number
  ): void {
    const actx = this.auraCtx;
    actx.setTransform(1, 0, 0, 1, 0, 0);
    actx.clearRect(0, 0, this.auraCanvas.width, this.auraCanvas.height);
    actx.setTransform(dpr, 0, 0, dpr, 0, 0);
    actx.fillStyle = '#f59e0b';

    const poweredCircles: Array<{ cx: number; cz: number; r: number }> = [];

    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') {
        poweredCircles.push({
          cx: (b.x + b.w * 0.5) * scale,
          cz: (b.z + b.h * 0.5) * scale,
          r: CORE_POWER_RADIUS * scale,
        });
      } else if (b.type === 'outpost_alpha' && b.powered && state.outpostReclaimed) {
        poweredCircles.push({
          cx: (b.x + b.w * 0.5) * scale,
          cz: (b.z + b.h * 0.5) * scale,
          r: OUTPOST_POWER_RADIUS * scale,
        });
      } else if (b.type === 'orbital_spire' && b.powered) {
        poweredCircles.push({
          cx: (b.x + b.w * 0.5) * scale,
          cz: (b.z + b.h * 0.5) * scale,
          r: 5.5 * scale,
        });
      } else if (b.type === 'relay_pylon' && b.powered) {
        poweredCircles.push({
          cx: (b.x + 0.5) * scale,
          cz: (b.z + 0.5) * scale,
          r: PYLON_POWER_RADIUS * scale,
        });
      }
    }

    if (poweredCircles.length === 0) return;

    for (const c of poweredCircles) {
      actx.beginPath();
      actx.arc(c.cx, c.cz, c.r, 0, Math.PI * 2);
      actx.fill();
    }

    // Uniform non-stacking warm copper-amber coverage tint
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.1;
    ctx.drawImage(this.auraCanvas, 0, 0);
    ctx.restore();

    // Subtle coverage boundary rings
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.2)';
    ctx.lineWidth = 0.65;
    for (const c of poweredCircles) {
      ctx.beginPath();
      ctx.arc(c.cx, c.cz, c.r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private renderCameraFrustum(
    ctx: CanvasRenderingContext2D,
    state: WorldState,
    camFocusX: number,
    camFocusZ: number,
    scale: number,
    cam: DebugCameraLike | undefined
  ): void {
    let xTopLeft: number;
    let xTopRight: number;
    let zTop: number;
    let xBotLeft: number;
    let xBotRight: number;
    let zBot: number;

    if (cam && Number.isFinite(cam.position.y) && Number.isFinite(cam.fov)) {
      const fx = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(camFocusX)));
      const fz = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(camFocusZ)));
      const focusY =
        state.elevations.length > 0
          ? state.elevations[tileIdx(fx, fz)] * ELEVATION_HEIGHT
          : 0;

      const vertDist = Math.max(5, cam.position.y - focusY);
      const horizDist = Math.max(0.2, cam.position.z - camFocusZ);
      const pitch = Math.atan2(vertDist, horizDist);
      const halfFov = ((cam.fov * Math.PI) / 180) * 0.5;
      const tanHalf = Math.tan(halfFov);
      const aspect = Math.max(0.5, Math.min(3.5, cam.aspect || 16 / 9));

      const sinP = Math.sin(pitch);
      const cosP = Math.cos(pitch);

      // Intersect top & bottom viewport planes with ground plane y = focusY (telephoto 24°/26° distances up to 158m)
      const ryTop = Math.max(0.18, sinP - cosP * tanHalf);
      const tTop = Math.min(265, vertDist / ryTop);
      const rzTop = -cosP - sinP * tanHalf;
      const worldZTop = cam.position.z + rzTop * tTop;
      const halfWTop = tanHalf * aspect * tTop;

      const ryBot = Math.max(0.22, sinP + cosP * tanHalf);
      const tBot = Math.min(230, vertDist / ryBot);
      const rzBot = -cosP + sinP * tanHalf;
      const worldZBot = cam.position.z + rzBot * tBot;
      const halfWBot = tanHalf * aspect * tBot;

      xTopLeft = (camFocusX - halfWTop) * scale;
      xTopRight = (camFocusX + halfWTop) * scale;
      zTop = worldZTop * scale;
      xBotLeft = (camFocusX - halfWBot) * scale;
      xBotRight = (camFocusX + halfWBot) * scale;
      zBot = worldZBot * scale;
    } else {
      // Exact telephoto FOV = 24° (dist = 48m, pitch = 48°, 16:9) fallback trapezoid
      xTopLeft = (camFocusX - 22.9) * scale;
      xTopRight = (camFocusX + 22.9) * scale;
      zTop = (camFocusZ - 17.0) * scale;
      xBotLeft = (camFocusX - 15.6) * scale;
      xBotRight = (camFocusX + 15.6) * scale;
      zBot = (camFocusZ + 11.5) * scale;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0.5, 0.5, RADAR_CSS_SIZE - 1, RADAR_CSS_SIZE - 1);
    ctx.clip();

    // Crisp Factorio warm amber-ivory camera frustum trapezoid
    ctx.fillStyle = 'rgba(251, 191, 36, 0.045)';
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.78)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xTopLeft, zTop);
    ctx.lineTo(xTopRight, zTop);
    ctx.lineTo(xBotRight, zBot);
    ctx.lineTo(xBotLeft, zBot);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crisp corner vertex pips
    ctx.fillStyle = '#fef3c7';
    const corners: ReadonlyArray<readonly [number, number]> = [
      [xTopLeft, zTop],
      [xTopRight, zTop],
      [xBotRight, zBot],
      [xBotLeft, zBot],
    ];
    for (const [vx, vz] of corners) {
      ctx.fillRect(vx - 1, vz - 1, 2, 2);
    }

    // Center focus reticle cross
    const cx = camFocusX * scale;
    const cz = camFocusZ * scale;
    ctx.strokeStyle = 'rgba(254, 243, 199, 0.65)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(cx - 2.5, cz);
    ctx.lineTo(cx + 2.5, cz);
    ctx.moveTo(cx, cz - 2.5);
    ctx.lineTo(cx, cz + 2.5);
    ctx.stroke();

    ctx.restore();
  }

  update(dt: number, state: WorldState, camFocusX: number, camFocusZ: number): void {
    this.elapsed += dt;
    this.renderAccum += dt;
    this.syncHiDpiBuffers();

    const terrainSig = computeTerrainSig(state);
    const needBgRebuild = terrainSig !== '' && terrainSig !== this.lastTerrainSig;

    if (this.renderAccum < 0.032 && !needBgRebuild) return;
    this.renderAccum = 0;

    if (needBgRebuild && inBounds(0, 0)) {
      this.lastTerrainSig = terrainSig;
      this.buildStaticBg(state);
    }

    const dpr = this.currentDpr || 1;
    const scale = RADAR_CSS_SIZE / MAP_SIZE;
    const ctx = this.ctx;

    // Blit HiDPI static terrain relief buffer 1:1
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.bgCanvas, 0, 0);

    // Switch to logical 164x164 vector space scaled by native devicePixelRatio
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Subtle Warm Amber Power-Coverage Tint
    this.renderPowerCoverage(ctx, state, scale, dpr);

    // 2. Power & Zipline Pole Cables
    for (const link of state.pylonLinks) {
      const ax = link.ax * scale;
      const az = link.az * scale;
      const bx = link.bx * scale;
      const bz = link.bz * scale;

      if (link.powered) {
        ctx.strokeStyle = 'rgba(217, 149, 48, 0.34)';
        ctx.lineWidth = 2.3;
        ctx.beginPath();
        ctx.moveTo(ax, az);
        ctx.lineTo(bx, bz);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(251, 191, 36, 0.9)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(ax, az);
        ctx.lineTo(bx, bz);
        ctx.stroke();
      } else {
        ctx.save();
        ctx.setLineDash([2.2, 2.2]);
        ctx.strokeStyle = 'rgba(180, 166, 142, 0.45)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(ax, az);
        ctx.lineTo(bx, bz);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 3. Queued Construction Ghosts
    for (const g of Object.values(state.ghosts)) {
      const gx = g.x * scale;
      const gz = g.z * scale;
      const gw = Math.max(1.6, g.w * scale);
      const gh = Math.max(1.6, g.h * scale);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.32)';
      ctx.fillRect(gx, gz, gw, gh);
      ctx.strokeStyle = 'rgba(253, 224, 71, 0.78)';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(gx, gz, gw, gh);
    }

    // 4. Built Belt Buses (#fbbf24), Production Machines, Power Poles, Turrets & Landmarks
    for (const b of Object.values(state.buildings)) {
      const bx = b.x * scale;
      const bz = b.z * scale;
      const bw = Math.max(1.4, b.w * scale);
      const bh = Math.max(1.4, b.h * scale);
      const cx = (b.x + b.w * 0.5) * scale;
      const cz = (b.z + b.h * 0.5) * scale;

      if (b.type === 'belt') {
        // Warm yellow (#fbbf24) Factorio belt bus line
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(bx, bz, bw, bh);
      } else if (b.type === 'splitter' || b.type === 'merger' || b.type === 'belt_bridge') {
        ctx.fillStyle = '#fde047';
        ctx.fillRect(bx - 0.15, bz - 0.15, bw + 0.3, bh + 0.3);
        ctx.strokeStyle = '#111317';
        ctx.lineWidth = 0.55;
        ctx.strokeRect(bx - 0.15, bz - 0.15, bw + 0.3, bh + 0.3);
      } else if (b.type === 'relay_pylon') {
        const r = 2.0;
        ctx.fillStyle = b.powered ? '#f59e0b' : '#78716c';
        ctx.strokeStyle = '#111317';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(cx, cz - r);
        ctx.lineTo(cx + r, cz);
        ctx.lineTo(cx, cz + r);
        ctx.lineTo(cx - r, cz);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (b.type === 'pulse_turret') {
        ctx.fillStyle = b.powered ? '#f59e0b' : '#78716c';
        ctx.strokeStyle = '#111317';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(cx, cz, 2.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = b.powered ? '#fef3c7' : '#a8a29e';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(cx - 3.0, cz);
        ctx.lineTo(cx + 3.0, cz);
        ctx.moveTo(cx, cz - 3.0);
        ctx.lineTo(cx, cz + 3.0);
        ctx.stroke();
      } else if (b.type === 'anchor_core') {
        ctx.fillStyle = '#111317';
        ctx.fillRect(bx - 1.3, bz - 1.3, bw + 2.6, bh + 2.6);
        ctx.fillStyle = '#d97706';
        ctx.fillRect(bx - 0.5, bz - 0.5, bw + 1.0, bh + 1.0);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.0;
        ctx.strokeRect(bx - 0.5, bz - 0.5, bw + 1.0, bh + 1.0);

        const dr = 2.4;
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath();
        ctx.moveTo(cx, cz - dr);
        ctx.lineTo(cx + dr, cz);
        ctx.lineTo(cx, cz + dr);
        ctx.lineTo(cx - dr, cz);
        ctx.closePath();
        ctx.fill();
      } else if (b.type === 'outpost_alpha') {
        const col = state.outpostReclaimed ? '#22c55e' : '#d97706';
        ctx.fillStyle = '#111317';
        ctx.fillRect(bx - 1.1, bz - 1.1, bw + 2.2, bh + 2.2);
        ctx.fillStyle = col;
        ctx.fillRect(bx - 0.4, bz - 0.4, bw + 0.8, bh + 0.8);
        ctx.fillStyle = '#141619';
        ctx.beginPath();
        ctx.arc(cx, cz, 1.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = state.outpostReclaimed ? '#dcfce7' : '#fef3c7';
        ctx.beginPath();
        ctx.arc(cx, cz, 0.75, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.type === 'orbital_spire') {
        const col = state.spireCompleted ? '#34d399' : '#fbbf24';
        const sr = 4.4;
        ctx.fillStyle = '#111317';
        ctx.beginPath();
        ctx.arc(cx, cz, sr + 0.6, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(cx, cz - sr);
        ctx.lineTo(cx + 1.4, cz - 1.4);
        ctx.lineTo(cx + sr, cz);
        ctx.lineTo(cx + 1.4, cz + 1.4);
        ctx.lineTo(cx, cz + sr);
        ctx.lineTo(cx - 1.4, cz + 1.4);
        ctx.lineTo(cx - sr, cz);
        ctx.lineTo(cx - 1.4, cz - 1.4);
        ctx.closePath();
        ctx.fill();
      } else {
        // Warm Factorio brass-ochre powered machines pop cleanly over dark terrain & yellow belts
        ctx.fillStyle = b.powered ? '#b4823c' : '#ef4444';
        ctx.fillRect(bx, bz, bw, bh);
        ctx.strokeStyle = '#111317';
        ctx.lineWidth = 0.65;
        ctx.strokeRect(bx, bz, bw, bh);
      }
    }

    // 5. Biter Spawner Nests (Bright Crimson Squares #ef4444) & Mobile Biter Blips
    for (const e of Object.values(state.enemies)) {
      const ex = e.x * scale;
      const ez = e.z * scale;

      if (e.kind === 'nest') {
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.38)';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(ex - 4.0, ez - 4.0, 8.0, 8.0);

        const half = 2.6;
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(ex - half, ez - half, half * 2, half * 2);
        ctx.strokeStyle = '#111317';
        ctx.lineWidth = 0.85;
        ctx.strokeRect(ex - half, ez - half, half * 2, half * 2);

        ctx.fillStyle = '#fecaca';
        ctx.fillRect(ex - 0.75, ez - 0.75, 1.5, 1.5);
      } else {
        const rr = e.kind === 'warden' ? 2.2 : e.kind === 'stalker' ? 1.8 : 1.45;
        ctx.fillStyle = e.kind === 'warden' ? '#f97316' : '#ef4444';
        ctx.beginPath();
        ctx.arc(ex, ez, rr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#111317';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }

    // 6. Animated Expanding Co-op Ping Radar Rings
    for (const ping of state.pings) {
      const px = ping.x * scale;
      const pz = ping.z * scale;
      const col = ping.color || '#f59e0b';

      for (let ring = 0; ring < 2; ring++) {
        const phase = (this.elapsed * 1.15 + ring * 0.5) % 1;
        const radius = 2.2 + phase * 10.5;
        ctx.save();
        ctx.globalAlpha = (1 - phase) * 0.85;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(px, pz, radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(px, pz, 1.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#111317';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // Resolve local player ID & live camera from window debug handle if available
    const dbg = (window as unknown as AnchorworksWindowHook).__ANCHORWORKS__;
    const localPlayerId = dbg?.net?.playerId ?? 'local-1';

    // 7. Co-op Engineers, COMP-7 Bot & Local Engineer Directional Heading Chevrons
    const players = Object.values(state.players);
    const localPlayer = state.players[localPlayerId] ?? players.find((p) => !p.isBot) ?? null;

    for (const p of players) {
      if (localPlayer && p.id === localPlayer.id) continue;
      const px = p.x * scale;
      const pz = p.z * scale;
      const dirX = Math.sin(p.facing);
      const dirZ = Math.cos(p.facing);
      const canvasAngle = Math.atan2(dirZ, dirX);

      ctx.save();
      ctx.translate(px, pz);
      ctx.rotate(canvasAngle);

      ctx.beginPath();
      ctx.moveTo(4.0, 0);
      ctx.lineTo(-2.8, 2.7);
      ctx.lineTo(-1.2, 0);
      ctx.lineTo(-2.8, -2.7);
      ctx.closePath();

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.3;
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.strokeStyle = '#111317';
      ctx.lineWidth = 1.15;
      ctx.stroke();

      ctx.fillStyle = p.color || '#f59e0b';
      ctx.fill();

      ctx.restore();
    }

    if (localPlayer) {
      const lx = localPlayer.x * scale;
      const lz = localPlayer.z * scale;
      // World facing convention: dx = sin(facing), dz = cos(facing)
      const dirX = Math.sin(localPlayer.facing);
      const dirZ = Math.cos(localPlayer.facing);
      const canvasAngle = Math.atan2(dirZ, dirX);

      ctx.save();
      ctx.translate(lx, lz);
      ctx.rotate(canvasAngle);

      // Subtle forward tactical FOV wedge
      ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 9.0, -0.42, 0.42);
      ctx.closePath();
      ctx.fill();

      // Crisp directional heading chevron
      ctx.beginPath();
      ctx.moveTo(4.6, 0);
      ctx.lineTo(-3.1, 3.0);
      ctx.lineTo(-1.4, 0);
      ctx.lineTo(-3.1, -3.0);
      ctx.closePath();

      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.3;
      ctx.lineJoin = 'round';
      ctx.stroke();

      ctx.strokeStyle = '#111317';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = localPlayer.color || '#f59e0b';
      ctx.fill();

      ctx.restore();
    }

    // 8. Telephoto 24° FOV Camera Viewport Frustum Trapezoid
    this.renderCameraFrustum(ctx, state, camFocusX, camFocusZ, scale, dbg?.cameraRig?.camera);
  }
}
