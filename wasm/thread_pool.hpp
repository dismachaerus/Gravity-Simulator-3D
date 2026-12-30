// A persistent pool: the caller and each worker own one disjoint body range.
// Builds without WebAssembly threads stay single-threaded.
#pragma once
#if !defined(__EMSCRIPTEN__) || defined(__EMSCRIPTEN_PTHREADS__)
#define GRAVITY_THREADS 1
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <condition_variable>
#include <functional>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

class ThreadPool {
 private:
  struct WorkerSignal {
    std::condition_variable wake;
    std::atomic<unsigned long> generation{0};
  };

 public:
  int size() const { return active_; }
  std::uint32_t parallel_dispatch_count() const {
    return parallel_dispatches_.load(std::memory_order_relaxed);
  }
#ifdef GRAVITY_THREAD_POOL_TEST_HOOKS
  std::uint32_t worker_wake_count() const {
    return worker_wakes_.load(std::memory_order_relaxed);
  }
#endif

  // Divide [0, n) into near-equal, contiguous ranges. The first 'remainder'
  // threads receive one additional body. For example, 32/4 gives four
  // ranges of 8, and 64/64 gives 64 ranges of 1.
  static void partition_range(std::size_t n, std::size_t parts,
                              std::size_t part,
                              std::size_t& begin, std::size_t& end) {
    if (parts == 0 || part >= parts) {
      begin = end = 0;
      return;
    }
    const std::size_t base = n / parts;
    const std::size_t remainder = n % parts;
    begin = part * base + std::min(part, remainder);
    end = begin + base + (part < remainder ? 1 : 0);
  }

  void resize(int threads) {
    if (threads < 1) threads = 1;
    const unsigned long start = generation_.load(std::memory_order_acquire);
    for (int k = static_cast<int>(workers_.size()) + 1; k < threads; ++k) {
      auto signal = std::make_unique<WorkerSignal>();
      signal->generation.store(start, std::memory_order_relaxed);
      auto* signalPtr = signal.get();
      worker_signals_.push_back(std::move(signal));
      workers_.emplace_back([this, k, start, signalPtr] { loop(k, start, signalPtr); });
    }
    std::lock_guard<std::mutex> lock(mutex_);
    active_ = threads;
  }

  void run(std::size_t n,
           const std::function<void(std::size_t, std::size_t)>& job) {
    std::size_t parts = 1;
    unsigned long jobGeneration = 0;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      // Never schedule empty body ranges. When there are more configured
      // threads than bodies, use one thread per body at most.
      parts = std::min<std::size_t>(
          static_cast<std::size_t>(active_), std::max<std::size_t>(1, n));
      if (parts > 1) {
        parallel_dispatches_.fetch_add(1, std::memory_order_relaxed);
        // Own the callable for the whole generation; worker threads never
        // retain a pointer to the caller's temporary std::function.
        job_ = job;
        n_ = n;
        // Bind the partition count to this generation. resize() may change
        // active_ while an inactive worker is still waking for this job.
        job_parts_ = parts;
        left_.store(static_cast<int>(parts - 1), std::memory_order_release);
        jobGeneration = generation_.fetch_add(1, std::memory_order_acq_rel) + 1;
      }
    }

    if (parts == 1) {
      job(0, n);
      return;
    }

    // Each worker has its own condition variable. Wake only those workers
    // assigned a non-empty range; notify_all() would wake dormant workers too.
    for (std::size_t worker = 0; worker + 1 < parts; ++worker) {
      worker_signals_[worker]->generation.store(jobGeneration, std::memory_order_release);
      worker_signals_[worker]->wake.notify_one();
    }
    std::size_t begin = 0, end = 0;
    partition_range(n, parts, 0, begin, end);
    job(begin, end);
    {
      std::unique_lock<std::mutex> lock(completion_mutex_);
      completion_.wait(lock, [this] {
        return left_.load(std::memory_order_acquire) == 0;
      });
    }
  }

  ~ThreadPool() { stop(); }

 private:
  void loop(int k, unsigned long seen, WorkerSignal* signal) {
    for (;;) {
      std::unique_lock<std::mutex> lock(mutex_);
      signal->wake.wait(lock, [&] {
        return quit_ || signal->generation.load(std::memory_order_acquire) != seen;
      });
      if (quit_) return;
#ifdef GRAVITY_THREAD_POOL_TEST_HOOKS
      worker_wakes_.fetch_add(1, std::memory_order_relaxed);
#endif

      seen = signal->generation.load(std::memory_order_acquire);
      const std::size_t n = n_;
      const std::size_t parts = job_parts_;
      if (static_cast<std::size_t>(k) >= parts) continue;
      const auto* job = &job_;

      lock.unlock();
      std::size_t begin = 0, end = 0;
      partition_range(n, parts, static_cast<std::size_t>(k), begin, end);
      (*job)(begin, end);
      bool lastWorker = false;
      {
        // Pair the predicate update with the wait mutex so the final wake-up
        // cannot be lost between the caller checking left_ and sleeping.
        std::lock_guard<std::mutex> doneLock(completion_mutex_);
        lastWorker = left_.fetch_sub(1, std::memory_order_acq_rel) == 1;
      }
      if (lastWorker) completion_.notify_one();
    }
  }

  void stop() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      quit_ = true;
    }
    for (auto& signal : worker_signals_) signal->wake.notify_all();
    for (auto& worker : workers_) {
      if (worker.joinable()) worker.join();
    }
    workers_.clear();
    worker_signals_.clear();
  }

  std::vector<std::thread> workers_;
  std::vector<std::unique_ptr<WorkerSignal>> worker_signals_;
  std::mutex mutex_;
  std::mutex completion_mutex_;
  std::condition_variable completion_;
  std::atomic<unsigned long> generation_{0};
  std::atomic<int> left_{0};
  std::atomic<std::uint32_t> parallel_dispatches_{0};
#ifdef GRAVITY_THREAD_POOL_TEST_HOOKS
  std::atomic<std::uint32_t> worker_wakes_{0};
#endif
  std::function<void(std::size_t, std::size_t)> job_;
  std::size_t n_ = 0;
  std::size_t job_parts_ = 1;
  int active_ = 1;
  bool quit_ = false;
};
#endif
