// @ts-check
/** The dialog that hands over the result as commands to copy. */
import { buildCommands } from './export.js';
import { createSegmented, h, icon, reconcile, setIcon, setText } from './dom.js';
import { kindOf, rankedWarnings, warningLine, withWarnings } from './summary.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./explain.js').Check} Check
 */

/** The tab that holds settings of the cluster, not of the job. */
const CLUSTER_TAB = 'cluster';

/**
 * Renders one command line as syntax-tinted inline spans without changing copied text.
 * @param {string} line
 * @returns {HTMLElement}
 */
function renderCodeLine(line) {
  const warning = /^(# |<!-- )Warning from the calculator/.test(line);
  if (warning) return h('span', { class: 'code-line is-warning', text: line });
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#') || trimmed.startsWith('<!--')) {
    return h('span', { class: 'code-line tok-comment', text: line });
  }
  const el = h('span', { class: 'code-line' });
  // XML property tags (yarn-site.xml / capacity-scheduler.xml)
  const xml = line.match(/^(\s*)(<\/?[a-zA-Z]+>)([^<]*)(<\/[a-zA-Z]+>)?$/);
  if (xml) {
    const [, indent = '', open = '', inner = '', close = ''] = xml;
    const innerClass = open === '<name>' ? 'tok-key' : open === '<value>' ? 'tok-val' : '';
    el.append(
      indent,
      h('span', { class: 'tok-tag', text: open }),
      inner ? (innerClass ? h('span', { class: innerClass, text: inner }) : inner) : '',
      close ? h('span', { class: 'tok-tag', text: close }) : '',
    );
    return el;
  }
  // spark-defaults.conf key + spaces + value
  const conf = line.match(/^([a-z][a-zA-Z0-9._-]+)(\s+)(.+)$/);
  if (conf && !trimmed.startsWith('spark-submit') && !trimmed.startsWith('gcloud')) {
    const [, key = '', space = '', val = ''] = conf;
    el.append(h('span', { class: 'tok-key', text: key }), space, h('span', { class: 'tok-val', text: val }));
    return el;
  }
  // CLI tokens: flags, key=value, placeholders, continuation slash
  const pattern = /(--[a-zA-Z0-9-]+)|([a-z][a-zA-Z0-9._-]+)=([^\s\\]+)|\b([A-Z][A-Z0-9_]{2,})\b|(\\$)/g;
  let last = 0;
  for (const match of line.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > last) el.append(line.slice(last, idx));
    const [full, flag, key, val, placeholder, slash] = match;
    if (flag) el.append(h('span', { class: 'tok-flag', text: flag }));
    else if (key && val !== undefined) {
      el.append(h('span', { class: 'tok-key', text: key }), '=', h('span', { class: 'tok-val', text: val }));
    } else if (placeholder) el.append(h('span', { class: 'tok-placeholder', text: placeholder }));
    else if (slash) el.append(h('span', { class: 'tok-punct', text: slash }));
    else el.append(full);
    last = idx + full.length;
  }
  if (last < line.length) el.append(line.slice(last));
  return el;
}

/**
 * @param {Actions} actions
 * @returns {{ el: HTMLDialogElement, open: () => void, update: (model: Model) => void }}
 */
export function createCommands(actions) {
  /** @type {Model | null} */
  let model = null;
  // Kept here, not in the shared state: it changes what is written for the cluster, so it starts
  // unticked every time the page loads.
  let clusterAssumed = false;

  const tabs = createSegmented({
    label: 'Format',
    options: [],
    onSelect: (value) => actions.setUi({ commandId: value }),
  });
  // A warning must not be missed by going straight to the commands, so it is repeated here with its fix.
  const alerts = h('ul', { class: 'code-alerts', 'aria-label': 'Warnings for this plan' });
  const code = h('code');
  const pre = h('pre', { class: 'code', tabindex: '0' }, code);
  const note = h('p', { class: 'code-note', hidden: true });
  const copyIcon = icon('copy');
  const copyText = h('span', { text: 'Copy' });
  let copyTimer = 0;
  const copy = h('button', { type: 'button', class: 'filled-button' }, copyIcon, copyText);
  const checkbox = h('input', { type: 'checkbox', id: 'include-defaults' });
  checkbox.addEventListener('change', () => actions.setUi({ includeDefaults: checkbox.checked }));
  const defaultsLabel = h('label', { class: 'checkbox', for: 'include-defaults' }, checkbox, 'Include defaults');
  const assumedBox = h('input', { type: 'checkbox', id: 'cluster-assumed' });
  assumedBox.addEventListener('change', () => {
    clusterAssumed = assumedBox.checked;
    if (model) draw(model);
  });
  const assumedLabel = h(
    'label',
    { class: 'checkbox', for: 'cluster-assumed', hidden: true },
    assumedBox,
    'Also write the values the tool assumed',
  );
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
      alerts,
      note,
      pre,
      h('div', { class: 'code-actions' }, defaultsLabel, assumedLabel, copy),
    ),
  );
  el.addEventListener('click', (event) => {
    if (event.target === el) el.close();
  });
  let text = '';
  copy.addEventListener('click', () => {
    actions.copy(text, 'Copied');
    window.clearTimeout(copyTimer);
    setIcon(copyIcon, 'check');
    copyText.textContent = 'Copied';
    copy.classList.add('is-copied');
    copyTimer = window.setTimeout(() => {
      setIcon(copyIcon, 'copy');
      copyText.textContent = 'Copy';
      copy.classList.remove('is-copied');
    }, 1800);
  });

  /** @param {Check} check */
  const createAlert = (check) =>
    h(
      'li',
      { class: 'code-alert' },
      icon('warning'),
      h('span', { class: 'code-alert-title' }),
      h('button', {
        type: 'button',
        class: 'tonal-button code-alert-fix',
        onclick: () => {
          const latest = model?.now.checks.find((item) => item.id === check.id);
          if (latest?.fix) actions.change(latest.fix.patch, { label: latest.fix.label });
          // The button may be gone now. Keep the keyboard inside the dialog, on what the fix changed.
          pre.focus();
        },
      }),
    );

  /** @param {Model} next */
  function draw(next) {
    const { inputs, settings, result, checks } = next.now;
    const commands = buildCommands(inputs, settings, next.ui.includeDefaults, result, { clusterAssumed });
    const active = commands.find((command) => command.id === next.ui.commandId) ?? commands[0];
    if (!active) return;
    tabs.setOptions(commands.map((command) => ({ value: command.id, label: command.label })));
    tabs.set(active.id);

    const serious = rankedWarnings(checks);
    alerts.hidden = serious.length === 0;
    reconcile(alerts, serious, (check) => check.id, createAlert, (item, check) => {
      item.classList.toggle('is-error', check.level === 'error' || kindOf(check) === 'memory');
      const svg = item.querySelector('svg');
      if (svg instanceof SVGSVGElement) setIcon(svg, check.level === 'error' ? 'error' : 'warning');
      const title = item.querySelector('.code-alert-title');
      if (title) setText(title, warningLine(check));
      const fix = item.querySelector('.code-alert-fix');
      if (fix instanceof HTMLElement) {
        fix.hidden = !check.fix;
        setText(fix, check.fix?.label ?? '');
      }
    });

    // Each tab has the one box that applies to it. Defaults are a matter for the job,
    // assumed values a matter for the cluster.
    const onCluster = active.id === CLUSTER_TAB;
    defaultsLabel.hidden = onCluster;
    assumedLabel.hidden = !onCluster;
    checkbox.checked = next.ui.includeDefaults;
    assumedBox.checked = clusterAssumed;
    note.hidden = !active.note;
    note.textContent = active.note ?? '';
    // One block per line with a hanging indent, so a wrapped line reads as one line, not two.
    // What is shown is what Copy takes: the warnings as comment lines, then the commands.
    const shown = withWarnings(active.code, checks);
    if (shown !== text) {
      code.replaceChildren(...shown.split('\n').map(renderCodeLine));
    }
    text = shown;
  }

  return {
    el,
    open() {
      el.showModal();
      // The highlight is placed by measuring, which only works once the dialog is visible.
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    },
    update(next) {
      model = next;
      if (!next.now.settings.length) {
        if (el.open) el.close();
        return;
      }
      draw(next);
    },
  };
}
