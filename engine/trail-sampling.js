/* Bounded trail memory by default, with an explicit full-resolution mode.
   Full resolution retains every new integration sample and can use unbounded memory. */
(function (root) {
  "use strict";
  var LIMIT = 7000, every = 1, count = 0, live = false, fullResolution = false;

  function halve(b) {
    var n = b.tr.length, until = 0, kept = [];
    for (var i = 0; i < n; i++) {
      if ((n - 1 - i) % 2) continue; /* counted from the newest, so all bodies keep the same moments */
      if (b.anchor && i < b.anchor.until) until++;
      kept.push(b.tr[i]);
    }
    b.tr = kept;
    if (b.anchor) b.anchor.until = until;
  }

  root.GravityTrails = {
    reset: function () { every = 1; count = 0; live = false; },
    /* Keep the newest point for good, before an edit that must not overwrite it. */
    commit: function () { count = 0; live = false; },
    setFullResolution: function (enabled, bodies) {
      fullResolution = enabled === true;
      every = 1; count = 0; live = false;
      /* Reclaim excess full-resolution history immediately, even while paused. */
      if (!fullResolution && bodies && bodies.length) {
        var longest = 0;
        bodies.forEach(function (b) { if (!b.tr) b.tr = []; longest = Math.max(longest, b.tr.length); });
        while (longest > LIMIT) {
          bodies.forEach(halve);
          longest = Math.ceil(longest / 2);
          every *= 2;
        }
      }
    },
    isFullResolution: function () { return fullResolution; },
    /* c is the barycentre. In bounded mode, the newest point follows the body
       until it is due to be kept. Full mode appends every integration sample. */
    record: function (bodies, c) {
      var longest = 0;
      bodies.forEach(function (b) {
        if (!b.tr) b.tr = [];
        var p = [b.x, b.y, b.z, c.x, c.y, c.z];
        if (fullResolution || !live || !b.tr.length) b.tr.push(p);
        else b.tr[b.tr.length - 1] = p;
        longest = Math.max(longest, b.tr.length);
      });
      if (fullResolution) return;
      live = ++count < every;
      if (live) return;
      count = 0;
      if (longest > LIMIT) { bodies.forEach(halve); every *= 2; }
    }
  };
})(window);