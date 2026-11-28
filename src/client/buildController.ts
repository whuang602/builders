import { inBounds, MAP_SIZE, rotateDir, tileIdx } from '../shared/constants.ts';
import {
  canPlaceBuilding,
  hasAnchorCoreDeployedOrQueued,
  isBuildingUnlocked,
} from '../shared/mapGen.ts';
import { BUILDINGS, getToolLevel } from '../shared/registry.ts';
import type {
  BlueprintEntry,
  BuildingType,
  Dir,
  EnemyEntity,
  ItemId,
  WorldState,
} from '../shared/types.ts';
import { sfx } from './audioSynth.ts';
import type { ClientToolState, DragBeltNode, QuickbarEntry } from './clientTypes.ts';
import type { NetClient } from './netClient.ts';

export interface CameraAdapter {
  setMode(mode: 'pioneer' | 'architect'): void;
  zoomBy(delta: number): void;
  screenToWorldOnTerrain(
    ndcX: number,
    ndcY: number,
    state: WorldState
  ): { x: number; y: number; z: number; tileX: number; tileZ: number } | null;
}

const BUILDABLE_HOTKEY_MAP: ReadonlyMap<string, BuildingType> = new Map(
  Object.values(BUILDINGS)
    .filter((def) => def.buildable && def.hotkey)
    .map((def) => [def.hotkey as string, def.type])
);

export class BuildController {
  private readonly canvas: HTMLCanvasElement;
  private readonly net: NetClient;
  private readonly cameraRig: CameraAdapter;
  private readonly tools: ClientToolState;
  private readonly onToast: (msg: string) => void;

  private readonly keysDown = new Set<string>();
  private readonly demolishedTiles = new Set<number>();

  private isLeftDown = false;
  private isRightDown = false;
  private isCombatHoldDown = false;
  private combatHoldAccum = 0;
  private beltDragStart: { x: number; z: number } | null = null;

  private lastSentMoveX = 0;
  private lastSentMoveZ = 0;
  private lastFacing = 0;
  private moveSendAccum = 0;
  private stoppedForArchitect = false;
  private lastCursorSendMs = 0;
  private customBlueprintSeq = 1;

  constructor(
    canvas: HTMLCanvasElement,
    net: NetClient,
    cameraRig: CameraAdapter,
    tools: ClientToolState,
    onToast: (msg: string) => void
  ) {
    this.canvas = canvas;
    this.net = net;
    this.cameraRig = cameraRig;
    this.tools = tools;
    this.onToast = onToast;

    this.bindEvents();
  }

  updateFrame(dt: number): { panX: number; panZ: number } {
    if (!this.tools.gameStarted) {
      return { panX: 0, panZ: 0 };
    }
    // Once an Anchor Core is deployed/queued (e.g. by a co-op teammate), auto-swap slot 0 & active tool
    if (hasAnchorCoreDeployedOrQueued(this.net.state)) {
      if (this.tools.activeTool === 'anchor_core') {
        this.tools.activeTool = 'belt';
        this.refreshHoverValidity();
      }
      if (this.tools.quickbar[0] === 'anchor_core') {
        this.tools.quickbar[0] = isBuildingUnlocked(this.net.state, 'assembler')
          ? 'assembler'
          : 'merger';
      }
    }

    // Hold-Left-Click continuous combat fire while kiting biters in Field Scanner mode
    if (this.isCombatHoldDown && this.tools.activeTool === null && !this.tools.inventoryOpen) {
      this.combatHoldAccum += dt;
      if (this.combatHoldAccum >= 0.16) {
        this.combatHoldAccum = 0;
        this.tryFireAtHoveredEnemy();
      }
    }

    let rawX = 0;
    let rawZ = 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) rawZ -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) rawZ += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) rawX -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) rawX += 1;

    const len = Math.hypot(rawX, rawZ);
    const dirX = len > 1 ? rawX / len : rawX;
    const dirZ = len > 1 ? rawZ / len : rawZ;

    if (this.tools.cameraMode === 'architect') {
      if (!this.stoppedForArchitect || this.lastSentMoveX !== 0 || this.lastSentMoveZ !== 0) {
        this.stoppedForArchitect = true;
        this.lastSentMoveX = 0;
        this.lastSentMoveZ = 0;
        this.moveSendAccum = 0;
        this.net.send({
          type: 'move_input',
          playerId: this.net.playerId,
          moveX: 0,
          moveZ: 0,
          facing: this.lastFacing,
        });
      }
      return { panX: dirX, panZ: dirZ };
    }

    this.stoppedForArchitect = false;
    const isMoving = Math.abs(dirX) > 0.001 || Math.abs(dirZ) > 0.001;
    if (isMoving) {
      this.lastFacing = Math.atan2(dirX, dirZ);
    }

    const changed =
      Math.abs(dirX - this.lastSentMoveX) > 0.001 ||
      Math.abs(dirZ - this.lastSentMoveZ) > 0.001;

    this.moveSendAccum += dt;
    if (changed || (isMoving && this.moveSendAccum >= 0.05)) {
      this.moveSendAccum = 0;
      this.lastSentMoveX = dirX;
      this.lastSentMoveZ = dirZ;
      this.net.send({
        type: 'move_input',
        playerId: this.net.playerId,
        moveX: dirX,
        moveZ: dirZ,
        facing: this.lastFacing,
      });
    }

    return { panX: 0, panZ: 0 };
  }

  private bindEvents(): void {
    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.onKeyUp(e));
    window.addEventListener('blur', () => {
      this.keysDown.clear();
      this.cancelActivePointerDrags();
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.tools.gameStarted) return;
        e.preventDefault();
        this.cameraRig.zoomBy(e.deltaY * 0.02);
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
  }

  private isFormElement(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || target.isContentEditable;
  }

  private normalizeMoveKey(e: KeyboardEvent): string | null {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
      case 'KeyS':
      case 'ArrowDown':
      case 'KeyA':
      case 'ArrowLeft':
      case 'KeyD':
      case 'ArrowRight':
        return e.code;
      default: {
        const lower = e.key.toLowerCase();
        if (lower === 'w') return 'KeyW';
        if (lower === 's') return 'KeyS';
        if (lower === 'a') return 'KeyA';
        if (lower === 'd') return 'KeyD';
        return null;
      }
    }
  }

  private equipQuickbarEntry(entry: QuickbarEntry | null): void {
    if (!entry) return;
    this.tools.activeBlueprint = null;
    this.tools.dragBeltPath = [];
    this.tools.boxSelectStart = null;
    this.beltDragStart = null;

    if (entry === 'inspect') {
      this.tools.activeTool = null;
      this.refreshHoverValidity();
      return;
    }
    if (entry === 'demolish' || entry === 'copy_bp') {
      this.tools.activeTool = entry;
      this.refreshHoverValidity();
      return;
    }
    const def = BUILDINGS[entry];
    if (!isBuildingUnlocked(this.net.state, entry)) {
      this.onToast(`${def.name} is locked — complete the active Sector Milestone to unlock!`);
      return;
    }
    if (entry === 'anchor_core' && hasAnchorCoreDeployedOrQueued(this.net.state)) {
      this.onToast('Command Hub is already deployed in this sector');
      return;
    }
    this.tools.activeTool = entry;
    this.refreshHoverValidity();
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.tools.gameStarted) return;

    if (this.isFormElement(e.target)) {
      if (e.key === 'Escape' && e.target instanceof HTMLElement) {
        e.target.blur();
      }
      return;
    }

    if (e.ctrlKey || e.metaKey) return;

    const lower = e.key.toLowerCase();
    if (lower === 'i' && !e.repeat) {
      this.tools.inventoryOpen = !this.tools.inventoryOpen;
      return;
    }

    if (lower === 't' && !e.repeat) {
      if (this.tools.inventoryOpen && this.tools.inventoryTab === 'research') {
        this.tools.inventoryOpen = false;
      } else {
        this.tools.inventoryTab = 'research';
        this.tools.inventoryOpen = true;
      }
      sfx.playPlaceGhost();
      return;
    }

    if (e.key === 'Escape') {
      if (e.repeat) return;
      if (this.tools.inventoryOpen) {
        this.tools.inventoryOpen = false;
        return;
      }
      const hadTransient =
        this.tools.activeBlueprint !== null ||
        this.tools.dragBeltPath.length > 0 ||
        this.tools.boxSelectStart !== null;
      this.tools.activeBlueprint = null;
      this.tools.dragBeltPath = [];
      this.tools.boxSelectStart = null;
      this.beltDragStart = null;
      if (this.tools.activeTool !== null || hadTransient) {
        this.tools.activeTool = null;
      } else {
        this.tools.selectedBuildingId = null;
      }
      this.refreshHoverValidity();
      return;
    }

    // Spacebar: Jump / Ledge-Drop in Pioneer Cam (or return to Pioneer in Map Cam)
    if (e.code === 'Space' && !this.tools.inventoryOpen) {
      e.preventDefault();
      if (e.repeat) return;
      if (this.tools.cameraMode === 'architect') {
        this.tools.cameraMode = 'pioneer';
        this.cameraRig.setMode('pioneer');
        this.onToast('Engineer Cam — Following your Pioneer');
      } else {
        this.net.send({ type: 'jump', playerId: this.net.playerId });
        sfx.playJump();
      }
      return;
    }

    // While Inventory modal is open, number keys [1-8] allow quick-equipping without walking
    const moveCode = this.normalizeMoveKey(e);
    if (moveCode && !this.tools.inventoryOpen) {
      if (moveCode.startsWith('Arrow')) {
        e.preventDefault();
      }
      this.keysDown.add(moveCode);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (e.repeat) return;
      this.tools.cameraMode = this.tools.cameraMode === 'pioneer' ? 'architect' : 'pioneer';
      this.cameraRig.setMode(this.tools.cameraMode);
      this.onToast(
        this.tools.cameraMode === 'architect'
          ? 'Tactical Map Cam — Pan freely with WASD (H or Space to return)'
          : 'Engineer Cam — Following your Pioneer'
      );
      return;
    }

    if (lower === 'f') {
      this.harvestNearestOrHovered();
      return;
    }

    if (e.repeat) return;

    if (lower === 'r') {
      this.tools.rotation = rotateDir(this.tools.rotation, 1);
      if (this.beltDragStart && this.tools.dragBeltPath.length === 1) {
        this.tools.dragBeltPath = [
          {
            x: this.beltDragStart.x,
            z: this.beltDragStart.z,
            dir: this.tools.rotation,
          },
        ];
      }
      this.refreshHoverValidity();
      return;
    }

    if (lower === 'e') {
      this.net.send({
        type: 'ride_zipline',
        playerId: this.net.playerId,
        targetX: this.tools.hoverWorldX,
        targetZ: this.tools.hoverWorldZ,
      });
      sfx.playZipline();
      return;
    }

    if (lower === 'b') {
      const botActive = Object.values(this.net.state.players).some((p) => p.isBot);
      this.net.send({ type: 'toggle_bot', playerId: this.net.playerId });
      this.onToast(
        botActive
          ? 'COMP-7 Construction Bot recalled to standby'
          : 'COMP-7 Construction Bot deployed to assist!'
      );
      return;
    }

    if (lower === 'p') {
      this.tools.showPowerOverlay = !this.tools.showPowerOverlay;
      this.onToast(
        this.tools.showPowerOverlay
          ? 'Power Coverage Overlay: ON'
          : 'Power Coverage Overlay: OFF'
      );
      return;
    }

    if (lower === 'c') {
      this.equipQuickbarEntry('copy_bp');
      this.onToast('Blueprint Copy [C]: Drag a box over built facilities to save for the team');
      return;
    }

    if (lower === 'g') {
      this.dropCoopPing();
      return;
    }

    if (lower === 'x') {
      this.equipQuickbarEntry('demolish');
      return;
    }

    // Quick-Belt slots [1..8]
    if (e.key >= '1' && e.key <= '8') {
      const slotIdx = Number(e.key) - 1;
      const entry = this.tools.quickbar[slotIdx] ?? null;
      this.equipQuickbarEntry(entry);
      return;
    }

    const mappedBuilding = BUILDABLE_HOTKEY_MAP.get(e.key);
    if (mappedBuilding) {
      this.equipQuickbarEntry(mappedBuilding);
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    const moveCode = this.normalizeMoveKey(e);
    if (moveCode) {
      this.keysDown.delete(moveCode);
    }
  }

  private updateHoverFromPointer(e: PointerEvent): boolean {
    if (!this.tools.gameStarted) return false;
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;

    const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    const hit = this.cameraRig.screenToWorldOnTerrain(ndcX, ndcY, this.net.state);
    if (!hit) return false;

    const tx = Math.max(0, Math.min(MAP_SIZE - 1, hit.tileX));
    const tz = Math.max(0, Math.min(MAP_SIZE - 1, hit.tileZ));
    this.tools.hoverTileX = tx;
    this.tools.hoverTileZ = tz;
    this.tools.hoverWorldX = hit.x;
    this.tools.hoverWorldZ = hit.z;
    this.refreshHoverValidity();

    const now = performance.now();
    if (now - this.lastCursorSendMs >= 100) {
      this.lastCursorSendMs = now;
      const netTool: BuildingType | null =
        this.tools.activeTool !== null &&
        this.tools.activeTool !== 'demolish' &&
        this.tools.activeTool !== 'copy_bp'
          ? this.tools.activeTool
          : null;
      this.net.send({
        type: 'cursor_move',
        playerId: this.net.playerId,
        x: hit.x,
        z: hit.z,
        tool: netTool,
      });
    }
    return true;
  }

  private refreshHoverValidity(): void {
    const state = this.net.state;
    const tx = this.tools.hoverTileX;
    const tz = this.tools.hoverTileZ;

    if (this.tools.activeBlueprint) {
      let anyValid = false;
      for (const entry of this.tools.activeBlueprint.entries) {
        let rdx = entry.dx;
        let rdz = entry.dz;
        for (let r = 0; r < this.tools.rotation; r++) {
          const tmp = rdx;
          rdx = -rdz;
          rdz = tmp;
        }
        if (
          isBuildingUnlocked(state, entry.type) &&
          canPlaceBuilding(state, entry.type, tx + rdx, tz + rdz, { allowReplaceBelt: true }).ok
        ) {
          anyValid = true;
          break;
        }
      }
      this.tools.hoverValid = anyValid;
      return;
    }

    const tool = this.tools.activeTool;
    if (!tool || tool === 'demolish' || tool === 'copy_bp') {
      this.tools.hoverValid = true;
      return;
    }

    if (!isBuildingUnlocked(state, tool)) {
      this.tools.hoverValid = false;
      return;
    }

    const def = BUILDINGS[tool];
    const idx = tileIdx(tx, tz);
    const sameType1x1 =
      def.w === 1 &&
      def.h === 1 &&
      ((state.buildingGrid[idx] > 0 && state.buildings[state.buildingGrid[idx]]?.type === tool) ||
        (state.ghostGrid[idx] > 0 && state.ghosts[state.ghostGrid[idx]]?.type === tool));

    if (sameType1x1) {
      this.tools.hoverValid = true;
      return;
    }

    this.tools.hoverValid = canPlaceBuilding(state, tool, tx, tz, {
      allowReplaceBelt: true,
    }).ok;
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.tools.gameStarted || this.tools.inventoryOpen) return;
    if (!this.updateHoverFromPointer(e)) return;

    const tx = this.tools.hoverTileX;
    const tz = this.tools.hoverTileZ;

    if (this.isRightDown || (this.isLeftDown && this.tools.activeTool === 'demolish')) {
      this.demolishAtTile(tx, tz, e.shiftKey);
      return;
    }

    if (
      this.isLeftDown &&
      this.beltDragStart &&
      this.tools.activeTool === 'belt' &&
      !this.tools.activeBlueprint
    ) {
      this.tools.dragBeltPath = this.computeLShapedBeltPath(
        this.beltDragStart.x,
        this.beltDragStart.z,
        tx,
        tz
      );
    }
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.tools.gameStarted || this.tools.inventoryOpen) return;
    this.updateHoverFromPointer(e);
    const tx = this.tools.hoverTileX;
    const tz = this.tools.hoverTileZ;

    // Right-click / right-drag always demolishes
    if (e.button === 2) {
      e.preventDefault();
      this.isRightDown = true;
      this.demolishedTiles.clear();
      this.demolishAtTile(tx, tz, e.shiftKey);
      return;
    }

    if (e.button !== 0) return;

    // Alt + Left-Click drops Co-op Objective Ping
    if (e.altKey) {
      e.preventDefault();
      this.dropCoopPing();
      return;
    }

    // 1. Stamp active Shared Blueprint
    if (this.tools.activeBlueprint) {
      this.net.send({
        type: 'place_blueprint',
        playerId: this.net.playerId,
        x: tx,
        z: tz,
        rotation: this.tools.rotation,
        entries: this.tools.activeBlueprint.entries,
      });
      sfx.playPlaceGhost();
      return;
    }

    const tool = this.tools.activeTool;

    // 2. Demolish tool drag
    if (tool === 'demolish') {
      this.isLeftDown = true;
      this.demolishedTiles.clear();
      this.demolishAtTile(tx, tz, e.shiftKey);
      return;
    }

    // 3. Copy Blueprint box-drag start
    if (tool === 'copy_bp') {
      this.isLeftDown = true;
      this.tools.boxSelectStart = { x: tx, z: tz };
      return;
    }

    // 4. Belt L-path drag start
    if (tool === 'belt') {
      if (!isBuildingUnlocked(this.net.state, 'belt')) return;
      this.isLeftDown = true;
      this.beltDragStart = { x: tx, z: tz };
      this.tools.dragBeltPath = this.computeLShapedBeltPath(tx, tz, tx, tz);
      return;
    }

    // 5. Standard Building placement
    if (tool !== null) {
      if (!isBuildingUnlocked(this.net.state, tool)) {
        this.onToast(`${BUILDINGS[tool].name} is not unlocked yet`);
        return;
      }

      const state = this.net.state;
      const def = BUILDINGS[tool];
      const idx = tileIdx(tx, tz);
      const sameType1x1 =
        def.w === 1 &&
        def.h === 1 &&
        ((state.buildingGrid[idx] > 0 && state.buildings[state.buildingGrid[idx]]?.type === tool) ||
          (state.ghostGrid[idx] > 0 && state.ghosts[state.ghostGrid[idx]]?.type === tool));
      const check = canPlaceBuilding(state, tool, tx, tz, { allowReplaceBelt: true });

      if (!sameType1x1 && !check.ok) {
        if (check.reason) this.onToast(check.reason);
        return;
      }

      const recipeId = this.tools.selectedRecipeByMachine[tool];
      const filterItem =
        tool === 'stash_port' ? (this.tools.selectedStashFilter as ItemId | null) : undefined;

      this.net.send({
        type: 'place_ghost',
        playerId: this.net.playerId,
        buildingType: tool,
        x: tx,
        z: tz,
        dir: this.tools.rotation,
        recipeId,
        filterItem,
      });
      if (tool === 'anchor_core') {
        this.tools.activeTool = 'belt';
        if (this.tools.quickbar[0] === 'anchor_core') {
          this.tools.quickbar[0] = 'merger';
        }
        this.onToast('Deploying Command Hub — Autonomous drop-pod bots incoming!');
      }
      sfx.playPlaceGhost();
      return;
    }

    // 6. Inspect / Pioneer Action mode (activeTool === null)
    this.handleInspectOrCombatClick(tx, tz);
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.button === 2) {
      this.isRightDown = false;
      this.demolishedTiles.clear();
      return;
    }

    if (e.button === 0) {
      this.isCombatHoldDown = false;
      this.combatHoldAccum = 0;
    }

    if (e.button !== 0 || !this.isLeftDown) return;
    this.isLeftDown = false;
    this.demolishedTiles.clear();

    // Commit Belt L-path drag
    if (this.beltDragStart && this.tools.dragBeltPath.length > 0) {
      const path = this.tools.dragBeltPath;
      for (const node of path) {
        this.net.send({
          type: 'place_ghost',
          playerId: this.net.playerId,
          buildingType: 'belt',
          x: node.x,
          z: node.z,
          dir: node.dir,
        });
      }
      this.tools.rotation = path[path.length - 1].dir;
      this.tools.dragBeltPath = [];
      this.beltDragStart = null;
      sfx.playPlaceGhost();
      return;
    }

    this.beltDragStart = null;
    this.tools.dragBeltPath = [];

    // Commit Copy Blueprint box selection
    if (this.tools.activeTool === 'copy_bp' && this.tools.boxSelectStart) {
      const start = this.tools.boxSelectStart;
      this.tools.boxSelectStart = null;
      this.commitBlueprintCopyBox(start.x, start.z, this.tools.hoverTileX, this.tools.hoverTileZ);
    }
  }

  private cancelActivePointerDrags(): void {
    this.isLeftDown = false;
    this.isRightDown = false;
    this.isCombatHoldDown = false;
    this.combatHoldAccum = 0;
    this.demolishedTiles.clear();
    this.beltDragStart = null;
    this.tools.dragBeltPath = [];
    this.tools.boxSelectStart = null;
  }

  private computeLShapedBeltPath(sx: number, sz: number, ex: number, ez: number): DragBeltNode[] {
    if (sx === ex && sz === ez) {
      return [{ x: sx, z: sz, dir: this.tools.rotation }];
    }

    const coords: Array<{ x: number; z: number }> = [{ x: sx, z: sz }];
    const dx = ex - sx;
    const dz = ez - sz;
    const xFirst = Math.abs(dx) >= Math.abs(dz);

    if (xFirst) {
      const stepX = dx >= 0 ? 1 : -1;
      for (let x = sx + stepX; dx !== 0 && (stepX > 0 ? x <= ex : x >= ex); x += stepX) {
        coords.push({ x, z: sz });
      }
      const stepZ = dz >= 0 ? 1 : -1;
      for (let z = sz + stepZ; dz !== 0 && (stepZ > 0 ? z <= ez : z >= ez); z += stepZ) {
        coords.push({ x: ex, z });
      }
    } else {
      const stepZ = dz >= 0 ? 1 : -1;
      for (let z = sz + stepZ; dz !== 0 && (stepZ > 0 ? z <= ez : z >= ez); z += stepZ) {
        coords.push({ x: sx, z });
      }
      const stepX = dx >= 0 ? 1 : -1;
      for (let x = sx + stepX; dx !== 0 && (stepX > 0 ? x <= ex : x >= ex); x += stepX) {
        coords.push({ x, z: ez });
      }
    }

    const nodes: DragBeltNode[] = [];
    for (let i = 0; i < coords.length - 1; i++) {
      const cur = coords[i];
      const nxt = coords[i + 1];
      nodes.push({
        x: cur.x,
        z: cur.z,
        dir: this.stepDirBetween(cur.x, cur.z, nxt.x, nxt.z),
      });
    }

    const lastCoord = coords[coords.length - 1];
    const finalDir = nodes.length > 0 ? nodes[nodes.length - 1].dir : this.tools.rotation;
    nodes.push({
      x: lastCoord.x,
      z: lastCoord.z,
      dir: finalDir,
    });

    return nodes;
  }

  private stepDirBetween(ax: number, az: number, bx: number, bz: number): Dir {
    if (bz < az) return 0; // North (-Z)
    if (bx > ax) return 1; // East (+X)
    if (bz > az) return 2; // South (+Z)
    return 3; // West (-X)
  }

  private demolishAtTile(tx: number, tz: number, shiftSweep = false): void {
    if (!inBounds(tx, tz)) return;
    const state = this.net.state;
    const deconLvl = getToolLevel(state, 'deconstructor');
    const useBulk = shiftSweep && deconLvl >= 3;
    const idx = tileIdx(tx, tz);
    const dedupKey = useBulk ? idx + MAP_SIZE * MAP_SIZE : idx;
    if (this.demolishedTiles.has(dedupKey)) return;
    this.demolishedTiles.add(dedupKey);

    const radius = useBulk ? (deconLvl >= 4 ? 2 : 1) : 0;
    let foundTarget = false;
    for (let dz = -radius; dz <= radius && !foundTarget; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const cx = tx + dx;
        const cz = tz + dz;
        if (!inBounds(cx, cz)) continue;
        const cIdx = tileIdx(cx, cz);
        const bId = state.buildingGrid[cIdx];
        if (
          state.ghostGrid[cIdx] > 0 ||
          (bId > 0 && state.buildings[bId] && BUILDINGS[state.buildings[bId].type].buildable)
        ) {
          foundTarget = true;
          break;
        }
      }
    }

    this.net.send({
      type: 'demolish',
      playerId: this.net.playerId,
      x: tx,
      z: tz,
      ...(useBulk ? { bulk: true } : {}),
    });

    if (foundTarget) {
      sfx.playDemolish();
    }
  }

  private commitBlueprintCopyBox(ax: number, az: number, bx: number, bz: number): void {
    const minX = Math.min(ax, bx);
    const maxX = Math.max(ax, bx);
    const minZ = Math.min(az, bz);
    const maxZ = Math.max(az, bz);
    const cx = Math.floor((minX + maxX) / 2);
    const cz = Math.floor((minZ + maxZ) / 2);

    const bpLvl = getToolLevel(this.net.state, 'blueprint');
    const maxPcs = bpLvl === 4 ? 340 : bpLvl === 3 ? 220 : bpLvl === 2 ? 140 : 80;

    const entries: BlueprintEntry[] = [];
    for (const b of Object.values(this.net.state.buildings)) {
      if (!BUILDINGS[b.type].buildable || b.type === 'anchor_core') continue;
      const overlaps =
        b.x + b.w - 1 >= minX &&
        b.x <= maxX &&
        b.z + b.h - 1 >= minZ &&
        b.z <= maxZ;
      if (!overlaps) continue;

      const entry: BlueprintEntry = {
        dx: b.x - cx,
        dz: b.z - cz,
        type: b.type,
        dir: b.dir,
      };
      if (b.recipeId) entry.recipeId = b.recipeId;
      if (b.filterItem) entry.filterItem = b.filterItem;
      entries.push(entry);
      if (entries.length >= maxPcs) break;
    }

    if (entries.length === 0) {
      this.onToast('No built facilities inside box — drag over finished machines & belts!');
      return;
    }

    const seq = Math.max(this.customBlueprintSeq++, this.net.state.blueprints.length + 1);
    this.customBlueprintSeq = seq + 1;
    const name = `Module #${seq} (${entries.length} pcs)`;

    this.net.send({
      type: 'save_blueprint',
      playerId: this.net.playerId,
      name,
      entries,
    });
    this.tools.activeTool = null;
    sfx.playPlaceGhost();
    this.onToast(`Saved Shared Blueprint: ${name}`);
  }

  private tryFireAtHoveredEnemy(): boolean {
    const state = this.net.state;
    const wx = this.tools.hoverWorldX;
    const wz = this.tools.hoverWorldZ;

    let targetEnemy: EnemyEntity | null = null;
    let bestEnemyD2 = 4.5 * 4.5;
    for (const enemy of Object.values(state.enemies)) {
      const d2 = (enemy.x - wx) ** 2 + (enemy.z - wz) ** 2;
      if (d2 <= bestEnemyD2) {
        bestEnemyD2 = d2;
        targetEnemy = enemy;
      }
    }

    if (!targetEnemy) return false;

    this.net.send({
      type: 'fire_weapon',
      playerId: this.net.playerId,
      targetX: targetEnemy.x,
      targetZ: targetEnemy.z,
    });
    sfx.playLaser();
    return true;
  }

  private handleInspectOrCombatClick(tx: number, tz: number): void {
    // 1. Fire weapon (and engage continuous hold-to-fire) if an enemy is within 4.5m of cursor
    if (this.tryFireAtHoveredEnemy()) {
      this.isCombatHoldDown = true;
      this.combatHoldAccum = 0;
      return;
    }

    const state = this.net.state;
    if (!inBounds(tx, tz)) {
      this.tools.selectedBuildingId = null;
      return;
    }

    const idx = tileIdx(tx, tz);

    // 2. Select building under cursor
    const bId = state.buildingGrid[idx];
    if (bId > 0 && state.buildings[bId]) {
      this.tools.selectedBuildingId = bId;
      return;
    }

    // 3. Hand-harvest resource patch under cursor
    if (state.resources[idx] !== 'none') {
      this.net.send({
        type: 'harvest_node',
        playerId: this.net.playerId,
        x: tx,
        z: tz,
      });
      sfx.playPlaceGhost();
      return;
    }

    // 4. Clear inspector selection
    this.tools.selectedBuildingId = null;
  }

  private harvestNearestOrHovered(): void {
    const state = this.net.state;
    const me = state.players[this.net.playerId];
    const px = me ? me.x : this.tools.hoverWorldX;
    const pz = me ? me.z : this.tools.hoverWorldZ;
    const scanLvl = getToolLevel(state, 'scanner');
    const maxRange = 9.4 + (scanLvl - 1) * 1.7;
    const maxRange2 = maxRange * maxRange;

    const hx = this.tools.hoverTileX;
    const hz = this.tools.hoverTileZ;

    // 1. Wrench-repair hovered or nearby damaged facility first!
    if (inBounds(hx, hz)) {
      const hbId = state.buildingGrid[tileIdx(hx, hz)];
      const hb = hbId > 0 ? state.buildings[hbId] : undefined;
      if (hb && hb.hp < hb.maxHp) {
        this.net.send({ type: 'repair_building', playerId: this.net.playerId, buildingId: hb.id });
        sfx.playPlaceGhost();
        return;
      }
    }

    if (inBounds(hx, hz) && state.resources[tileIdx(hx, hz)] !== 'none') {
      const hd2 = (hx + 0.5 - px) ** 2 + (hz + 0.5 - pz) ** 2;
      if (hd2 <= maxRange2) {
        this.net.send({
          type: 'harvest_node',
          playerId: this.net.playerId,
          x: hx,
          z: hz,
        });
        sfx.playPlaceGhost();
        return;
      }
    }

    // Check nearby damaged buildings before scanning distant ore
    let damagedId = -1;
    let bestDmgD2 = maxRange2;
    for (const b of Object.values(state.buildings)) {
      if (b.hp <= 0 || b.hp >= b.maxHp) continue;
      const d2 = (b.x + b.w * 0.5 - px) ** 2 + (b.z + b.h * 0.5 - pz) ** 2;
      if (d2 < bestDmgD2) {
        bestDmgD2 = d2;
        damagedId = b.id;
      }
    }
    if (damagedId > 0) {
      this.net.send({ type: 'repair_building', playerId: this.net.playerId, buildingId: damagedId });
      sfx.playPlaceGhost();
      return;
    }

    let bestX = -1;
    let bestZ = -1;
    let bestD2 = maxRange2;
    const minX = Math.max(0, Math.floor(px - maxRange));
    const maxX = Math.min(MAP_SIZE - 1, Math.ceil(px + maxRange));
    const minZ = Math.max(0, Math.floor(pz - maxRange));
    const maxZ = Math.min(MAP_SIZE - 1, Math.ceil(pz + maxRange));

    for (let z = minZ; z <= maxZ; z++) {
      for (let x = minX; x <= maxX; x++) {
        if (state.resources[tileIdx(x, z)] === 'none') continue;
        const d2 = (x + 0.5 - px) ** 2 + (z + 0.5 - pz) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestX = x;
          bestZ = z;
        }
      }
    }

    if (bestX >= 0) {
      this.net.send({
        type: 'harvest_node',
        playerId: this.net.playerId,
        x: bestX,
        z: bestZ,
      });
      sfx.playPlaceGhost();
    } else {
      this.onToast('Walk closer to an Ore Seam or damaged machine [F]');
    }
  }

  private dropCoopPing(): void {
    const state = this.net.state;
    const tx = this.tools.hoverTileX;
    const tz = this.tools.hoverTileZ;
    const px = tx + 0.5;
    const pz = tz + 0.5;

    let label = 'Rally Here';
    for (const enemy of Object.values(state.enemies)) {
      if ((enemy.x - px) ** 2 + (enemy.z - pz) ** 2 <= 9) {
        label = enemy.kind === 'nest' ? 'Clear Corruption Nest!' : 'Hostiles Detected!';
        break;
      }
    }

    if (label === 'Rally Here' && inBounds(tx, tz)) {
      const idx = tileIdx(tx, tz);
      const bId = state.buildingGrid[idx];
      if (bId > 0 && state.buildings[bId]) {
        label = BUILDINGS[state.buildings[bId].type].name;
      } else if (state.resources[idx] === 'ferrium') {
        label = 'Ferrium Vein';
      } else if (state.resources[idx] === 'quartz') {
        label = 'Aether Quartz';
      } else if (state.resources[idx] === 'vita_patch') {
        label = 'Wild Vita Patch';
      }
    }

    this.net.send({
      type: 'add_ping',
      playerId: this.net.playerId,
      x: px,
      z: pz,
      label,
    });
    sfx.playPlaceGhost();
  }
}
