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

test('data check: small inputs are cut so every core gets a partition', () => {
  const { workload } = run({ dataGb: 1 });
  assert.ok(workload);
  assert.ok(Math.abs(workload.splitMb - 1024 / 156) < 1e-9);
  assert.equal(workload.readPartitions, 156);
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
