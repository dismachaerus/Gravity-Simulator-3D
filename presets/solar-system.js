/* Solar System preset and its preset-specific numerical/display settings. */
(function (root) {
  "use strict";

  var definition = {
    id: "solar-system",
    name: "Solar System (24 Dec 2026)",
    settings: {
      epochUTC: "2026-12-24T14:24:55Z",
      units: {
        metersPerLengthUnit: 149597870700/5000,
        kilometresPerLengthUnit: (149597870700/5000)/1000,
        kilogramsPerMassUnit: (1.32712440041279419e20/6.67430e-11)/8000000,
        secondsPerTimeUnit: Math.sqrt(Math.pow(149597870700/5000,3)/(1.32712440041279419e20/8000000)),
        kilometresPerVelocityUnit: (149597870700/5000)/(Math.sqrt(Math.pow(149597870700/5000,3)/(1.32712440041279419e20/8000000))*1000),
        simulatorUnitsPerAU: 5000,
        secondsPerDay: 86400
      },
      physics: { model: "newtonian", G: 1, softening: 0, zonalHarmonics: true, zonalHarmonicsAvailable: true },
      integration: { method: "leapfrogKDK", timeStep: 0.01, substeps: 4 },
      collision: { model: "mergeOverlap", massRadiusScale: 1.2, addedBodyRadiusMode: "physical" },
      addedBodyDensityKgM3: 5514,
      addedBodyVisualScale: 2,
      addedBodyMinScreenRadius: 3,
      fitMode: "full-extent",
      showSunDistance: true,
      moonTiers: {
        default: "Heavy",
        options: {
          /* Each tier is a cumulative mass-ranked selection from the JPL ephemeris. */
          "Light": ["Ganymede","Titan","Callisto","Io","Moon","Europa","Triton","Titania","Oberon","Rhea","Iapetus","Umbriel","Ariel","Dione","Tethys","Enceladus","Miranda","Proteus","Mimas","Nereid"],
          "Medium": ["Ganymede","Titan","Callisto","Io","Moon","Europa","Triton","Titania","Oberon","Rhea","Iapetus","Umbriel","Ariel","Dione","Tethys","Enceladus","Miranda","Proteus","Mimas","Nereid","Phoebe","Hyperion","Larissa","Galatea","Amalthea","Himalia","Puck","Janus","Sycorax","Despina","Portia","Epimetheus","Thebe","Juliet","Thalassa","Elara","Belinda","Caliban","Cressida","Rosalind","Prometheus","Pandora","Naiad","Desdemona","Bianca"],
          "Heavy": null
        }
      },
    },
    estimateAddedBodySizing: function(massUnits){
      var units=definition.settings.units,density=definition.settings.addedBodyDensityKgM3;
      var radiusMeters=Math.cbrt(3*massUnits*units.kilogramsPerMassUnit/(4*Math.PI*density));
      var physicalRadiusUnits=radiusMeters/units.metersPerLengthUnit;
      return {physicalRadiusUnits:physicalRadiusUnits,visualRadius:physicalRadiusUnits*definition.settings.addedBodyVisualScale};
    },
    createUI: function(api){
      var style=document.createElement("style");
      style.textContent=
        ".solar-system-clock{display:block;position:absolute;right:8px;top:8px;z-index:4;padding:8px 12px;border:1px solid rgba(115,234,255,.72);border-radius:8px;background:rgba(7,9,28,.92);color:#f4f7ff;font:600 12px/1.45 'Segoe UI',system-ui,sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.02em;white-space:nowrap;pointer-events:none;box-shadow:0 4px 18px rgba(0,0,0,.32)}"+
        ".solar-system-moon-tiers{display:flex;position:absolute;right:8px;top:38.4px;z-index:6;flex-direction:row;align-items:center;gap:8px;height:35px;min-height:35px;padding:3px 12px;border:1px solid rgba(115,234,255,.72);border-radius:8px;background:rgba(7,9,28,.92);box-shadow:0 4px 18px rgba(0,0,0,.32);backdrop-filter:blur(8px);white-space:nowrap;color:#f4f7ff;font:600 12px/1.45 'Segoe UI',system-ui,sans-serif;letter-spacing:.02em;min-width:230px;pointer-events:auto}"+
        ".solar-system-moon-tiers span{padding:0 2px;color:#f4f7ff;font:600 12px/1.45 'Segoe UI',system-ui,sans-serif;letter-spacing:.02em;text-transform:uppercase;flex:none}"+
        ".solar-system-moon-tier-buttons{display:flex;align-items:center;gap:6px;flex:1}"+
        ".solar-system-moon-tiers button{flex:1;min-width:48px;min-height:27px;padding:4px 15px;border:1px solid rgba(135,154,199,.55);border-radius:3px;background:rgba(35,45,78,.92);color:#edf4ff;font:600 14px/1 'Segoe UI',system-ui,sans-serif;letter-spacing:0;cursor:pointer}"+
        ".solar-system-moon-tiers button:hover{border-color:#75eaff;color:#fff}"+
        ".solar-system-moon-tiers button.active{border-color:#75eaff;background:linear-gradient(115deg,#315eaa,#277e9b);color:#fff;box-shadow:0 0 14px rgba(85,218,255,.24)}"+
        ".solar-system-moon-tiers button:focus-visible{outline:2px solid #75eaff;outline-offset:2px}"+
        "@media(max-width:480px){.solar-system-moon-tiers{right:8px;left:auto;transform:none;width:auto;max-width:calc(100% - 16px);min-width:0;gap:4px;padding:3px 8px}.solar-system-moon-tiers span{font-size:12px}.solar-system-moon-tiers button{flex:1;padding:4px 7px}}";
      api.container.appendChild(style);
      var clock=document.createElement("div");
      clock.className="solar-system-clock preset-ui-avoid-labels";
      clock.setAttribute("aria-live","off");api.container.appendChild(clock);
      var controls=document.createElement("div");
      controls.className="solar-system-moon-tiers preset-ui-avoid-labels";
      controls.setAttribute("role","group");controls.setAttribute("aria-label","Number of moons");
      var title=document.createElement("span");title.textContent="PLANETARY MOONS";controls.appendChild(title);
      var wrap=document.createElement("div");wrap.className="solar-system-moon-tier-buttons";controls.appendChild(wrap);
      [
        {tier:"Light",text:"20",title:"20 most massive moons · about 80% fewer pair interactions than Heavy"},
        {tier:"Medium",text:"45",title:"45 most massive moons · about 29% fewer pair interactions than Heavy"},
        {tier:"Heavy",text:"55",title:"All 55 moons"}
      ].forEach(function(item){
        var button=document.createElement("button");button.type="button";button.textContent=item.text;button.title=item.title;
        button.setAttribute("aria-pressed","false");
        button.addEventListener("click",function(){if(selectedMoonTier===item.tier)return;selectedMoonTier=item.tier;api.reload()});
        wrap.appendChild(button);
      });
      api.container.appendChild(controls);
      return {
        update:function(state){
          var epoch=Date.parse(definition.settings.epochUTC);
          var date=new Date(epoch+state.elapsedSimulationTime*definition.settings.units.secondsPerTimeUnit*1000);
          clock.textContent="SIMULATION TIME · "+date.toISOString().slice(0,19).replace("T"," ")+" UTC";var clockRect=clock.getBoundingClientRect(),hostRect=api.container.getBoundingClientRect();controls.style.top=(clockRect.bottom-hostRect.top+1)+"px";
          Array.from(wrap.children).forEach(function(button,i){
            var active=selectedMoonTier===["Light","Medium","Heavy"][i];
            button.classList.toggle("active",active);button.setAttribute("aria-pressed",active?"true":"false");
          });
        },
        destroy:function(){api.container.innerHTML=""}
      };
    },
    isAvailable: function(){
      var ep=root.SOLAR_SYSTEM_EPHEMERIS;
      return !!(ep&&ep.epochUTC===definition.settings.epochUTC&&Array.isArray(ep.bodies)&&ep.bodies.length);
    },
    createBodies: function (api) {
      var ep = root.SOLAR_SYSTEM_EPHEMERIS;
      if (!ep || ep.epochUTC !== definition.settings.epochUTC || !Array.isArray(ep.bodies)) {
        throw new Error("Solar System ephemeris data is not available yet. The JPL Horizons build must finish first.");
      }

      var selectedMoons = definition.settings.moonTiers.options[selectedMoonTier];
      var sourceBodies = selectedMoons
        ? ep.bodies.filter(function (body) { return body.kind !== "moon" || selectedMoons.indexOf(body.name) !== -1; })
        : ep.bodies;
      var scale = 2 / ep.visualRadiusFactor;
      var moonIndex = 0;
      /* Base every moon colour on the complete ephemeris order, not the selected tier. */
      var moonHueByName = Object.create(null);
      ep.bodies.forEach(function (source) {
        if (source.kind === "moon") {
          moonHueByName[source.name] = (moonIndex++ * 137.50776405003785 + 12) % 360;
        }
      });
      /* Planetary gravity fields for the Solar System preset.
         Pole coordinates use the IAU WGCCRE 2015 ICRF model evaluated at the
         preset epoch (TDB Julian centuries from J2000), then transformed into
         the J2000 ecliptic frame used by the ephemeris. Earth is a fixed J2000
         mean-pole approximation; WGCCRE 2015 directs precision work to IERS.
         Jn values use each body's listed gravitational reference radius. */
      var planetaryGravity = {
        Mercury: {
          referenceRadiusKm: 2440.53, J2: 50.3e-6, J4: 0, J6: 0,
          rotationPeriodDays: 58.6462,
          poleRA: 281.0014508692, poleDec: 61.4141780262,
          spinAxis: [0.0913091481,-0.0816355312,0.9924707953]
        },
        Venus: {
          referenceRadiusKm: 6051.8, J2: 4.458e-6, J4: 0, J6: 0,
          rotationPeriodDays: -243.018,
          poleRA: 272.76, poleDec: 67.16,
          spinAxis: [0.0186908142,0.0108725229,0.9997661935]
        },
        Earth: {
          referenceRadiusKm: 6378.1366, J2: 1.08262617385222e-3,
          J4: -1.6198975999169731e-6, J6: 0.5406665762838132e-6,
          rotationPeriodDays: 0.99726968,
          poleRA: 0, poleDec: 90,
          spinAxis: [0,0.3977771559,0.9174820621],
          poleModel: "Fixed J2000 mean pole; use IERS for time-dependent Earth orientation"
        },
        Mars: {
          referenceRadiusKm: 3396.19, J2: 1.96045e-3, J4: 0, J6: 0,
          rotationPeriodDays: 1.02595676,
          poleRA: 317.6519372814, poleDec: 52.8697728325,
          spinAxis: [0.4461216009,-0.0559362143,0.8932226246]
        },
        Jupiter: {
          referenceRadiusKm: 71492, J2: 14.696572e-3,
          J4: -586.609e-6, J6: 34.198e-6,
          rotationPeriodDays: 0.41354,
          poleRA: 268.0576452329, poleDec: 64.4966592532,
          spinAxis: [-0.0145935238,-0.0357896971,0.9992527842]
        },
        Saturn: {
          referenceRadiusKm: 60268, J2: 16.290573e-3,
          J4: -935.314e-6, J6: 86.340e-6,
          rotationPeriodDays: 0.44401,
          poleRA: 40.5792875394, poleDec: 83.5359208377,
          spinAxis: [0.0855054595,0.4624387087,0.8825187007]
        },
        Uranus: {
          referenceRadiusKm: 25559, J2: 3.51068e-3,
          J4: -34.17e-6, J6: 0,
          rotationPeriodDays: -0.71833,
          poleRA: 257.311, poleDec: -15.175,
          spinAxis: [-0.2119995815,-0.9679890019,0.1343632006]
        },
        Neptune: {
          referenceRadiusKm: 24766, J2: 3.40843e-3,
          J4: -33.40e-6, J6: 0,
          rotationPeriodDays: 0.67125,
          poleRA: 299.5051122883, poleDec: 42.9610788692,
          spinAxis: [0.3604206721,-0.3132666926,0.8786130652]
        }
      };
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
        var gravityField = planetaryGravity[source.name];
        if (gravityField) {
          body.zonalGravity = {
            referenceRadius: gravityField.referenceRadiusKm / definition.settings.units.kilometresPerLengthUnit,
            J2: gravityField.J2,
            J4: gravityField.J4,
            J6: gravityField.J6,
            spinAxis: gravityField.spinAxis.slice(),
            poleRA: gravityField.poleRA,
            poleDec: gravityField.poleDec,
            poleModel: gravityField.poleModel || "IAU WGCCRE 2015",
            referenceFrame: "J2000 ecliptic",
            rotationPeriodDays: gravityField.rotationPeriodDays
          };
        }
        if (source.kind === "planet") body.planet = true;
        if (source.kind === "star") body.star = true;
        if (source.kind === "moon") {
          body.moon = true;
          if (source.name === "Moon") {
            /* Earth's Moon is yellow; the engine uses this same colour for its trail. */
            body.hue = 50;
            body.colorSaturation = "100%";
            body.colorLightness = "50%";
          } else {
            body.hue = moonHueByName[source.name];
            body.colorSaturation = "82%";
            body.colorLightness = "66%";
          }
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

  var selectedMoonTier=definition.settings.moonTiers.default;
  var display=root.createPhysicalPresetDisplay(definition);
  definition.formatTimeLabel=display.formatTimeLabel;
  definition.formatSelectedHud=display.formatSelectedHud;
  definition.formatSelectionStatus=display.formatSelectionStatus;
  definition.formatSpeedLabel=display.formatSpeedLabel;
  definition.isPrimaryLabelBody=display.isPrimaryLabelBody;
  root.registerGravityPreset(definition);
})(window);
