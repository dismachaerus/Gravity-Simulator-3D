// Run the production Worker in a Node thread and compare its final state with direct C++ calls.
const { Worker } = require("worker_threads"), path = require("path"), assert = require("assert");
const shim = `const {parentPort}=require("worker_threads"),fs=require("fs"),vm=require("vm"),path=require("path");
const dir=${JSON.stringify(__dirname)};global.self=global;global.self.postMessage=(m,t)=>parentPort.postMessage(m,t);
global.importScripts=(...f)=>f.forEach(x=>{const p=path.join(dir,x);global.module=undefined;global.exports=undefined;global.__dirname=path.dirname(p);global.__filename=p;global.require=require;vm.runInThisContext(fs.readFileSync(p,"utf8"),{filename:p})});
vm.runInThisContext(fs.readFileSync(path.join(dir,"physics-worker.js"),"utf8"));parentPort.on("message",d=>self.onmessage({data:d}));`;
const make = () => Array.from({ length: 64 }, (_, i) => ({ id:i+1, m: i ? 1 : 1e6, x: i * 100, y: 0, z: i % 3, vx: 0, vy: i ? Math.sqrt(1e4 / i) : 0, vz: 0, ax:0, ay:0, az:0 }));
function runWorker(worker, message) {
  return new Promise((resolve, reject) => {
    const onMessage = value => { cleanup(); resolve(value); };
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
      const last = reply.states[19].bodies;
      assert.strictEqual(last.length, bodies.length);
      const fields = ["x","y","z","vx","vy","vz","ax","ay","az"];
      bodies.forEach((body, i) => fields.forEach(field =>
        assert.strictEqual(last[i][field], body[field], model + " mismatch for body " + i + " field " + field)
      ));
      console.log(model + ": Worker matches direct C++ calls");
    }

    const collisionBodies = make();
    collisionBodies[1].x = 0.1;
    const collisionReply = await runWorker(worker, {
      id: "collision", steps: 1, folder,
      bodies: collisionBodies,
      selectedId: 2, followedId: 2,
      options: { model:"newtonian", timeStep:0.01, substeps:8, fixedPointIterations:0,
        G:0, softening:0, speedOfLight:1e5, zonalHarmonics:false,
        accelerationIsValid:false, mergeOnCollision:true, massRadiusScale:1.2 }
    });
    assert.ifError(collisionReply.error);
    assert.strictEqual(collisionReply.states[0].bodies.length, 63,
      "The Worker must preserve merge-on-collision inside the KDK substeps.");
    assert.strictEqual(collisionReply.states[0].selectedId, 1,
      "Selection must follow the surviving body after an in-Worker merge.");
    assert.strictEqual(collisionReply.states[0].followedId, 1,
      "Camera follow must follow the surviving body after an in-Worker merge.");
    console.log("Worker collision and selected/followed-body handoff: passed");
  } finally {
    clearInterval(timer); await worker.terminate();
  }
  console.log("Worker event-loop timer ran " + ticks + " times during the physics tests.");
})().catch(error => { console.error(error.stack || error); process.exit(1); });
