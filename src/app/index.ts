import path from 'path';
import dotenv from 'dotenv';
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

import { errorText, escapeHtml } from '../files';
import { Pusher } from './push';
import { createRoutes } from './routes';
import { createAppServer } from './server';
import { AppState } from './state';
import { Tips } from './tips';
import { Watcher } from './watcher';

const PORT = Number(process.env.APP_PORT) || 8790;
const APP_URL = (process.env.APP_URL || 'https://schedule.seacode.dev').replace(/\/$/, '');
const CHECK_EVERY_MS = 3000;

/** Technical alerts go to Maksym's test chat, or to the log. Never to the main chat. */
async function alert(text: string): Promise<void> {
  console.error('Alert:', text);
  const { TELEGRAM_BOT_TOKEN: token, TEST_TELEGRAM_CHAT_ID: chatId } = process.env;
  if (!token || !chatId) return;
  // Loaded only when needed: alerts are rare and the server is short of memory.
  const { default: TelegramBot } = await import('../telegram');
  // sendMessage logs its own errors.
  await new TelegramBot(token, chatId).sendMessage(`⚠️ ${escapeHtml(text)}`).catch(() => {});
}

const state = new AppState();
const pusher = new Pusher(state, APP_URL, alert);
const watcher = new Watcher(state, message => {
  console.log(`Notification: ${message.title}`);
  pusher.sendToAll(message).catch(error => console.error('Push failed:', errorText(error)));
});

setInterval(() => {
  try {
    watcher.tick();
  } catch (error) {
    console.error('Check failed:', errorText(error));
  }
}, CHECK_EVERY_MS);

createAppServer(createRoutes(state, pusher, new Tips(alert), () => watcher.schedule(), APP_URL)).listen(PORT, '127.0.0.1', () => {
  console.log(`Schedule app: http://127.0.0.1:${PORT}`);
});
