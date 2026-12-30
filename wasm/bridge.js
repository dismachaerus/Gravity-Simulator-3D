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
        typeof Module._gravity_kdk_advance_outer_step !== "function" ||
        !Module.HEAPF64 || !Module.HEAP32) {
      throw new Error("A compiled Emscripten gravity module is required.");
    }

    var capacity = 0;
    var buffers = Object.create(null);
    var intBuffers = Object.create(null);
    var disposed = false;
    var names = [
      "masses", "positions", "velocities", "accelerations",
      "radii", "j2", "j4", "j6", "axes", "collisionRadii",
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
        collisionRadii:nextCapacity,
        nextPositions:nextCapacity * 3,
        nextVelocities:nextCapacity * 3,
        nextAccelerations:nextCapacity * 3
      };
      var next = Object.create(null);
      var allocated = [];
      var mergePtr = 0, countsPtr = 0;
      try {
        names.forEach(function (name) {
          var ptr = Module._malloc(lengths[name] * Float64Array.BYTES_PER_ELEMENT);
          if (!ptr) throw new Error("Unable to allocate WebAssembly linear memory for " + name + ".");
          next[name] = {ptr:ptr,length:lengths[name]};
          allocated.push(ptr);
        });
        mergePtr = Module._malloc(nextCapacity * 2 * Int32Array.BYTES_PER_ELEMENT);
        if (!mergePtr) throw new Error("Unable to allocate WebAssembly collision merge buffer.");
        allocated.push(mergePtr);
        countsPtr = Module._malloc(3 * Int32Array.BYTES_PER_ELEMENT);
        if (!countsPtr) throw new Error("Unable to allocate WebAssembly result-count buffer.");
        allocated.push(countsPtr);
      } catch (error) {
        allocated.forEach(function (ptr) { Module._free(ptr); });
        throw error;
      }
      names.forEach(function (name) {
        if (buffers[name]) Module._free(buffers[name].ptr);
      });
      if (intBuffers.mergePairs) Module._free(intBuffers.mergePairs.ptr);
      if (intBuffers.counts) Module._free(intBuffers.counts.ptr);
      buffers = next;
      intBuffers.mergePairs = {ptr:mergePtr,length:nextCapacity * 2};
      intBuffers.counts = {ptr:countsPtr,length:3};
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
      var collisionRadii = view("collisionRadii", n);
      var accelerationIsValid = options.accelerationIsValid === true;
      var collisionEnabled = options.mergeOnCollision === true;
      var massRadiusScale = options.massRadiusScale == null ? 1.2 : options.massRadiusScale;
      if (collisionEnabled && (!Number.isFinite(massRadiusScale) || massRadiusScale < 0)) {
        throw new Error("Collision mass-radius scale must be finite and non-negative.");
      }

      for (var i = 0; i < n; i++) {
        var body = bodies[i];
        if (!body) throw new Error("Missing body at index " + i + ".");
        m[i] = body.m;
        p[3 * i] = body.x; p[3 * i + 1] = body.y; p[3 * i + 2] = body.z;
        v[3 * i] = body.vx; v[3 * i + 1] = body.vy; v[3 * i + 2] = body.vz;
        var collisionRadius = body.solidRadius != null
          ? body.solidRadius : massRadiusScale * Math.cbrt(body.m);
        if (collisionEnabled &&
            (!Number.isFinite(collisionRadius) || collisionRadius < 0)) {
          throw new Error("Invalid collision radius for " + (body.name || ("body " + i)) + ".");
        }
        collisionRadii[i] = collisionRadius;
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

    function combineMergedBodyProperties(survivor, removed, massRadiusScale) {
      var survivorMass = survivor.m;
      var removedMass = removed.m;
      var combinedMass = survivorMass + removedMass;
      function effectiveRadius(body) {
        return body.solidRadius != null
          ? body.solidRadius : massRadiusScale * Math.cbrt(body.m);
      }
      function join(a, b) { return Math.cbrt(a * a * a + b * b * b); }

      var combinedSolid = survivor.solidRadius != null || removed.solidRadius != null
        ? join(effectiveRadius(survivor), effectiveRadius(removed)) : null;

      if (survivor.visualRadius != null || removed.visualRadius != null) {
        var survivorVisual = survivor.visualRadius != null
          ? survivor.visualRadius : 1.8 * Math.cbrt(survivorMass);
        var removedVisual = removed.visualRadius != null
          ? removed.visualRadius : 1.8 * Math.cbrt(removedMass);
        survivor.visualRadius = join(survivorVisual, removedVisual);
      }
      if (survivor.presetRadiusUnits != null) {
        var otherPresetRadius = removed.solidRadius != null
          ? removed.solidRadius : removed.presetRadiusUnits;
        survivor.presetRadiusUnits = combinedSolid != null
          ? combinedSolid
          : otherPresetRadius != null
            ? join(survivor.presetRadiusUnits, otherPresetRadius)
            : survivor.presetRadiusUnits * Math.cbrt(combinedMass / survivorMass);
      }
      if (combinedSolid != null) survivor.solidRadius = combinedSolid;
      survivor.m = combinedMass;
    }

    /* Execute all configured KDK substeps and collision merges in one Wasm call. */
    function advanceOuterStep(options) {
      options = options || {};
      var isEih = options.model === "eih1pn";
      if (!isEih && options.model !== "newtonian") {
        throw new Error("Unknown WebAssembly physics model: " + options.model);
      }
      var state = prepare(options, isEih);
      if (state.n === 0) {
        return {
          bodies:state.bodies,
          merges:[],
          accelerationIsValid:state.accelerationIsValid,
          collisionManaged:true
        };
      }

      var substeps = options.substeps;
      if (!Number.isInteger(substeps) || substeps < 1) {
        throw new Error("KDK outer step requires a positive integer substep count.");
      }
      if (isEih && options.fixedPointIterations != null && options.fixedPointIterations !== 2) {
        throw new Error("EIH KDK uses exactly 2 fixed-point iterations.");
      }
      var massRadiusScale = options.massRadiusScale == null ? 1.2 : options.massRadiusScale;
      var collisionEnabled = options.mergeOnCollision === true;
      if (collisionEnabled && (!Number.isFinite(massRadiusScale) || massRadiusScale < 0)) {
        throw new Error("Collision mass-radius scale must be finite and non-negative.");
      }

      var countsPtr = intBuffers.counts.ptr;
      var mergeCountPtr = countsPtr + Int32Array.BYTES_PER_ELEMENT;
      var validPtr = mergeCountPtr + Int32Array.BYTES_PER_ELEMENT;
      var status = Module._gravity_kdk_advance_outer_step(
        state.n, substeps, options.timeStep / substeps, isEih ? 1 : 0,
        options.G, isEih ? options.speedOfLight : 0, state.softening,
        buffers.masses.ptr, buffers.positions.ptr, buffers.velocities.ptr,
        buffers.accelerations.ptr, state.accelerationIsValid ? 1 : 0,
        buffers.radii.ptr, buffers.j2.ptr, buffers.j4.ptr, buffers.j6.ptr,
        buffers.axes.ptr, state.includeZonal ? 1 : 0,
        collisionEnabled ? 1 : 0, buffers.collisionRadii.ptr, massRadiusScale,
        countsPtr, intBuffers.mergePairs.ptr, state.n, mergeCountPtr, validPtr
      );
      checkStatus(status);

      var resultCounts = Module.HEAP32.subarray(
        countsPtr / Int32Array.BYTES_PER_ELEMENT,
        countsPtr / Int32Array.BYTES_PER_ELEMENT + 3
      );
      var finalCount = resultCounts[0];
      var mergeCount = resultCounts[1];
      var accelerationIsValid = resultCounts[2] === 1;
      if (finalCount < 0 || finalCount > state.n ||
          mergeCount < 0 || mergeCount > state.n - finalCount) {
        throw new Error("The WebAssembly outer-step returned invalid body or merge counts.");
      }

      var bodies = state.bodies;
      var merges = [];
      if (mergeCount > 0) {
        var pairs = Module.HEAP32.subarray(
          intBuffers.mergePairs.ptr / Int32Array.BYTES_PER_ELEMENT,
          intBuffers.mergePairs.ptr / Int32Array.BYTES_PER_ELEMENT + mergeCount * 2
        );
        for (var k = 0; k < mergeCount; k++) {
          var survivorIndex = pairs[2 * k];
          var removedIndex = pairs[2 * k + 1];
          if (survivorIndex < 0 || survivorIndex >= bodies.length ||
              removedIndex < 0 || removedIndex >= bodies.length ||
              survivorIndex === removedIndex) {
            throw new Error("The WebAssembly outer-step returned an invalid collision pair.");
          }
          var survivor = bodies[survivorIndex];
          var removed = bodies[removedIndex];
          if (!survivor || !removed) {
            throw new Error("The WebAssembly outer-step returned an unknown collision pair.");
          }
          merges.push({removedId:removed.id,survivorId:survivor.id});
          combineMergedBodyProperties(survivor, removed, massRadiusScale);
          bodies.splice(removedIndex, 1);
        }
      }
      if (bodies.length !== finalCount) {
        throw new Error("The WebAssembly outer-step body count does not match the merge events.");
      }

      var m = view("masses", finalCount);
      var p = view("positions", finalCount * 3);
      var v = view("velocities", finalCount * 3);
      var a = view("accelerations", finalCount * 3);
      for (var i = 0; i < finalCount; i++) {
        var body = bodies[i];
        body.m = m[i];
        body.x = p[3 * i]; body.y = p[3 * i + 1]; body.z = p[3 * i + 2];
        body.vx = v[3 * i]; body.vy = v[3 * i + 1]; body.vz = v[3 * i + 2];
        body.ax = a[3 * i]; body.ay = a[3 * i + 1]; body.az = a[3 * i + 2];
      }
      return {
        bodies:bodies,
        merges:merges,
        accelerationIsValid:accelerationIsValid,
        collisionManaged:true
      };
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

    function dispose() {
      if (disposed) return;
      names.forEach(function (name) {
        if (buffers[name]) Module._free(buffers[name].ptr);
      });
      if (intBuffers.mergePairs) Module._free(intBuffers.mergePairs.ptr);
      if (intBuffers.counts) Module._free(intBuffers.counts.ptr);
      buffers = Object.create(null);
      intBuffers = Object.create(null);
      capacity = 0;
      disposed = true;
    }

    return {
      advanceOuterStep:advanceOuterStep,
      advanceEihSubstep:advanceEihSubstep,
      advanceNewtonianSubstep:advanceNewtonianSubstep,
      advanceEihKdkSubstep:advanceEihKdkSubstep,
      dispose:dispose,
      getCapacity:function () { return capacity; }
    };
  };
});
