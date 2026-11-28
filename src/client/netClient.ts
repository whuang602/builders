import { MAP_SIZE, TICK_DT, TICK_RATE } from '../shared/constants.ts';
import { createInitialWorld } from '../shared/mapGen.ts';
import { ensurePlayer, stepWorld } from '../shared/simTick.ts';
import type { GameCommand, ServerMessage, SimEvent, WorldState } from '../shared/types.ts';

export class NetClient {
  state: WorldState;
  playerId = 'local-1';
  roomCode: string;
  playerName: string;
  connected = false;
  private ws: WebSocket | null = null;
  private localFallbackTimer: number | null = null;
  private localPending: GameCommand[] = [];
  private onEventsCb: ((events: SimEvent[]) => void) | null = null;

  constructor(roomCode: string, playerName: string) {
    this.roomCode = roomCode;
    this.playerName = playerName;
    this.state = createInitialWorld(roomCode);
    ensurePlayer(this.state, this.playerId, playerName, false);
    this.startLocalFallback(playerName);
    this.connect(playerName);
  }

  reconnectSession(nextRoomCode: string, nextPlayerName: string): void {
    const cleanRoom =
      nextRoomCode
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8) || 'ALPHA';
    const cleanName = nextPlayerName.trim().slice(0, 16) || this.playerName;
    const sameRoomAndName = cleanRoom === this.roomCode && cleanName === this.playerName;
    this.roomCode = cleanRoom;
    this.playerName = cleanName;
    if (sameRoomAndName) return;

    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.connected = false;
    this.stopLocalFallback();
    this.state = createInitialWorld(cleanRoom);
    this.playerId = 'local-1';
    ensurePlayer(this.state, this.playerId, cleanName, false);
    this.startLocalFallback(cleanName);
    this.connect(cleanName);
  }

  onSimEvents(cb: (events: SimEvent[]) => void): void {
    this.onEventsCb = cb;
  }

  private connect(playerName: string): void {
    try {
      const cleanHref = window.location.href.split('?')[0].split('#')[0];
      const baseDir = cleanHref.endsWith('/')
        ? cleanHref
        : cleanHref.slice(0, cleanHref.lastIndexOf('/') + 1);
      const wsUrlObj = new URL('ws', baseDir);
      wsUrlObj.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      wsUrlObj.searchParams.set('room', this.roomCode);
      wsUrlObj.searchParams.set('name', playerName);

      const ws = new WebSocket(wsUrlObj.toString());
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.connected = true;
        this.stopLocalFallback();
      });

      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as ServerMessage;
          if (msg.type === 'welcome') {
            this.playerId = msg.playerId;
            this.state = msg.state;
          } else if (msg.type === 'snapshot') {
            const s = msg.state;
            this.state.tick = s.tick;
            this.state.nextEntityId = s.nextEntityId;
            this.state.buildings = s.buildings;
            this.state.ghosts = s.ghosts;
            this.state.pylonLinks = s.pylonLinks;
            this.state.powerStats = s.powerStats;
            this.state.depot = s.depot;
            this.state.depotRates = s.depotRates;
            this.state.pollutionLevel = s.pollutionLevel ?? 0;
            this.state.pollutionRate = s.pollutionRate ?? 0;
            if (s.toolLevels) this.state.toolLevels = s.toolLevels;
            this.state.activeResearch = s.activeResearch ?? null;
            this.state.techTier = s.techTier;
            this.state.bootstrapDone = s.bootstrapDone;
            this.state.outpostReclaimed = s.outpostReclaimed;
            this.state.spireCoresDelivered = s.spireCoresDelivered;
            this.state.spireCompleted = s.spireCompleted;
            this.state.unlockedGear = s.unlockedGear;
            this.state.completedContracts = s.completedContracts;
            this.state.wave = s.wave;
            this.state.players = s.players;
            this.state.enemies = s.enemies;
            this.state.blueprints = s.blueprints;
            this.state.pings = s.pings;
            this.state.events = s.events;

            this.rebuildSpatialGrids();
            if (s.events.length > 0 && this.onEventsCb) {
              this.onEventsCb(s.events);
            }
          }
        } catch {
          // Ignore malformed packet
        }
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        this.startLocalFallback();
      });

      ws.addEventListener('error', () => {
        this.connected = false;
        this.startLocalFallback();
      });
    } catch {
      this.startLocalFallback();
    }
  }

  private rebuildSpatialGrids(): void {
    this.state.buildingGrid.fill(0);
    for (const b of Object.values(this.state.buildings)) {
      for (let dz = 0; dz < b.h; dz++) {
        for (let dx = 0; dx < b.w; dx++) {
          this.state.buildingGrid[(b.z + dz) * MAP_SIZE + (b.x + dx)] = b.id;
        }
      }
    }
    this.state.ghostGrid.fill(0);
    for (const g of Object.values(this.state.ghosts)) {
      for (let dz = 0; dz < g.h; dz++) {
        for (let dx = 0; dx < g.w; dx++) {
          this.state.ghostGrid[(g.z + dz) * MAP_SIZE + (g.x + dx)] = g.id;
        }
      }
    }
  }

  private startLocalFallback(playerName = 'Pioneer 1'): void {
    if (this.localFallbackTimer !== null) return;
    ensurePlayer(this.state, this.playerId, playerName, false);
    this.localFallbackTimer = window.setInterval(() => {
      const cmds = this.localPending;
      this.localPending = [];
      stepWorld(this.state, cmds, TICK_DT);
      if (this.state.events.length > 0 && this.onEventsCb) {
        this.onEventsCb(this.state.events);
      }
    }, Math.round(1000 / TICK_RATE));
  }

  private stopLocalFallback(): void {
    if (this.localFallbackTimer !== null) {
      window.clearInterval(this.localFallbackTimer);
      this.localFallbackTimer = null;
    }
  }

  send(cmd: GameCommand): void {
    const withId = { ...cmd, playerId: this.playerId } as GameCommand;
    if (this.connected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(withId));
    } else {
      this.localPending.push(withId);
    }
  }
}
