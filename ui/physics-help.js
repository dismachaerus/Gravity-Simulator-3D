/* General simulator help. Preset-specific names, values and physics notes belong to their own modules. */
(function (root) {
  "use strict";

  var dialog = document.createElement("dialog");
  dialog.id = "readmeDialog";
  dialog.style.cssText = "max-width:min(680px,calc(100vw - 28px));max-height:85vh;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--ink);padding:22px;box-shadow:0 18px 60px rgba(0,0,0,.4)";
  dialog.innerHTML = \`
    <h2 style="font-size:19px;margin:0 0 12px">How the simulation works — and why bodies may drift</h2>
    <p>This is a real-time, three-dimensional N-body simulation, not a pre-rendered animation with fixed orbital paths. At every integration step, the active model evaluates the interaction between bodies using their current positions. Each body influences the others, so trajectories evolve in response to the system's changing state.</p>
    <p>The active preset selects its force model, integration method, collision model, units and numerical parameters. The engine coordinates those components; it does not prescribe one preset's physical constants or initial conditions for every system.</p>
    <p><b>Numerical precision:</b> JavaScript uses 64-bit floating-point numbers, providing about 15–16 significant decimal digits. More accurate summation can reduce rounding loss in long sums, but it does not remove integration error or eliminate the sensitivity of chaotic systems to small numerical differences.</p>
    <h3>1. Every initial velocity contributes momentum</h3>
    <p>The momentum of body i is <b>𝐩ᵢ = mᵢ𝐯ᵢ</b>. The total momentum is <b>𝐏ₜₒₜₐₗ = Σ(mᵢ𝐯ᵢ)</b>, including all three spatial components.</p>
    <p>For an isolated Newtonian system, internal gravitational forces cannot change total momentum. If the initial total momentum is nonzero, the centre of mass continues moving at constant velocity.</p>
    <h3>2. The centre of mass can move</h3>
    <p>Total mass: <b>Mₜₒₜₐₗ = Σmᵢ</b>.</p>
    <p>Centre-of-mass velocity: <b>𝐕꜀ₘ = 𝐏ₜₒₜₐₗ / Mₜₒₜₐₗ</b>.</p>
    <p>Each body's motion combines its motion relative to the centre of mass with the common translational motion of that centre. The apparent path also depends on the reference frame and camera projection.</p>
    <p><b>Important:</b> The camera and simulated motion are three-dimensional. A body with z = 0 and v<sub>z</sub> = 0 remains in the original x-y plane unless another body or initial condition produces an out-of-plane gravitational interaction.</p>
    <h3>3. Choosing a stationary Newtonian centre-of-mass frame</h3>
    <p>For a Newtonian system, a stationary centre of mass can be obtained by subtracting the same centre-of-mass velocity from every body's initial velocity:</p>
    <p><b>𝐯ᵢ′ = 𝐯ᵢ − 𝐕꜀ₘ</b></p>
    <p>Component by component: <b>vₓᵢ′ = vₓᵢ − V꜀ₘ,ₓ</b>, <b>vᵧᵢ′ = vᵧᵢ − V꜀ₘ,ᵧ</b>, and <b>v𝓏ᵢ′ = v𝓏ᵢ − V꜀ₘ,𝓏</b>.</p>
    <p>Then <b>𝐏ₜₒₜₐₗ′ = 0</b>. Positions, masses and relative velocities are unchanged; only the common translational motion is removed.</p>
    <p><b>Do not set every velocity to zero.</b> That would destroy the initial orbital conditions. Use <b>Set total momentum to zero</b> when the active model supports this Newtonian frame operation. The trail history is restarted because its old points belong to the previous reference frame.</p>
    <p>Neither a drifting nor a zero-total-momentum configuration is inherently more physical. They describe the same internal Newtonian dynamics in different inertial reference frames.</p>
    <div class="row" style="margin-top:18px"><button id="closeReadme" class="main">Close</button></div>
  \`;
  document.body.appendChild(dialog);
})(window);
