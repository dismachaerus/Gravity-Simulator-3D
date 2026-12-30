// Verify Automatic and manual CPU-thread selection without a browser.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "cpu-threads.js"), "utf8");

function makeEnvironment(cores, storedChoice = "auto", isolated = true) {
  const window = { crossOriginIsolated: isolated };
  const storage = {
    reads: 0,
    writes: 0,
    getItem() { this.reads++; return storedChoice; },
    setItem() { this.writes++; }
  };
  const context = {
    window,
    navigator: { hardwareConcurrency: cores },
    document: {
      currentScript: null,
      baseURI: "https://example.test/",
      getElementById: function () { return null; }
    },
    location: { protocol: "file:" },
    localStorage: storage,
    sessionStorage: { getItem: function () { return null; }, setItem: function () {} },
    URL
  };
  vm.runInNewContext(source, context, { filename: "cpu-threads.js" });
  return { cpu: window.GravityCpu, storage };
}

function makeCpu(cores, isolated = true) {
  return makeEnvironment(cores, "auto", isolated).cpu;
}

assert.equal(makeCpu(8).threads("newtonian", 31), 1, "31 bodies must stay serial in Automatic mode.");
assert.equal(makeCpu(8).threads("eih1pn", 32), 7, "8 reported processors should select 7 threads.");
assert.equal(makeCpu(8).threads("newtonian", 256), 7, "Automatic selection must scale with reported processors.");
assert.equal(makeCpu(1).threads("eih1pn", 32), 1, "Automatic selection must never return fewer than one thread.");
assert.equal(makeCpu(64).threads("newtonian", 32), 63, "Automatic mode must reserve one reported processor.");
assert.equal(makeCpu(128).threads("eih1pn", 32), 64, "Automatic mode must cap at 64 total threads.");
assert.equal(makeCpu(4, false).threads("eih1pn", 256), 1, "Non-isolated pages must safely fall back to one thread.");

const reloadedWithManual64 = makeEnvironment(8, "64");
assert.equal(reloadedWithManual64.cpu.choice(), "auto",
  "Reloading must start in Automatic even when storage contains a previous manual choice.");
assert.equal(reloadedWithManual64.cpu.threads("eih1pn", 32), 7,
  "A previously selected 64 threads must not persist across reload.");
assert.equal(reloadedWithManual64.storage.reads, 0,
  "The selector must not read a previously stored manual thread choice.");
assert.equal(reloadedWithManual64.storage.writes, 0,
  "Thread choices must remain session-only and must not be persisted.");
assert(!source.includes("localStorage.setItem"),
  "The CPU selector must not persist manual choices.");

console.log("CPU thread selector: 31/32-body cutoff, core-based Automatic mode, session-only manual 1-64, reload reset, and isolation fallback passed.");
