// @ts-check
/** The top bar: history, scenarios, sharing, and the way out to the commands. */
import { h, icon, setIcon } from './dom.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 */

/** Material Symbols content_paste outline (24 px grid) for the Paste config trigger. */
const PASTE_PATH =
  'M19 2h-4.18C14.4.84 13.3 0 12 0c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm7 18H5V4h2v3h10V4h2v16z';

/** @returns {SVGSVGElement} */
function pasteIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', PASTE_PATH);
  svg.append(path);
  return svg;
}

/**
 * @param {Actions} actions
 * @param {HTMLButtonElement} scenarios  the button that opens the scenarios panel
 * @param {{ openImport: () => void, openAbout: () => void, toggleTheme: () => void }} extras
 * @returns {{ tools: HTMLElement, end: HTMLElement, panel: HTMLElement, update: (model: Model) => void, syncTheme: (dark: boolean) => void }}
 */
export function createToolbar(actions, scenarios, extras) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
  const undoKey = mac ? '⌘Z' : 'Ctrl+Z';
  const redoKey = mac ? '⇧⌘Z' : 'Ctrl+Y';
  const undo = h('button', { type: 'button', class: 'icon-button', onclick: actions.undo }, icon('undo'));
  const redo = h('button', { type: 'button', class: 'icon-button', onclick: actions.redo }, icon('redo'));
  const reset = h(
    'button',
    { type: 'button', class: 'icon-button', onclick: actions.reset, 'aria-label': 'Reset everything', title: 'Reset everything' },
    icon('reset'),
  );
  const shareIcon = icon('link');
  const shareText = h('span', { text: 'Copy link' });
  let shareCopiedTimer = 0;
  const share = h(
    'button',
    {
      type: 'button',
      class: 'text-button',
      'aria-label': 'Copy link',
      title: 'Copy a link that opens this exact setup',
      onclick: () => {
        actions.copyLink();
        window.clearTimeout(shareCopiedTimer);
        setIcon(shareIcon, 'check');
        shareText.textContent = 'Copied';
        share.classList.add('is-copied');
        shareCopiedTimer = window.setTimeout(() => {
          setIcon(shareIcon, 'link');
          shareText.textContent = 'Copy link';
          share.classList.remove('is-copied');
        }, 1600);
      },
    },
    shareIcon,
    shareText,
  );
  // A second way to share: three lines that carry the answer, for a chat or a ticket.
  const summary = h(
    'button',
    {
      type: 'button',
      class: 'menu-item',
      onclick: () => {
        panel.hidePopover();
        actions.copySummary();
      },
    },
    icon('copy'),
    h(
      'span',
      { class: 'menu-item-text' },
      h('span', { text: 'Copy summary' }),
      h('span', { class: 'menu-item-note', text: 'Cluster, answer and link, as three lines' }),
    ),
  );
  const panel = h('div', { class: 'popover-panel share-panel', id: 'share-panel', popover: 'auto' }, summary);
  const more = h(
    'button',
    {
      type: 'button',
      class: 'icon-button share-more',
      popovertarget: 'share-panel',
      'aria-label': 'More ways to share',
      title: 'More ways to share (copy 3-line summary)',
    },
    icon('chevron'),
  );
  panel.addEventListener('toggle', (event) => {
    if (/** @type {ToggleEvent} */ (event).newState !== 'open') return;
    const anchor = share.getBoundingClientRect();
    panel.style.top = `${Math.round(anchor.bottom + 8)}px`;
    panel.style.left = `${Math.round(Math.max(12, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 12)))}px`;
  });
  const autoscale = h(
    'button',
    {
      type: 'button',
      class: 'text-button',
      'aria-label': 'Autoscaling',
      onclick: actions.openAutoscale,
      title: 'Step through how an autoscaling policy resizes this cluster',
    },
    icon('tune'),
    h('span', { text: 'Autoscaling' }),
  );
  const pasteConfig = h(
    'button',
    {
      type: 'button',
      id: 'import-open',
      class: 'tonal-button import-open',
      'aria-label': 'Paste config',
      onclick: extras.openImport,
      title: 'Paste spark-submit, gcloud, or spark-defaults.conf to audit it',
    },
    pasteIcon(),
    h('span', { text: 'Paste config' }),
  );
  const commands = h(
    'button',
    {
      type: 'button',
      class: 'filled-button',
      'aria-label': 'Get the commands',
      onclick: actions.openCommands,
      title: 'spark-submit, spark-defaults.conf and gcloud',
    },
    icon('code'),
    h('span', { text: 'Get the commands' }),
  );
  const about = h(
    'button',
    { type: 'button', class: 'icon-button', onclick: extras.openAbout, 'aria-label': 'How it works', title: 'How it works' },
    icon('help'),
  );
  const themeIcon = icon('dark');
  const theme = h('button', { type: 'button', class: 'icon-button', onclick: extras.toggleTheme }, themeIcon);

  // Ensure scenarios button always keeps an accessible name when its label collapses on narrow screens.
  if (!scenarios.getAttribute('aria-label')) scenarios.setAttribute('aria-label', 'Scenarios');

  const tools = h(
    'div',
    { class: 'bar-tools', role: 'toolbar', 'aria-label': 'History, scenarios and sharing' },
    h('div', { class: 'bar-group' }, undo, redo, reset),
    h('div', { class: 'bar-group' }, scenarios, h('span', { class: 'share-split' }, share, more)),
  );
  const end = h('div', { class: 'bar-end' }, autoscale, pasteConfig, commands, about, theme);

  return {
    tools,
    end,
    panel,
    update(model) {
      const { history } = model;
      undo.disabled = !history.canUndo;
      redo.disabled = !history.canRedo;
      reset.disabled = model.isDefault;
      const undoLabel = history.canUndo ? `Undo: ${history.undoLabel}` : 'Nothing to undo';
      const redoLabel = history.canRedo ? `Redo: ${history.redoLabel}` : 'Nothing to redo';
      undo.title = history.canUndo ? `${undoLabel} (${undoKey})` : `${undoLabel} (${undoKey})`;
      undo.setAttribute('aria-label', undoLabel);
      redo.title = history.canRedo ? `${redoLabel} (${redoKey})` : `${redoLabel} (${redoKey})`;
      redo.setAttribute('aria-label', redoLabel);
      commands.disabled = model.now.settings.length === 0;
      autoscale.hidden = model.now.inputs.manager !== 'gcp';
      autoscale.disabled = !model.now.result.layout;
    },
    syncTheme(dark) {
      setIcon(themeIcon, dark ? 'light' : 'dark');
      const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
      theme.title = label;
      theme.setAttribute('aria-label', label);
    },
  };
}
