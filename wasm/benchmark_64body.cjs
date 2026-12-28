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
assert(payload && payload.bodies.length === 64, "Expected the production 64-body Solar System.");
assert.equal(payload.bodies.filter(b => b.kind === "moon").length, 55,
  "All 55 moons must be included.");
assert.equal(payload.bodies.filter(b => b.kind === "planet").length, 8,
  "All eight planets must be included.");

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
  "Expected harmonic metadata for all eight planets.");

const newtonianModel = global.GravityPhysicsModels.newtonian;
const eihModel = global.GravityPhysicsModels.eih1pn;
const newtonianIntegrator = global.GravityIntegrators.leapfrogKDK;
assert(newtonianModel && eihModel && newtonianIntegrator,
  "Production physics model/integrator modules must load.");
const speedOfLight = eihModel.speedOfLightFor({settings:{},units});

function cloneBodies() {
  return payload.bodies.map(src => {
    const body = {
      name:src.name,kind:src.kind,m:src.massUnits,
      x:src.x,y:src.y,z:src.z,
      vx:src.vx,vy:src.vy,vz:src.vz,
      ax:0,ay:0,az:0
    };
    if (zonalByName[src.name]) body.zonalGravity = zonalByName[src.name];
    return body;
  });
}

function jsNewtonianOuterStep(bodies, settings, cache) {
  function computeAccelerations() {
    newtonianModel.computeAccelerations({
      bodies,G:1,softening:0,
      settings:{zonalHarmonics:true},units
    });
    cache.valid = true;
  }
  newtonianIntegrator.advance({
    bodies,timeStep:settings.timeStep,substeps:settings.substeps,
    computeAccelerations,
    accelerationIsValid:() => cache.valid,
    collide:() => {}
  });
}

/* JavaScript reference for the same implicit EIH KDK scheme as the C++ core. */
function createJsEihKdkStepper(bodies, settings, fixedPointIterations) {
  const halfVelocities = new Float64Array(bodies.length * 3);
  const half = settings.timeStep / settings.substeps * 0.5;
  const dt = settings.timeStep / settings.substeps;
  const forceSettings = {
    speedOfLight,
    zonalHarmonics:true
  };
  function computeAccelerations() {
    eihModel.computeAccelerations({
      bodies,G:1,softening:0,
      settings:forceSettings,units
    });
  }
  return function step(cache) {
    for (let substep=0;substep<settings.substeps;substep++) {
      if (!cache.valid) {
        computeAccelerations();
        cache.valid = true;
      }

      for (let i=0;i<bodies.length;i++) {
        const body = bodies[i], k=3*i;
        const vx = body.vx + half * body.ax;
        const vy = body.vy + half * body.ay;
        const vz = body.vz + half * body.az;
        halfVelocities[k]=vx;
        halfVelocities[k+1]=vy;
        halfVelocities[k+2]=vz;
        body.vx=vx; body.vy=vy; body.vz=vz;
        body.x += dt * vx;
        body.y += dt * vy;
        body.z += dt * vz;
      }

      for (let iteration=0;iteration<fixedPointIterations;iteration++) {
        computeAccelerations();
        for (let i=0;i<bodies.length;i++) {
          const body=bodies[i], k=3*i;
          body.vx=halfVelocities[k]+half*body.ax;
          body.vy=halfVelocities[k+1]+half*body.ay;
          body.vz=halfVelocities[k+2]+half*body.az;
        }
      }

      /* End-state acceleration cache must correspond to the accepted velocity. */
      computeAccelerations();
      cache.valid=true;
    }
  };
}

function wasmOuterStep(engineName, bridge, bodies, settings, cache, iterations) {
  const dt = settings.timeStep / settings.substeps;
  for (let substep=0;substep<settings.substeps;substep++) {
    const options = {
      bodies,timeStep:dt,G:1,softening:0,
      zonalHarmonics:true,
      accelerationIsValid:cache.valid
    };
    if (engineName === "newtonian") {
      bridge.advanceNewtonianSubstep(options);
    } else {
      options.speedOfLight=speedOfLight;
      options.fixedPointIterations=iterations;
      bridge.advanceEihKdkSubstep(options);
    }
    cache.valid=true;
  }
}

function stateDifference(actual,expected) {
  const fields=["x","y","z","vx","vy","vz","ax","ay","az"];
  let maxAbsolute=0,maxRelative=0;
  for(let i=0;i<actual.length;i++) {
    for(const field of fields) {
      const delta=Math.abs(actual[i][field]-expected[i][field]);
      maxAbsolute=Math.max(maxAbsolute,delta);
      maxRelative=Math.max(maxRelative,
        delta/Math.max(1,Math.abs(expected[i][field])));
    }
  }
  return {maxAbsolute,maxRelative};
}

function timedRun(backend,engineName,bridge,settings,iterations) {
  let warmBodies=cloneBodies();
  let warmCache={valid:false};
  let jsStepper=backend==="javascript" && engineName!=="newtonian"
    ? createJsEihKdkStepper(warmBodies,settings,iterations) : null;

  for(let i=0;i<settings.warmupSteps;i++) {
    if(backend==="javascript") {
      if(engineName==="newtonian") jsNewtonianOuterStep(warmBodies,settings,warmCache);
      else jsStepper(warmCache);
    } else {
      wasmOuterStep(engineName,bridge,warmBodies,settings,warmCache,iterations);
    }
  }

  const bodies=cloneBodies();
  const cache={valid:false};
  jsStepper=backend==="javascript" && engineName!=="newtonian"
    ? createJsEihKdkStepper(bodies,settings,iterations) : null;
  const start=process.hrtime.bigint();

  for(let i=0;i<settings.outerSteps;i++) {
    if(backend==="javascript") {
      if(engineName==="newtonian") jsNewtonianOuterStep(bodies,settings,cache);
      else jsStepper(cache);
    } else {
      wasmOuterStep(engineName,bridge,bodies,settings,cache,iterations);
    }
    if((i&63)===0) {
      for(const body of bodies) {
        if(![body.x,body.y,body.z,body.vx,body.vy,body.vz].every(Number.isFinite)) {
          throw new Error(engineName+" "+backend+
            " produced non-finite state at step "+i+" for "+body.name);
        }
      }
    }
  }
  return {
    bodies,
    elapsedMs:Number(process.hrtime.bigint()-start)/1e6
  };
}

(async function main() {
  const Module=await require(process.env.WASM_MODULE||"./dist/gravity-core.js")();
  const bridge=require("./bridge.js")(Module);
  const settings={
    outerSteps:Number(process.env.BENCH_OUTER_STEPS||1000),
    warmupSteps:Number(process.env.BENCH_WARMUP_STEPS||100),
    substepCounts:(process.env.BENCH_SUBSTEP_COUNTS||"8,64")
      .split(",").map(value=>Number(value.trim())),
    timeStep:0.01
  };
  assert(Number.isInteger(settings.outerSteps)&&settings.outerSteps>0);
  assert(Number.isInteger(settings.warmupSteps)&&settings.warmupSteps>=0);
  assert(settings.substepCounts.length>0&&
    settings.substepCounts.every(value=>Number.isInteger(value)&&value>0));

  try {
    console.log("64-body Solar System: 8 planets + all 55 moons; J2/J4/J6 enabled.");
    console.log("Outer steps: "+settings.outerSteps+
      "; KDK substep comparisons: "+settings.substepCounts.join(", ")+
      "; warm-up steps: "+settings.warmupSteps+".");

    const cases=[
      {name:"newtonian",iterations:0,label:"Newtonian KDK"},
      {name:"eih",iterations:2,label:"EIH KDK (2 Picard iterations)"},
      {name:"eih",iterations:3,label:"EIH KDK (3 Picard iterations)"}
    ];
    const results=Object.create(null);
    const eihResults=Object.create(null);

    for(const substeps of settings.substepCounts) {
      const runSettings={...settings,substeps};
      eihResults[substeps]=Object.create(null);
      console.log("\\n--- "+substeps+" KDK substeps ---");
      for(const test of cases) {
        const js=timedRun("javascript",test.name,bridge,runSettings,test.iterations);
        const wasm=timedRun("wasm",test.name,bridge,runSettings,test.iterations);
        const difference=stateDifference(wasm.bodies,js.bodies);
        const key=test.name+"-"+test.iterations+"-"+substeps;
        results[key]={javascript:js,wasm:wasm};
        if(test.name==="eih") {
          eihResults[substeps][test.iterations]={javascript:js.bodies,wasm:wasm.bodies};
        }
        console.log(
          test.label+" / "+substeps+" substeps: JS "+js.elapsedMs.toFixed(2)+
          " ms; Wasm "+wasm.elapsedMs.toFixed(2)+" ms; "+
          (js.elapsedMs/wasm.elapsedMs).toFixed(2)+"x speed ratio."
        );
        console.log(
          test.label+" / "+substeps+" JS/Wasm final-state difference: max absolute "+
          difference.maxAbsolute.toExponential(3)+
          "; max relative "+difference.maxRelative.toExponential(3)+"."
        );
      }
      const jsIterationSensitivity=stateDifference(
        eihResults[substeps][2].javascript,eihResults[substeps][3].javascript
      );
      const wasmIterationSensitivity=stateDifference(
        eihResults[substeps][2].wasm,eihResults[substeps][3].wasm
      );
      console.log(
        "EIH 2-vs-3 iteration change / "+substeps+
        " (JS): max absolute "+jsIterationSensitivity.maxAbsolute.toExponential(3)+
        "; max relative "+jsIterationSensitivity.maxRelative.toExponential(3)+"."
      );
      console.log(
        "EIH 2-vs-3 iteration change / "+substeps+
        " (Wasm): max absolute "+wasmIterationSensitivity.maxAbsolute.toExponential(3)+
        "; max relative "+wasmIterationSensitivity.maxRelative.toExponential(3)+"."
      );
    }

    if(settings.substepCounts.includes(8)&&settings.substepCounts.includes(64)) {
      for(const test of cases) {
        const a=results[test.name+"-"+test.iterations+"-8"].wasm.bodies;
        const b=results[test.name+"-"+test.iterations+"-64"].wasm.bodies;
        const resolutionChange=stateDifference(a,b);
        console.log(
          test.label+" / 8-vs-64 substep final-state change: max absolute "+
          resolutionChange.maxAbsolute.toExponential(3)+
          "; max relative "+resolutionChange.maxRelative.toExponential(3)+"."
        );
      }
    }
    console.log("64-body KDK substep comparison completed.");
  } finally {
    bridge.dispose();
  }
})().catch(error=>{
  console.error(error);
  process.exitCode=1;
});
