// What the phone keeps for itself: the hidden changes and the choice of light or dark. The real gbar-app process
// in a real browser, with data/schedule.json written by the notifier's own code.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('fs');
const puppeteer = require('puppeteer').default;
const { CHROME, createBox, until, sleep } = require('./support/box');

const NOW = '2026-12-25T10:00:00Z';
const TODAY = '2026-12-25';
const TOMORROW = '2026-12-26';
const booking = (id, rawDate, time, client) => ({ id: String(id), date: rawDate, rawDate, time, client });

function check(name, run) {
  it(name, async () => {
    const box = await createBox({ now: NOW });
    let browser;
    try {
      const { ScheduleWriter } = box.require('schedule-file.js');
      const writer = new ScheduleWriter(() => undefined, box.data('schedule.json'));
      box.days = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [box.require('app/dates.js').addDays(TODAY, i), []]));
      box.write = (diff, at = NOW) =>
        writer.record(box.days, { newBookings: [], cancelledBookings: [], changedBookings: [], ...diff }, new Date(at));
      box.days[TODAY] = [booking(1, TODAY, '15:00 - 16:00', 'Перша')];
      box.write();
      box.app = await box.startApp();
      box.restartApp = async () => (box.app = await box.startApp({ APP_PORT: new URL(box.app.url).port }));
      browser = await puppeteer.launch({ executablePath: CHROME });
      await run(box, () => openPhone(box, browser));
    } finally {
      await browser?.close();
      await box.close();
    }
  });
}

/** A phone of its own, signed in, with the clock of the box. */
async function openPhone(box, browser) {
  const page = await (await browser.createBrowserContext()).newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 393, height: 852, hasTouch: true, isMobile: true });
  await page.evaluateOnNewDocument(now => {
    const { Date: RealDate } = window;
    const offset = Date.parse(now) - RealDate.now();
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
      static now() { return RealDate.now() + offset; }
    };
  }, NOW);
  await page.goto(box.app.url.replace('127.0.0.1', 'localhost'));

  const phone = {
    page, errors,
    /** What of the schedule depends on changes. */
    look: () => page.evaluate(() => {
      const texts = selector => [...document.querySelectorAll(selector)].map(el => el.textContent.trim());
      return {
        chips: texts('.change .open'),
        dots: [...document.querySelectorAll('.days button')].flatMap((el, i) => (el.classList.contains('has-change') ? [i] : [])),
        counts: texts('.days .count').slice(0, 2).join(),
        list: texts('.booking strong'),
        marks: texts('.booking .tag'),
      };
    }),
    async see(expected) {
      let last;
      await until(async () => {
        last = await phone.look().catch(() => undefined);
        return JSON.stringify(last) === JSON.stringify(expected);
      }, () => `${JSON.stringify(expected)}, saw ${JSON.stringify(last)}`, 10_000);
    },
    tap: async name => (await page.waitForSelector(`::-p-aria(${name}[role="button"])`)).click(),
    /** Resolves after the time in which a second tap counts for nothing. */
    async hide(text) {
      const button = await until(() => page.evaluateHandle(wanted =>
        [...document.querySelectorAll('.change .hide')].find(el => el.getAttribute('aria-label').includes(wanted)), text)
        .then(handle => handle.asElement()), `the × of ${text}`);
      await button.click();
      await sleep(500);
    },
    focused: () => page.evaluate(() => document.activeElement.getAttribute('aria-label')),
    /** What the page does when it is looked at again. */
    refresh: () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))),
    async signIn() {
      await page.locator('#password').fill(box.addPhone(`iPhone ${Math.random()}`));
      await phone.tap('Увійти');
      await phone.tap('Пізніше');
      await page.waitForSelector('.shell');
      await page.waitForFunction(() => navigator.serviceWorker.controller);
    },
  };
  await phone.signIn();
  return phone;
}

const stored = phone => phone.page.evaluate(() => JSON.parse(localStorage.getItem('hidden-changes')));

describe('phone', { concurrency: 2 }, () => {
  check('a hidden change is gone as if its day was over, on this phone only, until the booking changes again', async (box, open) => {
    const [one, two] = [booking(2, TOMORROW, '10:00 - 11:00', 'Друга'), booking(3, TOMORROW, '12:00 - 13:00', 'Третя')];
    const [gone] = box.days[TODAY].splice(0, 1);
    box.days[TOMORROW] = [one, two];
    box.write({ newBookings: [one, two], cancelledBookings: [gone] });
    const phone = await open();
    const other = await open();
    const all = {
      chips: ['Скасовано15:00 Перша', 'Новийсб 10:00 Друга', 'Новийсб 12:00 Третя'], dots: [0, 1], counts: '–,2',
      list: ['Перша', 'Друга', 'Третя'], marks: ['Скасовано', 'Новий', 'Новий'],
    };
    await phone.see(all);

    // Two on one day: the dot stays until the last one.
    await phone.hide('Друга');
    const withoutSecond = { ...all, chips: [all.chips[0], all.chips[2]], marks: ['Скасовано', 'Новий'] };
    await phone.see(withoutSecond);
    assert.equal(await phone.focused(), 'Сховати: Новий, сб 12:00 Третя');
    // A cancelled booking leaves the list, and was never in the count.
    await phone.hide('Перша');
    const onlyThird = { chips: [all.chips[2]], dots: [1], counts: '–,2', list: ['Друга', 'Третя'], marks: ['Новий'] };
    await phone.see(onlyThird);

    await phone.refresh();
    await phone.see(onlyThird);
    await phone.page.reload();
    await phone.see(onlyThird);
    assert.equal((await stored(phone)).length, 2);
    await other.refresh();
    await other.see(all);

    // Without a connection, with what the phone has saved.
    await box.app.stop();
    await phone.page.reload();
    await phone.page.waitForFunction(() => document.querySelector('.notice')?.textContent.includes('Немає звʼязку'));
    await phone.see(onlyThird);
    await phone.hide('Третя');
    const nothing = { chips: [], dots: [], counts: '–,2', list: ['Друга', 'Третя'], marks: [] };
    await phone.see(nothing);
    assert.equal(await phone.page.$('.changes'), null);
    assert.match(await phone.focused(), /^Сьогодні/);
    await phone.page.reload();
    await phone.see(nothing);
    await box.restartApp();
    await phone.refresh();
    await phone.see(nothing);

    // The same booking twice more, each time looking the same on its chip.
    for (const [at, end] of [['2026-12-25T10:05:00Z', '14:00'], ['2026-12-25T10:10:00Z', '15:00']]) {
      const [before] = box.days[TOMORROW].splice(1, 1, { ...two, time: `12:00 - ${end}` });
      box.write({ changedBookings: [{ before, after: box.days[TOMORROW][1] }] }, at);
      await phone.refresh();
      await phone.see({ ...nothing, chips: ['Зміненосб 12:00 Третя'], dots: [1], marks: ['Змінено'] });
      // The change before this one can't come back any more.
      assert.equal((await stored(phone)).length, 2);
      await phone.hide('Третя');
      await phone.see(nothing);
    }

    box.write({}, '2026-12-26T10:06:00Z');
    await phone.refresh();
    await until(async () => (await stored(phone)).length === 1, 'the day-old numbers to be forgotten');
    box.write({}, '2026-12-26T10:11:00Z');
    await phone.refresh();
    await until(async () => (await stored(phone)).length === 0, 'the last number to be forgotten');
    assert.deepEqual([...phone.errors, ...other.errors], []);
  });

  check('a tap beside the × opens the booking, and a second tap right after a × hides nothing more', async (box, open) => {
    const added = [2, 3].map(id => booking(id, TOMORROW, `1${id}:00 - 1${id}:30`, `Нова${id}`));
    box.days[TOMORROW] = added;
    box.write({ newBookings: added });
    const phone = await open();
    await (await phone.page.waitForSelector('.change .open')).click();
    await phone.page.waitForFunction(() => document.querySelector('.top h1').textContent === 'Завтра');
    await phone.page.waitForSelector('[data-booking="2"].spot');
    // Right away, while the day may still be gliding in.
    await phone.page.evaluate(() => document.querySelector('.change .open').click());
    await phone.page.evaluate(async () => {
      const [first, second] = document.querySelectorAll('.change .hide');
      first.click();
      second.click();
      while (document.querySelectorAll('.change').length > 1) await new Promise(requestAnimationFrame);
      document.querySelector('.change .hide').click();
    });
    await sleep(600);
    assert.deepEqual((await phone.look()).chips, ['Новийсб 13:00 Нова3']);
    assert.equal(await phone.page.$eval('.top h1', el => el.textContent), 'Завтра');
  });

  check('light or dark: follows the phone until she chooses, and the choice outlives reload, update and sign-out', async (box, open) => {
    const phone = await open();
    const { page } = phone;
    const phoneIs = value => page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value }]);
    const LIGHT = ['light', 'rgb(0, 36, 206)', '#0024ce', 'light'];
    const DARK = ['dark', 'rgb(5, 8, 24)', '#050818', 'dark'];
    const colors = () => page.evaluate(() => {
      const { colorScheme, backgroundColor } = getComputedStyle(document.documentElement);
      return [colorScheme, backgroundColor, ...['theme-color', 'color-scheme'].map(name => document.querySelector(`meta[name=${name}]`).content)];
    });
    const chosen = () => page.$eval('.choices [aria-pressed=true]', el => el.textContent);

    await phone.tap('Налаштування');
    await page.waitForSelector('.choices');
    assert.equal(await chosen(), 'Як на телефоні');
    for (const [value, expected] of [['dark', DARK], ['light', LIGHT]]) {
      await phoneIs(value);
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.deepEqual(await colors(), expected);
    }
    await phone.tap('Темна');
    assert.deepEqual([await colors(), await chosen()], [DARK, 'Темна']);
    await phoneIs('dark');
    await phone.tap('Світла');
    assert.deepEqual([await colors(), await chosen()], [LIGHT, 'Світла']);

    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.deepEqual(await colors(), LIGHT);

    await box.app.stop();
    fs.appendFileSync(`${box.dir}/public/app.css`, '.updated { color: red; }');
    await box.restartApp();
    const updated = page.waitForNavigation();
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then(registration => void registration.update()));
    await updated;
    await page.waitForSelector('.shell');
    assert.ok(await page.evaluate(() => fetch('/app.css').then(res => res.text()).then(text => text.includes('.updated'))));
    assert.deepEqual(await colors(), LIGHT);

    await phone.tap('Налаштування');
    await phone.tap('Вийти на цьому телефоні');
    await phone.tap('Вийти');
    await page.waitForSelector('#password');
    assert.deepEqual(await colors(), LIGHT);
    await page.reload();
    await phone.signIn();
    assert.deepEqual(await colors(), LIGHT);
    await phone.tap('Налаштування');
    await phone.tap('Як на телефоні');
    assert.deepEqual([await colors(), await chosen()], [DARK, 'Як на телефоні']);
    assert.deepEqual(phone.errors, []);
  });
});
