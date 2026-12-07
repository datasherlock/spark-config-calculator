// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INPUTS,
  SPARK,
  autoExecutorCores,
  calculate,
  heapRegions,
  largestHeapWithin,
  overheadFor,
  resolve,
  roundUpToStep,
} from '../js/engine.js';

/** @param {Partial<import('../js/engine.js').Inputs>} patch */
const run = (patch = {}) => calculate({ ...DEFAULT_INPUTS, ...patch });

test('auto cores per executor leaves the fewest cores idle, between 2 and 5', () => {
  const expected = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 3, 7: 3, 8: 4, 9: 3, 10: 5, 12: 4, 15: 5, 16: 4, 32: 4, 64: 4 };
  for (const [cores, want] of Object.entries(expected)) {
    assert.equal(autoExecutorCores(Number(cores)), want, `${cores} cores`);
  }
});

test('overhead is the larger of factor x heap and the minimum, truncated', () => {
  assert.equal(overheadFor(1024, 0.1, 384), 384);
  assert.equal(overheadFor(10000, 0.1, 384), 1000);
  assert.equal(overheadFor(11171, 0.1, 384), 1117);
  assert.equal(overheadFor(4096, 0.4, 384), 1638);
});

test('YARN rounds container requests up to the allocation step', () => {
  assert.equal(roundUpToStep(896, 1024), 1024);
  assert.equal(roundUpToStep(12288, 1024), 12288);
  assert.equal(roundUpToStep(12289, 1024), 13312);
  assert.equal(roundUpToStep(100, 1024), 1024);
  assert.equal(roundUpToStep(4505, 1), 4505);
});

test('the heap is split as the tuning guide describes', () => {
  const regions = heapRegions(11171, 0.6, 0.5);
  assert.equal(regions.reservedMb, 300);
  assert.ok(Math.abs(regions.unifiedMb - 6522.6) < 0.01);
  assert.ok(Math.abs(regions.storageMb - 3261.3) < 0.01);
  assert.ok(Math.abs(regions.executionMb - 3261.3) < 0.01);
  assert.ok(Math.abs(regions.userMb - 4348.4) < 0.01);
  const sum = regions.reservedMb + regions.userMb + regions.storageMb + regions.executionMb;
  assert.ok(Math.abs(sum - 11171) < 0.001);
});

test('largest heap fills the budget exactly and never overflows it', () => {
  const r = resolve(DEFAULT_INPUTS);
  for (const budget of [1024, 2048, 3072, 4096, 8192, 12288, 49152, 65536, 200000]) {
    const heap = largestHeapWithin(budget, r);
    const total = (/** @type {number} */ h) => h + overheadFor(h, r.overheadFactor, r.minOverheadMb);
    assert.ok(total(heap) <= budget, `fits ${budget}`);
    assert.ok(total(heap + 1) > budget, `is largest for ${budget}`);
  }
  assert.equal(largestHeapWithin(384, r), 0);
});

test('default cluster: 10 nodes of 16 cores and 64 GB on YARN', () => {
  const { executor, driver, layout, usage, parallelism, blockers, resolved } = run();
  assert.deepEqual(blockers, []);
  assert.ok(executor && driver && layout && usage && parallelism);
  assert.equal(resolved.usableMemMb, 49152); // 75% of 65536
  assert.equal(executor.cores, 4);
  assert.equal(executor.heapMb, 11171);
  assert.equal(executor.overheadMb, 1117);
  assert.equal(executor.requestMb, 12288);
  assert.equal(executor.containerMb, 12288);
  // Client mode on YARN: Application Master of 512 + 384 = 896, rounded to 1024, 1 core.
  assert.equal(driver.kind, 'am');
  assert.equal(driver.requestMb, 896);
  assert.equal(driver.containerMb, 1024);
  assert.equal(layout.perNode, 4);
  assert.equal(layout.onDriverNode, 3);
  assert.equal(layout.maxExecutors, 39);
  assert.equal(layout.idleCoresPerNode, 0);
  assert.equal(layout.idleMemPerNodeMb, 0);
  assert.equal(usage.memUsedMb, 39 * 12288 + 1024);
  assert.equal(usage.memTotalMb, 491520);
  assert.equal(usage.coresUsed, 157);
  assert.equal(usage.coresTotal, 160);
  assert.equal(parallelism.defaultParallelism, 312);
  assert.equal(parallelism.shufflePartitions, 312);
});

test('cluster mode places the driver container on a worker', () => {
  const { driver, layout } = run({ deployMode: 'cluster', driverMemMb: 4096, driverCores: 2 });
  assert.ok(driver && layout);
  assert.equal(driver.kind, 'driver');
  assert.equal(driver.overheadMb, 409);
  assert.equal(driver.requestMb, 4505);
  assert.equal(driver.containerMb, 5120);
  assert.equal(layout.onDriverNode, 3);
  assert.equal(layout.maxExecutors, 39);
});

test('Kubernetes: no rounding, no Application Master, 0.40 overhead for Python', () => {
  const jvm = run({ manager: 'k8s' });
  assert.equal(jvm.driver, null);
  assert.equal(jvm.layout?.maxExecutors, 40);
  assert.equal(jvm.executor?.containerMb, jvm.executor?.requestMb);

  const python = run({ manager: 'k8s', language: 'python' });
  assert.equal(python.resolved.overheadFactor, 0.4);
  const executor = python.executor;
  assert.ok(executor);
  assert.equal(executor.overheadMb, Math.trunc(0.4 * executor.heapMb));
  assert.ok(executor.requestMb <= 12288 && executor.requestMb > 12286);

  const yarnPython = run({ language: 'python' });
  assert.equal(yarnPython.resolved.overheadFactor, 0.1);
});

test('off-heap and PySpark memory shrink the heap; PySpark memory is ignored for JVM apps', () => {
  const base = run().executor;
  const offHeap = run({ offHeapMb: 2048 }).executor;
  assert.ok(base && offHeap);
  assert.ok(offHeap.heapMb < base.heapMb);
  assert.ok(offHeap.requestMb <= 12288);
  assert.equal(offHeap.offHeapMb, 2048);

  assert.equal(run({ pysparkMemMb: 2048 }).executor?.heapMb, base.heapMb);
  const python = run({ language: 'python', pysparkMemMb: 2048 }).executor;
  assert.ok(python);
  assert.equal(python.pysparkMb, 2048);
  assert.ok(python.heapMb < base.heapMb);
});

test('a chosen executor memory decides how many fit by memory', () => {
  const { executor, layout } = run({ executorMemMb: 4096 });
  assert.ok(executor && layout);
  assert.equal(executor.overheadMb, 409);
  assert.equal(executor.requestMb, 4505);
  assert.equal(executor.containerMb, 5120);
  assert.equal(layout.perNodeByMem, 9);
  assert.equal(layout.perNode, 4);
  assert.equal(layout.idleMemPerNodeMb, 49152 - 4 * 5120);
});

test('YARN maximum allocation caps the executor', () => {
  const { executor, layout } = run({ maxAllocMb: 8192 });
  assert.ok(executor && layout);
  assert.equal(executor.heapMb, 7448);
  assert.equal(executor.containerMb, 8192);
  assert.equal(executor.cappedByMaxAlloc, true);
  assert.equal(layout.idleMemPerNodeMb, 49152 - 4 * 8192);
});

test('small nodes: the 384 MB minimum overhead applies', () => {
  const { executor, layout } = run({ nodeCores: 2, nodeMemGb: 4 });
  assert.ok(executor && layout);
  assert.equal(executor.cores, 2);
  assert.equal(executor.overheadMb, 384);
  assert.equal(executor.heapMb, 2688);
  assert.equal(layout.perNode, 1);
});

test('when cores allow more executors than memory can hold, fewer are placed', () => {
  // 16 cores at 1 core each would be 16 executors of 512 MB on 8 GB: too small for a legal heap.
  const { executor, layout, blockers } = run({ nodeMemGb: 8, executorCores: 1, usableMemMb: 8192 });
  assert.deepEqual(blockers, []);
  assert.ok(executor && layout);
  assert.ok(executor.heapMb >= SPARK.minExecutorMemMb);
  assert.ok(layout.perNode < 16);
  assert.ok(layout.idleCoresPerNode > 0);
});

test('blockers are reported instead of impossible numbers', () => {
  assert.equal(run({ executorCores: 32 }).blockers[0]?.id, 'no-cores');
  assert.equal(run({ executorMemMb: 300 }).blockers[0]?.id, 'heap-too-small');
  assert.equal(run({ executorMemMb: 60000 }).blockers[0]?.id, 'above-max-alloc');
  assert.equal(run({ manager: 'k8s', executorMemMb: 60000 }).blockers[0]?.id, 'no-fit');
  assert.equal(run({ usableMemMb: 512 }).blockers[0]?.id, 'no-fit');
  assert.equal(run({ deployMode: 'cluster', driverMemMb: 60000 }).blockers[0]?.id, 'driver-no-fit');
  assert.equal(
    run({ workers: 1, nodeCores: 4, nodeMemGb: 4, executorCores: 4, deployMode: 'cluster', driverMemMb: 2048 })
      .blockers[0]?.id,
    'no-executors',
  );
});

test('a requested executor count above capacity is kept but only the possible number is placed', () => {
  const { layout, usage } = run({ executorCount: 100 });
  assert.ok(layout && usage);
  assert.equal(layout.executors, 100);
  assert.equal(layout.placed, 39);
  assert.equal(usage.taskCores, 156);
});

test('data check: partitions, memory per task and shuffle partitions', () => {
  const { workload, parallelism } = run({ dataGb: 1000 });
  assert.ok(workload && parallelism);
  assert.equal(workload.splitMb, 128);
  assert.equal(workload.readPartitions, 8000);
  assert.equal(workload.taskNeedMb, 384);
  assert.ok(Math.abs(workload.taskShareMb - 1630.65) < 0.01);
  assert.equal(workload.fits, true);
  assert.equal(parallelism.byData, 16000);
  assert.equal(parallelism.shufflePartitions, 16000);
});

test('data check: small inputs are divided by spark.default.parallelism, the value the tool sets', () => {
  // 39 executors x 4 cores x 2 partitions per core = 312.
  const five = run({ dataGb: 5 });
  assert.ok(five.workload && five.parallelism);
  assert.equal(five.parallelism.defaultParallelism, 312);
  assert.ok(Math.abs(five.workload.bytesPerCoreMb - 5120 / 312) < 1e-9);
  assert.ok(Math.abs(five.workload.splitMb - 5120 / 312) < 1e-9); // 16.4 MB
  assert.equal(five.workload.readPartitions, 312);

  // Large input: the divisor does not matter, the 128 MB ceiling does.
  const large = run({ dataGb: 500 }).workload;
  assert.equal(large?.splitMb, 128);
  assert.equal(large?.readPartitions, 4000);

  // Google Cloud plans 3 partitions per core: 468, so 5,120 / 468 = 10.9 MB.
  const cloud = run({ manager: 'gcp', calculator: 'dominant', dynamicAllocation: true, tasksPerCore: 3, dataGb: 5 });
  assert.equal(cloud.parallelism?.defaultParallelism, 468);
  assert.ok(Math.abs((cloud.workload?.splitMb ?? 0) - 5120 / 468) < 1e-9);
  assert.equal(cloud.workload?.readPartitions, 468);

  // Spark never goes below the 4 MB open cost: 1,024 / 312 = 3.3 MB becomes 4 MB.
  const one = run({ dataGb: 1 }).workload;
  assert.equal(one?.splitMb, 4);
  assert.equal(one?.readPartitions, 256);
});

test('data check: large partitions with heavy growth do not fit', () => {
  const { workload } = run({ dataGb: 1000, expansion: 5, maxPartitionMb: 512 });
  assert.ok(workload);
  assert.equal(workload.taskNeedMb, 2560);
  assert.equal(workload.fits, false);
  assert.equal(workload.largestSafeSplitMb, 326);
});

test('memory and cores in use never exceed what the cluster offers', () => {
  const shapes = [
    [4, 16],
    [8, 32],
    [16, 64],
    [32, 128],
    [64, 256],
    [96, 768],
    [7, 30],
  ];
  for (const [nodeCores, nodeMemGb] of shapes) {
    for (const manager of /** @type {const} */ (['yarn', 'k8s'])) {
      for (const deployMode of /** @type {const} */ (['client', 'cluster'])) {
        for (const minAllocMb of [1, 512, 1024, 2048]) {
          const { usage, executor, blockers } = run({
            nodeCores: /** @type {number} */ (nodeCores),
            nodeMemGb: /** @type {number} */ (nodeMemGb),
            manager,
            deployMode,
            minAllocMb,
            workers: 5,
          });
          const label = `${nodeCores}c ${nodeMemGb}g ${manager} ${deployMode} step ${minAllocMb}`;
          assert.deepEqual(blockers, [], label);
          assert.ok(usage && executor, label);
          assert.ok(usage.memUsedMb <= usage.memTotalMb, `${label}: memory`);
          assert.ok(usage.coresUsed <= usage.coresTotal, `${label}: cores`);
          assert.ok(executor.heapMb >= SPARK.minExecutorMemMb, `${label}: heap`);
        }
      }
    }
  }
});

test('workload fit: what a task is sure of, the most it can take, and the three levels', () => {
  const { workload } = run({ dataGb: 1000 });
  assert.ok(workload);
  assert.ok(Math.abs(workload.guaranteedMb - 1630.65 / 2) < 0.01); // 1/2N of the pool
  assert.equal(workload.shufflePartitionMb, 64); // 1,024,000 MB over 16,000 partitions
  assert.equal(workload.shuffleNeedMb, 192);
  assert.equal(workload.worstNeedMb, 384);
  assert.equal(workload.worstStage, 'scan');
  assert.equal(workload.level, 'fits');
  assert.equal(workload.scanRounds, 52); // ceil(8000 / 156)
  assert.equal(workload.shuffleRounds, 103);
  assert.equal(workload.scanSeconds, null);
  assert.equal(workload.cache, null);

  assert.equal(run({ dataGb: 1000, taskSeconds: 30 }).workload?.scanSeconds, 1560);

  const skewed = run({ dataGb: 1000, skew: 5 }).workload;
  assert.equal(skewed?.shuffleNeedMb, 960);
  assert.equal(skewed?.worstStage, 'shuffle');
  assert.equal(skewed?.level, 'tight'); // above 815 MB, below 1,630 MB
  assert.equal(run({ dataGb: 1000, skew: 10 }).workload?.level, 'over');
});

test('workload fit: cached data against protected storage and the whole pool', () => {
  // 39 executors: 3,261.3 MB protected and 6,522.6 MB of pool each.
  const small = run({ dataGb: 30, cacheData: true }).workload?.cache;
  assert.ok(small);
  assert.equal(small.needMb, 92160);
  assert.ok(Math.abs(small.protectedMb - 39 * 3261.3) < 0.1);
  assert.ok(Math.abs(small.poolMb - 39 * 6522.6) < 0.1);
  assert.equal(small.level, 'fits');
  assert.equal(run({ dataGb: 60, cacheData: true }).workload?.cache?.level, 'tight');
  assert.equal(run({ dataGb: 100, cacheData: true }).workload?.cache?.level, 'over');
});

test('Google Cloud is YARN: same layout, Application Master included', () => {
  const gcp = run({ manager: 'gcp' });
  const yarn = run();
  assert.equal(gcp.resolved.onYarn, true);
  assert.equal(run({ manager: 'k8s' }).resolved.onYarn, false);
  assert.equal(gcp.executor?.heapMb, yarn.executor?.heapMb);
  assert.equal(gcp.layout?.maxExecutors, yarn.layout?.maxExecutors);
  assert.equal(gcp.driver?.kind, 'am');
});

test('YARN counting memory only: the plan keeps one task per core, the scheduler goes on until memory is gone', () => {
  // 16 cores and 49,152 MB offered per node. A 4 GB heap is a 5,120 MB container: memory fits 9, cores fit 4.
  const loose = run({ executorMemMb: 4096 });
  assert.equal(loose.resolved.countsCores, false);
  assert.equal(loose.layout?.perNode, 4);
  assert.equal(loose.layout?.perNodeLimit, 9);
  assert.equal(loose.layout?.maxExecutors, 39, 'the plan: 9 nodes x 4, and 3 beside the Application Master');
  assert.equal(loose.layout?.schedulerMax, 90, '9 nodes x 9, and 9 beside the Application Master');
  assert.equal(loose.layout?.placed, 39);
  assert.equal(loose.layout?.busiestNodeTasks, 36);
  assert.equal(loose.layout?.oversubscription, 'possible');

  const strict = run({ executorMemMb: 4096, calculator: 'dominant' });
  assert.equal(strict.resolved.countsCores, true);
  assert.equal(strict.layout?.perNodeLimit, 4);
  assert.equal(strict.layout?.schedulerMax, 39);
  assert.equal(strict.layout?.oversubscription, 'none');

  // Asking for more than the plan holds: memory only places them, cores counted does not.
  assert.equal(run({ executorMemMb: 4096, executorCount: 80 }).layout?.placed, 80);
  assert.equal(run({ executorMemMb: 4096, executorCount: 80 }).layout?.oversubscription, 'certain');
  assert.equal(run({ executorMemMb: 4096, executorCount: 200 }).layout?.placed, 90);
  assert.equal(run({ executorMemMb: 4096, executorCount: 80, calculator: 'dominant' }).layout?.placed, 39);

  // Left to the tool, executors fill the node, so memory holds YARN to the same four.
  assert.equal(run().layout?.perNodeLimit, 4);
  assert.equal(run().layout?.oversubscription, 'none');
  // Kubernetes always counts CPU.
  assert.equal(run({ manager: 'k8s', executorMemMb: 4096, calculator: 'default' }).layout?.perNodeLimit, 4);
});

test('an executor with more cores than a node is refused, whichever way YARN counts', () => {
  // 8 GB and 2 cores per node, 4 GB and 4 cores per executor.
  const small = { workers: 3, nodeCores: 2, nodeMemGb: 8, executorCores: 4, executorMemMb: 4096 };
  assert.equal(run({ ...small, calculator: 'default' }).blockers[0]?.id, 'no-cores');
  assert.equal(run({ ...small, calculator: 'dominant' }).blockers[0]?.id, 'no-cores');
  assert.equal(run({ ...small, manager: 'k8s' }).blockers[0]?.id, 'no-cores');
  // The same node set to offer 8 cores, as a NodeManager does without hardware detection: one executor by memory.
  const offered = run({ ...small, usableCores: 8 });
  assert.equal(offered.blockers.length, 0);
  assert.equal(offered.executor?.containerMb, 5120);
  assert.equal(offered.layout?.perNode, 1);
});

test('yarn.scheduler.maximum-allocation-vcores caps an executor and the automatic pick', () => {
  assert.equal(run({ maxAllocVcores: 4, executorCores: 5 }).blockers[0]?.id, 'above-max-vcores');
  assert.equal(run({ maxAllocVcores: 4, executorCores: 4 }).blockers.length, 0);
  assert.equal(run({ manager: 'k8s', maxAllocVcores: 4, executorCores: 5 }).blockers.length, 0);
  assert.equal(run({ nodeCores: 15 }).resolved.executorCores, 5);
  assert.equal(run({ nodeCores: 15, maxAllocVcores: 4 }).resolved.executorCores, 3);
  assert.equal(autoExecutorCores(15, 4), 3);
});

test('one node, cores not counted: the Application Master does not take the only seat', () => {
  const one = { workers: 1, nodeCores: 2, nodeMemGb: 8, executorCores: 2, executorMemMb: 4096 };
  const loose = run(one);
  assert.equal(loose.blockers.length, 0);
  assert.equal(loose.layout?.placed, 1);
  assert.equal(run({ ...one, calculator: 'dominant' }).blockers[0]?.id, 'no-executors');
});

test('largest container that is not a multiple of the step: YARN grants it, Spark checks the raw request', () => {
  // Heap 5,000 + overhead 500 = 5,500 requested. Rounded to 6,144, then held to the 6,000 MB maximum.
  const ok = run({ maxAllocMb: 6000, executorMemMb: 5000 });
  assert.deepEqual(ok.blockers, []);
  assert.equal(ok.executor?.requestMb, 5500);
  assert.equal(ok.executor?.containerMb, 6000);
  assert.equal(ok.layout?.perNodeByMem, 8); // 49,152 / 6,000
  // The same request against a 5,000 MB maximum is refused.
  assert.equal(run({ maxAllocMb: 5000, executorMemMb: 5000 }).blockers[0]?.id, 'above-max-alloc');
  // A request that equals the maximum passes: 5,455 + 545 = 6,000.
  assert.deepEqual(run({ maxAllocMb: 6000, executorMemMb: 5455 }).blockers, []);
  assert.equal(run({ maxAllocMb: 6000, executorMemMb: 5456 }).blockers[0]?.id, 'above-max-alloc');
  // Left to the tool, the executor fills the largest container: 5,455 + 545 = 6,000.
  const auto = run({ maxAllocMb: 6000 });
  assert.equal(auto.executor?.heapMb, 5455);
  assert.equal(auto.executor?.containerMb, 6000);
  assert.equal(auto.executor?.cappedByMaxAlloc, true);
  assert.equal(auto.layout?.maxExecutors, 39);
});

test('automatic cores keep the heap under 32 GB when that leaves no more cores idle', () => {
  // 8 cores, 128 GB: 4 cores would give 2 executors of 43.6 GB. 2 cores give 4 of 21.8 GB, no core idle.
  const eight = run({ nodeCores: 8, nodeMemGb: 128 });
  assert.equal(eight.resolved.executorCores, 2);
  assert.equal(eight.resolved.autoCoresBeforeHeapRule, 4);
  assert.equal(eight.executor?.heapMb, 22342);
  assert.equal(eight.layout?.maxExecutors, 39);
  assert.equal(eight.layout?.idleCoresPerNode, 0);

  const sixteen = run({ nodeCores: 16, nodeMemGb: 256 });
  assert.equal(sixteen.resolved.executorCores, 2);
  assert.equal(sixteen.executor?.heapMb, 22342);
  assert.equal(sixteen.layout?.maxExecutors, 79);

  // 5 cores, 64 GB: 4, 3 and 2 cores would each leave a core idle, so 5 stays and the heap stays large.
  const five = run({ nodeCores: 5, nodeMemGb: 64, calculator: 'dominant' });
  assert.equal(five.resolved.executorCores, 5);
  assert.equal(five.resolved.autoCoresBeforeHeapRule, null);
  assert.equal(five.executor?.heapMb, 44684);
  assert.equal(run({ nodeCores: 5, nodeMemGb: 64 }).resolved.executorCores, 5);

  // A manual choice is left alone.
  assert.equal(run({ nodeCores: 8, nodeMemGb: 128, executorCores: 4, calculator: 'dominant' }).executor?.heapMb, 44684);
  assert.equal(run({ nodeCores: 8, nodeMemGb: 128, executorMemMb: 40000 }).resolved.executorCores, 4);
  // The default is under 32 GB already.
  assert.equal(run().resolved.autoCoresBeforeHeapRule, null);
});

test('room for the Application Master: every executor shrinks a little when that seats one more', () => {
  // 2 nodes of 4 cores and 16 GB, memory only. One 12,288 MB executor per node left none beside the
  // Application Master (1,024 MB). At 11,264 MB (heap 10,240 + 1,024) both nodes hold one.
  const two = run({ workers: 2, nodeCores: 4, nodeMemGb: 16 });
  assert.equal(two.layout?.maxExecutors, 2);
  assert.equal(two.executor?.heapMb, 10240);
  assert.equal(two.executor?.containerMb, 11264);
  assert.equal(two.layout?.sizedForDriver, true);
  assert.equal(two.layout?.onDriverNode, 1);
  assert.equal(two.usage?.memUsedMb, 2 * 11264 + 1024);

  // The owner's case: 10 nodes of 2 cores and 32 GB. (24,576 - 1,024) = 23,552 = 21,411 + 2,141.
  const ten = run({ workers: 10, nodeCores: 2, nodeMemGb: 32 });
  assert.equal(ten.layout?.maxExecutors, 10);
  assert.equal(ten.executor?.heapMb, 21411);
  assert.equal(ten.layout?.sizedForDriver, true);
  // YARN does not count the Application Master's core here, and neither does the tool.
  assert.equal(ten.layout?.driverCoreCounted, false);
  assert.equal(ten.usage?.coresUsed, 20);

  // One node: 4 of 10,240 MB (40,960 MB of heap) beat 3 of 11,171 MB (33,513 MB).
  const one = run({ workers: 1 });
  assert.equal(one.layout?.maxExecutors, 4);
  assert.equal(one.executor?.heapMb, 10240);

  // Default: 40 x 10,240 MB is less heap than 39 x 11,171 MB, so nothing changes.
  const standard = run();
  assert.equal(standard.layout?.maxExecutors, 39);
  assert.equal(standard.executor?.heapMb, 11171);
  assert.equal(standard.layout?.sizedForDriver, false);
  assert.equal(standard.layout?.driverCoreCounted, true);

  // Memory and cores: the Application Master holds a core, so 9 is right.
  const counted = run({ workers: 10, nodeCores: 2, nodeMemGb: 32, calculator: 'dominant' });
  assert.equal(counted.layout?.maxExecutors, 9);
  assert.equal(counted.executor?.heapMb, 22342);
  assert.equal(counted.layout?.sizedForDriver, false);

  // Google Cloud counts cores by default: 39 stays.
  const cloud = run({ manager: 'gcp', calculator: 'dominant', dynamicAllocation: true, tasksPerCore: 3 });
  assert.equal(cloud.layout?.maxExecutors, 39);
  assert.equal(cloud.executor?.heapMb, 11171);

  // A chosen executor memory is never resized.
  assert.equal(run({ workers: 2, nodeCores: 4, nodeMemGb: 16, executorMemMb: 11171 }).layout?.maxExecutors, 1);
  // Cluster mode, memory only: the driver's core is counted, so the driver's node keeps fewer.
  assert.equal(run({ workers: 1, deployMode: 'cluster' }).layout?.maxExecutors, 3);
  // Where YARN's largest container already keeps executors small, nothing shrinks and nothing changes.
  const capped = run({ maxAllocMb: 8192 });
  assert.equal(capped.layout?.maxExecutors, 39);
  assert.equal(capped.layout?.sizedForDriver, false);
});

test('the resized layout never asks a node for more memory than it offers', () => {
  for (const workers of [1, 2, 3, 10]) {
    for (const [nodeCores, nodeMemGb] of [[2, 8], [2, 32], [4, 16], [5, 64], [8, 32], [16, 64], [3, 12]]) {
      for (const minAllocMb of [1, 512, 1024, 2048]) {
        for (const deployMode of /** @type {const} */ (['client', 'cluster'])) {
          const result = run({ workers, nodeCores, nodeMemGb, minAllocMb, deployMode });
          const { layout, executor, driver, resolved } = result;
          if (!layout || !executor) continue;
          const label = `${workers} x ${nodeCores}c ${nodeMemGb}g step ${minAllocMb} ${deployMode}`;
          const onDriverNode = layout.onDriverNode * executor.containerMb + (driver ? driver.containerMb : 0);
          assert.ok(onDriverNode <= resolved.usableMemMb, `${label}: driver node memory`);
          assert.ok(layout.perNode * executor.containerMb <= resolved.usableMemMb, `${label}: node memory`);
          if (layout.sizedForDriver) assert.equal(layout.onDriverNode, layout.perNode, `${label}: same on every node`);
        }
      }
    }
  }
});

test('Kubernetes: allocatable CPU can be a fraction', () => {
  // GKE leaves 15.89 of 16 vCPU to pods: 3 executors of 5 cores per node.
  const { layout, resolved, executor, blockers } = run({ manager: 'k8s', usableCores: 15.89 });
  assert.deepEqual(blockers, []);
  assert.equal(resolved.executorCores, 5);
  assert.equal(layout?.perNode, 3);
  assert.equal(layout?.maxExecutors, 30);
  assert.equal(executor?.heapMb, 14895);
  assert.ok(Math.abs((layout?.idleCoresPerNode ?? 0) - 0.89) < 1e-9);
});

test('skew: adaptive execution splits a partition over 5 times the typical size and over 256 MB', () => {
  assert.equal(SPARK.skewFactor, 5);
  assert.equal(SPARK.skewThresholdMb, 256);
  // 500 GB: 8,000 shuffle partitions of 64 MB.
  assert.equal(run({ dataGb: 500, skew: 10 }).workload?.aqeSplitsSkew, true); // 640 MB
  assert.equal(run({ dataGb: 500, skew: 5 }).workload?.aqeSplitsSkew, false); // 5 times is not over 5 times
  assert.equal(run({ dataGb: 500, skew: 6 }).workload?.aqeSplitsSkew, true); // 384 MB
  assert.equal(run({ dataGb: 500, skew: 1 }).workload?.aqeSplitsSkew, false);
  // 10 GB over 312 partitions is 32.8 MB. Ten times that is 328 MB: split. Six times is 197 MB: under 256 MB.
  assert.equal(run({ dataGb: 10, skew: 10 }).workload?.aqeSplitsSkew, true);
  assert.equal(run({ dataGb: 10, skew: 6 }).workload?.aqeSplitsSkew, false);
  // Any skew of 1 or more is taken as it is.
  assert.equal(run({ dataGb: 500, skew: 100 }).workload?.shuffleNeedMb, 64 * 3 * 100);
});

test('a fixed executor count is never shrunk for a seat or a heap rule that does not help it', () => {
  // Room for the Application Master: 1 of 2 asked for. The other node holds it, so nothing shrinks.
  const one = run({ workers: 2, nodeCores: 4, nodeMemGb: 16, executorCount: 1 });
  assert.equal(one.executor?.heapMb, 11171);
  assert.equal(one.layout?.sizedForDriver, false);
  assert.equal(one.layout?.placed, 1);
  // One node, 3 asked for: 3 x 12,288 + 1,024 = 37,888 MB fits in 49,152 MB as it is.
  const three = run({ workers: 1, executorCount: 3 });
  assert.equal(three.executor?.heapMb, 11171);
  assert.equal(three.layout?.sizedForDriver, false);
  // Asking for the 4th is what makes shrinking worth it.
  const four = run({ workers: 1, executorCount: 4 });
  assert.equal(four.executor?.heapMb, 10240);
  assert.equal(four.layout?.placed, 4);
  // More than fit: the count that is placed is what is judged. 10 x 21,411 beats 9 x 22,342.
  const many = run({ workers: 10, nodeCores: 2, nodeMemGb: 32, executorCount: 50 });
  assert.equal(many.executor?.heapMb, 21411);
  assert.equal(many.layout?.placed, 10);

  // Heap rule: 10 executors of 4 cores must not become 10 of 2 cores, which is half the job.
  const ten = run({ nodeCores: 8, nodeMemGb: 128, executorCount: 10 });
  assert.equal(ten.resolved.executorCores, 4);
  assert.equal(ten.executor?.heapMb, 44684);
  assert.equal(ten.usage?.taskCores, 40);
  const scaling = run({ nodeCores: 8, nodeMemGb: 128, executorCount: 10, dynamicAllocation: true });
  assert.equal(scaling.resolved.executorCores, 4);
  assert.equal(scaling.usage?.taskCores, 40);
  // Left to the tool, the count follows the size: 39 of 2 cores.
  assert.equal(run({ nodeCores: 8, nodeMemGb: 128, dynamicAllocation: true }).resolved.executorCores, 2);
  assert.equal(run({ nodeCores: 8, nodeMemGb: 128, dynamicAllocation: true }).layout?.executors, 39);
});

test('skew in a join: the level once adaptive execution has split the partition', () => {
  // 64 MB x 3 x 10 = 1,920 MB is over the 1,631 MB share. Split, the largest task is the 384 MB scan.
  const split = run({ dataGb: 500, skew: 10 }).workload;
  assert.equal(split?.level, 'over');
  assert.equal(split?.levelInJoin, 'fits');
  // Not split (5 times is not over 5 times): both levels are the same.
  const kept = run({ dataGb: 500, skew: 5, expansion: 6 }).workload;
  assert.equal(kept?.level, 'over');
  assert.equal(kept?.levelInJoin, 'over');
  // No skew: the same.
  assert.equal(run({ dataGb: 500 }).workload?.levelInJoin, run({ dataGb: 500 }).workload?.level);
  // Split, but a typical partition is too large on its own: still over.
  assert.equal(run({ dataGb: 500, skew: 10, expansion: 30 }).workload?.levelInJoin, 'over');
});

test('driver cores exceeding a node or YARN maximum-allocation-vcores are blocked', () => {
  // Cluster mode driver asking for 32 cores on 16-core nodes: refused on every platform.
  for (const manager of /** @type {const} */ (['yarn', 'gcp', 'k8s'])) {
    const blocked = run({ manager, deployMode: 'cluster', driverCores: 32 });
    assert.equal(blocked.blockers[0]?.id, 'driver-no-cores', manager);
    assert.equal(blocked.layout, null, manager);
  }
  // Single-node cluster mode is blocked too, instead of returning a layout.
  const single = run({ workers: 1, deployMode: 'cluster', driverCores: 32 });
  assert.equal(single.blockers[0]?.id, 'driver-no-cores');
  assert.equal(single.layout, null);

  // Cluster mode driver above yarn.scheduler.maximum-allocation-vcores: blocked on YARN/GCP, allowed on K8s.
  assert.equal(run({ deployMode: 'cluster', maxAllocVcores: 4, driverCores: 5 }).blockers[0]?.id, 'driver-above-max-vcores');
  assert.equal(run({ manager: 'gcp', deployMode: 'cluster', maxAllocVcores: 4, driverCores: 5 }).blockers[0]?.id, 'driver-above-max-vcores');
  assert.equal(run({ manager: 'k8s', deployMode: 'cluster', maxAllocVcores: 4, driverCores: 5 }).blockers.length, 0);

  // Client mode on YARN runs the driver off the cluster (Application Master uses 1 core).
  assert.equal(run({ deployMode: 'client', driverCores: 32 }).blockers.length, 0);
  assert.equal(run({ deployMode: 'client', maxAllocVcores: 4, driverCores: 5 }).blockers.length, 0);

  // A driver using every core of one node fits on multi-node clusters, and hits no-executors on one node when cores are counted.
  const fullNode = run({ deployMode: 'cluster', driverCores: 16 });
  assert.equal(fullNode.blockers.length, 0);
  assert.equal(fullNode.layout?.onDriverNode, 0);
  assert.equal(run({ workers: 1, deployMode: 'cluster', driverCores: 16, calculator: 'dominant' }).blockers[0]?.id, 'no-executors');
  assert.equal(run({ manager: 'k8s', workers: 1, deployMode: 'cluster', driverCores: 16 }).blockers[0]?.id, 'no-executors');
});

test('full cache adjusts guaranteed task share, level, join level and largest safe split', () => {
  // #d=500&ca=1&p=200: 600 MB task need is above cache.guaranteedMb (407.7 MB) and below cache.taskShareMb (815.3 MB).
  const tight = run({ dataGb: 500, cacheData: true, maxPartitionMb: 200 }).workload;
  assert.ok(tight?.cache);
  assert.ok(Math.abs(tight.cache.guaranteedMb - tight.cache.taskShareMb / 2) < 1e-9);
  assert.equal(tight.level, 'tight');
  assert.equal(tight.largestSafeSplitMb, Math.floor(tight.cache.taskShareMb / 3));

  // #em=2048&d=500&sk=10&ca=1&p=32: typical shuffle partition (192 MB) exceeds cache.taskShareMb (131.1 MB).
  const joinOver = run({ executorMemMb: 2048, dataGb: 500, skew: 10, cacheData: true, maxPartitionMb: 32 }).workload;
  assert.ok(joinOver?.cache);
  assert.equal(joinOver.aqeSplitsSkew, true);
  assert.equal(joinOver.level, 'over');
  assert.equal(joinOver.levelInJoin, 'over');
});
