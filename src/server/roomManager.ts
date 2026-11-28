import fs from 'node:fs';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { MAP_SIZE, TICK_DT, TICK_RATE } from '../shared/constants.ts';
import { createInitialWorld } from '../shared/mapGen.ts';
import { ensurePlayer, extractSnapshot, stepWorld } from '../shared/simTick.ts';
import type { GameCommand, ServerMessage, WorldState } from '../shared/types.ts';

interface RoomInstance {
  code: string;
  state: WorldState;
  clients: Map<WebSocket, string>;
  pendingCommands: GameCommand[];
  ticksSinceSave: number;
}

const SAVE_DIR = path.resolve(process.cwd(), 'saves');

function sanitizeRoomCode(raw: string | null): string {
  const cleaned = (raw ?? 'ALPHA')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
  return cleaned.length >= 2 ? cleaned : 'ALPHA';
}

function loadOrCreateWorld(code: string): WorldState {
  try {
    const file = path.join(SAVE_DIR, `${code}.json`);
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as WorldState;
      if (Array.isArray(parsed.elevations) && parsed.elevations.length === MAP_SIZE * MAP_SIZE) {
        // Clear stale transient socket players and normalize at most one COMP-7 companion bot
        const keptPlayers: WorldState['players'] = {};
        for (const p of Object.values(parsed.players ?? {})) {
          if (p.isBot && !keptPlayers['bot-comp7']) {
            keptPlayers['bot-comp7'] = {
              ...p,
              id: 'bot-comp7',
              name: 'COMP-7 [Bot]',
            };
          }
        }
        parsed.players = keptPlayers;
        parsed.events = [];
        return parsed;
      }
    }
  } catch {
    // Fallback to fresh world if save is corrupted
  }
  return createInitialWorld(code);
}

function persistRoom(room: RoomInstance): void {
  try {
    fs.mkdirSync(SAVE_DIR, { recursive: true });
    const file = path.join(SAVE_DIR, `${room.code}.json`);
    fs.writeFileSync(file, JSON.stringify(room.state));
  } catch {
    // Ignore disk errors in restricted environments
  }
}

export function attachRoomServer(httpServer: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, RoomInstance>();
  let nextConnNum = 1;

  const getOrCreateRoom = (code: string): RoomInstance => {
    let room = rooms.get(code);
    if (!room) {
      room = {
        code,
        state: loadOrCreateWorld(code),
        clients: new Map(),
        pendingCommands: [],
        ticksSinceSave: 0,
      };
      rooms.set(code, room);
    }
    return room;
  };

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reqUrl = req.url ?? '/';
    const pathname = reqUrl.split('?')[0] ?? '/';
    if (pathname !== '/ws' && !pathname.endsWith('/ws')) {
      return; // Let Vite HMR handle non-/ws upgrades!
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const code = sanitizeRoomCode(url.searchParams.get('room'));
    const rawName = (url.searchParams.get('name') ?? '').trim().slice(0, 18);
    const room = getOrCreateRoom(code);

    const playerId = `p-${nextConnNum++}`;
    const defaultName = rawName || `Pioneer ${room.clients.size + 1}`;
    room.clients.set(ws, playerId);
    ensurePlayer(room.state, playerId, defaultName, false);

    const welcome: ServerMessage = {
      type: 'welcome',
      playerId,
      state: room.state,
    };
    ws.send(JSON.stringify(welcome));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as GameCommand | { type: 'reset_room' };
        if (msg.type === 'reset_room') {
          const fresh = createInitialWorld(room.code);
          for (const [, pid] of room.clients.entries()) {
            const oldName = room.state.players[pid]?.name;
            ensurePlayer(fresh, pid, oldName, false);
          }
          room.state = fresh;
          room.pendingCommands = [];
          persistRoom(room);
          for (const [clientWs, pid] of room.clients.entries()) {
            if (clientWs.readyState === WebSocket.OPEN) {
              const resetWelcome: ServerMessage = {
                type: 'welcome',
                playerId: pid,
                state: room.state,
              };
              clientWs.send(JSON.stringify(resetWelcome));
            }
          }
          return;
        }

        const cmd = { ...msg, playerId } as GameCommand;
        room.pendingCommands.push(cmd);
      } catch {
        // Ignore malformed payloads
      }
    });

    ws.on('close', () => {
      room.clients.delete(ws);
      delete room.state.players[playerId];
      persistRoom(room);
    });
  });

  const intervalMs = Math.round(1000 / TICK_RATE);
  const timer = setInterval(() => {
    for (const room of rooms.values()) {
      if (room.clients.size === 0) continue;

      const cmds = room.pendingCommands;
      room.pendingCommands = [];
      stepWorld(room.state, cmds, TICK_DT);

      const snapMsg: ServerMessage = {
        type: 'snapshot',
        state: extractSnapshot(room.state),
      };
      const payload = JSON.stringify(snapMsg);

      for (const clientWs of room.clients.keys()) {
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(payload);
        }
      }

      room.ticksSinceSave++;
      if (room.ticksSinceSave >= TICK_RATE * 30) {
        room.ticksSinceSave = 0;
        persistRoom(room);
      }
    }
  }, intervalMs);

  httpServer.on('close', () => clearInterval(timer));
  return wss;
}
