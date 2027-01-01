# Gravity Simulator 3D

**An open-source, browser-based three-dimensional N-body simulator with selectable Newtonian and relativistic EIH 1PN gravity.**

Gravity Simulator 3D models the mutual gravitational interaction of bodies moving in three-dimensional space. Every body has a position and velocity in all three axes, and gravity can change all three velocity components. The application runs as a self-contained HTML page in a modern browser.

> **Physics first. Visualization second.**

The project is being developed as an accessible laboratory for orbital mechanics and N-body dynamics. The current browser application already includes the 3D gravity engine, perspective camera, editable initial conditions, trajectories, example systems, and optional collision merging.

## Current capabilities

### 1. Three-dimensional N-body gravity

Each body has a three-dimensional position and velocity:

```math
\mathbf{r}_i = (x_i, y_i, z_i),
\qquad
\mathbf{v}_i = (v_{x,i}, v_{y,i}, v_{z,i}).
```

In **Newtonian mode**, the simulator uses the full three-dimensional pair separation and the ordinary inverse-square force outside physical contact. When **Merge on collision is unchecked**, a pair-specific softening activates only after the separation enters the sum of the two physical collision radii. Its effective distance is floored at that contact radius:

```math
r_{ij}=\lVert\mathbf r_j-\mathbf r_i\rVert,
\qquad
R_{ij}=R_i+R_j,
\qquad
d_{ij}=\max(r_{ij},R_{ij}).
```

This keeps the Newtonian pair force finite through an overlap without merging the bodies. Outside contact, the original inverse-square force is unchanged. With **Merge on collision enabled**, the existing collision-merging behavior remains in effect instead of this contact-softening safeguard. EIH remains unsoftened.

The acceleration of body $i$ is the sum of the contributions from every other body:

```math
\boxed{
\mathbf{a}_i
=
G \sum_{j \ne i}
m_j
\frac{\mathbf{r}_j-\mathbf{r}_i}{d_{ij}^{3}}
}
```

In component form, the three acceleration components are:

```math
\begin{aligned}
a_{x,i} &= G \sum_{j \ne i} m_j \frac{x_j-x_i}{d_{ij}^{3}}, \\
a_{y,i} &= G \sum_{j \ne i} m_j \frac{y_j-y_i}{d_{ij}^{3}}, \\
a_{z,i} &= G \sum_{j \ne i} m_j \frac{z_j-z_i}{d_{ij}^{3}}.
\end{aligned}
```

Here, $m_j$ is the mass of body $j$, and $\mathbf{r}_j-\mathbf{r}_i$ is the vector pointing from body $i$ to body $j$. The contributions are accumulated using compensated summation. The interaction is pairwise and mutual: each pair contributes equal and opposite forces.

### 2. Numerical integration

The Newtonian model uses the existing kick-drift-kick leapfrog (velocity-Verlet-style) update. For a timestep $\Delta t$, the update is:

**Half-step velocity kick**

```math
\mathbf{v}_{n+\frac{1}{2}}
=
\mathbf{v}_n
+
\frac{\Delta t}{2}\,\mathbf{a}(\mathbf{r}_n)
```

**Full position drift**

```math
\mathbf{r}_{n+1}
=
\mathbf{r}_n
+
\Delta t\,\mathbf{v}_{n+\frac{1}{2}}
```

**Recalculate gravitational acceleration** at the new positions, then apply the second half-step kick:

```math
\mathbf{v}_{n+1}
=
\mathbf{v}_{n+\frac{1}{2}}
+
\frac{\Delta t}{2}\,\mathbf{a}(\mathbf{r}_{n+1})
```

These operations are applied to all three spatial and velocity components.

The current model constants are:

| Parameter | Value |
|---|---:|
| Gravitational constant, $G$ | $1$ |
| Integration timestep, $\Delta t$ | $0.01$ simulation time units |
| Newtonian contact softening | Activated only inside the pair's physical contact radius when Merge on collision is off |
| EIH contact softening | None; EIH retains its unsoftened point-mass field |

The original toy presets use dimensionless model units. The application does not silently reinterpret arbitrary dimensionless presets as SI, AU, Earth-mass, or day units; the Solar System preset supplies its own physical unit conversions.

### 3. Planar examples remain planar

The existing example presets and their initial-condition definitions are retained. The 3D extension adds zero-valued z position and z velocity by default; it does not rewrite the presets to create artificial vertical motion.

A system initialized with every body at $z=0$ and $v_z=0$ remains in that plane under the symmetric Newtonian equations. To explore non-planar motion, give a body a nonzero z position or z velocity, or create a system with out-of-plane initial conditions.

The included presets are:

- **Solar System (24 Dec 2026)**
- **Sun-Earth-Moon (23 Dec 2026)**
- **Star with four planets**
- **Binary star and a planet**
- **Figure-eight three-body**
- **Comet flyby**
- **Disc of 200 bodies**

### 4. Bodies and initial conditions

The body editor supports:

- Mass and name.
- Position: x, y, and z.
- Velocity: x, y, and z.
- Adding, updating, selecting, and deleting bodies.
- Placing a body by dragging on the canvas, with z position and z velocity entered in the editor.

The z and z-velocity fields make it possible to give a body an initial state outside the original orbital plane.

### 5. Three-dimensional camera and navigation

- Yaw, pitch, and roll camera controls.
- Camera pitch can view from either side of the original orbital plane.
- Left-drag to orbit the view; right-drag to pan.
- Ctrl + left-drag to roll.
- Mouse-wheel and touch-pinch zoom.
- Top-down and reset-camera controls.
- Follow the selected body or the system's centre of mass, or use the free camera.
- Fit all bodies in view.

The camera is a perspective view of the simulated three-dimensional coordinates; it is not merely a 3D-looking projection of a planar calculation.

### 6. Trajectories and velocity vectors

- Trajectories store x, y, and z coordinates and are projected from their full spatial positions.
- By default, adaptive thinning bounds trail memory: after a trail exceeds 7,000 points, stored samples are reduced and subsequent samples are retained at a lower cadence. The renderer also skips points on long curves to keep drawing responsive.
- **Full curves (no thinning)** in **View & Trails** disables both storage reduction and rendering point-skipping for every new sample after the option is enabled.
- Full-resolution trails can consume substantial memory and drawing time; very long runs may make the browser unresponsive or crash it. The option is off by default and lasts until the page is reloaded.
- Samples removed before full resolution is enabled cannot be recovered. Enable it before a run, or enable it and clear/reset the trails before starting, to capture the complete curve from the beginning.
- Trail history can be cleared explicitly.

### 7. Collisions and merging

Optional collision handling checks the full three-dimensional distance between bodies. The current simplified collision-radius rule is:

```math
R(m)=1.2\,m^{1/3}.
```

When two bodies merge, the resulting position and velocity are mass-weighted in all three components, and the masses are added. This is an idealized collision model, not a detailed model of material strength, fragmentation, or realistic planetary radii.

Displayed body size is a visual aid based on a cube-root-of-mass relationship and can be adjusted independently. It does not change the gravitational calculation or the collision test.

### 8. Centre of mass and reference frame

The centre of mass is calculated in x, y, and z. The **Set total momentum to zero** control is an explicit user action: it subtracts the system's centre-of-mass velocity from every body's three velocity components. This changes the inertial reference frame while preserving relative velocities; it is not applied automatically when an example loads.

The camera can follow the centre of mass, but this is a viewing choice and does not alter the simulated motion.

## Selectable physics models and limitations

The browser application exposes two selectable physics models and a selectable KDK substep count. The official GitHub Pages application uses the C++/WebAssembly physics Worker when it is available. In the Simulation panel, users can choose 8, 16, 32 or 64 KDK substeps per outer timestep; 8 is the faster default and 64 is the highest-resolution, most computationally expensive option. Both models use the selected count. EIH 1PN always uses exactly two fixed-point iterations in each implicit final kick. The JavaScript implementations are the reference engines and the production startup fallback: if the physics Worker cannot be created or the initial WebAssembly module cannot reach its ready state, the simulator switches to the corresponding JavaScript physics implementation while preserving the current body state, selected model and settings. This fallback runs physics on the main thread, so responsiveness and background throughput may be lower than with the dedicated Wasm Worker. Once Wasm has reported ready, a stalled physics Worker is handled by the existing watchdog, which restarts the Wasm Worker and retries uncommitted steps; a runtime freeze does not trigger JavaScript fallback. If the watchdog exhausts its recovery attempts, the simulation pauses and reports the failure.

### Production browser engines

- **Newtonian gravity (default):** pairwise Newtonian gravity with KDK leapfrog integration. When Merge on collision is off, a pair-specific softening is applied only inside that pair's physical contact radius; at ordinary separations the force remains unsoftened. The Simulation panel's KDK dropdown selects 8, 16, 32 or 64 substeps per outer timestep (8 by default). In the Solar System preset, the optional planetary zonal-gravity setting adds the supported Newtonian-order J2/J4/J6 terms.
- **Relativistic gravity — EIH 1PN:** the N-body Einstein–Infeld–Hoffmann point-mass equations through first post-Newtonian order in harmonic barycentric coordinates. The browser engine uses implicit kick-drift-kick (KDK) integration with the selected 8, 16, 32 or 64 substeps per outer timestep. Because EIH acceleration depends on velocity, the final half-kick is solved with exactly two fixed-point (Picard) iterations at every substep; the iteration count is not user-selectable.

EIH 1PN is a weak-field, slow-motion approximation to General Relativity, not an exact relativistic spacetime solver. The current browser EIH path uses unsoftened point-mass forces. The Newtonian softening parameter is not applied in EIH mode, so close approaches or overlapping point masses can make the approximation inaccurate or singular. The Solar System preset can retain its optional Newtonian-order planetary J2/J4/J6 corrections when switching to EIH. In EIH mode these multipoles are added to the 1PN point-mass field as a hybrid approximation; they do not include post-Newtonian multipole coupling terms.

The EIH KDK step is an implicit approximation whose accuracy depends on timestep size and the fixed two-iteration solve. Long integrations should be checked for timestep convergence against higher-resolution runs and for conservation drift. EIH is more computationally expensive than Newtonian gravity; performance depends on body count and hardware.

### C++/WebAssembly KDK backend and browser execution

The production site builds and serves a C++17 physics core compiled to WebAssembly using float64 arithmetic. GitHub Pages builds both scalar and SIMD variants, runs numerical and browser regression tests, then deploys the Worker and its Wasm modules. The core implements two KDK calculation paths:

- **Newtonian KDK:** the velocity-Verlet/leapfrog kick-drift-kick update, including the Newtonian-order planetary J2/J4/J6 correction.
- **EIH 1PN KDK:** the same first half-kick and position drift, followed by an implicit, velocity-dependent second half-kick. The final velocity is solved using exactly two fixed-point (Picard) iterations, followed by an acceleration refresh at the accepted state.
- Both paths can use the backend's J2/J4/J6 multipole increments. The EIH-plus-harmonics combination is a hybrid approximation: EIH 1PN point-mass equations plus Newtonian-order planetary multipoles. It does not include post-Newtonian multipole coupling terms.

The production interface defaults to 8 KDK substeps and lets users select 16, 32 or 64 when they want finer integration steps and accept the additional computation. The dedicated three-year and five-year JPL validation workflows use 64 KDK substeps per outer timestep for both Newtonian and EIH; EIH uses exactly two final-kick Picard iterations. Both five-year comparisons were completed successfully against 62 JPL Horizons / NAIF SAT415 checkpoints over 1,826 days, using the 64-body Solar System, four total C++ compute threads (including the calling thread), and all eight planetary J2/J4/J6 source terms. The five-year Solar System runs set gravitational softening to zero, so they validate the unsoftened Newtonian and EIH Solar System force paths with planetary harmonics. The separate Newtonian contact-only softening safeguard is inactive in this zero-softening, non-overlapping validation setup and is not independently tested by these runs. These validation settings are independent of the interactive page's faster 8-substep default.

The WebAssembly bridge transfers body-state arrays to the C++ core once per integration substep. JavaScript continues to own the body objects, user interface, collision orchestration and rendering. The official GitHub Pages app runs the numerical core in a dedicated Worker, preferring the SIMD build and falling back to the scalar build if SIMD initialization fails. If the physics Worker cannot be created or the initial WebAssembly module fails before reporting ready, unfinished outer steps are returned to the scheduler and the current simulation continues through the corresponding main-thread JavaScript engine; it does not reload the preset or reset the body's current state. After Wasm reports ready, runtime stalls are handled only by the Worker watchdog and Wasm retry path. Exhausted runtime recovery pauses the simulation rather than switching to JavaScript. The isolated test-drive page also retains a selector for comparing the JavaScript reference and C++/WebAssembly backends. The physics thread pool is capped at one fewer than the browser-reported logical processors (with a minimum of one physics thread), leaving processor capacity available to the browser UI and camera/rendering thread. Manual thread-selector values are maximum requests, not guaranteed active counts; the effective pool is also capped by the number of bodies. Browser scheduling does not provide hard CPU-core affinity, so this is a reserved logical-processor budget rather than pinning the camera to a named core.

On the production page, a dedicated simulation-clock Worker requests elapsed-time steps independently of the canvas `requestAnimationFrame` rendering loop. The existing C++/WebAssembly physics Worker continues processing those requests while the browser keeps the page runnable in a background tab. Delayed clock ticks are converted from elapsed monotonic time, so throttled callbacks do not silently discard owed simulation steps. Completed physics states can be handed back through short `MessageChannel` task slices when animation frames are suspended. Browsers and operating systems may still freeze or discard background pages to conserve resources; no web page can guarantee computation while the browser has suspended or discarded it.

The Emscripten/Docker toolchain is used by the Pages workflow to build and test the WebAssembly engine before deployment. End users do not need to install C++, Docker or Emscripten; the browser loads the deployed modules automatically.

See [the WebAssembly engine README](wasm/README.md) for implementation details, regression coverage and the completed five-year JPL validation.

### Experimental Newtonian planetary rotational gravity

The Solar System preset exposes a checkbox for **planetary rotational gravity (J2/J4/J6)**. When enabled in Newtonian mode, each of the eight planets contributes its axisymmetric zonal gravitational field using a physical reference radius, the available even zonal coefficients, and its spin-axis direction transformed into the preset's J2000 ecliptic frame. The correction is applied to every other body outside that planet's harmonic reference radius, and the equal-and-opposite translational reaction is applied to the planet. The preset has zero softening, which is required for this multipole model.

The spin-axis directions use the IAU/IAG pole model evaluated at the Solar System preset epoch; sidereal rotation periods are stored with the body metadata. Because the retained gravity field is axisymmetric, its Newtonian potential does not depend on rotation phase. This experiment holds the pole directions fixed and does not integrate changes in spin angular momentum, pole precession, non-axisymmetric gravity, odd zonal harmonics, or relativistic frame-dragging. J4 and J6 are included only where the adopted coefficient data support them; other planets use J2 only. The equal-and-opposite reaction force preserves the system's translational linear momentum, but the omitted spin-torque evolution means orbital angular momentum alone is not expected to be exactly conserved. The multipole expansion is not used inside a planet's reference radius.

Reference sources:
- Planetary pole directions: [IAU Working Group on Cartographic Coordinates and Rotational Elements, 2015](https://doi.org/10.1007/s10569-017-9805-5). The recommended pole expressions are in ICRF equatorial coordinates; this preset transforms them into its J2000 ecliptic frame. The report states approximately 0.1° general accuracy and directs precise Earth orientation to IERS.
- Jupiter, Saturn, Uranus and Neptune even zonal coefficients and their 1-bar equatorial reference radii: [Bethkenhagen, Preising & Redmer, *Ab initio description of warm dense matter applied to the physics of giant planets* (2026), Table 1](https://doi.org/10.1007/s41115-026-00030-w). The table reports J2/J4/J6 and the normalising radii used in this experiment.
- Earth J2/J4/J6: [EGM2008, Pavlis et al. (2012)](https://doi.org/10.1029/2011JB008916).
- Mercury, Venus and Mars J2 values: [MathWorks planetary zonal-parameter table](https://www.mathworks.com/help/aerotbx/ug/gravityzonal.html).
- Planetary equatorial radii and sidereal rotation periods: [JPL Solar System Dynamics physical parameters](https://ssd.jpl.nasa.gov/planets/phys_par.html).

Earth uses a fixed J2000 mean-pole approximation because WGCCRE 2015 directs precision Earth-orientation work to IERS. The other planet pole expressions are evaluated at the preset epoch and then held fixed during the run; their quoted accuracy is generally about 0.1°.

For presets with physical length and time conversions, the speed of light is converted into the preset's simulation units. Dimensionless example presets use an explicit fallback of 1,000 simulation velocity units; this is a numerical teaching convention, not a physical calibration. The timestep is fixed. Close encounters, chaotic systems and fast-moving bodies can require smaller timesteps for reliable resolution. Collision checks are discrete and use the simplified radius rule described above; they are not continuous collision detection or a physical-material model.

A planar initial condition remains a valid special case of the three-dimensional engine. If all z coordinates and z velocities are zero, the z acceleration is also zero and the original x-y motion is retained. A development regression check compared a sample planar system for 1,000 integration steps in the old and extended engines: its x-y positions and velocities matched exactly. A separate out-of-plane two-body acceleration check matched the analytic softened-force expression. These checks are not yet packaged as an automated test suite in the repository.

## Running the simulator

The application is a self-contained browser page:

- Open **[index.html](index.html)** directly in a modern desktop browser, or
- Use the **[live GitHub Pages version](https://ifaac.github.io/Gravity-Simulator-3D/)**.

No application server or dedicated GPU is required.

## Universe Studio: create and manage your own universes

Open **Universe Studio** directly beneath **Read me** in the simulator’s left side panel. It brings the system builder, step-by-step guidance, and saved-universe manager together in one place.

### Load a complete universe or start from empty space

- **Section 01 — Load a universe:** choose any built-in preset from the dropdown. The complete system loads immediately, including its bodies and initial conditions.
- **Start with empty space instead:** choose a base preset and use this separate action to clear its bodies while retaining its physics model, units, integrator, and collision settings. The simulation starts paused.
- **Section 02 — Your saved universes:** select one of your saved systems to open it, or use the Open action beside its name.

The main preset selector under **Simulation** also lists built-in and saved user presets. Built-in presets are protected: they cannot be overwritten or deleted.

### Build, edit, and save a system

Use the body editor to enter mass, three-dimensional position `x, y, z`, and velocity `vx, vy, vz`. Bodies can also be placed by dragging on the canvas. To reposition an existing body, leave **Place by dragging on the canvas** unchecked and enable **Move selected body by dragging** beneath it. Select and drag that body to set its new x-y position; its z coordinate comes from the z box, while its mass and velocity remain unchanged. Select a body to edit it, or delete it when it is no longer needed.

Save the current arrangement with a name in Universe Studio. Saving an existing user-preset name replaces that saved version after confirmation. Opening a saved universe restores its saved bodies, initial conditions, and selected physics model. Trails, elapsed simulation time, and camera view are not included in a preset.

A new empty system is paused. After adding bodies and setting their initial values, press **Play** in the **Simulation** section to start the motion.

### Keep a persistent preset file on your computer

Universe Studio can keep a portable JSON library in a folder you choose:

1. Open **Your preset file** and choose a folder on your computer, such as `Documents/Gravity Simulator`.
2. The simulator creates `Gravity-Simulator-3D-presets.json` in that folder.
3. New saves and individual preset deletions are written to the connected file automatically.
4. Use **Load from file** to import the file’s library into the browser, or **Save to file** to write the browser’s current library to the connected file.

To find the file later, open File Explorer on Windows or Finder on macOS, go to the folder you selected, and look for `Gravity-Simulator-3D-presets.json`. The browser displays the selected folder name and filename; websites are not given unrestricted access to the computer’s full filesystem.

The browser remembers the folder selection where supported, but may ask you to reconnect access and grant permission again. On browsers without direct folder access, use **Download JSON backup** and **Import JSON file** instead. The simulator also keeps a browser-local working copy, so that copy is limited to the current browser profile and device until you export or connect a file. When the connected file and browser copy differ, choose which one to load or save rather than having either copy silently overwritten.

See the full [Universe Studio guide](docs/user-presets.md), or open the [browser test page](tests/user-presets.html) to exercise the preset workflows.

## Development principles

1. **Correctness before spectacle.** The physics engine and numerical checks take priority over visual effects.
2. **Preserve initial conditions.** Example systems are scientific starting points; their masses, positions, and velocities should not be changed casually.
3. **Transparency.** Units, equations, numerical methods, approximations, and limitations must be documented.
4. **Measurable accuracy.** Numerical behavior should be checked against analytical solutions, conservation diagnostics, and regression tests.
5. **User control.** Simulation, reference-frame, camera, and visualization settings should not silently rewrite an experiment.

## Roadmap

- [x] Implement three-dimensional position, velocity, acceleration, and pairwise gravity.
- [x] Extend the leapfrog update to all three axes.
- [x] Extend trajectories, camera projection, and body editing to z.
- [x] Extend collision checks, merging, and centre-of-mass calculations to three dimensions.
- [x] Preserve the existing planar presets as planar special cases.
- [x] Add automated analytic-force and browser regression tests for the selectable physics models.
- [ ] Add energy, angular-momentum, and momentum diagnostics to the interface.
- [x] Add selectable Newtonian and EIH 1PN force models with model-appropriate JavaScript integrators.
- [x] Build the C++/WebAssembly KDK engines for Newtonian and EIH (64 substeps; exactly two final-kick iterations for EIH).
- [x] Complete five-year JPL comparisons of Newtonian and EIH 1PN KDK (64 substeps; exactly two final-kick Picard iterations for EIH).
- [x] Integrate the validated WebAssembly backend into the browser engine dispatcher with JavaScript fallback only for initial Wasm startup failure.
- [ ] Add adaptive timesteps and timestep-refinement tools.
- [x] Add save/load for user-created universe presets, including JSON backup and import.
- [ ] Add numerical data export for body states and trajectory samples.
- [ ] Profile performance and evaluate scalable methods for larger N-body systems.

## Five-year JPL validation

The Newtonian and EIH 1PN C++/WebAssembly KDK engines have both completed successful five-year comparisons against **62 JPL Horizons / NAIF SAT415 checkpoints**, from day 0 through day 1,826. Each run retained the full **64-body** system (the Sun, eight planets, and 55 moons), used four total C++ compute threads (including the calling thread), and enabled the eight planetary J2/J4/J6 source terms.

**The EIH result is especially strong for the inner planetary systems.** At day 1,826, all six Mercury–Saturn planetary-system barycentres are within **1.345–8.759 km** of their corresponding reference barycentres. EIH also gives substantially smaller final residuals than Newtonian for these six systems:

| Planetary-system barycentre | EIH 1PN residual (km) | Newtonian residual (km) | EIH improvement |
|---|---:|---:|---:|
| Mercury | **1.698** | 464.010 | about 273× smaller |
| Venus | **1.488** | 460.420 | about 309× smaller |
| Earth | **1.345** | 303.071 | about 225× smaller |
| Mars | **3.449** | 138.535 | about 40× smaller |
| Jupiter | **6.521** | 13.495 | about 2.07× smaller |
| Saturn | **8.759** | 11.047 | about 1.26× smaller |
| Uranus | 1,936.515 | 1,936.770 | essentially unchanged |
| Neptune | 485.935 | 485.864 | essentially unchanged |

These planetary values compare the mass-weighted centre of each planet and its included moons against the corresponding JPL planetary-system barycentre; they are **not bare planet-centre errors**. The results provide strong five-year evidence of accurate inner-planet barycentre evolution with this EIH configuration.

**Interpreting the outer-planet residuals.** Uranus and Neptune finish with almost identical residuals in the EIH and Newtonian runs. That pattern is consistent with a shared initial-state or reference-frame alignment offset, rather than an error introduced specifically by the EIH correction. The initial checkpoint also has a nonzero aggregate mismatch. However, the aggregate value alone does not prove the cause for either planet: a planet-by-planet day-zero residual audit is needed to separate initial positioning error from accumulated integration error. We therefore treat the initial-position explanation as a working diagnosis, not a completed finding.

**The full 64-body result still has important limits.** The EIH moon-relative position residuals have a final median of **10,774.725 km** and a maximum of **149,572.106 km**. The moon-relative distribution is nearly the same in the Newtonian run, so these tests do not establish high precision for every moon. The validation supports a strong accuracy claim for the inner planetary-system barycentres, but not a blanket claim that every planet and moon is accurate to a few kilometres.

The EIH test used **64 KDK substeps per outer step and exactly two final-kick Picard iterations**. Its force model is EIH through first post-Newtonian order (1PN) for point masses, with Newtonian-order planetary J2/J4/J6 increments. It does not include post-Newtonian multipole couplings, evolving spin or pole directions, non-axisymmetric gravity, ring self-gravity, or tides. The validation is a comparison with the supplied reference checkpoints, not proof of convergence or a complete relativistic ephemeris.

### Five-year validation status

- [x] EIH 1PN KDK: five-year JPL comparison completed successfully (64 substeps; exactly two final-kick Picard iterations).
- [x] Newtonian KDK: five-year JPL comparison completed successfully (64 substeps).

**Reproducibility:** the two successful runs used these source revisions and published result artifacts:

- **EIH 1PN:** [workflow 52986385201](https://github.com/ifaac/Gravity-Simulator-3D/actions/runs/52986385201) · [result artifact](https://github.com/ifaac/Gravity-Simulator-3D/actions/runs/52986385201/artifacts/18348757799) · source commit \`c9f5007793b8c280528c05e520f51b9b03902f54\`.
- **Newtonian:** [workflow 52998624028](https://github.com/ifaac/Gravity-Simulator-3D/actions/runs/52998624028) · [result artifact](https://github.com/ifaac/Gravity-Simulator-3D/actions/runs/52998624028/artifacts/18345452635) · source commit \`e00191c4a185df7a7cfe5f5453692c800396e499\`.

## Acknowledgement

The project is informed by the wider community of gravity-simulation developers and educators whose work makes orbital mechanics easier to explore and understand.
