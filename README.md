# GBar Booking Notifier

Telegram notifications when bookings are created, changed, or cancelled in the GBar beauty studio dashboard, and a small schedule app for the phone.

**The app:** [docs/server.md](docs/server.md) explains how to set it up on the server and how to undo it.

## How it works

1. Logs into `pro.gbar.com.ua` automatically via Puppeteer (or uses a manual cookie)
2. Reads the bookings page of today and tomorrow every 5 minutes and of the next 6 days every 30 minutes, from 06:00 to midnight Kyiv time: about 670 requests a day. At night it asks for one page, at 03:00, to keep the session
3. Parses the HTML to extract booking data (date, time, client), and reads the services from each booking's details once a day
4. Compares with previous state to detect new/changed/cancelled bookings
5. Sends Telegram messages in Ukrainian with the changes
6. Sends a daily summary at 20:00 Kyiv time
7. Reads what she earned (services and products sold) soon after each finished visit and once after 20:00, and the months before once, for the app only; amounts never go to Telegram, the log or the widget
8. Keeps the tips she adds by hand in the app; they are only on the server, never in GBar, and never part of GBar's sums
9. Auto-refreshes session cookies when they expire

## Setup

### 1. Create a Telegram Bot

1. Open Telegram, search for **@BotFather**
2. Send `/newbot`, follow instructions
3. Copy the **bot token** (looks like `123456789:ABCdefGhIjKlmNoPqRsTuVwXyZ`)
4. Open the bot you just created and send it any message (e.g. "hello")
5. Get your **chat ID**: message **@userinfobot** — it replies with your ID

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` and fill in:

```
GBAR_LOGIN=your_gbar_login
GBAR_PASSWORD=your_gbar_password
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_CHAT_ID=your_chat_id
```

That's it — cookies are managed automatically via Puppeteer login.

### 3. Install & Build

```bash
pnpm install
pnpm run build
```

### 4. Test

```bash
pnpm test
```

**This logs in to the real GBar, and every login sends a message to the account owner.** For development use `pnpm test:app` instead: it runs the notifier and the app against stand-ins and never leaves your computer.

This will: connect to Telegram, auto-login to GBar, fetch bookings for the next 7 days, and print results.

### 5. Run

```bash
# Foreground
pnpm start

# With PM2 (recommended for VPS)
npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup     # auto-start on reboot
pm2 install pm2-logrotate
```

`ecosystem.config.js` stops restarting the app after 10 quick crashes, since every startup may log in to GBar.

## VPS / Linux deployment

Puppeteer needs a Chromium binary. On Ubuntu/Debian:

```bash
apt install chromium-browser
```

Then set in `.env`:

```
PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser
```

## Configuration

| Variable | Default | Description |
|---|---|---|
| GBAR_LOGIN | — | GBar login (phone or email) |
| GBAR_PASSWORD | — | GBar password |
| GBAR_COOKIE_STRING | — | Manual cookie (alternative to login/password) |
| TELEGRAM_BOT_TOKEN | required | Bot token from @BotFather |
| TELEGRAM_CHAT_ID | required | Your Telegram user/chat ID |
| TEST_TELEGRAM_CHAT_ID | — | Chat for technical alerts |
| TELEGRAM_BOOKINGS | on | `off` stops booking messages in the main chat |
| DAYS_AHEAD | 7 | Days ahead to monitor |
| GBAR_BASE_URL | https://pro.gbar.com.ua | Dashboard URL |
| PUPPETEER_EXECUTABLE_PATH | — | Path to Chromium binary (for VPS) |

The times of the checks are constants in `src/check-times.ts`.

## Tech stack

Node.js, TypeScript, Puppeteer, axios, cheerio, node-cron, web-push
