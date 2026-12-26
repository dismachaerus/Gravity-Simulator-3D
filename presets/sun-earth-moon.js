/* Sun–Earth–Moon preset: independent initial state, unit system and display scaling. */
(function(root){
  "use strict";
  var metersPerLengthUnit=149597870700/5000;
  var secondsPerTimeUnit=Math.sqrt(Math.pow(metersPerLengthUnit,3)/(1.32712440041279419e20/8000000));
  var kilogramsPerMassUnit=(1.32712440041279419e20/6.67430e-11)/8000000;
  var definition={
    id:"sun-earth-moon",
    name:"Sun – Earth – Moon (23 Dec 2026)",
    settings:{
      epochUTC:"2026-12-22T22:32:24Z",
      units:{
        metersPerLengthUnit:metersPerLengthUnit,
        kilometresPerLengthUnit:metersPerLengthUnit/1000,
        kilogramsPerMassUnit:kilogramsPerMassUnit,
        secondsPerTimeUnit:secondsPerTimeUnit,
        kilometresPerVelocityUnit:metersPerLengthUnit/(secondsPerTimeUnit*1000),
        simulatorUnitsPerAU:5000,
        secondsPerDay:86400
      },
      physics:{model:"newtonian",G:1,softening:0.04},
      integration:{method:"leapfrogKDK",timeStep:0.01,substeps:1},
      collision:{model:"mergeOverlap",massRadiusScale:1.2},
      addedBodyVisualScale:20,
      addedBodyMinScreenRadius:3,
      fitMode:"percentile",
      showSunDistance:false
    },
    estimateAddedBodySizing:function(massUnits){
      var presets=root.GravitySimulatorPresets;
      var solarSystem=presets&&presets["Solar System (24 Dec 2026)"];
      if(!solarSystem||typeof solarSystem.estimateAddedBodySizing!=="function"||
         !solarSystem.settings||!solarSystem.settings.addedBodyVisualScale){
        throw new Error("Solar System body-sizing rule is not available.");
      }
      var sizing=solarSystem.estimateAddedBodySizing(massUnits);
      var displayScaleRatio=definition.settings.addedBodyVisualScale/solarSystem.settings.addedBodyVisualScale;
      return {
        physicalRadiusUnits:sizing.physicalRadiusUnits,
        visualRadius:sizing.visualRadius*displayScaleRatio
      };
    },
    createUI:function(api){
      var style=document.createElement("style");
      style.textContent=".sun-earth-moon-clock{display:block;position:absolute;right:12px;top:12px;z-index:4;padding:8px 12px;border:1px solid rgba(115,234,255,.72);border-radius:8px;background:rgba(7,9,28,.92);color:#f4f7ff;font:600 12px/1.45 'Segoe UI',system-ui,sans-serif;font-variant-numeric:tabular-nums;letter-spacing:.02em;white-space:nowrap;pointer-events:none;box-shadow:0 4px 18px rgba(0,0,0,.32)}";
      api.container.appendChild(style);
      var clock=document.createElement("div");clock.className="sun-earth-moon-clock preset-ui-avoid-labels";
      clock.setAttribute("aria-live","off");api.container.appendChild(clock);
      return {
        update:function(state){
          var epoch=Date.parse(definition.settings.epochUTC);
          var date=new Date(epoch+state.elapsedSimulationTime*definition.settings.units.secondsPerTimeUnit*1000);
          clock.textContent="SIMULATION TIME · "+date.toISOString().slice(0,19).replace("T"," ")+" UTC";
        },
        destroy:function(){api.container.innerHTML=""}
      };
    },
    createBodies:function(api){
      var mk=api.mk;
      var bodies=[
        mk("Sun",8000000,0.000186875928815774,-0.014952963719766,0.00012360207008156,0.00000198070703519107,40,0.000000931302134387972,-0.000000000712421163128441,465.0467260962160),
        mk("Earth",24.027916929,-61.5018617701264,4917.89810291623,-40.635409298575,-0.655714254674618,200,-0.318221975896661,0.000907439716189714,4.258750455597228),
        mk("Moon",0.295544269,-58.3526961734098,4929.42286074308,-42.0658525792828,-0.305228862501343,50,0.662486629789559,-0.0544910475447394,1.1613801666229200)
      ];
      /* Match the renderer's physical-body screen-size treatment used by Solar System. */
      bodies[0].star=true;
      bodies[1].planet=true;
      bodies[2].moon=true;
      return bodies;
    }
  };
  var display=root.createPhysicalPresetDisplay(definition);
  definition.formatTimeLabel=display.formatTimeLabel;
  definition.formatSelectedHud=display.formatSelectedHud;
  definition.formatSelectionStatus=display.formatSelectionStatus;
  definition.formatSpeedLabel=display.formatSpeedLabel;
  definition.isPrimaryLabelBody=display.isPrimaryLabelBody;
  root.registerGravityPreset(definition);
})(window);
