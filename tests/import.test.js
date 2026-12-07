// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INPUTS, calculate } from '../js/engine.js';
import { buildChecks, buildSettings } from '../js/explain.js';
import { dataproc, sparkDefaults, sparkSubmit, yarnClusterXml } from '../js/export.js';
import { sanitize, switchPlatform } from '../js/fields.js';
import { IMPORT_SAMPLES, parseMemoryMb, parseSparkConfig } from '../js/import.js';
import { SOURCES } from '../js/sources.js';

/** @param {Partial<import('../js/engine.js').Inputs>} [patch] */
const inputsWith = (patch = {}) => ({ ...DEFAULT_INPUTS, ...patch });

test('parseMemoryMb handles Spark size suffixes and default units accurately', () => {
  assert.equal(parseMemoryMb('40g'), 40960);
  assert.equal(parseMemoryMb('40gb'), 40960);
  assert.equal(parseMemoryMb('40gib'), 40960);
  assert.equal(parseMemoryMb('40960m'), 40960);
  assert.equal(parseMemoryMb('40960mb'), 40960);
  assert.equal(parseMemoryMb('1.5g'), 1536);
  assert.equal(parseMemoryMb('512m'), 512);
  assert.equal(parseMemoryMb('1t'), 1048576);
  assert.equal(parseMemoryMb('2048k'), 2);
  assert.equal(parseMemoryMb('2048', 'm'), 2048);
  assert.equal(parseMemoryMb('134217728', 'b'), 128);
  assert.equal(parseMemoryMb('2147483648', 'b'), 2048);
  assert.equal(parseMemoryMb('64m', 'b'), 64);
  assert.equal(parseMemoryMb('0', 'b'), 0);
  assert.equal(parseMemoryMb('"12g"'), 12288);
  assert.equal(parseMemoryMb('-4g'), null);
  assert.equal(parseMemoryMb('lots'), null);
  assert.equal(parseMemoryMb(''), null);
});

test('spark-submit: multi-line flags, quotes, queue, python file and cluster preservation', () => {
  const customCluster = inputsWith({ workers: 24, nodeCores: 32, nodeMemGb: 128, usableMemMb: 100000 });
  const cmd = [
    '# Warning from the calculator: example comment line',
    'spark-submit \\',
    '  --master yarn \\',
    '  --deploy-mode cluster \\',
    '  --queue "analytics_prod" \\',
    '  --num-executors 48 \\',
    '  --executor-cores 4 \\',
    '  --executor-memory 12g \\',
    '  --driver-memory 4g \\',
    '  --driver-cores 2 \\',
    '  --conf "spark.memory.fraction=0.7" \\',
    '  -c spark.sql.files.maxPartitionBytes=64m \\',
    '  --conf spark.app.name=NightlyJob \\',
    '  jobs/pipeline.py --date 2026-01-01',
  ].join('\n');

  const parsed = parseSparkConfig(cmd, customCluster);
  assert.equal(parsed.format, 'spark-submit');
  assert.equal(parsed.patch.manager, 'yarn');
  assert.equal(parsed.patch.deployMode, 'cluster');
  assert.equal(parsed.patch.sharedCluster, true);
  assert.equal(parsed.patch.executorCount, 48);
  assert.equal(parsed.patch.executorCores, 4);
  assert.equal(parsed.patch.executorMemMb, 12288);
  assert.equal(parsed.patch.driverMemMb, 4096);
  assert.equal(parsed.patch.driverCores, 2);
  assert.equal(parsed.patch.memoryFraction, 0.7);
  assert.equal(parsed.patch.maxPartitionMb, 64);
  assert.equal(parsed.patch.language, 'python');
  // Existing cluster sizing is untouched because the command did not set it.
  assert.equal('workers' in parsed.patch, false);
  assert.equal('nodeCores' in parsed.patch, false);
  assert.equal('nodeMemGb' in parsed.patch, false);
  assert.equal('usableMemMb' in parsed.patch, false);
  // Unrecognized keys are listed, never silently dropped.
  assert.deepEqual(parsed.ignored, ['spark.app.name']);
});

test('gcloud dataproc: standard properties, custom delimiter, prefixes and pyspark detection', () => {
  const custom = [
    'gcloud dataproc jobs submit pyspark gs://bucket/etl.py \\',
    '  --cluster=prod-1 \\',
    '  --region=us-central1 \\',
    "  --properties='^#^spark.executor.cores=4#spark.executor.memory=10g#spark.submit.deployMode=cluster#spark.dynamicAllocation.enabled=true#spark.dynamicAllocation.minExecutors=3#spark.dynamicAllocation.maxExecutors=50#spark.custom.tag=a,b'",
  ].join('\n');
  const parsed = parseSparkConfig(custom, DEFAULT_INPUTS);
  assert.equal(parsed.format, 'gcloud');
  assert.equal(parsed.patch.manager, 'gcp');
  assert.equal(parsed.patch.language, 'python');
  assert.equal(parsed.patch.deployMode, 'cluster');
  assert.equal(parsed.patch.executorCores, 4);
  assert.equal(parsed.patch.executorMemMb, 10240);
  assert.equal(parsed.patch.dynamicAllocation, true);
  assert.equal(parsed.patch.minExecutors, 3);
  assert.equal(parsed.patch.executorCount, 50);
  assert.equal(parsed.patch.calculator, 'dominant', 'platform switch defaults apply when moving to GCP');
  assert.deepEqual(parsed.ignored, ['spark.custom.tag']);
  assert.equal(parsed.findings.length, 0);

  // Cluster create command with yarn:/capacity-scheduler: prefixes and --num-workers.
  const clusterCmd =
    "gcloud dataproc clusters create c1 --num-workers=12 --properties='yarn:yarn.nodemanager.resource.memory-mb=49152,capacity-scheduler:yarn.scheduler.capacity.resource-calculator=org.apache.hadoop.yarn.util.resource.DominantResourceCalculator'";
  const clusterParsed = parseSparkConfig(clusterCmd, DEFAULT_INPUTS);
  assert.equal(clusterParsed.patch.manager, 'gcp');
  assert.equal(clusterParsed.patch.workers, 12);
  assert.equal(clusterParsed.patch.usableMemMb, 49152);
  assert.equal(clusterParsed.patch.calculator, 'dominant');
});

test('spark-defaults.conf, XML, JSON/Python dict, and Kubernetes YAML formats parse cleanly', () => {
  // 1. spark-defaults.conf with whitespace and = separators plus fixed memoryOverhead
  const props = [
    '# comment',
    'spark.executor.cores           4',
    'spark.executor.memory          10g',
    'spark.executor.memoryOverhead  512m # 5% overhead',
    'spark.serializer=org.apache.spark.serializer.JavaSerializer',
    'spark.ui.port                  4040',
  ].join('\n');
  const pProps = parseSparkConfig(props, DEFAULT_INPUTS);
  assert.equal(pProps.format, 'properties');
  assert.equal(pProps.patch.executorCores, 4);
  assert.equal(pProps.patch.executorMemMb, 10240);
  assert.equal(pProps.patch.overheadFactor, 0.05);
  assert.equal(pProps.patch.kryo, false);
  assert.deepEqual(pProps.ignored, ['spark.ui.port']);
  // Verify the converted overheadFactor reproduces 512 MB overhead and triggers overhead-low.
  const afterProps = calculate(sanitize({ ...DEFAULT_INPUTS, ...pProps.patch }));
  assert.equal(afterProps.executor?.overheadMb, 512);
  assert.ok(buildChecks(afterProps).some((c) => c.id === 'overhead-low'));

  // 2. JSON / Python dict + Airflow SparkSubmitOperator
  const airflow = `
    SparkSubmitOperator(
      task_id="etl",
      application="/dags/job.py",
      executor_cores=4,
      executor_memory="8g",
      conf={
        "spark.dynamicAllocation.enabled": True,
        "spark.dynamicAllocation.shuffleTracking.enabled": True,
        "spark.dynamicAllocation.maxExecutors": 30,
        "spark.eventLog.enabled": "true",
      }
    )
  `;
  const pDict = parseSparkConfig(airflow, DEFAULT_INPUTS);
  assert.equal(pDict.format, 'dict');
  assert.equal(pDict.patch.language, 'python');
  assert.equal(pDict.patch.executorCores, 4);
  assert.equal(pDict.patch.executorMemMb, 8192);
  assert.equal(pDict.patch.dynamicAllocation, true);
  assert.equal(pDict.patch.executorCount, 30);
  assert.equal(pDict.findings.length, 0);
  assert.deepEqual(pDict.ignored, ['spark.eventLog.enabled']);

  // 3. Spark-on-Kubernetes YAML
  const yaml = [
    'apiVersion: sparkoperator.k8s.io/v1beta2',
    'kind: SparkApplication',
    'spec:',
    '  type: Python',
    '  mode: cluster',
    '  sparkConf:',
    '    "spark.memory.fraction": "0.65"',
    '    "spark.kubernetes.namespace": "analytics"',
    '  driver:',
    '    cores: 2',
    '    memory: "4g"',
    '  executor:',
    '    cores: 4',
    '    instances: 12',
    '    memory: "12g"',
    '    memoryOverhead: "3g"',
  ].join('\n');
  const pYaml = parseSparkConfig(yaml, DEFAULT_INPUTS);
  assert.equal(pYaml.format, 'k8s-yaml');
  assert.equal(pYaml.patch.manager, 'k8s');
  assert.equal(pYaml.patch.language, 'python');
  assert.equal(pYaml.patch.deployMode, 'cluster');
  assert.equal(pYaml.patch.memoryFraction, 0.65);
  assert.equal(pYaml.patch.driverCores, 2);
  assert.equal(pYaml.patch.driverMemMb, 4096);
  assert.equal(pYaml.patch.executorCores, 4);
  assert.equal(pYaml.patch.executorCount, 12);
  assert.equal(pYaml.patch.executorMemMb, 12288);
  assert.equal(pYaml.patch.overheadFactor, 0.25);
  assert.deepEqual(pYaml.ignored, ['spark.kubernetes.namespace']);

  // 4. Cluster XML export round-trips cleanly
  const xml = yarnClusterXml(calculate(inputsWith({ usableMemMb: 56000, maxAllocMb: 24576, calculator: 'dominant' })), false);
  const pXml = parseSparkConfig(xml, DEFAULT_INPUTS);
  assert.equal(pXml.patch.usableMemMb, 56000);
  assert.equal(pXml.patch.maxAllocMb, 24576);
  assert.equal(pXml.patch.calculator, 'dominant');
});

test('config-level anti-patterns are detected with verified sources and zero em-dashes', () => {
  // Dynamic allocation without shuffle tracking or external shuffle service.
  const noShuffle = parseSparkConfig(
    'spark-submit --master yarn --conf spark.dynamicAllocation.enabled=true --conf spark.dynamicAllocation.maxExecutors=20 app.jar',
    DEFAULT_INPUTS,
  );
  const daFinding = noShuffle.findings.find((f) => f.id === 'da-no-shuffle-support');
  assert.ok(daFinding);
  assert.equal(daFinding.level, 'warn');
  assert.match(daFinding.tip ?? '', /spark\.dynamicAllocation\.shuffleTracking\.enabled=true/);

  // Adding shuffleTracking=true or shuffle.service=true clears it.
  assert.equal(
    parseSparkConfig(
      'spark-submit --master yarn --conf spark.dynamicAllocation.enabled=true --conf spark.dynamicAllocation.shuffleTracking.enabled=true app.jar',
      DEFAULT_INPUTS,
    ).findings.some((f) => f.id === 'da-no-shuffle-support'),
    false,
  );
  assert.equal(
    parseSparkConfig(
      'spark-submit --master yarn --conf spark.dynamicAllocation.enabled=true --conf spark.shuffle.service.enabled=true app.jar',
      DEFAULT_INPUTS,
    ).findings.some((f) => f.id === 'da-no-shuffle-support'),
    false,
  );

  // --num-executors / spark.executor.instances combined with dynamicAllocation=true.
  const bothCounts = parseSparkConfig(
    'spark-submit --master yarn --num-executors 10 --conf spark.dynamicAllocation.enabled=true --conf spark.dynamicAllocation.shuffleTracking.enabled=true --conf spark.dynamicAllocation.maxExecutors=40 app.jar',
    DEFAULT_INPUTS,
  );
  assert.ok(bothCounts.findings.some((f) => f.id === 'instances-with-da'));
  assert.equal(bothCounts.patch.executorCount, 40, 'maxExecutors wins over num-executors for ceiling');

  // GCP defaults to dynamic allocation, so setting spark.executor.instances without disabling DA flags it.
  const gcpInstances = parseSparkConfig(
    "gcloud dataproc jobs submit spark --cluster=c --region=r --properties='spark.executor.instances=15'",
    DEFAULT_INPUTS,
  );
  assert.ok(gcpInstances.findings.some((f) => f.id === 'instances-with-da'));
  assert.ok(gcpInstances.findings[0]?.sources.includes('gcpDynamicAllocation'));

  // Off-heap size without offHeap.enabled=true, and AQE turned off.
  const misc = parseSparkConfig(
    'spark.memory.offHeap.size=2g\nspark.sql.adaptive.enabled=false\nspark.sql.shuffle.partitions=200',
    DEFAULT_INPUTS,
  );
  assert.ok(misc.findings.some((f) => f.id === 'offheap-not-enabled'));
  assert.ok(misc.findings.some((f) => f.id === 'aqe-disabled'));
  assert.ok(misc.findings.some((f) => f.id === 'shuffle-partitions-low'));
  assert.equal(misc.patch.offHeapMb, 2048);

  // Every finding source exists in SOURCES and no finding contains an em-dash.
  for (const finding of [...noShuffle.findings, ...bothCounts.findings, ...gcpInstances.findings, ...misc.findings]) {
    assert.ok(finding.sources.length > 0, finding.id);
    for (const id of finding.sources) assert.ok(id in SOURCES, `${finding.id}: ${id}`);
    assert.doesNotMatch(`${finding.title} ${finding.text} ${finding.tip ?? ''}`, /[—–]/, finding.id);
  }
});

test('exported commands from this tool round-trip cleanly through parseSparkConfig', () => {
  const inputs = inputsWith({
    manager: 'yarn',
    language: 'python',
    deployMode: 'cluster',
    executorCores: 3,
    executorMemMb: 8192,
    executorCount: 25,
    driverMemMb: 4096,
    driverCores: 2,
    sharedCluster: true,
  });
  const settings = buildSettings(calculate(inputs));
  const submit = sparkSubmit(inputs, settings, false);
  const parsedSubmit = parseSparkConfig(submit, DEFAULT_INPUTS);
  assert.equal(parsedSubmit.patch.language, 'python');
  assert.equal(parsedSubmit.patch.deployMode, 'cluster');
  assert.equal(parsedSubmit.patch.executorCores, 3);
  assert.equal(parsedSubmit.patch.executorMemMb, 8192);
  assert.equal(parsedSubmit.patch.executorCount, 25);
  assert.equal(parsedSubmit.patch.driverMemMb, 4096);
  assert.equal(parsedSubmit.patch.driverCores, 2);
  assert.equal(parsedSubmit.patch.sharedCluster, true);

  const gcpInputs = { ...DEFAULT_INPUTS, ...switchPlatform(DEFAULT_INPUTS, 'gcp'), executorCores: 4, executorMemMb: 10240 };
  const gcpCmd = dataproc(gcpInputs, buildSettings(calculate(gcpInputs)), false);
  const parsedGcp = parseSparkConfig(gcpCmd, DEFAULT_INPUTS);
  assert.equal(parsedGcp.patch.manager, 'gcp');
  assert.equal(parsedGcp.patch.executorCores, 4);
  assert.equal(parsedGcp.patch.executorMemMb, 10240);

  const defaultsConf = sparkDefaults(settings, false);
  const parsedDefaults = parseSparkConfig(defaultsConf, DEFAULT_INPUTS);
  assert.equal(parsedDefaults.patch.executorCores, 3);
  assert.equal(parsedDefaults.patch.executorMemMb, 8192);
});

test('IMPORT_SAMPLES: all three parse cleanly, cite real sources, and surface expected audit issues', () => {
  assert.equal(IMPORT_SAMPLES.length, 3);
  for (const sample of IMPORT_SAMPLES) {
    const parsed = parseSparkConfig(sample.text, DEFAULT_INPUTS);
    assert.ok(parsed.matched.length >= 4, sample.id);
    assert.doesNotMatch(`${sample.label} ${sample.text}`, /[—–]/, sample.id);
    const merged = sanitize({ ...DEFAULT_INPUTS, ...parsed.patch });
    const result = calculate(merged);
    assert.ok(result.executor || result.blockers.length > 0, sample.id);
    for (const finding of parsed.findings) {
      for (const id of finding.sources) assert.ok(id in SOURCES, `${sample.id}: ${id}`);
      assert.doesNotMatch(`${finding.title} ${finding.text}`, /[—–]/, `${sample.id}: ${finding.id}`);
    }
  }

  // Sample 1: Legacy 40 GB / 8-core YARN job catches 40 GB heap, memory.fraction=0.8, and shuffle.partitions=200.
  const s1 = parseSparkConfig(IMPORT_SAMPLES[0]?.text ?? '', DEFAULT_INPUTS);
  assert.equal(s1.format, 'spark-submit');
  assert.equal(s1.patch.executorMemMb, 40960);
  assert.equal(s1.patch.executorCores, 8);
  assert.equal(s1.patch.memoryFraction, 0.8);
  assert.ok(s1.findings.some((f) => f.id === 'shuffle-partitions-low'));
  const s1Checks = buildChecks(calculate(sanitize({ ...DEFAULT_INPUTS, ...s1.patch })));
  assert.ok(s1Checks.some((c) => c.id === 'heap-over-32g'));
  assert.ok(s1Checks.some((c) => c.id === 'memory-fraction-raised'));

  // Sample 2: PySpark spark-defaults.conf catches missing shuffle tracking, instances+DA, and low overhead.
  const s2 = parseSparkConfig(IMPORT_SAMPLES[1]?.text ?? '', DEFAULT_INPUTS);
  assert.equal(s2.format, 'properties');
  assert.equal(s2.patch.language, 'python');
  assert.ok(s2.findings.some((f) => f.id === 'da-no-shuffle-support'));
  assert.ok(s2.findings.some((f) => f.id === 'instances-with-da'));
  const s2Checks = buildChecks(calculate(sanitize({ ...DEFAULT_INPUTS, ...s2.patch })));
  assert.ok(s2Checks.some((c) => c.id === 'overhead-low'));

  // Sample 3: gcloud dataproc pyspark cluster mode.
  const s3 = parseSparkConfig(IMPORT_SAMPLES[2]?.text ?? '', DEFAULT_INPUTS);
  assert.equal(s3.format, 'gcloud');
  assert.equal(s3.patch.manager, 'gcp');
  assert.equal(s3.patch.language, 'python');
  assert.equal(s3.patch.deployMode, 'cluster');
  assert.equal(s3.patch.minExecutors, 2);
  assert.equal(s3.patch.executorCount, 40);
  assert.equal(s3.findings.length, 0);
});
