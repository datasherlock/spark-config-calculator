// @ts-check
/** Wires state, views and browser features together. */
import { DEFAULT_INPUTS } from './engine.js';
import { createAutoscale } from './autoscale-view.js';
import { createCommands } from './commands.js';
import { createCompare } from './compare.js';
import { h, readStored, reducedMotion, writeStored } from './dom.js';
import { displayValue, fieldFor, resolveText, sanitize } from './fields.js';
import { plural } from './format.js';
import { TERMS } from './glossary.js';
import { createGlossary } from './glossary-view.js';
import { changedFields } from './examples.js';
import { clearFlash } from './flash.js';
import { createForm } from './form.js';
import { FORMAT_LABELS } from './import.js';
import { createImportDialog } from './import-view.js';
import { createInspector } from './inspector.js';
import { createLead } from './lead.js';
import { evaluate } from './model.js';
import { createScenarios } from './scenarios.js';
import { SPARK_VERSION } from './sources.js';
import { createInfoPanel } from './sources-view.js';
import { createStage } from './stage.js';
import { APP_NAME, pageTitle, planSummary, platformSwitchText } from './summary.js';
import { linkTermsIn } from './terms-link.js';
import {
  History,
  MAX_SCENARIOS,
  decodeInputs,
  encodeInputs,
  nextScenarioName,
  parseScenarios,
  sameInputs,
} from './store.js';
import { createToolbar } from './toolbar.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./fields.js').InputKey} InputKey
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').NamedEvaluation} NamedEvaluation
 * @typedef {import('./model.js').Pane} Pane
 * @typedef {import('./model.js').Ui} Ui
 * @typedef {import('./store.js').Scenario} Scenario
 * @typedef {import('./import.js').ImportFinding} ImportFinding
 */

const STORE = {
  scenarios: 'spark-calc.scenarios',
  baseline: 'spark-calc.baseline',
  theme: 'spark-calc.theme',
  inputs: 'spark-calc.inputs',
};

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el;
}

// ---------- state ----------

const timeline = new History(window.location.hash.length > 1 ? decodeInputs(window.location.hash) : sanitize({}));
/** @type {Scenario[]} */
let scenarios = parseScenarios(readStored(STORE.scenarios));
/** @type {ImportFinding[]} */
let importedFindings = [];
/** @type {string | null} */
let baselineId = readStored(STORE.baseline);
if (!scenarios.some((scenario) => scenario.id === baselineId)) baselineId = null;
/** @type {Ui} */
let ui = {
  includeDefaults: false,
  commandId: 'submit',
  part: 'answer',
  step: 0,
  // Docking is a taste, not part of a setup: it is remembered on this device and never put in a link.
  inputs: readStored(STORE.inputs) === 'docked' ? 'docked' : 'closed',
  tab: 'explain',
  node: 'typical',
  pane: 'picture',
  openSetting: '',
};

/** Saved scenarios are evaluated once and reused until they change. */
/** @type {Map<string, { scenario: Scenario, evaluation: NamedEvaluation }>} */
const evaluated = new Map();

/**
 * @param {Scenario} scenario
 * @returns {NamedEvaluation}
 */
function evaluateScenario(scenario) {
  const cached = evaluated.get(scenario.id);
  if (cached && cached.scenario === scenario) return cached.evaluation;
  const evaluation = { ...evaluate(scenario.inputs), id: scenario.id, name: scenario.name };
  evaluated.set(scenario.id, { scenario, evaluation });
  return evaluation;
}

/** @returns {Model} */
function buildModel() {
  const named = scenarios.map(evaluateScenario);
  const now = evaluate(timeline.inputs);
  // With no valid layout there is nothing to explain, so the problem is shown instead.
  const tab = now.result.blockers.length && ui.tab === 'explain' ? 'checks' : ui.tab;
  return {
    now,
    baseline: named.find((scenario) => scenario.id === baselineId) ?? null,
    scenarios: named,
    history: {
      canUndo: timeline.canUndo,
      canRedo: timeline.canRedo,
      undoLabel: timeline.undoLabel,
      redoLabel: timeline.redoLabel,
    },
    isDefault: sameInputs(timeline.inputs, DEFAULT_INPUTS),
    ui: { ...ui, tab },
  };
}

function persistScenarios() {
  writeStored(STORE.scenarios, JSON.stringify(scenarios));
  writeStored(STORE.baseline, baselineId);
}

// ---------- toast ----------

const toastRegion = byId('toast');
let toastTimer = 0;

function showToastLayer() {
  try {
    if (toastRegion.hasAttribute('popover') && !toastRegion.matches(':popover-open')) toastRegion.showPopover();
  } catch {
    // Older browsers without Popover API render the fixed toast region normally.
  }
}

function hideToastLayer() {
  try {
    if (toastRegion.hasAttribute('popover') && toastRegion.matches(':popover-open')) toastRegion.hidePopover();
  } catch {
    // Ignore when Popover API is unavailable.
  }
}

/** Clean link for sharing: keeps the hash setup, drops ?embed and tracking parameters. */
function shareUrl() {
  const url = new URL(window.location.href);
  url.search = '';
  return url.toString();
}

/**
 * @param {string} message
 * @param {{ label: string, run: () => void }} [action]
 */
function toast(message, action) {
  window.clearTimeout(toastTimer);
  const el = h('div', { class: 'toast-card' }, h('span', { text: message }));
  if (action) {
    el.append(
      h('button', {
        type: 'button',
        class: 'toast-action',
        text: action.label,
        onclick: () => {
          toastRegion.replaceChildren();
          hideToastLayer();
          action.run();
        },
      }),
    );
  }
  toastRegion.replaceChildren(el);
  showToastLayer();
  toastTimer = window.setTimeout(
    () => {
      el.classList.add('is-leaving');
      window.setTimeout(() => {
        if (el.isConnected) el.remove();
        if (!toastRegion.childElementCount) hideToastLayer();
      }, 220);
    },
    action ? 6000 : 2600,
  );
}

// ---------- actions ----------

/**
 * @param {Partial<Inputs>} patch
 * @param {Inputs} before
 * @param {Inputs} after
 */
function describeChange(patch, before, after) {
  const keys = /** @type {InputKey[]} */ (Object.keys(patch));
  const key = keys[0];
  if (!key) return 'Change';
  const field = fieldFor(key);
  const label = resolveText(field.label, after);
  if (keys.length > 1) return `${label} and ${keys.length - 1} more`;
  return `${label}: ${displayValue(field, before)} → ${displayValue(field, after)}`;
}

/** @type {Actions} */
const actions = {
  change(patch, options = {}) {
    const before = timeline.inputs;
    const after = sanitize({ ...before, ...patch });
    const label = options.label ?? describeChange(patch, before, after);
    if (!timeline.push(after, label, options.mergeKey ?? '')) return;
    render();
    if (options.flash) {
      const keys = changedFields(before, after);
      for (const view of [lead, stage, form]) view.flash(keys);
    }
    // A platform switch moves other inputs with it. Say which, so nothing changes unseen.
    const moved = platformSwitchText(patch, before);
    if (moved) toast(moved, { label: 'Undo', run: actions.undo });
  },
  undo() {
    const label = timeline.undo();
    if (label === null) return;
    importedFindings = [];
    render();
    toast(`Undid: ${label}`, { label: 'Redo', run: actions.redo });
  },
  redo() {
    const label = timeline.redo();
    if (label === null) return;
    importedFindings = [];
    render();
    toast(`Redid: ${label}`, { label: 'Undo', run: actions.undo });
  },
  reset() {
    if (timeline.push(sanitize({}), 'Reset everything')) {
      importedFindings = [];
      render();
      toast('Everything is back to the starting values.', { label: 'Undo', run: actions.undo });
    }
  },
  saveScenario() {
    if (scenarios.length >= MAX_SCENARIOS) {
      toast(`You can keep ${MAX_SCENARIOS} scenarios. Delete one to save another.`);
      return;
    }
    const scenario = {
      id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name: nextScenarioName(scenarios),
      inputs: timeline.inputs,
    };
    scenarios = [...scenarios, scenario];
    const first = baselineId === null;
    if (first) baselineId = scenario.id;
    persistScenarios();
    render();
    toast(first ? `Saved as ${scenario.name}. Changes you make now show against it.` : `Saved as ${scenario.name}.`);
  },
  loadScenario(id) {
    const scenario = scenarios.find((item) => item.id === id);
    if (!scenario) return;
    if (timeline.push(scenario.inputs, `Loaded scenario ${scenario.name}`)) {
      importedFindings = [];
      render();
      toast(`Loaded scenario ${scenario.name}.`, { label: 'Undo', run: actions.undo });
    } else {
      toast(`Scenario ${scenario.name} is already what you see.`);
    }
  },
  deleteScenario(id) {
    const removed = scenarios.find((item) => item.id === id);
    if (!removed) return;
    const index = scenarios.indexOf(removed);
    const hadBaseline = baselineId === id;
    scenarios = scenarios.filter((item) => item.id !== id);
    evaluated.delete(id);
    if (hadBaseline) baselineId = null;
    persistScenarios();
    render();
    toast(`Deleted scenario ${removed.name}.`, {
      label: 'Undo',
      run: () => {
        scenarios = [...scenarios.slice(0, index), removed, ...scenarios.slice(index)].slice(0, MAX_SCENARIOS);
        if (hadBaseline) baselineId = removed.id;
        persistScenarios();
        render();
      },
    });
  },
  renameScenario(id, name) {
    const clean = name.trim().slice(0, 24);
    scenarios = scenarios.map((item) => (item.id === id && clean ? { ...item, name: clean } : item));
    persistScenarios();
    render();
  },
  setBaseline(id) {
    baselineId = id;
    persistScenarios();
    render();
  },
  openCompare() {
    compare.open();
  },
  openCommands() {
    commands.open();
  },
  openAutoscale() {
    autoscale.open();
  },
  copySummary() {
    actions.copy(planSummary(evaluate(timeline.inputs), shareUrl()), 'Summary copied: cluster, answer and link.');
  },
  revealInputs(group, keys) {
    ui = { ...ui, pane: 'inputs', inputs: ui.inputs === 'docked' ? 'docked' : 'open' };
    render();
    form.reveal(group, keys);
  },
  openInputs(place = 'open') {
    const wasClosed = ui.inputs === 'closed';
    ui = { ...ui, pane: 'inputs', inputs: place };
    writeStored(STORE.inputs, place === 'docked' ? 'docked' : null);
    render();
    if (wasClosed) formRoot.focus({ preventScroll: true });
  },
  closeInputs() {
    if (ui.inputs === 'closed') return;
    const hadFocus = formRoot.contains(document.activeElement);
    ui = { ...ui, inputs: 'closed', pane: ui.pane === 'inputs' ? 'picture' : ui.pane };
    writeStored(STORE.inputs, null);
    render();
    // Focus goes back to the button that opens the list, so the keyboard is not left on a hidden panel.
    if (hadFocus) /** @type {HTMLElement | null} */ (document.querySelector('.lead-all'))?.focus();
  },
  copyLink() {
    actions.copy(shareUrl(), 'Link copied. It opens this exact setup.');
  },
  copy(text, message) {
    const fallback = () => {
      const area = h('textarea', { class: 'visually-hidden', readonly: true });
      area.value = text;
      document.body.append(area);
      area.select();
      const done = document.execCommand('copy');
      area.remove();
      toast(done ? message : 'Copying is blocked here. Select the text and copy it by hand.');
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(() => toast(message), fallback);
    else fallback();
  },
  setUi(patch) {
    ui = { ...ui, ...patch };
    render();
  },
  showInfo(anchor, info) {
    infoPanel.show(anchor, info);
  },
  selectPart(part) {
    ui = { ...ui, part, tab: 'explain' };
    render();
  },
  highlight(part) {
    stage.highlight(part);
  },
  openTerm(id) {
    glossary.open(id);
  },
  openBlank(id, anchor) {
    lead.openBlank(id, anchor);
  },
};

// ---------- views ----------

const root = document.documentElement;
const infoPanel = createInfoPanel();
const compare = createCompare(actions);
const commands = createCommands(actions);
const autoscale = createAutoscale(actions);
const glossary = createGlossary(actions);
const scenarioViews = createScenarios(actions);
const form = createForm(actions, timeline.inputs);
const stage = createStage(actions);
const lead = createLead(actions);
const inspector = createInspector(actions, {
  getImportedFindings: () => importedFindings,
  onDismissImported: () => {
    importedFindings = [];
    render();
  },
});
const importer = createImportDialog(/** @type {HTMLDialogElement} */ (byId('import-dialog')), {
  getInputs: () => timeline.inputs,
  onApply: ({ patch, matched, findings, format }) => {
    const before = timeline.inputs;
    const after = sanitize({ ...before, ...patch });
    const changed = changedFields(before, after);
    const pushed = timeline.push(after, 'Audited pasted config');
    importedFindings = findings;
    const nextModel = buildModel();
    const planIssues =
      nextModel.now.result.blockers.length +
      nextModel.now.checks.filter((check) => check.level !== 'info').length;
    const pasteIssues = findings.filter((item) => item.level === 'warn').length;
    const totalIssues = planIssues + pasteIssues;
    if (findings.length > 0 || planIssues > 0) {
      ui = { ...ui, tab: 'checks', pane: 'details' };
    } else {
      ui = { ...ui, tab: 'explain' };
    }
    render();
    if (changed.length > 0) {
      for (const view of [lead, stage, form]) view.flash(changed);
    }
    const base = `Audited ${plural(matched.length, 'setting')} from ${FORMAT_LABELS[format]}`;
    const message = totalIssues > 0 ? `${base}: ${plural(totalIssues, 'issue')} found.` : `${base}.`;
    toast(message, pushed ? { label: 'Undo', run: actions.undo } : undefined);
  },
});
const about = /** @type {HTMLDialogElement} */ (byId('about'));
const toolbar = createToolbar(actions, scenarioViews.button, {
  openImport: () => importer.open(),
  openAbout: () => about.showModal(),
  toggleTheme: () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    const swap = () => {
      root.dataset.theme = next;
      toolbar.syncTheme(next === 'dark');
    };
    if (!reducedMotion() && document.startViewTransition) document.startViewTransition(swap);
    else swap();
    writeStored(STORE.theme, next);
  },
});
const views = [toolbar, lead, form, stage, inspector, scenarioViews, compare, commands, glossary, autoscale];

byId('bar').append(toolbar.tools, toolbar.end);
const formRoot = byId('form-root');
formRoot.append(form.el);
byId('lead-root').replaceWith(lead.el);
byId('scrim').addEventListener('click', () => actions.closeInputs());
byId('stage-root').replaceWith(stage.el);
byId('inspector-root').replaceWith(inspector.el);
document.body.append(infoPanel.el, scenarioViews.panel, toolbar.panel, compare.el, commands.el, glossary.el, autoscale.el);

const failure = byId('failure');
const paneButtons = /** @type {HTMLButtonElement[]} */ (Array.from(document.querySelectorAll('[data-pane-button]')));

function render() {
  try {
    clearFlash();
    const model = buildModel();
    for (const view of views) view.update(model);
    root.dataset.pane = model.ui.pane;
    root.dataset.inputs = model.ui.inputs;
    for (const button of paneButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.paneButton === model.ui.pane));
    }
    const hash = encodeInputs(model.now.inputs);
    const url = `${window.location.pathname}${window.location.search}${hash ? `#${hash}` : ''}`;
    window.history.replaceState(null, '', url);
    document.title = pageTitle(model.now);
    failure.hidden = true;
  } catch (error) {
    // Keep the page usable: say what happened and offer the one action that always works.
    console.error(error);
    document.title = APP_NAME;
    failure.hidden = false;
  }
}

byId('failure-reset').addEventListener('click', () => {
  importedFindings = [];
  timeline.push(sanitize({}), 'Reset after an error');
  render();
});

// ---------- browser wiring ----------

const skipLink = document.querySelector('.skip-link');
skipLink?.addEventListener('click', (event) => {
  event.preventDefault();
  if (ui.inputs === 'docked') {
    formRoot.focus();
  } else {
    const first = /** @type {HTMLElement | null} */ (document.querySelector('#lead-ask .blank, #lead-ask'));
    first?.focus();
  }
});

for (const button of paneButtons) {
  button.addEventListener('click', () => actions.setUi({ pane: /** @type {Pane} */ (button.dataset.paneButton) }));
}

window.addEventListener('keydown', (event) => {
  // Escape shuts the drawer, unless something on top of it (a dialog, a pop-over) takes the key first.
  if (event.key === 'Escape' && ui.inputs === 'open' && !document.querySelector('dialog[open], :popover-open')) {
    actions.closeInputs();
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  if (event.target instanceof Element && event.target.closest('[data-native-undo]')) return;
  const key = event.key.toLowerCase();
  if (key === 'z') {
    event.preventDefault();
    if (event.shiftKey) actions.redo();
    else actions.undo();
  } else if (key === 'y') {
    event.preventDefault();
    actions.redo();
  }
});

window.addEventListener('hashchange', () => {
  const shared = decodeInputs(window.location.hash);
  if (timeline.push(shared, 'Opened a shared link')) {
    importedFindings = [];
    render();
  }
});

// Any term on the page, wherever it sits, opens its explanation.
document.addEventListener('click', (event) => {
  const term = event.target instanceof Element ? event.target.closest('[data-term]') : null;
  if (term instanceof HTMLElement && term.dataset.term) glossary.open(term.dataset.term);
});
linkTermsIn(about);
byId('about-terms').replaceChildren(
  ...TERMS.map((term) => h('button', { type: 'button', class: 'term-chip', dataset: { term: term.id }, text: term.name })),
);

about.addEventListener('click', (event) => {
  const target = /** @type {HTMLElement} */ (event.target);
  if (target === about || target.closest('[data-close]')) about.close();
});

for (const slot of Array.from(document.querySelectorAll('[data-spark-version]'))) slot.textContent = SPARK_VERSION;
if (new URLSearchParams(window.location.search).has('embed')) root.classList.add('is-embed');

toolbar.syncTheme(root.dataset.theme === 'dark');
render();
root.classList.add('is-ready');
