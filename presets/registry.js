/* Preset registry. Each preset is defined in its own file. */
/* Presets own body data, units, physics model, integrator and display policy. */
(function (root) {
  "use strict";
  var registry = Object.create(null);

  root.registerGravityPreset = function (definition) {
    if (!definition || typeof definition.name !== "string" ||
        typeof definition.createBodies !== "function" || !definition.settings || !definition.settings.physics || !definition.settings.integration || !definition.settings.collision) {
      throw new Error("Invalid Gravity Simulator preset definition.");
    }
    if (registry[definition.name]) {
      throw new Error("Duplicate Gravity Simulator preset: " + definition.name);
    }
    registry[definition.name] = definition;
  };

  root.unregisterGravityPreset = function (name) { delete registry[name]; };

  root.GravitySimulatorPresets = registry;
})(window);
