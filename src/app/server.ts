import fs from 'fs';
import http from 'http';
import path from 'path';

export type Handler = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => void | Promise<void>;

export const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

/** Maps "/app.js" to its file. Only files that exist at startup can be served. */
export function listFiles(dir: string): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const file = path.join(entry.parentPath ?? entry.path, entry.name);
    files.set('/' + path.relative(dir, file).split(path.sep).join('/'), file);
  }
  return files;
}

export function sendFile(res: http.ServerResponse, file: string): void {
  send(res, 200, CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream', fs.readFileSync(file));
}

export function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  send(res, status, CONTENT_TYPES['.json'], JSON.stringify(body));
}

export function send(res: http.ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, {
    'Content-Type': type,
    'Cache-Control': res.getHeader('Cache-Control') ?? 'no-cache',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  res.end(body);
}

/** Serves the app's own files; `routes` are looked up first, as "GET /api/schedule". */
export function createAppServer(routes: Record<string, Handler>): http.Server {
  const files = listFiles(PUBLIC_DIR);

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://app');
      // Client names must not stay in any cache.
      if (url.pathname.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
      const route = routes[`${req.method} ${url.pathname}`];
      if (route) return await route(req, res, url);

      const file = files.get(url.pathname === '/' ? '/index.html' : url.pathname);
      if (req.method === 'GET' && file) return sendFile(res, file);

      sendJson(res, 404, { error: 'not_found' });
    } catch (error) {
      console.error('App server error:', error instanceof Error ? error.message : error);
      if (!res.headersSent) sendJson(res, 500, { error: 'server_error' });
    }
  });
}
