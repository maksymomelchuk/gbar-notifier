// Pictures of the Home Screen widgets. Only what Scriptable can draw: text in fonts that iOS has,
// rounded shapes, linear gradients and images. No web font, no blur, no animation.
import { h, active, countLabel, duration, kyiv, headline } from '/kit.js';
import { buildView } from '/schedule.js';

const { look, state, at } = window.PREVIEW;
document.documentElement.dataset.look = look;

const schedule = await (await fetch(`/api/schedule?${new URLSearchParams({ state, at })}`)).json();
const view = buildView(schedule, false, new Date(schedule.now));
const [today] = view.days;
const head = headline(today, view);
const { next } = view.focus;
const updated = kyiv(view.updatedAt).time;
const rest = next ? active(today).filter(b => b.start >= next.booking.start) : [];

const nameLines = name => name.split(' ').map(word => h('span', {}, word));

/** "Дарина В.": the list has room for one word. */
const shortName = name => name.replace(/^(\S+)\s+(\S).*$/, '$1 $2.');

const small = h('div', { class: 'widget small-size' },
  h('i', { class: 'disc' }),
  h('p', { class: 'label' }, next ? `через ${duration(next.wait)}` : head.label ?? 'Сьогодні'),
  h('b', { class: 'time' }, head.time ?? head.big),
  h('p', { class: 'name' }, head.name && nameLines(head.name)),
  h('p', { class: 'foot' }, `${rest.length > 1 ? `потім ще ${rest.length - 1} · ` : ''}${updated}`));

const medium = h('div', { class: 'widget medium-size' },
  h('i', { class: 'disc' }),
  h('div', { class: 'left' },
    h('p', { class: 'label' }, next ? `через ${duration(next.wait)}` : head.label ?? 'Сьогодні'),
    h('b', { class: 'time' }, head.time ?? head.big),
    h('p', { class: 'name' }, head.name && nameLines(head.name))),
  h('div', { class: 'right' },
    h('p', { class: 'label' }, rest.length > 1 ? 'Потім' : countLabel(active(today).length)),
    h('ol', {}, rest.slice(1, 4).map((b, i) => h('li', { class: `n${i}` }, h('b', {}, b.start), h('span', {}, shortName(b.client))))),
    h('p', { class: 'foot' }, `оновлено о ${updated}`)));

document.getElementById('widgets').append(
  h('div', { class: 'home' },
    h('div', {}, small, h('p', { class: 'caption' }, 'Розклад')),
    h('div', { class: 'apps' }, ...Array.from({ length: 4 }, (_, i) => h('i', { class: `app${i}` })))),
  h('div', {}, medium, h('p', { class: 'caption' }, 'Розклад')));
