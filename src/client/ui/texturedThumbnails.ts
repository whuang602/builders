import * as THREE from 'three';
import type { BuildingType, GearId, ItemId } from '../../shared/types.ts';
import { ALL_ITEM_IDS, ARMORY_GEAR, BUILDINGS } from '../../shared/registry.ts';
import {
  FACTORIO_ICON_CELLS,
  getTextureLoadState,
  getWorldTextures,
  subscribeTextureLoadProgress,
} from '../textureLibrary.ts';
import {
  createUvBoxGeometry,
  createUvCylinderGeometry,
  remapGeometryToAtlasCell,
  type BoxFaceCells,
  type FacilityAtlasCellId,
} from '../uvAtlas.ts';
import {
  createCharUvBox,
  createCurvedVisorGeometry,
  createSculptedLoftGeometry,
  remapGeometryToCharCell,
  type CharBoxFaceCells,
  type CharacterAtlasCellId,
  type LoftRingSpec,
} from '../characterAtlas.ts';
import { createBespokeItemAssets, type BespokeItemAsset } from '../itemGeometries.ts';

export type ThumbnailId =
  | `building:${BuildingType}`
  | `item:${ItemId}`
  | `gear:${GearId}`
  | 'tool:inspect'
  | 'tool:demolish'
  | 'tool:copy_bp'
  | 'tool:inventory';

type ToolThumbnailId = 'tool:inspect' | 'tool:demolish' | 'tool:copy_bp' | 'tool:inventory';

const ICON_SIZE = 128;
const FACTORIO_ICON_FILL_RATIO = 0.92;
const SLOT_FILL_RATIO = 0.78;
const STUDIO_FOV_DEG = 28;

const TOOL_THUMBNAIL_IDS: readonly ToolThumbnailId[] = [
  'tool:inspect',
  'tool:demolish',
  'tool:copy_bp',
  'tool:inventory',
];

const DARK_ICON_LIFT_IDS: ReadonlySet<ThumbnailId> = new Set<ThumbnailId>([
  'tool:inspect',
  'building:belt_bridge',
  'building:merger',
  'building:refiner',
  'building:assembler',
  'building:anchor_core',
  'building:thermal_bank',
  'building:pulse_turret',
]);

const thumbnailCache = new Map<ThumbnailId, string>();
let thumbnailsBaked = false;
let bakedWithFactorioAtlas = false;
let bakedWithWebGL = false;
let bakedWithLoadedAtlases = false;
let bakeRevision = 0;
let pendingTextureUnsubscribe: (() => void) | null = null;

interface ThumbnailVisualTheme {
  accentHex: string;
  secondaryHex: string;
  silhouetteKind: 'obelisk' | 'machine' | 'logistics' | 'dome' | 'turret' | 'crystal' | 'ingot' | 'tool' | 'gear';
}

function getAllThumbnailIds(): ThumbnailId[] {
  const ids: ThumbnailId[] = [];
  for (const bType of Object.keys(BUILDINGS) as BuildingType[]) {
    ids.push(`building:${bType}`);
  }
  for (const itemId of ALL_ITEM_IDS) {
    ids.push(`item:${itemId}`);
  }
  for (const gearId of Object.keys(ARMORY_GEAR) as GearId[]) {
    ids.push(`gear:${gearId}`);
  }
  for (const toolId of TOOL_THUMBNAIL_IDS) {
    ids.push(toolId);
  }
  return ids;
}

function getThumbnailTheme(id: ThumbnailId): ThumbnailVisualTheme {
  if (id.startsWith('item:')) {
    const itemId = id.slice(5) as ItemId;
    switch (itemId) {
      case 'ferrium_ore':
        return { accentHex: '#e07c24', secondaryHex: '#7c2d12', silhouetteKind: 'crystal' };
      case 'ferrium_plate':
      case 'mech_frame':
      case 'stabilizer_core':
      case 'pulse_cartridge':
        return { accentHex: '#eab308', secondaryHex: '#78350f', silhouetteKind: 'ingot' };
      case 'aether_quartz':
      case 'quartz_powder':
        return { accentHex: '#94a3b8', secondaryHex: '#334155', silhouetteKind: 'crystal' };
      case 'power_cell':
        return { accentHex: '#f59e0b', secondaryHex: '#78350f', silhouetteKind: 'crystal' };
      case 'vita_pod':
      case 'vita_seed':
      case 'bio_fiber':
        return { accentHex: '#34d399', secondaryHex: '#065f46', silhouetteKind: 'ingot' };
    }
  }

  if (id.startsWith('building:')) {
    const bType = id.slice(9) as BuildingType;
    switch (bType) {
      case 'anchor_core':
      case 'outpost_alpha':
      case 'mining_rig':
      case 'refiner':
      case 'assembler':
      case 'thermal_bank':
        return { accentHex: '#f59e0b', secondaryHex: '#92400e', silhouetteKind: 'machine' };
      case 'orbital_spire':
      case 'belt':
      case 'splitter':
      case 'merger':
      case 'belt_bridge':
      case 'stash_port':
      case 'pulse_turret':
        return { accentHex: '#eab308', secondaryHex: '#713f12', silhouetteKind: 'logistics' };
      case 'relay_pylon':
        return { accentHex: '#d97706', secondaryHex: '#78350f', silhouetteKind: 'obelisk' };
      case 'planter':
        return { accentHex: '#34d399', secondaryHex: '#065f46', silhouetteKind: 'dome' };
    }
  }

  switch (id) {
    case 'tool:inspect':
    case 'tool:copy_bp':
    case 'gear:arc_carbine':
      return { accentHex: '#d97706', secondaryHex: '#78350f', silhouetteKind: 'tool' };
    case 'tool:demolish':
      return { accentHex: '#f97316', secondaryHex: '#dc2626', silhouetteKind: 'tool' };
    case 'tool:inventory':
    case 'gear:zipline_harness':
    case 'gear:build_drone_mk2':
      return { accentHex: '#eab308', secondaryHex: '#78350f', silhouetteKind: 'gear' };
    case 'gear:exo_boots':
      return { accentHex: '#f59e0b', secondaryHex: '#c2410c', silhouetteKind: 'gear' };
    default:
      return { accentHex: '#f59e0b', secondaryHex: '#272a30', silhouetteKind: 'machine' };
  }
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean.padEnd(6, '0');
  const num = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [56, 189, 248];
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

function isTextureReady(tex: THREE.Texture | null | undefined): boolean {
  if (!tex || !tex.image) return false;
  const img = tex.image as { width?: number; naturalWidth?: number; complete?: boolean };
  if (img.complete === false) return false;
  const w = img.naturalWidth ?? img.width ?? 0;
  return w > 4;
}

/**
 * Synthesizes crisp procedural PBR atlas textures matching the exact 8x4 `facility_atlas`,
 * 4x4 `character_atlas`, and `belt_tread` UV layouts if `bakeInventoryThumbnails(renderer)`
 * executes before async `.jpg` network loads complete, ensuring zero white untextured meshes.
 */
function createProceduralFallbackAtlases(): {
  facilityAlbedo: THREE.Texture;
  facilityBump: THREE.Texture;
  characterAlbedo: THREE.Texture;
  characterBump: THREE.Texture;
  beltAlbedo: THREE.Texture;
  beltBump: THREE.Texture;
  dispose: () => void;
} {
  const owned: THREE.Texture[] = [];

  const makeDataTex = (
    w: number,
    h: number,
    srgb: boolean,
    wrap: THREE.Wrapping,
    painter: (data: Uint8Array, w: number, h: number) => void
  ): THREE.DataTexture => {
    const data = new Uint8Array(w * h * 4);
    painter(data, w, h);
    const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    tex.flipY = true;
    tex.wrapS = wrap;
    tex.wrapT = wrap;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    owned.push(tex);
    return tex;
  };

  // 8x4 Facility Atlas (512x256 = 64x64 per cell)
  const facCellPalette: readonly [number, number, number, number][] = [
    // Row 0 (top in image space -> row 0 in uvAtlas)
    [0x28, 0x35, 0x46, 1], // slate_armor
    [0x1e, 0x29, 0x3b, 2], // louver_vent
    [0xd9, 0x77, 0x06, 1], // amber_casing
    [0xf5, 0x9e, 0x0b, 3], // hazard_bumper
    [0xe6, 0xe0, 0xd4, 1], // endfield_ivory
    [0xdc, 0xd4, 0xc4, 4], // endfield_ivory_roof
    [0x9c, 0x4a, 0x2d, 1], // foundry_corten
    [0x47, 0x55, 0x69, 4], // industrial_turbine_roof
    // Row 1
    [0x33, 0x41, 0x55, 4], // roof_hatch
    [0x0c, 0x4a, 0x6e, 2], // telemetry_screen
    [0xb4, 0x53, 0x09, 2], // furnace_refractory
    [0x1e, 0x26, 0x33, 4], // plinth_pad
    [0x1e, 0x3a, 0x5f, 1], // cobalt_robotics
    [0x2a, 0x6f, 0x68, 1], // botanical_teal
    [0x17, 0x1b, 0x22, 1], // highvolt_carbon
    [0xcf, 0xc8, 0xba, 4], // endfield_apron
    // Row 2
    [0x15, 0x80, 0x3d, 5], // bio_moss
    [0x64, 0x74, 0x8b, 2], // steel_ribbing
    [0xb8, 0x5d, 0x28, 2], // copper_coils
    [0x02, 0x84, 0xc7, 2], // aether_conduit
    [0xf0, 0xeb, 0xe1, 1], // ivory_clean_trim
    [0xb3, 0x59, 0x38, 1], // corten_warm_plate
    [0x2b, 0x4f, 0x7e, 1], // cobalt_clean_plate
    [0x36, 0x89, 0x80, 1], // teal_enamel_plate
    // Row 3
    [0xd4, 0xaf, 0x37, 4], // gold_quantum
    [0x27, 0x1a, 0x24, 5], // corruption_chitin
    [0xdc, 0x26, 0x26, 5], // corruption_magma
    [0x78, 0x35, 0x0f, 5], // ferrium_bed
    [0x22, 0x28, 0x34, 1], // carbon_stealth_plate
    [0xe1, 0x1d, 0x48, 3], // vermilion_hazard_trim
    [0x4b, 0x55, 0x63, 5], // pioneer_expedition_weave
    [0xc5, 0x9b, 0x38, 1], // brass_instrument_trim
  ];

  const facilityBump = makeDataTex(512, 256, false, THREE.ClampToEdgeWrapping, (data, w, h) => {
    for (let y = 0; y < h; y++) {
      // DataTexture with flipY=true: row 0 in uvAtlas is at top of image -> y near h-1
      const imgRow = Math.min(3, Math.floor(((h - 1 - y) / h) * 4));
      const ly = (h - 1 - y) & 63;
      for (let x = 0; x < w; x++) {
        const col = Math.min(7, Math.floor((x / w) * 8));
        const lx = x & 63;
        const pat = facCellPalette[imgRow * 8 + col][3];
        const hash = ((x * 73856093) ^ (y * 19349663)) & 31;
        let hVal = 128 + (hash - 16);
        if (lx === 6 || lx === 57 || ly === 6 || ly === 57) {
          hVal -= 42; // crisp panel seam groove
        } else if (pat === 2) {
          hVal += (ly % 6 < 3 ? 34 : -28); // louver / coil ribs
        } else if (pat === 3) {
          hVal += ((lx + ly) % 12 < 6 ? 32 : -24); // diagonal hazard chevrons
        } else if (pat === 4) {
          if ((lx % 16 === 0 || ly % 16 === 0) && lx > 6 && ly > 6) hVal -= 30;
        } else if (pat === 5) {
          hVal += (((lx * 13 + ly * 29) & 31) - 16) * 2;
        }
        const cl = Math.max(0, Math.min(255, hVal));
        const idx = (y * w + x) * 4;
        data[idx] = cl;
        data[idx + 1] = cl;
        data[idx + 2] = cl;
        data[idx + 3] = 255;
      }
    }
  });

  const facilityAlbedo = makeDataTex(512, 256, true, THREE.ClampToEdgeWrapping, (data, w, h) => {
    for (let y = 0; y < h; y++) {
      const imgRow = Math.min(3, Math.floor(((h - 1 - y) / h) * 4));
      const ly = (h - 1 - y) & 63;
      for (let x = 0; x < w; x++) {
        const col = Math.min(7, Math.floor((x / w) * 8));
        const lx = x & 63;
        const [br, bg, bb, pat] = facCellPalette[imgRow * 8 + col];
        const grain = (((x * 374761393 + y * 668265263) >>> 24) & 15) - 7;
        let r = br + grain;
        let g = bg + grain;
        let b = bb + grain;

        if (lx === 6 || lx === 57 || ly === 6 || ly === 57) {
          r = Math.round(r * 0.68);
          g = Math.round(g * 0.68);
          b = Math.round(b * 0.68);
        } else if (pat === 2 && ly % 6 < 2) {
          r = Math.min(255, r + 26);
          g = Math.min(255, g + 26);
          b = Math.min(255, b + 26);
        } else if (pat === 3 && (lx + ly) % 14 < 6) {
          r = 30;
          g = 35;
          b = 44;
        } else if ((lx === 10 || lx === 53) && (ly === 10 || ly === 53)) {
          // Corner rivets
          r = Math.min(255, r + 35);
          g = Math.min(255, g + 35);
          b = Math.min(255, b + 35);
        }

        const idx = (y * w + x) * 4;
        data[idx] = Math.max(0, Math.min(255, r));
        data[idx + 1] = Math.max(0, Math.min(255, g));
        data[idx + 2] = Math.max(0, Math.min(255, b));
        data[idx + 3] = 255;
      }
    }
  });

  // 4x4 Character Atlas (256x256 = 64x64 per cell)
  const charCellPalette: readonly [number, number, number][] = [
    // Row 0
    [0xea, 0xe4, 0xd7], // pioneer_coat_ivory
    [0x33, 0x41, 0x55], // pioneer_undersuit_weave
    [0x1e, 0x3a, 0x5f], // pioneer_chest_rig
    [0x0e, 0xa5, 0xe9], // pioneer_visor_hud
    // Row 1
    [0x7c, 0x43, 0x22], // pioneer_leather_gear
    [0x2c, 0x38, 0x4a], // pioneer_boot_greave
    [0xd8, 0xd0, 0xc1], // pioneer_hood_cowl
    [0x28, 0x34, 0x45], // carbine_weapon_housing
    // Row 2
    [0xee, 0xec, 0xe6], // ada_ceramic_shell
    [0x0c, 0x4a, 0x6e], // ada_oled_face
    [0x1c, 0x24, 0x30], // drone_aero_carbon
    [0x02, 0x84, 0xc7], // squad_cloth_banner
    // Row 3
    [0x1e, 0x16, 0x24], // xeno_obsidian_carapace
    [0xe1, 0x1d, 0x48], // xeno_molten_thorax
    [0xd6, 0xc7, 0xa9], // xeno_bone_horn
    [0xf4, 0x3f, 0x5e], // xeno_compound_eyes
  ];

  const characterBump = makeDataTex(256, 256, false, THREE.ClampToEdgeWrapping, (data, w, h) => {
    for (let y = 0; y < h; y++) {
      const ly = (h - 1 - y) & 63;
      for (let x = 0; x < w; x++) {
        const lx = x & 63;
        const weave = ((lx + ly) & 3) === 0 ? 18 : -10;
        const seam = lx === 7 || lx === 56 || ly === 7 || ly === 56 ? -36 : 0;
        const cl = Math.max(0, Math.min(255, 128 + weave + seam));
        const idx = (y * w + x) * 4;
        data[idx] = cl;
        data[idx + 1] = cl;
        data[idx + 2] = cl;
        data[idx + 3] = 255;
      }
    }
  });

  const characterAlbedo = makeDataTex(256, 256, true, THREE.ClampToEdgeWrapping, (data, w, h) => {
    for (let y = 0; y < h; y++) {
      const imgRow = Math.min(3, Math.floor(((h - 1 - y) / h) * 4));
      const ly = (h - 1 - y) & 63;
      for (let x = 0; x < w; x++) {
        const col = Math.min(3, Math.floor((x / w) * 4));
        const lx = x & 63;
        const [br, bg, bb] = charCellPalette[imgRow * 4 + col];
        const twill = ((lx * 3 + ly * 5) & 7) - 3;
        let r = br + twill * 2;
        let g = bg + twill * 2;
        let b = bb + twill * 2;
        if (lx === 8 || lx === 55 || ly === 8 || ly === 55) {
          r = Math.min(255, Math.round(r * 0.78 + 38));
          g = Math.min(255, Math.round(g * 0.78 + 30));
          b = Math.min(255, Math.round(b * 0.78 + 14));
        }
        const idx = (y * w + x) * 4;
        data[idx] = Math.max(0, Math.min(255, r));
        data[idx + 1] = Math.max(0, Math.min(255, g));
        data[idx + 2] = Math.max(0, Math.min(255, b));
        data[idx + 3] = 255;
      }
    }
  });

  // Conveyor Belt Chevron Tread (64x64)
  const beltBump = makeDataTex(64, 64, false, THREE.RepeatWrapping, (data, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = Math.abs(x - 32);
        const chev = (y + dx) % 16 < 5 ? 185 : 92;
        const idx = (y * w + x) * 4;
        data[idx] = chev;
        data[idx + 1] = chev;
        data[idx + 2] = chev;
        data[idx + 3] = 255;
      }
    }
  });

  const beltAlbedo = makeDataTex(64, 64, true, THREE.RepeatWrapping, (data, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = Math.abs(x - 32);
        const isChev = (y + dx) % 16 < 4 && x > 6 && x < 58;
        const isEdge = x <= 4 || x >= 59;
        const r = isEdge ? 56 : isChev ? 56 : 24;
        const g = isEdge ? 75 : isChev ? 189 : 33;
        const b = isEdge ? 98 : isChev ? 248 : 46;
        const idx = (y * w + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
  });

  return {
    facilityAlbedo,
    facilityBump,
    characterAlbedo,
    characterBump,
    beltAlbedo,
    beltBump,
    dispose: () => {
      for (const t of owned) t.dispose();
    },
  };
}

interface BakeryMaterials {
  facilityMat: THREE.MeshStandardMaterial;
  facilityBumpTex: THREE.Texture;
  charSuitMat: THREE.MeshStandardMaterial;
  charVisorMat: THREE.MeshStandardMaterial;
  charDoubleMat: THREE.MeshStandardMaterial;
  beltTreadMat: THREE.MeshStandardMaterial;
  cyanGlowMat: THREE.MeshStandardMaterial;
  amberGlowMat: THREE.MeshStandardMaterial;
  emeraldGlowMat: THREE.MeshStandardMaterial;
  coralGlowMat: THREE.MeshStandardMaterial;
  goldAccentMat: THREE.MeshStandardMaterial;
  domeGlassMat: THREE.MeshStandardMaterial;
  holoWireMat: THREE.LineBasicMaterial;
  usedRealAtlases: boolean;
  dispose: () => void;
}

function createBakeryMaterials(): BakeryMaterials {
  const worldTex = getWorldTextures();
  const facReady = isTextureReady(worldTex.facilityAtlasAlbedo) && isTextureReady(worldTex.facilityAtlasBump);
  const charReady = isTextureReady(worldTex.characterAtlasAlbedo) && isTextureReady(worldTex.characterAtlasBump);
  const beltReady = isTextureReady(worldTex.beltTread) && isTextureReady(worldTex.beltTreadBump);

  const fallback = !facReady || !charReady || !beltReady ? createProceduralFallbackAtlases() : null;

  const facAlbedo = facReady ? worldTex.facilityAtlasAlbedo : fallback!.facilityAlbedo;
  const facBump = facReady ? worldTex.facilityAtlasBump : fallback!.facilityBump;
  const facRough =
    facReady && isTextureReady(worldTex.facilityAtlasRoughness)
      ? worldTex.facilityAtlasRoughness
      : undefined;
  const facEmissive =
    facReady && isTextureReady(worldTex.facilityAtlasEmissive)
      ? worldTex.facilityAtlasEmissive
      : undefined;

  const charAlbedo = charReady ? worldTex.characterAtlasAlbedo : fallback!.characterAlbedo;
  const charBump = charReady ? worldTex.characterAtlasBump : fallback!.characterBump;
  const charRough =
    charReady && isTextureReady(worldTex.characterAtlasRoughness)
      ? worldTex.characterAtlasRoughness
      : undefined;
  const charEmissive =
    charReady && isTextureReady(worldTex.characterAtlasEmissive)
      ? worldTex.characterAtlasEmissive
      : undefined;

  const beltAlbedo = beltReady ? worldTex.beltTread : fallback!.beltAlbedo;
  const beltBump = beltReady ? worldTex.beltTreadBump : fallback!.beltBump;

  const facilityMat = new THREE.MeshStandardMaterial({
    color: 0xf8f6f2,
    map: facAlbedo,
    bumpMap: facBump,
    bumpScale: 0.024,
    ...(facRough ? { roughnessMap: facRough } : {}),
    roughness: facRough ? 0.86 : 0.48,
    metalness: 0.34,
    emissive: facEmissive ? 0xffffff : 0x000000,
    ...(facEmissive ? { emissiveMap: facEmissive } : {}),
    emissiveIntensity: facEmissive ? 1.15 : 0,
  });

  const charSuitMat = new THREE.MeshStandardMaterial({
    color: 0xf7f5f0,
    map: charAlbedo,
    bumpMap: charBump,
    bumpScale: 0.022,
    ...(charRough ? { roughnessMap: charRough } : {}),
    roughness: charRough ? 0.88 : 0.52,
    metalness: 0.24,
    emissive: charEmissive ? 0xffffff : 0x000000,
    ...(charEmissive ? { emissiveMap: charEmissive } : {}),
    emissiveIntensity: charEmissive ? 1.12 : 0,
  });

  const charVisorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: charAlbedo,
    ...(charRough ? { roughnessMap: charRough } : {}),
    roughness: 0.2,
    metalness: 0.42,
    emissive: charEmissive ? 0xffffff : 0x0ea5e9,
    ...(charEmissive ? { emissiveMap: charEmissive } : {}),
    emissiveIntensity: charEmissive ? 1.35 : 0.45,
  });

  const charDoubleMat = new THREE.MeshStandardMaterial({
    color: 0xf7f5f0,
    map: charAlbedo,
    bumpMap: charBump,
    bumpScale: 0.018,
    ...(charRough ? { roughnessMap: charRough } : {}),
    roughness: 0.56,
    metalness: 0.32,
    side: THREE.DoubleSide,
  });

  const beltTreadMat = new THREE.MeshStandardMaterial({
    color: 0xf1f5f9,
    map: beltAlbedo,
    bumpMap: beltBump,
    bumpScale: 0.028,
    roughness: 0.52,
    metalness: 0.28,
  });

  const cyanGlowMat = new THREE.MeshStandardMaterial({
    color: 0x7dd3fc,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.25,
    roughness: 0.18,
    metalness: 0.2,
  });

  const amberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.25,
    roughness: 0.22,
    metalness: 0.24,
  });

  const emeraldGlowMat = new THREE.MeshStandardMaterial({
    color: 0x6ee7b7,
    emissive: 0x10b981,
    emissiveIntensity: 1.18,
    roughness: 0.24,
    metalness: 0.15,
  });

  const coralGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfda4af,
    emissive: 0xfb7185,
    emissiveIntensity: 1.22,
    roughness: 0.22,
    metalness: 0.25,
  });

  const goldAccentMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    bumpMap: facBump,
    bumpScale: 0.014,
    roughness: 0.26,
    metalness: 0.72,
  });

  const domeGlassMat = new THREE.MeshStandardMaterial({
    color: 0xa7f3d0,
    emissive: 0x0d9488,
    emissiveIntensity: 0.22,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });

  const holoWireMat = new THREE.LineBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.95,
  });

  const allMats: THREE.Material[] = [
    facilityMat,
    charSuitMat,
    charVisorMat,
    charDoubleMat,
    beltTreadMat,
    cyanGlowMat,
    amberGlowMat,
    emeraldGlowMat,
    coralGlowMat,
    goldAccentMat,
    domeGlassMat,
    holoWireMat,
  ];

  return {
    facilityMat,
    facilityBumpTex: facBump,
    charSuitMat,
    charVisorMat,
    charDoubleMat,
    beltTreadMat,
    cyanGlowMat,
    amberGlowMat,
    emeraldGlowMat,
    coralGlowMat,
    goldAccentMat,
    domeGlassMat,
    holoWireMat,
    usedRealAtlases: facReady && charReady && beltReady,
    dispose: () => {
      for (const m of allMats) m.dispose();
      fallback?.dispose();
    },
  };
}

// ============================================================================
// Miniature 3D Geometry Builders (Tracking every temporary geometry for clean disposal)
// ============================================================================

interface GeoRegistry {
  track<T extends THREE.BufferGeometry>(geo: T): T;
  box(
    sx: number,
    sy: number,
    sz: number,
    faces: FacilityAtlasCellId | BoxFaceCells,
    mat: THREE.Material,
    rotTop?: number
  ): THREE.Mesh;
  cyl(
    rTop: number,
    rBot: number,
    h: number,
    segs: number,
    sideCell: FacilityAtlasCellId,
    capCell: FacilityAtlasCellId,
    mat: THREE.Material,
    openEnded?: boolean,
    panels?: number
  ): THREE.Mesh;
  charBox(
    sx: number,
    sy: number,
    sz: number,
    faces: CharacterAtlasCellId | CharBoxFaceCells,
    mat: THREE.Material
  ): THREE.Mesh;
  loft(
    yMin: number,
    yMax: number,
    rings: readonly LoftRingSpec[],
    segs: number,
    sideCell: CharacterAtlasCellId,
    capCell: CharacterAtlasCellId,
    mat: THREE.Material,
    folds?: number,
    closeCaps?: boolean
  ): THREE.Mesh;
}

function createGeoRegistry(disposableGeos: THREE.BufferGeometry[]): GeoRegistry {
  const track = <T extends THREE.BufferGeometry>(geo: T): T => {
    disposableGeos.push(geo);
    return geo;
  };
  return {
    track,
    box: (sx, sy, sz, faces, mat, rotTop = 0) =>
      new THREE.Mesh(track(createUvBoxGeometry(sx, sy, sz, faces, rotTop)), mat),
    cyl: (rTop, rBot, h, segs, sideCell, capCell, mat, openEnded = false, panels = 2) =>
      new THREE.Mesh(
        track(createUvCylinderGeometry(rTop, rBot, h, segs, sideCell, capCell, openEnded, panels)),
        mat
      ),
    charBox: (sx, sy, sz, faces, mat) =>
      new THREE.Mesh(track(createCharUvBox(sx, sy, sz, faces)), mat),
    loft: (yMin, yMax, rings, segs, sideCell, capCell, mat, folds = 2, closeCaps = true) =>
      new THREE.Mesh(
        track(
          createSculptedLoftGeometry(yMin, yMax, rings, segs, sideCell, capCell, folds, closeCaps)
        ),
        mat
      ),
  };
}

const ITEM_BUMP_CELLS: Record<ItemId, FacilityAtlasCellId> = {
  ferrium_ore: 'ferrium_bed',
  aether_quartz: 'aether_conduit',
  vita_pod: 'bio_moss',
  vita_seed: 'bio_moss',
  ferrium_plate: 'corten_warm_plate',
  quartz_powder: 'cobalt_clean_plate',
  bio_fiber: 'pioneer_expedition_weave',
  mech_frame: 'steel_ribbing',
  power_cell: 'aether_conduit',
  pulse_cartridge: 'brass_instrument_trim',
  stabilizer_core: 'gold_quantum',
};

const ITEM_YAW_ANGLES: Record<ItemId, number> = {
  ferrium_ore: 0.34,
  aether_quartz: 0.28,
  vita_pod: 0.38,
  vita_seed: 0.32,
  ferrium_plate: 0.42,
  quartz_powder: 0.36,
  bio_fiber: -0.44,
  mech_frame: 0.38,
  power_cell: -0.68,
  pulse_cartridge: 0.28,
  stabilizer_core: 0.34,
};

/**
 * 1. `item:${ItemId}`: Real 3D bespoke cargo mesh with box-projected PBR bump facets
 * resting on a subtle octagonal dark basalt & brushed-brass specimen coaster.
 */
function buildItemPortraitGroup(
  itemId: ItemId,
  itemAssets: Record<ItemId, BespokeItemAsset>,
  mats: BakeryMaterials,
  reg: GeoRegistry,
  disposableMats: THREE.Material[]
): THREE.Group {
  const group = new THREE.Group();

  // Subtle dark basalt & brushed-brass octagonal specimen coaster
  const outerCoaster = reg.cyl(
    0.195,
    0.214,
    0.026,
    8,
    'carbon_stealth_plate',
    'plinth_pad',
    mats.facilityMat,
    false,
    4
  );
  outerCoaster.rotation.y = Math.PI / 8;
  outerCoaster.position.y = -0.002;
  group.add(outerCoaster);

  const brassBezel = reg.cyl(
    0.172,
    0.178,
    0.014,
    16,
    'brass_instrument_trim',
    'slate_armor',
    mats.facilityMat,
    false,
    4
  );
  brassBezel.position.y = 0.007;
  group.add(brassBezel);

  const innerPad = reg.cyl(
    0.156,
    0.156,
    0.008,
    16,
    'slate_armor',
    'slate_armor',
    mats.facilityMat,
    false,
    2
  );
  innerPad.position.y = 0.011;
  group.add(innerPad);

  // Clone item geometry and project clean UVs into matching PBR bump cell
  const srcAsset = itemAssets[itemId];
  const bumpedItemGeo = reg.track(
    remapGeometryToAtlasCell(srcAsset.geometry.clone(), ITEM_BUMP_CELLS[itemId], true)
  );

  const itemMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    bumpMap: mats.facilityBumpTex,
    bumpScale: 0.025,
    roughness: 0.36,
    metalness: 0.38,
  });
  disposableMats.push(itemMat);

  const itemMesh = new THREE.Mesh(bumpedItemGeo, itemMat);
  itemMesh.position.y = 0.013;
  itemMesh.rotation.y = ITEM_YAW_ANGLES[itemId];
  group.add(itemMesh);

  return group;
}

/**
 * 2. `building:${BuildingType}`: Recognizable, richly UV-mapped miniature 3D division dioramas
 * built with `createUvBoxGeometry` & `createUvCylinderGeometry` + `facility_atlas` & `beltTread`.
 */
function buildBuildingPortraitGroup(
  bType: BuildingType,
  mats: BakeryMaterials,
  reg: GeoRegistry
): THREE.Group {
  const g = new THREE.Group();
  const fm = mats.facilityMat;

  const makeBeltStrip = (w: number, h: number, len: number): THREE.Mesh => {
    const geo = reg.track(new THREE.BoxGeometry(w, h, len));
    return new THREE.Mesh(geo, mats.beltTreadMat);
  };

  switch (bType) {
    case 'anchor_core': {
      // Command & Protocol: Ivory/Gold stepped obelisk + 4 depot spouts + glowing cyan Aether core
      const plinth = reg.box(1.48, 0.14, 1.48, { py: 'endfield_apron', all: 'plinth_pad' }, fm);
      plinth.position.y = 0.07;
      g.add(plinth);

      for (const sx of [-0.62, 0.62]) {
        for (const sz of [-0.62, 0.62]) {
          const lug = reg.box(0.22, 0.18, 0.22, 'brass_instrument_trim', fm);
          lug.position.set(sx, 0.12, sz);
          g.add(lug);
        }
      }

      const lowerDeck = reg.box(
        1.14,
        0.28,
        1.14,
        {
          py: 'endfield_ivory_roof',
          pz: 'telemetry_screen',
          px: 'telemetry_screen',
          all: 'endfield_ivory',
        },
        fm
      );
      lowerDeck.position.y = 0.28;
      g.add(lowerDeck);

      // 4 directional depot output spouts
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2;
        const spout = reg.box(
          0.26,
          0.16,
          0.26,
          { py: 'ivory_clean_trim', pz: 'aether_conduit', all: 'endfield_ivory' },
          fm
        );
        spout.position.set(Math.sin(ang) * 0.64, 0.22, Math.cos(ang) * 0.64);
        spout.rotation.y = ang;
        g.add(spout);
      }

      const goldCollar = reg.box(
        0.74,
        0.18,
        0.74,
        { py: 'gold_quantum', all: 'brass_instrument_trim' },
        fm
      );
      goldCollar.position.y = 0.51;
      g.add(goldCollar);

      // 4 Ivory corner fins framing the levitating cyan core
      for (const sx of [-0.24, 0.24]) {
        for (const sz of [-0.24, 0.24]) {
          const pillar = reg.box(
            0.13,
            0.72,
            0.13,
            { py: 'gold_quantum', all: 'endfield_ivory' },
            fm
          );
          pillar.position.set(sx, 0.96, sz);
          g.add(pillar);
        }
      }

      const crown = reg.cyl(0.12, 0.34, 0.28, 8, 'endfield_ivory', 'gold_quantum', fm, false, 4);
      crown.rotation.y = Math.PI / 8;
      crown.position.y = 1.44;
      g.add(crown);

      const coreOct = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.19, 0)),
        mats.cyanGlowMat
      );
      coreOct.position.y = 0.98;
      coreOct.rotation.y = Math.PI / 4;
      g.add(coreOct);

      const halo = new THREE.Mesh(
        reg.track(new THREE.TorusGeometry(0.28, 0.022, 8, 24)),
        mats.goldAccentMat
      );
      halo.position.y = 0.98;
      halo.rotation.set(0.45, 0.3, 0);
      g.add(halo);
      break;
    }

    case 'belt': {
      // Curved/angled Cobalt & Ivory conveyor segment with `beltTread` chevron belt & riding ingot
      const stanchionA = reg.box(0.76, 0.12, 0.22, 'plinth_pad', fm);
      stanchionA.position.set(0, 0.06, -0.34);
      g.add(stanchionA);

      const stanchionB = reg.box(0.76, 0.12, 0.22, 'plinth_pad', fm);
      stanchionB.position.set(0, 0.06, 0.34);
      g.add(stanchionB);

      const chassis = reg.box(0.74, 0.1, 1.04, 'cobalt_robotics', fm);
      chassis.position.y = 0.15;
      g.add(chassis);

      // Curved-entry Cobalt/Ivory guardrails
      for (const sx of [-0.36, 0.36]) {
        const rail = reg.box(
          0.09,
          0.16,
          1.06,
          { py: 'ivory_clean_trim', all: 'cobalt_clean_plate' },
          fm
        );
        rail.position.set(sx, 0.24, 0);
        g.add(rail);

        const flare = reg.box(0.11, 0.17, 0.22, 'endfield_ivory', fm);
        flare.position.set(sx * 1.08, 0.245, -0.46);
        flare.rotation.y = sx < 0 ? 0.22 : -0.22;
        g.add(flare);
      }

      const tread = makeBeltStrip(0.56, 0.045, 1.04);
      tread.position.y = 0.215;
      g.add(tread);

      // Miniature directional cyan guide pips + gleaming Ferrium ingot on belt
      const ingot = reg.box(0.24, 0.075, 0.18, 'amber_casing', fm);
      ingot.position.set(0, 0.275, 0.06);
      ingot.rotation.y = 0.08;
      g.add(ingot);

      const frontRoller = reg.cyl(0.055, 0.055, 0.62, 12, 'steel_ribbing', 'plinth_pad', fm, false, 2);
      frontRoller.rotation.z = Math.PI / 2;
      frontRoller.position.set(0, 0.19, 0.52);
      g.add(frontRoller);
      break;
    }

    case 'splitter': {
      // Vermilion-hooded 3-way diverter (1 rear input -> Front, Left, Right outputs)
      const base = reg.box(0.96, 0.12, 0.96, 'plinth_pad', fm);
      base.position.y = 0.06;
      g.add(base);

      const treadNS = makeBeltStrip(0.42, 0.05, 1.12);
      treadNS.position.y = 0.145;
      g.add(treadNS);

      const treadEW = makeBeltStrip(1.12, 0.05, 0.42);
      treadEW.position.y = 0.146;
      g.add(treadEW);

      const hood = reg.box(
        0.78,
        0.34,
        0.74,
        {
          py: 'vermilion_hazard_trim',
          pz: 'telemetry_screen',
          px: 'endfield_ivory',
          nx: 'endfield_ivory',
          all: 'cobalt_clean_plate',
        },
        fm
      );
      hood.position.y = 0.34;
      g.add(hood);

      const topCap = reg.box(0.56, 0.08, 0.52, 'endfield_ivory_roof', fm);
      topCap.position.y = 0.55;
      g.add(topCap);

      const actuator = reg.cyl(
        0.12,
        0.14,
        0.12,
        12,
        'brass_instrument_trim',
        'gold_quantum',
        fm,
        false,
        2
      );
      actuator.position.y = 0.63;
      g.add(actuator);

      // 3 glowing output port indicators (+Z, +X, -X)
      const pipCoords: readonly [number, number][] = [
        [0, 0.41],
        [0.41, 0],
        [-0.41, 0],
      ];
      for (const [px, pz] of pipCoords) {
        const pip = new THREE.Mesh(
          reg.track(new THREE.BoxGeometry(0.14, 0.06, 0.14)),
          mats.cyanGlowMat
        );
        pip.position.set(px, 0.28, pz);
        g.add(pip);
      }
      break;
    }

    case 'merger': {
      // Cobalt 3-to-1 collector (Rear, Left, Right inputs -> wide Front output)
      const base = reg.box(0.96, 0.12, 0.96, 'plinth_pad', fm);
      base.position.y = 0.06;
      g.add(base);

      const treadNS = makeBeltStrip(0.44, 0.05, 1.12);
      treadNS.position.y = 0.145;
      g.add(treadNS);

      const treadEW = makeBeltStrip(1.08, 0.048, 0.38);
      treadEW.position.set(0, 0.142, -0.06);
      g.add(treadEW);

      const body = reg.box(
        0.82,
        0.34,
        0.76,
        {
          py: 'cobalt_robotics',
          pz: 'aether_conduit',
          all: 'cobalt_clean_plate',
        },
        fm
      );
      body.position.set(0, 0.34, -0.04);
      g.add(body);

      // Forward funnel cheeks guiding cargo onto +Z belt
      for (const sx of [-0.28, 0.28]) {
        const cheek = reg.box(0.12, 0.24, 0.34, 'ivory_clean_trim', fm);
        cheek.position.set(sx, 0.26, 0.38);
        cheek.rotation.y = sx < 0 ? -0.24 : 0.24;
        g.add(cheek);
      }

      const rollerDrum = reg.cyl(0.11, 0.11, 0.58, 12, 'steel_ribbing', 'brass_instrument_trim', fm, false, 2);
      rollerDrum.rotation.z = Math.PI / 2;
      rollerDrum.position.set(0, 0.54, 0.04);
      g.add(rollerDrum);

      const arrowGlow = new THREE.Mesh(
        reg.track(new THREE.ConeGeometry(0.13, 0.22, 4)),
        mats.cyanGlowMat
      );
      arrowGlow.rotation.x = Math.PI / 2;
      arrowGlow.position.set(0, 0.56, 0.24);
      g.add(arrowGlow);
      break;
    }

    case 'belt_bridge': {
      // 3D Arched Overpass: Ground E-W conveyor + elevated N-S truss bridge
      const lowerDeck = reg.box(1.24, 0.09, 0.52, 'plinth_pad', fm);
      lowerDeck.position.y = 0.045;
      g.add(lowerDeck);

      const lowerTread = makeBeltStrip(1.24, 0.04, 0.38);
      lowerTread.position.y = 0.1;
      g.add(lowerTread);

      // 4 Cobalt bridge piers framing the crossing
      for (const sx of [-0.32, 0.32]) {
        for (const sz of [-0.36, 0.36]) {
          const pier = reg.box(0.11, 0.42, 0.11, 'cobalt_robotics', fm);
          pier.position.set(sx, 0.21, sz);
          g.add(pier);
        }
      }

      // Elevated arched N-S deck + sloped approach ramps
      const upperSpan = reg.box(
        0.58,
        0.09,
        0.68,
        { py: 'cobalt_clean_plate', all: 'vermilion_hazard_trim' },
        fm
      );
      upperSpan.position.y = 0.44;
      g.add(upperSpan);

      const upperTread = makeBeltStrip(0.4, 0.04, 0.68);
      upperTread.position.y = 0.495;
      g.add(upperTread);

      for (const dirZ of [-1, 1]) {
        const ramp = reg.box(0.54, 0.08, 0.44, 'cobalt_clean_plate', fm);
        ramp.position.set(0, 0.26, dirZ * 0.51);
        ramp.rotation.x = dirZ * 0.52;
        g.add(ramp);

        const rampTread = makeBeltStrip(0.38, 0.036, 0.44);
        rampTread.position.set(0, 0.3, dirZ * 0.51);
        rampTread.rotation.x = dirZ * 0.52;
        g.add(rampTread);
      }

      // Arched overhead truss rails
      for (const sx of [-0.28, 0.28]) {
        const truss = reg.box(0.06, 0.16, 0.66, 'ivory_clean_trim', fm);
        truss.position.set(sx, 0.56, 0);
        g.add(truss);
      }
      break;
    }

    case 'mining_rig': {
      // Corten A-frame drill + glowing amber Ferrium ore vein
      const orePatch = reg.cyl(0.68, 0.76, 0.12, 8, 'ferrium_bed', 'ferrium_bed', fm, false, 4);
      orePatch.position.y = 0.06;
      g.add(orePatch);

      // Glowing amber ore boulders around drill head
      for (let i = 0; i < 4; i++) {
        const a = i * 1.55 + 0.3;
        const chunk = new THREE.Mesh(
          reg.track(new THREE.DodecahedronGeometry(0.13, 0)),
          i % 2 === 0 ? mats.amberGlowMat : fm
        );
        if (i % 2 === 1) {
          remapGeometryToAtlasCell(chunk.geometry, 'amber_casing', true);
        }
        chunk.position.set(Math.cos(a) * 0.24, 0.15, Math.sin(a) * 0.24);
        g.add(chunk);
      }

      // 4 sloped Corten steel A-frame legs
      for (const sx of [-0.46, 0.46]) {
        for (const sz of [-0.46, 0.46]) {
          const foot = reg.box(0.24, 0.12, 0.24, 'plinth_pad', fm);
          foot.position.set(sx, 0.1, sz);
          g.add(foot);

          const leg = reg.box(0.12, 1.05, 0.12, 'foundry_corten', fm);
          leg.position.set(sx * 0.62, 0.58, sz * 0.62);
          leg.rotation.z = sx * 0.32;
          leg.rotation.x = -sz * 0.32;
          g.add(leg);
        }
      }

      const crownHead = reg.box(
        0.56,
        0.28,
        0.56,
        { py: 'industrial_turbine_roof', pz: 'hazard_bumper', all: 'corten_warm_plate' },
        fm
      );
      crownHead.position.y = 1.06;
      g.add(crownHead);

      // Helical drill shaft & tungsten bit cone
      const shaft = reg.cyl(0.11, 0.11, 0.68, 12, 'steel_ribbing', 'plinth_pad', fm, false, 2);
      shaft.position.y = 0.62;
      g.add(shaft);

      const drillBit = reg.cyl(0.15, 0.02, 0.34, 8, 'amber_casing', 'amber_casing', fm, false, 2);
      drillBit.position.y = 0.24;
      g.add(drillBit);
      break;
    }

    case 'refiner': {
      // Corten smelter + glowing molten-amber crucible + twin tall blast chimneys
      const plinth = reg.box(1.26, 0.14, 1.22, 'plinth_pad', fm);
      plinth.position.y = 0.07;
      g.add(plinth);

      const hull = reg.box(
        1.08,
        0.56,
        0.96,
        {
          py: 'industrial_turbine_roof',
          pz: 'furnace_refractory',
          px: 'louver_vent',
          all: 'foundry_corten',
        },
        fm
      );
      hull.position.set(0, 0.42, -0.04);
      g.add(hull);

      // Open glowing crucible trough on +Z front
      const trough = reg.box(0.56, 0.18, 0.34, 'slate_armor', fm);
      trough.position.set(0, 0.23, 0.46);
      g.add(trough);

      const molten = new THREE.Mesh(
        reg.track(new THREE.BoxGeometry(0.44, 0.08, 0.24)),
        mats.amberGlowMat
      );
      molten.position.set(0, 0.3, 0.46);
      g.add(molten);

      // Twin tall Corten & Brass blast chimneys
      for (const sx of [-0.28, 0.28]) {
        const stack = reg.cyl(
          0.14,
          0.18,
          0.76,
          16,
          'corten_warm_plate',
          'furnace_refractory',
          fm,
          false,
          4
        );
        stack.position.set(sx, 1.04, -0.22);
        g.add(stack);

        const band = reg.cyl(
          0.165,
          0.165,
          0.08,
          16,
          'brass_instrument_trim',
          'brass_instrument_trim',
          fm,
          false,
          4
        );
        band.position.set(sx, 1.24, -0.22);
        g.add(band);

        const flueGlow = new THREE.Mesh(
          reg.track(new THREE.CylinderGeometry(0.1, 0.1, 0.04, 12)),
          mats.amberGlowMat
        );
        flueGlow.position.set(sx, 1.43, -0.22);
        g.add(flueGlow);
      }
      break;
    }

    case 'relay_pylon': {
      // Carbon/Brass lattice tower + levitating Sky-Cyan Aether prism + zipline arm
      const base = reg.cyl(0.42, 0.48, 0.14, 8, 'vermilion_hazard_trim', 'highvolt_carbon', fm, false, 4);
      base.rotation.y = Math.PI / 8;
      base.position.y = 0.07;
      g.add(base);

      for (const sx of [-0.24, 0.24]) {
        for (const sz of [-0.24, 0.24]) {
          const strut = reg.box(0.075, 1.16, 0.075, 'carbon_stealth_plate', fm);
          strut.position.set(sx * 0.72, 0.68, sz * 0.72);
          strut.rotation.z = sx * 0.18;
          strut.rotation.x = -sz * 0.18;
          g.add(strut);
        }
      }

      for (const ry of [0.46, 0.86, 1.22]) {
        const w = 0.52 - ry * 0.22;
        const brace = reg.box(w, 0.06, w, 'brass_instrument_trim', fm);
        brace.position.y = ry;
        g.add(brace);
      }

      // Zipline cross-arm & brass insulator coils
      const crossArm = reg.box(0.76, 0.065, 0.09, 'brass_instrument_trim', fm);
      crossArm.position.y = 1.22;
      g.add(crossArm);

      for (const sx of [-0.34, 0.34]) {
        const coil = reg.cyl(0.06, 0.06, 0.16, 12, 'copper_coils', 'gold_quantum', fm, false, 2);
        coil.position.set(sx, 1.26, 0);
        g.add(coil);
      }

      // Levitating Cyan Aether Prism at apex
      const prism = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.18, 0)),
        mats.cyanGlowMat
      );
      prism.scale.set(0.85, 1.35, 0.85);
      prism.position.y = 1.52;
      g.add(prism);
      break;
    }

    case 'assembler': {
      // Cobalt twin-gantry robotic CNC + glowing cyan holo-stage
      const bed = reg.box(
        1.28,
        0.18,
        1.24,
        { py: 'endfield_apron', pz: 'telemetry_screen', all: 'plinth_pad' },
        fm
      );
      bed.position.y = 0.09;
      g.add(bed);

      // Glowing CNC assembly workpad + miniature amber frame
      const holoStage = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.32, 0.34, 0.04, 8)),
        mats.cyanGlowMat
      );
      holoStage.position.y = 0.2;
      g.add(holoStage);

      const workPiece = reg.box(0.32, 0.12, 0.32, 'amber_casing', fm);
      workPiece.position.y = 0.28;
      workPiece.rotation.y = Math.PI / 4;
      g.add(workPiece);

      // Twin Petrol-Cobalt overhead CNC gantries
      for (const sz of [-0.32, 0.32]) {
        for (const sx of [-0.52, 0.52]) {
          const col = reg.box(0.14, 0.72, 0.16, 'cobalt_robotics', fm);
          col.position.set(sx, 0.54, sz);
          g.add(col);
        }
        const bridge = reg.box(
          1.22,
          0.16,
          0.2,
          { py: 'ivory_clean_trim', all: 'cobalt_clean_plate' },
          fm
        );
        bridge.position.set(0, 0.94, sz);
        g.add(bridge);
      }

      // Articulated brass/cobalt robotic weld arms converging toward center
      for (const sx of [-0.26, 0.26]) {
        const carriage = reg.box(0.18, 0.14, 0.82, 'brass_instrument_trim', fm);
        carriage.position.set(sx, 0.92, 0);
        g.add(carriage);

        const arm = reg.box(0.08, 0.38, 0.08, 'cobalt_clean_plate', fm);
        arm.position.set(sx * 0.72, 0.68, 0);
        arm.rotation.z = sx < 0 ? -0.35 : 0.35;
        g.add(arm);

        const tip = new THREE.Mesh(
          reg.track(new THREE.SphereGeometry(0.055, 8, 8)),
          mats.cyanGlowMat
        );
        tip.position.set(sx * 0.42, 0.49, 0);
        g.add(tip);
      }
      break;
    }

    case 'thermal_bank': {
      // Carbon/Copper turbine generator bank with Vermilion sills & glowing plasma core
      const chassis = reg.box(
        1.28,
        0.2,
        1.18,
        { py: 'highvolt_carbon', pz: 'vermilion_hazard_trim', px: 'vermilion_hazard_trim', all: 'plinth_pad' },
        fm
      );
      chassis.position.y = 0.1;
      g.add(chassis);

      // Twin horizontal wound-copper electromagnetic turbine drums
      for (const sz of [-0.3, 0.3]) {
        const drum = reg.cyl(
          0.24,
          0.24,
          0.98,
          16,
          'copper_coils',
          'industrial_turbine_roof',
          fm,
          false,
          4
        );
        drum.rotation.z = Math.PI / 2;
        drum.position.set(0, 0.44, sz);
        g.add(drum);

        const saddle = reg.box(0.32, 0.12, 0.54, 'carbon_stealth_plate', fm);
        saddle.position.set(0, 0.68, sz);
        g.add(saddle);
      }

      // Central superheated plasma busbar & radiator stack
      const coreChamber = reg.box(
        0.64,
        0.52,
        0.32,
        { py: 'louver_vent', all: 'highvolt_carbon' },
        fm
      );
      coreChamber.position.y = 0.52;
      g.add(coreChamber);

      const plasmaBar = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.09, 0.09, 0.82, 12)),
        mats.amberGlowMat
      );
      plasmaBar.rotation.z = Math.PI / 2;
      plasmaBar.position.set(0, 0.62, 0);
      g.add(plasmaBar);
      break;
    }

    case 'planter': {
      // Botanical Teal geodesic dome + lush emerald Vita-Moss & glowing Vita-Pods
      const basin = reg.cyl(0.68, 0.74, 0.26, 8, 'botanical_teal', 'bio_moss', fm, false, 4);
      basin.rotation.y = Math.PI / 8;
      basin.position.y = 0.13;
      g.add(basin);

      const brassRim = reg.cyl(
        0.7,
        0.7,
        0.055,
        16,
        'brass_instrument_trim',
        'teal_enamel_plate',
        fm,
        false,
        4
      );
      brassRim.position.y = 0.265;
      g.add(brassRim);

      const mossSoil = reg.cyl(0.58, 0.58, 0.06, 16, 'bio_moss', 'bio_moss', fm, false, 4);
      mossSoil.position.y = 0.26;
      g.add(mossSoil);

      // 3 plump glowing emerald Vita-Pods inside dome
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI * 2) / 3 + 0.4;
        const pod = new THREE.Mesh(
          reg.track(new THREE.SphereGeometry(0.135, 10, 8)),
          mats.emeraldGlowMat
        );
        pod.scale.set(0.92, 1.25, 0.92);
        pod.position.set(Math.cos(a) * 0.22, 0.41, Math.sin(a) * 0.22);
        g.add(pod);
      }

      // Clear refractive geodesic dome (`opacity = 0.25, depthWrite = false`) + Teal rib arches
      const domeGeo = reg.track(
        new THREE.SphereGeometry(0.62, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5)
      );
      const dome = new THREE.Mesh(domeGeo, mats.domeGlassMat);
      dome.position.y = 0.27;
      g.add(dome);

      for (let i = 0; i < 4; i++) {
        const archGeo = reg.track(new THREE.TorusGeometry(0.625, 0.022, 6, 20, Math.PI));
        remapGeometryToAtlasCell(archGeo, 'teal_enamel_plate', false);
        const arch = new THREE.Mesh(archGeo, fm);
        arch.position.y = 0.27;
        arch.rotation.y = (i * Math.PI) / 4;
        g.add(arch);
      }

      const crownCap = reg.cyl(
        0.12,
        0.16,
        0.06,
        8,
        'brass_instrument_trim',
        'gold_quantum',
        fm,
        false,
        2
      );
      crownCap.position.y = 0.89;
      g.add(crownCap);
      break;
    }

    case 'pulse_turret': {
      // Carbon/Vermilion armored bunker + elevated twin copper-coil railgun turret
      const bunker = reg.cyl(
        0.44,
        0.54,
        0.28,
        8,
        'vermilion_hazard_trim',
        'highvolt_carbon',
        fm,
        false,
        4
      );
      bunker.rotation.y = Math.PI / 8;
      bunker.position.y = 0.14;
      g.add(bunker);

      const ring = reg.cyl(
        0.36,
        0.38,
        0.1,
        16,
        'brass_instrument_trim',
        'highvolt_carbon',
        fm,
        false,
        4
      );
      ring.position.y = 0.32;
      g.add(ring);

      const head = new THREE.Group();
      head.position.y = 0.5;
      head.rotation.y = 0.38; // Aimed heroically toward front-right
      head.rotation.x = -0.22; // Elevated +13 deg pitch

      const gunHouse = reg.box(
        0.54,
        0.3,
        0.58,
        {
          py: 'highvolt_carbon',
          pz: 'telemetry_screen',
          px: 'vermilion_hazard_trim',
          nx: 'vermilion_hazard_trim',
          all: 'carbon_stealth_plate',
        },
        fm
      );
      head.add(gunHouse);

      for (const sx of [-0.15, 0.15]) {
        const jacket = reg.cyl(0.065, 0.075, 0.56, 12, 'copper_coils', 'steel_ribbing', fm, false, 2);
        jacket.rotation.x = Math.PI / 2;
        jacket.position.set(sx, 0.02, 0.44);
        head.add(jacket);

        const muzzle = new THREE.Mesh(
          reg.track(new THREE.CylinderGeometry(0.042, 0.042, 0.18, 10)),
          mats.coralGlowMat
        );
        muzzle.rotation.x = Math.PI / 2;
        muzzle.position.set(sx, 0.02, 0.74);
        head.add(muzzle);
      }

      g.add(head);
      break;
    }

    case 'stash_port': {
      // Ivory/Gold wireless teleporter pad + 4 brass emitter horns + floating crystal
      const pad = reg.cyl(0.54, 0.6, 0.14, 8, 'endfield_ivory', 'endfield_apron', fm, false, 4);
      pad.rotation.y = Math.PI / 8;
      pad.position.y = 0.07;
      g.add(pad);

      const goldRing = reg.cyl(0.42, 0.45, 0.05, 16, 'gold_quantum', 'aether_conduit', fm, false, 4);
      goldRing.position.y = 0.16;
      g.add(goldRing);

      const portalDisc = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.3, 0.3, 0.025, 16)),
        mats.cyanGlowMat
      );
      portalDisc.position.y = 0.19;
      g.add(portalDisc);

      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + Math.PI / 4;
        const horn = reg.box(0.1, 0.44, 0.12, 'brass_instrument_trim', fm);
        horn.position.set(Math.cos(a) * 0.42, 0.34, Math.sin(a) * 0.42);
        horn.rotation.y = -a + Math.PI / 2;
        horn.rotation.x = 0.28;
        g.add(horn);
      }

      const crystal = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.17, 0)),
        mats.cyanGlowMat
      );
      crystal.scale.set(0.9, 1.38, 0.9);
      crystal.position.y = 0.56;
      g.add(crystal);

      const orbitRing = new THREE.Mesh(
        reg.track(new THREE.TorusGeometry(0.25, 0.02, 8, 22)),
        mats.goldAccentMat
      );
      orbitRing.position.y = 0.56;
      orbitRing.rotation.set(0.95, 0.35, 0);
      g.add(orbitRing);
      break;
    }

    case 'outpost_alpha': {
      // Frontier Canyon Sub-Core: Ivory/Corten fortified command bastion + comms beacon
      const base = reg.box(1.36, 0.18, 1.36, { py: 'endfield_apron', all: 'foundry_corten' }, fm);
      base.position.y = 0.09;
      g.add(base);

      const citadel = reg.box(
        0.92,
        0.48,
        0.92,
        { py: 'endfield_ivory_roof', pz: 'telemetry_screen', all: 'endfield_ivory' },
        fm
      );
      citadel.position.y = 0.42;
      g.add(citadel);

      const mast = reg.cyl(0.08, 0.12, 0.52, 8, 'brass_instrument_trim', 'gold_quantum', fm, false, 2);
      mast.position.set(0.16, 0.9, -0.14);
      g.add(mast);

      const beacon = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.15, 0)),
        mats.cyanGlowMat
      );
      beacon.position.set(0.16, 1.24, -0.14);
      g.add(beacon);
      break;
    }

    case 'orbital_spire': {
      // Anomaly Ridge Megastructure: Twin Ivory/Gold resonance tines + orbital cyan beam core
      const base = reg.cyl(0.68, 0.78, 0.2, 8, 'endfield_ivory', 'gold_quantum', fm, false, 4);
      base.rotation.y = Math.PI / 8;
      base.position.y = 0.1;
      g.add(base);

      const pedestal = reg.cyl(0.42, 0.52, 0.34, 8, 'brass_instrument_trim', 'endfield_ivory_roof', fm, false, 4);
      pedestal.position.y = 0.36;
      g.add(pedestal);

      for (const sx of [-0.26, 0.26]) {
        const tine = reg.box(0.14, 1.18, 0.18, { py: 'gold_quantum', all: 'endfield_ivory' }, fm);
        tine.position.set(sx, 1.08, 0);
        tine.rotation.z = sx * -0.06;
        g.add(tine);
      }

      const beam = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.08, 0.11, 1.12, 12)),
        mats.cyanGlowMat
      );
      beam.position.y = 1.08;
      g.add(beam);

      for (const ry of [0.82, 1.32]) {
        const hoop = new THREE.Mesh(
          reg.track(new THREE.TorusGeometry(0.34, 0.024, 8, 24)),
          mats.goldAccentMat
        );
        hoop.rotation.x = Math.PI / 2;
        hoop.position.y = ry;
        g.add(hoop);
      }
      break;
    }
  }

  return g;
}

/**
 * 3. Handheld Pioneer Tools & Armory Gear (`character_atlas` + `facility_atlas` 3D Equipment!)
 */
function buildToolOrGearPortraitGroup(
  id: ToolThumbnailId | `gear:${GearId}`,
  mats: BakeryMaterials,
  reg: GeoRegistry
): THREE.Group {
  const root = new THREE.Group();
  const cm = mats.charSuitMat;
  const fm = mats.facilityMat;

  switch (id) {
    case 'tool:inspect': {
      // Sculpted 3D Omni-Scanner & Arc-Carbine (`carbine_weapon_housing` + glowing cyan holographic lens ring) angled at 35 deg
      const weapon = new THREE.Group();

      const receiver = reg.charBox(0.62, 0.17, 0.13, 'carbine_weapon_housing', cm);
      weapon.add(receiver);

      const ivoryShroud = reg.charBox(0.38, 0.085, 0.145, 'pioneer_coat_ivory', cm);
      ivoryShroud.position.set(-0.04, 0.085, 0);
      weapon.add(ivoryShroud);

      const stock = reg.charBox(0.24, 0.15, 0.11, 'carbine_weapon_housing', cm);
      stock.position.set(-0.39, -0.03, 0);
      stock.rotation.z = 0.12;
      weapon.add(stock);

      const grip = reg.charBox(0.1, 0.22, 0.095, 'pioneer_leather_gear', cm);
      grip.position.set(-0.12, -0.16, 0);
      grip.rotation.z = 0.34;
      weapon.add(grip);

      // Side flip-out OLED telemetry screen facing +Z
      const hudFlap = reg.box(
        0.18,
        0.13,
        0.025,
        { pz: 'telemetry_screen', all: 'brass_instrument_trim' },
        fm
      );
      hudFlap.position.set(0.04, 0.05, 0.11);
      hudFlap.rotation.y = -0.18;
      weapon.add(hudFlap);

      // Brass emitter barrel + glowing Sky-Cyan Holographic Scanner Lens Ring
      const emitter = reg.cyl(0.052, 0.062, 0.26, 12, 'brass_instrument_trim', 'aether_conduit', fm, false, 2);
      emitter.rotation.z = Math.PI / 2;
      emitter.position.set(0.39, 0.02, 0);
      weapon.add(emitter);

      const outerLensRing = new THREE.Mesh(
        reg.track(new THREE.TorusGeometry(0.165, 0.024, 10, 24)),
        mats.cyanGlowMat
      );
      outerLensRing.rotation.y = Math.PI / 2;
      outerLensRing.position.set(0.55, 0.02, 0);
      weapon.add(outerLensRing);

      const innerLensBrass = new THREE.Mesh(
        reg.track(new THREE.TorusGeometry(0.115, 0.014, 8, 20)),
        mats.goldAccentMat
      );
      innerLensBrass.rotation.y = Math.PI / 2;
      innerLensBrass.position.set(0.52, 0.02, 0);
      weapon.add(innerLensBrass);

      const lensCore = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.052, 0)),
        mats.cyanGlowMat
      );
      lensCore.position.set(0.55, 0.02, 0);
      weapon.add(lensCore);

      weapon.rotation.z = THREE.MathUtils.degToRad(35);
      weapon.rotation.y = -0.28;
      weapon.rotation.x = 0.14;
      root.add(weapon);
      break;
    }

    case 'tool:demolish': {
      // Sculpted 3D Plasma Deconstructor Cutter (`foundry_corten` + `vermilion_hazard_trim` jaws + glowing amber plasma arc)
      const cutter = new THREE.Group();

      const body = reg.box(
        0.54,
        0.24,
        0.2,
        {
          py: 'vermilion_hazard_trim',
          pz: 'foundry_corten',
          all: 'corten_warm_plate',
        },
        fm
      );
      cutter.add(body);

      const rearHandle = reg.charBox(0.16, 0.22, 0.12, 'pioneer_leather_gear', cm);
      rearHandle.position.set(-0.33, -0.03, 0);
      rearHandle.rotation.z = 0.22;
      cutter.add(rearHandle);

      const coilDrum = reg.cyl(0.11, 0.11, 0.24, 16, 'copper_coils', 'brass_instrument_trim', fm, false, 4);
      coilDrum.rotation.x = Math.PI / 2;
      coilDrum.position.set(0.04, -0.02, 0);
      cutter.add(coilDrum);

      const noseCollar = reg.box(0.14, 0.28, 0.22, 'hazard_bumper', fm);
      noseCollar.position.set(0.29, 0, 0);
      cutter.add(noseCollar);

      // Twin heavy industrial hydraulic jaws + blazing amber plasma cutting arc
      for (const sy of [-1, 1]) {
        const jawBase = reg.box(0.24, 0.075, 0.14, 'steel_ribbing', fm);
        jawBase.position.set(0.45, sy * 0.13, 0);
        jawBase.rotation.z = sy * -0.18;
        cutter.add(jawBase);

        const jawTip = reg.box(0.18, 0.058, 0.11, 'vermilion_hazard_trim', fm);
        jawTip.position.set(0.6, sy * 0.11, 0);
        jawTip.rotation.z = sy * 0.28;
        cutter.add(jawTip);
      }

      const plasmaArc = new THREE.Mesh(
        reg.track(new THREE.TorusGeometry(0.12, 0.026, 8, 18, Math.PI * 1.15)),
        mats.amberGlowMat
      );
      plasmaArc.rotation.z = -Math.PI * 0.58;
      plasmaArc.position.set(0.56, 0, 0);
      cutter.add(plasmaArc);

      const plasmaNode = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.068, 0)),
        mats.amberGlowMat
      );
      plasmaNode.position.set(0.62, 0, 0);
      cutter.add(plasmaNode);

      cutter.rotation.z = THREE.MathUtils.degToRad(35);
      cutter.rotation.y = -0.26;
      cutter.rotation.x = 0.16;
      root.add(cutter);
      break;
    }

    case 'tool:copy_bp': {
      // Sculpted 3D Endfield Holo-Slate (`endfield_ivory` + `brass_instrument_trim` tablet projecting glowing cyan 3D wireframe cube)
      const slateGroup = new THREE.Group();

      const tabletBody = reg.box(
        0.74,
        0.065,
        0.54,
        {
          py: 'telemetry_screen',
          all: 'endfield_ivory',
        },
        fm
      );
      slateGroup.add(tabletBody);

      // Brushed brass corner bumpers & side bezel bars
      for (const sx of [-0.35, 0.35]) {
        const rail = reg.box(0.06, 0.08, 0.56, 'brass_instrument_trim', fm);
        rail.position.set(sx, 0.005, 0);
        slateGroup.add(rail);
      }
      for (const sz of [-0.25, 0.25]) {
        const topBot = reg.box(0.66, 0.076, 0.055, 'endfield_ivory', fm);
        topBot.position.set(0, 0.005, sz);
        slateGroup.add(topBot);
      }

      // Glowing holographic projection pad on screen
      const emitterPad = new THREE.Mesh(
        reg.track(new THREE.BoxGeometry(0.54, 0.015, 0.36)),
        mats.cyanGlowMat
      );
      emitterPad.position.y = 0.036;
      slateGroup.add(emitterPad);

      // Projected miniature glowing 3D wireframe cube + hologram mini-spire above screen!
      const cubeBoxGeo = reg.track(new THREE.BoxGeometry(0.27, 0.27, 0.27));
      const wireGeo = reg.track(new THREE.EdgesGeometry(cubeBoxGeo));
      const wireCube = new THREE.LineSegments(wireGeo, mats.holoWireMat);
      wireCube.position.set(0, 0.27, 0);
      wireCube.rotation.set(0.28, Math.PI / 4, 0.18);
      slateGroup.add(wireCube);

      // Solid thin glowing cyan corner struts so wireframe reads boldly even at 44x44px
      const strutOffsets: readonly [number, number][] = [
        [-0.13, -0.13],
        [0.13, -0.13],
        [-0.13, 0.13],
        [0.13, 0.13],
      ];
      const holoCluster = new THREE.Group();
      holoCluster.position.set(0, 0.27, 0);
      holoCluster.rotation.y = Math.PI / 4;
      for (const [hx, hz] of strutOffsets) {
        const vBar = new THREE.Mesh(
          reg.track(new THREE.BoxGeometry(0.026, 0.26, 0.026)),
          mats.cyanGlowMat
        );
        vBar.position.set(hx, 0, hz);
        holoCluster.add(vBar);
      }
      for (const hy of [-0.13, 0.13]) {
        for (const hz of [-0.13, 0.13]) {
          const xBar = new THREE.Mesh(
            reg.track(new THREE.BoxGeometry(0.26, 0.026, 0.026)),
            mats.cyanGlowMat
          );
          xBar.position.set(0, hy, hz);
          holoCluster.add(xBar);

          const zBar = new THREE.Mesh(
            reg.track(new THREE.BoxGeometry(0.026, 0.026, 0.26)),
            mats.cyanGlowMat
          );
          zBar.position.set(hz, hy, 0);
          holoCluster.add(zBar);
        }
      }
      const miniCore = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.075, 0)),
        mats.cyanGlowMat
      );
      holoCluster.add(miniCore);
      slateGroup.add(holoCluster);

      slateGroup.rotation.set(0.56, -0.38, 0.16);
      root.add(slateGroup);
      break;
    }

    case 'tool:inventory': {
      // Sculpted 3D Expedition Field Pack / Satchel (`pioneer_leather_gear` straps + `pioneer_coat_ivory` top flap + glowing cyan Aether vial)
      const pack = new THREE.Group();

      // Sculpted haversack main body with smooth tapered crown (apex rx,rz <= 0.010)
      const packBody = reg.loft(
        -0.28,
        0.28,
        [
          { t: 0.0, rx: 0.008, rz: 0.008 },
          { t: 0.08, rx: 0.24, rz: 0.15 },
          { t: 0.45, rx: 0.27, rz: 0.175 },
          { t: 0.82, rx: 0.25, rz: 0.16 },
          { t: 0.94, rx: 0.16, rz: 0.1 },
          { t: 1.0, rx: 0.008, rz: 0.008 },
        ],
        16,
        'pioneer_undersuit_weave',
        'pioneer_undersuit_weave',
        cm,
        2,
        true
      );
      pack.add(packBody);

      // Curved Ivory Expedition Top Flap (`pioneer_coat_ivory`) draping over upper pack
      const topFlapGeo = reg.track(
        createCurvedVisorGeometry(0.52, 0.28, 0.24, 1.35, 0.05, 10, 8, 'pioneer_coat_ivory')
      );
      const topFlap = new THREE.Mesh(topFlapGeo, cm);
      topFlap.position.set(0, 0.15, 0.15);
      topFlap.rotation.x = -0.34;
      pack.add(topFlap);

      const topDomeCap = reg.charBox(0.46, 0.09, 0.28, 'pioneer_coat_ivory', cm);
      topDomeCap.position.set(0, 0.24, 0.01);
      pack.add(topDomeCap);

      // Twin vertical leather straps (`pioneer_leather_gear`) + gleaming brass buckles
      for (const sx of [-0.13, 0.13]) {
        const strap = reg.charBox(0.058, 0.48, 0.045, 'pioneer_leather_gear', cm);
        strap.position.set(sx, -0.01, 0.17);
        pack.add(strap);

        const buckle = reg.box(0.082, 0.068, 0.052, 'brass_instrument_trim', fm);
        buckle.position.set(sx, 0.02, 0.185);
        pack.add(buckle);
      }

      // Front leather pocket + top carry handle
      const frontPouch = reg.charBox(0.34, 0.18, 0.08, 'pioneer_leather_gear', cm);
      frontPouch.position.set(0, -0.12, 0.165);
      pack.add(frontPouch);

      const handle = new THREE.Mesh(
        reg.track(
          remapGeometryToCharCell(
            new THREE.TorusGeometry(0.09, 0.022, 8, 16, Math.PI),
            'pioneer_leather_gear'
          )
        ),
        cm
      );
      handle.position.set(0, 0.28, -0.02);
      pack.add(handle);

      // Bottom rolled bedroll (`squad_cloth_banner`)
      const bedroll = reg.cyl(0.085, 0.085, 0.5, 12, 'cobalt_clean_plate', 'ivory_clean_trim', fm, false, 2);
      bedroll.rotation.z = Math.PI / 2;
      bedroll.position.set(0, -0.31, 0.02);
      pack.add(bedroll);

      // Glowing Sky-Cyan Aether Vial strapped to +X side!
      const vialGlow = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.052, 0.052, 0.26, 12)),
        mats.cyanGlowMat
      );
      vialGlow.position.set(0.295, -0.02, 0.02);
      vialGlow.rotation.z = -0.08;
      pack.add(vialGlow);

      for (const vy of [-0.14, 0.1]) {
        const vialCap = reg.cyl(0.064, 0.064, 0.04, 12, 'brass_instrument_trim', 'gold_quantum', fm, false, 2);
        vialCap.position.set(0.295 - vy * 0.08, vy, 0.02);
        vialCap.rotation.z = -0.08;
        pack.add(vialCap);
      }

      pack.rotation.set(0.14, -0.42, 0.04);
      root.add(pack);
      break;
    }

    case 'gear:zipline_harness': {
      // Brass & Cyan Zipline Sky-Trolley riding an overhead cable + leather harness grip
      const rig = new THREE.Group();

      // Diagonal high-tension overhead cable
      const cable = reg.cyl(0.018, 0.018, 0.96, 8, 'steel_ribbing', 'steel_ribbing', fm, false, 2);
      cable.rotation.z = Math.PI / 2 + 0.24;
      cable.position.set(0, 0.22, 0);
      rig.add(cable);

      // Aerodynamic trolley cowling (`endfield_ivory` + `cobalt_robotics`)
      const trolleyBody = reg.box(
        0.52,
        0.16,
        0.18,
        { py: 'endfield_ivory', pz: 'cobalt_robotics', all: 'ivory_clean_trim' },
        fm
      );
      trolleyBody.position.set(0, 0.16, 0);
      trolleyBody.rotation.z = 0.24;
      rig.add(trolleyBody);

      // Twin grooved brushed-brass sky-trolley pulley wheels
      for (const sx of [-0.15, 0.15]) {
        const wheel = new THREE.Mesh(
          reg.track(new THREE.TorusGeometry(0.085, 0.026, 8, 20)),
          mats.goldAccentMat
        );
        wheel.position.set(sx, 0.22 + sx * 0.24, 0);
        rig.add(wheel);

        const axle = reg.cyl(0.035, 0.035, 0.22, 10, 'brass_instrument_trim', 'gold_quantum', fm, false, 2);
        axle.rotation.x = Math.PI / 2;
        axle.position.set(sx, 0.22 + sx * 0.24, 0);
        rig.add(axle);
      }

      // Rear cyan Aether booster nozzle on trolley
      const thruster = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.045, 0.072, 0.14, 12)),
        mats.cyanGlowMat
      );
      thruster.rotation.z = Math.PI / 2 + 0.24;
      thruster.position.set(-0.3, 0.09, 0);
      rig.add(thruster);

      // Suspended carabiner yoke & leather handlebar
      const strut = reg.box(0.055, 0.28, 0.055, 'brass_instrument_trim', fm);
      strut.position.set(0.02, -0.04, 0);
      rig.add(strut);

      const gripBar = reg.charBox(0.38, 0.065, 0.075, 'pioneer_leather_gear', cm);
      gripBar.position.set(0.02, -0.19, 0);
      gripBar.rotation.y = 0.42;
      rig.add(gripBar);

      rig.rotation.y = -0.32;
      rig.rotation.x = 0.12;
      root.add(rig);
      break;
    }

    case 'gear:exo_boots': {
      // Sculpted Exo-Strider Rocket-Thruster Boot (`pioneer_boot_greave` + calf hydraulics + cyan jet nozzles)
      const boot = new THREE.Group();

      // Armored anatomical shin greave loft
      const greave = reg.loft(
        -0.12,
        0.34,
        [
          { t: 0.0, rx: 0.105, rz: 0.12, oz: 0.01 },
          { t: 0.35, rx: 0.125, rz: 0.14, oz: 0.02 },
          { t: 0.75, rx: 0.14, rz: 0.155, oz: 0.01 },
          { t: 0.94, rx: 0.135, rz: 0.145, oz: 0.0 },
          { t: 1.0, rx: 0.01, rz: 0.01, oz: 0.0 },
        ],
        16,
        'pioneer_boot_greave',
        'pioneer_leather_gear',
        cm,
        2,
        true
      );
      boot.add(greave);

      // Front knee/shin armor plate (`pioneer_coat_ivory`)
      const shinPlate = new THREE.Mesh(
        reg.track(createCurvedVisorGeometry(0.19, 0.28, 0.16, 1.2, 0.02, 8, 8, 'pioneer_coat_ivory')),
        cm
      );
      shinPlate.position.set(0, 0.15, 0.145);
      boot.add(shinPlate);

      // Leather ankle cuff + armored foot vamp + lugged carbon sole
      const ankle = reg.charBox(0.22, 0.11, 0.25, 'pioneer_leather_gear', cm);
      ankle.position.set(0, -0.14, 0.03);
      boot.add(ankle);

      const vamp = reg.loft(
        -0.24,
        -0.08,
        [
          { t: 0.0, rx: 0.13, rz: 0.24, oz: 0.11 },
          { t: 0.65, rx: 0.115, rz: 0.21, oz: 0.1 },
          { t: 0.92, rx: 0.08, rz: 0.14, oz: 0.07 },
          { t: 1.0, rx: 0.008, rz: 0.008, oz: 0.06 },
        ],
        14,
        'pioneer_boot_greave',
        'pioneer_boot_greave',
        cm,
        2,
        true
      );
      boot.add(vamp);

      const sole = reg.box(0.26, 0.065, 0.48, 'highvolt_carbon', fm);
      sole.position.set(0, -0.26, 0.11);
      boot.add(sole);

      // External brass hydraulic calf struts + twin rear Sky-Cyan Exo-Thruster Nozzles!
      for (const sx of [-0.135, 0.135]) {
        const piston = reg.cyl(0.022, 0.022, 0.34, 8, 'brass_instrument_trim', 'gold_quantum', fm, false, 2);
        piston.position.set(sx, 0.06, -0.04);
        boot.add(piston);
      }

      for (const sx of [-0.075, 0.075]) {
        const pod = reg.box(0.09, 0.18, 0.11, 'cobalt_robotics', fm);
        pod.position.set(sx, 0.04, -0.16);
        pod.rotation.x = 0.22;
        boot.add(pod);

        const flame = new THREE.Mesh(
          reg.track(new THREE.ConeGeometry(0.048, 0.16, 10)),
          mats.cyanGlowMat
        );
        flame.rotation.x = Math.PI - 0.22;
        flame.position.set(sx, -0.09, -0.19);
        boot.add(flame);
      }

      boot.rotation.set(0.14, 0.78, -0.1);
      root.add(boot);
      break;
    }

    case 'gear:build_drone_mk2': {
      // Sculpted Swarm Build Drone Mk.II (`drone_aero_carbon` quad-rotor + `ada_ceramic_shell` carapace + OLED face)
      const drone = new THREE.Group();

      // Smooth ovoid central pod with clean tapered crown
      const pod = reg.loft(
        -0.13,
        0.16,
        [
          { t: 0.0, rx: 0.008, rz: 0.008 },
          { t: 0.15, rx: 0.18, rz: 0.21 },
          { t: 0.52, rx: 0.23, rz: 0.27 },
          { t: 0.84, rx: 0.16, rz: 0.19 },
          { t: 0.96, rx: 0.06, rz: 0.07 },
          { t: 1.0, rx: 0.006, rz: 0.006 },
        ],
        16,
        'ada_ceramic_shell',
        'ada_ceramic_shell',
        cm,
        2,
        true
      );
      drone.add(pod);

      // Curved front OLED visor (`ada_oled_face`)
      const visor = new THREE.Mesh(
        reg.track(createCurvedVisorGeometry(0.28, 0.13, 0.22, 1.35, 0.025, 10, 8, 'ada_oled_face')),
        mats.charVisorMat
      );
      visor.position.set(0, 0.02, 0.245);
      drone.add(visor);

      // 4 swept X-wing carbon rotor arms + ducted shrouds + glowing cyan spin discs
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const arm = reg.charBox(0.32, 0.042, 0.065, 'drone_aero_carbon', cm);
          arm.position.set(sx * 0.26, 0.03, sz * 0.24);
          arm.rotation.y = sx * sz * -0.72;
          drone.add(arm);

          const ductGeo = reg.track(
            remapGeometryToCharCell(new THREE.CylinderGeometry(0.155, 0.155, 0.068, 16, 1, true), 'drone_aero_carbon')
          );
          const duct = new THREE.Mesh(ductGeo, mats.charDoubleMat);
          duct.position.set(sx * 0.39, 0.045, sz * 0.36);
          drone.add(duct);

          const rotorBlur = new THREE.Mesh(
            reg.track(new THREE.CylinderGeometry(0.135, 0.135, 0.014, 14)),
            mats.cyanGlowMat
          );
          rotorBlur.position.set(sx * 0.39, 0.05, sz * 0.36);
          drone.add(rotorBlur);
        }
      }

      // Underslung articulated brass/cyan weld laser emitter
      const weldMount = reg.cyl(0.05, 0.065, 0.12, 10, 'brass_instrument_trim', 'gold_quantum', fm, false, 2);
      weldMount.position.set(0, -0.16, 0.06);
      weldMount.rotation.x = 0.35;
      drone.add(weldMount);

      const weldTip = new THREE.Mesh(
        reg.track(new THREE.SphereGeometry(0.045, 8, 8)),
        mats.cyanGlowMat
      );
      weldTip.position.set(0, -0.22, 0.09);
      drone.add(weldTip);

      drone.rotation.set(0.38, -0.42, 0.08);
      root.add(drone);
      break;
    }

    case 'gear:arc_carbine': {
      // Overclocked `carbine_weapon_housing` Chain-Lightning Rifle angled at 36 deg
      const rifle = new THREE.Group();

      const receiver = reg.charBox(0.66, 0.17, 0.13, 'carbine_weapon_housing', cm);
      rifle.add(receiver);

      const upperShroud = reg.charBox(0.46, 0.08, 0.145, 'pioneer_coat_ivory', cm);
      upperShroud.position.set(0.02, 0.09, 0);
      rifle.add(upperShroud);

      const buttstock = reg.charBox(0.32, 0.16, 0.11, 'carbine_weapon_housing', cm);
      buttstock.position.set(-0.45, -0.035, 0);
      buttstock.rotation.z = 0.1;
      rifle.add(buttstock);

      const grip = reg.charBox(0.1, 0.22, 0.095, 'pioneer_leather_gear', cm);
      grip.position.set(-0.14, -0.16, 0);
      grip.rotation.z = 0.35;
      rifle.add(grip);

      // Underbarrel glowing cyan power_cell magazine
      const mag = new THREE.Mesh(
        reg.track(new THREE.CylinderGeometry(0.052, 0.052, 0.24, 12)),
        mats.cyanGlowMat
      );
      mag.rotation.z = 0.24;
      mag.position.set(0.12, -0.14, 0);
      rifle.add(mag);

      // Reflex holographic sight
      const sightFrame = reg.box(0.16, 0.09, 0.09, 'brass_instrument_trim', fm);
      sightFrame.position.set(-0.04, 0.165, 0);
      rifle.add(sightFrame);

      // Twin elongated split railgun barrels + copper Tesla induction rings + arc filaments
      for (const sy of [-0.048, 0.048]) {
        const rail = reg.charBox(0.54, 0.048, 0.085, 'carbine_weapon_housing', cm);
        rail.position.set(0.56, sy + 0.02, 0);
        rifle.add(rail);
      }

      for (const rx of [0.38, 0.54, 0.7]) {
        const coil = reg.cyl(0.082, 0.082, 0.045, 12, 'copper_coils', 'gold_quantum', fm, false, 2);
        coil.rotation.z = Math.PI / 2;
        coil.position.set(rx, 0.02, 0);
        rifle.add(coil);
      }

      const arcCore = new THREE.Mesh(
        reg.track(new THREE.BoxGeometry(0.52, 0.032, 0.036)),
        mats.cyanGlowMat
      );
      arcCore.position.set(0.58, 0.02, 0);
      rifle.add(arcCore);

      const muzzleSpark = new THREE.Mesh(
        reg.track(new THREE.OctahedronGeometry(0.068, 0)),
        mats.coralGlowMat
      );
      muzzleSpark.position.set(0.86, 0.02, 0);
      rifle.add(muzzleSpark);

      rifle.rotation.z = THREE.MathUtils.degToRad(36);
      rifle.rotation.y = -0.28;
      rifle.rotation.x = 0.12;
      root.add(rifle);
      break;
    }
  }

  return root;
}

// ============================================================================
// Camera Auto-Fitter (`78%` Crisp Slot Fill) & Tactile 2D Bezel Compositor
// ============================================================================

const _tmpBox = new THREE.Box3();
const _tmpSphere = new THREE.Sphere();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _corner = new THREE.Vector3();
const _delta = new THREE.Vector3();

/**
 * Positions the 28-deg telephoto isometric camera along `viewDirToCamera` so the object's
 * projected 2D silhouette is optically centered and fills exactly `78%` of the slot.
 */
function fitCameraToObject(
  camera: THREE.PerspectiveCamera,
  group: THREE.Object3D,
  viewDirToCamera: THREE.Vector3
): void {
  group.updateMatrixWorld(true);
  _tmpBox.setFromObject(group);
  if (_tmpBox.isEmpty()) {
    camera.position.set(2, 2, 2);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    return;
  }

  _tmpBox.getBoundingSphere(_tmpSphere);
  const center = _tmpSphere.center.clone();

  const outDir = viewDirToCamera.clone().normalize();
  _camRight.crossVectors(_worldUp, outDir).normalize();
  _camUp.crossVectors(outDir, _camRight).normalize();

  // Sample all child mesh world-space bounding-box corners for exact 2D optical bounds
  const samplePoints: THREE.Vector3[] = [];
  group.traverse((child) => {
    const asMesh = child as THREE.Mesh | THREE.LineSegments;
    const geo = asMesh.geometry as THREE.BufferGeometry | undefined;
    if (!geo) return;
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox;
    if (!bb || bb.isEmpty()) return;
    for (let ix = 0; ix <= 1; ix++) {
      for (let iy = 0; iy <= 1; iy++) {
        for (let iz = 0; iz <= 1; iz++) {
          _corner
            .set(
              ix === 0 ? bb.min.x : bb.max.x,
              iy === 0 ? bb.min.y : bb.max.y,
              iz === 0 ? bb.min.z : bb.max.z
            )
            .applyMatrix4(child.matrixWorld);
          samplePoints.push(_corner.clone());
        }
      }
    }
  });

  if (samplePoints.length === 0) {
    const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    const dist = Math.max(0.5, _tmpSphere.radius / (SLOT_FILL_RATIO * halfTan));
    camera.position.copy(center).addScaledVector(outDir, dist);
    camera.lookAt(center);
    camera.near = Math.max(0.01, dist - _tmpSphere.radius * 2.5);
    camera.far = dist + _tmpSphere.radius * 4.0;
    camera.updateProjectionMatrix();
    return;
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of samplePoints) {
    _delta.subVectors(p, center);
    const px = _delta.dot(_camRight);
    const py = _delta.dot(_camUp);
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  // Optically center projected silhouette in both X and Y
  center.addScaledVector(_camRight, 0.5 * (minX + maxX));
  center.addScaledVector(_camUp, 0.5 * (minY + maxY));

  const halfTan = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  const targetHalfTan = SLOT_FILL_RATIO * halfTan;

  let requiredDist = Math.max(0.35, _tmpSphere.radius * 1.65);
  for (const p of samplePoints) {
    _delta.subVectors(p, center);
    const ax = Math.abs(_delta.dot(_camRight));
    const ay = Math.abs(_delta.dot(_camUp));
    const oz = _delta.dot(outDir);
    const needed = oz + Math.max(ax, ay) / targetHalfTan;
    if (needed > requiredDist) requiredDist = needed;
  }

  camera.position.copy(center).addScaledVector(outDir, requiredDist);
  camera.lookAt(center);
  camera.near = Math.max(0.02, requiredDist - _tmpSphere.radius * 2.6);
  camera.far = requiredDist + _tmpSphere.radius * 4.2;
  camera.updateProjectionMatrix();
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function createMicroGrainCanvas(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      // Subtle diagonal brushed-metal micro-grain + cast-iron speckle
      const streak = (((x + y) * 19 + ((x - y) & 7) * 11) & 15) - 7;
      const hash = (((i * 2654435761) >>> 24) & 15) - 7;
      const lum = Math.max(0, Math.min(255, 134 + streak * 3 + hash * 2));
      d[i * 4] = lum;
      d[i * 4 + 1] = Math.max(0, lum - 2);
      d[i * 4 + 2] = Math.max(0, lum - 5);
      d[i * 4 + 3] = 17;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Paints the signature Factorio-style dark-iron slot card interior:
 * - Lifted gunmetal gradient (`#292f3a` -> `#171a21`)
 * - Subtle diagonal brushed-metal micro-grain
 * - Warmer, brighter category-tinted radial backlight so dark oiled-iron silhouettes pop cleanly
 */
function paintFactorioSlotCardInterior(
  ctx: CanvasRenderingContext2D,
  size: number,
  ar: number,
  ag: number,
  ab: number,
  grainCanvas: HTMLCanvasElement,
  boostBacklight = false
): void {
  // 1. Lifted dark gunmetal gradient (#363e4e -> #161920)
  const gunmetal = ctx.createLinearGradient(0, 0, 0, size);
  gunmetal.addColorStop(0.0, boostBacklight ? '#384152' : '#292f3a');
  gunmetal.addColorStop(0.55, boostBacklight ? '#28303e' : '#1f242d');
  gunmetal.addColorStop(1.0, '#161920');
  ctx.fillStyle = gunmetal;
  ctx.fillRect(0, 0, size, size);

  // 2. Subtle diagonal brushed-metal micro-grain
  ctx.drawImage(grainCanvas, 0, 0, size, size);

  // 3. Warmer, brighter category radial backlight + gentle corner vignette
  const glow = ctx.createRadialGradient(
    size * 0.5,
    size * 0.48,
    size * 0.08,
    size * 0.5,
    size * 0.5,
    size * 0.66
  );
  glow.addColorStop(0.0, `rgba(${ar}, ${ag}, ${ab}, ${boostBacklight ? 0.54 : 0.36})`);
  glow.addColorStop(0.52, `rgba(255, 220, 160, ${boostBacklight ? 0.22 : 0.12})`);
  glow.addColorStop(1.0, 'rgba(8, 10, 14, 0.36)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
}

/**
 * Paints a softened Factorio-style dark-iron & warm brass edge detail so quickbelt slots
 * read as a single bold riveted steel socket rather than a box-inside-a-box double frame.
 */
function paintFactorioSlotCardFrame(
  ctx: CanvasRenderingContext2D,
  size: number,
  ar: number,
  ag: number,
  ab: number
): void {
  // 1. Softened 1px outer seam (blends seamlessly into recessed #131519 socket well)
  drawRoundedRectPath(ctx, 0.75, 0.75, size - 1.5, size - 1.5, 9.5);
  ctx.strokeStyle = 'rgba(8, 10, 13, 0.44)';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  // 2. Subtle hairline inner specular sheen
  drawRoundedRectPath(ctx, 1.8, 1.8, size - 3.6, size - 3.6, 8.8);
  const bezelGrad = ctx.createLinearGradient(0, 0, size, size);
  bezelGrad.addColorStop(0.0, 'rgba(245, 208, 142, 0.17)');
  bezelGrad.addColorStop(0.45, 'rgba(217, 149, 48, 0.09)');
  bezelGrad.addColorStop(1.0, `rgba(${ar}, ${ag}, ${ab}, 0.22)`);
  ctx.strokeStyle = bezelGrad;
  ctx.lineWidth = 0.9;
  ctx.stroke();

  // 3. Subtle machined corner rivets
  const inset = 7.5;
  const rivets: ReadonlyArray<readonly [number, number]> = [
    [inset, inset],
    [size - inset, inset],
    [inset, size - inset],
    [size - inset, size - inset],
  ];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry + 0.5, 1.55, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(5, 6, 8, 0.65)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(rx, ry, 1.15, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(222, 184, 120, 0.36)';
    ctx.fill();
  }

  // 4. Subtle bottom category accent bar tick
  ctx.beginPath();
  ctx.moveTo(size * 0.32, size - 2.2);
  ctx.lineTo(size * 0.68, size - 2.2);
  ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.52)`;
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function getFactorioIconsAtlasImage(): {
  source: CanvasImageSource;
  width: number;
  height: number;
} | null {
  const worldTex = getWorldTextures();
  const tex = worldTex.factorioIconsAtlas;
  if (!tex || !tex.image) return null;
  const img = tex.image as {
    width?: number;
    height?: number;
    naturalWidth?: number;
    naturalHeight?: number;
    complete?: boolean;
  };
  if (img.complete === false) return null;
  const width = img.naturalWidth ?? img.width ?? 0;
  const height = img.naturalHeight ?? img.height ?? width;
  if (width < 512 || height < 512) return null;
  return {
    source: tex.image as CanvasImageSource,
    width,
    height,
  };
}

/**
 * Bakes all 34 Factorio 2D painted inventory, tool, gear & machine icons at 128x128
 * directly from their 256x256 cells in `factorioIconsAtlas.image` (`1536x1536` 6x6 RGBA PNG).
 */
function bakeFromFactorioIconsAtlas(
  atlasSource: CanvasImageSource,
  atlasWidth: number,
  atlasHeight: number
): boolean {
  if (typeof document === 'undefined') return false;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = ICON_SIZE;
  outCanvas.height = ICON_SIZE;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return false;

  const grainCanvas = createMicroGrainCanvas(ICON_SIZE);
  const cellW = Math.floor(atlasWidth / 6);
  const cellH = Math.floor(atlasHeight / 6);
  const drawSize = Math.round(ICON_SIZE * FACTORIO_ICON_FILL_RATIO);
  const drawOffset = Math.round((ICON_SIZE - drawSize) * 0.5);

  let bakedCount = 0;

  for (const id of getAllThumbnailIds()) {
    const cell = FACTORIO_ICON_CELLS[id];
    if (!cell) continue;

    const theme = getThumbnailTheme(id);
    const [ar, ag, ab] = parseHexRgb(theme.accentHex);
    const needsDarkLift = DARK_ICON_LIFT_IDS.has(id);

    outCtx.clearRect(0, 0, ICON_SIZE, ICON_SIZE);
    outCtx.save();
    drawRoundedRectPath(outCtx, 0.5, 0.5, ICON_SIZE - 1, ICON_SIZE - 1, 9.5);
    outCtx.clip();

    paintFactorioSlotCardInterior(
      outCtx,
      ICON_SIZE,
      ar,
      ag,
      ab,
      grainCanvas,
      needsDarkLift
    );

    // Draw crisp 256x256 studio-painted RGBA icon centered (~92% fill) with tactile contact drop shadow
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    outCtx.shadowBlur = 5;
    outCtx.shadowOffsetX = 0;
    outCtx.shadowOffsetY = 3;

    const isBuildingIcon = id.startsWith('building:');
    const filterCss = needsDarkLift
      ? 'brightness(1.38) contrast(1.15) saturate(1.14)'
      : isBuildingIcon
        ? 'brightness(1.20) contrast(1.09) saturate(1.06)'
        : '';
    if (filterCss && 'filter' in outCtx) {
      try {
        outCtx.filter = filterCss;
      } catch {
        // Safe no-op if 2D canvas filter is unsupported
      }
    }

    outCtx.drawImage(
      atlasSource,
      cell.col * cellW,
      cell.row * cellH,
      cellW,
      cellH,
      drawOffset,
      drawOffset,
      drawSize,
      drawSize
    );

    if (filterCss && 'filter' in outCtx) {
      try {
        outCtx.filter = 'none';
      } catch {
        // Safe no-op if 2D canvas filter is unsupported
      }
    }

    outCtx.shadowColor = 'transparent';
    outCtx.shadowBlur = 0;
    outCtx.shadowOffsetX = 0;
    outCtx.shadowOffsetY = 0;
    outCtx.restore();

    paintFactorioSlotCardFrame(outCtx, ICON_SIZE, ar, ag, ab);

    thumbnailCache.set(id, outCanvas.toDataURL('image/png'));
    bakedCount++;
  }

  return bakedCount > 0;
}

/**
 * Live-updates all mounted `img[data-thumb-id]` (and legacy `img.tex-slot-img`) elements in the DOM.
 */
function refreshMountedThumbnailImages(previousUrls?: ReadonlyMap<string, ThumbnailId>): void {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') {
    return;
  }

  const taggedImgs = document.querySelectorAll<HTMLImageElement>('img[data-thumb-id]');
  for (const img of taggedImgs) {
    const id = img.getAttribute('data-thumb-id') as ThumbnailId | null;
    if (!id) continue;
    const updated = thumbnailCache.get(id);
    if (updated && img.getAttribute('src') !== updated) {
      img.src = updated;
    }
  }

  if (previousUrls && previousUrls.size > 0) {
    const legacyImgs = document.querySelectorAll<HTMLImageElement>('img.tex-slot-img:not([data-thumb-id])');
    for (const img of legacyImgs) {
      const curSrc = img.getAttribute('src');
      if (!curSrc) continue;
      const matchedId = previousUrls.get(curSrc);
      if (matchedId) {
        const updated = thumbnailCache.get(matchedId);
        if (updated && updated !== curSrc) {
          img.src = updated;
        }
      }
    }
  }
}

/**
 * Flips WebGL pixels vertically onto a 128x128 2D canvas and frames the 3D fallback portrait
 * inside the Factorio dark-iron & warm brass slot card.
 */
function compositeWebGLPixelsToDataUrl(
  id: ThumbnailId,
  pixelBuf: Uint8Array,
  size: number,
  theme: ThumbnailVisualTheme,
  outCanvas: HTMLCanvasElement,
  outCtx: CanvasRenderingContext2D,
  modelCanvas: HTMLCanvasElement,
  modelCtx: CanvasRenderingContext2D,
  modelImgData: ImageData,
  grainCanvas: HTMLCanvasElement
): string {
  const dst = modelImgData.data;
  const rowBytes = size * 4;

  // Flip Y (WebGL bottom-up -> 2D Canvas top-down) and unpremultiply semi-transparent edges
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * rowBytes;
    const dstRow = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      const a = pixelBuf[srcRow + x + 3];
      if (a === 0) {
        dst[dstRow + x] = 0;
        dst[dstRow + x + 1] = 0;
        dst[dstRow + x + 2] = 0;
        dst[dstRow + x + 3] = 0;
      } else if (a < 255) {
        const inv = 255 / a;
        dst[dstRow + x] = Math.min(255, Math.round(pixelBuf[srcRow + x] * inv));
        dst[dstRow + x + 1] = Math.min(255, Math.round(pixelBuf[srcRow + x + 1] * inv));
        dst[dstRow + x + 2] = Math.min(255, Math.round(pixelBuf[srcRow + x + 2] * inv));
        dst[dstRow + x + 3] = a;
      } else {
        dst[dstRow + x] = pixelBuf[srcRow + x];
        dst[dstRow + x + 1] = pixelBuf[srcRow + x + 1];
        dst[dstRow + x + 2] = pixelBuf[srcRow + x + 2];
        dst[dstRow + x + 3] = 255;
      }
    }
  }
  modelCtx.putImageData(modelImgData, 0, 0);

  const [ar, ag, ab] = parseHexRgb(theme.accentHex);
  const needsDarkLift = DARK_ICON_LIFT_IDS.has(id);

  outCtx.clearRect(0, 0, size, size);
  outCtx.save();
  drawRoundedRectPath(outCtx, 0.5, 0.5, size - 1, size - 1, 9.5);
  outCtx.clip();

  paintFactorioSlotCardInterior(outCtx, size, ar, ag, ab, grainCanvas, needsDarkLift);

  outCtx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  outCtx.shadowBlur = 5;
  outCtx.shadowOffsetX = 0;
  outCtx.shadowOffsetY = 3;

  if (needsDarkLift && 'filter' in outCtx) {
    try {
      outCtx.filter = 'brightness(1.26) contrast(1.12) saturate(1.10)';
    } catch {
      // Safe no-op if 2D canvas filter is unsupported
    }
  }

  outCtx.drawImage(modelCanvas, 0, 0);

  if (needsDarkLift && 'filter' in outCtx) {
    try {
      outCtx.filter = 'none';
    } catch {
      // Safe no-op if 2D canvas filter is unsupported
    }
  }

  outCtx.shadowColor = 'transparent';
  outCtx.shadowBlur = 0;
  outCtx.shadowOffsetY = 0;

  outCtx.restore();

  paintFactorioSlotCardFrame(outCtx, size, ar, ag, ab);

  return outCanvas.toDataURL('image/png');
}

/**
 * Full 3D PBR Isometric Studio Bakery fallback using offscreen `THREE.WebGLRenderTarget(128, 128)`.
 */
function bakeWithWebGLRenderer(renderer: THREE.WebGLRenderer): boolean {
  if (typeof document === 'undefined') return false;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = ICON_SIZE;
  outCanvas.height = ICON_SIZE;
  const outCtx = outCanvas.getContext('2d');

  const modelCanvas = document.createElement('canvas');
  modelCanvas.width = ICON_SIZE;
  modelCanvas.height = ICON_SIZE;
  const modelCtx = modelCanvas.getContext('2d');

  if (!outCtx || !modelCtx) return false;

  const modelImgData = modelCtx.createImageData(ICON_SIZE, ICON_SIZE);
  const grainCanvas = createMicroGrainCanvas(ICON_SIZE);
  const pixelBuf = new Uint8Array(ICON_SIZE * ICON_SIZE * 4);

  // Save caller WebGLRenderer state so live world rendering is 100% undisturbed
  const prevTarget = renderer.getRenderTarget();
  const prevClearColor = renderer.getClearColor(new THREE.Color());
  const prevClearAlpha = renderer.getClearAlpha();
  const prevAutoClear = renderer.autoClear;
  const prevToneMapping = renderer.toneMapping;
  const prevExposure = renderer.toneMappingExposure;
  const prevShadows = renderer.shadowMap.enabled;

  const renderTarget = new THREE.WebGLRenderTarget(ICON_SIZE, ICON_SIZE, {
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    stencilBuffer: false,
    colorSpace: THREE.SRGBColorSpace,
  });

  // Dedicated Miniature Three-Point Studio Scene
  const scene = new THREE.Scene();
  const hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.92);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(0xfff4dc, 1.88);
  keyLight.position.set(4.2, 6.4, 4.8);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xfde68a, 1.15);
  rimLight.position.set(-5.0, 3.8, -4.4);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0xfbbf24, 0.74);
  fillLight.position.set(-3.6, -1.8, 4.6);
  scene.add(fillLight);

  const camera = new THREE.PerspectiveCamera(STUDIO_FOV_DEG, 1, 0.02, 50);
  const isoBuildingView = new THREE.Vector3(0.68, 0.74, 0.82).normalize();
  const isoItemView = new THREE.Vector3(0.64, 0.68, 0.84).normalize();
  const rpgEquipView = new THREE.Vector3(0.3, 0.34, 0.92).normalize();

  const mats = createBakeryMaterials();
  const itemAssets = createBespokeItemAssets();
  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const reg = createGeoRegistry(disposableGeos);

  const previousUrls = new Map<string, ThumbnailId>();
  for (const [k, v] of thumbnailCache.entries()) {
    previousUrls.set(v, k);
  }

  try {
    renderer.shadowMap.enabled = false;
    renderer.autoClear = true;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(renderTarget);

    for (const id of getAllThumbnailIds()) {
      let subject: THREE.Group;
      let viewDir: THREE.Vector3;

      if (id.startsWith('item:')) {
        const itemId = id.slice(5) as ItemId;
        subject = buildItemPortraitGroup(itemId, itemAssets, mats, reg, disposableMats);
        viewDir = isoItemView;
      } else if (id.startsWith('building:')) {
        const bType = id.slice(9) as BuildingType;
        subject = buildBuildingPortraitGroup(bType, mats, reg);
        viewDir = isoBuildingView;
      } else {
        subject = buildToolOrGearPortraitGroup(
          id as ToolThumbnailId | `gear:${GearId}`,
          mats,
          reg
        );
        viewDir = rpgEquipView;
      }

      scene.add(subject);
      fitCameraToObject(camera, subject, viewDir);

      renderer.clear(true, true, false);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(renderTarget, 0, 0, ICON_SIZE, ICON_SIZE, pixelBuf);

      scene.remove(subject);

      const url = compositeWebGLPixelsToDataUrl(
        id,
        pixelBuf,
        ICON_SIZE,
        getThumbnailTheme(id),
        outCanvas,
        outCtx,
        modelCanvas,
        modelCtx,
        modelImgData,
        grainCanvas
      );
      thumbnailCache.set(id, url);
    }

    thumbnailsBaked = true;
    bakedWithWebGL = true;
    bakedWithLoadedAtlases = mats.usedRealAtlases;
    bakeRevision++;
    refreshMountedThumbnailImages(previousUrls);

    return true;
  } finally {
    // Restore caller WebGLRenderer state
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClearColor, prevClearAlpha);
    renderer.autoClear = prevAutoClear;
    renderer.toneMapping = prevToneMapping;
    renderer.toneMappingExposure = prevExposure;
    renderer.shadowMap.enabled = prevShadows;

    // Cleanly dispose temporary render target, geometries, and materials
    renderTarget.dispose();
    for (const geo of disposableGeos) {
      geo.dispose();
    }
    for (const mat of disposableMats) {
      mat.dispose();
    }
    for (const itemId of ALL_ITEM_IDS) {
      itemAssets[itemId].geometry.dispose();
      itemAssets[itemId].material.dispose();
    }
    mats.dispose();
  }
}

// ============================================================================
// Rich Shaded 2D Canvas & Headless PNG Fallbacks (For Unit Tests Without WebGL)
// ============================================================================

let crcTableCache: Uint32Array | null = null;

function getCrc32Table(): Uint32Array {
  if (crcTableCache) return crcTableCache;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crcTableCache = table;
  return table;
}

function computeCrc32(bytes: Uint8Array, start: number, len: number): number {
  const table = getCrc32Table();
  let c = 0xffffffff;
  for (let i = start; i < start + len; i++) {
    c = table[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodeUncompressedPngDataUrl(width: number, height: number, rgba: Uint8Array): string {
  const rowRaw = 1 + width * 4;
  const rawLen = height * rowRaw;
  const idatLen = 2 + 5 + rawLen + 4; // zlib header + stored block header + scanlines + adler32
  const totalLen = 8 + (12 + 13) + (12 + idatLen) + 12;
  const out = new Uint8Array(totalLen);
  let p = 0;

  const writeU32BE = (v: number): void => {
    out[p++] = (v >>> 24) & 0xff;
    out[p++] = (v >>> 16) & 0xff;
    out[p++] = (v >>> 8) & 0xff;
    out[p++] = v & 0xff;
  };

  const writeAscii4 = (s: string): void => {
    out[p++] = s.charCodeAt(0);
    out[p++] = s.charCodeAt(1);
    out[p++] = s.charCodeAt(2);
    out[p++] = s.charCodeAt(3);
  };

  // PNG Signature
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (const b of sig) out[p++] = b;

  // IHDR
  writeU32BE(13);
  const ihdrStart = p;
  writeAscii4('IHDR');
  writeU32BE(width);
  writeU32BE(height);
  out[p++] = 8; // 8-bit
  out[p++] = 6; // RGBA
  out[p++] = 0;
  out[p++] = 0;
  out[p++] = 0;
  writeU32BE(computeCrc32(out, ihdrStart, 17));

  // IDAT
  writeU32BE(idatLen);
  const idatStart = p;
  writeAscii4('IDAT');
  out[p++] = 0x78;
  out[p++] = 0x01;
  out[p++] = 0x01; // final uncompressed block
  out[p++] = rawLen & 0xff;
  out[p++] = (rawLen >>> 8) & 0xff;
  const nlen = ~rawLen & 0xffff;
  out[p++] = nlen & 0xff;
  out[p++] = (nlen >>> 8) & 0xff;

  let s1 = 1;
  let s2 = 0;
  for (let y = 0; y < height; y++) {
    out[p++] = 0; // filter = None
    s2 = (s2 + s1) % 65521;
    const rowOff = y * width * 4;
    for (let i = 0; i < width * 4; i++) {
      const v = rgba[rowOff + i];
      out[p++] = v;
      s1 = (s1 + v) % 65521;
      s2 = (s2 + s1) % 65521;
    }
  }
  writeU32BE(((s2 << 16) | s1) >>> 0);
  writeU32BE(computeCrc32(out, idatStart, 4 + idatLen));

  // IEND
  writeU32BE(0);
  const iendStart = p;
  writeAscii4('IEND');
  writeU32BE(computeCrc32(out, iendStart, 4));

  let bin = '';
  for (let i = 0; i < out.length; i++) {
    bin += String.fromCharCode(out[i]);
  }
  return `data:image/png;base64,${btoa(bin)}`;
}

function synthesize2DCanvasFallback(
  id: ThumbnailId,
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  grainCanvas: HTMLCanvasElement
): string {
  const s = ICON_SIZE;
  const theme = getThumbnailTheme(id);
  const [ar, ag, ab] = parseHexRgb(theme.accentHex);
  const [sr, sg, sb] = parseHexRgb(theme.secondaryHex);

  ctx.clearRect(0, 0, s, s);
  ctx.save();
  drawRoundedRectPath(ctx, 1, 1, s - 2, s - 2, 10.5);
  ctx.clip();

  paintFactorioSlotCardInterior(ctx, s, ar, ag, ab, grainCanvas);

  // Shaded 3-face isometric prism/silhouette in center with drop shadow
  const cx = s * 0.5;
  const cy = s * 0.54;
  const rx = theme.silhouetteKind === 'obelisk' ? 24 : 34;
  const ry = 18;
  const h = theme.silhouetteKind === 'obelisk' ? 42 : theme.silhouetteKind === 'logistics' ? 18 : 30;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 3;

  // Top sunlit face
  ctx.beginPath();
  ctx.moveTo(cx, cy - h - ry);
  ctx.lineTo(cx + rx, cy - h);
  ctx.lineTo(cx, cy - h + ry);
  ctx.lineTo(cx - rx, cy - h);
  ctx.closePath();
  ctx.fillStyle = `rgb(${Math.min(255, ar + 38)}, ${Math.min(255, ag + 38)}, ${Math.min(255, ab + 38)})`;
  ctx.fill();

  // Left rim-lit face
  ctx.beginPath();
  ctx.moveTo(cx - rx, cy - h);
  ctx.lineTo(cx, cy - h + ry);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
  ctx.fillStyle = `rgb(${ar}, ${ag}, ${ab})`;
  ctx.fill();

  // Right shadowed secondary face
  ctx.beginPath();
  ctx.moveTo(cx + rx, cy - h);
  ctx.lineTo(cx, cy - h + ry);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx + rx, cy);
  ctx.closePath();
  ctx.fillStyle = `rgb(${Math.max(18, Math.round((ar + sr) * 0.42))}, ${Math.max(20, Math.round((ag + sg) * 0.42))}, ${Math.max(24, Math.round((ab + sb) * 0.42))})`;
  ctx.fill();

  ctx.restore();
  ctx.restore();

  paintFactorioSlotCardFrame(ctx, s, ar, ag, ab);

  return canvas.toDataURL('image/png');
}

function synthesizeHeadlessSoftwarePng(id: ThumbnailId): string {
  const size = 32;
  const rgba = new Uint8Array(size * size * 4);
  const theme = getThumbnailTheme(id);
  const [ar, ag, ab] = parseHexRgb(theme.accentHex);
  const [sr, sg, sb] = parseHexRgb(theme.secondaryHex);

  let idHash = 2166136261;
  for (let i = 0; i < id.length; i++) {
    idHash = Math.imul(idHash ^ id.charCodeAt(i), 16777619) >>> 0;
  }
  const heightBias = 6 + (idHash % 5);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - 15.5;
      const dy = y - 16.5;
      const edgeDist = Math.max(Math.abs(x - 15.5), Math.abs(y - 15.5));

      if (edgeDist > 14.5) {
        rgba[idx + 3] = 0;
        continue;
      }

      if (edgeDist > 13.2) {
        // Division-colored bezel rim
        rgba[idx] = ar;
        rgba[idx + 1] = ag;
        rgba[idx + 2] = ab;
        rgba[idx + 3] = 210;
        continue;
      }

      // Isometric 3D prism silhouette with 3 shaded faces + micro-grain
      const grain = (((x * 37 + y * 91 + idHash) & 15) - 7) * 2;
      const isoW = Math.abs(dx) * 0.55;
      const inBody = Math.abs(dx) <= 9.5 && dy >= -heightBias + isoW && dy <= 7.5 - isoW * 0.6;
      const inTop = Math.abs(dx) + Math.abs(dy + heightBias - 1.5) * 1.7 <= 9.5;

      if (inTop) {
        rgba[idx] = Math.min(255, Math.max(0, ar + 42 + grain));
        rgba[idx + 1] = Math.min(255, Math.max(0, ag + 42 + grain));
        rgba[idx + 2] = Math.min(255, Math.max(0, ab + 42 + grain));
        rgba[idx + 3] = 255;
      } else if (inBody) {
        const shade = dx < 0 ? 0.92 : 0.62;
        rgba[idx] = Math.min(255, Math.max(0, Math.round((ar * shade + sr * (1 - shade)) + grain)));
        rgba[idx + 1] = Math.min(255, Math.max(0, Math.round((ag * shade + sg * (1 - shade)) + grain)));
        rgba[idx + 2] = Math.min(255, Math.max(0, Math.round((ab * shade + sb * (1 - shade)) + grain)));
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 22;
        rgba[idx + 1] = 24;
        rgba[idx + 2] = 29;
        rgba[idx + 3] = 238;
      }
    }
  }

  return encodeUncompressedPngDataUrl(size, size, rgba);
}

function bakeFallbackThumbnails(): void {
  const canDom = typeof document !== 'undefined';
  const canvas = canDom ? document.createElement('canvas') : null;
  if (canvas) {
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
  }
  const ctx = canvas ? canvas.getContext('2d') : null;
  const grain = canvas && ctx ? createMicroGrainCanvas(ICON_SIZE) : null;

  for (const id of getAllThumbnailIds()) {
    const url =
      canvas && ctx && grain
        ? synthesize2DCanvasFallback(id, ctx, canvas, grain)
        : synthesizeHeadlessSoftwarePng(id);
    thumbnailCache.set(id, url);
  }

  thumbnailsBaked = true;
  bakeRevision++;
  refreshMountedThumbnailImages();
}

function ensureFactorioAtlasUpgradeSubscription(capturedRenderer?: THREE.WebGLRenderer): void {
  if (bakedWithFactorioAtlas || pendingTextureUnsubscribe) return;
  if (typeof document === 'undefined') return;

  let localUnsub: (() => void) | null = null;
  localUnsub = subscribeTextureLoadProgress((state) => {
    const readyAtlas = getFactorioIconsAtlasImage();
    if (readyAtlas && !bakedWithFactorioAtlas) {
      const previousUrls = new Map<string, ThumbnailId>();
      for (const [k, v] of thumbnailCache.entries()) {
        previousUrls.set(v, k);
      }
      if (bakeFromFactorioIconsAtlas(readyAtlas.source, readyAtlas.width, readyAtlas.height)) {
        thumbnailsBaked = true;
        bakedWithFactorioAtlas = true;
        bakedWithLoadedAtlases = true;
        bakeRevision++;
        refreshMountedThumbnailImages(previousUrls);
      }
      localUnsub?.();
      if (pendingTextureUnsubscribe) {
        pendingTextureUnsubscribe();
        pendingTextureUnsubscribe = null;
      }
      return;
    }

    if (state.done) {
      localUnsub?.();
      if (pendingTextureUnsubscribe) {
        pendingTextureUnsubscribe();
        pendingTextureUnsubscribe = null;
      }
      if (!bakedWithFactorioAtlas && capturedRenderer && !bakedWithLoadedAtlases) {
        try {
          bakeWithWebGLRenderer(capturedRenderer);
        } catch {
          // Keep existing fallback icons intact if WebGL context was disposed
        }
      }
    }
  });

  if (!bakedWithFactorioAtlas && !getTextureLoadState().done) {
    pendingTextureUnsubscribe = localUnsub;
  }
}

// ============================================================================
// Public API Contract (Used by `hud.ts` and `main.ts`)
// ============================================================================

export function bakeInventoryThumbnails(renderer?: THREE.WebGLRenderer): void {
  if (bakedWithFactorioAtlas) {
    return;
  }

  // Primary path: Bake crisp 128x128 Factorio 2D painted slot cards directly from 1536x1536 RGBA atlas!
  const readyAtlas = getFactorioIconsAtlasImage();
  if (readyAtlas) {
    const previousUrls = new Map<string, ThumbnailId>();
    for (const [k, v] of thumbnailCache.entries()) {
      previousUrls.set(v, k);
    }
    try {
      if (bakeFromFactorioIconsAtlas(readyAtlas.source, readyAtlas.width, readyAtlas.height)) {
        thumbnailsBaked = true;
        bakedWithFactorioAtlas = true;
        bakedWithLoadedAtlases = true;
        bakeRevision++;
        if (pendingTextureUnsubscribe) {
          pendingTextureUnsubscribe();
          pendingTextureUnsubscribe = null;
        }
        refreshMountedThumbnailImages(previousUrls);
        return;
      }
    } catch {
      // Fall through to clean WebGL / 2D fallback if canvas tainting or context error occurs
    }
  }

  // Fallback path while `factorioIconsAtlas` is still decoding asynchronously
  const canWebGL =
    Boolean(renderer) &&
    typeof renderer?.render === 'function' &&
    typeof renderer?.readRenderTargetPixels === 'function';

  if (canWebGL && renderer) {
    if (!bakedWithWebGL) {
      try {
        const ok = bakeWithWebGLRenderer(renderer);
        if (!ok && !thumbnailsBaked) {
          bakeFallbackThumbnails();
        }
      } catch {
        if (!thumbnailsBaked) {
          bakeFallbackThumbnails();
        }
      }
    }
    ensureFactorioAtlasUpgradeSubscription(renderer);
    return;
  }

  if (!thumbnailsBaked) {
    bakeFallbackThumbnails();
  }
  ensureFactorioAtlasUpgradeSubscription();
}

export function areThumbnailsBaked(): boolean {
  return thumbnailsBaked && thumbnailCache.size > 0;
}

export function getThumbnailBakeRevision(): number {
  return bakeRevision;
}

export function getThumbnailDataUrl(id: ThumbnailId): string | null {
  return thumbnailCache.get(id) ?? null;
}

function escapeHtmlAttr(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&#39;');
}

export function renderTexturedIconHtml(
  id: ThumbnailId,
  sizePx = 44,
  altText = ''
): string {
  const px = Math.max(8, Math.round(Number.isFinite(sizePx) ? sizePx : 44));
  const escaped = escapeHtmlAttr(altText);
  const escapedId = escapeHtmlAttr(id);
  const url = getThumbnailDataUrl(id);

  if (!url) {
    return `<span class="tex-slot-shimmer" data-thumb-id="${escapedId}" style="display:inline-block;width:${px}px;height:${px}px;border-radius:5px;background:linear-gradient(135deg,#292f3a 0%,rgba(245,158,11,0.22) 50%,#171a21 100%);border:1px solid rgba(217,149,48,0.38);box-sizing:border-box;vertical-align:middle;" role="img" aria-label="${escaped}"></span>`;
  }

  return `<img class="tex-slot-img" data-thumb-id="${escapedId}" src="${url}" width="${px}" height="${px}" alt="${escaped}" draggable="false" />`;
}
