import * as THREE from 'three';
import {
  DIR_DX,
  DIR_DZ,
  ELEVATION_HEIGHT,
  inBounds,
  MAP_SIZE,
  PYLON_LINK_RANGE,
  PYLON_POWER_RADIUS,
  rotateDir,
  tileIdx,
} from '../shared/constants.ts';
import { canPlaceBuilding, isBuildingUnlocked } from '../shared/mapGen.ts';
import { BUILDINGS } from '../shared/registry.ts';
import type { BuildingType, Dir, WorldState } from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';
import type { ClientToolState } from './clientTypes.ts';

const TOTAL_TILES = MAP_SIZE * MAP_SIZE;
const MAX_PREVIEW_INSTANCES = 160;
const PYLON_RING_SEGMENTS = 72;
const MAX_PYLON_PREVIEW_LINKS = 6;
const DIORAMA_SKIRT_Y = -2.4;

const POWER_OVERLAY_TOOLS: ReadonlySet<string> = new Set([
  'relay_pylon',
  'mining_rig',
  'refiner',
  'assembler',
  'planter',
  'thermal_bank',
  'pulse_turret',
  'stash_port',
]);

function tileHash(x: number, z: number): number {
  let h = (x * 374761393 + z * 668265263) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function tileHash2(x: number, z: number, salt: number): number {
  let h = (x * 1103515245 + z * 12345 + salt * 2654435761) | 0;
  h = ((h ^ (h >>> 15)) * 2246822519) | 0;
  return ((h ^ (h >>> 13)) >>> 0) / 4294967295;
}

function mergeNonIndexedGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of nonIndexed) {
    totalVerts += g.getAttribute('position').count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (let i = 0; i < nonIndexed.length; i++) {
    const g = nonIndexed[i];
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    const posAttr = g.getAttribute('position') as THREE.BufferAttribute;
    const normAttr = g.getAttribute('normal') as THREE.BufferAttribute;

    positions.set(posAttr.array as Float32Array, offset);
    normals.set(normAttr.array as Float32Array, offset);
    offset += posAttr.count * 3;

    if (nonIndexed[i] !== parts[i]) {
      nonIndexed[i].dispose();
    }
    parts[i].dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

function createFerriumClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number, number]> = [
    [0, 0.24, 0, 0.48, 0.14, -0.12],
    [-0.17, 0.17, 0.11, 0.36, -0.32, 0.24],
    [0.18, 0.19, -0.09, 0.39, 0.28, -0.31],
    [0.05, 0.14, 0.19, 0.29, 0.38, 0.15],
  ];

  for (const [ox, oy, oz, height, rx, rz] of specs) {
    const shard = new THREE.CylinderGeometry(0.03, 0.135, height, 6);
    shard.rotateX(rx);
    shard.rotateZ(rz);
    shard.translate(ox, oy, oz);
    parts.push(shard);
  }
  return mergeNonIndexedGeometries(parts);
}

function createQuartzClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: Array<[number, number, number, number, number, number]> = [
    [0, 0.36, 0, 0.74, 0.08, -0.06],
    [-0.15, 0.25, 0.10, 0.52, -0.28, 0.26],
    [0.16, 0.27, -0.08, 0.56, 0.24, -0.28],
    [-0.04, 0.19, -0.17, 0.40, -0.34, -0.12],
    [0.11, 0.17, 0.15, 0.36, 0.32, 0.22],
  ];

  for (const [ox, oy, oz, height, rx, rz] of specs) {
    const spire = new THREE.CylinderGeometry(0.008, 0.105, height, 6);
    spire.rotateX(rx);
    spire.rotateZ(rz);
    spire.translate(ox, oy, oz);
    parts.push(spire);
  }
  return mergeNonIndexedGeometries(parts);
}

function createCraterRockGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const r1 = new THREE.DodecahedronGeometry(0.22, 0);
  r1.scale(1.25, 0.58, 1.05);
  r1.translate(-0.22, 0.07, -0.16);
  parts.push(r1);

  const r2 = new THREE.DodecahedronGeometry(0.18, 0);
  r2.scale(1.05, 0.52, 1.2);
  r2.translate(0.24, 0.06, 0.18);
  parts.push(r2);

  return mergeNonIndexedGeometries(parts);
}

function createVitaPadGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const p1 = new THREE.CylinderGeometry(0.32, 0.36, 0.055, 9);
  p1.translate(-0.06, 0.028, 0.04);
  parts.push(p1);

  const p2 = new THREE.CylinderGeometry(0.22, 0.26, 0.048, 8);
  p2.translate(0.19, 0.024, -0.14);
  parts.push(p2);

  return mergeNonIndexedGeometries(parts);
}

function createVitaBulbGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const b1 = new THREE.IcosahedronGeometry(0.145, 1);
  b1.scale(0.92, 1.28, 0.92);
  b1.translate(-0.06, 0.17, 0.03);
  parts.push(b1);

  const b2 = new THREE.IcosahedronGeometry(0.105, 1);
  b2.scale(0.95, 1.22, 0.95);
  b2.translate(0.17, 0.13, -0.12);
  parts.push(b2);

  const b3 = new THREE.IcosahedronGeometry(0.085, 1);
  b3.scale(0.95, 1.18, 0.95);
  b3.translate(-0.19, 0.11, -0.14);
  parts.push(b3);

  return mergeNonIndexedGeometries(parts);
}

function createDirectionalArrowGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Drawn in 2D XY pointing +Y, then rotated -90° around X so tip points North (-Z)
  shape.moveTo(0, 0.42);
  shape.lineTo(0.34, 0.02);
  shape.lineTo(0.13, 0.06);
  shape.lineTo(0.13, -0.34);
  shape.lineTo(-0.13, -0.34);
  shape.lineTo(-0.13, 0.06);
  shape.lineTo(-0.34, 0.02);
  shape.closePath();

  const extrude = new THREE.ExtrudeGeometry(shape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.018,
    bevelSize: 0.018,
    bevelSegments: 1,
  });
  extrude.rotateX(-Math.PI * 0.5);
  return extrude;
}

function createHollowFrameGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const barThickness = 0.055;
  const barHeight = 0.045;
  const half = 0.48 - barThickness * 0.5;

  const north = new THREE.BoxGeometry(0.96, barHeight, barThickness);
  north.translate(0, barHeight * 0.5, -half);
  parts.push(north);

  const south = new THREE.BoxGeometry(0.96, barHeight, barThickness);
  south.translate(0, barHeight * 0.5, half);
  parts.push(south);

  const east = new THREE.BoxGeometry(barThickness, barHeight, 0.96 - barThickness * 2);
  east.translate(half, barHeight * 0.5, 0);
  parts.push(east);

  const west = new THREE.BoxGeometry(barThickness, barHeight, 0.96 - barThickness * 2);
  west.translate(-half, barHeight * 0.5, 0);
  parts.push(west);

  return mergeNonIndexedGeometries(parts);
}

export class WorldRenderer {
  group: THREE.Group;

  private readonly staticGroup: THREE.Group;
  private readonly dynamicGroup: THREE.Group;

  private cornerHeights: Float32Array | null;
  private lastPowerChecksum: number;

  private quartzSpireMat: THREE.MeshStandardMaterial | null;
  private vitaBulbMat: THREE.MeshStandardMaterial | null;

  // Dynamic overlay meshes & materials
  private readonly powerOverlayMesh: THREE.InstancedMesh;
  private readonly powerOverlayMat: THREE.MeshBasicMaterial;

  private readonly previewBoxMesh: THREE.InstancedMesh;
  private readonly previewBoxMat: THREE.MeshBasicMaterial;

  private readonly previewFrameMesh: THREE.InstancedMesh;
  private readonly previewFrameMat: THREE.MeshBasicMaterial;

  private readonly previewArrowMesh: THREE.InstancedMesh;
  private readonly previewArrowMat: THREE.MeshBasicMaterial;

  private readonly singleHoverWire: THREE.LineSegments;
  private readonly singleHoverWireMat: THREE.LineBasicMaterial;

  private readonly marqueeMesh: THREE.Mesh;
  private readonly marqueeMat: THREE.MeshBasicMaterial;
  private readonly marqueeWire: THREE.LineSegments;
  private readonly marqueeWireMat: THREE.LineBasicMaterial;

  private readonly pylonRingLine: THREE.LineLoop;
  private readonly pylonRingPositions: Float32Array;
  private readonly pylonRingMat: THREE.LineBasicMaterial;

  private readonly pylonLinkLines: THREE.LineSegments;
  private readonly pylonLinkPositions: Float32Array;
  private readonly pylonLinkMat: THREE.LineBasicMaterial;

  // Reusable scratch math objects (zero per-frame GC churn)
  private readonly dummyObj: THREE.Object3D;
  private readonly scratchColor: THREE.Color;
  private readonly colorValidFill: THREE.Color;
  private readonly colorValidRim: THREE.Color;
  private readonly colorInvalidFill: THREE.Color;
  private readonly colorInvalidRim: THREE.Color;
  private readonly colorCyanArrow: THREE.Color;
  private readonly colorEmeraldArrow: THREE.Color;
  private readonly colorWarnArrow: THREE.Color;

  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'WorldRendererRoot';

    this.staticGroup = new THREE.Group();
    this.staticGroup.name = 'StaticSectorTerrain';
    this.group.add(this.staticGroup);

    this.dynamicGroup = new THREE.Group();
    this.dynamicGroup.name = 'DynamicTerrainOverlays';
    this.group.add(this.dynamicGroup);

    this.cornerHeights = null;
    this.lastPowerChecksum = -1;
    this.quartzSpireMat = null;
    this.vitaBulbMat = null;

    this.dummyObj = new THREE.Object3D();
    this.scratchColor = new THREE.Color();
    this.colorValidFill = new THREE.Color(0x10b981);
    this.colorValidRim = new THREE.Color(0x38bdf8);
    this.colorInvalidFill = new THREE.Color(0xf43f5e);
    this.colorInvalidRim = new THREE.Color(0xf59e0b);
    this.colorCyanArrow = new THREE.Color(0x38bdf8);
    this.colorEmeraldArrow = new THREE.Color(0x34d399);
    this.colorWarnArrow = new THREE.Color(0xfb7185);

    const white = new THREE.Color(0xffffff);

    // 1. Power Coverage InstancedMesh
    const powerPadGeo = new THREE.PlaneGeometry(0.88, 0.88);
    powerPadGeo.rotateX(-Math.PI * 0.5);
    this.powerOverlayMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    this.powerOverlayMesh = new THREE.InstancedMesh(
      powerPadGeo,
      this.powerOverlayMat,
      TOTAL_TILES
    );
    this.powerOverlayMesh.count = 0;
    this.powerOverlayMesh.frustumCulled = false;
    this.powerOverlayMesh.renderOrder = 2;
    this.powerOverlayMesh.visible = false;
    this.dynamicGroup.add(this.powerOverlayMesh);

    // 2. Footprint Preview Translucent Volume Boxes
    const unitBoxGeo = new THREE.BoxGeometry(0.96, 1, 0.96);
    unitBoxGeo.translate(0, 0.5, 0);
    this.previewBoxMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    this.previewBoxMesh = new THREE.InstancedMesh(
      unitBoxGeo,
      this.previewBoxMat,
      MAX_PREVIEW_INSTANCES
    );
    this.previewBoxMesh.setColorAt(0, white);
    this.previewBoxMesh.count = 0;
    this.previewBoxMesh.frustumCulled = false;
    this.previewBoxMesh.renderOrder = 4;
    this.dynamicGroup.add(this.previewBoxMesh);

    // 3. Footprint Preview Crisp Ground Rim Frames
    const frameGeo = createHollowFrameGeometry();
    this.previewFrameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.previewFrameMesh = new THREE.InstancedMesh(
      frameGeo,
      this.previewFrameMat,
      MAX_PREVIEW_INSTANCES
    );
    this.previewFrameMesh.setColorAt(0, white);
    this.previewFrameMesh.count = 0;
    this.previewFrameMesh.frustumCulled = false;
    this.previewFrameMesh.renderOrder = 5;
    this.dynamicGroup.add(this.previewFrameMesh);

    // 4. Prominent 3D Directional Arrows / Belt Chevrons
    const arrowGeo = createDirectionalArrowGeometry();
    this.previewArrowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    this.previewArrowMesh = new THREE.InstancedMesh(
      arrowGeo,
      this.previewArrowMat,
      MAX_PREVIEW_INSTANCES
    );
    this.previewArrowMesh.setColorAt(0, white);
    this.previewArrowMesh.count = 0;
    this.previewArrowMesh.frustumCulled = false;
    this.previewArrowMesh.renderOrder = 6;
    this.dynamicGroup.add(this.previewArrowMesh);

    // 5. Single Hovered Building 3D Wireframe Cage
    const wireUnitBox = new THREE.BoxGeometry(0.97, 1, 0.97);
    wireUnitBox.translate(0, 0.5, 0);
    const wireEdges = new THREE.EdgesGeometry(wireUnitBox);
    wireUnitBox.dispose();
    this.singleHoverWireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.singleHoverWire = new THREE.LineSegments(wireEdges, this.singleHoverWireMat);
    this.singleHoverWire.visible = false;
    this.singleHoverWire.renderOrder = 6;
    this.dynamicGroup.add(this.singleHoverWire);

    // 6. Box-Select 3D Marquee
    const marqueeBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    marqueeBoxGeo.translate(0, 0.5, 0);
    this.marqueeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    this.marqueeMesh = new THREE.Mesh(marqueeBoxGeo, this.marqueeMat);
    this.marqueeMesh.visible = false;
    this.marqueeMesh.renderOrder = 4;
    this.dynamicGroup.add(this.marqueeMesh);

    const marqueeEdges = new THREE.EdgesGeometry(marqueeBoxGeo);
    this.marqueeWireMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.marqueeWire = new THREE.LineSegments(marqueeEdges, this.marqueeWireMat);
    this.marqueeWire.visible = false;
    this.marqueeWire.renderOrder = 6;
    this.dynamicGroup.add(this.marqueeWire);

    // 7. Relay Pylon Ground Coverage Ring (drapes across stepped elevations)
    this.pylonRingPositions = new Float32Array(PYLON_RING_SEGMENTS * 3);
    const pylonRingGeo = new THREE.BufferGeometry();
    pylonRingGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.pylonRingPositions, 3)
    );
    this.pylonRingMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.pylonRingLine = new THREE.LineLoop(pylonRingGeo, this.pylonRingMat);
    this.pylonRingLine.frustumCulled = false;
    this.pylonRingLine.visible = false;
    this.pylonRingLine.renderOrder = 6;
    this.dynamicGroup.add(this.pylonRingLine);

    // 8. Relay Pylon Neighbor Link Preview Beams
    this.pylonLinkPositions = new Float32Array(MAX_PYLON_PREVIEW_LINKS * 2 * 3);
    const pylonLinkGeo = new THREE.BufferGeometry();
    pylonLinkGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.pylonLinkPositions, 3)
    );
    this.pylonLinkMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.pylonLinkLines = new THREE.LineSegments(pylonLinkGeo, this.pylonLinkMat);
    this.pylonLinkLines.frustumCulled = false;
    this.pylonLinkLines.visible = false;
    this.pylonLinkLines.renderOrder = 6;
    this.dynamicGroup.add(this.pylonLinkLines);
  }

  buildStaticTerrain(state: WorldState): void {
    this.clearStaticGroup();
    this.lastPowerChecksum = -1;

    // Step 1: Compute exact per-tile 4-corner heights [NW, NE, SE, SW]
    // so plateau ramps slope seamlessly across adjacent elevations.
    const corners = new Float32Array(TOTAL_TILES * 4);
    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        const baseY = state.elevations[idx] * ELEVATION_HEIGHT;
        const cBase = idx * 4;

        if (state.ramps[idx] !== 1) {
          corners[cBase] = baseY;
          corners[cBase + 1] = baseY;
          corners[cBase + 2] = baseY;
          corners[cBase + 3] = baseY;
          continue;
        }

        // Find contiguous ramp span along N-S and E-W
        let zStart = z;
        while (zStart > 0 && state.ramps[tileIdx(x, zStart - 1)] === 1) {
          zStart--;
        }
        let zEnd = z;
        while (zEnd < MAP_SIZE - 1 && state.ramps[tileIdx(x, zEnd + 1)] === 1) {
          zEnd++;
        }
        const elevN = zStart > 0 ? state.elevations[tileIdx(x, zStart - 1)] : state.elevations[idx];
        const elevS =
          zEnd < MAP_SIZE - 1 ? state.elevations[tileIdx(x, zEnd + 1)] : state.elevations[idx];

        let xStart = x;
        while (xStart > 0 && state.ramps[tileIdx(xStart - 1, z)] === 1) {
          xStart--;
        }
        let xEnd = x;
        while (xEnd < MAP_SIZE - 1 && state.ramps[tileIdx(xEnd + 1, z)] === 1) {
          xEnd++;
        }
        const elevW = xStart > 0 ? state.elevations[tileIdx(xStart - 1, z)] : state.elevations[idx];
        const elevE =
          xEnd < MAP_SIZE - 1 ? state.elevations[tileIdx(xEnd + 1, z)] : state.elevations[idx];

        if (elevN !== elevS) {
          const span = zEnd - zStart + 1;
          const yN = THREE.MathUtils.lerp(elevN, elevS, (z - zStart) / span) * ELEVATION_HEIGHT;
          const yS =
            THREE.MathUtils.lerp(elevN, elevS, (z + 1 - zStart) / span) * ELEVATION_HEIGHT;
          corners[cBase] = yN; // NW
          corners[cBase + 1] = yN; // NE
          corners[cBase + 2] = yS; // SE
          corners[cBase + 3] = yS; // SW
        } else if (elevW !== elevE) {
          const span = xEnd - xStart + 1;
          const yW = THREE.MathUtils.lerp(elevW, elevE, (x - xStart) / span) * ELEVATION_HEIGHT;
          const yE =
            THREE.MathUtils.lerp(elevW, elevE, (x + 1 - xStart) / span) * ELEVATION_HEIGHT;
          corners[cBase] = yW; // NW
          corners[cBase + 1] = yE; // NE
          corners[cBase + 2] = yE; // SE
          corners[cBase + 3] = yW; // SW
        } else {
          corners[cBase] = baseY;
          corners[cBase + 1] = baseY;
          corners[cBase + 2] = baseY;
          corners[cBase + 3] = baseY;
        }
      }
    }
    this.cornerHeights = corners;

    // Step 2: Assemble merged terrain BufferGeometry (top faces + sloped ramps + rock cliff strata walls)
    const positions: number[] = [];
    const normals: number[] = [];
    const colors: number[] = [];

    const zone0Base = new THREE.Color(0x273346); // Dark basalt/obsidian industrial slate
    const zone1Base = new THREE.Color(0x5b4a3b); // Weathered canyon gunmetal/ochre-slate
    const zone2Base = new THREE.Color(0x647890); // High-altitude frosty tungsten/slate peak
    const rampDeckColor = new THREE.Color(0x475569);
    const rampCurbColor = new THREE.Color(0x7c5e3c);

    const ferriumGroundTint = new THREE.Color(0x5c3418);
    const quartzGroundTint = new THREE.Color(0x244c63);
    const vitaGroundTint = new THREE.Color(0x184737);

    const cliffTopCol = new THREE.Color();
    const cliffMidCol = new THREE.Color();
    const cliffBotCol = new THREE.Color();
    const tileCol = new THREE.Color();

    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vC = new THREE.Vector3();
    const edge1 = new THREE.Vector3();
    const edge2 = new THREE.Vector3();
    const faceNorm = new THREE.Vector3();

    const pushQuad = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      cx: number,
      cy: number,
      cz: number,
      dx: number,
      dy: number,
      dz: number,
      cTop: THREE.Color,
      cBot: THREE.Color
    ): void => {
      vA.set(ax, ay, az);
      vB.set(bx, by, bz);
      vC.set(cx, cy, cz);
      edge1.subVectors(vB, vA);
      edge2.subVectors(vC, vA);
      faceNorm.crossVectors(edge1, edge2);
      if (faceNorm.lengthSq() < 1e-10) return;
      faceNorm.normalize();

      const nx = faceNorm.x;
      const ny = faceNorm.y;
      const nz = faceNorm.z;

      // Triangle 1: A -> B -> C
      positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      colors.push(
        cTop.r,
        cTop.g,
        cTop.b,
        cBot.r,
        cBot.g,
        cBot.b,
        cBot.r,
        cBot.g,
        cBot.b
      );

      // Triangle 2: A -> C -> D
      positions.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      colors.push(
        cTop.r,
        cTop.g,
        cTop.b,
        cBot.r,
        cBot.g,
        cBot.b,
        cTop.r,
        cTop.g,
        cTop.b
      );
    };

    const emitStrataWall = (
      lx: number,
      lz: number,
      rx: number,
      rz: number,
      topL: number,
      topR: number,
      botL: number,
      botR: number,
      elev: number,
      salt: number
    ): void => {
      const tL = Math.max(topL, botL);
      const tR = Math.max(topR, botR);
      const maxDrop = Math.max(tL - botL, tR - botR);
      if (maxDrop <= 0.002) return;

      const jitter = (salt - 0.5) * 0.015;
      if (elev >= 2) {
        cliffTopCol.setHex(0x6e829b).offsetHSL(0, 0, jitter);
        cliffMidCol.setHex(0x4b596b).offsetHSL(0, 0, jitter);
        cliffBotCol.setHex(0x232d3b).offsetHSL(0, 0, jitter);
      } else if (elev === 1) {
        cliffTopCol.setHex(0x695443).offsetHSL(0, 0, jitter);
        cliffMidCol.setHex(0x4a3a2f).offsetHSL(0, 0, jitter);
        cliffBotCol.setHex(0x1f2530).offsetHSL(0, 0, jitter);
      } else {
        cliffTopCol.setHex(0x2c394d).offsetHSL(0, 0, jitter);
        cliffMidCol.setHex(0x1e2736).offsetHSL(0, 0, jitter);
        cliffBotCol.setHex(0x111722).offsetHSL(0, 0, jitter);
      }

      // 3-band geological strata shading from cliff rim down to shadowed foot
      const y1L = THREE.MathUtils.lerp(tL, botL, 0.25);
      const y1R = THREE.MathUtils.lerp(tR, botR, 0.25);
      const y2L = THREE.MathUtils.lerp(tL, botL, 0.68);
      const y2R = THREE.MathUtils.lerp(tR, botR, 0.68);

      pushQuad(lx, tL, lz, lx, y1L, lz, rx, y1R, rz, rx, tR, rz, cliffTopCol, cliffMidCol);
      pushQuad(lx, y1L, lz, lx, y2L, lz, rx, y2R, rz, rx, y1R, rz, cliffMidCol, cliffMidCol);
      pushQuad(lx, y2L, lz, lx, botL, lz, rx, botR, rz, rx, y2R, rz, cliffMidCol, cliffBotCol);
    };

    const ferriumTiles: Array<[number, number]> = [];
    const quartzTiles: Array<[number, number]> = [];
    const vitaTiles: Array<[number, number]> = [];

    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        const elev = state.elevations[idx];
        const isRamp = state.ramps[idx] === 1;
        const res = state.resources[idx];

        if (res === 'ferrium') ferriumTiles.push([x, z]);
        else if (res === 'quartz') quartzTiles.push([x, z]);
        else if (res === 'vita_patch') vitaTiles.push([x, z]);

        const cBase = idx * 4;
        const hNW = corners[cBase];
        const hNE = corners[cBase + 1];
        const hSE = corners[cBase + 2];
        const hSW = corners[cBase + 3];

        // Subtle grid-cell tonal variation + geological macro wave
        const hash = tileHash(x, z);
        const checker = ((x + z) & 1) === 0 ? 1 : -1;
        const macro = Math.sin(x * 0.17 + z * 0.11) * 0.5 + Math.cos(x * 0.09 - z * 0.19) * 0.5;

        if (isRamp) {
          tileCol.copy(rampDeckColor);
          const isRampEdge =
            (inBounds(x - 1, z) && state.ramps[tileIdx(x - 1, z)] === 0 &&
              inBounds(x + 1, z) && state.ramps[tileIdx(x + 1, z)] === 1) ||
            (inBounds(x + 1, z) && state.ramps[tileIdx(x + 1, z)] === 0 &&
              inBounds(x - 1, z) && state.ramps[tileIdx(x - 1, z)] === 1) ||
            (inBounds(x, z - 1) && state.ramps[tileIdx(x, z - 1)] === 0 &&
              inBounds(x, z + 1) && state.ramps[tileIdx(x, z + 1)] === 1) ||
            (inBounds(x, z + 1) && state.ramps[tileIdx(x, z + 1)] === 0 &&
              inBounds(x, z - 1) && state.ramps[tileIdx(x, z - 1)] === 1);
          if (isRampEdge) {
            tileCol.lerp(rampCurbColor, 0.35);
          }
          tileCol.offsetHSL(0, 0, checker * 0.0032 + (hash - 0.5) * 0.005);
        } else {
          if (elev === 0) tileCol.copy(zone0Base);
          else if (elev === 1) tileCol.copy(zone1Base);
          else tileCol.copy(zone2Base);

          let lumDelta = checker * 0.0026 + (hash - 0.5) * 0.005 + macro * 0.004;

          // Subtle rim highlight along plateau cliff lips & soft AO at cliff bases
          const nElevN = z > 0 ? state.elevations[tileIdx(x, z - 1)] : elev;
          const nElevS = z < MAP_SIZE - 1 ? state.elevations[tileIdx(x, z + 1)] : elev;
          const nElevW = x > 0 ? state.elevations[tileIdx(x - 1, z)] : elev;
          const nElevE = x < MAP_SIZE - 1 ? state.elevations[tileIdx(x + 1, z)] : elev;

          if (nElevN < elev || nElevS < elev || nElevW < elev || nElevE < elev) {
            lumDelta += 0.026;
          } else if (nElevN > elev || nElevS > elev || nElevW > elev || nElevE > elev) {
            lumDelta -= 0.022;
          }

          tileCol.offsetHSL(0, 0, lumDelta);

          if (res === 'ferrium') {
            tileCol.lerp(ferriumGroundTint, 0.48);
          } else if (res === 'quartz') {
            tileCol.lerp(quartzGroundTint, 0.42);
          } else if (res === 'vita_patch') {
            tileCol.lerp(vitaGroundTint, 0.5);
          }
        }

        // Top tile quad (CCW from above: NW -> SW -> SE -> NE)
        pushQuad(
          x,
          hNW,
          z,
          x,
          hSW,
          z + 1,
          x + 1,
          hSE,
          z + 1,
          x + 1,
          hNE,
          z,
          tileCol,
          tileCol
        );

        // North edge wall (facing -Z: Left = NE(x+1,z), Right = NW(x,z))
        const nbNorthBase = z > 0 ? tileIdx(x, z - 1) * 4 : -1;
        const bNorthL = nbNorthBase >= 0 ? corners[nbNorthBase + 2] : DIORAMA_SKIRT_Y;
        const bNorthR = nbNorthBase >= 0 ? corners[nbNorthBase + 3] : DIORAMA_SKIRT_Y;
        if (hNE > bNorthL + 0.002 || hNW > bNorthR + 0.002) {
          emitStrataWall(x + 1, z, x, z, hNE, hNW, bNorthL, bNorthR, elev, hash);
        }

        // South edge wall (facing +Z: Left = SW(x,z+1), Right = SE(x+1,z+1))
        const nbSouthBase = z < MAP_SIZE - 1 ? tileIdx(x, z + 1) * 4 : -1;
        const bSouthL = nbSouthBase >= 0 ? corners[nbSouthBase] : DIORAMA_SKIRT_Y;
        const bSouthR = nbSouthBase >= 0 ? corners[nbSouthBase + 1] : DIORAMA_SKIRT_Y;
        if (hSW > bSouthL + 0.002 || hSE > bSouthR + 0.002) {
          emitStrataWall(x, z + 1, x + 1, z + 1, hSW, hSE, bSouthL, bSouthR, elev, hash);
        }

        // East edge wall (facing +X: Left = SE(x+1,z+1), Right = NE(x+1,z))
        const nbEastBase = x < MAP_SIZE - 1 ? tileIdx(x + 1, z) * 4 : -1;
        const bEastL = nbEastBase >= 0 ? corners[nbEastBase + 3] : DIORAMA_SKIRT_Y;
        const bEastR = nbEastBase >= 0 ? corners[nbEastBase] : DIORAMA_SKIRT_Y;
        if (hSE > bEastL + 0.002 || hNE > bEastR + 0.002) {
          emitStrataWall(x + 1, z + 1, x + 1, z, hSE, hNE, bEastL, bEastR, elev, hash);
        }

        // West edge wall (facing -X: Left = NW(x,z), Right = SW(x,z+1))
        const nbWestBase = x > 0 ? tileIdx(x - 1, z) * 4 : -1;
        const bWestL = nbWestBase >= 0 ? corners[nbWestBase + 1] : DIORAMA_SKIRT_Y;
        const bWestR = nbWestBase >= 0 ? corners[nbWestBase + 2] : DIORAMA_SKIRT_Y;
        if (hNW > bWestL + 0.002 || hSW > bWestR + 0.002) {
          emitStrataWall(x, z, x, z + 1, hNW, hSW, bWestL, bWestR, elev, hash);
        }
      }
    }

    const terrainGeo = new THREE.BufferGeometry();
    terrainGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    terrainGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    terrainGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    terrainGeo.computeBoundingSphere();

    const terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.87,
      metalness: 0.1,
    });

    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.name = 'SectorTerrainMesh';
    terrainMesh.receiveShadow = true;
    this.staticGroup.add(terrainMesh);

    // Step 3: Build Instanced 3D Resource Node Props
    this.buildResourceProps(state, ferriumTiles, quartzTiles, vitaTiles);
  }

  updateDynamicOverlays(
    state: WorldState,
    tools: ClientToolState,
    elapsedSec: number
  ): void {
    // Subtle bioluminescent & crystal shimmer on static resource props
    if (this.quartzSpireMat) {
      this.quartzSpireMat.emissiveIntensity = 0.58 + 0.14 * Math.sin(elapsedSec * 2.1);
    }
    if (this.vitaBulbMat) {
      this.vitaBulbMat.emissiveIntensity = 0.62 + 0.18 * Math.sin(elapsedSec * 2.7 + 1.1);
    }

    // 1. Power Coverage Overlay
    const showPower =
      tools.cameraMode === 'architect' ||
      tools.showPowerOverlay ||
      (tools.activeTool !== null && POWER_OVERLAY_TOOLS.has(tools.activeTool));

    this.powerOverlayMesh.visible = showPower;
    if (showPower) {
      this.syncPowerOverlayInstances(state);
      const pulse = 0.17 + 0.06 * Math.sin(elapsedSec * 3.2);
      this.powerOverlayMat.opacity = pulse;
    }

    // Reset per-frame dynamic preview visibility before populating active branch
    let boxCount = 0;
    let frameCount = 0;
    let arrowCount = 0;
    this.singleHoverWire.visible = false;
    this.marqueeMesh.visible = false;
    this.marqueeWire.visible = false;
    this.pylonRingLine.visible = false;
    this.pylonLinkLines.visible = false;

    const hoverPulse = 0.5 + 0.5 * Math.sin(elapsedSec * 4.5);

    const pushPreviewBox = (
      tx: number,
      tz: number,
      w: number,
      h: number,
      boxHeight: number,
      valid: boolean
    ): number => {
      const groundY = this.getMaxFootprintHeight(state, tx, tz, w, h);
      if (boxCount < MAX_PREVIEW_INSTANCES) {
        this.dummyObj.position.set(tx + w * 0.5, groundY + 0.025, tz + h * 0.5);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(w, boxHeight, h);
        this.dummyObj.updateMatrix();
        this.previewBoxMesh.setMatrixAt(boxCount, this.dummyObj.matrix);
        this.previewBoxMesh.setColorAt(
          boxCount,
          valid ? this.colorValidFill : this.colorInvalidFill
        );
        boxCount++;
      }

      if (frameCount < MAX_PREVIEW_INSTANCES) {
        this.dummyObj.position.set(tx + w * 0.5, groundY + 0.03, tz + h * 0.5);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(w, 1, h);
        this.dummyObj.updateMatrix();
        this.previewFrameMesh.setMatrixAt(frameCount, this.dummyObj.matrix);
        this.previewFrameMesh.setColorAt(
          frameCount,
          valid ? this.colorValidRim : this.colorInvalidRim
        );
        frameCount++;
      }

      return groundY;
    };

    const pushDirectionalArrow = (
      wx: number,
      wy: number,
      wz: number,
      dir: Dir,
      scale: number,
      color: THREE.Color
    ): void => {
      if (arrowCount >= MAX_PREVIEW_INSTANCES) return;
      this.dummyObj.position.set(wx, wy, wz);
      // 0=N (-Z), 1=E (+X), 2=S (+Z), 3=W (-X)
      this.dummyObj.rotation.set(0, -dir * (Math.PI * 0.5), 0);
      this.dummyObj.scale.set(scale, scale, scale);
      this.dummyObj.updateMatrix();
      this.previewArrowMesh.setMatrixAt(arrowCount, this.dummyObj.matrix);
      this.previewArrowMesh.setColorAt(arrowCount, color);
      arrowCount++;
    };

    // 2. Hover & Ghost Placement Preview
    if (tools.dragBeltPath.length > 0) {
      const limit = Math.min(tools.dragBeltPath.length, MAX_PREVIEW_INSTANCES);
      for (let i = 0; i < limit; i++) {
        const node = tools.dragBeltPath[i];
        const check = canPlaceBuilding(state, 'belt', node.x, node.z, {
          allowReplaceBelt: true,
          ignoreGhost: true,
        });
        const groundY = pushPreviewBox(node.x, node.z, 1, 1, 0.24, check.ok);
        pushDirectionalArrow(
          node.x + 0.5,
          groundY + 0.22,
          node.z + 0.5,
          node.dir,
          0.72,
          check.ok ? this.colorCyanArrow : this.colorWarnArrow
        );
      }
    } else if (tools.activeBlueprint) {
      for (const entry of tools.activeBlueprint.entries) {
        let rdx = entry.dx;
        let rdz = entry.dz;
        for (let r = 0; r < tools.rotation; r++) {
          const tmp = rdx;
          rdx = -rdz;
          rdz = tmp;
        }
        const bDir = rotateDir(entry.dir, tools.rotation);
        const bx = tools.hoverTileX + rdx;
        const bz = tools.hoverTileZ + rdz;
        const def = BUILDINGS[entry.type];

        const unlocked = isBuildingUnlocked(state, entry.type);
        const check = unlocked
          ? canPlaceBuilding(state, entry.type, bx, bz, {
              allowReplaceBelt: true,
              ignoreGhost: def.w === 1 && def.h === 1,
            })
          : { ok: false };

        const hgt = def.w === 1 && def.h === 1 ? 0.34 : 0.95;
        const groundY = pushPreviewBox(bx, bz, def.w, def.h, hgt, check.ok);

        const outOffset = def.w * 0.32;
        pushDirectionalArrow(
          bx + def.w * 0.5 + DIR_DX[bDir] * outOffset,
          groundY + hgt + 0.08,
          bz + def.h * 0.5 + DIR_DZ[bDir] * outOffset,
          bDir,
          def.w > 1 ? 0.88 : 0.68,
          check.ok ? this.colorCyanArrow : this.colorWarnArrow
        );
      }
    } else if (tools.boxSelectStart) {
      const minX = Math.max(0, Math.min(tools.boxSelectStart.x, tools.hoverTileX));
      const maxX = Math.min(MAP_SIZE - 1, Math.max(tools.boxSelectStart.x, tools.hoverTileX));
      const minZ = Math.max(0, Math.min(tools.boxSelectStart.z, tools.hoverTileZ));
      const maxZ = Math.min(MAP_SIZE - 1, Math.max(tools.boxSelectStart.z, tools.hoverTileZ));

      const spanW = maxX - minX + 1;
      const spanH = maxZ - minZ + 1;
      const baseElevY = this.getMaxFootprintHeight(
        state,
        minX,
        minZ,
        Math.min(spanW, 24),
        Math.min(spanH, 24)
      );
      const marqueeColor = tools.activeTool === 'demolish' ? 0xfb7185 : 0x38bdf8;

      this.marqueeMat.color.setHex(marqueeColor);
      this.marqueeMat.opacity = 0.14 + 0.05 * hoverPulse;
      this.marqueeWireMat.color.setHex(marqueeColor);

      this.marqueeMesh.position.set(minX + spanW * 0.5, baseElevY + 0.03, minZ + spanH * 0.5);
      this.marqueeMesh.scale.set(spanW, 0.85, spanH);
      this.marqueeMesh.visible = true;

      this.marqueeWire.position.copy(this.marqueeMesh.position);
      this.marqueeWire.scale.copy(this.marqueeMesh.scale);
      this.marqueeWire.visible = true;
    } else if (
      tools.activeTool &&
      tools.activeTool !== 'demolish' &&
      tools.activeTool !== 'copy_bp'
    ) {
      const bType: BuildingType = tools.activeTool;
      const def = BUILDINGS[bType];
      const tx = tools.hoverTileX;
      const tz = tools.hoverTileZ;

      let valid = isBuildingUnlocked(state, bType);
      if (valid) {
        const check = canPlaceBuilding(state, bType, tx, tz, {
          allowReplaceBelt: true,
          ignoreGhost: def.w === 1 && def.h === 1,
        });
        valid = check.ok;
      }

      const boxHeight =
        bType === 'relay_pylon'
          ? 1.55
          : bType === 'pulse_turret'
            ? 1.15
            : def.w > 1 || def.h > 1
              ? 1.05
              : 0.34;

      const groundY = pushPreviewBox(tx, tz, def.w, def.h, boxHeight, valid);

      // Crisp 3D wireframe outline around hovered machine footprint
      this.singleHoverWire.position.set(tx + def.w * 0.5, groundY + 0.025, tz + def.h * 0.5);
      this.singleHoverWire.scale.set(def.w, boxHeight, def.h);
      this.singleHoverWireMat.color.copy(valid ? this.colorValidRim : this.colorInvalidRim);
      this.singleHoverWireMat.opacity = 0.78 + 0.2 * hoverPulse;
      this.singleHoverWire.visible = true;

      // Prominent animated 3D directional arrow showing output rotation (0=N, 1=E, 2=S, 3=W)
      const slide = 0.07 * Math.sin(elapsedSec * 5.2);
      const frontDist = (def.w * 0.5 + 0.34 + slide) * (def.w > 1 ? 1 : 0.82);
      const arrowX = tx + def.w * 0.5 + DIR_DX[tools.rotation] * frontDist;
      const arrowZ = tz + def.h * 0.5 + DIR_DZ[tools.rotation] * frontDist;
      const arrowY = groundY + Math.min(0.55, boxHeight * 0.65) + 0.14;

      pushDirectionalArrow(
        arrowX,
        arrowY,
        arrowZ,
        tools.rotation,
        def.w > 1 ? 1.08 : 0.84,
        valid ? this.colorEmeraldArrow : this.colorWarnArrow
      );

      // Relay Pylon: render ground coverage ring of radius PYLON_POWER_RADIUS + link tether preview
      if (bType === 'relay_pylon') {
        this.updatePylonPreviewRingAndLinks(state, tx + 0.5, tz + 0.5, valid, hoverPulse);
      }
    } else if (tools.activeTool === 'demolish') {
      const tx = tools.hoverTileX;
      const tz = tools.hoverTileZ;
      if (inBounds(tx, tz)) {
        const idx = tileIdx(tx, tz);
        const bId = state.buildingGrid[idx];
        const gId = state.ghostGrid[idx];
        const target = bId > 0 ? state.buildings[bId] : gId > 0 ? state.ghosts[gId] : null;
        if (target) {
          pushPreviewBox(target.x, target.z, target.w, target.h, 0.9, false);
        } else {
          pushPreviewBox(tx, tz, 1, 1, 0.22, false);
        }
      }
    }

    // Flush instanced preview buffers
    this.previewBoxMesh.count = boxCount;
    if (boxCount > 0) {
      this.previewBoxMesh.instanceMatrix.needsUpdate = true;
      if (this.previewBoxMesh.instanceColor) {
        this.previewBoxMesh.instanceColor.needsUpdate = true;
      }
      this.previewBoxMat.opacity = 0.22 + 0.08 * hoverPulse;
    }

    this.previewFrameMesh.count = frameCount;
    if (frameCount > 0) {
      this.previewFrameMesh.instanceMatrix.needsUpdate = true;
      if (this.previewFrameMesh.instanceColor) {
        this.previewFrameMesh.instanceColor.needsUpdate = true;
      }
    }

    this.previewArrowMesh.count = arrowCount;
    if (arrowCount > 0) {
      this.previewArrowMesh.instanceMatrix.needsUpdate = true;
      if (this.previewArrowMesh.instanceColor) {
        this.previewArrowMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private buildResourceProps(
    state: WorldState,
    ferriumTiles: Array<[number, number]>,
    quartzTiles: Array<[number, number]>,
    vitaTiles: Array<[number, number]>
  ): void {
    const rockGeo = createCraterRockGeometry();
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x333842,
      roughness: 0.9,
      metalness: 0.15,
      flatShading: true,
    });

    const mineralTiles = [...ferriumTiles, ...quartzTiles];
    if (mineralTiles.length > 0) {
      const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, mineralTiles.length);
      rockInst.castShadow = true;
      rockInst.receiveShadow = true;

      for (let i = 0; i < mineralTiles.length; i++) {
        const [tx, tz] = mineralTiles[i];
        const h1 = tileHash(tx, tz);
        const h2 = tileHash2(tx, tz, 17);
        const wx = tx + 0.5 + (h1 - 0.5) * 0.22;
        const wz = tz + 0.5 + (h2 - 0.5) * 0.22;
        const wy = this.sampleSurfaceHeight(state, wx, wz);

        this.dummyObj.position.set(wx, wy, wz);
        this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
        const s = 0.8 + h2 * 0.42;
        this.dummyObj.scale.set(s, s, s);
        this.dummyObj.updateMatrix();
        rockInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      rockInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(rockInst);
    } else {
      rockGeo.dispose();
      rockMat.dispose();
    }

    // Ferrium Ore: metallic amber/copper crystalline clusters
    if (ferriumTiles.length > 0) {
      const ferriumGeo = createFerriumClusterGeometry();
      const ferriumMat = new THREE.MeshStandardMaterial({
        color: 0xd97706,
        emissive: 0x78350f,
        emissiveIntensity: 0.34,
        metalness: 0.72,
        roughness: 0.28,
        flatShading: true,
      });
      const ferriumInst = new THREE.InstancedMesh(
        ferriumGeo,
        ferriumMat,
        ferriumTiles.length
      );
      ferriumInst.castShadow = true;
      ferriumInst.receiveShadow = true;
      ferriumInst.setColorAt(0, new THREE.Color(0xffffff));

      for (let i = 0; i < ferriumTiles.length; i++) {
        const [tx, tz] = ferriumTiles[i];
        const h1 = tileHash(tx, tz);
        const h2 = tileHash2(tx, tz, 31);
        const wx = tx + 0.5 + (h1 - 0.5) * 0.24;
        const wz = tz + 0.5 + (h2 - 0.5) * 0.24;
        const wy = this.sampleSurfaceHeight(state, wx, wz);

        this.dummyObj.position.set(wx, wy, wz);
        this.dummyObj.rotation.set(0, h2 * Math.PI * 2, 0);
        const s = 0.78 + h1 * 0.45;
        this.dummyObj.scale.set(s, s * (0.9 + h2 * 0.3), s);
        this.dummyObj.updateMatrix();
        ferriumInst.setMatrixAt(i, this.dummyObj.matrix);

        this.scratchColor.setHex(0xffffff).offsetHSL((h1 - 0.5) * 0.03, 0, (h2 - 0.5) * 0.1);
        ferriumInst.setColorAt(i, this.scratchColor);
      }
      ferriumInst.instanceMatrix.needsUpdate = true;
      if (ferriumInst.instanceColor) ferriumInst.instanceColor.needsUpdate = true;
      this.staticGroup.add(ferriumInst);
    }

    // Aether Quartz: glowing translucent sky-cyan crystal spires
    if (quartzTiles.length > 0) {
      const quartzGeo = createQuartzClusterGeometry();
      this.quartzSpireMat = new THREE.MeshStandardMaterial({
        color: 0x7dd3fc,
        emissive: 0x0284c7,
        emissiveIntensity: 0.62,
        metalness: 0.22,
        roughness: 0.16,
        transparent: true,
        opacity: 0.88,
        flatShading: true,
      });
      const quartzInst = new THREE.InstancedMesh(
        quartzGeo,
        this.quartzSpireMat,
        quartzTiles.length
      );
      quartzInst.castShadow = true;
      quartzInst.receiveShadow = true;

      for (let i = 0; i < quartzTiles.length; i++) {
        const [tx, tz] = quartzTiles[i];
        const h1 = tileHash(tx, tz);
        const h2 = tileHash2(tx, tz, 53);
        const wx = tx + 0.5 + (h1 - 0.5) * 0.22;
        const wz = tz + 0.5 + (h2 - 0.5) * 0.22;
        const wy = this.sampleSurfaceHeight(state, wx, wz);

        this.dummyObj.position.set(wx, wy, wz);
        this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
        const s = 0.82 + h2 * 0.48;
        this.dummyObj.scale.set(s, s * (0.92 + h1 * 0.35), s);
        this.dummyObj.updateMatrix();
        quartzInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      quartzInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(quartzInst);
    }

    // Vita-Patch: organic mossy pads + bioluminescent emerald Vita-Pod bulbs
    if (vitaTiles.length > 0) {
      const padGeo = createVitaPadGeometry();
      const padMat = new THREE.MeshStandardMaterial({
        color: 0x065f46,
        emissive: 0x022c22,
        emissiveIntensity: 0.3,
        roughness: 0.88,
        metalness: 0.05,
        flatShading: true,
      });
      const padInst = new THREE.InstancedMesh(padGeo, padMat, vitaTiles.length);
      padInst.receiveShadow = true;

      const bulbGeo = createVitaBulbGeometry();
      this.vitaBulbMat = new THREE.MeshStandardMaterial({
        color: 0x34d399,
        emissive: 0x10b981,
        emissiveIntensity: 0.68,
        roughness: 0.28,
        metalness: 0.08,
      });
      const bulbInst = new THREE.InstancedMesh(bulbGeo, this.vitaBulbMat, vitaTiles.length);
      bulbInst.castShadow = true;

      for (let i = 0; i < vitaTiles.length; i++) {
        const [tx, tz] = vitaTiles[i];
        const h1 = tileHash(tx, tz);
        const h2 = tileHash2(tx, tz, 79);
        const wx = tx + 0.5 + (h1 - 0.5) * 0.2;
        const wz = tz + 0.5 + (h2 - 0.5) * 0.2;
        const wy = this.sampleSurfaceHeight(state, wx, wz);

        this.dummyObj.position.set(wx, wy, wz);
        this.dummyObj.rotation.set(0, h1 * Math.PI * 2, 0);
        const s = 0.84 + h2 * 0.36;
        this.dummyObj.scale.set(s, s, s);
        this.dummyObj.updateMatrix();

        padInst.setMatrixAt(i, this.dummyObj.matrix);
        bulbInst.setMatrixAt(i, this.dummyObj.matrix);
      }
      padInst.instanceMatrix.needsUpdate = true;
      bulbInst.instanceMatrix.needsUpdate = true;
      this.staticGroup.add(padInst);
      this.staticGroup.add(bulbInst);
    }
  }

  private syncPowerOverlayInstances(state: WorldState): void {
    // Compute lightweight rolling checksum so instance matrices only upload when powerGrid changes
    let checksum = 2166136261;
    let poweredCount = 0;
    const grid = state.powerGrid;
    for (let i = 0; i < TOTAL_TILES; i++) {
      if (grid[i] === 1) {
        checksum = Math.imul(checksum ^ i, 16777619);
        poweredCount++;
      }
    }
    checksum = (checksum ^ poweredCount) | 0;

    if (checksum === this.lastPowerChecksum) {
      return;
    }
    this.lastPowerChecksum = checksum;

    let writeIdx = 0;
    for (let z = 0; z < MAP_SIZE; z++) {
      for (let x = 0; x < MAP_SIZE; x++) {
        const idx = tileIdx(x, z);
        if (grid[idx] !== 1) continue;

        const wy = this.sampleSurfaceHeight(state, x + 0.5, z + 0.5) + 0.035;
        this.dummyObj.position.set(x + 0.5, wy, z + 0.5);
        this.dummyObj.rotation.set(0, 0, 0);
        this.dummyObj.scale.set(1, 1, 1);
        this.dummyObj.updateMatrix();
        this.powerOverlayMesh.setMatrixAt(writeIdx++, this.dummyObj.matrix);
      }
    }

    this.powerOverlayMesh.count = writeIdx;
    this.powerOverlayMesh.instanceMatrix.needsUpdate = true;
  }

  private updatePylonPreviewRingAndLinks(
    state: WorldState,
    cx: number,
    cz: number,
    valid: boolean,
    pulse: number
  ): void {
    // 1. Ground ring at radius PYLON_POWER_RADIUS conformed to stepped terrain
    for (let i = 0; i < PYLON_RING_SEGMENTS; i++) {
      const angle = (i / PYLON_RING_SEGMENTS) * Math.PI * 2;
      const rx = cx + Math.cos(angle) * PYLON_POWER_RADIUS;
      const rz = cz + Math.sin(angle) * PYLON_POWER_RADIUS;
      const ry = this.sampleSurfaceHeight(state, rx, rz) + 0.09;

      const base = i * 3;
      this.pylonRingPositions[base] = rx;
      this.pylonRingPositions[base + 1] = ry;
      this.pylonRingPositions[base + 2] = rz;
    }

    const ringAttr = this.pylonRingLine.geometry.getAttribute(
      'position'
    ) as THREE.BufferAttribute;
    ringAttr.needsUpdate = true;
    this.pylonRingMat.color.setHex(valid ? 0x38bdf8 : 0xf59e0b);
    this.pylonRingMat.opacity = 0.72 + 0.24 * pulse;
    this.pylonRingLine.visible = true;

    // 2. Preview overhead tether connections to closest power nodes within PYLON_LINK_RANGE
    const maxD2 = PYLON_LINK_RANGE * PYLON_LINK_RANGE;
    const candidates: Array<{ nx: number; nz: number; d2: number }> = [];

    for (const b of Object.values(state.buildings)) {
      if (
        b.type !== 'anchor_core' &&
        b.type !== 'outpost_alpha' &&
        b.type !== 'orbital_spire' &&
        b.type !== 'relay_pylon'
      ) {
        continue;
      }
      const nx = b.x + b.w * 0.5;
      const nz = b.z + b.h * 0.5;
      const dx = nx - cx;
      const dz = nz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.25 && d2 <= maxD2) {
        candidates.push({ nx, nz, d2 });
      }
    }

    candidates.sort((a, b) => a.d2 - b.d2);
    const linkCount = Math.min(3, candidates.length, MAX_PYLON_PREVIEW_LINKS);

    if (linkCount > 0) {
      const startY = this.sampleSurfaceHeight(state, cx, cz) + 1.45;
      for (let i = 0; i < linkCount; i++) {
        const c = candidates[i];
        const endY = this.sampleSurfaceHeight(state, c.nx, c.nz) + 1.45;
        const base = i * 6;
        this.pylonLinkPositions[base] = cx;
        this.pylonLinkPositions[base + 1] = startY;
        this.pylonLinkPositions[base + 2] = cz;
        this.pylonLinkPositions[base + 3] = c.nx;
        this.pylonLinkPositions[base + 4] = endY;
        this.pylonLinkPositions[base + 5] = c.nz;
      }
      const linkAttr = this.pylonLinkLines.geometry.getAttribute(
        'position'
      ) as THREE.BufferAttribute;
      linkAttr.needsUpdate = true;
      this.pylonLinkLines.geometry.setDrawRange(0, linkCount * 2);
      this.pylonLinkMat.opacity = 0.52 + 0.32 * pulse;
      this.pylonLinkLines.visible = true;
    }
  }

  private getMaxFootprintHeight(
    state: WorldState,
    x: number,
    z: number,
    w: number,
    h: number
  ): number {
    let maxY = -Infinity;
    for (let dz = 0; dz < h; dz++) {
      for (let dx = 0; dx < w; dx++) {
        const y = this.sampleSurfaceHeight(state, x + dx + 0.5, z + dz + 0.5);
        if (y > maxY) maxY = y;
      }
    }
    return Number.isFinite(maxY) ? maxY : 0;
  }

  private sampleSurfaceHeight(state: WorldState, wx: number, wz: number): number {
    const simY = terrainHeightAt(state, wx, wz);
    if (!this.cornerHeights) {
      return simY;
    }

    const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(wx)));
    const iz = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(wz)));
    const fx = THREE.MathUtils.clamp(wx - ix, 0, 1);
    const fz = THREE.MathUtils.clamp(wz - iz, 0, 1);

    const cBase = tileIdx(ix, iz) * 4;
    const hNW = this.cornerHeights[cBase];
    const hNE = this.cornerHeights[cBase + 1];
    const hSE = this.cornerHeights[cBase + 2];
    const hSW = this.cornerHeights[cBase + 3];

    const top = hNW + (hNE - hNW) * fx;
    const bot = hSW + (hSE - hSW) * fx;
    const meshY = top + (bot - top) * fz;

    return Math.max(simY, meshY);
  }

  private clearStaticGroup(): void {
    this.quartzSpireMat = null;
    this.vitaBulbMat = null;

    while (this.staticGroup.children.length > 0) {
      const child = this.staticGroup.children[0];
      this.staticGroup.remove(child);

      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    }
  }
}
