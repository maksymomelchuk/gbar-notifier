/**
 * Clickable preview of the app: `pnpm preview:app`.
 * Made-up bookings only. Must never import the scraper, the login or .env.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { kyivDate, kyivInstant, kyivTime } from './dates';
import { earningsAnswer } from './earnings';
import { previewClock, previewSchedule } from './preview-data';
import { previewEarnings, previewTips } from './preview-earnings';
import { tipsRoutes } from './routes';
import { widgetData } from './schedule';
import { createAppServer, listFiles, send, sendFile, sendJson, Handler } from './server';
import { Tips } from './tips';
import { Schedule, ScheduleAnswer } from './types';

const PORT = Number(process.env.PREVIEW_PORT) || 4780;
const ROOT = path.join(__dirname, '..', '..');
const previewFiles = listFiles(path.join(ROOT, 'preview'));

const page: Handler = (_req, res) => {
  tipsOf.clear();
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf-8');
  // Loaded before app.js, which picks up window.PREVIEW.
  const extra = '<link rel="stylesheet" href="/preview/preview.css"><script src="/preview/preview.js" type="module"></script>';
  send(res, 200, 'text/html; charset=utf-8', html.replace('<!-- preview -->', extra));
};

function madeUp(url: URL): { schedule: Schedule; now: Date; date: string } {
  const date = kyivDate();
  const state = url.searchParams.get('state') ?? '';
  const at = url.searchParams.get('at') ?? '';
  const clock = previewClock(/^([01]\d|2[0-3]):[0-5]\d$/.test(at) ? at : kyivTime());
  const fixed: Record<string, string> = { done: '21:40', 'settings-night': '02:00' };
  const now = kyivInstant(date, fixed[state] ?? clock.time);
  return { schedule: previewSchedule(state, date, now, clock.shift), now, date };
}

const NO_EARNINGS = ['no-earnings', 'tips-no-earnings'];

/** The real rules on made-up tips in a temporary folder, one for each state. Opening the page starts them anew. */
const tipsOf = new Map<string, Tips>();
function madeUpTips(url: URL): Tips {
  const state = url.searchParams.get('state') ?? '';
  const known = tipsOf.get(state);
  if (known) return known;
  const { now } = madeUp(url);
  const then = NO_EARNINGS.includes(state) ? now : new Date(previewEarnings(state, now).earnings.now);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'gbar-preview-tips-'));
  const tips = new Tips(console.log, folder, () => then);
  previewTips(state, kyivDate(then)).forEach((tip, i) => tips.add({ id: `made-up-${i}`, ...tip }));
  if (state === 'tips-unreadable') fs.writeFileSync(path.join(folder, 'tips.json'), 'broken');
  tipsOf.set(state, tips);
  return tips;
}
const tipsRoute = (route: string): Handler => (req, res, url) => tipsRoutes(madeUpTips(url), handler => handler)[route](req, res, url);

const routes: Record<string, Handler> = {
  'GET /': page,
  'GET /api/schedule': (_req, res, url) => {
    const { schedule, now } = madeUp(url);
    const answer: ScheduleAnswer = { ...schedule, hasEarnings: url.searchParams.get('state') !== 'no-earnings' };
    sendJson(res, 200, { ...answer, now });
  },
  'GET /api/earnings': (_req, res, url) => {
    const { now } = madeUp(url);
    const state = url.searchParams.get('state') ?? '';
    if (NO_EARNINGS.includes(state)) return sendJson(res, 503, { error: 'no_earnings_yet' });
    const { earnings, old } = previewEarnings(state, now);
    sendJson(res, 200, { ...earningsAnswer(earnings, old), now: earnings.now });
  },
  'GET /api/earnings/month': (_req, res, url) => {
    const { old } = previewEarnings(url.searchParams.get('state') ?? '', madeUp(url).now);
    sendJson(res, 200, { rows: old.months[url.searchParams.get('month') ?? ''] });
  },
  ...Object.fromEntries(['GET /api/tips', 'POST /api/tips', 'POST /api/tips/fix', 'POST /api/tips/delete', 'POST /api/tips/restore'].map(route => [route, tipsRoute(route)])),
  'GET /preview/widget-data': (_req, res, url) => {
    const { schedule, now, date } = madeUp(url);
    sendJson(res, 200, { ...widgetData(schedule, date), now });
  },
  // Scriptable gives a script its classes as globals; here they come as arguments.
  'GET /preview/today.js': (_req, res) => {
    const script = fs.readFileSync(path.join(ROOT, 'widget', 'today.js'), 'utf-8');
    const globals = 'Date, Font, Size, Rect, Color, DrawContext, ListWidget, config, Device, Script, FileManager, Request, DateFormatter';
    send(res, 200, 'text/javascript; charset=utf-8', `export default async ({ ${globals} }) => {\n${script}\n};\n`);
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
