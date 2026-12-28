const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];

  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("requestfailed", request => failedRequests.push({
    url: request.url(), error: request.failure()?.errorText
  }));

  try {
    const target = new URL("physics-test.html", BASE_URL).toString();
    const response = await page.goto(target, { waitUntil: "domcontentloaded" });
    assert(response && response.ok(), "Physics test page did not return HTTP success.");

    await page.waitForFunction(() => {
      const snapshot = window.GravitySimulator && window.GravitySimulator.snapshot();
      return snapshot && snapshot.presetName === "Solar System (24 Dec 2026)" &&
        snapshot.bodies.length === 64 && document.querySelector("#physicsModel")?.value === "newtonian";
    }, null, { timeout: 20000 });

    const startup = await page.evaluate(() => ({
      presetName: window.GravitySimulator.snapshot().presetName,
      physicsModel: window.GravitySimulator.snapshot().physicsModel,
      bodyCount: window.GravitySimulator.snapshot().bodies.length,
      playLabel: document.querySelector("#play").textContent.trim()
    }));
    assert.equal(startup.presetName, "Solar System (24 Dec 2026)");
    assert.equal(startup.physicsModel, "newtonian");
    assert.equal(startup.bodyCount, 64);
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

    await page.locator("#physicsModel").selectOption("eih1pn");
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
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        bodies: snapshot.bodies.map(b => ({
          x:b.x,y:b.y,z:b.z,vx:b.vx,vy:b.vy,vz:b.vz,ax:b.ax,ay:b.ay,az:b.az
        }))
      };
    });
    assert.equal(stepped.physicsModel, "eih1pn");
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
        elapsedSimulationTime: snapshot.elapsedSimulationTime,
        presetName: snapshot.presetName,
        bodyCount: snapshot.bodies.length
      };
    });
    assert.equal(reset.physicsModel, "eih1pn", "Reset must retain the selected engine.");
    assert.equal(reset.elapsedSimulationTime, 0, "Reset must restore the preset's initial time.");
    assert.equal(reset.presetName, "Solar System (24 Dec 2026)");
    assert.equal(reset.bodyCount, 64);
    assert.equal((await page.locator("#play").textContent()).trim(), "Pause",
      "Reset should retain the simulator's existing auto-play behaviour.");

    assert.deepEqual(pageErrors, [], "Physics test page raised a browser JavaScript error.");
    assert.deepEqual(consoleErrors, [], "Physics test page logged a browser console error.");
    assert.deepEqual(failedRequests, [], "Physics test page had failed resource requests.");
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
