"use strict";
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";

(async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const threadedRequests = [], pageErrors = [], consoleErrors = [], workerWarnings = [], workerErrors = [], workerLogs = [], workerUrls = [], failedRequests = [];

  context.on("request", request => {
    if (request.url().includes("/wasm/dist-mt/gravity-core.")) threadedRequests.push(request.url());
  });
  page.on("requestfailed", request => failedRequests.push({ url:request.url(), failure:request.failure() }));
  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
    if (message.type() === "warning") workerWarnings.push("page: " + message.text());
  });
  page.on("worker", worker => {
    workerUrls.push(worker.url());
    worker.on("console", message => {
      workerLogs.push(worker.url() + ": " + message.text());
      if (message.type() === "error") workerErrors.push(message.text());
      if (message.type() === "warning") workerWarnings.push(worker.url() + ": " + message.text());
    });
  });
  await page.addInitScript(() => {
    window.__GRAVITY_MULTICORE_DEBUG = true;
    try { Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, get: () => 1 }); } catch (_) {}
  });

  async function waitForThreadedRequests(minimum) {
    const deadline = Date.now() + 30000;
    while (threadedRequests.length < minimum && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve,25));
    }
    assert(threadedRequests.length >= minimum,
      "Changing CPU threads did not initialize the threaded Wasm module.");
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

  async function stepModel(model) {
    await page.locator("#physicsModel").selectOption(model);
    const before = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    await page.evaluate(value => { window.__multicoreBefore = value; }, before);
    const play = page.locator("#play");
    if ((await play.textContent()).trim() === "Play") await play.click();
    try {
      await page.waitForFunction(t => window.GravitySimulator.snapshot().elapsedSimulationTime > t, before, { timeout: 20000 });
    } catch (error) {
      const diagnostic = await page.evaluate(() => ({
        elapsedSimulationTime:window.GravitySimulator.snapshot().elapsedSimulationTime,
        before:window.__multicoreBefore,
        running:window.GravitySimulator.isRunning(),
        backend:window.GravitySimulator.executionBackend(),
        workerActive:window.GravityStepper ? window.GravityStepper.active() : false,
        queuedSteps:window.GravityStepper ? window.GravityStepper.queuedSteps() : null,
        cpuChoice:document.querySelector("#cpuThreads")?.value,
        requestedThreads:window.GravityCpu?.threads(
          window.GravitySimulator.snapshot().physicsModel,
          window.GravitySimulator.snapshot().bodies.length
        ),
        isolated:window.crossOriginIsolated
      }));
      console.error("Multicore worker diagnostic:", JSON.stringify({
        diagnostic, workerUrls, workerLogs, workerErrors, workerWarnings, consoleErrors,
        pageErrors, failedRequests, threadedRequests
      }, null, 2));
      throw error;
    }
    if ((await play.textContent()).trim() === "Pause") await play.click();
    await page.locator("#camYaw").evaluate(el => {
      el.value = "37";
      el.dispatchEvent(new Event("input", { bubbles:true }));
    });
    assert.equal((await page.locator("#yawVal").textContent()).trim(),"37°",
      "Camera controls must remain responsive while the physics Worker runs.");
    await page.locator("#follow").selectOption("none");
    return page.evaluate(() => {
      const s = window.GravitySimulator.snapshot();
      return {
        model:s.physicsModel,bodyCount:s.bodies.length,
        finite:s.bodies.every(b=>["x","y","z","vx","vy","vz","ax","ay","az"].every(k=>Number.isFinite(b[k]))),
        substeps:s.integrationSubsteps,fixedPointIterations:s.fixedPointIterations,time:s.elapsedSimulationTime
      };
    });
  }

  try {
    const response=await page.goto(new URL("physics-test.html",BASE_URL).toString(),{waitUntil:"domcontentloaded",timeout:60000});
    assert(response&&response.ok(),"Physics test page did not load successfully.");
    await page.waitForFunction(()=>window.crossOriginIsolated===true,null,{timeout:60000});
    await page.waitForFunction(()=>{
      const select=document.querySelector("#cpuThreads"),sim=window.GravitySimulator;
      return select&&!select.disabled&&sim&&sim.executionBackend()==="wasm-worker"&&sim.snapshot().bodies.length===64;
    },null,{timeout:45000});

    const startup=await page.evaluate(()=>({
      crossOriginIsolated:window.crossOriginIsolated,
      hasSharedArrayBuffer:typeof SharedArrayBuffer!=="undefined",
      threadOptions:Array.from(document.querySelector("#cpuThreads").options).map(o=>o.value),
      backend:window.GravitySimulator.executionBackend(),
      bodyCount:window.GravitySimulator.snapshot().bodies.length,
      hardwareConcurrency:navigator.hardwareConcurrency,
      automaticThreads:window.GravityCpu.threads("newtonian",64)
    }));
    assert.equal(startup.crossOriginIsolated,true,"Service worker did not establish cross-origin isolation.");
    assert.equal(startup.hasSharedArrayBuffer,true,"SharedArrayBuffer is unavailable after isolation.");
    assert.equal(startup.hardwareConcurrency,1,"Test must simulate a browser reporting one hardware thread.");
    assert.deepEqual(startup.threadOptions,["auto","1","2","4","8","16"],
      "Manual thread choices must remain available when hardwareConcurrency reports one.");
    assert.equal(startup.automaticThreads,1,"Automatic mode should respect the one-thread hardware report.");
    assert.equal(startup.backend,"wasm-worker","Test page is not using the C++/Wasm physics Worker.");

    const play=page.locator("#play");
    const beforeAutomatic=await page.evaluate(()=>window.GravitySimulator.snapshot().elapsedSimulationTime);
    await page.waitForFunction(t=>window.GravitySimulator.snapshot().elapsedSimulationTime>t,
      beforeAutomatic,{timeout:30000});
    assert.equal(threadedRequests.length,0,
      "Automatic one-thread mode should not initialize the pthread build.");

    // Select two cores while the production simulation is actively running.
    const beforeTwo=await page.evaluate(()=>window.GravitySimulator.snapshot().elapsedSimulationTime);
    await page.locator("#cpuThreads").selectOption("2");
    assert.equal(await page.locator("#cpuThreads").inputValue(),"2");
    assert.equal(await page.evaluate(() => window.GravityCpu.threads("newtonian",64)),2,
      "A manual two-thread override must not be clamped to hardwareConcurrency=1.");
    assert.equal((await play.textContent()).trim(),"Pause",
      "Changing CPU threads must not pause the production simulation.");
    await waitForThreadedRequests(2);
    await page.waitForFunction(t=>window.GravitySimulator.snapshot().elapsedSimulationTime>t,
      beforeTwo,{timeout:30000});
    const diagnosticsTwo=await waitForThreadDiagnostics(2,1);
    assert.equal(diagnosticsTwo.parallelDispatches,0,
      "The 64-body Solar System should use the measured faster serial force path.");
    await page.locator("#follow").selectOption("com");

    const newtonian=await stepModel("newtonian");
    assert.equal(newtonian.model,"newtonian");
    assert.equal(newtonian.bodyCount,64);
    assert.equal(newtonian.finite,true);
    const configuredSubsteps=await page.evaluate(()=>{
      const preset=Object.values(window.GravitySimulatorPresets).find(p=>p&&p.id==="solar-system");
      const value=Number(preset&&preset.settings&&preset.settings.integration&&preset.settings.integration.substeps);
      return Number.isInteger(value)&&value>0?value:64;
    });
    assert.equal(newtonian.substeps,configuredSubsteps,
      "Newtonian must use the Solar System preset's configured KDK substeps.");

    const eih=await stepModel("eih1pn");
    assert.equal(eih.model,"eih1pn");
    assert.equal(eih.bodyCount,64);
    assert.equal(eih.finite,true);
    assert.equal(eih.substeps,configuredSubsteps,
      "EIH must use the same preset-defined KDK substep count as Newtonian.");
    assert.equal(eih.fixedPointIterations,2,"EIH must retain exactly two final-kick Picard iterations.");
    const diagnosticsEih=await waitForThreadDiagnostics(2,1);
    assert.equal(diagnosticsEih.parallelDispatches,0,
      "The 64-body Solar System EIH path should avoid small-system thread dispatch.");

    await page.evaluate(() => window.GravitySimulator.loadPreset("Disc of 200 bodies"));
    await page.waitForFunction(() => window.GravitySimulator.snapshot().bodies.length === 201,
      null,{timeout:30000});
    const discNewtonian=await stepModel("newtonian");
    assert(discNewtonian.bodyCount>=128,
      "Collision merging reduced the disc below the parallel threshold.");
    assert.equal(discNewtonian.finite,true);
    const discDiagnosticsTwo=await waitForThreadDiagnostics(2,2);
    assert(discDiagnosticsTwo.parallelDispatches>0);
    await page.locator("#cpuThreads").selectOption("4");
    const discEih=await stepModel("eih1pn");
    assert(discEih.bodyCount>=128,
      "Collision merging reduced the EIH disc below the parallel threshold.");
    assert.equal(discEih.finite,true);
    assert.equal(discEih.fixedPointIterations,2);
    const discDiagnosticsFour=await waitForThreadDiagnostics(4,4);
    assert(discDiagnosticsFour.parallelDispatches>0);

    assert.deepEqual(pageErrors,[],"Browser page errors occurred.");
    assert.deepEqual(consoleErrors,[],"Browser console errors occurred.");
    assert.deepEqual(workerErrors,[],"Physics worker console errors occurred.");
    assert.deepEqual(workerWarnings,[],"Browser reported warnings.");

    console.log(JSON.stringify({startup,newtonian,diagnosticsTwo,eih,diagnosticsEih,discNewtonian,discDiagnosticsTwo,discEih,discDiagnosticsFour,threadedRequests,workerUrls,workerLogs,pageErrors,consoleErrors,workerErrors,workerWarnings,failedRequests},null,2));
  } finally { await context.close(); await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
