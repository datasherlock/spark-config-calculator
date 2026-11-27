// @ts-check
/** The dialog that hands over the result as commands to copy. */
import { buildCommands } from './export.js';
import { createSegmented, h, icon, setText } from './dom.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 */

/**
 * @param {Actions} actions
 * @returns {{ el: HTMLDialogElement, open: () => void, update: (model: Model) => void }}
 */
export function createCommands(actions) {
  const tabs = createSegmented({
    label: 'Format',
    options: [],
    onSelect: (value) => actions.setUi({ commandId: value }),
  });
  const code = h('code');
  const pre = h('pre', { class: 'code', tabindex: '0' }, code);
  const note = h('p', { class: 'code-note', hidden: true });
  const copy = h('button', { type: 'button', class: 'filled-button' }, icon('copy'), 'Copy');
  const checkbox = h('input', { type: 'checkbox', id: 'include-defaults' });
  checkbox.addEventListener('change', () => actions.setUi({ includeDefaults: checkbox.checked }));
  const el = h(
    'dialog',
    { class: 'dialog commands-dialog', 'aria-labelledby': 'commands-title' },
    h(
      'header',
      { class: 'dialog-head' },
      h('h2', { id: 'commands-title', text: 'Copy and run' }),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.close() }, icon('close')),
    ),
    h(
      'div',
      { class: 'dialog-body' },
      tabs.el,
      note,
      pre,
      h(
        'div',
        { class: 'code-actions' },
        h('label', { class: 'checkbox', for: 'include-defaults' }, checkbox, 'Include defaults and assumed values'),
        copy,
      ),
    ),
  );
  el.addEventListener('click', (event) => {
    if (event.target === el) el.close();
  });
  let text = '';
  copy.addEventListener('click', () => actions.copy(text, 'Copied'));

  return {
    el,
    open() {
      el.showModal();
      // The highlight is placed by measuring, which only works once the dialog is visible.
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    },
    update(model) {
      const { inputs, settings } = model.now;
      if (!settings.length) {
        if (el.open) el.close();
        return;
      }
      const commands = buildCommands(inputs, settings, model.ui.includeDefaults, model.now.result);
      const active = commands.find((command) => command.id === model.ui.commandId) ?? commands[0];
      if (!active) return;
      tabs.setOptions(commands.map((command) => ({ value: command.id, label: command.label })));
      tabs.set(active.id);
      checkbox.checked = model.ui.includeDefaults;
      note.hidden = !active.note;
      note.textContent = active.note ?? '';
      text = active.code;
      setText(code, active.code);
    },
  };
}
