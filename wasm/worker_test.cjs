// Runs physics-worker.js in a Node thread and compares it with the bridge on this thread.
const { Worker } = require("worker_threads"), path = require("path"), assert = require("assert");
const shim = `const {parentPort}=require("worker_threads"),fs=require("fs"),vm=require("vm"),path=require("path");
const dir=${JSON.stringify(__dirname)};global.self={postMessage:(m,t)=>parentPort.postMessage(m,t)};
global.importScripts=(...f)=>f.forEach(x=>{const p=path.join(dir,x);global.module=undefined;global.exports=undefined;global.__dirname=path.dirname(p);global.__filename=p;global.require=require;vm.runInThisContext(fs.readFileSync(p,"utf8"),{filename:p})});
vm.runInThisContext(fs.readFileSync(path.join(dir,"physics-worker.js"),"utf8"));parentPort.on("message",d=>self.onmessage({data:d}));`;
const make = () => Array.from({ length: 64 }, (_, i) => ({ m: i ? 1 : 1e6, x: i * 100, y: 0, z: i % 3, vx: 0, vy: i ? Math.sqrt(1e4 / i) : 0, vz: 0 }));
(async () => {
  const factory = require("./dist/gravity-core.js"), createBridge = require("./bridge.js");
  const bridge = createBridge(await factory());
  for (const model of ["newtonian", "eih1pn"]) {
    const options = { model, timeStep: 0.01, substeps: 8, fixedPointIterations: 2, G: 1, softening: 0, speedOfLight: 1e5, zonalHarmonics: false };
    const bodies = make(), call = Object.assign({}, options, { bodies, timeStep: 0.01 / 8 });
    const advance = model === "eih1pn" ? bridge.advanceEihKdkSubstep : bridge.advanceNewtonianSubstep;
    for (let k = 0; k < 160; k++) { call.accelerationIsValid = k > 0; advance.call(bridge, call); }
    const worker = new Worker(shim, { eval: true });
    let ticks = 0; const timer = setInterval(() => ticks++, 1);
    const reply = await new Promise((res, rej) => { worker.on("message", res); worker.on("error", rej); worker.postMessage({ id: 1, steps: 20, options, folder: "dist", bodies: make() }); });
    clearInterval(timer); await worker.terminate();
    assert.ifError(reply.error);
    const last = reply.states.subarray(19 * 64 * 9);
    bodies.forEach((b, i) => assert.strictEqual(last[i * 9], b.x));
    assert.strictEqual(reply.states.length, 20 * 64 * 9);
    console.log(model + ": worker matches the direct C++ calls; main thread timer ran " + ticks + " times meanwhile");
  }
})().catch(e => { console.error(e.message); process.exit(1); });
