/* Full N-body Einstein-Infeld-Hoffmann point-mass equations through 1PN.
   Harmonic barycentric coordinates. This is a weak-field, slow-motion approximation,
   not an exact solution of General Relativity. */
(function (root) {
  "use strict";
  var models = root.GravityPhysicsModels || (root.GravityPhysicsModels = Object.create(null));
  var newtonian = models.newtonian;
  if (!newtonian) throw new Error("EIH 1PN requires the Newtonian model utilities.");

  var sx = new Float64Array(0), sy = new Float64Array(0), sz = new Float64Array(0);
  var cx = new Float64Array(0), cy = new Float64Array(0), cz = new Float64Array(0);
  var nx = new Float64Array(0), ny = new Float64Array(0), nz = new Float64Array(0);
  var potential = new Float64Array(0);

  function ensure(n) {
    if (sx.length === n) return;
    sx = new Float64Array(n); sy = new Float64Array(n); sz = new Float64Array(n);
    cx = new Float64Array(n); cy = new Float64Array(n); cz = new Float64Array(n);
    nx = new Float64Array(n); ny = new Float64Array(n); nz = new Float64Array(n);
    potential = new Float64Array(n);
  }
  function add(sum, correction, i, value) {
    var adjusted = value - correction[i];
    var next = sum[i] + adjusted;
    correction[i] = (next - sum[i]) - adjusted;
    sum[i] = next;
  }
  function speedOfLight(q) {
    var settings = q.settings || {}, units = q.units || {};
    if (Number.isFinite(settings.speedOfLight) && settings.speedOfLight > 0) return settings.speedOfLight;
    if (Number.isFinite(units.metersPerLengthUnit) && units.metersPerLengthUnit > 0 &&
        Number.isFinite(units.secondsPerTimeUnit) && units.secondsPerTimeUnit > 0) {
      return 299792458 * units.secondsPerTimeUnit / units.metersPerLengthUnit;
    }
    /* Dimensionless presets have no physical calibration; this is a teaching fallback. */
    return 1000;
  }

  models.eih1pn = {
    integrator: "rungeKutta4",
    centerOfMass: function (bodies) { return newtonian.centerOfMass(bodies); },
    removeBulkVelocity: function (bodies) { return newtonian.removeBulkVelocity(bodies); },
    createCircularOrbit: function (q) { return newtonian.createCircularOrbit(q); },
    speedOfLightFor: speedOfLight,

    computeAccelerations: function (q) {
      var bodies = q.bodies, n = bodies.length, G = q.G, c = speedOfLight(q);
      var invC2, i, j, k, A, B, dx, dy, dz, r2, r, f, factor, scalar, velProj, accFactor;
      var vA2, vB2, vAvB, nABvB, potentialA, potentialB, aBdotR;
      var nBAx, nBAy, nBAz, nABx, nABy, nABz;

      if (!Number.isFinite(G) || G < 0) throw new Error("EIH 1PN requires a finite, non-negative gravitational constant.");
      if (!Number.isFinite(c) || c <= 0) throw new Error("EIH 1PN requires a finite, positive speed of light.");
      ensure(n);
      sx.fill(0); sy.fill(0); sz.fill(0);
      cx.fill(0); cy.fill(0); cz.fill(0);
      nx.fill(0); ny.fill(0); nz.fill(0);
      potential.fill(0);

      /* Newtonian acceleration is the leading term and enters the EIH a_B term. */
      for (i = 0; i < n; i++) {
        A = bodies[i];
        if (!Number.isFinite(A.m) || A.m < 0 ||
            !Number.isFinite(A.x) || !Number.isFinite(A.y) || !Number.isFinite(A.z) ||
            !Number.isFinite(A.vx) || !Number.isFinite(A.vy) || !Number.isFinite(A.vz)) {
          throw new Error("EIH 1PN received a body with invalid mass, position or velocity.");
        }
        for (j = i + 1; j < n; j++) {
          B = bodies[j];
          dx = B.x - A.x; dy = B.y - A.y; dz = B.z - A.z;
          r2 = dx * dx + dy * dy + dz * dz;
          if (r2 === 0) continue;
          f = G / (r2 * Math.sqrt(r2));
          add(sx, cx, i, B.m * f * dx);
          add(sy, cy, i, B.m * f * dy);
          add(sz, cz, i, B.m * f * dz);
          add(sx, cx, j, -A.m * f * dx);
          add(sy, cy, j, -A.m * f * dy);
          add(sz, cz, j, -A.m * f * dz);
        }
      }
      for (i = 0; i < n; i++) { nx[i] = sx[i]; ny[i] = sy[i]; nz[i] = sz[i]; }

      /* U_A = sum(C != A) G m_C / r_AC. */
      for (i = 0; i < n; i++) {
        A = bodies[i];
        for (k = 0; k < n; k++) {
          if (k === i || bodies[k].m === 0) continue;
          dx = bodies[k].x - A.x; dy = bodies[k].y - A.y; dz = bodies[k].z - A.z;
          r2 = dx * dx + dy * dy + dz * dz;
          if (r2 === 0) continue;
          potential[i] += G * bodies[k].m / Math.sqrt(r2);
        }
      }

      invC2 = 1 / (c * c);
      /* Ordered pairs are required because EIH terms depend on each body's velocity and potential. */
      for (i = 0; i < n; i++) {
        A = bodies[i];
        vA2 = A.vx * A.vx + A.vy * A.vy + A.vz * A.vz;
        for (j = 0; j < n; j++) {
          if (j === i) continue;
          B = bodies[j];
          if (B.m === 0) continue;
          dx = B.x - A.x; dy = B.y - A.y; dz = B.z - A.z;
          r2 = dx * dx + dy * dy + dz * dz;
          if (r2 === 0) continue;
          r = Math.sqrt(r2);
          nBAx = dx / r; nBAy = dy / r; nBAz = dz / r;
          nABx = -nBAx; nABy = -nBAy; nABz = -nBAz;
          vB2 = B.vx * B.vx + B.vy * B.vy + B.vz * B.vz;
          vAvB = A.vx * B.vx + A.vy * B.vy + A.vz * B.vz;
          nABvB = nABx * B.vx + nABy * B.vy + nABz * B.vz;
          potentialA = potential[i]; potentialB = potential[j];
          aBdotR = dx * nx[j] + dy * ny[j] + dz * nz[j];
          scalar = vA2 + 2 * vB2 - 4 * vAvB - 1.5 * nABvB * nABvB
            - 4 * potentialA - potentialB + 0.5 * aBdotR;
          velProj = nABx * (4 * A.vx - 3 * B.vx)
            + nABy * (4 * A.vy - 3 * B.vy) + nABz * (4 * A.vz - 3 * B.vz);
          factor = G * B.m * invC2 / r2;
          accFactor = 3.5 * G * B.m * invC2 / r;
          add(sx, cx, i, factor * scalar * nBAx + factor * velProj * (A.vx - B.vx) + accFactor * nx[j]);
          add(sy, cy, i, factor * scalar * nBAy + factor * velProj * (A.vy - B.vy) + accFactor * ny[j]);
          add(sz, cz, i, factor * scalar * nBAz + factor * velProj * (A.vz - B.vz) + accFactor * nz[j]);
        }
      }
      for (i = 0; i < n; i++) {
        bodies[i].ax = sx[i]; bodies[i].ay = sy[i]; bodies[i].az = sz[i];
      }

      /*
       * Hybrid validation mode: add the same Newtonian-order planetary
       * J2/J4/J6 acceleration used by the Newtonian engine to the EIH 1PN
       * point-mass acceleration. The EIH point-mass equations remain unchanged.
       * This does not yet include the post-Newtonian coupling terms of an
       * extended multipole source; that limitation is recorded in the report.
       */
      if (q.settings && q.settings.zonalHarmonics === true) {
        newtonian.addZonalAccelerations({
          bodies:bodies,
          G:G,
          softening:q.softening,
          settings:q.settings
        });
      }
    }
  };
})(window);
