// @ts-check
/** Shows where a statement comes from: the quote, the page and a link. */
import { h, icon } from './dom.js';
import { SOURCES } from './sources.js';
import { linkTerms } from './terms-link.js';

/**
 * @typedef {import('./sources.js').SourceId} SourceId
 * @typedef {import('./sources.js').SourceKind} SourceKind
 * @typedef {import('./model.js').InfoContent} InfoContent
 */

/** @type {Record<SourceKind, string>} */
const KIND_LABEL = {
  spark: 'Spark documentation',
  hadoop: 'Hadoop documentation',
  gcp: 'Google Cloud documentation',
  k8s: 'Kubernetes documentation',
  code: 'Source code',
  none: 'Not in the documentation',
};

/**
 * @param {SourceId[]} ids
 * @returns {HTMLElement}
 */
export function sourceList(ids) {
  const list = h('ul', { class: 'sources' });
  for (const id of ids) {
    const source = SOURCES[id];
    const origin =
      source.kind === 'none'
        ? h('span', { class: 'source-origin' }, KIND_LABEL.none)
        : h(
            'a',
            { class: 'source-origin', href: source.url, target: '_blank', rel: 'noopener' },
            `${KIND_LABEL[source.kind]} · ${source.title}`,
            icon('open'),
          );
    list.append(
      h(
        'li',
        { class: `source source-${source.kind}` },
        h('q', { class: source.kind === 'code' ? 'source-quote is-code' : 'source-quote' }, source.quote),
        origin,
      ),
    );
  }
  return list;
}

/**
 * One floating panel, reused for every "about this field" button.
 * @returns {{ el: HTMLElement, show: (anchor: HTMLElement, info: InfoContent) => void, hide: () => void }}
 */
export function createInfoPanel() {
  const title = h('h3', { class: 'info-title' });
  const property = h('code', { class: 'info-property' });
  const text = h('p', { class: 'info-text' });
  const sources = h('div', { class: 'info-sources' });
  const el = h('div', { class: 'info-panel', popover: 'auto', role: 'note' }, title, property, text, sources);
  /** @type {HTMLElement | null} */
  let anchorEl = null;
  /** Clicking the open panel's own button closes it (light dismiss) and must not reopen it. */
  let closedFor = { anchor: /** @type {HTMLElement | null} */ (null), at: 0 };

  const place = () => {
    if (!anchorEl) return;
    const anchor = anchorEl.getBoundingClientRect();
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const margin = 12;
    let left = anchor.left + anchor.width / 2 - width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
    let top = anchor.bottom + 8;
    if (top + height > window.innerHeight - margin) top = Math.max(margin, anchor.top - height - 8);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  };

  el.addEventListener('toggle', (event) => {
    const open = /** @type {ToggleEvent} */ (event).newState === 'open';
    anchorEl?.setAttribute('aria-expanded', String(open));
    if (!open) {
      closedFor = { anchor: anchorEl, at: performance.now() };
      anchorEl = null;
    }
  });
  window.addEventListener('resize', () => {
    if (el.matches(':popover-open')) el.hidePopover();
  });

  return {
    el,
    show(anchor, info) {
      if (el.matches(':popover-open')) {
        const same = anchorEl === anchor;
        el.hidePopover();
        if (same) return;
      } else if (closedFor.anchor === anchor && performance.now() - closedFor.at < 300) {
        return;
      }
      title.textContent = info.title;
      property.textContent = info.property ?? '';
      property.hidden = !info.property;
      text.replaceChildren(...linkTerms(info.text));
      sources.replaceChildren(...(info.sources.length ? [sourceList(info.sources)] : []));
      anchorEl = anchor;
      el.showPopover();
      place();
    },
    hide() {
      if (el.matches(':popover-open')) el.hidePopover();
    },
  };
}
