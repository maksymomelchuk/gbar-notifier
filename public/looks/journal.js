// «Журнал»: names set like magazine headlines; changes are corrected with an editor's blue pencil.
import { h, tag, active, capital, countLabel, dayAndMonth, duration, headline, thenButton, bookingProps, minutes, elapsed } from '../kit.js';

export const flow = 'pages';

export function dayPage(day, view) {
  const head = headline(day, view);
  const quietDay = head.kind === 'free' || head.kind === 'done';
  return [
    quietDay && h('div', { class: 'rest' }, h('p', {}, head.big), thenButton(head, view)),
    head.kind === 'span' && h('p', { class: 'intro' },
      `${capital(countLabel(active(day).length))}, ${head.until ? `з ${head.time} до ${head.until}` : `перший о ${head.time}`}`),
    day.bookings.length > 0 && h('ul', {}, day.bookings.map((b, i) => entry(b, i, day, view))),
  ];
}

function entry(booking, order, day, view) {
  const props = bookingProps(booking, day, view);
  const { change } = booking;
  const isNext = props.class.includes('next');
  const isCurrent = props.class.includes('current');
  if (isNext) props.class += ' focus';

  const was = change?.was;
  const moved = was && was.date === day.date;
  const el = h('li', props,
    h('div', { class: 'time' },
      moved && h('s', { 'aria-label': `було о ${was.start}` }, was.start),
      h('b', {}, booking.start),
      booking.end && h('span', {}, `– ${booking.end}`),
      isNext && h('em', {}, `через ${duration(view.focus.next.wait)}`),
      isCurrent && h('em', {}, `зараз, ще ${duration(view.focus.current.to - minutes(view.time))}`),
      change && !isNext && !isCurrent && tag(change.kind)),
    h('strong', {}, h('span', {}, booking.client)),
    was && !moved && h('span', { class: 'note' }, `перенесено, було ${dayAndMonth(was.date)} о ${was.start}`),
    booking.service && h('span', { class: 'note' }, booking.service),
    change && (isNext || isCurrent) && tag(change.kind));

  // The longest word decides how large the next client's name can be.
  const longest = Math.max(...booking.client.split(/[\s-]/).map(word => word.length));
  el.style.setProperty('--letters', Math.max(longest, 6));
  el.style.setProperty('--order', order);
  if (isCurrent) el.style.setProperty('--elapsed', elapsed(view));
  return el;
}
