/**
 * Clickable preview of the app: `pnpm preview:app`.
 * Made-up bookings only. Must never import the scraper, the login or .env.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { kyivDate, kyivInstant } from './dates';
import { previewClock, previewSchedule } from './preview-data';
import { createAppServer, listFiles, send, sendFile, sendJson, Handler } from './server';

const PORT = Number(process.env.PREVIEW_PORT) || 4780;
const ROOT = path.join(__dirname, '..', '..');
const previewFiles = listFiles(path.join(ROOT, 'preview'));

/** What index.html needs in its head for each design. `poster` is what index.html already has. */
const LOOKS: Record<string, { light: string; dark: string; font?: string }> = {
  light: { light: '#ffe0b8', dark: '#4a2320' },
  journal: { light: '#ffffff', dark: '#160d1f', font: 'playfair-display' },
};

function lookHead(name: string): string {
  const { light, dark, font } = LOOKS[name];
  const fonts = font ? ['cyrillic', 'latin'].map(set => `${font}-${set}`) : [];
  return [
    `<meta name="theme-color" content="${light}" media="(prefers-color-scheme: light)">`,
    `<meta name="theme-color" content="${dark}" media="(prefers-color-scheme: dark)">`,
    ...fonts.map(f => `<link rel="preload" href="/fonts/${f}.woff2" as="font" type="font/woff2" crossorigin>`),
    `<link rel="stylesheet" href="/looks/${name}.css">`,
  ].join('');
}

const page: Handler = (_req, res, url) => {
  let html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf-8');
  const look = url.searchParams.get('look') ?? '';
  if (Object.hasOwn(LOOKS, look)) html = html.replace(/<!-- look -->[^]*<!-- \/look -->/, lookHead(look));
  // Loaded before app.js, which picks up window.PREVIEW.
  const extra = '<link rel="stylesheet" href="/preview/preview.css"><script src="/preview/preview.js" type="module"></script>';
  send(res, 200, 'text/html; charset=utf-8', html.replace('<!-- preview -->', extra));
};

function kyivNow(): { date: string; time: string } {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' });
  return { date: kyivDate(), time: time.format(new Date()) };
}

const routes: Record<string, Handler> = {
  'GET /': page,
  'GET /api/schedule': (_req, res, url) => {
    const { date, time } = kyivNow();
    const state = url.searchParams.get('state') ?? '';
    const at = url.searchParams.get('at') ?? '';
    const clock = previewClock(/^([01]\d|2[0-3]):[0-5]\d$/.test(at) ? at : time);
    const now = kyivInstant(date, state === 'done' ? '21:40' : clock.time);
    sendJson(res, 200, { ...previewSchedule(state, date, now, clock.shift), now });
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
