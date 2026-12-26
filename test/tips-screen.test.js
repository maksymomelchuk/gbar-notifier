// Her tips on the earnings screen: the real gbar-app process and its real rules in a real browser, with made-up earnings.
const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('fs');
const puppeteer = require('puppeteer').default;
const { CHROME, createBox, signedInPhone, until, sleep } = require('./support/box');
const { openPhone } = require('./support/phone');

// Friday; its week began on Monday the 21st.
const NOW = '2026-12-25T14:00:00Z';
const TODAY = '2026-12-25';
const row = (date, pay) => ({ date, service: 'Вечірній ТОП', quantity: 1, pay });
const DECEMBER = [row('2026-12-01', 1000), row('2026-12-18', 700), row('2026-12-22', 400), row(TODAY, 300)];
const EARNINGS = { readAt: '2026-12-25T13:00:00Z', rows: [row('2026-11-10', 5000), ...DECEMBER], balance: 900, payouts: [] };
const OLD = { months: { '2026-09': [row('2026-09-05', 800)], '2026-10': [row('2026-10-06', 2000)] }, emptyYear: '2025' };

/** `earnings` false: GBar was never read. */
function check(name, run, { now = NOW, earnings = EARNINGS, old = OLD, tips = [] } = {}) {
  it(name, async () => {
    const box = await createBox({ now });
    let browser;
    try {
      const { ScheduleWriter } = box.require('schedule-file.js');
      const days = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [box.require('app/dates.js').addDays(now.slice(0, 10), i), []]));
      new ScheduleWriter(() => undefined, box.data('schedule.json'))
        .record(days, { newBookings: [], cancelledBookings: [], changedBookings: [] }, new Date(now));
      if (earnings) fs.writeFileSync(box.data('earnings.json'), JSON.stringify(earnings));
      if (old) fs.writeFileSync(box.data('earnings-months.json'), JSON.stringify(old));
      box.app = await box.startApp();
      box.other = await signedInPhone(box, box.app, 'Другий');
      for (const [i, [date, pay]] of tips.entries()) {
        assert.equal((await box.other.post('/api/tips', { id: `tip-000${i}`, date, pay })).status, 200);
      }
      box.saved = () => (fs.existsSync(box.data('tips.json')) ? box.readData('tips.json').tips : [])
        .filter(tip => !tip.deletedAt).map(tip => `${tip.date.slice(5)} ${tip.pay}`);
      browser = await puppeteer.launch({ executablePath: CHROME });
      const phone = await openEarnings(box, browser, now);
      await run(phone, box);
      assert.deepEqual(phone.errors, []);
    } finally {
      await browser?.close();
      await box.close();
    }
  });
}

async function openEarnings(box, browser, now) {
  const phone = await openPhone(box, browser, now);
  const { page } = phone;
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  // 'down': nothing arrives. 'lost': it arrives, and its answer doesn't come back. 'slow': the answer waits for `goOn()`.
  await page.evaluate(() => {
    const { fetch } = window;
    window.fetch = async (url, options) => {
      if (window.line === 'down') throw new TypeError('offline');
      const answer = await fetch(url, options);
      if (options?.method === 'POST' && window.line === 'lost') throw new TypeError('timeout');
      if (options?.method === 'POST' && window.line === 'slow') await new Promise(resolve => (window.goOn = resolve));
      return answer;
    };
  });
  return Object.assign(phone, {
    line: state => page.evaluate(value => (window.line = value), state),
    text: () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ')),
    async reads(pattern) {
      let last;
      await until(async () => pattern.test(last = await phone.text()), () => `${pattern} in: ${last}`, 6000);
    },
    async readsNot(pattern) {
      assert.doesNotMatch(await phone.text(), pattern);
    },
    /** The button on top with this text or name, tapped in its middle as a finger does. */
    async press(name, times = 1) {
      const find = () => page.evaluate(wanted => {
        const within = document.querySelector('dialog[open]') ?? document;
        const clean = text => text?.replace(/\s+/g, ' ').trim();
        const button = [...within.querySelectorAll('button')].find(el => [el.textContent, el.getAttribute('aria-label')].some(text => clean(text) === wanted));
        if (!button || button.disabled) return;
        button.scrollIntoView({ block: 'center' });
        const { x, y, width, height } = button.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }, name);
      const place = await until(find, async () => `the button ${name}`, 6000);
      // Later than the time in which a second tap counts for nothing.
      await sleep(320);
      await page.mouse.click(place.x, place.y, { count: times });
    },
    async type(sum) {
      await phone.press('Інша сума');
      await page.keyboard.type(sum);
    },
    async pickDay(day) {
      await page.evaluate(() => document.querySelector('.plot').scrollIntoView({ block: 'center' }));
      const { x, y, width, height } = await (await page.$('.plot')).boundingBox();
      const count = await page.evaluate(() => document.querySelectorAll('.plot i').length);
      await page.mouse.click(x + (width / count) * (day - 0.5), y + height / 2);
    },
    clock: async iso => {
      box.setClock(iso);
      await page.evaluate(value => window.setClock(value), iso);
      await sleep(100);
    },
    isOpen: () => page.evaluate(() => Boolean(document.querySelector('dialog[open]'))),
    pressed: () => page.evaluate(() => document.querySelector('.tip-sheet .choices [aria-pressed=true]').textContent),
    hasOpenSheet: async wanted => until(async () => (await phone.isOpen()) === wanted, `the sheet ${wanted ? 'open' : 'closed'}`, 6000),
    /** The page in parts, as she reads it. */
    part: selector => page.evaluate(wanted => [...document.querySelectorAll(wanted)].map(el => el.innerText.replace(/\s+/g, ' ').trim()), selector),
  });
}

const open = async phone => {
  await phone.press('Заробіток');
  await phone.reads(/Чайові|Заробіток/);
  await phone.page.waitForSelector('.dome .hero');
};

describe('tips on the screen', { concurrency: 3 }, () => {
  check('the day, the week and the month, beside the sums of GBar that stay as they are', async (phone, box) => {
    await open(phone);
    assert.deepEqual(await phone.part('.hero .total, .hero .tip-line'), ['2 400 ₴', 'Чайові 480 ₴', 'Разом із чайовими 2 880 ₴']);
    assert.deepEqual(await phone.part('.tile'), ['Сьогодні 300 ₴ 1 послуга Чайові 150 ₴ Разом 450 ₴', 'Цього тижня 700 ₴ 2 послуги Чайові 180 ₴ Разом 880 ₴']);
    assert.deepEqual(await phone.part('.balance'), ['Залишилось виплатити 900 ₴']);
    assert.deepEqual(await phone.part('.tip-of-day'), ['Чайові сьогодні 150 ₴ 100 ₴ 50 ₴']);
    await phone.pickDay(18);
    await phone.reads(/Чайові 300 ₴ Разом із чайовими 1 000 ₴ 300 ₴ \+ Чайові/);
    await phone.press('Листопад');
    await phone.reads(/Нараховано за листопад/);
    assert.deepEqual(await phone.part('.hero .tip-line'), ['Чайові 20 ₴', 'Разом із чайовими 5 020 ₴']);
    // The wall is GBar's alone.
    await phone.press('Усі місяці');
    await phone.reads(/Усі місяці.*жовтень 2 000 листопад 5 000 грудень 2 400/);
    await phone.readsNot(/Чайові/);
    assert.deepEqual(box.saved().length, 6);
  }, { tips: [[TODAY, 100], [TODAY, 50], ['2026-12-21', 30], ['2026-12-18', 300], ['2026-11-30', 20], ['2026-10-31', 70]] });

  check('a week across two months', async phone => {
    await open(phone);
    assert.deepEqual(await phone.part('.tile'), ['Сьогодні 300 ₴ 1 послуга Чайові 10 ₴ Разом 310 ₴', 'Цього тижня 500 ₴ 2 послуги Чайові 210 ₴ Разом 710 ₴']);
    assert.deepEqual(await phone.part('.hero .tip-line'), ['Чайові 10 ₴', 'Разом із чайовими 310 ₴']);
    await phone.press('Листопад');
    await phone.reads(/Нараховано за листопад/);
    assert.deepEqual(await phone.part('.hero .tip-line'), ['Чайові 600 ₴', 'Разом із чайовими 1 100 ₴']);
  }, {
    // Wednesday; the week began on Monday, 30 November.
    now: '2026-12-02T14:00:00Z',
    earnings: { readAt: '2026-12-02T13:00:00Z', rows: [row('2026-11-29', 300), row('2026-11-30', 200), row('2026-12-02', 300)] },
    tips: [['2026-11-29', 400], ['2026-11-30', 200], ['2026-12-02', 10]],
  });

  check('two taps for 100; a double tap is one tap; fix, delete and take back', async (phone, box) => {
    await open(phone);
    await phone.readsNot(/Чайові(?! *Чайові)[^+]*₴/);
    await phone.press('+ Чайові', 2);
    await phone.hasOpenSheet(true);
    assert.equal(await phone.pressed(), 'Сьогодні');
    await phone.press('100 ₴', 2);
    await phone.reads(/Додано 100 ₴ Скасувати/);
    await sleep(500);
    assert.deepEqual([box.saved(), await phone.isOpen()], [['12-25 100'], false]);
    await phone.press('Скасувати');
    await until(() => !box.saved().length, 'the undo');
    await phone.hasOpenSheet(false);
    assert.deepEqual(await phone.part('.tip-line, .tip-bar div'), []);

    await phone.press('+ Чайові');
    await phone.type('0130');
    await phone.press('Додати');
    await phone.reads(/Додано 130 ₴/);
    await phone.press('Чайові 130 ₴, змінити');
    await phone.press('200 ₴');
    await phone.reads(/Тепер 200 ₴/);
    assert.deepEqual(box.saved(), ['12-25 200']);
    await phone.press('Чайові 200 ₴, змінити');
    await phone.press('Видалити');
    await phone.reads(/Видалено 200 ₴/);
    assert.deepEqual(box.saved(), []);
    await phone.press('Скасувати');
    await phone.reads(/Чайові сьогодні 200 ₴/);
    assert.deepEqual(box.saved(), ['12-25 200']);
  });

  check('yesterday by the switch, other days in the chart, older months as this one', async (phone, box) => {
    await open(phone);
    await phone.press('+ Чайові');
    await phone.press('Вчора');
    assert.equal(await phone.pressed(), 'Вчора');
    await phone.press('50 ₴');
    await phone.reads(/Додано 50 ₴ за вчора/);
    // Set to today again.
    await phone.press('+ Чайові');
    assert.equal(await phone.pressed(), 'Сьогодні');
    await phone.press('Закрити');
    await phone.pickDay(18);
    await phone.press('+ Чайові');
    await phone.reads(/Чайові за 18 грудня/);
    assert.equal(await phone.page.$('.tip-sheet .choices'), null);
    await phone.press('200 ₴');
    await phone.reads(/Додано 200 ₴ за 18 грудня/);

    await phone.press('Листопад');
    await phone.press('Жовтень');
    await phone.reads(/Чайові 70 ₴ Разом із чайовими 2 070 ₴/);
    await phone.pickDay(31);
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/Чайові 170 ₴ Разом із чайовими 2 170 ₴/);
    await phone.press('Чайові 70 ₴, змінити');
    await phone.type('75');
    await phone.press('Зберегти');
    await phone.reads(/Чайові 175 ₴/);
    await phone.press('Чайові 100 ₴, змінити');
    await phone.press('Видалити');
    await phone.reads(/Чайові 75 ₴ Разом із чайовими 2 075 ₴/);
    assert.deepEqual(box.saved(), ['10-31 75', '12-24 50', '12-18 200']);
    // No word of tips in a month without any.
    await phone.press('Вересень');
    await phone.reads(/Нараховано за .*вересня|Нараховано за вересень/);
    await phone.readsNot(/Чайові.*₴/);
  }, { tips: [['2026-10-31', 70]] });

  check('not saved: it is said, the sum stays, and trying again adds one', async (phone, box) => {
    await open(phone);
    await phone.line('down');
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/100 ₴ не збережено\. Немає звʼязку\. Спробуйте ще раз, двічі не додасться\./);
    await phone.type('130');
    await phone.press('Додати');
    await phone.reads(/130 ₴ не збережено/);
    assert.equal(await phone.page.$eval('.tip-input', input => input.value), '130');
    assert.deepEqual(await phone.part('.tip-of-day, .tip-month, .tip-bar div'), []);
    // It arrives, but she isn't told.
    await phone.line('lost');
    await phone.press('Додати');
    await until(() => box.saved().length, 'the entry');
    await phone.reads(/130 ₴ не збережено/);
    await phone.line('');
    await phone.press('Додати');
    await phone.reads(/Додано 130 ₴/);
    assert.deepEqual(box.saved(), ['12-25 130']);

    // The next one is another one.
    await phone.press('+ Чайові');
    await phone.press('50 ₴');
    await phone.reads(/Додано 50 ₴/);
    assert.deepEqual(box.saved(), ['12-25 130', '12-25 50']);
  });

  check('not saved, closed and opened again: still one entry', async (phone, box) => {
    await open(phone);
    await phone.line('lost');
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/не збережено/);
    // Nothing can tell her that it has arrived.
    await phone.line('down');
    await phone.press('Закрити');
    await phone.press('+ Чайові');
    await phone.line('');
    await phone.press('100 ₴');
    await phone.reads(/Додано 100 ₴/);
    assert.deepEqual(box.saved(), ['12-25 100']);

    // With a connection she sees it as soon as the sheet is closed, and the next one is new.
    await phone.line('lost');
    await phone.press('+ Чайові');
    await phone.press('200 ₴');
    await phone.reads(/не збережено/);
    await phone.press('Закрити');
    await phone.reads(/Чайові сьогодні 300 ₴/);
    await phone.line('');
    await phone.press('+ Чайові');
    await phone.press('200 ₴');
    await phone.reads(/Чайові сьогодні 500 ₴/);
    assert.deepEqual(box.saved(), ['12-25 100', '12-25 200', '12-25 200']);

    // Fixing, deleting and taking back.
    await phone.line('down');
    await phone.press('Скасувати');
    await phone.reads(/Не вдалося скасувати/);
    await phone.press('Чайові 100 ₴, змінити');
    await phone.press('Видалити');
    await phone.reads(/Не видалено\. Немає звʼязку/);
    await phone.press('50 ₴');
    await phone.reads(/50 ₴ не збережено/);
    await phone.press('Закрити');
    await phone.reads(/Чайові сьогодні 500 ₴/);
    assert.equal(box.saved().length, 3);
  });

  check('not saved and closed, then another sum: both stay', async (phone, box) => {
    await open(phone);
    await phone.line('lost');
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/не збережено/);
    await phone.line('down');
    await phone.press('Закрити');
    await phone.press('+ Чайові');
    await phone.line('');
    await phone.press('50 ₴');
    await phone.reads(/Чайові сьогодні 150 ₴/);
    assert.deepEqual(box.saved(), ['12-25 100', '12-25 50']);
  });

  check('an undo that ends after the next entry leaves the button of that one alone', async (phone, box) => {
    await open(phone);
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/Додано 100 ₴/);
    // The undo gets no answer until the next entry is there.
    await phone.page.evaluate(() => {
      const { fetch } = window;
      window.fetch = (url, options) => (url === '/api/tips/delete'
        ? new Promise((_, reject) => (window.fail = () => { window.fetch = fetch; reject(new TypeError('timeout')); }))
        : fetch(url, options));
    });
    await phone.press('Скасувати');
    await phone.press('+ Чайові');
    await phone.press('50 ₴');
    await phone.reads(/Додано 50 ₴ Скасувати/);
    await phone.page.evaluate(() => window.fail());
    await sleep(200);
    assert.deepEqual(await phone.part('.tip-bar'), ['Додано 50 ₴ Скасувати']);
    assert.deepEqual(box.saved(), ['12-25 100', '12-25 50']);
  });

  check('on the 1st, with no month before to open: the tip for yesterday can still be seen and fixed', async (phone, box) => {
    await open(phone);
    await phone.press('+ Чайові');
    await phone.press('Вчора');
    await phone.press('50 ₴');
    await phone.reads(/Чайові за вчора 50 ₴/);
    await phone.press('Чайові 50 ₴, змінити');
    await phone.press('100 ₴');
    await phone.reads(/Чайові за вчора 100 ₴/);
    assert.deepEqual(box.saved(), ['12-31 100']);
  }, { now: '2027-01-01T14:00:00Z', earnings: { readAt: '2027-01-01T13:00:00Z', rows: [row('2027-01-01', 300)] }, old: false });

  check('two phones: the other one comes at the next refresh, and its change stays', async (phone, box) => {
    await open(phone);
    await phone.press('Чайові 100 ₴, змінити');
    await box.other.post('/api/tips/fix', { id: 'tip-0000', pay: 170, was: 100 });
    await phone.press('200 ₴');
    await phone.reads(/Цю суму вже змінили на іншому телефоні/);
    await phone.reads(/Чайові сьогодні 170 ₴/);
    await phone.press('Чайові 170 ₴, змінити');
    await box.other.post('/api/tips/delete', { id: 'tip-0000', was: 170 });
    await phone.press('Видалити');
    await phone.reads(/Видалено 170 ₴/);
    await box.other.post('/api/tips', { id: 'tip-other', date: TODAY, pay: 33 });
    await phone.refresh();
    await phone.reads(/Чайові сьогодні 33 ₴/);
    assert.deepEqual(box.saved(), ['12-25 33']);
  }, { tips: [[TODAY, 100]] });

  check('a refresh while she types changes nothing under her hands, and is drawn afterwards', async (phone, box) => {
    await open(phone);
    await phone.page.evaluate(() => (window.before = document.querySelector('.dome')));
    await phone.press('+ Чайові');
    await phone.type('13');
    await box.other.post('/api/tips', { id: 'tip-other', date: TODAY, pay: 33 });
    fs.writeFileSync(box.data('earnings.json'), JSON.stringify({ ...EARNINGS, readAt: '2026-12-25T13:55:00Z', rows: [...EARNINGS.rows, row(TODAY, 100)] }));
    await phone.page.evaluate(async () => (await import('/earnings.js')).refreshEarnings());
    assert.deepEqual(await phone.page.evaluate(() => [document.querySelector('.tip-input').value, document.activeElement.className, window.before.isConnected]), ['13', 'tip-input', true]);
    await phone.page.keyboard.type('0');
    await phone.press('Закрити');
    await phone.reads(/2 500 ₴/);
    await phone.reads(/Чайові сьогодні 33 ₴/);
  });

  check('midnight while the choice is open does not move the entry', async (phone, box) => {
    await phone.clock('2026-12-25T21:59:00Z');
    await open(phone);
    await phone.press('+ Чайові');
    await phone.clock('2026-12-25T22:01:00Z');
    await phone.refresh();
    await phone.press('100 ₴');
    await phone.reads(/Додано 100 ₴ за вчора/);
    assert.deepEqual(box.saved(), ['12-25 100']);
    await phone.press('+ Чайові');
    await phone.press('50 ₴');
    await phone.reads(/Чайові сьогодні 50 ₴/);
    assert.deepEqual(box.saved(), ['12-25 100', '12-26 50']);
  });

  check('the first days of a month without pay: her tips alone, also those of yesterday', async (phone, box) => {
    await open(phone);
    await phone.reads(/Поки без сум/);
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/Чайові сьогодні 100 ₴/);
    await phone.press('+ Чайові');
    await phone.press('Вчора');
    await phone.press('50 ₴');
    await phone.reads(/Чайові за вчора 50 ₴/);
    assert.deepEqual(await phone.part('.hero .tip-line'), ['Чайові 150 ₴']);
    await phone.press('Чайові 50 ₴, змінити');
    await phone.press('Видалити');
    await phone.reads(/Видалено 50 ₴/);
    assert.deepEqual(box.saved(), ['01-02 100']);
  }, { now: '2027-01-02T14:00:00Z', earnings: { readAt: '2027-01-01T18:00:00Z', rows: DECEMBER } });

  check('the earnings cannot be read: her tips work, and the sums come by themselves', async (phone, box) => {
    fs.writeFileSync(box.data('earnings.json'), 'broken');
    await open(phone);
    await phone.reads(/Заробіток не завантажився/);
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/Чайові сьогодні 100 ₴/);
    assert.deepEqual(await phone.part('.hero .tip-line'), ['Чайові 100 ₴']);
    await phone.press('Спробувати знову');
    await phone.reads(/Заробіток не завантажився.*Чайові сьогодні 100 ₴/);
    fs.writeFileSync(box.data('earnings.json'), JSON.stringify(EARNINGS));
    await phone.refresh();
    await phone.reads(/Разом із чайовими 2 500 ₴/);
  });

  check('no earnings at all yet: the coin is there, and her tips behind it', async phone => {
    await open(phone);
    await phone.reads(/Поки без сум.*Перші суми зʼявляться/);
    await phone.readsNot(/Не вдалося|не завантаж/);
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.reads(/Чайові сьогодні 100 ₴/);
  }, { earnings: false });

  check('the tips cannot be read: a notice, no zero, no button; the earnings stay', async (phone, box) => {
    const good = fs.readFileSync(box.data('tips.json'), 'utf-8');
    fs.writeFileSync(box.data('tips.json'), 'broken');
    await open(phone);
    await phone.reads(/Чайові не завантажились Оновити/);
    await phone.reads(/2 400 ₴/);
    await phone.pickDay(18);
    await phone.readsNot(/\+ Чайові|Разом із чайовими|Чайові сьогодні/);
    await phone.press('Оновити');
    await sleep(300);
    await phone.reads(/Чайові не завантажились/);
    fs.writeFileSync(box.data('tips.json'), good);
    await phone.press('Оновити');
    await phone.reads(/Разом із чайовими 2 500 ₴/);
    await phone.readsNot(/не завантажились/);
    assert.equal(box.telegram.to('maksym').length, 1);

    // Broken again while the screen is open: what she knows stays, a new one is refused honestly.
    fs.writeFileSync(box.data('tips.json'), 'broken');
    await phone.refresh();
    await phone.press('+ Чайові');
    await phone.press('50 ₴');
    await phone.reads(/50 ₴ не збережено\. Сервер поки не може зберегти/);
    assert.equal(fs.readFileSync(box.data('tips.json'), 'utf-8'), 'broken');
  }, { tips: [[TODAY, 100]] });

  check('nothing can be read: the message as before', async phone => {
    await phone.line('down');
    await phone.press('Заробіток');
    await phone.reads(/Не вдалося завантажити/);
    await phone.line('');
    await phone.press('Спробувати знову');
    await phone.reads(/2 400 ₴/);
  });

  check('the sheet waits for the answer, and closing it from outside loses nothing', async (phone, box) => {
    await open(phone);
    await phone.line('slow');
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await until(() => box.saved().length, 'the entry');
    await phone.press('200 ₴');
    await phone.press('Закрити');
    await phone.page.keyboard.press('Escape');
    assert.equal(await phone.isOpen(), true);
    await phone.readsNot(/Додано/);
    // As a tapped notification does.
    await phone.page.evaluate(() => document.querySelector('dialog[open]').close());
    await phone.hasOpenSheet(false);
    await phone.page.evaluate(() => window.goOn());
    await phone.reads(/Чайові сьогодні 100 ₴/);
    assert.deepEqual(box.saved(), ['12-25 100']);
  });

  check('signed out meanwhile: the sign-in screen', async (phone, box) => {
    await open(phone);
    await box.other.post('/api/sign-out', { everywhere: true });
    await phone.press('+ Чайові');
    await phone.press('100 ₴');
    await phone.page.waitForSelector('#password');
    assert.equal(await phone.page.evaluate(() => localStorage.getItem('schedule')), null);
    assert.equal(await phone.isOpen(), false);
  });
});
