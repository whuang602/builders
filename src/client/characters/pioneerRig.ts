import * as THREE from 'three';
import type { PlayerEntity } from '../../shared/types.ts';
import {
  createCharUvBox,
  createClothPanelGeometry,
  createCurvedVisorGeometry,
  createSculptedLoftGeometry,
  createSquadDyedClothMaterial,
  createTaperedClawOrHornGeometry,
  remapGeometryToCharCell,
} from '../characterAtlas.ts';
import type { CharacterMaterialSet } from '../characterAtlas.ts';

export type PioneerArchetypeIndex = 0 | 1 | 2 | 3;

export interface TwoSegmentClothChain {
  root: THREE.Group;
  lower: THREE.Group;
}

export interface PioneerIkArm {
  /** Base shoulder offset in `spineGroup` local space */
  shoulderLocal: THREE.Vector3;
  /** World-in-bodyRig resolved shoulder position */
  shoulder: THREE.Vector3;
  upperMesh: THREE.Mesh;
  elbowJoint: THREE.Mesh;
  forearmMesh: THREE.Mesh;
  gauntletCuffMesh: THREE.Mesh;
  handMesh: THREE.Mesh;
}

export interface PioneerRigInstance {
  archetypeIndex: PioneerArchetypeIndex;
  bodyRig: THREE.Group;
  pelvisGroup: THREE.Group;
  spineGroup: THREE.Group;
  headGroup: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  ankleL: THREE.Group;
  ankleR: THREE.Group;
  armL: PioneerIkArm;
  armR: PioneerIkArm;
  coatTailL: TwoSegmentClothChain;
  coatTailR: TwoSegmentClothChain;
  coatCenterTabard: TwoSegmentClothChain;
  scarfTailL: TwoSegmentClothChain;
  scarfTailR: TwoSegmentClothChain;
  rangerCape: TwoSegmentClothChain | null;
  harnessGroup: THREE.Group;
  bootThrusters: THREE.Mesh[];
  bootSoleJets: THREE.Mesh[];
  carbineGroup: THREE.Group;
  carbineTip: THREE.Mesh;
  arcUpgradeGroup: THREE.Group;
  disposables: THREE.Material[];

  // Internal spring-physics & procedural animation state
  coatBend: number;
  coatBendVel: number;
  coatFlare: number;
  coatFlareVel: number;
  scarfWave: number;
  scarfPitch: number;
  scarfPitchVel: number;
  idleLookYaw: number;
  idleLookPitch: number;
  idleLookPhase: number;
}

interface SharedPioneerGeometries {
  // Legs & Boots
  thighGeo: THREE.BufferGeometry;
  thighStrapGeo: THREE.BufferGeometry;
  thighHolsterGeo: THREE.BufferGeometry;
  kneeGuardGeo: THREE.BufferGeometry;
  shinGreaveGeo: THREE.BufferGeometry;
  ankleCollarGeo: THREE.BufferGeometry;
  bootUpperGeo: THREE.BufferGeometry;
  bootToeCapGeo: THREE.BufferGeometry;
  bootForeSoleGeo: THREE.BufferGeometry;
  bootHeelBlockGeo: THREE.BufferGeometry;
  bootHeelHousingGeo: THREE.BufferGeometry;
  bootThrusterVentGeo: THREE.BufferGeometry;
  bootSoleNozzleGeo: THREE.BufferGeometry;
  bootSoleJetGeo: THREE.BufferGeometry;

  // Pelvis, Belt, Pouches & Torso
  pelvisGeo: THREE.BufferGeometry;
  beltRingGeo: THREE.BufferGeometry;
  beltBuckleGeo: THREE.BufferGeometry;
  satchelLargeGeo: THREE.BufferGeometry;
  satchelCompactGeo: THREE.BufferGeometry;
  canteenBodyGeo: THREE.BufferGeometry;
  canteenCapGeo: THREE.BufferGeometry;
  coatHipFlapGeo: THREE.BufferGeometry;
  torsoGeo: THREE.BufferGeometry;
  neckGeo: THREE.BufferGeometry;
  chestCuirassGeo: THREE.BufferGeometry;
  backPlateGeo: THREE.BufferGeometry;
  coatCollarOuterGeo: THREE.BufferGeometry;
  coatCollarInnerGeo: THREE.BufferGeometry;
  coatShoulderLapelGeo: THREE.BufferGeometry;
  coatChestLapelGeo: THREE.BufferGeometry;

  // Expedition Field Pack & Zipline Harness
  packMainGeo: THREE.BufferGeometry;
  packTopFlapGeo: THREE.BufferGeometry;
  packBedrollGeo: THREE.BufferGeometry;
  packStrapGeo: THREE.BufferGeometry;
  aetherVialCoreGeo: THREE.BufferGeometry;
  aetherVialCapGeo: THREE.BufferGeometry;
  winchDrumGeo: THREE.BufferGeometry;
  winchClevisGeo: THREE.BufferGeometry;
  winchPipGeo: THREE.BufferGeometry;

  // Multi-segment Trenchcoat Tails & Scarf
  coatTailUpperGeo: THREE.BufferGeometry;
  coatTailLowerGeo: THREE.BufferGeometry;
  tabardUpperGeo: THREE.BufferGeometry;
  tabardLowerGeo: THREE.BufferGeometry;
  scarfUpperGeo: THREE.BufferGeometry;
  scarfLowerGeo: THREE.BufferGeometry;
  frontSashGeo: THREE.BufferGeometry;

  // Sculpted Helmet & Curved HUD Visor
  helmetShellGeo: THREE.BufferGeometry;
  helmetJawGeo: THREE.BufferGeometry;
  visorHudGeo: THREE.BufferGeometry;
  earCommPodGeo: THREE.BufferGeometry;
  earCommCapGeo: THREE.BufferGeometry;

  // 4 Specialist Archetype Bespoke Silhouettes
  vanguardEarFinGeo: THREE.BufferGeometry;
  vanguardFinTrimGeo: THREE.BufferGeometry;
  vanguardBrowChevronGeo: THREE.BufferGeometry;

  rangerHoodDomeGeo: THREE.BufferGeometry;
  rangerHoodBrowArchGeo: THREE.BufferGeometry;
  rangerHoodSquadTrimGeo: THREE.BufferGeometry;
  rangerHoodInnerRimGeo: THREE.BufferGeometry;
  rangerCheekTrimGeo: THREE.BufferGeometry;
  rangerHoodTailGeo: THREE.BufferGeometry;
  rangerMantleShoulderGeo: THREE.BufferGeometry;
  rangerMantleBridgeGeo: THREE.BufferGeometry;
  rangerCapeUpperGeo: THREE.BufferGeometry;
  rangerCapeLowerGeo: THREE.BufferGeometry;

  heavyPauldronMainGeo: THREE.BufferGeometry;
  heavyPauldronRimGeo: THREE.BufferGeometry;
  heavyAntennaMastGeo: THREE.BufferGeometry;
  heavyAntennaTipGeo: THREE.BufferGeometry;
  heavyAuxCoreGeo: THREE.BufferGeometry;
  heavyRangefinderBodyGeo: THREE.BufferGeometry;
  heavyRangefinderLensGeo: THREE.BufferGeometry;

  reconCrestBladeGeo: THREE.BufferGeometry;
  reconCrestTrimGeo: THREE.BufferGeometry;
  reconWingletGeo: THREE.BufferGeometry;
  reconWingletGlowGeo: THREE.BufferGeometry;

  // IK Arms & Arc-Carbine Mk.IV
  upperArmGeo: THREE.BufferGeometry;
  elbowPadGeo: THREE.BufferGeometry;
  forearmGeo: THREE.BufferGeometry;
  gauntletCuffGeo: THREE.BufferGeometry;
  glovedHandGeo: THREE.BufferGeometry;

  carbineReceiverGeo: THREE.BufferGeometry;
  carbineStockGeo: THREE.BufferGeometry;
  carbinePistolGripGeo: THREE.BufferGeometry;
  carbineHandguardGeo: THREE.BufferGeometry;
  carbineForegripGeo: THREE.BufferGeometry;
  carbineSightHoodGeo: THREE.BufferGeometry;
  carbineSightLensGeo: THREE.BufferGeometry;
  carbineRailProngGeo: THREE.BufferGeometry;
  carbineMuzzleTipGeo: THREE.BufferGeometry;
  carbineOverdriveCoilGeo: THREE.BufferGeometry;
  carbineOverdriveRingGeo: THREE.BufferGeometry;
  carbineOverdriveRailGeo: THREE.BufferGeometry;

  // Shared non-disposable emissive cyan accent material for overdrive coils / beacons
  cyanAccentMat: THREE.MeshStandardMaterial;
}

let sharedPioneerGeos: SharedPioneerGeometries | null = null;

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const SCRATCH_DIR = new THREE.Vector3();
const SCRATCH_ELBOW = new THREE.Vector3();
const SCRATCH_HAND_L = new THREE.Vector3();
const SCRATCH_HAND_R = new THREE.Vector3();
const SCRATCH_SHOULDER = new THREE.Vector3();
const SCRATCH_MID_A = new THREE.Vector3();
const SCRATCH_MID_B = new THREE.Vector3();

function getSharedPioneerGeometries(): SharedPioneerGeometries {
  if (sharedPioneerGeos) return sharedPioneerGeos;

  // 1. Anatomical Contoured Thigh (-0.40 knee .. +0.035 hip ball)
  const thighGeo = createSculptedLoftGeometry(
    -0.4,
    0.035,
    [
      { t: 0.0, rx: 0.058, rz: 0.062, oz: 0.004 },
      { t: 0.16, rx: 0.068, rz: 0.074, oz: 0.008 },
      { t: 0.48, rx: 0.084, rz: 0.09, oz: 0.01 },
      { t: 0.78, rx: 0.088, rz: 0.092, oz: -0.002 },
      { t: 0.92, rx: 0.078, rz: 0.082, oz: -0.004 },
      { t: 1.0, rx: 0.048, rz: 0.052, oz: -0.004 },
    ],
    12,
    'pioneer_undersuit_weave',
    'pioneer_undersuit_weave',
    2,
    true
  );

  const thighStrapGeo = createSculptedLoftGeometry(
    -0.022,
    0.022,
    [
      { t: 0.0, rx: 0.088, rz: 0.094, oz: 0.006 },
      { t: 1.0, rx: 0.09, rz: 0.095, oz: 0.006 },
    ],
    12,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    false
  );

  const thighHolsterGeo = createSculptedLoftGeometry(
    -0.075,
    0.075,
    [
      { t: 0.0, rx: 0.018, rz: 0.042 },
      { t: 0.25, rx: 0.025, rz: 0.054 },
      { t: 0.85, rx: 0.026, rz: 0.056 },
      { t: 1.0, rx: 0.018, rz: 0.046 },
    ],
    8,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const kneeGuardGeo = createSculptedLoftGeometry(
    -0.048,
    0.052,
    [
      { t: 0.0, rx: 0.046, rz: 0.028, oz: -0.006 },
      { t: 0.45, rx: 0.062, rz: 0.04, oz: 0.012 },
      { t: 0.82, rx: 0.056, rz: 0.036, oz: 0.006 },
      { t: 1.0, rx: 0.036, rz: 0.022, oz: -0.008 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  // Contoured Flare-Profile Lower Exo-Greave (-0.31 ankle .. +0.012 knee)
  const shinGreaveGeo = createSculptedLoftGeometry(
    -0.31,
    0.012,
    [
      { t: 0.0, rx: 0.055, rz: 0.062, oz: 0.004 },
      { t: 0.22, rx: 0.065, rz: 0.072, oz: 0.006 },
      { t: 0.58, rx: 0.077, rz: 0.085, oz: -0.009 },
      { t: 0.86, rx: 0.069, rz: 0.074, oz: 0.004 },
      { t: 1.0, rx: 0.048, rz: 0.052, oz: 0.0 },
    ],
    12,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const ankleCollarGeo = createSculptedLoftGeometry(
    -0.326,
    -0.286,
    [
      { t: 0.0, rx: 0.062, rz: 0.072, oz: 0.01 },
      { t: 0.5, rx: 0.066, rz: 0.076, oz: 0.008 },
      { t: 1.0, rx: 0.059, rz: 0.066, oz: 0.004 },
    ],
    10,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  // Sculpted 3D Expedition Boot (sole flush at y = -0.440 -> world 0.84 - 0.40 - 0.44 = 0.000!)
  const bootUpperGeo = createSculptedLoftGeometry(
    -0.414,
    -0.314,
    [
      { t: 0.0, rx: 0.062, rz: 0.108, oz: 0.036 },
      { t: 0.36, rx: 0.06, rz: 0.1, oz: 0.03 },
      { t: 0.72, rx: 0.057, rz: 0.078, oz: 0.014 },
      { t: 1.0, rx: 0.055, rz: 0.068, oz: 0.006 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const bootToeCapGeo = createSculptedLoftGeometry(
    -0.418,
    -0.358,
    [
      { t: 0.0, rx: 0.058, rz: 0.056, oz: 0.118 },
      { t: 0.55, rx: 0.055, rz: 0.052, oz: 0.112 },
      { t: 1.0, rx: 0.042, rz: 0.038, oz: 0.095 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  // Forefoot lugged sole + raised heel block with distinct arch gap (flush at y = 0.000 in stance!)
  const bootForeSoleGeo = createSculptedLoftGeometry(
    -0.43,
    -0.404,
    [
      { t: 0.0, rx: 0.064, rz: 0.082, oz: 0.092 },
      { t: 1.0, rx: 0.061, rz: 0.078, oz: 0.09 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const bootHeelBlockGeo = createSculptedLoftGeometry(
    -0.43,
    -0.396,
    [
      { t: 0.0, rx: 0.058, rz: 0.048, oz: -0.032 },
      { t: 1.0, rx: 0.056, rz: 0.046, oz: -0.03 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const bootHeelHousingGeo = createCharUvBox(0.088, 0.052, 0.048, 'pioneer_boot_greave');
  const bootThrusterVentGeo = createCharUvBox(0.068, 0.032, 0.032, 'pioneer_boot_greave');
  const bootSoleNozzleGeo = createCharUvBox(0.056, 0.016, 0.054, 'pioneer_boot_greave');
  const bootSoleJetGeo = new THREE.ConeGeometry(0.026, 0.1, 8);
  bootSoleJetGeo.rotateX(Math.PI);

  // 2. Pelvis, Expedition Leather Belt, Satchels & Canteen
  const pelvisGeo = createSculptedLoftGeometry(
    0.765,
    0.925,
    [
      { t: 0.0, rx: 0.105, rz: 0.085, oz: 0.0 },
      { t: 0.35, rx: 0.155, rz: 0.116, oz: 0.004 },
      { t: 0.72, rx: 0.158, rz: 0.118, oz: 0.004 },
      { t: 1.0, rx: 0.144, rz: 0.108, oz: 0.002 },
    ],
    12,
    'pioneer_undersuit_weave',
    'pioneer_undersuit_weave',
    2,
    true
  );

  const beltRingGeo = createSculptedLoftGeometry(
    0.845,
    0.905,
    [
      { t: 0.0, rx: 0.166, rz: 0.128, oz: 0.004 },
      { t: 0.5, rx: 0.17, rz: 0.132, oz: 0.005 },
      { t: 1.0, rx: 0.164, rz: 0.126, oz: 0.004 },
    ],
    14,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const beltBuckleGeo = createCharUvBox(0.074, 0.066, 0.032, 'pioneer_leather_gear');

  const satchelLargeGeo = createSculptedLoftGeometry(
    -0.068,
    0.068,
    [
      { t: 0.0, rx: 0.026, rz: 0.056 },
      { t: 0.25, rx: 0.034, rz: 0.066 },
      { t: 0.82, rx: 0.035, rz: 0.068 },
      { t: 1.0, rx: 0.026, rz: 0.058 },
    ],
    8,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const satchelCompactGeo = createSculptedLoftGeometry(
    -0.054,
    0.054,
    [
      { t: 0.0, rx: 0.024, rz: 0.044 },
      { t: 0.3, rx: 0.03, rz: 0.052 },
      { t: 0.85, rx: 0.03, rz: 0.052 },
      { t: 1.0, rx: 0.022, rz: 0.042 },
    ],
    8,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const canteenBodyGeo = createSculptedLoftGeometry(
    -0.068,
    0.058,
    [
      { t: 0.0, rx: 0.032, rz: 0.024 },
      { t: 0.2, rx: 0.044, rz: 0.032 },
      { t: 0.78, rx: 0.044, rz: 0.032 },
      { t: 1.0, rx: 0.02, rz: 0.018 },
    ],
    10,
    'pioneer_leather_gear',
    'pioneer_boot_greave',
    2,
    true
  );

  const canteenCapGeo = createSculptedLoftGeometry(
    0.056,
    0.082,
    [
      { t: 0.0, rx: 0.016, rz: 0.016 },
      { t: 1.0, rx: 0.014, rz: 0.014 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    1,
    true
  );

  const coatHipFlapGeo = createClothPanelGeometry(
    0.11,
    0.15,
    0.2,
    0.022,
    -0.018,
    4,
    'pioneer_coat_ivory'
  );

  // 3. Athletic V-Tapered Upper Torso (in spineGroup space, yLocal = 0 -> world y = 0.88)
  const torsoGeo = createSculptedLoftGeometry(
    -0.03,
    0.49,
    [
      { t: 0.0, rx: 0.142, rz: 0.108, oz: 0.002 },
      { t: 0.28, rx: 0.158, rz: 0.118, oz: 0.008 },
      { t: 0.62, rx: 0.194, rz: 0.136, oz: 0.014 },
      { t: 0.84, rx: 0.204, rz: 0.126, oz: 0.006 },
      { t: 0.95, rx: 0.128, rz: 0.096, oz: -0.004 },
      { t: 1.0, rx: 0.072, rz: 0.074, oz: -0.006 },
    ],
    14,
    'pioneer_undersuit_weave',
    'pioneer_undersuit_weave',
    2,
    true
  );

  const neckGeo = createSculptedLoftGeometry(
    0.47,
    0.585,
    [
      { t: 0.0, rx: 0.068, rz: 0.07, oz: -0.005 },
      { t: 0.55, rx: 0.058, rz: 0.06, oz: -0.002 },
      { t: 1.0, rx: 0.062, rz: 0.064, oz: 0.0 },
    ],
    10,
    'pioneer_undersuit_weave',
    'pioneer_undersuit_weave',
    2,
    true
  );

  // Doubly-curved 3D Chest Cuirass ('pioneer_chest_rig' -> leather baldric + glowing cyan emblem!)
  const chestCuirassGeo = createCurvedVisorGeometry(
    0.355,
    0.415,
    0.21,
    1.36,
    0.026,
    14,
    12,
    'pioneer_chest_rig'
  );

  const backPlateGeo = createCurvedVisorGeometry(
    0.31,
    0.36,
    0.19,
    1.18,
    0.02,
    10,
    8,
    'pioneer_coat_ivory'
  );

  // Upturned Trenchcoat Storm Collar (outer charcoal twill + inner squad-dyed lining)
  const coatCollarOuterGeo = createCurvedVisorGeometry(
    0.27,
    0.135,
    0.145,
    2.25,
    -0.012,
    14,
    6,
    'pioneer_hood_cowl'
  );

  const coatCollarInnerGeo = createCurvedVisorGeometry(
    0.252,
    0.126,
    0.136,
    2.18,
    -0.01,
    14,
    6,
    'squad_cloth_banner'
  );

  const coatShoulderLapelGeo = createCurvedVisorGeometry(
    0.155,
    0.115,
    0.11,
    1.35,
    0.018,
    8,
    6,
    'pioneer_coat_ivory'
  );

  const coatChestLapelGeo = createClothPanelGeometry(
    0.068,
    0.095,
    0.24,
    0.018,
    0.012,
    4,
    'pioneer_coat_ivory'
  );

  // 4. Compact High-Detail Expedition Field Pack + Bedroll + Glowing Cyan Aether Vial + Winch
  const packMainGeo = createSculptedLoftGeometry(
    0.1,
    0.39,
    [
      { t: 0.0, rx: 0.108, rz: 0.058 },
      { t: 0.2, rx: 0.124, rz: 0.068 },
      { t: 0.82, rx: 0.126, rz: 0.07 },
      { t: 1.0, rx: 0.11, rz: 0.056 },
    ],
    10,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const packTopFlapGeo = createSculptedLoftGeometry(
    0.33,
    0.415,
    [
      { t: 0.0, rx: 0.128, rz: 0.072 },
      { t: 0.7, rx: 0.124, rz: 0.068 },
      { t: 1.0, rx: 0.098, rz: 0.05 },
    ],
    10,
    'pioneer_coat_ivory',
    'pioneer_coat_ivory',
    2,
    true
  );

  const packBedrollGeo = createSculptedLoftGeometry(
    -0.135,
    0.135,
    [
      { t: 0.0, rx: 0.044, rz: 0.044 },
      { t: 0.15, rx: 0.048, rz: 0.048 },
      { t: 0.85, rx: 0.048, rz: 0.048 },
      { t: 1.0, rx: 0.044, rz: 0.044 },
    ],
    10,
    'pioneer_coat_ivory',
    'pioneer_leather_gear',
    2,
    true
  );
  packBedrollGeo.rotateZ(Math.PI * 0.5);

  const packStrapGeo = createCharUvBox(0.026, 0.105, 0.105, 'pioneer_leather_gear');

  const aetherVialCoreGeo = remapGeometryToCharCell(
    new THREE.CylinderGeometry(0.022, 0.022, 0.13, 10),
    'carbine_weapon_housing',
    false
  );
  const aetherVialCapGeo = createSculptedLoftGeometry(
    -0.014,
    0.014,
    [
      { t: 0.0, rx: 0.026, rz: 0.026 },
      { t: 1.0, rx: 0.026, rz: 0.026 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    1,
    true
  );

  const winchDrumGeo = createSculptedLoftGeometry(
    -0.036,
    0.036,
    [
      { t: 0.0, rx: 0.048, rz: 0.048 },
      { t: 1.0, rx: 0.048, rz: 0.048 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );
  winchDrumGeo.rotateX(Math.PI * 0.5);

  const winchClevisGeo = createCharUvBox(0.056, 0.088, 0.062, 'pioneer_leather_gear');
  const winchPipGeo = new THREE.OctahedronGeometry(0.022, 0);

  // 5. Multi-Segment Trenchcoat Tails ('pioneer_coat_ivory') & Squad Tabard/Scarf ('squad_cloth_banner')
  const coatTailUpperGeo = createClothPanelGeometry(
    0.15,
    0.185,
    0.22,
    0.024,
    -0.015,
    4,
    'pioneer_coat_ivory'
  );
  const coatTailLowerGeo = createClothPanelGeometry(
    0.185,
    0.235,
    0.25,
    0.022,
    -0.026,
    5,
    'pioneer_coat_ivory'
  );

  const tabardUpperGeo = createClothPanelGeometry(
    0.125,
    0.15,
    0.21,
    0.02,
    -0.012,
    4,
    'squad_cloth_banner'
  );
  const tabardLowerGeo = createClothPanelGeometry(
    0.15,
    0.19,
    0.24,
    0.018,
    -0.022,
    5,
    'squad_cloth_banner'
  );

  const scarfUpperGeo = createClothPanelGeometry(
    0.072,
    0.092,
    0.21,
    0.016,
    -0.015,
    4,
    'squad_cloth_banner'
  );
  const scarfLowerGeo = createClothPanelGeometry(
    0.092,
    0.118,
    0.24,
    0.015,
    -0.025,
    5,
    'squad_cloth_banner'
  );

  const frontSashGeo = createClothPanelGeometry(
    0.085,
    0.105,
    0.19,
    0.016,
    0.012,
    4,
    'squad_cloth_banner'
  );

  // 6. Sculpted Rounded-Jaw Explorer Helmet & Curved Glowing Dual-Eye HUD Visor
  const helmetShellGeo = createSculptedLoftGeometry(
    0.015,
    0.285,
    [
      { t: 0.0, rx: 0.086, rz: 0.094, oz: -0.008 },
      { t: 0.24, rx: 0.112, rz: 0.118, oz: -0.004 },
      { t: 0.56, rx: 0.12, rz: 0.128, oz: -0.006 },
      { t: 0.8, rx: 0.102, rz: 0.112, oz: -0.009 },
      { t: 0.9, rx: 0.072, rz: 0.082, oz: -0.011 },
      { t: 0.97, rx: 0.036, rz: 0.042, oz: -0.012 },
      { t: 1.0, rx: 0.01, rz: 0.012, oz: -0.012 },
    ],
    16,
    'pioneer_coat_ivory',
    'pioneer_coat_ivory',
    2,
    true
  );

  const helmetJawGeo = createSculptedLoftGeometry(
    0.005,
    0.11,
    [
      { t: 0.0, rx: 0.068, rz: 0.084, oz: 0.018 },
      { t: 0.5, rx: 0.104, rz: 0.108, oz: 0.014 },
      { t: 1.0, rx: 0.114, rz: 0.102, oz: 0.006 },
    ],
    12,
    'pioneer_hood_cowl',
    'pioneer_hood_cowl',
    2,
    true
  );

  const visorHudGeo = createCurvedVisorGeometry(
    0.228,
    0.228,
    0.142,
    1.88,
    0.024,
    16,
    12,
    'pioneer_visor_hud'
  );

  const earCommPodGeo = createSculptedLoftGeometry(
    -0.018,
    0.018,
    [
      { t: 0.0, rx: 0.044, rz: 0.044 },
      { t: 1.0, rx: 0.038, rz: 0.038 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    1,
    true
  );
  earCommPodGeo.rotateZ(Math.PI * 0.5);

  const earCommCapGeo = createSculptedLoftGeometry(
    -0.024,
    0.024,
    [
      { t: 0.0, rx: 0.022, rz: 0.022 },
      { t: 1.0, rx: 0.022, rz: 0.022 },
    ],
    8,
    'pioneer_coat_ivory',
    'pioneer_coat_ivory',
    1,
    true
  );
  earCommCapGeo.rotateZ(Math.PI * 0.5);

  // 7. Specialist Archetype 0..3 Geometries (~18% bolder silhouette scale for 21.5m gameplay zoom)
  // Archetype 0: Vanguard Pathfinder (Swept Valkyrie/Endfield ear-fins + brow chevron)
  const vanguardEarFinGeo = createTaperedClawOrHornGeometry(
    0.272,
    0.019,
    0.055,
    -0.088,
    0.0,
    6,
    'pioneer_coat_ivory'
  );
  const vanguardFinTrimGeo = createTaperedClawOrHornGeometry(
    0.214,
    0.012,
    0.034,
    -0.072,
    0.0,
    5,
    'squad_cloth_banner'
  );
  const vanguardBrowChevronGeo = createCurvedVisorGeometry(
    0.186,
    0.05,
    0.132,
    1.28,
    0.01,
    8,
    4,
    'squad_cloth_banner'
  );

  // Archetype 1: Frontier Hooded Ranger ('p2-zip' / 'Kael') — recessed behind +Z visor with bright squad-dyed hood rims!
  const rangerHoodDomeGeo = createSculptedLoftGeometry(
    -0.015,
    0.322,
    [
      { t: 0.0, rx: 0.146, rz: 0.104, oz: -0.068 },
      { t: 0.35, rx: 0.168, rz: 0.122, oz: -0.062 },
      { t: 0.72, rx: 0.16, rz: 0.128, oz: -0.048 },
      { t: 0.88, rx: 0.114, rz: 0.108, oz: -0.046 },
      { t: 0.96, rx: 0.056, rz: 0.064, oz: -0.054 },
      { t: 1.0, rx: 0.012, rz: 0.016, oz: -0.06 },
    ],
    16,
    'pioneer_hood_cowl',
    'pioneer_hood_cowl',
    2,
    true
  );

  const rangerHoodBrowArchGeo = createCurvedVisorGeometry(
    0.288,
    0.104,
    0.162,
    2.08,
    0.02,
    14,
    6,
    'pioneer_hood_cowl'
  );

  const rangerHoodSquadTrimGeo = createCurvedVisorGeometry(
    0.296,
    0.055,
    0.166,
    2.06,
    0.016,
    14,
    5,
    'squad_cloth_banner'
  );

  const rangerHoodInnerRimGeo = createCurvedVisorGeometry(
    0.258,
    0.042,
    0.15,
    2.04,
    0.015,
    14,
    4,
    'squad_cloth_banner'
  );

  const rangerCheekTrimGeo = createCurvedVisorGeometry(
    0.056,
    0.132,
    0.116,
    0.62,
    0.016,
    6,
    6,
    'squad_cloth_banner'
  );

  const rangerHoodTailGeo = createTaperedClawOrHornGeometry(
    0.205,
    0.066,
    0.048,
    -0.075,
    0.0,
    5,
    'pioneer_hood_cowl'
  );

  const rangerMantleShoulderGeo = createCurvedVisorGeometry(
    0.282,
    0.188,
    0.172,
    1.68,
    0.032,
    10,
    8,
    'squad_cloth_banner'
  );

  const rangerMantleBridgeGeo = createCharUvBox(0.062, 0.034, 0.248, 'squad_cloth_banner');

  const rangerCapeUpperGeo = createClothPanelGeometry(
    0.21,
    0.265,
    0.26,
    0.02,
    -0.02,
    4,
    'squad_cloth_banner'
  );
  const rangerCapeLowerGeo = createClothPanelGeometry(
    0.265,
    0.33,
    0.28,
    0.018,
    -0.03,
    5,
    'squad_cloth_banner'
  );

  // Archetype 2: Heavy Exo-Engineer (~18% bolder pauldrons + taller whip antennae)
  const heavyPauldronMainGeo = createCurvedVisorGeometry(
    0.236,
    0.195,
    0.154,
    1.64,
    0.033,
    10,
    8,
    'squad_cloth_banner'
  );
  const heavyPauldronRimGeo = createCurvedVisorGeometry(
    0.252,
    0.052,
    0.16,
    1.66,
    0.014,
    10,
    4,
    'pioneer_leather_gear'
  );
  const heavyAntennaMastGeo = createTaperedClawOrHornGeometry(
    0.57,
    0.012,
    0.012,
    -0.042,
    0.0,
    6,
    'pioneer_boot_greave'
  );
  const heavyAntennaTipGeo = new THREE.OctahedronGeometry(0.026, 0);
  const heavyAuxCoreGeo = createSculptedLoftGeometry(
    -0.125,
    0.125,
    [
      { t: 0.0, rx: 0.042, rz: 0.042 },
      { t: 0.2, rx: 0.048, rz: 0.048 },
      { t: 0.8, rx: 0.048, rz: 0.048 },
      { t: 1.0, rx: 0.042, rz: 0.042 },
    ],
    10,
    'carbine_weapon_housing',
    'pioneer_boot_greave',
    2,
    true
  );
  heavyAuxCoreGeo.rotateZ(Math.PI * 0.5);

  const heavyRangefinderBodyGeo = createCharUvBox(0.112, 0.048, 0.078, 'pioneer_boot_greave');
  const heavyRangefinderLensGeo = createCharUvBox(0.045, 0.033, 0.028, 'pioneer_visor_hud');

  // Archetype 3: Aether Recon Specialist (~18% bolder central blade-crest + dorsal winglets)
  const reconCrestBladeGeo = createTaperedClawOrHornGeometry(
    0.19,
    0.019,
    0.068,
    -0.088,
    0.0,
    6,
    'pioneer_coat_ivory'
  );
  const reconCrestTrimGeo = createTaperedClawOrHornGeometry(
    0.16,
    0.013,
    0.043,
    -0.074,
    0.0,
    5,
    'squad_cloth_banner'
  );
  const reconWingletGeo = createTaperedClawOrHornGeometry(
    0.38,
    0.017,
    0.066,
    -0.072,
    0.0,
    6,
    'pioneer_coat_ivory'
  );
  const reconWingletGlowGeo = createCharUvBox(0.014, 0.26, 0.022, 'carbine_weapon_housing');

  // 8. Sculpted 2-Bone IK Arms (y = -0.58 rounded deltoid cap tucked inside lapel -> y = +0.5 distal elbow)
  const upperArmGeo = createSculptedLoftGeometry(
    -0.58,
    0.5,
    [
      { t: 0.0, rx: 0.12, rz: 0.12 },
      { t: 0.045, rx: 0.38, rz: 0.39 },
      { t: 0.105, rx: 0.51, rz: 0.52 },
      { t: 0.18, rx: 0.54, rz: 0.56 },
      { t: 0.58, rx: 0.48, rz: 0.5 },
      { t: 0.88, rx: 0.43, rz: 0.45 },
      { t: 1.0, rx: 0.34, rz: 0.36 },
    ],
    12,
    'pioneer_coat_ivory',
    'pioneer_coat_ivory',
    2,
    true
  );

  const elbowPadGeo = createSculptedLoftGeometry(
    -0.042,
    0.042,
    [
      { t: 0.0, rx: 0.038, rz: 0.038 },
      { t: 0.5, rx: 0.052, rz: 0.054, oz: -0.008 },
      { t: 1.0, rx: 0.038, rz: 0.038 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const forearmGeo = createSculptedLoftGeometry(
    -0.5,
    0.5,
    [
      { t: 0.0, rx: 0.36, rz: 0.38 },
      { t: 0.25, rx: 0.5, rz: 0.52 },
      { t: 0.72, rx: 0.44, rz: 0.46 },
      { t: 0.94, rx: 0.38, rz: 0.4 },
      { t: 1.0, rx: 0.3, rz: 0.32 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const gauntletCuffGeo = createSculptedLoftGeometry(
    -0.5,
    0.5,
    [
      { t: 0.0, rx: 0.52, rz: 0.54 },
      { t: 0.5, rx: 0.5, rz: 0.52 },
      { t: 1.0, rx: 0.45, rz: 0.47 },
    ],
    10,
    'squad_cloth_banner',
    'squad_cloth_banner',
    2,
    true
  );

  const glovedHandGeo = createSculptedLoftGeometry(
    -0.044,
    0.046,
    [
      { t: 0.0, rx: 0.036, rz: 0.038 },
      { t: 0.45, rx: 0.044, rz: 0.048, ox: 0.004 },
      { t: 0.85, rx: 0.04, rz: 0.044 },
      { t: 1.0, rx: 0.028, rz: 0.032 },
    ],
    8,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  // 9. High-Craft Arc-Carbine Mk.IV Geometries
  const carbineReceiverGeo = createSculptedLoftGeometry(
    -0.02,
    0.26,
    [
      { t: 0.0, rx: 0.032, rz: 0.042 },
      { t: 0.18, rx: 0.036, rz: 0.052 },
      { t: 0.78, rx: 0.036, rz: 0.05 },
      { t: 1.0, rx: 0.03, rz: 0.04 },
    ],
    8,
    'carbine_weapon_housing',
    'pioneer_boot_greave',
    2,
    true
  );
  // Rotate +90° around X so loft runs rear-to-front along +Z, then box-project 'carbine_weapon_housing'
  carbineReceiverGeo.rotateX(Math.PI * 0.5);
  remapGeometryToCharCell(carbineReceiverGeo, 'carbine_weapon_housing', true);

  const carbineStockGeo = createSculptedLoftGeometry(
    -0.215,
    -0.015,
    [
      { t: 0.0, rx: 0.026, rz: 0.058, oy: 0.0, oz: -0.012 },
      { t: 0.35, rx: 0.028, rz: 0.044, oz: -0.006 },
      { t: 0.75, rx: 0.03, rz: 0.038, oz: 0.004 },
      { t: 1.0, rx: 0.031, rz: 0.042, oz: 0.008 },
    ],
    8,
    'pioneer_hood_cowl',
    'pioneer_boot_greave',
    2,
    true
  );
  carbineStockGeo.rotateX(Math.PI * 0.5);

  const carbinePistolGripGeo = createSculptedLoftGeometry(
    -0.098,
    0.005,
    [
      { t: 0.0, rx: 0.02, rz: 0.028, oz: -0.016 },
      { t: 0.5, rx: 0.022, rz: 0.026, oz: -0.006 },
      { t: 1.0, rx: 0.024, rz: 0.03, oz: 0.0 },
    ],
    8,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const carbineHandguardGeo = createCharUvBox(0.068, 0.054, 0.16, {
    px: 'carbine_weapon_housing',
    nx: 'carbine_weapon_housing',
    all: 'pioneer_boot_greave',
  });

  const carbineForegripGeo = createSculptedLoftGeometry(
    -0.072,
    0.005,
    [
      { t: 0.0, rx: 0.018, rz: 0.022, oz: 0.012 },
      { t: 0.6, rx: 0.02, rz: 0.025, oz: 0.004 },
      { t: 1.0, rx: 0.022, rz: 0.028, oz: 0.0 },
    ],
    8,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const carbineSightHoodGeo = createCharUvBox(0.046, 0.042, 0.076, 'pioneer_boot_greave');
  const carbineSightLensGeo = createCharUvBox(0.034, 0.028, 0.016, 'pioneer_visor_hud');
  const carbineRailProngGeo = createCharUvBox(0.034, 0.02, 0.135, 'pioneer_boot_greave');
  const carbineMuzzleTipGeo = createCharUvBox(0.056, 0.058, 0.076, 'pioneer_boot_greave');

  const carbineOverdriveCoilGeo = remapGeometryToCharCell(
    new THREE.CylinderGeometry(0.02, 0.02, 0.125, 10),
    'carbine_weapon_housing',
    false
  );
  carbineOverdriveCoilGeo.rotateX(Math.PI * 0.5);

  const carbineOverdriveRingGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.034, 10);
  carbineOverdriveRingGeo.rotateX(Math.PI * 0.5);

  const carbineOverdriveRailGeo = createCharUvBox(0.028, 0.018, 0.16, 'pioneer_boot_greave');

  const cyanAccentMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 1.15,
    roughness: 0.24,
    metalness: 0.2,
  });

  sharedPioneerGeos = {
    thighGeo,
    thighStrapGeo,
    thighHolsterGeo,
    kneeGuardGeo,
    shinGreaveGeo,
    ankleCollarGeo,
    bootUpperGeo,
    bootToeCapGeo,
    bootForeSoleGeo,
    bootHeelBlockGeo,
    bootHeelHousingGeo,
    bootThrusterVentGeo,
    bootSoleNozzleGeo,
    bootSoleJetGeo,
    pelvisGeo,
    beltRingGeo,
    beltBuckleGeo,
    satchelLargeGeo,
    satchelCompactGeo,
    canteenBodyGeo,
    canteenCapGeo,
    coatHipFlapGeo,
    torsoGeo,
    neckGeo,
    chestCuirassGeo,
    backPlateGeo,
    coatCollarOuterGeo,
    coatCollarInnerGeo,
    coatShoulderLapelGeo,
    coatChestLapelGeo,
    packMainGeo,
    packTopFlapGeo,
    packBedrollGeo,
    packStrapGeo,
    aetherVialCoreGeo,
    aetherVialCapGeo,
    winchDrumGeo,
    winchClevisGeo,
    winchPipGeo,
    coatTailUpperGeo,
    coatTailLowerGeo,
    tabardUpperGeo,
    tabardLowerGeo,
    scarfUpperGeo,
    scarfLowerGeo,
    frontSashGeo,
    helmetShellGeo,
    helmetJawGeo,
    visorHudGeo,
    earCommPodGeo,
    earCommCapGeo,
    vanguardEarFinGeo,
    vanguardFinTrimGeo,
    vanguardBrowChevronGeo,
    rangerHoodDomeGeo,
    rangerHoodBrowArchGeo,
    rangerHoodSquadTrimGeo,
    rangerHoodInnerRimGeo,
    rangerCheekTrimGeo,
    rangerHoodTailGeo,
    rangerMantleShoulderGeo,
    rangerMantleBridgeGeo,
    rangerCapeUpperGeo,
    rangerCapeLowerGeo,
    heavyPauldronMainGeo,
    heavyPauldronRimGeo,
    heavyAntennaMastGeo,
    heavyAntennaTipGeo,
    heavyAuxCoreGeo,
    heavyRangefinderBodyGeo,
    heavyRangefinderLensGeo,
    reconCrestBladeGeo,
    reconCrestTrimGeo,
    reconWingletGeo,
    reconWingletGlowGeo,
    upperArmGeo,
    elbowPadGeo,
    forearmGeo,
    gauntletCuffGeo,
    glovedHandGeo,
    carbineReceiverGeo,
    carbineStockGeo,
    carbinePistolGripGeo,
    carbineHandguardGeo,
    carbineForegripGeo,
    carbineSightHoodGeo,
    carbineSightLensGeo,
    carbineRailProngGeo,
    carbineMuzzleTipGeo,
    carbineOverdriveCoilGeo,
    carbineOverdriveRingGeo,
    carbineOverdriveRailGeo,
    cyanAccentMat,
  };

  return sharedPioneerGeos;
}

/**
 * Deterministic 0..3 Co-op Specialist Archetype selector:
 * - 0: Vanguard Pathfinder (swept Valkyrie ear-fins + split twin trenchcoat tails + flowing scarf)
 * - 1: Frontier Hooded Ranger ('p2-zip' / 'Kael' / 'Pioneer 2' -> draped explorer hood + shoulder mantle/cape)
 * - 2: Heavy Exo-Engineer (contoured dual pauldrons + twin whip-antennae + aux core + forehead rangefinder)
 * - 3: Aether Recon Specialist (central blade-crest helmet + long ceremonial tabard + dorsal winglets)
 */
export function resolvePioneerArchetype(p: PlayerEntity): PioneerArchetypeIndex {
  const key = `${p.id ?? ''} ${p.name ?? ''}`.toLowerCase();
  if (
    key.includes('p2-zip') ||
    key.includes('kael') ||
    key.includes('ranger') ||
    key.includes('pioneer 2') ||
    p.id === 'p2'
  ) {
    return 1;
  }
  if (key.includes('pioneer 1') || key.includes('vanguard') || p.id === 'p1') {
    return 0;
  }
  if (key.includes('pioneer 3') || key.includes('engineer') || p.id === 'p3') {
    return 2;
  }
  if (key.includes('pioneer 4') || key.includes('recon') || p.id === 'p4') {
    return 3;
  }

  let hash = 2166136261;
  const raw = `${p.id}:${p.name}`;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 4) as PioneerArchetypeIndex;
}

function buildClothChain(
  upperGeo: THREE.BufferGeometry,
  lowerGeo: THREE.BufferGeometry,
  mat: THREE.Material,
  upperLen: number,
  castShadow = true
): TwoSegmentClothChain {
  const root = new THREE.Group();
  const upperMesh = new THREE.Mesh(upperGeo, mat);
  upperMesh.castShadow = castShadow;
  root.add(upperMesh);

  const lower = new THREE.Group();
  lower.position.set(0, -upperLen + 0.012, 0);
  const lowerMesh = new THREE.Mesh(lowerGeo, mat);
  lowerMesh.castShadow = castShadow;
  lower.add(lowerMesh);
  root.add(lower);

  return { root, lower };
}

function orientLimb(
  mesh: THREE.Mesh,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  widthX: number,
  widthZ: number
): void {
  SCRATCH_DIR.set(bx - ax, by - ay, bz - az);
  const len = SCRATCH_DIR.length();
  if (len < 1e-4) return;
  SCRATCH_DIR.divideScalar(len);
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.quaternion.setFromUnitVectors(UP_AXIS, SCRATCH_DIR);
  mesh.scale.set(widthX, len, widthZ);
}

function solveTwoBoneIkElbow(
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
  const minD = Math.abs(len1 - len2) + 0.012;
  const maxD = len1 + len2 - 0.005;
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
  const pLen = Math.hypot(px, py, pz);
  if (pLen < 1e-5) {
    px = 0;
    py = -1;
    pz = 0;
  } else {
    px /= pLen;
    py /= pLen;
    pz /= pLen;
  }

  outElbow.set(sx + ux * a + px * h, sy + uy * a + py * h, sz + uz * a + pz * h);
}

function updatePioneerIkArm(
  arm: PioneerIkArm,
  spineGroup: THREE.Group,
  handPos: THREE.Vector3,
  len1: number,
  len2: number,
  poleX: number,
  poleY: number,
  poleZ: number
): void {
  SCRATCH_SHOULDER.copy(arm.shoulderLocal)
    .applyEuler(spineGroup.rotation)
    .add(spineGroup.position);
  arm.shoulder.copy(SCRATCH_SHOULDER);

  solveTwoBoneIkElbow(
    arm.shoulder.x,
    arm.shoulder.y,
    arm.shoulder.z,
    handPos.x,
    handPos.y,
    handPos.z,
    len1,
    len2,
    poleX,
    poleY,
    poleZ,
    SCRATCH_ELBOW
  );

  const s = arm.shoulder;
  const e = SCRATCH_ELBOW;

  orientLimb(arm.upperMesh, s.x, s.y, s.z, e.x, e.y, e.z, 0.126, 0.126);

  arm.elbowJoint.position.copy(e);
  SCRATCH_DIR.set(handPos.x - s.x, handPos.y - s.y, handPos.z - s.z);
  if (SCRATCH_DIR.lengthSq() > 1e-5) {
    SCRATCH_DIR.normalize();
    arm.elbowJoint.quaternion.setFromUnitVectors(UP_AXIS, SCRATCH_DIR);
  }

  orientLimb(arm.forearmMesh, e.x, e.y, e.z, handPos.x, handPos.y, handPos.z, 0.102, 0.102);

  SCRATCH_MID_A.lerpVectors(e, handPos, 0.48);
  SCRATCH_MID_B.lerpVectors(e, handPos, 0.88);
  orientLimb(
    arm.gauntletCuffMesh,
    SCRATCH_MID_A.x,
    SCRATCH_MID_A.y,
    SCRATCH_MID_A.z,
    SCRATCH_MID_B.x,
    SCRATCH_MID_B.y,
    SCRATCH_MID_B.z,
    0.108,
    0.108
  );

  arm.handMesh.position.copy(handPos);
  SCRATCH_DIR.set(handPos.x - e.x, handPos.y - e.y, handPos.z - e.z);
  if (SCRATCH_DIR.lengthSq() > 1e-5) {
    SCRATCH_DIR.normalize();
    arm.handMesh.quaternion.setFromUnitVectors(UP_AXIS, SCRATCH_DIR);
  }
}

export function createPioneerRig(
  p: PlayerEntity,
  charMats: CharacterMaterialSet
): PioneerRigInstance {
  const geos = getSharedPioneerGeometries();
  const archetypeIndex = resolvePioneerArchetype(p);
  const disposables: THREE.Material[] = [];

  const squadClothMat = createSquadDyedClothMaterial(p.color || '#38bdf8');
  squadClothMat.side = THREE.DoubleSide;
  disposables.push(squadClothMat);

  const bodyRig = new THREE.Group();
  const pelvisGroup = new THREE.Group();
  bodyRig.add(pelvisGroup);

  // 1. Sculpted Anatomical Legs (hip at ±0.115, 0.84, 0 -> knee at -0.40 -> ankle at -0.31 -> outsole flush at y = 0.000)
  const bootThrusters: THREE.Mesh[] = [];
  const bootSoleJets: THREE.Mesh[] = [];
  const makeLeg = (
    xOff: number
  ): { hip: THREE.Group; knee: THREE.Group; ankle: THREE.Group } => {
    const side = xOff < 0 ? -1 : 1;
    const hip = new THREE.Group();
    hip.position.set(xOff, 0.84, 0);

    const thighMesh = new THREE.Mesh(geos.thighGeo, charMats.charSuitMat);
    thighMesh.castShadow = true;
    hip.add(thighMesh);

    const thighStrap = new THREE.Mesh(geos.thighStrapGeo, charMats.charSuitMat);
    thighStrap.position.set(0, -0.18, 0);
    hip.add(thighStrap);

    const thighHolster = new THREE.Mesh(geos.thighHolsterGeo, charMats.charSuitMat);
    thighHolster.position.set(side * 0.084, -0.185, 0.012);
    thighHolster.rotation.z = side * -0.08;
    thighHolster.rotation.x = 0.06;
    thighHolster.castShadow = true;
    hip.add(thighHolster);

    const knee = new THREE.Group();
    knee.position.set(0, -0.4, 0);
    hip.add(knee);

    const kneeGuard = new THREE.Mesh(geos.kneeGuardGeo, charMats.charSuitMat);
    kneeGuard.position.set(0, 0.008, 0.062);
    kneeGuard.rotation.x = -0.08;
    knee.add(kneeGuard);

    const shinMesh = new THREE.Mesh(geos.shinGreaveGeo, charMats.charSuitMat);
    shinMesh.castShadow = true;
    knee.add(shinMesh);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.31, 0);
    knee.add(ankle);

    const footOffset = new THREE.Group();
    footOffset.position.set(0, 0.31, 0);
    ankle.add(footOffset);

    const ankleCollar = new THREE.Mesh(geos.ankleCollarGeo, charMats.charSuitMat);
    footOffset.add(ankleCollar);

    const bootUpper = new THREE.Mesh(geos.bootUpperGeo, charMats.charSuitMat);
    bootUpper.castShadow = true;
    footOffset.add(bootUpper);

    const bootToeCap = new THREE.Mesh(geos.bootToeCapGeo, charMats.charSuitMat);
    footOffset.add(bootToeCap);

    const bootForeSole = new THREE.Mesh(geos.bootForeSoleGeo, charMats.charSuitMat);
    footOffset.add(bootForeSole);

    const bootHeelBlock = new THREE.Mesh(geos.bootHeelBlockGeo, charMats.charSuitMat);
    footOffset.add(bootHeelBlock);

    const heelHousing = new THREE.Mesh(geos.bootHeelHousingGeo, charMats.charSuitMat);
    heelHousing.position.set(0, -0.358, -0.068);
    heelHousing.rotation.x = 0.16;
    footOffset.add(heelHousing);

    const thrusterVent = new THREE.Mesh(geos.bootThrusterVentGeo, charMats.charSuitMat);
    thrusterVent.position.set(0, -0.358, -0.088);
    thrusterVent.rotation.x = 0.16;
    footOffset.add(thrusterVent);
    bootThrusters.push(thrusterVent);

    const soleNozzle = new THREE.Mesh(geos.bootSoleNozzleGeo, charMats.charSuitMat);
    soleNozzle.position.set(0, -0.418, 0.018);
    footOffset.add(soleNozzle);
    bootThrusters.push(soleNozzle);

    const soleJet = new THREE.Mesh(geos.bootSoleJetGeo, geos.cyanAccentMat);
    soleJet.position.set(0, -0.155, 0.018);
    soleJet.visible = false;
    ankle.add(soleJet);
    bootSoleJets.push(soleJet);

    bodyRig.add(hip);
    return { hip, knee, ankle };
  };

  const leftLeg = makeLeg(-0.115);
  const rightLeg = makeLeg(0.115);

  // 2. Sculpted Pelvis, Expedition Leather Belt, 3 Angled Satchels & Field Canteen
  const pelvisMesh = new THREE.Mesh(geos.pelvisGeo, charMats.charSuitMat);
  pelvisMesh.castShadow = true;
  pelvisGroup.add(pelvisMesh);

  const beltRing = new THREE.Mesh(geos.beltRingGeo, charMats.charSuitMat);
  pelvisGroup.add(beltRing);

  const beltBuckle = new THREE.Mesh(geos.beltBuckleGeo, charMats.charSuitMat);
  beltBuckle.position.set(0, 0.875, 0.136);
  pelvisGroup.add(beltBuckle);

  // 3 distinct angled leather satchels + field canteen
  const satchelL = new THREE.Mesh(geos.satchelLargeGeo, charMats.charSuitMat);
  satchelL.position.set(-0.178, 0.822, 0.015);
  satchelL.rotation.set(0.06, 0.16, 0.18);
  satchelL.castShadow = true;
  pelvisGroup.add(satchelL);

  const satchelR = new THREE.Mesh(geos.satchelCompactGeo, charMats.charSuitMat);
  satchelR.position.set(0.17, 0.832, -0.048);
  satchelR.rotation.set(-0.08, -0.32, -0.16);
  satchelR.castShadow = true;
  pelvisGroup.add(satchelR);

  const satchelRear = new THREE.Mesh(geos.satchelCompactGeo, charMats.charSuitMat);
  satchelRear.position.set(0.042, 0.84, -0.142);
  satchelRear.rotation.set(0.14, Math.PI * 0.5, 0);
  pelvisGroup.add(satchelRear);

  const canteenGroup = new THREE.Group();
  canteenGroup.position.set(-0.112, 0.815, -0.138);
  canteenGroup.rotation.set(0.16, 0.24, 0.2);
  const canteenBody = new THREE.Mesh(geos.canteenBodyGeo, charMats.charSuitMat);
  const canteenCap = new THREE.Mesh(geos.canteenCapGeo, charMats.charSuitMat);
  canteenGroup.add(canteenBody, canteenCap);
  pelvisGroup.add(canteenGroup);

  for (const sx of [-1, 1]) {
    const hipFlap = new THREE.Mesh(geos.coatHipFlapGeo, charMats.charSuitMat);
    hipFlap.position.set(sx * 0.168, 0.855, -0.018);
    hipFlap.rotation.set(0.1, sx * 0.35, sx * 0.22);
    pelvisGroup.add(hipFlap);
  }

  // Multi-Segment Animated Trenchcoat Tails & Squad Center Tabard (hinged at waist y = 0.855)
  const coatTailL = buildClothChain(
    geos.coatTailUpperGeo,
    geos.coatTailLowerGeo,
    charMats.charSuitMat,
    0.22
  );
  coatTailL.root.position.set(-0.112, 0.855, -0.105);
  coatTailL.root.rotation.set(0.18, 0.22, 0.08);

  const coatTailR = buildClothChain(
    geos.coatTailUpperGeo,
    geos.coatTailLowerGeo,
    charMats.charSuitMat,
    0.22
  );
  coatTailR.root.position.set(0.112, 0.855, -0.105);
  coatTailR.root.rotation.set(0.18, -0.22, -0.08);

  const coatCenterTabard = buildClothChain(
    geos.tabardUpperGeo,
    geos.tabardLowerGeo,
    squadClothMat,
    0.21
  );
  coatCenterTabard.root.position.set(0, 0.855, -0.122);
  coatCenterTabard.root.rotation.set(0.2, 0, 0);
  if (archetypeIndex === 3) {
    // Archetype 3 (Aether Recon Specialist): Long ceremonial gold-hemmed squad tabard + front sash
    coatCenterTabard.root.scale.set(1.24, 1.24, 1.0);
    const frontSash = new THREE.Mesh(geos.frontSashGeo, squadClothMat);
    frontSash.position.set(-0.055, 0.85, 0.132);
    frontSash.rotation.set(-0.1, 0, -0.06);
    pelvisGroup.add(frontSash);
  }

  pelvisGroup.add(coatTailL.root, coatTailR.root, coatCenterTabard.root);

  // 3. Athletic V-Tapered Upper Torso, Curved Cuirass, Upturned Collar & Expedition Field Pack
  const spineGroup = new THREE.Group();
  spineGroup.position.set(0, 0.88, 0);
  bodyRig.add(spineGroup);

  const torsoMesh = new THREE.Mesh(geos.torsoGeo, charMats.charSuitMat);
  torsoMesh.castShadow = true;
  spineGroup.add(torsoMesh);

  const neckMesh = new THREE.Mesh(geos.neckGeo, charMats.charSuitMat);
  spineGroup.add(neckMesh);

  const chestCuirass = new THREE.Mesh(geos.chestCuirassGeo, charMats.charSuitMat);
  chestCuirass.position.set(0, 0.255, 0.088);
  chestCuirass.rotation.x = -0.04;
  chestCuirass.castShadow = true;
  spineGroup.add(chestCuirass);

  const backPlate = new THREE.Mesh(geos.backPlateGeo, charMats.charSuitMat);
  backPlate.position.set(0, 0.26, -0.086);
  backPlate.rotation.y = Math.PI;
  spineGroup.add(backPlate);

  // Upturned storm collar (rear + sides open at front V-neck) + squad-dyed inner lining
  const collarOuter = new THREE.Mesh(geos.coatCollarOuterGeo, charMats.charDoubleMat);
  collarOuter.position.set(0, 0.495, -0.032);
  collarOuter.rotation.set(-0.14, Math.PI, 0);
  spineGroup.add(collarOuter);

  const collarInner = new THREE.Mesh(geos.coatCollarInnerGeo, squadClothMat);
  collarInner.position.set(0, 0.493, -0.026);
  collarInner.rotation.set(-0.14, Math.PI, 0);
  spineGroup.add(collarInner);

  // Flared Coat Shoulder Epaulets & Front Lapels
  for (const sx of [-1, 1]) {
    const shoulderLapel = new THREE.Mesh(geos.coatShoulderLapelGeo, charMats.charSuitMat);
    shoulderLapel.position.set(sx * 0.178, 0.432, 0.008);
    shoulderLapel.rotation.set(0, sx * Math.PI * 0.5, sx * 0.52, 'ZYX');
    shoulderLapel.castShadow = true;
    spineGroup.add(shoulderLapel);

    const chestLapel = new THREE.Mesh(geos.coatChestLapelGeo, charMats.charSuitMat);
    chestLapel.position.set(sx * 0.158, 0.41, 0.118);
    chestLapel.rotation.set(-0.08, sx * 0.36, sx * -0.18);
    spineGroup.add(chestLapel);
  }

  // Expedition Field Pack (leather body + ivory top flap + bedroll + glowing cyan Aether vial)
  const packGroup = new THREE.Group();
  packGroup.position.set(0, 0, -0.172);
  spineGroup.add(packGroup);

  const packMain = new THREE.Mesh(geos.packMainGeo, charMats.charSuitMat);
  packMain.castShadow = true;
  const packTopFlap = new THREE.Mesh(geos.packTopFlapGeo, charMats.charSuitMat);
  const packBedroll = new THREE.Mesh(geos.packBedrollGeo, charMats.charSuitMat);
  packBedroll.position.set(0, 0.445, 0.005);
  packBedroll.castShadow = true;
  packGroup.add(packMain, packTopFlap, packBedroll);

  for (const sx of [-0.078, 0.078]) {
    const bedStrap = new THREE.Mesh(geos.packStrapGeo, charMats.charSuitMat);
    bedStrap.position.set(sx, 0.445, 0.005);
    packGroup.add(bedStrap);
  }

  // Glowing Sky-Cyan Aether Vial on right side of Field Pack
  const vialGroup = new THREE.Group();
  vialGroup.position.set(0.132, 0.25, -0.005);
  vialGroup.rotation.z = -0.08;
  const vialCore = new THREE.Mesh(geos.aetherVialCoreGeo, charMats.charVisorMat);
  const vialCapTop = new THREE.Mesh(geos.aetherVialCapGeo, charMats.charSuitMat);
  vialCapTop.position.y = 0.068;
  const vialCapBot = new THREE.Mesh(geos.aetherVialCapGeo, charMats.charSuitMat);
  vialCapBot.position.y = -0.068;
  vialGroup.add(vialCore, vialCapTop, vialCapBot);
  packGroup.add(vialGroup);

  // Zipline Winch Clamp & Magnetic Chest Clevis ('zipline_harness')
  const harnessGroup = new THREE.Group();
  const chestWinchDrum = new THREE.Mesh(geos.winchDrumGeo, charMats.charSuitMat);
  chestWinchDrum.position.set(0, 0.145, 0.168);
  const chestClevis = new THREE.Mesh(geos.winchClevisGeo, charMats.charSuitMat);
  chestClevis.position.set(0, 0.185, 0.205);
  const chestWinchPip = new THREE.Mesh(geos.winchPipGeo, geos.cyanAccentMat);
  chestWinchPip.position.set(0, 0.145, 0.208);

  const dorsalClamp = new THREE.Mesh(geos.winchClevisGeo, charMats.charSuitMat);
  dorsalClamp.position.set(0, 0.28, -0.248);
  const dorsalPip = new THREE.Mesh(geos.winchPipGeo, geos.cyanAccentMat);
  dorsalPip.position.set(0, 0.28, -0.282);
  harnessGroup.add(chestWinchDrum, chestClevis, chestWinchPip, dorsalClamp, dorsalPip);
  spineGroup.add(harnessGroup);

  // Flowing Squad-Dyed Neck Scarf Tails (2 chained segments each, raised above bedroll & field pack)
  const scarfTailL = buildClothChain(
    geos.scarfUpperGeo,
    geos.scarfLowerGeo,
    squadClothMat,
    0.21
  );
  scarfTailL.root.position.set(-0.088, 0.505, -0.205);
  scarfTailL.root.rotation.set(0.48, 0.16, 0.1);

  const scarfTailR = buildClothChain(
    geos.scarfUpperGeo,
    geos.scarfLowerGeo,
    squadClothMat,
    0.21
  );
  scarfTailR.root.position.set(0.076, 0.505, -0.212);
  scarfTailR.root.rotation.set(0.5, -0.14, -0.08);
  spineGroup.add(scarfTailL.root, scarfTailR.root);

  // 4. Sculpted Head, Curved Glowing Dual-Eye HUD Visor & 4 Specialist Silhouettes
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.505, 0.008);
  spineGroup.add(headGroup);

  const helmetShell = new THREE.Mesh(geos.helmetShellGeo, charMats.charSuitMat);
  helmetShell.castShadow = true;
  const helmetJaw = new THREE.Mesh(geos.helmetJawGeo, charMats.charSuitMat);
  const visorHud = new THREE.Mesh(geos.visorHudGeo, charMats.charVisorMat);
  visorHud.position.set(0, 0.14, 0.046);
  visorHud.rotation.x = 0.05;
  headGroup.add(helmetShell, helmetJaw, visorHud);

  for (const sx of [-1, 1]) {
    const earPod = new THREE.Mesh(geos.earCommPodGeo, charMats.charSuitMat);
    earPod.position.set(sx * 0.118, 0.138, -0.004);
    const earCap = new THREE.Mesh(geos.earCommCapGeo, charMats.charSuitMat);
    earCap.position.set(sx * 0.125, 0.138, -0.004);
    headGroup.add(earPod, earCap);
  }

  let rangerCape: TwoSegmentClothChain | null = null;

  if (archetypeIndex === 0) {
    // 0: Vanguard Pathfinder — Swept twin Valkyrie/Endfield ear-fins + squad brow chevron
    const browChevron = new THREE.Mesh(geos.vanguardBrowChevronGeo, squadClothMat);
    browChevron.position.set(0, 0.244, 0.068);
    browChevron.rotation.x = -0.18;
    headGroup.add(browChevron);

    for (const sx of [-1, 1]) {
      const earFin = new THREE.Mesh(geos.vanguardEarFinGeo, charMats.charSuitMat);
      earFin.position.set(sx * 0.124, 0.148, -0.005);
      earFin.rotation.set(-0.56, sx * -0.14, sx * -0.25);
      earFin.castShadow = true;
      headGroup.add(earFin);

      const finTrim = new THREE.Mesh(geos.vanguardFinTrimGeo, squadClothMat);
      finTrim.position.set(sx * 0.134, 0.154, -0.012);
      finTrim.rotation.set(-0.58, sx * -0.14, sx * -0.27);
      headGroup.add(finTrim);
    }
  } else if (archetypeIndex === 1) {
    // 1: Frontier Hooded Ranger ('p2-zip' / 'Kael') — Draped Explorer Hood Cowl + High-Contrast Squad Rims + Ranger Cape
    const hoodDome = new THREE.Mesh(geos.rangerHoodDomeGeo, charMats.charSuitMat);
    hoodDome.castShadow = true;
    headGroup.add(hoodDome);

    const hoodBrow = new THREE.Mesh(geos.rangerHoodBrowArchGeo, charMats.charDoubleMat);
    hoodBrow.position.set(0, 0.248, 0.048);
    hoodBrow.rotation.x = -0.18;
    headGroup.add(hoodBrow);

    const hoodTrim = new THREE.Mesh(geos.rangerHoodSquadTrimGeo, squadClothMat);
    hoodTrim.position.set(0, 0.268, 0.056);
    hoodTrim.rotation.x = -0.18;
    headGroup.add(hoodTrim);

    const hoodInnerRim = new THREE.Mesh(geos.rangerHoodInnerRimGeo, squadClothMat);
    hoodInnerRim.position.set(0, 0.218, 0.056);
    hoodInnerRim.rotation.x = -0.16;
    headGroup.add(hoodInnerRim);

    for (const sx of [-1, 1]) {
      const cheekDrape = new THREE.Mesh(geos.coatShoulderLapelGeo, charMats.charDoubleMat);
      cheekDrape.position.set(sx * 0.128, 0.12, 0.015);
      cheekDrape.rotation.set(0, sx * (Math.PI * 0.46), sx * -0.12);
      headGroup.add(cheekDrape);

      const cheekTrim = new THREE.Mesh(geos.rangerCheekTrimGeo, squadClothMat);
      cheekTrim.position.set(sx * 0.135, 0.124, 0.054);
      cheekTrim.rotation.set(0, sx * (Math.PI * 0.36), sx * -0.12);
      headGroup.add(cheekTrim);
    }

    const hoodTail = new THREE.Mesh(geos.rangerHoodTailGeo, charMats.charSuitMat);
    hoodTail.position.set(0, 0.065, -0.115);
    hoodTail.rotation.x = -2.28;
    headGroup.add(hoodTail);

    const shoulderMantle = new THREE.Mesh(geos.rangerMantleShoulderGeo, squadClothMat);
    shoulderMantle.position.set(-0.188, 0.442, 0.004);
    shoulderMantle.rotation.set(0, -Math.PI * 0.5, -0.56, 'ZYX');
    shoulderMantle.castShadow = true;
    spineGroup.add(shoulderMantle);

    // Over-shoulder mantle cloth bridge & leather cinch clasp visibly anchoring rangerCape
    const mantleBridge = new THREE.Mesh(geos.rangerMantleBridgeGeo, squadClothMat);
    mantleBridge.position.set(-0.168, 0.454, -0.132);
    mantleBridge.rotation.set(0.14, -0.06, 0.1);
    mantleBridge.castShadow = true;
    spineGroup.add(mantleBridge);

    const mantleClasp = new THREE.Mesh(geos.packStrapGeo, charMats.charSuitMat);
    mantleClasp.position.set(-0.168, 0.459, -0.105);
    mantleClasp.scale.set(2.55, 0.42, 0.56);
    mantleClasp.rotation.set(0.14, -0.06, 0.1);
    spineGroup.add(mantleClasp);

    rangerCape = buildClothChain(
      geos.rangerCapeUpperGeo,
      geos.rangerCapeLowerGeo,
      squadClothMat,
      0.26
    );
    rangerCape.root.position.set(-0.168, 0.428, -0.258);
    rangerCape.root.rotation.set(0.52, -0.08, -0.06);
    spineGroup.add(rangerCape.root);
  } else if (archetypeIndex === 2) {
    // 2: Heavy Exo-Engineer — Dual contoured squad pauldrons + forehead rangefinder + twin whip-antennae + aux core
    for (const sx of [-1, 1]) {
      const pauldron = new THREE.Mesh(geos.heavyPauldronMainGeo, squadClothMat);
      pauldron.position.set(sx * 0.208, 0.438, 0.008);
      pauldron.rotation.set(0, sx * Math.PI * 0.5, sx * 0.48, 'ZYX');
      pauldron.castShadow = true;
      spineGroup.add(pauldron);

      const pRim = new THREE.Mesh(geos.heavyPauldronRimGeo, charMats.charSuitMat);
      pRim.position.set(sx * 0.244, 0.365, 0.008);
      pRim.rotation.set(0, sx * Math.PI * 0.5, sx * 0.48, 'ZYX');
      spineGroup.add(pRim);

      const mastGroup = new THREE.Group();
      mastGroup.position.set(sx * 0.132, 0.43, -0.012);
      mastGroup.rotation.set(-0.16, 0, sx * -0.15);
      const mast = new THREE.Mesh(geos.heavyAntennaMastGeo, charMats.charSuitMat);
      const tip = new THREE.Mesh(geos.heavyAntennaTipGeo, geos.cyanAccentMat);
      tip.position.set(0, 0.57, -0.042);
      mastGroup.add(mast, tip);
      packGroup.add(mastGroup);
    }

    const auxCore = new THREE.Mesh(geos.heavyAuxCoreGeo, charMats.charSuitMat);
    auxCore.position.set(0, 0.065, -0.015);
    packGroup.add(auxCore);

    const rfBody = new THREE.Mesh(geos.heavyRangefinderBodyGeo, charMats.charSuitMat);
    rfBody.position.set(0.056, 0.246, 0.116);
    const rfLens = new THREE.Mesh(geos.heavyRangefinderLensGeo, charMats.charVisorMat);
    rfLens.position.set(0.07, 0.246, 0.152);
    headGroup.add(rfBody, rfLens);
  } else {
    // 3: Aether Recon Specialist — Central blade-crest helmet + dorsal winglet stabilizers
    const crestBlade = new THREE.Mesh(geos.reconCrestBladeGeo, charMats.charSuitMat);
    crestBlade.position.set(0, 0.244, 0.035);
    crestBlade.rotation.x = -0.68;
    crestBlade.castShadow = true;
    const crestTrim = new THREE.Mesh(geos.reconCrestTrimGeo, squadClothMat);
    crestTrim.position.set(0, 0.254, 0.02);
    crestTrim.rotation.x = -0.7;
    headGroup.add(crestBlade, crestTrim);

    for (const sx of [-1, 1]) {
      const winglet = new THREE.Mesh(geos.reconWingletGeo, charMats.charSuitMat);
      winglet.position.set(sx * 0.12, 0.33, -0.025);
      winglet.rotation.set(-0.42, sx * -0.22, sx * -0.52);
      winglet.castShadow = true;
      packGroup.add(winglet);

      const wingGlow = new THREE.Mesh(geos.reconWingletGlowGeo, geos.cyanAccentMat);
      wingGlow.position.set(sx * 0.198, 0.458, -0.086);
      wingGlow.rotation.set(-0.42, sx * -0.22, sx * -0.52);
      packGroup.add(wingGlow);
    }
  }

  // 5. Sculpted 2-Bone IK Arms ('pioneer_coat_ivory' upper sleeves + 'pioneer_boot_greave' gauntlets + squad cuffs)
  const makeArm = (sx: number): PioneerIkArm => {
    const shoulderLocal = new THREE.Vector3(sx, 0.412, 0.008);
    const shoulder = new THREE.Vector3(sx, 1.292, 0.008);

    const upperMesh = new THREE.Mesh(geos.upperArmGeo, charMats.charSuitMat);
    upperMesh.castShadow = true;
    const elbowJoint = new THREE.Mesh(geos.elbowPadGeo, charMats.charSuitMat);
    const forearmMesh = new THREE.Mesh(geos.forearmGeo, charMats.charSuitMat);
    forearmMesh.castShadow = true;
    const gauntletCuffMesh = new THREE.Mesh(geos.gauntletCuffGeo, squadClothMat);
    const handMesh = new THREE.Mesh(geos.glovedHandGeo, charMats.charSuitMat);

    bodyRig.add(upperMesh, elbowJoint, forearmMesh, gauntletCuffMesh, handMesh);
    return {
      shoulderLocal,
      shoulder,
      upperMesh,
      elbowJoint,
      forearmMesh,
      gauntletCuffMesh,
      handMesh,
    };
  };

  const armL = makeArm(-0.204);
  const armR = makeArm(0.204);

  // 6. High-Craft Arc-Carbine Mk.IV ('carbine_weapon_housing' + holo sight + overdrive coils)
  const carbineGroup = new THREE.Group();
  bodyRig.add(carbineGroup);

  const receiver = new THREE.Mesh(geos.carbineReceiverGeo, charMats.charSuitMat);
  receiver.position.set(0, 0.018, 0);
  receiver.castShadow = true;
  carbineGroup.add(receiver);

  const stock = new THREE.Mesh(geos.carbineStockGeo, charMats.charSuitMat);
  stock.position.set(0, 0.004, 0);
  carbineGroup.add(stock);

  const pistolGrip = new THREE.Mesh(geos.carbinePistolGripGeo, charMats.charSuitMat);
  pistolGrip.position.set(0, -0.008, -0.012);
  pistolGrip.rotation.x = 0.24;
  carbineGroup.add(pistolGrip);

  const handguard = new THREE.Mesh(geos.carbineHandguardGeo, charMats.charSuitMat);
  handguard.position.set(0, -0.008, 0.195);
  carbineGroup.add(handguard);

  const foregrip = new THREE.Mesh(geos.carbineForegripGeo, charMats.charSuitMat);
  foregrip.position.set(0, -0.025, 0.195);
  foregrip.rotation.x = -0.2;
  carbineGroup.add(foregrip);

  const sightHood = new THREE.Mesh(geos.carbineSightHoodGeo, charMats.charSuitMat);
  sightHood.position.set(0, 0.078, 0.085);
  const sightLens = new THREE.Mesh(geos.carbineSightLensGeo, charMats.charVisorMat);
  sightLens.position.set(0, 0.078, 0.085);
  carbineGroup.add(sightHood, sightLens);

  for (const sy of [-0.012, 0.044]) {
    const railProng = new THREE.Mesh(geos.carbineRailProngGeo, charMats.charSuitMat);
    railProng.position.set(0, sy, 0.3);
    carbineGroup.add(railProng);
  }

  const carbineTip = new THREE.Mesh(geos.carbineMuzzleTipGeo, charMats.charSuitMat);
  carbineTip.position.set(0, 0.016, 0.365);
  carbineGroup.add(carbineTip);

  const arcUpgradeGroup = new THREE.Group();
  arcUpgradeGroup.visible = false;
  for (const sx of [-0.046, 0.046]) {
    const coil = new THREE.Mesh(geos.carbineOverdriveCoilGeo, charMats.charVisorMat);
    coil.position.set(sx, 0.018, 0.155);
    const ring = new THREE.Mesh(geos.carbineOverdriveRingGeo, geos.cyanAccentMat);
    ring.position.set(sx, 0.018, 0.155);
    arcUpgradeGroup.add(coil, ring);
  }
  for (const sy of [-0.036, 0.068]) {
    const extRail = new THREE.Mesh(geos.carbineOverdriveRailGeo, charMats.charSuitMat);
    extRail.position.set(0, sy, 0.33);
    const extTip = new THREE.Mesh(geos.winchPipGeo, geos.cyanAccentMat);
    extTip.scale.set(0.8, 0.65, 1.6);
    extTip.position.set(0, sy, 0.425);
    arcUpgradeGroup.add(extRail, extTip);
  }
  carbineGroup.add(arcUpgradeGroup);

  const rig: PioneerRigInstance = {
    archetypeIndex,
    bodyRig,
    pelvisGroup,
    spineGroup,
    headGroup,
    legL: leftLeg.hip,
    legR: rightLeg.hip,
    kneeL: leftLeg.knee,
    kneeR: rightLeg.knee,
    ankleL: leftLeg.ankle,
    ankleR: rightLeg.ankle,
    armL,
    armR,
    coatTailL,
    coatTailR,
    coatCenterTabard,
    scarfTailL,
    scarfTailR,
    rangerCape,
    harnessGroup,
    bootThrusters,
    bootSoleJets,
    carbineGroup,
    carbineTip,
    arcUpgradeGroup,
    disposables,
    coatBend: 0.18,
    coatBendVel: 0,
    coatFlare: 0,
    coatFlareVel: 0,
    scarfWave: 0,
    scarfPitch: 0.48,
    scarfPitchVel: 0,
    idleLookYaw: 0,
    idleLookPitch: 0,
    idleLookPhase: (archetypeIndex * 1.57) % (Math.PI * 2),
  };

  posePioneerRigGround(rig, 0, 0, false, 0, 0, 1 / 60, 0, 0, 0, 0);
  return rig;
}

function stepClothSprings(
  rig: PioneerRigInstance,
  targetCoatBend: number,
  targetCoatFlare: number,
  targetScarfPitch: number,
  flutterAmp: number,
  flutterFreq: number,
  elapsedSec: number,
  dt: number
): void {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  const stiff = 68;
  const damp = 11.5;

  rig.coatBendVel += (targetCoatBend - rig.coatBend) * stiff * safeDt;
  rig.coatBendVel *= Math.exp(-damp * safeDt);
  rig.coatBend = THREE.MathUtils.clamp(rig.coatBend + rig.coatBendVel * safeDt, 0.1, 0.92);

  rig.coatFlareVel += (targetCoatFlare - rig.coatFlare) * 54 * safeDt;
  rig.coatFlareVel *= Math.exp(-10 * safeDt);
  rig.coatFlare = THREE.MathUtils.clamp(rig.coatFlare + rig.coatFlareVel * safeDt, -0.42, 0.42);

  rig.scarfPitchVel += (targetScarfPitch - rig.scarfPitch) * 60 * safeDt;
  rig.scarfPitchVel *= Math.exp(-10.5 * safeDt);
  rig.scarfPitch = THREE.MathUtils.clamp(rig.scarfPitch + rig.scarfPitchVel * safeDt, 0.44, 1.14);

  rig.scarfWave += safeDt * flutterFreq;
  const w1 = Math.sin(rig.scarfWave + rig.idleLookPhase) * flutterAmp;
  const w2 = Math.sin(rig.scarfWave * 1.35 + 1.2 + rig.idleLookPhase) * flutterAmp * 1.25;
  const idleBreeze = Math.sin(elapsedSec * 2.2 + rig.idleLookPhase) * 0.035;

  // Strictly positive X rotations guarantee all coat/scarf tails billow backward (-Z), never forward!
  const rootPitchL = THREE.MathUtils.clamp(rig.coatBend + w1 * 0.45 + idleBreeze, 0.1, 0.92);
  const rootPitchR = THREE.MathUtils.clamp(rig.coatBend - w1 * 0.45 + idleBreeze, 0.1, 0.92);
  const tipLag = THREE.MathUtils.clamp(rig.coatBend * 0.48 + Math.abs(w2) * 0.55, 0.04, 0.58);

  rig.coatTailL.root.rotation.set(
    rootPitchL,
    0.22,
    0.09 + Math.max(0, rig.coatFlare) * 0.65 + Math.abs(rig.coatBend - 0.18) * 0.22
  );
  rig.coatTailL.lower.rotation.set(tipLag + w2 * 0.35, 0, 0.04);

  rig.coatTailR.root.rotation.set(
    rootPitchR,
    -0.22,
    -0.09 + Math.min(0, rig.coatFlare) * 0.65 - Math.abs(rig.coatBend - 0.18) * 0.22
  );
  rig.coatTailR.lower.rotation.set(tipLag - w2 * 0.35, 0, -0.04);

  // Extra sprinting backward pitch (+0.16 rad) on Archetype 3 so sprinting calf never pokes through 1.24x tabard
  const sprintBlend = THREE.MathUtils.clamp((rig.coatBend - 0.18) / 0.3, 0, 1);
  const reconSprintPitch = rig.archetypeIndex === 3 ? 0.16 * sprintBlend : 0;
  rig.coatCenterTabard.root.rotation.set(
    THREE.MathUtils.clamp(rig.coatBend * 1.06 + reconSprintPitch + idleBreeze, 0.14, 1.12),
    0,
    rig.coatFlare * 0.35
  );
  rig.coatCenterTabard.lower.rotation.set(
    tipLag + reconSprintPitch * 0.45 + w1 * 0.4,
    0,
    rig.coatFlare * 0.25
  );

  rig.scarfTailL.root.rotation.set(
    THREE.MathUtils.clamp(rig.scarfPitch + w1 * 0.6, 0.44, 1.14),
    0.16 + rig.coatFlare * 0.3,
    0.1 + w2 * 0.35
  );
  rig.scarfTailL.lower.rotation.set(
    THREE.MathUtils.clamp(0.14 + rig.scarfPitch * 0.34 + w2 * 0.65, 0.05, 0.68),
    0,
    w1 * 0.4
  );

  rig.scarfTailR.root.rotation.set(
    THREE.MathUtils.clamp(rig.scarfPitch - w1 * 0.5 + 0.04, 0.46, 1.16),
    -0.14 + rig.coatFlare * 0.3,
    -0.08 - w2 * 0.35
  );
  rig.scarfTailR.lower.rotation.set(
    THREE.MathUtils.clamp(0.16 + rig.scarfPitch * 0.36 - w2 * 0.65, 0.05, 0.68),
    0,
    -w1 * 0.4
  );

  if (rig.rangerCape) {
    const capeRootPitch = THREE.MathUtils.clamp(
      Math.max(0.5, rig.coatBend * 1.18 + 0.3) + w1 * 0.35 + idleBreeze,
      0.5,
      1.08
    );
    const capeLowerPitch = THREE.MathUtils.clamp(
      Math.max(0.18, tipLag + 0.1) + w2 * 0.35,
      0.16,
      0.62
    );
    rig.rangerCape.root.rotation.set(
      capeRootPitch,
      -0.08,
      -0.06 + w2 * 0.05 - Math.max(0, -rig.coatFlare) * 0.25
    );
    rig.rangerCape.lower.rotation.set(capeLowerPitch, 0, -0.04 + w1 * 0.05);
  }
}

function poseCarbineAndGroundArms(
  rig: PioneerRigInstance,
  sprintSway: number,
  moveBlend: number,
  recoilKick: number,
  jumpBlend = 0
): void {
  // Snap immediately to straight forward aim whenever firing (recoilKick > 0.01)
  const firing = recoilKick > 0.01;
  const idleBlend = firing ? 0 : (1 - moveBlend) * (1 - jumpBlend);

  let restOffX = 0;
  let restOffY = 0;
  let restPitch = -0.04;
  let restYaw = 0.12;
  if (rig.archetypeIndex === 1) {
    // 1 (Ranger): slightly lower across-chest scout carry
    restOffX = -0.008;
    restOffY = -0.035;
    restPitch = -0.14;
    restYaw = 0.24;
  } else if (rig.archetypeIndex === 2) {
    // 2 (Engineer): higher heavy-braced hip/chest carry
    restOffX = 0.025;
    restOffY = 0.008;
    restPitch = 0.08;
    restYaw = 0.08;
  } else if (rig.archetypeIndex === 3) {
    // 3 (Recon): poised angled overwatch carry
    restOffX = -0.005;
    restOffY = 0.02;
    restPitch = 0.14;
    restYaw = 0.18;
  }

  // Positive restYaw angles muzzle across chest (-Y rotation); positive restPitch elevates muzzle (-X rotation)
  const groundYaw = firing ? 0 : -sprintSway * 0.13 * moveBlend - restYaw * idleBlend;
  const groundPitch = firing
    ? -recoilKick * 0.18
    : Math.abs(sprintSway) * 0.055 * moveBlend - restPitch * idleBlend;
  const groundRoll = -0.04 - restYaw * 0.18 * idleBlend;

  const groundX = 0.14 + restOffX * idleBlend + sprintSway * 0.018 * moveBlend;
  const groundY =
    1.02 + restOffY * idleBlend - Math.abs(sprintSway) * 0.016 * moveBlend + recoilKick * 0.02;
  const groundZ = 0.215 - recoilKick * 0.068;

  // Airborne cliff-vault cradle: carbine braced high across chest at crisp tactical ready angle
  const airYaw = firing ? 0 : -0.32;
  const airPitch = firing ? -recoilKick * 0.18 : -0.14;
  const airRoll = -0.1;
  const airX = 0.115;
  const airY = 1.07 + recoilKick * 0.02;
  const airZ = 0.245 - recoilKick * 0.065;

  const gunX = groundX + (airX - groundX) * jumpBlend;
  const gunY = groundY + (airY - groundY) * jumpBlend;
  const gunZ = groundZ + (airZ - groundZ) * jumpBlend;
  const swayPitch = groundPitch + (airPitch - groundPitch) * jumpBlend;
  const swayYaw = groundYaw + (airYaw - groundYaw) * jumpBlend;
  const swayRoll = groundRoll + (airRoll - groundRoll) * jumpBlend;

  rig.carbineGroup.position.set(gunX, gunY, gunZ);
  rig.carbineGroup.rotation.set(swayPitch, swayYaw, swayRoll, 'YXZ');

  // Right hand on raked pistol grip
  SCRATCH_HAND_R.set(0, -0.058, -0.022)
    .applyEuler(rig.carbineGroup.rotation)
    .add(rig.carbineGroup.position);
  updatePioneerIkArm(rig.armR, rig.spineGroup, SCRATCH_HAND_R, 0.27, 0.26, 0.68, -0.72, -0.35);

  // Left hand on angled tactical foregrip
  SCRATCH_HAND_L.set(-0.012, -0.052, 0.195)
    .applyEuler(rig.carbineGroup.rotation)
    .add(rig.carbineGroup.position);
  updatePioneerIkArm(rig.armL, rig.spineGroup, SCRATCH_HAND_L, 0.305, 0.305, -0.72, -0.74, -0.14);
}

export function posePioneerRigGround(
  rig: PioneerRigInstance,
  moveMag: number,
  turnRate: number,
  exoUnlocked: boolean,
  walkPhase: number,
  elapsedSec: number,
  dt: number,
  playerOrder: number,
  recoilKick: number,
  airHeight = 0,
  vy = 0
): void {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  const moving = moveMag > 0.05;
  const blend = 1 - Math.exp(-14 * safeDt);
  const jumpBlend =
    airHeight > 0.16
      ? THREE.MathUtils.clamp((airHeight - 0.12) / 0.35, 0, 1)
      : 0;

  let sprintSway = 0;
  let groundCoatBend = 0.18;
  let groundCoatFlare = 0;
  let groundScarfPitch = 0.48;
  let groundFlutterAmp = 0.035;
  let groundFlutterFreq = 3.4;

  if (moving) {
    const p = walkPhase;
    const stride = exoUnlocked ? 0.66 : 0.52;
    sprintSway = Math.sin(p);
    const bounce = Math.abs(Math.sin(p)) * (exoUnlocked ? 0.062 : 0.048);

    rig.bodyRig.position.set(sprintSway * 0.018, bounce, 0);
    rig.bodyRig.rotation.x += ((exoUnlocked ? 0.115 : 0.075) - rig.bodyRig.rotation.x) * blend;
    rig.bodyRig.rotation.y += (sprintSway * 0.05 - rig.bodyRig.rotation.y) * blend;
    rig.bodyRig.rotation.z +=
      (THREE.MathUtils.clamp(-turnRate * 0.045, -0.14, 0.14) - rig.bodyRig.rotation.z) * blend;

    // Hip sway & torso counter-twist
    rig.pelvisGroup.rotation.y = sprintSway * 0.085;
    rig.pelvisGroup.rotation.z = -sprintSway * 0.038;

    rig.spineGroup.position.set(0, 0.88, 0);
    rig.spineGroup.rotation.set(
      exoUnlocked ? 0.055 : 0.035,
      -sprintSway * 0.11 - recoilKick * 0.08,
      sprintSway * 0.032
    );

    const swingL = Math.sin(p);
    const liftL = Math.max(0, Math.cos(p));
    const kneeAngleL = 0.08 + liftL * 0.72 + Math.max(0, -swingL) * 0.18;
    rig.legL.rotation.set(
      -swingL * stride + kneeAngleL * 0.24,
      0.04,
      -0.028
    );
    rig.kneeL.rotation.x = kneeAngleL;
    rig.ankleL.rotation.set(0, 0, 0);

    const swingR = Math.sin(p + Math.PI);
    const liftR = Math.max(0, Math.cos(p + Math.PI));
    const kneeAngleR = 0.08 + liftR * 0.72 + Math.max(0, -swingR) * 0.18;
    rig.legR.rotation.set(
      -swingR * stride + kneeAngleR * 0.24,
      -0.04,
      0.028
    );
    rig.kneeR.rotation.x = kneeAngleR;
    rig.ankleR.rotation.set(0, 0, 0);

    rig.idleLookYaw += (0 - rig.idleLookYaw) * blend;
    rig.idleLookPitch += (0 - rig.idleLookPitch) * blend;

    // Head stabilization counteracting body pitch & twist
    rig.headGroup.rotation.set(
      -(rig.bodyRig.rotation.x + rig.spineGroup.rotation.x) * 0.72 - recoilKick * 0.06,
      -(rig.bodyRig.rotation.y + rig.spineGroup.rotation.y) * 0.78,
      -rig.bodyRig.rotation.z * 0.5
    );

    const speedFactor = exoUnlocked ? 1.25 : 1.0;
    groundCoatBend = 0.48 * speedFactor;
    groundCoatFlare = THREE.MathUtils.clamp(-turnRate * 0.09, -0.36, 0.36);
    groundScarfPitch = 0.8 * speedFactor;
    groundFlutterAmp = 0.11 * speedFactor;
    groundFlutterFreq = exoUnlocked ? 15 : 11.5;
  } else {
    // Distinct per-archetype grounded heroic stance: wider A-stance + subtle Z-foot stagger + class poise
    const breath = Math.sin(elapsedSec * 2.3 + playerOrder * 1.3);
    const firing = recoilKick > 0.01;
    sprintSway = breath * 0.25;

    let hipXLeft = -0.05;
    let hipXRight = 0.05;
    let stanceZ = 0.055;
    let pelvisYaw = 0.03;
    let torsoYaw = -0.06;
    let torsoPitch = 0.01;
    if (rig.archetypeIndex === 1) {
      // Ranger: scout poise with right foot forward
      hipXLeft = 0.05;
      hipXRight = -0.05;
      stanceZ = 0.058;
      pelvisYaw = 0.05;
      torsoYaw = -0.09;
      torsoPitch = 0.028;
    } else if (rig.archetypeIndex === 2) {
      // Engineer: wide heavy-braced stance
      hipXLeft = -0.04;
      hipXRight = 0.05;
      stanceZ = 0.064;
      pelvisYaw = -0.03;
      torsoYaw = -0.04;
      torsoPitch = 0.015;
    } else if (rig.archetypeIndex === 3) {
      // Recon: poised angled overwatch stance with slight -0.14 torso turn
      hipXLeft = -0.05;
      hipXRight = 0.05;
      stanceZ = 0.055;
      pelvisYaw = -0.07;
      torsoYaw = -0.14;
      torsoPitch = 0.0;
    }

    rig.bodyRig.position.x *= 1 - blend;
    rig.bodyRig.position.y *= 1 - blend;
    rig.bodyRig.position.z = 0;
    rig.bodyRig.rotation.x *= 1 - blend;
    rig.bodyRig.rotation.y *= 1 - blend;
    rig.bodyRig.rotation.z *= 1 - blend;

    const targetPelvisYaw = firing ? 0 : pelvisYaw;
    rig.pelvisGroup.rotation.y += (targetPelvisYaw - rig.pelvisGroup.rotation.y) * blend;
    rig.pelvisGroup.rotation.z *= 1 - blend;

    rig.spineGroup.position.set(0, 0.88 + breath * 0.008, 0);
    rig.spineGroup.rotation.set(
      (firing ? 0 : torsoPitch) + breath * 0.018 - recoilKick * 0.05,
      (firing ? -0.04 : torsoYaw) - recoilKick * 0.08,
      0
    );

    // Wider athletic A-stance (±0.055 rad) with per-archetype Z-foot stagger while keeping soles flush at y = 0.000
    const kneeTargetL = hipXLeft < 0 ? 0.05 : 0.03;
    const kneeTargetR = hipXRight < 0 ? 0.05 : 0.03;
    rig.legL.rotation.x += (hipXLeft - rig.legL.rotation.x) * blend;
    rig.legL.rotation.y += (0.08 - rig.legL.rotation.y) * blend;
    rig.legL.rotation.z += (-stanceZ - rig.legL.rotation.z) * blend;
    rig.kneeL.rotation.x += (kneeTargetL - rig.kneeL.rotation.x) * blend;
    rig.ankleL.rotation.x *= 1 - blend;

    rig.legR.rotation.x += (hipXRight - rig.legR.rotation.x) * blend;
    rig.legR.rotation.y += (-0.08 - rig.legR.rotation.y) * blend;
    rig.legR.rotation.z += (stanceZ - rig.legR.rotation.z) * blend;
    rig.kneeR.rotation.x += (kneeTargetR - rig.kneeR.rotation.x) * blend;
    rig.ankleR.rotation.x *= 1 - blend;

    // Subtle idle curiosity head-turn (counter-rotating torsoYaw so head faces forward, suppressed when firing)
    const curiosityWindow = Math.sin(elapsedSec * 0.62 + playerOrder * 2.1 + rig.idleLookPhase);
    const baseHeadYaw = firing ? 0.04 : -torsoYaw * 0.85;
    const targetYaw =
      firing
        ? baseHeadYaw
        : baseHeadYaw + (Math.abs(curiosityWindow) > 0.42 ? Math.sign(curiosityWindow) * 0.18 : 0);
    const targetPitch =
      firing
        ? -0.05
        : Math.sin(elapsedSec * 1.15 + playerOrder) * 0.045;
    const headBlend = 1 - Math.exp(-5.5 * safeDt);
    rig.idleLookYaw += (targetYaw - rig.idleLookYaw) * headBlend;
    rig.idleLookPitch += (targetPitch - rig.idleLookPitch) * headBlend;

    rig.headGroup.rotation.set(
      rig.idleLookPitch - breath * 0.015,
      rig.idleLookYaw,
      rig.idleLookYaw * 0.12
    );
  }

  // Blend into dynamic airborne cliff-vault / exo-jump posture when airHeight > 0.16
  if (jumpBlend > 0) {
    const vyClamped = THREE.MathUtils.clamp(vy, -8, 6);
    const arcTilt = THREE.MathUtils.clamp(-vyClamped * 0.012, -0.045, 0.065);

    // Forward athletic torso pitch (~0.26 rad total across bodyRig + spineGroup), keeping hip center aligned
    const jumpBodyPitch = 0.155 + arcTilt * 0.5;
    const jumpBodyYaw = -0.08;
    const jumpBodyRoll = THREE.MathUtils.clamp(-turnRate * 0.05, -0.15, 0.15) - 0.025;

    rig.bodyRig.position.x *= 1 - jumpBlend;
    rig.bodyRig.position.y = rig.bodyRig.position.y * (1 - jumpBlend) + 0.03 * jumpBlend;
    rig.bodyRig.position.z = -0.125 * jumpBlend;
    rig.bodyRig.rotation.x += (jumpBodyPitch - rig.bodyRig.rotation.x) * jumpBlend;
    rig.bodyRig.rotation.y += (jumpBodyYaw - rig.bodyRig.rotation.y) * jumpBlend;
    rig.bodyRig.rotation.z += (jumpBodyRoll - rig.bodyRig.rotation.z) * jumpBlend;

    rig.pelvisGroup.rotation.y += (0.1 - rig.pelvisGroup.rotation.y) * jumpBlend;
    rig.pelvisGroup.rotation.z += (-0.04 - rig.pelvisGroup.rotation.z) * jumpBlend;

    const jumpSpinePitch = 0.11 + arcTilt * 0.5 - recoilKick * 0.05;
    const jumpSpineYaw = -0.11 - recoilKick * 0.08;
    rig.spineGroup.position.set(0, 0.88, 0);
    rig.spineGroup.rotation.x += (jumpSpinePitch - rig.spineGroup.rotation.x) * jumpBlend;
    rig.spineGroup.rotation.y += (jumpSpineYaw - rig.spineGroup.rotation.y) * jumpBlend;
    rig.spineGroup.rotation.z += (0.03 - rig.spineGroup.rotation.z) * jumpBlend;

    // Asymmetric parkour/exo-jump legs: high tucked left lead leg + cleanly extended trailing right leg
    rig.legL.rotation.x += (-0.95 - rig.legL.rotation.x) * jumpBlend;
    rig.legL.rotation.y += (0.06 - rig.legL.rotation.y) * jumpBlend;
    rig.legL.rotation.z += (-0.05 - rig.legL.rotation.z) * jumpBlend;
    rig.kneeL.rotation.x += (1.28 - rig.kneeL.rotation.x) * jumpBlend;
    rig.ankleL.rotation.x += (-0.25 - rig.ankleL.rotation.x) * jumpBlend;

    rig.legR.rotation.x += (0.56 - rig.legR.rotation.x) * jumpBlend;
    rig.legR.rotation.y += (-0.06 - rig.legR.rotation.y) * jumpBlend;
    rig.legR.rotation.z += (0.05 - rig.legR.rotation.z) * jumpBlend;
    rig.kneeR.rotation.x += (0.36 - rig.kneeR.rotation.x) * jumpBlend;
    rig.ankleR.rotation.x += (0.32 - rig.ankleR.rotation.x) * jumpBlend;

    // Head stabilized looking ahead toward landing zone
    const jumpHeadPitch =
      -(jumpBodyPitch + jumpSpinePitch) * 0.76 + (vyClamped < -0.5 ? 0.055 : 0) - recoilKick * 0.05;
    const jumpHeadYaw = -(jumpBodyYaw + jumpSpineYaw) * 0.88;
    rig.headGroup.rotation.x += (jumpHeadPitch - rig.headGroup.rotation.x) * jumpBlend;
    rig.headGroup.rotation.y += (jumpHeadYaw - rig.headGroup.rotation.y) * jumpBlend;
    rig.headGroup.rotation.z *= 1 - jumpBlend;
  }

  poseCarbineAndGroundArms(rig, sprintSway, moving ? 1 : 0, recoilKick, jumpBlend);

  // Stream twin scarf tails & coat-tails strictly behind dorsal backpack (z < packBackZ - 0.03)
  rig.scarfTailL.root.position.z = -0.205 - 0.075 * jumpBlend;
  rig.scarfTailR.root.position.z = -0.212 - 0.07 * jumpBlend;
  rig.coatTailL.root.position.z = -0.105 - 0.045 * jumpBlend;
  rig.coatTailR.root.position.z = -0.105 - 0.045 * jumpBlend;
  rig.coatCenterTabard.root.position.z = -0.122 - 0.045 * jumpBlend;

  const targetCoatBend = groundCoatBend + (0.8 - groundCoatBend) * jumpBlend;
  const targetCoatFlare = groundCoatFlare + (0.14 - groundCoatFlare) * jumpBlend;
  const targetScarfPitch = groundScarfPitch + (0.98 - groundScarfPitch) * jumpBlend;
  const targetFlutterAmp = groundFlutterAmp + (0.14 - groundFlutterAmp) * jumpBlend;
  const targetFlutterFreq = groundFlutterFreq + (17.5 - groundFlutterFreq) * jumpBlend;

  if (jumpBlend > 0) {
    rig.coatBend = Math.max(rig.coatBend, 0.78 * jumpBlend);
    rig.scarfPitch = Math.max(rig.scarfPitch, 0.94 * jumpBlend);
  }

  stepClothSprings(
    rig,
    targetCoatBend,
    targetCoatFlare,
    targetScarfPitch,
    targetFlutterAmp,
    targetFlutterFreq,
    elapsedSec,
    safeDt
  );

  // Subtle cyan/amber exo-boot sole thruster jet glow when airborne
  const showSoleJets = jumpBlend > 0.05;
  for (let i = 0; i < rig.bootSoleJets.length; i++) {
    const jet = rig.bootSoleJets[i];
    jet.visible = showSoleJets;
    if (showSoleJets) {
      const flicker = 0.88 + Math.sin(elapsedSec * 38 + i * 2.1) * 0.14;
      const jetScaleY = (0.55 + 0.65 * jumpBlend) * flicker;
      const jetScaleXZ = 0.85 + 0.25 * jumpBlend;
      jet.scale.set(jetScaleXZ, jetScaleY, jetScaleXZ);
    }
  }
}

const SCRATCH_INV_BODY_QUAT = new THREE.Quaternion();

export function posePioneerRigZipline(
  rig: PioneerRigInstance,
  avatarWorldPos: THREE.Vector3,
  avatarYaw: number,
  pulleyPos: THREE.Vector3,
  pulleyRot: THREE.Euler,
  elapsedSec: number,
  dt: number,
  recoilKick: number
): void {
  const safeDt = Math.min(0.05, Math.max(0.001, dt));
  const windRipple = Math.sin(elapsedSec * 10.5 + rig.idleLookPhase) * 0.022;

  // Hang athletically beneath the overhead pulley handlebar
  rig.bodyRig.position.set(0, -0.06, 0);
  rig.bodyRig.rotation.set(-0.05 + windRipple, 0, Math.sin(elapsedSec * 4.2) * 0.03);

  rig.pelvisGroup.rotation.set(0, 0.06, -0.03);
  rig.spineGroup.position.set(0, 0.88, 0);
  rig.spineGroup.rotation.set(0.04 - recoilKick * 0.05, 0.08, 0);

  // Asymmetric bent knees tucked dynamically against the rushing slipstream
  rig.legL.rotation.set(-0.48 + windRipple * 0.5, 0.06, -0.04);
  rig.kneeL.rotation.x = 0.88;
  rig.ankleL.rotation.set(0.1, 0, 0);
  rig.legR.rotation.set(-0.22 - windRipple * 0.4, -0.06, 0.04);
  rig.kneeR.rotation.x = 0.58;
  rig.ankleR.rotation.set(0.16, 0, 0);

  for (const jet of rig.bootSoleJets) {
    jet.visible = false;
  }

  rig.scarfTailL.root.position.z = -0.205;
  rig.scarfTailR.root.position.z = -0.212;
  rig.coatTailL.root.position.z = -0.105;
  rig.coatTailR.root.position.z = -0.105;
  rig.coatCenterTabard.root.position.z = -0.122;

  rig.headGroup.rotation.set(0.05 - recoilKick * 0.05, -0.08, 0);

  // One-handed right-arm Arc-Carbine aim while riding
  const swayPitch = recoilKick > 0.01 ? -recoilKick * 0.18 : windRipple * 0.4;
  rig.carbineGroup.position.set(
    0.185,
    0.98 + recoilKick * 0.018,
    0.22 - recoilKick * 0.065
  );
  rig.carbineGroup.rotation.set(0.16 + swayPitch, 0.03, -0.14, 'YXZ');

  SCRATCH_HAND_R.set(0, -0.058, -0.022)
    .applyEuler(rig.carbineGroup.rotation)
    .add(rig.carbineGroup.position);
  updatePioneerIkArm(rig.armR, rig.spineGroup, SCRATCH_HAND_R, 0.27, 0.26, 0.72, -0.68, -0.3);

  // Exact 2-bone IK left hand gripping overhead pulley handlebar (-0.07, -0.30, 0.20 in pulleyGroup space)
  SCRATCH_HAND_L.set(-0.07, -0.3, 0.2).applyEuler(pulleyRot).add(pulleyPos);

  const dx = SCRATCH_HAND_L.x - avatarWorldPos.x;
  const dy = SCRATCH_HAND_L.y - avatarWorldPos.y;
  const dz = SCRATCH_HAND_L.z - avatarWorldPos.z;
  const cosY = Math.cos(avatarYaw);
  const sinY = Math.sin(avatarYaw);
  SCRATCH_HAND_L.set(
    dx * cosY - dz * sinY - rig.bodyRig.position.x,
    dy - rig.bodyRig.position.y,
    dx * sinY + dz * cosY - rig.bodyRig.position.z
  );

  SCRATCH_INV_BODY_QUAT.setFromEuler(rig.bodyRig.rotation).invert();
  SCRATCH_HAND_L.applyQuaternion(SCRATCH_INV_BODY_QUAT);

  updatePioneerIkArm(rig.armL, rig.spineGroup, SCRATCH_HAND_L, 0.29, 0.29, -0.85, -0.18, 0.52);

  // Windswept coat-tails & scarf streaming behind at ~35° (0.61 rad) + lively wind flutter!
  stepClothSprings(
    rig,
    0.62,
    0.1,
    0.88,
    0.15,
    18.5,
    elapsedSec,
    safeDt
  );
}
