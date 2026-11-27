import { MAP_SIZE, tileIdx } from '../../shared/constants.ts';
import type { WorldState } from '../../shared/types.ts';

export class TacticalMinimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly bgCanvas: HTMLCanvasElement;
  private bgReady = false;
  private accum = 0;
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
    this.bgCanvas.width = el.width;
    this.bgCanvas.height = el.height;
    this.onNavigate = onNavigate;

    this.bindPointer();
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
    const w = this.bgCanvas.width;
    const h = this.bgCanvas.height;
    const bctx = this.bgCanvas.getContext('2d')!;
    const img = bctx.createImageData(w, h);
    const data = img.data;

    for (let py = 0; py < h; py++) {
      const tz = Math.min(MAP_SIZE - 1, Math.floor((py / h) * MAP_SIZE));
      for (let px = 0; px < w; px++) {
        const tx = Math.min(MAP_SIZE - 1, Math.floor((px / w) * MAP_SIZE));
        const idx = tileIdx(tx, tz);
        const elev = state.elevations[idx];
        const ramp = state.ramps[idx];
        const res = state.resources[idx];

        let r = 20;
        let g = 27;
        let b = 38;
        if (elev === 1) {
          r = 46;
          g = 39;
          b = 34;
        } else if (elev === 2) {
          r = 52;
          g = 64;
          b = 80;
        }
        if (ramp === 1) {
          r = 76;
          g = 88;
          b = 104;
        }
        if (res === 'ferrium') {
          r = 217;
          g = 119;
          b = 6;
        } else if (res === 'quartz') {
          r = 56;
          g = 189;
          b = 248;
        } else if (res === 'vita_patch') {
          r = 16;
          g = 185;
          b = 129;
        }

        const p = (py * w + px) * 4;
        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        data[p + 3] = 255;
      }
    }
    bctx.putImageData(img, 0, 0);
    this.bgReady = true;
  }

  update(dt: number, state: WorldState, camFocusX: number, camFocusZ: number): void {
    this.accum += dt;
    if (this.accum < 0.08 && this.bgReady) return;
    this.accum = 0;

    if (!this.bgReady && state.elevations.length > 0) {
      this.buildStaticBg(state);
    }

    const w = this.canvas.width;
    const scale = w / MAP_SIZE;
    const ctx = this.ctx;

    ctx.drawImage(this.bgCanvas, 0, 0);

    // 1. Relay Pylon Zipline/Power Cables
    ctx.lineWidth = 1.25;
    for (const link of state.pylonLinks) {
      ctx.strokeStyle = link.powered ? 'rgba(56, 189, 248, 0.78)' : 'rgba(148, 163, 184, 0.35)';
      ctx.beginPath();
      ctx.moveTo(link.ax * scale, link.az * scale);
      ctx.lineTo(link.bx * scale, link.bz * scale);
      ctx.stroke();
    }

    // 2. Built Facilities & Major Landmarks
    for (const b of Object.values(state.buildings)) {
      const bx = b.x * scale;
      const bz = b.z * scale;
      const bw = Math.max(1.6, b.w * scale);
      const bh = Math.max(1.6, b.h * scale);

      if (b.type === 'anchor_core') {
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(bx - 1, bz - 1, bw + 2, bh + 2);
      } else if (b.type === 'outpost_alpha') {
        ctx.fillStyle = state.outpostReclaimed ? '#38bdf8' : '#f59e0b';
        ctx.fillRect(bx - 1, bz - 1, bw + 2, bh + 2);
      } else if (b.type === 'orbital_spire') {
        ctx.fillStyle = state.spireCompleted ? '#34d399' : '#fde047';
        ctx.fillRect(bx - 1, bz - 1, bw + 2, bh + 2);
      } else if (b.type === 'belt') {
        ctx.fillStyle = 'rgba(203, 213, 225, 0.65)';
        ctx.fillRect(bx, bz, bw, bh);
      } else {
        ctx.fillStyle = '#fbbf24';
        ctx.fillRect(bx, bz, bw, bh);
      }
    }

    // 3. Frontier Enemies / Corruption Nests
    ctx.fillStyle = '#f43f5e';
    for (const e of Object.values(state.enemies)) {
      const r = e.kind === 'nest' ? 2.6 : 1.7;
      ctx.beginPath();
      ctx.arc(e.x * scale, e.z * scale, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Co-op Pings
    for (const ping of state.pings) {
      ctx.strokeStyle = ping.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(ping.x * scale, ping.z * scale, 4.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 5. Co-op Pioneers
    for (const p of Object.values(state.players)) {
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x * scale, p.z * scale, 3.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 6. Camera Reticle Box
    const boxSize = 22 * scale;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      camFocusX * scale - boxSize * 0.5,
      camFocusZ * scale - boxSize * 0.5,
      boxSize,
      boxSize
    );
  }
}
