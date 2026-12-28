# WebAssembly physics-core prototype

This directory is an isolated prototype for moving numerical calculations into
C++ compiled to WebAssembly. It does not modify the simulator interface, the
JavaScript physics engines, or the engine dispatcher.

## Implemented calculation paths

- Newtonian pairwise point-mass gravity, including the production softening
  convention when zonal gravity is disabled.
- Newtonian-order exterior planetary J2/J4/J6 multipole acceleration with the
  same reference radii, coefficients, inertial spin axes, and source reaction
  used by the current JavaScript implementation.
- EIH 1PN point-mass acceleration plus the same Newtonian-order J2/J4/J6
  increments. This is the current **hybrid approximation**, not a complete
  post-Newtonian treatment of extended multipole sources.
- A complete velocity-Verlet / leapfrog KDK substep inside C++.
- A complete classical RK4 substep inside C++ for velocity-dependent EIH.
- Reusable WebAssembly linear-memory buffers in the JavaScript bridge. The
  bridge transfers whole body arrays and makes one Wasm call per integration
  substep; JavaScript retains body objects and collision orchestration.

The implementation uses C++17 and double precision (float64 / WebAssembly
f64). The current build disables unsafe fast-math and floating-point
contraction to make numerical comparison with JavaScript clearer.

## Docker build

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

The Emscripten Docker image is a development/build dependency only. Simulator
users do not need C++, Docker, Emscripten, or any separate installation.

## JavaScript bridge

wasm/bridge.js exposes two UI-independent calls:

- advanceNewtonianSubstep: one complete Newtonian/KDK substep.
- advanceEihSubstep: one complete EIH/RK4 substep.

Both methods reuse allocated WebAssembly buffers, preserve valid acceleration
caches between substeps, update the existing JavaScript body objects in place,
and leave collision handling and rendering to JavaScript.

## Regression tests

The Docker workflow runs two Node.js test suites:

1. Direct C++/WebAssembly checks: the EIH Newtonian limit, exterior J2/J4/J6
   contributions, linear-momentum reaction, disabled-harmonics behavior,
   softening validation, and RK4 substep consistency.
2. Adapter comparisons against the actual, unchanged production JavaScript
   engines: Newtonian KDK and EIH RK4, each with point-mass gravity and with
   planetary J2/J4/J6 enabled. Four substeps are compared on the same initial
   body states and coefficients.

The most recent successful comparison reported a maximum absolute difference
of zero for both EIH paths and for Newtonian point-mass gravity; the Newtonian
harmonics path differed by approximately 1.1e-16 in one compared value.

## Scope and next validation

- No production code is switched to WebAssembly in this prototype.
- The application interface and existing JavaScript engines remain untouched.
- The production JavaScript implementation remains the reference and fallback.
- The full 64-body, 55-moon, five-year validation and a realistic end-to-end
  performance benchmark have not yet been completed on this WebAssembly core.
- The 10x performance goal is an aspiration, not a measured result.
- The combined EIH + J2/J4/J6 model includes no post-Newtonian multipole
  coupling terms, spin torque exchange, spin precession, non-axisymmetric
  fields, ring self-gravity, or tides.
