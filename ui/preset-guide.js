/* Preset guide and launch panel. Uses the active preset as the source of physics and units. */
(function (root) {
  "use strict";

  root.initPresetGuideUI = function (sim) {
    var trigger = document.getElementById("presetGuide");
    var presetList = document.getElementById("preset");
    if (!trigger || !presetList || !sim || typeof sim.startEmpty !== "function") return;

    var style = document.createElement("style");
    style.textContent = [
      "#presetGuideDialog{width:min(820px,calc(100vw - 24px));max-width:820px;max-height:88vh;padding:0;overflow:auto;border:1px solid rgba(135,164,255,.48);border-radius:18px;background:#0a1021;color:#eef3ff;box-shadow:0 28px 90px rgba(0,0,0,.62)}",
      "#presetGuideDialog::backdrop{background:rgba(3,5,16,.78);backdrop-filter:blur(8px)}",
      "#presetGuideDialog .pg-head{position:relative;padding:26px 30px 22px;background:radial-gradient(ellipse at 90% 0,rgba(86,110,255,.30),transparent 42%),linear-gradient(130deg,#17143c,#101c39 62%,#082b3d);border-bottom:1px solid rgba(145,173,255,.2)}",
      "#presetGuideDialog .pg-kicker{margin:0 0 7px;color:#8ee9ff;font:700 10px/1.2 system-ui,sans-serif;letter-spacing:.19em;text-transform:uppercase}",
      "#presetGuideDialog h2{margin:0;color:#fff;font-size:25px;line-height:1.16;letter-spacing:-.025em}",
      "#presetGuideDialog .pg-lead{max-width:650px;margin:9px 0 0;color:#c5d2f3;font-size:13px;line-height:1.6}",
      "#presetGuideDialog .pg-close{position:absolute;right:17px;top:17px;width:34px;min-height:34px;padding:0;border:1px solid rgba(191,205,255,.3);border-radius:50%;background:rgba(10,18,42,.58);color:#eaf1ff;font-size:21px;line-height:1}",
      "#presetGuideDialog .pg-body{padding:22px 26px 26px}",
      "#presetGuideDialog .pg-choices{display:grid;grid-template-columns:1fr 1fr;gap:12px}",
      "#presetGuideDialog .pg-card{min-width:0;padding:17px;border:1px solid rgba(132,157,220,.25);border-radius:13px;background:linear-gradient(145deg,rgba(32,43,82,.88),rgba(14,27,51,.94));box-shadow:inset 0 1px 0 rgba(255,255,255,.035)}",
      "#presetGuideDialog .pg-card.pg-empty{border-color:rgba(102,218,255,.48);background:radial-gradient(ellipse at 100% 0,rgba(69,197,255,.13),transparent 45%),linear-gradient(145deg,rgba(30,46,87,.95),rgba(11,29,53,.98))}",
      "#presetGuideDialog .pg-tag{display:block;margin:0 0 7px;color:#90a8ed;font:700 10px/1.3 system-ui,sans-serif;letter-spacing:.15em;text-transform:uppercase}",
      "#presetGuideDialog h3{margin:0 0 6px;color:#f5f7ff;font-size:16px;line-height:1.3}",
      "#presetGuideDialog .pg-card p{margin:0 0 13px;color:#b9c7e7;font-size:12px;line-height:1.55}",
      "#presetGuideDialog label{display:block;margin:12px 0 6px;color:#d9e3fb;font-size:11px;font-weight:650}",
      "#presetGuideDialog select{width:100%;min-height:39px;padding:7px 10px;border:1px solid rgba(139,165,222,.38);border-radius:7px;background:#0a1429;color:#eff4ff;font:13px system-ui,sans-serif}",
      "#presetGuideDialog button.pg-action{width:100%;margin-top:11px;min-height:39px;padding:8px 13px;border:1px solid #78dfff;border-radius:8px;background:linear-gradient(105deg,#56c9f4,#8a8bff 58%,#b77bff);color:#08142b;font:750 12px system-ui,sans-serif;cursor:pointer;box-shadow:0 5px 18px rgba(77,169,255,.18)}",
      "#presetGuideDialog button.pg-action.secondary{border-color:rgba(151,177,238,.42);background:rgba(31,49,88,.78);color:#eaf1ff;box-shadow:none}",
      "#presetGuideDialog button:disabled{opacity:.42;cursor:not-allowed}",
      "#presetGuideDialog .pg-section-title{display:flex;align-items:center;gap:9px;margin:23px 0 11px;color:#f5f7ff;font-size:14px}",
      "#presetGuideDialog .pg-section-title:after{content:'';height:1px;flex:1;background:linear-gradient(90deg,rgba(122,161,235,.35),transparent)}",
      "#presetGuideDialog .pg-steps{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0;padding:0;list-style:none;counter-reset:guide}",
      "#presetGuideDialog .pg-steps li{position:relative;min-width:0;padding:13px 13px 13px 42px;border:1px solid rgba(120,147,204,.18);border-radius:10px;background:rgba(20,31,58,.68);color:#bdcbe8;font-size:12px;line-height:1.55;counter-increment:guide}",
      "#presetGuideDialog .pg-steps li:before{content:counter(guide,decimal-leading-zero);position:absolute;left:13px;top:12px;color:#77dff9;font:750 11px system-ui,sans-serif;letter-spacing:.04em}",
      "#presetGuideDialog .pg-steps b{color:#f4f7ff;font-weight:700}",
      "#presetGuideDialog .pg-units{margin:13px 0 0;padding:11px 13px;border-left:2px solid #7cdcf4;border-radius:0 7px 7px 0;background:rgba(53,115,157,.12);color:#c3d6f1;font-size:11px;line-height:1.55}",
      "#presetGuideDialog .pg-units b{color:#effaff}",
      "#presetGuideDialog .pg-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:18px;padding-top:14px;border-top:1px solid rgba(129,153,206,.2)}",
      "#presetGuideDialog .pg-status{min-height:18px;margin:0;color:#9be7f8;font-size:11px}",
      "#presetGuideDialog .pg-foot button{min-height:34px;padding:6px 13px;border:1px solid rgba(151,177,238,.35);border-radius:7px;background:rgba(30,47,83,.75);color:#eef3ff;font-size:12px;cursor:pointer}",
      "@media(max-width:620px){#presetGuideDialog .pg-head{padding:23px 20px 19px}#presetGuideDialog h2{font-size:21px}#presetGuideDialog .pg-body{padding:16px}#presetGuideDialog .pg-choices,#presetGuideDialog .pg-steps{grid-template-columns:1fr}#presetGuideDialog .pg-foot{align-items:flex-start;flex-direction:column}}"
    ].join("");
    document.head.appendChild(style);

    var dialog = document.createElement("dialog");
    dialog.id = "presetGuideDialog";
    dialog.className = "preset-guide-dialog";
    dialog.setAttribute("aria-labelledby", "presetGuideTitle");
    dialog.innerHTML = [
      '<div class="pg-head">',
      '  <p class="pg-kicker">Gravity Simulator 3D · Preset studio</p>',
      '  <h2 id="presetGuideTitle">Build a universe of your own.</h2>',
      '  <p class="pg-lead">Start with a clean space or reopen a system you saved. Then place bodies, set their mass and 3D motion, and save the complete arrangement as your own preset.</p>',
      '  <button type="button" class="pg-close" id="presetGuideClose" aria-label="Close guide">×</button>',
      '</div>',
      '<div class="pg-body">',
      '  <div class="pg-choices">',
      '    <section class="pg-card pg-empty">',
      '      <span class="pg-tag">01 · New system</span>',
      '      <h3>Start in empty space</h3>',
      '      <p>Choose the preset whose physics, units, integration and collision rules you want to use. Its bodies will be cleared.</p>',
      '      <label for="presetGuideBase">Use settings from</label>',
      '      <select id="presetGuideBase" aria-label="Base preset for an empty system"></select>',
      '      <button type="button" class="pg-action" id="presetGuideStartEmpty">Start with empty space</button>',
      '    </section>',
      '    <section class="pg-card">',
      '      <span class="pg-tag">02 · Continue a system</span>',
      '      <h3>Open a saved preset</h3>',
      '      <p>Load one of your own saved arrangements. You can edit it, add or remove bodies, and save a new version.</p>',
      '      <label for="presetGuideSaved">Your saved presets</label>',
      '      <select id="presetGuideSaved" aria-label="Saved user presets"></select>',
      '      <button type="button" class="pg-action secondary" id="presetGuideLoadSaved">Load saved preset</button>',
      '    </section>',
      '  </div>',
      '  <h3 class="pg-section-title">Place and define your bodies</h3>',
      '  <ol class="pg-steps">',
      '    <li><b>Set the physical values.</b> In the Bodies section, enter <b>Mass (m)</b>, position <b>x, y, z</b>, and velocity <b>vx, vy, vz</b>. Press <b>Add body</b> to create it at those exact coordinates and velocities.</li>',
      '    <li><b>Place by dragging.</b> Turn on <b>Place by dragging on the canvas</b>. The drag start sets <b>x-y position</b>; the drag direction and length set <b>vx-vy</b> (scaled by the placement tool). The <b>z</b> and <b>vz</b> boxes supply the third dimension.</li>',
      '    <li><b>Edit or remove a body.</b> Click a body to select it. Change the fields and press <b>Update selected</b>; only values changed since selection are applied. Use <b>Delete</b> to remove the selected body.</li>',
      '    <li><b>Save your system.</b> Open <b>My presets</b> at the lower-left of the space view, enter a name and choose <b>Save preset</b>. Saving the same name again replaces it after confirmation.</li>',
      '  </ol>',
      '  <p class="pg-units"><b>Keep the units consistent.</b> Mass uses the base preset mass unit; x, y and z use its length unit; vx, vy and vz use its length-per-time unit. Values are not automatically converted from SI. The drawn-body-size slider changes appearance only, not gravity or physical collision radii.</p>',
      '  <div class="pg-foot"><p class="pg-status" id="presetGuideStatus" role="status" aria-live="polite"></p><button type="button" id="presetGuideDone">Close guide</button></div>',
      '</div>'
    ].join("");
    document.body.appendChild(dialog);

    var baseSelect = dialog.querySelector("#presetGuideBase");
    var savedSelect = dialog.querySelector("#presetGuideSaved");
    var loadSaved = dialog.querySelector("#presetGuideLoadSaved");
    var status = dialog.querySelector("#presetGuideStatus");

    function addOption(select, value, label) {
      var option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
    }

    function refreshChoices() {
      baseSelect.textContent = "";
      Array.prototype.forEach.call(presetList.options, function (option) {
        addOption(baseSelect, option.value, option.textContent.replace(/^Preset:\s*/, ""));
      });
      var preferred = sim.currentPresetName ? sim.currentPresetName() : presetList.value;
      if (preferred && Array.prototype.some.call(baseSelect.options, function (o) { return o.value === preferred; })) {
        baseSelect.value = preferred;
      } else if (baseSelect.options.length) {
        baseSelect.selectedIndex = 0;
      }

      savedSelect.textContent = "";
      var names = root.GravityUserPresets ? root.GravityUserPresets.names() : [];
      if (!names.length) {
        addOption(savedSelect, "", "No saved presets yet");
        savedSelect.disabled = true;
        loadSaved.disabled = true;
      } else {
        names.forEach(function (name) { addOption(savedSelect, name, name); });
        savedSelect.disabled = false;
        loadSaved.disabled = false;
      }
    }

    trigger.setAttribute("aria-expanded", "false");
    trigger.onclick = function () {
      refreshChoices();
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
      trigger.setAttribute("aria-expanded", "true");
    };
    function close() {
      if (typeof dialog.close === "function" && dialog.open) dialog.close();
      else dialog.removeAttribute("open");
      trigger.setAttribute("aria-expanded", "false");
    }
    dialog.querySelector("#presetGuideClose").onclick = close;
    dialog.querySelector("#presetGuideDone").onclick = close;
    dialog.addEventListener("click", function (event) {
      if (event.target === dialog) close();
    });
    dialog.addEventListener("close", function () { trigger.setAttribute("aria-expanded", "false"); });

    dialog.querySelector("#presetGuideStartEmpty").onclick = function () {
      var baseName = baseSelect.value;
      if (!baseName) { status.textContent = "Choose a base preset first."; return; }
      var count = sim.snapshot().bodies.length;
      if (count && !root.confirm("Start with empty space? This clears the current unsaved bodies. Save them first if you need to keep them.")) return;
      try {
        sim.startEmpty(baseName);
        close();
      } catch (error) {
        status.textContent = error && error.message ? error.message : "The empty system could not be started.";
      }
    };
    loadSaved.onclick = function () {
      var name = savedSelect.value;
      if (!name) return;
      var count = sim.snapshot().bodies.length;
      if (count && !root.confirm("Load " + name + "? The current unsaved body changes will be replaced.")) return;
      try {
        sim.loadPreset(name);
        close();
      } catch (error) {
        status.textContent = error && error.message ? error.message : "The saved preset could not be loaded.";
      }
    };
  };
})(window);
