import * as THREE from 'three';

/**
 * Semantic cell IDs in the 2048x2048 `facility_atlas` (4x4 grid of 512x512 cells,
 * each padded by a 24px edge-extruded mipmap gutter around a 464x464 inner UV frame).
 */
export type FacilityAtlasCellId =
  | 'slate_armor'
  | 'louver_vent'
  | 'amber_casing'
  | 'hazard_bumper'
  | 'roof_hatch'
  | 'telemetry_screen'
  | 'furnace_refractory'
  | 'plinth_pad'
  | 'bio_moss'
  | 'steel_ribbing'
  | 'copper_coils'
  | 'aether_conduit'
  | 'gold_quantum'
  | 'corruption_chitin'
  | 'corruption_magma'
  | 'ferrium_bed';

export interface UvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

const ATLAS_SIZE = 2048;
const CELL_SIZE = 512;
const CELL_PAD = 26; // slightly inside 24px gutter so linear filtering never touches gutter edge

const CELL_GRID_COORDS: Record<FacilityAtlasCellId, readonly [number, number]> = {
  // Row 0 (top of image)
  slate_armor: [0, 0],
  louver_vent: [1, 0],
  amber_casing: [2, 0],
  hazard_bumper: [3, 0],
  // Row 1
  roof_hatch: [0, 1],
  telemetry_screen: [1, 1],
  furnace_refractory: [2, 1],
  plinth_pad: [3, 1],
  // Row 2
  bio_moss: [0, 2],
  steel_ribbing: [1, 2],
  copper_coils: [2, 2],
  aether_conduit: [3, 2],
  // Row 3
  gold_quantum: [0, 3],
  corruption_chitin: [1, 3],
  corruption_magma: [2, 3],
  ferrium_bed: [3, 3],
};

/**
 * Returns exact [u0, v0, u1, v1] UV rectangle for Three.js textures (flipY = true),
 * where v0 is bottom of cell and v1 is top of cell (100% right-side-up!).
 */
export function getAtlasUvRect(cell: FacilityAtlasCellId): UvRect {
  const [col, row] = CELL_GRID_COORDS[cell];
  const u0 = (col * CELL_SIZE + CELL_PAD) / ATLAS_SIZE;
  const u1 = ((col + 1) * CELL_SIZE - CELL_PAD) / ATLAS_SIZE;
  const v1 = 1.0 - (row * CELL_SIZE + CELL_PAD) / ATLAS_SIZE;
  const v0 = 1.0 - ((row + 1) * CELL_SIZE - CELL_PAD) / ATLAS_SIZE;
  return { u0, v0, u1, v1 };
}

export interface BoxFaceCells {
  /** +X (East) */
  px?: FacilityAtlasCellId;
  /** -X (West) */
  nx?: FacilityAtlasCellId;
  /** +Y (Top / Roof) */
  py?: FacilityAtlasCellId;
  /** -Y (Bottom) */
  ny?: FacilityAtlasCellId;
  /** +Z (South / Rear) */
  pz?: FacilityAtlasCellId;
  /** -Z (North / Front) */
  nz?: FacilityAtlasCellId;
  /** Fallback for any unspecified face */
  all?: FacilityAtlasCellId;
}

/**
 * Creates a real-dimension `BoxGeometry(sx, sy, sz)` with explicit per-face UV mapping
 * into the `facility_atlas`. Each face's 4 vertices map right-side-up onto its semantic
 * panel cell (riveted armor, louvers, roof hatch, telemetry console, hazard bumper, etc.)
 * with zero non-uniform scale stretching!
 */
export function createUvBoxGeometry(
  sx: number,
  sy: number,
  sz: number,
  faces: FacilityAtlasCellId | BoxFaceCells,
  rotateTopQuarterTurns = 0
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  const spec: BoxFaceCells = typeof faces === 'string' ? { all: faces } : faces;
  const fallback: FacilityAtlasCellId = spec.all ?? 'slate_armor';

  // Three.js BoxGeometry face order: 0:+X (px), 1:-X (nx), 2:+Y (py), 3:-Y (ny), 4:+Z (pz), 5:-Z (nz)
  // Within each face, BoxGeometry emits 4 vertices in order:
  //   0: (left, top)   -> (u0, v1)
  //   1: (right, top)  -> (u1, v1)
  //   2: (left, bot)   -> (u0, v0)
  //   3: (right, bot)  -> (u1, v0)
  const faceOrder: FacilityAtlasCellId[] = [
    spec.px ?? fallback,
    spec.nx ?? fallback,
    spec.py ?? fallback,
    spec.ny ?? fallback,
    spec.pz ?? fallback,
    spec.nz ?? fallback,
  ];

  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let f = 0; f < 6; f++) {
    const { u0, v0, u1, v1 } = getAtlasUvRect(faceOrder[f]);
    const base = f * 4;
    if (f === 2 && rotateTopQuarterTurns !== 0) {
      const corners: Array<[number, number]> = [
        [u0, v1],
        [u1, v1],
        [u0, v0],
        [u1, v0],
      ];
      // Rotate top cap UVs if desired
      const ring: Array<[number, number]> = [corners[0], corners[1], corners[3], corners[2]];
      const shift = ((rotateTopQuarterTurns % 4) + 4) % 4;
      const r0 = ring[(0 + shift) % 4];
      const r1 = ring[(1 + shift) % 4];
      const r2 = ring[(2 + shift) % 4];
      const r3 = ring[(3 + shift) % 4];
      uvAttr.setXY(base + 0, r0[0], r0[1]);
      uvAttr.setXY(base + 1, r1[0], r1[1]);
      uvAttr.setXY(base + 2, r3[0], r3[1]);
      uvAttr.setXY(base + 3, r2[0], r2[1]);
    } else {
      uvAttr.setXY(base + 0, u0, v1);
      uvAttr.setXY(base + 1, u1, v1);
      uvAttr.setXY(base + 2, u0, v0);
      uvAttr.setXY(base + 3, v0 === v0 ? u1 : u1, v0);
    }
  }
  uvAttr.needsUpdate = true;
  return geo;
}

/**
 * Creates a cylinder or octagonal prism (`radialSegments = 8`) with side UVs wrapped into
 * `sideCell` (optionally split into `circumferencePanels` clean bays around the perimeter so
 * louvers/armor plates aren't stretched 6:1 horizontally!) and top/bottom caps mapped into `capCell`.
 */
export function createUvCylinderGeometry(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments: number,
  sideCell: FacilityAtlasCellId,
  capCell: FacilityAtlasCellId = sideCell,
  openEnded = false,
  circumferencePanels = 2
): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(
    radiusTop,
    radiusBottom,
    height,
    radialSegments,
    1,
    openEnded
  );
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute;
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;

  const sideRect = getAtlasUvRect(sideCell);
  const capRect = getAtlasUvRect(capCell);
  const sideSpanU = sideRect.u1 - sideRect.u0;
  const sideSpanV = sideRect.v1 - sideRect.v0;
  const capSpanU = capRect.u1 - capRect.u0;
  const capSpanV = capRect.v1 - capRect.v0;

  const panels = Math.max(1, circumferencePanels);

  for (let i = 0; i < uvAttr.count; i++) {
    const ny = normAttr.getY(i);
    const rawU = uvAttr.getX(i);
    const rawV = uvAttr.getY(i);

    if (!openEnded && Math.abs(ny) > 0.85) {
      // Cap vertex: rawU, rawV already in [0..1] planar disk
      const cu = capRect.u0 + THREE.MathUtils.clamp(rawU, 0, 1) * capSpanU;
      const cv = capRect.v0 + THREE.MathUtils.clamp(rawV, 0, 1) * capSpanV;
      uvAttr.setXY(i, cu, cv);
    } else {
      // Torso/wall vertex: fold rawU into `panels` symmetric mirrored segments so seams match!
      const scaled = rawU * panels;
      const segIdx = Math.floor(scaled);
      let frac = scaled - segIdx;
      if (segIdx % 2 === 1) frac = 1.0 - frac;
      // Avoid exact 1.0 wrap edge when rawU === 1.0
      if (rawU >= 0.9999) {
        frac = panels % 2 === 1 ? 1.0 : 0.0;
      }
      const su = sideRect.u0 + THREE.MathUtils.clamp(frac, 0, 1) * sideSpanU;
      const sv = sideRect.v0 + THREE.MathUtils.clamp(rawV, 0, 1) * sideSpanV;
      void posAttr;
      uvAttr.setXY(i, su, sv);
    }
  }
  uvAttr.needsUpdate = true;
  return geo;
}

/**
 * Remaps any existing BufferGeometry's UVs (`[0..1]`) or box-projected positions
 * cleanly into a target `FacilityAtlasCellId` UV sub-rectangle.
 */
export function remapGeometryToAtlasCell<T extends THREE.BufferGeometry>(
  geo: T,
  cell: FacilityAtlasCellId,
  useBoxProjection = false
): T {
  const { u0, v0, u1, v1 } = getAtlasUvRect(cell);
  const spanU = u1 - u0;
  const spanV = v1 - v0;

  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  let uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;

  if (!uvAttr || useBoxProjection) {
    geo.computeBoundingBox();
    const bb = geo.boundingBox ?? new THREE.Box3(new THREE.Vector3(-0.5, -0.5, -0.5), new THREE.Vector3(0.5, 0.5, 0.5));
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
      } else {
        lu = px;
        lv = py;
      }

      uvs[i * 2] = u0 + THREE.MathUtils.clamp(lu, 0, 1) * spanU;
      uvs[i * 2 + 1] = v0 + THREE.MathUtils.clamp(lv, 0, 1) * spanV;
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    return geo;
  }

  for (let i = 0; i < uvAttr.count; i++) {
    const rawU = THREE.MathUtils. euclideanModulo(uvAttr.getX(i), 1.00001);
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

/**
 * Biome 2x2 toroidal-padded atlas metadata (2048x2048 with 64px wrap border -> innerSpan = 896/2048 = 0.4375;
 * 1024x1024 overlay atlas with 32px wrap border -> innerSpan = 448/1024 = 0.4375!).
 * Notice BOTH atlases have exact same normalized constants:
 *   padNorm = 64 / 2048 = 32 / 1024 = 0.03125
 *   innerSpan = 896 / 2048 = 448 / 1024 = 0.4375!
 */
export const TOROIDAL_ATLAS_INNER_SPAN = 0.4375;
export const TOROIDAL_QUAD_ORIGINS = {
  /** Top-Left (0, 0) in flipY=true UV space */
  topLeft: new THREE.Vector2(0.03125, 0.53125),
  /** Top-Right (1, 0) */
  topRight: new THREE.Vector2(0.53125, 0.53125),
  /** Bottom-Left (0, 1) */
  bottomLeft: new THREE.Vector2(0.03125, 0.03125),
  /** Bottom-Right (1, 1) */
  bottomRight: new THREE.Vector2(0.53125, 0.03125),
} as const;
