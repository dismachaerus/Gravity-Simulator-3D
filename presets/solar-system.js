/* Solar System preset and its preset-specific numerical/display settings. */
(function (root) {
  "use strict";

  var definition = {
    id: "solar-system",
    name: "Solar System (24 Dec 2026)",
    settings: {
      epochUTC: "2026-12-24T14:24:55Z",
      physicalUnits: true,
      addedBodyVisualScale: 2,
      addedBodyMinScreenRadius: 3,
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
        var mass = source.massUnits;
        var body = api.mk(
          source.name, mass, source.x, source.y, source.vx, source.vy,
          source.hue, source.z, source.vz, source.visualRadius * scale
        );
        body.hue = source.hue;
        body.massEstimated = source.massEstimated === true;
        body.massEstimateNote = source.massEstimateNote || "";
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
