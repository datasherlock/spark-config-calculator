// @ts-check
/**
 * Parses pasted Spark configurations (spark-submit, gcloud dataproc, spark-defaults.conf,
 * JSON/Python dicts, and Spark-on-Kubernetes YAML) into a calculator Inputs patch plus
 * doc-backed config-level findings. Pure: no DOM, no I/O.
 */
import { DEFAULT_INPUTS, SPARK, calculate } from './engine.js';
import { coerce, displayValue, fieldFor, resolveText, switchPlatform } from './fields.js';
import { size } from './format.js';

/**
 * @typedef {import('./engine.js').Inputs} Inputs
 * @typedef {import('./engine.js').Manager} Manager
 * @typedef {import('./fields.js').InputKey} InputKey
 * @typedef {import('./sources.js').SourceId} SourceId
 *
 * @typedef {'spark-submit' | 'gcloud' | 'properties' | 'dict' | 'k8s-yaml' | 'unknown'} ConfigFormat
 *
 * @typedef {Object} MatchedSetting
 * @property {InputKey} key
 * @property {string} label
 * @property {string} value
 * @property {string} raw
 *
 * @typedef {Object} ImportFinding
 * @property {string} id
 * @property {'warn' | 'info'} level
 * @property {string} title
 * @property {string} text
 * @property {string} [tip]
 * @property {SourceId[]} sources
 *
 * @typedef {Object} ParsedConfig
 * @property {ConfigFormat} format
 * @property {Partial<Inputs>} patch
 * @property {MatchedSetting[]} matched
 * @property {string[]} ignored
 * @property {ImportFinding[]} findings
 *
 * @typedef {Object} ImportSample
 * @property {string} id
 * @property {string} label
 * @property {string} text
 */

/** @type {Record<ConfigFormat, string>} */
export const FORMAT_LABELS = {
  'spark-submit': 'spark-submit',
  gcloud: 'gcloud dataproc',
  properties: 'spark-defaults.conf',
  dict: 'Python / JSON dict',
  'k8s-yaml': 'Kubernetes YAML',
  unknown: 'Config text',
};

/** Three realistic configs that highlight common sizing issues immediately. */
/** @type {readonly ImportSample[]} */
export const IMPORT_SAMPLES = Object.freeze([
  {
    id: 'legacy-yarn',
    label: 'Legacy 40 GB YARN job',
    text: [
      'spark-submit \\',
      '  --master yarn \\',
      '  --deploy-mode cluster \\',
      '  --num-executors 20 \\',
      '  --executor-cores 8 \\',
      '  --executor-memory 40g \\',
      '  --driver-memory 8g \\',
      '  --conf spark.sql.shuffle.partitions=200 \\',
      '  --conf spark.memory.fraction=0.8 \\',
      '  --class com.example.NightlyEtl \\',
      '  etl-job.jar',
    ].join('\n'),
  },
  {
    id: 'pyspark-da',
    label: 'PySpark with dynamic allocation',
    text: [
      '# PySpark spark-defaults.conf',
      'spark.master                         yarn',
      'spark.pyspark.python                 python3',
      'spark.executor.cores                 5',
      'spark.executor.memory                16g',
      'spark.executor.memoryOverhead        512m',
      'spark.dynamicAllocation.enabled      true',
      'spark.dynamicAllocation.maxExecutors 40',
      'spark.executor.instances             12',
    ].join('\n'),
  },
  {
    id: 'gcp-pyspark',
    label: 'Google Cloud PySpark',
    text: [
      'gcloud dataproc jobs submit pyspark gs://my-bucket/jobs/transform.py \\',
      '  --cluster=analytics-prod \\',
      '  --region=us-central1 \\',
      "  --properties='spark.submit.deployMode=cluster,spark.executor.cores=4,spark.executor.memory=12g,spark.driver.memory=4g,spark.dynamicAllocation.enabled=true,spark.dynamicAllocation.minExecutors=2,spark.dynamicAllocation.maxExecutors=40'",
    ].join('\n'),
  },
]);

/**
 * Parses a Spark memory/byte size string into MiB (rounded to nearest integer), or null if invalid.
 * Supports g/gb/gib, m/mb/mib, k/kb/kib, t/tb/tib, b, and bare numbers (in MiB or bytes per defaultUnit).
 * @param {string} raw
 * @param {'m' | 'b'} [defaultUnit]
 * @returns {number | null}
 */
export function parseMemoryMb(raw, defaultUnit = 'm') {
  const clean = stripQuotes(raw).trim().toLowerCase();
  const match = clean.match(/^(\d+(?:\.\d+)?)\s*(t|tb|tib|g|gb|gib|m|mb|mib|k|kb|kib|b)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = match[2] ?? defaultUnit;
  if (unit.startsWith('t')) return Math.round(amount * 1024 * 1024);
  if (unit.startsWith('g')) return Math.round(amount * 1024);
  if (unit.startsWith('m')) return Math.round(amount);
  if (unit.startsWith('k')) return Math.round(amount / 1024);
  return Math.round(amount / (1024 * 1024));
}

/** @param {string} raw */
function stripQuotes(raw) {
  const trimmed = raw.trim();
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/** @param {string} raw @returns {boolean | null} */
function parseBool(raw) {
  const value = stripQuotes(raw).trim().toLowerCase();
  if (value === 'true' || value === '1' || value === 'yes') return true;
  if (value === 'false' || value === '0' || value === 'no') return false;
  return null;
}

/**
 * Shell-like tokenizer for spark-submit and gcloud commands. Preserves quoted values and handles line continuations.
 * @param {string} text
 * @returns {string[]}
 */
function tokenizeShell(text) {
  const uncommented = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n')
    .replace(/\\\n/g, ' ');
  /** @type {string[]} */
  const tokens = [];
  let current = '';
  /** @type {'' | "'" | '"'} */
  let quote = '';
  let inToken = false;
  for (let i = 0; i < uncommented.length; i++) {
    const ch = uncommented[i] ?? '';
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < uncommented.length) {
        current += uncommented[++i];
      } else if (ch === quote) {
        quote = '';
      } else {
        current += ch;
      }
      inToken = true;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
    } else if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
    } else {
      current += ch;
      inToken = true;
    }
  }
  if (inToken) tokens.push(current);
  return tokens;
}

/**
 * Splits a gcloud `--properties` argument, supporting custom delimiters like `^#^a=1#b=2`.
 * @param {string} raw
 * @returns {[string, string][]}
 */
function parseGcloudProperties(raw) {
  let delim = ',';
  let body = raw;
  const custom = raw.match(/^\^([^^]+)\^([\s\S]*)$/);
  if (custom && custom[1]) {
    delim = custom[1];
    body = custom[2] ?? '';
  }
  /** @type {[string, string][]} */
  const pairs = [];
  for (const piece of body.split(delim)) {
    const idx = piece.indexOf('=');
    if (idx <= 0) continue;
    let key = piece.slice(0, idx).trim();
    const value = piece.slice(idx + 1).trim();
    key = key.replace(/^(spark|yarn|capacity-scheduler):/, '');
    if (key) pairs.push([key, value]);
  }
  return pairs;
}

/** @typedef {{ key: string, value: string, raw: string }} RawEntry */

const SPARK_SUBMIT_FLAG_TO_KEY = /** @type {Record<string, string>} */ ({
  '--master': 'spark.master',
  '--deploy-mode': 'spark.submit.deployMode',
  '--executor-cores': 'spark.executor.cores',
  '--executor-memory': 'spark.executor.memory',
  '--num-executors': 'spark.executor.instances',
  '--driver-memory': 'spark.driver.memory',
  '--driver-cores': 'spark.driver.cores',
  '--queue': 'spark.yarn.queue',
});

/** Non-sizing CLI flags that consume one argument so their values are not mistaken for files or keys. */
const CLI_VALUE_FLAGS = new Set([
  '--class',
  '--name',
  '--jars',
  '--py-files',
  '--files',
  '--archives',
  '--packages',
  '--exclude-packages',
  '--repositories',
  '--properties-file',
  '--principal',
  '--keytab',
  '--proxy-user',
  '--driver-class-path',
  '--driver-java-options',
  '--driver-library-path',
  '--cluster',
  '--region',
  '--zone',
  '--project',
  '--image-version',
  '--bucket',
  '--labels',
  '--async',
  '--master-machine-type',
  '--worker-machine-type',
]);

/**
 * Detects input format and extracts raw Spark/YARN property pairs plus platform/language hints.
 * @param {string} text
 * @returns {{ format: ConfigFormat, entries: RawEntry[], hintedManager: Manager | null, hintedLanguage: 'python' | null, extraIgnored: string[] }}
 */
function extractEntries(text) {
  /** @type {RawEntry[]} */
  const entries = [];
  /** @type {string[]} */
  const extraIgnored = [];
  /** @type {Manager | null} */
  let hintedManager = null;
  /** @type {'python' | null} */
  let hintedLanguage = null;

  const trimmed = text.trim();
  if (!trimmed) return { format: 'unknown', entries, hintedManager, hintedLanguage, extraIgnored };

  const isGcloud = /\bgcloud\b[\s\S]*\bdataproc\b/i.test(trimmed) || /(?:^|\s)--properties(?:=|\s)/m.test(trimmed);
  const isSparkSubmit =
    !isGcloud &&
    (/\bspark-submit\b/i.test(trimmed) ||
      /(?:^|\s)--(executor-cores|executor-memory|num-executors|driver-memory|driver-cores|deploy-mode|master|conf|queue)(?:=|\s)/m.test(
        trimmed,
      ));
  const isYaml =
    !isGcloud &&
    !isSparkSubmit &&
    (/(?:^|\n)\s*sparkConf\s*:/m.test(trimmed) ||
      /apiVersion\s*:\s*.*spark/i.test(trimmed) ||
      (/(?:^|\n)\s*(?:executor|driver)\s*:\s*(?:\n|$)/m.test(trimmed) && /(?:^|\n)\s+(?:cores|memory|instances|memoryOverhead)\s*:/m.test(trimmed)));
  const isDict =
    !isGcloud &&
    !isSparkSubmit &&
    !isYaml &&
    (/['"][a-zA-Z0-9._-]+['"]\s*:/.test(trimmed) || /\bSparkSubmitOperator\b/.test(trimmed));

  if (isGcloud) {
    hintedManager = 'gcp';
    const tokens = tokenizeShell(trimmed);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i] ?? '';
      if (tok === '--') break;
      if (tok === 'pyspark' || (/\.py$/i.test(tok) && !tok.startsWith('-'))) hintedLanguage = 'python';
      if (tok === '--properties' && i + 1 < tokens.length) {
        for (const [key, value] of parseGcloudProperties(tokens[++i] ?? '')) {
          entries.push({ key, value, raw: `${key}=${value}` });
        }
      } else if (tok.startsWith('--properties=')) {
        for (const [key, value] of parseGcloudProperties(tok.slice('--properties='.length))) {
          entries.push({ key, value, raw: `${key}=${value}` });
        }
      } else if (tok === '--num-workers' && i + 1 < tokens.length) {
        const value = tokens[++i] ?? '';
        entries.push({ key: '_workers', value, raw: `--num-workers ${value}` });
      } else if (tok.startsWith('--num-workers=')) {
        const value = tok.slice('--num-workers='.length);
        entries.push({ key: '_workers', value, raw: tok });
      }
    }
    return { format: 'gcloud', entries, hintedManager, hintedLanguage, extraIgnored };
  }

  if (isSparkSubmit) {
    const tokens = tokenizeShell(trimmed);
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i] ?? '';
      if (tok === '--') break;
      if (tok === 'pyspark') {
        hintedLanguage = 'python';
        continue;
      }
      if (tok === '--conf' || tok === '-c') {
        const pair = tokens[++i] ?? '';
        const eq = pair.indexOf('=');
        if (eq > 0) entries.push({ key: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), raw: `${tok} ${pair}` });
        continue;
      }
      if (tok.startsWith('--conf=') || tok.startsWith('-c=')) {
        const pair = tok.slice(tok.indexOf('=') + 1);
        const eq = pair.indexOf('=');
        if (eq > 0) entries.push({ key: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), raw: tok });
        continue;
      }
      const eq = tok.indexOf('=');
      const flag = eq > 0 ? tok.slice(0, eq) : tok;
      const mapped = SPARK_SUBMIT_FLAG_TO_KEY[flag];
      if (mapped) {
        const value = eq > 0 ? tok.slice(eq + 1) : (tokens[++i] ?? '');
        if (value) entries.push({ key: mapped, value, raw: eq > 0 ? tok : `${flag} ${value}` });
        continue;
      }
      if (flag === '--total-executor-cores') {
        if (eq < 0 && i + 1 < tokens.length) i++;
        extraIgnored.push('--total-executor-cores');
        continue;
      }
      if (CLI_VALUE_FLAGS.has(flag)) {
        if (eq < 0 && i + 1 < tokens.length) i++;
        continue;
      }
      if (!tok.startsWith('-') && (/\.py$/i.test(tok) || tok === 'APP_PY')) {
        hintedLanguage = 'python';
      }
    }
    return { format: 'spark-submit', entries, hintedManager, hintedLanguage, extraIgnored };
  }

  if (isYaml) {
    hintedManager = 'k8s';
    /** @type {'' | 'sparkConf' | 'executor' | 'driver'} */
    let section = '';
    let sectionIndent = -1;
    const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
      const clean = line.replace(/#.*$/, '');
      if (!clean.trim()) continue;
      const indent = line.search(/\S/);
      if (section && indent <= sectionIndent) {
        section = '';
        sectionIndent = -1;
      }
      const match = clean.match(/^\s*(['"]?)([a-zA-Z0-9._-]+)\1\s*:\s*(.*)$/);
      if (!match) continue;
      const key = match[2] ?? '';
      const val = stripQuotes(match[3] ?? '');
      if (!val) {
        if (key === 'sparkConf' || key === 'executor' || key === 'driver') {
          section = key;
          sectionIndent = indent;
        }
        continue;
      }
      if (section === 'sparkConf') {
        entries.push({ key, value: val, raw: `${key}: ${val}` });
      } else if (section === 'executor') {
        const map = /** @type {Record<string, string>} */ ({
          cores: 'spark.executor.cores',
          memory: 'spark.executor.memory',
          memoryOverhead: 'spark.executor.memoryOverhead',
          instances: 'spark.executor.instances',
        });
        if (map[key]) entries.push({ key: map[key], value: val, raw: `executor.${key}: ${val}` });
        else extraIgnored.push(`executor.${key}`);
      } else if (section === 'driver') {
        const map = /** @type {Record<string, string>} */ ({
          cores: 'spark.driver.cores',
          memory: 'spark.driver.memory',
        });
        if (map[key]) entries.push({ key: map[key], value: val, raw: `driver.${key}: ${val}` });
        else extraIgnored.push(`driver.${key}`);
      } else if (key === 'type' && val.toLowerCase() === 'python') {
        hintedLanguage = 'python';
      } else if (key === 'mode' && (val === 'cluster' || val === 'client')) {
        entries.push({ key: 'spark.submit.deployMode', value: val, raw: `mode: ${val}` });
      } else if (key.startsWith('spark.')) {
        entries.push({ key, value: val, raw: `${key}: ${val}` });
      }
    }
    return { format: 'k8s-yaml', entries, hintedManager, hintedLanguage, extraIgnored };
  }

  if (isDict) {
    const pairRe = /(['"])([a-zA-Z0-9._-]+)\1\s*:\s*('[^']*'|"[^"]*"|true|false|True|False|-?\d+(?:\.\d+)?)/g;
    for (const match of trimmed.matchAll(pairRe)) {
      const key = match[2] ?? '';
      const value = stripQuotes(match[3] ?? '');
      entries.push({ key, value, raw: `${key}: ${value}` });
    }
    const kwMap = /** @type {Record<string, string>} */ ({
      executor_cores: 'spark.executor.cores',
      executor_memory: 'spark.executor.memory',
      num_executors: 'spark.executor.instances',
      driver_memory: 'spark.driver.memory',
      driver_cores: 'spark.driver.cores',
      deploy_mode: 'spark.submit.deployMode',
    });
    const kwRe = /\b(executor_cores|executor_memory|num_executors|driver_memory|driver_cores|deploy_mode)\s*=\s*('[^']*'|"[^"]*"|-?\d+(?:\.\d+)?)/g;
    for (const match of trimmed.matchAll(kwRe)) {
      const kw = match[1] ?? '';
      const value = stripQuotes(match[2] ?? '');
      const mapped = kwMap[kw];
      if (mapped) entries.push({ key: mapped, value, raw: `${kw}=${value}` });
    }
    if (/application\s*=\s*['"][^'"]+\.py['"]/.test(trimmed)) hintedLanguage = 'python';
    return { format: 'dict', entries, hintedManager, hintedLanguage, extraIgnored };
  }

  // XML <property><name>...</name><value>...</value></property> (e.g. yarn-site.xml)
  if (/<property>[\s\S]*?<name>/i.test(trimmed)) {
    const xmlRe = /<property>\s*<name>([^<]+)<\/name>\s*<value>([^<]+)<\/value>\s*<\/property>/gi;
    for (const match of trimmed.matchAll(xmlRe)) {
      const key = (match[1] ?? '').trim();
      const value = (match[2] ?? '').trim();
      if (key) entries.push({ key, value, raw: `${key}=${value}` });
    }
    return { format: 'properties', entries, hintedManager, hintedLanguage, extraIgnored };
  }

  // spark-defaults.conf / .properties (key=value or key   value)
  for (const line of trimmed.replace(/\r\n/g, '\n').split('\n')) {
    const clean = line.trim();
    if (!clean || clean.startsWith('#') || clean.startsWith('//')) continue;
    const eq = clean.match(/^([a-zA-Z0-9._-]+)\s*=\s*(.+)$/);
    const ws = !eq ? clean.match(/^([a-zA-Z0-9._-]+)\s+(.+)$/) : null;
    const match = eq ?? ws;
    if (!match) continue;
    const key = match[1] ?? '';
    const value = stripQuotes((match[2] ?? '').replace(/\s+#.*$/, '').trim());
    if (key && value !== '') entries.push({ key, value, raw: clean });
  }
  return { format: entries.length ? 'properties' : 'unknown', entries, hintedManager, hintedLanguage, extraIgnored };
}

/**
 * Parses a pasted Spark config into a validated Inputs patch, list of recognized settings,
 * unmodeled keys, and doc-backed config-level findings.
 * @param {string} text
 * @param {Inputs} [currentInputs]
 * @returns {ParsedConfig}
 */
export function parseSparkConfig(text, currentInputs = DEFAULT_INPUTS) {
  const { format, entries, hintedManager, hintedLanguage, extraIgnored } = extractEntries(text);
  /** @type {Partial<Inputs>} */
  const patch = {};
  /** @type {Map<InputKey, MatchedSetting>} */
  const matchedMap = new Map();
  /** @type {Set<string>} */
  const ignored = new Set(extraIgnored);
  /** @type {ImportFinding[]} */
  const findings = [];

  /** Last raw value seen per normalized key (for cross-flag audit rules). */
  /** @type {Map<string, RawEntry>} */
  const rawProps = new Map();
  for (const entry of entries) rawProps.set(entry.key, entry);

  /** @type {Manager | null} */
  let detectedManager = hintedManager;
  const masterEntry = rawProps.get('spark.master');
  if (masterEntry) {
    const master = masterEntry.value.toLowerCase();
    if (master === 'yarn') detectedManager = 'yarn';
    else if (master.startsWith('k8s://') || master === 'k8s') detectedManager = 'k8s';
    else if (master.startsWith('local') || master.startsWith('spark://')) {
      findings.push({
        id: 'unsupported-master',
        level: 'info',
        title: `Master "${masterEntry.value}" is outside this calculator`,
        text: 'This tool models YARN, Google Cloud (Managed Service for Apache Spark), and Kubernetes. Your current platform setting is kept while the executor and memory flags are audited.',
        sources: ['deployModes'],
      });
      ignored.add('spark.master');
    } else {
      ignored.add('spark.master');
    }
  }
  if (!detectedManager && entries.some((e) => e.key.startsWith('spark.kubernetes.'))) {
    detectedManager = 'k8s';
  }

  /**
   * Coerces and records one mapped input into `patch` and `matchedMap`.
   * @template {InputKey} K
   * @param {K} key
   * @param {unknown} rawVal
   * @param {string} rawText
   * @param {string} [displayOverride]
   */
  const record = (key, rawVal, rawText, displayOverride) => {
    const field = fieldFor(key);
    const coerced = coerce(field, rawVal);
    if (coerced === undefined) return false;
    /** @type {Record<string, unknown>} */ (patch)[key] = coerced;
    const previewInputs = /** @type {Inputs} */ ({ ...currentInputs, ...patch });
    matchedMap.set(key, {
      key,
      label: resolveText(field.label, previewInputs),
      value: displayOverride ?? displayValue(field, previewInputs),
      raw: rawText,
    });
    return true;
  };

  if (detectedManager) {
    if (detectedManager !== currentInputs.manager) {
      Object.assign(patch, switchPlatform(currentInputs, detectedManager));
    }
    record('manager', detectedManager, masterEntry?.raw ?? FORMAT_LABELS[format]);
  }
  if (hintedLanguage === 'python') {
    record('language', 'python', format === 'gcloud' ? 'pyspark' : 'Python script');
  }

  /** @type {RawEntry | null} */
  let fixedOverheadEntry = null;
  let explicitOverheadFactor = false;
  const daRaw = rawProps.get('spark.dynamicAllocation.enabled');
  const daExplicit = daRaw ? parseBool(daRaw.value) : null;
  const effectiveDynamic = daExplicit ?? patch.dynamicAllocation ?? currentInputs.dynamicAllocation;

  const offHeapEnabledRaw = rawProps.get('spark.memory.offHeap.enabled');
  const offHeapEnabled = offHeapEnabledRaw ? parseBool(offHeapEnabledRaw.value) : null;

  for (const entry of entries) {
    const { key, value, raw } = entry;
    if (key === 'spark.master') continue;
    if (key === '_workers') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) record('workers', n, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.submit.deployMode') {
      const mode = value.toLowerCase();
      if (mode === 'client' || mode === 'cluster') record('deployMode', mode, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.executor.cores') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) record('executorCores', n, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.executor.memory') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null && mb >= 1) record('executorMemMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.executor.memoryOverheadFactor') {
      const f = Number(value);
      if (Number.isFinite(f) && f >= 0 && f <= 1) {
        explicitOverheadFactor = true;
        record('overheadFactor', f, raw);
      } else ignored.add(key);
      continue;
    }
    if (key === 'spark.executor.memoryOverhead') {
      fixedOverheadEntry = entry;
      continue;
    }
    if (key === 'spark.executor.minMemoryOverhead') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null) record('minOverheadMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.memory.offHeap.enabled') {
      continue;
    }
    if (key === 'spark.memory.offHeap.size') {
      const mb = parseMemoryMb(value, 'b');
      if (mb !== null) {
        if (offHeapEnabled === false && mb > 0) {
          record('offHeapMb', 0, raw, '0 MB (disabled)');
        } else {
          record('offHeapMb', mb, raw);
        }
      } else ignored.add(key);
      continue;
    }
    if (key === 'spark.executor.pyspark.memory') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null) {
        record('pysparkMemMb', mb, raw);
        if (mb > 0 && !matchedMap.has('language')) record('language', 'python', raw);
      } else ignored.add(key);
      continue;
    }
    if (key === 'spark.pyspark.python' || key === 'spark.pyspark.driver.python') {
      record('language', 'python', raw);
      continue;
    }
    if (key === 'spark.dynamicAllocation.enabled') {
      const bool = parseBool(value);
      if (bool !== null) record('dynamicAllocation', bool, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.dynamicAllocation.minExecutors') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) record('minExecutors', n, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.dynamicAllocation.maxExecutors') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) record('executorCount', n, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.executor.instances') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) {
        if (!effectiveDynamic) record('executorCount', n, raw);
      } else ignored.add(key);
      continue;
    }
    if (key === 'spark.driver.memory') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null && mb >= 1) record('driverMemMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.driver.cores') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) record('driverCores', n, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.memory.fraction') {
      const f = Number(value);
      if (Number.isFinite(f)) record('memoryFraction', f, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.memory.storageFraction') {
      const f = Number(value);
      if (Number.isFinite(f)) record('storageFraction', f, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.sql.files.maxPartitionBytes') {
      const mb = parseMemoryMb(value, 'b');
      if (mb !== null && mb >= 1) record('maxPartitionMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.serializer') {
      if (/KryoSerializer/i.test(value)) record('kryo', true, raw);
      else if (/JavaSerializer/i.test(value)) record('kryo', false, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'spark.yarn.queue') {
      record('sharedCluster', true, raw, `On (queue ${value})`);
      continue;
    }
    if (key === 'yarn.scheduler.capacity.resource-calculator') {
      if (/DominantResourceCalculator/i.test(value)) record('calculator', 'dominant', raw);
      else if (/DefaultResourceCalculator/i.test(value)) record('calculator', 'default', raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'yarn.nodemanager.resource.memory-mb') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null && mb >= 1) record('usableMemMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'yarn.nodemanager.resource.cpu-vcores') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) record('usableCores', n, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'yarn.scheduler.minimum-allocation-mb') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null && mb >= 1) record('minAllocMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'yarn.scheduler.maximum-allocation-mb') {
      const mb = parseMemoryMb(value, 'm');
      if (mb !== null && mb >= 1) record('maxAllocMb', mb, raw);
      else ignored.add(key);
      continue;
    }
    if (key === 'yarn.scheduler.maximum-allocation-vcores') {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 1) record('maxAllocVcores', n, raw);
      else ignored.add(key);
      continue;
    }
    // Auxiliary keys checked by the audit rules below: keep them out of "ignored" only when handled cleanly.
    if (
      key === 'spark.dynamicAllocation.shuffleTracking.enabled' ||
      key === 'spark.shuffle.service.enabled' ||
      key === 'spark.decommission.enabled' ||
      key === 'spark.storage.decommission.shuffleBlocks.enabled'
    ) {
      continue;
    }
    if (key === 'spark.sql.adaptive.enabled' || key === 'spark.sql.adaptive.skewJoin.enabled') {
      if (parseBool(value) === true) continue;
      ignored.add(key);
      continue;
    }
    ignored.add(key);
  }

  // Convert fixed spark.executor.memoryOverhead into overheadFactor (+ minOverheadMb if needed) so engine math matches.
  if (fixedOverheadEntry && !explicitOverheadFactor) {
    const overheadMb = parseMemoryMb(fixedOverheadEntry.value, 'm');
    if (overheadMb !== null) {
      const trial = calculate({ ...currentInputs, ...patch });
      const heapMb = patch.executorMemMb ?? currentInputs.executorMemMb ?? trial.executor?.heapMb ?? 4096;
      const ratio = heapMb > 0 ? Number(Math.min(1, overheadMb / heapMb).toFixed(4)) : SPARK.overheadFactor;
      record('overheadFactor', ratio, fixedOverheadEntry.raw, `${ratio} (from ${size(overheadMb)})`);
      const minFloor = patch.minOverheadMb ?? currentInputs.minOverheadMb;
      if (overheadMb < minFloor || overheadMb > heapMb) {
        record('minOverheadMb', overheadMb, fixedOverheadEntry.raw);
      }
    } else {
      ignored.add(fixedOverheadEntry.key);
    }
  } else if (fixedOverheadEntry && explicitOverheadFactor) {
    ignored.add(fixedOverheadEntry.key);
  }

  // ---------- Config-level anti-patterns (doc-backed only) ----------

  const shuffleService = rawProps.has('spark.shuffle.service.enabled')
    ? parseBool(rawProps.get('spark.shuffle.service.enabled')?.value ?? '')
    : null;
  const shuffleTracking = rawProps.has('spark.dynamicAllocation.shuffleTracking.enabled')
    ? parseBool(rawProps.get('spark.dynamicAllocation.shuffleTracking.enabled')?.value ?? '')
    : null;
  const decommissionShuffle =
    parseBool(rawProps.get('spark.decommission.enabled')?.value ?? '') === true &&
    parseBool(rawProps.get('spark.storage.decommission.shuffleBlocks.enabled')?.value ?? '') === true;
  const customShuffleIo = rawProps.has('spark.shuffle.sort.io.plugin.class');

  const finalManager = patch.manager ?? currentInputs.manager;
  if (daExplicit === true && shuffleService !== true && shuffleTracking !== true && !decommissionShuffle && !customShuffleIo) {
    if (shuffleTracking === false) {
      findings.push({
        id: 'da-no-shuffle-support',
        level: 'warn',
        title: 'Dynamic allocation has shuffle tracking turned off and no external shuffle service',
        text: 'Spark requires either an external shuffle service (spark.shuffle.service.enabled=true) or shuffle tracking (spark.dynamicAllocation.shuffleTracking.enabled=true) so idle executors can be removed without deleting shuffle files.',
        tip: '--conf spark.dynamicAllocation.shuffleTracking.enabled=true',
        sources: ['dynamicAllocationRequiresShuffle', 'shuffleTracking'],
      });
    } else if (finalManager !== 'gcp') {
      findings.push({
        id: 'da-no-shuffle-support',
        level: 'warn',
        title: 'Dynamic allocation is on without shuffle tracking or an external shuffle service set',
        text: 'Spark requires either spark.shuffle.service.enabled=true (with an external shuffle service on each worker) or spark.dynamicAllocation.shuffleTracking.enabled=true so executors can scale down without losing shuffle files. Set shuffle tracking explicitly unless your cluster runs an external shuffle service.',
        tip: '--conf spark.dynamicAllocation.shuffleTracking.enabled=true',
        sources: ['dynamicAllocationRequiresShuffle', 'shuffleTracking'],
      });
    }
  }

  const instancesEntry = rawProps.get('spark.executor.instances');
  if (instancesEntry && effectiveDynamic) {
    const onGcpDefault = finalManager === 'gcp' && daExplicit === null;
    findings.push({
      id: 'instances-with-da',
      level: 'warn',
      title: `${instancesEntry.raw.startsWith('--num-executors') ? '--num-executors' : 'spark.executor.instances'} is set while dynamic allocation is on`,
      text: onGcpDefault
        ? `Managed Service for Apache Spark turns dynamic allocation on by default. With dynamic allocation enabled, spark.executor.instances (${instancesEntry.value}) only sets the initial number of executors, not a fixed count. Set spark.dynamicAllocation.enabled=false for a fixed count, or use spark.dynamicAllocation.maxExecutors for a ceiling.`
        : `With spark.dynamicAllocation.enabled=true, spark.executor.instances (${instancesEntry.value}) only sets the initial number of executors, not a fixed count or upper limit. Use spark.dynamicAllocation.maxExecutors to cap the cluster, or turn dynamic allocation off for a fixed count.`,
      sources: onGcpDefault
        ? ['gcpDynamicAllocation', 'executorInstances', 'dynamicAllocationInitial', 'dynamicAllocationMax']
        : ['executorInstances', 'dynamicAllocationInitial', 'dynamicAllocationMax'],
    });
  }

  const offHeapSizeRaw = rawProps.get('spark.memory.offHeap.size');
  const offHeapSizeMb = offHeapSizeRaw ? parseMemoryMb(offHeapSizeRaw.value, 'b') : null;
  if (offHeapEnabled === true && (!offHeapSizeMb || offHeapSizeMb <= 0)) {
    findings.push({
      id: 'offheap-no-size',
      level: 'warn',
      title: 'Off-heap memory is enabled without a positive size',
      text: 'When spark.memory.offHeap.enabled=true, Spark requires spark.memory.offHeap.size to be a positive value.',
      sources: ['offHeapEnabled', 'offHeap'],
    });
  } else if (offHeapSizeMb && offHeapSizeMb > 0 && offHeapEnabled !== true) {
    findings.push({
      id: 'offheap-not-enabled',
      level: 'warn',
      title:
        offHeapEnabled === false
          ? 'spark.memory.offHeap.size is ignored because off-heap memory is off'
          : 'spark.memory.offHeap.size is set without spark.memory.offHeap.enabled=true',
      text: 'Spark defaults spark.memory.offHeap.enabled to false. Add spark.memory.offHeap.enabled=true for Spark to use that off-heap memory.',
      tip: '--conf spark.memory.offHeap.enabled=true',
      sources: ['offHeapEnabled', 'offHeap'],
    });
  }

  const shufflePartsRaw = rawProps.get('spark.sql.shuffle.partitions');
  if (shufflePartsRaw) {
    const n = Number(shufflePartsRaw.value);
    if (Number.isFinite(n) && n > 0 && n <= SPARK.shufflePartitions) {
      findings.push({
        id: 'shuffle-partitions-low',
        level: 'info',
        title: `spark.sql.shuffle.partitions is fixed at ${Math.round(n)}`,
        text: 'With Adaptive Query Execution on, Spark can coalesce a large initial count down at runtime, not raise a small fixed count. The calculator derives shuffle partitions from your cluster cores and data size instead of keeping a fixed override.',
        sources: ['shufflePartitions', 'aqeInitialPartitions'],
      });
    }
  }

  const aqeRaw = rawProps.get('spark.sql.adaptive.enabled');
  if (aqeRaw && parseBool(aqeRaw.value) === false) {
    findings.push({
      id: 'aqe-disabled',
      level: 'warn',
      title: 'Adaptive Query Execution is turned off',
      text: 'Adaptive Query Execution has been enabled by default since Spark 3.2. Turning it off disables runtime partition coalescing and automatic skewed join splitting.',
      sources: ['aqeDefault', 'aqeSkewJoin'],
    });
  }

  const skewJoinRaw = rawProps.get('spark.sql.adaptive.skewJoin.enabled');
  if (skewJoinRaw && parseBool(skewJoinRaw.value) === false && !(aqeRaw && parseBool(aqeRaw.value) === false)) {
    findings.push({
      id: 'aqe-skew-disabled',
      level: 'info',
      title: 'Adaptive skewed join splitting is turned off',
      text: 'With spark.sql.adaptive.skewJoin.enabled=false, Spark will not split skewed sort-merge join partitions automatically.',
      sources: ['aqeSkewJoin'],
    });
  }

  return {
    format,
    patch,
    matched: Array.from(matchedMap.values()),
    ignored: Array.from(ignored),
    findings,
  };
}
