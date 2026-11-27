import type { Server as HttpServer } from 'node:http';
import { defineConfig } from 'vite';
import { attachRoomServer } from './src/server/roomManager.ts';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    cors: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    cors: true,
  },
  plugins: [
    {
      name: 'anchorworks-ws-multiplayer',
      configureServer(server) {
        if (server.httpServer) {
          attachRoomServer(server.httpServer as HttpServer);
        }
      },
      configurePreviewServer(server) {
        if (server.httpServer) {
          attachRoomServer(server.httpServer as HttpServer);
        }
      },
    },
  ],
});
