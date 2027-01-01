// Run the production Worker in a Node thread and compare its final state with direct C++ calls.
const { Worker } = require("worker_threads"), path = require("path"), assert = require("assert");
const shim = `const {parentPort}=require("worker_threads"),fs=require("fs"),vm=require("vm"),path=require("path");
const dir=${JSON.stringify(__dirname)};global.self=global;global.self.postMessage=(m,t)=>parentPort.postMessage(m,t);
global.importScripts=(...f)=>f.forEach(x=>{const p=path.join(dir,x);global.module=undefined;global.exports=undefined;global.__dirname=path.dirname(p);global.__filename=p;global.require=require;vm.runInThisContext(fs.readFileSync(p,"utf8"),{filename:p})});
vm.runInThisContext(fs.readFileSync(path.join(dir,"physics-worker.js"),"utf8"));parentPort.on("message",d=>self.onmessage({data:d}));`;
const make = () => Array.from({ length: 64 }, (_, i) => ({ id:i+1, m: i ? 1 : 1e6, x: i * 100, y: 0, z: i % 3, vx: 0, vy: i ? Math.sqrt(1e4 / i) : 0, vz: 0, ax:0, ay:0, az:0 }));
function runWorker(worker, message) {
  return new Promise((resolve, reject) => {
    const progress = [];
    const onMessage = value => {
      if (value && value.type === "progress") { progress.push(value); return; }
      cleanup();
      value.progressMessages = progress;
      resolve(value);
    };
    const onError = error => { cleanup(); reject(error); };
    function cleanup() { worker.off("message", onMessage); worker.off("error", onError); }
    worker.on("message", onMessage); worker.on("error", onError); worker.postMessage(message);
  });
}
(async () => {
  const modulePath = process.env.WASM_MODULE || "./dist/gravity-core.js";
  const folder = process.env.WASM_FOLDER || "dist";
  const factory = require(modulePath), createBridge = require("./bridge.js");
  const bridge = createBridge(await factory());
  const worker = new Worker(shim, { eval: true });
  let ticks = 0; const timer = setInterval(() => ticks++, 1);
  try {
    for (const model of ["newtonian", "eih1pn"]) {
      const options = { model, timeStep: 0.01, substeps: 8, fixedPointIterations: 2, G: 1, softening: 0,
        speedOfLight: 1e5, zonalHarmonics: false, mergeOnCollision: false, accelerationIsValid: false };
      const bodies = make(), call = Object.assign({}, options, { bodies, timeStep: 0.01 / 8 });
      const advance = model === "eih1pn" ? bridge.advanceEihKdkSubstep : bridge.advanceNewtonianSubstep;
      for (let k = 0; k < 160; k++) { call.accelerationIsValid = k > 0; advance.call(bridge, call); }
      const reply = await runWorker(worker, { id: model, steps: 20, options, folder, bodies: make() });
      assert.ifError(reply.error);
      assert.strictEqual(reply.states.length, 20, "Worker must return each outer-step state.");
      assert.strictEqual(reply.progressMessages.filter(item => item.stage === "ready").length, 1,
        "Worker must announce readiness once after the Wasm bridge is initialized.");
      const completedProgress = reply.progressMessages.filter(item =>
        Number.isInteger(item.completedSteps) && item.completedSteps >= 1);
      assert(completedProgress.length >= 20 &&
        completedProgress.some(item => item.completedSteps === 20),
        "Worker must report every completed outer step, while allowing throttled substep heartbeats.");
      assert(reply.progressMessages.every(item => item.id === model &&
        Number.isInteger(item.completedSteps) && item.completedSteps >= 0 &&
        item.completedSteps <= 20),
        "Worker progress heartbeats must identify their in-flight batch and valid step position.");
      assert(reply.packed instanceof ArrayBuffer, "Worker must transfer a packed numeric state buffer.");
      const packed = new Float64Array(reply.packed);
      const stride = 14;
      reply.states.forEach(state => {
        assert(!Object.prototype.hasOwnProperty.call(state, "selectedId"));
        assert(!Object.prototype.hasOwnProperty.call(state, "followedId"));
        assert(Array.isArray(state.merges), "Worker state must expose generic merge events.");
        assert(Number.isInteger(state.offset) && Number.isInteger(state.bodyCount));
        assert(state.offset + state.bodyCount * stride <= packed.length);
      });
      const last = reply.states[19], fields = ["x","y","z","vx","vy","vz","ax","ay","az"];
      assert.strictEqual(last.bodyCount, bodies.length);
      const fieldOffsets = {x:2,y:3,z:4,vx:5,vy:6,vz:7,ax:8,ay:9,az:10};
      bodies.forEach((body, i) => fields.forEach(field =>
        assert.strictEqual(packed[last.offset + i * stride + fieldOffsets[field]], body[field],
          model + " mismatch for body " + i + " field " + field)
      ));
      console.log(model + ": Worker matches direct C++ calls");
    }

    const collisionBodies = make();
    collisionBodies[1].x = 0.1;
    const collisionReply = await runWorker(worker, {
      id: "collision", steps: 1, folder,
      bodies: collisionBodies,
      options: { model:"newtonian", timeStep:0.01, substeps:8, fixedPointIterations:0,
        G:0, softening:0, speedOfLight:1e5, zonalHarmonics:false,
        accelerationIsValid:false, mergeOnCollision:true, massRadiusScale:1.2 }
    });
    assert.ifError(collisionReply.error);
    assert.strictEqual(collisionReply.states[0].bodyCount, 63,
      "The Worker must preserve merge-on-collision inside the KDK substeps.");
    assert(collisionReply.packed instanceof ArrayBuffer);
    const collisionPacked = new Float64Array(collisionReply.packed);
    assert.strictEqual(collisionPacked[collisionReply.states[0].offset], 1);
    assert.deepStrictEqual(collisionReply.states[0].merges, [{ removedId: 2, survivorId: 1 }],
      "The Worker must report generic merge remapping, without selection or camera state.");
    assert(!Object.prototype.hasOwnProperty.call(collisionReply.states[0], "selectedId"));
    assert(!Object.prototype.hasOwnProperty.call(collisionReply.states[0], "followedId"));
    console.log("Worker collision merge events (camera-independent protocol): passed");

    const initialOverlap = await runWorker(worker, {
      id: "initial-overlap-before-force", steps: 1, folder,
      bodies: [
        {id:101,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0},
        {id:102,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0}
      ],
      options: {model:"newtonian",timeStep:0.01,substeps:1,fixedPointIterations:0,
        G:1,softening:0,speedOfLight:1e5,zonalHarmonics:false,
        accelerationIsValid:false,mergeOnCollision:true,massRadiusScale:1.2,
        physicsSettingsRevision:7}
    });
    assert.ifError(initialOverlap.error);
    assert.strictEqual(initialOverlap.states[0].bodyCount,1,
      "The Worker must merge exact initial overlaps before its first force evaluation.");
    assert.deepStrictEqual(initialOverlap.states[0].merges,[{removedId:102,survivorId:101}],
      "An initial-overlap merge must be included in the first state's remapping events.");
    assert.strictEqual(initialOverlap.states[0].physicsSettingsRevision,7,
      "The Worker must echo the physics-settings revision used for the state.");

    const sweptCrossing = await runWorker(worker, {
      id:"swept-crossing",steps:1,folder,
      bodies:[
        {id:201,m:1,x:-10,y:0,z:0,vx:20,vy:0,vz:0,ax:0,ay:0,az:0},
        {id:202,m:1,x:10,y:0,z:0,vx:-20,vy:0,vz:0,ax:0,ay:0,az:0}
      ],
      options:{model:"newtonian",timeStep:1,substeps:1,fixedPointIterations:0,
        G:0,softening:0,speedOfLight:1e5,zonalHarmonics:false,
        accelerationIsValid:false,mergeOnCollision:true,massRadiusScale:1.2}
    });
    assert.ifError(sweptCrossing.error);
    assert.strictEqual(sweptCrossing.states[0].bodyCount,1,
      "Bodies crossing during a substep must merge by swept collision detection.");
    assert.deepStrictEqual(sweptCrossing.states[0].merges,[{removedId:202,survivorId:201}],
      "Swept collision detection must return the removed-to-survivor ID mapping.");

    const nearButSeparate = await runWorker(worker, {
      id:"near-but-separate",steps:1,folder,
      bodies:[
        {id:301,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0},
        {id:302,m:1,x:2.5,y:0,z:0,vx:0,vy:0,vz:0,ax:0,ay:0,az:0}
      ],
      options:{model:"newtonian",timeStep:0.01,substeps:1,fixedPointIterations:0,
        G:0,softening:0,speedOfLight:1e5,zonalHarmonics:false,
        accelerationIsValid:false,mergeOnCollision:true,massRadiusScale:1.2}
    });
    assert.ifError(nearButSeparate.error);
    assert.strictEqual(nearButSeparate.states[0].bodyCount,2,
      "Close but non-overlapping bodies must not be merged artificially.");
    console.log("Worker initial-overlap and swept-collision checks: passed");
  } finally {
    clearInterval(timer); await worker.terminate();
  }
  console.log("Worker event-loop timer ran " + ticks + " times during the physics tests.");
})().catch(error => { console.error(error.stack || error); process.exit(1); });
