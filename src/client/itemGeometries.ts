import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { ItemId } from '../shared/types.ts';

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();

interface PartTransform {
  px?: number;
  py?: number;
  pz?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  sx?: number;
  sy?: number;
  sz?: number;
  flatShaded?: boolean;
}

/**
 * Converts a source geometry to a non-indexed BufferGeometry with clean
 * `position`, `normal`, and calibrated linear `color` attributes (clamped `<= 1.18`
 * so ACESFilmic + Bloom preserve crisp hue & facet separation).
 */
function bakePart(
  sourceGeo: THREE.BufferGeometry,
  hexColor: number,
  brightness = 1.0,
  transform: PartTransform = {}
): THREE.BufferGeometry {
  const geo = sourceGeo.index ? sourceGeo.toNonIndexed() : sourceGeo.clone();

  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal') {
      geo.deleteAttribute(attrName);
    }
  }

  _pos.set(transform.px ?? 0, transform.py ?? 0, transform.pz ?? 0);
  _euler.set(transform.rx ?? 0, transform.ry ?? 0, transform.rz ?? 0);
  _quat.setFromEuler(_euler);
  _scale.set(transform.sx ?? 1, transform.sy ?? 1, transform.sz ?? 1);
  _mat4.compose(_pos, _quat, _scale);
  geo.applyMatrix4(_mat4);

  if (transform.flatShaded || !geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }

  const clampedBrightness = Math.min(1.18, brightness);
  _color.setHex(hexColor);
  const r = _color.r * clampedBrightness;
  const g = _color.g * clampedBrightness;
  const b = _color.b * clampedBrightness;

  const vertCount = geo.getAttribute('position').count;
  const colorArray = new Float32Array(vertCount * 3);
  for (let i = 0; i < vertCount; i++) {
    const idx = i * 3;
    colorArray[idx] = r;
    colorArray[idx + 1] = g;
    colorArray[idx + 2] = b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colorArray, 3));

  return geo;
}

function mergeAndDispose(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) {
    p.dispose();
  }
  return merged;
}

/**
 * Beveled metallic carrier pallet riding along conveyor beds.
 * Top cargo deck sits at local `y = 0` so every item rests flush with zero gap.
 */
export function createBeltTrayGeometry(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const oct = new THREE.CylinderGeometry(0.255, 0.235, 0.042, 8);
  oct.rotateY(Math.PI * 0.125);

  const parts: THREE.BufferGeometry[] = [
    // Beveled brushed-slate chassis frame (bottom at y = -0.042, top at y = 0.0)
    bakePart(oct, 0x384b62, 1.0, { py: -0.021, sx: 1.0, sy: 1.0, sz: 1.0, flatShaded: true }),
    // Dark matte rubberized recessed bed (top at y = 0.002)
    bakePart(box, 0x0f1520, 1.0, { py: -0.009, sx: 0.3, sy: 0.022, sz: 0.3 }),
  ];

  // 4 safety-amber corner pallet lugs cradling cargo at (+/-0.152, +/-0.152)
  for (const sx of [-0.152, 0.152]) {
    for (const sz of [-0.152, 0.152]) {
      parts.push(
        bakePart(box, 0xf59e0b, 1.02, {
          px: sx,
          py: 0.011,
          pz: sz,
          sx: 0.056,
          sy: 0.024,
          sz: 0.056,
        })
      );
    }
  }

  box.dispose();
  oct.dispose();
  return mergeAndDispose(parts);
}

/** 1. ferrium_ore: Cluster of 3 angular dark-iron & glowing rust-amber ore chunks */
function buildFerriumOreGeo(): THREE.BufferGeometry {
  const matrixBase = new THREE.CylinderGeometry(0.15, 0.175, 0.048, 7);
  const rock = new THREE.DodecahedronGeometry(0.1, 0);
  const vein = new THREE.OctahedronGeometry(0.065, 0);

  const parts: THREE.BufferGeometry[] = [
    bakePart(matrixBase, 0x161f2c, 0.95, { py: 0.022, flatShaded: true }),
    bakePart(rock, 0x243244, 1.0, {
      px: -0.055,
      py: 0.105,
      pz: -0.035,
      rx: 0.35,
      ry: 0.6,
      rz: -0.2,
      sx: 1.05,
      sy: 1.18,
      sz: 0.96,
      flatShaded: true,
    }),
    bakePart(vein, 0xea580c, 1.16, {
      px: -0.03,
      py: 0.165,
      pz: -0.02,
      rx: 0.5,
      ry: 0.9,
      sx: 1.15,
      sy: 1.1,
      sz: 0.85,
      flatShaded: true,
    }),
    bakePart(rock, 0xd97706, 1.12, {
      px: 0.075,
      py: 0.095,
      pz: 0.025,
      rx: -0.4,
      ry: 1.1,
      rz: 0.3,
      sx: 0.92,
      sy: 1.02,
      sz: 0.88,
      flatShaded: true,
    }),
    bakePart(vein, 0xfbbf24, 1.18, {
      px: 0.095,
      py: 0.15,
      pz: 0.015,
      rx: 0.2,
      ry: 0.4,
      sx: 0.78,
      sy: 0.85,
      sz: 0.78,
      flatShaded: true,
    }),
    bakePart(rock, 0x1e293b, 1.0, {
      px: -0.03,
      py: 0.078,
      pz: 0.082,
      rx: 0.7,
      ry: -0.5,
      sx: 0.82,
      sy: 0.82,
      sz: 0.78,
      flatShaded: true,
    }),
    bakePart(vein, 0xf59e0b, 1.15, {
      px: 0.005,
      py: 0.115,
      pz: 0.09,
      rx: -0.3,
      ry: 0.8,
      sx: 0.85,
      sy: 0.72,
      sz: 0.82,
      flatShaded: true,
    }),
  ];

  matrixBase.dispose();
  rock.dispose();
  vein.dispose();
  return mergeAndDispose(parts);
}

/** 2. aether_quartz: 3 tilted hexagonal crystal shards in distinct cyan hues on dark matrix rock */
function buildAetherQuartzGeo(): THREE.BufferGeometry {
  const rockBase = new THREE.CylinderGeometry(0.145, 0.17, 0.055, 7);
  const crag = new THREE.DodecahedronGeometry(0.065, 0);
  const prism = new THREE.CylinderGeometry(0.046, 0.052, 0.16, 6);
  const tip = new THREE.ConeGeometry(0.046, 0.075, 6);

  const shardParts = [
    bakePart(prism, 0xffffff, 1.0, { py: 0.08, flatShaded: true }),
    bakePart(tip, 0xffffff, 1.0, { py: 0.1975, flatShaded: true }),
  ];
  const unitShard = mergeGeometries(shardParts, false);
  for (const sp of shardParts) sp.dispose();

  const parts: THREE.BufferGeometry[] = [
    bakePart(rockBase, 0x161f2c, 0.95, { py: 0.025, flatShaded: true }),
    bakePart(crag, 0x243244, 1.0, {
      px: 0.05,
      py: 0.055,
      pz: 0.06,
      rx: 0.4,
      ry: 0.8,
      sx: 1.2,
      sy: 0.75,
      sz: 1.0,
      flatShaded: true,
    }),
    // Tall central-left sky-cyan crystal obelisk (0x38bdf8)
    bakePart(unitShard, 0x38bdf8, 1.18, {
      px: -0.025,
      py: 0.03,
      pz: -0.015,
      rx: -0.16,
      ry: 0.35,
      rz: 0.18,
      sx: 1.12,
      sy: 1.12,
      sz: 1.12,
      flatShaded: true,
    }),
    // Second tilted deep cobalt-cyan crystal shard (0x0284c7)
    bakePart(unitShard, 0x0284c7, 1.12, {
      px: 0.065,
      py: 0.028,
      pz: -0.02,
      rx: 0.18,
      ry: 1.2,
      rz: -0.34,
      sx: 0.95,
      sy: 0.88,
      sz: 0.95,
      flatShaded: true,
    }),
    // Third mid-azure crystal shard (0x0ea5e9)
    bakePart(unitShard, 0x0ea5e9, 1.15, {
      px: -0.055,
      py: 0.026,
      pz: 0.055,
      rx: 0.32,
      ry: -0.7,
      rz: 0.28,
      sx: 0.84,
      sy: 0.74,
      sz: 0.84,
      flatShaded: true,
    }),
  ];

  rockBase.dispose();
  crag.dispose();
  prism.dispose();
  tip.dispose();
  unitShard.dispose();
  return mergeAndDispose(parts);
}

/** 3. vita_pod: Plump bioluminescent emerald ovoid fruit (sy: 1.06) with lime ridges & dark stem cap */
function buildVitaPodGeo(): THREE.BufferGeometry {
  const calyx = new THREE.CylinderGeometry(0.115, 0.095, 0.038, 8);
  const podSphere = new THREE.SphereGeometry(0.122, 12, 10);
  const cap = new THREE.CylinderGeometry(0.045, 0.078, 0.032, 6);
  const stem = new THREE.CylinderGeometry(0.016, 0.022, 0.052, 6);

  const parts: THREE.BufferGeometry[] = [
    bakePart(calyx, 0x064e3b, 0.9, { py: 0.018, flatShaded: true }),
    bakePart(podSphere, 0x10b981, 1.08, {
      py: 0.132,
      sx: 1.06,
      sy: 1.06,
      sz: 1.06,
    }),
  ];

  // 6 raised lime-green meridian ridges
  for (let i = 0; i < 3; i++) {
    parts.push(
      bakePart(podSphere, 0xa3e635, 1.16, {
        py: 0.132,
        ry: (i * Math.PI) / 3,
        sx: 0.3,
        sy: 1.03,
        sz: 1.15,
      })
    );
  }

  parts.push(
    bakePart(cap, 0x14532d, 0.95, { py: 0.256, flatShaded: true }),
    bakePart(stem, 0x166534, 1.0, { px: 0.01, py: 0.282, rz: -0.28 })
  );

  calyx.dispose();
  podSphere.dispose();
  cap.dispose();
  stem.dispose();
  return mergeAndDispose(parts);
}

/** 4. vita_seed: Open dark-slate seed tray holding 2 glowing lime-green ovoid seeds */
function buildVitaSeedGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const seedGeo = new THREE.SphereGeometry(0.064, 10, 8);

  const parts: THREE.BufferGeometry[] = [
    bakePart(box, 0x161f2c, 1.0, { py: 0.016, sx: 0.32, sy: 0.032, sz: 0.26 }),
    bakePart(box, 0x0f2419, 0.9, { py: 0.036, sx: 0.27, sy: 0.018, sz: 0.21 }),
    bakePart(box, 0x243244, 1.04, { py: 0.048, pz: -0.122, sx: 0.33, sy: 0.068, sz: 0.026 }),
    bakePart(box, 0x243244, 1.04, { py: 0.048, pz: 0.122, sx: 0.33, sy: 0.068, sz: 0.026 }),
    bakePart(box, 0x243244, 1.04, { px: -0.152, py: 0.048, sx: 0.026, sy: 0.068, sz: 0.22 }),
    bakePart(box, 0x243244, 1.04, { px: 0.152, py: 0.048, sx: 0.026, sy: 0.068, sz: 0.22 }),
    bakePart(box, 0x7c8ea3, 1.06, { px: -0.17, py: 0.062, sx: 0.018, sy: 0.022, sz: 0.12 }),
    bakePart(box, 0x7c8ea3, 1.06, { px: 0.17, py: 0.062, sx: 0.018, sy: 0.022, sz: 0.12 }),
  ];

  for (const sx of [-0.068, 0.068]) {
    const tilt = sx < 0 ? 0.16 : -0.16;
    parts.push(
      bakePart(seedGeo, 0x84cc16, 1.12, {
        px: sx,
        py: 0.095,
        rz: tilt,
        ry: sx < 0 ? 0.12 : -0.12,
        sx: 0.86,
        sy: 1.12,
        sz: 1.36,
      }),
      bakePart(seedGeo, 0xd9f99d, 1.18, {
        px: sx,
        py: 0.108,
        rz: tilt,
        ry: sx < 0 ? 0.12 : -0.12,
        sx: 0.32,
        sy: 1.06,
        sz: 1.24,
      })
    );
  }

  box.dispose();
  seedGeo.dispose();
  return mergeAndDispose(parts);
}

/** 5. ferrium_plate: Stack of 2 beveled brushed-gold/amber metallic ingots with wide dark strap band */
function buildFerriumPlateGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);

  const parts: THREE.BufferGeometry[] = [
    bakePart(box, 0xd97706, 1.05, { py: 0.032, sx: 0.33, sy: 0.064, sz: 0.24, flatShaded: true }),
    bakePart(box, 0xf59e0b, 1.1, { py: 0.074, sx: 0.295, sy: 0.022, sz: 0.205, flatShaded: true }),

    bakePart(box, 0xf59e0b, 1.08, {
      py: 0.116,
      ry: 0.04,
      sx: 0.31,
      sy: 0.062,
      sz: 0.22,
      flatShaded: true,
    }),
    bakePart(box, 0xfbbf24, 1.14, {
      py: 0.158,
      ry: 0.04,
      sx: 0.275,
      sy: 0.024,
      sz: 0.185,
      flatShaded: true,
    }),
    bakePart(box, 0xfde047, 1.16, {
      px: -0.078,
      py: 0.175,
      ry: 0.04,
      sx: 0.045,
      sy: 0.012,
      sz: 0.13,
    }),
    bakePart(box, 0xfde047, 1.16, {
      px: 0.078,
      py: 0.175,
      ry: 0.04,
      sx: 0.045,
      sy: 0.012,
      sz: 0.13,
    }),

    // Wide dark-slate tension strap (0.068m) + brushed steel crimp buckle
    bakePart(box, 0x161f2c, 0.92, { py: 0.092, sx: 0.068, sy: 0.186, sz: 0.258 }),
    bakePart(box, 0x7c8ea3, 1.08, { py: 0.189, sx: 0.088, sy: 0.016, sz: 0.09 }),
  ];

  box.dispose();
  return mergeAndDispose(parts);
}

/** 6. quartz_powder: Sealed glass/steel cylinder canister filled with ice-blue crystal dust (zero lid clip) */
function buildQuartzPowderGeo(): THREE.BufferGeometry {
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
  const cone = new THREE.ConeGeometry(0.114, 0.044, 12);
  const box = new THREE.BoxGeometry(1, 1, 1);

  const parts: THREE.BufferGeometry[] = [
    // Heavy steel bottom base cap
    bakePart(cyl, 0x384b62, 1.02, { py: 0.022, sx: 0.148, sy: 0.044, sz: 0.148 }),
    // Ice-blue crystal powder column & settled mound (lowered cleanly below y=0.205 lid bottom!)
    bakePart(cyl, 0x38bdf8, 1.08, { py: 0.104, sx: 0.124, sy: 0.128, sz: 0.124 }),
    bakePart(cyl, 0x7dd3fc, 1.1, { py: 0.158, sx: 0.121, sy: 0.022, sz: 0.121 }),
    bakePart(cone, 0xbae6fd, 1.1, { py: 0.18 }),
    // Top sealed brushed-titanium lid & safety-amber valve cap
    bakePart(cyl, 0x7c8ea3, 1.06, { py: 0.222, sx: 0.146, sy: 0.034, sz: 0.146 }),
    bakePart(cyl, 0xf59e0b, 1.12, { py: 0.252, sx: 0.068, sy: 0.028, sz: 0.068 }),
  ];

  // 4 vertical steel protective cage ribs around canister wall
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    parts.push(
      bakePart(box, 0x7c8ea3, 1.06, {
        px: Math.cos(a) * 0.134,
        py: 0.122,
        pz: Math.sin(a) * 0.134,
        ry: -a,
        sx: 0.024,
        sy: 0.165,
        sz: 0.024,
      })
    );
  }

  cyl.dispose();
  cone.dispose();
  box.dispose();
  return mergeAndDispose(parts);
}

/** 7. bio_fiber: Horizontal industrial spool with dark end-flanges wound with emerald bio-cord */
function buildBioFiberGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
  const torus = new THREE.TorusGeometry(0.088, 0.019, 7, 16);

  const parts: THREE.BufferGeometry[] = [
    bakePart(box, 0x161f2c, 0.96, { py: 0.02, pz: -0.065, sx: 0.26, sy: 0.04, sz: 0.048 }),
    bakePart(box, 0x161f2c, 0.96, { py: 0.02, pz: 0.065, sx: 0.26, sy: 0.04, sz: 0.048 }),
    bakePart(cyl, 0x161f2c, 0.98, {
      px: -0.132,
      py: 0.125,
      rz: Math.PI * 0.5,
      sx: 0.122,
      sy: 0.032,
      sz: 0.122,
    }),
    bakePart(cyl, 0x161f2c, 0.98, {
      px: 0.132,
      py: 0.125,
      rz: Math.PI * 0.5,
      sx: 0.122,
      sy: 0.032,
      sz: 0.122,
    }),
    bakePart(cyl, 0x7c8ea3, 1.06, {
      py: 0.125,
      rz: Math.PI * 0.5,
      sx: 0.042,
      sy: 0.33,
      sz: 0.042,
    }),
    bakePart(cyl, 0x059669, 1.06, {
      py: 0.125,
      rz: Math.PI * 0.5,
      sx: 0.086,
      sy: 0.235,
      sz: 0.086,
    }),
  ];

  const offsets = [-0.084, -0.042, 0, 0.042, 0.084];
  for (let i = 0; i < offsets.length; i++) {
    parts.push(
      bakePart(torus, i % 2 === 0 ? 0x10b981 : 0x34d399, 1.15, {
        px: offsets[i],
        py: 0.125,
        ry: Math.PI * 0.5,
      })
    );
  }

  box.dispose();
  cyl.dispose();
  torus.dispose();
  return mergeAndDispose(parts);
}

/** 8. mech_frame: Miniature structural H-truss chassis in safety-amber & dark steel */
function buildMechFrameGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const parts: THREE.BufferGeometry[] = [];

  for (const sx of [-0.132, 0.132]) {
    for (const sz of [-0.128, 0.128]) {
      parts.push(
        bakePart(box, 0x161f2c, 0.98, { px: sx, py: 0.095, pz: sz, sx: 0.068, sy: 0.19, sz: 0.068 }),
        bakePart(box, 0x7c8ea3, 1.08, { px: sx, py: 0.198, pz: sz, sx: 0.048, sy: 0.018, sz: 0.048 })
      );
    }
  }

  for (const sx of [-0.132, 0.132]) {
    parts.push(
      bakePart(box, 0xd97706, 1.06, { px: sx, py: 0.036, sx: 0.052, sy: 0.038, sz: 0.33 }),
      bakePart(box, 0xf59e0b, 1.15, { px: sx, py: 0.162, sx: 0.054, sy: 0.042, sz: 0.33 })
    );
  }

  parts.push(
    bakePart(box, 0xf59e0b, 1.15, { py: 0.155, sx: 0.24, sy: 0.044, sz: 0.064 }),
    bakePart(box, 0x384b62, 1.04, { py: 0.045, sx: 0.24, sy: 0.036, sz: 0.06 }),
    bakePart(box, 0xfbbf24, 1.14, { py: 0.105, ry: 0.76, sx: 0.31, sy: 0.028, sz: 0.032 }),
    bakePart(box, 0xfbbf24, 1.14, { py: 0.105, ry: -0.76, sx: 0.31, sy: 0.028, sz: 0.032 }),
    bakePart(box, 0x7c8ea3, 1.08, { py: 0.162, sx: 0.095, sy: 0.052, sz: 0.095 })
  );

  box.dispose();
  return mergeAndDispose(parts);
}

/** 9. power_cell: Sleek horizontal cylindrical cyan plasma battery with thick dark collars & amber caps */
function buildPowerCellGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 14);
  const octCap = new THREE.CylinderGeometry(0.104, 0.104, 0.044, 8);

  const parts: THREE.BufferGeometry[] = [
    bakePart(box, 0x161f2c, 0.96, { py: 0.024, sx: 0.21, sy: 0.048, sz: 0.24 }),
    bakePart(cyl, 0x06b6d4, 1.15, {
      py: 0.118,
      rx: Math.PI * 0.5,
      sx: 0.088,
      sy: 0.25,
      sz: 0.088,
    }),
    bakePart(box, 0x7dd3fc, 1.18, { py: 0.198, sx: 0.045, sy: 0.02, sz: 0.21 }),
    // Thicker dark-slate containment strap collars (sy: 0.032) separating core into 3 crisp cells
    bakePart(cyl, 0x161f2c, 0.94, {
      py: 0.118,
      pz: -0.052,
      rx: Math.PI * 0.5,
      sx: 0.098,
      sy: 0.032,
      sz: 0.098,
    }),
    bakePart(cyl, 0x161f2c, 0.94, {
      py: 0.118,
      pz: 0.052,
      rx: Math.PI * 0.5,
      sx: 0.098,
      sy: 0.032,
      sz: 0.098,
    }),
    bakePart(octCap, 0xf59e0b, 1.14, {
      py: 0.118,
      pz: -0.138,
      rx: Math.PI * 0.5,
      flatShaded: true,
    }),
    bakePart(octCap, 0xf59e0b, 1.14, {
      py: 0.118,
      pz: 0.138,
      rx: Math.PI * 0.5,
      flatShaded: true,
    }),
    bakePart(cyl, 0x7c8ea3, 1.08, {
      py: 0.118,
      pz: -0.168,
      rx: Math.PI * 0.5,
      sx: 0.042,
      sy: 0.026,
      sz: 0.042,
    }),
    bakePart(cyl, 0x7c8ea3, 1.08, {
      py: 0.118,
      pz: 0.168,
      rx: Math.PI * 0.5,
      sx: 0.042,
      sy: 0.026,
      sz: 0.042,
    }),
  ];

  box.dispose();
  cyl.dispose();
  octCap.dispose();
  return mergeAndDispose(parts);
}

/** 10. pulse_cartridge: Twin brass & coral-rose munition cells locked in a dark clip rack */
function buildPulseCartridgeGeo(): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 12);
  const tipCone = new THREE.ConeGeometry(0.048, 0.062, 12);

  const parts: THREE.BufferGeometry[] = [
    bakePart(box, 0x161f2c, 0.96, { py: 0.032, sx: 0.31, sy: 0.064, sz: 0.22 }),
    bakePart(box, 0x243244, 1.02, { py: 0.095, sx: 0.042, sy: 0.12, sz: 0.19 }),
    bakePart(box, 0x7c8ea3, 1.06, { px: -0.158, py: 0.068, sx: 0.02, sy: 0.065, sz: 0.14 }),
    bakePart(box, 0x7c8ea3, 1.06, { px: 0.158, py: 0.068, sx: 0.02, sy: 0.065, sz: 0.14 }),
  ];

  for (const sx of [-0.082, 0.082]) {
    parts.push(
      bakePart(cyl, 0xd97706, 1.08, {
        px: sx,
        py: 0.105,
        pz: 0.01,
        rx: -0.12,
        sx: 0.056,
        sy: 0.125,
        sz: 0.056,
      }),
      bakePart(cyl, 0x1e293b, 0.96, {
        px: sx,
        py: 0.168,
        pz: 0.002,
        rx: -0.12,
        sx: 0.058,
        sy: 0.018,
        sz: 0.058,
      }),
      bakePart(cyl, 0xfb7185, 1.15, {
        px: sx,
        py: 0.198,
        pz: -0.002,
        rx: -0.12,
        sx: 0.05,
        sy: 0.048,
        sz: 0.05,
      }),
      bakePart(tipCone, 0xfda4af, 1.18, {
        px: sx,
        py: 0.252,
        pz: -0.008,
        rx: -0.12,
      })
    );
  }

  box.dispose();
  cyl.dispose();
  tipCone.dispose();
  return mergeAndDispose(parts);
}

/** 11. stabilizer_core: Golden octahedral core suspended inside a miniature cyan containment ring */
function buildStabilizerCoreGeo(): THREE.BufferGeometry {
  const octBase = new THREE.CylinderGeometry(0.115, 0.145, 0.044, 8);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const outerRing = new THREE.TorusGeometry(0.136, 0.021, 8, 22);
  const innerHoop = new THREE.TorusGeometry(0.108, 0.013, 6, 18);
  const coreOct = new THREE.OctahedronGeometry(0.082, 0);

  const parts: THREE.BufferGeometry[] = [
    bakePart(octBase, 0x243244, 1.0, { py: 0.022, flatShaded: true }),
    bakePart(octBase, 0xf59e0b, 1.1, { py: 0.045, sx: 0.78, sy: 0.35, sz: 0.78, flatShaded: true }),
    bakePart(box, 0x7c8ea3, 1.06, { px: -0.134, py: 0.098, sx: 0.028, sy: 0.135, sz: 0.042 }),
    bakePart(box, 0x7c8ea3, 1.06, { px: 0.134, py: 0.098, sx: 0.028, sy: 0.135, sz: 0.042 }),

    bakePart(outerRing, 0x38bdf8, 1.15, { py: 0.168, rx: 0.42 }),
    bakePart(innerHoop, 0xf59e0b, 1.12, { py: 0.168, rx: -0.95, ry: 0.45 }),

    bakePart(coreOct, 0xfde047, 1.18, {
      py: 0.168,
      ry: Math.PI * 0.25,
      sx: 0.96,
      sy: 1.24,
      sz: 0.96,
      flatShaded: true,
    }),
  ];

  octBase.dispose();
  box.dispose();
  outerRing.dispose();
  innerHoop.dispose();
  coreOct.dispose();
  return mergeAndDispose(parts);
}

export interface BespokeItemAsset {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
}

/**
 * Builds all 11 bespoke 3D cargo geometries and calibrated vertex-colored PBR materials.
 */
export function createBespokeItemAssets(): Record<ItemId, BespokeItemAsset> {
  const makeMat = (roughness: number, metalness: number): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness,
      metalness,
    });

  return {
    ferrium_ore: {
      geometry: buildFerriumOreGeo(),
      material: makeMat(0.46, 0.32),
    },
    aether_quartz: {
      geometry: buildAetherQuartzGeo(),
      material: makeMat(0.24, 0.22),
    },
    vita_pod: {
      geometry: buildVitaPodGeo(),
      material: makeMat(0.32, 0.12),
    },
    vita_seed: {
      geometry: buildVitaSeedGeo(),
      material: makeMat(0.34, 0.22),
    },
    ferrium_plate: {
      geometry: buildFerriumPlateGeo(),
      material: makeMat(0.3, 0.62),
    },
    quartz_powder: {
      geometry: buildQuartzPowderGeo(),
      material: makeMat(0.26, 0.34),
    },
    bio_fiber: {
      geometry: buildBioFiberGeo(),
      material: makeMat(0.4, 0.26),
    },
    mech_frame: {
      geometry: buildMechFrameGeo(),
      material: makeMat(0.32, 0.54),
    },
    power_cell: {
      geometry: buildPowerCellGeo(),
      material: makeMat(0.26, 0.34),
    },
    pulse_cartridge: {
      geometry: buildPulseCartridgeGeo(),
      material: makeMat(0.3, 0.5),
    },
    stabilizer_core: {
      geometry: buildStabilizerCoreGeo(),
      material: makeMat(0.24, 0.38),
    },
  };
}
