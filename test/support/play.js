// The whole thing running against the fakes, to click through in a browser:
//   pnpm build && node test/support/play.js
// Prints the address and the password. Control: GET http://127.0.0.1:<control>/<command>
const http = require('http');
const { createBox } = require('./box');
const { kyivDate, addDays } = require('../../dist/app/dates');

(async () => {
  const box = await createBox({ now: new Date().toISOString() });
  const today = kyivDate();
  const tomorrow = addDays(today, 1);
  const booking = (id, time, client) => ({ id, time, client, service: 'Манікюр з покриттям' });
  box.gbar.days = {
    [today]: [booking('1', '10:00 - 11:30', 'Марія Левчук'), booking('2', '13:00 - 14:00', 'Оксана Гайова')],
    [tomorrow]: [booking('3', '12:00 - 13:30', 'Юлія Стеценко')],
    [addDays(today, 3)]: [booking('4', '11:00 - 12:30', 'Вікторія Дубова')],
  };
  const notifier = await box.startNotifier({ POLL_INTERVAL_MINUTES: '1' });
  let app = await box.startApp({ APP_PORT: process.env.APP_PORT || '4791' });
  const nextPoll = () => box.poll(notifier, new Date(Math.ceil((Date.now() + 61_000) / 60_000) * 60_000).toISOString());

  const commands = {
    async change() {
      box.gbar.days[addDays(today, 3)].push(booking('9', '15:00 - 16:30', 'Злата Горова'));
      box.gbar.days[today][1] = booking('2', '13:30 - 14:30', 'Оксана Гайова');
      return nextPoll();
    },
    subscribe: () => box.push.subscribe(),
    pushes: () => box.push.received,
    stopApp: () => app.stop(),
    async startApp() {
      app = await box.startApp({ APP_PORT: process.env.APP_PORT || '4791' });
    },
    changeFile() {
      const file = `${box.dir}/public/app.js`;
      const fs = require('fs');
      fs.writeFileSync(file, `window.UPDATED = true;\n${fs.readFileSync(file)}`);
    },
    logs: () => ({ notifier: notifier.log, app: app.log, logins: box.gbar.logins }),
    async quit() {
      await box.close();
      setTimeout(() => process.exit(), 100);
    },
  };
  http.createServer(async (req, res) => {
    const result = await commands[req.url.slice(1)]?.();
    res.end(JSON.stringify(result ?? null));
  }).listen(4792, '127.0.0.1');
  console.log(JSON.stringify({ url: `http://localhost:${process.env.APP_PORT || 4791}`, password: box.addPhone('iPhone'), pids: [notifier.pid, app.pid] }));
})();
