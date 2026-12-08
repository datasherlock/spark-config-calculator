// @ts-check
/**
 * Autoscaling simulator for Managed Service for Apache Spark on clusters (formerly Dataproc).
 * Pure functions: no DOM, no I/O. Memory is in MiB, time in minutes.
 *
 * It plays two acts. In the first the job asks for its executors and the cluster grows. In the second
 * the job has ended and the cluster shrinks. Each evaluation follows the steps on the Google Cloud page,
 * in the page's order: estimate, factor, minimum fraction, bounds. Every step names its entry in
 * autoscale-sources.js. What the page does not define is not simulated, and the text says so.
 */
import { int, plural, trim } from './format.js';

/**
 * @typedef {import('./autoscale-sources.js').AutoscaleSourceId} AutoscaleSourceId
 * @typedef {import('./engine.js').Result} Result
 *
 * @typedef {Object} Job  what the job asks YARN for, taken from the plan
 * @property {number} executors      executor containers the job asks for
 * @property {number} containerMb    one executor container
 * @property {number} executorCores  cores of one executor
 * @property {number} perNode        executors YARN puts on one worker
 * @property {number} onDriverNode   executors on the worker that also holds the driver or Application Master
 * @property {number} driverMb       driver or Application Master container, 0 when there is none
 * @property {number} driverCores
 *
 * @typedef {Object} Cluster  one worker as YARN sees it, taken from the plan
 * @property {number} memPerWorkerMb
 * @property {number} coresPerWorker
 * @property {boolean} useCores  the autoscaler counts cores as well as memory
 *
 * @typedef {Object} Policy  the autoscaling policy and the one timing the user sets
 * @property {number} executors  executors the job asks for (overrides the plan's number)
 * @property {number} primaryWorkers  fixed: minInstances = maxInstances
 * @property {number} secondaryMin
 * @property {number} secondaryMax
 * @property {number} scaleUpFactor
 * @property {number} scaleDownFactor
 * @property {number} scaleUpMinWorkerFraction
 * @property {number} scaleDownMinWorkerFraction
 * @property {number} cooldownMin  cooldownPeriod, minutes
 * @property {number} joinMin      minutes before new workers take containers
 *
 * @typedef {keyof Policy} PolicyKey
 *
 * @typedef {Object} ResourceReading  one YARN resource, memory in MiB or cores
 * @property {number} pending
 * @property {number} available
 * @property {number} allocated
 * @property {number} reserved
 *
 * @typedef {Object} Readings
 * @property {number} running  executors that have a container
 * @property {number} waiting  executors still asked for
 * @property {number} room     executors the cluster can hold at this size
 * @property {ResourceReading} memory
 * @property {ResourceReading} cores
 *
 * @typedef {Object} Estimate
 * @property {boolean} usedPendingForm  pending was above 0, so available counts too
 * @property {number} sum
 * @property {number} quotient
 * @property {number} workers  the quotient rounded up
 *
 * @typedef {'enough' | 'factor' | 'threshold' | 'at-max' | 'at-min' | 'up' | 'down'} Outcome
 *   enough: the estimate equals the current size. factor: the factor rounded the change to nothing.
 *   threshold: below the minimum fraction. at-max, at-min: held by the policy's bounds.
 *
 * @typedef {Object} Decision
 * @property {Estimate} mem
 * @property {Estimate | null} cores  null when cores are not counted
 * @property {number} estimate
 * @property {'memory' | 'cores' | 'both'} basis  which resource gave the larger estimate
 * @property {number} estimatedDelta  estimate minus current workers
 * @property {number} factor
 * @property {number} product  estimatedDelta times factor, before rounding
 * @property {number} delta    after rounding
 * @property {number} fraction
 * @property {number} threshold  fraction times current workers
 * @property {boolean} passes
 * @property {boolean} exactlyAtThreshold  the one case where "at least" and "greater than" differ
 * @property {number} lowest   smallest size the policy allows
 * @property {number} highest  largest size the policy allows
 * @property {number} target   workers after this evaluation
 * @property {number} change   target minus current workers
 * @property {boolean} capped  the bounds cut the change
 * @property {Outcome} outcome
 *
 * @typedef {'job' | 'idle'} ActName
 *
 * @typedef {Object} Step  one evaluation
 * @property {ActName} act
 * @property {number} n     1-based within the act
 * @property {number} time  minutes since the act began
 * @property {number} workers  before the evaluation
 * @property {Readings} readings
 * @property {Decision} decision
 * @property {number} workersAfter
 * @property {number} settleAt  when the change has taken effect
 * @property {boolean} removalDuringJob  the formula asks to remove workers that the job still uses
 *
 * @typedef {'settled' | 'removal-during-job' | 'step-limit'} ActEnd
 *
 * @typedef {Object} Act
 * @property {ActName} name
 * @property {Step[]} steps
 * @property {number} startWorkers
 * @property {number} workers    at the end of the act
 * @property {ActEnd} end
 * @property {number} settledAt  when the last change took effect, 0 when nothing changed
 * @property {number} changes    evaluations that changed the size
 * @property {number} stillWaiting  executors without a container at the end
 *
 * @typedef {Object} Simulation
 * @property {number} start  workers before the job: primary plus minimum secondary
 * @property {Act} up    the job asks
 * @property {Act} down  the job has ended
 *
 * @typedef {Object} Line  one sentence and the sources behind it
 * @property {string} text
 * @property {AutoscaleSourceId[]} sources
 */

/**
 * Limits of the inputs. Factors, fractions, the cooldown and the primary minimum are the product's own
 * bounds (asFactorBounds, asFractionBounds, asCooldownBounds, asGroupBoundsApi). The lower limit of joinMin
 * is the documented "at least 1.5 minutes" (asJoinTime). The other upper limits only keep the boxes sane.
 */
export const LIMITS = Object.freeze({
  executors: /** @type {const} */ ([1, 100000]),
  primaryWorkers: /** @type {const} */ ([2, 10000]),
  secondary: /** @type {const} */ ([0, 10000]),
  factor: /** @type {const} */ ([0, 1]),
  fraction: /** @type {const} */ ([0, 1]),
  cooldownMin: /** @type {const} */ ([2, 1440]),
  joinMin: /** @type {const} */ ([1.5, 60]),
  /** Evaluations shown per act. A display limit, not a rule of the product. */
  maxSteps: 40,
});

/**
 * @typedef {Object} PolicyField  one input of the simulator
 * @property {PolicyKey} key
 * @property {'job' | 'size' | 'policy' | 'timing'} group
 * @property {string} label
 * @property {string} [unit]
 * @property {number} step   what the arrow keys add or take away
 * @property {boolean} whole
 * @property {readonly [number, number]} limits
 * @property {string} help   plain words, shown with the sources
 * @property {AutoscaleSourceId[]} sources
 */

export const FIELD_GROUPS = /** @type {const} */ ([
  ['job', 'The job'],
  ['size', 'Cluster size'],
  ['policy', 'Policy'],
  ['timing', 'Timing'],
]);

/** Policy fields keep the names they have in the policy file, because that is what gets typed there. */
/** @type {readonly PolicyField[]} */
export const POLICY_FIELDS = Object.freeze([
  {
    key: 'executors',
    group: 'job',
    label: 'Executors the job asks for',
    step: 1,
    whole: true,
    limits: LIMITS.executors,
    help: 'The executor containers the job asks YARN for. It starts at the number in your plan. With dynamic allocation Spark builds up to its request by doubling. The simulator skips the build-up and uses the full request from the start.',
    sources: ['asModelOfJob', 'asSparkStartsAtTwo', 'asSparkDoubling'],
  },
  {
    key: 'primaryWorkers',
    group: 'size',
    label: 'Primary workers',
    step: 1,
    whole: true,
    limits: LIMITS.primaryWorkers,
    help: 'Primary workers stay fixed here, as the page recommends. Only secondary workers are added and removed. A standard cluster has at least 2.',
    sources: ['asAvoidPrimary', 'asGroupBoundsApi', 'asWeightHint', 'asNotSimulatedSplit'],
  },
  {
    key: 'secondaryMin',
    group: 'size',
    label: 'Secondary workers, minimum',
    step: 1,
    whole: true,
    limits: LIMITS.secondary,
    help: 'minInstances of the secondary group. The cluster starts at the primary workers plus this many.',
    sources: ['asBounds', 'asGroupBoundsApi'],
  },
  {
    key: 'secondaryMax',
    group: 'size',
    label: 'Secondary workers, maximum',
    step: 1,
    whole: true,
    limits: LIMITS.secondary,
    help: 'maxInstances of the secondary group. It starts at the worker count of your plan minus the primary workers, so the largest size is the cluster you planned.',
    sources: ['asBounds', 'asGroupBoundsApi'],
  },
  {
    key: 'scaleUpFactor',
    group: 'policy',
    label: 'scaleUpFactor',
    step: 0.05,
    whole: false,
    limits: LIMITS.factor,
    help: 'The share of the wanted growth that is added in one evaluation, rounded up. 1 adds all of it at once. The page gives two different starting points for Spark with dynamic allocation: 0.05 in the section on this setting, and 1.0 in the section on Spark. This tool starts from the first.',
    sources: ['asScaleUpRounding', 'asScaleUpAdvice', 'asScaleUpAdviceSpark', 'asFactorBounds'],
  },
  {
    key: 'scaleDownFactor',
    group: 'policy',
    label: 'scaleDownFactor',
    step: 0.05,
    whole: false,
    limits: LIMITS.factor,
    help: 'The share of the wanted shrink that is removed in one evaluation, rounded toward zero. 0 never removes a worker.',
    sources: ['asScaleDownRounding', 'asScaleDownAdvice', 'asScaleDownZeroAdvice', 'asFactorBounds'],
  },
  {
    key: 'scaleUpMinWorkerFraction',
    group: 'policy',
    label: 'scaleUpMinWorkerFraction',
    step: 0.05,
    whole: false,
    limits: LIMITS.fraction,
    help: 'A growth smaller than this share of the current size is skipped. 0 means every growth goes ahead.',
    sources: ['asThresholdUpApi', 'asThresholdExample', 'asFractionBounds'],
  },
  {
    key: 'scaleDownMinWorkerFraction',
    group: 'policy',
    label: 'scaleDownMinWorkerFraction',
    step: 0.05,
    whole: false,
    limits: LIMITS.fraction,
    help: 'A shrink smaller than this share of the current size is skipped. 0 means every shrink goes ahead.',
    sources: ['asThresholdDownApi', 'asThresholdDownExample', 'asSmallChangesAdvice', 'asFractionBounds'],
  },
  {
    key: 'cooldownMin',
    group: 'policy',
    label: 'cooldownPeriod',
    unit: 'min',
    step: 1,
    whole: false,
    limits: LIMITS.cooldownMin,
    help: 'The time between two evaluations. A new period starts once the last change has finished. From 2 minutes to 1 day.',
    sources: ['asWhenChecked', 'asCooldownApi', 'asCooldownBounds'],
  },
  {
    key: 'joinMin',
    group: 'timing',
    label: 'New workers join after',
    unit: 'min',
    step: 0.5,
    whole: false,
    limits: LIMITS.joinMin,
    help: 'How long new workers take before they run containers. This is yours to set. The documentation only says at least 1.5 minutes, and that is the starting value, so every time shown is the soonest it can be.',
    sources: ['asJoinTime', 'asNotSimulatedTiming'],
  },
]);

/** What the simulator leaves out, each with the reason. Shown under the arithmetic. */
/** @type {readonly { label: string, help: string, sources: AutoscaleSourceId[] }[]} */
export const LEFT_OUT = Object.freeze([
  {
    label: 'How the job is modelled',
    help: 'The job asks for all its executors at once and keeps asking until it ends. Nothing here says how long the job runs.',
    sources: ['asModelOfJob', 'asSparkDoubling'],
  },
  {
    label: 'Timing',
    help: 'New workers join after the time you set. Workers that hold no containers leave at once. Every time shown is the soonest it can be.',
    sources: ['asNotSimulatedTiming', 'asJoinTime', 'asCooldownApi'],
  },
  {
    label: 'Graceful decommissioning',
    help: 'gracefulDecommissionTimeout is not an input. In this simulation workers are removed only after the job has ended, so there is no application to wait for. On a real cluster a scale-down that is still waiting blocks a scale-up, and newer images cancel it when the cluster needs to grow again.',
    sources: ['asNotSimulatedDecommission', 'asGracefulUpperBound', 'asNoScaleUpWhileDecommissioning', 'asCancelImages', 'asCancelRule'],
  },
  {
    label: 'Primary workers and weight',
    help: 'Primary workers are fixed and weight is not used. The page gives no formula for the split between the two groups.',
    sources: ['asNotSimulatedSplit', 'asWeightHint', 'asAvoidPrimary'],
  },
  {
    label: 'Reserved memory',
    help: 'The formula adds reserved memory. It is 0 here.',
    sources: ['asNotSimulatedReserved', 'asEstimatePending'],
  },
]);

const EPS = 1e-9;

/**
 * Round up, ignoring binary dust: 100 * 0.07 is 7.000000000000001 and must stay 7.
 * @param {number} x
 */
export function roundUp(x) {
  return Math.ceil(x - EPS) || 0;
}

/**
 * Round toward zero, the page's ROUND_DOWN: -2.5 becomes -2.
 * @param {number} x
 */
export function towardZero(x) {
  return (x < 0 ? -Math.floor(-x + EPS) : Math.floor(x + EPS)) || 0;
}

/** @param {number} x */
const tidy = (x) => Math.round(x * 100) / 100;

/**
 * The simulator's starting numbers, from the app's current plan.
 * @param {Result} result
 * @returns {{ job: Job, cluster: Cluster, defaults: Policy, driverName: string } | null}  null while the plan is blocked
 */
export function fromPlan(result) {
  const { executor, layout, driver, resolved, inputs } = result;
  if (!executor || !layout) return null;
  const primaryWorkers = LIMITS.primaryWorkers[0];
  return {
    job: {
      executors: layout.executors,
      containerMb: executor.containerMb,
      executorCores: executor.cores,
      perNode: layout.perNodeLimit,
      onDriverNode: layout.onDriverNodeLimit,
      driverMb: driver ? driver.containerMb : 0,
      driverCores: driver ? driver.cores : 0,
    },
    cluster: {
      memPerWorkerMb: resolved.usableMemMb,
      coresPerWorker: resolved.usableCores,
      useCores: resolved.countsCores,
    },
    // What shares a worker with the executors: the driver in cluster mode, the Application Master otherwise.
    driverName: driver ? (driver.kind === 'driver' ? 'driver' : 'Application Master') : '',
    defaults: {
      executors: layout.executors,
      primaryWorkers,
      secondaryMin: 0,
      // The largest size is the planned cluster.
      secondaryMax: Math.max(0, resolved.workers - primaryWorkers),
      // asScaleUpAdvice: 0.05 with dynamic allocation, 1.0 with a fixed executor count.
      scaleUpFactor: inputs.dynamicAllocation ? 0.05 : 1,
      scaleDownFactor: 1,
      scaleUpMinWorkerFraction: 0,
      scaleDownMinWorkerFraction: 0,
      cooldownMin: LIMITS.cooldownMin[0],
      joinMin: LIMITS.joinMin[0],
    },
  };
}

/**
 * Applies the user's values over the defaults and keeps every one inside its limits.
 * @param {Partial<Record<PolicyKey, unknown>>} raw
 * @param {Policy} defaults
 * @returns {Policy}
 */
export function sanitisePolicy(raw, defaults) {
  /**
   * @param {PolicyKey} key
   * @param {readonly [number, number]} limits
   * @param {boolean} whole
   */
  const pick = (key, [low, high], whole) => {
    const value = raw[key];
    const given = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
    const number = Number.isFinite(given) ? given : defaults[key];
    const clamped = Math.min(high, Math.max(low, number));
    return whole ? Math.round(clamped) : Math.round(clamped * 1000) / 1000;
  };
  const secondaryMax = pick('secondaryMax', LIMITS.secondary, true);
  return {
    executors: pick('executors', LIMITS.executors, true),
    primaryWorkers: pick('primaryWorkers', LIMITS.primaryWorkers, true),
    secondaryMin: Math.min(pick('secondaryMin', LIMITS.secondary, true), secondaryMax),
    secondaryMax,
    scaleUpFactor: pick('scaleUpFactor', LIMITS.factor, false),
    scaleDownFactor: pick('scaleDownFactor', LIMITS.factor, false),
    scaleUpMinWorkerFraction: pick('scaleUpMinWorkerFraction', LIMITS.fraction, false),
    scaleDownMinWorkerFraction: pick('scaleDownMinWorkerFraction', LIMITS.fraction, false),
    cooldownMin: pick('cooldownMin', LIMITS.cooldownMin, false),
    joinMin: pick('joinMin', LIMITS.joinMin, false),
  };
}

/**
 * Parses a number typed into a simulator input. Accepts English thousands separators (1,000)
 * and a single decimal comma (0,05 or 1,5) for fractional fields.
 * @param {string} raw
 * @param {PolicyField} field
 * @returns {number}
 */
export function parsePolicyInput(raw, field) {
  const text = raw.trim();
  if (text === '') return NaN;
  if (field.whole) return Number(text.replace(/,/g, ''));
  if (field.limits[1] >= 1000 && /^-?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(text)) {
    return Number(text.replace(/,/g, ''));
  }
  return Number(text.replace(',', '.'));
}

/**
 * Applies one edited value to the user's overrides, keeping every stored override inside the
 * sanitised policy (so lowering secondaryMax also lowers a stored secondaryMin) and dropping
 * any override that now matches the plan default.
 * @param {Partial<Record<PolicyKey, number>>} overrides
 * @param {Policy} defaults
 * @param {PolicyKey} key
 * @param {number} value
 * @returns {Partial<Record<PolicyKey, number>>}
 */
export function applyPolicyOverride(overrides, defaults, key, value) {
  /** @type {Partial<Record<PolicyKey, number>>} */
  const next = { ...overrides, [key]: value };
  const clean = sanitisePolicy(next, defaults);
  for (const k of /** @type {PolicyKey[]} */ (Object.keys(next))) {
    if (clean[k] === defaults[k]) delete next[k];
    else next[k] = clean[k];
  }
  return next;
}

/**
 * What YARN reports when the job asks for `executors` containers on `workers` nodes. This is the tool's
 * model, built from the page's definitions of allocated, available and pending (asAllocated, asAvailable,
 * asPending). Reserved is 0: the page has it in the formula but does not define it (asNotSimulatedReserved).
 * @param {Job} job
 * @param {Cluster} cluster
 * @param {number} workers
 * @param {number} executors  0 once the job has ended
 * @returns {Readings}
 */
export function readingsFor(job, cluster, workers, executors) {
  const hasJob = executors > 0;
  const room = hasJob && workers > 0 ? job.perNode * (workers - 1) + job.onDriverNode : 0;
  const running = Math.min(executors, room);
  const waiting = executors - running;
  const allocatedMb = running * job.containerMb + (hasJob ? job.driverMb : 0);
  const allocatedCores = running * job.executorCores + (hasJob ? job.driverCores : 0);
  return {
    running,
    waiting,
    room,
    memory: {
      pending: waiting * job.containerMb,
      allocated: allocatedMb,
      available: workers * cluster.memPerWorkerMb - allocatedMb,
      reserved: 0,
    },
    cores: {
      pending: waiting * job.executorCores,
      allocated: allocatedCores,
      available: workers * cluster.coresPerWorker - allocatedCores,
      reserved: 0,
    },
  };
}

/**
 * Workers the page's formula asks for, for one resource (asEstimatePending, asEstimateNoPending).
 * @param {ResourceReading} reading
 * @param {number} perWorker
 * @returns {Estimate}
 */
export function estimateFor(reading, perWorker) {
  const usedPendingForm = reading.pending > 0;
  const sum = usedPendingForm
    ? reading.pending + reading.available + reading.allocated + reading.reserved
    : reading.allocated + reading.reserved;
  const quotient = sum / perWorker;
  return { usedPendingForm, sum, quotient, workers: roundUp(quotient) };
}

/**
 * One evaluation: from YARN readings to the change in workers.
 * @param {Readings} readings
 * @param {Cluster} cluster
 * @param {Policy} policy
 * @param {number} workers  current size
 * @returns {Decision}
 */
export function decide(readings, cluster, policy, workers) {
  const mem = estimateFor(readings.memory, cluster.memPerWorkerMb);
  // asMemoryAndCores: both are worked out and the larger count is taken.
  const cores = cluster.useCores ? estimateFor(readings.cores, cluster.coresPerWorker) : null;
  const estimate = cores ? Math.max(mem.workers, cores.workers) : mem.workers;
  /** @type {Decision['basis']} */
  const basis = !cores || mem.workers > cores.workers ? 'memory' : cores.workers > mem.workers ? 'cores' : 'both';
  const estimatedDelta = estimate - workers; // asDelta
  const up = estimatedDelta > 0;
  const factor = up ? policy.scaleUpFactor : policy.scaleDownFactor;
  const product = estimatedDelta * factor;
  // asScaleUpRounding, asScaleDownRounding
  const delta = up ? roundUp(product) : towardZero(product);
  const fraction = up ? policy.scaleUpMinWorkerFraction : policy.scaleDownMinWorkerFraction;
  const threshold = fraction * workers;
  // "At least", as the API reference and the page's example say (asThresholdUpApi, asThresholdExample).
  const passes = delta !== 0 && Math.abs(delta) >= threshold - EPS;
  const exactlyAtThreshold = delta !== 0 && Math.abs(Math.abs(delta) - threshold) < EPS;
  const lowest = policy.primaryWorkers + policy.secondaryMin;
  const highest = policy.primaryWorkers + policy.secondaryMax;
  const target = passes ? Math.min(highest, Math.max(lowest, workers + delta)) : workers; // asBounds
  const change = target - workers;
  /** @type {Outcome} */
  let outcome;
  if (estimatedDelta === 0) outcome = 'enough';
  else if (delta === 0) outcome = 'factor';
  else if (!passes) outcome = 'threshold';
  else if (change === 0) outcome = delta > 0 ? 'at-max' : 'at-min';
  else outcome = change > 0 ? 'up' : 'down';
  return {
    mem,
    cores,
    estimate,
    basis,
    estimatedDelta,
    factor,
    product,
    delta,
    fraction,
    threshold,
    passes,
    exactlyAtThreshold,
    lowest,
    highest,
    target,
    change,
    capped: passes && change !== delta,
    outcome,
  };
}

/**
 * One act: evaluate once per cooldown period until an evaluation changes nothing, the display limit is
 * reached, or the formula asks to remove workers while the job still holds containers. That last case is
 * not played out, because the page does not say which workers are removed (asNotSimulatedRemovalDuringJob).
 * @param {ActName} name
 * @param {Job} job
 * @param {Cluster} cluster
 * @param {Policy} policy
 * @param {number} startWorkers
 * @param {number} executors
 * @returns {Act}
 */
function play(name, job, cluster, policy, startWorkers, executors) {
  /** @type {Step[]} */
  const steps = [];
  let workers = startWorkers;
  // The job starts asking, or ends, at the start of a cooldown period (asModelOfJob).
  let time = policy.cooldownMin;
  let settledAt = 0;
  let changes = 0;
  let stillWaiting = 0;
  /** @type {ActEnd} */
  let end = 'step-limit';
  for (let n = 1; n <= LIMITS.maxSteps; n++) {
    const readings = readingsFor(job, cluster, workers, executors);
    const decision = decide(readings, cluster, policy, workers);
    const removalDuringJob = decision.change < 0 && executors > 0;
    // New workers take time to join (asJoinTime). Workers with no containers leave at once (asNotSimulatedTiming).
    const settleAt = decision.change > 0 ? tidy(time + policy.joinMin) : time;
    const workersAfter = removalDuringJob ? workers : decision.target;
    steps.push({ act: name, n, time, workers, readings, decision, workersAfter, settleAt, removalDuringJob });
    stillWaiting = readings.waiting;
    if (removalDuringJob) {
      end = 'removal-during-job';
      break;
    }
    if (decision.change === 0) {
      end = 'settled';
      break;
    }
    workers = decision.target;
    settledAt = settleAt;
    changes++;
    stillWaiting = readingsFor(job, cluster, workers, executors).waiting;
    // asCooldownApi: the next period starts after the update has completed.
    time = tidy(settleAt + policy.cooldownMin);
  }
  return { name, steps, startWorkers, workers, end, settledAt, changes, stillWaiting };
}

/**
 * @param {Job} job
 * @param {Cluster} cluster
 * @param {Policy} policy
 * @returns {Simulation}
 */
export function simulate(job, cluster, policy) {
  const start = policy.primaryWorkers + policy.secondaryMin;
  const up = play('job', job, cluster, policy, start, policy.executors);
  const down = play('idle', job, cluster, policy, up.workers, 0);
  return { start, up, down };
}

// ---------- words ----------

/** @param {number} n */
const signed = (n) => (n > 0 ? `+${int(n)}` : n < 0 ? `-${int(-n)}` : '0');

/** @param {number} n */
const num = (n) => {
  const text = trim(Math.abs(n), 2);
  const [whole = '0', rest] = text.split('.');
  return `${n < 0 ? '-' : ''}${int(Number(whole))}${rest ? `.${rest}` : ''}`;
};

/** @param {number} n */
const workersText = (n) => plural(n, 'worker');

/** @param {number} minutes */
export const minutesText = (minutes) => `${trim(minutes, 2)} ${minutes === 1 ? 'minute' : 'minutes'}`;

/**
 * @param {'Memory' | 'Cores'} name
 * @param {ResourceReading} reading
 * @param {Estimate} estimate
 * @param {number} perWorker
 * @param {string} unit  " MB" or ""
 * @returns {Line}
 */
function estimateLine(name, reading, estimate, perWorker, unit) {
  const result =
    Math.abs(estimate.quotient - estimate.workers) < EPS
      ? `exactly ${workersText(estimate.workers)}`
      : `${num(estimate.quotient)}, rounded up to ${workersText(estimate.workers)}`;
  const divided = `Divided by ${int(perWorker)}${unit} per worker that is ${result}.`;
  if (estimate.usedPendingForm) {
    return {
      text: `${name}: pending ${int(reading.pending)} + available ${int(reading.available)} + allocated ${int(reading.allocated)} + reserved ${int(reading.reserved)} = ${int(estimate.sum)}${unit}. ${divided}`,
      sources: ['asEstimatePending', 'asPending', 'asAvailable', 'asAllocated', 'asNotSimulatedReserved'],
    };
  }
  return {
    text: `${name}: nothing is pending, so only what is in use counts. Allocated ${int(reading.allocated)} + reserved ${int(reading.reserved)} = ${int(estimate.sum)}${unit}. ${divided}`,
    sources: ['asEstimateNoPending', 'asAllocated', 'asNotSimulatedReserved'],
  };
}

/**
 * The arithmetic of one evaluation in plain words, one line per rule, each with its sources.
 * @param {Step} step
 * @param {Cluster} cluster
 * @param {Policy} policy
 * @returns {Line[]}
 */
export function describeStep(step, cluster, policy) {
  const { readings, decision: d, workers } = step;
  /** @type {Line[]} */
  const lines = [];

  if (step.act === 'idle') {
    lines.push({
      text: `The job has ended. The ${workersText(workers)} hold no containers.`,
      sources: ['asModelOfJob', 'asAllocated'],
    });
  } else if (readings.waiting > 0) {
    lines.push({
      text: `On ${workersText(workers)}, ${int(readings.running)} of the ${plural(policy.executors, 'executor')} run and ${int(readings.waiting)} wait.`,
      sources: ['asModelOfJob', 'asPending'],
    });
  } else {
    lines.push({
      text: `On ${workersText(workers)}, all ${plural(policy.executors, 'executor')} run. None waits.`,
      sources: ['asModelOfJob', 'asPending'],
    });
  }

  lines.push(estimateLine('Memory', readings.memory, d.mem, cluster.memPerWorkerMb, ' MB'));
  if (d.cores) lines.push(estimateLine('Cores', readings.cores, d.cores, cluster.coresPerWorker, ''));
  else {
    lines.push({
      text: 'Cores are not counted. The plan has YARN counting memory only, as on images before 2.2, where the autoscaler watches memory only.',
      sources: ['asMemoryOnlyBefore22', 'asMemoryAndCores'],
    });
  }

  const larger = d.cores
    ? d.basis === 'both'
      ? `Both give ${int(d.estimate)}.`
      : `The larger of the two is ${int(d.estimate)}, from ${d.basis}.`
    : `The estimate is ${int(d.estimate)}.`;
  if (d.outcome === 'enough') {
    lines.push({
      text: `${larger} The cluster has ${workersText(workers)} already. Nothing changes.`,
      sources: d.cores ? ['asMemoryAndCores', 'asDelta'] : ['asDelta'],
    });
    return lines;
  }
  lines.push({
    text: `${larger} The cluster has ${workersText(workers)}, so the change wanted is ${signed(d.estimatedDelta)}.`,
    sources: d.cores ? ['asMemoryAndCores', 'asDelta'] : ['asDelta'],
  });

  const up = d.estimatedDelta > 0;
  const factorName = up ? 'scaleUpFactor' : 'scaleDownFactor';
  const exact = Math.abs(d.product - d.delta) < EPS;
  const times = `${signed(d.estimatedDelta)} times ${factorName} ${num(d.factor)} is ${exact ? signed(d.delta) : num(d.product)}`;
  const roundedText = exact ? '.' : up ? `, rounded up to ${signed(d.delta)}.` : `, rounded toward zero to ${signed(d.delta)}.`;
  if (d.outcome === 'factor') {
    lines.push({
      text: `${times}${roundedText} Nothing changes.`,
      sources: up
        ? ['asScaleUpRounding', 'asFactorBounds']
        : d.factor === 0
          ? ['asScaleDownRounding', 'asScaleDownFactorApi', 'asScaleDownZeroAdvice']
          : ['asScaleDownRounding', 'asScaleDownRoundingExample'],
    });
    return lines;
  }
  lines.push({
    text: `${times}${roundedText}`,
    sources: up ? ['asScaleUpRounding', 'asFactorOne'] : ['asScaleDownRounding', 'asScaleDownRoundingExample', 'asFactorOne'],
  });

  const fractionName = up ? 'scaleUpMinWorkerFraction' : 'scaleDownMinWorkerFraction';
  const size = int(Math.abs(d.delta));
  /** @type {AutoscaleSourceId[]} */
  const thresholdSources = up ? ['asThresholdUpApi', 'asThresholdExample'] : ['asThresholdDownApi', 'asThresholdDownExample'];
  if (d.fraction === 0) {
    lines.push({ text: `${fractionName} is 0, so a change of any size goes ahead.`, sources: [...thresholdSources, 'asFractionBounds'] });
  } else {
    const rule = `The smallest change the policy acts on is ${fractionName} ${num(d.fraction)} times ${workersText(workers)} = ${num(d.threshold)}.`;
    if (!d.passes) {
      lines.push({
        text: `${rule} ${size} is less, so nothing changes in this period.`,
        sources: [...thresholdSources, 'asSmallChangesAdvice'],
      });
      return lines;
    }
    lines.push({ text: `${rule} ${size} is at least that, so the cluster scales.`, sources: thresholdSources });
    if (d.exactlyAtThreshold) {
      lines.push({
        text: 'The change equals the threshold exactly. The rule on the page is written "greater than", but its example and the API reference say "at least". This tool uses "at least".',
        sources: ['asThresholdWording', up ? 'asThresholdUpPage' : 'asThresholdDownPage', ...thresholdSources],
      });
    }
  }

  const fixedSize = d.lowest === d.highest;
  const allowed = fixedSize
    ? `The policy allows exactly ${workersText(d.highest)}: ${int(policy.primaryWorkers)} primary and ${int(policy.secondaryMax)} secondary. A cluster whose smallest and largest size are equal does not scale.`
    : `The policy allows ${int(d.lowest)} to ${workersText(d.highest)}: ${int(policy.primaryWorkers)} primary and ${int(policy.secondaryMin)} to ${int(policy.secondaryMax)} secondary.`;
  /** @type {AutoscaleSourceId[]} */
  const boundSources = fixedSize
    ? ['asBounds', 'asNoScaleWhenEqual', 'asAvoidPrimary']
    : ['asBounds', 'asAvoidPrimary', 'asNotSimulatedSplit'];
  if (d.outcome === 'at-max') {
    lines.push({
      text: `${allowed}${fixedSize ? '' : ' The cluster is already at its largest size.'} ${plural(readings.waiting, 'executor')} keep${readings.waiting === 1 ? 's' : ''} waiting.`,
      sources: boundSources,
    });
    return lines;
  }
  if (d.outcome === 'at-min') {
    lines.push({
      text: `${allowed}${fixedSize ? '' : ' The cluster is already at its smallest size.'} Nothing is removed.`,
      sources: boundSources,
    });
    return lines;
  }
  const moved = plural(Math.abs(d.change), 'secondary worker');
  const verb = Math.abs(d.change) === 1 ? 'is' : 'are';
  if (step.removalDuringJob) {
    const idleMb = readings.memory.available;
    lines.push({
      text: `The formula asks to remove ${workersText(-d.change)} while the job is running, because ${int(idleMb)} MB of the cluster is not allocated. The documentation does not say which workers go or what happens to their containers, so this act stops here. A scaleDownFactor of 0 stops the cluster from shrinking.`,
      sources: ['asNotSimulatedRemovalDuringJob', 'asGracefulUpperBound', 'asScaleDownZeroAdvice', 'asBounds'],
    });
    return lines;
  }
  const wanted = workers + d.delta;
  const cappedText = d.capped ? ` ${int(wanted)} would be ${up ? 'above' : 'below'} that.` : '';
  lines.push({
    text: `${allowed}${cappedText} The new size is ${int(d.target)}: ${moved} ${verb} ${up ? 'added' : 'removed'}.`,
    sources: boundSources,
  });
  if (up) {
    lines.push({
      text: `New workers join no sooner than ${minutesText(policy.joinMin)} later. The next cooldown period starts then.`,
      sources: ['asJoinTime', 'asNotSimulatedTiming', 'asCooldownApi'],
    });
  } else {
    lines.push({
      text: 'These workers hold no containers, so they leave at once. The next cooldown period starts then.',
      sources: ['asNotSimulatedTiming', 'asCooldownApi', 'asNotSimulatedDecommission'],
    });
  }
  return lines;
}

/**
 * Where an evaluation sits in time, for headings. Times are lower bounds: the join time defaults to the
 * documented minimum and the model skips Spark's build-up of requests.
 * @param {Step} step
 * @returns {string}
 */
export function whenText(step) {
  return `no sooner than ${minutesText(step.time)} after the job ${step.act === 'job' ? 'starts asking' : 'ends'}`;
}

/**
 * Why an act stopped changing, as the end of a sentence.
 * @param {Act} act
 * @param {Policy} policy
 * @returns {{ text: string, sources: AutoscaleSourceId[] }}
 */
function stopReason(act, policy) {
  const last = act.steps[act.steps.length - 1];
  const outcome = last ? last.decision.outcome : 'enough';
  const up = act.name === 'job';
  if (outcome === 'at-max') return { text: 'that is the largest size the policy allows', sources: ['asBounds'] };
  if (outcome === 'at-min') return { text: 'that is the smallest size the policy allows', sources: ['asBounds'] };
  if (outcome === 'threshold') {
    return up
      ? { text: 'the next change is below scaleUpMinWorkerFraction', sources: ['asThresholdUpApi'] }
      : { text: 'the change is below scaleDownMinWorkerFraction', sources: ['asThresholdDownApi', 'asSmallChangesAdvice'] };
  }
  if (outcome === 'factor') {
    const factor = up ? policy.scaleUpFactor : policy.scaleDownFactor;
    const name = up ? 'scaleUpFactor' : 'scaleDownFactor';
    return factor === 0
      ? { text: `${name} is 0`, sources: up ? ['asScaleUpRounding', 'asFactorBounds'] : ['asScaleDownFactorApi', 'asScaleDownZeroAdvice'] }
      : { text: `${name} ${num(factor)} rounds the change to nothing`, sources: ['asScaleDownRounding', 'asScaleDownRoundingExample'] };
  }
  return { text: 'the estimate equals the size', sources: ['asDelta'] };
}

/**
 * The outcome in a few sentences, shown above the chart. Any time given is a lower bound and says so.
 * @param {Simulation} simulation
 * @param {Policy} policy
 * @returns {Line[]}
 */
export function summarise(simulation, policy) {
  const { up, down, start } = simulation;
  /** @type {Line[]} */
  const lines = [];
  const executors = plural(policy.executors, 'executor');
  const waiting = `${plural(up.stillWaiting, 'executor')} keep${up.stillWaiting === 1 ? 's' : ''} waiting`;
  const last = up.steps[up.steps.length - 1];
  const grew = up.workers !== start;
  const growth = `The cluster grows from ${int(start)} to ${workersText(up.workers)} in ${plural(up.changes, 'evaluation')}.`;

  if (up.end === 'step-limit') {
    lines.push({
      text: `The cluster is still growing after ${plural(up.steps.length, 'evaluation')}: ${workersText(up.workers)}, and ${waiting}.`,
      sources: ['asScaleUpRounding', 'asScaleUpAdvice'],
    });
  } else if (up.end === 'removal-during-job') {
    const asked = last ? -last.decision.change : 0;
    lines.push({
      text: `${grew ? `${growth} ` : ''}Then the formula asks to remove ${workersText(asked)} while the job still runs. The simulation of the job stops there.`,
      sources: ['asEstimateNoPending', 'asNotSimulatedRemovalDuringJob'],
    });
  } else if (up.stillWaiting === 0) {
    lines.push(
      grew
        ? {
            text: `${growth} All ${executors} have a place no sooner than ${minutesText(up.settledAt)} after the job starts asking.`,
            sources: ['asWhenChecked', 'asJoinTime', 'asModelOfJob'],
          }
        : {
            text: `The smallest cluster, ${workersText(start)}, already holds all ${executors}. Nothing is added.`,
            sources: ['asEstimateNoPending', 'asBounds'],
          },
    );
  } else {
    const reason = stopReason(up, policy);
    lines.push({
      text: grew
        ? `The cluster grows from ${workersText(start)} and stops at ${workersText(up.workers)}: ${reason.text}. ${waiting}.`
        : `The cluster stays at ${workersText(up.workers)}: ${reason.text}. ${waiting}.`,
      sources: reason.sources,
    });
  }

  const reason = stopReason(down, policy);
  if (down.workers === up.workers) {
    lines.push(
      (down.steps[down.steps.length - 1]?.decision.outcome ?? 'enough') === 'at-min'
        ? { text: 'After the job ends nothing is removed: the cluster is already at its smallest size.', sources: reason.sources }
        : { text: `After the job ends the cluster stays at ${workersText(down.workers)}: ${reason.text}.`, sources: reason.sources },
    );
  } else if (down.end === 'step-limit') {
    lines.push({
      text: `After the job ends it is still shrinking after ${plural(down.steps.length, 'evaluation')}: ${workersText(down.workers)}.`,
      sources: ['asScaleDownRounding'],
    });
  } else {
    const back = down.workers === start ? `back to ${workersText(down.workers)}` : `to ${workersText(down.workers)}`;
    const stays = down.workers > policy.primaryWorkers + policy.secondaryMin ? ` It stays there: ${reason.text}.` : '';
    lines.push({
      text: `After the job ends it shrinks ${back} in ${plural(down.changes, 'evaluation')}, no sooner than ${minutesText(down.settledAt)} after the job ends.${stays}`,
      sources: ['asEstimateNoPending', 'asCooldownApi', 'asNotSimulatedTiming', ...(stays ? reason.sources : [])],
    });
  }
  return lines;
}

/**
 * Compact URL hash keys for autoscaling policy overrides. Prefixed with `as_` so they never
 * collide with the main calculator's short field codes in fields.js.
 * @type {Readonly<Record<PolicyKey, string>>}
 */
export const POLICY_HASH_CODES = Object.freeze({
  executors: 'as_ex',
  primaryWorkers: 'as_pw',
  secondaryMin: 'as_smin',
  secondaryMax: 'as_smax',
  scaleUpFactor: 'as_uf',
  scaleDownFactor: 'as_df',
  scaleUpMinWorkerFraction: 'as_uv',
  scaleDownMinWorkerFraction: 'as_dv',
  cooldownMin: 'as_cd',
  joinMin: 'as_jn',
});

/**
 * Encodes only policy values that differ from the plan defaults.
 * @param {Partial<Record<PolicyKey, number>>} overrides
 * @param {Policy} defaults
 * @returns {URLSearchParams}
 */
export function encodePolicyParams(overrides, defaults) {
  const effective = sanitisePolicy(overrides, defaults);
  const params = new URLSearchParams();
  for (const field of POLICY_FIELDS) {
    const value = effective[field.key];
    if (Math.abs(value - defaults[field.key]) <= EPS) continue;
    params.set(POLICY_HASH_CODES[field.key], String(value));
  }
  return params;
}

/**
 * Decodes `as_*` policy overrides from a URL hash or query string.
 * @param {string} text
 * @returns {Partial<Record<PolicyKey, number>>}
 */
export function decodePolicyParams(text) {
  const params = new URLSearchParams(text.replace(/^#/, ''));
  /** @type {Partial<Record<PolicyKey, number>>} */
  const out = {};
  for (const field of POLICY_FIELDS) {
    const raw = params.get(POLICY_HASH_CODES[field.key]);
    if (raw === null) continue;
    const parsed = parsePolicyInput(raw, field);
    if (Number.isFinite(parsed)) out[field.key] = parsed;
  }
  return out;
}

/**
 * Combines main-calculator query params (with redundant `m=gcp` stripped for standalone links)
 * and autoscaling policy overrides into one hash string (without a leading `#`).
 * @param {string} planQuery  what store.encodeInputs(inputs) returned
 * @param {Partial<Record<PolicyKey, number>>} overrides
 * @param {Policy} defaults
 * @returns {string}
 */
export function buildAutoscaleHash(planQuery, overrides, defaults) {
  const params = new URLSearchParams(planQuery.replace(/^#/, ''));
  if (params.get('m') === 'gcp') params.delete('m');
  for (const [key, value] of encodePolicyParams(overrides, defaults)) {
    params.set(key, value);
  }
  return params.toString();
}
