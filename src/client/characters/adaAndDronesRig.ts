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
import type {
  CharacterAtlasCellId,
  CharacterMaterialSet,
  LoftRingSpec,
} from '../characterAtlas.ts';

/**
 * Complete articulated rig instance for the `ADA-7` Field-Support Companion Automaton (`isBot: true`).
 * Exposes all standard player rig handles (`avatarRoot`, `bodyRig`, `footRing`, `exoSpeedRing`,
 * `botHead`, `botEarL`, `botEarR`, `botArmL`, `botArmR`, `botHoverRing`, `botJetCone`,
 * `harnessGroup`, `bootThrusters`, `carbineTip`, `arcUpgradeGroup`, `disposables`) plus
 * fine-grained sub-assemblies animated by `poseAdaAutomatonRig`.
 */
export interface AdaAutomatonRigInstance {
  avatarRoot: THREE.Group;
  bodyRig: THREE.Group;
  footRing: THREE.Mesh;
  exoSpeedRing: THREE.Mesh;

  // Core articulated companion parts
  botHead: THREE.Group;
  botEarL: THREE.Group;
  botEarR: THREE.Group;
  botArmL: THREE.Group;
  botArmR: THREE.Group;
  botHoverRing: THREE.Mesh;
  botJetCone: THREE.Mesh;

  // Squad Armory visual toggles
  harnessGroup: THREE.Group;
  bootThrusters: THREE.Mesh[];
  carbineTip: THREE.Mesh;
  arcUpgradeGroup: THREE.Group;

  // Expressive sub-assemblies for 60 FPS procedural animation
  waistGimbal: THREE.Group;
  lowerSkirtGroup: THREE.Group;
  capeletFront: THREE.Group;
  capeletBack: THREE.Group;
  shoulderPodL: THREE.Group;
  shoulderPodR: THREE.Group;
  forearmL: THREE.Group;
  forearmR: THREE.Group;
  holoProjectorRing: THREE.Group;
  holoBeamCone: THREE.Mesh;
  clampJawL: THREE.Group;
  clampJawR: THREE.Group;
  blasterGroup: THREE.Group;
  scanVisorBar: THREE.Mesh;
  combatBrowL: THREE.Mesh;
  combatBrowR: THREE.Mesh;
  exoPlumeL: THREE.Mesh;
  exoPlumeR: THREE.Mesh;

  // Per-instance materials requiring disposal when entity despawns
  disposables: THREE.Material[];
}

/**
 * Streamlined Endfield Tilt-Rotor Quad-Nacelle Aircraft rig instance used by both
 * Pioneer Personal Companion Micro-Drones (`variant = 'personal'`) and the 6
 * Autonomous AIC Grid Logistics Drones (`variant = 'grid'`).
 */
export interface TiltRotorDroneRigInstance {
  variant: 'personal' | 'grid';
  index: number;
  group: THREE.Group;
  tiltGroup: THREE.Group;
  nacelles: THREE.Group[];
  rotors: THREE.Group[];
  cargoClaws: THREE.Group[];
  mk2Group: THREE.Group;
  sensorEyeMesh: THREE.Mesh;
  ventralEmitter: THREE.Mesh;
  weldBeamOuter: THREE.Mesh;
  weldBeamInner: THREE.Mesh;
  weldSpark: THREE.Mesh;
  disposables: THREE.Material[];
}

interface AdaAndDronesSharedAssets {
  // Ground & thruster rings
  footRingGeo: THREE.RingGeometry;
  exoSpeedRingGeo: THREE.RingGeometry;
  botHoverRingGeo: THREE.TorusGeometry;
  nozzleHaloTorusGeo: THREE.TorusGeometry;
  shoulderMagRingGeo: THREE.TorusGeometry;

  // ADA-7 sculpted chassis & capelet
  adaUpperChestGeo: THREE.BufferGeometry;
  adaBreastplateGeo: THREE.BufferGeometry;
  adaDorsalPackGeo: THREE.BufferGeometry;
  adaDorsalSpineGeo: THREE.BoxGeometry;
  adaCollarWrapGeo: THREE.BufferGeometry;
  adaCapeletFrontGeo: THREE.BufferGeometry;
  adaCapeletBackGeo: THREE.BufferGeometry;
  adaCapeletEpauletGeo: THREE.BufferGeometry;
  adaWaistSpindleGeo: THREE.BufferGeometry;
  adaWaistGimbalRingGeo: THREE.TorusGeometry;
  adaLowerSkirtGeo: THREE.BufferGeometry;
  adaInnerNozzleGeo: THREE.BufferGeometry;
  adaJetOuterConeGeo: THREE.ConeGeometry;
  adaJetInnerConeGeo: THREE.ConeGeometry;
  adaSideTurboCowlGeo: THREE.BufferGeometry;
  adaSideTurboCoreGeo: THREE.BufferGeometry;
  adaExoPlumeConeGeo: THREE.ConeGeometry;

  // ADA-7 dorsal zipline sky-clamp
  adaSkyGantryArchGeo: THREE.BufferGeometry;
  adaSkyClampBodyGeo: THREE.BoxGeometry;
  adaSkyClampJawGeo: THREE.BufferGeometry;

  // ADA-7 head pod, curved OLED visor, emotion bars & bunny-ear antennae
  adaNeckJointGeo: THREE.BufferGeometry;
  adaHeadPodGeo: THREE.BufferGeometry;
  adaVisorCowlGeo: THREE.BufferGeometry;
  adaOledVisorGeo: THREE.BufferGeometry;
  adaScanVisorBarGeo: THREE.BufferGeometry;
  adaCombatBrowGeo: THREE.BoxGeometry;
  adaHeadphoneDrumGeo: THREE.BufferGeometry;
  adaHeadphoneRingGeo: THREE.TorusGeometry;
  adaEarHingeGeo: THREE.BufferGeometry;
  adaEarBladeLGeo: THREE.BufferGeometry;
  adaEarBladeRGeo: THREE.BufferGeometry;
  adaEarFinTipLGeo: THREE.BufferGeometry;
  adaEarFinTipRGeo: THREE.BufferGeometry;
  pipOctaGeo: THREE.OctahedronGeometry;
  jointSphereGeo: THREE.SphereGeometry;

  // ADA-7 floating shoulder pods, holo build-projector arm & twin-prong arc-blaster arm
  adaShoulderPodGeo: THREE.BufferGeometry;
  adaUpperArmStrutGeo: THREE.BufferGeometry;
  adaForearmGauntletGeo: THREE.BufferGeometry;
  adaProjectorOuterRingGeo: THREE.TorusGeometry;
  adaProjectorInnerRingGeo: THREE.TorusGeometry;
  adaHoloProjectorConeGeo: THREE.ConeGeometry;
  adaMultiToolJawGeo: THREE.BufferGeometry;
  adaBlasterReceiverGeo: THREE.BoxGeometry;
  adaBlasterProngGeo: THREE.BufferGeometry;
  adaBlasterMuzzleTipGeo: THREE.BufferGeometry;
  adaArcOverdriveFinGeo: THREE.BufferGeometry;
  adaArcRailExtGeo: THREE.BoxGeometry;

  // Personal Companion Tilt-Rotor Micro-Drone geometries
  personalFuselageGeo: THREE.BufferGeometry;
  personalCanopyGeo: THREE.BufferGeometry;
  personalSquadCrestGeo: THREE.BufferGeometry;
  personalNoseVisorGeo: THREE.BufferGeometry;
  personalWingBoomGeo: THREE.BufferGeometry;
  personalRotorDuctGeo: THREE.BufferGeometry;
  personalDuctLipGeo: THREE.TorusGeometry;
  personalMotorPodGeo: THREE.BufferGeometry;
  personalRotorSpinnerGeo: THREE.BufferGeometry;
  personalRotorBladeGeo: THREE.BoxGeometry;
  personalRotorBlurGeo: THREE.CylinderGeometry;
  personalCargoClawGeo: THREE.BufferGeometry;
  personalMk2CanardGeo: THREE.BufferGeometry;
  personalMk2WingletGeo: THREE.BufferGeometry;
  personalMk2ProngGeo: THREE.BufferGeometry;

  // Autonomous AIC Grid Logistics Tilt-Rotor Drone geometries
  gridFuselageGeo: THREE.BufferGeometry;
  gridCanopyGeo: THREE.BufferGeometry;
  gridTailFinGeo: THREE.BufferGeometry;
  gridNoseVisorGeo: THREE.BufferGeometry;
  gridWingBoomGeo: THREE.BufferGeometry;
  gridRotorDuctGeo: THREE.BufferGeometry;
  gridDuctLipGeo: THREE.TorusGeometry;
  gridMotorPodGeo: THREE.BufferGeometry;
  gridRotorSpinnerGeo: THREE.BufferGeometry;
  gridRotorBladeGeo: THREE.BoxGeometry;
  gridRotorBlurGeo: THREE.CylinderGeometry;
  gridClampRailGeo: THREE.BoxGeometry;
  gridCargoClawGeo: THREE.BufferGeometry;
  gridMk2CanardGeo: THREE.BufferGeometry;
  gridMk2StrakeGeo: THREE.BufferGeometry;
  gridMk2ProngGeo: THREE.BufferGeometry;

  // Shared VFX helper primitive
  unitBeamCylGeo: THREE.CylinderGeometry;

  // Shared non-atlas materials (cached once across all instances)
  exoRingMat: THREE.MeshBasicMaterial;
  botHoverRingMat: THREE.MeshBasicMaterial;
  cyanJetOuterMat: THREE.MeshBasicMaterial;
  cyanJetCoreMat: THREE.MeshBasicMaterial;
  exoJetPlumeMat: THREE.MeshBasicMaterial;
  cyanGlowPipMat: THREE.MeshStandardMaterial;
  amberGlowPipMat: THREE.MeshStandardMaterial;
  holoScanBarMat: THREE.MeshBasicMaterial;
  holoAlertBrowMat: THREE.MeshBasicMaterial;
  holoProjectorMat: THREE.MeshBasicMaterial;
  holoBeamConeMat: THREE.MeshBasicMaterial;
  personalRotorBlurMat: THREE.MeshBasicMaterial;
  gridRotorBlurMat: THREE.MeshBasicMaterial;
  gridWeldOuterMat: THREE.MeshBasicMaterial;
  whiteWeldCoreMat: THREE.MeshBasicMaterial;
}

let cachedAssets: AdaAndDronesSharedAssets | null = null;

function createDownwardConeGeometry(
  radius: number,
  length: number,
  radialSegments: number
): THREE.ConeGeometry {
  const geo = new THREE.ConeGeometry(radius, length, radialSegments, 1, true);
  // Rotate so base ring sits at y = 0 and tip points cleanly downward to y = -length
  geo.rotateX(Math.PI);
  geo.translate(0, -length * 0.5, 0);
  return geo;
}

function createForwardLoftGeometry(
  zMin: number,
  zMax: number,
  rings: readonly LoftRingSpec[],
  radialSegments: number,
  sideCell: CharacterAtlasCellId,
  capCell: CharacterAtlasCellId = sideCell,
  circumferenceFolds = 2,
  closeCaps = true
): THREE.BufferGeometry {
  const geo = createSculptedLoftGeometry(
    zMin,
    zMax,
    rings,
    radialSegments,
    sideCell,
    capCell,
    circumferenceFolds,
    closeCaps
  );
  // Rotate +90 deg around X: y in [zMin..zMax] -> +Z in [zMin..zMax] (tail -> nose),
  // while -oz in loft becomes +Y dorsal camber!
  geo.rotateX(Math.PI * 0.5);
  return geo;
}

function getSharedAdaDroneAssets(): AdaAndDronesSharedAssets {
  if (cachedAssets) return cachedAssets;

  const footRingGeo = new THREE.RingGeometry(0.35, 0.43, 28);
  footRingGeo.rotateX(-Math.PI * 0.5);

  const exoSpeedRingGeo = new THREE.RingGeometry(0.45, 0.51, 28);
  exoSpeedRingGeo.rotateX(-Math.PI * 0.5);

  const botHoverRingGeo = new THREE.TorusGeometry(0.24, 0.016, 8, 28);
  botHoverRingGeo.rotateX(Math.PI * 0.5);

  const nozzleHaloTorusGeo = new THREE.TorusGeometry(0.165, 0.011, 8, 22);
  nozzleHaloTorusGeo.rotateX(Math.PI * 0.5);

  const shoulderMagRingGeo = new THREE.TorusGeometry(0.044, 0.008, 6, 16);
  shoulderMagRingGeo.rotateY(Math.PI * 0.5);

  // 1. ADA-7 Contoured Teardrop Upper Chest Pod ('ada_ceramic_shell')
  const adaUpperChestGeo = createSculptedLoftGeometry(
    -0.025,
    0.245,
    [
      { t: 0.0, rx: 0.104, rz: 0.095, oz: 0.0 },
      { t: 0.18, rx: 0.146, rz: 0.128, oz: 0.006 },
      { t: 0.45, rx: 0.194, rz: 0.166, oz: 0.015 },
      { t: 0.66, rx: 0.204, rz: 0.172, oz: 0.018 },
      { t: 0.85, rx: 0.172, rz: 0.145, oz: 0.01 },
      { t: 1.0, rx: 0.112, rz: 0.104, oz: 0.004 },
    ],
    18,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  // Contoured front sternum plate showing 'ada_ceramic_shell' gold trim & dual cyan pips dead-center
  const adaBreastplateGeo = createCurvedVisorGeometry(
    0.215,
    0.155,
    0.16,
    1.04,
    0.016,
    10,
    8,
    'ada_ceramic_shell'
  );

  // Compact dorsal power module ('drone_aero_carbon') + glowing cyan plasma spine ('carbine_weapon_housing')
  const adaDorsalPackGeo = createSculptedLoftGeometry(
    0.015,
    0.215,
    [
      { t: 0.0, rx: 0.088, rz: 0.031 },
      { t: 0.22, rx: 0.118, rz: 0.042 },
      { t: 0.78, rx: 0.122, rz: 0.043 },
      { t: 1.0, rx: 0.092, rz: 0.032 },
    ],
    12,
    'drone_aero_carbon',
    'ada_ceramic_shell',
    2,
    true
  );

  const adaDorsalSpineGeo = createCharUvBox(0.062, 0.138, 0.042, {
    all: 'drone_aero_carbon',
    nz: 'carbine_weapon_housing',
  });

  // Tailored neckerchief collar + golden-trimmed expedition capelet ('squad_cloth_banner')
  const adaCollarWrapGeo = createSculptedLoftGeometry(
    0.216,
    0.262,
    [
      { t: 0.0, rx: 0.144, rz: 0.136, oz: 0.006 },
      { t: 0.55, rx: 0.136, rz: 0.128, oz: 0.008 },
      { t: 1.0, rx: 0.122, rz: 0.116, oz: 0.008 },
    ],
    14,
    'squad_cloth_banner',
    'squad_cloth_banner',
    2,
    true
  );

  const adaCapeletFrontGeo = createClothPanelGeometry(
    0.19,
    0.115,
    0.105,
    0.016,
    0.022,
    5,
    'squad_cloth_banner'
  );

  const adaCapeletBackGeo = createClothPanelGeometry(
    0.25,
    0.355,
    0.162,
    0.018,
    -0.068,
    6,
    'squad_cloth_banner'
  );

  const adaCapeletEpauletGeo = createClothPanelGeometry(
    0.11,
    0.15,
    0.105,
    0.015,
    0.018,
    4,
    'squad_cloth_banner'
  );

  // Articulated narrow waist gyro-gimbal ('pioneer_boot_greave' + 'pioneer_leather_gear' brass ring)
  const adaWaistSpindleGeo = createSculptedLoftGeometry(
    -0.038,
    0.038,
    [
      { t: 0.0, rx: 0.098, rz: 0.092 },
      { t: 0.5, rx: 0.078, rz: 0.074 },
      { t: 1.0, rx: 0.096, rz: 0.09 },
    ],
    12,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const adaWaistGimbalRingGeo = remapGeometryToCharCell(
    new THREE.TorusGeometry(0.126, 0.015, 8, 22),
    'pioneer_leather_gear',
    false
  );
  adaWaistGimbalRingGeo.rotateX(Math.PI * 0.5);

  // Flared, fluted 12-sided lower vector-thruster bell skirt ('ada_ceramic_shell' + dark carbon inner nozzle)
  const adaLowerSkirtGeo = createSculptedLoftGeometry(
    -0.215,
    0.008,
    [
      { t: 0.0, rx: 0.246, rz: 0.234, oz: -0.006 },
      { t: 0.14, rx: 0.254, rz: 0.242, oz: -0.005 },
      { t: 0.42, rx: 0.212, rz: 0.202, oz: -0.003 },
      { t: 0.74, rx: 0.152, rz: 0.144, oz: 0.0 },
      { t: 1.0, rx: 0.112, rz: 0.106, oz: 0.0 },
    ],
    12,
    'ada_ceramic_shell',
    'drone_aero_carbon',
    2,
    true
  );

  const adaInnerNozzleGeo = createSculptedLoftGeometry(
    -0.248,
    -0.12,
    [
      { t: 0.0, rx: 0.178, rz: 0.17 },
      { t: 0.5, rx: 0.154, rz: 0.148 },
      { t: 1.0, rx: 0.118, rz: 0.114 },
    ],
    12,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    false
  );

  const adaJetOuterConeGeo = createDownwardConeGeometry(0.135, 0.34, 12);
  const adaJetInnerConeGeo = createDownwardConeGeometry(0.072, 0.22, 10);

  // Twin auxiliary side-skirt turbo pods ('exo_boots')
  const adaSideTurboCowlGeo = createSculptedLoftGeometry(
    -0.068,
    0.068,
    [
      { t: 0.0, rx: 0.044, rz: 0.056 },
      { t: 0.45, rx: 0.048, rz: 0.062 },
      { t: 1.0, rx: 0.032, rz: 0.042 },
    ],
    8,
    'ada_ceramic_shell',
    'drone_aero_carbon',
    2,
    true
  );

  const adaSideTurboCoreGeo = createSculptedLoftGeometry(
    -0.088,
    -0.045,
    [
      { t: 0.0, rx: 0.036, rz: 0.044 },
      { t: 1.0, rx: 0.03, rz: 0.038 },
    ],
    8,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  const adaExoPlumeConeGeo = createDownwardConeGeometry(0.038, 0.19, 8);

  // Dorsal magnetic zipline sky-clamp ('drone_aero_carbon' curved gantry + 'pioneer_leather_gear' clamp)
  const adaSkyGantryArchGeo = createSculptedLoftGeometry(
    0.15,
    0.545,
    [
      { t: 0.0, rx: 0.026, rz: 0.028, oz: -0.215 },
      { t: 0.35, rx: 0.024, rz: 0.026, oz: -0.245 },
      { t: 0.72, rx: 0.022, rz: 0.025, oz: -0.195 },
      { t: 0.9, rx: 0.022, rz: 0.026, oz: -0.095 },
      { t: 1.0, rx: 0.026, rz: 0.03, oz: -0.01 },
    ],
    8,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  const adaSkyClampBodyGeo = createCharUvBox(0.086, 0.068, 0.096, {
    all: 'pioneer_leather_gear',
    py: 'ada_ceramic_shell',
  });

  const adaSkyClampJawGeo = createTaperedClawOrHornGeometry(
    0.068,
    0.016,
    0.018,
    -0.018,
    0,
    5,
    'ada_ceramic_shell'
  );

  // 2. ADA-7 Expressive Rounded Head Pod + Doubly-Curved OLED Face Screen
  const adaNeckJointGeo = createSculptedLoftGeometry(
    -0.024,
    0.022,
    [
      { t: 0.0, rx: 0.072, rz: 0.07 },
      { t: 0.5, rx: 0.064, rz: 0.062 },
      { t: 1.0, rx: 0.076, rz: 0.074 },
    ],
    10,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const adaHeadPodGeo = createSculptedLoftGeometry(
    0.0,
    0.234,
    [
      { t: 0.0, rx: 0.112, rz: 0.098, oz: 0.0 },
      { t: 0.18, rx: 0.154, rz: 0.132, oz: 0.004 },
      { t: 0.46, rx: 0.17, rz: 0.142, oz: 0.006 },
      { t: 0.7, rx: 0.158, rz: 0.132, oz: 0.004 },
      { t: 0.84, rx: 0.122, rz: 0.104, oz: 0.0 },
      { t: 0.92, rx: 0.072, rz: 0.062, oz: -0.003 },
      { t: 0.98, rx: 0.032, rz: 0.028, oz: -0.004 },
      { t: 1.0, rx: 0.008, rz: 0.008, oz: -0.004 },
    ],
    18,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  // Recessed cowling behind the curved OLED visor so side profiles seal cleanly with zero Z-fighting
  const adaVisorCowlGeo = createForwardLoftGeometry(
    0.055,
    0.121,
    [
      { t: 0.0, rx: 0.132, rz: 0.094 },
      { t: 0.65, rx: 0.128, rz: 0.092 },
      { t: 1.0, rx: 0.123, rz: 0.089 },
    ],
    14,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  // Doubly-curved 3D OLED face screen facing +Z ('ada_oled_face' in charVisorMat)
  const adaOledVisorGeo = createCurvedVisorGeometry(
    0.246,
    0.178,
    0.165,
    1.18,
    0.016,
    14,
    10,
    'ada_oled_face'
  );

  const adaScanVisorBarGeo = createCurvedVisorGeometry(
    0.212,
    0.015,
    0.17,
    1.08,
    0.004,
    12,
    2,
    'pioneer_visor_hud'
  );

  const adaCombatBrowGeo = new THREE.BoxGeometry(0.076, 0.015, 0.012);

  // Side headphone rotary sensor pods
  const adaHeadphoneDrumGeo = createSculptedLoftGeometry(
    -0.018,
    0.018,
    [
      { t: 0.0, rx: 0.056, rz: 0.056 },
      { t: 0.5, rx: 0.06, rz: 0.06 },
      { t: 1.0, rx: 0.052, rz: 0.052 },
    ],
    12,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );
  adaHeadphoneDrumGeo.rotateZ(Math.PI * 0.5);

  const adaHeadphoneRingGeo = remapGeometryToCharCell(
    new THREE.TorusGeometry(0.054, 0.0085, 8, 18),
    'pioneer_leather_gear',
    false
  );
  adaHeadphoneRingGeo.rotateY(Math.PI * 0.5);

  // Articulated Twin Telemetry "Bunny-Ear" Antennae
  const adaEarHingeGeo = createSculptedLoftGeometry(
    0.0,
    0.042,
    [
      { t: 0.0, rx: 0.032, rz: 0.038 },
      { t: 1.0, rx: 0.026, rz: 0.032 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const adaEarBladeLGeo = createTaperedClawOrHornGeometry(
    0.275,
    0.034,
    0.022,
    -0.046,
    -0.024,
    8,
    'ada_ceramic_shell'
  );
  const adaEarBladeRGeo = createTaperedClawOrHornGeometry(
    0.275,
    0.034,
    0.022,
    -0.046,
    0.024,
    8,
    'ada_ceramic_shell'
  );

  const adaEarFinTipLGeo = createTaperedClawOrHornGeometry(
    0.135,
    0.022,
    0.016,
    -0.028,
    -0.012,
    6,
    'drone_aero_carbon'
  );
  const adaEarFinTipRGeo = createTaperedClawOrHornGeometry(
    0.135,
    0.022,
    0.016,
    -0.028,
    0.012,
    6,
    'drone_aero_carbon'
  );

  const pipOctaGeo = new THREE.OctahedronGeometry(1, 0);
  const jointSphereGeo = remapGeometryToCharCell(
    new THREE.SphereGeometry(1, 10, 8),
    'pioneer_boot_greave',
    true
  );

  // 3. Floating Magnetic Shoulder Pods & Multi-Jointed Servo Arms
  const adaShoulderPodGeo = createSculptedLoftGeometry(
    -0.056,
    0.068,
    [
      { t: 0.0, rx: 0.042, rz: 0.058 },
      { t: 0.45, rx: 0.058, rz: 0.078 },
      { t: 0.82, rx: 0.052, rz: 0.068 },
      { t: 1.0, rx: 0.032, rz: 0.044 },
    ],
    10,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  const adaUpperArmStrutGeo = createSculptedLoftGeometry(
    -0.105,
    0.0,
    [
      { t: 0.0, rx: 0.026, rz: 0.028 },
      { t: 0.5, rx: 0.032, rz: 0.034 },
      { t: 1.0, rx: 0.028, rz: 0.03 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const adaForearmGauntletGeo = createForwardLoftGeometry(
    0.0,
    0.165,
    [
      { t: 0.0, rx: 0.034, rz: 0.036 },
      { t: 0.45, rx: 0.046, rz: 0.048 },
      { t: 0.85, rx: 0.042, rz: 0.044 },
      { t: 1.0, rx: 0.034, rz: 0.036 },
    ],
    10,
    'ada_ceramic_shell',
    'drone_aero_carbon',
    2,
    true
  );

  const adaProjectorOuterRingGeo = remapGeometryToCharCell(
    new THREE.TorusGeometry(0.058, 0.009, 8, 20),
    'ada_ceramic_shell',
    false
  );

  const adaProjectorInnerRingGeo = new THREE.TorusGeometry(0.038, 0.0055, 6, 18);

  const adaHoloProjectorConeGeo = new THREE.ConeGeometry(0.075, 0.16, 14, 1, true);
  adaHoloProjectorConeGeo.rotateX(-Math.PI * 0.5);
  adaHoloProjectorConeGeo.translate(0, 0, 0.08);

  const adaMultiToolJawGeo = createTaperedClawOrHornGeometry(
    0.095,
    0.015,
    0.012,
    -0.024,
    0,
    6,
    'pioneer_leather_gear'
  );
  adaMultiToolJawGeo.rotateX(Math.PI * 0.5);

  // Right Arm Twin-Prong Arc-Blaster ('carbine_weapon_housing')
  const adaBlasterReceiverGeo = createCharUvBox(0.082, 0.094, 0.235, {
    px: 'carbine_weapon_housing',
    nx: 'carbine_weapon_housing',
    py: 'carbine_weapon_housing',
    ny: 'drone_aero_carbon',
    pz: 'drone_aero_carbon',
    nz: 'ada_ceramic_shell',
  });

  const adaBlasterProngGeo = createForwardLoftGeometry(
    0.0,
    0.155,
    [
      { t: 0.0, rx: 0.016, rz: 0.022 },
      { t: 0.65, rx: 0.014, rz: 0.018 },
      { t: 1.0, rx: 0.008, rz: 0.012 },
    ],
    8,
    'ada_ceramic_shell',
    'drone_aero_carbon',
    2,
    true
  );

  const adaBlasterMuzzleTipGeo = createForwardLoftGeometry(
    -0.035,
    0.045,
    [
      { t: 0.0, rx: 0.024, rz: 0.024 },
      { t: 0.6, rx: 0.028, rz: 0.028 },
      { t: 1.0, rx: 0.018, rz: 0.018 },
    ],
    10,
    'pioneer_leather_gear',
    'pioneer_leather_gear',
    2,
    true
  );

  const adaArcOverdriveFinGeo = createTaperedClawOrHornGeometry(
    0.142,
    0.022,
    0.016,
    -0.034,
    0,
    6,
    'carbine_weapon_housing'
  );

  const adaArcRailExtGeo = new THREE.BoxGeometry(0.02, 0.016, 0.065);

  // 4. Personal Companion Tilt-Rotor Micro-Drone Geometries
  const personalFuselageGeo = createForwardLoftGeometry(
    -0.215,
    0.215,
    [
      { t: 0.0, rx: 0.022, rz: 0.018, oz: -0.012 },
      { t: 0.16, rx: 0.062, rz: 0.044, oz: -0.008 },
      { t: 0.44, rx: 0.104, rz: 0.066, oz: -0.004 },
      { t: 0.72, rx: 0.108, rz: 0.068, oz: -0.002 },
      { t: 0.9, rx: 0.078, rz: 0.052, oz: 0.004 },
      { t: 1.0, rx: 0.032, rz: 0.026, oz: 0.008 },
    ],
    14,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  const personalCanopyGeo = createForwardLoftGeometry(
    -0.145,
    0.155,
    [
      { t: 0.0, rx: 0.028, rz: 0.016, oz: -0.042 },
      { t: 0.28, rx: 0.072, rz: 0.036, oz: -0.052 },
      { t: 0.65, rx: 0.084, rz: 0.042, oz: -0.054 },
      { t: 0.9, rx: 0.058, rz: 0.028, oz: -0.042 },
      { t: 1.0, rx: 0.024, rz: 0.014, oz: -0.032 },
    ],
    12,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  const personalSquadCrestGeo = createForwardLoftGeometry(
    -0.155,
    0.045,
    [
      { t: 0.0, rx: 0.014, rz: 0.022, oz: -0.068 },
      { t: 0.45, rx: 0.036, rz: 0.024, oz: -0.082 },
      { t: 1.0, rx: 0.022, rz: 0.014, oz: -0.076 },
    ],
    8,
    'squad_cloth_banner',
    'squad_cloth_banner',
    2,
    true
  );

  const personalNoseVisorGeo = createCurvedVisorGeometry(
    0.118,
    0.046,
    0.085,
    1.15,
    0.008,
    8,
    6,
    'pioneer_visor_hud'
  );

  const personalWingBoomGeo = createForwardLoftGeometry(
    0.0,
    0.215,
    [
      { t: 0.0, rx: 0.026, rz: 0.014 },
      { t: 0.55, rx: 0.022, rz: 0.012 },
      { t: 1.0, rx: 0.018, rz: 0.011 },
    ],
    8,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  const personalRotorDuctGeo = createSculptedLoftGeometry(
    -0.028,
    0.028,
    [
      { t: 0.0, rx: 0.112, rz: 0.112 },
      { t: 0.5, rx: 0.121, rz: 0.121 },
      { t: 1.0, rx: 0.114, rz: 0.114 },
    ],
    16,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    false
  );

  const personalDuctLipGeo = remapGeometryToCharCell(
    new THREE.TorusGeometry(0.114, 0.009, 6, 18),
    'ada_ceramic_shell',
    false
  );
  personalDuctLipGeo.rotateX(Math.PI * 0.5);

  const personalMotorPodGeo = createSculptedLoftGeometry(
    -0.038,
    0.024,
    [
      { t: 0.0, rx: 0.022, rz: 0.028 },
      { t: 0.6, rx: 0.03, rz: 0.034 },
      { t: 1.0, rx: 0.024, rz: 0.024 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const personalRotorSpinnerGeo = createSculptedLoftGeometry(
    0.0,
    0.032,
    [
      { t: 0.0, rx: 0.022, rz: 0.022 },
      { t: 0.65, rx: 0.014, rz: 0.014 },
      { t: 1.0, rx: 0.003, rz: 0.003 },
    ],
    8,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  const personalRotorBladeGeo = createCharUvBox(0.098, 0.006, 0.022, 'drone_aero_carbon');
  personalRotorBladeGeo.translate(0.052, 0, 0);

  const personalRotorBlurGeo = new THREE.CylinderGeometry(0.105, 0.105, 0.005, 16);

  const personalCargoClawGeo = createTaperedClawOrHornGeometry(
    0.078,
    0.014,
    0.016,
    0.022,
    0,
    6,
    'pioneer_leather_gear'
  );
  personalCargoClawGeo.rotateX(Math.PI);

  const personalMk2CanardGeo = createTaperedClawOrHornGeometry(
    0.128,
    0.007,
    0.03,
    -0.036,
    0,
    5,
    'drone_aero_carbon'
  );

  const personalMk2WingletGeo = createTaperedClawOrHornGeometry(
    0.118,
    0.007,
    0.028,
    -0.032,
    0,
    5,
    'squad_cloth_banner'
  );

  const personalMk2ProngGeo = createTaperedClawOrHornGeometry(
    0.088,
    0.014,
    0.014,
    -0.018,
    0,
    5,
    'carbine_weapon_housing'
  );
  personalMk2ProngGeo.rotateX(Math.PI);

  // 5. Autonomous AIC Grid Logistics Tilt-Rotor Aircraft Geometries
  const gridFuselageGeo = createForwardLoftGeometry(
    -0.265,
    0.265,
    [
      { t: 0.0, rx: 0.028, rz: 0.022, oz: -0.018 },
      { t: 0.16, rx: 0.078, rz: 0.054, oz: -0.012 },
      { t: 0.42, rx: 0.128, rz: 0.08, oz: -0.004 },
      { t: 0.72, rx: 0.134, rz: 0.084, oz: -0.002 },
      { t: 0.9, rx: 0.096, rz: 0.062, oz: 0.006 },
      { t: 1.0, rx: 0.038, rz: 0.03, oz: 0.012 },
    ],
    16,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  const gridCanopyGeo = createForwardLoftGeometry(
    -0.185,
    0.19,
    [
      { t: 0.0, rx: 0.034, rz: 0.02, oz: -0.052 },
      { t: 0.28, rx: 0.09, rz: 0.044, oz: -0.066 },
      { t: 0.66, rx: 0.104, rz: 0.05, oz: -0.068 },
      { t: 0.9, rx: 0.072, rz: 0.034, oz: -0.052 },
      { t: 1.0, rx: 0.03, rz: 0.018, oz: -0.038 },
    ],
    14,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  const gridTailFinGeo = createTaperedClawOrHornGeometry(
    0.118,
    0.008,
    0.036,
    -0.038,
    0,
    5,
    'drone_aero_carbon'
  );

  const gridNoseVisorGeo = createCurvedVisorGeometry(
    0.156,
    0.056,
    0.105,
    1.22,
    0.01,
    10,
    6,
    'pioneer_visor_hud'
  );

  const gridWingBoomGeo = createForwardLoftGeometry(
    0.0,
    0.275,
    [
      { t: 0.0, rx: 0.034, rz: 0.018 },
      { t: 0.55, rx: 0.028, rz: 0.015 },
      { t: 1.0, rx: 0.022, rz: 0.013 },
    ],
    8,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    true
  );

  const gridRotorDuctGeo = createSculptedLoftGeometry(
    -0.034,
    0.034,
    [
      { t: 0.0, rx: 0.138, rz: 0.138 },
      { t: 0.5, rx: 0.148, rz: 0.148 },
      { t: 1.0, rx: 0.14, rz: 0.14 },
    ],
    18,
    'drone_aero_carbon',
    'drone_aero_carbon',
    2,
    false
  );

  const gridDuctLipGeo = remapGeometryToCharCell(
    new THREE.TorusGeometry(0.14, 0.011, 6, 20),
    'ada_ceramic_shell',
    false
  );
  gridDuctLipGeo.rotateX(Math.PI * 0.5);

  const gridMotorPodGeo = createSculptedLoftGeometry(
    -0.046,
    0.028,
    [
      { t: 0.0, rx: 0.028, rz: 0.034 },
      { t: 0.6, rx: 0.036, rz: 0.042 },
      { t: 1.0, rx: 0.03, rz: 0.03 },
    ],
    8,
    'pioneer_boot_greave',
    'pioneer_boot_greave',
    2,
    true
  );

  const gridRotorSpinnerGeo = createSculptedLoftGeometry(
    0.0,
    0.038,
    [
      { t: 0.0, rx: 0.026, rz: 0.026 },
      { t: 0.65, rx: 0.016, rz: 0.016 },
      { t: 1.0, rx: 0.004, rz: 0.004 },
    ],
    8,
    'ada_ceramic_shell',
    'ada_ceramic_shell',
    2,
    true
  );

  const gridRotorBladeGeo = createCharUvBox(0.122, 0.007, 0.026, 'drone_aero_carbon');
  gridRotorBladeGeo.translate(0.064, 0, 0);

  const gridRotorBlurGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.006, 18);

  const gridClampRailGeo = createCharUvBox(0.215, 0.024, 0.034, 'pioneer_leather_gear');

  const gridCargoClawGeo = createTaperedClawOrHornGeometry(
    0.098,
    0.018,
    0.02,
    0.028,
    0,
    6,
    'pioneer_leather_gear'
  );
  gridCargoClawGeo.rotateX(Math.PI);

  const gridMk2CanardGeo = createTaperedClawOrHornGeometry(
    0.158,
    0.008,
    0.036,
    -0.044,
    0,
    5,
    'drone_aero_carbon'
  );

  const gridMk2StrakeGeo = createTaperedClawOrHornGeometry(
    0.142,
    0.008,
    0.032,
    -0.038,
    0,
    5,
    'ada_ceramic_shell'
  );

  const gridMk2ProngGeo = createTaperedClawOrHornGeometry(
    0.105,
    0.016,
    0.016,
    -0.022,
    0,
    5,
    'carbine_weapon_housing'
  );
  gridMk2ProngGeo.rotateX(Math.PI);

  const unitBeamCylGeo = new THREE.CylinderGeometry(1, 1, 1, 12);

  cachedAssets = {
    footRingGeo,
    exoSpeedRingGeo,
    botHoverRingGeo,
    nozzleHaloTorusGeo,
    shoulderMagRingGeo,

    adaUpperChestGeo,
    adaBreastplateGeo,
    adaDorsalPackGeo,
    adaDorsalSpineGeo,
    adaCollarWrapGeo,
    adaCapeletFrontGeo,
    adaCapeletBackGeo,
    adaCapeletEpauletGeo,
    adaWaistSpindleGeo,
    adaWaistGimbalRingGeo,
    adaLowerSkirtGeo,
    adaInnerNozzleGeo,
    adaJetOuterConeGeo,
    adaJetInnerConeGeo,
    adaSideTurboCowlGeo,
    adaSideTurboCoreGeo,
    adaExoPlumeConeGeo,

    adaSkyGantryArchGeo,
    adaSkyClampBodyGeo,
    adaSkyClampJawGeo,

    adaNeckJointGeo,
    adaHeadPodGeo,
    adaVisorCowlGeo,
    adaOledVisorGeo,
    adaScanVisorBarGeo,
    adaCombatBrowGeo,
    adaHeadphoneDrumGeo,
    adaHeadphoneRingGeo,
    adaEarHingeGeo,
    adaEarBladeLGeo,
    adaEarBladeRGeo,
    adaEarFinTipLGeo,
    adaEarFinTipRGeo,
    pipOctaGeo,
    jointSphereGeo,

    adaShoulderPodGeo,
    adaUpperArmStrutGeo,
    adaForearmGauntletGeo,
    adaProjectorOuterRingGeo,
    adaProjectorInnerRingGeo,
    adaHoloProjectorConeGeo,
    adaMultiToolJawGeo,
    adaBlasterReceiverGeo,
    adaBlasterProngGeo,
    adaBlasterMuzzleTipGeo,
    adaArcOverdriveFinGeo,
    adaArcRailExtGeo,

    personalFuselageGeo,
    personalCanopyGeo,
    personalSquadCrestGeo,
    personalNoseVisorGeo,
    personalWingBoomGeo,
    personalRotorDuctGeo,
    personalDuctLipGeo,
    personalMotorPodGeo,
    personalRotorSpinnerGeo,
    personalRotorBladeGeo,
    personalRotorBlurGeo,
    personalCargoClawGeo,
    personalMk2CanardGeo,
    personalMk2WingletGeo,
    personalMk2ProngGeo,

    gridFuselageGeo,
    gridCanopyGeo,
    gridTailFinGeo,
    gridNoseVisorGeo,
    gridWingBoomGeo,
    gridRotorDuctGeo,
    gridDuctLipGeo,
    gridMotorPodGeo,
    gridRotorSpinnerGeo,
    gridRotorBladeGeo,
    gridRotorBlurGeo,
    gridClampRailGeo,
    gridCargoClawGeo,
    gridMk2CanardGeo,
    gridMk2StrakeGeo,
    gridMk2ProngGeo,

    unitBeamCylGeo,

    exoRingMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    botHoverRingMat: new THREE.MeshBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    cyanJetOuterMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.54,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    cyanJetCoreMat: new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    exoJetPlumeMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.66,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    cyanGlowPipMat: new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.92,
      roughness: 0.28,
      metalness: 0.2,
    }),
    amberGlowPipMat: new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: 0xd97706,
      emissiveIntensity: 0.88,
      roughness: 0.28,
      metalness: 0.18,
    }),
    holoScanBarMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    holoAlertBrowMat: new THREE.MeshBasicMaterial({
      color: 0xea580c,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    }),
    holoProjectorMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.76,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    holoBeamConeMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    personalRotorBlurMat: new THREE.MeshBasicMaterial({
      color: 0xd6b88a,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    gridRotorBlurMat: new THREE.MeshBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    gridWeldOuterMat: new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    whiteWeldCoreMat: new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  };

  return cachedAssets;
}

interface FactorioBotMaterialPalette {
  ochreShellMat: THREE.MeshStandardMaterial;
  castIronMat: THREE.MeshStandardMaterial;
  castIronDoubleMat: THREE.MeshStandardMaterial;
  amberVisorMat: THREE.MeshStandardMaterial;
}

const sharedGridBotMatsCache = new WeakMap<
  CharacterMaterialSet,
  FactorioBotMaterialPalette
>();

function createFactorioBotMaterials(
  charMats: CharacterMaterialSet
): FactorioBotMaterialPalette {
  const ochreShellMat = charMats.charSuitMat.clone();
  ochreShellMat.color.setHex(0xb87a28);
  ochreShellMat.roughness = 0.78;
  ochreShellMat.metalness = 0.36;
  ochreShellMat.emissiveMap = null;
  ochreShellMat.emissive.setHex(0x000000);
  ochreShellMat.emissiveIntensity = 0;
  ochreShellMat.customProgramCacheKey = () => 'factorio-bot-ochre-shell';
  ochreShellMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  float shellLum = clamp( dot( sampledDiffuseColor.rgb, vec3( 0.33, 0.44, 0.23 ) ), 0.18, 1.08 );
  diffuseColor.rgb *= vec3( shellLum );
#endif`
    );
  };

  const applyCastIronLivery = (
    mat: THREE.MeshStandardMaterial,
    cacheKey: string
  ): void => {
    mat.color.setHex(0x4a443d);
    mat.roughness = 0.72;
    mat.metalness = 0.56;
    mat.emissiveMap = null;
    mat.emissive.setHex(0x000000);
    mat.emissiveIntensity = 0;
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  float ironLum = clamp( dot( sampledDiffuseColor.rgb, vec3( 0.30, 0.45, 0.25 ) ) * 1.45 + 0.38, 0.42, 1.15 );
  diffuseColor.rgb *= vec3( ironLum );
#endif`
      );
    };
  };

  const castIronMat = charMats.charSuitMat.clone();
  applyCastIronLivery(castIronMat, 'factorio-bot-cast-iron');

  const castIronDoubleMat = charMats.charDoubleMat.clone();
  applyCastIronLivery(castIronDoubleMat, 'factorio-bot-cast-iron-double');

  const amberVisorMat = charMats.charVisorMat.clone();
  amberVisorMat.color.setHex(0xffffff);
  amberVisorMat.roughness = 0.26;
  amberVisorMat.metalness = 0.38;
  amberVisorMat.emissive.setHex(0xf59e0b);
  amberVisorMat.emissiveIntensity = 1.35;
  amberVisorMat.customProgramCacheKey = () => 'factorio-bot-amber-oled';
  amberVisorMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv );
  float visorLum = dot( sampledDiffuseColor.rgb, vec3( 0.16, 0.52, 0.32 ) );
  vec3 smokedGlass = mix( vec3( 0.035, 0.028, 0.020 ), vec3( 0.88, 0.46, 0.04 ), smoothstep( 0.14, 0.58, visorLum ) );
  diffuseColor.rgb *= smokedGlass;
#endif`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#ifdef USE_EMISSIVEMAP
  vec4 emissiveColor = texture2D( emissiveMap, vEmissiveMapUv );
  float oledGlow = dot( emissiveColor.rgb, vec3( 0.16, 0.52, 0.32 ) );
  totalEmissiveRadiance *= vec3( oledGlow * 1.45 );
#endif`
      );
  };

  return {
    ochreShellMat,
    castIronMat,
    castIronDoubleMat,
    amberVisorMat,
  };
}

function getSharedGridBotMaterials(
  charMats: CharacterMaterialSet
): FactorioBotMaterialPalette {
  let cached = sharedGridBotMatsCache.get(charMats);
  if (!cached) {
    cached = createFactorioBotMaterials(charMats);
    sharedGridBotMatsCache.set(charMats, cached);
  }
  return cached;
}

/**
 * Builds the `ADA-7` Field-Support Companion Automaton rig (`isBot: true`) with:
 * - Sculpted teardrop/hourglass `'ada_ceramic_shell'` chassis & golden-trimmed `'squad_cloth_banner'` expedition capelet
 * - Articulated gyro-gimbal waist + flared lower vector-thruster bell skirt + sky-cyan `botJetCone` & ground `botHoverRing`
 * - Rounded head pod with 3D doubly-curved `'ada_oled_face'` screen (`^  ^`), dynamic holo emotion overlay & twin bunny-ear antennae
 * - Floating magnetic shoulder pods, spinning Holographic Build-Projector & Multi-Tool Clamp arm (`botArmL`), and Twin-Prong Arc-Blaster arm (`botArmR`)
 */
export function createAdaAutomatonRig(
  p: PlayerEntity,
  charMats: CharacterMaterialSet
): AdaAutomatonRigInstance {
  const shared = getSharedAdaDroneAssets();
  const disposables: THREE.Material[] = [];

  const botMats = createFactorioBotMaterials(charMats);
  const companionHex = p.color || '#d97706';
  const squadColor = new THREE.Color(companionHex);
  const squadClothMat = createSquadDyedClothMaterial(companionHex);
  squadClothMat.color.multiply(new THREE.Color(0xb8864b));
  const footRingMat = new THREE.MeshBasicMaterial({
    color: squadColor,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  disposables.push(
    squadClothMat,
    footRingMat,
    botMats.ochreShellMat,
    botMats.castIronMat,
    botMats.castIronDoubleMat,
    botMats.amberVisorMat
  );

  const avatarRoot = new THREE.Group();
  avatarRoot.name = `AdaAutomaton_${p.id}`;

  // Ground rings separated cleanly in Y and radius (zero Z-fighting)
  const footRing = new THREE.Mesh(shared.footRingGeo, footRingMat);
  footRing.position.y = 0.03;
  avatarRoot.add(footRing);

  const exoSpeedRing = new THREE.Mesh(shared.exoSpeedRingGeo, shared.exoRingMat);
  exoSpeedRing.position.y = 0.045;
  exoSpeedRing.visible = false;
  avatarRoot.add(exoSpeedRing);

  const botHoverRing = new THREE.Mesh(shared.botHoverRingGeo, shared.botHoverRingMat);
  botHoverRing.position.y = 0.062;
  avatarRoot.add(botHoverRing);

  // Hovering chassis root (hovers gracefully around y = 0.68..0.76)
  const bodyRig = new THREE.Group();
  bodyRig.position.y = 0.72;
  avatarRoot.add(bodyRig);

  // 1. Contoured Teardrop Upper Chest Pod (burnt-ochre steel) + Front Escutcheon + Cast-Iron Dorsal Pack
  const upperChest = new THREE.Mesh(shared.adaUpperChestGeo, botMats.ochreShellMat);
  upperChest.castShadow = true;
  bodyRig.add(upperChest);

  const breastplate = new THREE.Mesh(shared.adaBreastplateGeo, botMats.ochreShellMat);
  breastplate.position.set(0, 0.108, 0.168);
  breastplate.rotation.x = -0.09;
  bodyRig.add(breastplate);

  const dorsalPack = new THREE.Mesh(shared.adaDorsalPackGeo, botMats.castIronMat);
  dorsalPack.position.set(0, -0.018, -0.13);
  dorsalPack.castShadow = true;
  bodyRig.add(dorsalPack);

  const dorsalSpine = new THREE.Mesh(shared.adaDorsalSpineGeo, botMats.castIronMat);
  dorsalSpine.position.set(0, 0.048, -0.158);
  bodyRig.add(dorsalSpine);

  // Weathered field-canvas Expedition Capelet / Neckerchief ('squad_cloth_banner')
  const collarWrap = new THREE.Mesh(shared.adaCollarWrapGeo, squadClothMat);
  collarWrap.castShadow = true;
  bodyRig.add(collarWrap);

  const capeletFront = new THREE.Group();
  capeletFront.position.set(0, 0.232, 0.126);
  capeletFront.rotation.x = -0.36;
  const capeletBibMesh = new THREE.Mesh(shared.adaCapeletFrontGeo, squadClothMat);
  capeletFront.add(capeletBibMesh);
  bodyRig.add(capeletFront);

  const capeletBack = new THREE.Group();
  capeletBack.position.set(0, 0.244, -0.144);
  capeletBack.rotation.x = 0.7;
  const capeletBackMesh = new THREE.Mesh(shared.adaCapeletBackGeo, squadClothMat);
  capeletBackMesh.castShadow = true;
  capeletBack.add(capeletBackMesh);
  bodyRig.add(capeletBack);

  for (const sx of [-1, 1]) {
    const epaulet = new THREE.Mesh(shared.adaCapeletEpauletGeo, squadClothMat);
    epaulet.position.set(sx * 0.138, 0.234, 0.008);
    epaulet.rotation.set(-0.52, sx * Math.PI * 0.5, 0, 'YXZ');
    bodyRig.add(epaulet);
  }

  // 2. Articulated Narrow Waist Gyro-Gimbal + Dark Oiled Cast-Iron Vector-Thruster Bell Skirt
  const waistGimbal = new THREE.Group();
  waistGimbal.position.set(0, -0.045, 0);
  bodyRig.add(waistGimbal);

  const waistSpindle = new THREE.Mesh(shared.adaWaistSpindleGeo, botMats.castIronMat);
  waistGimbal.add(waistSpindle);

  const gimbalRing = new THREE.Mesh(shared.adaWaistGimbalRingGeo, botMats.castIronMat);
  waistGimbal.add(gimbalRing);

  const lowerSkirtGroup = new THREE.Group();
  lowerSkirtGroup.position.set(0, -0.02, 0);
  waistGimbal.add(lowerSkirtGroup);

  const lowerSkirt = new THREE.Mesh(shared.adaLowerSkirtGeo, botMats.castIronMat);
  lowerSkirt.castShadow = true;
  lowerSkirtGroup.add(lowerSkirt);

  const innerNozzle = new THREE.Mesh(shared.adaInnerNozzleGeo, botMats.castIronDoubleMat);
  lowerSkirtGroup.add(innerNozzle);

  const nozzleHalo = new THREE.Mesh(shared.nozzleHaloTorusGeo, shared.cyanGlowPipMat);
  nozzleHalo.position.y = -0.228;
  lowerSkirtGroup.add(nozzleHalo);

  // Pulsing warm industrial amber thruster plume ('botJetCone' with incandescent inner core)
  const botJetCone = new THREE.Mesh(shared.adaJetOuterConeGeo, shared.cyanJetOuterMat);
  botJetCone.position.set(0, -0.225, 0);
  const jetInnerCore = new THREE.Mesh(shared.adaJetInnerConeGeo, shared.cyanJetCoreMat);
  botJetCone.add(jetInnerCore);
  lowerSkirtGroup.add(botJetCone);

  // Twin auxiliary side-skirt turbo-nozzles toggled by 'exo_boots'
  const bootThrusters: THREE.Mesh[] = [];
  const exoPlumes: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const turboMount = new THREE.Group();
    turboMount.position.set(sx * 0.232, -0.115, -0.024);
    turboMount.rotation.z = sx * -0.32;
    turboMount.rotation.x = -0.14;

    const turboCowl = new THREE.Mesh(shared.adaSideTurboCowlGeo, botMats.ochreShellMat);
    turboCowl.castShadow = true;
    turboMount.add(turboCowl);

    const turboCore = new THREE.Mesh(shared.adaSideTurboCoreGeo, botMats.castIronMat);
    turboMount.add(turboCore);
    bootThrusters.push(turboCore);

    const exoPlume = new THREE.Mesh(shared.adaExoPlumeConeGeo, shared.exoJetPlumeMat);
    exoPlume.position.set(0, -0.082, 0);
    exoPlume.visible = false;
    turboMount.add(exoPlume);
    exoPlumes.push(exoPlume);

    lowerSkirtGroup.add(turboMount);
  }

  // 3. Dorsal Magnetic Zipline Sky-Clamp ('harnessGroup')
  const harnessGroup = new THREE.Group();
  const gantryArch = new THREE.Mesh(shared.adaSkyGantryArchGeo, botMats.castIronMat);
  harnessGroup.add(gantryArch);

  const skyClampBody = new THREE.Mesh(shared.adaSkyClampBodyGeo, botMats.castIronMat);
  skyClampBody.position.set(0, 0.548, 0.0);
  harnessGroup.add(skyClampBody);

  for (const sx of [-1, 1]) {
    const clampJaw = new THREE.Mesh(shared.adaSkyClampJawGeo, botMats.ochreShellMat);
    clampJaw.position.set(sx * 0.036, 0.558, 0.0);
    clampJaw.rotation.z = sx * 0.28;
    harnessGroup.add(clampJaw);
  }

  const clampBeacon = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
  clampBeacon.scale.setScalar(0.022);
  clampBeacon.position.set(0, 0.552, 0.056);
  harnessGroup.add(clampBeacon);
  bodyRig.add(harnessGroup);

  // 4. Expressive Rounded Head Pod + Warm Amber OLED Face + Emotion Overlay + Bunny-Ear Antennae
  const botHead = new THREE.Group();
  botHead.position.set(0, 0.274, 0.018);
  bodyRig.add(botHead);

  const neckJoint = new THREE.Mesh(shared.adaNeckJointGeo, botMats.castIronMat);
  neckJoint.position.y = -0.008;
  botHead.add(neckJoint);

  const headPod = new THREE.Mesh(shared.adaHeadPodGeo, botMats.ochreShellMat);
  headPod.castShadow = true;
  botHead.add(headPod);

  // Side headphone-style rotary sensor pods (dark cast-iron + amber pips)
  for (const sx of [-1, 1]) {
    const drum = new THREE.Mesh(shared.adaHeadphoneDrumGeo, botMats.castIronMat);
    drum.position.set(sx * 0.17, 0.112, 0.002);
    botHead.add(drum);

    const brassRing = new THREE.Mesh(shared.adaHeadphoneRingGeo, botMats.ochreShellMat);
    brassRing.position.set(sx * 0.184, 0.112, 0.002);
    botHead.add(brassRing);

    const earPip = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
    earPip.scale.set(0.012, 0.018, 0.018);
    earPip.position.set(sx * 0.194, 0.112, 0.002);
    botHead.add(earPip);
  }

  // Flush dark cast-iron cowling + 3D doubly-curved warm amber OLED face screen facing +Z
  const visorCowl = new THREE.Mesh(shared.adaVisorCowlGeo, botMats.castIronMat);
  visorCowl.position.set(0, 0.112, 0.0);
  botHead.add(visorCowl);

  const oledVisor = new THREE.Mesh(shared.adaOledVisorGeo, botMats.amberVisorMat);
  oledVisor.position.set(0, 0.112, 0.125);
  botHead.add(oledVisor);

  // Dynamic 3D holo emotion overlays strictly proud of the OLED bezel (z >= 0.177 > 0.169 peak)
  const scanVisorBar = new THREE.Mesh(shared.adaScanVisorBarGeo, shared.holoScanBarMat);
  scanVisorBar.position.set(0, 0.112, 0.136);
  scanVisorBar.visible = false;
  botHead.add(scanVisorBar);

  const combatBrowL = new THREE.Mesh(shared.adaCombatBrowGeo, shared.holoAlertBrowMat);
  combatBrowL.position.set(-0.052, 0.148, 0.184);
  combatBrowL.rotation.set(0, -0.18, -0.34, 'YXZ');
  combatBrowL.visible = false;
  botHead.add(combatBrowL);

  const combatBrowR = new THREE.Mesh(shared.adaCombatBrowGeo, shared.holoAlertBrowMat);
  combatBrowR.position.set(0.052, 0.148, 0.184);
  combatBrowR.rotation.set(0, 0.18, 0.34, 'YXZ');
  combatBrowR.visible = false;
  botHead.add(combatBrowR);

  // Articulated Twin Telemetry "Bunny-Ear" Antennae
  const makeBunnyEar = (sx: -1 | 1): THREE.Group => {
    const earPivot = new THREE.Group();
    earPivot.position.set(sx * 0.114, 0.196, -0.018);
    earPivot.rotation.z = sx * -0.24;
    earPivot.rotation.x = -0.16;

    const earHinge = new THREE.Mesh(shared.adaEarHingeGeo, botMats.castIronMat);
    earPivot.add(earHinge);

    const bladeGeo = sx < 0 ? shared.adaEarBladeLGeo : shared.adaEarBladeRGeo;
    const blade = new THREE.Mesh(bladeGeo, botMats.ochreShellMat);
    blade.position.y = 0.028;
    blade.castShadow = true;
    earPivot.add(blade);

    // Trailing cast-iron fin sleeve cleanly behind blade spine
    const finGeo = sx < 0 ? shared.adaEarFinTipLGeo : shared.adaEarFinTipRGeo;
    const finSleeve = new THREE.Mesh(finGeo, botMats.castIronMat);
    finSleeve.position.set(sx * 0.008, 0.152, -0.018);
    earPivot.add(finSleeve);

    const tipBeacon = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
    tipBeacon.scale.setScalar(0.02);
    tipBeacon.position.set(sx * 0.024, 0.305, -0.048);
    earPivot.add(tipBeacon);

    botHead.add(earPivot);
    return earPivot;
  };
  const botEarL = makeBunnyEar(-1);
  const botEarR = makeBunnyEar(1);

  // 5. Left Servo Arm: Floating Burnt-Ochre Shoulder Pod + Amber Build-Projector Ring & Cast-Iron Clamp
  const botArmL = new THREE.Group();
  botArmL.position.set(-0.278, 0.125, 0.01);
  bodyRig.add(botArmL);

  const shoulderPodL = new THREE.Group();
  shoulderPodL.rotation.z = 0.22;
  const shoulderShellL = new THREE.Mesh(shared.adaShoulderPodGeo, botMats.ochreShellMat);
  shoulderShellL.castShadow = true;
  shoulderPodL.add(shoulderShellL);
  const magRingL = new THREE.Mesh(shared.shoulderMagRingGeo, shared.cyanGlowPipMat);
  magRingL.position.set(0.046, 0.006, 0);
  shoulderPodL.add(magRingL);
  botArmL.add(shoulderPodL);

  const upperStrutL = new THREE.Mesh(shared.adaUpperArmStrutGeo, botMats.castIronMat);
  upperStrutL.position.set(-0.012, -0.01, 0.012);
  botArmL.add(upperStrutL);

  const elbowBallL = new THREE.Mesh(shared.jointSphereGeo, botMats.castIronMat);
  elbowBallL.scale.setScalar(0.032);
  elbowBallL.position.set(-0.014, -0.112, 0.018);
  botArmL.add(elbowBallL);

  const forearmL = new THREE.Group();
  forearmL.position.set(-0.014, -0.112, 0.022);
  botArmL.add(forearmL);

  const gauntletL = new THREE.Mesh(shared.adaForearmGauntletGeo, botMats.ochreShellMat);
  gauntletL.castShadow = true;
  forearmL.add(gauntletL);

  const holoProjectorRing = new THREE.Group();
  holoProjectorRing.position.set(0, 0, 0.195);
  const projOuter = new THREE.Mesh(shared.adaProjectorOuterRingGeo, botMats.ochreShellMat);
  const projInner = new THREE.Mesh(shared.adaProjectorInnerRingGeo, shared.holoProjectorMat);
  holoProjectorRing.add(projOuter, projInner);
  for (let n = 0; n < 3; n++) {
    const a = (n / 3) * Math.PI * 2;
    const node = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
    node.scale.setScalar(0.013);
    node.position.set(Math.cos(a) * 0.058, Math.sin(a) * 0.058, 0.008);
    holoProjectorRing.add(node);
  }
  forearmL.add(holoProjectorRing);

  const holoBeamCone = new THREE.Mesh(shared.adaHoloProjectorConeGeo, shared.holoBeamConeMat);
  holoBeamCone.position.set(0, 0, 0.198);
  holoBeamCone.visible = false;
  forearmL.add(holoBeamCone);

  const clampJawL = new THREE.Group();
  clampJawL.position.set(-0.046, 0, 0.162);
  const jawMeshL = new THREE.Mesh(shared.adaMultiToolJawGeo, botMats.castIronMat);
  jawMeshL.rotation.z = -Math.PI * 0.5;
  clampJawL.add(jawMeshL);
  forearmL.add(clampJawL);

  const clampJawR = new THREE.Group();
  clampJawR.position.set(0.046, 0, 0.162);
  const jawMeshR = new THREE.Mesh(shared.adaMultiToolJawGeo, botMats.castIronMat);
  jawMeshR.rotation.z = Math.PI * 0.5;
  clampJawR.add(jawMeshR);
  forearmL.add(clampJawR);

  // 6. Right Servo Arm: Floating Burnt-Ochre Shoulder Pod + Cast-Iron Twin-Prong Arc-Blaster
  const botArmR = new THREE.Group();
  botArmR.position.set(0.278, 0.125, 0.01);
  bodyRig.add(botArmR);

  const shoulderPodR = new THREE.Group();
  shoulderPodR.rotation.z = -0.22;
  const shoulderShellR = new THREE.Mesh(shared.adaShoulderPodGeo, botMats.ochreShellMat);
  shoulderShellR.castShadow = true;
  shoulderPodR.add(shoulderShellR);
  const magRingR = new THREE.Mesh(shared.shoulderMagRingGeo, shared.cyanGlowPipMat);
  magRingR.position.set(-0.046, 0.006, 0);
  shoulderPodR.add(magRingR);
  botArmR.add(shoulderPodR);

  const upperStrutR = new THREE.Mesh(shared.adaUpperArmStrutGeo, botMats.castIronMat);
  upperStrutR.position.set(0.012, -0.01, 0.012);
  botArmR.add(upperStrutR);

  const elbowBallR = new THREE.Mesh(shared.jointSphereGeo, botMats.castIronMat);
  elbowBallR.scale.setScalar(0.032);
  elbowBallR.position.set(0.014, -0.112, 0.018);
  botArmR.add(elbowBallR);

  const forearmR = new THREE.Group();
  forearmR.position.set(0.014, -0.112, 0.022);
  botArmR.add(forearmR);

  const blasterGroup = new THREE.Group();
  forearmR.add(blasterGroup);

  const blasterReceiver = new THREE.Mesh(shared.adaBlasterReceiverGeo, botMats.castIronMat);
  blasterReceiver.position.set(0, 0, 0.125);
  blasterReceiver.castShadow = true;
  blasterGroup.add(blasterReceiver);

  for (const sx of [-1, 1]) {
    const prong = new THREE.Mesh(shared.adaBlasterProngGeo, botMats.castIronMat);
    prong.position.set(sx * 0.034, 0.0, 0.215);
    blasterGroup.add(prong);
  }

  // Central muzzle anchor at bodyRig (x ~ +0.292, y ~ +0.013, z ~ +0.365) matching laser VFX origin
  const carbineTip = new THREE.Mesh(shared.adaBlasterMuzzleTipGeo, botMats.castIronMat);
  carbineTip.position.set(0, 0, 0.332);
  blasterGroup.add(carbineTip);

  // Overdrive fins & extended plasma rail tips ('arc_carbine' unlock)
  const arcUpgradeGroup = new THREE.Group();
  arcUpgradeGroup.visible = false;
  for (const sx of [-1, 1]) {
    const overdriveFin = new THREE.Mesh(shared.adaArcOverdriveFinGeo, botMats.ochreShellMat);
    overdriveFin.position.set(sx * 0.038, 0.028, 0.148);
    overdriveFin.rotation.z = sx * -0.52;
    overdriveFin.rotation.x = -0.35;
    arcUpgradeGroup.add(overdriveFin);

    const railExt = new THREE.Mesh(shared.adaArcRailExtGeo, shared.cyanGlowPipMat);
    railExt.position.set(sx * 0.034, 0.0, 0.388);
    arcUpgradeGroup.add(railExt);
  }
  blasterGroup.add(arcUpgradeGroup);

  return {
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
    waistGimbal,
    lowerSkirtGroup,
    capeletFront,
    capeletBack,
    shoulderPodL,
    shoulderPodR,
    forearmL,
    forearmR,
    holoProjectorRing,
    holoBeamCone,
    clampJawL,
    clampJawR,
    blasterGroup,
    scanVisorBar,
    combatBrowL,
    combatBrowR,
    exoPlumeL: exoPlumes[0],
    exoPlumeR: exoPlumes[1],
    disposables,
  };
}

/**
 * Animates `ADA-7` at 60 FPS across ground hovering, sprinting, zipline sky-clamp riding,
 * Ghost holographic construction (`isConstructing`), and Arc-Blaster combat (`recoilKick`).
 */
export function poseAdaAutomatonRig(
  rig: AdaAutomatonRigInstance,
  moveMag: number,
  onZipline: boolean,
  isConstructing: boolean,
  exoUnlocked: boolean,
  elapsedSec: number,
  dt: number,
  playerOrder: number,
  recoilKick: number
): void {
  const safeDt = Math.min(0.1, Math.max(0.0005, dt));
  const blendFast = 1 - Math.exp(-14 * safeDt);
  const blendMed = 1 - Math.exp(-10 * safeDt);

  const speedNorm = Math.min(1, moveMag);
  const isMoving = speedNorm > 0.05;
  const inCombat = recoilKick > 0.01;

  if (onZipline) {
    rig.botHoverRing.visible = false;
    rig.botJetCone.visible = false;
    rig.exoPlumeL.visible = false;
    rig.exoPlumeR.visible = false;

    const zipSway = Math.sin(elapsedSec * 9.5 + playerOrder) * 0.022;
    rig.bodyRig.position.y += (0.765 - rig.bodyRig.position.y) * blendFast;
    rig.bodyRig.rotation.x += (0.08 + zipSway - rig.bodyRig.rotation.x) * blendFast;
    rig.bodyRig.rotation.z += (Math.cos(elapsedSec * 6.2 + playerOrder) * 0.03 - rig.bodyRig.rotation.z) * blendMed;
  } else {
    rig.botHoverRing.visible = true;
    rig.botJetCone.visible = true;

    const hoverBob = Math.sin(elapsedSec * 4.2 + playerOrder * 1.3) * 0.038;
    const targetHoverY = 0.72 + hoverBob + (exoUnlocked && isMoving ? 0.02 : 0);
    rig.bodyRig.position.y += (targetHoverY - rig.bodyRig.position.y) * blendFast;

    const targetForwardTilt = isMoving
      ? (exoUnlocked ? 0.17 : 0.125) * speedNorm
      : Math.sin(elapsedSec * 2.1 + playerOrder) * 0.018;
    rig.bodyRig.rotation.x += (targetForwardTilt - rig.bodyRig.rotation.x) * blendFast;
    rig.bodyRig.rotation.z += (0 - rig.bodyRig.rotation.z) * blendMed;

    // Thruster plume & ground hover-ring pulse
    const thrustPulse =
      1.0 +
      Math.sin(elapsedSec * 22 + playerOrder) * 0.08 +
      (isMoving ? 0.15 : 0) +
      (exoUnlocked ? 0.08 : 0);
    rig.botHoverRing.scale.setScalar(
      0.96 + Math.sin(elapsedSec * 6.5 + playerOrder) * 0.05 + (isMoving ? 0.08 : 0)
    );
    rig.botJetCone.scale.set(
      thrustPulse,
      0.85 + (isMoving ? 0.36 : 0.08) + Math.sin(elapsedSec * 26) * 0.09,
      thrustPulse
    );

    // Auxiliary side-skirt turbo plumes when Exo-Boots are unlocked
    const showExoPlumes = exoUnlocked;
    rig.exoPlumeL.visible = showExoPlumes;
    rig.exoPlumeR.visible = showExoPlumes;
    if (showExoPlumes) {
      const exoScaleY = (isMoving ? 1.28 : 0.72) + Math.sin(elapsedSec * 28 + playerOrder) * 0.14;
      rig.exoPlumeL.scale.set(1, exoScaleY, 1);
      rig.exoPlumeR.scale.set(1, exoScaleY, 1);
    }
  }

  // Gyro-gimbal waist subtly counter-stabilizes lower thruster bell
  const targetWaistPitch = onZipline
    ? 0.1
    : -rig.bodyRig.rotation.x * 0.35 + Math.sin(elapsedSec * 4.2 + playerOrder) * 0.02;
  rig.waistGimbal.rotation.x += (targetWaistPitch - rig.waistGimbal.rotation.x) * blendMed;

  // Expedition capelet / neckerchief soft cloth flutter
  const windFactor = onZipline ? 1.0 : speedNorm;
  const flutter = Math.sin(elapsedSec * (8.5 + windFactor * 7.0) + playerOrder) * (0.035 + windFactor * 0.075);
  rig.capeletBack.rotation.x = 0.7 + windFactor * 0.28 + Math.abs(flutter) * 0.5;
  rig.capeletFront.rotation.x = -0.36 - windFactor * 0.08 + flutter * 0.35;

  // Expressive head tracking & Dynamic 3D Holo Emotion Overlay
  const targetHeadYaw = inCombat
    ? 0
    : isConstructing
      ? Math.sin(elapsedSec * 3.4 + playerOrder) * 0.12
      : onZipline
        ? 0
        : Math.sin(elapsedSec * 1.85 + playerOrder) * 0.16;
  const targetHeadPitch =
    -rig.bodyRig.rotation.x * 0.55 -
    recoilKick * 0.08 +
    (isConstructing ? 0.06 : 0);
  const targetHeadRoll =
    inCombat || onZipline
      ? 0
      : Math.sin(elapsedSec * 2.4 + playerOrder * 1.7) * 0.055;

  rig.botHead.rotation.y += (targetHeadYaw - rig.botHead.rotation.y) * blendMed;
  rig.botHead.rotation.x += (targetHeadPitch - rig.botHead.rotation.x) * blendFast;
  rig.botHead.rotation.z += (targetHeadRoll - rig.botHead.rotation.z) * blendMed;

  if (inCombat) {
    rig.combatBrowL.visible = true;
    rig.combatBrowR.visible = true;
    rig.scanVisorBar.visible = false;
  } else if (isConstructing) {
    rig.combatBrowL.visible = false;
    rig.combatBrowR.visible = false;
    rig.scanVisorBar.visible = true;
    rig.scanVisorBar.position.y = 0.112 + Math.sin(elapsedSec * 7.8 + playerOrder) * 0.048;
  } else {
    rig.combatBrowL.visible = false;
    rig.combatBrowR.visible = false;
    rig.scanVisorBar.visible = false;
  }

  // Articulated Twin Telemetry "Bunny-Ear" Antennae: wiggle, perk up in alert, lag backward with velocity
  const earWiggle = Math.sin(elapsedSec * 6.8 + playerOrder) * 0.065;
  const velLag = (onZipline ? 0.34 : speedNorm * 0.26);
  const alertPerk = inCombat ? 0.22 : isConstructing ? 0.12 : 0;
  const targetEarPitchL = -0.16 - velLag + alertPerk + earWiggle;
  const targetEarPitchR = -0.16 - velLag + alertPerk - earWiggle;
  const targetEarSplay = inCombat ? 0.14 : 0.24 + windFactor * 0.06;

  rig.botEarL.rotation.x += (targetEarPitchL - rig.botEarL.rotation.x) * blendFast;
  rig.botEarR.rotation.x += (targetEarPitchR - rig.botEarR.rotation.x) * blendFast;
  rig.botEarL.rotation.z += (targetEarSplay - rig.botEarL.rotation.z) * blendMed;
  rig.botEarR.rotation.z += (-targetEarSplay - rig.botEarR.rotation.z) * blendMed;

  // Floating magnetic shoulder pods gentle levitation
  const podFloat = Math.sin(elapsedSec * 5.2 + playerOrder) * 0.008;
  rig.shoulderPodL.position.y = podFloat;
  rig.shoulderPodR.position.y = -podFloat;

  // Left Servo Arm: Holographic Build-Projector Ring & Multi-Tool Clamp
  const targetArmLPitch = isConstructing
    ? -0.34 + Math.sin(elapsedSec * 6.5 + playerOrder) * 0.06
    : onZipline
      ? -0.16
      : -0.1 + Math.sin(elapsedSec * 3.6 + playerOrder) * 0.07 + speedNorm * 0.12;
  rig.botArmL.rotation.x += (targetArmLPitch - rig.botArmL.rotation.x) * blendFast;
  rig.forearmL.rotation.x = isConstructing ? -0.12 : 0.04;

  rig.holoProjectorRing.rotation.z += safeDt * (isConstructing ? 7.2 : 1.6);
  rig.holoBeamCone.visible = isConstructing;
  if (isConstructing) {
    const beamPulse = 0.92 + Math.sin(elapsedSec * 18) * 0.14;
    rig.holoBeamCone.scale.set(beamPulse, beamPulse, 0.9 + Math.sin(elapsedSec * 12) * 0.15);
    const pinch = 0.26 + Math.sin(elapsedSec * 11) * 0.14;
    rig.clampJawL.rotation.y = pinch;
    rig.clampJawR.rotation.y = -pinch;
  } else {
    rig.clampJawL.rotation.y += (0.08 - rig.clampJawL.rotation.y) * blendMed;
    rig.clampJawR.rotation.y += (-0.08 - rig.clampJawR.rotation.y) * blendMed;
  }

  // Right Servo Arm: Twin-Prong Arc-Blaster with crisp mechanical recoil kick
  const baseArmRPitch = onZipline ? -0.12 : -0.06 + speedNorm * 0.08;
  rig.botArmR.rotation.x = baseArmRPitch - recoilKick * 0.2;
  rig.forearmR.rotation.x = -recoilKick * 0.06;
  rig.blasterGroup.position.z = -recoilKick * 0.072;
}

/**
 * Builds the streamlined Endfield Tilt-Rotor Personal Companion Micro-Drone
 * (`createPersonalDroneRig`) matched to the Pioneer's `squadColorHex`.
 */
export function createPersonalDroneRig(
  squadColorHex: string,
  charMats: CharacterMaterialSet
): TiltRotorDroneRigInstance {
  const shared = getSharedAdaDroneAssets();
  const disposables: THREE.Material[] = [];

  const botMats = createFactorioBotMaterials(charMats);
  const hex = squadColorHex || '#d97706';
  const squadColor = new THREE.Color(hex);
  const squadTrimMat = createSquadDyedClothMaterial(hex);
  squadTrimMat.color.multiply(new THREE.Color(0xc29b68));
  const weldOuterMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xf59e0b).lerp(squadColor, 0.22),
    transparent: true,
    opacity: 0.7,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposables.push(
    squadTrimMat,
    weldOuterMat,
    botMats.ochreShellMat,
    botMats.castIronMat,
    botMats.castIronDoubleMat,
    botMats.amberVisorMat
  );

  const group = new THREE.Group();
  const tiltGroup = new THREE.Group();
  group.add(tiltGroup);

  // Aerodynamic teardrop fuselage (dark oiled cast-iron) + weathered burnt-ochre dorsal canopy
  const fuselage = new THREE.Mesh(shared.personalFuselageGeo, botMats.castIronMat);
  fuselage.castShadow = true;
  tiltGroup.add(fuselage);

  const canopy = new THREE.Mesh(shared.personalCanopyGeo, botMats.ochreShellMat);
  canopy.position.set(0, 0.022, 0.005);
  canopy.castShadow = true;
  tiltGroup.add(canopy);

  const squadCrest = new THREE.Mesh(shared.personalSquadCrestGeo, squadTrimMat);
  squadCrest.position.set(0, 0.012, -0.01);
  tiltGroup.add(squadCrest);

  // Front curved warm-amber optical sensor eye
  const sensorEyeMesh = new THREE.Mesh(shared.personalNoseVisorGeo, botMats.amberVisorMat);
  sensorEyeMesh.position.set(0, 0.014, 0.194);
  tiltGroup.add(sensorEyeMesh);

  // Ventral emitter crystal + articulated Dual Cargo Grapple Claws
  const ventralEmitter = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
  ventralEmitter.scale.set(0.048, 0.062, 0.048);
  ventralEmitter.position.set(0, -0.076, 0.015);
  tiltGroup.add(ventralEmitter);

  const cargoClaws: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const clawPivot = new THREE.Group();
    clawPivot.position.set(sx * 0.068, -0.056, 0.015);
    const clawMesh = new THREE.Mesh(shared.personalCargoClawGeo, botMats.castIronMat);
    clawMesh.rotation.y = sx < 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    clawPivot.add(clawMesh);
    tiltGroup.add(clawPivot);
    cargoClaws.push(clawPivot);
  }

  // 4 Swept Wing Booms + 4 Articulated Corner Tilt-Nacelles + 3-Blade High-RPM Rotors
  const nacelles: THREE.Group[] = [];
  const rotors: THREE.Group[] = [];
  const cornerCoords: ReadonlyArray<readonly [number, number]> = [
    [-0.235, 0.195],
    [0.235, 0.195],
    [-0.235, -0.195],
    [0.235, -0.195],
  ];

  for (const [rx, rz] of cornerCoords) {
    const boom = new THREE.Mesh(shared.personalWingBoomGeo, botMats.castIronMat);
    boom.position.set(rx * 0.24, 0.012, rz * 0.24);
    boom.rotation.y = Math.atan2(rx, rz);
    tiltGroup.add(boom);

    const nacelle = new THREE.Group();
    nacelle.position.set(rx, 0.026, rz);
    tiltGroup.add(nacelle);
    nacelles.push(nacelle);

    const shroudDuct = new THREE.Mesh(shared.personalRotorDuctGeo, botMats.castIronDoubleMat);
    nacelle.add(shroudDuct);

    const ductLip = new THREE.Mesh(shared.personalDuctLipGeo, botMats.ochreShellMat);
    ductLip.position.y = 0.028;
    nacelle.add(ductLip);

    const motorPod = new THREE.Mesh(shared.personalMotorPodGeo, botMats.castIronMat);
    nacelle.add(motorPod);

    const rotorHub = new THREE.Group();
    rotorHub.position.y = 0.018;
    const spinner = new THREE.Mesh(shared.personalRotorSpinnerGeo, botMats.ochreShellMat);
    rotorHub.add(spinner);

    for (let b = 0; b < 3; b++) {
      const bladeHolder = new THREE.Group();
      bladeHolder.rotation.y = (b / 3) * Math.PI * 2;
      const blade = new THREE.Mesh(shared.personalRotorBladeGeo, botMats.castIronMat);
      blade.rotation.x = 0.22;
      bladeHolder.add(blade);
      rotorHub.add(bladeHolder);
    }
    nacelle.add(rotorHub);
    rotors.push(rotorHub);

    const blurDisc = new THREE.Mesh(shared.personalRotorBlurGeo, shared.personalRotorBlurMat);
    blurDisc.position.y = 0.011;
    nacelle.add(blurDisc);
  }

  // Build Drone Mk.II Upgrade: Cast-iron forward canards + squad winglets + twin ventral overdrive emitters
  const mk2Group = new THREE.Group();
  mk2Group.visible = false;
  for (const sx of [-1, 1]) {
    const canard = new THREE.Mesh(shared.personalMk2CanardGeo, botMats.castIronMat);
    canard.position.set(sx * 0.078, 0.004, 0.135);
    canard.rotation.set(-0.22, 0, sx * -1.35, 'YXZ');
    mk2Group.add(canard);

    const winglet = new THREE.Mesh(shared.personalMk2WingletGeo, squadTrimMat);
    winglet.position.set(sx * 0.102, 0.032, -0.055);
    winglet.rotation.set(-0.34, 0, sx * -1.18, 'YXZ');
    mk2Group.add(winglet);

    const prong = new THREE.Mesh(shared.personalMk2ProngGeo, botMats.castIronMat);
    prong.position.set(sx * 0.058, -0.058, 0.095);
    prong.rotation.set(-0.34, 0, sx * 0.18);

    const emitterTip = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
    emitterTip.scale.setScalar(0.02);
    emitterTip.position.set(0, -0.088, 0.018);
    prong.add(emitterTip);
    mk2Group.add(prong);
  }
  tiltGroup.add(mk2Group);

  const weldBeamOuter = new THREE.Mesh(shared.unitBeamCylGeo, weldOuterMat);
  weldBeamOuter.visible = false;
  const weldBeamInner = new THREE.Mesh(shared.unitBeamCylGeo, shared.whiteWeldCoreMat);
  weldBeamInner.visible = false;
  const weldSpark = new THREE.Mesh(shared.pipOctaGeo, weldOuterMat);
  weldSpark.visible = false;

  return {
    variant: 'personal',
    index: 0,
    group,
    tiltGroup,
    nacelles,
    rotors,
    cargoClaws,
    mk2Group,
    sensorEyeMesh,
    ventralEmitter,
    weldBeamOuter,
    weldBeamInner,
    weldSpark,
    disposables,
  };
}

/**
 * Builds one of the 6 Autonomous AIC Grid Logistics Tilt-Rotor Aircraft (`createGridLogisticsDroneRig`)
 * in weathered Factorio dark oiled cast-iron (`0x4a443d`), burnt-ochre (`0xb87a28`) & warm amber (`0xf59e0b`).
 */
export function createGridLogisticsDroneRig(
  index: number,
  charMats: CharacterMaterialSet
): TiltRotorDroneRigInstance {
  const shared = getSharedAdaDroneAssets();
  const botMats = getSharedGridBotMaterials(charMats);

  const group = new THREE.Group();
  group.visible = false;

  const tiltGroup = new THREE.Group();
  group.add(tiltGroup);

  // Heavy-lift aerodynamic teardrop fuselage + burnt-ochre dorsal avionics canopy + twin V-tail fins
  const fuselage = new THREE.Mesh(shared.gridFuselageGeo, botMats.castIronMat);
  fuselage.castShadow = true;
  tiltGroup.add(fuselage);

  const canopy = new THREE.Mesh(shared.gridCanopyGeo, botMats.ochreShellMat);
  canopy.position.set(0, 0.028, 0.005);
  canopy.castShadow = true;
  tiltGroup.add(canopy);

  for (const sx of [-1, 1]) {
    const tailFin = new THREE.Mesh(shared.gridTailFinGeo, botMats.castIronMat);
    tailFin.position.set(sx * 0.086, 0.068, -0.205);
    tailFin.rotation.z = sx * -0.34;
    tailFin.rotation.x = -0.22;
    tiltGroup.add(tailFin);
  }

  // Wide front warm-amber optical sensor eye
  const sensorEyeMesh = new THREE.Mesh(shared.gridNoseVisorGeo, botMats.amberVisorMat);
  sensorEyeMesh.position.set(0, 0.018, 0.238);
  tiltGroup.add(sensorEyeMesh);

  // Ventral emitter crystal + heavy-duty Dual Cargo Grapple Claws
  const ventralEmitter = new THREE.Mesh(shared.pipOctaGeo, shared.amberGlowPipMat);
  ventralEmitter.scale.set(0.058, 0.076, 0.058);
  ventralEmitter.position.set(0, -0.098, 0.01);
  tiltGroup.add(ventralEmitter);

  for (const cz of [-0.078, 0.088]) {
    const rail = new THREE.Mesh(shared.gridClampRailGeo, botMats.castIronMat);
    rail.position.set(0, -0.078, cz);
    tiltGroup.add(rail);
  }

  const cargoClaws: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const clawPivot = new THREE.Group();
    clawPivot.position.set(sx * 0.092, -0.082, 0.005);
    for (const cz of [-0.082, 0.082]) {
      const clawMesh = new THREE.Mesh(shared.gridCargoClawGeo, botMats.castIronMat);
      clawMesh.position.z = cz;
      clawMesh.rotation.y = sx < 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      clawPivot.add(clawMesh);
    }
    tiltGroup.add(clawPivot);
    cargoClaws.push(clawPivot);
  }

  // 4 Swept Heavy Wing Booms + 4 Articulated Corner Tilt-Nacelles + 3-Blade High-RPM Rotors
  const nacelles: THREE.Group[] = [];
  const rotors: THREE.Group[] = [];
  const cornerCoords: ReadonlyArray<readonly [number, number]> = [
    [-0.295, 0.235],
    [0.295, 0.235],
    [-0.295, -0.235],
    [0.295, -0.235],
  ];

  for (const [rx, rz] of cornerCoords) {
    const boom = new THREE.Mesh(shared.gridWingBoomGeo, botMats.castIronMat);
    boom.position.set(rx * 0.24, 0.018, rz * 0.24);
    boom.rotation.y = Math.atan2(rx, rz);
    tiltGroup.add(boom);

    const nacelle = new THREE.Group();
    nacelle.position.set(rx, 0.036, rz);
    tiltGroup.add(nacelle);
    nacelles.push(nacelle);

    const shroudDuct = new THREE.Mesh(shared.gridRotorDuctGeo, botMats.castIronDoubleMat);
    nacelle.add(shroudDuct);

    const ductLip = new THREE.Mesh(shared.gridDuctLipGeo, botMats.ochreShellMat);
    ductLip.position.y = 0.034;
    nacelle.add(ductLip);

    const motorPod = new THREE.Mesh(shared.gridMotorPodGeo, botMats.castIronMat);
    nacelle.add(motorPod);

    const rotorHub = new THREE.Group();
    rotorHub.position.y = 0.022;
    const spinner = new THREE.Mesh(shared.gridRotorSpinnerGeo, botMats.ochreShellMat);
    rotorHub.add(spinner);

    for (let b = 0; b < 3; b++) {
      const bladeHolder = new THREE.Group();
      bladeHolder.rotation.y = (b / 3) * Math.PI * 2;
      const blade = new THREE.Mesh(shared.gridRotorBladeGeo, botMats.castIronMat);
      blade.rotation.x = 0.24;
      bladeHolder.add(blade);
      rotorHub.add(bladeHolder);
    }
    nacelle.add(rotorHub);
    rotors.push(rotorHub);

    const blurDisc = new THREE.Mesh(shared.gridRotorBlurGeo, shared.gridRotorBlurMat);
    blurDisc.position.y = 0.014;
    nacelle.add(blurDisc);
  }

  // Build Drone Mk.II Upgrade: Cast-iron forward canards + burnt-ochre strakes + twin ventral overdrive emitters
  const mk2Group = new THREE.Group();
  mk2Group.visible = false;
  for (const sx of [-1, 1]) {
    const canard = new THREE.Mesh(shared.gridMk2CanardGeo, botMats.castIronMat);
    canard.position.set(sx * 0.098, 0.006, 0.165);
    canard.rotation.set(-0.24, 0, sx * -1.36, 'YXZ');
    mk2Group.add(canard);

    const strake = new THREE.Mesh(shared.gridMk2StrakeGeo, botMats.ochreShellMat);
    strake.position.set(sx * 0.128, 0.038, -0.045);
    strake.rotation.set(-0.32, 0, sx * -1.2, 'YXZ');
    mk2Group.add(strake);

    const prong = new THREE.Mesh(shared.gridMk2ProngGeo, botMats.castIronMat);
    prong.position.set(sx * 0.072, -0.072, 0.118);
    prong.rotation.set(-0.34, 0, sx * 0.18);

    const emitterTip = new THREE.Mesh(shared.pipOctaGeo, shared.cyanGlowPipMat);
    emitterTip.scale.setScalar(0.024);
    emitterTip.position.set(0, -0.105, 0.022);
    prong.add(emitterTip);
    mk2Group.add(prong);
  }
  tiltGroup.add(mk2Group);

  const weldBeamOuter = new THREE.Mesh(shared.unitBeamCylGeo, shared.gridWeldOuterMat);
  weldBeamOuter.visible = false;
  const weldBeamInner = new THREE.Mesh(shared.unitBeamCylGeo, shared.whiteWeldCoreMat);
  weldBeamInner.visible = false;
  const weldSpark = new THREE.Mesh(shared.pipOctaGeo, shared.gridWeldOuterMat);
  weldSpark.visible = false;

  return {
    variant: 'grid',
    index,
    group,
    tiltGroup,
    nacelles,
    rotors,
    cargoClaws,
    mk2Group,
    sensorEyeMesh,
    ventralEmitter,
    weldBeamOuter,
    weldBeamInner,
    weldSpark,
    disposables: [],
  };
}

/**
 * Animates a Tilt-Rotor Aerospace Drone at 60 FPS:
 * - Banks & pitches the aerodynamic fuselage based on world velocity projected onto `yaw`
 * - Dynamically pitches the 4 corner tilt-nacelles forward/backward (`±0.38 rad`) for physical propulsion
 * - Spins counter-rotating 3-blade high-RPM rotors
 * - Articulates the ventral Dual Cargo Grapple Claws & emitter crystal when `isWorking`
 */
export function poseTiltRotorDrone(
  rig: TiltRotorDroneRigInstance,
  stepDx: number,
  stepDz: number,
  yaw: number,
  isWorking: boolean,
  elapsedSec: number,
  dt: number
): void {
  const safeDt = Math.min(0.1, Math.max(0.0005, dt));
  const invDt = 1 / safeDt;
  const vx = stepDx * invDt;
  const vz = stepDz * invDt;

  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const forwardVel = vx * sinY + vz * cosY;
  const rightVel = vx * cosY - vz * sinY;
  const speed = Math.hypot(forwardVel, rightVel);

  const blendBody = 1 - Math.exp(-12 * safeDt);
  const blendNacelle = 1 - Math.exp(-15 * safeDt);

  // 1. Fuselage pitch & lateral roll banking + subtle aerodynamic hover trim
  const hoverTrim = Math.sin(elapsedSec * 4.1 + rig.index * 1.37) * 0.016;
  const targetPitch =
    THREE.MathUtils.clamp(forwardVel * 0.038, -0.26, 0.26) + hoverTrim;
  const targetRoll = THREE.MathUtils.clamp(-rightVel * 0.046, -0.3, 0.3);

  rig.tiltGroup.rotation.x += (targetPitch - rig.tiltGroup.rotation.x) * blendBody;
  rig.tiltGroup.rotation.z += (targetRoll - rig.tiltGroup.rotation.z) * blendBody;

  // 2. Dynamic 4-Corner Tilt-Nacelle Pitching (±0.38 rad) + differential yaw/roll trim
  const baseNacelleTilt = THREE.MathUtils.clamp(forwardVel * 0.068, -0.38, 0.38);
  const workFlutter = isWorking
    ? Math.sin(elapsedSec * 14.0 + rig.index) * 0.035
    : 0;

  for (let n = 0; n < rig.nacelles.length; n++) {
    const isRight = n % 2 === 1;
    const isFront = n < 2;
    const diffTrim = (isFront ? 0.025 : -0.025) * (isWorking ? 1 : 0);
    const targetNacellePitch = THREE.MathUtils.clamp(
      baseNacelleTilt + diffTrim + (isRight ? workFlutter : -workFlutter),
      -0.38,
      0.38
    );
    const targetNacelleRoll = THREE.MathUtils.clamp(
      -rightVel * 0.022 + (isRight ? -0.04 : 0.04),
      -0.16,
      0.16
    );
    rig.nacelles[n].rotation.x +=
      (targetNacellePitch - rig.nacelles[n].rotation.x) * blendNacelle;
    rig.nacelles[n].rotation.z +=
      (targetNacelleRoll - rig.nacelles[n].rotation.z) * blendNacelle;
  }

  // 3. Counter-rotating 3-blade high-RPM rotors
  const rpm = (isWorking ? 44 : 35) + Math.min(14, speed * 1.8);
  for (let r = 0; r < rig.rotors.length; r++) {
    const dir = r === 0 || r === 3 ? 1 : -1;
    rig.rotors[r].rotation.y += safeDt * rpm * dir;
  }

  // 4. Ventral Dual Cargo Grapple Claws & tractor/weld emitter crystal
  const baseScale = rig.variant === 'grid' ? 0.058 : 0.048;
  if (isWorking) {
    const clawOpen = 0.32 + Math.sin(elapsedSec * 9.5 + rig.index) * 0.09;
    if (rig.cargoClaws[0]) {
      rig.cargoClaws[0].rotation.z += (-clawOpen - rig.cargoClaws[0].rotation.z) * blendBody;
    }
    if (rig.cargoClaws[1]) {
      rig.cargoClaws[1].rotation.z += (clawOpen - rig.cargoClaws[1].rotation.z) * blendBody;
    }
    const pulse = 1.0 + Math.sin(elapsedSec * 22 + rig.index) * 0.16;
    rig.ventralEmitter.scale.set(
      baseScale * pulse,
      baseScale * 1.32 * pulse,
      baseScale * pulse
    );
    rig.ventralEmitter.rotation.y += safeDt * 4.5;
  } else {
    // Tuck claws inward during cruise/orbit flight
    if (rig.cargoClaws[0]) {
      rig.cargoClaws[0].rotation.z += (0.14 - rig.cargoClaws[0].rotation.z) * blendBody;
    }
    if (rig.cargoClaws[1]) {
      rig.cargoClaws[1].rotation.z += (-0.14 - rig.cargoClaws[1].rotation.z) * blendBody;
    }
    rig.ventralEmitter.scale.set(baseScale, baseScale * 1.28, baseScale);
    rig.ventralEmitter.rotation.y += safeDt * 1.2;
  }
}
