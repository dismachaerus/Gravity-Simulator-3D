"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright");

const BASE_URL = process.env.SMOKE_URL || "http://127.0.0.1:8000/";
const TEST_URL = new URL("wasm/test-drive.html", BASE_URL).toString();

(async function main() {
  const browser = await chromium.launch({ headless:true });
  const page = await browser.newPage({ viewport:{width:1440,height:1000} });
  const errors = [];
  const failed = [];
  page.on("pageerror", error => errors.push(error.stack || error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("requestfailed", request => failed.push({
    url:request.url(),
    error:request.failure() && request.failure().errorText
  }));

  try {
    const response = await page.goto(TEST_URL,{waitUntil:"networkidle",timeout:60000});
    assert(response && response.ok(),
      "Test-drive page failed to load: " + (response ? response.status() : "no response"));

    await page.waitForFunction(() =>
      document.querySelector("#status") &&
      document.querySelector("#status").textContent.startsWith("Ready"),
      null,{timeout:30000}
    );

    const start = await page.evaluate(() => ({
      title:document.title,
      bodyCount:window.SOLAR_SYSTEM_EPHEMERIS.bodies.length,
      moons:window.SOLAR_SYSTEM_EPHEMERIS.bodies.filter(b => b.kind === "moon").length,
      planets:window.SOLAR_SYSTEM_EPHEMERIS.bodies.filter(b => b.kind === "planet").length,
      zonalSources:Object.keys(window.GravitySimulatorPresets[
        "Solar System (24 Dec 2026)"
      ].createBodies({
        mk:(name,m,x,y,vx,vy,hue,z,vz,visualRadius) =>
          ({name,m,x,y,z,vx,vy,vz,visualRadius})
      }).filter(b => b.zonalGravity).reduce((out,b) => {
        out[b.name] = true; return out;
      },{})).length
    }));
    assert.equal(start.bodyCount,64,"Expected the full 64-body system.");
    assert.equal(start.moons,55,"Expected all 55 moons.");
    assert.equal(start.planets,8,"Expected all 8 planets.");
    assert.equal(start.zonalSources,8,"Expected all eight J2/J4/J6 sources.");

    await page.locator("#steps").fill("1");
    await page.locator("#warmup").fill("0");
    await page.locator("#substeps").selectOption("64");
    await page.locator("#variant").selectOption("simd");
    await page.locator("#runAll").click();

    await page.waitForFunction(() =>
      document.querySelector("#status").textContent.startsWith("Test complete"),
      null,{timeout:180000}
    );

    const result = await page.evaluate(() => ({
      status:document.querySelector("#status").textContent,
      rows:Array.from(document.querySelectorAll("#results tr")).map(row =>
        Array.from(row.cells).map(cell => cell.textContent.trim())
      ),
      log:document.querySelector("#log").textContent
    }));
    assert.equal(result.rows.length,3,"Expected results for all three KDK engines.");
    for (const row of result.rows) {
      assert(row[1] !== "—" && row[2] !== "—","Engine timings are missing.");
    }
    assert.deepEqual(errors,[],"Browser JavaScript or console errors occurred.");
    assert.deepEqual(failed,[],"One or more test-drive resources failed to load.");
    console.log(JSON.stringify({start,result},null,2));
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
