/* Classical fourth-order Runge-Kutta for velocity-dependent accelerations.
   Used by EIH 1PN; Newtonian presets keep their original KDK integrator. */
(function (root) {
  "use strict";
  var integrators = root.GravityIntegrators || (root.GravityIntegrators = Object.create(null));
  var fields = [
    "x0","y0","z0","vx0","vy0","vz0",
    "k1x","k1y","k1z","k1vx","k1vy","k1vz",
    "k2x","k2y","k2z","k2vx","k2vy","k2vz",
    "k3x","k3y","k3z","k3vx","k3vy","k3vz",
    "k4x","k4y","k4z","k4vx","k4vy","k4vz"
  ];
  var work = Object.create(null), capacity = -1;
  function ensure(n) {
    if (capacity === n) return;
    fields.forEach(function (name) { work[name] = new Float64Array(n); });
    capacity = n;
  }
  function bodiesFor(q) {
    return typeof q.getBodies === "function" ? q.getBodies() : q.bodies;
  }
  function captureOriginal(bodies) {
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      work.x0[i] = b.x; work.y0[i] = b.y; work.z0[i] = b.z;
      work.vx0[i] = b.vx; work.vy0[i] = b.vy; work.vz0[i] = b.vz;
      work.k1x[i] = b.vx; work.k1y[i] = b.vy; work.k1z[i] = b.vz;
      work.k1vx[i] = b.ax; work.k1vy[i] = b.ay; work.k1vz[i] = b.az;
    }
  }
  function setStage(bodies, h, stage) {
    var x = work[stage + "x"], y = work[stage + "y"], z = work[stage + "z"];
    var vx = work[stage + "vx"], vy = work[stage + "vy"], vz = work[stage + "vz"];
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      b.x = work.x0[i] + h * x[i]; b.y = work.y0[i] + h * y[i]; b.z = work.z0[i] + h * z[i];
      b.vx = work.vx0[i] + h * vx[i]; b.vy = work.vy0[i] + h * vy[i]; b.vz = work.vz0[i] + h * vz[i];
    }
  }
  function captureStage(bodies, stage) {
    var x = work[stage + "x"], y = work[stage + "y"], z = work[stage + "z"];
    var vx = work[stage + "vx"], vy = work[stage + "vy"], vz = work[stage + "vz"];
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      x[i] = b.vx; y[i] = b.vy; z[i] = b.vz;
      vx[i] = b.ax; vy[i] = b.ay; vz[i] = b.az;
    }
  }
  integrators.rungeKutta4 = {
    advance: function (q) {
      var sub = q.substeps, step = q.timeStep;
      if (!Number.isInteger(sub) || sub < 1 || !Number.isFinite(step) || step <= 0) {
        throw new Error("Runge-Kutta 4 needs a positive timestep and integer substep count.");
      }
      var dt = step / sub, half = dt / 2, i, k, b, n;
      for (k = 0; k < sub; k++) {
        if (k && q.collide) q.collide();
        b = bodiesFor(q); n = b.length; ensure(n);
        if (!q.accelerationIsValid()) q.computeAccelerations();
        b = bodiesFor(q);
        if (b.length !== n) {
          n = b.length; ensure(n);
          if (!q.accelerationIsValid()) q.computeAccelerations();
          b = bodiesFor(q);
        }
        captureOriginal(b);
        setStage(b, half, "k1");
        q.computeAccelerations(); b = bodiesFor(q); captureStage(b, "k2");
        setStage(b, half, "k2");
        q.computeAccelerations(); b = bodiesFor(q); captureStage(b, "k3");
        setStage(b, dt, "k3");
        q.computeAccelerations(); b = bodiesFor(q); captureStage(b, "k4");
        for (i = 0; i < b.length; i++) {
          var body = b[i], sixth = dt / 6;
          body.x = work.x0[i] + sixth * (work.k1x[i] + 2 * work.k2x[i] + 2 * work.k3x[i] + work.k4x[i]);
          body.y = work.y0[i] + sixth * (work.k1y[i] + 2 * work.k2y[i] + 2 * work.k3y[i] + work.k4y[i]);
          body.z = work.z0[i] + sixth * (work.k1z[i] + 2 * work.k2z[i] + 2 * work.k3z[i] + work.k4z[i]);
          body.vx = work.vx0[i] + sixth * (work.k1vx[i] + 2 * work.k2vx[i] + 2 * work.k3vx[i] + work.k4vx[i]);
          body.vy = work.vy0[i] + sixth * (work.k1vy[i] + 2 * work.k2vy[i] + 2 * work.k3vy[i] + work.k4vy[i]);
          body.vz = work.vz0[i] + sixth * (work.k1vz[i] + 2 * work.k2vz[i] + 2 * work.k3vz[i] + work.k4vz[i]);
        }
        /* Keep the acceleration cache consistent with the accepted end state. */
        q.computeAccelerations();
      }
    }
  };
})(window);
