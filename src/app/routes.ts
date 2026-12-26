import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { PushSubscription } from 'web-push';
import { EARNINGS_FILE, readJson } from '../files';
import { kyivDate } from './dates';
import { earningsAnswer, loadOldEarnings } from './earnings';
import { Pusher } from './push';
import { widgetData } from './schedule';
import { Handler, listFiles, PUBLIC_DIR, send, sendJson } from './server';
import { AppState, sameSecret, Session, SESSION_MS } from './state';
import { Tips, TipsAnswer } from './tips';
import { Earnings, Schedule, ScheduleAnswer } from './types';

const COOKIE = '__Host-session';
const MAX_BODY = 10_000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_WRONG_PER_ADDRESS = 5;
const MAX_WRONG_TOTAL = 50;
const WIDGET_SCRIPT = path.join(__dirname, '..', '..', 'widget', 'today.js');

class BadRequest extends Error {}

/**
 * After five wrong passwords from one address, or fifty from everywhere, wrong ones get no more answers
 * for 15 minutes. The right one always works: otherwise any stranger could keep her out.
 */
class GuessLimit {
  private wrong: { address: string; at: number }[] = [];

  /** Minutes to wait, 0 if there were few wrong guesses. */
  minutesLeft(address: string): number {
    const now = Date.now();
    this.wrong = this.wrong.filter(guess => now - guess.at < LOCK_MS);
    const own = this.wrong.filter(guess => guess.address === address);
    const blocking = own.length >= MAX_WRONG_PER_ADDRESS ? own : this.wrong.length >= MAX_WRONG_TOTAL ? this.wrong : [];
    return blocking.length ? Math.ceil((blocking[blocking.length - 1].at + LOCK_MS - now) / 60_000) : 0;
  }

  add(address: string): void {
    this.wrong.push({ address, at: Date.now() });
  }

  clear(address: string): void {
    this.wrong = this.wrong.filter(guess => guess.address !== address);
  }
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new BadRequest();
  }
  try {
    const value = JSON.parse(body || '{}');
    if (value && typeof value === 'object') return value;
  } catch {
    // Falls through to the error below.
  }
  throw new BadRequest();
}

function readSubscription(value: unknown): PushSubscription {
  const { endpoint, keys } = (value ?? {}) as Partial<PushSubscription>;
  if (typeof endpoint !== 'string' || !endpoint.startsWith('https://')) throw new BadRequest();
  if (typeof keys?.p256dh !== 'string' || typeof keys.auth !== 'string') throw new BadRequest();
  return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}

const sessionCookie = (token: string, maxAgeMs: number) =>
  `${COOKIE}=${token}; Max-Age=${maxAgeMs / 1000}; Path=/; Secure; HttpOnly; SameSite=Lax`;

/** The service worker carries the list of files and their hash, so any change to the app updates the phones. */
function serviceWorker(): string {
  const files = [...listFiles(PUBLIC_DIR)].filter(([url]) => url !== '/sw.js').sort(([a], [b]) => (a < b ? -1 : 1));
  const digest = crypto.createHash('sha256');
  for (const [url, file] of files) digest.update(url).update(fs.readFileSync(file));
  const build = {
    version: digest.digest('hex').slice(0, 16),
    files: files.map(([url]) => (url === '/index.html' ? '/' : url)),
  };
  return `const BUILD = ${JSON.stringify(build)};\n${fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf-8')}`;
}

/** The sums are only in these answers: never in the log, a notification or the widget. The preview has more than one `Tips`. */
export function tipsRoutes(tipsFor: (url: URL) => Tips, guard: (handler: Handler) => Handler): Record<string, Handler> {
  const change = (work: (tips: Tips, body: Record<string, unknown>) => TipsAnswer): Handler => guard(async (req, res, url) => {
    const { status, body } = work(tipsFor(url), await readBody(req));
    sendJson(res, status, body);
  });
  return {
    'GET /api/tips': guard((_req, res, url) => {
      const { status, body } = tipsFor(url).read(url.searchParams.get('month'));
      sendJson(res, status, body);
    }),
    'POST /api/tips': change((tips, body) => tips.add(body)),
    'POST /api/tips/fix': change((tips, body) => tips.fix(body)),
    'POST /api/tips/delete': change((tips, body) => tips.delete(body)),
    'POST /api/tips/restore': change((tips, body) => tips.restore(body)),
  };
}

export function createRoutes(
  state: AppState,
  pusher: Pusher,
  tips: Tips,
  getSchedule: () => Schedule | undefined,
  appUrl: string
): Record<string, Handler> {
  const limit = new GuessLimit();
  const worker = serviceWorker();

  type SessionHandler = (session: Session, req: http.IncomingMessage, res: http.ServerResponse, url: URL) => void | Promise<void>;

  const guard = (handler: Handler): Handler => async (req, res, url) => {
    const { origin, host } = req.headers;
    if (req.method !== 'GET' && origin && URL.parse(origin)?.host !== host) {
      return sendJson(res, 403, { error: 'wrong_origin' });
    }
    try {
      await handler(req, res, url);
    } catch (error) {
      if (!(error instanceof BadRequest)) throw error;
      sendJson(res, 400, { error: 'bad_request' });
    }
  };

  const signedIn = (handler: SessionHandler): Handler => guard((req, res, url) => {
    const token = req.headers.cookie?.split('; ').find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    const session = token && state.findSession(token);
    if (!session) return sendJson(res, 401, { error: 'signed_out' });
    if (state.renew(session)) res.setHeader('Set-Cookie', sessionCookie(token, SESSION_MS));
    return handler(session, req, res, url);
  });

  return {
    'GET /sw.js': (_req, res) => send(res, 200, 'text/javascript; charset=utf-8', worker),

    'POST /api/sign-in': guard(async (req, res) => {
      const { password } = await readBody(req);
      // The app listens on 127.0.0.1 only, so this header can come only from the tunnel.
      const address = String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress);
      const token = typeof password === 'string' ? state.signIn(password) : undefined;
      if (!token) {
        const retryMinutes = limit.minutesLeft(address);
        if (retryMinutes) return sendJson(res, 429, { retryMinutes });
        limit.add(address);
        return sendJson(res, 401, { error: 'wrong_password' });
      }
      limit.clear(address);
      res.setHeader('Set-Cookie', sessionCookie(token, SESSION_MS));
      sendJson(res, 200, {});
    }),

    'POST /api/sign-out': signedIn(async (session, req, res) => {
      const { everywhere } = await readBody(req);
      if (everywhere === true) state.signOutAll();
      else state.signOut(session);
      res.setHeader('Set-Cookie', sessionCookie('', 0));
      sendJson(res, 200, {});
    }),

    'GET /api/schedule': signedIn((_session, _req, res) => {
      const schedule = getSchedule();
      if (!schedule) return sendJson(res, 503, { error: 'no_schedule_yet' });
      const answer: ScheduleAnswer = { ...schedule, hasEarnings: fs.existsSync(EARNINGS_FILE) };
      sendJson(res, 200, answer);
    }),

    'GET /api/earnings': signedIn((_session, _req, res) => {
      const earnings = readJson<Earnings>(EARNINGS_FILE);
      if (earnings) sendJson(res, 200, earningsAnswer(earnings, loadOldEarnings()));
      else sendJson(res, 503, { error: 'no_earnings_yet' });
    }),

    'GET /api/earnings/month': signedIn((_session, _req, res, url) => {
      const { months } = loadOldEarnings();
      const month = url.searchParams.get('month') ?? '';
      if (Object.hasOwn(months, month)) sendJson(res, 200, { rows: months[month] });
      else sendJson(res, 404, { error: 'no_such_month' });
    }),

    ...tipsRoutes(() => tips, handler => signedIn((_session, req, res, url) => handler(req, res, url))),

    'GET /api/push': signedIn((_session, _req, res) => sendJson(res, 200, { publicKey: state.data.vapid.publicKey })),

    'POST /api/push': signedIn(async (session, req, res) => {
      const accepted = state.subscribe(session, readSubscription((await readBody(req)).subscription));
      sendJson(res, 200, { expired: !accepted });
    }),

    'POST /api/push/test': signedIn(async (session, _req, res) => {
      const result = await pusher.send(session, {
        title: 'Сповіщення працюють',
        body: 'Так виглядатимуть зміни в розкладі.',
        url: '/',
      });
      sendJson(res, result === 'sent' ? 200 : 502, { result });
    }),

    'GET /api/widget-script': signedIn((_session, _req, res) => {
      const script = fs.readFileSync(WIDGET_SCRIPT, 'utf-8')
        .replace('__APP_URL__', appUrl)
        .replace('__WIDGET_KEY__', state.data.widgetKey);
      send(res, 200, 'text/plain; charset=utf-8', script);
    }),

    'POST /api/widget-key': signedIn((_session, _req, res) => {
      state.replaceWidgetKey();
      sendJson(res, 200, {});
    }),

    'GET /api/widget': (req, res) => {
      if (!sameSecret(req.headers.authorization ?? '', `Bearer ${state.data.widgetKey}`)) {
        return sendJson(res, 401, { error: 'wrong_key' });
      }
      const schedule = getSchedule();
      const data = schedule && widgetData(schedule, kyivDate());
      if (data) sendJson(res, 200, data);
      else sendJson(res, 503, { error: 'no_schedule_yet' });
    },
  };
}
