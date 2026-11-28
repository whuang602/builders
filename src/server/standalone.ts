import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { attachRoomServer } from './roomManager.ts';

const PORT = Number(process.env.PORT ?? 5173);
const DIST_DIR = path.resolve(process.cwd(), 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function resolveStaticAsset(pathname: string): string | null {
  const candidates = [pathname];
  const assetsIdx = pathname.indexOf('/assets/');
  if (assetsIdx > 0) {
    candidates.push(pathname.slice(assetsIdx));
  }
  const texIdx = pathname.indexOf('/textures/');
  if (texIdx > 0) {
    candidates.push(pathname.slice(texIdx));
  }
  if (pathname.endsWith('/favicon.svg')) {
    candidates.push('/favicon.svg');
  }

  for (const rel of candidates) {
    const cleanRel = rel === '/' ? '/index.html' : rel;
    const resolved = path.resolve(DIST_DIR, `.${cleanRel}`);
    if (resolved.startsWith(DIST_DIR) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved;
    }
  }

  // Fallback SPA index.html for non-asset routes
  const ext = path.extname(pathname);
  if (!ext || ext === '.html') {
    const indexHtml = path.join(DIST_DIR, 'index.html');
    if (fs.existsSync(indexHtml)) return indexHtml;
  }
  return null;
}

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsed = new URL(req.url ?? '/', `http://localhost:${PORT}`);
  const relPath = decodeURIComponent(parsed.pathname);
  const target = resolveStaticAsset(relPath);

  if (!target) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(target);
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
  const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
  const raw = fs.readFileSync(target);

  if (acceptEncoding.includes('gzip') && (ext === '.js' || ext === '.css' || ext === '.html' || ext === '.svg')) {
    const compressed = zlib.gzipSync(raw);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Encoding': 'gzip',
      'Cache-Control': cacheControl,
      Vary: 'Accept-Encoding',
    });
    res.end(compressed);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  res.end(raw);
});

attachRoomServer(server);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Anchorworks production + WS server listening on http://0.0.0.0:${PORT}`);
});
