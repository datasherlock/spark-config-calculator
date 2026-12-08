// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMITS,
  POLICY_FIELDS,
  POLICY_HASH_CODES,
  applyPolicyOverride,
  buildAutoscaleHash,
  decide,
  decodePolicyParams,
  describeStep,
  encodePolicyParams,
  fromPlan,
  parsePolicyInput,
  readingsFor,
  roundUp,
  sanitisePolicy,
  simulate,
  summarise,
  towardZero,
  whenText,
} from '../js/autoscale.js';
import { AUTOSCALE_SOURCES } from '../js/autoscale-sources.js';
import { DEFAULT_INPUTS, calculate } from '../js/engine.js';
import { FIELDS, switchPlatform } from '../js/fields.js';

/**
 * @typedef {import('../js/autoscale.js').Job} Job
 * @typedef {import('../js/autoscale.js').Cluster} Cluster
 * @typedef {import('../js/autoscale.js').Policy} Policy
 * @typedef {import('../js/autoscale.js').Simulation} Simulation
 * @typedef {import('../js/autoscale.js').Step} Step
 */

// The app's Google Cloud defaults: 10 workers of 16 cores and 64 GB, client mode.
/** @type {Job} */
const JOB = { executors: 39, containerMb: 12288, executorCores: 4, perNode: 4, onDriverNode: 3, driverMb: 1024, driverCores: 1 };
/** @type {Cluster} */
const CLUSTER = { memPerWorkerMb: 49152, coresPerWorker: 16, useCores: true };
/** @type {Policy} */
const POLICY = {
  executors: 39,
  primaryWorkers: 2,
  secondaryMin: 0,
  secondaryMax: 8,
  scaleUpFactor: 1,
  scaleDownFactor: 1,
  scaleUpMinWorkerFraction: 0,
  scaleDownMinWorkerFraction: 0,
  cooldownMin: 2,
  joinMin: 1.5,
};

/**
 * @param {Partial<Policy>} [policy]
 * @param {Partial<Job>} [job]
 * @param {Partial<Cluster>} [cluster]
 */
function run(policy = {}, job = {}, cluster = {}) {
  const fullJob = { ...JOB, ...job };
  const fullPolicy = { ...POLICY, executors: fullJob.executors, ...policy };
  const fullCluster = { ...CLUSTER, ...cluster };
  return { sim: simulate(fullJob, fullCluster, fullPolicy), job: fullJob, cluster: fullCluster, policy: fullPolicy };
}

/**
 * @template T
 * @param {T | undefined} value
 * @returns {T}
 */
function must(value) {
  assert.ok(value !== undefined);
  return value;
}

/** @param {Step[]} steps */
const sizes = (steps) => steps.map((step) => step.workersAfter);

// ---------- the worked examples of the spec ----------

test('A: with scaleUpFactor 1 the cluster reaches its size in one evaluation and shrinks back in one', () => {
  const { sim } = run();
  assert.equal(sim.start, 2);
  const first = must(sim.up.steps[0]);
  assert.deepEqual(first.readings.memory, { pending: 393216, available: 11264, allocated: 87040, reserved: 0 });
  assert.deepEqual(first.readings.cores, { pending: 128, available: 3, allocated: 29, reserved: 0 });
  assert.equal(first.readings.running, 7);
  assert.equal(first.readings.waiting, 32);
  assert.equal(first.time, 2);
  assert.equal(first.decision.mem.workers, 10);
  assert.equal(first.decision.cores?.workers, 10);
  assert.equal(first.decision.estimatedDelta, 8);
  assert.equal(first.decision.change, 8);
  assert.equal(first.settleAt, 3.5);

  const second = must(sim.up.steps[1]);
  assert.equal(second.time, 5.5);
  assert.equal(second.readings.memory.allocated, 480256);
  assert.ok(Math.abs(second.decision.mem.quotient - 9.7708) < 1e-4);
  assert.ok(Math.abs(must(second.decision.cores).quotient - 9.8125) < 1e-9);
  assert.equal(second.decision.outcome, 'enough');

  assert.equal(sim.up.steps.length, 2);
  assert.equal(sim.up.workers, 10);
  assert.equal(sim.up.settledAt, 3.5);
  assert.equal(sim.up.end, 'settled');
  assert.equal(sim.up.stillWaiting, 0);

  assert.equal(sim.down.steps.length, 2);
  assert.equal(sim.down.workers, 2);
  const idle = must(sim.down.steps[0]);
  assert.equal(idle.decision.estimate, 0);
  assert.equal(idle.decision.delta, -10);
  assert.equal(idle.decision.change, -8);
  assert.equal(idle.decision.capped, true);
  assert.equal(must(sim.down.steps[1]).decision.outcome, 'at-min');
});

test('B: scaleUpFactor 0.05 adds one worker per evaluation, because the page rounds up', () => {
  const { sim } = run({ scaleUpFactor: 0.05 });
  assert.equal(sim.up.steps.length, 9);
  for (const step of sim.up.steps.slice(0, 8)) {
    assert.equal(step.decision.estimate, 10);
    assert.equal(step.decision.delta, 1);
  }
  assert.deepEqual(
    sim.up.steps.map((step) => step.time),
    [2, 5.5, 9, 12.5, 16, 19.5, 23, 26.5, 30],
  );
  assert.equal(sim.up.settledAt, 28);
  assert.equal(must(sim.up.steps[8]).decision.change, 0);
  assert.equal(sim.up.workers, 10);
});

test('C: when cores ask for more workers than memory, cores decide', () => {
  const job = { executors: 20, containerMb: 4096, executorCores: 4, perNode: 4, onDriverNode: 4, driverMb: 0, driverCores: 0 };
  const { sim } = run({}, job);
  const first = must(sim.up.steps[0]);
  assert.equal(first.decision.mem.workers, 3);
  assert.equal(first.decision.cores?.workers, 5);
  assert.equal(first.decision.estimate, 5);
  assert.equal(first.decision.basis, 'cores');
  assert.equal(sim.up.workers, 5);
  assert.equal(sim.up.end, 'settled');
  // With all 20 running, memory alone would say 2 workers. Cores still say 5.
  const second = must(sim.up.steps[1]);
  assert.equal(second.decision.mem.workers, 2);
  assert.equal(second.decision.estimate, 5);
});

test('D: maxInstances stops the growth and executors keep waiting', () => {
  const { sim } = run({ secondaryMax: 3 });
  const first = must(sim.up.steps[0]);
  assert.equal(first.decision.delta, 8);
  assert.equal(first.decision.change, 3);
  assert.equal(first.decision.capped, true);
  assert.equal(must(sim.up.steps[1]).decision.outcome, 'at-max');
  assert.equal(sim.up.workers, 5);
  assert.equal(sim.up.stillWaiting, 20);
});

test('E: a scale-down below scaleDownMinWorkerFraction never happens', () => {
  const { sim } = run({ scaleDownFactor: 0.5, scaleDownMinWorkerFraction: 0.8 });
  assert.equal(sim.down.steps.length, 1);
  const only = must(sim.down.steps[0]);
  assert.equal(only.decision.outcome, 'threshold');
  assert.equal(only.decision.delta, -5);
  assert.equal(only.decision.threshold, 8);
  assert.equal(sim.down.workers, 10);
});

test('F: scaleDownFactor 0.5 shrinks in halves, rounded toward zero', () => {
  const { sim } = run({ scaleDownFactor: 0.5 });
  assert.deepEqual(sizes(sim.down.steps), [5, 3, 2, 2]);
  assert.deepEqual(
    sim.down.steps.map((step) => step.decision.delta),
    [-5, -2, -1, -1],
  );
  assert.equal(must(sim.down.steps[3]).decision.outcome, 'at-min');
  assert.equal(sim.down.settledAt, 6);
});

test('G: a change that equals the threshold goes ahead ("at least"), and is flagged', () => {
  const { sim, cluster, policy } = run({ scaleUpFactor: 0.05, scaleUpMinWorkerFraction: 0.5 });
  const first = must(sim.up.steps[0]);
  assert.equal(first.decision.delta, 1);
  assert.equal(first.decision.threshold, 1);
  assert.equal(first.decision.passes, true);
  assert.equal(first.decision.exactlyAtThreshold, true);
  assert.ok(describeStep(first, cluster, policy).some((line) => line.sources.includes('asThresholdWording')));
  const second = must(sim.up.steps[1]);
  assert.equal(second.decision.threshold, 1.5);
  assert.equal(second.decision.outcome, 'threshold');
  assert.equal(sim.up.workers, 3);
  assert.equal(sim.up.stillWaiting, 28);
});

test('H: executors that fit a worker badly make the formula remove workers while the job runs; the act stops there', () => {
  const job = { executors: 20, containerMb: 18432, executorCores: 4, perNode: 2, onDriverNode: 2, driverMb: 0, driverCores: 0 };
  const { sim, cluster, policy } = run({}, job);
  assert.deepEqual(sizes(sim.up.steps), [8, 10, 10]);
  const second = must(sim.up.steps[1]);
  assert.ok(Math.abs(second.decision.mem.quotient - 9.5) < 1e-9);
  const third = must(sim.up.steps[2]);
  assert.ok(Math.abs(third.decision.mem.quotient - 7.5) < 1e-9);
  assert.equal(third.decision.cores?.workers, 5);
  assert.equal(third.decision.change, -2);
  assert.equal(third.removalDuringJob, true);
  assert.equal(sim.up.end, 'removal-during-job');
  assert.equal(sim.up.workers, 10);
  const text = describeStep(third, cluster, policy).map((line) => line.text).join(' ');
  assert.match(text, /remove 2 workers while the job is running/);
  assert.match(text, /122,880 MB/);

  // The documented way out: scaleDownFactor 0.
  const kept = run({ scaleDownFactor: 0 }, job).sim;
  assert.equal(must(kept.up.steps[2]).decision.outcome, 'factor');
  assert.equal(kept.up.end, 'settled');
  assert.equal(kept.down.workers, 10);
});

// ---------- single decisions ----------

/** @type {Cluster} */
const SMALL = { memPerWorkerMb: 1000, coresPerWorker: 1, useCores: false };
/** @type {Policy} */
const WIDE = { ...POLICY, secondaryMax: 1000 };

/**
 * @param {number} pending
 * @param {number} available
 * @param {number} allocated
 */
const reading = (pending, available, allocated) => ({
  running: 0,
  waiting: 0,
  room: 0,
  memory: { pending, available, allocated, reserved: 0 },
  cores: { pending: 0, available: 0, allocated: 0, reserved: 0 },
});

test("the page's rounding examples: ROUND_UP(5 x 0.5) = 3 and ROUND_DOWN(-5 x 0.5) = -2", () => {
  const up = decide(reading(5000, 0, 10000), SMALL, { ...WIDE, scaleUpFactor: 0.5 }, 10);
  assert.equal(up.estimate, 15);
  assert.equal(up.delta, 3);
  assert.equal(up.target, 13);
  const down = decide(reading(0, 5000, 5000), SMALL, { ...WIDE, scaleDownFactor: 0.5 }, 10);
  assert.equal(down.estimate, 5);
  assert.equal(down.delta, -2);
  assert.equal(down.target, 8);
  const nothing = decide(reading(0, 1000, 9000), SMALL, { ...WIDE, scaleDownFactor: 0.5 }, 10);
  assert.equal(nothing.delta, 0);
  assert.equal(nothing.outcome, 'factor');
});

test("the page's threshold example: 5 workers on 100 go ahead at 0.05 and not at 0.1", () => {
  const at = decide(reading(5000, 0, 100000), SMALL, { ...WIDE, scaleUpMinWorkerFraction: 0.05 }, 100);
  assert.equal(at.passes, true);
  assert.equal(at.exactlyAtThreshold, true);
  assert.equal(at.target, 105);
  const above = decide(reading(5000, 0, 100000), SMALL, { ...WIDE, scaleUpMinWorkerFraction: 0.1 }, 100);
  assert.equal(above.outcome, 'threshold');
  assert.equal(above.target, 100);
});

test("the API reference's example: on 20 workers at 0.1, 2 go and 1 does not", () => {
  const two = decide(reading(0, 2000, 18000), SMALL, { ...WIDE, scaleDownMinWorkerFraction: 0.1 }, 20);
  assert.equal(two.passes, true);
  assert.equal(two.target, 18);
  const one = decide(reading(0, 1000, 19000), SMALL, { ...WIDE, scaleDownMinWorkerFraction: 0.1 }, 20);
  assert.equal(one.outcome, 'threshold');
  assert.equal(one.target, 20);
});

test('binary floating point does not add a worker: 100 x 0.07 is 7', () => {
  assert.equal(Math.ceil(100 * 0.07), 8, 'the plain ceiling is wrong here, which is why roundUp exists');
  assert.equal(roundUp(100 * 0.07), 7);
  assert.equal(towardZero(-2.5), -2);
  assert.ok(Object.is(towardZero(-0.4), 0));
  const decision = decide(reading(100000, 0, 10000), SMALL, { ...WIDE, scaleUpFactor: 0.07 }, 10);
  assert.equal(decision.estimatedDelta, 100);
  assert.equal(decision.delta, 7);
});

test("the old sheet's first row: the page's formula gives +924 where the sheet said +923", () => {
  const cluster = { memPerWorkerMb: 256000, coresPerWorker: 1, useCores: false };
  const policy = { ...POLICY, primaryWorkers: 6, secondaryMax: 10000 };
  const decision = decide(reading(236367500.59, 0, 1536000), cluster, policy, 6);
  assert.equal(decision.estimate, 930);
  assert.equal(decision.delta, 924);
});

test('with no pending, available memory is left out of the estimate', () => {
  const decision = decide(reading(0, 6000, 4000), SMALL, WIDE, 10);
  assert.equal(decision.mem.usedPendingForm, false);
  assert.equal(decision.mem.sum, 4000);
  assert.equal(decision.estimate, 4);
});

test('memory only: cores are ignored when the cluster does not count them', () => {
  const readings = readingsFor(JOB, CLUSTER, 2, 39);
  const decision = decide(readings, { ...CLUSTER, useCores: false }, POLICY, 2);
  assert.equal(decision.cores, null);
  assert.equal(decision.basis, 'memory');
  assert.equal(decision.estimate, 10);
});

// ---------- the plan, limits, the step limit ----------

test("fromPlan takes the job and the worker size from the app's Google Cloud plan", () => {
  const inputs = { ...DEFAULT_INPUTS, ...switchPlatform(DEFAULT_INPUTS, 'gcp') };
  const result = calculate(inputs);
  const plan = must(fromPlan(result) ?? undefined);
  const { executor, layout, driver, resolved } = result;
  assert.ok(executor && layout);
  assert.deepEqual(plan.job, {
    executors: layout.executors,
    containerMb: executor.containerMb,
    executorCores: executor.cores,
    perNode: layout.perNodeLimit,
    onDriverNode: layout.onDriverNodeLimit,
    driverMb: driver ? driver.containerMb : 0,
    driverCores: driver ? driver.cores : 0,
  });
  assert.deepEqual(plan.cluster, {
    memPerWorkerMb: resolved.usableMemMb,
    coresPerWorker: resolved.usableCores,
    useCores: resolved.countsCores,
  });
  assert.equal(plan.cluster.useCores, true, 'Google Cloud counts memory and cores from image 2.2');
  assert.equal(plan.defaults.primaryWorkers, 2);
  assert.equal(plan.defaults.secondaryMin, 0);
  assert.equal(plan.defaults.secondaryMax, inputs.workers - 2);
  assert.equal(plan.defaults.scaleUpFactor, inputs.dynamicAllocation ? 0.05 : 1);
  assert.equal(plan.defaults.scaleDownFactor, 1);
  assert.equal(plan.defaults.cooldownMin, 2);
  assert.equal(plan.defaults.joinMin, 1.5);

  // At the planned size every executor of the plan has a place and nothing waits.
  const readings = readingsFor(plan.job, plan.cluster, inputs.workers, plan.job.executors);
  assert.equal(readings.waiting, 0);
  assert.equal(readings.running, layout.placed);

  const fixed = must(fromPlan(calculate({ ...inputs, dynamicAllocation: false })) ?? undefined);
  assert.equal(fixed.defaults.scaleUpFactor, 1);
});

test('fromPlan returns null while the plan is blocked', () => {
  const blocked = calculate({ ...DEFAULT_INPUTS, manager: 'gcp', executorCores: 64 });
  assert.ok(blocked.blockers.length > 0);
  assert.equal(fromPlan(blocked), null);
});

test('sanitisePolicy keeps every value inside its limits', () => {
  const policy = sanitisePolicy(
    {
      scaleUpFactor: 3,
      scaleDownFactor: -1,
      scaleUpMinWorkerFraction: '0.25',
      scaleDownMinWorkerFraction: 'abc',
      cooldownMin: 1,
      joinMin: 0,
      primaryWorkers: 1,
      secondaryMin: 50,
      secondaryMax: 20,
      executors: 0,
    },
    POLICY,
  );
  assert.equal(policy.scaleUpFactor, 1);
  assert.equal(policy.scaleDownFactor, 0);
  assert.equal(policy.scaleUpMinWorkerFraction, 0.25);
  assert.equal(policy.scaleDownMinWorkerFraction, POLICY.scaleDownMinWorkerFraction);
  assert.equal(policy.cooldownMin, 2);
  assert.equal(policy.joinMin, 1.5);
  assert.equal(policy.primaryWorkers, 2);
  assert.equal(policy.secondaryMax, 20);
  assert.equal(policy.secondaryMin, 20, 'a minimum above the maximum comes down to the maximum');
  assert.equal(policy.executors, 1);
  assert.deepEqual(sanitisePolicy({}, POLICY), POLICY);
  assert.equal(sanitisePolicy({ cooldownMin: 5000 }, POLICY).cooldownMin, 1440);
  assert.equal(sanitisePolicy({ secondaryMax: 12.6 }, POLICY).secondaryMax, 13);
});

test('an act is cut off after 40 evaluations and says so', () => {
  const { sim, policy } = run({ scaleUpFactor: 0.05, secondaryMax: 200 }, { executors: 400 });
  assert.equal(LIMITS.maxSteps, 40);
  assert.equal(sim.up.steps.length, 40);
  assert.equal(sim.up.end, 'step-limit');
  assert.equal(sim.up.workers, 96);
  // The 40th evaluation saw 21 executors waiting on 95 workers. Its extra worker holds 4 more.
  assert.equal(must(sim.up.steps[39]).readings.waiting, 21);
  assert.equal(sim.up.stillWaiting, 17);
  assert.match(must(summarise(sim, policy)[0]).text, /still growing after 40 evaluations: 96 workers, and 17 executors keep waiting/);
});

// ---------- words ----------

/** A spread of policies and jobs that reaches every outcome. */
const CASES = [
  run(),
  run({ scaleUpFactor: 0.05 }),
  run({ secondaryMax: 3 }),
  run({ scaleDownFactor: 0.5, scaleDownMinWorkerFraction: 0.8 }),
  run({ scaleDownFactor: 0.5 }),
  run({ scaleDownFactor: 0 }),
  run({ scaleUpFactor: 0 }),
  run({ scaleUpFactor: 0.05, scaleUpMinWorkerFraction: 0.5 }),
  run({ secondaryMin: 3 }),
  run({ joinMin: 4, cooldownMin: 10 }),
  run({}, { executors: 5 }),
  run({}, { executors: 20, containerMb: 4096, perNode: 4, onDriverNode: 4, driverMb: 0, driverCores: 0 }),
  run({}, { executors: 20, containerMb: 18432, perNode: 2, onDriverNode: 2, driverMb: 0, driverCores: 0 }),
  run({}, {}, { useCores: false }),
  run({ scaleUpFactor: 0.05, secondaryMax: 200 }, { executors: 400 }),
];

test('every outcome is reached by the cases the wording is tested on', () => {
  const seen = new Set();
  const ends = new Set();
  for (const { sim } of CASES) {
    for (const act of [sim.up, sim.down]) {
      ends.add(act.end);
      for (const step of act.steps) seen.add(step.decision.outcome);
    }
  }
  assert.deepEqual([...seen].sort(), ['at-max', 'at-min', 'down', 'enough', 'factor', 'threshold', 'up']);
  assert.deepEqual([...ends].sort(), ['removal-during-job', 'settled', 'step-limit']);
});

test('every source that a sentence cites exists', () => {
  const known = new Set(Object.keys(AUTOSCALE_SOURCES));
  for (const { sim, cluster, policy } of CASES) {
    const lines = [...summarise(sim, policy)];
    for (const step of [...sim.up.steps, ...sim.down.steps]) lines.push(...describeStep(step, cluster, policy));
    for (const line of lines) {
      assert.ok(line.text.length > 0);
      assert.ok(line.sources.length > 0, `no source for: ${line.text}`);
      for (const id of line.sources) assert.ok(known.has(id), `unknown source ${id}`);
    }
  }
});

test('no sentence gives minutes without "no sooner than", and none uses a dash', () => {
  for (const { sim, cluster, policy } of CASES) {
    const texts = summarise(sim, policy).map((line) => line.text);
    for (const step of [...sim.up.steps, ...sim.down.steps]) {
      texts.push(whenText(step));
      texts.push(...describeStep(step, cluster, policy).map((line) => line.text));
    }
    for (const text of texts) {
      for (const sentence of text.split(/(?<=\.)\s+/)) {
        if (/\bminutes?\b/.test(sentence)) assert.match(sentence, /no sooner than/, sentence);
      }
      assert.doesNotMatch(text, /[\u2013\u2014]/, text);
    }
  }
});

test('the summary says what happened, in plain words', () => {
  const a = run();
  assert.deepEqual(
    summarise(a.sim, a.policy).map((line) => line.text),
    [
      'The cluster grows from 2 to 10 workers in 1 evaluation. All 39 executors have a place no sooner than 3.5 minutes after the job starts asking.',
      'After the job ends it shrinks back to 2 workers in 1 evaluation, no sooner than 2 minutes after the job ends.',
    ],
  );
  const b = run({ scaleUpFactor: 0.05 });
  assert.match(must(summarise(b.sim, b.policy)[0]).text, /grows from 2 to 10 workers in 8 evaluations\. .* no sooner than 28 minutes/);
  const d = run({ secondaryMax: 3 });
  assert.equal(
    must(summarise(d.sim, d.policy)[0]).text,
    'The cluster grows from 2 workers and stops at 5 workers: that is the largest size the policy allows. 20 executors keep waiting.',
  );
  const e = run({ scaleDownFactor: 0.5, scaleDownMinWorkerFraction: 0.8 });
  assert.equal(
    must(summarise(e.sim, e.policy)[1]).text,
    'After the job ends the cluster stays at 10 workers: the change is below scaleDownMinWorkerFraction.',
  );
  const small = run({}, { executors: 5 });
  assert.equal(
    must(summarise(small.sim, small.policy)[0]).text,
    'The smallest cluster, 2 workers, already holds all 5 executors. Nothing is added.',
  );
  assert.equal(
    must(summarise(small.sim, small.policy)[1]).text,
    'After the job ends nothing is removed: the cluster is already at its smallest size.',
  );
  const zero = run({ scaleUpFactor: 0 });
  assert.equal(must(summarise(zero.sim, zero.policy)[0]).text, 'The cluster stays at 2 workers: scaleUpFactor is 0. 32 executors keep waiting.');
});

test('the arithmetic of an evaluation is spelled out with the numbers that were used', () => {
  const { sim, cluster, policy } = run();
  const lines = describeStep(must(sim.up.steps[0]), cluster, policy).map((line) => line.text);
  assert.deepEqual(lines, [
    'On 2 workers, 7 of the 39 executors run and 32 wait.',
    'Memory: pending 393,216 + available 11,264 + allocated 87,040 + reserved 0 = 491,520 MB. Divided by 49,152 MB per worker that is exactly 10 workers.',
    'Cores: pending 128 + available 3 + allocated 29 + reserved 0 = 160. Divided by 16 per worker that is exactly 10 workers.',
    'Both give 10. The cluster has 2 workers, so the change wanted is +8.',
    '+8 times scaleUpFactor 1 is +8.',
    'scaleUpMinWorkerFraction is 0, so a change of any size goes ahead.',
    'The policy allows 2 to 10 workers: 2 primary and 0 to 8 secondary. The new size is 10: 8 secondary workers are added.',
    'New workers join no sooner than 1.5 minutes later. The next cooldown period starts then.',
  ]);
  const settled = describeStep(must(sim.up.steps[1]), cluster, policy).map((line) => line.text);
  assert.equal(
    settled[1],
    'Memory: nothing is pending, so only what is in use counts. Allocated 480,256 + reserved 0 = 480,256 MB. Divided by 49,152 MB per worker that is 9.77, rounded up to 10 workers.',
  );
  assert.equal(settled[settled.length - 1], 'Both give 10. The cluster has 10 workers already. Nothing changes.');

  const slow = run({ scaleUpFactor: 0.05 });
  assert.ok(
    describeStep(must(slow.sim.up.steps[0]), slow.cluster, slow.policy).some(
      (line) => line.text === '+8 times scaleUpFactor 0.05 is 0.4, rounded up to +1.',
    ),
  );
  const halves = run({ scaleDownFactor: 0.5 });
  assert.ok(
    describeStep(must(halves.sim.down.steps[1]), halves.cluster, halves.policy).some(
      (line) => line.text === '-5 times scaleDownFactor 0.5 is -2.5, rounded toward zero to -2.',
    ),
  );
  const blocked = run({ scaleDownFactor: 0.5, scaleDownMinWorkerFraction: 0.8 });
  assert.ok(
    describeStep(must(blocked.sim.down.steps[0]), blocked.cluster, blocked.policy).some(
      (line) =>
        line.text ===
        'The smallest change the policy acts on is scaleDownMinWorkerFraction 0.8 times 10 workers = 8. 5 is less, so nothing changes in this period.',
    ),
  );
  assert.equal(whenText(must(sim.up.steps[1])), 'no sooner than 5.5 minutes after the job starts asking');
  assert.equal(whenText(must(sim.down.steps[0])), 'no sooner than 2 minutes after the job ends');
});

test('a policy whose smallest and largest size are equal is described as one size that does not scale', () => {
  const { sim, cluster, policy } = run({ secondaryMin: 8, secondaryMax: 8 });
  const lines = describeStep(must(sim.down.steps[0]), cluster, policy);
  const last = must(lines[lines.length - 1]);
  assert.equal(
    last.text,
    'The policy allows exactly 10 workers: 2 primary and 8 secondary. A cluster whose smallest and largest size are equal does not scale. Nothing is removed.',
  );
  assert.ok(last.sources.includes('asNoScaleWhenEqual'));
  assert.doesNotMatch(lines.map((line) => line.text).join(' '), /10 to 10/);
});

test('parsePolicyInput handles thousands commas and decimal commas without turning 1,000 into 1', () => {
  const field = (/** @type {import('../js/autoscale.js').PolicyKey} */ key) =>
    must(POLICY_FIELDS.find((item) => item.key === key));

  assert.equal(parsePolicyInput('1,000', field('primaryWorkers')), 1000);
  assert.equal(parsePolicyInput('10,000', field('secondaryMax')), 10000);
  assert.equal(parsePolicyInput('100,000', field('executors')), 100000);
  assert.equal(parsePolicyInput('1,440', field('cooldownMin')), 1440);
  assert.equal(parsePolicyInput('2,5', field('cooldownMin')), 2.5);
  assert.equal(parsePolicyInput('0,05', field('scaleUpFactor')), 0.05);
  assert.equal(parsePolicyInput('0,005', field('scaleUpFactor')), 0.005);
  assert.equal(parsePolicyInput('1,5', field('joinMin')), 1.5);
  assert.equal(Number.isNaN(parsePolicyInput('', field('primaryWorkers'))), true);
  assert.equal(Number.isNaN(parsePolicyInput('abc', field('scaleUpFactor'))), true);
});

test('applyPolicyOverride clamps stored secondaryMin when secondaryMax drops so raising it never resurrects old values', () => {
  let overrides = applyPolicyOverride({}, POLICY, 'secondaryMin', 6);
  assert.equal(overrides.secondaryMin, 6);

  // Lowering secondaryMax to 2 clamps secondaryMin to 2 in overrides as well.
  overrides = applyPolicyOverride(overrides, POLICY, 'secondaryMax', 2);
  assert.equal(overrides.secondaryMax, 2);
  assert.equal(overrides.secondaryMin, 2);

  // Raising secondaryMax back to 5 keeps secondaryMin at 2 (never jumps back to 5 or 6).
  overrides = applyPolicyOverride(overrides, POLICY, 'secondaryMax', 5);
  assert.equal(sanitisePolicy(overrides, POLICY).secondaryMin, 2);
  assert.equal(sanitisePolicy(overrides, POLICY).secondaryMax, 5);

  // Lowering secondaryMax to 0 drops secondaryMin since it now matches the default (0).
  overrides = applyPolicyOverride(overrides, POLICY, 'secondaryMax', 0);
  assert.equal('secondaryMin' in overrides, false);
  overrides = applyPolicyOverride(overrides, POLICY, 'secondaryMax', 8);
  assert.deepEqual(overrides, {});
});

test('POLICY_HASH_CODES never collide with main calculator field codes', () => {
  const fieldCodes = new Set(FIELDS.map((f) => f.code));
  const policyCodes = Object.values(POLICY_HASH_CODES);
  assert.equal(new Set(policyCodes).size, policyCodes.length);
  for (const code of policyCodes) {
    assert.equal(fieldCodes.has(code), false, `code ${code} collides with FIELDS`);
  }
});

test('encodePolicyParams, decodePolicyParams, and buildAutoscaleHash round-trip cleanly', () => {
  assert.equal(encodePolicyParams({}, POLICY).toString(), '');
  assert.equal(buildAutoscaleHash('m=gcp', {}, POLICY), '');

  const hash = buildAutoscaleHash('m=gcp&w=16&nc=32&nm=128', { scaleUpFactor: 0.5, secondaryMax: 24, cooldownMin: 4 }, POLICY);
  assert.equal(hash.includes('m=gcp'), false, 'redundant m=gcp is stripped on standalone links');
  assert.equal(hash.includes('w=16'), true);
  assert.equal(hash.includes('as_uf=0.5'), true);
  assert.equal(hash.includes('as_smax=24'), true);
  assert.equal(hash.includes('as_cd=4'), true);

  const decoded = decodePolicyParams(`#${hash}`);
  assert.deepEqual(decoded, { scaleUpFactor: 0.5, secondaryMax: 24, cooldownMin: 4 });
  assert.deepEqual(decodePolicyParams('#as_uf=bogus&as_pw=1,000'), { primaryWorkers: 1000 });
});
