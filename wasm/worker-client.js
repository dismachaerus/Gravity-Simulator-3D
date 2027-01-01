/* Main-thread queue and state handoff for the C++/WebAssembly physics Worker.
   This protocol carries only physics options and body states: camera input, view state,
   projection and canvas rendering belong exclusively to main-thread JavaScript. */
(function (root) {
  "use strict";
  var HISTORY = ["tr", "anchor"];
  /* Keep each main-thread result-application slice short so input and drawing get priority. */
  var APPLY_SLICE_BUDGET_MS = 2;
  var APPLY_FALLBACK_MS = 100;
  var DEFAULT_WATCHDOG_MS = 60000;
  var INITIAL_PROGRESS_WATCHDOG_MS = 5000;
  var MIN_PROGRESS_WATCHDOG_MS = 1000;
  var MAX_PROGRESS_WATCHDOG_MS = 60000;
  var WATCHDOG_SAFETY_MULTIPLIER = 3;
  var WATCHDOG_MARGIN_MS = 250;
  var MAX_WORKER_RESTARTS = 3;
  var WORKER_RESTART_WINDOW_MS = 60000;

  function bare(body) {
    var out = {};
    Object.keys(body).forEach(function (key) {
      if (HISTORY.indexOf(key) < 0) out[key] = body[key];
    });
    return out;
  }

  /* CPU thread count is execution configuration, not part of the physical state. */
  function signature(bodies, options) {
    var physicsOptions = Object.assign({}, options || {});
    delete physicsOptions.threads;
    delete physicsOptions.debugMulticore;
    return JSON.stringify(physicsOptions) + "|" + JSON.stringify(bodies.map(bare));
  }

  root.createGravityWorkerStepper = function (config) {
    var worker = null, pending = null, applying = null, queuedSteps = 0, nextId = 0;
    var on = false, failed = false, generation = 0, watchdogTimer = null;
    /* Once the Worker has reported "ready", later stalls are runtime failures:
       the watchdog owns recovery and must never trigger the JavaScript startup fallback. */
    var wasmEverReady = false;
    var applyMessageChannel = null, applyMessageCallbacks = Object.create(null), nextApplyMessageId = 0;
    try {
      if (typeof root.MessageChannel === "function") {
        applyMessageChannel = new root.MessageChannel();
        applyMessageChannel.port1.onmessage = function (event) {
          var callback = applyMessageCallbacks[event.data];
          if (callback) {
            delete applyMessageCallbacks[event.data];
            callback();
          }
        };
      }
    } catch (_) {
      applyMessageChannel = null;
    }
    /* Learn the slowest recent progress interval and give real workloads proportional
       headroom. The estimate survives batch boundaries for this Worker session. */
    var adaptiveProgressIntervalMs = null;
    /* A failed threaded batch gets a serial retry, then returns to the selected pool size. */
    var forceSingleThreadFallback = false, forceScalarFallback = false;
    var restoreThreadsAfterFallback = false;
    var restartTimes = [];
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
      threadDiagnostics: null, threadSwitchError: null,
      workerRestarts: 0, watchdogRestarts: 0
    };

    function folderName() {
      return typeof config.folder === "function"
        ? config.folder() : (config.folder || "dist-simd");
    }

    function executionFolder() {
      return forceScalarFallback ? "dist" : folderName();
    }

    function requestedThreads(options) {
      var threads = Number(options && options.threads);
      if (!Number.isFinite(threads) || threads < 1) threads = 1;
      return Math.floor(threads);
    }

    function maxBatchSize() {
      var configured = typeof config.maxBatchSteps === "function"
        ? config.maxBatchSteps() : config.maxBatchSteps;
      return Number.isFinite(configured)
        ? Math.max(1, Math.floor(configured)) : 60;
    }

    /* Retain every owed outer step as a scalar count. Only the next bounded batch
       is sent to the Worker, so backlog growth does not allocate per-step messages. */
    function recordQueuedSteps(steps) {
      var count = Math.max(0, Math.floor(steps));
      if (!count) return 0;
      queuedSteps += count;
      stats.maxQueuedSteps = Math.max(stats.maxQueuedSteps, queuedSteps);
      return count;
    }

    function clearWatchdog() {
      if (watchdogTimer !== null) clearTimeout(watchdogTimer);
      watchdogTimer = null;
    }

    function remainingPendingSteps() {
      if (!pending) return 0;
      if (applying && applying.job === pending) {
        return Math.max(0, pending.steps - applying.next);
      }
      return pending.steps;
    }

    function clearApplySchedule(state) {
      if (!state) return;
      if (state.fallbackTimer !== null) clearTimeout(state.fallbackTimer);
      state.fallbackTimer = null;
      if (state.channelToken !== null) {
        delete applyMessageCallbacks[state.channelToken];
        state.channelToken = null;
      }
      state.scheduled = false;
      state.scheduleToken++;
    }

    function cancelApply() {
      if (!applying) return;
      var state = applying;
      applying = null;
      clearApplySchedule(state);
    }

    function armWatchdog(job) {
      clearWatchdog();
      var timeout = Number(config.watchdogTimeoutMs);
      if (!Number.isFinite(timeout) || timeout < 1) {
        if (!job.progressSeen) {
          /* Module and thread-pool initialization can legitimately take longer. */
          timeout = DEFAULT_WATCHDOG_MS;
        } else if (adaptiveProgressIntervalMs !== null) {
          timeout = Math.max(MIN_PROGRESS_WATCHDOG_MS,
            Math.min(MAX_PROGRESS_WATCHDOG_MS,
              Math.ceil(adaptiveProgressIntervalMs * WATCHDOG_SAFETY_MULTIPLIER +
                WATCHDOG_MARGIN_MS)));
        } else {
          /* Until the first completed substep gives us a measurement, use a
             conservative startup allowance. Later batches use the learned interval. */
          timeout = INITIAL_PROGRESS_WATCHDOG_MS;
        }
      }
      watchdogTimer = setTimeout(function () {
        watchdogTimer = null;
        if (pending === job && job.generation === generation) {
          if (!wasmEverReady) {
            fail("WebAssembly initialization did not complete before the startup watchdog expired.",
              undefined, true);
          } else {
            stats.watchdogRestarts++;
            recoverWorker("The physics Worker stopped reporting progress.");
          }
        }
      }, timeout);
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
      return recordQueuedSteps(steps) > 0;
    }

    function fail(message, additionalUncommittedSteps, startupFailure) {
      if (failed) return;
      var fallbackSteps = Number(additionalUncommittedSteps);
      if (!Number.isFinite(fallbackSteps) || fallbackSteps < 0) fallbackSteps = 0;
      fallbackSteps = Math.floor(fallbackSteps);
      if (pending) fallbackSteps += remainingPendingSteps();
      fallbackSteps += queuedSteps;
      failed = true;
      on = false;
      clearWatchdog();
      if (pending) stats.cancelledSteps += remainingPendingSteps();
      cancelApply();
      pending = null;
      cancelQueued();
      var old = worker;
      worker = null;
      try { if (old) old.terminate(); } catch (_) {}
      discardFallback();
      discardReplacement();
      /* Only a failure before the first successful Wasm-ready signal can select
         the JavaScript startup fallback. Runtime failures remain watchdog/error paths. */
      if (startupFailure === true && !wasmEverReady &&
          typeof config.onStartupError === "function") {
        config.onStartupError(message, fallbackSteps);
      } else if (typeof config.onError === "function") {
        config.onError(message);
      }
    }

    function handleMessage(event) {
      var reply = event.data, job = pending;
      if (!job || !reply || reply.id !== job.id ||
          job.generation !== generation ||
          (reply.generation != null && reply.generation !== job.generation)) return;
      if (reply.type === "progress") {
        if (reply.stage === "ready") wasmEverReady = true;
        var progressAt = Date.now();
        if (job.lastProgressAt != null) {
          var observedInterval = Math.max(0, progressAt - job.lastProgressAt);
          if (observedInterval > 0) {
            /* Rise immediately for expensive substeps; decay gradually after
               sustained faster progress so one scheduling hiccup is harmless. */
            adaptiveProgressIntervalMs = adaptiveProgressIntervalMs === null
              ? observedInterval
              : Math.max(observedInterval, adaptiveProgressIntervalMs * 0.8);
          }
        }
        job.lastProgressAt = progressAt;
        job.progressSeen = true;
        armWatchdog(job);
        return;
      }
      clearWatchdog();
      if (reply.error) {
        /* Only the worker's explicit Wasm-module initialization error can select
           startup fallback. A physics-step error is not an initialization failure. */
        fail(reply.error, undefined,
          reply.errorStage === "wasm-init" && !wasmEverReady);
        return;
      }
      pending = null;

      var snapshot, currentOptions, currentFolder;
      try {
        snapshot = config.sim.snapshot();
        currentOptions = config.options() || {};
        currentFolder = executionFolder();
      } catch (error) {
        stats.cancelledSteps += job.steps;
        fail(error && error.message ? error.message : String(error), job.steps);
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
        fail(error && error.message ? error.message : String(error), job.steps);
        return;
      }
      pending = job; /* no new request until this batch has been applied */
      applying = {
        job: job,
        reply: reply,
        packed: new Float64Array(reply.packed),
        next: 0,
        expected: null,
        scheduled: false,
        scheduleToken: 0,
        fallbackTimer: null,
        channelToken: null
      };
      applySlice(applying);
    }

    /* Apply returned states in short slices. Race animation-frame scheduling with a
       timer fallback so a stalled frame queue cannot leave the physics handoff pending. */
    function scheduleApply(state) {
      if (applying !== state || pending !== state.job || state.scheduled) return;
      state.scheduled = true;
      var token = ++state.scheduleToken;
      var fired = false;
      var delay = Number(config.applyFallbackTimeoutMs);
      if (!Number.isFinite(delay) || delay < 1) delay = APPLY_FALLBACK_MS;

      function run() {
        if (fired) return;
        fired = true;
        if (state.channelToken !== null) {
          delete applyMessageCallbacks[state.channelToken];
          state.channelToken = null;
        }
        clearTimeout(fallbackTimer);
        if (state.fallbackTimer === fallbackTimer) state.fallbackTimer = null;
        if (applying !== state || pending !== state.job ||
            state.scheduleToken !== token) return;
        state.scheduled = false;
        applySlice(state);
      }

      var fallbackTimer = setTimeout(run, delay);
      state.fallbackTimer = fallbackTimer;
      if (applyMessageChannel) {
        var channelToken = ++nextApplyMessageId;
        state.channelToken = channelToken;
        applyMessageCallbacks[channelToken] = run;
        try {
          applyMessageChannel.port2.postMessage(channelToken);
        } catch (_) {
          delete applyMessageCallbacks[channelToken];
          state.channelToken = null;
        }
      }
      if (typeof root.requestAnimationFrame === "function") {
        try { root.requestAnimationFrame.call(root, run); }
        catch (_) { run(); }
      }
    }

    function applySlice(state) {
      var job = state.job, reply = state.reply;
      if (pending !== job || applying !== state) return;
      var bodies;
      try {
        bodies = config.sim.snapshot().bodies || [];
      } catch (error) {
        stats.cancelledSteps += job.steps - state.next;
        pending = null;
        cancelApply();
        fail(error && error.message ? error.message : String(error), job.steps - state.next);
        return;
      }
      if (!on || !config.sim.isRunning()) {
        stats.cancelledSteps += job.steps - state.next;
        pending = null;
        cancelApply();
        cancelQueued();
        return;
      }
      if (state.expected !== null && state.expected !== motionKey(bodies)) {
        var retrySteps = job.steps - state.next;
        stats.cancelledSteps += retrySteps;
        pending = null;
        cancelApply();
        if (requeueSteps(retrySteps)) launch();
        else cancelQueued();
        return;
      }

      var started = performance.now(), first = state.next, next = state.next;
      try {
        do {
          config.sim.applyWorkerStep(reply.states[next], job.timeStep, state.packed);
          next++;
          state.next = next;
        } while (next < reply.states.length &&
          performance.now() - started < APPLY_SLICE_BUDGET_MS);
      } catch (error) {
        stats.completedSteps += next - first;
        stats.cancelledSteps += job.steps - next;
        pending = null;
        cancelApply();
        fail(error && error.message ? error.message : String(error), job.steps - next);
        return;
      }
      stats.completedSteps += next - first;

      if (next < reply.states.length) {
        try {
          state.expected = motionKey(config.sim.snapshot().bodies || []);
        } catch (error) {
          stats.cancelledSteps += job.steps - next;
          pending = null;
          cancelApply();
          fail(error && error.message ? error.message : String(error), job.steps - next);
          return;
        }
        scheduleApply(state);
        return;
      }

      clearApplySchedule(state);
      applying = null;
      pending = null;
      stats.threadDiagnostics = reply.threadDiagnostics || null;
      if (job.restoreThreadsAfterSuccess) {
        /* The serial retry has recovered the lost batch. Rebuild the Worker
           using the current selector value instead of pinning the session to 1 thread. */
        forceSingleThreadFallback = false;
        restoreThreadsAfterFallback = false;
      }
      var stillRunning = config.sim.isRunning();
      var currentOptions = config.options() || {};
      var currentFolder = executionFolder();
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

    /* Cheap check that nobody added, deleted or edited a body between two slices. */
    function motionKey(bodies) {
      return bodies.map(function (b) { return [b.id, b.m, b.x, b.y, b.z, b.vx, b.vy, b.vz].join(); }).join(";");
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
      var folder = executionFolder();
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
          var currentFolder = executionFolder();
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
      var folder = executionFolder();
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
          var currentFolder = executionFolder();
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
        var message = event && event.message ? event.message : "The physics Worker could not start.";
        if (!wasmEverReady) fail(message, undefined, true);
        else recoverWorker(message);
      };
      instance.onmessageerror = function () {
        if (worker !== instance) return;
        var message = "The physics Worker returned a message that could not be decoded.";
        if (!wasmEverReady) fail(message, undefined, true);
        else recoverWorker(message);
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

    /* A crashed or silent Worker is replaced off the UI thread. Its uncommitted batch
       is retried from the last state already applied to the simulator. */
    function recoverWorker(message) {
      if (!on || failed) return;
      var now = Date.now();
      restartTimes = restartTimes.filter(function (time) {
        return now - time < WORKER_RESTART_WINDOW_MS;
      });
      if (restartTimes.length >= MAX_WORKER_RESTARTS) {
        fail(message + " Automatic Worker restart limit reached; press Reset to try again.");
        return;
      }
      restartTimes.push(now);

      /* Retry unfinished threaded work serially, then rebuild the pool at the
         current selector value once that retry has been committed. */
      if (pending && pending.threads > 1) {
        forceSingleThreadFallback = true;
        restoreThreadsAfterFallback = true;
      } else if (pending && pending.folder === "dist-simd") {
        /* A one-thread SIMD Worker can stall independently of pthread dispatch. */
        forceSingleThreadFallback = true;
        forceScalarFallback = true;
      }

      var retrySteps = remainingPendingSteps();
      clearWatchdog();
      cancelApply();
      pending = null;
      generation++;

      var totalQueued = queuedSteps + retrySteps;
      queuedSteps = totalQueued;
      stats.maxQueuedSteps = Math.max(stats.maxQueuedSteps, queuedSteps);

      var old = worker;
      worker = null;
      try { if (old) old.terminate(); } catch (_) {}
      discardFallback();
      discardReplacement();
      loadedWorkerFolder = null;
      loadedWorkerThreads = null;
      stats.threadDiagnostics = null;
      stats.workerRestarts++;

      try {
        spawnWorker();
      } catch (error) {
        fail("The physics Worker could not be restarted: " +
          (error && error.message ? error.message : String(error)), undefined, !wasmEverReady);
        return;
      }
      if (typeof config.onRecover === "function") config.onRecover(message);
      launch();
    }

    function launch() {
      if (!on || failed || pending || queuedSteps < 1) return;
      if (!worker) {
        try { spawnWorker(); }
        catch (error) {
          fail("The physics Worker could not start: " +
            (error && error.message ? error.message : String(error)), undefined, !wasmEverReady);
          return;
        }
      }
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
      if (forceSingleThreadFallback || forceScalarFallback) {
        options = Object.assign({}, options, { threads: 1 });
      }
      var folder = executionFolder();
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

      var steps = Math.min(queuedSteps, maxBatchSize());
      queuedSteps -= steps;
      stats.lastBatchSteps = steps;
      var job = {
        id: ++nextId,
        generation: generation,
        steps: steps,
        threads: requestedThreads(options),
        folder: folder,
        bodyCount: bodies.length,
        progressSeen: false,
        lastProgressAt: null,
        restoreThreadsAfterSuccess: restoreThreadsAfterFallback && forceSingleThreadFallback,
        timeStep: options.timeStep,
        signature: signature(bodies, options)
      };
      pending = job;
      armWatchdog(job);
      try {
        worker.postMessage({
          id: job.id,
          generation: job.generation,
          steps: steps,
          options: options,
          folder: folder,
          bodies: bodies.map(bare)
        });
      } catch (error) {
        fail(error && error.message ? error.message : String(error), undefined, !wasmEverReady);
      }
    }

    return {
      active: function () { return on && !failed && !!worker; },
      setActive: function (value) {
        if (!value) {
          on = false;
          if (applying) {
            stats.cancelledSteps += remainingPendingSteps();
            cancelApply();
            pending = null;
          }
          cancelQueued();
          return false;
        }
        if (failed) return false;
        on = true;
        if (!worker) {
          try { spawnWorker(); }
          catch (error) {
            fail("The physics Worker could not start: " +
              (error && error.message ? error.message : String(error)), undefined, !wasmEverReady);
            return false;
          }
        }
        launch();
        return !failed && !!worker;
      },
      /* Reset is a hard boundary: terminate all Worker instances, invalidate old replies,
         cancel pending and queued steps, then create a fresh physics Worker. */
      reset: function () {
        generation++;
        clearWatchdog();
        if (pending) stats.cancelledSteps += remainingPendingSteps();
        cancelApply();
        pending = null;
        cancelQueued();
        var old = worker;
        worker = null;
        try { if (old) old.terminate(); } catch (_) {}
        discardFallback();
        discardReplacement();
        loadedWorkerFolder = null;
        loadedWorkerThreads = null;
        stats.threadDiagnostics = null;
        stats.threadSwitchError = null;
        restartTimes = [];
        failed = false;
        on = true;
        try {
          spawnWorker();
        } catch (error) {
          fail("Reset could not restart the physics Worker: " +
            (error && error.message ? error.message : String(error)), undefined, !wasmEverReady);
          return false;
        }
        return true;
      },
      request: function (steps) {
        if (!on || failed || !Number.isFinite(steps) || steps < 1) return;
        var incoming = Math.max(1, Math.floor(steps));
        stats.requestedSteps += incoming;
        recordQueuedSteps(incoming);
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
          pendingSteps: remainingPendingSteps(),
          queuedSteps: queuedSteps,
          threadDiagnostics: stats.threadDiagnostics,
          threadSwitchError: stats.threadSwitchError || null,
          queueLimit: null, /* No hard cap: all owed steps remain accounted for. */
          generation: generation,
          workerRestarts: stats.workerRestarts,
          watchdogRestarts: stats.watchdogRestarts,
          fallbackDiagnostics: {
            forcedSingleThread: forceSingleThreadFallback,
            restoreThreadsAfterFallback: restoreThreadsAfterFallback,
            loadedWorkerThreads: loadedWorkerThreads,
            replacementReady: replacementReady,
            replacementThreads: replacementThreads
          }
        };
      },
      /* Call after execution-only settings (for example CPU threads) change. */
      reconfigure: function () {
        if (failed) return;
        /* An explicit CPU-selector change is the user's request to try the new pool. */
        forceSingleThreadFallback = false;
        restoreThreadsAfterFallback = false;
        if (!worker && on) {
          try { spawnWorker(); }
          catch (error) {
            fail("The physics Worker could not start: " +
              (error && error.message ? error.message : String(error)), undefined, !wasmEverReady);
            return;
          }
        }
        if (loadedWorkerFolder !== null) {
          var options = config.options() || {};
          var folder = executionFolder();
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
