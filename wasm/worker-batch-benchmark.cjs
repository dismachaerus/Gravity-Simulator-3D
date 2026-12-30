"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const TOTAL_OUTER_STEPS = 32;
const BODY_COUNTS = [32, 64, 201];
const THREADS = 4;
const SUBSTEPS = 64;
const STRIDE = 14;
const FIELD_OFFSETS = { x:2, y:3, z:4, vx:5, vy:6, vz:7, ax:8, ay:9, az:10 };

const shim = [
  "const {parentPort}=require('node:worker_threads');",
  "const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');",
  "const dir=" + JSON.stringify(__dirname) + ";",
  "global.self=global;global.self.window=global;global.self.crossOriginIsolated=true;",
  "global.self.navigator={hardwareConcurrency:8};",
  "global.self.postMessage=(m,t)=>parentPort.postMessage(m,t);",
  "global.importScripts=(...files)=>files.forEach(file=>{",
  "const fullPath=path.join(dir,file);global.module=undefined;global.exports=undefined;",
  "global.__dirname=path.dirname(fullPath);global.__filename=fullPath;global.require=require;",
  "vm.runInThisContext(fs.readFileSync(fullPath,'utf8'),{filename:fullPath});});",
  "vm.runInThisContext(fs.readFileSync(path.join(dir,'physics-worker.js'),'utf8'),{filename:'physics-worker.js'});",
  "parentPort.on('message',data=>self.onmessage({data}));"
].join("\n");

function makeBodies(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    m: i === 0 ? 1e6 : 1 + (i % 5),
    x: i * 100 + 1,
    y: i % 7,
    z: i % 3,
    vx: 0,
    vy: i ? Math.sqrt(1e4 / i) : 0,
    vz: 0,
    ax: 0,
    ay: 0,
    az: 0
  }));
}

function percentile(values, fraction) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function runMessage(worker, message) {
  return new Promise((resolve, reject) => {
    const onMessage = value => {
      if (!value || value.id !== message.id) return;
      cleanup();
      resolve(value);
    };
    const onError = error => {
      cleanup();
      reject(error);
    };
    const onExit = code => {
      if (code !== 0) {
        cleanup();
        reject(new Error("Physics Worker exited with code " + code));
      }
    };
    function cleanup() {
      worker.off("message", onMessage);
      worker.off("error", onError);
      worker.off("exit", onExit);
    }
    worker.on("message", onMessage);
    worker.on("error", onError);
    worker.on("exit", onExit);
    worker.postMessage(message);
  });
}

function updateBodiesFromReply(bodies, reply) {
  assert(reply.states.length > 0);
  const state = reply.states[reply.states.length - 1];
  const packed = new Float64Array(reply.packed);
  assert.equal(state.bodyCount, bodies.length);
  for (let i = 0; i < bodies.length; i++) {
    const offset = state.offset + i * STRIDE;
    for (const [field, fieldOffset] of Object.entries(FIELD_OFFSETS)) {
      bodies[i][field] = packed[offset + fieldOffset];
    }
  }
  return state.accelerationIsValid === true;
}

async function timedSequence(worker, bodyCount, model, batchCap) {
  const bodies = makeBodies(bodyCount);
  let accelerationIsValid = false;
  let nextId = 100;
  const batchTimes = [];
  let completed = 0;
  const started = process.hrtime.bigint();

  while (completed < TOTAL_OUTER_STEPS) {
    const steps = Math.min(batchCap, TOTAL_OUTER_STEPS - completed);
    const id = nextId++;
    const request = {
      id,
      steps,
      folder: "dist-mt",
      bodies: bodies.map(body => ({ ...body })),
      options: {
        model,
        timeStep: 0.01,
        substeps: SUBSTEPS,
        fixedPointIterations: 2,
        threads: THREADS,
        G: 1,
        softening: 0,
        speedOfLight: 4e5,
        zonalHarmonics: false,
        accelerationIsValid,
        mergeOnCollision: false,
        massRadiusScale: 0
      }
    };
    const batchStart = process.hrtime.bigint();
    const reply = await runMessage(worker, request);
    const batchMs = Number(process.hrtime.bigint() - batchStart) / 1e6;
    assert.ifError(reply.error);
    assert.equal(reply.states.length, steps, "Worker must return every outer-step snapshot.");
    assert.equal(reply.threadDiagnostics.requestedThreads, THREADS);
    assert.equal(reply.threadDiagnostics.configuredThreads, THREADS);
    assert.equal(reply.threadDiagnostics.activeThreads, THREADS,
      "The threaded benchmark must actually dispatch to all four C++ threads.");
    accelerationIsValid = updateBodiesFromReply(bodies, reply);
    batchTimes.push(batchMs);
    completed += steps;
  }

  const totalMs = Number(process.hrtime.bigint() - started) / 1e6;
  return {
    finalState: bodies.map(body => [
      body.x, body.y, body.z, body.vx, body.vy, body.vz, body.ax, body.ay, body.az
    ]),
    totalMs,
    batchMs: {
      median: percentile(batchTimes, 0.5),
      p95: percentile(batchTimes, 0.95),
      max: Math.max(...batchTimes),
      samples: batchTimes
    },
    outerStepsPerSecond: TOTAL_OUTER_STEPS / (totalMs / 1000),
    batches: batchTimes.length
  };
}

async function main() {
  const results = [];
  for (const bodyCount of BODY_COUNTS) {
    for (const model of ["newtonian", "eih1pn"]) {
      const worker = new Worker(shim, { eval: true });
      try {
        const prepared = await runMessage(worker, {
          id: 1, type: "prepare", folder: "dist-mt", threads: THREADS
        });
        assert.ifError(prepared.error);
        assert.equal(prepared.type, "prepared");
        assert.equal(prepared.configuredThreads, THREADS);
        assert.equal(prepared.threadedModuleLoaded, true);

        // Warm the same model and body size before recording either batch policy.
        const warmup = await runMessage(worker, {
          id: 2, steps: 1, folder: "dist-mt", bodies: makeBodies(bodyCount),
          options: {
            model, timeStep:0.01, substeps:SUBSTEPS, fixedPointIterations:2,
            threads:THREADS, G:1, softening:0, speedOfLight:4e5,
            zonalHarmonics:false, accelerationIsValid:false,
            mergeOnCollision:false, massRadiusScale:0
          }
        });
        assert.ifError(warmup.error);
        assert.equal(warmup.threadDiagnostics.activeThreads, THREADS);

        const order = (bodyCount % 2 === 0 && model === "newtonian") ? [4, 32] : [32, 4];
        const byCap = {};
        for (const cap of order) byCap[cap] = await timedSequence(worker, bodyCount, model, cap);
        let maxAbsoluteDifference = 0;
        let maxRelativeDifference = 0;
        let largestDifference = null;
        for (let bodyIndex = 0; bodyIndex < byCap[4].finalState.length; bodyIndex++) {
          const left = byCap[4].finalState[bodyIndex];
          const right = byCap[32].finalState[bodyIndex];
          for (let fieldIndex = 0; fieldIndex < left.length; fieldIndex++) {
            const absolute = Math.abs(left[fieldIndex] - right[fieldIndex]);
            const relative = absolute / Math.max(1, Math.abs(left[fieldIndex]), Math.abs(right[fieldIndex]));
            if (absolute > maxAbsoluteDifference) {
              maxAbsoluteDifference = absolute;
              largestDifference = {
                bodyIndex:bodyIndex,
                fieldIndex:fieldIndex,
                fourStep:left[fieldIndex],
                thirtyTwoStep:right[fieldIndex]
              };
            }
            maxRelativeDifference = Math.max(maxRelativeDifference, relative);
          }
        }
        assert(maxRelativeDifference <= 1e-12,
          "4-step and 32-step batch states diverged: maxAbs=" +
          maxAbsoluteDifference + ", maxRel=" + maxRelativeDifference +
          ", largest=" + JSON.stringify(largestDifference));

        const small = byCap[4], large = byCap[32];
        results.push({
          bodies: bodyCount,
          model,
          threads: THREADS,
          outerSteps: TOTAL_OUTER_STEPS,
          KDKSubstepsPerOuterStep: SUBSTEPS,
          batchesAt4: small.batches,
          batchesAt32: large.batches,
          batch4TotalMs: Number(small.totalMs.toFixed(2)),
          batch32TotalMs: Number(large.totalMs.toFixed(2)),
          batch4MedianLatencyMs: Number(small.batchMs.median.toFixed(2)),
          batch32LatencyMs: Number(large.batchMs.median.toFixed(2)),
          batch4P95LatencyMs: Number(small.batchMs.p95.toFixed(2)),
          batch4OuterStepsPerSecond: Number(small.outerStepsPerSecond.toFixed(2)),
          batch32OuterStepsPerSecond: Number(large.outerStepsPerSecond.toFixed(2)),
          batch4ThroughputVs32: Number((small.outerStepsPerSecond / large.outerStepsPerSecond).toFixed(3)),
          identicalFinalStateWithinTolerance: true,
          maxAbsoluteStateDifference: maxAbsoluteDifference,
          maxRelativeStateDifference: maxRelativeDifference,
          largestStateDifference: largestDifference
        });
        console.log(JSON.stringify(results[results.length - 1]));
      } finally {
        await worker.terminate();
      }
    }
  }

  const output = {
    benchmark: "Physics Worker batch-size comparison",
    environment: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      cpuThreadsRequested: THREADS
    },
    workload: {
      bodyCounts: BODY_COUNTS,
      models: ["newtonian", "eih1pn"],
      outerStepsPerRun: TOTAL_OUTER_STEPS,
      KDKSubstepsPerOuterStep: SUBSTEPS,
      batchCapsCompared: [4, 32]
    },
    results
  };
  const outputPath = path.join(__dirname, "worker-batch-benchmark.json");
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2) + "\n");
  console.log("Saved " + outputPath);
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
