/* Universe Studio: one lower-left entry point for building, saving and managing systems. */
(function (root) {
"use strict";
root.initUserPresetsUI=function(sim){
var store=root.GravityUserPresets,host=document.getElementById("myPresetsHost"),presetSelect=document.getElementById("preset");
if(!store||!sim||!host||!presetSelect||typeof sim.startEmpty!=="function")return;
function make(tag,parent,props){var e=Object.assign(document.createElement(tag),props||{});parent.appendChild(e);return e}
var style=make("style",document.head,{textContent:[
"#myPresets{margin:10px 0 8px;pointer-events:auto}",
"#myPresetsToggle{display:flex;align-items:center;gap:11px;width:100%;max-width:286px;box-sizing:border-box;min-width:190px;min-height:54px;padding:8px 17px 8px 11px;border:1px solid rgba(133,222,255,.82);border-radius:13px;background:linear-gradient(125deg,rgba(13,23,48,.97),rgba(30,25,76,.97) 55%,rgba(9,52,75,.97));color:#f5f8ff;box-shadow:0 7px 26px rgba(0,0,0,.4),0 0 22px rgba(73,177,255,.16),inset 0 1px 0 rgba(255,255,255,.13);font:700 12px/1.2 'Segoe UI',system-ui,sans-serif;letter-spacing:.11em;text-align:left;text-transform:uppercase;cursor:pointer;transition:transform .16s ease,filter .16s ease,box-shadow .16s ease}",
"#myPresetsToggle:hover{transform:translateY(-2px);filter:brightness(1.16);box-shadow:0 10px 30px rgba(0,0,0,.46),0 0 27px rgba(73,207,255,.29),inset 0 1px 0 rgba(255,255,255,.2)}",
"#myPresetsToggle:focus-visible{outline:2px solid #9deeff;outline-offset:3px}",
"#myPresetsToggle .us-orb{position:relative;display:grid;place-items:center;flex:0 0 34px;width:34px;height:34px;border-radius:50%;background:radial-gradient(circle at 34% 30%,#e9ffff 0 5%,#8deaff 10%,#5f7cff 44%,#28245c 72%);box-shadow:0 0 15px rgba(100,204,255,.56),inset -5px -5px 9px rgba(4,8,35,.6)}",
"#myPresetsToggle .us-orb:before{content:'';position:absolute;width:43px;height:16px;border:1.5px solid rgba(155,239,255,.9);border-radius:50%;transform:rotate(-28deg);box-shadow:0 0 7px rgba(112,216,255,.48)}",
"#myPresetsToggle .us-label{display:flex;flex-direction:column;gap:3px}#myPresetsToggle .us-title{font-size:11px;letter-spacing:.15em}#myPresetsToggle .us-subtitle{color:#9bc9e9;font-size:9px;font-weight:550;letter-spacing:.12em;text-transform:none}",
"#myPresetsPanel{width:min(900px,calc(100vw - 24px));max-width:900px;max-height:min(90vh,900px);padding:0;overflow:auto;border:1px solid rgba(131,171,241,.43);border-radius:18px;background:#080f20;color:#eaf1ff;box-shadow:0 28px 100px rgba(0,0,0,.72);scrollbar-color:#586fa9 #101b32}",
"#myPresetsPanel::backdrop{background:rgba(2,5,16,.79);backdrop-filter:blur(8px)}",
"#myPresetsPanel .us-head{position:relative;padding:24px 29px 21px;background:radial-gradient(ellipse at 85% 0,rgba(76,186,255,.23),transparent 40%),radial-gradient(ellipse at 10% 110%,rgba(158,86,255,.2),transparent 45%),linear-gradient(125deg,#111632,#142044 58%,#082d40);border-bottom:1px solid rgba(148,185,255,.2)}",
"#myPresetsPanel .us-kicker{margin:0 0 7px;color:#8eeaff;font:750 10px/1.3 system-ui,sans-serif;letter-spacing:.2em;text-transform:uppercase}#myPresetsPanel .us-head h2{margin:0;color:#fff;font-size:25px;line-height:1.15;letter-spacing:-.025em}",
"#myPresetsPanel .us-lead{max-width:670px;margin:9px 0 0;color:#c1d0ed;font-size:12px;line-height:1.6}",
"#myPresetsPanel .us-close{position:absolute;right:17px;top:17px;display:grid;place-items:center;width:34px;min-width:34px;min-height:34px;padding:0;border:1px solid rgba(192,211,255,.35);border-radius:50%;background:rgba(6,14,34,.5);color:#eaf2ff;font-size:21px;line-height:1}",
"#myPresetsPanel .us-body{padding:21px 25px 24px}#myPresetsPanel .us-start-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px}",
"#myPresetsPanel .us-card{min-width:0;padding:16px 17px;border:1px solid rgba(133,164,225,.25);border-radius:12px;background:linear-gradient(145deg,rgba(28,40,77,.86),rgba(12,25,48,.96));box-shadow:inset 0 1px 0 rgba(255,255,255,.035)}",
"#myPresetsPanel .us-card.empty{border-color:rgba(99,222,255,.48);background:radial-gradient(ellipse at 100% 0,rgba(73,204,255,.14),transparent 44%),linear-gradient(145deg,rgba(26,46,87,.95),rgba(10,30,51,.98))}",
"#myPresetsPanel .us-tag{display:block;margin:0 0 6px;color:#8fa9ef;font:750 9px/1.3 system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase}#myPresetsPanel .us-card h3{margin:0 0 6px;color:#f5f7ff;font-size:15px;line-height:1.3}",
"#myPresetsPanel .us-card p{margin:0 0 10px;color:#b8c7e6;font-size:11px;line-height:1.55}#myPresetsPanel label{display:block;margin:10px 0 5px;color:#dbe5fa;font-size:10px;font-weight:700;letter-spacing:.025em}",
"#myPresetsPanel input,#myPresetsPanel select{width:100%;min-height:37px;padding:7px 10px;border:1px solid rgba(140,167,225,.38);border-radius:7px;background:#09152a;color:#f0f5ff;font:12px 'Segoe UI',system-ui,sans-serif;box-sizing:border-box}",
"#myPresetsPanel input:focus,#myPresetsPanel select:focus{outline:2px solid rgba(110,220,255,.5);outline-offset:1px;border-color:#85eaff}",
"#myPresetsPanel .us-action{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:7px 12px;border:1px solid #78dfff;border-radius:8px;background:linear-gradient(105deg,#59c9f3,#8990ff 58%,#bb80ff);color:#09152b;font:750 11px 'Segoe UI',system-ui,sans-serif;cursor:pointer;box-shadow:0 5px 17px rgba(77,169,255,.17)}",
"#myPresetsPanel .us-action.full{width:100%;margin-top:10px}#myPresetsPanel .us-action.secondary{border-color:rgba(151,177,238,.4);background:rgba(31,49,86,.75);color:#eaf1ff;box-shadow:none}#myPresetsPanel .us-action.danger{border-color:rgba(255,135,166,.4);background:rgba(92,34,65,.66);color:#ffd9e2;box-shadow:none}#myPresetsPanel .us-action:disabled{opacity:.42;cursor:not-allowed}",
"#myPresetsPanel .us-section-title{display:flex;align-items:center;gap:9px;margin:21px 0 10px;color:#f5f7ff;font-size:13px;letter-spacing:.02em}#myPresetsPanel .us-section-title:after{content:'';height:1px;flex:1;background:linear-gradient(90deg,rgba(122,161,235,.35),transparent)}",
"#myPresetsPanel .us-how-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}#myPresetsPanel .us-how{position:relative;min-width:0;padding:12px 13px 12px 42px;border:1px solid rgba(120,147,204,.18);border-radius:9px;background:rgba(18,30,57,.7);color:#bdcbe8;font-size:11px;line-height:1.55;counter-increment:usstep}",
"#myPresetsPanel .us-how:before{position:absolute;left:13px;top:12px;color:#77dff9;font:750 10px system-ui,sans-serif;letter-spacing:.05em}#myPresetsPanel .us-how:nth-child(1):before{content:'01'}#myPresetsPanel .us-how:nth-child(2):before{content:'02'}#myPresetsPanel .us-how:nth-child(3):before{content:'03'}#myPresetsPanel .us-how:nth-child(4):before{content:'04'}#myPresetsPanel .us-how b{color:#f3f6ff}",
"#myPresetsPanel .us-values{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:9px}#myPresetsPanel .us-value{padding:9px 10px;border:1px solid rgba(114,146,209,.17);border-radius:8px;background:rgba(16,28,53,.65);color:#b9c9e8;font-size:10px;line-height:1.45}#myPresetsPanel .us-value b{display:block;margin-bottom:3px;color:#9be9ff;font-size:11px}",
"#myPresetsPanel .us-note{margin:11px 0 0;padding:10px 12px;border-left:2px solid #78dfff;border-radius:0 7px 7px 0;background:rgba(52,113,155,.12);color:#c3d6f1;font-size:10px;line-height:1.55}",
"#myPresetsPanel .us-play-reminder{display:flex;align-items:flex-start;gap:10px;margin:12px 0 0;padding:12px 14px;border:1px solid rgba(120,223,255,.36);border-radius:9px;background:linear-gradient(110deg,rgba(40,102,143,.22),rgba(83,71,150,.17));color:#d8eaff;font-size:11px;line-height:1.55}",
"#myPresetsPanel .us-play-reminder strong{flex:none;color:#91eaff;letter-spacing:.03em}",
"#myPresetsPanel .us-manage{display:grid;grid-template-columns:minmax(0,.82fr) minmax(0,1.18fr);gap:13px}#myPresetsPanel .us-save-box,#myPresetsPanel .us-list-box{min-width:0;padding:14px;border:1px solid rgba(133,164,225,.23);border-radius:11px;background:rgba(17,29,55,.7)}",
"#myPresetsPanel .us-save-box h3,#myPresetsPanel .us-list-box h3{margin:0 0 6px;color:#f4f7ff;font-size:13px}#myPresetsPanel .us-save-box p,#myPresetsPanel .us-list-box p{margin:0;color:#aebfdf;font-size:10px;line-height:1.5}",
"#myPresetsPanel #myPresetList{display:grid;gap:6px;max-height:180px;overflow:auto;margin:10px 0 0;padding:0;list-style:none}#myPresetsPanel #myPresetList li{display:flex;align-items:center;gap:6px;min-width:0;padding:7px 8px;border:1px solid rgba(120,147,204,.18);border-radius:7px;background:rgba(8,18,37,.58)}",
"#myPresetsPanel #myPresetList li span{flex:1;min-width:0;overflow-wrap:anywhere;color:#e6edff;font-size:10px}#myPresetsPanel #myPresetList .us-action{min-height:29px;padding:5px 9px;font-size:10px}",
"#myPresetsPanel .us-status{min-height:17px;margin:10px 0 0;color:#91e7f7;font-size:10px;line-height:1.5}#myPresetsPanel .us-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:17px;padding-top:12px;border-top:1px solid rgba(129,153,206,.19);color:#8fa2c7;font-size:9px;line-height:1.5}#myPresetsPanel .us-foot b{color:#b7c8e8}",
"@media(max-width:680px){#myPresetsPanel .us-head{padding:22px 19px 18px}#myPresetsPanel .us-head h2{font-size:21px}#myPresetsPanel .us-body{padding:15px}#myPresetsPanel .us-start-grid,#myPresetsPanel .us-manage{grid-template-columns:1fr}#myPresetsPanel .us-values{grid-template-columns:1fr 1fr}#myPresetsPanel .us-how-grid{grid-template-columns:1fr}#myPresetsPanel .us-foot{align-items:flex-start;flex-direction:column}}",
"@media(max-width:420px){#myPresetsToggle{min-width:0;min-height:48px;padding-right:13px}#myPresetsToggle .us-orb{width:30px;height:30px;flex-basis:30px}#myPresetsPanel .us-values{grid-template-columns:1fr}}@media(prefers-reduced-motion:reduce){#myPresetsToggle{transition:none}}"
].join("")});
var launcher=make("div",host,{id:"myPresets"});
var toggle=make("button",launcher,{id:"myPresetsToggle",type:"button"});
toggle.setAttribute("aria-haspopup","dialog");toggle.setAttribute("aria-expanded","false");
toggle.innerHTML='<span class="us-orb" aria-hidden="true"></span><span class="us-label"><span class="us-title">UNIVERSE STUDIO</span><span class="us-subtitle">build · save · explore</span></span>';
var panel=make("dialog",document.body,{id:"myPresetsPanel"});
panel.setAttribute("aria-labelledby","myPresetsTitle");
panel.innerHTML=[
'<header class="us-head"><p class="us-kicker">Gravity Simulator 3D · Your creative workspace</p><h2 id="myPresetsTitle">Create your own universe.</h2><p class="us-lead">Start from a blank system or reopen one of your saved worlds. Set every body’s mass, three-dimensional position and velocity, then keep the complete arrangement as a personal preset.</p><button type="button" class="us-close" id="myPresetsClose" aria-label="Close Universe Studio">×</button></header>',
'<div class="us-body">',
'<div class="us-start-grid">',
'<section class="us-card empty"><span class="us-tag">01 · Load a universe</span><h3>Choose a complete system</h3><p>Select a preset to load its complete universe, including all its bodies. To create a blank system using that preset’s physics and units, press Start with empty space.</p><label for="presetGuideBase">Choose a preset · loads immediately</label><select id="presetGuideBase" aria-label="Preset to load"></select><button type="button" class="us-action full" id="presetGuideStartEmpty">＋ Start with empty space instead</button></section>',
'<section class="us-card"><span class="us-tag">02 · Continue building</span><h3>Open a saved universe</h3><p>Return to one of your own saved body arrangements. You can edit it and save another version without changing the built-in presets.</p><label for="presetGuideSaved">Your saved universes</label><select id="presetGuideSaved" aria-label="Saved user presets"></select><button type="button" class="us-action secondary full" id="presetGuideLoadSaved">↗ Open selected universe</button></section>',
'</div>',
'<h3 class="us-section-title">How to build your system</h3>',
'<div class="us-how-grid">',
'<div class="us-how"><b>Enter exact values.</b> In the Bodies section, fill in <b>Mass (m)</b>, position <b>x, y, z</b>, and velocity <b>vx, vy, vz</b>. Press <b>Add body</b> to create a body with those values.</div>',
'<div class="us-how"><b>Place by dragging.</b> Enable <b>Place by dragging on the canvas</b>. Drag start sets the x-y position; drag direction and length set x-y velocity (scaled by 0.1). The <b>z</b> and <b>vz</b> boxes set the third dimension.</div>',
'<div class="us-how"><b>Edit or move an existing body.</b> Click a body to select it. Change fields and press <b>Update selected</b>; only changed fields are applied. To reposition it by mouse, leave <b>Place by dragging on the canvas</b> unchecked and enable <b>Move selected body by dragging</b> beneath it. Drag the selected body to set its new x-y position; z comes from the z box, while mass and velocity stay unchanged.</div>',
'<div class="us-how"><b>Remove a body.</b> Select it and press <b>Delete</b>. To begin again, start with empty space. The simulation pauses automatically when you create a blank system.</div>',
'</div>',
'<div class="us-play-reminder"><strong>Final step · press Play</strong><span>A new empty system starts paused. After you have added your bodies and set their values, press <b>Play</b> in the Simulation section to start the motion.</span></div>',
'<h3 class="us-section-title">What each value means</h3>',
'<div class="us-values"><div class="us-value"><b>m · Mass</b>Body mass in the mass unit used by the selected base preset. The editor minimum is 0.01.</div><div class="us-value"><b>x, y, z · Position</b>Initial location along the three spatial axes, measured from the simulator’s coordinate origin.</div><div class="us-value"><b>vx, vy, vz · Velocity</b>Initial velocity components along x, y and z, measured in the base preset’s length-per-time unit.</div></div>',
'<p class="us-note"><b>Units matter.</b> The simulator does not convert values typed into the boxes from SI automatically. Use the mass, distance and velocity units belonging to your chosen base preset. The Drawn body size slider changes appearance only; it does not change gravity. Saved presets retain body values, the selected force model and the planetary zonal-gravity setting when available; units and other physics options come from the selected base preset. Trails, simulation time and camera view are not saved.</p>',
'<div id="presetFileSlot"></div>',
'<h3 class="us-section-title">Save and manage your universes</h3>',
'<div class="us-manage"><section class="us-save-box"><h3>Save the current system</h3><p>Save the bodies exactly as they are now. Names can contain up to 40 characters.</p><label for="myPresetName">Name your universe</label><input id="myPresetName" type="text" maxlength="40" placeholder="e.g. Three-body experiment" autocomplete="off"><button type="button" class="us-action full" id="myPresetSave">Save preset</button></section>',
'<section class="us-list-box"><h3>Your saved presets</h3><p>Open a saved universe, or delete one you no longer need. Built-in presets are protected.</p><ul id="myPresetList" aria-label="Saved universes"></ul></section></div>',
'<p class="us-status" id="presetGuideStatus" role="status" aria-live="polite"></p>',
'<footer class="us-foot"><span><b>Your preset library.</b> The browser keeps a local working copy; connect a folder to maintain a separate JSON file on your computer. Use that file for backups or to move presets between devices.</span><span>Built-in systems are never overwritten.</span></footer>',
'</div>'
].join("");
var baseSelect=panel.querySelector("#presetGuideBase"),savedSelect=panel.querySelector("#presetGuideSaved"),startEmptyButton=panel.querySelector("#presetGuideStartEmpty"),loadSavedButton=panel.querySelector("#presetGuideLoadSaved"),nameInput=panel.querySelector("#myPresetName"),saveButton=panel.querySelector("#myPresetSave"),list=panel.querySelector("#myPresetList"),message=panel.querySelector("#presetGuideStatus");
function option(select,value,label){var o=document.createElement("option");o.value=value;o.textContent=label;select.appendChild(o)}
function hasStudioSoftening(name){
var definition=name&&root.GravitySimulatorPresets[name],physics=definition&&definition.settings&&definition.settings.physics;
return !!physics&&Number(physics.softening)===0.04;
}
function selectBaseChoiceFor(name){
var definition=name&&root.GravitySimulatorPresets[name];
if(definition&&!definition.userPreset&&hasStudioSoftening(name)&&Array.prototype.some.call(baseSelect.options,function(o){return o.value===name})){baseSelect.value=name;return}
var preferred=Array.prototype.filter.call(baseSelect.options,function(o){return o.value&&hasStudioSoftening(o.value)})[0];
if(preferred){baseSelect.value=preferred.value;return}
baseSelect.selectedIndex=baseSelect.options.length?0:-1;
}
function renderChoices(){
baseSelect.textContent="";
var systemGroup=document.createElement("optgroup"),userGroup=document.createElement("optgroup");
systemGroup.label="System presets";
userGroup.label="Your saved presets";
Array.prototype.forEach.call(presetSelect.options,function(o){
if(!o.value)return;
var definition=root.GravitySimulatorPresets[o.value];
var target=definition&&definition.userPreset?userGroup:systemGroup;
option(target,o.value,o.textContent.replace(/^Preset:\s*/,""));
});
if(systemGroup.children.length)baseSelect.appendChild(systemGroup);
if(userGroup.children.length)baseSelect.appendChild(userGroup);
var current=sim.currentPresetName?sim.currentPresetName():presetSelect.value;
selectBaseChoiceFor(current);
savedSelect.textContent="";
var names=store.names();
if(!names.length){option(savedSelect,"","No saved universes yet");savedSelect.disabled=true;loadSavedButton.disabled=true}
else{names.forEach(function(n){option(savedSelect,n,n)});savedSelect.disabled=false;loadSavedButton.disabled=false}
}
function close(){if(typeof panel.close==="function"&&panel.open)panel.close();else panel.removeAttribute("open");toggle.setAttribute("aria-expanded","false")}
function renderSavedList(){
list.textContent="";
var names=store.names();
if(!names.length){var empty=make("li",list);make("span",empty,{textContent:"No saved universes yet."});return}
names.forEach(function(name){
var row=make("li",list);make("span",row,{textContent:name});
var open=make("button",row,{type:"button",className:"us-action secondary",textContent:"Open"});
open.onclick=function(){var count=sim.snapshot().bodies.length;if(count&&!root.confirm("Open “"+name+"”? Your current unsaved body changes will be replaced."))return;try{sim.loadPreset(name);message.textContent="Opened “"+name+"”.";close()}catch(e){message.textContent=e.message||"The preset could not be opened."}};
var remove=make("button",row,{type:"button",className:"us-action danger",textContent:"Delete"});
remove.onclick=function(){if(!root.confirm("Delete “"+name+"”? This cannot be undone."))return;try{store.remove(name);sim.refreshPresets();message.textContent="Deleted “"+name+"”.";renderChoices();renderSavedList()}catch(e){message.textContent="Could not delete: browser storage is unavailable."}};
});
}
function open(){renderChoices();renderSavedList();if(typeof panel.showModal==="function")panel.showModal();else panel.setAttribute("open","");toggle.setAttribute("aria-expanded","true")}
toggle.onclick=function(){if(panel.open)close();else open()};
panel.querySelector("#myPresetsClose").onclick=close;
panel.addEventListener("click",function(e){if(e.target===panel)close()});
panel.addEventListener("close",function(){toggle.setAttribute("aria-expanded","false")});
function restoreBaseChoice(name){
selectBaseChoiceFor(name);
}
function loadFromBaseChoice(name){
if(!name)return;
var current=sim.currentPresetName?sim.currentPresetName():presetSelect.value;
if(name===current)return;
var count=sim.snapshot().bodies.length;
if(count&&!root.confirm("Load “"+name+"”? Your current unsaved body changes will be replaced.")){restoreBaseChoice(current);return}
try{sim.loadPreset(name);message.textContent="Loaded “"+name+"”.";close()}
catch(e){message.textContent=e.message||"The selected preset could not be loaded.";restoreBaseChoice(current)}
}
baseSelect.onchange=function(){loadFromBaseChoice(baseSelect.value)};
startEmptyButton.onclick=function(){
var baseName=baseSelect.value;if(!baseName){message.textContent="Choose a base preset first.";return}
var count=sim.snapshot().bodies.length;
if(count&&!root.confirm("Start with empty space? This clears the current unsaved bodies. Save them first if you need to keep them."))return;
try{sim.startEmpty(baseName);close()}catch(e){message.textContent=e.message||"Could not create an empty system."}
};
function loadSaved(name){
if(!name)return;var count=sim.snapshot().bodies.length;
if(count&&!root.confirm("Open “"+name+"”? Your current unsaved body changes will be replaced."))return;
try{sim.loadPreset(name);close()}catch(e){message.textContent=e.message||"The saved universe could not be opened."}
}
loadSavedButton.onclick=function(){loadSaved(savedSelect.value)};
saveButton.onclick=function(){
var name=nameInput.value.trim();if(!name){message.textContent="Give your universe a name first.";nameInput.focus();return}
if(store.isBuiltIn(name)){message.textContent="That name belongs to a built-in preset.";return}
if(store.names().indexOf(name)>=0&&!root.confirm("Replace “"+name+"” with the current system?"))return;
try{store.save(name,sim.snapshot());sim.refreshPresets(name);message.textContent="Saved “"+name+"”.";renderChoices();renderSavedList()}
catch(e){message.textContent="Could not save: browser storage may be full or blocked."}
};
root.GravityUserPresetsUI={refresh:function(){renderChoices();renderSavedList()}};
document.dispatchEvent(new CustomEvent("universe-studio-ready",{detail:sim}));
};
})(window);
