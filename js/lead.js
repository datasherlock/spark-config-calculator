// @ts-check
/**
 * The band across the top: the cluster and the job as one sentence, and the answer beside it.
 * Each blank in the sentence opens the control for that input. Everything else is one click
 * away in the full list of inputs, or on the picture.
 */
import { h, icon, setIcon, setText, tweenNumber } from './dom.js';
import { EXAMPLES, matchesExample } from './examples.js';
import { flash } from './flash.js';
import { FIELDS, fieldFor } from './fields.js';
import { fieldView, nodePresets } from './form.js';
import { int, percent, plural, size, trim } from './format.js';
import {
  assumedClusterValues,
  assumedText,
  headlineStatus,
  executorSpread,
  sentenceParts,
} from './summary.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./fields.js').InputKey} InputKey
 * @typedef {import('./summary.js').BlankId} BlankId
 * @typedef {{ el: HTMLElement, update: (model: Model) => void }} View
 * @typedef {View & { openBlank: (id: BlankId, anchor: HTMLElement) => void, flash: (keys: InputKey[]) => void }} LeadView
 */

/**
 * @param {number} now
 * @param {number} before
 * @param {string} name
 * @param {(n: number) => string} format
 */
function deltaText(now, before, name, format) {
  if (now === before) return `same as ${name}`;
  const diff = now - before;
  return `${diff > 0 ? '+' : '−'}${format(Math.abs(diff))} vs ${name}`;
}

/** @param {number} mb */
function sizeParts(mb) {
  if (mb >= 1024) return { value: mb / 1024, unit: 'GB', digits: mb >= 10240 ? 1 : 2 };
  return { value: mb, unit: 'MB', digits: 0 };
}

/** What each blank is called when read out, and what its pop-over is titled. */
/** @type {Record<BlankId, string>} */
const BLANK_TITLES = {
  manager: 'Where it runs',
  workers: 'Worker nodes',
  node: 'Size of one node',
  language: 'Language of the job',
  data: 'Data one job reads',
  skew: 'Skew after a join',
  expansion: 'Size in memory',
  cache: 'Caching',
};

/** The blank of the sentence that shows each input. */
/** @type {Partial<Record<InputKey, BlankId>>} */
const BLANK_FOR_KEY = {
  manager: 'manager',
  workers: 'workers',
  nodeCores: 'node',
  nodeMemGb: 'node',
  language: 'language',
  dataGb: 'data',
};

/**
 * @param {Actions} actions
 * @returns {LeadView}
 */
export function createLead(actions) {
  /** @type {Model | null} */
  let model = null;

  // ----- the pop-over behind the blanks: one panel, one section per blank -----
  /** @type {View[]} */
  const views = [];
  /** @param {InputKey} key */
  const row = (key) => {
    const view = fieldView(fieldFor(key), actions, 'q-');
    views.push(view);
    return view.el;
  };
  const presets = nodePresets(actions);
  views.push(presets);
  const exampleButtons = EXAMPLES.map((example) =>
    h('button', {
      type: 'button',
      class: 'example-chip',
      text: example.name,
      title: example.about,
      'aria-pressed': 'false',
      onclick: () => {
        panel.hidePopover();
        actions.change(example.patch, { label: `Example: ${example.name}`, flash: true });
      },
    }),
  );
  const exampleChips = h(
    'div',
    { class: 'examples', role: 'group', 'aria-label': 'Start from an example job' },
    h('span', { class: 'examples-label', text: 'Or try' }),
    ...exampleButtons,
  );
  /** @type {Record<BlankId, HTMLElement>} */
  const sections = {
    manager: h('div', { class: 'rows' }, row('manager')),
    workers: h('div', { class: 'rows' }, row('workers')),
    node: h('div', { class: 'rows' }, presets.el, row('nodeCores'), row('nodeMemGb')),
    language: h('div', { class: 'rows' }, row('language')),
    data: h('div', { class: 'rows' }, row('dataGb'), exampleChips),
    skew: h('div', { class: 'rows' }, row('skew')),
    expansion: h('div', { class: 'rows' }, row('expansion')),
    cache: h('div', { class: 'rows' }, row('cacheData')),
  };
  const panelTitle = h('h2', { class: 'popover-title' });
  const panel = h(
    'div',
    { class: 'popover-panel blank-panel', id: 'blank-panel', popover: 'auto' },
    panelTitle,
    ...Object.values(sections),
  );
  /** @type {HTMLElement | null} */
  let opener = null;
  panel.addEventListener('toggle', (event) => {
    const open = /** @type {ToggleEvent} */ (event).newState === 'open';
    opener?.setAttribute('aria-expanded', String(open));
    // Closed with the keyboard: go back to the blank, so Tab carries on along the sentence.
    if (!open && opener && panel.contains(document.activeElement)) opener.focus();
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    panel.hidePopover();
    opener?.focus();
  });
  window.addEventListener('resize', () => {
    if (panel.matches(':popover-open')) panel.hidePopover();
  });

  /**
   * @param {BlankId} id
   * @param {HTMLElement} anchor
   */
  const openBlank = (id, anchor) => {
    if (panel.matches(':popover-open')) {
      const same = opener === anchor;
      panel.hidePopover();
      if (same) return;
    }
    for (const [key, section] of Object.entries(sections)) section.hidden = key !== id;
    panelTitle.textContent = BLANK_TITLES[id];
    opener = anchor;
    panel.showPopover();
    const box = anchor.getBoundingClientRect();
    const margin = 12;
    panel.style.left = `${Math.round(Math.max(margin, Math.min(box.left, window.innerWidth - panel.offsetWidth - margin)))}px`;
    panel.style.top = `${Math.round(Math.min(box.bottom + 8, window.innerHeight - panel.offsetHeight - margin))}px`;
    const first =
      sections[id].querySelector('input, [role="radio"][aria-checked="true"], .preset[aria-pressed="true"]') ??
      sections[id].querySelector('button:not(.info-button)');
    if (first instanceof HTMLElement) first.focus({ preventScroll: true });
  };

  // ----- the sentence -----
  const sentence = h('p', { class: 'sentence' });
  let sentenceKey = '';
  /** @type {Map<BlankId, HTMLButtonElement>} */
  const blanks = new Map();
  /** @param {BlankId} id */
  const blankButton = (id) => {
    let button = blanks.get(id);
    if (!button) {
      const made = h('button', {
        type: 'button',
        class: 'blank',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        'aria-controls': 'blank-panel',
        onclick: () => openBlank(id, made),
      });
      blanks.set(id, made);
      button = made;
    }
    return button;
  };
  const allInputsLabel = h('span');
  const allInputs = h(
    'button',
    {
      type: 'button',
      class: 'text-button lead-all',
      title: 'Open the full list of inputs',
      onclick: () => actions.openInputs(),
    },
    icon('tune'),
    allInputsLabel,
  );
  const ask = h(
    'div',
    { class: 'lead-ask', id: 'lead-ask', tabindex: '-1' },
    h('h2', { class: 'lead-label', text: 'Your cluster and job' }),
    sentence,
    h('p', { class: 'lead-more' }, allInputs, h('span', { class: 'lead-hint', text: 'or click any box in the picture to change it' })),
  );

  // ----- the answer -----
  const stat = (/** @type {string} */ label) => {
    const number = h('span', { class: 'stat-number' });
    const unit = h('span', { class: 'stat-unit' });
    const caption = h('span', { class: 'stat-label', text: label });
    const delta = h('span', { class: 'stat-delta' });
    const el = h('span', { class: 'stat' }, h('span', { class: 'stat-value' }, number, unit), caption, delta);
    return { el, number, unit, caption, delta };
  };
  const executors = stat('executors');
  const cores = stat('cores each');
  const memory = stat('memory each');
  const times = () => h('span', { class: 'stat-times', 'aria-hidden': 'true', text: '×' });
  // The three numbers are one answer. Clicking it shows how it was worked out.
  const stats = h(
    'button',
    {
      type: 'button',
      class: 'stats',
      title: 'How the answer was worked out',
      onclick: () => {
        actions.selectPart('answer');
        actions.setUi({ pane: 'details' });
      },
    },
    executors.el,
    times(),
    cores.el,
    times(),
    memory.el,
  );
  const meter = (/** @type {string} */ label) => {
    const detail = h('span', { class: 'meter-detail' });
    const share = h('span');
    const value = h('span', { class: 'meter-value' }, detail, share);
    const fill = h('div', { class: 'meter-fill' });
    const el = h(
      'div',
      { class: 'meter' },
      h('div', { class: 'meter-head' }, h('span', { text: label }), value),
      h('div', { class: 'meter-track' }, fill),
    );
    return { el, detail, share, fill };
  };
  const memoryMeter = meter('Memory used');
  const coreMeter = meter('Cores used');

  // One line under the numbers says what the numbers alone do not: whether anything needs
  // attention, how much of the cluster the tool had to assume, and how the count adds up.
  /** @type {InputKey[]} */
  let assumedKeys = [];
  const warningIcon = icon('check');
  const warningLabel = h('span', { class: 'status-text' });
  const warningMore = h('span', { class: 'status-more' });
  const warnings = h(
    'button',
    {
      type: 'button',
      class: 'status-item status-warnings',
      title: 'Open Checks',
      onclick: () => actions.setUi({ tab: 'checks', pane: 'details' }),
    },
    warningIcon,
    warningLabel,
    warningMore,
  );
  const assumedLabel = h('span');
  const assumed = h(
    'button',
    {
      type: 'button',
      class: 'status-item status-assumed',
      title: 'Facts about the cluster that nobody entered. Click to see them and enter the real values.',
      onclick: () => actions.revealInputs('cluster', assumedKeys),
    },
    assumedLabel,
  );
  const spreadFull = h('span', { class: 'spread-full', 'aria-hidden': 'true' });
  const spreadShort = h('span', { class: 'spread-short', 'aria-hidden': 'true' });
  const spread = h(
    'button',
    {
      type: 'button',
      class: 'status-item status-spread',
      title: 'How the executor count adds up. Click for the reason.',
      onclick: () => {
        actions.selectPart('cluster');
        actions.setUi({ pane: 'details' });
      },
    },
    spreadFull,
    spreadShort,
  );
  const status = h('div', { class: 'status-line' }, warnings, assumed, spread);
  const blocked = h(
    'button',
    {
      type: 'button',
      class: 'lead-blocked',
      hidden: true,
      onclick: () => actions.setUi({ tab: 'checks', pane: 'details' }),
    },
    icon('error'),
    h('span', null, h('strong', { text: 'No layout fits these inputs.' }), ' The problem and a way out are under Checks.'),
  );
  const answer = h(
    'div',
    { class: 'lead-answer', 'aria-live': 'polite' },
    h('h2', { class: 'lead-label', text: 'Run it with' }),
    stats,
    status,
    blocked,
  );
  const meters = h('div', { class: 'meters' }, memoryMeter.el, coreMeter.el);
  const arrow = h('span', { class: 'lead-arrow', 'aria-hidden': 'true', text: '→' });

  const el = h(
    'section',
    { class: 'lead', 'aria-label': 'Your cluster and job, and the answer' },
    ask,
    arrow,
    answer,
    meters,
    panel,
  );

  return {
    el,
    openBlank,
    flash(keys) {
      for (const key of keys) {
        const id = BLANK_FOR_KEY[key];
        if (id) flash(blanks.get(id));
      }
    },
    update(next) {
      model = next;
      const { now, baseline } = next;
      const { result, inputs } = now;
      const { executor: plan, layout, usage, resolved: r } = result;

      // Sentence. The buttons are kept, so focus and the open pop-over survive a change.
      const parts = sentenceParts(inputs);
      const key = parts.map((part) => `${part.blank ?? ''}|${part.text}`).join('¦');
      if (key !== sentenceKey) {
        sentenceKey = key;
        sentence.replaceChildren(
          ...parts.map((part) => {
            if (!part.blank) return h('span', { text: part.text });
            const button = blankButton(part.blank);
            button.textContent = part.text;
            button.classList.toggle('is-empty', Boolean(part.empty));
            button.setAttribute('aria-label', `${BLANK_TITLES[part.blank]}: ${part.text}. Change it`);
            return button;
          }),
        );
      }
      for (const view of views) view.update(next);
      EXAMPLES.forEach((example, index) => {
        exampleButtons[index]?.setAttribute('aria-pressed', String(matchesExample(example, inputs)));
      });
      const shown = FIELDS.filter((field) => !field.show || field.show(inputs)).length;
      setText(allInputsLabel, `All ${int(shown)} inputs`);
      allInputs.setAttribute('aria-expanded', String(next.ui.inputs !== 'closed'));

      const ok = Boolean(plan && layout && usage);
      stats.hidden = status.hidden = meters.hidden = !ok;
      blocked.hidden = ok;
      if (!plan || !layout || !usage) return;

      tweenNumber(executors.number, layout.executors, int);
      // With scaling on the count is a ceiling. On a shared cluster the queue decides how many the job gets.
      executors.caption.textContent = inputs.dynamicAllocation || inputs.sharedCluster ? 'executors, up to' : 'executors';
      tweenNumber(cores.number, plan.cores, int);
      cores.caption.textContent = plan.cores === 1 ? 'core each' : 'cores each';
      // Tween in MB so crossing the 1024 MB boundary updates the unit synchronously without flashing wrong magnitudes.
      tweenNumber(memory.number, plan.heapMb, (mb) => {
        const parts = sizeParts(mb);
        setText(memory.unit, parts.unit);
        return trim(parts.value, parts.digits);
      });
      const base = baseline?.result;
      if (baseline && base?.executor && base.layout) {
        executors.delta.textContent = deltaText(layout.executors, base.layout.executors, baseline.name, int);
        cores.delta.textContent = deltaText(plan.cores, base.executor.cores, baseline.name, int);
        memory.delta.textContent = deltaText(plan.heapMb, base.executor.heapMb, baseline.name, size);
      } else {
        executors.delta.textContent = cores.delta.textContent = memory.delta.textContent = '';
      }
      memoryMeter.detail.textContent = `${size(usage.memUsedMb)}/${size(usage.memTotalMb)} · `;
      memoryMeter.el.title = `${plural(r.workers, 'node')} × ${size(r.usableMemMb)} offered to ${r.onYarn ? 'YARN' : 'pods'} = ${size(usage.memTotalMb)}. The nodes have ${size(r.workers * r.ramMb)} in all.`;
      memoryMeter.share.textContent = percent(usage.memUsedMb, usage.memTotalMb);
      memoryMeter.fill.style.transform = `scaleX(${Math.min(1, usage.memUsedMb / usage.memTotalMb)})`;
      coreMeter.detail.textContent = `${int(usage.coresUsed)}/${int(usage.coresTotal)} · `;
      coreMeter.share.textContent = percent(usage.coresUsed, usage.coresTotal);
      coreMeter.fill.style.transform = `scaleX(${Math.min(1, usage.coresUsed / usage.coresTotal)})`;
      coreMeter.el.classList.toggle('is-over', usage.coresUsed > usage.coresTotal);

      // Notes stay quiet: a count. A warning is named, and says what it can do to the job.
      const state = headlineStatus(now.checks);
      setText(warningLabel, state.tone === 'ok' && state.notes ? `${state.text} · ${state.notes}` : state.text);
      setText(warningMore, [state.more, state.tone === 'ok' ? '' : state.notes].filter(Boolean).join(' · '));
      warningMore.hidden = warningMore.textContent === '';
      setIcon(warningIcon, state.tone === 'ok' ? 'check' : 'warning');
      warnings.classList.toggle('has-warning', state.tone !== 'ok');
      warnings.classList.toggle('is-memory', state.tone === 'memory');
      warnings.title = state.tone === 'ok' ? 'Open Checks' : `${state.text}. Open Checks`;
      assumedKeys = assumedClusterValues(inputs);
      assumed.hidden = assumedKeys.length === 0;
      setText(assumedLabel, assumedText(assumedKeys.length));
      const spreadText = executorSpread(result);
      spread.hidden = !spreadText;
      setText(spreadFull, spreadText ?? '');
      setText(spreadShort, spreadText ? spreadText.replace(/\s*nodes?\s*×\s*/g, '×') : '');
      if (spreadText) spread.setAttribute('aria-label', `${spreadText}. Click for how the executor count adds up.`);
    },
  };
}
