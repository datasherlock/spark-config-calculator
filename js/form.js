// @ts-check
/** The inputs panel: compact rows, built once from fields.js and updated in place. */
import { DEFAULT_INPUTS } from './engine.js';
import { createSegmented, h, icon, reducedMotion } from './dom.js';
import { flash } from './flash.js';
import { GROUPS, NODE_PRESETS, fieldFor, resolveText, switchPlatform } from './fields.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./engine.js').Result} Result
 * @typedef {import('./fields.js').Field} Field
 * @typedef {import('./fields.js').NumberField} NumberField
 * @typedef {import('./fields.js').ChoiceField} ChoiceField
 * @typedef {import('./fields.js').ToggleField} ToggleField
 * @typedef {import('./fields.js').InputKey} InputKey
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {{ el: HTMLElement, update: (model: Model) => void }} View
 */

/** What "auto" currently works out to, per field, so the form can show it. */
/** @type {Partial<Record<InputKey, (result: Result) => number | null>>} */
const AUTO_VALUE = {
  usableMemMb: (result) => result.resolved.usableMemMb,
  usableCores: (result) => result.resolved.usableCores,
  maxAllocMb: (result) => result.resolved.maxAllocMb,
  maxAllocVcores: (result) => result.resolved.maxAllocVcores,
  executorCores: (result) => result.resolved.executorCores,
  overheadFactor: (result) => result.resolved.overheadFactor,
  executorMemMb: (result) => result.executor?.heapMb ?? null,
  executorCount: (result) => result.layout?.maxExecutors ?? null,
};

/**
 * @param {number} value  in state units
 * @param {NumberField} field
 */
function toText(value, field) {
  return String(Number((value / (field.scale ?? 1)).toFixed(2)));
}

/**
 * The label side of a row, with its "about" button. Hovering or focusing the row lights up
 * the part of the picture the input changes.
 * @param {Field} field
 * @param {Actions} actions
 * @param {() => Inputs} current
 * @param {string} scope  prefix for element ids, so the same input can be shown in two places
 */
function rowShell(field, actions, current, scope) {
  const labelId = `label-${scope}${field.key}`;
  const label = h('label', { id: labelId, for: `f-${scope}${field.key}`, class: 'row-label' });
  const info = h(
    'button',
    {
      type: 'button',
      class: 'icon-button info-button',
      'aria-expanded': 'false',
      onclick: () => {
        const inputs = current();
        const property = field.property ? resolveText(field.property, inputs) : undefined;
        actions.showInfo(info, {
          title: resolveText(field.label, inputs),
          ...(property ? { property } : {}),
          text: resolveText(field.help, inputs),
          sources: field.sources,
        });
      },
    },
    icon('info'),
  );
  const el = h('div', { class: 'row', dataset: { field: field.key } }, h('div', { class: 'row-head' }, label, info));
  const part = field.part;
  if (part) {
    el.addEventListener('pointerenter', () => actions.highlight(part));
    el.addEventListener('pointerleave', () => actions.highlight(null));
    el.addEventListener('focusin', () => actions.highlight(part));
    el.addEventListener('focusout', () => actions.highlight(null));
  }
  const setLabel = (/** @type {string} */ text) => {
    if (label.textContent === text) return;
    label.textContent = text;
    info.setAttribute('aria-label', `About: ${text}`);
  };
  return { el, label, labelId, setLabel };
}

/**
 * @param {NumberField} field
 * @param {Actions} actions
 * @param {string} scope
 * @returns {View}
 */
function numberField(field, actions, scope) {
  /** @type {Model | null} */
  let model = null;
  const inputs = () => (model ? model.now.inputs : DEFAULT_INPUTS);
  const scale = field.scale ?? 1;
  const { el, labelId, setLabel } = rowShell(field, actions, inputs, scope);

  const input = h('input', {
    id: `f-${scope}${field.key}`,
    type: 'text',
    inputmode: field.integer ? 'numeric' : 'decimal',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-labelledby': labelId,
    'aria-describedby': `hint-${scope}${field.key}`,
  });
  const unit = field.unit ? h('span', { class: 'unit', text: field.unit }) : null;
  const autoTag = h('span', { class: 'auto-tag', text: 'auto', title: field.auto ?? '' });
  const reset = h(
    'button',
    {
      type: 'button',
      class: 'icon-button auto-reset',
      title: `Back to automatic (${field.auto})`,
      'aria-label': 'Back to automatic',
      onclick: () => {
        actions.change({ [field.key]: null });
        input.focus();
      },
    },
    icon('reset'),
  );
  const hint = h('p', { class: 'row-hint', id: `hint-${scope}${field.key}`, hidden: true });

  /** @returns {number | null} value in state units, including the automatic one */
  const effective = () => {
    const value = /** @type {number | null} */ (inputs()[field.key]);
    if (value !== null) return value;
    return model ? AUTO_VALUE[field.key]?.(model.now.result) ?? null : null;
  };

  const setInvalid = (/** @type {boolean} */ invalid) => {
    input.setAttribute('aria-invalid', String(invalid));
    hint.hidden = !invalid;
    if (invalid) hint.textContent = `Enter a number from ${field.min} to ${field.max.toLocaleString('en-US')}.`;
  };

  /** @param {number} shown  a value in the unit the field displays */
  const toState = (shown) => (field.integer || scale !== 1 ? Math.round(shown * scale) : shown);

  /** @param {string} text */
  const commit = (text) => {
    const trimmed = text.trim().replace(/,/g, '');
    if (trimmed === '') {
      setInvalid(!field.auto);
      if (field.auto) actions.change({ [field.key]: null }, { mergeKey: field.key });
      return;
    }
    const typed = Number(trimmed);
    if (!Number.isFinite(typed) || typed < field.min || typed > field.max) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    actions.change({ [field.key]: toState(typed) }, { mergeKey: field.key });
  };

  /** @param {number} direction */
  const nudge = (direction) => {
    const base = effective();
    const shown = base === null ? field.min : base / scale;
    const stepped = (Math.round(shown / field.step) + direction) * field.step;
    const next = Math.min(field.max, Math.max(field.min, Number(stepped.toFixed(4))));
    setInvalid(false);
    actions.change({ [field.key]: toState(next) }, { mergeKey: field.key });
  };

  input.addEventListener('input', () => commit(input.value));
  input.addEventListener('blur', () => {
    setInvalid(false);
    sync(true);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      nudge((event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 10 : 1));
      sync(true);
    } else if (event.key === 'Enter') {
      input.blur();
    }
  });

  const stepButton = (/** @type {number} */ direction) =>
    h(
      'button',
      {
        type: 'button',
        class: 'icon-button step-button',
        'aria-label': direction > 0 ? 'Increase' : 'Decrease',
        tabindex: '-1',
        onclick: () => {
          nudge(direction);
          sync(true);
        },
      },
      icon(direction > 0 ? 'add' : 'remove'),
    );

  el.append(
    h(
      'div',
      { class: field.stepper ? 'control number-control has-stepper' : 'control number-control' },
      field.stepper ? stepButton(-1) : null,
      input,
      unit,
      field.auto ? autoTag : null,
      field.auto ? reset : null,
      field.stepper ? stepButton(1) : null,
    ),
    hint,
  );

  /** @param {boolean} force  rewrite the text even while the field has focus */
  function sync(force) {
    const value = /** @type {number | null} */ (inputs()[field.key]);
    const isAuto = value === null;
    const wanted = isAuto ? '' : toText(value, field);
    const focused = document.activeElement === input;
    if (!focused || force) {
      if (input.value !== wanted) input.value = wanted;
    } else {
      // While typing, only overwrite when the state no longer matches what is typed (undo, a fix, a preset).
      const typedIsAuto = input.value.trim() === '';
      const typedValue = toState(Number(input.value.trim().replace(/,/g, '')));
      const valid = input.getAttribute('aria-invalid') !== 'true';
      if (valid && (typedIsAuto !== isAuto || (!isAuto && typedValue !== value))) input.value = wanted;
    }
    if (field.auto) {
      const auto = effective();
      const numeric = AUTO_VALUE[field.key] !== undefined;
      input.placeholder = isAuto && numeric && auto !== null ? toText(auto, field) : isAuto ? field.auto : '';
      // With no layout there is no number to show, only words. They get the whole box.
      // An automatic field with no layout to read from shows words where its number would be.
      const noNumber = isAuto && numeric && auto === null;
      autoTag.hidden = !isAuto || !numeric || noNumber;
      if (unit) unit.hidden = noNumber;
      reset.hidden = isAuto;
      el.classList.toggle('is-auto', isAuto);
      // A long number gets the whole box: the "auto" mark steps aside.
      el.classList.toggle('is-long', (input.value || input.placeholder).length > 5);
    }
  }

  return {
    el,
    update(next) {
      model = next;
      setLabel(resolveText(field.label, next.now.inputs));
      el.hidden = field.show ? !field.show(next.now.inputs) : false;
      sync(false);
    },
  };
}

/**
 * @param {ChoiceField} field
 * @param {Actions} actions
 * @param {string} scope
 * @returns {View}
 */
function choiceField(field, actions, scope) {
  /** @type {Model | null} */
  let model = null;
  const inputs = () => (model ? model.now.inputs : DEFAULT_INPUTS);
  const { el, label, labelId, setLabel } = rowShell(field, actions, inputs, scope);
  label.removeAttribute('for');
  const control = createSegmented({
    labelledBy: labelId,
    options: field.options.map((option) => ({ value: String(option.value), label: option.label })),
    onSelect: (value) => {
      const option = field.options.find((item) => String(item.value) === value);
      if (!option) return;
      if (field.key === 'manager') {
        const to = /** @type {Inputs['manager']} */ (option.value);
        actions.change(switchPlatform(inputs(), to), { label: `Runs on: ${option.label}` });
      } else {
        actions.change({ [field.key]: option.value });
      }
    },
  });
  // A choice with many options does not fit beside its label, so it takes a line of its own.
  const longLabel = typeof field.label === 'string' && field.label.length > 30;
  if (field.wide || field.options.length > 5 || longLabel) el.classList.add('is-wide');
  el.append(control.el);
  // What the tool would pick for this workload, with a way to read why.
  const noteText = h('span', { class: 'row-note-text' });
  const term = field.term;
  const note = h(
    'p',
    { class: 'row-note', hidden: true },
    h('span', { class: 'row-note-mark', 'aria-hidden': 'true' }),
    noteText,
    term ? h('button', { type: 'button', class: 'text-button row-note-why', text: 'Why?', onclick: () => actions.openTerm(term) }) : null,
  );
  if (field.note) el.querySelector('.row-head')?.append(note);
  return {
    el,
    update(next) {
      model = next;
      setLabel(resolveText(field.label, next.now.inputs));
      el.hidden = field.show ? !field.show(next.now.inputs) : false;
      control.set(String(next.now.inputs[field.key]));
      const advice = field.note ? field.note(next.now.result) : null;
      note.hidden = !advice;
      if (advice) {
        noteText.textContent = advice.text;
        note.classList.toggle('is-ok', advice.ok);
      }
    },
  };
}

/**
 * @param {ToggleField} field
 * @param {Actions} actions
 * @param {string} scope
 * @returns {View}
 */
function toggleField(field, actions, scope) {
  /** @type {Model | null} */
  let model = null;
  const inputs = () => (model ? model.now.inputs : DEFAULT_INPUTS);
  const { el, labelId, setLabel } = rowShell(field, actions, inputs, scope);
  const button = h(
    'button',
    {
      id: `f-${scope}${field.key}`,
      type: 'button',
      role: 'switch',
      class: 'switch',
      'aria-labelledby': labelId,
      onclick: () => actions.change({ [field.key]: !inputs()[field.key] }),
    },
    h('span', { class: 'switch-thumb', 'aria-hidden': 'true' }),
  );
  el.append(button);
  return {
    el,
    update(next) {
      model = next;
      setLabel(resolveText(field.label, next.now.inputs));
      el.hidden = field.show ? !field.show(next.now.inputs) : false;
      button.setAttribute('aria-checked', String(Boolean(next.now.inputs[field.key])));
    },
  };
}

/**
 * One input as a row: label, about button and control. The inputs panel uses it, and so does the
 * details panel, which shows the inputs behind whatever is being explained.
 * @param {Field} field
 * @param {Actions} actions
 * @param {string} [scope]  prefix for element ids when the input is shown a second time
 * @returns {View}
 */
export function fieldView(field, actions, scope = '') {
  if (field.type === 'number') return numberField(field, actions, scope);
  if (field.type === 'choice') return choiceField(field, actions, scope);
  return toggleField(field, actions, scope);
}

/**
 * One-click node sizes.
 * @param {Actions} actions
 * @returns {View}
 */
export function nodePresets(actions) {
  const buttons = NODE_PRESETS.map(([cores, gb]) =>
    h(
      'button',
      {
        type: 'button',
        class: 'preset',
        'aria-pressed': 'false',
        title: `${cores} cores, ${gb} GB`,
        onclick: () =>
          actions.change({ nodeCores: cores, nodeMemGb: gb }, { label: `Node size: ${cores} cores, ${gb} GB` }),
      },
      h('span', { class: 'preset-cores', text: String(cores) }),
      h('span', { class: 'preset-mem', text: `${gb} GB` }),
    ),
  );
  const el = h(
    'div',
    { class: 'presets', role: 'group', 'aria-label': 'Node size: cores and memory' },
    h('span', { class: 'presets-label', 'aria-hidden': 'true', text: 'Node size' }),
    ...buttons,
  );
  el.addEventListener('pointerenter', () => actions.highlight('node'));
  el.addEventListener('pointerleave', () => actions.highlight(null));
  return {
    el,
    update(model) {
      const { nodeCores, nodeMemGb } = model.now.inputs;
      NODE_PRESETS.forEach(([cores, gb], index) => {
        buttons[index]?.setAttribute('aria-pressed', String(cores === nodeCores && gb === nodeMemGb));
      });
    },
  };
}

/**
 * @param {Actions} actions
 * @param {Inputs} initial  used to open "more settings" where something is already changed
 * @returns {View & { reveal: (group: string, keys: InputKey[]) => void, flash: (keys: InputKey[]) => void }}
 */
export function createForm(actions, initial) {
  /** @type {View[]} */
  const views = [];
  /** Opens the More section of a group, by group id. */
  /** @type {Map<string, () => void>} */
  const openers = new Map();
  const root = h('form', {
    class: 'form',
    novalidate: true,
    'aria-label': 'Cluster and application',
    onsubmit: (/** @type {Event} */ event) => event.preventDefault(),
  });

  for (const group of GROUPS) {
    const primary = h('div', { class: 'rows' });
    for (const key of group.fields) {
      const view = fieldView(fieldFor(key), actions);
      views.push(view);
      primary.append(view.el);
      if (key === 'workers') {
        const presets = nodePresets(actions);
        views.push(presets);
        primary.append(presets.el);
      }
    }
    const head = h(
      'header',
      { class: 'group-head' },
      h('h2', { id: `group-${group.id}`, text: group.title }),
      group.note ? h('span', { class: 'group-note', text: group.note }) : null,
    );
    const section = h('section', { class: 'group', 'aria-labelledby': `group-${group.id}` }, head, primary);

    if (group.more.length) {
      const visibleMore = (/** @type {Inputs} */ inputs) =>
        group.more.filter((key) => {
          const show = fieldFor(key).show;
          return !show || show(inputs);
        });
      const changedIn = (/** @type {Inputs} */ inputs) =>
        visibleMore(inputs).filter((key) => inputs[key] !== DEFAULT_INPUTS[key]).length;
      const more = h('div', { class: 'rows' });
      for (const key of group.more) {
        const view = fieldView(fieldFor(key), actions);
        views.push(view);
        more.append(view.el);
      }
      const panelId = `more-${group.id}`;
      const count = h('span', { class: 'more-count' });
      const toggle = h(
        'button',
        {
          type: 'button',
          class: 'more-toggle',
          'aria-controls': panelId,
          'aria-expanded': 'false',
          title: `More ${group.title.toLowerCase()} settings`,
        },
        count,
        h('span', { text: 'More' }),
        icon('chevron'),
      );
      const panel = h('div', { class: 'collapsible', id: panelId }, h('div', { class: 'collapsible-inner' }, more));
      const setOpen = (/** @type {boolean} */ open) => {
        toggle.setAttribute('aria-expanded', String(open));
        panel.classList.toggle('is-open', open);
        panel.inert = !open;
      };
      toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
      const hasVisible = visibleMore(initial).length > 0;
      toggle.hidden = !hasVisible;
      setOpen(hasVisible && changedIn(initial) > 0);
      openers.set(group.id, () => {
        if (!toggle.hidden) setOpen(true);
      });
      views.push({
        el: toggle,
        update(model) {
          const visible = visibleMore(model.now.inputs);
          toggle.hidden = visible.length === 0;
          if (toggle.hidden) setOpen(false);
          const changed = changedIn(model.now.inputs);
          count.textContent = changed ? `${changed} changed` : '';
        },
      });
      head.append(toggle);
      section.append(panel);
    }
    root.append(section);
  }

  // As a drawer the list needs a way out, and a way to stay.
  const keep = h('button', {
    type: 'button',
    class: 'text-button drawer-keep',
    text: 'Keep open',
    title: 'Dock the inputs beside the picture. The choice is remembered.',
    onclick: () => actions.openInputs('docked'),
  });
  const close = h(
    'button',
    { type: 'button', class: 'icon-button drawer-close', 'aria-label': 'Close the inputs', title: 'Close the inputs', onclick: actions.closeInputs },
    icon('close'),
  );
  const head = h('header', { class: 'drawer-head' }, h('h2', { text: 'All inputs' }), keep, close);
  const el = h('div', { class: 'form-wrap' }, head, root);

  return {
    el,
    update(model) {
      for (const view of views) view.update(model);
      keep.hidden = model.ui.inputs === 'docked';
    },
    flash(keys) {
      for (const key of keys) flash(root.querySelector(`.row[data-field="${key}"]`));
    },
    reveal(group, keys) {
      openers.get(group)?.();
      const rows = keys
        .map((key) => root.querySelector(`.row[data-field="${key}"]`))
        .filter((row) => row instanceof HTMLElement && !row.hidden);
      // The section opens with a transition. Wait a frame so the rows have a place to scroll to.
      requestAnimationFrame(() => {
        const behavior = reducedMotion() ? 'auto' : 'smooth';
        rows[rows.length - 1]?.scrollIntoView({ block: 'nearest', behavior });
        rows[0]?.scrollIntoView({ block: 'nearest', behavior });
        for (const row of rows) flash(row);
        const first = rows[0]?.querySelector('input');
        if (first instanceof HTMLElement) first.focus({ preventScroll: true });
      });
    },
  };
}
