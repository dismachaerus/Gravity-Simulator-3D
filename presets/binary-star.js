/* Binary star with a planet. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "binary-star",
    name: "Binary star and a planet",
    settings: {
      units: { lengthUnit: "simulation length unit", massUnit: "simulation mass unit", timeUnit: "simulation time unit" },
      physics: { model: "newtonian", G: 1, softening: 0.04 },
      integration: { method: "leapfrogKDK", timeStep: 0.01, substeps: 1 },
      collision: { model: "mergeOverlap", massRadiusScale: 1.2 },
      fitMode: "percentile"
    },
    createBodies: function (api) {
      var bodies = [
        api.mk("Star A",500,-40,0,0,-1.77,35),
        api.mk("Star B",500,40,0,0,1.77,15)
      ];
      bodies.push(api.orbit(api.mk("c",1000,0,0,0,0),"Planet",1,250,0.8,200));
      return bodies;
    }
  });
})(window);
