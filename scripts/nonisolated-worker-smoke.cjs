const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 }
  });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];

  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });

  try {
    const response = await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
    assert(response && response.ok(), "Page request did not return HTTP success.");

    await page.waitForFunction(() => {
      const simulator = window.GravitySimulator;
      return window.crossOriginIsolated === false &&
        simulator && simulator.executionBackend &&
        simulator.executionBackend() === "wasm-worker" &&
        simulator.snapshot().bodies.length === 64 &&
        simulator.snapshot().elapsedSimulationTime > 0;
    }, null, { timeout: 45000 });

    const startup = await page.evaluate(() => ({
      isolated: window.crossOriginIsolated,
      backend: window.GravitySimulator.executionBackend(),
      bodyCount: window.GravitySimulator.snapshot().bodies.length,
      threadsDisabled: document.querySelector("#cpuThreads")?.disabled
    }));
    assert.equal(startup.isolated, false, "The test must run without cross-origin isolation.");
    assert.equal(startup.backend, "wasm-worker",
      "Without isolation, the scalar WebAssembly Worker must run instead of main-thread JavaScript.");
    assert.equal(startup.bodyCount, 64);
    assert.equal(startup.threadsDisabled, true,
      "The manual pthread selector must be disabled when isolation is unavailable.");

    // Production desktop controls now start collapsed. Reveal the drawer
    // through the real right-edge gesture before exercising its controls.
    await page.mouse.move(1438, 450);
    await page.waitForFunction(() =>
      document.querySelector("#controlsPanel").getBoundingClientRect().width > 300,
      null, { timeout: 5000 }
    );
    await page.locator("#play").click();
    await page.waitForFunction(() =>
      document.querySelector("#play")?.textContent.trim() === "Play"
    );

    const before = await page.evaluate(() => window.GravitySimulator.snapshot().bodies.length);
    await page.locator("#name").fill("nonisolated-worker-probe");
    await page.locator("#x").fill("200000");
    await page.locator("#add").click();
    await page.waitForFunction(count =>
      window.GravitySimulator.snapshot().bodies.length === count + 1, before
    );
    const selected = await page.locator("#sel").textContent();
    assert(selected.includes("nonisolated-worker-probe"),
      "Add Body did not select the newly created body.");

    assert.deepEqual(pageErrors, [], "The non-isolated page raised a browser JavaScript error.");
    assert.deepEqual(consoleErrors, [], "The non-isolated page logged a browser console error.");
    console.log("Non-isolated scalar Worker smoke test passed:", JSON.stringify({
      ...startup,
      addedBody: true,
      selectedBody: true
    }));
  } finally {
    await context.close();
    await browser.close();
  }
})().catch(error => {
  console.error("NON-ISOLATED WORKER SMOKE TEST FAILED");
  console.error(error);
  process.exitCode = 1;
});
