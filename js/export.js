// @ts-check
/** Builds copy-ready commands from the settings. Pure. */
import { CALCULATOR_DEFAULTS, DEFAULT_INPUTS } from './engine.js';
import { CALCULATOR_CLASSES, CALCULATOR_NAMES, calculatorAdvice } from './advice.js';

/**
 * @typedef {import('./explain.js').Setting} Setting
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./engine.js').Result} Result
 * @typedef {{ id: string, label: string, code: string, note?: string }} Command
 *
 * @typedef {Object} ClusterSetting  one thing the plan takes for granted about the cluster
 * @property {'yarn-site.xml' | 'capacity-scheduler.xml'} file
 * @property {'yarn' | 'capacity-scheduler'} prefix  the Google Cloud cluster-property prefix for that file
 * @property {string} key
 * @property {string} value
 * @property {string} label
 * @property {boolean} entered  the user typed it; otherwise it is the tool's assumption or a default
 * @property {ClusterOrigin} origin  where the value comes from
 *
 * @typedef {'entered' | 'default' | 'assumed'} ClusterOrigin
 *   entered: typed by the user. default: what the platform ships with. assumed: the tool's guess.
 *
 * @typedef {Object} CommandOptions
 * @property {boolean} [clusterAssumed]  the cluster tab also writes the values nobody entered, each one marked
 */

/**
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults
 */
function active(settings, includeDefaults) {
  return settings.filter((setting) => includeDefaults || !setting.isDefault);
}

/**
 * @param {string[]} lines
 * @returns {string}
 */
function continued(lines) {
  return lines.map((line, i) => (i === 0 ? line : `  ${line}`)).join(' \\\n');
}

/** True when the job goes through a YARN queue that other jobs also use. */
const usesQueue = (/** @type {Inputs} */ inputs) => inputs.sharedCluster && inputs.manager !== 'k8s';

/** Said beside every command that has words to fill in. */
export const PLACEHOLDER_NOTE = 'Replace the words in capitals with your own values.';

/**
 * @param {Inputs} inputs
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults
 * @returns {string}
 */
export function sparkSubmit(inputs, settings, includeDefaults) {
  const isPython = inputs.language === 'python';
  const onKubernetes = inputs.manager === 'k8s';
  const inCluster = onKubernetes && inputs.deployMode === 'cluster';
  const lines = ['spark-submit'];
  lines.push(onKubernetes ? '--master k8s://https://API_SERVER:PORT' : '--master yarn');
  lines.push(`--deploy-mode ${inputs.deployMode}`);
  if (usesQueue(inputs)) lines.push('--queue QUEUE');
  for (const setting of active(settings, includeDefaults)) {
    if (setting.key === 'spark.submit.deployMode') continue;
    lines.push(setting.flag ? `${setting.flag} ${setting.value}` : `--conf ${setting.key}=${setting.value}`);
  }
  if (onKubernetes) lines.push('--conf spark.kubernetes.container.image=IMAGE');
  if (inCluster) {
    lines.push(
      '--conf spark.kubernetes.namespace=NAMESPACE',
      '--conf spark.kubernetes.authenticate.driver.serviceAccountName=SERVICE_ACCOUNT',
    );
  }
  if (!isPython) lines.push('--class MAIN_CLASS');
  const file = isPython ? 'APP_PY' : 'APP_JAR';
  // In cluster mode the driver runs in a pod, so the file must already be inside the image.
  lines.push(`${inCluster ? `local:///PATH_IN_IMAGE/${file}` : file} APP_ARGS`);
  return continued(lines);
}

/**
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults
 * @returns {string}
 */
export function sparkDefaults(settings, includeDefaults) {
  const rows = active(settings, includeDefaults);
  const width = rows.reduce((max, row) => Math.max(max, row.key.length), 0);
  return rows.map((row) => `${row.key.padEnd(width)}  ${row.value}`).join('\n');
}

/**
 * @param {Inputs} inputs
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults
 * @returns {string}
 */
export function dataproc(inputs, settings, includeDefaults) {
  const isPython = inputs.language === 'python';
  const pairs = active(settings, includeDefaults).map((setting) => `${setting.key}=${setting.value}`);
  if (usesQueue(inputs)) pairs.push('spark.yarn.queue=QUEUE');
  const lines = [isPython ? 'gcloud dataproc jobs submit pyspark APP_PY' : 'gcloud dataproc jobs submit spark'];
  lines.push('--cluster=CLUSTER_NAME', '--region=REGION');
  if (!isPython) lines.push('--class=MAIN_CLASS', '--jars=APP_JAR');
  lines.push(`--properties='${pairs.join(',')}'`);
  lines.push('-- APP_ARGS');
  return continued(lines);
}

/**
 * What the plan takes for granted about a YARN cluster. A job cannot set any of these.
 * @param {Result} result
 * @returns {ClusterSetting[]}
 */
export function clusterSettings(result) {
  const { inputs, resolved: r } = result;
  if (!r.onYarn) return [];
  const managed = r.manager === 'gcp';
  const platformCalculator = managed ? CALCULATOR_DEFAULTS.gcp : CALCULATOR_DEFAULTS.yarn;
  /** @param {boolean} entered */
  const guess = (entered) => (entered ? 'entered' : 'assumed');
  // 1024 is what Hadoop ships with. A managed cluster sets its own value, so there it is only the tool's guess.
  const stepEntered = inputs.minAllocMb !== DEFAULT_INPUTS.minAllocMb;
  const calculatorEntered = inputs.calculator !== platformCalculator;
  /** @type {Omit<ClusterSetting, 'entered'>[]} */
  const rows = [
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.nodemanager.resource.memory-mb',
      value: String(r.usableMemMb),
      label: 'Memory YARN hands out per node',
      origin: guess(inputs.usableMemMb != null),
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.nodemanager.resource.cpu-vcores',
      value: String(r.usableCores),
      label: 'Cores YARN hands out per node',
      origin: guess(inputs.usableCores != null),
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.scheduler.minimum-allocation-mb',
      value: String(r.stepMb),
      label: 'Container step',
      origin: stepEntered ? 'entered' : managed ? 'assumed' : 'default',
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.scheduler.maximum-allocation-mb',
      value: String(r.maxAllocMb),
      label: 'Largest container',
      origin: guess(inputs.maxAllocMb != null),
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.scheduler.maximum-allocation-vcores',
      value: String(r.maxAllocVcores),
      label: 'Most cores per container',
      origin: guess(inputs.maxAllocVcores != null),
    },
    {
      file: 'capacity-scheduler.xml',
      prefix: 'capacity-scheduler',
      key: 'yarn.scheduler.capacity.resource-calculator',
      value: CALCULATOR_CLASSES[inputs.calculator],
      label: `What YARN counts: ${CALCULATOR_NAMES[inputs.calculator].toLowerCase()}`,
      origin: calculatorEntered ? 'entered' : 'default',
    },
  ];
  return rows.map((row) => ({ ...row, entered: row.origin === 'entered' }));
}

/** First line of everything written for the cluster. */
export const CLUSTER_HEADER = 'For the cluster administrator. These apply to every job on the cluster. Ask before changing them.';

/** The words that mark where a cluster value comes from, when all of them are written out. */
export const ORIGIN_NOTES = Object.freeze({
  entered: 'you entered this',
  default: 'Hadoop default',
  assumed: 'ASSUMED by the tool, not read from your cluster',
});

/**
 * What to say above the cluster settings: which values are guesses, and what the workload would prefer.
 * @param {Result} result
 * @param {ClusterSetting[]} left  settings that were not written out because nobody entered them
 * @returns {string[]}
 */
function clusterNotes(result, left) {
  /** @type {string[]} */
  const notes = [];
  if (left.length) {
    notes.push('The plan also relies on these values. You did not enter them, so they are not set here.');
    notes.push('Read the real ones from the cluster and enter them in the tool:');
    for (const item of left) notes.push(`  ${item.key} = ${item.value}`);
  }
  const advice = calculatorAdvice(result);
  if (advice && !advice.matches) {
    const platformCalculator = result.resolved.manager === 'gcp' ? CALCULATOR_DEFAULTS.gcp : CALCULATOR_DEFAULTS.yarn;
    const origin = result.inputs.calculator === platformCalculator ? 'the platform default' : 'as entered';
    notes.push(
      `This workload suits "${CALCULATOR_NAMES[advice.pick].toLowerCase()}". The plan was made for "${CALCULATOR_NAMES[advice.current].toLowerCase()}", ${origin}.`,
    );
    if (advice.pick === 'dominant') notes.push(`To count cores too, use ${CALCULATOR_CLASSES.dominant}`);
    if (result.resolved.manager !== 'gcp') {
      notes.push('Changing what YARN counts on a running cluster may need a ResourceManager restart. Ask the administrator.');
    }
  }
  return notes;
}

/**
 * yarn-site.xml and capacity-scheduler.xml entries for a cluster you run yourself.
 * @param {Result} result
 * @param {boolean} includeAssumed  also write the values nobody entered, each marked with where it comes from
 * @returns {string}
 */
export function yarnClusterXml(result, includeAssumed) {
  const all = clusterSettings(result);
  const written = all.filter((item) => includeAssumed || item.entered);
  const left = all.filter((item) => !written.includes(item));
  const lines = [`<!-- ${CLUSTER_HEADER} -->`];
  if (includeAssumed && all.some((item) => item.origin === 'assumed')) {
    lines.push('<!-- Values marked ASSUMED are guesses. Replace each one with the real value before using this. -->');
  }
  for (const note of clusterNotes(result, left)) lines.push(`<!-- ${note} -->`);
  for (const file of /** @type {const} */ (['yarn-site.xml', 'capacity-scheduler.xml'])) {
    const rows = written.filter((item) => item.file === file);
    if (!rows.length) continue;
    lines.push('', `<!-- ${file} -->`);
    for (const row of rows) {
      const mark = includeAssumed ? ` <!-- ${ORIGIN_NOTES[row.origin]} -->` : '';
      lines.push('<property>', `  <name>${row.key}</name>`, `  <value>${row.value}</value>${mark}`, '</property>');
    }
  }
  return lines.join('\n');
}

/**
 * The command that creates a Google Cloud cluster matching the plan.
 * @param {Result} result
 * @param {boolean} includeAssumed  also write the values nobody entered, and name them in a comment
 * @returns {string}
 */
export function dataprocCluster(result, includeAssumed) {
  const { inputs, resolved: r } = result;
  const all = clusterSettings(result);
  const written = all.filter((item) => includeAssumed || item.entered);
  const left = all.filter((item) => !written.includes(item));
  const assumed = written.filter((item) => item.origin === 'assumed');
  const comments = [
    `# ${CLUSTER_HEADER}`,
    '# Creates a cluster that matches this plan. Cluster properties are fixed once the cluster exists.',
    `# Workers: ${r.nodeCores} vCPUs and ${inputs.nodeMemGb} GB each. Put a machine type of that size in place of MACHINE_TYPE.`,
    "# IMAGE_VERSION: 2.2 or later. The plan relies on that image's defaults.",
    ...(r.workers < 2
      ? ['# Note: standard clusters require at least 2 workers (--num-workers=2 or more). For one machine, use --single-node instead.']
      : []),
    ...clusterNotes(result, left).map((note) => `# ${note}`),
  ];
  if (assumed.length) {
    comments.push('# ASSUMED by the tool, not read from your cluster. Check each one before you run this:');
    for (const item of assumed) comments.push(`#   ${item.prefix}:${item.key}=${item.value}`);
  }
  const lines = [
    'gcloud dataproc clusters create CLUSTER_NAME',
    '--region=REGION',
    '--image-version=IMAGE_VERSION',
    `--num-workers=${r.workers}`,
    '--worker-machine-type=MACHINE_TYPE',
  ];
  if (written.length) {
    lines.push(`--properties='${written.map((item) => `${item.prefix}:${item.key}=${item.value}`).join(',')}'`);
  }
  return `${comments.join('\n')}\n${continued(lines)}`;
}

/**
 * @param {Inputs} inputs
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults  job commands also carry settings that equal a default. The cluster tab ignores it.
 * @param {Result} [result]  with it, the commands for the cluster are added
 * @param {CommandOptions} [options]
 * @returns {Command[]}
 */
export function buildCommands(inputs, settings, includeDefaults, result, options = {}) {
  const clusterAssumed = options.clusterAssumed ?? false;
  /** @type {Command[]} */
  const commands = [
    { id: 'submit', label: 'spark-submit', code: sparkSubmit(inputs, settings, includeDefaults), note: PLACEHOLDER_NOTE },
    { id: 'defaults', label: 'spark-defaults.conf', code: sparkDefaults(settings, includeDefaults) },
  ];
  if (inputs.manager === 'gcp') {
    // The product is now Managed Service for Apache Spark; its command line is still "gcloud dataproc".
    commands.push({
      id: 'dataproc',
      label: 'gcloud: job',
      code: dataproc(inputs, settings, includeDefaults),
      note: PLACEHOLDER_NOTE,
    });
  }
  if (result && inputs.manager !== 'k8s') {
    const about = 'These are settings of the cluster, not of the job.';
    const note = clusterAssumed
      ? `${about} Every value is written out. The ones marked ASSUMED are the tool's guesses, so check them first.`
      : `${about} Only values you entered are written out. The rest are listed as assumptions.`;
    commands.push(
      inputs.manager === 'gcp'
        ? { id: 'cluster', label: 'gcloud: cluster', code: dataprocCluster(result, clusterAssumed), note: `${note} ${PLACEHOLDER_NOTE}` }
        : { id: 'cluster', label: 'Cluster settings', code: yarnClusterXml(result, clusterAssumed), note },
    );
  }
  return commands;
}
