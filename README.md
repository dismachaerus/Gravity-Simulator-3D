# Gravity Simulator 3D

**An interactive 3D laboratory for gravitational physics, orbital mechanics, and N-body simulation.**

Gravity Simulator 3D is an open-source, browser-based project for building and studying gravitational systems. Its long-term goal is to combine a numerically testable physics engine with a fully interactive 3D scientific visualization environment.

The project is being developed from a supplied 2D browser simulator and a Windows gravity-simulator reference. The aim is to reproduce useful orbital-mechanics workflows while building a modern, independently implemented 3D system.

> **Physics first. Visualization second.** Camera movement and rendering must never change the underlying physical simulation.

## Project status

**Planning and initial development.** This repository is newly created; the complete 3D application and its physics engine are not yet implemented.

The supplied HTML reference already demonstrates a working 2D Newtonian N-body simulation, including pairwise gravity, leapfrog integration, editable bodies, presets, collision merging, orbital trails, velocity vectors, camera pan/zoom, and follow modes. Those features are a starting point for the reconstruction, not a description of a finished 3D product.

The Windows reference application is being examined separately so its documented and observable capabilities can be compared accurately. Feature parity will only be claimed after each feature has been inspected and tested.

## Goals

### 1. Three-dimensional N-body physics

- Simulate mutually interacting bodies in three spatial dimensions.
- Support stars, planets, moons, asteroids, comets, spacecraft, and user-defined bodies.
- Allow users to set mass, position, velocity, name, and visual properties.
- Make the gravitational constant, units, softening, and timestep explicit and configurable.
- Start with a well-tested direct pairwise force solver; investigate tree-based or other accelerated solvers for larger systems.
- Keep physics calculations independent of rendering and camera state.

### 2. Numerical integration and diagnostics

- Use a symplectic leapfrog / kick–drift–kick integrator as an initial baseline for suitable gravitational systems.
- Evaluate additional integrators where appropriate; document their trade-offs rather than presenting one method as universally best.
- Support controlled timestep and simulation-speed settings, with safeguards against unstable settings.
- Track total energy, linear momentum, angular momentum, and centre of mass.
- Provide diagnostic plots and numerical regression tests.
- Make approximation choices, tolerances, and known limitations visible to users.

### 3. Complete 3D camera controls

The camera is a visualization tool and must not affect the simulated trajectories.

Planned controls:

- Yaw, pitch, and roll.
- Horizontal and vertical pan.
- Scroll-wheel zoom and explicit zoom controls.
- Dolly movement through the scene.
- Orbit around a selected target.
- Follow a selected body.
- Follow the system barycentre / centre of mass.
- Fit all bodies, focus selection, and reset camera.
- Perspective and orthographic projection.
- Visible coordinate axes, reference planes, and orientation indicators.
- Sensitivity settings and documented keyboard/mouse controls.

Camera orbit, camera roll, object rotation, and rotating physical reference frames are distinct operations and will be implemented as distinct concepts.

### 4. Orbital-mechanics tools

- Inertial and rotating reference-frame views.
- Orbital trails with adjustable length and visibility.
- Position, velocity, and acceleration vectors.
- Orbital-plane and coordinate-grid overlays.
- Centre-of-mass and barycentre visualization.
- Binary systems, resonances, close encounters, gravitational slingshots, and three-body configurations.
- Custom initial conditions and reproducible experiment presets.

### 5. Collision models

Collision handling will be explicit and selectable rather than hidden in the renderer. Planned options include:

- Detect and report close approaches and collisions.
- Perfectly inelastic merging with conservation-aware mass and momentum updates.
- Additional collision responses only where their physical assumptions are defined and tested.
- Clear warnings where the simplified collision model does not represent realistic material physics.

### 6. Visualization and user interface

- 3D bodies, scalable representations, labels, and trails.
- Editable body-properties panel.
- Play, pause, single-step, reset, and simulation-speed controls.
- Select, add, edit, duplicate, and remove bodies.
- Preset scenarios and custom experiment management.
- Light and dark themes.
- Responsive layout and high-DPI rendering.
- Optional charts for energy, momentum, distance, and other diagnostics.

### 7. Save, load, and reproducibility

- Save and load complete simulation states.
- Export and import human-readable JSON experiment files.
- Record units, constants, initial conditions, integrator settings, timestep, and simulation time.
- Make experiments reproducible and suitable for sharing and regression testing.

## Proposed technical architecture

The project is intended to run locally in a modern browser, without requiring a backend server for ordinary simulation.

| Component | Responsibility |
|---|---|
| Physics core | Body state, forces, integration, collisions, diagnostics |
| Simulation controller | Time progression, stepping, pause, speed, reset |
| Camera and controls | 3D viewpoint, navigation, focus, follow modes |
| Renderer | Bodies, trails, vectors, labels, reference geometry |
| Interface | Editors, controls, presets, charts, settings |
| Experiment I/O | JSON save/load and reproducible scenarios |
| Tests | Analytic cases, invariants, regression and numerical checks |

A 3D rendering library such as Three.js is a candidate for visualization. The gravitational calculations will remain in a separate module so the physics can be tested without a graphics context and the renderer can be changed without rewriting the simulation.

## Scientific principles

1. **Separate physical state from display state.** A camera transform must never modify body positions or velocities.
2. **State the model.** The initial engine is classical Newtonian gravity; relativistic effects are outside the initial scope unless introduced as a separately specified model.
3. **Expose numerical approximations.** Timestep, softening, integration method, collision assumptions, and solver tolerances must be documented.
4. **Test against known results.** Begin with two-body orbits, circular and elliptical trajectories, conservation checks, and established three-body test cases.
5. **Do not confuse visual plausibility with numerical accuracy.** Attractive rendering is not evidence that a trajectory is correct.
6. **Keep scientific claims auditable.** Every implemented capability should have a corresponding test or clearly stated limitation.

## Development roadmap

- [ ] Establish repository structure and development conventions.
- [ ] Extract the existing 2D reference simulator into a documented baseline.
- [ ] Implement and test a standalone 3D Newtonian N-body engine.
- [ ] Add numerical diagnostics and regression test cases.
- [ ] Add 3D rendering and body selection.
- [ ] Implement yaw, pitch, roll, pan, zoom, dolly, orbit, and follow controls.
- [ ] Rebuild the existing 2D controls and workflows in the 3D interface.
- [ ] Add rotating reference frames and orbital-mechanics visualization.
- [ ] Implement and test collision modes.
- [ ] Add experiment presets and JSON import/export.
- [ ] Compare the feature set with the Windows reference and document verified parity.
- [ ] Publish reproducible demonstrations and performance results.

## Reference material

The project draws on two user-supplied references:

- A browser-based 2D Gravity Simulator HTML file, used as an inspectable baseline for its controls and numerical implementation.
- A Windows Gravity Simulator installer, used as a reference for feature discovery and comparison.

This repository is an independent implementation. The reference materials are not being represented as original project code. Any third-party code, assets, algorithms, or documentation incorporated in the future must be reviewed for provenance and license compatibility before inclusion.

## Contribution and verification

Contributions should include tests for changes to the physics engine. Changes to rendering or camera controls should demonstrate that the physical state remains unchanged. Bugs should ideally include a minimal reproducible initial condition and the expected physical behaviour.

**The objective is not merely to animate the universe. It is to make gravitational dynamics explorable, measurable, and reproducible.**
