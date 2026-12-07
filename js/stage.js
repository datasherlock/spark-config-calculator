// @ts-check
/**
 * The live picture: whether the workload fits, one node, and one executor inside it.
 * The answer itself sits above it, in lead.js.
 * Every box is sized by the numbers, resizes as inputs change, and can be clicked for its reason.
 */
import { createSegmented, h, icon, reconcile, setText, tweenNumber } from './dom.js';
import { EXAMPLES, matchesExample } from './examples.js';
import { flash } from './flash.js';
import { duration, int, plural, size, trim } from './format.js';
import { PART_FOR_CHECK, nodeLoads } from './parts.js';
import { derivation, jobChips } from './summary.js';

/**
 * @typedef {import('./model.js').Model} Model
 * @typedef {import('./model.js').Actions} Actions
 * @typedef {import('./parts.js').PartId} PartId
 * @typedef {import('./explain.js').Level} Level
 * @typedef {import('./engine.js').FitLevel} FitLevel
 */

/** Above this many executors, a node shows one block with a count instead of one block each. */
const MAX_BLOCKS = 16;
/** Core chips are drawn up to this many per executor. */
const MAX_CHIPS = 8;

/**
 * A clickable, focusable region of the picture.
 * @param {PartId} id
 * @param {string} className
 * @param {...import('./dom.js').Child} children
 */
function part(id, className, ...children) {
  return h('div', { class: `part ${className}`, dataset: { part: id }, role: 'button', tabindex: '0' }, ...children);
}

/**
 * @param {number} count
 * @param {string} className
 */
function chips(count, className) {
  return Array.from({ length: count }, () => h('span', { class: className, 'aria-hidden': 'true' }));
}

/**
 * A labelled cell of the executor box.
 * @param {PartId} id
 * @param {string} tone
 * @param {string} name
 * @param {string} [note]  a few words on what lives here, shown when the cell is wide enough
 */
function cell(id, tone, name, note) {
  const value = h('span', { class: 'cell-value' });
  const el = part(
    id,
    `cell tone-${tone}`,
    h('span', { class: 'cell-name', text: name }),
    value,
    note ? h('span', { class: 'cell-note', text: note }) : null,
  );
  return { el, value };
}

/** @type {Record<FitLevel, string>} */
const LEVEL_CLASS = { fits: 'is-fits', tight: 'is-tight', over: 'is-over' };

/**
 * One gauge of the workload strip: a need measured against a sure amount and a most amount.
 * @param {PartId} id
 * @param {string} title
 */
function gauge(id, title) {
  const verdict = h('span', { class: 'gauge-verdict' });
  const most = h('span', { class: 'gauge-most' });
  const sure = h('span', { class: 'gauge-sure' });
  const need = h('span', { class: 'gauge-need' });
  const track = h('div', { class: 'gauge-track', 'aria-hidden': 'true' }, most, sure, need);
  const caption = h('span', { class: 'gauge-caption' });
  const el = part(
    id,
    'gauge',
    h('div', { class: 'gauge-head' }, h('span', { class: 'gauge-title', text: title }), verdict),
    track,
    caption,
  );
  return {
    el,
    /**
     * @param {{ need: number, sure: number, most: number, level: FitLevel, verdict: string, caption: string } | null} state
     * @param {string} [idle]  what to say when there is nothing to measure
     */
    set(state, idle = '') {
      el.classList.toggle('is-idle', !state);
      for (const name of Object.values(LEVEL_CLASS)) el.classList.remove(name);
      if (!state) {
        setText(verdict, '');
        setText(caption, idle);
        return;
      }
      el.classList.add(LEVEL_CLASS[state.level]);
      const scale = Math.max(state.need, state.most) * 1.04 || 1;
      most.style.transform = `scaleX(${state.most / scale})`;
      sure.style.transform = `scaleX(${state.sure / scale})`;
      need.style.transform = `scaleX(${state.need / scale})`;
      setText(verdict, state.verdict);
      setText(caption, state.caption);
    },
  };
}

/**
 * @param {Actions} actions
 * @returns {{ el: HTMLElement, update: (model: Model) => void, highlight: (part: PartId | null) => void, flash: (keys: import('./fields.js').InputKey[]) => void }}
 */
export function createStage(actions) {
  // ----- does the workload fit? -----
  const fitMeta = h('span', { class: 'tier-meta' });
  const taskGauge = gauge('tasks', 'Memory per task');
  const cacheGauge = gauge('storage', 'Cached data');
  const roundsValue = h('span', { class: 'rounds-value' });
  const roundsUnit = h('span', { class: 'rounds-unit' });
  const roundsTime = h('span', { class: 'rounds-time' });
  const roundsCaption = h('span', { class: 'gauge-caption' });
  const rounds = part(
    'tasks',
    'gauge rounds',
    h('div', { class: 'gauge-head' }, h('span', { class: 'gauge-title', text: 'Work to do' }), roundsTime),
    h('div', { class: 'rounds-line' }, roundsValue, roundsUnit),
    roundsCaption,
  );
  const gauges = h('div', { class: 'gauges' }, taskGauge.el, rounds, cacheGauge.el);
  // With no data size there is nothing to measure. Offer a job to start from instead of a paragraph.
  const exampleButtons = EXAMPLES.map((example) =>
    h('button', {
      type: 'button',
      class: 'example-chip',
      text: example.name,
      title: example.about,
      'aria-pressed': 'false',
      onclick: () => actions.change(example.patch, { label: `Example: ${example.name}`, flash: true }),
    }),
  );
  const examples = h(
    'div',
    { class: 'examples', role: 'group', 'aria-label': 'Start from an example job' },
    h('span', { class: 'examples-label', text: 'Try one' }),
    ...exampleButtons,
  );
  // With data, the job's own inputs are named here as chips, each opening its control.
  const jobChipList = h('div', { class: 'job-chips', role: 'group', 'aria-label': 'What the job reads' });
  const fitPrompt = h('div', { class: 'fit-prompt' }, examples);
  const fitTier = h(
    'div',
    { class: 'tier tier-fit' },
    h('header', { class: 'tier-head' }, h('h2', { text: 'Does the workload fit?' }), jobChipList, fitMeta, fitPrompt),
    gauges,
  );

  // ----- node -----
  const nodeTitle = h('h2');
  const nodeMeta = h('span', { class: 'tier-meta' });
  const nodeChoice = createSegmented({
    label: 'Which node to show',
    className: 'is-small',
    options: [],
    onSelect: (value) => actions.setUi({ node: value === 'driver' ? 'driver' : 'typical', part: 'node', tab: 'explain' }),
  });
  // The switch is where the count shows as "9 nodes and 1 more", so the step about the count lights it.
  nodeChoice.el.dataset.part = 'cluster';
  const nodeBox = h('div', { class: 'node-box' });
  const nodeTier = part(
    'node',
    'tier tier-node',
    h('header', { class: 'tier-head' }, h('div', { class: 'tier-title' }, nodeTitle, nodeChoice.el), nodeMeta),
    nodeBox,
  );
  const beamToExecutor = h('div', { class: 'beam', 'aria-hidden': 'true' });

  // ----- executor -----
  const executorMeta = h('span', { class: 'tier-meta' });
  const heapValue = h('span', { class: 'box-value' });
  const unifiedValue = h('span', { class: 'box-value' });
  const execution = cell('execution', 'execution', 'Execution', 'Shuffles, joins, sorts and aggregations');
  const storage = cell('storage', 'storage', 'Storage', 'Cached data');
  const user = cell('user', 'user', 'Your objects', 'Your own data structures and Spark’s metadata');
  const reserved = cell('reserved', 'reserved', 'Reserved');
  const overhead = cell('overhead', 'overhead', 'Non-heap overhead');
  const offheap = cell('offheap', 'offheap', 'Off-heap');
  const python = cell('python', 'python', 'Python workers');
  const rounding = cell('rounding', 'idle', 'Rounding');
  const taskChips = h('div', { class: 'task-chips' });
  const taskNote = h('span', { class: 'task-note' });
  const tasks = part('tasks', 'tasks', taskChips, taskNote);
  execution.el.append(tasks);
  const shared = h(
    'span',
    { class: 'shared', 'aria-hidden': 'true', title: 'Execution and storage borrow each other’s free space' },
    icon('compare'),
  );
  const unified = part(
    'unified',
    'box box-unified',
    h('div', { class: 'box-head' }, h('span', { class: 'box-name', text: 'Execution and storage' }), unifiedValue),
    h('div', { class: 'box-row' }, execution.el, shared, storage.el),
  );
  const heap = part(
    'heap',
    'box box-heap',
    h('div', { class: 'box-head' }, h('span', { class: 'box-name', text: 'JVM heap' }), heapValue),
    h('div', { class: 'box-row' }, unified, user.el, reserved.el),
  );
  const executorBox = h('div', { class: 'executor-box' }, heap, overhead.el, offheap.el, python.el, rounding.el);
  const executorTier = part(
    'container',
    'tier tier-executor',
    h('header', { class: 'tier-head' }, h('h2', { text: 'One executor' }), executorMeta),
    executorBox,
  );

  const blocked = h(
    'div',
    { class: 'blocked', hidden: true },
    h('h2', { text: 'No layout fits these inputs' }),
    h('p', { text: 'The problem and a way out are listed under Checks.' }),
  );
  const tiers = h('div', { class: 'tiers' }, fitTier, nodeTier, beamToExecutor, executorTier);
  const el = h('section', { class: 'panel stage', 'aria-label': 'Picture of the layout' }, tiers, blocked);

  // ----- interaction -----
  /** @param {EventTarget | null} target */
  const partOf = (target) => {
    if (!(target instanceof Element) || target.closest('button, .segmented')) return null;
    const node = target.closest('[data-part]');
    return node instanceof HTMLElement ? /** @type {PartId} */ (node.dataset.part) : null;
  };
  el.addEventListener('click', (event) => {
    const id = partOf(event.target);
    if (id) actions.selectPart(id);
  });
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (!(event.target instanceof HTMLElement) || !event.target.matches('[data-part]')) return;
    event.preventDefault();
    const id = partOf(event.target);
    if (id) actions.selectPart(id);
  });

  /** @type {PartId | null} */
  let lit = null;
  /** @type {PartId | null} */
  let selected = null;
  /** @type {Map<string, Level>} */
  let flags = new Map();
  const paint = () => {
    for (const node of Array.from(el.querySelectorAll('[data-part]'))) {
      const id = /** @type {HTMLElement} */ (node).dataset.part ?? '';
      node.classList.toggle('is-selected', id === selected);
      node.classList.toggle('is-lit', id === lit);
      const flag = flags.get(id);
      if (flag) node.setAttribute('data-flag', flag);
      else node.removeAttribute('data-flag');
    }
  };

  return {
    el,
    highlight(id) {
      lit = id;
      paint();
    },
    flash(keys) {
      // The chip that names the value, and the gauges and boxes the value moves.
      for (const key of keys) flash(jobChipList.querySelector(`[data-key="${key}"]`));
      const has = (/** @type {import('./fields.js').InputKey[]} */ ...names) => names.some((name) => keys.includes(name));
      if (has('dataGb', 'skew', 'expansion', 'maxPartitionMb', 'tasksPerCore')) {
        flash(taskGauge.el);
        flash(tasks);
      }
      if (has('dataGb', 'tasksPerCore', 'maxPartitionMb')) flash(rounds);
      if (has('cacheData') || (has('dataGb', 'expansion') && !cacheGauge.el.classList.contains('is-idle'))) flash(cacheGauge.el);
      if (has('language')) flash(python.el);
    },
    update(model) {
      const { now, ui } = model;
      const { result, inputs } = now;
      const { executor: plan, layout, usage, driver, workload, resolved: r } = result;
      const ok = Boolean(plan && layout && usage);
      tiers.hidden = !ok;
      blocked.hidden = ok;
      // While the worked answer is open, the step in view decides which part is outlined.
      selected = ui.part === 'answer' ? (derivation(now)[ui.step]?.part ?? null) : ui.part;
      flags = new Map();
      for (const check of now.checks) {
        const id = PART_FOR_CHECK[check.id];
        if (!id) continue;
        const current = flags.get(id);
        if (!current || (current === 'info' && check.level !== 'info')) flags.set(id, check.level);
      }
      if (!plan || !layout || !usage) {
        paint();
        return;
      }
      const onYarn = r.onYarn;
      const driverName = driver ? (driver.kind === 'am' ? 'Application Master' : 'driver') : '';

      // Does the workload fit?
      gauges.hidden = !workload;
      fitPrompt.hidden = Boolean(workload);
      fitMeta.textContent = workload ? 'an estimate from sizes, not a forecast' : '';
      jobChipList.hidden = !workload;
      reconcile(
        jobChipList,
        workload ? jobChips(inputs) : [],
        (chip) => chip.key,
        (chip) => {
          const button = h('button', {
            type: 'button',
            class: 'blank job-chip',
            dataset: { key: chip.key },
            'aria-haspopup': 'dialog',
            onclick: () => actions.openBlank(chip.blank, button),
          });
          return button;
        },
        (button, chip) => {
          if (setText(button, chip.text)) button.setAttribute('aria-label', `${chip.text}. Change it`);
        },
      );
      EXAMPLES.forEach((example, index) => {
        exampleButtons[index]?.setAttribute('aria-pressed', String(matchesExample(example, inputs)));
      });
      if (workload) {
        const stage = workload.worstStage === 'shuffle' ? 'after a shuffle' : 'while reading';
        // A full cache leaves each task less. The gauge uses that smaller share, as the check does.
        const most = workload.cache?.taskShareMb ?? workload.taskShareMb;
        const over = workload.level === 'over' || workload.worstNeedMb > most;
        // In a join, adaptive execution splits a skewed partition. A group-by or a window does not.
        const splitInJoin = over && workload.aqeSplitsSkew && workload.levelInJoin !== 'over';
        taskGauge.set({
          need: workload.worstNeedMb,
          sure: Math.min(workload.guaranteedMb, most),
          most,
          level: over ? 'over' : workload.level,
          verdict: splitInJoin ? 'Over in a group-by' : over ? 'Spills to disk' : workload.level === 'fits' ? 'Fits' : 'Tight',
          caption: splitInJoin
            ? `Largest task, ${stage}: ${size(workload.worstNeedMb)} of ${size(most)}. A join splits it. A group-by or a window spills to disk.`
            : `Largest task, ${stage}: ${size(workload.worstNeedMb)}. It is guaranteed ${size(Math.min(workload.guaranteedMb, most))}, up to ${size(most)} ${workload.cache ? 'once the cache is full' : 'if other tasks use less'}.`,
        });
        tweenNumber(roundsValue, workload.scanRounds, int);
        roundsUnit.textContent = workload.scanRounds === 1 ? 'round of tasks' : 'rounds of tasks';
        roundsTime.textContent = workload.scanSeconds != null ? `≈ ${duration(workload.scanSeconds)}` : '';
        roundsCaption.textContent = `${int(workload.readPartitions)} partitions, ${int(usage.taskCores)} at a time. ${
          workload.scanSeconds != null ? 'Time is for the read only.' : 'For a time, add seconds per task.'
        }`;
        const cache = workload.cache;
        cacheGauge.set(
          cache
            ? {
                need: cache.needMb,
                sure: cache.protectedMb,
                most: cache.poolMb,
                level: cache.level,
                verdict: cache.level === 'fits' ? 'Fits' : cache.level === 'tight' ? 'Fits while idle' : 'Does not fit',
                caption: `Needs ${size(cache.needMb)}. ${size(cache.protectedMb)} protected, ${size(cache.poolMb)} at most.`,
              }
            : null,
          'Not cached. To check it, turn on “Cache the input in memory”.',
        );
      }

      // Node
      const loads = nodeLoads(result);
      const canChoose = Boolean(driver) && loads.length > 1;
      // The full name fits when the picture is wide: a desktop window with the inputs not docked.
      const roomy = ui.inputs !== 'docked' && window.matchMedia('(min-width: 1240px)').matches;
      const zoomDriver = Boolean(driver) && (ui.node === 'driver' || loads.length === 1);
      const zoomIndex = zoomDriver || !driver ? 0 : 1;
      const load = loads[zoomIndex] ?? { capacity: layout.perNode, used: layout.perNode, hasDriver: false };
      nodeTitle.textContent = canChoose ? 'One of' : load.hasDriver ? `The node, with the ${driverName}` : 'One worker node';
      nodeChoice.el.hidden = !canChoose;
      nodeChoice.setOptions([
        { value: 'typical', label: `${int(r.workers - 1)} ${r.workers - 1 === 1 ? 'node' : 'nodes'}` },
        { value: 'driver', label: `1 with the ${driverName === 'Application Master' && !roomy ? 'AM' : driverName}` },
      ]);
      nodeChoice.set(zoomDriver ? 'driver' : 'typical');
      const tasksHere = load.used * plan.cores;
      const sharing = tasksHere > r.usableCores;
      nodeMeta.textContent = sharing
        ? `${int(tasksHere)} tasks share ${plural(r.usableCores, 'core')} on this node`
        : `${plural(r.workers, 'node')} · ${size(r.ramMb)} and ${plural(r.nodeCores, 'core')} each`;
      nodeMeta.classList.toggle('is-over', sharing);
      nodeBox.classList.toggle('is-sharing', sharing);
      const driverMb = load.hasDriver && driver ? driver.containerMb : 0;
      const idleMb = Math.max(0, r.usableMemMb - load.capacity * plan.containerMb - driverMb);
      const idleCores = Math.max(
        0,
        r.usableCores - load.capacity * plan.cores - (load.hasDriver && driver ? driver.cores : 0),
      );
      /** @typedef {{ key: string, kind: 'executor' | 'free' | 'driver' | 'idle' | 'system', mb: number, count: number }} Block */
      /** @type {Block[]} */
      const blocks = [];
      if (load.capacity <= MAX_BLOCKS) {
        for (let i = 0; i < load.capacity; i++) {
          blocks.push({ key: `slot-${i}`, kind: i < load.used ? 'executor' : 'free', mb: plan.containerMb, count: 1 });
        }
      } else {
        blocks.push({ key: 'slot-all', kind: 'executor', mb: load.capacity * plan.containerMb, count: load.used });
      }
      blocks.push(
        { key: 'driver', kind: 'driver', mb: driverMb, count: 1 },
        { key: 'idle', kind: 'idle', mb: idleMb, count: idleCores },
        { key: 'system', kind: 'system', mb: Math.max(0, r.ramMb - r.usableMemMb), count: 1 },
      );
      /** @type {Record<Block['kind'], PartId>} */
      const partFor = { executor: 'container', free: 'cluster', driver: 'driver', idle: 'idle', system: 'system' };
      reconcile(
        nodeBox,
        blocks,
        (block) => block.key,
        () => part('node', 'block'),
        (blockEl, block) => {
          blockEl.dataset.part = partFor[block.kind];
          for (const kind of /** @type {const} */ (['executor', 'free', 'driver', 'idle', 'system'])) {
            blockEl.classList.toggle(`block-${kind}`, kind === block.kind);
          }
          blockEl.classList.toggle('is-empty', block.mb <= 0);
          blockEl.style.flexGrow = String(Math.max(0, block.mb));
          const assumed = inputs.usableMemMb == null;
          const signature = `${block.kind}|${block.count}|${plan.cores}|${Math.round(block.mb)}|${driverName}|${onYarn}|${assumed}`;
          if (blockEl.dataset.signature === signature) return;
          blockEl.dataset.signature = signature;
          /** @type {HTMLElement[]} */
          let content = [];
          if (block.kind === 'executor') {
            content =
              block.count > 1
                ? [h('span', { class: 'block-name', text: `${int(block.count)} executors` })]
                : [
                    h(
                      'span',
                      { class: 'core-chips' },
                      ...(plan.cores <= MAX_CHIPS
                        ? chips(plan.cores, 'core-chip')
                        : [h('span', { class: 'block-name', text: `${int(plan.cores)} cores` })]),
                    ),
                    h('span', { class: 'block-value', text: size(block.mb) }),
                  ];
          } else if (block.kind === 'free') {
            content = [h('span', { class: 'block-name', text: 'free' })];
          } else if (block.kind === 'driver') {
            content = [
              h('span', { class: 'block-name', text: driverName === 'driver' ? 'Driver' : 'AM' }),
              h('span', { class: 'block-value', text: size(block.mb) }),
            ];
          } else if (block.kind === 'idle') {
            content = [
              h('span', { class: 'core-chips' }, ...chips(Math.min(block.count, MAX_CHIPS), 'core-chip is-idle')),
              h('span', { class: 'block-name', text: 'unused' }),
              h('span', { class: 'block-value', text: size(block.mb) }),
            ];
          } else {
            content = [
              h('span', { class: 'block-name', text: onYarn ? 'Not for YARN' : 'Not for pods' }),
              h('span', { class: 'block-value', text: size(block.mb) }),
              h('span', { class: 'block-note', text: assumed ? '25%, assumed' : `${trim((block.mb / r.ramMb) * 100, 0)}%, as set` }),
            ];
          }
          blockEl.replaceChildren(...content);
        },
      );
      // The wedge to the executor box starts under the first executor block.
      const firstShare =
        load.capacity > 0 ? ((load.capacity <= MAX_BLOCKS ? 1 : load.capacity) * plan.containerMb) / r.ramMb : 0;
      beamToExecutor.style.setProperty('--to', `${(Math.min(1, firstShare) * 100).toFixed(2)}%`);

      // Executor
      executorMeta.textContent = `${size(plan.containerMb)} ${onYarn ? 'container' : 'pod'} · ${plural(plan.cores, 'core')}`;
      heap.style.flexGrow = String(plan.heapMb);
      heapValue.textContent = size(plan.heapMb);
      unified.style.flexGrow = String(plan.regions.unifiedMb);
      unifiedValue.textContent = size(plan.regions.unifiedMb);
      /** @type {[{ el: HTMLElement, value: HTMLElement }, number][]} */
      const cells = [
        [execution, plan.regions.executionMb],
        [storage, plan.regions.storageMb],
        [user, plan.regions.userMb],
        [reserved, plan.regions.reservedMb],
        [overhead, plan.overheadMb],
        [offheap, plan.offHeapMb],
        [python, plan.pysparkMb],
        [rounding, plan.containerMb - plan.requestMb],
      ];
      for (const [item, mb] of cells) {
        item.el.style.flexGrow = String(Math.max(0, mb));
        item.el.classList.toggle('is-empty', mb <= 0);
        setText(item.value, size(mb));
      }

      // Tasks. A skewed join makes one task far larger than the rest, so one chip stands for it
      // and the others show a usual task. Only what is over its share turns red.
      const share = workload ? (workload.cache?.taskShareMb ?? workload.taskShareMb) : 1;
      const usualNeedMb = workload ? Math.max(workload.taskNeedMb, workload.shuffleNeedMb / Math.max(1, inputs.skew)) : 0;
      const usualOver = Boolean(workload && usualNeedMb > share);
      const worstOver = Boolean(workload && (workload.level === 'over' || workload.worstNeedMb > share));
      const taskSignature = `${plan.cores}|${Boolean(workload)}`;
      if (taskChips.dataset.signature !== taskSignature) {
        taskChips.dataset.signature = taskSignature;
        taskChips.replaceChildren(
          ...(plan.cores <= MAX_CHIPS
            ? Array.from({ length: plan.cores }, () =>
                h('span', { class: 'task-chip' }, h('span', { class: 'task-fill' })),
              )
            : [h('span', { class: 'task-chip is-count' }, h('span', { class: 'task-fill' }), `×${int(plan.cores)}`)]),
        );
      }
      Array.from(taskChips.children).forEach((chip, index) => {
        const largest = index === 0;
        const need = largest && workload ? workload.worstNeedMb : usualNeedMb;
        /** @type {HTMLElement} */ (chip).style.setProperty('--fill', String(workload ? Math.min(1, need / share) : 0));
        chip.classList.toggle('is-over', largest ? worstOver : usualOver);
      });
      tasks.classList.toggle('has-data', Boolean(workload));
      tasks.classList.toggle('is-over', usualOver);
      taskNote.textContent = workload
        ? `${plural(plan.cores, 'task')} · largest needs ${size(workload.worstNeedMb)} of ${size(share)}`
        : `${plural(plan.cores, 'task')} at once · ${size(plan.taskShareMb)} each`;

      paint();
    },
  };
}
