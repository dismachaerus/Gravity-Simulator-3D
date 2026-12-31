(function (root, factory) {
  "use strict";
  var createBridge = factory();
  if (typeof module === "object" && module.exports) module.exports = createBridge;
  else root.createGravityWasmBridge = createBridge;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /*
   * UI-independent adapter for Newtonian KDK, implicit EIH KDK and EIH RK4.
   * Owns reusable linear-memory buffers and makes one Wasm call per complete
   * integrator substep. JavaScript retains body objects and collision logic.
   */
  return function createGravityWasmBridge(Module) {
    if (!Module || typeof Module._malloc !== "function" ||
        typeof Module._free !== "function" ||
        typeof Module._gravity_eih1pn_zonal_rk4_step !== "function" ||
        typeof Module._gravity_newtonian_zonal_kdk_step !== "function" ||
        typeof Module._gravity_eih1pn_zonal_kdk_step !== "function" ||
        !Module.HEAPF64) {
      throw new Error("A compiled Emscripten gravity module is required.");
    }

    var capacity = 0;
    var buffers = Object.create(null);
    var disposed = false;
    var names = [
      "masses", "positions", "velocities", "accelerations",
      "radii", "j2", "j4", "j6", "axes",
      "nextPositions", "nextVelocities", "nextAccelerations"
    ];

    function ensureCapacity(bodyCount) {
      if (bodyCount <= capacity) return;
      var nextCapacity = Math.max(bodyCount, Math.max(8, capacity * 2));
      var lengths = {
        masses:nextCapacity,
        positions:nextCapacity * 3,
        velocities:nextCapacity * 3,
        accelerations:nextCapacity * 3,
        radii:nextCapacity,
        j2:nextCapacity,
        j4:nextCapacity,
        j6:nextCapacity,
        axes:nextCapacity * 3,
        nextPositions:nextCapacity * 3,
        nextVelocities:nextCapacity * 3,
        nextAccelerations:nextCapacity * 3
      };
      var next = Object.create(null);
      var allocated = [];
      try {
        names.forEach(function (name) {
          var ptr = Module._malloc(lengths[name] * Float64Array.BYTES_PER_ELEMENT);
          if (!ptr) throw new Error("Unable to allocate WebAssembly linear memory for " + name + ".");
          next[name] = {ptr:ptr,length:lengths[name]};
          allocated.push(ptr);
        });
      } catch (error) {
        allocated.forEach(function (ptr) { Module._free(ptr); });
        throw error;
      }
      names.forEach(function (name) {
        if (buffers[name]) Module._free(buffers[name].ptr);
      });
      buffers = next;
      capacity = nextCapacity;
    }

    function view(name, length) {
      var buffer = buffers[name];
      if (!buffer || length > buffer.length) {
        throw new Error("WebAssembly buffer capacity is insufficient for " + name + ".");
      }
      var start = buffer.ptr / Float64Array.BYTES_PER_ELEMENT;
      return Module.HEAPF64.subarray(start, start + length);
    }

    function checkStatus(status) {
      if (status === 0) return;
      var messages = {
        1:"Invalid argument passed to the WebAssembly physics core.",
        2:"Invalid body or planetary harmonic metadata passed to WebAssembly.",
        3:"Planetary J2/J4/J6 gravity requires zero softening.",
        4:"The WebAssembly physics core encountered an internal failure."
      };
      throw new Error(messages[status] || ("Unknown WebAssembly physics status: " + status));
    }

    function prepare(options, needsSpeedOfLight) {
      if (disposed) throw new Error("The WebAssembly physics bridge has been disposed.");
      options = options || {};
      var bodies = options.bodies;
      var n = bodies && bodies.length;
      var softening = options.softening == null ? 0 : options.softening;
      var includeZonal = options.zonalHarmonics === true;
      if (!Array.isArray(bodies) || !Number.isInteger(n) || n < 0 ||
          !Number.isFinite(options.timeStep) || options.timeStep <= 0 ||
          !Number.isFinite(options.G) || options.G < 0 ||
          !Number.isFinite(softening) || softening < 0 ||
          (needsSpeedOfLight &&
            (!Number.isFinite(options.speedOfLight) || options.speedOfLight <= 0))) {
        throw new Error("Invalid WebAssembly physics substep options.");
      }
      if (includeZonal && softening !== 0) {
        throw new Error("Planetary J2/J4/J6 gravity requires zero softening.");
      }
      if (n === 0) return {bodies:bodies,n:0,includeZonal:includeZonal};

      ensureCapacity(n);
      var m = view("masses", n);
      var p = view("positions", n * 3);
      var v = view("velocities", n * 3);
      var a = view("accelerations", n * 3);
      var radii = view("radii", n);
      var j2 = view("j2", n);
      var j4 = view("j4", n);
      var j6 = view("j6", n);
      var axes = view("axes", n * 3);
      var accelerationIsValid = options.accelerationIsValid === true;

      for (var i = 0; i < n; i++) {
        var body = bodies[i];
        if (!body) throw new Error("Missing body at index " + i + ".");
        m[i] = body.m;
        p[3 * i] = body.x; p[3 * i + 1] = body.y; p[3 * i + 2] = body.z;
        v[3 * i] = body.vx; v[3 * i + 1] = body.vy; v[3 * i + 2] = body.vz;
        var ax = body.ax, ay = body.ay, az = body.az;
        if (accelerationIsValid &&
            (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az))) {
          throw new Error("A valid acceleration cache contains a non-finite value.");
        }
        a[3 * i] = Number.isFinite(ax) ? ax : 0;
        a[3 * i + 1] = Number.isFinite(ay) ? ay : 0;
        a[3 * i + 2] = Number.isFinite(az) ? az : 0;

        var field = includeZonal ? body.zonalGravity : null;
        if (field) {
          var axis = field.spinAxis;
          if (!Number.isFinite(field.referenceRadius) || field.referenceRadius <= 0 ||
              !Array.isArray(axis) || axis.length !== 3 ||
              !axis.every(Number.isFinite)) {
            throw new Error("Invalid planetary harmonic metadata for " + (body.name || ("body " + i)) + ".");
          }
          radii[i] = field.referenceRadius;
          j2[i] = field.J2 == null ? 0 : field.J2;
          j4[i] = field.J4 == null ? 0 : field.J4;
          j6[i] = field.J6 == null ? 0 : field.J6;
          axes[3 * i] = axis[0];
          axes[3 * i + 1] = axis[1];
          axes[3 * i + 2] = axis[2];
        } else {
          radii[i] = 0; j2[i] = 0; j4[i] = 0; j6[i] = 0;
          axes[3 * i] = 0; axes[3 * i + 1] = 0; axes[3 * i + 2] = 0;
        }
      }

      return {
        bodies:bodies,n:n,softening:softening,
        includeZonal:includeZonal,
        accelerationIsValid:accelerationIsValid
      };
    }

    function commitState(state) {
      var n = state.n, bodies = state.bodies;
      var nextP = view("nextPositions", n * 3);
      var nextV = view("nextVelocities", n * 3);
      var nextA = view("nextAccelerations", n * 3);
      for (var i = 0; i < n; i++) {
        var body = bodies[i];
        body.x = nextP[3 * i]; body.y = nextP[3 * i + 1]; body.z = nextP[3 * i + 2];
        body.vx = nextV[3 * i]; body.vy = nextV[3 * i + 1]; body.vz = nextV[3 * i + 2];
        body.ax = nextA[3 * i]; body.ay = nextA[3 * i + 1]; body.az = nextA[3 * i + 2];
      }
    }

    function advanceEihSubstep(options) {
      var state = prepare(options, true);
      if (state.n === 0) return;
      var status = Module._gravity_eih1pn_zonal_rk4_step(
        state.n, options.timeStep, options.G, options.speedOfLight, state.softening,
        buffers.masses.ptr, buffers.positions.ptr, buffers.velocities.ptr,
        buffers.radii.ptr, buffers.j2.ptr, buffers.j4.ptr, buffers.j6.ptr,
        buffers.axes.ptr, buffers.accelerations.ptr,
        state.accelerationIsValid ? 1 : 0,
        buffers.nextPositions.ptr, buffers.nextVelocities.ptr,
        buffers.nextAccelerations.ptr, state.includeZonal ? 1 : 0
      );
      checkStatus(status);
      commitState(state);
    }

    function advanceNewtonianSubstep(options) {
      var state = prepare(options, false);
      if (state.n === 0) return;
      var status = Module._gravity_newtonian_zonal_kdk_step(
        state.n, options.timeStep, options.G, state.softening,
        buffers.masses.ptr, buffers.positions.ptr, buffers.velocities.ptr,
        buffers.radii.ptr, buffers.j2.ptr, buffers.j4.ptr, buffers.j6.ptr,
        buffers.axes.ptr, buffers.accelerations.ptr,
        state.accelerationIsValid ? 1 : 0,
        buffers.nextPositions.ptr, buffers.nextVelocities.ptr,
        buffers.nextAccelerations.ptr, state.includeZonal ? 1 : 0
      );
      checkStatus(status);
      commitState(state);
    }

    function advanceEihKdkSubstep(options) {
      var state = prepare(options, true);
      if (state.n === 0) return;
      var iterations = options.fixedPointIterations == null
        ? 2 : options.fixedPointIterations;
      if (iterations !== 2) {
        throw new Error("EIH KDK uses exactly 2 fixed-point iterations.");
      }
      var status = Module._gravity_eih1pn_zonal_kdk_step(
        state.n, options.timeStep, options.G, options.speedOfLight, state.softening,
        buffers.masses.ptr, buffers.positions.ptr, buffers.velocities.ptr,
        buffers.radii.ptr, buffers.j2.ptr, buffers.j4.ptr, buffers.j6.ptr,
        buffers.axes.ptr, buffers.accelerations.ptr,
        state.accelerationIsValid ? 1 : 0,
        iterations,
        buffers.nextPositions.ptr, buffers.nextVelocities.ptr,
        buffers.nextAccelerations.ptr, state.includeZonal ? 1 : 0
      );
      checkStatus(status);
      commitState(state);
    }

    function advanceNewtonianSubsteps(options, substeps) {
      if (!Number.isInteger(substeps) || substeps < 1) {
        throw new Error("A batched Newtonian advance requires a positive substep count.");
      }
      var state = prepare(options, false);
      if (state.n === 0) return;
      var status = Module._gravity_newtonian_zonal_kdk_advance(
        state.n, substeps, options.timeStep, options.G, state.softening,
        buffers.masses.ptr, buffers.positions.ptr, buffers.velocities.ptr,
        buffers.radii.ptr, buffers.j2.ptr, buffers.j4.ptr, buffers.j6.ptr,
        buffers.axes.ptr, buffers.accelerations.ptr,
        state.accelerationIsValid ? 1 : 0,
        buffers.nextPositions.ptr, buffers.nextVelocities.ptr,
        buffers.nextAccelerations.ptr, state.includeZonal ? 1 : 0
      );
      checkStatus(status);
      commitState(state);
    }

    function advanceEihKdkSubsteps(options, substeps) {
      if (!Number.isInteger(substeps) || substeps < 1) {
        throw new Error("A batched EIH advance requires a positive substep count.");
      }
      var state = prepare(options, true);
      if (state.n === 0) return;
      var iterations = options.fixedPointIterations == null
        ? 2 : options.fixedPointIterations;
      if (iterations !== 2) {
        throw new Error("EIH KDK uses exactly 2 fixed-point iterations.");
      }
      var status = Module._gravity_eih1pn_zonal_kdk_advance(
        state.n, substeps, options.timeStep, options.G, options.speedOfLight, state.softening,
        buffers.masses.ptr, buffers.positions.ptr, buffers.velocities.ptr,
        buffers.radii.ptr, buffers.j2.ptr, buffers.j4.ptr, buffers.j6.ptr,
        buffers.axes.ptr, buffers.accelerations.ptr,
        state.accelerationIsValid ? 1 : 0,
        iterations,
        buffers.nextPositions.ptr, buffers.nextVelocities.ptr,
        buffers.nextAccelerations.ptr, state.includeZonal ? 1 : 0
      );
      checkStatus(status);
      commitState(state);
    }

    function dispose() {
      if (disposed) return;
      names.forEach(function (name) {
        if (buffers[name]) Module._free(buffers[name].ptr);
      });
      buffers = Object.create(null);
      capacity = 0;
      disposed = true;
    }

    return {
      advanceEihSubstep:advanceEihSubstep,
      advanceNewtonianSubstep:advanceNewtonianSubstep,
      advanceEihKdkSubstep:advanceEihKdkSubstep,
      advanceNewtonianSubsteps:advanceNewtonianSubsteps,
      advanceEihKdkSubsteps:advanceEihKdkSubsteps,
      dispose:dispose,
      getCapacity:function () { return capacity; }
    };
  };
});
