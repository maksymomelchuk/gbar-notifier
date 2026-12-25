// Віджет «Розклад» для застосунку Scriptable. Скрипт містить особистий ключ, нікому його не надсилайте.
const APP_URL = '__APP_URL__';
const KEY = '__WIDGET_KEY__';

// One set of fixed colours per run: the disc is a picture, and a picture can't follow the theme.
// So if iOS reports the theme late, the widget is in the other theme for a while, but always readable.
const COLORS = Device.isUsingDarkAppearance()
  ? { page: '#050818', disc: '#1531d8', ink: '#ffffff', time: '#fdc1df', side: '#ffffff', sideSoft: '#cdd5ff' }
  : { page: '#0024ce', disc: '#fdc1df', ink: '#0a1c8f', time: '#0a1c8f', side: '#ffffff', sideSoft: '#cdd5ff' };
const small = config.widgetFamily === 'small';
// Assumed length, in minutes, of a booking without an end time.
const UNKNOWN_LENGTH = 60;

const files = FileManager.local();
const savedPath = files.joinPath(files.documentsDirectory(), 'schedule-widget.json');

async function load() {
  try {
    const request = new Request(`${APP_URL}/api/widget`);
    request.headers = { Authorization: `Bearer ${KEY}` };
    request.timeoutInterval = 10;
    const text = await request.loadString();
    if (request.response.statusCode === 401) return { problem: 'Ключ замінено. Скопіюйте скрипт у застосунку ще раз.' };
    if (request.response.statusCode !== 200) throw new Error(`HTTP ${request.response.statusCode}`);
    const data = JSON.parse(text);
    files.writeString(savedPath, text);
    return data;
  } catch (error) {
    if (files.fileExists(savedPath)) return JSON.parse(files.readString(savedPath));
    return { problem: 'Немає звʼязку' };
  }
}

function format(date, pattern) {
  const formatter = new DateFormatter();
  formatter.dateFormat = pattern;
  formatter.locale = 'uk_UA';
  return formatter.string(date);
}

const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const shortName = name => name.replace(/^(\S+)\s+(\S).*$/, '$1 $2.');

/** Two lines at most: name and surname, or two clients who come at the same time. */
function nameLines(bookings) {
  if (bookings.length > 2) return [shortName(bookings[0].client), `і ще ${bookings.length - 1}`];
  if (bookings.length === 2) return bookings.map(b => shortName(b.client));
  const [first, ...others] = bookings[0].client.split(/\s+/);
  return others.length ? [first, others.join(' ')] : [first];
}

/** The medium widget has room for a short service if the whole name goes on one line. */
function who(bookings) {
  const [{ client, service }] = bookings;
  const fits = !small && bookings.length === 1 && client.length <= 20 && service?.length <= 26;
  if (!fits) return { names: nameLines(bookings) };
  return { names: [client], service };
}

/** What the disc says, and who comes after that. */
function describe(data, now) {
  const today = format(now, 'yyyy-MM-dd');
  if (data.problem) return { text: data.problem, rest: [] };
  if (data.date !== today) return { text: 'Немає свіжих даних', rest: [] };

  const time = minutes(format(now, 'HH:mm'));
  const coming = data.bookings.filter(b => minutes(b.start) > time);
  if (coming.length) {
    const next = coming.filter(b => b.start === coming[0].start);
    const startsAt = new Date(now.getTime() + (minutes(next[0].start) - time) * 60 * 1000 - now.getSeconds() * 1000);
    return { startsAt, time: next[0].start, ...who(next), rest: coming.slice(next.length) };
  }
  const inChair = data.bookings.filter(b => minutes(b.start) <= time
    && (b.end ? minutes(b.end) : minutes(b.start) + UNKNOWN_LENGTH) > time);
  if (inChair.length) {
    const end = inChair.every(b => b.end) && inChair.map(b => b.end).sort().pop();
    return { label: 'останній запис', time: end ? `до ${end}` : inChair[0].start, ...who(inChair), rest: [] };
  }
  return { label: 'Сьогодні', big: data.bookings.length ? ['На сьогодні', 'все'] : ['Вільний', 'день'], rest: [] };
}

function drawDisc() {
  const image = new DrawContext();
  image.size = small ? new Size(158, 158) : new Size(338, 158);
  image.opaque = true;
  image.respectScreenScale = true;
  image.setFillColor(new Color(COLORS.page));
  image.fillRect(new Rect(0, 0, image.size.width, image.size.height));
  image.setFillColor(new Color(COLORS.disc));
  image.fillEllipse(small ? new Rect(-39, 14, 236, 236) : new Rect(-58, -39, 236, 236));
  return image.getImage();
}

function style(line, font, color) {
  line.font = font;
  line.textColor = new Color(color);
  line.lineLimit = 1;
  line.minimumScaleFactor = 0.6;
  return line;
}

/** Adds one line to the disc; centred in the small widget. */
function discLine(stack, fill) {
  const line = stack.addStack();
  if (small) line.addSpacer();
  fill(line);
  if (small) line.addSpacer();
}

function fillDisc(stack, view) {
  const text = (value, font, color = COLORS.ink) => discLine(stack, line => style(line.addText(value), font, color));
  const labelFont = Font.semiboldSystemFont(13);

  if (view.text) return void (style(stack.addText(view.text), Font.semiboldSystemFont(15), COLORS.ink).lineLimit = 4);
  if (view.startsAt) {
    discLine(stack, line => {
      style(line.addText('через '), labelFont, COLORS.ink);
      // iOS keeps this countdown running between two refreshes.
      const wait = line.addDate(view.startsAt);
      wait.applyRelativeStyle();
      style(wait, labelFont, COLORS.ink);
    });
  } else {
    text(view.label, labelFont);
  }
  if (view.big) return view.big.forEach(line => text(line, Font.blackSystemFont(24)));
  text(view.time, Font.blackSystemFont(view.time.length > 5 ? 32 : 38), COLORS.time);
  view.names.forEach(line => text(line, Font.boldSystemFont(16)));
  if (view.service) text(view.service, Font.mediumSystemFont(13));
}

function build(data, now) {
  const widget = new ListWidget();
  widget.backgroundImage = drawDisc();
  widget.url = APP_URL;
  const view = describe(data, now);
  const inQuarter = now.getTime() + 15 * 60 * 1000;
  widget.refreshAfterDate = new Date(Math.min(inQuarter, view.startsAt?.getTime() ?? inQuarter));

  const updatedAt = data.updatedAt && new Date(data.updatedAt);
  const isToday = updatedAt && format(updatedAt, 'yyyy-MM-dd') === format(now, 'yyyy-MM-dd');
  const updated = updatedAt ? format(updatedAt, isToday ? 'HH:mm' : 'd MMM HH:mm') : '';

  if (small) {
    widget.setPadding(28, 8, 13, 8);
    fillDisc(widget, view);
    widget.addSpacer();
    const foot = [view.rest.length && `потім ще ${view.rest.length}`, updated].filter(Boolean).join(' · ');
    if (foot) discLine(widget, line => style(line.addText(foot), Font.systemFont(12), COLORS.ink));
    return widget;
  }

  widget.setPadding(15, 16, 13, 10);
  const columns = widget.addStack();
  columns.topAlignContent();
  const left = columns.addStack();
  left.layoutVertically();
  left.size = new Size(140, 130);
  left.setPadding(18, 0, 0, 0);
  fillDisc(left, view);
  left.addSpacer();
  columns.addSpacer(44);

  const right = columns.addStack();
  right.layoutVertically();
  right.size = new Size(128, 130);
  const more = view.rest.length > 3 ? ` ще ${view.rest.length}` : '';
  if (view.rest.length) style(right.addText(`Потім${more}`), Font.semiboldSystemFont(13), COLORS.side);
  for (const booking of view.rest.slice(0, 3)) {
    right.addSpacer(5);
    const row = right.addStack();
    row.spacing = 6;
    // A fixed width, so that a long name can't squeeze the time.
    const time = row.addStack();
    time.size = new Size(43, 0);
    style(time.addText(booking.start), Font.boldSystemFont(14), COLORS.side);
    style(row.addText(shortName(booking.client)), Font.systemFont(14), COLORS.side);
  }
  right.addSpacer();
  if (updated) style(right.addText(`оновлено ${isToday ? 'о ' : ''}${updated}`), Font.systemFont(12), COLORS.sideSoft);
  return widget;
}

const widget = build(await load(), new Date());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
