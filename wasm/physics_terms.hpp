// The force formulas shared by the single-thread reference and the thread team.
#pragma once

// 1PN acceleration that source s adds to target t. d = position(s) - position(t), r = |d|,
// ns = Newtonian acceleration of s. Callers add the result with their own compensation.
inline void pnTerm(double G, double mass_s, double inv_c2, double dx, double dy, double dz, double r, double r2,
                   const double* vt, const double* vs, const double* ns, double speed2_t, double speed2_s,
                   double potential_t, double potential_s, double* out) {
  const double nsv = -(dx * vs[0] + dy * vs[1] + dz * vs[2]) / r;
  const double projection = -(dx * (4.0 * vt[0] - 3.0 * vs[0]) + dy * (4.0 * vt[1] - 3.0 * vs[1]) +
                              dz * (4.0 * vt[2] - 3.0 * vs[2])) / r;
  const double aBdotR = dx * ns[0] + dy * ns[1] + dz * ns[2];
  const double scalar = speed2_t + 2.0 * speed2_s -
      4.0 * (vt[0] * vs[0] + vt[1] * vs[1] + vt[2] * vs[2]) - 1.5 * nsv * nsv -
      4.0 * potential_t - potential_s + 0.5 * aBdotR;
  const double factor = G * mass_s * inv_c2 / r2;
  const double pull = 3.5 * G * mass_s * inv_c2 / r;
  out[0] = factor * scalar * (dx / r) + factor * projection * (vt[0] - vs[0]) + pull * ns[0];
  out[1] = factor * scalar * (dy / r) + factor * projection * (vt[1] - vs[1]) + pull * ns[1];
  out[2] = factor * scalar * (dz / r) + factor * projection * (vt[2] - vs[2]) + pull * ns[2];
}

// Oblateness (J2, J4, J6) correction on a body at d = position(target) - position(source).
// axis must be a unit vector. False when there is nothing to add.
inline bool zonalCorrection(double G, double mass_s, double reference, const double* axis, const double* coefficients,
                            double dx, double dy, double dz, double* out) {
  const double r2 = dx * dx + dy * dy + dz * dz;
  if (r2 == 0.0) return false;
  const double r = std::sqrt(r2);
  if (!(r > reference)) return false;
  const double rx = dx / r, ry = dy / r, rz = dz / r;
  const double mu = std::max(-1.0, std::min(1.0, axis[0] * rx + axis[1] * ry + axis[2] * rz));
  const double tx = axis[0] - mu * rx, ty = axis[1] - mu * ry, tz = axis[2] - mu * rz;
  const double ratio = reference / r, ratio2 = ratio * ratio, ratio4 = ratio2 * ratio2;
  const double powers[3] = {ratio2, ratio4, ratio4 * ratio2};
  const int orders[3] = {2, 4, 6};
  out[0] = out[1] = out[2] = 0.0;
  for (int k = 0; k < 3; ++k) {
    if (coefficients[k] == 0.0) continue;
    const LegendreValue l = legendre(orders[k], mu);
    const double scale = G * mass_s / r2 * coefficients[k] * powers[k];
    const double radial = (orders[k] + 1.0) * l.value;
    out[0] += scale * (radial * rx - l.derivative * tx);
    out[1] += scale * (radial * ry - l.derivative * ty);
    out[2] += scale * (radial * rz - l.derivative * tz);
  }
  return !(out[0] == 0.0 && out[1] == 0.0 && out[2] == 0.0);
}
