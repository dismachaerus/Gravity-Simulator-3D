/* Main-thread side of the physics worker. One request in flight; drawing never waits for it. */
(function (root) {
  "use strict";
  var FIELDS = ["x", "y", "z", "vx", "vy", "vz", "ax", "ay", "az"], HISTORY = ["tr", "anchor"];

  function signature(bodies, options) {
    return JSON.stringify(options) + bodies.map(function (b) { return [b.id, b.m, b.x, b.y, b.z, b.vx, b.vy, b.vz].join(); }).join(";");
  }
  function bare(body) {
    var out = {};
    Object.keys(body).forEach(function (k) { if (HISTORY.indexOf(k) < 0) out[k] = body[k]; });
    return out;
  }

  /* config: sim (window.GravitySimulator), options() -> physics options, folder(), onError(message) */
  root.createGravityWorkerStepper = function (config) {
    var worker = new Worker("physics-worker.js"), pending = null, id = 0, on = false;
    function fail(message) { on = false; pending = null; config.onError(message); }
    worker.onerror = function (e) { fail(e.message || "The physics worker could not start."); };
    worker.onmessage = function (event) {
      var reply = event.data, job = pending;
      if (!job || reply.id !== job.id) return;
      pending = null;
      if (reply.error) return fail(reply.error);
      var bodies = config.sim.snapshot().bodies;
      /* Discard the result if anything was added, edited or reloaded while it was computed. */
      if (!on || !config.sim.isRunning() || signature(bodies, config.options()) !== job.signature) return;
      var size = bodies.length * FIELDS.length;
      for (var step = 0; step < job.steps; step++) {
        /* applyStep returns false when a collision changed the bodies: the rest is then stale. */
        if (!config.sim.applyStep(reply.states.subarray(step * size, (step + 1) * size), FIELDS, job.timeStep)) break;
      }
    };
    return {
      active: function () { return on; },
      setActive: function (value) { on = !!value; pending = null; },
      request: function (steps) {
        if (pending || steps < 1) return;
        var bodies = config.sim.snapshot().bodies, options = config.options();
        if (!bodies.length) return;
        pending = { id: ++id, steps: steps, timeStep: options.timeStep, signature: signature(bodies, options) };
        worker.postMessage({ id: id, steps: steps, options: options, folder: config.folder(), bodies: bodies.map(bare) });
      }
    };
  };
})(window);
