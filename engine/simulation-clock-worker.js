/* Dedicated simulation scheduler.
   This Worker supplies elapsed-time ticks only; physics remains in physics-worker.js. */
"use strict";

var TICK_INTERVAL_MS = 50;
var timer = null;
var running = false;
var pendingTick = false;
var generation = 0;

function sendTick() {
  if (!running || pendingTick) return;
  pendingTick = true;
  self.postMessage({
    type: "tick",
    generation: generation,
    now: performance.now()
  });
}

function start(nextGeneration) {
  if (Number.isInteger(nextGeneration)) generation = nextGeneration;
  if (running) {
    /* A preset reload can restart the clock without creating a second timer. */
    pendingTick = false;
    sendTick();
    return;
  }
  running = true;
  pendingTick = false;
  sendTick();
  timer = setInterval(sendTick, TICK_INTERVAL_MS);
}

function stop(nextGeneration) {
  if (Number.isInteger(nextGeneration)) generation = nextGeneration;
  running = false;
  pendingTick = false;
  if (timer !== null) {
    clearInterval(timer);
    timer = null;
  }
}

self.onmessage = function (event) {
  var message = event.data || {};
  if (message.type === "start") {
    start(message.generation);
    return;
  }
  if (message.type === "stop") {
    stop(message.generation);
    return;
  }
  if (message.type === "ack" && message.generation === generation) {
    pendingTick = false;
  }
};
