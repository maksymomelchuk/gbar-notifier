// Loaded into the real notifier and app during tests (node --require): a clock the test can
// set, Telegram replaced by a stand-in, and no way to reach any other computer.
const dns = require('dns');
const path = require('path');

const RealDate = Date;
let offset = process.env.FAKE_NOW ? RealDate.parse(process.env.FAKE_NOW) - RealDate.now() : 0;
global.Date = class extends RealDate {
  constructor(...args) {
    if (args.length) super(...args);
    else super(RealDate.now() + offset);
  }
  static now() {
    return RealDate.now() + offset;
  }
};
process.on('message', message => {
  if (message.settle) return void settle(message.tick);
  offset = RealDate.parse(message.now) - RealDate.now();
});
process.channel?.unref();

// Long waits made short: the scraper's pauses between two pages and between two bookings' details,
// and the limit for a whole check.
const SHORTER = { 500: 10, 1500: 10, 600000: 3000 };
const realSetTimeout = setTimeout;
/** Requests and pauses that are going on, and node-cron's look at the clock, which comes once a second. */
let busy = 0;
let cronLook;
global.setTimeout = (fn, ms, ...args) => {
  if (ms !== 500 && ms !== 1500) {
    const timer = realSetTimeout(fn, SHORTER[ms] ?? ms, ...args);
    if (fn.name === 'matchTime') cronLook = { fn, timer };
    return timer;
  }
  busy++;
  return realSetTimeout(() => {
    busy--;
    fn(...args);
  }, SHORTER[ms]);
};
const http = require('http');
const { request } = http;
http.request = (...args) => {
  busy++;
  return request(...args).once('close', () => busy--);
};

/** Lets cron look at the clock now, if it is given a time, waits until all work is done, and says so. */
async function settle(now) {
  if (now) {
    offset = RealDate.parse(now) - RealDate.now();
    clearTimeout(cronLook.timer);
    cronLook.fn();
  }
  for (let quiet = 0; quiet < 3; quiet = busy ? 0 : quiet + 1) await new Promise(resolve => realSetTimeout(resolve, 3));
  process.send('done');
}
// The long limit of the salary page stays longer than the others, so that a test can look at what happens meanwhile.
const shortLimit = ms => Math.min(ms, ms >= 30_000 ? 5000 : 1000);
const realLimit = AbortSignal.timeout;
AbortSignal.timeout = ms => realLimit.call(AbortSignal, shortLimit(ms));

const lookup = dns.lookup;
dns.lookup = (host, ...rest) => {
  if (host !== 'localhost' && host !== '127.0.0.1') throw new Error(`Tests must stay on this computer: ${host}`);
  return lookup(host, ...rest);
};

const axios = require(path.join(process.cwd(), 'node_modules', 'axios'));
axios.interceptors.request.use(config => {
  // Only shortened, never added: a request without a time limit must hang here too.
  if (config.timeout) config.timeout = shortLimit(config.timeout);
  config.url = config.url.replace('https://api.telegram.org', process.env.FAKE_TELEGRAM);
  return config;
});
