/* Comet flyby. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "comet-flyby",
    name: "Comet flyby",
    settings: {
      units: { lengthUnit: "simulation length unit", massUnit: "simulation mass unit", timeUnit: "simulation time unit" },
      physics: { model: "newtonian", G: 1, softening: 0.04 },
      integration: { method: "leapfrogKDK", timeStep: 0.01, substeps: 1 },
      collision: { model: "mergeOverlap", massRadiusScale: 1.2 },
      fitMode: "percentile"
    },
    createBodies: function (api) {
      var star=api.mk("Sun",1000,0,0,0,0,40);
      return [
        star,
        api.orbit(star,"Jupiter",3,100,0,210),
        api.orbit(star,"Ceres",0.5,160,3,140),
        api.mk("1P/Halley",0.05,-380,170,3.2,-0.9,180)
      ];
    }
  });
})(window);
