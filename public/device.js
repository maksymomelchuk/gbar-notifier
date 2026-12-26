// Everything the app does with the phone and the server besides showing the schedule.

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res;
}

// ---------- notifications ----------

const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const toBase64Url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

async function subscribe() {
  const { publicKey } = await (await api('GET', '/api/push')).json();
  const { pushManager } = await navigator.serviceWorker.ready;
  const create = () => pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  let subscription = await pushManager.getSubscription();
  const key = subscription?.options?.applicationServerKey;
  // Subscribed with keys the server no longer has.
  if (key && toBase64Url(key) !== publicKey) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await create();
  const { expired } = await (await api('POST', '/api/push', { subscription })).json();
  if (!expired) return;
  // Apple dropped it, but the phone still has it.
  await subscription.unsubscribe();
  subscription = await create();
  await api('POST', '/api/push', { subscription });
}

/** iOS doesn't say when a subscription is lost, so it is renewed at every opening. Returns whether push works. */
export async function repairSubscription() {
  if (!canPush || Notification.permission !== 'granted') return false;
  try {
    await subscribe();
    return true;
  } catch (error) {
    console.warn('Subscription not renewed:', error.message);
    // Most likely no connection: an existing subscription still works.
    return isSubscribed();
  }
}

/** What the phone itself says, without asking the server. */
async function isSubscribed() {
  if (!canPush || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.getRegistration();
  return Boolean(await registration?.pushManager.getSubscription());
}

/** Must be called from a tap. */
export async function enableNotifications() {
  if (!canPush) return 'failed';
  if (await Notification.requestPermission() !== 'granted') return 'denied';
  return await repairSubscription() ? 'on' : 'failed';
}

export const sendTest = () => api('POST', '/api/push/test');

// ---------- sign-out and widget ----------

export const signOut = () => api('POST', '/api/sign-out');
export const signOutEverywhere = () => api('POST', '/api/sign-out', { everywhere: true });
export const replaceWidgetKey = () => api('POST', '/api/widget-key');

export async function copyWidgetScript() {
  // Safari allows copying only right at the tap, so it gets a promise instead of the text.
  const script = api('GET', '/api/widget-script').then(async res => new Blob([await res.text()], { type: 'text/plain' }));
  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': script })]);
}

// ---------- start ----------

/** "/#day=2026-01-31&booking=12" -> ['2026-01-31', '12'] */
export function targetOf(url) {
  const params = new URLSearchParams(new URL(url, location.href).hash.slice(1));
  return params.has('day') ? [params.get('day'), params.get('booking') ?? ''] : undefined;
}

export async function start({ refresh, openBooking, onSubscription }) {
  if (!('serviceWorker' in navigator)) return;
  // The address keeps the target for a moment, in case an app update reloads the page.
  if (location.hash) setTimeout(() => history.replaceState(null, '', '/'), 10_000);

  navigator.serviceWorker.addEventListener('message', ({ data }) => {
    const target = data.type === 'open' && targetOf(data.url);
    if (target) openBooking(...target);
    else refresh();
  });

  // A new version has taken over: show it, unless a password or a sum is being typed.
  let controlled = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (controlled && !document.querySelector('input')?.value && !document.querySelector('dialog[open]')) location.reload();
    controlled = true;
  });

  onSubscription(await isSubscribed());
  const registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    registration.update().catch(() => {});
    onSubscription(await repairSubscription());
  });
  onSubscription(await repairSubscription());
}
