/* Preset registry. Each preset is defined in its own file. */
/* Keep this registry lightweight: body data and numerical settings live with each preset. */
(function (root) {
  "use strict";
  var registry = Object.create(null);

  root.registerGravityPreset = function (definition) {
    if (!definition || typeof definition.name !== "string" ||
        typeof definition.createBodies !== "function") {
      throw new Error("Invalid Gravity Simulator preset definition.");
    }
    if (registry[definition.name]) {
      throw new Error("Duplicate Gravity Simulator preset: " + definition.name);
    }
    registry[definition.name] = definition;
  };

  root.GravitySimulatorPresets = registry;
})(window);
