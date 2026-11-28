import * as THREE from 'three';
import type { EnemyEntity } from '../../shared/types.ts';
import {
  createCurvedVisorGeometry,
  createSculptedLoftGeometry,
  createTaperedClawOrHornGeometry,
  remapGeometryToCharCell,
} from '../characterAtlas.ts';
import type { CharacterMaterialSet, LoftRingSpec } from '../characterAtlas.ts';

export interface CorruptionFlashEntry {
  mesh: THREE.Mesh;
  baseMat: THREE.Material;
}

export interface MiteLegJoint {
  hip: THREE.Group;
  knee: THREE.Group;
  side: -1 | 1;
  tripodGroup: 0 | 1;
  pairAngle: number;
}

export interface StalkerScytheLimb {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  wrist: THREE.Group;
  side: -1 | 1;
}

export interface StalkerHindLimb {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
  side: -1 | 1;
}

export interface StalkerForeLimb {
  hip: THREE.Group;
  knee: THREE.Group;
  side: -1 | 1;
}

export interface WardenLegLimb {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
  side: -1 | 1;
}

export interface WardenArmLimb {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  side: -1 | 1;
}

export interface CorruptionVisualInstance {
  id: number;
  kind: EnemyEntity['kind'];
  root: THREE.Group;
  bodyGroup: THREE.Group;
  flashMeshes: CorruptionFlashEntry[];

  // Billboarded / isometric-angled HP bar
  hpGroup: THREE.Group;
  hpFill: THREE.Mesh;
  hpHighlight: THREE.Mesh;
  hpBarWidth: number;

  // Hit-flash & HP tracking
  lastHp: number;
  hitFlashTimer: number;
  isFlashing: boolean;

  // 60 FPS client smoothing & locomotion state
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

  // Center-mass target height for player lasers & pulse turret bolts
  impactHeight: number;

  // 1. Mite (Armored Blight Trilobite-Skitterer) articulated handles
  miteThorax?: THREE.Group;
  miteAbdomen?: THREE.Mesh;
  miteLegs?: MiteLegJoint[];
  mandibleL?: THREE.Group;
  mandibleR?: THREE.Group;

  // 2. Stalker (Rift Mantis-Raptor Hunter) articulated handles
  stalkerPelvis?: THREE.Group;
  stalkerChest?: THREE.Group;
  stalkerHead?: THREE.Group;
  stalkerJaw?: THREE.Group;
  scytheArmL?: StalkerScytheLimb;
  scytheArmR?: StalkerScytheLimb;
  hindLegL?: StalkerHindLimb;
  hindLegR?: StalkerHindLimb;
  foreLegL?: StalkerForeLimb;
  foreLegR?: StalkerForeLimb;
  tailSegments?: THREE.Group[];

  // 3. Warden (Colossal Obsidian Siege Behemoth) articulated handles
  wardenPelvis?: THREE.Group;
  wardenTorso?: THREE.Group;
  wardenHead?: THREE.Group;
  legL?: WardenLegLimb;
  legR?: WardenLegLimb;
  armL?: WardenArmLimb;
  armR?: WardenArmLimb;
  wardenShieldL?: THREE.Group;
  wardenShieldR?: THREE.Group;
  wardenHeart?: THREE.Mesh;
  wardenRingA?: THREE.Group;
  wardenRingB?: THREE.Group;

  // 4. Nest (Writhing Abyssal Xenomorph Brood-Maw) articulated handles
  calyxPetals?: THREE.Group[];
  nestCoreMesh?: THREE.Mesh;
  nestCoreMat?: THREE.MeshStandardMaterial;
  nestSpores?: THREE.Mesh[];
}

export interface SharedCorruptionGeometries {
  // Shared UI HP bar primitive & singleton materials
  hpUnitBoxGeo: THREE.BoxGeometry;
  hpBorderMat: THREE.MeshBasicMaterial;
  hpTrackMat: THREE.MeshBasicMaterial;
  hpFillMat: THREE.MeshBasicMaterial;
  hpHighlightMat: THREE.MeshBasicMaterial;

  // Containment ring materials
  wardenRingAMat: THREE.MeshStandardMaterial;
  wardenRingBMat: THREE.MeshStandardMaterial;

  // 1. Mite sculpted geometries
  mitePronotumGeo: THREE.BufferGeometry;
  miteSternumGeo: THREE.BufferGeometry;
  miteAbdomenSacGeo: THREE.BufferGeometry;
  miteTergiteShellGeo: THREE.BufferGeometry;
  mitePleuraSpurGeo: THREE.BufferGeometry;
  miteDorsalSpikeGeo: THREE.BufferGeometry;
  miteFaceShieldGeo: THREE.BufferGeometry;
  miteCheekHornGeo: THREE.BufferGeometry;
  miteJawPodGeo: THREE.BufferGeometry;
  miteMandibleClawGeo: THREE.BufferGeometry;
  miteCoxaGeo: THREE.BufferGeometry;
  miteFemurGeo: THREE.BufferGeometry;
  miteKneeSpurGeo: THREE.BufferGeometry;
  miteTibiaClawGeo: THREE.BufferGeometry;

  // 2. Stalker sculpted geometries
  stalkerPelvisGeo: THREE.BufferGeometry;
  stalkerMoltenThoraxGeo: THREE.BufferGeometry;
  stalkerDorsalHoodGeo: THREE.BufferGeometry;
  stalkerRibArchGeo: THREE.BufferGeometry;
  stalkerDorsalBladeGeo: THREE.BufferGeometry;
  stalkerCraniumGeo: THREE.BufferGeometry;
  stalkerFaceplateGeo: THREE.BufferGeometry;
  stalkerCrownHornGeo: THREE.BufferGeometry;
  stalkerLowerJawGeo: THREE.BufferGeometry;
  stalkerJawFangGeo: THREE.BufferGeometry;
  stalkerPauldronGeo: THREE.BufferGeometry;
  stalkerHumerusGeo: THREE.BufferGeometry;
  stalkerForearmGeo: THREE.BufferGeometry;
  stalkerForearmBarbGeo: THREE.BufferGeometry;
  stalkerScytheBladeGeo: THREE.BufferGeometry;
  stalkerThighGeo: THREE.BufferGeometry;
  stalkerKneeSpurGeo: THREE.BufferGeometry;
  stalkerCrusGeo: THREE.BufferGeometry;
  stalkerMetatarsusGeo: THREE.BufferGeometry;
  stalkerFootTalonGeo: THREE.BufferGeometry;
  stalkerForeFemurGeo: THREE.BufferGeometry;
  stalkerForeTibiaGeo: THREE.BufferGeometry;
  stalkerTailJointGeo: THREE.BufferGeometry;
  stalkerTailSegGeos: THREE.BufferGeometry[];
  stalkerTailBarbGeo: THREE.BufferGeometry;
  stalkerTelsonBulbGeo: THREE.BufferGeometry;
  stalkerVenomStingerGeo: THREE.BufferGeometry;

  // 3. Warden sculpted geometries
  wardenPelvisGirdleGeo: THREE.BufferGeometry;
  wardenPelvicTassetGeo: THREE.BufferGeometry;
  wardenPelvicCoreSlitGeo: THREE.BufferGeometry;
  wardenTailboneSpineGeo: THREE.BufferGeometry;
  wardenIliacPlateGeo: THREE.BufferGeometry;
  wardenFurnaceCoreGeo: THREE.BufferGeometry;
  wardenThoracicRibGeo: THREE.BufferGeometry;
  wardenBroodHeartGeo: THREE.BufferGeometry;
  wardenHunchedCarapaceGeo: THREE.BufferGeometry;
  wardenCrystalSpineGeo: THREE.BufferGeometry;
  wardenCraniumGeo: THREE.BufferGeometry;
  wardenFaceplateGeo: THREE.BufferGeometry;
  wardenBullHornGeo: THREE.BufferGeometry;
  wardenJawTuskGeo: THREE.BufferGeometry;
  wardenThighGeo: THREE.BufferGeometry;
  wardenKneeHornGeo: THREE.BufferGeometry;
  wardenCrusGeo: THREE.BufferGeometry;
  wardenHoofBlockGeo: THREE.BufferGeometry;
  wardenHoofClawGeo: THREE.BufferGeometry;
  wardenShoulderPauldronGeo: THREE.BufferGeometry;
  wardenShoulderSpikeGeo: THREE.BufferGeometry;
  wardenUpperArmGeo: THREE.BufferGeometry;
  wardenForearmGeo: THREE.BufferGeometry;
  wardenShieldShellGeo: THREE.BufferGeometry;
  wardenShieldRuneGeo: THREE.BufferGeometry;
  wardenShieldChevronGeo: THREE.BufferGeometry;
  wardenShieldRamSpikeGeo: THREE.BufferGeometry;
  wardenContainmentTorusGeo: THREE.TorusGeometry;
  wardenGimbalShardGeo: THREE.BufferGeometry;

  // 4. Nest sculpted geometries
  nestMagmaMoundGeo: THREE.BufferGeometry;
  nestRootButtressGeo: THREE.BufferGeometry;
  nestThroatPoolGeo: THREE.BufferGeometry;
  nestPetalOuterGeo: THREE.BufferGeometry;
  nestPetalInnerMembraneGeo: THREE.BufferGeometry;
  nestAbyssalTuskGeo: THREE.BufferGeometry;
  nestPetalSideBarbGeo: THREE.BufferGeometry;
  nestBroodHeartSacGeo: THREE.BufferGeometry;
  nestUmbilicalCordGeo: THREE.BufferGeometry;
  nestSporeMoteGeo: THREE.BufferGeometry;
}

let cachedGeos: SharedCorruptionGeometries | null = null;

/**
 * Helper: builds an organic loft along Z (`zMin` rear -> `zMax` front) by sculpting along Y
 * with `circumferenceFolds = 1` and rotating `+90 deg` around X (`y -> +z`, `-z -> +y`).
 * This places `u = 0.5` (the painted symmetrical spinal scutes of `'xeno_obsidian_carapace'`
 * and biomechanical sternum of `'xeno_molten_thorax'`) dead-center along the dorsal midline!
 */
function createHorizontalSpineLoft(
  zMin: number,
  zMax: number,
  rings: ReadonlyArray<{
    t: number;
    rx: number;
    ry: number;
    dorsalY?: number;
    oz?: number;
  }>,
  radialSegments: number,
  cell: 'xeno_obsidian_carapace' | 'xeno_molten_thorax' | 'xeno_bone_horn'
): THREE.BufferGeometry {
  const loftRings: LoftRingSpec[] = rings.map((r) => ({
    t: r.t,
    rx: r.rx,
    rz: r.ry,
    oz: -(r.dorsalY ?? 0),
    oy: r.oz ?? 0,
  }));
  const geo = createSculptedLoftGeometry(
    zMin,
    zMax,
    loftRings,
    radialSegments,
    cell,
    cell,
    1,
    true
  );
  geo.rotateX(Math.PI * 0.5);
  return geo;
}

export function getSharedCorruptionGeometries(): SharedCorruptionGeometries {
  if (cachedGeos) return cachedGeos;

  // ============================================================================
  // 1. MITE — Armored Blight Trilobite-Skitterer (`radius ~0.48m`)
  // ============================================================================
  const mitePronotumGeo = createHorizontalSpineLoft(
    -0.04,
    0.27,
    [
      { t: 0.0, rx: 0.19, ry: 0.068, dorsalY: 0.055 },
      { t: 0.28, rx: 0.225, ry: 0.082, dorsalY: 0.068 },
      { t: 0.62, rx: 0.21, ry: 0.076, dorsalY: 0.056 },
      { t: 0.86, rx: 0.145, ry: 0.055, dorsalY: 0.032 },
      { t: 0.96, rx: 0.068, ry: 0.028, dorsalY: 0.014 },
      { t: 1.0, rx: 0.016, ry: 0.01, dorsalY: 0.008 },
    ],
    10,
    'xeno_obsidian_carapace'
  );

  const miteSternumGeo = createHorizontalSpineLoft(
    -0.08,
    0.2,
    [
      { t: 0.0, rx: 0.09, ry: 0.038, dorsalY: -0.035 },
      { t: 0.5, rx: 0.145, ry: 0.052, dorsalY: -0.045 },
      { t: 1.0, rx: 0.075, ry: 0.03, dorsalY: -0.03 },
    ],
    8,
    'xeno_molten_thorax'
  );

  const miteAbdomenSacGeo = createHorizontalSpineLoft(
    -0.41,
    -0.01,
    [
      { t: 0.0, rx: 0.014, ry: 0.012, dorsalY: -0.038 },
      { t: 0.09, rx: 0.072, ry: 0.054, dorsalY: -0.03 },
      { t: 0.25, rx: 0.15, ry: 0.1, dorsalY: -0.01 },
      { t: 0.55, rx: 0.185, ry: 0.122, dorsalY: 0.015 },
      { t: 0.85, rx: 0.165, ry: 0.105, dorsalY: 0.02 },
      { t: 0.96, rx: 0.11, ry: 0.07, dorsalY: 0.01 },
      { t: 1.0, rx: 0.02, ry: 0.016, dorsalY: 0.005 },
    ],
    10,
    'xeno_molten_thorax'
  );

  // Overlapping arched dorsal trilobite tergite plate
  const miteTergiteShellGeo = createHorizontalSpineLoft(
    -0.085,
    0.085,
    [
      { t: 0.0, rx: 0.185, ry: 0.008, dorsalY: 0.01 },
      { t: 0.12, rx: 0.205, ry: 0.026, dorsalY: 0.018 },
      { t: 0.38, rx: 0.225, ry: 0.034, dorsalY: 0.034 },
      { t: 0.72, rx: 0.215, ry: 0.032, dorsalY: 0.03 },
      { t: 0.9, rx: 0.185, ry: 0.022, dorsalY: 0.016 },
      { t: 1.0, rx: 0.155, ry: 0.008, dorsalY: 0.01 },
    ],
    10,
    'xeno_obsidian_carapace'
  );

  const mitePleuraSpurGeo = createTaperedClawOrHornGeometry(
    0.135,
    0.028,
    0.042,
    -0.035,
    0,
    5,
    'xeno_obsidian_carapace'
  );

  const miteDorsalSpikeGeo = createTaperedClawOrHornGeometry(
    0.185,
    0.028,
    0.038,
    -0.052,
    0,
    6,
    'xeno_bone_horn'
  );

  const miteFaceShieldGeo = createCurvedVisorGeometry(
    0.25,
    0.135,
    0.13,
    1.42,
    0.022,
    10,
    8,
    'xeno_compound_eyes'
  );

  const miteCheekHornGeo = createTaperedClawOrHornGeometry(
    0.15,
    0.026,
    0.032,
    0.038,
    0,
    6,
    'xeno_bone_horn'
  );

  const miteJawPodGeo = createSculptedLoftGeometry(
    0,
    0.095,
    [
      { t: 0.0, rx: 0.042, rz: 0.036 },
      { t: 0.55, rx: 0.038, rz: 0.034 },
      { t: 1.0, rx: 0.02, rz: 0.018 },
    ],
    7,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );
  miteJawPodGeo.rotateX(Math.PI * 0.5);

  const miteMandibleClawGeo = createTaperedClawOrHornGeometry(
    0.21,
    0.028,
    0.034,
    -0.068,
    0,
    7,
    'xeno_bone_horn'
  );

  const miteCoxaGeo = createSculptedLoftGeometry(
    0,
    0.075,
    [
      { t: 0.0, rx: 0.042, rz: 0.042 },
      { t: 0.6, rx: 0.038, rz: 0.038 },
      { t: 1.0, rx: 0.022, rz: 0.022 },
    ],
    7,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );
  miteCoxaGeo.rotateX(Math.PI * 0.5);

  // Muscular upward-angled femur running from (0, 0, 0.02) to knee (0, +0.10, +0.16) in radial leg plane
  const miteFemurGeo = createSculptedLoftGeometry(
    0,
    0.18,
    [
      { t: 0.0, rx: 0.022, rz: 0.024 },
      { t: 0.35, rx: 0.038, rz: 0.044, oz: 0.006 },
      { t: 0.75, rx: 0.032, rz: 0.036, oz: 0.004 },
      { t: 1.0, rx: 0.02, rz: 0.022 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const miteKneeSpurGeo = createTaperedClawOrHornGeometry(
    0.095,
    0.018,
    0.024,
    -0.022,
    0,
    5,
    'xeno_bone_horn'
  );

  // Calibrated so at `Rx(2.782 rad)` from knee `(0, +0.29, +0.315)`, tip lands cleanly on `y = 0.000m`, `r = 0.475m`
  const miteTibiaClawGeo = createTaperedClawOrHornGeometry(
    0.328,
    0.026,
    0.032,
    -0.048,
    0,
    7,
    'xeno_bone_horn'
  );

  // ============================================================================
  // 2. STALKER — Rift Mantis-Raptor Hunter (`~1.35m` tall)
  // ============================================================================
  const stalkerPelvisGeo = createHorizontalSpineLoft(
    -0.22,
    0.12,
    [
      { t: 0.0, rx: 0.02, ry: 0.016, dorsalY: 0.032 },
      { t: 0.12, rx: 0.105, ry: 0.075, dorsalY: 0.03 },
      { t: 0.45, rx: 0.175, ry: 0.105, dorsalY: 0.02 },
      { t: 0.78, rx: 0.155, ry: 0.095, dorsalY: 0.005 },
      { t: 0.92, rx: 0.115, ry: 0.078, dorsalY: 0.0 },
      { t: 1.0, rx: 0.02, ry: 0.016, dorsalY: 0.0 },
    ],
    10,
    'xeno_obsidian_carapace'
  );

  // S-curved predatory bioluminescent thorax core (`y = 0..0.44` above pelvis, curving forward `+0.28m`)
  const stalkerMoltenThoraxGeo = createSculptedLoftGeometry(
    -0.02,
    0.44,
    [
      { t: 0.0, rx: 0.018, rz: 0.016, oz: -0.055 },
      { t: 0.1, rx: 0.11, rz: 0.095, oz: -0.045 },
      { t: 0.28, rx: 0.138, rz: 0.115, oz: 0.035 },
      { t: 0.56, rx: 0.175, rz: 0.138, oz: 0.14 },
      { t: 0.82, rx: 0.162, rz: 0.122, oz: 0.23 },
      { t: 0.94, rx: 0.088, rz: 0.074, oz: 0.27 },
      { t: 1.0, rx: 0.016, rz: 0.014, oz: 0.285 },
    ],
    12,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    1
  );

  // Armored dorsal prothorax carapace hood arching behind/over the molten thorax
  const stalkerDorsalHoodGeo = createSculptedLoftGeometry(
    0.04,
    0.46,
    [
      { t: 0.0, rx: 0.018, rz: 0.014, oz: -0.095 },
      { t: 0.1, rx: 0.125, rz: 0.075, oz: -0.085 },
      { t: 0.34, rx: 0.168, rz: 0.092, oz: -0.01 },
      { t: 0.68, rx: 0.205, rz: 0.108, oz: 0.1 },
      { t: 0.86, rx: 0.165, rz: 0.088, oz: 0.175 },
      { t: 0.95, rx: 0.082, rz: 0.048, oz: 0.21 },
      { t: 1.0, rx: 0.015, rz: 0.012, oz: 0.225 },
    ],
    10,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  const stalkerRibArchGeo = createTaperedClawOrHornGeometry(
    0.22,
    0.022,
    0.028,
    0.065,
    0,
    6,
    'xeno_obsidian_carapace'
  );

  const stalkerDorsalBladeGeo = createTaperedClawOrHornGeometry(
    0.26,
    0.026,
    0.048,
    -0.075,
    0,
    7,
    'xeno_bone_horn'
  );

  // Elongated swept-back biomechanical xenomorph skull (`z = -0.34..+0.16`)
  const stalkerCraniumGeo = createHorizontalSpineLoft(
    -0.34,
    0.16,
    [
      { t: 0.0, rx: 0.012, ry: 0.012, dorsalY: 0.114 },
      { t: 0.08, rx: 0.042, ry: 0.042, dorsalY: 0.108 },
      { t: 0.26, rx: 0.08, ry: 0.068, dorsalY: 0.095 },
      { t: 0.58, rx: 0.122, ry: 0.092, dorsalY: 0.065 },
      { t: 0.84, rx: 0.115, ry: 0.082, dorsalY: 0.035 },
      { t: 0.95, rx: 0.068, ry: 0.048, dorsalY: 0.012 },
      { t: 1.0, rx: 0.016, ry: 0.012, dorsalY: 0.008 },
    ],
    10,
    'xeno_obsidian_carapace'
  );

  const stalkerFaceplateGeo = createCurvedVisorGeometry(
    0.23,
    0.155,
    0.135,
    1.45,
    0.024,
    10,
    8,
    'xeno_compound_eyes'
  );

  const stalkerCrownHornGeo = createTaperedClawOrHornGeometry(
    0.31,
    0.032,
    0.042,
    -0.085,
    0,
    8,
    'xeno_bone_horn'
  );

  const stalkerLowerJawGeo = createHorizontalSpineLoft(
    -0.04,
    0.15,
    [
      { t: 0.0, rx: 0.02, ry: 0.014, dorsalY: 0.0 },
      { t: 0.14, rx: 0.075, ry: 0.034, dorsalY: 0.0 },
      { t: 0.62, rx: 0.062, ry: 0.028, dorsalY: -0.012 },
      { t: 0.92, rx: 0.034, ry: 0.018, dorsalY: -0.008 },
      { t: 1.0, rx: 0.012, ry: 0.009, dorsalY: -0.006 },
    ],
    8,
    'xeno_obsidian_carapace'
  );

  const stalkerJawFangGeo = createTaperedClawOrHornGeometry(
    0.125,
    0.018,
    0.022,
    0.032,
    0,
    5,
    'xeno_bone_horn'
  );

  const stalkerPauldronGeo = createSculptedLoftGeometry(
    -0.06,
    0.1,
    [
      { t: 0.0, rx: 0.016, rz: 0.02 },
      { t: 0.18, rx: 0.058, rz: 0.07 },
      { t: 0.55, rx: 0.082, rz: 0.095, ox: 0.012 },
      { t: 0.85, rx: 0.052, rz: 0.064, ox: 0.006 },
      { t: 1.0, rx: 0.014, rz: 0.018 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const stalkerHumerusGeo = createSculptedLoftGeometry(
    0,
    0.29,
    [
      { t: 0.0, rx: 0.02, rz: 0.022 },
      { t: 0.12, rx: 0.048, rz: 0.054 },
      { t: 0.42, rx: 0.052, rz: 0.062, oz: 0.008 },
      { t: 0.86, rx: 0.038, rz: 0.046 },
      { t: 1.0, rx: 0.02, rz: 0.022 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const stalkerForearmGeo = createSculptedLoftGeometry(
    0,
    0.27,
    [
      { t: 0.0, rx: 0.02, rz: 0.024 },
      { t: 0.12, rx: 0.038, rz: 0.048 },
      { t: 0.45, rx: 0.044, rz: 0.064, oz: 0.012 },
      { t: 0.86, rx: 0.036, rz: 0.052 },
      { t: 1.0, rx: 0.018, rz: 0.022 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const stalkerForearmBarbGeo = createTaperedClawOrHornGeometry(
    0.11,
    0.014,
    0.022,
    0.024,
    0,
    5,
    'xeno_bone_horn'
  );

  // Wicked 0.65m curved ruby-edged mantis scythe blade
  const stalkerScytheBladeGeo = createTaperedClawOrHornGeometry(
    0.65,
    0.036,
    0.082,
    0.185,
    0,
    10,
    'xeno_bone_horn'
  );

  const stalkerThighGeo = createSculptedLoftGeometry(
    0,
    0.305,
    [
      { t: 0.0, rx: 0.018, rz: 0.022 },
      { t: 0.12, rx: 0.062, rz: 0.078 },
      { t: 0.4, rx: 0.072, rz: 0.092, oz: 0.012 },
      { t: 0.84, rx: 0.048, rz: 0.058 },
      { t: 1.0, rx: 0.018, rz: 0.02 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const stalkerKneeSpurGeo = createTaperedClawOrHornGeometry(
    0.155,
    0.022,
    0.03,
    0.036,
    0,
    6,
    'xeno_bone_horn'
  );

  const stalkerCrusGeo = createSculptedLoftGeometry(
    0,
    0.3,
    [
      { t: 0.0, rx: 0.018, rz: 0.022 },
      { t: 0.12, rx: 0.042, rz: 0.052 },
      { t: 0.45, rx: 0.046, rz: 0.058, oz: -0.008 },
      { t: 0.88, rx: 0.032, rz: 0.038 },
      { t: 1.0, rx: 0.018, rz: 0.02 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const stalkerMetatarsusGeo = createSculptedLoftGeometry(
    0,
    0.255,
    [
      { t: 0.0, rx: 0.018, rz: 0.02 },
      { t: 0.14, rx: 0.03, rz: 0.036 },
      { t: 0.5, rx: 0.028, rz: 0.034 },
      { t: 0.88, rx: 0.034, rz: 0.042 },
      { t: 1.0, rx: 0.018, rz: 0.022 },
    ],
    7,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const stalkerFootTalonGeo = createTaperedClawOrHornGeometry(
    0.145,
    0.02,
    0.024,
    -0.032,
    0,
    6,
    'xeno_bone_horn'
  );

  const stalkerForeFemurGeo = createSculptedLoftGeometry(
    0,
    0.175,
    [
      { t: 0.0, rx: 0.018, rz: 0.02 },
      { t: 0.16, rx: 0.032, rz: 0.036 },
      { t: 0.48, rx: 0.036, rz: 0.042 },
      { t: 0.86, rx: 0.026, rz: 0.03 },
      { t: 1.0, rx: 0.016, rz: 0.018 },
    ],
    7,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // Drops from fore-knee `(0, 0.59, 0.26)` cleanly to `y = 0.000m`
  const stalkerForeTibiaGeo = createTaperedClawOrHornGeometry(
    0.598,
    0.026,
    0.032,
    -0.055,
    0,
    8,
    'xeno_bone_horn'
  );

  const stalkerTailJointGeo = remapGeometryToCharCell(
    new THREE.SphereGeometry(0.056, 8, 7),
    'xeno_molten_thorax',
    true
  );

  const tailSegLengths = [0.18, 0.17, 0.16, 0.15, 0.14];
  const stalkerTailSegGeos = tailSegLengths.map((len, idx) => {
    const s = 1 - idx * 0.13;
    return createSculptedLoftGeometry(
      0,
      len,
      [
        { t: 0.0, rx: 0.018 * s, rz: 0.02 * s },
        { t: 0.14, rx: 0.054 * s, rz: 0.06 * s },
        { t: 0.48, rx: 0.062 * s, rz: 0.07 * s, oz: -0.006 * s },
        { t: 0.88, rx: 0.046 * s, rz: 0.052 * s },
        { t: 1.0, rx: 0.018 * s, rz: 0.02 * s },
      ],
      8,
      'xeno_obsidian_carapace',
      'xeno_obsidian_carapace',
      2
    );
  });

  const stalkerTailBarbGeo = createTaperedClawOrHornGeometry(
    0.12,
    0.016,
    0.024,
    -0.028,
    0,
    5,
    'xeno_bone_horn'
  );

  const stalkerTelsonBulbGeo = createSculptedLoftGeometry(
    0,
    0.13,
    [
      { t: 0.0, rx: 0.018, rz: 0.02 },
      { t: 0.18, rx: 0.042, rz: 0.046 },
      { t: 0.52, rx: 0.062, rz: 0.072, oz: 0.012 },
      { t: 0.86, rx: 0.038, rz: 0.044, oz: 0.016 },
      { t: 1.0, rx: 0.016, rz: 0.018, oz: 0.018 },
    ],
    8,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    1
  );

  const stalkerVenomStingerGeo = createTaperedClawOrHornGeometry(
    0.31,
    0.034,
    0.046,
    0.095,
    0,
    8,
    'xeno_bone_horn'
  );

  // ============================================================================
  // 3. WARDEN — Colossal Obsidian Siege Behemoth (`~2.30m` tall Boss Juggernaut)
  // ============================================================================
  // Angular V-tapered armored pelvic siege girdle (`circumferenceFolds = 2`)
  const wardenPelvisGirdleGeo = createSculptedLoftGeometry(
    -0.18,
    0.15,
    [
      { t: 0.0, rx: 0.025, rz: 0.03, oz: 0.03 },
      { t: 0.18, rx: 0.135, rz: 0.155, oz: 0.025 },
      { t: 0.45, rx: 0.265, rz: 0.215, oz: 0.01 },
      { t: 0.72, rx: 0.355, rz: 0.245, oz: 0.0 },
      { t: 0.9, rx: 0.245, rz: 0.195, oz: 0.0 },
      { t: 1.0, rx: 0.03, rz: 0.026, oz: 0.0 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // Central downward-pointing barbed obsidian pelvic tasset / loin-plate (`y = -0.32..+0.06` between thighs)
  const wardenPelvicTassetGeo = createSculptedLoftGeometry(
    -0.32,
    0.06,
    [
      { t: 0.0, rx: 0.008, rz: 0.008, oz: 0.032 },
      { t: 0.18, rx: 0.046, rz: 0.026, oz: 0.026 },
      { t: 0.42, rx: 0.126, rz: 0.044, oz: 0.02 },
      { t: 0.56, rx: 0.094, rz: 0.046, oz: 0.015 },
      { t: 0.82, rx: 0.142, rz: 0.054, oz: 0.004 },
      { t: 1.0, rx: 0.016, rz: 0.016, oz: -0.01 },
    ],
    6,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // Glowing `'xeno_molten_thorax'` vertical core slit recessed into front of pelvic tasset
  const wardenPelvicCoreSlitGeo = createSculptedLoftGeometry(
    -0.25,
    0.02,
    [
      { t: 0.0, rx: 0.005, rz: 0.006, oz: 0.042 },
      { t: 0.36, rx: 0.034, rz: 0.026, oz: 0.05 },
      { t: 0.74, rx: 0.044, rz: 0.028, oz: 0.046 },
      { t: 1.0, rx: 0.008, rz: 0.008, oz: 0.025 },
    ],
    6,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    2
  );

  // Rear coccyx / tailbone obsidian spur (`z = -0.18`)
  const wardenTailboneSpineGeo = createTaperedClawOrHornGeometry(
    0.27,
    0.052,
    0.062,
    0.068,
    0,
    6,
    'xeno_obsidian_carapace'
  );

  // Beveled iliac hip-armor plate / fauld angled outward over each hip socket
  const wardenIliacPlateGeo = createSculptedLoftGeometry(
    -0.22,
    0.12,
    [
      { t: 0.0, rx: 0.01, rz: 0.014, oz: 0.018 },
      { t: 0.25, rx: 0.038, rz: 0.125, oz: 0.012 },
      { t: 0.62, rx: 0.052, rz: 0.168, oz: 0.0 },
      { t: 0.88, rx: 0.042, rz: 0.135, oz: -0.008 },
      { t: 1.0, rx: 0.012, rz: 0.024, oz: -0.012 },
    ],
    6,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // Waist & furnace ribcage (`rx <= 0.25m, rz <= 0.22m` inside y=[1.0..1.52m] -> >12cm inside 0.40m inner ringA!)
  const wardenFurnaceCoreGeo = createSculptedLoftGeometry(
    0.06,
    0.66,
    [
      { t: 0.0, rx: 0.02, rz: 0.016, oz: 0.0 },
      { t: 0.08, rx: 0.22, rz: 0.18, oz: 0.0 },
      { t: 0.38, rx: 0.23, rz: 0.2, oz: 0.03 },
      { t: 0.72, rx: 0.25, rz: 0.21, oz: 0.06 },
      { t: 0.92, rx: 0.2, rz: 0.16, oz: 0.08 },
      { t: 1.0, rx: 0.02, rz: 0.016, oz: 0.08 },
    ],
    12,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    1
  );

  const wardenThoracicRibGeo = createTaperedClawOrHornGeometry(
    0.29,
    0.032,
    0.042,
    0.085,
    0,
    6,
    'xeno_obsidian_carapace'
  );

  const wardenBroodHeartGeo = createSculptedLoftGeometry(
    -0.16,
    0.16,
    [
      { t: 0.0, rx: 0.012, rz: 0.012 },
      { t: 0.32, rx: 0.115, rz: 0.105 },
      { t: 0.68, rx: 0.135, rz: 0.125 },
      { t: 1.0, rx: 0.012, rz: 0.012 },
    ],
    8,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    2
  );

  // Broad 1.15m-wide (`rx = 0.575m`) hunched dorsal siege shell ABOVE y = 1.50m (`local y = 0.56..1.12`),
  // tapering smoothly to an organic apex (`rx = 0.010, rz = 0.008`) with zero flat pancake cap!
  const wardenHunchedCarapaceGeo = createSculptedLoftGeometry(
    0.56,
    1.12,
    [
      { t: 0.0, rx: 0.24, rz: 0.19, oz: -0.02 },
      { t: 0.28, rx: 0.48, rz: 0.31, oz: 0.02 },
      { t: 0.58, rx: 0.575, rz: 0.36, oz: 0.08 },
      { t: 0.74, rx: 0.47, rz: 0.31, oz: 0.11 },
      { t: 0.86, rx: 0.34, rz: 0.24, oz: 0.135 },
      { t: 0.94, rx: 0.17, rz: 0.12, oz: 0.15 },
      { t: 0.985, rx: 0.055, rz: 0.042, oz: 0.158 },
      { t: 1.0, rx: 0.01, rz: 0.008, oz: 0.16 },
    ],
    14,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  const wardenCrystalSpineGeo = createTaperedClawOrHornGeometry(
    0.35,
    0.054,
    0.068,
    -0.08,
    0,
    7,
    'xeno_bone_horn'
  );

  const wardenCraniumGeo = createHorizontalSpineLoft(
    -0.22,
    0.18,
    [
      { t: 0.0, rx: 0.02, ry: 0.018, dorsalY: 0.062 },
      { t: 0.12, rx: 0.12, ry: 0.105, dorsalY: 0.06 },
      { t: 0.45, rx: 0.185, ry: 0.135, dorsalY: 0.045 },
      { t: 0.82, rx: 0.165, ry: 0.115, dorsalY: 0.02 },
      { t: 0.93, rx: 0.105, ry: 0.075, dorsalY: -0.008 },
      { t: 1.0, rx: 0.02, ry: 0.016, dorsalY: -0.012 },
    ],
    10,
    'xeno_obsidian_carapace'
  );

  const wardenFaceplateGeo = createCurvedVisorGeometry(
    0.29,
    0.205,
    0.165,
    1.42,
    0.028,
    10,
    8,
    'xeno_compound_eyes'
  );

  // Massive swept-forward Minotaur siege horn (`0.56m` long)
  const wardenBullHornGeo = createTaperedClawOrHornGeometry(
    0.56,
    0.064,
    0.074,
    0.22,
    0,
    9,
    'xeno_bone_horn'
  );

  const wardenJawTuskGeo = createTaperedClawOrHornGeometry(
    0.19,
    0.028,
    0.034,
    0.055,
    0,
    6,
    'xeno_bone_horn'
  );

  // Muscular thigh with rounded hip ball cap (`y = -0.07` -> `+0.063m` up inside iliac socket under `Rx(2.7)`)
  const wardenThighGeo = createSculptedLoftGeometry(
    -0.07,
    0.43,
    [
      { t: 0.0, rx: 0.035, rz: 0.038 },
      { t: 0.07, rx: 0.105, rz: 0.115 },
      { t: 0.15, rx: 0.128, rz: 0.145 },
      { t: 0.44, rx: 0.148, rz: 0.168, oz: 0.022 },
      { t: 0.82, rx: 0.11, rz: 0.128 },
      { t: 0.93, rx: 0.082, rz: 0.094 },
      { t: 1.0, rx: 0.024, rz: 0.026 },
    ],
    10,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  const wardenKneeHornGeo = createTaperedClawOrHornGeometry(
    0.27,
    0.046,
    0.058,
    0.068,
    0,
    7,
    'xeno_bone_horn'
  );

  const wardenCrusGeo = createSculptedLoftGeometry(
    0,
    0.37,
    [
      { t: 0.0, rx: 0.02, rz: 0.022 },
      { t: 0.12, rx: 0.088, rz: 0.102 },
      { t: 0.46, rx: 0.105, rz: 0.12, oz: -0.015 },
      { t: 0.86, rx: 0.082, rz: 0.095 },
      { t: 1.0, rx: 0.02, rz: 0.022 },
    ],
    10,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  // Heavy siege hoof block (`y = -0.24..0.02` relative to ankle at `world y = 0.24` -> sole planted on `y = 0.000m`!)
  const wardenHoofBlockGeo = createSculptedLoftGeometry(
    -0.24,
    0.02,
    [
      { t: 0.0, rx: 0.135, rz: 0.175, oz: 0.09 },
      { t: 0.35, rx: 0.128, rz: 0.162, oz: 0.08 },
      { t: 0.72, rx: 0.095, rz: 0.115, oz: 0.035 },
      { t: 0.9, rx: 0.072, rz: 0.085, oz: 0.008 },
      { t: 1.0, rx: 0.02, rz: 0.022, oz: 0.0 },
    ],
    10,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  const wardenHoofClawGeo = createTaperedClawOrHornGeometry(
    0.175,
    0.038,
    0.034,
    -0.032,
    0,
    6,
    'xeno_bone_horn'
  );

  const wardenShoulderPauldronGeo = createSculptedLoftGeometry(
    -0.1,
    0.17,
    [
      { t: 0.0, rx: 0.02, rz: 0.024 },
      { t: 0.16, rx: 0.11, rz: 0.135 },
      { t: 0.5, rx: 0.155, rz: 0.185, ox: 0.02 },
      { t: 0.8, rx: 0.115, rz: 0.138, ox: 0.012 },
      { t: 0.93, rx: 0.052, rz: 0.064, ox: 0.005 },
      { t: 1.0, rx: 0.012, rz: 0.015 },
    ],
    10,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  const wardenShoulderSpikeGeo = createTaperedClawOrHornGeometry(
    0.28,
    0.042,
    0.052,
    -0.055,
    0,
    6,
    'xeno_bone_horn'
  );

  const wardenUpperArmGeo = createSculptedLoftGeometry(
    0,
    0.36,
    [
      { t: 0.0, rx: 0.02, rz: 0.022 },
      { t: 0.12, rx: 0.092, rz: 0.105 },
      { t: 0.48, rx: 0.105, rz: 0.118 },
      { t: 0.88, rx: 0.078, rz: 0.088 },
      { t: 1.0, rx: 0.02, rz: 0.022 },
    ],
    9,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  const wardenForearmGeo = createSculptedLoftGeometry(
    0,
    0.26,
    [
      { t: 0.0, rx: 0.02, rz: 0.022 },
      { t: 0.14, rx: 0.082, rz: 0.094 },
      { t: 0.55, rx: 0.098, rz: 0.112 },
      { t: 0.88, rx: 0.072, rz: 0.085 },
      { t: 1.0, rx: 0.02, rz: 0.022 },
    ],
    9,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  // V-tapered, curved hexagonal Obsidian-Chitin Aegis Bulwark Shield (`height = 1.08m`)
  // Built facing +Z (`rz` = thickness, `rx` = shield width, `oz` = V-curved front glacis)
  const wardenShieldShellGeo = createSculptedLoftGeometry(
    -0.56,
    0.52,
    [
      { t: 0.0, rx: 0.014, rz: 0.01, oz: -0.025 },
      { t: 0.06, rx: 0.075, rz: 0.042, oz: -0.015 },
      { t: 0.24, rx: 0.22, rz: 0.068, oz: 0.03 },
      { t: 0.52, rx: 0.31, rz: 0.082, oz: 0.065 },
      { t: 0.82, rx: 0.285, rz: 0.076, oz: 0.045 },
      { t: 0.94, rx: 0.17, rz: 0.05, oz: 0.012 },
      { t: 0.985, rx: 0.062, rz: 0.024, oz: 0.003 },
      { t: 1.0, rx: 0.014, rz: 0.01, oz: 0.0 },
    ],
    6,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    1
  );

  // Glowing `'xeno_molten_thorax'` inner shield energy rune panel
  const wardenShieldRuneGeo = createCurvedVisorGeometry(
    0.42,
    0.76,
    0.22,
    0.85,
    0.025,
    8,
    8,
    'xeno_molten_thorax'
  );

  // Front recessed molten energy fissure along the shield boss
  const wardenShieldChevronGeo = createSculptedLoftGeometry(
    -0.38,
    0.34,
    [
      { t: 0.0, rx: 0.01, rz: 0.01 },
      { t: 0.12, rx: 0.03, rz: 0.028 },
      { t: 0.5, rx: 0.068, rz: 0.038, oz: 0.025 },
      { t: 0.88, rx: 0.034, rz: 0.028 },
      { t: 1.0, rx: 0.01, rz: 0.01 },
    ],
    6,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    1
  );

  const wardenShieldRamSpikeGeo = createTaperedClawOrHornGeometry(
    0.24,
    0.038,
    0.044,
    -0.045,
    0,
    6,
    'xeno_bone_horn'
  );

  // Sleek high-energy crimson containment filament (`radius = 0.46m, tube = 0.012m`, oriented in XZ plane)
  const wardenContainmentTorusGeo = new THREE.TorusGeometry(0.46, 0.012, 8, 36);
  wardenContainmentTorusGeo.rotateX(Math.PI * 0.5);

  // Sculpted angular dark-obsidian anomaly-suppression clamp bracket (`4x` around each gimbal ring)
  const wardenGimbalShardGeo = createSculptedLoftGeometry(
    -0.08,
    0.095,
    [
      { t: 0.0, rx: 0.005, rz: 0.006, oz: 0.018 },
      { t: 0.28, rx: 0.024, rz: 0.036, oz: 0.006 },
      { t: 0.5, rx: 0.028, rz: 0.044, oz: 0.012 },
      { t: 0.76, rx: 0.02, rz: 0.032, oz: 0.026 },
      { t: 1.0, rx: 0.004, rz: 0.005, oz: 0.042 },
    ],
    6,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // ============================================================================
  // 4. NEST — Writhing Abyssal Xenomorph Brood-Maw (`radius ~1.45m`, `y = 0.0`)
  // ============================================================================
  // 24 radial segments with `circumferenceFolds = 8` (exact 3 segments/fold) -> crisp 1:1 blister texels!
  const nestMagmaMoundGeo = createSculptedLoftGeometry(
    0.0,
    0.36,
    [
      { t: 0.0, rx: 1.46, rz: 1.46 },
      { t: 0.28, rx: 1.3, rz: 1.3 },
      { t: 0.58, rx: 1.06, rz: 1.06 },
      { t: 0.82, rx: 0.82, rz: 0.82, oy: 0.04 },
      { t: 0.94, rx: 0.56, rz: 0.56, oy: -0.07 },
      { t: 1.0, rx: 0.02, rz: 0.02, oy: -0.16 },
    ],
    24,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    8
  );

  // Sculpted radial obsidian root-buttress lobe grounded flat on `y = 0.0` (`circumferenceFolds = 2`)
  const nestRootButtressGeo = createSculptedLoftGeometry(
    0.0,
    0.32,
    [
      { t: 0.0, rx: 0.24, rz: 0.22, oz: 0.0 },
      { t: 0.38, rx: 0.2, rz: 0.19, oz: -0.24 },
      { t: 0.78, rx: 0.13, rz: 0.14, oz: -0.5 },
      { t: 0.93, rx: 0.065, rz: 0.075, oz: -0.63 },
      { t: 1.0, rx: 0.016, rz: 0.018, oz: -0.68 },
    ],
    8,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // 18 radial segments with `circumferenceFolds = 6` (exact 3 segments/fold) -> crisp inner magma throat pool!
  const nestThroatPoolGeo = createSculptedLoftGeometry(
    0.2,
    0.33,
    [
      { t: 0.0, rx: 0.64, rz: 0.64 },
      { t: 0.48, rx: 0.5, rz: 0.5 },
      { t: 0.84, rx: 0.26, rz: 0.26 },
      { t: 1.0, rx: 0.018, rz: 0.018 },
    ],
    18,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    6
  );

  // Ribbed outer chitin calyx petal shell (`y = 0..0.88`, terminating as an organic socket collar at `oz = -0.085`)
  const nestPetalOuterGeo = createSculptedLoftGeometry(
    0.0,
    0.88,
    [
      { t: 0.0, rx: 0.195, rz: 0.078, oz: 0.0 },
      { t: 0.28, rx: 0.27, rz: 0.088, oz: 0.02 },
      { t: 0.56, rx: 0.225, rz: 0.084, oz: -0.022 },
      { t: 0.74, rx: 0.152, rz: 0.08, oz: -0.055 },
      { t: 0.88, rx: 0.095, rz: 0.078, oz: -0.078 },
      { t: 1.0, rx: 0.068, rz: 0.058, oz: -0.085 },
    ],
    12,
    'xeno_obsidian_carapace',
    'xeno_obsidian_carapace',
    2
  );

  // Tapered glowing inner calyx membrane (`y = 0.08..0.88`, `rx <= 0.69 * outerShell.rx`, zero lateral/dorsal poke-through)
  const nestPetalInnerMembraneGeo = createSculptedLoftGeometry(
    0.08,
    0.88,
    [
      { t: 0.0, rx: 0.024, rz: 0.02, oz: -0.025 },
      { t: 0.08, rx: 0.135, rz: 0.062, oz: -0.025 },
      { t: 0.21, rx: 0.186, rz: 0.066, oz: -0.026 },
      { t: 0.52, rx: 0.152, rz: 0.082, oz: -0.046 },
      { t: 0.71, rx: 0.102, rz: 0.076, oz: -0.072 },
      { t: 0.87, rx: 0.058, rz: 0.052, oz: -0.074 },
      { t: 1.0, rx: 0.01, rz: 0.008, oz: -0.075 },
    ],
    12,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    2
  );

  // Curved abyssal horn/tusk (`length = 0.82m`, `baseHalfWidth = 0.066, baseHalfDepth = 0.056`) seated directly inside petal collar
  const nestAbyssalTuskGeo = createTaperedClawOrHornGeometry(
    0.82,
    0.066,
    0.056,
    0.14,
    0,
    9,
    'xeno_bone_horn'
  );

  const nestPetalSideBarbGeo = createTaperedClawOrHornGeometry(
    0.32,
    0.032,
    0.042,
    -0.085,
    0,
    6,
    'xeno_bone_horn'
  );

  // Throbbing sculpted central brood-heart / ovomorph egg-sac (`unit-scale` around origin)
  const nestBroodHeartSacGeo = createSculptedLoftGeometry(
    -0.46,
    0.52,
    [
      { t: 0.0, rx: 0.018, rz: 0.018 },
      { t: 0.12, rx: 0.18, rz: 0.18 },
      { t: 0.3, rx: 0.34, rz: 0.34 },
      { t: 0.56, rx: 0.4, rz: 0.4 },
      { t: 0.8, rx: 0.3, rz: 0.3 },
      { t: 0.93, rx: 0.15, rz: 0.15 },
      { t: 1.0, rx: 0.014, rz: 0.014 },
    ],
    12,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    2
  );

  const nestUmbilicalCordGeo = createTaperedClawOrHornGeometry(
    0.58,
    0.058,
    0.058,
    0.16,
    0,
    7,
    'xeno_obsidian_carapace'
  );

  const nestSporeMoteGeo = createSculptedLoftGeometry(
    -0.5,
    0.5,
    [
      { t: 0.0, rx: 0.018, rz: 0.018 },
      { t: 0.45, rx: 0.48, rz: 0.48 },
      { t: 0.78, rx: 0.36, rz: 0.36 },
      { t: 1.0, rx: 0.018, rz: 0.018 },
    ],
    8,
    'xeno_molten_thorax',
    'xeno_molten_thorax',
    1
  );

  cachedGeos = {
    hpUnitBoxGeo: new THREE.BoxGeometry(1, 1, 1),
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

    wardenRingAMat: new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: 0xdc2626,
      emissiveIntensity: 1.15,
      roughness: 0.28,
      metalness: 0.35,
      flatShading: true,
    }),
    wardenRingBMat: new THREE.MeshStandardMaterial({
      color: 0x7f1d1d,
      emissive: 0xb91c1c,
      emissiveIntensity: 0.96,
      roughness: 0.32,
      metalness: 0.38,
      flatShading: true,
    }),

    mitePronotumGeo,
    miteSternumGeo,
    miteAbdomenSacGeo,
    miteTergiteShellGeo,
    mitePleuraSpurGeo,
    miteDorsalSpikeGeo,
    miteFaceShieldGeo,
    miteCheekHornGeo,
    miteJawPodGeo,
    miteMandibleClawGeo,
    miteCoxaGeo,
    miteFemurGeo,
    miteKneeSpurGeo,
    miteTibiaClawGeo,

    stalkerPelvisGeo,
    stalkerMoltenThoraxGeo,
    stalkerDorsalHoodGeo,
    stalkerRibArchGeo,
    stalkerDorsalBladeGeo,
    stalkerCraniumGeo,
    stalkerFaceplateGeo,
    stalkerCrownHornGeo,
    stalkerLowerJawGeo,
    stalkerJawFangGeo,
    stalkerPauldronGeo,
    stalkerHumerusGeo,
    stalkerForearmGeo,
    stalkerForearmBarbGeo,
    stalkerScytheBladeGeo,
    stalkerThighGeo,
    stalkerKneeSpurGeo,
    stalkerCrusGeo,
    stalkerMetatarsusGeo,
    stalkerFootTalonGeo,
    stalkerForeFemurGeo,
    stalkerForeTibiaGeo,
    stalkerTailJointGeo,
    stalkerTailSegGeos,
    stalkerTailBarbGeo,
    stalkerTelsonBulbGeo,
    stalkerVenomStingerGeo,

    wardenPelvisGirdleGeo,
    wardenPelvicTassetGeo,
    wardenPelvicCoreSlitGeo,
    wardenTailboneSpineGeo,
    wardenIliacPlateGeo,
    wardenFurnaceCoreGeo,
    wardenThoracicRibGeo,
    wardenBroodHeartGeo,
    wardenHunchedCarapaceGeo,
    wardenCrystalSpineGeo,
    wardenCraniumGeo,
    wardenFaceplateGeo,
    wardenBullHornGeo,
    wardenJawTuskGeo,
    wardenThighGeo,
    wardenKneeHornGeo,
    wardenCrusGeo,
    wardenHoofBlockGeo,
    wardenHoofClawGeo,
    wardenShoulderPauldronGeo,
    wardenShoulderSpikeGeo,
    wardenUpperArmGeo,
    wardenForearmGeo,
    wardenShieldShellGeo,
    wardenShieldRuneGeo,
    wardenShieldChevronGeo,
    wardenShieldRamSpikeGeo,
    wardenContainmentTorusGeo,
    wardenGimbalShardGeo,

    nestMagmaMoundGeo,
    nestRootButtressGeo,
    nestThroatPoolGeo,
    nestPetalOuterGeo,
    nestPetalInnerMembraneGeo,
    nestAbyssalTuskGeo,
    nestPetalSideBarbGeo,
    nestBroodHeartSacGeo,
    nestUmbilicalCordGeo,
    nestSporeMoteGeo,
  };

  return cachedGeos;
}

export function createCorruptionVisual(
  e: EnemyEntity,
  charMats: CharacterMaterialSet
): CorruptionVisualInstance {
  const g = getSharedCorruptionGeometries();
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const disposables: THREE.Material[] = [];
  const flashMeshes: CorruptionFlashEntry[] = [];
  const regFlash = (
    mesh: THREE.Mesh,
    baseMat: THREE.Material,
    castShadow = false,
    receiveShadow = false
  ): THREE.Mesh => {
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    flashMeshes.push({ mesh, baseMat });
    return mesh;
  };

  let hpY = 1.25;
  let hpBarWidth = 0.85;
  let impactHeight = 0.65;

  // Mite handles
  let miteThorax: THREE.Group | undefined;
  let miteAbdomen: THREE.Mesh | undefined;
  let miteLegs: MiteLegJoint[] | undefined;
  let mandibleL: THREE.Group | undefined;
  let mandibleR: THREE.Group | undefined;

  // Stalker handles
  let stalkerPelvis: THREE.Group | undefined;
  let stalkerChest: THREE.Group | undefined;
  let stalkerHead: THREE.Group | undefined;
  let stalkerJaw: THREE.Group | undefined;
  let scytheArmL: StalkerScytheLimb | undefined;
  let scytheArmR: StalkerScytheLimb | undefined;
  let hindLegL: StalkerHindLimb | undefined;
  let hindLegR: StalkerHindLimb | undefined;
  let foreLegL: StalkerForeLimb | undefined;
  let foreLegR: StalkerForeLimb | undefined;
  let tailSegments: THREE.Group[] | undefined;

  // Warden handles
  let wardenPelvis: THREE.Group | undefined;
  let wardenTorso: THREE.Group | undefined;
  let wardenHead: THREE.Group | undefined;
  let legL: WardenLegLimb | undefined;
  let legR: WardenLegLimb | undefined;
  let armL: WardenArmLimb | undefined;
  let armR: WardenArmLimb | undefined;
  let wardenShieldL: THREE.Group | undefined;
  let wardenShieldR: THREE.Group | undefined;
  let wardenHeart: THREE.Mesh | undefined;
  let wardenRingA: THREE.Group | undefined;
  let wardenRingB: THREE.Group | undefined;

  // Nest handles
  let calyxPetals: THREE.Group[] | undefined;
  let nestCoreMesh: THREE.Mesh | undefined;
  let nestCoreMat: THREE.MeshStandardMaterial | undefined;
  let nestSpores: THREE.Mesh[] | undefined;

  if (e.kind === 'mite') {
    hpY = 0.98;
    hpBarWidth = 0.76;
    impactHeight = 0.38;

    miteThorax = new THREE.Group();
    miteThorax.position.set(0, 0.23, 0);
    bodyGroup.add(miteThorax);

    // Sculpted pronotum cephalothorax hood + glowing ventral sternum
    const pronotum = regFlash(
      new THREE.Mesh(g.mitePronotumGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    miteThorax.add(pronotum);

    const sternum = regFlash(
      new THREE.Mesh(g.miteSternumGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat
    );
    miteThorax.add(sternum);

    // Pulsing bulbous bioluminescent abdomen sac at rear (-Z)
    miteAbdomen = regFlash(
      new THREE.Mesh(g.miteAbdomenSacGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      true
    );
    miteThorax.add(miteAbdomen);

    // 3 Overlapping segmented arched dorsal chitin carapace scutes + lateral pleura spurs
    const tergiteSpecs = [
      { z: -0.05, y: 0.072, sx: 1.0, sy: 1.0, sz: 1.0, pitch: -0.1 },
      { z: -0.175, y: 0.068, sx: 0.94, sy: 1.0, sz: 1.02, pitch: -0.26 },
      { z: -0.295, y: 0.042, sx: 0.78, sy: 0.95, sz: 0.94, pitch: -0.46 },
    ];
    for (let i = 0; i < tergiteSpecs.length; i++) {
      const ts = tergiteSpecs[i];
      const scuteGroup = new THREE.Group();
      scuteGroup.position.set(0, ts.y, ts.z);
      scuteGroup.rotation.x = ts.pitch;

      const shell = regFlash(
        new THREE.Mesh(g.miteTergiteShellGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      shell.scale.set(ts.sx, ts.sy, ts.sz);
      scuteGroup.add(shell);

      for (const side of [-1, 1] as const) {
        const pleura = regFlash(
          new THREE.Mesh(g.mitePleuraSpurGeo, charMats.xenoChitinMat),
          charMats.xenoChitinMat
        );
        pleura.scale.setScalar(ts.sx);
        pleura.position.set(side * 0.185 * ts.sx, 0.01, 0);
        pleura.rotation.set(2.35, side * Math.PI * 0.5, 0, 'YXZ');
        scuteGroup.add(pleura);
      }

      miteThorax.add(scuteGroup);
    }

    // 2 Dorsal spine spikes sweeping upward & back from the dorsal carapace
    const spikeA = regFlash(
      new THREE.Mesh(g.miteDorsalSpikeGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      true
    );
    spikeA.position.set(0, 0.1, -0.07);
    spikeA.rotation.x = -0.58;
    miteThorax.add(spikeA);

    const spikeB = regFlash(
      new THREE.Mesh(g.miteDorsalSpikeGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      true
    );
    spikeB.scale.setScalar(0.84);
    spikeB.position.set(0, 0.088, -0.2);
    spikeB.rotation.x = -0.78;
    miteThorax.add(spikeB);

    // Curved 6-eyed arachnid predator face shield + lateral genal cheek horns
    const faceShield = regFlash(
      new THREE.Mesh(g.miteFaceShieldGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat
    );
    faceShield.position.set(0, 0.022, 0.252);
    faceShield.rotation.x = -0.14;
    miteThorax.add(faceShield);

    for (const side of [-1, 1] as const) {
      const cheekHorn = regFlash(
        new THREE.Mesh(g.miteCheekHornGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat
      );
      cheekHorn.position.set(side * 0.175, 0.015, 0.12);
      cheekHorn.rotation.set(1.22, side * 0.72, 0, 'YXZ');
      miteThorax.add(cheekHorn);
    }

    // 2 Articulated curved razor chelicerae mandibles (+Z)
    const buildMiteMandible = (side: -1 | 1): THREE.Group => {
      const piv = new THREE.Group();
      piv.position.set(side * 0.102, -0.028, 0.235);
      piv.rotation.y = side < 0 ? 0.2 : -0.2;

      const jawPod = regFlash(
        new THREE.Mesh(g.miteJawPodGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat
      );
      piv.add(jawPod);

      // Oriented forward along +Z (`Rx(+PI/2)`), rolled around Z so `-bendZ` hooks inward toward x=0!
      const claw = regFlash(
        new THREE.Mesh(g.miteMandibleClawGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      claw.position.set(0, 0, 0.065);
      claw.rotation.set(Math.PI * 0.5, 0, side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, 'XYZ');
      piv.add(claw);

      miteThorax!.add(piv);
      return piv;
    };
    mandibleL = buildMiteMandible(-1);
    mandibleR = buildMiteMandible(1);

    // 6 Multi-Jointed Arachnid Legs (3 per side, touching `y = 0.000m`, radius `~0.48m`)
    miteLegs = [];
    const legZOffsets = [0.145, -0.015, -0.175];
    const legPairAngles = [0.46, 0.0, -0.48];
    for (let pairIdx = 0; pairIdx < 3; pairIdx++) {
      for (const side of [-1, 1] as const) {
        const hip = new THREE.Group();
        const pairAngle = legPairAngles[pairIdx];
        hip.position.set(side * 0.155, 0.218, legZOffsets[pairIdx]);
        hip.rotation.order = 'YXZ';
        hip.rotation.y = side * (Math.PI * 0.5 - pairAngle);

        const coxa = regFlash(
          new THREE.Mesh(g.miteCoxaGeo, charMats.xenoChitinMat),
          charMats.xenoChitinMat
        );
        hip.add(coxa);

        // Upward-angled muscular femur reaching knee `(0, +0.10, +0.16)`
        const femur = regFlash(
          new THREE.Mesh(g.miteFemurGeo, charMats.xenoChitinMat),
          charMats.xenoChitinMat,
          true
        );
        femur.position.set(0, 0, 0.02);
        femur.rotation.x = 0.95;
        hip.add(femur);

        const knee = new THREE.Group();
        knee.position.set(0, 0.1, 0.16);
        hip.add(knee);

        const kneeSpur = regFlash(
          new THREE.Mesh(g.miteKneeSpurGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat
        );
        kneeSpur.rotation.x = 0.42;
        knee.add(kneeSpur);

        // Downward-curving razor tibia claw touching exact `y = 0.000m` at stance (`lift = 0`)
        const tibia = regFlash(
          new THREE.Mesh(g.miteTibiaClawGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat,
          true
        );
        tibia.rotation.x = 2.782;
        knee.add(tibia);

        bodyGroup.add(hip);
        const tripodGroup = ((pairIdx + (side > 0 ? 1 : 0)) % 2) as 0 | 1;
        miteLegs.push({ hip, knee, side, tripodGroup, pairAngle });
      }
    }
  } else if (e.kind === 'stalker') {
    hpY = 1.68;
    hpBarWidth = 1.02;
    impactHeight = 0.85;

    stalkerPelvis = new THREE.Group();
    stalkerPelvis.position.set(0, 0.58, -0.06);
    bodyGroup.add(stalkerPelvis);

    const pelvisShell = regFlash(
      new THREE.Mesh(g.stalkerPelvisGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    stalkerPelvis.add(pelvisShell);

    // S-curved predatory thorax & exposed glowing molten gill/rib sacs
    stalkerChest = new THREE.Group();
    stalkerPelvis.add(stalkerChest);

    const moltenThorax = regFlash(
      new THREE.Mesh(g.stalkerMoltenThoraxGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      true
    );
    stalkerChest.add(moltenThorax);

    const dorsalHood = regFlash(
      new THREE.Mesh(g.stalkerDorsalHoodGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    stalkerChest.add(dorsalHood);

    // 3 pairs of dark biomechanical ribs wrapping around the glowing molten thorax
    const ribConfigs = [
      { y: 0.12, z: 0.02, scale: 0.85 },
      { y: 0.23, z: 0.1, scale: 1.0 },
      { y: 0.34, z: 0.17, scale: 0.92 },
    ];
    for (const rc of ribConfigs) {
      for (const side of [-1, 1] as const) {
        const rib = regFlash(
          new THREE.Mesh(g.stalkerRibArchGeo, charMats.xenoChitinMat),
          charMats.xenoChitinMat
        );
        rib.scale.setScalar(rc.scale);
        rib.position.set(side * 0.08, rc.y, rc.z - 0.04);
        rib.rotation.set(1.28, side * 0.78, 0, 'YXZ');
        stalkerChest.add(rib);
      }
    }

    // Row of 4 swept dorsal spine blades (`'xeno_bone_horn'`)
    const spineConfigs = [
      { y: 0.1, z: -0.08, scale: 0.72, pitch: -0.92 },
      { y: 0.21, z: -0.01, scale: 0.88, pitch: -0.82 },
      { y: 0.32, z: 0.08, scale: 1.02, pitch: -0.72 },
      { y: 0.42, z: 0.17, scale: 0.94, pitch: -0.62 },
    ];
    for (const sc of spineConfigs) {
      const blade = regFlash(
        new THREE.Mesh(g.stalkerDorsalBladeGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      blade.scale.setScalar(sc.scale);
      blade.position.set(0, sc.y, sc.z);
      blade.rotation.x = sc.pitch;
      stalkerChest.add(blade);
    }

    // Elongated Horned Xenomorph Skull (`+Z`, crowned with twin long curved horns, ~1.35m tall!)
    stalkerHead = new THREE.Group();
    stalkerHead.position.set(0, 0.44, 0.29);
    stalkerChest.add(stalkerHead);

    const cranium = regFlash(
      new THREE.Mesh(g.stalkerCraniumGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    stalkerHead.add(cranium);

    const faceplate = regFlash(
      new THREE.Mesh(g.stalkerFaceplateGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat
    );
    faceplate.position.set(0, 0.005, 0.148);
    faceplate.rotation.x = -0.08;
    stalkerHead.add(faceplate);

    for (const side of [-1, 1] as const) {
      const crownHorn = regFlash(
        new THREE.Mesh(g.stalkerCrownHornGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      crownHorn.position.set(side * 0.085, 0.068, 0.02);
      crownHorn.rotation.set(-0.48, 0, side * -0.34, 'XYZ');
      stalkerHead.add(crownHorn);
    }

    // Articulated lower fang jaw (resting slightly open at `+0.14 rad` below upper skull)
    stalkerJaw = new THREE.Group();
    stalkerJaw.position.set(0, -0.052, 0.04);
    stalkerJaw.rotation.x = 0.14;
    stalkerHead.add(stalkerJaw);

    const lowerJawMesh = regFlash(
      new THREE.Mesh(g.stalkerLowerJawGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat
    );
    stalkerJaw.add(lowerJawMesh);

    for (const side of [-1, 1] as const) {
      const fang = regFlash(
        new THREE.Mesh(g.stalkerJawFangGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      fang.position.set(side * 0.052, -0.005, 0.11);
      fang.rotation.set(0.85, side * -0.22, 0, 'YXZ');
      stalkerJaw.add(fang);
    }

    // Twin Articulated Raptorial Scythe Forelimbs (`scytheArmL`, `scytheArmR`)
    const buildScytheArm = (side: -1 | 1): StalkerScytheLimb => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.215, 0.35, 0.23);
      shoulder.rotation.order = 'YXZ';
      shoulder.rotation.set(-0.12, side * -0.1, 0, 'YXZ');
      stalkerChest!.add(shoulder);

      const pauldron = regFlash(
        new THREE.Mesh(g.stalkerPauldronGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      pauldron.rotation.z = side * -0.22;
      shoulder.add(pauldron);

      // Upper raptorial humerus angling forward & downward to elbow `(side * 0.04, -0.19, +0.21)`
      const humerus = regFlash(
        new THREE.Mesh(g.stalkerHumerusGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      humerus.rotation.set(2.3, side * 0.18, 0, 'YXZ');
      shoulder.add(humerus);

      const elbow = new THREE.Group();
      elbow.position.set(side * 0.04, -0.19, 0.21);
      elbow.rotation.x = -0.06;
      shoulder.add(elbow);

      // Tightly coiled raptorial forearm rising sharply upward & forward to raised wrist `(0, +0.238, +0.125)`
      const forearm = regFlash(
        new THREE.Mesh(g.stalkerForearmGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      forearm.rotation.x = 0.48;
      elbow.add(forearm);

      for (const bt of [0.09, 0.18]) {
        const barb = regFlash(
          new THREE.Mesh(g.stalkerForearmBarbGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat
        );
        barb.position.set(0, bt * 0.88, bt * 0.46 + 0.035);
        barb.rotation.x = 1.92;
        elbow.add(barb);
      }

      const wrist = new THREE.Group();
      wrist.position.set(0, 0.238, 0.125);
      elbow.add(wrist);

      // Wicked 0.65m curved ruby-edged mantis scythe blade coiled forward & upward in strike-ready guard!
      const scytheBlade = regFlash(
        new THREE.Mesh(g.stalkerScytheBladeGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      scytheBlade.rotation.set(1.12, side * -0.14, side * 0.12, 'YXZ');
      wrist.add(scytheBlade);

      return { shoulder, elbow, wrist, side };
    };
    scytheArmL = buildScytheArm(-1);
    scytheArmR = buildScytheArm(1);

    // Muscular Digitigrade Hind Legs (`hindLegL`, `hindLegR`) anchored cleanly to `y = 0.000m`
    const buildStalkerHindLeg = (side: -1 | 1): StalkerHindLimb => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.19, 0.605, -0.16);
      hip.rotation.order = 'YXZ';
      bodyGroup.add(hip);

      // Thigh sweeps forward & down to knee `(side * 0.03, -0.21, +0.20)`
      const thigh = regFlash(
        new THREE.Mesh(g.stalkerThighGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      thigh.rotation.set(2.38, side * 0.14, 0, 'YXZ');
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(side * 0.03, -0.21, 0.2);
      hip.add(knee);

      const kneeSpur = regFlash(
        new THREE.Mesh(g.stalkerKneeSpurGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      kneeSpur.rotation.x = 0.62;
      knee.add(kneeSpur);

      // Reverse-jointed crus sweeps back & down to hock `(0, -0.20, -0.21)`
      const crus = regFlash(
        new THREE.Mesh(g.stalkerCrusGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      crus.rotation.x = -2.356;
      knee.add(crus);

      const ankle = new THREE.Group();
      ankle.position.set(0, -0.2, -0.21);
      knee.add(ankle);

      const heelSpur = regFlash(
        new THREE.Mesh(g.stalkerFootTalonGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat
      );
      heelSpur.scale.setScalar(0.75);
      heelSpur.rotation.x = -1.75;
      ankle.add(heelSpur);

      // Elongated metatarsus sweeps forward & down to `(0, -0.15, +0.18)`
      const metatarsus = regFlash(
        new THREE.Mesh(g.stalkerMetatarsusGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      metatarsus.rotation.x = 2.26;
      ankle.add(metatarsus);

      // 2 Curved razor raptor talons planted flush on `y = 0.000m`!
      for (const tx of [-0.028, 0.028]) {
        const talon = regFlash(
          new THREE.Mesh(g.stalkerFootTalonGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat
        );
        talon.position.set(tx, -0.145, 0.18);
        talon.rotation.x = 1.62;
        ankle.add(talon);
      }

      return { hip, knee, ankle, side };
    };
    hindLegL = buildStalkerHindLeg(-1);
    hindLegR = buildStalkerHindLeg(1);

    // Stabilization Fore-Claws (`foreLegL`, `foreLegR`) anchored cleanly to `y = 0.000m`
    const buildStalkerForeLeg = (side: -1 | 1): StalkerForeLimb => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.16, 0.56, 0.1);
      hip.rotation.order = 'YXZ';
      hip.rotation.y = side * (Math.PI * 0.5 - 0.36);
      bodyGroup.add(hip);

      const femur = regFlash(
        new THREE.Mesh(g.stalkerForeFemurGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      femur.rotation.x = 1.28;
      hip.add(femur);

      const knee = new THREE.Group();
      knee.position.set(0, 0.045, 0.16);
      hip.add(knee);

      const tibia = regFlash(
        new THREE.Mesh(g.stalkerForeTibiaGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      tibia.rotation.x = 2.862;
      knee.add(tibia);

      return { hip, knee, side };
    };
    foreLegL = buildStalkerForeLeg(-1);
    foreLegR = buildStalkerForeLeg(1);

    // 5-Segment Articulated Whipping Scorpion Tail (`tailSegments: THREE.Group[]`)
    // Arches +0.55m up over the back from -Z and culminates in a barbed glowing Venom Stinger!
    tailSegments = [];
    const tailSegLengths = [0.18, 0.17, 0.16, 0.15, 0.14];
    const tailInitPitches = [-1.06, 0.45, 0.49, 0.5, 0.5];
    let tailParent: THREE.Group = stalkerPelvis;
    for (let t = 0; t < 5; t++) {
      const segGroup = new THREE.Group();
      if (t === 0) {
        segGroup.position.set(0, 0.04, -0.19);
      } else {
        segGroup.position.set(0, tailSegLengths[t - 1], 0);
      }
      segGroup.rotation.order = 'YXZ';
      segGroup.rotation.x = tailInitPitches[t];

      const jointNode = regFlash(
        new THREE.Mesh(g.stalkerTailJointGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      jointNode.scale.setScalar(1 - t * 0.13);
      segGroup.add(jointNode);

      const segMesh = regFlash(
        new THREE.Mesh(g.stalkerTailSegGeos[t], charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      segGroup.add(segMesh);

      const barb = regFlash(
        new THREE.Mesh(g.stalkerTailBarbGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      barb.scale.setScalar(1 - t * 0.1);
      barb.position.set(0, tailSegLengths[t] * 0.55, -0.045 * (1 - t * 0.12));
      barb.rotation.x = -0.88;
      segGroup.add(barb);

      if (t === 4) {
        const telson = regFlash(
          new THREE.Mesh(g.stalkerTelsonBulbGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat,
          true
        );
        telson.position.set(0, tailSegLengths[4], 0);
        segGroup.add(telson);

        const stinger = regFlash(
          new THREE.Mesh(g.stalkerVenomStingerGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat,
          true
        );
        stinger.position.set(0, tailSegLengths[4] + 0.11, 0.02);
        stinger.rotation.x = 0.52;
        segGroup.add(stinger);
      }

      tailParent.add(segGroup);
      tailParent = segGroup;
      tailSegments.push(segGroup);
    }
  } else if (e.kind === 'warden') {
    hpY = 2.44;
    hpBarWidth = 1.5;
    impactHeight = 1.35;

    wardenPelvis = new THREE.Group();
    wardenPelvis.position.set(0, 0.92, -0.04);
    bodyGroup.add(wardenPelvis);

    const pelvisGirdle = regFlash(
      new THREE.Mesh(g.wardenPelvisGirdleGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    wardenPelvis.add(pelvisGirdle);

    // Central downward-pointing barbed obsidian pelvic tasset / loin-plate (`y = -0.32..+0.06`, `z = +0.16`)
    const pelvicTasset = regFlash(
      new THREE.Mesh(g.wardenPelvicTassetGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    pelvicTasset.position.set(0, 0, 0.16);
    pelvicTasset.rotation.x = -0.06;
    wardenPelvis.add(pelvicTasset);

    const pelvicCoreSlit = regFlash(
      new THREE.Mesh(g.wardenPelvicCoreSlitGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat
    );
    pelvicCoreSlit.position.set(0, 0, 0.16);
    pelvicCoreSlit.rotation.x = -0.06;
    wardenPelvis.add(pelvicCoreSlit);

    // Rear tailbone obsidian spine (`z = -0.18`, sweeping downward & backward)
    const tailboneSpine = regFlash(
      new THREE.Mesh(g.wardenTailboneSpineGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    tailboneSpine.position.set(0, -0.02, -0.18);
    tailboneSpine.rotation.x = -2.35;
    wardenPelvis.add(tailboneSpine);

    // Left & Right beveled iliac hip-armor plates angled outward over hip sockets (`x = ±0.30, y = 0.02, z = 0.02`)
    for (const side of [-1, 1] as const) {
      const iliacPlate = regFlash(
        new THREE.Mesh(g.wardenIliacPlateGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      iliacPlate.position.set(side * 0.3, 0.02, 0.02);
      iliacPlate.rotation.set(0.06, side * 0.22, side * 0.44, 'YXZ');
      wardenPelvis.add(iliacPlate);
    }

    wardenTorso = new THREE.Group();
    wardenPelvis.add(wardenTorso);

    // Recessed furnace chest core (`rx <= 0.25m` cleanly inside 0.46m containment gimbals!)
    const furnaceCore = regFlash(
      new THREE.Mesh(g.wardenFurnaceCoreGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      true
    );
    wardenTorso.add(furnaceCore);

    // 3 pairs of curved dark obsidian ribs framing the spinning Molten Brood-Heart
    for (const ry of [0.22, 0.38, 0.52]) {
      for (const side of [-1, 1] as const) {
        const rib = regFlash(
          new THREE.Mesh(g.wardenThoracicRibGeo, charMats.xenoChitinMat),
          charMats.xenoChitinMat,
          true
        );
        rib.position.set(side * 0.16, ry, 0.04);
        rib.rotation.set(1.38, side * 0.65, 0, 'YXZ');
        wardenTorso.add(rib);
      }
    }

    // Faceted spinning Molten Brood-Heart (`world y ≈ 1.36m`)
    wardenHeart = regFlash(
      new THREE.Mesh(g.wardenBroodHeartGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat
    );
    wardenHeart.position.set(0, 0.42, 0.16);
    wardenTorso.add(wardenHeart);

    // Massive 1.15m-wide hunched dorsal siege carapace (`local y = 0.56..1.12` -> `world y = 1.48..2.04m`, above rings!)
    const hunchedCarapace = regFlash(
      new THREE.Mesh(g.wardenHunchedCarapaceGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true,
      true
    );
    wardenTorso.add(hunchedCarapace);

    // 6 Erupting dorsal obsidian-ruby crystal spines (`world y` reaching ~2.32m!)
    const crystalRows = [
      { x: 0.18, y: 1.02, z: 0.04, scale: 1.05, pitch: -0.44, roll: -0.22 },
      { x: 0.26, y: 0.9, z: -0.08, scale: 0.92, pitch: -0.62, roll: -0.34 },
      { x: 0.2, y: 0.74, z: -0.18, scale: 0.78, pitch: -0.82, roll: -0.26 },
    ];
    for (const cr of crystalRows) {
      for (const side of [-1, 1] as const) {
        const crystal = regFlash(
          new THREE.Mesh(g.wardenCrystalSpineGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat,
          true
        );
        crystal.scale.setScalar(cr.scale);
        crystal.position.set(side * cr.x, cr.y, cr.z);
        crystal.rotation.set(cr.pitch, 0, side * cr.roll, 'XYZ');
        wardenTorso.add(crystal);
      }
    }

    // Crowned Minotaur-Xenomorph Head (`world y ≈ 1.68m, z ≈ +0.34m`)
    wardenHead = new THREE.Group();
    wardenHead.position.set(0, 0.76, 0.38);
    wardenTorso.add(wardenHead);

    const cranium = regFlash(
      new THREE.Mesh(g.wardenCraniumGeo, charMats.xenoChitinMat),
      charMats.xenoChitinMat,
      true
    );
    wardenHead.add(cranium);

    const faceplate = regFlash(
      new THREE.Mesh(g.wardenFaceplateGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat
    );
    faceplate.position.set(0, -0.015, 0.175);
    wardenHead.add(faceplate);

    // Massive swept-forward bull/siege horns + lower tusks
    for (const side of [-1, 1] as const) {
      const bullHorn = regFlash(
        new THREE.Mesh(g.wardenBullHornGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      bullHorn.position.set(side * 0.155, 0.065, 0.0);
      bullHorn.rotation.set(0.55, side * 0.34, side * -0.58, 'YXZ');
      wardenHead.add(bullHorn);

      const jawTusk = regFlash(
        new THREE.Mesh(g.wardenJawTuskGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      jawTusk.position.set(side * 0.105, -0.085, 0.14);
      jawTusk.rotation.set(0.95, side * -0.18, 0, 'YXZ');
      wardenHead.add(jawTusk);
    }

    // Two X-Crossed 3D Gyroscopic Crimson Containment Gimbals (`radius 0.46m`, 4 obsidian shard brackets each)
    const buildContainmentGimbal = (
      ringMat: THREE.MeshStandardMaterial,
      scaleVal: number,
      phaseOffset: number
    ): THREE.Group => {
      const gimbal = new THREE.Group();
      gimbal.scale.setScalar(scaleVal);
      gimbal.position.set(0, 0.41, 0.05);

      const filament = regFlash(
        new THREE.Mesh(g.wardenContainmentTorusGeo, ringMat),
        ringMat
      );
      gimbal.add(filament);

      for (let q = 0; q < 4; q++) {
        const qa = (q * Math.PI) / 2 + phaseOffset;
        const bracket = regFlash(
          new THREE.Mesh(g.wardenGimbalShardGeo, charMats.xenoChitinMat),
          charMats.xenoChitinMat,
          true
        );
        bracket.position.set(Math.sin(qa) * 0.46, 0, Math.cos(qa) * 0.46);
        bracket.rotation.y = qa;
        gimbal.add(bracket);
      }

      wardenTorso!.add(gimbal);
      return gimbal;
    };

    wardenRingA = buildContainmentGimbal(g.wardenRingAMat, 1.0, 0);
    wardenRingA.rotation.set(0.24, 0, 0.44, 'ZXY');

    wardenRingB = buildContainmentGimbal(g.wardenRingBMat, 1.08, Math.PI * 0.25);
    wardenRingB.rotation.set(-0.22, 0, -0.44, 'ZXY');

    // Articulated Gorilla-Scale Siege Arms Carrying Curved Interlocking Obsidian Aegis Bulwark Shields
    // Shoulders at `x = ±0.58, y = 1.66`; elbows at `x = ±0.74`; shields at `x ≈ ±0.80` (>15cm outside rings!)
    const buildWardenArm = (
      side: -1 | 1
    ): { limb: WardenArmLimb; shield: THREE.Group } => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.58, 0.74, 0.08);
      shoulder.rotation.order = 'YXZ';
      wardenTorso!.add(shoulder);

      const pauldron = regFlash(
        new THREE.Mesh(g.wardenShoulderPauldronGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      pauldron.position.set(side * 0.04, 0.04, 0);
      pauldron.rotation.z = side * -0.28;
      shoulder.add(pauldron);

      const pauldronSpike = regFlash(
        new THREE.Mesh(g.wardenShoulderSpikeGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      pauldronSpike.position.set(side * 0.1, 0.14, -0.02);
      pauldronSpike.rotation.set(-0.25, 0, side * -0.52, 'XYZ');
      shoulder.add(pauldronSpike);

      // Upper arm angles OUTWARD & down from `(±0.58, 1.66)` to elbow `(±0.76, 1.34)`
      const upperArm = regFlash(
        new THREE.Mesh(g.wardenUpperArmGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      upperArm.rotation.set(3.08, 0, side * -0.49, 'XYZ');
      shoulder.add(upperArm);

      const elbow = new THREE.Group();
      elbow.position.set(side * 0.18, -0.32, -0.02);
      shoulder.add(elbow);

      // Heavy forearm extending forward & slightly outward to `(side * 0.07, -0.09, +0.21)`
      const forearm = regFlash(
        new THREE.Mesh(g.wardenForearmGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      forearm.rotation.set(1.98, side * 0.26, 0, 'YXZ');
      elbow.add(forearm);

      // Curved Interlocking Hexagonal Obsidian-Chitin Aegis Bulwark Shield (`world x ≈ ±0.84`)
      const shield = new THREE.Group();
      shield.position.set(side * 0.08, -0.08, 0.2);
      // Orient shield outward-forward (`Ry(side * 1.18)` faces outward + angled forward as an aegis V-bulwark!)
      shield.rotation.set(-0.06, side * 1.18, 0, 'YXZ');
      elbow.add(shield);

      const shieldShell = regFlash(
        new THREE.Mesh(g.wardenShieldShellGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true,
        true
      );
      shield.add(shieldShell);

      // Glowing inner `'xeno_molten_thorax'` runes on back of shield
      const innerRunes = regFlash(
        new THREE.Mesh(g.wardenShieldRuneGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      innerRunes.position.set(0, 0, -0.055);
      innerRunes.rotation.y = Math.PI;
      shield.add(innerRunes);

      // Glowing front molten V-chevron boss
      const frontChevron = regFlash(
        new THREE.Mesh(g.wardenShieldChevronGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      frontChevron.position.set(0, -0.02, 0.095);
      shield.add(frontChevron);

      // 3 Protruding `'xeno_bone_horn'` ramming spikes on each shield
      const ramHeights = [0.28, -0.02, -0.32];
      for (let rIdx = 0; rIdx < ramHeights.length; rIdx++) {
        const spike = regFlash(
          new THREE.Mesh(g.wardenShieldRamSpikeGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat,
          true
        );
        spike.scale.setScalar(rIdx === 1 ? 1.14 : 0.92);
        spike.position.set(0, ramHeights[rIdx], 0.11);
        spike.rotation.x = Math.PI * 0.5 + (rIdx - 1) * 0.14;
        shield.add(spike);
      }

      return { limb: { shoulder, elbow, side }, shield };
    };
    const builtL = buildWardenArm(-1);
    const builtR = buildWardenArm(1);
    armL = builtL.limb;
    armR = builtR.limb;
    wardenShieldL = builtL.shield;
    wardenShieldR = builtR.shield;

    // Towering Digitigrade Pillar Legs (`legL`, `legR` at `x = ±0.34, y = 0.92`, planted on `y = 0.000m`)
    const buildWardenLeg = (side: -1 | 1): WardenLegLimb => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.34, 0.92, -0.06);
      hip.rotation.order = 'YXZ';
      bodyGroup.add(hip);

      // Massive armored obsidian thigh sweeping forward & down to knee `(side * 0.03, -0.38, +0.18)`
      const thigh = regFlash(
        new THREE.Mesh(g.wardenThighGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      thigh.rotation.set(2.7, side * 0.08, 0, 'YXZ');
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(side * 0.03, -0.38, 0.18);
      hip.add(knee);

      // Spiked knee-guard (`'xeno_bone_horn'`)
      const kneeHorn = regFlash(
        new THREE.Mesh(g.wardenKneeHornGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      kneeHorn.position.set(0, 0.02, 0.06);
      kneeHorn.rotation.x = 0.68;
      knee.add(kneeHorn);

      // Reverse-jointed crus sweeping back & down to ankle `(0, -0.30, -0.20)` (`world y = 0.24m`)
      const crus = regFlash(
        new THREE.Mesh(g.wardenCrusGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true
      );
      crus.rotation.x = -2.55;
      knee.add(crus);

      const ankle = new THREE.Group();
      ankle.position.set(0, -0.3, -0.2);
      knee.add(ankle);

      // Heavy Siege Hoof-Block (`y = -0.24..0.02` -> sole planted flush on `y = 0.000m`!)
      const hoofBlock = regFlash(
        new THREE.Mesh(g.wardenHoofBlockGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true,
        true
      );
      ankle.add(hoofBlock);

      for (const cx of [-0.075, 0.075]) {
        const frontClaw = regFlash(
          new THREE.Mesh(g.wardenHoofClawGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat,
          true
        );
        frontClaw.position.set(cx, -0.19, 0.21);
        frontClaw.rotation.x = 1.62;
        ankle.add(frontClaw);
      }

      const rearDewClaw = regFlash(
        new THREE.Mesh(g.wardenHoofClawGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat
      );
      rearDewClaw.scale.setScalar(0.76);
      rearDewClaw.position.set(0, -0.18, -0.11);
      rearDewClaw.rotation.x = -1.62;
      ankle.add(rearDewClaw);

      return { hip, knee, ankle, side };
    };
    legL = buildWardenLeg(-1);
    legR = buildWardenLeg(1);
  } else {
    // 4. NEST — Writhing Abyssal Xenomorph Brood-Maw (`radius ~1.45m`, planted on `y = 0.0`)
    hpY = 2.48;
    hpBarWidth = 1.58;
    impactHeight = 0.95;

    nestCoreMat = charMats.xenoBioGlowMat.clone();
    disposables.push(nestCoreMat);

    // Volcanic basal crater mound (`y = 0.0..0.36`, `r = 1.46m`)
    const magmaMound = regFlash(
      new THREE.Mesh(g.nestMagmaMoundGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      false,
      true
    );
    bodyGroup.add(magmaMound);

    const throatPool = regFlash(
      new THREE.Mesh(g.nestThroatPoolGeo, charMats.xenoBioGlowMat),
      charMats.xenoBioGlowMat,
      false,
      true
    );
    bodyGroup.add(throatPool);

    // 8 Radial obsidian tectonic root-buttresses anchoring the crater skirt flat on `y = 0.0` with alternating sizes
    const buttressScales: ReadonlyArray<readonly [number, number, number]> = [
      [1.14, 1.08, 1.12],
      [0.86, 0.84, 0.92],
      [1.1, 1.04, 1.08],
      [0.88, 0.86, 0.94],
      [1.16, 1.1, 1.14],
      [0.84, 0.82, 0.9],
      [1.08, 1.02, 1.06],
      [0.9, 0.88, 0.95],
    ];
    for (let r = 0; r < 8; r++) {
      const ra = (r / 8) * Math.PI * 2 + 0.39;
      const [bsx, bsy, bsz] = buttressScales[r];
      const radDist = r % 2 === 0 ? 1.42 : 1.34;
      const buttress = regFlash(
        new THREE.Mesh(g.nestRootButtressGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true,
        true
      );
      buttress.scale.set(bsx, bsy, bsz);
      buttress.position.set(
        Math.cos(ra) * radDist,
        0.0,
        Math.sin(ra) * radDist
      );
      buttress.rotation.y = Math.atan2(Math.cos(ra), Math.sin(ra));
      bodyGroup.add(buttress);
    }

    // 6 Towering Flared-Open Chitin Calyx Petals / Tusks (`height ~1.80m..2.10m`, `~22°..32°` outward splay)
    calyxPetals = [];
    const petalHeightScales = [0.98, 0.86, 1.02, 0.87, 1.0, 0.91];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.24;
      const hScale = petalHeightScales[i];

      // Static radial socket so local `-Z` points inward toward maw center and `+Z` points outward
      const mount = new THREE.Group();
      mount.position.set(Math.cos(a) * 0.68, 0.22, Math.sin(a) * 0.68);
      mount.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
      mount.scale.set(0.95 + (i % 2) * 0.08, hScale, 0.95 + (i % 2) * 0.08);
      bodyGroup.add(mount);

      // Articulated petal hinge flared majestically open (`0.47 rad ≈ 27°`, breathing `~22°..32°`)
      const petalHinge = new THREE.Group();
      petalHinge.rotation.x = 0.47;
      mount.add(petalHinge);

      const outerShell = regFlash(
        new THREE.Mesh(g.nestPetalOuterGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat,
        true,
        true
      );
      petalHinge.add(outerShell);

      const innerMembrane = regFlash(
        new THREE.Mesh(g.nestPetalInnerMembraneGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat
      );
      petalHinge.add(innerMembrane);

      // Curved `'xeno_bone_horn'` abyssal tusk seated cleanly inside the `y = 0.88, oz = -0.085` petal collar
      const tusk = regFlash(
        new THREE.Mesh(g.nestAbyssalTuskGeo, charMats.xenoBioGlowMat),
        charMats.xenoBioGlowMat,
        true
      );
      tusk.position.set(0, 0.83, -0.082);
      tusk.rotation.x = -0.065;
      petalHinge.add(tusk);

      for (const sx of [-1, 1] as const) {
        const sideBarb = regFlash(
          new THREE.Mesh(g.nestPetalSideBarbGeo, charMats.xenoBioGlowMat),
          charMats.xenoBioGlowMat
        );
        sideBarb.position.set(sx * 0.165, 0.56, -0.035);
        sideBarb.rotation.set(0.2, 0, sx * -0.45, 'XYZ');
        petalHinge.add(sideBarb);
      }

      calyxPetals.push(petalHinge);
    }

    // 4 Fleshy obsidian umbilical cords suspending the central brood-heart
    for (let u = 0; u < 4; u++) {
      const ua = (u / 4) * Math.PI * 2 + 0.38;
      const cord = regFlash(
        new THREE.Mesh(g.nestUmbilicalCordGeo, charMats.xenoChitinMat),
        charMats.xenoChitinMat
      );
      cord.position.set(Math.cos(ua) * 0.52, 0.24, Math.sin(ua) * 0.52);
      cord.rotation.set(0.72, Math.atan2(-Math.cos(ua), -Math.sin(ua)), 0, 'YXZ');
      bodyGroup.add(cord);
    }

    // Pulsing central sculpted `'xeno_molten_thorax'` brood-heart egg-sac (`y ≈ 0.74, radius ≈ 0.38m`)
    nestCoreMesh = regFlash(
      new THREE.Mesh(g.nestBroodHeartSacGeo, nestCoreMat),
      nestCoreMat,
      true
    );
    nestCoreMesh.position.set(0, 0.74, 0);
    nestCoreMesh.scale.set(0.96, 1.06, 0.96);
    bodyGroup.add(nestCoreMesh);

    // 6 Drifting bioluminescent crimson spore motes
    nestSpores = [];
    for (let s = 0; s < 6; s++) {
      const spore = new THREE.Mesh(g.nestSporeMoteGeo, charMats.xenoBioGlowMat);
      spore.position.set(0, 0.5, 0);
      spore.scale.setScalar(0.08);
      bodyGroup.add(spore);
      nestSpores.push(spore);
    }
  }

  // Clean angled HP bar above head height (child of `root` so camera pitch stays crisp at all yaws)
  const hpGroup = new THREE.Group();
  hpGroup.position.set(0, hpY, 0);
  hpGroup.rotation.x = -0.92;
  hpGroup.visible = false;

  const hpBorder = new THREE.Mesh(g.hpUnitBoxGeo, g.hpBorderMat);
  hpBorder.scale.set(hpBarWidth + 0.08, 0.15, 0.024);
  hpGroup.add(hpBorder);

  const hpTrack = new THREE.Mesh(g.hpUnitBoxGeo, g.hpTrackMat);
  hpTrack.scale.set(hpBarWidth + 0.02, 0.1, 0.028);
  hpTrack.position.z = 0.004;
  hpGroup.add(hpTrack);

  const hpFill = new THREE.Mesh(g.hpUnitBoxGeo, g.hpFillMat);
  hpFill.scale.set(hpBarWidth, 0.095, 0.032);
  hpFill.position.z = 0.01;
  hpGroup.add(hpFill);

  const hpHighlight = new THREE.Mesh(g.hpUnitBoxGeo, g.hpHighlightMat);
  hpHighlight.scale.set(hpBarWidth, 0.026, 0.036);
  hpHighlight.position.set(0, 0.028, 0.014);
  hpGroup.add(hpHighlight);

  root.add(hpGroup);

  return {
    id: e.id,
    kind: e.kind,
    root,
    bodyGroup,
    flashMeshes,
    hpGroup,
    hpFill,
    hpHighlight,
    hpBarWidth,
    lastHp: e.hp,
    hitFlashTimer: 0,
    isFlashing: false,
    smoothX: e.x,
    smoothY: 0,
    smoothZ: e.z,
    smoothYaw: 0,
    targetYaw: 0,
    snapX: e.x,
    snapZ: e.z,
    gaitPhase: (e.id % 7) * 0.91,
    initialized: false,
    disposables,
    impactHeight,

    miteThorax,
    miteAbdomen,
    miteLegs,
    mandibleL,
    mandibleR,

    stalkerPelvis,
    stalkerChest,
    stalkerHead,
    stalkerJaw,
    scytheArmL,
    scytheArmR,
    hindLegL,
    hindLegR,
    foreLegL,
    foreLegR,
    tailSegments,

    wardenPelvis,
    wardenTorso,
    wardenHead,
    legL,
    legR,
    armL,
    armR,
    wardenShieldL,
    wardenShieldR,
    wardenHeart,
    wardenRingA,
    wardenRingB,

    calyxPetals,
    nestCoreMesh,
    nestCoreMat,
    nestSpores,
  };
}

export function updateCorruptionVisualPose(
  vis: CorruptionVisualInstance,
  e: EnemyEntity,
  stepDist: number,
  turnRate: number,
  elapsedSec: number,
  dt: number
): void {
  const safeDt = Math.max(0.0001, Math.min(0.1, dt));

  if (e.kind === 'nest') {
    const spawnSurge =
      e.cooldown > 5.5 && e.cooldown <= 6.7
        ? THREE.MathUtils.clamp((e.cooldown - 5.5) * 0.16, 0, 0.18)
        : 0;
    const beatRaw = Math.max(0, Math.sin(elapsedSec * 3.8 + e.id * 0.9));
    const beatEcho = Math.max(0, Math.sin(elapsedSec * 3.8 + e.id * 0.9 - 0.55));
    const heartPulse =
      1 + Math.pow(beatRaw, 3) * 0.18 + Math.pow(beatEcho, 4) * 0.09 + spawnSurge;

    if (vis.nestCoreMesh) {
      vis.nestCoreMesh.scale.set(
        0.96 * heartPulse,
        1.06 * heartPulse,
        0.96 * heartPulse
      );
      vis.nestCoreMesh.position.y =
        0.74 + Math.sin(elapsedSec * 1.9 + e.id) * 0.035;
      vis.nestCoreMesh.rotation.y = elapsedSec * 0.42 + e.id;
    }

    if (vis.nestCoreMat) {
      vis.nestCoreMat.emissiveIntensity =
        1.2 + Math.pow(beatRaw, 2) * 0.45 + spawnSurge * 1.4;
    }

    // 6 Calyx petals stand flared open (`0.47 rad ≈ 27°`) and breathe `±0.085 rad` (`~22°..32°` outward splay)
    if (vis.calyxPetals) {
      for (let i = 0; i < vis.calyxPetals.length; i++) {
        const breathe =
          Math.sin(elapsedSec * 1.95 + i * 0.82 + e.id * 0.7) * 0.085;
        vis.calyxPetals[i].rotation.x = 0.47 + breathe + spawnSurge * 1.1;
      }
    }

    // 6 Drifting bioluminescent crimson spore motes rising out of the maw
    if (vis.nestSpores) {
      for (let s = 0; s < vis.nestSpores.length; s++) {
        const spore = vis.nestSpores[s];
        const cycle = (elapsedSec * 0.36 + s * (1 / 6) + e.id * 0.17) % 1;
        const orbitA = elapsedSec * 1.15 + s * ((Math.PI * 2) / 6) + cycle * 1.1;
        const rad = 0.24 + Math.sin(cycle * Math.PI) * 0.44;
        spore.position.set(
          Math.cos(orbitA) * rad,
          0.44 + cycle * 1.78,
          Math.sin(orbitA) * rad
        );
        const sporeScale = Math.sin(cycle * Math.PI) * 0.115;
        spore.scale.setScalar(Math.max(0.012, sporeScale));
        spore.rotation.set(elapsedSec * 2.2 + s, orbitA, elapsedSec * 1.4);
      }
    }
    return;
  }

  // Mobile Raiders (`mite`, `stalker`, `warden`)
  vis.bodyGroup.rotation.y = vis.smoothYaw;
  const moveSpeed = stepDist / safeDt;
  const moveBlend = THREE.MathUtils.clamp(
    moveSpeed / Math.max(0.8, e.speed * 0.72),
    0,
    1
  );
  const attackPulse =
    e.cooldown > 0.65 && e.cooldown <= 1.1
      ? THREE.MathUtils.clamp(
          Math.max(0, Math.sin(((e.cooldown - 0.65) / 0.45) * Math.PI)),
          0,
          1
        )
      : 0;

  if (e.kind === 'mite') {
    vis.gaitPhase += Math.max(stepDist * 7.5, safeDt * 3.2);
    const gait = vis.gaitPhase * 2.1;

    const bankZ = THREE.MathUtils.clamp(-turnRate * 0.025, -0.1, 0.1);
    vis.bodyGroup.rotation.z = bankZ;

    if (vis.miteThorax) {
      const skitterBob = Math.abs(Math.sin(gait)) * 0.026 * (0.25 + 0.75 * moveBlend);
      vis.miteThorax.position.y = 0.23 + skitterBob;
      vis.miteThorax.position.z = attackPulse * 0.07;
      vis.miteThorax.rotation.x =
        Math.sin(gait * 2) * 0.035 * moveBlend - attackPulse * 0.12;
    }

    if (vis.miteAbdomen) {
      const sacPulse = 1 + Math.sin(elapsedSec * 6.4 + e.id) * 0.065;
      vis.miteAbdomen.scale.set(sacPulse, sacPulse * 1.03, 1 / Math.sqrt(sacPulse));
    }

    // Crisp alternating tripod gait (`leg.hip` yaw + radial lift + knee flex, grounded at `y = 0.0`!)
    if (vis.miteLegs) {
      const amp = 0.22 + 0.78 * moveBlend;
      for (const leg of vis.miteLegs) {
        const phase = gait + (leg.tripodGroup === 0 ? 0 : Math.PI);
        const stride = Math.sin(phase) * 0.34 * amp;
        const lift = Math.max(0, Math.cos(phase)) * amp;
        leg.hip.rotation.y =
          leg.side * (Math.PI * 0.5 - leg.pairAngle - stride);
        leg.hip.rotation.x = -lift * 0.32;
        leg.knee.rotation.x = -lift * 0.24;
      }
    }

    if (vis.mandibleL && vis.mandibleR) {
      const snap =
        Math.sin(elapsedSec * 12.5 + e.id) * 0.18 + attackPulse * 0.36;
      vis.mandibleL.rotation.y = 0.2 - snap;
      vis.mandibleR.rotation.y = -0.2 + snap;
    }
  } else if (e.kind === 'stalker') {
    vis.gaitPhase += Math.max(stepDist * 4.8, safeDt * 2.4);
    const gait = vis.gaitPhase * 1.75;

    const bankZ = THREE.MathUtils.clamp(-turnRate * 0.048, -0.24, 0.24);
    vis.bodyGroup.rotation.z = bankZ;

    if (vis.stalkerPelvis) {
      const boundBob =
        Math.sin(gait * 2) * 0.032 * moveBlend +
        Math.sin(elapsedSec * 3.6 + e.id) * 0.012 * (1 - moveBlend);
      vis.stalkerPelvis.position.y = 0.58 + boundBob;
      vis.stalkerPelvis.position.z = -0.06 + attackPulse * 0.1;
      vis.stalkerPelvis.rotation.x =
        0.06 * moveBlend + Math.cos(gait * 2) * 0.035 * moveBlend + attackPulse * 0.12;
    }

    if (vis.stalkerChest) {
      vis.stalkerChest.rotation.x =
        Math.sin(elapsedSec * 4.2 + e.id) * 0.04 + moveBlend * 0.08;
      vis.stalkerChest.rotation.y =
        Math.sin(gait) * 0.08 * moveBlend + THREE.MathUtils.clamp(turnRate * 0.03, -0.18, 0.18);
    }

    if (vis.stalkerHead) {
      vis.stalkerHead.rotation.x =
        -0.06 * moveBlend - attackPulse * 0.18 + Math.sin(elapsedSec * 5.1 + e.id) * 0.03;
      vis.stalkerHead.rotation.y = THREE.MathUtils.clamp(turnRate * 0.045, -0.25, 0.25);
    }

    if (vis.stalkerJaw) {
      const hiss =
        0.14 +
        Math.max(0, Math.sin(elapsedSec * 7.5 + e.id * 1.3)) * 0.18 +
        attackPulse * 0.34;
      vis.stalkerJaw.rotation.x = hiss;
    }

    // Twin Raptorial Scythe Forelimbs: coiled forward & upward in praying-mantis strike-ready posture, slashing down on attack!
    const poseScythe = (limb: StalkerScytheLimb | undefined, phaseOffset: number): void => {
      if (!limb) return;
      const prowlWave = Math.sin(gait + phaseOffset + e.id * 0.4);
      const sway = prowlWave * (0.09 + 0.18 * moveBlend);
      limb.shoulder.rotation.x =
        -0.12 - 0.1 * moveBlend + sway * 0.35 + attackPulse * 0.48;
      limb.shoulder.rotation.y = limb.side * (-0.1 + prowlWave * 0.1);
      limb.elbow.rotation.x = -0.06 + sway * 0.28 + attackPulse * 0.36;
      limb.wrist.rotation.x = sway * 0.32 + attackPulse * 0.52;
    };
    poseScythe(vis.scytheArmL, 0);
    poseScythe(vis.scytheArmR, Math.PI);

    // Digitigrade Hind Legs + Diagonal Fore-Claws anchored cleanly on `y = 0.0`
    const poseHindLeg = (leg: StalkerHindLimb | undefined, phaseOffset: number): void => {
      if (!leg) return;
      const p = gait + phaseOffset;
      const amp = 0.15 + 0.85 * moveBlend;
      const stride = Math.cos(p) * 0.32 * amp;
      const swing = Math.max(0, Math.sin(p)) * amp;
      leg.hip.rotation.x = stride - swing * 0.34;
      leg.knee.rotation.x = swing * 0.56;
      leg.ankle.rotation.x = -stride - swing * 0.22;
    };
    poseHindLeg(vis.hindLegL, 0);
    poseHindLeg(vis.hindLegR, Math.PI);

    const poseForeLeg = (leg: StalkerForeLimb | undefined, phaseOffset: number): void => {
      if (!leg) return;
      const p = gait + phaseOffset;
      const amp = 0.15 + 0.85 * moveBlend;
      const stride = Math.cos(p) * 0.26 * amp;
      const swing = Math.max(0, Math.sin(p)) * amp;
      leg.hip.rotation.y = leg.side * (Math.PI * 0.5 - 0.36 - stride);
      leg.hip.rotation.x = -swing * 0.26;
      leg.knee.rotation.x = -swing * 0.2;
    };
    poseForeLeg(vis.foreLegL, Math.PI);
    poseForeLeg(vis.foreLegR, 0);

    // 5-Segment Articulated Whipping Scorpion Tail: arches +0.55m over back, whips & strikes cleanly behind skull!
    if (vis.tailSegments) {
      const baseArchPitches = [-1.06, 0.45, 0.49, 0.5, 0.5];
      for (let t = 0; t < vis.tailSegments.length; t++) {
        const seg = vis.tailSegments[t];
        const whipYaw =
          Math.sin(elapsedSec * 5.8 + e.id - t * 0.62) * (0.12 + t * 0.03);
        const strikePitch =
          Math.cos(elapsedSec * 4.6 + e.id - t * 0.48) * 0.055 +
          attackPulse * (0.06 + t * 0.035);
        seg.rotation.x = baseArchPitches[t] + strikePitch;
        seg.rotation.z = whipYaw;
      }
    }
  } else if (e.kind === 'warden') {
    vis.gaitPhase += Math.max(stepDist * 2.9, safeDt * 1.4);
    const stompPhase = vis.gaitPhase * 1.45;

    const stompSin = Math.sin(stompPhase);
    const swingL = Math.max(0, stompSin) * moveBlend;
    const swingR = Math.max(0, -stompSin) * moveBlend;
    const strideL = Math.cos(stompPhase) * 0.26 * moveBlend;
    const strideR = -strideL;

    // Heavy bipedal stomp & menacing idle breathing crouch (both hooves grounded at `y = 0.000m`!)
    const idleBreathe =
      (Math.sin(elapsedSec * 2.4 + e.id) * 0.5 + 0.5) * 0.032 * (1 - moveBlend);
    const stompImpact = Math.pow(Math.abs(Math.cos(stompPhase)), 3) * 0.042 * moveBlend;

    if (vis.wardenPelvis) {
      vis.wardenPelvis.position.y = 0.92 - idleBreathe - stompImpact;
      vis.wardenPelvis.position.z = -0.04 + attackPulse * 0.12;
      vis.wardenPelvis.rotation.z = stompSin * 0.048 * moveBlend;
    }

    if (vis.wardenTorso) {
      vis.wardenTorso.rotation.x =
        0.05 * (1 - moveBlend) +
        Math.sin(elapsedSec * 2.4 + e.id) * 0.025 +
        0.09 * moveBlend +
        attackPulse * 0.16;
      vis.wardenTorso.rotation.y =
        -stompSin * 0.065 * moveBlend +
        THREE.MathUtils.clamp(turnRate * 0.03, -0.14, 0.14);
    }

    if (vis.wardenHead) {
      vis.wardenHead.rotation.x =
        -0.06 + Math.sin(elapsedSec * 3.1 + e.id) * 0.035 - attackPulse * 0.14;
      vis.wardenHead.rotation.y = THREE.MathUtils.clamp(turnRate * 0.05, -0.22, 0.22);
    }

    // Towering Digitigrade Pillar Legs (`y = 0.0` grounded at stance, earth-shaking stomp lift on swing!)
    if (vis.legL) {
      vis.legL.hip.position.y = 0.92 + swingL * 0.15;
      vis.legL.hip.rotation.x = strideL - swingL * 0.24;
      vis.legL.knee.rotation.x = swingL * 0.38;
      vis.legL.ankle.rotation.x = -strideL - swingL * 0.14;
    }
    if (vis.legR) {
      vis.legR.hip.position.y = 0.92 + swingR * 0.15;
      vis.legR.hip.rotation.x = strideR - swingR * 0.24;
      vis.legR.knee.rotation.x = swingR * 0.38;
      vis.legR.ankle.rotation.x = -strideR - swingR * 0.14;
    }

    // Gorilla-scale siege arms & interlocking Aegis Bulwark Shields (cleanly outside containment rings!)
    if (vis.armL && vis.armR) {
      const guardBreath = Math.sin(elapsedSec * 2.8 + e.id) * 0.045;
      const armSwing = stompSin * 0.11 * moveBlend;
      vis.armL.shoulder.rotation.x = -armSwing + guardBreath - attackPulse * 0.22;
      vis.armR.shoulder.rotation.x = armSwing - guardBreath - attackPulse * 0.22;
      vis.armL.elbow.rotation.x = -attackPulse * 0.18;
      vis.armR.elbow.rotation.x = -attackPulse * 0.18;
    }

    // Spinning Molten Brood-Heart inside recessed furnace ribcage
    if (vis.wardenHeart) {
      const heartPulse = 1 + Math.sin(elapsedSec * 6.4 + e.id) * 0.13;
      vis.wardenHeart.scale.setScalar(heartPulse);
      vis.wardenHeart.rotation.y = elapsedSec * 1.85 + e.id;
      vis.wardenHeart.rotation.z = Math.sin(elapsedSec * 2.3 + e.id) * 0.18;
    }

    // Two X-Crossed 3D Gyroscopic Crimson Containment Gimbals (`±0.44 rad` crossed inclinations, counter-spinning in-plane)
    if (vis.wardenRingA) {
      vis.wardenRingA.rotation.set(
        0.24 + Math.sin(elapsedSec * 1.5 + e.id) * 0.08,
        elapsedSec * 1.3 + e.id,
        0.44 + Math.cos(elapsedSec * 1.2 + e.id) * 0.06,
        'ZXY'
      );
    }
    if (vis.wardenRingB) {
      vis.wardenRingB.rotation.set(
        -0.22 - Math.sin(elapsedSec * 1.7 + e.id) * 0.08,
        -elapsedSec * 1.05 - e.id * 0.7,
        -0.44 - Math.cos(elapsedSec * 1.4 + e.id) * 0.06,
        'ZXY'
      );
    }
  }
}
