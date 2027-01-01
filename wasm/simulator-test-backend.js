(function (root) {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var attempts = 0;
  var bridges = Object.create(null);
  var bridgePromises = Object.create(null);
  var activeBridge = null;
  var wasmEnabled = false;
  var models = null;
  var eihHalfVelocities = new Float64Array(0);

  var BENCHMARK_OUTER_STEPS = 12;
  var BENCHMARK_WARMUP_STEPS = 2;
  var BENCHMARK_REPETITIONS = 3;

  function status(message, isError) {
    var node = $("wasmBackendStatus");
    if (!node) return;
    node.textContent = message;
    node.style.color = isError ? "#ff9aaa" : "#b8eaff";
  }

  function selectedSubsteps() {
    var value = Number($("wasmSubsteps").value);
    if (!Number.isInteger(value) || value < 1) {
      throw new Error("Choose a positive integer KDK substep count.");
    }
    return value;
  }

  function selectedIterations() {
    return 2;
  }

  function bodiesFor(q) {
    return typeof q.getBodies === "function" ? q.getBodies() : q.bodies;
  }

  function ensureEihWorkspace(bodyCount) {
    var length = bodyCount * 3;
    if (eihHalfVelocities.length !== length) {
      eihHalfVelocities = new Float64Array(length);
    }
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

  /*
   * Both test backends use KDK. The production EIH RK4 integrator is
   * intentionally not used as the JavaScript comparator for this KDK test.
   */
  var stepper = null;
  /* Play runs in the worker when the WebAssembly backend is selected; Step stays synchronous. */
  function useWorker(useWasm) {
    if (!useWasm) { if (stepper) stepper.setActive(false); return; }
    if (!stepper) {
      var sim = root.GravitySimulator;
      stepper = root.createGravityWorkerStepper({
        sim: sim,
        folder: function () { return $("wasmBuild").value === "simd" ? "dist-simd" : "dist"; },
        options: function () {
          var snapshot = sim.snapshot(), c = physicsContext(snapshot.bodies, snapshot);
          var collision = c.definition.settings.collision || {};
          var mergeOnCollision=$("merge").checked&&collision.model==="mergeOverlap";
          var softenAtContact=snapshot.physicsModel==="newtonian"&&collision.model==="mergeOverlap"&&!mergeOnCollision;
          return { model: snapshot.physicsModel, timeStep: c.timeStep, substeps: selectedSubsteps(snapshot.physicsModel),
            fixedPointIterations: selectedIterations(),
            threads: root.GravityCpu ? root.GravityCpu.threads(snapshot.physicsModel, snapshot.bodies.length, c.zonalHarmonics) : 1,
            debugMulticore: root.__GRAVITY_MULTICORE_DEBUG === true,
            G: c.G, softening: c.softening, speedOfLight: c.speedOfLight,
            zonalHarmonics: c.zonalHarmonics,
            accelerationIsValid: snapshot.accelerationIsValid,
            mergeOnCollision: mergeOnCollision, softenAtContact: softenAtContact,
            massRadiusScale: c.massRadiusScale };
        },
        /* Bounded batches reduce message overhead; camera input remains on the main thread. */
        maxBatchSteps: function () {
          return Math.max(1, Math.min(60, Math.ceil(+$("speed").value) * 4));
        },
        onError: function (message) { status("Physics worker stopped, using the main thread: " + message, true); }
      });
      root.GravityStepper = stepper;
    }
    stepper.setActive(true);
  }

  function setModelIntegrators(useWasm) {
    useWorker(useWasm);
    if (!models) return;
    models.newtonian.integrator = useWasm ? "wasmNewtonianKDK" : "testNewtonianKDK";
    models.eih1pn.integrator = useWasm ? "wasmEihKDK" : "testEihKDK";
  }

  function resolvePreset(snapshot) {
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
    return definition;
  }

  function physicsContext(bodies, snapshot) {
    var definition = resolvePreset(snapshot);
    var settings = definition.settings;
    var physics = settings.physics || {};
    var G = Number.isFinite(+physics.G) ? +physics.G : 1;
    var collision = settings.collision || {};
    var softening = Number.isFinite(+physics.softening) ? +physics.softening : 0;
    if (snapshot.physicsModel === "newtonian" && collision.model === "mergeOverlap") softening = 0;
    var mergeOnCollision = $("merge").checked && collision.model === "mergeOverlap";
    var softenAtContact = snapshot.physicsModel === "newtonian" && collision.model === "mergeOverlap" && !mergeOnCollision;
    var massRadiusScale = Number.isFinite(+collision.massRadiusScale) ? +collision.massRadiusScale : 0;
    var speedOfLight = 1000;

    if (snapshot.physicsModel === "eih1pn") {
      var model = models.eih1pn;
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
      definition: definition,
      timeStep: Number(settings.integration && settings.integration.timeStep),
      units: settings.units || {},
      G: G,
      softening: softening,
      softenAtContact: softenAtContact,
      massRadiusScale: massRadiusScale,
      speedOfLight: speedOfLight,
      zonalHarmonics: snapshot.zonalHarmonics === true
    };
  }

  /* JavaScript Newtonian KDK reference, forced to the same selected substeps. */
  function javascriptNewtonianAdvance(q) {
    var substeps = selectedSubsteps("newtonian");
    var dt = q.timeStep / substeps;
    var half = dt * 0.5;

    for (var k = 0; k < substeps; k++) {
      if (k > 0 && q.collide) q.collide();
      var bodies = bodiesFor(q);
      if (!q.accelerationIsValid()) q.computeAccelerations();

      for (var i = 0; i < bodies.length; i++) {
        var body = bodies[i];
        body.vx += body.ax * half;
        body.vy += body.ay * half;
        body.vz += body.az * half;
        body.x += body.vx * dt;
        body.y += body.vy * dt;
        body.z += body.vz * dt;
      }

      q.computeAccelerations();
      bodies = bodiesFor(q);
      for (var j = 0; j < bodies.length; j++) {
        var accepted = bodies[j];
        accepted.vx += accepted.ax * half;
        accepted.vy += accepted.ay * half;
        accepted.vz += accepted.az * half;
      }
    }
  }

  /*
   * JavaScript EIH 1PN KDK reference. This mirrors the C++ routine:
   * explicit first kick + drift, then exactly two Picard iterations of the implicit
   * final kick, followed by an acceleration refresh at the accepted state.
   */
  function javascriptEihKdkAdvance(q) {
    var substeps = selectedSubsteps("eih1pn");
    var iterations = selectedIterations();
    var dt = q.timeStep / substeps;
    var half = dt * 0.5;

    for (var k = 0; k < substeps; k++) {
      if (k > 0 && q.collide) q.collide();
      var bodies = bodiesFor(q);
      if (!q.accelerationIsValid()) q.computeAccelerations();
      ensureEihWorkspace(bodies.length);

      for (var i = 0; i < bodies.length; i++) {
        var body = bodies[i], offset = 3 * i;
        var vxHalf = body.vx + half * body.ax;
        var vyHalf = body.vy + half * body.ay;
        var vzHalf = body.vz + half * body.az;
        eihHalfVelocities[offset] = vxHalf;
        eihHalfVelocities[offset + 1] = vyHalf;
        eihHalfVelocities[offset + 2] = vzHalf;
        body.vx = vxHalf;
        body.vy = vyHalf;
        body.vz = vzHalf;
        body.x += dt * vxHalf;
        body.y += dt * vyHalf;
        body.z += dt * vzHalf;
      }

      for (var iteration = 0; iteration < iterations; iteration++) {
        q.computeAccelerations();
        bodies = bodiesFor(q);
        for (var j = 0; j < bodies.length; j++) {
          var current = bodies[j], slot = 3 * j;
          current.vx = eihHalfVelocities[slot] + half * current.ax;
          current.vy = eihHalfVelocities[slot + 1] + half * current.ay;
          current.vz = eihHalfVelocities[slot + 2] + half * current.az;
        }
      }

      /* Keep the application acceleration cache at the accepted (q, v). */
      q.computeAccelerations();
    }
  }

  function wasmAdvance(q, modelName) {
    if (!wasmEnabled || !activeBridge) {
      throw new Error("The C++/WebAssembly backend is not ready.");
    }
    var substeps = selectedSubsteps(modelName);
    var iterations = modelName === "eih1pn" ? selectedIterations() : 0;
    var snapshot = root.GravitySimulator.snapshot();
    var initialBodies = bodiesFor(q);
    var physical = physicsContext(initialBodies, snapshot);
    var dt = q.timeStep / substeps;

    /* Preset settings do not change inside an outer step; resolve them once. */
    for (var k = 0; k < substeps; k++) {
      if (k > 0 && q.collide) q.collide();
      var bodies = bodiesFor(q);
      if (!q.accelerationIsValid()) q.computeAccelerations();

      var options = {
        bodies: bodies,
        timeStep: dt,
        G: physical.G,
        softening: physical.softening,
        zonalHarmonics: physical.zonalHarmonics,
        softenAtContact:physical.softenAtContact,
        massRadiusScale:physical.massRadiusScale,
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

  function setPhysicsHint(eih, backend, substeps, iterations) {
    var hint = $("physicsModelHint");
    if (!hint) return;
    var engine = backend === "wasm" ? "C++ / WebAssembly" : "JavaScript reference";
    hint.textContent = eih
      ? engine + " EIH 1PN KDK · " + substeps + " substeps · " + iterations +
        " fixed-point iterations. J2/J4/J6, when enabled, are Newtonian-order additions to the EIH point-mass field."
      : engine + " Newtonian KDK · " + substeps +
        " substeps. Contact-radius softening is used only in Newtonian mode when Merge on collision is off; J2/J4/J6 remain optional.";
  }

  function syncTestPanel() {
    var eih = $("physicsModel").value === "eih1pn";
    var substeps = selectedSubsteps();
    var iterations = selectedIterations();
    $("wasmIterationsWrap").style.display = eih ? "" : "none";
    var backend = $("numericalBackend").value;

    if (backend === "javascript") {
      status("JavaScript KDK reference ready · " + (eih ? "EIH 1PN" : "Newtonian") +
        " · " + substeps + " substeps" + (eih ? " · " + iterations + " fixed-point iterations" : ""));
      setPhysicsHint(eih, "javascript", substeps, iterations);
      return;
    }

    var variant = $("wasmBuild").value.toUpperCase();
    status(wasmEnabled
      ? "C++ / WebAssembly " + variant + " ready · " + (eih ? "EIH 1PN KDK" : "Newtonian KDK") +
        " · " + substeps + " substeps" + (eih ? " · " + iterations + " fixed-point iterations" : "")
      : "Loading C++ / WebAssembly " + variant + "…");
    setPhysicsHint(eih, "wasm", substeps, iterations);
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
      $("numericalBackend").value = "javascript";
      setModelIntegrators(false);
      invalidateApplicationAcceleration();
      syncTestPanel();
      status("WebAssembly could not be loaded: " + error.message + " The JavaScript KDK reference remains available.", true);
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

  function cloneBodies(bodies) {
    return bodies.map(function (body) {
      var copy = Object.assign({}, body);
      if (body.zonalGravity) {
        copy.zonalGravity = Object.assign({}, body.zonalGravity);
        if (Array.isArray(body.zonalGravity.spinAxis)) {
          copy.zonalGravity.spinAxis = body.zonalGravity.spinAxis.slice();
        }
      }
      return copy;
    });
  }

  function benchmarkForce(modelName, bodies, physical) {
    models[modelName].computeAccelerations({
      bodies: bodies,
      G: physical.G,
      softening: physical.softening,
      settings: {
        zonalHarmonics: physical.zonalHarmonics,
        speedOfLight: physical.speedOfLight
      },
      collisionRadii:physical.softenAtContact?bodies.map(function(body){
        return body.solidRadius!=null?body.solidRadius:physical.massRadiusScale*Math.cbrt(body.m);
      }):null,
      softenAtContact:physical.softenAtContact,
      units: physical.units
    });
  }

  function benchmarkAdvance(backend, modelName, bodies, cache, physical, timeStep,
                            substeps, iterations, bridge) {
    var dt = timeStep / substeps;
    var half = dt * 0.5;

    for (var k = 0; k < substeps; k++) {
      if (backend === "wasm") {
        var options = {
          bodies: bodies,
          timeStep: dt,
          G: physical.G,
          softening: physical.softening,
          zonalHarmonics: physical.zonalHarmonics,
          softenAtContact:physical.softenAtContact,
          massRadiusScale:physical.massRadiusScale,
          accelerationIsValid: cache.valid
        };
        if (modelName === "newtonian") {
          bridge.advanceNewtonianSubstep(options);
        } else {
          options.speedOfLight = physical.speedOfLight;
          options.fixedPointIterations = iterations;
          bridge.advanceEihKdkSubstep(options);
        }
        cache.valid = true;
        continue;
      }

      if (!cache.valid) benchmarkForce(modelName, bodies, physical);

      if (modelName === "newtonian") {
        for (var i = 0; i < bodies.length; i++) {
          var body = bodies[i];
          body.vx += half * body.ax;
          body.vy += half * body.ay;
          body.vz += half * body.az;
          body.x += dt * body.vx;
          body.y += dt * body.vy;
          body.z += dt * body.vz;
        }
        benchmarkForce(modelName, bodies, physical);
        for (var j = 0; j < bodies.length; j++) {
          var accepted = bodies[j];
          accepted.vx += half * accepted.ax;
          accepted.vy += half * accepted.ay;
          accepted.vz += half * accepted.az;
        }
      } else {
        var halfVelocities = benchmarkAdvance.halfVelocities;
        var required = bodies.length * 3;
        if (!halfVelocities || halfVelocities.length !== required) {
          halfVelocities = benchmarkAdvance.halfVelocities = new Float64Array(required);
        }
        for (var n = 0; n < bodies.length; n++) {
          var current = bodies[n], offset = 3 * n;
          halfVelocities[offset] = current.vx + half * current.ax;
          halfVelocities[offset + 1] = current.vy + half * current.ay;
          halfVelocities[offset + 2] = current.vz + half * current.az;
          current.vx = halfVelocities[offset];
          current.vy = halfVelocities[offset + 1];
          current.vz = halfVelocities[offset + 2];
          current.x += dt * current.vx;
          current.y += dt * current.vy;
          current.z += dt * current.vz;
        }
        for (var iteration = 0; iteration < iterations; iteration++) {
          benchmarkForce(modelName, bodies, physical);
          for (var p = 0; p < bodies.length; p++) {
            var target = bodies[p], slot = 3 * p;
            target.vx = halfVelocities[slot] + half * target.ax;
            target.vy = halfVelocities[slot + 1] + half * target.ay;
            target.vz = halfVelocities[slot + 2] + half * target.az;
          }
        }
        benchmarkForce(modelName, bodies, physical);
      }
      cache.valid = true;
    }
  }

  function runBenchmarkSample(backend, modelName, initialBodies, physical,
                              timeStep, substeps, iterations, bridge) {
    var warmBodies = cloneBodies(initialBodies);
    var warmCache = {valid: false};
    for (var warm = 0; warm < BENCHMARK_WARMUP_STEPS; warm++) {
      benchmarkAdvance(backend, modelName, warmBodies, warmCache, physical,
        timeStep, substeps, iterations, bridge);
    }

    var bodies = cloneBodies(initialBodies);
    var cache = {valid: false};
    var start = performance.now();
    for (var outer = 0; outer < BENCHMARK_OUTER_STEPS; outer++) {
      benchmarkAdvance(backend, modelName, bodies, cache, physical,
        timeStep, substeps, iterations, bridge);
    }
    return {
      elapsedMs: performance.now() - start,
      bodies: bodies
    };
  }

  function median(values) {
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] :
      (sorted[middle - 1] + sorted[middle]) * 0.5;
  }

  function stateDifference(left, right) {
    var maximumAbsolute = 0;
    var maximumRelative = 0;
    var fields = ["x", "y", "z", "vx", "vy", "vz"];
    if (left.length !== right.length) {
      throw new Error("The two benchmark runs ended with different body counts.");
    }
    for (var i = 0; i < left.length; i++) {
      for (var j = 0; j < fields.length; j++) {
        var a = left[i][fields[j]], b = right[i][fields[j]];
        var absolute = Math.abs(a - b);
        var relative = absolute / Math.max(Math.abs(a), Math.abs(b), 1e-300);
        if (absolute > maximumAbsolute) maximumAbsolute = absolute;
        if (relative > maximumRelative) maximumRelative = relative;
      }
    }
    return {maxAbsolute: maximumAbsolute, maxRelative: maximumRelative};
  }

  async function compareBackends() {
    var button = $("compareBackends");
    var output = $("backendBenchmarkResult");
    var wasRunning = pauseSimulation();
    button.disabled = true;
    output.textContent = "Warming both engines and running equal-workload KDK comparisons…";

    try {
      var snapshot = root.GravitySimulator.snapshot();
      if (!snapshot.bodies || snapshot.bodies.length < 2) {
        throw new Error("Load a system with at least two bodies before comparing engines.");
      }
      var modelName = snapshot.physicsModel === "eih1pn" ? "eih1pn" : "newtonian";
      var iterations = modelName === "eih1pn" ? selectedIterations() : 0;
      var substeps = selectedSubsteps(modelName);
      var initialBodies = cloneBodies(snapshot.bodies);
      var physical = physicsContext(initialBodies, snapshot);
      var timeStep = physical.timeStep;
      if (!Number.isFinite(timeStep) || timeStep <= 0) {
        throw new Error("The active preset does not define a valid integration timestep.");
      }

      var variant = $("wasmBuild").value;
      var bridge = await getBridge(variant);
      var times = {javascript: [], wasm: []};
      var last = {javascript: null, wasm: null};

      for (var repetition = 0; repetition < BENCHMARK_REPETITIONS; repetition++) {
        var order = repetition % 2 === 0
          ? ["javascript", "wasm"] : ["wasm", "javascript"];
        for (var index = 0; index < order.length; index++) {
          var backend = order[index];
          var sample = runBenchmarkSample(
            backend, modelName, initialBodies, physical,
            timeStep, substeps, iterations, bridge
          );
          times[backend].push(sample.elapsedMs);
          last[backend] = sample.bodies;
        }
      }

      var javascriptMs = median(times.javascript);
      var wasmMs = median(times.wasm);
      var ratio = javascriptMs / wasmMs;
      var difference = stateDifference(last.javascript, last.wasm);
      var modelLabel = modelName === "newtonian"
        ? "Newtonian KDK"
        : "EIH 1PN KDK (" + iterations + " Picard iterations)";
      var comparison = ratio >= 1
        ? "C++ / Wasm is " + ratio.toFixed(2) + "× faster"
        : "JavaScript is " + (1 / ratio).toFixed(2) + "× faster";

      output.textContent =
        modelLabel + " · " + substeps + " KDK substeps · " +
        snapshot.bodies.length + " bodies · " + BENCHMARK_OUTER_STEPS +
        " outer steps per sample\n" +
        "JavaScript KDK: " + javascriptMs.toFixed(2) + " ms (median of " +
        BENCHMARK_REPETITIONS + " runs)\n" +
        variant.toUpperCase() + " Wasm KDK: " + wasmMs.toFixed(2) +
        " ms (median of " + BENCHMARK_REPETITIONS + " runs)\n" +
        comparison + "\n" +
        "Maximum final-state difference: " + difference.maxAbsolute.toExponential(3) +
        " absolute; " + difference.maxRelative.toExponential(3) + " relative.\n" +
        "Physics-kernel timing only: excludes canvas rendering, trails and collision handling. " +
        "Both runs start from identical cloned states and use the same timestep, forces, " +
        "KDK substeps and EIH iteration count.";
    } catch (error) {
      output.textContent = "Comparison failed: " + error.message;
    } finally {
      button.disabled = false;
      resumeSimulation(wasRunning);
    }
  }

  function install() {
    models = root.GravityPhysicsModels;
    if (!models || !models.newtonian || !models.eih1pn) {
      throw new Error("The simulator physics models are not ready.");
    }

    root.GravityIntegrators.testNewtonianKDK = {
      advance: javascriptNewtonianAdvance
    };
    root.GravityIntegrators.testEihKDK = {
      advance: javascriptEihKdkAdvance
    };
    root.GravityIntegrators.wasmNewtonianKDK = {
      advance: function (q) { wasmAdvance(q, "newtonian"); }
    };
    root.GravityIntegrators.wasmEihKDK = {
      advance: function (q) { wasmAdvance(q, "eih1pn"); }
    };

    $("numericalBackend").addEventListener("change", selectBackend);
    $("wasmBuild").addEventListener("change", changeBuild);
    $("wasmSubsteps").addEventListener("change", syncTestPanel);
    $("physicsModel").addEventListener("change", syncTestPanel);
    $("compareBackends").addEventListener("click", compareBackends);
    syncTestPanel();

    if ($("numericalBackend").value === "wasm") selectBackend();
    else setModelIntegrators(false);
  }

  function waitForSimulator() {
    if (root.GravitySimulator && root.GravitySimulator.snapshot &&
        root.GravityPhysicsModels && root.GravityIntegrators &&
        $("numericalBackend") && $("compareBackends")) {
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
