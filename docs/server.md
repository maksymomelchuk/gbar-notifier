# Setting up the schedule app on the server

The app (`gbar-app`) runs next to the notifier (`gbar-notifier`) in `/root/gbar-notifier`. It never logs in to GBar. It listens on `127.0.0.1:8790` only; the Cloudflare Tunnel is the only way in.

## Memory

Already done: the container has 1024 MB, because a build, the notifier and the app together may need more than 512 MB. To undo it, on the Proxmox host: `pct set 107 --memory 512`.

## 1. Merge

Before the merge, check two things:

- The notifier's log shows the title of the bookings page. It must contain "Записи до мене", otherwise the new version reads no day at all: `grep -h "Page title" ~/.pm2/logs/gbar-notifier-out*.log | tail -3`
- `TEST_TELEGRAM_CHAT_ID` is set in `.env`. Without it, technical alerts go to the main chat.

For this first deploy, turn off the `gbar-notifier-deploy` line in `crontab -e`, merge, run `./deploy.sh` once by hand and turn the line on again. The old script has no lock, so cron could start a second build while the first one is still running.

`deploy.sh` pulls `main` and restarts the notifier once. That is one GBar login. From then on the session is kept in `data/session.json`, so a restart needs no login while the session is valid.

If `deploy.log` does not end with `deployed <commit>` after a few minutes, this first deploy has failed. It ran with the old script, which never tries again, and the old notifier keeps running. The new `deploy.sh` is already there and tries once more by itself if the app was not built (`dist/app/index.js` is missing), then every 15 minutes. If that doesn't help, or to do it at once, by hand:

```bash
cd /root/gbar-notifier
pnpm install --frozen-lockfile && pnpm build && pm2 restart gbar-notifier && git rev-parse HEAD > .git/deployed-commit
```

Later deploys: a failed build is tried again after 15 minutes, or at once when something new is pushed.

When `deploy.log` ends with `deployed <commit>`, check:

```bash
cd /root/gbar-notifier
tail -5 deploy.log
pm2 logs gbar-notifier --lines 40 --nostream
ls -l data                    # schedule.json has appeared
```

Maksym's test chat gets one message, "Перевірка сторінки GBar", with the column titles and one masked row. It is sent once per server. The line "Днів без таблиці" is information only: a bookings page without a table counts as a day without bookings.

When GBar is read (Kyiv time; all the times are in `src/check-times.ts`):

| When | What | Requests a day |
|---|---|---|
| 06:00 to 23:55, every 5 minutes | today and tomorrow | 432 |
| 06:00 to 23:30, at :00 and :30 | the other 6 days, in the same check | 216 |
| 03:00 | one page, only to keep the session | 1 |
| after a check | services, about one for each booking; the earnings once after each finished visit and once in the evening | about 25 |

That is about 675 a day. It was about 2,330 when every check read all 8 days around the clock.

- A start reads all days at once. The check of 20:00 is also the one for the evening summary.
- A day that could not be read, or is suddenly empty, is read again 5 minutes later. If a known booking is gone from today or tomorrow, the same check reads the other days too: it may have been moved there, and that is not a cancellation.
- From 00:00 to 06:00 there are no checks, no logins and no notifications. What changes in GBar meanwhile is announced at 06:00. A start at night reads one page to test the connection and then waits for 06:00.
- GBar forgets a session 6 hours after the last request, and a new login sends a message to the account owner. The page at 03:00 prevents that. If it fails, there is one more attempt at 03:30. It never logs in and never alerts: `pm2 logs gbar-notifier | grep Night`.
- "GBar не відповідає" appears in the app when today or tomorrow has not been read for 30 minutes, or another day for an hour and a half. The night doesn't count: after it the time starts again at 06:00. The settings in the app show when both groups were last read.

How a page is judged: the title must contain "Записи до мене" and the page must be complete, otherwise that day counts as not read and keeps its last known bookings. When one day loses two or more bookings at once, or the whole week goes empty, it is announced only after a second check, about 5 minutes later.

After 5 failed checks in a row Maksym's test chat gets "Помилка скрапера" with the reason, then at most one more every 6 hours, and "GBar знову читається" when it is over. If it says the page title is different, open the bookings list in GBar. If the list works there, GBar has renamed the page: change `BOOKINGS_TITLE` in `src/scraper.ts`.

The service of each booking comes from its details in GBar (`/issue/details/<id>`), at most 5 bookings per check with a pause between them: once for a new or changed booking, then once a day. After a failure this pauses for an hour. It never logs in and never sends an alert; `pm2 logs gbar-notifier | grep "service of booking"` shows the reason.

What she earned comes from the "Зарплата" page (`/worker-schedule-salary`): one request, for this month and the previous one, after a check in which a visit of today is newly finished, and always one after the 20:00 check, which also catches corrections. There is one soon after the start if there is no `data/earnings.json` yet. A finished visit is one whose row in the bookings page has the class `visit-completed`. If its pay is not there yet, or the reading fails, the next checks try again, at most 4 times, and then the next visit or the evening brings it. If new pay comes while several visits are waiting for theirs, the next check reads once more, because it may be the pay of only one. These failures are only in the log. If GBar renames the class, only the evening reading is left. After a failure in the evening it tries again about every 30 minutes, three attempts an evening in all, then the next day. It never logs in. The numbers are kept only if the rows add up to GBar's own "Нараховано". If they don't, the app keeps the last good ones and the test chat gets one message, "Заробіток не оновлено", without amounts: look at the page in GBar and at `parseSalary` in `src/salary-page.ts`. Every row counts except payouts ("Выплата"), deductions with their minus; a new kind of row is shown with GBar's own words until it is added to `OTHER_LABELS` there. A new service category is not an error, it only shows up after the service name until it is added to `CATEGORIES` there. What is still to be paid ("Залишок") and the payouts come from the same page. If GBar's figure can't be read, or the payouts don't add up to "Виплачено", only that part is missing in the app, and the log says so. `pm2 logs gbar-notifier | grep -i earnings` shows how it went.

Her tips («Чайові») have nothing to do with GBar: she adds them in the app, `gbar-app` keeps them in `data/tips.json`, and the phones ask for them once a minute while the earnings are open. The app shows them beside GBar's sums and never adds them to «Нараховано» or «Залишилось виплатити». «Усі місяці» shows only GBar's sums. The ₴ button is there even before GBar has given any pay.

The months before the previous one don't change any more, so each is read once. After a check with nothing else to read, the notifier asks for one calendar year with missing months, the newest first, and stops at a year without any pay. The first time that takes about five checks; after some weeks off it catches up in the same way. A month that leaves the evening reading is kept as it was last read. A year is saved only if its rows add up to "Нараховано". Otherwise it gets three attempts a day and one message, "Заробіток за 2025 рік не прочитано", while the other years are still read.

## 2. Start the app

The first start is by hand. Later deploys restart it by themselves, and restart the notifier only if its own files changed.

```bash
cd /root/gbar-notifier
pm2 start ecosystem.config.js --only gbar-app
pm2 save
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8790/              # 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8790/api/schedule  # 401
```

## 3. Cloudflare Tunnel

`seacode.dev` must already be in the Cloudflare account. Install `cloudflared` from Cloudflare's own package source:

```bash
mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
  > /etc/apt/sources.list.d/cloudflared.list
apt-get update && apt-get install -y cloudflared
```

Log in. The command prints a link: Maksym opens it on his phone, chooses `seacode.dev` and taps Authorize.

```bash
cloudflared tunnel login
cloudflared tunnel create schedule        # prints the tunnel ID
cloudflared tunnel route dns schedule schedule.seacode.dev
```

Write `/etc/cloudflared/config.yml`, with the tunnel ID in both places:

```yaml
tunnel: TUNNEL_ID
credentials-file: /etc/cloudflared/TUNNEL_ID.json
ingress:
  - hostname: schedule.seacode.dev
    service: http://127.0.0.1:8790
  - service: http_status:404
```

```bash
mkdir -p /etc/cloudflared
cp /root/.cloudflared/TUNNEL_ID.json /etc/cloudflared/
chmod 600 /etc/cloudflared/TUNNEL_ID.json
cloudflared --config /etc/cloudflared/config.yml tunnel ingress validate
cloudflared --config /etc/cloudflared/config.yml service install
systemctl status cloudflared --no-pager
curl -s -o /dev/null -w '%{http_code}\n' https://schedule.seacode.dev/             # 200
curl -s -o /dev/null -w '%{http_code}\n' https://schedule.seacode.dev/api/schedule # 401
```

`/root/.cloudflared/cert.pem` can manage the whole domain. The running tunnel doesn't need it, so remove it: `rm /root/.cloudflared/cert.pem`. Undoing the DNS record later is then done in the Cloudflare dashboard.

In the dashboard, leave Rocket Loader and other features that rewrite pages off for this hostname: they would break the app.

## 4. A password for each phone

```bash
cd /root/gbar-notifier
pnpm phone add "iPhone"       # prints the password once
pnpm phone list
pnpm phone remove "iPhone"    # signs that phone out and ends its password
```

Adding the same name again replaces the password. Send the password to the phone in a private message and delete the message after signing in.

## 5. On the iPhone (iOS 16.4 or newer)

1. Open `https://schedule.seacode.dev` in Safari and follow the guide on the screen.
2. Open "Розклад" from the Home Screen icon, paste the password, turn on notifications.
3. Settings, "Перевірити": a test notification must arrive.
4. Widget, optional: install Scriptable, then Settings, "Копіювати", paste into a new script, add a small or medium Scriptable widget and choose the script. iOS refreshes a widget when it wants, usually every 15 minutes or more, so it may follow a change between light and dark late.

Two things are kept on the phone only: light or dark (Settings, "Тема") and the changes hidden with ×. The picture at the launch of the app is always light and the widget follows the iPhone, whatever is chosen in the app.

## 6. After about a week: stop her Telegram messages

Add `TELEGRAM_BOOKINGS=off` to `.env`, then `pm2 restart gbar-notifier`. Alerts still go to `TEST_TELEGRAM_CHAT_ID`. To turn the messages back on, remove the line and restart.

## Settings in `.env`

| Variable | Default | Meaning |
|---|---|---|
| TELEGRAM_BOOKINGS | on | `off` stops booking messages and the summary in the main chat |
| APP_PORT | 8790 | Port of the app on 127.0.0.1 |
| APP_URL | https://schedule.seacode.dev | Public address, used by the widget and the push service |

## Files in `data/` (never in git)

`schedule.json` is what the app shows. `app.json` holds sessions, push subscriptions and keys. `phones.json` holds password hashes. `session.json` is the GBar session. `services.json` holds the service of each booking; if it is lost, it is read again. `earnings.json` holds her pay by day and service, without clients; if it is lost, it is read again after the next visit, in the evening, or soon after a restart of the notifier. `finished-visits.json` holds the booking numbers of today's visits that were already looked up there. `earnings-months.json` holds the same for the months before; if it is lost, they are read again within half an hour. To read one old month again, delete it from that file and restart the notifier. `bookings.json` and `watched-dates.json` are the notifier's memory.

`tips.json` holds the tips she types in, with the deleted ones marked `deletedAt`. **They exist nowhere else.** No file means no tips yet. If the file can't be read, the app leaves it alone and says in the app that the tips could not be loaded, while the earnings stay. A screen that was already open keeps the tips it has read and says of every new one that it was not saved. Maksym's test chat gets one message, "Файл чайових data/tips.json не читається", without sums, and one more only after a restart of the app or if it breaks again. The reason is in `pm2 logs gbar-app | grep -i tips`. `tips-copies/` holds the last 30 copies of it, one for each day with a change, made before the first change of that day.

If `app.json` is lost, every phone has to sign in and turn on notifications again, and the widget script has to be copied again.

## Bring back the tips

`tips-2026-12-25.json` is how the tips were before the first change on 25 December. What she typed in from then on is not in it, so take the newest copy that is good. Stop the app meanwhile, or a tip she adds between two of these steps is lost; the notifier keeps running:

```bash
cd /root/gbar-notifier
pm2 stop gbar-app
ls -l data/tips.json data/tips-copies
cp -p data/tips.json data/tips-before-repair.json      # skip it if the file is missing
cp -p data/tips-copies/tips-2026-12-25.json data/tips.json.new
mv -f data/tips.json.new data/tips.json
pm2 start gbar-app
```

An open app shows them at its next refresh. Entries that are only in `tips-before-repair.json` can still be read there and added by hand. Then delete that file.

## Undo

Only the app, the notifier keeps working:

```bash
pm2 delete gbar-app && pm2 save
systemctl disable --now cloudflared
cloudflared service uninstall
rm data/app.json data/phones.json
```

Then delete the tunnel `schedule` and the DNS record `schedule` in the Cloudflare dashboard.

Everything: also revert the merge on `main`. `deploy.sh` then brings back the old notifier with one restart and one GBar login. It reads the same `data/bookings.json`, so nothing is announced twice.
