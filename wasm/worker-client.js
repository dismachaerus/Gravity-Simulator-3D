/* Main-thread queue and state handoff for the C++/WebAssembly physics Worker.
   This protocol carries only physics options and body states: camera input, view state,
   projection and canvas rendering belong exclusively to main-thread JavaScript. */
(function (root) {
  "use strict";
  var HISTORY = ["tr", "anchor"];
  /* Keep each main-thread result-application slice short so input and drawing get priority. */
  var APPLY_SLICE_BUDGET_MS = 2;

  function bare(body) {
    var out = {};
    Object.keys(body).forEach(function (key) {
      if (HISTORY.indexOf(key) < 0) out[key] = body[key];
    });
    return out;
  }

  /* Hash IEEE-754 values directly without cloning bodies or serializing large JSON. */
  var fingerprintBuffer = new ArrayBuffer(8);
  var fingerprintFloat = new Float64Array(fingerprintBuffer);
  var fingerprintWords = new Uint32Array(fingerprintBuffer);

  function bodyFingerprint(bodies) {
    var h1 = 2166136261;
    var h2 = 2246822519;

    function mixWord(word) {
      h1 = Math.imul(h1 ^ word, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ word, 2246822519) >>> 0;
    }
    function mixValue(value) {
      if (value === undefined) { mixWord(0x7f800001); return; }
      if (value === null) { mixWord(0x7f800002); return; }
      if (typeof value === "boolean") { mixWord(value ? 0x7f800003 : 0x7f800004); return; }
      if (typeof value === "string") {
        mixWord(0x535452);
        for (var c = 0; c < value.length; c++) mixWord(value.charCodeAt(c));
        mixWord(value.length);
        return;
      }
      var number = Number(value);
      if (Number.isNaN(number)) { mixWord(0x7ff80000); return; }
      if (number === Infinity) { mixWord(0x7ff00000); return; }
      if (number === -Infinity) { mixWord(0xfff00000); return; }
      fingerprintFloat[0] = number;
      mixWord(fingerprintWords[0]);
      mixWord(fingerprintWords[1]);
    }

    mixValue(bodies.length);
    for (var i = 0; i < bodies.length; i++) {
      var body = bodies[i];
      mixValue(body.id);
      mixValue(body.m);
      mixValue(body.x); mixValue(body.y); mixValue(body.z);
      mixValue(body.vx); mixValue(body.vy); mixValue(body.vz);
      mixValue(body.ax); mixValue(body.ay); mixValue(body.az);
      mixValue(body.solidRadius);
      mixValue(body.presetRadiusUnits);
      mixValue(body.visualRadius);
      var field = body.zonalGravity;
      mixValue(field != null);
      if (field) {
        mixValue(field.referenceRadius);
        mixValue(field.J2); mixValue(field.J4); mixValue(field.J6);
        var axis = field.spinAxis;
        mixValue(axis && axis[0]); mixValue(axis && axis[1]); mixValue(axis && axis[2]);
      }
    }
    return bodies.length + ":" + h1 + ":" + h2;
  }

  /* CPU thread count is execution configuration, not part of the physical state. */
  function signature(bodies, options) {
    var physicsOptions = Object.assign({}, options || {});
    delete physicsOptions.threads;
    delete physicsOptions.debugMulticore;
    return JSON.stringify(physicsOptions) + "|" + bodyFingerprint(bodies);
  }

  root.createGravityWorkerStepper = function (config) {
    var worker = null, pending = null, queuedSteps = 0, nextId = 0;
    var on = false, failed = false;
    /* Emscripten's pthread pool is fixed when the module is first instantiated. */
    var loadedWorkerFolder = null, loadedWorkerThreads = null;
    /* Emscripten fixes pthread capacity at module startup. For a larger pool,
       run on scalar Wasm while the old pool is released and the new pool is built. */
    var replacementWorker = null, replacementReady = false;
    var replacementFolder = null, replacementThreads = null, replacementId = 0;
    var fallbackWorker = null, fallbackReady = false, fallbackFolder = null, fallbackId = 0;
    var stats = {
      requestedSteps: 0, droppedSteps: 0, cancelledSteps: 0,
      completedSteps: 0, lastBatchSteps: 0, maxQueuedSteps: 0,
      threadDiagnostics: null, threadSwitchError: null
    };

    function folderName() {
      return typeof config.folder === "function"
        ? config.folder() : (config.folder || "dist-simd");
    }

    function requestedThreads(options) {
      var threads = Number(options && options.threads);
      if (!Number.isFinite(threads) || threads < 1) threads = 1;
      return Math.floor(threads);
    }

    /* Existing pools can shrink and grow back to their original capacity. */
    function needsWorkerRecycle(options, folder) {
      if (loadedWorkerFolder === null) return false;
      return String(folder) !== loadedWorkerFolder ||
        requestedThreads(options) > loadedWorkerThreads;
    }

    function cancelQueued() {
      if (queuedSteps > 0) stats.cancelledSteps += queuedSteps;
      queuedSteps = 0;
    }

    /* A stale result has not been committed to the simulator. Preserve its uncommitted
       steps and run them again against the current body state instead of stalling. */
    function requeueSteps(steps) {
      if (!(steps > 0) || !on || !config.sim.isRunning()) return false;
      queuedSteps += steps;
      stats.maxQueuedSteps = Math.max(stats.maxQueuedSteps, queuedSteps);
      return true;
    }

    function fail(message) {
      if (failed) return;
      failed = true;
      on = false;
      if (pending) stats.cancelledSteps += pending.steps;
      pending = null;
      cancelQueued();
      try { if (worker) worker.terminate(); } catch (_) {}
      discardFallback();
      discardReplacement();
      if (typeof config.onError === "function") config.onError(message);
    }

    function handleMessage(event) {
      var reply = event.data, job = pending;
      if (!job || !reply || reply.id !== job.id) return;
      pending = null;
      if (reply.error) {
        stats.cancelledSteps += job.steps;
        fail(reply.error);
        return;
      }

      var snapshot, currentOptions, currentFolder;
      try {
        snapshot = config.sim.snapshot();
        currentOptions = config.options() || {};
        currentFolder = folderName();
      } catch (error) {
        stats.cancelledSteps += job.steps;
        fail(error && error.message ? error.message : String(error));
        return;
      }

      /*
       * Changing only the requested CPU count must not discard a completed
       * physics step. Apply that result first, then replace the Worker only
       * when the current request exceeds the pool's original capacity.
       */
      if (!on) {
        stats.cancelledSteps += job.steps;
        cancelQueued();
        return;
      }
      if (signature(snapshot.bodies || [], currentOptions) !== job.signature) {
        stats.cancelledSteps += job.steps;
        if (!requeueSteps(job.steps)) cancelQueued();
        if (needsWorkerRecycle(currentOptions, currentFolder)) {
          if (loadedWorkerThreads > 1) prepareFallback(currentOptions, currentFolder);
          else prepareReplacement(currentOptions, currentFolder);
        }
        launch();
        return;
      }

      try {
        if (!Array.isArray(reply.states) || reply.states.length !== job.steps ||
            !(reply.packed instanceof ArrayBuffer)) {
          throw new Error("The physics Worker returned an incomplete outer-step batch.");
        }
        if (typeof config.sim.applyWorkerStep !== "function") {
          throw new Error("The simulator does not expose the Worker state handoff.");
        }
      } catch (error) {
        stats.cancelledSteps += job.steps;
        fail(error && error.message ? error.message : String(error));
        return;
      }
      pending = job; /* no new request until this batch has been applied */
      applySlice(job, reply, new Float64Array(reply.packed), 0, null);
    }

    /* Applying results runs on the page, so do a few milliseconds at a time: camera input and
       drawing run between slices, and the bodies may lag instead. */
    function applySlice(job, reply, packed, next, expected) {
      if (pending !== job) return; /* cancelled, reset or switched off meanwhile */
      var bodies = config.sim.snapshot().bodies || [];
      if (!on || !config.sim.isRunning()) {
        pending = null;
        stats.cancelledSteps += job.steps - next;
        cancelQueued();
        return;
      }
      if (expected !== null && expected !== motionKey(bodies)) {
        pending = null;
        var retrySteps = job.steps - next;
        stats.cancelledSteps += retrySteps;
        if (requeueSteps(retrySteps)) launch();
        else cancelQueued();
        return;
      }
      var started = performance.now(), first = next;
      try {
        do {
          config.sim.applyWorkerStep(reply.states[next], job.timeStep, packed);
          next++;
        } while (next < reply.states.length &&
          performance.now() - started < APPLY_SLICE_BUDGET_MS);
      } catch (error) {
        pending = null;
        stats.completedSteps += next - first;
        stats.cancelledSteps += job.steps - next;
        fail(error && error.message ? error.message : String(error));
        return;
      }
      stats.completedSteps += next - first;
      if (next < reply.states.length) {
        var key = motionKey(config.sim.snapshot().bodies || []);
        var later = root.requestAnimationFrame || function (f) { setTimeout(f, 16); };
        later.call(root, function () { applySlice(job, reply, packed, next, key); });
        return;
      }
      pending = null;
      stats.threadDiagnostics = reply.threadDiagnostics || null;
      var stillRunning = config.sim.isRunning();
      var currentOptions = config.options() || {};
      var currentFolder = folderName();
      if (needsWorkerRecycle(currentOptions, currentFolder)) {
        if (loadedWorkerThreads > 1) {
          if (!fallbackReady) prepareFallback(currentOptions, currentFolder);
          if (fallbackReady) activateFallback();
        } else if (!activateReplacement()) {
          prepareReplacement(currentOptions, currentFolder);
        }
      } else {
        discardFallback();
        discardReplacement();
      }
      if (!stillRunning) cancelQueued();
      if (stillRunning) launch();
    }

    /* Zero-allocation numeric check that bodies have not changed between apply slices. */
    function motionKey(bodies) {
      return bodyFingerprint(bodies);
    }

    function discardFallback() {
      var old = fallbackWorker;
      fallbackWorker = null;
      fallbackReady = false;
      fallbackFolder = null;
      fallbackId++;
      try { if (old) old.terminate(); } catch (_) {}
    }

    /* Move to a scalar Wasm Worker before releasing the current pthread pool.
       The scalar Worker keeps the simulation advancing while a larger pool is built. */
    function activateFallback() {
      if (!fallbackWorker || !fallbackReady || pending) return false;
      var options = config.options() || {};
      var folder = folderName();
      if (!needsWorkerRecycle(options, folder)) {
        discardFallback();
        return false;
      }
      if (String(folder) !== fallbackFolder) return false;

      var old = worker;
      worker = fallbackWorker;
      bindActiveWorker(worker);
      loadedWorkerFolder = fallbackFolder;
      loadedWorkerThreads = 1;
      fallbackWorker = null;
      fallbackReady = false;
      fallbackFolder = null;
      fallbackId++;
      stats.threadSwitchError = null;
      try { if (old) old.terminate(); } catch (_) {}

      /* Only now is the old pthread pool gone, so the new pool can be preloaded
         without competing with it for the browser's Worker resources. */
      prepareReplacement(options, folder);
      return true;
    }

    function prepareFallback(options, folder) {
      if (fallbackWorker && fallbackFolder === String(folder)) return;
      discardFallback();
      var instance, id = ++fallbackId;
      try {
        instance = new Worker(config.workerUrl || "physics-worker.js");
      } catch (error) {
        stats.threadSwitchError = error && error.message ? error.message : String(error);
        return;
      }
      fallbackWorker = instance;
      fallbackFolder = String(folder);
      fallbackReady = false;
      instance.onerror = function (event) {
        if (fallbackWorker !== instance) return;
        stats.threadSwitchError = event && event.message
          ? event.message : "The scalar fallback Worker could not start.";
        discardFallback();
      };
      instance.onmessage = function (event) {
        if (fallbackWorker !== instance || id !== fallbackId) return;
        var reply = event.data || {};
        if (reply.type === "prepare-error" || reply.error) {
          stats.threadSwitchError = reply.error || "The scalar fallback Worker failed to initialize.";
          discardFallback();
          return;
        }
        if (reply.type !== "prepared-scalar" || reply.id !== id ||
            reply.folder !== String(folder)) return;
        fallbackReady = true;
        if (!pending) {
          var currentOptions = config.options() || {};
          var currentFolder = folderName();
          if (needsWorkerRecycle(currentOptions, currentFolder) && loadedWorkerThreads > 1) {
            activateFallback();
          } else {
            discardFallback();
          }
          launch();
        }
      };
      try {
        instance.postMessage({ type: "prepare-scalar", id: id, folder: folder });
      } catch (error) {
        stats.threadSwitchError = error && error.message ? error.message : String(error);
        discardFallback();
      }
    }

    function discardReplacement() {
      var old = replacementWorker;
      replacementWorker = null;
      replacementReady = false;
      replacementFolder = null;
      replacementThreads = null;
      replacementId++;
      try { if (old) old.terminate(); } catch (_) {}
    }

    function activateReplacement() {
      if (!replacementWorker || !replacementReady || pending) return false;
      var options = config.options() || {};
      var folder = folderName();
      if (!needsWorkerRecycle(options, folder)) {
        discardReplacement();
        return false;
      }
      if (String(folder) !== replacementFolder ||
          requestedThreads(options) > replacementThreads) return false;

      var old = worker;
      worker = replacementWorker;
      bindActiveWorker(worker);
      loadedWorkerFolder = replacementFolder;
      loadedWorkerThreads = replacementThreads;
      replacementWorker = null;
      replacementReady = false;
      replacementFolder = null;
      replacementThreads = null;
      replacementId++;
      stats.threadSwitchError = null;
      try { if (old) old.terminate(); } catch (_) {}
      return true;
    }

    function prepareReplacement(options, folder) {
      var threads = requestedThreads(options);
      if (replacementWorker && replacementFolder === String(folder) &&
          replacementThreads >= threads) return;
      discardReplacement();

      var instance, id = ++replacementId;
      try {
        instance = new Worker(config.workerUrl || "physics-worker.js");
      } catch (error) {
        stats.threadSwitchError = error && error.message ? error.message : String(error);
        return;
      }
      replacementWorker = instance;
      replacementFolder = String(folder);
      replacementThreads = threads;
      replacementReady = false;
      instance.onerror = function (event) {
        if (replacementWorker !== instance) return;
        stats.threadSwitchError = event && event.message
          ? event.message : "The replacement physics Worker could not start.";
        discardReplacement();
      };
      instance.onmessage = function (event) {
        if (replacementWorker !== instance || id !== replacementId) return;
        var reply = event.data || {};
        if (reply.type === "prepare-error" || reply.error) {
          stats.threadSwitchError = reply.error || "The replacement physics Worker failed to initialize.";
          discardReplacement();
          return;
        }
        if (reply.type !== "prepared" || reply.id !== id) return;
        if (reply.folder !== String(folder) ||
            reply.requestedThreads !== threads ||
            reply.configuredThreads !== threads ||
            reply.threadedModuleLoaded !== true) {
          stats.threadSwitchError = "Could not prepare the requested " + threads +
            "-thread WebAssembly pool.";
          discardReplacement();
          return;
        }
        replacementReady = true;
        stats.threadSwitchError = null;
        if (!pending) {
          var currentOptions = config.options() || {};
          var currentFolder = folderName();
          if (needsWorkerRecycle(currentOptions, currentFolder)) {
            if (!activateReplacement()) prepareReplacement(currentOptions, currentFolder);
          } else {
            discardReplacement();
          }
          launch();
        }
      };
      try {
        instance.postMessage({
          type: "prepare",
          id: id,
          folder: folder,
          threads: threads
        });
      } catch (error) {
        stats.threadSwitchError = error && error.message ? error.message : String(error);
        discardReplacement();
      }
    }

    function bindActiveWorker(instance) {
      instance.onerror = function (event) {
        if (worker !== instance) return;
        fail(event && event.message ? event.message : "The physics Worker could not start.");
      };
      instance.onmessage = function (event) {
        if (worker !== instance) return;
        handleMessage(event);
      };
    }

    function spawnWorker() {
      var instance = new Worker(config.workerUrl || "physics-worker.js");
      worker = instance;
      bindActiveWorker(instance);
    }

    function launch() {
      if (!on || failed || pending || queuedSteps < 1) return;
      if (!config.sim.isRunning()) {
        cancelQueued();
        return;
      }
      var snapshot = config.sim.snapshot();
      var bodies = snapshot.bodies || [];
      if (!bodies.length) {
        cancelQueued();
        return;
      }

      var options = config.options() || {};
      var folder = folderName();
      if (loadedWorkerFolder === null) {
        loadedWorkerFolder = String(folder);
        loadedWorkerThreads = requestedThreads(options);
      } else if (needsWorkerRecycle(options, folder)) {
        if (loadedWorkerThreads > 1) {
          prepareFallback(options, folder);
          options = Object.assign({}, options, { threads: loadedWorkerThreads });
        } else {
          prepareReplacement(options, folder);
          options = Object.assign({}, options, { threads: 1 });
        }
      } else {
        discardFallback();
        discardReplacement();
      }

      var batchSetting = typeof config.maxBatchSteps === "function"
        ? config.maxBatchSteps() : config.maxBatchSteps;
      var maxBatch = Number.isFinite(batchSetting)
        ? Math.max(1, Math.floor(batchSetting)) : 60;
      var steps = Math.min(queuedSteps, maxBatch);
      queuedSteps -= steps;
      stats.lastBatchSteps = steps;
      var job = {
        id: ++nextId,
        steps: steps,
        timeStep: options.timeStep,
        signature: signature(bodies, options)
      };
      pending = job;
      try {
        worker.postMessage({
          id: job.id,
          steps: steps,
          options: options,
          folder: folder,
          bodies: bodies.map(bare)
        });
      } catch (error) {
        fail(error && error.message ? error.message : String(error));
      }
    }

    spawnWorker();

    return {
      active: function () { return on && !failed; },
      setActive: function (value) {
        if (failed && value) return;
        on = !!value;
        if (!on) cancelQueued();
        else launch();
      },
      request: function (steps) {
        if (!on || failed || !Number.isFinite(steps) || steps < 1) return;
        var incoming = Math.max(1, Math.floor(steps));
        stats.requestedSteps += incoming;
        queuedSteps += incoming;
        stats.maxQueuedSteps = Math.max(stats.maxQueuedSteps, queuedSteps);
        launch();
      },
      stats: function () {
        return {
          requestedSteps: stats.requestedSteps,
          droppedSteps: stats.droppedSteps,
          cancelledSteps: stats.cancelledSteps,
          completedSteps: stats.completedSteps,
          lastBatchSteps: stats.lastBatchSteps,
          maxQueuedSteps: stats.maxQueuedSteps,
          pendingSteps: pending ? pending.steps : 0,
          queuedSteps: queuedSteps,
          threadDiagnostics: stats.threadDiagnostics,
          threadSwitchError: stats.threadSwitchError || null
        };
      },
      /* Call after execution-only settings (for example CPU threads) change. */
      reconfigure: function () {
        if (failed) return;
        if (loadedWorkerFolder !== null) {
          var options = config.options() || {};
          var folder = folderName();
          if (needsWorkerRecycle(options, folder)) {
            if (loadedWorkerThreads > 1) {
              prepareFallback(options, folder);
              if (!pending && fallbackReady) activateFallback();
            } else {
              prepareReplacement(options, folder);
              if (!pending && replacementReady) activateReplacement();
            }
          } else {
            discardFallback();
            discardReplacement();
          }
        }
        if (!pending) launch();
      },
      queuedSteps: function () { return queuedSteps; }
    };
  };
})(window);
