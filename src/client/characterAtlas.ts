import * as THREE from 'three';
import { getWorldTextures } from './textureLibrary.ts';
import type { UvRect } from './uvAtlas.ts';

/**
 * Semantic cell IDs in the dedicated 2048x2048 `character_atlas` (4x4 grid = 16 cells of 512x512,
 * each padded by a 24px edge-extruded mipmap gutter around a 464x464 inner UV frame).
 */
export type CharacterAtlasCellId =
  // Row 0: Pioneer Expedition Suit, Cuirass & Visor
  | 'pioneer_coat_ivory'
  | 'pioneer_undersuit_weave'
  | 'pioneer_chest_rig'
  | 'pioneer_visor_hud'
  // Row 1: Pioneer Leather Gear, Exo-Greaves, Hood & Weaponry
  | 'pioneer_leather_gear'
  | 'pioneer_boot_greave'
  | 'pioneer_hood_cowl'
  | 'carbine_weapon_housing'
  // Row 2: ADA-7 Automaton, Aerospace Drones & Dyeable Squad Cloth
  | 'ada_ceramic_shell'
  | 'ada_oled_face'
  | 'drone_aero_carbon'
  | 'squad_cloth_banner'
  // Row 3: Xenomorph Corruption Chitin, Bioluminescent Thorax, Keratin Horns & Compound Eyes
  | 'xeno_obsidian_carapace'
  | 'xeno_molten_thorax'
  | 'xeno_bone_horn'
  | 'xeno_compound_eyes';

const CHAR_ATLAS_W = 2048;
const CHAR_ATLAS_H = 2048;
const CHAR_CELL_SIZE = 512;
const CHAR_CELL_PAD = 26;

const CHAR_CELL_COORDS: Record<CharacterAtlasCellId, readonly [number, number]> = {
  pioneer_coat_ivory: [0, 0],
  pioneer_undersuit_weave: [1, 0],
  pioneer_chest_rig: [2, 0],
  pioneer_visor_hud: [3, 0],

  pioneer_leather_gear: [0, 1],
  pioneer_boot_greave: [1, 1],
  pioneer_hood_cowl: [2, 1],
  carbine_weapon_housing: [3, 1],

  ada_ceramic_shell: [0, 2],
  ada_oled_face: [1, 2],
  drone_aero_carbon: [2, 2],
  squad_cloth_banner: [3, 2],

  xeno_obsidian_carapace: [0, 3],
  xeno_molten_thorax: [1, 3],
  xeno_bone_horn: [2, 3],
  xeno_compound_eyes: [3, 3],
};

const CHAR_CELL_UPAD_OVERRIDES: Partial<Record<CharacterAtlasCellId, number>> = {
  xeno_obsidian_carapace: 74,
  pioneer_coat_ivory: 48,
  xeno_molten_thorax: 42,
  squad_cloth_banner: 36,
};

export function getCharacterUvRect(cell: CharacterAtlasCellId): UvRect {
  const [col, row] = CHAR_CELL_COORDS[cell];
  const uPad = CHAR_CELL_UPAD_OVERRIDES[cell] ?? CHAR_CELL_PAD;
  const u0 = (col * CHAR_CELL_SIZE + uPad) / CHAR_ATLAS_W;
  const u1 = ((col + 1) * CHAR_CELL_SIZE - uPad) / CHAR_ATLAS_W;
  const v1 = 1.0 - (row * CHAR_CELL_SIZE + CHAR_CELL_PAD) / CHAR_ATLAS_H;
  const v0 = 1.0 - ((row + 1) * CHAR_CELL_SIZE - CHAR_CELL_PAD) / CHAR_ATLAS_H;
  return { u0, v0, u1, v1 };
}

export interface CharBoxFaceCells {
  px?: CharacterAtlasCellId;
  nx?: CharacterAtlasCellId;
  py?: CharacterAtlasCellId;
  ny?: CharacterAtlasCellId;
  pz?: CharacterAtlasCellId;
  nz?: CharacterAtlasCellId;
  all?: CharacterAtlasCellId;
}

/**
 * Per-face UV-mapped box into the 16-cell `character_atlas`.
 */
export function createCharUvBox(
  sx: number,
  sy: number,
  sz: number,
  faces: CharacterAtlasCellId | CharBoxFaceCells
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const spec: CharBoxFaceCells = typeof faces === 'string' ? { all: faces } : faces;
  const fallback: CharacterAtlasCellId = spec.all ?? 'pioneer_undersuit_weave';
  const faceOrder: CharacterAtlasCellId[] = [
    spec.px ?? fallback,
    spec.nx ?? fallback,
    spec.py ?? fallback,
    spec.ny ?? fallback,
    spec.pz ?? fallback,
    spec.nz ?? fallback,
  ];
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let f = 0; f < 6; f++) {
    const { u0, v0, u1, v1 } = getCharacterUvRect(faceOrder[f]);
    const base = f * 4;
    uvAttr.setXY(base + 0, u0, v1);
    uvAttr.setXY(base + 1, u1, v1);
    uvAttr.setXY(base + 2, u0, v0);
    uvAttr.setXY(base + 3, u1, v0);
  }
  uvAttr.needsUpdate = true;
  return geo;
}

export interface LoftRingSpec {
  /** Normalized height t in [0..1] (mapped to y = yMin + t * (yMax - yMin)) */
  t: number;
  /** Half-width along X */
  rx: number;
  /** Half-depth along Z */
  rz: number;
  /** Optional spine offset along Y (added to interpolated Y) */
  oy?: number;
  /** Optional spine curve offset along Z (positive = forward +Z, negative = back -Z) */
  oz?: number;
  /** Optional spine curve offset along X */
  ox?: number;
}

/**
 * Organic Lofted Cross-Section Sculptor (`createSculptedLoftGeometry`):
 * Builds smooth anatomical torsos, muscled thighs/calves, forearm gauntlets, egg-shaped
 * automaton pods, curved xenomorph thoraxes, and segmented limbs with closed end-caps and
 * seamless folded UVs (`v=0` at bottom ring -> `v=1` at top ring) inside `sideCell`.
 */
export function createSculptedLoftGeometry(
  yMin: number,
  yMax: number,
  rings: readonly LoftRingSpec[],
  radialSegments: number,
  sideCell: CharacterAtlasCellId,
  capCell: CharacterAtlasCellId = sideCell,
  circumferenceFolds = 2,
  closeCaps = true
): THREE.BufferGeometry {
  const segs = Math.max(6, radialSegments);
  const numRings = rings.length;
  const sideRect = getCharacterUvRect(sideCell);
  const capRect = getCharacterUvRect(capCell);
  const sideSpanU = sideRect.u1 - sideRect.u0;
  const sideSpanV = sideRect.v1 - sideRect.v0;
  const capSpanU = capRect.u1 - capRect.u0;
  const capSpanV = capRect.v1 - capRect.v0;
  const folds = Math.max(1, circumferenceFolds);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r < numRings; r++) {
    const spec = rings[r];
    const y = yMin + spec.t * (yMax - yMin) + (spec.oy ?? 0);
    const ox = spec.ox ?? 0;
    const oz = spec.oz ?? 0;
    const vCoord = sideRect.v0 + THREE.MathUtils.clamp(spec.t, 0, 1) * sideSpanV;

    for (let s = 0; s <= segs; s++) {
      const fracCircle = s / segs;
      // Angle 0 at +Z front center so mirrored folds meet cleanly at front (+Z) & back (-Z)!
      const theta = fracCircle * Math.PI * 2;
      const px = ox + Math.sin(theta) * spec.rx;
      const pz = oz + Math.cos(theta) * spec.rz;
      positions.push(px, y, pz);

      const scaled = fracCircle * folds;
      const foldIdx = Math.floor(scaled);
      let fu = scaled - foldIdx;
      if (foldIdx % 2 === 1) fu = 1.0 - fu;
      if (s === segs) fu = folds % 2 === 1 ? 1.0 : 0.0;
      const uCoord = sideRect.u0 + THREE.MathUtils.clamp(fu, 0, 1) * sideSpanU;
      uvs.push(uCoord, vCoord);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < numRings - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  if (closeCaps && numRings >= 2) {
    // Bottom cap (ring 0)
    const r0 = rings[0];
    if (r0.rx > 1e-4 || r0.rz > 1e-4) {
      const botCenterIdx = positions.length / 3;
      positions.push(r0.ox ?? 0, yMin + r0.t * (yMax - yMin) + (r0.oy ?? 0), r0.oz ?? 0);
      uvs.push(capRect.u0 + 0.5 * capSpanU, capRect.v0 + 0.5 * capSpanV);
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        positions.push(
          (r0.ox ?? 0) + Math.sin(theta) * r0.rx,
          yMin + r0.t * (yMax - yMin) + (r0.oy ?? 0),
          (r0.oz ?? 0) + Math.cos(theta) * r0.rz
        );
        uvs.push(
          capRect.u0 + (0.5 + 0.48 * Math.sin(theta)) * capSpanU,
          capRect.v0 + (0.5 + 0.48 * Math.cos(theta)) * capSpanV
        );
      }
      for (let s = 0; s < segs; s++) {
        indices.push(botCenterIdx, botCenterIdx + 1 + s + 1, botCenterIdx + 1 + s);
      }
    }

    // Top cap (last ring)
    const rTop = rings[numRings - 1];
    if (rTop.rx > 1e-4 || rTop.rz > 1e-4) {
      const topCenterIdx = positions.length / 3;
      positions.push(
        rTop.ox ?? 0,
        yMin + rTop.t * (yMax - yMin) + (rTop.oy ?? 0),
        rTop.oz ?? 0
      );
      uvs.push(capRect.u0 + 0.5 * capSpanU, capRect.v0 + 0.5 * capSpanV);
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        positions.push(
          (rTop.ox ?? 0) + Math.sin(theta) * rTop.rx,
          yMin + rTop.t * (yMax - yMin) + (rTop.oy ?? 0),
          (rTop.oz ?? 0) + Math.cos(theta) * rTop.rz
        );
        uvs.push(
          capRect.u0 + (0.5 + 0.48 * Math.sin(theta)) * capSpanU,
          capRect.v0 + (0.5 - 0.48 * Math.cos(theta)) * capSpanV
        );
      }
      for (let s = 0; s < segs; s++) {
        indices.push(topCenterIdx, topCenterIdx + 1 + s, topCenterIdx + 1 + s + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Doubly-curved 3D spherical/cylindrical faceplate, visor shield, cuirass front, or OLED screen
 * facing `+Z` (local forward in character space!), mapping `[0..1] x [0..1]` distortion-free
 * onto `cell` (ideal for `'pioneer_visor_hud'`, `'ada_oled_face'`, `'pioneer_chest_rig'`, `'xeno_compound_eyes'`).
 */
export function createCurvedVisorGeometry(
  width: number,
  height: number,
  radiusZ: number,
  arcAngleRad: number,
  verticalDomeBulge: number,
  segU: number,
  segV: number,
  cell: CharacterAtlasCellId
): THREE.BufferGeometry {
  const { u0, v0, u1, v1 } = getCharacterUvRect(cell);
  const spanU = u1 - u0;
  const spanV = v1 - v0;
  const su = Math.max(4, segU);
  const sv = Math.max(4, segV);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const sinHalfArc = Math.max(1e-4, Math.sin(arcAngleRad * 0.5));

  for (let iv = 0; iv <= sv; iv++) {
    const tv = iv / sv; // 0 = bottom, 1 = top
    const ny = (tv - 0.5) * 2.0; // -1..+1
    const y = (tv - 0.5) * height;
    const vBulge = (1.0 - ny * ny) * verticalDomeBulge;

    for (let iu = 0; iu <= su; iu++) {
      const tu = iu / su; // 0 = left (-X), 1 = right (+X)
      const ang = (tu - 0.5) * arcAngleRad;
      const x = (Math.sin(ang) / sinHalfArc) * (width * 0.5);
      const z = (Math.cos(ang) - Math.cos(arcAngleRad * 0.5)) * radiusZ + vBulge;
      positions.push(x, y, z);
      uvs.push(u0 + tu * spanU, v0 + tv * spanV);
    }
  }

  const stride = su + 1;
  for (let iv = 0; iv < sv; iv++) {
    for (let iu = 0; iu < su; iu++) {
      const a = iv * stride + iu;
      const b = a + 1;
      const c = (iv + 1) * stride + iu;
      const d = c + 1;
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curved diamond-cross-section razor blade, scythe, horn, claw, mandible, or dorsal spine
 * anchored at local `(0, 0, 0)` and sweeping upward along `+Y` with curve `bendZ` (`v=0` root -> `v=1` razor tip).
 */
export function createTaperedClawOrHornGeometry(
  length: number,
  baseHalfWidth: number,
  baseHalfDepth: number,
  bendZ: number,
  bendX: number,
  segments: number,
  cell: CharacterAtlasCellId
): THREE.BufferGeometry {
  const rings: LoftRingSpec[] = [];
  const steps = Math.max(4, segments);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Sharp organic keratin taper (broad muscular root -> needle/razor tip)
    const profile = Math.pow(1.0 - t, 0.78);
    const tipSharp = i === steps ? 0.002 : Math.max(0.004, profile);
    rings.push({
      t,
      rx: baseHalfWidth * tipSharp,
      rz: baseHalfDepth * Math.pow(1.0 - t, 0.65) + (i === steps ? 0.002 : 0),
      oz: bendZ * t * t,
      ox: bendX * t * t,
    });
  }
  return createSculptedLoftGeometry(0, length, rings, 6, cell, cell, 2, true);
}

/**
 * Sculpted 3D volumetric cloth panel (coat-tail, tabard, scarf ribbon, or cape wing) with
 * subtle thickness `thickness` so both sides light cleanly without flat-plane paper artifacts.
 * Anchored at top hinge `y = 0` (`v = 1`) and hanging down to `y = -length` (`v = 0` where gold hem sits!).
 */
export function createClothPanelGeometry(
  topWidth: number,
  bottomWidth: number,
  length: number,
  thickness: number,
  flareZ: number,
  segmentsY: number,
  cell: CharacterAtlasCellId
): THREE.BufferGeometry {
  const { u0, v0, u1, v1 } = getCharacterUvRect(cell);
  const spanU = u1 - u0;
  const spanV = v1 - v0;
  const sy = Math.max(2, segmentsY);
  const rings: LoftRingSpec[] = [];
  for (let i = 0; i <= sy; i++) {
    const t = i / sy; // 0 = bottom hem (y = -length), 1 = top hinge (y = 0)
    const fromTop = 1.0 - t;
    const w = topWidth + (bottomWidth - topWidth) * fromTop;
    const th = thickness * (0.65 + 0.35 * t);
    rings.push({
      t,
      rx: w * 0.5,
      rz: th * 0.5,
      oz: flareZ * fromTop * fromTop,
    });
  }
  const geo = createSculptedLoftGeometry(-length, 0, rings, 8, cell, cell, 2, true);
  // Remap UVs so front/back faces map full width u0..u1 and bottom hem sits cleanly at v0!
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const maxHalfW = Math.max(1e-4, Math.max(topWidth, bottomWidth) * 0.5);
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const lu = THREE.MathUtils.clamp(px / (maxHalfW * 2.0) + 0.5, 0, 1);
    const lv = THREE.MathUtils.clamp((py + length) / Math.max(1e-4, length), 0, 1);
    uv.setXY(i, u0 + lu * spanU, v0 + lv * spanV);
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Remaps any BufferGeometry (`SphereGeometry`, `CapsuleGeometry`, `TorusGeometry`, etc.)
 * into a target `CharacterAtlasCellId`.
 */
export function remapGeometryToCharCell<T extends THREE.BufferGeometry>(
  geo: T,
  cell: CharacterAtlasCellId,
  useBoxProjection = false
): T {
  const { u0, v0, u1, v1 } = getCharacterUvRect(cell);
  const spanU = u1 - u0;
  const spanV = v1 - v0;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;

  if (!uvAttr || useBoxProjection) {
    geo.computeBoundingBox();
    const bb =
      geo.boundingBox ??
      new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
    const size = new THREE.Vector3();
    bb.getSize(size);
    const sx = Math.max(1e-4, size.x);
    const sy = Math.max(1e-4, size.y);
    const sz = Math.max(1e-4, size.z);
    let normAttr = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (!normAttr) {
      geo.computeVertexNormals();
      normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
    }
    const uvs = new Float32Array(posAttr.count * 2);
    for (let i = 0; i < posAttr.count; i++) {
      const px = (posAttr.getX(i) - bb.min.x) / sx;
      const py = (posAttr.getY(i) - bb.min.y) / sy;
      const pz = (posAttr.getZ(i) - bb.min.z) / sz;
      const ax = Math.abs(normAttr.getX(i));
      const ay = Math.abs(normAttr.getY(i));
      const az = Math.abs(normAttr.getZ(i));
      let lu = px;
      let lv = py;
      if (ay >= ax && ay >= az) {
        lu = px;
        lv = 1.0 - pz;
      } else if (ax >= ay && ax >= az) {
        lu = pz;
        lv = py;
      }
      uvs[i * 2] = u0 + THREE.MathUtils.clamp(lu, 0, 1) * spanU;
      uvs[i * 2 + 1] = v0 + THREE.MathUtils.clamp(lv, 0, 1) * spanV;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return geo;
  }

  for (let i = 0; i < uvAttr.count; i++) {
    const rawU = THREE.MathUtils.euclideanModulo(uvAttr.getX(i), 1.00001);
    const rawV = THREE.MathUtils.euclideanModulo(uvAttr.getY(i), 1.00001);
    uvAttr.setXY(
      i,
      u0 + THREE.MathUtils.clamp(rawU, 0, 1) * spanU,
      v0 + THREE.MathUtils.clamp(rawV, 0, 1) * spanV
    );
  }
  uvAttr.needsUpdate = true;
  return geo;
}

export interface CharacterMaterialSet {
  /** Standard matte/satin character suit, leather, ceramic & weapon material */
  charSuitMat: THREE.MeshStandardMaterial;
  /** Glossy dark smoked glass visor & ADA-7 OLED face material with crisp emissive eyes */
  charVisorMat: THREE.MeshStandardMaterial;
  /** Double-sided aerospace carbon/shroud material for hollow rotor ducts & open cuffs */
  charDoubleMat: THREE.MeshStandardMaterial;
  /** Sculpted obsidian xenomorph chitin carapace with subtle crimson sutures */
  xenoChitinMat: THREE.MeshStandardMaterial;
  /** Pulsing bioluminescent xenomorph magma thorax & compound-eye material */
  xenoBioGlowMat: THREE.MeshStandardMaterial;
}

export function createCharacterMaterialSet(): CharacterMaterialSet {
  const tex = getWorldTextures();
  return {
    charSuitMat: new THREE.MeshStandardMaterial({
      color: 0xf7f5f0,
      map: tex.characterAtlasAlbedo,
      bumpMap: tex.characterAtlasBump,
      bumpScale: 0.016,
      roughnessMap: tex.characterAtlasRoughness,
      roughness: 0.92,
      metalness: 0.16,
      emissive: 0xffffff,
      emissiveMap: tex.characterAtlasEmissive,
      emissiveIntensity: 1.08,
    }),
    charVisorMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.characterAtlasAlbedo,
      roughnessMap: tex.characterAtlasRoughness,
      roughness: 0.24,
      metalness: 0.35,
      emissive: 0xffffff,
      emissiveMap: tex.characterAtlasEmissive,
      emissiveIntensity: 1.32,
    }),
    charDoubleMat: new THREE.MeshStandardMaterial({
      color: 0xf7f5f0,
      map: tex.characterAtlasAlbedo,
      bumpMap: tex.characterAtlasBump,
      bumpScale: 0.014,
      roughnessMap: tex.characterAtlasRoughness,
      roughness: 0.88,
      metalness: 0.22,
      side: THREE.DoubleSide,
    }),
    xenoChitinMat: new THREE.MeshStandardMaterial({
      color: 0xf4eff6,
      map: tex.characterAtlasAlbedo,
      bumpMap: tex.characterAtlasBump,
      bumpScale: 0.028,
      roughnessMap: tex.characterAtlasRoughness,
      roughness: 0.46,
      metalness: 0.42,
      emissive: 0xffffff,
      emissiveMap: tex.characterAtlasEmissive,
      emissiveIntensity: 1.18,
    }),
    xenoBioGlowMat: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.characterAtlasAlbedo,
      bumpMap: tex.characterAtlasBump,
      bumpScale: 0.022,
      roughnessMap: tex.characterAtlasRoughness,
      roughness: 0.56,
      metalness: 0.18,
      emissive: 0xffffff,
      emissiveMap: tex.characterAtlasEmissive,
      emissiveIntensity: 1.28,
    }),
  };
}

/**
 * Creates a player-specific squad-dyed woven cloth material (`'squad_cloth_banner'`)
 * blended softly toward white (`22%`) so vibrant multiplayer squad colors retain rich
 * woven twill fold shading and golden hem highlights instead of looking like flat plastic.
 */
export function createSquadDyedClothMaterial(squadHex: string): THREE.MeshStandardMaterial {
  const tex = getWorldTextures();
  const baseCol = new THREE.Color(squadHex || '#38bdf8').lerp(new THREE.Color(0xffffff), 0.22);
  return new THREE.MeshStandardMaterial({
    color: baseCol,
    map: tex.characterAtlasAlbedo,
    bumpMap: tex.characterAtlasBump,
    bumpScale: 0.015,
    roughnessMap: tex.characterAtlasRoughness,
    roughness: 0.94,
    metalness: 0.12,
  });
}
