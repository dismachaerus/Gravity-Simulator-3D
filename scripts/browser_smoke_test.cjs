const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";
const EXPECTED_PRESETS = [
  ["Solar System (24 Dec 2026)", 64],
  ["Sun – Earth – Moon (23 Dec 2026)", 3],
  ["Star with four planets", 5],
  ["Binary star and a planet", 3],
  ["Figure-eight three-body", 3],
  ["Comet flyby", 4],
  ["Disc of 200 bodies", 201],
];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  const failedRequests = [];
  const badScriptResponses = [];
  const consoleErrors = [];
  let currentPresetUnderTest = "startup";

  await page.addInitScript(() => {
    // Record the cross-origin-isolation state across the one intentional
    // service-worker reload needed by GitHub Pages for WebAssembly threads.
    const isolationHistoryKey = "__gravitySmokeIsolationHistory";
    let isolationHistory = [];
    try {
      isolationHistory = JSON.parse(sessionStorage.getItem(isolationHistoryKey) || "[]");
      if (!Array.isArray(isolationHistory)) isolationHistory = [];
    } catch {}
    isolationHistory.push(!!window.crossOriginIsolated);
    try { sessionStorage.setItem(isolationHistoryKey, JSON.stringify(isolationHistory)); } catch {}

    const nativeArc = CanvasRenderingContext2D.prototype.arc;
    const nativeBeginPath = CanvasRenderingContext2D.prototype.beginPath;
    const nativeFill = CanvasRenderingContext2D.prototype.fill;
    const nativeStroke = CanvasRenderingContext2D.prototype.stroke;
    window.__gravityTrailStrokeStyles = [];
    CanvasRenderingContext2D.prototype.stroke = function (...args) {
      if (this.canvas && this.canvas.id === "c") {
        const styles = window.__gravityTrailStrokeStyles;
        if (styles.length < 16384) styles.push(String(this.strokeStyle));
      }
      return nativeStroke.apply(this, args);
    };
    window.__gravityBodyArcCount = 0;
    window.__gravityBodyDiscs = [];
    CanvasRenderingContext2D.prototype.beginPath = function (...args) {
      this.__gravityLastBodyArc = null;
      return nativeBeginPath.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...rest) {
      if (this.canvas && this.canvas.id === "c" && Number.isFinite(radius) && radius >= 1.7) window.__gravityBodyArcCount++;
      if (this.canvas && this.canvas.id === "c" && Number.isFinite(radius)) {
        this.__gravityLastBodyArc = { x, y, radius };
      }
      return nativeArc.call(this, x, y, radius, ...rest);
    };
    CanvasRenderingContext2D.prototype.fill = function (...args) {
      if (this.canvas && this.canvas.id === "c" && this.__gravityLastBodyArc) {
        window.__gravityBodyDiscs.push(this.__gravityLastBodyArc);
        this.__gravityLastBodyArc = null;
      }
      return nativeFill.apply(this, args);
    };
  });

  let mainFrameNavigations = 0;
  page.on("framenavigated", frame => {
    if (frame === page.mainFrame()) mainFrameNavigations++;
  });
  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("requestfailed", request => failedRequests.push({
    url: request.url(),
    error: request.failure()?.errorText || "request failed",
    resourceType: request.resourceType(),
    isNavigationRequest: request.isNavigationRequest()
  }));
  page.on("response", response => {
    if (response.url().endsWith(".js") && response.status() >= 400) {
      badScriptResponses.push({ url: response.url(), status: response.status() });
    }
  });

  try {
    const response = await page.goto(BASE_URL, { waitUntil: "networkidle", timeout: 45000 });
    assert(response && response.ok(), "Page request failed: " + (response ? response.status() : "no response"));
    await page.waitForFunction(() => {
      const hud = document.querySelector("#hud");
      return window.GravitySimulatorPresets &&
        hud && hud.textContent.includes("64 bodies");
    }, null, { timeout: 30000 });
    await page.waitForFunction(() => {
      const simulator = window.GravitySimulator;
      return simulator && simulator.executionBackend &&
        simulator.executionBackend() === "wasm-worker" &&
        simulator.snapshot().elapsedSimulationTime > 0;
    }, null, { timeout: 30000 });

    // Desktop controls start collapsed, reveal at the right edge, and remain
    // open while the pointer moves onto the simulation canvas.
    const initialDrawerState = await page.evaluate(() => ({
      collapsed: document.querySelector("#app").classList.contains("panel-collapsed"),
      tabHidden: document.querySelector("#panelToggle").hidden,
      tabWidth: document.querySelector("#panelToggle").getBoundingClientRect().width,
      arrowText: document.querySelector("#panelToggle").textContent,
      arrowSvg: !!document.querySelector("#panelToggle svg.drawer-chevron")
    }));
    assert.equal(initialDrawerState.collapsed, true, "Desktop controls must start hidden.");
    assert.equal(initialDrawerState.tabHidden, false, "Desktop arrow tab must be available.");
    assert(initialDrawerState.tabWidth <= 24, "Desktop arrow tab must remain slim.");
    assert.equal(initialDrawerState.arrowText, "‹", "Wide desktop mode must retain the original closed left chevron.");
    assert.equal(initialDrawerState.arrowSvg, false, "Wide desktop mode must not replace its original text chevron with SVG.");
    await page.mouse.move(1438, 450);
    await page.waitForFunction(() =>
      document.querySelector("#controlsPanel").getBoundingClientRect().width > 300
    );
    await page.mouse.move(700, 450);
    await page.waitForTimeout(300);
    const drawerAfterPointerLeaves = await page.evaluate(() => ({
      expanded: document.querySelector("#panelToggle").getAttribute("aria-expanded"),
      panelWidth: document.querySelector("#controlsPanel").getBoundingClientRect().width,
      arrowText: document.querySelector("#panelToggle").textContent,
      arrowSvg: !!document.querySelector("#panelToggle svg.drawer-chevron")
    }));
    assert.equal(drawerAfterPointerLeaves.expanded, "true",
      "Moving away from an open controls drawer must not close it.");
    assert(drawerAfterPointerLeaves.panelWidth > 300,
      "Controls must remain available while users work on the canvas.");
    assert.equal(drawerAfterPointerLeaves.arrowText, "›", "Wide desktop mode must retain the original open right chevron.");
    assert.equal(drawerAfterPointerLeaves.arrowSvg, false, "Wide desktop mode must continue using the original text chevron.");

    // Verify that the in-app Universe Studio guide really serves the selected-body
    // dragging instructions, not merely that the simulator canvas starts.
    await page.locator("#myPresetsToggle").click();
    const moveGuide = page.locator("#myPresetsPanel");
    await moveGuide.waitFor({ state: "visible", timeout: 10000 });
    const moveGuideText = await moveGuide.textContent();
    assert(moveGuideText.includes("Move selected body by dragging"),
      "Universe Studio guide is missing the selected-body drag option.");
    assert(moveGuideText.includes("z comes from the z box"),
      "Universe Studio guide does not explain the z-box behaviour.");
    assert(moveGuideText.includes("mass and velocity stay unchanged"),
      "Universe Studio guide does not explain which body properties are preserved.");
    await page.locator("#myPresetsClose").click();

    const startup = await page.evaluate(() => ({
      canvas: {
        width: document.querySelector("#c")?.width || 0,
        height: document.querySelector("#c")?.height || 0,
        cssWidth: document.querySelector("#c")?.getBoundingClientRect().width || 0,
        cssHeight: document.querySelector("#c")?.getBoundingClientRect().height || 0
      },
      loadedPresetNames: Object.keys(window.GravitySimulatorPresets || {}),
      manifest: window.GRAVITY_SIMULATOR_SCRIPT_FILES || [],
      executionBackend: window.GravitySimulator.executionBackend(),
      hud: document.querySelector("#hud")?.textContent || ""
    }));

    assert(startup.canvas.width > 0 && startup.canvas.height > 0, "Canvas has no drawing surface.");
    assert(startup.canvas.cssWidth > 0 && startup.canvas.cssHeight > 0, "Canvas has no visible CSS size.");
    assert.equal(startup.loadedPresetNames.length, 7, "Expected all seven presets to register.");
    assert.equal(startup.manifest.at(-1), "engine/engine.js", "Engine must load last.");
    assert.equal(startup.executionBackend, "wasm-worker", "Official production page must advance physics in the WebAssembly Worker.");

    // Stress the production scheduler at the highest speed, then verify Reset kills the
    // old in-flight batch and clears all retained work before the fresh scene advances.
    const resetRecovery = await page.evaluate(() => {
      const speed = document.querySelector("#speed");
      const originalSpeed = speed.value;
      speed.value = speed.max || originalSpeed;
      speed.dispatchEvent(new Event("input", { bubbles: true }));
      const stepper = window.GravityStepper;
      const beforeGeneration = stepper.stats().generation;
      stepper.request(1000000);
      const stressed = stepper.stats();
      document.querySelector("#reset").click();
      const afterReset = stepper.stats();
      speed.value = originalSpeed;
      speed.dispatchEvent(new Event("input", { bubbles: true }));
      return {
        outstandingBeforeReset: stressed.queuedSteps + stressed.pendingSteps,
        dropped: stressed.droppedSteps,
        beforeGeneration,
        afterGeneration: afterReset.generation,
        pendingAfterReset: afterReset.pendingSteps,
        queuedAfterReset: afterReset.queuedSteps,
        elapsedAfterReset: window.GravitySimulator.snapshot().elapsedSimulationTime,
        workerActive: stepper.active(),
        backend: window.GravitySimulator.executionBackend()
      };
    });
    assert(resetRecovery.outstandingBeforeReset >= 1000000,
      "All one million requested outer steps must remain accounted for while the Worker is saturated.");
    assert.equal(resetRecovery.dropped, 0,
      "Worker saturation must retain simulation time debt instead of dropping requested steps.");
    assert(resetRecovery.afterGeneration > resetRecovery.beforeGeneration,
      "Reset must invalidate the previous Worker generation.");
    assert.equal(resetRecovery.pendingAfterReset, 0,
      "Reset must cancel the in-flight Worker batch.");
    assert.equal(resetRecovery.queuedAfterReset, 0,
      "Reset must clear all queued physics steps.");
    assert.equal(resetRecovery.elapsedAfterReset, 0,
      "Reset must restore simulation time to zero.");
    assert.equal(resetRecovery.workerActive, true,
      "Reset must leave a fresh physics Worker active.");
    assert.equal(resetRecovery.backend, "wasm-worker",
      "Reset must not switch physics to the browser's main thread.");
    await page.waitForFunction(() =>
      window.GravitySimulator.snapshot().elapsedSimulationTime > 0 &&
      window.GravityStepper.active(), null, { timeout: 30000 });

    const kdkSubstepsSelect = page.locator("#kdkSubsteps");
    assert.deepEqual(
      await kdkSubstepsSelect.locator("option").evaluateAll(options => options.map(option => option.value)),
      ["8", "16", "32", "64"],
      "KDK substep selector must expose 8, 16, 32 and 64."
    );
    assert.equal(await kdkSubstepsSelect.inputValue(), "8",
      "The production page must start with the faster 8-substep default.");
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().integrationSubsteps), 8,
      "The active integrator must use the visible 8-substep default.");
    await kdkSubstepsSelect.selectOption("64");
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().integrationSubsteps), 64,
      "Selecting 64 must change the active integration configuration.");
    await kdkSubstepsSelect.selectOption("8");
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().integrationSubsteps), 8,
      "The KDK selector must return to 8 when selected.");

    const fullTrailResolution = page.locator("#fullTrailResolution");
    assert.equal(await fullTrailResolution.isChecked(), false,
      "Adaptive trail thinning must remain enabled by default.");
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().fullTrajectoryResolution), false,
      "The simulator snapshot must report bounded trail mode by default.");
    await fullTrailResolution.check();
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().fullTrajectoryResolution), true,
      "Selecting Full curves must enable full-resolution trajectory mode.");
    const fullResolutionSamples = await page.evaluate(() => {
      window.GravityTrails.reset();
      const body = { x: 0, y: 0, z: 0, tr: [] };
      const centre = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < 7100; i++) {
        body.x = i;
        window.GravityTrails.record([body], centre);
      }
      return body.tr.length;
    });
    assert.equal(fullResolutionSamples, 7100,
      "Full curves must retain every new sample beyond the normal 7,000-point threshold.");
    await fullTrailResolution.uncheck();
    assert.equal(await page.evaluate(() => window.GravitySimulator.snapshot().fullTrajectoryResolution), false,
      "Unchecking Full curves must restore bounded trail mode.");
    const releasedFullResolutionSamples = await page.evaluate(() => {
      const body = { x: 0, y: 0, z: 0, tr: [] };
      const centre = { x: 0, y: 0, z: 0 };
      window.GravityTrails.setFullResolution(true, [body]);
      for (let i = 0; i < 7100; i++) {
        body.x = i;
        window.GravityTrails.record([body], centre);
      }
      window.GravityTrails.setFullResolution(false, [body]);
      return body.tr.length;
    });
    assert(releasedFullResolutionSamples <= 7000,
      "Disabling Full curves must immediately reclaim trail history above the 7,000-point safety limit.");
    const boundedResolutionSamples = await page.evaluate(() => {
      window.GravityTrails.reset();
      const body = { x: 0, y: 0, z: 0, tr: [] };
      const centre = { x: 0, y: 0, z: 0 };
      for (let i = 0; i < 7100; i++) {
        body.x = i;
        window.GravityTrails.record([body], centre);
      }
      const retained = body.tr.length;
      window.GravityTrails.reset();
      return retained;
    });
    assert(boundedResolutionSamples < 7100,
      "Default bounded mode must still reduce stored samples on long trails.");

    // Changing only CPU-thread configuration while the simulation is running
    // must not pause it, discard in-flight outer steps, or lose queued work.
    const cpuThreadSelect = page.locator("#cpuThreads");
    assert.deepEqual(
      await cpuThreadSelect.locator("option").evaluateAll(options => options.map(option => option.value)),
      ["auto", "1", "2", "4", "8", "16", "32", "64"],
      "CPU thread selector must expose Automatic and all manual choices through 64."
    );
    assert.equal(await cpuThreadSelect.isDisabled(), false,
      "CPU thread selector must be enabled after cross-origin isolation.");
    const reportedLogicalProcessors = await page.evaluate(() => window.GravityCpu.reportedCores());
    const reservedPhysicsLimit = Math.max(1, reportedLogicalProcessors - 1);
    assert.equal(await page.evaluate(() => window.GravityCpu.maxPhysicsThreads()), reservedPhysicsLimit,
      "The physics pool must leave one reported logical processor available to browser rendering.");

    const threadSwitchSmoke = [];
    for (const value of ["1", "2", "4", "8"]) {
      const before = await page.evaluate(() => {
        const stats = window.GravityStepper.stats();
        return {
          elapsed: window.GravitySimulator.snapshot().elapsedSimulationTime,
          completed: stats.completedSteps,
          cancelled: stats.cancelledSteps,
          dropped: stats.droppedSteps,
          bodyCount: window.GravitySimulator.snapshot().bodies.length
        };
      });
      const requested = Number(value);
      const expectedThreads = Math.min(requested, reservedPhysicsLimit, before.bodyCount);
      const expectedActiveThreads = expectedThreads;
      await cpuThreadSelect.selectOption(value);
      assert.equal((await page.locator("#play").textContent()).trim(), "Pause",
        "Selecting " + value + " threads must not pause the simulation.");

      await page.waitForFunction(({elapsed, completed, cancelled, requested, expectedThreads, expectedActiveThreads}) => {
        const simulator = window.GravitySimulator;
        const stepper = window.GravityStepper;
        const stats = stepper && stepper.stats && stepper.stats();
        const diagnostics = stats && stats.threadDiagnostics;
        return simulator && simulator.isRunning() &&
          simulator.snapshot().elapsedSimulationTime > elapsed &&
          stats && stats.completedSteps > completed &&
          stats.cancelledSteps === cancelled &&
          stats.threadSwitchError === null &&
          diagnostics && diagnostics.requestedThreads === expectedThreads &&
          diagnostics.configuredThreads === expectedThreads &&
          diagnostics.activeThreads === expectedActiveThreads;
      }, {
        elapsed: before.elapsed,
        completed: before.completed,
        cancelled: before.cancelled,
        requested: expectedThreads,
        expectedThreads,
        expectedActiveThreads
      }, { timeout: 30000 });

      const after = await page.evaluate(() => ({
        running: window.GravitySimulator.isRunning(),
        playLabel: document.querySelector("#play")?.textContent.trim(),
        elapsed: window.GravitySimulator.snapshot().elapsedSimulationTime,
        stats: window.GravityStepper.stats()
      }));
      assert.equal(after.running, true, "Simulation stopped after selecting " + value + " threads.");
      assert.equal(after.playLabel, "Pause", "Play control changed after selecting " + value + " threads.");
      assert.equal(after.stats.cancelledSteps, before.cancelled,
        "Changing thread count cancelled physics work at " + value + " threads.");
      // The bounded queue may discard excess requests under load; that is intentional.
      assert.equal(after.stats.threadSwitchError, null,
        "Thread-pool upgrade reported an error at " + value + " threads.");
      threadSwitchSmoke.push({ requested, effectiveThreads: expectedThreads, elapsed: after.elapsed,
        completedSteps: after.stats.completedSteps, diagnostics: after.stats.threadDiagnostics });
    }

    await page.locator("#play").click();
    await page.waitForTimeout(100);

    async function checkCanvas(label) {
      const pixels = await page.evaluate(() => {
        const canvas = document.querySelector("#c");
        const ctx = canvas.getContext("2d");
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let illuminated = 0;
        let sampled = 0;
        for (let y = 0; y < canvas.height; y += 3) {
          for (let x = 0; x < canvas.width; x += 3) {
            const i = (y * canvas.width + x) * 4;
            if (image[i] + image[i + 1] + image[i + 2] > 110) illuminated++;
            sampled++;
          }
        }
        return {
          illuminated,
          sampled,
          bodyArcs: window.__gravityBodyArcCount || 0
        };
      });
      assert(pixels.illuminated > 15,
        label + ": canvas appears blank (" + pixels.illuminated + " illuminated samples / " + pixels.sampled + ").");
      assert(pixels.bodyArcs > 0,
        label + ": no body-sized canvas discs were drawn (large arc count: " + pixels.bodyArcs + ").");
      return pixels;
    }

    const canvasByPreset = [];
    await page.evaluate(() => { window.__gravityBodyArcCount = 0; });
    canvasByPreset.push({
      preset: EXPECTED_PRESETS[0][0],
      ...(await checkCanvas(EXPECTED_PRESETS[0][0]))
    });
    await page.screenshot({ path: "browser-solar-system.png", fullPage: true });

    for (const [name, expectedBodies] of EXPECTED_PRESETS) {
      currentPresetUnderTest = name;
      await page.evaluate(() => { window.__gravityBodyArcCount = 0; });
      const selectedValue = await page.locator("#preset").selectOption({ value: name });
      await page.waitForTimeout(120);
      const immediateState = await page.evaluate(() => ({
        selectedValue: document.querySelector("#preset")?.value || "",
        hud: document.querySelector("#hud")?.textContent || "",
        canvasWidth: document.querySelector("#c")?.width || 0,
        canvasHeight: document.querySelector("#c")?.height || 0
      }));
      console.log("Preset switch:", JSON.stringify({ name, expectedBodies, selectedValue, immediateState }));
      await page.waitForFunction(({ count, isDisc }) => {
        const text = document.querySelector("#hud")?.textContent || "";
        const match = text.match(/([0-9]+) bodies/);
        if (!match) return false;
        const actual = Number(match[1]);
        return isDisc ? actual >= 150 && actual <= count : actual === count;
      }, { count: expectedBodies, isDisc: name === "Disc of 200 bodies" }, { timeout: 10000 });
      await page.waitForTimeout(180);
      canvasByPreset.push({ preset: name, ...(await checkCanvas(name)) });
      if (name === "Disc of 200 bodies") await page.screenshot({ path: "browser-disc-200.png", fullPage: true });
      assert.deepEqual(pageErrors, [], "Browser JavaScript errors after selecting " + name);
    }

    // Exercise live pool growth and shrinkage on the 201-body system too.
    // Keep speed at 1x so the established four-outer-step batching rule is unchanged.
    const largeBodyState = await page.evaluate(() => ({
      bodyCount: window.GravitySimulator.snapshot().bodies.length,
      running: window.GravitySimulator.isRunning()
    }));
    assert(largeBodyState.bodyCount >= 150,
      "The large-body thread-switch test must run on the 200-body preset.");
    assert.equal(largeBodyState.running, true,
      "The 200-body preset must be running before thread-switch coverage.");
    await page.locator("#speed").evaluate(element => {
      element.value = "1";
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const largeBodyThreadSwitchSmoke = [];
    for (const value of ["16", "32", "64", "32", "16", "8", "4", "2", "1"]) {
      const before = await page.evaluate(() => {
        const stats = window.GravityStepper.stats();
        return {
          elapsed: window.GravitySimulator.snapshot().elapsedSimulationTime,
          completed: stats.completedSteps,
          cancelled: stats.cancelledSteps,
          dropped: stats.droppedSteps,
          bodyCount: window.GravitySimulator.snapshot().bodies.length
        };
      });
      const requested = Number(value);
      const expectedThreads = Math.min(requested, reservedPhysicsLimit, before.bodyCount);
      await cpuThreadSelect.selectOption(value);
      assert.equal((await page.locator("#play").textContent()).trim(), "Pause",
        "Selecting " + value + " threads on 200 bodies must not pause the simulation.");
      await page.waitForFunction(({elapsed, completed, cancelled, requested, expectedThreads}) => {
        const simulator = window.GravitySimulator;
        const stepper = window.GravityStepper;
        const stats = stepper && stepper.stats && stepper.stats();
        const diagnostics = stats && stats.threadDiagnostics;
        return simulator && simulator.isRunning() &&
          simulator.snapshot().elapsedSimulationTime > elapsed &&
          stats && stats.completedSteps > completed &&
          stats.cancelledSteps === cancelled &&
          stats.threadSwitchError === null &&
          diagnostics && diagnostics.requestedThreads === expectedThreads &&
          diagnostics.configuredThreads === expectedThreads &&
          diagnostics.activeThreads === expectedThreads;
      }, {
        elapsed: before.elapsed,
        completed: before.completed,
        cancelled: before.cancelled,
        requested: expectedThreads,
        expectedThreads
      }, { timeout: 60000 });
      const after = await page.evaluate(() => ({
        running: window.GravitySimulator.isRunning(),
        playLabel: document.querySelector("#play")?.textContent.trim(),
        elapsed: window.GravitySimulator.snapshot().elapsedSimulationTime,
        stats: window.GravityStepper.stats()
      }));
      assert.equal(after.running, true,
        "Simulation stopped after selecting " + value + " threads on 200 bodies.");
      assert.equal(after.playLabel, "Pause",
        "Play control changed after selecting " + value + " threads on 200 bodies.");
      assert.equal(after.stats.cancelledSteps, before.cancelled,
        "Thread switch cancelled physics work at " + value + " threads on 200 bodies.");
      // Excess requests can be discarded by the bounded queue when the device is saturated.
      assert.equal(after.stats.threadSwitchError, null,
        "Thread-pool upgrade reported an error at " + value + " threads on 200 bodies.");
      largeBodyThreadSwitchSmoke.push({
        requested,
        effectiveThreads: expectedThreads,
        elapsed: after.elapsed,
        completedSteps: after.stats.completedSteps,
        diagnostics: after.stats.threadDiagnostics
      });
    }
    // Run the maximum permitted physics pool at maximum KDK substeps while testing camera input.
    await page.locator("#kdkSubsteps").selectOption("64");
    await cpuThreadSelect.selectOption("64");
    await page.waitForFunction(expected => {
      const stats = window.GravityStepper && window.GravityStepper.stats();
      const diagnostics = stats && stats.threadDiagnostics;
      return diagnostics && diagnostics.configuredThreads === expected &&
        diagnostics.activeThreads === expected &&
        diagnostics.requestedThreads === expected;
    }, Math.min(64, reservedPhysicsLimit, largeBodyState.bodyCount), { timeout: 30000 });
    await page.evaluate(() => window.GravityStepper.request(4));
    await page.waitForFunction(() => {
      const stats = window.GravityStepper && window.GravityStepper.stats();
      return stats && stats.pendingSteps > 0;
    }, null, { timeout: 10000 });
    const cameraBeforeStressDrag = await page.evaluate(() => ({
      yaw: document.querySelector("#camYaw").value,
      pitch: document.querySelector("#camPitch").value,
      pending: window.GravityStepper.stats().pendingSteps
    }));
    assert(cameraBeforeStressDrag.pending > 0,
      "The camera stress test must begin while a physics Worker batch is pending.");
    const stressCanvas = await page.locator("#c").boundingBox();
    assert(stressCanvas && stressCanvas.width > 0 && stressCanvas.height > 0,
      "The canvas must be visible for the Worker/camera independence test.");
    const stressX = stressCanvas.x + stressCanvas.width / 2;
    const stressY = stressCanvas.y + stressCanvas.height / 2;
    const cameraInputStarted = Date.now();
    await page.mouse.move(stressX, stressY);
    await page.mouse.down();
    await page.mouse.move(stressX + 80, stressY + 45, { steps: 3 });
    await page.mouse.up();
    const cameraAfterStressDrag = await page.evaluate(() => ({
      yaw: document.querySelector("#camYaw").value,
      pitch: document.querySelector("#camPitch").value
    }));
    assert.notEqual(cameraAfterStressDrag.yaw, cameraBeforeStressDrag.yaw,
      "Main-thread camera yaw must respond while physics Worker work is pending.");
    assert.notEqual(cameraAfterStressDrag.pitch, cameraBeforeStressDrag.pitch,
      "Main-thread camera pitch must respond while physics Worker work is pending.");
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    assert(Date.now() - cameraInputStarted < 1500,
      "Camera input and its next rendered frame took too long during Worker computation.");
    await page.locator("#kdkSubsteps").selectOption("8");
    await page.locator("#speed").evaluate(element => {
      element.value = "8";
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // Camera tracking must not repeat centre-of-mass scans in the draw path.
    // Pause after the pending Worker batch drains so only camera/render work is counted.
    await page.locator("#play").click();
    await page.waitForFunction(() => {
      const stats = window.GravityStepper && window.GravityStepper.stats();
      return stats && stats.pendingSteps === 0;
    }, null, { timeout: 30000 });
    const cameraModeComWork = await page.evaluate(async () => {
      const model = window.GravityPhysicsModels.newtonian;
      const original = model.centerOfMass;
      let calls = 0;
      model.centerOfMass = function (bodies) {
        calls++;
        return original.call(this, bodies);
      };
      const follow = document.querySelector("#follow");
      async function sampleFrames(value) {
        follow.value = value;
        follow.dispatchEvent(new Event("change", { bubbles:true }));
        const before = calls;
        await new Promise(resolve => {
          let count = 0;
          function nextFrame() {
            if (++count === 5) resolve();
            else requestAnimationFrame(nextFrame);
          }
          requestAnimationFrame(nextFrame);
        });
        return calls - before;
      }
      try {
        return {
          free: await sampleFrames("none"),
          centreOfMass: await sampleFrames("com"),
          selected: await sampleFrames("sel")
        };
      } finally {
        follow.value = "none";
        follow.dispatchEvent(new Event("change", { bubbles:true }));
        model.centerOfMass = original;
      }
    });
    assert.equal(cameraModeComWork.free, 0,
      "Free camera must not calculate centre of mass during trail drawing.");
    assert.equal(cameraModeComWork.centreOfMass, 5,
      "Centre-of-mass camera must share one centre calculation between following and trail drawing per frame.");
    assert.equal(cameraModeComWork.selected, 0,
      "Selected-body camera must not calculate centre of mass during trail drawing.");
    await page.locator("#play").click(); // resume the 200-body simulation

    // Switching force models must preserve the live system, time and trail state.
    currentPresetUnderTest = "selectable gravity models";
    await page.locator("#preset").selectOption({ value: "Binary star and a planet" });
    await page.locator("#play").click(); // pause before comparing exact state
    const beforeModelSwitch = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        physicsModel: snapshot.physicsModel,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        trails: snapshot.bodies.map(b => b.tr.length),
        bodies: snapshot.bodies.map(b => ({ name:b.name,m:b.m,x:b.x,y:b.y,z:b.z,vx:b.vx,vy:b.vy,vz:b.vz }))
      };
    });
    assert.equal(beforeModelSwitch.physicsModel, "newtonian", "Built-in presets must retain Newtonian as their default.");
    await page.locator("#physicsModel").selectOption("eih1pn");
    const afterModelSwitch = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        physicsModel: snapshot.physicsModel,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        trails: snapshot.bodies.map(b => b.tr.length),
        bodies: snapshot.bodies.map(b => ({ name:b.name,m:b.m,x:b.x,y:b.y,z:b.z,vx:b.vx,vy:b.vy,vz:b.vz }))
      };
    });
    assert.equal(afterModelSwitch.physicsModel, "eih1pn", "The EIH 1PN option did not become active.");
    assert.equal(afterModelSwitch.elapsedSimulationTime, beforeModelSwitch.elapsedSimulationTime,
      "Changing the physics model must not reset or advance simulation time.");
    assert.deepEqual(afterModelSwitch.bodies, beforeModelSwitch.bodies,
      "Changing the physics model must not reload or move any body.");
    assert.deepEqual(afterModelSwitch.trails, beforeModelSwitch.trails,
      "Changing the physics model must not clear or rewrite trajectory trails.");
    await page.locator("#step").click();
    const afterEihStep = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        physicsModel: snapshot.physicsModel,
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        count: snapshot.bodies.length,
        finite: snapshot.bodies.every(b => ["x","y","z","vx","vy","vz","ax","ay","az"].every(k => Number.isFinite(b[k])))
      };
    });
    assert.equal(afterEihStep.physicsModel, "eih1pn");
    assert.equal(afterEihStep.count, 3, "EIH integration changed the body count without a collision.");
    assert(afterEihStep.finite, "EIH integration produced a non-finite body state.");
    assert(afterEihStep.elapsedSimulationTime > beforeModelSwitch.elapsedSimulationTime,
      "EIH Step did not advance simulation time.");

    // Reset remains an explicit reset operation, but preserves the selected engine.
    const resetEihState = await page.evaluate(() => {
      document.querySelector("#reset").click();
      const snapshot = window.GravitySimulator.snapshot();
      return { physicsModel:snapshot.physicsModel, elapsedSimulationTime:snapshot.elapsedSimulationTime,
        bodyCount:snapshot.bodies.length };
    });
    assert.equal(resetEihState.physicsModel,"eih1pn","Reset unexpectedly reverted to Newtonian.");
    assert.equal(resetEihState.elapsedSimulationTime,0,"Reset did not restart simulation time.");
    assert.equal(resetEihState.bodyCount,3,"Reset changed the selected built-in preset's body count.");
    await page.locator("#play").click(); // pause reset playback before saving the test preset

    // A user preset must retain EIH when saved, reloaded and exported.
    const EIH_TEST_PRESET = "__eih_physics_smoke_test__";
    await page.evaluate(name => {
      window.GravityUserPresets.save(name, window.GravitySimulator.snapshot());
      window.GravitySimulator.refreshPresets(name);
      window.GravitySimulator.loadPreset(name);
    }, EIH_TEST_PRESET);
    const reloadedEihPreset = await page.evaluate(() => ({
      physicsModel: window.GravitySimulator.snapshot().physicsModel,
      bodyCount: window.GravitySimulator.snapshot().bodies.length,
      storedModel: JSON.parse(window.GravityUserPresets.exportFile()).presets.__eih_physics_smoke_test__.physicsModel
    }));
    assert.equal(reloadedEihPreset.physicsModel, "eih1pn", "Saved user preset did not restore its EIH model.");
    assert.equal(reloadedEihPreset.storedModel, "eih1pn", "Exported user preset did not include its physics model.");
    assert.equal(reloadedEihPreset.bodyCount, 3, "Saved EIH user preset did not restore its bodies.");
    await page.evaluate(name => {
      window.GravityUserPresets.remove(name);
      window.GravitySimulator.refreshPresets();
      window.GravitySimulator.loadPreset("Binary star and a planet");
    }, EIH_TEST_PRESET);

    // Switching back to Newtonian changes only the force model; the bodies and time stay put.
    await page.locator("#play").click(); // pause after the restored preset load
    const beforeNewtonianSwitch = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return { t:snapshot.elapsedSimulationTime, bodies:snapshot.bodies.map(b => [b.x,b.y,b.z,b.vx,b.vy,b.vz]) };
    });
    await page.locator("#physicsModel").selectOption("newtonian");
    const afterNewtonianSwitch = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return { model:snapshot.physicsModel, t:snapshot.elapsedSimulationTime, bodies:snapshot.bodies.map(b => [b.x,b.y,b.z,b.vx,b.vy,b.vz]) };
    });
    assert.equal(afterNewtonianSwitch.model,"newtonian");
    assert.equal(afterNewtonianSwitch.t,beforeNewtonianSwitch.t);
    assert.deepEqual(afterNewtonianSwitch.bodies,beforeNewtonianSwitch.bodies);
    await page.locator("#preset").selectOption({ value: "Solar System (24 Dec 2026)" });

    // Verify mass-box values reach the Newtonian force model unchanged, and
    // verify an Earth-mass added body has Earth's physical radius/collision size.
    currentPresetUnderTest = "Solar System added-body mass and radius";
    await page.locator("#preset").selectOption({ value: "Solar System (24 Dec 2026)" });
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("64 bodies"));
    const moonTierUi = await page.locator(".solar-system-moon-tiers").evaluate(el => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        display: style.display,
        visibility: style.visibility,
        opacity: style.opacity,
        pointerEvents: style.pointerEvents,
        width: rect.width,
        height: rect.height,
        buttons: Array.from(el.querySelectorAll("button")).map(button => button.textContent.trim())
      };
    }).catch(() => null);
    assert(moonTierUi && moonTierUi.display === "flex" &&
      moonTierUi.visibility === "visible" && Number(moonTierUi.opacity) > 0 &&
      moonTierUi.pointerEvents === "auto" && moonTierUi.width > 0 && moonTierUi.height > 0 &&
      JSON.stringify(moonTierUi.buttons) === JSON.stringify(["20", "45", "55"]),
      "Solar System moon-tier controls must be visible and contain 20/45/55 buttons: " + JSON.stringify(moonTierUi));
    const celestialColorsByTier = {};
    async function captureCelestialColors(tier) {
      celestialColorsByTier[tier] = await page.evaluate(() => {
        const definition = window.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
        const bodies = definition.createBodies({
          mk(name, mass, x, y, vx, vy, hue, z, vz, visualRadius) {
            return { name, m: mass, x, y, z, vx, vy, vz, visualRadius };
          }
        });
        return bodies.filter(body => body.star || body.planet || body.moon).map(body => ({
          name: body.name,
          star: body.star === true,
          planet: body.planet === true,
          moon: body.moon === true,
          fixedHue: body.fixedHue === true,
          hue: body.hue,
          saturation: body.colorSaturation,
          lightness: body.colorLightness
        }));
      });
    }
    await page.locator(".solar-system-moon-tiers button").nth(0).click();
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("29 bodies"));
    await captureCelestialColors("Light");
    await page.locator(".solar-system-moon-tiers button").nth(1).click();
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("54 bodies"));
    await captureCelestialColors("Medium");
    await page.locator(".solar-system-moon-tiers button").nth(2).click();
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("64 bodies"));
    await captureCelestialColors("Heavy");

    const expectedMoonCounts = { Light: 20, Medium: 45, Heavy: 55 };
    const expectedEarthMoonColor = { hue: 50, saturation: "100%", lightness: "50%" };
    const expectedPlanetPalette = {
      Sun:      { hue: 50,  saturation: "100%", lightness: "50%" },
      Mercury:  { hue: 350, saturation: "90%",  lightness: "56%" },
      Venus:    { hue: 125, saturation: "65%",  lightness: "46%" },
      Earth:    { hue: 220, saturation: "85%",  lightness: "57%" },
      Mars:     { hue: 25,  saturation: "95%",  lightness: "55%" },
      Jupiter:  { hue: 280, saturation: "75%",  lightness: "52%" },
      Saturn:   { hue: 185, saturation: "95%",  lightness: "52%" },
      Uranus:   { hue: 315, saturation: "90%",  lightness: "58%" },
      Neptune:  { hue: 75,  saturation: "85%",  lightness: "52%" }
    };
    const stableCelestialColors = {};
    for (const tier of ["Light", "Medium", "Heavy"]) {
      const entries = celestialColorsByTier[tier];
      const moons = entries.filter(entry => entry.moon);
      assert.equal(moons.length, expectedMoonCounts[tier],
        tier + " tier must assign colours to exactly " + expectedMoonCounts[tier] + " moons.");
      const earthMoon = moons.find(body => body.name === "Moon");
      assert(earthMoon, tier + " tier must include Earth's Moon.");
      assert.deepEqual(
        { hue: earthMoon.hue, saturation: earthMoon.saturation, lightness: earthMoon.lightness },
        expectedEarthMoonColor,
        "Earth's Moon must remain pure yellow in every moon tier."
      );
      const planetsAndSun = entries.filter(entry => entry.star || entry.planet);
      assert.equal(planetsAndSun.length, 9,
        tier + " tier must contain the Sun and all eight planets.");
      for (const [name, expected] of Object.entries(expectedPlanetPalette)) {
        const entry = planetsAndSun.find(body => body.name === name);
        assert(entry, tier + " tier is missing " + name + ".");
        assert.deepEqual(
          { hue: entry.hue, saturation: entry.saturation, lightness: entry.lightness },
          expected,
          name + " must retain its approved b0e63f8 palette colour."
        );
        assert.equal(entry.fixedHue, true, name + " must not be hue-shifted by the active theme.");
      }
      for (const entry of entries) {
        assert.equal(entry.fixedHue, true, entry.name + " must use its preset-fixed hue.");
        const color = { hue: entry.hue, saturation: entry.saturation, lightness: entry.lightness };
        if (stableCelestialColors[entry.name]) {
          assert.deepEqual(color, stableCelestialColors[entry.name],
            entry.name + " must keep the same body/trail colour in every moon tier.");
        } else {
          stableCelestialColors[entry.name] = color;
        }
      }
    }
    assert.equal(Object.keys(stableCelestialColors).filter(name =>
      celestialColorsByTier.Heavy.some(body => body.name === name && body.moon)).length, 55,
      "All 55 Solar System moons must have stable colour assignments.");

    // The engine must draw each trail from the exact body colour, at the established 58% opacity.
    const expectedTrailStyles = await page.evaluate(colors => {
      const context = document.createElement("canvas").getContext("2d");
      return colors.map(color => {
        context.fillStyle = "hsla(" + color.hue + "," + color.saturation + "," +
          color.lightness + ",0.58)";
        return context.fillStyle.replace(/\s+/g, "");
      });
    }, celestialColorsByTier.Heavy.map(entry => ({
      hue: entry.hue, saturation: entry.saturation, lightness: entry.lightness
    })));
    await page.evaluate(() => { window.__gravityTrailStrokeStyles.length = 0; });
    const trailTestWasRunning = await page.evaluate(() => window.GravitySimulator.isRunning());
    if (!trailTestWasRunning) await page.locator("#play").click();
    // Wait until every expected body colour has actually been rendered; a fixed delay
    // can capture only the first frame while the WebAssembly worker is still advancing.
    await page.waitForFunction(expectedStyles => {
      const context = document.createElement("canvas").getContext("2d");
      const rendered = new Set(window.__gravityTrailStrokeStyles.map(style => {
        context.fillStyle = style;
        return context.fillStyle.replace(/\s+/g, "");
      }));
      return expectedStyles.every(style => rendered.has(style));
    }, expectedTrailStyles, { timeout: 30000 });
    await page.locator("#play").click();
    const trailsEnabled = await page.locator("#trails").isChecked();
    assert.equal(trailsEnabled, true, "Solar System trail rendering must be enabled for the colour test.");
    const renderedTrailStyles = await page.evaluate(() => {
      const context = document.createElement("canvas").getContext("2d");
      return Array.from(new Set(window.__gravityTrailStrokeStyles.map(style => {
        context.fillStyle = style;
        return context.fillStyle.replace(/\s+/g, "");
      })));
    });
    assert(expectedTrailStyles.every(style => renderedTrailStyles.includes(style)),
      "Every Sun, planet and moon trail must use its matching body colour at 58% opacity. " +
      "Captured strokes: " + JSON.stringify(renderedTrailStyles) + ". Missing: " +
      JSON.stringify(expectedTrailStyles.filter(style => !renderedTrailStyles.includes(style))));
    const expectedEarthMoonTrailStyle = await page.evaluate(color => {
      const context = document.createElement("canvas").getContext("2d");
      context.fillStyle = "hsla(" + color.hue + "," + color.saturation + "," +
        color.lightness + ",0.58)";
      return context.fillStyle.replace(/\s+/g, "");
    }, expectedEarthMoonColor);
    assert(renderedTrailStyles.includes(expectedEarthMoonTrailStyle),
      "Earth's Moon trail must be rendered in yellow at the established 58% opacity.");
    console.log("Solar System approved Sun/planet palette, stable moon colours, matching trails:",
      JSON.stringify({ controls: moonTierUi, celestialBodies: Object.keys(stableCelestialColors).length,
        moonCount: expectedMoonCounts.Heavy, capturedTrailStyles: renderedTrailStyles.length }));

    // Trail rendering requires advancing the simulation. Reset the preset,
    // then pause playback for the independent added-body force test below.
    // A standard preset must autoplay from its saved epoch, so its clock is
    // expected to advance before this test pauses it.
    await page.locator("#reset").click();
    await page.locator("#play").click();
    await page.waitForFunction(() => {
      const hud = document.querySelector("#hud")?.textContent || "";
      const playLabel = document.querySelector("#play")?.textContent || "";
      return hud.includes("64 bodies") && playLabel === "Play";
    });

    const earthSizing = await page.evaluate(() => {
      const definition = window.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
      const ep = window.SOLAR_SYSTEM_EPHEMERIS;
      const sourceEarth = ep.bodies.find(body => body.name === "Earth");
      const nativeBodies = definition.createBodies({
        mk(name, mass, x, y, vx, vy, hue, z, vz, visualRadius) {
          return { name, m: mass, x, y, z, vx, vy, vz, visualRadius };
        }
      });
      const earth = nativeBodies.find(body => body.name === "Earth");
      const sizing = definition.estimateAddedBodySizing(24);
      return {
        earthMassUnits: sourceEarth.massUnits,
        earthRadiusUnits: earth.solidRadius,
        addedBodyRadiusUnits: sizing.physicalRadiusUnits,
        earthDrawnRadius: earth.visualRadius,
        addedBodyDrawnRadius: sizing.visualRadius,
        collisionRadiusMode: definition.settings.collision.addedBodyRadiusMode,
        assumedDensityKgM3: definition.settings.addedBodyDensityKgM3
      };
    });
    assert(Math.abs(earthSizing.addedBodyRadiusUnits / earthSizing.earthRadiusUnits - 1) < 0.001,
      "A 24-unit added body should have approximately Earth's physical radius: " + JSON.stringify(earthSizing));
    assert(Math.abs(earthSizing.addedBodyDrawnRadius / earthSizing.earthDrawnRadius - 1) < 0.001,
      "A 24-unit added body should be drawn at approximately Earth's native radius: " + JSON.stringify(earthSizing));
    assert.equal(earthSizing.collisionRadiusMode, "physical",
      "Solar System added bodies must use physical collision radii.");
    await page.evaluate(() => {
      const model = window.GravityPhysicsModels.newtonian;
      window.__gravityOriginalCompute = model.computeAccelerations;
      window.__gravityPhysicsCaptures = [];
      model.computeAccelerations = function (q) {
        window.__gravityOriginalCompute(q);
        window.__gravityPhysicsCaptures.push(q.bodies.map(b => ({
          name: b.name, m: b.m, x: b.x, y: b.y, z: b.z, ax: b.ax, ay: b.ay, az: b.az,
          solidRadius: b.solidRadius
        })));
      };
    });
    const earthCurrentState = await page.evaluate(() => {
      const earth = window.GravitySimulator.snapshot().bodies.find(body => body.name === "Earth");
      if (!earth) throw new Error("Earth is missing from the active Solar System preset.");
      return { x: earth.x, y: earth.y, z: earth.z };
    });
    await page.locator("#m").fill("24");
    await page.locator("#name").fill("Entered mass probe");
    await page.locator("#x").fill(String(earthCurrentState.x + 1));
    await page.locator("#y").fill(String(earthCurrentState.y));
    await page.locator("#z").fill(String(earthCurrentState.z));
    await page.locator("#vx").fill("0");
    await page.locator("#vy").fill("0");
    await page.locator("#vz").fill("0");
    await page.locator("#bodyColor").evaluate(el => {
      el.value = "#123abc";
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.locator("#add").click();
    const addedBodyColour = await page.evaluate(() => {
      const body = window.GravitySimulator.snapshot().bodies.find(item => item.name === "Entered mass probe");
      return body && {
        hue: body.hue,
        saturation: body.colorSaturation,
        lightness: body.colorLightness,
        fixedHue: body.fixedHue,
        nextColor: document.querySelector("#bodyColor")?.value
      };
    });
    assert(addedBodyColour, "The added body was not found for its colour check.");
    assert.equal(addedBodyColour.fixedHue, true, "A manually chosen body colour must not be changed by the theme.");
    assert(Math.abs(addedBodyColour.hue - 225.88235) < 0.01, "The colour picker hue was not applied to the new body.");
    assert.equal(addedBodyColour.saturation, "82.52%", "The colour picker saturation was not applied.");
    assert.equal(addedBodyColour.lightness, "40.39%", "The colour picker lightness was not applied.");
    assert.notEqual(addedBodyColour.nextColor, "#123abc", "The next-body palette should advance after adding a body.");
    await page.locator("#step").click();
    const massBoxForce = await page.evaluate(() => {
      const first = window.__gravityPhysicsCaptures[0] || [];
      const earth = first.find(body => body.name === "Earth");
      const added = first.find(body => body.name === "Entered mass probe");
      if (!earth || !added) return null;
      const pair = [
        { m: earth.m, x: earth.x, y: earth.y, z: earth.z, ax: 0, ay: 0, az: 0 },
        { m: added.m, x: added.x, y: added.y, z: added.z, ax: 0, ay: 0, az: 0 }
      ];
      window.__gravityOriginalCompute({ bodies: pair, G: 1, softening: 0 });
      return {
        enteredMassUnits: added.m,
        earthMassUnits: earth.m,
        separationUnits: Math.hypot(added.x - earth.x, added.y - earth.y, added.z - earth.z),
        earthAccelerationFromAddedBody: pair[0].ax,
        addedAccelerationFromEarth: pair[1].ax,
        addedSolidRadius: added.solidRadius
      };
    });
    assert(massBoxForce, "The added mass probe did not reach the force calculation.");
    assert.equal(massBoxForce.enteredMassUnits, 24,
      "The mass box must be passed directly as the body's gravitational mass.");
    assert(Math.abs(massBoxForce.separationUnits - 1) < 1e-9,
      "The test pair must be separated by one simulator length unit.");
    assert(Math.abs(massBoxForce.earthAccelerationFromAddedBody - 24) < 1e-8,
      "A 24-unit body at 1-unit separation must produce 24 acceleration units on Earth.");
    assert(Math.abs(massBoxForce.addedAccelerationFromEarth + massBoxForce.earthMassUnits) < 1e-8,
      "The added body's acceleration must use Earth's actual simulator mass.");
    assert(Math.abs(massBoxForce.addedSolidRadius - earthSizing.addedBodyRadiusUnits) < 1e-9,
      "Added-body physical collision radius must match its mass/density radius.");
    console.log("Solar System added-body mass/radius:", JSON.stringify({ earthSizing, massBoxForce }));

    // Verify the Sun–Earth–Moon preset uses the same 3 px floor for its
    // native bodies and added bodies, then verify the added-body radius grows
    // with the preset's physical ×20 display factor when zoomed in.
    await page.locator("#preset").selectOption({ value: "Sun – Earth – Moon (23 Dec 2026)" });
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("3 bodies"));
    const semClassification = await page.evaluate(() => {
      const definition = window.GravitySimulatorPresets["Sun – Earth – Moon (23 Dec 2026)"];
      const bodies = definition.createBodies({
        mk(name, mass, x, y, vx, vy, hue, z, vz, visualRadius) {
          return { name, mass, x, y, vx, vy, hue, z, vz, visualRadius };
        }
      });
      const sizing = definition.estimateAddedBodySizing(1);
      return {
        bodyFlags: bodies.map(body => ({
          name: body.name,
          star: body.star === true,
          planet: body.planet === true,
          moon: body.moon === true
        })),
        visualScale: definition.settings.addedBodyVisualScale,
        minimumScreenRadius: definition.settings.addedBodyMinScreenRadius,
        estimatedPhysicalRadiusUnits: sizing.physicalRadiusUnits,
        estimatedVisualRadius: sizing.visualRadius,
        scaleRatio: sizing.visualRadius / sizing.physicalRadiusUnits
      };
    });
    assert.deepEqual(semClassification.bodyFlags, [
      { name: "Sun", star: true, planet: false, moon: false },
      { name: "Earth", star: false, planet: true, moon: false },
      { name: "Moon", star: false, planet: false, moon: true }
    ], "Sun–Earth–Moon native bodies must use the shared star/planet/moon rendering rules.");
    assert.equal(semClassification.visualScale, 20, "Sun–Earth–Moon added-body visual factor must remain ×20.");
    assert.equal(semClassification.minimumScreenRadius, 3, "Sun–Earth–Moon added-body minimum screen radius must remain 3 px.");
    assert(Math.abs(semClassification.scaleRatio - 20) < 1e-10,
      "Added-body visual radius must be physical radius ×20.");

    await page.evaluate(() => { window.__gravityBodyDiscs = []; });
    await page.locator("#follow").selectOption("sel");
    await page.locator("#m").fill("1");
    await page.locator("#name").fill("Scale probe");
    await page.locator("#x").fill("200000");
    await page.locator("#y").fill("0");
    await page.locator("#z").fill("0");
    await page.locator("#vx").fill("0");
    await page.locator("#vy").fill("0");
    await page.locator("#vz").fill("0");
    await page.locator("#add").click();
    for (let i = 0; i < 12; i++) await page.locator("#zin").click();
    /* The HUD reports zoom on the same 200 ms cadence used by the live info panel. */
    await page.waitForTimeout(240);
    const addedBodyRendering = await page.evaluate(() => {
      const canvas = document.querySelector("#c");
      const rect = canvas.getBoundingClientRect();
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const hud = document.querySelector("#hud")?.textContent || "";
      const zoomMatch = hud.match(/zoom\s+([0-9.]+)×/);
      const zoom = zoomMatch ? Number(zoomMatch[1]) : NaN;
      const definition = window.GravitySimulatorPresets["Sun – Earth – Moon (23 Dec 2026)"];
      const sizing = definition.estimateAddedBodySizing(1);
      const discs = (window.__gravityBodyDiscs || []).filter(d =>
        Math.abs(d.x - cx) < 2 && Math.abs(d.y - cy) < 2 && d.radius >= 2.5
      );
      return {
        zoom,
        canvasCenter: [cx, cy],
        expectedRadius: sizing.visualRadius * zoom,
        measuredCenterDiscRadii: discs.map(d => d.radius),
        hud
      };
    });
    assert(Number.isFinite(addedBodyRendering.zoom) && addedBodyRendering.zoom > 3,
      "Scale probe must be sufficiently zoomed for its physical radius to exceed the 3 px minimum.");
    assert(addedBodyRendering.measuredCenterDiscRadii.some(r =>
      Math.abs(r - addedBodyRendering.expectedRadius) <= Math.max(1, addedBodyRendering.expectedRadius * 0.06)
    ), "Added body was not rendered at its calculated ×20 physical radius: " + JSON.stringify(addedBodyRendering));
    console.log("Sun–Earth–Moon added-body scale:", JSON.stringify({
      classification: semClassification,
      rendering: addedBodyRendering
    }));

    await page.locator("#readme").click();
    assert.equal(await page.locator("#readmeDialog").evaluate(el => el.open), true,
      "Read-me dialog did not open.");
    await page.locator("#closeReadme").click();
    assert.equal(await page.locator("#readmeDialog").evaluate(el => el.open), false,
      "Read-me dialog did not close.");

    // Dragging a selected body must use the same position-only update path as the coordinate boxes.
    currentPresetUnderTest = "selected-body drag";
    await page.evaluate(() => {
      window.GravitySimulator.startEmpty("Binary star and a planet");
      document.querySelector("#follow").value = "none";
    });
    await page.locator("#name").fill("Selected drag probe");
    await page.locator("#m").fill("3.5");
    await page.locator("#x").fill("0");
    await page.locator("#y").fill("0");
    await page.locator("#z").fill("0");
    await page.locator("#vx").fill("0.125");
    await page.locator("#vy").fill("-0.25");
    await page.locator("#vz").fill("0.375");
    await page.locator("#add").click();
    const dragControls = await page.evaluate(() => ({
      placeChecked: document.querySelector("#place").checked,
      moveControlExists: !!document.querySelector("#moveSelected"),
      selectedLabel: document.querySelector("#sel").textContent,
      moveLabel: document.querySelector('label[for="moveSelected"]')?.textContent || "",
      moveInstructions: Array.from(document.querySelectorAll(".hint")).map(el => el.textContent)
        .find(text => text.includes("z coordinate comes from the z box")) || ""
    }));
    assert.equal(dragControls.placeChecked, false,
      "Place by dragging must be off for selected-body movement.");
    assert.equal(dragControls.moveControlExists, true,
      "A separate selected-body drag checkbox must be available.");
    assert(dragControls.selectedLabel.includes("Selected drag probe"),
      "The drag probe must be selected before dragging.");
    assert(dragControls.moveInstructions.includes("mass and velocity remain unchanged"),
      "The selected-body drag instructions must explain that mass and velocity are preserved.");
    const beforeSelectedDrag = await page.evaluate(() => {
      const body = window.GravitySimulator.snapshot().bodies[0];
      return { id: body.id, name: body.name, m: body.m, x: body.x, y: body.y, z: body.z,
        vx: body.vx, vy: body.vy, vz: body.vz, hue: body.hue, fixedHue: body.fixedHue };
    });
    await page.locator("#z").fill("7");
    await page.locator("#moveSelected").check();
    const canvasBox = await page.locator("#c").boundingBox();
    assert(canvasBox && canvasBox.width > 0 && canvasBox.height > 0,
      "The canvas must have a usable size for the selected-body drag test.");
    const startX = canvasBox.x + canvasBox.width / 2;
    const startY = canvasBox.y + canvasBox.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 96, startY + 42, { steps: 5 });
    await page.mouse.up();
    const afterSelectedDrag = await page.evaluate(() => {
      const bodies = window.GravitySimulator.snapshot().bodies;
      const body = bodies.find(item => item.name === "Selected drag probe");
      return { count: bodies.length, body: body && {
        id: body.id, name: body.name, m: body.m, x: body.x, y: body.y, z: body.z,
        vx: body.vx, vy: body.vy, vz: body.vz, hue: body.hue, fixedHue: body.fixedHue
      }, form: {
        x: document.querySelector("#x").value,
        y: document.querySelector("#y").value,
        z: document.querySelector("#z").value
      }};
    });
    assert.equal(afterSelectedDrag.count, 1,
      "Dragging a selected body must move it, not create another body.");
    assert(afterSelectedDrag.body, "The selected body must still exist after dragging.");
    assert.equal(afterSelectedDrag.body.id, beforeSelectedDrag.id,
      "Dragging must preserve the selected body's identity.");
    assert.equal(afterSelectedDrag.body.name, beforeSelectedDrag.name,
      "Dragging must preserve the selected body's name.");
    assert.equal(afterSelectedDrag.body.m, beforeSelectedDrag.m,
      "Dragging must preserve the selected body's mass.");
    assert(Math.hypot(afterSelectedDrag.body.x - beforeSelectedDrag.x,
      afterSelectedDrag.body.y - beforeSelectedDrag.y) > 0.001,
      "Dragging must change the selected body's x-y position.");
    assert.equal(afterSelectedDrag.body.z, 7,
      "Dragging must set the selected body's z coordinate from the z box.");
    assert.deepEqual(
      { vx: afterSelectedDrag.body.vx, vy: afterSelectedDrag.body.vy, vz: afterSelectedDrag.body.vz },
      { vx: beforeSelectedDrag.vx, vy: beforeSelectedDrag.vy, vz: beforeSelectedDrag.vz },
      "Dragging must preserve all three velocity components."
    );
    assert.equal(afterSelectedDrag.body.hue, beforeSelectedDrag.hue,
      "Dragging must preserve the selected body's colour.");
    assert.equal(afterSelectedDrag.body.fixedHue, beforeSelectedDrag.fixedHue,
      "Dragging must preserve the selected body's fixed-colour state.");
    assert.equal(Number(afterSelectedDrag.form.z), 7,
      "The z box must display the new z coordinate after the drag.");

    // Regression: the main-thread collision pass must not clear selection.
    // Test the Add Body button and an existing-body canvas click while the
    // WebAssembly Worker is advancing the simulation.
    currentPresetUnderTest = "Worker-backed Add Body and canvas selection";
    await page.evaluate(() => {
      window.GravitySimulator.startEmpty("Binary star and a planet");
      document.querySelector("#place").checked = false;
      document.querySelector("#moveSelected").checked = false;
    });

    await page.locator("#name").fill("Worker click target");
    await page.locator("#m").fill("1");
    await page.locator("#x").fill("0");
    await page.locator("#y").fill("0");
    await page.locator("#z").fill("0");
    await page.locator("#vx").fill("0");
    await page.locator("#vy").fill("0");
    await page.locator("#vz").fill("0");
    await page.locator("#add").click();
    const firstBody = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return { id: snapshot.bodies[0].id, selectedId: snapshot.selectedId };
    });
    assert.equal(firstBody.selectedId, firstBody.id,
      "Add Body must select the body it creates before playback.");

    await page.locator("#play").click();
    await page.waitForFunction(() => {
      const stepper = window.GravityStepper;
      return window.GravitySimulator.isRunning() &&
        stepper && stepper.stats().completedSteps > 0;
    }, null, { timeout: 30000 });

    const beforeLiveAdd = await page.evaluate(() => ({
      elapsed: window.GravitySimulator.snapshot().elapsedSimulationTime,
      completed: window.GravityStepper.stats().completedSteps
    }));
    await page.locator("#name").fill("Worker add target");
    await page.locator("#x").fill("10000");
    await page.locator("#y").fill("0");
    await page.locator("#z").fill("0");
    await page.locator("#add").click();
    const secondBodyHandle = await page.waitForFunction(() => {
      const snapshot = window.GravitySimulator.snapshot();
      const body = snapshot.bodies.find(item => item.name === "Worker add target");
      return body && snapshot.selectedId === body.id ? { id: body.id } : false;
    }, null, { timeout: 10000 });
    const secondBody = await secondBodyHandle.jsonValue();
    await page.waitForFunction(({ id, elapsed, completed }) => {
      const snapshot = window.GravitySimulator.snapshot();
      const stats = window.GravityStepper.stats();
      return snapshot.bodies.length === 2 &&
        snapshot.elapsedSimulationTime > elapsed &&
        stats.completedSteps > completed &&
        snapshot.selectedId === id &&
        document.querySelector("#sel")?.textContent.includes("Worker add target");
    }, {
      id: secondBody.id,
      elapsed: beforeLiveAdd.elapsed,
      completed: beforeLiveAdd.completed
    }, { timeout: 30000 });
    const liveAddState = await page.evaluate(() => ({
      bodyCount: window.GravitySimulator.snapshot().bodies.length,
      selectedId: window.GravitySimulator.snapshot().selectedId,
      label: document.querySelector("#sel")?.textContent || ""
    }));
    assert.equal(liveAddState.bodyCount, 2,
      "The Add Body button must retain the new body during Worker updates.");
    assert.equal(liveAddState.selectedId, secondBody.id,
      "The newly added body must remain selected after Worker updates.");
    assert(liveAddState.label.includes("Worker add target"),
      "The selected-body panel must show the newly added body after Worker updates.");

    const workerClickCanvas = await page.locator("#c").boundingBox();
    assert(workerClickCanvas && workerClickCanvas.width > 0 && workerClickCanvas.height > 0,
      "The live-selection canvas must have a usable size.");
    const beforeCanvasClick = await page.evaluate(() => ({
      elapsed: window.GravitySimulator.snapshot().elapsedSimulationTime,
      completed: window.GravityStepper.stats().completedSteps
    }));
    await page.mouse.click(
      workerClickCanvas.x + workerClickCanvas.width / 2,
      workerClickCanvas.y + workerClickCanvas.height / 2
    );
    await page.waitForFunction(id =>
      window.GravitySimulator.snapshot().selectedId === id, firstBody.id,
      { timeout: 10000 });
    await page.waitForFunction(({ id, elapsed, completed }) => {
      const snapshot = window.GravitySimulator.snapshot();
      const stats = window.GravityStepper.stats();
      return snapshot.elapsedSimulationTime > elapsed &&
        stats.completedSteps > completed &&
        snapshot.selectedId === id &&
        document.querySelector("#sel")?.textContent.includes("Worker click target");
    }, {
      id: firstBody.id,
      elapsed: beforeCanvasClick.elapsed,
      completed: beforeCanvasClick.completed
    }, { timeout: 30000 });
    await page.locator("#play").click();

    assert.deepEqual(pageErrors, [], "Browser JavaScript errors.");
    const isolationVerification = await page.evaluate(() => ({
      history: JSON.parse(sessionStorage.getItem("__gravitySmokeIsolationHistory") || "[]"),
      crossOriginIsolated: !!window.crossOriginIsolated
    }));
    // Reset and preset replacement deliberately terminate the previous Worker.
    // If its importScripts dependency is still being fetched, Chromium reports the
    // cancelled bridge.js request as ERR_ABORTED; this is not a failed asset response.
    const expectedWorkerCancellations = failedRequests.filter(request => {
      const resource = new URL(request.url).pathname + new URL(request.url).search;
      return request.error === "net::ERR_ABORTED" &&
        (/\/wasm\/physics-worker\.js(?:[?#].*)?$/.test(resource) ||
         /\/wasm\/bridge\.js(?:[?#].*)?$/.test(resource));
    });
    // The first COOP/COEP service-worker takeover reload can cancel either the
    // final bootstrap engine script or an importScripts dependency while the
    // pre-isolation physics Worker is being torn down. Ignore only these exact
    // resource cancellations, and only after verifying the false -> true reload.
    const expectedIsolationReloadCancellations = failedRequests.filter(request => {
      const pathname = new URL(request.url).pathname;
      const verifiedIsolationReload =
        mainFrameNavigations === 2 &&
        isolationVerification.history.length === 2 &&
        isolationVerification.history[0] === false &&
        isolationVerification.history[1] === true &&
        isolationVerification.crossOriginIsolated === true;
      const cancelledEngineBootstrap =
        request.resourceType === "script" && pathname.endsWith("/engine/engine.js");
      const cancelledInitialWorkerDependency =
        request.resourceType === "other" && pathname.endsWith("/physics/merge-overlap.js");
      const cancelledScalarWasmStartup =
        pathname.endsWith("/wasm/dist/gravity-core.wasm") ||
        pathname.endsWith("/wasm/dist/gravity-core.js");
      return request.error === "net::ERR_ABORTED" &&
        request.isNavigationRequest === false &&
        verifiedIsolationReload &&
        (cancelledEngineBootstrap || cancelledInitialWorkerDependency || cancelledScalarWasmStartup);
    });
    const expectedCancellations = expectedWorkerCancellations.concat(expectedIsolationReloadCancellations);
    const unexpectedFailedRequests = failedRequests.filter(request =>
      !expectedCancellations.includes(request)
    );
    assert.deepEqual(unexpectedFailedRequests, [], "Unexpected failed browser requests.");
    if (expectedWorkerCancellations.length) {
      console.log("Ignored expected physics Worker cancellation(s):",
        JSON.stringify(expectedWorkerCancellations));
    }
    if (expectedIsolationReloadCancellations.length) {
      console.log("Ignored engine.js cancellation during verified COI reload:",
        JSON.stringify({ requests: expectedIsolationReloadCancellations,
          mainFrameNavigations, isolationHistory: isolationVerification.history }));
    }
    assert.deepEqual(badScriptResponses, [], "A JavaScript module returned an HTTP error.");

    await page.locator("#panelToggle").click();
    await page.mouse.move(1430, 450);
    await page.waitForTimeout(120);
    const drawerAfterManualClose = await page.evaluate(() => ({
      expanded: document.querySelector("#panelToggle").getAttribute("aria-expanded"),
      collapsed: document.querySelector("#app").classList.contains("panel-collapsed")
    }));
    assert.equal(drawerAfterManualClose.expanded, "false",
      "The drawer must stay closed immediately after a manual close.");
    assert.equal(drawerAfterManualClose.collapsed, true,
      "The app must retain its collapsed desktop state.");
    await page.mouse.move(700, 450);
    await page.mouse.move(1438, 450);
    await page.waitForFunction(() =>
      document.querySelector("#controlsPanel").getBoundingClientRect().width > 300
    );

    // Close after the desktop edge-reveal check, then verify upright and rotated phones.
    await page.locator("#panelToggle").click();
    await page.waitForFunction(() =>
      document.querySelector("#panelToggle").getAttribute("aria-expanded") === "false" &&
      document.querySelector("#app").classList.contains("panel-collapsed")
    );
    const mobileDrawerState = [];
    for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(size);
      await page.waitForFunction(() =>
        document.querySelector("#panelToggle").hidden === false &&
        document.querySelector("#panelToggle").getAttribute("aria-expanded") === "false" &&
        document.querySelector("#controlsPanel").inert === true &&
        document.querySelector("#app").classList.contains("panel-collapsed")
      );
      await page.locator("#panelToggle").click();
      await page.waitForFunction(() =>
        document.querySelector("#panelToggle").getAttribute("aria-expanded") === "true" &&
        document.querySelector("#controlsPanel").inert === false &&
        !document.querySelector("#app").classList.contains("panel-collapsed")
      );
      await page.waitForTimeout(400);
      const state = await page.evaluate(() => {
        const panel = document.querySelector("#controlsPanel");
        const r = panel.getBoundingClientRect();
        const heading = panel.querySelector("h1");
        const headingRect = heading ? heading.getBoundingClientRect() : null;
        const headingStyle = heading ? getComputedStyle(heading) : null;
        const isVisibleInsidePanel = el => {
          if (!el) return false;
          const box = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return style.display !== "none" &&
            style.visibility === "visible" &&
            Number(style.opacity) > 0 &&
            box.width > 0 && box.height > 0 &&
            box.top >= r.top - 1 && box.bottom <= r.bottom + 1 &&
            box.top >= -1 && box.bottom <= innerHeight + 1;
        };
        const toggle = document.querySelector("#panelToggle");
        const tab = toggle.getBoundingClientRect();
        return {
          left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          width: r.width, height: r.height,
          view: [innerWidth, innerHeight],
          expanded: toggle.getAttribute("aria-expanded"),
          inert: panel.inert,
          scrollTop: panel.scrollTop,
          headingText: heading?.textContent?.trim() || "",
          headingVisible: !!headingRect &&
            headingStyle.display !== "none" &&
            headingStyle.visibility === "visible" &&
            Number(headingStyle.opacity) > 0 &&
            headingRect.top >= r.top - 1 &&
            headingRect.bottom <= r.bottom + 1 &&
            headingRect.top >= -1 &&
            headingRect.bottom <= innerHeight + 1,
          panelVisible: getComputedStyle(panel).display !== "none" &&
            getComputedStyle(panel).visibility === "visible" &&
            Number(getComputedStyle(panel).opacity) > 0 &&
            getComputedStyle(panel).pointerEvents === "auto",
          panelScrollable: panel.scrollHeight > panel.clientHeight + 1,
          controlsReachableWhileScrolling: (() => {
            const controls = ["#readme", "#preset", "#play", "#physicsModel"];
            const results = controls.map(selector => {
              const el = panel.querySelector(selector);
              if (!el) return false;
              el.scrollIntoView({block: "nearest"});
              return isVisibleInsidePanel(el);
            });
            panel.scrollTop = 0;
            return results.every(Boolean);
          })(),
          tabWidth: tab.width,
          tabHeight: tab.height,
          arrowCentered: (() => {
            const svg = toggle.querySelector("svg.drawer-chevron");
            const path = svg && svg.querySelector("path");
            if (!svg || !path) return false;
            const icon = svg.getBoundingClientRect();
            const bounds = path.getBBox();
            return Math.abs(icon.left + icon.width / 2 - (tab.left + tab.width / 2)) < 0.1 &&
              Math.abs(icon.top + icon.height / 2 - (tab.top + tab.height / 2)) < 0.1 &&
              Math.abs(bounds.x + bounds.width / 2 - 12) < 0.001 &&
              Math.abs(bounds.y + bounds.height / 2 - 12) < 0.001;
          })(),
          arrowPointsDown: toggle.querySelector("svg.drawer-chevron path")?.getAttribute("d") === "M4 8 L12 16 L20 8",
          arrowText: toggle.textContent,
          arrowSvg: !!toggle.querySelector("svg.drawer-chevron")
        };
      });
      const upright = size.height > size.width;
      const fits = upright
        ? state.width >= size.width - 1 &&
          Math.abs(state.height - size.height * 0.46) < 3 &&
          state.right <= size.width + 1 &&
          state.top >= -1 &&
          state.bottom <= size.height + 1 &&
          state.headingVisible &&
          state.panelVisible &&
          state.panelScrollable &&
          state.controlsReachableWhileScrolling
        : state.width > 250 &&
          state.height >= size.height - 1 &&
          state.right <= size.width + 1;
      assert(fits, "Upright drawer must show visible panel content inside the viewport; rotated drawer must fill the side. " + JSON.stringify(state));
      assert.equal(state.expanded, "true", "The mobile tab must open the drawer.");
      assert.equal(state.inert, false, "The opened mobile drawer must remain interactive.");
      if (!upright) {
        assert.equal(state.arrowSvg, false,
          "Rotated/wide phone mode must retain the original text arrow, not the upright SVG.");
        assert.equal(state.arrowText, "›",
          "Rotated/wide phone mode must show the original right-pointing arrow when open.");
      }
      if (upright) {
        assert(state.tabWidth >= 56 && state.tabWidth <= 72 &&
          state.tabHeight >= 14 && state.tabHeight <= 18 &&
          state.tabHeight <= state.tabWidth * 0.28,
          "The upright mobile tab must be a wide, short handle (56–72px by 14–18px): " + JSON.stringify(state));
        assert(state.arrowCentered && state.arrowPointsDown,
          "The open upright chevron's stroke midpoint must be exactly at the tab's 50%/50% point and point down: " + JSON.stringify(state));
        assert.equal(state.scrollTop, 0,
          "Switching to the upright layout must reset the controls drawer to its start: " + JSON.stringify(state));
        assert(state.headingText.length > 0 && state.headingVisible,
          "The upright drawer must visibly show its controls heading: " + JSON.stringify(state));
        assert(state.panelVisible,
          "The opened upright controls panel itself must be visible and interactive: " + JSON.stringify(state));
        assert(state.panelScrollable,
          "The existing upright drawer must retain its scrollable content: " + JSON.stringify(state));
        assert(state.controlsReachableWhileScrolling,
          "Read me, preset, Play, and physics-model controls must become visible by scrolling within the existing panel: " + JSON.stringify(state));
        assert(Math.abs(state.height - size.height * 0.46) < 3,
          "The existing 46% portrait drawer height must remain unchanged: " + JSON.stringify(state));
      }
      mobileDrawerState.push(state);
      await page.locator("#panelToggle").click();
      await page.waitForFunction(() =>
        document.querySelector("#panelToggle").getAttribute("aria-expanded") === "false" &&
        document.querySelector("#controlsPanel").inert === true &&
        document.querySelector("#app").classList.contains("panel-collapsed")
      );
      if (upright) {
        const pointsUp = await page.evaluate(() =>
          document.querySelector("#panelToggle svg.drawer-chevron path")?.getAttribute("d") === "M4 16 L12 8 L20 16"
        );
        assert(pointsUp, "The closed upright chevron must point up.");
      } else {
        const wideArrow = await page.evaluate(() => ({
          text: document.querySelector("#panelToggle").textContent,
          svg: !!document.querySelector("#panelToggle svg.drawer-chevron")
        }));
        assert.equal(wideArrow.text, "‹", "Rotated/wide phone mode must restore the original left-pointing text arrow when closed.");
        assert.equal(wideArrow.svg, false, "Rotated/wide phone mode must never use the portrait SVG chevron.");
      }
    }

    currentPresetUnderTest = "merge collision and softening behavior";
    const mergeBehaviorSmoke = await page.evaluate(() => {
      const sim = window.GravitySimulator;
      const merge = document.querySelector("#merge");
      const add = document.querySelector("#add");
      const set = (id, value) => { document.querySelector("#" + id).value = String(value); };
      const addBody = (name, mass, x) => {
        set("name", name); set("m", mass); set("x", x); set("y", 0); set("z", 0);
        set("vx", 0); set("vy", 0); set("vz", 0); add.click();
        return sim.snapshot();
      };
      sim.startEmpty("Comet flyby");
      merge.checked = true;
      merge.dispatchEvent(new Event("change", {bubbles:true}));
      addBody("Overlap A", 1, 0);
      const merged = addBody("Overlap B", 2, 0);
      const mergedState = {
        bodyCount:merged.bodies.length,mass:merged.bodies[0]&&merged.bodies[0].m,
        selectedId:merged.selectedId,survivorId:merged.bodies[0]&&merged.bodies[0].id,
        softening:merged.effectiveSoftening
      };

      sim.startEmpty("Comet flyby");
      merge.checked = true;
      merge.dispatchEvent(new Event("change", {bubbles:true}));
      addBody("Near A", 1, 0);
      const near = addBody("Near B", 1, 2.5);
      const nearState = {bodyCount:near.bodies.length,softening:near.effectiveSoftening};

      merge.checked = false;
      merge.dispatchEvent(new Event("change", {bubbles:true}));
      sim.startEmpty("Comet flyby");
      merge.checked = false;
      merge.dispatchEvent(new Event("change", {bubbles:true}));
      addBody("Soft A", 1, 0);
      const soft = addBody("Soft B", 1, 0);
      const softState = {bodyCount:soft.bodies.length,softening:soft.effectiveSoftening};

      sim.startEmpty("Comet flyby");
      merge.checked = false;
      merge.dispatchEvent(new Event("change", {bubbles:true}));
      addBody("Toggle A", 1, 0);
      addBody("Toggle B", 1, 0);
      document.querySelector("#step").click();
      const beforeToggle = sim.snapshot();
      merge.checked = true;
      merge.dispatchEvent(new Event("change", {bubbles:true}));
      const afterToggle = sim.snapshot();
      return {
        mergedState,nearState,softState,
        beforeToggle:{bodyCount:beforeToggle.bodies.length,accelerationIsValid:beforeToggle.accelerationIsValid},
        afterToggle:{bodyCount:afterToggle.bodies.length,accelerationIsValid:afterToggle.accelerationIsValid,softening:afterToggle.effectiveSoftening}
      };
    });
    assert.equal(mergeBehaviorSmoke.mergedState.bodyCount,1,
      "Adding a body exactly on top of another must merge immediately, before any force evaluation.");
    assert.equal(mergeBehaviorSmoke.mergedState.mass,3,
      "Immediate collision merging must preserve total mass.");
    assert.equal(mergeBehaviorSmoke.mergedState.selectedId,mergeBehaviorSmoke.mergedState.survivorId,
      "Selection must follow the survivor when the just-added body is merged.");
    assert.equal(mergeBehaviorSmoke.mergedState.softening,0,
      "Merge-on-collision must use zero Newtonian softening.");
    assert.equal(mergeBehaviorSmoke.nearState.bodyCount,2,
      "Bodies close but outside their physical radii must not be merged.");
    assert.equal(mergeBehaviorSmoke.nearState.softening,0);
    assert.equal(mergeBehaviorSmoke.softState.bodyCount,2,
      "With merging disabled, coincident bodies remain separate under preset softening.");
    assert.equal(mergeBehaviorSmoke.softState.softening,0.04,
      "Turning merging off must restore the preset softening value.");
    assert.equal(mergeBehaviorSmoke.beforeToggle.accelerationIsValid,true,
      "The setup step must establish cached acceleration before the toggle.");
    assert.equal(mergeBehaviorSmoke.afterToggle.bodyCount,1,
      "Enabling merging must immediately resolve overlaps already in the scene.");
    assert.equal(mergeBehaviorSmoke.afterToggle.accelerationIsValid,false,
      "Changing collision mode must invalidate cached acceleration.");
    assert.equal(mergeBehaviorSmoke.afterToggle.softening,0);

    console.log(JSON.stringify({
      result: "PASS",
      startup,
      drawerAfterPointerLeaves,
      drawerAfterManualClose,
      mobileDrawerState,
      threadSwitchSmoke,
      largeBodyThreadSwitchSmoke,
      canvasByPreset,
      browserErrors: pageErrors,
      isolationVerification,
      mainFrameNavigations,
      failedRequests,
      badScriptResponses
    }, null, 2));
  } catch (error) {
    try {
      await page.screenshot({ path: "browser-smoke-failure.png", fullPage: true });
    } catch {}
    console.error("BROWSER SMOKE TEST FAILED");
    console.error(error.stack || error);
    console.error(JSON.stringify({
      pageErrors,
      failedRequests,
      badScriptResponses,
      consoleErrors,
      currentPresetUnderTest,
      browserState: await page.evaluate(() => ({
        selectedValue: document.querySelector("#preset")?.value || "",
        hud: document.querySelector("#hud")?.textContent || "",
        presetOptions: Array.from(document.querySelector("#preset")?.options || []).map(o => ({ value: o.value, label: o.textContent })),
        canvasWidth: document.querySelector("#c")?.width || 0,
        canvasHeight: document.querySelector("#c")?.height || 0
      })).catch(() => null),
      currentUrl: page.url()
    }, null, 2));
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
