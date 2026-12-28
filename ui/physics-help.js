/* General simulator help. Preset-specific names, values and physics notes belong to their own modules. */
(function (root) {
  "use strict";

  var dialog = document.createElement("dialog");
  dialog.id = "readmeDialog";
  dialog.style.cssText = "max-width:min(680px,calc(100vw - 28px));max-height:85vh;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--ink);padding:22px;box-shadow:0 18px 60px rgba(0,0,0,.4)";
  dialog.innerHTML = `
    <h2 style="font-size:19px;margin:0 0 12px">How the physics works — and why the bodies may drift</h2>

    <p>This is a <b>real-time, three-dimensional N-body simulation</b>, not a pre-rendered animation with fixed orbital paths. At every integration step, the active force model evaluates the interaction between bodies using their current positions and, where required, their velocities. Each body influences all the others, so trajectories evolve in response to their mutual gravitational interactions.</p>

    <p>Each preset selects its own force model, integration method, collision model, units and numerical parameters. The current presets use Newtonian gravity and a kick-drift-kick leapfrog integrator. A preset may use gravitational softening or unsoftened gravity, according to its own settings. Collision handling can merge overlapping bodies when enabled. The engine coordinates these components; it does not impose one preset's constants or initial conditions on every system. This is Newtonian simulation, not a relativistic ephemeris.</p>

    <p><b>Numerical precision:</b> JavaScript uses 64-bit floating-point numbers, providing about 15–16 significant decimal digits. The simulator uses compensated summation when accumulating gravitational accelerations, total momentum and centre-of-mass quantities. This reduces rounding loss in long sums, but it does not make the arithmetic arbitrary-precision, remove integration error, or eliminate the sensitivity of chaotic systems to small numerical differences.</p>

    <p>You may notice that the planets and other bodies do not always orbit around a stationary centre. The whole system can travel through space while the bodies continue their orbital motion. Depending on the camera angle, this common translational motion may make the trajectories look sweeping or helicoidal.</p>

    <p>This is a consequence of the <b>initial total momentum</b> of the system; it is not, by itself, evidence that the relative orbits are wrong.</p>

    <h3>1. Every initial velocity contributes momentum</h3>
    <p>The momentum of body i is <b>𝐩ᵢ = mᵢ𝐯ᵢ</b>. The total momentum is <b>𝐏ₜₒₜₐₗ = Σ(mᵢ𝐯ᵢ)</b>, including all three spatial components.</p>
    <p>If the individual momenta do not balance, the total momentum is nonzero. For an isolated Newtonian system, internal gravitational forces cannot change total momentum, so the centre of mass continues moving at constant velocity.</p>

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
    <p><b>Do not set every velocity to zero.</b> That would destroy the initial orbital conditions. Use <b>Set total momentum to zero</b> when the active model supports this Newtonian frame operation. The trail history is restarted because its old points belong to the previous reference frame.</p>

    <h3>4. What about the Solar System?</h3>
    <p>The Sun is not an absolutely stationary centre. It moves in response to the gravitational influence of the planets and the other bodies in the Solar System. Astronomers often describe this motion in a <b>barycentric reference frame</b>, in which the centre of mass of the system is at rest. The Sun and planets all move around that common centre of mass.</p>
    <p>Neither a drifting nor a zero-total-momentum configuration is inherently more physical. They describe the same internal Newtonian dynamics in different inertial reference frames.</p>

    <h3>5. Illustrative preset names</h3>
    <p>The four-planet preset uses the names Proxima Centauri b, GJ 3998 b, TRAPPIST-1 e and OGLE-2005-BLG-390L b as illustrative labels. These planets belong to different real star systems; the simulated masses, distances, velocities and orbits are not their measured physical parameters. The comet-flyby preset also uses familiar astronomical names, but its parameters are illustrative rather than a reconstruction of a real comet's ephemeris.</p>

    <div class="row" style="margin-top:18px"><button id="closeReadme" class="main">Close</button></div>
  `;
  document.body.appendChild(dialog);
})(window);
