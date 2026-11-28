import * as THREE from 'three';
import { canAffordCost } from '../../shared/droneSystem.ts';
import {
  defaultRecipeForBuilding,
  hasAnchorCoreDeployedOrQueued,
  isBuildingUnlocked,
  isRecipeUnlocked,
} from '../../shared/mapGen.ts';
import {
  ALL_CORE_TOOL_IDS,
  ALL_ITEM_IDS,
  ARMORY_GEAR,
  BUILDINGS,
  CONTRACTS,
  CORE_TOOL_RESEARCH,
  getToolLevel,
  ITEMS,
  MAX_TOOL_LEVEL,
  RECIPES,
  type BuildingDef,
  type ContractDef,
} from '../../shared/registry.ts';
import type {
  BuildingEntity,
  BuildingType,
  ContractId,
  CoreToolId,
  Dir,
  GearId,
  ItemId,
  MachineStatus,
  RecipeId,
  ToolLevel,
  WorldState,
} from '../../shared/types.ts';
import { sfx } from '../audioSynth.ts';
import type {
  ClientToolState,
  InventoryTabId,
  QuickbarEntry,
  WorldLabelItem,
} from '../clientTypes.ts';
import type { NetClient } from '../netClient.ts';
import { getTextureLoadState } from '../textureLibrary.ts';
import {
  type ThumbnailId,
  areThumbnailsBaked,
  bakeInventoryThumbnails,
  getThumbnailBakeRevision,
  renderTexturedIconHtml,
} from './texturedThumbnails.ts';

const BUILDABLE_KIT_ORDER: readonly BuildingType[] = [
  'anchor_core',
  'belt',
  'splitter',
  'merger',
  'belt_bridge',
  'mining_rig',
  'refiner',
  'assembler',
  'relay_pylon',
  'thermal_bank',
  'planter',
  'pulse_turret',
  'stash_port',
];

const HANDHELD_TOOLS: ReadonlyArray<{
  entry: 'inspect' | 'demolish' | 'copy_bp';
  name: string;
  badge: string;
  summary: string;
}> = [
  {
    entry: 'inspect',
    name: 'Field Scanner',
    badge: 'RIFLE',
    summary: 'Inspect machines, set recipes & spouts, hand-mine [F], or engage biters.',
  },
  {
    entry: 'demolish',
    name: 'Deconstructor',
    badge: 'REFUND',
    summary: 'Dismantle machines for full material refund or clear ghosts [X / R-Click].',
  },
  {
    entry: 'copy_bp',
    name: 'Blueprint Book',
    badge: 'COPY [C]',
    summary: 'Drag a box over built factory lines to save a Shared Team Blueprint.',
  },
];

const CONTRACT_PROGRESSION: readonly ContractId[] = [
  'tier1_bootstrap',
  'tier2_outpost_alpha',
  'tier3_logistics_grid',
  'spire_activation',
];

const CORE_SPOUT_LABELS: readonly [string, string, string, string] = [
  'North (-Z) Spout',
  'East (+X) Spout',
  'South (+Z) Spout',
  'West (-X) Spout',
];

const DIR_SHORT_LABELS: readonly ['N', 'E', 'S', 'W'] = ['N', 'E', 'S', 'W'];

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

function quickbarThumbId(entry: QuickbarEntry): ThumbnailId {
  switch (entry) {
    case 'inspect':
      return 'tool:inspect';
    case 'demolish':
      return 'tool:demolish';
    case 'copy_bp':
      return 'tool:copy_bp';
    default:
      return `building:${entry}`;
  }
}

function quickbarToolId(entry: 'inspect' | 'demolish' | 'copy_bp'): CoreToolId {
  switch (entry) {
    case 'inspect':
      return 'scanner';
    case 'demolish':
      return 'deconstructor';
    case 'copy_bp':
      return 'blueprint';
  }
}

function entryDisplayName(entry: QuickbarEntry): string {
  switch (entry) {
    case 'inspect':
      return 'Field Scanner';
    case 'demolish':
      return 'Deconstructor';
    case 'copy_bp':
      return 'Blueprints [C]';
    default:
      return shortBuildingName(BUILDINGS[entry]);
  }
}

function shortBuildingName(def: BuildingDef): string {
  switch (def.type) {
    case 'anchor_core':
      return 'Command Hub';
    case 'belt':
      return 'Transport Belt';
    case 'splitter':
      return 'Splitter';
    case 'merger':
      return 'Belt Merger';
    case 'belt_bridge':
      return 'Overpass';
    case 'mining_rig':
      return 'Mining Drill';
    case 'refiner':
      return 'Blast Smelter';
    case 'relay_pylon':
      return 'Power Pole';
    case 'assembler':
      return 'Assembler';
    case 'thermal_bank':
      return 'Steam Turbine';
    case 'planter':
      return 'Bio-Greenhouse';
    case 'pulse_turret':
      return 'Autocannon';
    case 'stash_port':
      return 'Logistics Chest';
    default:
      return def.name;
  }
}

function computeCraftableCount(state: WorldState, type: BuildingType): number {
  if (type === 'anchor_core') {
    return hasAnchorCoreDeployedOrQueued(state) ? 0 : 1;
  }
  const def = BUILDINGS[type];
  const entries = Object.entries(def.cost).filter(([, q]) => (q ?? 0) > 0) as Array<
    [ItemId, number]
  >;
  if (entries.length === 0) return 99;
  let minCount = Infinity;
  for (const [itemId, req] of entries) {
    const have = state.depot[itemId] ?? 0;
    const possible = Math.floor(have / req);
    if (possible < minCount) minCount = possible;
  }
  return Number.isFinite(minCount) ? Math.max(0, minCount) : 0;
}

function compactItemShortLabel(itemId: ItemId): string {
  switch (itemId) {
    case 'mech_frame':
      return 'Gear';
    case 'ferrium_ore':
      return 'Ore';
    case 'stabilizer_core':
      return 'Core';
    case 'vita_pod':
      return 'Bio';
    default:
      return ITEMS[itemId].short;
  }
}

function renderTexturedCostChips(
  cost: Partial<Record<ItemId, number>>,
  depot?: Record<ItemId, number>,
  iconSize = 18,
  includeShortName = true,
  compactLabels = false
): string {
  const entries = Object.entries(cost).filter(([, qty]) => Boolean(qty)) as Array<[ItemId, number]>;
  if (entries.length === 0) {
    return '<span class="cost-chip">Starter Kit</span>';
  }
  return entries
    .map(([itemId, qty]) => {
      const def = ITEMS[itemId];
      const have = depot ? (depot[itemId] ?? 0) : qty;
      const shortClass = depot && have < qty ? ' is-short' : '';
      const labelText = compactLabels ? compactItemShortLabel(itemId) : def.short;
      return `<span class="cost-chip${shortClass}" title="${escapeHtml(def.name)}: ${have} / ${qty}">${renderTexturedIconHtml(`item:${itemId}`, iconSize, def.name)}<strong class="tabular">${qty}</strong>${includeShortName ? `<span>${escapeHtml(labelText)}</span>` : ''}</span>`;
    })
    .join('');
}

function formatStatusLabel(
  status: MachineStatus,
  powered: boolean
): { text: string; color: string } {
  if (!powered && status === 'no_power') {
    return { text: 'NO POWER', color: 'var(--signal-danger)' };
  }
  switch (status) {
    case 'working':
      return { text: 'WORKING', color: 'var(--signal-emerald)' };
    case 'starved':
      return { text: 'STARVED', color: 'var(--signal-amber)' };
    case 'output_full':
      return { text: 'OUTPUT FULL', color: 'var(--signal-amber)' };
    case 'no_power':
      return { text: 'NO POWER', color: 'var(--signal-danger)' };
    case 'idle':
      return { text: 'READY', color: 'var(--signal-cyan)' };
  }
}

export class HudController {
  private readonly net: NetClient;
  private readonly tools: ClientToolState;
  private readonly onToggleCamera: () => void;

  private readonly worldLabelsLayer: HTMLElement;
  private readonly objectivePillEl: HTMLElement;
  private readonly coopRosterEl: HTMLElement;

  private readonly statusPillEl: HTMLElement;
  private readonly powerReadoutEl: HTMLElement;
  private readonly powerNumbersEl: HTMLElement;
  private readonly powerMeterFillEl: HTMLElement;
  private readonly pollutionReadoutEl: HTMLElement | null;
  private readonly pollutionNumbersEl: HTMLElement | null;
  private readonly pollutionMeterFillEl: HTMLElement | null;
  private readonly researchReadoutEl: HTMLElement | null;
  private readonly researchNumbersEl: HTMLElement | null;
  private readonly researchMeterFillEl: HTMLElement | null;
  private readonly cameraBadgeEl: HTMLElement;
  private readonly btnToggleBotEl: HTMLButtonElement;
  private readonly btnCopyRoomEl: HTMLButtonElement;
  private readonly roomCodeTextEl: HTMLElement;

  private readonly inspectorEl: HTMLElement;
  private readonly minimapPanelEl: HTMLElement | null;
  private readonly toastStackEl: HTMLElement;
  private readonly activeBpBannerEl: HTMLElement;
  private readonly quickbeltEl: HTMLElement;

  private readonly inventoryModalEl: HTMLElement;
  private readonly inventoryTierBadgeEl: HTMLElement;
  private readonly inventoryTabsEl: HTMLElement;
  private readonly inventoryBodyEl: HTMLElement;

  // Cached signatures for zero-flicker reactive DOM updates
  private lastObjectiveSig = '';
  private lastRosterSig = '';
  private lastStatusSig = '';
  private lastInspectorSig = '';
  private lastInspectorLiveSig = '';
  private lastQuickbeltSig = '';
  private lastBpBannerSig = '';
  private lastInvOpen = false;
  private lastInvTab: InventoryTabId = 'kits';
  private lastInvBodySig = '';
  private prevToolLevels: Record<CoreToolId, ToolLevel> | null = null;

  private hoveredInventoryEntry: QuickbarEntry | null = null;

  private readonly labelPool = new Map<string, PooledLabelEntry>();
  private readonly seenLabelIds = new Set<string>();
  private readonly projVec = new THREE.Vector3();
  private readonly activeToasts: ActiveToast[] = [];
  private readonly hudObstacleRects: DOMRect[] = [];
  private readonly placedLabelRects: Array<{ x: number; y: number; w: number; h: number }> = [];

  constructor(net: NetClient, tools: ClientToolState, onToggleCamera: () => void) {
    this.net = net;
    this.tools = tools;
    this.onToggleCamera = onToggleCamera;

    this.worldLabelsLayer = this.mustEl('world-labels-layer');
    this.objectivePillEl = this.mustEl('hud-objective-pill');
    this.coopRosterEl = this.mustEl('coop-roster');

    this.statusPillEl = this.mustEl('hud-status-pill');
    this.powerReadoutEl = this.mustEl('power-readout');
    this.powerNumbersEl = this.mustEl('power-numbers');
    this.powerMeterFillEl = this.mustEl('power-meter-fill');
    this.pollutionReadoutEl = document.getElementById('pollution-readout');
    this.pollutionNumbersEl = document.getElementById('pollution-numbers');
    this.pollutionMeterFillEl = document.getElementById('pollution-meter-fill');
    this.researchReadoutEl = document.getElementById('research-readout');
    this.researchNumbersEl = document.getElementById('research-numbers');
    this.researchMeterFillEl = document.getElementById('research-meter-fill');
    this.cameraBadgeEl = this.mustEl('camera-mode-badge');
    this.btnToggleBotEl = this.mustEl('btn-toggle-bot') as HTMLButtonElement;
    this.btnCopyRoomEl = this.mustEl('btn-copy-room') as HTMLButtonElement;
    this.roomCodeTextEl = this.mustEl('room-code-text');

    this.inspectorEl = this.mustEl('building-inspector');
    this.minimapPanelEl = document.getElementById('minimap-panel');
    this.toastStackEl = this.mustEl('milestone-toast-stack');
    this.activeBpBannerEl = this.mustEl('active-blueprint-banner');
    this.quickbeltEl = this.mustEl('hud-quickbelt');

    this.inventoryModalEl = this.mustEl('inventory-modal');
    this.inventoryTierBadgeEl = this.mustEl('inventory-tier-badge');
    this.inventoryTabsEl = this.mustEl('inventory-tabs');
    this.inventoryBodyEl = this.mustEl('inventory-body');

    this.lastInvOpen = Boolean(this.tools.inventoryOpen);
    document.body.classList.toggle('inventory-open', this.lastInvOpen);

    this.bindDelegatedListeners();
  }

  pushMilestoneToast(text: string): void {
    const el = document.createElement('div');
    el.className = 'toast-banner';
    el.textContent = text;
    this.toastStackEl.appendChild(el);
    this.activeToasts.push({ el, expiresAt: performance.now() + 3300 });

    while (this.activeToasts.length > 2) {
      const oldest = this.activeToasts.shift();
      oldest?.el.remove();
    }
  }

  update(_dt: number, camera: THREE.Camera, labels: WorldLabelItem[]): void {
    const state = this.net.state;

    if (this.tools.inventoryOpen && !areThumbnailsBaked()) {
      bakeInventoryThumbnails();
    }

    if (state.toolLevels) {
      if (this.prevToolLevels) {
        for (const tid of ALL_CORE_TOOL_IDS) {
          const cur = getToolLevel(state, tid);
          if (cur > this.prevToolLevels[tid]) {
            const def = CORE_TOOL_RESEARCH[tid];
            const tierSpec = def.tiers[cur];
            this.pushMilestoneToast(
              `Research Complete: ${def.name} Lv.${cur} — ${tierSpec.title}!`
            );
            sfx.playPlaceGhost();
          }
        }
      }
      this.prevToolLevels = {
        scanner: getToolLevel(state, 'scanner'),
        deconstructor: getToolLevel(state, 'deconstructor'),
        blueprint: getToolLevel(state, 'blueprint'),
        fabricator: getToolLevel(state, 'fabricator'),
      };
    }

    this.tickToasts();
    this.updateObjectivePill(state);
    this.updateCoopRoster(state);
    this.updateStatusPill(state);
    this.updateBuildingInspector(state);
    this.updateActiveBlueprintBanner();
    this.updateQuickbelt(state);
    this.updateInventoryModal(state);

    if (this.tools.gameStarted) {
      this.updateWorldLabels(camera, labels);
    }
  }

  private mustEl(id: string): HTMLElement {
    const el = document.getElementById(id);
    if (!el) {
      throw new Error(`Missing required HUD element #${id}`);
    }
    return el;
  }

  private isEntryActive(entry: QuickbarEntry): boolean {
    if (this.tools.activeBlueprint !== null) return false;
    if (entry === 'inspect') return this.tools.activeTool === null;
    return this.tools.activeTool === entry;
  }

  private equipEntry(entry: QuickbarEntry, ensureOnQuickbelt = false): void {
    const state = this.net.state;
    if (
      entry !== 'inspect' &&
      entry !== 'demolish' &&
      entry !== 'copy_bp' &&
      !isBuildingUnlocked(state, entry)
    ) {
      this.pushMilestoneToast(`${BUILDINGS[entry].name} is locked — complete the active Milestone!`);
      return;
    }

    if (entry === 'anchor_core' && hasAnchorCoreDeployedOrQueued(state)) {
      this.pushMilestoneToast('Command Hub is already deployed in Sector 01');
      return;
    }

    if (ensureOnQuickbelt && !this.tools.quickbar.includes(entry)) {
      const emptyIdx = this.tools.quickbar.findIndex((s) => s === null);
      if (emptyIdx !== -1) {
        this.tools.quickbar[emptyIdx] = entry;
      } else {
        const curEntry: QuickbarEntry =
          this.tools.activeTool === null ? 'inspect' : this.tools.activeTool;
        const activeIdx = this.tools.quickbar.indexOf(curEntry);
        const replaceIdx = activeIdx >= 0 && activeIdx < 6 ? activeIdx : 5;
        this.tools.quickbar[replaceIdx] = entry;
      }
    }

    this.tools.activeBlueprint = null;
    this.tools.dragBeltPath = [];
    this.tools.boxSelectStart = null;
    this.tools.activeTool = entry === 'inspect' ? null : entry;
    sfx.playPlaceGhost();
  }

  private bindDelegatedListeners(): void {
    // Status Pill: Power Overlay, Camera Mode, COMP-7 Bot, Room Invite
    this.powerReadoutEl.addEventListener('click', () => {
      this.tools.showPowerOverlay = !this.tools.showPowerOverlay;
      this.pushMilestoneToast(
        this.tools.showPowerOverlay
          ? 'Power Coverage Overlay: ON [P]'
          : 'Power Coverage Overlay: OFF [P]'
      );
    });

    this.researchReadoutEl?.addEventListener('click', () => {
      if (this.tools.inventoryOpen && this.tools.inventoryTab === 'research') {
        this.tools.inventoryOpen = false;
      } else {
        this.tools.inventoryTab = 'research';
        this.tools.inventoryOpen = true;
      }
      sfx.playPlaceGhost();
    });

    this.cameraBadgeEl.addEventListener('click', () => {
      this.onToggleCamera();
    });

    this.btnToggleBotEl.addEventListener('click', () => {
      const botActive = Object.values(this.net.state.players).some((p) => p.isBot);
      this.net.send({ type: 'toggle_bot', playerId: this.net.playerId });
      sfx.playPlaceGhost();
      this.pushMilestoneToast(
        botActive
          ? 'COMP-7 Construction Bot recalled'
          : 'COMP-7 Construction Bot deployed!'
      );
    });

    this.btnCopyRoomEl.addEventListener('click', () => {
      const code = this.net.state.roomCode || this.net.roomCode;
      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        void navigator.clipboard.writeText(inviteUrl).catch(() => {
          // Ignore clipboard restrictions in headless contexts
        });
      }
      this.pushMilestoneToast(`Copied Room ${code} Invite Link!`);
    });

    // Objective Pill: Complete Milestone button
    this.objectivePillEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="submit-contract"]'
      );
      if (!btn || btn.disabled) return;
      const contractId = btn.dataset.contractId as ContractId | undefined;
      if (!contractId) return;
      this.net.send({
        type: 'submit_contract',
        playerId: this.net.playerId,
        contractId,
      });
      sfx.playPlaceGhost();
    });

    // Active Blueprint Cancel Banner
    this.activeBpBannerEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="cancel-blueprint"]'
      );
      if (!btn) return;
      this.tools.activeBlueprint = null;
    });

    // Bottom Quick-Belt Slots [1..8] + [I] Backpack Slot
    this.quickbeltEl.addEventListener('click', (e) => {
      const backpackBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="toggle-inventory"]'
      );
      if (backpackBtn) {
        this.tools.inventoryOpen = !this.tools.inventoryOpen;
        sfx.playPlaceGhost();
        return;
      }

      const slotBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        'button[data-action="quickbelt-slot"]'
      );
      if (!slotBtn) return;
      const idx = Number(slotBtn.dataset.slotIndex);
      if (!Number.isFinite(idx) || idx < 0 || idx >= 8) return;
      const entry = this.tools.quickbar[idx] ?? null;
      if (!entry) {
        this.tools.inventoryTab = 'kits';
        this.tools.inventoryOpen = true;
        sfx.playPlaceGhost();
        return;
      }
      this.equipEntry(entry, false);
    });

    // Contextual Right Floating Facility Inspector
    this.inspectorEl.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'close-inspector') {
        this.tools.selectedBuildingId = null;
        return;
      }

      if (action === 'demolish-inspected') {
        const bId = Number(target.dataset.buildingId);
        const b = this.net.state.buildings[bId];
        if (b && BUILDINGS[b.type].buildable) {
          this.net.send({
            type: 'demolish',
            playerId: this.net.playerId,
            x: b.x,
            z: b.z,
          });
          sfx.playDemolish();
          this.tools.selectedBuildingId = null;
        }
        return;
      }

      if (action === 'repair-inspected') {
        const bId = Number(target.dataset.buildingId);
        if (Number.isFinite(bId) && bId > 0) {
          this.net.send({
            type: 'repair_building',
            playerId: this.net.playerId,
            buildingId: bId,
          });
          sfx.playPlaceGhost();
        }
        return;
      }

      if (action === 'pick-recipe') {
        const bId = Number(target.dataset.buildingId);
        const machine = target.dataset.machine as BuildingType | undefined;
        const recipeId = target.dataset.recipeId as RecipeId | undefined;
        if (!recipeId) return;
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
      }
    });

    this.inspectorEl.addEventListener('change', (e) => {
      const sel = e.target;
      if (!(sel instanceof HTMLSelectElement)) return;
      const action = sel.dataset.action;

      if (action === 'config-stash' || action === 'config-splitter') {
        const bId = Number(sel.dataset.buildingId);
        const filterItem = sel.value ? (sel.value as ItemId) : null;
        if (action === 'config-stash') {
          this.tools.selectedStashFilter = filterItem;
        }
        if (Number.isFinite(bId) && bId > 0) {
          this.net.send({
            type: 'configure_building',
            playerId: this.net.playerId,
            buildingId: bId,
            filterItem,
          });
          sfx.playPlaceGhost();
        }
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

    // Inventory Modal: Backdrop / Close, Tabs, Kit Equip, Hover + [1-8] Bind, Armory Gear, Blueprints
    this.inventoryModalEl.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;

      if (action === 'close-inventory') {
        this.tools.inventoryOpen = false;
        this.hoveredInventoryEntry = null;
        return;
      }

      if (action === 'switch-inv-tab') {
        const tab = target.dataset.invTab as InventoryTabId | undefined;
        if (tab) {
          this.tools.inventoryTab = tab;
          this.hoveredInventoryEntry = null;
          sfx.playPlaceGhost();
        }
        return;
      }

      if (action === 'equip-kit') {
        const entry = target.dataset.kitEntry as QuickbarEntry | undefined;
        if (!entry) return;
        if (entry === 'anchor_core' && hasAnchorCoreDeployedOrQueued(this.net.state)) {
          this.pushMilestoneToast('Command Hub is already deployed in Sector 01');
          return;
        }
        this.equipEntry(entry, true);
        this.tools.inventoryOpen = false;
        this.hoveredInventoryEntry = null;
        return;
      }

      if (action === 'unlock-gear') {
        const btn = target as HTMLButtonElement;
        if (btn.disabled) return;
        const gearId = btn.dataset.gearId as GearId | undefined;
        if (!gearId) return;
        this.net.send({
          type: 'unlock_gear',
          playerId: this.net.playerId,
          gearId,
        });
        sfx.playPlaceGhost();
        return;
      }

      if (action === 'start-tool-research') {
        const btn = target as HTMLButtonElement;
        if (btn.disabled) return;
        const toolId = btn.dataset.toolId as CoreToolId | undefined;
        if (!toolId) return;
        this.net.send({
          type: 'start_tool_research',
          playerId: this.net.playerId,
          toolId,
        });
        sfx.playPlaceGhost();
        return;
      }

      if (action === 'cancel-tool-research') {
        this.net.send({
          type: 'cancel_tool_research',
          playerId: this.net.playerId,
        });
        sfx.playDemolish();
        this.pushMilestoneToast('Tool Research canceled — 100% materials refunded to Depot');
        return;
      }

      if (action === 'stamp-blueprint') {
        const bpId = target.dataset.bpId;
        const found = this.net.state.blueprints.find((b) => b.id === bpId) ?? null;
        if (!found) return;
        this.tools.activeBlueprint = found;
        this.tools.activeTool = null;
        this.tools.dragBeltPath = [];
        this.tools.boxSelectStart = null;
        this.tools.inventoryOpen = false;
        sfx.playPlaceGhost();
        this.pushMilestoneToast(
          `Blueprint Equipped: ${found.name} — Click to stamp, [R] rotate, [Esc] cancel`
        );
        return;
      }

      if (action === 'start-copy-bp') {
        this.equipEntry('copy_bp', true);
        this.tools.inventoryOpen = false;
        this.pushMilestoneToast(
          'Blueprint Book [C]: Drag a box over built factory lines to save for the squad!'
        );
      }
    });

    this.inventoryBodyEl.addEventListener('pointerover', (e) => {
      const card = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-kit-entry]');
      this.hoveredInventoryEntry = (card?.dataset.kitEntry as QuickbarEntry | undefined) ?? null;
    });

    this.inventoryBodyEl.addEventListener('pointerleave', () => {
      this.hoveredInventoryEntry = null;
    });

    // Capture-phase [1-8] Toolbelt binding while hovering a Kit/Tool inside Inventory
    window.addEventListener(
      'keydown',
      (e) => {
        if (
          !this.tools.gameStarted ||
          !this.tools.inventoryOpen ||
          this.tools.inventoryTab !== 'kits' ||
          !this.hoveredInventoryEntry ||
          e.ctrlKey ||
          e.metaKey ||
          e.repeat
        ) {
          return;
        }
        if (e.key >= '1' && e.key <= '8') {
          e.preventDefault();
          e.stopImmediatePropagation();
          const slotIdx = Number(e.key) - 1;
          const entry = this.hoveredInventoryEntry;
          const prevIdx = this.tools.quickbar.indexOf(entry);
          if (prevIdx !== -1 && prevIdx !== slotIdx) {
            this.tools.quickbar[prevIdx] = this.tools.quickbar[slotIdx];
          }
          this.tools.quickbar[slotIdx] = entry;
          this.lastInvBodySig = '';
          this.lastQuickbeltSig = '';
          sfx.playPlaceGhost();
          this.pushMilestoneToast(
            `Bound ${entryDisplayName(entry)} to Toolbelt Slot [${e.key}]`
          );
        }
      },
      { capture: true }
    );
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

  private resolveActiveContract(state: WorldState): ContractDef | null {
    if (state.spireCompleted) return null;
    for (const id of CONTRACT_PROGRESSION) {
      if (!state.completedContracts[id]) {
        return CONTRACTS[id];
      }
    }
    return null;
  }

  private iconStateToken(): string {
    return `${areThumbnailsBaked() ? 1 : 0}:${getThumbnailBakeRevision()}:${getTextureLoadState().done ? 1 : 0}`;
  }

  private updateObjectivePill(state: WorldState): void {
    const iconTok = this.iconStateToken();
    const raidBiters = !state.wave.active
      ? Object.values(state.enemies).filter((e) => e.kind !== 'nest').length
      : 0;
    const wavePart = state.wave.active
      ? `w:${state.wave.kind}:${Math.max(0, Math.ceil(state.wave.timer))}`
      : raidBiters > 0
        ? `raid:${raidBiters}`
        : 'calm';

    let waveHtml = '';
    if (state.wave.active) {
      const secs = Math.max(0, Math.ceil(state.wave.timer));
      const pct = Math.max(
        0,
        Math.min(100, Math.round((state.wave.timer / Math.max(1, state.wave.duration)) * 100))
      );
      const waveTitle =
        state.wave.kind === 'spire' ? 'SILO LAUNCH SWARM' : 'OUTPOST BITER WAVE';
      waveHtml = `
        <div class="obj-wave-strip">
          <div class="obj-wave-row">
            <span class="obj-wave-label"><span class="obj-wave-pip"></span><span>${waveTitle}</span></span>
            <strong class="tabular">${secs}s</strong>
          </div>
          <div class="obj-wave-bar"><div class="obj-wave-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    } else if (raidBiters > 0) {
      waveHtml = `
        <div class="obj-wave-strip">
          <div class="obj-wave-row">
            <span class="obj-wave-label"><span class="obj-wave-pip"></span><span>BITER RAID ACTIVE</span></span>
            <strong class="tabular">${raidBiters} Hostiles</strong>
          </div>
        </div>
      `;
    }

    // Phase 0: Before Command Hub is solid in world
    if (!hasAnchorCoreDeployedOrQueued(state, false)) {
      const pacGhost = Object.values(state.ghosts).find((g) => g.type === 'anchor_core') ?? null;
      const weldPct = pacGhost
        ? Math.max(4, Math.min(100, Math.round(pacGhost.buildProgress * 100)))
        : -1;
      const sig = `phase0|${iconTok}|${wavePart}|${weldPct}`;
      if (sig === this.lastObjectiveSig) return;
      this.lastObjectiveSig = sig;

      this.objectivePillEl.innerHTML = `
        ${waveHtml}
        <div class="obj-kicker">OBJECTIVE &middot; PHASE 0</div>
        <div class="obj-header-row">
          ${renderTexturedIconHtml('building:anchor_core', 28, 'Command Hub')}
          <div class="obj-title">Deploy Command Hub</div>
        </div>
        ${
          pacGhost
            ? `<div class="obj-hint">Welding Command Hub Foundation... <strong class="tabular">${weldPct}%</strong></div>
               <div class="obj-weld-track"><div class="obj-weld-fill" style="width:${weldPct}%"></div></div>`
            : '<div class="obj-hint">Scout the landing clearing and place your 4&times;4 Command Hub [1] near the western Iron Seam to establish power &amp; depot.</div>'
        }
      `;
      return;
    }

    const active = this.resolveActiveContract(state);
    if (!active) {
      const sig = `victory|${iconTok}|${wavePart}`;
      if (sig === this.lastObjectiveSig) return;
      this.lastObjectiveSig = sig;

      this.objectivePillEl.innerHTML = `
        ${waveHtml}
        <div class="obj-kicker">SECTOR 01 &middot; LAUNCH COMPLETE</div>
        <div class="obj-title">Rocket Stabilizer Silo Active</div>
        <div class="obj-req-chips">
          <span class="obj-req-chip is-met">
            ${renderTexturedIconHtml('item:stabilizer_core', 20, 'Rocket Control Core')}
            <span>Endless Megabase Active</span>
          </span>
        </div>
      `;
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
    const stockSig = costEntries
      .map(([id, req]) => `${id}:${Math.min(req, state.depot[id] ?? 0)}/${req}`)
      .join(',');

    const sig = `ms|${iconTok}|${wavePart}|${active.id}|${state.techTier}|${outpostPowered ? 1 : 0}|${spirePowered ? 1 : 0}|${stockSig}`;
    if (sig === this.lastObjectiveSig) return;
    this.lastObjectiveSig = sig;

    let allMet = true;
    const chips: string[] = [];

    for (const [itemId, needed] of costEntries) {
      const have = state.depot[itemId] ?? 0;
      const met = have >= needed;
      if (!met) allMet = false;
      const itemDef = ITEMS[itemId];
      chips.push(`
        <span class="obj-req-chip ${met ? 'is-met' : ''}" title="${escapeHtml(itemDef.name)}: ${have} / ${needed}">
          ${renderTexturedIconHtml(`item:${itemId}`, 20, itemDef.name)}
          <span class="tabular">${have} / ${needed}</span>
        </span>
      `);
    }

    if (active.requiresOutpostPower) {
      if (!outpostPowered) allMet = false;
      chips.push(`
        <span class="obj-req-chip ${outpostPowered ? 'is-met' : ''}">
          ${renderTexturedIconHtml('building:relay_pylon', 20, 'Outpost Power')}
          <span>${outpostPowered ? 'Outpost Linked' : 'Power Outpost'}</span>
        </span>
      `);
    }

    if (active.requiresSpirePower) {
      if (!spirePowered) allMet = false;
      chips.push(`
        <span class="obj-req-chip ${spirePowered ? 'is-met' : ''}">
          ${renderTexturedIconHtml('building:orbital_spire', 20, 'Silo Power')}
          <span>${spirePowered ? 'Silo Linked' : 'Power Silo'}</span>
        </span>
      `);
    }

    const canSubmit = allMet && !state.wave.active;
    const btnHtml = canSubmit
      ? `<button type="button" class="hud-btn primary" data-action="submit-contract" data-contract-id="${active.id}">Complete Milestone</button>`
      : '';

    this.objectivePillEl.innerHTML = `
      ${waveHtml}
      <div class="obj-kicker">MILESTONE &middot; TIER ${state.techTier}</div>
      <div class="obj-title">${escapeHtml(active.title)}</div>
      <div class="obj-req-chips">${chips.join('')}</div>
      ${btnHtml}
    `;
  }

  private updateCoopRoster(state: WorldState): void {
    const players = Object.values(state.players);
    if (players.length <= 1) {
      if (this.lastRosterSig !== 'hidden') {
        this.lastRosterSig = 'hidden';
        this.coopRosterEl.classList.add('hidden');
      }
      return;
    }

    const sig = players
      .map((p) => `${p.id}:${p.name}:${p.color}:${Math.ceil(p.hp)}:${p.maxHp}`)
      .join('|');
    if (sig === this.lastRosterSig) return;
    this.lastRosterSig = sig;

    this.coopRosterEl.classList.remove('hidden');
    this.coopRosterEl.innerHTML = players
      .map((p) => {
        const hpCur = Math.max(0, Math.ceil(p.hp));
        const hpMax = Math.max(1, Math.ceil(p.maxHp));
        const hpPct = Math.max(0, Math.min(100, Math.round((hpCur / hpMax) * 100)));
        const hpState = hpPct <= 35 ? 'critical' : hpPct <= 68 ? 'caution' : '';
        const roleTag = p.isBot ? 'BOT' : p.id === this.net.playerId ? 'YOU' : 'CO-OP';
        return `
          <div class="squad-pill-row" title="${escapeHtml(p.name)} — ${hpCur}/${hpMax} HP">
            <span class="squad-dot" style="background:${p.color}"></span>
            <span class="squad-name">${escapeHtml(p.name)}</span>
            <span class="squad-role-tag">${roleTag}</span>
            <div class="squad-hp-mini"><div class="squad-hp-fill ${hpState}" style="width:${hpPct}%"></div></div>
          </div>
        `;
      })
      .join('');
  }

  private updateStatusPill(state: WorldState): void {
    const gen = Math.round(state.powerStats.generatedKw);
    const load = Math.round(state.powerStats.consumedKw);
    const pollPct = Math.max(0, Math.min(100, Math.round(state.pollutionLevel ?? 0)));
    const pollRate = Math.round(state.pollutionRate ?? 0);
    const activeRes = state.activeResearch ?? null;
    const resPct = activeRes ? Math.max(2, Math.min(100, Math.round(activeRes.progress * 100))) : 0;
    const toolSum = ALL_CORE_TOOL_IDS.reduce((sum, id) => sum + getToolLevel(state, id), 0);
    const resOpen = this.tools.inventoryOpen && this.tools.inventoryTab === 'research';
    const isArch = this.tools.cameraMode === 'architect';
    const botActive = Object.values(state.players).some((p) => p.isBot);
    const roomCode = state.roomCode || this.net.roomCode;

    const sig = `${gen}:${load}:${pollPct}:${pollRate}:${activeRes ? `${activeRes.toolId}:${activeRes.targetLevel}:${resPct}` : 'idle'}:${toolSum}:${resOpen ? 1 : 0}:${this.tools.showPowerOverlay ? 1 : 0}:${isArch ? 1 : 0}:${botActive ? 1 : 0}:${roomCode}`;
    if (sig === this.lastStatusSig) return;
    this.lastStatusSig = sig;

    this.powerNumbersEl.textContent = `${gen} / ${load} kW`;
    this.powerReadoutEl.classList.toggle('overlay-active', this.tools.showPowerOverlay);

    const overloaded = load > gen;
    const highLoad = !overloaded && gen > 0 && load >= gen * 0.85;
    const pct = gen > 0 ? Math.min(100, Math.round((load / gen) * 100)) : load > 0 ? 100 : 0;
    const barColor = overloaded
      ? 'var(--signal-danger)'
      : highLoad
        ? 'var(--signal-amber)'
        : 'var(--signal-emerald)';

    this.powerMeterFillEl.style.width = `${pct}%`;
    this.powerMeterFillEl.style.background = barColor;
    this.powerNumbersEl.style.color = overloaded ? barColor : 'var(--signal-emerald)';

    if (this.pollutionNumbersEl && this.pollutionMeterFillEl && this.pollutionReadoutEl) {
      const smogColor =
        pollPct >= 75
          ? 'var(--signal-danger)'
          : pollPct >= 40
            ? 'var(--signal-amber)'
            : 'var(--signal-emerald)';
      const rateLabel = pollRate > 0 ? `+${pollRate}/m` : `${pollRate}/m`;
      this.pollutionNumbersEl.textContent = `${pollPct}%`;
      this.pollutionNumbersEl.style.color = smogColor;
      this.pollutionMeterFillEl.style.width = `${pollPct}%`;
      this.pollutionMeterFillEl.style.background = smogColor;
      this.pollutionReadoutEl.title = `Industrial Smog: ${pollPct}% (${rateLabel}) — 100% triggers a Biter Raid! Bio-Greenhouses scrub -11/m.`;
    }

    if (this.researchNumbersEl && this.researchMeterFillEl && this.researchReadoutEl) {
      this.researchReadoutEl.classList.toggle('overlay-active', resOpen);
      if (activeRes) {
        const def = CORE_TOOL_RESEARCH[activeRes.toolId];
        this.researchNumbersEl.textContent = `Lv.${activeRes.targetLevel} ${resPct}%`;
        this.researchNumbersEl.style.color = 'var(--signal-amber)';
        this.researchMeterFillEl.style.width = `${resPct}%`;
        this.researchMeterFillEl.style.background = 'var(--signal-amber)';
        this.researchReadoutEl.title = `Researching ${def.name} Lv.${activeRes.targetLevel} (${resPct}%) — Click or press [T]`;
      } else {
        const upgradesDone = toolSum - ALL_CORE_TOOL_IDS.length;
        const maxUpgrades = ALL_CORE_TOOL_IDS.length * (MAX_TOOL_LEVEL - 1);
        const donePct = Math.round((upgradesDone / maxUpgrades) * 100);
        this.researchNumbersEl.textContent =
          upgradesDone >= maxUpgrades ? 'MAX [T]' : `${upgradesDone}/${maxUpgrades} [T]`;
        this.researchNumbersEl.style.color =
          upgradesDone > 0 ? 'var(--signal-cyan)' : 'var(--text-secondary)';
        this.researchMeterFillEl.style.width = `${donePct}%`;
        this.researchMeterFillEl.style.background = 'var(--signal-cyan)';
        this.researchReadoutEl.title = `Core Tool Research Lab (${upgradesDone}/${maxUpgrades} upgrades) — Click or press [T]`;
      }
    }

    this.cameraBadgeEl.textContent = isArch ? 'Map View [Tab]' : 'Engineer [Tab]';
    this.cameraBadgeEl.classList.toggle('architect', isArch);

    this.btnToggleBotEl.textContent = 'COMP-7 [B]';
    this.btnToggleBotEl.classList.toggle('active', botActive);

    this.roomCodeTextEl.textContent = roomCode;
  }

  private updateBuildingInspector(state: WorldState): void {
    if (
      this.tools.selectedBuildingId !== null &&
      !state.buildings[this.tools.selectedBuildingId]
    ) {
      this.tools.selectedBuildingId = null;
    }

    if (this.tools.selectedBuildingId === null) {
      if (this.lastInspectorSig !== 'hidden') {
        this.lastInspectorSig = 'hidden';
        this.lastInspectorLiveSig = '';
        this.inspectorEl.classList.add('hidden');
      }
      return;
    }

    const b: BuildingEntity | undefined = state.buildings[this.tools.selectedBuildingId];
    if (!b) return;

    this.inspectorEl.classList.remove('hidden');

    const def = BUILDINGS[b.type];
    const coreSig = b.coreOutFilters ? b.coreOutFilters.map((x) => x ?? '').join(',') : '';
    const isDamaged = b.hp < b.maxHp ? 1 : 0;
    const iconTok = this.iconStateToken();
    const structSig = `b:${b.id}:${b.type}:${b.recipeId ?? ''}:${b.filterItem ?? ''}:${coreSig}:${isDamaged}:${state.techTier}:${state.bootstrapDone ? 1 : 0}:${iconTok}`;

    if (structSig !== this.lastInspectorSig) {
      this.lastInspectorSig = structSig;
      this.lastInspectorLiveSig = '';

      let controlsHtml = '';
      if (b.type === 'refiner' || b.type === 'assembler') {
        const curRecipe = b.recipeId ?? defaultRecipeForBuilding(b.type);
        const recipeRows = Object.values(RECIPES)
          .filter((r) => r.machine === b.type && isRecipeUnlocked(state, r.id))
          .map((r) => {
            const inIcons = Object.entries(r.inputs)
              .map(
                ([id, qty]) =>
                  `${renderTexturedIconHtml(`item:${id as ItemId}`, 20, ITEMS[id as ItemId].name)}<span>${qty}</span>`
              )
              .join('<span class="codex-arrow">+</span>');
            const outRate = Math.round((60 / r.craftTime) * r.outputCount);
            const active = r.id === curRecipe ? 'active' : '';
            return `
              <button
                type="button"
                class="insp-recipe-btn ${active}"
                data-action="pick-recipe"
                data-building-id="${b.id}"
                data-machine="${b.type}"
                data-recipe-id="${r.id}"
              >
                <span>${escapeHtml(r.name)}</span>
                <span class="insp-recipe-flow tabular">
                  ${inIcons}
                  <span class="codex-arrow">&rarr;</span>
                  ${renderTexturedIconHtml(`item:${r.output}`, 20, ITEMS[r.output].name)}
                  <strong>${outRate}/m</strong>
                </span>
              </button>
            `;
          })
          .join('');

        controlsHtml = `
          <div class="inspector-row">
            <div class="insp-section-label">SELECT RECIPE</div>
            <div class="insp-recipe-list">${recipeRows}</div>
          </div>
        `;
      } else if (b.type === 'splitter') {
        const curFilter = b.filterItem ?? '';
        const itemOptions = ALL_ITEM_IDS.map(
          (id) =>
            `<option value="${id}" ${curFilter === id ? 'selected' : ''}>Priority Front &rarr; ${escapeHtml(ITEMS[id].name)}</option>`
        ).join('');
        const activeIcon =
          curFilter && ITEMS[curFilter]
            ? `<span class="spout-active-item">${renderTexturedIconHtml(`item:${curFilter}`, 18, ITEMS[curFilter].name)}<span>${escapeHtml(ITEMS[curFilter].short)}</span></span>`
            : '<span class="spout-closed-tag">3-WAY BALANCED</span>';

        controlsHtml = `
          <div class="inspector-row">
            <div class="spout-label-row">
              <span class="insp-section-label">SPLITTER LANE FILTER</span>
              ${activeIcon}
            </div>
            <select class="inspector-select" data-action="config-splitter" data-building-id="${b.id}">
              <option value="" ${curFilter === '' ? 'selected' : ''}>Balanced &rarr; Even 3-Way Round-Robin</option>
              ${itemOptions}
            </select>
          </div>
        `;
      } else if (b.type === 'stash_port') {
        const curFilter = b.filterItem ?? '';
        const itemOptions = ALL_ITEM_IDS.map(
          (id) =>
            `<option value="${id}" ${curFilter === id ? 'selected' : ''}>Source &rarr; ${escapeHtml(ITEMS[id].name)}</option>`
        ).join('');
        const activeIcon =
          curFilter && ITEMS[curFilter]
            ? `<span class="spout-active-item">${renderTexturedIconHtml(`item:${curFilter}`, 18, ITEMS[curFilter].name)}<span>${escapeHtml(ITEMS[curFilter].short)}</span></span>`
            : '<span class="spout-closed-tag">SINK TO DEPOT</span>';

        controlsHtml = `
          <div class="inspector-row">
            <div class="spout-label-row">
              <span class="insp-section-label">WIRELESS PROTOCOL</span>
              ${activeIcon}
            </div>
            <select class="inspector-select" data-action="config-stash" data-building-id="${b.id}">
              <option value="" ${curFilter === '' ? 'selected' : ''}>Sink &rarr; Store in Shared Depot</option>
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
                `<option value="${id}" ${cur === id ? 'selected' : ''}>Output &rarr; ${escapeHtml(ITEMS[id].name)}</option>`
            ).join('');
            const spoutBadge =
              cur && ITEMS[cur]
                ? `<span class="spout-active-item">${renderTexturedIconHtml(`item:${cur}`, 16, ITEMS[cur].name)}<span>${escapeHtml(ITEMS[cur].short)}</span></span>`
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
          <div class="inspector-row">
            <div class="insp-section-label">DIRECTIONAL OUTPUT SPOUTS</div>
            ${spouts}
          </div>
        `;
      }

      const repairBtn =
        b.hp < b.maxHp
          ? `<button type="button" class="hud-btn primary" data-action="repair-inspected" data-building-id="${b.id}">Repair [F]</button>`
          : '';
      const demolishBtn = def.buildable
        ? `<button type="button" class="hud-btn danger" data-action="demolish-inspected" data-building-id="${b.id}">Demolish</button>`
        : '';

      this.inspectorEl.innerHTML = `
        <div class="insp-head">
          <div class="insp-tex-icon">${renderTexturedIconHtml(`building:${b.type}`, 36, def.name)}</div>
          <div class="insp-title-col">
            <div class="insp-kicker">FACILITY INSPECTOR</div>
            <div class="insp-name">${escapeHtml(def.name)}</div>
            <div data-insp-status class="insp-status-tag"></div>
          </div>
        </div>
        <div data-insp-buffers class="insp-buffers-box"></div>
        ${controlsHtml}
        <div class="insp-actions-row">
          ${repairBtn}
          ${demolishBtn}
          <button type="button" class="hud-btn subtle" data-action="close-inspector">Close [Esc]</button>
        </div>
      `;
    }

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
    const depotAmmo = state.depot.pulse_cartridge ?? 0;
    const liveSig = `${b.status}:${b.powered ? 1 : 0}:${Math.ceil(b.hp)}:${inSig}:${outItem ?? 'none'}:${outCount}:${pct}:${depotAmmo}:${state.spireCoresDelivered}:${iconTok}`;

    if (liveSig !== this.lastInspectorLiveSig) {
      this.lastInspectorLiveSig = liveSig;
      const statusEl = this.inspectorEl.querySelector<HTMLElement>('[data-insp-status]');
      const bufEl = this.inspectorEl.querySelector<HTMLElement>('[data-insp-buffers]');

      if (statusEl) {
        const st = formatStatusLabel(b.status, b.powered);
        statusEl.textContent = `${st.text}${def.powerDrawKw > 0 ? ` · ${def.powerDrawKw} kW` : ''}`;
        statusEl.style.color = st.color;
      }

      if (bufEl) {
        if (b.type === 'orbital_spire') {
          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span class="insp-io-side">${renderTexturedIconHtml('item:stabilizer_core', 18, 'Stabilizer Core')}<strong class="tabular">${state.spireCoresDelivered} / 20</strong><span>Cores</span></span>
              <span class="tabular">HP ${Math.ceil(b.hp)}/${b.maxHp}</span>
            </div>
          `;
        } else if (b.type === 'pulse_turret') {
          const beltMags = b.inputs.pulse_cartridge ?? 0;
          const modeBadge =
            beltMags > 0
              ? `BELT OVERDRIVE (${beltMags}/16 Mags · 13.5m)`
              : depotAmmo > 0
                ? `DEPOT AMMO (${depotAmmo} Mags · 11.5m)`
                : 'BACKUP CAPACITOR (11.5m)';
          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span class="insp-io-side">${renderTexturedIconHtml('item:pulse_cartridge', 18, 'Autocannon Mag')}<span>${modeBadge}</span></span>
              <span class="tabular">HP ${Math.ceil(b.hp)}/${b.maxHp}</span>
            </div>
          `;
        } else if (b.type === 'anchor_core' || b.type === 'outpost_alpha') {
          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span>Shared Depot Linked</span>
              <span class="tabular">HP ${Math.ceil(b.hp)}/${b.maxHp}</span>
            </div>
          `;
        } else {
          const inMarkup =
            inEntries.length > 0
              ? inEntries
                  .map(
                    ([id, count]) =>
                      `<span class="insp-io-side">${renderTexturedIconHtml(`item:${id}`, 18, ITEMS[id].name)}<strong class="tabular">${count}</strong></span>`
                  )
                  .join(' ')
              : '<span class="insp-io-tag">Empty</span>';

          const outMarkup =
            outItem && outCount > 0
              ? `<span class="insp-io-side">${renderTexturedIconHtml(`item:${outItem}`, 18, ITEMS[outItem].name)}<strong class="tabular">${outCount}</strong></span>`
              : '<span class="insp-io-tag">Empty</span>';

          bufEl.innerHTML = `
            <div class="insp-io-line">
              <span class="insp-io-side"><span class="insp-io-tag">IN</span>${inMarkup}</span>
              <span class="codex-arrow">&rarr;</span>
              <span class="insp-io-side"><span class="insp-io-tag">OUT</span>${outMarkup}</span>
              <span class="tabular">HP ${Math.ceil(b.hp)}/${b.maxHp}</span>
            </div>
            <div class="insp-progress-track"><div class="insp-progress-fill" style="width:${pct}%"></div></div>
          `;
        }
      }
    }
  }

  private updateActiveBlueprintBanner(): void {
    const bp = this.tools.activeBlueprint;
    const sig = bp ? `${bp.id}:${this.tools.rotation}` : 'none';
    if (sig === this.lastBpBannerSig) return;
    this.lastBpBannerSig = sig;

    if (!bp) {
      this.activeBpBannerEl.classList.add('hidden');
      return;
    }

    this.activeBpBannerEl.classList.remove('hidden');
    const dirTag = DIR_SHORT_LABELS[this.tools.rotation];
    this.activeBpBannerEl.innerHTML = `
      <span>Stamping <strong>${escapeHtml(bp.name)}</strong> [${dirTag} &middot; R]</span>
      <button type="button" class="bp-cancel-mini" data-action="cancel-blueprint">Cancel [Esc]</button>
    `;
  }

  private updateQuickbelt(state: WorldState): void {
    const totalStock = ALL_ITEM_IDS.reduce((sum, id) => sum + (state.depot[id] ?? 0), 0);
    const activeKey = this.tools.activeBlueprint
      ? `bp:${this.tools.activeBlueprint.id}`
      : `tool:${this.tools.activeTool ?? 'inspect'}`;

    const slotsSig = Array.from({ length: 8 }, (_, i) => {
      const entry = this.tools.quickbar[i] ?? null;
      if (!entry) return 'empty';
      if (entry === 'inspect' || entry === 'demolish' || entry === 'copy_bp') {
        return `${entry}:L${getToolLevel(state, quickbarToolId(entry))}`;
      }
      const unlocked = isBuildingUnlocked(state, entry) ? 1 : 0;
      const count = computeCraftableCount(state, entry);
      return `${entry}:${unlocked}:${count}`;
    }).join('|');

    const sig = `${this.iconStateToken()}|${activeKey}|rot:${this.tools.rotation}|inv:${this.tools.inventoryOpen ? 1 : 0}|stock:${totalStock}|${slotsSig}`;
    if (sig === this.lastQuickbeltSig) return;
    this.lastQuickbeltSig = sig;

    const rotLabel = DIR_SHORT_LABELS[this.tools.rotation];

    const slotsHtml = Array.from({ length: 8 }, (_, idx) => {
      const entry = this.tools.quickbar[idx] ?? null;
      const keyNum = idx + 1;

      if (!entry) {
        return `
          <button
            type="button"
            class="qbelt-slot is-empty"
            data-action="quickbelt-slot"
            data-slot-index="${idx}"
            title="Empty Toolbelt Slot [${keyNum}] — Click to assign from Inventory"
          >
            <span class="qbelt-key">${keyNum}</span>
            <span class="qbelt-caption">Empty [${keyNum}]</span>
          </button>
        `;
      }

      const isActive = this.isEntryActive(entry);
      const isBuild = entry !== 'inspect' && entry !== 'demolish' && entry !== 'copy_bp';
      const unlocked = !isBuild || isBuildingUnlocked(state, entry);
      const label = entryDisplayName(entry);

      let qtyBadge = '';
      if (isBuild) {
        const count = computeCraftableCount(state, entry);
        const qtyClass =
          entry === 'anchor_core' && count > 0
            ? 'is-ready'
            : count === 0
              ? 'is-zero'
              : '';
        qtyBadge = `<span class="qbelt-qty tabular ${qtyClass}">&times;${count}</span>`;
      } else {
        const toolLvl = getToolLevel(state, quickbarToolId(entry));
        const lvlClass = toolLvl > 1 ? 'is-ready' : '';
        qtyBadge = `<span class="qbelt-qty tabular ${lvlClass}">Lv.${toolLvl}</span>`;
      }

      const rotBadge =
        isActive && isBuild
          ? `<span class="qbelt-rot" title="Press [R] to rotate">${rotLabel} [R]</span>`
          : '';

      const classes = [
        'qbelt-slot',
        isActive ? 'active' : '',
        entry === 'demolish' ? 'is-demolish' : '',
        !unlocked ? 'is-locked' : '',
      ]
        .filter(Boolean)
        .join(' ');

      return `
        <button
          type="button"
          class="${classes}"
          data-action="quickbelt-slot"
          data-slot-index="${idx}"
          title="${escapeHtml(label)} [${keyNum}]"
        >
          <span class="qbelt-key">${keyNum}</span>
          ${rotBadge}
          <span class="qbelt-art">${renderTexturedIconHtml(quickbarThumbId(entry), 58, label)}</span>
          ${qtyBadge}
          <span class="qbelt-caption">${escapeHtml(label)}</span>
        </button>
      `;
    }).join('');

    this.quickbeltEl.innerHTML = `
      <div class="qbelt-slots-row">${slotsHtml}</div>
      <div class="qbelt-divider" aria-hidden="true"></div>
      <button
        id="btn-open-inventory"
        type="button"
        class="qbelt-backpack-btn ${this.tools.inventoryOpen ? 'active' : ''}"
        data-action="toggle-inventory"
        title="Open Engineer Inventory &amp; Fabrication [I]"
      >
        <span class="backpack-top">
          <span class="backpack-key">I</span>
          <span class="backpack-stock tabular">${totalStock}</span>
        </span>
        <span class="backpack-art">${renderTexturedIconHtml('tool:inventory', 40, 'Inventory')}</span>
        <span class="backpack-label">INVENTORY</span>
      </button>
    `;
  }

  private updateInventoryModal(state: WorldState): void {
    const isOpen = this.tools.inventoryOpen;
    if (isOpen !== this.lastInvOpen) {
      this.lastInvOpen = isOpen;
      this.inventoryModalEl.classList.toggle('hidden', !isOpen);
      document.body.classList.toggle('inventory-open', isOpen);
      if (!isOpen) {
        this.hoveredInventoryEntry = null;
        return;
      }
      this.lastInvBodySig = '';
    }

    if (!isOpen) return;

    const tab = this.tools.inventoryTab;
    if (tab !== this.lastInvTab) {
      this.lastInvTab = tab;
      this.lastInvBodySig = '';
    }

    const tabButtons = this.inventoryTabsEl.querySelectorAll<HTMLButtonElement>('.inv-tab-btn');
    for (const btn of tabButtons) {
      const match = btn.dataset.invTab === tab;
      btn.classList.toggle('active', match);
      btn.setAttribute('aria-selected', String(match));
    }

    this.inventoryTierBadgeEl.textContent = `TIER ${state.techTier}`;

    if (tab === 'kits') {
      this.renderKitsTab(state);
    } else if (tab === 'research') {
      this.renderResearchTab(state);
    } else if (tab === 'materials') {
      this.renderMaterialsTab(state);
    } else if (tab === 'armory') {
      this.renderArmoryTab(state);
    } else {
      this.renderCodexTab(state);
    }
  }

  private renderKitsTab(state: WorldState): void {
    const unlockedBuildings = BUILDABLE_KIT_ORDER.filter((t) => isBuildingUnlocked(state, t));
    const pacDeployed = hasAnchorCoreDeployedOrQueued(state);
    const qbSig = this.tools.quickbar.map((x) => x ?? '_').join(',');
    const activeSig = this.tools.activeBlueprint
      ? `bp:${this.tools.activeBlueprint.id}`
      : `t:${this.tools.activeTool ?? 'inspect'}`;
    const countsSig = unlockedBuildings
      .map((t) => `${t}:${computeCraftableCount(state, t)}`)
      .join(',');
    const stockSig = ALL_ITEM_IDS.map((id) => state.depot[id] ?? 0).join(',');
    const toolLvlsSig = ALL_CORE_TOOL_IDS.map((id) => getToolLevel(state, id)).join(',');

    const sig = `kits|${this.iconStateToken()}|${pacDeployed ? 1 : 0}|${qbSig}|${activeSig}|${countsSig}|${stockSig}|${toolLvlsSig}`;
    if (sig === this.lastInvBodySig) return;
    this.lastInvBodySig = sig;

    const toolCardsHtml = HANDHELD_TOOLS.map((tool) => {
      const slotIdx = this.tools.quickbar.indexOf(tool.entry);
      const slotBadge =
        slotIdx !== -1 ? `<span class="kit-slot-pill">[${slotIdx + 1}]</span>` : '';
      const equipped = this.isEntryActive(tool.entry) ? 'is-equipped' : '';
      const tid = quickbarToolId(tool.entry);
      const lvl = getToolLevel(state, tid);
      const curSpec = CORE_TOOL_RESEARCH[tid].tiers[lvl];
      return `
        <button
          type="button"
          class="kit-card ${equipped}"
          data-action="equip-kit"
          data-kit-entry="${tool.entry}"
        >
          <div class="kit-portrait">${renderTexturedIconHtml(quickbarThumbId(tool.entry), 64, tool.name)}</div>
          <div class="kit-info">
            <div class="kit-top-row">
              <span class="kit-title-group">${slotBadge}<span class="kit-name">${escapeHtml(tool.name)}</span></span>
              <span class="kit-dim-badge tabular">Lv.${lvl} &middot; ${escapeHtml(tool.badge)}</span>
            </div>
            <div class="kit-desc">${escapeHtml(curSpec.statSummary)}</div>
          </div>
        </button>
      `;
    }).join('');

    const kitCardsHtml = unlockedBuildings
      .map((type) => {
        const def = BUILDINGS[type];
        const slotIdx = this.tools.quickbar.indexOf(type);
        const slotBadge =
          slotIdx !== -1 ? `<span class="kit-slot-pill">[${slotIdx + 1}]</span>` : '';
        const equipped = this.isEntryActive(type) ? 'is-equipped' : '';
        const count = computeCraftableCount(state, type);

        let craftBadge = '';
        let disabledClass = '';
        if (type === 'anchor_core') {
          if (pacDeployed) {
            craftBadge = '<span class="kit-craft-badge is-deployed">DEPLOYED</span>';
            disabledClass = 'is-disabled';
          } else {
            craftBadge = '<span class="kit-craft-badge">&times;1 READY</span>';
          }
        } else {
          craftBadge = `<span class="kit-craft-badge tabular ${count === 0 ? 'is-zero' : ''}" title="Craftable from Shared Depot: &times;${count}">&times;${count}</span>`;
        }

        return `
          <button
            type="button"
            class="kit-card ${equipped} ${disabledClass}"
            data-action="equip-kit"
            data-kit-entry="${type}"
          >
            <div class="kit-portrait">${renderTexturedIconHtml(`building:${type}`, 64, def.name)}</div>
            <div class="kit-info">
              <div class="kit-top-row">
                <span class="kit-title-group">${slotBadge}<span class="kit-name">${escapeHtml(def.name)}</span></span>
                <span class="kit-dim-badge tabular">${def.w}&times;${def.h}</span>
              </div>
              <div class="kit-meta-row">
                <div class="cost-chip-group">${renderTexturedCostChips(def.cost, state.depot, 15, true, true)}</div>
                ${craftBadge}
              </div>
            </div>
          </button>
        `;
      })
      .join('');

    this.inventoryBodyEl.innerHTML = `
      <section>
        <div class="inv-section-title">
          <span>ENGINEER FIELD TOOLS (LEVEL UP IN [T] LAB)</span>
          <span>Hover + [1–8] Bind Toolbelt</span>
        </div>
        <div class="kits-grid">${toolCardsHtml}</div>
      </section>
      <section>
        <div class="inv-section-title">
          <span>AUTOMATED FACTORY MACHINES (${unlockedBuildings.length})</span>
          <span>Click to Equip &amp; Place</span>
        </div>
        <div class="kits-grid">${kitCardsHtml}</div>
      </section>
    `;
  }

  private renderResearchTab(state: WorldState): void {
    const hubBuilt = hasAnchorCoreDeployedOrQueued(state, false);
    const activeRes = state.activeResearch ?? null;
    const resPct = activeRes ? Math.max(1, Math.min(100, Math.round(activeRes.progress * 100))) : 0;
    const satBonus = state.outpostReclaimed ? 1.35 : 1.0;
    const labSpeedPct = hubBuilt
      ? Math.round(
          (state.powerStats.consumedKw <= 0 ? 1 : state.powerStats.satisfaction) * satBonus * 100
        )
      : 0;
    const toolSig = ALL_CORE_TOOL_IDS.map((id) => `${id}:${getToolLevel(state, id)}`).join(',');
    const stockSig = ALL_ITEM_IDS.map((id) => state.depot[id] ?? 0).join(',');

    const sig = `res|${this.iconStateToken()}|t:${state.techTier}|hub:${hubBuilt ? 1 : 0}|spd:${labSpeedPct}|act:${activeRes ? `${activeRes.toolId}:${activeRes.targetLevel}:${resPct}` : 'none'}|${toolSig}|${stockSig}`;
    if (sig === this.lastInvBodySig) return;
    this.lastInvBodySig = sig;

    let bannerHtml = '';
    if (!hubBuilt) {
      bannerHtml = `
        <div class="research-lab-banner is-offline">
          <div class="research-banner-left">
            ${renderTexturedIconHtml('building:anchor_core', 42, 'Command Hub')}
            <div>
              <div class="research-banner-kicker">COMMAND HUB LAB &middot; OFFLINE</div>
              <div class="research-banner-title">Deploy your 4&times;4 Command Hub [1] to bring the Core Tool Lab online</div>
            </div>
          </div>
        </div>
      `;
    } else if (activeRes) {
      const rDef = CORE_TOOL_RESEARCH[activeRes.toolId];
      const rSpec = rDef.tiers[activeRes.targetLevel];
      const effSpeed = Math.max(0.15, labSpeedPct / 100);
      const remSec = Math.max(
        1,
        Math.ceil(((1 - activeRes.progress) * activeRes.duration) / effSpeed)
      );
      bannerHtml = `
        <div class="research-lab-banner is-active">
          <div class="research-banner-top">
            <div class="research-banner-left">
              ${renderTexturedIconHtml(rDef.thumbId, 44, rDef.name)}
              <div>
                <div class="research-banner-kicker">ACTIVE LAB RESEARCH &middot; ${labSpeedPct}% LAB SPEED${state.outpostReclaimed ? ' (+35% OUTPOST)' : ''}</div>
                <div class="research-banner-title">${escapeHtml(rDef.name)} &rarr; Lv.${activeRes.targetLevel}: ${escapeHtml(rSpec.title)}</div>
              </div>
            </div>
            <div class="research-banner-actions">
              <strong class="tabular research-eta-tag">${resPct}% &middot; ~${remSec}s</strong>
              <button type="button" class="hud-btn subtle" data-action="cancel-tool-research">Cancel (Refund)</button>
            </div>
          </div>
          <div class="research-progress-track"><div class="research-progress-fill" style="width:${resPct}%"></div></div>
        </div>
      `;
    } else {
      bannerHtml = `
        <div class="research-lab-banner">
          <div class="research-banner-left">
            ${renderTexturedIconHtml('building:anchor_core', 40, 'Command Hub Lab')}
            <div>
              <div class="research-banner-kicker">COMMAND HUB LAB &middot; READY (${labSpeedPct}% POWER EFFICIENCY${state.outpostReclaimed ? ' &middot; +35% OUTPOST LINKED' : ''})</div>
              <div class="research-banner-title">Select a Core Tool upgrade below — Research runs automatically on your factory grid</div>
            </div>
          </div>
        </div>
      `;
    }

    const cardsHtml = ALL_CORE_TOOL_IDS.map((toolId) => {
      const def = CORE_TOOL_RESEARCH[toolId];
      const curLvl = getToolLevel(state, toolId);
      const curSpec = def.tiers[curLvl];
      const isMax = curLvl >= MAX_TOOL_LEVEL;
      const isThisActive = activeRes?.toolId === toolId;

      const pipsHtml = ([1, 2, 3, 4] as const)
        .map((lvl) => {
          const cls =
            lvl <= curLvl
              ? 'filled'
              : isThisActive && activeRes?.targetLevel === lvl
                ? 'researching'
                : '';
          return `<span class="tool-lvl-pip ${cls}"></span>`;
        })
        .join('');

      let upgradeSectionHtml = '';
      if (isMax) {
        upgradeSectionHtml = `
          <div class="tool-next-box is-max">
            <span class="badge-owned">MAX LEVEL &middot; ${escapeHtml(curSpec.title)}</span>
            <p class="gear-desc">${escapeHtml(curSpec.perkText)}</p>
          </div>
        `;
      } else {
        const nextLvl = (curLvl + 1) as ToolLevel;
        const nextSpec = def.tiers[nextLvl];
        const tierLocked = nextSpec.unlockTier > state.techTier;
        const affordable = canAffordCost(state.depot, nextSpec.cost);

        let ctaHtml = '';
        if (!hubBuilt) {
          ctaHtml = '<span class="badge-locked">Deploy Hub First</span>';
        } else if (tierLocked) {
          ctaHtml = `<span class="badge-locked">Unlocks Tier ${nextSpec.unlockTier}</span>`;
        } else if (isThisActive) {
          ctaHtml = `<span class="badge-owned tabular">RESEARCHING ${resPct}%</span>`;
        } else {
          const canStart = affordable && !activeRes;
          const btnLabel = activeRes
            ? 'Lab Busy'
            : `Research Lv.${nextLvl} (${nextSpec.researchTime}s)`;
          ctaHtml = `
            <button
              type="button"
              class="hud-btn primary"
              data-action="start-tool-research"
              data-tool-id="${toolId}"
              ${canStart ? '' : 'disabled'}
            >
              ${btnLabel}
            </button>
          `;
        }

        upgradeSectionHtml = `
          <div class="tool-next-box">
            <div class="tool-next-title">NEXT &middot; Lv.${nextLvl}: ${escapeHtml(nextSpec.title)}</div>
            <p class="gear-desc">${escapeHtml(nextSpec.perkText)}</p>
            <div class="gear-action-bar">
              <div class="cost-chip-group">${renderTexturedCostChips(nextSpec.cost, tierLocked ? undefined : state.depot, 18, true)}</div>
              ${ctaHtml}
            </div>
          </div>
        `;
      }

      return `
        <div class="gear-card-v2 tool-research-card ${isThisActive ? 'is-researching' : ''}">
          <div class="gear-portrait">${renderTexturedIconHtml(def.thumbId, 64, def.name)}</div>
          <div class="gear-body">
            <div class="gear-head-row">
              <span class="gear-title">${escapeHtml(def.name)}</span>
              <span class="tool-lvl-group">
                <span class="tool-lvl-pips">${pipsHtml}</span>
                <span class="kit-dim-badge tabular">Lv.${curLvl}/${MAX_TOOL_LEVEL} &middot; ${escapeHtml(def.hotkeyHint)}</span>
              </span>
            </div>
            <div class="tool-cur-stats tabular">ACTIVE: ${escapeHtml(curSpec.statSummary)}</div>
            ${upgradeSectionHtml}
          </div>
        </div>
      `;
    }).join('');

    this.inventoryBodyEl.innerHTML = `
      <section>
        ${bannerHtml}
        <div class="inv-section-title">
          <span>CORE ENGINEER TOOL UPGRADES (SHARED ACROSS SQUAD)</span>
          <span>Powered by Command Hub Grid</span>
        </div>
        <div class="armory-grid">${cardsHtml}</div>
      </section>
    `;
  }

  private renderMaterialsTab(state: WorldState): void {
    const depotSig = ALL_ITEM_IDS.map(
      (id) => `${id}:${state.depot[id] ?? 0}:${Math.round(state.depotRates[id] ?? 0)}`
    ).join('|');
    const sig = `mats|${this.iconStateToken()}|${depotSig}`;
    if (sig === this.lastInvBodySig) return;
    this.lastInvBodySig = sig;

    const cardsHtml = ALL_ITEM_IDS.map((id) => {
      const def = ITEMS[id];
      const qty = state.depot[id] ?? 0;
      const rate = Math.round(state.depotRates[id] ?? 0);
      const undiscovered = qty === 0 && rate === 0;
      const catLabel =
        def.category === 'raw'
          ? 'Raw Ore'
          : def.category === 'processed'
            ? 'Processed'
            : 'Component';

      return `
        <div class="mat-card ${undiscovered ? 'is-undiscovered' : ''}">
          <div class="mat-portrait">
            ${renderTexturedIconHtml(`item:${id}`, 64, def.name)}
            <span class="mat-qty-badge tabular">${qty}</span>
          </div>
          <div class="mat-info">
            <div class="mat-name">${escapeHtml(def.name)}</div>
            <span class="mat-cat-badge cat-${def.category}">${catLabel}</span>
            <div class="mat-rate tabular ${rate > 0 ? '' : 'idle'}">
              ${rate > 0 ? `+${rate}/m` : '0/m'}
            </div>
          </div>
        </div>
      `;
    }).join('');

    this.inventoryBodyEl.innerHTML = `
      <section>
        <div class="inv-section-title">
          <span>SHARED FACTORY DEPOT STOCKPILE (11)</span>
          <span>Live Rolling Throughput</span>
        </div>
        <div class="materials-grid">${cardsHtml}</div>
      </section>
    `;
  }

  private renderArmoryTab(state: WorldState): void {
    const gears = Object.values(ARMORY_GEAR);
    const gearSig = gears
      .map((g) => {
        const owned = state.unlockedGear[g.id] ? 1 : 0;
        const afford = canAffordCost(state.depot, g.cost) ? 1 : 0;
        const stockBits = Object.keys(g.cost)
          .map((k) => state.depot[k as ItemId] ?? 0)
          .join(',');
        return `${g.id}:${owned}:${afford}:${stockBits}`;
      })
      .join('|');
    const bpSig = state.blueprints.map((b) => `${b.id}:${b.name}`).join('|');
    const activeBpId = this.tools.activeBlueprint?.id ?? '';

    const sig = `armory|${this.iconStateToken()}|t:${state.techTier}|${activeBpId}|${gearSig}|${bpSig}`;
    if (sig === this.lastInvBodySig) return;
    this.lastInvBodySig = sig;

    const gearCardsHtml = gears
      .map((g) => {
        const owned = state.unlockedGear[g.id];
        const tierLocked = g.unlockTier > state.techTier;
        const affordable = canAffordCost(state.depot, g.cost);

        let actionHtml = '';
        if (!owned) {
          if (tierLocked) {
            actionHtml = `
              <div class="gear-action-bar">
                <div class="cost-chip-group">${renderTexturedCostChips(g.cost, undefined, 18, true)}</div>
                <span class="badge-locked">Unlocks Tier ${g.unlockTier}</span>
              </div>
            `;
          } else {
            actionHtml = `
              <div class="gear-action-bar">
                <div class="cost-chip-group">${renderTexturedCostChips(g.cost, state.depot, 18, true)}</div>
                <button
                  type="button"
                  class="hud-btn primary"
                  data-action="unlock-gear"
                  data-gear-id="${g.id}"
                  ${affordable ? '' : 'disabled'}
                >
                  Forge &amp; Equip for Squad
                </button>
              </div>
            `;
          }
        }

        return `
          <div class="gear-card-v2">
            <div class="gear-portrait">${renderTexturedIconHtml(`gear:${g.id}`, 64, g.name)}</div>
            <div class="gear-body">
              <div class="gear-head-row">
                <span class="gear-title">${escapeHtml(g.name)}</span>
                ${
                  owned
                    ? '<span class="badge-owned">EQUIPPED</span>'
                    : `<span class="badge-locked">TIER ${g.unlockTier}</span>`
                }
              </div>
              <p class="gear-desc">${escapeHtml(g.benefit)}</p>
              ${actionHtml}
            </div>
          </div>
        `;
      })
      .join('');

    const bpCardsHtml = state.blueprints
      .map((bp) => {
        const isActive = bp.id === activeBpId;
        return `
          <button
            type="button"
            class="bp-card ${isActive ? 'active' : ''}"
            data-action="stamp-blueprint"
            data-bp-id="${escapeHtml(bp.id)}"
          >
            ${renderTexturedIconHtml('tool:copy_bp', 44, bp.name)}
            <div class="bp-card-meta">
              <span class="bp-card-name">${escapeHtml(bp.name)}</span>
              <span class="bp-card-sub">${bp.entries.length} pcs &middot; ${escapeHtml(bp.author)}</span>
            </div>
          </button>
        `;
      })
      .join('');

    this.inventoryBodyEl.innerHTML = `
      <section>
        <div class="inv-section-title">
          <span>ENGINEER EXOSUIT &amp; COMP-7 UPGRADES</span>
          <span>Shared Across All Engineers</span>
        </div>
        <div class="armory-grid">${gearCardsHtml}</div>
      </section>
      <section>
        <div class="inv-section-title">
          <span>SHARED TEAM BLUEPRINTS (${state.blueprints.length})</span>
          <button type="button" class="bp-cancel-mini" data-action="start-copy-bp">+ Copy Module [C]</button>
        </div>
        <div class="blueprints-grid">${bpCardsHtml}</div>
      </section>
    `;
  }

  private renderCodexTab(state: WorldState): void {
    const sig = `codex|${this.iconStateToken()}|t:${state.techTier}|b:${state.bootstrapDone ? 1 : 0}`;
    if (sig === this.lastInvBodySig) return;
    this.lastInvBodySig = sig;

    const cardsHtml = Object.values(RECIPES)
      .map((r) => {
        const unlocked = isRecipeUnlocked(state, r.id);
        const inputsHtml = Object.entries(r.inputs)
          .map(([id, qty]) => {
            const itemId = id as ItemId;
            const def = ITEMS[itemId];
            return `
              <span class="codex-io-pill">
                ${renderTexturedIconHtml(`item:${itemId}`, 32, def.name)}
                <span class="tabular">${qty}&times; ${escapeHtml(def.short)}</span>
              </span>
            `;
          })
          .join('<span class="codex-arrow">+</span>');

        const outDef = ITEMS[r.output];
        const outPerMin = Math.round((60 / r.craftTime) * r.outputCount);
        const machineName = r.machine === 'refiner' ? 'Blast Smelter' : 'Assembler';
        const tierBadge = unlocked
          ? `<span class="codex-rate-tag tabular">${outPerMin}/m &middot; ${machineName} &middot; Tier ${r.unlockTier}</span>`
          : `<span class="badge-locked">Locked &middot; ${r.requireBootstrap && !state.bootstrapDone ? 'Phase 1' : `Tier ${r.unlockTier}`}</span>`;

        return `
          <div class="codex-card ${unlocked ? '' : 'is-locked'}">
            <div class="codex-head">
              <span class="codex-name">${escapeHtml(r.name)}</span>
              ${tierBadge}
            </div>
            <div class="codex-flow">
              ${inputsHtml}
              <span class="codex-arrow">&rarr;</span>
              <span class="codex-io-pill is-output">
                ${renderTexturedIconHtml(`item:${r.output}`, 32, outDef.name)}
                <span class="tabular">${r.outputCount}&times; ${escapeHtml(outDef.name)}</span>
              </span>
            </div>
          </div>
        `;
      })
      .join('');

    this.inventoryBodyEl.innerHTML = `
      <section>
        <div class="inv-section-title">
          <span>FACTORY PRODUCTION RATIOS &amp; CODEX</span>
          <span>2 Drills (60/m) = 1 Belt = 2 Smelters</span>
        </div>
        <div class="codex-grid">${cardsHtml}</div>
      </section>
      <section>
        <div class="inv-section-title">
          <span>FIELD MOVEMENT &amp; LOGISTICS CONTROLS</span>
          <span>Sector 01 Standard Issue</span>
        </div>
        <div class="codex-controls-strip">
          <span><kbd>WASD</kbd> Move</span>
          <span><kbd>Space</kbd> Jump / Ledge Drop</span>
          <span><kbd>1&ndash;8</kbd> Toolbelt</span>
          <span><kbd>I</kbd> Inventory</span>
          <span><kbd>R</kbd> Rotate</span>
          <span><kbd>E</kbd> Ride Pole Cable</span>
          <span><kbd>Tab</kbd> Map View</span>
          <span><kbd>F</kbd> Hand-Mine</span>
          <span><kbd>R-Click</kbd> Demolish</span>
        </div>
      </section>
    `;
  }

  private collectHudObstacleRects(): void {
    this.hudObstacleRects.length = 0;

    const pushIfVisible = (el: HTMLElement | null): void => {
      if (!el || el.classList.contains('hidden')) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        this.hudObstacleRects.push(r);
      }
    };

    pushIfVisible(this.objectivePillEl);
    pushIfVisible(this.coopRosterEl);
    pushIfVisible(this.statusPillEl);
    pushIfVisible(this.inspectorEl);
    pushIfVisible(this.minimapPanelEl);
    pushIfVisible(this.activeBpBannerEl);
    pushIfVisible(this.quickbeltEl);
  }

  private isWorldBoxOccluded(left: number, top: number, right: number, bottom: number): boolean {
    for (let i = 0; i < this.hudObstacleRects.length; i++) {
      const r = this.hudObstacleRects[i];
      if (
        left < r.right + 4 &&
        right > r.left - 4 &&
        top < r.bottom + 4 &&
        bottom > r.top - 4
      ) {
        return true;
      }
    }
    return false;
  }

  private updateWorldLabels(camera: THREE.Camera, labels: WorldLabelItem[]): void {
    this.seenLabelIds.clear();
    this.placedLabelRects.length = 0;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const centerX = vw * 0.5;
    const centerY = vh * 0.5;

    this.collectHudObstacleRects();
    const inspectorOpen = !this.inspectorEl.classList.contains('hidden');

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

      const accentColor = item.color || (isPing ? '#f59e0b' : '#eab308');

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
          cachedW: el.offsetWidth || Math.round(item.text.length * 6.8 + 28),
          cachedH: el.offsetHeight || 24,
          visible: true,
        };
        this.labelPool.set(item.id, entry);
      } else {
        if (!entry.visible) {
          entry.visible = true;
          entry.el.style.display = 'inline-flex';
          if (entry.el.offsetWidth > 0) entry.cachedW = entry.el.offsetWidth;
          if (entry.el.offsetHeight > 0) entry.cachedH = entry.el.offsetHeight;
        }
        if (entry.lastColor !== accentColor) {
          entry.lastColor = accentColor;
          entry.el.style.setProperty('--tag-accent', accentColor);
        }
        if (entry.lastText !== item.text) {
          entry.lastText = item.text;
          entry.textEl.textContent = item.text;
          entry.cachedW = entry.el.offsetWidth || Math.round(item.text.length * 6.8 + 28);
          entry.cachedH = entry.el.offsetHeight || 24;
        }
      }

      if (entry.el.offsetWidth > 0 && entry.el.offsetWidth !== entry.cachedW) {
        entry.cachedW = entry.el.offsetWidth;
      }
      if (entry.el.offsetHeight > 0 && entry.el.offsetHeight !== entry.cachedH) {
        entry.cachedH = entry.el.offsetHeight;
      }

      let dirIndicator = '';
      let isClamped = false;
      let opacityStr = '1';

      const w = Math.max(entry.cachedW || 0, Math.round(item.text.length * 6.8 + 26));
      const h = Math.max(entry.cachedH || 0, 24);

      if (isPing) {
        const halfW = (w + 16) * 0.5;
        const halfH = h * 0.5;

        const minX = 20 + halfW;
        const maxX = Math.max(minX, vw - (inspectorOpen ? 328 : 20) - halfW);
        const minY = 62 + halfH;
        const maxY = Math.max(minY, vh - 96 - halfH);

        const onScreenCenterY = py - halfH;
        const outOfSafeBox =
          !inFront ||
          px < minX ||
          px > maxX ||
          onScreenCenterY < minY ||
          onScreenCenterY > maxY;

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

          if (tx <= ty) {
            dirIndicator = dx < 0 ? '\u25C0' : '\u25B6';
          } else {
            dirIndicator = dy < 0 ? '\u25B2' : '\u25BC';
          }
        }
      }

      // Pairwise screen-space nameplate repulsion so overlapping tags nudge cleanly upward
      const cx = px;
      let cy = isClamped ? py : py - h * 0.5;
      for (let pass = 0; pass < 8; pass++) {
        let nudged = false;
        for (let i = 0; i < this.placedLabelRects.length; i++) {
          const other = this.placedLabelRects[i];
          if (
            Math.abs(cx - other.x) < (w + other.w) * 0.5 + 6 &&
            Math.abs(cy - other.y) < (h + other.h) * 0.5 + 5
          ) {
            cy = other.y - h * 0.5 - other.h * 0.5 - 5;
            nudged = true;
          }
        }
        if (!nudged) break;
      }
      py = isClamped ? cy : cy + h * 0.5;

      if (!isPing) {
        const halfW = w * 0.5;
        const tagLeft = cx - halfW;
        const tagRight = cx + halfW;
        const tagTop = cy - h * 0.5;
        const tagBottom = cy + h * 0.5;

        const outOfEdges =
          tagLeft < 6 || tagRight > vw - 6 || tagTop < 6 || tagBottom > vh - 6;
        if (
          this.tools.inventoryOpen ||
          outOfEdges ||
          this.isWorldBoxOccluded(tagLeft, tagTop, tagRight, tagBottom)
        ) {
          opacityStr = '0';
        }
      }

      if (opacityStr !== '0') {
        this.placedLabelRects.push({ x: cx, y: cy, w, h });
      }

      const className = isPing
        ? isClamped
          ? 'world-tag ping clamped'
          : 'world-tag ping'
        : 'world-tag';

      if (entry.lastClassName !== className) {
        entry.lastClassName = className;
        entry.el.className = className;
      }
      if (entry.lastDir !== dirIndicator) {
        entry.lastDir = dirIndicator;
        entry.dirEl.textContent = dirIndicator;
        entry.dirEl.style.display = dirIndicator ? 'inline-block' : 'none';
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
