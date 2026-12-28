# WebAssembly physics-core prototype

This directory is an isolated prototype for moving numerical calculations into
C++ compiled to WebAssembly. It does not modify the simulator interface, the
JavaScript physics engines, or the engine dispatcher.

## First implementation slice

- C++17 calculation core using double precision (float64 / WebAssembly f64).
- EIH 1PN point-mass acceleration.
- The same Newtonian-order exterior J2/J4/J6 acceleration increments used by
  the current JavaScript hybrid validation model.
- A complete single-substep classical RK4 integrator inside C++ so JavaScript
  can make one Wasm call per substep, leaving room for JavaScript collision
  handling between substeps.
- Structure-of-arrays scalar inputs and interleaved XYZ vectors through a
  compact C ABI. A later JavaScript adapter can transfer typed arrays in bulk.
- Docker-based pinned Emscripten build and Node.js smoke tests.

This implements the existing **hybrid approximation**: EIH through 1PN for
point-mass gravity plus Newtonian-order planetary zonal multipoles. It does not
include post-Newtonian multipole coupling terms, spin torque exchange, spin
precession, non-axisymmetric fields, ring self-gravity, or tides.

The application interface and existing JavaScript engines remain untouched.
This first slice includes the RK4 substep, but not the production JavaScript
adapter or collision orchestration. No application engine has been switched
to WebAssembly.

## Build with Docker

Run from the repository root:

~~~sh
docker build -t gravity-simulator-wasm ./wasm
docker run --rm \
  -v "$PWD:/workspace" \
  -w /workspace/wasm \
  gravity-simulator-wasm bash ./build-and-test.sh
~~~

The build produces:

- wasm/dist/gravity-core.js
- wasm/dist/gravity-core.wasm

The smoke test checks the Newtonian limit of EIH at a very large speed of
light, non-zero exterior zonal corrections, the zonal translational reaction,
the disabled-harmonics path, the zero-softening restriction, zero-force RK4
drift, and agreement between the in-Wasm RK4 substep and JavaScript-stage
orchestration.

## C ABI

The exported acceleration function gravity_eih1pn_zonal accepts:

- body count, G, c, and softening;
- masses as an N-element float64 array;
- positions and velocities as interleaved XYZ float64 arrays;
- zonal reference radii and J2/J4/J6 arrays;
- spin axes as interleaved XYZ float64 values;
- an interleaved XYZ output acceleration array;
- a flag enabling or disabling zonal gravity.

The exported integration function gravity_eih1pn_zonal_rk4_step accepts the
same state and model arrays plus one positive substep duration, and returns
the accepted positions, velocities, and final acceleration cache. This lets
the eventual JavaScript adapter call once per RK4 substep, so the four RK4
stages and final acceleration refresh remain inside WebAssembly.

Both functions return zero on success and a non-zero status on invalid input,
unsupported softening, or internal failure. All pointers refer to WebAssembly
linear memory and are intended to be populated through typed-array views by
the future JavaScript adapter.

## Accuracy and performance policy

- Keep physical state and force calculations in 64-bit floating point.
- Do not use -ffast-math; the build explicitly disables it.
- Disable floating-point contraction in this initial comparison build so
  compiler-generated fused operations do not obscure JS/Wasm equivalence tests.
- Do not switch production code to WebAssembly in this prototype.
- Keep the production JavaScript engine as reference and fallback until a
  full-model benchmark demonstrates acceptable numerical agreement and a
  meaningful end-to-end speed improvement.

The 10x speed goal is an aspiration, not a measured result. The first proper
benchmark must separate compute time from JavaScript/Wasm bridge and memory-copy
costs.
