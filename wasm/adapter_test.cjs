"use strict";

const assert = require("node:assert/strict");

/* Load the unmodified production JavaScript engines as the reference. */
global.window = global;
require("../physics/newtonian.js");
require("../physics/eih-1pn.js");
require("../integrators/runge-kutta-4.js");
require("../integrators/leapfrog-kdk.js");

const createGravityWasm = require(process.env.WASM_MODULE || "./dist/gravity-core.js");
const createGravityWasmBridge = require("./bridge.js");

function makeBodies() {
  return [
    {
      name:"Primary", m:1000,
      x:0, y:0, z:0,
      vx:0, vy:0, vz:0,
      ax:0, ay:0, az:0,
      zonalGravity:{
        referenceRadius:1,
        J2:0.01, J4:-0.001, J6:0.0001,
        spinAxis:[0,0,1]
      }
    },
    {
      name:"Planet", m:2,
      x:8, y:0.2, z:0.05,
      vx:-0.1, vy:3, vz:0.2,
      ax:0, ay:0, az:0
    },
    {
      name:"Moon", m:0.001,
      x:8.5, y:0.3, z:0.1,
      vx:-0.2, vy:3.8, vz:0.1,
      ax:0, ay:0, az:0
    }
  ];
}

function cloneBodies(bodies) {
  return bodies.map(body => ({
    ...body,
    zonalGravity:body.zonalGravity
      ? {...body.zonalGravity,spinAxis:body.zonalGravity.spinAxis.slice()}
      : undefined
  }));
}

function advanceJavaScript(bodies, configuration) {
  const model = global.GravityPhysicsModels.eih1pn;
  const integrator = global.GravityIntegrators.rungeKutta4;
  let accelerationValid = false;
  function computeAccelerations() {
    model.computeAccelerations({
      bodies,
      G:configuration.G,
      softening:configuration.softening,
      settings:{
        speedOfLight:configuration.speedOfLight,
        zonalHarmonics:configuration.zonalHarmonics
      },
      units:{}
    });
    accelerationValid = true;
  }
  integrator.advance({
    bodies,
    getBodies:() => bodies,
    timeStep:configuration.timeStep,
    substeps:configuration.substeps,
    computeAccelerations,
    accelerationIsValid:() => accelerationValid,
    collide:() => {}
  });
}

function advanceWebAssembly(bridge, bodies, configuration) {
  const substep = configuration.timeStep / configuration.substeps;
  let accelerationIsValid = false;
  for (let i = 0; i < configuration.substeps; i++) {
    bridge.advanceEihSubstep({
      bodies,
      timeStep:substep,
      G:configuration.G,
      speedOfLight:configuration.speedOfLight,
      softening:configuration.softening,
      zonalHarmonics:configuration.zonalHarmonics,
      accelerationIsValid
    });
    accelerationIsValid = true;
  }
}

function advanceEihKdkJavaScript(bodies, configuration) {
  const model = global.GravityPhysicsModels.eih1pn;
  const dt = configuration.timeStep / configuration.substeps;
  const half = dt * 0.5;
  let accelerationValid = false;

  function computeAccelerations() {
    model.computeAccelerations({
      bodies,
      G:configuration.G,
      softening:configuration.softening,
      settings:{
        speedOfLight:configuration.speedOfLight,
        zonalHarmonics:configuration.zonalHarmonics
      },
      units:{}
    });
    accelerationValid = true;
  }

  for (let step=0;step<configuration.substeps;step++) {
    if (!accelerationValid) computeAccelerations();
    const halfVelocities = bodies.map(body => ({
      vx:body.vx + half * body.ax,
      vy:body.vy + half * body.ay,
      vz:body.vz + half * body.az
    }));
    for (let i=0;i<bodies.length;i++) {
      const body = bodies[i], v = halfVelocities[i];
      body.vx = v.vx; body.vy = v.vy; body.vz = v.vz;
      body.x += dt * v.vx;
      body.y += dt * v.vy;
      body.z += dt * v.vz;
    }

    /* Solve v[n+1] = v_half + h/2 a(q[n+1],v[n+1]) by Picard iteration. */
    for (let iteration=0;iteration<configuration.fixedPointIterations;iteration++) {
      computeAccelerations();
      for (let i=0;i<bodies.length;i++) {
        const body = bodies[i], v = halfVelocities[i];
        body.vx = v.vx + half * body.ax;
        body.vy = v.vy + half * body.ay;
        body.vz = v.vz + half * body.az;
      }
    }
    /* Store an acceleration cache evaluated at the accepted end state. */
    computeAccelerations();
  }
}

function advanceEihKdkWebAssembly(bridge, bodies, configuration) {
  const dt = configuration.timeStep / configuration.substeps;
  let accelerationIsValid = false;
  for (let i=0;i<configuration.substeps;i++) {
    bridge.advanceEihKdkSubstep({
      bodies,
      timeStep:dt,
      G:configuration.G,
      speedOfLight:configuration.speedOfLight,
      softening:configuration.softening,
      zonalHarmonics:configuration.zonalHarmonics,
      fixedPointIterations:configuration.fixedPointIterations,
      accelerationIsValid
    });
    accelerationIsValid = true;
  }
}

function advanceNewtonianJavaScript(bodies, configuration) {
  const model = global.GravityPhysicsModels.newtonian;
  const integrator = global.GravityIntegrators.leapfrogKDK;
  let accelerationValid = false;
  function computeAccelerations() {
    model.computeAccelerations({
      bodies,
      G:configuration.G,
      softening:configuration.softening,
      settings:{zonalHarmonics:configuration.zonalHarmonics},
      collisionRadii:configuration.collisionRadii,
      softenAtContact:configuration.softenAtContact,
      units:{}
    });
    accelerationValid = true;
  }
  integrator.advance({
    bodies,
    timeStep:configuration.timeStep,
    substeps:configuration.substeps,
    computeAccelerations,
    accelerationIsValid:() => accelerationValid,
    collide:() => {}
  });
}

function advanceNewtonianWebAssembly(bridge, bodies, configuration) {
  const substep = configuration.timeStep / configuration.substeps;
  let accelerationIsValid = false;
  for (let i = 0; i < configuration.substeps; i++) {
    bridge.advanceNewtonianSubstep({
      bodies,
      timeStep:substep,
      G:configuration.G,
      softening:configuration.softening,
      zonalHarmonics:configuration.zonalHarmonics,
      softenAtContact:configuration.softenAtContact,
      massRadiusScale:configuration.massRadiusScale,
      accelerationIsValid
    });
    accelerationIsValid = true;
  }
}

function compareBodies(actual, expected, label) {
  const fields = ["x","y","z","vx","vy","vz","ax","ay","az"];
  let maxAbsolute = 0;
  let maxRelative = 0;
  for (let i = 0; i < actual.length; i++) {
    for (const field of fields) {
      const a = actual[i][field];
      const e = expected[i][field];
      const abs = Math.abs(a - e);
      const rel = abs / Math.max(1, Math.abs(e));
      maxAbsolute = Math.max(maxAbsolute, abs);
      maxRelative = Math.max(maxRelative, rel);
      assert.ok(
        Number.isFinite(a) && abs <= 5e-11 * Math.max(1, Math.abs(e)),
        label + ": body " + i + " " + field +
          " differs; Wasm=" + a + ", JavaScript=" + e + ", abs=" + abs
      );
    }
  }
  return {maxAbsolute,maxRelative};
}

(async function main() {
  const Module = await createGravityWasm();
  const bridge = createGravityWasmBridge(Module);
  try {
    const common = {
      G:1,
      speedOfLight:1000,
      softening:0,
      timeStep:0.0004,
      substeps:4
    };

    for (const zonalHarmonics of [false,true]) {
      const configuration = {...common,zonalHarmonics};
      const javascriptBodies = makeBodies();
      const wasmBodies = cloneBodies(javascriptBodies);

      advanceJavaScript(javascriptBodies, configuration);
      advanceWebAssembly(bridge, wasmBodies, configuration);
      const comparison = compareBodies(
        wasmBodies, javascriptBodies,
        zonalHarmonics ? "EIH + J2/J4/J6" : "EIH point-mass"
      );

      console.log(
        (zonalHarmonics ? "EIH + J2/J4/J6" : "EIH point-mass") +
        " bridge agrees with production JavaScript RK4; max absolute delta " +
        comparison.maxAbsolute.toExponential(3)
      );
      assert.ok(bridge.getCapacity() >= javascriptBodies.length,
        "bridge should retain reusable WebAssembly buffers");
    }

    const newtonianConfiguration = {
      G:1,
      softening:0,
      timeStep:0.0004,
      substeps:64
    };
    for (const zonalHarmonics of [false,true]) {
      const configuration = {...newtonianConfiguration,zonalHarmonics};
      const javascriptBodies = makeBodies();
      const wasmBodies = cloneBodies(javascriptBodies);
      advanceNewtonianJavaScript(javascriptBodies, configuration);
      advanceNewtonianWebAssembly(bridge, wasmBodies, configuration);
      const comparison = compareBodies(
        wasmBodies, javascriptBodies,
        zonalHarmonics ? "Newtonian + J2/J4/J6" : "Newtonian point-mass"
      );
      console.log(
        (zonalHarmonics ? "Newtonian + J2/J4/J6" : "Newtonian point-mass") +
        " bridge agrees with production JavaScript KDK; max absolute delta " +
        comparison.maxAbsolute.toExponential(3)
      );
    }

    /* Newtonian contact-radius regularization is pair-specific and must match
       exactly between the JavaScript reference and both WebAssembly builds. */
    for (const zonalHarmonics of [false,true]) {
      const configuration = {
        G:1,softening:0,timeStep:0.0004,substeps:64,zonalHarmonics,
        softenAtContact:true,massRadiusScale:0
      };
      const javascriptBodies = makeBodies();
      javascriptBodies.forEach(body => { body.solidRadius = 0.3; });
      const wasmBodies = cloneBodies(javascriptBodies);
      configuration.collisionRadii = javascriptBodies.map(body => body.solidRadius);
      advanceNewtonianJavaScript(javascriptBodies,configuration);
      advanceNewtonianWebAssembly(bridge,wasmBodies,configuration);
      const comparison = compareBodies(
        wasmBodies,javascriptBodies,
        zonalHarmonics ? "Newtonian contact softening + J2/J4/J6" : "Newtonian contact softening"
      );
      console.log(
        (zonalHarmonics ? "Newtonian contact softening + J2/J4/J6" : "Newtonian contact softening") +
        " bridge agrees with JavaScript KDK; max absolute delta " +
        comparison.maxAbsolute.toExponential(3)
      );
    }

    /* EIH KDK: compare the implicit final kick using the fixed production
       configuration of exactly two Picard iterations. */
    for (const fixedPointIterations of [2]) {
      for (const zonalHarmonics of [false,true]) {
        const configuration = {
          G:1,
          speedOfLight:1000,
          softening:0,
          timeStep:0.0004,
          substeps:64,
          fixedPointIterations,
          zonalHarmonics
        };
        const javascriptBodies = makeBodies();
        const wasmBodies = cloneBodies(javascriptBodies);
        advanceEihKdkJavaScript(javascriptBodies,configuration);
        advanceEihKdkWebAssembly(bridge,wasmBodies,configuration);
        const comparison = compareBodies(
          wasmBodies,javascriptBodies,
          "EIH KDK "+fixedPointIterations+" Picard iterations"+
            (zonalHarmonics ? " + J2/J4/J6" : " point mass")
        );
        console.log(
          "EIH KDK "+fixedPointIterations+" iterations "+
          (zonalHarmonics ? "+ J2/J4/J6" : "point mass")+
          " agrees with JavaScript orchestration; max absolute delta "+
          comparison.maxAbsolute.toExponential(3)
        );
      }
    }

    assert.throws(() => bridge.advanceEihKdkSubstep({
      bodies:makeBodies(),timeStep:0.001,G:1,speedOfLight:1000,
      softening:0,zonalHarmonics:true,fixedPointIterations:4
    }), /exactly 2/i);

    assert.throws(() => bridge.advanceEihSubstep({
      bodies:makeBodies(),timeStep:0.001,G:1,speedOfLight:1000,
      softening:0.1,zonalHarmonics:true
    }), /zero softening/i);

    console.log("WebAssembly bridge integration tests passed.");
    console.log("  - reference is the existing production JavaScript EIH engine");
    console.log("  - 4 complete RK4 substeps, same state and coefficients");
    console.log("  - EIH point-mass and EIH + J2/J4/J6 paths");
    console.log("  - Newtonian point-mass and Newtonian + J2/J4/J6 paths");
    console.log("  - production JavaScript leapfrog KDK reference (64 substeps)");
    console.log("  - EIH implicit KDK with exactly 2 Picard iterations");
    console.log("  - EIH KDK point-mass and J2/J4/J6 paths");
    console.log("  - reusable linear-memory buffers");
    console.log("  - zero-softening validation");
  } finally {
    bridge.dispose();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
