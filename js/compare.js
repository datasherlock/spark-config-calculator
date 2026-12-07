// @ts-check
/** Side-by-side table of saved scenarios and the current setup. */
import { h, icon } from './dom.js';
import { DEFAULT_INPUTS } from './engine.js';
import { FIELDS, displayValue, resolveText } from './fields.js';
import { int, percent, size } from './format.js';
import { MAX_SCENARIOS } from './store.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./model.js').Evaluation} Evaluation
 */

/**
 * Input rows that meaningfully differ across the compared setups. Fields hidden in every setup
 * are omitted, and a field hidden in some setups renders empty there and only appears when the
 * visible setups disagree or carry a non-default value.
 * @param {Inputs[]} list
 * @returns {{ label: string, values: string[] }[]}
 */
export function diffInputRows(list) {
  /** @type {{ label: string, values: string[] }[]} */
  const out = [];
  if (!list.length) return out;
  const fallback = list[list.length - 1];
  for (const field of FIELDS) {
    const shown = list.map((inputs) => !field.show || field.show(inputs));
    if (shown.every((visible) => !visible)) continue;
    const values = list.map((inputs, index) => (shown[index] ? displayValue(field, inputs) : ''));
    const visibleValues = values.filter((_, index) => shown[index]);
    const visibleDiffers = visibleValues.some((value) => value !== visibleValues[0]);
    const hasCustomVisible = list.some((inputs, index) => shown[index] && inputs[field.key] !== DEFAULT_INPUTS[field.key]);
    if (!visibleDiffers && !(shown.some((visible) => !visible) && hasCustomVisible)) continue;
    const labelInputs = list.find((_, index) => shown[index]) ?? fallback;
    if (labelInputs) out.push({ label: resolveText(field.label, labelInputs), values });
  }
  return out;
}

/** @type {{ label: string, value: (e: Evaluation) => string }[]} */
const RESULT_ROWS = [
  { label: 'Executors', value: (e) => (e.result.layout ? int(e.result.layout.executors) : 'None fit') },
  { label: 'Cores per executor', value: (e) => (e.result.executor ? int(e.result.executor.cores) : '') },
  { label: 'Memory per executor', value: (e) => (e.result.executor ? size(e.result.executor.heapMb) : '') },
  { label: 'Container per executor', value: (e) => (e.result.executor ? size(e.result.executor.containerMb) : '') },
  { label: 'Executors per node', value: (e) => (e.result.layout ? int(e.result.layout.perNode) : '') },
  { label: 'Cores running tasks', value: (e) => (e.result.usage ? int(e.result.usage.taskCores) : '') },
  {
    label: 'Memory in use',
    value: (e) => (e.result.usage ? percent(e.result.usage.memUsedMb, e.result.usage.memTotalMb) : ''),
  },
  {
    label: 'Cores in use',
    value: (e) => (e.result.usage ? percent(e.result.usage.coresUsed, e.result.usage.coresTotal) : ''),
  },
  { label: 'Shuffle partitions', value: (e) => (e.result.parallelism ? int(e.result.parallelism.shufflePartitions) : '') },
  {
    label: 'Checks to review',
    value: (e) => int(e.checks.filter((check) => check.level !== 'info').length),
  },
];

/**
 * @param {Actions} actions
 * @returns {{ el: HTMLDialogElement, open: () => void, update: (model: Model) => void }}
 */
export function createCompare(actions) {
  const body = h('div', { class: 'table-wrap' });
  const el = h(
    'dialog',
    { class: 'dialog compare-dialog', 'aria-labelledby': 'compare-title' },
    h(
      'header',
      { class: 'dialog-head' },
      h('h2', { id: 'compare-title', text: 'Side by side' }),
      h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.close() }, icon('close')),
    ),
    body,
  );
  el.addEventListener('click', (event) => {
    if (event.target === el) el.close();
  });
  /** @type {Model | null} */
  let latest = null;

  /** @param {Model} model */
  const draw = (model) => {
    /** @type {{ id: string | null, name: string, evaluation: Evaluation }[]} */
    const columns = [
      ...model.scenarios.map((scenario) => ({ id: scenario.id, name: scenario.name, evaluation: scenario })),
      { id: null, name: 'Now', evaluation: model.now },
    ];

    const headRow = h('tr', null, h('th', { scope: 'col', class: 'row-head' }));
    for (const column of columns) {
      const { id } = column;
      if (id === null) {
        headRow.append(
          h(
            'th',
            { scope: 'col' },
            h('span', { class: 'column-name', text: 'Now' }),
            h(
              'div',
              { class: 'column-actions' },
              h('button', {
                type: 'button',
                class: 'text-button',
                text: 'Save',
                disabled: model.scenarios.length >= MAX_SCENARIOS,
                onclick: actions.saveScenario,
              }),
            ),
          ),
        );
        continue;
      }
      const name = h('input', {
        class: 'column-name-input',
        type: 'text',
        value: column.name,
        maxlength: '24',
        'aria-label': 'Scenario name',
        dataset: { nativeUndo: '' },
      });
      name.addEventListener('change', () => actions.renameScenario(id, name.value));
      name.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') name.blur();
      });
      headRow.append(
        h(
          'th',
          { scope: 'col' },
          name,
          h(
            'div',
            { class: 'column-actions' },
            h('button', {
              type: 'button',
              class: 'text-button',
              text: 'Load',
              onclick: () => {
                actions.loadScenario(id);
                el.close();
              },
            }),
            h('button', { type: 'button', class: 'text-button', text: 'Delete', onclick: () => actions.deleteScenario(id) }),
          ),
        ),
      );
    }

    const rows = h('tbody');
    /**
     * @param {string} label
     * @param {string[]} values
     */
    const addRow = (label, values) => {
      const row = h('tr', null, h('th', { scope: 'row', class: 'row-head', text: label }));
      values.forEach((value, index) => {
        const differs = index > 0 && value !== values[0];
        row.append(h('td', { class: differs ? 'is-different' : '' }, value || '–'));
      });
      rows.append(row);
    };
    const addSection = (/** @type {string} */ title) =>
      rows.append(h('tr', { class: 'section-row' }, h('th', { colspan: String(columns.length + 1), scope: 'colgroup', text: title })));

    addSection('Results');
    for (const row of RESULT_ROWS) addRow(row.label, columns.map((column) => row.value(column.evaluation)));

    addSection('Inputs that differ');
    const diffRows = diffInputRows(columns.map((column) => column.evaluation.inputs));
    for (const row of diffRows) addRow(row.label, row.values);
    if (!diffRows.length) {
      rows.append(h('tr', null, h('td', { colspan: String(columns.length + 1), class: 'empty', text: 'Every input is the same.' })));
    }

    body.replaceChildren(
      h('table', { class: 'compare-table' }, h('thead', null, headRow), rows),
      h('p', { class: 'dialog-note', text: 'Cells that differ from the first column are marked.' }),
    );
  };

  return {
    el,
    open() {
      if (latest) draw(latest);
      el.showModal();
    },
    update(model) {
      latest = model;
      if (el.open) draw(model);
    },
  };
}
