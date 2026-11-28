export type Dir = 0 | 1 | 2 | 3;

export type ItemId =
  | 'ferrium_ore'
  | 'aether_quartz'
  | 'vita_pod'
  | 'vita_seed'
  | 'ferrium_plate'
  | 'quartz_powder'
  | 'bio_fiber'
  | 'mech_frame'
  | 'power_cell'
  | 'pulse_cartridge'
  | 'stabilizer_core';

export type BuildingType =
  | 'anchor_core'
  | 'outpost_alpha'
  | 'orbital_spire'
  | 'mining_rig'
  | 'planter'
  | 'belt'
  | 'splitter'
  | 'merger'
  | 'belt_bridge'
  | 'stash_port'
  | 'refiner'
  | 'assembler'
  | 'relay_pylon'
  | 'thermal_bank'
  | 'pulse_turret';

export type RecipeId =
  | 'ferrium_smelting'
  | 'quartz_crushing'
  | 'bio_weaving'
  | 'seed_extraction'
  | 'mech_frame'
  | 'power_cell'
  | 'pulse_cartridge'
  | 'stabilizer_core';

export type GearId =
  | 'zipline_harness'
  | 'exo_boots'
  | 'build_drone_mk2'
  | 'arc_carbine';

export type CoreToolId = 'scanner' | 'deconstructor' | 'blueprint' | 'fabricator';

export type ToolLevel = 1 | 2 | 3 | 4;

export interface ActiveToolResearch {
  toolId: CoreToolId;
  targetLevel: ToolLevel;
  progress: number; // 0..1
  duration: number; // seconds
}

export type ContractId =
  | 'tier1_bootstrap'
  | 'tier2_outpost_alpha'
  | 'tier3_logistics_grid'
  | 'spire_activation';

export type ResourceKind = 'none' | 'ferrium' | 'quartz' | 'vita_patch';

export type MachineStatus = 'working' | 'idle' | 'starved' | 'output_full' | 'no_power';

export interface BeltLaneItem {
  item: ItemId;
  progress: number; // 0..1 across tile
  fromDir: Dir;
}

export interface BuildingEntity {
  id: number;
  type: BuildingType;
  x: number;
  z: number;
  w: number;
  h: number;
  dir: Dir;
  recipeId?: RecipeId;
  filterItem?: ItemId | null;
  coreOutFilters?: [ItemId | null, ItemId | null, ItemId | null, ItemId | null];
  inputs: Partial<Record<ItemId, number>>;
  outputItem: ItemId | null;
  outputCount: number;
  progress: number; // 0..1
  fuelKind?: 'vita_pod' | 'power_cell' | null;
  beltItem?: BeltLaneItem | null;
  bridgeNS?: BeltLaneItem | null;
  bridgeEW?: BeltLaneItem | null;
  rrIndex: number;
  powered: boolean;
  status: MachineStatus;
  hp: number;
  maxHp: number;
  cooldown: number;
}

export interface GhostEntity {
  id: number;
  type: BuildingType;
  x: number;
  z: number;
  w: number;
  h: number;
  dir: Dir;
  recipeId?: RecipeId;
  filterItem?: ItemId | null;
  fromBlueprint?: boolean;
  placedBy: string;
  placedByColor: string;
  buildProgress: number; // 0..1
}

export interface ZiplineRide {
  fromId: number;
  toId: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  t: number; // 0..1
}

export interface PlayerEntity {
  id: string;
  name: string;
  color: string;
  isBot?: boolean;
  x: number;
  y?: number;
  vy?: number;
  z: number;
  moveX: number;
  moveZ: number;
  facing: number;
  hp: number;
  maxHp: number;
  fireCooldown: number;
  cursorX: number;
  cursorZ: number;
  selectedTool: BuildingType | null;
  zipline: ZiplineRide | null;
  droneTargetGhostId: number | null;
}

export interface EnemyEntity {
  id: number;
  kind: 'mite' | 'stalker' | 'warden' | 'nest';
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  speed: number;
  cooldown: number;
}

export interface PylonLink {
  aId: number;
  bId: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  powered: boolean;
}

export interface BlueprintEntry {
  dx: number;
  dz: number;
  type: BuildingType;
  dir: Dir;
  recipeId?: RecipeId;
  filterItem?: ItemId | null;
}

export interface SharedBlueprint {
  id: string;
  name: string;
  author: string;
  entries: BlueprintEntry[];
}

export interface CoopPing {
  id: number;
  x: number;
  z: number;
  label: string;
  color: string;
  author: string;
  ttl: number;
}

export interface SimEvent {
  kind: 'laser' | 'turret_bolt' | 'weld' | 'harvest' | 'milestone' | 'wave_start' | 'explosion';
  x: number;
  z: number;
  tx?: number;
  tz?: number;
  color?: string;
  text?: string;
}

export interface WaveState {
  active: boolean;
  kind: 'outpost' | 'spire';
  timer: number;
  duration: number;
  spawnTimer: number;
}

export interface PowerStats {
  generatedKw: number;
  consumedKw: number;
  satisfaction: number; // 0..1
}

export interface WorldState {
  tick: number;
  roomCode: string;
  nextEntityId: number;
  /** Static terrain data (elevation 0|1|2, ramp flag, resource kind) */
  elevations: number[];
  ramps: number[]; // 1 if walkable cliff slope
  resources: ResourceKind[];

  buildings: Record<number, BuildingEntity>;
  ghosts: Record<number, GhostEntity>;
  /** Tile occupancy lookup: buildingId (>0) or 0 */
  buildingGrid: number[];
  /** Ghost occupancy lookup: ghostId (>0) or 0 */
  ghostGrid: number[];
  /** Powered aura lookup: 1 if inside powered Core/Outpost/Relay coverage */
  powerGrid: number[];
  pylonLinks: PylonLink[];
  powerStats: PowerStats;

  depot: Record<ItemId, number>;
  /** Production rate telemetry over rolling window (items/min into depot) */
  depotRates: Partial<Record<ItemId, number>>;
  depotHistory: Array<{ tick: number; item: ItemId; count: number }>;

  /** Industrial smog accumulation (0..100%); triggers a Biter Raid from nearest Nest at 100% */
  pollutionLevel?: number;
  /** Net industrial emissions per minute (+machines, -Bio-Greenhouses & terrain sink) */
  pollutionRate?: number;

  /** Shared squad Core Tool levels (Lv.1..Lv.4) & active timed Research Lab job */
  toolLevels?: Record<CoreToolId, ToolLevel>;
  activeResearch?: ActiveToolResearch | null;

  techTier: 1 | 2 | 3;
  bootstrapDone: boolean;
  outpostReclaimed: boolean;
  spireCoresDelivered: number;
  spireCompleted: boolean;
  unlockedGear: Record<GearId, boolean>;
  completedContracts: Record<ContractId, boolean>;
  wave: WaveState;

  players: Record<string, PlayerEntity>;
  enemies: Record<number, EnemyEntity>;
  blueprints: SharedBlueprint[];
  pings: CoopPing[];
  events: SimEvent[];
}

export type GameCommand =
  | { type: 'move_input'; playerId: string; moveX: number; moveZ: number; facing: number }
  | { type: 'jump'; playerId: string }
  | { type: 'cursor_move'; playerId: string; x: number; z: number; tool: BuildingType | null }
  | {
      type: 'place_ghost';
      playerId: string;
      buildingType: BuildingType;
      x: number;
      z: number;
      dir: Dir;
      recipeId?: RecipeId;
      filterItem?: ItemId | null;
    }
  | {
      type: 'place_blueprint';
      playerId: string;
      x: number;
      z: number;
      rotation: Dir;
      entries: BlueprintEntry[];
    }
  | { type: 'demolish'; playerId: string; x: number; z: number; bulk?: boolean }
  | {
      type: 'configure_building';
      playerId: string;
      buildingId: number;
      recipeId?: RecipeId;
      filterItem?: ItemId | null;
      coreSlot?: { dir: Dir; item: ItemId | null };
    }
  | { type: 'repair_building'; playerId: string; buildingId: number }
  | { type: 'harvest_node'; playerId: string; x: number; z: number }
  | { type: 'ride_zipline'; playerId: string; targetX?: number; targetZ?: number }
  | { type: 'fire_weapon'; playerId: string; targetX: number; targetZ: number }
  | { type: 'unlock_gear'; playerId: string; gearId: GearId }
  | { type: 'start_tool_research'; playerId: string; toolId: CoreToolId }
  | { type: 'cancel_tool_research'; playerId: string }
  | { type: 'submit_contract'; playerId: string; contractId: ContractId }
  | { type: 'add_ping'; playerId: string; x: number; z: number; label: string }
  | { type: 'save_blueprint'; playerId: string; name: string; entries: BlueprintEntry[] }
  | { type: 'toggle_bot'; playerId: string };

export type ServerMessage =
  | { type: 'welcome'; playerId: string; state: WorldState }
  | { type: 'snapshot'; state: SyncSnapshot };

export interface SyncSnapshot {
  tick: number;
  nextEntityId: number;
  buildings: Record<number, BuildingEntity>;
  ghosts: Record<number, GhostEntity>;
  pylonLinks: PylonLink[];
  powerStats: PowerStats;
  depot: Record<ItemId, number>;
  depotRates: Partial<Record<ItemId, number>>;
  pollutionLevel?: number;
  pollutionRate?: number;
  toolLevels?: Record<CoreToolId, ToolLevel>;
  activeResearch?: ActiveToolResearch | null;
  techTier: 1 | 2 | 3;
  bootstrapDone: boolean;
  outpostReclaimed: boolean;
  spireCoresDelivered: number;
  spireCompleted: boolean;
  unlockedGear: Record<GearId, boolean>;
  completedContracts: Record<ContractId, boolean>;
  wave: WaveState;
  players: Record<string, PlayerEntity>;
  enemies: Record<number, EnemyEntity>;
  blueprints: SharedBlueprint[];
  pings: CoopPing[];
  events: SimEvent[];
}
