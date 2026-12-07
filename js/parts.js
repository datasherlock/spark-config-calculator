// @ts-check
/**
 * The picture is made of parts (the cluster, a node, the heap, execution memory...).
 * This module says, for each part, what it is and why it has the size it has. Pure.
 */
import { SPARK } from './engine.js';
import { CALCULATOR_NAMES, calculatorAdvice } from './advice.js';
import { coreCount } from './explain.js';
import { duration, int, mbExact, plural, size, trim } from './format.js';

/**
 * @typedef {import('./model.js').Evaluation} Evaluation
 * @typedef {import('./sources.js').SourceId} SourceId
 *
 * @typedef {'cluster' | 'node' | 'system' | 'idle' | 'container' | 'driver' | 'heap' | 'unified' | 'execution'
 *   | 'storage' | 'user' | 'reserved' | 'overhead' | 'offheap' | 'python' | 'rounding' | 'tasks'} PartId
 *
 * @typedef {Object} PartInfo
 * @property {PartId} id
 * @property {string} title
 * @property {string} value
 * @property {string} tone      colour class shared with the picture
 * @property {string} text
 * @property {SourceId[]} sources
 * @property {string[]} settings  Spark properties this part is set by
 */

/** @type {PartId[]} */
export const PART_IDS = [
  'cluster',
  'node',
  'system',
  'idle',
  'container',
  'driver',
  'heap',
  'unified',
  'execution',
  'storage',
  'user',
  'reserved',
  'overhead',
  'offheap',
  'python',
  'rounding',
  'tasks',
];

/** Which part a setting shows up in. */
/** @type {Record<string, PartId>} */
export const PART_FOR_SETTING = {
  'spark.executor.cores': 'tasks',
  'spark.executor.memory': 'heap',
  'spark.executor.memoryOverheadFactor': 'overhead',
  'spark.executor.minMemoryOverhead': 'overhead',
  'spark.memory.offHeap.enabled': 'offheap',
  'spark.memory.offHeap.size': 'offheap',
  'spark.executor.pyspark.memory': 'python',
  'spark.executor.instances': 'cluster',
  'spark.dynamicAllocation.enabled': 'cluster',
  'spark.dynamicAllocation.maxExecutors': 'cluster',
  'spark.dynamicAllocation.minExecutors': 'cluster',
  'spark.dynamicAllocation.shuffleTracking.enabled': 'cluster',
  'spark.submit.deployMode': 'driver',
  'spark.driver.memory': 'driver',
  'spark.driver.cores': 'driver',
  'spark.memory.fraction': 'unified',
  'spark.memory.storageFraction': 'storage',
  'spark.default.parallelism': 'tasks',
  'spark.sql.shuffle.partitions': 'tasks',
  'spark.sql.files.maxPartitionBytes': 'tasks',
};

/** Which part a check is about. */
/** @type {Record<string, PartId>} */
export const PART_FOR_CHECK = {
  'too-many-executors': 'cluster',
  'heap-over-200g': 'heap',
  'heap-over-32g': 'heap',
  'capped-by-max-alloc': 'idle',
  'idle-cores': 'idle',
  'idle-memory': 'idle',
  'ram-share': 'system',
  'cores-oversubscribed': 'node',
  'tasks-over-cores': 'node',
  'calculator-advice': 'node',
  'python-overhead': 'overhead',
  'fractions-changed': 'unified',
  'task-memory': 'tasks',
  'split-by-cores': 'tasks',
  'more-cores-than-partitions': 'tasks',
  'shuffle-memory': 'tasks',
  'task-tight': 'tasks',
  'cache-fit': 'storage',
  'cache-tight': 'storage',
  'cache-squeezes-tasks': 'execution',
  'overhead-low': 'overhead',
  'node-memory-overcommitted': 'system',
  'memory-fraction-raised': 'user',
  'cache-holds-executors': 'cluster',
  'k8s-all-cores': 'node',
  'yarn-limits-assumed': 'container',
  'shared-fixed-count': 'cluster',
  'shared-queue-limits': 'cluster',
  'gcp-single-worker': 'cluster',
};

/**
 * @param {PartId} id
 * @param {Evaluation} evaluation
 * @returns {PartInfo | null} null when there is no valid layout to describe
 */
export function describePart(id, evaluation) {
  const { inputs, result, settings } = evaluation;
  const { resolved: r, executor, layout, usage, driver, workload } = result;
  if (!executor || !layout || !usage) return null;
  const onYarn = r.onYarn;
  const onGcp = r.manager === 'gcp';
  const box = onYarn ? 'container' : 'pod';
  const setting = (/** @type {string} */ key) => settings.find((item) => item.key === key);
  /**
   * @param {string} title
   * @param {string} value
   * @param {string} tone
   * @param {string} text
   * @param {SourceId[]} sources
   * @param {string[]} [keys]
   * @returns {PartInfo}
   */
  const part = (title, value, tone, text, sources, keys = []) => ({
    id,
    title,
    value,
    tone,
    text,
    sources,
    settings: keys.filter((key) => setting(key)),
  });

  switch (id) {
    case 'cluster': {
      const count = setting('spark.executor.instances') ?? setting('spark.dynamicAllocation.maxExecutors');
      return part(
        'The cluster',
        `${plural(r.workers, 'node')} · ${plural(layout.executors, 'executor')}`,
        'executor',
        count?.why ?? '',
        count?.sources ?? [],
        ['spark.executor.instances', 'spark.dynamicAllocation.enabled', 'spark.dynamicAllocation.maxExecutors', 'spark.dynamicAllocation.minExecutors'],
      );
    }
    case 'node': {
      const used = layout.perNode * executor.containerMb;
      const idle = layout.idleMemPerNodeMb > 0 ? `, which leaves ${size(layout.idleMemPerNodeMb)} unused` : '';
      const seatName = driver?.kind === 'am' ? 'Application Master' : 'driver';
      const seat = !driver
        ? ''
        : layout.sizedForDriver
          ? ` Each of the ${plural(layout.placed, 'executor')} gives up a little so the ${seatName}’s node holds as many as the others.`
          : ` The one node that also holds the ${seatName} fits ${plural(layout.onDriverNode, 'executor')}.`;
      const advice = calculatorAdvice(result);
      let counting = '';
      if (advice) {
        const name = CALCULATOR_NAMES[advice.current].toLowerCase();
        const stop =
          advice.current === 'dominant'
            ? 'it stops adding executors to a node when either runs out'
            : layout.perNodeLimit > layout.perNode
              ? `it would go on to ${plural(layout.perNodeLimit, 'executor')} on a node, where the plan stops at ${int(layout.perNode)} to keep one task per core`
              : 'it stops adding executors to a node when the memory is gone, which here is also where the cores end';
        counting = ` YARN counts ${name} on this cluster: ${stop}. ${
          advice.matches ? 'That suits this workload.' : `For this workload the tool suggests ${CALCULATOR_NAMES[advice.pick].toLowerCase()}.`
        }`;
      }
      return part(
        'One worker node',
        `${size(r.ramMb)} · ${plural(r.nodeCores, 'core')}`,
        'executor',
        `${mbExact(r.usableMemMb)} of its memory and ${coreCount(r.usableCores)} are offered to ${onYarn ? 'YARN containers' : 'pods'}. ${plural(layout.perNode, 'executor')} of ${size(executor.containerMb)} take ${size(used)}${idle}.${seat}${counting}`,
        onYarn ? ['yarnNodeMemory', 'yarnNodeCores', 'yarnResourceCalculator', 'yarnMemoryOnlyFit'] : ['ramShare'],
      );
    }
    case 'system': {
      // Plain YARN does not look at the machine: the limit is a setting, with a fixed default.
      const unset =
        r.manager === 'yarn'
          ? ' YARN does not work this out from the node. It is whatever yarn.nodemanager.resource.memory-mb says, 8,192 MB if nobody set it. Read Total Resource for a node on the ResourceManager Nodes page.'
          : '';
      return part(
        onYarn ? 'Not handed to YARN' : 'Not available to pods',
        size(Math.max(0, r.ramMb - r.usableMemMb)),
        'system',
        `${
          inputs.usableMemMb == null
            ? 'The tool keeps 25% of the node for the operating system and its file cache, because the Spark docs suggest giving Spark at most 75%. This is a guess until you enter the real limit. Change it below.'
            : `You set the limit to ${mbExact(r.usableMemMb)}, which is ${trim((r.usableMemMb / r.ramMb) * 100, 0)}% of the node. The operating system, its file cache and the node’s own services live in what is left.`
        }${unset}`,
        onGcp
          ? ['ramShare', 'gcpClusterProperties', 'gcpMemoryProtection']
          : r.manager === 'yarn'
            ? ['ramShare', 'yarnNodeMemory', 'yarnNodeMemoryUnset']
            : ['ramShare'],
      );
    }
    case 'idle': {
      const cores = layout.idleCoresPerNode > 0 ? ` · ${coreCount(layout.idleCoresPerNode)}` : '';
      let text = 'Nothing a node offers goes unused.';
      if (executor.cappedByMaxAlloc) {
        text = `YARN allows no container above ${mbExact(r.maxAllocMb)}, so executors cannot grow to fill the node.`;
      } else if (inputs.executorMemMb != null && layout.idleMemPerNodeMb > 0) {
        text = `${plural(layout.perNode, 'executor')} of the size you chose do not fill the ${mbExact(r.usableMemMb)} a node offers.`;
      } else if (layout.idleMemPerNodeMb > 0 && layout.sizedForDriver && driver) {
        const name = driver.kind === 'am' ? 'Application Master' : 'driver';
        text = `What is left after ${plural(layout.perNode, 'executor')} of ${mbExact(executor.containerMb)}. Executors are sized to leave room for the ${name}, which takes ${mbExact(driver.containerMb)} of it on one node.`;
      } else if (layout.idleMemPerNodeMb > 0) {
        text = onYarn
          ? `What is left after ${plural(layout.perNode, 'executor')} of ${mbExact(executor.containerMb)}. YARN’s ${int(r.stepMb)} MB step keeps executors from using it.`
          : `What is left after ${plural(layout.perNode, 'executor')} of ${mbExact(executor.containerMb)}.`;
      }
      if (layout.idleCoresPerNode > 0) {
        text += ` ${plural(layout.perNode, 'executor')} × ${plural(r.executorCores, 'core')} use ${int(layout.perNode * r.executorCores)} of ${trim(r.usableCores, 2)} cores.`;
      }
      return part('Offered but unused', `${size(Math.max(0, layout.idleMemPerNodeMb))}${cores}`, 'idle', text, []);
    }
    case 'container': {
      const sum = [
        `${mbExact(executor.heapMb)} heap`,
        `${mbExact(executor.overheadMb)} non-heap`,
        ...(executor.offHeapMb ? [`${mbExact(executor.offHeapMb)} off-heap`] : []),
        ...(executor.pysparkMb ? [`${mbExact(executor.pysparkMb)} for Python`] : []),
      ].join(' + ');
      const rounding =
        executor.containerMb > executor.requestMb
          ? ` YARN rounds that up to ${mbExact(executor.containerMb)}${
              executor.containerMb % r.stepMb !== 0 ? ', its largest container' : ''
            }.`
          : '';
      return part(
        onYarn ? 'One executor container' : 'One executor pod',
        `${size(executor.containerMb)} · ${plural(executor.cores, 'core')}`,
        'executor',
        `Spark asks the cluster for the heap plus everything outside it: ${sum} = ${mbExact(executor.requestMb)}.${rounding}`,
        onYarn ? ['containerSum', 'yarnRoundUp', 'yarnStepIsMinimum'] : ['containerSum'],
        ['spark.executor.memory', 'spark.executor.cores'],
      );
    }
    case 'driver': {
      // The tool does not size the driver. It says the one limit the documentation states.
      const resultLimit = `Spark lets one action return up to 1 GB of results to the driver. The driver heap here is ${size(inputs.driverMemMb)}. The tool does not size the driver.`;
      if (!driver) {
        return part(
          'The driver',
          'outside the workers',
          'driver',
          `The driver runs where you submit the job and takes nothing from the worker nodes. ${resultLimit}`,
          ['deployModes', 'driverMaxResultSize'],
          ['spark.submit.deployMode', 'spark.driver.memory'],
        );
      }
      const rounded =
        driver.containerMb > driver.requestMb ? `, rounded up to ${mbExact(driver.containerMb)}` : '';
      const fits =
        layout.onDriverNode < layout.perNode
          ? `The node that holds it fits ${plural(layout.onDriverNode, 'executor')} instead of ${int(layout.perNode)}.`
          : layout.sizedForDriver
            ? `Each of the ${plural(layout.placed, 'executor')} gives up a little so the node that holds it still fits ${int(layout.perNode)}, as many as the others.${
                layout.driverCoreCounted ? '' : ' YARN counts memory only here, so its core takes no seat.'
              }`
            : `The node that holds it still fits ${plural(layout.onDriverNode, 'executor')}, as many as the others.`;
      return driver.kind === 'am'
        ? part(
            'YARN Application Master',
            `${size(driver.containerMb)} · ${plural(driver.cores, 'core')}`,
            'driver',
            `The driver runs ${onGcp ? 'on the master node or a driver node pool' : 'where you submit the job'}, but YARN still starts an Application Master on a worker to request resources. It takes ${int(driver.memMb)} MB + ${int(driver.overheadMb)} MB overhead = ${mbExact(driver.requestMb)}${rounded}, and asks for ${plural(driver.cores, 'core')}. ${fits}`,
            [
              'deployModes',
              ...(onGcp ? /** @type {const} */ (['gcpDriverNode']) : []),
              'amMemory',
              'amOverhead',
              'amCores',
              ...(layout.sizedForDriver && !layout.driverCoreCounted ? /** @type {const} */ (['yarnMemoryOnlyFit']) : []),
            ],
            ['spark.submit.deployMode', 'spark.driver.memory'],
          )
        : part(
            'The driver',
            `${size(driver.containerMb)} · ${plural(driver.cores, 'core')}`,
            'driver',
            `The driver runs on a worker. It takes ${mbExact(driver.memMb)} + ${mbExact(driver.overheadMb)} overhead = ${mbExact(driver.requestMb)}${rounded}. ${fits} ${resultLimit}`,
            ['deployModes', 'driverContainer', 'driverMaxResultSize'],
            ['spark.submit.deployMode', 'spark.driver.memory', 'spark.driver.cores'],
          );
    }
    case 'heap': {
      const memory = setting('spark.executor.memory');
      return part('JVM heap', size(executor.heapMb), 'heap', memory?.why ?? '', memory?.sources ?? [], [
        'spark.executor.memory',
      ]);
    }
    case 'unified':
      return part(
        'Execution and storage',
        size(executor.regions.unifiedMb),
        'execution',
        `Spark sets ${int(executor.regions.reservedMb)} MB aside, then gives ${trim(r.memoryFraction * 100, 0)}% of the rest to execution and storage: (${int(executor.heapMb)} − ${int(executor.regions.reservedMb)}) × ${trim(r.memoryFraction, 2)} = ${mbExact(executor.regions.unifiedMb)}. The two share it. When one is idle, the other can use all of it.`,
        ['memoryFraction', 'unifiedMemory'],
        ['spark.memory.fraction'],
      );
    case 'execution': {
      const pool = executor.regions.unifiedMb;
      return part(
        'Execution',
        size(executor.regions.executionMb),
        'execution',
        `Working memory for shuffles, joins, sorts and aggregations. It grows into storage space that is free, and can push cached blocks out until storage is down to its protected ${size(executor.regions.storageMb)}. With ${plural(executor.cores, 'task')} running, each is sure of ${size(pool / (2 * executor.cores))} before it must spill to disk, and can take up to ${size(pool / executor.cores)}.${
          workload?.cache ? ` With the cache full, at most ${size(workload.cache.taskShareMb)}.` : ''
        }`,
        workload?.cache ? ['unifiedMemory', 'taskMemoryShare', 'executionEvictsStorage'] : ['unifiedMemory', 'taskMemoryShare'],
      );
    }
    case 'storage': {
      const cache = workload?.cache;
      const cached = cache
        ? ` Your input is about ${size(cache.needMb)} in memory. Across ${plural(layout.placed, 'executor')}, ${size(cache.protectedMb)} of storage is protected and ${size(cache.poolMb)} is shared with execution.`
        : '';
      return part(
        'Storage',
        size(executor.regions.storageMb),
        'storage',
        `Cached data. Blocks inside these ${size(executor.regions.storageMb)} are never pushed out by execution. Storage can also use execution memory that is free, and hands it back when execution needs it.${cached}`,
        cache
          ? ['storageFraction', 'executionEvictsStorage', 'sqlCacheStorageLevel', 'cacheNotFit']
          : ['storageFraction', 'unifiedMemory'],
        ['spark.memory.storageFraction'],
      );
    }
    case 'user':
      return part(
        'Your objects',
        size(executor.regions.userMb),
        'user',
        `The ${trim((1 - r.memoryFraction) * 100, 0)}% of the heap that Spark does not manage. It holds your own data structures, Spark’s internal metadata, and a margin for records that turn out larger than estimated.`,
        ['memoryFraction'],
      );
    case 'reserved':
      return part(
        'Reserved',
        size(executor.regions.reservedMb),
        'reserved',
        `A fixed ${SPARK.reservedMb} MB that Spark sets aside before it splits the rest of the heap.`,
        ['memoryFraction'],
      );
    case 'overhead': {
      const factor = setting('spark.executor.memoryOverheadFactor');
      const python =
        inputs.language === 'python' && executor.pysparkMb === 0
          ? ' Python worker processes also live here, because no separate Python memory is set.'
          : '';
      return part(
        'Non-heap overhead',
        size(executor.overheadMb),
        'overhead',
        `Memory outside the heap for the JVM itself and native libraries.${python} ${factor?.why ?? ''}`,
        inputs.language === 'python'
          ? ['overheadPurpose', 'overheadFactor', 'pysparkInOverhead']
          : ['overheadPurpose', 'overheadFactor', 'overheadFormula'],
        ['spark.executor.memoryOverheadFactor', 'spark.executor.minMemoryOverhead'],
      );
    }
    case 'offheap':
      return part(
        'Off-heap memory',
        size(executor.offHeapMb),
        'offheap',
        executor.offHeapMb > 0
          ? `Memory Spark manages outside the JVM heap. It is added to the ${box}, so the heap is smaller to make room for it. Task and cache fit checks count on-heap execution and storage memory only.`
          : 'Off-heap memory is off. Set a size below to use it.',
        ['offHeap', 'containerSum'],
        ['spark.memory.offHeap.size', 'spark.memory.offHeap.enabled'],
      );
    case 'python':
      return part(
        'Python workers',
        size(executor.pysparkMb),
        'python',
        executor.pysparkMb > 0
          ? `Python worker processes on this executor are capped at this size. It is added to the ${box}.`
          : 'No separate Python memory is set, so Python workers share the non-heap overhead.',
        ['pysparkMemory', 'pysparkInOverhead'],
        ['spark.executor.pyspark.memory'],
      );
    case 'rounding': {
      const slack = executor.containerMb - executor.requestMb;
      return part(
        'Rounding',
        size(slack),
        'idle',
        onYarn
          ? `YARN hands out memory in steps of ${int(r.stepMb)} MB and rounds every request up${
              executor.containerMb % r.stepMb !== 0 ? `, but never above its largest container, ${mbExact(r.maxAllocMb)}` : ''
            }. Spark asks for ${mbExact(executor.requestMb)} and gets ${mbExact(executor.containerMb)}. Spark does not use the difference.`
          : 'Kubernetes gives a pod exactly what it asks for, so nothing is lost to rounding.',
        onYarn ? ['yarnMinAllocation', 'yarnRoundUp', 'yarnStepIsMinimum'] : [],
      );
    }
    case 'tasks': {
      let text = `One task per core, so ${plural(executor.cores, 'task')} run at once on an executor and share its execution and storage memory: about ${size(executor.taskShareMb)} each${
        workload?.cache ? `, or ${size(workload.cache.taskShareMb)} once the cache is full` : ''
      }. Across the cluster ${int(usage.taskCores)} tasks run at once.`;
      /** @type {SourceId[]} */
      const sources = ['taskMemoryShare', 'tasksPerCore'];
      if (workload) {
        const readFits = workload.taskNeedMb <= (workload.cache?.taskShareMb ?? workload.taskShareMb);
        text += ` Reading: one partition of ${size(workload.splitMb)} grows to about ${size(workload.taskNeedMb)} in memory, which ${readFits ? 'fits' : 'is more than that share'}. After a shuffle: the largest partition needs about ${size(workload.shuffleNeedMb)}, if the shuffle is as large as the input. The read has ${int(workload.readPartitions)} partitions, so the cluster fills with tasks ${int(workload.scanRounds)} ${workload.scanRounds === 1 ? 'time' : 'times'}${workload.scanSeconds != null ? `, about ${duration(workload.scanSeconds)} at the task time you gave` : ''}.`;
        sources.push('blockExpansion', 'fileSplitSize', 'fileSplitParallelism', 'timeNotPredicted');
      }
      return part('Tasks running at once', `${int(executor.cores)} per executor`, 'tasks', text, sources, [
        'spark.executor.cores',
        'spark.default.parallelism',
        'spark.sql.shuffle.partitions',
        'spark.sql.files.maxPartitionBytes',
      ]);
    }
  }
}

/**
 * How executors spread over the nodes. Node 0 holds the driver or Application Master when there is one.
 * @param {import('./engine.js').Result} result
 * @returns {{ capacity: number, used: number, hasDriver: boolean }[]}
 */
export function nodeLoads(result) {
  const { layout, resolved, driver } = result;
  if (!layout) return [];
  let left = layout.placed;
  const loads = Array.from({ length: resolved.workers }, (_, index) => {
    const hasDriver = index === 0 && driver !== null;
    const capacity = hasDriver ? layout.onDriverNode : layout.perNode;
    const limit = hasDriver ? layout.onDriverNodeLimit : layout.perNodeLimit;
    const used = Math.min(capacity, left);
    left -= used;
    return { capacity, used, hasDriver, limit };
  });
  // What is left only fits where the scheduler ignores cores. The nodes without the driver take it first.
  for (const load of [...loads.slice(1), ...loads.slice(0, 1)]) {
    if (left <= 0) break;
    const extra = Math.min(load.limit - load.used, left);
    if (extra <= 0) continue;
    load.used += extra;
    load.capacity = load.used;
    left -= extra;
  }
  return loads.map(({ capacity, used, hasDriver }) => ({ capacity, used, hasDriver }));
}
