// The whole thing running against the fakes, to click through in a browser:
//   pnpm build && node test/support/play.js
// Prints the address and the password. Control: GET http://127.0.0.1:4792/<command>
// It is ten past twelve in Kyiv, and the bookings are those of the preview.
const fs = require('fs');
const http = require('http');
const { createBox } = require('./box');
const { kyivDate, kyivInstant, kyivTime, addDays } = require('../../dist/app/dates');
const { previewSchedule } = require('../../dist/app/preview-data');
const { previewEarnings } = require('../../dist/app/preview-earnings');

/** With `isMorning` nothing of today is finished or paid yet, see `finish`. */
async function startPlay({ port, paid = 5000, today = kyivDate(), isMorning = false } = {}) {
  let now = kyivInstant(today, '12:10');
  const box = await createBox({ now: now.toISOString() });
  const ids = new Map();
  const id = name => ids.get(name) ?? ids.set(name, String(ids.size + 1)).get(name);

  /** Fills the fake GBar with one of the preview's states, with a stable id for each client of a day. */
  const fill = (state, sameClient = {}) => {
    for (const { date, bookings } of previewSchedule(state, today, now, 0).days) {
      box.gbar.days[date] = bookings.filter(b => b.change?.kind !== 'cancelled').map(b => ({
        id: id(sameClient[b.id] ?? b.id), time: `${b.start} - ${b.end}`, client: b.client, service: b.service,
      }));
    }
  };
  fill('');
  // The preview's "changes" show this one without a mark, so it was like that before.
  box.gbar.days[today].at(-1).time = '17:30 - 19:00';

  /** The preview's made-up month, as rows of the fake GBar. */
  const { earnings, old } = previewEarnings('earn-evening', now);
  box.gbar.salary = [...Object.values(old.months).flat(), ...earnings.rows]
    .map(({ other, ...row }) => (other ? { ...row, label: other, rowClass: 'worker-balance-salary-fine' } : row.service ? row : { ...row, product: 'Туш' }));
  if (paid) box.gbar.salary.push({ date: addDays(today, -12), payout: true, pay: paid });
  if (isMorning) box.gbar.salary = box.gbar.salary.filter(row => row.date !== today);
  // The months before were settled.
  box.gbar.balanceBefore = -box.gbar.salary.filter(row => !row.payout && row.date < `${today.slice(0, 7)}-01`).reduce((sum, row) => sum + row.pay, 0);

  const notifier = await box.startNotifier();
  const env = port ? { APP_PORT: String(port) } : {};
  let app = await box.startApp(env);
  Object.assign(env, { APP_PORT: new URL(app.url).port });

  /** The next half hour, when all days are read. */
  const poll = async () => {
    const half = 30 * 60_000;
    now = new Date((Math.floor(now.getTime() / half) + 1) * half);
    return box.poll(notifier, now.toISOString());
  };
  const readEarningsAt = time => {
    now = kyivInstant(today, time);
    return box.poll(notifier, now.toISOString(), /Earnings updated|Could not read the earnings/);
  };
  const commands = {
    /** One new booking. */
    add() {
      box.gbar.days[addDays(today, 3)].push({ id: id('3-Злата Горова'), time: '16:00 - 17:30', client: 'Злата Горова' });
      return poll();
    },
    /** New, changed, moved to another day and cancelled at once. */
    change() {
      fill('changes', { '5-Анна Мирна': '1-Анна Мирна' });
      return poll();
    },
    names() {
      fill('names');
      return poll();
    },
    /** The poll of 20:00, which also reads the earnings. Later that evening it is a usual poll. */
    evening() {
      if (kyivTime(now) >= '20:00') return poll();
      return readEarningsAt('20:00');
    },
    /** One more check with nothing new; the first few read the old months. */
    poll,
    /** The next visit of today is over at this time, and these rows of the salary page come with it. */
    finish(time, ...rows) {
      const visit = box.gbar.days[today].find(b => !b.done);
      if (visit) visit.done = true;
      box.gbar.salary.push(...rows.map(row => ({ date: today, ...row })));
      return readEarningsAt(time);
    },
    idOf: name => id(name),
    now: () => now,
    subscribe: () => box.push.subscribe(),
    pushes: () => box.push.received,
    stopApp: () => app.stop(),
    async startApp() {
      app = await box.startApp(env);
    },
    changeFile() {
      const file = `${box.dir}/public/app.js`;
      fs.writeFileSync(file, `window.UPDATED = true;\n${fs.readFileSync(file)}`);
    },
    logs: () => ({ notifier: notifier.log, app: app.log, logins: box.gbar.logins }),
    quit: () => box.close(),
  };
  return { commands, today, url: `http://localhost:${env.APP_PORT}`, password: box.addPhone('iPhone') };
}

module.exports = { startPlay };

if (require.main === module) {
  startPlay({ port: process.env.APP_PORT || 4791 }).then(({ commands, url, password }) => {
    http.createServer(async (req, res) => {
      const result = await commands[req.url.slice(1)]?.();
      res.end(JSON.stringify(result ?? null));
      if (req.url === '/quit') process.exit();
    }).listen(4792, '127.0.0.1');
    console.log(JSON.stringify({ url, password }));
  });
}
