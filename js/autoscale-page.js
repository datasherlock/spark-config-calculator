// @ts-check
/**
 * Standalone entry point for autoscale.html.
 * Reuses the exact engine (engine.js + autoscale.js) and workbench UI (autoscale-view.js)
 * as the modal inside index.html, with zero duplicated simulation or chart logic.
 */
import { buildAutoscaleHash, decodePolicyParams, fromPlan } from './autoscale.js';
import { createAutoscaleWorkbench } from './autoscale-view.js';
import { h, icon, readStored, reducedMotion, setIcon, writeStored } from './dom.js';
import { calculate } from './engine.js';
import { PLATFORM_DEFAULTS, sanitize } from './fields.js';
import { decodeInputs, encodeInputs } from './store.js';

/** @typedef {import('./engine.js').Inputs} Inputs */
/** @typedef {import('./autoscale.js').PolicyKey} PolicyKey */

const STORE_THEME = 'spark-calc.theme';

const WORKER_SHAPES = /** @type {const} */ ([
  { label: '4 cores · 16 GB', cores: 4, memGb: 16 },
  { label: '8 cores · 32 GB', cores: 8, memGb: 32 },
  { label: '16 cores · 64 GB', cores: 16, memGb: 64 },
  { label: '32 cores · 128 GB', cores: 32, memGb: 128 },
  { label: '64 cores · 256 GB', cores: 64, memGb: 256 },
]);

/**
 * @param {string} id
 * @returns {HTMLElement}
 */
function byId(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el;
}

if (new URLSearchParams(window.location.search).has('embed')) {
  document.documentElement.classList.add('is-embed');
}

/**
 * Decodes standalone autoscale.html hash into GCP Inputs + policy overrides.
 * Missing `m=` defaults to `gcp` so bare `autoscale.html` opens on Google Cloud defaults.
 * @param {string} hash
 * @returns {{ inputs: Inputs, overrides: Partial<Record<PolicyKey, number>> }}
 */
function decodeState(hash) {
  const raw = hash.replace(/^#/, '');
  const params = new URLSearchParams(raw);
  params.set('m', 'gcp');
  const inputs = decodeInputs(params.toString());
  const overrides = decodePolicyParams(raw);
  return { inputs, overrides };
}

/** @param {Inputs} inputs */
function calculatorHref(inputs) {
  const query = encodeInputs(inputs);
  return query ? `./#${query}` : './#m=gcp';
}

/**
 * @param {Inputs} inputs
 * @param {Partial<Record<PolicyKey, number>>} overrides
 * @param {import('./autoscale.js').Policy} defaults
 */
function standaloneUrl(inputs, overrides, defaults) {
  const hash = buildAutoscaleHash(encodeInputs(inputs), overrides, defaults);
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = hash ? `#${hash}` : '';
  return url.toString();
}

// ---------- toast ----------

const toastEl = byId('toast');
let toastTimer = 0;
/** @param {string} message */
function showToast(message) {
  toastEl.replaceChildren(h('span', { class: 'toast-text', text: message }));
  toastEl.hidden = false;
  toastEl.classList.add('is-shown');
  try {
    if (typeof toastEl.showPopover === 'function' && !toastEl.matches(':popover-open')) {
      toastEl.showPopover();
    }
  } catch {
    // Non-popover fallback.
  }
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('is-shown');
    try {
      if (typeof toastEl.hidePopover === 'function' && toastEl.matches(':popover-open')) {
        toastEl.hidePopover();
      }
    } catch {
      // Ignore.
    }
    toastEl.hidden = true;
  }, 2400);
}

// ---------- state ----------

const initial = decodeState(window.location.hash);
/** @type {Inputs} */
let inputs = initial.inputs;

// ---------- inline cluster controls (for standalone page) ----------

const shapeSelect = /** @type {HTMLSelectElement} */ (
  h(
    'select',
    { id: 'as-worker-shape', class: 'as-select', 'aria-label': 'Worker machine shape' },
    ...WORKER_SHAPES.map((s) => h('option', { value: `${s.cores}x${s.memGb}`, text: s.label })),
  )
);

const customShapeOption = /** @type {HTMLOptionElement} */ (h('option', { value: 'custom', hidden: true }));
shapeSelect.append(customShapeOption);

const execCoresSelect = /** @type {HTMLSelectElement} */ (
  h(
    'select',
    { id: 'as-exec-cores', class: 'as-select', 'aria-label': 'Cores per executor' },
    h('option', { value: 'auto', text: 'Auto (recommended)' }),
    h('option', { value: '1', text: '1 core' }),
    h('option', { value: '2', text: '2 cores' }),
    h('option', { value: '3', text: '3 cores' }),
    h('option', { value: '4', text: '4 cores' }),
    h('option', { value: '5', text: '5 cores' }),
  )
);

const dynamicCheck = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', id: 'as-dynamic' }));
const memoryOnlyCheck = /** @type {HTMLInputElement} */ (h('input', { type: 'checkbox', id: 'as-mem-only' }));
const fineTuneLink = /** @type {HTMLAnchorElement} */ (
  h(
    'a',
    { class: 'as-link as-change', href: calculatorHref(inputs) },
    'Fine-tune in Spark Config Calculator',
    icon('open'),
  )
);

const clusterEditor = h(
  'div',
  { class: 'as-cluster-controls' },
  h(
    'label',
    { class: 'as-inline-field', for: 'as-worker-shape' },
    h('span', { class: 'as-inline-label', text: 'Worker machine' }),
    shapeSelect,
  ),
  h(
    'label',
    { class: 'as-inline-field', for: 'as-exec-cores' },
    h('span', { class: 'as-inline-label', text: 'Executor cores' }),
    execCoresSelect,
  ),
  h(
    'div',
    { class: 'as-inline-checks' },
    h('label', { class: 'as-check', for: 'as-dynamic' }, dynamicCheck, h('span', { text: 'Dynamic allocation' })),
    h('label', { class: 'as-check', for: 'as-mem-only' }, memoryOnlyCheck, h('span', { text: 'Image < 2.2 (memory only)' })),
  ),
  fineTuneLink,
);

/** Syncs the compact cluster controls to `inputs`. */
function syncClusterControls() {
  const match = WORKER_SHAPES.find((s) => s.cores === inputs.nodeCores && s.memGb === inputs.nodeMemGb);
  if (match) {
    customShapeOption.hidden = true;
    shapeSelect.value = `${match.cores}x${match.memGb}`;
  } else {
    customShapeOption.hidden = false;
    customShapeOption.textContent = `${inputs.nodeCores} cores · ${inputs.nodeMemGb} GB (from calculator)`;
    shapeSelect.value = 'custom';
  }
  const coreVal = inputs.executorCores === null ? 'auto' : String(inputs.executorCores);
  if ([...execCoresSelect.options].some((o) => o.value === coreVal)) {
    execCoresSelect.value = coreVal;
  } else {
    execCoresSelect.value = 'auto';
  }
  dynamicCheck.checked = inputs.dynamicAllocation;
  memoryOnlyCheck.checked = inputs.calculator === 'default';
  fineTuneLink.href = calculatorHref(inputs);
  openCalcLink.href = calculatorHref(inputs);
}

// ---------- top bar controls ----------

const copyIcon = icon('link');
const copyLabel = h('span', { text: 'Copy link' });
const copyButton = h(
  'button',
  { type: 'button', class: 'text-button', 'aria-label': 'Copy link', title: 'Copy link to this autoscaling scenario' },
  copyIcon,
  copyLabel,
);

const openCalcLink = /** @type {HTMLAnchorElement} */ (
  h(
    'a',
    {
      class: 'tonal-button as-nav-calc',
      href: calculatorHref(inputs),
      'aria-label': 'Open Spark Config Calculator',
      title: 'Open this cluster in the full Spark Config Calculator',
    },
    icon('tune'),
    h('span', { text: 'Spark Config Calculator' }),
  )
);

const themeIcon = icon('dark');
const themeButton = h('button', { type: 'button', class: 'icon-button' }, themeIcon);
function syncThemeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  setIcon(themeIcon, dark ? 'light' : 'dark');
  const label = dark ? 'Switch to light theme' : 'Switch to dark theme';
  themeButton.title = label;
  themeButton.setAttribute('aria-label', label);
}
themeButton.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  const swap = () => {
    document.documentElement.dataset.theme = next;
    syncThemeButton();
  };
  if (!reducedMotion() && document.startViewTransition) document.startViewTransition(swap);
  else swap();
  writeStored(STORE_THEME, next);
});
syncThemeButton();

byId('bar').append(h('div', { class: 'bar-end' }, copyButton, openCalcLink, themeButton));

// ---------- workbench ----------

/** @type {ReturnType<typeof fromPlan>} */
let currentPlan = null;

function syncUrlHash() {
  if (!currentPlan) return;
  const hash = buildAutoscaleHash(encodeInputs(inputs), workbench.getOverrides(), currentPlan.defaults);
  const next = hash ? `#${hash}` : window.location.pathname + window.location.search;
  if ((hash ? `#${hash}` : '') !== window.location.hash) {
    history.replaceState(null, '', next);
  }
}

const workbench = createAutoscaleWorkbench({
  mode: 'page',
  clusterEditor,
  onPolicyChange() {
    syncUrlHash();
  },
});

function recompute(resetPolicy = false) {
  let result = calculate(inputs);
  let plan = fromPlan(result);
  if (!plan) {
    // Fall back to safe GCP defaults if a pasted hash created an unplaceable executor.
    inputs = sanitize({ ...PLATFORM_DEFAULTS.gcp, manager: 'gcp' });
    result = calculate(inputs);
    plan = fromPlan(result);
  }
  currentPlan = plan;
  if (resetPolicy) workbench.setOverrides({});
  workbench.setPlan(plan, inputs);
  workbench.render();
  workbench.syncAll();
  syncClusterControls();
  syncUrlHash();
}

shapeSelect.addEventListener('change', () => {
  const parts = shapeSelect.value.split('x');
  if (parts.length !== 2) return;
  const cores = Number(parts[0]);
  const memGb = Number(parts[1]);
  inputs = sanitize({ ...inputs, manager: 'gcp', nodeCores: cores, nodeMemGb: memGb, usableMemMb: null, usableCores: null, executorMemMb: null });
  recompute(false);
});

execCoresSelect.addEventListener('change', () => {
  const executorCores = execCoresSelect.value === 'auto' ? null : Number(execCoresSelect.value);
  inputs = sanitize({ ...inputs, manager: 'gcp', executorCores, executorMemMb: null });
  recompute(false);
});

dynamicCheck.addEventListener('change', () => {
  inputs = sanitize({ ...inputs, manager: 'gcp', dynamicAllocation: dynamicCheck.checked });
  recompute(false);
});

memoryOnlyCheck.addEventListener('change', () => {
  inputs = sanitize({ ...inputs, manager: 'gcp', calculator: memoryOnlyCheck.checked ? 'default' : 'dominant' });
  recompute(false);
});

let copyTimer = 0;
copyButton.addEventListener('click', async () => {
  if (!currentPlan) return;
  const url = standaloneUrl(inputs, workbench.getOverrides(), currentPlan.defaults);
  try {
    await navigator.clipboard.writeText(url);
    setIcon(copyIcon, 'check');
    copyLabel.textContent = 'Copied';
    copyButton.classList.add('is-copied');
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      setIcon(copyIcon, 'link');
      copyLabel.textContent = 'Copy link';
      copyButton.classList.remove('is-copied');
    }, 1500);
    showToast('Autoscaling link copied.');
  } catch {
    showToast('Could not copy to clipboard.');
  }
});

window.addEventListener('hashchange', () => {
  const next = decodeState(window.location.hash);
  inputs = next.inputs;
  workbench.setOverrides(next.overrides);
  recompute(false);
});

// Respect stored theme changes across tabs.
window.addEventListener('storage', (event) => {
  if (event.key !== STORE_THEME) return;
  const stored = readStored(STORE_THEME);
  if (stored === 'light' || stored === 'dark') {
    document.documentElement.dataset.theme = stored;
    syncThemeButton();
  }
});

const root = byId('as-page-root');
root.append(workbench.body, workbench.infoEl);

workbench.setOverrides(initial.overrides);
recompute(false);
