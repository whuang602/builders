import * as THREE from 'three';

export type FactorioSpriteId =
  | 'anchor_core'
  | 'mining_rig'
  | 'refiner'
  | 'assembler'
  | 'thermal_bank'
  | 'planter'
  | 'pulse_turret'
  | 'relay_pylon'
  | 'splitter'
  | 'merger'
  | 'belt_bridge'
  | 'stash_port'
  | 'outpost_alpha'
  | 'orbital_spire'
  | 'alien_nest';

/** 4x4 (2560x2560, 640px/cell, 20px transparent border, bottom-aligned) Factorio 2.5D Isometric Sprite Atlas */
export const FACTORIO_SPRITE_CELLS: Record<FactorioSpriteId, { col: number; row: number }> = {
  anchor_core: { col: 0, row: 0 },
  mining_rig: { col: 1, row: 0 },
  refiner: { col: 2, row: 0 },
  assembler: { col: 3, row: 0 },
  thermal_bank: { col: 0, row: 1 },
  planter: { col: 1, row: 1 },
  pulse_turret: { col: 2, row: 1 },
  relay_pylon: { col: 3, row: 1 },
  splitter: { col: 0, row: 2 },
  merger: { col: 1, row: 2 },
  belt_bridge: { col: 2, row: 2 },
  stash_port: { col: 3, row: 2 },
  outpost_alpha: { col: 0, row: 3 },
  orbital_spire: { col: 1, row: 3 },
  alien_nest: { col: 2, row: 3 },
};

/** 6x6 (1536x1536, 256px/cell, 12px transparent border, centered) Factorio 2D Inventory & Tool Icon Atlas */
export const FACTORIO_ICON_CELLS: Readonly<Record<string, { col: number; row: number }>> = {
  'item:ferrium_ore': { col: 0, row: 0 },
  'item:aether_quartz': { col: 1, row: 0 },
  'item:vita_pod': { col: 2, row: 0 },
  'item:ferrium_plate': { col: 3, row: 0 },
  'item:vita_seed': { col: 4, row: 0 },
  'item:quartz_powder': { col: 5, row: 0 },
  'item:bio_fiber': { col: 0, row: 1 },
  'item:mech_frame': { col: 1, row: 1 },
  'item:power_cell': { col: 2, row: 1 },
  'item:pulse_cartridge': { col: 3, row: 1 },
  'item:stabilizer_core': { col: 4, row: 1 },
  'tool:inspect': { col: 5, row: 1 },
  'tool:demolish': { col: 0, row: 2 },
  'tool:copy_bp': { col: 1, row: 2 },
  'tool:inventory': { col: 2, row: 2 },
  'gear:zipline_harness': { col: 3, row: 2 },
  'gear:exo_boots': { col: 4, row: 2 },
  'gear:build_drone_mk2': { col: 5, row: 2 },
  'gear:arc_carbine': { col: 0, row: 3 },
  'building:belt': { col: 1, row: 3 },
  'building:anchor_core': { col: 2, row: 3 },
  'building:mining_rig': { col: 3, row: 3 },
  'building:refiner': { col: 4, row: 3 },
  'building:assembler': { col: 5, row: 3 },
  'building:thermal_bank': { col: 0, row: 4 },
  'building:planter': { col: 1, row: 4 },
  'building:pulse_turret': { col: 2, row: 4 },
  'building:relay_pylon': { col: 3, row: 4 },
  'building:splitter': { col: 4, row: 4 },
  'building:merger': { col: 5, row: 4 },
  'building:belt_bridge': { col: 0, row: 5 },
  'building:stash_port': { col: 1, row: 5 },
  'building:outpost_alpha': { col: 2, row: 5 },
  'building:orbital_spire': { col: 3, row: 5 },
};

/** 8x8 (2048x2048, 256px/cell) 8-Frame Stepped Factorio Building Mechanical Animation Flipbook */
export const FACTORIO_ANIM_ROWS: Readonly<Record<string, number>> = {
  mining_rig: 0,
  refiner: 1,
  assembler: 2,
  thermal_bank: 3,
  planter: 4,
  anchor_core: 5,
  pulse_turret: 6,
  outpost_alpha: 7,
  orbital_spire: 7,
};

/** 16x8 (4096x2048, 256px/cell) 8-Directional x 16-Frame Animated Factorio Engineer Sprite Sheet */
export const FACTORIO_ENGINEER_GRID = { cols: 16, rows: 8 } as const;

/** 4x3 (2048x1536, 512px/cell) Halo-Free Factorio World Mined Resource Outcrop Atlas */
export const FACTORIO_WORLD_GOODS_ROWS = {
  ferrium: 0,
  quartz: 1,
  vita_patch: 2,
} as const;

export interface WorldTextureSet {
  // Dedicated 2560x2560 4x4 Halo-Free RGBA Factorio 2.5D Isometric Machine & Nest Sprite Atlas + 3D Relief & Upper Parallax
  factorioSpritesAtlas: THREE.Texture;
  factorioSpritesEmissive: THREE.Texture;
  factorioSpritesDepth: THREE.Texture;
  factorioSpritesBump: THREE.Texture;
  factorioUpperLayersAtlas: THREE.Texture;

  // Dedicated 2048x2048 8x8 (8-Frame x 8-Machine) Stepped Mechanical Working Animation Flipbook
  factorioAnimAtlas: THREE.Texture;
  factorioAnimEmissive: THREE.Texture;

  // Dedicated 4096x2048 16x8 (128-Frame) 8-Directional Animated Factorio Engineer Sprite Sheet
  factorioEngineerSheet: THREE.Texture;
  factorioEngineerEmissive: THREE.Texture;
  factorioEngineerDepth: THREE.Texture;

  // Dedicated 2048x1536 4x3 Halo-Free Factorio World Mined Resource Outcrop Atlas
  factorioWorldGoodsAtlas: THREE.Texture;
  factorioWorldGoodsBump: THREE.Texture;

  // Dedicated 1536x1536 6x6 Halo-Free RGBA Factorio 2D Painted Item, Tool & Kit Icon Atlas
  factorioIconsAtlas: THREE.Texture;

  // Structured 4096x2048 32-Cell Opinionated Division Livery, Facility & Creature PBR Texture Atlas
  facilityAtlasAlbedo: THREE.Texture;
  facilityAtlasBump: THREE.Texture;
  facilityAtlasRoughness: THREE.Texture;
  facilityAtlasEmissive: THREE.Texture;

  // Dedicated 2048x2048 16-Cell Character, Visor, Cloth, Companion & Xenomorph PBR Texture Atlas
  characterAtlasAlbedo: THREE.Texture;
  characterAtlasBump: THREE.Texture;
  characterAtlasRoughness: THREE.Texture;
  characterAtlasEmissive: THREE.Texture;

  // Structured 2048x2048 2x2 Toroidal-Padded Active Geological Feature Biome Atlas
  biomeAtlasAlbedo: THREE.Texture;
  biomeAtlasBump: THREE.Texture;

  // Structured 2048x2048 2x2 Toroidal-Padded Calm Negative-Space Macro-Biome Atlas
  calmBiomeAtlasAlbedo: THREE.Texture;
  calmBiomeAtlasBump: THREE.Texture;

  // Structured 1024x1024 2x2 Toroidal-Padded Overlay Biome Atlas
  overlayAtlasAlbedo: THREE.Texture;
  overlayAtlasBump: THREE.Texture;

  // Dedicated scrolling conveyor belt strip + backward-compatible tile handles
  beltTread: THREE.Texture;
  beltTreadBump: THREE.Texture;
  terrainBasin: THREE.Texture;
  terrainBasinBump: THREE.Texture;
  terrainCanyon: THREE.Texture;
  terrainCanyonBump: THREE.Texture;
  terrainRidge: THREE.Texture;
  terrainRidgeBump: THREE.Texture;
  cliffStrata: THREE.Texture;
  cliffStrataBump: THREE.Texture;
  hullSlate: THREE.Texture;
  hullSlateBump: THREE.Texture;
  hullAmber: THREE.Texture;
  hullAmberBump: THREE.Texture;
  foundationPad: THREE.Texture;
  foundationPadBump: THREE.Texture;
  bioMoss: THREE.Texture;
  bioMossBump: THREE.Texture;
  corruptionCrust: THREE.Texture;
  corruptionCrustBump: THREE.Texture;
  ferriumBed: THREE.Texture;
  ferriumBedBump: THREE.Texture;
}

export interface TextureLoadState {
  loaded: number;
  total: number;
  done: boolean;
  lastUrl: string;
}

let cachedTextures: WorldTextureSet | null = null;

const loadState: TextureLoadState = {
  loaded: 0,
  total: 0,
  done: false,
  lastUrl: '',
};

type ProgressListener = (state: TextureLoadState) => void;
const progressListeners = new Set<ProgressListener>();

function notifyLoadListeners(): void {
  const snapshot: TextureLoadState = { ...loadState };
  for (const fn of progressListeners) {
    fn(snapshot);
  }
}

export function subscribeTextureLoadProgress(fn: ProgressListener): () => void {
  progressListeners.add(fn);
  fn({ ...loadState });
  return () => {
    progressListeners.delete(fn);
  };
}

export function getTextureLoadState(): TextureLoadState {
  return { ...loadState };
}

function createFallbackDataTexture(r: number, g: number, b: number, srgb: boolean): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPlaceholderCanvas(
  relPath: string,
  isSrgb: boolean,
  isTransparentAtlas: boolean,
  isEmissive: boolean
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');

  // Synthesize fast 128x128 2x2-quadrant Factorio soil/gravel/ferrium/moss grain for terrain atlases
  // so mid-load vistas (0%–99%) display tactile earthy gravel & rusty mineral beds instead of flat plastic!
  const isBiomeAtlas =
    relPath.includes('calm_biome_atlas') ||
    relPath.includes('overlay_biome_atlas') ||
    relPath.includes('/biome_atlas_');
  if (isBiomeAtlas && !isEmissive) {
    const size = 128;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const imgData = ctx.createImageData(size, size);
      const data = imgData.data;
      const isOverlay = relPath.includes('overlay_biome_atlas');
      // 2x2 quadrant base RGBs: [TL (0,0), TR (1,0), BL (0,1), BR (1,1)]
      const quads: readonly [number, number, number][] = !isSrgb
        ? [
            [128, 128, 128],
            [128, 128, 128],
            [128, 128, 128],
            [128, 128, 128],
          ]
        : isOverlay
          ? [
              [82, 78, 74],   // [0,0] basalt pad
              [42, 92, 66],   // [1,0] vita moss
              [118, 56, 26],  // [0,1] rusty ferrium mineral bed!
              [54, 34, 38],   // [1,1] corruption crust
            ]
          : [
              [92, 75, 56],   // [0,0] warm Factorio industrial earth/gravel
              [142, 92, 54],  // [1,0] canyon ochre sandstone
              [58, 64, 72],   // [0,1] dark alpine slate
              [78, 66, 54],   // [1,1] basalt cliff strata
            ];

      for (let y = 0; y < size; y++) {
        const qy = y >= 64 ? 1 : 0;
        for (let x = 0; x < size; x++) {
          const qx = x >= 64 ? 1 : 0;
          const [br, bg, bb] = quads[qy * 2 + qx];
          const h1 = ((x * 374761393 + y * 668265263) ^ (x * y * 1274126177)) >>> 0;
          const h2 = (((x >> 1) * 2246822519 + (y >> 1) * 3266489917) >>> 0);
          const fine = ((h1 >>> 24) & 31) - 15;
          const coarse = ((h2 >>> 24) & 31) - 15;
          const pebble = ((h1 >>> 16) & 63) === 0 ? 22 : ((h1 >>> 16) & 63) === 1 ? -18 : 0;
          const delta = isSrgb
            ? Math.round(fine * 0.65 + coarse * 0.85 + pebble * 0.75)
            : Math.round(fine * 1.35 + coarse * 1.15 + pebble * 1.1);
          const idx = (y * size + x) * 4;
          data[idx] = Math.max(0, Math.min(255, br + delta));
          data[idx + 1] = Math.max(0, Math.min(255, bg + Math.round(delta * 0.9)));
          data[idx + 2] = Math.max(0, Math.min(255, bb + Math.round(delta * 0.78)));
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas;
    }
  }

  canvas.width = 2;
  canvas.height = 2;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    if (isTransparentAtlas) {
      ctx.clearRect(0, 0, 2, 2);
    } else {
      ctx.fillStyle = isEmissive ? '#000000' : isSrgb ? '#5b4b3a' : '#808080';
      ctx.fillRect(0, 0, 2, 2);
    }
  }
  return canvas;
}

function loadTextureAsset(
  loader: THREE.ImageLoader | null,
  relPath: string,
  isSrgb: boolean,
  wrap: THREE.Wrapping,
  repeatX = 1,
  repeatY = 1
): THREE.Texture {
  if (!loader) {
    return createFallbackDataTexture(180, 180, 180, isSrgb);
  }
  loadState.total++;

  const isTransparentAtlas = relPath.endsWith('.png');
  const isEmissive = relPath.includes('emissive');
  const placeholderCanvas = createPlaceholderCanvas(
    relPath,
    isSrgb,
    isTransparentAtlas,
    isEmissive
  );
  const tex = new THREE.Texture<HTMLCanvasElement | HTMLImageElement>(placeholderCanvas);
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;

  loader.load(
    `./textures/${relPath}`,
    (img) => {
      tex.dispose();
      tex.image = img;
      tex.needsUpdate = true;
      loadState.loaded++;
      loadState.lastUrl = relPath;
      if (loadState.loaded >= loadState.total) {
        loadState.done = true;
      }
      notifyLoadListeners();
    },
    undefined,
    () => {
      loadState.loaded++;
      loadState.lastUrl = relPath;
      if (loadState.loaded >= loadState.total) {
        loadState.done = true;
      }
      notifyLoadListeners();
    }
  );
  return tex;
}

export function getWorldTextures(): WorldTextureSet {
  if (cachedTextures) return cachedTextures;

  const canLoadDom = typeof window !== 'undefined' && typeof document !== 'undefined';
  const loader = canLoadDom ? new THREE.ImageLoader() : null;
  if (!loader) {
    loadState.done = true;
  }

  // Load active compiled atlases & belt treads (zero wasted legacy single-tile HTTP downloads!)
  const factorioSpritesAtlas = loadTextureAsset(loader, 'atlases/factorio_sprites_atlas.png', true, THREE.ClampToEdgeWrapping);
  const factorioSpritesEmissive = loadTextureAsset(loader, 'atlases/factorio_sprites_emissive.jpg', true, THREE.ClampToEdgeWrapping);
  const factorioSpritesDepth = loadTextureAsset(loader, 'atlases/factorio_sprites_depth.jpg', false, THREE.ClampToEdgeWrapping);
  const factorioSpritesBump = loadTextureAsset(loader, 'atlases/factorio_sprites_bump.jpg', false, THREE.ClampToEdgeWrapping);
  const factorioUpperLayersAtlas = loadTextureAsset(loader, 'atlases/factorio_upper_layers_atlas.png', true, THREE.ClampToEdgeWrapping);

  const factorioAnimAtlas = loadTextureAsset(loader, 'atlases/factorio_anim_atlas.png', true, THREE.ClampToEdgeWrapping);
  const factorioAnimEmissive = loadTextureAsset(loader, 'atlases/factorio_anim_emissive.jpg', true, THREE.ClampToEdgeWrapping);

  const factorioEngineerSheet = loadTextureAsset(loader, 'atlases/factorio_engineer_sheet.png', true, THREE.ClampToEdgeWrapping);
  const factorioEngineerEmissive = loadTextureAsset(loader, 'atlases/factorio_engineer_emissive.jpg', true, THREE.ClampToEdgeWrapping);
  const factorioEngineerDepth = loadTextureAsset(loader, 'atlases/factorio_engineer_depth.jpg', false, THREE.ClampToEdgeWrapping);

  const factorioWorldGoodsAtlas = loadTextureAsset(loader, 'atlases/factorio_world_goods_atlas.png', true, THREE.ClampToEdgeWrapping);
  const factorioWorldGoodsBump = loadTextureAsset(loader, 'atlases/factorio_world_goods_bump.jpg', false, THREE.ClampToEdgeWrapping);

  const factorioIconsAtlas = loadTextureAsset(loader, 'atlases/factorio_icons_atlas.png', true, THREE.ClampToEdgeWrapping);

  const facilityAtlasAlbedo = loadTextureAsset(loader, 'atlases/facility_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping);
  const facilityAtlasBump = loadTextureAsset(loader, 'atlases/facility_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping);
  const facilityAtlasRoughness = loadTextureAsset(loader, 'atlases/facility_atlas_roughness.jpg', false, THREE.ClampToEdgeWrapping);
  const facilityAtlasEmissive = loadTextureAsset(loader, 'atlases/facility_atlas_emissive.jpg', true, THREE.ClampToEdgeWrapping);

  const characterAtlasAlbedo = loadTextureAsset(loader, 'atlases/character_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping);
  const characterAtlasBump = loadTextureAsset(loader, 'atlases/character_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping);
  const characterAtlasRoughness = loadTextureAsset(loader, 'atlases/character_atlas_roughness.jpg', false, THREE.ClampToEdgeWrapping);
  const characterAtlasEmissive = loadTextureAsset(loader, 'atlases/character_atlas_emissive.jpg', true, THREE.ClampToEdgeWrapping);

  const biomeAtlasAlbedo = loadTextureAsset(loader, 'atlases/biome_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping);
  const biomeAtlasBump = loadTextureAsset(loader, 'atlases/biome_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping);

  const calmBiomeAtlasAlbedo = loadTextureAsset(loader, 'atlases/calm_biome_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping);
  const calmBiomeAtlasBump = loadTextureAsset(loader, 'atlases/calm_biome_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping);

  const overlayAtlasAlbedo = loadTextureAsset(loader, 'atlases/overlay_biome_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping);
  const overlayAtlasBump = loadTextureAsset(loader, 'atlases/overlay_biome_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping);

  const beltTread = loadTextureAsset(loader, 'belt_tread.jpg', true, THREE.RepeatWrapping, 1, 1);
  const beltTreadBump = loadTextureAsset(loader, 'belt_tread_bump.jpg', false, THREE.RepeatWrapping, 1, 1);

  cachedTextures = {
    factorioSpritesAtlas,
    factorioSpritesEmissive,
    factorioSpritesDepth,
    factorioSpritesBump,
    factorioUpperLayersAtlas,
    factorioAnimAtlas,
    factorioAnimEmissive,
    factorioEngineerSheet,
    factorioEngineerEmissive,
    factorioEngineerDepth,
    factorioWorldGoodsAtlas,
    factorioWorldGoodsBump,
    factorioIconsAtlas,
    facilityAtlasAlbedo,
    facilityAtlasBump,
    facilityAtlasRoughness,
    facilityAtlasEmissive,
    characterAtlasAlbedo,
    characterAtlasBump,
    characterAtlasRoughness,
    characterAtlasEmissive,
    biomeAtlasAlbedo,
    biomeAtlasBump,
    calmBiomeAtlasAlbedo,
    calmBiomeAtlasBump,
    overlayAtlasAlbedo,
    overlayAtlasBump,
    beltTread,
    beltTreadBump,
    // Legacy compatibility aliases mapped to active atlases (0 extra network requests)
    terrainBasin: calmBiomeAtlasAlbedo,
    terrainBasinBump: calmBiomeAtlasBump,
    terrainCanyon: calmBiomeAtlasAlbedo,
    terrainCanyonBump: calmBiomeAtlasBump,
    terrainRidge: calmBiomeAtlasAlbedo,
    terrainRidgeBump: calmBiomeAtlasBump,
    cliffStrata: biomeAtlasAlbedo,
    cliffStrataBump: biomeAtlasBump,
    hullSlate: facilityAtlasAlbedo,
    hullSlateBump: facilityAtlasBump,
    hullAmber: facilityAtlasAlbedo,
    hullAmberBump: facilityAtlasBump,
    foundationPad: overlayAtlasAlbedo,
    foundationPadBump: overlayAtlasBump,
    bioMoss: overlayAtlasAlbedo,
    bioMossBump: overlayAtlasBump,
    corruptionCrust: overlayAtlasAlbedo,
    corruptionCrustBump: overlayAtlasBump,
    ferriumBed: overlayAtlasAlbedo,
    ferriumBedBump: overlayAtlasBump,
  };

  notifyLoadListeners();
  return cachedTextures;
}
