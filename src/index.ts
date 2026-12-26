import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

import cron from 'node-cron';
import GBarScraper from './scraper';
import TelegramBot from './telegram';
import BookingStore from './store';
import { kyivDate } from './app/dates';
import { EarningsReader } from './earnings';
import { DATA_DIR, errorText, escapeHtml, readJson, tryWriteJson } from './files';
import { ScheduleWriter } from './schedule-file';
import { Services } from './services';
import { runStructureCheck } from './structure-check';
import { AppConfig, BookingsByDate } from './types';

const SESSION_FILE = path.join(DATA_DIR, 'session.json');

const rawConfig = {
  cookieString: process.env.GBAR_COOKIE_STRING || loadSession(),
  baseUrl: process.env.GBAR_BASE_URL || 'https://pro.gbar.com.ua',
  telegramToken: process.env.TELEGRAM_BOT_TOKEN,
  telegramChatId: process.env.TELEGRAM_CHAT_ID,
  testTelegramChatId: process.env.TEST_TELEGRAM_CHAT_ID || undefined,
  telegramBookings: process.env.TELEGRAM_BOOKINGS !== 'off',
  pollIntervalMinutes: parseInt(process.env.POLL_INTERVAL_MINUTES || '') || 5,
  daysAhead: parseInt(process.env.DAYS_AHEAD || '') || 7,
  gbarLogin: process.env.GBAR_LOGIN,
  gbarPassword: process.env.GBAR_PASSWORD,
};

// A restart with a session that still works needs no GBar login.
function loadSession(): string {
  try {
    return readJson<{ cookieString: string }>(SESSION_FILE)?.cookieString ?? '';
  } catch (error) {
    console.error('Saved GBar session is unreadable:', errorText(error));
    return '';
  }
}

function validateConfig(): AppConfig {
  const missing: string[] = [];

  const hasCookie = !!rawConfig.cookieString;
  const hasCredentials = !!rawConfig.gbarLogin && !!rawConfig.gbarPassword;

  if (!hasCookie && !hasCredentials) {
    missing.push('GBAR_COOKIE_STRING (or GBAR_LOGIN + GBAR_PASSWORD)');
  }
  if (!rawConfig.telegramToken) missing.push('TELEGRAM_BOT_TOKEN');
  if (!rawConfig.telegramChatId) missing.push('TELEGRAM_CHAT_ID');

  if (missing.length) {
    console.error(`Missing required env variables: ${missing.join(', ')}`);
    console.error('Copy .env.example to .env and fill in the values');
    process.exit(1);
  }

  return rawConfig as AppConfig;
}

const config = validateConfig();

const scraper = new GBarScraper(config);
const bot = new TelegramBot(config.telegramToken, config.telegramChatId);
const store = new BookingStore();
const services = new Services(id => scraper.fetchServices(id));
const schedule = new ScheduleWriter(id => services.of(id));
const earnings = new EarningsReader((from, to) => scraper.fetchSalary(from, to), reason => {
  const text = `Заробіток не оновлено: ${reason}. У застосунку лишилися попередні суми.`;
  // Nothing about earnings may reach the main chat, not even a warning.
  if (!config.testTelegramChatId) return Promise.resolve(true);
  return trySend('earnings alert', () => bot.sendMessage(`⚠️ ${text}`, 'HTML', config.testTelegramChatId));
});

const LOGIN_RETRY_BASE_MS = 5 * 60 * 1000;
const LOGIN_RETRY_MAX_MS = 60 * 60 * 1000;
const ALERT_AFTER_ERRORS = 5;
const ALERT_AGAIN_AFTER_MS = 6 * 60 * 60 * 1000;
// Far more than a slow check with a login takes.
const CHECK_LIMIT_MS = 10 * 60 * 1000;

let isFirstRun = true;
let sessionExpiredNotified = false;
let consecutiveErrors = 0;
/** When Maksym last heard about the current outage; 0 if there is none. */
let outageAlertedAt = 0;
let refreshInFlight: Promise<boolean> | null = null;

// Every GBar login attempt pings the account owner via GBar's own Telegram bot,
// so failed logins back off, and a rejected password is never retried until restart.
let loginFailures = 0;
let nextLoginAttemptAt = 0;
let credentialsRejected = false;

function refreshCookies(): Promise<boolean> {
  refreshInFlight ??= attemptLogin().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

async function attemptLogin(): Promise<boolean> {
  if (!config.gbarLogin || !config.gbarPassword) {
    console.log('No GBAR_LOGIN/GBAR_PASSWORD configured — cannot auto-refresh');
    return false;
  }

  if (credentialsRejected) {
    console.log('GBar rejected the credentials — not retrying until restart');
    return false;
  }

  if (Date.now() < nextLoginAttemptAt) {
    console.log(`Login backoff — next attempt after ${new Date(nextLoginAttemptAt).toLocaleString('uk-UA')}`);
    return false;
  }

  console.log('Attempting automatic cookie refresh...');
  // Loaded only when needed: it brings in Puppeteer, and logins are rare now.
  const { loginAndGetCookies } = await import('./auth');
  const result = await loginAndGetCookies(
    { login: config.gbarLogin, password: config.gbarPassword },
    config.baseUrl
  );

  // Counts as a failure until a poll succeeds: a login that "works" but gives a useless
  // session must back off too.
  loginFailures++;
  const delay = Math.min(LOGIN_RETRY_BASE_MS * 2 ** (loginFailures - 1), LOGIN_RETRY_MAX_MS);
  nextLoginAttemptAt = Date.now() + delay;

  if (result.success && result.cookieString) {
    scraper.updateCookies(result.cookieString);
    config.cookieString = result.cookieString;
    tryWriteJson(SESSION_FILE, { cookieString: result.cookieString });
    console.log('Cookie refresh successful');
    return true;
  }

  if (result.credentialsRejected) credentialsRejected = true;
  console.error('Cookie refresh failed:', result.error);
  return false;
}

async function trySend(label: string, send: () => Promise<void>): Promise<boolean> {
  try {
    await send();
    return true;
  } catch {
    console.error(`Failed to send ${label}`);
    return false;
  }
}

// Alerts are for Maksym. Once her booking messages are off, the main chat gets nothing.
async function sendAlert(label: string, send: () => Promise<void>): Promise<boolean> {
  if (!config.telegramBookings && !config.testTelegramChatId) {
    console.error(`${label}: TEST_TELEGRAM_CHAT_ID is not set, so it is only logged`);
    return true;
  }
  return trySend(label, send);
}

/** Reads GBar, records what changed and announces it. */
async function checkBookings(): Promise<BookingsByDate> {
  const currentBookings = await scraper.fetchUpcomingBookings(config.daysAhead);
  loginFailures = 0;
  nextLoginAttemptAt = 0;

  const unconfirmed = store.unconfirmedEmptyDays(currentBookings);
  if (unconfirmed.length) {
    if (Object.values(currentBookings).every(bookings => !bookings?.length)) {
      throw new Error('GBar shows no bookings at all, checking again at the next poll');
    }
    console.log(`Suddenly empty, checking again at the next poll: ${unconfirmed.join(', ')}`);
    for (const date of unconfirmed) currentBookings[date] = null;
  }

  const changes = store.diff(currentBookings);
  const { newBookings, cancelledBookings, changedBookings } = changes;

  // Save before notifying: if a send fails, the changes that were already sent
  // must not be detected (and re-sent) again on every following poll.
  schedule.record(currentBookings, changes);
  store.update(currentBookings);

  const announce = async (label: string, count: number, send: () => Promise<void>) => {
    if (!count) return;
    console.log(`Found ${count} ${label}`);
    if (config.telegramBookings) await trySend(label, send);
  };
  await announce('new booking(s)', newBookings.length, () => bot.notifyNewBookings(newBookings));
  await announce('cancelled booking(s)', cancelledBookings.length, () => bot.notifyCancelledBookings(cancelledBookings));
  await announce('changed booking(s)', changedBookings.length, () => bot.notifyChangedBookings(changedBookings));

  if (!newBookings.length && !cancelledBookings.length && !changedBookings.length) {
    console.log('No changes detected');
  }

  await runStructureCheck(scraper.pages, async report => {
    if (!config.testTelegramChatId) return console.log(report);
    await bot.sendMessage(escapeHtml(report), 'HTML', config.testTelegramChatId);
  }).catch(error => console.error('Structure check failed:', errorText(error)));
  scraper.pages.clear();

  return currentBookings;
}

// The 20:00 poll and the 20:00 summary start together. Taking turns keeps each change
// from being seen by both or by neither.
let queue: Promise<void> = Promise.resolve();
let waiting = 0;

/** Every request has its own time limit; this one makes sure that nothing can stop the checks for good. */
async function withinLimit(work: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Перевірка не завершилась за 10 хвилин.')), CHECK_LIMIT_MS);
  });
  await Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

function inTurn(work: () => Promise<unknown>): Promise<void> {
  waiting++;
  queue = queue
    .then(() => withinLimit(work()))
    .catch(countError)
    .then(() => {
      waiting--;
    });
  return queue;
}

/** Returns undefined if GBar could not be read. */
async function poll(isRetry: boolean = false): Promise<BookingsByDate | undefined> {
  const timestamp = new Date().toLocaleString('uk-UA');
  console.log(`[${timestamp}] Polling for booking changes...`);

  try {
    const currentBookings = await checkBookings();

    consecutiveErrors = 0;
    sessionExpiredNotified = false;
    if (outageAlertedAt) {
      outageAlertedAt = 0;
      await sendAlert('recovery message', () =>
        bot.sendMessage('✅ GBar знову читається, розклад оновлено.', 'HTML', config.testTelegramChatId));
    }
    // Put away during an outage, see countError.
    if (!fs.existsSync(SESSION_FILE)) tryWriteJson(SESSION_FILE, { cookieString: config.cookieString });

    if (isFirstRun) {
      isFirstRun = false;

      if (config.testTelegramChatId) {
        console.log('First run. Sending smoke-test summary to TEST_TELEGRAM_CHAT_ID...');
        await trySend('smoke-test summary', () => bot.notifyDailySummary(currentBookings, config.testTelegramChatId));
      } else {
        console.log('First run. (TEST_TELEGRAM_CHAT_ID not set, skipping smoke-test summary)');
      }
    }
    return currentBookings;
  } catch (error) {
    if (errorText(error).startsWith('SESSION_EXPIRED') && !isRetry) {
      console.error('Error:', errorText(error));
      consecutiveErrors++;
      const refreshed = await refreshCookies();
      if (refreshed) {
        console.log('Retrying poll with fresh cookies...');
        return poll(true);
      }

      if (!sessionExpiredNotified) {
        sessionExpiredNotified = await sendAlert('session-expired alert', () =>
          bot.notifySessionExpired(config.testTelegramChatId)
        );
      }
      return;
    }

    await countError(error);
  }
}

async function countError(error: unknown): Promise<void> {
  const message = errorText(error);
  consecutiveErrors++;
  console.error('Error:', message);
  if (consecutiveErrors < ALERT_AFTER_ERRORS) return;

  // In case the session is broken in a way we don't recognise, a restart must log in afresh.
  fs.rmSync(SESSION_FILE, { force: true });
  if (outageAlertedAt && Date.now() - outageAlertedAt < ALERT_AGAIN_AFTER_MS) return;
  const sent = await sendAlert('scraper error alert', () =>
    bot.sendMessage(
      `⚠️ <b>Помилка скрапера</b>\n\n${consecutiveErrors} помилок поспіль.\nОстання: ${escapeHtml(message)}`,
      'HTML',
      config.testTelegramChatId
    )
  );
  if (sent) outageAlertedAt = Date.now();
}

/** Never throws: without the services everything else works as before. */
async function updateServices(bookings: BookingsByDate): Promise<void> {
  try {
    await services.update(Object.values(bookings).flatMap(day => day ?? []));
    schedule.updateServices();
  } catch (error) {
    console.error('Could not update the services:', errorText(error));
  }
}

function regularCheck(): Promise<void> {
  return inTurn(async () => {
    const currentBookings = await poll();
    if (!currentBookings) return;
    // In a turn of its own, so that the 20:00 summary doesn't wait for it.
    void inTurn(() => updateServices(currentBookings));
    // After everything that waits now, but not in a turn: nothing may wait for the earnings.
    void queue.then(() => earnings.update());
  });
}

function withoutToday(bookings: BookingsByDate): BookingsByDate {
  const { [kyivDate()]: _omit, ...rest } = bookings;
  return rest;
}

async function eveningSummary(): Promise<void> {
  console.log('Sending evening summary...');
  const currentBookings = await poll();
  if (!currentBookings) return console.error('Evening summary skipped: GBar could not be read');
  const sent = await trySend('evening summary', () => bot.notifyDailySummary(withoutToday(currentBookings)));
  if (sent) console.log('Evening summary sent!');
}

async function start(): Promise<void> {
  console.log('=== GBar Booking Notifier ===');
  console.log(`Polling every ${config.pollIntervalMinutes} minutes`);
  console.log(`Checking ${config.daysAhead} days ahead`);
  console.log(`Dashboard: ${config.baseUrl}`);
  console.log(`Auto-login: ${config.gbarLogin ? 'enabled' : 'disabled'}`);
  console.log('');

  // Startup checks only log failures. Exiting would make PM2 restart the process
  // immediately, and every restart is another GBar login attempt.
  console.log('Testing Telegram bot...');
  const telegramTest = await bot.testConnection();
  if (telegramTest.success) {
    console.log(`Telegram bot OK: @${telegramTest.username}`);
  } else {
    console.error('Telegram bot FAILED:', telegramTest.error);
  }

  if (!config.cookieString && config.gbarLogin && config.gbarPassword) {
    console.log('No cookie string provided, logging in with credentials...');
    const loginOk = await refreshCookies();
    if (!loginOk) {
      console.error('Initial login failed — will retry on the polling schedule');
    }
  }

  console.log('Testing GBar connection...');
  const gbarTest = await scraper.testConnection();
  if (gbarTest.success) {
    console.log(`GBar connection OK: ${gbarTest.message}`);
  } else {
    console.error('GBar connection FAILED:', gbarTest.error);
    console.error('Check your GBAR_COOKIE_STRING or GBAR_LOGIN/GBAR_PASSWORD in .env');
  }

  console.log('');
  console.log('Starting initial poll...');

  await regularCheck();

  const cronExpr = `*/${config.pollIntervalMinutes} * * * *`;
  cron.schedule(cronExpr, () => {
    if (waiting) return console.log('Previous check is still running, skipping this poll');
    return regularCheck();
  });
  console.log(`Scheduled polling: ${cronExpr}`);

  if (config.telegramBookings) {
    cron.schedule('0 20 * * *', () => inTurn(eveningSummary), {
      timezone: 'Europe/Kyiv'
    });
    console.log('Scheduled evening summary: 8:00 PM Kyiv time');
  } else {
    console.log('TELEGRAM_BOOKINGS=off: only alerts go to Telegram');
  }

  console.log('\nNotifier is running! Press Ctrl+C to stop.\n');
}

start().catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});
