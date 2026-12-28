"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
global.window = global;

function loadSource(file) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), "utf8"), {
    filename:file
  });
}

loadSource("physics/newtonian.js");
loadSource("physics/eih-1pn.js");
loadSource("integrators/runge-kutta-4.js");
loadSource("integrators/leapfrog-kdk.js");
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
assert(payload && payload.bodies.length === 64, "Expected the production 64-body ephemeris.");
assert.equal(payload.bodies.filter(b => b.kind === "moon").length, 55,
  "All 55 moons must be present in the benchmark.");
assert.equal(payload.bodies.filter(b => b.kind === "planet").length, 8,
  "All eight planets must be present in the benchmark.");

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
  "Expected zonal metadata for all eight planets.");

const AU_KM = 149597870.7;
const secondsPerDay = 86400;
const unitsPerAU = payload.simulatorUnitsPerAU || 5000;
const solarGM = 1.32712440041279419e20;
const secondsPerTimeUnit = Math.sqrt(
  Math.pow(AU_KM * 1000 / unitsPerAU, 3) / (solarGM / 8000000)
);
const units = {
  metersPerLengthUnit:AU_KM * 1000 / unitsPerAU,
  kilometresPerLengthUnit:AU_KM / unitsPerAU,
  kilogramsPerMassUnit:(solarGM / 6.67430e-11) / 8000000,
  secondsPerTimeUnit,
  simulatorUnitsPerAU:unitsPerAU,
  secondsPerDay
};
const eihModel = global.GravityPhysicsModels.eih1pn;
const newtonianModel = global.GravityPhysicsModels.newtonian;
const eihIntegrator = global.GravityIntegrators.rungeKutta4;
const newtonianIntegrator = global.GravityIntegrators.leapfrogKDK;
assert(eihModel && newtonianModel && eihIntegrator && newtonianIntegrator,
  "Production physics models and integrators must load.");
const speedOfLight = eihModel.speedOfLightFor({settings:{},units});

function cloneBodies() {
  return payload.bodies.map(src => {
    const body = {
      name:src.name,
      kind:src.kind,
      m:src.massUnits,
      x:src.x,y:src.y,z:src.z,
      vx:src.vx,vy:src.vy,vz:src.vz,
      ax:0,ay:0,az:0
    };
    if (zonalByName[src.name]) body.zonalGravity = zonalByName[src.name];
    return body;
  });
}

function jsOuterStep(engine, bodies, timeStep, substeps, cache) {
  function computeAccelerations() {
    engine.model.computeAccelerations({
      bodies,
      G:1,
      softening:0,
      settings:{zonalHarmonics:true},
      units
    });
    cache.valid = true;
  }
  engine.integrator.advance({
    bodies,
    getBodies:() => bodies,
    timeStep,
    substeps,
    computeAccelerations,
    accelerationIsValid:() => cache.valid,
    collide:() => {}
  });
}

function wasmOuterStep(engine, bridge, bodies, timeStep, substeps, cache) {
  const dt = timeStep / substeps;
  for (let k = 0; k < substeps; k++) {
    const options = {
      bodies,
      timeStep:dt,
      G:1,
      softening:0,
      zonalHarmonics:true,
      accelerationIsValid:cache.valid
    };
    if (engine === "eih") {
      options.speedOfLight = speedOfLight;
      bridge.advanceEihSubstep(options);
    } else {
      bridge.advanceNewtonianSubstep(options);
    }
    cache.valid = true;
  }
}

function stateDifference(a,b) {
  const fields = ["x","y","z","vx","vy","vz","ax","ay","az"];
  let maxAbsolute = 0;
  let maxRelative = 0;
  for (let i=0;i<a.length;i++) {
    for (const field of fields) {
      const delta = Math.abs(a[i][field] - b[i][field]);
      maxAbsolute = Math.max(maxAbsolute,delta);
      maxRelative = Math.max(maxRelative,
        delta / Math.max(1,Math.abs(a[i][field])));
    }
  }
  return {maxAbsolute,maxRelative};
}

function timedRun(backend, engineName, bridge, settings) {
  const engine = engineName === "eih"
    ? {model:eihModel,integrator:eihIntegrator}
    : {model:newtonianModel,integrator:newtonianIntegrator};

  /* Warm up the JS JIT or the WebAssembly function before timing. */
  let warmBodies = cloneBodies();
  const warmCache = {valid:false};
  for (let i=0;i<settings.warmupSteps;i++) {
    if (backend === "javascript") {
      jsOuterStep(engine,warmBodies,settings.timeStep,settings.substeps,warmCache);
    } else {
      wasmOuterStep(engineName,bridge,warmBodies,settings.timeStep,settings.substeps,warmCache);
    }
  }

  const bodies = cloneBodies();
  const cache = {valid:false};
  const start = process.hrtime.bigint();
  for (let i=0;i<settings.outerSteps;i++) {
    if (backend === "javascript") {
      jsOuterStep(engine,bodies,settings.timeStep,settings.substeps,cache);
    } else {
      wasmOuterStep(engineName,bridge,bodies,settings.timeStep,settings.substeps,cache);
    }
    if ((i & 63) === 0) {
      for (const body of bodies) {
        if (![body.x,body.y,body.z,body.vx,body.vy,body.vz].every(Number.isFinite)) {
          throw new Error(engineName + " " + backend +
            " produced non-finite state at outer step " + i + " for " + body.name);
        }
      }
    }
  }
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  return {bodies,elapsedMs};
}

(async function main() {
  const Module = await require(process.env.WASM_MODULE || "./dist/gravity-core.js")();
  const bridge = require("./bridge.js")(Module);
  console.log("WebAssembly variant: " + (process.env.WASM_VARIANT || "scalar"));
  const settings = {
    outerSteps:Number(process.env.BENCH_OUTER_STEPS || 1000),
    warmupSteps:Number(process.env.BENCH_WARMUP_STEPS || 100),
    substeps:Number(process.env.BENCH_SUBSTEPS || 4),
    timeStep:0.01
  };
  assert(Number.isInteger(settings.outerSteps) && settings.outerSteps > 0);
  assert(Number.isInteger(settings.warmupSteps) && settings.warmupSteps >= 0);
  assert(Number.isInteger(settings.substeps) && settings.substeps > 0);

  try {
    console.log("64-body Solar System benchmark: 8 planets + all 55 moons; J2/J4/J6 enabled.");
    console.log("Outer steps: " + settings.outerSteps +
      "; integrator substeps: " + settings.substeps +
      "; warm-up steps: " + settings.warmupSteps + ".");

    for (const engine of ["newtonian","eih"]) {
      const js = timedRun("javascript",engine,bridge,settings);
      const wasm = timedRun("wasm",engine,bridge,settings);
      const difference = stateDifference(wasm.bodies,js.bodies);
      const speedup = js.elapsedMs / wasm.elapsedMs;
      console.log(
        engine.toUpperCase() + " + planetary harmonics: JS " +
        js.elapsedMs.toFixed(2) + " ms; Wasm " +
        wasm.elapsedMs.toFixed(2) + " ms; " +
        speedup.toFixed(2) + "x speed ratio."
      );
      console.log(
        engine.toUpperCase() + " JS/Wasm final-state difference: max absolute " +
        difference.maxAbsolute.toExponential(3) +
        "; max relative " + difference.maxRelative.toExponential(3) + "."
      );
    }
    console.log("64-body performance smoke benchmark completed.");
  } finally {
    bridge.dispose();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
