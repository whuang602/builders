import { sfx } from '../audioSynth.ts';
import type { ClientToolState } from '../clientTypes.ts';
import type { NetClient } from '../netClient.ts';
import {
  getTextureLoadState,
  subscribeTextureLoadProgress,
  type TextureLoadState,
} from '../textureLibrary.ts';

export interface StartScreenOptions {
  net: NetClient;
  tools: ClientToolState;
  initialRoomCode: string;
  initialPlayerName: string;
  bakeThumbnails: () => void | Promise<void>;
  onGameStarted?: () => void;
}

const SAFETY_FALLBACK_TIMEOUT_MS = 45000;

export class StartScreenController {
  private readonly net: NetClient;
  private readonly tools: ClientToolState;
  private readonly bakeThumbnails: () => void | Promise<void>;
  private readonly onGameStarted?: () => void;

  private readonly rootEl: HTMLElement;
  private readonly statusBoxEl: HTMLElement;
  private readonly stageTextEl: HTMLElement;
  private readonly percentEl: HTMLElement;
  private readonly barFillEl: HTMLElement;
  private readonly nameInputEl: HTMLInputElement;
  private readonly roomInputEl: HTMLInputElement;
  private readonly adaToggleEl: HTMLInputElement;
  private readonly btnStartEl: HTMLButtonElement;
  private readonly btnJoinEl: HTMLButtonElement;

  private unsubscribeProgress: (() => void) | null = null;
  private fallbackTimer: number | null = null;
  private bakeStarted = false;
  private ready = false;

  constructor(options: StartScreenOptions) {
    this.net = options.net;
    this.tools = options.tools;
    this.bakeThumbnails = options.bakeThumbnails;
    this.onGameStarted = options.onGameStarted;

    this.rootEl = this.mustEl('start-screen');
    this.statusBoxEl = this.mustEl('loading-status-box');
    this.stageTextEl = this.mustEl('loading-stage-text');
    this.percentEl = this.mustEl('loading-percent');
    this.barFillEl = this.mustEl('loading-bar-fill');
    this.nameInputEl = this.mustEl('start-name-input') as HTMLInputElement;
    this.roomInputEl = this.mustEl('start-room-input') as HTMLInputElement;
    this.adaToggleEl = this.mustEl('start-ada-toggle') as HTMLInputElement;
    this.btnStartEl = this.mustEl('btn-start-expedition') as HTMLButtonElement;
    this.btnJoinEl = this.mustEl('btn-join-room') as HTMLButtonElement;

    this.nameInputEl.value = options.initialPlayerName;
    this.roomInputEl.value = options.initialRoomCode;

    const params = new URLSearchParams(window.location.search);
    if (params.get('bot') === '0') {
      this.adaToggleEl.checked = false;
    }

    this.bindControls();
    this.startAssetPipeline();
  }

  isReady(): boolean {
    return this.ready;
  }

  startGame(fromUserGesture = false): void {
    if (this.tools.gameStarted) return;

    const cleanName =
      this.nameInputEl.value.trim().slice(0, 16) || this.net.playerName || 'Engineer-01';
    const cleanRoom =
      this.roomInputEl.value
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8) ||
      this.net.roomCode ||
      'ALPHA';

    this.nameInputEl.value = cleanName;
    this.roomInputEl.value = cleanRoom;

    try {
      window.localStorage.setItem('anchorworks_name', cleanName);
    } catch {
      // Ignore storage restrictions in sandboxed iframes
    }

    try {
      const params = new URLSearchParams(window.location.search);
      params.set('room', cleanRoom);
      const nextUrl = `${window.location.pathname}?${params.toString()}`;
      window.history.replaceState({}, '', nextUrl);
    } catch {
      // Ignore history restrictions in sandboxed preview iframes
    }

    this.net.reconnectSession(cleanRoom, cleanName);

    if (this.adaToggleEl.checked) {
      const hasBot = Object.values(this.net.state.players).some((p) => p.isBot);
      if (!hasBot) {
        this.net.send({ type: 'toggle_bot', playerId: this.net.playerId });
      }
    }

    this.tools.gameStarted = true;
    document.body.classList.add('game-active');
    this.rootEl.classList.add('is-hidden');
    this.rootEl.setAttribute('aria-hidden', 'true');

    if (fromUserGesture) {
      sfx.playPlaceGhost();
    }

    if (this.onGameStarted) {
      this.onGameStarted();
    }
  }

  private mustEl(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) {
      throw new Error(`Missing required StartScreen element #${id}`);
    }
    return el;
  }

  private bindControls(): void {
    this.btnStartEl.addEventListener('click', () => {
      if (!this.ready) return;
      this.startGame(true);
    });

    this.btnJoinEl.addEventListener('click', () => {
      if (!this.ready) return;
      this.startGame(true);
    });

    const handleEnter = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && this.ready) {
        e.preventDefault();
        this.startGame(true);
      }
    };

    this.nameInputEl.addEventListener('keydown', handleEnter);
    this.roomInputEl.addEventListener('keydown', handleEnter);
    this.roomInputEl.addEventListener('input', () => {
      const sanitized = this.roomInputEl.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8);
      if (this.roomInputEl.value !== sanitized) {
        this.roomInputEl.value = sanitized;
      }
    });
  }

  private startAssetPipeline(): void {
    this.fallbackTimer = window.setTimeout(() => {
      if (!this.bakeStarted) {
        this.runBakeAndUnlock();
      }
    }, SAFETY_FALLBACK_TIMEOUT_MS);

    this.unsubscribeProgress = subscribeTextureLoadProgress((state) => {
      this.onTextureState(state);
    });

    const current = getTextureLoadState();
    if (current.done && !this.bakeStarted) {
      this.runBakeAndUnlock();
    }
  }

  private onTextureState(state: TextureLoadState): void {
    if (this.bakeStarted || this.ready) return;

    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = window.setTimeout(() => {
        if (!this.bakeStarted) {
          this.runBakeAndUnlock();
        }
      }, SAFETY_FALLBACK_TIMEOUT_MS);
    }

    const displayTotal = state.total > 0 ? state.total : 27;
    const displayLoaded = Math.min(displayTotal, state.loaded);
    const pct =
      state.total > 0
        ? Math.max(4, Math.min(86, Math.round((displayLoaded / displayTotal) * 86)))
        : 6;

    this.stageTextEl.textContent = `Compiling Isometric Sprite & PBR Atlases (${displayLoaded}/${displayTotal})...`;
    this.percentEl.textContent = `${pct}%`;
    this.barFillEl.style.width = `${pct}%`;

    if (state.done && state.total > 0) {
      this.runBakeAndUnlock();
    }
  }

  private runBakeAndUnlock(): void {
    if (this.bakeStarted) return;
    this.bakeStarted = true;

    if (this.fallbackTimer !== null) {
      window.clearTimeout(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (this.unsubscribeProgress) {
      this.unsubscribeProgress();
      this.unsubscribeProgress = null;
    }

    this.statusBoxEl.classList.add('is-baking');
    this.stageTextEl.textContent = 'Forging 2D Item & Machine Icons...';
    this.percentEl.textContent = '92%';
    this.barFillEl.style.width = '92%';

    let executed = false;
    const executeBake = async (): Promise<void> => {
      if (executed) return;
      executed = true;
      try {
        await Promise.resolve(this.bakeThumbnails());
      } catch (err) {
        console.warn('[Anchorworks] Icon bake fallback:', err);
      }
      this.markReady();
    };

    // Allow one paint frame for the "Forging 2D Item & Machine Icons..." stage,
    // with a short timer fallback in case requestAnimationFrame is background-throttled.
    window.requestAnimationFrame(() => {
      void executeBake();
    });
    window.setTimeout(() => {
      void executeBake();
    }, 45);
  }

  private markReady(): void {
    if (this.ready) return;
    this.ready = true;

    this.statusBoxEl.classList.remove('is-baking');
    this.statusBoxEl.classList.add('is-complete');
    this.stageTextEl.textContent = 'Factory Systems Ready — Deploy to Landing Zone';
    this.percentEl.textContent = '100%';
    this.barFillEl.style.width = '100%';

    this.rootEl.classList.remove('is-loading');
    this.rootEl.classList.add('is-ready');

    this.nameInputEl.disabled = false;
    this.roomInputEl.disabled = false;
    this.adaToggleEl.disabled = false;
    this.btnStartEl.disabled = false;
    this.btnJoinEl.disabled = false;

    (window as unknown as Record<string, unknown>).__APP_READY__ = true;

    const params = new URLSearchParams(window.location.search);
    const autoStart =
      !params.has('nostart') &&
      ((params.has('autostart') && params.get('autostart') !== '0') ||
        (params.has('capture') && params.get('capture') !== '0'));

    if (autoStart) {
      this.startGame(false);
    }
  }
}
