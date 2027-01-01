# C++ / WebAssembly physics engine

This directory documents the C++17 physics core compiled to WebAssembly and used by the official browser application. The numerical kernel runs in a dedicated Worker. JavaScript owns the user interface and simulation orchestration, and provides the numerical reference implementation; production uses that JavaScript engine only as a startup fallback when the physics Worker cannot be created or Wasm fails before its first ready signal.

The official GitHub Pages application prefers the C++/WebAssembly Worker for both physics models. Its Simulation panel offers 8, 16, 32 or 64 KDK substeps per outer timestep, with 8 as the faster default. The selected count applies to Newtonian and EIH 1PN; EIH always performs exactly two final-kick Picard iterations at every substep. The dedicated JPL validation workflows explicitly use 64 substeps. GitHub Pages builds and tests the scalar and SIMD modules before deployment. JavaScript is used as the production fallback only if the physics Worker cannot be created or the initial Wasm module fails to reach its ready state. Once Wasm has reported ready, runtime freezes are handled by the Worker watchdog, which restarts the Wasm Worker and retries uncommitted steps; runtime freezes do not switch to JavaScript. If the watchdog exhausts its recovery attempts, the simulation pauses and reports the failure.

The physics thread selector controls the maximum native pool size, but the application caps the effective pool at one fewer than `navigator.hardwareConcurrency` (minimum one thread), and also caps it by body count. This deliberately leaves one reported logical processor available to the browser UI, camera input and canvas rendering when the device has more than one logical processor. The browser does not expose CPU affinity, so no Worker can be pinned to a particular core; the application reserves capacity rather than assigning a specific core.

## Implemented force and integration paths

### Newtonian KDK

- Pairwise Newtonian point-mass gravity.
- Newtonian pair-specific contact-radius softening when Merge on collision is disabled; EIH remains unsoftened.
- Newtonian-order exterior planetary J2/J4/J6 multipole acceleration, using the same reference radii, coefficients, inertial spin axes and source reaction as the JavaScript implementation.
- Velocity-Verlet / leapfrog kick-drift-kick integration.

### EIH 1PN KDK

The C++ core implements the velocity-dependent EIH 1PN point-mass acceleration and an implicit KDK second half-kick. For one substep of duration (h):

```text
v_half = v_n + (h/2) a(q_n, v_n)
q_next = q_n + h v_half
v_next = v_half + (h/2) a(q_next, v_next)
```

The last equation is implicit because the acceleration depends on the unknown final velocity. The kernel solves it with exactly **two fixed-point (Picard) iterations**, then refreshes acceleration at the accepted end state so the cache is consistent for the next substep.

The earlier classical EIH RK4 path remains available inside the C++ core as a reference implementation. The JavaScript EIH KDK implementation remains available as a reference and as the production fallback only for a Worker/Wasm startup failure before the first ready signal. A runtime stall after readiness does not select JavaScript; the watchdog restarts the Wasm Worker and retries uncommitted steps.

### Planetary harmonics and model scope

Both KDK paths can include the same Newtonian-order planetary J2/J4/J6 multipole increments. The combined EIH-plus-harmonics path is a **hybrid approximation**: EIH through 1PN for point-mass sources plus Newtonian-order axisymmetric planetary multipoles. It is not a complete post-Newtonian treatment of extended rotating bodies.

The model does not include post-Newtonian multipole coupling, spin-torque exchange, spin or pole precession, non-axisymmetric gravity, ring self-gravity or tides. The Newtonian multipole expansion is applied outside each source's reference radius and requires zero softening.

## Precision, memory and browser boundary

The implementation uses C++17 and double precision (float64 / WebAssembly f64). Builds disable unsafe fast-math and floating-point contraction to make numerical comparison with JavaScript clearer.

The JavaScript bridge in `wasm/bridge.js`:

- Exposes `advanceNewtonianSubstep` for one complete Newtonian KDK substep.
- Exposes `advanceEihKdkSubstep` for one complete implicit EIH KDK substep, using exactly two fixed-point iterations.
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

The Emscripten Docker image is used by the GitHub Pages build workflow to compile and test the scalar and SIMD modules before deployment. Simulator users do not need C++, Docker, Emscripten or a separate installation.

## Interactive browser test drive

The isolated page at [`wasm/test-drive.html`](test-drive.html) is a playable copy of the actual Gravity Simulator 3D interface: the 3D canvas, presets, camera, trails, body editing, collision controls and the existing user-facing tools are retained. Its test-only numerical-backend selector switches between the JavaScript reference engines and the C++/WebAssembly KDK engines.

In WebAssembly mode, this isolated test-drive page retains its fixed 64-substep configuration for repeatable backend testing; EIH uses two fixed-point iterations in the final kick. The production GitHub Pages application is separate and exposes the 8/16/32/64 KDK substep dropdown. The SIMD and scalar builds are selectable. The Solar System preset starts with all 55 moons; its available planetary J2/J4/J6 corrections remain enabled according to the preset. The page runs the simulator itself.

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
- Newtonian KDK compared with the JavaScript reference leapfrog KDK at 64 substeps.
- EIH point-mass RK4 as a retained comparison path.
- EIH KDK with exactly two Picard iterations, tested both with and without J2/J4/J6.
- Buffer reuse, acceleration-cache handling and invalid-input checks.

For the EIH KDK configurations, the adapter regression tests match the JavaScript orchestration of the same implicit final-kick scheme to the tested floating-point tolerance. These tests demonstrate agreement between two implementations of the same numerical scheme; they do not establish long-term accuracy against JPL or prove convergence.

## Completed five-year JPL validation

Both Newtonian and EIH 1PN C++/WebAssembly KDK engines have completed five-year comparisons against 62 JPL Horizons / NAIF SAT415 checkpoints over 1,826 days. The runs used the complete 64-body Solar System, 64 KDK substeps per outer timestep, four total compute threads and the eight planetary J2/J4/J6 source terms. EIH used exactly two final-kick Picard iterations. The comparison results, per-system barycentre residuals, source revisions and limitations are documented in the main [README](../README.md).

The EIH-plus-J2/J4/J6 model remains a hybrid approximation: EIH 1PN point-mass dynamics plus Newtonian-order planetary multipoles. It does not include post-Newtonian multipole coupling terms or spin evolution. The five-year comparisons do not establish kilometre-level accuracy for every moon or constitute a complete relativistic ephemeris.

## Current status and next steps

- The C++/WebAssembly numerical kernels and JavaScript bridge are implemented.
- Scalar and SIMD builds, adapter regression tests and production browser checks run in CI.
- Both Newtonian and EIH five-year JPL comparisons are complete; see the main README for exact results and caveats.
- The official GitHub Pages app prefers the C++/WebAssembly Worker and exposes 8, 16, 32 or 64 substeps (8 by default). EIH uses exactly two Picard iterations per substep. JavaScript fallback is reserved for Worker-creation or initial Wasm-initialization failure before the Worker reports ready. After readiness, runtime freezes are handled by watchdog-driven Wasm restarts; exhausted recovery pauses the simulation instead of switching integrators.
- The EIH + J2/J4/J6 path remains a hybrid approximation without PN multipole coupling or spin evolution.
- The 10× speed target remains an aspiration, not a measured result.
