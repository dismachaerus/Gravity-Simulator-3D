"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "worker-client.js"), "utf8");
const workers = [];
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
  requestAnimationFrame(callback) { return setTimeout(callback, 0); }
};
vm.runInNewContext(source, {
  window,
  Worker: FakeWorker,
  setTimeout,
  clearTimeout,
  Date,
  JSON,
  Number,
  Math,
  Object,
  Array,
  ArrayBuffer,
  Float64Array,
  performance: { now: () => Date.now() }
});

const bodies = [{ id: 1, m: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }];
let running = true;
let applied = 0;
const errors = [];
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
  assert.equal(stepper.stats().queueLimit, 4,
    "The retained backlog must be limited to two batches.");
  assert.equal(stepper.stats().queuedSteps, 2,
    "After dispatching one batch, only the bounded remainder may stay queued.");
  assert.equal(stepper.stats().maxQueuedSteps, 4,
    "The queue must never exceed its fixed bound under extreme requested speed.");
  assert.equal(stepper.stats().droppedSteps, 96,
    "Excess work must be dropped rather than growing an unbounded queue.");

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

  stepper.request(1);
  const retryJob = latestMessage(secondWorker);
  assert(retryJob, "The restarted Worker must accept new physics requests.");
  await delay(550);
  assert.equal(workers.length, 3,
    "A Worker that stops sending progress must be replaced by the watchdog.");
  assert.equal(secondWorker.terminated, true);
  assert.equal(stepper.stats().workerRestarts, 1);
  assert.equal(stepper.stats().watchdogRestarts, 1);
  const thirdWorker = workers[2];
  const retriedJob = latestMessage(thirdWorker);
  assert(retriedJob && retriedJob.steps === 1,
    "The uncommitted batch must be retried after Worker replacement.");

  thirdWorker.emit({ id: retriedJob.id, generation: retriedJob.generation, error: "synthetic Worker failure" });
  assert.equal(stepper.active(), false,
    "A fatal physics error must stop the Worker backend rather than switching to main-thread physics.");
  assert.equal(errors.length, 1, "Fatal Worker errors must be reported.");
  assert.equal(stepper.reset(), true,
    "Reset must also recover the Worker after a fatal physics error.");
  assert.equal(stepper.active(), true);
  assert.equal(stepper.stats().pendingSteps, 0);
  assert.equal(stepper.stats().queuedSteps, 0);
  stepper.setActive(false);
  assert.equal(stepper.active(), false);

  console.log("Physics Worker client lifecycle tests passed: bounded backlog, stale-reply rejection, watchdog restart and Reset recovery.");
})().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
