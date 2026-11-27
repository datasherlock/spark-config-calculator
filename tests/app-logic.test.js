// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INPUTS, calculate } from '../js/engine.js';
import { buildChecks, buildSettings } from '../js/explain.js';
import { calculatorAdvice, pickCalculator } from '../js/advice.js';
import {
  buildCommands,
  clusterSettings,
  dataproc,
  dataprocCluster,
  sparkDefaults,
  sparkSubmit,
  yarnClusterXml,
} from '../js/export.js';
import {
  FIELDS,
  GROUPS,
  INPUTS_FOR_PART,
  coerce,
  displayValue,
  fieldFor,
  inputsForSetting,
  sanitize,
  switchPlatform,
} from '../js/fields.js';
import { TERMS, TERM_FOR_PART, splitTerms, termFor } from '../js/glossary.js';
import { PART_FOR_CHECK, PART_FOR_SETTING, PART_IDS, describePart, nodeLoads } from '../js/parts.js';
import { SOURCES } from '../js/sources.js';
import { History, MERGE_WINDOW_MS, decodeInputs, encodeInputs, nextScenarioName, parseScenarios } from '../js/store.js';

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

test('every reason points at a source that exists, and every setting has one', () => {
  const known = new Set(Object.keys(SOURCES));
  for (const patch of VARIANTS) {
    const { settings, checks } = explain(patch);
    for (const setting of settings) {
      assert.ok(setting.sources.length > 0, `${setting.key} has a source`);
      assert.ok(setting.why.length > 20, `${setting.key} has a reason`);
      for (const id of setting.sources) assert.ok(known.has(id), `${setting.key}: ${id}`);
    }
    for (const check of checks) {
      for (const id of check.sources) assert.ok(known.has(id), `${check.id}: ${id}`);
      assert.ok(!/undefined|NaN/.test(check.title + check.text), `${check.id} text`);
    }
    for (const setting of settings) {
      assert.ok(!/undefined|NaN/.test(setting.value + setting.why), `${setting.key} text`);
    }
  }
  for (const field of FIELDS) {
    for (const id of field.sources) assert.ok(known.has(id), `${field.key}: ${id}`);
  }
});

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
  assert.deepEqual(checks, []);
});

test('dynamic allocation swaps the fixed count for a ceiling', () => {
  const { settings } = explain({ dynamicAllocation: true });
  const keys = settings.map((setting) => setting.key);
  assert.ok(keys.includes('spark.dynamicAllocation.enabled'));
  assert.ok(keys.includes('spark.dynamicAllocation.maxExecutors'));
  assert.ok(!keys.includes('spark.executor.instances'));
});

test('checks: large heaps, Python on YARN, over-asking, task memory', () => {
  const big = explain({ nodeCores: 16, nodeMemGb: 256 }).checks.find((check) => check.id === 'heap-over-32g');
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

test('spark-submit command is valid shell', () => {
  const { result, settings } = explain({ deployMode: 'cluster', driverMemMb: 4096 });
  const command = sparkSubmit(result.inputs, settings, false);
  const lines = command.split('\n');
  assert.equal(lines[0], 'spark-submit \\');
  for (const line of lines.slice(0, -1)) assert.match(line, / \\$/, 'continuation has nothing after the backslash');
  assert.ok(command.includes('--master yarn'));
  assert.ok(command.includes('--deploy-mode cluster'));
  assert.ok(command.includes('--driver-memory 4g'));
  assert.ok(command.includes('--conf spark.executor.memory='));
  assert.ok(command.includes('--class <main-class>'));
  assert.ok(!command.includes('----'));
  assert.ok(!command.includes('spark.submit.deployMode'));
  // Defaults are left out unless asked for.
  assert.ok(!command.includes('memoryOverheadFactor'));
  assert.ok(sparkSubmit(result.inputs, settings, true).includes('spark.executor.memoryOverheadFactor=0.1'));
});

test('Python and Kubernetes variants of the commands', () => {
  const python = explain({ language: 'python' });
  const submit = sparkSubmit(python.result.inputs, python.settings, false);
  assert.ok(!submit.includes('--class'));
  assert.ok(submit.endsWith('<app.py> [arguments]'));
  assert.ok(dataproc(python.result.inputs, python.settings, false).startsWith('gcloud dataproc jobs submit pyspark <app.py>'));

  const k8s = explain({ manager: 'k8s' });
  assert.ok(sparkSubmit(k8s.result.inputs, k8s.settings, false).includes('--master k8s://'));
  assert.deepEqual(
    buildCommands(k8s.result.inputs, k8s.settings, false).map((command) => command.id),
    ['submit', 'defaults'],
  );
});

test('Dataproc properties are one argument with no spaces', () => {
  const { result, settings } = explain();
  const command = dataproc(result.inputs, settings, false);
  const properties = command.split('\n').find((line) => line.includes('--properties='));
  assert.ok(properties);
  const value = properties.trim().replace(/ \\$/, '');
  assert.match(value, /^--properties='[^' ]+'$/);
  assert.ok(value.includes('spark.executor.memory=11171m,'));
});

test('spark-defaults.conf lists one setting per line', () => {
  const { settings } = explain();
  const text = sparkDefaults(settings, true);
  assert.equal(text.split('\n').length, settings.length);
  assert.match(text, /^spark\.executor\.cores\s+4$/m);
});

test('field descriptions are complete and consistent', () => {
  const codes = new Set(FIELDS.map((field) => field.code));
  assert.equal(codes.size, FIELDS.length, 'share-link names are unique');
  const keys = FIELDS.map((field) => field.key).sort();
  assert.deepEqual(keys, Object.keys(DEFAULT_INPUTS).sort(), 'every input has a field');
  const grouped = GROUPS.flatMap((group) => [...group.fields, ...group.more]).sort();
  assert.deepEqual(grouped, keys, 'every field is in exactly one group');
  for (const field of FIELDS) {
    assert.notEqual(coerce(field, DEFAULT_INPUTS[field.key]), undefined, `${field.key} default is legal`);
  }
});

test('sanitize clamps, coerces and drops what it does not know', () => {
  const clean = sanitize({ workers: '0', nodeCores: 'abc', manager: 'mesos', executorCores: '', bogus: 1, kryo: '0' });
  assert.equal(clean.workers, 1);
  assert.equal(clean.nodeCores, DEFAULT_INPUTS.nodeCores);
  assert.equal(clean.manager, 'yarn');
  assert.equal(clean.executorCores, null);
  assert.equal(clean.kryo, false);
  assert.equal('bogus' in clean, false);
  assert.equal(sanitize({ workers: 12.7 }).workers, 13);
  assert.equal(sanitize({ tasksPerCore: '3' }).tasksPerCore, 3);
  assert.equal(sanitize({ executorMemMb: 5000.4 }).executorMemMb, 5000);
});

test('values are shown with their units', () => {
  assert.equal(displayValue(fieldFor('executorMemMb'), inputsWith({ executorMemMb: 4096 })), '4 GB');
  assert.equal(displayValue(fieldFor('executorMemMb'), inputsWith()), 'Auto');
  assert.equal(displayValue(fieldFor('manager'), inputsWith({ manager: 'k8s' })), 'Kubernetes');
  assert.equal(displayValue(fieldFor('kryo'), inputsWith()), 'On');
});

test('share links round-trip and stay short', () => {
  assert.equal(encodeInputs(inputsWith()), '');
  const custom = inputsWith({
    manager: 'k8s',
    workers: 25,
    executorCores: 3,
    executorMemMb: 6144,
    dynamicAllocation: true,
    language: 'python',
    overheadFactor: 0.25,
    dataGb: 750.5,
    kryo: false,
  });
  const text = encodeInputs(custom);
  assert.deepEqual(decodeInputs(text), custom);
  assert.deepEqual(decodeInputs(`#${text}`), custom);
  assert.deepEqual(decodeInputs('w=999999999&m=nope&zz=1'), inputsWith({ workers: 10000 }));
});

test('undo and redo walk back and forward through changes', () => {
  const history = new History(inputsWith());
  assert.equal(history.canUndo, false);
  assert.equal(history.push(inputsWith(), 'no change'), false);

  history.push(inputsWith({ workers: 12 }), 'Worker nodes: 10 to 12', 'workers', 1000);
  history.push(inputsWith({ workers: 12, nodeCores: 32 }), 'Cores per node: 16 to 32', 'nodeCores', 5000);
  assert.equal(history.undoLabel, 'Cores per node: 16 to 32');

  assert.equal(history.undo(), 'Cores per node: 16 to 32');
  assert.equal(history.inputs.nodeCores, 16);
  assert.equal(history.inputs.workers, 12);
  assert.equal(history.redoLabel, 'Cores per node: 16 to 32');
  assert.equal(history.undo(), 'Worker nodes: 10 to 12');
  assert.equal(history.inputs.workers, 10);
  assert.equal(history.undo(), null);

  assert.equal(history.redo(), 'Worker nodes: 10 to 12');
  assert.equal(history.redo(), 'Cores per node: 16 to 32');
  assert.equal(history.inputs.nodeCores, 32);
  assert.equal(history.redo(), null);

  history.undo();
  history.push(inputsWith({ workers: 12, nodeMemGb: 128 }), 'Memory per node', 'nodeMemGb', 9000);
  assert.equal(history.canRedo, false, 'a new change clears redo');
});

test('quick edits to one field are a single undo step', () => {
  const history = new History(inputsWith());
  history.push(inputsWith({ workers: 1 }), 'a', 'workers', 1000);
  history.push(inputsWith({ workers: 12 }), 'b', 'workers', 1000 + MERGE_WINDOW_MS - 1);
  history.push(inputsWith({ workers: 120 }), 'c', 'workers', 1000 + 2 * MERGE_WINDOW_MS - 2);
  assert.equal(history.past.length, 1);
  history.undo();
  assert.equal(history.inputs.workers, 10);

  // After the window, the same field starts a new step.
  history.push(inputsWith({ workers: 20 }), 'd', 'workers', 10000);
  history.push(inputsWith({ workers: 30 }), 'e', 'workers', 10000 + MERGE_WINDOW_MS + 1);
  assert.equal(history.past.length, 2);

  // Typing a value and then typing the old one back leaves no step behind.
  const typing = new History(inputsWith());
  typing.push(inputsWith({ workers: 1 }), 'a', 'workers', 1000);
  typing.push(inputsWith({ workers: 10 }), 'b', 'workers', 1100);
  assert.equal(typing.canUndo, false);
});

test('an edit right after undo does not merge into the restored state', () => {
  const history = new History(inputsWith());
  history.push(inputsWith({ workers: 11 }), 'a', 'workers', 1000);
  history.push(inputsWith({ workers: 11, nodeCores: 8 }), 'b', 'nodeCores', 1100);
  history.undo();
  history.push(inputsWith({ workers: 12 }), 'c', 'workers', 1200);
  assert.equal(history.past.length, 2);
});

test('scenario names and saved scenarios', () => {
  assert.equal(nextScenarioName([]), 'A');
  const inputs = inputsWith();
  assert.equal(nextScenarioName([{ id: '1', name: 'A', inputs }, { id: '2', name: 'C', inputs }]), 'B');
  assert.deepEqual(parseScenarios(null), []);
  assert.deepEqual(parseScenarios('{broken'), []);
  assert.deepEqual(parseScenarios('{"a":1}'), []);
  const saved = parseScenarios(JSON.stringify([{ id: 'x', name: 'Night batch', inputs: { workers: 50, junk: true } }, 7]));
  assert.equal(saved.length, 1);
  assert.equal(saved[0]?.inputs.workers, 50);
  assert.equal(saved[0]?.inputs.nodeCores, 16);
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

test('checks, settings and inputs point at parts that exist', () => {
  const parts = new Set(PART_IDS);
  for (const patch of VARIANTS) {
    const { settings, checks } = explain(patch);
    for (const check of checks) {
      if (check.level === 'error') continue;
      assert.ok(parts.has(PART_FOR_CHECK[check.id] ?? /** @type {never} */ ('')), `check ${check.id}`);
    }
    for (const setting of settings) {
      if (setting.key === 'spark.serializer') continue;
      assert.ok(parts.has(PART_FOR_SETTING[setting.key] ?? /** @type {never} */ ('')), `setting ${setting.key}`);
    }
  }
  for (const field of FIELDS) {
    if (field.part) assert.ok(parts.has(field.part), `field ${field.key}`);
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

test('Google Cloud: platform defaults and what must be said out loud', () => {
  const scaled = explain({ manager: 'gcp', dynamicAllocation: true, tasksPerCore: 3 });
  const byKey = Object.fromEntries(scaled.settings.map((setting) => [setting.key, setting]));
  assert.equal(byKey['spark.dynamicAllocation.enabled']?.value, 'true');
  assert.equal(byKey['spark.dynamicAllocation.enabled']?.isDefault, true);
  assert.equal(byKey['spark.dynamicAllocation.enabled']?.defaultNote, 'Platform default');
  assert.equal(byKey['spark.dynamicAllocation.maxExecutors']?.value, '39');
  assert.equal(byKey['spark.dynamicAllocation.shuffleTracking.enabled'], undefined);
  assert.equal(byKey['spark.sql.shuffle.partitions']?.value, '468');
  assert.equal(scaled.result.executor?.heapMb, 11171, 'the sizing is the same YARN maths');

  // A fixed executor count only holds if dynamic allocation is switched off explicitly.
  const fixed = explain({ manager: 'gcp' });
  const keys = fixed.settings.map((setting) => setting.key);
  assert.equal(fixed.settings.find((setting) => setting.key === 'spark.dynamicAllocation.enabled')?.value, 'false');
  assert.ok(keys.indexOf('spark.dynamicAllocation.enabled') < keys.indexOf('spark.executor.instances'));
  assert.ok(sparkSubmit(fixed.result.inputs, fixed.settings, false).includes('spark.dynamicAllocation.enabled=false'));

  // 1000 shuffle partitions is the platform default, not 200.
  const thousand = explain({ manager: 'gcp', workers: 13, nodeCores: 8, nodeMemGb: 32, tasksPerCore: 1, dataGb: 62.5 });
  const shuffle = thousand.settings.find((setting) => setting.key === 'spark.sql.shuffle.partitions');
  assert.equal(shuffle?.value, '1000');
  assert.equal(shuffle?.isDefault, true);
  assert.equal(explain({ dataGb: 62.5, tasksPerCore: 1 }).settings.find((s) => s.key === 'spark.sql.shuffle.partitions')?.isDefault, false);

  assert.deepEqual(
    buildCommands(fixed.result.inputs, fixed.settings, false).map((command) => command.label),
    ['spark-submit', 'spark-defaults.conf', 'gcloud: job'],
  );
  assert.deepEqual(
    buildCommands(inputsWith(), explain().settings, false).map((command) => command.id),
    ['submit', 'defaults'],
  );
});

test('switching platform moves only the inputs that still have the old default', () => {
  assert.deepEqual(switchPlatform(inputsWith(), 'gcp'), {
    manager: 'gcp',
    dynamicAllocation: true,
    tasksPerCore: 3,
    calculator: 'dominant',
  });
  assert.deepEqual(switchPlatform(inputsWith({ tasksPerCore: 4, calculator: 'dominant' }), 'gcp'), {
    manager: 'gcp',
    dynamicAllocation: true,
  });
  const onGcp = inputsWith({ manager: 'gcp', dynamicAllocation: true, tasksPerCore: 3, calculator: 'dominant' });
  assert.deepEqual(switchPlatform(onGcp, 'k8s'), {
    manager: 'k8s',
    dynamicAllocation: false,
    tasksPerCore: 2,
    calculator: 'default',
  });
  // An older image that counts memory only: the user's choice survives the switch.
  assert.equal('calculator' in switchPlatform(inputsWith({ manager: 'gcp', calculator: 'default' }), 'yarn'), false);
  assert.deepEqual(switchPlatform(inputsWith({ manager: 'gcp', dynamicAllocation: false, tasksPerCore: 3 }), 'yarn'), {
    manager: 'yarn',
    tasksPerCore: 2,
  });
  assert.deepEqual(switchPlatform(inputsWith(), 'k8s'), { manager: 'k8s', dynamicAllocation: false, tasksPerCore: 2 });
});

test('workload fit: skew, caching and rounds of tasks raise the right checks', () => {
  const even = explain({ dataGb: 500 });
  assert.deepEqual(even.checks, []);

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
  assert.deepEqual(flagged?.fix?.patch, { calculator: 'dominant' });
  assert.match(flagged?.text ?? '', /capacity-scheduler\.xml/);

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

test('every part of the picture and every setting leads to the inputs that change it', () => {
  for (const id of PART_IDS) {
    assert.ok(Array.isArray(INPUTS_FOR_PART[id]), `${id} has a list`);
    for (const key of INPUTS_FOR_PART[id]) assert.ok(fieldFor(key), `${id}: ${key}`);
  }
  // The 25% that is kept from YARN is changed where it is explained.
  assert.deepEqual(INPUTS_FOR_PART.system, ['usableMemMb']);
  for (const patch of VARIANTS) {
    const inputs = inputsWith(patch);
    for (const setting of explain(patch).settings) {
      const keys = inputsForSetting(setting.key, inputs);
      assert.ok(keys.length > 0, `${setting.key} leads to an input`);
      for (const key of keys) assert.ok(fieldFor(key), `${setting.key}: ${key}`);
    }
  }
  assert.deepEqual(inputsForSetting('spark.executor.memory', inputsWith()), ['executorMemMb']);
  assert.deepEqual(inputsForSetting('spark.dynamicAllocation.maxExecutors', inputsWith({ dynamicAllocation: true })), ['executorCount']);
});

test('the commands cover the cluster side: what YARN counts and every value the plan relies on', () => {
  // Plain YARN, nothing entered: nothing is written out, every assumption is listed.
  const plain = explain();
  const xml = yarnClusterXml(plain.result, false);
  assert.ok(!xml.includes('<property>'));
  assert.match(xml, /yarn\.nodemanager\.resource\.memory-mb = 49152/);
  assert.match(xml, /yarn\.scheduler\.capacity\.resource-calculator = org\.apache\.hadoop\.yarn\.util\.resource\.DefaultResourceCalculator/);
  assert.match(xml, /This workload suits "memory and cores"/);
  const full = yarnClusterXml(plain.result, true);
  assert.equal(full.match(/<property>/g)?.length, 6);
  assert.match(full, /<!-- capacity-scheduler\.xml -->\n<property>\n {2}<name>yarn\.scheduler\.capacity\.resource-calculator<\/name>/);

  // Entered values are written out.
  const entered = explain({ calculator: 'dominant', usableMemMb: 56000, maxAllocVcores: 8 });
  const some = yarnClusterXml(entered.result, false);
  assert.equal(some.match(/<property>/g)?.length, 3);
  assert.match(some, /<value>org\.apache\.hadoop\.yarn\.util\.resource\.DominantResourceCalculator<\/value>/);
  assert.match(some, /<value>56000<\/value>/);
  assert.ok(!some.includes('This workload suits'));

  // Google Cloud: one cluster command, properties with their file prefix, one argument with no spaces.
  const cloud = explain({ manager: 'gcp', calculator: 'default', usableMemMb: 26000, workers: 12, nodeCores: 8, nodeMemGb: 32 });
  const create = dataprocCluster(cloud.result, false);
  const command = create.split('\n').filter((line) => !line.startsWith('#'));
  assert.equal(command[0], 'gcloud dataproc clusters create <cluster> \\');
  assert.ok(create.includes('--num-workers=12'));
  assert.ok(create.includes('# Workers: 8 vCPUs and 32 GB each.'));
  const properties = command.find((line) => line.includes('--properties='));
  assert.match(properties ?? '', /^ {2}--properties='yarn:yarn\.nodemanager\.resource\.memory-mb=26000,capacity-scheduler:yarn\.scheduler\.capacity\.resource-calculator=org\.apache\.hadoop\.yarn\.util\.resource\.DefaultResourceCalculator'$/);
  // The platform's own default is not forced unless asked for.
  const byDefault = explain({ manager: 'gcp', calculator: 'dominant' });
  assert.ok(!dataprocCluster(byDefault.result, false).includes('--properties'));
  assert.ok(dataprocCluster(byDefault.result, true).includes('DominantResourceCalculator'));

  assert.deepEqual(buildCommands(plain.result.inputs, plain.settings, false, plain.result).map((c) => c.id), ['submit', 'defaults', 'cluster']);
  assert.deepEqual(buildCommands(cloud.result.inputs, cloud.settings, false, cloud.result).map((c) => c.label), [
    'spark-submit',
    'spark-defaults.conf',
    'gcloud: job',
    'gcloud: cluster',
  ]);
  const k8s = explain({ manager: 'k8s' });
  assert.equal(clusterSettings(k8s.result).length, 0);
  assert.equal(buildCommands(k8s.result.inputs, k8s.settings, false, k8s.result).some((c) => c.id === 'cluster'), false);
});

test('dynamic allocation: a ceiling, a floor, and what the platform already does', () => {
  const keys = (/** @type {Partial<Inputs>} */ patch) => Object.fromEntries(explain(patch).settings.map((s) => [s.key, s]));
  const scaled = keys({ dynamicAllocation: true, minExecutors: 4 });
  assert.equal(scaled['spark.dynamicAllocation.minExecutors']?.value, '4');
  assert.equal(scaled['spark.dynamicAllocation.minExecutors']?.isDefault, false);
  assert.equal(scaled['spark.dynamicAllocation.maxExecutors']?.value, '39');
  assert.equal(keys({ dynamicAllocation: true })['spark.dynamicAllocation.minExecutors']?.isDefault, true);
  assert.equal(keys({ dynamicAllocation: true, minExecutors: 500 })['spark.dynamicAllocation.minExecutors']?.value, '39');
  assert.equal(keys({ minExecutors: 4 })['spark.dynamicAllocation.minExecutors'], undefined, 'no floor without scaling');
  const run = explain({ dynamicAllocation: true, minExecutors: 4 });
  const submit = sparkSubmit(run.result.inputs, run.settings, false);
  assert.ok(submit.includes('--conf spark.dynamicAllocation.enabled=true'));
  assert.ok(submit.includes('--conf spark.dynamicAllocation.minExecutors=4'));
  assert.ok(submit.includes('--conf spark.dynamicAllocation.maxExecutors=39'));
});
