// g++ -std=c++17 -O2 -pthread team_step_test.cpp -o /tmp/team && /tmp/team
#include <cstdio>
#include <cstring>
#include <random>
#include <limits>
#include "gravity_core.cpp"
int main() {
  int failed = 0;
  for (int n : {1, 2, 3, 16, 31, 32, 54, 64, 127, 128, 129, 200}) for (int zonal : {0, 1}) for (int eih : {0, 1}) {
    std::mt19937 gen(n);
    std::uniform_real_distribution<double> u(-100, 100);
    std::vector<double> m(n), p(3 * n), v(3 * n), r(n, 0), j2(n, 0), j4(n, 0), j6(n, 0), axes(3 * n, 0);
    for (int i = 0; i < n; ++i) m[i] = i % 9 == 4 ? 0 : 1 + std::fabs(u(gen));
    for (double& q : p) q = u(gen);
    for (double& q : v) q = u(gen) / 50;
    for (int i = 0; i < 6 && i < n; ++i) { r[i] = 0.5; j2[i] = 0.01; j4[i] = -0.001; j6[i] = 0.0001; axes[3 * i + 1] = 0.3; axes[3 * i + 2] = 1; if (m[i] == 0) m[i] = 5; }
    std::vector<double> reference;
    for (int threads : {1, 2, 3, 4, 8, 16, 32, 64}) {
      if (gravity_set_threads(threads) != threads) {
        std::printf("thread configuration mismatch: n=%d requested=%d actual=%d\\n",
            n, threads, gravity_get_threads());
        ++failed;
        continue;
      }
      const std::uint32_t dispatchesBefore = gravity_get_parallel_dispatches();
      std::vector<double> x = p, y = v, a(3 * n, 0), x1(3 * n), y1(3 * n), a1(3 * n);
      for (int k = 0; k < 40; ++k) {
        const int status = eih
            ? gravity_eih1pn_zonal_kdk_step(n, 1e-3, 1, 300, 0, m.data(), x.data(), y.data(), r.data(), j2.data(), j4.data(), j6.data(), axes.data(), a.data(), k > 0, 2, x1.data(), y1.data(), a1.data(), zonal)
            : gravity_newtonian_zonal_kdk_step(n, 1e-3, 1, 0, m.data(), x.data(), y.data(), r.data(), j2.data(), j4.data(), j6.data(), axes.data(), a.data(), k > 0, x1.data(), y1.data(), a1.data(), zonal);
        if (status) { std::printf("status %d\n", status); return 1; }
        x = x1; y = y1; a = a1;
      }
      const std::uint32_t dispatches = gravity_get_parallel_dispatches() - dispatchesBefore;
      const std::uint32_t expectedDispatches = (n >= 2 && threads > 1) ? 40u : 0u;
      if (dispatches != expectedDispatches) {
        std::printf("whole-step dispatch mismatch: n=%d zonal=%d eih=%d threads=%d expected=%u actual=%u\\n",
            n, zonal, eih, threads, expectedDispatches, dispatches);
        ++failed;
      }
      std::vector<double> state = x;
      state.insert(state.end(), y.begin(), y.end());
      state.insert(state.end(), a.begin(), a.end());
      if (threads == 1) reference = state;
      else if (std::memcmp(state.data(), reference.data(), state.size() * sizeof(double))) {
        double worst = 0;
        for (std::size_t i = 0; i < state.size(); ++i) worst = std::max(worst, std::fabs(state[i] - reference[i]));
        std::printf("DIFFERS n=%d zonal=%d eih=%d threads=%d max %g\n", n, zonal, eih, threads, worst);
        ++failed;
      }

      std::vector<double> batchP(3 * n), batchV(3 * n), batchA(3 * n);
      const std::uint32_t batchBefore = gravity_get_parallel_dispatches();
      const int batchStatus = eih
          ? gravity_eih1pn_zonal_kdk_advance(n, 40, 1e-3, 1, 300, 0,
              m.data(), p.data(), v.data(), r.data(), j2.data(), j4.data(), j6.data(),
              axes.data(), a1.data(), 0, 2, batchP.data(), batchV.data(), batchA.data(), zonal)
          : gravity_newtonian_zonal_kdk_advance(n, 40, 1e-3, 1, 0,
              m.data(), p.data(), v.data(), r.data(), j2.data(), j4.data(), j6.data(),
              axes.data(), a1.data(), 0, batchP.data(), batchV.data(), batchA.data(), zonal);
      const std::uint32_t batchDispatches = gravity_get_parallel_dispatches() - batchBefore;
      const std::uint32_t expectedBatchDispatches = (n >= 2 && threads > 1) ? 1u : 0u;
      if (batchStatus != 0 || batchDispatches != expectedBatchDispatches) {
        std::printf("BATCH DISPATCH mismatch n=%d zonal=%d eih=%d threads=%d status=%d dispatches=%u\\n",
            n, zonal, eih, threads, batchStatus, batchDispatches);
        ++failed;
      }
      std::vector<double> batchState = batchP;
      batchState.insert(batchState.end(), batchV.begin(), batchV.end());
      batchState.insert(batchState.end(), batchA.begin(), batchA.end());
      if (batchStatus == 0 &&
          std::memcmp(batchState.data(), reference.data(), batchState.size() * sizeof(double))) {
        double worst = 0;
        for (std::size_t i = 0; i < batchState.size(); ++i) {
          worst = std::max(worst, std::fabs(batchState[i] - reference[i]));
        }
        std::printf("BATCH DIFFERS n=%d zonal=%d eih=%d threads=%d max %g\\n",
            n, zonal, eih, threads, worst);
        ++failed;
      }
    }
  }

  // With a manual multi-thread selection, invalid body data is checked by the
  // thread team even for small systems; no integration state is committed.
  {
    const int n = 32;
    std::vector<double> m(n, 1.0), p(3 * n, 0.0), v(3 * n, 0.0);
    std::vector<double> initial(3 * n, 0.0), x1(3 * n), y1(3 * n), a1(3 * n);
    for (int eih : {0, 1}) for (int badInput : {0, 1}) {
      for (int threads : {2, 4}) {
        gravity_set_threads(threads);
        m[0] = badInput == 0 ? std::numeric_limits<double>::quiet_NaN() : 1.0;
        initial[0] = badInput == 1 ? std::numeric_limits<double>::quiet_NaN() : 0.0;
        const std::uint32_t before = gravity_get_parallel_dispatches();
        const int status = eih
          ? gravity_eih1pn_zonal_kdk_step(n, 1e-3, 1, 300, 0, m.data(), p.data(), v.data(),
              nullptr, nullptr, nullptr, nullptr, nullptr, initial.data(), badInput == 1,
              2, x1.data(), y1.data(), a1.data(), 0)
          : gravity_newtonian_zonal_kdk_step(n, 1e-3, 1, 0, m.data(), p.data(), v.data(),
              nullptr, nullptr, nullptr, nullptr, nullptr, initial.data(), badInput == 1,
              x1.data(), y1.data(), a1.data(), 0);
        const std::uint32_t dispatches = gravity_get_parallel_dispatches() - before;
        const std::uint32_t expectedInvalidDispatches = threads > 1 ? 1u : 0u;
        if (status != 2 || dispatches != expectedInvalidDispatches) {
          std::printf("manual-thread validation mismatch: eih=%d badInput=%d threads=%d status=%d dispatches=%u\n",
              eih, badInput, threads, status, dispatches);
          ++failed;
        }
      }
    }
  }
  gravity_set_threads(1);
  std::printf("%d failing cases\n", failed);
  return failed != 0;
}
