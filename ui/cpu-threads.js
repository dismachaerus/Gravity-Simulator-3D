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
    /* The caller counts as one thread; reserve browser capacity and follow measured workload crossovers. */
    threads: function (model, bodies, zonalHarmonics) {
      if (!root.crossOriginIsolated) return 1;
      var bodyCount = Math.max(1, Math.floor(Number(bodies) || 1));
      var cpuLimit = this.maxPhysicsThreads();
      var automatic = choice === "auto";
      var wanted;
      if (automatic) {
        var eih = model === "eih1pn";
        var zonal = zonalHarmonics === true;
        if (!zonal) {
          if (!eih) {
            /* Point-mass Newtonian starts benefiting near 48 bodies; two threads were the best measured choice through 200. */
            wanted = bodyCount < 48 ? 1 : 2;
          } else if (bodyCount < 96) {
            wanted = 1;
          } else if (bodyCount < 127) {
            wanted = 3;
          } else if (bodyCount < 129) {
            wanted = cpuLimit >= 4 ? 4 : 2;
          } else if (bodyCount < 160) {
            wanted = 3;
          } else {
            wanted = cpuLimit >= 4 ? 4 : 2;
          }
        } else if (!eih) {
          /* Zonal Newtonian benefits later; 2-3 threads through 159, then 4 when the CPU budget allows it. */
          if (bodyCount < 127) wanted = 1;
          else if (bodyCount < 160) wanted = 3;
          else wanted = cpuLimit >= 4 ? 4 : 2;
        } else {
          /* Zonal EIH's useful crossover is later than point-mass EIH. */
          if (bodyCount < 96) wanted = 1;
          else if (bodyCount < 128) wanted = cpuLimit >= 4 ? 4 : 2;
          else if (bodyCount < 160) wanted = 3;
          else wanted = cpuLimit >= 4 ? 4 : 2;
        }
        /* Beyond the measured 200-body range, resume scaling with quadratic pair work. */
        if (bodyCount >= 256) wanted = Math.max(wanted, Math.floor(bodyCount / 64));
      } else {
        wanted = Math.max(1, Math.min(cpuLimit, parseInt(choice, 10) || 1));
      }
      return Math.min(bodyCount, cpuLimit, Math.max(1, wanted));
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
