// Run: node tests/newtonian-zonal.test.cjs
const fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
global.window=global;
const load=file=>(0,eval)(fs.readFileSync(path.join(__dirname,"..",file),"utf8"));
load("physics/newtonian.js");
const N=GravityPhysicsModels.newtonian;
function body(m,x,y,z){return {m,x,y,z,vx:0,vy:0,vz:0,ax:0,ay:0,az:0}}
function close(actual,expected,tol,label){
 assert(Math.abs(actual-expected)<=tol,label+": expected "+expected+", got "+actual);
}
function pair(source,target,settings){
 const bodies=[source,target];
 N.computeAccelerations({bodies,G:1,softening:0,settings:settings||{}});
 return bodies;
}

// Legacy point-mass behaviour is unchanged unless the explicit Solar System setting is enabled.
{
 const original=[body(1,0,0,0),body(1e-12,2,0,0)];
 const disabled=original.map(b=>Object.assign({},b));
 disabled[0].zonalGravity={referenceRadius:1,J2:0.1,J4:0.02,J6:0.03,spinAxis:[0,0,1]};
 const absent=original.map(b=>Object.assign({},b));
 N.computeAccelerations({bodies:original,G:1,softening:0});
 N.computeAccelerations({bodies:disabled,G:1,softening:0,settings:{zonalHarmonics:false}});
 N.computeAccelerations({bodies:absent,G:1,softening:0,settings:{zonalHarmonics:true}});
 for(let i=0;i<original.length;i++)for(const key of ["ax","ay","az"]){
  close(disabled[i][key],original[i][key],0,"disabled zonal "+key);
  close(absent[i][key],original[i][key],0,"no coefficient metadata "+key);
 }
}

// J2 equatorial correction: positive J2 strengthens the inward equatorial acceleration.
{
 const planet=body(1,0,0,0),probe=body(1e-12,2,0,0);
 planet.zonalGravity={referenceRadius:1,J2:0.1,J4:0,J6:0,spinAxis:[0,0,1]};
 pair(planet,probe,{zonalHarmonics:true});
 close(probe.ax,-0.259375,1e-14,"equatorial J2 radial acceleration");
 close(probe.ay,0,1e-15,"equatorial J2 y acceleration");
 close(probe.az,0,1e-15,"equatorial J2 z acceleration");
 close(planet.m*planet.ax+probe.m*probe.ax,0,1e-25,"zonal force reaction conserves linear momentum");
}

// At the pole the J2 correction is outward relative to the monopole, as required by P2(1)=1.
{
 const planet=body(1,0,0,0),probe=body(1e-12,0,0,2);
 planet.zonalGravity={referenceRadius:1,J2:0.1,J4:0,J6:0,spinAxis:[0,0,1]};
 pair(planet,probe,{zonalHarmonics:true});
 close(probe.az,-0.23125,1e-14,"polar J2 radial acceleration");
 close(probe.ax,0,1e-15,"polar J2 x acceleration");
}

// J4 and J6 use the Legendre P4/P6 terms with the same sign convention.
{
 const planet=body(1,0,0,0),probe=body(1e-12,2,0,0);
 planet.zonalGravity={referenceRadius:1,J2:0,J4:0.02,J6:0.03,spinAxis:[0,0,1]};
 pair(planet,probe,{zonalHarmonics:true});
 close(probe.ax,-0.24967041015625,1e-14,"equatorial J4/J6 acceleration");
}

// A tilted spin pole creates a genuine non-radial component for an inclined position.
{
 const planet=body(1,0,0,0),probe=body(1e-12,2,0,2);
 planet.zonalGravity={referenceRadius:1,J2:0.1,J4:0,J6:0,spinAxis:[0,Math.SQRT1_2,Math.SQRT1_2]};
 pair(planet,probe,{zonalHarmonics:true});
 assert(Math.abs(probe.ay)>1e-5,"tilted spin axis must produce a cross-track acceleration");
 close(planet.m*planet.ay+probe.m*probe.ay,0,1e-25,"tilted-field reaction conserves linear momentum");
}

// Compare the combined 3D J2/J4/J6 acceleration with a finite-difference potential gradient.
{
 const source=body(1,0,0,0),probe=body(1e-12,3.1,-2.4,4.7);
 source.zonalGravity={referenceRadius:1,J2:0.1,J4:-0.02,J6:0.003,spinAxis:[0.2,0.3,Math.sqrt(0.87)]};
 const bodies=[source,probe];
 N.computeAccelerations({bodies,G:1,softening:0,settings:{zonalHarmonics:true}});
 function potential(position){
  const r=Math.hypot(...position),axis=source.zonalGravity.spinAxis;
  const mu=axis.reduce((sum,value,i)=>sum+value*position[i]/r,0);
  const p2=(3*mu*mu-1)/2;
  const p4=(35*Math.pow(mu,4)-30*mu*mu+3)/8;
  const p6=(231*Math.pow(mu,6)-315*Math.pow(mu,4)+105*mu*mu-5)/16;
  const shape=1-source.zonalGravity.J2*Math.pow(1/r,2)*p2
    -source.zonalGravity.J4*Math.pow(1/r,4)*p4
    -source.zonalGravity.J6*Math.pow(1/r,6)*p6;
  return -shape/r;
 }
 const position=[probe.x,probe.y,probe.z],h=1e-4,components=["ax","ay","az"];
 for(let axis=0;axis<3;axis++){
  const plus=position.slice(),minus=position.slice();plus[axis]+=h;minus[axis]-=h;
  const numeric=-(potential(plus)-potential(minus))/(2*h);
  close(probe[components[axis]],numeric,2e-9,"finite-difference 3D zonal gradient "+components[axis]);
 }
}

// The exterior harmonic expansion is not applied inside the source reference radius.
{
 const planet=body(1,0,0,0),probe=body(1e-12,0.5,0,0);
 planet.zonalGravity={referenceRadius:1,J2:0.1,J4:0.02,J6:0.03,spinAxis:[0,0,1]};
 pair(planet,probe,{zonalHarmonics:true});
 close(probe.ax,-4,1e-14,"inside-radius fallback retains point-mass monopole only");
}

// Softening and exterior zonal gravity are intentionally not mixed.
{
 const planet=body(1,0,0,0),probe=body(1e-12,2,0,0);
 planet.zonalGravity={referenceRadius:1,J2:0.1,J4:0,J6:0,spinAxis:[0,0,1]};
 assert.throws(()=>N.computeAccelerations({bodies:[planet,probe],G:1,softening:0.01,settings:{zonalHarmonics:true}}),
  /zero gravitational softening/);
}

// Verify the production Solar System preset supplies the 3D spin-axis and Jn data.
{
 global.GravitySimulatorPresets={};
 global.createPhysicalPresetDisplay=function(){
  return {formatTimeLabel:function(){},formatSelectedHud:function(){},formatSelectionStatus:function(){},
   formatSpeedLabel:function(){},isPrimaryLabelBody:function(){return false}};
 };
 global.registerGravityPreset=function(definition){GravitySimulatorPresets[definition.name]=definition};
 const names=["Sun","Mercury","Venus","Earth","Mars","Jupiter","Saturn","Uranus","Neptune"];
 global.SOLAR_SYSTEM_EPHEMERIS={
  epochUTC:"2026-12-24T14:24:55Z",visualRadiusFactor:20,rings:{},
  bodies:names.map((name,i)=>({name:name,kind:name==="Sun"?"star":"planet",massUnits:i?1e-6:1,
   x:i,y:0,z:0,vx:0,vy:0,vz:0,visualRadius:1,hue:30,massEstimated:false}))
 };
 load("presets/solar-system.js");
 const definition=GravitySimulatorPresets["Solar System (24 Dec 2026)"];
 assert.strictEqual(definition.settings.physics.zonalHarmonics,true,"Solar System Newtonian model enables zonal gravity by default");
 assert.strictEqual(definition.settings.physics.zonalHarmonicsAvailable,true,"Solar System exposes the zonal-gravity control");
 const created=definition.createBodies({mk:(name,m,x,y,vx,vy,hue,z,vz,visualRadius)=>({name,m,x,y,z,vx,vy,vz,visualRadius})});
 const byName=Object.fromEntries(created.map(b=>[b.name,b]));
 assert.strictEqual(byName.Earth.zonalGravity.J4,-1.6198975999169731e-6);
 assert.strictEqual(byName.Earth.zonalGravity.J6,0.5406665762838132e-6);
 assert.strictEqual(byName.Jupiter.zonalGravity.J2,14.696572e-3);
 assert.strictEqual(byName.Jupiter.zonalGravity.J4,-586.609e-6);
 assert.strictEqual(byName.Jupiter.zonalGravity.J6,34.198e-6);
 assert.strictEqual(byName.Saturn.zonalGravity.referenceRadius,
  60268 / definition.settings.units.kilometresPerLengthUnit);
 assert.strictEqual(byName.Saturn.zonalGravity.J4,-935.314e-6);
 assert.strictEqual(byName.Uranus.zonalGravity.referenceRadius,
  25559 / definition.settings.units.kilometresPerLengthUnit);
 assert.strictEqual(byName.Uranus.zonalGravity.J2,3.51068e-3);
 assert.strictEqual(byName.Neptune.zonalGravity.referenceRadius,
  24766 / definition.settings.units.kilometresPerLengthUnit);
 assert.strictEqual(byName.Neptune.zonalGravity.J2,3.40843e-3);
 for(const name of names.slice(1)){
  const field=byName[name].zonalGravity;
  assert(field,name+" is missing rotational gravity metadata");
  assert(field.referenceRadius>0,name+" has no harmonic reference radius");
  assert(field.spinAxis&&field.spinAxis.length===3,name+" has no 3D pole direction");
  close(Math.hypot(...field.spinAxis),1,2e-9,name+" pole unit vector");
  assert(Number.isFinite(field.rotationPeriodDays),name+" has no rotation period");
  assert(Number.isFinite(field.poleRA) && Number.isFinite(field.poleDec),name+" has no documented pole coordinates");
  assert.strictEqual(field.referenceFrame,"J2000 ecliptic",name+" pole frame does not match the ephemeris");
  assert(field.poleModel,name+" has no pole-model provenance");
  assert(field.J2!==0,name+" has no J2 coefficient");
 }
 assert.strictEqual(byName.Sun.zonalGravity,undefined,"Sun remains point-mass in this experiment");
}

console.log("Newtonian planetary zonal-gravity regression tests: all checks passed");
