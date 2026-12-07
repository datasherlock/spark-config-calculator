// @ts-check
/**
 * Which YARN resource calculator suits the workload, and why. Pure.
 * The calculator is a cluster setting. A job cannot change it, so this is advice for whoever builds the cluster.
 */
import { calculate } from './engine.js';
import { int, plural, trim } from './format.js';

/**
 * @typedef {import('./engine.js').Result} Result
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./engine.js').Calculator} Calculator
 * @typedef {import('./sources.js').SourceId} SourceId
 *
 * @typedef {Object} CalculatorAdvice
 * @property {Calculator} current   what the cluster is said to use
 * @property {Calculator} pick      what suits the workload
 * @property {boolean} matches
 * @property {boolean} differs      the two calculators place executors differently with these inputs
 * @property {string} headline
 * @property {string} why           the reasons for the pick, from the workload
 * @property {string} effect        what each calculator does with these inputs
 * @property {string} limit         what the pick does not do
 * @property {string} how           where the setting lives
 * @property {SourceId[]} sources
 */

/** How each calculator is named on screen. */
/** @type {Record<Calculator, string>} */
export const CALCULATOR_NAMES = { default: 'Memory only', dominant: 'Memory and cores' };

/** The value of yarn.scheduler.capacity.resource-calculator for each choice. */
/** @type {Record<Calculator, string>} */
export const CALCULATOR_CLASSES = {
  default: 'org.apache.hadoop.yarn.util.resource.DefaultResourceCalculator',
  dominant: 'org.apache.hadoop.yarn.util.resource.DominantResourceCalculator',
};

/**
 * The rule, in one place:
 * count cores too when other jobs share the cluster or when tasks spend their time computing;
 * memory only is enough for a job that has the cluster to itself and mostly waits for storage or the network.
 * @param {Pick<Inputs, 'sharedCluster' | 'taskKind'>} inputs
 * @returns {Calculator}
 */
export function pickCalculator(inputs) {
  return inputs.sharedCluster || inputs.taskKind === 'cpu' ? 'dominant' : 'default';
}

/**
 * @param {Result} result
 * @returns {CalculatorAdvice | null} null off YARN, where the question does not arise
 */
export function calculatorAdvice(result) {
  const { inputs, resolved: r } = result;
  if (!r.onYarn) return null;
  const current = inputs.calculator;
  const pick = pickCalculator(inputs);
  const onGcp = r.manager === 'gcp';

  const memoryOnly = current === 'default' ? result : calculate({ ...inputs, calculator: 'default' });
  const withCores = current === 'dominant' ? result : calculate({ ...inputs, calculator: 'dominant' });
  const loose = memoryOnly.layout?.perNodeLimit ?? 0;
  const strict = withCores.layout?.perNodeLimit ?? 0;
  const differs = loose !== strict;

  /** @type {string[]} */
  const reasons = [];
  if (pick === 'dominant') {
    if (inputs.sharedCluster) {
      reasons.push(
        'Other jobs run on this cluster at the same time. When YARN counts memory only, it fills a node until the memory is gone, whatever cores the jobs asked for. Counting cores stops YARN from booking more cores on a node than the node offers. It does not reserve CPUs for a job; that takes cgroups.',
      );
    }
    if (inputs.taskKind === 'cpu') {
      reasons.push(
        'Your tasks spend their time computing. When more tasks than cores land on a node, they take turns on the CPU and every one of them slows down. Google’s guide for its managed clusters names the Dominant Resource Calculator as the best practice for CPU-intensive applications.',
      );
    }
  } else {
    reasons.push(
      'This job has the cluster to itself, and its tasks mostly wait for storage or the network. A waiting task does not hold a core, so more tasks than cores on a node does little harm. Counting memory only lets YARN place them, and it is how Hadoop comes out of the box.',
    );
  }

  let effect = '';
  if (loose > 0 && differs) {
    effect = `With your settings, memory only lets YARN put up to ${plural(loose, 'executor')} on one node: ${int(loose * r.executorCores)} tasks on ${trim(r.usableCores, 2)} ${r.usableCores === 1 ? 'core' : 'cores'}. Memory and cores stops at ${int(strict)}, which is ${plural(strict * r.executorCores, 'task')}.`;
  } else if (loose > 0) {
    effect = `With your settings both place the same ${plural(loose, 'executor')} per node, because memory runs out before cores do. The choice starts to matter when executors get smaller or other jobs arrive.`;
  }

  return {
    current,
    pick,
    matches: current === pick,
    differs,
    headline: pick === 'dominant' ? 'Count memory and cores' : 'Memory only is enough',
    why: reasons.join(' '),
    effect,
    limit:
      pick === 'dominant'
        ? 'Counting cores decides where executors go. It does not cap how much CPU an executor uses once it runs; that needs cgroups on the nodes.'
        : 'Counting cores also works here. Tasks then never outnumber the cores a node offers, unless the node is set to offer more cores than it has.',
    how: onGcp
      ? `On Managed Service for Apache Spark, memory and cores is the default from image version 2.2. On an older image, add the cluster property capacity-scheduler:yarn.scheduler.capacity.resource-calculator=${CALCULATOR_CLASSES.dominant} when you create the cluster. A job cannot change it. It also changes how YARN measures every queue’s share, so it is a request for whoever runs the cluster.`
      : 'It is one setting for the whole cluster: yarn.scheduler.capacity.resource-calculator in capacity-scheduler.xml, read by the Capacity Scheduler. A job cannot change it. It also changes how YARN measures every queue’s share, so it is a request for whoever runs the cluster.',
    sources: onGcp
      ? ['gcpCalculator', 'yarnResourceCalculator', 'yarnCalculatorScope', 'sparkCoreRequests', 'yarnCgroups', 'calculatorChoice']
      : ['yarnResourceCalculator', 'yarnCalculatorScope', 'sparkCoreRequests', 'gcpCalculator', 'yarnCgroups', 'calculatorChoice'],
  };
}
