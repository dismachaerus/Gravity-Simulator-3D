"use strict";
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const pageErrors = [];

  async function runWatchdogScenario(browser, pageErrors) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", error => pageErrors.push("watchdog: " + (error.stack || error.message)));
    await page.addInitScript(() => {
      const NativeWorker = window.Worker;
      let instances = 0;
      function FrozenAfterReadyWorker() {
        this.terminated = false;
        this.onmessage = null;
        this.onerror = null;
        this.onmessageerror = null;
        instances++;
        window.__gravityPhysicsWorkerInstances = instances;
      }
      FrozenAfterReadyWorker.prototype.postMessage = function (message) {
        if (!message || !Number.isInteger(message.steps)) return;
        const worker = this;
        setTimeout(() => {
          if (worker.terminated || typeof worker.onmessage !== "function") return;
          worker.onmessage({ data: {
            type: "progress",
            id: message.id,
            generation: message.generation,
            stage: "ready",
            completedSteps: 0,
            completedSubsteps: 0
          }});
          // Deliberately never send a result. The real watchdog must restart Wasm.
        }, 0);
      };
      FrozenAfterReadyWorker.prototype.terminate = function () { this.terminated = true; };
      function TestWorker(url, options) {
        const resolved = new URL(String(url), document.baseURI);
        if (!resolved.pathname.endsWith("/wasm/physics-worker.js")) return new NativeWorker(url, options);
        return new FrozenAfterReadyWorker();
      }
      TestWorker.prototype = NativeWorker.prototype;
      Object.setPrototypeOf(TestWorker, NativeWorker);
      window.Worker = TestWorker;
    });
    try {
      const response = await page.goto(new URL("index.html?fallbackMode=watchdog", BASE_URL).toString(),
        { waitUntil: "domcontentloaded" });
      assert(response && response.ok(), "watchdog: production page did not return HTTP success.");
      await page.waitForFunction(() => {
        const sim = window.GravitySimulator;
        const stats = window.GravityStepper && window.GravityStepper.stats();
        return sim && stats && stats.watchdogRestarts > 0;
      }, null, { timeout: 20000 });
      const state = await page.evaluate(() => ({
        backend: window.GravitySimulator.executionBackend(),
        running: window.GravitySimulator.isRunning(),
        watchdogRestarts: window.GravityStepper.stats().watchdogRestarts,
        workerRestarts: window.GravityStepper.stats().workerRestarts,
        workerInstances: window.__gravityPhysicsWorkerInstances
      }));
      assert.equal(state.backend, "wasm-worker",
        "A runtime freeze after Wasm ready must stay on the Wasm backend.");
      assert.equal(state.running, true,
        "A watchdog restart must not pause the simulation.");
      assert(state.watchdogRestarts >= 1,
        "The runtime watchdog did not detect the frozen Worker.");
      assert(state.workerRestarts >= 1 && state.workerInstances >= 2,
        "The watchdog must replace the stalled physics Worker.");
      console.log("Wasm runtime-freeze watchdog check passed:", JSON.stringify(state));
    } finally {
      await page.close();
    }
  }

  async function runScenario(mode) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", error => pageErrors.push(mode + ": " + (error.stack || error.message)));

    await page.addInitScript(fallbackMode => {
      const NativeWorker = window.Worker;
      function FakePhysicsWorker(url) {
        this.url = String(url);
        this.terminated = false;
        this.onmessage = null;
        this.onerror = null;
        this.onmessageerror = null;
      }
      FakePhysicsWorker.prototype.postMessage = function (message) {
        if (!message || !Number.isInteger(message.steps)) return;
        const worker = this;
        setTimeout(() => {
          if (worker.terminated || typeof worker.onmessage !== "function") return;
          if (fallbackMode === "watchdog") {
            worker.onmessage({
              data: {
                type: "progress",
                id: message.id,
                generation: message.generation,
                stage: "ready",
                completedSteps: 0,
                completedSubsteps: 0
              }
            });
            return; // Simulate a runtime freeze after Wasm has initialized.
          }
          worker.onmessage({
            data: {
              id: message.id,
              generation: message.generation,
              errorStage: "wasm-init",
              error: "Synthetic Wasm module initialization failure for fallback regression."
            }
          });
        }, 0);
      };
      FakePhysicsWorker.prototype.terminate = function () {
        this.terminated = true;
      };

      window.__gravityPhysicsWorkerInstances = 0;
      function TestWorker(url, options) {
        const resolved = new URL(String(url), document.baseURI);
        if (!resolved.pathname.endsWith("/wasm/physics-worker.js")) {
          return new NativeWorker(url, options);
        }
        window.__gravityPhysicsWorkerInstances++;
        if (fallbackMode === "startup") {
          throw new Error("Synthetic physics Worker startup failure for fallback regression.");
        }
        return new FakePhysicsWorker(resolved.href);
      }
      TestWorker.prototype = NativeWorker.prototype;
      Object.setPrototypeOf(TestWorker, NativeWorker);
      window.Worker = TestWorker;
    }, mode);

    try {
      const target = new URL("index.html?fallbackMode=" + encodeURIComponent(mode), BASE_URL).toString();
      const response = await page.goto(target, { waitUntil: "domcontentloaded" });
      assert(response && response.ok(), mode + ": production page did not return HTTP success.");

      await page.waitForFunction(() => {
        const sim = window.GravitySimulator;
        return sim && sim.executionBackend() === "javascript-main" &&
          document.querySelector("#play")?.textContent.trim() === "Pause";
      }, null, { timeout: 30000 });

      await page.waitForFunction(() => {
        const sim = window.GravitySimulator;
        return sim && sim.snapshot().elapsedSimulationTime > 0;
      }, null, { timeout: 30000 });

      const afterFallback = await page.evaluate(() => {
        const snapshot = window.GravitySimulator.snapshot();
        return {
          backend: window.GravitySimulator.executionBackend(),
          running: window.GravitySimulator.isRunning(),
          playLabel: document.querySelector("#play").textContent.trim(),
          model: snapshot.physicsModel,
          time: snapshot.elapsedSimulationTime,
          bodyCount: snapshot.bodies.length,
          bodies: snapshot.bodies.map(body => [
            body.name, body.x, body.y, body.z, body.vx, body.vy, body.vz
          ])
        };
      });
      assert.equal(afterFallback.backend, "javascript-main",
        mode + ": failed Wasm must hand execution to the JavaScript physics engine.");
      assert.equal(afterFallback.running, true,
        mode + ": fallback must preserve the running state.");
      assert.equal(afterFallback.playLabel, "Pause",
        mode + ": fallback must not falsely show the simulation as paused.");
      assert.equal(afterFallback.model, "newtonian");
      assert.equal(afterFallback.bodyCount, 64);
      assert(afterFallback.time > 0,
        mode + ": JavaScript fallback did not advance simulation time.");

      await page.evaluate(() => document.querySelector("#play").click());
      const pausedState = await page.evaluate(() => {
        const snapshot = window.GravitySimulator.snapshot();
        return {
          time: snapshot.elapsedSimulationTime,
          bodies: snapshot.bodies.map(body => [
            body.name, body.x, body.y, body.z, body.vx, body.vy, body.vz
          ])
        };
      });

      await page.evaluate(() => {
        const model = document.querySelector("#physicsModel");
        const substeps = document.querySelector("#kdkSubsteps");
        if (!model || !substeps) throw new Error("Physics controls are missing from the production page.");
        model.value = "eih1pn";
        model.dispatchEvent(new Event("change", { bubbles: true }));
        substeps.value = "16";
        substeps.dispatchEvent(new Event("change", { bubbles: true }));
      });
      const switchedState = await page.evaluate(() => {
        const snapshot = window.GravitySimulator.snapshot();
        return {
          backend: window.GravitySimulator.executionBackend(),
          time: snapshot.elapsedSimulationTime,
          model: snapshot.physicsModel,
          method: snapshot.integrationMethod,
          substeps: snapshot.integrationSubsteps,
          iterations: snapshot.fixedPointIterations,
          bodies: snapshot.bodies.map(body => [
            body.name, body.x, body.y, body.z, body.vx, body.vy, body.vz
          ])
        };
      });
      assert.equal(switchedState.backend, "javascript-main");
      assert.equal(switchedState.model, "eih1pn");
      assert.equal(switchedState.method, "eihKDK");
      assert.equal(switchedState.substeps, 16);
      assert.equal(switchedState.iterations, 2);
      assert.equal(switchedState.time, pausedState.time,
        mode + ": changing physics settings must not advance or reset simulation time.");
      assert.deepEqual(switchedState.bodies, pausedState.bodies,
        mode + ": changing physics settings must preserve the current body state.");

      await page.evaluate(() => document.querySelector("#play").click());
      await page.waitForFunction(previousTime =>
        window.GravitySimulator.executionBackend() === "javascript-main" &&
        window.GravitySimulator.snapshot().elapsedSimulationTime > previousTime,
      pausedState.time, { timeout: 30000 });

      const afterEih = await page.evaluate(() => {
        const snapshot = window.GravitySimulator.snapshot();
        return {
          backend: window.GravitySimulator.executionBackend(),
          model: snapshot.physicsModel,
          substeps: snapshot.integrationSubsteps,
          iterations: snapshot.fixedPointIterations,
          time: snapshot.elapsedSimulationTime,
          finite: snapshot.bodies.every(body =>
            [body.x, body.y, body.z, body.vx, body.vy, body.vz,
              body.ax, body.ay, body.az].every(Number.isFinite))
        };
      });
      assert.equal(afterEih.backend, "javascript-main");
      assert.equal(afterEih.model, "eih1pn");
      assert.equal(afterEih.substeps, 16);
      assert.equal(afterEih.iterations, 2);
      assert(afterEih.time > pausedState.time,
        mode + ": EIH did not continue under the JavaScript fallback.");
      assert.equal(afterEih.finite, true,
        mode + ": EIH JavaScript fallback produced a non-finite body state.");

      console.log("JavaScript fallback browser check passed:", JSON.stringify({
        mode,
        backend: afterEih.backend,
        model: afterEih.model,
        substeps: afterEih.substeps,
        bodyCount: afterFallback.bodyCount,
        simulationContinued: true
      }));
    } finally {
      await page.close();
    }
  }

  try {
    await runScenario("startup");
    await runScenario("wasm-init");
    await runWatchdogScenario(browser, pageErrors);
    assert.deepEqual(pageErrors, [], "Fallback browser test raised a page JavaScript error.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error("JAVASCRIPT FALLBACK BROWSER TEST FAILED");
  console.error(error.stack || error);
  process.exitCode = 1;
});
