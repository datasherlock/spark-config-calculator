// @ts-check
/**
 * The autoscaling simulator dialog. Opens from the top bar on Google Cloud.
 * Left: the numbers taken from the plan and the policy inputs. Right: what happens, a step chart of
 * workers against waiting memory, and the arithmetic of the evaluation that is selected.
 * All maths and all wording come from autoscale.js; this file only draws.
 */
import {
  FIELD_GROUPS,
  LEFT_OUT,
  POLICY_FIELDS,
  applyPolicyOverride,
  buildAutoscaleHash,
  describeStep,
  fromPlan,
  parsePolicyInput,
  sanitisePolicy,
  simulate,
  summarise,
  whenText,
} from './autoscale.js';
import { AUTOSCALE_SOURCES } from './autoscale-sources.js';
import { h, icon, reducedMotion } from './dom.js';
import { int, plural, size, trim } from './format.js';
import { encodeInputs } from './store.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./autoscale.js').Policy} Policy
 * @typedef {import('./autoscale.js').PolicyKey} PolicyKey
 * @typedef {import('./autoscale.js').PolicyField} PolicyField
 * @typedef {import('./autoscale.js').Simulation} Simulation
 * @typedef {import('./autoscale.js').Step} Step
 * @typedef {import('./autoscale-sources.js').AutoscaleSourceId} AutoscaleSourceId
 * @typedef {{ title: string, text: string, sources: AutoscaleSourceId[] }} Info
 * @typedef {NonNullable<ReturnType<typeof fromPlan>>} AutoscalePlan
 * @typedef {{
 *   mode: 'modal' | 'page',
 *   onCloseModal?: () => void,
 *   clusterEditor?: HTMLElement | null,
 *   onPolicyChange?: (overrides: Partial<Record<PolicyKey, number>>, defaults: Policy) => void,
 * }} WorkbenchOptions
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * The page typesets three formulas as maths, so their quotes are the page's source text for that maths.
 * This is how each one reads, shown under the quote.
 * @type {Partial<Record<AutoscaleSourceId, string>>}
 */
const FORMULA_READS = {
  asEstimatePending:
    'It reads: round up the average, over the cooldown period, of (pending + available + allocated + reserved) divided by the resource of one worker.',
  asEstimateNoPending:
    'It reads: round up the average, over the cooldown period, of (allocated + reserved) divided by the resource of one worker.',
  asDelta: 'It reads: the change wanted is the estimated worker count minus the current worker count.',
};

/**
 * @param {string} tag
 * @param {Record<string, string | number>} attrs
 * @param {...(SVGElement | string)} children
 * @returns {SVGElement}
 */
function s(tag, attrs, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  el.append(...children);
  return el;
}

/**
 * The quotes behind a statement. Built here from this feature's own sources, because the panel has to
 * live inside the dialog: anything outside an open modal dialog cannot be clicked.
 * @param {AutoscaleSourceId[]} ids
 */
function sourceList(ids) {
  const list = h('ul', { class: 'sources' });
  for (const id of ids) {
    const source = AUTOSCALE_SOURCES[id];
    const origin =
      source.kind === 'none'
        ? h('span', { class: 'source-origin' }, source.title)
        : h(
            'a',
            { class: 'source-origin', href: source.url, target: '_blank', rel: 'noopener' },
            `Google Cloud documentation · ${source.title}`,
            icon('open'),
          );
    const reads = FORMULA_READS[id];
    list.append(
      h(
        'li',
        { class: `source source-${source.kind}` },
        h('q', { class: reads ? 'source-quote is-code' : 'source-quote' }, source.quote),
        reads ? h('span', { class: 'as-maths-note', text: `A formula, as the page's source writes it. ${reads}` }) : null,
        origin,
      ),
    );
  }
  return list;
}

/** One floating panel inside the dialog, reused by every "where this comes from" button. */
function createInfo() {
  const title = h('h3', { class: 'info-title' });
  const text = h('p', { class: 'info-text' });
  const sources = h('div', { class: 'info-sources' });
  const el = h('div', { class: 'info-panel', popover: 'auto', role: 'note' }, title, text, sources);
  /** @type {HTMLElement | null} */
  let anchorEl = null;
  let closedFor = { anchor: /** @type {HTMLElement | null} */ (null), at: 0 };

  el.addEventListener('toggle', (event) => {
    const open = /** @type {ToggleEvent} */ (event).newState === 'open';
    anchorEl?.setAttribute('aria-expanded', String(open));
    if (!open) {
      closedFor = { anchor: anchorEl, at: performance.now() };
      anchorEl = null;
    }
  });

  return {
    el,
    /**
     * @param {HTMLElement} anchor
     * @param {Info} info
     */
    show(anchor, info) {
      if (el.matches(':popover-open')) {
        const same = anchorEl === anchor;
        el.hidePopover();
        if (same) return;
      } else if (closedFor.anchor === anchor && performance.now() - closedFor.at < 300) {
        // The click that closed the panel by light dismiss must not open it again.
        return;
      }
      title.textContent = info.title;
      text.textContent = info.text;
      text.hidden = !info.text;
      sources.replaceChildren(sourceList(info.sources));
      anchorEl = anchor;
      el.showPopover();
      const box = anchor.getBoundingClientRect();
      const margin = 12;
      let left = box.left + box.width / 2 - el.offsetWidth / 2;
      left = Math.max(margin, Math.min(left, window.innerWidth - el.offsetWidth - margin));
      let top = box.bottom + 8;
      if (top + el.offsetHeight > window.innerHeight - margin) top = Math.max(margin, box.top - el.offsetHeight - 8);
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    },
    hide() {
      if (el.matches(':popover-open')) el.hidePopover();
    },
  };
}

/** @param {number} value */
const fieldText = (value) => trim(value, 3);

/**
 * Shared autoscaling workbench UI used by both the modal dialog (index.html) and the
 * standalone page (autoscale.html) with zero duplicated math or chart rendering.
 * @param {WorkbenchOptions} options
 */
export function createAutoscaleWorkbench(options) {
  const isPage = options.mode === 'page';
  const info = createInfo();

  /** @type {AutoscalePlan | null} */
  let plan = null;
  /** What the user changed. Everything else follows the plan. */
  /** @type {Partial<Record<PolicyKey, number>>} */
  let overrides = {};
  let selected = 0;
  /** @type {Step[]} */
  let steps = [];

  /**
   * @param {string} label
   * @param {() => Info} content
   */
  const infoButton = (label, content) => {
    const button = h(
      'button',
      { type: 'button', class: 'icon-button as-info', 'aria-label': label, title: label, 'aria-expanded': 'false' },
      icon('info'),
    );
    button.addEventListener('click', () => info.show(button, content()));
    return button;
  };

  // ---------- left: the plan and the inputs ----------

  const planFacts = h('ul', { class: 'as-plan-facts' });
  /** @type {AutoscaleSourceId[]} */
  let planSources = ['asYarnMemoryNotVm', 'asMemoryAndCores'];
  const planBlock = h(
    'section',
    { class: 'as-plan', 'aria-labelledby': 'as-plan-title' },
    h(
      'header',
      { class: 'as-group-head' },
      h('h3', { id: 'as-plan-title', text: isPage ? 'Worker and executor' : 'From your plan' }),
      infoButton('Where these numbers come from', () => ({
        title: isPage ? 'Worker and executor' : 'From your plan',
        text: isPage
          ? 'The simulator computes YARN-usable worker memory and executor size using the same engine as the Spark Config Calculator. Sizes are what YARN can hand out, not the whole VM.'
          : 'The simulator starts from the worker and the executor of the plan on the main screen. Sizes are what YARN can hand out, not the whole machine. Change them on the main screen.',
        sources: planSources,
      })),
    ),
    isPage ? (options.clusterEditor ?? null) : null,
    planFacts,
    isPage
      ? null
      : h('button', {
          type: 'button',
          class: 'as-link as-change',
          text: 'Change these on the main screen',
          onclick: () => options.onCloseModal?.(),
        }),
  );

  /** @type {Map<PolicyKey, { field: PolicyField, input: HTMLInputElement, row: HTMLElement }>} */
  const controls = new Map();

  /** @param {PolicyField} field */
  const fieldRow = (field) => {
    const id = `as-${field.key}`;
    const input = h('input', {
      id,
      type: 'text',
      inputmode: field.whole ? 'numeric' : 'decimal',
      autocomplete: 'off',
      spellcheck: 'false',
      title: `${fieldText(field.limits[0])} to ${int(field.limits[1])}`,
    });
    /** @param {number} value */
    const set = (value) => {
      if (!plan) return;
      overrides = applyPolicyOverride(overrides, plan.defaults, field.key, value);
      render();
      options.onPolicyChange?.(overrides, plan.defaults);
    };
    const note = h('p', { class: 'as-row-note', id: `${id}-note`, hidden: true, role: 'status' });
    input.setAttribute('aria-describedby', `${id}-note`);
    const range = `${fieldText(field.limits[0])} to ${int(field.limits[1])}`;
    input.addEventListener('input', () => {
      const typed = parsePolicyInput(input.value, field);
      const usable = Number.isFinite(typed);
      if (usable) {
        // A change to the policy starts the walk again from the first evaluation.
        selected = 0;
        set(typed);
      }
      // Say so while the box shows something other than the value in use.
      const used = policy()?.[field.key];
      const differs = used !== undefined && (!usable || Math.abs(typed - used) > 1e-9);
      note.hidden = !differs;
      if (differs) {
        note.textContent =
          field.key === 'secondaryMin' && usable && typed <= field.limits[1] && typed >= field.limits[0]
            ? `Not above the maximum. Using ${fieldText(used)}.`
            : `${range}. Using ${fieldText(used)}.`;
      }
    });
    // Leaving the box shows the value that is in use, which may have been brought inside its limits.
    input.addEventListener('change', () => {
      note.hidden = true;
      syncField(field.key, true);
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const current = policy()?.[field.key];
      if (current === undefined) return;
      selected = 0;
      set(Math.round((current + (event.key === 'ArrowUp' ? field.step : -field.step)) * 1000) / 1000);
      note.hidden = true;
      syncField(field.key, true);
    });
    const row = h(
      'div',
      { class: 'row as-row' },
      h(
        'div',
        { class: 'row-head' },
        h('label', { class: field.group === 'policy' ? 'row-label as-code-label' : 'row-label', for: id, text: field.label }),
        infoButton(`About ${field.label}`, () => ({ title: field.label, text: field.help, sources: field.sources })),
      ),
      h('div', { class: 'control as-control' }, input, field.unit ? h('span', { class: 'unit', text: field.unit }) : null),
      note,
    );
    controls.set(field.key, { field, input, row });
    return row;
  };

  const groups = FIELD_GROUPS.map(([id, title]) =>
    h(
      'section',
      { class: 'as-group', 'aria-labelledby': `as-group-${id}` },
      h('h3', { id: `as-group-${id}`, class: 'as-group-title', text: title }),
      ...POLICY_FIELDS.filter((field) => field.group === id).map(fieldRow),
    ),
  );

  const reset = h(
    'button',
    { type: 'button', class: 'text-button as-reset' },
    icon('reset'),
    h('span', { text: isPage ? 'Reset policy' : 'Reset to the plan' }),
  );
  reset.addEventListener('click', () => {
    overrides = {};
    selected = 0;
    render();
    for (const key of controls.keys()) syncField(key, true);
    if (plan) options.onPolicyChange?.(overrides, plan.defaults);
  });

  const inputs = h('div', { class: 'as-inputs' }, planBlock, ...groups, reset);

  // ---------- right: what happens ----------

  const summary = h('div', { class: 'as-summary', 'aria-live': 'polite' });
  const chartSvg = h('div', { class: 'as-chart-art', 'aria-hidden': 'true' });
  const chartButtons = h('div', { class: 'as-chart-buttons', role: 'group', 'aria-label': 'Evaluations. Left and Right arrows move between them.' });
  const chart = h('div', { class: 'as-chart' }, chartSvg, chartButtons);
  const legend = h(
    'ul',
    { class: 'as-legend', 'aria-hidden': 'true' },
    h('li', null, h('span', { class: 'as-key as-key-workers' }), 'Workers'),
    h('li', null, h('span', { class: 'as-key as-key-pending' }), 'Memory the job waits for'),
    h('li', null, h('span', { class: 'as-key as-key-bounds' }), 'Smallest and largest size'),
  );
  const figure = h('figure', { class: 'as-figure' }, chart, legend);

  const stepTitle = h('h3', { class: 'as-step-title' });
  const stepWhen = h('p', { class: 'as-step-when' });
  const previous = h('button', { type: 'button', class: 'icon-button as-previous', 'aria-label': 'Previous evaluation', title: 'Previous evaluation' }, icon('chevron'));
  const next = h('button', { type: 'button', class: 'icon-button as-next', 'aria-label': 'Next evaluation', title: 'Next evaluation' }, icon('chevron'));
  previous.addEventListener('click', () => select(selected - 1));
  next.addEventListener('click', () => select(selected + 1));
  const stepLines = h('ol', { class: 'as-lines' });
  const stepBox = h(
    'section',
    { class: 'as-step', 'aria-labelledby': 'as-step-title' },
    h('header', { class: 'as-step-head' }, h('div', { class: 'as-step-heading' }, stepTitle, stepWhen), previous, next),
    stepLines,
  );
  stepTitle.id = 'as-step-title';

  const leftOut = h(
    'p',
    { class: 'as-left-out' },
    h('span', { text: 'Not simulated, and why:' }),
    ...LEFT_OUT.map((item) => {
      const button = h('button', { type: 'button', class: 'as-link', text: item.label, 'aria-expanded': 'false' });
      button.addEventListener('click', () => info.show(button, { title: item.label, text: item.help, sources: item.sources }));
      return button;
    }),
  );

  const result = h('div', { class: 'as-result' }, summary, figure, stepBox, leftOut);

  const body = h('div', { class: 'as-body' }, inputs, result);

  /** @returns {Policy | null} */
  function policy() {
    return plan ? sanitisePolicy(overrides, plan.defaults) : null;
  }

  /**
   * Writes the value in use into a box. A box that has the focus keeps what is being typed.
   * @param {PolicyKey} key
   * @param {boolean} [force]
   */
  function syncField(key, force = false) {
    const control = controls.get(key);
    const current = policy();
    if (!control || !current || !plan) return;
    if (force || document.activeElement !== control.input) control.input.value = fieldText(current[key]);
    control.row.classList.toggle('is-changed', current[key] !== plan.defaults[key]);
  }

  /** @param {number} index */
  function select(index) {
    selected = Math.max(0, Math.min(steps.length - 1, index));
    paintSelection(true);
  }

  /**
   * @param {Simulation} simulation
   * @param {Policy} current
   */
  function drawChart(simulation, current) {
    // Drawn at the size it is shown, so its text stays readable: a narrow picture on a phone,
    // a shorter one on a short window, which leaves more room for the arithmetic.
    const narrow = window.innerWidth <= 860;
    const W = narrow ? Math.max(300, Math.min(720, window.innerWidth - 68)) : 720;
    const H = narrow ? 230 : window.innerHeight < 800 ? 170 : 224;
    const lowest = current.primaryWorkers + current.secondaryMin;
    const highest = current.primaryWorkers + current.secondaryMax;
    const most = Math.max(highest, ...steps.map((step) => Math.max(step.workers, step.workersAfter)), 1);
    const left = Math.max(30, Math.ceil(int(most).length * 6.8) + 10);
    const boundChars = Math.max(`largest ${int(highest)}`.length, lowest === highest ? 0 : `smallest ${int(lowest)}`.length);
    const right = Math.max(68, Math.ceil(boundChars * 6.2) + 10);
    const top = 16;
    const bottom = 58;
    const plotW = Math.max(80, W - left - right);
    const plotH = H - top - bottom;
    const upCount = simulation.up.steps.length;
    const downCount = simulation.down.steps.length;
    const gap = 0.7;
    const column = plotW / (upCount + downCount + gap);
    /** @param {number} index  position in the combined list of evaluations */
    const centre = (index) => left + (index + (index >= upCount ? gap : 0) + 0.5) * column;

    const scaleTop = most * 1.12;
    /** @param {number} workers */
    const y = (workers) => top + plotH - (workers / scaleTop) * plotH;
    const mostPending = Math.max(...steps.map((step) => step.readings.memory.pending), 1);
    /** @param {number} mb */
    const barHeight = (mb) => (mb / mostPending) * plotH * 0.86;

    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'as-svg', focusable: 'false' });
    svg.append(
      s(
        'defs',
        {},
        s(
          'linearGradient',
          { id: 'as-area-grad', x1: '0', y1: '0', x2: '0', y2: '1' },
          s('stop', { offset: '0%', style: 'stop-color: var(--primary); stop-opacity: 0.14' }),
          s('stop', { offset: '100%', style: 'stop-color: var(--primary); stop-opacity: 0' }),
        ),
      ),
    );

    // Worker axis: a few light lines with their counts.
    const tick = Math.max(1, Math.ceil(most / 4));
    for (let value = 0; value <= most; value += tick) {
      svg.append(
        s('line', { class: 'as-grid', x1: left, x2: W - right, y1: y(value), y2: y(value) }),
        s('text', { class: 'as-axis', x: left - 6, y: y(value) + 3.5, 'text-anchor': 'end' }, int(value)),
      );
    }

    // Worker step path and its soft gradient area fill.
    let path = `M${left} ${y(simulation.start)}`;
    steps.forEach((step, index) => {
      path += ` H${centre(index)} V${y(step.workersAfter)}`;
    });
    path += ` H${W - right}`;
    const areaPath = s('path', {
      class: 'as-area',
      d: `${path} V${top + plotH} H${left} Z`,
      fill: 'url(#as-area-grad)',
    });
    svg.append(areaPath);

    // Policy limits.
    const lowestLabelY = lowest === highest ? y(lowest) + 3.5 : Math.max(y(lowest) + 3.5, y(highest) + 14.5);
    for (const [value, name, labelY] of /** @type {const} */ ([
      [highest, 'largest', y(highest) + 3.5],
      [lowest, 'smallest', lowestLabelY],
    ])) {
      if (name === 'smallest' && lowest === highest) continue;
      svg.append(
        s('line', { class: 'as-bound', x1: left, x2: W - right, y1: y(value), y2: y(value) }),
        // Beside the plot, level with its line, clear of the worker line.
        s('text', { class: 'as-bound-label', x: W - right + 5, y: labelY }, `${name} ${int(value)}`),
      );
    }

    // Waiting memory at each evaluation.
    // Its size is written in a row of its own under the plot, and only when every label has room.
    const pendingText = (/** @type {number} */ mb) => {
      const [unit, value] = mb >= 1024 * 1024 ? ['TB', mb / (1024 * 1024)] : mb >= 1024 ? ['GB', mb / 1024] : ['MB', mb];
      return `${value >= 100 ? int(value) : trim(value, 1)} ${unit}`;
    };
    const showValues = steps.every((step) => pendingText(step.readings.memory.pending).length * 5.8 + 6 <= column);
    /** @type {{ el: SVGRectElement, index: number, cx: number }[]} */
    const bars = [];
    steps.forEach((step, index) => {
      const pending = step.readings.memory.pending;
      if (pending <= 0) return;
      const height = Math.max(2, barHeight(pending));
      const width = Math.min(34, column * 0.5);
      const cx = centre(index);
      const bar = /** @type {SVGRectElement} */ (
        s('rect', { class: 'as-bar', x: cx - width / 2, y: top + plotH - height, width, height, rx: 3 })
      );
      bars.push({ el: bar, index, cx });
      svg.append(bar);
      if (showValues) {
        svg.append(s('text', { class: 'as-bar-label', x: cx, y: top + plotH + 13, 'text-anchor': 'middle' }, pendingText(pending)));
      }
    });

    // Workers: flat until an evaluation, then a step to the new size.
    const workersPath = /** @type {SVGPathElement} */ (s('path', { class: 'as-workers', d: path }));
    svg.append(workersPath);
    steps.forEach((step, index) => {
      svg.append(
        s('circle', {
          class: step.decision.change === 0 || step.removalDuringJob ? 'as-dot is-still' : 'as-dot',
          cx: centre(index),
          cy: y(step.workersAfter),
          r: 4,
        }),
      );
    });

    // Where the job ends.
    const divider = left + (upCount + gap / 2) * column;
    svg.append(
      s('line', { class: 'as-divider', x1: divider, x2: divider, y1: top - 4, y2: top + plotH }),
      s('text', { class: 'as-divider-label', x: divider, y: top - 7, 'text-anchor': 'middle' }, 'the job ends'),
    );

    // Minutes under each evaluation, thinned when there are many.
    const every = Math.max(1, Math.ceil(26 / column));
    steps.forEach((step, index) => {
      const local = index >= upCount ? index - upCount : index;
      if (local % every !== 0) return;
      svg.append(s('text', { class: 'as-axis', x: centre(index), y: top + plotH + 27, 'text-anchor': 'middle' }, trim(step.time, 1)));
    });
    const upMiddle = left + (upCount * column) / 2;
    const downMiddle = left + (upCount + gap + downCount / 2) * column;
    svg.append(
      narrow
        ? s('text', { class: 'as-caption', x: left, y: H - 8 }, 'soonest minute, job asking')
        : s('text', { class: 'as-caption', x: Math.max(upMiddle, left + 100), y: H - 8, 'text-anchor': 'middle' }, 'soonest minute after the job starts asking'),
      s('text', { class: 'as-caption', x: Math.min(downMiddle, W - right - 32), y: H - 8, 'text-anchor': 'middle' }, 'after it ends'),
    );

    chartSvg.replaceChildren(svg);

    // Subtle 60fps entrance motion on chart redraw, skipped when reduced motion is preferred.
    if (!reducedMotion()) {
      const easeOut = 'cubic-bezier(0.16, 1, 0.3, 1)';
      if (typeof workersPath.getTotalLength === 'function' && typeof workersPath.animate === 'function') {
        const length = workersPath.getTotalLength();
        if (length > 0) {
          workersPath.animate(
            [
              { strokeDasharray: `${length} ${length}`, strokeDashoffset: length },
              { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 },
            ],
            { duration: 380, easing: easeOut },
          );
        }
      }
      if (typeof areaPath.animate === 'function') {
        areaPath.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 380, easing: easeOut });
      }
      const baseline = top + plotH;
      for (const bar of bars) {
        if (typeof bar.el.animate !== 'function') continue;
        bar.el.style.transformOrigin = `${bar.cx}px ${baseline}px`;
        bar.el.animate([{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], {
          duration: 280,
          delay: Math.min(bar.index * 22, 220),
          easing: easeOut,
          fill: 'backwards',
        });
      }
    }

    // One real button over each column, so every evaluation has a name, a focus ring and a click target.
    chartButtons.replaceChildren(
      ...steps.map((step, index) => {
        const button = h('button', {
          type: 'button',
          class: 'as-column',
          style: `left:${((centre(index) - column / 2) / W) * 100}%;width:${(column / W) * 100}%`,
          'aria-label': `Evaluation ${step.n} ${step.act === 'job' ? 'while the job asks' : 'after the job ends'}, ${whenText(step)}: ${
            step.workers === step.workersAfter ? `stays at ${plural(step.workers, 'worker')}` : `${int(step.workers)} to ${plural(step.workersAfter, 'worker')}`
          }`,
        });
        button.addEventListener('click', () => select(index));
        return button;
      }),
    );
  }

  chartButtons.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    select(selected + (event.key === 'ArrowRight' ? 1 : -1));
    /** @type {HTMLElement | undefined} */ (chartButtons.children[selected])?.focus();
  });

  /** @param {boolean} [announce] */
  function paintSelection(announce = false) {
    const current = policy();
    const step = steps[selected];
    if (!plan || !current || !step) return;
    Array.from(chartButtons.children).forEach((button, index) => {
      button.setAttribute('aria-pressed', String(index === selected));
      /** @type {HTMLElement} */ (button).tabIndex = index === selected ? 0 : -1;
    });
    const total = step.act === 'job' ? simulationUp : steps.length - simulationUp;
    stepTitle.textContent = `Evaluation ${step.n} of ${total} ${step.act === 'job' ? 'while the job asks' : 'after the job ends'}`;
    stepWhen.textContent = `${whenText(step)[0]?.toUpperCase() ?? ''}${whenText(step).slice(1)}. ${
      step.workers === step.workersAfter ? `Stays at ${plural(step.workers, 'worker')}.` : `${int(step.workers)} to ${plural(step.workersAfter, 'worker')}.`
    }`;
    previous.disabled = selected === 0;
    next.disabled = selected === steps.length - 1;
    stepLines.replaceChildren(
      ...describeStep(step, plan.cluster, current).map((line) =>
        h(
          'li',
          { class: 'as-line' },
          h('span', { class: 'as-line-text', text: line.text }),
          infoButton('Where this rule comes from', () => ({ title: 'Where this rule comes from', text: '', sources: line.sources })),
        ),
      ),
    );
    if (announce) {
      stepLines.scrollTop = 0;
      if (!reducedMotion() && typeof stepLines.animate === 'function') {
        stepLines.animate(
          [
            { opacity: 0, transform: 'translateY(4px)' },
            { opacity: 1, transform: 'translateY(0)' },
          ],
          { duration: 160, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
        );
      }
    }
  }

  let simulationUp = 0;

  function render() {
    const current = policy();
    if (!plan || !current) return;
    const { job, cluster } = plan;

    const perWorker =
      job.onDriverNode !== job.perNode && plan.driverName
        ? `${int(job.perNode)} fit on a worker, ${int(job.onDriverNode)} on the one that also holds the ${plan.driverName}.`
        : `${int(job.perNode)} fit on a worker.`;
    planFacts.replaceChildren(
      h('li', { text: `A worker gives YARN ${size(cluster.memPerWorkerMb)} and ${plural(cluster.coresPerWorker, 'core')}.` }),
      h('li', { text: `An executor takes ${size(job.containerMb)} and ${plural(job.executorCores, 'core')}. ${perWorker}` }),
      h('li', { text: cluster.useCores ? 'The autoscaler counts memory and cores.' : 'The autoscaler counts memory only, as on images before 2.2.' }),
    );
    planSources = cluster.useCores ? ['asYarnMemoryNotVm', 'asMemoryAndCores', 'asAllocated'] : ['asYarnMemoryNotVm', 'asMemoryOnlyBefore22', 'asMemoryAndCores', 'asAllocated'];

    for (const key of controls.keys()) syncField(key);
    reset.disabled = Object.keys(overrides).length === 0;

    const simulation = simulate(job, cluster, current);
    steps = [...simulation.up.steps, ...simulation.down.steps];
    simulationUp = simulation.up.steps.length;
    selected = Math.max(0, Math.min(steps.length - 1, selected));

    const lines = summarise(simulation, current);
    summary.replaceChildren(
      ...lines.map((line) =>
        h(
          'p',
          { class: 'as-summary-line' },
          h('span', { text: line.text }),
          infoButton('Where this comes from', () => ({ title: 'Where this comes from', text: '', sources: line.sources })),
        ),
      ),
    );
    figure.setAttribute('aria-label', lines.map((line) => line.text).join(' '));
    drawChart(simulation, current);
    paintSelection();
  }

  return {
    body,
    infoEl: info.el,
    /**
     * @param {AutoscalePlan | null} nextPlan
     * @param {Inputs | null} [_nextInputs]
     */
    setPlan(nextPlan, _nextInputs = null) {
      plan = nextPlan;
    },
    /** @param {Partial<Record<PolicyKey, number>>} next */
    setOverrides(next) {
      overrides = { ...next };
      selected = 0;
    },
    getOverrides() {
      return { ...overrides };
    },
    getPolicy() {
      return policy();
    },
    resetSelection() {
      selected = 0;
    },
    syncAll() {
      for (const key of controls.keys()) syncField(key, true);
    },
    render,
    focusChart() {
      /** @type {HTMLElement | undefined} */ (chartButtons.children[selected])?.focus();
    },
    hideInfo() {
      info.hide();
    },
  };
}

/**
 * Modal dialog wrapper used inside index.html. Shares 100% of the workbench UI with autoscale.html
 * and includes an "Open full page" link carrying the current plan and policy overrides.
 * @param {Actions} actions
 * @returns {{ el: HTMLDialogElement, open: () => void, update: (model: Model) => void }}
 */
export function createAutoscale(actions) {
  void actions;
  /** @type {AutoscalePlan | null} */
  let currentPlan = null;
  /** @type {Inputs | null} */
  let currentInputs = null;

  const openPageLink = /** @type {HTMLAnchorElement} */ (
    h(
      'a',
      {
        class: 'text-button as-open-page',
        href: 'autoscale.html',
        target: '_blank',
        rel: 'noopener',
        title: 'Open this autoscaling scenario in its own standalone page',
        'aria-label': 'Open full page',
      },
      h('span', { text: 'Open full page' }),
      icon('open'),
    )
  );

  function syncOpenPageHref() {
    if (!currentPlan || !currentInputs) {
      openPageLink.href = 'autoscale.html';
      return;
    }
    const hash = buildAutoscaleHash(encodeInputs(currentInputs), workbench.getOverrides(), currentPlan.defaults);
    openPageLink.href = hash ? `autoscale.html#${hash}` : 'autoscale.html';
  }

  /** @type {HTMLDialogElement} */
  let el;
  const workbench = createAutoscaleWorkbench({
    mode: 'modal',
    onCloseModal: () => el.close(),
    onPolicyChange: syncOpenPageHref,
  });

  el = /** @type {HTMLDialogElement} */ (
    h(
      'dialog',
      { class: 'dialog autoscale-dialog', 'aria-labelledby': 'autoscale-title', 'data-native-undo': true },
      h(
        'header',
        { class: 'dialog-head' },
        h(
          'div',
          { class: 'as-head-text' },
          h('h2', { id: 'autoscale-title', text: 'Autoscaling, step by step' }),
          h('p', { class: 'as-head-note', text: 'How a policy grows this cluster when the job asks for executors, and shrinks it when the job ends.' }),
        ),
        h(
          'div',
          { class: 'as-head-actions' },
          openPageLink,
          h('button', { type: 'button', class: 'icon-button', 'aria-label': 'Close', onclick: () => el.close() }, icon('close')),
        ),
      ),
      workbench.body,
      workbench.infoEl,
    )
  );
  el.addEventListener('click', (event) => {
    if (event.target === el) el.close();
  });
  el.addEventListener('close', () => workbench.hideInfo());

  return {
    el,
    open() {
      if (!currentPlan) return;
      workbench.resetSelection();
      syncOpenPageHref();
      el.showModal();
      workbench.render();
      workbench.syncAll();
      // Start on the chart, so Left and Right step through the evaluations at once.
      workbench.focusChart();
    },
    update(model) {
      const usable = model.now.inputs.manager === 'gcp' ? fromPlan(model.now.result) : null;
      currentPlan = usable;
      currentInputs = model.now.inputs;
      workbench.setPlan(usable, model.now.inputs);
      syncOpenPageHref();
      if (!el.open) return;
      if (!usable) el.close();
      else workbench.render();
    },
  };
}
