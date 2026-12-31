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
  "Automatic mode must keep two-body systems serial.");
assert.equal(makeCpu(4).threads("newtonian", 4), 1,
  "Automatic mode must keep four-body systems serial.");
assert.equal(makeCpu(4).threads("newtonian", 33), 1,
  "Automatic mode must keep 33-body systems serial.");
assert.equal(makeCpu(64).threads("newtonian", 33), 1,
  "A 64-processor machine must keep 33-body systems serial.");

/* Point-mass measurements: Newtonian starts earlier; EIH has a later crossover. */
assert.equal(makeCpu(4).threads("newtonian", 54, false), 2,
  "Point-mass Newtonian should use two threads from its measured 54-body crossover.");
assert.equal(makeCpu(4).threads("newtonian", 64, false), 2,
  "Point-mass Newtonian should use two threads at 64 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 64, false), 1,
  "Point-mass EIH should stay serial at 64 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 96, false), 3,
  "Point-mass EIH should use three threads at 96 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 127, false), 2,
  "Point-mass EIH should prefer two threads at 127-128 bodies on a four-processor device.");
assert.equal(makeCpu(4).threads("eih1pn", 129, false), 3,
  "Point-mass EIH should use three threads at 129-159 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 200, false), 2,
  "Point-mass EIH should use two threads at 160-200 bodies on a four-processor device.");

/* Zonal workloads were slower in parallel until the larger-body crossover. */
assert.equal(makeCpu(4).threads("newtonian", 64, true), 1,
  "Zonal Newtonian should stay serial below 127 bodies.");
assert.equal(makeCpu(4).threads("newtonian", 127, true), 3,
  "Zonal Newtonian should use three threads from 127 to 159 bodies.");
assert.equal(makeCpu(4).threads("newtonian", 160, true), 2,
  "Zonal Newtonian should use two threads at 160-200 bodies when limited to three.");
assert.equal(makeCpu(4).threads("eih1pn", 64, true), 1,
  "Zonal EIH should stay serial below 96 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 96, true), 2,
  "Zonal EIH should use two threads at 96-127 bodies on a four-processor device.");
assert.equal(makeCpu(4).threads("eih1pn", 128, true), 3,
  "Zonal EIH should use three threads at 128-159 bodies.");
assert.equal(makeCpu(4).threads("eih1pn", 160, true), 2,
  "Zonal EIH should use two threads at 160-200 bodies on a four-processor device.");

/* Machines with a larger CPU budget may use the measured four-thread optimum. */
assert.equal(makeCpu(8).threads("eih1pn", 128, false), 4,
  "A larger CPU budget should allow four point-mass EIH threads at 128 bodies.");
assert.equal(makeCpu(8).threads("newtonian", 160, true), 4,
  "A larger CPU budget should allow four zonal Newtonian threads at 160 bodies.");
assert.equal(makeCpu(8).threads("eih1pn", 160, true), 4,
  "A larger CPU budget should allow four zonal EIH threads at 160 bodies.");
assert.equal(makeCpu(8).threads("newtonian", 200, false), 2,
  "Point-mass Newtonian should prefer two threads at 200 bodies.");
assert.equal(makeCpu(8).threads("newtonian", 256, false), 4,
  "Automatic mode should resume body-work scaling beyond the measured range.");
assert.equal(makeCpu(128).threads("eih1pn", 4096), 64,
  "Automatic mode must scale beyond the measured 200-body range and cap at 64 total threads.");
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

console.log("CPU thread selector: measured model/zonal Automatic profiles, body-count and CPU caps, manual 1-64 request, reload reset, and isolation fallback passed.");
