/* User presets: storage only. Saved in this browser and registered beside the built-ins. */
(function (root) {
  "use strict";
  var KEY = "gravitySimulator.userPresets.v1", presets = root.GravitySimulatorPresets;
  var SKIP = ["id", "ax", "ay", "az", "tr", "anchor"];

  function read() {
    try { return JSON.parse(root.localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function write(all) { root.localStorage.setItem(KEY, JSON.stringify(all)); }
  function byId(id) {
    return Object.keys(presets).map(function (k) { return presets[k]; })
      .filter(function (p) { return p.id === id; })[0];
  }
  /* A record keeps the bodies; units and physics come from the built-in preset it started from. */
  function register(name, record) {
    var base = byId(record.baseId);
    if (!base || !Array.isArray(record.bodies)) return;
    var settings = Object.assign({}, base.settings);
    delete settings.moonTiers; /* the moon selector would reload the built-in bodies */
    root.unregisterGravityPreset(name);
    root.registerGravityPreset({
      id: "user:" + name, name: name, baseId: record.baseId, userPreset: true, settings: settings,
      createBodies: function (api) {
        return record.bodies.map(function (s) {
          var b = api.mk(s.name, s.m, s.x, s.y, s.vx, s.vy, s.hue, s.z, s.vz, s.visualRadius);
          return Object.assign(b, JSON.parse(JSON.stringify(s)));
        });
      }
    });
  }

  function exportFile() {
    return JSON.stringify({
      format: "gravity-simulator-user-presets",
      version: 1,
      updatedAt: new Date().toISOString(),
      presets: read()
    }, null, 2);
  }

  function importFile(text) {
    var data;
    try { data = JSON.parse(text); }
    catch (e) { throw new Error("The selected file is not valid JSON."); }
    if (!data || data.format !== "gravity-simulator-user-presets" || data.version !== 1 ||
        !data.presets || typeof data.presets !== "object" || Array.isArray(data.presets)) {
      throw new Error("This is not a supported Gravity Simulator preset file (expected format version 1).");
    }
    var next = Object.create(null);
    Object.keys(data.presets).forEach(function (name) {
      var record = data.presets[name];
      if (!name || name.length > 40 || name.trim() !== name)
        throw new Error("Invalid preset name in file: " + name);
      if (presets[name] && !presets[name].userPreset)
        throw new Error("The file contains a built-in preset name: " + name);
      if (!record || typeof record.baseId !== "string" || !byId(record.baseId) || !Array.isArray(record.bodies))
        throw new Error("Preset " + name + " has an invalid base preset or body list.");
      record.bodies.forEach(function (body, index) {
        var invalid = [];
        if (!body || typeof body !== "object") invalid.push("body");
        else {
          if (typeof body.name !== "string") invalid.push("name");
          if (!Number.isFinite(body.m) || body.m < 0.01) invalid.push("m");
          ["x", "y", "z", "vx", "vy", "vz"].forEach(function (key) {
            if (!Number.isFinite(body[key])) invalid.push(key);
          });
        }
        if (invalid.length)
          throw new Error("Preset " + name + " contains invalid body data at item " + (index + 1) + " (fields: " + invalid.join(", ") + ").");
      });
      next[name] = JSON.parse(JSON.stringify(record));
    });
    write(next);
    Object.keys(presets).forEach(function (name) {
      if (presets[name] && presets[name].userPreset) root.unregisterGravityPreset(name);
    });
    Object.keys(next).forEach(function (name) { register(name, next[name]); });
    return Object.keys(next);
  }

  root.GravityUserPresets = {
    exportFile: exportFile,
    importFile: importFile,
    names: function () { return Object.keys(read()).filter(function (n) { return presets[n] && presets[n].userPreset; }); },
    isBuiltIn: function (name) { return !!presets[name] && !presets[name].userPreset; },
    save: function (name, snapshot) {
      var all = read();
      all[name] = {
        baseId: snapshot.baseId,
        bodies: snapshot.bodies.map(function (b) {
          var out = {};
          Object.keys(b).forEach(function (k) { if (SKIP.indexOf(k) < 0) out[k] = b[k]; });
          return out;
        })
      };
      write(all); /* throws if the browser refuses, before anything is registered */
      register(name, all[name]);
    },
    remove: function (name) {
      var all = read();
      delete all[name];
      write(all);
      if (presets[name] && presets[name].userPreset) root.unregisterGravityPreset(name);
    }
  };

  var saved = read();
  Object.keys(saved).forEach(function (n) { if (!presets[n]) register(n, saved[n]); });
})(window);
