/* Runs the C++ core off the main thread. Request: bodies, step count and physics options.
   Reply: x,y,z,vx,vy,vz,ax,ay,az of every body after each outer step. */
/* global importScripts, createGravityWasm, createGravityWasmBridge */
"use strict";
var FIELDS = ["x", "y", "z", "vx", "vy", "vz", "ax", "ay", "az"], bridges = {};

async function bridgeFor(folder) {
  if (!bridges[folder]) {
    importScripts("bridge.js", folder + "/gravity-core.js");
    var module = await createGravityWasm({ locateFile: function (p) { return folder + "/" + p.split("/").pop(); } });
    bridges[folder] = createGravityWasmBridge(module);
  }
  return bridges[folder];
}

self.onmessage = async function (event) {
  var job = event.data;
  try {
    var bridge = await bridgeFor(job.folder), bodies = job.bodies, o = job.options;
    var advance = o.model === "eih1pn" ? bridge.advanceEihKdkSubstep : bridge.advanceNewtonianSubstep;
    var out = new Float64Array(job.steps * bodies.length * FIELDS.length), at = 0, valid = false;
    var call = Object.assign({}, o, { bodies: bodies, timeStep: o.timeStep / o.substeps });
    for (var step = 0; step < job.steps; step++) {
      for (var k = 0; k < o.substeps; k++) {
        call.accelerationIsValid = valid;
        advance.call(bridge, call);
        valid = true;
      }
      for (var i = 0; i < bodies.length; i++) {
        for (var f = 0; f < FIELDS.length; f++) out[at++] = bodies[i][FIELDS[f]];
      }
    }
    self.postMessage({ id: job.id, states: out }, [out.buffer]);
  } catch (error) {
    self.postMessage({ id: job.id, error: String(error && error.message || error) });
  }
};
