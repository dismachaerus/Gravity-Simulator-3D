/* Figure-eight three-body solution. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "figure-eight",
    name: "Figure-eight three-body",
    settings: {
      units: { lengthUnit: "simulation length unit", massUnit: "simulation mass unit", timeUnit: "simulation time unit" },
      physics: { model: "newtonian", G: 1, softening: 0.04 },
      integration: { method: "leapfrogKDK", timeStep: 0.01, substeps: 1 },
      collision: { model: "mergeOverlap", massRadiusScale: 1.2 },
      fitMode: "percentile"
    },
    createBodies: function (api) {
      var L=100,k=Math.sqrt(10),u=0.466203685*k,w=0.43236573*k;
      return [
        api.mk("A",1000,-0.97000436*L,0.24308753*L,u,w,200),
        api.mk("B",1000,0.97000436*L,-0.24308753*L,u,w,30),
        api.mk("C",1000,0,0,-2*u,-2*w,120)
      ];
    }
  });
})(window);
