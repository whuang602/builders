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
import {
  renderChevronSvg,
  renderGearIcon,
  renderItemIcon,
  renderToolIcon,
} from './icons.ts';

/**
 * Strict sequential left-to-right physical keyboard order: 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, -, =
 */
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
  dirEl: HTMLSpanElement;
  textEl: HTMLSpanElement;
  lastText: string;
  lastColor: string;
  lastClassName: string;
  lastDir: string;
  lastTransform: string;
  lastOpacity: string;
  cachedW: number;
  cachedH: number;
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

function renderInlineCostChips(
  cost: Partial<Record<ItemId, number>>,
  depot?: Record<ItemId, number>,
  iconSize = 14,
  includeShortName = true
): string {
  const entries = Object.entries(cost).filter(([, qty]) => Boolean(qty)) as Array<[ItemId, number]>;
  if (entries.length === 0) {
    return '<span class="cost-chip">Free</span>';
  }
  return entries
    .map(([itemId, qty]) => {
      const def = ITEMS[itemId];
      const have = depot ? (depot[itemId] ?? 0) : qty;
      const shortClass = depot && have < qty ? ' is-short' : '';
      return `<span class="cost-chip${shortClass}" title="${escapeHtml(def.name)}: ${have} / ${qty}">${renderItemIcon(itemId, iconSize)}<span class="cost-qty">${qty}</span>${includeShortName ? `<span class="cost-name">${escapeHtml(def.short)}</span>` : ''}</span>`;
    })
    .join('');
}

function formatStatusLabel(status: MachineStatus, powered: boolean): { text: string; color: string } {
  if (!powered && status === 'no_power') {
    return { text: 'NO POWER', color: 'var(--signal-danger)' };
  }
  switch (status) {
    case 'working':
      return { text: 'WORKING', color: 'var(--signal-emerald)' };
    case 'starved':
      return { text: 'STARVED · AWAITING INPUT', color: 'var(--signal-amber)' };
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
    case 'splitter':
      return 'Splitter';
    case 'merger':
      return 'Merger';
    case 'belt_bridge':
      return 'Bridge';
    case 'mining_rig':
      return 'Miner';
    case 'refiner':
      return 'Refiner';
    case 'relay_pylon':
      return 'Relay';
    case 'assembler':
      return 'Assembler';
    case 'thermal_bank':
      return 'Thermal';
    case 'planter':
      return 'Planter';
    case 'pulse_turret':
      return 'Turret';
    case 'stash_port':
      return 'Stash';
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
  private readonly topbarEl: HTMLElement;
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

  private readonly rightRailEl: HTMLElement;
  private readonly panelTabsEl: HTMLElement;
  private readonly tabArmoryBtn: HTMLButtonElement;
  private readonly tabCodexBtn: HTMLButtonElement;
  private readonly tabControlsBtn: HTMLButtonElement;
  private readonly tabCollapseBtn: HTMLButtonElement | null;
  private readonly sideDrawerEl: HTMLElement;
  private readonly inspectorEl: HTMLElement;

  private readonly minimapPanelEl: HTMLElement | null;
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
  private lastTopbarOffsetPx = 0;

  private activeTab: 'armory' | 'codex' | 'controls' = 'armory';
  private drawerCollapsed = false;
  private userDrawerCollapsedPref = false;
  private inspectorActive = false;

  private readonly labelPool = new Map<string, PooledLabelEntry>();
  private readonly seenLabelIds = new Set<string>();
  private readonly projVec = new THREE.Vector3();
  private readonly activeToasts: ActiveToast[] = [];
  private readonly hudObstacleRects: DOMRect[] = [];

  constructor(net: NetClient, tools: ClientToolState, onToggleCamera: () => void) {
    this.net = net;
    this.tools = tools;
    this.onToggleCamera = onToggleCamera;

    this.worldLabelsLayer = this.mustEl('world-labels-layer');
    this.topbarEl = this.mustEl('hud-topbar');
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

    this.rightRailEl = this.mustEl('hud-right-rail');
    this.tabArmoryBtn = this.mustEl('tab-btn-armory') as HTMLButtonElement;
    this.tabCodexBtn = this.mustEl('tab-btn-codex') as HTMLButtonElement;
    this.tabControlsBtn = this.mustEl('tab-btn-controls') as HTMLButtonElement;
    this.tabCollapseBtn = document.getElementById('tab-btn-collapse') as HTMLButtonElement | null;
    this.panelTabsEl = (this.rightRailEl.querySelector('.panel-tabs') as HTMLElement | null) ?? this.rightRailEl;
    this.sideDrawerEl = this.mustEl('side-drawer-body');
    this.inspectorEl = this.mustEl('building-inspector');

    this.minimapPanelEl = document.getElementById('minimap-panel');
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
    // Run inspector first so auto-collapse/restore updates drawerCollapsed on the same frame
    this.updateBuildingInspector(state);
    this.updateRightDrawer(state);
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

  private applyDrawerCollapsed(collapsed: boolean): void {
    this.drawerCollapsed = collapsed;
    this.sideDrawerEl.classList.toggle('hidden', collapsed);
    this.rightRailEl.classList.toggle('drawer-collapsed', collapsed);
    if (this.tabCollapseBtn) {
      this.tabCollapseBtn.textContent = collapsed ? '▾' : '▴';
      this.tabCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
      this.tabCollapseBtn.title = collapsed ? 'Expand right drawer' : 'Collapse right drawer';
    }
    if (!collapsed) {
      this.lastDrawerSig = '';
    }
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

    // Right Drawer Tabs + Collapse Toggle
    const setTab = (tab: 'armory' | 'codex' | 'controls'): void => {
      const sameTab = this.activeTab === tab;
      this.activeTab = tab;
      this.tabArmoryBtn.classList.toggle('active', tab === 'armory');
      this.tabCodexBtn.classList.toggle('active', tab === 'codex');
      this.tabControlsBtn.classList.toggle('active', tab === 'controls');

      // If a clicked facility was being inspected, dismiss it when user switches to a drawer tab
      if (this.tools.selectedBuildingId !== null) {
        this.tools.selectedBuildingId = null;
        this.inspectorActive = false;
        this.lastInspectorSig = 'hidden';
        this.lastInspectorLiveSig = '';
        this.inspectorEl.classList.add('hidden');
      }

      if (this.drawerCollapsed) {
        this.userDrawerCollapsedPref = false;
        this.applyDrawerCollapsed(false);
        this.updateRightDrawer(this.net.state);
      } else if (sameTab && this.inspectorActive) {
        this.applyDrawerCollapsed(true);
      } else {
        this.userDrawerCollapsedPref = false;
        this.updateRightDrawer(this.net.state);
      }
    };

    this.tabArmoryBtn.addEventListener('click', () => setTab('armory'));
    this.tabCodexBtn.addEventListener('click', () => setTab('codex'));
    this.tabControlsBtn.addEventListener('click', () => setTab('controls'));

    if (this.tabCollapseBtn) {
      this.tabCollapseBtn.addEventListener('click', () => {
        const nextCollapsed = !this.drawerCollapsed;
        if (!this.inspectorActive) {
          this.userDrawerCollapsedPref = nextCollapsed;
        }
        this.applyDrawerCollapsed(nextCollapsed);
        if (!nextCollapsed) {
          this.updateRightDrawer(this.net.state);
        }
      });
    }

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

    // 2. Shared Depot Strip with Crisp 15px Item SVGs & Multi-Row Wrap Support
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
          const tooltip = `${def.name}: ${qty}${rate > 0 ? ` (+${rate}/min)` : ''}`;
          return `<div class="depot-chip" title="${escapeHtml(tooltip)}">
            ${renderItemIcon(id, 15)}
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
      this.powerReadoutEl.classList.toggle('overlay-active', this.tools.showPowerOverlay);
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
      this.btnToggleBotEl.classList.toggle('active', botActive);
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
        <span class="tabular">${secs}s</span>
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
              <span class="req-label">${renderItemIcon('stabilizer_core', 16)}<span>All Sector Contracts</span></span>
              <span class="req-val">COMPLETED</span>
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
          <span class="req-label">${renderItemIcon(itemId, 16)}<span>${escapeHtml(ITEMS[itemId].name)}</span></span>
          <span class="req-val">${have} / ${needed}</span>
        </div>
      `);
    }

    if (active.requiresOutpostPower) {
      if (!outpostPowered) allMet = false;
      rowsHtml.push(`
        <div class="req-row ${outpostPowered ? 'met' : 'unmet'}">
          <span class="req-label">${renderToolIcon('relay_pylon', 16)}<span>Outpost Alpha Grid</span></span>
          <span class="req-val">${outpostPowered ? 'LINKED' : 'UNPOWERED'}</span>
        </div>
      `);
    }

    if (active.requiresSpirePower) {
      if (!spirePowered) allMet = false;
      rowsHtml.push(`
        <div class="req-row ${spirePowered ? 'met' : 'unmet'}">
          <span class="req-label">${renderToolIcon('orbital_spire', 16)}<span>Orbital Spire Grid</span></span>
          <span class="req-val">${spirePowered ? 'LINKED' : 'UNPOWERED'}</span>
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
      <p class="contract-reward">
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
        return `${p.id}:${p.name}:${p.color}:${status}:${Math.ceil(p.hp)}:${p.maxHp}`;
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

        const isYou = p.id === this.net.playerId;
        const hpCur = Math.max(0, Math.ceil(p.hp));
        const hpMax = Math.max(1, Math.ceil(p.maxHp));
        const hpPct = Math.max(0, Math.min(100, Math.round((hpCur / hpMax) * 100)));
        const hpState =
          hpPct <= 35 ? 'critical' : hpPct <= 68 ? 'caution' : 'nominal';

        return `
          <div class="roster-item ${isYou ? 'is-local' : ''}">
            <div class="roster-row-top">
              <span class="roster-ident">
                <span class="roster-dot" style="background:${p.color}"></span>
                <span class="roster-name">${escapeHtml(p.name)}</span>
                ${isYou ? '<span class="roster-you">YOU</span>' : ''}
              </span>
              <span class="roster-activity">${escapeHtml(activity)}</span>
            </div>
            <div class="roster-hp-row" title="Suit Integrity: ${hpCur} / ${hpMax} HP">
              <span class="roster-hp-label">SUIT</span>
              <div class="roster-hp-track">
                <div class="roster-hp-fill ${hpState}" style="width:${hpPct}%"></div>
              </div>
              <span class="roster-hp-val ${hpState}">${hpCur}/${hpMax}</span>
            </div>
          </div>
        `;
      })
      .join('');

    this.coopRosterEl.innerHTML = `
      <div class="section-kicker">CO-OP SQUAD (${players.length})</div>
      <div class="roster-list">${rows}</div>
      <div class="roster-hint">
        Share Room invite above to synchronize live co-op pioneers.
      </div>
    `;
  }

  private updateRightDrawer(state: WorldState): void {
    if (this.drawerCollapsed) return;

    if (this.activeTab === 'controls') {
      const sig = 'controls-v2';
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
          const inHtml = Object.entries(r.inputs)
            .map(([id, qty]) => {
              const itemId = id as ItemId;
              return `<span class="recipe-io-chip">${renderItemIcon(itemId, 16)}<span class="tabular">${qty}</span><span>${escapeHtml(ITEMS[itemId].short)}</span></span>`;
            })
            .join('<span class="recipe-plus">+</span>');

          const outPerMin = Math.round((60 / r.craftTime) * r.outputCount);
          const outDef = ITEMS[r.output];
          const machineLabel = r.machine === 'refiner' ? 'Refiner' : 'Assembler';

          return `
            <div class="recipe-card">
              <div class="gear-header">
                <span>${escapeHtml(r.name)}</span>
                <span class="badge-owned tabular">${outPerMin}/m · ${machineLabel}</span>
              </div>
              <div class="recipe-flow">
                ${inHtml}
                <span class="recipe-arrow">${renderChevronSvg(12)}</span>
                <span class="recipe-io-chip is-output" style="color:${outDef.color}">
                  ${renderItemIcon(r.output, 16)}
                  <strong class="tabular">${r.outputCount} ${escapeHtml(outDef.short)}</strong>
                </span>
                <span class="recipe-cycle tabular">(${r.craftTime}s)</span>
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
            <span class="badge-owned">TELEMETRY</span>
          </div>
          <div class="ratio-notes">
            <div>2 Mining Rigs ${renderChevronSvg(11)} 1 Full Belt (60/m)</div>
            <div>1 Seed Refiner ${renderChevronSvg(11)} 2 Planters = Net +Vita</div>
            <div>1 Power Cell ${renderChevronSvg(11)} 350 kW for 20s</div>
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
          const itemBits = Object.entries(g.cost)
            .map(([k, q]) => ((state.depot[k as ItemId] ?? 0) >= (q ?? 0) ? '1' : '0'))
            .join('');
          return `${g.id}:${owned}:${tierOk}:${afford}:${itemBits}`;
        })
        .join('|');

    if (sig === this.lastDrawerSig) return;
    this.lastDrawerSig = sig;

    this.sideDrawerEl.innerHTML = gears
      .map((g) => {
        const owned = state.unlockedGear[g.id];
        const tierLocked = g.unlockTier > state.techTier;
        const affordable = canAffordCost(state.depot, g.cost);

        let actionMarkup = '';
        if (!owned) {
          if (tierLocked) {
            actionMarkup = `
              <div class="armory-cost-row locked">
                <span class="badge-locked">Unlocks Tier ${g.unlockTier}:</span>
                <div class="cost-chip-group">${renderInlineCostChips(g.cost, undefined, 14, true)}</div>
              </div>
            `;
          } else {
            actionMarkup = `
              <div class="armory-cost-row">
                <span class="cost-kicker">COST</span>
                <div class="cost-chip-group">${renderInlineCostChips(g.cost, state.depot, 16, true)}</div>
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
              <span class="gear-title-wrap">${renderGearIcon(g.id, 16)}<span>${escapeHtml(g.name)}</span></span>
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

  private renderRecipePreviewStrip(recipeId: RecipeId | undefined): string {
    if (!recipeId || !RECIPES[recipeId]) return '';
    const r = RECIPES[recipeId];
    const inHtml = Object.entries(r.inputs)
      .map(([id, qty]) => {
        const itemId = id as ItemId;
        return `<span class="recipe-io-chip">${renderItemIcon(itemId, 16)}<span class="tabular">${qty}</span><span>${escapeHtml(ITEMS[itemId].short)}</span></span>`;
      })
      .join('<span class="recipe-plus">+</span>');
    const outDef = ITEMS[r.output];
    return `
      <div class="inspector-recipe-preview">
        ${inHtml}
        <span class="recipe-arrow">${renderChevronSvg(12)}</span>
        <span class="recipe-io-chip is-output" style="color:${outDef.color}">
          ${renderItemIcon(r.output, 16)}
          <strong class="tabular">${r.outputCount} ${escapeHtml(outDef.short)}</strong>
        </span>
      </div>
    `;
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
      if (this.inspectorActive) {
        this.inspectorActive = false;
        this.applyDrawerCollapsed(this.userDrawerCollapsedPref);
      }
      if (this.lastInspectorSig !== 'hidden') {
        this.lastInspectorSig = 'hidden';
        this.lastInspectorLiveSig = '';
        this.inspectorEl.classList.add('hidden');
      }
      return;
    }

    // Auto-collapse #side-drawer-body when #building-inspector opens so they never crush vertically
    if (!this.inspectorActive) {
      this.inspectorActive = true;
      this.applyDrawerCollapsed(true);
    }

    this.inspectorEl.classList.remove('hidden');

    if (showPreconfig && preconfigTool) {
      const def = BUILDINGS[preconfigTool];
      const selectedRecipe =
        this.tools.selectedRecipeByMachine[preconfigTool] ?? defaultRecipeForBuilding(preconfigTool);
      const stashVal = (this.tools.selectedStashFilter ?? '') as ItemId | '';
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
            ${this.renderRecipePreviewStrip(selectedRecipe)}
          </div>
        `;
      } else if (preconfigTool === 'stash_port') {
        const itemOptions = ALL_ITEM_IDS.map(
          (id) =>
            `<option value="${id}" ${stashVal === id ? 'selected' : ''}>Source \u2192 Output ${escapeHtml(ITEMS[id].name)}</option>`
        ).join('');
        const stashPreview =
          stashVal && ITEMS[stashVal]
            ? `<div class="inspector-recipe-preview"><span class="recipe-io-chip">Depot</span><span class="recipe-arrow">${renderChevronSvg(12)}</span><span class="recipe-io-chip">${renderItemIcon(stashVal, 16)}<span>${escapeHtml(ITEMS[stashVal].name)}</span></span></div>`
            : `<div class="inspector-recipe-preview"><span class="recipe-io-chip">Belt Input</span><span class="recipe-arrow">${renderChevronSvg(12)}</span><span class="recipe-io-chip">Shared Depot</span></div>`;
        controlHtml = `
          <div class="inspector-row">
            <span class="section-kicker" style="margin-bottom:0;">DEFAULT STASH I/O MODE</span>
            <select class="inspector-select" data-action="preconfig-stash">
              <option value="" ${stashVal === '' ? 'selected' : ''}>Sink \u2192 Store in Depot</option>
              ${itemOptions}
            </select>
            ${stashPreview}
          </div>
        `;
      }

      this.inspectorEl.innerHTML = `
        <div class="section-kicker">PLACEMENT CONFIG</div>
        <div class="gear-header">
          <span class="gear-title-wrap">${renderToolIcon(preconfigTool, 18)}<span>${escapeHtml(def.name)}</span></span>
          <span class="badge-owned tabular">${def.powerDrawKw} kW</span>
        </div>
        <p class="gear-benefit insp-summary">${escapeHtml(def.summary.replace(/->/g, '\u2192'))}</p>
        ${controlHtml}
        <button type="button" class="hud-btn subtle insp-close-btn" data-action="close-inspector">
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
            ${this.renderRecipePreviewStrip(curRecipe)}
          </div>
        `;
      } else if (b.type === 'stash_port') {
        const curFilter = b.filterItem ?? '';
        const itemOptions = ALL_ITEM_IDS.map(
          (id) =>
            `<option value="${id}" ${curFilter === id ? 'selected' : ''}>Source \u2192 Output ${escapeHtml(ITEMS[id].name)}</option>`
        ).join('');
        controlsHtml = `
          <div class="inspector-row">
            <span class="section-kicker" style="margin-bottom:0;">WIRELESS DEPOT PROTOCOL</span>
            <select
              class="inspector-select"
              data-action="config-stash"
              data-building-id="${b.id}"
            >
              <option value="" ${curFilter === '' ? 'selected' : ''}>Sink \u2192 Store in Depot</option>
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
                `<option value="${id}" ${cur === id ? 'selected' : ''}>Output \u2192 ${escapeHtml(ITEMS[id].name)}</option>`
            ).join('');
            const spoutBadge =
              cur && ITEMS[cur]
                ? `<span class="spout-active-item">${renderItemIcon(cur, 14)}<span>${escapeHtml(ITEMS[cur].short)}</span></span>`
                : '<span class="spout-closed-tag">IN ONLY</span>';
            return `
              <div class="inspector-row">
                <div class="spout-label-row">
                  <span>${CORE_SPOUT_LABELS[dir]}</span>
                  ${spoutBadge}
                </div>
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
          <div class="spouts-group">
            <div class="section-kicker" style="margin-bottom:1px;">DIRECTIONAL DEPOT SPOUTS</div>
            ${spouts}
          </div>
        `;
      }

      this.inspectorEl.innerHTML = `
        <div class="section-kicker">FACILITY INSPECTOR</div>
        <div class="gear-header">
          <span class="gear-title-wrap">${renderToolIcon(b.type, 18)}<span>${escapeHtml(def.name)}</span></span>
          <span data-insp-status class="insp-status-tag"></span>
        </div>
        <p class="gear-benefit insp-summary">${escapeHtml(def.summary.replace(/->/g, '\u2192'))}</p>
        <div data-insp-buffers class="insp-buffers-box"></div>
        ${controlsHtml}
        <button type="button" class="hud-btn subtle insp-close-btn" data-action="close-inspector">
          Close [Esc]
        </button>
      `;
    }

    // Update live telemetry buffers with crisp SVG icons without touching <select> elements
    const inEntries = (Object.entries(b.inputs) as Array<[ItemId, number | undefined]>).filter(
      ([, count]) => (count ?? 0) > 0
    );
    const inSig = inEntries.map(([id, c]) => `${id}:${c}`).join(',');
    const outItem: ItemId | null =
      b.outputItem && b.outputCount > 0
        ? b.outputItem
        : b.beltItem
          ? b.beltItem.item
          : null;
    const outCount = b.outputItem && b.outputCount > 0 ? b.outputCount : b.beltItem ? 1 : 0;
    const pct = Math.round(b.progress * 100);
    const liveSig = `${b.status}:${b.powered ? 1 : 0}:${Math.ceil(b.hp)}:${inSig}:${outItem ?? 'none'}:${outCount}:${pct}:${state.spireCoresDelivered}`;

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
          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span class="recipe-io-chip">${renderItemIcon('stabilizer_core', 16)}<span class="tabular">${state.spireCoresDelivered} / 20</span><span>Cores</span></span>
              <span class="tabular">HP ${Math.ceil(b.hp)}/${b.maxHp}</span>
            </div>
          `;
        } else if (b.type === 'anchor_core' || b.type === 'outpost_alpha') {
          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span>Shared Depot Hub Linked</span>
              <span class="tabular">HP ${Math.ceil(b.hp)}/${b.maxHp}</span>
            </div>
          `;
        } else {
          const inMarkup =
            inEntries.length > 0
              ? inEntries
                  .map(
                    ([id, count]) =>
                      `<span class="recipe-io-chip">${renderItemIcon(id, 16)}<span class="tabular">${count}</span><span>${escapeHtml(ITEMS[id].short)}</span></span>`
                  )
                  .join(' ')
              : '<span class="insp-empty">Empty</span>';

          const outMarkup =
            outItem && outCount > 0
              ? `<span class="recipe-io-chip">${renderItemIcon(outItem, 16)}<span class="tabular">${outCount}</span><span>${escapeHtml(ITEMS[outItem].short)}</span></span>`
              : '<span class="insp-empty">Empty</span>';

          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span class="insp-io-side"><span class="insp-io-tag">IN</span>${inMarkup}</span>
              <span class="recipe-arrow">${renderChevronSvg(12)}</span>
              <span class="insp-io-side"><span class="insp-io-tag">OUT</span>${outMarkup}</span>
              <span class="insp-cycle tabular">${pct}%</span>
            </div>
            <div class="insp-progress-track"><div class="insp-progress-fill" style="width:${pct}%"></div></div>
          `;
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

    const slotStates = HOTBAR_BUILDING_ORDER.map((t) => {
      const def = BUILDINGS[t];
      const unlocked = isBuildingUnlocked(state, t) ? '1' : '0';
      const afford = canAffordCost(state.depot, def.cost) ? '1' : '0';
      const partBits = Object.entries(def.cost)
        .map(([itemKey, qty]) => ((state.depot[itemKey as ItemId] ?? 0) >= (qty ?? 0) ? '1' : '0'))
        .join('');
      return `${unlocked}${afford}${partBits}`;
    }).join('|');

    const sig = `${activeKey}|${slotStates}|rot:${this.tools.rotation}|t:${state.techTier}|b:${state.bootstrapDone ? 1 : 0}`;
    if (sig === this.lastHotbarSig) return;
    this.lastHotbarSig = sig;

    const inspectActive = this.tools.activeTool === null && this.tools.activeBlueprint === null;
    const demolishActive = this.tools.activeTool === 'demolish';

    const toolsGroupHtml = `
      <div class="hotbar-group">
        <div class="hotbar-group-label">Tools</div>
        <div class="hotbar-group-slots">
          <button
            type="button"
            class="tool-slot ${inspectActive ? 'active' : ''}"
            data-action="select-tool"
            data-tool="inspect"
            title="Inspect facilities, configure recipes/spouts, harvest nodes, or fire blaster [Esc]"
          >
            <div class="tool-top"><span class="tool-key">Esc</span><span class="tool-dim">ACT</span></div>
            <div class="tool-icon-wrap">${renderToolIcon('inspect', 22)}</div>
            <div class="tool-name">Inspect</div>
            <div class="tool-cost">Select</div>
          </button>
          <button
            type="button"
            class="tool-slot ${demolishActive ? 'active demolish-mode' : ''}"
            data-action="select-tool"
            data-tool="demolish"
            title="Demolish built facilities (100% refund) or cancel ghosts [X]"
          >
            <div class="tool-top"><span class="tool-key">X</span><span class="tool-dim">DEL</span></div>
            <div class="tool-icon-wrap">${renderToolIcon('demolish', 22)}</div>
            <div class="tool-name">Demolish</div>
            <div class="tool-cost">Refund</div>
          </button>
        </div>
      </div>
    `;

    const buildSlotsHtml = HOTBAR_BUILDING_ORDER.map((type) => {
      const def = BUILDINGS[type];
      const unlocked = isBuildingUnlocked(state, type);
      const affordable = unlocked && canAffordCost(state.depot, def.cost);
      const active = this.tools.activeBlueprint === null && this.tools.activeTool === type;

      let costHtml = '';
      if (!unlocked) {
        const lockText =
          def.requireBootstrap && !state.bootstrapDone
            ? 'Phase 1'
            : `Tier ${def.unlockTier}`;
        costHtml = `<span class="tool-lock-tag">${escapeHtml(lockText)}</span>`;
      } else {
        costHtml = renderInlineCostChips(def.cost, state.depot, 12, false);
      }

      const catClass =
        def.category === 'logistics'
          ? 'logistics'
          : def.category === 'production'
            ? 'production'
            : 'power';

      const stateClasses = [
        'tool-slot',
        `cat-${catClass}`,
        active ? 'active' : '',
        unlocked ? '' : 'locked',
        unlocked && !affordable ? 'unaffordable' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const fullCostTooltip = formatCostSummary(def.cost);

      return `
        <button
          type="button"
          class="${stateClasses}"
          data-action="select-tool"
          data-tool="${type}"
          title="${escapeHtml(def.name)} [${escapeHtml(def.hotkey ?? '')}] — Cost: ${escapeHtml(fullCostTooltip)} — ${escapeHtml(def.summary.replace(/->/g, '\u2192'))}"
        >
          <div class="tool-top">
            <span class="tool-key">${escapeHtml(def.hotkey ?? '')}</span>
            <span class="tool-dim"><i class="cat-pip ${catClass}" aria-hidden="true"></i>${def.w}&times;${def.h}</span>
          </div>
          <div class="tool-icon-wrap">${renderToolIcon(type, 22)}</div>
          <div class="tool-name">${escapeHtml(shortHotbarName(def))}</div>
          <div class="tool-cost">${costHtml}</div>
        </button>
      `;
    }).join('');

    const buildGroupHtml = `
      <div class="hotbar-divider" aria-hidden="true"></div>
      <div class="hotbar-group">
        <div class="hotbar-group-label build-legend">
          <span>Build [1–=]</span>
          <span class="cat-legend">
            <span class="cat-legend-item"><i class="cat-pip logistics" aria-hidden="true"></i>Logistics</span>
            <span class="cat-legend-item"><i class="cat-pip production" aria-hidden="true"></i>Production</span>
            <span class="cat-legend-item"><i class="cat-pip power" aria-hidden="true"></i>Power &amp; Defense</span>
          </span>
        </div>
        <div class="hotbar-group-slots">${buildSlotsHtml}</div>
      </div>
    `;

    this.buildHotbarEl.innerHTML = toolsGroupHtml + buildGroupHtml;
  }

  private collectHudObstacleRects(): DOMRect {
    this.hudObstacleRects.length = 0;

    const topRect = this.topbarEl.getBoundingClientRect();
    this.hudObstacleRects.push(topRect);

    // Keep left/right rail & toast top offset dynamically cleared below #hud-topbar if it wraps
    const desiredTopOffset = Math.max(66, Math.round(topRect.bottom + 10));
    if (desiredTopOffset !== this.lastTopbarOffsetPx && topRect.height > 0) {
      this.lastTopbarOffsetPx = desiredTopOffset;
      document.documentElement.style.setProperty('--topbar-offset', `${desiredTopOffset}px`);
    }

    const pushIfVisible = (el: HTMLElement | null): void => {
      if (!el || el.classList.contains('hidden')) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.hudObstacleRects.push(r);
      }
    };

    pushIfVisible(this.waveBannerEl);
    pushIfVisible(this.contractCardEl);
    pushIfVisible(this.coopRosterEl);
    pushIfVisible(this.panelTabsEl);
    pushIfVisible(this.sideDrawerEl);
    pushIfVisible(this.inspectorEl);
    pushIfVisible(this.minimapPanelEl);
    pushIfVisible(this.blueprintBarEl);
    pushIfVisible(this.buildHotbarEl);

    return topRect;
  }

  private isWorldBoxOccluded(left: number, top: number, right: number, bottom: number): boolean {
    for (let i = 0; i < this.hudObstacleRects.length; i++) {
      const r = this.hudObstacleRects[i];
      if (
        left < r.right + 2 &&
        right > r.left - 2 &&
        top < r.bottom + 2 &&
        bottom > r.top - 2
      ) {
        return true;
      }
    }
    return false;
  }

  private updateWorldLabels(camera: THREE.Camera, labels: WorldLabelItem[]): void {
    this.seenLabelIds.clear();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const centerX = vw * 0.5;
    const centerY = vh * 0.5;

    const topbarRect = this.collectHudObstacleRects();
    const rightRailOpen = !this.drawerCollapsed || !this.inspectorEl.classList.contains('hidden');
    const panelTabsRect = this.panelTabsEl.getBoundingClientRect();

    for (const item of labels) {
      this.seenLabelIds.add(item.id);
      this.projVec.set(item.worldX, item.worldY, item.worldZ).project(camera);

      const isPing = Boolean(item.isPing);
      const inFront = this.projVec.z >= -1 && this.projVec.z <= 1;

      let nx = this.projVec.x;
      let ny = this.projVec.y;
      if (!inFront) {
        nx = -nx;
        ny = -ny;
      }

      let px = (nx * 0.5 + 0.5) * vw;
      let py = (-ny * 0.5 + 0.5) * vh;

      const withinViewport =
        inFront && Math.abs(this.projVec.x) <= 1.08 && Math.abs(this.projVec.y) <= 1.08;

      let entry = this.labelPool.get(item.id);

      if (!withinViewport && !isPing) {
        if (entry && entry.visible) {
          entry.visible = false;
          entry.el.style.display = 'none';
        }
        continue;
      }

      const accentColor = item.color || (isPing ? '#f59e0b' : '#38bdf8');

      // Ensure pooled DOM element exists and has up-to-date text before measuring width/height
      if (!entry) {
        const el = document.createElement('div');
        el.className = isPing ? 'world-tag ping' : 'world-tag';
        el.style.setProperty('--tag-accent', accentColor);

        const dirEl = document.createElement('span');
        dirEl.className = 'world-tag-dir';
        dirEl.style.display = 'none';

        const dotEl = document.createElement('span');
        dotEl.className = 'world-tag-dot';

        const textEl = document.createElement('span');
        textEl.className = 'world-tag-text';
        textEl.textContent = item.text;

        el.append(dirEl, dotEl, textEl);
        this.worldLabelsLayer.appendChild(el);

        entry = {
          el,
          dirEl,
          textEl,
          lastText: item.text,
          lastColor: accentColor,
          lastClassName: el.className,
          lastDir: '',
          lastTransform: '',
          lastOpacity: '1',
          cachedW: el.offsetWidth || 156,
          cachedH: el.offsetHeight || 24,
          visible: true,
        };
        this.labelPool.set(item.id, entry);
      } else {
        if (!entry.visible) {
          entry.visible = true;
          entry.el.style.display = 'inline-flex';
        }
        if (entry.lastColor !== accentColor) {
          entry.lastColor = accentColor;
          entry.el.style.setProperty('--tag-accent', accentColor);
        }
        if (entry.lastText !== item.text) {
          entry.lastText = item.text;
          entry.textEl.textContent = item.text;
          entry.cachedW = entry.el.offsetWidth || 156;
          entry.cachedH = entry.el.offsetHeight || 24;
        }
      }

      let dirIndicator = '';
      let isClamped = false;
      let opacityStr = '1';

      if (isPing) {
        // Account for the ~16px directional glyph width when computing safe inner bounds
        const baseW = entry.cachedW || entry.el.offsetWidth || 160;
        const baseH = entry.cachedH || entry.el.offsetHeight || 24;
        const estClampedHalfW = (baseW + (entry.lastDir ? 0 : 16)) * 0.5;
        const halfH = baseH * 0.5;

        const leftMargin = vw > 960 ? 324 : 272;
        const rightMargin = vw > 960 ? (rightRailOpen ? 340 : 24) : 24;

        const rawLeftSafe = leftMargin + estClampedHalfW;
        const rawRightSafe = vw - rightMargin - estClampedHalfW;
        const minX = rawLeftSafe <= rawRightSafe ? rawLeftSafe : (rawLeftSafe + rawRightSafe) * 0.5;
        const maxX = rawLeftSafe <= rawRightSafe ? rawRightSafe : minX;

        const rawTopSafe = Math.max(74, Math.ceil(topbarRect.bottom) + 10) + halfH;
        const rawBottomSafe = vh - 178 - halfH;
        const minY = rawTopSafe <= rawBottomSafe ? rawTopSafe : (rawTopSafe + rawBottomSafe) * 0.5;
        const maxY = rawTopSafe <= rawBottomSafe ? rawBottomSafe : minY;

        const onScreenCenterY = py - halfH;
        const hitsCollapsedTabs =
          !rightRailOpen &&
          panelTabsRect.width > 0 &&
          px + estClampedHalfW > panelTabsRect.left - 6 &&
          py - baseH < panelTabsRect.bottom + 6;

        const outOfSafeBox =
          !inFront ||
          px < minX ||
          px > maxX ||
          onScreenCenterY < minY ||
          onScreenCenterY > maxY ||
          hitsCollapsedTabs;

        if (outOfSafeBox) {
          isClamped = true;
          const originX = Math.max(minX, Math.min(maxX, centerX));
          const originY = Math.max(minY, Math.min(maxY, centerY));

          let dx = px - originX;
          let dy = onScreenCenterY - originY;
          if (!inFront) {
            const len = Math.hypot(nx, ny) || 1;
            dx = (nx / len) * Math.max(vw, vh);
            dy = (-ny / len) * Math.max(vw, vh);
          }

          const boundX = dx < 0 ? Math.max(1, originX - minX) : Math.max(1, maxX - originX);
          const boundY = dy < 0 ? Math.max(1, originY - minY) : Math.max(1, maxY - originY);

          const tx = Math.abs(dx) > 1e-4 ? boundX / Math.abs(dx) : 1e9;
          const ty = Math.abs(dy) > 1e-4 ? boundY / Math.abs(dy) : 1e9;
          const scale = Math.min(tx, ty);

          px = Math.max(minX, Math.min(maxX, originX + dx * scale));
          py = Math.max(minY, Math.min(maxY, originY + dy * scale));

          if (
            !rightRailOpen &&
            panelTabsRect.width > 0 &&
            px + estClampedHalfW > panelTabsRect.left - 6 &&
            py - halfH < panelTabsRect.bottom + 6
          ) {
            py = Math.min(maxY, Math.max(py, panelTabsRect.bottom + 8 + halfH));
          }

          if (tx <= ty) {
            dirIndicator = dx < 0 ? '\u25C0' : '\u25B6';
          } else {
            dirIndicator = dy < 0 ? '\u25B2' : '\u25BC';
          }
        }
      } else {
        const fullW = entry.cachedW || entry.el.offsetWidth || 110;
        const fullH = entry.cachedH || entry.el.offsetHeight || 22;
        const halfW = fullW * 0.5;
        const tagLeft = px - halfW;
        const tagRight = px + halfW;
        const tagTop = py - fullH;
        const tagBottom = py;

        const outOfEdges =
          tagLeft < 6 || tagRight > vw - 6 || tagTop < 6 || tagBottom > vh - 6;
        if (outOfEdges || this.isWorldBoxOccluded(tagLeft, tagTop, tagRight, tagBottom)) {
          opacityStr = '0';
        }
      }

      const className = isPing
        ? isClamped
          ? 'world-tag ping clamped'
          : 'world-tag ping'
        : 'world-tag';

      let dimsDirty = false;
      if (entry.lastClassName !== className) {
        entry.lastClassName = className;
        entry.el.className = className;
        dimsDirty = true;
      }
      if (entry.lastDir !== dirIndicator) {
        entry.lastDir = dirIndicator;
        entry.dirEl.textContent = dirIndicator;
        entry.dirEl.style.display = dirIndicator ? 'inline-block' : 'none';
        dimsDirty = true;
      }
      if (dimsDirty) {
        entry.cachedW = entry.el.offsetWidth || entry.cachedW;
        entry.cachedH = entry.el.offsetHeight || entry.cachedH;
        if (isClamped) {
          const exactHalfW = entry.cachedW * 0.5;
          const exactHalfH = entry.cachedH * 0.5;
          const leftMargin = vw > 960 ? 324 : 272;
          const rightMargin = vw > 960 ? (rightRailOpen ? 340 : 24) : 24;
          const exactMinX = Math.min(leftMargin + exactHalfW, vw * 0.5);
          const exactMaxX = Math.max(vw - rightMargin - exactHalfW, vw * 0.5);
          const exactMinY = Math.min(
            Math.max(74, Math.ceil(topbarRect.bottom) + 10) + exactHalfH,
            vh * 0.5
          );
          const exactMaxY = Math.max(vh - 178 - exactHalfH, vh * 0.5);
          px = Math.max(exactMinX, Math.min(exactMaxX, px));
          py = Math.max(exactMinY, Math.min(exactMaxY, py));
        }
      }

      const anchorOffset = isClamped ? 'translate(-50%, -50%)' : 'translate(-50%, -100%)';
      const transformStr = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) ${anchorOffset}`;

      if (entry.lastTransform !== transformStr) {
        entry.lastTransform = transformStr;
        entry.el.style.transform = transformStr;
      }
      if (entry.lastOpacity !== opacityStr) {
        entry.lastOpacity = opacityStr;
        entry.el.style.opacity = opacityStr;
      }
    }

    for (const [id, entry] of this.labelPool) {
      if (!this.seenLabelIds.has(id)) {
        entry.el.remove();
        this.labelPool.delete(id);
      }
    }
  }
}
