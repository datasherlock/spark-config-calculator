// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INPUTS, calculate } from '../js/engine.js';
import { buildChecks, buildSettings } from '../js/explain.js';
import { calculatorAdvice, pickCalculator } from '../js/advice.js';
import { TERMS, TERM_FOR_PART, splitTerms, termFor } from '../js/glossary.js';
import { PART_FOR_CHECK, PART_FOR_SETTING, PART_IDS, describePart, nodeLoads } from '../js/parts.js';
import { SOURCES } from '../js/sources.js';


/** @typedef {import('../js/engine.js').Inputs} Inputs */

/** @param {Partial<Inputs>} patch */
const inputsWith = (patch = {}) => ({ ...DEFAULT_INPUTS, ...patch });

/** @param {Partial<Inputs>} patch */
const explain = (patch = {}) => {
  const result = calculate(inputsWith(patch));
  return { result, settings: buildSettings(result), checks: buildChecks(result) };
};

/** @type {Partial<Inputs>[]} */
const VARIANTS = [
  {},
  { manager: 'k8s' },
  { manager: 'k8s', language: 'python' },
  { language: 'python', pysparkMemMb: 1024 },
  { deployMode: 'cluster', driverMemMb: 4096 },
  { dynamicAllocation: true },
  { offHeapMb: 2048, minOverheadMb: 512 },
  { memoryFraction: 0.7, storageFraction: 0.3 },
  { dataGb: 500 },
  { dataGb: 500, expansion: 5, maxPartitionMb: 512 },
  { dataGb: 1 },
  { nodeCores: 16, nodeMemGb: 256 },
  { nodeCores: 96, nodeMemGb: 2048, executorCores: 96 },
  { executorMemMb: 4096 },
  { executorCores: 7 },
  { executorCount: 500 },
  { usableMemMb: 60000 },
  { usableCores: 32 },
  { maxAllocMb: 8192 },
  { kryo: false },
  { executorCores: 64 },
  { executorMemMb: 300 },
  { manager: 'gcp', dynamicAllocation: true, tasksPerCore: 3 },
  { manager: 'gcp' },
  { manager: 'gcp', language: 'python', dataGb: 200 },
  { dataGb: 500, skew: 10 },
  { dataGb: 500, cacheData: true },
  { dataGb: 50000, cacheData: true, taskSeconds: 30 },
  { dataGb: 2000, expansion: 5, nodeCores: 4, nodeMemGb: 16 },
  { calculator: 'dominant' },
  { calculator: 'dominant', executorMemMb: 4096 },
  { executorMemMb: 4096, executorCount: 80 },
  { executorMemMb: 4096, executorCount: 80, taskKind: 'io' },
  { executorMemMb: 4096, sharedCluster: true },
  { sharedCluster: true },
  { taskKind: 'io' },
  { maxAllocMb: 8192, executorCount: 60 },
  { maxAllocVcores: 4, executorCores: 5 },
  { manager: 'gcp', calculator: 'dominant', executorMemMb: 4096 },
  { manager: 'gcp', calculator: 'default', executorMemMb: 4096, sharedCluster: true },
  { workers: 1, nodeCores: 2, nodeMemGb: 8, executorCores: 2, executorMemMb: 4096 },
];

test('every fix a check offers actually removes that check', () => {
  for (const patch of VARIANTS) {
    const { checks } = explain(patch);
    for (const check of checks) {
      if (!check.fix) continue;
      const after = explain({ ...patch, ...check.fix.patch });
      const still = after.checks.find((other) => other.id === check.id);
      if ((check.id === 'task-memory' || check.id === 'shuffle-memory') && still) {
        // Dropping one core may not be enough in one step; it must at least raise the share.
        const before = calculate(inputsWith(patch)).workload;
        assert.ok(before && after.result.workload);
        assert.ok(after.result.workload.taskShareMb > before.taskShareMb);
        continue;
      }
      assert.equal(still, undefined, `${check.id} for ${JSON.stringify(patch)}`);
    }
  }
});

test('default settings list', () => {
  const { settings, checks } = explain();
  const byKey = Object.fromEntries(settings.map((setting) => [setting.key, setting.value]));
  assert.equal(byKey['spark.executor.cores'], '4');
  assert.equal(byKey['spark.executor.memory'], '11171m');
  assert.equal(byKey['spark.executor.memoryOverheadFactor'], '0.1');
  assert.equal(byKey['spark.executor.instances'], '39');
  assert.equal(byKey['spark.driver.memory'], '1g');
  assert.equal(byKey['spark.default.parallelism'], '312');
  assert.equal(byKey['spark.sql.shuffle.partitions'], '312');
  assert.equal(byKey['spark.serializer'], 'org.apache.spark.serializer.KryoSerializer');
  assert.equal(byKey['spark.executor.extraJavaOptions'], undefined);
  assert.equal(byKey['spark.sql.adaptive.enabled'], undefined);
  // One note: the plan needs more than Hadoop's stock limits. No warning.
  assert.deepEqual(checks.map((check) => `${check.level} ${check.id}`), ['info yarn-limits-assumed']);
});

test('dynamic allocation swaps the fixed count for a ceiling', () => {
  const { settings } = explain({ dynamicAllocation: true });
  const keys = settings.map((setting) => setting.key);
  assert.ok(keys.includes('spark.dynamicAllocation.enabled'));
  assert.ok(keys.includes('spark.dynamicAllocation.maxExecutors'));
  assert.ok(!keys.includes('spark.executor.instances'));
});

test('checks: large heaps, Python on YARN, over-asking, task memory', () => {
  const big = explain({ nodeCores: 16, nodeMemGb: 256, executorCores: 4 }).checks.find((check) => check.id === 'heap-over-32g');
  assert.ok(big?.fix);
  assert.deepEqual(big.fix.patch, { executorCores: 2 });

  assert.ok(explain({ nodeCores: 96, nodeMemGb: 2048, executorCores: 96 }).checks.some((c) => c.id === 'heap-over-200g'));
  const python = explain({ language: 'python' }).checks.find((check) => check.id === 'python-overhead');
  assert.deepEqual(python?.fix?.patch, { overheadFactor: 0.4 });
  assert.equal(explain({ manager: 'k8s', language: 'python' }).checks.some((c) => c.id === 'python-overhead'), false);
  assert.ok(explain({ executorCount: 500 }).checks.some((check) => check.id === 'too-many-executors'));
  const task = explain({ dataGb: 500, expansion: 5, maxPartitionMb: 512 }).checks.find((c) => c.id === 'task-memory');
  assert.deepEqual(task?.fix?.patch, { maxPartitionMb: 256 });
  assert.ok(explain({ usableMemMb: 60000 }).checks.some((check) => check.id === 'ram-share'));
  assert.ok(explain({ executorCores: 7 }).checks.some((check) => check.id === 'idle-cores'));
});

test('blockers come back as errors with a way out', () => {
  const { checks, settings } = explain({ executorCores: 64 });
  assert.equal(settings.length, 0);
  assert.equal(checks[0]?.level, 'error');
  assert.deepEqual(checks[0]?.fix?.patch, { executorCores: null });
});

test('every part of the picture has an explanation with real numbers', () => {
  const known = new Set(Object.keys(SOURCES));
  for (const patch of VARIANTS) {
    const evaluation = { inputs: inputsWith(patch), ...explain(patch) };
    for (const id of PART_IDS) {
      const info = describePart(id, evaluation);
      if (evaluation.result.blockers.length) {
        assert.equal(info, null, `${id} with no layout`);
        continue;
      }
      assert.ok(info, `${id} for ${JSON.stringify(patch)}`);
      assert.ok(info.title.length > 3 && info.text.length > 20, `${id} has words`);
      assert.ok(!/undefined|NaN/.test(info.title + info.value + info.text), `${id} text: ${info.text}`);
      for (const source of info.sources) assert.ok(known.has(source), `${id}: ${source}`);
      for (const key of info.settings) {
        assert.ok(evaluation.settings.some((setting) => setting.key === key), `${id}: ${key} is a shown setting`);
      }
    }
  }
});

test('executors are spread over nodes, with the driver on the first', () => {
  const full = nodeLoads(calculate(inputsWith()));
  assert.equal(full.length, 10);
  assert.deepEqual(full[0], { capacity: 3, used: 3, hasDriver: true });
  assert.deepEqual(full[1], { capacity: 4, used: 4, hasDriver: false });
  assert.equal(full.reduce((sum, node) => sum + node.used, 0), 39);

  const partial = nodeLoads(calculate(inputsWith({ executorCount: 10 })));
  assert.deepEqual(partial.map((node) => node.used), [3, 4, 3, 0, 0, 0, 0, 0, 0, 0]);

  const kubernetes = nodeLoads(calculate(inputsWith({ manager: 'k8s' })));
  assert.equal(kubernetes[0]?.hasDriver, false);
  assert.equal(nodeLoads(calculate(inputsWith({ executorCores: 64 }))).length, 0);
});

test('workload fit: skew, caching and rounds of tasks raise the right checks', () => {
  const even = explain({ dataGb: 500 });
  assert.deepEqual(even.checks.map((check) => check.id), ['yarn-limits-assumed']);

  const skewed = explain({ dataGb: 500, skew: 10 });
  assert.ok(skewed.checks.some((check) => check.id === 'shuffle-memory'));

  const cached = explain({ dataGb: 50000, cacheData: true });
  assert.ok(cached.checks.some((check) => check.id === 'cache-fit'));
  assert.ok(explain({ dataGb: 60, cacheData: true }).checks.some((check) => check.id === 'cache-tight'));
  assert.equal(explain({ dataGb: 20, cacheData: true }).checks.some((check) => check.id.startsWith('cache')), false);
});

test('glossary: every term is complete and points at things that exist', () => {
  const known = new Set(Object.keys(SOURCES));
  const ids = new Set(TERMS.map((term) => term.id));
  assert.equal(ids.size, TERMS.length, 'ids are unique');
  for (const term of TERMS) {
    assert.ok(term.plain.length > 20 && term.more.length > 20, `${term.id} has words`);
    assert.ok(term.sources.length > 0, `${term.id} has a source`);
    for (const source of term.sources) assert.ok(known.has(source), `${term.id}: ${source}`);
    for (const other of term.related) assert.ok(ids.has(other) && other !== term.id, `${term.id} goes with ${other}`);
    if (term.part) assert.ok(PART_IDS.includes(term.part), `${term.id}: part ${term.part}`);
    for (const spelling of term.match) {
      assert.deepEqual(splitTerms(spelling), [{ text: spelling, term: term.id }], `"${spelling}" is ${term.id}`);
    }
  }
  for (const part of PART_IDS) assert.ok(termFor(TERM_FOR_PART[part]), `part ${part} has a term`);
});

test('glossary: terms are found in a sentence, once each, and not inside other words', () => {
  const pieces = splitTerms('The executor spills to disk when shuffles are skewed. Each executor has overhead.');
  assert.deepEqual(
    pieces.filter((piece) => piece.term).map((piece) => `${piece.text}=${piece.term}`),
    ['executor=executor', 'spills to disk=spill', 'shuffles=shuffle', 'skewed=skew', 'overhead=overhead'],
  );
  assert.equal(pieces.map((piece) => piece.text).join(''), 'The executor spills to disk when shuffles are skewed. Each executor has overhead.');

  const terms = (/** @type {string} */ text) => splitTerms(text).filter((piece) => piece.term).map((piece) => piece.term);
  assert.deepEqual(terms('8,936 MB non-heap overhead outside the JVM heap'), ['overhead', 'heap']);
  assert.deepEqual(terms('Off-heap memory is off.'), ['off-heap']);
  assert.deepEqual(terms('I am here, with the AM.'), ['application-master']);
  assert.deepEqual(terms('the operating system and its file cache'), []);
  assert.deepEqual(terms('Cached data lives here; the cache is small.'), ['cache']);
  assert.deepEqual(terms('podcast and containerised'), []);
  assert.deepEqual(terms('No terms in this one.'), []);
});

test('which way YARN should count: the pick follows the workload, and says why', () => {
  assert.equal(pickCalculator({ sharedCluster: false, taskKind: 'cpu' }), 'dominant');
  assert.equal(pickCalculator({ sharedCluster: true, taskKind: 'io' }), 'dominant');
  assert.equal(pickCalculator({ sharedCluster: false, taskKind: 'io' }), 'default');
  assert.equal(calculatorAdvice(calculate(inputsWith({ manager: 'k8s' }))), null);

  // Default cluster: executors fill the node, so both ways of counting place the same four.
  const quiet = calculatorAdvice(calculate(inputsWith()));
  assert.ok(quiet);
  assert.equal(quiet.pick, 'dominant');
  assert.equal(quiet.matches, false);
  assert.equal(quiet.differs, false);
  assert.match(quiet.effect, /both place the same 4 executors per node/);
  assert.equal(explain().checks.some((check) => check.id === 'calculator-advice'), false, 'no nagging when it changes nothing');

  // Small executors: memory has room for 9 on a node, cores for 4.
  const small = calculatorAdvice(calculate(inputsWith({ executorMemMb: 4096 })));
  assert.ok(small);
  assert.equal(small.differs, true);
  assert.match(small.effect, /up to 9 executors on one node: 36 tasks on 16 cores/);
  assert.match(small.effect, /stops at 4, which is 16 tasks/);
  const flagged = explain({ executorMemMb: 4096 }).checks.find((check) => check.id === 'calculator-advice');
  // The note has no button: what YARN counts is a fact about the cluster, not a choice for this job.
  assert.ok(flagged);
  assert.equal(flagged.fix, undefined);
  assert.match(flagged.text, /capacity-scheduler\.xml/);
  assert.match(flagged.text, /^With your settings, memory only lets YARN put up to 9 executors on one node/, 'leads with what YARN does today');
  assert.match(flagged.text, /A job cannot change it\. It also changes how YARN measures every queue’s share, so it is a request for whoever runs the cluster\.$/);
  assert.ok(flagged.sources.includes('yarnCalculatorScope'));
  assert.equal(explain({ sharedCluster: true }).checks.find((check) => check.id === 'calculator-advice')?.fix, undefined);
  assert.doesNotMatch(small.why + explain({ sharedCluster: true }).checks.map((c) => c.text).join(' '), /keep the cores it asked for/);
  assert.match(calculatorAdvice(calculate(inputsWith({ sharedCluster: true })))?.why ?? '', /It does not reserve CPUs for a job; that takes cgroups\./);

  // A shared cluster gets the advice even when this job alone would be placed the same.
  assert.ok(explain({ sharedCluster: true }).checks.some((check) => check.id === 'calculator-advice'));
  // A job alone that waits for storage: memory only is enough, and nothing is flagged.
  const waiting = calculatorAdvice(calculate(inputsWith({ taskKind: 'io', executorMemMb: 4096 })));
  assert.equal(waiting?.pick, 'default');
  assert.equal(waiting?.matches, true);
  assert.equal(explain({ taskKind: 'io', executorMemMb: 4096 }).checks.some((c) => c.id === 'calculator-advice'), false);

  // Google Cloud names the image version and the cluster property.
  const cloud = calculatorAdvice(calculate(inputsWith({ manager: 'gcp', calculator: 'default' })));
  assert.match(cloud?.how ?? '', /image version 2\.2/);
  assert.match(cloud?.how ?? '', /capacity-scheduler:yarn\.scheduler\.capacity\.resource-calculator=org\.apache\.hadoop\.yarn\.util\.resource\.DominantResourceCalculator/);
  for (const advice of [quiet, small, waiting, cloud]) {
    for (const id of advice?.sources ?? []) assert.ok(id in SOURCES, id);
  }
});

test('tasks over cores is a warning for work that computes and a note for work that waits', () => {
  const possible = explain({ executorMemMb: 4096 }).checks.find((check) => check.id === 'tasks-over-cores');
  assert.equal(possible?.level, 'warn');
  assert.match(possible?.title ?? '', /YARN may put 36 tasks on a node with 16 cores/);
  assert.deepEqual(possible?.fix?.patch, { executorMemMb: null });

  const certain = explain({ executorMemMb: 4096, executorCount: 80 }).checks.find((c) => c.id === 'tasks-over-cores');
  assert.match(certain?.title ?? '', /36 tasks will share 16 cores on a node/);
  // Executors that fill the node leave YARN no memory to stack more, so the count is then cut to what fits.
  assert.deepEqual(certain?.fix?.patch, { executorMemMb: null });

  assert.equal(explain({ executorMemMb: 4096, taskKind: 'io' }).checks.find((c) => c.id === 'tasks-over-cores')?.level, 'info');
  assert.equal(explain({ executorMemMb: 4096, calculator: 'dominant' }).checks.some((c) => c.id === 'tasks-over-cores'), false);
  assert.equal(explain({ executorMemMb: 4096, manager: 'k8s' }).checks.some((c) => c.id === 'tasks-over-cores'), false);

  // The picture puts the extra executors on the nodes, beyond the plan's four.
  const loads = nodeLoads(calculate(inputsWith({ executorMemMb: 4096, executorCount: 80 })));
  assert.equal(loads.reduce((sum, load) => sum + load.used, 0), 80);
  assert.ok(loads.some((load) => load.used > 4));
  assert.ok(loads.every((load) => load.used <= 9 && load.capacity >= load.used));
});

/** @param {Partial<Inputs>} patch @param {string} id */
const checkOf = (patch, id) => explain(patch).checks.find((check) => check.id === id);
/** @param {Partial<Inputs>} patch @param {string} key */
const settingOf = (patch, key) => explain(patch).settings.find((setting) => setting.key === key);
/** @param {Partial<Inputs>} patch @param {import('../js/parts.js').PartId} id */
const partOf = (patch, id) => describePart(id, { inputs: inputsWith(patch), ...explain(patch) });
/** The inputs Google Cloud opens with. @type {Partial<Inputs>} */
const GCP_DEFAULTS = { manager: 'gcp', calculator: 'dominant', dynamicAllocation: true, tasksPerCore: 3 };

test('every source a setting, a check, a part or a term cites exists, across all variants', () => {
  const known = new Set(Object.keys(SOURCES));
  const extra = [
    { manager: 'k8s' },
    { manager: 'k8s', language: 'python', deployMode: 'cluster' },
    { workers: 1 },
    { nodeCores: 8, nodeMemGb: 128 },
    { dataGb: 5 },
    { dataGb: 500, skew: 10, cacheData: true },
    { ...GCP_DEFAULTS, sharedCluster: true },
  ];
  for (const patch of [...VARIANTS, ...extra]) {
    const { settings, checks } = explain(patch);
    for (const setting of settings) {
      assert.ok(setting.sources.length > 0, `${setting.key} has a source`);
      for (const id of setting.sources) assert.ok(known.has(id), `${setting.key}: ${id}`);
    }
    for (const check of checks) {
      for (const id of check.sources) assert.ok(known.has(id), `${check.id}: ${id}`);
      assert.ok(check.id in PART_FOR_CHECK || check.level === 'error', `${check.id} points at a part`);
      assert.ok(!/undefined|NaN|—/.test(check.title + check.text + (check.fix?.label ?? '')), `${check.id}: ${check.text}`);
    }
  }
  for (const key of Object.keys(PART_FOR_SETTING)) assert.ok(PART_IDS.includes(/** @type {any} */ (PART_FOR_SETTING[key])));
});

test('split size: the check counts partitions, not cores, and cites the code that sets the divisor', () => {
  const small = checkOf({ dataGb: 5 }, 'split-by-cores');
  assert.ok(small);
  assert.match(small.title, /^Spark will read in 16\.4 MB partitions, not 128 MB$/);
  assert.match(small.text, /5 GB over 312 partitions is 16\.4 MB each/);
  assert.doesNotMatch(small.text, /156 cores/);
  assert.deepEqual(small.sources.slice(0, 3), ['fileSplitSize', 'fileSplitParallelism', 'defaultParallelismConf']);
  assert.equal(checkOf({ dataGb: 500 }, 'split-by-cores'), undefined);
  assert.match(checkOf({ ...GCP_DEFAULTS, dataGb: 5 }, 'split-by-cores')?.text ?? '', /over 468 partitions is 10\.9 MB each/);
});

test('Python on Kubernetes: the 0.40 overhead factor is always written out', () => {
  const key = 'spark.executor.memoryOverheadFactor';
  for (const deployMode of /** @type {const} */ (['client', 'cluster'])) {
    const python = settingOf({ manager: 'k8s', language: 'python', deployMode }, key);
    assert.equal(python?.value, '0.4');
    assert.equal(python?.isDefault, false, deployMode);
    assert.match(python?.why ?? '', /Spark applies 0\.40 to Python only when the job is submitted in cluster mode\. The tool writes it out so it holds in client mode too\./);
    assert.ok(python?.sources.includes('k8sOverheadDriverStep') && python.sources.includes('k8sOverheadExecutorStep'));
  }
  assert.equal(settingOf({ manager: 'k8s' }, key)?.isDefault, true);
  assert.equal(settingOf({ language: 'python' }, key)?.isDefault, true, 'YARN keeps 0.10 as its default');
  assert.equal(settingOf({ manager: 'k8s', language: 'python', overheadFactor: 0.2 }, key)?.isDefault, false);
  assert.doesNotMatch(settingOf({ manager: 'k8s', language: 'python', overheadFactor: 0.2 }, key)?.why ?? '', /cluster mode/);
});

test('largest container: a request YARN can grant is not reported as blocked', () => {
  const ok = explain({ maxAllocMb: 6000, executorMemMb: 5000 });
  assert.equal(ok.checks.some((check) => check.level === 'error'), false);
  assert.match(settingOf({ maxAllocMb: 6000, executorMemMb: 5000 }, 'spark.executor.memory')?.why ?? '', /up to 6,000 MB, its largest container/);
  assert.match(partOf({ maxAllocMb: 6000, executorMemMb: 5000 }, 'rounding')?.text ?? '', /never above its largest container, 6,000 MB\. Spark asks for 5,500 MB and gets 6,000 MB/);
  const blocked = explain({ maxAllocMb: 5000, executorMemMb: 5000 }).checks[0];
  assert.equal(blocked?.id, 'above-max-alloc');
  assert.match(blocked?.text ?? '', /above 5,000 MB\. With non-heap memory this executor asks for 5,500 MB/);
});

test('cache checks: what happens for a DataFrame and for an RDD, that the size is an upper guess, and a next step', () => {
  for (const [patch, id] of /** @type {const} */ ([
    [{ dataGb: 500, cacheData: true }, 'cache-fit'],
    [{ dataGb: 60, cacheData: true }, 'cache-tight'],
  ])) {
    const check = checkOf(patch, id);
    assert.ok(check, id);
    assert.match(check.text, /A DataFrame cache \(\.cache\(\) or CACHE TABLE\) [a-z ]+ local disk/, id);
    assert.match(check.text, /An RDD cache drops .* recomputes them/, id);
    assert.match(check.text, /an upper guess/, id);
    assert.match(check.text, /Cache only the columns and rows you reuse, or measure the real size on the Storage page of the Spark UI\./, id);
    for (const source of /** @type {const} */ (['sqlCacheStorageLevel', 'cacheNotFit', 'sqlCacheColumnar'])) {
      assert.ok(check.sources.includes(source), `${id}: ${source}`);
    }
    assert.equal(check.fix, undefined, 'no button');
  }
  assert.match(checkOf({ dataGb: 500, cacheData: true }, 'cache-fit')?.text ?? '', /have 248\.4 GB .* could need 1\.46 TB/);
});

test('citations: rounding, the node limit, the Application Master and the container', () => {
  const rounding = partOf({ executorMemMb: 10000 }, 'rounding');
  assert.deepEqual(rounding?.sources, ['yarnMinAllocation', 'yarnRoundUp', 'yarnStepIsMinimum']);
  assert.match(SOURCES.yarnStepIsMinimum.url, /AbstractYarnScheduler\.java$/);
  const memory = settingOf({}, 'spark.executor.memory');
  for (const id of ['yarnMinAllocation', 'yarnRoundUp', 'yarnStepIsMinimum']) assert.ok(memory?.sources.includes(/** @type {any} */ (id)), id);
  assert.deepEqual(settingOf({ manager: 'k8s' }, 'spark.executor.memory')?.sources, ['containerSum']);

  const system = partOf({}, 'system');
  assert.match(system?.text ?? '', /YARN does not work this out from the node\. It is whatever yarn\.nodemanager\.resource\.memory-mb says, 8,192 MB if nobody set it\. Read Total Resource for a node on the ResourceManager Nodes page\./);
  assert.ok(system?.sources.includes('yarnNodeMemoryUnset'));
  assert.doesNotMatch(partOf({ manager: 'gcp' }, 'system')?.text ?? '', /8,192 MB if nobody set it/, 'the platform sets it on Google Cloud');
  assert.doesNotMatch(partOf({ manager: 'k8s' }, 'system')?.text ?? '', /YARN/);

  const master = partOf({}, 'driver');
  assert.ok(master?.sources.includes('amCores'));
  assert.match(master?.text ?? '', /asks for 1 core/);

  const container = termFor('container');
  assert.match(container?.more ?? '', /On YARN the NodeManager ends a container that uses more physical memory than it was given \(on by default\)/);
  assert.ok(container?.sources.includes('yarnPmemCheck'));
});

test('Kubernetes: a warning when the plan requests every core of a node', () => {
  const all = checkOf({ manager: 'k8s' }, 'k8s-all-cores');
  assert.ok(all);
  assert.equal(all.level, 'warn');
  assert.equal(all.title, 'Kubernetes does not give pods every core of a node');
  assert.match(all.text, /requests 16 of 16 CPUs on each node/);
  assert.match(all.text, /kubectl describe node/);
  assert.deepEqual(all.sources, ['k8sAllocatable', 'k8sRequestCores']);
  assert.equal(all.fix, undefined, 'the tool has no cited number to offer');
  assert.equal(PART_FOR_CHECK['k8s-all-cores'], 'node');

  // With the real value entered the warning goes: 30 executors of 5 cores.
  const real = explain({ manager: 'k8s', usableCores: 15.89 });
  assert.equal(real.checks.some((check) => check.id === 'k8s-all-cores'), false);
  assert.equal(real.result.layout?.executors, 30);
  assert.equal(real.result.resolved.executorCores, 5);
  assert.match(real.settings.find((s) => s.key === 'spark.executor.cores')?.why ?? '', /A node offers 15\.89 cores/);
  assert.equal(checkOf({ manager: 'k8s', usableCores: 15.89 }, 'idle-cores')?.title, '0.89 cores per node will sit idle');
  // Entering 16 is the user's statement about the cluster. No warning.
  assert.equal(checkOf({ manager: 'k8s', usableCores: 16 }, 'k8s-all-cores'), undefined);
  // 7 cores at 3 per executor leaves one idle already.
  assert.equal(checkOf({ manager: 'k8s', nodeCores: 7 }, 'k8s-all-cores'), undefined);
  assert.equal(checkOf({}, 'k8s-all-cores'), undefined);
  assert.equal(checkOf(GCP_DEFAULTS, 'k8s-all-cores'), undefined);
});

test('plain YARN: a note when the plan needs more than Hadoop’s stock limits and nobody confirmed them', () => {
  const note = checkOf({}, 'yarn-limits-assumed');
  assert.ok(note);
  assert.equal(note.level, 'info');
  assert.match(note.text, /^This plan needs yarn\.scheduler\.maximum-allocation-mb of at least 12,288 and maximum-allocation-vcores of at least 4\. Hadoop’s own defaults are 8,192 and 4\. Confirm them under Cluster, More\./);
  assert.deepEqual(note.sources, ['yarnMaxAllocation', 'yarnMaxVcores']);
  assert.equal(note.fix, undefined);

  assert.equal(checkOf({ maxAllocMb: 49152, maxAllocVcores: 16 }, 'yarn-limits-assumed'), undefined);
  // Only the unconfirmed limit is named.
  const memoryOnly = checkOf({ maxAllocVcores: 16 }, 'yarn-limits-assumed');
  assert.match(memoryOnly?.text ?? '', /^This plan needs yarn\.scheduler\.maximum-allocation-mb of at least 12,288\. Hadoop’s own default is 8,192\./);
  const coresOnly = checkOf({ nodeCores: 15, maxAllocMb: 49152 }, 'yarn-limits-assumed');
  assert.match(coresOnly?.text ?? '', /^This plan needs yarn\.scheduler\.maximum-allocation-vcores of at least 5\. Hadoop’s own default is 4\./);
  // 4 cores and a container of 8,192 MB or less: inside the stock limits.
  assert.equal(checkOf({ nodeMemGb: 32 }, 'yarn-limits-assumed'), undefined);
  assert.equal(explain({ nodeMemGb: 32 }).result.executor?.containerMb, 6144);
  // Google Cloud sets its own limits; Kubernetes has none of these.
  assert.equal(checkOf(GCP_DEFAULTS, 'yarn-limits-assumed'), undefined);
  assert.equal(checkOf({ manager: 'k8s' }, 'yarn-limits-assumed'), undefined);
});

test('shared cluster: the count is a ceiling and the queue decides; exactly one of two checks shows', () => {
  const ids = (/** @type {Partial<Inputs>} */ patch) =>
    explain(patch).checks.map((check) => check.id).filter((id) => id.startsWith('shared-'));
  assert.deepEqual(ids({}), []);
  assert.deepEqual(ids({ sharedCluster: true }), ['shared-fixed-count']);
  assert.deepEqual(ids({ sharedCluster: true, dynamicAllocation: true }), ['shared-queue-limits']);
  assert.deepEqual(ids({ ...GCP_DEFAULTS, sharedCluster: true }), ['shared-queue-limits']);
  assert.deepEqual(ids({ ...GCP_DEFAULTS, sharedCluster: true, dynamicAllocation: false }), ['shared-fixed-count']);
  assert.deepEqual(ids({ manager: 'k8s', sharedCluster: true }), []);

  const fixed = checkOf({ sharedCluster: true }, 'shared-fixed-count');
  assert.ok(fixed);
  assert.equal(fixed.level, 'warn');
  assert.equal(fixed.title, '39 is the most this job can get, the queue decides');
  assert.match(fixed.text, /queue’s capacity and maximum capacity, and the limit for one user\. The tool does not know them\./);
  assert.ok(fixed.sources.includes('yarnUserLimitFactor') && fixed.sources.includes('yarnQueueMaxCapacity'));
  assert.deepEqual(fixed.fix, { label: 'Scale executors with load', patch: { dynamicAllocation: true } });

  // The fix leaves one note about the queue, and no warning.
  const after = explain({ sharedCluster: true, ...fixed.fix.patch });
  assert.equal(after.checks.some((check) => check.id === 'shared-fixed-count'), false);
  const scaling = after.checks.find((check) => check.id === 'shared-queue-limits');
  assert.equal(scaling?.level, 'info');
  assert.equal(scaling?.fix, undefined);
  assert.equal(after.checks.some((check) => check.level === 'warn'), false);
  assert.equal(checkOf({ sharedCluster: true, executorCount: 12 }, 'shared-fixed-count')?.title, '12 is the most this job can get, the queue decides');
});

test('automatic cores under 32 GB: the reason says so, and the warning stays for manual values', () => {
  const eight = explain({ nodeCores: 8, nodeMemGb: 128 });
  const cores = eight.settings.find((setting) => setting.key === 'spark.executor.cores');
  assert.equal(cores?.value, '2');
  assert.match(cores?.why ?? '', /2, not 4, to keep the heap under 32 GB/);
  assert.ok(cores?.sources.includes('compressedPointers'));
  assert.equal(eight.settings.find((setting) => setting.key === 'spark.executor.memory')?.value, '22342m');
  assert.equal(eight.settings.find((setting) => setting.key === 'spark.executor.instances')?.value, '39');
  assert.equal(eight.checks.some((check) => check.id === 'heap-over-32g'), false);
  assert.equal(settingOf({ nodeCores: 16, nodeMemGb: 256 }, 'spark.executor.instances')?.value, '79');

  // 5 cores and 64 GB: no smaller size wastes as few cores, so 5 stays and the warning shows.
  const five = explain({ nodeCores: 5, nodeMemGb: 64, calculator: 'dominant' });
  assert.equal(five.settings.find((setting) => setting.key === 'spark.executor.cores')?.value, '5');
  assert.equal(five.settings.find((setting) => setting.key === 'spark.executor.memory')?.value, '44684m');
  assert.ok(five.checks.some((check) => check.id === 'heap-over-32g'));
  assert.ok(checkOf({ nodeCores: 5, nodeMemGb: 64 }, 'heap-over-32g'));
  assert.doesNotMatch(settingOf({ nodeCores: 5, nodeMemGb: 64 }, 'spark.executor.cores')?.why ?? '', /to keep the heap/);
  assert.doesNotMatch(settingOf({}, 'spark.executor.cores')?.why ?? '', /to keep the heap/);
  // A manual 4 cores keeps the large heap and the warning, with the way out.
  assert.deepEqual(checkOf({ nodeCores: 8, nodeMemGb: 128, executorCores: 4 }, 'heap-over-32g')?.fix?.patch, { executorCores: 2 });
});

test('room for the Application Master: the settings and the picture say what was done', () => {
  const byKey = (/** @type {Partial<Inputs>} */ patch) =>
    Object.fromEntries(explain(patch).settings.map((setting) => [setting.key, setting.value]));
  const two = { workers: 2, nodeCores: 4, nodeMemGb: 16 };
  assert.equal(byKey(two)['spark.executor.instances'], '2');
  assert.equal(byKey(two)['spark.executor.memory'], '10g');
  const ten = { workers: 10, nodeCores: 2, nodeMemGb: 32 };
  assert.equal(byKey(ten)['spark.executor.instances'], '10');
  assert.equal(byKey(ten)['spark.executor.memory'], '21411m');
  assert.equal(byKey({ workers: 1 })['spark.executor.instances'], '4');
  assert.equal(byKey({ workers: 1 })['spark.executor.memory'], '10g');
  assert.equal(byKey({})['spark.executor.instances'], '39');
  assert.equal(byKey({})['spark.executor.memory'], '11171m');
  assert.equal(byKey({ ...ten, calculator: 'dominant' })['spark.executor.instances'], '9');
  assert.equal(byKey(GCP_DEFAULTS)['spark.dynamicAllocation.maxExecutors'], '39');

  const memory = settingOf(ten, 'spark.executor.memory');
  assert.match(memory?.why ?? '', /Each of the 10 executors gives up a little so the Application Master’s node holds as many as the others: \(24,576 − 1,024\) ÷ 1, rounded down to a multiple of 1,024, is 23,552 MB per container\./);
  assert.match(memory?.why ?? '', /YARN counts memory only here, so the Application Master’s core takes no seat\./);
  assert.ok(memory?.sources.includes('yarnMemoryOnlyFit'));
  assert.match(partOf(ten, 'node')?.text ?? '', /Each of the 10 executors gives up a little so the Application Master’s node holds as many as the others\./);
  assert.match(partOf(ten, 'driver')?.text ?? '', /still fits 1, as many as the others/);
  assert.match(partOf({ workers: 1 }, 'idle')?.text ?? '', /leave room for the Application Master, which takes 1,024 MB of it on one node/);
  // Unchanged layouts keep the old words.
  assert.match(partOf({}, 'driver')?.text ?? '', /The node that holds it fits 3 executors instead of 4\./);
  assert.doesNotMatch(settingOf({}, 'spark.executor.memory')?.why ?? '', /gives up a little/);

  // The picture places the same number on every node.
  assert.deepEqual(nodeLoads(calculate(inputsWith(ten))).map((node) => node.used), Array(10).fill(1));
});

test('skew: a warning whenever the largest task is over its share, with what a join and a group-by do', () => {
  // #d=500&x=5&sk=100: 64 MB x 5 x 100 = 32,000 MB against a share of 1,630.65 MB.
  const hundred = explain({ dataGb: 500, expansion: 5, skew: 100 });
  const worst = hundred.checks.find((check) => check.id === 'shuffle-memory');
  assert.ok(worst);
  assert.equal(worst.level, 'warn');
  assert.equal(worst.kind, 'memory');
  assert.equal(hundred.result.workload?.shuffleNeedMb, 32000);
  assert.ok(Math.abs((hundred.result.workload?.taskShareMb ?? 0) - 1630.65) < 0.01);
  assert.equal(worst.title, 'The largest partition needs 31.3 GB and a task gets 1.59 GB');
  assert.equal(worst.fix, undefined, 'one task fewer is nowhere near enough, so no button');
  assert.match(worst.text, /^A typical partition after a shuffle is about 64 MB\. The largest is 100 times that, 6\.25 GB\. In memory its task needs about 31\.3 GB\. A task can count on at most 1\.59 GB\./);
  assert.match(worst.text, /In a join, adaptive execution splits this partition \(6\.25 GB is over 5 × 64 MB and over 256 MB\), so the join is safe\. In a group-by or a window it does not\. There the task spills to disk, and it can fail with an out-of-memory error if the operation cannot spill\./);
  assert.match(worst.text, /Split the hot key in the query, or filter it out and handle it apart\./);
  for (const id of /** @type {const} */ (['reduceTaskOom', 'aqeSkewJoin', 'aqeSkewFactor', 'aqeSkewThreshold'])) assert.ok(worst.sources.includes(id), id);

  // #d=500&sk=10, the first example: 1,920 MB. One task fewer brings the share to 2,174 MB, so the button is there.
  const ten = checkOf({ dataGb: 500, skew: 10 }, 'shuffle-memory');
  assert.equal(ten?.level, 'warn');
  assert.equal(explain({ dataGb: 500, skew: 10 }).result.workload?.shuffleNeedMb, 1920);
  assert.match(ten?.text ?? '', /640 MB is over 5 × 64 MB and over 256 MB/);
  assert.deepEqual(ten?.fix?.patch, { executorCores: 3, executorMemMb: 11171 });
  assert.equal(checkOf({ dataGb: 500, skew: 10, ...ten?.fix?.patch }, 'shuffle-memory'), undefined);
  assert.doesNotMatch(ten?.text ?? '', /Split the hot key/);

  // #d=500&sk=5: 960 MB fits the share. No shuffle warning, the "tight" note stays.
  const five = explain({ dataGb: 500, skew: 5 });
  assert.equal(five.checks.some((check) => check.id === 'shuffle-memory'), false);
  assert.ok(five.checks.some((check) => check.id === 'task-tight'));

  // Exactly 5 times is not "larger than" 5 times: the text says the join is not helped either.
  const kept = checkOf({ dataGb: 500, skew: 5, expansion: 5, nodeMemGb: 32 }, 'shuffle-memory');
  assert.equal(kept?.level, 'warn');
  assert.match(kept?.text ?? '', /Adaptive execution does not split this partition, even in a join: 320 MB is not over 5 × 64 MB\. It spills to disk, and it can fail with an out-of-memory error if the operation cannot spill\./);
  // Over 5 times but under 256 MB: 10 GB in 312 partitions of 32.8 MB, 6 times is 197 MB.
  assert.match(checkOf({ dataGb: 10, skew: 6, expansion: 10 }, 'shuffle-memory')?.text ?? '', /is not over 256 MB/);
  // When even a typical partition is too large, the join is not called safe.
  const heavy = checkOf({ dataGb: 500, skew: 10, expansion: 30 }, 'shuffle-memory');
  assert.match(heavy?.text ?? '', /but a typical partition is still too large for a task’s share/);
  assert.doesNotMatch(heavy?.text ?? '', /join is safe/);

  // No skew: the two numbers in the title, the same failure sentence.
  const plain = checkOf({ dataGb: 500, expansion: 5, executorCores: 4, executorMemMb: 2048 }, 'shuffle-memory');
  assert.equal(plain?.title, 'A task after a shuffle needs 320 MB and gets 262 MB');
  assert.match(plain?.text ?? '', /It spills to disk, and it can fail with an out-of-memory error if the operation cannot spill\./);
});

test('fixes tell the truth: the cost of fewer tasks is on the button', () => {
  // 64 MB x 6 x 5 = 1,920 MB for the largest task, against a share of 1,631 MB. 5 times is not split.
  const skewed = { dataGb: 500, skew: 5, expansion: 6 };
  const kept = checkOf(skewed, 'shuffle-memory');
  assert.equal(kept?.level, 'warn');
  assert.equal(kept?.fix?.label, 'Run 3 tasks per executor, keep its 10.9 GB (117 of 156 task cores stay busy)');
  assert.deepEqual(kept?.fix?.patch, { executorCores: 3, executorMemMb: 11171 });
  assert.equal(explain({ ...skewed, ...kept?.fix?.patch }).result.usage?.taskCores, 117);
});

test('fixes tell the truth: a note never offers a fix that brings a warning back', () => {
  const serious = (/** @type {Partial<Inputs>} */ patch) =>
    new Set(explain(patch).checks.filter((check) => check.level !== 'info').map((check) => check.id));
  const cases = [
    ...VARIANTS,
    { executorCores: 3, executorMemMb: 11171, dataGb: 500, skew: 5, expansion: 5 },
    { executorCores: 3, executorMemMb: 11171, dataGb: 500, skew: 5, expansion: 6 },
  ];
  let fixesSeen = 0;
  for (const patch of cases) {
    const before = serious(patch);
    for (const check of explain(patch).checks) {
      if (check.level !== 'info' || !check.fix) continue;
      fixesSeen++;
      for (const id of serious({ ...patch, ...check.fix.patch })) {
        assert.ok(before.has(id), `${check.id} for ${JSON.stringify(patch)} would bring back ${id}`);
      }
    }
  }
  assert.ok(fixesSeen > 3, 'the cases do offer fixes on notes');

  // The reviewer's case. After "fewer tasks" 4 cores per node sit idle. Letting the tool pick the memory
  // again would make 5 smaller executors per node and bring the shuffle warning back, so the note has no button.
  const after = { executorCores: 3, executorMemMb: 11171, dataGb: 500, skew: 5, expansion: 6 };
  assert.equal(serious(after).has('shuffle-memory'), false);
  const idle = checkOf(after, 'idle-cores');
  assert.ok(idle);
  assert.equal(idle.fix, undefined);
  assert.ok(serious({ ...after, executorMemMb: null }).has('shuffle-memory'), 'the dropped fix would have brought it back');
  // Where the same fix is harmless it is still offered.
  assert.deepEqual(checkOf({ executorCores: 3, executorMemMb: 11171 }, 'idle-cores')?.fix?.patch, { executorMemMb: null });
});

test('small data on a big cluster: one click to the executors the data needs', () => {
  const patch = { dataGb: 5, workers: 50, nodeCores: 32, nodeMemGb: 128 };
  const note = checkOf(patch, 'split-by-cores');
  assert.ok(note?.fix);
  // 5,120 MB / (128 MB x 2 partitions per core x 4 cores) = 5 executors; 5,120 / 128 = 40 partitions.
  assert.equal(note.fix.label, 'Use 5 executors: enough for 40 partitions of 128 MB');
  assert.deepEqual(note.fix.patch, { executorCount: 5 });
  assert.match(note.text, /Scaling executors with load is the other way/);
  const after = explain({ ...patch, ...note.fix.patch });
  assert.equal(after.result.workload?.splitMb, 128);
  assert.equal(after.result.workload?.readPartitions, 40);
  assert.equal(after.checks.some((check) => check.id === 'split-by-cores'), false);
  // No button when the count is already at or below what the data needs.
  assert.equal(checkOf({ dataGb: 5, executorCount: 6 }, 'split-by-cores')?.fix?.patch.executorCount, 5);
  assert.equal(checkOf({ dataGb: 5, executorCount: 5 }, 'split-by-cores'), undefined);
  // Under one executor's worth of data there is nothing to offer.
  assert.equal(checkOf({ dataGb: 0.5 }, 'split-by-cores')?.fix, undefined);
});

test('Google Cloud wording: how a job starts, and which cluster size to enter', () => {
  const idle = settingOf(GCP_DEFAULTS, 'spark.dynamicAllocation.minExecutors');
  assert.doesNotMatch(idle?.why ?? '', /starts with no executors/);
  assert.match(idle?.why ?? '', /The platform starts a job with 2 executors on an autoscaling cluster and Spark adds more while tasks wait/);
  assert.ok(idle?.sources.includes('asSparkStartsAtTwo'));
  assert.equal(SOURCES.asSparkStartsAtTwo.quote, '2 on autoscaling clusters');
  const most = settingOf(GCP_DEFAULTS, 'spark.dynamicAllocation.maxExecutors');
  assert.match(most?.why ?? '', /If the cluster autoscales, enter its largest size as Worker nodes: Google’s guide sizes the partition counts for the largest cluster\./);
  assert.ok(most?.sources.includes('gcpAutoscaleLargest'));
  // Plain YARN keeps Spark's own story.
  assert.match(settingOf({ dynamicAllocation: true }, 'spark.dynamicAllocation.minExecutors')?.why ?? '', /starts with no executors/);
  assert.doesNotMatch(settingOf({ dynamicAllocation: true }, 'spark.dynamicAllocation.maxExecutors')?.why ?? '', /autoscales/);
  // A chosen floor says what the user chose.
  assert.match(settingOf({ ...GCP_DEFAULTS, minExecutors: 4 }, 'spark.dynamicAllocation.minExecutors')?.why ?? '', /^You chose this/);
});

test('small data: a job that already scales with load is not told to scale with load', () => {
  const fixed = checkOf({ dataGb: 5 }, 'split-by-cores');
  assert.match(fixed?.text ?? '', /Scaling executors with load is the other way/);
  assert.ok(fixed?.sources.includes('dynamicAllocation'));
  for (const patch of [{ dataGb: 5, dynamicAllocation: true }, { ...GCP_DEFAULTS, dataGb: 5 }]) {
    const scaling = checkOf(patch, 'split-by-cores');
    assert.ok(scaling?.fix, 'the ceiling can still be lowered');
    assert.doesNotMatch(scaling.text, /Scaling executors with load/);
    assert.equal(scaling.sources.includes('dynamicAllocation'), false);
  }
  // Google Cloud plans 3 partitions per core: 5,120 / (128 x 3 x 4) = 3 executors.
  assert.deepEqual(checkOf({ ...GCP_DEFAULTS, dataGb: 5 }, 'split-by-cores')?.fix?.patch, { executorCount: 3 });
});

test('a fixed count: the words name the executors the job has, not the cluster’s capacity', () => {
  // 4 asked for on one node: all 4 shrink a little. The text says 4.
  assert.match(partOf({ workers: 1, executorCount: 4 }, 'node')?.text ?? '', /Each of the 4 executors gives up a little/);
  // 3 asked for: nothing shrinks, nothing is said.
  assert.doesNotMatch(partOf({ workers: 1, executorCount: 3 }, 'node')?.text ?? '', /gives up a little/);
  assert.equal(settingOf({ workers: 1, executorCount: 3 }, 'spark.executor.memory')?.value, '11171m');
  assert.equal(settingOf({ nodeCores: 8, nodeMemGb: 128, executorCount: 10 }, 'spark.executor.cores')?.value, '4');
});

test('every check says what kind of risk it is, and memory warnings come first', () => {
  const memory = new Set(['task-memory', 'shuffle-memory', 'cache-squeezes-tasks', 'memory-fraction-raised', 'overhead-low', 'python-overhead', 'node-memory-overcommitted']);
  const extra = [
    { dataGb: 500, skew: 5, cacheData: true },
    { overheadFactor: 0.02 },
    { usableMemMb: 70000 },
    { memoryFraction: 0.9, dataGb: 500 },
    { manager: 'k8s', language: 'python', overheadFactor: 0.1 },
    { dataGb: 50, cacheData: true, dynamicAllocation: true },
    { language: 'python', dataGb: 500, skew: 10, executorCount: 500, sharedCluster: true },
  ];
  const rank = (/** @type {import('../js/explain.js').Check} */ c) => (c.level === 'error' ? 0 : c.level === 'info' ? 3 : c.kind === 'memory' ? 1 : 2);
  for (const patch of [...VARIANTS, ...extra]) {
    const { checks } = explain(patch);
    for (const check of checks) {
      assert.ok(['memory', 'speed', 'setup'].includes(check.kind), `${check.id}: ${check.kind}`);
      assert.equal(check.kind === 'memory', memory.has(check.id), check.id);
      if (check.level === 'error') assert.equal(check.kind, 'setup', check.id);
    }
    const ranks = checks.map(rank);
    assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), `order for ${JSON.stringify(patch)}`);
  }
  const mixed = explain({ language: 'python', dataGb: 500, skew: 10, executorCount: 500, sharedCluster: true }).checks;
  assert.equal(mixed.find((check) => check.level === 'warn')?.kind, 'memory');
  // A fresh page gains no warning.
  assert.deepEqual(explain().checks.map((check) => `${check.level} ${check.kind} ${check.id}`), ['info setup yarn-limits-assumed']);
  assert.equal(explain(GCP_DEFAULTS).checks.some((check) => check.level !== 'info'), false);
});

test('a full cache leaves tasks only the execution half', () => {
  // #d=500&sk=5&ca=1: 3,261.3 MB held per executor, (6,522.6 - 3,261.3) / 4 = 815.325 MB a task, need 960 MB.
  const squeezed = explain({ dataGb: 500, skew: 5, cacheData: true });
  const cache = squeezed.result.workload?.cache;
  assert.ok(cache);
  assert.ok(Math.abs(cache.heldMb - 3261.3) < 0.01);
  assert.ok(Math.abs(cache.taskShareMb - 815.325) < 0.001);
  assert.equal(squeezed.result.workload?.worstNeedMb, 960);
  const check = squeezed.checks.find((c) => c.id === 'cache-squeezes-tasks');
  assert.ok(check);
  assert.equal(check.level, 'warn');
  assert.equal(check.kind, 'memory');
  assert.equal(check.title, 'With the cache full, the largest task no longer fits');
  assert.match(check.text, /On each executor that is 3\.18 GB\. What is left for 4 tasks is 3\.18 GB, so one task gets at most 815 MB\. The largest task needs about 960 MB\. It spills to disk, and it can fail with an out-of-memory error if the operation cannot spill\./);
  assert.equal(check.fix, undefined);
  assert.equal(PART_FOR_CHECK['cache-squeezes-tasks'], 'execution');
  // 384 MB fits the half; no cache, no check; above the full share the other checks speak instead.
  assert.equal(checkOf({ dataGb: 500, cacheData: true }, 'cache-squeezes-tasks'), undefined);
  assert.equal(checkOf({ dataGb: 500, skew: 5 }, 'cache-squeezes-tasks'), undefined);
  assert.equal(checkOf({ dataGb: 500, skew: 10, cacheData: true }, 'cache-squeezes-tasks'), undefined);
  assert.ok(checkOf({ dataGb: 500, skew: 10, cacheData: true }, 'shuffle-memory'));
  // A small cache holds less than the protected part: 1 GB x 3 over 39 executors is 78.8 MB each.
  assert.ok(Math.abs((explain({ dataGb: 1, cacheData: true }).result.workload?.cache?.heldMb ?? 0) - 3072 / 39) < 0.001);
});

test('non-heap overhead below the typical 6% is a warning with the way back', () => {
  // #of=0.02: heap 11,904, overhead 384 (the floor), 6% of the heap is 714.24.
  const low = explain({ overheadFactor: 0.02 });
  assert.equal(low.result.executor?.heapMb, 11904);
  assert.equal(low.result.executor?.overheadMb, 384);
  const check = low.checks.find((c) => c.id === 'overhead-low');
  assert.ok(check);
  assert.equal(check.level, 'warn');
  assert.match(check.text, /^The executor has 384 MB of non-heap overhead, 3% of its 11\.6 GB heap\. Spark’s documentation puts the typical need at 6 to 10%\. YARN ends a container that uses more memory than it asked for\.$/);
  assert.deepEqual(check.sources, ['overheadPurpose', 'yarnPmemCheck']);
  assert.deepEqual(check.fix, { label: 'Use Spark’s default overhead', patch: { overheadFactor: null, minOverheadMb: 384 } });
  assert.equal(checkOf({ overheadFactor: 0.02, ...check.fix.patch }, 'overhead-low'), undefined);
  // #of=0.02&mo=0: heap 12,048, overhead 240.
  const none = explain({ overheadFactor: 0.02, minOverheadMb: 0 });
  assert.equal(none.result.executor?.heapMb, 12048);
  assert.equal(none.result.executor?.overheadMb, 240);
  assert.ok(none.checks.some((c) => c.id === 'overhead-low'));
  // Spark's defaults can never raise it: 1,117 MB on the default, 384 MB on a 1 GB heap.
  assert.equal(checkOf({}, 'overhead-low'), undefined);
  assert.equal(checkOf({ executorCores: 1, executorMemMb: 1024 }, 'overhead-low'), undefined);
  const pod = checkOf({ manager: 'k8s', overheadFactor: 0.02 }, 'overhead-low');
  assert.match(pod?.text ?? '', /Kubernetes ends a container that goes over its memory limit, and Spark sets that limit to heap plus overhead\.$/);
  assert.deepEqual(pod?.sources, ['overheadPurpose', 'k8sMemoryLimit', 'k8sLimitKill']);
});

test('Python overhead: the consequence is named, and Kubernetes is covered when the factor was lowered', () => {
  const yarn = checkOf({ language: 'python', dataGb: 100 }, 'python-overhead');
  assert.equal(yarn?.title, 'Python workers can push the executor over its memory');
  assert.match(yarn?.text ?? '', /^Python workers run outside the heap, in the 1,117 MB of non-heap overhead\. If they use more, the executor goes over what it asked for and YARN ends the container\./);
  assert.match(yarn?.text ?? '', /On YARN the factor stays at 0\.1 unless you change it\.$/);
  assert.ok(yarn?.sources.includes('yarnPmemCheck') && yarn.sources.includes('overheadNonJvm'));
  assert.deepEqual(yarn?.fix?.patch, { overheadFactor: 0.4 });

  const pod = explain({ manager: 'k8s', language: 'python', overheadFactor: 0.1 });
  assert.equal(pod.result.executor?.heapMb, 11171);
  assert.equal(pod.result.executor?.overheadMb, 1117);
  const lowered = pod.checks.find((c) => c.id === 'python-overhead');
  assert.ok(lowered);
  assert.match(lowered.text, /goes over its memory limit and Kubernetes ends the container/);
  assert.match(lowered.text, /You set the factor to 0\.1\.$/);
  assert.ok(lowered.sources.includes('k8sLimitKill'));
  assert.equal(checkOf({ manager: 'k8s', language: 'python', overheadFactor: 0.1, ...lowered.fix?.patch }, 'python-overhead'), undefined);
  assert.equal(checkOf({ manager: 'k8s', language: 'python' }, 'python-overhead'), undefined);
  assert.equal(checkOf({ language: 'python', pysparkMemMb: 2048 }, 'python-overhead'), undefined);
});

test('more memory promised than the node has is a warning; between 75% and 100% stays a note', () => {
  const over = checkOf({ usableMemMb: 70000 }, 'node-memory-overcommitted');
  assert.ok(over);
  assert.equal(over.level, 'warn');
  assert.equal(over.title, 'Containers may use 107% of the node’s memory');
  assert.match(over.text, /^YARN hands out 70,000 MB on a node that has 65,536 MB\./);
  assert.match(over.text, /Check the value against yarn-site\.xml\.$/);
  assert.equal(over.fix, undefined);
  assert.equal(checkOf({ usableMemMb: 70000 }, 'ram-share'), undefined);
  assert.equal(checkOf({ usableMemMb: 65536 }, 'node-memory-overcommitted')?.title, 'Containers may use 100% of the node’s memory');
  assert.equal(checkOf({ usableMemMb: 60000 }, 'node-memory-overcommitted'), undefined);
  assert.equal(checkOf({ usableMemMb: 60000 }, 'ram-share')?.level, 'info');
  assert.match(checkOf({ ...GCP_DEFAULTS, usableMemMb: 70000 }, 'node-memory-overcommitted')?.text ?? '', /memory protection ends processes or containers/);
  assert.match(checkOf({ manager: 'k8s', usableMemMb: 70000 }, 'node-memory-overcommitted')?.title ?? '', /^Pods may use 107%/);
});

test('heap split: a warning when the managed share is raised, a note with the cost otherwise', () => {
  // #mf=0.9&d=500: (11,171 - 300) x 0.1 = 1,087.1 MB for your objects, against 4,348.4 MB at 0.6.
  const raised = explain({ memoryFraction: 0.9, dataGb: 500 });
  assert.ok(Math.abs((raised.result.executor?.regions.userMb ?? 0) - 1087.1) < 0.01);
  const check = raised.checks.find((c) => c.id === 'memory-fraction-raised');
  assert.ok(check);
  assert.equal(check.level, 'warn');
  assert.equal(check.title, 'Less heap is left as a guard against out-of-memory errors');
  assert.match(check.text, /^At 0\.9, your own objects and Spark’s metadata get 1\.06 GB of the heap\. At the default 0\.6 they get 4\.25 GB\./);
  assert.deepEqual(check.fix?.patch, { memoryFraction: 0.6, storageFraction: 0.5 });
  assert.equal(raised.checks.some((c) => c.id === 'fractions-changed'), false);
  assert.equal(explain({ memoryFraction: 0.9, dataGb: 500, ...check.fix?.patch }).checks.some((c) => c.id === 'memory-fraction-raised'), false);

  // #mf=0.3&d=500: a note only, with the cost.
  const lowered = explain({ memoryFraction: 0.3, dataGb: 500 });
  assert.equal(lowered.checks.some((c) => c.id === 'memory-fraction-raised'), false);
  const note = lowered.checks.find((c) => c.id === 'fractions-changed');
  assert.equal(note?.level, 'info');
  assert.match(note?.text ?? '', /tasks spill to disk and cached data is pushed out more often/);
  assert.ok(note?.sources.includes('memoryFractionLower'));
  // #sf=0.9&d=500&sk=5: a note only.
  const storage = explain({ storageFraction: 0.9, dataGb: 500, skew: 5 });
  assert.equal(storage.checks.some((c) => c.id === 'memory-fraction-raised'), false);
  const held = storage.checks.find((c) => c.id === 'fractions-changed');
  assert.equal(held?.level, 'info');
  assert.match(held?.text ?? '', /tasks have less working memory and spill more often/);
  assert.ok(held?.sources.includes('storageFractionHigher'));
  // Raised and storage moved: the warning, and the note for the storage part.
  const both = explain({ memoryFraction: 0.7, storageFraction: 0.3 });
  assert.ok(both.checks.some((c) => c.id === 'memory-fraction-raised'));
  assert.match(both.checks.find((c) => c.id === 'fractions-changed')?.text ?? '', /push more cached blocks out/);
});

test('a cache keeps every executor when executors scale with load', () => {
  const kept = checkOf({ dataGb: 50, cacheData: true, dynamicAllocation: true }, 'cache-holds-executors');
  assert.ok(kept);
  assert.equal(kept.level, 'info');
  assert.equal(kept.kind, 'speed');
  assert.match(kept.text, /this job keeps up to 39 executors until it ends or drops the cache with unpersist\(\)\.$/);
  assert.deepEqual(kept.sources, ['dynamicAllocationCached']);
  assert.equal(kept.fix, undefined);
  assert.equal(checkOf({ dataGb: 50, cacheData: true }, 'cache-holds-executors'), undefined);
  assert.ok(checkOf({ ...GCP_DEFAULTS, dataGb: 500, cacheData: true }, 'cache-holds-executors'));
  assert.match(checkOf({ dataGb: 50, cacheData: true, dynamicAllocation: true, sharedCluster: true }, 'cache-holds-executors')?.text ?? '', /Other jobs cannot use them\.$/);
});

test('the driver: the one documented limit is said, and that the tool does not size it', () => {
  const cluster = partOf({ deployMode: 'cluster' }, 'driver');
  assert.match(cluster?.text ?? '', /Spark lets one action return up to 1 GB of results to the driver\. The driver heap here is 1 GB\. The tool does not size the driver\.$/);
  assert.ok(cluster?.sources.includes('driverMaxResultSize'));
  assert.match(partOf({ manager: 'k8s', driverMemMb: 4096 }, 'driver')?.text ?? '', /The driver heap here is 4 GB\./);
  assert.ok(settingOf({}, 'spark.driver.memory')?.sources.includes('driverMaxResultSize'));
  assert.match(SOURCES.driverMaxResultSize.quote, /^Limit of total size of serialized results of all partitions for each Spark action/);
});

test('with a cache on, every text gives the share a full cache leaves, and nothing says the tasks fit', () => {
  // #d=500&sk=5&ca=1: 815 MB with the cache full, 1.59 GB without.
  const squeezed = { dataGb: 500, skew: 5, cacheData: true };
  assert.ok(checkOf(squeezed, 'cache-squeezes-tasks'));
  assert.equal(checkOf(squeezed, 'task-tight'), undefined);
  assert.match(partOf(squeezed, 'execution')?.text ?? '', /can take up to 1\.59 GB\. With the cache full, at most 815 MB\./);
  assert.match(partOf(squeezed, 'tasks')?.text ?? '', /about 1\.59 GB each, or 815 MB once the cache is full/);
  assert.doesNotMatch(partOf({ dataGb: 500, skew: 5 }, 'execution')?.text ?? '', /cache full/);
  // #d=500&sk=10&x=5&ca=1: the title carries the same share the gauge draws.
  const skewed = checkOf({ dataGb: 500, skew: 10, expansion: 5, cacheData: true }, 'shuffle-memory');
  assert.equal(skewed?.title, 'The largest partition needs 3.13 GB and a task gets 815 MB');
  assert.match(skewed?.text ?? '', /With the cache full, a task can count on at most 815 MB\./);
  assert.equal(checkOf({ dataGb: 500, skew: 10, expansion: 5 }, 'shuffle-memory')?.title, 'The largest partition needs 3.13 GB and a task gets 1.59 GB');
  // A small cache that fits: the note stays and names both figures.
  const tight = checkOf({ dataGb: 250, skew: 5, cacheData: true, executorCount: 39 }, 'task-tight');
  if (tight) assert.match(tight.text, /once the cache is full/);
});

test('driver blockers: driver cores and Application Master above maxAllocMb offer real fixes', () => {
  // Driver requesting more cores than a node offers.
  const noCores = checkOf({ deployMode: 'cluster', driverCores: 32 }, 'driver-no-cores');
  assert.ok(noCores);
  assert.equal(noCores.level, 'error');
  assert.match(noCores.text, /32 cores/);
  assert.deepEqual(noCores.fix?.patch, { deployMode: 'client' });
  assert.equal(explain({ deployMode: 'cluster', driverCores: 32, ...noCores.fix?.patch }).result.blockers.length, 0);

  // Driver requesting more cores than yarn.scheduler.maximum-allocation-vcores.
  const maxVcores = checkOf({ deployMode: 'cluster', maxAllocVcores: 4, driverCores: 5 }, 'driver-above-max-vcores');
  assert.ok(maxVcores);
  assert.equal(maxVcores.level, 'error');
  assert.match(maxVcores.text, /4 cores/);
  assert.deepEqual(maxVcores.fix?.patch, { deployMode: 'client' });
  assert.equal(explain({ deployMode: 'cluster', maxAllocVcores: 4, driverCores: 5, ...maxVcores.fix?.patch }).result.blockers.length, 0);

  // Application Master above yarn.scheduler.maximum-allocation-mb in client mode: fix raises maxAllocMb, never suggests client mode.
  // Executor request (450 + 384 = 834 MB) fits in 850 MB, while the AM (512 + 384 = 896 MB) does not.
  const amBlocked = checkOf({ maxAllocMb: 850, executorMemMb: 450 }, 'driver-no-fit');
  assert.ok(amBlocked);
  assert.equal(amBlocked.level, 'error');
  assert.match(amBlocked.title, /Application Master/);
  assert.match(amBlocked.text, /container limit of 850 MB/);
  assert.deepEqual(amBlocked.fix?.patch, { maxAllocMb: null });
  assert.equal(explain({ maxAllocMb: 850, executorMemMb: 450, ...amBlocked.fix?.patch }).result.blockers.length, 0);

  // Cluster mode driver above maxAllocMb names container limit, and above usableMemMb names what a node offers.
  const driverCap = checkOf({ deployMode: 'cluster', maxAllocMb: 2048, driverMemMb: 4096 }, 'driver-no-fit');
  assert.match(driverCap?.text ?? '', /container limit of 2,048 MB/);
  assert.deepEqual(driverCap?.fix?.patch, { deployMode: 'client' });
  const driverNode = checkOf({ deployMode: 'cluster', driverMemMb: 65536 }, 'driver-no-fit');
  assert.match(driverNode?.text ?? '', /49,152 MB a node offers/);
  assert.deepEqual(driverNode?.fix?.patch, { deployMode: 'client' });
});

test('cache-full consistency across join checks, fixes, task-tight and diagram parts', () => {
  // #em=2048&d=500&sk=10&ca=1&p=32: typical shuffle partition (192 MB) exceeds cache.taskShareMb (131 MB), so never claim a join is safe.
  const skewed = checkOf({ executorMemMb: 2048, dataGb: 500, skew: 10, cacheData: true, maxPartitionMb: 32 }, 'shuffle-memory');
  assert.ok(skewed);
  assert.doesNotMatch(skewed.text, /join is safe/);
  assert.match(skewed.text, /a typical partition is still too large for a task/);

  // #em=2048&d=500&ca=1: task-memory fix accounts for the full cache (32 MB -> 96 MB <= 131 MB) and clears task-memory.
  const smallHeap = { executorMemMb: 2048, dataGb: 500, cacheData: true };
  const smallTaskMem = checkOf(smallHeap, 'task-memory');
  assert.equal(smallTaskMem?.fix?.patch.maxPartitionMb, 32);
  const afterSmall = explain({ ...smallHeap, ...smallTaskMem?.fix?.patch });
  assert.equal(afterSmall.checks.some((c) => c.id === 'task-memory'), false);
  assert.ok((afterSmall.result.workload?.taskNeedMb ?? Infinity) <= (afterSmall.result.workload?.cache?.taskShareMb ?? 0));

  // #d=500&ca=1&p=600: task-memory fix targets cache.taskShareMb (256 MB -> 768 MB <= 815 MB) so it clears both checks.
  const bigSplit = { dataGb: 500, cacheData: true, maxPartitionMb: 600 };
  const bigTaskMem = checkOf(bigSplit, 'task-memory');
  assert.equal(bigTaskMem?.fix?.patch.maxPartitionMb, 256);
  const afterBig = explain({ ...bigSplit, ...bigTaskMem?.fix?.patch });
  assert.equal(afterBig.checks.some((c) => c.id === 'task-memory' || c.id === 'cache-squeezes-tasks'), false);

  // #d=500&ca=1&p=200: task-tight reports cache.guaranteedMb (408 MB) and cache.taskShareMb (815 MB).
  const tight = checkOf({ dataGb: 500, cacheData: true, maxPartitionMb: 200 }, 'task-tight');
  assert.ok(tight);
  assert.match(tight.text, /408 MB/);
  assert.match(tight.text, /815 MB/);

  // #d=500&ca=1&p=300: tasks part does not say "which fits" when 900 MB exceeds the 815 MB cache-full share.
  const tasksPart = partOf({ dataGb: 500, cacheData: true, maxPartitionMb: 300 }, 'tasks');
  assert.ok(tasksPart);
  assert.doesNotMatch(tasksPart.text, /which fits/);
  assert.match(tasksPart.text, /is more than that share/);

  // Off-heap part notes that task and cache fit checks count on-heap memory only.
  assert.match(partOf({ offHeapMb: 2048 }, 'offheap')?.text ?? '', /on-heap execution and storage memory only/);
});

test('heap-over-32g fix never jumps a manual heap higher when automatic sizing stays over 32 GB', () => {
  // #nc=8&nm=256&em=40960: automatic heap at 2 cores/executor would be 43.6 GB (4 cores = 86.4 GB), so the fix must reduce executorCores too.
  const base = { nodeCores: 8, nodeMemGb: 256, executorMemMb: 40960 };
  const over = checkOf(base, 'heap-over-32g');
  assert.ok(over?.fix?.patch);
  assert.equal(over.fix.patch.executorCores, 1);
  assert.equal(over.fix.patch.executorMemMb, null);
  const fixed = explain({ ...base, ...over.fix.patch });
  assert.ok((fixed.result.executor?.heapMb ?? Infinity) < 32768);
  assert.equal(fixed.checks.some((c) => c.id === 'heap-over-32g'), false);

  // When letting the tool pick memory DOES bring heap under 32 GB, keep that simpler fix.
  const simple = checkOf({ executorMemMb: 40960 }, 'heap-over-32g');
  assert.deepEqual(simple?.fix?.patch, { executorMemMb: null });

  // When even 1 core per executor stays over 32 GB, omit the fix instead of offering a broken one.
  const huge = checkOf({ nodeCores: 4, nodeMemGb: 256, executorMemMb: 40960 }, 'heap-over-32g');
  assert.equal(huge?.fix, undefined);
});

test('Google Cloud single worker note and minExecutors citation', () => {
  const single = checkOf({ ...GCP_DEFAULTS, workers: 1 }, 'gcp-single-worker');
  assert.ok(single);
  assert.equal(single.level, 'info');
  assert.deepEqual(single.fix?.patch, { workers: 2 });
  assert.ok(single.sources.includes('asGroupBoundsApi'));
  assert.equal(PART_FOR_CHECK['gcp-single-worker'], 'cluster');
  assert.equal(checkOf({ ...GCP_DEFAULTS, workers: 2 }, 'gcp-single-worker'), undefined);
  assert.equal(checkOf({ workers: 1 }, 'gcp-single-worker'), undefined);

  // minExecutors reason does not claim an uncited 60-second idle timeout.
  const minExec = settingOf({ dynamicAllocation: true, minExecutors: 2 }, 'spark.dynamicAllocation.minExecutors');
  assert.ok(minExec);
  assert.doesNotMatch(minExec.why, /60 seconds/);
  assert.ok(minExec.sources.includes('dynamicAllocation'));
});
