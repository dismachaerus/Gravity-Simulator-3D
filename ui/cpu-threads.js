/* Shared CPU thread selector for Newtonian and EIH physics. */
(function (root) {
  "use strict";
  var reportedCores = Math.max(1, Number(navigator.hardwareConcurrency) || 1);
  var maxThreads = 64;
  /* Thread choice is intentionally session-only: every page load starts in Automatic. */
  var choice = "auto";

  var currentScriptUrl = document.currentScript && document.currentScript.src;
  var isolationWorkerUrl = currentScriptUrl
    ? new URL("../coi-sw.js", currentScriptUrl).href
    : new URL("coi-sw.js", document.baseURI).href;

  if (/^https?:$/.test(location.protocol) && navigator.serviceWorker && !root.crossOriginIsolated) {
    navigator.serviceWorker.register(isolationWorkerUrl).then(function () { return navigator.serviceWorker.ready; })
      .then(function () {
        if (!sessionStorage.getItem("coiReloaded")) {
          sessionStorage.setItem("coiReloaded", "1");
          location.reload();
        }
      }).catch(function () {});
  }

  root.GravityCpu = {
    /* Keep one reported logical processor available for the browser UI, camera and drawing.
       Browser scheduling is not core-pinned, but the physics pool cannot occupy every logical CPU. */
    maxPhysicsThreads: function () { return Math.max(1, Math.min(maxThreads, reportedCores - 1)); },
    /* The caller counts as one thread; cap the entire physics pool before it reaches every core. */
    threads: function (model, bodies) {
      if (!root.crossOriginIsolated) return 1;
      var bodyCount = Math.max(1, Math.floor(Number(bodies) || 1));
      var cpuLimit = this.maxPhysicsThreads();
      var automatic = choice === "auto";
      var wanted = automatic
        ? Math.max(1, Math.min(cpuLimit, Math.floor(bodyCount / 64)))
        : Math.max(1, Math.min(cpuLimit, parseInt(choice, 10) || 1));
      return Math.min(bodyCount, wanted);
    },
    reportedCores: function () { return reportedCores; },
    choice: function () { return choice; }
  };

  var speed = document.getElementById("speed");
  var host = document.getElementById("cpuThreadsHost");
  if (!speed || !host) return;
  var label = document.createElement("label");
  var select = document.createElement("select");
  label.textContent = "Physics threads ";
  select.id = "cpuThreads";
  ["auto", "1", "2", "4", "8", "16", "32", "64"].forEach(function (value) {
    select.add(new Option(value === "auto" ? "Automatic" : value, value));
  });
  select.value = choice;
  select.disabled = !root.crossOriginIsolated;
  select.onchange = function () {
    choice = select.value;
    /* Rebuild the Wasm Worker at a safe step boundary so its pthread pool matches the choice. */
    if (root.GravityStepper && typeof root.GravityStepper.reconfigure === "function") {
      root.GravityStepper.reconfigure();
    }
  };
  label.appendChild(select);
  host.appendChild(label);
})(window);
