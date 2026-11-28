import * as THREE from 'three';
import { tileIdx } from '../shared/constants.ts';
import { BUILDINGS } from '../shared/registry.ts';
import type {
  BuildingEntity,
  BuildingType,
  CoopPing,
  EnemyEntity,
  GhostEntity,
  ItemId,
  PlayerEntity,
  SimEvent,
  WorldState,
} from '../shared/types.ts';
import { terrainHeightAt } from './clientTypes.ts';
import type { WorldLabelItem } from './clientTypes.ts';
import { getWorldTextures } from './textureLibrary.ts';
import {
  createUvBoxGeometry,
  createUvCylinderGeometry,
  getAtlasUvRect,
  remapGeometryToAtlasCell,
} from './uvAtlas.ts';
import type { FacilityAtlasCellId } from './uvAtlas.ts';

const MAX_PULSE_BEADS = 256;
const GRID_DRONE_POOL_SIZE = 6;
const INITIAL_VFX_MAT_POOL = 40;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

function getNodeAttachY(
  state: WorldState,
  buildingId: number,
  wx: number,
  wz: number
): number {
  const b = state.buildings[buildingId];
  const baseY = b
    ? terrainHeightAt(state, b.x + 0.5, b.z + 0.5)
    : terrainHeightAt(state, wx, wz);
  const offset = b && b.type !== 'relay_pylon' ? 3.2 : 3.5;
  return baseY + offset;
}

function sampleCatenaryY(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  t: number
): number {
  const dist = Math.hypot(bx - ax, bz - az);
  const sag = Math.min(1.1, 0.16 + dist * 0.032);
  const linearY = ay + (by - ay) * t;
  return linearY - sag * 4 * t * (1 - t);
}

function dampAngle(current: number, target: number, alpha: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * alpha;
}

function ghostHeightForType(type: BuildingType): number {
  switch (type) {
    case 'relay_pylon':
      return 3.6;
    case 'mining_rig':
    case 'refiner':
    case 'assembler':
    case 'thermal_bank':
      return 1.75;
    case 'planter':
      return 1.55;
    case 'pulse_turret':
      return 1.2;
    case 'stash_port':
      return 0.75;
    case 'belt_bridge':
      return 0.65;
    case 'splitter':
    case 'merger':
      return 0.48;
    case 'belt':
      return 0.24;
    default:
      return 2.2;
  }
}

function canAffordGhost(
  depot: Record<ItemId, number>,
  cost: Partial<Record<ItemId, number>>
): boolean {
  for (const [item, qty] of Object.entries(cost)) {
    if ((depot[item as ItemId] ?? 0) < (qty ?? 0)) {
      return false;
    }
  }
  return true;
}

function orientBeamBetween(
  mesh: THREE.Mesh,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  thickness: number,
  scratchDir: THREE.Vector3
): void {
  scratchDir.set(bx - ax, by - ay, bz - az);
  const len = scratchDir.length();
  if (len < 0.001) {
    mesh.visible = false;
    return;
  }
  mesh.visible = true;
  scratchDir.divideScalar(len);
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, scratchDir);
  mesh.scale.set(thickness, len, thickness);
}

function orientLimbSegment(
  mesh: THREE.Mesh,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  widthX: number,
  widthZ: number,
  scratchDir: THREE.Vector3
): void {
  scratchDir.set(bx - ax, by - ay, bz - az);
  const len = scratchDir.length();
  if (len < 0.001) return;
  scratchDir.divideScalar(len);
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, scratchDir);
  mesh.scale.set(widthX, len, widthZ);
}

function solveTwoBoneElbow(
  sx: number,
  sy: number,
  sz: number,
  hx: number,
  hy: number,
  hz: number,
  len1: number,
  len2: number,
  poleX: number,
  poleY: number,
  poleZ: number,
  outElbow: THREE.Vector3
): void {
  const dx = hx - sx;
  const dy = hy - sy;
  const dz = hz - sz;
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.abs(len1 - len2) + 0.01;
  const maxD = len1 + len2 - 0.004;
  const d = Math.max(minD, Math.min(maxD, rawDist));

  const invD = rawDist > 1e-5 ? 1 / rawDist : 0;
  const ux = rawDist > 1e-5 ? dx * invD : 0;
  const uy = rawDist > 1e-5 ? dy * invD : -1;
  const uz = rawDist > 1e-5 ? dz * invD : 0;

  const a = (len1 * len1 - len2 * len2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, len1 * len1 - a * a));

  const dot = poleX * ux + poleY * uy + poleZ * uz;
  let px = poleX - ux * dot;
  let py = poleY - uy * dot;
  let pz = poleZ - uz * dot;
  let pLen = Math.hypot(px, py, pz);
  if (pLen < 1e-5) {
    px = 0;
    py = -1;
    pz = 0;
    pLen = 1;
  } else {
    px /= pLen;
    py /= pLen;
    pz /= pLen;
  }

  outElbow.set(sx + ux * a + px * h, sy + uy * a + py * h, sz + uz * a + pz * h);
}

function createAtlasQuadGeometry(
  width: number,
  height: number,
  cell: FacilityAtlasCellId
): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(width, height);
  const { u0, v0, u1, v1 } = getAtlasUvRect(cell);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  // PlaneGeometry vertex order: 0:(left, top), 1:(right, top), 2:(left, bot), 3:(right, bot)
  uv.setXY(0, u0, v1);
  uv.setXY(1, u1, v1);
  uv.setXY(2, u0, v0);
  uv.setXY(3, u1, v0);
  uv.needsUpdate = true;
  return geo;
}

function createFeatheredPingPillarGeometry(): THREE.CylinderGeometry {
  const height = 9.2;
  const geo = new THREE.CylinderGeometry(0.16, 0.35, height, 20, 10, true);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 4);
  const halfH = height * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const normY = Math.max(0, Math.min(1, (y + halfH) / height));
    const fade = Math.pow(1 - normY, 1.9);
    const baseBoost = normY < 0.08 ? 0.85 + (normY / 0.08) * 0.15 : 1.0;
    const v = fade * baseBoost;
    colors[i * 4 + 0] = v;
    colors[i * 4 + 1] = v;
    colors[i * 4 + 2] = v;
    colors[i * 4 + 3] = fade;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  return geo;
}

interface VfxSharedAssets {
  // Base VFX / indicator primitives
  unitBox: THREE.BoxGeometry;
  unitCyl: THREE.CylinderGeometry;
  sphereGeo: THREE.SphereGeometry;
  octGeo: THREE.OctahedronGeometry;
  icosaCoreGeo: THREE.IcosahedronGeometry;
  spikeCone: THREE.ConeGeometry;
  ringFlat: THREE.RingGeometry;
  ringThin: THREE.RingGeometry;
  wardenTorusGeo: THREE.TorusGeometry;
  hoverTorusGeo: THREE.TorusGeometry;
  pingPillarGeo: THREE.CylinderGeometry;
  rotorDiscGeo: THREE.CylinderGeometry;
  beadGeo: THREE.SphereGeometry;

  // Semantic Atlas-UV Mapped Armor, Pioneer, ADA-7 & Drone Geometries
  atlasSlateBoxGeo: THREE.BoxGeometry;
  atlasAmberBoxGeo: THREE.BoxGeometry;
  atlasPlinthBoxGeo: THREE.BoxGeometry;
  atlasIvoryBoxGeo: THREE.BoxGeometry;
  atlasIvoryTrimBoxGeo: THREE.BoxGeometry;
  atlasExpeditionWeaveBoxGeo: THREE.BoxGeometry;
  atlasHighvoltBoxGeo: THREE.BoxGeometry;
  atlasStealthBoxGeo: THREE.BoxGeometry;
  atlasVermilionHazardBoxGeo: THREE.BoxGeometry;
  atlasBrassBoxGeo: THREE.BoxGeometry;
  atlasSteelCylGeo: THREE.CylinderGeometry;
  atlasAmberCylGeo: THREE.CylinderGeometry;
  atlasBrassCylGeo: THREE.CylinderGeometry;
  atlasStealthCylGeo: THREE.CylinderGeometry;
  atlasExpeditionWeaveCylGeo: THREE.CylinderGeometry;
  atlasCopperCylGeo: THREE.CylinderGeometry;
  atlasSlateSphereGeo: THREE.SphereGeometry;
  atlasIvorySphereGeo: THREE.SphereGeometry;

  pioneerPelvisGeo: THREE.BoxGeometry;
  pioneerThighGeo: THREE.BoxGeometry;
  pioneerShinGeo: THREE.BoxGeometry;
  pioneerBootGeo: THREE.BoxGeometry;
  pioneerCuirassGeo: THREE.BoxGeometry;
  pioneerChestPlateGeo: THREE.BoxGeometry;
  pioneerCoatFlapGeo: THREE.BoxGeometry;
  pioneerTabardGeo: THREE.BoxGeometry;
  pioneerPauldronGeo: THREE.BoxGeometry;
  pioneerPauldronTrimGeo: THREE.BoxGeometry;
  pioneerBackpackGeo: THREE.BoxGeometry;
  pioneerPackTelemetryGeo: THREE.PlaneGeometry;
  pioneerPackCellGeo: THREE.CylinderGeometry;
  pioneerPackRollGeo: THREE.CylinderGeometry;
  pioneerCarbineReceiverGeo: THREE.BoxGeometry;
  pioneerCarbineHandguardGeo: THREE.BoxGeometry;

  adaCoreHullGeo: THREE.CylinderGeometry;
  adaTopDomeGeo: THREE.SphereGeometry;
  adaSideCowlGeo: THREE.BoxGeometry;
  adaWaistBumperGeo: THREE.CylinderGeometry;
  adaChestBezelGeo: THREE.BoxGeometry;
  adaTelemetryQuadGeo: THREE.PlaneGeometry;
  adaRearPackGeo: THREE.BoxGeometry;
  adaThrusterSkirtGeo: THREE.CylinderGeometry;
  adaThrusterBellGeo: THREE.CylinderGeometry;
  adaHeadShellGeo: THREE.BoxGeometry;
  adaCrownBandGeo: THREE.BoxGeometry;
  adaEarBladeGeo: THREE.BoxGeometry;
  adaArmStrutGeo: THREE.BoxGeometry;
  adaBlasterShroudGeo: THREE.BoxGeometry;

  personalDroneCoreGeo: THREE.CylinderGeometry;
  personalDroneCapGeo: THREE.SphereGeometry;
  personalDroneWingletGeo: THREE.BoxGeometry;
  gridDroneFuselageGeo: THREE.BoxGeometry;
  gridDroneCanopyGeo: THREE.BoxGeometry;
  gridDroneBellyGeo: THREE.BoxGeometry;
  gridDroneCanardGeo: THREE.BoxGeometry;
  gridDroneStabilizerFinGeo: THREE.BoxGeometry;
  gridDroneRotorDuctGeo: THREE.CylinderGeometry;
  gridDroneWingletGeo: THREE.BoxGeometry;

  // Semantic Atlas-UV Mapped Corruption Creature & Nest Geometries
  chitinBoxGeo: THREE.BoxGeometry;
  chitinOctGeo: THREE.OctahedronGeometry;
  chitinIcosaGeo: THREE.IcosahedronGeometry;
  chitinSphereGeo: THREE.SphereGeometry;
  chitinSpikeGeo: THREE.ConeGeometry;
  chitinBevelDiscGeo: THREE.CylinderGeometry;
  chitinOctCylGeo: THREE.CylinderGeometry;
  magmaMoundGeo: THREE.CylinderGeometry;
  magmaSphereGeo: THREE.SphereGeometry;
  magmaOctGeo: THREE.OctahedronGeometry;
  miteBrowGeo: THREE.BoxGeometry;
  wardenLowerMonolithGeo: THREE.CylinderGeometry;
  wardenHelmGeo: THREE.CylinderGeometry;
  wardenShieldMainGeo: THREE.BoxGeometry;
  wardenShieldGlacisGeo: THREE.BoxGeometry;
  wardenConduitGeo: THREE.CylinderGeometry;

  // Shared 32-Cell Atlas-Backed PBR Materials + Calibrated Glow/UI Materials
  atlasArmorMat: THREE.MeshStandardMaterial;
  atlasCeramicMat: THREE.MeshStandardMaterial;
  atlasBrassMat: THREE.MeshStandardMaterial;
  atlasStealthDoubleMat: THREE.MeshStandardMaterial;
  atlasDarkMat: THREE.MeshStandardMaterial;
  chitinAtlasMat: THREE.MeshStandardMaterial;
  magmaAtlasMat: THREE.MeshStandardMaterial;

  steelMat: THREE.MeshStandardMaterial;
  botJetMat: THREE.MeshStandardMaterial;
  botHoverRingMat: THREE.MeshBasicMaterial;
  exoGlowMat: THREE.MeshStandardMaterial;
  exoRingMat: THREE.MeshBasicMaterial;
  carbineGlowMat: THREE.MeshStandardMaterial;
  whiteCoreBasicMat: THREE.MeshBasicMaterial;
  gridWeldOuterMat: THREE.MeshBasicMaterial;
  cablePoweredMat: THREE.MeshStandardMaterial;
  cableUnpoweredMat: THREE.MeshStandardMaterial;
  beadMat: THREE.MeshBasicMaterial;
  rotorBlurMat: THREE.MeshBasicMaterial;
  amberRotorBlurMat: THREE.MeshBasicMaterial;

  crimsonGlowMat: THREE.MeshStandardMaterial;
  coralGlowMat: THREE.MeshStandardMaterial;
  coralHotMat: THREE.MeshStandardMaterial;
  hitFlashMat: THREE.MeshStandardMaterial;

  hpBorderMat: THREE.MeshBasicMaterial;
  hpTrackMat: THREE.MeshBasicMaterial;
  hpFillMat: THREE.MeshBasicMaterial;
  hpHighlightMat: THREE.MeshBasicMaterial;
}

function createVfxAssets(): VfxSharedAssets {
  const tex = getWorldTextures();

  const ringFlat = new THREE.RingGeometry(0.36, 0.48, 28);
  ringFlat.rotateX(-Math.PI * 0.5);

  const ringThin = new THREE.RingGeometry(0.42, 0.5, 32);
  ringThin.rotateX(-Math.PI * 0.5);

  const chitinBevelDiscGeo = new THREE.CylinderGeometry(0.86, 1.04, 1, 8);
  chitinBevelDiscGeo.rotateY(Math.PI * 0.125);
  remapGeometryToAtlasCell(chitinBevelDiscGeo, 'corruption_chitin', true);

  const magmaMoundGeo = new THREE.CylinderGeometry(0.86, 1.04, 1, 8);
  magmaMoundGeo.rotateY(Math.PI * 0.125);
  remapGeometryToAtlasCell(magmaMoundGeo, 'corruption_magma', true);

  const wardenLowerMonolithGeo = createUvCylinderGeometry(
    0.31,
    0.37,
    0.56,
    8,
    'corruption_chitin',
    'corruption_magma',
    false,
    2
  );
  wardenLowerMonolithGeo.rotateY(Math.PI * 0.125);

  return {
    unitBox: new THREE.BoxGeometry(1, 1, 1),
    unitCyl: new THREE.CylinderGeometry(1, 1, 1, 12),
    sphereGeo: new THREE.SphereGeometry(1, 14, 12),
    octGeo: new THREE.OctahedronGeometry(1, 0),
    icosaCoreGeo: new THREE.IcosahedronGeometry(1, 0),
    spikeCone: new THREE.ConeGeometry(0.24, 1.35, 5),
    ringFlat,
    ringThin,
    wardenTorusGeo: new THREE.TorusGeometry(0.41, 0.022, 8, 32),
    hoverTorusGeo: new THREE.TorusGeometry(0.23, 0.028, 8, 24),
    pingPillarGeo: createFeatheredPingPillarGeometry(),
    rotorDiscGeo: new THREE.CylinderGeometry(0.16, 0.16, 0.012, 14),
    beadGeo: new THREE.SphereGeometry(0.068, 8, 8),

    // Generic semantic UV-mapped building blocks (zero full-atlas UV stretch)
    atlasSlateBoxGeo: createUvBoxGeometry(1, 1, 1, 'slate_armor'),
    atlasAmberBoxGeo: createUvBoxGeometry(1, 1, 1, 'amber_casing'),
    atlasPlinthBoxGeo: createUvBoxGeometry(1, 1, 1, 'plinth_pad'),
    atlasIvoryBoxGeo: createUvBoxGeometry(1, 1, 1, 'endfield_ivory'),
    atlasIvoryTrimBoxGeo: createUvBoxGeometry(1, 1, 1, 'ivory_clean_trim'),
    atlasExpeditionWeaveBoxGeo: createUvBoxGeometry(
      1,
      1,
      1,
      'pioneer_expedition_weave'
    ),
    atlasHighvoltBoxGeo: createUvBoxGeometry(1, 1, 1, 'highvolt_carbon'),
    atlasStealthBoxGeo: createUvBoxGeometry(1, 1, 1, 'carbon_stealth_plate'),
    atlasVermilionHazardBoxGeo: createUvBoxGeometry(
      1,
      1,
      1,
      'vermilion_hazard_trim'
    ),
    atlasBrassBoxGeo: createUvBoxGeometry(1, 1, 1, 'brass_instrument_trim'),
    atlasSteelCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      10,
      'steel_ribbing',
      'roof_hatch',
      false,
      2
    ),
    atlasAmberCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      10,
      'amber_casing',
      'amber_casing',
      false,
      2
    ),
    atlasBrassCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      10,
      'brass_instrument_trim',
      'brass_instrument_trim',
      false,
      2
    ),
    atlasStealthCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      10,
      'carbon_stealth_plate',
      'carbon_stealth_plate',
      false,
      2
    ),
    atlasExpeditionWeaveCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      10,
      'pioneer_expedition_weave',
      'carbon_stealth_plate',
      false,
      2
    ),
    atlasCopperCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      10,
      'copper_coils',
      'roof_hatch',
      false,
      1
    ),
    atlasSlateSphereGeo: remapGeometryToAtlasCell(
      new THREE.SphereGeometry(1, 14, 12),
      'carbon_stealth_plate',
      true
    ),
    atlasIvorySphereGeo: remapGeometryToAtlasCell(
      new THREE.SphereGeometry(1, 14, 12),
      'endfield_ivory',
      true
    ),

    // Real-dimension Pioneer Exosuit UV geometries (Endfield Expedition Silhouette)
    pioneerPelvisGeo: createUvBoxGeometry(0.3, 0.12, 0.2, {
      all: 'pioneer_expedition_weave',
      ny: 'carbon_stealth_plate',
    }),
    pioneerThighGeo: createUvBoxGeometry(
      0.14,
      0.25,
      0.155,
      'pioneer_expedition_weave'
    ),
    pioneerShinGeo: createUvBoxGeometry(0.125, 0.22, 0.14, {
      all: 'carbon_stealth_plate',
      pz: 'highvolt_carbon',
    }),
    pioneerBootGeo: createUvBoxGeometry(0.15, 0.105, 0.23, {
      all: 'carbon_stealth_plate',
      py: 'carbon_stealth_plate',
      ny: 'vermilion_hazard_trim',
    }),
    pioneerCuirassGeo: createUvBoxGeometry(0.34, 0.3, 0.22, {
      px: 'ivory_clean_trim',
      nx: 'ivory_clean_trim',
      py: 'endfield_ivory_roof',
      ny: 'carbon_stealth_plate',
      pz: 'endfield_ivory',
      nz: 'endfield_ivory',
    }),
    pioneerChestPlateGeo: createUvBoxGeometry(0.28, 0.21, 0.065, {
      pz: 'endfield_ivory',
      all: 'ivory_clean_trim',
    }),
    pioneerCoatFlapGeo: createUvBoxGeometry(0.038, 0.22, 0.185, {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      pz: 'ivory_clean_trim',
      nz: 'ivory_clean_trim',
      py: 'ivory_clean_trim',
      ny: 'brass_instrument_trim',
    }),
    pioneerTabardGeo: createUvBoxGeometry(0.155, 0.22, 0.024, {
      all: 'ivory_clean_trim',
      ny: 'brass_instrument_trim',
    }),
    pioneerPauldronGeo: createUvBoxGeometry(0.135, 0.125, 0.2, {
      py: 'ivory_clean_trim',
      all: 'ivory_clean_trim',
    }),
    pioneerPauldronTrimGeo: createUvBoxGeometry(
      0.145,
      0.03,
      0.21,
      'brass_instrument_trim'
    ),
    pioneerBackpackGeo: createUvBoxGeometry(0.28, 0.36, 0.155, {
      nz: 'highvolt_carbon',
      px: 'highvolt_carbon',
      nx: 'highvolt_carbon',
      py: 'endfield_ivory_roof',
      ny: 'carbon_stealth_plate',
      pz: 'carbon_stealth_plate',
    }),
    pioneerPackTelemetryGeo: createAtlasQuadGeometry(
      0.155,
      0.1,
      'telemetry_screen'
    ),
    pioneerPackCellGeo: createUvCylinderGeometry(
      0.036,
      0.036,
      0.155,
      10,
      'aether_conduit',
      'brass_instrument_trim',
      false,
      1
    ),
    pioneerPackRollGeo: createUvCylinderGeometry(
      0.052,
      0.052,
      0.26,
      10,
      'pioneer_expedition_weave',
      'brass_instrument_trim',
      false,
      1
    ),
    pioneerCarbineReceiverGeo: createUvBoxGeometry(0.076, 0.105, 0.34, {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      py: 'ivory_clean_trim',
      ny: 'carbon_stealth_plate',
      pz: 'brass_instrument_trim',
      nz: 'carbon_stealth_plate',
    }),
    pioneerCarbineHandguardGeo: createUvBoxGeometry(0.084, 0.075, 0.17, {
      px: 'aether_conduit',
      nx: 'aether_conduit',
      all: 'highvolt_carbon',
    }),

    // Real-dimension ADA-7 Automaton UV geometries (Command Division Endfield Ceramic-Ivory, Brushed Brass & Obsidian)
    adaCoreHullGeo: createUvCylinderGeometry(
      0.245,
      0.245,
      0.34,
      8,
      'endfield_ivory',
      'endfield_ivory_roof',
      false,
      2
    ),
    adaTopDomeGeo: remapGeometryToAtlasCell(
      new THREE.SphereGeometry(0.225, 14, 10),
      'ivory_clean_trim',
      true
    ),
    adaSideCowlGeo: createUvBoxGeometry(0.068, 0.22, 0.24, {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      py: 'ivory_clean_trim',
      ny: 'carbon_stealth_plate',
      pz: 'ivory_clean_trim',
      nz: 'highvolt_carbon',
    }),
    adaWaistBumperGeo: createUvCylinderGeometry(
      0.268,
      0.268,
      0.082,
      8,
      'brass_instrument_trim',
      'carbon_stealth_plate',
      false,
      2
    ),
    adaChestBezelGeo: createUvBoxGeometry(0.19, 0.14, 0.052, {
      pz: 'telemetry_screen',
      py: 'brass_instrument_trim',
      ny: 'brass_instrument_trim',
      all: 'carbon_stealth_plate',
    }),
    adaTelemetryQuadGeo: createAtlasQuadGeometry(
      0.162,
      0.112,
      'telemetry_screen'
    ),
    adaRearPackGeo: createUvBoxGeometry(0.22, 0.24, 0.11, {
      nz: 'aether_conduit',
      px: 'highvolt_carbon',
      nx: 'highvolt_carbon',
      py: 'endfield_ivory_roof',
      ny: 'carbon_stealth_plate',
      pz: 'carbon_stealth_plate',
    }),
    adaThrusterSkirtGeo: createUvCylinderGeometry(
      0.215,
      0.255,
      0.15,
      8,
      'carbon_stealth_plate',
      'carbon_stealth_plate',
      false,
      2
    ),
    adaThrusterBellGeo: createUvCylinderGeometry(
      0.125,
      0.155,
      0.11,
      8,
      'highvolt_carbon',
      'carbon_stealth_plate',
      false,
      2
    ),
    adaHeadShellGeo: createUvBoxGeometry(0.32, 0.2, 0.26, {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      py: 'endfield_ivory_roof',
      ny: 'carbon_stealth_plate',
      pz: 'ivory_clean_trim',
      nz: 'endfield_ivory',
    }),
    adaCrownBandGeo: createUvBoxGeometry(
      0.13,
      0.032,
      0.272,
      'brass_instrument_trim'
    ),
    adaEarBladeGeo: createUvBoxGeometry(0.04, 0.205, 0.072, {
      px: 'gold_quantum',
      nx: 'gold_quantum',
      pz: 'brass_instrument_trim',
      nz: 'brass_instrument_trim',
      py: 'brass_instrument_trim',
      ny: 'carbon_stealth_plate',
    }),
    adaArmStrutGeo: createUvBoxGeometry(0.068, 0.068, 0.22, {
      px: 'ivory_clean_trim',
      nx: 'ivory_clean_trim',
      py: 'ivory_clean_trim',
      ny: 'carbon_stealth_plate',
      pz: 'brass_instrument_trim',
      nz: 'carbon_stealth_plate',
    }),
    adaBlasterShroudGeo: createUvBoxGeometry(0.095, 0.1, 0.26, {
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      py: 'ivory_clean_trim',
      ny: 'carbon_stealth_plate',
      pz: 'highvolt_carbon',
      nz: 'carbon_stealth_plate',
    }),

    // Real-dimension Personal & High-Visibility Two-Tone AIC Grid Drone UV geometries
    personalDroneCoreGeo: createUvCylinderGeometry(
      0.18,
      0.18,
      0.1,
      8,
      'cobalt_robotics',
      'cobalt_clean_plate',
      false,
      2
    ),
    personalDroneCapGeo: remapGeometryToAtlasCell(
      new THREE.SphereGeometry(0.14, 12, 10),
      'endfield_ivory_roof',
      true
    ),
    personalDroneWingletGeo: createUvBoxGeometry(
      0.22,
      0.026,
      0.11,
      'ivory_clean_trim'
    ),
    gridDroneFuselageGeo: createUvBoxGeometry(0.25, 0.115, 0.39, {
      py: 'endfield_ivory_roof',
      px: 'endfield_ivory',
      nx: 'endfield_ivory',
      ny: 'carbon_stealth_plate',
      pz: 'vermilion_hazard_trim',
      nz: 'vermilion_hazard_trim',
    }),
    gridDroneCanopyGeo: createUvBoxGeometry(0.185, 0.062, 0.25, {
      py: 'endfield_ivory_roof',
      px: 'ivory_clean_trim',
      nx: 'ivory_clean_trim',
      pz: 'ivory_clean_trim',
      nz: 'vermilion_hazard_trim',
      ny: 'carbon_stealth_plate',
    }),
    gridDroneBellyGeo: createUvBoxGeometry(0.205, 0.056, 0.31, {
      ny: 'aether_conduit',
      all: 'carbon_stealth_plate',
    }),
    gridDroneCanardGeo: createUvBoxGeometry(
      0.31,
      0.024,
      0.072,
      'vermilion_hazard_trim'
    ),
    gridDroneStabilizerFinGeo: createUvBoxGeometry(
      0.028,
      0.095,
      0.115,
      'vermilion_hazard_trim'
    ),
    gridDroneRotorDuctGeo: createUvCylinderGeometry(
      0.168,
      0.162,
      0.048,
      12,
      'carbon_stealth_plate',
      'carbon_stealth_plate',
      true,
      2
    ),
    gridDroneWingletGeo: createUvBoxGeometry(0.23, 0.026, 0.125, {
      py: 'vermilion_hazard_trim',
      ny: 'vermilion_hazard_trim',
      all: 'highvolt_carbon',
    }),

    // Corruption Creature & Nest semantic UV-mapped geometries ('corruption_chitin', 'corruption_magma', 'aether_conduit')
    chitinBoxGeo: createUvBoxGeometry(1, 1, 1, 'corruption_chitin'),
    chitinOctGeo: remapGeometryToAtlasCell(
      new THREE.OctahedronGeometry(1, 0),
      'corruption_chitin',
      true
    ),
    chitinIcosaGeo: remapGeometryToAtlasCell(
      new THREE.IcosahedronGeometry(1, 0),
      'corruption_chitin',
      true
    ),
    chitinSphereGeo: remapGeometryToAtlasCell(
      new THREE.SphereGeometry(1, 14, 12),
      'corruption_chitin',
      true
    ),
    chitinSpikeGeo: remapGeometryToAtlasCell(
      new THREE.ConeGeometry(0.24, 1.35, 5),
      'corruption_chitin',
      true
    ),
    chitinBevelDiscGeo,
    chitinOctCylGeo: createUvCylinderGeometry(
      1,
      1,
      1,
      8,
      'corruption_chitin',
      'corruption_chitin',
      false,
      2
    ),
    magmaMoundGeo,
    magmaSphereGeo: remapGeometryToAtlasCell(
      new THREE.SphereGeometry(1, 14, 12),
      'corruption_magma',
      true
    ),
    magmaOctGeo: remapGeometryToAtlasCell(
      new THREE.OctahedronGeometry(1, 0),
      'corruption_magma',
      true
    ),
    miteBrowGeo: createUvBoxGeometry(0.28, 0.075, 0.12, 'corruption_chitin'),
    wardenLowerMonolithGeo,
    wardenHelmGeo: createUvCylinderGeometry(
      0.22,
      0.24,
      0.28,
      8,
      'corruption_chitin',
      'corruption_chitin',
      false,
      2
    ),
    wardenShieldMainGeo: createUvBoxGeometry(0.2, 0.88, 0.58, {
      px: 'corruption_chitin',
      nx: 'corruption_chitin',
      py: 'corruption_chitin',
      ny: 'corruption_chitin',
      pz: 'corruption_magma',
      nz: 'corruption_chitin',
    }),
    wardenShieldGlacisGeo: createUvBoxGeometry(
      0.16,
      0.34,
      0.5,
      'corruption_chitin'
    ),
    wardenConduitGeo: createUvCylinderGeometry(
      0.042,
      0.042,
      0.12,
      8,
      'aether_conduit',
      'aether_conduit',
      false,
      1
    ),

    // Shared 32-Cell Atlas PBR Materials (calibrated for crisp contrast & zero HDR bloom blowout)
    atlasArmorMat: new THREE.MeshStandardMaterial({
      color: 0xf8f6f2,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.028,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.94,
      metalness: 0.32,
      emissiveMap: tex.facilityAtlasEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.9,
    }),
    atlasCeramicMat: new THREE.MeshStandardMaterial({
      color: 0xf3efe6,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.022,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.96,
      metalness: 0.18,
      emissiveMap: tex.facilityAtlasEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.85,
    }),
    atlasBrassMat: new THREE.MeshStandardMaterial({
      color: 0xffeec8,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.026,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.78,
      metalness: 0.66,
      emissiveMap: tex.facilityAtlasEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.92,
    }),
    atlasStealthDoubleMat: new THREE.MeshStandardMaterial({
      color: 0xf8f6f2,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.028,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.95,
      metalness: 0.34,
      side: THREE.DoubleSide,
    }),
    atlasDarkMat: new THREE.MeshStandardMaterial({
      color: 0x626c78,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.03,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.96,
      metalness: 0.38,
      emissiveMap: tex.facilityAtlasEmissive,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.85,
    }),
    chitinAtlasMat: new THREE.MeshStandardMaterial({
      color: 0x9e949a,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.05,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.86,
      metalness: 0.48,
      emissiveMap: tex.facilityAtlasEmissive,
      emissive: new THREE.Color(0xe11d48),
      emissiveIntensity: 0.72,
    }),
    magmaAtlasMat: new THREE.MeshStandardMaterial({
      color: 0xfbe7eb,
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.046,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.88,
      metalness: 0.34,
      emissiveMap: tex.facilityAtlasEmissive,
      emissive: new THREE.Color(0xd91b42),
      emissiveIntensity: 0.82,
    }),

    steelMat: new THREE.MeshStandardMaterial({
      color: 0x8899ab,
      roughness: 0.34,
      metalness: 0.72,
    }),
    botJetMat: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.6,
      roughness: 0.35,
    }),
    botHoverRingMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    exoGlowMat: new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.9,
      roughness: 0.28,
    }),
    exoRingMat: new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    carbineGlowMat: new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    }),
    whiteCoreBasicMat: new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    gridWeldOuterMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),

    // Sleek dark braided steel-graphene cables + crisp cyan energy beads
    cablePoweredMat: new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.68,
      emissive: 0x0284c7,
      emissiveIntensity: 0.42,
    }),
    cableUnpoweredMat: new THREE.MeshStandardMaterial({
      color: 0x1e2530,
      roughness: 0.68,
      metalness: 0.48,
      emissive: 0x78350f,
      emissiveIntensity: 0.14,
    }),
    beadMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    }),
    rotorBlurMat: new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    amberRotorBlurMat: new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),

    // Faceted Deep Crimson-Rose Corruption Accents (prevents ACES Filmic orange skew & contrasts against Ferrium)
    crimsonGlowMat: new THREE.MeshStandardMaterial({
      color: 0xbe123c,
      emissive: 0x9f1239,
      emissiveIntensity: 0.72,
      roughness: 0.42,
      metalness: 0.18,
      flatShading: true,
    }),
    coralGlowMat: new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      emissive: 0xbe123c,
      emissiveIntensity: 0.68,
      roughness: 0.42,
      metalness: 0.16,
      flatShading: true,
    }),
    coralHotMat: new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      emissive: 0xbe123c,
      emissiveIntensity: 0.78,
      roughness: 0.42,
      metalness: 0.12,
      flatShading: true,
    }),
    hitFlashMat: new THREE.MeshStandardMaterial({
      color: 0xfff1f2,
      emissive: 0xe11d48,
      emissiveIntensity: 1.85,
      roughness: 0.2,
      metalness: 0.1,
    }),

    hpBorderMat: new THREE.MeshBasicMaterial({
      color: 0x070a12,
      transparent: true,
      opacity: 0.92,
    }),
    hpTrackMat: new THREE.MeshBasicMaterial({
      color: 0x280911,
      transparent: true,
      opacity: 0.9,
    }),
    hpFillMat: new THREE.MeshBasicMaterial({
      color: 0xe11d48,
    }),
    hpHighlightMat: new THREE.MeshBasicMaterial({
      color: 0xfb7185,
    }),
  };
}

interface PoweredSpan {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
}

interface IkArmVisual {
  shoulder: THREE.Vector3;
  upperMesh: THREE.Mesh;
  elbowJoint: THREE.Mesh;
  forearmMesh: THREE.Mesh;
  gauntletMesh: THREE.Mesh;
  handMesh: THREE.Mesh;
}

interface PlayerVisual {
  id: string;
  colorHex: string;
  isBot: boolean;
  avatarRoot: THREE.Group;
  bodyRig: THREE.Group;
  footRing: THREE.Mesh;
  exoSpeedRing: THREE.Mesh;

  // Human Pioneer rig parts
  legL?: THREE.Group;
  legR?: THREE.Group;
  kneeL?: THREE.Group;
  kneeR?: THREE.Group;
  armL?: IkArmVisual;
  armR?: IkArmVisual;
  headGroup?: THREE.Group;
  carbineGroup?: THREE.Group;

  // ADA-7 Bot rig parts
  botHead?: THREE.Group;
  botEarL?: THREE.Group;
  botEarR?: THREE.Group;
  botArmL?: THREE.Group;
  botArmR?: THREE.Group;
  botHoverRing?: THREE.Mesh;
  botJetCone?: THREE.Mesh;

  // Shared Squad Armory visual toggles
  harnessGroup: THREE.Group;
  bootThrusters: THREE.Mesh[];
  carbineTip: THREE.Mesh;
  arcUpgradeGroup: THREE.Group;

  // Zipline trolley, handlebar & tether
  ziplineGroup: THREE.Group;
  pulleyGroup: THREE.Group;
  pulleyDropStrut: THREE.Mesh;
  pulleyGripBar: THREE.Mesh;
  tetherMesh: THREE.Mesh;

  // Personal Quad-Rotor Drone
  droneGroup: THREE.Group;
  droneTiltGroup: THREE.Group;
  droneRotors: THREE.Group[];
  droneMk2Group: THREE.Group;
  dronePos: THREE.Vector3;
  weldBeamOuter: THREE.Mesh;
  weldBeamInner: THREE.Mesh;
  weldSparkMesh: THREE.Mesh;

  // Remote cursor box (suppressed for local player, bots, null tool & ziplining)
  cursorGroup: THREE.Group;
  cursorBox: THREE.Mesh;
  cursorPad: THREE.Mesh;

  // 60 FPS Client Smoothing & Recoil
  smoothX: number;
  smoothY: number;
  smoothZ: number;
  smoothYaw: number;
  initialized: boolean;
  walkPhase: number;
  lastFireCooldown: number;
  recoilTimer: number;
  disposables: THREE.Material[];
}

interface GridDroneVisual {
  index: number;
  group: THREE.Group;
  tiltGroup: THREE.Group;
  rotors: THREE.Group[];
  mk2Group: THREE.Group;
  pos: THREE.Vector3;
  initialized: boolean;
  assignedGhostId: number | null;
  weldBeamOuter: THREE.Mesh;
  weldBeamInner: THREE.Mesh;
  weldSpark: THREE.Mesh;
}

interface FlashMeshEntry {
  mesh: THREE.Mesh;
  baseMat: THREE.Material;
}

interface MiteLegEntry {
  hip: THREE.Group;
  side: number;
  tripodGroup: 0 | 1;
  baseYaw: number;
}

interface EnemyVisual {
  id: number;
  kind: EnemyEntity['kind'];
  root: THREE.Group;
  bodyGroup: THREE.Group;

  // Specific creature animation parts
  nestCoreMesh?: THREE.Mesh;
  nestCoreMat?: THREE.MeshStandardMaterial;
  nestSpores?: THREE.Mesh[];
  miteLegs?: MiteLegEntry[];
  mandibleL?: THREE.Group;
  mandibleR?: THREE.Group;
  stalkerWings?: [THREE.Group, THREE.Group];
  stalkerTail?: THREE.Group[];
  wardenRingA?: THREE.Mesh;
  wardenRingB?: THREE.Mesh;
  wardenShieldL?: THREE.Group;
  wardenShieldR?: THREE.Group;
  wardenHeart?: THREE.Mesh;

  // Hit flash & HP bar
  flashMeshes: FlashMeshEntry[];
  lastHp: number;
  hitFlashTimer: number;
  isFlashing: boolean;
  hpGroup: THREE.Group;
  hpFill: THREE.Mesh;
  hpHighlight: THREE.Mesh;
  hpBarWidth: number;

  // 60 FPS Client Smoothing
  smoothX: number;
  smoothY: number;
  smoothZ: number;
  smoothYaw: number;
  targetYaw: number;
  snapX: number;
  snapZ: number;
  gaitPhase: number;
  initialized: boolean;
  disposables: THREE.Material[];
}

interface PingVisual {
  id: number;
  colorHex: string;
  root: THREE.Group;
  ringMesh: THREE.Mesh;
  innerRingMesh: THREE.Mesh;
  diamondMesh: THREE.Mesh;
  pillarMat: THREE.MeshBasicMaterial;
  ringMat: THREE.MeshBasicMaterial;
  disposables: THREE.Material[];
}

interface PooledMatPair {
  outerMat: THREE.MeshBasicMaterial;
  innerMat: THREE.MeshBasicMaterial;
}

interface ParticlePiece {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  alignVelocity: boolean;
}

interface ActiveSimVfx {
  kind: SimEvent['kind'];
  root: THREE.Group;
  mats: PooledMatPair;
  age: number;
  maxLife: number;
  baseThickness: number;
  outerBeamMesh?: THREE.Mesh;
  innerBeamMesh?: THREE.Mesh;
  ringMesh?: THREE.Mesh;
  secondaryRingMesh?: THREE.Mesh;
  coreFlash?: THREE.Mesh;
  muzzleFlash?: THREE.Mesh;
  particles: ParticlePiece[];
}

export class ZiplineAndCombatVfx {
  public group: THREE.Group;

  private assets: VfxSharedAssets;
  private cablesLayer: THREE.Group;
  private playersLayer: THREE.Group;
  private gridDronesLayer: THREE.Group;
  private enemiesLayer: THREE.Group;
  private pingsLayer: THREE.Group;
  private eventsLayer: THREE.Group;

  private cableSignature: string;
  private cableGeometries: THREE.BufferGeometry[];
  private poweredSpans: PoweredSpan[];
  private pulseBeadMesh: THREE.InstancedMesh;

  private playerVisuals: Map<string, PlayerVisual>;
  private gridDrones: GridDroneVisual[];
  private enemyVisuals: Map<number, EnemyVisual>;
  private pingVisuals: Map<number, PingVisual>;
  private activeVfx: ActiveSimVfx[];
  private vfxMatPool: PooledMatPair[];

  private dummyObj: THREE.Object3D;
  private scratchDir: THREE.Vector3;
  private scratchGoal: THREE.Vector3;
  private scratchElbow: THREE.Vector3;
  private scratchHandL: THREE.Vector3;
  private scratchHandR: THREE.Vector3;

  public constructor() {
    this.group = new THREE.Group();
    this.group.name = 'ZiplineAndCombatVfx';

    this.assets = createVfxAssets();
    this.cablesLayer = new THREE.Group();
    this.playersLayer = new THREE.Group();
    this.gridDronesLayer = new THREE.Group();
    this.enemiesLayer = new THREE.Group();
    this.pingsLayer = new THREE.Group();
    this.eventsLayer = new THREE.Group();

    this.group.add(
      this.cablesLayer,
      this.playersLayer,
      this.gridDronesLayer,
      this.enemiesLayer,
      this.pingsLayer,
      this.eventsLayer
    );

    this.cableSignature = '';
    this.cableGeometries = [];
    this.poweredSpans = [];

    this.pulseBeadMesh = new THREE.InstancedMesh(
      this.assets.beadGeo,
      this.assets.beadMat,
      MAX_PULSE_BEADS
    );
    this.pulseBeadMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.pulseBeadMesh.frustumCulled = false;
    this.pulseBeadMesh.count = 0;
    this.group.add(this.pulseBeadMesh);

    this.playerVisuals = new Map();
    this.enemyVisuals = new Map();
    this.pingVisuals = new Map();
    this.activeVfx = [];

    this.vfxMatPool = [];
    for (let i = 0; i < INITIAL_VFX_MAT_POOL; i++) {
      this.vfxMatPool.push(this.allocateMatPair());
    }

    this.dummyObj = new THREE.Object3D();
    this.scratchDir = new THREE.Vector3();
    this.scratchGoal = new THREE.Vector3();
    this.scratchElbow = new THREE.Vector3();
    this.scratchHandL = new THREE.Vector3();
    this.scratchHandR = new THREE.Vector3();

    this.gridDrones = [];
    for (let i = 0; i < GRID_DRONE_POOL_SIZE; i++) {
      const gd = this.createGridDroneVisual(i);
      this.gridDrones.push(gd);
      this.gridDronesLayer.add(
        gd.group,
        gd.weldBeamOuter,
        gd.weldBeamInner,
        gd.weldSpark
      );
    }
  }

  private allocateMatPair(): PooledMatPair {
    return {
      outerMat: new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      innerMat: new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    };
  }

  private acquireMatPair(hexColor: string): PooledMatPair {
    const pair = this.vfxMatPool.pop() ?? this.allocateMatPair();
    pair.outerMat.color.set(hexColor);
    pair.outerMat.opacity = 0.82;
    pair.innerMat.color.setHex(0xf8fafc).lerp(pair.outerMat.color, 0.2);
    pair.innerMat.opacity = 0.94;
    return pair;
  }

  public pushSimEvents(events: SimEvent[], state: WorldState): void {
    for (const ev of events) {
      this.spawnSimEventVfx(ev, state);
    }
  }

  public update(
    state: WorldState,
    localPlayerId: string,
    elapsedSec: number,
    dt: number
  ): WorldLabelItem[] {
    const safeDt = Math.min(0.1, Math.max(0.0005, dt));
    const labels: WorldLabelItem[] = [];

    this.updateCablesAndBeads(state, elapsedSec);
    this.updatePlayersAndDrones(state, localPlayerId, elapsedSec, safeDt, labels);
    this.updateGridDrones(state, elapsedSec, safeDt);
    this.updateEnemies(state, elapsedSec, safeDt);
    this.updatePings(state, elapsedSec, labels);
    this.updateActiveSimVfx(safeDt);
    this.collectLandmarkLabels(state, labels);

    return labels;
  }

  private updateCablesAndBeads(state: WorldState, elapsedSec: number): void {
    let sig = '';
    for (let i = 0; i < state.pylonLinks.length; i++) {
      const l = state.pylonLinks[i];
      sig += `${l.aId}:${l.bId}:${l.powered ? 1 : 0}:${l.ax.toFixed(1)},${l.az.toFixed(1)}-${l.bx.toFixed(1)},${l.bz.toFixed(1)}|`;
    }

    if (sig !== this.cableSignature) {
      this.cableSignature = sig;
      this.rebuildCables(state);
    }

    let beadIdx = 0;
    for (let i = 0; i < this.poweredSpans.length; i++) {
      const span = this.poweredSpans[i];
      const yaw = Math.atan2(span.bx - span.ax, span.bz - span.az);
      for (let b = 0; b < 2; b++) {
        if (beadIdx >= MAX_PULSE_BEADS) break;
        const t = (elapsedSec * 0.52 + i * 0.29 + b * 0.5) % 1;
        const x = span.ax + (span.bx - span.ax) * t;
        const z = span.az + (span.bz - span.az) * t;
        const y = sampleCatenaryY(
          span.ax,
          span.ay,
          span.az,
          span.bx,
          span.by,
          span.bz,
          t
        );

        this.dummyObj.position.set(x, y, z);
        const pulseScale = 0.9 + Math.sin(elapsedSec * 9 + i + b) * 0.16;
        this.dummyObj.scale.set(
          pulseScale * 0.85,
          pulseScale * 0.85,
          pulseScale * 1.45
        );
        this.dummyObj.rotation.set(0, yaw, 0);
        this.dummyObj.updateMatrix();
        this.pulseBeadMesh.setMatrixAt(beadIdx++, this.dummyObj.matrix);
      }
    }

    this.pulseBeadMesh.count = beadIdx;
    this.pulseBeadMesh.instanceMatrix.needsUpdate = true;
  }

  private rebuildCables(state: WorldState): void {
    while (this.cablesLayer.children.length > 0) {
      this.cablesLayer.remove(this.cablesLayer.children[0]);
    }
    for (const geo of this.cableGeometries) {
      geo.dispose();
    }
    this.cableGeometries = [];
    this.poweredSpans = [];

    const samples = 14;
    for (const link of state.pylonLinks) {
      const ay = getNodeAttachY(state, link.aId, link.ax, link.az);
      const by = getNodeAttachY(state, link.bId, link.bx, link.bz);

      const pts: THREE.Vector3[] = [];
      for (let s = 0; s <= samples; s++) {
        const t = s / samples;
        const px = link.ax + (link.bx - link.ax) * t;
        const pz = link.az + (link.bz - link.az) * t;
        const py = sampleCatenaryY(link.ax, ay, link.az, link.bx, by, link.bz, t);
        pts.push(new THREE.Vector3(px, py, pz));
      }

      const curve = new THREE.CatmullRomCurve3(pts);
      const radius = link.powered ? 0.028 : 0.022;
      const tubeGeo = new THREE.TubeGeometry(curve, 20, radius, 6, false);
      this.cableGeometries.push(tubeGeo);

      const mat = link.powered
        ? this.assets.cablePoweredMat
        : this.assets.cableUnpoweredMat;
      const mesh = new THREE.Mesh(tubeGeo, mat);
      this.cablesLayer.add(mesh);

      if (link.powered) {
        this.poweredSpans.push({
          ax: link.ax,
          ay,
          az: link.az,
          bx: link.bx,
          by,
          bz: link.bz,
        });
      }
    }
  }

  private updatePlayersAndDrones(
    state: WorldState,
    localPlayerId: string,
    elapsedSec: number,
    dt: number,
    labels: WorldLabelItem[]
  ): void {
    for (const [id, pVis] of this.playerVisuals.entries()) {
      const p = state.players[id];
      if (!p || p.color !== pVis.colorHex || Boolean(p.isBot) !== pVis.isBot) {
        this.playersLayer.remove(
          pVis.avatarRoot,
          pVis.ziplineGroup,
          pVis.droneGroup,
          pVis.weldBeamOuter,
          pVis.weldBeamInner,
          pVis.weldSparkMesh,
          pVis.cursorGroup
        );
        for (const mat of pVis.disposables) {
          mat.dispose();
        }
        this.playerVisuals.delete(id);
      }
    }

    const harnessUnlocked = state.unlockedGear.zipline_harness;
    const exoUnlocked = state.unlockedGear.exo_boots;
    const droneMk2Unlocked = state.unlockedGear.build_drone_mk2;
    const carbineUnlocked = state.unlockedGear.arc_carbine;

    const alphaXZ = 1 - Math.exp(-18 * dt);
    const alphaY = 1 - Math.exp(-18 * dt);
    const alphaYaw = 1 - Math.exp(-20 * dt);

    let playerOrder = 0;
    for (const p of Object.values(state.players)) {
      playerOrder++;
      let vis = this.playerVisuals.get(p.id);
      if (!vis) {
        vis = p.isBot
          ? this.createAdaBotVisual(p)
          : this.createHumanPioneerVisual(p);
        this.playerVisuals.set(p.id, vis);
        this.playersLayer.add(
          vis.avatarRoot,
          vis.ziplineGroup,
          vis.droneGroup,
          vis.weldBeamOuter,
          vis.weldBeamInner,
          vis.weldSparkMesh,
          vis.cursorGroup
        );
      }

      if (p.fireCooldown > vis.lastFireCooldown + 0.02) {
        vis.recoilTimer = 0.16;
      }
      vis.lastFireCooldown = p.fireCooldown;
      if (vis.recoilTimer > 0) {
        vis.recoilTimer = Math.max(0, vis.recoilTimer - dt);
      }
      const recoilKick =
        vis.recoilTimer > 0
          ? Math.sin((vis.recoilTimer / 0.16) * Math.PI)
          : 0;

      // Apply all 4 Squad Armory visual upgrades
      vis.harnessGroup.visible = harnessUnlocked || Boolean(p.zipline);
      for (const bt of vis.bootThrusters) {
        bt.material = exoUnlocked
          ? this.assets.exoGlowMat
          : this.assets.atlasArmorMat;
      }
      vis.carbineTip.material = carbineUnlocked
        ? this.assets.carbineGlowMat
        : this.assets.atlasBrassMat;
      vis.arcUpgradeGroup.visible = carbineUnlocked;
      vis.droneMk2Group.visible = droneMk2Unlocked;

      // 60 FPS Exponential Damping for X/Z (snap if teleport > 8 tiles)
      const jumpDist2 = (p.x - vis.smoothX) ** 2 + (p.z - vis.smoothZ) ** 2;
      const shouldSnap = !vis.initialized || jumpDist2 > 64;
      if (shouldSnap) {
        vis.smoothX = p.x;
        vis.smoothZ = p.z;
      } else {
        vis.smoothX += (p.x - vis.smoothX) * alphaXZ;
        vis.smoothZ += (p.z - vis.smoothZ) * alphaXZ;
      }

      let worldY: number;
      const moveMag = Math.hypot(p.moveX, p.moveZ);

      if (p.zipline) {
        const z = p.zipline;
        const dxSpan = z.bx - z.ax;
        const dzSpan = z.bz - z.az;
        const spanLen2 = dxSpan * dxSpan + dzSpan * dzSpan;
        const smoothT =
          spanLen2 > 0.0001
            ? Math.max(
                0,
                Math.min(
                  1,
                  ((vis.smoothX - z.ax) * dxSpan + (vis.smoothZ - z.az) * dzSpan) /
                    spanLen2
                )
              )
            : Math.max(0, Math.min(1, z.t));

        const rx = z.ax + dxSpan * smoothT;
        const rz = z.az + dzSpan * smoothT;
        const ay = getNodeAttachY(state, z.fromId, z.ax, z.az);
        const by = getNodeAttachY(state, z.toId, z.bx, z.bz);
        const cableY = sampleCatenaryY(z.ax, ay, z.az, z.bx, by, z.bz, smoothT);

        const tAhead = Math.min(1, smoothT + 0.03);
        const tBehind = Math.max(0, smoothT - 0.03);
        const yAhead = sampleCatenaryY(z.ax, ay, z.az, z.bx, by, z.bz, tAhead);
        const yBehind = sampleCatenaryY(z.ax, ay, z.az, z.bx, by, z.bz, tBehind);
        const rideYaw = Math.atan2(dxSpan, dzSpan);
        const spanDist = Math.sqrt(spanLen2) || 1;
        const cablePitch = Math.atan2(
          yAhead - yBehind,
          (tAhead - tBehind) * spanDist
        );

        const hangOffset = vis.isBot ? 1.54 : 1.78;
        worldY = cableY - hangOffset;
        vis.smoothX = rx;
        vis.smoothZ = rz;
        vis.smoothY = worldY;
        vis.smoothYaw = shouldSnap
          ? rideYaw
          : dampAngle(vis.smoothYaw, rideYaw, alphaYaw);
        vis.initialized = true;

        // Position overhead motorized trolley BEFORE solving Pioneer left-hand IK onto gripBar
        vis.ziplineGroup.visible = true;
        vis.pulleyDropStrut.visible = !vis.isBot;
        vis.pulleyGripBar.visible = !vis.isBot;
        vis.pulleyGroup.position.set(rx, cableY, rz);
        vis.pulleyGroup.rotation.set(-cablePitch, rideYaw, 0, 'YXZ');

        vis.avatarRoot.position.set(rx, worldY, rz);
        vis.avatarRoot.rotation.y = vis.smoothYaw;
        vis.footRing.visible = false;
        vis.exoSpeedRing.visible = false;

        this.poseAvatarZipline(vis, elapsedSec, recoilKick);

        if (vis.isBot) {
          orientBeamBetween(
            vis.tetherMesh,
            rx,
            worldY + 1.32,
            rz,
            rx,
            cableY - 0.06,
            rz,
            0.026,
            this.scratchDir
          );
        } else {
          const chestX = rx + Math.sin(vis.smoothYaw) * 0.28;
          const chestY = worldY + 0.96;
          const chestZ = rz + Math.cos(vis.smoothYaw) * 0.28;
          orientBeamBetween(
            vis.tetherMesh,
            chestX,
            chestY,
            chestZ,
            rx,
            cableY - 0.08,
            rz,
            0.024,
            this.scratchDir
          );
        }
      } else {
        const groundY = terrainHeightAt(state, vis.smoothX, vis.smoothZ);
        if (shouldSnap) {
          vis.smoothY = groundY;
          vis.smoothYaw = p.facing;
          vis.initialized = true;
        } else {
          vis.smoothY += (groundY - vis.smoothY) * alphaY;
          vis.smoothYaw = dampAngle(vis.smoothYaw, p.facing, alphaYaw);
        }
        worldY = vis.smoothY;

        vis.avatarRoot.position.set(vis.smoothX, worldY, vis.smoothZ);
        vis.avatarRoot.rotation.y = vis.smoothYaw;
        vis.footRing.visible = true;
        vis.ziplineGroup.visible = false;

        if (exoUnlocked) {
          vis.exoSpeedRing.visible = true;
          const speedPulse =
            moveMag > 0.05
              ? 1.05 + Math.sin(elapsedSec * 14 + playerOrder) * 0.12
              : 0.92 + Math.sin(elapsedSec * 4 + playerOrder) * 0.04;
          vis.exoSpeedRing.scale.setScalar(speedPulse);
        } else {
          vis.exoSpeedRing.visible = false;
        }

        this.poseAvatarGround(
          vis,
          moveMag,
          exoUnlocked,
          elapsedSec,
          dt,
          playerOrder,
          recoilKick
        );
      }

      for (let r = 0; r < vis.droneRotors.length; r++) {
        vis.droneRotors[r].rotation.y += dt * (r % 2 === 0 ? 32 : -32);
      }

      const orbitAngle = elapsedSec * 2.1 + playerOrder * 1.7;
      const targetGhost =
        p.droneTargetGhostId !== null
          ? state.ghosts[p.droneTargetGhostId]
          : undefined;

      const prevDroneX = vis.dronePos.x;
      const prevDroneZ = vis.dronePos.z;

      if (targetGhost) {
        const gx = targetGhost.x + targetGhost.w * 0.5;
        const gz = targetGhost.z + targetGhost.h * 0.5;
        const gy = terrainHeightAt(state, targetGhost.x + 0.5, targetGhost.z + 0.5);
        const maxH = ghostHeightForType(targetGhost.type);
        const hoverY = Math.max(gy + 2.15, gy + maxH + 0.75);

        this.scratchGoal.set(
          gx + Math.cos(orbitAngle * 1.45) * 0.88,
          hoverY + Math.sin(elapsedSec * 5.0) * 0.08,
          gz + Math.sin(orbitAngle * 1.45) * 0.88
        );
        vis.dronePos.lerp(this.scratchGoal, 1 - Math.exp(-10.5 * dt));
        vis.droneGroup.position.copy(vis.dronePos);
        const droneYaw = Math.atan2(gx - vis.dronePos.x, gz - vis.dronePos.z);
        vis.droneGroup.rotation.y = dampAngle(
          vis.droneGroup.rotation.y,
          droneYaw,
          1 - Math.exp(-14 * dt)
        );

        this.applyDroneBanking(
          vis.droneTiltGroup,
          vis.dronePos.x - prevDroneX,
          vis.dronePos.z - prevDroneZ,
          vis.droneGroup.rotation.y,
          dt
        );

        const prog = Math.max(0, Math.min(1, targetGhost.buildProgress));
        const sweepX =
          gx + Math.sin(elapsedSec * 11 + playerOrder) * 0.26 * targetGhost.w;
        const sweepZ =
          gz + Math.cos(elapsedSec * 9 + playerOrder) * 0.26 * targetGhost.h;
        const sweepY = gy + 0.06 + prog * (maxH - 0.06);

        const outerW = 0.042 + Math.sin(elapsedSec * 26) * 0.007;
        orientBeamBetween(
          vis.weldBeamOuter,
          vis.dronePos.x,
          vis.dronePos.y - 0.1,
          vis.dronePos.z,
          sweepX,
          sweepY,
          sweepZ,
          outerW,
          this.scratchDir
        );
        orientBeamBetween(
          vis.weldBeamInner,
          vis.dronePos.x,
          vis.dronePos.y - 0.1,
          vis.dronePos.z,
          sweepX,
          sweepY,
          sweepZ,
          outerW * 0.4,
          this.scratchDir
        );
        vis.weldSparkMesh.visible = true;
        vis.weldSparkMesh.position.set(sweepX, sweepY, sweepZ);
        vis.weldSparkMesh.rotation.set(elapsedSec * 9, elapsedSec * 13, 0);
        vis.weldSparkMesh.scale.setScalar(
          0.12 + Math.sin(elapsedSec * 30) * 0.035
        );
      } else {
        this.scratchGoal.set(
          vis.smoothX + Math.cos(orbitAngle) * 0.82,
          worldY + 2.08 + Math.sin(elapsedSec * 3.2 + playerOrder) * 0.09,
          vis.smoothZ + Math.sin(orbitAngle) * 0.82
        );
        if (shouldSnap || vis.dronePos.lengthSq() < 0.01) {
          vis.dronePos.copy(this.scratchGoal);
        } else {
          vis.dronePos.lerp(this.scratchGoal, 1 - Math.exp(-8.5 * dt));
        }
        vis.droneGroup.position.copy(vis.dronePos);
        vis.droneGroup.rotation.y = dampAngle(
          vis.droneGroup.rotation.y,
          orbitAngle + Math.PI * 0.5,
          1 - Math.exp(-10 * dt)
        );
        this.applyDroneBanking(
          vis.droneTiltGroup,
          vis.dronePos.x - prevDroneX,
          vis.dronePos.z - prevDroneZ,
          vis.droneGroup.rotation.y,
          dt
        );
        vis.weldBeamOuter.visible = false;
        vis.weldBeamInner.visible = false;
        vis.weldSparkMesh.visible = false;
      }

      if (
        p.id !== localPlayerId &&
        !p.isBot &&
        p.selectedTool !== null &&
        !p.zipline
      ) {
        vis.cursorGroup.visible = true;
        const toolDef = BUILDINGS[p.selectedTool];
        const cw = toolDef ? toolDef.w : 1;
        const ch = toolDef ? toolDef.h : 1;
        const cx = p.cursorX + cw * 0.5;
        const cz = p.cursorZ + ch * 0.5;
        const cy = terrainHeightAt(state, p.cursorX + 0.5, p.cursorZ + 0.5);

        vis.cursorGroup.position.set(cx, cy + 0.06, cz);
        const pulse = 1 + Math.sin(elapsedSec * 5 + playerOrder) * 0.03;
        vis.cursorBox.scale.set(cw * 0.96 * pulse, 0.16, ch * 0.96 * pulse);
        vis.cursorPad.scale.set(cw * 0.92, 0.02, ch * 0.92);
      } else {
        vis.cursorGroup.visible = false;
      }

      labels.push({
        id: `player-${p.id}`,
        worldX: vis.smoothX,
        worldY: worldY + (vis.isBot ? 1.88 : 2.05),
        worldZ: vis.smoothZ,
        text: p.name,
        color: p.color,
      });
    }
  }

  private applyDroneBanking(
    tiltGroup: THREE.Group,
    stepDx: number,
    stepDz: number,
    yaw: number,
    dt: number
  ): void {
    const invDt = 1 / Math.max(0.001, dt);
    const vx = stepDx * invDt;
    const vz = stepDz * invDt;
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const forwardVel = vx * sinY + vz * cosY;
    const rightVel = vx * cosY - vz * sinY;

    const targetPitch = Math.max(-0.3, Math.min(0.3, forwardVel * 0.042));
    const targetRoll = Math.max(-0.3, Math.min(0.3, -rightVel * 0.045));
    const blend = 1 - Math.exp(-12 * dt);
    tiltGroup.rotation.x += (targetPitch - tiltGroup.rotation.x) * blend;
    tiltGroup.rotation.z += (targetRoll - tiltGroup.rotation.z) * blend;
  }

  private poseAvatarGround(
    vis: PlayerVisual,
    moveMag: number,
    exoUnlocked: boolean,
    elapsedSec: number,
    dt: number,
    playerOrder: number,
    recoilKick: number
  ): void {
    if (vis.isBot) {
      if (vis.botHoverRing) vis.botHoverRing.visible = true;
      if (vis.botJetCone) vis.botJetCone.visible = true;

      const hoverBob = Math.sin(elapsedSec * 4.2 + playerOrder) * 0.045;
      vis.bodyRig.position.y = 0.72 + hoverBob;
      const forwardTilt = moveMag > 0.05 ? (exoUnlocked ? 0.16 : 0.12) : 0;
      vis.bodyRig.rotation.x +=
        (forwardTilt - vis.bodyRig.rotation.x) * (1 - Math.exp(-12 * dt));

      if (vis.botHoverRing && vis.botJetCone) {
        const thrustPulse =
          1 +
          Math.sin(elapsedSec * 20) * 0.07 +
          (moveMag > 0.05 ? 0.12 : 0);
        vis.botHoverRing.scale.setScalar(thrustPulse);
        vis.botJetCone.scale.set(
          0.14 * thrustPulse,
          0.2 + (moveMag > 0.05 ? 0.08 : 0.02),
          0.14 * thrustPulse
        );
      }
      if (vis.botHead) {
        vis.botHead.rotation.y =
          recoilKick > 0.01 ? 0 : Math.sin(elapsedSec * 1.9 + playerOrder) * 0.16;
        vis.botHead.rotation.x = -vis.bodyRig.rotation.x * 0.5 - recoilKick * 0.08;
      }
      if (vis.botEarL && vis.botEarR) {
        const earWiggle = Math.sin(elapsedSec * 6.5 + playerOrder) * 0.07;
        vis.botEarL.rotation.x = -0.18 + earWiggle;
        vis.botEarR.rotation.x = -0.18 - earWiggle;
      }
      if (vis.botArmL) {
        vis.botArmL.rotation.x =
          -0.12 + Math.sin(elapsedSec * 3.8 + playerOrder) * 0.08;
      }
      if (vis.botArmR) {
        vis.botArmR.position.z = 0.02 - recoilKick * 0.075;
        vis.botArmR.rotation.x = -recoilKick * 0.18;
      }
      return;
    }

    let sprintSway = 0;
    if (moveMag > 0.05) {
      vis.walkPhase += dt * (exoUnlocked ? 15.5 : 11.2);
      const p = vis.walkPhase;
      const stride = exoUnlocked ? 0.62 : 0.5;
      vis.bodyRig.position.y = Math.abs(Math.sin(p)) * 0.065;
      vis.bodyRig.rotation.x = exoUnlocked ? 0.11 : 0.075;
      vis.bodyRig.rotation.y = Math.sin(p) * 0.055;
      sprintSway = Math.sin(p);

      if (vis.legL && vis.legR && vis.kneeL && vis.kneeR) {
        const swingL = Math.sin(p);
        const liftL = Math.max(0, Math.cos(p));
        vis.legL.rotation.x = -swingL * stride;
        vis.kneeL.rotation.x = 0.1 + liftL * 0.68 + Math.max(0, -swingL) * 0.16;

        const swingR = Math.sin(p + Math.PI);
        const liftR = Math.max(0, Math.cos(p + Math.PI));
        vis.legR.rotation.x = -swingR * stride;
        vis.kneeR.rotation.x = 0.1 + liftR * 0.68 + Math.max(0, -swingR) * 0.16;
      }
    } else {
      const breath = Math.sin(elapsedSec * 2.5 + playerOrder);
      vis.bodyRig.position.y = breath * 0.018;
      vis.bodyRig.rotation.x *= 0.82;
      vis.bodyRig.rotation.y *= 0.82;
      if (vis.legL && vis.legR && vis.kneeL && vis.kneeR) {
        vis.legL.rotation.x = vis.legL.rotation.x * 0.82 - 0.03 * 0.18;
        vis.legR.rotation.x = vis.legR.rotation.x * 0.82 + 0.04 * 0.18;
        vis.kneeL.rotation.x = vis.kneeL.rotation.x * 0.82 + 0.09 * 0.18;
        vis.kneeR.rotation.x = vis.kneeR.rotation.x * 0.82 + 0.09 * 0.18;
      }
    }

    if (vis.headGroup) {
      vis.headGroup.rotation.x = -vis.bodyRig.rotation.x * 0.65;
      vis.headGroup.rotation.y = -vis.bodyRig.rotation.y * 0.7;
    }

    this.poseHumanCarbineAndArms(vis, sprintSway, recoilKick, false);
  }

  private poseAvatarZipline(
    vis: PlayerVisual,
    elapsedSec: number,
    recoilKick: number
  ): void {
    if (vis.isBot) {
      if (vis.botHoverRing) vis.botHoverRing.visible = false;
      if (vis.botJetCone) vis.botJetCone.visible = false;

      vis.bodyRig.position.y = 0.78;
      vis.bodyRig.rotation.x = 0.06;
      if (vis.botHead) {
        vis.botHead.rotation.set(-0.04, 0, 0);
      }
      if (vis.botArmL) {
        vis.botArmL.rotation.x = -0.15;
      }
      if (vis.botArmR) {
        vis.botArmR.position.z = 0.02 - recoilKick * 0.07;
        vis.botArmR.rotation.x = -0.12 - recoilKick * 0.16;
      }
      return;
    }

    const windRipple = Math.sin(elapsedSec * 10) * 0.018;
    vis.bodyRig.position.y = 0;
    vis.bodyRig.rotation.x = -0.03 + windRipple;
    vis.bodyRig.rotation.y = 0;

    if (vis.legL && vis.legR && vis.kneeL && vis.kneeR) {
      vis.legL.rotation.x = -0.44;
      vis.kneeL.rotation.x = 0.82;
      vis.legR.rotation.x = -0.2;
      vis.kneeR.rotation.x = 0.56;
    }
    if (vis.headGroup) {
      vis.headGroup.rotation.set(0.04, 0, 0);
    }

    this.poseHumanCarbineAndArms(vis, 0, recoilKick, true);
  }

  private poseHumanCarbineAndArms(
    vis: PlayerVisual,
    sprintSway: number,
    recoilKick: number,
    onZipline: boolean
  ): void {
    if (!vis.carbineGroup || !vis.armL || !vis.armR) return;

    const swayYaw = recoilKick > 0.01 ? 0 : -sprintSway * 0.14;
    const swayPitch =
      recoilKick > 0.01 ? -recoilKick * 0.16 : Math.abs(sprintSway) * 0.06;
    const gunX = (onZipline ? 0.175 : 0.135) + sprintSway * 0.018;
    const gunY =
      (onZipline ? 0.76 : 0.8) - Math.abs(sprintSway) * 0.015 + recoilKick * 0.018;
    const gunZ = 0.21 - recoilKick * 0.065;

    vis.carbineGroup.position.set(gunX, gunY, gunZ);
    vis.carbineGroup.rotation.set(
      onZipline ? 0.18 + swayPitch : swayPitch,
      swayYaw,
      onZipline ? -0.14 : 0,
      'YXZ'
    );

    this.scratchHandR.set(0, -0.045, -0.02);
    this.scratchHandR.applyEuler(vis.carbineGroup.rotation);
    this.scratchHandR.add(vis.carbineGroup.position);
    this.updateIkArm(vis.armR, this.scratchHandR, 0.23, 0.24, 0.65, -0.75, -0.32);

    if (onZipline) {
      // Transform exact world position of pulley gripBar (-0.07, -0.30, 0.20) into bodyRig local space
      this.scratchHandL.set(-0.07, -0.3, 0.2);
      this.scratchHandL.applyEuler(vis.pulleyGroup.rotation);
      this.scratchHandL.add(vis.pulleyGroup.position);

      const dx = this.scratchHandL.x - vis.avatarRoot.position.x;
      const dy = this.scratchHandL.y - vis.avatarRoot.position.y;
      const dz = this.scratchHandL.z - vis.avatarRoot.position.z;
      const yaw = vis.avatarRoot.rotation.y;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const rxLocal = dx * cosY - dz * sinY - vis.bodyRig.position.x;
      const ryLocal = dy - vis.bodyRig.position.y;
      const rzLocal = dx * sinY + dz * cosY - vis.bodyRig.position.z;

      const pitch = vis.bodyRig.rotation.x;
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);
      this.scratchHandL.set(
        rxLocal,
        ryLocal * cosP + rzLocal * sinP,
        -ryLocal * sinP + rzLocal * cosP
      );

      this.updateIkArm(vis.armL, this.scratchHandL, 0.29, 0.3, -0.85, -0.18, 0.52);
    } else {
      this.scratchHandL.set(-0.015, -0.028, 0.185);
      this.scratchHandL.applyEuler(vis.carbineGroup.rotation);
      this.scratchHandL.add(vis.carbineGroup.position);
      this.updateIkArm(vis.armL, this.scratchHandL, 0.26, 0.28, -0.72, -0.75, -0.12);
    }
  }

  private updateIkArm(
    arm: IkArmVisual,
    handPos: THREE.Vector3,
    len1: number,
    len2: number,
    poleX: number,
    poleY: number,
    poleZ: number
  ): void {
    const s = arm.shoulder;
    solveTwoBoneElbow(
      s.x,
      s.y,
      s.z,
      handPos.x,
      handPos.y,
      handPos.z,
      len1,
      len2,
      poleX,
      poleY,
      poleZ,
      this.scratchElbow
    );
    const e = this.scratchElbow;

    orientLimbSegment(
      arm.upperMesh,
      s.x,
      s.y,
      s.z,
      e.x,
      e.y,
      e.z,
      0.095,
      0.095,
      this.scratchDir
    );
    arm.elbowJoint.position.copy(e);
    orientLimbSegment(
      arm.forearmMesh,
      e.x,
      e.y,
      e.z,
      handPos.x,
      handPos.y,
      handPos.z,
      0.086,
      0.086,
      this.scratchDir
    );
    orientLimbSegment(
      arm.gauntletMesh,
      e.x + (handPos.x - e.x) * 0.35,
      e.y + (handPos.y - e.y) * 0.35,
      e.z + (handPos.z - e.z) * 0.35,
      e.x + (handPos.x - e.x) * 0.88,
      e.y + (handPos.y - e.y) * 0.88,
      e.z + (handPos.z - e.z) * 0.88,
      0.104,
      0.104,
      this.scratchDir
    );
    arm.handMesh.position.copy(handPos);
  }

  private createSharedPlayerRigSupport(
    squadColor: THREE.Color,
    disposables: THREE.Material[]
  ): {
    visorMat: THREE.MeshStandardMaterial;
    trimMat: THREE.MeshStandardMaterial;
    ringMat: THREE.MeshBasicMaterial;
    weldOuterMat: THREE.MeshBasicMaterial;
    ziplineGroup: THREE.Group;
    pulleyGroup: THREE.Group;
    pulleyDropStrut: THREE.Mesh;
    pulleyGripBar: THREE.Mesh;
    tetherMesh: THREE.Mesh;
    droneGroup: THREE.Group;
    droneTiltGroup: THREE.Group;
    droneRotors: THREE.Group[];
    droneMk2Group: THREE.Group;
    weldBeamOuter: THREE.Mesh;
    weldBeamInner: THREE.Mesh;
    weldSparkMesh: THREE.Mesh;
    cursorGroup: THREE.Group;
    cursorBox: THREE.Mesh;
    cursorPad: THREE.Mesh;
  } {
    const tex = getWorldTextures();

    const visorMat = new THREE.MeshStandardMaterial({
      color: squadColor,
      emissive: squadColor,
      emissiveIntensity: 0.84,
      roughness: 0.28,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: squadColor.clone().lerp(new THREE.Color(0xf6f3ec), 0.24),
      map: tex.facilityAtlasAlbedo,
      bumpMap: tex.facilityAtlasBump,
      bumpScale: 0.024,
      roughnessMap: tex.facilityAtlasRoughness,
      roughness: 0.9,
      metalness: 0.24,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
    });
    const weldOuterMat = new THREE.MeshBasicMaterial({
      color: squadColor.clone().lerp(new THREE.Color(0xffffff), 0.22),
      transparent: true,
      opacity: 0.7,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cursorWireMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      wireframe: true,
      transparent: true,
      opacity: 0.82,
    });
    const cursorFillMat = new THREE.MeshBasicMaterial({
      color: squadColor,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    disposables.push(
      visorMat,
      trimMat,
      ringMat,
      weldOuterMat,
      cursorWireMat,
      cursorFillMat
    );

    // Motorized Overhead Zipline Pulley Trolley ('highvolt_carbon' + 'brass_instrument_trim') + Drop Handlebar + Energy Tether
    const ziplineGroup = new THREE.Group();
    ziplineGroup.visible = false;
    const pulleyGroup = new THREE.Group();

    const trolleyBody = new THREE.Mesh(
      this.assets.atlasHighvoltBoxGeo,
      this.assets.atlasArmorMat
    );
    trolleyBody.scale.set(0.14, 0.12, 0.3);
    pulleyGroup.add(trolleyBody);

    for (const rz of [-0.09, 0.09]) {
      const wheel = new THREE.Mesh(
        this.assets.atlasBrassCylGeo,
        this.assets.atlasBrassMat
      );
      wheel.rotation.z = Math.PI * 0.5;
      wheel.scale.set(0.068, 0.16, 0.068);
      wheel.position.set(0, 0.035, rz);
      pulleyGroup.add(wheel);
    }

    const pulleyDropStrut = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasArmorMat
    );
    orientLimbSegment(
      pulleyDropStrut,
      0,
      -0.04,
      0.04,
      0,
      -0.3,
      0.2,
      0.036,
      0.042,
      this.scratchDir
    );
    pulleyGroup.add(pulleyDropStrut);

    const pulleyGripBar = new THREE.Mesh(
      this.assets.atlasBrassCylGeo,
      this.assets.atlasBrassMat
    );
    pulleyGripBar.rotation.z = Math.PI * 0.5;
    pulleyGripBar.scale.set(0.026, 0.26, 0.026);
    pulleyGripBar.position.set(0, -0.3, 0.2);
    pulleyGroup.add(pulleyGripBar);

    const trolleyGlow = new THREE.Mesh(this.assets.octGeo, visorMat);
    trolleyGlow.scale.setScalar(0.065);
    trolleyGlow.position.set(0, -0.065, 0);
    pulleyGroup.add(trolleyGlow);

    const tetherMesh = new THREE.Mesh(this.assets.unitCyl, weldOuterMat);
    ziplineGroup.add(pulleyGroup, tetherMesh);

    // Personal Quad-Rotor Companion Build Drone ('cobalt_robotics' + 'endfield_ivory_roof' + squad trim + 'brass_instrument_trim')
    const droneGroup = new THREE.Group();
    const droneTiltGroup = new THREE.Group();
    droneGroup.add(droneTiltGroup);

    const droneCore = new THREE.Mesh(
      this.assets.personalDroneCoreGeo,
      this.assets.atlasArmorMat
    );
    droneCore.castShadow = true;
    droneTiltGroup.add(droneCore);

    const droneCap = new THREE.Mesh(
      this.assets.personalDroneCapGeo,
      this.assets.atlasCeramicMat
    );
    droneCap.scale.set(1, 0.48, 1.12);
    droneCap.position.y = 0.06;
    droneTiltGroup.add(droneCap);

    const droneStripe = new THREE.Mesh(this.assets.atlasIvoryTrimBoxGeo, trimMat);
    droneStripe.scale.set(0.18, 0.03, 0.14);
    droneStripe.position.set(0, 0.055, -0.02);
    droneTiltGroup.add(droneStripe);

    const droneEye = new THREE.Mesh(this.assets.unitBox, visorMat);
    droneEye.scale.set(0.13, 0.04, 0.05);
    droneEye.position.set(0, 0.018, 0.19);
    droneTiltGroup.add(droneEye);

    const bellyEmitter = new THREE.Mesh(this.assets.octGeo, visorMat);
    bellyEmitter.scale.set(0.06, 0.075, 0.06);
    bellyEmitter.position.set(0, -0.07, 0.04);
    droneTiltGroup.add(bellyEmitter);

    const droneRotors: THREE.Group[] = [];
    for (const rx of [-0.23, 0.23]) {
      for (const rz of [-0.21, 0.21]) {
        const arm = new THREE.Mesh(
          this.assets.atlasStealthBoxGeo,
          this.assets.atlasArmorMat
        );
        arm.scale.set(0.038, 0.028, 0.24);
        arm.position.set(rx * 0.55, 0.015, rz * 0.55);
        arm.rotation.y = Math.atan2(rx, rz);
        droneTiltGroup.add(arm);

        const pod = new THREE.Mesh(
          this.assets.atlasStealthCylGeo,
          this.assets.atlasArmorMat
        );
        pod.scale.set(0.044, 0.062, 0.044);
        pod.position.set(rx, 0.025, rz);
        droneTiltGroup.add(pod);

        const bladeHub = new THREE.Group();
        bladeHub.position.set(rx, 0.062, rz);
        const bladeA = new THREE.Mesh(
          this.assets.atlasStealthBoxGeo,
          this.assets.atlasArmorMat
        );
        bladeA.scale.set(0.26, 0.01, 0.032);
        const bladeB = new THREE.Mesh(
          this.assets.atlasBrassBoxGeo,
          this.assets.atlasBrassMat
        );
        bladeB.scale.set(0.032, 0.01, 0.26);
        bladeHub.add(bladeA, bladeB);
        droneTiltGroup.add(bladeHub);
        droneRotors.push(bladeHub);

        const blurDisc = new THREE.Mesh(
          this.assets.rotorDiscGeo,
          this.assets.rotorBlurMat
        );
        blurDisc.position.set(rx, 0.058, rz);
        droneTiltGroup.add(blurDisc);
      }
    }

    // Build Drone Mk.II Upgrade: Twin Swept Squad Winglets + Brushed Brass Dorsal Fin + Dual Weld Emitter Prongs
    const droneMk2Group = new THREE.Group();
    droneMk2Group.visible = false;
    for (const sx of [-1, 1]) {
      const winglet = new THREE.Mesh(
        this.assets.personalDroneWingletGeo,
        trimMat
      );
      winglet.position.set(sx * 0.24, 0.03, -0.05);
      winglet.rotation.y = sx * -0.38;
      winglet.rotation.z = sx * 0.16;
      droneMk2Group.add(winglet);

      const strobe = new THREE.Mesh(
        this.assets.octGeo,
        this.assets.carbineGlowMat
      );
      strobe.scale.setScalar(0.034);
      strobe.position.set(sx * 0.34, 0.045, -0.09);
      droneMk2Group.add(strobe);

      const weldProng = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      weldProng.scale.set(0.032, 0.08, 0.032);
      weldProng.position.set(sx * 0.08, -0.08, 0.09);
      weldProng.rotation.z = sx * -0.22;
      weldProng.rotation.x = 0.35;
      droneMk2Group.add(weldProng);

      const prongTip = new THREE.Mesh(
        this.assets.octGeo,
        this.assets.carbineGlowMat
      );
      prongTip.scale.setScalar(0.024);
      prongTip.position.set(sx * 0.09, -0.115, 0.11);
      droneMk2Group.add(prongTip);
    }
    const mk2Fin = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    mk2Fin.scale.set(0.035, 0.075, 0.14);
    mk2Fin.position.set(0, 0.105, -0.06);
    droneMk2Group.add(mk2Fin);
    droneTiltGroup.add(droneMk2Group);

    const weldBeamOuter = new THREE.Mesh(this.assets.unitCyl, weldOuterMat);
    weldBeamOuter.visible = false;
    const weldBeamInner = new THREE.Mesh(
      this.assets.unitCyl,
      this.assets.whiteCoreBasicMat
    );
    weldBeamInner.visible = false;
    const weldSparkMesh = new THREE.Mesh(this.assets.octGeo, weldOuterMat);
    weldSparkMesh.visible = false;

    const cursorGroup = new THREE.Group();
    cursorGroup.visible = false;
    const cursorBox = new THREE.Mesh(this.assets.unitBox, cursorWireMat);
    cursorBox.position.y = 0.08;
    const cursorPad = new THREE.Mesh(this.assets.unitBox, cursorFillMat);
    cursorGroup.add(cursorBox, cursorPad);

    return {
      visorMat,
      trimMat,
      ringMat,
      weldOuterMat,
      ziplineGroup,
      pulleyGroup,
      pulleyDropStrut,
      pulleyGripBar,
      tetherMesh,
      droneGroup,
      droneTiltGroup,
      droneRotors,
      droneMk2Group,
      weldBeamOuter,
      weldBeamInner,
      weldSparkMesh,
      cursorGroup,
      cursorBox,
      cursorPad,
    };
  }

  private createHumanPioneerVisual(p: PlayerEntity): PlayerVisual {
    const disposables: THREE.Material[] = [];
    const squadColor = new THREE.Color(p.color || '#38bdf8');
    const shared = this.createSharedPlayerRigSupport(squadColor, disposables);

    const avatarRoot = new THREE.Group();
    const footRing = new THREE.Mesh(this.assets.ringFlat, shared.ringMat);
    footRing.position.y = 0.03;
    avatarRoot.add(footRing);

    const exoSpeedRing = new THREE.Mesh(
      this.assets.ringThin,
      this.assets.exoRingMat
    );
    exoSpeedRing.position.y = 0.045;
    exoSpeedRing.visible = false;
    avatarRoot.add(exoSpeedRing);

    const bodyRig = new THREE.Group();
    avatarRoot.add(bodyRig);

    // 1. Pelvis Undersuit ('pioneer_expedition_weave'), Brushed Brass Buckle, High-Volt Pouches & Endfield Coat Flaps + Squad Tabard
    const pelvis = new THREE.Mesh(
      this.assets.pioneerPelvisGeo,
      this.assets.atlasArmorMat
    );
    pelvis.position.set(0, 0.56, 0);
    pelvis.castShadow = true;
    bodyRig.add(pelvis);

    const buckle = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    buckle.scale.set(0.095, 0.062, 0.042);
    buckle.position.set(0, 0.57, 0.11);
    bodyRig.add(buckle);

    for (const sx of [-1, 1]) {
      const pouch = new THREE.Mesh(
        this.assets.atlasHighvoltBoxGeo,
        this.assets.atlasArmorMat
      );
      pouch.scale.set(0.058, 0.098, 0.11);
      pouch.position.set(sx * 0.168, 0.565, 0.02);
      bodyRig.add(pouch);

      // Flared Ceramic-Ivory Endfield Expedition Coat Side-Flaps ('endfield_ivory' + 'brass_instrument_trim' hem)
      const coatFlap = new THREE.Mesh(
        this.assets.pioneerCoatFlapGeo,
        this.assets.atlasCeramicMat
      );
      coatFlap.position.set(sx * 0.188, 0.49, -0.015);
      coatFlap.rotation.z = sx * 0.22;
      coatFlap.castShadow = true;
      bodyRig.add(coatFlap);
    }

    // Dedicated Squad-Colored Tactical Expedition Tabards (front belt sash + rear trailing coat tabard)
    const frontSash = new THREE.Mesh(
      this.assets.pioneerTabardGeo,
      shared.trimMat
    );
    frontSash.scale.set(0.62, 0.72, 0.85);
    frontSash.position.set(-0.065, 0.47, 0.112);
    frontSash.rotation.x = -0.14;
    frontSash.rotation.z = -0.08;
    bodyRig.add(frontSash);

    const rearTabard = new THREE.Mesh(
      this.assets.pioneerTabardGeo,
      shared.trimMat
    );
    rearTabard.position.set(0, 0.495, -0.125);
    rearTabard.rotation.x = 0.2;
    rearTabard.castShadow = true;
    bodyRig.add(rearTabard);

    // 2. Articulated Hip -> Slate-Navy Expedition-Weave Thigh -> Carbon-Stealth Shin Greave & Exo-Boot
    const bootThrusters: THREE.Mesh[] = [];
    const makeArticulatedLeg = (
      xOff: number
    ): { hip: THREE.Group; knee: THREE.Group } => {
      const hip = new THREE.Group();
      hip.position.set(xOff, 0.54, 0);

      const hipJoint = new THREE.Mesh(
        this.assets.atlasSlateSphereGeo,
        this.assets.atlasArmorMat
      );
      hipJoint.scale.setScalar(0.068);
      hip.add(hipJoint);

      const thigh = new THREE.Mesh(
        this.assets.pioneerThighGeo,
        this.assets.atlasArmorMat
      );
      thigh.position.set(0, -0.125, 0);
      thigh.castShadow = true;
      hip.add(thigh);

      const thighHolster = new THREE.Mesh(
        this.assets.atlasIvoryTrimBoxGeo,
        this.assets.atlasCeramicMat
      );
      thighHolster.scale.set(0.032, 0.15, 0.11);
      thighHolster.position.set(xOff < 0 ? -0.066 : 0.066, -0.115, 0.01);
      hip.add(thighHolster);

      const knee = new THREE.Group();
      knee.position.set(0, -0.25, 0);
      hip.add(knee);

      const kneePad = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      kneePad.scale.set(0.128, 0.096, 0.072);
      kneePad.position.set(0, 0.005, 0.075);
      knee.add(kneePad);

      const kneeRivet = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      kneeRivet.scale.set(0.088, 0.024, 0.022);
      kneeRivet.position.set(0, 0.028, 0.106);
      knee.add(kneeRivet);

      const shin = new THREE.Mesh(
        this.assets.pioneerShinGeo,
        this.assets.atlasArmorMat
      );
      shin.position.set(0, -0.115, 0);
      shin.castShadow = true;
      knee.add(shin);

      const bootBody = new THREE.Mesh(
        this.assets.pioneerBootGeo,
        this.assets.atlasArmorMat
      );
      bootBody.position.set(0, -0.23, 0.035);
      bootBody.castShadow = true;
      knee.add(bootBody);

      const bootToe = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      bootToe.scale.set(0.138, 0.068, 0.08);
      bootToe.position.set(0, -0.248, 0.125);
      knee.add(bootToe);

      const bootSole = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasDarkMat
      );
      bootSole.scale.set(0.16, 0.032, 0.245);
      bootSole.position.set(0, -0.275, 0.035);
      knee.add(bootSole);

      const bootVent = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      bootVent.scale.set(0.168, 0.05, 0.1);
      bootVent.position.set(0, -0.215, -0.04);
      knee.add(bootVent);

      const heelNozzle = new THREE.Mesh(
        this.assets.atlasStealthCylGeo,
        this.assets.atlasArmorMat
      );
      heelNozzle.rotation.x = Math.PI * 0.5;
      heelNozzle.scale.set(0.034, 0.042, 0.034);
      heelNozzle.position.set(0, -0.215, -0.095);
      knee.add(heelNozzle);

      bootThrusters.push(bootVent, heelNozzle);
      bodyRig.add(hip);
      return { hip, knee };
    };

    const leftLeg = makeArticulatedLeg(-0.115);
    const rightLeg = makeArticulatedLeg(0.115);

    // 3. Sculpted Endfield Torso Undersuit, Ceramic-Ivory Cuirass, Squad Scarf/Pauldrons & High-Volt Carbon Backpack
    const abdomen = new THREE.Mesh(
      this.assets.atlasExpeditionWeaveCylGeo,
      this.assets.atlasArmorMat
    );
    abdomen.scale.set(0.155, 0.2, 0.13);
    abdomen.position.set(0, 0.68, 0);
    abdomen.castShadow = true;
    bodyRig.add(abdomen);

    const cuirass = new THREE.Mesh(
      this.assets.pioneerCuirassGeo,
      this.assets.atlasCeramicMat
    );
    cuirass.position.set(0, 0.88, 0.01);
    cuirass.castShadow = true;
    bodyRig.add(cuirass);

    const chestPlate = new THREE.Mesh(
      this.assets.pioneerChestPlateGeo,
      this.assets.atlasCeramicMat
    );
    chestPlate.position.set(0, 0.9, 0.125);
    chestPlate.rotation.x = -0.08;
    bodyRig.add(chestPlate);

    // Industrial Tool Harness Straps ('highvolt_carbon' + 'brass_instrument_trim' chest buckles)
    for (const sx of [-0.09, 0.09]) {
      const strap = new THREE.Mesh(
        this.assets.atlasHighvoltBoxGeo,
        this.assets.atlasArmorMat
      );
      strap.scale.set(0.042, 0.295, 0.246);
      strap.position.set(sx, 0.89, 0.015);
      bodyRig.add(strap);

      const strapClip = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      strapClip.scale.set(0.05, 0.032, 0.025);
      strapClip.position.set(sx, 0.98, 0.135);
      bodyRig.add(strapClip);
    }

    const collar = new THREE.Mesh(
      this.assets.atlasExpeditionWeaveCylGeo,
      this.assets.atlasArmorMat
    );
    collar.scale.set(0.14, 0.09, 0.14);
    collar.position.set(0, 1.06, 0);
    bodyRig.add(collar);

    // Sculpted Squad-Colored Tactical Expedition Scarf Collar
    const neckScarf = new THREE.Mesh(
      this.assets.atlasIvoryTrimBoxGeo,
      shared.trimMat
    );
    neckScarf.scale.set(0.245, 0.058, 0.235);
    neckScarf.position.set(0, 1.055, 0.012);
    neckScarf.rotation.x = 0.08;
    bodyRig.add(neckScarf);

    for (const sx of [-0.23, 0.23]) {
      const pauldron = new THREE.Mesh(
        this.assets.pioneerPauldronGeo,
        shared.trimMat
      );
      pauldron.position.set(sx, 0.99, 0.01);
      pauldron.rotation.z = sx < 0 ? 0.22 : -0.22;
      pauldron.castShadow = true;
      bodyRig.add(pauldron);

      const pTrim = new THREE.Mesh(
        this.assets.pioneerPauldronTrimGeo,
        this.assets.atlasBrassMat
      );
      pTrim.position.set(sx * 1.03, 0.935, 0.01);
      pTrim.rotation.z = sx < 0 ? 0.22 : -0.22;
      bodyRig.add(pTrim);
    }

    // Heavy Expedition Backpack ('highvolt_carbon' + 'brass_instrument_trim' + 'telemetry_screen' + 'aether_conduit' cell)
    const pack = new THREE.Mesh(
      this.assets.pioneerBackpackGeo,
      this.assets.atlasArmorMat
    );
    pack.position.set(0, 0.87, -0.175);
    pack.castShadow = true;
    bodyRig.add(pack);

    const packSquadTrim = new THREE.Mesh(
      this.assets.atlasIvoryTrimBoxGeo,
      shared.trimMat
    );
    packSquadTrim.scale.set(0.29, 0.042, 0.165);
    packSquadTrim.position.set(0, 1.025, -0.175);
    bodyRig.add(packSquadTrim);

    const packRoll = new THREE.Mesh(
      this.assets.pioneerPackRollGeo,
      this.assets.atlasArmorMat
    );
    packRoll.rotation.z = Math.PI * 0.5;
    packRoll.position.set(0, 1.08, -0.175);
    bodyRig.add(packRoll);

    // Upper Recessed 'telemetry_screen' Diagnostic Bay on Pack Rear (-Z)
    const packScreenBezel = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    packScreenBezel.scale.set(0.175, 0.118, 0.022);
    packScreenBezel.position.set(0, 0.935, -0.252);
    bodyRig.add(packScreenBezel);

    const packTelemetry = new THREE.Mesh(
      this.assets.pioneerPackTelemetryGeo,
      this.assets.atlasArmorMat
    );
    packTelemetry.position.set(0, 0.935, -0.265);
    packTelemetry.rotation.y = Math.PI;
    bodyRig.add(packTelemetry);

    // Lower 'aether_conduit' Cylindrical Power Cell + Squad Status Pip
    const coreBezel = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    coreBezel.scale.set(0.19, 0.088, 0.032);
    coreBezel.position.set(0, 0.77, -0.252);
    bodyRig.add(coreBezel);

    const packAetherCell = new THREE.Mesh(
      this.assets.pioneerPackCellGeo,
      this.assets.atlasArmorMat
    );
    packAetherCell.rotation.z = Math.PI * 0.5;
    packAetherCell.position.set(0, 0.77, -0.265);
    bodyRig.add(packAetherCell);

    const packCore = new THREE.Mesh(this.assets.unitBox, shared.visorMat);
    packCore.scale.set(0.036, 0.036, 0.032);
    packCore.position.set(0.105, 0.935, -0.256);
    bodyRig.add(packCore);

    const antennaMast = new THREE.Mesh(
      this.assets.atlasBrassCylGeo,
      this.assets.atlasBrassMat
    );
    antennaMast.scale.set(0.012, 0.34, 0.012);
    antennaMast.position.set(-0.11, 1.21, -0.2);
    bodyRig.add(antennaMast);

    const antennaTip = new THREE.Mesh(this.assets.sphereGeo, shared.visorMat);
    antennaTip.scale.setScalar(0.022);
    antennaTip.position.set(-0.11, 1.39, -0.2);
    bodyRig.add(antennaTip);

    // Gear 1: Zipline Harness Mk.I Chest Winch ('highvolt_carbon') & Brushed Brass Carabiner Clevis Rig
    const harnessGroup = new THREE.Group();
    const winchDrum = new THREE.Mesh(
      this.assets.atlasStealthCylGeo,
      this.assets.atlasArmorMat
    );
    winchDrum.rotation.x = Math.PI * 0.5;
    winchDrum.scale.set(0.072, 0.08, 0.072);
    winchDrum.position.set(0, 0.91, 0.185);
    harnessGroup.add(winchDrum);

    const carabiner = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    carabiner.scale.set(0.068, 0.11, 0.08);
    carabiner.position.set(0, 0.96, 0.24);
    harnessGroup.add(carabiner);

    const winchLed = new THREE.Mesh(
      this.assets.octGeo,
      this.assets.carbineGlowMat
    );
    winchLed.scale.setScalar(0.024);
    winchLed.position.set(0, 0.91, 0.23);
    harnessGroup.add(winchLed);
    bodyRig.add(harnessGroup);

    // 4. Sculpted Ceramic-Ivory Explorer Helmet ('endfield_ivory') with Carbon-Stealth Visor Bezel & Brass Comms
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.11, 0);
    bodyRig.add(headGroup);

    const helmetDome = new THREE.Mesh(
      this.assets.atlasIvorySphereGeo,
      this.assets.atlasCeramicMat
    );
    helmetDome.scale.set(0.175, 0.185, 0.195);
    helmetDome.position.set(0, 0.14, 0.005);
    helmetDome.castShadow = true;
    headGroup.add(helmetDome);

    const browCrest = new THREE.Mesh(
      this.assets.atlasIvoryTrimBoxGeo,
      shared.trimMat
    );
    browCrest.scale.set(0.21, 0.055, 0.23);
    browCrest.position.set(0, 0.245, 0.025);
    browCrest.rotation.x = 0.12;
    headGroup.add(browCrest);

    const chinGuard = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasArmorMat
    );
    chinGuard.scale.set(0.19, 0.085, 0.15);
    chinGuard.position.set(0, 0.075, 0.085);
    headGroup.add(chinGuard);

    const visorFrame = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasDarkMat
    );
    visorFrame.scale.set(0.255, 0.095, 0.11);
    visorFrame.position.set(0, 0.155, 0.122);
    visorFrame.rotation.x = 0.09;
    headGroup.add(visorFrame);

    const visor = new THREE.Mesh(this.assets.unitBox, shared.visorMat);
    visor.scale.set(0.235, 0.056, 0.03);
    visor.position.set(0, 0.155, 0.17);
    visor.rotation.x = 0.09;
    headGroup.add(visor);

    for (const sx of [-0.18, 0.18]) {
      const earPod = new THREE.Mesh(
        this.assets.atlasStealthCylGeo,
        this.assets.atlasArmorMat
      );
      earPod.rotation.z = Math.PI * 0.5;
      earPod.scale.set(0.055, 0.038, 0.055);
      earPod.position.set(sx, 0.145, 0);
      headGroup.add(earPod);

      const earAccent = new THREE.Mesh(
        this.assets.atlasBrassCylGeo,
        this.assets.atlasBrassMat
      );
      earAccent.rotation.z = Math.PI * 0.5;
      earAccent.scale.set(0.03, 0.046, 0.03);
      earAccent.position.set(sx, 0.145, 0);
      headGroup.add(earAccent);
    }

    const headlampRim = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasArmorMat
    );
    headlampRim.scale.set(0.1, 0.038, 0.048);
    headlampRim.position.set(0, 0.242, 0.148);
    headGroup.add(headlampRim);

    const headlampCap = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    headlampCap.scale.set(0.068, 0.02, 0.018);
    headlampCap.position.set(0, 0.242, 0.168);
    headGroup.add(headlampCap);

    // 5. Articulated IK Arms ('pioneer_expedition_weave' upper arms + 'ivory_clean_trim' forearms + squad cuffs + stealth gloves)
    const makeIkArm = (sx: number): IkArmVisual => {
      const shoulder = new THREE.Vector3(sx, 0.95, 0.01);
      const upperMesh = new THREE.Mesh(
        this.assets.atlasExpeditionWeaveBoxGeo,
        this.assets.atlasArmorMat
      );
      upperMesh.castShadow = true;
      const elbowJoint = new THREE.Mesh(
        this.assets.atlasSlateSphereGeo,
        this.assets.atlasBrassMat
      );
      elbowJoint.scale.setScalar(0.052);
      const forearmMesh = new THREE.Mesh(
        this.assets.atlasIvoryTrimBoxGeo,
        this.assets.atlasCeramicMat
      );
      forearmMesh.castShadow = true;
      const gauntletMesh = new THREE.Mesh(
        this.assets.atlasIvoryTrimBoxGeo,
        shared.trimMat
      );
      const handMesh = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      handMesh.scale.set(0.084, 0.088, 0.09);

      bodyRig.add(upperMesh, elbowJoint, forearmMesh, gauntletMesh, handMesh);
      return {
        shoulder,
        upperMesh,
        elbowJoint,
        forearmMesh,
        gauntletMesh,
        handMesh,
      };
    };

    const armL = makeIkArm(-0.215);
    const armR = makeIkArm(0.215);

    // Sculpted Endfield Tactical Carbine ('endfield_ivory' receiver + 'highvolt_carbon' stock/handguard + 'brass_instrument_trim' brake)
    const carbineGroup = new THREE.Group();
    bodyRig.add(carbineGroup);

    const stock = new THREE.Mesh(
      this.assets.atlasHighvoltBoxGeo,
      this.assets.atlasArmorMat
    );
    stock.scale.set(0.062, 0.095, 0.17);
    stock.position.set(0, -0.01, -0.1);
    carbineGroup.add(stock);

    const grip = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasArmorMat
    );
    grip.scale.set(0.052, 0.1, 0.058);
    grip.position.set(0, -0.065, -0.015);
    grip.rotation.x = 0.24;
    carbineGroup.add(grip);

    const receiver = new THREE.Mesh(
      this.assets.pioneerCarbineReceiverGeo,
      this.assets.atlasCeramicMat
    );
    receiver.position.set(0, 0.015, 0.13);
    receiver.castShadow = true;
    carbineGroup.add(receiver);

    const handguard = new THREE.Mesh(
      this.assets.pioneerCarbineHandguardGeo,
      this.assets.atlasArmorMat
    );
    handguard.position.set(0, -0.012, 0.19);
    carbineGroup.add(handguard);

    const holoSight = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    holoSight.scale.set(0.05, 0.038, 0.068);
    holoSight.position.set(0, 0.082, 0.08);
    carbineGroup.add(holoSight);

    const carbineTip = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    carbineTip.scale.set(0.07, 0.072, 0.095);
    carbineTip.position.set(0, 0.018, 0.335);
    carbineGroup.add(carbineTip);

    // Gear 4: Arc Carbine Overclock (Carbon-Stealth Rail-Prongs + Cyan Muzzle Tips + Copper Coils)
    const arcUpgradeGroup = new THREE.Group();
    arcUpgradeGroup.visible = false;
    for (const sy of [-0.046, 0.052]) {
      const railBody = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      railBody.scale.set(0.04, 0.026, 0.22);
      railBody.position.set(0, 0.015 + sy, 0.29);
      arcUpgradeGroup.add(railBody);

      const railTip = new THREE.Mesh(
        this.assets.unitBox,
        this.assets.carbineGlowMat
      );
      railTip.scale.set(0.034, 0.022, 0.055);
      railTip.position.set(0, 0.015 + sy, 0.42);
      arcUpgradeGroup.add(railTip);
    }
    for (const sx of [-0.05, 0.05]) {
      const coilHousing = new THREE.Mesh(
        this.assets.atlasCopperCylGeo,
        this.assets.atlasArmorMat
      );
      coilHousing.rotation.x = Math.PI * 0.5;
      coilHousing.scale.set(0.022, 0.12, 0.022);
      coilHousing.position.set(sx, 0.015, 0.16);
      arcUpgradeGroup.add(coilHousing);

      const coilRing = new THREE.Mesh(
        this.assets.unitCyl,
        this.assets.carbineGlowMat
      );
      coilRing.rotation.x = Math.PI * 0.5;
      coilRing.scale.set(0.026, 0.04, 0.026);
      coilRing.position.set(sx, 0.015, 0.16);
      arcUpgradeGroup.add(coilRing);
    }
    carbineGroup.add(arcUpgradeGroup);

    const vis: PlayerVisual = {
      id: p.id,
      colorHex: p.color,
      isBot: false,
      avatarRoot,
      bodyRig,
      footRing,
      exoSpeedRing,
      legL: leftLeg.hip,
      legR: rightLeg.hip,
      kneeL: leftLeg.knee,
      kneeR: rightLeg.knee,
      armL,
      armR,
      headGroup,
      carbineGroup,
      harnessGroup,
      bootThrusters,
      carbineTip,
      arcUpgradeGroup,
      ziplineGroup: shared.ziplineGroup,
      pulleyGroup: shared.pulleyGroup,
      pulleyDropStrut: shared.pulleyDropStrut,
      pulleyGripBar: shared.pulleyGripBar,
      tetherMesh: shared.tetherMesh,
      droneGroup: shared.droneGroup,
      droneTiltGroup: shared.droneTiltGroup,
      droneRotors: shared.droneRotors,
      droneMk2Group: shared.droneMk2Group,
      dronePos: new THREE.Vector3(p.x, 2, p.z),
      weldBeamOuter: shared.weldBeamOuter,
      weldBeamInner: shared.weldBeamInner,
      weldSparkMesh: shared.weldSparkMesh,
      cursorGroup: shared.cursorGroup,
      cursorBox: shared.cursorBox,
      cursorPad: shared.cursorPad,
      smoothX: p.x,
      smoothY: 0,
      smoothZ: p.z,
      smoothYaw: p.facing,
      initialized: false,
      walkPhase: 0,
      lastFireCooldown: p.fireCooldown,
      recoilTimer: 0,
      disposables,
    };

    this.poseHumanCarbineAndArms(vis, 0, 0, false);
    return vis;
  }

  private createAdaBotVisual(p: PlayerEntity): PlayerVisual {
    const disposables: THREE.Material[] = [];
    const squadColor = new THREE.Color(p.color || '#f59e0b');
    const shared = this.createSharedPlayerRigSupport(squadColor, disposables);

    const avatarRoot = new THREE.Group();
    const footRing = new THREE.Mesh(this.assets.ringFlat, shared.ringMat);
    footRing.position.y = 0.03;
    avatarRoot.add(footRing);

    const exoSpeedRing = new THREE.Mesh(
      this.assets.ringThin,
      this.assets.exoRingMat
    );
    exoSpeedRing.position.y = 0.045;
    exoSpeedRing.visible = false;
    avatarRoot.add(exoSpeedRing);

    const bodyRig = new THREE.Group();
    bodyRig.position.y = 0.72;
    avatarRoot.add(bodyRig);

    // 1. ADA-7 Command Division Livery: Ceramic-Ivory Core & Dome ('endfield_ivory' / 'ivory_clean_trim'),
    //    Brushed Brass Waist Ring ('brass_instrument_trim') & Front Diagnostic Bay ('telemetry_screen')
    const coreHull = new THREE.Mesh(
      this.assets.adaCoreHullGeo,
      this.assets.atlasCeramicMat
    );
    coreHull.castShadow = true;
    bodyRig.add(coreHull);

    const topCap = new THREE.Mesh(
      this.assets.adaTopDomeGeo,
      this.assets.atlasCeramicMat
    );
    topCap.scale.set(1, 0.5, 1);
    topCap.position.y = 0.16;
    bodyRig.add(topCap);

    for (const sx of [-0.22, 0.22]) {
      const sideCowl = new THREE.Mesh(
        this.assets.adaSideCowlGeo,
        this.assets.atlasCeramicMat
      );
      sideCowl.position.set(sx, 0.04, 0.01);
      sideCowl.castShadow = true;
      bodyRig.add(sideCowl);
    }

    const waistBumper = new THREE.Mesh(
      this.assets.adaWaistBumperGeo,
      this.assets.atlasBrassMat
    );
    waistBumper.position.y = -0.04;
    bodyRig.add(waistBumper);

    // Front Diagnostic Bay Bezel ('carbon_stealth_plate' + 'brass_instrument_trim') + 'telemetry_screen' Quad
    const chestConsole = new THREE.Mesh(
      this.assets.adaChestBezelGeo,
      this.assets.atlasArmorMat
    );
    chestConsole.position.set(0, 0.065, 0.23);
    bodyRig.add(chestConsole);

    const chestBrassTrim = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    chestBrassTrim.scale.set(0.198, 0.022, 0.056);
    chestBrassTrim.position.set(0, -0.01, 0.23);
    bodyRig.add(chestBrassTrim);

    const telemetryScreen = new THREE.Mesh(
      this.assets.adaTelemetryQuadGeo,
      this.assets.atlasArmorMat
    );
    telemetryScreen.position.set(0, 0.065, 0.258);
    bodyRig.add(telemetryScreen);

    // Rear AIC Battery Pack ('aether_conduit' + 'highvolt_carbon' + Brushed Brass Latches)
    const rearPack = new THREE.Mesh(
      this.assets.adaRearPackGeo,
      this.assets.atlasArmorMat
    );
    rearPack.position.set(0, 0.04, -0.24);
    rearPack.castShadow = true;
    bodyRig.add(rearPack);

    const rearBrassLatch = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    rearBrassLatch.scale.set(0.228, 0.032, 0.118);
    rearBrassLatch.position.set(0, 0.15, -0.24);
    bodyRig.add(rearBrassLatch);

    // 2. Obsidian Lower Thruster Skirt ('carbon_stealth_plate') + Non-Blooming Translucent Hover Ring
    const thrusterSkirt = new THREE.Mesh(
      this.assets.adaThrusterSkirtGeo,
      this.assets.atlasArmorMat
    );
    thrusterSkirt.position.y = -0.155;
    thrusterSkirt.castShadow = true;
    bodyRig.add(thrusterSkirt);

    const thrusterBell = new THREE.Mesh(
      this.assets.adaThrusterBellGeo,
      this.assets.atlasArmorMat
    );
    thrusterBell.position.y = -0.24;
    bodyRig.add(thrusterBell);

    const botHoverRing = new THREE.Mesh(
      this.assets.hoverTorusGeo,
      this.assets.botHoverRingMat
    );
    botHoverRing.rotation.x = Math.PI * 0.5;
    botHoverRing.position.y = -0.34;
    bodyRig.add(botHoverRing);

    const botJetCone = new THREE.Mesh(
      this.assets.spikeCone,
      this.assets.botJetMat
    );
    botJetCone.rotation.x = Math.PI;
    botJetCone.scale.set(0.14, 0.2, 0.14);
    botJetCone.position.y = -0.35;
    bodyRig.add(botJetCone);

    const bootThrusters: THREE.Mesh[] = [];
    for (const sx of [-0.21, 0.21]) {
      const sideVane = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      sideVane.scale.set(0.048, 0.125, 0.145);
      sideVane.position.set(sx, -0.175, -0.05);
      sideVane.rotation.z = sx < 0 ? 0.28 : -0.28;
      bodyRig.add(sideVane);
      bootThrusters.push(sideVane);
    }

    // Dorsal Zipline Sky-Clamp ('brass_instrument_trim') & Carbon Gantry Strut (Gear 1)
    const harnessGroup = new THREE.Group();
    const clampGantry = new THREE.Mesh(
      this.assets.atlasHighvoltBoxGeo,
      this.assets.atlasArmorMat
    );
    orientLimbSegment(
      clampGantry,
      0,
      0.16,
      -0.2,
      0,
      0.54,
      0.0,
      0.044,
      0.048,
      this.scratchDir
    );
    harnessGroup.add(clampGantry);

    const skyClamp = new THREE.Mesh(
      this.assets.atlasBrassBoxGeo,
      this.assets.atlasBrassMat
    );
    skyClamp.scale.set(0.09, 0.095, 0.1);
    skyClamp.position.set(0, 0.55, 0.0);
    harnessGroup.add(skyClamp);
    bodyRig.add(harnessGroup);

    // 3. Articulated Ceramic-Ivory Head Cowl ('endfield_ivory') + Brushed Brass Crown + 'gold_quantum' Stabilizer Ears
    const botHead = new THREE.Group();
    botHead.position.set(0, 0.27, 0.02);
    bodyRig.add(botHead);

    const headShell = new THREE.Mesh(
      this.assets.adaHeadShellGeo,
      this.assets.atlasCeramicMat
    );
    headShell.position.y = 0.08;
    headShell.castShadow = true;
    botHead.add(headShell);

    const headCrownBand = new THREE.Mesh(
      this.assets.adaCrownBandGeo,
      this.assets.atlasBrassMat
    );
    headCrownBand.position.set(0, 0.184, 0);
    botHead.add(headCrownBand);

    const visorHood = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasArmorMat
    );
    visorHood.scale.set(0.28, 0.16, 0.075);
    visorHood.position.set(0, 0.08, 0.115);
    botHead.add(visorHood);

    const opticIris = new THREE.Mesh(
      this.assets.atlasBrassCylGeo,
      this.assets.atlasBrassMat
    );
    opticIris.rotation.x = Math.PI * 0.5;
    opticIris.scale.set(0.068, 0.034, 0.068);
    opticIris.position.set(0, 0.08, 0.15);
    botHead.add(opticIris);

    const monoOptic = new THREE.Mesh(
      this.assets.sphereGeo,
      this.assets.carbineGlowMat
    );
    monoOptic.scale.set(0.046, 0.046, 0.03);
    monoOptic.position.set(0, 0.08, 0.166);
    botHead.add(monoOptic);

    const makeRabbitEar = (sx: number): THREE.Group => {
      const earPivot = new THREE.Group();
      earPivot.position.set(sx * 0.12, 0.175, -0.03);
      earPivot.rotation.z = sx * -0.26;
      earPivot.rotation.x = -0.18;

      const earBase = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      earBase.scale.set(0.054, 0.052, 0.076);
      earBase.position.y = 0.02;
      earPivot.add(earBase);

      const blade = new THREE.Mesh(
        this.assets.adaEarBladeGeo,
        this.assets.atlasBrassMat
      );
      blade.position.y = 0.12;
      earPivot.add(blade);

      const earTip = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      earTip.scale.set(0.046, 0.052, 0.074);
      earTip.position.y = 0.212;
      earPivot.add(earTip);

      const earLed = new THREE.Mesh(
        this.assets.octGeo,
        this.assets.carbineGlowMat
      );
      earLed.scale.setScalar(0.022);
      earLed.position.set(0, 0.25, 0);
      earPivot.add(earLed);

      botHead.add(earPivot);
      return earPivot;
    };
    const botEarL = makeRabbitEar(-1);
    const botEarR = makeRabbitEar(1);

    // 4. Articulated Ceramic-Ivory & Brass Utility Pincer Arm + Endfield Ivory Rotary Blaster Arm
    const botArmL = new THREE.Group();
    botArmL.position.set(-0.29, 0.04, 0.02);
    bodyRig.add(botArmL);

    const shoulderL = new THREE.Mesh(
      this.assets.atlasSlateSphereGeo,
      this.assets.atlasArmorMat
    );
    shoulderL.scale.setScalar(0.065);
    botArmL.add(shoulderL);

    const strutL = new THREE.Mesh(
      this.assets.adaArmStrutGeo,
      this.assets.atlasCeramicMat
    );
    strutL.position.set(-0.02, -0.03, 0.11);
    botArmL.add(strutL);

    for (const py of [-0.035, 0.035]) {
      const claw = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      claw.scale.set(0.03, 0.024, 0.11);
      claw.position.set(-0.02, -0.03 + py, 0.25);
      claw.rotation.x = py < 0 ? -0.2 : 0.2;
      botArmL.add(claw);
    }

    const botArmR = new THREE.Group();
    botArmR.position.set(0.29, 0.04, 0.02);
    bodyRig.add(botArmR);

    const shoulderR = new THREE.Mesh(
      this.assets.atlasSlateSphereGeo,
      this.assets.atlasArmorMat
    );
    shoulderR.scale.setScalar(0.065);
    botArmR.add(shoulderR);

    const shroudR = new THREE.Mesh(
      this.assets.adaBlasterShroudGeo,
      this.assets.atlasCeramicMat
    );
    shroudR.position.set(0.02, -0.02, 0.13);
    botArmR.add(shroudR);

    const carbineTip = new THREE.Mesh(
      this.assets.atlasBrassCylGeo,
      this.assets.atlasBrassMat
    );
    carbineTip.rotation.x = Math.PI * 0.5;
    carbineTip.scale.set(0.04, 0.13, 0.04);
    carbineTip.position.set(0.02, -0.02, 0.305);
    botArmR.add(carbineTip);

    const arcUpgradeGroup = new THREE.Group();
    arcUpgradeGroup.visible = false;
    for (const sy of [-0.05, 0.05]) {
      const arcRailBody = new THREE.Mesh(
        this.assets.atlasStealthBoxGeo,
        this.assets.atlasArmorMat
      );
      arcRailBody.scale.set(0.032, 0.022, 0.19);
      arcRailBody.position.set(0.02, -0.02 + sy, 0.27);
      arcUpgradeGroup.add(arcRailBody);

      const arcRailTip = new THREE.Mesh(
        this.assets.unitBox,
        this.assets.carbineGlowMat
      );
      arcRailTip.scale.set(0.028, 0.02, 0.05);
      arcRailTip.position.set(0.02, -0.02 + sy, 0.385);
      arcUpgradeGroup.add(arcRailTip);
    }
    botArmR.add(arcUpgradeGroup);

    return {
      id: p.id,
      colorHex: p.color,
      isBot: true,
      avatarRoot,
      bodyRig,
      footRing,
      exoSpeedRing,
      botHead,
      botEarL,
      botEarR,
      botArmL,
      botArmR,
      botHoverRing,
      botJetCone,
      harnessGroup,
      bootThrusters,
      carbineTip,
      arcUpgradeGroup,
      ziplineGroup: shared.ziplineGroup,
      pulleyGroup: shared.pulleyGroup,
      pulleyDropStrut: shared.pulleyDropStrut,
      pulleyGripBar: shared.pulleyGripBar,
      tetherMesh: shared.tetherMesh,
      droneGroup: shared.droneGroup,
      droneTiltGroup: shared.droneTiltGroup,
      droneRotors: shared.droneRotors,
      droneMk2Group: shared.droneMk2Group,
      dronePos: new THREE.Vector3(p.x, 2, p.z),
      weldBeamOuter: shared.weldBeamOuter,
      weldBeamInner: shared.weldBeamInner,
      weldSparkMesh: shared.weldSparkMesh,
      cursorGroup: shared.cursorGroup,
      cursorBox: shared.cursorBox,
      cursorPad: shared.cursorPad,
      smoothX: p.x,
      smoothY: 0,
      smoothZ: p.z,
      smoothYaw: p.facing,
      initialized: false,
      walkPhase: 0,
      lastFireCooldown: p.fireCooldown,
      recoilTimer: 0,
      disposables,
    };
  }

  private createGridDroneVisual(index: number): GridDroneVisual {
    const group = new THREE.Group();
    group.visible = false;

    const tiltGroup = new THREE.Group();
    group.add(tiltGroup);

    // High-Visibility Two-Tone AIC Grid Logistics Drone:
    // Aerospace Ivory Shell ('endfield_ivory_roof' / 'endfield_ivory') + Vermilion-Amber Nose/Tail Stabilizers
    const fuselage = new THREE.Mesh(
      this.assets.gridDroneFuselageGeo,
      this.assets.atlasArmorMat
    );
    fuselage.castShadow = true;
    tiltGroup.add(fuselage);

    const dorsalCanopy = new THREE.Mesh(
      this.assets.gridDroneCanopyGeo,
      this.assets.atlasCeramicMat
    );
    dorsalCanopy.position.set(0, 0.076, -0.015);
    dorsalCanopy.castShadow = true;
    tiltGroup.add(dorsalCanopy);

    // Forward Nose Flight Stabilizer Canard & Aft Tailplane + Twin Vertical Stabilizer Fins ('vermilion_hazard_trim')
    const noseCanard = new THREE.Mesh(
      this.assets.gridDroneCanardGeo,
      this.assets.atlasArmorMat
    );
    noseCanard.position.set(0, -0.012, 0.185);
    tiltGroup.add(noseCanard);

    const aftTailplane = new THREE.Mesh(
      this.assets.gridDroneCanardGeo,
      this.assets.atlasArmorMat
    );
    aftTailplane.scale.set(0.88, 1, 0.92);
    aftTailplane.position.set(0, 0.038, -0.195);
    tiltGroup.add(aftTailplane);

    for (const sx of [-1, 1]) {
      const tailFin = new THREE.Mesh(
        this.assets.gridDroneStabilizerFinGeo,
        this.assets.atlasArmorMat
      );
      tailFin.position.set(sx * 0.108, 0.088, -0.175);
      tailFin.rotation.z = sx * -0.22;
      tailFin.rotation.x = -0.14;
      tiltGroup.add(tailFin);
    }

    const bellyChassis = new THREE.Mesh(
      this.assets.gridDroneBellyGeo,
      this.assets.atlasArmorMat
    );
    bellyChassis.position.y = -0.066;
    tiltGroup.add(bellyChassis);

    // Under-Slung Articulated Cargo Clamps in 'brass_instrument_trim'
    for (const cz of [-0.08, 0.09]) {
      const clampRail = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      clampRail.scale.set(0.215, 0.022, 0.032);
      clampRail.position.set(0, -0.096, cz);
      tiltGroup.add(clampRail);

      for (const sx of [-1, 1]) {
        const cargoJaw = new THREE.Mesh(
          this.assets.atlasBrassBoxGeo,
          this.assets.atlasBrassMat
        );
        cargoJaw.scale.set(0.026, 0.062, 0.034);
        cargoJaw.position.set(sx * 0.095, -0.122, cz);
        cargoJaw.rotation.z = sx * 0.28;
        tiltGroup.add(cargoJaw);
      }
    }

    const visorBezel = new THREE.Mesh(
      this.assets.atlasStealthBoxGeo,
      this.assets.atlasArmorMat
    );
    visorBezel.scale.set(0.19, 0.065, 0.04);
    visorBezel.position.set(0, 0.024, 0.182);
    tiltGroup.add(visorBezel);

    const sensorVisor = new THREE.Mesh(
      this.assets.unitBox,
      this.assets.carbineGlowMat
    );
    sensorVisor.scale.set(0.15, 0.038, 0.025);
    sensorVisor.position.set(0, 0.024, 0.2);
    tiltGroup.add(sensorVisor);

    const gimbalEmitter = new THREE.Mesh(
      this.assets.octGeo,
      this.assets.carbineGlowMat
    );
    gimbalEmitter.scale.set(0.062, 0.08, 0.062);
    gimbalEmitter.position.set(0, -0.11, 0.01);
    tiltGroup.add(gimbalEmitter);

    // Quad Shrouded Rotor Ducts in 'carbon_stealth_plate' + Brushed Brass Hub Collars
    const rotors: THREE.Group[] = [];
    for (const rx of [-0.28, 0.28]) {
      for (const rz of [-0.24, 0.24]) {
        const boom = new THREE.Mesh(
          this.assets.atlasStealthBoxGeo,
          this.assets.atlasArmorMat
        );
        boom.scale.set(0.044, 0.034, 0.28);
        boom.position.set(rx * 0.56, 0.02, rz * 0.56);
        boom.rotation.y = Math.atan2(rx, rz);
        tiltGroup.add(boom);

        const rotorDuct = new THREE.Mesh(
          this.assets.gridDroneRotorDuctGeo,
          this.assets.atlasStealthDoubleMat
        );
        rotorDuct.position.set(rx, 0.072, rz);
        tiltGroup.add(rotorDuct);

        const nacelle = new THREE.Mesh(
          this.assets.atlasStealthCylGeo,
          this.assets.atlasArmorMat
        );
        nacelle.scale.set(0.05, 0.082, 0.05);
        nacelle.position.set(rx, 0.032, rz);
        tiltGroup.add(nacelle);

        const nacelleBand = new THREE.Mesh(
          this.assets.atlasBrassCylGeo,
          this.assets.atlasBrassMat
        );
        nacelleBand.scale.set(0.056, 0.024, 0.056);
        nacelleBand.position.set(rx, 0.052, rz);
        tiltGroup.add(nacelleBand);

        const bladeHub = new THREE.Group();
        bladeHub.position.set(rx, 0.082, rz);
        const b1 = new THREE.Mesh(
          this.assets.atlasStealthBoxGeo,
          this.assets.atlasArmorMat
        );
        b1.scale.set(0.295, 0.012, 0.036);
        const b2 = new THREE.Mesh(
          this.assets.atlasBrassBoxGeo,
          this.assets.atlasBrassMat
        );
        b2.scale.set(0.036, 0.012, 0.295);
        bladeHub.add(b1, b2);
        tiltGroup.add(bladeHub);
        rotors.push(bladeHub);

        const blur = new THREE.Mesh(
          this.assets.rotorDiscGeo,
          this.assets.amberRotorBlurMat
        );
        blur.scale.set(0.98, 1, 0.98);
        blur.position.set(rx, 0.078, rz);
        tiltGroup.add(blur);
      }
    }

    const mk2Group = new THREE.Group();
    mk2Group.visible = false;
    for (const sx of [-1, 1]) {
      const wing = new THREE.Mesh(
        this.assets.gridDroneWingletGeo,
        this.assets.atlasArmorMat
      );
      wing.position.set(sx * 0.255, 0.038, -0.02);
      wing.rotation.y = sx * -0.35;
      wing.rotation.z = sx * 0.14;
      mk2Group.add(wing);

      const prong = new THREE.Mesh(
        this.assets.atlasBrassBoxGeo,
        this.assets.atlasBrassMat
      );
      prong.scale.set(0.03, 0.08, 0.03);
      prong.position.set(sx * 0.085, -0.11, 0.11);
      prong.rotation.x = 0.3;
      mk2Group.add(prong);

      const prongTip = new THREE.Mesh(
        this.assets.octGeo,
        this.assets.carbineGlowMat
      );
      prongTip.scale.setScalar(0.024);
      prongTip.position.set(sx * 0.085, -0.15, 0.125);
      mk2Group.add(prongTip);
    }
    tiltGroup.add(mk2Group);

    const weldBeamOuter = new THREE.Mesh(
      this.assets.unitCyl,
      this.assets.gridWeldOuterMat
    );
    weldBeamOuter.visible = false;
    const weldBeamInner = new THREE.Mesh(
      this.assets.unitCyl,
      this.assets.whiteCoreBasicMat
    );
    weldBeamInner.visible = false;
    const weldSpark = new THREE.Mesh(
      this.assets.octGeo,
      this.assets.gridWeldOuterMat
    );
    weldSpark.visible = false;

    return {
      index,
      group,
      tiltGroup,
      rotors,
      mk2Group,
      pos: new THREE.Vector3(48, 4, 68),
      initialized: false,
      assignedGhostId: null,
      weldBeamOuter,
      weldBeamInner,
      weldSpark,
    };
  }

  private updateGridDrones(
    state: WorldState,
    elapsedSec: number,
    dt: number
  ): void {
    const mk2 = state.unlockedGear.build_drone_mk2;
    const maxActive = mk2 ? 6 : 3;

    let anchorCore: BuildingEntity | undefined;
    let outpostAlpha: BuildingEntity | undefined;
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') anchorCore = b;
      else if (b.type === 'outpost_alpha' && state.outpostReclaimed) {
        outpostAlpha = b;
      }
    }

    const playerClaimedGhosts = new Set<number>();
    for (const p of Object.values(state.players)) {
      if (p.droneTargetGhostId !== null) {
        playerClaimedGhosts.add(p.droneTargetGhostId);
      }
    }

    const eligibleGhosts: GhostEntity[] = [];
    for (const g of Object.values(state.ghosts)) {
      if (eligibleGhosts.length >= maxActive) break;
      if (playerClaimedGhosts.has(g.id)) continue;

      let inPower = false;
      for (let dz = 0; dz < g.h && !inPower; dz++) {
        for (let dx = 0; dx < g.w; dx++) {
          if (state.powerGrid[tileIdx(g.x + dx, g.z + dz)] === 1) {
            inPower = true;
            break;
          }
        }
      }
      if (!inPower) continue;
      if (!canAffordGhost(state.depot, BUILDINGS[g.type].cost)) continue;
      eligibleGhosts.push(g);
    }

    const eligibleById = new Map<number, GhostEntity>();
    for (const g of eligibleGhosts) {
      eligibleById.set(g.id, g);
    }

    const claimedThisFrame = new Set<number>();
    for (let i = 0; i < maxActive; i++) {
      const gd = this.gridDrones[i];
      if (gd.assignedGhostId !== null && eligibleById.has(gd.assignedGhostId)) {
        claimedThisFrame.add(gd.assignedGhostId);
      } else {
        gd.assignedGhostId = null;
      }
    }
    for (const g of eligibleGhosts) {
      if (claimedThisFrame.has(g.id)) continue;
      for (let i = 0; i < maxActive; i++) {
        const gd = this.gridDrones[i];
        if (gd.assignedGhostId === null) {
          gd.assignedGhostId = g.id;
          claimedThisFrame.add(g.id);
          break;
        }
      }
    }

    for (let i = 0; i < GRID_DRONE_POOL_SIZE; i++) {
      const gd = this.gridDrones[i];
      gd.mk2Group.visible = mk2;

      if (i >= maxActive) {
        gd.group.visible = false;
        gd.weldBeamOuter.visible = false;
        gd.weldBeamInner.visible = false;
        gd.weldSpark.visible = false;
        gd.assignedGhostId = null;
        continue;
      }

      const targetGhost =
        gd.assignedGhostId !== null
          ? eligibleById.get(gd.assignedGhostId)
          : undefined;

      let idleHub: BuildingEntity | undefined;
      if (i < 3) {
        idleHub =
          !mk2 && outpostAlpha && i === 2 ? outpostAlpha : anchorCore;
      } else {
        idleHub = outpostAlpha;
      }

      if (!targetGhost && !idleHub) {
        gd.group.visible = false;
        gd.weldBeamOuter.visible = false;
        gd.weldBeamInner.visible = false;
        gd.weldSpark.visible = false;
        continue;
      }

      gd.group.visible = true;
      for (let r = 0; r < gd.rotors.length; r++) {
        gd.rotors[r].rotation.y += dt * (r % 2 === 0 ? 34 : -34);
      }

      const prevX = gd.pos.x;
      const prevZ = gd.pos.z;

      if (targetGhost) {
        const gx = targetGhost.x + targetGhost.w * 0.5;
        const gz = targetGhost.z + targetGhost.h * 0.5;
        const gy = terrainHeightAt(state, targetGhost.x + 0.5, targetGhost.z + 0.5);
        const maxH = ghostHeightForType(targetGhost.type);
        const hoverY = Math.max(gy + 2.35, gy + maxH + 0.85);
        const angle = elapsedSec * 1.9 + i * 2.09;

        this.scratchGoal.set(
          gx + Math.cos(angle) * 0.95,
          hoverY + Math.sin(elapsedSec * 4.6 + i) * 0.09,
          gz + Math.sin(angle) * 0.95
        );
        if (!gd.initialized) {
          gd.pos.copy(this.scratchGoal);
          gd.initialized = true;
        } else {
          gd.pos.lerp(this.scratchGoal, 1 - Math.exp(-7.5 * dt));
        }

        gd.group.position.copy(gd.pos);
        const targetYaw = Math.atan2(gx - gd.pos.x, gz - gd.pos.z);
        gd.group.rotation.y = dampAngle(
          gd.group.rotation.y,
          targetYaw,
          1 - Math.exp(-12 * dt)
        );
        this.applyDroneBanking(
          gd.tiltGroup,
          gd.pos.x - prevX,
          gd.pos.z - prevZ,
          gd.group.rotation.y,
          dt
        );

        const prog = Math.max(0, Math.min(1, targetGhost.buildProgress));
        const sweepX = gx + Math.sin(elapsedSec * 10.5 + i * 1.7) * 0.27 * targetGhost.w;
        const sweepZ = gz + Math.cos(elapsedSec * 8.8 + i * 1.7) * 0.27 * targetGhost.h;
        const sweepY = gy + 0.06 + prog * (maxH - 0.06);

        const distToGhost2 = (gd.pos.x - gx) ** 2 + (gd.pos.z - gz) ** 2;
        if (distToGhost2 < 16) {
          const outerW = 0.044 + Math.sin(elapsedSec * 28 + i) * 0.007;
          orientBeamBetween(
            gd.weldBeamOuter,
            gd.pos.x,
            gd.pos.y - 0.11,
            gd.pos.z,
            sweepX,
            sweepY,
            sweepZ,
            outerW,
            this.scratchDir
          );
          orientBeamBetween(
            gd.weldBeamInner,
            gd.pos.x,
            gd.pos.y - 0.11,
            gd.pos.z,
            sweepX,
            sweepY,
            sweepZ,
            outerW * 0.4,
            this.scratchDir
          );
          gd.weldSpark.visible = true;
          gd.weldSpark.position.set(sweepX, sweepY, sweepZ);
          gd.weldSpark.rotation.set(elapsedSec * 10, elapsedSec * 14, 0);
          gd.weldSpark.scale.setScalar(0.13 + Math.sin(elapsedSec * 32 + i) * 0.035);
        } else {
          gd.weldBeamOuter.visible = false;
          gd.weldBeamInner.visible = false;
          gd.weldSpark.visible = false;
        }
      } else if (idleHub) {
        const hx = idleHub.x + idleHub.w * 0.5;
        const hz = idleHub.z + idleHub.h * 0.5;
        const hy = terrainHeightAt(state, idleHub.x + 0.5, idleHub.z + 0.5);
        const slotIdx = i % 3;
        const orbitRadius = idleHub.type === 'anchor_core' ? 2.75 : 2.25;
        const orbitAngle = elapsedSec * 0.68 + (slotIdx / 3) * Math.PI * 2;

        this.scratchGoal.set(
          hx + Math.cos(orbitAngle) * orbitRadius,
          hy + 3.8 + Math.sin(elapsedSec * 2.4 + i * 1.3) * 0.12,
          hz + Math.sin(orbitAngle) * orbitRadius
        );
        if (!gd.initialized) {
          gd.pos.copy(this.scratchGoal);
          gd.initialized = true;
        } else {
          gd.pos.lerp(this.scratchGoal, 1 - Math.exp(-4.8 * dt));
        }

        gd.group.position.copy(gd.pos);
        const tangentYaw = Math.atan2(-Math.sin(orbitAngle), Math.cos(orbitAngle));
        gd.group.rotation.y = dampAngle(
          gd.group.rotation.y,
          tangentYaw,
          1 - Math.exp(-8 * dt)
        );
        this.applyDroneBanking(
          gd.tiltGroup,
          gd.pos.x - prevX,
          gd.pos.z - prevZ,
          gd.group.rotation.y,
          dt
        );

        gd.weldBeamOuter.visible = false;
        gd.weldBeamInner.visible = false;
        gd.weldSpark.visible = false;
      }
    }
  }

  private updateEnemies(
    state: WorldState,
    elapsedSec: number,
    dt: number
  ): void {
    for (const [id, eVis] of this.enemyVisuals.entries()) {
      const e = state.enemies[id];
      if (!e || e.kind !== eVis.kind) {
        this.enemiesLayer.remove(eVis.root);
        for (const mat of eVis.disposables) {
          mat.dispose();
        }
        this.enemyVisuals.delete(id);
      }
    }

    const alphaXZ = 1 - Math.exp(-18 * dt);
    const alphaY = 1 - Math.exp(-18 * dt);
    const alphaYaw = 1 - Math.exp(-16 * dt);

    for (const e of Object.values(state.enemies)) {
      let vis = this.enemyVisuals.get(e.id);
      if (!vis) {
        vis = this.createEnemyVisual(e);
        this.enemyVisuals.set(e.id, vis);
        this.enemiesLayer.add(vis.root);
      }

      if (e.hp < vis.lastHp) {
        vis.hitFlashTimer = 0.14;
      }
      vis.lastHp = e.hp;

      if (vis.hitFlashTimer > 0) {
        vis.hitFlashTimer = Math.max(0, vis.hitFlashTimer - dt);
        if (!vis.isFlashing) {
          vis.isFlashing = true;
          for (const entry of vis.flashMeshes) {
            entry.mesh.material = this.assets.hitFlashMat;
          }
        }
      } else if (vis.isFlashing) {
        vis.isFlashing = false;
        for (const entry of vis.flashMeshes) {
          entry.mesh.material = entry.baseMat;
        }
      }

      const jumpDist2 = (e.x - vis.smoothX) ** 2 + (e.z - vis.smoothZ) ** 2;
      const prevSX = vis.smoothX;
      const prevSZ = vis.smoothZ;

      if (!vis.initialized || jumpDist2 > 64) {
        vis.smoothX = e.x;
        vis.smoothZ = e.z;
        vis.smoothY = terrainHeightAt(state, e.x, e.z);
        vis.snapX = e.x;
        vis.snapZ = e.z;
        vis.initialized = true;
      } else {
        const snapDx = e.x - vis.snapX;
        const snapDz = e.z - vis.snapZ;
        if (snapDx * snapDx + snapDz * snapDz > 0.000025) {
          vis.targetYaw = Math.atan2(snapDx, snapDz);
          vis.snapX = e.x;
          vis.snapZ = e.z;
        }
        vis.smoothX += (e.x - vis.smoothX) * alphaXZ;
        vis.smoothZ += (e.z - vis.smoothZ) * alphaXZ;
        const groundY = terrainHeightAt(state, vis.smoothX, vis.smoothZ);
        vis.smoothY += (groundY - vis.smoothY) * alphaY;
      }

      vis.root.position.set(vis.smoothX, vis.smoothY, vis.smoothZ);

      if (e.kind === 'nest') {
        const heartBeat =
          1 +
          Math.pow(Math.max(0, Math.sin(elapsedSec * 3.8 + e.id)), 3) * 0.16;
        if (vis.nestCoreMesh) {
          vis.nestCoreMesh.scale.set(
            0.38 * heartBeat,
            0.46 * heartBeat,
            0.38 * heartBeat
          );
          vis.nestCoreMesh.rotation.y = elapsedSec * 0.55 + e.id;
        }
        if (vis.nestCoreMat) {
          vis.nestCoreMat.emissiveIntensity =
            0.72 + Math.sin(elapsedSec * 4.2 + e.id) * 0.12;
        }
        if (vis.nestSpores) {
          for (let s = 0; s < vis.nestSpores.length; s++) {
            const spore = vis.nestSpores[s];
            const cycle = (elapsedSec * 0.42 + s * 0.25 + e.id * 0.13) % 1;
            const orbitA = elapsedSec * 1.4 + s * (Math.PI * 0.5);
            const rad = 0.58 + Math.sin(cycle * Math.PI) * 0.35;
            spore.position.set(
              Math.cos(orbitA) * rad,
              0.42 + cycle * 1.65,
              Math.sin(orbitA) * rad
            );
            const sporeScale = Math.sin(cycle * Math.PI) * 0.08;
            spore.scale.setScalar(Math.max(0.01, sporeScale));
            spore.rotation.set(elapsedSec * 3, orbitA, 0);
          }
        }
      } else {
        const prevYaw = vis.smoothYaw;
        vis.smoothYaw = dampAngle(vis.smoothYaw, vis.targetYaw, alphaYaw);
        const turnRate = (vis.smoothYaw - prevYaw) / Math.max(0.001, dt);
        vis.bodyGroup.rotation.y = vis.smoothYaw;

        const stepDist = Math.hypot(vis.smoothX - prevSX, vis.smoothZ - prevSZ);
        vis.gaitPhase += Math.max(stepDist * 5.2, dt * 3.5);

        if (e.kind === 'mite') {
          vis.bodyGroup.position.y =
            0.26 + Math.abs(Math.sin(vis.gaitPhase * 2)) * 0.04;
          if (vis.miteLegs) {
            for (const leg of vis.miteLegs) {
              const phase =
                vis.gaitPhase * 2.4 + (leg.tripodGroup === 0 ? 0 : Math.PI);
              const stride = Math.sin(phase) * 0.34;
              const lift = Math.max(0, Math.cos(phase)) * 0.28;
              leg.hip.rotation.y = leg.baseYaw - stride * leg.side;
              leg.hip.rotation.z = leg.side * (-0.18 + lift);
            }
          }
          if (vis.mandibleL && vis.mandibleR) {
            const snap = Math.sin(elapsedSec * 13 + e.id) * 0.18;
            vis.mandibleL.rotation.y = 0.22 + snap;
            vis.mandibleR.rotation.y = -0.22 - snap;
          }
        } else if (e.kind === 'stalker') {
          vis.bodyGroup.position.y =
            0.58 + Math.sin(elapsedSec * 7.2 + e.id) * 0.075;
          const bankZ = Math.max(-0.32, Math.min(0.32, -turnRate * 0.06));
          vis.bodyGroup.rotation.z = bankZ;

          if (vis.stalkerWings) {
            const flap = Math.sin(elapsedSec * 9.5 + e.id) * 0.22;
            vis.stalkerWings[0].rotation.z = -0.2 - flap + bankZ * 0.35;
            vis.stalkerWings[1].rotation.z = 0.2 + flap + bankZ * 0.35;
          }
          if (vis.stalkerTail) {
            for (let t = 0; t < vis.stalkerTail.length; t++) {
              const seg = vis.stalkerTail[t];
              seg.rotation.y =
                Math.sin(elapsedSec * 6.8 + e.id - t * 0.55) * 0.14;
              seg.rotation.x =
                (t === 0 ? 0.28 : 0.22) +
                Math.cos(elapsedSec * 5.4 + e.id - t * 0.45) * 0.07;
            }
          }
        } else if (e.kind === 'warden') {
          vis.bodyGroup.position.y =
            1.02 + Math.sin(elapsedSec * 2.8 + e.id) * 0.07;
          if (vis.wardenHeart) {
            const pulse = 0.17 + Math.sin(elapsedSec * 6.2 + e.id) * 0.022;
            vis.wardenHeart.scale.setScalar(pulse);
            vis.wardenHeart.rotation.y = elapsedSec * 1.8;
          }
          if (vis.wardenShieldL && vis.wardenShieldR) {
            const shieldBob = Math.sin(elapsedSec * 3.8 + e.id + 1.2) * 0.075;
            vis.wardenShieldL.position.y = 0.08 + shieldBob;
            vis.wardenShieldR.position.y = 0.08 - shieldBob;
          }
          if (vis.wardenRingA) {
            vis.wardenRingA.rotation.set(
              Math.PI * 0.5 + Math.sin(elapsedSec * 1.7 + e.id) * 0.12,
              Math.cos(elapsedSec * 1.3 + e.id) * 0.1,
              vis.wardenRingA.rotation.z + dt * 1.8,
              'XYZ'
            );
          }
          if (vis.wardenRingB) {
            vis.wardenRingB.rotation.set(
              Math.PI * 0.5 - Math.sin(elapsedSec * 1.9 + e.id) * 0.14,
              -Math.cos(elapsedSec * 1.5 + e.id) * 0.12,
              vis.wardenRingB.rotation.z - dt * 2.3,
              'XYZ'
            );
          }
        }
      }

      if (e.hp < e.maxHp && e.hp > 0) {
        vis.hpGroup.visible = true;
        const ratio = Math.max(0.02, Math.min(1, e.hp / e.maxHp));
        const fillW = vis.hpBarWidth * ratio;
        const fillX = -vis.hpBarWidth * (1 - ratio) * 0.5;
        vis.hpFill.scale.x = fillW;
        vis.hpFill.position.x = fillX;
        vis.hpHighlight.scale.x = fillW;
        vis.hpHighlight.position.x = fillX;
      } else {
        vis.hpGroup.visible = false;
      }
    }
  }

  private createEnemyVisual(e: EnemyEntity): EnemyVisual {
    const root = new THREE.Group();
    const bodyGroup = new THREE.Group();
    root.add(bodyGroup);

    const disposables: THREE.Material[] = [];
    const flashMeshes: FlashMeshEntry[] = [];
    const regFlash = (mesh: THREE.Mesh, baseMat: THREE.Material): THREE.Mesh => {
      flashMeshes.push({ mesh, baseMat });
      return mesh;
    };

    let hpY = 1.25;
    let hpBarWidth = 0.85;
    let nestCoreMesh: THREE.Mesh | undefined;
    let nestCoreMat: THREE.MeshStandardMaterial | undefined;
    let nestSpores: THREE.Mesh[] | undefined;
    let miteLegs: MiteLegEntry[] | undefined;
    let mandibleL: THREE.Group | undefined;
    let mandibleR: THREE.Group | undefined;
    let stalkerWings: [THREE.Group, THREE.Group] | undefined;
    let stalkerTail: THREE.Group[] | undefined;
    let wardenRingA: THREE.Mesh | undefined;
    let wardenRingB: THREE.Mesh | undefined;
    let wardenShieldL: THREE.Group | undefined;
    let wardenShieldR: THREE.Group | undefined;
    let wardenHeart: THREE.Mesh | undefined;

    if (e.kind === 'nest') {
      hpY = 2.42;
      hpBarWidth = 1.55;

      nestCoreMat = new THREE.MeshStandardMaterial({
        color: 0xe11d48,
        emissive: 0xbe123c,
        emissiveIntensity: 0.78,
        roughness: 0.42,
        metalness: 0.14,
        flatShading: true,
      });
      disposables.push(nestCoreMat);

      // 1. Scalloped Multi-Lobed Ground Blight Mound UV-mapped onto glowing 'corruption_magma'
      const mainCrustMound = regFlash(
        new THREE.Mesh(this.assets.magmaMoundGeo, this.assets.magmaAtlasMat),
        this.assets.magmaAtlasMat
      );
      mainCrustMound.scale.set(1.48, 0.1, 1.48);
      mainCrustMound.position.y = 0.05;
      mainCrustMound.receiveShadow = true;
      bodyGroup.add(mainCrustMound);

      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2 + 0.19;
        const lobeDist = 1.12 + (i % 2) * 0.1;
        const lobeR = 0.62 + (i % 3) * 0.06;
        const lobe = regFlash(
          new THREE.Mesh(this.assets.magmaMoundGeo, this.assets.magmaAtlasMat),
          this.assets.magmaAtlasMat
        );
        lobe.scale.set(lobeR, 0.055 + (i % 2) * 0.015, lobeR * 0.88);
        lobe.position.set(
          Math.cos(a) * lobeDist,
          0.028,
          Math.sin(a) * lobeDist
        );
        lobe.rotation.y = a;
        lobe.receiveShadow = true;
        bodyGroup.add(lobe);
      }

      const craterTerrace = regFlash(
        new THREE.Mesh(this.assets.magmaMoundGeo, this.assets.magmaAtlasMat),
        this.assets.magmaAtlasMat
      );
      craterTerrace.scale.set(1.06, 0.16, 1.06);
      craterTerrace.position.y = 0.11;
      craterTerrace.castShadow = true;
      craterTerrace.receiveShadow = true;
      bodyGroup.add(craterTerrace);

      // 2. Faceted Crimson-Amber Magma Heart Caged Inside 6 Dark Obsidian 'corruption_chitin' Claw-Ribs
      nestCoreMesh = regFlash(
        new THREE.Mesh(this.assets.magmaOctGeo, nestCoreMat),
        nestCoreMat
      );
      nestCoreMesh.scale.set(0.38, 0.46, 0.38);
      nestCoreMesh.position.y = 0.56;
      bodyGroup.add(nestCoreMesh);

      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.32;
        const clawGroup = new THREE.Group();
        clawGroup.position.set(Math.cos(a) * 0.52, 0.24, Math.sin(a) * 0.52);
        clawGroup.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));

        const lowerRib = regFlash(
          new THREE.Mesh(this.assets.chitinBoxGeo, this.assets.chitinAtlasMat),
          this.assets.chitinAtlasMat
        );
        lowerRib.scale.set(0.11, 0.36, 0.12);
        lowerRib.position.set(0, 0.16, -0.04);
        lowerRib.rotation.x = 0.28;
        lowerRib.castShadow = true;
        clawGroup.add(lowerRib);

        const upperClaw = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        upperClaw.scale.set(0.38, 0.34, 0.38);
        upperClaw.position.set(0, 0.44, 0.1);
        upperClaw.rotation.x = 0.88;
        upperClaw.castShadow = true;
        clawGroup.add(upperClaw);

        bodyGroup.add(clawGroup);
      }

      // 3. Jagged Dark Obsidian 'corruption_chitin' Main Spire + Glowing Magma Veins & Shards
      const mainSpire = regFlash(
        new THREE.Mesh(this.assets.chitinSpikeGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      mainSpire.scale.set(1.22, 1.48, 1.22);
      mainSpire.position.set(0.16, 1.12, -0.14);
      mainSpire.rotation.set(0.14, 0.35, -0.16);
      mainSpire.castShadow = true;
      bodyGroup.add(mainSpire);

      for (let v = 0; v < 3; v++) {
        const va = (v / 3) * Math.PI * 2 + 0.4;
        const baseVein = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.coralHotMat
          ),
          this.assets.coralHotMat
        );
        baseVein.scale.set(0.55, 0.68, 0.55);
        baseVein.position.set(
          0.16 + Math.cos(va) * 0.18,
          0.56,
          -0.14 + Math.sin(va) * 0.18
        );
        baseVein.rotation.set(
          Math.sin(va) * 0.22,
          va,
          -Math.cos(va) * 0.22
        );
        bodyGroup.add(baseVein);
      }

      const crystalSpecs = [
        { a: 0.15, r: 0.78, s: 1.02, h: 1.06, tilt: 0.44, glow: true },
        { a: 0.98, r: 0.84, s: 0.96, h: 0.92, tilt: 0.52, glow: false },
        { a: 1.88, r: 0.74, s: 0.98, h: 1.12, tilt: 0.4, glow: true },
        { a: 2.75, r: 0.88, s: 0.88, h: 0.84, tilt: 0.56, glow: false },
        { a: 3.68, r: 0.76, s: 1.05, h: 0.98, tilt: 0.46, glow: true },
        { a: 4.58, r: 0.86, s: 0.92, h: 0.94, tilt: 0.48, glow: false },
        { a: 5.42, r: 0.8, s: 0.9, h: 1.04, tilt: 0.42, glow: true },
      ];
      for (const cs of crystalSpecs) {
        const mat = cs.glow
          ? this.assets.coralGlowMat
          : this.assets.chitinAtlasMat;
        const spike = regFlash(
          new THREE.Mesh(this.assets.chitinSpikeGeo, mat),
          mat
        );
        spike.scale.set(cs.s, cs.h, cs.s);
        spike.position.set(
          Math.cos(cs.a) * cs.r,
          0.48 * cs.h,
          Math.sin(cs.a) * cs.r
        );
        spike.rotation.z = -Math.cos(cs.a) * cs.tilt;
        spike.rotation.x = Math.sin(cs.a) * cs.tilt;
        spike.castShadow = true;
        bodyGroup.add(spike);
      }

      nestSpores = [];
      for (let s = 0; s < 4; s++) {
        const spore = new THREE.Mesh(
          this.assets.octGeo,
          this.assets.coralHotMat
        );
        spore.scale.setScalar(0.072);
        bodyGroup.add(spore);
        nestSpores.push(spore);
      }
    } else if (e.kind === 'mite') {
      hpY = 1.02;
      hpBarWidth = 0.74;
      bodyGroup.position.y = 0.26;

      // Mite Dark Obsidian Dorsal 'corruption_chitin' Carapace + Glowing 'corruption_magma' Underbelly Sac
      const thorax = regFlash(
        new THREE.Mesh(this.assets.chitinOctGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      thorax.scale.set(0.27, 0.16, 0.25);
      thorax.position.set(0, 0.02, 0.1);
      thorax.castShadow = true;
      bodyGroup.add(thorax);

      const ventralSternum = regFlash(
        new THREE.Mesh(this.assets.magmaOctGeo, this.assets.magmaAtlasMat),
        this.assets.magmaAtlasMat
      );
      ventralSternum.scale.set(0.2, 0.1, 0.2);
      ventralSternum.position.set(0, -0.05, 0.08);
      bodyGroup.add(ventralSternum);

      const browPlate = regFlash(
        new THREE.Mesh(this.assets.miteBrowGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      browPlate.position.set(0, 0.06, 0.25);
      bodyGroup.add(browPlate);

      const abdomenCore = regFlash(
        new THREE.Mesh(this.assets.magmaSphereGeo, this.assets.magmaAtlasMat),
        this.assets.magmaAtlasMat
      );
      abdomenCore.scale.set(0.24, 0.17, 0.3);
      abdomenCore.position.set(0, 0.045, -0.2);
      abdomenCore.castShadow = true;
      bodyGroup.add(abdomenCore);

      const plateConfigs = [
        { z: -0.07, y: 0.15, w: 0.36, d: 0.13, pitch: -0.08 },
        { z: -0.19, y: 0.17, w: 0.4, d: 0.14, pitch: -0.22 },
        { z: -0.31, y: 0.13, w: 0.32, d: 0.13, pitch: -0.42 },
      ];
      for (let pIdx = 0; pIdx < plateConfigs.length; pIdx++) {
        const pc = plateConfigs[pIdx];
        const chitinPlate = regFlash(
          new THREE.Mesh(
            this.assets.chitinBevelDiscGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        chitinPlate.scale.set(pc.w * 0.5, 0.055, pc.d * 0.65);
        chitinPlate.position.set(0, pc.y, pc.z);
        chitinPlate.rotation.x = pc.pitch;
        chitinPlate.castShadow = true;
        bodyGroup.add(chitinPlate);

        if (pIdx < 2) {
          const crimsonSlit = regFlash(
            new THREE.Mesh(this.assets.unitBox, this.assets.coralHotMat),
            this.assets.coralHotMat
          );
          crimsonSlit.scale.set(pc.w * 0.72, 0.022, 0.026);
          crimsonSlit.position.set(0, pc.y - 0.008, pc.z - 0.065);
          crimsonSlit.rotation.x = pc.pitch;
          bodyGroup.add(crimsonSlit);
        }
      }

      // Distinct 5-Eye Glowing Crimson-Amber Arachnid Ocelli Cluster
      const centerEye = regFlash(
        new THREE.Mesh(this.assets.octGeo, this.assets.coralHotMat),
        this.assets.coralHotMat
      );
      centerEye.scale.set(0.038, 0.034, 0.03);
      centerEye.position.set(0, 0.065, 0.315);
      bodyGroup.add(centerEye);

      for (const sx of [-1, 1]) {
        const midEye = regFlash(
          new THREE.Mesh(this.assets.octGeo, this.assets.coralHotMat),
          this.assets.coralHotMat
        );
        midEye.scale.set(0.034, 0.03, 0.028);
        midEye.position.set(sx * 0.072, 0.068, 0.305);
        bodyGroup.add(midEye);

        const outerEye = regFlash(
          new THREE.Mesh(this.assets.octGeo, this.assets.coralGlowMat),
          this.assets.coralGlowMat
        );
        outerEye.scale.set(0.028, 0.025, 0.025);
        outerEye.position.set(sx * 0.132, 0.058, 0.278);
        bodyGroup.add(outerEye);
      }

      // Maxillary Sockets + Curved Two-Part Pincer Mandibles
      const makeMandible = (sx: number): THREE.Group => {
        const socket = regFlash(
          new THREE.Mesh(
            this.assets.magmaSphereGeo,
            this.assets.magmaAtlasMat
          ),
          this.assets.magmaAtlasMat
        );
        socket.scale.set(0.058, 0.048, 0.062);
        socket.position.set(sx * 0.105, -0.015, 0.23);
        bodyGroup.add(socket);

        const piv = new THREE.Group();
        piv.position.set(sx * 0.105, -0.015, 0.24);
        piv.rotation.y = sx < 0 ? 0.22 : -0.22;

        const basalJaw = regFlash(
          new THREE.Mesh(this.assets.chitinBoxGeo, this.assets.chitinAtlasMat),
          this.assets.chitinAtlasMat
        );
        basalJaw.scale.set(0.052, 0.042, 0.14);
        basalJaw.position.set(sx * 0.015, 0, 0.06);
        basalJaw.rotation.y = sx * 0.24;
        piv.add(basalJaw);

        const curvedFang = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.coralHotMat
          ),
          this.assets.coralHotMat
        );
        curvedFang.scale.set(0.14, 0.13, 0.1);
        curvedFang.position.set(sx * -0.015, 0, 0.17);
        curvedFang.rotation.x = Math.PI * 0.5;
        curvedFang.rotation.z = sx * 0.52;
        piv.add(curvedFang);

        bodyGroup.add(piv);
        return piv;
      };
      mandibleL = makeMandible(-1);
      mandibleR = makeMandible(1);

      miteLegs = [];
      const legZOffsets = [0.15, -0.02, -0.19];
      const legBaseYaws = [0.42, 0.0, -0.44];
      for (let pairIdx = 0; pairIdx < 3; pairIdx++) {
        for (const side of [-1, 1]) {
          const hip = new THREE.Group();
          const baseYaw = side * legBaseYaws[pairIdx];
          hip.position.set(side * 0.17, 0.0, legZOffsets[pairIdx]);
          hip.rotation.y = baseYaw;

          const femur = regFlash(
            new THREE.Mesh(
              this.assets.chitinBoxGeo,
              this.assets.chitinAtlasMat
            ),
            this.assets.chitinAtlasMat
          );
          femur.scale.set(0.22, 0.045, 0.048);
          femur.position.set(side * 0.1, 0.06, 0);
          femur.rotation.z = side * 0.48;
          hip.add(femur);

          const kneePip = regFlash(
            new THREE.Mesh(this.assets.octGeo, this.assets.coralHotMat),
            this.assets.coralHotMat
          );
          kneePip.scale.setScalar(0.036);
          kneePip.position.set(side * 0.2, 0.11, 0);
          hip.add(kneePip);

          const tibia = regFlash(
            new THREE.Mesh(
              this.assets.chitinSpikeGeo,
              this.assets.chitinAtlasMat
            ),
            this.assets.chitinAtlasMat
          );
          tibia.scale.set(0.18, 0.26, 0.18);
          tibia.position.set(side * 0.26, -0.06, 0);
          tibia.rotation.z = side < 0 ? Math.PI - 0.32 : -(Math.PI - 0.32);
          hip.add(tibia);

          bodyGroup.add(hip);
          const tripodGroup = ((pairIdx + (side > 0 ? 1 : 0)) % 2) as 0 | 1;
          miteLegs.push({ hip, side, tripodGroup, baseYaw });
        }
      }
    } else if (e.kind === 'stalker') {
      hpY = 1.62;
      hpBarWidth = 0.98;
      bodyGroup.position.y = 0.58;

      // Stalker Dark Obsidian Dorsal 'corruption_chitin' Carapace + Molten 'corruption_magma' Underbelly & Tail Joints
      const thorax = regFlash(
        new THREE.Mesh(this.assets.chitinOctGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      thorax.scale.set(0.3, 0.2, 0.58);
      thorax.position.set(0, 0.04, 0);
      thorax.rotation.x = 0.1;
      thorax.castShadow = true;
      bodyGroup.add(thorax);

      const furnace = regFlash(
        new THREE.Mesh(this.assets.magmaOctGeo, this.assets.magmaAtlasMat),
        this.assets.magmaAtlasMat
      );
      furnace.scale.set(0.24, 0.15, 0.44);
      furnace.position.set(0, -0.055, 0.06);
      bodyGroup.add(furnace);

      const skull = regFlash(
        new THREE.Mesh(this.assets.chitinOctGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      skull.scale.set(0.18, 0.14, 0.28);
      skull.position.set(0, 0.13, 0.42);
      skull.rotation.x = 0.16;
      bodyGroup.add(skull);

      for (const sx of [-1, 1]) {
        const optic = regFlash(
          new THREE.Mesh(this.assets.unitBox, this.assets.coralHotMat),
          this.assets.coralHotMat
        );
        optic.scale.set(0.04, 0.03, 0.125);
        optic.position.set(sx * 0.105, 0.15, 0.46);
        optic.rotation.y = sx * -0.24;
        bodyGroup.add(optic);

        const crest = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.crimsonGlowMat
          ),
          this.assets.crimsonGlowMat
        );
        crest.scale.set(0.2, 0.26, 0.2);
        crest.position.set(sx * 0.12, 0.23, 0.26);
        crest.rotation.x = -0.85;
        crest.rotation.z = sx * -0.28;
        bodyGroup.add(crest);

        const scythe = regFlash(
          new THREE.Mesh(this.assets.chitinSpikeGeo, this.assets.coralHotMat),
          this.assets.coralHotMat
        );
        scythe.scale.set(0.22, 0.36, 0.12);
        scythe.position.set(sx * 0.21, -0.14, 0.3);
        scythe.rotation.x = 2.15;
        scythe.rotation.z = sx * 0.22;
        bodyGroup.add(scythe);
      }

      const makeBladeWing = (sx: number): THREE.Group => {
        const socket = regFlash(
          new THREE.Mesh(
            this.assets.magmaSphereGeo,
            this.assets.magmaAtlasMat
          ),
          this.assets.magmaAtlasMat
        );
        socket.scale.set(0.095, 0.075, 0.11);
        socket.position.set(sx * 0.18, 0.11, 0.08);
        bodyGroup.add(socket);

        const wingPivot = new THREE.Group();
        wingPivot.position.set(sx * 0.18, 0.11, 0.08);

        const chitinSpar = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        chitinSpar.scale.set(0.42, 0.56, 0.14);
        chitinSpar.position.set(sx * 0.32, 0.03, -0.15);
        chitinSpar.rotation.set(-0.42, 0, sx * -1.45, 'YXZ');
        chitinSpar.castShadow = true;
        wingPivot.add(chitinSpar);

        const crimsonScythe = regFlash(
          new THREE.Mesh(this.assets.chitinSpikeGeo, this.assets.coralGlowMat),
          this.assets.coralGlowMat
        );
        crimsonScythe.scale.set(0.52, 0.52, 0.08);
        crimsonScythe.position.set(sx * 0.3, 0.01, -0.24);
        crimsonScythe.rotation.set(-0.56, 0, sx * -1.42, 'YXZ');
        wingPivot.add(crimsonScythe);

        const innerPinion = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.crimsonGlowMat
          ),
          this.assets.crimsonGlowMat
        );
        innerPinion.scale.set(0.36, 0.36, 0.07);
        innerPinion.position.set(sx * 0.19, -0.02, -0.3);
        innerPinion.rotation.set(-0.78, 0, sx * -1.28, 'YXZ');
        wingPivot.add(innerPinion);

        bodyGroup.add(wingPivot);
        return wingPivot;
      };
      stalkerWings = [makeBladeWing(-1), makeBladeWing(1)];

      stalkerTail = [];
      let parentGroup: THREE.Group = bodyGroup;
      const segLengths = [0.16, 0.15, 0.14, 0.13];

      for (let t = 0; t < 4; t++) {
        const segGroup = new THREE.Group();
        if (t === 0) {
          segGroup.position.set(0, 0.03, -0.28);
        } else {
          segGroup.position.set(0, 0.0, -segLengths[t - 1]);
        }
        const sScale = 1 - t * 0.14;
        const segLen = segLengths[t];

        const jointBall = regFlash(
          new THREE.Mesh(
            this.assets.magmaSphereGeo,
            this.assets.magmaAtlasMat
          ),
          this.assets.magmaAtlasMat
        );
        jointBall.scale.set(0.088 * sScale, 0.08 * sScale, 0.092 * sScale);
        segGroup.add(jointBall);

        const vertebra = regFlash(
          new THREE.Mesh(
            this.assets.chitinOctCylGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        vertebra.rotation.x = Math.PI * 0.5;
        vertebra.scale.set(0.082 * sScale, segLen * 1.18, 0.074 * sScale);
        vertebra.position.set(0, 0, -segLen * 0.5);
        vertebra.castShadow = true;
        segGroup.add(vertebra);

        const dorsalBarb = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.coralGlowMat
          ),
          this.assets.coralGlowMat
        );
        dorsalBarb.scale.set(0.14 * sScale, 0.11 * sScale, 0.16 * sScale);
        dorsalBarb.position.set(0, 0.08 * sScale, -segLen * 0.45);
        dorsalBarb.rotation.x = -0.35;
        segGroup.add(dorsalBarb);

        if (t === 3) {
          const stingerBase = regFlash(
            new THREE.Mesh(this.assets.chitinOctGeo, this.assets.chitinAtlasMat),
            this.assets.chitinAtlasMat
          );
          stingerBase.scale.set(0.075, 0.075, 0.11);
          stingerBase.position.set(0, 0.02, -segLen);
          segGroup.add(stingerBase);

          const stinger = regFlash(
            new THREE.Mesh(this.assets.chitinSpikeGeo, this.assets.coralHotMat),
            this.assets.coralHotMat
          );
          stinger.scale.set(0.24, 0.3, 0.2);
          stinger.position.set(0, 0.11, -segLen - 0.08);
          stinger.rotation.x = 0.65;
          segGroup.add(stinger);
        }

        parentGroup.add(segGroup);
        parentGroup = segGroup;
        stalkerTail.push(segGroup);
      }
    } else {
      // Warden: Dark Obsidian 'corruption_chitin' Monolith & Shield Bastions + Glowing 'corruption_magma' Core & Seams
      hpY = 2.68;
      hpBarWidth = 1.44;
      bodyGroup.position.y = 1.02;

      const lowerMonolith = regFlash(
        new THREE.Mesh(
          this.assets.wardenLowerMonolithGeo,
          this.assets.magmaAtlasMat
        ),
        this.assets.magmaAtlasMat
      );
      lowerMonolith.position.y = -0.34;
      lowerMonolith.castShadow = true;
      bodyGroup.add(lowerMonolith);

      const upperTorso = regFlash(
        new THREE.Mesh(this.assets.chitinOctGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      upperTorso.scale.set(0.33, 0.62, 0.3);
      upperTorso.position.y = 0.22;
      upperTorso.castShadow = true;
      bodyGroup.add(upperTorso);

      const ventralMagmaCore = regFlash(
        new THREE.Mesh(this.assets.magmaOctGeo, this.assets.magmaAtlasMat),
        this.assets.magmaAtlasMat
      );
      ventralMagmaCore.scale.set(0.21, 0.36, 0.17);
      ventralMagmaCore.position.set(0, 0.16, 0.1);
      bodyGroup.add(ventralMagmaCore);

      wardenHeart = regFlash(
        new THREE.Mesh(this.assets.chitinIcosaGeo, this.assets.coralHotMat),
        this.assets.coralHotMat
      );
      wardenHeart.scale.setScalar(0.17);
      wardenHeart.position.set(0, 0.16, 0.15);
      bodyGroup.add(wardenHeart);

      for (const ry of [0.03, 0.16, 0.29]) {
        for (const sx of [-1, 1]) {
          const rib = regFlash(
            new THREE.Mesh(this.assets.chitinBoxGeo, this.assets.chitinAtlasMat),
            this.assets.chitinAtlasMat
          );
          rib.scale.set(0.13, 0.042, 0.075);
          rib.position.set(sx * 0.13, ry, 0.17);
          rib.rotation.y = sx * 0.38;
          bodyGroup.add(rib);
        }
      }

      const helm = regFlash(
        new THREE.Mesh(this.assets.wardenHelmGeo, this.assets.chitinAtlasMat),
        this.assets.chitinAtlasMat
      );
      helm.position.set(0, 0.74, 0.05);
      bodyGroup.add(helm);

      const helmSlit = regFlash(
        new THREE.Mesh(this.assets.unitBox, this.assets.coralHotMat),
        this.assets.coralHotMat
      );
      helmSlit.scale.set(0.06, 0.19, 0.058);
      helmSlit.position.set(0, 0.74, 0.25);
      bodyGroup.add(helmSlit);

      for (const sx of [-1, 1]) {
        const hornPivot = new THREE.Group();
        hornPivot.position.set(sx * 0.18, 0.78, 0.04);
        hornPivot.rotation.z = sx * -0.36;
        hornPivot.rotation.x = 0.16;

        const hornBase = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        hornBase.scale.set(0.44, 0.46, 0.44);
        hornBase.position.y = 0.24;
        hornBase.castShadow = true;
        hornPivot.add(hornBase);

        const hornTip = regFlash(
          new THREE.Mesh(
            this.assets.chitinSpikeGeo,
            this.assets.coralHotMat
          ),
          this.assets.coralHotMat
        );
        hornTip.scale.set(0.26, 0.34, 0.26);
        hornTip.position.y = 0.46;
        hornPivot.add(hornTip);

        bodyGroup.add(hornPivot);
      }

      const makeShieldBastion = (sx: number): THREE.Group => {
        const sg = new THREE.Group();
        sg.position.set(sx * 0.84, 0.08, 0.08);
        sg.rotation.y = sx * -0.16;

        const mainPlate = regFlash(
          new THREE.Mesh(
            this.assets.wardenShieldMainGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        mainPlate.castShadow = true;
        sg.add(mainPlate);

        const upperGlacis = regFlash(
          new THREE.Mesh(
            this.assets.wardenShieldGlacisGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        upperGlacis.position.set(sx * -0.02, 0.36, -0.02);
        upperGlacis.rotation.z = sx * 0.22;
        upperGlacis.castShadow = true;
        sg.add(upperGlacis);

        const lowerGlacis = regFlash(
          new THREE.Mesh(
            this.assets.wardenShieldGlacisGeo,
            this.assets.chitinAtlasMat
          ),
          this.assets.chitinAtlasMat
        );
        lowerGlacis.position.set(sx * -0.02, -0.36, -0.02);
        lowerGlacis.rotation.z = sx * -0.22;
        lowerGlacis.castShadow = true;
        sg.add(lowerGlacis);

        const outerBoss = regFlash(
          new THREE.Mesh(this.assets.chitinOctGeo, this.assets.chitinAtlasMat),
          this.assets.chitinAtlasMat
        );
        outerBoss.scale.set(0.09, 0.3, 0.22);
        outerBoss.position.set(sx * 0.1, 0, 0.02);
        sg.add(outerBoss);

        const frontTrim = regFlash(
          new THREE.Mesh(this.assets.unitBox, this.assets.coralHotMat),
          this.assets.coralHotMat
        );
        frontTrim.scale.set(0.055, 0.84, 0.075);
        frontTrim.position.set(sx * 0.06, 0, 0.28);
        sg.add(frontTrim);

        const outerSeam = regFlash(
          new THREE.Mesh(this.assets.unitBox, this.assets.coralGlowMat),
          this.assets.coralGlowMat
        );
        outerSeam.scale.set(0.04, 0.62, 0.055);
        outerSeam.position.set(sx * 0.105, 0, 0.14);
        sg.add(outerSeam);

        // Compact inward 'aether_conduit' magnetic emitter node cleanly outside containment rings
        const innerCollar = regFlash(
          new THREE.Mesh(
            this.assets.magmaSphereGeo,
            this.assets.magmaAtlasMat
          ),
          this.assets.magmaAtlasMat
        );
        innerCollar.scale.set(0.075, 0.08, 0.08);
        innerCollar.position.set(sx * -0.11, 0.04, -0.02);
        sg.add(innerCollar);

        const conduitBridge = regFlash(
          new THREE.Mesh(
            this.assets.wardenConduitGeo,
            this.assets.atlasArmorMat
          ),
          this.assets.atlasArmorMat
        );
        conduitBridge.rotation.z = Math.PI * 0.5;
        conduitBridge.position.set(sx * -0.15, 0.04, -0.02);
        sg.add(conduitBridge);

        const crimsonCoreBar = regFlash(
          new THREE.Mesh(this.assets.unitCyl, this.assets.coralHotMat),
          this.assets.coralHotMat
        );
        crimsonCoreBar.rotation.z = Math.PI * 0.5;
        crimsonCoreBar.scale.set(0.022, 0.14, 0.022);
        crimsonCoreBar.position.set(sx * -0.16, 0.04, -0.02);
        sg.add(crimsonCoreBar);

        bodyGroup.add(sg);
        return sg;
      };
      wardenShieldL = makeShieldBastion(-1);
      wardenShieldR = makeShieldBastion(1);

      wardenRingA = regFlash(
        new THREE.Mesh(this.assets.wardenTorusGeo, this.assets.crimsonGlowMat),
        this.assets.crimsonGlowMat
      );
      wardenRingA.position.y = 0.16;
      wardenRingA.rotation.x = Math.PI * 0.5;
      bodyGroup.add(wardenRingA);

      wardenRingB = regFlash(
        new THREE.Mesh(this.assets.wardenTorusGeo, this.assets.coralGlowMat),
        this.assets.coralGlowMat
      );
      wardenRingB.scale.setScalar(1.13);
      wardenRingB.position.y = 0.16;
      wardenRingB.rotation.x = Math.PI * 0.5;
      bodyGroup.add(wardenRingB);
    }

    const hpGroup = new THREE.Group();
    hpGroup.position.set(0, hpY, 0);
    hpGroup.rotation.x = -0.92;
    hpGroup.visible = false;

    const hpBorder = new THREE.Mesh(
      this.assets.unitBox,
      this.assets.hpBorderMat
    );
    hpBorder.scale.set(hpBarWidth + 0.08, 0.15, 0.024);
    hpGroup.add(hpBorder);

    const hpTrack = new THREE.Mesh(this.assets.unitBox, this.assets.hpTrackMat);
    hpTrack.scale.set(hpBarWidth + 0.02, 0.1, 0.028);
    hpTrack.position.z = 0.004;
    hpGroup.add(hpTrack);

    const hpFill = new THREE.Mesh(this.assets.unitBox, this.assets.hpFillMat);
    hpFill.scale.set(hpBarWidth, 0.095, 0.032);
    hpFill.position.z = 0.01;
    hpGroup.add(hpFill);

    const hpHighlight = new THREE.Mesh(
      this.assets.unitBox,
      this.assets.hpHighlightMat
    );
    hpHighlight.scale.set(hpBarWidth, 0.026, 0.036);
    hpHighlight.position.set(0, 0.028, 0.014);
    hpGroup.add(hpHighlight);

    root.add(hpGroup);

    return {
      id: e.id,
      kind: e.kind,
      root,
      bodyGroup,
      nestCoreMesh,
      nestCoreMat,
      nestSpores,
      miteLegs,
      mandibleL,
      mandibleR,
      stalkerWings,
      stalkerTail,
      wardenRingA,
      wardenRingB,
      wardenShieldL,
      wardenShieldR,
      wardenHeart,
      flashMeshes,
      lastHp: e.hp,
      hitFlashTimer: 0,
      isFlashing: false,
      hpGroup,
      hpFill,
      hpHighlight,
      hpBarWidth,
      smoothX: e.x,
      smoothY: 0,
      smoothZ: e.z,
      smoothYaw: 0,
      targetYaw: 0,
      snapX: e.x,
      snapZ: e.z,
      gaitPhase: (e.id % 7) * 0.9,
      initialized: false,
      disposables,
    };
  }

  private updatePings(
    state: WorldState,
    elapsedSec: number,
    labels: WorldLabelItem[]
  ): void {
    const activeIds = new Set<number>();
    for (const ping of state.pings) {
      activeIds.add(ping.id);
    }

    for (const [id, pVis] of this.pingVisuals.entries()) {
      if (!activeIds.has(id)) {
        this.pingsLayer.remove(pVis.root);
        for (const mat of pVis.disposables) {
          mat.dispose();
        }
        this.pingVisuals.delete(id);
      }
    }

    for (const ping of state.pings) {
      let vis = this.pingVisuals.get(ping.id);
      if (!vis || vis.colorHex !== ping.color) {
        if (vis) {
          this.pingsLayer.remove(vis.root);
          for (const mat of vis.disposables) mat.dispose();
        }
        vis = this.createPingVisual(ping);
        this.pingVisuals.set(ping.id, vis);
        this.pingsLayer.add(vis.root);
      }

      const groundY = terrainHeightAt(state, ping.x, ping.z);
      vis.root.position.set(ping.x, groundY, ping.z);

      const fade = Math.min(1, ping.ttl / 1.5);
      const wave = (elapsedSec * 1.35 + ping.id * 0.3) % 1;
      vis.ringMesh.scale.setScalar(0.9 + wave * 2.25);
      vis.ringMat.opacity = (1 - wave) * 0.78 * fade;
      vis.innerRingMesh.scale.setScalar(
        0.85 + Math.sin(elapsedSec * 6 + ping.id) * 0.08
      );
      vis.pillarMat.opacity = (0.34 + Math.sin(elapsedSec * 5) * 0.06) * fade;

      vis.diamondMesh.position.y = 2.15 + Math.sin(elapsedSec * 4 + ping.id) * 0.15;
      vis.diamondMesh.rotation.y = elapsedSec * 2.2;

      labels.push({
        id: `ping-${ping.id}`,
        worldX: ping.x,
        worldY: groundY + 3.05,
        worldZ: ping.z,
        text: `${ping.label} (${ping.author})`,
        color: ping.color,
        isPing: true,
      });
    }
  }

  private createPingVisual(ping: CoopPing): PingVisual {
    const root = new THREE.Group();
    const c = new THREE.Color(ping.color || '#38bdf8');

    const pillarMat = new THREE.MeshBasicMaterial({
      color: c,
      vertexColors: true,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ringMat = new THREE.MeshBasicMaterial({
      color: c,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const markerMat = new THREE.MeshBasicMaterial({
      color: c.clone().lerp(new THREE.Color(0xffffff), 0.32),
    });

    const pillar = new THREE.Mesh(this.assets.pingPillarGeo, pillarMat);
    pillar.position.y = 4.6;
    root.add(pillar);

    const ringMesh = new THREE.Mesh(this.assets.ringThin, ringMat);
    ringMesh.position.y = 0.06;
    root.add(ringMesh);

    const innerRingMesh = new THREE.Mesh(this.assets.ringFlat, markerMat);
    innerRingMesh.scale.setScalar(0.85);
    innerRingMesh.position.y = 0.05;
    root.add(innerRingMesh);

    const diamondMesh = new THREE.Mesh(this.assets.octGeo, markerMat);
    diamondMesh.scale.set(0.22, 0.36, 0.22);
    diamondMesh.position.y = 2.15;
    root.add(diamondMesh);

    return {
      id: ping.id,
      colorHex: ping.color,
      root,
      ringMesh,
      innerRingMesh,
      diamondMesh,
      pillarMat,
      ringMat,
      disposables: [pillarMat, ringMat, markerMat],
    };
  }

  private resolveTargetImpactY(
    state: WorldState,
    tx: number,
    tz: number
  ): number {
    const groundY = terrainHeightAt(state, tx, tz);
    for (const e of Object.values(state.enemies)) {
      const d2 = (e.x - tx) ** 2 + (e.z - tz) ** 2;
      if (d2 < 1.2) {
        if (e.kind === 'warden') return groundY + 1.08;
        if (e.kind === 'nest') return groundY + 0.72;
        if (e.kind === 'stalker') return groundY + 0.65;
        return groundY + 0.34;
      }
    }
    return groundY + 0.56;
  }

  private spawnSimEventVfx(ev: SimEvent, state: WorldState): void {
    const root = new THREE.Group();
    const mats = this.acquireMatPair(ev.color || '#38bdf8');
    const y0 = terrainHeightAt(state, ev.x, ev.z);
    const particles: ParticlePiece[] = [];

    let maxLife = 0.35;
    let baseThickness = 0.065;
    let outerBeamMesh: THREE.Mesh | undefined;
    let innerBeamMesh: THREE.Mesh | undefined;
    let ringMesh: THREE.Mesh | undefined;
    let secondaryRingMesh: THREE.Mesh | undefined;
    let coreFlash: THREE.Mesh | undefined;
    let muzzleFlash: THREE.Mesh | undefined;

    switch (ev.kind) {
      case 'laser':
      case 'turret_bolt': {
        const tx = ev.tx ?? ev.x;
        const tz = ev.tz ?? ev.z;
        const endY = this.resolveTargetImpactY(state, tx, tz);

        let sx = ev.x;
        let sz = ev.z;
        let startY = y0 + 0.85;

        if (ev.kind === 'laser') {
          let matchedShooter: PlayerVisual | undefined;
          let bestD2 = 0.85 * 0.85;
          for (const pVis of this.playerVisuals.values()) {
            const p = state.players[pVis.id];
            if (!p) continue;
            const d2 = (p.x - ev.x) ** 2 + (p.z - ev.z) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              matchedShooter = pVis;
            }
          }

          if (matchedShooter) {
            const aimYaw = Math.atan2(
              tx - matchedShooter.smoothX,
              tz - matchedShooter.smoothZ
            );
            matchedShooter.smoothYaw = dampAngle(
              matchedShooter.smoothYaw,
              aimYaw,
              0.75
            );
            matchedShooter.recoilTimer = 0.16;

            const rightOff = matchedShooter.isBot ? 0.31 : 0.14;
            const fwdOff = matchedShooter.isBot ? 0.42 : 0.6;
            const upOff = matchedShooter.isBot ? 0.74 : 0.82;
            const sinY = Math.sin(aimYaw);
            const cosY = Math.cos(aimYaw);
            sx = matchedShooter.smoothX + cosY * rightOff + sinY * fwdOff;
            sz = matchedShooter.smoothZ - sinY * rightOff + cosY * fwdOff;
            startY = matchedShooter.smoothY + upOff;
          } else {
            startY = this.resolveTargetImpactY(state, ev.x, ev.z);
          }
          baseThickness = 0.068;
          maxLife = 0.19;
        } else {
          const dx = tx - ev.x;
          const dz = tz - ev.z;
          const dLen = Math.hypot(dx, dz) || 1;
          sx = ev.x + (dx / dLen) * 0.52;
          sz = ev.z + (dz / dLen) * 0.52;
          startY = y0 + 0.88;
          baseThickness = 0.09;
          maxLife = 0.22;
        }

        outerBeamMesh = new THREE.Mesh(this.assets.unitCyl, mats.outerMat);
        orientBeamBetween(
          outerBeamMesh,
          sx,
          startY,
          sz,
          tx,
          endY,
          tz,
          baseThickness,
          this.scratchDir
        );
        root.add(outerBeamMesh);

        innerBeamMesh = new THREE.Mesh(this.assets.unitCyl, mats.innerMat);
        orientBeamBetween(
          innerBeamMesh,
          sx,
          startY,
          sz,
          tx,
          endY,
          tz,
          baseThickness * 0.36,
          this.scratchDir
        );
        root.add(innerBeamMesh);

        muzzleFlash = new THREE.Mesh(this.assets.octGeo, mats.innerMat);
        muzzleFlash.position.set(sx, startY, sz);
        muzzleFlash.scale.setScalar(0.13);
        root.add(muzzleFlash);

        coreFlash = new THREE.Mesh(this.assets.octGeo, mats.innerMat);
        coreFlash.position.set(tx, endY, tz);
        coreFlash.scale.setScalar(0.16);
        root.add(coreFlash);

        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.4;
          const vx = Math.cos(a) * 2.8;
          const vy = 1.8 + (i % 2) * 0.9;
          const vz = Math.sin(a) * 2.8;
          const sp = new THREE.Mesh(this.assets.unitBox, mats.innerMat);
          sp.scale.set(0.032, 0.14, 0.032);
          sp.position.set(tx, endY, tz);
          this.scratchDir.set(vx, vy, vz).normalize();
          sp.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          root.add(sp);
          particles.push({
            mesh: sp,
            vx,
            vy,
            vz,
            alignVelocity: true,
          });
        }
        break;
      }

      case 'weld': {
        maxLife = 0.4;
        root.position.set(ev.x, y0 + 0.06, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);

        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          const vx = Math.cos(a) * 2.2;
          const vy = 2.5 + (i % 2) * 0.7;
          const vz = Math.sin(a) * 2.2;
          const pMesh = new THREE.Mesh(this.assets.unitBox, mats.innerMat);
          pMesh.scale.set(0.036, 0.14, 0.036);
          pMesh.position.set(0, 0.16, 0);
          this.scratchDir.set(vx, vy, vz).normalize();
          pMesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          root.add(pMesh);
          particles.push({
            mesh: pMesh,
            vx,
            vy,
            vz,
            alignVelocity: true,
          });
        }
        break;
      }

      case 'harvest': {
        maxLife = 0.48;
        root.position.set(ev.x, y0 + 0.08, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);

        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + 0.3;
          const shard = new THREE.Mesh(
            this.assets.octGeo,
            i % 2 === 0 ? mats.outerMat : mats.innerMat
          );
          shard.scale.setScalar(0.105);
          shard.position.set(0, 0.22, 0);
          root.add(shard);
          particles.push({
            mesh: shard,
            vx: Math.cos(a) * 2.3,
            vy: 3.1 + (i % 3) * 0.55,
            vz: Math.sin(a) * 2.3,
            alignVelocity: false,
          });
        }
        break;
      }

      case 'explosion': {
        maxLife = 0.5;
        root.position.set(ev.x, y0 + 0.08, ev.z);

        coreFlash = new THREE.Mesh(this.assets.octGeo, mats.innerMat);
        coreFlash.position.y = 0.38;
        coreFlash.scale.setScalar(0.28);
        root.add(coreFlash);

        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);

        secondaryRingMesh = new THREE.Mesh(this.assets.ringThin, mats.innerMat);
        secondaryRingMesh.position.y = 0.28;
        secondaryRingMesh.rotation.set(0.32, 0, -0.24);
        root.add(secondaryRingMesh);

        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2 + 0.18;
          const vx = Math.cos(a) * (3.4 + (i % 3) * 0.8);
          const vy = 3.2 + (i % 3) * 0.85;
          const vz = Math.sin(a) * (3.4 + (i % 3) * 0.8);
          const spark = new THREE.Mesh(
            this.assets.unitBox,
            i % 2 === 0 ? mats.innerMat : mats.outerMat
          );
          spark.scale.set(0.042, 0.22, 0.042);
          spark.position.set(0, 0.34, 0);
          this.scratchDir.set(vx, vy, vz).normalize();
          spark.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          root.add(spark);
          particles.push({
            mesh: spark,
            vx,
            vy,
            vz,
            alignVelocity: true,
          });
        }
        break;
      }

      default: {
        maxLife = 0.82;
        root.position.set(ev.x, y0 + 0.1, ev.z);
        ringMesh = new THREE.Mesh(this.assets.ringThin, mats.outerMat);
        root.add(ringMesh);
        break;
      }
    }

    this.eventsLayer.add(root);
    this.activeVfx.push({
      kind: ev.kind,
      root,
      mats,
      age: 0,
      maxLife,
      baseThickness,
      outerBeamMesh,
      innerBeamMesh,
      ringMesh,
      secondaryRingMesh,
      coreFlash,
      muzzleFlash,
      particles,
    });
  }

  private updateActiveSimVfx(dt: number): void {
    for (let i = this.activeVfx.length - 1; i >= 0; i--) {
      const fx = this.activeVfx[i];
      fx.age += dt;
      if (fx.age >= fx.maxLife) {
        this.eventsLayer.remove(fx.root);
        this.vfxMatPool.push(fx.mats);
        this.activeVfx.splice(i, 1);
        continue;
      }

      const t = fx.age / fx.maxLife;
      const fade = Math.max(0, 1 - t * t);
      fx.mats.outerMat.opacity =
        (fx.kind === 'explosion' ? 0.74 : 0.82) * fade;
      fx.mats.innerMat.opacity = 0.92 * Math.max(0, 1 - t);

      if (fx.outerBeamMesh) {
        const w = fx.baseThickness * Math.max(0.06, 1 - t * 0.88);
        fx.outerBeamMesh.scale.x = w;
        fx.outerBeamMesh.scale.z = w;
      }
      if (fx.innerBeamMesh) {
        const w = fx.baseThickness * 0.36 * Math.max(0.05, 1 - t);
        fx.innerBeamMesh.scale.x = w;
        fx.innerBeamMesh.scale.z = w;
      }
      if (fx.muzzleFlash) {
        const ms = Math.max(0.001, 0.14 * (1 - Math.min(1, t * 2.2)));
        fx.muzzleFlash.scale.setScalar(ms);
        fx.muzzleFlash.rotation.z += 12 * dt;
      }
      if (fx.ringMesh) {
        const maxScale =
          fx.kind === 'explosion'
            ? 4.6
            : fx.kind === 'weld'
              ? 2.8
              : fx.kind === 'harvest'
                ? 3.1
                : 7.5;
        fx.ringMesh.scale.setScalar(0.55 + (1 - (1 - t) * (1 - t)) * maxScale);
      }
      if (fx.secondaryRingMesh) {
        fx.secondaryRingMesh.scale.setScalar(0.4 + t * 3.1);
      }
      if (fx.coreFlash) {
        if (fx.kind === 'explosion') {
          if (fx.age < 0.18) {
            const ct = fx.age / 0.18;
            const s = 0.24 + Math.sin(ct * Math.PI) * 0.38;
            fx.coreFlash.visible = true;
            fx.coreFlash.scale.setScalar(s);
            fx.coreFlash.rotation.y += 9 * dt;
          } else {
            fx.coreFlash.visible = false;
          }
        } else {
          fx.coreFlash.scale.setScalar(Math.max(0.01, 0.18 * (1 - t * 0.85)));
          fx.coreFlash.rotation.y += 10 * dt;
        }
      }

      for (const p of fx.particles) {
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        p.vy -= 9.8 * dt;
        if (p.alignVelocity) {
          this.scratchDir.set(p.vx, p.vy, p.vz);
          if (this.scratchDir.lengthSq() > 0.001) {
            this.scratchDir.normalize();
            p.mesh.quaternion.setFromUnitVectors(UP_AXIS, this.scratchDir);
          }
        } else {
          p.mesh.rotation.x += 6.5 * dt;
          p.mesh.rotation.y += 5.5 * dt;
        }
      }
    }
  }

  private collectLandmarkLabels(
    state: WorldState,
    labels: WorldLabelItem[]
  ): void {
    for (const b of Object.values(state.buildings)) {
      if (b.type === 'anchor_core') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-core-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 4.15,
          worldZ: b.z + b.h * 0.5,
          text: 'Anchor Core',
          color: '#38bdf8',
        });
      } else if (b.type === 'outpost_alpha') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-outpost-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 3.95,
          worldZ: b.z + b.h * 0.5,
          text: state.outpostReclaimed
            ? 'Outpost Alpha [Online]'
            : 'Outpost Alpha [Offline]',
          color: state.outpostReclaimed ? '#38bdf8' : '#f59e0b',
        });
      } else if (b.type === 'orbital_spire') {
        const y = terrainHeightAt(state, b.x + 0.5, b.z + 0.5);
        labels.push({
          id: `landmark-spire-${b.id}`,
          worldX: b.x + b.w * 0.5,
          worldY: y + 5.75,
          worldZ: b.z + b.h * 0.5,
          text: state.spireCompleted
            ? 'Orbital Spire [Online]'
            : 'Orbital Spire',
          color: state.spireCompleted ? '#34d399' : '#fde047',
        });
      }
    }
  }
}
