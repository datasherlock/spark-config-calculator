// @ts-check
/**
 * Turns a calculation into things a person reads: the settings to apply, each with its reason
 * and sources, and the checks that flag risks. Pure.
 */
import { GCP, SPARK, AUTO_CORES_CAP, calculate } from './engine.js';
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
 * @typedef {Object} Check
 * @property {string} id
 * @property {Level} level
 * @property {string} title
 * @property {string} text
 * @property {SourceId[]} sources
 * @property {{ label: string, patch: Partial<Inputs> }} [fix]
 */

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
  const idleText = idle > 0 ? `leaves ${plural(idle, 'core')} idle` : 'leaves no core idle';
  settings.push({
    key: 'spark.executor.cores',
    value: String(r.executorCores),
    label: 'Cores per executor',
    why:
      inputs.executorCores == null
        ? `A node offers ${plural(r.usableCores, 'core')}. ${plural(r.executorCores, 'core')} per executor gives ${plural(layout.perNodeByCores, 'executor')} per node and ${idleText}. The Spark docs prescribe no number, so the tool takes the size from 2 to ${AUTO_CORES_CAP} that wastes the fewest cores.`
        : `You chose this. A node offers ${plural(r.usableCores, 'core')}, so cores allow ${plural(layout.perNodeByCores, 'executor')} per node, which ${idleText}.`,
    sources: ['executorCoresDefault', 'executorCoresNoRule'],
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
      ? ` YARN rounds the request of ${mbExact(executor.requestMb)} up to ${mbExact(executor.containerMb)}.`
      : '';
  settings.push({
    key: 'spark.executor.memory',
    value: jvmMemory(executor.heapMb),
    label: 'Memory per executor',
    why:
      inputs.executorMemMb == null
        ? `A node offers ${mbExact(r.usableMemMb)}. Shared by ${plural(layout.perNode, 'executor')}, each ${containerWord} may use ${mbExact(executor.budgetMb)}${stepNote}. The ${containerWord} holds the heap + ${extras}. ${mbExact(executor.heapMb)} is the largest heap that fits.${rounding}`
        : `You chose this. With ${extras} the request is ${mbExact(executor.requestMb)}.${rounding} A node offers ${mbExact(r.usableMemMb)}, so memory allows ${plural(layout.perNodeByMem, 'executor')} per node.`,
    sources: onYarn ? ['containerSum', 'yarnMinAllocation', 'yarnRoundUp'] : ['containerSum'],
    isDefault: executor.heapMb === 1024,
  });

  // Overhead
  const factorShare = Math.trunc(r.overheadFactor * executor.heapMb);
  settings.push({
    key: 'spark.executor.memoryOverheadFactor',
    value: trim(r.overheadFactor, 2),
    label: 'Non-heap memory per executor',
    why: `${trim(r.overheadFactor * 100, 0)}% of the heap is ${mbExact(factorShare)}; the minimum is ${mbExact(r.minOverheadMb)}. Spark takes the larger: ${mbExact(executor.overheadMb)}. ${
      inputs.overheadFactor == null
        ? `${trim(r.overheadFactor, 2)} is Spark's default for ${inputs.language === 'python' && !onYarn ? 'Python on Kubernetes' : 'this setup'}.`
        : 'You chose this factor.'
    }`,
    sources: ['overheadPurpose', 'overheadFactor', 'overheadFormula'],
    isDefault: r.overheadFactor === r.defaultOverheadFactor,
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
      ? `${plural(layout.perNode, 'executor')} fit on a node and there are ${plural(r.workers, 'node')}.${driverNote} That makes ${int(layout.maxExecutors)}.`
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
        why: `${countWhy} Without a ceiling Spark may ask for more than the cluster holds.`,
        sources: ['dynamicAllocationMax'],
        isDefault: false,
      },
      {
        key: 'spark.dynamicAllocation.minExecutors',
        value: String(Math.min(inputs.minExecutors, layout.executors)),
        label: 'Executors kept when idle',
        why:
          inputs.minExecutors === 0
            ? 'Spark’s default. The job starts with no executors, asks for more while tasks wait, and gives each one back after 60 seconds without work.'
            : `You chose this. Spark starts the job with this many and never goes below it.${
                inputs.minExecutors > layout.executors ? ` It is held to the most Spark may request, ${int(layout.executors)}.` : ''
              }`,
        sources: ['dynamicAllocationMin'],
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
        : 'You chose this. In client mode it must be passed on the command line or in spark-defaults.conf, because the driver has already started by the time your code runs.',
    sources: ['driverContainer', 'driverMemoryClient'],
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
  const { inputs, resolved: r, executor, layout, usage, workload } = result;
  /** @type {Check[]} */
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
          text: `You asked for ${plural(r.executorCores, 'core')} per executor, and a node offers ${int(r.usableCores)}.${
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
          text: `YARN rejects any container above ${mbExact(r.maxAllocMb)}.`,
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
      case 'driver-no-fit':
        checks.push({
          id: blocker.id,
          level: 'error',
          title: 'The driver does not fit on a node',
          text: `The driver ${containerWord} is larger than the ${mbExact(r.usableMemMb)} a node offers. Lower the driver memory or run the driver where you submit the job.`,
          sources: ['driverContainer'],
          fix: { label: 'Run the driver where you submit', patch: { deployMode: 'client' } },
        });
        break;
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
  if (!executor || !layout || !usage) return checks;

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
        ? `${int(layout.busiestNodeTasks)} tasks will share ${plural(r.usableCores, 'core')} on a node`
        : `YARN may put ${int(layout.busiestNodeTasks)} tasks on a node with ${plural(r.usableCores, 'core')}`,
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
      text: `${advice.why} ${advice.effect} ${advice.how}`,
      sources: advice.sources,
      fix: { label: 'Plan for a cluster that counts cores', patch: { calculator: 'dominant' } },
    });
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
      title: `${plural(layout.idleCoresPerNode, 'core')} per node will sit idle`,
      text: byMemory
        ? `Memory fits ${plural(layout.perNodeByMem, 'executor')} per node while cores would allow ${int(layout.perNodeByCores)}.`
        : `${plural(layout.perNode, 'executor')} × ${plural(r.executorCores, 'core')} uses ${int(layout.perNode * r.executorCores)} of ${int(r.usableCores)} cores.`,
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

  if (r.usableMemMb > r.ramMb * SPARK.maxShareOfRam + 1) {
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
      text: `${int(r.usableCores)} cores are offered on a node with ${int(r.nodeCores)}. Tasks will share physical CPUs.`,
      sources: ['yarnNodeCores'],
    });
  }

  if (inputs.language === 'python' && onYarn && inputs.pysparkMemMb === 0 && r.overheadFactor < SPARK.overheadFactorNonJvmK8s) {
    checks.push({
      id: 'python-overhead',
      level: 'warn',
      title: 'Python workers have little room',
      text: `Python workers live in the non-heap memory, which is ${mbExact(executor.overheadMb)} per executor here. On Kubernetes Spark raises the factor to 0.40 for Python for this reason; on YARN it stays at 0.10 unless you change it.`,
      sources: ['pysparkInOverhead', 'overheadNonJvm', 'overheadFactor'],
      fix: { label: 'Use 0.40', patch: { overheadFactor: SPARK.overheadFactorNonJvmK8s } },
    });
  }

  if (inputs.memoryFraction !== SPARK.memoryFraction || inputs.storageFraction !== SPARK.storageFraction) {
    checks.push({
      id: 'fractions-changed',
      level: 'info',
      title: 'The heap split is not the default',
      text: 'The docs say most workloads should leave both fractions alone.',
      sources: ['fractionsLeaveDefault'],
      fix: {
        label: 'Restore the defaults',
        patch: { memoryFraction: SPARK.memoryFraction, storageFraction: SPARK.storageFraction },
      },
    });
  }

  if (workload) {
    // Fewer cores alone would shrink the executor with them. Keeping its memory is what raises each task's share.
    /** @type {Check['fix']} */
    const fewerTasks =
      r.executorCores > 1
        ? {
            label: `Run ${plural(r.executorCores - 1, 'task')} per executor, keep its ${size(executor.heapMb)}`,
            patch: { executorCores: r.executorCores - 1, executorMemMb: executor.heapMb },
          }
        : undefined;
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
        title: 'A task may need more memory than its share',
        text: `One input partition of ${size(workload.splitMb)} grows to about ${size(workload.taskNeedMb)} in memory. With ${plural(r.executorCores, 'task')} running at once, each can count on about ${size(workload.taskShareMb)} of the executor’s working memory. Beyond that Spark spills to disk, or fails if the data cannot be spilled. This is a rough estimate.`,
        sources: ['blockExpansion', 'unifiedMemory', 'taskMemoryShare', 'smallerTasks'],
        ...(fix ? { fix } : {}),
      });
    }
    if (workload.shuffleNeedMb > workload.taskShareMb) {
      const skewed = inputs.skew > 1 ? `, and the largest is ${int(inputs.skew)} times that` : '';
      checks.push({
        id: 'shuffle-memory',
        level: 'warn',
        title: 'A task after a join or group-by may need more memory than its share',
        text: `A typical partition after a shuffle is about ${size(workload.shufflePartitionMb)}${skewed}. In memory the task that handles it needs about ${size(workload.shuffleNeedMb)}, and a task can count on at most ${size(workload.taskShareMb)}. Beyond that Spark spills to disk, or fails if the operation cannot spill. Adaptive execution splits skewed partitions in sort-merge joins, not elsewhere. This assumes the shuffle carries as much data as the input.`,
        sources: ['taskMemoryShare', 'aqeSkewJoin', 'shuffleEstimate'],
        ...(fewerTasks ? { fix: fewerTasks } : {}),
      });
    } else if (workload.fits && workload.level === 'tight') {
      checks.push({
        id: 'task-tight',
        level: 'info',
        title: 'Tasks fit, unless they all peak at once',
        text: `The largest task needs about ${size(workload.worstNeedMb)}. With ${plural(r.executorCores, 'task')} running, each is sure of ${size(workload.guaranteedMb)} and can take up to ${size(workload.taskShareMb)} when the others use less. Expect some spilling to disk under load.`,
        sources: ['taskMemoryShare'],
      });
    }
    if (workload.cache && workload.cache.level !== 'fits') {
      const { needMb, protectedMb, poolMb, level } = workload.cache;
      checks.push(
        level === 'over'
          ? {
              id: 'cache-fit',
              level: 'warn',
              title: 'The cached data does not fit in memory',
              text: `The input is about ${size(needMb)} in memory. All ${plural(layout.placed, 'executor')} together have ${size(poolMb)} for execution and storage. With the default storage level, partitions that do not fit are recomputed every time they are needed.`,
              sources: ['cacheNotFit', 'unifiedMemory'],
            }
          : {
              id: 'cache-tight',
              level: 'info',
              title: 'The cached data fits only while execution is quiet',
              text: `The input is about ${size(needMb)} in memory. Only ${size(protectedMb)} of storage is protected. When shuffles and joins need memory, they push cached blocks out until storage is down to that.`,
              sources: ['executionEvictsStorage', 'storageFraction'],
            },
      );
    }
    if (workload.splitMb < inputs.maxPartitionMb) {
      checks.push({
        id: 'split-by-cores',
        level: 'info',
        title: `Spark will read in ${size(workload.splitMb)} partitions, not ${size(inputs.maxPartitionMb)}`,
        text: `The data is small for this cluster: ${size(workload.dataMb)} over ${int(usage.taskCores)} cores is ${size(workload.bytesPerCoreMb)} per core, and Spark shrinks partitions so every core gets one.`,
        sources: ['fileSplitSize'],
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
    return { fix: { label: 'Let the tool pick the memory', patch: { executorMemMb: null } } };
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
