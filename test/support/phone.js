const { until, sleep } = require('./box');

/** A phone of its own, signed in, with the clock of the box. */
async function openPhone(box, browser, now) {
  const page = await (await browser.createBrowserContext()).newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({ width: 393, height: 852, hasTouch: true, isMobile: true });
  await page.evaluateOnNewDocument(now => {
    const { Date: RealDate } = window;
    let offset = Date.parse(now) - RealDate.now();
    window.setClock = iso => (offset = Date.parse(iso) - RealDate.now());
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
      static now() { return RealDate.now() + offset; }
    };
  }, now);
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

module.exports = { openPhone };
