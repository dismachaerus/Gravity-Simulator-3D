"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../engine/simulation-clock-worker.js"), "utf8"
);
const messages = [];
let now = 100;
let timerCallback = null;
let timerDelay = null;
let timerId = 0;
const cleared = [];

const self = { postMessage: message => messages.push(message) };
vm.runInNewContext(source, {
  self,
  performance: { now: () => now },
  setInterval(callback, delay) {
    timerCallback = callback;
    timerDelay = delay;
    return ++timerId;
  },
  clearInterval(id) { cleared.push(id); },
  Number
});

self.onmessage({ data: { type: "start", generation: 1 } });
assert.equal(messages.length, 1, "Starting must emit an immediate clock tick.");
assert.equal(messages[0].generation, 1);
assert.equal(messages[0].now, 100);
assert.equal(timerDelay, 50, "The clock Worker must use its dedicated 50 ms cadence.");
self.onmessage({ data: { type: "ack", generation: 1 } });

now = 150;
timerCallback();
assert.equal(messages.length, 2, "The next timer tick must be emitted after the interval.");
now = 200;
timerCallback();
assert.equal(messages.length, 2, "Only one unacknowledged tick may be in flight.");

self.onmessage({ data: { type: "ack", generation: 1 } });
now = 250;
timerCallback();
assert.equal(messages.length, 3, "A matching acknowledgement must permit the next tick.");
assert.equal(messages[2].now, 250);

self.onmessage({ data: { type: "start", generation: 2 } });
assert.equal(messages.length, 4, "Restarting a running clock must emit a fresh-generation tick.");
assert.equal(messages[3].generation, 2);
self.onmessage({ data: { type: "ack", generation: 1 } });
now = 300;
timerCallback();
assert.equal(messages.length, 4, "An old-generation acknowledgement must be ignored.");

self.onmessage({ data: { type: "ack", generation: 2 } });
now = 350;
timerCallback();
assert.equal(messages.length, 5);
assert.equal(messages[4].generation, 2);

self.onmessage({ data: { type: "stop", generation: 3 } });
assert.deepEqual(cleared, [timerId], "Stopping must clear the interval.");
const stoppedCount = messages.length;
now = 400;
timerCallback();
assert.equal(messages.length, stoppedCount, "A stopped clock must not emit more ticks.");

self.onmessage({ data: { type: "start", generation: 4 } });
assert.equal(messages.length, stoppedCount + 1, "The clock must restart after being stopped.");
assert.equal(messages.at(-1).generation, 4);

self.onmessage({ data: { type: "stop", generation: 5 } });
console.log("Dedicated background simulation clock Worker tests: all checks passed");
