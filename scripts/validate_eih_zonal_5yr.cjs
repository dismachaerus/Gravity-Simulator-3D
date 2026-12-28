#!/usr/bin/env node
"use strict";

/*
 * Five-year A/B validation of the application's JavaScript EIH engine:
 *   A: EIH 1PN point-mass model
 *   B: EIH 1PN point-mass model + the shared Newtonian-order J2/J4/J6 fields
 *
 * Full production Solar System initial state: 64 bodies, 8 planets, 55 moons.
 * Both cases are compared against the same immutable JPL / NAIF checkpoints.
 *
 * Important model scope: this is a hybrid EIH point-mass 1PN + Newtonian
 * planetary-multipole model. It does not contain the full PN coupling terms
 * for extended multipole sources.
 */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "..");
const REF_DIR = process.env.REFERENCE_DIR ||
  path.join(ROOT, "previous-validation", "validation-output-eih");
const OUTPUT = process.env.OUTPUT_DIR ||
  path.join(ROOT, "validation-output-eih-zonal-5yr");
fs.mkdirSync(OUTPUT, { recursive: true });

global.window = global;
function loadSource(file) {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), "utf8"), { filename: file });
}

loadSource("physics/newtonian.js");
loadSource("physics/eih-1pn.js");
loadSource("integrators/runge-kutta-4.js");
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
assert(payload && payload.epochUTC === "2026-12-24T14:24:55Z", "Unexpected ephemeris epoch.");
assert.equal(payload.bodies.length, 64, "Expected 64 production Solar System bodies.");
assert.equal(payload.bodies.filter(b => b.kind === "moon").length, 55, "Expected all 55 moons.");
assert.equal(payload.bodies.filter(b => b.kind === "planet").length, 8, "Expected all eight planets.");

const preset = global.GravitySimulatorPresets["Solar System (24 Dec 2026)"];
assert(preset, "Production Solar System preset did not register.");
const presetBodies = preset.createBodies({
  mk:function(name,m,x,y,vx,vy,hue,z,vz,visualRadius) {
    return {name,m,x,y,z,vx,vy,vz,visualRadius};
  }
});
const zonalByName = Object.create(null);
for (const body of presetBodies) if (body.zonalGravity) zonalByName[body.name] = body.zonalGravity;
assert.equal(Object.keys(zonalByName).length, 8, "Expected zonal metadata for all eight planets.");

const references = JSON.parse(fs.readFileSync(path.join(REF_DIR, "reference_vectors.json"), "utf8"));
const allCheckpoints = fs.readFileSync(path.join(REF_DIR, "checkpoints.txt"), "utf8")
  .trim().split(/\s+/).map(Number);
assert.equal(allCheckpoints[0], 0);
assert(allCheckpoints.length >= 60, "Incomplete five-year JPL reference checkpoints.");
for (const body of payload.bodies) {
  assert(Array.isArray(references[body.name]), "Missing JPL vectors for " + body.name);
  assert.equal(references[body.name].length, allCheckpoints.length, "Reference count mismatch: " + body.name);
}

const AU_KM = 149597870.7;
const SECONDS_PER_DAY = 86400;
const unitsPerAU = payload.simulatorUnitsPerAU || 5000;
const solarGM = 1.32712440041279419e20;
const kgPerMassUnit = (solarGM / 6.67430e-11) / 8000000;
const metersPerLengthUnit = AU_KM * 1000 / unitsPerAU;
const secondsPerTimeUnit = Math.sqrt(Math.pow(metersPerLengthUnit, 3) / (solarGM / 8000000));
const simVelocityToAUPerDay = unitsPerAU * secondsPerTimeUnit / SECONDS_PER_DAY;
const comPosition = payload.comPositionAU;
const comVelocity = payload.comVelocityAUPerDay;
const outerTimeStep = 0.01;
const simulationDaysAtStep = step => step * outerTimeStep * secondsPerTimeUnit / SECONDS_PER_DAY;
const units = {
  metersPerLengthUnit,
  kilometresPerLengthUnit:metersPerLengthUnit / 1000,
  kilogramsPerMassUnit:kgPerMassUnit,
  secondsPerTimeUnit,
  simulatorUnitsPerAU:unitsPerAU,
  secondsPerDay:SECONDS_PER_DAY
};

const model = global.GravityPhysicsModels.eih1pn;
const integrator = global.GravityIntegrators.rungeKutta4;
assert(model && integrator, "Production JavaScript EIH + RK4 modules failed to load.");
const speedOfLight = model.speedOfLightFor({settings:{},units});
assert(Number.isFinite(speedOfLight) && speedOfLight > 0, "Invalid physical speed-of-light conversion.");

const smokeSteps = process.env.SMOKE_STEPS == null ? 0 : Number(process.env.SMOKE_STEPS);
assert(Number.isInteger(smokeSteps) && smokeSteps >= 0, "SMOKE_STEPS must be non-negative.");
const checkpoints = smokeSteps > 0 ? [0] : allCheckpoints;
const outerSteps = smokeSteps > 0 ? smokeSteps : allCheckpoints[allCheckpoints.length - 1];
const substepCounts = (process.env.SUBSTEPS_LIST || "4,8").split(",").map(v => Number(v.trim()));
assert(substepCounts.length && substepCounts.every(v => Number.isInteger(v) && v >= 1), "Invalid SUBSTEPS_LIST.");

function median(a) {
  const s=a.slice().sort((x,y)=>x-y), m=Math.floor(a.length/2);
  return !s.length ? 0 : s.length%2 ? s[m] : (s[m-1]+s[m])/2;
}
function percentile(a,p) {
  const s=a.slice().sort((x,y)=>x-y);
  return !s.length ? 0 : s[Math.min(s.length-1,Math.ceil(p*s.length)-1)];
}
function summarize(rows,key) {
  const v=rows.map(r=>r[key]);
  return {count:v.length,medianKm:median(v),p95Km:percentile(v,0.95),maxKm:Math.max(...v)};
}
function positionError(body,ref,days) {
  const fx=comPosition[0]+comVelocity[0]*days;
  const fy=comPosition[1]+comVelocity[1]*days;
  const fz=comPosition[2]+comVelocity[2]*days;
  return Math.hypot(
    body.x/unitsPerAU-(ref[0]-fx),
    body.y/unitsPerAU-(ref[1]-fy),
    body.z/unitsPerAU-(ref[2]-fz)
  )*AU_KM;
}
function velocityError(body,ref) {
  return Math.hypot(
    body.vx/simVelocityToAUPerDay-(ref[3]-comVelocity[0]),
    body.vy/simVelocityToAUPerDay-(ref[4]-comVelocity[1]),
    body.vz/simVelocityToAUPerDay-(ref[5]-comVelocity[2])
  )*AU_KM/SECONDS_PER_DAY;
}
function cloneBodies() {
  return payload.bodies.map(src => {
    const body={
      name:src.name,kind:src.kind,m:src.massUnits,
      x:src.x,y:src.y,z:src.z,vx:src.vx,vy:src.vy,vz:src.vz,
      ax:0,ay:0,az:0
    };
    if (zonalByName[src.name]) body.zonalGravity=zonalByName[src.name];
    return body;
  });
}

function runCase(substeps,zonalEnabled) {
  const label=(zonalEnabled ? "EIH 1PN + J2/J4/J6" : "EIH 1PN point mass")+
    " / "+substeps+" substeps";
  const bodies=cloneBodies();
  let accelerationValid=false, evaluations=0, checkpointIndex=0;
  const metrics=Object.create(null);
  const settings={zonalHarmonics:zonalEnabled};

  function computeAccelerations() {
    evaluations++;
    model.computeAccelerations({
      bodies,G:1,softening:0,settings,units
    });
    accelerationValid=true;
  }
  function record(step) {
    const day=simulationDaysAtStep(step);
    for(const body of bodies) {
      const ref=references[body.name][checkpointIndex];
      const p=positionError(body,ref,day), v=velocityError(body,ref);
      let item=metrics[body.name];
      if(!item) item=metrics[body.name]={
        kind:body.kind,initialPositionErrorKm:p,finalPositionErrorKm:p,
        maxPositionErrorKm:p,maxPositionErrorDay:day,
        finalVelocityErrorKmS:v,maxVelocityErrorKmS:v,samples:0
      };
      item.finalPositionErrorKm=p;
      item.finalVelocityErrorKmS=v;
      if(p>item.maxPositionErrorKm){item.maxPositionErrorKm=p;item.maxPositionErrorDay=day;}
      item.maxVelocityErrorKmS=Math.max(item.maxVelocityErrorKmS,v);
      item.samples++;
    }
    checkpointIndex++;
  }

  console.log("\n"+label+": 64 bodies, 8 planets, 55 moons; "+outerSteps.toLocaleString("en-US")+" outer steps.");
  record(0);
  const started=Date.now();
  for(let step=1;step<=outerSteps;step++) {
    integrator.advance({
      bodies,getBodies:()=>bodies,timeStep:outerTimeStep,substeps,
      computeAccelerations,accelerationIsValid:()=>accelerationValid,collide:()=>{}
    });
    if(step===checkpoints[checkpointIndex]) {
      record(step);
      if(checkpointIndex%10===0||step===outerSteps) {
        console.log(label+": checkpoint "+checkpointIndex+"/"+checkpoints.length+
          " at day "+simulationDaysAtStep(step).toFixed(3));
      }
    }
    if((step&2047)===0) {
      for(const b of bodies) if(![b.x,b.y,b.z,b.vx,b.vy,b.vz].every(Number.isFinite))
        throw new Error(label+" non-finite state at step "+step+": "+b.name);
    }
  }
  assert.equal(checkpointIndex,checkpoints.length,"Not all JPL checkpoints were reached.");
  const elapsedSeconds=(Date.now()-started)/1000;
  console.log(label+": "+elapsedSeconds.toFixed(1)+" s, "+evaluations.toLocaleString("en-US")+" acceleration evaluations.");

  const perBody=payload.bodies.map(src=>({name:src.name,...metrics[src.name]}));
  const planets=perBody.filter(b=>b.kind==="planet");
  const moons=perBody.filter(b=>b.kind==="moon");
  return {
    substeps,zonalEnabled,elapsedSeconds,accelerationEvaluations:evaluations,
    planets:{final:summarize(planets,"finalPositionErrorKm"),max:summarize(planets,"maxPositionErrorKm"),details:planets},
    moons:{final:summarize(moons,"finalPositionErrorKm"),max:summarize(moons,"maxPositionErrorKm"),details:moons},
    allBodies:{final:summarize(perBody,"finalPositionErrorKm"),max:summarize(perBody,"maxPositionErrorKm")},
    perBody
  };
}

function compare(base,corrected) {
  const a=Object.fromEntries(base.perBody.map(b=>[b.name,b]));
  const b=Object.fromEntries(corrected.perBody.map(b=>[b.name,b]));
  const rows=payload.bodies.map(src=>{
    const x=a[src.name],y=b[src.name];
    return {
      name:src.name,kind:src.kind,
      eihFinalKm:x.finalPositionErrorKm,hybridFinalKm:y.finalPositionErrorKm,
      eihMaxKm:x.maxPositionErrorKm,hybridMaxKm:y.maxPositionErrorKm,
      finalChangeKm:y.finalPositionErrorKm-x.finalPositionErrorKm,
      finalChangePercent:x.finalPositionErrorKm>0?100*(y.finalPositionErrorKm-x.finalPositionErrorKm)/x.finalPositionErrorKm:null
    };
  });
  const group=kind=>{
    const g=rows.filter(r=>r.kind===kind);
    const a=g.map(r=>r.eihFinalKm),b=g.map(r=>r.hybridFinalKm);
    return {
      eihFinal:summarize(g.map(r=>({v:r.eihFinalKm})),"v"),
      hybridFinal:summarize(g.map(r=>({v:r.hybridFinalKm})),"v"),
      improved:g.filter(r=>r.hybridFinalKm<r.eihFinalKm).length,
      worsened:g.filter(r=>r.hybridFinalKm>r.eihFinalKm).length
    };
  };
  return {
    planets:group("planet"),moons:group("moon"),
    perBody:rows,
    moonsLargestHybridFinal:rows.filter(r=>r.kind==="moon").sort((x,y)=>y.hybridFinalKm-x.hybridFinalKm).slice(0,12)
  };
}

const runs=[];
for(const substeps of substepCounts) {
  const baseline=runCase(substeps,false);
  const hybrid=runCase(substeps,true);
  runs.push({substeps,baseline,hybrid,comparison:compare(baseline,hybrid)});
}
const totalDays=simulationDaysAtStep(outerSteps);
const endpointUTC=new Date(Date.parse(payload.epochUTC)+totalDays*SECONDS_PER_DAY*1000).toISOString();
const report={
  title:smokeSteps>0?"Smoke test: EIH 1PN + planetary harmonics":"Five-year A/B: JavaScript EIH 1PN with and without planetary harmonics",
  epochUTC:payload.epochUTC,simulatedThroughUTC:endpointUTC,simulatedDays:totalDays,
  outerSteps,outerTimeStep,substepCounts,bodyCount:64,planetCount:8,moonCount:55,
  forceModel:"Production JavaScript EIH 1PN point-mass acceleration, optionally augmented by shared Newtonian J2/J4/J6 multipole acceleration.",
  integrator:"Production JavaScript RK4",
  speedOfLightSimulatorUnits:speedOfLight,softening:0,
  reference:"Raw JPL Horizons / NAIF SAT415 barycentric Cartesian vectors; same initial COM inertial frame correction as the corrected Newtonian validation.",
  initialConditions:"Identical production 64-body Solar System ephemeris in every A/B pair; all 55 moons retained.",
  zonalMetadata:"Planetary J2/J4/J6, IAU WGCCRE pole directions, reference radii and coefficients loaded from the production Solar System preset.",
  modelScope:"Hybrid approximation: full point-mass EIH through 1PN plus Newtonian-order axisymmetric planetary multipoles. The post-Newtonian coupling terms of extended multipole sources, spin evolution, pole precession, non-axisymmetric terms, ring self-gravity and tides are not included.",
  runs
};

const md=[
  "# "+report.title,"",
  "- Epoch: "+report.epochUTC,
  "- Endpoint: "+report.simulatedThroughUTC,
  "- Span: "+report.simulatedDays.toFixed(6)+" days",
  "- Bodies: 64 total; 8 planets; all 55 moons retained",
  "- Force model: EIH 1PN point masses, with a matched run adding J2/J4/J6",
  "- Integrator: production JavaScript RK4; zero softening",
  "- Physical c: "+speedOfLight.toFixed(9)+" simulator units per time unit",
  "- Outer timestep: 0.01; outer steps: "+outerSteps.toLocaleString("en-US"),
  "- Substeps: "+substepCounts.join(", "),
  "- Reference: raw JPL Horizons / NAIF SAT415; common initial COM inertial frame correction",
  "",
  "## Planet-centre position errors against JPL references",
  "",
  "| Substeps | Metric | EIH point mass (km) | EIH + J2/J4/J6 (km) |",
  "|---:|---|---:|---:|",
  ...runs.flatMap(r=>[
    "| "+r.substeps+" | Final median | "+r.baseline.planets.final.medianKm.toFixed(3)+" | "+r.hybrid.planets.final.medianKm.toFixed(3)+" |",
    "| "+r.substeps+" | Final 95th percentile | "+r.baseline.planets.final.p95Km.toFixed(3)+" | "+r.hybrid.planets.final.p95Km.toFixed(3)+" |",
    "| "+r.substeps+" | Final maximum | "+r.baseline.planets.final.maxKm.toFixed(3)+" | "+r.hybrid.planets.final.maxKm.toFixed(3)+" |",
    "| "+r.substeps+" | Maximum across checkpoints | "+r.baseline.planets.max.maxKm.toFixed(3)+" | "+r.hybrid.planets.max.maxKm.toFixed(3)+" |",
    "| "+r.substeps+" | Improved / worsened centres | — | "+r.comparison.planets.improved+" / "+r.comparison.planets.worsened+" |"
  ]),
  "",
  "## Moon position errors against JPL references",
  "",
  "| Substeps | Metric | EIH point mass (km) | EIH + J2/J4/J6 (km) |",
  "|---:|---|---:|---:|",
  ...runs.flatMap(r=>[
    "| "+r.substeps+" | Final median | "+r.baseline.moons.final.medianKm.toFixed(3)+" | "+r.hybrid.moons.final.medianKm.toFixed(3)+" |",
    "| "+r.substeps+" | Final 95th percentile | "+r.baseline.moons.final.p95Km.toFixed(3)+" | "+r.hybrid.moons.final.p95Km.toFixed(3)+" |",
    "| "+r.substeps+" | Final maximum | "+r.baseline.moons.final.maxKm.toFixed(3)+" | "+r.hybrid.moons.final.maxKm.toFixed(3)+" |",
    "| "+r.substeps+" | Maximum across checkpoints | "+r.baseline.moons.max.maxKm.toFixed(3)+" | "+r.hybrid.moons.max.maxKm.toFixed(3)+" |",
    "| "+r.substeps+" | Improved / worsened moons | — | "+r.comparison.moons.improved+" / "+r.comparison.moons.worsened+" |"
  ]),
  "",
  "## Planet-by-planet final errors",
  "",
  "| Substeps | Planet | EIH (km) | EIH + harmonics (km) | Change (km) |",
  "|---:|---|---:|---:|---:|",
  ...runs.flatMap(r=>r.comparison.perBody.filter(b=>b.kind==="planet").map(b=>
    "| "+r.substeps+" | "+b.name+" | "+b.eihFinalKm.toFixed(3)+" | "+b.hybridFinalKm.toFixed(3)+" | "+b.finalChangeKm.toFixed(3)+" |"
  )),
  "",
  "## Largest moon errors in combined model",
  "",
  "| Substeps | Moon | Final error (km) |",
  "|---:|---|---:|",
  ...runs.flatMap(r=>r.comparison.moonsLargestHybridFinal.map(b=>
    "| "+r.substeps+" | "+b.name+" | "+b.hybridFinalKm.toFixed(1)+" |"
  )),
  "",
  "## Runtime",
  "",
  "| Substeps | EIH (s) | EIH + harmonics (s) | Ratio |",
  "|---:|---:|---:|---:|",
  ...runs.map(r=>"| "+r.substeps+" | "+r.baseline.elapsedSeconds.toFixed(1)+" | "+r.hybrid.elapsedSeconds.toFixed(1)+" | "+
    (r.hybrid.elapsedSeconds/r.baseline.elapsedSeconds).toFixed(2)+"× |"),
  "",
  "## Scientific scope and limitations",
  "",
  "The combined engine is a hybrid approximation: EIH equations for point-mass sources through first post-Newtonian order, plus the same Newtonian-order J2/J4/J6 planetary multipole acceleration used by the Newtonian engine. The multipole increment is applied after the EIH point-mass acceleration has been evaluated. The EIH acceleration-dependent term therefore still uses the point-mass Newtonian acceleration, and the post-Newtonian multipole coupling terms for extended rotating bodies are not included.",
  "",
  "The zonal field uses fixed IAU WGCCRE pole directions, reference radii and coefficients from the production Solar System preset. Translational reaction forces are included. Spin torque exchange, pole precession, non-axisymmetric gravity, odd harmonics, tides, relativistic spin/multipole couplings and ring self-gravity are omitted.",
  "",
  "This comparison tests all 64 bodies against the fixed JPL/NAIF reference checkpoints, without removing moons or rigidly realigning individual systems. Four/eight substeps test sensitivity to integration resolution; they are not a mathematical proof of convergence."
].join("\n")+"\n";

fs.writeFileSync(path.join(OUTPUT,"summary.md"),md);
fs.writeFileSync(path.join(OUTPUT,"results.json"),JSON.stringify(report,null,2));
fs.writeFileSync(path.join(OUTPUT,"body-errors.csv"),[
  "substeps,name,kind,eihFinalErrorKm,hybridFinalErrorKm,eihMaxErrorKm,hybridMaxErrorKm,finalErrorChangeKm,finalErrorChangePercent",
  ...runs.flatMap(r=>r.comparison.perBody.map(b=>[
    r.substeps,b.name,b.kind,b.eihFinalKm,b.hybridFinalKm,b.eihMaxKm,b.hybridMaxKm,b.finalChangeKm,b.finalChangePercent
  ].join(",")))
].join("\n")+"\n");
console.log("\n"+md.split("\n").slice(0,55).join("\n"));
console.log("\nSaved EIH + zonal A/B results to "+OUTPUT);
