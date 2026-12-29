const { chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  let browser;
  let page;
  const pageErrors = [];
  const failedRequests = [];
  try {
    browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
    page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.on("pageerror", error => pageErrors.push(error.stack || error.message));
    page.on("requestfailed", request => {
      const url = request.url();
      const error = request.failure()?.errorText || "request failed";
      // The test intentionally reloads its simulator iframe several times.
      // Chromium may report cancellation of the old iframe's Worker or a
      // startup script as ERR_ABORTED while that document is torn down.
      // Ignore only these known navigation-cancellation requests.
      if (error === "net::ERR_ABORTED" &&
          (url.endsWith("/wasm/physics-worker.js") ||
           url.endsWith("/physics/merge-overlap.js"))) return;
      failedRequests.push({ url, error });
    });

    const url = process.env.USER_PRESETS_TEST_URL || "http://127.0.0.1:8000/tests/user-presets.html";
    const response = await page.goto(url, { waitUntil: "load" });
    assert(response && response.ok(), "User-presets test page did not return HTTP success.");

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
    assert.deepEqual(failedRequests, [], "Failed browser requests: " + JSON.stringify(failedRequests));
    console.log(JSON.stringify({ result: "PASS", checks: details.split("\n").filter(Boolean).length }, null, 2));
  } catch (error) {
    if (page) {
      await page.screenshot({ path: "user-presets-test-failure.png", fullPage: true }).catch(() => {});
    }
    console.error("USER PRESETS BROWSER TEST FAILED");
    console.error(error.stack || error);
    console.error(JSON.stringify({ pageErrors, failedRequests }, null, 2));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
