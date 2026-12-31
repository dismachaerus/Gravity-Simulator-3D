/* C++/WebAssembly physics Worker. Each returned snapshot represents one outer step. */
"use strict";
/* The shared collision-model module is also used on the main thread and expects window. */
self.window = self;
var bridges = Object.create(null);

/* Compact, fixed-width transfer format for each outer-step body state:
   id, mass, position, velocity, acceleration, and mutable collision radii. */
var PACKED_BODY_STRIDE = 14;
function packBodyState(target, offset, body) {
  target[offset] = body.id;
  target[offset + 1] = body.m;
  target[offset + 2] = body.x;
  target[offset + 3] = body.y;
  target[offset + 4] = body.z;
  target[offset + 5] = body.vx;
  target[offset + 6] = body.vy;
  target[offset + 7] = body.vz;
  target[offset + 8] = body.ax;
  target[offset + 9] = body.ay;
  target[offset + 10] = body.az;
  target[offset + 11] = body.visualRadius == null ? NaN : body.visualRadius;
  target[offset + 12] = body.solidRadius == null ? NaN : body.solidRadius;
  target[offset + 13] = body.presetRadiusUnits == null ? NaN : body.presetRadiusUnits;
}

var modules = Object.create(null);

function debugMulticore(request, eventName, detail) {
  if (self.__GRAVITY_MULTICORE_DEBUG === true &&
      request && request.options && request.options.debugMulticore && self.console) {
    console.info("[multicore-debug]", eventName, detail || "");
  }
}

async function makeBridge(folder, requestedThreads) {
  if (folder === "dist-mt") self.__GRAVITY_THREADS_REQUESTED = requestedThreads;
  var hasWorkerLocation = !!(self.location && self.location.href);
  var mainScriptUrl = hasWorkerLocation
    ? new URL(folder + "/gravity-core.js", self.location.href).href
    : folder + "/gravity-core.js";
  importScripts("../physics/merge-overlap.js", "bridge.js", mainScriptUrl);
  debugMulticore({ options: { debugMulticore: true } }, "module-factory-start", {
    folder: folder,
    requestedThreads: requestedThreads || 1,
    workerHardwareConcurrency: self.navigator && self.navigator.hardwareConcurrency,
    crossOriginIsolated: self.crossOriginIsolated
  });
  var module = await createGravityWasm({
    mainScriptUrlOrBlob: mainScriptUrl,
    locateFile: function (path) {
      var asset = folder + "/" + path.split("/").pop();
      return hasWorkerLocation ? new URL(asset, self.location.href).href : asset;
    }
  });
  debugMulticore({ options: { debugMulticore: true } }, "module-factory-complete", { folder: folder });
  modules[folder] = module;
  return createGravityWasmBridge(module);
}

/* The threaded build needs shared memory; without it, or on any failure, stay single-threaded. */
async function threadedBridge(folder, threads) {
  if (threads <= 1 && bridges["dist-mt"] && modules["dist-mt"]) {
    modules["dist-mt"]._gravity_set_threads(1);
    return bridges["dist-mt"];
  }
  if (threads > 1 && self.crossOriginIsolated && !bridges.noThreads) {
    try {
      var bridge = bridges["dist-mt"] || (bridges["dist-mt"] = await makeBridge("dist-mt", threads));
      var activeThreads = modules["dist-mt"]._gravity_set_threads(threads);
      if (activeThreads !== threads) throw new Error("Requested " + threads + " CPU threads, but activated " + activeThreads + ".");
      return bridge;
    } catch (error) {
      bridges.noThreads = true;
      console.warn("Multicore physics unavailable; using one thread.", error);
    }
  }
  return bridgeFor(folder);
}

async function bridgeFor(folder) {
  if (bridges[folder]) return bridges[folder];
  try {
    bridges[folder] = await makeBridge(folder);
  } catch (error) {
    if (folder !== "dist-simd") throw error;
    bridges.dist = await makeBridge("dist");
    bridges["dist-simd"] = bridges.dist;
  }
  return bridges[folder];
}

function collide(job, mergeEvents) {
  if (!job.options.mergeOnCollision) return false;
  var result = GravityCollisionModels.mergeOverlap.resolve({
    bodies: job.bodies,
    massRadiusScale: job.options.massRadiusScale
  });
  job.bodies = result.bodies;
  if (mergeEvents && result.merges) {
    Array.prototype.push.apply(mergeEvents, result.merges);
  }
  return result.changed === true;
}

self.onmessage = async function (event) {
  var request = event.data;
  if (request && request.type === "prepare-scalar") {
    try {
      var scalarFolder = request.folder || "dist-simd";
      await bridgeFor(scalarFolder);
      self.postMessage({
        type: "prepared-scalar",
        id: request.id,
        folder: scalarFolder
      });
    } catch (error) {
      self.postMessage({
        type: "prepare-error",
        id: request.id,
        error: String(error && error.message || error)
      });
    }
    return;
  }
  if (request && request.type === "prepare") {
    try {
      var folder = request.folder || "dist-simd";
      await threadedBridge(folder, request.threads);
      var preparedModule = modules["dist-mt"];
      self.postMessage({
        type: "prepared",
        id: request.id,
        folder: folder,
        requestedThreads: request.threads,
        configuredThreads: preparedModule ? preparedModule._gravity_get_threads() : 1,
        threadedModuleLoaded: !!preparedModule
      });
    } catch (error) {
      self.postMessage({
        type: "prepare-error",
        id: request.id,
        error: String(error && error.message || error)
      });
    }
    return;
  }
  try {
    var options = request.options || {};
    self.__GRAVITY_MULTICORE_DEBUG = options.debugMulticore === true;
    debugMulticore(request, "message-received", {
      model: options.model, threads: options.threads,
      isolated: self.crossOriginIsolated, steps: request.steps
    });
    if (!Number.isInteger(request.steps) || request.steps < 1 || request.steps > 60 ||
        !Number.isInteger(options.substeps) || options.substeps < 1 ||
        !Number.isFinite(options.timeStep) || options.timeStep <= 0 ||
        !Array.isArray(request.bodies)) {
      throw new Error("Invalid physics Worker batch.");
    }

    debugMulticore(request, "bridge-load-start", { folder: request.folder || "dist-simd" });
    var bridge = await threadedBridge(request.folder || "dist-simd", request.options.threads);
    var threadedModule = modules["dist-mt"];
    var threadedModuleLoaded = !!(threadedModule && bridges["dist-mt"]);
    var dispatchesBefore = threadedModuleLoaded
      ? threadedModule._gravity_get_parallel_dispatches() : 0;
    debugMulticore(request, "bridge-ready", {
      threadedModuleLoaded: !!modules["dist-mt"],
      requestedThreads: options.threads
    });
    var job = {
      bodies: request.bodies,
      options: options
    };
    var advance = options.model === "eih1pn"
      ? bridge.advanceEihKdkSubstep : bridge.advanceNewtonianSubstep;
    var advanceBatch = options.model === "eih1pn"
      ? bridge.advanceEihKdkSubsteps : bridge.advanceNewtonianSubsteps;
    if (typeof advance !== "function") throw new Error("The selected WebAssembly integrator is unavailable.");
    var canBatchSubsteps = !options.mergeOnCollision &&
      typeof advanceBatch === "function";
    var substepsPerBatch = canBatchSubsteps ? 8 : 1;
    var call = Object.assign({}, options, {
      bodies: job.bodies,
      timeStep: options.timeStep / options.substeps
    });
    var valid = options.accelerationIsValid === true;
    var states = [];
    var maxBodies = job.bodies.length;
    var packed = new Float64Array(request.steps * maxBodies * PACKED_BODY_STRIDE);
    var lastProgressAt = Date.now();
    self.postMessage({
      type: "progress",
      id: request.id,
      generation: request.generation,
      stage: "ready",
      completedSteps: 0,
      completedSubsteps: 0
    });
    function reportProgress(completedSteps, completedSubsteps, force) {
      var now = Date.now();
      if (!force && now - lastProgressAt < 500) return;
      lastProgressAt = now;
      self.postMessage({
        type: "progress",
        id: request.id,
        generation: request.generation,
        completedSteps: completedSteps,
        completedSubsteps: completedSubsteps
      });
    }

    for (var step = 0; step < request.steps; step++) {
      if (step > 0 && collide(job)) valid = false;
      var mergeEvents = [];
      for (var k = 0; k < options.substeps;) {
        if (k > 0 && !canBatchSubsteps && collide(job, mergeEvents)) valid = false;
        call.bodies = job.bodies;
        call.accelerationIsValid = valid;
        var batchCount = Math.min(substepsPerBatch, options.substeps - k);
        if (step === 0 && k === 0) debugMulticore(request, "first-native-call-start", { model: options.model });
        if (batchCount > 1) advanceBatch.call(bridge, call, batchCount);
        else advance.call(bridge, call);
        if (step === 0 && k === 0) debugMulticore(request, "first-native-call-complete", { model: options.model });
        valid = true;
        k += batchCount;
        reportProgress(step, k, false);
      }
      var offset = step * maxBodies * PACKED_BODY_STRIDE;
      for (var bodyIndex = 0; bodyIndex < job.bodies.length; bodyIndex++) {
        packBodyState(packed, offset + bodyIndex * PACKED_BODY_STRIDE, job.bodies[bodyIndex]);
      }
      states.push({
        offset: offset,
        bodyCount: job.bodies.length,
        merges: mergeEvents,
        accelerationIsValid: valid
      });
      /* Always publish outer-step completion, even when the substep heartbeat
         interval has not elapsed. */
      reportProgress(step + 1, options.substeps, true);
    }
    debugMulticore(request, "batch-complete", { returnedSteps: states.length });
    var configuredThreads = threadedModuleLoaded
      ? threadedModule._gravity_get_threads() : 1;
    var parallelDispatches = threadedModuleLoaded
      ? threadedModule._gravity_get_parallel_dispatches() - dispatchesBefore : 0;
    var threadDiagnostics = {
      model: options.model,
      requestedThreads: Number(options.threads) || 1,
      configuredThreads: configuredThreads,
      activeThreads: parallelDispatches > 0 ? configuredThreads : 1,
      parallelDispatches: parallelDispatches,
      threadedModuleLoaded: threadedModuleLoaded
    };
    self.postMessage({
      id: request.id,
      generation: request.generation,
      states: states,
      packed: packed.buffer,
      threadDiagnostics: threadDiagnostics
    }, [packed.buffer]);
  } catch (error) {
    debugMulticore(request, "worker-error", { message: String(error && error.message || error) });
    self.postMessage({
      id: request.id,
      generation: request.generation,
      error: String(error && error.message || error)
    });
  }
};
