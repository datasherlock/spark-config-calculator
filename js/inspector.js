// @ts-check
/**
 * The side panel. Three views of the same result:
 * Explain (the part of the picture that is selected), Checks (risks and fixes), Settings (every value and why).
 */
import { createSegmented, h, icon, pulse, reconcile, reducedMotion, setIcon, setText } from './dom.js';
import { fieldFor, inputsForPart, inputsForSetting } from './fields.js';
import { fieldView } from './form.js';
import { TERM_FOR_PART } from './glossary.js';
import { PART_FOR_CHECK, PART_FOR_SETTING, describePart } from './parts.js';
import { sourceList } from './sources-view.js';
import { KIND_LABELS, derivation, kindOf } from './summary.js';
import { setTermText } from './terms-link.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./model.js').InspectorTab} InspectorTab
 * @typedef {import('./explain.js').Check} Check
 * @typedef {import('./explain.js').Setting} Setting
 * @typedef {import('./dom.js').IconName} IconName
 * @typedef {import('./sources.js').SourceId} SourceId
 * @typedef {import('./import.js').ImportFinding} ImportFinding
 */

/** @type {Record<Check['level'], { icon: IconName, label: string }>} */
const LEVELS = {
  error: { icon: 'error', label: 'Problem' },
  warn: { icon: 'warning', label: 'Warning' },
  info: { icon: 'info', label: 'Note' },
};

/**
 * Replaces the sources shown in a container only when the list changed.
 * @param {HTMLElement} container
 * @param {SourceId[]} ids
 */
function setSources(container, ids) {
  const key = ids.join(',');
  if (container.dataset.sources === key) return;
  container.dataset.sources = key;
  container.replaceChildren(...(ids.length ? [sourceList(ids)] : []));
}

/**
 * A short list of inputs, shown beside an explanation so the value can be changed where it is explained.
 * The rows are rebuilt only when the list of inputs changes.
 * @param {Actions} actions
 * @param {string} scope  id prefix, so these controls do not clash with the inputs panel
 */
function inlineInputs(actions, scope) {
  const el = h('div', { class: 'rows inline-inputs' });
  /** @type {{ el: HTMLElement, update: (model: Model) => void }[]} */
  let views = [];
  let shown = '';
  return {
    el,
    /**
     * @param {import('./fields.js').InputKey[]} keys
     * @param {Model} model
     * @returns {boolean} true when at least one input is visible
     */
    update(keys, model) {
      const signature = keys.join(',');
      if (signature !== shown) {
        shown = signature;
        views = keys.map((key) => fieldView(fieldFor(key), actions, scope));
        el.replaceChildren(...views.map((view) => view.el));
      }
      for (const view of views) view.update(model);
      return views.some((view) => !view.el.hidden);
    },
  };
}

/**
 * One check, as a card with its fix.
 * @param {Actions} actions
 * @param {() => Check[]} current  the checks of the latest result
 */
function checkCard(actions, current) {
  return {
    /** @param {Check} check */
    create(check) {
      const fix = h('button', {
        type: 'button',
        class: 'tonal-button check-fix',
        onclick: (/** @type {Event} */ event) => {
          event.stopPropagation();
          const latest = current().find((item) => item.id === check.id);
          if (latest?.fix) actions.change(latest.fix.patch, { label: latest.fix.label });
        },
      });
      return h(
        'li',
        { class: 'check' },
        h('span', { class: 'check-icon' }, icon('info')),
        h(
          'div',
          { class: 'check-body' },
          h('span', { class: 'check-level' }),
          h('h3', { class: 'check-title' }),
          h('p', { class: 'check-text' }),
          fix,
          h('details', { class: 'why' }, h('summary', null, 'Source', icon('chevron')), h('div', { class: 'why-sources' })),
        ),
      );
    },
    /**
     * @param {HTMLElement} item
     * @param {Check} check
     */
    update(item, check) {
      const level = LEVELS[check.level];
      for (const name of /** @type {const} */ (['error', 'warn', 'info'])) {
        item.classList.toggle(`is-${name}`, name === check.level);
      }
      const svg = item.querySelector('.check-icon svg');
      if (svg instanceof SVGSVGElement) setIcon(svg, level.icon);
      const body = /** @type {HTMLElement} */ (item.querySelector('.check-body'));
      const [levelEl, title, text, fix, why] = /** @type {HTMLElement[]} */ (Array.from(body.children));
      // A warning says what it can do to the job. A note stays a note.
      const kind = check.level === 'info' ? null : kindOf(check);
      if (levelEl) setText(levelEl, kind && kind !== 'setup' ? (KIND_LABELS[kind] ?? level.label) : level.label);
      item.classList.toggle('is-memory', kind === 'memory');
      if (title) setText(title, check.title);
      if (text) setTermText(text, check.text);
      if (fix) {
        fix.hidden = !check.fix;
        setText(fix, check.fix?.label ?? '');
      }
      if (why) {
        why.hidden = check.sources.length === 0;
        const sources = why.querySelector('.why-sources');
        if (sources instanceof HTMLElement) setSources(sources, check.sources);
      }
    },
  };
}

/**
 * @param {Actions} actions
 * @param {{ getImportedFindings?: () => ImportFinding[], onDismissImported?: () => void }} [extras]
 * @returns {{ el: HTMLElement, update: (model: Model) => void }}
 */
export function createInspector(actions, extras = {}) {
  /** @type {Model | null} */
  let model = null;
  const checksNow = () => model?.now.checks ?? [];
  const cards = checkCard(actions, checksNow);

  const tabs = createSegmented({
    label: 'Details',
    className: 'is-tabs',
    options: [
      { value: 'explain', label: 'Explain' },
      { value: 'checks', label: 'Checks' },
      { value: 'settings', label: 'Settings' },
    ],
    onSelect: (value) => actions.setUi({ tab: /** @type {InspectorTab} */ (value) }),
  });

  // ----- Explain -----
  // It opens on how the whole answer was worked out. A click on the picture swaps that for one part.
  /** @type {import('./parts.js').PartId} */
  let shownPart = 'container';
  const chainTitle = h('h2', { class: 'chain-title', text: 'How the answer was worked out' });
  const chain = h('ol', { class: 'chain' });
  const back = h(
    'button',
    {
      type: 'button',
      class: 'text-button chain-back',
      title: 'Back to the five steps behind the answer',
      onclick: () => actions.selectPart('answer'),
    },
    icon('chevron'),
    'How the answer was worked out',
  );
  // In the worked answer the quotes wait behind one line, so the five steps and their controls fit the panel.
  const answerSources = h('div', { class: 'why-sources' });
  const answerWhy = h(
    'details',
    { class: 'why chain-why' },
    h('summary', null, 'Where this comes from', icon('chevron')),
    answerSources,
  );
  const more = h('button', {
    type: 'button',
    class: 'text-button chain-more',
    onclick: () => actions.selectPart(shownPart),
  });
  const swatch = h('span', { class: 'swatch', 'aria-hidden': 'true' });
  const title = h('h2', { class: 'explain-title' });
  const what = h('button', {
    type: 'button',
    class: 'text-button what-button',
    text: 'What is this?',
    onclick: () => actions.openTerm(TERM_FOR_PART[shownPart]),
  });
  const value = h('p', { class: 'explain-value' });
  const text = h('p', { class: 'explain-text' });
  const partChecks = h('ul', { class: 'checks is-inline' });
  const controlsHead = h('h3', { class: 'section-label', text: 'Change it here' });
  const controls = inlineInputs(actions, 'x-');
  const partSettings = h('ul', { class: 'explain-settings' });
  const settingsHead = h('h3', { class: 'section-label', text: 'Set by' });
  const sourcesHead = h('h3', { class: 'section-label', text: 'Where this comes from' });
  const sources = h('div', { class: 'explain-sources' });
  const hint = h('p', { class: 'explain-hint', text: 'Click any part of the picture to see what it is and why it has that size.' });
  const explain = h(
    'div',
    { class: 'inspector-view', id: 'view-explain' },
    chainTitle,
    chain,
    back,
    h('div', { class: 'explain-head' }, swatch, title, what),
    value,
    text,
    controlsHead,
    controls.el,
    partChecks,
    settingsHead,
    partSettings,
    sourcesHead,
    sources,
    answerWhy,
    more,
    hint,
  );

  // ----- Checks -----
  const importedHead = h(
    'div',
    { class: 'imported-head' },
    h('h3', { class: 'section-label imported-heading', text: 'From your pasted config' }),
    h('button', {
      type: 'button',
      class: 'text-button imported-dismiss',
      text: 'Dismiss',
      onclick: () => extras.onDismissImported?.(),
    }),
  );
  const importedList = h('ul', { class: 'checks imported-checks' });
  const importedSection = h(
    'section',
    { class: 'imported-section', 'aria-label': 'From your pasted config', hidden: true },
    importedHead,
    importedList,
  );
  let importedSignature = '';

  /**
   * Renders one pasted-config finding in the Checks tab with optional copyable flag tip and doc links.
   * @param {ImportFinding} finding
   * @returns {HTMLElement}
   */
  const renderImportedFinding = (finding) => {
    const level = LEVELS[finding.level];
    const bodyChildren = [
      h('span', { class: 'check-level', text: level.label }),
      h('h4', { class: 'check-title', text: finding.title }),
      h('p', { class: 'check-text', text: finding.text }),
    ];
    if (finding.tip) {
      const tipText = finding.tip;
      const copyIcon = icon('copy');
      const copyLabel = h('span', { text: 'Copy' });
      let copyTimer = 0;
      const copyBtn = h(
        'button',
        {
          type: 'button',
          class: 'text-button imported-tip-copy',
          'aria-label': 'Copy suggested flag',
          onclick: () => {
            actions.copy(tipText, 'Suggested flag copied.');
            window.clearTimeout(copyTimer);
            setIcon(copyIcon, 'check');
            copyLabel.textContent = 'Copied';
            copyBtn.classList.add('is-copied');
            copyTimer = window.setTimeout(() => {
              setIcon(copyIcon, 'copy');
              copyLabel.textContent = 'Copy';
              copyBtn.classList.remove('is-copied');
            }, 1400);
          },
        },
        copyIcon,
        copyLabel,
      );
      bodyChildren.push(h('div', { class: 'imported-tip' }, h('code', { text: tipText }), copyBtn));
    }
    if (finding.sources.length) {
      bodyChildren.push(
        h('details', { class: 'why' }, h('summary', null, 'Source', icon('chevron')), h('div', { class: 'why-sources' }, sourceList(finding.sources))),
      );
    }
    return h(
      'li',
      { class: `check is-${finding.level}` },
      h('span', { class: 'check-icon' }, icon(level.icon)),
      h('div', { class: 'check-body' }, ...bodyChildren),
    );
  };

  const checkList = h('ul', { class: 'checks' });
  const noChecks = h('p', { class: 'empty', text: 'Nothing to flag for these inputs.' });
  const checks = h('div', { class: 'inspector-view', id: 'view-checks' }, importedSection, checkList, noChecks);

  // ----- Settings -----
  const settingList = h('ul', { class: 'settings' });
  const getConfig = h(
    'button',
    { type: 'button', class: 'filled-button settings-get', onclick: actions.openCommands },
    icon('code'),
    'Get the commands',
  );
  const settings = h('div', { class: 'inspector-view', id: 'view-settings' }, settingList, getConfig);

  const body = h('div', { class: 'panel-body inspector-body' }, explain, checks, settings);
  const el = h('aside', { class: 'panel inspector', 'aria-label': 'Details' }, h('div', { class: 'panel-head' }, tabs.el), body);

  /**
   * A setting row, used in the Settings list.
   * @param {Setting} setting
   */
  const createSetting = (setting) => {
    const panelId = `why-${setting.key.replace(/\W/g, '-')}`;
    const row = h(
      'button',
      {
        type: 'button',
        class: 'setting-row',
        'aria-expanded': 'false',
        'aria-controls': panelId,
        onclick: () => actions.setUi({ openSetting: model?.ui.openSetting === setting.key ? '' : setting.key }),
      },
      h('span', { class: 'setting-main' }, h('span', { class: 'setting-label' }), h('code', { class: 'setting-key', text: setting.key })),
      h('span', { class: 'setting-side' }, h('code', { class: 'setting-value' }), h('span', { class: 'setting-meta' })),
      icon('chevron'),
    );
    const item = h(
      'li',
      { class: 'setting' },
      row,
      h(
        'div',
        { class: 'collapsible', id: panelId },
        h('div', { class: 'collapsible-inner' }, h('div', { class: 'setting-detail' }, h('p', { class: 'setting-why' }), h('div', { class: 'setting-inputs' }), h('div', { class: 'why-sources' }))),
      ),
    );
    const lit = PART_FOR_SETTING[setting.key];
    if (lit) {
      item.addEventListener('pointerenter', () => actions.highlight(lit));
      item.addEventListener('pointerleave', () => actions.highlight(null));
    }
    return item;
  };

  // The inputs behind the setting whose reason is open.
  const settingInputs = inlineInputs(actions, 's-');

  return {
    el,
    update(next) {
      model = next;
      const { now, baseline, ui } = next;
      const imported = extras.getImportedFindings?.() ?? [];
      const seriousChecks = now.checks.filter((check) => check.level !== 'info');
      const importedWarns = imported.filter((finding) => finding.level === 'warn').length;
      const serious = seriousChecks.length + importedWarns;
      const totalChecks = now.checks.length + imported.length;
      const hasMemory = seriousChecks.some((check) => check.level === 'error' || kindOf(check) === 'memory');
      tabs.setOptions([
        { value: 'explain', label: 'Explain' },
        { value: 'checks', label: totalChecks ? `Checks ${totalChecks}` : 'Checks' },
        { value: 'settings', label: 'Settings' },
      ]);
      tabs.set(ui.tab);
      tabs.el.classList.toggle('has-warning', serious > 0);
      tabs.el.classList.toggle('has-memory', hasMemory);
      explain.hidden = ui.tab !== 'explain';
      checks.hidden = ui.tab !== 'checks';
      settings.hidden = ui.tab !== 'settings';

      // Explain
      const steps = derivation(now);
      const stepIndex = Math.min(ui.step, steps.length - 1);
      const step = ui.part === 'answer' ? steps[stepIndex] : undefined;
      shownPart = step ? step.part : ui.part === 'answer' ? 'container' : ui.part;
      const answering = Boolean(step);
      chainTitle.hidden = chain.hidden = more.hidden = !answering;
      back.hidden = answering || steps.length === 0;
      reconcile(
        chain,
        answering ? steps.map((item, index) => ({ ...item, index })) : [],
        (item) => String(item.index),
        (item) => {
          const stepButton = h(
            'button',
            {
              type: 'button',
              class: 'chain-step',
              dataset: { part: item.part },
              onclick: () => actions.setUi({ step: item.index }),
            },
            h('span', { class: 'chain-number', 'aria-hidden': 'true', text: String(item.index + 1) }),
            h('span', { class: 'chain-text' }, h('span', { class: 'chain-result' }), h('span', { class: 'chain-detail' })),
          );
          const preview = () => {
            const part = /** @type {import('./parts.js').PartId | undefined} */ (stepButton.dataset.part);
            if (part) actions.highlight(part);
          };
          stepButton.addEventListener('pointerenter', preview);
          stepButton.addEventListener('pointerleave', () => actions.highlight(null));
          stepButton.addEventListener('focus', preview);
          stepButton.addEventListener('blur', () => actions.highlight(null));
          return h('li', null, stepButton);
        },
        (item, data) => {
          const button = /** @type {HTMLElement | null} */ (item.querySelector('.chain-step'));
          const current = data.index === stepIndex;
          if (button) button.dataset.part = data.part;
          button?.classList.toggle('is-current', current);
          if (current) button?.setAttribute('aria-current', 'step');
          else button?.removeAttribute('aria-current');
          const result = item.querySelector('.chain-result');
          const detail = item.querySelector('.chain-detail');
          if (result && setText(result, data.title) && !current) pulse(result, 'is-changed');
          if (detail) setText(detail, data.detail);
        },
      );
      const info = describePart(shownPart, now);
      const related = now.checks.filter((check) => PART_FOR_CHECK[check.id] === shownPart);
      for (const node of [what, value, text, settingsHead, partSettings, sourcesHead, sources, hint]) node.hidden = !info;
      if (info) {
        swatch.className = `swatch tone-${info.tone}`;
        setText(title, info.title);
        if (setText(value, info.value)) pulse(value, 'is-changed');
        setTermText(text, info.text);
        const editable = controls.update(step ? step.inputs : inputsForPart(shownPart, now.inputs), next);
        controlsHead.hidden = controls.el.hidden = !editable;
        setText(controlsHead, answering ? `Step ${stepIndex + 1} · change it here` : 'Change it here');
        setText(more, `More about ${info.title.toLowerCase()}`);
        const rows = now.settings.filter((setting) => info.settings.includes(setting.key));
        settingsHead.hidden = partSettings.hidden = rows.length === 0;
        reconcile(
          partSettings,
          rows,
          (setting) => setting.key,
          (setting) =>
            h(
              'li',
              null,
              h(
                'button',
                {
                  type: 'button',
                  class: 'chip-row',
                  title: 'Show the reason for this setting',
                  onclick: () => actions.setUi({ tab: 'settings', openSetting: setting.key }),
                },
                h('code', { class: 'chip-key', text: setting.key }),
                h('code', { class: 'chip-value' }),
              ),
            ),
          (item, setting) => {
            const chipValue = item.querySelector('.chip-value');
            if (chipValue) setText(chipValue, setting.value);
          },
        );
        sourcesHead.hidden = sources.hidden = info.sources.length === 0;
        setSources(sources, info.sources);
        // The worked answer keeps to the steps, the controls and the sources. The rest is one click away.
        if (answering) {
          for (const node of [swatch, title, what, value, text, settingsHead, partSettings, hint, sourcesHead, sources]) {
            node.hidden = true;
          }
          setSources(answerSources, info.sources);
        } else swatch.hidden = title.hidden = false;
        answerWhy.hidden = !answering || info.sources.length === 0;
      } else {
        swatch.className = 'swatch tone-idle';
        setText(title, 'No layout to explain');
        swatch.hidden = title.hidden = false;
        answerWhy.hidden = true;
        controlsHead.hidden = controls.el.hidden = true;
      }
      reconcile(partChecks, related, (check) => check.id, cards.create, cards.update);
      partChecks.hidden = related.length === 0;

      // Checks
      importedSection.hidden = imported.length === 0;
      const nextImportedSig = imported.map((item) => `${item.id}:${item.level}:${item.title}:${item.text}:${item.tip ?? ''}`).join('|');
      if (nextImportedSig !== importedSignature) {
        importedSignature = nextImportedSig;
        importedList.replaceChildren(...imported.map(renderImportedFinding));
      }
      noChecks.hidden = totalChecks > 0;
      reconcile(
        checkList,
        now.checks,
        (check) => check.id,
        (check) => {
          const item = cards.create(check);
          const lit = PART_FOR_CHECK[check.id];
          if (lit) {
            item.addEventListener('pointerenter', () => actions.highlight(lit));
            item.addEventListener('pointerleave', () => actions.highlight(null));
          }
          return item;
        },
        cards.update,
      );

      // Settings
      getConfig.hidden = now.settings.length === 0;
      const before = new Map((baseline?.settings ?? []).map((setting) => [setting.key, setting.value]));
      const baselineName = baseline?.name ?? '';
      reconcile(settingList, now.settings, (setting) => setting.key, createSetting, (item, setting, isNew) => {
        const open = ui.openSetting === setting.key;
        item.classList.toggle('is-default', setting.isDefault);
        item.classList.toggle('is-open', open);
        item.querySelector('.setting-row')?.setAttribute('aria-expanded', String(open));
        const panel = item.querySelector('.collapsible');
        if (panel instanceof HTMLElement) {
          panel.classList.toggle('is-open', open);
          panel.inert = !open;
        }
        const label = item.querySelector('.setting-label');
        const settingValue = item.querySelector('.setting-value');
        const meta = item.querySelector('.setting-meta');
        const why = item.querySelector('.setting-why');
        const whySources = item.querySelector('.why-sources');
        if (label) setText(label, setting.label);
        if (settingValue && setText(settingValue, setting.value) && !isNew) pulse(settingValue, 'is-changed');
        if (meta) {
          const was = before.get(setting.key);
          const notes = [];
          if (baselineName && was !== undefined && was !== setting.value) notes.push(`${baselineName}: ${was}`);
          if (baselineName && was === undefined) notes.push(`not in ${baselineName}`);
          if (setting.isDefault) notes.push(setting.defaultNote ?? 'Spark default');
          setText(meta, notes.join(' · '));
        }
        if (why instanceof HTMLElement) setTermText(why, setting.why);
        if (whySources instanceof HTMLElement) setSources(whySources, setting.sources);
        const slot = item.querySelector('.setting-inputs');
        if (open && slot instanceof HTMLElement) {
          if (settingInputs.el.parentElement !== slot) slot.replaceChildren(settingInputs.el);
          slot.hidden = !settingInputs.update(inputsForSetting(setting.key, now.inputs), next);
        }
      });
      if (ui.tab === 'settings' && ui.openSetting) {
        const openItem = settingList.querySelector('.setting.is-open');
        if (openItem instanceof HTMLElement && openItem.dataset.scrolled !== ui.openSetting) {
          for (const item of Array.from(settingList.children)) delete (/** @type {HTMLElement} */ (item).dataset.scrolled);
          openItem.dataset.scrolled = ui.openSetting;
          requestAnimationFrame(() =>
            openItem.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }),
          );
        }
      }
    },
  };
}
