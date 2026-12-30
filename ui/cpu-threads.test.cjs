// Verify Automatic and manual CPU-thread selection without a browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "cpu-threads.js"), "utf8");

function makeEnvironment(cores, isolated = true) {
  const window = { crossOriginIsolated: isolated };
  const select = {
    options: [],
    add(option) { this.options.push(option); },
    disabled: false,
    value: "auto",
    onchange: null
  };
  const host = { appendChild() {} };
  const label = { appendChild() {} };
  const speed = {};
  const storage = {
    reads: 0,
    writes: 0,
    getItem() { this.reads++; return null; },
    setItem() { this.writes++; }
  };
  const context = {
    window,
    navigator: { hardwareConcurrency: cores },
    document: {
      currentScript: null,
      baseURI: "https://example.test/",
      getElementById(id) {
        if (id === "speed") return speed;
        if (id === "cpuThreadsHost") return host;
        return null;
      },
      createElement(tag) {
        if (tag === "select") return select;
        if (tag === "label") return label;
        throw new Error("Unexpected element: " + tag);
      }
    },
    Option: function (label, value) { return { label, value }; },
    location: { protocol: "file:" },
    localStorage: storage,
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} },
    URL
  };
  vm.runInNewContext(source, context, { filename: "cpu-threads.js" });
  return { cpu: window.GravityCpu, storage, select };
}

function makeCpu(cores, isolated = true) {
  return makeEnvironment(cores, isolated).cpu;
}

assert.equal(makeCpu(8).threads("newtonian", 1), 1,
  "One body can use only one thread.");
assert.equal(makeCpu(8).threads("newtonian", 2), 1,
  "Automatic mode must keep systems of up to 32 bodies on one thread.");
assert.equal(makeCpu(4).threads("newtonian", 4), 1,
  "Automatic mode must keep four-body systems serial.");
assert.equal(makeCpu(4).threads("newtonian", 3), 1,
  "Automatic mode must keep three-body systems serial.");
assert.equal(makeCpu(4).threads("newtonian", 31), 1,
  "Automatic mode must use one thread at 31 bodies.");
assert.equal(makeCpu(4).threads("newtonian", 32), 1,
  "Automatic mode must use one thread at 32 bodies.");
assert.equal(makeCpu(4).threads("newtonian", 33), 1,
  "Automatic mode must keep 33-body systems serial on a four-processor machine.");
assert.equal(makeCpu(64).threads("newtonian", 33), 1,
  "A 64-processor machine must keep 33-body systems serial.");
assert.equal(makeCpu(64).threads("newtonian", 64), 1,
  "Automatic mode must keep systems below 128 bodies serial.");
assert.equal(makeCpu(64).threads("newtonian", 127), 1,
  "Automatic mode must remain serial through 127 bodies.");
assert.equal(makeCpu(64).threads("newtonian", 128), 2,
  "Automatic mode should activate a second thread at 128 bodies.");
assert.equal(makeCpu(64).threads("newtonian", 200), 3,
  "Automatic mode should target at least 64 bodies per thread.");
assert.equal(makeCpu(4).threads("newtonian", 200), 3,
  "Automatic mode must still cap active threads by available processors.");
assert.equal(makeCpu(8).threads("eih1pn", 32), 1,
  "The 32-body cutoff must also apply to EIH in Automatic mode.");
assert.equal(makeCpu(8).threads("eih1pn", 33), 1,
  "Automatic mode must keep 33-body EIH systems serial on an eight-processor machine.");
assert.equal(makeCpu(4).threads("eih1pn", 128), 2,
  "A four-processor machine should use two Automatic threads at 128 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 200), 3,
  "A four-processor machine should use three Automatic threads at 200 bodies.");
assert.equal(makeCpu(8).threads("newtonian", 256), 4,
  "Automatic selection must scale with body work and reported processors.");
assert.equal(makeCpu(1).threads("eih1pn", 33), 1,
  "Automatic selection must never return fewer than one thread.");
assert.equal(makeCpu(128).threads("eih1pn", 4096), 64,
  "Automatic mode must cap at 64 total threads.");
assert.equal(makeCpu(4, false).threads("eih1pn", 256), 1,
  "Non-isolated pages must safely fall back to one thread.");

const manual = makeEnvironment(4);
manual.select.value = "64";
manual.select.onchange();
assert.equal(manual.cpu.choice(), "64", "A manual choice must be applied immediately.");
assert.equal(manual.cpu.threads("eih1pn", 4), 3,
  "A manual choice must leave one reported logical processor available for the browser.");
assert.equal(manual.cpu.threads("eih1pn", 200), 3,
  "A four-processor machine must cap manual physics requests at three total threads.");

const manualHighCoreCount = makeEnvironment(64);
manualHighCoreCount.select.value = "64";
manualHighCoreCount.select.onchange();
assert.equal(manualHighCoreCount.cpu.threads("eih1pn", 4096), 63,
  "A 64-processor machine must reserve one logical processor and cap manual physics at 63 threads.");

const automatic = makeEnvironment(4);
assert.equal(automatic.cpu.choice(), "auto",
  "Every page load must start in Automatic.");
assert.equal(automatic.cpu.threads("newtonian", 4), 1,
  "Automatic must keep four-body systems serial through the 32-body cutoff.");
assert.equal(automatic.storage.reads, 0,
  "The selector must not read a previously stored manual thread choice.");
assert.equal(automatic.storage.writes, 0,
  "Thread choices must remain session-only and must not be persisted.");
assert(!source.includes("localStorage.setItem"),
  "The CPU selector must not persist manual choices.");
assert(source.includes("Math.floor(bodyCount / 64)"),
  "Automatic mode must target at least 64 bodies per thread.");

console.log("CPU thread selector: Automatic one thread below 128 bodies, parallel from 128 at 64 bodies per thread, body-count cap, manual 1-64 request with core cap, reload reset, and isolation fallback passed.");
