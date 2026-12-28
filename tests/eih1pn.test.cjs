// Run: node tests/eih1pn.test.cjs
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
global.window=global;
function load(file){(0,eval)(fs.readFileSync(path.join(__dirname,"..",file),"utf8"))}
load("physics/newtonian.js");
load("physics/eih-1pn.js");
load("integrators/runge-kutta-4.js");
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

// The model-selected RK4 integrator advances all 3D coordinates and leaves valid end-state accelerations.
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

console.log("EIH 1PN and RK4 regression tests: all checks passed");
