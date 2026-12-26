// The changes she has hidden with ×, by their numbers. Only this phone knows them.
const KEY = 'hidden-changes';

export const hiddenChanges = () => new Set(JSON.parse(localStorage.getItem(KEY)));

const save = numbers => localStorage.setItem(KEY, JSON.stringify([...numbers]));

export const hideChange = seq => save(hiddenChanges().add(seq));

/** Forgets the numbers that the server no longer sends. */
export function forgetOldChanges({ days }) {
  const hidden = hiddenChanges();
  if (!hidden.size) return;
  const current = new Set(days.flatMap(day => day.bookings.map(b => b.change?.seq)));
  save([...hidden].filter(seq => current.has(seq)));
}
