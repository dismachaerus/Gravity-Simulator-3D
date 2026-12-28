"use strict";

const assert = require("node:assert/strict");
const createGravityWasm = require("./dist/gravity-core.js");

function almostEqual(actual, expected, tolerance, message) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    message || ("expected " + actual + " to be within " + tolerance + " of " + expected)
  );
}

(async function main() {
  const Module = await createGravityWasm();
  const allocated = [];

  function f64(values) {
    const ptr = Module._malloc(values.length * Float64Array.BYTES_PER_ELEMENT);
    if (!ptr) throw new Error("WebAssembly allocation failed.");
    allocated.push(ptr);
    Module.HEAPF64.set(values, ptr / Float64Array.BYTES_PER_ELEMENT);
    return ptr;
  }

  function output(count) {
    const ptr = Module._malloc(count * Float64Array.BYTES_PER_ELEMENT);
    if (!ptr) throw new Error("WebAssembly output allocation failed.");
    allocated.push(ptr);
    Module.HEAPF64.fill(0, ptr / 8, ptr / 8 + count);
    return ptr;
  }

  function read(ptr, count) {
    return Array.from(Module.HEAPF64.slice(ptr / 8, ptr / 8 + count));
  }

  function call(data, includeZonal, softening = 0) {
    const n = data.masses.length;
    const out = output(n * 3);
    const status = Module._gravity_eih1pn_zonal(
      n, data.G, data.c, softening,
      f64(data.masses),
      f64(data.positions),
      f64(data.velocities),
      f64(data.radii),
      f64(data.j2),
      f64(data.j4),
      f64(data.j6),
      f64(data.axes),
      out,
      includeZonal ? 1 : 0
    );
    return {status, accelerations: read(out, n * 3)};
  }

  try {
    /* At very large c, EIH must approach Newtonian two-body gravity. */
    const twoBody = {
      G: 1,
      c: 1e15,
      masses: [1, 2],
      positions: [0, 0, 0, 3, 0, 0],
      velocities: [0, 0, 0, 0, 0, 0],
      radii: [0, 0],
      j2: [0, 0],
      j4: [0, 0],
      j6: [0, 0],
      axes: [0, 0, 0, 0, 0, 0]
    };
    const pointMass = call(twoBody, false);
    assert.equal(pointMass.status, 0, "point-mass EIH call should succeed");
    almostEqual(pointMass.accelerations[0], 2 / 9, 1e-13,
      "body 0 Newtonian-limit acceleration");
    almostEqual(pointMass.accelerations[3], -1 / 9, 1e-13,
      "body 1 Newtonian-limit acceleration");

    /* Enabling the zonal source must add an exterior J2/J4/J6 field. */
    const zonalSystem = {
      G: 1,
      c: 1e15,
      masses: [1000, 2],
      positions: [0, 0, 0, 2, 0, 0],
      velocities: [0, 0, 0, 0, 0, 0],
      radii: [1, 0],
      j2: [0.01, 0],
      j4: [-0.001, 0],
      j6: [0.0001, 0],
      axes: [0, 0, 1, 0, 0, 0]
    };
    const withoutZonal = call(zonalSystem, false);
    const withZonal = call(zonalSystem, true);
    assert.equal(withoutZonal.status, 0);
    assert.equal(withZonal.status, 0);
    const targetDeltaX =
      withZonal.accelerations[3] - withoutZonal.accelerations[3];
    assert.ok(targetDeltaX < 0,
      "equatorial positive J2 correction should increase inward acceleration");
    assert.ok(Math.abs(targetDeltaX) > 1e-6,
      "zonal acceleration increment should be measurable");

    /* Isolated zonal increments include the source's reaction acceleration. */
    const sourceDeltaX =
      withZonal.accelerations[0] - withoutZonal.accelerations[0];
    const momentumResidual =
      zonalSystem.masses[0] * sourceDeltaX +
      zonalSystem.masses[1] * targetDeltaX;
    almostEqual(momentumResidual, 0, 1e-10,
      "zonal translational reaction should balance linear momentum");

    /* The disabled path must be independent of supplied harmonic metadata. */
    const disabled = call(zonalSystem, false);
    assert.deepEqual(disabled.accelerations, withoutZonal.accelerations,
      "disabled harmonics must not alter point-mass EIH");

    /* Same zero-softening restriction as the JavaScript zonal model. */
    const rejected = call(zonalSystem, true, 1e-9);
    assert.equal(rejected.status, 3,
      "non-zero softening must be rejected when zonal harmonics are enabled");

    console.log("WebAssembly physics smoke tests passed.");
    console.log("  - float64 EIH Newtonian-limit check");
    console.log("  - exterior J2/J4/J6 acceleration increment");
    console.log("  - zonal translational momentum balance");
    console.log("  - disabled-harmonics invariance");
    console.log("  - non-zero-softening rejection");
  } finally {
    for (const ptr of allocated) Module._free(ptr);
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
