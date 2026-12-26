// Her tips on the phone: reads and changes them on the server. No drawing here, and nothing is saved on the phone:
// a change counts only when the server says so, and a failed one is told to the caller, never tried again behind her back.
//
// Every call answers { ok: true } or { ok: false, reason }:
//   'offline'     no answer. The change may have arrived all the same; doing the same again is safe
//   'not-saved'   the server can't read or write the tips now
//   'refused'     a sum or a day the server doesn't take
//   'changed'     another phone has changed this entry; `list()` already has what is there now
//   'gone'        another phone has deleted it; `list()` no longer has it
//   'signed-out'

const REASONS = { 400: 'refused', 401: 'signed-out', 403: 'refused', 409: 'changed', 410: 'gone' };
/** Another phone was faster; trying again would make no sense. */
const FINAL = ['changed', 'gone'];
const TIMEOUT_MS = 8000;

/** Answers { status, json }; throws without an answer. */
export async function askServer(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body && { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { status: res.status, json: await res.json().catch(() => undefined) };
}

/** Not randomUUID: the preview on a phone has no https, and there it is missing. */
const newTipId = () => [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');

const same = (a, b) => a.date === b.date && a.pay === b.pay;

export function createTips(ask = askServer) {
  const known = new Map();
  /** Months whose tips have been read. In any other one "no tips" would be a guess. */
  const readMonths = new Set();
  /** What this phone has sent under an id, to know its own entry again after a lost answer. */
  const sent = new Map();
  /** Entries that may have been saved although no answer came, with the dates to look at: id → dates, until a reading shows what the server has. */
  const unsure = new Map();
  /** The unsure ones at the moment a new id was given out: what she did not see on the page then. */
  const unseen = new Map();
  /** An id given out, and the unsure entry that turned out to be meant. */
  const meant = new Map();
  /** Grows when a change begins and when it ends: a reading that overlaps with one may lack it. */
  let changes = 0;
  /** Which reading of a month was asked for last among those that have arrived: an older one brings nothing new. */
  let readings = 0;
  const newest = new Map();
  /** Takes the last change back. */
  let takeBack;

  async function call(method, path, body) {
    try {
      const { status, json } = await ask(method, path, body);
      if (status === 200 && json) return { ok: true, json };
      return { ok: false, reason: REASONS[status] ?? 'not-saved', json };
    } catch {
      return { ok: false, reason: 'offline' };
    }
  }

  async function change(path, tip, body) {
    changes++;
    const { ok, reason, json } = await call('POST', path, { id: tip.id, ...body });
    changes++;
    if (json?.tip) known.set(tip.id, json.tip);
    if (reason === 'gone') known.delete(tip.id);
    return ok ? { ok, tip: json.tip } : { ok, reason };
  }
  const sendFix = (tip, pay, date) => change('/api/tips/fix', tip, { pay, was: tip.pay, date });
  async function sendDelete(tip) {
    const result = await change('/api/tips/delete', tip, { was: tip.pay });
    if (result.ok) known.delete(tip.id);
    return result.ok ? { ok: true } : result;
  }
  const sendRestore = tip => change('/api/tips/restore', tip);

  /** Remembers how to take a change back, once it is really saved. */
  function done(result, back) {
    if (result.ok) takeBack = back;
    return result;
  }

  return {
    /** All that is known, in the order of adding within what was read together: [{ id, date, pay }]. */
    list: () => [...known.values()],
    hasRead: month => readMonths.has(month),
    /** For the next entry. */
    newId() {
      const id = newTipId();
      unseen.set(id, [...unsure.keys()]);
      return id;
    },
    /** Whether the server may have an entry that is not in `list()`. */
    isUnsure: () => unsure.size > 0,

    /** This month and the previous one, or an older `month` ("2026-10"). For the first opening and for every refresh. */
    async read(month) {
      for (;;) {
        const before = changes;
        const reading = ++readings;
        const { ok, reason, json } = await call('GET', `/api/tips${month ? `?month=${month}` : ''}`);
        if (!ok) return { ok, reason };
        if (changes !== before) continue;
        if (reading < newest.get(month)) return { ok };
        newest.set(month, reading);
        for (const { id, date } of known.values()) if (date >= json.from && date <= json.to) known.delete(id);
        for (const tip of json.tips) known.set(tip.id, tip);
        for (const end of [json.from, json.to]) readMonths.add(end.slice(0, 7));
        for (const [id, dates] of unsure) {
          const unread = dates.filter(date => date < json.from || date > json.to);
          if (unread.length && !known.has(id)) unsure.set(id, unread);
          else unsure.delete(id);
        }
        return { ok };
      }
    },

    /**
     * `tip` is { id, date, pay } with an id from newId(). After a failure call it again with the same id, also if she
     * has corrected the sum or the day meanwhile: then the entry that may have been saved is corrected, and there is still one.
     * Under a new id the same sum on the same day is a new try too, and anything else is another entry beside it.
     */
    async add(tip) {
      const tried = !sent.has(tip.id) && unseen.get(tip.id)?.find(id => sent.get(id)?.some(old => same(old, tip)));
      if (tried) meant.set(tip.id, tried);
      tip = { ...tip, id: meant.get(tip.id) ?? tip.id };
      const earlier = sent.get(tip.id) ?? [];
      sent.set(tip.id, [...earlier, tip]);
      let result = await change('/api/tips', tip, { date: tip.date, pay: tip.pay });
      const there = known.get(tip.id);
      if (result.reason === 'changed' && earlier.some(old => same(old, there))) {
        result = await sendFix(there, tip.pay, tip.date);
      }
      if (result.ok) sent.delete(tip.id);
      if (result.ok || FINAL.includes(result.reason)) unsure.delete(tip.id);
      else unsure.set(tip.id, [...earlier, tip].map(({ date }) => date));
      return done(result, () => sendDelete(result.tip));
    },

    /** `tip` as it was shown to her, so that a newer change from another phone is noticed. */
    async fix(tip, pay) {
      return done(await sendFix(tip, pay), () => sendFix({ ...tip, pay }, tip.pay));
    },

    async remove(tip) {
      return done(await sendDelete(tip), () => sendRestore(tip));
    },

    /** Takes back the last change made here, once. After a failure it can be asked for again. */
    async undo() {
      const back = takeBack;
      if (!back) return { ok: false, reason: 'gone' };
      const result = await back();
      if (result.ok && takeBack === back) takeBack = undefined;
      return result;
    },
  };
}
