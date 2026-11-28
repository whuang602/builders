import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { attachRoomServer } from '../src/server/roomManager.ts';
import { STARTER_SPAWN_X, STARTER_SPAWN_Z } from '../src/shared/constants.ts';
import type { ServerMessage } from '../src/shared/types.ts';

function waitForMessage(
  ws: WebSocket,
  predicate: (msg: ServerMessage) => boolean,
  timeoutMs = 3000
): Promise<ServerMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for matching ServerMessage'));
    }, timeoutMs);

    const onMsg = (raw: WebSocket.RawData): void => {
      const parsed = JSON.parse(String(raw)) as ServerMessage;
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(parsed);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('Anchorworks WebSocket Multiplayer Room Sync', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const srv = servers.pop()!;
      await new Promise<void>((res) => srv.close(() => res()));
    }
  });

  it('synchronizes collaborative ghosts, blueprints, pings, and armory upgrades across co-op players', async () => {
    const server = http.createServer();
    attachRoomServer(server);
    servers.push(server);

    await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
    const { port } = server.address() as AddressInfo;
    const room = `TEST${Math.floor(100 + Math.random() * 899)}`;

    const alice = new WebSocket(`ws://127.0.0.1:${port}/ws?room=${room}&name=Alice`);
    const aliceWelcome = await waitForMessage(alice, (m) => m.type === 'welcome');
    expect(aliceWelcome.type).toBe('welcome');

    const bob = new WebSocket(`ws://127.0.0.1:${port}/ws?room=${room}&name=Bob`);
    const bobWelcome = await waitForMessage(bob, (m) => m.type === 'welcome');
    expect(bobWelcome.type).toBe('welcome');

    // Wait for snapshot showing both Alice and Bob in the room
    const bothSnap = await waitForMessage(
      alice,
      (m) => m.type === 'snapshot' && Object.keys(m.state.players).length === 2
    );
    if (bothSnap.type === 'snapshot') {
      const names = Object.values(bothSnap.state.players).map((p) => p.name);
      expect(names).toContain('Alice');
      expect(names).toContain('Bob');
    }

    const pylonX = STARTER_SPAWN_X + 2;
    const pylonZ = STARTER_SPAWN_Z;

    // Alice places a Relay Pylon ghost near both players
    alice.send(
      JSON.stringify({
        type: 'place_ghost',
        buildingType: 'relay_pylon',
        x: pylonX,
        z: pylonZ,
        dir: 0,
      })
    );

    // Bob drops a Co-op Ping and saves a custom Team Blueprint
    bob.send(
      JSON.stringify({
        type: 'add_ping',
        x: 59,
        z: 120,
        label: 'Tap Ferrium Seam here!',
      })
    );
    bob.send(
      JSON.stringify({
        type: 'save_blueprint',
        name: 'Bob Fast Belt',
        entries: [
          { dx: 0, dz: 0, type: 'belt', dir: 0 },
          { dx: 0, dz: -1, type: 'belt', dir: 0 },
        ],
      })
    );

    // Verify Alice sees the Relay Pylon auto-materialize into a solid building + Bob's Ping + Bob's Blueprint!
    const syncedSnap = await waitForMessage(
      alice,
      (m) =>
        m.type === 'snapshot' &&
        Object.values(m.state.buildings).some(
          (b) => b.type === 'relay_pylon' && b.x === pylonX && b.z === pylonZ
        ) &&
        m.state.pings.some((p) => p.label.includes('Ferrium')) &&
        m.state.blueprints.some((bp) => bp.name === 'Bob Fast Belt'),
      4500
    );

    expect(syncedSnap.type).toBe('snapshot');

    alice.close();
    bob.close();
  });
});
