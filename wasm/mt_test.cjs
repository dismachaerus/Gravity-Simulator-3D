// Verify numerical identity, native dispatch and throughput at realistic and scaling body counts.
const assert = require("assert"), createBridge = require("./bridge.js");
// This test runs 64 integration calls per sample. A multi-second sample is a
// worker wake-up/synchronization stall, not useful parallel work.
const MAX_PARALLEL_SAMPLE_MS = 2500;
Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 8 }, configurable: true });
globalThis.self = globalThis;
globalThis.__GRAVITY_THREADS_REQUESTED = 64;
function median(values) {
  const sorted=values.slice().sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}
(async () => {
  const module = await require("./dist-mt/gravity-core.js")(), bridge = createBridge(module);
  for (const threads of [1,2,4,8,16,32,64]) {
    assert.strictEqual(module._gravity_set_threads(threads), threads,
      "The threaded Wasm build must accept "+threads+" total C++ threads.");
  }
  module._gravity_set_threads(1);
  for (const bodyCount of [1,2,3,16,31,32,33,54,64,127,128,129,200]) {
    const make = () => Array.from({ length: bodyCount }, (_, i) => ({
      m: i ? 1 + i % 5 : 1e6,
      x: i * 100 + 1, y: i % 7, z: i % 3,
      vx: 0, vy: i ? Math.sqrt(1e4 / i) : 0, vz: 0
    }));
    for (const name of ["advanceNewtonianSubstep", "advanceEihKdkSubstep"]) {
      const batchName = name === "advanceEihKdkSubstep"
        ? "advanceEihKdkSubsteps" : "advanceNewtonianSubsteps";
      const run = threads => {
        assert.strictEqual(module._gravity_set_threads(threads), threads);
        const warm = make();
        for (let k = 0; k < 8; k++) bridge[name]({
          bodies:warm, timeStep:0.01/64, G:1, softening:0,
          speedOfLight:4e5, fixedPointIterations:2, accelerationIsValid:k>0
        });
        const dispatchesBefore = module._gravity_get_parallel_dispatches();
        const bodies = make(), t = performance.now();
        for (let k = 0; k < 64; k++) bridge[name]({
          bodies, timeStep:0.01/64, G:1, softening:0,
          speedOfLight:4e5, fixedPointIterations:2, accelerationIsValid:k>0
        });
        return {
          state:JSON.stringify(bodies.map(b=>[b.x,b.y,b.z,b.vx,b.vy,b.vz,b.ax,b.ay,b.az])),
          ms:performance.now()-t,
          configuredThreads:module._gravity_get_threads(),
          parallelDispatches:module._gravity_get_parallel_dispatches()-dispatchesBefore,
          activeThreads:module._gravity_get_parallel_dispatches()-dispatchesBefore>0
            ?Math.min(bodyCount,threads):1
        };
      };
      const threadCounts = bodyCount === 33 ? [1,2,4,8]
        : (bodyCount === 128 || bodyCount === 200) ? [1,2,3,4] : [1,2,4];
      const samples={};
      for (const threads of threadCounts) {
        samples[threads]=[];
        for (let repeat=0;repeat<3;repeat++) samples[threads].push(run(threads));
      }
      const baseline=samples[1][0].state;
      for (const threads of threadCounts) for (const sample of samples[threads]) {
        assert.strictEqual(sample.configuredThreads,threads,
          name+" did not configure "+threads+" native worker threads.");
        assert.strictEqual(sample.state,baseline,
          name+" differs from the one-thread state at "+threads+" threads.");
        const expectedParallel=bodyCount>=2 && threads>=2;
        const expectedActive=expectedParallel?Math.min(bodyCount,threads):1;
        assert.strictEqual(sample.activeThreads,expectedActive,
          name+" used an unexpected effective thread count at "+bodyCount+" bodies.");
        if(!expectedParallel)assert.strictEqual(sample.parallelDispatches,0,
          name+" dispatched work without at least two bodies and two selected threads.");
        else {
          assert(sample.parallelDispatches>0,
            name+" did not dispatch any native work to the thread pool.");
          assert(sample.ms < MAX_PARALLEL_SAMPLE_MS,
            name+" stalled for "+sample.ms.toFixed(1)+" ms at "+bodyCount+
              " bodies / "+threads+" threads (limit "+MAX_PARALLEL_SAMPLE_MS+" ms).");
        }
      }
      const baseMs=median(samples[1].map(x=>x.ms));
      const batchRuns = {};
      for (const threads of threadCounts) {
        assert.strictEqual(module._gravity_set_threads(threads),threads);
        const bodies = make();
        for (let k = 0; k < 2; k++) bridge[batchName]({
          bodies, timeStep:0.01/64, G:1, softening:0,
          speedOfLight:4e5, fixedPointIterations:2, accelerationIsValid:k>0
        }, 8);
        const before = module._gravity_get_parallel_dispatches();
        const t = performance.now();
        let completed = 0;
        while (completed < 64) {
          const count = Math.min(8,64-completed);
          bridge[batchName]({
            bodies, timeStep:0.01/64, G:1, softening:0,
            speedOfLight:4e5, fixedPointIterations:2, accelerationIsValid:completed>0
          }, count);
          completed += count;
        }
        const ms = performance.now()-t;
        const dispatches = module._gravity_get_parallel_dispatches()-before;
        const batchedState = JSON.stringify(bodies.map(b=>[
          b.x,b.y,b.z,b.vx,b.vy,b.vz,b.ax,b.ay,b.az
        ]));
        assert.strictEqual(batchedState,baseline,
          name+" batched path differs from one-step reference at "+bodyCount+" bodies / "+threads+" threads.");
        const expectedDispatches = bodyCount >= 2 && threads >= 2 ? 8 : 0;
        assert.strictEqual(dispatches,expectedDispatches,
          name+" did not hold the team across groups of eight substeps.");
        batchRuns[threads] = ms;
      }
      for (const threads of threadCounts.slice(1)) {
        const oneStepMs = median(samples[threads].map(x=>x.ms));
        console.log(name+" · "+bodyCount+" bodies · "+threads+" threads; "+
          "batched(8) "+batchRuns[threads].toFixed(1)+" ms vs per-step "+
          oneStepMs.toFixed(1)+" ms; "+(oneStepMs/batchRuns[threads]).toFixed(2)+
          "x batching gain; bit-identical.");
      }
      console.log(name+" · "+bodyCount+" bodies · 1-thread baseline "+baseMs.toFixed(1)+" ms.");
    }
  }
  bridge.dispose();
  process.exit(0);
})().catch(e=>{ console.error(e.stack||e); process.exit(1); });
