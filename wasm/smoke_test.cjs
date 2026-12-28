"use strict";

const assert = require("node:assert/strict");
const createGravityWasm = require(process.env.WASM_MODULE || "./dist/gravity-core.js");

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


  function callRk4Step(data, dt, includeZonal, softening = 0) {
    const n = data.masses.length;
    const nextPositions = output(n * 3);
    const nextVelocities = output(n * 3);
    const nextAccelerations = output(n * 3);
    const status = Module._gravity_eih1pn_zonal_rk4_step(
      n, dt, data.G, data.c, softening,
      f64(data.masses),
      f64(data.positions),
      f64(data.velocities),
      f64(data.radii),
      f64(data.j2),
      f64(data.j4),
      f64(data.j6),
      f64(data.axes),
      f64(data.initialAccelerations || new Array(n * 3).fill(0)),
      data.accelerationIsValid ? 1 : 0,
      nextPositions,
      nextVelocities,
      nextAccelerations,
      includeZonal ? 1 : 0
    );
    return {
      status,
      positions: read(nextPositions, n * 3),
      velocities: read(nextVelocities, n * 3),
      accelerations: read(nextAccelerations, n * 3)
    };
  }

  function referenceRk4(data, dt, includeZonal) {
    const p0 = data.positions.slice();
    const v0 = data.velocities.slice();
    const derivative = (p, v) => {
      const result = call({...data, positions:p, velocities:v}, includeZonal);
      assert.equal(result.status, 0, "RK4 reference force evaluation should succeed");
      return result.accelerations;
    };
    const stage = (kp, kv, h) => ({
      positions:p0.map((value, i) => value + h * kp[i]),
      velocities:v0.map((value, i) => value + h * kv[i])
    });

    const k1p = v0.slice();
    const k1v = derivative(p0, v0);
    const y2 = stage(k1p, k1v, dt / 2);
    const k2p = y2.velocities.slice();
    const k2v = derivative(y2.positions, y2.velocities);
    const y3 = stage(k2p, k2v, dt / 2);
    const k3p = y3.velocities.slice();
    const k3v = derivative(y3.positions, y3.velocities);
    const y4 = stage(k3p, k3v, dt);
    const k4p = y4.velocities.slice();
    const k4v = derivative(y4.positions, y4.velocities);

    const sixth = dt / 6;
    const positions = p0.map((value, i) =>
      value + sixth * (k1p[i] + 2*k2p[i] + 2*k3p[i] + k4p[i]));
    const velocities = v0.map((value, i) =>
      value + sixth * (k1v[i] + 2*k2v[i] + 2*k3v[i] + k4v[i]));
    const accelerations = derivative(positions, velocities);
    return {positions, velocities, accelerations};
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


    /* One complete RK4 step must execute within the C++ core. */
    const freeDrift = {
      G: 0,
      c: 1e15,
      masses: [1, 2],
      positions: [0.5, -1, 2, 4, 3, -2],
      velocities: [2, -1, 0.5, -2, 1, -0.5],
      radii: [0, 0],
      j2: [0, 0],
      j4: [0, 0],
      j6: [0, 0],
      axes: [0, 0, 0, 0, 0, 0]
    };
    const driftStep = 0.125;
    const drift = callRk4Step(freeDrift, driftStep, false);
    assert.equal(drift.status, 0, "zero-force RK4 step should succeed");
    for (let i = 0; i < freeDrift.positions.length; i++) {
      almostEqual(drift.positions[i],
        freeDrift.positions[i] + freeDrift.velocities[i] * driftStep,
        1e-14, "zero-force RK4 position");
      almostEqual(drift.velocities[i], freeDrift.velocities[i],
        1e-14, "zero-force RK4 velocity");
      almostEqual(drift.accelerations[i], 0, 0,
        "zero-force RK4 final acceleration");
    }

    /* Compare the in-Wasm RK4 substep with the same four-stage JS orchestration. */
    const rk4System = {
      G: 1,
      c: 1e15,
      masses: [1000, 2],
      positions: [0, 0, 0, 2, 0.25, 0],
      velocities: [0, 0, 0, -0.05, 0.1, 0],
      radii: [1, 0],
      j2: [0.01, 0],
      j4: [-0.001, 0],
      j6: [0.0001, 0],
      axes: [0, 0, 1, 0, 0, 0]
    };
    const rk4Dt = 0.002;
    const rk4InWasm = callRk4Step(rk4System, rk4Dt, true);
    const rk4InJs = referenceRk4(rk4System, rk4Dt, true);
    assert.equal(rk4InWasm.status, 0, "in-Wasm RK4 step should succeed");
    for (let i = 0; i < rk4InJs.positions.length; i++) {
      almostEqual(rk4InWasm.positions[i], rk4InJs.positions[i], 1e-12,
        "Wasm and JS-orchestrated RK4 positions");
      almostEqual(rk4InWasm.velocities[i], rk4InJs.velocities[i], 1e-12,
        "Wasm and JS-orchestrated RK4 velocities");
      almostEqual(rk4InWasm.accelerations[i], rk4InJs.accelerations[i], 1e-11,
        "Wasm and JS-orchestrated RK4 final accelerations");
    }

    console.log("WebAssembly physics smoke tests passed.");
    console.log("  - float64 EIH Newtonian-limit check");
    console.log("  - exterior J2/J4/J6 acceleration increment");
    console.log("  - zonal translational momentum balance");
    console.log("  - disabled-harmonics invariance");
    console.log("  - non-zero-softening rejection");
    console.log("  - complete C++ RK4 substep");
    console.log("  - agreement with JavaScript-orchestrated RK4 stages");
  } finally {
    for (const ptr of allocated) Module._free(ptr);
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
