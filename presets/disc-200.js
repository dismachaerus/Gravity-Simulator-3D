/* Disc of 200 bodies. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "disc-200",
    name: "Disc of 200 bodies",
    settings: {
      units: { lengthUnit: "simulation length unit", massUnit: "simulation mass unit", timeUnit: "simulation time unit" },
      physics: { model: "newtonian", G: 1, softening: 0.04 },
      integration: { method: "leapfrogKDK", timeStep: 0.01, substeps: 1 },
      collision: { model: "mergeOverlap", massRadiusScale: 1.2 },
      fitMode: "percentile"
    },
    createBodies: function (api) {
      var core=api.mk("Core",2500,0,0,0,0,40);
      var bodies=[core];
      for(var i=0;i<200;i++){
        var radius=50+Math.random()*280;
        var body=api.orbit(core,"",0.1+Math.random()*0.6,radius,Math.random()*6.28,200+Math.random()*80);
        body.vx*=1+(Math.random()-.5)*.06;
        body.vy*=1+(Math.random()-.5)*.06;
        body.name="Rock "+(i+1);
        bodies.push(body);
      }
      return bodies;
    }
  });
})(window);
