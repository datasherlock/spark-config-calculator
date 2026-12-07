// @ts-check
/**
 * Sizing maths for Spark executors. Pure functions: no DOM, no I/O.
 * Every memory value is in MiB unless the name says otherwise.
 * Each constant below is traceable to an entry in sources.js.
 */

/** Values stated in the Spark 4.3.0 documentation or source. */
export const SPARK = Object.freeze({
  /** tuning.html: M is a fraction of "(JVM heap space - 300MiB)". */
  reservedMb: 300,
  /** configuration.html, spark.executor.memory: "with minimum value 450m". */
  minExecutorMemMb: 450,
  /** configuration.html, spark.executor.minMemoryOverhead default. */
  minOverheadMb: 384,
  /** configuration.html, spark.executor.memoryOverheadFactor default. */
  overheadFactor: 0.1,
  /** Same entry: Kubernetes non-JVM jobs default to 0.40. */
  overheadFactorNonJvmK8s: 0.4,
  memoryFraction: 0.6,
  storageFraction: 0.5,
  /** running-on-yarn.html, spark.yarn.am.memory / am.cores / am.memoryOverhead. */
  amMemMb: 512,
  amCores: 1,
  amOverheadFactor: 0.1,
  amMinOverheadMb: 384,
  driverMemMb: 1024,
  driverCores: 1,
  driverOverheadFactor: 0.1,
  driverMinOverheadMb: 384,
  /** sql-performance-tuning.html defaults. */
  maxPartitionMb: 128,
  openCostMb: 4,
  advisoryPartitionMb: 64,
  shufflePartitions: 200,
  /** hardware-provisioning.html: "at most 75% of the memory for Spark". */
  maxShareOfRam: 0.75,
  /** tuning.html: compressed pointers apply below 32 GiB. */
  compressedPointerLimitMb: 32 * 1024,
  /** hardware-provisioning.html: JVM "does not always behave well with more than 200 GiB". */
  largeHeapLimitMb: 200 * 1024,
  /** configuration.html, spark.sql.adaptive.skewJoin.skewedPartitionFactor default. */
  skewFactor: 5,
  /** configuration.html, spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes default (256MB). */
  skewThresholdMb: 256,
});

/** yarn-default.xml: yarn.scheduler.minimum-allocation-mb default. */
export const YARN_MIN_ALLOC_MB = 1024;

/**
 * Managed Service for Apache Spark on clusters (formerly Dataproc on Compute Engine).
 * Values stated in its tuning guide; they differ from open-source Spark's defaults.
 */
export const GCP = Object.freeze({
  shufflePartitions: 1000,
  tasksPerCore: 3,
});

/**
 * What YARN's Capacity Scheduler counts when it places containers on a node.
 * 'default' is Hadoop's DefaultResourceCalculator: memory only.
 * 'dominant' is the DominantResourceCalculator: memory and cores.
 * Hadoop ships with 'default'. Managed Service for Apache Spark uses 'dominant' from image 2.2.
 */
export const CALCULATOR_DEFAULTS = Object.freeze({
  yarn: /** @type {Calculator} */ ('default'),
  gcp: /** @type {Calculator} */ ('dominant'),
});

/** Upper bound of the convention used when picking cores per executor. Not from the Spark docs. */
export const AUTO_CORES_CAP = 5;

/**
 * @typedef {'gcp' | 'yarn' | 'k8s'} Manager  gcp is YARN as run by Managed Service for Apache Spark
 * @typedef {'jvm' | 'python'} Language
 * @typedef {'client' | 'cluster'} DeployMode
 * @typedef {'default' | 'dominant'} Calculator  default = memory only, dominant = memory and cores
 * @typedef {'cpu' | 'io'} TaskKind  what tasks spend their time on: computing, or waiting for storage and network
 *
 * @typedef {Object} Inputs
 * @property {Manager} manager
 * @property {number} workers
 * @property {number} nodeCores
 * @property {number} nodeMemGb
 * @property {number | null} usableMemMb  null = 75% of node memory
 * @property {number | null} usableCores  null = all node cores; may be a fraction (Kubernetes allocatable CPU)
 * @property {number} minAllocMb          YARN only
 * @property {number | null} maxAllocMb   YARN only, null = usable memory per node
 * @property {number | null} maxAllocVcores  YARN only, null = usable cores per node
 * @property {Calculator} calculator      YARN only
 * @property {boolean} sharedCluster      other jobs run on the cluster at the same time
 * @property {TaskKind} taskKind
 * @property {number | null} executorCores null = picked by autoExecutorCores
 * @property {number | null} executorMemMb null = largest heap that fills the node
 * @property {number | null} executorCount null = as many as fit
 * @property {boolean} dynamicAllocation
 * @property {number} minExecutors  executors kept even when idle, with dynamic allocation
 * @property {Language} language
 * @property {number | null} overheadFactor null = Spark default for the manager and language
 * @property {number} minOverheadMb
 * @property {number} offHeapMb
 * @property {number} pysparkMemMb
 * @property {number} memoryFraction
 * @property {number} storageFraction
 * @property {DeployMode} deployMode
 * @property {number} driverMemMb
 * @property {number} driverCores
 * @property {number | null} dataGb       null = no data check
 * @property {number} expansion
 * @property {number} maxPartitionMb
 * @property {number} tasksPerCore
 * @property {number} skew             largest shuffle partition, as a multiple of a typical one
 * @property {boolean} cacheData       the job caches its input in memory
 * @property {number | null} taskSeconds  measured time of one task, null = unknown
 * @property {boolean} kryo
 */

/** @type {Readonly<Inputs>} */
export const DEFAULT_INPUTS = Object.freeze({
  manager: 'yarn',
  workers: 10,
  nodeCores: 16,
  nodeMemGb: 64,
  usableMemMb: null,
  usableCores: null,
  minAllocMb: YARN_MIN_ALLOC_MB,
  maxAllocMb: null,
  maxAllocVcores: null,
  calculator: CALCULATOR_DEFAULTS.yarn,
  sharedCluster: false,
  taskKind: 'cpu',
  executorCores: null,
  executorMemMb: null,
  executorCount: null,
  dynamicAllocation: false,
  minExecutors: 0,
  language: 'jvm',
  overheadFactor: null,
  minOverheadMb: SPARK.minOverheadMb,
  offHeapMb: 0,
  pysparkMemMb: 0,
  memoryFraction: SPARK.memoryFraction,
  storageFraction: SPARK.storageFraction,
  deployMode: 'client',
  driverMemMb: SPARK.driverMemMb,
  driverCores: SPARK.driverCores,
  dataGb: null,
  expansion: 3,
  maxPartitionMb: SPARK.maxPartitionMb,
  tasksPerCore: 2,
  skew: 1,
  cacheData: false,
  taskSeconds: null,
  kryo: true,
});

/**
 * @typedef {Object} Resolved  Inputs with every "auto" value filled in.
 * @property {Manager} manager
 * @property {boolean} onYarn
 * @property {number} workers
 * @property {number} ramMb
 * @property {number} nodeCores
 * @property {number} usableMemMb
 * @property {number} usableCores
 * @property {number} stepMb      container size increment (1 outside YARN)
 * @property {number} maxAllocMb
 * @property {number} maxAllocVcores  most cores one container may ask for
 * @property {boolean} countsCores   the scheduler counts cores when it places executors on a node
 * @property {number} executorCores
 * @property {number | null} autoCoresBeforeHeapRule  the automatic pick before it was lowered to keep the heap under 32 GB, else null
 * @property {number} overheadFactor
 * @property {number} defaultOverheadFactor
 * @property {number} minOverheadMb
 * @property {number} offHeapMb
 * @property {number} pysparkMemMb  0 unless the application is Python
 * @property {number} memoryFraction
 * @property {number} storageFraction
 *
 * @typedef {Object} Regions
 * @property {number} reservedMb
 * @property {number} userMb
 * @property {number} unifiedMb
 * @property {number} storageMb
 * @property {number} executionMb
 *
 * @typedef {Object} ExecutorPlan
 * @property {number} cores
 * @property {number} heapMb
 * @property {number} overheadMb
 * @property {number} offHeapMb
 * @property {number} pysparkMb
 * @property {number} requestMb    what Spark asks the cluster manager for
 * @property {number} containerMb  what the cluster manager hands out
 * @property {number} budgetMb     share of the node this executor may take
 * @property {boolean} cappedByMaxAlloc
 * @property {Regions} regions
 * @property {number} taskShareMb  unified memory divided by concurrent tasks
 *
 * @typedef {Object} DriverPlan
 * @property {'am' | 'driver'} kind
 * @property {number} memMb
 * @property {number} overheadMb
 * @property {number} requestMb
 * @property {number} containerMb
 * @property {number} cores
 *
 * @typedef {Object} Layout
 * @property {number} perNode        executors per node in the plan: one task per core
 * @property {number} perNodeByCores
 * @property {number} perNodeByMem
 * @property {number} perNodeLimit   executors the scheduler would put on one node; above perNode when cores are not counted
 * @property {number} onDriverNode
 * @property {number} onDriverNodeLimit
 * @property {number} maxExecutors   executors the plan has room for
 * @property {number} schedulerMax   executors the scheduler would place before it runs out
 * @property {number} executors      what will be requested
 * @property {number} placed         what the cluster can actually hold
 * @property {number} busiestNodeTasks  tasks that can end up on one node, at worst
 * @property {Oversubscription} oversubscription
 * @property {number} idleMemPerNodeMb
 * @property {number} idleCoresPerNode
 * @property {boolean} sizedForDriver  every executor was made a little smaller so the driver's node holds as many as the others
 * @property {boolean} driverCoreCounted  the driver's or Application Master's cores are part of coresUsed
 *
 * @typedef {'none' | 'possible' | 'certain'} Oversubscription
 *   possible: the scheduler may put more tasks on a node than it has cores; certain: it has to
 *
 * @typedef {Object} Usage
 * @property {number} memUsedMb
 * @property {number} memTotalMb
 * @property {number} coresUsed
 * @property {number} coresTotal
 * @property {number} taskCores  cores that run tasks
 *
 * @typedef {Object} Parallelism
 * @property {number} defaultParallelism
 * @property {number} shufflePartitions
 * @property {number} byCores
 * @property {number} byData
 *
 * @typedef {Object} Workload
 * @property {number} dataMb
 * @property {number} splitMb          largest input partition Spark will build
 * @property {number} bytesPerCoreMb   the input divided by spark.default.parallelism (Spark's name for it is bytesPerCore)
 * @property {number} readPartitions
 * @property {number} taskNeedMb
 * @property {number} taskShareMb
 * @property {boolean} fits
 * @property {number} largestSafeSplitMb
 * @property {number} partitionsPerCore
 * @property {number} guaranteedMb     memory a task is sure of before it must spill
 * @property {number} shufflePartitionMb  size of a typical shuffle partition, if the shuffle is as large as the input
 * @property {number} shuffleNeedMb    memory the largest shuffle task needs, skew included
 * @property {number} worstNeedMb      the larger of the scan task and the shuffle task
 * @property {boolean} aqeSplitsSkew   the largest shuffle partition passes both of adaptive execution's skew tests for a join
 * @property {'scan' | 'shuffle'} worstStage
 * @property {FitLevel} level           for the largest task as it stands, which is what a group-by or a window runs
 * @property {FitLevel} levelInJoin     the same in a join: when adaptive execution splits the skewed partition, a typical one is the largest
 * @property {number} scanRounds       times the whole cluster must be filled with tasks to read the input
 * @property {number} shuffleRounds
 * @property {number | null} scanSeconds  scanRounds x taskSeconds
 * @property {CacheFit | null} cache
 *
 * @typedef {'fits' | 'tight' | 'over'} FitLevel
 *
 * @typedef {Object} CacheFit
 * @property {number} needMb       the input, grown to its size in memory
 * @property {number} protectedMb  storage memory that execution cannot take back, over all executors
 * @property {number} poolMb       all execution and storage memory, over all executors
 * @property {number} heldMb       on one executor, cached blocks that execution cannot push out once the cache is full
 * @property {number} taskShareMb  the most one task can take with that much held by the cache
 * @property {number} guaranteedMb memory a task is sure of (1 / 2N) once that much is held by the cache
 * @property {FitLevel} level
 *
 * @typedef {'no-cores' | 'above-max-vcores' | 'no-fit' | 'heap-too-small' | 'above-max-alloc' | 'driver-no-cores' | 'driver-above-max-vcores' | 'driver-no-fit' | 'no-executors'} BlockerId
 * @typedef {{ id: BlockerId }} Blocker
 *
 * @typedef {Object} Result
 * @property {Inputs} inputs
 * @property {Resolved} resolved
 * @property {Blocker[]} blockers
 * @property {ExecutorPlan | null} executor
 * @property {DriverPlan | null} driver
 * @property {Layout | null} layout
 * @property {Usage | null} usage
 * @property {Parallelism | null} parallelism
 * @property {Workload | null} workload
 */

/**
 * Cores per executor when the user leaves it on auto.
 * The Spark docs give no rule (the YARN default is 1). This picks, from 2 to
 * AUTO_CORES_CAP, the size that leaves the fewest cores idle; ties go to the larger size.
 * @param {number} usableCores
 * @param {number} [most]  largest size the cluster manager accepts
 * @returns {number}
 */
export function autoExecutorCores(usableCores, most = AUTO_CORES_CAP) {
  const cores = Math.max(1, Math.floor(usableCores));
  const high = Math.min(AUTO_CORES_CAP, cores, Math.max(1, Math.floor(most)));
  const low = Math.min(2, high);
  let best = low;
  for (let k = low; k <= high; k++) {
    if (cores % k <= cores % best) best = k;
  }
  return best;
}

/**
 * Spark's overhead rule: max(factor * heap, minimum), truncated to whole MiB.
 * Source: ResourceProfile.calculateOverHeadMemory.
 * @param {number} heapMb
 * @param {number} factor
 * @param {number} minMb
 */
export function overheadFor(heapMb, factor, minMb) {
  return Math.max(Math.trunc(factor * heapMb), minMb);
}

/**
 * YARN hands out memory in multiples of the minimum allocation, rounding requests up.
 * Source: Hadoop DefaultResourceCalculator.normalize.
 * @param {number} requestMb
 * @param {number} stepMb
 */
export function roundUpToStep(requestMb, stepMb) {
  if (stepMb <= 1) return Math.ceil(requestMb);
  return Math.max(stepMb, Math.ceil(requestMb / stepMb) * stepMb);
}

/**
 * @param {Inputs} inputs
 * @returns {Resolved}
 */
export function resolve(inputs) {
  const ramMb = Math.round(inputs.nodeMemGb * 1024);
  const usableMemMb = inputs.usableMemMb ?? Math.floor(ramMb * SPARK.maxShareOfRam);
  const usableCores = inputs.usableCores ?? inputs.nodeCores;
  const isYarn = inputs.manager !== 'k8s';
  const defaultOverheadFactor =
    !isYarn && inputs.language === 'python' ? SPARK.overheadFactorNonJvmK8s : SPARK.overheadFactor;
  const maxAllocVcores = isYarn ? inputs.maxAllocVcores ?? usableCores : usableCores;
  return {
    manager: inputs.manager,
    onYarn: isYarn,
    workers: inputs.workers,
    ramMb,
    nodeCores: inputs.nodeCores,
    usableMemMb,
    usableCores,
    stepMb: isYarn ? Math.max(1, inputs.minAllocMb) : 1,
    maxAllocMb: isYarn ? inputs.maxAllocMb ?? usableMemMb : usableMemMb,
    maxAllocVcores,
    // Kubernetes always counts CPU requests. YARN does only with the DominantResourceCalculator.
    countsCores: !isYarn || inputs.calculator === 'dominant',
    executorCores: inputs.executorCores ?? autoExecutorCores(usableCores, maxAllocVcores),
    autoCoresBeforeHeapRule: null,
    overheadFactor: inputs.overheadFactor ?? defaultOverheadFactor,
    defaultOverheadFactor,
    minOverheadMb: inputs.minOverheadMb,
    offHeapMb: inputs.offHeapMb,
    pysparkMemMb: inputs.language === 'python' ? inputs.pysparkMemMb : 0,
    memoryFraction: inputs.memoryFraction,
    storageFraction: inputs.storageFraction,
  };
}

/**
 * Largest heap whose container request (heap + overhead + off-heap + PySpark) fits a budget.
 * @param {number} budgetMb
 * @param {Resolved} r
 * @returns {number} 0 when nothing fits
 */
export function largestHeapWithin(budgetMb, r) {
  const available = budgetMb - r.offHeapMb - r.pysparkMemMb;
  if (available <= r.minOverheadMb) return 0;
  const total = (/** @type {number} */ heap) => heap + overheadFor(heap, r.overheadFactor, r.minOverheadMb);
  let heap = Math.floor(available / (1 + r.overheadFactor));
  while (heap > 0 && total(heap) > available) heap--;
  while (total(heap + 1) <= available) heap++;
  return heap;
}

/**
 * How the heap is divided. Source: tuning.html, Memory Management Overview.
 * @param {number} heapMb
 * @param {number} memoryFraction
 * @param {number} storageFraction
 * @returns {Regions}
 */
export function heapRegions(heapMb, memoryFraction, storageFraction) {
  const reservedMb = Math.min(SPARK.reservedMb, heapMb);
  const usable = heapMb - reservedMb;
  const unifiedMb = usable * memoryFraction;
  const storageMb = unifiedMb * storageFraction;
  return {
    reservedMb,
    userMb: usable - unifiedMb,
    unifiedMb,
    storageMb,
    executionMb: unifiedMb - storageMb,
  };
}

/**
 * What the cluster manager hands out for a request. YARN rounds up to the step, but never above its
 * largest container, which need not be a multiple of the step.
 * Source: Hadoop DefaultResourceCalculator.normalize, Math.min(roundUp(...), maximumResource.getMemorySize()).
 * @param {number} requestMb
 * @param {Resolved} r
 */
function grantedMb(requestMb, r) {
  const rounded = roundUpToStep(requestMb, r.stepMb);
  return r.onYarn ? Math.max(Math.ceil(requestMb), Math.min(rounded, r.maxAllocMb)) : rounded;
}

/**
 * @param {number} heapMb
 * @param {Resolved} r
 * @param {number} budgetMb
 * @param {boolean} cappedByMaxAlloc
 * @returns {ExecutorPlan}
 */
function planExecutor(heapMb, r, budgetMb, cappedByMaxAlloc) {
  const overheadMb = overheadFor(heapMb, r.overheadFactor, r.minOverheadMb);
  const requestMb = heapMb + overheadMb + r.offHeapMb + r.pysparkMemMb;
  const regions = heapRegions(heapMb, r.memoryFraction, r.storageFraction);
  return {
    cores: r.executorCores,
    heapMb,
    overheadMb,
    offHeapMb: r.offHeapMb,
    pysparkMb: r.pysparkMemMb,
    requestMb,
    containerMb: grantedMb(requestMb, r),
    budgetMb,
    cappedByMaxAlloc,
    regions,
    taskShareMb: regions.unifiedMb / r.executorCores,
  };
}

/**
 * The container that holds the driver (cluster mode) or the YARN Application Master (client mode).
 * Returns null when nothing for the driver runs on a worker.
 * @param {Inputs} inputs
 * @param {Resolved} r
 * @returns {DriverPlan | null}
 */
export function planDriver(inputs, r) {
  if (inputs.deployMode === 'cluster') {
    const factor =
      inputs.manager === 'k8s' && inputs.language === 'python'
        ? SPARK.overheadFactorNonJvmK8s
        : SPARK.driverOverheadFactor;
    const overheadMb = overheadFor(inputs.driverMemMb, factor, SPARK.driverMinOverheadMb);
    const requestMb = inputs.driverMemMb + overheadMb;
    return {
      kind: 'driver',
      memMb: inputs.driverMemMb,
      overheadMb,
      requestMb,
      containerMb: grantedMb(requestMb, r),
      cores: inputs.driverCores,
    };
  }
  if (inputs.manager !== 'k8s') {
    const overheadMb = overheadFor(SPARK.amMemMb, SPARK.amOverheadFactor, SPARK.amMinOverheadMb);
    const requestMb = SPARK.amMemMb + overheadMb;
    return {
      kind: 'am',
      memMb: SPARK.amMemMb,
      overheadMb,
      requestMb,
      containerMb: grantedMb(requestMb, r),
      cores: SPARK.amCores,
    };
  }
  return null;
}

/**
 * @param {Inputs} inputs
 * @returns {Result}
 */
export function calculate(inputs) {
  const r = resolve(inputs);
  const first = layOut(inputs, r);
  // Left to the tool, a heap of 32 GB or more is avoided when a smaller executor from the same range
  // leaves no more cores idle. Source: tuning.html, compressed pointers apply below 32 GiB.
  if (
    inputs.executorCores == null &&
    inputs.executorMemMb == null &&
    first.executor &&
    first.layout &&
    first.executor.heapMb >= SPARK.compressedPointerLimitMb
  ) {
    const taskCoresNow = first.usage?.taskCores ?? 0;
    for (let cores = r.executorCores - 1; cores >= 2; cores--) {
      const trial = layOut(inputs, { ...r, executorCores: cores, autoCoresBeforeHeapRule: r.executorCores });
      // With a fixed executor count, smaller executors can leave the job with fewer cores. Then the size stays.
      if (
        trial.blockers.length === 0 &&
        trial.executor &&
        trial.layout &&
        trial.usage &&
        trial.executor.heapMb < SPARK.compressedPointerLimitMb &&
        trial.layout.idleCoresPerNode <= first.layout.idleCoresPerNode &&
        (inputs.executorCount == null ||
          (trial.usage.taskCores >= taskCoresNow &&
            trial.layout.placed * trial.executor.heapMb >= first.layout.placed * first.executor.heapMb))
      ) {
        return trial;
      }
    }
  }
  return first;
}

/**
 * One layout for a fixed number of cores per executor.
 * @param {Inputs} inputs
 * @param {Resolved} r
 * @returns {Result}
 */
function layOut(inputs, r) {
  /** @type {Result} */
  const result = {
    inputs,
    resolved: r,
    blockers: [],
    executor: null,
    driver: null,
    layout: null,
    usage: null,
    parallelism: null,
    workload: null,
  };
  const block = (/** @type {BlockerId} */ id) => {
    result.blockers.push({ id });
    return result;
  };

  // YARN refuses a request larger than its largest node or its configured maximum, for memory and
  // for cores, whichever calculator is set. Source: ClusterNodeTracker.getMaxAllowedAllocation.
  const perNodeByCores = Math.floor(r.usableCores / r.executorCores);
  if (perNodeByCores < 1) return block('no-cores');
  if (r.executorCores > r.maxAllocVcores) return block('above-max-vcores');

  const floorToStep = (/** @type {number} */ mb) => Math.floor(mb / r.stepMb) * r.stepMb;

  /** @type {ExecutorPlan | null} */
  let executor = null;
  let perNode = 0;
  let perNodeByMem = 0;

  if (inputs.executorMemMb != null) {
    if (inputs.executorMemMb < SPARK.minExecutorMemMb) return block('heap-too-small');
    executor = planExecutor(inputs.executorMemMb, r, floorToStep(r.usableMemMb), false);
    // Spark compares the raw request with the largest container, before YARN rounds it.
    if (r.onYarn && executor.requestMb > r.maxAllocMb) return block('above-max-alloc');
    perNodeByMem = Math.floor(r.usableMemMb / executor.containerMb);
    perNode = Math.min(perNodeByCores, perNodeByMem);
    if (perNode < 1) return block('no-fit');
  } else {
    // Fill the node: try the executor count the cores allow, then fewer, until the heap is legal.
    for (let n = perNodeByCores; n >= 1; n--) {
      const share = floorToStep(Math.floor(r.usableMemMb / n));
      const budget = Math.min(share, r.maxAllocMb);
      const heap = largestHeapWithin(budget, r);
      if (heap >= SPARK.minExecutorMemMb) {
        executor = planExecutor(heap, r, budget, budget < share);
        perNode = n;
        perNodeByMem = Math.floor(r.usableMemMb / executor.containerMb);
        break;
      }
    }
    if (!executor) return block('no-fit');
  }

  const driver = planDriver(inputs, r);
  result.driver = driver;
  if (driver) {
    if (driver.cores > r.usableCores) {
      result.executor = executor;
      return block('driver-no-cores');
    }
    if (r.onYarn && driver.cores > r.maxAllocVcores) {
      result.executor = executor;
      return block('driver-above-max-vcores');
    }
    if (driver.containerMb > r.usableMemMb || driver.requestMb > r.maxAllocMb) {
      result.executor = executor;
      return block('driver-no-fit');
    }
  }

  /**
   * How many executors of one size the cluster holds.
   * @param {ExecutorPlan} plan
   * @param {number} byMem  executors of this size a node's memory holds
   * @param {boolean} amCoreFree  the Application Master's core is not held back on its node
   */
  const seats = (plan, byMem, amCoreFree) => {
    // The plan keeps one task per core. A scheduler that counts memory only goes on until memory runs out.
    // Source: DefaultResourceCalculator.computeAvailableContainers.
    const perNodeLimit = r.countsCores ? perNode : byMem;
    let onDriverNode = perNode;
    let onDriverNodeLimit = perNodeLimit;
    if (driver) {
      const byMemHere = Math.floor((r.usableMemMb - driver.containerMb) / plan.containerMb);
      const byCoresHere = amCoreFree ? perNode : Math.floor((r.usableCores - driver.cores) / r.executorCores);
      onDriverNode = Math.max(0, Math.min(perNode, byMemHere, byCoresHere));
      onDriverNodeLimit = r.countsCores ? onDriverNode : Math.max(0, Math.min(perNodeLimit, byMemHere));
    }
    return {
      perNodeLimit,
      onDriverNode,
      onDriverNodeLimit,
      planned: perNode * (r.workers - 1) + onDriverNode,
      schedulerMax: perNodeLimit * (r.workers - 1) + onDriverNodeLimit,
    };
  };

  /** Executors the job ends up with: what it asks for, held to what the scheduler places. */
  const placedFor = (/** @type {ReturnType<typeof seats>} */ seat) =>
    Math.min(inputs.executorCount ?? Math.max(seat.planned, 1), seat.schedulerMax);

  let seated = seats(executor, perNodeByMem, false);
  let sizedForDriver = false;
  let driverCoreCounted = true;
  if (driver && inputs.executorMemMb == null && seated.onDriverNode < perNode) {
    // The driver's node holds fewer executors. Try making every executor a little smaller instead,
    // so that node holds as many as the others.
    const share = floorToStep(Math.floor((r.usableMemMb - driver.containerMb) / perNode));
    const budget = Math.min(share, r.maxAllocMb);
    const heap = largestHeapWithin(budget, r);
    // Only when the executors really shrink. If YARN's largest container already keeps them small, nothing is gained.
    if (heap >= SPARK.minExecutorMemMb && heap < executor.heapMb) {
      const smaller = planExecutor(heap, r, budget, budget < share);
      // YARN counting memory only does not count the Application Master's core, so it costs no seat.
      // Source: DefaultResourceCalculator.computeAvailableContainers.
      const amCoreFree = driver.kind === 'am' && !r.countsCores;
      const smallerByMem = Math.floor(r.usableMemMb / smaller.containerMb);
      const trial = seats(smaller, smallerByMem, amCoreFree);
      // Judged on what the job gets: with a fixed executor count the extra seat may be one nobody takes.
      const got = placedFor(seated);
      const wouldGet = placedFor(trial);
      // Cores must allow it too: the driver's node has to hold as many as the others.
      if (trial.onDriverNode === perNode && wouldGet > got && wouldGet * smaller.heapMb >= got * executor.heapMb) {
        executor = smaller;
        perNodeByMem = smallerByMem;
        seated = trial;
        sizedForDriver = true;
        driverCoreCounted = !amCoreFree;
      }
    }
  }
  result.executor = executor;
  const { perNodeLimit, onDriverNode, onDriverNodeLimit, planned, schedulerMax } = seated;
  if (schedulerMax < 1) return block('no-executors');
  // On a single node the driver's core can leave none in the plan, yet a memory-only scheduler still places one.
  const maxExecutors = Math.max(planned, 1);

  const executors = inputs.executorCount ?? maxExecutors;
  const placed = Math.min(executors, schedulerMax);
  const busiestNodeTasks = Math.min(placed, perNodeLimit) * r.executorCores;
  /** @type {Oversubscription} */
  const oversubscription =
    placed > planned ? 'certain' : busiestNodeTasks > r.usableCores ? 'possible' : 'none';
  result.layout = {
    perNode,
    perNodeByCores,
    perNodeByMem,
    perNodeLimit,
    onDriverNode,
    onDriverNodeLimit,
    maxExecutors,
    schedulerMax,
    executors,
    placed,
    busiestNodeTasks,
    oversubscription,
    idleMemPerNodeMb: r.usableMemMb - perNode * executor.containerMb,
    idleCoresPerNode: r.usableCores - perNode * r.executorCores,
    sizedForDriver,
    driverCoreCounted,
  };

  const taskCores = placed * r.executorCores;
  result.usage = {
    memUsedMb: placed * executor.containerMb + (driver ? driver.containerMb : 0),
    memTotalMb: r.workers * r.usableMemMb,
    coresUsed: taskCores + (driver && driverCoreCounted ? driver.cores : 0),
    coresTotal: r.workers * r.usableCores,
    taskCores,
  };

  const byCores = inputs.tasksPerCore * taskCores;
  const dataMb = inputs.dataGb != null && inputs.dataGb > 0 ? inputs.dataGb * 1024 : 0;
  const byData = dataMb > 0 ? Math.ceil(dataMb / SPARK.advisoryPartitionMb) : 0;
  result.parallelism = {
    defaultParallelism: byCores,
    shufflePartitions: Math.max(byCores, byData),
    byCores,
    byData,
  };

  if (dataMb > 0) {
    // Source: FilePartition.maxSplitBytes. The divisor is spark.default.parallelism when it is set, and the
    // tool sets it. Source: SparkSession.leafNodeDefaultParallelism, CoarseGrainedSchedulerBackend.defaultParallelism.
    const leafParallelism = Math.max(result.parallelism.defaultParallelism, 1);
    const bytesPerCoreMb = dataMb / leafParallelism;
    const splitMb = Math.min(inputs.maxPartitionMb, Math.max(SPARK.openCostMb, bytesPerCoreMb));
    const readPartitions = Math.max(1, Math.ceil(dataMb / splitMb));
    const taskNeedMb = splitMb * inputs.expansion;
    // Source: ExecutionMemoryPool. With N tasks, each is sure of 1/2N of the pool and can take up to 1/N.
    const guaranteedMb = executor.taskShareMb / 2;
    const shufflePartitionMb = dataMb / result.parallelism.shufflePartitions;
    const shuffleNeedMb = shufflePartitionMb * inputs.expansion * inputs.skew;
    const worstNeedMb = Math.max(taskNeedMb, shuffleNeedMb);
    // Both of adaptive execution's tests are "larger than". The typical partition stands in for the median.
    const aqeSplitsSkew = inputs.skew > SPARK.skewFactor && shufflePartitionMb * inputs.skew > SPARK.skewThresholdMb;
    const levelFor = (/** @type {number} */ need, /** @type {number} */ sure, /** @type {number} */ most) =>
      need <= sure ? /** @type {const} */ ('fits') : need <= most ? /** @type {const} */ ('tight') : /** @type {const} */ ('over');
    const scanRounds = Math.ceil(readPartitions / taskCores);
    const cacheNeedMb = dataMb * inputs.expansion;
    const protectedMb = placed * executor.regions.storageMb;
    const poolMb = placed * executor.regions.unifiedMb;
    // Source: tuning.html. Execution evicts storage only until storage is down to its protected part.
    const cacheHeldMb = Math.min(executor.regions.storageMb, cacheNeedMb / placed);
    const cacheTaskShareMb = (executor.regions.unifiedMb - cacheHeldMb) / r.executorCores;
    const cacheGuaranteedMb = cacheTaskShareMb / 2;
    const effectiveShareMb = inputs.cacheData ? cacheTaskShareMb : executor.taskShareMb;
    const effectiveGuaranteedMb = inputs.cacheData ? cacheGuaranteedMb : guaranteedMb;
    result.workload = {
      dataMb,
      splitMb,
      bytesPerCoreMb,
      readPartitions,
      taskNeedMb,
      taskShareMb: executor.taskShareMb,
      fits: taskNeedMb <= executor.taskShareMb,
      largestSafeSplitMb: Math.floor(effectiveShareMb / inputs.expansion),
      partitionsPerCore: readPartitions / taskCores,
      guaranteedMb,
      shufflePartitionMb,
      shuffleNeedMb,
      worstNeedMb,
      aqeSplitsSkew,
      worstStage: shuffleNeedMb > taskNeedMb ? 'shuffle' : 'scan',
      level: levelFor(worstNeedMb, effectiveGuaranteedMb, effectiveShareMb),
      levelInJoin: levelFor(
        aqeSplitsSkew ? Math.max(taskNeedMb, shufflePartitionMb * inputs.expansion) : worstNeedMb,
        effectiveGuaranteedMb,
        effectiveShareMb,
      ),
      scanRounds,
      shuffleRounds: Math.ceil(result.parallelism.shufflePartitions / taskCores),
      scanSeconds: inputs.taskSeconds != null ? scanRounds * inputs.taskSeconds : null,
      cache: inputs.cacheData
        ? {
            needMb: cacheNeedMb,
            protectedMb,
            poolMb,
            heldMb: cacheHeldMb,
            taskShareMb: cacheTaskShareMb,
            guaranteedMb: cacheGuaranteedMb,
            level: levelFor(cacheNeedMb, protectedMb, poolMb),
          }
        : null,
    };
  }
  return result;
}
