// Віджет «Розклад» для застосунку Scriptable. Скрипт містить особистий ключ, нікому його не надсилайте.
const APP_URL = '__APP_URL__';
const KEY = '__WIDGET_KEY__';

const color = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const COLORS = {
  background: color('#ffffff', '#1a222b'),
  text: color('#17212b', '#edf1f5'),
  muted: color('#566472', '#a0adb9'),
  accent: color('#1f5f8b', '#8cc4ea'),
};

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

function addText(stack, text, font, textColor = COLORS.text) {
  const line = stack.addText(text);
  line.font = font;
  line.textColor = textColor;
  line.lineLimit = 1;
  return line;
}

function build(data, small, now) {
  const widget = new ListWidget();
  widget.backgroundColor = COLORS.background;
  widget.url = APP_URL;
  widget.setPadding(14, 16, 14, 16);
  widget.refreshAfterDate = new Date(now.getTime() + 15 * 60 * 1000);

  const today = format(now, 'yyyy-MM-dd');
  const time = format(now, 'HH:mm');
  const problem = data.problem ?? (data.date === today ? undefined : 'Немає свіжих даних');

  const head = widget.addStack();
  head.centerAlignContent();
  addText(head, 'Сьогодні', Font.boldSystemFont(15), COLORS.accent);
  head.addSpacer();
  if (data.updatedAt) {
    const updatedAt = new Date(data.updatedAt);
    const sameDay = format(updatedAt, 'yyyy-MM-dd') === today;
    addText(head, format(updatedAt, sameDay ? 'HH:mm' : 'd MMM HH:mm'), Font.systemFont(12), COLORS.muted);
  }
  widget.addSpacer();

  if (problem) {
    addText(widget, problem, Font.systemFont(14), COLORS.muted).lineLimit = 3;
    widget.addSpacer();
    return widget;
  }

  const left = data.bookings.filter(booking => (booking.end ?? booking.start) > time);
  if (!left.length) {
    addText(widget, data.bookings.length ? 'На сьогодні все' : 'Записів немає', Font.semiboldSystemFont(16));
  } else if (small) {
    const [next, ...later] = left;
    addText(widget, next.start <= time ? 'Зараз' : 'Далі', Font.systemFont(13), COLORS.muted);
    addText(widget, next.start, Font.boldSystemFont(30));
    addText(widget, next.client, Font.semiboldSystemFont(15));
    if (later.length) addText(widget, `потім ще ${later.length}`, Font.systemFont(13), COLORS.muted);
  } else {
    const rows = left.length > 4 ? left.slice(0, 3) : left;
    for (const booking of rows) {
      const row = widget.addStack();
      row.spacing = 12;
      addText(row, booking.start, Font.boldSystemFont(15), booking.start <= time ? COLORS.accent : COLORS.text);
      addText(row, booking.client, Font.systemFont(15));
      widget.addSpacer(4);
    }
    if (rows.length < left.length) addText(widget, `і ще ${left.length - rows.length}`, Font.systemFont(13), COLORS.muted);
  }
  widget.addSpacer();
  return widget;
}

const widget = build(await load(), config.widgetFamily === 'small', new Date());
if (config.runsInWidget) Script.setWidget(widget);
else await widget.presentMedium();
Script.complete();
