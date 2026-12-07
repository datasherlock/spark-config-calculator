// @ts-check
/**
 * Every rule the autoscaling simulator shows points at one of these entries.
 * Same contract as sources.js: `quote` is copied word for word from the linked page, and
 * tools/verify-sources.mjs checks it. sources.js spreads these into SOURCES, so this file must not import it.
 *
 * The two estimate formulas and the change formula are typeset as maths on the page. Their quotes are the
 * page's own source text for that maths; the simulator says the same thing in plain words next to it.
 *
 * @typedef {import('./sources.js').Source} Source
 */

const PAGE = 'https://docs.cloud.google.com/managed-spark/docs/concepts/configuring-clusters/autoscaling';
const API = 'https://docs.cloud.google.com/managed-spark/docs/reference/rest/v1/projects.locations.autoscalingPolicies';

/** @satisfies {Record<string, Source>} */
export const AUTOSCALE_SOURCES = {
  asWhenChecked: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      'Autoscaling checks cluster Hadoop YARN metrics as each "cooldown" period elapses to determine whether to scale the cluster, and, if so, the magnitude of the update.',
  },
  asEstimatePending: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      '\\Biggl \\lceil AVERAGE\\ during\\ cooldown\\ period\\Big(\\frac{Pending + Available + Allocated + Reserved}{Resource\\ per\\ worker}\\Big)\\Biggr \\rceil',
  },
  asEstimateNoPending: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      '\\Biggl \\lceil AVERAGE\\ during\\ cooldown\\ period\\Big(\\frac{Allocated + Reserved}{Resource\\ per\\ worker}\\Big)\\Biggr \\rceil',
  },
  asMemoryAndCores: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'separately evaluated for memory and cores, and the resulting larger worker count is selected',
  },
  asMemoryOnlyBefore22: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      'For prior image versions, the autoscaler monitors YARN memory only unless you enable cores-based autoscaling to monitor both YARN memory and cores.',
  },
  asDelta: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'estimated\\ \\Delta worker = estimated\\_worker\\_count - current\\_worker\\_count',
  },
  asScaleUpRounding: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'actual Δworkers = ROUND_UP(estimated Δworkers * scaleUpFactor)',
  },
  asScaleDownRounding: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'actual Δworkers = ROUND_DOWN(estimated Δworkers * scaleDownFactor)',
  },
  asScaleDownRoundingExample: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'ROUND_DOWN(estimated Δworkers=-5 * scaleDownFactor=0.5) = -2',
  },
  asFactorOne: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      'A scaleUpFactor or scaleDownFactor of 1.0 means autoscaling will scale so that pending or available resource is 0 (perfect utilization).',
  },
  asThresholdUpPage: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'IF (Δworkers > scaleUpMinWorkerFraction * current_worker_count) then scale up',
  },
  asThresholdDownPage: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote: 'IF (abs(Δworkers) > scaleDownMinWorkerFraction * current_worker_count), THEN scale down.',
  },
  asThresholdExample: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleUpMinWorkerFraction and scaleDownMinWorkerFraction',
    url: `${PAGE}#setting_scaleupminworkerfraction_and_scaledownminworkerfraction`,
    quote:
      "The autoscaler won't issue an update request to add 5 workers to a 100-node cluster unless scaleUpMinWorkerFraction is less than or equal to 0.05 (5%).",
  },
  asThresholdDownExample: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleUpMinWorkerFraction and scaleDownMinWorkerFraction',
    url: `${PAGE}#setting_scaleupminworkerfraction_and_scaledownminworkerfraction`,
    quote:
      "if scaleDownMinWorkerFraction is 0.05, the autoscaler won't issue a scale-down request unless at least 5 nodes are to be removed.",
  },
  asThresholdUpApi: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: scaleUpMinWorkerFraction',
    url: `${API}#AutoscalingPolicy.BasicYarnAutoscalingConfig.FIELDS.scale_up_min_worker_fraction`,
    quote:
      'in a 20-worker cluster, a threshold of 0.1 means the autoscaler must recommend at least a 2-worker scale-up for the cluster to scale',
  },
  asThresholdDownApi: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: scaleDownMinWorkerFraction',
    url: `${API}#AutoscalingPolicy.BasicYarnAutoscalingConfig.FIELDS.scale_down_min_worker_fraction`,
    quote:
      'in a 20-worker cluster, a threshold of 0.1 means the autoscaler must recommend at least a 2 worker scale-down for the cluster to scale',
  },
  asFractionBounds: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: scaleUpMinWorkerFraction',
    url: `${API}#AutoscalingPolicy.BasicYarnAutoscalingConfig.FIELDS.scale_up_min_worker_fraction`,
    quote: 'Bounds: [0.0, 1.0]. Default: 0.0.',
  },
  asScaleDownFactorApi: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: scaleDownFactor',
    url: `${API}#AutoscalingPolicy.BasicYarnAutoscalingConfig.FIELDS.scale_down_factor`,
    quote: 'A scale-down factor of 0 disables removing workers, which can be beneficial for autoscaling a single job.',
  },
  asFactorBounds: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: scaleUpFactor',
    url: `${API}#AutoscalingPolicy.BasicYarnAutoscalingConfig.FIELDS.scale_up_factor`,
    quote: 'Bounds: [0.0, 1.0].',
  },
  asScaleUpAdvice: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleUpFactor',
    url: `${PAGE}#setting_scaleupfactor`,
    quote:
      'A good starting point is 0.05 for MapReduce jobs and Spark jobs with dynamic allocation enabled. For Spark jobs with a fixed executor count and Tez jobs, use 1.0.',
  },
  asScaleUpAdviceSpark: {
    kind: 'gcp',
    title: 'Autoscale clusters: Autoscaling and Spark',
    url: `${PAGE}#autoscaling_and_spark`,
    quote:
      'It is recommended that you set the autoscaling scaleUpFactor to a large number, such as 1.0 (100%), for Spark jobs.',
  },
  asScaleDownAdvice: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleDownFactor',
    url: `${PAGE}#setting_scaledownfactor`,
    quote: 'Leave this value at 1.0 for most multi-job clusters that need to scale up and down frequently.',
  },
  asCooldownApi: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: cooldownPeriod',
    url: `${API}#AutoscalingPolicy.BasicAutoscalingAlgorithm.FIELDS.cooldown_period`,
    quote:
      'Duration between scaling events. A scaling period starts after the update operation from the previous event has completed.',
  },
  asCooldownBounds: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: cooldownPeriod',
    url: `${API}#AutoscalingPolicy.BasicAutoscalingAlgorithm.FIELDS.cooldown_period`,
    quote: 'Bounds: [2m, 1d]. Default: 2m.',
  },
  asBounds: {
    kind: 'gcp',
    title: 'Autoscale clusters: Worker count bounds and group weights',
    url: `${PAGE}#worker_count_bounds_and_group_weights`,
    quote: 'Each worker group has minInstances and maxInstances that configure a hard limit on the size of each group.',
  },
  asWeightHint: {
    kind: 'gcp',
    title: 'Autoscale clusters: Worker count bounds and group weights',
    url: `${PAGE}#worker_count_bounds_and_group_weights`,
    quote:
      'Note that this parameter is only a hint, and if a group reaches its minimum or maximum size, nodes will only be added or removed from the other group.',
  },
  asGroupBoundsApi: {
    kind: 'gcp',
    title: 'AutoscalingPolicy reference: minInstances',
    url: `${API}#AutoscalingPolicy.InstanceGroupAutoscalingPolicyConfig.FIELDS.min_instances`,
    quote:
      'Primary workers - Bounds: [2, maxInstances]. Default: 2. Secondary workers - Bounds: [0, maxInstances]. Default: 0.',
  },
  asAvoidPrimary: {
    kind: 'gcp',
    title: 'Autoscale clusters: Avoid scaling primary workers',
    url: `${PAGE}#avoid_scaling_primary_workers`,
    quote: 'To avoid this problem, avoid scaling primary workers.',
  },
  asJoinTime: {
    kind: 'gcp',
    title: 'Autoscale clusters: Autoscaling and Hadoop MapReduce',
    url: `${PAGE}#autoscaling_and_hadoop_mapreduce`,
    quote: 'Adding workers to the cluster takes at least 1.5 minutes',
  },
  asGracefulUpperBound: {
    kind: 'gcp',
    title: 'Autoscale clusters: Choose a graceful decommissioning timeout',
    url: `${PAGE}#choose_a_graceful_decommissioning_timeout`,
    quote:
      'upper bound of the duration that YARN will wait for running applications (application that were running when decommissioning started) before removing nodes.',
  },
  asNoScaleUpWhileDecommissioning: {
    kind: 'gcp',
    title: 'Autoscale clusters: Choose a graceful decommissioning timeout',
    url: `${PAGE}#choose_a_graceful_decommissioning_timeout`,
    quote:
      "Autoscaling doesn't scale up during graceful decommissioning. Before it issues another update operation, it waits for the current update operation, including graceful decommissioning, to complete and for the cooldown period to elapse.",
  },
  asCancelImages: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      'Autoscaling scaledown requests will be cancelled on clusters created with image versions 2.0.57+, 2.1.5+, and later image versions if:',
  },
  asCancelRule: {
    kind: 'gcp',
    title: 'Autoscale clusters: How autoscaling works',
    url: `${PAGE}#how_autoscaling_works`,
    quote:
      'IF (active workers + Δworkers ≥ active workers + decommissioning workers) THEN cancel the scaledown operation',
  },
  asAllocated: {
    kind: 'gcp',
    title: 'Autoscale clusters: Hadoop YARN Metrics',
    url: `${PAGE}#hadoop_yarn_metrics`,
    quote:
      'Allocated resource refers to the total YARN resource taken up by running containers across the whole cluster.',
  },
  asAvailable: {
    kind: 'gcp',
    title: 'Autoscale clusters: Hadoop YARN Metrics',
    url: `${PAGE}#hadoop_yarn_metrics`,
    quote: 'Available resource is YARN resource in the cluster not used by allocated containers.',
  },
  asPending: {
    kind: 'gcp',
    title: 'Autoscale clusters: Hadoop YARN Metrics',
    url: `${PAGE}#hadoop_yarn_metrics`,
    quote: 'Pending resource is the sum of YARN resource requests for pending containers.',
  },
  asYarnMemoryNotVm: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleUpFactor',
    url: `${PAGE}#setting_scaleupfactor`,
    quote: 'Note that these values correspond to YARN memory, not total memory physically available on a VM.',
  },
  asSparkDoubling: {
    kind: 'gcp',
    title: 'Autoscale clusters: Autoscaling and Spark',
    url: `${PAGE}#autoscaling_and_spark`,
    quote: 'continues to double the number of executors while there are backlogged tasks.',
  },
  asSparkStartsAtTwo: {
    kind: 'gcp',
    title: 'Autoscale clusters: Autoscaling and Spark',
    url: `${PAGE}#autoscaling_and_spark`,
    quote: '2 on autoscaling clusters',
  },
  asSmallChangesAdvice: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleUpMinWorkerFraction and scaleDownMinWorkerFraction',
    url: `${PAGE}#setting_scaleupminworkerfraction_and_scaledownminworkerfraction`,
    quote:
      'Setting higher scaleDownMinWorkerFraction thresholds on large clusters (> 100 nodes) to avoid small, unnecessary scaling operations is strongly recommended.',
  },
  asScaleDownZeroAdvice: {
    kind: 'gcp',
    title: 'Autoscale clusters: Setting scaleDownFactor',
    url: `${PAGE}#setting_scaledownfactor`,
    quote:
      'Set this value to 0.0 to prevent scaling down the cluster, for example, when using ephemeral or single-job clusters.',
  },
  asNoScaleWhenEqual: {
    kind: 'gcp',
    title: 'Autoscale clusters: Worker count bounds and group weights',
    url: `${PAGE}#worker_count_bounds_and_group_weights`,
    quote: 'If you set minInstances = maxInstances, your cluster will not scale.',
  },
  asNotSimulatedReserved: {
    kind: 'none',
    title: 'Not in the documentation',
    url: '',
    quote:
      'The formula on the page includes Reserved, but the page does not say what Reserved is or when it is above zero. The simulator uses 0.',
  },
  asNotSimulatedSplit: {
    kind: 'none',
    title: 'Not in the documentation',
    url: '',
    quote:
      'The page calls weight "only a hint" and gives no formula for the split between primary and secondary workers. The simulator keeps primary workers fixed, as the page recommends, and changes only secondary workers.',
  },
  asNotSimulatedTiming: {
    kind: 'none',
    title: 'Not in the documentation',
    url: '',
    quote:
      'The documentation gives no time for new workers to join beyond "at least 1.5 minutes", and no time for removing a worker. The join time is yours to set; workers with no containers are removed at once.',
  },
  asModelOfJob: {
    kind: 'none',
    title: 'Model used by this tool',
    url: '',
    quote:
      'The job asks for all its executors at once and keeps asking until it ends. Each reading stays the same for a whole cooldown period, so the average over the period equals the reading. The job starts asking at the start of a cooldown period. How long the job runs is not predicted.',
  },
  asNotSimulatedRemovalDuringJob: {
    kind: 'none',
    title: 'Limit of this tool',
    url: '',
    quote:
      'When the formula asks to remove workers while the job still holds containers, what happens next depends on which workers are picked and on gracefulDecommissionTimeout. The documentation does not say which workers are picked, so the simulation stops there.',
  },
  asThresholdWording: {
    kind: 'none',
    title: 'The documentation disagrees with itself',
    url: '',
    quote:
      'The rule on the page is written with ">", but its own example and the API reference say "less than or equal to" and "at least". The simulator uses "at least". The two differ only when the change equals the threshold exactly.',
  },
  asNotSimulatedDecommission: {
    kind: 'none',
    title: 'Limit of this tool',
    url: '',
    quote:
      'gracefulDecommissionTimeout and the cancelling of a scale-down are not simulated. Here workers are removed only after the job has ended, when no application is left to wait for.',
  },
};

/** @typedef {keyof typeof AUTOSCALE_SOURCES} AutoscaleSourceId */
