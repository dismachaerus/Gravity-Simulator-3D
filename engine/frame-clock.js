/* Convert wall-clock time into owed fixed integration steps. Never discard accumulated steps. */
(function (root) {
  "use strict";
  var last = null, owed = 0;
  root.GravityFrameClock = {
    reset: function () {
      last = null;
      owed = 0;
    },
    steps: function (now, speed, running) {
      var elapsed = last === null ? 0 : Math.max(0, now - last);
      last = now;
      if (!running) { owed = 0; return 0; }
      var rate = Number.isFinite(speed) ? Math.max(0, speed) : 0;
      owed += elapsed * 0.06 * rate;
      var count = Math.floor(owed + 1e-9);
      owed -= count;
      return count;
    }
  };
})(window);