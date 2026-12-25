// One day: a pink disc rises on G.Bar blue, says who is next, and carries the bookings.
import { h, icon, tag, headline, thenButton, timing, wasText, elapsed } from './kit.js';

export function dayPage(day, view, foot) {
  const head = headline(day, view);
  return h('div', { class: 'dome' },
    h('div', { class: `hero${head.isLast ? ' is-last' : ''}` },
      head.label && h('p', { class: 'label' }, head.label),
      head.big
        ? h('p', { class: 'big' }, head.big)
        : h('p', { class: 'time' }, head.time, head.until && h('span', {}, `до ${head.until}`)),
      head.name && h('p', { class: 'name' }, head.name),
      head.service && h('p', { class: 'service' }, head.service),
      head.sub && h('p', { class: 'sub' }, head.sub),
      thenButton(head, view)),
    day.bookings.length > 0 && h('ul', { class: 'list' }, day.bookings.map((b, i) => row(b, i, day, view))),
    foot);
}

function row(booking, order, day, view) {
  const kind = booking.change?.kind;
  const when = day.date === view.today && kind !== 'cancelled' ? timing(booking, view) : '';
  const was = wasText(booking, day.date);
  const mark = kind ? tag(kind) : when === 'past' && icon('check');
  // Beside the name only, so that a long service gets the whole width.
  const besideName = kind && booking.service;
  const el = h('li', {
    class: ['booking', kind, when, view.arrived(booking, day.date) && 'arrived'].filter(Boolean).join(' '),
    'data-booking': booking.id,
  },
    h('div', { class: 'time' },
      h('b', {}, booking.start),
      booking.end && h('span', {}, booking.end)),
    h('div', { class: 'who' },
      besideName && mark,
      h('strong', {}, booking.client),
      booking.service && h('small', {}, booking.service),
      was && h('small', {}, was)),
    !besideName && mark);
  el.style.setProperty('--order', order);
  if (when === 'current') el.style.setProperty('--elapsed', elapsed(booking, view.time));
  return el;
}
