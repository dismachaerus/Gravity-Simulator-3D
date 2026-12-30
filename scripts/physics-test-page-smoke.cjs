const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  let mainFrameNavigations = 0;
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame()) mainFrameNavigations++;
  });

  await page.addInitScript(() => {
    const key = "__gravityCOIHistory:" + location.pathname;
    let history = [];
    try {
      history = JSON.parse(sessionStorage.getItem(key) || "[]");
      if (!Array.isArray(history)) history = [];
    } catch {}
    history.push(!!window.crossOriginIsolated);
    try { sessionStorage.setItem(key, JSON.stringify(history)); } catch {}
  });
  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", request => failedRequests.push({
    url: request.url(),
    error: request.failure()?.errorText || "request failed",
    resourceType: request.resourceType(),
    isNavigationRequest: request.isNavigationRequest()
  }));

  try {
    const target = new URL("physics-test.html", BASE_URL).toString();
    const response = await page.goto(target, { waitUntil: "domcontentloaded" });
    assert(response && response.ok(), "Physics test page did not return HTTP success.");

    // The test page installs the COI service worker and reloads once. Do not
    // inspect simulator state from the first, non-isolated document.
    await page.waitForFunction(() => window.crossOriginIsolated === true, null, { timeout: 20000 });
    await page.waitForFunction(() => {
      const snapshot = window.GravitySimulator && window.GravitySimulator.snapshot();
      return snapshot && snapshot.presetName === "Solar System (24 Dec 2026)" &&
        snapshot.bodies.length === 64 && document.querySelector("#physicsModel")?.value === "newtonian";
    }, null, { timeout: 20000 });

    const startup = await page.evaluate(() => ({
      presetName: window.GravitySimulator.snapshot().presetName,
      physicsModel: window.GravitySimulator.snapshot().physicsModel,
      integrationMethod: window.GravitySimulator.snapshot().integrationMethod,
      integrationSubsteps: window.GravitySimulator.snapshot().integrationSubsteps,
      fixedPointIterations: window.GravitySimulator.snapshot().fixedPointIterations,
      bodyCount: window.GravitySimulator.snapshot().bodies.length,
      zonalHarmonics: window.GravitySimulator.snapshot().zonalHarmonics,
      zonalBodyCount: window.GravitySimulator.snapshot().bodies.filter(b => b.zonalGravity).length,
      playLabel: document.querySelector("#play").textContent.trim()
    }));
    assert.equal(startup.presetName, "Solar System (24 Dec 2026)");
    assert.equal(startup.physicsModel, "newtonian");
    assert.equal(startup.integrationMethod, "leapfrogKDK");
    assert.equal(startup.integrationSubsteps, 64, "Newtonian must use 64 KDK substeps.");
    assert.equal(startup.fixedPointIterations, 0);
    assert.equal(startup.bodyCount, 64);
    assert.equal(startup.zonalHarmonics, true, "The Solar System preset should enable planetary zonal gravity by default.");
    assert.equal(startup.zonalBodyCount, 8, "All eight planets should carry rotational-gravity metadata.");
    const zonalControlState = await page.locator("#zonalHarmonicsControl").evaluate(element => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const preset = window.GravitySimulatorPresets &&
        window.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
      return {
        hidden: element.hidden,
        inlineDisplay: element.style.display,
        computedDisplay: style.display,
        visibility: style.visibility,
        width: rect.width,
        height: rect.height,
        physicsModel: window.GravitySimulator.snapshot().physicsModel,
        emptySpace: window.GravitySimulator.snapshot().emptySpace,
        presetName: window.GravitySimulator.currentPresetName(),
        zonalAvailable: preset && preset.settings.physics.zonalHarmonicsAvailable,
        selectedZonal: window.GravitySimulator.snapshot().zonalHarmonics
      };
    });
    assert(await page.locator("#zonalHarmonicsControl").isVisible(),
      "The Solar System Newtonian zonal-gravity checkbox should be visible: " +
      JSON.stringify(zonalControlState));
    assert(await page.locator("#zonalHarmonics").isChecked(),
      "The Solar System zonal-gravity checkbox should start checked.");
    const physicsModelTopGap = await page.locator('label[for="physicsModel"]').evaluate(label =>
      getComputedStyle(label.previousElementSibling).marginBottom);
    assert.equal(physicsModelTopGap, "9px",
      "There should be exactly 9px between the Pause/Step/Reset/Theme row and the Physics model label.");
    const physicsModelGap = await page.locator('label[for="physicsModel"]').evaluate(label =>
      getComputedStyle(label).marginBottom);
    assert.equal(physicsModelGap, "6px",
      "The Physics model label should have exactly 6px of space before its dropdown.");
    const zeroMomentumGap = await page.locator("#physicsModelHint").evaluate(hint => {
      const buttonRow = hint.nextElementSibling;
      return Math.round(buttonRow.getBoundingClientRect().top - hint.getBoundingClientRect().bottom);
    });
    assert.equal(zeroMomentumGap, 8,
      "The Set total momentum to zero row should have exactly 8px of space after the physics hint.");
    assert.equal(startup.playLabel, "Pause",
      "The original default preset should retain the simulator's auto-play behaviour.");

    await page.locator("#play").click();
    const initial = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        presetName: snapshot.presetName,
        physicsModel: snapshot.physicsModel,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        bodyCount: snapshot.bodies.length,
        bodies: snapshot.bodies.map(b => [b.name,b.m,b.x,b.y,b.z,b.vx,b.vy,b.vz]),
        trails: snapshot.bodies.map(b => b.tr.length),
        playLabel: document.querySelector("#play").textContent.trim()
      };
    });
    assert(Number.isFinite(initial.elapsedSimulationTime) && initial.elapsedSimulationTime >= 0,
      "The original preset should have a valid simulation time.");
    assert.equal(initial.playLabel, "Play", "The test pauses the simulation before comparing model switches.");

    const zonalDisabledState = await page.evaluate(() => {
      document.querySelector("#zonalHarmonics").checked = false;
      document.querySelector("#zonalHarmonics").dispatchEvent(new Event("change", { bubbles: true }));
      const snapshot = window.GravitySimulator.snapshot();
      return {
        zonalHarmonics: snapshot.zonalHarmonics,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        bodies: snapshot.bodies.map(b => [b.name,b.m,b.x,b.y,b.z,b.vx,b.vy,b.vz]),
        trails: snapshot.bodies.map(b => b.tr.length)
      };
    });
    assert.equal(zonalDisabledState.zonalHarmonics, false, "Unchecking the option must disable the Newtonian zonal correction.");
    assert.equal(zonalDisabledState.elapsedSimulationTime, initial.elapsedSimulationTime);
    assert.deepEqual(zonalDisabledState.bodies, initial.bodies,
      "Turning off zonal gravity must not reload or move the bodies.");
    assert.deepEqual(zonalDisabledState.trails, initial.trails,
      "Turning off zonal gravity must not clear trajectory history.");
    await page.locator("#zonalHarmonics").check();
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().zonalHarmonics), true,
      "The Solar System zonal correction should be re-enableable.");

    await page.locator("#physicsModel").selectOption("eih1pn");
    assert.equal(await page.locator("#zonalHarmonicsControl").isVisible(), false,
      "The Newtonian zonal-gravity control should be hidden in EIH mode.");
    const switched = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        physicsModel: snapshot.physicsModel,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        bodies: snapshot.bodies.map(b => [b.name,b.m,b.x,b.y,b.z,b.vx,b.vy,b.vz]),
        trails: snapshot.bodies.map(b => b.tr.length)
      };
    });
    assert.equal(switched.physicsModel, "eih1pn");
    const eihConfiguration = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {method:snapshot.integrationMethod,substeps:snapshot.integrationSubsteps,iterations:snapshot.fixedPointIterations};
    });
    assert.deepEqual(eihConfiguration, {method:"eihKDK",substeps:64,iterations:2},
      "Production EIH must use implicit KDK with 64 substeps and two fixed-point iterations by default.");
    assert.equal(switched.elapsedSimulationTime, initial.elapsedSimulationTime,
      "Changing engines must not reset or advance time.");
    assert.deepEqual(switched.bodies, initial.bodies,
      "Changing engines must not reload or move bodies.");
    assert.deepEqual(switched.trails, initial.trails,
      "Changing engines must not clear trajectory history.");

    await page.locator("#step").click();
    const stepped = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        physicsModel: snapshot.physicsModel,
        integrationMethod: snapshot.integrationMethod,
        integrationSubsteps: snapshot.integrationSubsteps,
        fixedPointIterations: snapshot.fixedPointIterations,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        bodies: snapshot.bodies.map(b => ({
          x:b.x,y:b.y,z:b.z,vx:b.vx,vy:b.vy,vz:b.vz,ax:b.ax,ay:b.ay,az:b.az
        }))
      };
    });
    assert.equal(stepped.physicsModel, "eih1pn");
    assert.equal(stepped.integrationMethod, "eihKDK");
    assert.equal(stepped.integrationSubsteps, 64);
    assert.equal(stepped.fixedPointIterations, 2);
    assert(stepped.elapsedSimulationTime > 0, "EIH Step did not advance simulation time.");
    for (const body of stepped.bodies) {
      for (const value of Object.values(body)) assert(Number.isFinite(value), "EIH produced a non-finite body state.");
    }
    assert.equal((await page.locator("#play").textContent()).trim(), "Play",
      "Step should leave the simulation paused.");

    const reset = await page.evaluate(() => {
      document.querySelector("#reset").click();
      const snapshot = window.GravitySimulator.snapshot();
      return {
        physicsModel: snapshot.physicsModel,
        integrationMethod: snapshot.integrationMethod,
        integrationSubsteps: snapshot.integrationSubsteps,
        fixedPointIterations: snapshot.fixedPointIterations,
        zonalHarmonics: snapshot.zonalHarmonics,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        presetName: snapshot.presetName,
        bodyCount: snapshot.bodies.length
      };
    });
    assert.equal(reset.physicsModel, "eih1pn", "Reset must retain the selected engine.");
    assert.equal(reset.integrationMethod, "eihKDK");
    assert.equal(reset.integrationSubsteps, 64);
    assert.equal(reset.zonalHarmonics, true, "Reset must retain the selected Newtonian zonal-gravity selection.");
    assert.equal(reset.elapsedSimulationTime, 0, "Reset must restore the preset's initial time.");
    assert.equal(reset.presetName, "Solar System (24 Dec 2026)");
    assert.equal(reset.bodyCount, 64);
    assert.equal((await page.locator("#play").textContent()).trim(), "Pause",
      "Reset should retain the simulator's existing auto-play behaviour.");

    assert.deepEqual(pageErrors, [], "Physics test page raised a browser JavaScript error.");
    assert.deepEqual(consoleErrors, [], "Physics test page logged a browser console error.");
    const isolationState = await page.evaluate(() => {
      const key = "__gravityCOIHistory:" + location.pathname;
      let history = [];
      try { history = JSON.parse(sessionStorage.getItem(key) || "[]"); } catch {}
      const falseToTrue = Array.isArray(history) &&
        history.some((value, index) => index > 0 && history[index - 1] === false && value === true);
      return { crossOriginIsolated: window.crossOriginIsolated === true, falseToTrue, history };
    });
    const verifiedIsolationReload = mainFrameNavigations === 2 &&
      isolationState.falseToTrue && isolationState.crossOriginIsolated;
    const expectedStartupResources = new Set([
      "/physics/merge-overlap.js",
      "/wasm/physics-worker.js",
      "/wasm/bridge.js",
      "/wasm/dist/gravity-core.js",
      "/wasm/dist/gravity-core.wasm",
      "/wasm/dist-simd/gravity-core.js",
      "/wasm/dist-simd/gravity-core.wasm"
    ]);
    const expectedIsolationReloadCancellations = failedRequests.filter(request => {
      let pathname = "";
      try { pathname = new URL(request.url).pathname; } catch {}
      // GitHub Pages' first COI service-worker takeover reload can abort
      // simulator Worker startup imports. Ignore only these exact startup
      // resources, and only after the false -> true isolation reload is proven.
      return request.error === "net::ERR_ABORTED" &&
        request.isNavigationRequest === false &&
        verifiedIsolationReload &&
        expectedStartupResources.has(pathname);
    });
    const unexpectedFailedRequests = failedRequests.filter(request =>
      !expectedIsolationReloadCancellations.includes(request)
    );
    assert.deepEqual(unexpectedFailedRequests, [],
      "Physics test page had unexpected failed resource requests.");
    if (expectedIsolationReloadCancellations.length) {
      console.log("Ignored expected startup-resource cancellation during verified COI reload:",
        JSON.stringify({ requests: expectedIsolationReloadCancellations, mainFrameNavigations,
          isolationHistory: isolationState.history }));
    }
    console.log("Physics test page browser checks: all passed", JSON.stringify({
      preset: initial.presetName, bodyCount: initial.bodyCount,
      modelSwitchPreservedState: true, eihStepFinite: true, resetRetainedModel: true
    }));
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error("PHYSICS TEST PAGE FAILED");
  console.error(error);
  process.exitCode = 1;
});
