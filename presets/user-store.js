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

  root.GravityUserPresets = {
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
