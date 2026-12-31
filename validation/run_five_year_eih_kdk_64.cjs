#!/usr/bin/env node
"use strict";

/*
 * Five-year EIH 1PN JPL validation using the production C++/WebAssembly KDK
 * engine, exactly 64 substeps and exactly 2 final-kick Picard iterations.
 * The production workflow requests four total C++ threads, including the
 * calling thread, and verifies that parallel work is dispatched.
 *
 * Full production Solar System: Sun, 8 planets, and all 55 moons.
 * Reference vectors/checkpoints are the immutable JPL Horizons / NAIF set.
 *
 * Model scope: EIH 1PN point-mass dynamics plus Newtonian-order planetary
 * J2/J4/J6 increments; this is a hybrid approximation, not full PN multipole
 * gravity. Limitations are recorded in the generated report.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "..");
const REF_DIR = process.env.REFERENCE_DIR ||
  path.join(ROOT, "previous-validation", "validation-output-eih");
const OUTPUT = process.env.OUTPUT_DIR ||
  path.join(ROOT, "validation-results", "wasm-kdk");
const ENGINE = process.env.VALIDATION_ENGINE || "eih";
const ITERATIONS = Number(process.env.VALIDATION_ITERATIONS || 2);
const SUBSTEPS = Number(process.env.VALIDATION_SUBSTEPS || 64);
const VALIDATION_THREADS = Number(process.env.VALIDATION_THREADS || 4);
assert(Number.isInteger(VALIDATION_THREADS) &&
  VALIDATION_THREADS >= 1 && VALIDATION_THREADS <= 64,
  "VALIDATION_THREADS must be an integer from 1 through 64.");
globalThis.self = globalThis;
globalThis.__GRAVITY_THREADS_REQUESTED = VALIDATION_THREADS;
const WASM_MODULE = process.env.WASM_MODULE ||
  path.join(ROOT, "wasm", "dist-mt", "gravity-core.js");

fs.mkdirSync(OUTPUT, {recursive:true});

function loadSource(file) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), "utf8"), {
    filename:file
  });
}

global.window = global;
loadSource("physics/newtonian.js");
loadSource("physics/eih-1pn.js");
loadSource("presets/solar-system-ephemeris.js");

global.GravitySimulatorPresets = Object.create(null);
global.createPhysicalPresetDisplay = function () {
  return {
    formatTimeLabel:function(){},
    formatSelectedHud:function(){},
    formatSelectionStatus:function(){},
    formatSpeedLabel:function(){},
    isPrimaryLabelBody:function(){return false;}
  };
};
global.registerGravityPreset = function (definition) {
  global.GravitySimulatorPresets[definition.name] = definition;
};
loadSource("presets/solar-system.js");

const payload = global.SOLAR_SYSTEM_EPHEMERIS;
assert(payload && payload.epochUTC === "2026-12-24T14:24:55Z",
  "Unexpected production ephemeris epoch.");
assert.equal(payload.bodies.length, 64, "Expected exactly 64 production bodies.");
assert.equal(payload.bodies.filter(b => b.kind === "planet").length, 8,
  "Expected all eight planets.");
assert.equal(payload.bodies.filter(b => b.kind === "moon").length, 55,
  "Expected all 55 moons.");

assert.equal(ENGINE, "eih",
  "This validator is dedicated to five-year EIH 1PN KDK.");
assert(Number.isInteger(SUBSTEPS) &&
  SUBSTEPS === 64,
  ENGINE === "eih"
    ? "Five-year EIH validation is configured for 64 KDK substeps."
    : "Legacy Newtonian validation is configured for 64 KDK substeps.");
if (ENGINE === "eih") {
  assert.equal(ITERATIONS, 2, "Five-year EIH KDK requires exactly 2 final-kick Picard iterations.");
} else {
  assert.equal(ITERATIONS, 0, "Newtonian KDK does not use EIH fixed-point iterations.");
}

const referenceFile = path.join(REF_DIR, "reference_vectors.json");
const directSystemReferenceFile = path.join(REF_DIR, "direct_system_barycentre_reference_vectors.json");
const checkpointsFile = path.join(REF_DIR, "checkpoints.txt");
assert(fs.existsSync(referenceFile), "Missing immutable JPL body reference_vectors.json.");
assert(fs.existsSync(directSystemReferenceFile), "Missing direct DE441 system-barycentre references.");
assert(fs.existsSync(checkpointsFile), "Missing immutable JPL checkpoints.txt.");
const references = JSON.parse(fs.readFileSync(referenceFile, "utf8"));
const directSystemReferences = JSON.parse(fs.readFileSync(directSystemReferenceFile, "utf8"));
const checkpoints = fs.readFileSync(checkpointsFile, "utf8")
  .trim().split(/\s+/).map(Number);
assert.equal(checkpoints[0], 0, "JPL checkpoints must begin at step zero.");
assert.equal(checkpoints.length, 62, "Expected the complete five-year checkpoint set.");
assert.equal(checkpoints[checkpoints.length - 1], 392638,
  "Unexpected five-year endpoint in JPL checkpoint set.");
for (const body of payload.bodies) {
  assert(Array.isArray(references[body.name]), "Missing JPL vectors for " + body.name);
  assert.equal(references[body.name].length, checkpoints.length,
    "JPL reference count mismatch for " + body.name);
}
const planetarySystemMembers = Object.create(null);
for (const planet of payload.bodies.filter(body => body.kind === "planet")) {
  assert(Array.isArray(directSystemReferences[planet.name]),
    "Missing direct DE441 barycentre vectors for " + planet.name);
  assert.equal(directSystemReferences[planet.name].length, checkpoints.length,
    "Direct DE441 reference count mismatch for " + planet.name);
  const moons = payload.bodies.filter(body => body.kind === "moon" && body.parent === planet.name);
  planetarySystemMembers[planet.name] = [planet.name,...moons.map(body => body.name)];
}
assert.equal(Object.keys(planetarySystemMembers).length, 8,
  "Every planet must have a direct JPL system-barycentre reference.");
assert.equal(Object.values(planetarySystemMembers).reduce((sum,members)=>sum+members.length-1,0),55,
  "Every modelled moon must be assigned to exactly one physical host.");

const preset = global.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
assert(preset, "Production Solar System preset did not register.");
const presetBodies = preset.createBodies({
  mk:function(name,m,x,y,vx,vy,hue,z,vz,visualRadius) {
    return {name,m,x,y,z,vx,vy,vz,visualRadius};
  }
});
const zonalByName = Object.create(null);
for (const body of presetBodies) {
  if (body.zonalGravity) zonalByName[body.name] = body.zonalGravity;
}
assert.equal(Object.keys(zonalByName).length, 8,
  "Expected J2/J4/J6 metadata for all eight planetary sources.");

const AU_KM = 149597870.7;
const SECONDS_PER_DAY = 86400;
const unitsPerAU = payload.simulatorUnitsPerAU || 5000;
const solarGM = 1.32712440041279419e20;
const metersPerLengthUnit = AU_KM * 1000 / unitsPerAU;
const secondsPerTimeUnit = Math.sqrt(
  Math.pow(metersPerLengthUnit, 3) / (solarGM / 8000000)
);
const simVelocityToAUPerDay = unitsPerAU * secondsPerTimeUnit / SECONDS_PER_DAY;
const units = {
  metersPerLengthUnit,
  kilometresPerLengthUnit:metersPerLengthUnit / 1000,
  kilogramsPerMassUnit:(solarGM / 6.67430e-11) / 8000000,
  secondsPerTimeUnit,
  simulatorUnitsPerAU:unitsPerAU,
  secondsPerDay:SECONDS_PER_DAY
};
const comPosition = payload.comPositionAU;
const comVelocity = payload.comVelocityAUPerDay;
assert(Array.isArray(comPosition) && comPosition.length === 3,
  "Production ephemeris is missing its initial COM position.");
assert(Array.isArray(comVelocity) && comVelocity.length === 3,
  "Production ephemeris is missing its initial COM velocity.");

const outerTimeStep = 0.01;
const outerSteps = checkpoints[checkpoints.length - 1];
const totalDays = step =>
  step * outerTimeStep * secondsPerTimeUnit / SECONDS_PER_DAY;
const endpointUTC = new Date(
  Date.parse(payload.epochUTC) + totalDays(outerSteps) * SECONDS_PER_DAY * 1000
).toISOString();

const eihModel = global.GravityPhysicsModels.eih1pn;
assert(eihModel && typeof eihModel.speedOfLightFor === "function",
  "Production EIH model failed to load.");
const speedOfLight = ENGINE === "eih"
  ? eihModel.speedOfLightFor({settings:{},units})
  : null;
if (ENGINE === "eih") {
  assert(Number.isFinite(speedOfLight) && speedOfLight > 0,
    "Invalid physical speed-of-light conversion.");
}

function cloneBodies() {
  return payload.bodies.map(src => {
    const body = {
      name:src.name,kind:src.kind,parent:src.parent,m:src.massUnits,
      x:src.x,y:src.y,z:src.z,
      vx:src.vx,vy:src.vy,vz:src.vz,
      ax:0,ay:0,az:0
    };
    if (zonalByName[src.name]) body.zonalGravity = zonalByName[src.name];
    return body;
  });
}

function positionError(body, ref, day) {
  const fx = comPosition[0] + comVelocity[0] * day;
  const fy = comPosition[1] + comVelocity[1] * day;
  const fz = comPosition[2] + comVelocity[2] * day;
  return Math.hypot(
    body.x / unitsPerAU - (ref[0] - fx),
    body.y / unitsPerAU - (ref[1] - fy),
    body.z / unitsPerAU - (ref[2] - fz)
  ) * AU_KM;
}

function velocityError(body, ref) {
  return Math.hypot(
    body.vx / simVelocityToAUPerDay - (ref[3] - comVelocity[0]),
    body.vy / simVelocityToAUPerDay - (ref[4] - comVelocity[1]),
    body.vz / simVelocityToAUPerDay - (ref[5] - comVelocity[2])
  ) * AU_KM / SECONDS_PER_DAY;
}

function relativePositionError(body, host, refBody, refHost) {
  return Math.hypot(
    (body.x - host.x) / unitsPerAU - (refBody[0] - refHost[0]),
    (body.y - host.y) / unitsPerAU - (refBody[1] - refHost[1]),
    (body.z - host.z) / unitsPerAU - (refBody[2] - refHost[2])
  ) * AU_KM;
}

function relativeVelocityError(body, host, refBody, refHost) {
  return Math.hypot(
    (body.vx - host.vx) / simVelocityToAUPerDay - (refBody[3] - refHost[3]),
    (body.vy - host.vy) / simVelocityToAUPerDay - (refBody[4] - refHost[4]),
    (body.vz - host.vz) / simVelocityToAUPerDay - (refBody[5] - refHost[5])
  ) * AU_KM / SECONDS_PER_DAY;
}

function median(values) {
  const sorted = values.slice().sort((a,b) => a-b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle-1] + sorted[middle]) / 2;
}

function percentile(values, p) {
  const sorted = values.slice().sort((a,b) => a-b);
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length-1,Math.ceil(p*sorted.length)-1)];
}

function summarize(rows, key) {
  const values = rows.map(row => row[key]);
  return {
    count:values.length,
    median:median(values),
    p95:percentile(values,0.95),
    maximum:values.length ? Math.max(...values) : 0
  };
}

const bodies = cloneBodies();
const bodyByName = new Map(bodies.map(body => [body.name,body]));

function systemBarycentreState(host) {
  const members = planetarySystemMembers[host].map(name => bodyByName.get(name));
  const totalMass = members.reduce((sum,body)=>sum+body.m,0);
  const state = {};
  for (const [positionKey,velocityKey] of [
    ["x","vx"],["y","vy"],["z","vz"]
  ]) {
    state[positionKey] = members.reduce((sum,body)=>sum+body.m*body[positionKey],0)/totalMass;
    state[velocityKey] = members.reduce((sum,body)=>sum+body.m*body[velocityKey],0)/totalMass;
  }
  return state;
}

const moduleFactory = require(path.resolve(WASM_MODULE));
const modulePromise = moduleFactory();
const createGravityWasmBridge = require(path.join(ROOT,"wasm","bridge.js"));
let activeModule = null;
let bridge = null;
const PARALLEL_MIN_BODIES = 128;
const parallelDispatchExpected =
  VALIDATION_THREADS > 1 && payload.bodies.length >= PARALLEL_MIN_BODIES;
let parallelDispatchConfirmed = !parallelDispatchExpected;
let cancelRequested = false;
let completedCheckpointCount = 0;
let completedOuterSteps = 0;
let checkpointIndex = 0;
const checkpointRows = [];
const metrics = Object.create(null);
const startedAt = Date.now();
const estimatedForceEvaluations = ENGINE === "newtonian"
  ? outerSteps * SUBSTEPS + 1
  : outerSteps * SUBSTEPS * (ITERATIONS + 1) + 1;

process.on("SIGINT",() => {cancelRequested=true;});
process.on("SIGTERM",() => {cancelRequested=true;});

function groupSummary(rows) {
  return {
    count:rows.length,
    finalPosition:summarize(rows,"finalPositionErrorKm"),
    maximumPosition:summarize(rows,"maxPositionErrorKm"),
    finalVelocity:summarize(rows,"finalVelocityErrorKmS"),
    maximumVelocity:summarize(rows,"maxVelocityErrorKmS")
  };
}

function currentReport(status,errorMessage) {
  const perBody = payload.bodies.map(src => {
    const item = metrics[src.name];
    const comparisonBasis = src.kind === "planet"
      ? "planetary-system-barycentre"
      : src.kind === "moon" ? "planetocentric-relative-state" : "SSB-centre";
    return item ? {name:src.name,kind:src.kind,comparisonBasis,...item} : {
      name:src.name,kind:src.kind,comparisonBasis,samples:0,
      initialPositionErrorKm:null,finalPositionErrorKm:null,
      maxPositionErrorKm:null,maxPositionErrorDay:null,
      initialVelocityErrorKmS:null,finalVelocityErrorKmS:null,
      maxVelocityErrorKmS:null
    };
  });
  const sampled = perBody.filter(row => row.samples > 0);
  const planets = sampled.filter(row => row.kind === "planet");
  const moons = sampled.filter(row => row.kind === "moon");
  const other = sampled.filter(row => row.kind !== "planet" && row.kind !== "moon");
  return {
    title:"Five-year EIH 1PN JPL validation — C++/WebAssembly KDK",
    status,
    error:errorMessage || null,
    engine:ENGINE,
    fixedPointIterations:ITERATIONS,
    computeThreads:VALIDATION_THREADS,
    configuredComputeThreads:activeModule ? activeModule._gravity_get_threads() : null,
    parallelDispatches:activeModule ? activeModule._gravity_get_parallel_dispatches() : 0,
    parallelDispatchExpected,
    parallelDispatchConfirmed,
    integrator:ENGINE === "newtonian"
      ? "C++/WebAssembly velocity-Verlet / leapfrog KDK"
      : "C++/WebAssembly EIH 1PN KDK with implicit final half-kick",
    wasmModule:path.basename(path.dirname(path.resolve(WASM_MODULE))) + "/" +
      path.basename(path.resolve(WASM_MODULE)),
    epochUTC:payload.epochUTC,
    simulatedThroughUTC:endpointUTC,
    simulatedDays:totalDays(outerSteps),
    outerTimeStep,
    outerSteps,
    substeps:SUBSTEPS,
    completedOuterSteps,
    completedCheckpointCount,
    totalCheckpoints:checkpoints.length,
    bodyCount:bodies.length,
    planetCount:planets.length,
    moonCount:moons.length,
    otherBodyCount:other.length,
    forceModel:ENGINE === "newtonian"
      ? "Newtonian point masses plus planetary J2/J4/J6"
      : "EIH 1PN point masses plus Newtonian-order planetary J2/J4/J6",
    modelScope:ENGINE === "newtonian"
      ? "Newtonian point-mass gravity plus Newtonian-order axisymmetric planetary J2/J4/J6 increments. Spin evolution, pole precession, non-axisymmetric terms, ring self-gravity and tides are not included."
      : "Hybrid approximation: EIH through 1PN for point-mass sources plus Newtonian-order axisymmetric planetary multipoles. PN multipole couplings, spin evolution, pole precession, non-axisymmetric terms, ring self-gravity and tides are not included.",
    reference:"Direct JPL DE441 system-barycentre checkpoints for each planet; raw JPL Horizons/NAIF body checkpoints are differenced to provide planet-relative moon reference states.",
    comparisonBasis:{
      planets:"Mass-weighted planet-plus-included-moons barycentre versus direct DE441 target IDs 1-8.",
      moons:"Moon-to-physical-planet relative position and velocity versus the corresponding JPL body-vector difference.",
      sun:"Solar System barycentric position and velocity versus the JPL Sun-centre vector."
    },
    initialConditions:"Production Solar System ephemeris anchored at the direct JPL system barycentres, with all 55 moon positions and velocities expressed relative to their physical host planets.",
    zonalSources:Object.keys(zonalByName),
    speedOfLightSimulatorUnits:speedOfLight,
    softening:0,
    estimatedAccelerationEvaluations:estimatedForceEvaluations,
    elapsedSeconds:(Date.now()-startedAt)/1000,
    groups:{
      planets:groupSummary(planets),
      moons:groupSummary(moons),
      otherBodies:groupSummary(other),
      allBodies:groupSummary(sampled)
    },
    perBody
  };
}

function writeProgress(status,errorMessage) {
  const report = currentReport(status,errorMessage);
  fs.writeFileSync(path.join(OUTPUT,"progress.json"),JSON.stringify(report,null,2));
  if (checkpointRows.length) {
    const header = "checkpoint,step,day,name,kind,comparisonBasis,positionErrorKm,velocityErrorKmS";
    const rows = checkpointRows.map(row => [
      row.checkpoint,row.step,row.day.toFixed(6),row.name,row.kind,row.comparisonBasis,
      row.positionErrorKm.toPrecision(12),row.velocityErrorKmS.toPrecision(12)
    ].join(","));
    fs.writeFileSync(path.join(OUTPUT,"checkpoint-errors.csv"),
      [header,...rows].join("\n") + "\n");
  }
  const lines = [
    "# Five-year JPL validation — C++/WebAssembly KDK",
    "",
    "- Status: " + status,
    "- Engine: EIH 1PN",
    "- Fixed-point iterations: " + ITERATIONS,
    "- Integrator substeps: " + SUBSTEPS,
    "- C++ compute threads: " + VALIDATION_THREADS + " total (caller included)",
    "- Confirmed parallel dispatches: " +
      (activeModule ? activeModule._gravity_get_parallel_dispatches() : 0),
    "- Bodies: 64 total; 8 planets; all 55 moons",
    "- Completed outer steps: " + completedOuterSteps.toLocaleString("en-US") +
      " / " + outerSteps.toLocaleString("en-US"),
    "- Completed JPL checkpoints: " + completedCheckpointCount + " / " + checkpoints.length,
    "- Elapsed seconds: " + report.elapsedSeconds.toFixed(1),
    "- Force model: " + report.forceModel,
    "- Reference epoch: " + payload.epochUTC,
    "- Five-year endpoint: " + endpointUTC,
    ""
  ];
  if (report.groups.allBodies.count) {
    lines.push(
      "## Current all-body errors",
      "",
      "| Metric | Final position error (km) | Maximum sampled position error (km) |",
      "|---|---:|---:|",
      "| Median | " + report.groups.allBodies.finalPosition.median.toFixed(3) +
        " | " + report.groups.allBodies.maximumPosition.median.toFixed(3) + " |",
      "| 95th percentile | " + report.groups.allBodies.finalPosition.p95.toFixed(3) +
        " | " + report.groups.allBodies.maximumPosition.p95.toFixed(3) + " |",
      "| Maximum | " + report.groups.allBodies.finalPosition.maximum.toFixed(3) +
        " | " + report.groups.allBodies.maximumPosition.maximum.toFixed(3) + " |",
      ""
    );
  }
  if (errorMessage) lines.push("Error: " + errorMessage,"");
  fs.writeFileSync(path.join(OUTPUT,"summary.md"),lines.join("\n"));
  return report;
}

function recordCheckpoint(step) {
  const day = totalDays(step);
  for (const body of bodies) {
    let p, v, comparisonBasis;
    if (body.kind === "planet") {
      const state = systemBarycentreState(body.name);
      const ref = directSystemReferences[body.name][checkpointIndex];
      p = positionError(state,ref,day);
      v = velocityError(state,ref);
      comparisonBasis = "planetary-system-barycentre";
    } else if (body.kind === "moon") {
      const host = bodyByName.get(body.parent);
      assert(host, "Missing physical host for moon " + body.name);
      const refBody = references[body.name][checkpointIndex];
      const refHost = references[body.parent][checkpointIndex];
      p = relativePositionError(body,host,refBody,refHost);
      v = relativeVelocityError(body,host,refBody,refHost);
      comparisonBasis = "planetocentric-relative-state";
    } else {
      const ref = references[body.name][checkpointIndex];
      p = positionError(body,ref,day);
      v = velocityError(body,ref);
      comparisonBasis = "SSB-centre";
    }
    assert(Number.isFinite(p) && Number.isFinite(v),
      "Non-finite JPL error for " + body.name + " at checkpoint " + checkpointIndex);
    let item = metrics[body.name];
    if (!item) {
      item = metrics[body.name] = {
        comparisonBasis,
        samples:0,
        initialPositionErrorKm:p,finalPositionErrorKm:p,
        maxPositionErrorKm:p,maxPositionErrorDay:day,
        initialVelocityErrorKmS:v,finalVelocityErrorKmS:v,
        maxVelocityErrorKmS:v
      };
    }
    item.finalPositionErrorKm = p;
    item.finalVelocityErrorKmS = v;
    if (p > item.maxPositionErrorKm) {
      item.maxPositionErrorKm = p;
      item.maxPositionErrorDay = day;
    }
    item.maxVelocityErrorKmS = Math.max(item.maxVelocityErrorKmS,v);
    item.samples++;
    checkpointRows.push({
      checkpoint:checkpointIndex,step,day,name:body.name,kind:body.kind,comparisonBasis,
      positionErrorKm:p,velocityErrorKmS:v
    });
  }
  checkpointIndex++;
  completedCheckpointCount = checkpointIndex;
  completedOuterSteps = step;
  const report = writeProgress("running");
  console.log(
    "Checkpoint " + completedCheckpointCount + "/" + checkpoints.length +
    " at day " + day.toFixed(3) +
    "; all-body final max " +
    report.groups.allBodies.finalPosition.maximum.toFixed(3) +
    " km; elapsed " + report.elapsedSeconds.toFixed(1) + " s."
  );
}

function finalise() {
  const report = writeProgress("completed");
  fs.writeFileSync(path.join(OUTPUT,"results.json"),JSON.stringify(report,null,2));
  const bodyHeader = [
    "name","kind","comparisonBasis","samples","initialPositionErrorKm","finalPositionErrorKm",
    "maxPositionErrorKm","maxPositionErrorDay","initialVelocityErrorKmS",
    "finalVelocityErrorKmS","maxVelocityErrorKmS"
  ].join(",");
  const bodyRows = report.perBody.map(row => [
    row.name,row.kind,row.comparisonBasis,row.samples,row.initialPositionErrorKm,
    row.finalPositionErrorKm,row.maxPositionErrorKm,row.maxPositionErrorDay,
    row.initialVelocityErrorKmS,row.finalVelocityErrorKmS,row.maxVelocityErrorKmS
  ].join(","));
  fs.writeFileSync(path.join(OUTPUT,"body-errors.csv"),
    [bodyHeader,...bodyRows].join("\n") + "\n");

  const summary = report.groups;
  const md = [
    "# Five-year JPL validation — C++/WebAssembly KDK",
    "",
    "- Status: completed",
    "- Engine: EIH 1PN",
    "- Integrator: " + report.integrator,
    "- Fixed-point iterations: " + ITERATIONS,
    "- Epoch: " + payload.epochUTC,
    "- Endpoint: " + endpointUTC,
    "- Span: " + totalDays(outerSteps).toFixed(6) + " days",
    "- Outer steps: " + outerSteps.toLocaleString("en-US"),
    "- Outer timestep: " + outerTimeStep,
    "- KDK substeps: " + SUBSTEPS,
    "- C++ compute threads: " + VALIDATION_THREADS + " total (caller included)",
    "- Confirmed parallel dispatches: " +
      (activeModule ? activeModule._gravity_get_parallel_dispatches() : 0),
    "- Bodies: 64 total; 8 planets; all 55 moons retained",
    "- JPL checkpoints: " + checkpoints.length,
    "- Estimated force evaluations: " + estimatedForceEvaluations.toLocaleString("en-US"),
    "- Runtime: " + report.elapsedSeconds.toFixed(1) + " seconds",
    "- Force model: " + report.forceModel,
    "- Reference: immutable JPL Horizons / NAIF SAT415, common initial COM inertial frame",
    "",
    "## Final and maximum sampled position errors",
    "",
    "| Group | Count | Final median (km) | Final p95 (km) | Final maximum (km) | Maximum sampled (km) |",
    "|---|---:|---:|---:|---:|---:|",
    ...["planets","moons","otherBodies","allBodies"].map(name => {
      const row = summary[name];
      return "| " + name + " | " + row.count + " | " +
        row.finalPosition.median.toFixed(3) + " | " +
        row.finalPosition.p95.toFixed(3) + " | " +
        row.finalPosition.maximum.toFixed(3) + " | " +
        row.maximumPosition.maximum.toFixed(3) + " |";
    }),
    "",
    "## Planetary-system barycentre final position errors",
    "",
    "| Planet | Final error (km) | Maximum sampled error (km) | Day of maximum |",
    "|---|---:|---:|---:|",
    ...report.perBody.filter(row => row.kind === "planet")
      .sort((a,b) => b.finalPositionErrorKm-a.finalPositionErrorKm)
      .map(row => "| " + row.name + " | " +
        row.finalPositionErrorKm.toFixed(3) + " | " +
        row.maxPositionErrorKm.toFixed(3) + " | " +
        row.maxPositionErrorDay.toFixed(3) + " |"),
    "",
    "## Largest final planet-relative moon position errors",
    "",
    "| Moon | Final error (km) | Maximum sampled error (km) |",
    "|---|---:|---:|",
    ...report.perBody.filter(row => row.kind === "moon")
      .sort((a,b) => b.finalPositionErrorKm-a.finalPositionErrorKm)
      .slice(0,12)
      .map(row => "| " + row.name + " | " +
        row.finalPositionErrorKm.toFixed(1) + " | " +
        row.maxPositionErrorKm.toFixed(1) + " |"),
    "",
    "## Final and maximum sampled velocity errors",
    "",
    "| Group | Final median (km/s) | Final p95 (km/s) | Final maximum (km/s) |",
    "|---|---:|---:|---:|",
    ...["planets","moons","otherBodies","allBodies"].map(name => {
      const row = summary[name];
      return "| " + name + " | " +
        row.finalVelocity.median.toExponential(6) + " | " +
        row.finalVelocity.p95.toExponential(6) + " | " +
        row.finalVelocity.maximum.toExponential(6) + " |";
    }),
    "",
    "## Scientific scope and limitations",
    "",
    report.modelScope,
    "",
    "Position/velocity comparison basis: each planet row is the mass-weighted centre of that planet plus the moons included in the model, compared with the direct DE441 planetary-system barycentre. Each moon row compares its simulated state relative to its physical host planet with the difference of the corresponding JPL Horizons/NAIF absolute vectors. No state is adjusted during the integration.",
    "",
    "The J2/J4/J6 multipole increments are Newtonian-order terms. The model does not include post-Newtonian multipole coupling, spin torque exchange, spin or pole precession, non-axisymmetric gravity, ring self-gravity, or tides. This comparison measures agreement with the supplied fixed JPL/NAIF checkpoints; it is not a proof of convergence or a complete relativistic gravity model."
  ].join("\n") + "\n";
  fs.writeFileSync(path.join(OUTPUT,"summary.md"),md);
  console.log("\n" + md);
}

async function main() {
  const Module = await modulePromise;
  activeModule = Module;
  const configuredThreads = Module._gravity_set_threads(VALIDATION_THREADS);
  assert.equal(configuredThreads, VALIDATION_THREADS,
    "The threaded WebAssembly module did not accept the requested total C++ thread count.");
  bridge = createGravityWasmBridge(Module);
  console.log("C++ compute threads: " + configuredThreads + " total (caller included).");
  const dt = outerTimeStep / SUBSTEPS;
  let accelerationValid = false;

  console.log("Five-year JPL validation: " + ENGINE +
    (ENGINE === "eih" ? " KDK (" + ITERATIONS + " Picard iterations)" : " KDK") +
    ", " + SUBSTEPS + " substeps.");
  console.log("64 bodies: 8 planets + all 55 moons; all eight planetary J2/J4/J6 sources enabled.");
  console.log("Epoch " + payload.epochUTC + "; endpoint " + endpointUTC + ".");
  console.log("Outer steps " + outerSteps.toLocaleString("en-US") +
    "; estimated acceleration evaluations " + estimatedForceEvaluations.toLocaleString("en-US") + ".");

  recordCheckpoint(0);

  try {
    for (let outerStep=1;outerStep<=outerSteps;outerStep++) {
      for (let substep=0;substep<SUBSTEPS;substep++) {
        const options = {
          bodies,timeStep:dt,G:1,softening:0,
          zonalHarmonics:true,
          accelerationIsValid:accelerationValid
        };
        if (ENGINE === "newtonian") {
          bridge.advanceNewtonianSubstep(options);
        } else {
          options.speedOfLight = speedOfLight;
          options.fixedPointIterations = ITERATIONS;
          bridge.advanceEihKdkSubstep(options);
        }
        if (!parallelDispatchConfirmed && VALIDATION_THREADS > 1) {
          const dispatches = Module._gravity_get_parallel_dispatches();
          if (dispatches < 1) {
            throw new Error("The five-year validation did not dispatch any C++ body-team work.");
          }
          parallelDispatchConfirmed = true;
          console.log("C++ body-team dispatch confirmed: " + dispatches + " dispatch(es).");
        }
        accelerationValid = true;
      }

      if (outerStep === checkpoints[checkpointIndex]) {
        recordCheckpoint(outerStep);
      }

      if ((outerStep & 511) === 0) {
        for (const body of bodies) {
          if (![body.x,body.y,body.z,body.vx,body.vy,body.vz].every(Number.isFinite)) {
            throw new Error(ENGINE + " produced a non-finite state at outer step " +
              outerStep + " for " + body.name);
          }
        }
        await new Promise(resolve => setImmediate(resolve));
        if (cancelRequested) {
          writeProgress("interrupted","Workflow cancellation requested.");
          throw new Error("Validation interrupted by workflow cancellation.");
        }
      }
    }

    assert.equal(checkpointIndex,checkpoints.length,
      "Not all JPL checkpoints were reached.");
    assert(parallelDispatchConfirmed,
      "The configured C++ execution policy was not satisfied.");
    completedOuterSteps = outerSteps;
    finalise();
  } catch (error) {
    writeProgress("failed",error && error.message ? error.message : String(error));
    throw error;
  } finally {
    if (bridge) bridge.dispose();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
