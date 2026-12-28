/* Bounded trail memory. When a trail reaches LIMIT points, every other one is dropped and new
   points are kept half as often. The path still runs from its start to the body. */
(function (root) {
  "use strict";
  var LIMIT = 7000, every = 1, count = 0, live = false;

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
    /* c is the barycentre. The newest point follows the body until it is due to be kept. */
    record: function (bodies, c) {
      var longest = 0;
      bodies.forEach(function (b) {
        if (!b.tr) b.tr = [];
        var p = [b.x, b.y, b.z, c.x, c.y, c.z];
        if (live && b.tr.length) b.tr[b.tr.length - 1] = p; else b.tr.push(p);
        longest = Math.max(longest, b.tr.length);
      });
      live = ++count < every;
      if (live) return;
      count = 0;
      if (longest > LIMIT) { bodies.forEach(halve); every *= 2; }
    }
  };
})(window);