"use strict";
const assert = require("node:assert/strict");
global.window = global;
require("../physics/merge-overlap.js");
require("../integrators/leapfrog-kdk.js");
require("../integrators/eih-kdk.js");

function makeCrossingPair() {
  return [
    {id:1,m:1,x:-10,y:0,z:0,vx:20,vy:0,vz:0,ax:0,ay:0,az:0},
    {id:2,m:1,x:10,y:0,z:0,vx:-20,vy:0,vz:0,ax:0,ay:0,az:0}
  ];
}

function runCrossing(integrator, model) {
  let bodies = makeCrossingPair();
  let accelerationValid = false;
  function computeAccelerations() {
    bodies.forEach(body => { body.ax=0; body.ay=0; body.az=0; });
    accelerationValid = true;
  }
  function collide(previousPositions) {
    const result = GravityCollisionModels.mergeOverlap.resolve({
      bodies,
      massRadiusScale:1.2,
      previousPositions
    });
    bodies = result.bodies;
    if (result.changed) accelerationValid = false;
    return result.changed;
  }
  integrator.advance({
    bodies,
    getBodies:() => bodies,
    timeStep:1,
    substeps:1,
    fixedPointIterations:2,
    collisionsEnabled:true,
    accelerationIsValid:() => accelerationValid,
    computeAccelerations,
    collide
  });
  assert.equal(bodies.length,1,model+" KDK must merge a pair whose paths cross during a substep.");
  assert.equal(bodies[0].m,2,model+" KDK must conserve total mass during the merge.");
  assert.ok(Math.abs(bodies[0].x)<1e-12,model+" KDK must conserve centre-of-mass position.");
  assert.ok(Math.abs(bodies[0].vx)<1e-12,model+" KDK must conserve linear momentum.");
}

runCrossing(GravityIntegrators.leapfrogKDK,"Newtonian");
runCrossing(GravityIntegrators.eihKDK,"EIH");
console.log("Newtonian and EIH KDK swept-collision integrator tests passed.");
