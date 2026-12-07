// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INPUTS, calculate } from '../js/engine.js';
import { EXAMPLES, changedFields, exampleInputs, matchesExample } from '../js/examples.js';
import { buildChecks, buildSettings } from '../js/explain.js';
import { sanitize, switchPlatform } from '../js/fields.js';
import { PART_IDS, nodeLoads } from '../js/parts.js';
import { decodeInputs, encodeInputs } from '../js/store.js';
import {
  APP_NAME,
  assumedClusterValues,
  assumedText,
  derivation,
  executorSpread,
  headlineStatus,
  jobChips,
  kindOf,
  pageTitle,
  planSummary,
  rankedWarnings,
  warningLine,
  withWarnings,
  platformSwitchText,
  sentenceParts,
  sentenceText,
  seriousChecks,
  warningText,
} from '../js/summary.js';

/**
 * @typedef {import('../js/engine.js').Inputs} Inputs
 * @typedef {import('../js/model.js').Evaluation} Evaluation
 */

/**
 * The same evaluation the page draws from. Built here, not imported from model.js,
 * so this test does not depend on which views exist.
 * @param {Partial<Inputs>} [patch]
 * @returns {Evaluation}
 */
function evaluate(patch = {}) {
  const inputs = { ...DEFAULT_INPUTS, ...patch };
  const result = calculate(inputs);
  return { inputs, result, settings: buildSettings(result), checks: buildChecks(result) };
}

/** A fresh page on Google Cloud, as clicking the platform button gives. */
const GCP = { ...DEFAULT_INPUTS, ...switchPlatform(DEFAULT_INPUTS, 'gcp') };
const URL = 'https://example.org/calc/#x';

test('assumed cluster values: four on YARN and Google Cloud, two on Kubernetes', () => {
  assert.deepEqual(assumedClusterValues(DEFAULT_INPUTS), ['usableMemMb', 'usableCores', 'maxAllocMb', 'maxAllocVcores']);
  assert.deepEqual(assumedClusterValues(GCP), ['usableMemMb', 'usableCores', 'maxAllocMb', 'maxAllocVcores']);
  // Kubernetes has no largest container, so those two are never counted there.
  assert.deepEqual(assumedClusterValues({ ...DEFAULT_INPUTS, manager: 'k8s' }), ['usableMemMb', 'usableCores']);
});

test('assumed cluster values: each value entered takes one off the count', () => {
  assert.deepEqual(assumedClusterValues({ ...DEFAULT_INPUTS, maxAllocMb: 49152 }), ['usableMemMb', 'usableCores', 'maxAllocVcores']);
  assert.deepEqual(
    assumedClusterValues({ ...DEFAULT_INPUTS, usableMemMb: 49152, usableCores: 16, maxAllocMb: 49152, maxAllocVcores: 16 }),
    [],
  );
  assert.deepEqual(assumedClusterValues({ ...DEFAULT_INPUTS, manager: 'k8s', usableCores: 15.89 }), ['usableMemMb']);
  // An entered value counts as entered even when it equals what the tool would have assumed.
  const assumed = calculate(DEFAULT_INPUTS).resolved.usableMemMb;
  assert.equal(assumedClusterValues({ ...DEFAULT_INPUTS, usableMemMb: assumed }).includes('usableMemMb'), false);
});

test('status words: singular, plural and none', () => {
  assert.equal(warningText(0), 'No warnings');
  assert.equal(warningText(1), '1 warning');
  assert.equal(warningText(3), '3 warnings');
  assert.equal(assumedText(1), '1 cluster value assumed');
});

test('serious checks are warnings and problems, never notes', () => {
  /** @type {import('../js/explain.js').Check[]} */
  const checks = [
    { id: 'a', level: 'info', title: 'A', text: '', sources: [] },
    { id: 'b', level: 'warn', title: 'B', text: '', sources: [] },
    { id: 'c', level: 'error', title: 'C', text: '', sources: [] },
  ];
  assert.deepEqual(
    seriousChecks(checks).map((check) => check.id),
    ['b', 'c'],
  );
  // The default page has nothing that needs action. A 5-core, 64 GB node has: its heap passes 32 GB.
  assert.equal(seriousChecks(evaluate().checks).length, 0);
  assert.ok(seriousChecks(evaluate({ nodeCores: 5, nodeMemGb: 64 }).checks).length >= 1);
});

test('executor spread: says how the count adds up when the driver node holds fewer', () => {
  const { result } = evaluate();
  assert.equal(result.layout?.executors, 39);
  assert.equal(executorSpread(result), '9 nodes × 4 + 1 node × 3');
  // The sentence must add up to the headline number, whatever the cluster.
  for (const patch of [{}, { workers: 3 }, { workers: 25, nodeCores: 32, nodeMemGb: 128 }, { deployMode: /** @type {const} */ ('cluster') }]) {
    const evaluation = evaluate(patch);
    const text = executorSpread(evaluation.result);
    if (text === null) continue;
    const match = /^(\d+) nodes? × (\d+) \+ 1 node × (\d+)$/.exec(text);
    assert.ok(match, text);
    const [, nodes, each, onDriverNode] = match.map(Number);
    assert.equal((nodes ?? 0) * (each ?? 0) + (onDriverNode ?? 0), evaluation.result.layout?.executors, text);
    assert.equal((nodes ?? 0) + 1, evaluation.result.resolved.workers, text);
  }
});

test('executor spread: nothing to say when nodes hold the same, or are not full', () => {
  // Every node holds the same number: no line.
  for (const patch of [{}, { workers: 2, nodeCores: 4, nodeMemGb: 16 }, { workers: 1 }]) {
    const { result } = evaluate(patch);
    const loads = nodeLoads(result);
    const even = loads.every((load) => load.used === loads[0]?.used);
    assert.equal(executorSpread(result) === null, even || loads.length < 2, JSON.stringify(patch));
  }
  // A count set by hand leaves nodes part empty: the split per node would be a guess.
  assert.equal(executorSpread(evaluate({ executorCount: 5 }).result), null);
  // No layout at all.
  assert.equal(executorSpread(evaluate({ executorCores: 64 }).result), null);
});

test('page title: carries the answer, plain while blocked', () => {
  assert.equal(pageTitle(evaluate()), `39 x 4 cores x 10.9 GB on 10 nodes: ${APP_NAME}`);
  assert.equal(pageTitle(evaluate({ executorCores: 1, workers: 1 })).includes(' x 1 core x '), true);
  assert.equal(pageTitle(evaluate({ workers: 1 })).includes('on 1 node:'), true);
  // Blocked: no numbers to show, so no stale answer in the tab.
  const blocked = evaluate({ executorCores: 64 });
  assert.equal(blocked.result.layout, null);
  assert.equal(pageTitle(blocked), APP_NAME);
  // Google Cloud scales with load, so the count is a ceiling and the title says so.
  const gcp = evaluate(GCP);
  assert.equal(pageTitle(gcp), `Up to ${gcp.result.layout?.executors} x 4 cores x 10.9 GB on 10 nodes: ${APP_NAME}`);
});

test('plan summary: three lines, cluster, answer with warning count, link', () => {
  const lines = planSummary(evaluate(), URL).split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], 'Cluster: 10 nodes of 16 cores and 64 GB on YARN');
  assert.equal(lines[1], 'Plan: 39 x 4 cores x 10.9 GB of heap (spark.executor.memory=11171m). No warnings');
  assert.equal(lines[2], URL);

  // The memory setting in the summary is the one the commands carry.
  const setting = evaluate().settings.find((item) => item.key === 'spark.executor.memory');
  assert.equal(setting?.value, '11171m');
});

test('plan summary: names every warning, and says when no layout fits', () => {
  const warned = evaluate({ nodeCores: 5, nodeMemGb: 64 });
  const serious = seriousChecks(warned.checks);
  const plan = planSummary(warned, URL).split('\n')[1] ?? '';
  assert.ok(plan.includes(warningText(serious.length)), plan);
  for (const check of serious) assert.ok(plan.includes(check.title), plan);

  const blocked = planSummary(evaluate({ executorCores: 64 }), URL).split('\n');
  assert.equal(blocked.length, 3);
  assert.match(blocked[1] ?? '', /^Plan: no layout fits these inputs \(.+\)$/);
  assert.equal(blocked[2], URL);

  const gcp = planSummary(evaluate(GCP), URL).split('\n');
  assert.equal(gcp[0], 'Cluster: 10 nodes of 16 cores and 64 GB on Google Cloud');
  assert.match(gcp[1] ?? '', /^Plan: up to \d+ x 4 cores x 10\.9 GB of heap/);
});

test('summary texts use plain characters only', () => {
  for (const patch of [{}, GCP, { executorCores: 64 }, { manager: /** @type {const} */ ('k8s') }]) {
    const evaluation = evaluate(patch);
    for (const text of [pageTitle(evaluation), planSummary(evaluation, URL)]) {
      // No dashes that a chat client turns into something else, no multiplication sign.
      assert.doesNotMatch(text, /[—–×]/, text);
    }
  }
});

test('platform switch text: built from what switchPlatform moved', () => {
  /** @param {Inputs} from @param {Inputs['manager']} to */
  const text = (from, to) => platformSwitchText(switchPlatform(from, to), from);
  assert.equal(
    text(DEFAULT_INPUTS, 'gcp'),
    'Google Cloud defaults applied: executors scale with load, YARN counts memory and cores, 3 partitions per core.',
  );
  assert.equal(text(GCP, 'yarn'), 'YARN defaults applied: a fixed number of executors, YARN counts memory only, 2 partitions per core.');
  // YARN and Kubernetes share defaults: only the platform changes, so there is nothing to announce.
  assert.equal(text(DEFAULT_INPUTS, 'k8s'), null);
  assert.equal(text({ ...DEFAULT_INPUTS, manager: 'k8s' }, 'yarn'), null);
  // Kubernetes has no resource calculator. Its switch never mentions YARN.
  assert.equal(text(GCP, 'k8s'), 'Kubernetes defaults applied: a fixed number of executors, 2 partitions per core.');
  // Values the user changed do not move, and are not announced.
  assert.equal(
    text({ ...DEFAULT_INPUTS, tasksPerCore: 4, dynamicAllocation: true }, 'gcp'),
    'Google Cloud defaults applied: YARN counts memory and cores.',
  );
  // Not a platform switch: nothing to say.
  assert.equal(platformSwitchText({ dataGb: 5 }, DEFAULT_INPUTS), null);
  assert.equal(platformSwitchText({ manager: 'yarn', tasksPerCore: 3 }, DEFAULT_INPUTS), null);
});

test('examples: three, each sets a few inputs about the job and says exactly which', () => {
  assert.deepEqual(
    EXAMPLES.map((example) => example.name),
    ['500 GB nightly ETL with a skewed join', 'PySpark job', 'Small 5 GB job'],
  );
  assert.deepEqual(EXAMPLES[0]?.patch, { dataGb: 500, skew: 10 });
  assert.deepEqual(EXAMPLES[1]?.patch, { language: 'python', dataGb: 100 });
  assert.deepEqual(EXAMPLES[2]?.patch, { dataGb: 5 });
  // No example touches the platform, the cluster or the executors.
  const job = ['dataGb', 'skew', 'language', 'expansion', 'cacheData'];
  for (const example of EXAMPLES) {
    for (const key of Object.keys(example.patch)) assert.ok(job.includes(key), `${example.id} sets ${key}`);
    const inputs = exampleInputs(example, DEFAULT_INPUTS);
    assert.deepEqual(inputs, { ...DEFAULT_INPUTS, ...example.patch }, example.id);
    // Valid as typed: cleaning the inputs changes nothing, and the link opens the same example.
    assert.deepEqual(sanitize(inputs), inputs, example.id);
    assert.deepEqual(decodeInputs(`#${encodeInputs(inputs)}`), inputs, example.id);
    // Every example gives a layout and turns the workload gauges on.
    const { result } = evaluate(inputs);
    assert.ok(result.layout, example.id);
    assert.ok(result.workload, example.id);
    assert.doesNotMatch(`${example.name} ${example.about}`, /[—–]/);
  }
  // The tooltip names what is set, and nothing that is not.
  assert.match(EXAMPLES[0]?.about ?? '', /500 GB.*skew.*10×/);
  assert.match(EXAMPLES[1]?.about ?? '', /Python.*100 GB/);
  assert.equal(EXAMPLES[2]?.about, 'Sets the data size to 5 GB.');
});

test('examples: never reset what was entered', () => {
  // A cluster that is nothing like the default, on each platform, with settings of its own.
  /** @type {Inputs[]} */
  const mine = [
    { ...GCP, workers: 37, nodeCores: 96, nodeMemGb: 384, executorCores: 3, sharedCluster: true, usableMemMb: 300000 },
    { ...DEFAULT_INPUTS, manager: 'k8s', workers: 3, nodeCores: 8, nodeMemGb: 32, usableCores: 7.5, deployMode: 'cluster' },
    { ...DEFAULT_INPUTS, workers: 200, nodeCores: 64, nodeMemGb: 256, calculator: 'dominant', driverMemMb: 8192, cacheData: true, expansion: 5 },
  ];
  for (const current of mine) {
    for (const example of EXAMPLES) {
      const after = exampleInputs(example, current);
      const set = Object.keys(example.patch);
      for (const key of /** @type {(keyof Inputs)[]} */ (Object.keys(current))) {
        if (set.includes(key)) assert.equal(after[key], example.patch[key], `${example.id} sets ${key}`);
        else assert.equal(after[key], current[key], `${example.id} must not change ${key}`);
      }
      // What moved is exactly what the example names (less what already had that value).
      const moved = changedFields(current, after);
      assert.deepEqual(
        moved,
        set.filter((key) => current[/** @type {keyof Inputs} */ (key)] !== after[/** @type {keyof Inputs} */ (key)]),
        example.id,
      );
    }
  }
});

test('changed fields: the list of what a change really moved', () => {
  assert.deepEqual(changedFields(DEFAULT_INPUTS, DEFAULT_INPUTS), []);
  assert.deepEqual(changedFields(DEFAULT_INPUTS, exampleInputs(/** @type {any} */ (EXAMPLES[0]), DEFAULT_INPUTS)), ['dataGb', 'skew']);
  assert.deepEqual(changedFields(DEFAULT_INPUTS, exampleInputs(/** @type {any} */ (EXAMPLES[1]), DEFAULT_INPUTS)), ['language', 'dataGb']);
  assert.deepEqual(changedFields(DEFAULT_INPUTS, exampleInputs(/** @type {any} */ (EXAMPLES[2]), DEFAULT_INPUTS)), ['dataGb']);
  // Applying the same example twice moves nothing the second time.
  const once = exampleInputs(/** @type {any} */ (EXAMPLES[0]), DEFAULT_INPUTS);
  assert.deepEqual(changedFields(once, exampleInputs(/** @type {any} */ (EXAMPLES[0]), once)), []);
  // From the ETL example to the PySpark one: the skew stays, so it is not in the list.
  assert.deepEqual(changedFields(once, exampleInputs(/** @type {any} */ (EXAMPLES[1]), once)), ['language', 'dataGb']);
});

test('an example looks selected only while its values still hold', () => {
  const [etl, pyspark, small] = /** @type {[any, any, any]} */ (EXAMPLES);
  assert.equal(EXAMPLES.some((example) => matchesExample(example, DEFAULT_INPUTS)), false);
  const onEtl = exampleInputs(etl, DEFAULT_INPUTS);
  assert.equal(matchesExample(etl, onEtl), true);
  assert.equal(matchesExample(pyspark, onEtl), false);
  assert.equal(matchesExample(small, onEtl), false);
  // Any edit to a value the example set ends it. An edit elsewhere does not.
  assert.equal(matchesExample(etl, { ...onEtl, skew: 5 }), false);
  assert.equal(matchesExample(etl, { ...onEtl, dataGb: 400 }), false);
  assert.equal(matchesExample(etl, { ...onEtl, workers: 50 }), true);
});

test('job chips: the data size, and what is set away from its default', () => {
  assert.deepEqual(jobChips(DEFAULT_INPUTS), []);
  const texts = (/** @type {Partial<Inputs>} */ patch) => jobChips({ ...DEFAULT_INPUTS, ...patch }).map((chip) => chip.text);
  assert.deepEqual(texts({ dataGb: 5 }), ['5 GB of input']);
  assert.deepEqual(texts({ dataGb: 500, skew: 10 }), ['500 GB of input', 'skew 10×']);
  assert.deepEqual(texts({ dataGb: 100, language: 'python' }), ['100 GB of input']);
  assert.deepEqual(texts({ dataGb: 2048, skew: 100, expansion: 5, cacheData: true }), ['2 TB of input', 'skew 100×', '5× in memory', 'cached']);
  // Without a data size the other three are not in play, so nothing is listed.
  assert.deepEqual(texts({ skew: 10, cacheData: true }), []);
  // Every chip names a real input and a blank that has a control.
  for (const chip of jobChips({ ...DEFAULT_INPUTS, dataGb: 1, skew: 2, expansion: 1, cacheData: true })) {
    assert.ok(chip.key in DEFAULT_INPUTS, chip.key);
    assert.ok(['data', 'skew', 'expansion', 'cache'].includes(chip.blank), chip.blank);
  }
});

test('the sentence reads right on every platform, with and without data, in both languages', () => {
  /** @type {[Partial<Inputs>, string][]} */
  const cases = [
    [{}, 'On YARN, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads how much data?'],
    [{ dataGb: 500 }, 'On YARN, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads 500 GB'],
    [{ language: 'python' }, 'On YARN, 10 nodes of 16 cores · 64 GB run a Python job that reads how much data?'],
    [{ language: 'python', dataGb: 100 }, 'On YARN, 10 nodes of 16 cores · 64 GB run a Python job that reads 100 GB'],
    [{ manager: 'gcp' }, 'On Google Cloud, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads how much data?'],
    [{ manager: 'gcp', dataGb: 5 }, 'On Google Cloud, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads 5 GB'],
    [{ manager: 'gcp', language: 'python' }, 'On Google Cloud, 10 nodes of 16 cores · 64 GB run a Python job that reads how much data?'],
    [{ manager: 'gcp', language: 'python', dataGb: 2048 }, 'On Google Cloud, 10 nodes of 16 cores · 64 GB run a Python job that reads 2 TB'],
    [{ manager: 'k8s' }, 'On Kubernetes, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads how much data?'],
    [{ manager: 'k8s', dataGb: 0.5 }, 'On Kubernetes, 10 nodes of 16 cores · 64 GB run a Scala, Java or SQL job that reads 512 MB'],
    [{ manager: 'k8s', language: 'python' }, 'On Kubernetes, 10 nodes of 16 cores · 64 GB run a Python job that reads how much data?'],
    [{ manager: 'k8s', language: 'python', dataGb: 50 }, 'On Kubernetes, 10 nodes of 16 cores · 64 GB run a Python job that reads 50 GB'],
    // One node, one core: the grammar follows.
    [{ workers: 1, nodeCores: 1, nodeMemGb: 8 }, 'On YARN, 1 node of 1 core · 8 GB runs a Scala, Java or SQL job that reads how much data?'],
    [{ workers: 1000, nodeCores: 96, nodeMemGb: 768 }, 'On YARN, 1,000 nodes of 96 cores · 768 GB run a Scala, Java or SQL job that reads how much data?'],
  ];
  for (const [patch, expected] of cases) assert.equal(sentenceText({ ...DEFAULT_INPUTS, ...patch }), expected);
});

test('the sentence has five blanks, in reading order, and marks the one still empty', () => {
  const blanks = sentenceParts(DEFAULT_INPUTS).filter((part) => part.blank);
  assert.deepEqual(
    blanks.map((part) => part.blank),
    ['manager', 'workers', 'node', 'language', 'data'],
  );
  assert.deepEqual(
    blanks.map((part) => Boolean(part.empty)),
    [false, false, false, false, true],
  );
  assert.equal(sentenceParts({ ...DEFAULT_INPUTS, dataGb: 5 }).some((part) => part.empty), false);
});

test('worked answer: five steps with the numbers of the default plan', () => {
  const steps = derivation(evaluate());
  assert.deepEqual(
    steps.map((step) => step.title),
    ['A node offers 48 GB and 16 cores', '4 executors per node', '12 GB container each', '10.9 GB heap', '39 executors'],
  );
  assert.deepEqual(
    steps.map((step) => step.detail),
    [
      'To YARN: 75% of 64 GB, assumed. All 16 cores.',
      '16 cores ÷ 4 cores each',
      '48 GB ÷ 4, in steps of 1 GB',
      '12,288 MB = 11,171 heap + 1,117 non-heap',
      '9 nodes × 4 + 1 node × 3. The Application Master takes one seat.',
    ],
  );
  // Every step points at a part of the picture that exists.
  for (const step of steps) assert.ok(PART_IDS.includes(step.part), step.part);
  assert.deepEqual(
    steps.map((step) => step.part),
    ['node', 'node', 'container', 'heap', 'cluster'],
  );
  // Every input a step offers is a real input.
  for (const step of steps) for (const key of step.inputs) assert.ok(key in DEFAULT_INPUTS, key);
});

test('worked answer: every number in it is the number in the result', () => {
  /** @type {Partial<Inputs>[]} */
  const variants = [
    {},
    GCP,
    { manager: 'k8s' },
    { manager: 'k8s', usableCores: 15.89 },
    { executorCores: 2 },
    { executorMemMb: 4096 },
    { language: 'python' },
    { deployMode: 'cluster' },
    { workers: 10, nodeCores: 2, nodeMemGb: 32 },
    { workers: 2, nodeCores: 4, nodeMemGb: 16 },
    { nodeCores: 8, nodeMemGb: 128 },
    { offHeapMb: 1024 },
    { usableMemMb: 40000 },
  ];
  for (const patch of variants) {
    const evaluation = evaluate(patch);
    const { executor, layout } = evaluation.result;
    const steps = derivation(evaluation);
    const label = JSON.stringify(patch);
    assert.equal(steps.length, 5, label);
    assert.ok(executor && layout, label);
    assert.ok(steps[1]?.title.startsWith(`${layout.perNode} executor`), label);
    assert.ok(steps[4]?.title.includes(`${layout.executors} executor`), label);
    // Step 4 is a sum. Read the numbers back and add them up.
    const numbers = (steps[3]?.detail ?? '').replace(/,/g, '').match(/\d+/g)?.map(Number) ?? [];
    const [whole, ...parts] = numbers;
    assert.equal(whole, executor.containerMb, label);
    assert.equal(parts.reduce((sum, n) => sum + n, 0), executor.containerMb, `${label}: ${steps[3]?.detail}`);
    assert.equal(parts[0], executor.heapMb, label);
    for (const step of steps) assert.doesNotMatch(`${step.title} ${step.detail}`, /[—–]|undefined|NaN/, label);
  }
});

test('worked answer: says what was set by hand, and what differs by platform', () => {
  // Cores set by hand: step 2 follows and says so.
  const byHand = derivation(evaluate({ executorCores: 2 }));
  assert.equal(byHand[1]?.title, '8 executors per node');
  assert.equal(byHand[1]?.detail, '16 cores ÷ 2 cores each, set by you');
  assert.doesNotMatch(derivation(evaluate())[1]?.detail ?? '', /set by you/);
  // Heap set by hand.
  assert.match(derivation(evaluate({ executorMemMb: 4096 }))[2]?.detail ?? '', /^The heap is set by you/);
  // Count set by hand.
  const counted = derivation(evaluate({ executorCount: 5 }))[4];
  assert.equal(counted?.title, '5 executors');
  assert.equal(counted?.detail, 'Set by you. The cluster has room for 39.');
  // Kubernetes: pods, no Application Master, no container step.
  const k8s = derivation(evaluate({ manager: 'k8s' }));
  assert.equal(k8s[0]?.title, 'A node offers 48 GB and 16 cores');
  assert.equal(k8s[0]?.detail, 'To pods: 75% of 64 GB, assumed. All 16 cores.');
  assert.equal(k8s[2]?.title, '12 GB pod each');
  assert.equal(k8s[2]?.detail, '48 GB ÷ 4');
  assert.equal(k8s[4]?.title, '40 executors');
  assert.equal(k8s[4]?.detail, '10 nodes × 4.');
  for (const step of k8s) assert.doesNotMatch(`${step.title} ${step.detail}`, /Application Master|YARN|container/);
  // Google Cloud scales with load: the count is a ceiling.
  assert.match(derivation(evaluate(GCP))[4]?.title ?? '', /^Up to \d+ executors$/);
  // The node that also holds the Application Master keeps as many executors: the step says how.
  const sized = evaluate({ workers: 10, nodeCores: 2, nodeMemGb: 32 });
  assert.equal(sized.result.layout?.sizedForDriver, true);
  assert.equal(sized.result.layout?.executors, 10);
  assert.match(derivation(sized)[2]?.detail ?? '', /^Sized so the node with the Application Master holds as many as the others/);
  assert.equal(derivation(sized)[4]?.title, '10 executors');
});

test('worked answer: nothing to show while no layout fits', () => {
  assert.deepEqual(derivation(evaluate({ executorCores: 64 })), []);
});

/**
 * A check as explain.js builds one, with the kind that says what it can do to the job.
 * @param {string} id
 * @param {import('../js/explain.js').Level} level
 * @param {string} [kind]
 * @returns {import('../js/explain.js').Check}
 */
function check(id, level, kind) {
  return /** @type {import('../js/explain.js').Check} */ ({ id, level, title: `Title ${id}`, text: '', sources: [], ...(kind ? { kind } : {}) });
}

test('red flags: a warning is named with what it can do, memory first', () => {
  assert.equal(kindOf(check('a', 'warn', 'memory')), 'memory');
  assert.equal(kindOf(check('a', 'warn', 'speed')), 'speed');
  assert.equal(kindOf(check('a', 'warn')), null);
  assert.equal(kindOf(check('a', 'warn', 'other')), null);
  assert.equal(warningLine(check('a', 'warn', 'memory')), 'Can run out of memory: Title a');
  assert.equal(warningLine(check('a', 'warn', 'speed')), 'Slower: Title a');
  assert.equal(warningLine(check('a', 'warn', 'setup')), 'Check the cluster: Title a');
  assert.equal(warningLine(check('a', 'warn')), 'Title a');
  // Notes are never ranked. Memory comes before speed, otherwise the order of the checks is kept.
  const mixed = [check('n', 'info', 'memory'), check('s1', 'warn', 'speed'), check('m1', 'warn', 'memory'), check('s2', 'warn', 'setup'), check('m2', 'error', 'memory')];
  assert.deepEqual(
    rankedWarnings(mixed).map((item) => item.id),
    ['m1', 'm2', 's1', 's2'],
  );
});

test('red flags: the status beside the answer', () => {
  // Calm when there is nothing to act on. Notes are a count, never named.
  assert.deepEqual(headlineStatus([]), { text: 'No warnings', more: '', notes: '', tone: 'ok' });
  assert.deepEqual(headlineStatus([check('n', 'info', 'memory')]), { text: 'No warnings', more: '', notes: '1 note', tone: 'ok' });
  // One warning: named, with its colour.
  assert.deepEqual(headlineStatus([check('s', 'warn', 'speed')]), { text: 'Slower: Title s', more: '', notes: '', tone: 'caution' });
  assert.deepEqual(headlineStatus([check('m', 'warn', 'memory'), check('n', 'info')]), {
    text: 'Can run out of memory: Title m',
    more: '',
    notes: '1 note',
    tone: 'memory',
  });
  // Several: the memory one leads, the rest are counted.
  assert.deepEqual(headlineStatus([check('s', 'warn', 'speed'), check('m', 'warn', 'memory'), check('t', 'warn', 'speed'), check('n', 'info'), check('o', 'info')]), {
    text: 'Can run out of memory: Title m',
    more: '+2 more',
    notes: '2 notes',
    tone: 'memory',
  });
  // The fresh page stays calm, and what the status counts is what Checks lists.
  for (const patch of [{}, GCP, { sharedCluster: true }, { manager: /** @type {const} */ ('k8s') }, { nodeCores: 5, nodeMemGb: 64 }, { dataGb: 500, skew: 100, expansion: 5 }]) {
    const { checks } = evaluate(patch);
    const state = headlineStatus(checks);
    const serious = seriousChecks(checks).length;
    assert.equal(state.tone === 'ok', serious === 0, JSON.stringify(patch));
    const counted = (serious ? 1 : 0) + Number(/\d+/.exec(state.more)?.[0] ?? 0) + Number(/\d+/.exec(state.notes)?.[0] ?? 0);
    assert.equal(counted, checks.length, JSON.stringify(patch));
  }
  assert.equal(headlineStatus(evaluate().checks).text, 'No warnings');
});

test('red flags: the copied commands start with one comment line per warning', () => {
  const shell = 'spark-submit \\\n  --master yarn';
  assert.equal(withWarnings(shell, []), shell);
  assert.equal(withWarnings(shell, [check('n', 'info', 'memory')]), shell);
  assert.equal(
    withWarnings(shell, [check('s', 'warn', 'speed'), check('m', 'warn', 'memory')]),
    `# Warning from the calculator: Can run out of memory: Title m.\n# Warning from the calculator: Slower: Title s.\n${shell}`,
  );
  // XML gets XML comments, and never two hyphens inside one.
  const xml = '<configuration>\n</configuration>';
  const risky = { ...check('m', 'warn', 'memory'), title: 'Heap -- too large' };
  assert.equal(withWarnings(xml, [risky]), `<!-- Warning from the calculator: Can run out of memory: Heap - too large. -->\n${xml}`);
  // Every command the app builds stays paste-safe with its warnings on top.
  const warned = evaluate({ nodeCores: 5, nodeMemGb: 64 });
  assert.ok(seriousChecks(warned.checks).length >= 1);
  const text = withWarnings(shell, warned.checks);
  const added = text.split('\n').slice(0, -2);
  assert.equal(added.length, seriousChecks(warned.checks).length);
  for (const line of added) assert.match(line, /^# Warning from the calculator: .+\.$/);
  for (const line of added) assert.doesNotMatch(line, /[—–]|\.\.$/);
});

test('worked answer: driver taking multiple seats, singular 1 core, and Kubernetes step 3 inputs', () => {
  // Large cluster driver taking 3 executor seats on its node.
  const bigDriver = derivation(evaluate({ deployMode: 'cluster', driverMemMb: 32768 }));
  assert.match(bigDriver[4]?.detail ?? '', /The driver takes 3 seats\./);
  assert.doesNotMatch(bigDriver[4]?.detail ?? '', /takes one seat/);

  // Singular "1 core" in Step 2 on a 1-core node.
  const oneCore = derivation(evaluate({ nodeCores: 1, nodeMemGb: 8 }));
  assert.equal(oneCore[1]?.detail, '1 core ÷ 1 core each');

  // Kubernetes Step 3 points to an input that is visible on Kubernetes instead of YARN-only limits.
  const k8sSteps = derivation(evaluate({ manager: 'k8s' }));
  assert.deepEqual(k8sSteps[2]?.inputs, ['executorMemMb']);
  const yarnSteps = derivation(evaluate());
  assert.deepEqual(yarnSteps[2]?.inputs, ['minAllocMb', 'maxAllocMb']);
});
