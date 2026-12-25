/* Comet flyby. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "comet-flyby",
    name: "Comet flyby",
    settings: { physics: { softening: 0.04, substeps: 1 }, fitMode: "percentile" },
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
