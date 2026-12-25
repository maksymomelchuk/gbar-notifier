import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import webpush, { PushSubscription } from 'web-push';
import { DATA_DIR, errorText, readJson, tryWriteJson, writeJson } from '../files';

/** Written only by the `pnpm phone` command, so it and the app never overwrite each other. */
const PHONES_FILE = path.join(DATA_DIR, 'phones.json');
const STATE_FILE = path.join(DATA_DIR, 'app.json');

const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_MS = 365 * DAY_MS;

export interface Phone {
  name: string;
  passwordHash: string;
}

export interface Session {
  tokenHash: string;
  /** passwordHash of the phone: a removed or replaced password ends its sessions. */
  phone: string;
  renewedAt: number;
  subscription?: PushSubscription;
}

interface Data {
  sessions: Session[];
  widgetKey: string;
  vapid: { publicKey: string; privateKey: string };
  /** seq of the last announced change. */
  lastChange?: number;
  /** Kyiv date of the last 20:00 summary. */
  lastSummary?: string;
  noPhonesAlerted?: boolean;
  /** Endpoints the push service gave up on. A phone may still believe in them. */
  expired?: string[];
}

const hash = (secret: string) => crypto.createHash('sha256').update(secret).digest('hex');
const newKey = () => crypto.randomBytes(32).toString('base64url');

export function sameSecret(a: string, b: string): boolean {
  return crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
}

/** Passwords are random and long, so a plain hash is enough. Spaces, dashes and case don't matter. */
export const passwordHash = (password: string) => hash(password.toLowerCase().replace(/[\s-]/g, ''));

export const loadPhones = () => readJson<Phone[]>(PHONES_FILE) ?? [];
export const savePhones = (phones: Phone[]) => writeJson(PHONES_FILE, phones);

export class AppState {
  readonly data: Data;

  constructor() {
    let saved: Data | undefined;
    try {
      saved = readJson<Data>(STATE_FILE);
    } catch (error) {
      console.error('App state is unreadable, everyone has to sign in again:', errorText(error));
      fs.renameSync(STATE_FILE, `${STATE_FILE}.broken`);
    }
    this.data = saved ?? { sessions: [], widgetKey: newKey(), vapid: webpush.generateVAPIDKeys() };
    if (!saved) this.save();
  }

  save(): void {
    tryWriteJson(STATE_FILE, this.data);
  }

  sessions(): Session[] {
    const phones = new Set(loadPhones().map(phone => phone.passwordHash));
    return this.data.sessions.filter(s => phones.has(s.phone) && Date.now() - s.renewedAt < SESSION_MS);
  }

  phoneName(session: Session): string {
    return loadPhones().find(phone => phone.passwordHash === session.phone)?.name ?? '?';
  }

  findSession(token: string): Session | undefined {
    const tokenHash = hash(token);
    return this.sessions().find(session => session.tokenHash === tokenHash);
  }

  /** Returns the token for the cookie, or undefined if no phone has this password. */
  signIn(password: string): string | undefined {
    const phone = loadPhones().find(p => p.passwordHash === passwordHash(password));
    if (!phone) return undefined;
    const token = newKey();
    this.data.sessions = [
      ...this.sessions(),
      { tokenHash: hash(token), phone: phone.passwordHash, renewedAt: Date.now() },
    ];
    this.save();
    return token;
  }

  /** True once a day: time to send the cookie again. */
  renew(session: Session): boolean {
    if (Date.now() - session.renewedAt < DAY_MS) return false;
    session.renewedAt = Date.now();
    this.save();
    return true;
  }

  signOut(session: Session): void {
    this.data.sessions = this.data.sessions.filter(s => s !== session);
    this.save();
  }

  signOutAll(): void {
    this.data.sessions = [];
    this.save();
  }

  /** False if the push service has already dropped this subscription: the phone needs a new one. */
  subscribe(session: Session, subscription: PushSubscription): boolean {
    if (this.data.expired?.includes(subscription.endpoint)) return false;
    if (JSON.stringify(session.subscription) === JSON.stringify(subscription)) return true;
    for (const other of this.data.sessions) {
      if (other !== session && other.subscription?.endpoint === subscription.endpoint) delete other.subscription;
    }
    session.subscription = subscription;
    delete this.data.noPhonesAlerted;
    this.save();
    return true;
  }

  dropSubscription(session: Session): void {
    this.data.expired = [...(this.data.expired ?? []), session.subscription!.endpoint].slice(-20);
    delete session.subscription;
    this.save();
  }

  replaceWidgetKey(): void {
    this.data.widgetKey = newKey();
    this.save();
  }
}
