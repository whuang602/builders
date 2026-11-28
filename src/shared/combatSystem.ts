import {
  inBounds,
  MAP_SIZE,
  PLAYER_BASE_SPEED,
  PLAYER_EXO_SPEED,
  PLAYER_WEAPON_RANGE,
  TURRET_RANGE,
  ZIPLINE_SPEED,
  tileIdx,
} from './constants.ts';
import { recordDepotDeposit } from './beltSystem.ts';
import { removeBuilding } from './mapGen.ts';
import type { EnemyEntity, PlayerEntity, WorldState } from './types.ts';

function canWalkBetween(state: WorldState, fx: number, fz: number, tx: number, tz: number): boolean {
  const ix0 = Math.floor(fx);
  const iz0 = Math.floor(fz);
  const ix1 = Math.floor(tx);
  const iz1 = Math.floor(tz);
  if (!inBounds(ix1, iz1)) return false;
  if (ix0 === ix1 && iz0 === iz1) return true;

  const i0 = tileIdx(ix0, iz0);
  const i1 = tileIdx(ix1, iz1);
  if (state.elevations[i0] === state.elevations[i1]) return true;
  if (state.ramps[i0] === 1 || state.ramps[i1] === 1) {
    return Math.abs(state.elevations[i0] - state.elevations[i1]) <= 1;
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
    // Allow hopping off early if pressed again mid-ride; step clear if over endpoint footprint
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
    return true;
  }

  // Find nearest pylon/hub node involved in pylonLinks within 4.5 tiles of player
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

  // Choose outgoing link aligned with desired direction (cursor or movement facing)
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

function tickBotBehavior(state: WorldState, bot: PlayerEntity, dt: number): void {
  // Co-op companion AI ("ADA-7"): follows human friend, helps build ghosts, defends waves!
  const humans = Object.values(state.players).filter((p) => !p.isBot);
  const leader = humans[0];

  // Priority 1: Move near active wave center or nearby enemies
  let goalX = leader ? leader.x + 3.5 : 50;
  let goalZ = leader ? leader.z + 2.5 : 68;

  if (state.wave.active) {
    goalX = state.wave.kind === 'outpost' ? 25.5 : 76.0;
    goalZ = state.wave.kind === 'outpost' ? 28.5 : 21.0;
  } else {
    // Help weld unpowered frontier ghosts if any exist
    const ghosts = Object.values(state.ghosts);
    if (ghosts.length > 0) {
      const g = ghosts[0];
      goalX = g.x + 1.5;
      goalZ = g.z + 1.5;
    }
  }

  const dx = goalX - bot.x;
  const dz = goalZ - bot.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 2.4) {
    bot.moveX = dx / dist;
    bot.moveZ = dz / dist;
    bot.facing = Math.atan2(bot.moveX, bot.moveZ);
    // If blocked by cliff and far away, teleport/zip along with squad leader smoothly
    const nextX = bot.x + bot.moveX * dt * 6;
    const nextZ = bot.z + bot.moveZ * dt * 6;
    if (!canWalkBetween(state, bot.x, bot.z, nextX, nextZ) && dist > 10) {
      bot.x = goalX;
      bot.z = goalZ;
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
      recordDepotDeposit(state, 'ferrium_plate', 12);
      state.events.push({
        kind: 'milestone',
        x: ex,
        z: ez,
        text: 'Corruption Nest Cleared! +8 Quartz, +12 Plates recovered.',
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
  let target: EnemyEntity | null = null;
  let bestD2 = (PLAYER_WEAPON_RANGE + 2) ** 2;

  for (const e of Object.values(state.enemies)) {
    const dPlayer2 = (e.x - player.x) ** 2 + (e.z - player.z) ** 2;
    if (dPlayer2 > bestD2) continue;
    const dAim2 = (e.x - tx) ** 2 + (e.z - tz) ** 2;
    if (dAim2 < 16) {
      bestD2 = dPlayer2;
      target = e;
    }
  }

  if (!target) return;

  const hasAmmo = (state.depot.pulse_cartridge ?? 0) > 0;
  if (carbine && hasAmmo && Math.random() < 0.35) {
    state.depot.pulse_cartridge--;
  }

  const dmg = carbine ? (hasAmmo ? 46 : 34) : 20;
  player.fireCooldown = carbine ? 0.24 : 0.36;
  player.facing = Math.atan2(target.x - player.x, target.z - player.z);

  const hitX = target.x;
  const hitZ = target.z;
  state.events.push({
    kind: 'laser',
    x: player.x,
    z: player.z,
    tx: hitX,
    tz: hitZ,
    color: carbine ? '#38bdf8' : '#fbbf24',
  });
  damageEnemy(state, target, dmg);

  // Chain lightning bounce with Arc Carbine Overclock!
  if (carbine) {
    for (const e2 of Object.values(state.enemies)) {
      if (e2.id === target.id) continue;
      const d2 = (e2.x - hitX) ** 2 + (e2.z - hitZ) ** 2;
      if (d2 <= 30) {
        state.events.push({
          kind: 'laser',
          x: hitX,
          z: hitZ,
          tx: e2.x,
          tz: e2.z,
          color: '#7dd3fc',
        });
        damageEnemy(state, e2, Math.round(dmg * 0.65));
        break;
      }
    }
  }
}

function spawnWaveEnemy(
  state: WorldState,
  cx: number,
  cz: number,
  kind: 'mite' | 'stalker' | 'warden'
): void {
  const angle = Math.random() * Math.PI * 2;
  const radius = 13 + Math.random() * 4;
  const x = Math.max(2, Math.min(MAP_SIZE - 3, cx + Math.cos(angle) * radius));
  const z = Math.max(2, Math.min(MAP_SIZE - 3, cz + Math.sin(angle) * radius));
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

  // 1. Update Players (Movement, Ziplines, Auto-Defense)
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
      z.t += (ZIPLINE_SPEED * dt) / segLen;
      if (z.t >= 1) {
        // Auto-chain onto next connected pylon if strongly aligned (> 0.55 dot)!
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
          p.facing = Math.atan2(travelDx, travelDz);
          p.zipline = null;
        }
      } else {
        p.x = z.ax + (z.bx - z.ax) * z.t;
        p.z = z.az + (z.bz - z.az) * z.t;
      }
    } else if (Math.abs(p.moveX) > 0.01 || Math.abs(p.moveZ) > 0.01) {
      const len = Math.hypot(p.moveX, p.moveZ);
      const nx = p.moveX / Math.max(1, len);
      const nz = p.moveZ / Math.max(1, len);
      const tryX = Math.max(1, Math.min(MAP_SIZE - 1.2, p.x + nx * moveSpeed * dt));
      const tryZ = Math.max(1, Math.min(MAP_SIZE - 1.2, p.z + nz * moveSpeed * dt));

      if (canWalkBetween(state, p.x, p.z, tryX, tryZ)) {
        p.x = tryX;
        p.z = tryZ;
      } else if (canWalkBetween(state, p.x, p.z, tryX, p.z)) {
        p.x = tryX;
      } else if (canWalkBetween(state, p.x, p.z, p.x, tryZ)) {
        p.z = tryZ;
      }
    }

    // Automatic close-range defensive carbine fire so walking & kiting with friends feels crisp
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

  // 2. Pulse Turrets
  const turretRange2 = TURRET_RANGE * TURRET_RANGE;
  for (const b of Object.values(state.buildings)) {
    if (b.type !== 'pulse_turret') continue;
    if (!b.powered) {
      b.status = 'no_power';
      continue;
    }
    b.cooldown = Math.max(0, b.cooldown - dt * state.powerStats.satisfaction);
    b.status = 'idle';

    if (b.cooldown <= 0) {
      const tx = b.x + 0.5;
      const tz = b.z + 0.5;
      let target: EnemyEntity | null = null;
      let bestD2 = turretRange2;
      for (const e of Object.values(state.enemies)) {
        const d2 = (e.x - tx) ** 2 + (e.z - tz) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          target = e;
        }
      }
      if (target) {
        b.status = 'working';
        const overcharged = (state.depot.pulse_cartridge ?? 0) > 0;
        if (overcharged && Math.random() < 0.34) {
          state.depot.pulse_cartridge--;
        }
        b.cooldown = overcharged ? 0.45 : 0.8;
        state.events.push({
          kind: 'turret_bolt',
          x: tx,
          z: tz,
          tx: target.x,
          tz: target.z,
          color: overcharged ? '#fb7185' : '#38bdf8',
        });
        damageEnemy(state, target, overcharged ? 48 : 26);
      }
    }
  }

  // 3. Triggered Outpost / Spire Defense Wave Spawner
  if (state.wave.active) {
    state.wave.timer -= dt;
    state.wave.spawnTimer -= dt;
    const hubX = state.wave.kind === 'outpost' ? 25.5 : 76.0;
    const hubZ = state.wave.kind === 'outpost' ? 25.5 : 18.0;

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

      // Vaporize remaining temporary wave raiders (leave static unexplored Nests intact)
      for (const e of Object.values(state.enemies)) {
        if (e.kind !== 'nest') {
          state.events.push({ kind: 'explosion', x: e.x, z: e.z, color: '#38bdf8' });
          delete state.enemies[e.id];
        }
      }

      if (finishedKind === 'outpost') {
        state.outpostReclaimed = true;
        state.techTier = Math.max(state.techTier, 2) as 1 | 2 | 3;
        state.completedContracts.tier2_outpost_alpha = true;
        state.events.push({
          kind: 'milestone',
          x: 25.5,
          z: 25.5,
          text: 'Outpost Alpha Stabilized! Tier 2 Facilities, Squad Armory & Sub-Depot Online!',
        });
      } else {
        state.spireCompleted = true;
        state.completedContracts.spire_activation = true;
        state.events.push({
          kind: 'milestone',
          x: 76,
          z: 18,
          text: 'SECTOR 01 RECLAIMED! Orbital Stabilizer Spire Online — Victory!',
        });
      }
    }
  }

  // 4. Enemy AI (Static Nests + Mobile Raiders)
  const playersList = Object.values(state.players);
  const mobileCount = Object.values(state.enemies).filter((e) => e.kind !== 'nest').length;

  for (const e of Object.values(state.enemies)) {
    e.cooldown = Math.max(0, e.cooldown - dt);

    if (e.kind === 'nest') {
      // Only spawns local defenders when players venture close into the frontier
      if (e.cooldown <= 0 && mobileCount < 8) {
        const nearPlayer = playersList.some(
          (p) => (p.x - e.x) ** 2 + (p.z - e.z) ** 2 <= 9.5 * 9.5
        );
        if (nearPlayer) {
          spawnWaveEnemy(state, e.x, e.z, 'mite');
          e.cooldown = 6.5;
        }
      }
      continue;
    }

    // Mobile enemy: chase nearest player within 14 tiles, or march toward active Wave Hub
    let goalX = state.wave.kind === 'outpost' ? 25.5 : 76.0;
    let goalZ = state.wave.kind === 'outpost' ? 25.5 : 18.0;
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
    } else if (!state.wave.active && playersList.length > 0) {
      // Frontier guard returns / stays out of Safe Basin (z >= 45)
      if (e.z > 43) {
        goalX = e.x;
        goalZ = 38;
      }
    }

    const dx = goalX - e.x;
    const dz = goalZ - e.z;
    const dist = Math.hypot(dx, dz) || 1;
    if (dist > 1.1) {
      e.x += (dx / dist) * e.speed * dt;
      e.z += (dz / dist) * e.speed * dt;
    } else if (bestP && e.cooldown <= 0) {
      bestP.hp -= 12;
      e.cooldown = 1.0;
      if (bestP.hp <= 0) {
        // Respawn safely at Anchor Core!
        bestP.hp = bestP.maxHp;
        bestP.x = 48;
        bestP.z = 71.5;
      }
    }

    // Nibble on player-built frontier structures directly in path
    const bId = state.buildingGrid[tileIdx(Math.floor(e.x), Math.floor(e.z))];
    if (bId > 0 && e.cooldown <= 0) {
      const b = state.buildings[bId];
      if (b && b.type !== 'anchor_core' && b.type !== 'outpost_alpha' && b.type !== 'orbital_spire') {
        b.hp -= 18;
        e.cooldown = 1.1;
        if (b.hp <= 0) {
          removeBuilding(state, b.id, false);
        }
      }
    }
  }
}
