#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <vector>
#include "thread_pool.hpp"

#ifdef GRAVITY_THREADS
static ThreadPool g_pool;
#endif

// CPU threads for the EIH 1PN pass. 1 is the reference path. Returns the count in use.
extern "C" int32_t gravity_set_threads(int32_t threads) {
#ifdef GRAVITY_THREADS
  const int wanted = threads < 1 ? 1 : (threads > 64 ? 64 : threads);
  if (wanted != g_pool.size()) g_pool.resize(wanted);
  return g_pool.size();
#else
  (void)threads;
  return 1;
#endif
}

extern "C" int32_t gravity_get_threads() {
#ifdef GRAVITY_THREADS
  return g_pool.size();
#else
  return 1;
#endif
}

extern "C" int32_t gravity_get_parallel_dispatches() {
#ifdef GRAVITY_THREADS
  return static_cast<int32_t>(g_pool.parallel_dispatch_count());
#else
  return 0;
#endif
}

namespace {
enum Status : int32_t {
  kOk = 0, kInvalidArgument = 1, kInvalidBody = 2,
  kUnsupportedSoftening = 3, kInternalError = 4
};

inline void kahan_add(double& sum, double& correction, double value) {
  const double adjusted = value - correction;
  const double next = sum + adjusted;
  correction = (next - sum) - adjusted;
  sum = next;
}

struct LegendreValue { double value; double derivative; };

inline LegendreValue legendre(int order, double mu) {
  const double mu2 = mu * mu;
  if (order == 2) return {0.5 * (3.0 * mu2 - 1.0), 3.0 * mu};
  if (order == 4) {
    return {(35.0 * mu2 * mu2 - 30.0 * mu2 + 3.0) / 8.0,
            (35.0 * mu * mu2 - 15.0 * mu) / 2.0};
  }
  return {(231.0 * mu2 * mu2 * mu2 - 315.0 * mu2 * mu2
           + 105.0 * mu2 - 5.0) / 16.0,
          (693.0 * mu * mu2 * mu2 - 630.0 * mu * mu2
           + 105.0 * mu) / 8.0};
}

inline bool finite3(const double* values, std::size_t offset) {
  return std::isfinite(values[offset]) &&
         std::isfinite(values[offset + 1]) &&
         std::isfinite(values[offset + 2]);
}

inline std::size_t pair_index(std::size_t i, std::size_t j, std::size_t n) {
  const std::size_t low = std::min(i, j);
  const std::size_t high = std::max(i, j);
  std::size_t a = low;
  std::size_t b = 2 * n - low - 1;
  if ((a & 1U) == 0U) a /= 2;
  else b /= 2;
  return a * b + (high - low - 1);
}

/* The browser calls the C ABI synchronously on one Wasm instance. Reuse
 * per-instance scratch vectors between calls to avoid allocator churn. */
struct ForceWorkspace {
  std::vector<double> ax, ay, az, cx, cy, cz;
  std::vector<double> nx, ny, nz, potential;
  std::vector<double> zx, zy, zz, zcx, zcy, zcz;
  std::vector<double> pair_dx, pair_dy, pair_dz, pair_r;
  std::vector<double> speed2;

  void reset(std::size_t n) {
    ax.assign(n, 0.0); ay.assign(n, 0.0); az.assign(n, 0.0);
    cx.assign(n, 0.0); cy.assign(n, 0.0); cz.assign(n, 0.0);
    nx.assign(n, 0.0); ny.assign(n, 0.0); nz.assign(n, 0.0);
    potential.assign(n, 0.0);
    speed2.assign(n, 0.0);
    zx.assign(n, 0.0); zy.assign(n, 0.0); zz.assign(n, 0.0);
    zcx.assign(n, 0.0); zcy.assign(n, 0.0); zcz.assign(n, 0.0);
  }

  void preparePairs(std::size_t n) {
    const std::size_t pair_count = n * (n - 1) / 2;
    pair_dx.assign(pair_count, 0.0);
    pair_dy.assign(pair_count, 0.0);
    pair_dz.assign(pair_count, 0.0);
    pair_r.assign(pair_count, 0.0);
  }
};

struct Rk4Workspace {
  std::vector<double> p0, v0, stage_p, stage_v, stage_a;
  std::vector<double> k1p, k1v, k2p, k2v, k3p, k3v, k4p, k4v;
  std::vector<double> accepted_p, accepted_v;

  void resize(std::size_t n) {
    p0.resize(n); v0.resize(n); stage_p.resize(n); stage_v.resize(n); stage_a.resize(n);
    k1p.resize(n); k1v.resize(n); k2p.resize(n); k2v.resize(n);
    k3p.resize(n); k3v.resize(n); k4p.resize(n); k4v.resize(n);
    accepted_p.resize(n); accepted_v.resize(n);
  }
};

struct KdkWorkspace {
  std::vector<double> p0, v0, a0, a1, vhalf, pnext, vguess;

  void resize(std::size_t n) {
    p0.resize(n); v0.resize(n); a0.resize(n); a1.resize(n);
    vhalf.resize(n); pnext.resize(n); vguess.resize(n);
  }
};
}  // namespace

#include "team_step.hpp"

/*
 * Flat-array C ABI. Scalar body fields use N-element arrays; positions,
 * velocities, spin axes and output accelerations use interleaved XYZ triples.
 * Every physical value is float64.
 *
 * Return status: 0 success, 1 invalid argument, 2 invalid body/source data,
 * 3 unsupported non-zero softening with zonal gravity, 4 internal failure.
 *
 * Model: EIH 1PN point-mass acceleration plus Newtonian-order exterior
 * planetary J2/J4/J6 increments. This is the application's hybrid model,
 * not complete post-Newtonian multipole theory.
 */
extern "C" int32_t gravity_eih1pn_zonal(
    int32_t body_count,
    double gravitational_constant,
    double speed_of_light,
    double softening,
    const double* masses,
    const double* positions_xyz,
    const double* velocities_xyz,
    const double* zonal_reference_radii,
    const double* zonal_j2,
    const double* zonal_j4,
    const double* zonal_j6,
    const double* spin_axes_xyz,
    double* accelerations_xyz,
    int32_t include_zonal) {
  if (body_count < 0 ||
      !std::isfinite(gravitational_constant) || gravitational_constant < 0.0 ||
      !std::isfinite(speed_of_light) || speed_of_light <= 0.0 ||
      !std::isfinite(softening) || softening < 0.0 ||
      (include_zonal != 0 && include_zonal != 1)) return kInvalidArgument;
  if (body_count == 0) return kOk;
  if (!masses || !positions_xyz || !velocities_xyz || !accelerations_xyz ||
      (include_zonal != 0 &&
       (!zonal_reference_radii || !zonal_j2 || !zonal_j4 ||
        !zonal_j6 || !spin_axes_xyz))) return kInvalidArgument;
  if (include_zonal != 0 && softening != 0.0) return kUnsupportedSoftening;

  try {
    const std::size_t n = static_cast<std::size_t>(body_count);
    if (n > 1 && n - 1 > std::numeric_limits<std::size_t>::max() / n) {
      return kInvalidArgument;
    }
    const double inv_c2 = 1.0 / (speed_of_light * speed_of_light);
    static ForceWorkspace workspace;
    workspace.reset(n);
    workspace.preparePairs(n);
    auto& ax = workspace.ax; auto& ay = workspace.ay; auto& az = workspace.az;
    auto& cx = workspace.cx; auto& cy = workspace.cy; auto& cz = workspace.cz;
    auto& nx = workspace.nx; auto& ny = workspace.ny; auto& nz = workspace.nz;
    auto& potential = workspace.potential;

    for (std::size_t i = 0; i < n; ++i) {
      if (!std::isfinite(masses[i]) || masses[i] < 0.0 ||
          !finite3(positions_xyz, 3 * i) ||
          !finite3(velocities_xyz, 3 * i)) return kInvalidBody;
    }

    /* Newtonian monopole acceleration is the leading EIH term. For systems
       with at least two bodies, independent target rows can use the configured
       thread team. Neighbours remain accumulated in ascending index order. */
#ifdef GRAVITY_THREADS
    if (g_pool.size() > 1 && n > 1) {
      g_pool.run(n, [n, gravitational_constant, masses, positions_xyz](
          std::size_t begin, std::size_t end) {
        for (std::size_t target = begin; target < end; ++target) {
          const std::size_t ot = 3 * target;
          for (std::size_t j = 0; j < n; ++j) {
            if (j == target) continue;
            const std::size_t oj = 3 * j;
            const double dx = positions_xyz[oj] - positions_xyz[ot];
            const double dy = positions_xyz[oj + 1] - positions_xyz[ot + 1];
            const double dz = positions_xyz[oj + 2] - positions_xyz[ot + 2];
            const double r2 = dx * dx + dy * dy + dz * dz;
            const std::size_t pair = j > target
                ? pair_index(target, j, n) : pair_index(j, target, n);
            if (r2 == 0.0) {
              if (j > target) {
                workspace.pair_dx[pair] = 0.0;
                workspace.pair_dy[pair] = 0.0;
                workspace.pair_dz[pair] = 0.0;
                workspace.pair_r[pair] = 0.0;
              }
              continue;
            }
            const double r = std::sqrt(r2);
            if (j > target) {
              workspace.pair_dx[pair] = dx;
              workspace.pair_dy[pair] = dy;
              workspace.pair_dz[pair] = dz;
              workspace.pair_r[pair] = r;
            }
            const double factor = gravitational_constant / (r2 * r);
            kahan_add(workspace.ax[target], workspace.cx[target], masses[j] * factor * dx);
            kahan_add(workspace.ay[target], workspace.cy[target], masses[j] * factor * dy);
            kahan_add(workspace.az[target], workspace.cz[target], masses[j] * factor * dz);
            if (masses[j] != 0.0) {
              workspace.potential[target] += gravitational_constant * masses[j] / r;
            }
          }
        }
      });
    } else
#endif
    {
      for (std::size_t i = 0; i < n; ++i) {
        const std::size_t oi = 3 * i;
        for (std::size_t j = i + 1; j < n; ++j) {
          const std::size_t oj = 3 * j;
          const double dx = positions_xyz[oj] - positions_xyz[oi];
          const double dy = positions_xyz[oj + 1] - positions_xyz[oi + 1];
          const double dz = positions_xyz[oj + 2] - positions_xyz[oi + 2];
          const double r2 = dx * dx + dy * dy + dz * dz;
          const std::size_t pair = pair_index(i, j, n);
          if (r2 == 0.0) {
            workspace.pair_dx[pair] = 0.0;
            workspace.pair_dy[pair] = 0.0;
            workspace.pair_dz[pair] = 0.0;
            workspace.pair_r[pair] = 0.0;
            continue;
          }
          const double r = std::sqrt(r2);
          workspace.pair_dx[pair] = dx;
          workspace.pair_dy[pair] = dy;
          workspace.pair_dz[pair] = dz;
          workspace.pair_r[pair] = r;
          const double factor = gravitational_constant / (r2 * r);
          kahan_add(ax[i], cx[i], masses[j] * factor * dx);
          kahan_add(ay[i], cy[i], masses[j] * factor * dy);
          kahan_add(az[i], cz[i], masses[j] * factor * dz);
          kahan_add(ax[j], cx[j], -masses[i] * factor * dx);
          kahan_add(ay[j], cy[j], -masses[i] * factor * dy);
          kahan_add(az[j], cz[j], -masses[i] * factor * dz);
          if (masses[j] != 0.0) {
            potential[i] += gravitational_constant * masses[j] / r;
          }
          if (masses[i] != 0.0) {
            potential[j] += gravitational_constant * masses[i] / r;
          }
        }
      }
  
    }
    nx = ax; ny = ay; nz = az;

    /*
     * Cache each body's squared speed once, then evaluate both directed EIH
     * accelerations from each unordered pair. For every individual body this
     * retains the same ascending-neighbour accumulation order as the ordered
     * JavaScript loop, while reusing pair geometry and velocity dot products.
     */
    for (std::size_t i = 0; i < n; ++i) {
      const std::size_t oi = 3 * i;
      const double vx = velocities_xyz[oi];
      const double vy = velocities_xyz[oi + 1];
      const double vz = velocities_xyz[oi + 2];
      workspace.speed2[i] = vx * vx + vy * vy + vz * vz;
    }

#ifdef GRAVITY_THREADS
    // With at least two bodies, each thread fills whole rows in ascending neighbour
    // order, so results do not depend on the number of threads.
    if (g_pool.size() > 1 && n > 1) {
      g_pool.run(n, [n, masses, velocities_xyz, gravitational_constant, inv_c2](
          std::size_t begin, std::size_t end) {
        for (std::size_t t = begin; t < end; ++t) {
          const double* vt = velocities_xyz + 3 * t;
          for (std::size_t j = 0; j < n; ++j) {
            if (j == t || masses[j] == 0.0) continue;
            const std::size_t pair = j > t ? pair_index(t, j, n) : pair_index(j, t, n);
            const double sign = j > t ? 1.0 : -1.0;
            const double r = workspace.pair_r[pair];
            if (r == 0.0) continue;
            const double dx = sign * workspace.pair_dx[pair];
            const double dy = sign * workspace.pair_dy[pair];
            const double dz = sign * workspace.pair_dz[pair];
            const double r2 = dx * dx + dy * dy + dz * dz;
            const double* vs = velocities_xyz + 3 * j;
            const double nsv = -(dx * vs[0] + dy * vs[1] + dz * vs[2]) / r;
            const double projection = -(dx * (4.0 * vt[0] - 3.0 * vs[0]) +
                                        dy * (4.0 * vt[1] - 3.0 * vs[1]) +
                                        dz * (4.0 * vt[2] - 3.0 * vs[2])) / r;
            const double aBdotR = dx * workspace.nx[j] + dy * workspace.ny[j] + dz * workspace.nz[j];
            const double scalar =
                workspace.speed2[t] + 2.0 * workspace.speed2[j] -
                4.0 * (vt[0] * vs[0] + vt[1] * vs[1] + vt[2] * vs[2]) -
                1.5 * nsv * nsv - 4.0 * workspace.potential[t] - workspace.potential[j] + 0.5 * aBdotR;
            const double factor = gravitational_constant * masses[j] * inv_c2 / r2;
            const double acceleration_factor = 3.5 * gravitational_constant * masses[j] * inv_c2 / r;
            kahan_add(workspace.ax[t], workspace.cx[t], factor * scalar * (dx / r) +
                factor * projection * (vt[0] - vs[0]) + acceleration_factor * workspace.nx[j]);
            kahan_add(workspace.ay[t], workspace.cy[t], factor * scalar * (dy / r) +
                factor * projection * (vt[1] - vs[1]) + acceleration_factor * workspace.ny[j]);
            kahan_add(workspace.az[t], workspace.cz[t], factor * scalar * (dz / r) +
                factor * projection * (vt[2] - vs[2]) + acceleration_factor * workspace.nz[j]);
          }
        }
      });
    } else
#endif
    {
    for (std::size_t i = 0; i < n; ++i) {
      const std::size_t oi = 3 * i;
      const double vix = velocities_xyz[oi];
      const double viy = velocities_xyz[oi + 1];
      const double viz = velocities_xyz[oi + 2];
      const double vi2 = workspace.speed2[i];

      for (std::size_t j = i + 1; j < n; ++j) {
        if (masses[i] == 0.0 && masses[j] == 0.0) continue;
        const std::size_t oj = 3 * j;
        const std::size_t pair = pair_index(i, j, n);
        const double dx = workspace.pair_dx[pair];
        const double dy = workspace.pair_dy[pair];
        const double dz = workspace.pair_dz[pair];
        const double r = workspace.pair_r[pair];
        if (r == 0.0) continue;
        const double r2 = dx * dx + dy * dy + dz * dz;
        const double nxBA = dx / r;
        const double nyBA = dy / r;
        const double nzBA = dz / r;

        const double vjx = velocities_xyz[oj];
        const double vjy = velocities_xyz[oj + 1];
        const double vjz = velocities_xyz[oj + 2];
        const double vj2 = workspace.speed2[j];
        const double vi_vj = vix * vjx + viy * vjy + viz * vjz;

        if (masses[j] != 0.0) {
          const double nABvB = -(dx * vjx + dy * vjy + dz * vjz) / r;
          const double velocity_projection =
              -(dx * (4.0 * vix - 3.0 * vjx) +
                dy * (4.0 * viy - 3.0 * vjy) +
                dz * (4.0 * viz - 3.0 * vjz)) / r;
          const double aBdotR = dx * nx[j] + dy * ny[j] + dz * nz[j];
          const double scalar =
              vi2 + 2.0 * vj2 - 4.0 * vi_vj -
              1.5 * nABvB * nABvB -
              4.0 * potential[i] - potential[j] + 0.5 * aBdotR;
          const double factor =
              gravitational_constant * masses[j] * inv_c2 / r2;
          const double acceleration_factor =
              3.5 * gravitational_constant * masses[j] * inv_c2 / r;
          kahan_add(ax[i], cx[i],
              factor * scalar * nxBA +
              factor * velocity_projection * (vix - vjx) +
              acceleration_factor * nx[j]);
          kahan_add(ay[i], cy[i],
              factor * scalar * nyBA +
              factor * velocity_projection * (viy - vjy) +
              acceleration_factor * ny[j]);
          kahan_add(az[i], cz[i],
              factor * scalar * nzBA +
              factor * velocity_projection * (viz - vjz) +
              acceleration_factor * nz[j]);
        }

        if (masses[i] != 0.0) {
          const double nABvB = (dx * vix + dy * viy + dz * viz) / r;
          const double velocity_projection =
              (dx * (4.0 * vjx - 3.0 * vix) +
               dy * (4.0 * vjy - 3.0 * viy) +
               dz * (4.0 * vjz - 3.0 * viz)) / r;
          const double aBdotR = -(dx * nx[i] + dy * ny[i] + dz * nz[i]);
          const double scalar =
              vj2 + 2.0 * vi2 - 4.0 * vi_vj -
              1.5 * nABvB * nABvB -
              4.0 * potential[j] - potential[i] + 0.5 * aBdotR;
          const double factor =
              gravitational_constant * masses[i] * inv_c2 / r2;
          const double acceleration_factor =
              3.5 * gravitational_constant * masses[i] * inv_c2 / r;
          kahan_add(ax[j], cx[j],
              -factor * scalar * nxBA +
              factor * velocity_projection * (vjx - vix) +
              acceleration_factor * nx[i]);
          kahan_add(ay[j], cy[j],
              -factor * scalar * nyBA +
              factor * velocity_projection * (vjy - viy) +
              acceleration_factor * ny[i]);
          kahan_add(az[j], cz[j],
              -factor * scalar * nzBA +
              factor * velocity_projection * (vjz - viz) +
              acceleration_factor * nz[i]);
        }
      }
    }
    }

    for (std::size_t i = 0; i < n; ++i) {
      accelerations_xyz[3 * i] = ax[i];
      accelerations_xyz[3 * i + 1] = ay[i];
      accelerations_xyz[3 * i + 2] = az[i];
    }

    if (include_zonal != 0) {
      auto& zx = workspace.zx; auto& zy = workspace.zy; auto& zz = workspace.zz;
      auto& zcx = workspace.zcx; auto& zcy = workspace.zcy; auto& zcz = workspace.zcz;

      /* Validate all source metadata before accumulating multipole terms. */
      for (std::size_t i = 0; i < n; ++i) {
        const double radius = zonal_reference_radii[i];
        if (!std::isfinite(radius) || radius < 0.0 ||
            !std::isfinite(zonal_j2[i]) || !std::isfinite(zonal_j4[i]) ||
            !std::isfinite(zonal_j6[i])) return kInvalidBody;
        if (radius == 0.0) continue;
        const std::size_t oi = 3 * i;
        if (!(masses[i] > 0.0) || !finite3(spin_axes_xyz, oi)) return kInvalidBody;
        const double axis_length = std::sqrt(
            spin_axes_xyz[oi] * spin_axes_xyz[oi] +
            spin_axes_xyz[oi + 1] * spin_axes_xyz[oi + 1] +
            spin_axes_xyz[oi + 2] * spin_axes_xyz[oi + 2]);
        if (!(axis_length > 0.0) || !std::isfinite(axis_length)) return kInvalidBody;
      }

      const int orders[3] = {2, 4, 6};
      for (std::size_t source = 0; source < n; ++source) {
        const double reference_radius = zonal_reference_radii[source];
        if (reference_radius == 0.0) continue;
        const std::size_t os = 3 * source;
        const double axis_length = std::sqrt(
            spin_axes_xyz[os] * spin_axes_xyz[os] +
            spin_axes_xyz[os + 1] * spin_axes_xyz[os + 1] +
            spin_axes_xyz[os + 2] * spin_axes_xyz[os + 2]);
        const double axis_x = spin_axes_xyz[os] / axis_length;
        const double axis_y = spin_axes_xyz[os + 1] / axis_length;
        const double axis_z = spin_axes_xyz[os + 2] / axis_length;
        const double coefficients[3] = {
            zonal_j2[source], zonal_j4[source], zonal_j6[source]};

        for (std::size_t target = 0; target < n; ++target) {
          if (target == source) continue;
          const std::size_t ot = 3 * target;
          const double dx = positions_xyz[ot] - positions_xyz[os];
          const double dy = positions_xyz[ot + 1] - positions_xyz[os + 1];
          const double dz = positions_xyz[ot + 2] - positions_xyz[os + 2];
          const double r2 = dx * dx + dy * dy + dz * dz;
          if (r2 == 0.0) continue;
          const double r = std::sqrt(r2);
          if (!(r > reference_radius)) continue;

          const double radial_x = dx / r, radial_y = dy / r, radial_z = dz / r;
          double mu = axis_x * radial_x + axis_y * radial_y + axis_z * radial_z;
          mu = std::max(-1.0, std::min(1.0, mu));
          const double tangent_x = axis_x - mu * radial_x;
          const double tangent_y = axis_y - mu * radial_y;
          const double tangent_z = axis_z - mu * radial_z;
          const double radius_ratio = reference_radius / r;
          const double ratio2 = radius_ratio * radius_ratio;
          const double ratio4 = ratio2 * ratio2;
          const double ratio6 = ratio4 * ratio2;
          const double radius_powers[3] = {ratio2, ratio4, ratio6};

          double correction_x = 0.0, correction_y = 0.0, correction_z = 0.0;
          for (int h = 0; h < 3; ++h) {
            const double coefficient = coefficients[h];
            if (coefficient == 0.0) continue;
            const LegendreValue p = legendre(orders[h], mu);
            const double scale = gravitational_constant * masses[source] /
                r2 * coefficient * radius_powers[h];
            const double radial_factor = (orders[h] + 1.0) * p.value;
            correction_x += scale *
                (radial_factor * radial_x - p.derivative * tangent_x);
            correction_y += scale *
                (radial_factor * radial_y - p.derivative * tangent_y);
            correction_z += scale *
                (radial_factor * radial_z - p.derivative * tangent_z);
          }
          if (correction_x == 0.0 && correction_y == 0.0 &&
              correction_z == 0.0) continue;

          kahan_add(zx[target], zcx[target], correction_x);
          kahan_add(zy[target], zcy[target], correction_y);
          kahan_add(zz[target], zcz[target], correction_z);
          const double reaction = -masses[target] / masses[source];
          kahan_add(zx[source], zcx[source], reaction * correction_x);
          kahan_add(zy[source], zcy[source], reaction * correction_y);
          kahan_add(zz[source], zcz[source], reaction * correction_z);
        }
      }

      for (std::size_t i = 0; i < n; ++i) {
        accelerations_xyz[3 * i] += zx[i];
        accelerations_xyz[3 * i + 1] += zy[i];
        accelerations_xyz[3 * i + 2] += zz[i];
      }
    }
    return kOk;
  } catch (...) {
    return kInternalError;
  }
}


/*
 * Advance one classical RK4 substep entirely inside the C++ core.
 * JavaScript can still run collision handling between substeps, while each
 * accepted substep crosses the JS/Wasm boundary only once.
 */
extern "C" int32_t gravity_eih1pn_zonal_rk4_step(
    int32_t body_count,
    double time_step,
    double gravitational_constant,
    double speed_of_light,
    double softening,
    const double* masses,
    const double* positions_xyz,
    const double* velocities_xyz,
    const double* zonal_reference_radii,
    const double* zonal_j2,
    const double* zonal_j4,
    const double* zonal_j6,
    const double* spin_axes_xyz,
    const double* initial_accelerations_xyz,
    int32_t acceleration_is_valid,
    double* next_positions_xyz,
    double* next_velocities_xyz,
    double* next_accelerations_xyz,
    int32_t include_zonal) {
  if (!std::isfinite(time_step) || time_step <= 0.0 ||
      body_count < 0 ||
      !next_positions_xyz || !next_velocities_xyz ||
      !next_accelerations_xyz || !initial_accelerations_xyz ||
      (include_zonal != 0 && include_zonal != 1) ||
      (acceleration_is_valid != 0 && acceleration_is_valid != 1)) return kInvalidArgument;
  if (body_count == 0) return kOk;
  if (!masses || !positions_xyz || !velocities_xyz ||
      (include_zonal != 0 &&
       (!zonal_reference_radii || !zonal_j2 || !zonal_j4 ||
        !zonal_j6 || !spin_axes_xyz))) return kInvalidArgument;

  try {
    const std::size_t n = static_cast<std::size_t>(body_count);
    const std::size_t dof = 3 * n;
    static Rk4Workspace workspace;
    workspace.resize(dof);
    auto& p0 = workspace.p0; auto& v0 = workspace.v0;
    auto& stage_p = workspace.stage_p; auto& stage_v = workspace.stage_v;
    auto& stage_a = workspace.stage_a;
    auto& k1p = workspace.k1p; auto& k1v = workspace.k1v;
    auto& k2p = workspace.k2p; auto& k2v = workspace.k2v;
    auto& k3p = workspace.k3p; auto& k3v = workspace.k3v;
    auto& k4p = workspace.k4p; auto& k4v = workspace.k4v;
    p0.assign(positions_xyz, positions_xyz + dof);
    v0.assign(velocities_xyz, velocities_xyz + dof);
    const double half_step = time_step * 0.5;
    const double sixth_step = time_step / 6.0;

    auto evaluate = [&](const std::vector<double>& p,
                        const std::vector<double>& v,
                        std::vector<double>& a) -> int32_t {
      return gravity_eih1pn_zonal(
          body_count, gravitational_constant, speed_of_light, softening,
          masses, p.data(), v.data(), zonal_reference_radii,
          zonal_j2, zonal_j4, zonal_j6, spin_axes_xyz,
          a.data(), include_zonal);
    };

    int32_t status = kOk;
    if (acceleration_is_valid != 0) {
      for (std::size_t i = 0; i < dof; ++i) {
        if (!std::isfinite(initial_accelerations_xyz[i])) return kInvalidBody;
        stage_a[i] = initial_accelerations_xyz[i];
      }
    } else {
      status = evaluate(p0, v0, stage_a);
      if (status != kOk) return status;
    }
    for (std::size_t i = 0; i < dof; ++i) {
      k1p[i] = v0[i];
      k1v[i] = stage_a[i];
      stage_p[i] = p0[i] + half_step * k1p[i];
      stage_v[i] = v0[i] + half_step * k1v[i];
    }

    status = evaluate(stage_p, stage_v, stage_a);
    if (status != kOk) return status;
    for (std::size_t i = 0; i < dof; ++i) {
      k2p[i] = stage_v[i];
      k2v[i] = stage_a[i];
      stage_p[i] = p0[i] + half_step * k2p[i];
      stage_v[i] = v0[i] + half_step * k2v[i];
    }

    status = evaluate(stage_p, stage_v, stage_a);
    if (status != kOk) return status;
    for (std::size_t i = 0; i < dof; ++i) {
      k3p[i] = stage_v[i];
      k3v[i] = stage_a[i];
      stage_p[i] = p0[i] + time_step * k3p[i];
      stage_v[i] = v0[i] + time_step * k3v[i];
    }

    status = evaluate(stage_p, stage_v, stage_a);
    if (status != kOk) return status;
    for (std::size_t i = 0; i < dof; ++i) {
      k4p[i] = stage_v[i];
      k4v[i] = stage_a[i];
      next_positions_xyz[i] = p0[i] + sixth_step *
          (k1p[i] + 2.0 * k2p[i] + 2.0 * k3p[i] + k4p[i]);
      next_velocities_xyz[i] = v0[i] + sixth_step *
          (k1v[i] + 2.0 * k2v[i] + 2.0 * k3v[i] + k4v[i]);
    }

    /* Match the JS RK4 integrator's final acceleration-cache refresh. */
    auto& accepted_p = workspace.accepted_p;
    auto& accepted_v = workspace.accepted_v;
    accepted_p.assign(next_positions_xyz, next_positions_xyz + dof);
    accepted_v.assign(next_velocities_xyz, next_velocities_xyz + dof);
    status = evaluate(accepted_p, accepted_v, stage_a);
    if (status != kOk) return status;
    std::copy(stage_a.begin(), stage_a.end(), next_accelerations_xyz);
    return kOk;
  } catch (...) {
    return kInternalError;
  }
}


/* Newtonian point-mass acceleration with the production J2/J4/J6 increment. */
extern "C" int32_t gravity_newtonian_zonal(
    int32_t body_count,
    double gravitational_constant,
    double softening,
    const double* masses,
    const double* positions_xyz,
    const double* zonal_reference_radii,
    const double* zonal_j2,
    const double* zonal_j4,
    const double* zonal_j6,
    const double* spin_axes_xyz,
    double* accelerations_xyz,
    int32_t include_zonal) {
  if (body_count < 0 ||
      !std::isfinite(gravitational_constant) || gravitational_constant < 0.0 ||
      !std::isfinite(softening) || softening < 0.0 ||
      (include_zonal != 0 && include_zonal != 1)) return kInvalidArgument;
  if (body_count == 0) return kOk;
  if (!masses || !positions_xyz || !accelerations_xyz ||
      (include_zonal != 0 &&
       (!zonal_reference_radii || !zonal_j2 || !zonal_j4 ||
        !zonal_j6 || !spin_axes_xyz))) return kInvalidArgument;
  if (include_zonal != 0 && softening != 0.0) return kUnsupportedSoftening;

  try {
    const std::size_t n = static_cast<std::size_t>(body_count);
    static ForceWorkspace workspace;
    workspace.reset(n);
    auto& ax = workspace.ax; auto& ay = workspace.ay; auto& az = workspace.az;
    auto& cx = workspace.cx; auto& cy = workspace.cy; auto& cz = workspace.cz;

    for (std::size_t i = 0; i < n; ++i) {
      if (!std::isfinite(masses[i]) || masses[i] < 0.0 ||
          !finite3(positions_xyz, 3 * i)) return kInvalidBody;
    }

    /* Match physics/newtonian.js: d^2 = |r|^2 + softening. */
#ifdef GRAVITY_THREADS
    if (g_pool.size() > 1 && n > 1) {
      // Same neighbour order as the pair loop below: bit-identical for any thread count.
      // A one-body system has no independent target rows to split.
      g_pool.run(n, [&](std::size_t begin, std::size_t end) {
        for (std::size_t t = begin; t < end; ++t) {
          for (std::size_t j = 0; j < n; ++j) {
            if (j == t) continue;
            const std::size_t low = j < t ? j : t, high = j < t ? t : j;
            const double sign = j > t ? 1.0 : -1.0;
            const double dx = positions_xyz[3 * high] - positions_xyz[3 * low];
            const double dy = positions_xyz[3 * high + 1] - positions_xyz[3 * low + 1];
            const double dz = positions_xyz[3 * high + 2] - positions_xyz[3 * low + 2];
            const double d2 = dx * dx + dy * dy + dz * dz + softening;
            if (d2 == 0.0) continue;
            const double factor = gravitational_constant / (d2 * std::sqrt(d2));
            kahan_add(ax[t], cx[t], sign * (masses[j] * factor * dx));
            kahan_add(ay[t], cy[t], sign * (masses[j] * factor * dy));
            kahan_add(az[t], cz[t], sign * (masses[j] * factor * dz));
          }
        }
      });
    } else
#endif
    {
    for (std::size_t i = 0; i < n; ++i) {
      const std::size_t oi = 3 * i;
      for (std::size_t j = i + 1; j < n; ++j) {
        const std::size_t oj = 3 * j;
        const double dx = positions_xyz[oj] - positions_xyz[oi];
        const double dy = positions_xyz[oj + 1] - positions_xyz[oi + 1];
        const double dz = positions_xyz[oj + 2] - positions_xyz[oi + 2];
        const double d2 = dx * dx + dy * dy + dz * dz + softening;
        if (d2 == 0.0) continue;
        const double factor = gravitational_constant / (d2 * std::sqrt(d2));
        kahan_add(ax[i], cx[i], masses[j] * factor * dx);
        kahan_add(ay[i], cy[i], masses[j] * factor * dy);
        kahan_add(az[i], cz[i], masses[j] * factor * dz);
        kahan_add(ax[j], cx[j], -masses[i] * factor * dx);
        kahan_add(ay[j], cy[j], -masses[i] * factor * dy);
        kahan_add(az[j], cz[j], -masses[i] * factor * dz);
      }
    }
    }

    if (include_zonal != 0) {
      /* Validate all source metadata before accumulating multipole terms. */
      for (std::size_t i = 0; i < n; ++i) {
        const double radius = zonal_reference_radii[i];
        if (!std::isfinite(radius) || radius < 0.0 ||
            !std::isfinite(zonal_j2[i]) || !std::isfinite(zonal_j4[i]) ||
            !std::isfinite(zonal_j6[i])) return kInvalidBody;
        if (radius == 0.0) continue;
        const std::size_t oi = 3 * i;
        if (!(masses[i] > 0.0) || !finite3(spin_axes_xyz, oi)) return kInvalidBody;
        const double axis_length = std::sqrt(
            spin_axes_xyz[oi] * spin_axes_xyz[oi] +
            spin_axes_xyz[oi + 1] * spin_axes_xyz[oi + 1] +
            spin_axes_xyz[oi + 2] * spin_axes_xyz[oi + 2]);
        if (!(axis_length > 0.0) || !std::isfinite(axis_length)) return kInvalidBody;
      }

      auto& zx = workspace.zx; auto& zy = workspace.zy; auto& zz = workspace.zz;
      auto& zcx = workspace.zcx; auto& zcy = workspace.zcy; auto& zcz = workspace.zcz;
      const int orders[3] = {2, 4, 6};
      for (std::size_t source = 0; source < n; ++source) {
        const double reference_radius = zonal_reference_radii[source];
        if (reference_radius == 0.0) continue;
        const std::size_t os = 3 * source;
        const double axis_length = std::sqrt(
            spin_axes_xyz[os] * spin_axes_xyz[os] +
            spin_axes_xyz[os + 1] * spin_axes_xyz[os + 1] +
            spin_axes_xyz[os + 2] * spin_axes_xyz[os + 2]);
        const double axis_x = spin_axes_xyz[os] / axis_length;
        const double axis_y = spin_axes_xyz[os + 1] / axis_length;
        const double axis_z = spin_axes_xyz[os + 2] / axis_length;
        const double coefficients[3] = {
            zonal_j2[source], zonal_j4[source], zonal_j6[source]};

        for (std::size_t target = 0; target < n; ++target) {
          if (target == source) continue;
          const std::size_t ot = 3 * target;
          const double dx = positions_xyz[ot] - positions_xyz[os];
          const double dy = positions_xyz[ot + 1] - positions_xyz[os + 1];
          const double dz = positions_xyz[ot + 2] - positions_xyz[os + 2];
          const double r2 = dx * dx + dy * dy + dz * dz;
          if (r2 == 0.0) continue;
          const double r = std::sqrt(r2);
          if (!(r > reference_radius)) continue;

          const double radial_x = dx / r, radial_y = dy / r, radial_z = dz / r;
          double mu = axis_x * radial_x + axis_y * radial_y + axis_z * radial_z;
          mu = std::max(-1.0, std::min(1.0, mu));
          const double tangent_x = axis_x - mu * radial_x;
          const double tangent_y = axis_y - mu * radial_y;
          const double tangent_z = axis_z - mu * radial_z;
          const double radius_ratio = reference_radius / r;
          const double ratio2 = radius_ratio * radius_ratio;
          const double ratio4 = ratio2 * ratio2;
          const double ratio6 = ratio4 * ratio2;
          const double radius_powers[3] = {ratio2, ratio4, ratio6};

          double correction_x = 0.0, correction_y = 0.0, correction_z = 0.0;
          for (int h = 0; h < 3; ++h) {
            if (coefficients[h] == 0.0) continue;
            const LegendreValue p = legendre(orders[h], mu);
            const double scale = gravitational_constant * masses[source] /
                r2 * coefficients[h] * radius_powers[h];
            const double radial_factor = (orders[h] + 1.0) * p.value;
            correction_x += scale *
                (radial_factor * radial_x - p.derivative * tangent_x);
            correction_y += scale *
                (radial_factor * radial_y - p.derivative * tangent_y);
            correction_z += scale *
                (radial_factor * radial_z - p.derivative * tangent_z);
          }
          if (correction_x == 0.0 && correction_y == 0.0 &&
              correction_z == 0.0) continue;

          kahan_add(zx[target], zcx[target], correction_x);
          kahan_add(zy[target], zcy[target], correction_y);
          kahan_add(zz[target], zcz[target], correction_z);
          const double reaction = -masses[target] / masses[source];
          kahan_add(zx[source], zcx[source], reaction * correction_x);
          kahan_add(zy[source], zcy[source], reaction * correction_y);
          kahan_add(zz[source], zcz[source], reaction * correction_z);
        }
      }
      for (std::size_t i = 0; i < n; ++i) {
        ax[i] += zx[i]; ay[i] += zy[i]; az[i] += zz[i];
      }
    }

    for (std::size_t i = 0; i < n; ++i) {
      accelerations_xyz[3 * i] = ax[i];
      accelerations_xyz[3 * i + 1] = ay[i];
      accelerations_xyz[3 * i + 2] = az[i];
    }
    return kOk;
  } catch (...) {
    return kInternalError;
  }
}

/*
 * Advance a complete velocity-Verlet / leapfrog KDK substep. When the caller's
 * cached acceleration is valid, reuse it for the first half-kick exactly as
 * the JavaScript KDK integrator does; otherwise compute the initial force.
 */
extern "C" int32_t gravity_newtonian_zonal_kdk_step(
    int32_t body_count,
    double time_step,
    double gravitational_constant,
    double softening,
    const double* masses,
    const double* positions_xyz,
    const double* velocities_xyz,
    const double* zonal_reference_radii,
    const double* zonal_j2,
    const double* zonal_j4,
    const double* zonal_j6,
    const double* spin_axes_xyz,
    const double* initial_accelerations_xyz,
    int32_t acceleration_is_valid,
    double* next_positions_xyz,
    double* next_velocities_xyz,
    double* next_accelerations_xyz,
    int32_t include_zonal) {
  if (!std::isfinite(time_step) || time_step <= 0.0 ||
      body_count < 0 || !std::isfinite(gravitational_constant) ||
      gravitational_constant < 0.0 || !std::isfinite(softening) ||
      softening < 0.0 || !next_positions_xyz || !next_velocities_xyz ||
      !next_accelerations_xyz || !initial_accelerations_xyz ||
      (acceleration_is_valid != 0 && acceleration_is_valid != 1) ||
      (include_zonal != 0 && include_zonal != 1)) {
    return kInvalidArgument;
  }
  if (body_count == 0) return kOk;
  if (!masses || !positions_xyz || !velocities_xyz ||
      (include_zonal != 0 &&
       (!zonal_reference_radii || !zonal_j2 || !zonal_j4 ||
        !zonal_j6 || !spin_axes_xyz))) return kInvalidArgument;
  if (include_zonal != 0 && softening != 0.0) return kUnsupportedSoftening;

#ifdef GRAVITY_THREADS
  {
    const team::Step q{static_cast<std::size_t>(body_count), gravitational_constant, 1.0, softening,
        time_step, false, include_zonal != 0, acceleration_is_valid != 0, masses, positions_xyz,
        velocities_xyz, zonal_reference_radii, zonal_j2, zonal_j4, zonal_j6, spin_axes_xyz,
        initial_accelerations_xyz, next_positions_xyz, next_velocities_xyz, next_accelerations_xyz};
    if (team::eligible(q)) {
      try {
        if (team::run(q)) return kOk;
      } catch (...) {
        return kInternalError;
      }
    }
  }
#endif

  try {
    const std::size_t n = static_cast<std::size_t>(body_count);
    const std::size_t dof = 3 * n;
    static KdkWorkspace workspace;
    workspace.resize(dof);
    auto& p0 = workspace.p0; auto& v0 = workspace.v0;
    auto& a0 = workspace.a0; auto& a1 = workspace.a1;
    auto& vhalf = workspace.vhalf; auto& pnext = workspace.pnext;
    p0.assign(positions_xyz, positions_xyz + dof);
    v0.assign(velocities_xyz, velocities_xyz + dof);
    std::fill(a0.begin(), a0.end(), 0.0);
    std::fill(a1.begin(), a1.end(), 0.0);

    int32_t status = kOk;
    if (acceleration_is_valid != 0) {
      for (std::size_t i = 0; i < dof; ++i) {
        if (!std::isfinite(initial_accelerations_xyz[i])) return kInvalidBody;
        a0[i] = initial_accelerations_xyz[i];
      }
    } else {
      status = gravity_newtonian_zonal(
          body_count, gravitational_constant, softening, masses,
          p0.data(), zonal_reference_radii, zonal_j2, zonal_j4, zonal_j6,
          spin_axes_xyz, a0.data(), include_zonal);
      if (status != kOk) return status;
    }

    const double half_step = time_step * 0.5;
    for (std::size_t i = 0; i < dof; ++i) {
      vhalf[i] = v0[i] + half_step * a0[i];
      pnext[i] = p0[i] + time_step * vhalf[i];
    }

    status = gravity_newtonian_zonal(
        body_count, gravitational_constant, softening, masses,
        pnext.data(), zonal_reference_radii, zonal_j2, zonal_j4, zonal_j6,
        spin_axes_xyz, a1.data(), include_zonal);
    if (status != kOk) return status;

    for (std::size_t i = 0; i < dof; ++i) {
      next_positions_xyz[i] = pnext[i];
      next_velocities_xyz[i] = vhalf[i] + half_step * a1[i];
      next_accelerations_xyz[i] = a1[i];
    }
    return kOk;
  } catch (...) {
    return kInternalError;
  }
}


/*
 * Velocity-dependent EIH 1PN KDK step.
 *
 * The first kick and drift are explicit:
 *   v_half = v_n + h/2 a(q_n, v_n)
 *   q_next = q_n + h v_half
 *
 * The final kick is the implicit equation:
 *   v_next = v_half + h/2 a(q_next, v_next)
 *
 * Solve the final-kick equation with exactly two Picard iterations. The final acceleration cache is then refreshed at the accepted
 * (q_next, v_next) state for the next substep.
 */
extern "C" int32_t gravity_eih1pn_zonal_kdk_step(
    int32_t body_count,
    double time_step,
    double gravitational_constant,
    double speed_of_light,
    double softening,
    const double* masses,
    const double* positions_xyz,
    const double* velocities_xyz,
    const double* zonal_reference_radii,
    const double* zonal_j2,
    const double* zonal_j4,
    const double* zonal_j6,
    const double* spin_axes_xyz,
    const double* initial_accelerations_xyz,
    int32_t acceleration_is_valid,
    int32_t fixed_point_iterations,
    double* next_positions_xyz,
    double* next_velocities_xyz,
    double* next_accelerations_xyz,
    int32_t include_zonal) {
  if (!std::isfinite(time_step) || time_step <= 0.0 ||
      body_count < 0 ||
      !std::isfinite(gravitational_constant) || gravitational_constant < 0.0 ||
      !std::isfinite(speed_of_light) || speed_of_light <= 0.0 ||
      !std::isfinite(softening) || softening < 0.0 ||
      !next_positions_xyz || !next_velocities_xyz ||
      !next_accelerations_xyz || !initial_accelerations_xyz ||
      (acceleration_is_valid != 0 && acceleration_is_valid != 1) ||
      (include_zonal != 0 && include_zonal != 1) ||
      (fixed_point_iterations != 2)) {
    return kInvalidArgument;
  }
  if (body_count == 0) return kOk;
  if (!masses || !positions_xyz || !velocities_xyz ||
      (include_zonal != 0 &&
       (!zonal_reference_radii || !zonal_j2 || !zonal_j4 ||
        !zonal_j6 || !spin_axes_xyz))) return kInvalidArgument;
  if (include_zonal != 0 && softening != 0.0) return kUnsupportedSoftening;

#ifdef GRAVITY_THREADS
  {
    const team::Step q{static_cast<std::size_t>(body_count), gravitational_constant, speed_of_light, softening,
        time_step, true, include_zonal != 0, acceleration_is_valid != 0, masses, positions_xyz,
        velocities_xyz, zonal_reference_radii, zonal_j2, zonal_j4, zonal_j6, spin_axes_xyz,
        initial_accelerations_xyz, next_positions_xyz, next_velocities_xyz, next_accelerations_xyz};
    if (team::eligible(q)) {
      try {
        if (team::run(q)) return kOk;
      } catch (...) {
        return kInternalError;
      }
    }
  }
#endif

  try {
    const std::size_t n = static_cast<std::size_t>(body_count);
    const std::size_t dof = 3 * n;
    static KdkWorkspace workspace;
    workspace.resize(dof);
    auto& p0 = workspace.p0;
    auto& v0 = workspace.v0;
    auto& a0 = workspace.a0;
    auto& a1 = workspace.a1;
    auto& vhalf = workspace.vhalf;
    auto& pnext = workspace.pnext;
    auto& vguess = workspace.vguess;

    p0.assign(positions_xyz, positions_xyz + dof);
    v0.assign(velocities_xyz, velocities_xyz + dof);
    std::fill(a0.begin(), a0.end(), 0.0);
    std::fill(a1.begin(), a1.end(), 0.0);

    auto evaluate = [&](const double* p, const double* v,
                        double* a) -> int32_t {
      return gravity_eih1pn_zonal(
          body_count, gravitational_constant, speed_of_light, softening,
          masses, p, v, zonal_reference_radii,
          zonal_j2, zonal_j4, zonal_j6, spin_axes_xyz,
          a, include_zonal);
    };

    int32_t status = kOk;
    if (acceleration_is_valid != 0) {
      for (std::size_t i = 0; i < dof; ++i) {
        if (!std::isfinite(initial_accelerations_xyz[i])) return kInvalidBody;
        a0[i] = initial_accelerations_xyz[i];
      }
    } else {
      status = evaluate(p0.data(), v0.data(), a0.data());
      if (status != kOk) return status;
    }

    const double half_step = time_step * 0.5;
    for (std::size_t i = 0; i < dof; ++i) {
      vhalf[i] = v0[i] + half_step * a0[i];
      pnext[i] = p0[i] + time_step * vhalf[i];
      vguess[i] = vhalf[i];
    }

    for (int32_t iteration = 0;
         iteration < fixed_point_iterations; ++iteration) {
      status = evaluate(pnext.data(), vguess.data(), a1.data());
      if (status != kOk) return status;
      for (std::size_t i = 0; i < dof; ++i) {
        vguess[i] = vhalf[i] + half_step * a1[i];
      }
    }

    /* Cache acceleration evaluated at the accepted end-of-step velocity. */
    status = evaluate(pnext.data(), vguess.data(), a1.data());
    if (status != kOk) return status;

    for (std::size_t i = 0; i < dof; ++i) {
      next_positions_xyz[i] = pnext[i];
      next_velocities_xyz[i] = vguess[i];
      next_accelerations_xyz[i] = a1[i];
    }
    return kOk;
  } catch (...) {
    return kInternalError;
  }
}


/*
 * Advance a complete outer KDK step inside one Wasm call.
 * The Worker sends the body arrays once; all KDK substeps, optional collision
 * checks, and collision compaction remain inside the physics module.
 *
 * physics_model: 0 = Newtonian KDK, 1 = EIH 1PN KDK (exactly two Picard iterations).
 * Merge pairs are emitted in the same sequential index order as mergeOverlap:
 * (survivor_index, removed_index) before each stable erase.
 */
/*
 * Advance one complete outer KDK step inside one Wasm call.
 *
 * This wrapper deliberately contains no force or integration equations. Every
 * substep is delegated to the existing Newtonian/EIH KDK entry point, which
 * selects the scalar path or the complete team::run path as appropriate.
 * Collisions are checked between substeps in the same order as mergeOverlap.
 *
 * Merge pairs contain (survivor_index, removed_index) in the body-array order
 * current at the instant of each merge. out_acceleration_is_valid reports
 * whether the cached acceleration still belongs to the final returned state.
 */
extern "C" int32_t gravity_kdk_advance_outer_step(
    int32_t body_count,
    int32_t substeps,
    double substep_dt,
    int32_t is_eih,
    double gravitational_constant,
    double speed_of_light,
    double softening,
    double* masses,
    double* positions_xyz,
    double* velocities_xyz,
    double* accelerations_xyz,
    int32_t acceleration_is_valid,
    double* zonal_reference_radii,
    double* zonal_j2,
    double* zonal_j4,
    double* zonal_j6,
    double* spin_axes_xyz,
    int32_t include_zonal,
    int32_t enable_collisions,
    double* collision_radii,
    double collision_radius_scale,
    int32_t* out_body_count,
    int32_t* merge_pairs_out,
    int32_t max_merges,
    int32_t* out_merge_count,
    int32_t* out_acceleration_is_valid) {
  if (body_count < 0 || substeps <= 0 ||
      !std::isfinite(substep_dt) || substep_dt <= 0.0 ||
      (is_eih != 0 && is_eih != 1) ||
      !std::isfinite(gravitational_constant) || gravitational_constant < 0.0 ||
      !std::isfinite(softening) || softening < 0.0 ||
      (is_eih != 0 && (!std::isfinite(speed_of_light) || speed_of_light <= 0.0)) ||
      (include_zonal != 0 && include_zonal != 1) ||
      (enable_collisions != 0 && enable_collisions != 1) ||
      (acceleration_is_valid != 0 && acceleration_is_valid != 1) ||
      (enable_collisions != 0 &&
       (!std::isfinite(collision_radius_scale) || collision_radius_scale < 0.0)) ||
      max_merges < 0 || !out_body_count || !out_merge_count ||
      !out_acceleration_is_valid ||
      (max_merges > 0 && !merge_pairs_out)) {
    return kInvalidArgument;
  }
  *out_body_count = body_count;
  *out_merge_count = 0;
  *out_acceleration_is_valid = acceleration_is_valid;
  if (body_count == 0) return kOk;
  if (!masses || !positions_xyz || !velocities_xyz || !accelerations_xyz ||
      (include_zonal != 0 &&
       (!zonal_reference_radii || !zonal_j2 || !zonal_j4 || !zonal_j6 ||
        !spin_axes_xyz)) ||
      (enable_collisions != 0 && !collision_radii)) {
    return kInvalidArgument;
  }
  if (include_zonal != 0 && softening != 0.0) return kUnsupportedSoftening;
  if (enable_collisions != 0 && max_merges < body_count - 1) {
    return kInvalidArgument;
  }

  try {
    std::size_t n = static_cast<std::size_t>(body_count);
    for (std::size_t i = 0; i < n; ++i) {
      if (!std::isfinite(masses[i]) || masses[i] < 0.0 ||
          !finite3(positions_xyz, 3 * i) ||
          !finite3(velocities_xyz, 3 * i) ||
          (acceleration_is_valid != 0 && !finite3(accelerations_xyz, 3 * i)) ||
          (enable_collisions != 0 &&
           (!std::isfinite(collision_radii[i]) || collision_radii[i] < 0.0))) {
        return kInvalidBody;
      }
    }

    bool acc_valid = acceleration_is_valid != 0;
    int32_t merge_count = 0;
    for (int32_t step = 0; step < substeps; ++step) {
      const int32_t current_count = static_cast<int32_t>(n);
      // The input and output arrays intentionally alias: each existing KDK
      // routine stages the old state internally before committing the new one.
      const int32_t status = is_eih != 0
          ? gravity_eih1pn_zonal_kdk_step(
              current_count, substep_dt, gravitational_constant, speed_of_light,
              softening, masses, positions_xyz, velocities_xyz,
              zonal_reference_radii, zonal_j2, zonal_j4, zonal_j6,
              spin_axes_xyz, accelerations_xyz, acc_valid ? 1 : 0, 2,
              positions_xyz, velocities_xyz, accelerations_xyz, include_zonal)
          : gravity_newtonian_zonal_kdk_step(
              current_count, substep_dt, gravitational_constant, softening,
              masses, positions_xyz, velocities_xyz,
              zonal_reference_radii, zonal_j2, zonal_j4, zonal_j6,
              spin_axes_xyz, accelerations_xyz, acc_valid ? 1 : 0,
              positions_xyz, velocities_xyz, accelerations_xyz, include_zonal);
      if (status != kOk) return status;
      acc_valid = true;

      if (enable_collisions == 0 || n < 2) continue;

      bool merged = true;
      while (merged) {
        merged = false;
        for (std::size_t i = 0; i < n && !merged; ++i) {
          for (std::size_t j = i + 1; j < n; ++j) {
            const double dx = positions_xyz[3 * j] - positions_xyz[3 * i];
            const double dy = positions_xyz[3 * j + 1] - positions_xyz[3 * i + 1];
            const double dz = positions_xyz[3 * j + 2] - positions_xyz[3 * i + 2];
            const double radius_sum = collision_radii[i] + collision_radii[j];
            // Match mergeOverlap's strict overlap test, including exact contact.
            if (!(std::hypot(dx, dy, dz) < radius_sum)) continue;

            std::size_t survivor = i;
            std::size_t removed = j;
            if (masses[j] > masses[i]) {
              survivor = j;
              removed = i;
            }
            const double survivor_mass = masses[survivor];
            const double removed_mass = masses[removed];
            const double combined_mass = survivor_mass + removed_mass;
            const double inverse_mass = combined_mass > 0.0
                ? 1.0 / combined_mass : 0.5;
            for (int component = 0; component < 3; ++component) {
              const std::size_t si = 3 * survivor + static_cast<std::size_t>(component);
              const std::size_t ri = 3 * removed + static_cast<std::size_t>(component);
              positions_xyz[si] =
                  (survivor_mass * positions_xyz[si] +
                   removed_mass * positions_xyz[ri]) * inverse_mass;
              velocities_xyz[si] =
                  (survivor_mass * velocities_xyz[si] +
                   removed_mass * velocities_xyz[ri]) * inverse_mass;
            }
            masses[survivor] = combined_mass;
            const double survivor_radius = collision_radii[survivor];
            const double removed_radius = collision_radii[removed];
            collision_radii[survivor] = std::cbrt(
                survivor_radius * survivor_radius * survivor_radius +
                removed_radius * removed_radius * removed_radius);

            if (merge_count >= max_merges) return kInternalError;
            merge_pairs_out[2 * merge_count] = static_cast<int32_t>(survivor);
            merge_pairs_out[2 * merge_count + 1] = static_cast<int32_t>(removed);
            ++merge_count;

            // Stable erase matches Array.splice() in mergeOverlap. If the
            // survivor followed the removed body, it shifts left with the tail.
            for (std::size_t k = removed; k + 1 < n; ++k) {
              masses[k] = masses[k + 1];
              collision_radii[k] = collision_radii[k + 1];
              for (int component = 0; component < 3; ++component) {
                const std::size_t dst = 3 * k + static_cast<std::size_t>(component);
                const std::size_t src = dst + 3;
                positions_xyz[dst] = positions_xyz[src];
                velocities_xyz[dst] = velocities_xyz[src];
                accelerations_xyz[dst] = accelerations_xyz[src];
                if (include_zonal != 0) spin_axes_xyz[dst] = spin_axes_xyz[src];
              }
              if (include_zonal != 0) {
                zonal_reference_radii[k] = zonal_reference_radii[k + 1];
                zonal_j2[k] = zonal_j2[k + 1];
                zonal_j4[k] = zonal_j4[k + 1];
                zonal_j6[k] = zonal_j6[k + 1];
              }
            }
            --n;
            acc_valid = false;  // the next substep must rebuild the force cache
            merged = true;
            break;              // restart the collision scan after every merge
          }
        }
      }
    }

    *out_body_count = static_cast<int32_t>(n);
    *out_merge_count = merge_count;
    *out_acceleration_is_valid = acc_valid ? 1 : 0;
    (void)collision_radius_scale;  // radii are precomputed per body in the JS bridge
    return kOk;
  } catch (...) {
    return kInternalError;
  }
}
