(function (root) {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var attempts = 0;
  var bridges = Object.create(null);
  var bridgePromises = Object.create(null);
  var activeBridge = null;
  var wasmEnabled = false;
  var models = null;
  var original = null;

  function status(message, isError) {
    var node = $("wasmBackendStatus");
    if (!node) return;
    node.textContent = message;
    node.style.color = isError ? "#ff9aaa" : "#b8eaff";
  }

  function loadScript(path) {
    return new Promise(function (resolve, reject) {
      var url = new URL(path, document.baseURI).href;
      var existing = Array.prototype.find.call(document.scripts, function (script) {
        return script.src === url;
      });
      if (existing && existing.dataset.loaded === "true") {
        resolve();
        return;
      }
      var script = existing || document.createElement("script");
      script.async = true;
      script.src = url;
      script.onload = function () {
        script.dataset.loaded = "true";
        resolve();
      };
      script.onerror = function () {
        reject(new Error("Could not load " + path + "."));
      };
      if (!existing) document.head.appendChild(script);
    });
  }

  function getBridge(variant) {
    if (bridges[variant]) return Promise.resolve(bridges[variant]);
    if (bridgePromises[variant]) return bridgePromises[variant];

    bridgePromises[variant] = (async function () {
      if (typeof root.createGravityWasmBridge !== "function") {
        await loadScript("bridge.js");
      }
      var folder = variant === "simd" ? "dist-simd" : "dist";
      await loadScript(folder + "/gravity-core.js");
      var factory = root.createGravityWasm;
      if (typeof factory !== "function") {
        throw new Error("The Emscripten loader did not expose its module factory.");
      }
      var module = await factory({
        locateFile: function (path) {
          return new URL(folder + "/" + path.split("/").pop(), document.baseURI).href;
        }
      });
      var bridge = root.createGravityWasmBridge(module);
      bridges[variant] = bridge;
      return bridge;
    })().catch(function (error) {
      delete bridgePromises[variant];
      throw error;
    });

    return bridgePromises[variant];
  }

  function pauseSimulation() {
    var play = $("play");
    var wasRunning = !!play && play.textContent.trim() === "Pause";
    if (wasRunning) play.click();
    return wasRunning;
  }

  function resumeSimulation(wasRunning) {
    var play = $("play");
    if (wasRunning && play && play.textContent.trim() === "Play") play.click();
  }

  function invalidateApplicationAcceleration() {
    var model = $("physicsModel");
    if (model) model.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function setModelIntegrators(useWasm) {
    if (!models) return;
    if (useWasm) {
      models.newtonian.integrator = "wasmNewtonianKDK";
      models.eih1pn.integrator = "wasmEihKDK";
    } else {
      if (original.newtonian.hasOwnProperty) {
        models.newtonian.integrator = original.newtonian.integrator;
      } else {
        delete models.newtonian.integrator;
      }
      models.eih1pn.integrator = original.eih1pn.integrator;
    }
  }

  function physicsContext(bodies, snapshot) {
    var presets = root.GravitySimulatorPresets || {};
    var definition = presets[snapshot.presetName];
    if (!definition) {
      Object.keys(presets).some(function (key) {
        if (presets[key] && presets[key].name === snapshot.presetName) {
          definition = presets[key];
          return true;
        }
        return false;
      });
    }
    if (!definition || !definition.settings) {
      throw new Error("Could not read the active preset's physical settings.");
    }
    var settings = definition.settings;
    var physics = settings.physics || {};
    var G = Number.isFinite(+physics.G) ? +physics.G : 1;
    var softening = Number.isFinite(+physics.softening) ? +physics.softening : 0;
    var model = models[snapshot.physicsModel];
    var speedOfLight = 1000;

    if (snapshot.physicsModel === "eih1pn") {
      if (!model || typeof model.speedOfLightFor !== "function") {
        throw new Error("The JavaScript EIH model did not expose its speed-of-light setting.");
      }
      speedOfLight = model.speedOfLightFor({
        bodies: bodies,
        G: G,
        softening: softening,
        settings: { zonalHarmonics: snapshot.zonalHarmonics === true },
        units: settings.units || {}
      });
    }

    return {
      G: G,
      softening: softening,
      speedOfLight: speedOfLight,
      zonalHarmonics: snapshot.zonalHarmonics === true
    };
  }

  function wasmAdvance(q, modelName) {
    if (!wasmEnabled || !activeBridge) {
      throw new Error("The C++/WebAssembly backend is not ready.");
    }
    var substeps = Number($("wasmSubsteps").value);
    var iterations = Number($("wasmIterations").value);
    if (!Number.isInteger(substeps) || substeps < 1) {
      throw new Error("Choose a positive integer KDK substep count.");
    }
    var dt = q.timeStep / substeps;

    for (var k = 0; k < substeps; k++) {
      if (k > 0) q.collide();
      var bodies = q.getBodies();
      if (!q.accelerationIsValid()) q.computeAccelerations();

      var snapshot = root.GravitySimulator.snapshot();
      var physical = physicsContext(bodies, snapshot);
      var options = {
        bodies: bodies,
        timeStep: dt,
        G: physical.G,
        softening: physical.softening,
        zonalHarmonics: physical.zonalHarmonics,
        accelerationIsValid: q.accelerationIsValid()
      };

      if (modelName === "newtonian") {
        activeBridge.advanceNewtonianSubstep(options);
      } else {
        options.speedOfLight = physical.speedOfLight;
        options.fixedPointIterations = iterations;
        activeBridge.advanceEihKdkSubstep(options);
      }
    }
  }

  function syncTestPanel() {
    var eih = $("physicsModel").value === "eih1pn";
    $("wasmIterationsWrap").style.display = eih ? "" : "none";
    var backend = $("numericalBackend").value;
    if (backend === "javascript") {
      status("JavaScript reference engine selected. The simulator's existing integrators are active.");
      return;
    }
    var variant = $("wasmBuild").value.toUpperCase();
    var substeps = $("wasmSubsteps").value;
    status(wasmEnabled
      ? "C++ / WebAssembly " + variant + " ready · " + (eih ? "EIH 1PN KDK" : "Newtonian KDK") +
        " · " + substeps + " substeps" + (eih ? " · " + $("wasmIterations").value + " fixed-point iterations" : "")
      : "Loading C++ / WebAssembly " + variant + "…");
    var hint = $("physicsModelHint");
    if (hint && wasmEnabled) {
      hint.textContent = eih
        ? "C++ EIH 1PN KDK with " + substeps + " substeps and " +
          $("wasmIterations").value + " fixed-point iterations. J2/J4/J6, when enabled, are Newtonian-order additions to the EIH point-mass field."
        : "C++ Newtonian KDK with " + substeps + " substeps. The preset's softening and enabled J2/J4/J6 fields are retained.";
    }
  }

  async function selectBackend() {
    var mode = $("numericalBackend").value;
    var wasRunning = pauseSimulation();

    if (mode === "javascript") {
      wasmEnabled = false;
      activeBridge = null;
      setModelIntegrators(false);
      invalidateApplicationAcceleration();
      syncTestPanel();
      resumeSimulation(wasRunning);
      return;
    }

    var variant = $("wasmBuild").value;
    status("Loading C++ / WebAssembly " + variant.toUpperCase() + "…");
    try {
      activeBridge = await getBridge(variant);
      wasmEnabled = true;
      setModelIntegrators(true);
      invalidateApplicationAcceleration();
      syncTestPanel();
      resumeSimulation(wasRunning);
    } catch (error) {
      wasmEnabled = false;
      activeBridge = null;
      setModelIntegrators(false);
      $("numericalBackend").value = "javascript";
      syncTestPanel();
      status("WebAssembly could not be loaded: " + error.message + " The JavaScript engine remains available.", true);
      resumeSimulation(wasRunning);
    }
  }

  async function changeBuild() {
    if ($("numericalBackend").value !== "wasm") {
      syncTestPanel();
      return;
    }
    var wasRunning = pauseSimulation();
    var variant = $("wasmBuild").value;
    status("Loading C++ / WebAssembly " + variant.toUpperCase() + "…");
    try {
      activeBridge = await getBridge(variant);
      invalidateApplicationAcceleration();
      syncTestPanel();
    } catch (error) {
      status("Could not switch build: " + error.message, true);
    } finally {
      resumeSimulation(wasRunning);
    }
  }

  function install() {
    models = root.GravityPhysicsModels;
    if (!models || !models.newtonian || !models.eih1pn) {
      throw new Error("The simulator physics models are not ready.");
    }
    original = {
      newtonian: {
        hasOwnProperty: Object.prototype.hasOwnProperty.call(models.newtonian, "integrator"),
        integrator: models.newtonian.integrator
      },
      eih1pn: {
        integrator: models.eih1pn.integrator
      }
    };
    root.GravityIntegrators.wasmNewtonianKDK = {
      advance: function (q) { wasmAdvance(q, "newtonian"); }
    };
    root.GravityIntegrators.wasmEihKDK = {
      advance: function (q) { wasmAdvance(q, "eih1pn"); }
    };

    $("numericalBackend").addEventListener("change", selectBackend);
    $("wasmBuild").addEventListener("change", changeBuild);
    ["wasmSubsteps", "wasmIterations"].forEach(function (id) {
      $(id).addEventListener("change", syncTestPanel);
    });
    $("physicsModel").addEventListener("change", syncTestPanel);
    syncTestPanel();

    if ($("numericalBackend").value === "wasm") selectBackend();
  }

  function waitForSimulator() {
    if (root.GravitySimulator && root.GravitySimulator.snapshot &&
        root.GravityPhysicsModels && root.GravityIntegrators &&
        $("numericalBackend")) {
      try {
        install();
      } catch (error) {
        status("Test backend setup failed: " + error.message, true);
      }
      return;
    }
    attempts++;
    if (attempts > 600) {
      status("The simulator did not finish loading. Check the browser console and local server.", true);
      return;
    }
    root.setTimeout(waitForSimulator, 50);
  }

  waitForSimulator();
})(window);
