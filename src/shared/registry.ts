import type {
  BlueprintEntry,
  BuildingType,
  ContractId,
  CoreToolId,
  GearId,
  ItemId,
  RecipeId,
  SharedBlueprint,
  ToolLevel,
  WorldState,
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
    name: 'Ferrium Iron Ore',
    short: 'Fe-Ore',
    color: '#d97706',
    category: 'raw',
  },
  aether_quartz: {
    id: 'aether_quartz',
    name: 'Raw Quartz Ore',
    short: 'Quartz',
    color: '#cbd5e1',
    category: 'raw',
  },
  vita_pod: {
    id: 'vita_pod',
    name: 'Biomass Pod',
    short: 'Biomass',
    color: '#34d399',
    category: 'raw',
  },
  vita_seed: {
    id: 'vita_seed',
    name: 'Spore Capsule',
    short: 'Seeds',
    color: '#a3e635',
    category: 'processed',
  },
  ferrium_plate: {
    id: 'ferrium_plate',
    name: 'Iron-Steel Plate',
    short: 'Plate',
    color: '#fbbf24',
    category: 'processed',
  },
  quartz_powder: {
    id: 'quartz_powder',
    name: 'Crushed Silica',
    short: 'Silica',
    color: '#e2e8f0',
    category: 'processed',
  },
  bio_fiber: {
    id: 'bio_fiber',
    name: 'Industrial Cable',
    short: 'Cable',
    color: '#10b981',
    category: 'processed',
  },
  mech_frame: {
    id: 'mech_frame',
    name: 'Gearbox Frame',
    short: 'Gearbox',
    color: '#f59e0b',
    category: 'component',
  },
  power_cell: {
    id: 'power_cell',
    name: 'Capacitor Cell',
    short: 'Cell',
    color: '#06b6d4',
    category: 'component',
  },
  pulse_cartridge: {
    id: 'pulse_cartridge',
    name: 'Autocannon Mag',
    short: 'Ammo',
    color: '#fb7185',
    category: 'component',
  },
  stabilizer_core: {
    id: 'stabilizer_core',
    name: 'Rocket Control Core',
    short: 'R-Core',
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
    name: 'Iron-Steel Smelting',
    machine: 'refiner',
    inputs: { ferrium_ore: 1 },
    output: 'ferrium_plate',
    outputCount: 1,
    craftTime: 2.0, // 30/min
    unlockTier: 1,
  },
  bio_weaving: {
    id: 'bio_weaving',
    name: 'Cable Spooling',
    machine: 'refiner',
    inputs: { vita_pod: 1 },
    output: 'bio_fiber',
    outputCount: 1,
    craftTime: 2.0, // 30/min
    unlockTier: 1,
  },
  seed_extraction: {
    id: 'seed_extraction',
    name: 'Spore Extraction',
    machine: 'refiner',
    inputs: { vita_pod: 1 },
    output: 'vita_seed',
    outputCount: 2,
    craftTime: 2.0, // 60 seeds/min -> feeds 2 Greenhouses for net +15 Biomass/min!
    unlockTier: 2,
  },
  quartz_crushing: {
    id: 'quartz_crushing',
    name: 'Silica Crushing',
    machine: 'refiner',
    inputs: { aether_quartz: 1 },
    output: 'quartz_powder',
    outputCount: 2,
    craftTime: 2.0, // 60/min
    unlockTier: 2,
  },
  mech_frame: {
    id: 'mech_frame',
    name: 'Gearbox Assembly',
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
    name: 'Capacitor Cell Pack',
    machine: 'assembler',
    inputs: { quartz_powder: 2, ferrium_plate: 1 },
    output: 'power_cell',
    outputCount: 1,
    craftTime: 4.0, // 15/min -> each cell powers a Steam Boiler-Turbine for 20s @ 350 kW!
    unlockTier: 2,
  },
  pulse_cartridge: {
    id: 'pulse_cartridge',
    name: 'Autocannon Magazine',
    machine: 'assembler',
    inputs: { ferrium_plate: 2, bio_fiber: 1 },
    output: 'pulse_cartridge',
    outputCount: 3,
    craftTime: 2.0, // 90/min — belt directly into Autocannon Turrets for Overdrive defense!
    unlockTier: 1,
    requireBootstrap: true,
  },
  stabilizer_core: {
    id: 'stabilizer_core',
    name: 'Rocket Control Core',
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
    name: 'Command Hub',
    category: 'special',
    w: 4,
    h: 4,
    cost: {},
    powerDrawKw: 0,
    maxHp: 2500,
    buildable: true,
    maxCount: 1,
    unlockTier: 1,
    summary: 'Deployable 4×4 Central Factory Hub. Establishes the Shared Depot, +120 kW generator, and 4 belt ports.',
  },
  outpost_alpha: {
    type: 'outpost_alpha',
    name: 'Supply Outpost',
    category: 'special',
    w: 3,
    h: 3,
    cost: {},
    powerDrawKw: 0,
    maxHp: 1400,
    buildable: false,
    unlockTier: 1,
    summary: 'Northern Canyon logistics depot. Linking power and clearing the wave adds +80 kW, 4 belt spouts & Tier 2.',
  },
  orbital_spire: {
    type: 'orbital_spire',
    name: 'Rocket Stabilizer Silo',
    category: 'special',
    w: 4,
    h: 4,
    cost: {},
    powerDrawKw: 150,
    maxHp: 2000,
    buildable: false,
    unlockTier: 1,
    summary: 'High Crater Rim launch silo. Connect power and belt in 20 Rocket Control Cores to launch the sector relay.',
  },
  belt: {
    type: 'belt',
    name: 'Transport Belt',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 1 },
    powerDrawKw: 0,
    maxHp: 80,
    buildable: true,
    unlockTier: 1,
    hotkey: '1',
    summary: 'Carries 60 items/min (1.0/sec) with automatic smooth corners & ramp slopes. Click and drag L-paths.',
  },
  splitter: {
    type: 'splitter',
    name: 'Mechanical Splitter',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 2 },
    powerDrawKw: 0,
    maxHp: 100,
    buildable: true,
    unlockTier: 1,
    hotkey: '2',
    summary: 'Balances rear input across Front/Left/Right belts, or click to set an Item Filter sorting matching cargo Front.',
  },
  merger: {
    type: 'merger',
    name: 'Belt Merger',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 2 },
    powerDrawKw: 0,
    maxHp: 100,
    buildable: true,
    unlockTier: 1,
    hotkey: '3',
    summary: 'Merges Rear, Left, and Right feeder belts fairly onto a single Front output belt.',
  },
  belt_bridge: {
    type: 'belt_bridge',
    name: 'Conveyor Overpass',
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
    summary: 'Steel truss overpass: routes North-South and East-West belt buses cleanly across each other.',
  },
  mining_rig: {
    type: 'mining_rig',
    name: 'Electric Mining Drill',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 8 },
    powerDrawKw: 15,
    maxHp: 220,
    buildable: true,
    unlockTier: 1,
    hotkey: '5',
    summary: 'Place on Iron, Quartz, or Biomass seams. Extracts 30 ore/min (2 drills saturate 1 Transport Belt).',
  },
  refiner: {
    type: 'refiner',
    name: 'Blast Smelter',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 10 },
    powerDrawKw: 20,
    maxHp: 240,
    buildable: true,
    unlockTier: 1,
    hotkey: '6',
    summary: 'Heavy furnace & crusher: smelts Iron-Steel Plates, spools Cable, crushes Silica, or extracts Spores.',
  },
  relay_pylon: {
    type: 'relay_pylon',
    name: 'Power & Zipline Pole',
    category: 'power',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 5 },
    powerDrawKw: 0,
    maxHp: 160,
    buildable: true,
    unlockTier: 1,
    hotkey: '7',
    summary: 'Extends electric grid across cliffs (16.5m span) AND strings overhead cables (press E to ride!).',
  },
  assembler: {
    type: 'assembler',
    name: 'Assembling Machine',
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
    summary: '2-input automated factory: crafts Gearbox Frames, Capacitor Cells, Autocannon Mags & Rocket Cores.',
  },
  thermal_bank: {
    type: 'thermal_bank',
    name: 'Steam Boiler-Turbine',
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
    summary: 'Belt in Biomass Pods (+60 kW) or Capacitor Cells (+350 kW for 20s) to scale heavy factory power.',
  },
  planter: {
    type: 'planter',
    name: 'Bio-Greenhouse',
    category: 'production',
    w: 2,
    h: 2,
    cost: { ferrium_plate: 12, mech_frame: 6 },
    powerDrawKw: 20,
    maxHp: 240,
    buildable: true,
    unlockTier: 2,
    hotkey: '0',
    summary: 'Cultivates Spores -> Biomass (15/min) AND scrubs -11/min industrial smog to suppress Biter Raids!',
  },
  pulse_turret: {
    type: 'pulse_turret',
    name: 'Autocannon Turret',
    category: 'power',
    w: 1,
    h: 1,
    cost: { ferrium_plate: 10, mech_frame: 2 },
    powerDrawKw: 20,
    maxHp: 340,
    buildable: true,
    unlockTier: 1,
    requireBootstrap: true,
    hotkey: '-',
    summary: 'Twin-barrel turret. Belt in Autocannon Mags directly for +2m range & Armor-Piercing Overdrive, or draw from Depot.',
  },
  stash_port: {
    type: 'stash_port',
    name: 'Logistics Chest',
    category: 'logistics',
    w: 1,
    h: 1,
    cost: { mech_frame: 8, power_cell: 4 },
    powerDrawKw: 15,
    maxHp: 180,
    buildable: true,
    unlockTier: 3,
    hotkey: '=',
    summary: 'Automated Depot buffer chest inside power coverage! Sink mode stores belt cargo; Source mode unloads items.',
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
    name: 'Pylon Zipline Rig',
    unlockTier: 1,
    cost: { ferrium_plate: 12 },
    benefit: 'Press E near any Power & Zipline Pole to ride overhead cables across cliffs at 3× speed.',
  },
  exo_boots: {
    id: 'exo_boots',
    name: 'Thruster Exo-Boots',
    unlockTier: 2,
    cost: { mech_frame: 18, bio_fiber: 20 },
    benefit: '+45% sprint speed AND high-thrust Spacebar jumps capable of vaulting UP 1-tier cliff ledges!',
  },
  build_drone_mk2: {
    id: 'build_drone_mk2',
    name: 'Construction Bots Mk.II',
    unlockTier: 2,
    cost: { mech_frame: 22, power_cell: 12 },
    benefit: '2.2× faster blueprint weld & field repair speed and +50% bot range for all engineers.',
  },
  arc_carbine: {
    id: 'arc_carbine',
    name: 'Tesla Arc Rifle',
    unlockTier: 2,
    cost: { power_cell: 15, pulse_cartridge: 30 },
    benefit: 'Upgrades engineer carbines with high-voltage chain lightning against biter swarms & spawners.',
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
    title: 'Logistic Science I: Smelting Line',
    subtitle: 'Belt your first automated Iron-Steel Smelting line into the Command Hub.',
    cost: { ferrium_plate: 25 },
    rewardText: 'Unlocks Assembling Machine, Autocannon Turret, Steam Boiler-Turbine & Overpass.',
  },
  tier2_outpost_alpha: {
    id: 'tier2_outpost_alpha',
    title: 'Logistic Science II: Supply Outpost',
    subtitle: 'String Power Poles north-west to the Supply Outpost, fortify with Turrets, and hold off the biter wave.',
    cost: { ferrium_plate: 50, mech_frame: 20 },
    requiresOutpostPower: true,
    triggersWave: 'outpost',
    rewardText: 'Unlocks Tier 2 (Bio-Greenhouse Smog Scrubber, Capacitor Cells, Exo-Boots) + Outpost Sub-Depot!',
  },
  tier3_logistics_grid: {
    id: 'tier3_logistics_grid',
    title: 'Chemical Science III: High-Cap Grid',
    subtitle: 'Tap distant Quartz veins to automate Silica Crushing & Capacitor Cells across long belt buses.',
    cost: { power_cell: 30, mech_frame: 30 },
    rewardText: 'Unlocks Tier 3: Logistics Chests & Rocket Control Core assembly!',
  },
  spire_activation: {
    id: 'spire_activation',
    title: 'Launch Protocol: Rocket Stabilizer Silo',
    subtitle: 'Route high-voltage power to the North-East Crater Rim, belt in 20 Rocket Control Cores, and defend the launch!',
    cost: { stabilizer_core: 20 },
    requiresSpirePower: true,
    triggersWave: 'spire',
    rewardText: 'Launches the Orbital Relay and unlocks endless megabase expansion!',
  },
};

export const STARTER_BLUEPRINTS: SharedBlueprint[] = [
  {
    id: 'bp-smelt-pair',
    name: '2x Blast Smelter Column',
    author: 'Standard Issue',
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
    id: 'bp-turret-bastion',
    name: 'Belt-Fed Turret Bastion',
    author: 'Standard Issue',
    entries: [
      { dx: 0, dz: 1, type: 'splitter', dir: 0, filterItem: 'pulse_cartridge' },
      { dx: -1, dz: 1, type: 'belt', dir: 0 },
      { dx: 1, dz: 1, type: 'belt', dir: 0 },
      { dx: -1, dz: 0, type: 'pulse_turret', dir: 0 },
      { dx: 0, dz: 0, type: 'relay_pylon', dir: 0 },
      { dx: 1, dz: 0, type: 'pulse_turret', dir: 0 },
    ] as BlueprintEntry[],
  },
  {
    id: 'bp-planter-loop',
    name: 'Self-Feeding Biomass Loop',
    author: 'Standard Issue',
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

export const MAX_TOOL_LEVEL: ToolLevel = 4;

export interface ToolLevelTierSpec {
  level: ToolLevel;
  title: string;
  unlockTier: 1 | 2 | 3;
  researchTime: number; // seconds at 100% power
  cost: Partial<Record<ItemId, number>>;
  statSummary: string;
  perkText: string;
}

export interface CoreToolResearchDef {
  id: CoreToolId;
  name: string;
  hotkeyHint: string;
  quickbarEntry?: 'inspect' | 'demolish' | 'copy_bp';
  thumbId: 'tool:inspect' | 'tool:demolish' | 'tool:copy_bp' | 'gear:build_drone_mk2';
  tiers: Record<ToolLevel, ToolLevelTierSpec>;
}

export const ALL_CORE_TOOL_IDS: readonly CoreToolId[] = [
  'scanner',
  'deconstructor',
  'blueprint',
  'fabricator',
];

export const CORE_TOOL_RESEARCH: Record<CoreToolId, CoreToolResearchDef> = {
  scanner: {
    id: 'scanner',
    name: 'Field Scanner & Carbine',
    hotkeyHint: 'L-Click / [F]',
    quickbarEntry: 'inspect',
    thumbId: 'tool:inspect',
    tiers: {
      1: {
        level: 1,
        title: 'Standard Issue Scanner',
        unlockTier: 1,
        researchTime: 0,
        cost: {},
        statSummary: '+4 Harvest · +80 HP Repair · 24 Dmg · 9.5m',
        perkText: 'Baseline hand-mining auger, field wrench, and carbine.',
      },
      2: {
        level: 2,
        title: 'Pneumatic Auger & Rifled Barrel',
        unlockTier: 1,
        researchTime: 10,
        cost: { ferrium_plate: 20, bio_fiber: 8 },
        statSummary: '+8 Harvest · +130 HP Repair · 34 Dmg · 11.5m',
        perkText: 'Doubles [F] hand-mining yield, boosts carbine punch +40%, and extends reach.',
      },
      3: {
        level: 3,
        title: 'Twin-Core Drill & Piercing Bolts',
        unlockTier: 2,
        researchTime: 16,
        cost: { mech_frame: 16, pulse_cartridge: 24 },
        statSummary: '+14 Harvest · +200 HP Free Repair · 46 Dmg · 13m',
        perkText: '3.5× hand-harvest yield, zero-plate field repairs, and +1 extra Tesla arc bounce.',
      },
      4: {
        level: 4,
        title: 'Resonance Drill & Rail-Carbine',
        unlockTier: 3,
        researchTime: 22,
        cost: { power_cell: 18, stabilizer_core: 4 },
        statSummary: '+22 Harvest · Full-HP Repair · 62 Dmg · 14.5m',
        perkText: '5.5× harvest yield, instant full-integrity wrench repair, and 0.18s rapid rail-fire.',
      },
    },
  },
  deconstructor: {
    id: 'deconstructor',
    name: 'Deconstructor Cutter',
    hotkeyHint: '[X] / R-Drag',
    quickbarEntry: 'demolish',
    thumbId: 'tool:demolish',
    tiers: {
      1: {
        level: 1,
        title: 'Standard Plasma Torch',
        unlockTier: 1,
        researchTime: 0,
        cost: {},
        statSummary: '1×1 Dismantle · 100% Build Refund',
        perkText: 'Single-tile structure dismantle and ghost cancellation.',
      },
      2: {
        level: 2,
        title: 'Cargo Recovery Vacuum',
        unlockTier: 1,
        researchTime: 10,
        cost: { ferrium_plate: 18, bio_fiber: 6 },
        statSummary: '1×1 Dismantle · +100% Buffer Cargo Recovery',
        perkText: 'Recovers all belt items, machine buffers & turret magazines straight to Depot!',
      },
      3: {
        level: 3,
        title: '3×3 Shift-Sweep Beam',
        unlockTier: 2,
        researchTime: 16,
        cost: { mech_frame: 14, power_cell: 8 },
        statSummary: '3×3 [Shift] Area Sweep · Full Cargo Recovery',
        perkText: 'Hold [Shift] while demolishing to clear a 3×3 swath of belts, ghosts, or machines.',
      },
      4: {
        level: 4,
        title: '5×5 Reclamation Matrix',
        unlockTier: 3,
        researchTime: 22,
        cost: { power_cell: 16, stabilizer_core: 4 },
        statSummary: '5×5 [Shift] Sweep · Partial Craft Salvage',
        perkText: '5×5 Shift-sweep clearing AND converts >=40% machine craft progress into finished items!',
      },
    },
  },
  blueprint: {
    id: 'blueprint',
    name: 'Blueprint CAD Book',
    hotkeyHint: '[C] / Stamp',
    quickbarEntry: 'copy_bp',
    thumbId: 'tool:copy_bp',
    tiers: {
      1: {
        level: 1,
        title: 'Field Sketchpad',
        unlockTier: 1,
        researchTime: 0,
        cost: {},
        statSummary: '80 Max Pcs · 8 Slots · 1.0× Stamp Weld',
        perkText: 'Drag-copy up to 80 tiles and share modules across the squad.',
      },
      2: {
        level: 2,
        title: 'CAD Bus Compiler',
        unlockTier: 1,
        researchTime: 12,
        cost: { ferrium_plate: 22, mech_frame: 6 },
        statSummary: '140 Max Pcs · 12 Slots · 1.3× Stamp Weld',
        perkText: 'Larger 140-piece factory stamps and +30% faster Construction Bot blueprint assembly.',
      },
      3: {
        level: 3,
        title: 'Live-Reconfig Stamp Matrix',
        unlockTier: 2,
        researchTime: 16,
        cost: { mech_frame: 18, power_cell: 10 },
        statSummary: '220 Max Pcs · 16 Slots · 1.65× Weld + Reconfig',
        perkText: 'Stamping over built machines updates their recipes, directions & splitter filters in place!',
      },
      4: {
        level: 4,
        title: 'Megabase Nanoforge Compiler',
        unlockTier: 3,
        researchTime: 22,
        cost: { power_cell: 18, stabilizer_core: 5 },
        statSummary: '340 Max Pcs · 24 Slots · Instant Powered Belts',
        perkText: '2.1× stamp weld speed AND powered belts/splitters materialize instantly on stamp!',
      },
    },
  },
  fabricator: {
    id: 'fabricator',
    name: 'Construction & Zipline Rig',
    hotkeyHint: 'Bots / [E] Cable',
    thumbId: 'gear:build_drone_mk2',
    tiers: {
      1: {
        level: 1,
        title: 'Standard Field Harness',
        unlockTier: 1,
        researchTime: 0,
        cost: {},
        statSummary: '11m Bot Reach · 3 Grid Bots · 1.0× Zipline',
        perkText: 'Baseline personal construction drone, grid welders, and cable pulley.',
      },
      2: {
        level: 2,
        title: 'High-Torque Servo Welders',
        unlockTier: 1,
        researchTime: 12,
        cost: { ferrium_plate: 24, mech_frame: 8 },
        statSummary: '+35% Weld/Repair · 14m Reach · 4 Grid Bots',
        perkText: '+35% faster construction & auto-repair, +3m bot reach, and +25% zipline speed.',
      },
      3: {
        level: 3,
        title: 'Dual-Arc Field Rig',
        unlockTier: 2,
        researchTime: 18,
        cost: { mech_frame: 20, power_cell: 12 },
        statSummary: '+75% Weld/Repair · 17m Reach · 6 Grid Bots',
        perkText: '+75% bot weld/repair speed, 6 concurrent grid bots, and +50% zipline speed.',
      },
      4: {
        level: 4,
        title: 'Autonomous Command Rig',
        unlockTier: 3,
        researchTime: 24,
        cost: { power_cell: 20, stabilizer_core: 5 },
        statSummary: '+125% Weld/Repair · 21m Reach · 9 Grid Bots',
        perkText: '2.25× weld/repair speed, 9 grid bots, and +80% high-velocity cable transit.',
      },
    },
  },
};

export function getToolLevel(state: Pick<WorldState, 'toolLevels'>, toolId: CoreToolId): ToolLevel {
  return state.toolLevels?.[toolId] ?? 1;
}
