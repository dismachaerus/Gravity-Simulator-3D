// g++ -std=c++17 -O2 -pthread wasm/eih_threads_test.cpp -o /tmp/eih && /tmp/eih
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <random>
#include "gravity_core.cpp"
int main() {
  std::mt19937 gen(1);
  std::uniform_real_distribution<double> u(-100.0, 100.0);
  int failures = 0;
  for (int n : {1, 2, 3, 9, 16, 31, 32, 64, 127, 128, 129, 200}) {
    std::vector<double> m(n), p(3 * n), v(3 * n), zero(n, 0.0), axes(3 * n, 0.0), ref(3 * n), out(3 * n);
    for (int i = 0; i < n; ++i) m[i] = i % 7 == 3 ? 0.0 : 1.0 + std::fabs(u(gen));
    for (double& q : p) q = u(gen);
    for (double& q : v) q = u(gen) / 20.0;
    for (int model = 0; model < 2; ++model) {
    auto eval = [&](std::vector<double>& a) {
      if (model) return gravity_newtonian_zonal(n, 1.0, 0.01, m.data(), p.data(), zero.data(),
          zero.data(), zero.data(), zero.data(), axes.data(), a.data(), 0, nullptr, 0);
      return gravity_eih1pn_zonal(n, 1.0, 200.0, 0.0, m.data(), p.data(), v.data(), zero.data(),
          zero.data(), zero.data(), zero.data(), axes.data(), a.data(), 0);
    };
    gravity_set_threads(1);
    if (eval(ref) != 0) { std::printf("status error\n"); return 1; }
    for (int threads : {2, 3, 4, 8, 16, 32, 64}) {
      std::printf("testing model=%s n=%d threads=%d\n",
          model ? "Newtonian" : "EIH", n, threads);
      std::fflush(stdout);
      if (gravity_set_threads(threads) != threads) {
        std::printf("thread configuration mismatch: requested=%d actual=%d\\n",
            threads, gravity_get_threads());
        ++failures;
        break;
      }
      for (int repeat = 0; repeat < 20; ++repeat) {
        const std::uint32_t dispatchesBefore = gravity_get_parallel_dispatches();
        if (eval(out) != 0) { std::printf("status error for model=%s n=%d threads=%d\\n", model ? "Newtonian" : "EIH", n, threads); return 1; }
        const bool dispatched = gravity_get_parallel_dispatches() != dispatchesBefore;
        if (dispatched != (n >= 2)) {
          std::printf("manual dispatch eligibility mismatch: model=%s n=%d threads=%d dispatched=%d\\n",
              model ? "Newtonian" : "EIH", n, threads, dispatched ? 1 : 0);
          ++failures;
          break;
        }
        if (std::memcmp(ref.data(), out.data(), ref.size() * sizeof(double)) != 0) {
          std::size_t first = 0;
          while (first < ref.size() && std::memcmp(&ref[first], &out[first], sizeof(double)) == 0) ++first;
          std::printf("mismatch: model=%s n=%d threads=%d repeat=%d component=%zu reference=%.17g threaded=%.17g\\n",
              model ? "Newtonian" : "EIH", n, threads, repeat, first,
              first < ref.size() ? ref[first] : 0.0, first < out.size() ? out[first] : 0.0);
          ++failures; break;
        }
      }
    }
    }
  }
  std::printf(failures ? "FAILED: %d cases differ\n" : "EIH and Newtonian: 2-64 threads are bit-identical to 1 thread (%d differences)\n", failures);
  return failures != 0;
}
