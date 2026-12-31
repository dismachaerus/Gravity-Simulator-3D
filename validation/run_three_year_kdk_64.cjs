#!/usr/bin/env node
"use strict";

/*
 * Three-calendar-year JPL validation of the production 64-body initial state.
 * Runs either the C++/WebAssembly Newtonian KDK or EIH 1PN KDK engine at
 * exactly 64 substeps. EIH retains exactly two final-kick Picard iterations;
 * Newtonian has no Picard iterations.
 *
 * Both engines use the same initial conditions, force-model zonal fields,
 * exact three-year JPL checkpoints, zero softening, and outer timestep.
 * The integrator evolves in the production initial global-COM frame. Only
 * JPL/NAIF reference vectors are translated into that frame for comparison.
 * Integrated model states are never translated or corrected.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

// Exercise the pthread-enabled C++ physics team during the three-year run.
const VALIDATION_THREADS = Number(process.env.VALIDATION_THREADS || 4);
assert(Number.isInteger(VALIDATION_THREADS) && VALIDATION_THREADS >= 1 && VALIDATION_THREADS <= 64,
  "VALIDATION_THREADS must be an integer from 1 through 64.");
// Emscripten reads this before module initialization to pre-create pthread workers.
// The requested count includes the calling thread.
globalThis.self = globalThis;
globalThis.__GRAVITY_THREADS_REQUESTED = VALIDATION_THREADS;

const ROOT = path.resolve(__dirname, "..");
const REF_DIR = process.env.REFERENCE_DIR ||
  path.join(ROOT, "previous-validation", "validation-output-three-year");
const OUTPUT = process.env.OUTPUT_DIR ||
  path.join(ROOT, "validation-results", "three-year-" + (process.env.VALIDATION_ENGINE || "eih") + "-kdk-64");
const WASM_MODULE = process.env.WASM_MODULE ||
  path.join(ROOT, "wasm", "dist-simd", "gravity-core.js");
const ENGINE = process.env.VALIDATION_ENGINE || "eih";
const SUBSTEPS = Number(process.env.VALIDATION_SUBSTEPS || 64);
const ITERATIONS = Number(process.env.VALIDATION_ITERATIONS == null
  ? (ENGINE === "eih" ? 2 : 0)
  : process.env.VALIDATION_ITERATIONS);
const ENGINE_LABEL = ENGINE === "eih" ? "EIH 1PN" : "Newtonian";
assert(["newtonian", "eih"].includes(ENGINE),
  "VALIDATION_ENGINE must be newtonian or eih.");
assert.equal(SUBSTEPS, 64, "This paired comparison is specifically configured for 64 KDK substeps.");
assert.equal(ITERATIONS, ENGINE === "eih" ? 2 : 0,
  ENGINE === "eih"
    ? "EIH KDK requires exactly 2 final-kick Picard iterations."
    : "Newtonian KDK does not use Picard iterations.");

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
  "Unexpected production Solar System epoch.");
assert.equal(payload.bodies.length, 64, "Expected exactly 64 production bodies.");
assert.equal(payload.bodies.filter(body => body.kind === "planet").length, 8,
  "Expected all eight planets.");
assert.equal(payload.bodies.filter(body => body.kind === "moon").length, 55,
  "Expected all 55 moons.");

const referenceFile = path.join(REF_DIR, "reference_vectors.json");
const systemReferenceFile = path.join(REF_DIR, "direct_system_barycentre_reference_vectors.json");
const checkpointsFile = path.join(REF_DIR, "checkpoints.txt");
const referenceMetadataFile = path.join(REF_DIR, "three-year-reference-metadata.json");
for (const filename of [
  referenceFile, systemReferenceFile, checkpointsFile, referenceMetadataFile
]) {
  assert(fs.existsSync(filename), "Missing three-year JPL reference input: " + filename);
}
const references = JSON.parse(fs.readFileSync(referenceFile, "utf8"));
const directSystemReferences = JSON.parse(fs.readFileSync(systemReferenceFile, "utf8"));
const referenceMetadata = JSON.parse(fs.readFileSync(referenceMetadataFile, "utf8"));
const checkpoints = fs.readFileSync(checkpointsFile, "utf8")
  .trim().split(/\s+/).map(Number);
assert.equal(checkpoints[0], 0, "JPL checkpoints must begin at step zero.");
assert.equal(checkpoints[checkpoints.length - 1], 235669,
  "Three-year validation must end at the defined three-year outer step.");
assert.equal(checkpoints.length, 38,
  "Expected the 37 retained monthly checkpoints plus the three-year endpoint.");
assert.equal(referenceMetadata.validationYears, 3,
  "JPL reference metadata must identify a three-calendar-year span.");
assert.equal(referenceMetadata.outerSteps, 235669,
  "JPL reference metadata has the wrong three-year endpoint.");
assert.equal(referenceMetadata.bodyCount, 64,
  "Three-year JPL reference must contain all 64 bodies.");
assert.equal(referenceMetadata.planetarySystemBarycentreCount, 8,
  "Three-year JPL reference must contain all eight system barycentres.");
assert.deepEqual(checkpoints, referenceMetadata.checkpointSteps,
  "Checkpoint file does not match the generated three-year JPL reference metadata.");
assert(referenceMetadata.simulatedDays >= 1096 && referenceMetadata.simulatedDays < 1096.5,
  "Reference preparation did not produce a full three-year integration span.");

for (let index=0; index<checkpoints.length; index++) {
  assert(Number.isSafeInteger(checkpoints[index]) && checkpoints[index] >= 0,
    "Invalid JPL checkpoint step.");
  if (index) assert(checkpoints[index] > checkpoints[index-1],
    "JPL checkpoint steps must be strictly increasing.");
}
for (const body of payload.bodies) {
  assert(Array.isArray(references[body.name]),
    "Missing JPL barycentric vectors for " + body.name);
  assert.equal(references[body.name].length, checkpoints.length,
    "JPL vector count mismatch for " + body.name);
}
const planetarySystemMembers = Object.create(null);
for (const planet of payload.bodies.filter(body => body.kind === "planet")) {
  assert(Array.isArray(directSystemReferences[planet.name]),
    "Missing direct JPL system-barycentre vectors for " + planet.name);
  assert.equal(directSystemReferences[planet.name].length, checkpoints.length,
    "System-barycentre vector count mismatch for " + planet.name);
  const moons = payload.bodies.filter(
    body => body.kind === "moon" && body.parent === planet.name
  );
  planetarySystemMembers[planet.name] = [
    planet.name, ...moons.map(body => body.name)
  ];
}
assert.equal(Object.keys(planetarySystemMembers).length, 8,
  "Expected all eight direct planetary-system barycentres.");
assert.equal(
  Object.values(planetarySystemMembers).reduce((sum,members)=>sum+members.length-1,0),
  55,
  "Every included moon must be assigned to exactly one physical host."
);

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
  "Expected production J2/J4/J6 metadata for all eight planets.");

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
  metersPerLengthUnit:metersPerLengthUnit,
  kilometresPerLengthUnit:metersPerLengthUnit / 1000,
  kilogramsPerMassUnit:(solarGM / 6.67430e-11) / 8000000,
  secondsPerTimeUnit:secondsPerTimeUnit,
  simulatorUnitsPerAU:unitsPerAU,
  secondsPerDay:SECONDS_PER_DAY
};
const comPosition = payload.comPositionAU;
const comVelocity = payload.comVelocityAUPerDay;
assert(Array.isArray(comPosition) && comPosition.length === 3,
  "Missing initial global COM position.");
assert(Array.isArray(comVelocity) && comVelocity.length === 3,
  "Missing initial global COM velocity.");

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
  return payload.bodies.map(source => {
    const body = {
      name:source.name,
      kind:source.kind,
      parent:source.parent,
      m:source.massUnits,
      x:source.x, y:source.y, z:source.z,
      vx:source.vx, vy:source.vy, vz:source.vz,
      ax:0, ay:0, az:0
    };
    if (zonalByName[source.name]) body.zonalGravity = zonalByName[source.name];
    return body;
  });
}

/*
 * Post-process the JPL reference series into the model's initial COM frame.
 * The integrated state is never translated or otherwise corrected.
 *
 * The one-time initial COM position and velocity define the inertial-frame
 * relation. At a requested JPL epoch t, subtract that same initial-frame
 * offset/drift from the JPL reference vector, then compare directly with the
 * untouched COM-frame model state:
 *   r_JPL,COM(t) = r_JPL,SSB(t) - r_COM(0) - v_COM(0) * t
 *   v_JPL,COM(t) = v_JPL,SSB(t) - v_COM(0)
 *
 * This is the reference-side inverse of transforming model output to SSB;
 * it is applied only after integration for checkpoint interpretation.
 */
function jplReferenceInInitialComFrame(jplVector, day) {
  return {
    x:jplVector[0] - comPosition[0] - comVelocity[0] * day,
    y:jplVector[1] - comPosition[1] - comVelocity[1] * day,
    z:jplVector[2] - comPosition[2] - comVelocity[2] * day,
    vx:jplVector[3] - comVelocity[0],
    vy:jplVector[4] - comVelocity[1],
    vz:jplVector[5] - comVelocity[2]
  };
}

function positionError(modelState, jplVector, day) {
  const reference = jplReferenceInInitialComFrame(jplVector, day);
  return Math.hypot(
    modelState.x / unitsPerAU - reference.x,
    modelState.y / unitsPerAU - reference.y,
    modelState.z / unitsPerAU - reference.z
  ) * AU_KM;
}

function velocityError(modelState, jplVector, day) {
  const reference = jplReferenceInInitialComFrame(jplVector, day);
  return Math.hypot(
    modelState.vx / simVelocityToAUPerDay - reference.vx,
    modelState.vy / simVelocityToAUPerDay - reference.vy,
    modelState.vz / simVelocityToAUPerDay - reference.vz
  ) * AU_KM / SECONDS_PER_DAY;
}

function median(values) {
  const sorted = values.slice().sort((a,b)=>a-b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
}

function percentile(values, p) {
  const sorted = values.slice().sort((a,b)=>a-b);
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length-1,Math.ceil(p*sorted.length)-1)];
}

function summarize(rows, key) {
  const values = rows.map(row=>row[key]);
  return {
    count:values.length,
    median:median(values),
    p95:percentile(values,0.95),
    maximum:values.length ? Math.max(...values) : 0
  };
}

const bodies = cloneBodies();
const bodyByName = new Map(bodies.map(body=>[body.name,body]));
const INITIAL_PLANET_POSITION_TOLERANCE_KM = 1e-6;
const INITIAL_PLANET_VELOCITY_TOLERANCE_KM_S = 1e-9;
const initialPlanetCentreVerification = payload.bodies
  .filter(source => source.kind === "planet")
  .map(source => {
    const model = bodyByName.get(source.name);
    const series = references[source.name];
    assert(Array.isArray(series) && Array.isArray(series[0]) && series[0].length === 6,
      "Missing day-zero direct JPL physical-centre vector for " + source.name);
    const positionErrorKm = positionError(model,series[0],0);
    const velocityErrorKmS = velocityError(model,series[0],0);
    assert(Number.isFinite(positionErrorKm) && Number.isFinite(velocityErrorKmS),
      "Non-finite day-zero physical-centre discrepancy for " + source.name);
    assert(positionErrorKm <= INITIAL_PLANET_POSITION_TOLERANCE_KM,
      source.name + " day-zero physical-centre mismatch: " +
      positionErrorKm + " km exceeds " +
      INITIAL_PLANET_POSITION_TOLERANCE_KM + " km; integration is blocked.");
    assert(velocityErrorKmS <= INITIAL_PLANET_VELOCITY_TOLERANCE_KM_S,
      source.name + " day-zero physical-centre velocity mismatch: " +
      velocityErrorKmS + " km/s exceeds " +
      INITIAL_PLANET_VELOCITY_TOLERANCE_KM_S + " km/s; integration is blocked.");
    return {name:source.name,positionErrorKm,velocityErrorKmS};
  });
assert.equal(initialPlanetCentreVerification.length,8,
  "Initial physical-centre gate must verify all eight planets.");
function systemBarycentreState(host) {
  const members = planetarySystemMembers[host].map(name=>bodyByName.get(name));
  const totalMass = members.reduce((sum,body)=>sum+body.m,0);
  const state = {};
  for (const [positionKey,velocityKey] of [
    ["x","vx"],["y","vy"],["z","vz"]
  ]) {
    state[positionKey] = members.reduce(
      (sum,body)=>sum+body.m*body[positionKey],0
    ) / totalMass;
    state[velocityKey] = members.reduce(
      (sum,body)=>sum+body.m*body[velocityKey],0
    ) / totalMass;
  }
  return state;
}

const createGravityWasmBridge = require(path.join(ROOT,"wasm","bridge.js"));
const moduleFactory = require(path.resolve(WASM_MODULE));
const modulePromise = moduleFactory();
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
const systemMetrics = Object.create(null);
const startedAt = Date.now();
const estimatedForceEvaluations = ENGINE === "newtonian"
  ? outerSteps * SUBSTEPS + 1
  : outerSteps * SUBSTEPS * (ITERATIONS + 1) + 1;
process.on("SIGINT",()=>{cancelRequested=true;});
process.on("SIGTERM",()=>{cancelRequested=true;});

function updateMetric(store, name, basis, position, velocity, day) {
  let item = store[name];
  if (!item) {
    item = store[name] = {
      comparisonBasis:basis,
      samples:0,
      initialPositionErrorKm:position,
      finalPositionErrorKm:position,
      maxPositionErrorKm:position,
      maxPositionErrorDay:day,
      initialVelocityErrorKmS:velocity,
      finalVelocityErrorKmS:velocity,
      maxVelocityErrorKmS:velocity
    };
  }
  item.finalPositionErrorKm = position;
  item.finalVelocityErrorKmS = velocity;
  if (position > item.maxPositionErrorKm) {
    item.maxPositionErrorKm = position;
    item.maxPositionErrorDay = day;
  }
  item.maxVelocityErrorKmS = Math.max(item.maxVelocityErrorKmS,velocity);
  item.samples++;
}

function blankMetric(name, kind, basis) {
  return {
    name, kind, comparisonBasis:basis, samples:0,
    initialPositionErrorKm:null, finalPositionErrorKm:null,
    maxPositionErrorKm:null, maxPositionErrorDay:null,
    initialVelocityErrorKmS:null, finalVelocityErrorKmS:null,
    maxVelocityErrorKmS:null
  };
}

function currentReport(status,errorMessage) {
  const perBody = payload.bodies.map(source => {
    const item = metrics[source.name];
    return item
      ? {name:source.name,kind:source.kind,...item}
      : blankMetric(source.name,source.kind,"JPL-SSB-barycentric-body-state");
  });
  const planetarySystemBarycentres = Object.keys(planetarySystemMembers).map(host => {
    const item = systemMetrics[host];
    return item
      ? {name:host,kind:"system-barycentre",...item}
      : blankMetric(host,"system-barycentre",
          "mass-weighted-planet-plus-included-moons-vs-direct-JPL-barycentre");
  });
  const sampled = perBody.filter(row=>row.samples>0);
  const planets = sampled.filter(row=>row.kind==="planet");
  const moons = sampled.filter(row=>row.kind==="moon");
  const other = sampled.filter(row=>row.kind!=="planet" && row.kind!=="moon");
  const sampledSystems = planetarySystemBarycentres.filter(row=>row.samples>0);
  return {
    title:"Three-year JPL validation — C++/WebAssembly " + ENGINE_LABEL + " KDK",
    status,
    error:errorMessage || null,
    engine:ENGINE,
    integrator:ENGINE === "newtonian"
      ? "C++/WebAssembly velocity-Verlet / leapfrog KDK"
      : "C++/WebAssembly EIH 1PN implicit KDK",
    substeps:SUBSTEPS,
    fixedPointIterations:ITERATIONS,
    computeThreads:VALIDATION_THREADS,
    configuredComputeThreads:activeModule ? activeModule._gravity_get_threads() : null,
    parallelDispatches:activeModule ? activeModule._gravity_get_parallel_dispatches() : 0,
    parallelDispatchExpected,
    parallelDispatchConfirmed,
    wasmModule:path.basename(path.dirname(path.resolve(WASM_MODULE))) + "/" +
      path.basename(path.resolve(WASM_MODULE)),
    epochUTC:payload.epochUTC,
    simulatedThroughUTC:endpointUTC,
    simulatedDays:totalDays(outerSteps),
    outerTimeStep,
    outerSteps,
    bodyCount:bodies.length,
    planetCount:planets.length,
    moonCount:moons.length,
    otherBodyCount:other.length,
    reference:"JPL Horizons geometric SSB vectors for the Sun and eight physical planet centres, 55 host-relative moon states, and NAIF SAT415; independent planetary-system barycentres are diagnostics only.",
    jplReferenceFrameCorrection:{
      sourceFrame:"JPL Solar System barycentric J2000 ecliptic frame",
      comparisonFrame:"Initial 64-body global centre-of-mass inertial frame",
      positionTransform:"r_JPL,COM(t) = r_JPL,SSB(t) - r_COM(0) - v_COM(0) * t",
      velocityTransform:"v_JPL,COM(t) = v_JPL,SSB(t) - v_COM(0)",
      appliedTo:"JPL/NAIF reference vectors after integration, for checkpoint comparison only",
      comPositionAU:comPosition,
      comVelocityAUPerDay:comVelocity,
      appliedDuringIntegration:false,
      integratedModelStatesModified:false
    },
    comparisonBasis:{
      individualBodies:"The untouched integrated COM-frame state of each physical body (Sun, eight physical planet centres, and all 55 moons) is compared with its corresponding JPL/NAIF reference vector translated into the same initial COM frame.",
      planetarySystemBarycentres:"Optional independent diagnostic only; never used to construct, translate, or accept a physical planet centre."
    },
    initialPlanetCentreVerification:{
      method:"Direct JPL physical planet-centre vectors compared at day zero in the initial global-COM frame, before integration.",
      positionToleranceKm:INITIAL_PLANET_POSITION_TOLERANCE_KM,
      velocityToleranceKmS:INITIAL_PLANET_VELOCITY_TOLERANCE_KM_S,
      verified:true,
      planets:initialPlanetCentreVerification
    },
    initialConditions:"Sun and all eight physical planet centres are direct JPL Horizons SSB states; 55 moons retain their JPL/NAIF host-relative states; only one common translation and boost places the complete 64-body system in its initial global-COM frame.",
    forceModel:ENGINE === "newtonian"
      ? "Newtonian point masses plus Newtonian-order planetary J2/J4/J6"
      : "EIH 1PN point masses plus Newtonian-order planetary J2/J4/J6",
    modelScope:ENGINE === "newtonian"
      ? "Newtonian point-mass dynamics plus Newtonian-order axisymmetric planetary multipoles. Spin evolution, pole precession, non-axisymmetric terms, ring self-gravity and tides are not included."
      : "Hybrid approximation: EIH through 1PN for point-mass sources plus Newtonian-order axisymmetric planetary multipoles. PN multipole couplings, spin evolution, pole precession, non-axisymmetric terms, ring self-gravity and tides are not included.",
    zonalSources:Object.keys(zonalByName),
    speedOfLightSimulatorUnits:speedOfLight,
    softening:0,
    estimatedAccelerationEvaluations:estimatedForceEvaluations,
    elapsedSeconds:(Date.now()-startedAt)/1000,
    groups:{
      planets: {
        count:planets.length,
        finalPosition:summarize(planets,"finalPositionErrorKm"),
        maximumPosition:summarize(planets,"maxPositionErrorKm"),
        finalVelocity:summarize(planets,"finalVelocityErrorKmS"),
        maximumVelocity:summarize(planets,"maxVelocityErrorKmS")
      },
      moons: {
        count:moons.length,
        finalPosition:summarize(moons,"finalPositionErrorKm"),
        maximumPosition:summarize(moons,"maxPositionErrorKm"),
        finalVelocity:summarize(moons,"finalVelocityErrorKmS"),
        maximumVelocity:summarize(moons,"maxVelocityErrorKmS")
      },
      otherBodies: {
        count:other.length,
        finalPosition:summarize(other,"finalPositionErrorKm"),
        maximumPosition:summarize(other,"maxPositionErrorKm"),
        finalVelocity:summarize(other,"finalVelocityErrorKmS"),
        maximumVelocity:summarize(other,"maxVelocityErrorKmS")
      },
      allBodies: {
        count:sampled.length,
        finalPosition:summarize(sampled,"finalPositionErrorKm"),
        maximumPosition:summarize(sampled,"maxPositionErrorKm"),
        finalVelocity:summarize(sampled,"finalVelocityErrorKmS"),
        maximumVelocity:summarize(sampled,"maxVelocityErrorKmS")
      },
      planetarySystemBarycentres: {
        count:sampledSystems.length,
        finalPosition:summarize(sampledSystems,"finalPositionErrorKm"),
        maximumPosition:summarize(sampledSystems,"maxPositionErrorKm"),
        finalVelocity:summarize(sampledSystems,"finalVelocityErrorKmS"),
        maximumVelocity:summarize(sampledSystems,"maxVelocityErrorKmS")
      }
    },
    perBody,
    planetarySystemBarycentres
  };
}

function writeProgress(status,errorMessage) {
  const report = currentReport(status,errorMessage);
  fs.writeFileSync(path.join(OUTPUT,"progress.json"),JSON.stringify(report,null,2));
  if (checkpointRows.length) {
    const header = "checkpoint,step,day,name,kind,comparisonBasis,positionErrorKm,velocityErrorKmS";
    const rows = checkpointRows.map(row=>[
      row.checkpoint,row.step,row.day.toFixed(6),row.name,row.kind,row.comparisonBasis,
      row.positionErrorKm.toPrecision(12),row.velocityErrorKmS.toPrecision(12)
    ].join(","));
    fs.writeFileSync(path.join(OUTPUT,"checkpoint-errors.csv"),
      [header,...rows].join("\n")+"\n");
  }
  const lines = [
    "# Three-year JPL validation — " + ENGINE_LABEL + " KDK",
    "",
    "- Status: " + status,
    "- Engine: " + ENGINE_LABEL + " KDK",
    "- Picard iterations: " + ITERATIONS,
    "- Integrator substeps: " + SUBSTEPS,
    "- C++ compute threads: " + VALIDATION_THREADS + " total (caller included)",
    "- Bodies: 64 total; 8 planets; all 55 moons",
    "- Completed outer steps: " + completedOuterSteps.toLocaleString("en-US") +
      " / " + outerSteps.toLocaleString("en-US"),
    "- Completed JPL checkpoints: " + completedCheckpointCount + " / " + checkpoints.length,
    "- Simulated days at endpoint: " + totalDays(completedOuterSteps).toFixed(6),
    "- Reference epoch: " + payload.epochUTC,
    "- Endpoint: " + endpointUTC,
    "- JPL reference correction: subtract the initial COM position and initial COM velocity times elapsed days from JPL positions; subtract the initial COM velocity from JPL velocities. Applied only to reference data after integration; integrated states are untouched.",
    "- Elapsed seconds: " + report.elapsedSeconds.toFixed(1),
    ""
  ];
  if (report.groups.allBodies.count) {
    lines.push(
      "## Current all-body absolute position errors vs JPL/NAIF",
      "",
      "| Metric | Final error (km) | Maximum sampled error (km) |",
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
    const reference = references[body.name][checkpointIndex];
    const position = positionError(body,reference,day);
    const velocity = velocityError(body,reference,day);
    assert(Number.isFinite(position) && Number.isFinite(velocity),
      "Non-finite absolute error against JPL/NAIF for " + body.name +
      " at checkpoint " + checkpointIndex);
    updateMetric(metrics,body.name,"JPL-SSB-barycentric-body-state",position,velocity,day);
    checkpointRows.push({
      checkpoint:checkpointIndex,step,day,name:body.name,kind:body.kind,
      comparisonBasis:"JPL-SSB-barycentric-body-state",
      positionErrorKm:position,velocityErrorKmS:velocity
    });
  }

  for (const host of Object.keys(planetarySystemMembers)) {
    const modelBarycentre = systemBarycentreState(host);
    const reference = directSystemReferences[host][checkpointIndex];
    const position = positionError(modelBarycentre,reference,day);
    const velocity = velocityError(modelBarycentre,reference,day);
    assert(Number.isFinite(position) && Number.isFinite(velocity),
      "Non-finite JPL system-barycentre error for " + host);
    const basis = "mass-weighted-planet-plus-included-moons-vs-direct-JPL-barycentre";
    updateMetric(systemMetrics,host,basis,position,velocity,day);
    checkpointRows.push({
      checkpoint:checkpointIndex,step,day,name:host+" system barycentre",
      kind:"system-barycentre",comparisonBasis:basis,
      positionErrorKm:position,velocityErrorKmS:velocity
    });
  }

  checkpointIndex++;
  completedCheckpointCount = checkpointIndex;
  completedOuterSteps = step;
  const report = writeProgress("running");
  console.log(
    "Checkpoint " + completedCheckpointCount + "/" + checkpoints.length +
    " at day " + day.toFixed(3) +
    "; all-body maximum absolute JPL position error " +
    report.groups.allBodies.finalPosition.maximum.toFixed(3) +
    " km; elapsed " + report.elapsedSeconds.toFixed(1) + " s."
  );
}

function finalise() {
  const report = writeProgress("completed");
  fs.writeFileSync(path.join(OUTPUT,"results.json"),JSON.stringify(report,null,2));

  const bodyHeader = [
    "name","kind","comparisonBasis","samples","initialPositionErrorKm",
    "finalPositionErrorKm","maxPositionErrorKm","maxPositionErrorDay",
    "initialVelocityErrorKmS","finalVelocityErrorKmS","maxVelocityErrorKmS"
  ].join(",");
  const bodyRows = report.perBody.map(row=>[
    row.name,row.kind,row.comparisonBasis,row.samples,row.initialPositionErrorKm,
    row.finalPositionErrorKm,row.maxPositionErrorKm,row.maxPositionErrorDay,
    row.initialVelocityErrorKmS,row.finalVelocityErrorKmS,row.maxVelocityErrorKmS
  ].join(","));
  fs.writeFileSync(path.join(OUTPUT,"body-errors.csv"),
    [bodyHeader,...bodyRows].join("\n")+"\n");

  const systemHeader = [
    "planet","comparisonBasis","samples","initialPositionErrorKm",
    "finalPositionErrorKm","maxPositionErrorKm","maxPositionErrorDay",
    "initialVelocityErrorKmS","finalVelocityErrorKmS","maxVelocityErrorKmS"
  ].join(",");
  const systemRows = report.planetarySystemBarycentres.map(row=>[
    row.name,row.comparisonBasis,row.samples,row.initialPositionErrorKm,
    row.finalPositionErrorKm,row.maxPositionErrorKm,row.maxPositionErrorDay,
    row.initialVelocityErrorKmS,row.finalVelocityErrorKmS,row.maxVelocityErrorKmS
  ].join(","));
  fs.writeFileSync(path.join(OUTPUT,"system-barycentre-errors.csv"),
    [systemHeader,...systemRows].join("\n")+"\n");

  const md = [
    "# Three-year JPL validation — C++/WebAssembly " + ENGINE_LABEL + " KDK",
    "",
    "- Status: completed",
    "- Engine: " + ENGINE_LABEL + " KDK",
    "- Integrator: " + report.integrator,
    "- KDK substeps per outer timestep: " + SUBSTEPS,
    "- Final-kick Picard iterations: " + (ENGINE === "eih" ? String(ITERATIONS) : "not applicable"),
    "- C++ compute threads: " + VALIDATION_THREADS + " total (caller included)",
    "- Epoch: " + payload.epochUTC,
    "- Endpoint: " + endpointUTC,
    "- Simulated span: " + totalDays(outerSteps).toFixed(9) + " days",
    "- Outer steps: " + outerSteps.toLocaleString("en-US"),
    "- Outer timestep: " + outerTimeStep + " simulator time units",
    "- Bodies: 64 total; 8 planets; all 55 moons",
    "- JPL checkpoints: " + checkpoints.length,
    "- Estimated acceleration evaluations: " + estimatedForceEvaluations.toLocaleString("en-US"),
    "- Runtime: " + report.elapsedSeconds.toFixed(1) + " seconds",
    "- Force model: " + report.forceModel,
    "- JPL reference: direct Horizons physical centres for the Sun and eight planets, 55 host-relative moon states, and NAIF SAT415; system barycentres are independent diagnostics only",
    "",
    "## Final and maximum sampled absolute position errors vs JPL/NAIF",
    "",
    "| Group | Count | Final median (km) | Final p95 (km) | Final maximum (km) | Maximum sampled (km) |",
    "|---|---:|---:|---:|---:|---:|",
    ...["planets","moons","otherBodies","allBodies"].map(name=>{
      const row=report.groups[name];
      return "| "+name+" | "+row.count+" | "+
        row.finalPosition.median.toFixed(3)+" | "+
        row.finalPosition.p95.toFixed(3)+" | "+
        row.finalPosition.maximum.toFixed(3)+" | "+
        row.maximumPosition.maximum.toFixed(3)+" |";
    }),
    "",
    "## Independent planetary-system barycentre errors",
    "",
    "| Planet | Final position error (km) | Maximum sampled position error (km) | Day of maximum | Final velocity error (km/s) |",
    "|---|---:|---:|---:|---:|",
    ...report.planetarySystemBarycentres
      .slice()
      .sort((a,b)=>b.finalPositionErrorKm-a.finalPositionErrorKm)
      .map(row=>"| "+row.name+" | "+row.finalPositionErrorKm.toFixed(3)+
        " | "+row.maxPositionErrorKm.toFixed(3)+" | "+
        row.maxPositionErrorDay.toFixed(3)+" | "+
        row.finalVelocityErrorKmS.toExponential(6)+" |"),
    "",
    "## Largest final individual-body absolute position errors",
    "",
    "| Body | Class | Final error (km) | Maximum sampled error (km) | Final velocity error (km/s) |",
    "|---|---|---:|---:|---:|",
    ...report.perBody
      .slice()
      .sort((a,b)=>b.finalPositionErrorKm-a.finalPositionErrorKm)
      .slice(0,20)
      .map(row=>"| "+row.name+" | "+row.kind+" | "+
        row.finalPositionErrorKm.toFixed(3)+" | "+
        row.maxPositionErrorKm.toFixed(3)+" | "+
        row.finalVelocityErrorKmS.toExponential(6)+" |"),
    "",
    "## JPL reference frame correction",
    "",
    "The integrator evolves in the initial 64-body global-COM inertial frame. After integration, each JPL/NAIF reference position is translated into that same frame using r_JPL,COM(t) = r_JPL,SSB(t) - r_COM(0) - v_COM(0) * t, and each reference velocity using v_JPL,COM(t) = v_JPL,SSB(t) - v_COM(0). The untouched model states are compared directly with these corrected reference states. Direct JPL planetary-system barycentre references receive the same post-processing before comparison with the mass-weighted model barycentres.",
    "",
    "This JPL-reference frame correction is applied only after integration when interpreting checkpoint results; no coordinate correction is fed back into or applied to integrated states. J2/J4/J6 are continuous Newtonian-order force contributions. " +
      (ENGINE === "eih"
        ? "The EIH-plus-zonal model remains a hybrid approximation: it does not include post-Newtonian multipole coupling, spin-torque exchange, spin or pole precession, non-axisymmetric gravity, ring self-gravity or tides."
        : "The Newtonian model does not include relativistic corrections, spin evolution, pole precession, non-axisymmetric gravity, ring self-gravity or tides.")
  ].join("\n")+"\n";
  fs.writeFileSync(path.join(OUTPUT,"summary.md"),md);
  console.log("\n"+md);
}

async function main() {
  const Module = await modulePromise;
  activeModule = Module;
  const configuredThreads = Module._gravity_set_threads(VALIDATION_THREADS);
  assert.equal(configuredThreads, VALIDATION_THREADS,
    "The threaded WebAssembly module did not accept the requested total C++ thread count.");
  bridge = createGravityWasmBridge(Module);
  const dt = outerTimeStep / SUBSTEPS;
  let accelerationValid = false;

  console.log("Starting three-year " + ENGINE_LABEL + " KDK JPL validation.");
  console.log("C++ compute threads: " + configuredThreads + " total (caller included).");
  console.log("Exactly " + SUBSTEPS + " KDK substeps per outer timestep; " +
    (ENGINE === "eih"
      ? ITERATIONS + " final-kick Picard iterations."
      : "no Picard iterations (Newtonian)."));
  console.log("64 bodies: Sun, 8 planets, all 55 moons; J2/J4/J6 enabled.");
  console.log("Epoch " + payload.epochUTC + "; endpoint " + endpointUTC + ".");
  console.log("Outer steps " + outerSteps.toLocaleString("en-US") +
    "; estimated acceleration evaluations " +
    estimatedForceEvaluations.toLocaleString("en-US") + ".");
  console.log("Initial physical planet-centre gate passed for all eight planets: <= " +
    INITIAL_PLANET_POSITION_TOLERANCE_KM + " km and <= " +
    INITIAL_PLANET_VELOCITY_TOLERANCE_KM_S + " km/s.");
  console.log("Checkpoint comparison translates only JPL reference vectors into the initial COM frame; integrated states remain untouched.");

  recordCheckpoint(0);
  try {
    for (let outerStep=1; outerStep<=outerSteps; outerStep++) {
      for (let substep=0; substep<SUBSTEPS; substep++) {
        const options = {
          bodies,
          timeStep:dt,
          G:1,
          softening:0,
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
            throw new Error("The three-year C++ execution policy expected parallel dispatch but none occurred.");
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
            throw new Error(ENGINE_LABEL + " produced a non-finite state at outer step " +
              outerStep + " for " + body.name);
          }
        }
        await new Promise(resolve=>setImmediate(resolve));
        if (cancelRequested) {
          writeProgress("interrupted","Workflow cancellation requested.");
          throw new Error("Three-year " + ENGINE_LABEL + " validation interrupted by workflow cancellation.");
        }
      }
    }

    assert.equal(checkpointIndex,checkpoints.length,
      "Not all three-year JPL checkpoints were reached.");
    completedOuterSteps = outerSteps;
    finalise();
  } catch (error) {
    writeProgress("failed",error && error.message ? error.message : String(error));
    throw error;
  } finally {
    if (bridge) bridge.dispose();
  }
}

main().catch(error=>{
  console.error(error);
  process.exitCode = 1;
});
