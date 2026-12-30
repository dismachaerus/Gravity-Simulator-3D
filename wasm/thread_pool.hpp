// A small persistent pool: run(n, job) calls job(begin, end) on each thread and waits for all.
// Builds without WebAssembly threads stay single-threaded.
#pragma once
#if !defined(__EMSCRIPTEN__) || defined(__EMSCRIPTEN_PTHREADS__)
#define GRAVITY_THREADS 1
#include <atomic>
#include <cstdint>
#include <condition_variable>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

class ThreadPool {
 public:
  int size() const { return active_; }
  std::uint32_t parallel_dispatch_count() const {
    return parallel_dispatches_.load(std::memory_order_relaxed);
  }

  void resize(int threads) {
    if (threads < 1) threads = 1;
    const unsigned long start = generation_.load(std::memory_order_acquire);
    for (int k = static_cast<int>(workers_.size()) + 1; k < threads; ++k) {
      workers_.emplace_back([this, k, start] { loop(k, start); });
    }
    std::lock_guard<std::mutex> lock(mutex_);
    active_ = threads;
  }

  void run(std::size_t n,
           const std::function<void(std::size_t, std::size_t)>& job) {
    std::size_t parts = 1;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      parts = static_cast<std::size_t>(active_);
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
        generation_.fetch_add(1, std::memory_order_release);
      }
    }

    if (parts == 1) {
      job(0, n);
      return;
    }

    wake_.notify_all();
    job(0, n / parts);
    {
      std::unique_lock<std::mutex> lock(completion_mutex_);
      completion_.wait(lock, [this] {
        return left_.load(std::memory_order_acquire) == 0;
      });
    }
  }

  ~ThreadPool() { stop(); }

 private:
  void loop(int k, unsigned long seen) {
    for (;;) {
      std::unique_lock<std::mutex> lock(mutex_);
      wake_.wait(lock, [&] {
        return quit_ || generation_.load(std::memory_order_acquire) != seen;
      });
      if (quit_) return;

      seen = generation_.load(std::memory_order_acquire);
      const std::size_t n = n_;
      const std::size_t parts = job_parts_;
      if (static_cast<std::size_t>(k) >= parts) continue;
      const auto* job = &job_;

      lock.unlock();
      (*job)(n * static_cast<std::size_t>(k) / parts,
             n * static_cast<std::size_t>(k + 1) / parts);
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
    wake_.notify_all();
    for (auto& worker : workers_) {
      if (worker.joinable()) worker.join();
    }
    workers_.clear();
  }

  std::vector<std::thread> workers_;
  std::mutex mutex_;
  std::condition_variable wake_;
  std::mutex completion_mutex_;
  std::condition_variable completion_;
  std::atomic<unsigned long> generation_{0};
  std::atomic<int> left_{0};
  std::atomic<std::uint32_t> parallel_dispatches_{0};
  std::function<void(std::size_t, std::size_t)> job_;
  std::size_t n_ = 0;
  std::size_t job_parts_ = 1;
  int active_ = 1;
  bool quit_ = false;
};
#endif
