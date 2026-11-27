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

/**
 * @param {Inputs} inputs
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults
 * @returns {string}
 */
export function sparkSubmit(inputs, settings, includeDefaults) {
  const isPython = inputs.language === 'python';
  const lines = ['spark-submit'];
  lines.push(inputs.manager === 'k8s' ? '--master k8s://https://<api-server>:<port>' : '--master yarn');
  lines.push(`--deploy-mode ${inputs.deployMode}`);
  for (const setting of active(settings, includeDefaults)) {
    if (setting.key === 'spark.submit.deployMode') continue;
    lines.push(setting.flag ? `${setting.flag} ${setting.value}` : `--conf ${setting.key}=${setting.value}`);
  }
  if (inputs.manager === 'k8s') lines.push('--conf spark.kubernetes.container.image=<image>');
  if (!isPython) lines.push('--class <main-class>');
  lines.push(isPython ? '<app.py> [arguments]' : '<app.jar> [arguments]');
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
  const properties = active(settings, includeDefaults)
    .map((setting) => `${setting.key}=${setting.value}`)
    .join(',');
  const lines = [isPython ? 'gcloud dataproc jobs submit pyspark <app.py>' : 'gcloud dataproc jobs submit spark'];
  lines.push('--cluster=<cluster>', '--region=<region>');
  if (!isPython) lines.push('--class=<main-class>', '--jars=<app.jar>');
  lines.push(`--properties='${properties}'`);
  lines.push('-- [arguments]');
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
  const platformCalculator = r.manager === 'gcp' ? CALCULATOR_DEFAULTS.gcp : CALCULATOR_DEFAULTS.yarn;
  return [
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.nodemanager.resource.memory-mb',
      value: String(r.usableMemMb),
      label: 'Memory YARN hands out per node',
      entered: inputs.usableMemMb != null,
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.nodemanager.resource.cpu-vcores',
      value: String(r.usableCores),
      label: 'Cores YARN hands out per node',
      entered: inputs.usableCores != null,
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.scheduler.minimum-allocation-mb',
      value: String(r.stepMb),
      label: 'Container step',
      entered: inputs.minAllocMb !== DEFAULT_INPUTS.minAllocMb,
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.scheduler.maximum-allocation-mb',
      value: String(r.maxAllocMb),
      label: 'Largest container',
      entered: inputs.maxAllocMb != null,
    },
    {
      file: 'yarn-site.xml',
      prefix: 'yarn',
      key: 'yarn.scheduler.maximum-allocation-vcores',
      value: String(r.maxAllocVcores),
      label: 'Most cores per container',
      entered: inputs.maxAllocVcores != null,
    },
    {
      file: 'capacity-scheduler.xml',
      prefix: 'capacity-scheduler',
      key: 'yarn.scheduler.capacity.resource-calculator',
      value: CALCULATOR_CLASSES[inputs.calculator],
      label: `What YARN counts: ${CALCULATOR_NAMES[inputs.calculator].toLowerCase()}`,
      entered: inputs.calculator !== platformCalculator,
    },
  ];
}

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
    notes.push(
      `This workload suits "${CALCULATOR_NAMES[advice.pick].toLowerCase()}". The plan was made for "${CALCULATOR_NAMES[advice.current].toLowerCase()}", as entered.`,
    );
    if (advice.pick === 'dominant') notes.push(`To count cores too, use ${CALCULATOR_CLASSES.dominant}`);
  }
  return notes;
}

/**
 * yarn-site.xml and capacity-scheduler.xml entries for a cluster you run yourself.
 * @param {Result} result
 * @param {boolean} includeAssumed
 * @returns {string}
 */
export function yarnClusterXml(result, includeAssumed) {
  const all = clusterSettings(result);
  const written = all.filter((item) => includeAssumed || item.entered);
  const left = all.filter((item) => !written.includes(item));
  const lines = ['<!-- Cluster settings behind this plan. A job cannot change them; they belong to whoever runs the cluster. -->'];
  for (const note of clusterNotes(result, left)) lines.push(`<!-- ${note} -->`);
  for (const file of /** @type {const} */ (['yarn-site.xml', 'capacity-scheduler.xml'])) {
    const rows = written.filter((item) => item.file === file);
    if (!rows.length) continue;
    lines.push('', `<!-- ${file} -->`);
    for (const row of rows) {
      lines.push('<property>', `  <name>${row.key}</name>`, `  <value>${row.value}</value>`, '</property>');
    }
  }
  return lines.join('\n');
}

/**
 * The command that creates a Google Cloud cluster matching the plan.
 * @param {Result} result
 * @param {boolean} includeAssumed
 * @returns {string}
 */
export function dataprocCluster(result, includeAssumed) {
  const { inputs, resolved: r } = result;
  const all = clusterSettings(result);
  const written = all.filter((item) => includeAssumed || item.entered);
  const left = all.filter((item) => !written.includes(item));
  const comments = [
    '# Creates a cluster that matches this plan. Cluster properties are fixed once the cluster exists.',
    `# Workers: ${r.nodeCores} vCPUs and ${inputs.nodeMemGb} GB each. Put a machine type of that size in place of <machine-type>.`,
    ...clusterNotes(result, left).map((note) => `# ${note}`),
  ];
  const lines = ['gcloud dataproc clusters create <cluster>', '--region=<region>', `--num-workers=${r.workers}`, '--worker-machine-type=<machine-type>'];
  if (written.length) {
    lines.push(`--properties='${written.map((item) => `${item.prefix}:${item.key}=${item.value}`).join(',')}'`);
  }
  return `${comments.join('\n')}\n${continued(lines)}`;
}

/**
 * @param {Inputs} inputs
 * @param {Setting[]} settings
 * @param {boolean} includeDefaults
 * @param {Result} [result]  with it, the commands for the cluster are added
 * @returns {Command[]}
 */
export function buildCommands(inputs, settings, includeDefaults, result) {
  /** @type {Command[]} */
  const commands = [
    { id: 'submit', label: 'spark-submit', code: sparkSubmit(inputs, settings, includeDefaults) },
    { id: 'defaults', label: 'spark-defaults.conf', code: sparkDefaults(settings, includeDefaults) },
  ];
  if (inputs.manager === 'gcp') {
    // The product is now Managed Service for Apache Spark; its command line is still "gcloud dataproc".
    commands.push({ id: 'dataproc', label: 'gcloud: job', code: dataproc(inputs, settings, includeDefaults) });
  }
  if (result && inputs.manager !== 'k8s') {
    const note =
      'These are settings of the cluster, not of the job. Only values you entered are written out; the rest are listed as assumptions. Tick the box to write out all of them.';
    commands.push(
      inputs.manager === 'gcp'
        ? { id: 'cluster', label: 'gcloud: cluster', code: dataprocCluster(result, includeDefaults), note }
        : { id: 'cluster', label: 'Cluster settings', code: yarnClusterXml(result, includeDefaults), note },
    );
  }
  return commands;
}
