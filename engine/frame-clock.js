/* How many physics steps a frame owes: "speed" steps per 1/60 s, whatever the screen's refresh rate. */
(function (root) {
  "use strict";
  var last = null, owed = 0;
  root.GravityFrameClock = {
    steps: function (now, speed, running) {
      var elapsed = last === null ? 0 : now - last;
      last = now;
      if (!running) { owed = 0; return 0; }
      owed += Math.min(Math.max(elapsed, 0), 50) * 0.06 * speed; /* cap: no jump after a stall or hidden tab */
      var n = Math.max(0, Math.floor(owed + 0.1)); /* slack absorbs timer jitter at 60 Hz */
      owed -= n;
      /* Never more than "speed" steps in one frame: a slow computer slows the simulation instead of
         catching up, which made frames longer still and the bodies jump. */
      var most = Math.ceil(speed);
      if (n > most) { n = most; owed = 0; }
      return n;
    }
  };
})(window);