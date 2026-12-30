const { chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  let browser;
  let page;
  const pageErrors = [];
  let simulatorFrame = null;
  try {
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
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
    // This test deliberately reloads the simulator iframe to verify preset persistence.
    // Chromium can report ERR_ABORTED for requests owned by the document being replaced.
    // Request-lifecycle checks belong to the dedicated browser/physics smoke tests;
    // this feature test focuses on preset behavior and genuine page JavaScript errors.

    const url = process.env.USER_PRESETS_TEST_URL || "http://127.0.0.1:8000/tests/user-presets.html";
    const response = await page.goto(url, { waitUntil: "load" });
    assert(response && response.ok(), "User-presets test page did not return HTTP success.");

    const simulatorElement = await page.locator("#simulator").elementHandle();
    assert(simulatorElement, "User-presets test page did not create its simulator iframe.");
    simulatorFrame = await simulatorElement.contentFrame();
    assert(simulatorFrame, "Simulator iframe did not create a browser frame.");

    // Keep the reload hooks expected by the fixture. The feature test no longer
    // attempts to classify resource aborts from the document being replaced.
    await page.exposeFunction("__beginSimulatorIframeReload", () => {});
    await page.exposeFunction("__endSimulatorIframeReload", () => {});

    await page.waitForFunction(() => {
      const button = document.querySelector("#run-tests");
      return button && !button.disabled &&
        (document.querySelector("#ready")?.textContent || "").includes("ready");
    }, null, { timeout: 30000 });

    await page.locator("#run-tests").click();
    await page.waitForFunction(() => {
      const result = document.querySelector("#test-results")?.dataset.result;
      return result === "pass" || result === "fail";
    }, null, { timeout: 60000 });

    const result = await page.locator("#test-results").getAttribute("data-result");
    const report = await page.locator("#test-results").innerText();
    const details = await page.locator("#test-log").innerText().catch(() => "");
    console.log(report);
    console.log(details);

    assert.equal(result, "pass", report + "\n" + details);
    assert.deepEqual(pageErrors, [], "Browser JavaScript errors: " + JSON.stringify(pageErrors));
    console.log(JSON.stringify({ result: "PASS", checks: details.split("\n").filter(Boolean).length }, null, 2));
  } catch (error) {
    if (page) {
      await page.screenshot({ path: "user-presets-test-failure.png", fullPage: true }).catch(() => {});
    }
    console.error("USER PRESETS BROWSER TEST FAILED");
    console.error(error.stack || error);
    console.error(JSON.stringify({ pageErrors }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
