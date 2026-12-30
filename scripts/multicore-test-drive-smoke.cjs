"use strict";
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";

(async function main() {
  const browser = await chromium.launch({ headless:true });
  const context = await browser.newContext({ viewport:{ width:1440, height:900 } });
  const page = await context.newPage();
  const threadedRequests = [], workerErrors = [], pageErrors = [], consoleErrors = [], warnings = [];
  context.on("request", request => {
    if (request.url().includes("/wasm/dist-mt/gravity-core.")) threadedRequests.push(request.url());
  });
  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
    if (message.type() === "warning") warnings.push(message.text());
  });
  page.on("worker", worker => worker.on("console", message => {
    if (message.type() === "error") workerErrors.push(message.text());
    if (message.type() === "warning") warnings.push(message.text());
  }));
  await page.addInitScript(() => {
    window.__GRAVITY_MULTICORE_DEBUG = true;
    try { Object.defineProperty(navigator, "hardwareConcurrency", { configurable:true, get:() => 1 }); } catch (_) {}
  });

  async function waitForThreadedRequests(minimum) {
    const deadline = Date.now() + 30000;
    while (threadedRequests.length < minimum && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve,25));
    }
    assert(threadedRequests.length >= minimum,
      "The reconfigured Worker did not load the threaded Wasm assets.");
  }

  async function waitForThreadDiagnostics(expectedRequested, expectedActive) {
    const active = expectedActive == null ? expectedRequested : expectedActive;
    await page.waitForFunction(({requested,used}) => {
      const stepper = window.GravityStepper;
      const diagnostics = stepper && stepper.stats && stepper.stats().threadDiagnostics;
      return diagnostics && diagnostics.requestedThreads === requested &&
        diagnostics.configuredThreads === requested && diagnostics.activeThreads === used &&
        (used === 1 || diagnostics.parallelDispatches > 0);
    }, {requested:expectedRequested,used:active}, {timeout:30000});
    return page.evaluate(() => window.GravityStepper.stats().threadDiagnostics);
  }

  async function setSpeed(value) {
    await page.locator("#speed").evaluate((el,next) => {
      el.value = String(next);
      el.dispatchEvent(new Event("input",{bubbles:true}));
    }, value);
  }

  async function measureSpeed(value) {
    const play=page.locator("#play");
    const wasRunning=(await play.textContent()).trim()==="Pause";
    if(wasRunning)await play.click();
    await page.waitForFunction(()=>{
      const stats=window.GravityStepper.stats();
      return stats.queuedSteps===0&&stats.pendingSteps===0;
    },null,{timeout:120000});
    await setSpeed(value);
    if(wasRunning)await play.click();
    const before = await page.evaluate(() => ({
      wall:performance.now(),
      elapsed:window.GravitySimulator.snapshot().elapsedSimulationTime,
      stats:window.GravityStepper.stats()
    }));
    await page.waitForTimeout(1200);
    const after = await page.evaluate(() => ({
      wall:performance.now(),
      elapsed:window.GravitySimulator.snapshot().elapsedSimulationTime,
      stats:window.GravityStepper.stats(),
      actualText:document.querySelector("#speedActual").textContent
    }));
    const actualMatch=after.actualText.match(/Actual:\s*([0-9.]+)×/);
    const realSeconds=(after.wall-before.wall)/1000;
    const requested=after.stats.requestedSteps-before.stats.requestedSteps;
    const completed=after.stats.completedSteps-before.stats.completedSteps;
    return {
      setting:value,
      requested:requested,
      completed:completed,
      dropped:after.stats.droppedSteps-before.stats.droppedSteps,
      cancelled:after.stats.cancelledSteps-before.stats.cancelledSteps,
      queuedBefore:before.stats.queuedSteps+before.stats.pendingSteps,
      queuedAfter:after.stats.queuedSteps+after.stats.pendingSteps,
      maxQueued:after.stats.maxQueuedSteps,
      actualMultiplier:completed/realSeconds/60,
      displayedMultiplier:actualMatch?Number(actualMatch[1]):null,
      realSeconds:realSeconds,
      elapsedSimulationTime:after.elapsed-before.elapsed
    };
  }

  async function waitForAdvance(model) {
    await page.locator("#physicsModel").selectOption(model);
    const before = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    const play = page.locator("#play");
    if ((await play.textContent()).trim() === "Play") await play.click();
    await page.waitForFunction(t => window.GravitySimulator.snapshot().elapsedSimulationTime > t,
      before, { timeout:30000 });
    const after = await page.evaluate(() => {
      const s = window.GravitySimulator.snapshot();
      return {
        model:s.physicsModel, bodies:s.bodies.length,
        finite:s.bodies.every(b => ["x","y","z","vx","vy","vz","ax","ay","az"].every(k => Number.isFinite(b[k]))),
        substeps:Number(document.querySelector("#wasmSubsteps").value),
        iterations:s.fixedPointIterations, time:s.elapsedSimulationTime
      };
    });
    return after;
  }

  try {
    const response = await page.goto(new URL("wasm/test-drive.html",BASE_URL).toString(),
      { waitUntil:"domcontentloaded", timeout:60000 });
    assert(response && response.ok(),"Dedicated test-drive page did not load.");
    /* Isolation may come from server headers or the service-worker fallback. */
    await page.waitForFunction(() => window.crossOriginIsolated === true, null, { timeout:60000 });
    await page.waitForFunction(() => window.GravitySimulator &&
      window.GravitySimulator.snapshot().bodies.length === 64 &&
      document.querySelector("#cpuThreads") && !document.querySelector("#cpuThreads").disabled &&
      document.querySelector("#wasmBackendStatus").textContent.includes("ready") &&
      window.GravityStepper && window.GravityStepper.active(), null, { timeout:60000 });

    const startup = await page.evaluate(() => ({
      hardwareConcurrency:navigator.hardwareConcurrency,
      threadOptions:Array.from(document.querySelector("#cpuThreads").options).map(o=>o.value),
      backend:document.querySelector("#numericalBackend").value,
      isolated:window.crossOriginIsolated,
      hasSharedArrayBuffer:typeof SharedArrayBuffer !== "undefined",
      automaticThreads:window.GravityCpu.threads("newtonian",64),
      bodies:window.GravitySimulator.snapshot().bodies.length
    }));
    assert.equal(startup.hardwareConcurrency,1);
    assert.deepEqual(startup.threadOptions,["auto","1","2","4","8","16"]);
    assert.equal(startup.backend,"wasm");
    assert.equal(startup.isolated,true);
    assert.equal(startup.hasSharedArrayBuffer,true);
    assert.equal(startup.bodies,64);

    const play = page.locator("#play");
    assert.equal(startup.automaticThreads,1);
    await page.locator("#follow").selectOption("com");

    // First run in Automatic mode. With the test browser reporting one core,
    // this initializes the single-threaded module before a live core change.
    const newtonianAuto = await waitForAdvance("newtonian");
    assert.equal(newtonianAuto.model,"newtonian");
    assert.equal(newtonianAuto.bodies,64);
    assert.equal(newtonianAuto.finite,true);
    assert.equal(newtonianAuto.substeps,64);
    assert.equal(threadedRequests.length,0,
      "Automatic one-thread mode should not initialize the pthread build.");

    // Change cores without pausing. The completed old-pool step must be
    // applied, then a fresh Worker must initialize the requested pool.
    const beforeTwo = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    await page.locator("#cpuThreads").selectOption("2");
    assert.equal(await page.evaluate(() => window.GravityCpu.threads("newtonian",64)),2);
    assert.equal((await play.textContent()).trim(),"Pause",
      "Changing CPU threads must not pause the simulation.");
    await waitForThreadedRequests(2);
    await page.waitForFunction(t => window.GravitySimulator.snapshot().elapsedSimulationTime > t,
      beforeTwo,{timeout:30000});
    const timeAfterTwo = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    const diagnosticsTwo = await waitForThreadDiagnostics(2,1);
    assert.equal(diagnosticsTwo.parallelDispatches,0,
      "64-body Newtonian should use the faster serial path below the measured threshold.");

    // Increase the pool again while the simulation is live. This catches
    // pools that were sized only for the first manual choice.
    const beforeFour = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    const requestsBeforeFour = threadedRequests.length;
    await page.locator("#cpuThreads").selectOption("4");
    assert.equal(await page.evaluate(() => window.GravityCpu.threads("newtonian",64)),4);
    await waitForThreadedRequests(requestsBeforeFour + 2);
    await page.waitForFunction(t => window.GravitySimulator.snapshot().elapsedSimulationTime > t,
      beforeFour,{timeout:30000});
    const timeAfterFour = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    const diagnosticsFour = await waitForThreadDiagnostics(4,1);
    assert.equal(diagnosticsFour.parallelDispatches,0,
      "64-body Newtonian should stay serial when a larger pool is configured.");
    assert(timeAfterFour > timeAfterTwo,"Simulation time did not advance after the four-thread switch.");
    assert.equal((await play.textContent()).trim(),"Pause",
      "Changing from two to four threads must leave the simulation running.");

    // Change the camera while the worker remains active; physics must continue
    // without putting the camera's COM/follow target into the worker request.
    const beforeCamera = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    await page.locator("#camYaw").evaluate(el => {
      el.value = "41";
      el.dispatchEvent(new Event("input",{bubbles:true}));
    });
    assert.equal((await page.locator("#yawVal").textContent()).trim(),"41°");
    await page.waitForFunction(t => window.GravitySimulator.snapshot().elapsedSimulationTime > t,
      beforeCamera,{timeout:30000});

    // Match the Solar System's current 4-substep outer-step workload.
    await page.locator("#wasmSubsteps").selectOption("4");
    const speedOne = await measureSpeed(1);
    const speedEight = await measureSpeed(8);
    const speedSixty = await measureSpeed(60);
    console.log("Clean-start speed samples: "+JSON.stringify({speedOne,speedEight,speedSixty}));
    await page.waitForFunction(()=>document.querySelector("#speedActual") &&
      document.querySelector("#speedActual").textContent.indexOf("Actual:")===0);
    assert(speedEight.requested > speedOne.requested*4,
      "The 8x speed setting did not increase submitted physics steps.");
    assert(speedSixty.requested > speedEight.requested*4,
      "The 60x speed setting did not increase submitted physics steps.");
    assert(speedEight.completed > speedOne.completed*1.5,
      "The 8x speed setting did not materially increase completed simulation steps.");
    assert(speedSixty.completed >= speedEight.completed,
      "The 60x speed setting completed fewer steps than 8x.");
    for(const result of [speedOne,speedEight,speedSixty]){
      assert(Number.isFinite(result.actualMultiplier)&&result.actualMultiplier>0,
        "The live speed readout did not report measured completed throughput.");
    }
    // Camera input must remain live while a high-speed physics backlog is being processed.
    await page.locator("#camYaw").evaluate(el => {
      el.value = "53";
      el.dispatchEvent(new Event("input",{bubbles:true}));
    });
    assert.equal((await page.locator("#yawVal").textContent()).trim(),"53°",
      "Camera controls were blocked by high-speed Worker batches.");
    for (const result of [speedOne,speedEight,speedSixty]) {
      assert.equal(result.dropped,0,"The worker silently discarded requested simulation steps.");
      assert.equal(result.requested,
        result.completed+result.cancelled+result.queuedAfter-result.queuedBefore,
        "Requested work must be completed, explicitly cancelled, or remain queued.");
    }
    assert(speedSixty.requested > speedEight.requested*4,
      "The 60x setting must submit substantially more work than 8x.");
    await setSpeed(8);
    if ((await play.textContent()).trim() === "Pause") await play.click();
    await page.waitForFunction(() => {
      const stats=window.GravityStepper.stats();
      return stats.queuedSteps===0 && stats.pendingSteps===0;
    },null,{timeout:120000});
    assert.equal((await page.evaluate(()=>window.GravityStepper.stats().droppedSteps)),0);
    await page.locator("#follow").selectOption("none");

    const eih = await waitForAdvance("eih1pn");
    assert.equal(eih.model,"eih1pn");
    assert.equal(eih.bodies,64);
    assert.equal(eih.finite,true);
    assert.equal(eih.substeps,4,
      "EIH must follow the same four-substep setting used for the clean Solar System speed test.");
    assert.equal(eih.iterations,2);
    const eihDiagnostics = await waitForThreadDiagnostics(4,1);
    assert.equal(eihDiagnostics.parallelDispatches,0,
      "64-body EIH should stay serial below the measured crossover.");

    if ((await play.textContent()).trim() === "Pause") await play.click();
    assert(threadedRequests.some(url=>url.endsWith("gravity-core.js")));
    assert(threadedRequests.some(url=>url.endsWith("gravity-core.wasm")));
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(consoleErrors,[]);
    assert.deepEqual(workerErrors,[]);
    assert.deepEqual(warnings,[]);
    console.log(JSON.stringify({startup,newtonianAuto,threadSwitches:{twoThreadsElapsed:timeAfterTwo,fourThreadsElapsed:timeAfterFour,diagnosticsTwo,diagnosticsFour},speedTests:{speedOne,speedEight,speedSixty},eih,eihDiagnostics,threadedRequests,pageErrors,consoleErrors,workerErrors,warnings},null,2));
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
