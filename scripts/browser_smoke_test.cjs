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
    const nativeArc = CanvasRenderingContext2D.prototype.arc;
    window.__gravityBodyArcCount = 0;
    CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...rest) {
      if (Number.isFinite(radius) && radius >= 2.5) window.__gravityBodyArcCount++;
      return nativeArc.call(this, x, y, radius, ...rest);
    };
  });

  page.on("pageerror", error => pageErrors.push(error.stack || error.message));
  page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
  page.on("requestfailed", request => failedRequests.push({
    url: request.url(),
    error: request.failure()?.errorText || "request failed"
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

    const startup = await page.evaluate(() => ({
      canvas: {
        width: document.querySelector("#c")?.width || 0,
        height: document.querySelector("#c")?.height || 0,
        cssWidth: document.querySelector("#c")?.getBoundingClientRect().width || 0,
        cssHeight: document.querySelector("#c")?.getBoundingClientRect().height || 0
      },
      loadedPresetNames: Object.keys(window.GravitySimulatorPresets || {}),
      manifest: window.GRAVITY_SIMULATOR_SCRIPT_FILES || [],
      hud: document.querySelector("#hud")?.textContent || ""
    }));

    assert(startup.canvas.width > 0 && startup.canvas.height > 0, "Canvas has no drawing surface.");
    assert(startup.canvas.cssWidth > 0 && startup.canvas.cssHeight > 0, "Canvas has no visible CSS size.");
    assert.equal(startup.loadedPresetNames.length, 7, "Expected all seven presets to register.");
    assert.equal(startup.manifest.at(-1), "engine/engine.js", "Engine must load last.");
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
      const selectedValue = await page.locator("#preset").selectOption({ label: "Preset: " + name });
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

    await page.locator("#readme").click();
    assert.equal(await page.locator("#readmeDialog").evaluate(el => el.open), true,
      "Read-me dialog did not open.");
    await page.locator("#closeReadme").click();
    assert.equal(await page.locator("#readmeDialog").evaluate(el => el.open), false,
      "Read-me dialog did not close.");

    assert.deepEqual(pageErrors, [], "Browser JavaScript errors.");
    assert.deepEqual(failedRequests, [], "Failed browser requests.");
    assert.deepEqual(badScriptResponses, [], "A JavaScript module returned an HTTP error.");

    console.log(JSON.stringify({
      result: "PASS",
      startup,
      canvasByPreset,
      browserErrors: pageErrors,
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
