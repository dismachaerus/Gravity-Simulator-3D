# C++ / WebAssembly physics-core prototype

This directory contains a C++17 physics core compiled to WebAssembly. It is a development prototype for accelerating the simulator's numerical integration paths; the production application continues to use JavaScript for its live engine.

The live browser application uses JavaScript Newtonian KDK (64 substeps) and JavaScript EIH 1PN implicit KDK (8 substeps, with two or three final-kick Picard iterations). The C++/WebAssembly paths below are implemented and tested through a standalone JavaScript bridge, but have not yet been connected to the application's engine selector.

## Implemented force and integration paths

### Newtonian KDK

- Pairwise Newtonian point-mass gravity.
- The production softening convention when zonal gravity is disabled.
- Newtonian-order exterior planetary J2/J4/J6 multipole acceleration, using the same reference radii, coefficients, inertial spin axes and source reaction as the JavaScript implementation.
- Velocity-Verlet / leapfrog kick-drift-kick integration.

### EIH 1PN KDK

The C++ core implements the velocity-dependent EIH 1PN point-mass acceleration and an implicit KDK second half-kick. For one substep of duration (h):

```text
v_half = v_n + (h/2) a(q_n, v_n)
q_next = q_n + h v_half
v_next = v_half + (h/2) a(q_next, v_next)
```

The last equation is implicit because the acceleration depends on the unknown final velocity. The prototype solves it with either **two or three fixed-point (Picard) iterations**, then refreshes acceleration at the accepted end state so the cache is consistent for the next substep.

The earlier classical EIH RK4 path remains available inside the C++ core as a reference and comparison implementation. The live JavaScript EIH engine now uses the implicit KDK method described above.

### Planetary harmonics and model scope

Both KDK paths can include the same Newtonian-order planetary J2/J4/J6 multipole increments. The combined EIH-plus-harmonics path is a **hybrid approximation**: EIH through 1PN for point-mass sources plus Newtonian-order axisymmetric planetary multipoles. It is not a complete post-Newtonian treatment of extended rotating bodies.

The model does not include post-Newtonian multipole coupling, spin-torque exchange, spin or pole precession, non-axisymmetric gravity, ring self-gravity or tides. The Newtonian multipole expansion is applied outside each source's reference radius and requires zero softening.

## Precision, memory and browser boundary

The implementation uses C++17 and double precision (float64 / WebAssembly f64). Builds disable unsafe fast-math and floating-point contraction to make numerical comparison with JavaScript clearer.

The JavaScript bridge in `wasm/bridge.js`:

- Exposes `advanceNewtonianSubstep` for one complete Newtonian KDK substep.
- Exposes `advanceEihKdkSubstep` for one complete implicit EIH KDK substep, accepting two or three fixed-point iterations.
- Retains `advanceEihSubstep` as the earlier EIH RK4 comparison path.
- Reuses allocated WebAssembly linear-memory buffers and updates existing JavaScript body objects in place.
- Leaves collision handling, the application interface and rendering to JavaScript.

The intended boundary is one WebAssembly call per integration substep, not one call per force pair. JavaScript continues to orchestrate the application around the numerical kernel.

## Build and test

Run from the repository root:

```sh
docker build -t gravity-simulator-wasm ./wasm
docker run --rm \
  -v "$PWD:/workspace" \
  -w /workspace/wasm \
  gravity-simulator-wasm bash ./build-and-test.sh
```

The build produces two variants:

- Scalar fallback: `wasm/dist/gravity-core.js` and `gravity-core.wasm`.
- SIMD candidate: `wasm/dist-simd/gravity-core.js` and `gravity-core.wasm`.

The Emscripten Docker image is a development/build dependency. Simulator users will not need C++, Docker, Emscripten or a separate installation when a validated WebAssembly build is eventually included in the browser application.

## Interactive browser test drive

The isolated page at [`wasm/test-drive.html`](test-drive.html) is a playable copy of the actual Gravity Simulator 3D interface: the 3D canvas, presets, camera, trails, body editing, collision controls and the existing user-facing tools are retained. Its test-only numerical-backend selector switches between the JavaScript reference engines and the C++/WebAssembly KDK engines.

In WebAssembly mode, Newtonian gravity uses 64 KDK substeps by default. EIH 1PN uses 8 KDK substeps, with two or three fixed-point iterations in the final kick; the EIH substep count is fixed at 8 on the test-drive page. The SIMD and scalar builds are selectable. The Solar System preset starts with all 55 moons; its available planetary J2/J4/J6 corrections remain enabled according to the preset. The page runs the simulation itself; it is no longer a benchmark dashboard.

The [downloadable simulator-test workflow](../.github/workflows/wasm-test-drive.yml) builds both Wasm variants in the pinned Docker image, runs numerical tests and opens the actual simulator in Chromium before packaging the complete page and its required assets. After that workflow succeeds:

1. Open its GitHub Actions run and download the `gravity-simulator-wasm-test-drive` artifact.
2. Extract the ZIP to a normal folder.
3. Double-click `wasm\\Open-Test-Drive.cmd`.
4. The browser opens `http://127.0.0.1:8765/wasm/test-drive.html`.

You do not need Docker, C++, Emscripten, Node.js or Python installed on your PC to use the package. The helper server listens only on `127.0.0.1:8765`; it serves local files so the browser can load WebAssembly with the correct MIME type. This test copy is separate from the production application and does not change the live website or production defaults.

## Regression tests

The CI workflow compiles both scalar and SIMD variants and tests the C++/WebAssembly bridge against JavaScript reference implementations using identical initial states and physical constants.

Coverage includes:

- Newtonian point-mass and Newtonian + J2/J4/J6 force paths.
- Newtonian KDK compared with the production JavaScript leapfrog KDK at 64 substeps.
- EIH point-mass RK4 as a retained comparison path.
- EIH KDK with two and three Picard iterations, each tested both with and without J2/J4/J6.
- Buffer reuse, acceleration-cache handling and invalid-input checks.

For the EIH KDK configurations, the adapter regression tests match the JavaScript orchestration of the same implicit final-kick scheme to the tested floating-point tolerance. These tests demonstrate agreement between two implementations of the same numerical scheme; they do not establish long-term accuracy against JPL or prove convergence.

## Historical 64-substep high-resolution benchmark

A real-Chromium high-resolution benchmark was completed on a GitHub-hosted Linux runner using headless Chromium 161. It used the full 64-body production Solar System configuration (Sun, 8 planets and all 55 moons), all eight planetary harmonic sources, 1,000 outer steps, 100 warm-up outer steps, an outer timestep of 0.01 and **64 KDK substeps for both Newtonian and EIH**. This is a historical high-resolution workload, not the intended live EIH setting of 8 substeps.

Measured WebAssembly speed ratios relative to the JavaScript implementation of the same scheme:

| Model | Scalar Wasm | SIMD Wasm |
|---|---:|---:|
| Newtonian KDK + J2/J4/J6 | 1.58× | 1.63× |
| EIH KDK, 2 Picard iterations + J2/J4/J6 | 2.16× | 2.19× |
| EIH KDK, 3 Picard iterations + J2/J4/J6 | 2.18× | 2.14× |

For the same 1,000-step benchmark, the maximum JavaScript/WebAssembly final-state differences were:

| Model | Maximum absolute difference | Maximum relative difference |
|---|---:|---:|
| Newtonian KDK | 1.361e-6 | 5.734e-8 |
| EIH KDK (2 iterations) | 7.105e-15 | 5.600e-16 |
| EIH KDK (3 iterations) | 7.105e-15 | 5.600e-16 |

Differences are in simulator state units, not kilometres. The comparison checks that the WebAssembly implementation reproduces the same JavaScript KDK scheme; it is **not** a JPL accuracy measurement.

These are single-run CI measurements, not guaranteed speedups on a user's computer. The runner's CPU, browser build, operating system, thermal state and background load affect timings. Representative desktop hardware still needs to be benchmarked before choosing a default WebAssembly variant. SIMD performance should also be checked on more than one device.

The benchmark's 8-versus-64 EIH comparison is included as a timestep-resolution sensitivity measurement. It should not be mistaken for an error against an external ephemeris or a proof that either resolution has converged.

[View the completed 64-substep Chromium benchmark and CI logs](https://github.com/ifaac/Gravity-Simulator-3D/actions/runs/52361578635).

## Five-year JPL validation

A separate five-year high-resolution validation workflow has been added for the C++/WebAssembly KDK engine. It uses the immutable JPL Horizons / NAIF reference checkpoints from the existing five-year validation dataset and runs three independent full-system configurations. Its 64-substep EIH cases are diagnostic high-resolution runs; the intended live EIH configuration remains 8 substeps:

1. Newtonian KDK, 64 substeps, with J2/J4/J6.
2. EIH 1PN KDK, 64 substeps, with two Picard iterations and J2/J4/J6.
3. EIH 1PN KDK, 64 substeps, with three Picard iterations and J2/J4/J6.

Every case retains all 64 bodies: the Sun, all 8 planets and all 55 moons. The workflow builds the Wasm modules first, then runs the three five-year configurations as separate matrix jobs. It saves checkpoint-by-checkpoint progress, per-body position and velocity errors, and final summaries as workflow artifacts, including partial results if a long-running job is interrupted.

**No completed five-year JPL result is available yet.** The first C++/WebAssembly workflow successfully built and tested the scalar and SIMD modules, but the three validation jobs stopped before simulation because the shell-variable interpolation in the JPL reference-artifact URL was escaped, producing an invalid download URL. That workflow definition has now been corrected and the new run must complete before we can report any five-year errors. Until then, this backend remains experimental and must not replace the production JavaScript integrators.

[Open the five-year WebAssembly KDK validation workflow](https://github.com/ifaac/Gravity-Simulator-3D/actions/runs/52363265365).

## Current status and next steps

- The C++/WebAssembly numerical kernels and JavaScript bridge are implemented.
- Scalar and SIMD builds and the adapter regression tests have passed in CI.
- The 64-substep Chromium benchmark has completed for the full 64-body, 55-moon system.
- The five-year JPL workflow is configured for Newtonian KDK and EIH KDK with both supported iteration counts; final results are still pending.
- The production app continues to use JavaScript. Newtonian uses 64-substep KDK; EIH uses 8-substep implicit KDK with two or three Picard iterations. The C++/WebAssembly backend remains separate from the production engine selector.
- The EIH + J2/J4/J6 path remains a hybrid approximation without PN multipole coupling or spin evolution.
- The 10× speed target remains an aspiration, not a measured result.
