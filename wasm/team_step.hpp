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
};

struct Shared { ScratchVector<double> a0, half, guess, potential, speed2, nx; Barrier barrier; };

struct Sum {
  double value, carry;
  void add(double x) { kahan_add(value, carry, x); }
};

// Oblateness of body s acting on body t. False when there is nothing to add.
inline bool zonalTerm(const Step& q, const double* p, std::size_t s, std::size_t t, double* out) {
  const double reference = q.radius[s];
  if (reference == 0.0) return false;
  const double* axis = q.axes + 3 * s;
  const double length = std::sqrt(axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]);
  const double ex = axis[0] / length, ey = axis[1] / length, ez = axis[2] / length;
  const double dx = p[3 * t] - p[3 * s], dy = p[3 * t + 1] - p[3 * s + 1], dz = p[3 * t + 2] - p[3 * s + 2];
  const double r2 = dx * dx + dy * dy + dz * dz;
  if (r2 == 0.0) return false;
  const double r = std::sqrt(r2);
  if (!(r > reference)) return false;
  const double rx = dx / r, ry = dy / r, rz = dz / r;
  const double mu = std::max(-1.0, std::min(1.0, ex * rx + ey * ry + ez * rz));
  const double tx = ex - mu * rx, ty = ey - mu * ry, tz = ez - mu * rz;
  const double ratio = reference / r, ratio2 = ratio * ratio, ratio4 = ratio2 * ratio2;
  const double powers[3] = {ratio2, ratio4, ratio4 * ratio2};
  const double coefficients[3] = {q.j2[s], q.j4[s], q.j6[s]};
  const int orders[3] = {2, 4, 6};
  out[0] = out[1] = out[2] = 0.0;
  for (int k = 0; k < 3; ++k) {
    if (coefficients[k] == 0.0) continue;
    const LegendreValue l = legendre(orders[k], mu);
    const double scale = q.G * q.m[s] / r2 * coefficients[k] * powers[k];
    const double radial = (orders[k] + 1.0) * l.value;
    out[0] += scale * (radial * rx - l.derivative * tx);
    out[1] += scale * (radial * ry - l.derivative * ty);
    out[2] += scale * (radial * rz - l.derivative * tz);
  }
  return !(out[0] == 0.0 && out[1] == 0.0 && out[2] == 0.0);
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
      const double d2 = q.eih ? r2 : r2 + q.softening;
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
        const double* vs = v + 3 * j;
        const double* ns = w.nx.data() + 3 * j;
        const double nsv = -(dx * vs[0] + dy * vs[1] + dz * vs[2]) / r;
        const double projection = -(dx * (4.0 * vt[0] - 3.0 * vs[0]) + dy * (4.0 * vt[1] - 3.0 * vs[1]) +
                                    dz * (4.0 * vt[2] - 3.0 * vs[2])) / r;
        const double aBdotR = dx * ns[0] + dy * ns[1] + dz * ns[2];
        const double scalar = w.speed2[t] + 2.0 * w.speed2[j] -
            4.0 * (vt[0] * vs[0] + vt[1] * vs[1] + vt[2] * vs[2]) - 1.5 * nsv * nsv -
            4.0 * w.potential[t] - w.potential[j] + 0.5 * aBdotR;
        const double factor = q.G * q.m[j] * inv_c2 / r2;
        const double pull = 3.5 * q.G * q.m[j] * inv_c2 / r;
        sum[3 * t].add(factor * scalar * (dx / r) + factor * projection * (vt[0] - vs[0]) + pull * ns[0]);
        sum[3 * t + 1].add(factor * scalar * (dy / r) + factor * projection * (vt[1] - vs[1]) + pull * ns[1]);
        sum[3 * t + 2].add(factor * scalar * (dz / r) + factor * projection * (vt[2] - vs[2]) + pull * ns[2]);
      }
    }
  }
  for (std::size_t t = begin; t < end; ++t) {
    Sum extra[3]{};
    double term[3];
    if (q.zonal) {
      for (std::size_t s = 0; s < q.n; ++s) {
        if (s != t) {
          if (zonalTerm(q, p, s, t, term)) for (int k = 0; k < 3; ++k) extra[k].add(term[k]);
        } else if (q.radius[t] != 0.0) {
          // the reaction on an oblate body, worked out again here so no other thread writes to it
          for (std::size_t other = 0; other < q.n; ++other) {
            if (other == t || !zonalTerm(q, p, t, other, term)) continue;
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
  if (!q.zonal) return true;
  if (!std::isfinite(q.radius[i]) || q.radius[i] < 0.0 ||
      !std::isfinite(q.j2[i]) || !std::isfinite(q.j4[i]) ||
      !std::isfinite(q.j6[i])) return false;
  if (q.radius[i] == 0.0) return true;
  const double* a = q.axes + 3 * i;
  return q.m[i] > 0.0 && finite3(q.axes, 3 * i) &&
         (a[0] * a[0] + a[1] * a[1] + a[2] * a[2] > 0.0);
}

// A small-system/single-thread gate only. Per-body validation happens inside run().
// A team is useful as soon as at least two target bodies can be partitioned.
inline bool eligible(const Step& q) {
  return g_pool.size() >= 2 && q.n > 1;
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
  std::atomic<bool> inputsValid{true};
  g_pool.run(q.n, [&](std::size_t begin, std::size_t end) {
    bool localValid = true;
    for (std::size_t i = begin; i < end; ++i) {
      if (!validBody(q, i)) localValid = false;
    }
    if (!localValid) inputsValid.store(false, std::memory_order_relaxed);
    w.barrier.wait(parties);
    if (!inputsValid.load(std::memory_order_relaxed)) return;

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
        // Finish all reads of the old guesses before owners overwrite their ranges.
        w.barrier.wait(parties);
        for (std::size_t i = first; i < last; ++i) w.guess[i] = w.half[i] + q.h * 0.5 * q.a1[i];
        // The next Picard pass must see every updated velocity guess.
        w.barrier.wait(parties);
      }
      // The final EIH pass only refreshes acceleration; no later phase reads q.a1.
    }
    for (std::size_t i = first; i < last; ++i) q.v1[i] = w.guess[i];
  });
  return inputsValid.load(std::memory_order_relaxed);
}

}  // namespace team
#endif
