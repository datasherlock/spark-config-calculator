// @ts-check
/** Small DOM helpers shared by the views. No framework. */

/**
 * @typedef {Node | string | number | null | undefined | false} Child
 * @typedef {Record<string, unknown>} Props
 */

/**
 * Creates an element. Props: `class`, `text`, `on<event>` handlers, `dataset`, anything else is an attribute.
 * A false, null or undefined attribute is left off.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {Props | null} [props]
 * @param {...Child} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [name, value] of Object.entries(props)) {
      if (value === false || value === null || value === undefined) continue;
      if (name === 'class') el.className = String(value);
      else if (name === 'text') el.textContent = String(value);
      else if (name === 'dataset') Object.assign(el.dataset, value);
      else if (name.startsWith('on') && typeof value === 'function') {
        el.addEventListener(name.slice(2), /** @type {EventListener} */ (value));
      } else el.setAttribute(name, value === true ? '' : String(value));
    }
  }
  append(el, children);
  return el;
}

/**
 * @param {Element} el
 * @param {Child[]} children
 */
export function append(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : String(child));
  }
}

/**
 * @param {Element} el
 * @param {...Child} children
 */
export function replace(el, ...children) {
  el.replaceChildren();
  append(el, children);
}

/** Material Symbols outlines, 24 px grid. */
const ICONS = {
  undo: 'M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z',
  redo: 'M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z',
  reset:
    'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  remove: 'M19 13H5v-2h14v2z',
  link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
  copy: 'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  chevron: 'M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z',
  info: 'M11 7h2v2h-2zm0 4h2v6h-2zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z',
  warning: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
  error: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z',
  compare: 'M9.01 14H2v2h7.01v3L13 15l-3.99-4v3zm5.98-1v-3H22V8h-7.01V5L11 9l3.99 4z',
  bookmark: 'M17 3H7c-1.1 0-2 .9-2 2v16l7-3 7 3V5c0-1.1-.9-2-2-2zm0 15-5-2.18L7 18V5h10v13z',
  dark: 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z',
  light:
    'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM2 13h2a1 1 0 0 0 0-2H2a1 1 0 0 0 0 2zm18 0h2a1 1 0 0 0 0-2h-2a1 1 0 0 0 0 2zM11 2v2a1 1 0 0 0 2 0V2a1 1 0 0 0-2 0zm0 18v2a1 1 0 0 0 2 0v-2a1 1 0 0 0-2 0zM5.99 4.58a1 1 0 0 0-1.41 1.41l1.06 1.06a1 1 0 0 0 1.41-1.41L5.99 4.58zm12.37 12.37a1 1 0 0 0-1.41 1.41l1.06 1.06a1 1 0 0 0 1.41-1.41l-1.06-1.06zm1.06-10.96a1 1 0 0 0-1.41-1.41l-1.06 1.06a1 1 0 0 0 1.41 1.41l1.06-1.06zM7.05 18.36a1 1 0 0 0-1.41-1.41l-1.06 1.06a1 1 0 0 0 1.41 1.41l1.06-1.06z',
  open: 'M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z',
  tune: 'M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z',
  code: 'M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
  help: 'M11 18h2v-2h-2v2zm1-16C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm0-14c-2.21 0-4 1.79-4 4h2c0-1.1.9-2 2-2s2 .9 2 2c0 2-3 1.75-3 5h2c0-2.25 3-2.5 3-5 0-2.21-1.79-4-4-4z',
};

/** @typedef {keyof typeof ICONS} IconName */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * @param {IconName} name
 * @returns {SVGSVGElement}
 */
export function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

/**
 * @param {SVGSVGElement} svg
 * @param {IconName} name
 */
export function setIcon(svg, name) {
  svg.firstElementChild?.setAttribute('d', ICONS[name]);
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** @type {WeakMap<Element, { value: number, frame: number }>} */
const tweens = new WeakMap();

/**
 * Animates a number shown in an element from its last value to a new one.
 * @param {HTMLElement} el
 * @param {number} to
 * @param {(n: number) => string} format
 */
export function tweenNumber(el, to, format) {
  const state = tweens.get(el);
  if (!state || reducedMotion() || !Number.isFinite(to)) {
    if (state) cancelAnimationFrame(state.frame);
    el.textContent = format(to);
    tweens.set(el, { value: to, frame: 0 });
    return;
  }
  cancelAnimationFrame(state.frame);
  const from = state.value;
  if (from === to) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const duration = 420;
  const step = (/** @type {number} */ now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 4);
    state.value = from + (to - from) * eased;
    el.textContent = format(t === 1 ? to : state.value);
    if (t < 1) state.frame = requestAnimationFrame(step);
  };
  state.frame = requestAnimationFrame(step);
}

/**
 * Restarts a CSS animation class on an element.
 * @param {Element} el
 * @param {string} className
 */
export function pulse(el, className) {
  el.classList.remove(className);
  // Reading a layout property makes the browser notice the removal before the class returns.
  void (/** @type {HTMLElement} */ (el).offsetWidth);
  el.classList.add(className);
}

/**
 * Sets text only when it changed. Returns true when it did.
 * @param {Element} el
 * @param {string} text
 */
export function setText(el, text) {
  if (el.textContent === text) return false;
  el.textContent = text;
  return true;
}

/**
 * Keeps a list of elements in step with a list of items, reusing elements by key.
 * @template T
 * @param {Element} parent
 * @param {T[]} items
 * @param {(item: T) => string} keyOf
 * @param {(item: T) => HTMLElement} create
 * @param {(el: HTMLElement, item: T, isNew: boolean) => void} update
 */
export function reconcile(parent, items, keyOf, create, update) {
  const animate = document.documentElement.classList.contains('is-ready');
  /** @type {Map<string, HTMLElement>} */
  const existing = new Map();
  for (const child of Array.from(parent.children)) {
    const key = /** @type {HTMLElement} */ (child).dataset.key;
    if (key !== undefined) existing.set(key, /** @type {HTMLElement} */ (child));
  }
  /** @type {Element | null} */
  let cursor = parent.firstElementChild;
  for (const item of items) {
    const key = keyOf(item);
    let el = existing.get(key);
    const isNew = !el;
    if (el) existing.delete(key);
    else {
      const created = create(item);
      created.dataset.key = key;
      if (animate) {
        created.classList.add('is-entering');
        created.addEventListener('animationend', () => created.classList.remove('is-entering'), { once: true });
      }
      el = created;
    }
    update(el, item, isNew);
    if (el !== cursor) parent.insertBefore(el, cursor);
    else cursor = cursor.nextElementSibling;
  }
  for (const stale of existing.values()) stale.remove();
}

/** @param {string} key */
export function readStored(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * @param {string} key
 * @param {string | null} value
 */
export function writeStored(key, value) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage can be blocked (private mode, embedded frames). The app works without it.
  }
}

/**
 * @typedef {{ value: string, label: string }} SegmentOption
 * @typedef {{ el: HTMLElement, set: (value: string) => void, setOptions: (options: SegmentOption[]) => void }} Segmented
 */

/**
 * A row of mutually exclusive choices with a highlight that slides to the chosen one.
 * Choices may have different widths, so the highlight is placed by measuring.
 * @param {{ label?: string, labelledBy?: string, options: SegmentOption[], onSelect: (value: string) => void, className?: string }} config
 * @returns {Segmented}
 */
export function createSegmented(config) {
  const thumb = h('span', { class: 'segment-thumb', 'aria-hidden': 'true' });
  const el = h('div', {
    class: `segmented ${config.className ?? ''}`.trim(),
    role: 'radiogroup',
    'aria-label': config.label,
    'aria-labelledby': config.labelledBy,
  });
  /** @type {HTMLButtonElement[]} */
  let buttons = [];
  let options = /** @type {SegmentOption[]} */ ([]);
  let current = '';
  let signature = '';

  const place = () => {
    const active = buttons.find((button) => button.dataset.value === current);
    if (!active || active.offsetWidth === 0) {
      thumb.style.opacity = active ? thumb.style.opacity : '0';
      return;
    }
    thumb.style.opacity = '1';
    thumb.style.width = `${active.offsetWidth}px`;
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    // The first placement must not slide in from the corner.
    requestAnimationFrame(() => el.classList.add('is-placed'));
  };
  new ResizeObserver(place).observe(el);

  /** @param {SegmentOption[]} next */
  const setOptions = (next) => {
    const nextSignature = next.map((option) => `${option.value}:${option.label}`).join('|');
    if (nextSignature === signature) return;
    signature = nextSignature;
    options = next;
    buttons = next.map((option, index) =>
      h('button', {
        type: 'button',
        role: 'radio',
        class: 'segment',
        text: option.label,
        dataset: { value: option.value },
        onclick: () => config.onSelect(option.value),
        onkeydown: (/** @type {KeyboardEvent} */ event) => {
          const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
          const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
          if (!forward && !back) return;
          event.preventDefault();
          const target = options[(index + (forward ? 1 : -1) + options.length) % options.length];
          if (!target) return;
          config.onSelect(target.value);
          buttons.find((button) => button.dataset.value === target.value)?.focus();
        },
      }),
    );
    el.replaceChildren(thumb, ...buttons);
  };

  /** @param {string} value */
  const set = (value) => {
    current = value;
    for (const button of buttons) {
      const active = button.dataset.value === value;
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    place();
  };

  setOptions(config.options);
  return { el, set, setOptions };
}
