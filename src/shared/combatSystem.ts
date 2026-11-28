import {
  ELEVATION_HEIGHT,
  inBounds,
  MAP_SIZE,
  OUTPOST_TILE_X,
  OUTPOST_TILE_Z,
  PLAYER_BASE_SPEED,
  PLAYER_EXO_JUMP_VEL,
  PLAYER_EXO_SPEED,
  PLAYER_GRAVITY,
  PLAYER_JUMP_VEL,
  PLAYER_WEAPON_RANGE,
  SPIRE_TILE_X,
  SPIRE_TILE_Z,
  STARTER_SPAWN_X,
  STARTER_SPAWN_Z,
  TURRET_RANGE,
  ZIPLINE_SPEED,
  tileIdx,
} from './constants.ts';
import { recordDepotDeposit } from './beltSystem.ts';
import { removeBuilding } from './mapGen.ts';
import { getToolLevel } from './registry.ts';
import type { EnemyEntity, PlayerEntity, WorldState } from './types.ts';

export function simGroundHeightAt(state: WorldState, x: number, z: number): number {
  const ix = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(x)));
  const iz = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(z)));
  const idx = tileIdx(ix, iz);
  const baseElev = state.elevations[idx];
  if (state.ramps[idx] !== 1) {
    return baseElev * ELEVATION_HEIGHT;
  }

  // Smoothly interpolate walkable ramp elevation
  let xStart = ix;
  while (xStart > 0 && state.ramps[tileIdx(xStart - 1, iz)] === 1) xStart--;
  let xEnd = ix;
  while (xEnd < MAP_SIZE - 1 && state.ramps[tileIdx(xEnd + 1, iz)] === 1) xEnd++;

  let zStart = iz;
  while (zStart > 0 && state.ramps[tileIdx(ix, zStart - 1)] === 1) zStart--;
  let zEnd = iz;
  while (zEnd < MAP_SIZE - 1 && state.ramps[tileIdx(ix, zEnd + 1)] === 1) zEnd++;

  const nElev = inBounds(ix, zStart - 1) ? state.elevations[tileIdx(ix, zStart - 1)] : baseElev;
  const sElev = inBounds(ix, zEnd + 1) ? state.elevations[tileIdx(ix, zEnd + 1)] : baseElev;
  if (nElev !== sElev) {
    const t = (z - zStart) / Math.max(1, zEnd - zStart + 1);
    return (nElev + (sElev - nElev) * Math.max(0, Math.min(1, t))) * ELEVATION_HEIGHT;
  }

  const wElev = inBounds(xStart - 1, iz) ? state.elevations[tileIdx(xStart - 1, iz)] : baseElev;
  const eElev = inBounds(xEnd + 1, iz) ? state.elevations[tileIdx(xEnd + 1, iz)] : baseElev;
  if (wElev !== eElev) {
    const t = (x - xStart) / Math.max(1, xEnd - xStart + 1);
    return (wElev + (eElev - wElev) * Math.max(0, Math.min(1, t))) * ELEVATION_HEIGHT;
  }

  return baseElev * ELEVATION_HEIGHT;
}

function canWalkOrLeapBetween(
  state: WorldState,
  fx: number,
  fz: number,
  tx: number,
  tz: number,
  playerY: number,
  isAirborne: boolean
): boolean {
  const ix0 = Math.floor(fx);
  const iz0 = Math.floor(fz);
  const ix1 = Math.floor(tx);
  const iz1 = Math.floor(tz);
  if (!inBounds(ix1, iz1)) return false;
  if (ix0 === ix1 && iz0 === iz1) return true;

  const i0 = tileIdx(ix0, iz0);
  const i1 = tileIdx(ix1, iz1);
  const elev0 = state.elevations[i0];
  const elev1 = state.elevations[i1];

  if (elev0 === elev1) return true;
  if (state.ramps[i0] === 1 || state.ramps[i1] === 1) {
    return Math.abs(elev0 - elev1) <= 1;
  }

  // LEDGE JUMPING:
  // 1) Jumping / airborne Pioneers can leap freely off ANY higher cliff ledge onto lower terrain!
  if (elev1 < elev0 && isAirborne) {
    return true;
  }

  // 2) Rocket-boot / high-jump Pioneers whose airborne height clears the upper lip can vault UP a ledge!
  const targetLipY = elev1 * ELEVATION_HEIGHT;
  if (isAirborne && playerY >= targetLipY - 0.36) {
    return true;
  }

  return false;
}

export function triggerPlayerJump(state: WorldState, player: PlayerEntity): boolean {
  if (player.zipline) {
    // Allow pressing Jump mid-zipline to hop off cleanly into an airborne arc!
    player.zipline = null;
    player.vy = (state.unlockedGear.exo_boots ? PLAYER_EXO_JUMP_VEL : PLAYER_JUMP_VEL) * 0.75;
    return true;
  }
  const groundY = simGroundHeightAt(state, player.x, player.z);
  const curY = player.y ?? groundY;
  if (curY <= groundY + 0.12 && (player.vy ?? 0) <= 0.25) {
    player.y = Math.max(curY, groundY + 0.02);
    player.vy = state.unlockedGear.exo_boots ? PLAYER_EXO_JUMP_VEL : PLAYER_JUMP_VEL;
    return true;
  }
  return false;
}

const DISMOUNT_ANGLE_OFFSETS: readonly number[] = [
  0,
  Math.PI * 0.25,
  -Math.PI * 0.25,
  Math.PI * 0.5,
  -Math.PI * 0.5,
  Math.PI * 0.75,
  -Math.PI * 0.75,
  Math.PI,
];

function resolveZiplineDismountPos(
  state: WorldState,
  destBuildingId: number,
  bx: number,
  bz: number,
  dx: number,
  dz: number
): { x: number; z: number } {
  const len = Math.hypot(dx, dz);
  const ux = len > 1e-4 ? dx / len : 0;
  const uz = len > 1e-4 ? dz / len : 1;
  const baseAngle = Math.atan2(uz, ux);

  const destB = state.buildings[destBuildingId];
  const halfW = destB ? destB.w * 0.5 : 0.5;
  const halfH = destB ? destB.h * 0.5 : 0.5;
  const centerTileX = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(bx)));
  const centerTileZ = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(bz)));
  const destElev = destB
    ? state.elevations[tileIdx(destB.x, destB.z)]
    : state.elevations[tileIdx(centerTileX, centerTileZ)];

  for (let pass = 0; pass < 2; pass++) {
    for (const offset of DISMOUNT_ANGLE_OFFSETS) {
      const ang = baseAngle + offset;
      const cx = Math.cos(ang);
      const cz = Math.sin(ang);
      const boxEdgeDist = Math.min(
        halfW / Math.max(1e-4, Math.abs(cx)),
        halfH / Math.max(1e-4, Math.abs(cz))
      );
      const radius = boxEdgeDist + 0.42;
      const candX = bx + cx * radius;
      const candZ = bz + cz * radius;
      const tx = Math.floor(candX);
      const tz = Math.floor(candZ);
      if (tx < 1 || tx > MAP_SIZE - 2 || tz < 1 || tz > MAP_SIZE - 2) continue;

      const idx = tileIdx(tx, tz);
      const sameElevOrRamp =
        state.elevations[idx] === destElev ||
        (state.ramps[idx] === 1 && Math.abs(state.elevations[idx] - destElev) <= 1);
      if (!sameElevOrRamp) continue;

      if (pass === 0) {
        if (state.buildingGrid[idx] === 0) {
          return { x: candX, z: candZ };
        }
      } else if (!destB || state.buildingGrid[idx] !== destB.id) {
        return { x: candX, z: candZ };
      }
    }
  }

  const fallbackEdgeDist = Math.min(
    halfW / Math.max(1e-4, Math.abs(ux)),
    halfH / Math.max(1e-4, Math.abs(uz))
  );
  return {
    x: Math.max(1.2, Math.min(MAP_SIZE - 1.2, bx + ux * (fallbackEdgeDist + 0.38))),
    z: Math.max(1.2, Math.min(MAP_SIZE - 1.2, bz + uz * (fallbackEdgeDist + 0.38))),
  };
}

export function startPlayerZipline(
  state: WorldState,
  player: PlayerEntity,
  preferTargetX?: number,
  preferTargetZ?: number
): boolean {
  if (!state.unlockedGear.zipline_harness) return false;
  if (player.zipline) {
    const z = player.zipline;
    const px = Math.floor(player.x);
    const pz = Math.floor(player.z);
    const underId = inBounds(px, pz) ? state.buildingGrid[tileIdx(px, pz)] : 0;
    if (underId > 0 && (underId === z.fromId || underId === z.toId)) {
      const b = state.buildings[underId];
      if (b) {
        const landing = resolveZiplineDismountPos(
          state,
          underId,
          b.x + b.w * 0.5,
          b.z + b.h * 0.5,
          z.bx - z.ax,
          z.bz - z.az
        );
        player.x = landing.x;
        player.z = landing.z;
      }
    }
    player.zipline = null;
    player.y = simGroundHeightAt(state, player.x, player.z);
    player.vy = 0;
    return true;
  }

  let nearestNodeId = -1;
  let nearestX = 0;
  let nearestZ = 0;
  let bestDist2 = 4.8 * 4.8;

  for (const link of state.pylonLinks) {
    const dA = (link.ax - player.x) ** 2 + (link.az - player.z) ** 2;
    if (dA < bestDist2) {
      bestDist2 = dA;
      nearestNodeId = link.aId;
      nearestX = link.ax;
      nearestZ = link.az;
    }
    const dB = (link.bx - player.x) ** 2 + (link.bz - player.z) ** 2;
    if (dB < bestDist2) {
      bestDist2 = dB;
      nearestNodeId = link.bId;
      nearestX = link.bx;
      nearestZ = link.bz;
    }
  }

  if (nearestNodeId < 0) return false;

  const dirX =
    preferTargetX !== undefined
      ? preferTargetX - nearestX
      : Math.abs(player.moveX) + Math.abs(player.moveZ) > 0.1
        ? player.moveX
        : Math.sin(player.facing);
  const dirZ =
    preferTargetZ !== undefined
      ? preferTargetZ - nearestZ
      : Math.abs(player.moveX) + Math.abs(player.moveZ) > 0.1
        ? player.moveZ
        : Math.cos(player.facing);
  const dirLen = Math.hypot(dirX, dirZ) || 1;
  const ndx = dirX / dirLen;
  const ndz = dirZ / dirLen;

  let chosen: { toId: number; bx: number; bz: number; score: number } | null = null;
  for (const link of state.pylonLinks) {
    if (link.aId === nearestNodeId) {
      const lx = link.bx - link.ax;
      const lz = link.bz - link.az;
      const lLen = Math.hypot(lx, lz) || 1;
      const dot = (lx / lLen) * ndx + (lz / lLen) * ndz;
      if (!chosen || dot > chosen.score) {
        chosen = { toId: link.bId, bx: link.bx, bz: link.bz, score: dot };
      }
    } else if (link.bId === nearestNodeId) {
      const lx = link.ax - link.bx;
      const lz = link.az - link.bz;
      const lLen = Math.hypot(lx, lz) || 1;
      const dot = (lx / lLen) * ndx + (lz / lLen) * ndz;
      if (!chosen || dot > chosen.score) {
        chosen = { toId: link.aId, bx: link.ax, bz: link.az, score: dot };
      }
    }
  }

  if (!chosen) return false;

  player.x = nearestX;
  player.z = nearestZ;
  player.vy = 0;
  player.zipline = {
    fromId: nearestNodeId,
    toId: chosen.toId,
    ax: nearestX,
    az: nearestZ,
    bx: chosen.bx,
    bz: chosen.bz,
    t: 0,
  };
  return true;
}

function getLandmarkCenter(
  state: WorldState,
  type: 'anchor_core' | 'outpost_alpha' | 'orbital_spire',
  fallbackX: number,
  fallbackZ: number
): { x: number; z: number } {
  for (const b of Object.values(state.buildings)) {
    if (b.type === type) {
      return { x: b.x + b.w * 0.5, z: b.z + b.h * 0.5 };
    }
  }
  return { x: fallbackX, z: fallbackZ };
}

function canBiterTraverse(
  state: WorldState,
  fx: number,
  fz: number,
  tx: number,
  tz: number
): boolean {
  const ix0 = Math.floor(fx);
  const iz0 = Math.floor(fz);
  const ix1 = Math.floor(tx);
  const iz1 = Math.floor(tz);
  if (!inBounds(ix1, iz1)) return false;
  if (ix0 === ix1 && iz0 === iz1) return true;
  const i0 = tileIdx(ix0, iz0);
  const i1 = tileIdx(ix1, iz1);
  const elev0 = state.elevations[i0];
  const elev1 = state.elevations[i1];
  if (elev0 === elev1) return true;
  if (state.ramps[i0] === 1 || state.ramps[i1] === 1) {
    return Math.abs(elev0 - elev1) <= 1;
  }
  return false;
}

function tickBotBehavior(state: WorldState, bot: PlayerEntity, dt: number): void {
  const humans = Object.values(state.players).filter((p) => !p.isBot);
  const leader = humans[0];
  const outpostPos = getLandmarkCenter(state, 'outpost_alpha', OUTPOST_TILE_X + 1.5, OUTPOST_TILE_Z + 1.5);
  const spirePos = getLandmarkCenter(state, 'orbital_spire', SPIRE_TILE_X + 2.0, SPIRE_TILE_Z + 2.0);
  const corePos = getLandmarkCenter(state, 'anchor_core', STARTER_SPAWN_X, STARTER_SPAWN_Z);

  let goalX = leader ? leader.x + 3.2 : STARTER_SPAWN_X + 3.0;
  let goalZ = leader ? leader.z + 2.2 : STARTER_SPAWN_Z;

  if (state.wave.active) {
    goalX = state.wave.kind === 'outpost' ? outpostPos.x : spirePos.x;
    goalZ = (state.wave.kind === 'outpost' ? outpostPos.z : spirePos.z) + 3.0;
  } else {
    // Intercept hostile raid biters threatening the factory or leader first!
    let raidThreat: EnemyEntity | null = null;
    let bestThreatD2 = 24 * 24;
    for (const e of Object.values(state.enemies)) {
      if (e.kind === 'nest') continue;
      const dCore2 = (e.x - corePos.x) ** 2 + (e.z - corePos.z) ** 2;
      const dLead2 = leader ? (e.x - leader.x) ** 2 + (e.z - leader.z) ** 2 : Infinity;
      const minD2 = Math.min(dCore2, dLead2);
      if (minD2 < bestThreatD2) {
        bestThreatD2 = minD2;
        raidThreat = e;
      }
    }
    if (raidThreat) {
      goalX = raidThreat.x;
      goalZ = raidThreat.z;
    } else {
      const ghosts = Object.values(state.ghosts);
      if (ghosts.length > 0) {
        const g = ghosts[0];
        goalX = g.x + g.w * 0.5 + 1.2;
        goalZ = g.z + g.h * 0.5 + 1.2;
      }
    }
  }

  const dx = goalX - bot.x;
  const dz = goalZ - bot.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 2.4) {
    bot.moveX = dx / dist;
    bot.moveZ = dz / dist;
    bot.facing = Math.atan2(bot.moveX, bot.moveZ);
    const nextX = bot.x + bot.moveX * dt * 6;
    const nextZ = bot.z + bot.moveZ * dt * 6;
    const botY = bot.y ?? simGroundHeightAt(state, bot.x, bot.z);
    if (!canWalkOrLeapBetween(state, bot.x, bot.z, nextX, nextZ, botY, false)) {
      // Bot can jump off ledges just like players, or hover-rejoin if far behind!
      const i0 = tileIdx(Math.floor(bot.x), Math.floor(bot.z));
      const i1 = inBounds(Math.floor(nextX), Math.floor(nextZ))
        ? tileIdx(Math.floor(nextX), Math.floor(nextZ))
        : i0;
      if (state.elevations[i1] < state.elevations[i0]) {
        triggerPlayerJump(state, bot);
      } else if (dist > 12) {
        bot.x = goalX;
        bot.z = goalZ;
        bot.y = simGroundHeightAt(state, bot.x, bot.z);
      }
    }
  } else {
    bot.moveX = 0;
    bot.moveZ = 0;
  }
  bot.cursorX = Math.floor(bot.x);
  bot.cursorZ = Math.floor(bot.z);
}

function damageEnemy(state: WorldState, enemy: EnemyEntity, dmg: number): void {
  enemy.hp -= dmg;
  if (enemy.hp <= 0) {
    const wasNest = enemy.kind === 'nest';
    const ex = enemy.x;
    const ez = enemy.z;
    delete state.enemies[enemy.id];
    state.events.push({ kind: 'explosion', x: ex, z: ez, color: wasNest ? '#f43f5e' : '#fb923c' });
    if (wasNest) {
      recordDepotDeposit(state, 'aether_quartz', 8);
      recordDepotDeposit(state, 'ferrium_plate', 14);
      state.events.push({
        kind: 'milestone',
        x: ex,
        z: ez,
        text: 'Alien Spawner Destroyed! +8 Quartz, +14 Iron Plates salvaged.',
      });
    }
  }
}

export function firePlayerWeaponAt(
  state: WorldState,
  player: PlayerEntity,
  tx: number,
  tz: number
): void {
  if (player.fireCooldown > 0) return;

  const carbine = state.unlockedGear.arc_carbine;
  const scanLvl = getToolLevel(state, 'scanner');
  const rangeBonus = (scanLvl - 1) * 1.5;
  let target: EnemyEntity | null = null;
  let bestScore = Infinity;
  const maxRange2 = (PLAYER_WEAPON_RANGE + 2.5 + rangeBonus) ** 2;

  for (const e of Object.values(state.enemies)) {
    const dPlayer2 = (e.x - player.x) ** 2 + (e.z - player.z) ** 2;
    if (dPlayer2 > maxRange2) continue;
    const dAim2 = (e.x - tx) ** 2 + (e.z - tz) ** 2;
    if (dAim2 < 25) {
      const priorityBias = e.kind === 'nest' || e.kind === 'warden' ? -3.0 : 0;
      const score = dAim2 * 0.65 + dPlayer2 * 0.15 + priorityBias;
      if (score < bestScore) {
        bestScore = score;
        target = e;
      }
    }
  }

  if (!target) return;

  const hasAmmo = (state.depot.pulse_cartridge ?? 0) > 0;
  if (carbine && hasAmmo && Math.random() < 0.35) {
    state.depot.pulse_cartridge--;
  }

  const baseDmg = scanLvl === 4 ? 62 : scanLvl === 3 ? 46 : scanLvl === 2 ? 34 : hasAmmo ? 24 : 20;
  const arcDmg = scanLvl === 4 ? 86 : scanLvl === 3 ? 70 : scanLvl === 2 ? 58 : hasAmmo ? 48 : 35;
  const dmg = carbine ? arcDmg : baseDmg;
  player.fireCooldown =
    scanLvl >= 4
      ? 0.18
      : carbine
        ? Math.max(0.19, 0.24 - (scanLvl - 1) * 0.02)
        : Math.max(0.24, 0.34 - (scanLvl - 1) * 0.03);
  player.facing = Math.atan2(target.x - player.x, target.z - player.z);

  const hitX = target.x;
  const hitZ = target.z;
  state.events.push({
    kind: 'laser',
    x: player.x,
    z: player.z,
    tx: hitX,
    tz: hitZ,
    color: carbine || scanLvl >= 3 ? '#fde047' : '#fbbf24',
  });
  damageEnemy(state, target, dmg);

  const maxBounces = carbine ? (scanLvl >= 4 ? 3 : scanLvl >= 3 ? 2 : 1) : scanLvl >= 4 ? 1 : 0;
  if (maxBounces > 0) {
    let bounces = 0;
    for (const e2 of Object.values(state.enemies)) {
      if (e2.id === target.id) continue;
      const d2 = (e2.x - hitX) ** 2 + (e2.z - hitZ) ** 2;
      if (d2 <= 34) {
        state.events.push({
          kind: 'laser',
          x: hitX,
          z: hitZ,
          tx: e2.x,
          tz: e2.z,
          color: '#f59e0b',
        });
        damageEnemy(state, e2, Math.round(dmg * 0.65));
        bounces++;
        if (bounces >= maxBounces) break;
      }
    }
  }
}

function spawnWaveEnemy(
  state: WorldState,
  cx: number,
  cz: number,
  kind: 'mite' | 'stalker' | 'warden',
  preferElev?: number
): void {
  let x = cx;
  let z = cz;
  for (let attempt = 0; attempt < 8; attempt++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = preferElev !== undefined ? 4 + Math.random() * 4 : 13 + Math.random() * 4;
    const candX = Math.max(2, Math.min(MAP_SIZE - 3, cx + Math.cos(angle) * radius));
    const candZ = Math.max(2, Math.min(MAP_SIZE - 3, cz + Math.sin(angle) * radius));
    const idx = tileIdx(Math.floor(candX), Math.floor(candZ));
    if (
      state.buildingGrid[idx] === 0 &&
      (preferElev === undefined || state.elevations[idx] === preferElev || state.ramps[idx] === 1)
    ) {
      x = candX;
      z = candZ;
      break;
    }
    x = candX;
    z = candZ;
  }
  const id = state.nextEntityId++;
  const stats =
    kind === 'warden'
      ? { hp: 210, speed: 2.3 }
      : kind === 'stalker'
        ? { hp: 85, speed: 4.1 }
        : { hp: 52, speed: 3.2 };

  state.enemies[id] = {
    id,
    kind,
    x,
    z,
    hp: stats.hp,
    maxHp: stats.hp,
    speed: stats.speed,
    cooldown: 0.5,
  };
}

export function tickPlayersAndCombat(state: WorldState, dt: number): void {
  const moveSpeed = state.unlockedGear.exo_boots ? PLAYER_EXO_SPEED : PLAYER_BASE_SPEED;
  const fabLvl = getToolLevel(state, 'fabricator');
  const ziplineMult = fabLvl === 4 ? 1.8 : fabLvl === 3 ? 1.5 : fabLvl === 2 ? 1.25 : 1.0;
  const outpostPos = getLandmarkCenter(state, 'outpost_alpha', OUTPOST_TILE_X + 1.5, OUTPOST_TILE_Z + 1.5);
  const spirePos = getLandmarkCenter(state, 'orbital_spire', SPIRE_TILE_X + 2.0, SPIRE_TILE_Z + 2.0);
  const corePos = getLandmarkCenter(state, 'anchor_core', STARTER_SPAWN_X, STARTER_SPAWN_Z);

  // 1. Update Players (Movement, 3D Jump & Ledge-Drop Physics, Ziplines, Auto-Defense)
  for (const p of Object.values(state.players)) {
    if (p.isBot) {
      tickBotBehavior(state, p, dt);
    }

    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    if (p.hp < p.maxHp) {
      p.hp = Math.min(p.maxHp, p.hp + 4 * dt);
    }

    if (p.zipline) {
      const z = p.zipline;
      const segLen = Math.max(1, Math.hypot(z.bx - z.ax, z.bz - z.az));
      z.t += (ZIPLINE_SPEED * ziplineMult * dt) / segLen;
      if (z.t >= 1) {
        const travelDx = (z.bx - z.ax) / segLen;
        const travelDz = (z.bz - z.az) / segLen;
        let nextHop: { toId: number; bx: number; bz: number; dot: number } | null = null;
        for (const link of state.pylonLinks) {
          if (link.aId === z.toId && link.bId !== z.fromId) {
            const lx = link.bx - link.ax;
            const lz = link.bz - link.az;
            const ll = Math.hypot(lx, lz) || 1;
            const dot = (lx / ll) * travelDx + (lz / ll) * travelDz;
            if (dot > 0.55 && (!nextHop || dot > nextHop.dot)) {
              nextHop = { toId: link.bId, bx: link.bx, bz: link.bz, dot };
            }
          } else if (link.bId === z.toId && link.aId !== z.fromId) {
            const lx = link.ax - link.bx;
            const lz = link.az - link.bz;
            const ll = Math.hypot(lx, lz) || 1;
            const dot = (lx / ll) * travelDx + (lz / ll) * travelDz;
            if (dot > 0.55 && (!nextHop || dot > nextHop.dot)) {
              nextHop = { toId: link.aId, bx: link.ax, bz: link.az, dot };
            }
          }
        }
        if (nextHop) {
          p.x = z.bx;
          p.z = z.bz;
          p.zipline = {
            fromId: z.toId,
            toId: nextHop.toId,
            ax: z.bx,
            az: z.bz,
            bx: nextHop.bx,
            bz: nextHop.bz,
            t: 0,
          };
        } else {
          const landing = resolveZiplineDismountPos(
            state,
            z.toId,
            z.bx,
            z.bz,
            travelDx,
            travelDz
          );
          p.x = landing.x;
          p.z = landing.z;
          p.y = simGroundHeightAt(state, p.x, p.z);
          p.vy = 0;
          p.facing = Math.atan2(travelDx, travelDz);
          p.zipline = null;
        }
      } else {
        p.x = z.ax + (z.bx - z.ax) * z.t;
        p.z = z.az + (z.bz - z.az) * z.t;
        p.y = simGroundHeightAt(state, p.x, p.z) + 1.4;
        p.vy = 0;
      }
    } else {
      const prevGroundY = simGroundHeightAt(state, p.x, p.z);
      let curY = p.y ?? prevGroundY;
      let curVy = p.vy ?? 0;

      // Integrate vertical jump / ledge-fall velocity first so jumping immediately enables ledge clearance!
      const wasAirborne = curY > prevGroundY + 0.03 || curVy > 0.05;
      if (wasAirborne) {
        curY += curVy * dt;
        curVy -= PLAYER_GRAVITY * dt;
      }

      const isAirborneNow = wasAirborne || curY > prevGroundY + 0.03;

      if (Math.abs(p.moveX) > 0.01 || Math.abs(p.moveZ) > 0.01) {
        const len = Math.hypot(p.moveX, p.moveZ);
        const nx = p.moveX / Math.max(1, len);
        const nz = p.moveZ / Math.max(1, len);
        const airSpeedBoost = isAirborneNow ? 1.08 : 1.0;
        const stepDist = moveSpeed * airSpeedBoost * dt;
        const tryX = Math.max(1, Math.min(MAP_SIZE - 1.2, p.x + nx * stepDist));
        const tryZ = Math.max(1, Math.min(MAP_SIZE - 1.2, p.z + nz * stepDist));

        if (canWalkOrLeapBetween(state, p.x, p.z, tryX, tryZ, curY, isAirborneNow)) {
          p.x = tryX;
          p.z = tryZ;
        } else if (canWalkOrLeapBetween(state, p.x, p.z, tryX, p.z, curY, isAirborneNow)) {
          p.x = tryX;
        } else if (canWalkOrLeapBetween(state, p.x, p.z, p.x, tryZ, curY, isAirborneNow)) {
          p.z = tryZ;
        }
      }

      const newGroundY = simGroundHeightAt(state, p.x, p.z);
      if (!isAirborneNow) {
        curY = newGroundY;
        curVy = 0;
      } else if (curY <= newGroundY) {
        curY = newGroundY;
        curVy = 0;
      }

      p.y = curY;
      p.vy = curVy;
    }

    if (p.fireCooldown <= 0 && !p.zipline) {
      let closest: EnemyEntity | null = null;
      let closestD2 = PLAYER_WEAPON_RANGE * PLAYER_WEAPON_RANGE;
      for (const e of Object.values(state.enemies)) {
        const d2 = (e.x - p.x) ** 2 + (e.z - p.z) ** 2;
        if (d2 < closestD2) {
          closestD2 = d2;
          closest = e;
        }
      }
      if (closest) {
        firePlayerWeaponAt(state, p, closest.x, closest.z);
      }
    }
  }

  // 2. Autocannon Turrets (3-Tier Feed: Direct Belt Magazine Overdrive > Depot Reserve > Backup Capacitor)
  const baseTurretRange2 = TURRET_RANGE * TURRET_RANGE;
  const beltTurretRange2 = (TURRET_RANGE + 2.0) * (TURRET_RANGE + 2.0);

  for (const b of Object.values(state.buildings)) {
    if (b.type !== 'pulse_turret') continue;
    if (!b.powered) {
      b.status = 'no_power';
      continue;
    }
    b.cooldown = Math.max(0, b.cooldown - dt * state.powerStats.satisfaction);
    b.status = 'idle';

    if (b.cooldown <= 0) {
      const beltMags = b.inputs.pulse_cartridge ?? 0;
      const depotMags = state.depot.pulse_cartridge ?? 0;
      // b.rrIndex > 0 = chambered belt-overdrive rounds remaining; < 0 = chambered depot-ammo rounds remaining
      const hasBeltChamber = b.rrIndex > 0 || beltMags > 0;
      const maxRange2 = hasBeltChamber ? beltTurretRange2 : baseTurretRange2;

      const tx = b.x + 0.5;
      const tz = b.z + 0.5;
      let target: EnemyEntity | null = null;
      let bestD2 = maxRange2;
      for (const e of Object.values(state.enemies)) {
        const d2 = (e.x - tx) ** 2 + (e.z - tz) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          target = e;
        }
      }
      if (target) {
        b.status = 'working';
        b.dir =
          Math.abs(target.x - tx) >= Math.abs(target.z - tz)
            ? target.x >= tx
              ? 1
              : 3
            : target.z >= tz
              ? 2
              : 0;

        let dmg = 24;
        let boltColor = '#fde68a';
        if (hasBeltChamber) {
          if (b.rrIndex <= 0) {
            b.inputs.pulse_cartridge = Math.max(0, beltMags - 1);
            b.rrIndex = 3; // 3 Armor-Piercing bursts per belt-fed magazine!
          }
          b.rrIndex--;
          b.cooldown = 0.3;
          dmg = 56;
          boltColor = '#f97316';
        } else if (b.rrIndex < 0 || depotMags > 0) {
          if (b.rrIndex >= 0) {
            state.depot.pulse_cartridge = Math.max(0, depotMags - 1);
            b.rrIndex = -3; // 3 standard bursts per depot magazine!
          }
          b.rrIndex++;
          b.cooldown = 0.46;
          dmg = 44;
          boltColor = '#fbbf24';
        } else {
          b.cooldown = 0.82;
        }

        state.events.push({
          kind: 'turret_bolt',
          x: tx,
          z: tz,
          tx: target.x,
          tz: target.z,
          color: boltColor,
        });
        damageEnemy(state, target, dmg);
      }
    }
  }

  // 3. Defense Wave Spawner & Factorio Industrial Smog Raid Trigger
  let mobileCount = 0;
  const nests: EnemyEntity[] = [];
  for (const e of Object.values(state.enemies)) {
    if (e.kind === 'nest') nests.push(e);
    else mobileCount++;
  }

  if (state.wave.active) {
    state.wave.timer -= dt;
    state.wave.spawnTimer -= dt;
    const hubX = state.wave.kind === 'outpost' ? outpostPos.x : spirePos.x;
    const hubZ = state.wave.kind === 'outpost' ? outpostPos.z : spirePos.z;

    if (state.wave.spawnTimer <= 0 && state.wave.timer > 5) {
      const count = Math.max(2, Math.min(4, Object.keys(state.players).length + 1));
      for (let i = 0; i < count; i++) {
        const roll = Math.random();
        const kind =
          state.wave.kind === 'spire' && roll > 0.72
            ? 'warden'
            : roll > 0.55
              ? 'stalker'
              : 'mite';
        spawnWaveEnemy(state, hubX, hubZ, kind);
      }
      state.wave.spawnTimer = state.wave.kind === 'spire' ? 4.2 : 5.0;
    }

    if (state.wave.timer <= 0) {
      const finishedKind = state.wave.kind;
      state.wave.active = false;
      state.wave.timer = 0;

      for (const e of Object.values(state.enemies)) {
        if (e.kind !== 'nest') {
          state.events.push({ kind: 'explosion', x: e.x, z: e.z, color: '#f59e0b' });
          delete state.enemies[e.id];
        }
      }

      if (finishedKind === 'outpost') {
        state.outpostReclaimed = true;
        state.techTier = Math.max(state.techTier, 2) as 1 | 2 | 3;
        state.completedContracts.tier2_outpost_alpha = true;
        state.events.push({
          kind: 'milestone',
          x: outpostPos.x,
          z: outpostPos.z,
          text: 'Supply Outpost Reclaimed! Tier 2 Greenhouses, Capacitor Cells & Exo-Boots Unlocked!',
        });
      } else {
        state.spireCompleted = true;
        state.completedContracts.spire_activation = true;
        state.events.push({
          kind: 'milestone',
          x: spirePos.x,
          z: spirePos.z,
          text: 'ROCKET STABILIZER LAUNCHED! Frontier Industrial Network Complete!',
        });
      }
    }
  } else if ((state.pollutionLevel ?? 0) >= 100) {
    if (nests.length === 0) {
      // Clearing every Alien Spawner Nest permanently pacifies frontier smog raids!
      state.pollutionLevel = 99;
    } else if (mobileCount < 14) {
      let nearestNest = nests[0];
      let bestNestD2 = Infinity;
      for (const n of nests) {
        const d2 = (n.x - corePos.x) ** 2 + (n.z - corePos.z) ** 2;
        if (d2 < bestNestD2) {
          bestNestD2 = d2;
          nearestNest = n;
        }
      }
      state.pollutionLevel = 12;
      const coreElev = state.elevations[tileIdx(Math.floor(corePos.x), Math.floor(corePos.z))];
      const vx = nearestNest.x - corePos.x;
      const vz = nearestNest.z - corePos.z;
      const vLen = Math.hypot(vx, vz) || 1;
      const raidDist = Math.min(vLen, 26);
      const raidOriginX = corePos.x + (vx / vLen) * raidDist;
      const raidOriginZ = corePos.z + (vz / vLen) * raidDist;

      const raidSize = state.techTier >= 3 ? 5 : state.techTier === 2 ? 4 : 3;
      for (let i = 0; i < raidSize; i++) {
        const kind =
          state.techTier >= 3 && i === 0
            ? 'warden'
            : i % 2 === 1
              ? 'stalker'
              : 'mite';
        spawnWaveEnemy(state, raidOriginX, raidOriginZ, kind, coreElev);
        mobileCount++;
      }
      state.events.push({
        kind: 'wave_start',
        x: raidOriginX,
        z: raidOriginZ,
        text: 'SMOG RAID: Industrial emissions drew a Biter Raid toward your factory!',
      });
    }
  }

  // 4. Enemy AI (Static Spawner Hives + Cliff-Aware Mobile Biters targeting Polluting Industry)
  const playersList = Object.values(state.players);
  const industryTargets: Array<{ x: number; z: number; weight: number }> = [];
  if (!state.wave.active) {
    for (const b of Object.values(state.buildings)) {
      if (
        b.type === 'mining_rig' ||
        b.type === 'refiner' ||
        b.type === 'assembler' ||
        b.type === 'thermal_bank' ||
        b.type === 'pulse_turret' ||
        b.type === 'anchor_core'
      ) {
        industryTargets.push({
          x: b.x + b.w * 0.5,
          z: b.z + b.h * 0.5,
          weight: b.status === 'working' ? 0.78 : 1.0,
        });
      }
    }
  }

  for (const e of Object.values(state.enemies)) {
    e.cooldown = Math.max(0, e.cooldown - dt);

    if (e.kind === 'nest') {
      if (e.cooldown <= 0 && mobileCount < 10) {
        const nearPlayer = playersList.some(
          (p) => (p.x - e.x) ** 2 + (p.z - e.z) ** 2 <= 11.5 * 11.5
        );
        if (nearPlayer) {
          const nestElev = state.elevations[tileIdx(Math.floor(e.x), Math.floor(e.z))];
          spawnWaveEnemy(state, e.x, e.z, 'mite', nestElev);
          mobileCount++;
          e.cooldown = 6.0;
        }
      }
      continue;
    }

    let goalX = state.wave.active
      ? state.wave.kind === 'outpost'
        ? outpostPos.x
        : spirePos.x
      : corePos.x;
    let goalZ = state.wave.active
      ? state.wave.kind === 'outpost'
        ? outpostPos.z
        : spirePos.z
      : corePos.z;

    if (!state.wave.active && industryTargets.length > 0) {
      let bestIndScore = Infinity;
      for (const ind of industryTargets) {
        const s = ((ind.x - e.x) ** 2 + (ind.z - e.z) ** 2) * ind.weight;
        if (s < bestIndScore) {
          bestIndScore = s;
          goalX = ind.x;
          goalZ = ind.z;
        }
      }
    }

    let bestP: PlayerEntity | null = null;
    let bestD2 = 15 * 15;

    for (const p of playersList) {
      if (p.zipline) continue;
      const d2 = (p.x - e.x) ** 2 + (p.z - e.z) ** 2;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestP = p;
      }
    }
    if (bestP) {
      goalX = bestP.x;
      goalZ = bestP.z;
    }

    const dx = goalX - e.x;
    const dz = goalZ - e.z;
    const dist = Math.hypot(dx, dz) || 1;
    if (dist > 1.1) {
      const stepX = (dx / dist) * e.speed * dt;
      const stepZ = (dz / dist) * e.speed * dt;
      const tryX = Math.max(1.2, Math.min(MAP_SIZE - 1.2, e.x + stepX));
      const tryZ = Math.max(1.2, Math.min(MAP_SIZE - 1.2, e.z + stepZ));
      if (canBiterTraverse(state, e.x, e.z, tryX, tryZ)) {
        e.x = tryX;
        e.z = tryZ;
      } else if (canBiterTraverse(state, e.x, e.z, tryX, e.z)) {
        e.x = tryX;
      } else if (canBiterTraverse(state, e.x, e.z, e.x, tryZ)) {
        e.z = tryZ;
      }
    } else if (bestP && e.cooldown <= 0) {
      bestP.hp -= e.kind === 'warden' ? 18 : 12;
      e.cooldown = 1.0;
      if (bestP.hp <= 0) {
        bestP.hp = bestP.maxHp;
        bestP.x = corePos.x;
        bestP.z = corePos.z + 3.0;
        bestP.y = simGroundHeightAt(state, bestP.x, bestP.z);
        bestP.vy = 0;
      }
    }

    const exTile = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(e.x)));
    const ezTile = Math.max(0, Math.min(MAP_SIZE - 1, Math.floor(e.z)));
    const bId = state.buildingGrid[tileIdx(exTile, ezTile)];
    if (bId > 0 && e.cooldown <= 0) {
      const b = state.buildings[bId];
      if (b && b.type !== 'anchor_core' && b.type !== 'outpost_alpha' && b.type !== 'orbital_spire') {
        b.hp -= e.kind === 'warden' ? 28 : 18;
        e.cooldown = 1.1;
        if (b.hp <= 0) {
          const bx = b.x + b.w * 0.5;
          const bz = b.z + b.h * 0.5;
          removeBuilding(state, b.id, false);
          state.events.push({ kind: 'explosion', x: bx, z: bz, color: '#ef4444' });
        }
      }
    }
  }
}
