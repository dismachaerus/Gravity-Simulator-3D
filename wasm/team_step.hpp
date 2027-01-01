// One thread team runs a whole KDK step. Each compute thread owns a balanced,
// disjoint block of target bodies and performs every body-wise phase for those targets.
// For 32 bodies / 4 threads this is 8 bodies per thread; for 64 / 64 it is 1 each.
// It writes only to its own rows and waits only where a later value depends on another
// thread's. Neighbours are added in the serial code's order.
#pragma once
#ifdef GRAVITY_THREADS
#include <memory>
#include <new>
#include <utility>
namespace team {

// Scratch allocation skips serial value-initialization. Workers write every element
// in their owned body range before any phase reads it.
template<class T>
struct UninitializedAllocator {
  using value_type = T;
  UninitializedAllocator() noexcept = default;
  template<class U> UninitializedAllocator(const UninitializedAllocator<U>&) noexcept {}
  T* allocate(std::size_t count) { return std::allocator<T>{}.allocate(count); }
  void deallocate(T* ptr, std::size_t count) noexcept {
    std::allocator<T>{}.deallocate(ptr, count);
  }
  template<class U, class... Args>
  void construct(U* ptr, Args&&... args) {
    if constexpr (sizeof...(Args) == 0) ::new (static_cast<void*>(ptr)) U;
    else ::new (static_cast<void*>(ptr)) U(std::forward<Args>(args)...);
  }
  template<class U>
  void destroy(U* ptr) noexcept { ptr->~U(); }
};
template<class T, class U>
bool operator==(const UninitializedAllocator<T>&, const UninitializedAllocator<U>&) noexcept { return true; }
template<class T, class U>
bool operator!=(const UninitializedAllocator<T>&, const UninitializedAllocator<U>&) noexcept { return false; }
template<class T>
using ScratchVector = std::vector<T, UninitializedAllocator<T>>;

struct Barrier {
  std::atomic<int> waiting{0};
  std::atomic<unsigned> round{0};
  std::mutex mutex;
  std::condition_variable released;
  void wait(int parties) {
    const unsigned seen = round.load();
    if (waiting.fetch_add(1) + 1 == parties) {
      waiting.store(0);
      { std::lock_guard<std::mutex> lock(mutex); round.fetch_add(1); }
      released.notify_all();
      return;
    }
    // Spin for the usual short wait, then sleep so an oversubscribed machine is not choked.
    for (int spin = 0; spin < 2000; ++spin) if (round.load() != seen) return;
    std::unique_lock<std::mutex> lock(mutex);
    released.wait(lock, [&] { return round.load() != seen; });
  }
};

struct Step {
  std::size_t n;
  double G, c, softening, h;
  bool eih, zonal, valid;
  const double *m, *p0, *v0, *radius, *j2, *j4, *j6, *axes, *initial;
  double *p1, *v1, *a1;
  const double* collisionRadii;
  bool softenAtContact;
};

struct Shared {
  ScratchVector<double> a0, half, guess, potential, speed2, nx, unitAxes;
  Barrier barrier;
};

struct Sum {
  double value, carry;
  void add(double x) { kahan_add(value, carry, x); }
};

// Oblateness of body s acting on body t. False when there is nothing to add.
inline bool zonalTerm(const Step& q, const double* p, const double* unitAxes,
                        std::size_t s, std::size_t t, double* out) {
  if (q.radius[s] == 0.0) return false;
  const double coefficients[3] = {q.j2[s], q.j4[s], q.j6[s]};
  return zonalCorrection(q.G, q.m[s], q.radius[s], unitAxes + 3 * s, coefficients,
                         p[3 * t] - p[3 * s], p[3 * t + 1] - p[3 * s + 1], p[3 * t + 2] - p[3 * s + 2], out);
}

// Normalize each fixed spin pole once per KDK call, not once per body pair
// and force pass. The original component-wise arithmetic is preserved.
inline void prepareUnitAxes(const Step& q, ScratchVector<double>& unitAxes) {
  if (!q.zonal) return;
  unitAxes.resize(3 * q.n);
  for (std::size_t i = 0; i < q.n; ++i) {
    const std::size_t k = 3 * i;
    if (q.radius[i] == 0.0) {
      unitAxes[k] = unitAxes[k + 1] = unitAxes[k + 2] = 0.0;
      continue;
    }
    const double* a = q.axes + k;
    const double length = std::sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
    unitAxes[k] = a[0] / length;
    unitAxes[k + 1] = a[1] / length;
    unitAxes[k + 2] = a[2] / length;
  }
}

// Accelerations of bodies [begin, end) at positions p and velocities v.
inline void accelerate(const Step& q, Shared& w, ScratchVector<Sum>& sum, const double* p, const double* v,
                       double* out, std::size_t begin, std::size_t end, int parties) {
  const double inv_c2 = q.eih ? 1.0 / (q.c * q.c) : 0.0;
  for (std::size_t t = begin; t < end; ++t) {
    Sum x{}, y{}, z{};
    double potential = 0.0;
    for (std::size_t j = 0; j < q.n; ++j) {
      if (j == t || (!q.eih && q.m[t] == 0.0 && q.m[j] == 0.0)) continue;
      const double dx = p[3 * j] - p[3 * t], dy = p[3 * j + 1] - p[3 * t + 1], dz = p[3 * j + 2] - p[3 * t + 2];
      const double r2 = dx * dx + dy * dy + dz * dz;
      double d2 = q.eih ? r2 : r2 + q.softening;
      if (!q.eih && q.softenAtContact && q.collisionRadii) {
        const double contact = q.collisionRadii[t] + q.collisionRadii[j];
        const double contact2 = contact * contact;
        if (r2 < contact2 && d2 < contact2) d2 = contact2;
      }
      if (d2 == 0.0) continue;
      const double r = std::sqrt(d2);
      const double factor = q.G / (d2 * r);
      x.add(q.m[j] * factor * dx); y.add(q.m[j] * factor * dy); z.add(q.m[j] * factor * dz);
      if (q.eih && q.m[j] != 0.0) potential += q.G * q.m[j] / r;
    }
    sum[3 * t] = x; sum[3 * t + 1] = y; sum[3 * t + 2] = z;
    if (q.eih) {
      w.potential[t] = potential;
      w.speed2[t] = v[3 * t] * v[3 * t] + v[3 * t + 1] * v[3 * t + 1] + v[3 * t + 2] * v[3 * t + 2];
      w.nx[3 * t] = x.value; w.nx[3 * t + 1] = y.value; w.nx[3 * t + 2] = z.value;
    }
  }
  if (q.eih) {
    w.barrier.wait(parties);  // 1PN needs every body's potential, speed and Newtonian acceleration
    for (std::size_t t = begin; t < end; ++t) {
      const double* vt = v + 3 * t;
      for (std::size_t j = 0; j < q.n; ++j) {
        if (j == t || q.m[j] == 0.0) continue;
        const double dx = p[3 * j] - p[3 * t], dy = p[3 * j + 1] - p[3 * t + 1], dz = p[3 * j + 2] - p[3 * t + 2];
        const double r2 = dx * dx + dy * dy + dz * dz;
        if (r2 == 0.0) continue;
        const double r = std::sqrt(r2);
        double term[3];
        pnTerm(q.G, q.m[j], inv_c2, dx, dy, dz, r, r2, vt, v + 3 * j, w.nx.data() + 3 * j,
               w.speed2[t], w.speed2[j], w.potential[t], w.potential[j], term);
        for (int k = 0; k < 3; ++k) sum[3 * t + k].add(term[k]);
      }
    }
  }
  for (std::size_t t = begin; t < end; ++t) {
    Sum extra[3]{};
    double term[3];
    if (q.zonal) {
      for (std::size_t s = 0; s < q.n; ++s) {
        if (s != t) {
          if (zonalTerm(q, p, w.unitAxes.data(), s, t, term)) for (int k = 0; k < 3; ++k) extra[k].add(term[k]);
        } else if (q.radius[t] != 0.0) {
          // the reaction on an oblate body, worked out again here so no other thread writes to it
          for (std::size_t other = 0; other < q.n; ++other) {
            if (other == t || !zonalTerm(q, p, w.unitAxes.data(), t, other, term)) continue;
            const double reaction = -q.m[other] / q.m[t];
            for (int k = 0; k < 3; ++k) extra[k].add(reaction * term[k]);
          }
        }
      }
    }
    for (int k = 0; k < 3; ++k) out[3 * t + k] = sum[3 * t + k].value + (q.zonal ? extra[k].value : 0.0);
  }
}

// Validate each body's inputs on its owning worker. This shares the main team
// dispatch, avoiding an extra pool wake-up for every KDK substep.
inline bool validBody(const Step& q, std::size_t i) {
  if (!std::isfinite(q.m[i]) || q.m[i] < 0.0 ||
      !finite3(q.p0, 3 * i) || !finite3(q.v0, 3 * i)) return false;
  if (q.valid && !finite3(q.initial, 3 * i)) return false;
  if (q.softenAtContact &&
      (!q.collisionRadii || !std::isfinite(q.collisionRadii[i]) || q.collisionRadii[i] < 0.0)) return false;
  if (!q.zonal) return true;
  if (!std::isfinite(q.radius[i]) || q.radius[i] < 0.0 ||
      !std::isfinite(q.j2[i]) || !std::isfinite(q.j4[i]) ||
      !std::isfinite(q.j6[i])) return false;
  if (q.radius[i] == 0.0) return true;
  const double* a = q.axes + 3 * i;
  return q.m[i] > 0.0 && finite3(q.axes, 3 * i) &&
         (a[0] * a[0] + a[1] * a[1] + a[2] * a[2] > 0.0);
}

// An explicit Manual selection must actually use its selected pool even for
// small systems. Automatic mode remains serial below its measured crossover
// because the CPU selector requests one thread there.
inline bool eligible(const Step& q) {
  return g_pool.size() >= 2 && q.n >= 2;
}

inline bool run(const Step& q) {
  static Shared w;
  const std::size_t dof = 3 * q.n;
  // Resize without serially zeroing scratch arrays. Workers initialize their
  // owned elements before the first phase that reads those elements.
  w.a0.resize(dof); w.half.resize(dof); w.guess.resize(dof);
  w.potential.resize(q.n); w.speed2.resize(q.n); w.nx.resize(dof);
  static ScratchVector<Sum> sum;
  sum.resize(dof);
  // run() uses no more compute threads than there are bodies; the team
  // barrier must use that same number (including the calling thread).
  const int parties = static_cast<int>(
      std::min<std::size_t>(q.n, static_cast<std::size_t>(g_pool.size())));
  // Validate before dispatching. This is linear in body count, whereas the
  // force phase is pairwise; doing it here avoids waking the team for a
  // validation barrier on every substep. tryForces() already uses this pattern.
  for (std::size_t i = 0; i < q.n; ++i) {
    if (!validBody(q, i)) return false;
  }
  prepareUnitAxes(q, w.unitAxes);

  g_pool.run(q.n, [&](std::size_t begin, std::size_t end) {
    const std::size_t first = 3 * begin, last = 3 * end;
    if (q.valid) { for (std::size_t i = first; i < last; ++i) w.a0[i] = q.initial[i]; }
    else accelerate(q, w, sum, q.p0, q.v0, w.a0.data(), begin, end, parties);
    for (std::size_t i = first; i < last; ++i) {
      w.half[i] = q.v0[i] + q.h * 0.5 * w.a0[i];
      q.p1[i] = q.p0[i] + q.h * w.half[i];
      w.guess[i] = w.half[i];
    }
    w.barrier.wait(parties);  // every new position is ready
    const int passes = q.eih ? 3 : 1;  // two Picard iterations and the final refresh
    for (int pass = 0; pass < passes; ++pass) {
      accelerate(q, w, sum, q.p1, w.guess.data(), q.a1, begin, end, parties);
      if (!q.eih) {
        // Newtonian acceleration rows are independent; each owner can finish its own kick.
        for (std::size_t i = first; i < last; ++i) w.guess[i] = w.half[i] + q.h * 0.5 * q.a1[i];
      } else if (pass < 2) {
        // Finish every PN read of the old guesses before owners overwrite their ranges.
        w.barrier.wait(parties);
        for (std::size_t i = first; i < last; ++i) {
          w.guess[i] = w.half[i] + q.h * 0.5 * q.a1[i];
        }
        // No second barrier is needed here: the next accelerate() computes each
        // owner's speed2 from its own updated guess, then its internal barrier
        // publishes all speed2 values before any PN term reads another body's
        // velocity. That barrier also guarantees every guess update is visible.
      }
      // The final EIH pass only refreshes acceleration; no later phase reads q.a1.
    }
    for (std::size_t i = first; i < last; ++i) q.v1[i] = w.guess[i];
  });
  return true;
}

bool tryForces(std::size_t n, bool eih, double G, double c, double softening, bool zonal, const double* m,
               const double* p, const double* v, const double* radius, const double* j2, const double* j4,
               const double* j6, const double* axes, double* out,
               const double* collisionRadii, bool softenAtContact) {
  if (g_pool.size() < 2 || n < 2) return false;
  if (!std::isfinite(G) || !std::isfinite(softening) || softening < 0.0) return false;
  if (eih && !(std::isfinite(c) && c > 0.0)) return false;
  if (!eih && zonal && softening != 0.0) return false;
  if (softenAtContact && (eih || !collisionRadii)) return false;
  if (!m || !p || !v || !out || (zonal && (!radius || !j2 || !j4 || !j6 || !axes))) return false;
  const Step q{n, G, c, softening, 0.0, eih, zonal, false, m, p, v, radius, j2, j4, j6, axes, nullptr,
               nullptr, nullptr, nullptr, collisionRadii, softenAtContact};
  for (std::size_t i = 0; i < n; ++i) if (!validBody(q, i)) return false;
  try {
    static Shared w;
    static ScratchVector<Sum> sum;
    w.potential.resize(n); w.speed2.resize(n); w.nx.resize(3 * n); sum.resize(3 * n);
    prepareUnitAxes(q, w.unitAxes);
    const int parties = static_cast<int>(std::min<std::size_t>(n, static_cast<std::size_t>(g_pool.size())));
    g_pool.run(n, [&](std::size_t begin, std::size_t end) {
      accelerate(q, w, sum, p, v, out, begin, end, parties);
    });
    return true;
  } catch (...) {
    return false;
  }
}

}  // namespace team
#endif
