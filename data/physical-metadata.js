/* Physical-property and parent-orbit reference data shared by the physical presets.
   Sources are NASA Planetary Fact Sheet / NASA Science pages and JPL Solar System
   Dynamics' Planetary Satellite Physical Parameters. Uncertain small-moon data are
   explicitly labelled; missing temperatures/compositions are not guessed.
   JPL: https://ssd.jpl.nasa.gov/sats/phys_par/
   NASA temperatures: https://science.nasa.gov/solar-system/temperatures-across-our-solar-system/
   Sun: https://science.nasa.gov/sun/facts/
   Moon: https://science.nasa.gov/moon/facts/
   Europa: https://science.nasa.gov/wp-content/uploads/2024/09/europa-clipper-press-kit.pdf
   Titan: https://science.nasa.gov/saturn/moons/titan/facts/
   Enceladus: https://science.nasa.gov/saturn/moons/enceladus/
   Triton: https://science.nasa.gov/neptune/moons/triton/
   Uranus moons: https://science.nasa.gov/uranus/facts/
*/
(function (root) {
  "use strict";
  root.GravitySimulatorPhysicalData = {
    properties: {
  "Sun": [
    "~5,500°C (photosphere)",
    "1.408",
    "Hydrogen–helium plasma"
  ],
  "Mercury": [
    "167°C (mean surface)",
    "5.429",
    "Silicate rock; large iron-rich core"
  ],
  "Venus": [
    "464°C (mean surface)",
    "5.243",
    "Silicate rock; iron-rich core; dense CO₂ atmosphere"
  ],
  "Earth": [
    "15°C (mean surface)",
    "5.514",
    "Silicate rock; iron–nickel core; surface liquid water"
  ],
  "Mars": [
    "−65°C (mean surface)",
    "3.934",
    "Silicate rock; iron-rich core; basaltic crust"
  ],
  "Jupiter": [
    "−110°C (1-bar atmosphere)",
    "1.326",
    "Hydrogen–helium envelope; denser interior"
  ],
  "Saturn": [
    "−140°C (1-bar atmosphere)",
    "0.687",
    "Hydrogen–helium envelope; rock/ice-rich deep interior"
  ],
  "Uranus": [
    "−195°C (1-bar atmosphere)",
    "1.270",
    "Hydrogen–helium atmosphere; water/ammonia/methane-rich interior"
  ],
  "Neptune": [
    "−200°C (1-bar atmosphere)",
    "1.638",
    "Hydrogen–helium atmosphere; water/ammonia/methane-rich interior"
  ],
  "Moon": [
    "−173 to +127°C (surface extremes)",
    "3.344 ± 0.001",
    "Silicate crust and mantle; small iron-rich core"
  ],
  "Phobos": [
    "not well constrained",
    "1.872 ± 0.076",
    "Dark, carbon-rich, porous regolith; detailed composition uncertain"
  ],
  "Deimos": [
    "not well constrained",
    "1.471 ± 0.166",
    "Dark, carbon-rich, porous regolith; detailed composition uncertain"
  ],
  "Amalthea": [
    "not well constrained",
    "1.011 ± 0.121",
    "Dark, low-density, porous inner moon; composition uncertain"
  ],
  "Io": [
    "not well constrained",
    "3.5276 ± 0.0029",
    "Silicate rock; sulfur-rich surface and active volcanism"
  ],
  "Europa": [
    "−133 to −223°C (surface range)",
    "3.0130 ± 0.0017",
    "Water-ice shell; silicate interior; likely salty subsurface ocean"
  ],
  "Ganymede": [
    "not well constrained",
    "1.9416 ± 0.0038",
    "Water ice and silicate rock; metallic core"
  ],
  "Callisto": [
    "not well constrained",
    "1.8340 ± 0.0034",
    "Water ice and silicate rock; ancient cratered surface"
  ],
  "Mimas": [
    "not well constrained",
    "1.1501 ± 0.0070",
    "Water-ice-rich body"
  ],
  "Enceladus": [
    "~−201°C (surface)",
    "1.6097 ± 0.0038",
    "Water-ice shell; global salty ocean; rocky core"
  ],
  "Tethys": [
    "not well constrained",
    "0.9840 ± 0.0033",
    "Water-ice-rich body with a small rocky fraction"
  ],
  "Dione": [
    "not well constrained",
    "1.4781 ± 0.0032",
    "Water ice and rock; icy crust"
  ],
  "Rhea": [
    "not well constrained",
    "1.2372 ± 0.0029",
    "Water ice and rock"
  ],
  "Titan": [
    "~−179°C (surface)",
    "1.8814 ± 0.0001",
    "Water-ice/rock interior; nitrogen atmosphere; methane/ethane lakes"
  ],
  "Hyperion": [
    "not well constrained",
    "0.5386 ± 0.0479",
    "Extremely porous mixture of water ice and rock"
  ],
  "Iapetus": [
    "not well constrained",
    "1.0887 ± 0.0125",
    "Water ice and rock; dark coating on one hemisphere"
  ],
  "Phoebe": [
    "not well constrained",
    "1.6428 ± 0.0326",
    "Water ice and rock; dark carbon-rich surface material"
  ],
  "Janus": [
    "not well constrained",
    "0.6381 ± 0.0172",
    "Porous, ice-rich body"
  ],
  "Epimetheus": [
    "not well constrained",
    "0.6375 ± 0.0394",
    "Porous, ice-rich body"
  ],
  "Miranda": [
    "not well constrained",
    "1.178 ± 0.053",
    "Water ice and silicate rock"
  ],
  "Ariel": [
    "not well constrained",
    "1.539 ± 0.026",
    "Water ice and silicate rock; carbon dioxide detected at surface"
  ],
  "Umbriel": [
    "not well constrained",
    "1.523 ± 0.041",
    "Water ice and silicate rock; dark surface material"
  ],
  "Titania": [
    "not well constrained",
    "1.653 ± 0.032",
    "Water ice and silicate rock"
  ],
  "Oberon": [
    "not well constrained",
    "1.664 ± 0.050",
    "Water ice and silicate rock"
  ],
  "Triton": [
    "~−235°C (surface)",
    "2.0649 ± 0.0110",
    "Nitrogen-ice crust; water-ice mantle; rocky core"
  ],
  "Thebe": [
    "not well constrained",
    "0.900 ± 0.433",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Himalia": [
    "not well constrained",
    "0.883 ± 0.458",
    "Dark irregular moon; composition poorly constrained"
  ],
  "Nereid": [
    "not well constrained",
    null,
    "Irregular moon; composition poorly constrained"
  ],
  "Larissa": [
    "not well constrained",
    "1.030 ± 12.626",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Proteus": [
    "not well constrained",
    "1.027 ± 0.970",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Metis": [
    "not well constrained",
    "0.900 ± 0.764",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Adrastea": [
    "not well constrained",
    "0.902 ± 1.851",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Elara": [
    "not well constrained",
    null,
    "Irregular outer moon; composition poorly constrained"
  ],
  "Atlas": [
    "not well constrained",
    "0.385 ± 0.061",
    "Porous, water-ice-rich ring moon"
  ],
  "Prometheus": [
    "not well constrained",
    "0.478 ± 0.040",
    "Low-density, porous, likely ice-rich body"
  ],
  "Pandora": [
    "not well constrained",
    "0.495 ± 0.055",
    "Icy moon with a fine, dust-sized icy surface coating"
  ],
  "Pan": [
    "not well constrained",
    "0.365 ± 0.205",
    "Low-density, porous icy ring moon"
  ],
  "Helene": [
    "not well constrained",
    "0.292 ± 0.022",
    "Very low-density, icy and porous moon"
  ],
  "Cordelia": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Ophelia": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Bianca": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Cressida": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Desdemona": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Juliet": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Portia": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Rosalind": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Belinda": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Puck": [
    "not well constrained",
    null,
    "Uranian inner moon; roughly water ice and rock"
  ],
  "Caliban": [
    "not well constrained",
    null,
    "Irregular outer moon; composition poorly constrained"
  ],
  "Sycorax": [
    "not well constrained",
    null,
    "Irregular outer moon; composition poorly constrained"
  ],
  "Naiad": [
    "not well constrained",
    "1.251 ± 1.048",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Thalassa": [
    "not well constrained",
    "1.318 ± 0.843",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Despina": [
    "not well constrained",
    "1.030 ± 2.269",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Galatea": [
    "not well constrained",
    "1.378 ± 5.570",
    "Dark inner moon; detailed composition uncertain"
  ],
  "Hippocamp": [
    "not well constrained",
    null,
    "Small inner moon; composition poorly constrained"
  ]
},
    orbitalParents: {Mercury:"Sun",Venus:"Sun",Earth:"Sun",Mars:"Sun",Jupiter:"Sun",Saturn:"Sun",Uranus:"Sun",Neptune:"Sun",Moon:"Earth",Phobos:"Mars",Deimos:"Mars",Amalthea:"Jupiter",Metis:"Jupiter",Adrastea:"Jupiter",Thebe:"Jupiter",Himalia:"Jupiter",Elara:"Jupiter",Io:"Jupiter",Europa:"Jupiter",Ganymede:"Jupiter",Callisto:"Jupiter",Mimas:"Saturn",Enceladus:"Saturn",Tethys:"Saturn",Dione:"Saturn",Rhea:"Saturn",Titan:"Saturn",Hyperion:"Saturn",Iapetus:"Saturn",Phoebe:"Saturn",Janus:"Saturn",Epimetheus:"Saturn",Atlas:"Saturn",Prometheus:"Saturn",Pandora:"Saturn",Pan:"Saturn",Helene:"Saturn",Miranda:"Uranus",Ariel:"Uranus",Umbriel:"Uranus",Titania:"Uranus",Oberon:"Uranus",Cordelia:"Uranus",Ophelia:"Uranus",Bianca:"Uranus",Cressida:"Uranus",Desdemona:"Uranus",Juliet:"Uranus",Portia:"Uranus",Rosalind:"Uranus",Belinda:"Uranus",Puck:"Uranus",Caliban:"Uranus",Sycorax:"Uranus",Triton:"Neptune",Nereid:"Neptune",Naiad:"Neptune",Thalassa:"Neptune",Despina:"Neptune",Galatea:"Neptune",Larissa:"Neptune",Proteus:"Neptune",Hippocamp:"Neptune"},
    primaryLabelNames: {Sun:true,Mercury:true,Venus:true,Earth:true,Mars:true,Jupiter:true,Saturn:true,Uranus:true,Neptune:true}
  };
})(window);
