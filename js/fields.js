// @ts-check
/**
 * Single description of every input: label, limits, help text and the sources behind it.
 * The form, the validation, the share link, undo labels and the comparison table all read from here.
 */
import { CALCULATOR_DEFAULTS, DEFAULT_INPUTS, GCP, calculate } from './engine.js';
import { CALCULATOR_NAMES, calculatorAdvice } from './advice.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./sources.js').SourceId} SourceId
 * @typedef {keyof Inputs} InputKey
 * @typedef {import('./parts.js').PartId} PartId
 *
 * @typedef {Object} FieldBase
 * @property {InputKey} key
 * @property {string} code           short name used in share links
 * @property {string | ((i: Inputs) => string)} label
 * @property {string | ((i: Inputs) => string)} [property]  the Spark or YARN setting this maps to
 * @property {string | ((i: Inputs) => string)} help
 * @property {SourceId[]} sources
 * @property {(i: Inputs) => boolean} [show]
 * @property {PartId} [part]         the part of the picture this input changes
 * @property {boolean} [wide]        the control takes the full width, under its label
 * @property {string} [term]         glossary card that explains the choice
 * @property {(result: import('./engine.js').Result) => { text: string, ok: boolean } | null} [note]
 *   one line under the control: what the tool would pick, and whether the input agrees
 *
 * @typedef {FieldBase & {
 *   type: 'number', min: number, max: number, step: number,
 *   unit?: string, scale?: number, integer?: boolean,
 *   decimals?: number, whole?: (i: Inputs) => boolean,
 *   auto?: string, stepper?: boolean
 * }} NumberField  auto: text shown when the value is left to the tool.
 *   decimals: places kept when the field is not an integer (4 if not given).
 *   whole: the platforms on which a field that takes decimals is a whole number after all.
 *
 * @typedef {FieldBase & {
 *   type: 'choice', options: { value: string | number, label: string }[]
 * }} ChoiceField
 *
 * @typedef {FieldBase & { type: 'toggle' }} ToggleField
 *
 * @typedef {NumberField | ChoiceField | ToggleField} Field
 *
 * @typedef {Object} Group
 * @property {string} id
 * @property {string} title
 * @property {string} [note]
 * @property {InputKey[]} fields
 * @property {InputKey[]} more   shown behind "More settings"
 */

const onYarn = (/** @type {Inputs} */ i) => i.manager !== 'k8s';
const onGcp = (/** @type {Inputs} */ i) => i.manager === 'gcp';
const hasData = (/** @type {Inputs} */ i) => i.dataGb != null;

/** What counting cores does, and what it does not. Same words as the advice on which way YARN should count. */
const CORES_ARE_BOOKED_NOT_RESERVED =
  'Counting cores stops YARN from booking more cores on a node than the node offers. It does not reserve CPUs for a job; that takes cgroups.';

/** Said on every input that describes how the cluster was built, when the cluster is a managed one. */
const FIXED_AT_CREATION =
  ' On Managed Service for Apache Spark this is fixed when the cluster is created. A job cannot change it.';

/** Skew choices: how many times a typical partition the largest one is. 1 is no skew. */
export const SKEW_CHOICES = /** @type {const} */ ([1, 2, 5, 10, 20, 50, 100]);

/** @type {Field[]} */
export const FIELDS = [
  {
    key: 'manager',
    part: 'cluster',
    code: 'm',
    type: 'choice',
    label: 'Runs on',
    wide: true,
    options: [
      { value: 'gcp', label: 'Google Cloud' },
      { value: 'yarn', label: 'YARN' },
      { value: 'k8s', label: 'Kubernetes' },
    ],
    help: 'Google Cloud means Managed Service for Apache Spark on clusters, the product that was called Dataproc. It runs YARN, with its own defaults: executors scale with load, and shuffles start at 1000 partitions. YARN is any other Hadoop cluster. Kubernetes hands out exact pod sizes and starts no Application Master.',
    sources: ['gcpName', 'gcpDynamicAllocation', 'gcpShuffleDefault', 'yarnMinAllocation'],
  },
  {
    key: 'workers',
    part: 'cluster',
    code: 'w',
    type: 'number',
    label: 'Worker nodes',
    min: 1,
    max: 10000,
    step: 1,
    integer: true,
    stepper: true,
    help: 'Nodes that run executors. Leave out master and control-plane nodes.',
    sources: [],
  },
  {
    key: 'nodeCores',
    part: 'node',
    code: 'nc',
    type: 'number',
    label: 'Cores per node',
    min: 1,
    max: 1024,
    step: 1,
    integer: true,
    help: 'vCPUs on one worker node.',
    sources: [],
  },
  {
    key: 'nodeMemGb',
    part: 'node',
    code: 'nm',
    type: 'number',
    label: 'Memory per node',
    unit: 'GB',
    min: 1,
    max: 24576,
    step: 1,
    help: 'RAM on one worker node.',
    sources: [],
  },
  {
    key: 'usableMemMb',
    part: 'system',
    code: 'um',
    type: 'number',
    label: (i) => (onYarn(i) ? 'Memory YARN hands out per node' : 'Memory pods can use per node'),
    property: (i) => (onYarn(i) ? 'yarn.nodemanager.resource.memory-mb' : 'node allocatable memory'),
    unit: 'MB',
    min: 512,
    max: 24576 * 1024,
    step: 256,
    integer: true,
    auto: '75% of node memory',
    help: (i) =>
      onYarn(i)
        ? `Copy the real value from yarn-site.xml or the ResourceManager page. Until you do, the tool assumes 75% of node memory, the most the Spark docs suggest giving to Spark.${
            onGcp(i)
              ? FIXED_AT_CREATION
              : ' YARN does not work this out from the node. It is whatever yarn.nodemanager.resource.memory-mb says, 8,192 MB if nobody set it. Read Total Resource for a node on the ResourceManager Nodes page.'
          }`
        : 'Copy the allocatable memory from "kubectl describe node". Until you do, the tool assumes 75% of node memory, the most the Spark docs suggest giving to Spark.',
    sources: ['ramShare', 'yarnNodeMemory', 'yarnNodeMemoryUnset', 'gcpClusterProperties'],
  },
  {
    key: 'usableCores',
    part: 'node',
    code: 'uc',
    type: 'number',
    label: (i) => (onYarn(i) ? 'Cores YARN hands out per node' : 'Cores pods can use per node'),
    property: (i) => (onYarn(i) ? 'yarn.nodemanager.resource.cpu-vcores' : 'node allocatable CPU'),
    min: 1,
    max: 4096,
    step: 1,
    // Kubernetes reports allocatable CPU with decimals, such as 15.89. YARN hands out whole cores.
    decimals: 2,
    whole: onYarn,
    auto: 'all cores',
    help: (i) =>
      onYarn(i)
        ? 'The Spark docs give no rule for holding cores back, so the tool uses them all. Lower this if services on the node need CPU. YARN holds executors to this number only when it counts memory and cores. The tool’s own plan keeps one task per core either way.'
        : 'Copy allocatable CPU from kubectl describe node. It is a little less than the cores of the node, and it can have decimals, such as 15.89. Kubernetes gives pods no more than that. Until you enter it, the tool uses every core, which is more than pods can get.',
    sources: ['yarnNodeCores', 'yarnResourceCalculator', 'k8sAllocatable', 'k8sRequestCores'],
  },
  {
    key: 'minAllocMb',
    part: 'rounding',
    code: 'mn',
    type: 'number',
    label: 'YARN container step',
    property: 'yarn.scheduler.minimum-allocation-mb',
    unit: 'MB',
    min: 1,
    max: 65536,
    step: 256,
    integer: true,
    show: onYarn,
    help: (i) =>
      `YARN rounds every container up to a multiple of this value. 1024 is the Hadoop default. Managed clusters often change it, so check yarn-site.xml.${onGcp(i) ? FIXED_AT_CREATION : ''}`,
    sources: ['yarnMinAllocation', 'yarnRoundUp', 'yarnStepIsMinimum', 'gcpClusterProperties'],
  },
  {
    key: 'calculator',
    part: 'node',
    code: 'rc',
    type: 'choice',
    label: 'YARN counts',
    property: 'yarn.scheduler.capacity.resource-calculator',
    wide: true,
    term: 'resource-calculator',
    options: [
      { value: 'default', label: CALCULATOR_NAMES.default },
      { value: 'dominant', label: CALCULATOR_NAMES.dominant },
    ],
    show: onYarn,
    note: (result) => {
      const advice = calculatorAdvice(result);
      if (!advice) return null;
      return { text: advice.matches ? 'Suits this workload' : `Better: ${CALCULATOR_NAMES[advice.pick].toLowerCase()}`, ok: advice.matches };
    },
    help: (i) => {
      const advice = calculatorAdvice(calculate(i));
      const where = onGcp(i)
        ? 'Managed Service for Apache Spark counts memory and cores from image version 2.2, and memory only on older images.'
        : 'Hadoop counts memory only unless the cluster was set up otherwise. Look for the resource calculator on the Scheduler page of the ResourceManager, or in capacity-scheduler.xml.';
      return `What YARN looks at when it decides whether one more executor fits on a node. Memory only: it goes on until the memory is gone, so tasks can outnumber cores. Memory and cores: it stops when either runs out. YARN here means the Capacity Scheduler, Hadoop’s default. The Fair Scheduler rounds by its own increment setting and has no such choice. ${where} ${advice ? `${advice.headline}: ${advice.why}` : ''}`;
    },
    sources: [
      'yarnResourceCalculator',
      'yarnMemoryOnlyFit',
      'sparkCoreRequests',
      'gcpCalculator',
      'calculatorChoice',
      'yarnDefaultScheduler',
      'fairSchedulerIncrement',
    ],
  },
  {
    key: 'sharedCluster',
    part: 'node',
    code: 'sh',
    type: 'toggle',
    label: 'Other jobs run at the same time',
    show: onYarn,
    help: `Turn this on when this job shares the cluster with others while it runs. It does not change the sizes. The executor count then reads as the most this job can get, because the queue decides how much of the cluster one job may take. The commands get a queue name to fill in. It also changes which way of counting the tool suggests for YARN. ${CORES_ARE_BOOKED_NOT_RESERVED}`,
    sources: ['yarnResourceCalculator', 'calculatorChoice', 'yarnUserLimitFactor', 'yarnQueueMaxCapacity', 'yarnQueue'],
  },
  {
    key: 'maxAllocVcores',
    part: 'tasks',
    code: 'mv',
    type: 'number',
    label: 'Most cores YARN allows per container',
    property: 'yarn.scheduler.maximum-allocation-vcores',
    min: 1,
    max: 4096,
    step: 1,
    integer: true,
    auto: 'a whole node',
    show: onYarn,
    help: (i) =>
      `YARN rejects an executor that asks for more cores than this, or for more than its largest node offers. It does so whichever way it counts. The tool assumes a whole node. The Hadoop default is 4, so check yarn-site.xml.${onGcp(i) ? FIXED_AT_CREATION : ''}`,
    sources: ['yarnMaxVcores', 'yarnMaxPerNode', 'gcpClusterProperties'],
  },
  {
    key: 'maxAllocMb',
    part: 'container',
    code: 'mx',
    type: 'number',
    label: 'Largest container YARN allows',
    property: 'yarn.scheduler.maximum-allocation-mb',
    unit: 'MB',
    min: 512,
    max: 24576 * 1024,
    step: 1024,
    integer: true,
    auto: 'a whole node',
    show: onYarn,
    help: (i) =>
      `YARN rejects requests above this. The tool assumes one container may fill a node. The Hadoop default is 8192, so check yarn-site.xml.${onGcp(i) ? FIXED_AT_CREATION : ''}`,
    sources: ['yarnMaxAllocation', 'gcpClusterProperties'],
  },
  {
    key: 'executorCores',
    part: 'tasks',
    code: 'ec',
    type: 'number',
    label: 'Cores per executor',
    property: 'spark.executor.cores',
    min: 1,
    max: 1024,
    step: 1,
    integer: true,
    stepper: true,
    auto: 'picked for you',
    help: 'How many tasks one executor runs at the same time. Left alone, the tool picks the size from 2 to 5 that leaves the fewest cores idle. The Spark docs do not prescribe a number.',
    sources: ['executorCoresDefault', 'executorCoresNoRule'],
  },
  {
    key: 'executorMemMb',
    part: 'heap',
    code: 'em',
    type: 'number',
    label: 'Memory per executor',
    property: 'spark.executor.memory',
    unit: 'GB',
    scale: 1024,
    min: 0.25,
    max: 24576,
    step: 0.5,
    auto: 'fills the node',
    help: 'The JVM heap of one executor. Left alone, the tool picks the largest heap that still fits on the node after overhead is added.',
    sources: ['containerSum', 'executorMemoryMin'],
  },
  {
    key: 'executorCount',
    part: 'cluster',
    code: 'en',
    type: 'number',
    label: 'Executors',
    property: (i) => (i.dynamicAllocation ? 'spark.dynamicAllocation.maxExecutors' : 'spark.executor.instances'),
    min: 1,
    max: 1000000,
    step: 1,
    integer: true,
    auto: 'as many as fit',
    help: 'Left alone, the tool uses every executor the cluster can hold. Set a lower number to leave room for other jobs.',
    sources: ['executorInstances'],
  },
  {
    key: 'dynamicAllocation',
    part: 'cluster',
    code: 'da',
    type: 'toggle',
    label: 'Scale executors with load',
    property: 'spark.dynamicAllocation.enabled',
    help: (i) =>
      onGcp(i)
        ? 'Spark starts small and grows to the executor count above when work queues up, then gives executors back when idle. Managed Service for Apache Spark turns this on by default, so turning it off here adds a setting that switches it off.'
        : 'Spark starts small and grows to the executor count above when work queues up, then gives executors back when idle.',
    sources: ['dynamicAllocation', 'shuffleTracking', 'gcpDynamicAllocation'],
  },
  {
    key: 'minExecutors',
    part: 'cluster',
    code: 'me',
    type: 'number',
    label: 'Executors kept when idle',
    property: 'spark.dynamicAllocation.minExecutors',
    min: 0,
    max: 1000000,
    step: 1,
    integer: true,
    show: (i) => i.dynamicAllocation,
    help: 'With scaling on, Spark gives executors back after 60 seconds without work, down to this number. It also starts the job with this many. 0 is the Spark default: the job starts small and grows. Raise it when the first stage should not wait for executors to arrive.',
    sources: ['dynamicAllocationMin', 'dynamicAllocation'],
  },
  {
    key: 'overheadFactor',
    part: 'overhead',
    code: 'of',
    type: 'number',
    label: 'Non-heap overhead, share of heap',
    property: 'spark.executor.memoryOverheadFactor',
    min: 0,
    max: 1,
    step: 0.05,
    auto: 'Spark default',
    help: 'Memory added to each executor outside the heap, for the JVM itself and native code. Spark uses 0.10, or 0.40 for Python on Kubernetes.',
    sources: ['overheadPurpose', 'overheadFactor'],
  },
  {
    key: 'minOverheadMb',
    part: 'overhead',
    code: 'mo',
    type: 'number',
    label: 'Smallest non-heap overhead',
    property: 'spark.executor.minMemoryOverhead',
    unit: 'MB',
    min: 0,
    max: 65536,
    step: 64,
    integer: true,
    help: 'The overhead is never smaller than this. 384 is the Spark default. The setting exists since Spark 4.0; older versions always use 384.',
    sources: ['overheadMinimum'],
  },
  {
    key: 'offHeapMb',
    part: 'offheap',
    code: 'oh',
    type: 'number',
    label: 'Off-heap memory',
    property: 'spark.memory.offHeap.size',
    unit: 'MB',
    min: 0,
    max: 24576 * 1024,
    step: 512,
    integer: true,
    help: '0 leaves off-heap memory off. Any other value is added to the container on top of the heap, so the heap shrinks to make room.',
    sources: ['offHeap', 'containerSum'],
  },
  {
    key: 'pysparkMemMb',
    part: 'python',
    code: 'pm',
    type: 'number',
    label: 'Memory for Python workers',
    property: 'spark.executor.pyspark.memory',
    unit: 'MB',
    min: 0,
    max: 24576 * 1024,
    step: 512,
    integer: true,
    show: (i) => i.language === 'python',
    help: '0 leaves it unset, and Python workers share the non-heap memory. Any other value caps Python at that size and is added to the container.',
    sources: ['pysparkMemory', 'pysparkInOverhead'],
  },
  {
    key: 'memoryFraction',
    part: 'unified',
    code: 'mf',
    type: 'number',
    label: 'Heap share for execution and storage',
    property: 'spark.memory.fraction',
    min: 0.1,
    max: 0.95,
    step: 0.05,
    help: 'The rest of the heap is kept for your own objects and Spark metadata. The docs advise leaving the default, 0.6.',
    sources: ['memoryFraction', 'fractionsLeaveDefault'],
  },
  {
    key: 'storageFraction',
    part: 'storage',
    code: 'sf',
    type: 'number',
    label: 'Part protected for cached data',
    property: 'spark.memory.storageFraction',
    min: 0,
    max: 1,
    step: 0.05,
    help: 'Cached blocks inside this part are never evicted to make room for execution. The docs advise leaving the default, 0.5.',
    sources: ['storageFraction', 'fractionsLeaveDefault'],
  },
  {
    key: 'language',
    part: 'overhead',
    code: 'l',
    type: 'choice',
    label: 'Written in',
    options: [
      { value: 'jvm', label: 'Scala, Java, SQL' },
      { value: 'python', label: 'Python' },
    ],
    help: 'Python runs worker processes outside the JVM, so each executor needs more non-heap memory.',
    sources: ['overheadNonJvm', 'pysparkInOverhead'],
  },
  {
    key: 'taskKind',
    part: 'tasks',
    code: 'tk',
    type: 'choice',
    label: 'Tasks mostly',
    options: [
      { value: 'cpu', label: 'Compute' },
      { value: 'io', label: 'Wait on I/O' },
    ],
    show: onYarn,
    help: 'Compute: joins, aggregations, sorting, user functions, machine learning. Each task keeps a core busy. Wait on I/O: copying files, reading and writing object storage or a database over the network, with little work on the rows. Such a task leaves its core idle much of the time. It does not change the sizes. It changes which way of counting the tool suggests for YARN, and how seriously it takes more tasks than cores on a node.',
    sources: ['gcpCalculator', 'calculatorChoice'],
  },
  {
    key: 'deployMode',
    part: 'driver',
    code: 'dm',
    type: 'choice',
    label: 'Driver',
    property: 'spark.submit.deployMode',
    options: [
      { value: 'client', label: 'Off the workers' },
      { value: 'cluster', label: 'On a worker' },
    ],
    help: (i) =>
      `Off the workers (client mode): the driver runs where the job is submitted${onGcp(i) ? ', which on Managed Service for Apache Spark is the master node or a driver node pool' : ''}. On YARN a small Application Master still takes one container on a worker. On a worker (cluster mode): the driver takes a container and executors get what is left on that node.`,
    sources: ['deployModes', 'amMemory', 'gcpDeployMode', 'gcpDriverNode'],
  },
  {
    key: 'driverMemMb',
    part: 'driver',
    code: 'dr',
    type: 'number',
    label: 'Driver memory',
    property: 'spark.driver.memory',
    unit: 'GB',
    scale: 1024,
    min: 0.5,
    max: 24576,
    step: 0.5,
    help: 'Spark uses 1 GB unless told otherwise. Raise it when the driver collects large results or plans very wide queries.',
    sources: ['driverContainer', 'driverMemoryClient'],
  },
  {
    key: 'driverCores',
    part: 'driver',
    code: 'dc',
    type: 'number',
    label: 'Driver cores',
    property: 'spark.driver.cores',
    min: 1,
    max: 1024,
    step: 1,
    integer: true,
    show: (i) => i.deployMode === 'cluster',
    help: 'Only applies when the driver runs on a worker.',
    sources: ['driverCores'],
  },
  {
    key: 'kryo',
    code: 'k',
    type: 'toggle',
    label: 'Use the Kryo serializer',
    property: 'spark.serializer',
    help: 'The docs recommend Kryo over the default Java serializer when speed matters. It affects RDD shuffles and data cached in serialized form; DataFrames use their own encoders.',
    sources: ['kryo', 'kryoScope'],
  },
  {
    key: 'dataGb',
    part: 'tasks',
    code: 'd',
    type: 'number',
    label: 'Input data size',
    unit: 'GB',
    min: 0.001,
    max: 100000000,
    step: 10,
    auto: 'optional',
    help: 'Size on disk of what one job reads. Fill it in to check whether tasks fit in memory and how many partitions to use.',
    sources: [],
  },
  {
    key: 'tasksPerCore',
    part: 'tasks',
    code: 't',
    type: 'choice',
    label: 'Partitions per core',
    options: [1, 2, 3, 4].map((n) => ({ value: n, label: String(n) })),
    help: 'More partitions than cores keeps every core busy when some tasks finish early. The Spark docs recommend 2 to 3 tasks per core. Google’s tuning guide says 3 times the vCPUs.',
    sources: ['tasksPerCore', 'partitionsPerCpu', 'gcpThreeTimesCores'],
  },
  {
    key: 'expansion',
    part: 'tasks',
    code: 'x',
    type: 'choice',
    label: 'Size in memory compared with on disk',
    options: [1, 2, 3, 5].map((n) => ({ value: n, label: `${n}×` })),
    show: hasData,
    help: 'Data takes more room in memory than on disk. The docs put a decompressed block at 2 or 3 times its size on disk. To know your real figure, cache a sample and read its size on the Storage page of the Spark UI.',
    sources: ['blockExpansion', 'measureInStorageTab'],
  },
  {
    key: 'skew',
    part: 'tasks',
    code: 'sk',
    type: 'choice',
    label: 'Skew: largest partition after a join',
    options: SKEW_CHOICES.map((n) => ({ value: n, label: n === 1 ? 'none' : `${n}×` })),
    show: hasData,
    help: 'How much larger the biggest partition after a join or group-by is than a typical one. None means every partition is about the same size. A few very common keys cause skew. The task that gets the big partition needs that much more memory. In a join, adaptive execution splits a partition that is over 5 times the typical size and over 256 MB. In a group-by or a window it does not.',
    sources: ['aqeSkewJoin', 'aqeSkewFactor', 'aqeSkewThreshold', 'taskMemoryShare'],
  },
  {
    key: 'cacheData',
    part: 'storage',
    code: 'ca',
    type: 'toggle',
    label: 'Cache the input in memory',
    show: hasData,
    help: 'Turn this on if the job calls cache() or persist() on the data it reads. The tool then checks that the data fits in storage memory across all executors.',
    sources: ['storageFraction', 'executionEvictsStorage'],
  },
  {
    key: 'maxPartitionMb',
    part: 'tasks',
    code: 'p',
    type: 'number',
    label: 'Largest partition read',
    property: 'spark.sql.files.maxPartitionBytes',
    unit: 'MB',
    min: 1,
    max: 65536,
    step: 16,
    integer: true,
    show: hasData,
    help: 'The most data Spark packs into one partition when it reads files. 128 MB is the default.',
    sources: ['maxPartitionBytes', 'fileSplitSize'],
  },
  {
    key: 'taskSeconds',
    part: 'tasks',
    code: 'ts',
    type: 'number',
    label: 'Seconds per task',
    unit: 's',
    min: 0.1,
    max: 86400,
    step: 5,
    auto: 'optional',
    show: hasData,
    help: 'How long one task takes in a real run. Read the median task duration of the scan stage in the Spark UI. With it the tool turns rounds of tasks into a time. Without it the tool gives no time, because nothing in the documentation predicts one.',
    sources: ['timeNotPredicted', 'shortTasks'],
  },
];

/** @type {Group[]} */
export const GROUPS = [
  {
    id: 'cluster',
    title: 'Cluster',
    fields: ['manager', 'workers', 'nodeCores', 'nodeMemGb', 'calculator'],
    more: ['sharedCluster', 'usableMemMb', 'usableCores', 'minAllocMb', 'maxAllocMb', 'maxAllocVcores'],
  },
  {
    id: 'data',
    title: 'Data',
    note: 'Optional',
    fields: ['dataGb', 'tasksPerCore', 'expansion', 'skew', 'cacheData'],
    more: ['maxPartitionMb', 'taskSeconds'],
  },
  {
    id: 'executors',
    title: 'Executors',
    fields: ['executorCores', 'executorMemMb', 'executorCount', 'dynamicAllocation', 'minExecutors'],
    more: ['overheadFactor', 'minOverheadMb', 'offHeapMb', 'pysparkMemMb', 'memoryFraction', 'storageFraction'],
  },
  {
    id: 'application',
    title: 'Application',
    fields: ['language', 'taskKind', 'deployMode', 'driverMemMb', 'driverCores'],
    more: ['kryo'],
  },
];

/** Node sizes offered as one-click presets: [cores, GB]. */
export const NODE_PRESETS = /** @type {const} */ ([
  [4, 16],
  [8, 32],
  [16, 64],
  [32, 128],
  [64, 256],
]);

/** @type {Map<InputKey, Field>} */
const BY_KEY = new Map(FIELDS.map((field) => [field.key, field]));

/**
 * @param {InputKey} key
 * @returns {Field}
 */
export function fieldFor(key) {
  const field = BY_KEY.get(key);
  if (!field) throw new Error(`No field for ${key}`);
  return field;
}

/**
 * @template T
 * @param {T | ((i: Inputs) => T)} value
 * @param {Inputs} inputs
 * @returns {T}
 */
export function resolveText(value, inputs) {
  return typeof value === 'function' ? /** @type {(i: Inputs) => T} */ (value)(inputs) : value;
}

/**
 * Coerces one raw value to a legal value for a field, or returns undefined when it cannot.
 * null is legal only for fields that have an "auto" state.
 * @param {Field} field
 * @param {unknown} raw
 * @returns {string | number | boolean | null | undefined}
 */
export function coerce(field, raw) {
  if (field.type === 'toggle') {
    if (typeof raw === 'boolean') return raw;
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return undefined;
  }
  if (field.type === 'choice') {
    const match = field.options.find((option) => String(option.value) === String(raw));
    return match ? match.value : undefined;
  }
  if (raw === null || raw === '') return field.auto ? null : undefined;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return undefined;
  const scale = field.scale ?? 1;
  const clamped = Math.min(field.max * scale, Math.max(field.min * scale, n));
  return field.integer || scale !== 1 ? Math.round(clamped) : Number(clamped.toFixed(field.decimals ?? 4));
}

/**
 * Builds a complete, legal Inputs object from anything (a share link, saved data, a patch).
 * Unknown keys are dropped and illegal values fall back to the default.
 * @param {Record<string, unknown>} raw
 * @returns {Inputs}
 */
export function sanitize(raw) {
  /** @type {Record<string, unknown>} */
  const out = { ...DEFAULT_INPUTS };
  for (const field of FIELDS) {
    if (!(field.key in raw)) continue;
    const value = coerce(field, raw[field.key]);
    if (value !== undefined) out[field.key] = value;
  }
  const inputs = /** @type {Inputs} */ (/** @type {unknown} */ (out));
  // Some fields take decimals on one platform only. This runs last because it needs the platform.
  for (const field of FIELDS) {
    const value = out[field.key];
    if (field.type === 'number' && field.whole?.(inputs) && typeof value === 'number') {
      out[field.key] = Math.max(field.min, Math.round(value));
    }
  }
  return inputs;
}

/**
 * Value as shown to a person, for undo messages and the comparison table.
 * @param {Field} field
 * @param {Inputs} inputs
 * @returns {string}
 */
export function displayValue(field, inputs) {
  const value = inputs[field.key];
  if (field.type === 'toggle') return value ? 'On' : 'Off';
  if (field.type === 'choice') {
    return field.options.find((option) => option.value === value)?.label ?? String(value);
  }
  if (value === null) return field.type === 'number' && field.auto === 'optional' ? 'Not set' : 'Auto';
  const shown = Number((/** @type {number} */ (value) / (field.scale ?? 1)).toFixed(2));
  return field.unit ? `${shown} ${field.unit}` : String(shown);
}

/** Defaults that differ by platform. Switching platform moves an input only if it still has the old platform's default. */
/** @type {Record<Inputs['manager'], Pick<Inputs, 'dynamicAllocation' | 'tasksPerCore' | 'calculator'>>} */
export const PLATFORM_DEFAULTS = {
  gcp: { dynamicAllocation: true, tasksPerCore: GCP.tasksPerCore, calculator: CALCULATOR_DEFAULTS.gcp },
  yarn: {
    dynamicAllocation: DEFAULT_INPUTS.dynamicAllocation,
    tasksPerCore: DEFAULT_INPUTS.tasksPerCore,
    calculator: CALCULATOR_DEFAULTS.yarn,
  },
  // Kubernetes has no such setting. Keeping the YARN value means a switch back changes nothing.
  k8s: {
    dynamicAllocation: DEFAULT_INPUTS.dynamicAllocation,
    tasksPerCore: DEFAULT_INPUTS.tasksPerCore,
    calculator: CALCULATOR_DEFAULTS.yarn,
  },
};

/**
 * The change to apply when the user picks another platform.
 * @param {Inputs} inputs
 * @param {Inputs['manager']} to
 * @returns {Partial<Inputs>}
 */
export function switchPlatform(inputs, to) {
  const from = PLATFORM_DEFAULTS[inputs.manager];
  const target = PLATFORM_DEFAULTS[to];
  /** @type {Partial<Inputs>} */
  const patch = { manager: to };
  if (inputs.dynamicAllocation === from.dynamicAllocation) patch.dynamicAllocation = target.dynamicAllocation;
  if (inputs.tasksPerCore === from.tasksPerCore) patch.tasksPerCore = target.tasksPerCore;
  if (inputs.calculator === from.calculator && target.calculator !== inputs.calculator) patch.calculator = target.calculator;
  return patch;
}

/**
 * The inputs that decide each part of the picture. The details panel shows them next to the
 * explanation, so the reason and the control are in one place.
 * @type {Record<PartId, InputKey[]>}
 */
export const INPUTS_FOR_PART = {
  cluster: ['workers', 'executorCount', 'dynamicAllocation', 'minExecutors'],
  node: ['nodeCores', 'nodeMemGb', 'usableCores', 'calculator', 'sharedCluster'],
  system: ['usableMemMb'],
  idle: ['executorMemMb', 'executorCores', 'maxAllocMb'],
  container: ['executorMemMb', 'executorCores', 'maxAllocMb', 'maxAllocVcores'],
  driver: ['deployMode', 'driverMemMb', 'driverCores'],
  heap: ['executorMemMb'],
  unified: ['memoryFraction'],
  execution: ['memoryFraction', 'storageFraction', 'executorCores'],
  storage: ['storageFraction', 'cacheData'],
  user: ['memoryFraction'],
  reserved: [],
  overhead: ['overheadFactor', 'minOverheadMb', 'language'],
  offheap: ['offHeapMb'],
  python: ['language', 'pysparkMemMb'],
  rounding: ['minAllocMb'],
  tasks: ['executorCores', 'taskKind', 'dataGb', 'tasksPerCore', 'maxPartitionMb', 'expansion', 'skew'],
};

/**
 * The inputs to offer beside the explanation of one part, for the state the page is in.
 * @param {PartId} part
 * @param {Inputs} inputs
 * @returns {InputKey[]}
 */
export function inputsForPart(part, inputs) {
  const keys = INPUTS_FOR_PART[part];
  // On YARN in client mode this part is the Application Master. Driver memory sizes the driver, which
  // runs off the workers, so it would change nothing in the box the user clicked.
  if (part === 'driver' && onYarn(inputs) && inputs.deployMode === 'client') {
    return keys.filter((key) => key !== 'driverMemMb');
  }
  return keys;
}

/** Settings that are worked out from an input that does not carry their name. */
/** @type {Record<string, InputKey[]>} */
const INPUTS_FOR_SETTING = {
  'spark.executor.instances': ['executorCount'],
  'spark.dynamicAllocation.maxExecutors': ['executorCount'],
  'spark.dynamicAllocation.shuffleTracking.enabled': ['dynamicAllocation'],
  'spark.memory.offHeap.enabled': ['offHeapMb'],
  'spark.default.parallelism': ['tasksPerCore'],
  'spark.sql.shuffle.partitions': ['tasksPerCore', 'dataGb'],
};

/**
 * The inputs that produce one Spark setting.
 * @param {string} key  Spark property name
 * @param {Inputs} inputs
 * @returns {InputKey[]}
 */
export function inputsForSetting(key, inputs) {
  const named = INPUTS_FOR_SETTING[key];
  if (named) return named;
  return FIELDS.filter((field) => field.property && resolveText(field.property, inputs) === key).map((field) => field.key);
}
