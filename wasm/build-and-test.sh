#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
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
  -sEXPORTED_FUNCTIONS='["_gravity_eih1pn_zonal","_gravity_eih1pn_zonal_rk4_step","_gravity_newtonian_zonal","_gravity_newtonian_zonal_kdk_step","_gravity_eih1pn_zonal_kdk_step","_malloc","_free"]'
  -sEXPORTED_RUNTIME_METHODS='["HEAPF64"]'
)

em++ gravity_core.cpp "${COMMON_FLAGS[@]}" -o dist/gravity-core.js
em++ gravity_core.cpp "${COMMON_FLAGS[@]}" -msimd128 -o dist-simd/gravity-core.js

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
