// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INPUTS, calculate } from '../js/engine.js';
import { diffInputRows } from '../js/compare.js';
import { buildChecks, buildSettings } from '../js/explain.js';
import {
  CLUSTER_HEADER,
  ORIGIN_NOTES,
  PLACEHOLDER_NOTE,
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
  PLATFORM_DEFAULTS,
  coerce,
  displayValue,
  fieldFor,
  inputsForPart,
  inputsForSetting,
  resolveText,
  sanitize,
  switchPlatform,
} from '../js/fields.js';
import { PART_FOR_CHECK, PART_FOR_SETTING, PART_IDS } from '../js/parts.js';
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
  assert.ok(command.includes('--class MAIN_CLASS'));
  assert.ok(command.endsWith('  APP_JAR APP_ARGS'));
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
  assert.ok(submit.endsWith('  APP_PY APP_ARGS'));
  assert.ok(dataproc(python.result.inputs, python.settings, false).startsWith('gcloud dataproc jobs submit pyspark APP_PY \\\n'));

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
  assert.equal(command[0], 'gcloud dataproc clusters create CLUSTER_NAME \\');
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

/** The inputs a fresh page has after picking a platform. */
const freshOn = (/** @type {Inputs['manager']} */ manager, /** @type {Partial<Inputs>} */ patch = {}) =>
  inputsWith({ manager, ...PLATFORM_DEFAULTS[manager], ...patch });

/** Lines of a command that the shell runs, without the comment lines above them. */
const shellLines = (/** @type {string} */ code) => code.split('\n').filter((line) => !line.startsWith('#'));

test('share links follow the platform: a link that only names it opens its defaults', () => {
  // The same screen as clicking Google Cloud on a fresh page.
  const clicked = sanitize({ ...inputsWith(), ...switchPlatform(inputsWith(), 'gcp') });
  assert.deepEqual(decodeInputs('#m=gcp'), clicked);
  assert.equal(clicked.dynamicAllocation, true);
  assert.equal(clicked.calculator, 'dominant');
  assert.equal(clicked.tasksPerCore, 3);
  assert.equal(encodeInputs(clicked), 'm=gcp');

  // A stated value wins over the platform default, also when it equals the YARN default.
  assert.deepEqual(decodeInputs('#m=gcp&da=0'), freshOn('gcp', { dynamicAllocation: false }));
  assert.deepEqual(decodeInputs('m=gcp&t=2&rc=default'), freshOn('gcp', { tasksPerCore: 2, calculator: 'default' }));
  assert.equal(encodeInputs(inputsWith({ manager: 'gcp' })), 'm=gcp&rc=default&da=0&t=2');

  // A link made before this change spelled the three values out. It opens the same.
  assert.deepEqual(decodeInputs('#m=gcp&rc=dominant&da=1&t=3'), decodeInputs('#m=gcp'));
  // YARN and Kubernetes links mean what they always meant.
  assert.deepEqual(decodeInputs('#da=1&t=3&rc=dominant'), inputsWith({ dynamicAllocation: true, tasksPerCore: 3, calculator: 'dominant' }));
  assert.deepEqual(decodeInputs('#m=k8s'), inputsWith({ manager: 'k8s' }));
  assert.deepEqual(decodeInputs('#m=k8s&da=1'), inputsWith({ manager: 'k8s', dynamicAllocation: true }));
  // A value that cannot be read counts as not stated.
  assert.deepEqual(decodeInputs('#m=gcp&da=maybe&t=9'), freshOn('gcp'));
  assert.deepEqual(decodeInputs('#m=nope&da=1'), inputsWith({ dynamicAllocation: true }));
});

test('share links round-trip on every platform with each platform default flipped', () => {
  for (const manager of /** @type {const} */ (['yarn', 'gcp', 'k8s'])) {
    for (const dynamicAllocation of [true, false]) {
      for (const tasksPerCore of [1, 2, 3, 4]) {
        for (const calculator of /** @type {const} */ (['default', 'dominant'])) {
          const inputs = inputsWith({ manager, dynamicAllocation, tasksPerCore, calculator, workers: 7, dataGb: 500 });
          const link = encodeInputs(inputs);
          assert.deepEqual(decodeInputs(link), inputs, link);
        }
      }
    }
    assert.equal(encodeInputs(freshOn(manager)), manager === 'yarn' ? '' : `m=${manager}`);
  }
  for (const patch of VARIANTS) {
    const inputs = sanitize(inputsWith(patch));
    assert.deepEqual(decodeInputs(encodeInputs(inputs)), inputs, JSON.stringify(patch));
  }
});

test('commands paste safely: no angle or square brackets, nothing the shell would act on', () => {
  for (const patch of [...VARIANTS, { manager: /** @type {const} */ ('k8s'), deployMode: /** @type {const} */ ('cluster') }]) {
    for (const language of /** @type {const} */ (['jvm', 'python'])) {
      for (const sharedCluster of [false, true]) {
        const { result, settings } = explain({ ...patch, language, sharedCluster });
        if (!settings.length) continue;
        for (const includeDefaults of [false, true]) {
          for (const clusterAssumed of [false, true]) {
            for (const command of buildCommands(result.inputs, settings, includeDefaults, result, { clusterAssumed })) {
              if (command.label === 'Cluster settings') continue; // XML, not a shell command
              const where = `${command.id} for ${JSON.stringify(patch)}`;
              assert.ok(!/[<>[\]]/.test(command.code), where);
              for (const line of shellLines(command.code)) {
                assert.match(line, /^[A-Za-z0-9 _.:/=,'\\-]+$/, `${where}: ${line}`);
                assert.equal((line.match(/'/g) ?? []).length % 2, 0, `${where}: quotes are closed`);
              }
              if (command.id !== 'defaults') {
                const lines = shellLines(command.code);
                for (const line of lines.slice(0, -1)) assert.match(line, / \\$/, where);
                assert.doesNotMatch(lines[lines.length - 1] ?? '', /\\$/, where);
                assert.equal(command.note?.includes(PLACEHOLDER_NOTE), true, `${where} says what to replace`);
              }
            }
          }
        }
      }
    }
  }
});

test('Kubernetes cluster mode names the namespace, the service account and a file inside the image', () => {
  const extras = ['spark.kubernetes.namespace=NAMESPACE', 'spark.kubernetes.authenticate.driver.serviceAccountName=SERVICE_ACCOUNT', 'local:///'];
  const submit = (/** @type {Partial<Inputs>} */ patch) => {
    const { result, settings } = explain(patch);
    return sparkSubmit(result.inputs, settings, false);
  };
  const inCluster = submit({ manager: 'k8s', deployMode: 'cluster' });
  for (const extra of extras) assert.ok(inCluster.includes(extra), extra);
  assert.ok(inCluster.includes('--master k8s://https://API_SERVER:PORT \\\n'));
  assert.ok(inCluster.includes('--conf spark.kubernetes.container.image=IMAGE \\\n'));
  assert.ok(inCluster.endsWith('  --class MAIN_CLASS \\\n  local:///PATH_IN_IMAGE/APP_JAR APP_ARGS'));
  assert.ok(submit({ manager: 'k8s', deployMode: 'cluster', language: 'python' }).endsWith('  local:///PATH_IN_IMAGE/APP_PY APP_ARGS'));

  // Only there: not in client mode, and not on YARN in cluster mode.
  for (const patch of /** @type {Partial<Inputs>[]} */ ([{ manager: 'k8s' }, { deployMode: 'cluster' }, { manager: 'gcp', deployMode: 'cluster' }, {}])) {
    for (const extra of extras) assert.ok(!submit(patch).includes(extra), `${extra} for ${JSON.stringify(patch)}`);
  }
  assert.ok(submit({ manager: 'k8s' }).endsWith('  --class MAIN_CLASS \\\n  APP_JAR APP_ARGS'));
});

test('a shared YARN cluster gets a queue to fill in, and nothing else does', () => {
  const shared = explain({ sharedCluster: true });
  assert.ok(sparkSubmit(shared.result.inputs, shared.settings, false).includes('  --deploy-mode client \\\n  --queue QUEUE \\\n'));
  const cloud = explain({ manager: 'gcp', sharedCluster: true });
  assert.ok(sparkSubmit(cloud.result.inputs, cloud.settings, false).includes('--queue QUEUE'));
  const job = dataproc(cloud.result.inputs, cloud.settings, false);
  assert.match(job, /^ {2}--properties='[^' ]+,spark\.yarn\.queue=QUEUE' \\$/m);
  assert.equal(job.match(/QUEUE/g)?.length, 1);

  for (const patch of /** @type {Partial<Inputs>[]} */ ([{}, { manager: 'gcp' }, { manager: 'k8s' }, { manager: 'k8s', sharedCluster: true }])) {
    const { result, settings } = explain(patch);
    for (const command of buildCommands(result.inputs, settings, true, result, { clusterAssumed: true })) {
      assert.ok(!/queue/i.test(command.code), `${command.id} for ${JSON.stringify(patch)}`);
    }
  }
});

test('cluster settings: assumed values are written only on request, and each one is marked', () => {
  const entered = explain({ usableMemMb: 56000 });
  const cluster = (/** @type {ReturnType<typeof explain>} */ plan, /** @type {boolean} */ includeDefaults, /** @type {boolean} */ clusterAssumed) =>
    buildCommands(plan.result.inputs, plan.settings, includeDefaults, plan.result, { clusterAssumed }).find((c) => c.id === 'cluster')?.code ?? '';

  // Off, the default: only what was entered, with no marks, and the rest listed as comments.
  const off = cluster(entered, false, false);
  assert.ok(off.startsWith(`<!-- ${CLUSTER_HEADER} -->\n`));
  assert.equal(off.match(/<property>/g)?.length, 1);
  assert.ok(off.includes('  <value>56000</value>\n'));
  for (const mark of Object.values(ORIGIN_NOTES)) assert.ok(!off.includes(mark), mark);
  assert.match(off, /yarn\.scheduler\.maximum-allocation-mb = 56000/);
  assert.equal(buildCommands(entered.result.inputs, entered.settings, false, entered.result).find((c) => c.id === 'cluster')?.code, off, 'off when no options are given');

  // On: all six, each with one of three marks.
  const on = cluster(entered, false, true);
  assert.ok(on.startsWith(`<!-- ${CLUSTER_HEADER} -->\n`));
  assert.equal(on.match(/<property>/g)?.length, 6);
  const mark = (/** @type {string} */ key) =>
    on.match(new RegExp(`<name>${key.replace(/\./g, '\\.')}</name>\\n {2}<value>[^<]+</value> <!-- ([^>]+) -->\\n</property>`))?.[1];
  assert.equal(mark('yarn.nodemanager.resource.memory-mb'), 'you entered this');
  assert.equal(mark('yarn.nodemanager.resource.cpu-vcores'), 'ASSUMED by the tool, not read from your cluster');
  assert.equal(mark('yarn.scheduler.minimum-allocation-mb'), 'Hadoop default');
  assert.equal(mark('yarn.scheduler.maximum-allocation-mb'), 'ASSUMED by the tool, not read from your cluster');
  assert.equal(mark('yarn.scheduler.maximum-allocation-vcores'), 'ASSUMED by the tool, not read from your cluster');
  assert.equal(mark('yarn.scheduler.capacity.resource-calculator'), 'Hadoop default');
  const changed = cluster(explain({ minAllocMb: 512, calculator: 'dominant' }), false, true);
  assert.equal(changed.match(/you entered this/g)?.length, 2);
  assert.ok(!changed.includes('Hadoop default'));

  // "Include defaults" belongs to the job commands. It does not touch the cluster.
  for (const plan of [entered, explain(), explain(freshOn('gcp')), explain(freshOn('gcp', { maxAllocMb: 40000 }))]) {
    assert.equal(cluster(plan, true, false), cluster(plan, false, false));
    assert.equal(cluster(plan, true, true), cluster(plan, false, true));
    assert.notEqual(cluster(plan, false, true), cluster(plan, false, false));
  }
  // And the cluster box does not touch the job commands.
  const jobs = (/** @type {boolean} */ clusterAssumed) =>
    buildCommands(entered.result.inputs, entered.settings, false, entered.result, { clusterAssumed }).filter((c) => c.id !== 'cluster').map((c) => c.code);
  assert.deepEqual(jobs(true), jobs(false));
});

test('cluster settings say "as entered" only for a value that was entered', () => {
  // Hadoop's own way of counting, untouched: the platform default.
  const untouched = yarnClusterXml(explain().result, false);
  assert.match(untouched, /The plan was made for "memory only", the platform default\./);
  assert.ok(!untouched.includes('as entered'));
  // Changed by the user to something the workload does not suit.
  const chosen = yarnClusterXml(explain({ calculator: 'dominant', taskKind: 'io' }).result, false);
  assert.match(chosen, /The plan was made for "memory and cores", as entered\./);
  const cloud = dataprocCluster(explain(freshOn('gcp', { calculator: 'default' })).result, false);
  assert.match(cloud, /# This workload suits "memory and cores"\. The plan was made for "memory only", as entered\./);
  // A restart is advice for a cluster you run yourself, not a claim about a managed one.
  assert.match(untouched, /may need a ResourceManager restart\. Ask the administrator\./);
  assert.ok(!cloud.includes('restart'));
});

test('Google Cloud cluster command: image version always, guesses never unmarked', () => {
  const fresh = explain(freshOn('gcp'));
  const off = dataprocCluster(fresh.result, false);
  assert.ok(off.startsWith(`# ${CLUSTER_HEADER}\n`));
  assert.ok(off.includes("# IMAGE_VERSION: 2.2 or later. The plan relies on that image's defaults.\n"));
  assert.deepEqual(shellLines(off), [
    'gcloud dataproc clusters create CLUSTER_NAME \\',
    '  --region=REGION \\',
    '  --image-version=IMAGE_VERSION \\',
    '  --num-workers=10 \\',
    '  --worker-machine-type=MACHINE_TYPE',
  ]);
  // Nothing entered: no cluster property is set, with or without "Include defaults" on the job tab.
  const viaBox = buildCommands(fresh.result.inputs, fresh.settings, true, fresh.result).find((c) => c.id === 'cluster')?.code ?? '';
  assert.equal(viaBox, off);
  assert.ok(!off.includes('yarn:') && !off.includes('--properties'));

  const on = dataprocCluster(fresh.result, true);
  assert.ok(on.includes('--image-version=IMAGE_VERSION'));
  const comments = on.split('\n').filter((line) => line.startsWith('#'));
  const from = comments.indexOf('# ASSUMED by the tool, not read from your cluster. Check each one before you run this:');
  assert.ok(from > 0);
  assert.deepEqual(comments.slice(from + 1), [
    '#   yarn:yarn.nodemanager.resource.memory-mb=49152',
    '#   yarn:yarn.nodemanager.resource.cpu-vcores=16',
    '#   yarn:yarn.scheduler.minimum-allocation-mb=1024',
    '#   yarn:yarn.scheduler.maximum-allocation-mb=49152',
    '#   yarn:yarn.scheduler.maximum-allocation-vcores=16',
  ]);
  // Every property in the command is either named as assumed, entered, or the platform's own default.
  const written = (shellLines(on).find((line) => line.includes('--properties=')) ?? '').match(/[a-z-]+:[^,']+/g) ?? [];
  assert.equal(written.length, 6);
  const origins = Object.fromEntries(clusterSettings(fresh.result).map((item) => [`${item.prefix}:${item.key}=${item.value}`, item.origin]));
  for (const property of written) {
    assert.equal(comments.includes(`#   ${property}`), origins[property] === 'assumed', property);
  }
  assert.equal(origins['capacity-scheduler:yarn.scheduler.capacity.resource-calculator=org.apache.hadoop.yarn.util.resource.DominantResourceCalculator'], 'default');

  // An entered value is written without the box, and is not called assumed with it.
  const entered = explain(freshOn('gcp', { maxAllocMb: 40000 }));
  assert.ok(dataprocCluster(entered.result, false).includes("--properties='yarn:yarn.scheduler.maximum-allocation-mb=40000'"));
  assert.ok(!dataprocCluster(entered.result, true).includes('#   yarn:yarn.scheduler.maximum-allocation-mb'));
});

test('the form: Data comes second, and the labels say what they mean', () => {
  assert.deepEqual(GROUPS.map((group) => group.id), ['cluster', 'data', 'executors', 'application']);
  const label = (/** @type {keyof Inputs} */ key) => resolveText(fieldFor(key).label, inputsWith());
  assert.equal(label('expansion'), 'Size in memory compared with on disk');
  assert.equal(label('overheadFactor'), 'Non-heap overhead, share of heap');
  assert.equal(label('minOverheadMb'), 'Smallest non-heap overhead');
  assert.equal(label('skew'), 'Skew: largest partition after a join');
  const skew = fieldFor('skew');
  assert.ok(skew.type === 'choice');
  assert.deepEqual(skew.options.map((option) => option.label), ['none', '2×', '5×', '10×', '20×', '50×', '100×']);
  assert.deepEqual(decodeInputs('#d=500&sk=100'), inputsWith({ dataGb: 500, skew: 100 }));
  assert.equal(encodeInputs(inputsWith({ dataGb: 500, skew: 100 })), 'd=500&sk=100');
  assert.equal(sanitize({ skew: 3 }).skew, 1, 'a size that is not offered falls back to none');
  assert.equal(displayValue(skew, inputsWith({ skew: 1 })), 'none');
});

test('allocatable CPU takes two decimals on Kubernetes and stays whole on YARN', () => {
  const pods = decodeInputs('#m=k8s&uc=15.89');
  assert.equal(pods.usableCores, 15.89);
  assert.equal(encodeInputs(pods), 'm=k8s&uc=15.89');
  assert.equal(sanitize({ manager: 'k8s', usableCores: '15.894' }).usableCores, 15.89);
  assert.equal(sanitize({ manager: 'k8s', usableCores: 0.2 }).usableCores, 1);
  assert.equal(displayValue(fieldFor('usableCores'), pods), '15.89');
  for (const manager of /** @type {const} */ (['yarn', 'gcp'])) {
    assert.equal(sanitize({ manager, usableCores: 15.89 }).usableCores, 16);
    assert.equal(decodeInputs(`#m=${manager}&uc=15.2`).usableCores, 15);
  }
  // Order in the object does not matter: the platform is read after every value is in.
  assert.equal(sanitize({ usableCores: 15.89, manager: 'k8s' }).usableCores, 15.89);
  // Leaving Kubernetes with a decimal value gives YARN a whole number.
  assert.equal(sanitize({ ...pods, ...switchPlatform(pods, 'yarn') }).usableCores, 16);

  const field = fieldFor('usableCores');
  assert.match(resolveText(field.help, inputsWith({ manager: 'k8s' })), /^Copy allocatable CPU from kubectl describe node\./);
  assert.ok(!resolveText(field.help, inputsWith()).includes('kubectl'));
  assert.ok(field.sources.includes('k8sAllocatable') && field.sources.includes('k8sRequestCores'));
});

test('help text: which scheduler, what counting cores does, and what YARN offers when unset', () => {
  const help = (/** @type {keyof Inputs} */ key, /** @type {Partial<Inputs>} */ patch = {}) => resolveText(fieldFor(key).help, inputsWith(patch));
  const fair = 'YARN here means the Capacity Scheduler, Hadoop’s default. The Fair Scheduler rounds by its own increment setting and has no such choice.';
  assert.ok(help('calculator').includes(fair));
  assert.ok(help('calculator', { manager: 'gcp' }).includes(fair));
  assert.ok(fieldFor('calculator').sources.includes('yarnDefaultScheduler'));
  assert.ok(fieldFor('calculator').sources.includes('fairSchedulerIncrement'));

  const booked = 'Counting cores stops YARN from booking more cores on a node than the node offers. It does not reserve CPUs for a job; that takes cgroups.';
  assert.ok(help('sharedCluster').includes(booked));
  assert.ok(!help('sharedCluster').includes('keeps two jobs off the same cores'));

  const unset = 'YARN does not work this out from the node. It is whatever yarn.nodemanager.resource.memory-mb says, 8,192 MB if nobody set it. Read Total Resource for a node on the ResourceManager Nodes page.';
  assert.ok(help('usableMemMb').includes(unset));
  assert.ok(fieldFor('usableMemMb').sources.includes('yarnNodeMemoryUnset'));
  // A managed cluster sets the value itself, and Kubernetes has no such setting.
  assert.ok(!help('usableMemMb', { manager: 'gcp' }).includes('8,192'));
  assert.ok(!help('usableMemMb', { manager: 'k8s' }).includes('8,192'));

  // No em-dashes in anything a field says.
  for (const field of FIELDS) {
    for (const manager of /** @type {const} */ (['yarn', 'gcp', 'k8s'])) {
      const inputs = inputsWith({ manager });
      assert.ok(!/[\u2013\u2014]/.test(resolveText(field.label, inputs) + resolveText(field.help, inputs)), field.key);
    }
  }
});

test('the Application Master does not offer driver memory, the driver does', () => {
  // Client mode on YARN: the box on the worker is the Application Master.
  assert.deepEqual(inputsForPart('driver', inputsWith()), ['deployMode', 'driverCores']);
  assert.deepEqual(inputsForPart('driver', inputsWith({ manager: 'gcp' })), ['deployMode', 'driverCores']);
  // Cluster mode, or Kubernetes: it is the driver itself.
  assert.deepEqual(inputsForPart('driver', inputsWith({ deployMode: 'cluster' })), ['deployMode', 'driverMemMb', 'driverCores']);
  assert.deepEqual(inputsForPart('driver', inputsWith({ manager: 'k8s' })), ['deployMode', 'driverMemMb', 'driverCores']);
  // Driver cores is listed but only shows when the driver runs on a worker.
  assert.equal(fieldFor('driverCores').show?.(inputsWith()), false);
  for (const id of PART_IDS) {
    if (id !== 'driver') assert.deepEqual(inputsForPart(id, inputsWith()), INPUTS_FOR_PART[id]);
  }
});

test('Google Cloud cluster command notes single-node mode when workers is 1', () => {
  const single = dataprocCluster(calculate(inputsWith({ manager: 'gcp', workers: 1 })), false);
  assert.match(single, /at least 2 workers/);
  assert.match(single, /--single-node/);
  const two = dataprocCluster(calculate(inputsWith({ manager: 'gcp', workers: 2 })), false);
  assert.doesNotMatch(two, /--single-node/);
});

test('side-by-side compare hides fields that apply to no setup and marks inapplicable cells empty', () => {
  // Hidden stale data/YARN fields that apply to neither setup are skipped completely.
  const staleA = inputsWith({ manager: 'k8s', calculator: 'dominant', maxPartitionMb: 64 });
  const staleB = inputsWith({ manager: 'k8s', calculator: 'default', maxPartitionMb: 128 });
  assert.deepEqual(diffInputRows([staleA, staleB]), []);

  // Comparing default YARN vs default Kubernetes only reports the platform, not YARN-only defaults.
  const yarnVsK8s = diffInputRows([inputsWith(), inputsWith({ manager: 'k8s' })]);
  assert.deepEqual(yarnVsK8s.map((row) => row.label), ['Runs on']);

  // A non-default YARN setting shows up against Kubernetes with an empty cell on the K8s side.
  const customYarn = diffInputRows([inputsWith({ maxAllocMb: 16384 }), inputsWith({ manager: 'k8s' })]);
  const maxRow = customYarn.find((row) => row.label === 'Largest container YARN allows');
  assert.deepEqual(maxRow?.values, ['16384 MB', '']);
});
