/* Implicit velocity-Verlet / leapfrog KDK for velocity-dependent EIH 1PN forces.
   The final half-kick is solved with exactly two Picard fixed-point iterations. */
(function (root) {
  "use strict";
  var integrators = root.GravityIntegrators || (root.GravityIntegrators = Object.create(null));
  var halfVelocities = new Float64Array(0);

  function bodiesFor(q) {
    return typeof q.getBodies === "function" ? q.getBodies() : q.bodies;
  }
  function ensureWorkspace(count) {
    var required = count * 3;
    if (halfVelocities.length !== required) halfVelocities = new Float64Array(required);
  }
  function positionsOf(bodies) {
    var previous = new Array(bodies.length);
    for (var i = 0; i < bodies.length; i++) {
      var body = bodies[i];
      previous[i] = {id:body.id,x:body.x,y:body.y,z:body.z};
    }
    return previous;
  }

  integrators.eihKDK = {
    advance: function (q) {
      var substeps = q.substeps, iterations = q.fixedPointIterations == null ? 2 : q.fixedPointIterations;
      var timeStep = q.timeStep;
      if (!Number.isInteger(substeps) || substeps < 1 ||
          !Number.isFinite(timeStep) || timeStep <= 0) {
        throw new Error("EIH KDK needs a positive integer substep count and a positive timestep.");
      }
      if (iterations !== 2) {
        throw new Error("EIH KDK uses exactly 2 final-kick fixed-point iterations.");
      }

      var dt = timeStep / substeps, half = dt * 0.5;
      for (var k = 0; k < substeps; k++) {
        if (k > 0 && q.collide && !q.collisionsEnabled) q.collide();
        var bodies = bodiesFor(q);
        if (!q.accelerationIsValid()) q.computeAccelerations();
        bodies = bodiesFor(q);
        ensureWorkspace(bodies.length);
        var previousPositions = q.collisionsEnabled && q.collide ? positionsOf(bodies) : null;

        /* Explicit first half-kick and position drift. */
        for (var i = 0; i < bodies.length; i++) {
          var body = bodies[i], offset = 3 * i;
          var vxHalf = body.vx + half * body.ax;
          var vyHalf = body.vy + half * body.ay;
          var vzHalf = body.vz + half * body.az;
          halfVelocities[offset] = vxHalf;
          halfVelocities[offset + 1] = vyHalf;
          halfVelocities[offset + 2] = vzHalf;
          body.vx = vxHalf;
          body.vy = vyHalf;
          body.vz = vzHalf;
          body.x += dt * vxHalf;
          body.y += dt * vyHalf;
          body.z += dt * vzHalf;
        }

        /* Implicit, velocity-dependent second half-kick. */
        for (var iteration = 0; iteration < iterations; iteration++) {
          q.computeAccelerations();
          bodies = bodiesFor(q);
          ensureWorkspace(bodies.length);
          for (var j = 0; j < bodies.length; j++) {
            var current = bodies[j], slot = 3 * j;
            current.vx = halfVelocities[slot] + half * current.ax;
            current.vy = halfVelocities[slot + 1] + half * current.ay;
            current.vz = halfVelocities[slot + 2] + half * current.az;
          }
        }

        /* Refresh acceleration at the accepted final position and velocity. */
        q.computeAccelerations();
        if (previousPositions) q.collide(previousPositions);
      }
    }
  };
})(window);
