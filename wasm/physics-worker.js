/* C++/WebAssembly physics Worker. Each returned snapshot represents one outer step. */
"use strict";
/* The shared collision-model module is also used on the main thread and expects window. */
self.window = self;
var bridges = Object.create(null);

function snapshotBody(body) {
  var out = {};
  Object.keys(body).forEach(function (key) {
    if (key !== "tr" && key !== "anchor") out[key] = body[key];
  });
  return out;
}

async function makeBridge(folder) {
  importScripts("../physics/merge-overlap.js", "bridge.js", folder + "/gravity-core.js");
  var module = await createGravityWasm({
    locateFile: function (path) { return folder + "/" + path.split("/").pop(); }
  });
  return createGravityWasmBridge(module);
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

function collide(job) {
  if (!job.options.mergeOnCollision) return false;
  var result = GravityCollisionModels.mergeOverlap.resolve({
    bodies: job.bodies,
    selected: job.selected,
    followed: job.followed,
    massRadiusScale: job.options.massRadiusScale
  });
  job.bodies = result.bodies;
  job.selected = result.selected;
  job.followed = result.followed;
  return result.changed === true;
}

self.onmessage = async function (event) {
  var request = event.data;
  try {
    var options = request.options || {};
    if (!Number.isInteger(request.steps) || request.steps < 1 || request.steps > 60 ||
        !Number.isInteger(options.substeps) || options.substeps < 1 ||
        !Number.isFinite(options.timeStep) || options.timeStep <= 0 ||
        !Array.isArray(request.bodies)) {
      throw new Error("Invalid physics Worker batch.");
    }

    var bridge = await bridgeFor(request.folder || "dist-simd");
    var job = {
      bodies: request.bodies,
      selected: request.selectedId == null
        ? null : request.bodies.find(function (body) { return body.id === request.selectedId; }) || null,
      followed: request.followedId == null
        ? null : request.bodies.find(function (body) { return body.id === request.followedId; }) || null,
      options: options
    };
    var advance = options.model === "eih1pn"
      ? bridge.advanceEihKdkSubstep : bridge.advanceNewtonianSubstep;
    if (typeof advance !== "function") throw new Error("The selected WebAssembly integrator is unavailable.");
    var call = Object.assign({}, options, {
      bodies: job.bodies,
      timeStep: options.timeStep / options.substeps
    });
    var valid = options.accelerationIsValid === true;
    var states = [];

    for (var step = 0; step < request.steps; step++) {
      if (step > 0 && collide(job)) valid = false;
      for (var k = 0; k < options.substeps; k++) {
        if (k > 0 && collide(job)) valid = false;
        call.bodies = job.bodies;
        call.accelerationIsValid = valid;
        advance.call(bridge, call);
        valid = true;
      }
      states.push({
        bodies: job.bodies.map(snapshotBody),
        selectedId: job.selected ? job.selected.id : null,
        followedId: job.followed ? job.followed.id : null,
        accelerationIsValid: valid
      });
    }
    self.postMessage({ id: request.id, states: states });
  } catch (error) {
    self.postMessage({ id: request.id, error: String(error && error.message || error) });
  }
};
