const { chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  let browser;
  let page;
  const pageErrors = [];
  const failedRequests = [];
  const scalarWasmReloadCancellations = [];
  const inFlightRequestsByFrame = new Map();
  const requestFrameByRequest = new WeakMap();
  let simulatorFrame = null;
  let iframeTeardownRequests = null;
  // Retain exact request objects from the old iframe until their abort events arrive.
  const verifiedIframeTeardownRequests = new Set();
  const forgetInFlightRequest = request => {
    const requestFrame = requestFrameByRequest.get(request);
    if (!requestFrame) return;
    const frameRequests = inFlightRequestsByFrame.get(requestFrame);
    if (!frameRequests) return;
    frameRequests.delete(request);
    if (!frameRequests.size) inFlightRequestsByFrame.delete(requestFrame);
  };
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
    const inFlightWorkerStartupRequests = new Set();
    const expectedWorkerStartupPaths = new Set([
      "/physics/merge-overlap.js",
      "/wasm/physics-worker.js",
      "/wasm/bridge.js",
      "/wasm/dist/gravity-core.js",
      "/wasm/dist/gravity-core.wasm",
      "/wasm/dist-simd/gravity-core.js",
      "/wasm/dist-simd/gravity-core.wasm"
    ]);
    function isExpectedWorkerStartupRequest(request) {
      if (request.isNavigationRequest()) return false;
      try {
        return expectedWorkerStartupPaths.has(new URL(request.url()).pathname);
      } catch {
        return false;
      }
    }
    page.on("request", request => {
      let requestFrame = null;
      try { requestFrame = request.frame(); } catch {}

      // Track only the known simulator Worker startup assets independently of
      // Playwright's Frame identity. Worker importScripts() requests may have
      // no frame, or a frame object different from the iframe's cached handle.
      if (isExpectedWorkerStartupRequest(request)) {
        inFlightWorkerStartupRequests.add(request);
        if (iframeTeardownRequests) {
          iframeTeardownRequests.add(request);
          verifiedIframeTeardownRequests.add(request);
        }
      }

      if (!requestFrame) return;

      let frameRequests = inFlightRequestsByFrame.get(requestFrame);
      if (!frameRequests) {
        frameRequests = new Set();
        inFlightRequestsByFrame.set(requestFrame, frameRequests);
      }
      frameRequests.add(request);
      requestFrameByRequest.set(request, requestFrame);
      if (iframeTeardownRequests && requestFrame === simulatorFrame) {
        iframeTeardownRequests.add(request);
        verifiedIframeTeardownRequests.add(request);
      }
    });
    page.on("requestfinished", request => {
      forgetInFlightRequest(request);
      inFlightWorkerStartupRequests.delete(request);
      verifiedIframeTeardownRequests.delete(request);
      if (iframeTeardownRequests) iframeTeardownRequests.delete(request);
    });
    page.on("requestfailed", request => {
      const url = request.url();
      const error = request.failure()?.errorText || "request failed";
      let pathname = "";
      try { pathname = new URL(url).pathname; } catch {}

      // Suppress only an ERR_ABORTED startup-resource request tied to this exact
      // simulator iframe's explicit reload. Keep request identities until their
      // completion/failure events arrive, even if the iframe's load event wins
      // the race and the reload-tracking window has already closed.
      const verifiedIframeTeardown =
        error === "net::ERR_ABORTED" &&
        verifiedIframeTeardownRequests.has(request) &&
        !request.isNavigationRequest() &&
        expectedWorkerStartupPaths.has(pathname);

      forgetInFlightRequest(request);
      inFlightWorkerStartupRequests.delete(request);
      verifiedIframeTeardownRequests.delete(request);
      if (iframeTeardownRequests) iframeTeardownRequests.delete(request);
      if (verifiedIframeTeardown) return;
      if (error === "net::ERR_ABORTED" &&
          !request.isNavigationRequest() &&
          pathname === "/wasm/dist/gravity-core.wasm") {
        scalarWasmReloadCancellations.push({ url, error });
        return;
      }
      failedRequests.push({ url, error });
    });

    const url = process.env.USER_PRESETS_TEST_URL || "http://127.0.0.1:8000/tests/user-presets.html";
    const response = await page.goto(url, { waitUntil: "load" });
    assert(response && response.ok(), "User-presets test page did not return HTTP success.");

    const simulatorElement = await page.locator("#simulator").elementHandle();
    assert(simulatorElement, "User-presets test page did not create its simulator iframe.");
    simulatorFrame = await simulatorElement.contentFrame();
    assert(simulatorFrame, "Simulator iframe did not create a browser frame.");

    await page.exposeFunction("__beginSimulatorIframeReload", () => {
      if (!simulatorFrame || simulatorFrame.isDetached()) {
        throw new Error("Cannot verify teardown: simulator iframe is detached.");
      }
      if (iframeTeardownRequests !== null) {
        throw new Error("A simulator iframe teardown is already being tracked.");
      }
      iframeTeardownRequests = new Set(inFlightRequestsByFrame.get(simulatorFrame) || []);
      // Worker importScripts() requests may not have a Playwright Frame.
      // Carry their known startup-resource requests into the same verified
      // teardown set when the explicit iframe reload begins.
      inFlightWorkerStartupRequests.forEach(request => iframeTeardownRequests.add(request));
      iframeTeardownRequests.forEach(request => verifiedIframeTeardownRequests.add(request));
    });
    await page.exposeFunction("__endSimulatorIframeReload", () => {
      iframeTeardownRequests = null;
    });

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
    if (scalarWasmReloadCancellations.length) {
      let isolationState = null;
      let verifiedCoiReload = false;
      try {
        isolationState = await simulatorFrame.evaluate(() => ({
          crossOriginIsolated: window.crossOriginIsolated === true,
          serviceWorkerControlled: !!(navigator.serviceWorker && navigator.serviceWorker.controller)
        }));
        // A request for /wasm/dist/gravity-core.wasm belongs to the scalar,
        // non-isolated runtime. Once this exact iframe is isolated and
        // controlled by the COI service worker, any such ERR_ABORTED request
        // is the stale scalar-Wasm fetch canceled during the COI takeover.
        verifiedCoiReload = isolationState.crossOriginIsolated &&
          isolationState.serviceWorkerControlled;
      } catch {}
      if (verifiedCoiReload) {
        console.log("Ignored scalar Wasm download abort from the pre-isolation document after verified COI service-worker control:",
          JSON.stringify({ requests: scalarWasmReloadCancellations, isolationState }));
      } else {
        failedRequests.push(...scalarWasmReloadCancellations);
      }
    }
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
