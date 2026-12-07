// @ts-check
/**
 * Turns a calculation into things a person reads: the settings to apply, each with its reason
 * and sources, and the checks that flag risks. Pure.
 */
import { GCP, SPARK, AUTO_CORES_CAP, calculate, overheadFor } from './engine.js';
import { calculatorAdvice } from './advice.js';
import { int, jvmMemory, mbExact, percent, plural, size, trim } from './format.js';

/**
 * @typedef {import('./engine.js').Result} Result
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./sources.js').SourceId} SourceId
 *
 * @typedef {Object} Setting
 * @property {string} key       Spark property name
 * @property {string} value
 * @property {string} label     what it is, in plain words
 * @property {string} why       how the value was reached
 * @property {SourceId[]} sources
 * @property {boolean} isDefault  true when the value equals the default of Spark or of the platform
 * @property {string} [defaultNote]  whose default it is, when not Spark's
 * @property {string} [flag]    spark-submit flag to use instead of --conf
 *
 * @typedef {'error' | 'warn' | 'info'} Level
 * @typedef {'memory' | 'speed' | 'setup'} CheckKind
 *   memory: the job can run out of memory or be ended for memory; speed: it runs, slower or wastefully;
 *   setup: the cluster refuses the plan, or a fact about the cluster the tool cannot see
 * @typedef {Object} Check
 * @property {string} id
 * @property {Level} level
 * @property {CheckKind} kind
 * @property {string} title
 * @property {string} text
 * @property {SourceId[]} sources
 * @property {{ label: string, patch: Partial<Inputs> }} [fix]
 *
 * @typedef {Omit<Check, 'kind'>} RawCheck
 */

/** Checks about running out of memory, or being ended for memory. */
const MEMORY_CHECKS = new Set([
  'task-memory',
  'shuffle-memory',
  'cache-squeezes-tasks',
  'memory-fraction-raised',
  'overhead-low',
  'python-overhead',
  'node-memory-overcommitted',
]);
/** Checks about what the cluster accepts, or about cluster facts the tool was not told. Blockers are setup too. */
const SETUP_CHECKS = new Set([
  'too-many-executors',
  'k8s-all-cores',
  'yarn-limits-assumed',
  'shared-fixed-count',
  'shared-queue-limits',
  'calculator-advice',
  'ram-share',
  'cores-oversubscribed',
  'gcp-single-worker',
]);

/** The one sentence for a task that outgrows its share of the heap. */
const SPILL_OR_FAIL = 'It spills to disk, and it can fail with an out-of-memory error if the operation cannot spill.';

/**
 * @param {RawCheck} check
 * @returns {CheckKind}
 */
function kindOf(check) {
  if (check.level === 'error' || SETUP_CHECKS.has(check.id)) return 'setup';
  return MEMORY_CHECKS.has(check.id) ? 'memory' : 'speed';
}

/**
 * A count of cores that may be a fraction, as allocatable CPU on Kubernetes is: "15.89 cores".
 * @param {number} n
 */
export function coreCount(n) {
  return `${trim(n, 2)} ${n === 1 ? 'core' : 'cores'}`;
}

/**
 * A size small enough that the first decimal matters: "16.4 MB".
 * @param {number} mb
 */
function fineSize(mb) {
  return mb < 100 ? `${trim(mb, 1)} MB` : size(mb);
}

/**
 * @param {Result} result
 * @returns {Setting[]}
 */
export function buildSettings(result) {
  const { inputs, resolved: r, executor, layout, driver, parallelism, workload } = result;
  if (!executor || !layout || !parallelism) return [];
  /** @type {Setting[]} */
  const settings = [];
  const onYarn = r.onYarn;
  const onGcp = r.manager === 'gcp';
  const containerWord = onYarn ? 'container' : 'pod';

  // Cores per executor
  const idle = layout.idleCoresPerNode;
  const idleText = idle > 0 ? `leaves ${coreCount(idle)} idle` : 'leaves no core idle';
  const before = r.autoCoresBeforeHeapRule;
  settings.push({
    key: 'spark.executor.cores',
    value: String(r.executorCores),
    label: 'Cores per executor',
    why:
      inputs.executorCores == null
        ? `A node offers ${coreCount(r.usableCores)}. ${plural(r.executorCores, 'core')} per executor gives ${plural(layout.perNodeByCores, 'executor')} per node and ${idleText}. The Spark docs prescribe no number, so the tool takes the size from 2 to ${AUTO_CORES_CAP} that wastes the fewest cores.${
            before != null
              ? ` ${int(r.executorCores)}, not ${int(before)}, to keep the heap under 32 GB: below that the JVM stores each object reference in 4 bytes instead of 8, and no more cores sit idle.`
              : ''
          }`
        : `You chose this. A node offers ${coreCount(r.usableCores)}, so cores allow ${plural(layout.perNodeByCores, 'executor')} per node, which ${idleText}.`,
    sources:
      before != null && inputs.executorCores == null
        ? ['executorCoresDefault', 'executorCoresNoRule', 'compressedPointers']
        : ['executorCoresDefault', 'executorCoresNoRule'],
    isDefault: r.executorCores === 1,
  });

  // Executor memory
  const extras = [
    `${mbExact(executor.overheadMb)} non-heap`,
    ...(executor.offHeapMb ? [`${mbExact(executor.offHeapMb)} off-heap`] : []),
    ...(executor.pysparkMb ? [`${mbExact(executor.pysparkMb)} for Python`] : []),
  ].join(' + ');
  const stepNote = onYarn && r.stepMb > 1 ? `, rounded down to a multiple of ${int(r.stepMb)}` : '';
  const rounding =
    executor.containerMb > executor.requestMb
      ? ` YARN rounds the request of ${mbExact(executor.requestMb)} up to ${mbExact(executor.containerMb)}${
          executor.containerMb % r.stepMb !== 0 ? ', its largest container' : ''
        }.`
      : '';
  const seatName = driver?.kind === 'am' ? 'Application Master' : 'driver';
  const budgetText =
    layout.sizedForDriver && driver
      ? `The ${seatName} takes ${mbExact(driver.containerMb)} on one node. Each of the ${plural(layout.placed, 'executor')} gives up a little so the ${seatName}’s node holds as many as the others: (${int(r.usableMemMb)} − ${int(driver.containerMb)}) ÷ ${int(layout.perNode)}${stepNote ? `${stepNote},` : ''} is ${mbExact(executor.budgetMb)} per ${containerWord}.${
          layout.driverCoreCounted ? '' : ' YARN counts memory only here, so the Application Master’s core takes no seat.'
        }`
      : executor.cappedByMaxAlloc
        ? `Shared by ${plural(layout.perNode, 'executor')}, each ${containerWord} could use ${mbExact(Math.floor(r.usableMemMb / layout.perNode))}, but YARN allows no container above ${mbExact(r.maxAllocMb)}.`
        : `Shared by ${plural(layout.perNode, 'executor')}, each ${containerWord} may use ${mbExact(executor.budgetMb)}${stepNote}.`;
  settings.push({
    key: 'spark.executor.memory',
    value: jvmMemory(executor.heapMb),
    label: 'Memory per executor',
    why:
      inputs.executorMemMb == null
        ? `A node offers ${mbExact(r.usableMemMb)}. ${budgetText} The ${containerWord} holds the heap + ${extras}. ${mbExact(executor.heapMb)} is the largest heap that fits.${rounding}`
        : `You chose this. With ${extras} the request is ${mbExact(executor.requestMb)}.${rounding} A node offers ${mbExact(r.usableMemMb)}, so memory allows ${plural(layout.perNodeByMem, 'executor')} per node.`,
    sources: onYarn
      ? [
          'containerSum',
          'yarnMinAllocation',
          'yarnRoundUp',
          'yarnStepIsMinimum',
          ...(layout.sizedForDriver && !layout.driverCoreCounted ? /** @type {const} */ (['yarnMemoryOnlyFit']) : []),
        ]
      : ['containerSum'],
    isDefault: executor.heapMb === 1024,
  });

  // Overhead
  const factorShare = Math.trunc(r.overheadFactor * executor.heapMb);
  // Spark applies 0.40 to Python on Kubernetes only through the cluster-mode driver. Written out, it holds in client mode too.
  const pythonOnK8s = !onYarn && inputs.language === 'python';
  const writeK8sPythonFactor = pythonOnK8s && r.overheadFactor === r.defaultOverheadFactor;
  settings.push({
    key: 'spark.executor.memoryOverheadFactor',
    value: trim(r.overheadFactor, 2),
    label: 'Non-heap memory per executor',
    why: `${trim(r.overheadFactor * 100, 0)}% of the heap is ${mbExact(factorShare)}; the minimum is ${mbExact(r.minOverheadMb)}. Spark takes the larger: ${mbExact(executor.overheadMb)}. ${
      inputs.overheadFactor == null
        ? pythonOnK8s
          ? 'Spark applies 0.40 to Python only when the job is submitted in cluster mode. The tool writes it out so it holds in client mode too.'
          : `${trim(r.overheadFactor, 2)} is Spark's default for this setup.`
        : 'You chose this factor.'
    }`,
    sources: writeK8sPythonFactor
      ? ['overheadPurpose', 'overheadFactor', 'overheadFormula', 'k8sOverheadDriverStep', 'k8sOverheadExecutorStep']
      : ['overheadPurpose', 'overheadFactor', 'overheadFormula'],
    isDefault: r.overheadFactor === r.defaultOverheadFactor && !writeK8sPythonFactor,
  });
  if (r.minOverheadMb !== SPARK.minOverheadMb) {
    settings.push({
      key: 'spark.executor.minMemoryOverhead',
      value: jvmMemory(r.minOverheadMb),
      label: 'Smallest non-heap memory',
      why: 'You chose this. Spark uses 384 MB unless told otherwise. The setting exists since Spark 4.0.',
      sources: ['overheadMinimum'],
      isDefault: false,
    });
  }
  if (executor.offHeapMb > 0) {
    settings.push(
      {
        key: 'spark.memory.offHeap.enabled',
        value: 'true',
        label: 'Off-heap memory',
        why: 'You asked for off-heap memory. Spark only uses it when this switch is on.',
        sources: ['offHeap'],
        isDefault: false,
      },
      {
        key: 'spark.memory.offHeap.size',
        value: jvmMemory(executor.offHeapMb),
        label: 'Off-heap memory size',
        why: `You chose this. It is added to the ${containerWord} on top of the heap, so the heap above is already smaller to make room.`,
        sources: ['offHeap', 'containerSum'],
        isDefault: false,
      },
    );
  }
  if (executor.pysparkMb > 0) {
    settings.push({
      key: 'spark.executor.pyspark.memory',
      value: jvmMemory(executor.pysparkMb),
      label: 'Memory for Python workers',
      why: `You chose this. Python workers on one executor are capped at this size, and it is added to the ${containerWord}.`,
      sources: ['pysparkMemory'],
      isDefault: false,
    });
  }

  // Executor count
  const driverNote = driver
    ? ` The node that also holds the ${driver.kind === 'am' ? 'Application Master' : 'driver'} (${mbExact(driver.containerMb)}, ${plural(driver.cores, 'core')}) fits ${int(layout.onDriverNode)}.`
    : '';
  const countWhy =
    inputs.executorCount == null
      ? `${plural(layout.perNode, 'executor')} ${layout.perNode === 1 ? 'fits' : 'fit'} on a node and there ${r.workers === 1 ? 'is' : 'are'} ${plural(r.workers, 'node')}.${driverNote} That makes ${int(layout.maxExecutors)}.`
      : `You chose this. The cluster can hold ${int(layout.maxExecutors)}.`;
  if (inputs.dynamicAllocation) {
    settings.push(
      {
        key: 'spark.dynamicAllocation.enabled',
        value: 'true',
        label: 'Add and remove executors with load',
        why: 'You turned this on. Spark requests executors when tasks queue up and releases them when they sit idle.',
        sources: ['dynamicAllocation'],
        isDefault: false,
      },
      {
        key: 'spark.dynamicAllocation.maxExecutors',
        value: String(layout.executors),
        label: 'Most executors Spark may request',
        why: `${countWhy} Without a ceiling Spark may ask for more than the cluster holds.${
          onGcp
            ? ' If the cluster autoscales, enter its largest size as Worker nodes: Google’s guide sizes the partition counts for the largest cluster.'
            : ''
        }`,
        sources: onGcp ? ['dynamicAllocationMax', 'gcpAutoscaleLargest'] : ['dynamicAllocationMax'],
        isDefault: false,
      },
      {
        key: 'spark.dynamicAllocation.minExecutors',
        value: String(Math.min(inputs.minExecutors, layout.executors)),
        label: 'Executors kept when idle',
        why:
          inputs.minExecutors === 0
            ? onGcp
              ? 'Spark’s default. The platform starts a job with 2 executors on an autoscaling cluster and Spark adds more while tasks wait. It gives idle executors back when work slows down.'
              : 'Spark’s default. The job starts with no executors, asks for more while tasks wait, and gives idle executors back when work slows down.'
            : `You chose this. Spark starts the job with this many and never goes below it.${
                inputs.minExecutors > layout.executors ? ` It is held to the most Spark may request, ${int(layout.executors)}.` : ''
              }`,
        sources:
          onGcp && inputs.minExecutors === 0
            ? ['dynamicAllocationMin', 'dynamicAllocation', 'asSparkStartsAtTwo']
            : ['dynamicAllocationMin', 'dynamicAllocation'],
        isDefault: inputs.minExecutors === 0,
      },
      {
        key: 'spark.dynamicAllocation.shuffleTracking.enabled',
        value: 'true',
        label: 'Keep executors that hold shuffle data',
        why: 'Dynamic allocation needs one of four ways to keep shuffle files safe when executors go away. This is the simplest. Spark 4.3 already has it on; it is listed so the requirement is visible.',
        sources: ['shuffleTracking'],
        isDefault: true,
      },
    );
  } else {
    settings.push({
      key: 'spark.executor.instances',
      value: String(layout.executors),
      label: 'Executors',
      why: countWhy,
      sources: driver?.kind === 'am' ? ['executorInstances', 'amMemory', 'amOverhead'] : ['executorInstances'],
      isDefault: layout.executors === 2,
    });
  }

  if (onGcp) {
    // The platform turns dynamic allocation on, so "off" has to be said, and "on" is already the default.
    const enabled = settings.find((item) => item.key === 'spark.dynamicAllocation.enabled');
    if (enabled) {
      enabled.isDefault = true;
      enabled.defaultNote = 'Platform default';
      enabled.why = 'Managed Service for Apache Spark turns this on by default. Spark requests executors when tasks queue up and releases them when they sit idle.';
      enabled.sources = ['gcpDynamicAllocation', 'dynamicAllocation'];
    } else {
      settings.splice(
        settings.findIndex((item) => item.key === 'spark.executor.instances'),
        0,
        {
          key: 'spark.dynamicAllocation.enabled',
          value: 'false',
          label: 'Scale executors with load',
          why: 'Managed Service for Apache Spark turns this on by default. You chose a fixed number of executors, so it has to be switched off. Otherwise the count below is only where Spark starts.',
          sources: ['gcpDynamicAllocation', 'executorInstances'],
          isDefault: false,
        },
      );
    }
    const tracking = settings.findIndex((item) => item.key === 'spark.dynamicAllocation.shuffleTracking.enabled');
    if (tracking >= 0) settings.splice(tracking, 1);
  }

  // Driver
  settings.push({
    key: 'spark.submit.deployMode',
    value: inputs.deployMode,
    label: 'Where the driver runs',
    why:
      inputs.deployMode === 'cluster'
        ? 'You chose to run the driver on a worker. It takes one container there, and the executor count above already leaves room for it.'
        : onYarn
          ? `The driver runs ${onGcp ? 'on the master node or a driver node pool' : 'where you submit the job'}, off the workers. YARN still starts a small Application Master on a worker, and the executor count above leaves room for it.`
          : 'You chose to run the driver where you submit the job, so it takes nothing from the workers.',
    sources: onGcp ? ['deployModes', 'gcpDeployMode', 'gcpDriverNode'] : ['deployModes'],
    isDefault: inputs.deployMode === 'client',
    flag: '--deploy-mode',
  });
  settings.push({
    key: 'spark.driver.memory',
    value: jvmMemory(inputs.driverMemMb),
    label: 'Driver memory',
    why:
      driver?.kind === 'driver'
        ? `You chose this. With ${mbExact(driver.overheadMb)} non-heap the driver ${containerWord} is ${mbExact(driver.containerMb)}.`
        : `${inputs.driverMemMb === SPARK.driverMemMb ? 'Spark’s default' : 'You chose this'}. In client mode it must be passed on the command line or in spark-defaults.conf, because the driver has already started by the time your code runs. Spark lets one action return up to 1 GB of results to the driver; the tool does not size the driver.`,
    sources: ['driverContainer', 'driverMemoryClient', 'driverMaxResultSize'],
    isDefault: inputs.driverMemMb === SPARK.driverMemMb,
    flag: '--driver-memory',
  });
  if (inputs.deployMode === 'cluster') {
    settings.push({
      key: 'spark.driver.cores',
      value: String(inputs.driverCores),
      label: 'Driver cores',
      why: 'You chose this. It only applies when the driver runs on a worker.',
      sources: ['driverCores'],
      isDefault: inputs.driverCores === SPARK.driverCores,
    });
  }

  // Memory split, only when changed
  if (inputs.memoryFraction !== SPARK.memoryFraction) {
    settings.push({
      key: 'spark.memory.fraction',
      value: trim(inputs.memoryFraction, 2),
      label: 'Share of heap for execution and storage',
      why: 'You changed this from 0.6. The docs advise keeping the default.',
      sources: ['memoryFraction', 'fractionsLeaveDefault'],
      isDefault: false,
    });
  }
  if (inputs.storageFraction !== SPARK.storageFraction) {
    settings.push({
      key: 'spark.memory.storageFraction',
      value: trim(inputs.storageFraction, 2),
      label: 'Part protected for cached data',
      why: 'You changed this from 0.5. The docs advise keeping the default.',
      sources: ['storageFraction', 'fractionsLeaveDefault'],
      isDefault: false,
    });
  }

  // Parallelism
  const cores = result.usage?.taskCores ?? 0;
  settings.push({
    key: 'spark.default.parallelism',
    value: String(parallelism.defaultParallelism),
    label: 'Partitions for RDD operations',
    why: `${plural(layout.placed, 'executor')} × ${plural(r.executorCores, 'core')} = ${int(cores)} cores. At ${int(inputs.tasksPerCore)} partitions per core that is ${int(parallelism.defaultParallelism)}.`,
    sources: onGcp
      ? ['gcpThreeTimesCores', 'gcpDefaultParallelism', 'tasksPerCore', 'defaultParallelism']
      : ['tasksPerCore', 'partitionsPerCpu', 'defaultParallelism'],
    isDefault: false,
  });
  const byData = parallelism.byData > parallelism.byCores;
  settings.push({
    key: 'spark.sql.shuffle.partitions',
    value: String(parallelism.shufflePartitions),
    label: 'Partitions after joins and aggregations',
    why: byData
      ? `${size(workload?.dataMb ?? 0)} of input at one partition per ${SPARK.advisoryPartitionMb} MB is ${int(parallelism.byData)}, more than the ${int(parallelism.byCores)} that the cores call for. Adaptive execution merges small partitions at run time, so starting high is safe. This is an estimate: the size of a shuffle depends on your query.`
      : `${int(cores)} cores at ${int(inputs.tasksPerCore)} partitions per core is ${int(parallelism.byCores)}. ${onGcp ? `The platform starts every cluster at ${GCP.shufflePartitions}, which` : 'Spark’s default of 200'} ignores the size of the cluster.${workload ? ` Your data alone would call for ${int(parallelism.byData)}.` : ''}`,
    sources: byData
      ? ['shufflePartitions', 'aqeInitialPartitions', 'advisoryPartitionSize', 'shuffleEstimate']
      : onGcp
        ? ['shufflePartitions', 'gcpThreeTimesCores', 'gcpShuffleDefault']
        : ['shufflePartitions', 'tasksPerCore'],
    isDefault: parallelism.shufflePartitions === (onGcp ? GCP.shufflePartitions : SPARK.shufflePartitions),
    ...(onGcp ? { defaultNote: 'Platform default' } : {}),
  });
  if (workload && inputs.maxPartitionMb !== SPARK.maxPartitionMb) {
    settings.push({
      key: 'spark.sql.files.maxPartitionBytes',
      value: jvmMemory(inputs.maxPartitionMb),
      label: 'Largest input partition',
      why: `You chose this. Spark's default is ${SPARK.maxPartitionMb} MB.`,
      sources: ['maxPartitionBytes'],
      isDefault: false,
    });
  }

  if (inputs.kryo) {
    settings.push({
      key: 'spark.serializer',
      value: 'org.apache.spark.serializer.KryoSerializer',
      label: 'Serializer',
      why: 'The docs recommend Kryo over the default Java serializer when speed matters. It affects RDD shuffles and data cached in serialized form.',
      sources: ['kryo', 'kryoScope'],
      isDefault: false,
    });
  }
  return settings;
}

/** yarn-default.xml: the largest container a stock Hadoop cluster hands out. */
const HADOOP_MAX_ALLOC_MB = 8192;
const HADOOP_MAX_ALLOC_VCORES = 4;
/** configuration.html, spark.executor.memoryOverhead: "typically 6-10%". The low end. */
const OVERHEAD_TYPICAL_LOW = 0.06;

/**
 * Largest power of two, at least 16 MB, that does not exceed the given size.
 * @param {number} mb
 */
function roundPartitionDown(mb) {
  let value = 16;
  while (value * 2 <= mb) value *= 2;
  return value;
}

/**
 * @param {Result} result
 * @returns {Check[]}
 */
export function buildChecks(result) {
  const raw = listChecks(result);
  // A note never offers a fix that brings a warning back.
  const serious = (/** @type {RawCheck[]} */ list) =>
    new Set(list.filter((check) => check.level !== 'info').map((check) => check.id));
  const now = serious(raw);
  for (const check of raw) {
    if (check.level !== 'info' || !check.fix) continue;
    const after = serious(listChecks(calculate({ ...result.inputs, ...check.fix.patch })));
    if ([...after].some((id) => !now.has(id))) delete check.fix;
  }
  // Problems first, then warnings with memory risks ahead of the rest, then notes. The order within each is kept.
  const rank = (/** @type {Check} */ check) =>
    check.level === 'error' ? 0 : check.level === 'info' ? 3 : check.kind === 'memory' ? 1 : 2;
  return raw
    .map((check) => ({ ...check, kind: kindOf(check) }))
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank(a.check) - rank(b.check) || a.index - b.index)
    .map(({ check }) => check);
}

/**
 * Every check, each with the fix it would offer on its own.
 * @param {Result} result
 * @returns {RawCheck[]}
 */
function listChecks(result) {
  const { inputs, resolved: r, executor, layout, usage, driver, parallelism, workload } = result;
  /** @type {RawCheck[]} */
  const checks = [];
  const onYarn = r.onYarn;
  const onGcp = r.manager === 'gcp';
  const containerWord = onYarn ? 'container' : 'pod';

  for (const blocker of result.blockers) {
    switch (blocker.id) {
      case 'no-cores':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'One executor needs more cores than a node offers',
          text: `You asked for ${plural(r.executorCores, 'core')} per executor, and a node offers ${trim(r.usableCores, 2)}.${
            onYarn
              ? ' YARN rejects a request that is larger than its largest node. It does so even when it counts memory only.'
              : ''
          }`,
          sources: onYarn ? ['yarnMaxVcores', 'yarnMaxPerNode'] : [],
          fix: { label: 'Let the tool pick the cores', patch: { executorCores: null } },
        });
        break;
      case 'above-max-vcores':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'The executor asks for more cores than YARN allows',
          text: `YARN rejects any container that asks for more than ${plural(r.maxAllocVcores, 'core')}. You asked for ${int(r.executorCores)}. It does so even when it counts memory only.`,
          sources: ['yarnMaxVcores'],
          fix: { label: 'Let the tool pick the cores', patch: { executorCores: null } },
        });
        break;
      case 'heap-too-small':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'Executor memory is below what Spark accepts',
          text: `Spark refuses to start an executor with less than ${SPARK.minExecutorMemMb} MB.`,
          sources: ['executorMemoryMin'],
          fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } },
        });
        break;
      case 'above-max-alloc':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'The executor is larger than YARN allows',
          text: `YARN rejects any request above ${mbExact(r.maxAllocMb)}.${
            inputs.executorMemMb != null
              ? ` With non-heap memory this executor asks for ${mbExact(inputs.executorMemMb + overheadFor(inputs.executorMemMb, r.overheadFactor, r.minOverheadMb) + r.offHeapMb + r.pysparkMemMb)}.`
              : ''
          }`,
          sources: ['yarnMaxAllocation'],
          fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } },
        });
        break;
      case 'no-fit':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'No executor fits on a node',
          text:
            inputs.executorMemMb != null
              ? `With non-heap memory added, one executor needs more than the ${mbExact(r.usableMemMb)} a node offers.`
              : `A node offers ${mbExact(r.usableMemMb)}. After non-heap memory, less than the ${SPARK.minExecutorMemMb} MB that Spark requires is left for the heap.`,
          sources: ['containerSum', 'executorMemoryMin'],
          ...(inputs.executorMemMb != null
            ? { fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } } }
            : {}),
        });
        break;
      case 'driver-no-cores':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'The driver needs more cores than a node offers',
          text: `You asked for ${plural(inputs.driverCores, 'core')} for the driver, and a node offers ${trim(r.usableCores, 2)}.${
            onYarn
              ? ' YARN rejects a request that is larger than its largest node. It does so even when it counts memory only.'
              : ''
          }`,
          sources: onYarn ? ['driverCores', 'yarnMaxVcores', 'yarnMaxPerNode'] : ['driverCores'],
          fix: { label: 'Run the driver where you submit', patch: { deployMode: 'client' } },
        });
        break;
      case 'driver-above-max-vcores':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'The driver asks for more cores than YARN allows',
          text: `YARN rejects any container that asks for more than ${plural(r.maxAllocVcores, 'core')}. You asked for ${int(inputs.driverCores)} for the driver. It does so even when it counts memory only.`,
          sources: ['driverCores', 'yarnMaxVcores'],
          fix: { label: 'Run the driver where you submit', patch: { deployMode: 'client' } },
        });
        break;
      case 'driver-no-fit': {
        const isAm = driver?.kind === 'am';
        const overMax = Boolean(driver && onYarn && driver.requestMb > r.maxAllocMb && driver.containerMb <= r.usableMemMb);
        const limit = overMax ? r.maxAllocMb : r.usableMemMb;
        if (isAm) {
          checks.push({
            id: blocker.id,
            level: 'error',
            title: 'The Application Master does not fit on a node',
            text: overMax
              ? `In client mode YARN starts an Application Master that asks for ${mbExact(driver.requestMb)}, above YARN’s container limit of ${mbExact(limit)}.`
              : `In client mode YARN starts an Application Master that needs ${mbExact(driver?.containerMb ?? SPARK.amMemMb + SPARK.amMinOverheadMb)}, more than the ${mbExact(limit)} a node offers.`,
            sources: overMax ? ['amMemory', 'amOverhead', 'yarnMaxAllocation'] : ['amMemory', 'amOverhead'],
            ...(overMax && inputs.maxAllocMb != null
              ? { fix: { label: 'Let the tool assume a whole node', patch: { maxAllocMb: null } } }
              : {}),
          });
        } else {
          checks.push({
            id: blocker.id,
            level: 'error',
            title: 'The driver does not fit on a node',
            text: overMax
              ? `The driver asks for ${mbExact(driver?.requestMb ?? inputs.driverMemMb)}, above YARN’s container limit of ${mbExact(limit)}. Lower the driver memory or run the driver where you submit the job.`
              : `The driver ${containerWord} is larger than the ${mbExact(limit)} a node offers. Lower the driver memory or run the driver where you submit the job.`,
            sources: overMax ? ['driverContainer', 'yarnMaxAllocation'] : ['driverContainer'],
            fix: { label: 'Run the driver where you submit', patch: { deployMode: 'client' } },
          });
        }
        break;
      }
      case 'no-executors':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'Nothing is left for executors',
          text: 'Once the driver or Application Master is placed, no executor fits. Add a worker node or make the executor smaller.',
          sources: [],
        });
        break;
    }
  }
  if (!executor || !layout || !usage || !parallelism) return checks;

  if (inputs.executorCount != null && inputs.executorCount > layout.schedulerMax) {
    checks.push({
      id: 'too-many-executors',
      level: 'warn',
      title: `Only ${int(layout.schedulerMax)} of ${int(inputs.executorCount)} executors fit`,
      text: 'The rest will wait for resources that this cluster does not have.',
      sources: ['executorInstances'],
      fix: { label: `Use ${int(layout.maxExecutors)}`, patch: { executorCount: null } },
    });
  }

  if (layout.oversubscription !== 'none') {
    const waits = inputs.taskKind === 'io';
    const certain = layout.oversubscription === 'certain';
    const room = `A node has memory for ${plural(layout.perNodeLimit, 'executor')} of ${size(executor.containerMb)}, and cores for ${int(layout.perNode)}.`;
    // Offer the smallest change that brings the layout back to one task per core.
    /** @type {{ label: string, patch: Partial<Inputs> }[]} */
    const ways = [
      ...(inputs.executorCount != null
        ? [{ label: `Use ${plural(layout.maxExecutors, 'executor')}`, patch: { executorCount: null } }]
        : []),
      ...(inputs.executorMemMb != null
        ? [
            { label: 'Let the tool pick the memory', patch: { executorMemMb: null } },
            { label: 'Let the tool pick memory and count', patch: { executorMemMb: null, executorCount: null } },
          ]
        : []),
    ];
    const fix = ways.find((way) => calculate({ ...inputs, ...way.patch }).layout?.oversubscription === 'none');
    checks.push({
      id: 'tasks-over-cores',
      level: waits ? 'info' : 'warn',
      title: certain
        ? `${int(layout.busiestNodeTasks)} tasks will share ${coreCount(r.usableCores)} on a node`
        : `YARN may put ${int(layout.busiestNodeTasks)} tasks on a node with ${coreCount(r.usableCores)}`,
      text: `${
        certain
          ? `With one task per core this cluster holds ${plural(layout.maxExecutors, 'executor')}, and you asked for ${int(layout.executors)}. YARN counts memory only here, so it places ${int(layout.placed)}.`
          : 'YARN counts memory only here, so nothing stops it from filling one node while others have room.'
      } ${room} ${
        waits
          ? 'Your tasks mostly wait for storage, so sharing cores may be what you want.'
          : 'Tasks that compute then take turns on the CPU, and each one slows down.'
      }`,
      sources: ['yarnResourceCalculator', 'yarnMemoryOnlyFit', 'sparkCoreRequests'],
      ...(fix ? { fix } : {}),
    });
  }

  const advice = calculatorAdvice(result);
  if (advice && advice.pick === 'dominant' && advice.current === 'default' && (advice.differs || inputs.sharedCluster)) {
    checks.push({
      id: 'calculator-advice',
      level: 'info',
      title: 'A cluster that counts cores too would suit this workload',
      text: `${advice.effect} ${advice.why} ${advice.how}`.trim(),
      sources: advice.sources,
    });
  }

  // Kubernetes: the plan uses every core of a node, and pods never get them all.
  if (r.manager === 'k8s' && inputs.usableCores == null && layout.perNode * r.executorCores === r.nodeCores) {
    checks.push({
      id: 'k8s-all-cores',
      level: 'warn',
      title: 'Kubernetes does not give pods every core of a node',
      text: `The plan requests ${int(layout.perNode * r.executorCores)} of ${int(r.nodeCores)} CPUs on each node. Pods get the node’s allocatable CPU, which is lower, so the last executor on each node would stay Pending. Run kubectl describe node, and enter the allocatable CPU under Cluster, More.`,
      sources: ['k8sAllocatable', 'k8sRequestCores'],
    });
  }

  // Plain YARN: the plan may need more than Hadoop's stock limits, and the tool has not been told the real ones.
  if (r.manager === 'yarn') {
    const needMb = Math.max(executor.containerMb, driver ? driver.containerMb : 0);
    const needCores = Math.max(r.executorCores, driver ? driver.cores : 0);
    const memUnknown = inputs.maxAllocMb == null;
    const coresUnknown = inputs.maxAllocVcores == null;
    if ((memUnknown && needMb > HADOOP_MAX_ALLOC_MB) || (coresUnknown && needCores > HADOOP_MAX_ALLOC_VCORES)) {
      const text =
        memUnknown && coresUnknown
          ? `This plan needs yarn.scheduler.maximum-allocation-mb of at least ${int(needMb)} and maximum-allocation-vcores of at least ${int(needCores)}. Hadoop’s own defaults are ${int(HADOOP_MAX_ALLOC_MB)} and ${int(HADOOP_MAX_ALLOC_VCORES)}. Confirm them under Cluster, More.`
          : memUnknown
            ? `This plan needs yarn.scheduler.maximum-allocation-mb of at least ${int(needMb)}. Hadoop’s own default is ${int(HADOOP_MAX_ALLOC_MB)}. Confirm it under Cluster, More.`
            : `This plan needs yarn.scheduler.maximum-allocation-vcores of at least ${int(needCores)}. Hadoop’s own default is ${int(HADOOP_MAX_ALLOC_VCORES)}. Confirm it under Cluster, More.`;
      checks.push({
        id: 'yarn-limits-assumed',
        level: 'info',
        title: 'A stock Hadoop cluster would refuse this plan',
        text: `${text} YARN rejects a request above either limit.`,
        sources: ['yarnMaxAllocation', 'yarnMaxVcores'],
      });
    }
  }

  if (onGcp && r.workers === 1) {
    checks.push({
      id: 'gcp-single-worker',
      level: 'info',
      title: 'A standard Google Cloud cluster needs at least 2 workers',
      text: 'Managed Service for Apache Spark requires at least 2 primary workers for a standard cluster and for autoscaling. Use a single-node cluster if you only want one machine, or raise Worker nodes to at least 2.',
      sources: ['asGroupBoundsApi'],
      fix: { label: 'Use 2 worker nodes', patch: { workers: 2 } },
    });
  }

  // Other jobs share the cluster: the queue decides how much of this plan the job gets.
  if (onYarn && inputs.sharedCluster) {
    const unknown =
      'Other jobs run on this cluster at the same time, and the tool sized this job as if it had every node. What the job really gets is decided by its queue: the queue’s capacity and maximum capacity, and the limit for one user. The tool does not know them.';
    checks.push(
      inputs.dynamicAllocation
        ? {
            id: 'shared-queue-limits',
            level: 'info',
            title: `${int(layout.executors)} is the most this job can get, the queue decides`,
            text: `${unknown} Executors scale with load, so the job asks only for what its tasks need and takes what the queue allows.`,
            sources: ['yarnUserLimitFactor', 'yarnQueueMaxCapacity'],
          }
        : {
            id: 'shared-fixed-count',
            level: 'warn',
            title: `${int(layout.executors)} is the most this job can get, the queue decides`,
            text: `${unknown} With a fixed count the job asks for all ${int(layout.executors)} from the start, and the ones the queue cannot place keep waiting. Scaling with load asks only for what the tasks need.`,
            sources: ['yarnUserLimitFactor', 'yarnQueueMaxCapacity', 'dynamicAllocation'],
            fix: { label: 'Scale executors with load', patch: { dynamicAllocation: true } },
          },
    );
  }

  if (executor.heapMb > SPARK.largeHeapLimitMb) {
    checks.push({
      id: 'heap-over-200g',
      level: 'warn',
      title: `A ${size(executor.heapMb)} heap is more than the JVM handles well`,
      text: 'The docs warn about heaps above 200 GB and suggest several executors per node instead.',
      sources: ['largeHeap'],
      ...smallerExecutorFix(result),
    });
  } else if (executor.heapMb >= SPARK.compressedPointerLimitMb) {
    checks.push({
      id: 'heap-over-32g',
      level: 'warn',
      title: `A ${size(executor.heapMb)} heap loses compact pointers`,
      text: 'Below 32 GB the JVM stores each object reference in 4 bytes. At 32 GB and above it needs 8, so part of the extra memory is spent on the references themselves.',
      sources: ['compressedPointers'],
      ...smallerExecutorFix(result),
    });
  }

  if (executor.cappedByMaxAlloc) {
    checks.push({
      id: 'capped-by-max-alloc',
      level: 'warn',
      title: 'YARN’s container limit keeps executors small',
      text: `A node has room for ${mbExact(Math.floor(r.usableMemMb / layout.perNode))} per executor, but YARN allows at most ${mbExact(r.maxAllocMb)}. ${mbExact(layout.idleMemPerNodeMb)} per node goes unused.`,
      sources: ['yarnMaxAllocation'],
    });
  }

  if (layout.idleCoresPerNode > 0) {
    const byMemory = layout.perNodeByMem < layout.perNodeByCores;
    checks.push({
      id: 'idle-cores',
      level: 'info',
      title: `${coreCount(layout.idleCoresPerNode)} per node will sit idle`,
      text: byMemory
        ? `Memory fits ${plural(layout.perNodeByMem, 'executor')} per node while cores would allow ${int(layout.perNodeByCores)}.`
        : `${plural(layout.perNode, 'executor')} × ${plural(r.executorCores, 'core')} uses ${int(layout.perNode * r.executorCores)} of ${trim(r.usableCores, 2)} cores.`,
      sources: [],
      ...(byMemory && inputs.executorMemMb != null
        ? { fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } } }
        : !byMemory && inputs.executorCores != null
          ? { fix: { label: 'Let the tool pick the cores', patch: { executorCores: null } } }
          : {}),
    });
  }

  const idleMemLimit = Math.max(r.stepMb, r.usableMemMb * 0.05);
  if (!executor.cappedByMaxAlloc && inputs.executorMemMb != null && layout.idleMemPerNodeMb >= idleMemLimit) {
    checks.push({
      id: 'idle-memory',
      level: 'info',
      title: `${size(layout.idleMemPerNodeMb)} per node will sit idle`,
      text: `${plural(layout.perNode, 'executor')} of ${mbExact(executor.containerMb)} use ${percent(layout.perNode * executor.containerMb, r.usableMemMb)} of what a node offers.`,
      sources: [],
      fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } },
    });
  }

  if (r.usableMemMb >= r.ramMb) {
    checks.push({
      id: 'node-memory-overcommitted',
      level: 'warn',
      title: `${onYarn ? 'Containers' : 'Pods'} may use ${percent(r.usableMemMb, r.ramMb)} of the node’s memory`,
      text: `${onYarn ? 'YARN hands out' : 'Pods are offered'} ${mbExact(r.usableMemMb)} on a node that has ${mbExact(r.ramMb)}. Nothing is left for the operating system and its file cache, and full ${onYarn ? 'containers' : 'pods'} need more than the node has, so the node can run out of memory. The documentation suggests at most 75%. ${
        onGcp
          ? 'Check the value against the cluster. When a node runs short of memory, the platform’s memory protection ends processes or containers.'
          : onYarn
            ? 'Check the value against yarn-site.xml.'
            : 'Check the value against the allocatable memory of a node.'
      }`,
      sources: onGcp ? ['ramShare', 'gcpMemoryProtection'] : ['ramShare'],
    });
  } else if (r.usableMemMb > r.ramMb * SPARK.maxShareOfRam + 1) {
    checks.push({
      id: 'ram-share',
      level: 'info',
      title: `Spark gets ${percent(r.usableMemMb, r.ramMb)} of each node’s memory`,
      text: `The docs suggest at most 75%, with the rest left for the operating system and its file cache. Keep your value if it is what the cluster is really set to.${onGcp ? ' When a node runs short of memory, the platform’s memory protection ends processes or containers.' : ''}`,
      sources: onGcp ? ['ramShare', 'gcpMemoryProtection'] : ['ramShare'],
    });
  }
  if (r.usableCores > r.nodeCores) {
    checks.push({
      id: 'cores-oversubscribed',
      level: 'info',
      title: 'More cores are offered than the node has',
      text: `${trim(r.usableCores, 2)} cores are offered on a node with ${int(r.nodeCores)}. Tasks will share physical CPUs.`,
      sources: ['yarnNodeCores'],
    });
  }

  const containerEnded = onYarn
    ? 'YARN ends a container that uses more memory than it asked for.'
    : 'Kubernetes ends a container that goes over its memory limit, and Spark sets that limit to heap plus overhead.';
  /** @type {SourceId[]} */
  const containerEndedSources = onYarn ? ['yarnPmemCheck'] : ['k8sMemoryLimit', 'k8sLimitKill'];

  if (executor.overheadMb < OVERHEAD_TYPICAL_LOW * executor.heapMb) {
    checks.push({
      id: 'overhead-low',
      level: 'warn',
      title: 'Non-heap overhead is below what Spark calls typical',
      text: `The executor has ${mbExact(executor.overheadMb)} of non-heap overhead, ${trim((executor.overheadMb / executor.heapMb) * 100, 0)}% of its ${size(executor.heapMb)} heap. Spark’s documentation puts the typical need at 6 to 10%. ${containerEnded}`,
      sources: ['overheadPurpose', ...containerEndedSources],
      fix: { label: 'Use Spark’s default overhead', patch: { overheadFactor: null, minOverheadMb: SPARK.minOverheadMb } },
    });
  }

  if (inputs.language === 'python' && inputs.pysparkMemMb === 0 && r.overheadFactor < SPARK.overheadFactorNonJvmK8s) {
    checks.push({
      id: 'python-overhead',
      level: 'warn',
      title: 'Python workers can push the executor over its memory',
      text: `Python workers run outside the heap, in the ${mbExact(executor.overheadMb)} of non-heap overhead. If they use more, the executor goes over ${
        onYarn ? 'what it asked for and YARN ends the container' : 'its memory limit and Kubernetes ends the container'
      }. Spark’s documentation says such jobs commonly fail with “Memory Overhead Exceeded” errors, and uses 0.40 on Kubernetes for that reason. ${
        onYarn
          ? `On YARN the factor stays at ${trim(SPARK.overheadFactor, 2)} unless you change it${inputs.overheadFactor != null ? `, and you set ${trim(r.overheadFactor, 2)}` : ''}.`
          : `You set the factor to ${trim(r.overheadFactor, 2)}.`
      }`,
      sources: ['pysparkInOverhead', 'overheadNonJvm', 'overheadFactor', ...containerEndedSources],
      fix: { label: 'Use 0.40', patch: { overheadFactor: SPARK.overheadFactorNonJvmK8s } },
    });
  }

  if (inputs.memoryFraction > SPARK.memoryFraction) {
    const managed = executor.heapMb - executor.regions.reservedMb;
    checks.push({
      id: 'memory-fraction-raised',
      level: 'warn',
      title: 'Less heap is left as a guard against out-of-memory errors',
      text: `At ${trim(inputs.memoryFraction, 2)}, your own objects and Spark’s metadata get ${size(executor.regions.userMb)} of the heap. At the default ${SPARK.memoryFraction} they get ${size(managed * (1 - SPARK.memoryFraction))}. The documentation keeps that space as a safeguard against out-of-memory errors and recommends the default.`,
      sources: ['memoryFraction', 'fractionsLeaveDefault'],
      fix: {
        label: 'Restore the defaults',
        patch: { memoryFraction: SPARK.memoryFraction, storageFraction: SPARK.storageFraction },
      },
    });
  }
  /** @type {{ title: string, text: string, source: SourceId }[]} */
  const moved = [
    ...(inputs.memoryFraction < SPARK.memoryFraction
      ? [
          {
            title: 'Less of the heap goes to execution and storage',
            text: `Execution and storage share ${trim(inputs.memoryFraction * 100, 0)}% of the heap instead of ${trim(SPARK.memoryFraction * 100, 0)}%, so tasks spill to disk and cached data is pushed out more often.`,
            source: /** @type {const} */ ('memoryFractionLower'),
          },
        ]
      : []),
    ...(inputs.storageFraction > SPARK.storageFraction
      ? [
          {
            title: 'More memory is protected for cached data, less is left for tasks',
            text: `${trim(inputs.storageFraction * 100, 0)}% of the shared memory is protected for cached data instead of ${trim(SPARK.storageFraction * 100, 0)}%, so tasks have less working memory and spill more often.`,
            source: /** @type {const} */ ('storageFractionHigher'),
          },
        ]
      : []),
    ...(inputs.storageFraction < SPARK.storageFraction
      ? [
          {
            title: 'Less memory is protected for cached data',
            text: `${trim(inputs.storageFraction * 100, 0)}% of the shared memory is protected for cached data instead of ${trim(SPARK.storageFraction * 100, 0)}%, so tasks can push more cached blocks out when they need memory.`,
            source: /** @type {const} */ ('storageFraction'),
          },
        ]
      : []),
  ];
  const firstMoved = moved[0];
  if (firstMoved) {
    checks.push({
      id: 'fractions-changed',
      level: 'info',
      title: firstMoved.title,
      text: `${moved.map((item) => item.text).join(' ')} The docs say most workloads should leave both fractions alone.`,
      sources: [...moved.map((item) => item.source), 'fractionsLeaveDefault'],
      fix: {
        label: 'Restore the defaults',
        patch: { memoryFraction: SPARK.memoryFraction, storageFraction: SPARK.storageFraction },
      },
    });
  }

  if (workload) {
    // With a cache on, a full cache holds part of the shared memory, and tasks get what is left.
    const shareMb = workload.cache ? workload.cache.taskShareMb : workload.taskShareMb;
    const atMost = workload.cache
      ? `With the cache full, a task can count on at most ${size(shareMb)}.`
      : `A task can count on at most ${size(shareMb)}.`;
    const squeezed =
      workload.cache != null && workload.worstNeedMb <= workload.taskShareMb && workload.worstNeedMb > workload.cache.taskShareMb;
    // Fewer cores alone would shrink the executor with them. Keeping its memory is what raises each task's share.
    /** @type {Check['fix']} */
    let fewerTasks;
    if (r.executorCores > 1) {
      /** @type {Partial<Inputs>} */
      const patch = { executorCores: r.executorCores - 1, executorMemMb: executor.heapMb };
      const busy = calculate({ ...inputs, ...patch }).usage?.taskCores;
      // The cost is said on the button: cores that stop running tasks.
      const cost = busy != null && busy < usage.taskCores ? ` (${int(busy)} of ${int(usage.taskCores)} task cores stay busy)` : '';
      fewerTasks = {
        label: `Run ${plural(r.executorCores - 1, 'task')} per executor, keep its ${size(executor.heapMb)}${cost}`,
        patch,
      };
    }
    if (!workload.fits) {
      const safe = workload.largestSafeSplitMb;
      /** @type {Check['fix']} */
      let fix;
      if (safe >= 16) {
        const target = roundPartitionDown(safe);
        fix = { label: `Read in ${target} MB partitions`, patch: { maxPartitionMb: target } };
      } else {
        fix = fewerTasks;
      }
      checks.push({
        id: 'task-memory',
        level: 'warn',
        title: `A task reading one partition needs ${size(workload.taskNeedMb)} and gets ${size(shareMb)}`,
        text: `One input partition of ${size(workload.splitMb)} grows to about ${size(workload.taskNeedMb)} in memory. ${plural(r.executorCores, 'task')} run at once and share the executor’s working memory. ${atMost} ${SPILL_OR_FAIL} This is a rough estimate.`,
        sources: ['blockExpansion', 'unifiedMemory', 'taskMemoryShare', 'reduceTaskOom', 'smallerTasks'],
        ...(fix ? { fix } : {}),
      });
    }
    if (workload.shuffleNeedMb > workload.taskShareMb) {
      const typical = workload.shufflePartitionMb;
      const largest = typical * inputs.skew;
      const estimate = 'This assumes the shuffle carries as much data as the input.';
      const most = atMost;
      // The button is offered only when it is enough: one task fewer, same heap, and the largest task fits.
      const fewerFits =
        fewerTasks != null &&
        (() => {
          const after = calculate({ ...inputs, ...fewerTasks.patch }).workload;
          return after != null && after.shuffleNeedMb <= (after.cache?.taskShareMb ?? after.taskShareMb);
        })();
      if (inputs.skew > 1) {
        const typicalFits = typical * inputs.expansion <= shareMb;
        const tests = `${size(largest)} is over ${SPARK.skewFactor} × ${size(typical)} and over ${SPARK.skewThresholdMb} MB`;
        const join = workload.aqeSplitsSkew
          ? typicalFits
            ? `In a join, adaptive execution splits this partition (${tests}), so the join is safe. In a group-by or a window it does not. There the task spills to disk, and it can fail with an out-of-memory error if the operation cannot spill.`
            : `In a join, adaptive execution splits this partition (${tests}), but a typical partition is still too large for a task’s share. ${SPILL_OR_FAIL}`
          : `Adaptive execution does not split this partition, even in a join: ${size(largest)} is not over ${
              inputs.skew <= SPARK.skewFactor ? `${SPARK.skewFactor} × ${size(typical)}` : `${SPARK.skewThresholdMb} MB`
            }. ${SPILL_OR_FAIL}`;
        checks.push({
          id: 'shuffle-memory',
          level: 'warn',
          title: `The largest partition needs ${size(workload.shuffleNeedMb)} and a task gets ${size(shareMb)}`,
          text: `A typical partition after a shuffle is about ${size(typical)}. The largest is ${int(inputs.skew)} times that, ${size(largest)}. In memory its task needs about ${size(workload.shuffleNeedMb)}. ${most} ${join}${
            fewerFits ? '' : ' Split the hot key in the query, or filter it out and handle it apart.'
          } ${estimate}`,
          sources: ['taskMemoryShare', 'reduceTaskOom', 'aqeSkewJoin', 'aqeSkewFactor', 'aqeSkewThreshold', 'shuffleEstimate'],
          ...(fewerFits && fewerTasks ? { fix: fewerTasks } : {}),
        });
      } else {
        checks.push({
          id: 'shuffle-memory',
          level: 'warn',
          title: `A task after a shuffle needs ${size(workload.shuffleNeedMb)} and gets ${size(shareMb)}`,
          text: `A typical partition after a join or group-by is about ${size(typical)}. In memory the task that handles it needs about ${size(workload.shuffleNeedMb)}. ${most} ${SPILL_OR_FAIL} ${estimate}`,
          sources: ['taskMemoryShare', 'reduceTaskOom', 'shuffleEstimate'],
          ...(fewerTasks ? { fix: fewerTasks } : {}),
        });
      }
    } else if (workload.fits && workload.level === 'tight' && !squeezed) {
      const sureMb = workload.cache ? workload.cache.guaranteedMb : workload.guaranteedMb;
      checks.push({
        id: 'task-tight',
        level: 'info',
        title: 'Tasks fit, unless they all peak at once',
        text: `The largest task needs about ${size(workload.worstNeedMb)}. With ${plural(r.executorCores, 'task')} running, each is sure of ${size(sureMb)} and can take up to ${size(workload.taskShareMb)} when the others use less${
          workload.cache ? `, or ${size(shareMb)} once the cache is full` : ''
        }. Expect some spilling to disk under load.`,
        sources: ['taskMemoryShare'],
      });
    }
    if (workload.cache && squeezed) {
      const { heldMb, taskShareMb } = workload.cache;
      checks.push({
        id: 'cache-squeezes-tasks',
        level: 'warn',
        title: 'With the cache full, the largest task no longer fits',
        text: `Cached blocks inside the protected part of storage cannot be pushed out. On each executor that is ${size(heldMb)}. What is left for ${plural(r.executorCores, 'task')} is ${size(executor.regions.unifiedMb - heldMb)}, so one task gets at most ${size(taskShareMb)}. The largest task needs about ${size(workload.worstNeedMb)}. ${SPILL_OR_FAIL}`,
        sources: ['executionEvictsStorage', 'storageFraction', 'taskMemoryShare', 'reduceTaskOom'],
      });
    }
    if (workload.cache && inputs.dynamicAllocation) {
      checks.push({
        id: 'cache-holds-executors',
        level: 'info',
        title: 'Executors that hold cached data are not given back',
        text: `Executors scale with load, but Spark never removes one that holds cached data. Once the input is cached, this job keeps up to ${plural(layout.executors, 'executor')} until it ends or drops the cache with unpersist().${
          inputs.sharedCluster ? ' Other jobs cannot use them.' : ''
        }`,
        sources: ['dynamicAllocationCached'],
      });
    }
    if (workload.cache && workload.cache.level !== 'fits') {
      const { needMb, protectedMb, poolMb, level } = workload.cache;
      const guess = `${size(needMb)} is the input times its size in memory, an upper guess. A DataFrame cache is stored by column and compressed, and the documentation gives no ratio.`;
      const next = 'Cache only the columns and rows you reuse, or measure the real size on the Storage page of the Spark UI.';
      checks.push(
        level === 'over'
          ? {
              id: 'cache-fit',
              level: 'warn',
              title: 'The cached data may not fit in memory',
              text: `All ${plural(layout.placed, 'executor')} together have ${size(poolMb)} for execution and storage, and the cache could need ${size(needMb)}. A DataFrame cache (.cache() or CACHE TABLE) keeps what does not fit on local disk, so reading it back is slower. An RDD cache drops those partitions and recomputes them each time they are needed. ${guess} ${next}`,
              sources: ['sqlCacheStorageLevel', 'cacheNotFit', 'sqlCacheColumnar', 'unifiedMemory', 'measureInStorageTab'],
            }
          : {
              id: 'cache-tight',
              level: 'info',
              title: 'The cached data fits only while execution is quiet',
              text: `The cache could need ${size(needMb)}, and only ${size(protectedMb)} of storage is protected. When shuffles and joins need memory, they push cached blocks out until storage is down to that. A DataFrame cache (.cache() or CACHE TABLE) moves those blocks to local disk. An RDD cache drops them and recomputes them when needed. ${guess} ${next}`,
              sources: ['executionEvictsStorage', 'storageFraction', 'sqlCacheStorageLevel', 'cacheNotFit', 'sqlCacheColumnar', 'measureInStorageTab'],
            },
      );
    }
    if (workload.splitMb < inputs.maxPartitionMb) {
      // Executors whose cores, at this many partitions per core, come to one partition of the full size each.
      const enough = Math.floor(workload.dataMb / (inputs.maxPartitionMb * inputs.tasksPerCore * r.executorCores));
      const fewer = enough >= 1 && enough < layout.placed ? enough : 0;
      checks.push({
        id: 'split-by-cores',
        level: 'info',
        title: `Spark will read in ${fineSize(workload.splitMb)} partitions, not ${size(inputs.maxPartitionMb)}`,
        text: `The data is small for this cluster. Spark divides the input by spark.default.parallelism, which this plan sets to ${int(parallelism.defaultParallelism)}: ${size(workload.dataMb)} over ${int(parallelism.defaultParallelism)} partitions is ${fineSize(workload.bytesPerCoreMb)} each${
          workload.bytesPerCoreMb < SPARK.openCostMb ? `, and Spark does not go below ${SPARK.openCostMb} MB` : ''
        }. The read becomes ${plural(workload.readPartitions, 'small task')}.${
          fewer
            ? ` ${plural(fewer, 'executor')} would be enough to read it in ${int(inputs.maxPartitionMb)} MB partitions.${
                inputs.dynamicAllocation
                  ? ''
                  : ' Scaling executors with load is the other way: the job then holds only what its tasks need.'
              }`
            : ''
        }`,
        sources: fewer && !inputs.dynamicAllocation
          ? ['fileSplitSize', 'fileSplitParallelism', 'defaultParallelismConf', 'dynamicAllocation']
          : ['fileSplitSize', 'fileSplitParallelism', 'defaultParallelismConf'],
        ...(fewer
          ? {
              fix: {
                label: `Use ${plural(fewer, 'executor')}: enough for ${plural(Math.ceil(workload.dataMb / inputs.maxPartitionMb), 'partition')} of ${int(inputs.maxPartitionMb)} MB`,
                patch: { executorCount: fewer },
              },
            }
          : {}),
      });
    } else if (workload.partitionsPerCore < 1) {
      checks.push({
        id: 'more-cores-than-partitions',
        level: 'info',
        title: 'The cluster has more cores than the read has partitions',
        text: `${int(workload.readPartitions)} input partitions will keep ${int(workload.readPartitions)} of ${int(usage.taskCores)} cores busy while the data is read.`,
        sources: ['maxPartitionBytes'],
      });
    }
  }
  return checks;
}

/**
 * Looks for a smaller cores-per-executor value that brings the heap back under 32 GB.
 * @param {Result} result
 * @returns {{ fix?: Check['fix'] }}
 */
function smallerExecutorFix(result) {
  const { inputs, resolved: r } = result;
  if (inputs.executorMemMb != null) {
    const auto = calculate({ ...inputs, executorMemMb: null });
    if (auto.executor && auto.blockers.length === 0 && auto.executor.heapMb < SPARK.compressedPointerLimitMb) {
      return { fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } } };
    }
    for (let cores = r.executorCores - 1; cores >= 1; cores--) {
      const trial = calculate({ ...inputs, executorCores: cores, executorMemMb: null });
      if (trial.executor && trial.blockers.length === 0 && trial.executor.heapMb < SPARK.compressedPointerLimitMb) {
        return {
          fix: {
            label: `Use ${plural(cores, 'core')} per executor (${size(trial.executor.heapMb)} each)`,
            patch: { executorCores: cores, executorMemMb: null },
          },
        };
      }
    }
    return {};
  }
  for (let cores = r.executorCores - 1; cores >= 1; cores--) {
    const trial = calculate({ ...inputs, executorCores: cores });
    if (trial.executor && trial.blockers.length === 0 && trial.executor.heapMb < SPARK.compressedPointerLimitMb) {
      return {
        fix: {
          label: `Use ${plural(cores, 'core')} per executor (${size(trial.executor.heapMb)} each)`,
          patch: { executorCores: cores },
        },
      };
    }
  }
  return {};
}
