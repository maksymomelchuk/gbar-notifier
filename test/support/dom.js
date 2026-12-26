// As much of a browser's page as the earnings screen needs, to run its own code without one.
class Element {
  constructor(tag) {
    Object.assign(this, { tag, parent: undefined, children: [], attributes: {}, listeners: {}, dataset: {}, scrollTop: 0 });
    this.style = { setProperty() {} };
    this.classList = { add: name => (this.className += ` ${name}`), remove: name => (this.className = this.classes.filter(c => c !== name).join(' ')) };
  }
  get className() { return this.attributes.class ?? ''; }
  set className(value) { this.attributes.class = value; }
  get classes() { return this.className.split(' '); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ??= []).push(listener); }
  append(...children) {
    for (const child of children) if (child instanceof Element) child.parent = this;
    this.children.push(...children);
  }
  replaceChildren(...children) {
    for (const child of this.children) if (child instanceof Element) child.parent = undefined;
    this.children = [];
    this.append(...children);
  }
  remove() {
    this.parent.children = this.parent.children.filter(child => child !== this);
    this.parent = undefined;
  }
  get isConnected() { return this === root || Boolean(this.parent?.isConnected); }
  get textContent() { return this.children.map(child => child.textContent ?? child).join(' '); }
  set textContent(text) { this.replaceChildren(text); }
  getBoundingClientRect() { return { left: 0, x: 0, y: 0, width: 310, height: 100 }; }
  all(test) { return this.children.flatMap(child => (child instanceof Element ? [...(test(child) ? [child] : []), ...child.all(test)] : [])); }
  querySelector(selector) { return this.all(el => el.classes.includes(selector.slice(1)))[0]; }
  /** What a finger does: it reaches the element and everything around it. */
  fire(type, event = {}) {
    const around = this.parent;
    for (const listener of this.listeners[type] ?? []) listener(event);
    around?.fire(type, event);
  }
}

const root = new Element('main');
globalThis.document = { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
globalThis.matchMedia = () => ({ matches: true });

module.exports = { root };
