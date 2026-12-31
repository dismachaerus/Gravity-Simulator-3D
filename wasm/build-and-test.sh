#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
node ../ui/cpu-threads.test.cjs
node worker-client-test.cjs
mkdir -p dist dist-simd

COMMON_FLAGS=(
  -std=c++17
  -O3
  -fno-fast-math
  -ffp-contract=off
  -Wall
  -Wextra
  -Werror
  -sWASM=1
  -sMODULARIZE=1
  -sEXPORT_NAME=createGravityWasm
  -sENVIRONMENT=web,node
  -sALLOW_MEMORY_GROWTH=1
  -sEXPORTED_FUNCTIONS='["_gravity_eih1pn_zonal","_gravity_eih1pn_zonal_rk4_step","_gravity_newtonian_zonal","_gravity_newtonian_zonal_kdk_step","_gravity_eih1pn_zonal_kdk_step","_gravity_newtonian_zonal_kdk_advance","_gravity_eih1pn_zonal_kdk_advance","_gravity_set_threads","_gravity_get_threads","_gravity_get_parallel_dispatches","_malloc","_free"]'
  -sEXPORTED_RUNTIME_METHODS='["HEAPF64"]'
)

em++ gravity_core.cpp "${COMMON_FLAGS[@]}" -o dist/gravity-core.js
em++ gravity_core.cpp "${COMMON_FLAGS[@]}" -msimd128 -o dist-simd/gravity-core.js

# Verify exact body ownership for the caller plus every selected worker.
em++ thread_pool_partition_test.cpp -std=c++17 -O2 -pthread \
  -sPTHREAD_POOL_SIZE=63 -sENVIRONMENT=node -sEXIT_RUNTIME=1 \
  -o /tmp/gravity-thread-pool-partition-test.js
node /tmp/gravity-thread-pool-partition-test.js
em++ team_step_test.cpp -std=c++17 -O2 -pthread \
  -sPTHREAD_POOL_SIZE=63 -sENVIRONMENT=node -sEXIT_RUNTIME=1 \
  -o /tmp/gravity-team-step-test.js
node /tmp/gravity-team-step-test.js

# Multicore build (needs a cross-origin isolated page)
mkdir -p dist-mt
em++ gravity_core.cpp "${COMMON_FLAGS[@]}" -msimd128 -pthread -Wno-pthreads-mem-growth -sENVIRONMENT=web,worker,node \
  -sPTHREAD_POOL_SIZE="Math.max(1,Math.min(63,((typeof self!=='undefined'&&self.__GRAVITY_THREADS_REQUESTED)||2)-1))" -o dist-mt/gravity-core.js

# When the glue is imported into physics-worker.js, Emscripten's _scriptName
# points at that wrapper. Pthread workers must load the actual Wasm glue module.
# Use the documented Module.mainScriptUrlOrBlob override in browser Workers;
# retain __filename for Node.js worker_threads.
node <<'NODE'
const fs = require("node:fs");
const path = "dist-mt/gravity-core.js";
const source = fs.readFileSync(path, "utf8");
const needle = "var pthreadMainJs=_scriptName;";
const replacement = 'var pthreadMainJs=ENVIRONMENT_IS_NODE?_scriptName:(Module["mainScriptUrlOrBlob"]||_scriptName);';
const count = source.split(needle).length - 1;
if (count !== 1) {
  throw new Error("Expected exactly one Emscripten pthread worker URL initializer; found " + count);
}
fs.writeFileSync(path, source.replace(needle, replacement));
console.log("Patched Emscripten pthread worker URL to use Module.mainScriptUrlOrBlob.");
NODE
node mt_test.cjs

for variant in scalar simd; do
  if [[ "$variant" == "scalar" ]]; then
    module="./dist/gravity-core.js"
    folder="dist"
  else
    module="./dist-simd/gravity-core.js"
    folder="dist-simd"
  fi
  echo "=== Testing ${variant} WebAssembly build ==="
  WASM_MODULE="$module" node smoke_test.cjs
  WASM_MODULE="$module" node adapter_test.cjs
  WASM_MODULE="$module" WASM_FOLDER="$folder" node worker_test.cjs
  if [[ "${RUN_BENCHMARKS:-1}" == "1" ]]; then
    WASM_MODULE="$module" WASM_VARIANT="$variant" node benchmark_64body.cjs
  else
    echo "Skipping optional 64-body performance benchmark."
  fi
done
