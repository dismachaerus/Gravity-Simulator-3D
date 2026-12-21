# Gravity Simulator 3D

**An open-source, browser-based laboratory for 3D gravity, orbital mechanics, and N-body dynamics.**

Gravity Simulator 3D is a from-scratch project to build an interactive environment for exploring gravitational systems in three dimensions. The goal is to combine a scientifically grounded simulation engine with a capable 3D visualization and camera system, while remaining accessible in a modern desktop browser.

> **Physics first. Visualization second.**

The project is in its planning and development stage. The capabilities below describe the intended design; they are not claims that the features have already been implemented. We will inspect the supplied original application files before finalizing compatibility requirements and the implementation plan.

## Project goals

- Simulate genuine three-dimensional gravitational interactions between multiple bodies.
- Make the simulation inspectable: expose useful physical quantities, diagnostics, and numerical settings.
- Provide precise, intuitive control over the 3D scene and camera.
- Support experiments ranging from simple two-body orbits to complex many-body systems.
- Run locally in the browser without requiring a server or a dedicated GPU.

## Planned features

### 1. 3D N-body gravity engine

- Three-dimensional position, velocity, and acceleration for every body (`x`, `y`, and `z`).
- Pairwise Newtonian gravitational interactions, with a clearly documented gravitational constant and configurable units.
- Configurable gravitational softening to handle close approaches and numerical singularities where appropriate.
- Support for systems containing stars, planets, moons, comets, spacecraft, and user-defined bodies.
- Scalable computation strategies, selected according to accuracy and performance requirements.
- Deterministic, reproducible simulation runs when the same initial conditions and settings are used.

### 2. Numerical integration and simulation controls

- Multiple integration methods, with their assumptions, strengths, and limitations documented.
- A symplectic method such as leapfrog / velocity-Verlet for long-term orbital experiments.
- Configurable timestep and simulation speed.
- Play, pause, resume, single-step, reset, and restart controls.
- Numerical safeguards and clear handling of invalid or extreme configurations.
- Tests for simple cases with known analytical or independently computed solutions.

### 3. Full 3D camera and navigation

- **Yaw, pitch, and roll** camera control.
- Orbit around a selected body, a chosen point, or the system's center of mass.
- Pan horizontally and vertically.
- Zoom in and out, including mouse-wheel scrolling.
- Dolly movement toward and away from the scene.
- Perspective and orthographic projection modes.
- Fit all bodies in view and focus on a selected body.
- Follow a selected body or the system's center of mass.
- Mouse, keyboard, and touch-friendly navigation where practical.
- Smooth transitions between camera targets and viewing modes.

### 4. Bodies and initial conditions

- Add, edit, duplicate, and remove bodies.
- Configure mass, name, position, velocity, and visual radius independently.
- Place bodies interactively in the 3D scene.
- Set initial velocity vectors and inspect orbital state.
- Select and inspect individual bodies.
- Create and edit initial conditions for custom experiments.

### 5. Orbital mechanics and reference frames

- Visualize trajectories and orbital paths in three dimensions.
- Display velocity and acceleration vectors.
- Show coordinate axes, reference planes, and optional orbital guides.
- Switch or compare useful reference frames, including inertial and rotating views.
- Track selected bodies and the system's center of mass.
- Inspect relative positions and velocities between bodies.

### 6. Visualization

- Configurable trails and trail lengths.
- Body labels and identifying information.
- Velocity and acceleration vector overlays.
- Coordinate axes, grid, orbital planes, and reference markers.
- Adjustable visual scale and display settings.
- Clear visual distinction between physical body size and display size.
- Light and dark themes, with a responsive interface.

### 7. Collisions and close encounters

- Detect close approaches and body intersections.
- Optional collision handling, with the collision model explicitly documented.
- Where merging is enabled, conserve total mass and linear momentum in the merge calculation.
- Make collision events visible and inspectable.
- Keep physical collision assumptions separate from purely visual effects.

### 8. Scientific diagnostics

- Total kinetic energy and gravitational potential energy.
- Total energy and relative energy drift over time.
- Total linear momentum.
- Total angular momentum.
- Center-of-mass position and velocity.
- Close-encounter and collision event information.
- Numerical diagnostics that help users distinguish physical behavior from integration error.

### 9. Presets, experiments, and data

- Example systems and educational scenarios.
- Custom initial-condition setup.
- Save and load simulation configurations.
- Export useful numerical data for external analysis.
- Reproduce experiments from saved settings.
- Share configurations in a portable format, where feasible.

## Design principles

1. **Correctness before spectacle.** The physics engine and its tests take priority over visual effects.
2. **Transparency.** Units, equations, numerical methods, approximations, and limitations should be documented.
3. **Measurable accuracy.** Numerical behavior should be checked against analytical solutions, conservation diagnostics, and regression tests.
4. **User control.** Camera, simulation, and visualization settings should be accessible rather than hidden behind automatic behavior.
5. **Practical performance.** The application should work on ordinary desktop hardware and degrade gracefully as system size grows.

## Technical direction

The intended first delivery is a self-contained browser application using standard web technologies. It should be possible to open and run it locally without a backend service. A dedicated GPU must not be a requirement.

Implementation choices—including the rendering approach, data structures, integration methods, and performance optimizations—will be made after inspecting the original application files and establishing measurable requirements. Any optimization that changes numerical behavior will be documented and tested.

## Validation plan

The project will not treat an attractive animation as evidence of a correct simulation. Planned checks include:

- Two-body circular and elliptical orbit tests.
- Three-body and other benchmark initial-condition tests.
- Free-motion and zero-gravity checks.
- Momentum and center-of-mass consistency checks.
- Energy and angular-momentum monitoring over controlled runs.
- Timestep refinement and comparison between integration methods.
- Collision and merge tests, including mass and momentum accounting.
- Repeatability tests for identical initial conditions.

Test tolerances will be chosen for each numerical method and scenario rather than assuming exact conservation from a finite-step numerical simulation.

## Live preview

The browser prototype is intended to be available at:

**[Open Gravity Simulator 3D](https://ifaac.github.io/Gravity-Simulator-3D/)**

The repository includes a GitHub Actions publishing workflow at `.github/workflows/pages.yml`. For the first deployment, enable **Settings → Pages → Build and deployment → Source: GitHub Actions** in this repository. The publishing workflow can then deploy the page.

## Current prototype

A first self-contained browser prototype is committed as **[index.html](index.html)**. It currently provides:

- A planar Newtonian N-body model with editable bodies and several example presets.
- A perspective camera with yaw, pitch, and roll; left-drag orbit; right-drag pan; wheel/pinch zoom; and camera reset/top-down controls. The pointer uses an open-hand cursor and closes while dragging.
- Persistent trajectory history with an explicit clear control.
- A generated deep-space backdrop with distant stars, spiral-galaxy details, and layered fluorescent nebula colours led by deep purple, blue, and green. The old reference grid has been removed from the current view.
- Velocity vectors, centre-of-mass/selected-body following, and optional merge-on-collision behavior.
- Body rendering whose displayed radius follows the cube root of mass (the equal-density sphere relationship), with a visual-size slider. The display scale does not change gravity or collision radii.

**Important limitation:** the current prototype is not yet a genuine 3D N-body simulator. Body positions, velocities, and gravitational motion remain confined to the x-y plane; the 3D camera changes the view, not the physics. This prototype is an interface and camera starting point, not the completed 3D engine.

## Development status

<em>In development — first browser prototype available; original-application audit and 3D physics design pending.</em>

The original program's files will be examined before its feature set and behavior are treated as verified requirements. The new 3D engine and interface will be developed from scratch; existing behavior will be reproduced or improved deliberately, not assumed.

## Roadmap

- [ ] Inspect and catalogue the supplied original application files.
- [ ] Document existing behavior and distinguish verified features from assumptions.
- [ ] Define units, equations, data model, and numerical requirements.
- [ ] Build and test the 3D gravitational simulation core.
- [ ] Implement the 3D scene and complete camera navigation.
- [ ] Add body editing, reference frames, trails, and vector visualization.
- [ ] Add collision handling and scientific diagnostics.
- [ ] Add presets, save/load, and data export.
- [ ] Run numerical validation and performance testing.
- [ ] Prepare documentation and a browser-ready release.

## License

A license will be selected and added before the project is distributed. Until then, no license should be inferred.
