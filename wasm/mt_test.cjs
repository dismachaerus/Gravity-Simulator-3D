// Verify numerical identity, native dispatch and throughput at realistic and scaling body counts.
const assert = require("assert"), createBridge = require("./bridge.js");
// This test runs 64 integration calls per sample. A multi-second sample is a
// worker wake-up/synchronization stall, not useful parallel work.
const MAX_PARALLEL_SAMPLE_MS = 2500;
const BODY_COUNTS = [16,32,33,54,64,96,127,128,129,160,200];
Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 8 }, configurable: true });
globalThis.self = globalThis;
globalThis.__GRAVITY_THREADS_REQUESTED = 64;
function median(values) {
  const sorted=values.slice().sort((a,b)=>a-b);
  return sorted[Math.floor(sorted.length/2)];
}
(async () => {
  const module = await require("./dist-mt/gravity-core.js")(), bridge = createBridge(module);
  for (const threads of [1,2,3,4,6,8,12,16,32,64]) {
    assert.strictEqual(module._gravity_set_threads(threads), threads,
      "The threaded Wasm build must accept "+threads+" total C++ threads.");
  }
  module._gravity_set_threads(1);
  for (const bodyCount of BODY_COUNTS) {
    for (const zonal of [false,true]) {
      const make = () => Array.from({ length: bodyCount }, (_, i) => {
        const body = {
          m: i ? 1 + i % 5 : 1e6,
          x: i * 100 + 1, y: i % 7, z: i % 3,
          vx: 0, vy: i ? Math.sqrt(1e4 / i) : 0, vz: 0
        };
        // Exercise the same source-axis/J2/J4/J6 path used by the Solar System.
        if (zonal && i < Math.min(8, bodyCount)) {
          body.zonalGravity = {
            referenceRadius:0.5,
            J2:0.01,J4:-0.001,J6:0.0001,
            spinAxis:[0,0.3,1]
          };
        }
        return body;
      });
      for (const name of ["advanceNewtonianSubstep", "advanceEihKdkSubstep"]) {
        const run = threads => {
          assert.strictEqual(module._gravity_set_threads(threads), threads);
          const warm = make();
          for (let k = 0; k < 8; k++) bridge[name]({
            bodies:warm, timeStep:0.01/64, G:1, softening:0,
            speedOfLight:4e5, fixedPointIterations:2, accelerationIsValid:k>0,
            zonalHarmonics:zonal
          });
          const dispatchesBefore = module._gravity_get_parallel_dispatches();
          const bodies = make(), t = performance.now();
          for (let k = 0; k < 64; k++) bridge[name]({
            bodies, timeStep:0.01/64, G:1, softening:0,
            speedOfLight:4e5, fixedPointIterations:2, accelerationIsValid:k>0,
            zonalHarmonics:zonal
          });
          return {
            state:JSON.stringify(bodies.map(b=>[
              b.x,b.y,b.z,b.vx,b.vy,b.vz,b.ax,b.ay,b.az
            ])),
            ms:performance.now()-t,
            configuredThreads:module._gravity_get_threads(),
            parallelDispatches:module._gravity_get_parallel_dispatches()-dispatchesBefore,
            activeThreads:module._gravity_get_parallel_dispatches()-dispatchesBefore>0
              ?Math.min(bodyCount,threads):1
          };
        };
        let threadCounts;
        if (bodyCount < 64) threadCounts = [1,2,4];
        else if (bodyCount < 128) threadCounts = [1,2,3,4];
        else threadCounts = [1,2,3,4,6,8];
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
        for (const threads of threadCounts.slice(1)) {
          const ms=median(samples[threads].map(x=>x.ms));
          console.log(name+" · "+bodyCount+" bodies · "+(zonal?"J2/J4/J6":"point mass")+
            " · "+threads+" threads; "+samples[threads][0].parallelDispatches+
            " dispatches/sample; "+ms.toFixed(1)+" ms; "+
            (baseMs/ms).toFixed(2)+"x vs 1 thread; effective "+
            samples[threads][0].activeThreads+" threads; bit-identical.");
        }
        console.log(name+" · "+bodyCount+" bodies · "+(zonal?"J2/J4/J6":"point mass")+
          " · 1-thread baseline "+baseMs.toFixed(1)+" ms.");
      }
    }
  }
  bridge.dispose();
    // Newtonian near-contact softening is pair-specific and must be bit-identical
  // with the caller alone or the selected C++ pool threads. It must not merge bodies.
  const contactReference = [];
  for (const threads of [1,2,4]) {
    assert.strictEqual(module._gravity_set_threads(threads),threads);
    const bodies = [
      {id:501,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0},
      {id:502,m:1,x:0.5,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0}
    ];
    const dispatchBefore=module._gravity_get_parallel_dispatches();
    bridge.advanceNewtonianSubstep({
      bodies,timeStep:1e-8,G:1,softening:0,zonalHarmonics:false,
      softenAtContact:true,massRadiusScale:0.5,accelerationIsValid:false
    });
    const dispatches=module._gravity_get_parallel_dispatches()-dispatchBefore;
    if(threads===1)assert.strictEqual(dispatches,0,"Single-thread contact test must remain serial.");
    else assert(dispatches>0,"Newtonian contact test must dispatch through the threaded force path.");
    assert.strictEqual(bodies.length,2,"Contact softening must never merge bodies.");
    assert.ok(Number.isFinite(bodies[0].ax)&&bodies[0].ax>0&&bodies[0].ax<1,
      "The threaded Newtonian force must be capped at the physical contact radius.");
    const state=JSON.stringify(bodies.map(b=>[b.x,b.y,b.z,b.vx,b.vy,b.vz,b.ax,b.ay,b.az]));
    if(threads===1)contactReference.push(state);
    else assert.strictEqual(state,contactReference[0],
      "Newtonian contact softening must be deterministic and independent of C++ thread count.");
  }
  module._gravity_set_threads(1);
  process.exit(0);
})().catch(e=>{ console.error(e.stack||e); process.exit(1); });
