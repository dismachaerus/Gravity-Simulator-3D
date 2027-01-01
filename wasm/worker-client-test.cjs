"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "worker-client.js"), "utf8");
const workers = [];
const watchdogDelays = [];
function trackedSetTimeout(callback, delay, ...args) {
  watchdogDelays.push(delay);
  return setTimeout(callback, delay, ...args);
}
const heldFrames = [];
let holdAnimationFrames = false;
let syntheticTime = 0;
let syntheticWallClock = 1000;
class FakeWorker {
  constructor(url) {
    this.url = url;
    this.messages = [];
    this.terminated = false;
    workers.push(this);
  }
  postMessage(message) { this.messages.push(message); }
  terminate() { this.terminated = true; }
  emit(data) {
    if (typeof this.onmessage === "function") this.onmessage({ data });
  }
}
const window = {
  requestAnimationFrame(callback) {
    if (holdAnimationFrames) heldFrames.push(callback);
    else return setTimeout(callback, 0);
  }
};
vm.runInNewContext(source, {
  window,
  Worker: FakeWorker,
  setTimeout: trackedSetTimeout,
  clearTimeout,
  Date: { now: () => syntheticWallClock },
  JSON,
  Number,
  Math,
  Object,
  Array,
  ArrayBuffer,
  Float64Array,
  performance: { now: () => syntheticTime }
});

const bodies = [{ id: 1, m: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }];
let running = true;
let applied = 0;
const errors = [];
const startupErrors = [];
const stepper = window.createGravityWorkerStepper({
  sim: {
    isRunning: () => running,
    snapshot: () => ({ bodies }),
    applyWorkerStep: () => { applied++; }
  },
  folder: () => "dist",
  options: () => ({
    model: "newtonian", timeStep: 1, substeps: 1, threads: 1,
    G: 1, softening: 0, accelerationIsValid: false
  }),
  maxBatchSteps: () => 2,
  watchdogTimeoutMs: 500,
  onStartupError: (message, uncommittedSteps) => startupErrors.push({ message, uncommittedSteps }),
  onError: message => errors.push(message)
});

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function latestMessage(worker) {
  return worker.messages.filter(message => Number.isInteger(message.steps)).at(-1);
}

(async () => {
  assert.equal(stepper.setActive(true), true);
  assert.equal(workers.length, 1, "Activation must create the physics Worker.");
  const firstWorker = workers[0];

  stepper.request(100);
  const firstJob = latestMessage(firstWorker);
  assert(firstJob, "The first physics batch must be sent.");
  assert.equal(firstJob.steps, 2, "A Worker request must respect the configured batch size.");
  assert.equal(stepper.stats().queueLimit, null,
    "The simulation clock must not have a hard outstanding-step limit.");
  assert.equal(stepper.stats().queuedSteps, 98,
    "All 98 steps beyond the first two-step batch must remain queued.");
  assert.equal(stepper.stats().pendingSteps, 2,
    "Only one bounded two-step batch may be in flight.");
  assert.equal(stepper.stats().maxQueuedSteps, 100,
    "The retained queue counter must account for the complete 100-step request.");
  assert.equal(stepper.stats().droppedSteps, 0,
    "Worker saturation must never drop owed integration steps.");
  assert.equal(stepper.stats().pendingSteps + stepper.stats().queuedSteps, 100,
    "Pending plus queued work must equal the full requested amount.");

  assert.equal(stepper.reset(), true, "Reset must create a fresh Worker.");
  assert.equal(firstWorker.terminated, true, "Reset must terminate the old Worker.");
  assert.equal(stepper.stats().pendingSteps, 0);
  assert.equal(stepper.stats().queuedSteps, 0);
  assert.equal(stepper.active(), true);
  const secondWorker = workers[1];

  firstWorker.emit({
    id: firstJob.id, generation: firstJob.generation,
    states: [{ offset: 0, bodyCount: 1, merges: [], accelerationIsValid: true }],
    packed: new Float64Array(14).buffer
  });
  assert.equal(applied, 0, "A reply from the pre-Reset Worker must never alter the new scene.");

  stepper.request(7);
  const retryJob = latestMessage(secondWorker);
  assert(retryJob, "The restarted Worker must accept new physics requests.");
  secondWorker.emit({
    type: "progress", id: retryJob.id, generation: retryJob.generation,
    stage: "ready", completedSteps: 0, completedSubsteps: 0
  });
  await delay(550);
  assert.equal(workers.length, 3,
    "A Worker that stops sending progress must be replaced by the watchdog.");
  assert.equal(secondWorker.terminated, true);
  assert.equal(stepper.stats().workerRestarts, 1);
  assert.equal(stepper.stats().watchdogRestarts, 1);
  const thirdWorker = workers[2];
  const retriedJob = latestMessage(thirdWorker);
  assert(retriedJob && retriedJob.steps === 2,
    "The uncommitted two-step batch must be retried after Worker replacement.");
  assert.equal(stepper.stats().pendingSteps, 2,
    "Worker recovery must preserve the in-flight portion of the outstanding time debt.");
  assert.equal(stepper.stats().queuedSteps, 5,
    "Worker recovery must preserve the rest of the waiting time debt.");
  assert.equal(stepper.stats().droppedSteps, 0,
    "Worker recovery must not discard queued or uncommitted steps.");

  thirdWorker.emit({ id: retriedJob.id, generation: retriedJob.generation, error: "synthetic Worker failure" });
  assert.equal(stepper.active(), false,
    "A fatal physics error must stop the failed Worker backend.");
  assert.equal(errors.length, 1, "An exhausted runtime recovery must be reported as a runtime error.");
  assert.equal(errors[0], "synthetic Worker failure");
  assert.equal(startupErrors.length, 0,
    "A Worker that already reached ready must never invoke the JavaScript startup fallback.");
  assert.equal(stepper.reset(), true,
    "Reset must also recover the Worker after a fatal physics error.");
  assert.equal(stepper.active(), true);
  assert.equal(stepper.stats().pendingSteps, 0);
  assert.equal(stepper.stats().queuedSteps, 0);
  stepper.setActive(false);
  assert.equal(stepper.active(), false);

  /* A Wasm module that cannot initialize before the ready signal is the one
     condition that explicitly selects the JavaScript startup fallback. */
  const initializationErrors = [];
  const initializationRuntimeErrors = [];
  const initializationStepper = window.createGravityWorkerStepper({
    sim: {
      isRunning: () => true,
      snapshot: () => ({ bodies }),
      applyWorkerStep: () => {}
    },
    folder: () => "dist",
    options: () => ({
      model: "newtonian", timeStep: 1, substeps: 1, threads: 1,
      G: 1, softening: 0, accelerationIsValid: false
    }),
    maxBatchSteps: () => 1,
    onStartupError: (message, uncommittedSteps) => initializationErrors.push({message,uncommittedSteps}),
    onError: message => initializationRuntimeErrors.push(message)
  });
  assert.equal(initializationStepper.setActive(true), true);
  initializationStepper.request(1);
  const initializationWorker = workers[workers.length - 1];
  const initializationJob = latestMessage(initializationWorker);
  initializationWorker.emit({
    id: initializationJob.id,
    generation: initializationJob.generation,
    errorStage: "wasm-init",
    error: "synthetic Wasm module initialization failure"
  });
  assert.equal(initializationStepper.active(), false);
  assert.equal(initializationErrors.length, 1,
    "An explicit Wasm initialization failure must invoke the startup fallback callback.");
  assert.equal(initializationErrors[0].uncommittedSteps, 1,
    "The startup fallback must receive the first uncommitted outer step.");
  assert.deepEqual(initializationRuntimeErrors, [],
    "A Wasm initialization failure must not be reported as a post-start runtime failure.");
  initializationStepper.setActive(false);

  /* The same result-handoff recovery must cover both integrators, not one preset.
     Hold rAF callbacks to simulate a missing continuation; the timer fallback must
     resume at the first unapplied outer step without applying any state twice. */
  for (const model of ["newtonian", "eih1pn"]) {
    for (const bodyCount of [1, 4, 32, 64, 200]) {
      holdAnimationFrames = true;
      syntheticTime = 0;
      const handoffBodies = Array.from({ length: bodyCount }, (_, index) => ({
        id: index + 1, m: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0
      }));
      let handoffApplied = 0;
      const label = model + "/" + bodyCount + " bodies";
      const handoffStepper = window.createGravityWorkerStepper({
        sim: {
          isRunning: () => true,
          snapshot: () => ({ bodies: handoffBodies }),
          applyWorkerStep: () => {
            handoffApplied++;
            handoffBodies[0].x += 1;
            syntheticTime += 3; /* Force one outer step per application slice. */
          }
        },
        folder: () => "dist",
        options: () => ({
          model, timeStep: 1, substeps: 64, threads: 1,
          G: 1, softening: 0, accelerationIsValid: false
        }),
        maxBatchSteps: () => 2,
        watchdogTimeoutMs: 500,
        applyFallbackTimeoutMs: 40
      });

      assert.equal(handoffStepper.setActive(true), true);
      const handoffWorker = workers[workers.length - 1];
      handoffStepper.request(3);
      const batch = latestMessage(handoffWorker);
      assert(batch && batch.steps === 2, label + ": first batch should contain two outer steps.");
      assert.equal(handoffStepper.stats().queuedSteps, 1);
      handoffWorker.emit({
        id: batch.id,
        generation: batch.generation,
        states: [
          { offset: 0, bodyCount, merges: [], accelerationIsValid: true },
          { offset: bodyCount * 14, bodyCount, merges: [], accelerationIsValid: true }
        ],
        packed: new Float64Array(2 * bodyCount * 14).buffer,
        threadDiagnostics: { model, configuredThreads: 1, activeThreads: 1 }
      });

      assert.equal(handoffApplied, 1, label + ": first state should apply immediately.");
      assert.equal(handoffStepper.stats().pendingSteps, 1,
        label + ": pending count must expose only unapplied work.");
      assert.equal(heldFrames.length, 1,
        label + ": continuation should be waiting for an animation frame.");
      await delay(100);
      assert.equal(handoffApplied, 2,
        label + ": timer fallback must resume after the withheld animation frame.");
      assert.equal(handoffBodies[0].x, 2,
        label + ": completed states must be applied exactly once and in order.");
      assert.equal(handoffStepper.stats().completedSteps, 2);
      assert.equal(handoffStepper.stats().pendingSteps, 1,
        label + ": queued outer step should launch after the first batch completes.");

      const queuedBatch = handoffWorker.messages.filter(message =>
        Number.isInteger(message.steps)).at(-1);
      assert(queuedBatch && queuedBatch.steps === 1,
        label + ": queued work must continue after handoff recovery.");
      handoffWorker.emit({
        id: queuedBatch.id,
        generation: queuedBatch.generation,
        states: [{ offset: 0, bodyCount, merges: [], accelerationIsValid: true }],
        packed: new Float64Array(bodyCount * 14).buffer
      });
      assert.equal(handoffApplied, 3,
        label + ": the next batch must apply after handoff recovery.");
      assert.equal(handoffBodies[0].x, 3);
      assert.equal(handoffStepper.stats().pendingSteps, 0);

      const staleFrame = heldFrames.shift();
      staleFrame();
      assert.equal(handoffApplied, 3,
        label + ": a late animation frame must not reapply a completed state.");
      handoffStepper.setActive(false);
      holdAnimationFrames = false;
    }
  }

  /* A stalled threaded batch must retry serially, then restore the selected pool
     size for subsequent work and across Reset. */
  let fallbackBodies = [{ id: 99, m: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }];
  const fallbackStepper = window.createGravityWorkerStepper({
    sim: {
      isRunning: () => true,
      snapshot: () => ({ bodies: fallbackBodies }),
      applyWorkerStep: () => { fallbackBodies[0].x += 1; }
    },
    folder: () => "dist-simd",
    options: () => ({
      model: "eih1pn", timeStep: 1, substeps: 64, fixedPointIterations: 2,
      threads: 4, G: 1, softening: 0, accelerationIsValid: false
    }),
    maxBatchSteps: () => 1,
    watchdogTimeoutMs: 40
  });
  assert.equal(fallbackStepper.setActive(true), true);
  fallbackStepper.request(1);
  const threadedWorker = workers[workers.length - 1];
  const threadedJob = latestMessage(threadedWorker);
  assert(threadedJob && threadedJob.options.threads === 4,
    "The first attempt must use the requested four-thread configuration.");
  threadedWorker.emit({
    type: "progress", id: threadedJob.id, generation: threadedJob.generation,
    stage: "ready", completedSteps: 0, completedSubsteps: 0
  });
  await delay(80);
  assert.equal(threadedWorker.terminated, true,
    "A non-progressing threaded Worker must be terminated.");
  const serialWorker = workers[workers.length - 1];
  assert.notEqual(serialWorker, threadedWorker);
  const serialJob = latestMessage(serialWorker);
  assert(serialJob && serialJob.options.threads === 1,
    "A stalled threaded job must retry on one-thread Wasm, not recreate the same pool.");
  serialWorker.emit({
    id: serialJob.id,
    generation: serialJob.generation,
    states: [{ offset: 0, bodyCount: 1, merges: [], accelerationIsValid: true }],
    packed: new Float64Array(14).buffer,
    threadDiagnostics: { model: "eih1pn", requestedThreads: 1, configuredThreads: 1, activeThreads: 1 }
  });
  assert.equal(fallbackBodies[0].x, 1);
  assert.equal(fallbackStepper.stats().completedSteps, 1);

  const replacementWorker = workers[workers.length - 1];
  const prepareMessage = replacementWorker.messages.find(message => message.type === "prepare");
  assert(prepareMessage && prepareMessage.threads === 4,
    "After the serial retry succeeds, the requested four-thread pool must be prepared again.");
  replacementWorker.emit({
    type: "prepared",
    id: prepareMessage.id,
    folder: "dist-simd",
    requestedThreads: 4,
    configuredThreads: 4,
    threadedModuleLoaded: true
  });
  fallbackStepper.request(1);
  const restoredJob = latestMessage(replacementWorker);
  assert(restoredJob && restoredJob.options.threads === 4,
    "After a successful recovery retry, subsequent work must return to the selected thread count.");

  assert.equal(fallbackStepper.reset(), true,
    "Reset must preserve the restored user-selected thread count.");
  const resetWorker = workers[workers.length - 1];
  fallbackStepper.request(1);
  const resetJob = latestMessage(resetWorker);
  assert(resetJob && resetJob.options.threads === 4,
    "Reset after recovery must use the original selected thread count.");
  fallbackStepper.setActive(false);

  /* If a single-thread SIMD Worker itself stops progressing, the next tier is
     the non-SIMD Wasm build. Reset must retain that proven-safe engine choice. */
  const simdFallbackStepper = window.createGravityWorkerStepper({
    sim: {
      isRunning: () => true,
      snapshot: () => ({ bodies: fallbackBodies }),
      applyWorkerStep: () => { fallbackBodies[0].x += 1; }
    },
    folder: () => "dist-simd",
    options: () => ({
      model: "newtonian", timeStep: 1, substeps: 64, threads: 1,
      G: 1, softening: 0, accelerationIsValid: false
    }),
    maxBatchSteps: () => 1,
    watchdogTimeoutMs: 40
  });
  assert.equal(simdFallbackStepper.setActive(true), true);
  simdFallbackStepper.request(1);
  const simdWorker = workers[workers.length - 1];
  const simdJob = latestMessage(simdWorker);
  assert(simdJob && simdJob.folder === "dist-simd" && simdJob.options.threads === 1,
    "The first single-thread attempt should use the configured SIMD Wasm build.");
  simdWorker.emit({
    type: "progress", id: simdJob.id, generation: simdJob.generation,
    stage: "ready", completedSteps: 0, completedSubsteps: 0
  });
  await delay(80);
  assert.equal(simdWorker.terminated, true);
  const plainWorker = workers[workers.length - 1];
  const plainJob = latestMessage(plainWorker);
  assert(plainJob && plainJob.folder === "dist" && plainJob.options.threads === 1,
    "A stalled single-thread SIMD Worker must retry with non-SIMD Wasm.");
  plainWorker.emit({
    id: plainJob.id,
    generation: plainJob.generation,
    states: [{ offset: 0, bodyCount: 1, merges: [], accelerationIsValid: true }],
    packed: new Float64Array(14).buffer
  });
  simdFallbackStepper.reset();
  const plainResetWorker = workers[workers.length - 1];
  simdFallbackStepper.request(1);
  const plainResetJob = latestMessage(plainResetWorker);
  assert(plainResetJob && plainResetJob.folder === "dist" &&
    plainResetJob.options.threads === 1,
    "Reset must retain the non-SIMD fallback after a SIMD Worker stall.");
  simdFallbackStepper.setActive(false);

  /* The watchdog learns real progress intervals: fast substeps approach a
     1-second floor, while expensive substeps receive proportionally more time. */
  const adaptiveStepper = window.createGravityWorkerStepper({
    sim: {
      isRunning: () => true,
      snapshot: () => ({ bodies }),
      applyWorkerStep: () => {}
    },
    folder: () => "dist-simd",
    options: () => ({
      model: "newtonian", timeStep: 1, substeps: 64, threads: 4,
      G: 1, softening: 0, accelerationIsValid: false
    }),
    maxBatchSteps: () => 1
  });
  assert.equal(adaptiveStepper.setActive(true), true);
  adaptiveStepper.request(1);
  const adaptiveWorker = workers[workers.length - 1];
  const adaptiveJob = latestMessage(adaptiveWorker);
  assert(adaptiveJob);
  assert.equal(watchdogDelays.at(-1), 60000,
    "Wasm initialization keeps its separate 60-second allowance.");
  adaptiveWorker.emit({
    type: "progress", id: adaptiveJob.id, generation: adaptiveJob.generation,
    stage: "ready", completedSteps: 0, completedSubsteps: 0
  });
  assert.equal(watchdogDelays.at(-1), 5000,
    "The first native substep gets a conservative unmeasured allowance.");
  syntheticWallClock += 2000;
  adaptiveWorker.emit({
    type: "progress", id: adaptiveJob.id, generation: adaptiveJob.generation,
    completedSteps: 0, completedSubsteps: 1
  });
  assert.equal(watchdogDelays.at(-1), 6250,
    "A 2-second observed progress interval expands the watchdog adaptively.");
  for (let i = 0; i < 12; i++) {
    syntheticWallClock += 100;
    adaptiveWorker.emit({
      type: "progress", id: adaptiveJob.id, generation: adaptiveJob.generation,
      completedSteps: i + 1, completedSubsteps: i + 1
    });
  }
  assert.equal(watchdogDelays.at(-1), 1000,
    "Sustained fast progress decays the adaptive watchdog to its 1-second floor.");
  adaptiveStepper.setActive(false);

  /* Every body count gets the same post-initialization watchdog. */
  for (const bodyCount of [1, 4, 32, 64, 200]) {
    const watchdogBodies = Array.from({ length: bodyCount }, (_, index) => ({
      id: index + 1, m: 1, x: index, y: 0, z: 0, vx: 0, vy: 0, vz: 0
    }));
    const watchdogStepper = window.createGravityWorkerStepper({
      sim: {
        isRunning: () => true,
        snapshot: () => ({ bodies: watchdogBodies }),
        applyWorkerStep: () => {}
      },
      folder: () => "dist-simd",
      options: () => ({
        model: "newtonian", timeStep: 1, substeps: 64, threads: 1,
        G: 1, softening: 0, accelerationIsValid: false
      }),
      maxBatchSteps: () => 1
    });
    assert.equal(watchdogStepper.setActive(true), true);
    watchdogStepper.request(1);
    const watchdogWorker = workers[workers.length - 1];
    const watchdogJob = latestMessage(watchdogWorker);
    assert(watchdogJob, bodyCount + " bodies: physics job should be dispatched.");
    assert.equal(watchdogDelays.at(-1), 60000,
      bodyCount + " bodies: initial Wasm initialization grace should remain 60 seconds.");
    watchdogWorker.emit({
      type: "progress", id: watchdogJob.id, generation: watchdogJob.generation,
      stage: "ready", completedSteps: 0, completedSubsteps: 0
    });
    assert.equal(watchdogDelays.at(-1), 5000,
      bodyCount + " bodies: post-ready watchdog should be the same 5 seconds.");
    watchdogStepper.reset();
    watchdogStepper.setActive(false);
  }

  console.log("Physics Worker client lifecycle tests passed: lossless outstanding-step debt, bounded dispatch batches, stale-reply rejection, watchdog restart, Reset recovery, and Newtonian/EIH result-handoff recovery.");
})().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
