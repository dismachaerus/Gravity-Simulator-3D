// Verify that every dispatched thread receives its own non-overlapping body range.
#define GRAVITY_THREAD_POOL_TEST_HOOKS
#include "thread_pool.hpp"
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <mutex>
#include <set>
#include <thread>
#include <utility>
#include <vector>

static bool verify(std::size_t bodies, int configuredThreads,
                   const std::vector<std::size_t>& expectedSizes) {
  ThreadPool pool;
  pool.resize(configuredThreads);
  std::vector<std::pair<std::size_t, std::size_t>> ranges;
  std::vector<std::thread::id> ids;
  std::mutex recordMutex;

  pool.run(bodies, [&](std::size_t begin, std::size_t end) {
    std::lock_guard<std::mutex> lock(recordMutex);
    ranges.emplace_back(begin, end);
    ids.push_back(std::this_thread::get_id());
  });

  std::sort(ranges.begin(), ranges.end());
  const std::size_t expectedParts = expectedSizes.size();
  if (ranges.size() != expectedParts || ids.size() != expectedParts) {
    std::fprintf(stderr,
        "%zu bodies / %d threads: expected %zu callbacks, got %zu\n",
        bodies, configuredThreads, expectedParts, ranges.size());
    return false;
  }

  std::set<std::thread::id> distinctIds(ids.begin(), ids.end());
  if (distinctIds.size() != expectedParts) {
    std::fprintf(stderr,
        "%zu bodies / %d threads: %zu distinct compute threads for %zu ranges\n",
        bodies, configuredThreads, distinctIds.size(), expectedParts);
    return false;
  }

  std::vector<unsigned> ownership(bodies, 0);
  std::size_t expectedBegin = 0;
  for (std::size_t part = 0; part < expectedParts; ++part) {
    const std::size_t expectedEnd = expectedBegin + expectedSizes[part];
    if (ranges[part].first != expectedBegin || ranges[part].second != expectedEnd) {
      std::fprintf(stderr,
          "%zu bodies / %d threads: range %zu expected [%zu,%zu), got [%zu,%zu)\n",
          bodies, configuredThreads, part, expectedBegin, expectedEnd,
          ranges[part].first, ranges[part].second);
      return false;
    }
    for (std::size_t body = ranges[part].first; body < ranges[part].second; ++body) {
      ++ownership[body];
    }
    expectedBegin = expectedEnd;
  }

  if (expectedBegin != bodies ||
      std::any_of(ownership.begin(), ownership.end(),
                  [](unsigned count) { return count != 1; })) {
    std::fprintf(stderr,
        "%zu bodies / %d threads: ranges do not cover every body exactly once\n",
        bodies, configuredThreads);
    return false;
  }
  return true;
}


static bool verifyTargetedWorkerWakeups() {
  ThreadPool pool;
  pool.resize(64);
  std::atomic<int> callbacks{0};
  pool.run(4, [&](std::size_t begin, std::size_t end) {
    if (end > begin) callbacks.fetch_add(1, std::memory_order_relaxed);
  });
  const std::uint32_t workerWakes = pool.worker_wake_count();
  if (callbacks.load(std::memory_order_relaxed) != 4 || workerWakes != 3) {
    std::fprintf(stderr,
        "4-body job after creating 64 threads: expected 4 range callbacks / 3 worker wakes, got %d / %u\n",
        callbacks.load(std::memory_order_relaxed), workerWakes);
    return false;
  }
  return true;
}

int main() {
  bool ok = true;
  ok = verifyTargetedWorkerWakeups() && ok;

  // The user's required examples.
  ok = verify(32, 4, std::vector<std::size_t>{8, 8, 8, 8}) && ok;
  std::vector<std::size_t> oneEach(64, 1);
  ok = verify(64, 64, oneEach) && ok;

  // Small systems now use the same balanced partitioning rule.
  ok = verify(16, 4, std::vector<std::size_t>{4, 4, 4, 4}) && ok;
  std::vector<std::size_t> oneEachFor16(16, 1);
  ok = verify(16, 16, oneEachFor16) && ok;

  // Larger uneven systems remain fully covered, even with oversubscription.
  ok = verify(100, 4, std::vector<std::size_t>{25, 25, 25, 25}) && ok;
  std::vector<std::size_t> tenEachFor100(10, 10);
  ok = verify(100, 10, tenEachFor100) && ok;
  std::vector<std::size_t> sixtyFourFor100;
  for (std::size_t i = 0; i < 64; ++i) sixtyFourFor100.push_back(i < 36 ? 2 : 1);
  ok = verify(100, 64, sixtyFourFor100) && ok;

  // No empty partitions when more threads are selected than bodies.
  std::vector<std::size_t> oneEachFor32(32, 1);
  ok = verify(32, 64, oneEachFor32) && ok;

  // Uneven counts are balanced with the remainder assigned from the first thread.
  ok = verify(33, 4, std::vector<std::size_t>{9, 8, 8, 8}) && ok;
  ok = verify(64, 4, std::vector<std::size_t>{16, 16, 16, 16}) && ok;

  if (!ok) return 1;
  std::puts("Thread partition tests passed for 16, 32, 64 and 100 bodies; no gaps, overlaps or empty ranges.");
  return 0;
}
