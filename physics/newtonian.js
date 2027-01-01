(function (root) {
  "use strict";

  var models = root.GravityPhysicsModels || (root.GravityPhysicsModels = Object.create(null));
  var sx = new Float64Array(0), sy = new Float64Array(0), sz = new Float64Array(0);
  var cx = new Float64Array(0), cy = new Float64Array(0), cz = new Float64Array(0);

  function add(sum, correction, index, value) {
    var adjusted = value - correction[index];
    var next = sum[index] + adjusted;
    correction[index] = (next - sum[index]) - adjusted;
    sum[index] = next;
  }

  /* Kahan compensated sums for Newtonian centre and total-momentum operations. */
  function totalMoments(bodies) {
    var mass = {sum:0,c:0}, x = {sum:0,c:0}, y = {sum:0,c:0}, z = {sum:0,c:0};
    var px = {sum:0,c:0}, py = {sum:0,c:0}, pz = {sum:0,c:0};

    function put(target, value) {
      var adjusted = value - target.c;
      var next = target.sum + adjusted;
      target.c = (next - target.sum) - adjusted;
      target.sum = next;
    }

    bodies.forEach(function (body) {
      put(mass, body.m);
      put(x, body.m * body.x);
      put(y, body.m * body.y);
      put(z, body.m * body.z);
      put(px, body.m * body.vx);
      put(py, body.m * body.vy);
      put(pz, body.m * body.vz);
    });

    return {
      mass:mass.sum, x:x.sum, y:y.sum, z:z.sum,
      px:px.sum, py:py.sum, pz:pz.sum
    };
  }

  function ensureCapacity(n) {
    if (sx.length === n) {
      sx.fill(0); sy.fill(0); sz.fill(0);
      cx.fill(0); cy.fill(0); cz.fill(0);
      return;
    }
    sx = new Float64Array(n); sy = new Float64Array(n); sz = new Float64Array(n);
    cx = new Float64Array(n); cy = new Float64Array(n); cz = new Float64Array(n);
  }

  function legendre(order, mu) {
    var mu2 = mu * mu;
    if (order === 2) return {
      value:0.5 * (3 * mu2 - 1),
      derivative:3 * mu
    };
    if (order === 4) return {
      value:(35 * mu2 * mu2 - 30 * mu2 + 3) / 8,
      derivative:(35 * mu * mu2 - 15 * mu) / 2
    };
    return {
      value:(231 * mu2 * mu2 * mu2 - 315 * mu2 * mu2 + 105 * mu2 - 5) / 16,
      derivative:(693 * mu * mu2 * mu2 - 630 * mu * mu2 + 105 * mu) / 8
    };
  }

  function readZonalField(body) {
    var field = body.zonalGravity;
    if (!field) return null;
    var axis = field.spinAxis;
    var axisLength;

    if (!Number.isFinite(field.referenceRadius) || field.referenceRadius <= 0 ||
        !Array.isArray(axis) || axis.length !== 3 ||
        !axis.every(Number.isFinite)) {
      throw new Error("Newtonian zonal gravity needs a positive reference radius and a finite 3D spin axis.");
    }
    axisLength = Math.hypot(axis[0], axis[1], axis[2]);
    if (!(axisLength > 0)) throw new Error("Newtonian zonal gravity needs a non-zero spin axis.");

    var coefficients = [field.J2 == null ? 0 : field.J2, field.J4 == null ? 0 : field.J4, field.J6 == null ? 0 : field.J6];
    if (!coefficients.every(Number.isFinite)) {
      throw new Error("Newtonian zonal-gravity coefficients must be finite.");
    }

    return {
      referenceRadius:field.referenceRadius,
      axis:[axis[0] / axisLength, axis[1] / axisLength, axis[2] / axisLength],
      coefficients:coefficients
    };
  }

  /*
   * Add the exterior axisymmetric zonal field of source to target.
   * The returned equal-and-opposite translational reaction is accumulated on
   * source. The spin-axis direction is fixed in the inertial coordinate frame;
   * spin angular momentum and pole precession are not integrated here.
   */
  function addZonalPair(target, source, field, G, sums, corrections, targetIndex, sourceIndex) {
    var dx = target.x - source.x;
    var dy = target.y - source.y;
    var dz = target.z - source.z;
    var r2 = dx * dx + dy * dy + dz * dz;
    var r = Math.sqrt(r2);
    var radiusRatio, mu, radialX, radialY, radialZ, sMinusMuX, sMinusMuY, sMinusMuZ;
    var correctionX = 0, correctionY = 0, correctionZ = 0;
    var orders = [2, 4, 6], i, coefficient, values, scale;

    /* The exterior multipole expansion is not used inside the reference radius. */
    if (!(r > field.referenceRadius) || r === 0) return;

    radialX = dx / r; radialY = dy / r; radialZ = dz / r;
    mu = field.axis[0] * radialX + field.axis[1] * radialY + field.axis[2] * radialZ;
    mu = Math.max(-1, Math.min(1, mu));
    sMinusMuX = field.axis[0] - mu * radialX;
    sMinusMuY = field.axis[1] - mu * radialY;
    sMinusMuZ = field.axis[2] - mu * radialZ;
    radiusRatio = field.referenceRadius / r;

    for (i = 0; i < orders.length; i++) {
      coefficient = field.coefficients[i];
      if (coefficient === 0) continue;
      values = legendre(orders[i], mu);
      scale = G * source.m / r2 * coefficient * Math.pow(radiusRatio, orders[i]);
      var radialFactor = (orders[i] + 1) * values.value;
      var angularFactor = values.derivative;
      correctionX += scale * (radialFactor * radialX - angularFactor * sMinusMuX);
      correctionY += scale * (radialFactor * radialY - angularFactor * sMinusMuY);
      correctionZ += scale * (radialFactor * radialZ - angularFactor * sMinusMuZ);
    }

    if (correctionX === 0 && correctionY === 0 && correctionZ === 0) return;

    add(sums.x, corrections.x, targetIndex, correctionX);
    add(sums.y, corrections.y, targetIndex, correctionY);
    add(sums.z, corrections.z, targetIndex, correctionZ);

    /* Preserve total linear momentum in the translational point-mass system. */
    var reaction = -target.m / source.m;
    add(sums.x, corrections.x, sourceIndex, reaction * correctionX);
    add(sums.y, corrections.y, sourceIndex, reaction * correctionY);
    add(sums.z, corrections.z, sourceIndex, reaction * correctionZ);
  }

  /*
   * Add only the planetary zonal acceleration increment to the current
   * acceleration vectors. Shared by Newtonian and EIH so J2/J4/J6 use exactly
   * the same exterior-field implementation in both engines.
   */
  function addZonalAccelerations(q) {
    var bodies = q.bodies, n = bodies.length, G = q.G;
    var settings = q.settings || {};
    var soft = q.softening == null ? 0 : q.softening;
    var fields = new Array(n), hasSources = false;
    var i, j;

    if (settings.zonalHarmonics !== true) return false;
    if (!Number.isFinite(G) || G < 0 || !Number.isFinite(soft) || soft < 0) {
      throw new Error("Planetary zonal gravity needs finite G and non-negative softening.");
    }

    for (i = 0; i < n; i++) {
      fields[i] = readZonalField(bodies[i]);
      if (fields[i]) {
        if (!(bodies[i].m > 0) || !Number.isFinite(bodies[i].m)) {
          throw new Error("A planetary zonal-gravity source must have positive finite mass.");
        }
        hasSources = true;
      }
    }
    if (!hasSources) return false;
    if (soft !== 0) {
      throw new Error("Planetary zonal gravity requires zero gravitational softening.");
    }

    ensureCapacity(n);
    for (i = 0; i < n; i++) {
      if (!fields[i]) continue;
      for (j = 0; j < n; j++) {
        if (i === j) continue;
        addZonalPair(
          bodies[j], bodies[i], fields[i], G,
          {x:sx,y:sy,z:sz}, {x:cx,y:cy,z:cz}, j, i
        );
      }
    }

    for (i = 0; i < n; i++) {
      bodies[i].ax += sx[i];
      bodies[i].ay += sy[i];
      bodies[i].az += sz[i];
    }
    return true;
  }

  models.newtonian = {
    addZonalAccelerations:addZonalAccelerations,
    centerOfMass:function (bodies) {
      var q = totalMoments(bodies), M = q.mass;
      return M ? {x:q.x / M, y:q.y / M, z:q.z / M} : {x:0, y:0, z:0};
    },

    removeBulkVelocity:function (bodies) {
      var q = totalMoments(bodies), M = q.mass;
      if (!(M > 0)) return false;
      var vx = q.px / M, vy = q.py / M, vz = q.pz / M;
      bodies.forEach(function (body) {
        body.vx -= vx; body.vy -= vy; body.vz -= vz;
      });
      return true;
    },

    createCircularOrbit:function (q) {
      if (!(q.radius > 0) || !Number.isFinite(q.radius) || !Number.isFinite(q.G)) {
        throw new Error("Invalid circular-orbit parameters.");
      }
      var v = Math.sqrt(q.G * q.center.m / q.radius);
      return q.mk(
        q.name, q.mass,
        q.center.x + q.radius * Math.cos(q.angle),
        q.center.y + q.radius * Math.sin(q.angle),
        q.center.vx - v * Math.sin(q.angle),
        q.center.vy + v * Math.cos(q.angle),
        q.hue, q.center.z, q.center.vz
      );
    },

    computeAccelerations:function (q) {
      var bodies = q.bodies, n = bodies.length, G = q.G, soft = q.softening;
      var settings = q.settings || {};
      var zonalEnabled = settings.zonalHarmonics === true;
      var i, j, a, b, dx, dy, dz, r2, d2, factor, contactRadius, contactRadius2;
      var collisionRadii = q.collisionRadii, softenAtContact = q.softenAtContact === true;
      var zonalFields = new Array(n), hasZonalSources = false;

      if (!Number.isFinite(G) || !Number.isFinite(soft) || soft < 0) {
        throw new Error("Newtonian model needs finite G and non-negative softening.");
      }
      if (softenAtContact) {
        if (!collisionRadii || collisionRadii.length !== n) {
          throw new Error("Newtonian contact softening requires one physical collision radius per body.");
        }
        for (i = 0; i < n; i++) {
          if (!Number.isFinite(collisionRadii[i]) || collisionRadii[i] < 0) {
            throw new Error("Newtonian contact radii must be finite and non-negative.");
          }
        }
      }

      if (zonalEnabled) {
        for (i = 0; i < n; i++) {
          zonalFields[i] = readZonalField(bodies[i]);
          if (zonalFields[i]) hasZonalSources = true;
        }
        if (hasZonalSources && soft !== 0) {
          throw new Error("Newtonian planetary zonal gravity requires zero gravitational softening.");
        }
      }

      ensureCapacity(n);

      /* Existing pairwise Newtonian monopole gravity; unchanged when zonal gravity is off. */
      for (i = 0; i < n; i++) {
        a = bodies[i];
        for (j = i + 1; j < n; j++) {
          b = bodies[j];
          dx = b.x - a.x; dy = b.y - a.y; dz = b.z - a.z;
          r2 = dx * dx + dy * dy + dz * dz;
          d2 = r2 + soft;
          if (softenAtContact) {
            contactRadius = collisionRadii[i] + collisionRadii[j];
            contactRadius2 = contactRadius * contactRadius;
            if (r2 < contactRadius2 && d2 < contactRadius2) d2 = contactRadius2;
          }
          if (d2 === 0) continue;
          factor = G / (d2 * Math.sqrt(d2));
          add(sx, cx, i, b.m * factor * dx);
          add(sy, cy, i, b.m * factor * dy);
          add(sz, cz, i, b.m * factor * dz);
          add(sx, cx, j, -a.m * factor * dx);
          add(sy, cy, j, -a.m * factor * dy);
          add(sz, cz, j, -a.m * factor * dz);
        }
      }

      if (zonalEnabled && hasZonalSources) {
        for (i = 0; i < n; i++) {
          if (!zonalFields[i]) continue;
          for (j = 0; j < n; j++) {
            if (i === j) continue;
            addZonalPair(
              bodies[j], bodies[i], zonalFields[i], G,
              {x:sx,y:sy,z:sz}, {x:cx,y:cy,z:cz}, j, i
            );
          }
        }
      }

      for (i = 0; i < n; i++) {
        bodies[i].ax = sx[i];
        bodies[i].ay = sy[i];
        bodies[i].az = sz[i];
      }
    }
  };
})(window);
