import { setTimeout as wait } from 'timers/promises';
import webpush, { WebPushError } from 'web-push';
import { errorText } from '../files';
import { Message } from './messages';
import { AppState, Session } from './state';

type PushResult = 'sent' | 'expired' | 'failed' | 'none';

const RETRY_AFTER_MS = [5_000, 30_000, 120_000];

export class Pusher {
  private failing = new Set<string>();

  constructor(
    private state: AppState,
    private appUrl: string,
    private alert: (text: string) => void
  ) {}

  async sendToAll(message: Message): Promise<void> {
    const sessions = this.state.sessions().filter(session => session.subscription);
    if (!sessions.length && !this.state.data.noPhonesAlerted) {
      this.state.data.noPhonesAlerted = true;
      this.state.save();
      this.alert('Жоден телефон не отримує сповіщення з розкладом.');
    }
    await Promise.all(sessions.map(async session => {
      for (const delay of [0, ...RETRY_AFTER_MS]) {
        await wait(delay);
        if ((await this.send(session, message)) !== 'failed') return;
      }
      if (this.failing.has(session.tokenHash)) return;
      this.failing.add(session.tokenHash);
      this.alert(`Не вдається надіслати сповіщення на телефон «${this.state.phoneName(session)}».`);
    }));
  }

  async send(session: Session, message: Message): Promise<PushResult> {
    const { subscription } = session;
    if (!subscription) return 'none';
    try {
      await webpush.sendNotification(subscription, JSON.stringify(message), {
        vapidDetails: { subject: this.appUrl, ...this.state.data.vapid },
        TTL: 12 * 60 * 60,
        urgency: 'high',
        timeout: 10_000,
      });
      this.failing.delete(session.tokenHash);
      return 'sent';
    } catch (error) {
      const status = error instanceof WebPushError ? error.statusCode : undefined;
      if (status !== 404 && status !== 410) {
        console.error('Push failed:', status ?? '', errorText(error));
        return 'failed';
      }
      // The phone may have subscribed again while this was on its way.
      if (session.subscription === subscription) {
        this.state.dropSubscription(session);
        this.alert(
          `Телефон «${this.state.phoneName(session)}» більше не отримує сповіщення. ` +
          'Щоб відновити, відкрийте на ньому застосунок.'
        );
      }
      return 'expired';
    }
  }
}
