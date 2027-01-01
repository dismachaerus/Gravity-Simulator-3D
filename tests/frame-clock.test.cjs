"use strict";
const assert = require("node:assert/strict");
global.window = global;
require("../engine/frame-clock.js");
const clock = global.GravityFrameClock;
assert.equal(clock.steps(0,60,true),0);
assert.equal(clock.steps(1000/60,60,true),60);
assert.equal(clock.steps(2000/60,60,true),60);
assert.equal(clock.steps(2500/60,60,true),30);
assert.equal(clock.steps(5000/60,60,true),150);
assert.equal(clock.steps(5100/60,60,false),0);
assert.equal(clock.steps(5200/60,60,true),6);
// Jittered 15.8 ms frames at 1x must not be rounded up into early steps.
clock.steps(0,1,true);
let jitteredSteps=0;
for(let frame=1;frame<=100;frame++) jitteredSteps+=clock.steps(frame*15.8,1,true);
assert.equal(jitteredSteps,94);
clock.steps(1600,1,false);
// At 60x, 15.8 ms frames owe 56.88 steps each; every cumulative step is retained.
clock.steps(0,60,true);
let fastJitteredSteps=0;
for(let frame=1;frame<=100;frame++) fastJitteredSteps+=clock.steps(frame*15.8,60,true);
assert.equal(fastJitteredSteps,5688);
// Resetting on pause/preset replacement must not count time spent between runs.
clock.reset();
assert.equal(clock.steps(100000,8,true),0);
assert.equal(clock.steps(100050,8,true),24);
clock.reset();
assert.equal(clock.steps(500000,60,true),0);
assert.equal(clock.steps(500016.6667,60,true),60);
console.log("Frame clock lossless accumulation and reset tests: all checks passed");
