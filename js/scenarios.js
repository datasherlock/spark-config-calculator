// @ts-check
/** Saved scenarios: a small panel that opens from the top bar. */
import { createSegmented, h, icon, reconcile } from './dom.js';
import { int, plural, size } from './format.js';
import { MAX_SCENARIOS } from './store.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 */

/**
 * @param {Actions} actions
 * @returns {{ button: HTMLButtonElement, panel: HTMLElement, update: (model: Model) => void }}
 */
export function createScenarios(actions) {
  const label = h('span', { text: 'Scenarios' });
  const button = h(
    'button',
    { type: 'button', class: 'text-button', popovertarget: 'scenario-panel', title: 'Save setups and compare them', 'aria-label': 'Scenarios' },
    icon('bookmark'),
    label,
  );
  const list = h('ul', { class: 'scenario-list' });
  const empty = h('p', {
    class: 'empty',
    text: 'Save the current setup, then change things. Every number will show how it moved.',
  });
  const against = createSegmented({
    label: 'Show changes against',
    options: [],
    onSelect: (value) => actions.setBaseline(value || null),
  });
  const againstBlock = h('div', { class: 'scenario-against' }, h('span', { class: 'section-label', text: 'Show changes against' }), against.el);
  const save = h('button', { type: 'button', class: 'tonal-button', onclick: actions.saveScenario }, icon('add'), 'Save current setup');
  const table = h(
    'button',
    {
      type: 'button',
      class: 'text-button',
      onclick: () => {
        panel.hidePopover();
        actions.openCompare();
      },
    },
    icon('compare'),
    'Side by side',
  );
  const panel = h(
    'div',
    { class: 'popover-panel scenario-panel', id: 'scenario-panel', popover: 'auto' },
    h('h2', { class: 'popover-title', text: 'Scenarios' }),
    empty,
    list,
    againstBlock,
    h('div', { class: 'scenario-actions' }, save, table),
  );
  panel.addEventListener('toggle', (event) => {
    if (/** @type {ToggleEvent} */ (event).newState !== 'open') return;
    const anchor = button.getBoundingClientRect();
    panel.style.top = `${Math.round(anchor.bottom + 8)}px`;
    panel.style.left = `${Math.round(Math.max(12, Math.min(anchor.left, window.innerWidth - panel.offsetWidth - 12)))}px`;
    window.dispatchEvent(new Event('resize'));
  });

  return {
    button,
    panel,
    update(model) {
      const { scenarios, baseline } = model;
      const text = baseline ? `Compared with ${baseline.name}` : scenarios.length ? `Scenarios ${scenarios.length}` : 'Scenarios';
      label.textContent = text;
      button.setAttribute('aria-label', text);
      empty.hidden = scenarios.length > 0;
      againstBlock.hidden = table.hidden = scenarios.length === 0;
      save.disabled = scenarios.length >= MAX_SCENARIOS;
      reconcile(
        list,
        scenarios,
        (scenario) => scenario.id,
        (scenario) =>
          h(
            'li',
            { class: 'scenario' },
            h('span', { class: 'scenario-name' }),
            h('span', { class: 'scenario-summary' }),
            h('button', { type: 'button', class: 'text-button', text: 'Load', onclick: () => actions.loadScenario(scenario.id) }),
            h('button', { type: 'button', class: 'icon-button', onclick: () => actions.deleteScenario(scenario.id) }, icon('close')),
          ),
        (item, scenario) => {
          const [name, summary, , remove] = /** @type {HTMLElement[]} */ (Array.from(item.children));
          if (name) name.textContent = scenario.name;
          const { layout, executor } = scenario.result;
          if (summary) {
            summary.textContent =
              layout && executor
                ? `${scenario.inputs.dynamicAllocation ? 'Up to ' : ''}${int(layout.executors)} × ${plural(executor.cores, 'core')} × ${size(executor.heapMb)}`
                : 'no layout';
          }
          remove?.setAttribute('aria-label', `Delete scenario ${scenario.name}`);
        },
      );
      against.setOptions([{ value: '', label: 'Off' }, ...scenarios.map(({ id, name }) => ({ value: id, label: name }))]);
      against.set(baseline?.id ?? '');
    },
  };
}
