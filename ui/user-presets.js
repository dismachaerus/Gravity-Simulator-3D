/* "My presets" button and panel. Talks to the engine only through window.GravitySimulator. */
(function (root) {
  "use strict";
  /* The engine calls this once it is ready. */
  root.initUserPresetsUI = function (sim) {
  var store = root.GravityUserPresets;
  var stage = document.getElementById("stage");
  if (!store || !sim || !stage) return;

  function make(tag, parent, props) {
    var el = Object.assign(document.createElement(tag), props || {});
    parent.appendChild(el);
    return el;
  }
  make("style", document.head, { textContent:
    "#myPresets{position:absolute;left:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:20;display:flex;flex-direction:column-reverse;align-items:flex-start;gap:8px}" +
    "#myPresetsPanel{width:260px;max-height:50vh;overflow:auto;padding:12px;border-radius:8px;background:#101827;color:#e8edf5;border:1px solid #33415c;font-size:13px}" +
    "#myPresetsPanel[hidden]{display:none}#myPresetsPanel input{width:100%;box-sizing:border-box;margin:6px 0}" +
    "#myPresetsPanel li{display:flex;gap:6px;align-items:center;margin-top:6px}#myPresetsPanel li span{flex:1;overflow-wrap:anywhere}#myPresetsPanel ul{list-style:none;padding:0}" });

  var box = make("div", stage, { id: "myPresets" });
  var toggle = make("button", box, { type: "button", textContent: "My presets" });
  var panel = make("div", box, { id: "myPresetsPanel", hidden: true });
  make("label", panel, { textContent: "Save the bodies as they are now", htmlFor: "myPresetName" });
  var input = make("input", panel, { id: "myPresetName", maxLength: 40, placeholder: "Preset name" });
  var saveButton = make("button", panel, { type: "button", textContent: "Save preset" });
  var message = make("p", panel);
  message.setAttribute("role", "status");
  var list = make("ul", panel);

  function render() {
    list.textContent = "";
    var names = store.names();
    if (!names.length) make("li", list, { textContent: "No saved presets yet." });
    names.forEach(function (name) {
      var row = make("li", list);
      make("span", row, { textContent: name });
      make("button", row, { type: "button", textContent: "Load" }).onclick = function () { sim.loadPreset(name); };
      make("button", row, { type: "button", textContent: "Delete" }).onclick = function () {
        if (!root.confirm("Delete preset “" + name + "”?")) return;
        try { store.remove(name); } catch (e) { message.textContent = "Could not delete: browser storage is unavailable."; return; }
        sim.refreshPresets();
        message.textContent = "Deleted “" + name + "”.";
        render();
      };
    });
  }
  saveButton.onclick = function () {
    var name = input.value.trim();
    if (!name) { message.textContent = "Type a name first."; return; }
    if (store.isBuiltIn(name)) { message.textContent = "That name belongs to a built-in preset."; return; }
    if (store.names().indexOf(name) >= 0 && !root.confirm("Replace preset “" + name + "”?")) return;
    try { store.save(name, sim.snapshot()); } catch (e) { message.textContent = "Could not save: browser storage is full or blocked."; return; }
    sim.refreshPresets(name);
    message.textContent = "Saved “" + name + "”.";
    render();
  };
  toggle.setAttribute("aria-expanded", "false");
  toggle.onclick = function () {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) render();
  };
  };
})(window);
