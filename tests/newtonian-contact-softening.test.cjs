"use strict";
const assert=require("node:assert/strict");
global.window=global;
require("../physics/newtonian.js");
require("../physics/eih-1pn.js");

function pair(distance) {
  return [
    {id:1,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0},
    {id:2,m:1,x:distance,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0}
  ];
}
function newtonian(bodies, options={}) {
  GravityPhysicsModels.newtonian.computeAccelerations({
    bodies,G:1,softening:0,collisionRadii:options.collisionRadii,
    softenAtContact:options.softenAtContact===true,
    settings:{zonalHarmonics:false},units:{}
  });
  return bodies;
}

{
  const bodies=pair(0.5);
  newtonian(bodies,{collisionRadii:[0.5,0.5],softenAtContact:true});
  assert.ok(Math.abs(bodies[0].ax-0.5)<1e-14,
    "Inside contact, Newtonian acceleration must use the sum of physical collision radii as its distance floor.");
  assert.ok(Math.abs(bodies[1].ax+0.5)<1e-14,
    "The regularized pair force must remain equal and opposite.");
}
{
  const bodies=pair(2);
  newtonian(bodies,{collisionRadii:[0.5,0.5],softenAtContact:true});
  assert.ok(Math.abs(bodies[0].ax-0.25)<1e-14,
    "Outside the contact radius, Newtonian gravity must remain exactly inverse-square.");
}
{
  const bodies=pair(0.5);
  newtonian(bodies,{collisionRadii:[0.5,0.5],softenAtContact:false});
  assert.ok(Math.abs(bodies[0].ax-4)<1e-14,
    "When contact softening is disabled, the original unsoftened Newtonian force must remain unchanged.");
}
{
  const bodies=pair(0);
  newtonian(bodies,{collisionRadii:[0.5,0.5],softenAtContact:true});
  assert.ok(bodies.every(body=>Number.isFinite(body.ax)&&Number.isFinite(body.ay)&&Number.isFinite(body.az)),
    "Exact coincidence with contact softening must stay finite.");
  assert.equal(bodies[0].ax,0);
}
{
  const ordinary=pair(0.5),flagged=pair(0.5);
  const config={G:1,softening:0,settings:{speedOfLight:1e6},units:{}};
  GravityPhysicsModels.eih1pn.computeAccelerations({...config,bodies:ordinary});
  GravityPhysicsModels.eih1pn.computeAccelerations({
    ...config,bodies:flagged,collisionRadii:[0.5,0.5],softenAtContact:true
  });
  for(let i=0;i<ordinary.length;i++){
    for(const field of ["ax","ay","az"])
      assert.equal(flagged[i][field],ordinary[i][field],
        "EIH must ignore the Newtonian-only contact softening switch.");
  }
}

console.log("Newtonian pair-specific contact softening and unmodified EIH tests passed.");
