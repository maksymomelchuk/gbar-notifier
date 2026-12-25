/**
 * Clickable preview of the app: `pnpm preview:app`.
 * Made-up bookings only. Must never import the scraper, the login or .env.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { kyivDate, kyivInstant } from './dates';
import { previewSchedule } from './preview-data';
import { createAppServer, listFiles, send, sendFile, sendJson, Handler } from './server';

const PORT = Number(process.env.PREVIEW_PORT) || 4780;
const ROOT = path.join(__dirname, '..', '..');
const previewFiles = listFiles(path.join(ROOT, 'preview'));

const page: Handler = (_req, res) => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf-8');
  // Loaded before app.js, which picks up window.PREVIEW.
  const extra = '<link rel="stylesheet" href="/preview/preview.css"><script src="/preview/preview.js" type="module"></script>';
  send(res, 200, 'text/html; charset=utf-8', html.replace('<!-- preview -->', extra));
};

const routes: Record<string, Handler> = {
  'GET /': page,
  'GET /api/schedule': (_req, res, url) => {
    // The clock is frozen so every state looks the same whenever it is opened.
    const today = kyivDate();
    const now = kyivInstant(today, '11:20');
    sendJson(res, 200, { ...previewSchedule(url.searchParams.get('state') ?? '', today, now), now });
  },
  'POST /api/sign-in': async (req, res) => {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1000) return sendJson(res, 413, { error: 'too_long' });
    }
    const { password } = JSON.parse(body) as { password?: string };
    if (password === 'блок') return sendJson(res, 429, { retryMinutes: 15 });
    if (!password || password.length < 8) return sendJson(res, 401, { error: 'wrong_password' });
    sendJson(res, 200, {});
  },
};

for (const [name, file] of previewFiles) {
  routes[`GET /preview${name}`] = (_req, res) => sendFile(res, file);
}

createAppServer(routes).listen(PORT, '0.0.0.0', () => {
  console.log('Preview with made-up bookings:');
  console.log(`  this computer:  http://localhost:${PORT}`);
  for (const address of Object.values(os.networkInterfaces()).flat()) {
    if (address?.family === 'IPv4' && !address.internal) {
      console.log(`  same Wi-Fi:     http://${address.address}:${PORT}`);
    }
  }
});
