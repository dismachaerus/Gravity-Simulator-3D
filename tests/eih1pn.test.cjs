// Run: node tests/eih1pn.test.cjs
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
global.window=global;
function load(file){(0,eval)(fs.readFileSync(path.join(__dirname,"..",file),"utf8"))}
load("physics/newtonian.js");
load("physics/eih-1pn.js");
load("integrators/runge-kutta-4.js");
load("integrators/eih-kdk.js");
const N=GravityPhysicsModels.newtonian,E=GravityPhysicsModels.eih1pn;
function body(m,x,y,z,vx,vy,vz){return {m,x,y,z,vx,vy,vz,ax:0,ay:0,az:0}}
function close(actual,expected,tolerance,label){
 assert(Math.abs(actual-expected)<=tolerance,label+": expected "+expected+", got "+actual);
}

// Test-particle two-body EIH correction, with a negligible-mass orbiting body.
const pair=[body(1,0,0,0,0,0,0),body(1e-12,2,0,0,0.2,0.3,0.1)];
E.computeAccelerations({bodies:pair,G:1,softening:0,settings:{speedOfLight:10},units:{}});
close(pair[1].ax,-0.24495,2e-7,"radial 1PN acceleration");
close(pair[1].ay,0.0006,2e-8,"transverse y 1PN acceleration");
close(pair[1].az,0.0002,2e-8,"transverse z 1PN acceleration");

// The correction must vanish smoothly in the formal Newtonian (c -> infinity) limit.
const reference=[body(1,0,0,0,0,0,0),body(0.25,2,0.4,-0.2,0.1,0.25,-0.05)];
const relativistic=reference.map(b=>Object.assign({},b));
const classical=reference.map(b=>Object.assign({},b));
E.computeAccelerations({bodies:relativistic,G:0.7,softening:0,settings:{speedOfLight:1e12},units:{}});
N.computeAccelerations({bodies:classical,G:0.7,softening:0});
for(let i=0;i<reference.length;i++){
 close(relativistic[i].ax,classical[i].ax,1e-12,"Newtonian-limit ax["+i+"]");
 close(relativistic[i].ay,classical[i].ay,1e-12,"Newtonian-limit ay["+i+"]");
 close(relativistic[i].az,classical[i].az,1e-12,"Newtonian-limit az["+i+"]");
}

// EIH is intentionally unsoftened; the legacy Newtonian softening argument is ignored.
const unsoftened=[body(1,0,0,0,0,0,0),body(0.2,2,0,0,0,0.2,0)];
const softened=unsoftened.map(b=>Object.assign({},b));
E.computeAccelerations({bodies:unsoftened,G:1,softening:0,settings:{speedOfLight:50},units:{}});
E.computeAccelerations({bodies:softened,G:1,softening:25,settings:{speedOfLight:50},units:{}});
close(softened[1].ax,unsoftened[1].ax,0,"EIH ignores Newtonian softening");
close(softened[1].ay,unsoftened[1].ay,0,"EIH softening-independent transverse component");

// Physical unit conversion and dimensionless fallback are explicit and deterministic.
close(E.speedOfLightFor({settings:{},units:{metersPerLengthUnit:2,secondsPerTimeUnit:3}}),
  299792458*3/2,1e-7,"speed of light unit conversion");
assert.strictEqual(E.speedOfLightFor({settings:{},units:{}}),1000,"dimensionless fallback speed of light");

// Three-dimensional multi-body result remains finite.
const system=[
 body(1,0,0,0,0,0,0),
 body(0.01,2,0,0,0,0.7,0.1),
 body(0.02,-1,1.5,0.4,-0.4,-0.1,0.25)
];
E.computeAccelerations({bodies:system,G:1,softening:0,settings:{speedOfLight:100},units:{}});
for(const b of system)for(const key of ["ax","ay","az"])
 assert(Number.isFinite(b[key]),"non-finite multi-body acceleration "+key);

// The legacy RK4 reference remains available, although the production EIH model now selects implicit KDK.
const orbit=[body(1,0,0,0,0,0,0),body(1e-6,2,0,0,0,0.7,0.1)];
let valid=false,calls=0;
function compute(){calls++;E.computeAccelerations({bodies:orbit,G:1,softening:0,settings:{speedOfLight:100},units:{}});valid=true}
GravityIntegrators.rungeKutta4.advance({
 bodies:orbit,getBodies:()=>orbit,timeStep:1e-4,substeps:2,
 computeAccelerations:compute,accelerationIsValid:()=>valid,collide:()=>{}
});
assert(calls>=5,"RK4 must evaluate intermediate and accepted-state accelerations");
assert(orbit.some((b,i)=>i===1&&(b.x!==2||b.y!==0||b.z!==0)),"RK4 did not advance body position");
for(const b of orbit)for(const key of ["x","y","z","vx","vy","vz","ax","ay","az"])
 assert(Number.isFinite(b[key]),"RK4 generated non-finite "+key);
assert(valid,"RK4 did not leave the acceleration cache valid");

assert(valid,"RK4 did not leave the acceleration cache valid");

// EIH KDK is the model-selected production integrator. It follows the
// caller's positive integer substep count and always uses two fixed-point iterations.
assert.strictEqual(E.integrator,"eihKDK","Production EIH must select implicit KDK.");
function runProductionEihKdk(iterations,substeps){
 const state=[body(1,0,0,0,0,0,0),body(1e-6,2,0,0,0,0.7,0.1)];
 let accelerationValid=false,forceCalls=0;
 function compute(){
  forceCalls++;
  E.computeAccelerations({bodies:state,G:1,softening:0,settings:{speedOfLight:100},units:{}});
  accelerationValid=true;
 }
 GravityIntegrators.eihKDK.advance({
  bodies:state,getBodies:()=>state,timeStep:1e-4,substeps:substeps,
  fixedPointIterations:iterations,
  computeAccelerations:compute,accelerationIsValid:()=>accelerationValid,collide:()=>{}
 });
 assert.strictEqual(forceCalls,1+substeps*(iterations+1),
  "EIH KDK must perform two implicit-kick evaluations and refresh accepted-state acceleration for every substep.");
 assert(accelerationValid,"EIH KDK did not leave the acceleration cache valid.");
 assert(state.some((b,i)=>i===1&&(b.x!==2||b.y!==0||b.z!==0)),
  "EIH KDK did not advance body position.");
 for(const b of state)for(const key of ["x","y","z","vx","vy","vz","ax","ay","az"])
  assert(Number.isFinite(b[key]),"EIH KDK generated non-finite "+key+" with "+iterations+" iterations.");
}
for (const substeps of [8,16,32,64]) runProductionEihKdk(2,substeps);
assert.throws(()=>runProductionEihKdk(3,8),/exactly 2/);
assert.throws(()=>runProductionEihKdk(2,0),/positive integer substep count/);
assert.throws(()=>GravityIntegrators.eihKDK.advance({
 bodies:[],timeStep:1e-4,substeps:1.5,
 computeAccelerations:()=>{},accelerationIsValid:()=>true
}),/positive integer substep count/);

// EIH can add the same planetary zonal acceleration increment as Newtonian.
// This is an explicitly hybrid 1PN point-mass + Newtonian J2/J4/J6 model.
{
 const source=body(1,0,0,0,0,0,0);
 source.zonalGravity={
  referenceRadius:1,
  J2:0.12,J4:-0.015,J6:0.002,
  spinAxis:[0,0,1]
 };
 const target=body(1e-8,2,0.3,0.2,0.01,0.2,-0.03);
 const base=[source,target].map(b=>Object.assign({},b));
 const withField=[source,target].map(b=>Object.assign({},b));
 const nBase=[source,target].map(b=>Object.assign({},b));
 const nField=[source,target].map(b=>Object.assign({},b));

 E.computeAccelerations({
  bodies:base,G:1,softening:0,
  settings:{speedOfLight:50,zonalHarmonics:false},units:{}
 });
 E.computeAccelerations({
  bodies:withField,G:1,softening:0,
  settings:{speedOfLight:50,zonalHarmonics:true},units:{}
 });
 N.computeAccelerations({bodies:nBase,G:1,softening:0,settings:{zonalHarmonics:false}});
 N.computeAccelerations({bodies:nField,G:1,softening:0,settings:{zonalHarmonics:true}});

 let momentumX=0,momentumY=0,momentumZ=0;
 for(let i=0;i<base.length;i++){
  const dx=withField[i].ax-base[i].ax;
  const dy=withField[i].ay-base[i].ay;
  const dz=withField[i].az-base[i].az;
  close(dx,nField[i].ax-nBase[i].ax,2e-15,"EIH shared zonal increment ax["+i+"]");
  close(dy,nField[i].ay-nBase[i].ay,2e-15,"EIH shared zonal increment ay["+i+"]");
  close(dz,nField[i].az-nBase[i].az,2e-15,"EIH shared zonal increment az["+i+"]");
  momentumX+=withField[i].m*dx;
  momentumY+=withField[i].m*dy;
  momentumZ+=withField[i].m*dz;
 }
 close(momentumX,0,1e-20,"zonal translational reaction momentum x");
 close(momentumY,0,1e-20,"zonal translational reaction momentum y");
 close(momentumZ,0,1e-20,"zonal translational reaction momentum z");

 // A metadata-bearing body must not change EIH when the option is disabled.
 const disabled=[source,target].map(b=>Object.assign({},b));
 E.computeAccelerations({
  bodies:disabled,G:1,softening:0,
  settings:{speedOfLight:50,zonalHarmonics:false},units:{}
 });
 for(let i=0;i<base.length;i++)for(const key of ["ax","ay","az"])
  close(disabled[i][key],base[i][key],0,"disabled EIH zonal "+key);

 // The exterior harmonic model must never run with gravitational softening.
 assert.throws(()=>E.computeAccelerations({
  bodies:[source,target].map(b=>Object.assign({},b)),
  G:1,softening:0.01,
  settings:{speedOfLight:50,zonalHarmonics:true},units:{}
 }),/requires zero gravitational softening/);
}

console.log("EIH 1PN, implicit KDK and legacy RK4 regression tests: all checks passed");
