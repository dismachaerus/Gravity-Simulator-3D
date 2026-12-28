#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
mkdir -p dist

em++ gravity_core.cpp \
  -std=c++17 \
  -O3 \
  -fno-fast-math \
  -ffp-contract=off \
  -Wall -Wextra -Werror \
  -sWASM=1 \
  -sMODULARIZE=1 \
  -sEXPORT_NAME=createGravityWasm \
  -sENVIRONMENT=web,node \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS='["_gravity_eih1pn_zonal","_gravity_eih1pn_zonal_rk4_step","_gravity_newtonian_zonal","_gravity_newtonian_zonal_kdk_step","_malloc","_free"]' \
  -sEXPORTED_RUNTIME_METHODS='["HEAPF64"]' \
  -o dist/gravity-core.js

node smoke_test.cjs
node adapter_test.cjs
node benchmark_64body.cjs
