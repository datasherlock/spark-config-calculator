// @ts-check
/**
 * Plain-words meanings for the Spark terms the app uses, and the rule for finding them in a sentence. Pure.
 * Each entry names a diagram and the piece of it to light up; glossary-view.js draws it.
 */

/**
 * @typedef {import('./sources.js').SourceId} SourceId
 * @typedef {import('./parts.js').PartId} PartId
 *
 * @typedef {'memory' | 'cluster' | 'flow' | 'rounds' | 'spill' | 'scaling' | 'calculator'} DiagramId
 *
 * @typedef {Object} Term
 * @property {string} id
 * @property {string} name      as written in a heading
 * @property {string[]} match   spellings to link in running text, longest first; empty = never linked automatically
 * @property {string} plain     one sentence, no other jargon
 * @property {string} more      why it matters when sizing
 * @property {DiagramId} diagram
 * @property {string} hot       the piece of the diagram this term is
 * @property {PartId} [part]    where it shows in the live picture
 * @property {string[]} related
 * @property {SourceId[]} sources
 */

/** @type {Term[]} */
export const TERMS = [
  {
    id: 'executor',
    name: 'Executor',
    match: ['executors', 'executor'],
    plain: 'A worker process that runs your job’s tasks and keeps their data in memory.',
    more: 'A job has many executors, spread over the nodes. Sizing a job mostly means choosing how many executors, how many cores each, and how much memory each.',
    diagram: 'cluster',
    hot: 'executor',
    part: 'container',
    related: ['driver', 'container', 'core', 'heap'],
    sources: ['containerSum', 'executorInstances'],
  },
  {
    id: 'driver',
    name: 'Driver',
    match: ['driver'],
    plain: 'The one process that plans the job and tells the executors what to do.',
    more: 'It does not process the data itself, but results that are collected come back to it. It can run outside the worker nodes or on one of them.',
    diagram: 'cluster',
    hot: 'driver',
    part: 'driver',
    related: ['executor', 'deploy-mode', 'application-master'],
    sources: ['deployModes', 'driverContainer'],
  },
  {
    id: 'application-master',
    name: 'Application Master',
    match: ['Application Master', 'AM'],
    plain: 'A small helper that YARN starts for every job, to ask the cluster for containers.',
    more: 'It takes a container on a worker node even when the driver runs elsewhere, so that node has less room for executors. It asks for one core.',
    diagram: 'cluster',
    hot: 'am',
    part: 'driver',
    related: ['yarn', 'driver', 'container'],
    sources: ['deployModes', 'amMemory', 'amOverhead', 'amCores'],
  },
  {
    id: 'deploy-mode',
    name: 'Client mode and cluster mode',
    match: ['client mode', 'cluster mode'],
    plain: 'Where the driver runs: outside the worker nodes (client mode) or on one of them (cluster mode).',
    more: 'In cluster mode the driver takes memory and cores from a worker, which leaves less for executors on that node.',
    diagram: 'cluster',
    hot: 'driver',
    part: 'driver',
    related: ['driver', 'application-master'],
    sources: ['deployModes'],
  },
  {
    id: 'node',
    name: 'Worker node',
    match: [],
    plain: 'One machine in the cluster that runs executors.',
    more: 'Not all of a node’s memory can go to executors. The operating system and the node’s own services need a share.',
    diagram: 'cluster',
    hot: 'node',
    part: 'node',
    related: ['executor', 'yarn', 'container'],
    sources: ['ramShare'],
  },
  {
    id: 'yarn',
    name: 'YARN',
    match: ['YARN'],
    plain: 'The part of a Hadoop cluster that hands out memory and cores to jobs.',
    more: 'It gives memory in fixed steps and rounds every request up, so an executor can end up with a little more than Spark asked for.',
    diagram: 'cluster',
    hot: 'node',
    part: 'node',
    related: ['container', 'application-master', 'node', 'resource-calculator'],
    sources: ['yarnMinAllocation', 'yarnNodeMemory'],
  },
  {
    id: 'resource-calculator',
    name: 'Resource calculator',
    match: ['Dominant Resource Calculator', 'resource calculator'],
    plain: 'The rule YARN uses to decide whether one more executor fits on a node: count memory only, or count memory and cores.',
    more: 'With memory only, YARN keeps adding executors until the memory is gone, so a node can end up running more tasks than it has cores. With memory and cores, it stops when either runs out. It is set once for the whole cluster. A job cannot change it.',
    diagram: 'calculator',
    hot: 'calculator',
    part: 'node',
    related: ['yarn', 'node', 'core', 'container'],
    sources: ['yarnResourceCalculator', 'yarnMemoryOnlyFit', 'sparkCoreRequests', 'gcpCalculator', 'yarnCgroups', 'calculatorChoice'],
  },
  {
    id: 'container',
    name: 'Container or pod',
    match: ['containers', 'container', 'pods', 'pod'],
    plain: 'The box of memory and cores that the cluster gives to one executor.',
    more: 'YARN calls it a container, Kubernetes a pod. It must hold the heap and everything outside the heap. On YARN the NodeManager ends a container that uses more physical memory than it was given (on by default).',
    diagram: 'memory',
    hot: 'container',
    part: 'container',
    related: ['executor', 'heap', 'overhead', 'yarn'],
    sources: ['containerSum', 'yarnPmemCheck'],
  },
  {
    id: 'heap',
    name: 'JVM heap',
    match: ['JVM heap', 'heap'],
    plain: 'The memory that the executor’s Java process manages. It is what “executor memory” sets.',
    more: 'Spark keeps 300 MB of it, gives 60% of the rest to execution and storage, and leaves 40% for your own objects.',
    diagram: 'memory',
    hot: 'heap',
    part: 'heap',
    related: ['execution', 'storage', 'overhead', 'container'],
    sources: ['memoryFraction', 'executorMemoryMin'],
  },
  {
    id: 'overhead',
    name: 'Non-heap overhead',
    match: ['non-heap overhead', 'non-heap memory', 'non-heap', 'overhead'],
    plain: 'Memory an executor needs outside the heap: the Java runtime itself, native libraries and Python workers.',
    more: 'Spark adds 10% of the heap for it, and at least 384 MB. Python jobs often need more, because the Python workers live here.',
    diagram: 'memory',
    hot: 'overhead',
    part: 'overhead',
    related: ['heap', 'container', 'off-heap'],
    sources: ['overheadPurpose', 'overheadFactor', 'pysparkInOverhead'],
  },
  {
    id: 'off-heap',
    name: 'Off-heap memory',
    match: ['off-heap memory', 'off-heap'],
    plain: 'Extra memory that Spark manages itself, outside the Java heap. It is off unless you turn it on.',
    more: 'It is added to the container on top of the heap, so the heap must shrink to make room.',
    diagram: 'memory',
    hot: 'offheap',
    part: 'offheap',
    related: ['heap', 'overhead', 'container'],
    sources: ['offHeap'],
  },
  {
    id: 'execution',
    name: 'Execution memory',
    match: ['execution and storage memory', 'execution memory', 'working memory'],
    plain: 'Working space inside the heap for shuffles, joins, sorts and aggregations.',
    more: 'All tasks running on the executor share it. It can borrow free storage memory, and push cached data out to get it.',
    diagram: 'memory',
    hot: 'execution',
    part: 'execution',
    related: ['storage', 'spill', 'heap', 'task'],
    sources: ['unifiedMemory', 'taskMemoryShare'],
  },
  {
    id: 'storage',
    name: 'Storage memory',
    match: ['storage memory', 'protected storage'],
    plain: 'Space inside the heap for data you cache.',
    more: 'Half of the shared region is protected: cached blocks in it are never pushed out. The rest is lent to execution when it is free.',
    diagram: 'memory',
    hot: 'storage',
    part: 'storage',
    related: ['cache', 'execution', 'heap'],
    sources: ['storageFraction', 'executionEvictsStorage'],
  },
  {
    id: 'cache',
    name: 'Caching',
    match: ['cached data', 'cached blocks', 'caching', 'cached', 'cache'],
    plain: 'Keeping data in memory after its first use, so later steps do not work it out again.',
    more: 'Cached data lives in storage memory. A DataFrame cache keeps what does not fit on local disk. An RDD cache works it out again each time it is needed.',
    diagram: 'memory',
    hot: 'storage',
    part: 'storage',
    related: ['storage', 'execution'],
    sources: ['sqlCacheStorageLevel', 'cacheNotFit', 'storageFraction'],
  },
  {
    id: 'core',
    name: 'Core',
    match: [],
    plain: 'One processor core runs one task at a time.',
    more: 'An executor with 4 cores runs 4 tasks at once, and those 4 share the executor’s memory.',
    diagram: 'cluster',
    hot: 'core',
    part: 'tasks',
    related: ['task', 'executor', 'rounds'],
    sources: ['executorCoresDefault', 'executorCoresNoRule'],
  },
  {
    id: 'task',
    name: 'Task',
    match: [],
    plain: 'One unit of work: one core processing one partition.',
    more: 'A job is thousands of tasks. Each needs enough memory for its partition, once that partition is unpacked.',
    diagram: 'flow',
    hot: 'task',
    part: 'tasks',
    related: ['partition', 'core', 'rounds', 'spill'],
    sources: ['taskMemoryShare', 'tasksPerCore'],
  },
  {
    id: 'partition',
    name: 'Partition',
    match: ['partitions', 'partition'],
    plain: 'A slice of the data. Spark works on one slice per task.',
    more: 'Smaller slices need less memory per task but mean more tasks. When reading files, a slice is at most 128 MB unless you change it.',
    diagram: 'flow',
    hot: 'partition',
    part: 'tasks',
    related: ['task', 'shuffle', 'skew'],
    sources: ['maxPartitionBytes', 'partitionsPerCpu'],
  },
  {
    id: 'shuffle',
    name: 'Shuffle',
    match: ['shuffles', 'shuffle'],
    plain: 'Moving rows between executors so that rows which belong together land in the same partition.',
    more: 'Joins and group-bys need it. It is usually the most expensive step, and it produces a new set of partitions whose number you choose.',
    diagram: 'flow',
    hot: 'shuffle',
    part: 'tasks',
    related: ['partition', 'skew', 'adaptive', 'spill'],
    sources: ['shufflePartitions', 'aqeInitialPartitions'],
  },
  {
    id: 'skew',
    name: 'Skew',
    match: ['skewed', 'skew'],
    plain: 'When a few partitions are much bigger than the rest.',
    more: 'It happens when some keys are very common. The task that gets the big partition needs far more memory and time than the others.',
    diagram: 'flow',
    hot: 'skew',
    part: 'tasks',
    related: ['shuffle', 'partition', 'adaptive', 'spill'],
    sources: ['aqeSkewJoin'],
  },
  {
    id: 'adaptive',
    name: 'Adaptive execution',
    match: ['adaptive query execution', 'adaptive execution'],
    plain: 'Spark changing its plan while the job runs, using the real sizes it sees.',
    more: 'It merges partitions that are too small and splits skewed ones in sort-merge joins. It is on by default.',
    diagram: 'flow',
    hot: 'skew',
    related: ['shuffle', 'skew', 'partition'],
    sources: ['aqeDefault', 'aqeSkewJoin'],
  },
  {
    id: 'spill',
    name: 'Spill to disk',
    match: ['spilling to disk', 'spills to disk', 'spill to disk', 'spilling', 'spills', 'spill'],
    plain: 'When a task has no memory left, Spark writes part of its working data to disk and reads it back later.',
    more: 'The job keeps going, only slower. Some operations cannot spill, and those fail with an out-of-memory error instead.',
    diagram: 'spill',
    hot: 'spill',
    part: 'tasks',
    related: ['execution', 'task', 'skew'],
    sources: ['taskMemoryShare', 'smallerTasks'],
  },
  {
    id: 'rounds',
    name: 'Rounds of tasks',
    match: ['rounds of tasks'],
    plain: 'How many times the whole cluster must fill up with tasks to get through all the partitions.',
    more: 'With 100 cores and 1,000 partitions, that is 10 rounds. Twice the cores, half the rounds. It is a relative measure, not a time.',
    diagram: 'rounds',
    hot: 'rounds',
    part: 'tasks',
    related: ['task', 'partition', 'core'],
    sources: ['timeNotPredicted', 'tasksPerCore'],
  },
  {
    id: 'dynamic-allocation',
    name: 'Dynamic allocation',
    match: ['dynamic allocation'],
    plain: 'Spark adding executors when work queues up, and giving them back when they sit idle.',
    more: 'You set the most it may ask for. Without a ceiling it can ask for more than the cluster holds.',
    diagram: 'scaling',
    hot: 'scaling',
    part: 'cluster',
    related: ['executor', 'shuffle'],
    sources: ['dynamicAllocation', 'dynamicAllocationMax', 'gcpDynamicAllocation'],
  },
];

/** @type {Map<string, Term>} */
const BY_ID = new Map(TERMS.map((term) => [term.id, term]));

/**
 * @param {string} id
 * @returns {Term | undefined}
 */
export function termFor(id) {
  return BY_ID.get(id);
}

/** The term that explains each part of the live picture. */
/** @type {Record<PartId, string>} */
export const TERM_FOR_PART = {
  cluster: 'executor',
  node: 'node',
  system: 'node',
  idle: 'node',
  container: 'container',
  driver: 'driver',
  heap: 'heap',
  unified: 'execution',
  execution: 'execution',
  storage: 'storage',
  user: 'heap',
  reserved: 'heap',
  overhead: 'overhead',
  offheap: 'off-heap',
  python: 'overhead',
  rounding: 'yarn',
  tasks: 'task',
};

/** Every spelling, longest first so that "non-heap overhead" wins over "overhead". */
const SPELLINGS = TERMS.flatMap((term) => term.match.map((text) => ({ text, id: term.id }))).sort(
  (a, b) => b.text.length - a.text.length,
);
/** Short all-capital spellings such as AM and YARN must match in that case only. */
const EXACT_CASE = new Map(
  SPELLINGS.filter((spelling) => spelling.text === spelling.text.toUpperCase()).map((spelling) => [spelling.text, spelling.id]),
);
const ANY_CASE = new Map(
  SPELLINGS.filter((spelling) => spelling.text !== spelling.text.toUpperCase()).map((spelling) => [
    spelling.text.toLowerCase(),
    spelling.id,
  ]),
);
const PATTERN = new RegExp(
  `(?<![\\w-])(${SPELLINGS.map((spelling) => spelling.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`,
  'gi',
);

/**
 * Cuts a sentence into plain text and terms. Each term is marked once, where it first appears.
 * @param {string} text
 * @returns {{ text: string, term?: string }[]}
 */
export function splitTerms(text) {
  /** @type {{ text: string, term?: string }[]} */
  const pieces = [];
  const seen = new Set();
  let last = 0;
  for (const match of text.matchAll(PATTERN)) {
    const found = match[0];
    const id = EXACT_CASE.get(found) ?? ANY_CASE.get(found.toLowerCase());
    if (!id || seen.has(id) || match.index === undefined) continue;
    // "file cache" is the operating system's, not Spark's.
    if (id === 'cache' && text.slice(Math.max(0, match.index - 5), match.index).toLowerCase() === 'file ') continue;
    seen.add(id);
    if (match.index > last) pieces.push({ text: text.slice(last, match.index) });
    pieces.push({ text: found, term: id });
    last = match.index + found.length;
  }
  if (last < text.length) pieces.push({ text: text.slice(last) });
  return pieces;
}
