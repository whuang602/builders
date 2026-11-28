import * as THREE from 'three';

export interface WorldTextureSet {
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

function loadTextureAsset(
  loader: THREE.TextureLoader | null,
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
  const tex = loader.load(
    `./textures/${relPath}`,
    () => {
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
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

export function getWorldTextures(): WorldTextureSet {
  if (cachedTextures) return cachedTextures;

  const canLoadDom = typeof window !== 'undefined' && typeof document !== 'undefined';
  const loader = canLoadDom ? new THREE.TextureLoader() : null;
  if (!loader) {
    loadState.done = true;
  }

  cachedTextures = {
    facilityAtlasAlbedo: loadTextureAsset(loader, 'atlases/facility_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping),
    facilityAtlasBump: loadTextureAsset(loader, 'atlases/facility_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping),
    facilityAtlasRoughness: loadTextureAsset(loader, 'atlases/facility_atlas_roughness.jpg', false, THREE.ClampToEdgeWrapping),
    facilityAtlasEmissive: loadTextureAsset(loader, 'atlases/facility_atlas_emissive.jpg', true, THREE.ClampToEdgeWrapping),

    characterAtlasAlbedo: loadTextureAsset(loader, 'atlases/character_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping),
    characterAtlasBump: loadTextureAsset(loader, 'atlases/character_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping),
    characterAtlasRoughness: loadTextureAsset(loader, 'atlases/character_atlas_roughness.jpg', false, THREE.ClampToEdgeWrapping),
    characterAtlasEmissive: loadTextureAsset(loader, 'atlases/character_atlas_emissive.jpg', true, THREE.ClampToEdgeWrapping),

    biomeAtlasAlbedo: loadTextureAsset(loader, 'atlases/biome_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping),
    biomeAtlasBump: loadTextureAsset(loader, 'atlases/biome_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping),

    calmBiomeAtlasAlbedo: loadTextureAsset(loader, 'atlases/calm_biome_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping),
    calmBiomeAtlasBump: loadTextureAsset(loader, 'atlases/calm_biome_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping),

    overlayAtlasAlbedo: loadTextureAsset(loader, 'atlases/overlay_biome_atlas_albedo.jpg', true, THREE.ClampToEdgeWrapping),
    overlayAtlasBump: loadTextureAsset(loader, 'atlases/overlay_biome_atlas_bump.jpg', false, THREE.ClampToEdgeWrapping),

    beltTread: loadTextureAsset(loader, 'belt_tread.jpg', true, THREE.RepeatWrapping, 1, 1),
    beltTreadBump: loadTextureAsset(loader, 'belt_tread_bump.jpg', false, THREE.RepeatWrapping, 1, 1),
    terrainBasin: loadTextureAsset(loader, 'terrain_basin.jpg', true, THREE.RepeatWrapping),
    terrainBasinBump: loadTextureAsset(loader, 'terrain_basin_bump.jpg', false, THREE.RepeatWrapping),
    terrainCanyon: loadTextureAsset(loader, 'terrain_canyon.jpg', true, THREE.RepeatWrapping),
    terrainCanyonBump: loadTextureAsset(loader, 'terrain_canyon_bump.jpg', false, THREE.RepeatWrapping),
    terrainRidge: loadTextureAsset(loader, 'terrain_ridge.jpg', true, THREE.RepeatWrapping),
    terrainRidgeBump: loadTextureAsset(loader, 'terrain_ridge_bump.jpg', false, THREE.RepeatWrapping),
    cliffStrata: loadTextureAsset(loader, 'cliff_strata.jpg', true, THREE.RepeatWrapping),
    cliffStrataBump: loadTextureAsset(loader, 'cliff_strata_bump.jpg', false, THREE.RepeatWrapping),
    hullSlate: loadTextureAsset(loader, 'hull_slate.jpg', true, THREE.RepeatWrapping, 1.5, 1.5),
    hullSlateBump: loadTextureAsset(loader, 'hull_slate_bump.jpg', false, THREE.RepeatWrapping, 1.5, 1.5),
    hullAmber: loadTextureAsset(loader, 'hull_amber.jpg', true, THREE.RepeatWrapping, 1.5, 1.5),
    hullAmberBump: loadTextureAsset(loader, 'hull_amber_bump.jpg', false, THREE.RepeatWrapping, 1.5, 1.5),
    foundationPad: loadTextureAsset(loader, 'foundation_pad.jpg', true, THREE.RepeatWrapping),
    foundationPadBump: loadTextureAsset(loader, 'foundation_pad_bump.jpg', false, THREE.RepeatWrapping),
    bioMoss: loadTextureAsset(loader, 'bio_moss.jpg', true, THREE.RepeatWrapping),
    bioMossBump: loadTextureAsset(loader, 'bio_moss_bump.jpg', false, THREE.RepeatWrapping),
    corruptionCrust: loadTextureAsset(loader, 'corruption_crust.jpg', true, THREE.RepeatWrapping, 1.5, 1.5),
    corruptionCrustBump: loadTextureAsset(loader, 'corruption_crust_bump.jpg', false, THREE.RepeatWrapping, 1.5, 1.5),
    ferriumBed: loadTextureAsset(loader, 'ferrium_bed.jpg', true, THREE.RepeatWrapping),
    ferriumBedBump: loadTextureAsset(loader, 'ferrium_bed_bump.jpg', false, THREE.RepeatWrapping),
  };

  notifyLoadListeners();
  return cachedTextures;
}
