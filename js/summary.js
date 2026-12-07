// @ts-check
/**
 * Short texts that sum up a plan: the headline status, the tab title, the text to share.
 * Pure: no DOM, so every sentence here is tested.
 */
import { DEFAULT_INPUTS } from './engine.js';
import { int, jvmMemory, plural, size, trim } from './format.js';
import { nodeLoads } from './parts.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./engine.js').Result} Result
 * @typedef {import('./explain.js').Check} Check
 * @typedef {import('./fields.js').InputKey} InputKey
 * @typedef {import('./model.js').Evaluation} Evaluation
 */

export const APP_NAME = 'Spark Config Calculator';

/** @type {Record<Inputs['manager'], string>} */
export const PLATFORM_NAMES = { gcp: 'Google Cloud', yarn: 'YARN', k8s: 'Kubernetes' };

/**
 * Facts about the cluster that the tool filled in because nobody entered them.
 * The largest container and its cores exist on YARN only, so Kubernetes has two.
 * @param {Inputs} inputs
 * @returns {InputKey[]}
 */
export function assumedClusterValues(inputs) {
  /** @type {InputKey[]} */
  const keys = ['usableMemMb', 'usableCores'];
  if (inputs.manager !== 'k8s') keys.push('maxAllocMb', 'maxAllocVcores');
  return keys.filter((key) => inputs[key] === null);
}

/**
 * Checks that need action: warnings and problems, not notes.
 * @param {Check[]} checks
 * @returns {Check[]}
 */
export function seriousChecks(checks) {
  return checks.filter((check) => check.level !== 'info');
}

/**
 * What a warning means for the job, in the words shown on it. Checks carry a kind:
 * memory (can run out of memory or be killed for it), speed (slower or wasteful), setup (cluster facts).
 * @type {Record<string, string>}
 */
export const KIND_LABELS = { memory: 'Can run out of memory', speed: 'Slower', setup: 'Check the cluster' };

/**
 * @param {Check} check
 * @returns {'memory' | 'speed' | 'setup' | null}
 */
export function kindOf(check) {
  const kind = /** @type {{ kind?: string }} */ (check).kind;
  return kind === 'memory' || kind === 'speed' || kind === 'setup' ? kind : null;
}

/**
 * The consequence and the title of a warning as one line: "Can run out of memory: Python workers have little room".
 * @param {Check} check
 */
export function warningLine(check) {
  const kind = kindOf(check);
  return kind ? `${KIND_LABELS[kind]}: ${check.title}` : check.title;
}

/**
 * Warnings and problems in the order they should be read: what can run out of memory first.
 * @param {Check[]} checks
 * @returns {Check[]}
 */
export function rankedWarnings(checks) {
  const rank = (/** @type {Check} */ check) => (kindOf(check) === 'memory' ? 0 : 1);
  return seriousChecks(checks)
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank(a.check) - rank(b.check) || a.index - b.index)
    .map((item) => item.check);
}

/**
 * The status beside the answer. With a warning it names the first one in words, not only a count.
 * @param {Check[]} checks
 * @returns {{ text: string, more: string, notes: string, tone: 'ok' | 'memory' | 'caution' }}
 */
export function headlineStatus(checks) {
  const warnings = rankedWarnings(checks);
  const noteCount = checks.length - warnings.length;
  const notes = noteCount ? plural(noteCount, 'note') : '';
  const first = warnings[0];
  if (!first) return { text: 'No warnings', more: '', notes, tone: 'ok' };
  return {
    text: warningLine(first),
    more: warnings.length > 1 ? `+${warnings.length - 1} more` : '',
    notes,
    tone: kindOf(first) === 'memory' ? 'memory' : 'caution',
  };
}

/**
 * The text Copy puts on the clipboard: one comment line per warning, then the commands.
 * A warning must travel with the command it is about.
 * @param {string} code
 * @param {Check[]} checks
 */
export function withWarnings(code, checks) {
  const warnings = rankedWarnings(checks);
  if (!warnings.length) return code;
  // XML has its own comment marks, and may not hold two hyphens in a row inside one.
  const xml = code.trimStart().startsWith('<');
  const lines = warnings.map((check) => {
    const text = `Warning from the calculator: ${warningLine(check)}.`.replace(/\.\.$/, '.');
    return xml ? `<!-- ${text.replace(/--+/g, '-')} -->` : `# ${text}`;
  });
  return `${lines.join('\n')}\n${code}`;
}

/** @param {number} count */
export function warningText(count) {
  return count === 0 ? 'No warnings' : plural(count, 'warning');
}

/** @param {number} count */
export function assumedText(count) {
  return `${plural(count, 'cluster value')} assumed`;
}

/**
 * Why the count is not nodes times executors per node: the node with the driver holds fewer.
 * Null when every node holds the same, or when the count was set by hand and nodes are not full.
 * @param {Result} result
 * @returns {string | null}  "9 nodes × 4 + 1 node × 3"
 */
export function executorSpread(result) {
  const loads = nodeLoads(result);
  const first = loads[0];
  const second = loads[1];
  if (!result.driver || !first || !second) return null;
  if (loads.some((load) => load.used !== load.capacity)) return null;
  const others = loads.slice(1);
  if (others.some((load) => load.used !== second.used) || first.used >= second.used) return null;
  return `${plural(others.length, 'node')} × ${int(second.used)} + 1 node × ${int(first.used)}`;
}

/**
 * The answer in one line, without symbols a chat or a tab title could mangle.
 * @param {Evaluation} evaluation
 * @returns {string | null}  "39 x 4 cores x 10.9 GB", null while no layout fits
 */
function answerLine(evaluation) {
  const { executor, layout } = evaluation.result;
  if (!executor || !layout) return null;
  const count = `${evaluation.inputs.dynamicAllocation ? 'Up to ' : ''}${int(layout.executors)}`;
  return `${count} x ${plural(executor.cores, 'core')} x ${size(executor.heapMb)}`;
}

/**
 * The browser tab and a bookmark carry the answer.
 * @param {Evaluation} evaluation
 */
export function pageTitle(evaluation) {
  const answer = answerLine(evaluation);
  if (!answer) return APP_NAME;
  return `${answer} on ${plural(evaluation.result.resolved.workers, 'node')}: ${APP_NAME}`;
}

/**
 * Three lines to paste into a chat or a ticket: the cluster, the answer, the link.
 * @param {Evaluation} evaluation
 * @param {string} url
 */
export function planSummary(evaluation, url) {
  const { inputs, result, checks } = evaluation;
  const r = result.resolved;
  const cluster = `Cluster: ${plural(r.workers, 'node')} of ${plural(r.nodeCores, 'core')} and ${size(r.ramMb)} on ${PLATFORM_NAMES[inputs.manager]}`;
  const answer = answerLine(evaluation);
  const serious = seriousChecks(checks);
  /** @type {string} */
  let plan;
  if (!answer || !result.executor) {
    const problem = serious[0]?.title ?? 'see Checks';
    plan = `Plan: no layout fits these inputs (${problem})`;
  } else {
    const first = serious[0];
    const warnings = first ? `${warningText(serious.length)}: ${serious.map((check) => check.title).join('; ')}` : 'No warnings';
    plan = `Plan: ${answer.replace(/^Up to/, 'up to')} of heap (spark.executor.memory=${jvmMemory(result.executor.heapMb)}). ${warnings}`;
  }
  return [cluster, plan, url].join('\n');
}

/**
 * What a platform switch moved besides the platform, from the patch switchPlatform returns.
 * The patch may repeat values that already hold. Only what differs from before is reported.
 * @param {Partial<Inputs>} patch
 * @param {Inputs} before  the inputs the patch is applied to
 * @returns {string | null}  null when only the platform changed
 */
export function platformSwitchText(patch, before) {
  const to = patch.manager;
  if (!to || to === before.manager) return null;
  /** @type {string[]} */
  const moved = [];
  if (patch.dynamicAllocation !== undefined && patch.dynamicAllocation !== before.dynamicAllocation) {
    moved.push(patch.dynamicAllocation ? 'executors scale with load' : 'a fixed number of executors');
  }
  // Kubernetes has no resource calculator, so there is nothing to report for it.
  if (patch.calculator !== undefined && patch.calculator !== before.calculator && to !== 'k8s') {
    moved.push(patch.calculator === 'dominant' ? 'YARN counts memory and cores' : 'YARN counts memory only');
  }
  if (patch.tasksPerCore !== undefined && patch.tasksPerCore !== before.tasksPerCore) moved.push(`${plural(patch.tasksPerCore, 'partition')} per core`);
  if (!moved.length) return null;
  return `${PLATFORM_NAMES[to]} defaults applied: ${moved.join(', ')}.`;
}

/**
 * @typedef {'manager' | 'workers' | 'node' | 'language' | 'data' | 'skew' | 'expansion' | 'cache'} BlankId
 * @typedef {{ text: string, blank?: BlankId, empty?: boolean }} SentencePart
 */

/**
 * The cluster and the job as one sentence. Each blank is a value the reader can change in place.
 * "On [YARN], [10] nodes of [16 cores · 64 GB] run a [Scala, Java or SQL] job that reads [500 GB]."
 * @param {Inputs} inputs
 * @returns {SentencePart[]}
 */
export function sentenceParts(inputs) {
  const one = inputs.workers === 1;
  return [
    { text: 'On ' },
    { text: PLATFORM_NAMES[inputs.manager], blank: 'manager' },
    { text: ', ' },
    { text: int(inputs.workers), blank: 'workers' },
    { text: one ? ' node of ' : ' nodes of ' },
    { text: `${plural(inputs.nodeCores, 'core')} · ${size(inputs.nodeMemGb * 1024)}`, blank: 'node' },
    { text: one ? ' runs a ' : ' run a ' },
    { text: inputs.language === 'python' ? 'Python' : 'Scala, Java or SQL', blank: 'language' },
    { text: ' job that reads ' },
    inputs.dataGb === null
      ? { text: 'how much data?', blank: 'data', empty: true }
      : { text: size(inputs.dataGb * 1024), blank: 'data' },
  ];
}

/**
 * The job's data inputs as short chips: the data size, and whatever else is set away from its default.
 * They sit on the workload card, so a value set by an example is on screen, not only in the full list.
 * @param {Inputs} inputs
 * @returns {{ blank: BlankId, key: InputKey, text: string }[]}  empty while there is no data size
 */
export function jobChips(inputs) {
  if (inputs.dataGb === null) return [];
  /** @type {{ blank: BlankId, key: InputKey, text: string }[]} */
  const chips = [{ blank: 'data', key: 'dataGb', text: `${size(inputs.dataGb * 1024)} of input` }];
  if (inputs.skew !== DEFAULT_INPUTS.skew) chips.push({ blank: 'skew', key: 'skew', text: `skew ${trim(inputs.skew, 0)}×` });
  if (inputs.expansion !== DEFAULT_INPUTS.expansion) {
    chips.push({ blank: 'expansion', key: 'expansion', text: `${trim(inputs.expansion, 0)}× in memory` });
  }
  if (inputs.cacheData) chips.push({ blank: 'cache', key: 'cacheData', text: 'cached' });
  return chips;
}

/** @param {Inputs} inputs */
export function sentenceText(inputs) {
  return sentenceParts(inputs)
    .map((part) => part.text)
    .join('');
}

/**
 * @typedef {Object} DerivationStep
 * @property {string} title   the result of the step, with its number
 * @property {string} detail  the arithmetic, in a few words
 * @property {import('./parts.js').PartId} part  the part of the picture the step is about
 * @property {InputKey[]} inputs  the inputs that move this step
 */

/**
 * How the answer was worked out, as five steps with the live numbers. Each step points at the
 * part of the picture that explains it in full. Empty while no layout fits.
 * @param {Evaluation} evaluation
 * @returns {DerivationStep[]}
 */
export function derivation(evaluation) {
  const { inputs, result } = evaluation;
  const { executor, layout, driver, resolved: r } = result;
  if (!executor || !layout) return [];
  const manager = r.onYarn ? 'YARN' : 'pods';
  const box = r.onYarn ? 'container' : 'pod';
  const seat = driver ? (driver.kind === 'am' ? 'Application Master' : 'driver') : '';

  // 1. What a node offers.
  const share = Math.round((r.usableMemMb / r.ramMb) * 100);
  const memory = `${share}% of ${size(r.ramMb)}${inputs.usableMemMb === null ? ', assumed' : ', as entered'}`;
  const cores =
    r.usableCores === r.nodeCores
      ? `All ${plural(r.nodeCores, 'core')}${inputs.usableCores === null ? '' : ', as entered'}`
      : `${trimCores(r.usableCores)} of ${plural(r.nodeCores, 'core')}, as entered`;
  /** @type {DerivationStep} */
  const offer = {
    title: `A node offers ${size(r.usableMemMb)} and ${trimCores(r.usableCores)} ${r.usableCores === 1 ? 'core' : 'cores'}`,
    detail: `To ${manager}: ${memory}. ${cores}.`,
    part: 'node',
    inputs: ['usableMemMb', 'usableCores'],
  };

  // 2. Executors per node. Cores decide unless memory runs out first.
  const coresEach = `${plural(executor.cores, 'core')} each${inputs.executorCores === null ? '' : ', set by you'}`;
  const byCores = layout.perNode === layout.perNodeByCores;
  /** @type {DerivationStep} */
  const perNode = {
    title: `${plural(layout.perNode, 'executor')} per node`,
    detail: byCores
      ? `${trimCores(r.usableCores)} ${r.usableCores === 1 ? 'core' : 'cores'} ÷ ${coresEach}`
      : `${coresEach}. Memory runs out before cores: ${size(r.usableMemMb)} holds ${int(layout.perNode)}`,
    part: 'node',
    inputs: ['executorCores', 'calculator'],
  };

  // 3. The room each executor gets.
  const step = r.onYarn && r.stepMb > 1 ? `, in steps of ${size(r.stepMb)}` : '';
  /** @type {string} */
  let room;
  if (inputs.executorMemMb !== null) room = `The heap is set by you. The ${box} is the heap plus what sits outside it`;
  else if (layout.sizedForDriver) room = `Sized so the node with the ${seat} holds as many as the others${step}`;
  else if (executor.cappedByMaxAlloc) room = `Held to the largest ${box} ${manager === 'YARN' ? 'YARN allows' : 'allowed'}`;
  else room = `${size(r.usableMemMb)} ÷ ${int(layout.perNode)}${step}`;
  /** @type {DerivationStep} */
  const container = {
    title: `${size(executor.containerMb)} ${box} each`,
    detail: room,
    part: 'container',
    inputs: r.onYarn ? ['minAllocMb', 'maxAllocMb'] : ['executorMemMb'],
  };

  // 4. The heap inside it.
  const outside = [`${int(executor.overheadMb)} non-heap`];
  if (executor.offHeapMb > 0) outside.push(`${int(executor.offHeapMb)} off-heap`);
  if (executor.pysparkMb > 0) outside.push(`${int(executor.pysparkMb)} Python`);
  const rounding = executor.containerMb - executor.requestMb;
  if (rounding > 0) outside.push(`${int(rounding)} rounding`);
  /** @type {DerivationStep} */
  const heap = {
    title: `${size(executor.heapMb)} heap`,
    detail: `${int(executor.containerMb)} MB = ${int(executor.heapMb)} heap + ${outside.join(' + ')}`,
    part: 'heap',
    inputs: ['executorMemMb', 'overheadFactor'],
  };

  // 5. The count.
  const spread = executorSpread(result);
  /** @type {string} */
  let count;
  if (inputs.executorCount !== null && layout.executors !== layout.maxExecutors) {
    count = `Set by you. The cluster has room for ${int(layout.maxExecutors)}`;
  } else if (spread) {
    const taken = layout.perNode - layout.onDriverNode;
    count = `${spread}. The ${seat} takes ${taken === 1 ? 'one seat' : plural(taken, 'seat')}`;
  } else {
    count = `${plural(r.workers, 'node')} × ${int(layout.perNode)}${driver && !layout.sizedForDriver && layout.onDriverNode === layout.perNode ? `. The ${seat} fits beside them` : ''}`;
    if (layout.executors !== r.workers * layout.perNode) count = `The cluster has room for ${int(layout.maxExecutors)}`;
  }
  /** @type {DerivationStep} */
  const total = {
    title: `${inputs.dynamicAllocation ? 'Up to ' : ''}${plural(layout.executors, 'executor')}`,
    detail: `${count}.${inputs.dynamicAllocation ? ' Spark adds and removes them with the load.' : ''}`,
    part: 'cluster',
    inputs: ['workers', 'executorCount', 'dynamicAllocation'],
  };
  return [offer, perNode, container, heap, total];
}

/** Cores can be fractional on Kubernetes (allocatable CPU). @param {number} n */
function trimCores(n) {
  return Number.isInteger(n) ? int(n) : String(Number(n.toFixed(2)));
}
