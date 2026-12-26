/* Central star with four planets. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "star-four-planets",
    name: "Star with four planets",
    settings: {
      units: { lengthUnit: "simulation length unit", massUnit: "simulation mass unit", timeUnit: "simulation time unit" },
      physics: { model: "newtonian", G: 1, softening: 0.04 },
      integration: { method: "leapfrogKDK", timeStep: 0.01, substeps: 1 },
      collision: { model: "mergeOverlap", massRadiusScale: 1.2 },
      fitMode: "percentile"
    },
    createBodies: function (api) {
      var star = api.mk("Central Star",1000,0,0,0,0,40);
      var bodies = [star];
      [[60,1,"Proxima Centauri b"],[100,2.5,"GJ 3998 b"],[160,0.6,"TRAPPIST-1 e"],[250,6,"OGLE-2005-BLG-390L b"]].forEach(function (planet, i) {
        bodies.push(api.orbit(star,planet[2],planet[1],planet[0],Math.random()*6.28,[10,150,200,260][i]));
      });
      return bodies;
    }
  });
})(window);
