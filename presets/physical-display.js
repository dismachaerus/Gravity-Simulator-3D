(function(root){
"use strict";
root.createPhysicalPresetDisplay=function(definition){
function units(){return definition.settings.units}
function esc(v){return String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}
function massKg(b){return b.m*units().kilogramsPerMassUnit}
function speedKms(b){return Math.hypot(b.vx,b.vy,b.vz)*units().kilometresPerVelocityUnit}
function fmtSpeed(b){var v=speedKms(b);return v<0.01?v.toFixed(6):v.toFixed(3)}
function radiusUnits(b){if(b.solidRadius!=null)return b.solidRadius;if(b.presetRadiusUnits!=null)return b.presetRadiusUnits;return b.visualRadius!=null?b.visualRadius/definition.settings.addedBodyVisualScale:null}
function diameterKm(b){var r=radiusUnits(b);return r==null?null:2*r*units().kilometresPerLengthUnit}
function fmtDiameter(b){var d=diameterKm(b);if(d==null||!isFinite(d))return "not available";var n=d>=10000?0:d>=1000?1:d>=100?1:2;return d.toLocaleString("en-US",{minimumFractionDigits:n,maximumFractionDigits:n})}
function period(b,c){
var map=(root.GravitySimulatorPhysicalData||{}).orbitalParents||{},name=map[b.name],p=null,i;
if(!name)return null;for(i=0;i<c.bodies.length;i++)if(c.bodies[i].name===name){p=c.bodies[i];break}if(!p)return null;
var dx=b.x-p.x,dy=b.y-p.y,dz=b.z-p.z,dvx=b.vx-p.vx,dvy=b.vy-p.vy,dvz=b.vz-p.vz;
var r=Math.hypot(dx,dy,dz),v2=dvx*dvx+dvy*dvy+dvz*dvz,mu=c.physics.G*(p.m+b.m);
if(!(r>0&&mu>0))return null;var energy=.5*v2-mu/r;if(!(energy<0))return null;var a=-mu/(2*energy);
return{parent:name,days:2*Math.PI*Math.sqrt(a*a*a/mu)*units().secondsPerTimeUnit/units().secondsPerDay};
}
function selectedHud(c){
var b=c.selected;if(!b)return "";
var h="<br><b>"+esc(String(b.name||"Body").toUpperCase())+"</b>: diameter <b>"+fmtDiameter(b)+" km</b>";
var kg=massKg(b),estimate=b.massEstimated===true,label=kg>0?(estimate?"≈":"")+kg.toExponential(4)+" kg"+(estimate?" (estimate)":""):"not available";
h+="<br>mass <b>"+label+"</b> · speed <b>"+fmtSpeed(b)+" km/s</b>";
return h;
}
return{
formatTimeLabel:function(t){return "elapsed <b>"+(t*units().secondsPerTimeUnit/units().secondsPerDay).toFixed(3)+" days</b>"},
formatSelectedHud:selectedHud,
formatSelectionStatus:function(b){var kg=massKg(b);return kg>0?" · mass "+(b.massEstimated?"≈":"")+kg.toExponential(3)+" kg"+(b.massEstimated?" (estimate)":""):""},
formatSpeedLabel:function(b){return fmtSpeed(b)+" km/s"},
isPrimaryLabelBody:function(b){return !!(((root.GravitySimulatorPhysicalData||{}).primaryLabelNames||{})[b.name])}
};
};
})(window);
