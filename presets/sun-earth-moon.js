/* Sun–Earth–Moon physical preset. */
(function (root) {
  "use strict";
  root.registerGravityPreset({
    id: "sun-earth-moon",
    name: "Sun – Earth – Moon (23 Dec 2026)",
    settings: {
      epochUTC: "2026-12-22T22:32:24Z",
      physicalUnits: true,
      addedBodyVisualScale: 20,
      addedBodyMinScreenRadius: 3,
      physics: { softening: 0.04, substeps: 1 },
      fitMode: "percentile",
      showSunDistance: false
    },
    createBodies: function (api) {
      var mk = api.mk;
      return [
        mk("Sun",8000000,0.000186875928815774,-0.014952963719766,0.00012360207008156,0.00000198070703519107,40,0.000000931302134387972,-0.000000000712421163128441,465.0467260962160),
        mk("Earth",24.027916929,-61.5018617701264,4917.89810291623,-40.635409298575,-0.655714254674618,200,-0.318221975896661,0.000907439716189714,4.258750455597228),
        mk("Moon",0.295544269,-58.3526961734098,4929.42286074308,-42.0658525792828,-0.305228862501343,50,0.662486629789559,-0.0544910475447394,1.1613801666229200)
      ];
    }
  });
})(window);
