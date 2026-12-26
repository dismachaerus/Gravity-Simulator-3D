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
    const nativeBeginPath = CanvasRenderingContext2D.prototype.beginPath;
    const nativeFill = CanvasRenderingContext2D.prototype.fill;
    window.__gravityBodyArcCount = 0;
    window.__gravityBodyDiscs = [];
    CanvasRenderingContext2D.prototype.beginPath = function (...args) {
      this.__gravityLastBodyArc = null;
      return nativeBeginPath.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...rest) {
      if (Number.isFinite(radius) && radius >= 2.5) window.__gravityBodyArcCount++;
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

    // Verify mass-box values reach the Newtonian force model unchanged, and
    // verify an Earth-mass added body has Earth's physical radius/collision size.
    currentPresetUnderTest = "Solar System added-body mass and radius";
    await page.locator("#preset").selectOption({ label: "Preset: Solar System (24 Dec 2026)" });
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
      JSON.stringify(moonTierUi.buttons) === JSON.stringify(["20", "40", "55"]),
      "Solar System moon-tier controls must be visible and contain 20/40/55 buttons: " + JSON.stringify(moonTierUi));
    const moonColorsByTier = {};
    async function captureMoonColors(tier) {
      moonColorsByTier[tier] = await page.evaluate(() => {
        const definition = window.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
        const bodies = definition.createBodies({
          mk(name, mass, x, y, vx, vy, hue, z, vz, visualRadius) {
            return { name, m: mass, x, y, z, vx, vy, vz, visualRadius };
          }
        });
        return bodies.filter(body => body.moon).map(body => ({
          name: body.name,
          hue: body.hue,
          saturation: body.colorSaturation,
          lightness: body.colorLightness
        }));
      });
    }
    await page.locator(".solar-system-moon-tiers button").nth(0).click();
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("29 bodies"));
    await captureMoonColors("Light");
    await page.locator(".solar-system-moon-tiers button").nth(1).click();
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("49 bodies"));
    await captureMoonColors("Medium");
    await page.locator(".solar-system-moon-tiers button").nth(2).click();
    await page.waitForFunction(() => (document.querySelector("#hud")?.textContent || "").includes("64 bodies"));
    await captureMoonColors("Heavy");

    const expectedMoonCounts = { Light: 20, Medium: 40, Heavy: 55 };
    const stableMoonColors = {};
    for (const tier of ["Light", "Medium", "Heavy"]) {
      const entries = moonColorsByTier[tier];
      assert.equal(entries.length, expectedMoonCounts[tier],
        tier + " tier must assign colours to exactly " + expectedMoonCounts[tier] + " moons.");
      for (const entry of entries) {
        const color = { hue: entry.hue, saturation: entry.saturation, lightness: entry.lightness };
        if (stableMoonColors[entry.name]) {
          assert.deepEqual(color, stableMoonColors[entry.name],
            entry.name + " must keep the same body/trail colour in every moon tier.");
        } else {
          stableMoonColors[entry.name] = color;
        }
      }
    }
    assert.equal(Object.keys(stableMoonColors).length, 55,
      "All 55 Solar System moons must have stable colour assignments.");
    console.log("Solar System moon-tier controls and stable moon colours:",
      JSON.stringify({ controls: moonTierUi, colourCount: Object.keys(stableMoonColors).length }));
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
    const earthInitialState = await page.evaluate(() => {
      const earth = window.SOLAR_SYSTEM_EPHEMERIS.bodies.find(body => body.name === "Earth");
      return { x: earth.x, y: earth.y, z: earth.z };
    });
    await page.locator("#m").fill("24");
    await page.locator("#name").fill("Entered mass probe");
    await page.locator("#x").fill(String(earthInitialState.x + 1));
    await page.locator("#y").fill(String(earthInitialState.y));
    await page.locator("#z").fill(String(earthInitialState.z));
    await page.locator("#vx").fill("0");
    await page.locator("#vy").fill("0");
    await page.locator("#vz").fill("0");
    await page.locator("#add").click();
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
    await page.locator("#preset").selectOption({ label: "Preset: Sun – Earth – Moon (23 Dec 2026)" });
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
    await page.waitForTimeout(120);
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
