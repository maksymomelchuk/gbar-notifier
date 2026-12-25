// «Афіша»: the app icon opened up. A pink disc rises on G.Bar blue and says who is next.
import { h, icon, tag, headline, thenButton, bookingProps, wasText, elapsed } from '../kit.js';

export const flow = 'pages';

export function dayPage(day, view) {
  const head = headline(day, view);
  return h('div', { class: 'dome' },
    h('div', { class: `hero is-${head.kind}` },
      head.label && h('p', { class: 'label' }, head.label),
      head.big
        ? h('p', { class: 'big' }, head.big)
        : h('p', { class: `time${head.until ? ' span' : ''}` }, head.time, head.until && h('span', {}, `до ${head.until}`)),
      head.name && h('p', { class: 'name' }, head.name),
      head.sub && h('p', { class: 'sub' }, head.sub),
      thenButton(head, view)),
    day.bookings.length > 0 && h('ul', { class: 'list' }, day.bookings.map((b, i) => row(b, i, day, view))));
}

function row(booking, order, day, view) {
  const props = bookingProps(booking, day, view);
  const kind = booking.change?.kind;
  const note = wasText(booking, day.date) ?? booking.service;
  const el = h('li', props,
    h('div', { class: 'time' },
      h('b', {}, booking.start),
      booking.end && h('span', {}, booking.end)),
    h('div', { class: 'who' },
      h('strong', {}, booking.client),
      note && h('span', {}, note)),
    kind ? tag(kind) : props.class.includes('past') && icon('check'));
  el.style.setProperty('--order', order);
  if (props.class.includes('current')) el.style.setProperty('--elapsed', elapsed(view));
  return el;
}
