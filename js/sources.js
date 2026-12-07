// @ts-check
/**
 * Every reason shown in the app points at one of these entries.
 * `quote` is copied word for word from the linked page; tools/verify-sources.mjs
 * fetches each page and fails if a quote or an anchor is no longer there.
 *
 * kind:
 *   'spark'  Apache Spark documentation
 *   'hadoop' Apache Hadoop documentation (YARN behaviour is defined there, not in the Spark docs)
 *   'gcp'    Google Cloud documentation for Managed Service for Apache Spark (formerly Dataproc)
 *   'k8s'    Kubernetes documentation
 *   'code'   Spark or Hadoop source code, used only where the documentation does not state the formula
 *   'none'   no documentation backs this; the app says so
 */

import { AUTOSCALE_SOURCES } from './autoscale-sources.js';

export const SPARK_VERSION = '4.3.0';
export const HADOOP_VERSION = '3.4.2';

const SPARK_DOCS = `https://spark.apache.org/docs/${SPARK_VERSION}/`;
const HADOOP_DOCS = `https://hadoop.apache.org/docs/r${HADOOP_VERSION}/`;
const SPARK_CODE = `https://github.com/apache/spark/blob/v${SPARK_VERSION}/`;
const GCP_DOCS = 'https://docs.cloud.google.com/managed-spark/docs/';
const HADOOP_CODE = `https://github.com/apache/hadoop/blob/rel/release-${HADOOP_VERSION}/`;

/**
 * @typedef {'spark' | 'hadoop' | 'gcp' | 'k8s' | 'code' | 'none'} SourceKind
 * @typedef {Object} Source
 * @property {SourceKind} kind
 * @property {string} title  where the text lives, in plain words
 * @property {string} url    empty for kind 'none'
 * @property {string} quote  verbatim text, or the plain statement for kind 'none'
 */

/** @satisfies {Record<string, Source>} */
export const SOURCES = {
  containerSum: {
    kind: 'spark',
    title: 'Configuration: spark.executor.memoryOverhead',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'The maximum memory size of container to running executor is determined by the sum of spark.executor.memoryOverhead, spark.executor.memory, spark.memory.offHeap.size and spark.executor.pyspark.memory.',
  },
  executorMemoryMin: {
    kind: 'spark',
    title: 'Configuration: spark.executor.memory',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote: 'and with minimum value 450m.',
  },
  executorCoresDefault: {
    kind: 'spark',
    title: 'Configuration: spark.executor.cores',
    url: `${SPARK_DOCS}configuration.html#execution-behavior`,
    quote: '1 in YARN mode, all the available cores on the worker in standalone mode.',
  },
  executorCoresNoRule: {
    kind: 'none',
    title: 'Not in the Spark documentation',
    url: '',
    quote:
      'The Spark documentation gives no recommended number of cores per executor. Two to five is a widely used convention, not a documented rule.',
  },
  overheadPurpose: {
    kind: 'spark',
    title: 'Configuration: spark.executor.memoryOverhead',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'This is memory that accounts for things like VM overheads, interned strings, other native overheads, etc. This tends to grow with the executor size (typically 6-10%).',
  },
  overheadFactor: {
    kind: 'spark',
    title: 'Configuration: spark.executor.memoryOverheadFactor',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote: 'This value defaults to 0.10 except for Kubernetes non-JVM jobs, which defaults to 0.40.',
  },
  overheadNonJvm: {
    kind: 'spark',
    title: 'Configuration: spark.executor.memoryOverheadFactor',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'This is done as non-JVM tasks need more non-JVM heap space and such tasks commonly fail with "Memory Overhead Exceeded" errors.',
  },
  overheadMinimum: {
    kind: 'spark',
    title: 'Configuration: spark.executor.minMemoryOverhead',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'The minimum amount of non-heap memory to be allocated per executor process, in MiB unless otherwise specified, if spark.executor.memoryOverhead is not defined.',
  },
  pysparkInOverhead: {
    kind: 'spark',
    title: 'Configuration: spark.executor.memoryOverhead',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'Additional memory includes PySpark executor memory (when spark.executor.pyspark.memory is not configured) and memory used by other non-executor processes running in the same container.',
  },
  pysparkMemory: {
    kind: 'spark',
    title: 'Configuration: spark.executor.pyspark.memory',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote: 'When PySpark is run in YARN or Kubernetes, this memory is added to executor resource requests.',
  },
  offHeap: {
    kind: 'spark',
    title: 'Configuration: spark.memory.offHeap.size',
    url: `${SPARK_DOCS}configuration.html#memory-management`,
    quote:
      "This setting has no impact on heap memory usage, so if your executors' total memory consumption must fit within some hard limit then be sure to shrink your JVM heap size accordingly.",
  },
  memoryFraction: {
    kind: 'spark',
    title: 'Tuning: Memory Management Overview',
    url: `${SPARK_DOCS}tuning.html#memory-management-overview`,
    quote:
      'spark.memory.fraction expresses the size of M as a fraction of the (JVM heap space - 300MiB) (default 0.6). The rest of the space (40%) is reserved for user data structures, internal metadata in Spark, and safeguarding against OOM errors in the case of sparse and unusually large records.',
  },
  storageFraction: {
    kind: 'spark',
    title: 'Tuning: Memory Management Overview',
    url: `${SPARK_DOCS}tuning.html#memory-management-overview`,
    quote:
      'spark.memory.storageFraction expresses the size of R as a fraction of M (default 0.5). R is the storage space within M where cached blocks immune to being evicted by execution.',
  },
  unifiedMemory: {
    kind: 'spark',
    title: 'Tuning: Memory Management Overview',
    url: `${SPARK_DOCS}tuning.html#memory-management-overview`,
    quote: 'When no execution memory is used, storage can acquire all the available memory and vice versa.',
  },
  fractionsLeaveDefault: {
    kind: 'spark',
    title: 'Tuning: Memory Management Overview',
    url: `${SPARK_DOCS}tuning.html#memory-management-overview`,
    quote:
      'the typical user should not need to adjust them as the default values are applicable to most workloads',
  },
  ramShare: {
    kind: 'spark',
    title: 'Hardware Provisioning: Memory',
    url: `${SPARK_DOCS}hardware-provisioning.html#memory`,
    quote:
      'In all cases, we recommend allocating only at most 75% of the memory for Spark; leave the rest for the operating system and buffer cache.',
  },
  largeHeap: {
    kind: 'spark',
    title: 'Hardware Provisioning: Memory',
    url: `${SPARK_DOCS}hardware-provisioning.html#memory`,
    quote: 'Finally, note that the Java VM does not always behave well with more than 200 GiB of RAM.',
  },
  compressedPointers: {
    kind: 'spark',
    title: 'Tuning: Tuning Data Structures',
    url: `${SPARK_DOCS}tuning.html#tuning-data-structures`,
    quote:
      'If you have less than 32 GiB of RAM, set the JVM flag -XX:+UseCompressedOops to make pointers be four bytes instead of eight.',
  },
  tasksPerCore: {
    kind: 'spark',
    title: 'Tuning: Level of Parallelism',
    url: `${SPARK_DOCS}tuning.html#level-of-parallelism`,
    quote: 'In general, we recommend 2-3 tasks per CPU core in your cluster.',
  },
  partitionsPerCpu: {
    kind: 'spark',
    title: 'RDD Programming Guide: Parallelized Collections',
    url: `${SPARK_DOCS}rdd-programming-guide.html#parallelized-collections`,
    quote: 'Typically you want 2-4 partitions for each CPU in your cluster.',
  },
  defaultParallelism: {
    kind: 'spark',
    title: 'Configuration: spark.default.parallelism',
    url: `${SPARK_DOCS}configuration.html#execution-behavior`,
    quote:
      'Default number of partitions in RDDs returned by transformations like join, reduceByKey, and parallelize when not set by user.',
  },
  blockExpansion: {
    kind: 'spark',
    title: 'Tuning: Garbage Collection Tuning',
    url: `${SPARK_DOCS}tuning.html#garbage-collection-tuning`,
    quote: 'Note that the size of a decompressed block is often 2 or 3 times the size of the block.',
  },
  smallerTasks: {
    kind: 'spark',
    title: 'Tuning: Memory Usage of Reduce Tasks',
    url: `${SPARK_DOCS}tuning.html#memory-usage-of-reduce-tasks`,
    quote: 'The simplest fix here is to increase the level of parallelism',
  },
  shortTasks: {
    kind: 'spark',
    title: 'Tuning: Memory Usage of Reduce Tasks',
    url: `${SPARK_DOCS}tuning.html#memory-usage-of-reduce-tasks`,
    quote:
      'Spark can efficiently support tasks as short as 200 ms, because it reuses one executor JVM across many tasks and it has a low task launching cost, so you can safely increase the level of parallelism to more than the number of cores in your clusters.',
  },
  g1Default: {
    kind: 'spark',
    title: 'Tuning: Garbage Collection Tuning',
    url: `${SPARK_DOCS}tuning.html#garbage-collection-tuning`,
    quote: 'Since 4.0.0, Spark uses JDK 17 by default, which also makes the G1GC garbage collector the default.',
  },
  kryo: {
    kind: 'spark',
    title: 'Configuration: spark.serializer',
    url: `${SPARK_DOCS}configuration.html#compression-and-serialization`,
    quote:
      'The default of Java serialization works with any Serializable Java object but is quite slow, so we recommend using org.apache.spark.serializer.KryoSerializer and configuring Kryo serialization when speed is necessary.',
  },
  kryoScope: {
    kind: 'spark',
    title: 'Tuning: Data Serialization',
    url: `${SPARK_DOCS}tuning.html#data-serialization`,
    quote:
      'This setting configures the serializer used for not only shuffling data between worker nodes but also when serializing RDDs to disk.',
  },
  deployModes: {
    kind: 'spark',
    title: 'Running on YARN: Launching Spark on YARN',
    url: `${SPARK_DOCS}running-on-yarn.html#launching-spark-on-yarn`,
    quote:
      'In cluster mode, the Spark driver runs inside an application master process which is managed by YARN on the cluster, and the client can go away after initiating the application. In client mode, the driver runs in the client process, and the application master is only used for requesting resources from YARN.',
  },
  amMemory: {
    kind: 'spark',
    title: 'Running on YARN: spark.yarn.am.memory',
    url: `${SPARK_DOCS}running-on-yarn.html#spark-properties`,
    quote: 'Amount of memory to use for the YARN Application Master in client mode',
  },
  amOverhead: {
    kind: 'spark',
    title: 'Running on YARN: spark.yarn.am.memoryOverhead',
    url: `${SPARK_DOCS}running-on-yarn.html#spark-properties`,
    quote: 'AM memory * 0.10, with minimum of 384',
  },
  driverContainer: {
    kind: 'spark',
    title: 'Configuration: spark.driver.memoryOverhead',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'The maximum memory size of container to running driver is determined by the sum of spark.driver.memoryOverhead and spark.driver.memory.',
  },
  driverMemoryClient: {
    kind: 'spark',
    title: 'Configuration: spark.driver.memory',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote:
      'In client mode, this config must not be set through the SparkConf directly in your application, because the driver JVM has already started at that point.',
  },
  driverCores: {
    kind: 'spark',
    title: 'Configuration: spark.driver.cores',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote: 'Number of cores to use for the driver process, only in cluster mode.',
  },
  executorInstances: {
    kind: 'spark',
    title: 'Running on YARN: spark.executor.instances',
    url: `${SPARK_DOCS}running-on-yarn.html#spark-properties`,
    quote:
      'The number of executors for static allocation. With spark.dynamicAllocation.enabled, the initial set of executors will be at least this large.',
  },
  dynamicAllocation: {
    kind: 'spark',
    title: 'Configuration: spark.dynamicAllocation.enabled',
    url: `${SPARK_DOCS}configuration.html#dynamic-allocation`,
    quote:
      'Whether to use dynamic resource allocation, which scales the number of executors registered with this application up and down based on the workload.',
  },
  dynamicAllocationMax: {
    kind: 'spark',
    title: 'Configuration: spark.dynamicAllocation.maxExecutors',
    url: `${SPARK_DOCS}configuration.html#dynamic-allocation`,
    quote: 'Upper bound for the number of executors if dynamic allocation is enabled.',
  },
  dynamicAllocationMin: {
    kind: 'spark',
    title: 'Configuration: spark.dynamicAllocation.minExecutors',
    url: `${SPARK_DOCS}configuration.html#dynamic-allocation`,
    quote: 'Lower bound for the number of executors if dynamic allocation is enabled.',
  },
  shuffleTracking: {
    kind: 'spark',
    title: 'Job Scheduling: Dynamic Resource Allocation',
    url: `${SPARK_DOCS}job-scheduling.html#configuration-and-setup`,
    quote: 'your application must set spark.dynamicAllocation.shuffleTracking.enabled to true',
  },
  maxPartitionBytes: {
    kind: 'spark',
    title: 'SQL Performance Tuning: spark.sql.files.maxPartitionBytes',
    url: `${SPARK_DOCS}sql-performance-tuning.html#tuning-partitions`,
    quote: 'The maximum number of bytes to pack into a single partition when reading files.',
  },
  shufflePartitions: {
    kind: 'spark',
    title: 'SQL Performance Tuning: spark.sql.shuffle.partitions',
    url: `${SPARK_DOCS}sql-performance-tuning.html#tuning-partitions`,
    quote: 'Configures the number of partitions to use when shuffling data for joins or aggregations.',
  },
  aqeInitialPartitions: {
    kind: 'spark',
    title: 'SQL Performance Tuning: Coalescing Post Shuffle Partitions',
    url: `${SPARK_DOCS}sql-performance-tuning.html#coalescing-post-shuffle-partitions`,
    quote:
      'Spark can pick the proper shuffle partition number at runtime once you set a large enough initial number of shuffle partitions',
  },
  advisoryPartitionSize: {
    kind: 'spark',
    title: 'SQL Performance Tuning: spark.sql.adaptive.advisoryPartitionSizeInBytes',
    url: `${SPARK_DOCS}sql-performance-tuning.html#coalescing-post-shuffle-partitions`,
    quote: 'The advisory size in bytes of the shuffle partition during adaptive optimization',
  },
  aqeDefault: {
    kind: 'spark',
    title: 'SQL Performance Tuning: Adaptive Query Execution',
    url: `${SPARK_DOCS}sql-performance-tuning.html#adaptive-query-execution`,
    quote: 'which is enabled by default since Apache Spark 3.2.0.',
  },
  k8sRequestCores: {
    kind: 'spark',
    title: 'Running on Kubernetes: spark.kubernetes.executor.request.cores',
    url: `${SPARK_DOCS}running-on-kubernetes.html#spark-properties`,
    quote: 'Specify the cpu request for each executor pod.',
  },
  yarnNodeMemory: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.nodemanager.resource.memory-mb',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote: 'Amount of physical memory, in MB, that can be allocated for containers.',
  },
  yarnNodeCores: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.nodemanager.resource.cpu-vcores',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote:
      'Number of vcores that can be allocated for containers. This is used by the RM scheduler when allocating resources for containers. This is not used to limit the number of CPUs used by YARN containers.',
  },
  yarnMinAllocation: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.scheduler.minimum-allocation-mb',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote:
      'The minimum allocation for every container request at the RM in MBs. Memory requests lower than this will be set to the value of this property.',
  },
  yarnMaxAllocation: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.scheduler.maximum-allocation-mb',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote:
      'The maximum allocation for every container request at the RM in MBs. Memory requests higher than this will throw an InvalidResourceRequestException.',
  },
  yarnResourceCalculator: {
    kind: 'hadoop',
    title: 'Capacity Scheduler: yarn.scheduler.capacity.resource-calculator',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-site/CapacityScheduler.html`,
    quote:
      'The default i.e. org.apache.hadoop.yarn.util.resource.DefaultResourceCalculator only uses Memory while DominantResourceCalculator uses Dominant-resource to compare multi-dimensional resources such as Memory, CPU etc.',
  },
  yarnMemoryOnlyFit: {
    kind: 'code',
    title: 'Hadoop source: DefaultResourceCalculator.computeAvailableContainers',
    url: `${HADOOP_CODE}hadoop-yarn-project/hadoop-yarn/hadoop-yarn-common/src/main/java/org/apache/hadoop/yarn/util/resource/DefaultResourceCalculator.java`,
    quote: 'return available.getMemorySize() / required.getMemorySize();',
  },
  yarnMaxVcores: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.scheduler.maximum-allocation-vcores',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote:
      'The maximum allocation for every container request at the RM in terms of virtual CPU cores. Requests higher than this will throw an InvalidResourceRequestException.',
  },
  yarnMaxPerNode: {
    kind: 'code',
    title: 'Hadoop source: ClusterNodeTracker.getMaxAllowedAllocation',
    url: `${HADOOP_CODE}hadoop-yarn-project/hadoop-yarn/hadoop-yarn-server/hadoop-yarn-server-resourcemanager/src/main/java/org/apache/hadoop/yarn/server/resourcemanager/scheduler/ClusterNodeTracker.java`,
    quote: 'if (info.getValue() > maxAllocation[i]) {',
  },
  yarnCgroups: {
    kind: 'hadoop',
    title: 'Using CGroups with YARN',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-site/NodeManagerCgroups.html`,
    quote: 'Without CGroups, it becomes hard to limit container CPU usage.',
  },
  sparkCoreRequests: {
    kind: 'spark',
    title: 'Running on YARN: Important notes',
    url: `${SPARK_DOCS}running-on-yarn.html#important-notes`,
    quote:
      'Whether core requests are honored in scheduling decisions depends on which scheduler is in use and how it is configured.',
  },
  gcpCalculator: {
    kind: 'gcp',
    title: 'Autoscale clusters: Use cores-based autoscaling',
    url: `${GCP_DOCS}concepts/configuring-clusters/autoscaling#use_cores-based_autoscaling`,
    quote:
      'For CPU-intensive applications, a best practice is to use the Dominant Resource Calculator for resource allocation. This is the default YARN configuration starting with Managed Service for Apache Spark image version 2.2.',
  },
  calculatorChoice: {
    kind: 'none',
    title: 'Advice made by this tool',
    url: '',
    quote:
      'Neither the Spark nor the Hadoop documentation says which resource calculator suits which workload. Google’s documentation recommends the Dominant Resource Calculator for CPU-intensive applications. The rest of this advice is the tool’s own reasoning from how each calculator places containers.',
  },
  yarnRoundUp: {
    kind: 'code',
    title: 'Hadoop source: DefaultResourceCalculator.normalize',
    url: `${HADOOP_CODE}hadoop-yarn-project/hadoop-yarn/hadoop-yarn-common/src/main/java/org/apache/hadoop/yarn/util/resource/DefaultResourceCalculator.java`,
    quote:
      'roundUp( Math.max(r.getMemorySize(), minimumResource.getMemorySize()), stepFactor.getMemorySize()),',
  },
  overheadFormula: {
    kind: 'code',
    title: 'Spark source: ResourceProfile.calculateOverHeadMemory',
    url: `${SPARK_CODE}core/src/main/scala/org/apache/spark/resource/ResourceProfile.scala`,
    quote: 'math.max((overheadFactor * executorMemoryMiB).toInt,',
  },
  taskMemoryShare: {
    kind: 'code',
    title: 'Spark source: ExecutionMemoryPool',
    url: `${SPARK_CODE}core/src/main/scala/org/apache/spark/memory/ExecutionMemoryPool.scala`,
    quote: 'it ensures that each task can acquire at least 1 / 2N of the memory',
  },
  fileSplitSize: {
    kind: 'code',
    title: 'Spark source: FilePartition.maxSplitBytes',
    url: `${SPARK_CODE}sql/core/src/main/scala/org/apache/spark/sql/execution/datasources/FilePartition.scala`,
    quote: 'Math.min(defaultMaxSplitBytes, Math.max(openCostInBytes, bytesPerCore))',
  },
  aqeSkewJoin: {
    kind: 'spark',
    title: 'SQL Performance Tuning: spark.sql.adaptive.skewJoin.enabled',
    url: `${SPARK_DOCS}sql-performance-tuning.html#optimizing-skew-join`,
    quote: 'Spark dynamically handles skew in sort-merge join by splitting (and replicating if needed) skewed partitions.',
  },
  executionEvictsStorage: {
    kind: 'spark',
    title: 'Tuning: Memory Management Overview',
    url: `${SPARK_DOCS}tuning.html#memory-management-overview`,
    quote:
      'Execution may evict storage if necessary, but only until total storage memory usage falls under a certain threshold (R).',
  },
  measureInStorageTab: {
    kind: 'spark',
    title: 'Tuning: Determining Memory Consumption',
    url: `${SPARK_DOCS}tuning.html#determining-memory-consumption`,
    quote:
      'The best way to size the amount of memory consumption a dataset will require is to create an RDD, put it into cache',
  },
  gcpName: {
    kind: 'gcp',
    title: 'Managed Service for Apache Spark on clusters overview',
    url: `${GCP_DOCS}concepts/overview`,
    quote: 'is the new name for the product formerly known as "Dataproc on Compute Engine" (cluster deployment)',
  },
  gcpClusterProperties: {
    kind: 'gcp',
    title: 'Cluster properties',
    url: `${GCP_DOCS}concepts/configuring-clusters/cluster-properties`,
    quote: 'These properties cannot be applied to a cluster after cluster creation.',
  },
  gcpJobProperties: {
    kind: 'gcp',
    title: 'Cluster properties',
    url: `${GCP_DOCS}concepts/configuring-clusters/cluster-properties`,
    quote: 'many of these properties can also be applied to specific jobs',
  },
  gcpDynamicAllocation: {
    kind: 'gcp',
    title: 'Spark job tuning tips: Use Dynamic Allocation',
    url: `${GCP_DOCS}support/spark-job-tuning`,
    quote: 'This feature is enabled by default on Managed Service for Apache Spark',
  },
  gcpShuffleDefault: {
    kind: 'gcp',
    title: 'Spark job tuning tips: Configuring partitions',
    url: `${GCP_DOCS}support/spark-job-tuning`,
    quote: 'The default is 1000 for 2.2 and later image version clusters.',
  },
  gcpThreeTimesCores: {
    kind: 'gcp',
    title: 'Spark job tuning tips: Configuring partitions',
    url: `${GCP_DOCS}support/spark-job-tuning`,
    quote: 'Set this to 3x the number of vCPUs in your cluster.',
  },
  gcpDefaultParallelism: {
    kind: 'gcp',
    title: 'Spark job tuning tips: Configuring partitions',
    url: `${GCP_DOCS}support/spark-job-tuning`,
    quote: 'The default is the total number of vCPUs in your cluster.',
  },
  gcpDeployMode: {
    kind: 'gcp',
    title: 'Job output and logs',
    url: `${GCP_DOCS}guides/dataproc-job-output`,
    quote: 'the Spark driver runs the job in the spark-submit process',
  },
  gcpDriverNode: {
    kind: 'gcp',
    title: 'Troubleshoot VM out-of-memory errors',
    url: `${GCP_DOCS}support/troubleshoot-oom-errors`,
    quote: 'master node or driver node pool job terminates due to memory pressure',
  },
  gcpMemoryProtection: {
    kind: 'gcp',
    title: 'Troubleshoot VM out-of-memory errors',
    url: `${GCP_DOCS}support/troubleshoot-oom-errors`,
    quote: 'memory protection terminates processes or containers until the OOM condition is removed',
  },
  cacheNotFit: {
    kind: 'spark',
    title: 'RDD Programming Guide: RDD Persistence',
    url: `${SPARK_DOCS}rdd-programming-guide.html#rdd-persistence`,
    quote: 'some partitions will not be cached and will be recomputed on the fly',
  },
  timeNotPredicted: {
    kind: 'none',
    title: 'Limit of this tool',
    url: '',
    quote:
      'How long a job runs depends on the query, the data layout and the storage system. No formula in the documentation predicts it. Rounds of tasks are a relative measure; a time appears only when you supply a task time you measured.',
  },
  shuffleEstimate: {
    kind: 'none',
    title: 'Estimate made by this tool',
    url: '',
    quote:
      'The documentation says to set "a large enough" starting number and gives no formula. This tool uses one partition per 64 MB of input, the advisory partition size, as that number.',
  },
  fileSplitParallelism: {
    kind: 'code',
    title: 'Spark source: SparkSession.leafNodeDefaultParallelism',
    url: `${SPARK_CODE}sql/core/src/main/scala/org/apache/spark/sql/classic/SparkSession.scala`,
    quote: '.getOrElse(sparkContext.defaultParallelism)',
  },
  defaultParallelismConf: {
    kind: 'code',
    title: 'Spark source: CoarseGrainedSchedulerBackend.defaultParallelism',
    url: `${SPARK_CODE}core/src/main/scala/org/apache/spark/scheduler/cluster/CoarseGrainedSchedulerBackend.scala`,
    quote: 'conf.getInt(config.DEFAULT_PARALLELISM.key, math.max(totalCoreCount.get(), 2))',
  },
  k8sOverheadDriverStep: {
    kind: 'code',
    title: 'Spark source: BasicDriverFeatureStep (Kubernetes)',
    url: `${SPARK_CODE}resource-managers/kubernetes/core/src/main/scala/org/apache/spark/deploy/k8s/features/BasicDriverFeatureStep.scala`,
    quote: 'propagated to executors and used if the executor overhead factor is not set explicitly.',
  },
  k8sOverheadExecutorStep: {
    kind: 'code',
    title: 'Spark source: BasicExecutorFeatureStep (Kubernetes)',
    url: `${SPARK_CODE}resource-managers/kubernetes/core/src/main/scala/org/apache/spark/deploy/k8s/features/BasicExecutorFeatureStep.scala`,
    quote: 'kubernetesConf.get(MEMORY_OVERHEAD_FACTOR)',
  },
  k8sAllocatable: {
    kind: 'k8s',
    title: 'Kubernetes: Reserve Compute Resources for System Daemons',
    url: 'https://kubernetes.io/docs/tasks/administer-cluster/reserve-compute-resources/',
    quote: 'is defined as the amount of compute resources that are available for pods.',
  },
  sqlCacheStorageLevel: {
    kind: 'spark',
    title: 'Configuration: spark.sql.defaultCacheStorageLevel',
    url: `${SPARK_DOCS}configuration.html#runtime-sql-configuration`,
    quote: 'The default storage level of dataset.cache(), catalog.cacheTable() and sql query CACHE TABLE t.',
  },
  sqlCacheColumnar: {
    kind: 'spark',
    title: 'SQL Performance Tuning: Caching Data',
    url: `${SPARK_DOCS}sql-performance-tuning.html#caching-data`,
    quote: 'will automatically tune compression to minimize memory usage and GC pressure',
  },
  aqeSkewFactor: {
    kind: 'spark',
    title: 'Configuration: spark.sql.adaptive.skewJoin.skewedPartitionFactor',
    url: `${SPARK_DOCS}configuration.html#runtime-sql-configuration`,
    quote:
      'A partition is considered as skewed if its size is larger than this factor multiplying the median partition size and also larger than',
  },
  aqeSkewThreshold: {
    kind: 'spark',
    title: 'Configuration: spark.sql.adaptive.skewJoin.skewedPartitionThresholdInBytes',
    url: `${SPARK_DOCS}configuration.html#runtime-sql-configuration`,
    quote:
      'A partition is considered as skewed if its size in bytes is larger than this threshold and also larger than',
  },
  yarnStepIsMinimum: {
    kind: 'code',
    title: 'Hadoop source: AbstractYarnScheduler.getNormalizedResource',
    url: `${HADOOP_CODE}hadoop-yarn-project/hadoop-yarn/hadoop-yarn-server/hadoop-yarn-server-resourcemanager/src/main/java/org/apache/hadoop/yarn/server/resourcemanager/scheduler/AbstractYarnScheduler.java`,
    quote: 'getMinimumResourceCapability(), maxResourceCapability, getMinimumResourceCapability());',
  },
  yarnDefaultScheduler: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.resourcemanager.scheduler.class',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote: 'org.apache.hadoop.yarn.server.resourcemanager.scheduler.capacity.CapacityScheduler',
  },
  fairSchedulerIncrement: {
    kind: 'hadoop',
    title: 'Fair Scheduler: yarn.resource-types.memory-mb.increment-allocation',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-site/FairScheduler.html`,
    quote: 'The fairscheduler grants memory in increments of this value.',
  },
  yarnNodeMemoryUnset: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.nodemanager.resource.memory-mb',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote: 'In other cases, the default is 8192MB.',
  },
  yarnPmemCheck: {
    kind: 'hadoop',
    title: 'yarn-default.xml: yarn.nodemanager.pmem-check-enabled',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-common/yarn-default.xml`,
    quote: 'Whether physical memory limits will be enforced for containers.',
  },
  yarnUserLimitFactor: {
    kind: 'hadoop',
    title: 'Capacity Scheduler: user-limit-factor',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-site/CapacityScheduler.html`,
    quote: 'User limit factor provides a way to control the max amount of resources that a single user can consume.',
  },
  yarnQueueMaxCapacity: {
    kind: 'hadoop',
    title: 'Capacity Scheduler: maximum-capacity',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-site/CapacityScheduler.html`,
    quote: 'This limits the elasticity for applications in the queue.',
  },
  yarnCalculatorScope: {
    kind: 'hadoop',
    title: 'Capacity Scheduler: yarn.scheduler.capacity.resource-calculator',
    url: `${HADOOP_DOCS}hadoop-yarn/hadoop-yarn-site/CapacityScheduler.html`,
    quote: 'The ResourceCalculator implementation to be used to compare Resources in the scheduler.',
  },
  yarnQueue: {
    kind: 'spark',
    title: 'Running on YARN: spark.yarn.queue',
    url: `${SPARK_DOCS}running-on-yarn.html#spark-properties`,
    quote: 'The name of the YARN queue to which the application is submitted.',
  },
  amCores: {
    kind: 'spark',
    title: 'Running on YARN: spark.yarn.am.cores',
    url: `${SPARK_DOCS}running-on-yarn.html#spark-properties`,
    quote: 'Number of cores to use for the YARN Application Master in client mode.',
  },
  gcpAutoscaleLargest: {
    kind: 'gcp',
    title: 'Spark job tuning tips: Configuring partitions',
    url: `${GCP_DOCS}support/spark-job-tuning`,
    quote: 'set these numbers to be 3x the total number of cores of your largest cluster',
  },
  reduceTaskOom: {
    kind: 'spark',
    title: 'Tuning: Memory Usage of Reduce Tasks',
    url: `${SPARK_DOCS}tuning.html#memory-usage-of-reduce-tasks`,
    quote: 'because the working set of one of your tasks, such as one of the reduce tasks in groupByKey, was too large',
  },
  k8sMemoryLimit: {
    kind: 'spark',
    title: 'Running on Kubernetes: Container spec',
    url: `${SPARK_DOCS}running-on-kubernetes.html#container-spec`,
    quote:
      'The memory request and limit are set by summing the values of spark.{driver,executor}.memory and spark.{driver,executor}.memoryOverhead.',
  },
  k8sLimitKill: {
    kind: 'k8s',
    title: 'Kubernetes: Resource Management for Pods and Containers',
    url: 'https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/',
    quote:
      'memory limits are enforced by the kernel with out of memory (OOM) kills. When a container uses more than its memory limit, the kernel may terminate it.',
  },
  memoryFractionLower: {
    kind: 'spark',
    title: 'Configuration: spark.memory.fraction',
    url: `${SPARK_DOCS}configuration.html#memory-management`,
    quote: 'The lower this is, the more frequently spills and cached data eviction occur.',
  },
  storageFractionHigher: {
    kind: 'spark',
    title: 'Configuration: spark.memory.storageFraction',
    url: `${SPARK_DOCS}configuration.html#memory-management`,
    quote:
      'The higher this is, the less working memory may be available to execution and tasks may spill to disk more often.',
  },
  dynamicAllocationCached: {
    kind: 'spark',
    title: 'Job Scheduling: Graceful Decommission of Executors',
    url: `${SPARK_DOCS}job-scheduling.html#graceful-decommission-of-executors`,
    quote: 'To mitigate this, by default executors containing cached data are never removed.',
  },
  driverMaxResultSize: {
    kind: 'spark',
    title: 'Configuration: spark.driver.maxResultSize',
    url: `${SPARK_DOCS}configuration.html#application-properties`,
    quote: 'Limit of total size of serialized results of all partitions for each Spark action (e.g. collect) in bytes.',
  },
  dynamicAllocationRequiresShuffle: {
    kind: 'spark',
    title: 'Configuration: spark.dynamicAllocation.enabled',
    url: `${SPARK_DOCS}configuration.html#dynamic-allocation`,
    quote:
      'This requires one of the following conditions: 1) enabling external shuffle service through spark.shuffle.service.enabled, or 2) enabling shuffle tracking through spark.dynamicAllocation.shuffleTracking.enabled',
  },
  dynamicAllocationInitial: {
    kind: 'spark',
    title: 'Configuration: spark.dynamicAllocation.initialExecutors',
    url: `${SPARK_DOCS}configuration.html#dynamic-allocation`,
    quote:
      'If --num-executors (or spark.executor.instances) is set and larger than this value, it will be used as the initial number of executors.',
  },
  offHeapEnabled: {
    kind: 'spark',
    title: 'Configuration: spark.memory.offHeap.enabled',
    url: `${SPARK_DOCS}configuration.html#memory-management`,
    quote: 'If off-heap memory use is enabled, then spark.memory.offHeap.size must be positive.',
  },
  // The autoscaling simulator keeps its citations in its own file.
  ...AUTOSCALE_SOURCES,
};

/** @typedef {keyof typeof SOURCES} SourceId */
