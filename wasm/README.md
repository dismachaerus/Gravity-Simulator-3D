# WebAssembly physics-core prototype

This is an isolated prototype for moving numerical calculations into C++
compiled to WebAssembly. It does not modify the simulator interface, the
production JavaScript physics engines, or the engine dispatcher.

## Implemented calculation paths

- Newtonian pairwise point-mass gravity, including the production softening
  convention when zonal gravity is disabled.
- Newtonian-order exterior planetary J2/J4/J6 multipole acceleration with the
  same reference radii, coefficients, inertial spin axes, and source reaction
  used by the current JavaScript implementation.
- EIH 1PN point-mass acceleration plus the same Newtonian-order J2/J4/J6
  increments. This is the current hybrid approximation, not a complete
  post-Newtonian treatment of extended multipole sources.
- Newtonian velocity-Verlet / leapfrog KDK with the 64-substep configuration
  used by the current prototype benchmark.
- A velocity-dependent EIH 1PN KDK step with an implicit final half-kick:
  v_next = v_half + (h/2) a(q_next, v_next). The final kick is solved with
  either two or three fixed-point iterations, followed by an acceleration
  refresh at the accepted state.
- The previous classical EIH RK4 path remains available as a reference and
  comparison implementation; it has not been replaced in the simulator.
- Reusable WebAssembly linear-memory buffers in the JavaScript bridge. The
  bridge transfers whole body arrays and makes one Wasm call per integration
  substep; JavaScript retains body objects and collision orchestration.
- Reusable C++ force/integrator scratch buffers. The EIH calculation caches
  pair geometry and potentials in a single pass, then evaluates both directed
  1PN accelerations from each unordered pair.

The implementation uses C++17 and double precision (float64 / WebAssembly
f64). Builds disable unsafe fast-math and floating-point contraction to make
numerical comparison with JavaScript clearer.

## Docker build

Run from the repository root:

~~~sh
docker build -t gravity-simulator-wasm ./wasm
docker run --rm \
  -v "$PWD:/workspace" \
  -w /workspace/wasm \
  gravity-simulator-wasm bash ./build-and-test.sh
~~~

The build creates two experimental variants:

- Scalar fallback: wasm/dist/gravity-core.js and gravity-core.wasm.
- SIMD candidate: wasm/dist-simd/gravity-core.js and gravity-core.wasm.

The Emscripten Docker image is a development/build dependency only. Simulator
users do not need C++, Docker, Emscripten, or any separate installation.

## JavaScript bridge

wasm/bridge.js exposes two UI-independent calls:

- advanceNewtonianSubstep: one complete Newtonian/KDK substep.
- advanceEihKdkSubstep: one complete implicit EIH/KDK substep, accepting two
  or three Picard iterations for its velocity-dependent final kick.
- advanceEihSubstep: the earlier EIH/RK4 comparison path.

Both methods reuse allocated WebAssembly buffers, preserve valid acceleration
caches between substeps, update existing JavaScript body objects in place, and
leave collision handling and rendering to JavaScript.

## Regression tests and measured comparison

The Docker workflow runs direct C++/WebAssembly tests and comparisons against
the actual, unchanged production JavaScript engines:

- Newtonian point-mass and Newtonian + J2/J4/J6 using production leapfrog KDK.
- EIH point-mass and EIH + J2/J4/J6 using production RK4.
- The Newtonian KDK comparison uses 64 substeps.
- The EIH KDK comparison checks both two- and three-iteration final kicks.
- All comparisons use the same initial body states and coefficients.
- A separate 64-body Solar System timing run with 8 planets, all 55 moons, and
  all eight zonal-gravity sources.

On the latest 1,000-outer-step Node.js CI benchmark (100 warm-up outer steps,
four integration substeps), measured ratios were:

| Model | Scalar Wasm speed ratio | SIMD Wasm speed ratio |
|---|---:|---:|
| Newtonian + J2/J4/J6 | 1.70x | 1.64x |
| EIH + J2/J4/J6 | 1.86x | 1.88x |

After those 1,000 steps, the maximum JavaScript/Wasm final-state difference
was 6.880e-7 absolute (5.174e-8 relative) for Newtonian and 3.553e-15
absolute (4.146e-16 relative) for EIH, in simulator state units.

A headless Chromium 161 benchmark then measured the same 64-body, 55-moon
system for 1,000 outer steps after 100 warm-up steps (four integration
substeps). Results from that run:

| Model | Scalar Wasm speed ratio | SIMD Wasm speed ratio |
|---|---:|---:|
| Newtonian + J2/J4/J6 | 1.62x | 1.35x |
| EIH + J2/J4/J6 | 2.21x | 2.26x |

The browser run produced the same JavaScript/Wasm state differences as the
Node.js run: 6.880e-7 absolute (5.174e-8 relative) for Newtonian and
3.553e-15 absolute (4.146e-16 relative) for EIH. The Newtonian JavaScript
timing varied noticeably between the two variants, so its ratio should be
treated as a rough range. The EIH result was more consistent.

The browser measurements use headless Chromium on a GitHub-hosted Linux
runner, not the user's computer. SIMD's EIH gain over scalar was small and
should be rechecked on additional hardware. The 10x target remains an
aspiration, not a result.

## Scope and next validation

- No production code is switched to WebAssembly in this prototype.
- The application interface and existing JavaScript engines remain untouched.
- The production JavaScript implementation remains the reference and fallback.
- Full 64-body, 55-moon, five-year validation against the immutable JPL
  checkpoints has not yet been completed on this WebAssembly core.
- A real-Chromium benchmark exists, but measurements on representative user
  hardware are still required before deciding which Wasm variant, if either,
  should be offered to users.
- The combined EIH + J2/J4/J6 model includes no post-Newtonian multipole
  coupling terms, spin torque exchange, spin precession, non-axisymmetric
  fields, ring self-gravity, or tides.
