/* Main-thread queue and state handoff for the C++/WebAssembly physics Worker. */
(function (root) {
  "use strict";
  var HISTORY = ["tr", "anchor"];

  function bare(body) {
    var out = {};
    Object.keys(body).forEach(function (key) {
      if (HISTORY.indexOf(key) < 0) out[key] = body[key];
    });
    return out;
  }

  function signature(bodies, options) {
    var state = bodies.map(function (body) {
      return [
        body.id, body.m, body.x, body.y, body.z, body.vx, body.vy, body.vz,
        body.ax, body.ay, body.az, body.solidRadius, body.presetRadiusUnits,
        body.zonalGravity || null
      ];
    });
    return JSON.stringify(options) + "|" + JSON.stringify(state);
  }

  root.createGravityWorkerStepper = function (config) {
    var worker = new Worker(config.workerUrl || "physics-worker.js");
    var pending = null, queuedSteps = 0, nextId = 0, on = false, failed = false;

    function queueLimit() {
      var value = typeof config.maxQueuedSteps === "function"
        ? config.maxQueuedSteps() : config.maxQueuedSteps;
      return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 120;
    }

    function fail(message) {
      if (failed) return;
      failed = true; on = false; pending = null; queuedSteps = 0;
      try { worker.terminate(); } catch (_) {}
      if (typeof config.onError === "function") config.onError(message);
    }

    function launch() {
      if (!on || failed || pending || queuedSteps < 1) return;
      var snapshot = config.sim.snapshot();
      var bodies = snapshot.bodies || [];
      if (!bodies.length) { queuedSteps = 0; return; }
      var options = config.options();
      var maxBatch = Number.isFinite(config.maxBatchSteps)
        ? Math.max(1, Math.floor(config.maxBatchSteps)) : 60;
      var steps = Math.min(queuedSteps, maxBatch);
      queuedSteps -= steps;
      var selection = {
        selectedId: snapshot.selectedId == null ? null : snapshot.selectedId,
        followedId: snapshot.followedId == null ? null : snapshot.followedId
      };
      var job = {
        id: ++nextId, steps: steps, timeStep: options.timeStep,
        selection: selection, signature: signature(bodies, options)
      };
      pending = job;
      try {
        worker.postMessage({
          id: job.id, steps: steps, options: options,
          folder: typeof config.folder === "function" ? config.folder() : (config.folder || "dist-simd"),
          selectedId: selection.selectedId, followedId: selection.followedId,
          bodies: bodies.map(bare)
        });
      } catch (error) {
        fail(error && error.message ? error.message : String(error));
      }
    }

    worker.onerror = function (event) {
      fail(event && event.message ? event.message : "The physics Worker could not start.");
    };

    worker.onmessage = function (event) {
      var reply = event.data, job = pending;
      if (!job || !reply || reply.id !== job.id) return;
      pending = null;
      if (reply.error) { fail(reply.error); return; }

      var snapshot = config.sim.snapshot();
      if (!on || !config.sim.isRunning() ||
          signature(snapshot.bodies || [], config.options()) !== job.signature) {
        queuedSteps = 0;
        return;
      }

      try {
        if (!Array.isArray(reply.states) || reply.states.length !== job.steps) {
          throw new Error("The physics Worker returned an incomplete outer-step batch.");
        }
        for (var i = 0; i < reply.states.length; i++) {
          if (typeof config.sim.applyWorkerStep !== "function") {
            throw new Error("The simulator does not expose the Worker state handoff.");
          }
          config.sim.applyWorkerStep(reply.states[i], job.timeStep, job.selection);
        }
      } catch (error) {
        fail(error && error.message ? error.message : String(error));
        return;
      }
      launch();
    };

    return {
      active: function () { return on && !failed; },
      setActive: function (value) {
        if (failed && value) return;
        on = !!value;
        if (!on) queuedSteps = 0;
        else launch();
      },
      request: function (steps) {
        if (!on || failed || !Number.isFinite(steps) || steps < 1) return;
        queuedSteps = Math.min(queueLimit(), queuedSteps + Math.max(1, Math.floor(steps)));
        launch();
      },
      queuedSteps: function () { return queuedSteps; }
    };
  };
})(window);
