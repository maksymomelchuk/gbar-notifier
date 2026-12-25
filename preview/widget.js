// Runs the real widget script (widget/today.js) with stand-ins for the parts of Scriptable it uses,
// and lays them out the way iOS does. The phone itself may differ by a pixel or two.
import run from '/preview/today.js';
import { duration, kyiv } from '/kit.js';

const params = new URLSearchParams(location.search);
const answer = await fetch(`/preview/widget-data?${params}`);
const { now, ...data } = await answer.json();

class PreviewDate extends Date {
  constructor(...args) {
    super(...(args.length ? args : [now]));
  }
}

const font = weight => size => ({ weight, size });
const Font = {
  systemFont: font(400), mediumSystemFont: font(500), semiboldSystemFont: font(600), boldSystemFont: font(700), blackSystemFont: font(900),
};
class Size { constructor(width, height) { Object.assign(this, { width, height }); } }
class Rect { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }); } }
class Color { constructor(hex) { this.hex = hex; } }

class DrawContext {
  #canvas = document.createElement('canvas');
  #ctx = this.#canvas.getContext('2d');
  set size(size) {
    this.shape = size;
    this.#canvas.width = size.width * 3;
    this.#canvas.height = size.height * 3;
    this.#ctx.scale(3, 3);
  }
  get size() { return this.shape; }
  setFillColor(color) { this.#ctx.fillStyle = color.hex; }
  fillRect(r) { this.#ctx.fillRect(r.x, r.y, r.width, r.height); }
  fillEllipse(r) {
    this.#ctx.beginPath();
    this.#ctx.ellipse(r.x + r.width / 2, r.y + r.height / 2, r.width / 2, r.height / 2, 0, 0, 7);
    this.#ctx.fill();
  }
  getImage() { return this.#canvas; }
}

class Line {
  constructor(text) {
    this.el = document.createElement('div');
    this.el.className = 'line';
    this.el.textContent = text;
  }
  set font({ weight, size }) { Object.assign(this.el.style, { fontWeight: weight, fontSize: `${size}px` }); }
  set textColor(color) { this.el.style.color = color.hex; }
  set lineLimit(n) { this.el.style.webkitLineClamp = n; this.el.classList.toggle('many', n > 1); }
  set minimumScaleFactor(least) { this.el.dataset.least = least; }
  applyRelativeStyle() {}
}

class Stack {
  constructor(vertical) {
    this.el = document.createElement('div');
    this.el.className = `stack${vertical ? ' vertical' : ''}`;
  }
  #add(item) { this.el.append(item.el); return item; }
  addText(text) { return this.#add(new Line(text)); }
  addDate(date) { return this.#add(new Line(duration(Math.round((date - new PreviewDate()) / 60_000)))); }
  addStack() { return this.#add(new Stack()); }
  addSpacer(length) {
    const el = document.createElement('i');
    el.style.flex = length ? `0 0 ${length}px` : '1';
    this.el.append(el);
  }
  layoutVertically() { this.el.classList.add('vertical'); }
  topAlignContent() { this.el.style.alignItems = 'flex-start'; }
  setPadding(...sides) { this.el.style.padding = sides.map(side => `${side}px`).join(' '); }
  set spacing(gap) { this.el.style.gap = `${gap}px`; }
  set size({ width, height }) { Object.assign(this.el.style, { width: `${width}px`, height: height ? `${height}px` : '', flex: 'none' }); }
}

class ListWidget extends Stack {
  constructor() { super(true); }
  set backgroundImage(canvas) { this.el.prepend(canvas); }
}

for (const family of ['small', 'medium']) {
  await run({
    Date: PreviewDate, Font, Size, Rect, Color, DrawContext, ListWidget,
    config: { widgetFamily: family, runsInWidget: true },
    Device: { isUsingDarkAppearance: () => matchMedia('(prefers-color-scheme: dark)').matches },
    Script: { setWidget: widget => document.getElementById(family).append(widget.el), complete() {} },
    FileManager: { local: () => ({ documentsDirectory: () => '', joinPath: () => '', writeString() {}, fileExists: () => false }) },
    Request: class {
      response = { statusCode: answer.status };
      async loadString() { return JSON.stringify(data); }
    },
    DateFormatter: class {
      string(date) {
        const at = kyiv(date);
        return { 'yyyy-MM-dd': at.date, 'HH:mm': at.time }[this.dateFormat] ?? `${at.date.slice(8)} ${at.time}`;
      }
    },
  });
}

// iOS shrinks a line that doesn't fit, down to minimumScaleFactor.
for (const el of document.querySelectorAll('.line:not(.many)')) {
  const fits = el.clientWidth / el.scrollWidth;
  if (fits < 1) el.style.fontSize = `${parseFloat(el.style.fontSize) * Math.max(fits * 0.98, el.dataset.least)}px`;
}
document.body.dataset.ready = 'yes';
