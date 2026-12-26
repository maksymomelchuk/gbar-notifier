import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

import cron from 'node-cron';
import GBarScraper, { upcomingDates } from './scraper';
import TelegramBot from './telegram';
import BookingStore from './store';
import { kyivDate, kyivTime } from './app/dates';
import { isNight, NEAR_DAYS, NEAR_DAYS_EVERY_MIN, NIGHT_ENDS_AT, OTHER_DAYS_EVERY_MIN, otherDaysDueSince, SUMMARY_AT } from './check-times';
import { EarningsReader } from './earnings';
import { DATA_DIR, errorText, escapeHtml, readJson, tryWriteJson } from './files';
import { KeepSession } from './keep-session';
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
const keepSession = new KeepSession(keepSessionAlive);
const earnings = new EarningsReader((from, to) => scraper.fetchSalary(from, to), text => {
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

/** The days to read now. The other days wait for their half hour, but one that could not be read or believed then doesn't. */
async function fetchDueDays(allDays: boolean): Promise<BookingsByDate> {
  const now = new Date();
  const dates = upcomingDates(config.daysAhead, now);
  const due = dates.filter((date, i) => allDays || i < NEAR_DAYS || schedule.readAt(date) < otherDaysDueSince(now));
  const bookings = await scraper.fetchDays(due);

  const rest = dates.filter(date => !due.includes(date));
  if (!rest.length || !store.isAnyGone(bookings)) return bookings;
  console.log('A booking is not where it was, reading the other days too');
  return { ...bookings, ...await scraper.fetchDays(rest) };
}

/** Reads GBar, records what changed and announces it. */
async function checkBookings(allDays: boolean): Promise<BookingsByDate> {
  scraper.pages.clear();
  const currentBookings = await fetchDueDays(allDays);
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

// One thing at a time: two checks at once could announce a change twice.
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
async function poll(allDays: boolean, isRetry: boolean = false): Promise<BookingsByDate | undefined> {
  const timestamp = new Date().toLocaleString('uk-UA');
  console.log(`[${timestamp}] Polling for booking changes...`);

  try {
    const currentBookings = await checkBookings(allDays);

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
        return poll(allDays, true);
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
async function updateServices(): Promise<void> {
  try {
    await services.update(store.bookings());
    schedule.updateServices();
  } catch (error) {
    console.error('Could not update the services:', errorText(error));
  }
}

function regularCheck(withSummary: boolean = false): Promise<void> {
  return inTurn(async () => {
    const currentBookings = await poll(isFirstRun || withSummary);
    if (withSummary) await sendEveningSummary(currentBookings);
    if (!currentBookings) return;
    // In a turn of its own, so that a slow one is not taken for a check that hangs.
    void inTurn(updateServices);
    // After everything that waits now, but not in a turn: nothing may wait for the earnings.
    void queue.then(() => earnings.update(new Date(), currentBookings));
  });
}

function withoutToday(bookings: BookingsByDate): BookingsByDate {
  const { [kyivDate()]: _omit, ...rest } = bookings;
  return rest;
}

async function sendEveningSummary(currentBookings: BookingsByDate | undefined): Promise<void> {
  if (!currentBookings) return console.error('Evening summary skipped: GBar could not be read');
  const sent = await trySend('evening summary', () => bot.notifyDailySummary(withoutToday(currentBookings)));
  if (sent) console.log('Evening summary sent!');
}

/** Reads a page and ignores what is on it. A failure is only logged, never a reason to log in or to alert. */
async function keepSessionAlive(): Promise<boolean> {
  const { success, error } = await scraper.testConnection();
  console.log(success ? 'Night: the session is kept alive' : `Night: could not keep the session alive: ${error}`);
  return success;
}

/** Every 5 minutes, day and night. */
function tick(): void {
  const now = new Date();
  if (isNight(now)) return void keepSession.tick(now);

  const isSummary = config.telegramBookings && kyivTime(now) === SUMMARY_AT;
  // What this one would have read is read by the next one, but the summary has only this chance.
  if (waiting && !isSummary) return console.log('Previous check is still running, skipping this poll');
  void regularCheck(isSummary);
}

async function start(): Promise<void> {
  console.log('=== GBar Booking Notifier ===');
  console.log(`Today and tomorrow every ${NEAR_DAYS_EVERY_MIN} minutes, up to ${config.daysAhead} days ahead every ${OTHER_DAYS_EVERY_MIN}`);
  console.log(`No checks from midnight to ${NIGHT_ENDS_AT} Kyiv time`);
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

  if (!config.cookieString && config.gbarLogin && config.gbarPassword && !isNight(new Date())) {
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
    keepSession.wasRead();
  } else {
    console.error('GBar connection FAILED:', gbarTest.error);
    console.error('Check your GBAR_COOKIE_STRING or GBAR_LOGIN/GBAR_PASSWORD in .env');
  }

  console.log('');
  if (isNight(new Date())) {
    // What changes until then is compared with the saved bookings and announced in the morning.
    console.log(`Night: the first check is at ${NIGHT_ENDS_AT}`);
  } else {
    console.log('Starting initial poll...');
    await regularCheck();
  }

  // Kyiv differs from UTC by whole hours, so the minutes are the same in any timezone.
  cron.schedule(`*/${NEAR_DAYS_EVERY_MIN} * * * *`, tick);
  console.log(config.telegramBookings
    ? `Evening summary: ${SUMMARY_AT} Kyiv time`
    : 'TELEGRAM_BOOKINGS=off: only alerts go to Telegram');

  console.log('\nNotifier is running! Press Ctrl+C to stop.\n');
}

start().catch(error => {
  console.error('Fatal error:', error);
  process.exit(1);
});
