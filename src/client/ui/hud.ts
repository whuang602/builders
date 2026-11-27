import * as THREE from 'three';
import { canAffordCost } from '../../shared/droneSystem.ts';
import {
  defaultRecipeForBuilding,
  isBuildingUnlocked,
  isRecipeUnlocked,
} from '../../shared/mapGen.ts';
import {
  ALL_ITEM_IDS,
  ARMORY_GEAR,
  BUILDINGS,
  CONTRACTS,
  ITEMS,
  RECIPES,
  type BuildingDef,
  type ContractDef,
} from '../../shared/registry.ts';
import type {
  BuildingEntity,
  BuildingType,
  ContractId,
  Dir,
  GearId,
  ItemId,
  MachineStatus,
  RecipeId,
  WorldState,
} from '../../shared/types.ts';
import { sfx } from '../audioSynth.ts';
import type { ClientToolState, WorldLabelItem } from '../clientTypes.ts';
import type { NetClient } from '../netClient.ts';

const HOTBAR_BUILDING_ORDER: readonly BuildingType[] = [
  'belt',
  'splitter',
  'merger',
  'belt_bridge',
  'mining_rig',
  'refiner',
  'relay_pylon',
  'assembler',
  'thermal_bank',
  'planter',
  'pulse_turret',
  'stash_port',
];

const CONTRACT_PROGRESSION: readonly ContractId[] = [
  'tier1_bootstrap',
  'tier2_outpost_alpha',
  'tier3_logistics_grid',
  'spire_activation',
];

const CORE_SPOUT_LABELS: readonly [string, string, string, string] = [
  'North (-Z) Output Spout',
  'East (+X) Output Spout',
  'South (+Z) Output Spout',
  'West (-X) Output Spout',
];

interface PooledLabelEntry {
  el: HTMLDivElement;
  lastText: string;
  lastColor: string;
  lastPing: boolean;
  visible: boolean;
}

interface ActiveToast {
  el: HTMLDivElement;
  expiresAt: number;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatCostSummary(cost: Partial<Record<ItemId, number>>): string {
  const parts: string[] = [];
  for (const [itemKey, qty] of Object.entries(cost)) {
    if (!qty) continue;
    const def = ITEMS[itemKey as ItemId];
    parts.push(`${qty} ${def.short}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Free';
}

function formatStatusLabel(status: MachineStatus, powered: boolean): { text: string; color: string } {
  if (!powered && status === 'no_power') {
    return { text: 'NO POWER', color: 'var(--signal-danger)' };
  }
  switch (status) {
    case 'working':
      return { text: 'WORKING', color: 'var(--signal-emerald)' };
    case 'starved':
      return { text: 'STARVED (AWAITING INPUT)', color: 'var(--signal-amber)' };
    case 'output_full':
      return { text: 'OUTPUT FULL', color: 'var(--signal-amber)' };
    case 'no_power':
      return { text: 'NO POWER', color: 'var(--signal-danger)' };
    case 'idle':
      return { text: 'READY / IDLE', color: 'var(--signal-cyan)' };
  }
}

function shortHotbarName(def: BuildingDef): string {
  switch (def.type) {
    case 'belt':
      return 'Belt';
    case 'belt_bridge':
      return 'Bridge';
    case 'mining_rig':
      return 'Mining Rig';
    case 'refiner':
      return 'Refiner';
    case 'relay_pylon':
      return 'Relay Pylon';
    case 'assembler':
      return 'Assembler';
    case 'thermal_bank':
      return 'Thermal';
    case 'planter':
      return 'Planter';
    case 'pulse_turret':
      return 'Turret';
    case 'stash_port':
      return 'Stash Port';
    default:
      return def.name;
  }
}

export class HudController {
  private readonly net: NetClient;
  private readonly tools: ClientToolState;
  private readonly onToggleCamera: () => void;

  // Persistent DOM elements
  private readonly worldLabelsLayer: HTMLElement;
  private readonly cameraBadgeEl: HTMLElement;
  private readonly depotStripEl: HTMLElement;
  private readonly powerReadoutEl: HTMLElement;
  private readonly powerNumbersEl: HTMLElement;
  private readonly powerMeterFillEl: HTMLElement;
  private readonly btnToggleBotEl: HTMLButtonElement;
  private readonly btnCopyRoomEl: HTMLButtonElement;
  private readonly roomCodeTextEl: HTMLElement;

  private readonly waveBannerEl: HTMLElement;
  private readonly contractCardEl: HTMLElement;
  private readonly coopRosterEl: HTMLElement;

  private readonly tabArmoryBtn: HTMLButtonElement;
  private readonly tabCodexBtn: HTMLButtonElement;
  private readonly tabControlsBtn: HTMLButtonElement;
  private readonly sideDrawerEl: HTMLElement;
  private readonly inspectorEl: HTMLElement;

  private readonly toastStackEl: HTMLElement;
  private readonly blueprintBarEl: HTMLElement;
  private readonly buildHotbarEl: HTMLElement;

  // Cached state signatures for zero-flicker DOM updates
  private lastCameraSig = '';
  private lastDepotSig = '';
  private lastPowerSig = '';
  private lastBotSig = '';
  private lastRoomSig = '';
  private lastWaveSig = '';
  private lastContractSig = '';
  private lastRosterSig = '';
  private lastDrawerSig = '';
  private lastInspectorSig = '';
  private lastInspectorLiveSig = '';
  private lastBpSig = '';
  private lastHotbarSig = '';

  private activeTab: 'armory' | 'codex' | 'controls' = 'armory';
  private readonly labelPool = new Map<string, PooledLabelEntry>();
  private readonly seenLabelIds = new Set<string>();
  private readonly projVec = new THREE.Vector3();
  private readonly activeToasts: ActiveToast[] = [];

  constructor(net: NetClient, tools: ClientToolState, onToggleCamera: () => void) {
    this.net = net;
    this.tools = tools;
    this.onToggleCamera = onToggleCamera;

    this.worldLabelsLayer = this.mustEl('world-labels-layer');
    this.cameraBadgeEl = this.mustEl('camera-mode-badge');
    this.depotStripEl = this.mustEl('depot-strip');
    this.powerReadoutEl = this.mustEl('power-readout');
    this.powerNumbersEl = this.mustEl('power-numbers');
    this.powerMeterFillEl = this.mustEl('power-meter-fill');
    this.btnToggleBotEl = this.mustEl('btn-toggle-bot') as HTMLButtonElement;
    this.btnCopyRoomEl = this.mustEl('btn-copy-room') as HTMLButtonElement;
    this.roomCodeTextEl = this.mustEl('room-code-text');

    this.waveBannerEl = this.mustEl('wave-alert-banner');
    this.contractCardEl = this.mustEl('contract-card');
    this.coopRosterEl = this.mustEl('coop-roster');

    this.tabArmoryBtn = this.mustEl('tab-btn-armory') as HTMLButtonElement;
    this.tabCodexBtn = this.mustEl('tab-btn-codex') as HTMLButtonElement;
    this.tabControlsBtn = this.mustEl('tab-btn-controls') as HTMLButtonElement;
    this.sideDrawerEl = this.mustEl('side-drawer-body');
    this.inspectorEl = this.mustEl('building-inspector');

    this.toastStackEl = this.mustEl('milestone-toast-stack');
    this.blueprintBarEl = this.mustEl('blueprint-bar');
    this.buildHotbarEl = this.mustEl('build-hotbar');

    this.bindDelegatedListeners();
  }

  pushMilestoneToast(text: string): void {
    const el = document.createElement('div');
    el.className = 'toast-banner';
    el.textContent = text;
    this.toastStackEl.appendChild(el);
    this.activeToasts.push({ el, expiresAt: performance.now() + 3400 });

    while (this.activeToasts.length > 2) {
      const oldest = this.activeToasts.shift();
      oldest?.el.remove();
    }
  }

  update(_dt: number, camera: THREE.Camera, labels: WorldLabelItem[]): void {
    const state = this.net.state;

    this.tickToasts();
    this.updateTopBar(state);
    this.updateWaveBanner(state);
    this.updateContractCard(state);
    this.updateCoopRoster(state);
    this.updateRightDrawer(state);
    this.updateBuildingInspector(state);
    this.updateBlueprintBar(state);
    this.updateBuildHotbar(state);
    this.updateWorldLabels(camera, labels);
  }

  private mustEl(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) {
      throw new Error(`Missing required HUD element #${id}`);
    }
    return el;
  }

  private bindDelegatedListeners(): void {
    this.cameraBadgeEl.addEventListener('click', () => {
      this.onToggleCamera();
    });

    this.powerReadoutEl.style.cursor = 'pointer';
    this.powerReadoutEl.addEventListener('click', () => {
      this.tools.showPowerOverlay = !this.tools.showPowerOverlay;
      this.pushMilestoneToast(
        this.tools.showPowerOverlay
          ? 'Power Coverage Overlay: ON [P]'
          : 'Power Coverage Overlay: OFF [P]'
      );
    });

    this.btnToggleBotEl.addEventListener('click', () => {
      const botActive = Object.values(this.net.state.players).some((p) => p.isBot);
      this.net.send({ type: 'toggle_bot', playerId: this.net.playerId });
      sfx.playPlaceGhost();
      this.pushMilestoneToast(
        botActive
          ? 'ADA-7 Co-op Companion Bot dismissed'
          : 'ADA-7 Co-op Companion Bot deployed to assist!'
      );
    });

    this.btnCopyRoomEl.addEventListener('click', () => {
      const code = this.net.state.roomCode || this.net.roomCode;
      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        void navigator.clipboard.writeText(inviteUrl).catch(() => {
          // Ignore clipboard permission errors in headless/sandboxed contexts
        });
      }
      this.pushMilestoneToast('Copied Invite Link!');
    });

    // Contract Milestone submission delegation
    this.contractCardEl.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="submit-contract"]'
      );
      if (!target || target.disabled) return;
      const contractId = target.dataset.contractId as ContractId | undefined;
      if (!contractId) return;
      this.net.send({
        type: 'submit_contract',
        playerId: this.net.playerId,
        contractId,
      });
      sfx.playPlaceGhost();
    });

    // Right Drawer Tabs
    const setTab = (tab: 'armory' | 'codex' | 'controls'): void => {
      this.activeTab = tab;
      this.tabArmoryBtn.classList.toggle('active', tab === 'armory');
      this.tabCodexBtn.classList.toggle('active', tab === 'codex');
      this.tabControlsBtn.classList.toggle('active', tab === 'controls');
      this.updateRightDrawer(this.net.state);
    };

    this.tabArmoryBtn.addEventListener('click', () => setTab('armory'));
    this.tabCodexBtn.addEventListener('click', () => setTab('codex'));
    this.tabControlsBtn.addEventListener('click', () => setTab('controls'));

    // Armory Gear unlock delegation
    this.sideDrawerEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="unlock-gear"]'
      );
      if (!btn || btn.disabled) return;
      const gearId = btn.dataset.gearId as GearId | undefined;
      if (!gearId) return;
      this.net.send({
        type: 'unlock_gear',
        playerId: this.net.playerId,
        gearId,
      });
      sfx.playPlaceGhost();
    });

    // Building Inspector buttons & <select> controls delegation
    this.inspectorEl.addEventListener('click', (e) => {
      const closeBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="close-inspector"]'
      );
      if (!closeBtn) return;
      this.tools.selectedBuildingId = null;
      if (
        this.tools.activeTool === 'refiner' ||
        this.tools.activeTool === 'assembler' ||
        this.tools.activeTool === 'stash_port'
      ) {
        this.tools.activeTool = null;
      }
    });

    this.inspectorEl.addEventListener('change', (e) => {
      const sel = e.target;
      if (!(sel instanceof HTMLSelectElement)) return;
      const action = sel.dataset.action;

      if (action === 'config-recipe') {
        const bId = Number(sel.dataset.buildingId);
        const machine = sel.dataset.machine as BuildingType | undefined;
        const recipeId = sel.value as RecipeId;
        if (machine) {
          this.tools.selectedRecipeByMachine[machine] = recipeId;
        }
        if (Number.isFinite(bId) && bId > 0) {
          this.net.send({
            type: 'configure_building',
            playerId: this.net.playerId,
            buildingId: bId,
            recipeId,
          });
          sfx.playPlaceGhost();
        }
      } else if (action === 'preconfig-recipe') {
        const machine = sel.dataset.machine as BuildingType | undefined;
        const recipeId = sel.value as RecipeId;
        if (machine) {
          this.tools.selectedRecipeByMachine[machine] = recipeId;
          sfx.playPlaceGhost();
        }
      } else if (action === 'config-stash') {
        const bId = Number(sel.dataset.buildingId);
        const filterItem = sel.value ? (sel.value as ItemId) : null;
        this.tools.selectedStashFilter = filterItem;
        if (Number.isFinite(bId) && bId > 0) {
          this.net.send({
            type: 'configure_building',
            playerId: this.net.playerId,
            buildingId: bId,
            filterItem,
          });
          sfx.playPlaceGhost();
        }
      } else if (action === 'preconfig-stash') {
        this.tools.selectedStashFilter = sel.value ? (sel.value as ItemId) : null;
        sfx.playPlaceGhost();
      } else if (action === 'config-core-spout') {
        const bId = Number(sel.dataset.buildingId);
        const dir = Number(sel.dataset.dir) as Dir;
        const item = sel.value ? (sel.value as ItemId) : null;
        if (Number.isFinite(bId) && bId > 0 && dir >= 0 && dir <= 3) {
          this.net.send({
            type: 'configure_building',
            playerId: this.net.playerId,
            buildingId: bId,
            coreSlot: { dir, item },
          });
          sfx.playPlaceGhost();
        }
      }
    });

    // Shared Blueprint Bar delegation
    this.blueprintBarEl.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
      if (!chip) return;
      const action = chip.dataset.action;

      if (action === 'copy-bp') {
        this.tools.activeBlueprint = null;
        this.tools.dragBeltPath = [];
        this.tools.boxSelectStart = null;
        this.tools.activeTool = this.tools.activeTool === 'copy_bp' ? null : 'copy_bp';
        if (this.tools.activeTool === 'copy_bp') {
          this.pushMilestoneToast('Drag a box over built facilities to save a Team Blueprint!');
        }
        return;
      }

      if (action === 'select-bp') {
        const bpId = chip.dataset.bpId;
        const found = this.net.state.blueprints.find((b) => b.id === bpId) ?? null;
        if (!found) return;
        if (this.tools.activeBlueprint?.id === found.id) {
          this.tools.activeBlueprint = null;
        } else {
          this.tools.activeBlueprint = found;
          this.tools.activeTool = null;
          this.tools.dragBeltPath = [];
          this.tools.boxSelectStart = null;
          sfx.playPlaceGhost();
          this.pushMilestoneToast(`Blueprint Selected: ${found.name} — Click to stamp, [R] rotate`);
        }
      }
    });

    // Bottom Facility Hotbar delegation
    this.buildHotbarEl.addEventListener('click', (e) => {
      const slot = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '[data-action="select-tool"]'
      );
      if (!slot) return;
      const rawTool = slot.dataset.tool;
      if (!rawTool) return;

      if (rawTool === 'inspect') {
        this.tools.activeBlueprint = null;
        this.tools.dragBeltPath = [];
        this.tools.boxSelectStart = null;
        this.tools.activeTool = null;
        return;
      }

      if (rawTool === 'demolish') {
        this.tools.activeBlueprint = null;
        this.tools.dragBeltPath = [];
        this.tools.boxSelectStart = null;
        this.tools.activeTool = 'demolish';
        return;
      }

      const bType = rawTool as BuildingType;
      if (!isBuildingUnlocked(this.net.state, bType)) {
        const def = BUILDINGS[bType];
        const reqMsg = def.requireBootstrap
          ? 'Complete Phase 1 Bootstrap Milestone to unlock'
          : `Reach Tier ${def.unlockTier} to unlock`;
        this.pushMilestoneToast(`${def.name} Locked — ${reqMsg}!`);
        return;
      }

      this.tools.activeBlueprint = null;
      this.tools.dragBeltPath = [];
      this.tools.boxSelectStart = null;
      this.tools.activeTool = bType;
      sfx.playPlaceGhost();
    });
  }

  private tickToasts(): void {
    const now = performance.now();
    for (let i = this.activeToasts.length - 1; i >= 0; i--) {
      const t = this.activeToasts[i];
      const rem = t.expiresAt - now;
      if (rem <= 0) {
        t.el.remove();
        this.activeToasts.splice(i, 1);
      } else if (rem < 350) {
        t.el.style.opacity = (rem / 350).toFixed(2);
      }
    }
  }

  private updateTopBar(state: WorldState): void {
    // 1. Camera Mode Badge
    const camSig = this.tools.cameraMode;
    if (camSig !== this.lastCameraSig) {
      this.lastCameraSig = camSig;
      const isArch = camSig === 'architect';
      this.cameraBadgeEl.textContent = isArch ? 'ARCHITECT VIEW [Tab]' : 'PIONEER CAM [Tab]';
      this.cameraBadgeEl.classList.toggle('architect', isArch);
    }

    // 2. Shared Depot Strip
    const displayItems: ItemId[] = [];
    const rawCandidates: ItemId[] = ['ferrium_ore', 'aether_quartz', 'vita_pod', 'vita_seed'];
    for (const rawId of rawCandidates) {
      if ((state.depot[rawId] ?? 0) > 0 || (state.depotRates[rawId] ?? 0) > 0) {
        displayItems.push(rawId);
      }
    }

    displayItems.push('ferrium_plate', 'bio_fiber');
    if (state.bootstrapDone || (state.depot.mech_frame ?? 0) > 0 || (state.depotRates.mech_frame ?? 0) > 0) {
      displayItems.push('mech_frame');
    }
    if (state.techTier >= 2 || (state.depot.quartz_powder ?? 0) > 0 || (state.depotRates.quartz_powder ?? 0) > 0) {
      displayItems.push('quartz_powder');
    }
    if (state.techTier >= 2 || (state.depot.power_cell ?? 0) > 0 || (state.depotRates.power_cell ?? 0) > 0) {
      displayItems.push('power_cell');
    }
    if (state.techTier >= 2 || (state.depot.pulse_cartridge ?? 0) > 0 || (state.depotRates.pulse_cartridge ?? 0) > 0) {
      displayItems.push('pulse_cartridge');
    }
    if (state.techTier >= 3 || (state.depot.stabilizer_core ?? 0) > 0 || (state.depotRates.stabilizer_core ?? 0) > 0) {
      displayItems.push('stabilizer_core');
    }

    const depotSig = displayItems
      .map((id) => `${id}:${state.depot[id] ?? 0}:${Math.round(state.depotRates[id] ?? 0)}`)
      .join('|');

    if (depotSig !== this.lastDepotSig) {
      this.lastDepotSig = depotSig;
      this.depotStripEl.innerHTML = displayItems
        .map((id) => {
          const def = ITEMS[id];
          const qty = state.depot[id] ?? 0;
          const rate = Math.round(state.depotRates[id] ?? 0);
          return `<div class="depot-chip" title="${escapeHtml(def.name)}">
            <span class="depot-swatch" style="background:${def.color}"></span>
            <span class="depot-name">${escapeHtml(def.short)}</span>
            <span class="depot-qty">${qty}</span>
            ${rate > 0 ? `<span class="depot-rate">+${rate}/m</span>` : ''}
          </div>`;
        })
        .join('');
    }

    // 3. Power Grid Telemetry
    const gen = Math.round(state.powerStats.generatedKw);
    const load = Math.round(state.powerStats.consumedKw);
    const powerSig = `${gen}:${load}:${this.tools.showPowerOverlay ? 1 : 0}`;
    if (powerSig !== this.lastPowerSig) {
      this.lastPowerSig = powerSig;
      this.powerNumbersEl.textContent = `${gen} / ${load} kW`;
      const overloaded = load > gen;
      const highLoad = !overloaded && gen > 0 && load >= gen * 0.85;
      const pct = gen > 0 ? Math.min(100, Math.round((load / gen) * 100)) : load > 0 ? 100 : 0;

      const barColor = overloaded
        ? load > gen * 1.25
          ? 'var(--signal-danger)'
          : 'var(--signal-amber)'
        : highLoad
          ? 'var(--signal-amber)'
          : 'var(--signal-cyan)';

      this.powerMeterFillEl.style.width = `${pct}%`;
      this.powerMeterFillEl.style.background = barColor;
      this.powerNumbersEl.style.color = overloaded ? barColor : 'var(--signal-cyan)';
    }

    // 4. Bot Button & Room Code
    const botActive = Object.values(state.players).some((p) => p.isBot);
    const botSig = botActive ? 'active' : 'idle';
    if (botSig !== this.lastBotSig) {
      this.lastBotSig = botSig;
      this.btnToggleBotEl.textContent = botActive ? 'Dismiss Bot' : '+ Co-op Bot';
    }

    const roomCode = state.roomCode || this.net.roomCode;
    if (roomCode !== this.lastRoomSig) {
      this.lastRoomSig = roomCode;
      this.roomCodeTextEl.textContent = roomCode;
    }
  }

  private updateWaveBanner(state: WorldState): void {
    if (!state.wave.active) {
      if (this.lastWaveSig !== 'inactive') {
        this.lastWaveSig = 'inactive';
        this.waveBannerEl.classList.add('hidden');
      }
      return;
    }

    const secs = Math.max(0, Math.ceil(state.wave.timer));
    const pct = Math.max(
      0,
      Math.min(100, Math.round((state.wave.timer / Math.max(1, state.wave.duration)) * 100))
    );
    const sig = `active:${state.wave.kind}:${secs}:${pct}`;
    if (sig === this.lastWaveSig) return;
    this.lastWaveSig = sig;

    this.waveBannerEl.classList.remove('hidden');
    const title =
      state.wave.kind === 'spire'
        ? 'SPIRE RESONANCE FINALE'
        : 'OUTPOST STABILIZATION WAVE';

    this.waveBannerEl.innerHTML = `
      <div class="wave-title">
        <span>${title}</span>
        <span>${secs}s</span>
      </div>
      <div class="wave-bar">
        <div class="wave-bar-fill" style="width:${pct}%"></div>
      </div>
    `;
  }

  private resolveActiveContract(state: WorldState): ContractDef | null {
    if (state.spireCompleted) return null;
    for (const id of CONTRACT_PROGRESSION) {
      if (!state.completedContracts[id]) {
        return CONTRACTS[id];
      }
    }
    return null;
  }

  private updateContractCard(state: WorldState): void {
    const active = this.resolveActiveContract(state);

    if (!active) {
      const victorySig = `victory:${state.tick > 0 ? 1 : 0}`;
      if (victorySig !== this.lastContractSig) {
        this.lastContractSig = victorySig;
        this.contractCardEl.innerHTML = `
          <div class="section-kicker">SECTOR 01 STATUS</div>
          <div class="contract-heading">Sector 01 Reclaimed — Endless Co-op Mode</div>
          <p class="contract-desc">
            The Orbital Stabilizer Spire is online! Expand high-throughput megafactories, share custom blueprints, and optimize depot rates together.
          </p>
          <div class="req-list">
            <div class="req-row met">
              <span>All Sector Contracts</span>
              <span>COMPLETED</span>
            </div>
          </div>
        `;
      }
      return;
    }

    let outpostPowered = false;
    let spirePowered = false;
    if (active.requiresOutpostPower || active.requiresSpirePower) {
      for (const b of Object.values(state.buildings)) {
        if (b.type === 'outpost_alpha') outpostPowered = b.powered;
        if (b.type === 'orbital_spire') spirePowered = b.powered;
      }
    }

    const costEntries = Object.entries(active.cost) as Array<[ItemId, number]>;
    const stockParts = costEntries.map(([id, req]) => `${id}:${Math.min(req, state.depot[id] ?? 0)}/${req}`);
    const sig = [
      active.id,
      state.techTier,
      state.wave.active ? 'wave' : 'calm',
      outpostPowered ? 'op1' : 'op0',
      spirePowered ? 'sp1' : 'sp0',
      ...stockParts,
    ].join('|');

    if (sig === this.lastContractSig) return;
    this.lastContractSig = sig;

    let allMet = true;
    const rowsHtml: string[] = [];

    for (const [itemId, needed] of costEntries) {
      const have = state.depot[itemId] ?? 0;
      const met = have >= needed;
      if (!met) allMet = false;
      rowsHtml.push(`
        <div class="req-row ${met ? 'met' : 'unmet'}">
          <span>${escapeHtml(ITEMS[itemId].name)}</span>
          <span>${have} / ${needed}</span>
        </div>
      `);
    }

    if (active.requiresOutpostPower) {
      if (!outpostPowered) allMet = false;
      rowsHtml.push(`
        <div class="req-row ${outpostPowered ? 'met' : 'unmet'}">
          <span>Outpost Alpha Powered</span>
          <span>${outpostPowered ? 'LINKED' : 'UNPOWERED'}</span>
        </div>
      `);
    }

    if (active.requiresSpirePower) {
      if (!spirePowered) allMet = false;
      rowsHtml.push(`
        <div class="req-row ${spirePowered ? 'met' : 'unmet'}">
          <span>Orbital Spire Powered</span>
          <span>${spirePowered ? 'LINKED' : 'UNPOWERED'}</span>
        </div>
      `);
    }

    let btnLabel = 'Complete Milestone';
    if (state.wave.active) {
      btnLabel = 'Defense Wave Active...';
    } else if (active.id === 'tier2_outpost_alpha') {
      btnLabel = 'Initiate 45s Stabilization Wave';
    } else if (active.id === 'spire_activation') {
      btnLabel = 'Activate Orbital Spire Finale';
    }

    const canSubmit = allMet && !state.wave.active;

    this.contractCardEl.innerHTML = `
      <div class="section-kicker">ACTIVE MILESTONE · TIER ${state.techTier}</div>
      <div class="contract-heading">${escapeHtml(active.title)}</div>
      <p class="contract-desc">${escapeHtml(active.subtitle)}</p>
      <div class="req-list">${rowsHtml.join('')}</div>
      <p class="contract-desc" style="margin-top:8px;margin-bottom:2px;font-size:11px;color:var(--signal-amber);">
        Reward: ${escapeHtml(active.rewardText)}
      </p>
      <button
        type="button"
        class="hud-btn primary"
        data-action="submit-contract"
        data-contract-id="${active.id}"
        ${canSubmit ? '' : 'disabled'}
      >
        ${btnLabel}
      </button>
    `;
  }

  private updateCoopRoster(state: WorldState): void {
    const players = Object.values(state.players);
    const sig = players
      .map((p) => {
        const status = p.zipline
          ? 'zip'
          : p.droneTargetGhostId !== null
            ? 'weld'
            : p.selectedTool ?? 'inspect';
        return `${p.id}:${p.name}:${p.color}:${status}`;
      })
      .join('|');

    if (sig === this.lastRosterSig) return;
    this.lastRosterSig = sig;

    const rows = players
      .map((p) => {
        let activity = 'Inspecting';
        if (p.zipline) {
          activity = 'Ziplining';
        } else if (p.droneTargetGhostId !== null) {
          activity = 'Welding';
        } else if (p.selectedTool && BUILDINGS[p.selectedTool]) {
          activity = shortHotbarName(BUILDINGS[p.selectedTool]);
        }
        const youSuffix = p.id === this.net.playerId ? ' (You)' : '';
        return `
          <div class="roster-item">
            <span><span class="roster-dot" style="background:${p.color}"></span>${escapeHtml(p.name)}${youSuffix}</span>
            <span style="color:var(--text-secondary);font-size:11px;">${escapeHtml(activity)}</span>
          </div>
        `;
      })
      .join('');

    this.coopRosterEl.innerHTML = `
      <div class="section-kicker">CO-OP SQUAD (${players.length})</div>
      <div class="roster-list">${rows}</div>
      <div style="margin-top:7px;font-size:10.5px;color:var(--text-muted);">
        Share Room button above so friends join live!
      </div>
    `;
  }

  private updateRightDrawer(state: WorldState): void {
    if (this.activeTab === 'controls') {
      const sig = 'controls-v1';
      if (sig === this.lastDrawerSig) return;
      this.lastDrawerSig = sig;
      this.sideDrawerEl.innerHTML = `
        <div class="section-kicker">TACTICAL CONTROLS</div>
        <div class="controls-list">
          <div><kbd>WASD</kbd> Move Pioneer / Pan Architect</div>
          <div><kbd>Tab</kbd> Toggle Architect View</div>
          <div><kbd>L-Drag</kbd> Route L-Shaped Belt Path</div>
          <div><kbd>R-Click</kbd> Demolish Facility / Ghost</div>
          <div><kbd>R</kbd> Rotate Facility / Blueprint</div>
          <div><kbd>E</kbd> Ride Zipline Along Relay Cable</div>
          <div><kbd>F</kbd> Hand-Harvest Resource Patch</div>
          <div><kbd>B</kbd> Summon / Dismiss ADA-7 Bot</div>
          <div><kbd>P</kbd> Toggle Power Coverage Overlay</div>
          <div><kbd>C</kbd> Drag-Copy Shared Blueprint</div>
          <div><kbd>G</kbd> / <kbd>Alt+Click</kbd> Co-op Ping</div>
          <div><kbd>Esc</kbd> Inspect Facility / Combat Mode</div>
        </div>
      `;
      return;
    }

    if (this.activeTab === 'codex') {
      const unlockedRecipes = Object.values(RECIPES).filter((r) => isRecipeUnlocked(state, r.id));
      const sig = `codex:${unlockedRecipes.map((r) => r.id).join(',')}`;
      if (sig === this.lastDrawerSig) return;
      this.lastDrawerSig = sig;

      const cards = unlockedRecipes
        .map((r) => {
          const inStr = Object.entries(r.inputs)
            .map(([id, qty]) => `${qty} ${ITEMS[id as ItemId].short}`)
            .join(' + ');
          const outPerMin = Math.round((60 / r.craftTime) * r.outputCount);
          const outDef = ITEMS[r.output];
          const machineLabel = r.machine === 'refiner' ? 'Refiner' : 'Assembler';
          return `
            <div class="recipe-card">
              <div class="gear-header">
                <span>${escapeHtml(r.name)}</span>
                <span class="badge-owned">${outPerMin}/m · ${machineLabel}</span>
              </div>
              <div class="gear-benefit" style="margin-bottom:0;font-family:var(--font-mono);font-size:11px;">
                ${escapeHtml(inStr)} &rarr; <strong style="color:${outDef.color}">${r.outputCount} ${escapeHtml(outDef.short)}</strong> (${r.craftTime}s)
              </div>
            </div>
          `;
        })
        .join('');

      this.sideDrawerEl.innerHTML = `
        <div class="section-kicker">AIC PRODUCTION RATIOS</div>
        <div class="recipe-card">
          <div class="gear-header">
            <span>Golden Factory Ratios</span>
            <span class="badge-owned">TIPS</span>
          </div>
          <div class="gear-benefit" style="margin-bottom:0;font-family:var(--font-mono);font-size:10.5px;">
            • 2 Mining Rigs = 1 Full Belt (60/m)<br/>
            • 1 Seed Refiner -> 2 Planters = Infinite Vita-Pods<br/>
            • 1 Power Cell = 350 kW for 20s
          </div>
        </div>
        ${cards}
      `;
      return;
    }

    // Squad Armory tab
    const gears = Object.values(ARMORY_GEAR);
    const sig =
      'armory:' +
      gears
        .map((g) => {
          const owned = state.unlockedGear[g.id] ? '1' : '0';
          const tierOk = state.techTier >= g.unlockTier ? '1' : '0';
          const afford = canAffordCost(state.depot, g.cost) ? '1' : '0';
          return `${g.id}:${owned}:${tierOk}:${afford}`;
        })
        .join('|');

    if (sig === this.lastDrawerSig) return;
    this.lastDrawerSig = sig;

    this.sideDrawerEl.innerHTML = gears
      .map((g) => {
        const owned = state.unlockedGear[g.id];
        const tierLocked = g.unlockTier > state.techTier;
        const affordable = canAffordCost(state.depot, g.cost);
        const costText = formatCostSummary(g.cost);

        let actionMarkup = '';
        if (!owned) {
          if (tierLocked) {
            actionMarkup = `<div class="badge-locked">Unlocks at Sector Tier ${g.unlockTier} (${escapeHtml(costText)})</div>`;
          } else {
            actionMarkup = `
              <div style="font-family:var(--font-mono);font-size:10.5px;color:var(--text-secondary);margin-bottom:4px;">
                Cost: ${escapeHtml(costText)}
              </div>
              <button
                type="button"
                class="hud-btn primary"
                data-action="unlock-gear"
                data-gear-id="${g.id}"
                ${affordable ? '' : 'disabled'}
              >
                Craft &amp; Equip Team
              </button>
            `;
          }
        }

        return `
          <div class="gear-card">
            <div class="gear-header">
              <span>${escapeHtml(g.name)}</span>
              ${
                owned
                  ? '<span class="badge-owned">EQUIPPED</span>'
                  : `<span class="badge-locked">TIER ${g.unlockTier}</span>`
              }
            </div>
            <p class="gear-benefit">${escapeHtml(g.benefit)}</p>
            ${actionMarkup}
          </div>
        `;
      })
      .join('');
  }

  private updateBuildingInspector(state: WorldState): void {
    // Clean up stale building reference if demolished
    if (this.tools.selectedBuildingId !== null && !state.buildings[this.tools.selectedBuildingId]) {
      this.tools.selectedBuildingId = null;
    }

    const preconfigTool =
      this.tools.activeTool === 'refiner' ||
      this.tools.activeTool === 'assembler' ||
      this.tools.activeTool === 'stash_port'
        ? this.tools.activeTool
        : null;

    const selectedBuilding: BuildingEntity | null =
      this.tools.selectedBuildingId !== null
        ? (state.buildings[this.tools.selectedBuildingId] ?? null)
        : null;

    // Show pre-placement config if a configurable build tool is actively held (unless inspecting same machine type)
    const showPreconfig =
      preconfigTool !== null && (!selectedBuilding || selectedBuilding.type !== preconfigTool);

    if (!selectedBuilding && !showPreconfig) {
      if (this.lastInspectorSig !== 'hidden') {
        this.lastInspectorSig = 'hidden';
        this.lastInspectorLiveSig = '';
        this.inspectorEl.classList.add('hidden');
      }
      return;
    }

    this.inspectorEl.classList.remove('hidden');

    if (showPreconfig && preconfigTool) {
      const def = BUILDINGS[preconfigTool];
      const selectedRecipe =
        this.tools.selectedRecipeByMachine[preconfigTool] ?? defaultRecipeForBuilding(preconfigTool);
      const stashVal = this.tools.selectedStashFilter ?? '';
      const structSig = `pre:${preconfigTool}:${selectedRecipe ?? ''}:${stashVal}:${state.techTier}:${state.bootstrapDone ? 1 : 0}`;

      if (structSig === this.lastInspectorSig) return;
      this.lastInspectorSig = structSig;
      this.lastInspectorLiveSig = '';

      let controlHtml = '';
      if (preconfigTool === 'refiner' || preconfigTool === 'assembler') {
        const options = Object.values(RECIPES)
          .filter((r) => r.machine === preconfigTool && isRecipeUnlocked(state, r.id))
          .map(
            (r) =>
              `<option value="${r.id}" ${r.id === selectedRecipe ? 'selected' : ''}>${escapeHtml(r.name)} (${Math.round((60 / r.craftTime) * r.outputCount)}/m)</option>`
          )
          .join('');
        controlHtml = `
          <div class="inspector-row">
            <span class="section-kicker" style="margin-bottom:0;">DEFAULT PLACEMENT RECIPE</span>
            <select class="inspector-select" data-action="preconfig-recipe" data-machine="${preconfigTool}">
              ${options}
            </select>
          </div>
        `;
      } else if (preconfigTool === 'stash_port') {
        const itemOptions = ALL_ITEM_IDS.map(
          (id) =>
            `<option value="${id}" ${stashVal === id ? 'selected' : ''}>Source -> Output ${escapeHtml(ITEMS[id].name)}</option>`
        ).join('');
        controlHtml = `
          <div class="inspector-row">
            <span class="section-kicker" style="margin-bottom:0;">DEFAULT STASH I/O MODE</span>
            <select class="inspector-select" data-action="preconfig-stash">
              <option value="" ${stashVal === '' ? 'selected' : ''}>Sink -> Store in Depot</option>
              ${itemOptions}
            </select>
          </div>
        `;
      }

      this.inspectorEl.innerHTML = `
        <div class="section-kicker">PLACEMENT CONFIG</div>
        <div class="gear-header">
          <span>${escapeHtml(def.name)}</span>
          <span class="badge-owned">${def.powerDrawKw} kW</span>
        </div>
        <p class="gear-benefit">${escapeHtml(def.summary)}</p>
        ${controlHtml}
        <button type="button" class="hud-btn" style="width:100%;margin-top:10px;" data-action="close-inspector">
          Close [Esc]
        </button>
      `;
      return;
    }

    if (!selectedBuilding) return;

    const b = selectedBuilding;
    const def = BUILDINGS[b.type];
    const coreSig = b.coreOutFilters ? b.coreOutFilters.map((x) => x ?? '').join(',') : '';
    const structSig = `b:${b.id}:${b.type}:${b.recipeId ?? ''}:${b.filterItem ?? ''}:${coreSig}:${state.techTier}:${state.bootstrapDone ? 1 : 0}`;

    // Only rebuild controls DOM when building identity or selected recipe/filter configuration changes!
    if (structSig !== this.lastInspectorSig) {
      this.lastInspectorSig = structSig;
      this.lastInspectorLiveSig = '';

      let controlsHtml = '';
      if (b.type === 'refiner' || b.type === 'assembler') {
        const curRecipe = b.recipeId ?? defaultRecipeForBuilding(b.type);
        const options = Object.values(RECIPES)
          .filter((r) => r.machine === b.type && isRecipeUnlocked(state, r.id))
          .map(
            (r) =>
              `<option value="${r.id}" ${r.id === curRecipe ? 'selected' : ''}>${escapeHtml(r.name)} (${Math.round((60 / r.craftTime) * r.outputCount)}/m)</option>`
          )
          .join('');
        controlsHtml = `
          <div class="inspector-row">
            <span class="section-kicker" style="margin-bottom:0;">ACTIVE RECIPE</span>
            <select
              class="inspector-select"
              data-action="config-recipe"
              data-building-id="${b.id}"
              data-machine="${b.type}"
            >
              ${options}
            </select>
          </div>
        `;
      } else if (b.type === 'stash_port') {
        const curFilter = b.filterItem ?? '';
        const itemOptions = ALL_ITEM_IDS.map(
          (id) =>
            `<option value="${id}" ${curFilter === id ? 'selected' : ''}>Source -> Output ${escapeHtml(ITEMS[id].name)}</option>`
        ).join('');
        controlsHtml = `
          <div class="inspector-row">
            <span class="section-kicker" style="margin-bottom:0;">WIRELESS DEPOT PROTOCOL</span>
            <select
              class="inspector-select"
              data-action="config-stash"
              data-building-id="${b.id}"
            >
              <option value="" ${curFilter === '' ? 'selected' : ''}>Sink -> Store in Depot</option>
              ${itemOptions}
            </select>
          </div>
        `;
      } else if (b.type === 'anchor_core' || b.type === 'outpost_alpha') {
        const filters = b.coreOutFilters ?? [null, null, null, null];
        const spouts = ([0, 1, 2, 3] as const)
          .map((dir) => {
            const cur = filters[dir] ?? '';
            const opts = ALL_ITEM_IDS.map(
              (id) =>
                `<option value="${id}" ${cur === id ? 'selected' : ''}>Output ${escapeHtml(ITEMS[id].name)}</option>`
            ).join('');
            return `
              <div class="inspector-row" style="margin-top:6px;">
                <span style="font-family:var(--font-mono);font-size:10.5px;color:var(--text-secondary);">
                  ${CORE_SPOUT_LABELS[dir]}
                </span>
                <select
                  class="inspector-select"
                  data-action="config-core-spout"
                  data-building-id="${b.id}"
                  data-dir="${dir}"
                >
                  <option value="" ${cur === '' ? 'selected' : ''}>Closed (Accept Input Only)</option>
                  ${opts}
                </select>
              </div>
            `;
          })
          .join('');
        controlsHtml = `
          <div style="margin-top:6px;">
            <div class="section-kicker" style="margin-bottom:2px;">DIRECTIONAL DEPOT SPOUTS</div>
            ${spouts}
          </div>
        `;
      }

      this.inspectorEl.innerHTML = `
        <div class="section-kicker">FACILITY INSPECTOR</div>
        <div class="gear-header">
          <span>${escapeHtml(def.name)}</span>
          <span data-insp-status style="font-family:var(--font-mono);font-size:10.5px;"></span>
        </div>
        <p class="gear-benefit" style="margin-bottom:6px;">${escapeHtml(def.summary)}</p>
        <div
          data-insp-buffers
          style="font-family:var(--font-mono);font-size:11px;color:var(--text-secondary);padding:6px 8px;border-radius:4px;background:rgba(0,0,0,0.25);"
        ></div>
        ${controlsHtml}
        <button type="button" class="hud-btn" style="width:100%;margin-top:10px;" data-action="close-inspector">
          Close [Esc]
        </button>
      `;
    }

    // Update live telemetry text nodes without touching <select> elements
    const inParts = Object.entries(b.inputs)
      .filter(([, count]) => (count ?? 0) > 0)
      .map(([id, count]) => `${count} ${ITEMS[id as ItemId].short}`);
    const outPart =
      b.outputItem && b.outputCount > 0
        ? `${b.outputCount} ${ITEMS[b.outputItem].short}`
        : b.beltItem
          ? `1 ${ITEMS[b.beltItem.item].short}`
          : 'Empty';
    const pct = Math.round(b.progress * 100);
    const liveSig = `${b.status}:${b.powered ? 1 : 0}:${Math.ceil(b.hp)}:${inParts.join(',')}:${outPart}:${pct}:${state.spireCoresDelivered}`;

    if (liveSig !== this.lastInspectorLiveSig) {
      this.lastInspectorLiveSig = liveSig;
      const statusEl = this.inspectorEl.querySelector<HTMLElement>('[data-insp-status]');
      const bufEl = this.inspectorEl.querySelector<HTMLElement>('[data-insp-buffers]');
      if (statusEl) {
        const st = formatStatusLabel(b.status, b.powered);
        statusEl.textContent = st.text;
        statusEl.style.color = st.color;
      }
      if (bufEl) {
        if (b.type === 'orbital_spire') {
          bufEl.textContent = `Stabilizer Cores Fed: ${state.spireCoresDelivered} / 20 · Integrity ${Math.ceil(b.hp)}/${b.maxHp}`;
        } else if (b.type === 'anchor_core' || b.type === 'outpost_alpha') {
          bufEl.textContent = `Grid Hub Integrity: ${Math.ceil(b.hp)}/${b.maxHp} · Shared Team Depot Linked`;
        } else {
          const inLabel = inParts.length > 0 ? inParts.join(', ') : 'None';
          bufEl.textContent = `In: ${inLabel} · Out: ${outPart} · Cycle: ${pct}%`;
        }
      }
    }
  }

  private updateBlueprintBar(state: WorldState): void {
    const activeBpId = this.tools.activeBlueprint?.id ?? '';
    const copyActive = this.tools.activeTool === 'copy_bp' ? '1' : '0';
    const sig = `${copyActive}|${activeBpId}|${state.blueprints.map((b) => `${b.id}:${b.name}`).join('|')}`;

    if (sig === this.lastBpSig) return;
    this.lastBpSig = sig;

    const chips = state.blueprints
      .map((bp) => {
        const isActive = bp.id === activeBpId;
        return `
          <button
            type="button"
            class="bp-chip ${isActive ? 'active' : ''}"
            data-action="select-bp"
            data-bp-id="${escapeHtml(bp.id)}"
            title="Shared by ${escapeHtml(bp.author)} (${bp.entries.length} facilities)"
          >
            ${escapeHtml(bp.name)}
          </button>
        `;
      })
      .join('');

    this.blueprintBarEl.innerHTML = `
      <button
        type="button"
        class="bp-chip ${this.tools.activeTool === 'copy_bp' ? 'active' : ''}"
        data-action="copy-bp"
        title="Drag a box over built facilities to save a Shared Team Blueprint [C]"
      >
        Copy Module [C]
      </button>
      ${chips}
    `;
  }

  private updateBuildHotbar(state: WorldState): void {
    const activeKey = this.tools.activeBlueprint
      ? `bp:${this.tools.activeBlueprint.id}`
      : `tool:${this.tools.activeTool ?? 'inspect'}`;

    const unlockBits = HOTBAR_BUILDING_ORDER.map((t) =>
      isBuildingUnlocked(state, t) ? '1' : '0'
    ).join('');

    const sig = `${activeKey}|${unlockBits}|rot:${this.tools.rotation}`;
    if (sig === this.lastHotbarSig) return;
    this.lastHotbarSig = sig;

    const inspectActive = this.tools.activeTool === null && this.tools.activeBlueprint === null;
    const demolishActive = this.tools.activeTool === 'demolish';

    const utilitySlots = `
      <button
        type="button"
        class="tool-slot ${inspectActive ? 'active' : ''}"
        data-action="select-tool"
        data-tool="inspect"
        title="Inspect facilities, configure recipes/spouts, harvest nodes, or fire blaster [Esc]"
      >
        <div class="tool-top"><span>[Esc]</span><span>ACT</span></div>
        <div class="tool-name">Inspect</div>
        <div class="tool-cost">Select / Aim</div>
      </button>
      <button
        type="button"
        class="tool-slot ${demolishActive ? 'active' : ''}"
        data-action="select-tool"
        data-tool="demolish"
        title="Demolish built facilities (100% refund) or cancel ghosts [X]"
      >
        <div class="tool-top"><span>[X]</span><span>DEL</span></div>
        <div class="tool-name">Demolish</div>
        <div class="tool-cost">100% Refund</div>
      </button>
    `;

    const buildingSlots = HOTBAR_BUILDING_ORDER.map((type) => {
      const def = BUILDINGS[type];
      const unlocked = isBuildingUnlocked(state, type);
      const active = this.tools.activeBlueprint === null && this.tools.activeTool === type;
      const costLabel = unlocked
        ? formatCostSummary(def.cost)
        : def.requireBootstrap && !state.bootstrapDone
          ? 'Phase 1 Req'
          : `Tier ${def.unlockTier}`;

      return `
        <button
          type="button"
          class="tool-slot ${active ? 'active' : ''} ${unlocked ? '' : 'locked'}"
          data-action="select-tool"
          data-tool="${type}"
          title="${escapeHtml(def.name)} — ${escapeHtml(def.summary)}"
        >
          <div class="tool-top">
            <span>[${escapeHtml(def.hotkey ?? '')}]</span>
            <span>${def.w}&times;${def.h}</span>
          </div>
          <div class="tool-name">${escapeHtml(shortHotbarName(def))}</div>
          <div class="tool-cost">${escapeHtml(costLabel)}</div>
        </button>
      `;
    }).join('');

    this.buildHotbarEl.innerHTML = utilitySlots + buildingSlots;
  }

  private updateWorldLabels(camera: THREE.Camera, labels: WorldLabelItem[]): void {
    this.seenLabelIds.clear();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    for (const item of labels) {
      this.seenLabelIds.add(item.id);
      this.projVec.set(item.worldX, item.worldY, item.worldZ).project(camera);

      const inFront = this.projVec.z >= -1 && this.projVec.z <= 1;
      const onScreen =
        inFront && Math.abs(this.projVec.x) <= 1.08 && Math.abs(this.projVec.y) <= 1.08;

      let entry = this.labelPool.get(item.id);
      if (!onScreen) {
        if (entry && entry.visible) {
          entry.visible = false;
          entry.el.style.display = 'none';
        }
        continue;
      }

      if (!entry) {
        const el = document.createElement('div');
        el.className = item.isPing ? 'world-tag ping' : 'world-tag';
        el.textContent = item.text;
        if (item.color) {
          el.style.borderColor = item.color;
          if (!item.isPing) {
            el.style.color = item.color;
          }
        }
        this.worldLabelsLayer.appendChild(el);
        entry = {
          el,
          lastText: item.text,
          lastColor: item.color ?? '',
          lastPing: Boolean(item.isPing),
          visible: true,
        };
        this.labelPool.set(item.id, entry);
      } else {
        if (!entry.visible) {
          entry.visible = true;
          entry.el.style.display = 'block';
        }
        const isPing = Boolean(item.isPing);
        if (entry.lastPing !== isPing) {
          entry.lastPing = isPing;
          entry.el.className = isPing ? 'world-tag ping' : 'world-tag';
        }
        if (entry.lastText !== item.text) {
          entry.lastText = item.text;
          entry.el.textContent = item.text;
        }
        const col = item.color ?? '';
        if (entry.lastColor !== col) {
          entry.lastColor = col;
          entry.el.style.borderColor = col;
          if (!isPing) {
            entry.el.style.color = col;
          }
        }
      }

      const px = (this.projVec.x * 0.5 + 0.5) * vw;
      const py = (-this.projVec.y * 0.5 + 0.5) * vh;
      entry.el.style.left = `${px.toFixed(1)}px`;
      entry.el.style.top = `${py.toFixed(1)}px`;
    }

    for (const [id, entry] of this.labelPool) {
      if (!this.seenLabelIds.has(id)) {
        entry.el.remove();
        this.labelPool.delete(id);
      }
    }
  }
}
