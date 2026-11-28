import type {
  BlueprintEntry,
  BuildingType,
  ContractId,
  GearId,
  ItemId,
  RecipeId,
  SharedBlueprint,
} from './types.ts';

export interface ItemDef {
  id: ItemId;
  name: string;
  short: string;
  color: string;
  category: 'raw' | 'processed' | 'component';
}

export const ITEMS: Record<ItemId, ItemDef> = {
  ferrium_ore: {
    id: 'ferrium_ore',
    name: 'Ferrium Ore',
    short: 'Fe-Ore',
    color: '#d97706',
    category: 'raw',
  },
  aether_quartz: {
    id: 'aether_quartz',
    name: 'Aether Quartz',
    short: 'Quartz',
    color: '#38bdf8',
    category: 'raw',
  },
  vita_pod: {
    id: 'vita_pod',
    name: 'Vita-Pod',
    short: 'Vita',
    color: '#34d399',
    category: 'raw',
  },
  vita_seed: {
    id: 'vita_seed',
    name: 'Vita-Seed',
    short: 'Seed',
    color: '#a3e635',
    category: 'processed',
  },
  ferrium_plate: {
    id: 'ferrium_plate',
    name: 'Ferrium Plate',
    short: 'Plate',
    color: '#fbbf24',
    category: 'processed',
  },
  quartz_powder: {
    id: 'quartz_powder',
    name: 'Quartz Powder',
    short: 'Q-Dust',
    color: '#7dd3fc',
    category: 'processed',
  },
  bio_fiber: {
    id: 'bio_fiber',
    name: 'Bio-Fiber',
    short: 'Fiber',
    color: '#10b981',
    category: 'processed',
  },
  mech_frame: {
    id: 'mech_frame',
    name: 'Mech Frame',
    short: 'Frame',
    color: '#f59e0b',
    category: 'component',
  },
  power_cell: {
    id: 'power_cell',
    name: 'Power Cell',
    short: 'Cell',
    color: '#06b6d4',
    category: 'component',
  },
  pulse_cartridge: {
    id: 'pulse_cartridge',
    name: 'Pulse Cartridge',
    short: 'Ammo',
    color: '#fb7185',
    category: 'component',
  },
  stabilizer_core: {
    id: 'stabilizer_core',
    name: 'Stabilizer Core',
    short: 'S-Core',
    color: '#fde047',
    category: 'component',
  },
};

export const ALL_ITEM_IDS = Object.keys(ITEMS) as ItemId[];

export interface RecipeDef {
  id: RecipeId;
  name: string;
  machine: 'refiner' | 'assembler';
  inputs: Partial<Record<ItemId, number>>;
  output: ItemId;
  outputCount: number;
  craftTime: number; // seconds
  unlockTier: 1 | 2 | 3;
  requireBootstrap?: boolean;
}

export const RECIPES: Record<RecipeId, RecipeDef> = {
  ferrium_smelting: {
    id: 'ferrium_smelting',
    name: 'Ferrium Smelting',
    machine: 'refiner',
    inputs: { ferrium_ore: 1 },
    output: 'ferrium_plate',
    outputCount: 1,
    craftTime: 2.0, // 30/min
    unlockTier: 1,
  },
  bio_weaving: {
    id: 'bio_weaving',
    name: 'Bio-Weaving',
    machine: 'refiner',
    inputs: { vita_pod: 1 },
    output: 'bio_fiber',
    outputCount: 1,
    craftTime: 2.0, // 30/min
    unlockTier: 1,
  },
  seed_extraction: {
    id: 'seed_extraction',
    name: 'Seed Extraction',
    machine: 'refiner',
    inputs: { vita_pod: 1 },
    output: 'vita_seed',
    outputCount: 2,
    craftTime: 2.0, // 60 seeds/min -> feeds 2 Planters for net +15 Vita-Pods/min!
    unlockTier: 2,
  },
  quartz_crushing: {
    id: 'quartz_crushing',
    name: 'Quartz Crushing',
    machine: 'refiner',
    inputs: { aether_quartz: 1 },
    output: 'quartz_powder',
    outputCount: 2,
    craftTime: 2.0, // 60/min
    unlockTier: 2,
  },
  mech_frame: {
    id: 'mech_frame',
    name: 'Mech Frame Assembly',
    machine: 'assembler',
    inputs: { ferrium_plate: 2, bio_fiber: 1 },
    output: 'mech_frame',
    outputCount: 1,
    craftTime: 2.0, // 30/min
    unlockTier: 1,
    requireBootstrap: true,
  },
  power_cell: {
    id: 'power_cell',
    name: 'Power Cell Packaging',
    machine: 'assembler',
    inputs: { quartz_powder: 2, ferrium_plate: 1 },
    output: 'power_cell',
    outputCount: 1,
    craftTime: 4.0, // 15/min -> each cell powers a Thermal Bank for 20s @ 350 kW!
    unlockTier: 2,
  },
  pulse_cartridge: {
    id: 'pulse_cartridge',
    name: 'Pulse Cartridge Pack',
    machine: 'assembler',
    inputs: { ferrium_plate: 1, quartz_powder: 1 },
    output: 'pulse_cartridge',
    outputCount: 2,
    craftTime: 2.0, // 60/min
    unlockTier: 2,
  },
  stabilizer_core: {
    id: 'stabilizer_core',
    name: 'Stabilizer Core Matrix',
    machine: 'assembler',
    inputs: { mech_frame: 2, power_cell: 2 },
    output: 'stabilizer_core',
    outputCount: 1,
    craftTime: 5.0, // 12/min
    unlockTier: 3,
  },
};

export interface BuildingDef {
  type: BuildingType;
  name: string;
  category: 'logistics' | 'production' | 'power' | 'special';
  w: number;
  h: number;
  cost: Partial<Record<ItemId, number>>;
  powerDrawKw: number;
  maxHp: number;
  buildable: boolean;
  unlockTier: 1 | 2 | 3;
  requireBootstrap?: boolean;
  maxCount?: number;
  hotkey?: string;
  summary: string;
}

export const BUILDINGS: Record<BuildingType, BuildingDef> = {
  anchor_core: {
    type: 'anchor_core',
    name: 'Anchor Core (PAC)',
    category: 'special',
    w: 4,
    h: 4,
    cost: {},
    powerDrawKw: 0,
    maxHp: 2500,
    buildable: true,
    maxCount: 1,
    unlockTier: 1,
    summary: 'Deployable 4×4 Expedition Hub. Establishes the Shared Depot + 120 kW baseline power and 4 output spouts.',
  },
  outpost_alpha: {
    type: 'outpost_alpha',
    name: 'Outpost Alpha',
    category: 'special',
    w: 3,
    h: 3,
    cost: {},
    powerDrawKw: 0,
    maxHp: 1400,
    buildable: false,
    unlockTier: 1,
    summary: 'Frontier Sub-Core in Canyon Zone. Reclaiming it adds +80 kW power, 4 Depot output spouts, and unlocks Tier 2.',
  },
  orbital_spire: {
    type: 'orbital_spire',
    name: 'Orbital Stabilizer Spire',
    category: 'special',
    w: 4,
    h: 4,
    cost: {},
    powerDrawKw: 150,
    maxHp: 2000,
    buildable: false,
    unlockTier: 1,
    summary: 'Anomaly Ridge megastructure. Tether power and feed 20 Stabilizer Cores to initiate final Sector Reclamation.',
  },
  belt: {
    type: 'belt',
    name: 'Conveyor Belt',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 1 },
    powerDrawKw: 0,
    maxHp: 80,
    buildable: true,
    unlockTier: 1,
    hotkey: '1',
    summary: 'Transports 60 items/min (1.0/sec). Click and drag to route clean L-paths.',
  },
  splitter: {
    type: 'splitter',
    name: 'Splitter',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 2 },
    powerDrawKw: 0,
    maxHp: 100,
    buildable: true,
    unlockTier: 1,
    hotkey: '2',
    summary: 'Accepts items from rear and distributes evenly across available Front, Left, and Right belts.',
  },
  merger: {
    type: 'merger',
    name: 'Merger',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 2 },
    powerDrawKw: 0,
    maxHp: 100,
    buildable: true,
    unlockTier: 1,
    hotkey: '3',
    summary: 'Combines Rear, Left, and Right input belts fairly onto the Front belt.',
  },
  belt_bridge: {
    type: 'belt_bridge',
    name: 'Cross-Bridge',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 3 },
    powerDrawKw: 0,
    maxHp: 110,
    buildable: true,
    unlockTier: 1,
    requireBootstrap: true,
    hotkey: '4',
    summary: '3D overpass crossing: carries North-South and East-West belt lanes across each other without mixing.',
  },
  mining_rig: {
    type: 'mining_rig',
    name: 'Mining Rig',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 8 },
    powerDrawKw: 15,
    maxHp: 220,
    buildable: true,
    unlockTier: 1,
    hotkey: '5',
    summary: 'Place on Ferrium, Quartz, or Wild Vita patches. Extracts 30 ore/min (2 rigs fill 1 belt).',
  },
  refiner: {
    type: 'refiner',
    name: 'Refiner Unit',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 10 },
    powerDrawKw: 20,
    maxHp: 240,
    buildable: true,
    unlockTier: 1,
    hotkey: '6',
    summary: '1-input processor: smelts Ferrium Plates, weaves Bio-Fiber, crushes Quartz, or extracts Vita-Seeds.',
  },
  relay_pylon: {
    type: 'relay_pylon',
    name: 'Relay Pylon',
    category: 'power',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 5 },
    powerDrawKw: 0,
    maxHp: 160,
    buildable: true,
    unlockTier: 1,
    hotkey: '7',
    summary: 'Extends power grid across cliffs (15-tile link) AND strings 3D Squad Ziplines (press E to ride!).',
  },
  assembler: {
    type: 'assembler',
    name: 'Assembler Unit',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 14 },
    powerDrawKw: 30,
    maxHp: 280,
    buildable: true,
    unlockTier: 1,
    requireBootstrap: true,
    hotkey: '8',
    summary: '2-input fabricator: crafts Mech Frames, Power Cells, Pulse Cartridges, and Stabilizer Cores.',
  },
  thermal_bank: {
    type: 'thermal_bank',
    name: 'Thermal Bank',
    category: 'power',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 12, mech_frame: 4 },
    powerDrawKw: 0,
    maxHp: 260,
    buildable: true,
    unlockTier: 1,
    requireBootstrap: true,
    hotkey: '9',
    summary: 'Belt in Vita-Pods (+60 kW) or Power Cells (+350 kW for 20s!) to supercharge the grid.',
  },
  planter: {
    type: 'planter',
    name: 'Planter Dome',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 12, mech_frame: 6 },
    powerDrawKw: 20,
    maxHp: 240,
    buildable: true,
    unlockTier: 2,
    hotkey: '0',
    summary: 'Grows 1 Vita-Seed -> 1 Vita-Pod (15/min) anywhere! Pair 2 Planters + 1 Seed Refiner for infinite biomass.',
  },
  pulse_turret: {
    type: 'pulse_turret',
    name: 'Pulse Turret',
    category: 'power',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 10, mech_frame: 4 },
    powerDrawKw: 25,
    maxHp: 320,
    buildable: true,
    unlockTier: 2,
    hotkey: '-',
    summary: 'Automated frontier defense tower. Fires faster & harder when Depot stocks Pulse Cartridges.',
  },
  stash_port: {
    type: 'stash_port',
    name: 'Protocol Stash Port',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { mech_frame: 8, power_cell: 4 },
    powerDrawKw: 15,
    maxHp: 180,
    buildable: true,
    unlockTier: 3,
    hotkey: '=',
    summary: 'Wireless Depot I/O anywhere in power coverage! Sink mode stores items; Source mode streams chosen item out.',
  },
};

export interface GearDef {
  id: GearId;
  name: string;
  unlockTier: 1 | 2 | 3;
  cost: Partial<Record<ItemId, number>>;
  benefit: string;
}

export const ARMORY_GEAR: Record<GearId, GearDef> = {
  zipline_harness: {
    id: 'zipline_harness',
    name: 'Zipline Harness Mk.I',
    unlockTier: 1,
    cost: { ferrium_plate: 12 },
    benefit: 'Press E near any Relay Pylon to ride overhead 3D cables across cliffs at 3× speed.',
  },
  exo_boots: {
    id: 'exo_boots',
    name: 'Exo-Strider Boots',
    unlockTier: 2,
    cost: { mech_frame: 18, bio_fiber: 20 },
    benefit: '+45% movement speed for every player in the co-op session.',
  },
  build_drone_mk2: {
    id: 'build_drone_mk2',
    name: 'Swarm Build Drone Mk.II',
    unlockTier: 2,
    cost: { mech_frame: 22, power_cell: 12 },
    benefit: '2.2× faster Ghost construction speed and +50% drone weld range for the whole team.',
  },
  arc_carbine: {
    id: 'arc_carbine',
    name: 'Arc Carbine Overclock',
    unlockTier: 2,
    cost: { power_cell: 15, pulse_cartridge: 30 },
    benefit: 'Upgrades squad blasters with high-damage chain lightning for Outpost & Spire waves.',
  },
};

export interface ContractDef {
  id: ContractId;
  title: string;
  subtitle: string;
  cost: Partial<Record<ItemId, number>>;
  requiresOutpostPower?: boolean;
  requiresSpirePower?: boolean;
  triggersWave?: 'outpost' | 'spire';
  rewardText: string;
}

export const CONTRACTS: Record<ContractId, ContractDef> = {
  tier1_bootstrap: {
    id: 'tier1_bootstrap',
    title: 'Phase 1: Bootstrap Production',
    subtitle: 'Automate your first Ferrium Smelting loop into the Anchor Core.',
    cost: { ferrium_plate: 25 },
    rewardText: 'Unlocks Assembler, Thermal Bank, Cross-Bridge & Zipline Harness.',
  },
  tier2_outpost_alpha: {
    id: 'tier2_outpost_alpha',
    title: 'Phase 2: Reclaim Outpost Alpha',
    subtitle: 'Chain Relay Pylons up to Outpost Alpha (north-west canyon), stock supplies, and survive a 45s Stabilization Wave.',
    cost: { ferrium_plate: 50, mech_frame: 20 },
    requiresOutpostPower: true,
    triggersWave: 'outpost',
    rewardText: 'Unlocks Tier 2 (Planters, Power Cells, Pulse Turrets, Squad Gear) + activates Outpost Alpha Sub-Depot!',
  },
  tier3_logistics_grid: {
    id: 'tier3_logistics_grid',
    title: 'Phase 3: High-Energy AIC Network',
    subtitle: 'Automate Quartz Crushing & Power Cells to fulfill Outpost Alpha high-voltage supply order.',
    cost: { power_cell: 30, mech_frame: 30 },
    rewardText: 'Unlocks Tier 3: Protocol Stash Ports & Stabilizer Core fabrication for the Orbital Spire!',
  },
  spire_activation: {
    id: 'spire_activation',
    title: 'Finale: Activate Orbital Stabilizer Spire',
    subtitle: 'Link Relay power to Anomaly Ridge (north-east peak), supply 20 Stabilizer Cores, and defend the 60s Resonance Finale!',
    cost: { stabilizer_core: 20 },
    requiresSpirePower: true,
    triggersWave: 'spire',
    rewardText: 'Reclaims Sector 01 and unlocks endless sandbox expansion!',
  },
};

export const STARTER_BLUEPRINTS: SharedBlueprint[] = [
  {
    id: 'bp-smelt-pair',
    name: '2x Ferrium Smelter Pair',
    author: 'AIC Library',
    entries: [
      { dx: 0, dz: 2, type: 'splitter', dir: 0 },
      { dx: -1, dz: 2, type: 'belt', dir: 0 },
      { dx: 1, dz: 2, type: 'belt', dir: 0 },
      { dx: -2, dz: 0, type: 'refiner', dir: 0, recipeId: 'ferrium_smelting' },
      { dx: 1, dz: 0, type: 'refiner', dir: 0, recipeId: 'ferrium_smelting' },
      { dx: -2, dz: -1, type: 'belt', dir: 1 },
      { dx: -1, dz: -1, type: 'belt', dir: 1 },
      { dx: 0, dz: -1, type: 'merger', dir: 0 },
      { dx: 1, dz: -1, type: 'belt', dir: 3 },
    ] as BlueprintEntry[],
  },
  {
    id: 'bp-planter-loop',
    name: 'Self-Feeding Vita Loop',
    author: 'AIC Library',
    entries: [
      { dx: 0, dz: 2, type: 'refiner', dir: 0, recipeId: 'seed_extraction' },
      { dx: 0, dz: 1, type: 'splitter', dir: 0 },
      { dx: -1, dz: 1, type: 'belt', dir: 0 },
      { dx: 1, dz: 1, type: 'belt', dir: 0 },
      { dx: -2, dz: -1, type: 'planter', dir: 0 },
      { dx: 1, dz: -1, type: 'planter', dir: 0 },
    ] as BlueprintEntry[],
  },
];
