// @ts-check
/** The top bar: history, scenarios, sharing, and the way out to the commands. */
import { h, icon, setIcon } from './dom.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 */

/**
 * @param {Actions} actions
 * @param {HTMLButtonElement} scenarios  the button that opens the scenarios panel
 * @param {{ openAbout: () => void, toggleTheme: () => void }} extras
 * @returns {{ tools: HTMLElement, end: HTMLElement, update: (model: Model) => void, syncTheme: (dark: boolean) => void }}
 */
export function createToolbar(actions, scenarios, extras) {
  const undo = h('button', { type: 'button', class: 'icon-button', onclick: actions.undo }, icon('undo'));
  const redo = h('button', { type: 'button', class: 'icon-button', onclick: actions.redo }, icon('redo'));
  const reset = h(
    'button',
    { type: 'button', class: 'icon-button', onclick: actions.reset, 'aria-label': 'Reset everything', title: 'Reset everything' },
    icon('reset'),
  );
  const share = h(
    'button',
    { type: 'button', class: 'text-button', onclick: actions.copyLink, title: 'Copy a link that opens this exact setup' },
    icon('link'),
    h('span', { text: 'Copy link' }),
  );
  const commands = h(
    'button',
    { type: 'button', class: 'filled-button', onclick: actions.openCommands, title: 'spark-submit, spark-defaults.conf and Dataproc' },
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

  const tools = h(
    'div',
    { class: 'bar-tools', role: 'toolbar', 'aria-label': 'History, scenarios and sharing' },
    h('div', { class: 'bar-group' }, undo, redo, reset),
    h('div', { class: 'bar-group' }, scenarios, share),
  );
  const end = h('div', { class: 'bar-end' }, commands, about, theme);

  return {
    tools,
    end,
    update(model) {
      const { history } = model;
      undo.disabled = !history.canUndo;
      redo.disabled = !history.canRedo;
      reset.disabled = model.isDefault;
      const undoTitle = history.canUndo ? `Undo: ${history.undoLabel}` : 'Nothing to undo';
      const redoTitle = history.canRedo ? `Redo: ${history.redoLabel}` : 'Nothing to redo';
      undo.title = undoTitle;
      undo.setAttribute('aria-label', undoTitle);
      redo.title = redoTitle;
      redo.setAttribute('aria-label', redoTitle);
      commands.disabled = model.now.settings.length === 0;
    },
    syncTheme(dark) {
      setIcon(themeIcon, dark ? 'light' : 'dark');
      const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
      theme.title = label;
      theme.setAttribute('aria-label', label);
    },
  };
}
