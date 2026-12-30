/* General simulator help. Preset-specific names, values and physics notes belong to their own modules. */
(function (root) {
  "use strict";

  var dialog = document.createElement("dialog");
  dialog.id = "readmeDialog";
  dialog.style.cssText = "max-width:min(680px,calc(100vw - 28px));max-height:85vh;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--ink);padding:22px;box-shadow:0 18px 60px rgba(0,0,0,.4)";
  dialog.innerHTML = `
    <h2 style="font-size:19px;margin:0 0 12px">How the physics works — and why the bodies may drift</h2>

    <p>This is a <b>real-time, three-dimensional N-body simulation</b>, not a pre-rendered animation with fixed orbital paths. At every integration step, the active force model evaluates the interaction between bodies using their current positions and, where required, their velocities. Each body influences all the others, so trajectories evolve in response to their mutual gravitational interactions.</p>

    <p>Choose <b>Newtonian gravity</b> or <b>Relativistic gravity — EIH 1PN</b> in the Simulation section. Newtonian is the default and keeps each preset's softening and kick-drift-kick (KDK) leapfrog integration. The Solar System preset additionally offers an optional <b>planetary rotational gravity (J2/J4/J6)</b> correction; it uses fixed spin-axis directions and exterior axisymmetric gravity harmonics. Switching the force model does not reload the bodies, reset simulation time or clear their trails. A new built-in preset loads with its own default model; a saved user preset remembers its model and zonal-gravity choice.</p>

    <p><b>KDK substeps.</b> The <b>KDK substeps per outer timestep</b> dropdown offers <b>8, 16, 32 or 64</b>, with 8 as the faster default. It divides the preset's existing outer timestep into that many smaller integration steps; it does not change the outer timestep itself. More substeps mean more force evaluations and greater computational cost. The 64-step option is the highest available integration resolution and the most expensive. Use it when you want the finer step size and are prepared for the additional calculation time. More substeps do not guarantee accuracy by themselves, so compare results at increasing counts when checking timestep convergence. The choice applies to both physics models and resets to 8 when the page is reloaded.</p>

    <p><b>Camera and physics execution.</b> Camera controls, orbit/pan/zoom input, projection and canvas drawing run in JavaScript on the browser's main thread. The C++/WebAssembly Worker receives only body states and physics settings; it never receives camera state or controls the view. Worker results are applied in short slices so the browser can service camera input between them. During camera movement, expensive nebula, starfield and trail drawing temporarily use a lighter preview; detailed drawing returns after the movement settles.</p>

    <p><b>Full-resolution trajectories.</b> In <b>View &amp; Trails</b>, enable <b>Full curves (no thinning)</b> to store and draw every new integration sample. It bypasses both the normal memory-saving sample reduction and the renderer's long-curve point skipping. It is off by default because long full-resolution runs can consume substantial memory, slow the browser or make it unresponsive. Samples already removed by thinning cannot be reconstructed; enable the option before starting a run, or enable it and then clear/reset the trails to begin a full-resolution history. The choice is session-only and resets when the page is reloaded.</p>

    <p><b>Planetary rotation and oblateness (Solar System option).</b> Each planet supplies its available even zonal coefficients, physical harmonic reference radius and spin-axis direction in the Solar System's J2000 ecliptic frame. The correction acts on other bodies outside that radius and applies the equal-and-opposite translational reaction to the planet. The Solar System uses zero gravitational softening for this option. The field is axisymmetric, so its potential does not vary with rotation phase; the stored sidereal rotation period is reference metadata, not a separately integrated spin. The option holds pole directions fixed and does not model spin precession, exchange with spin angular momentum, non-axisymmetric gravity, odd zonal harmonics or relativistic frame-dragging. The equal-and-opposite reaction preserves translational linear momentum, but orbital angular momentum alone is not exactly conserved because the corresponding spin-torque evolution is omitted. When enabled in the Solar System preset and EIH is selected, these remain Newtonian-order additions to the 1PN point-mass field; this is a hybrid, not a fully relativistic multipole model.</p>

    <p><b>EIH 1PN</b> implements the full N-body Einstein–Infeld–Hoffmann point-mass equations through first post-Newtonian order in harmonic barycentric coordinates. It includes velocity-dependent terms and uses implicit KDK integration with the selected substep count. The final half-kick uses exactly two fixed-point (Picard) iterations at every substep; the iteration count is fixed and is not selectable. This is a weak-field, slow-motion approximation to General Relativity, not exact General Relativity: it does not model strong-field effects, gravitational radiation, spin or extended-body structure. EIH's point-mass terms use unsoftened forces; the Newtonian softening setting is not applied in this mode. When enabled, the Solar System's J2/J4/J6 terms are added at Newtonian order.</p>

    <p>For presets with physical unit conversions, the speed of light is converted into the preset's simulation units. Dimensionless example presets use an explicit fallback of 1,000 simulation velocity units; this is a teaching convention, not a physical calibration. The collision-merging option remains a separate simplified collision model.</p>

    <p><b>Numerical precision:</b> JavaScript uses 64-bit floating-point numbers, providing about 15–16 significant decimal digits. The simulator uses compensated summation when accumulating gravitational accelerations, total momentum and centre-of-mass quantities. This reduces rounding loss in long sums, but it does not make the arithmetic arbitrary-precision, remove integration error, or eliminate the sensitivity of chaotic systems to small numerical differences.</p>

    <p>You may notice that the planets and other bodies do not always orbit around a stationary centre. The whole system can travel through space while the bodies continue their orbital motion. Depending on the camera angle, this common translational motion may make the trajectories look sweeping or helicoidal.</p>

    <p>This is a consequence of the <b>initial total momentum</b> of the system; it is not, by itself, evidence that the relative orbits are wrong.</p>

    <h3>1. Every initial velocity contributes momentum</h3>
    <p>The momentum of body i is <b>𝐩ᵢ = mᵢ𝐯ᵢ</b>. The total momentum is <b>𝐏ₜₒₜₐₗ = Σ(mᵢ𝐯ᵢ)</b>, including all three spatial components.</p>
    <p>If the individual momenta do not balance, the total momentum is nonzero. For an isolated Newtonian system, internal gravitational forces cannot change total momentum, so the centre of mass continues moving at constant velocity. In EIH mode, the displayed centre and bulk-velocity operation retain the simulator's Newtonian mass-weighted coordinate convention; they are not a full first-post-Newtonian barycentre or relativistic momentum calculation.</p>

    <h3>2. The centre of mass can move</h3>
    <p>Total mass: <b>Mₜₒₜₐₗ = Σmᵢ</b>.</p>
    <p>Centre-of-mass velocity: <b>𝐕꜀ₘ = 𝐏ₜₒₜₐₗ / Mₜₒₜₐₗ</b>.</p>
    <p>Each body's motion combines its motion relative to the centre of mass with the common translational motion of that centre. The apparent path also depends on the reference frame and camera projection.</p>
    <p><b>Important:</b> The camera and simulated motion are three-dimensional. A body with z = 0 and v<sub>z</sub> = 0 remains in the original x-y plane under the symmetric Newtonian equations unless another body or initial condition produces an out-of-plane gravitational interaction.</p>

    <h3>3. Choosing a stationary Newtonian centre-of-mass frame</h3>
    <p>For a Newtonian system, a stationary centre of mass can be obtained by subtracting the same centre-of-mass velocity from every body's velocity:</p>
    <p><b>𝐯ᵢ′ = 𝐯ᵢ − 𝐕꜀ₘ</b></p>
    <p>Component by component: <b>vₓᵢ′ = vₓᵢ − V꜀ₘ,ₓ</b>, <b>vᵧᵢ′ = vᵧᵢ − V꜀ₘ,ᵧ</b>, and <b>v𝓏ᵢ′ = v𝓏ᵢ − V꜀ₘ,𝓏</b>.</p>
    <p>Then <b>𝐏ₜₒₜₐₗ′ = 0</b>. Positions, masses and relative velocities are unchanged; only the common translational motion is removed.</p>
    <p><b>Do not set every velocity to zero.</b> That would destroy the initial orbital conditions. In Newtonian mode, the control removes the mass-weighted centre-of-mass velocity. In EIH mode it applies the same low-velocity coordinate boost as an approximation; it does not transform the system using the exact 1PN conserved momentum. The trail history is restarted because its old points belong to the previous reference frame.</p>

    <h3>4. What about the Solar System?</h3>
    <p>The Sun is not an absolutely stationary centre. It moves in response to the gravitational influence of the planets and the other bodies in the Solar System. Astronomers often describe this motion in a <b>barycentric reference frame</b>, in which the centre of mass of the system is at rest. The Sun and planets all move around that common centre of mass.</p>
    <p>Neither a drifting nor a zero-total-momentum configuration is inherently more physical. They describe the same internal Newtonian dynamics in different inertial reference frames.</p>

    <h3>5. Illustrative preset names</h3>
    <p>The four-planet preset uses the names Proxima Centauri b, GJ 3998 b, TRAPPIST-1 e and OGLE-2005-BLG-390L b as illustrative labels. These planets belong to different real star systems; the simulated masses, distances, velocities and orbits are not their measured physical parameters. The comet-flyby preset also uses familiar astronomical names, but its parameters are illustrative rather than a reconstruction of a real comet's ephemeris.</p>

    <div class="row" style="margin-top:18px"><button id="closeReadme" class="main">Close</button></div>
  `;
  document.body.appendChild(dialog);
})(window);
