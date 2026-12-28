"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8765/";
const TEST_URL = new URL("wasm/test-drive.html", BASE_URL).toString();

(async function main() {
  const browser = await chromium.launch({ headless:true });
  const page = await browser.newPage({ viewport:{width:1440,height:1000} });
  const errors = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });

  async function pause() {
    const play = page.locator("#play");
    if ((await play.textContent()).trim() === "Pause") await play.click();
  }

  async function stepAndCheck(expectedModel) {
    await pause();
    const before = await page.evaluate(() => window.GravitySimulator.snapshot().elapsedSimulationTime);
    await page.locator("#step").click();
    await page.waitForFunction(previous =>
      window.GravitySimulator.snapshot().elapsedSimulationTime > previous,
      before, { timeout:30000 }
    );
    const state = await page.evaluate(() => {
      const snapshot = window.GravitySimulator.snapshot();
      return {
        preset: snapshot.presetName,
        model: snapshot.physicsModel,
        bodyCount: snapshot.bodies.length,
        finite: snapshot.bodies.every(body =>
          ["x","y","z","vx","vy","vz","ax","ay","az"].every(key => Number.isFinite(body[key]))
        ),
        time: snapshot.elapsedSimulationTime
      };
    });
    assert.equal(state.model, expectedModel, "Unexpected active physics model.");
    assert.equal(state.bodyCount, 64, "The Solar System test must retain all 64 bodies.");
    assert.equal(state.finite, true, "The simulator produced a non-finite body state.");
    return state;
  }

  async function compareAndRead() {
    const output = page.locator("#backendBenchmarkResult");
    const previous = await output.textContent();
    await page.locator("#compareBackends").click();
    await page.waitForFunction(previousText =>
      document.querySelector("#backendBenchmarkResult").textContent !== previousText,
      previous, { timeout:30000 }
    );
    await page.waitForFunction(() =>
      document.querySelector("#backendBenchmarkResult").textContent.includes("Maximum final-state difference"),
      null, { timeout:90000 }
    );
    return output.textContent();
  }

  function assertBenchmarkResult(output, expectedModel) {
    assert.match(output, new RegExp(expectedModel));
    const javascriptMs = Number((output.match(/JavaScript KDK: ([0-9.]+) ms/) || [])[1]);
    const wasmMs = Number((output.match(/(?:SIMD|SCALAR) Wasm KDK: ([0-9.]+) ms/) || [])[1]);
    const maxDifference = Number((output.match(/Maximum final-state difference: ([0-9.eE+-]+) absolute/) || [])[1]);
    assert(Number.isFinite(javascriptMs) && javascriptMs > 0,
      "JavaScript kernel timing must be a positive finite number.");
    assert(Number.isFinite(wasmMs) && wasmMs > 0,
      "WebAssembly kernel timing must be a positive finite number.");
    assert(Number.isFinite(maxDifference) && maxDifference < 1e-4,
      "The equal-scheme final-state difference exceeded the browser smoke-test tolerance: " + maxDifference);
  }

  try {
    const response = await page.goto(TEST_URL, { waitUntil:"networkidle", timeout:60000 });
    assert(response && response.ok(),
      "Simulator test page failed to load: " + (response ? response.status() : "no response"));

    await page.waitForFunction(() => window.GravitySimulator &&
      document.querySelector("#wasmBackendStatus") &&
      document.querySelector("#wasmBackendStatus").textContent.includes("ready"),
      null, { timeout:90000 }
    );

    assert.equal(await page.locator("#c").isVisible(), true, "The 3D simulation canvas is missing.");
    assert.equal(await page.locator("#numericalBackend").inputValue(), "wasm");
    await page.locator("#preset").selectOption({ label:"Solar System (24 Dec 2026)" });

    const fullTier = page.locator(".solar-system-moon-tiers button").filter({ hasText:"55" });
    await fullTier.waitFor({ state:"visible", timeout:30000 });
    if (await fullTier.getAttribute("aria-pressed") !== "true") await fullTier.click();

    await page.waitForFunction(() => window.GravitySimulator.snapshot().bodies.length === 64,
      null, { timeout:30000 }
    );

    await page.locator("#wasmSubsteps").selectOption("64");
    await page.locator("#physicsModel").selectOption("newtonian");
    assert.equal(await page.locator("#wasmSubsteps").inputValue(), "64");
    assert.equal(await page.locator("#wasmSubsteps").isDisabled(), false);
    const newtonian = await stepAndCheck("newtonian");

    await page.locator("#physicsModel").selectOption("eih1pn");
    assert.equal(await page.locator("#wasmSubsteps").inputValue(), "8", "EIH must use eight KDK substeps.");
    assert.equal(await page.locator("#wasmSubsteps").isDisabled(), true, "EIH substeps must be fixed at eight.");
    await page.locator("#wasmIterations").selectOption("2");
    const eihTwo = await stepAndCheck("eih1pn");

    await page.locator("#wasmIterations").selectOption("3");
    const eihThree = await stepAndCheck("eih1pn");

    await page.locator("#numericalBackend").selectOption("javascript");
    await page.waitForFunction(() =>
      document.querySelector("#wasmBackendStatus").textContent.includes("JavaScript KDK reference ready")
    );

    const javascriptIntegrators = await page.evaluate(() => ({
      newtonian:window.GravityPhysicsModels.newtonian.integrator,
      eih:window.GravityPhysicsModels.eih1pn.integrator
    }));
    assert.equal(javascriptIntegrators.newtonian, "testNewtonianKDK",
      "JavaScript Newtonian must use the test KDK integrator.");
    assert.equal(javascriptIntegrators.eih, "testEihKDK",
      "JavaScript EIH must use the matching implicit KDK integrator.");

    const javascriptEihThree = await stepAndCheck("eih1pn");
    const compareEihThree = await compareAndRead();
    assert.match(compareEihThree, /EIH 1PN KDK \(3 Picard iterations\)/);
    assert.match(compareEihThree, /8 KDK substeps/);
    assert.match(compareEihThree, /identical cloned states/);
    assertBenchmarkResult(compareEihThree, "EIH 1PN KDK \\(3 Picard iterations\\)");

    await page.locator("#wasmIterations").selectOption("2");
    const compareEihTwo = await compareAndRead();
    assert.match(compareEihTwo, /EIH 1PN KDK \(2 Picard iterations\)/);
    assertBenchmarkResult(compareEihTwo, "EIH 1PN KDK \\(2 Picard iterations\\)");

    await page.locator("#physicsModel").selectOption("newtonian");
    assert.equal(await page.locator("#wasmSubsteps").inputValue(), "64", "Returning to Newtonian must restore 64 substeps.");
    assert.equal(await page.locator("#wasmSubsteps").isDisabled(), false);
    const compareNewtonian = await compareAndRead();
    assert.match(compareNewtonian, /Newtonian KDK/);
    assert.match(compareNewtonian, /64 KDK substeps/);
    assertBenchmarkResult(compareNewtonian, "Newtonian KDK");

    await page.locator("#numericalBackend").selectOption("wasm");
    await page.waitForFunction(() =>
      document.querySelector("#wasmBackendStatus").textContent.includes("ready"),
      null, { timeout:90000 }
    );

    assert.deepEqual(errors, [], "Browser errors occurred.");
    console.log(JSON.stringify({
      newtonian, eihTwo, eihThree, javascriptEihThree,
      compareNewtonian, compareEihTwo, compareEihThree, errors
    }, null, 2));
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
