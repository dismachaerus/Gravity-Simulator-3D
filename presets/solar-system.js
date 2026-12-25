/* Solar System preset and its preset-specific numerical/display settings. */
(function (root) {
  "use strict";

  var definition = {
    id: "solar-system",
    name: "Solar System (24 Dec 2026)",
    settings: {
      epochUTC: "2026-12-24T14:24:55Z",
      physicalUnits: true,
      physics: { softening: 0, substeps: 4 },
      fitMode: "full-extent",
      showSunDistance: true,
      moonTiers: {
        default: "Heavy",
        options: {
          "Light": ["Moon","Phobos","Deimos","Io","Europa","Ganymede","Callisto","Mimas","Enceladus","Tethys","Dione","Rhea","Titan","Iapetus","Miranda","Ariel","Umbriel","Titania","Oberon","Triton"],
          "Medium": ["Moon","Phobos","Deimos","Io","Europa","Ganymede","Callisto","Mimas","Enceladus","Tethys","Dione","Rhea","Titan","Iapetus","Miranda","Ariel","Umbriel","Titania","Oberon","Triton","Amalthea","Thebe","Himalia","Elara","Hyperion","Phoebe","Janus","Epimetheus","Atlas","Prometheus","Pandora","Pan","Helene","Portia","Puck","Nereid","Larissa","Proteus","Despina","Galatea"],
          "Heavy": null
        }
      },
      /* Satellite gravitational parameters in km^3/s^2. */
      moonGM: {Moon:4902.800,Phobos:0.0007087,Deimos:0.0000962,Amalthea:0.16456,Io:5959.91547,Europa:3202.71210,Ganymede:9887.83275,Callisto:7179.28340,Mimas:2.50349,Enceladus:7.21037,Tethys:41.21353,Dione:73.11607,Rhea:153.94175,Titan:8978.13710,Hyperion:0.37049,Iapetus:120.51511,Phoebe:0.55479,Janus:0.1266171470048143,Epimetheus:0.03513573795476823,Miranda:4.3,Ariel:83.5,Umbriel:85.1,Titania:226.9,Oberon:205.3,Triton:1428.49546,Thebe:0.03015,Himalia:0.15155,Nereid:0,Larissa:0.25484,Proteus:2.58342}
    },
    createBodies: function (api) {
      var ep = root.SOLAR_SYSTEM_EPHEMERIS;
      if (!ep || ep.epochUTC !== definition.settings.epochUTC || !Array.isArray(ep.bodies)) {
        throw new Error("Solar System ephemeris data is not available yet. The JPL Horizons build must finish first.");
      }

      var selectedMoons = definition.settings.moonTiers.options[api.moonTier];
      var sourceBodies = selectedMoons
        ? ep.bodies.filter(function (body) { return body.kind !== "moon" || selectedMoons.indexOf(body.name) !== -1; })
        : ep.bodies;
      var scale = 2 / ep.visualRadiusFactor;
      var moonIndex = 0;
      var solarBodyColors = {
        Sun:      { hue: 50,  saturation: "100%", lightness: "50%" }, /* yellow */
        Mercury:  { hue: 350, saturation: "90%",  lightness: "56%" }, /* red */
        Venus:    { hue: 125, saturation: "65%",  lightness: "46%" }, /* green */
        Earth:    { hue: 220, saturation: "85%",  lightness: "57%" }, /* blue */
        Mars:     { hue: 25,  saturation: "95%",  lightness: "55%" }, /* orange */
        Jupiter:  { hue: 280, saturation: "75%",  lightness: "52%" }, /* violet */
        Saturn:   { hue: 185, saturation: "95%",  lightness: "52%" }, /* cyan */
        Uranus:   { hue: 315, saturation: "90%",  lightness: "58%" }, /* magenta */
        Neptune:  { hue: 75,  saturation: "85%",  lightness: "52%" }  /* lime */
      };

      var bodies = sourceBodies.map(function (source) {
        var gm = definition.settings.moonGM[source.name];
        var mass = source.kind === "moon" && gm
          ? gm * 8000000 / 1.32712440041279419e11
          : source.massUnits;
        var body = api.mk(
          source.name, mass, source.x, source.y, source.vx, source.vy,
          source.hue, source.z, source.vz, source.visualRadius * scale
        );
        body.hue = source.hue;
        body.solidRadius = source.visualRadius / (ep.visualRadiusFactor || 20);
        body.fixedHue = true;
        var solarColor = solarBodyColors[source.name];
        if (solarColor) {
          body.hue = solarColor.hue;
          body.colorSaturation = solarColor.saturation;
          body.colorLightness = solarColor.lightness;
        }
        if (source.kind === "planet") body.planet = true;
        if (source.kind === "star") body.star = true;
        if (source.kind === "moon") {
          body.moon = true;
          body.hue = (moonIndex++ * 137.50776405003785 + 12) % 360;
          body.colorSaturation = "82%";
          body.colorLightness = "66%";
        }
        return body;
      });

      bodies.forEach(function (body) {
        var ring = ep.rings && ep.rings[body.name];
        if (ring) body.ring = {
          inner: ring.inner * scale,
          outer: ring.outer * scale,
          normal: ring.normal,
          color: ring.color
        };
      });
      return bodies;
    }
  };

  root.registerGravityPreset(definition);
})(window);
