#!/usr/bin/env node
"use strict";

/*
 * Five-year A/B validation of the current production Newtonian JavaScript engine:
 *   A: existing point-mass Newtonian gravity
 *   B: Newtonian gravity plus the experimental planetary J2/J4/J6 fields
 *
 * Both runs start from the same 64-body production Solar System state and use the
 * production KDK integrator. JPL Horizons / NAIF SAT415 vectors are taken from the
 * immutable reference artifact created by the earlier five-year validation.
 *
 * Reference vectors are barycentric. The production preset subtracts the initial
 * global COM position AND velocity from its state. Therefore the reference frame at
 * elapsed time t is translated by r_COM(0) + v_COM(0)*t, not just r_COM(0).
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "..");
const REF_DIR = process.env.REFERENCE_DIR ||
  path.join(ROOT, "previous-validation", "validation-output-eih");
const OUTPUT = process.env.OUTPUT_DIR || path.join(ROOT, "validation-output-zonal-5yr");
fs.mkdirSync(OUTPUT, { recursive: true });

global.window = global;
function loadSource(relativePath) {
  const fullPath = path.join(ROOT, relativePath);
  vm.runInThisContext(fs.readFileSync(fullPath, "utf8"), { filename: relativePath });
}

loadSource("physics/newtonian.js");
loadSource("integrators/leapfrog-kdk.js");
loadSource("presets/solar-system-ephemeris.js");

const payload = global.SOLAR_SYSTEM_EPHEMERIS;
assert(payload && payload.epochUTC === "2026-12-24T14:24:55Z",
  "Unexpected Solar System ephemeris epoch.");
assert.equal(payload.bodies.length, 64, "Expected the production 64-body Solar System.");
const moonBodies = payload.bodies.filter(body => body.kind === "moon");
const planetBodies = payload.bodies.filter(body => body.kind === "planet");
assert.equal(moonBodies.length, 55, "Expected all 55 moons.");
assert.equal(planetBodies.length, 8, "Expected all eight planets.");

const references = JSON.parse(fs.readFileSync(path.join(REF_DIR, "reference_vectors.json"), "utf8"));
const allCheckpoints = fs.readFileSync(path.join(REF_DIR, "checkpoints.txt"), "utf8")
  .trim().split(/\s+/).map(Number);
assert.equal(allCheckpoints[0], 0);
assert(allCheckpoints.length >= 60, "Reference set is missing five-year checkpoints.");
const smokeSteps = process.env.SMOKE_STEPS == null ? 0 : Number(process.env.SMOKE_STEPS);
assert(Number.isInteger(smokeSteps) && smokeSteps >= 0, "SMOKE_STEPS must be a non-negative integer.");
const checkpoints = smokeSteps > 0 ? [0] : allCheckpoints;
for (const body of payload.bodies) {
  assert(Array.isArray(references[body.name]), "Missing JPL reference vectors for " + body.name);
  assert.equal(references[body.name].length, allCheckpoints.length,
    "Checkpoint count mismatch for " + body.name);
}

const AU_KM = 149597870.7;
const SECONDS_PER_DAY = 86400;
const unitsPerAU = payload.simulatorUnitsPerAU || 5000;
const solarGM = 1.32712440041279419e20;
const kgPerMassUnit = (solarGM / 6.67430e-11) / 8000000;
const metersPerLengthUnit = AU_KM * 1000 / unitsPerAU;
const secondsPerTimeUnit = Math.sqrt(
  Math.pow(metersPerLengthUnit, 3) / (solarGM / 8000000)
);
const simVelocityToAUPerDay = unitsPerAU * secondsPerTimeUnit / SECONDS_PER_DAY;
const comPosition = payload.comPositionAU;
const comVelocity = payload.comVelocityAUPerDay;
const outerTimeStep = 0.01;

const substepCounts = (process.env.SUBSTEPS_LIST || "4,8")
  .split(",").map(value => Number(value.trim()));
assert(substepCounts.length >= 1 && substepCounts.every(
  value => Number.isInteger(value) && value >= 1
), "SUBSTEPS_LIST must contain positive integers.");

const simulationDaysAtStep = step =>
  step * outerTimeStep * secondsPerTimeUnit / SECONDS_PER_DAY;

function cloneInitialBodies(zonalMetadataByName) {
  return payload.bodies.map(source => {
    const body = {
      name: source.name,
      kind: source.kind,
      m: source.massUnits,
      x: source.x, y: source.y, z: source.z,
      vx: source.vx, vy: source.vy, vz: source.vz,
      ax: 0, ay: 0, az: 0
    };
    const metadata = zonalMetadataByName[source.name];
    if (metadata) body.zonalGravity = metadata;
    return body;
  });
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
function percentile(values, p) {
  const sorted = values.slice().sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}
function kmPositionError(body, ref, days) {
  const frameX = comPosition[0] + comVelocity[0] * days;
  const frameY = comPosition[1] + comVelocity[1] * days;
  const frameZ = comPosition[2] + comVelocity[2] * days;
  const dx = body.x / unitsPerAU - (ref[0] - frameX);
  const dy = body.y / unitsPerAU - (ref[1] - frameY);
  const dz = body.z / unitsPerAU - (ref[2] - frameZ);
  return Math.hypot(dx, dy, dz) * AU_KM;
}
function kmPerSecondVelocityError(body, ref) {
  const dx = body.vx / simVelocityToAUPerDay - (ref[3] - comVelocity[0]);
  const dy = body.vy / simVelocityToAUPerDay - (ref[4] - comVelocity[1]);
  const dz = body.vz / simVelocityToAUPerDay - (ref[5] - comVelocity[2]);
  return Math.hypot(dx, dy, dz) * AU_KM / SECONDS_PER_DAY;
}

function zonalMetadata() {
  global.GravitySimulatorPresets = Object.create(null);
  global.createPhysicalPresetDisplay = function () {
    return {
      formatTimeLabel: function () {},
      formatSelectedHud: function () {},
      formatSelectionStatus: function () {},
      formatSpeedLabel: function () {},
      isPrimaryLabelBody: function () { return false; }
    };
  };
  global.registerGravityPreset = function (definition) {
    global.GravitySimulatorPresets[definition.name] = definition;
  };
  loadSource("presets/solar-system.js");
  const definition = global.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
  assert(definition, "Could not load the production Solar System preset.");
  assert.equal(definition.settings.physics.zonalHarmonics, true,
    "The experimental Solar System preset should enable zonal gravity by default.");
  const created = definition.createBodies({
    mk: function (name, m, x, y, vx, vy, hue, z, vz, visualRadius) {
      return { name, m, x, y, z, vx, vy, vz, visualRadius };
    }
  });
  const result = Object.create(null);
  for (const body of created) {
    if (body.zonalGravity) result[body.name] = body.zonalGravity;
  }
  assert.equal(Object.keys(result).length, 8,
    "Expected zonal metadata for exactly eight planets.");
  return result;
}

const zonalFields = zonalMetadata();
const outerSteps = smokeSteps > 0 ? smokeSteps : checkpoints[checkpoints.length - 1];
const model = global.GravityPhysicsModels.newtonian;
const integrator = global.GravityIntegrators.leapfrogKDK;
assert(model && integrator, "Production Newtonian KDK modules did not load.");

function runCase(name, useZonal, substeps) {
  const bodies = cloneInitialBodies(zonalFields);
  let accelerationValid = false;
  let accelerationEvaluations = 0;
  let checkpointIndex = 0;
  const metrics = Object.create(null);
  const settings = { zonalHarmonics: useZonal };

  function computeAccelerations() {
    accelerationEvaluations++;
    model.computeAccelerations({
      bodies,
      G: 1,
      softening: 0,
      settings,
      units: {
        metersPerLengthUnit,
        kilometresPerLengthUnit: metersPerLengthUnit / 1000,
        kilogramsPerMassUnit: kgPerMassUnit,
        secondsPerTimeUnit,
        simulatorUnitsPerAU: unitsPerAU,
        secondsPerDay: SECONDS_PER_DAY
      }
    });
    accelerationValid = true;
  }

  function record(step) {
    const day = simulationDaysAtStep(step);
    for (const body of bodies) {
      const ref = references[body.name][checkpointIndex];
      const positionError = kmPositionError(body, ref, day);
      const velocityError = kmPerSecondVelocityError(body, ref);
      let item = metrics[body.name];
      if (!item) item = metrics[body.name] = {
        kind: body.kind,
        initialPositionErrorKm: positionError,
        finalPositionErrorKm: positionError,
        maxPositionErrorKm: positionError,
        maxPositionErrorDay: day,
        finalVelocityErrorKmS: velocityError,
        maxVelocityErrorKmS: velocityError,
        samples: 0
      };
      item.finalPositionErrorKm = positionError;
      item.finalVelocityErrorKmS = velocityError;
      if (positionError > item.maxPositionErrorKm) {
        item.maxPositionErrorKm = positionError;
        item.maxPositionErrorDay = day;
      }
      item.maxVelocityErrorKmS = Math.max(item.maxVelocityErrorKmS, velocityError);
      item.samples++;
    }
    checkpointIndex++;
  }

  console.log("\n" + name + ": starting " + bodies.length + " bodies, " +
    substeps + " KDK substeps, " + outerSteps.toLocaleString("en-US") + " outer steps.");
  console.log(name + ": zonal sources " +
    (useZonal ? Object.keys(zonalFields).join(", ") : "disabled"));
  record(0);

  const started = Date.now();
  for (let step = 1; step <= outerSteps; step++) {
    integrator.advance({
      bodies,
      getBodies: () => bodies,
      timeStep: outerTimeStep,
      substeps,
      computeAccelerations,
      accelerationIsValid: () => accelerationValid,
      collide: () => {}
    });

    if (step === checkpoints[checkpointIndex]) {
      record(step);
      if (checkpointIndex % 10 === 0 || step === outerSteps) {
        console.log(name + ": checkpoint " + checkpointIndex + "/" + checkpoints.length +
          " at day " + simulationDaysAtStep(step).toFixed(3));
      }
    }
    if ((step & 2047) === 0) {
      for (const body of bodies) {
        if (![body.x, body.y, body.z, body.vx, body.vy, body.vz].every(Number.isFinite)) {
          throw new Error(name + " produced a non-finite state at outer step " + step +
            " (" + body.name + ").");
        }
      }
    }
  }

  assert.equal(checkpointIndex, checkpoints.length,
    name + " did not reach every reference checkpoint.");
  for (const body of bodies) {
    if (![body.x, body.y, body.z, body.vx, body.vy, body.vz].every(Number.isFinite)) {
      throw new Error(name + " ended with a non-finite state (" + body.name + ").");
    }
  }
  const elapsedSeconds = (Date.now() - started) / 1000;
  console.log(name + ": completed in " + elapsedSeconds.toFixed(1) +
    " seconds, " + accelerationEvaluations.toLocaleString("en-US") +
    " acceleration evaluations.");

  return {
    name,
    zonalHarmonics: useZonal,
    substeps,
    metrics,
    finalBodies: bodies.map(body => ({
      name: body.name, kind: body.kind, m: body.m,
      x: body.x, y: body.y, z: body.z,
      vx: body.vx, vy: body.vy, vz: body.vz
    })),
    accelerationEvaluations,
    elapsedSeconds
  };
}

function summarizeKind(rows, kind, property) {
  const values = rows.filter(row => row.kind === kind).map(row => row[property]);
  return {
    count: values.length,
    medianKm: median(values),
    p95Km: percentile(values, 0.95),
    maxKm: Math.max(...values)
  };
}

function summarizePair(baseline, zonal, substeps) {
  const baseByName = Object.fromEntries(baseline.finalBodies.map(body => [body.name, body]));
  const zonalByName = Object.fromEntries(zonal.finalBodies.map(body => [body.name, body]));
  const rows = payload.bodies.map(source => {
    const a = baseline.metrics[source.name];
    const b = zonal.metrics[source.name];
    const baseFinal = baseByName[source.name];
    const zonalFinal = zonalByName[source.name];
    const separationKm = Math.hypot(
      baseFinal.x - zonalFinal.x, baseFinal.y - zonalFinal.y, baseFinal.z - zonalFinal.z
    ) / unitsPerAU * AU_KM;
    return {
      name: source.name,
      kind: source.kind,
      pointMassFinalErrorKm: a.finalPositionErrorKm,
      zonalFinalErrorKm: b.finalPositionErrorKm,
      pointMassMaxErrorKm: a.maxPositionErrorKm,
      zonalMaxErrorKm: b.maxPositionErrorKm,
      finalErrorChangeKm: b.finalPositionErrorKm - a.finalPositionErrorKm,
      finalErrorChangePercent: a.finalPositionErrorKm > 0
        ? 100 * (b.finalPositionErrorKm - a.finalPositionErrorKm) / a.finalPositionErrorKm
        : null,
      maxErrorChangeKm: b.maxPositionErrorKm - a.maxPositionErrorKm,
      finalModelSeparationKm: separationKm,
      pointMassFinalVelocityErrorKmS: a.finalVelocityErrorKmS,
      zonalFinalVelocityErrorKmS: b.finalVelocityErrorKmS
    };
  });

  const planets = rows.filter(row => row.kind === "planet");
  const moons = rows.filter(row => row.kind === "moon");
  const compareGroup = group => ({
    pointMassFinal: summarizeKind(group, group[0]?.kind, "pointMassFinalErrorKm"),
    zonalFinal: summarizeKind(group, group[0]?.kind, "zonalFinalErrorKm"),
    pointMassMax: summarizeKind(group, group[0]?.kind, "pointMassMaxErrorKm"),
    zonalMax: summarizeKind(group, group[0]?.kind, "zonalMaxErrorKm"),
    improvedFinalCount: group.filter(row => row.zonalFinalErrorKm < row.pointMassFinalErrorKm).length,
    worsenedFinalCount: group.filter(row => row.zonalFinalErrorKm > row.pointMassFinalErrorKm).length,
    unchangedFinalCount: group.filter(row => row.zonalFinalErrorKm === row.pointMassFinalErrorKm).length
  });
  return {
    substeps,
    allBodies: rows,
    planets: compareGroup(planets),
    moons: compareGroup(moons),
    planetsByName: planets,
    moonsByWorstZonalError: moons.slice().sort((a, b) => b.zonalMaxErrorKm - a.zonalMaxErrorKm),
    maxFinalModelSeparationKm: Math.max(...rows.map(row => row.finalModelSeparationKm)),
    medianFinalModelSeparationKm: median(rows.map(row => row.finalModelSeparationKm))
  };
}

const runs = [];
for (const substeps of substepCounts) {
  const pointMass = runCase("Newtonian point mass · " + substeps + " substeps", false, substeps);
  const zonal = runCase("Newtonian zonal J2/J4/J6 · " + substeps + " substeps", true, substeps);
  runs.push({ substeps, pointMass, zonal, comparison: summarizePair(pointMass, zonal, substeps) });
}

const totalDays = simulationDaysAtStep(outerSteps);
const endpointUTC = new Date(Date.parse(payload.epochUTC) + totalDays * SECONDS_PER_DAY * 1000).toISOString();
const report = {
  title: smokeSteps > 0 ? "Smoke test: Newtonian point masses vs Newtonian planetary zonal harmonics" : "Five-year A/B test: Newtonian point masses vs Newtonian planetary zonal harmonics",
  epochUTC: payload.epochUTC,
  simulatedThroughUTC: endpointUTC,
  simulatedDays: totalDays,
  outerSteps,
  outerTimeStep,
  substepCounts,
  bodyCount: payload.bodies.length,
  planetCount: planetBodies.length,
  moonCount: moonBodies.length,
  sourceReference: "Raw JPL Horizons / NAIF SAT415 barycentric Cartesian vectors from immutable five-year reference artifact.",
  referenceFrameCorrection: "At elapsed time t, subtract the production preset's initial global COM position plus initial COM velocity multiplied by t; subtract the initial COM velocity from reference velocities.",
  productionInitialConditions: "Solar System (24 Dec 2026), 64 bodies, no per-planet-system rigid alignment, zero softening.",
  zonalImplementation: "Exterior axisymmetric J2/J4/J6 fields for eight planets; fixed pole directions; equal-and-opposite translational reaction forces; no spin evolution or pole precession.",
  poleAndCoefficientData: "The eight planetary metadata fields are loaded from the production Solar System preset on this experimental branch.",
  runs: runs.map(run => ({
    substeps: run.substeps,
    pointMass: {
      elapsedSeconds: run.pointMass.elapsedSeconds,
      accelerationEvaluations: run.pointMass.accelerationEvaluations
    },
    zonal: {
      elapsedSeconds: run.zonal.elapsedSeconds,
      accelerationEvaluations: run.zonal.accelerationEvaluations
    },
    comparison: run.comparison
  }))
};

const md = [
  "# " + report.title,
  "",
  "- Epoch: " + report.epochUTC,
  "- Simulated endpoint: " + report.simulatedThroughUTC,
  "- Actual span: " + report.simulatedDays.toFixed(6) + " days",
  "- Bodies: " + report.bodyCount + " total; " + report.planetCount + " planets; " + report.moonCount + " moons",
  "- Production outer timestep: " + outerTimeStep + " simulator units; outer steps: " + outerSteps.toLocaleString("en-US"),
  "- Substep runs: " + substepCounts.join(", "),
  "- Initial state: production Solar System preset, without per-system rigid alignment",
  "- Reference: raw JPL Horizons / NAIF SAT415 barycentric vectors, corrected into the preset's initial COM inertial frame",
  "- Zonal correction: exterior planetary J2/J4/J6 fields with fixed axes; EIH is not involved",
  "",
  "## Planet-centre position errors against JPL references",
  "",
  "| Substeps | Metric | Point mass (km) | With zonals (km) |",
  "|---:|---|---:|---:|",
  ...runs.flatMap(run => [
    "| " + run.substeps + " | Final median | " +
      run.comparison.planets.pointMassFinal.medianKm.toFixed(3) + " | " +
      run.comparison.planets.zonalFinal.medianKm.toFixed(3) + " |",
    "| " + run.substeps + " | Final maximum | " +
      run.comparison.planets.pointMassFinal.maxKm.toFixed(3) + " | " +
      run.comparison.planets.zonalFinal.maxKm.toFixed(3) + " |",
    "| " + run.substeps + " | Maximum across checkpoints | " +
      run.comparison.planets.pointMassMax.maxKm.toFixed(3) + " | " +
      run.comparison.planets.zonalMax.maxKm.toFixed(3) + " |",
    "| " + run.substeps + " | Planet centres improved / worsened | " +
      run.comparison.planets.improvedFinalCount + " / " +
      run.comparison.planets.worsenedFinalCount + " | — |"
  ]),
  "",
  "## Moon position errors against JPL / NAIF references",
  "",
  "| Substeps | Metric | Point mass (km) | With zonals (km) |",
  "|---:|---|---:|---:|",
  ...runs.flatMap(run => [
    "| " + run.substeps + " | Final median | " +
      run.comparison.moons.pointMassFinal.medianKm.toFixed(3) + " | " +
      run.comparison.moons.zonalFinal.medianKm.toFixed(3) + " |",
    "| " + run.substeps + " | Final 95th percentile | " +
      run.comparison.moons.pointMassFinal.p95Km.toFixed(3) + " | " +
      run.comparison.moons.zonalFinal.p95Km.toFixed(3) + " |",
    "| " + run.substeps + " | Final maximum | " +
      run.comparison.moons.pointMassFinal.maxKm.toFixed(3) + " | " +
      run.comparison.moons.zonalFinal.maxKm.toFixed(3) + " |",
    "| " + run.substeps + " | Maximum across checkpoints | " +
      run.comparison.moons.pointMassMax.maxKm.toFixed(3) + " | " +
      run.comparison.moons.zonalMax.maxKm.toFixed(3) + " |",
    "| " + run.substeps + " | Moons improved / worsened | " +
      run.comparison.moons.improvedFinalCount + " / " +
      run.comparison.moons.worsenedFinalCount + " | — |"
  ]),
  "",
  "## Planet-centre individual results",
  "",
  "| Substeps | Planet | Point-mass final (km) | Zonal final (km) | Change (km) |",
  "|---:|---|---:|---:|---:|",
  ...runs.flatMap(run => run.comparison.planetsByName.map(row =>
    "| " + run.substeps + " | " + row.name + " | " +
    row.pointMassFinalErrorKm.toFixed(3) + " | " +
    row.zonalFinalErrorKm.toFixed(3) + " | " +
    row.finalErrorChangeKm.toFixed(3) + " |"
  )),
  "",
  "## Largest moon errors with zonals enabled",
  "",
  "| Substeps | Moon | Point-mass final (km) | Zonal final (km) | Zonal maximum (km) |",
  "|---:|---|---:|---:|---:|",
  ...runs.flatMap(run => run.comparison.moonsByWorstZonalError.slice(0, 10).map(row =>
    "| " + run.substeps + " | " + row.name + " | " +
    row.pointMassFinalErrorKm.toFixed(1) + " | " +
    row.zonalFinalErrorKm.toFixed(1) + " | " +
    row.zonalMaxErrorKm.toFixed(1) + " |"
  )),
  "",
  "## Runtime",
  "",
  "| Substeps | Point-mass seconds | Zonal seconds | Zonal / point-mass ratio |",
  "|---:|---:|---:|---:|",
  ...runs.map(run => "| " + run.substeps + " | " +
    run.pointMass.elapsedSeconds.toFixed(1) + " | " +
    run.zonal.elapsedSeconds.toFixed(1) + " | " +
    (run.zonal.elapsedSeconds / run.pointMass.elapsedSeconds).toFixed(2) + "× |"),
  "",
  "## Interpretation limits",
  "",
  "This is an A/B comparison using the actual JavaScript Newtonian force module and production KDK integrator from the experimental branch. The only A/B force-law difference is whether the eight planetary zonal fields are enabled. All bodies, masses, initial positions and velocities are identical within each pair.",
  "",
  "The reference error is not a complete model of all Solar System physics. The zonal fields are axisymmetric and use fixed pole directions; spin precession, torque transfer to spin angular momentum, odd harmonics, non-axisymmetric terms, tides, relativistic effects, ring self-gravity, and satellite-specific perturbations are not included. Several small-moon masses in the production initial catalogue are estimates.",
  "",
  "The 4- and 8-substep runs provide a timestep sensitivity check, not a proof of convergence. Large moon residuals must be interpreted individually; improvement in planetary centres does not imply that every moon is accurately modelled.",
  "",
  "The reference-position transform includes the initial COM linear drift: r_ref,COM(t) = r_COM(0) + v_COM(0) t. This avoids the frame-offset omission in the earlier five-year JavaScript harness."
].join("\n") + "\n";

fs.writeFileSync(path.join(OUTPUT, "summary.md"), md);
fs.writeFileSync(path.join(OUTPUT, "results.json"), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(OUTPUT, "body-errors.csv"), [
  "substeps,name,kind,pointMassFinalErrorKm,zonalFinalErrorKm,pointMassMaxErrorKm,zonalMaxErrorKm,finalErrorChangeKm,finalErrorChangePercent,finalModelSeparationKm,pointMassFinalVelocityErrorKmS,zonalFinalVelocityErrorKmS",
  ...runs.flatMap(run => run.comparison.allBodies.map(row => [
    run.substeps, row.name, row.kind, row.pointMassFinalErrorKm, row.zonalFinalErrorKm,
    row.pointMassMaxErrorKm, row.zonalMaxErrorKm, row.finalErrorChangeKm,
    row.finalErrorChangePercent, row.finalModelSeparationKm,
    row.pointMassFinalVelocityErrorKmS, row.zonalFinalVelocityErrorKmS
  ].join(",")))
].join("\n") + "\n");

console.log("\n" + md.split("\n").slice(0, 42).join("\n"));
console.log("\nWrote five-year A/B zonal validation to " + OUTPUT);
