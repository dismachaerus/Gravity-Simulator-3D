/* User presets: storage only. Saved in this browser and registered beside the built-ins. */
(function (root) {
  "use strict";
  var KEY = "gravitySimulator.userPresets.v1", presets = root.GravitySimulatorPresets;
  var SKIP = ["id", "ax", "ay", "az", "tr", "anchor"];

  var listeners = [];
  function changed(name, removed) { listeners.forEach(function (fn) { fn(name, removed); }); }
  /* Unreadable data is copied aside before anything can overwrite it. */
  function read() {
    var raw = root.localStorage.getItem(KEY);
    if (!raw) return {};
    try {
      var data = JSON.parse(raw);
      if (data && typeof data === "object" && !Array.isArray(data)) return data;
    } catch (e) {}
    root.localStorage.setItem(KEY + ".damaged", raw);
    return {};
  }
  function parseFile(text) {
    var data;
    try { data = JSON.parse(text); }
    catch (e) { throw new Error("The selected file is not valid JSON."); }
    if (!data || data.format !== "gravity-simulator-user-presets" || data.version !== 1 ||
        !data.presets || typeof data.presets !== "object" || Array.isArray(data.presets)) {
      throw new Error("This is not a supported Gravity Simulator preset file (expected format version 1).");
    }
    return data.presets;
  }
  function wrap(all) {
    return JSON.stringify({ format: "gravity-simulator-user-presets", version: 1,
      updatedAt: new Date().toISOString(), presets: all }, null, 2);
  }
  /* New file contents: everything already in the file stays, except what the user just saved or deleted. */
  function fileText(current, names, removed) {
    var mine = read(), out = current ? parseFile(current) : {};
    Object.keys(mine).forEach(function (n) { if (!Object.prototype.hasOwnProperty.call(out, n) || names.indexOf(n) >= 0) out[n] = mine[n]; });
    if (removed) delete out[removed];
    return wrap(out);
  }
  function conflicts(text) {
    var mine = read(), theirs = parseFile(text);
    return Object.keys(theirs).filter(function (n) { return mine[n] && JSON.stringify(mine[n]) !== JSON.stringify(theirs[n]); });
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
    settings.physics = Object.assign({}, base.settings.physics || {});
    var savedModel = record.physicsModel || settings.physics.model;
    if (root.GravityPhysicsModels && root.GravityPhysicsModels[savedModel]) settings.physics.model = savedModel;
    if (record.zonalHarmonics != null) settings.physics.zonalHarmonics = record.zonalHarmonics === true;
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

  function exportFile() { return wrap(read()); }

  /* Merge: presets only in this browser stay. On equal names the file wins, unless keepMine. */
  function importFile(text, keepMine) {
    var incoming = parseFile(text), mine = read();
    var next = Object.create(null);
    Object.keys(incoming).forEach(function (name) {
      var record = incoming[name];
      if (!name || name.length > 40 || name.trim() !== name)
        throw new Error("Invalid preset name in file: " + name);
      if (presets[name] && !presets[name].userPreset)
        throw new Error("The file contains a built-in preset name: " + name);
      if (!record || typeof record.baseId !== "string" || !byId(record.baseId) || !Array.isArray(record.bodies))
        throw new Error("Preset " + name + " has an invalid base preset or body list.");
      if (record.physicsModel != null &&
          (!root.GravityPhysicsModels || !root.GravityPhysicsModels[record.physicsModel]))
        throw new Error("Preset " + name + " names an unavailable physics model: " + record.physicsModel);
      if (record.zonalHarmonics != null && typeof record.zonalHarmonics !== "boolean")
        throw new Error("Preset " + name + " has an invalid planetary zonal-gravity setting.");
      record.bodies.forEach(function (body, index) {
        var invalid = [];
        if (!body || typeof body !== "object") invalid.push("body");
        else {
          if (typeof body.name !== "string") invalid.push("name");
          if (!Number.isFinite(body.m) || body.m <= 0) invalid.push("m");
          ["x", "y", "z", "vx", "vy", "vz"].forEach(function (key) {
            if (!Number.isFinite(body[key])) invalid.push(key);
          });
        }
        if (invalid.length)
          throw new Error("Preset " + name + " contains invalid body data at item " + (index + 1) + " (fields: " + invalid.join(", ") + ").");
      });
      next[name] = JSON.parse(JSON.stringify(record));
    });
    Object.keys(mine).forEach(function (name) { if (keepMine || !next[name]) next[name] = mine[name]; });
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
    fileText: fileText,
    conflicts: conflicts,
    onChange: function (fn) { listeners.push(fn); },
    names: function () { return Object.keys(read()).filter(function (n) { return presets[n] && presets[n].userPreset; }); },
    isBuiltIn: function (name) { return !!presets[name] && !presets[name].userPreset; },
    save: function (name, snapshot) {
      var all = read();
      all[name] = {
        baseId: snapshot.baseId,
        physicsModel: snapshot.physicsModel || (byId(snapshot.baseId).settings.physics || {}).model || "newtonian",
        zonalHarmonics: snapshot.zonalHarmonics === true,
        bodies: snapshot.bodies.map(function (b) {
          var out = {};
          Object.keys(b).forEach(function (k) { if (SKIP.indexOf(k) < 0) out[k] = b[k]; });
          return out;
        })
      };
      write(all); /* throws if the browser refuses, before anything is registered */
      register(name, all[name]);
      changed(name, false);
    },
    remove: function (name) {
      var all = read();
      delete all[name];
      write(all);
      if (presets[name] && presets[name].userPreset) root.unregisterGravityPreset(name);
      changed(name, true);
    }
  };

  var saved = read();
  Object.keys(saved).forEach(function (n) { if (!presets[n]) register(n, saved[n]); });
})(window);
