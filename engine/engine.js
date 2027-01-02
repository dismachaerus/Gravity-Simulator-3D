(function(){
var cv=document.getElementById("c"),ctx=cv.getContext("2d");
var $=function(i){return document.getElementById(i)};
var BODY_HUE_STEP=137.50776405003785;
var bodies=[],t=0,sel=null,running=true,accOK=false,uid=0,colorIndex=0,nextBodyHue=42,nextBodySaturation=90,nextBodyLightness=66,currentPreset=null,selectedPhysicsModel=null,selectedZonalHarmonics=false,selectedKdkSubsteps=(document.getElementById("wasmTestPanel")||document.body.getAttribute("data-kdk-substeps-default")==="64")?64:8;
var presets=window.GravitySimulatorPresets;
function activePresetDefinition(){return presets[currentPreset]||loadedDefinition}
var loadedDefinition=null,isEmptySpace=false;/* still valid if the running preset is deleted */
function activePresetSettings(){var d=activePresetDefinition();return d?d.settings||{}:{}}
function activePhysicsSettings(){
 var settings=Object.assign({},activePresetSettings().physics||{});
 if(selectedPhysicsModel)settings.model=selectedPhysicsModel;
 settings.zonalHarmonics=selectedZonalHarmonics;
 return settings;
}
function syncPhysicsModelUI(){
 var select=$("physicsModel"),hint=$("physicsModelHint"),substepsSelect=$("kdkSubsteps"),substepsHint=$("kdkSubstepsHint");
 var physics=activePresetSettings().physics||{};
 var model=selectedPhysicsModel||physics.model||"newtonian";
 var zonalControl=$("zonalHarmonicsControl"),zonalInput=$("zonalHarmonics"),zonalHint=$("zonalHarmonicsHint");
 var zonalAvailable=physics.zonalHarmonicsAvailable===true&&!isEmptySpace;
 if(select&&select.value!==model)select.value=model;
 if(substepsSelect&&substepsSelect.value!==String(selectedKdkSubsteps))substepsSelect.value=String(selectedKdkSubsteps);
 var showZonalControl=zonalAvailable&&model==="newtonian";
 if(zonalControl){zonalControl.hidden=!showZonalControl;zonalControl.style.display=showZonalControl?"":"none"}
 if(zonalInput)zonalInput.checked=selectedZonalHarmonics;
 if(zonalHint){zonalHint.hidden=!showZonalControl;zonalHint.style.display=showZonalControl?"":"none"}
 if(hint)hint.textContent=model==="eih1pn"
  ?"Full N-body EIH 1PN point-mass gravity. Uses unsoftened implicit KDK with "+selectedKdkSubsteps+" substeps per outer timestep and exactly 2 final-kick Picard iterations; this is not exact General Relativity."
  :(zonalAvailable&&selectedZonalHarmonics
    ?"Newtonian gravity with planetary oblateness and fixed spin-axis zonal harmonics (J2/J4/J6 where available). With Merge on collision off, pair-specific softening acts only inside physical contact radii; KDK uses "+selectedKdkSubsteps+" substeps per outer timestep."
    :"Newtonian point-mass gravity is unsoftened outside physical contact. With Merge on collision off, pair-specific softening acts only inside the sum of physical collision radii; KDK uses "+selectedKdkSubsteps+" substeps per outer timestep.");
 if(substepsHint)substepsHint.textContent=selectedKdkSubsteps===64
  ?"64 substeps selected: the highest available integration resolution and eight times as many substeps as the 8-step default. This is the most computationally expensive option. EIH still uses exactly two final-kick Picard iterations per substep."
  :selectedKdkSubsteps+" substeps selected. Higher counts divide the same outer timestep more finely but require more force evaluations. 64 is the most computationally expensive option; EIH always uses exactly two final-kick Picard iterations per substep.";
}
function activeIntegrationSettings(){return activePresetSettings().integration||{}}
function activeIntegratorConfiguration(){
 var physics=activePhysicsSettings(),model=window.GravityPhysicsModels[physics.model],isEih=physics.model==="eih1pn";
 return {
  method:model&&model.integrator||activeIntegrationSettings().method,
  substeps:selectedKdkSubsteps,
  fixedPointIterations:isEih?2:0
 };
}
var presetUIOwner=null,presetUIInstance=null;
function syncPresetUI(){
 var d=isEmptySpace?null:activePresetDefinition();
 if(presetUIOwner!==d){
  if(presetUIInstance&&typeof presetUIInstance.destroy==="function")presetUIInstance.destroy();
  presetUIInstance=null;presetUIOwner=d;
  var host=$("presetUiHost");if(host)host.innerHTML="";
  if(d&&typeof d.createUI==="function"&&host)presetUIInstance=d.createUI({container:host,reload:function(){load(currentPreset,selectedPhysicsModel,selectedZonalHarmonics)}})||null;
 }
 if(presetUIInstance&&typeof presetUIInstance.update==="function")presetUIInstance.update({elapsedSimulationTime:t,selected:sel,bodies:bodies,view:view});
}
function isPresetPrimaryLabelBody(b){var d=activePresetDefinition();return !!(d&&typeof d.isPrimaryLabelBody==="function"&&d.isPrimaryLabelBody(b))}
function formatPresetSpeedLabel(b){var d=activePresetDefinition();return d&&typeof d.formatSpeedLabel==="function"?d.formatSpeedLabel(b):Math.hypot(b.vx,b.vy,b.vz).toPrecision(6)}
var view={cx:0,cy:0,cz:0,s:1},camera={yaw:-25,pitch:60,roll:0},followOffset={x:0,y:0,z:0},C={},drag=null,ptrs=new Map(),pinch=0,W=0,H=0,dpr=1,bodySizeScale=1,panReferenceScale=1;var spaceCanvas=document.createElement("canvas"),spaceCtx=spaceCanvas.getContext("2d");var backgroundStars=[],starTick=0,backgroundPanX=0,backgroundPanY=0;

/* ---------- preset loading ---------- */
function mk(n,m,x,y,vx,vy,h,z,vz,visualRadius){return{id:++uid,name:n,m:m,x:x,y:y,z:z==null?0:z,vx:vx,vy:vy,vz:vz==null?0:vz,visualRadius:visualRadius==null?null:visualRadius,ax:0,ay:0,az:0,hue:((colorIndex++)*BODY_HUE_STEP+42)%360,tr:[]}}
function drawnRadius(b){return b.visualRadius==null?1.8*Math.cbrt(b.m)*bodySizeScale:b.visualRadius*bodySizeScale}
function createPresetOrbit(center,name,mass,radius,angle,hue,gravity){
 var model=window.GravityPhysicsModels[gravity.model];
 if(!model||typeof model.createCircularOrbit!=="function")throw new Error("The active physics model does not provide circular-orbit initial conditions.");
 return model.createCircularOrbit({center:center,name:name,mass:mass,radius:radius,angle:angle,hue:hue,G:gravity.G,mk:mk});
}
var pre=$("preset"),currentPresetOption=null;
function populatePresetSelect(){
 pre.textContent="";
 currentPresetOption=document.createElement("option");
 currentPresetOption.value="";
 currentPresetOption.textContent="Choose a universe...";
 pre.appendChild(currentPresetOption);
 var systemGroup=document.createElement("optgroup"),userGroup=document.createElement("optgroup");
 systemGroup.label="System presets";
 userGroup.label="Your saved presets";
 Object.keys(presets).forEach(function(k){
  var d=presets[k];
  if(typeof d.isAvailable==="function"&&!d.isAvailable())return;
  var o=document.createElement("option");o.textContent=k;o.value=k;
  (d.userPreset?userGroup:systemGroup).appendChild(o);
 });
 if(systemGroup.children.length)pre.appendChild(systemGroup);
 if(userGroup.children.length)pre.appendChild(userGroup);
 var first=systemGroup.firstElementChild||userGroup.firstElementChild;
 if(first)pre.value=first.value;
}
function syncPresetSelection(name){
 var d=name&&presets[name];
 if(d&&d.userPreset){
  currentPresetOption.textContent=name;
  pre.value="";
 }else{
  currentPresetOption.textContent="Choose a universe...";
  pre.value=d?name:"";
 }
}
function firstSystemPresetName(){
 var group=pre.querySelector('optgroup[label="System presets"]');
 return group&&group.firstElementChild?group.firstElementChild.value:"";
}
populatePresetSelect();
function hexToHsl(hex){
 var value=String(hex||"").replace(/^#/,"");
 if(!/^[0-9a-f]{6}$/i.test(value))return{hue:nextBodyHue,saturation:nextBodySaturation,lightness:nextBodyLightness};
 var r=parseInt(value.slice(0,2),16)/255,g=parseInt(value.slice(2,4),16)/255,b=parseInt(value.slice(4,6),16)/255;
 var max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min,l=(max+min)/2,h=0,s=0;
 if(delta!==0){
  s=l>0.5?delta/(2-max-min):delta/(max+min);
  if(max===r)h=(g-b)/delta+(g<b?6:0);
  else if(max===g)h=(b-r)/delta+2;
  else h=(r-g)/delta+4;
  h*=60;
 }
 return{hue:h,saturation:s*100,lightness:l*100};
}
function hslToHex(h,s,l){
 h=((h%360)+360)%360;s=Math.max(0,Math.min(100,s))/100;l=Math.max(0,Math.min(100,l))/100;
 var c=(1-Math.abs(2*l-1))*s,hp=h/60,x=c*(1-Math.abs(hp%2-1)),rgb;
 if(hp<1)rgb=[c,x,0];else if(hp<2)rgb=[x,c,0];else if(hp<3)rgb=[0,c,x];else if(hp<4)rgb=[0,x,c];else if(hp<5)rgb=[x,0,c];else rgb=[c,0,x];
 var m=l-c/2;
 return"#"+rgb.map(function(v){return Math.round((v+m)*255).toString(16).padStart(2,"0")}).join("");
}
function syncNextBodyColor(){
 var input=$("bodyColor");
 if(input)input.value=hslToHex(nextBodyHue,nextBodySaturation,nextBodyLightness);
}
function resetAddedBodyPalette(){
 nextBodyHue=(colorIndex*BODY_HUE_STEP+42)%360;
 nextBodySaturation=90;nextBodyLightness=66;
 syncNextBodyColor();
}
function load(k,physicsModelOverride,zonalHarmonicsOverride){
 var d=presets[k],settings=d&&d.settings||{},physics=settings.physics||{};
 if(!d)throw new Error("Unknown preset: "+k);
 javascriptFallbackPendingSteps=0;
 var workerResetSucceeded=true;
 if(!javascriptFallbackActive&&loadedDefinition&&runtimeStepper&&typeof runtimeStepper.reset==="function"){
  workerResetSucceeded=runtimeStepper.reset()!==false;
  if(workerResetSucceeded)runtimeExecutionBackend="wasm-worker";
 }
 var chosenModel=physicsModelOverride||physics.model;
 if(!chosenModel||!window.GravityPhysicsModels[chosenModel])throw new Error("Unavailable physics model: "+chosenModel);
 var integration=settings.integration||{},model=window.GravityPhysicsModels[chosenModel];
 if(!integration.method||!window.GravityIntegrators[integration.method])throw new Error("Unavailable integrator: "+integration.method);
 if(model.integrator&&!window.GravityIntegrators[model.integrator])throw new Error("Unavailable physics-model integrator: "+model.integrator);
 selectedPhysicsModel=chosenModel;
 selectedZonalHarmonics=zonalHarmonicsOverride==null?(physics.zonalHarmonics===true):zonalHarmonicsOverride===true;
 currentPreset=k;loadedDefinition=d;isEmptySpace=false;colorIndex=0;
 syncPhysicsModelUI();
 syncPresetSelection(k);
 bodies=d.createBodies({mk:mk,G:physics.G,physics:physics,units:settings.units||{},orbit:function(c,n,m,r,a,h){return createPresetOrbit(c,n,m,r,a,h,physics)}});
 resetAddedBodyPalette();
 t=0;sel=null;followed=null;accOK=false;$("follow").value="none";
  setSimulationRunning(workerResetSucceeded||javascriptFallbackActive);
 followOffset={x:0,y:0,z:0};view.cx=0;view.cy=0;view.cz=0;backgroundPanX=0;backgroundPanY=0;
 camera.yaw=-25;camera.pitch=60;camera.roll=0;
 window.GravityTrails.reset();recordTrailSamples();syncCameraUI();fit();clearForm();info();
}
function startEmpty(baseName){
 javascriptFallbackPendingSteps=0;
 if(!javascriptFallbackActive&&loadedDefinition&&runtimeStepper&&typeof runtimeStepper.reset==="function"){
  var workerResetSucceeded=runtimeStepper.reset()!==false;
  if(workerResetSucceeded)runtimeExecutionBackend="wasm-worker";
 }
 var name=baseName||currentPreset||(loadedDefinition&&loadedDefinition.name);
 var d=name&&presets[name]?presets[name]:(!baseName?activePresetDefinition():null);
 if(!d)throw new Error("Choose an available preset to supply the physics and units for the empty system.");
 var settings=d.settings||{},physics=settings.physics||{},integration=settings.integration||{};
 var chosenModel=(name===currentPreset?activePhysicsSettings().model:physics.model)||physics.model;
 if(!chosenModel||!window.GravityPhysicsModels[chosenModel])throw new Error("Unavailable physics model: "+chosenModel);
 if(!integration.method||!window.GravityIntegrators[integration.method])throw new Error("Unavailable integrator: "+integration.method);
 var chosenDefinitionModel=window.GravityPhysicsModels[chosenModel];
 if(chosenDefinitionModel.integrator&&!window.GravityIntegrators[chosenDefinitionModel.integrator])throw new Error("Unavailable physics-model integrator: "+chosenDefinitionModel.integrator);
 selectedPhysicsModel=chosenModel;
 selectedZonalHarmonics=(name===currentPreset?activePhysicsSettings().zonalHarmonics:physics.zonalHarmonics)===true;
 currentPreset=d.name||name;loadedDefinition=d;isEmptySpace=true;colorIndex=0;
 syncPhysicsModelUI();
 window.GravityTrails.reset();bodies=[];resetAddedBodyPalette();t=0;sel=null;followed=null;accOK=false;setSimulationRunning(false);
 $("follow").value="none";followOffset={x:0,y:0,z:0};
 view.cx=0;view.cy=0;view.cz=0;view.s=1;panReferenceScale=1;
 backgroundPanX=0;backgroundPanY=0;camera.yaw=-25;camera.pitch=60;camera.roll=0;
cv.classList.remove("place","grabbing");clearForm();
 pre.selectedIndex=-1;syncCameraUI();info();
 return {baseId:d.baseId||d.id,bodies:bodies,emptySpace:true,physicsModel:selectedPhysicsModel};
}
pre.onchange=function(){if(pre.value)load(pre.value);else syncPresetSelection(currentPreset)};
/* ---------- physics / integrator / collision dispatch ---------- */
function accel(){
 var q=activePhysicsSettings(),model=window.GravityPhysicsModels[q.model];
 if(!model||typeof model.computeAccelerations!=="function")throw new Error("Invalid active physics model.");
 var collision=activePresetSettings().collision||{};
 var contactModel=collision.model==="mergeOverlap";
 var mergeEnabled=contactModel&&!!$("merge").checked;
 var softenAtContact=q.model==="newtonian"&&contactModel&&!mergeEnabled;
 var scale=Number.isFinite(+collision.massRadiusScale)?+collision.massRadiusScale:0;
 var contactRadii=softenAtContact?bodies.map(function(body){
  return body.solidRadius!=null?body.solidRadius:scale*Math.cbrt(body.m);
 }):null;
 model.computeAccelerations({
  bodies:bodies,G:q.G,
  softening:contactModel&&q.model==="newtonian"?0:q.softening,
  collisionRadii:contactRadii,softenAtContact:softenAtContact,
  settings:q,units:activePresetSettings().units||{}
 });
 accOK=true;
}
function collide(){
 if(!$("merge").checked)return;
 var q=activePresetSettings().collision||{},model=window.GravityCollisionModels[q.model];
 if(!model||typeof model.resolve!=="function")return;
 var result=model.resolve({bodies:bodies,selected:sel,followed:followed,massRadiusScale:q.massRadiusScale});
 if(!result)return;bodies=result.bodies;sel=result.selected;followed=result.followed;if(result.changed)accOK=false;
}
function mergeCoincidentPlacement(placedBody){
 if($("merge").checked)return placedBody;
 var q=activePresetSettings().collision||{},model=window.GravityCollisionModels[q.model];
 if(!model||typeof model.resolveCoincidentPlacement!=="function")return placedBody;
 var result=model.resolveCoincidentPlacement({
  bodies:bodies,selected:placedBody,followed:followed,
  triggerBody:placedBody,massRadiusScale:q.massRadiusScale
 });
 if(!result||!result.changed)return placedBody;
 bodies=result.bodies;sel=result.selected;followed=result.followed;accOK=false;
 return sel||placedBody;
}
function step(){
 var q=activeIntegrationSettings(),config=activeIntegratorConfiguration(),integrator=window.GravityIntegrators[config.method];
 if(!integrator||typeof integrator.advance!=="function")throw new Error("Invalid active integrator.");
 integrator.advance({bodies:bodies,getBodies:function(){return bodies},timeStep:q.timeStep,substeps:config.substeps,fixedPointIterations:config.fixedPointIterations,computeAccelerations:accel,accelerationIsValid:function(){return accOK},collide:collide});
 t+=q.timeStep;recordTrailSamples();
}
function com(){
 var settings=activePhysicsSettings(),model=window.GravityPhysicsModels[settings.model];
 if(!model||typeof model.centerOfMass!=="function")throw new Error("The active physics model does not define its system centre.");
 return model.centerOfMass(bodies);
}

/* ---------- 3D camera and projection ---------- */
function clamp(x,a,b){return Math.max(a,Math.min(b,x))}
var basisKey="",basisValue=null;
function basis(){var key=camera.yaw+","+camera.pitch+","+camera.roll;if(key!==basisKey){basisKey=key;basisValue=computeBasis()}return basisValue}
function computeBasis(){
var y=camera.yaw*Math.PI/180,p=camera.pitch*Math.PI/180,r=camera.roll*Math.PI/180;
var cy=Math.cos(y),sy=Math.sin(y),cp=Math.cos(p),sp=Math.sin(p),cr=Math.cos(r),sr=Math.sin(r);
var r0=[cy,sy,0],u0=[-sp*sy,sp*cy,cp],n=[cp*sy,-cp*cy,sp];
return{right:[r0[0]*cr+u0[0]*sr,r0[1]*cr+u0[1]*sr,r0[2]*cr+u0[2]*sr],
up:[-r0[0]*sr+u0[0]*cr,-r0[1]*sr+u0[1]*cr,-r0[2]*sr+u0[2]*cr],n:n};
}
var camExtent=0;
function updateExtent(){camExtent=0;bodies.forEach(function(b){var d=Math.hypot(b.x-view.cx,b.y-view.cy,b.z-view.cz);if(d>camExtent)camExtent=d})}
function cameraDistance(){return Math.max(240,3*camExtent,2.4*Math.max(W,H)/Math.max(view.s,0.000001))}
function project3(x,y,z){
var b=basis(),dx=x-view.cx,dy=y-view.cy,dz=(z||0)-view.cz,D=cameraDistance();
var sx=dx*b.right[0]+dy*b.right[1]+dz*b.right[2];
var sy=dx*b.up[0]+dy*b.up[1]+dz*b.up[2];
var along=dx*b.n[0]+dy*b.n[1]+dz*b.n[2],depth=D-along;
if(depth<=D*0.015)return null;
var k=D/depth;
return{x:W/2+sx*view.s*k,y:H/2-sy*view.s*k,scale:view.s*k,depth:depth};
}
function w2s(x,y,z){var p=project3(x,y,z==null?0:z);return p?[p.x,p.y,p.scale,p.depth]:[NaN,NaN,0,-1]}
function s2w(px,py,planeZ){
var b=basis(),D=cameraDistance(),kx=(px-W/2)/(view.s*D),ky=(H/2-py)/(view.s*D);
var ox=view.cx+D*b.n[0],oy=view.cy+D*b.n[1],oz=view.cz+D*b.n[2];
var dx=-b.n[0]+kx*b.right[0]+ky*b.up[0],dy=-b.n[1]+kx*b.right[1]+ky*b.up[1],dz=-b.n[2]+kx*b.right[2]+ky*b.up[2];
if(Math.abs(dz)<1e-9)return[view.cx,view.cy];
var q=((planeZ==null?0:planeZ)-oz)/dz;if(q<0)return[view.cx,view.cy];return[ox+q*dx,oy+q*dy];
}
function fit(){if(!bodies.length||!W)return;var c=com(),d=bodies.map(function(b){return Math.hypot(b.x-c.x,b.y-c.y,b.z-c.z)}).sort(function(a,b){return a-b}),r=activePresetSettings().fitMode==="full-extent"?(d[d.length-1]||50):(d[Math.floor(d.length*0.92)]||d[d.length-1]||50);
r=Math.max(r*1.25,30);view.cx=c.x;view.cy=c.y;view.cz=c.z;view.s=Math.min(W,H)/2/r;panReferenceScale=view.s}
function panBy(dx,dy){var b=basis(),zoomRatio=view.s/Math.max(panReferenceScale,0.000001),factor=Math.min(16,Math.sqrt(Math.max(1,zoomRatio))),k=1/view.s;/* The camera moves 1:1 with the cursor; only the starfield is amplified at deep zoom. */backgroundPanX=(backgroundPanX+dx*factor*.12)%Math.max(W,1);backgroundPanY=(backgroundPanY+dy*factor*.12)%Math.max(H,1);/* Translate the camera target in full 3D. */var tx=(-dx*b.right[0]+dy*b.up[0])*k,ty=(-dx*b.right[1]+dy*b.up[1])*k,tz=(-dx*b.right[2]+dy*b.up[2])*k;view.cx+=tx;view.cy+=ty;view.cz+=tz;if($("follow").value!=="none"){followOffset.x+=tx;followOffset.y+=ty;followOffset.z+=tz}}
function onScreen(q){var p=project3(q.x,q.y,q.z);return p&&p.x>=0&&p.x<=W&&p.y>=0&&p.y<=H?p:null}
function bodyNear(px,py,maxD){var best=null,bd=1e12;bodies.forEach(function(q){var p=project3(q.x,q.y,q.z);if(!p||isHidden(q))return;var d=Math.hypot(p.x-px,p.y-py),on=p.x>=0&&p.x<=W&&p.y>=0&&p.y<=H,inside=d<=drawnRadius(q)*p.scale;if((inside||on&&d<=maxD)&&d<bd){bd=d;best=q}});return best}
/* How far a body's drawn disc is from a screen point (0 = the disc covers it). */
function discGap(q,px,py){var p=project3(q.x,q.y,q.z);if(!p)return null;var r=drawnRadius(q)*p.scale,d=Math.hypot(p.x-px,p.y-py);return{gap:Math.max(0,d-r),rel:d/Math.max(r,1),p:p,r:r}}
/* True if any part of the body is visible, even when its centre is off screen. */
function inView(q){var g=discGap(q,W/2,H/2);if(!g)return false;var p=g.p;return Math.hypot(p.x-clamp(p.x,0,W),p.y-clamp(p.y,0,H))<=g.r}
/* The body the camera is looking at: a large disc filling the view beats a small
   body that merely has its centre nearer to the middle of the screen. */
function bodyInView(){var best=null,bg=Infinity,br=Infinity;bodies.forEach(function(q){var g=discGap(q,W/2,H/2);if(g&&!isHidden(q)&&(g.gap<bg||g.gap===bg&&g.rel<br)){bg=g.gap;br=g.rel;best=q}});return best}
function screenRadius(b,scale){
  var r=drawnRadius(b)*scale;
  if(b.visualRadius==null)r=Math.max(r,1.8);
  var minScreenRadius=b.moon||b.planet||b.star?3:(b.presetAddedBody?activePresetSettings().addedBodyMinScreenRadius:0);
  return Number.isFinite(minScreenRadius)&&minScreenRadius>0?Math.max(r,minScreenRadius):r;
}
/* A body is hidden when a nearer disc covers its centre. */
function isHidden(q){var p=project3(q.x,q.y,q.z);if(!p)return true;return bodies.some(function(o){if(o===q)return false;var w=project3(o.x,o.y,o.z);return !!w&&w.depth<p.depth&&Math.hypot(w.x-p.x,w.y-p.y)<=screenRadius(o,w.scale)})}
/* Follow-selected mode keeps following the last selected body after you click away to deselect it. */
var followed=null;
function fsel(){if(sel){if(sel!==followed){/* a different body: centre on it, dropping the offset left over from the previous one */followOffset={x:0,y:0,z:0};followed=sel}return sel}return followed&&bodies.indexOf(followed)>=0?followed:null}
function focusOn(c){
var p=project3(c.x,c.y,c.z);if(!p)return;
var b=basis(),mx=(p.x-W/2)/view.s,my=(H/2-p.y)/view.s;
var v=[c.x-mx*b.right[0]-my*b.up[0],c.y-mx*b.right[1]-my*b.up[1],c.z-mx*b.right[2]-my*b.up[2]];
if($("follow").value!=="none"){followOffset.x+=v[0]-view.cx;followOffset.y+=v[1]-view.cy;followOffset.z+=v[2]-view.cz}
view.cx=v[0];view.cy=v[1];view.cz=v[2];
}
function zoomAt(px,py,f){
var mode=$("follow").value;
if(mode==="sel")fsel();
/* Every camera mode zooms where the hand points. A body under or next to the hand sets the
   depth; if it is drawn small, zoom on its centre so that magnifying cannot push it away. */
var hit=bodyNear(px,py,40);
if(hit){var p=project3(hit.x,hit.y,hit.z),small=drawnRadius(hit)*p.scale<40;focusOn(hit);if(small){px=p.x;py=p.y}}
var old=view.s;view.s=clamp(view.s*f,0.0005,500);
/* Keep the point under the cursor fixed, at the depth of the view target. */
var b=basis(),k=1/old-1/view.s,mx=(px-W/2)*k,my=(H/2-py)*k;
var sx=mx*b.right[0]+my*b.up[0],sy=mx*b.right[1]+my*b.up[1],sz=mx*b.right[2]+my*b.up[2];
view.cx+=sx;view.cy+=sy;view.cz+=sz;
if(mode!=="none"){followOffset.x+=sx;followOffset.y+=sy;followOffset.z+=sz}
}
/* Turn the camera around the first of these that applies:
   1. the pivot already chosen for this drag;
   2. COM mode near the Fit All zoom: the barycentre;
   3. a selected body in view, or in follow mode the followed body in view;
   4. the barycentre, if on screen (any zoom in COM mode; near Fit All zoom in free mode);
   5. otherwise the body in view, so deep zoom does not swing it away. */
function setCamera(yaw,pitch,roll){
var f=$("follow").value,m=com(),c=null;
/* Keep one pivot for a whole drag, so another body cannot take over half way. */
var kept=drag&&drag.pivot;
if(kept==="com")c=m;
else if(kept&&bodies.indexOf(kept)>=0)c=kept;
else if(f==="com"&&onScreen(m)&&view.s<=panReferenceScale*2)c=m;
else if(sel&&inView(sel))c=sel;
else if(f==="sel"&&fsel()&&inView(fsel()))c=fsel();
else if(f!=="sel"&&onScreen(m)&&(f==="com"||bodies.length>1&&view.s<=panReferenceScale*2))c=m;
else c=bodyInView();
if(drag&&c)drag.pivot=c===m?"com":c;
if(c)focusOn(c);else c={x:view.cx,y:view.cy,z:view.cz};
var o=basis(),d=[view.cx-c.x,view.cy-c.y,view.cz-c.z];
var u=[o.right,o.up,o.n].map(function(a){return d[0]*a[0]+d[1]*a[1]+d[2]*a[2]});
camera.yaw=yaw;camera.pitch=pitch;camera.roll=roll;
var b=basis(),v=[0,1,2].map(function(i){return u[0]*b.right[i]+u[1]*b.up[i]+u[2]*b.n[i]});
if(f!=="none"){followOffset.x+=c.x+v[0]-view.cx;followOffset.y+=c.y+v[1]-view.cy;followOffset.z+=c.z+v[2]-view.cz}
view.cx=c.x+v[0];view.cy=c.y+v[1];view.cz=c.z+v[2];
syncCameraUI();
}
function syncCameraUI(){
$("camYaw").value=Math.round(camera.yaw);$("camPitch").value=Math.round(camera.pitch);$("camRoll").value=Math.round(camera.roll);
$("yawVal").textContent=Math.round(camera.yaw)+"°";$("pitchVal").textContent=Math.round(camera.pitch)+"°";$("rollVal").textContent=Math.round(camera.roll)+"°";
}
function resetCamera(top){if(top)setCamera(0,90,0);else setCamera(-25,60,0);
var f=$("follow").value,c=(f==="sel"&&fsel())?fsel():com();view.cx=c.x;view.cy=c.y;view.cz=c.z;followOffset={x:0,y:0,z:0}}
function recordTrailSamples(){window.GravityTrails.record(bodies,com())}
function clearTrailHistory(){window.GravityTrails.reset();var c=com();bodies.forEach(function(b){b.tr=[[b.x,b.y,b.z,c.x,c.y,c.z]];b.anchor=null})}
/* Trail sample i of body b, expressed in the frame the camera is following. */
function trailPoint(b,i){
var p=b.tr[i],f=$("follow").value;
if(f==="com"){var c=com0;return[p[0]-p[3]+c.x,p[1]-p[4]+c.y,p[2]-p[5]+c.z]}
var fb=f==="sel"?fsel():null;
if(fb){var k=fb.tr.length-b.tr.length+i,r=fb.anchor&&k<fb.anchor.until?fb.anchor.at:fb.tr[k];/* k<0: before fb existed */if(!r)return null;return[p[0]-r[0]+fb.x,p[1]-r[1]+fb.y,p[2]-r[2]+fb.z]}
return p;
}
var com0={x:0,y:0,z:0};

/* ---------- drawing ---------- */
function colors(){var s=getComputedStyle(document.documentElement);C={sky:s.getPropertyValue("--sky").trim(),ink:s.getPropertyValue("--ink").trim(),mute:s.getPropertyValue("--mute").trim(),acc:s.getPropertyValue("--accent").trim(),star:s.getPropertyValue("--star").trim(),lit:s.getPropertyValue("--lit").trim(),bodyHueShift:parseFloat(s.getPropertyValue("--body-hue-shift"))||0,bodySaturation:s.getPropertyValue("--body-saturation").trim()||"90%",bodyLightness:s.getPropertyValue("--body-lightness").trim()||"66%",line:s.getPropertyValue("--line").trim()}}
function col(b,a){var hue=b.hue+(b.fixedHue?0:C.bodyHueShift);return "hsla("+((hue%360+360)%360)+","+(b.colorSaturation||C.bodySaturation)+","+(b.colorLightness||C.bodyLightness)+","+(a==null?1:a)+")"}
function paintSpaceBackground(){
if(!W||!H)return;
backgroundStars=[];
spaceCanvas.width=Math.max(1,Math.round(W*dpr));
spaceCanvas.height=Math.max(1,Math.round(H*dpr));
spaceCtx.setTransform(dpr,0,0,dpr,0,0);

/* Clean deep-space gradient: no galaxies, nebula blobs, or glow clouds. */
var bg=spaceCtx.createLinearGradient(0,0,W,H);
bg.addColorStop(0,"#03030d");
bg.addColorStop(.38,"#050817");
bg.addColorStop(.72,"#030a12");
bg.addColorStop(1,"#02050b");
spaceCtx.fillStyle=bg;
spaceCtx.fillRect(0,0,W,H);

/* Dense, independent flickering stars; each is rendered as a small point. */
var rnd=seededRandom(20261221);
/* Store stars as fixed directions on a celestial sphere, not fixed screen pixels. */
var count=Math.min(30000,Math.max(12000,Math.round(W*H/55)));
var colors=["#ffffff","#d9e8ff","#b8dfff","#c9baff","#b9ecdf"];
for(var i=0;i<count;i++){
  var bright=rnd();
  var radius=bright>.975?.95+rnd()*.85:.30+rnd()*.72;
  var tint=Math.floor(rnd()*colors.length);
  var vertical=1-2*rnd(),azimuth=rnd()*Math.PI*2,ring=Math.sqrt(Math.max(0,1-vertical*vertical));
  backgroundStars.push({
    dx:ring*Math.cos(azimuth),
    dy:ring*Math.sin(azimuth),
    dz:vertical,
    r:radius,
    alpha:.30+rnd()*.68,
    color:colors[tint],
    phase:rnd()*Math.PI*2,
    twinkle:.018+rnd()*.075
  });
}

/* A restrained edge vignette; no bright or blurred structures. */
var m=Math.max(W,H);
var vignette=spaceCtx.createRadialGradient(W*.5,H*.48,Math.min(W,H)*.24,W*.5,H*.48,m*.78);
vignette.addColorStop(0,"rgba(0,0,0,0)");
vignette.addColorStop(1,"rgba(0,0,5,.36)");
spaceCtx.fillStyle=vignette;
spaceCtx.fillRect(0,0,W,H);
}
function seededRandom(seed){return function(){seed=(seed*1664525+1013904223)>>>0;return seed/4294967296}}

/* ---------- nebulae v2: smooth flowing clouds, fixed to the sky, colours drift and pulse (Theme button toggles) ---------- */
var nebulaOn=true,nebCanvas=document.createElement("canvas"),nebCtx=nebCanvas.getContext("2d"),nebImg=null,nebDither=null,nebGrain=null,nebRGB=[0,0,0],nebReduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
var nebTable=(function(){var r=seededRandom(77031977),t=new Float32Array(1024);for(var i=0;i<1024;i++)t[i]=r();return t})();
function nebVal(ix,iy,iz){return nebTable[((ix*73856093)^(iy*19349663)^(iz*83492791))&1023]}
function nebNoise(x,y,z){
  var ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z),fx=x-ix,fy=y-iy,fz=z-iz;
  fx=fx*fx*(3-2*fx);fy=fy*fy*(3-2*fy);fz=fz*fz*(3-2*fz);
  var a=nebVal(ix,iy,iz),b=nebVal(ix+1,iy,iz),c=nebVal(ix,iy+1,iz),d=nebVal(ix+1,iy+1,iz),
      e=nebVal(ix,iy,iz+1),f=nebVal(ix+1,iy,iz+1),g=nebVal(ix,iy+1,iz+1),h=nebVal(ix+1,iy+1,iz+1);
  var x1=a+(b-a)*fx,x2=c+(d-c)*fx,x3=e+(f-e)*fx,x4=g+(h-g)*fx,y1=x1+(x2-x1)*fy,y2=x3+(x4-x3)*fy;
  return y1+(y2-y1)*fz;
}
/* Each octave is rotated and scaled, so the noise lattice never lines up into a grid. */
function nebFbm(x,y,z){
  var s=0,a=.55,i,nx,ny,nz;
  for(i=0;i<3;i++){
    s+=a*nebNoise(x,y,z);a*=.5;
    nx=2.03*(.36*x+.48*y-.8*z);ny=2.03*(-.8*x+.6*y);nz=2.03*(.48*x+.64*y+.6*z);x=nx;y=ny;z=nz;
  }
  return s;
}
function nebHue(h,out){
  var c=.95*(1-Math.abs(2*.58-1)),hp=h/60,x=c*(1-Math.abs(hp%2-1)),m=.58-c/2,r=0,g=0,bb=0;
  if(hp<1){r=c;g=x}else if(hp<2){r=x;g=c}else if(hp<3){g=c;bb=x}else if(hp<4){g=x;bb=c}else if(hp<5){r=x;bb=c}else{r=c;bb=x}
  out[0]=(r+m)*255;out[1]=(g+m)*255;out[2]=(bb+m)*255;
}
function nebRender(data,nw,nh,W,H,focal,b,panX,panY,time,dither){
  var i=0,j,k,pxW=W/nw,pxH=H/nh,rgb=nebRGB;
  for(j=0;j<nh;j++){
    var v=(H/2+panY-(j+.5)*pxH)/focal;
    for(k=0;k<nw;k++,i+=4){
      var u=((k+.5)*pxW-panX-W/2)/focal;
      var dx=u*b.right[0]+v*b.up[0]-b.n[0],dy=u*b.right[1]+v*b.up[1]-b.n[1],dz=u*b.right[2]+v*b.up[2]-b.n[2],il=1/Math.sqrt(dx*dx+dy*dy+dz*dz);
      var px=dx*il*1.5+time*.011,py=dy*il*1.5+time*.007,pz=dz*il*1.5;
      var F=nebFbm(px,py,pz),m=(F-.38)/.34;
      if(m<=0){data[i+3]=0;continue}
      if(m>1)m=1;m=m*m*(3-2*m);
      var ridge=1-Math.abs(2*nebNoise(px*3.1+9.2,py*3.1,pz*3.1+4.7)-1);
      var hf=nebNoise(px*.45+17.3,py*.45,pz*.45);
      var inten=m*(.45+.55*ridge*ridge);
      var pulse=.82+.18*Math.sin(time*.8+hf*12.6);
      nebHue((hf*480+time*14+F*60)%360,rgb);
      data[i]=rgb[0];data[i+1]=rgb[1];data[i+2]=rgb[2];
      data[i+3]=inten*.68*pulse*255+dither[(j*nw+k)];
    }
  }
}
function drawNebulae(){
  if(!nebulaOn||!W||!H)return;
  var nw=Math.max(8,Math.round(W/12)),nh=Math.max(8,Math.round(H/12));
  if(nebCanvas.width!==nw||nebCanvas.height!==nh){
    nebCanvas.width=nw;nebCanvas.height=nh;nebImg=nebCtx.createImageData(nw,nh);
    nebDither=new Float32Array(nw*nh);for(var q=0;q<nebDither.length;q++)nebDither[q]=Math.random()-.5;
  }
  var b=basis(),focal=Math.max(80,Math.min(W,H)*.58),time=nebReduce?0:performance.now()/1000;
  nebRender(nebImg.data,nw,nh,W,H,focal,b,backgroundPanX,backgroundPanY,time,nebDither);
  nebCtx.putImageData(nebImg,0,0);
  ctx.save();ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";ctx.drawImage(nebCanvas,0,0,W,H);
  if(!nebGrain){var gc=document.createElement("canvas");gc.width=gc.height=128;var gx=gc.getContext("2d"),gi=gx.createImageData(128,128);
    for(var m=0;m<gi.data.length;m+=4){var gv=Math.floor(Math.random()*3);gi.data[m]=gi.data[m+1]=gi.data[m+2]=gv;gi.data[m+3]=255}
    gx.putImageData(gi,0,0);nebGrain=ctx.createPattern(gc,"repeat")}
  ctx.globalCompositeOperation="lighter";ctx.fillStyle=nebGrain;ctx.fillRect(0,0,W,H);ctx.restore();
}

function drawStarfield(){
  starTick++;
  var b=basis(),focal=Math.max(80,Math.min(W,H)*.58);
  for(var i=0;i<backgroundStars.length;i++){
    var star=backgroundStars[i];
    /* Project each fixed sky direction through the current yaw, pitch and roll. */
    var forward=-(star.dx*b.n[0]+star.dy*b.n[1]+star.dz*b.n[2]);
    if(forward<=.04)continue;
    var horizontal=star.dx*b.right[0]+star.dy*b.right[1]+star.dz*b.right[2];
    var vertical=star.dx*b.up[0]+star.dy*b.up[1]+star.dz*b.up[2];
    var sx=W/2+horizontal*focal/forward+backgroundPanX;
    var sy=H/2-vertical*focal/forward+backgroundPanY;
    if(sx< -3||sy< -3||sx>W+3||sy>H+3)continue;
    var pulse=.18+.82*(.5+.5*Math.sin(starTick*star.twinkle+star.phase));
    ctx.globalAlpha=star.alpha*pulse;
    ctx.fillStyle=star.color;
    ctx.beginPath();
    ctx.arc(sx,sy,star.r,0,Math.PI*2);
    ctx.fill();
  }
  ctx.globalAlpha=1;
}

/* front=false draws the whole ring, behind the planet; front=true repaints the near half where it crosses the disc. */
function drawRing(b,front,disc){
  var ring={inner:b.ring.inner*bodySizeScale,outer:b.ring.outer*bodySizeScale,color:b.ring.color},n=b.ring.normal,ref=Math.abs(n[2])<0.9?[0,0,1]:[1,0,0];
  var u=[n[1]*ref[2]-n[2]*ref[1],n[2]*ref[0]-n[0]*ref[2],n[0]*ref[1]-n[1]*ref[0]],ul=Math.hypot(u[0],u[1],u[2]);
  if(!(ul>0))return;u=u.map(function(v){return v/ul});
  var v=[n[1]*u[2]-n[2]*u[1],n[2]*u[0]-n[0]*u[2],n[0]*u[1]-n[1]*u[0]],count=128,centre=w2s(b.x,b.y,b.z)[3];
  function at(r,i){var a=i*Math.PI*2/count,c=Math.cos(a),q=Math.sin(a);return w2s(b.x+r*(u[0]*c+v[0]*q),b.y+r*(u[1]*c+v[1]*q),b.z+r*(u[2]*c+v[2]*q))}
  var area=new Path2D(),edges=new Path2D();
  for(var i=0;i<count;i++){
    if(front&&!(at((ring.inner+ring.outer)/2,i+.5)[3]<centre))continue;
    var o0=at(ring.outer,i),o1=at(ring.outer,i+1),i1=at(ring.inner,i+1),i0=at(ring.inner,i);
    if(!(o0[3]>0&&o1[3]>0&&i0[3]>0&&i1[3]>0))continue;
    area.moveTo(o0[0],o0[1]);area.lineTo(o1[0],o1[1]);area.lineTo(i1[0],i1[1]);area.lineTo(i0[0],i0[1]);area.closePath();
    edges.moveTo(o0[0],o0[1]);edges.lineTo(o1[0],o1[1]);edges.moveTo(i0[0],i0[1]);edges.lineTo(i1[0],i1[1]);
  }
  ctx.save();if(front){ctx.beginPath();ctx.arc(disc[0],disc[1],disc[2],0,6.2832);ctx.clip()}ctx.fillStyle=ring.color;ctx.fill(area);ctx.strokeStyle=ring.color;ctx.lineWidth=1.1;ctx.stroke(edges);ctx.restore();
}

/* ---------- Mobile only: tidy, non-overlapping canvas labels. Desktop drawing is untouched. ---------- */
var mobileMQ=matchMedia("(max-width:760px), (max-height:520px) and (pointer:coarse)");
function drawMobileLabels(list,discs){
  if(!list.length)return;
  var pad=3,hh=14,gap=6,blocked=[],cr=cv.getBoundingClientRect();
  ctx.save();ctx.font="10px system-ui,sans-serif";ctx.textAlign="left";ctx.textBaseline="middle";
  /* keep clear of the HUD and the clock, which sit on top of the canvas */
  ["hud"].forEach(function(id){var e=$(id);if(e&&e.offsetWidth){var r=e.getBoundingClientRect();blocked.push([r.left-cr.left-3,r.top-cr.top-3,r.right-cr.left+3,r.bottom-cr.top+3])}});document.querySelectorAll(".preset-ui-avoid-labels").forEach(function(e){if(e.offsetWidth){var r=e.getBoundingClientRect();blocked.push([r.left-cr.left-3,r.top-cr.top-3,r.right-cr.left+3,r.bottom-cr.top+3])}});
  function hits(x0,y0,x1,y1,own){
    if(x0<3||y0<3||x1>W-3||y1>H-3)return true;
    var a;for(a=0;a<blocked.length;a++){var q=blocked[a];if(x0<q[2]&&x1>q[0]&&y0<q[3]&&y1>q[1])return true}
    for(a=0;a<discs.length;a++){var d=discs[a];if(d.b===own)continue;if(x0<d.x+d.r&&x1>d.x-d.r&&y0<d.y+d.r&&y1>d.y-d.r)return true}
    return false;
  }
  /* The selected body's name goes first, then its speed, then heavier bodies; any label that cannot fit without overlapping is hidden. */
  list.sort(function(a,b){return(b.name?1:0)-(a.name?1:0)||(b.b===sel?1:0)-(a.b===sel?1:0)||b.b.m-a.b.m});
  list.slice(0,70).forEach(function(l){
    var w=ctx.measureText(l.text).width+2*pad,tip=l.tx!=null,ax=tip?l.tx:l.px,ay=tip?l.ty:l.py,g=tip?gap:l.r+gap,
    c=[[g,-hh/2],[-g-w,-hh/2],[-w/2,-g-hh],[-w/2,g],[g*.8,-g*.8-hh],[g*.8,g*.8],[-g*.8-w,-g*.8-hh],[-g*.8-w,g*.8]],
    key=l.name?"_mobN":"_mobS",start=l.b[key]|0,at=null,slot=start%8,t,s;
    for(t=0;t<8&&!at;t++){s=(start+t)%8;var x=ax+c[s][0],y=ay+c[s][1];if(!hits(x,y,x+w,y+hh,l.b)){at=[x,y];slot=s}}
    if(!at){if(!l.name)return;at=[clamp(ax+c[slot][0],3,W-w-3),clamp(ay+c[slot][1],3,H-hh-3)]}
    l.b[key]=slot;blocked.push([at[0],at[1],at[0]+w,at[1]+hh]);
    ctx.fillStyle="rgba(3,7,18,.82)";ctx.fillRect(at[0],at[1],w,hh);
    if(l.name){ctx.strokeStyle=C.acc;ctx.lineWidth=1;ctx.strokeRect(at[0]+.5,at[1]+.5,w-1,hh-1)}
    ctx.fillStyle="#ffffff";ctx.fillText(l.text,at[0]+pad,at[1]+hh/2+.5);
  });
  ctx.restore();
}

function drawTrailOcclusionGrid(drawOrder){
 var cellSize=48,cells=Object.create(null),columns=Math.max(1,Math.ceil(W/cellSize)),rows=Math.max(1,Math.ceil(H/cellSize));
 drawOrder.forEach(function(item){
  var b=item.body,p=item.projection;
  if(!p||p[3]<=0||!Number.isFinite(p[0])||!Number.isFinite(p[1]))return;
  var r=screenRadius(b,p[2]),radius=Math.max(0,drawnRadius(b));
  if(!(r>0)||p[0]+r<0||p[1]+r<0||p[0]-r>W||p[1]-r>H)return;
  var occluder={x:p[0],y:p[1],r:r,r2:r*r,depth:p[3],radius:radius,visit:0};
  var x0=Math.max(0,Math.floor((p[0]-r)/cellSize)),x1=Math.min(columns-1,Math.floor((p[0]+r)/cellSize));
  var y0=Math.max(0,Math.floor((p[1]-r)/cellSize)),y1=Math.min(rows-1,Math.floor((p[1]+r)/cellSize));
  for(var gy=y0;gy<=y1;gy++)for(var gx=x0;gx<=x1;gx++){
   var key=gx+","+gy;(cells[key]||(cells[key]=[])).push(occluder);
  }
 });
 return{cellSize:cellSize,cells:cells,columns:columns,rows:rows,visit:0};
}
/* Collect only the line intervals inside projected body discs where the trail
   is closer to the camera than the body's near surface. */
function appendForegroundTrailSegment(a,b,index,state,path){
 var dx=b.x-a.x,dy=b.y-a.y;
 if(!(dx||dy)||!(a.depth>0&&b.depth>0)){state.started=false;return}
 var lo=0,hi=1;
 function clip(p,q){
  if(p===0)return q>=0;
  var t=q/p;
  if(p<0){if(t>hi)return false;if(t>lo)lo=t}
  else{if(t<lo)return false;if(t<hi)hi=t}
  return true;
 }
 if(!clip(-dx,a.x)||!clip(dx,W-a.x)||!clip(-dy,a.y)||!clip(dy,H-a.y)||lo>hi){
  state.started=false;return;
 }
 var cellSize=index.cellSize,xStart=a.x+dx*lo,yStart=a.y+dy*lo;
 var stepX=dx>0?1:dx<0?-1:0,stepY=dy>0?1:dy<0?-1:0;
 var col=clamp(Math.floor((xStart+(stepX>0?1e-7:stepX<0?-1e-7:0))/cellSize),0,index.columns-1);
 var row=clamp(Math.floor((yStart+(stepY>0?1e-7:stepY<0?-1e-7:0))/cellSize),0,index.rows-1);
 var tMaxX=stepX?(((stepX>0?(col+1)*cellSize:col*cellSize)-a.x)/dx):Infinity;
 var tMaxY=stepY?(((stepY>0?(row+1)*cellSize:row*cellSize)-a.y)/dy):Infinity;
 var tDeltaX=stepX?cellSize/Math.abs(dx):Infinity,tDeltaY=stepY?cellSize/Math.abs(dy):Infinity;
 var visit=++index.visit,candidates=[],guard=0;
 while(col>=0&&row>=0&&col<index.columns&&row<index.rows&&guard++<index.columns+index.rows+4){
  var list=index.cells[col+","+row];
  if(list)for(var j=0;j<list.length;j++)if(list[j].visit!==visit){list[j].visit=visit;candidates.push(list[j])}
  var next=Math.min(tMaxX,tMaxY);
  if(next>hi||!Number.isFinite(next))break;
  if(tMaxX<=tMaxY){col+=stepX;tMaxX+=tDeltaX}
  if(tMaxY<=next+1e-12){row+=stepY;tMaxY+=tDeltaY}
 }
 if(!candidates.length){state.started=false;return}
 var cuts=[lo,hi],length2=dx*dx+dy*dy;
 for(var k=0;k<candidates.length;k++){
  var body=candidates[k],ox=a.x-body.x,oy=a.y-body.y;
  var linear=2*(ox*dx+oy*dy),constant=ox*ox+oy*oy-body.r2;
  var discriminant=linear*linear-4*length2*constant;
  if(discriminant<0)continue;
  var root=Math.sqrt(discriminant),r0=(-linear-root)/(2*length2),r1=(-linear+root)/(2*length2);
  if(r0>lo&&r0<hi)cuts.push(r0);
  if(r1>lo&&r1<hi)cuts.push(r1);
 }
 cuts.sort(function(x,y){return x-y});
 var unique=[cuts[0]];
 for(var ci=1;ci<cuts.length;ci++)if(cuts[ci]-unique[unique.length-1]>1e-9)unique.push(cuts[ci]);
 for(var ci=0;ci<unique.length-1;ci++){
  var t0=unique[ci],t1=unique[ci+1];if(t1-t0<=1e-10)continue;
  var tm=(t0+t1)*.5,xm=a.x+dx*tm,ym=a.y+dy*tm,frontSurface=Infinity,covered=false;
  for(var j=0;j<candidates.length;j++){
   var body=candidates[j],rx=xm-body.x,ry=ym-body.y,d2=rx*rx+ry*ry;
   if(d2>body.r2)continue;
   covered=true;
   var radial=Math.sqrt(Math.max(0,1-d2/body.r2));
   var surfaceDepth=body.depth-body.radius*radial;
   if(surfaceDepth<frontSurface)frontSurface=surfaceDepth;
  }
  var inverseDepth=(1-tm)/a.depth+tm/b.depth;
  var trailDepth=inverseDepth>0?1/inverseDepth:Infinity;
  if(covered&&trailDepth<frontSurface-1e-7){
   if(!state.started)path.moveTo(a.x+dx*t0,a.y+dy*t0);
   path.lineTo(a.x+dx*t1,a.y+dy*t1);
   state.started=true;state.hasSegments=true;
  }else state.started=false;
 }
}
function draw(frameCenterOfMass){
updateExtent();
ctx.setTransform(dpr,0,0,dpr,0,0);ctx.drawImage(spaceCanvas,0,0,W,H);
drawNebulae();drawStarfield();
/* Reuse the same camera-depth order for trail masking and body painting. */
var drawOrder=bodies.map(function(b){return{body:b,projection:w2s(b.x,b.y,b.z)}})
  .sort(function(a,b){return b.projection[3]-a.projection[3]});
var trailForegroundPaths=[];
if($("trails").checked){
if($("follow").value==="com")com0=frameCenterOfMass;
ctx.lineWidth=1.35;ctx.lineJoin="round";
var trailOcclusionGrid=drawTrailOcclusionGrid(drawOrder);
bodies.forEach(function(b){var n=b.tr.length;if(n<2)return;var trailColor=col(b,.58);ctx.strokeStyle=trailColor;ctx.beginPath();
/* Full-resolution mode draws every retained sample; bounded mode skips points for responsiveness. */
var stride=window.GravityTrails.isFullResolution()?1:Math.pow(2,Math.max(0,Math.ceil(Math.log2((n-1)/3500)))),started=false,last=-1,previous=null;
var foregroundPath=new Path2D(),foregroundState={started:false,hasSegments:false};
for(var i=0;i<n;i+=stride){
 var w=trailPoint(b,i),p=w&&project3(w[0],w[1],w[2]);
 if(!p){started=false;previous=null;foregroundState.started=false;continue}
 if(previous)appendForegroundTrailSegment(previous,p,trailOcclusionGrid,foregroundState,foregroundPath);
 if(!started){ctx.moveTo(p.x,p.y);started=true}else ctx.lineTo(p.x,p.y);
 previous=p;last=i;
}
if(last!==n-1){
 var e=trailPoint(b,n-1),q=e&&project3(e[0],e[1],e[2]);
 if(q){
  if(previous)appendForegroundTrailSegment(previous,q,trailOcclusionGrid,foregroundState,foregroundPath);
  if(!started)ctx.moveTo(q.x,q.y);else ctx.lineTo(q.x,q.y);
 }
}
ctx.stroke();
if(foregroundState.hasSegments)trailForegroundPaths.push({path:foregroundPath,color:trailColor});
});
}
var mobLayout=mobileMQ.matches,mobLabels=[],mobDiscs=[],presetPrimaryNameLabels=[];
drawOrder.forEach(function(item){var b=item.body,p=item.projection;if(p[3]<=0||!Number.isFinite(p[0])||p[0]<-70||p[1]<-70||p[0]>W+70||p[1]>H+70)return;var r=screenRadius(b,p[2]);if(!(r>0))return;if(mobLayout)mobDiscs.push({x:p[0],y:p[1],r:r,b:b});
if(isPresetPrimaryLabelBody(b)){if(mobLayout){mobLabels.push({b:b,text:b.name||"Body",px:p[0],py:p[1],r:Math.max(drawnRadius(b)*p[2],1.8),name:true})}else{presetPrimaryNameLabels.push({b:b,p:p,r:r})}}
if(b.ring)drawRing(b,false);
ctx.fillStyle=col(b);ctx.beginPath();ctx.arc(p[0],p[1],r,0,6.2832);ctx.fill();
if(b.planet||b.star){ctx.strokeStyle="#fff";ctx.lineWidth=1;ctx.stroke()}
if(b.ring)drawRing(b,true,[p[0],p[1],r+1]);
if(b===sel){ctx.strokeStyle=C.acc;ctx.lineWidth=2;ctx.beginPath();ctx.arc(p[0],p[1],r+5,0,6.2832);ctx.stroke()}
if($("vecs").checked){var k=12,q=w2s(b.x+b.vx*k,b.y+b.vy*k,b.z+b.vz*k);if(q[3]>0&&Number.isFinite(q[0])&&Number.isFinite(q[1])){
/* Draw a directional arrow; its length remains proportional to velocity. */
var dx=q[0]-p[0],dy=q[1]-p[1],ang=Math.atan2(dy,dx),alen=Math.hypot(dx,dy);
ctx.strokeStyle=C.acc;ctx.fillStyle=C.acc;ctx.lineWidth=1.6;ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.stroke();
if(alen>5){ctx.beginPath();ctx.moveTo(q[0],q[1]);ctx.lineTo(q[0]-6*Math.cos(ang-.48),q[1]-6*Math.sin(ang-.48));ctx.lineTo(q[0]-6*Math.cos(ang+.48),q[1]-6*Math.sin(ang+.48));ctx.closePath();ctx.fill()}
/* Speed is the magnitude of the physical velocity, not the projected arrow length. */
var label=formatPresetSpeedLabel(b),lx=q[0]+7,ly=q[1]-7;if(mobLayout){mobLabels.push({b:b,text:label,tx:q[0],ty:q[1],px:p[0],py:p[1],r:r})}else{ctx.font="11px system-ui,sans-serif";ctx.textAlign="left";ctx.textBaseline="middle";var tw=ctx.measureText(label).width;ctx.fillStyle="rgba(3,7,18,.82)";ctx.fillRect(lx-3,ly-8,tw+6,16);ctx.fillStyle="#ffffff";ctx.fillText(label,lx,ly);ctx.textBaseline="alphabetic"}}}
});
if(trailForegroundPaths.length){
 ctx.save();ctx.lineWidth=1.35;ctx.lineJoin="round";ctx.lineCap="round";
 trailForegroundPaths.forEach(function(item){ctx.strokeStyle=item.color;ctx.stroke(item.path)});
 ctx.restore();
}
presetPrimaryNameLabels.forEach(function(l){ctx.fillStyle=C.ink;ctx.font="12px system-ui,sans-serif";ctx.fillText(l.b.name||"Body",l.p[0]+Math.max(drawnRadius(l.b)*l.p[2],1.8)+9,l.p[1]-8)});
if(sel&&!isPresetPrimaryLabelBody(sel)){var p=w2s(sel.x,sel.y,sel.z);if(p[3]>0){if(mobLayout){mobLabels.push({b:sel,text:sel.name||"Body",px:p[0],py:p[1],r:Math.max(drawnRadius(sel)*p[2],1.8),name:true})}else{ctx.fillStyle=C.ink;ctx.font="12px system-ui,sans-serif";ctx.fillText(sel.name||"Body",p[0]+Math.max(drawnRadius(sel)*p[2],1.8)+9,p[1]-8)}}}
if(mobLayout)drawMobileLabels(mobLabels,mobDiscs);
if(drag&&drag.mode==="place"){var q=drag.cur;ctx.strokeStyle=C.acc;ctx.lineWidth=2;ctx.setLineDash([6,5]);ctx.beginPath();ctx.moveTo(drag.sx,drag.sy);ctx.lineTo(q[0],q[1]);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=C.acc;ctx.beginPath();ctx.arc(drag.sx,drag.sy,4,0,6.2832);ctx.fill()}
}

function escapeHtml(v){return String(v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}
function info(){
 var d=activePresetDefinition(),time=d&&typeof d.formatTimeLabel==="function"?d.formatTimeLabel(t):"t = <b>"+t.toPrecision(7)+"</b>";
 var h=time+" · <b>"+bodies.length+"</b> bodies · zoom <b>"+view.s.toPrecision(3)+"</b>× · camera <b>"+Math.round(camera.yaw)+"° / "+Math.round(camera.pitch)+"° / "+Math.round(camera.roll)+"°</b>";
 if($("follow").value==="sel"&&fsel())h+=" · holding <b>"+escapeHtml(String(fsel().name||"Body"))+"</b>";
 var c={selected:sel,bodies:bodies,t:t,view:view,camera:camera,physics:activePhysicsSettings(),units:activePresetSettings().units||{}};
 if(sel){if(d&&typeof d.formatSelectedHud==="function")h+=d.formatSelectedHud(c)||"";else h+="<br><b>"+escapeHtml(String(sel.name||"Body").toUpperCase())+"</b>: m <b>"+sel.m.toPrecision(7)+"</b> · speed <b>"+Math.hypot(sel.vx,sel.vy,sel.vz).toPrecision(7)+"</b>"}
 var label=sel?"Selected: "+(sel.name||"Body")+" (editing)":"No body selected";
 syncPhysicsModelUI();
 if(sel&&d&&typeof d.formatSelectionStatus==="function")label+=d.formatSelectionStatus(sel,c)||"";
 $("hud").innerHTML=h;$("sel").textContent=label;syncPresetUI();
}
var filled={};
function fillForm(){if(!sel)return;$("m").value=String(sel.m);$("name").value=sel.name;$("x").value=String(sel.x);$("y").value=String(sel.y);$("z").value=String(sel.z);$("vx").value=String(sel.vx);$("vy").value=String(sel.vy);$("vz").value=String(sel.vz);["m","name","x","y","z","vx","vy","vz"].forEach(function(k){filled[k]=$(k).value})}
function clearForm(){$("m").value="1";$("name").value="";$("x").value="0";$("y").value="0";$("z").value="0";$("vx").value="0";$("vy").value="0";$("vz").value="0"}
var speedSampleAt=null,speedSampleCompleted=0,speedMeasured=0,fallbackCompleted=0;
var javascriptFallbackPendingSteps=0;
function syncSpeedUI(now){
 var target=+$("speed").value;
 $("speedVal").textContent=target.toFixed(1)+"×";
 var actual=$("speedActual");
 if(!actual)return;
 var stats=null,ext=window.GravityStepper;
 if(ext&&ext.stats&&ext.active())stats=ext.stats();
 var completed=stats?stats.completedSteps:fallbackCompleted;
 if(!Number.isFinite(now)){
  speedSampleAt=null;speedSampleCompleted=completed;speedMeasured=0;
  actual.textContent="Actual: measuring…";
 }else if(speedSampleAt===null){
  speedSampleAt=now;speedSampleCompleted=completed;
 }else if(now-speedSampleAt>=500){
  var elapsed=(now-speedSampleAt)/1000;
  speedMeasured=Math.max(0,(completed-speedSampleCompleted)/elapsed/60);
  speedSampleAt=now;speedSampleCompleted=completed;
 }
 var backlog=stats?(stats.queuedSteps+stats.pendingSteps):0;
 var threads=stats&&stats.threadDiagnostics;
 var threadText=threads?" · "+threads.activeThreads+"/"+threads.requestedThreads+" threads":"";
 if(Number.isFinite(now))
  actual.textContent="Actual: "+speedMeasured.toFixed(1)+"×"+threadText+(backlog?" · queued "+backlog:"");
 actual.title="Requested: "+target.toFixed(1)+"×. Measured completed rate: "+
   speedMeasured.toFixed(2)+"×. Completed steps: "+completed+threadText+
   (stats?"; configured threads: "+stats.threadDiagnostics?.configuredThreads+
     "; pending: "+stats.pendingSteps+"; queued: "+stats.queuedSteps+
     "; dropped: "+stats.droppedSteps+"; cancelled: "+stats.cancelledSteps:"")+
   (stats&&stats.threadSwitchError?"; thread switch failed: "+stats.threadSwitchError:"");
}

/* ---------- simulation clock and rendering loop ---------- */
var frame=0;
var infoAt=0;
var simulationClockWorker=null;
var simulationClockGeneration=0;
var simulationClockTicks=0;

function setSimulationRunning(value){
 running=!!value;
 if(!running)javascriptFallbackPendingSteps=0;
 simulationClockGeneration++;
 if(window.GravityFrameClock&&typeof window.GravityFrameClock.reset==="function")
  window.GravityFrameClock.reset();
 if(simulationClockWorker){
  try{simulationClockWorker.postMessage({type:running?"start":"stop",generation:simulationClockGeneration})}
  catch(error){if(window.console&&console.warn)console.warn("Unable to update the background simulation clock.",error)}
 }
 $("play").textContent=running?"Pause":"Play";
}

function advanceSimulation(now){
 var n=window.GravityFrameClock.steps(now,+$("speed").value,running);
 if(!running||n<1)return;
 var ext=window.GravityStepper;
 if(runtimeExecutionBackend==="wasm-worker"&&ext&&ext.active())ext.request(n);
 else if(runtimeExecutionBackend==="javascript-main"){
  var owed=n+javascriptFallbackPendingSteps;
  var batch=Math.min(owed,4);
  javascriptFallbackPendingSteps=owed-batch;
  for(var i=0;i<batch;i++){step();collide();fallbackCompleted++}
 }
 frame++;
}

function startSimulationClockWorker(){
 if(!/^https?:$/.test(location.protocol)||document.getElementById("wasmTestPanel")||
    document.body.hasAttribute("data-physics-test-page")||typeof Worker!=="function")return false;
 try{
  var worker=new Worker(new URL("engine/simulation-clock-worker.js?v=20270101-background-run-1",document.baseURI));
  simulationClockWorker=worker;
  worker.onmessage=function(event){
   var message=event.data;
   if(simulationClockWorker!==worker||!message||message.type!=="tick"||
      message.generation!==simulationClockGeneration)return;
   simulationClockTicks++;
   try{advanceSimulation(message.now)}
   finally{
    try{worker.postMessage({type:"ack",generation:message.generation})}
    catch(error){if(window.console&&console.warn)console.warn("Unable to acknowledge the background simulation clock.",error)}
   }
  };
  worker.onerror=function(event){
   if(simulationClockWorker!==worker)return;
   simulationClockWorker=null;
   simulationClockGeneration++;
   if(window.GravityFrameClock&&typeof window.GravityFrameClock.reset==="function")
    window.GravityFrameClock.reset();
   try{worker.terminate()}catch(_){}
   if(window.console&&console.warn)
    console.warn("Background simulation clock stopped; foreground animation scheduling will continue.",event&&event.message||"Worker error");
  };
  worker.postMessage({type:running?"start":"stop",generation:simulationClockGeneration});
  return true;
 }catch(error){
  simulationClockWorker=null;
  if(window.GravityFrameClock&&typeof window.GravityFrameClock.reset==="function")
   window.GravityFrameClock.reset();
  if(window.console&&console.warn)console.warn("Background simulation clock unavailable; foreground animation scheduling will continue.",error);
  return false;
 }
}

window.GravitySimulationClock={
 active:function(){return !!simulationClockWorker},
 ticks:function(){return simulationClockTicks}
};

function loop(now){
 /* Physics requests come from the dedicated clock Worker on the production page.
    requestAnimationFrame is retained for drawing and for non-production fallbacks. */
 if(!simulationClockWorker)advanceSimulation(now);
 syncSpeedUI(now);
var f=$("follow").value,c=null;if(f==="com"){c=com();view.cx=c.x+followOffset.x;view.cy=c.y+followOffset.y;view.cz=c.z+followOffset.z}else if(f==="sel"&&fsel()){var fb=fsel();view.cx=fb.x+followOffset.x;view.cy=fb.y+followOffset.y;view.cz=fb.z+followOffset.z}
draw(c);/* Rebuilding the panels is costly for the page: 5 times a second is enough. */if(!(now-infoAt<200)){infoAt=now;info()}requestAnimationFrame(loop)}

/* ---------- interaction ---------- */
function resize(){var r=cv.getBoundingClientRect();dpr=window.devicePixelRatio||1;W=r.width;H=r.height;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);paintSpaceBackground()}
function pos(e){var r=cv.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]}
var handTimer=null,pinchMid=null;
function hideHand(){if(handTimer){clearTimeout(handTimer);handTimer=null}handEl.classList.remove("visible","closed")}
var handEl=$("handCursor");
function showHand(p,closed,fadeAfter){if(!handEl)return;if(handTimer){clearTimeout(handTimer);handTimer=null}handEl.style.left=(p[0]-5)+"px";handEl.style.top=(p[1]-2)+"px";handEl.classList.toggle("closed",!!closed);handEl.classList.add("visible");if(fadeAfter>0)handTimer=setTimeout(hideHand,fadeAfter)}
function pick(px,py){var best=null,bd=1e9;bodies.forEach(function(b){var p=w2s(b.x,b.y,b.z);if(p[3]<=0||isHidden(b))return;var d=Math.hypot(p[0]-px,p[1]-py);if(d<bd&&d<Math.max(16,drawnRadius(b)*p[2]+6)){bd=d;best=b}});return best}
cv.addEventListener("contextmenu",function(e){e.preventDefault()});
cv.addEventListener("pointerdown",function(e){cv.setPointerCapture(e.pointerId);var p=pos(e);showHand(p,true,0);ptrs.set(e.pointerId,p);
if(ptrs.size===2){drag=null;var a=Array.from(ptrs.values());pinch=Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1]);pinchMid=[(a[0][0]+a[1][0])/2,(a[0][1]+a[1][1])/2];return}
if(e.button===2){drag={mode:"pan",last:p,moved:0,selectOnClick:false}}
else if($("place").checked){drag={mode:"place",sx:p[0],sy:p[1],cur:p}}
else if($("moveSelected").checked&&sel&&pick(p[0],p[1])===sel){
 var planeZ=+$("z").value;if(!Number.isFinite(planeZ))planeZ=0;
 drag={mode:"move-selected",sx:p[0],sy:p[1],last:p,moved:0,planeZ:planeZ};
}
/* touch: one finger falls through to the orbit branch below; two fingers are handled above (pan + pinch zoom) */
else{drag={mode:"rotate",last:p,moved:0,roll:e.ctrlKey}};
if(drag&&drag.mode!=="place")cv.classList.add("grabbing");
});
cv.addEventListener("pointermove",function(e){var p=pos(e),held=!!(e.buttons||drag||ptrs.size);showHand(p,held,held?0:900);if(!ptrs.has(e.pointerId))return;ptrs.set(e.pointerId,p);
if(ptrs.size===2){var a=Array.from(ptrs.values()),d=Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1]),mid=[(a[0][0]+a[1][0])/2,(a[0][1]+a[1][1])/2];if(pinchMid)panBy(mid[0]-pinchMid[0],mid[1]-pinchMid[1]);if(pinch>0)zoomAt(mid[0],mid[1],d/pinch);pinch=d;pinchMid=mid;return}
if(!drag)return;if(drag.mode==="place"){drag.cur=p}
else if(drag.mode==="move-selected"){var dx=p[0]-drag.last[0],dy=p[1]-drag.last[1];drag.moved+=Math.abs(dx)+Math.abs(dy);drag.cur=p;drag.last=p}
else{var dx=p[0]-drag.last[0],dy=p[1]-drag.last[1];drag.moved+=Math.abs(dx)+Math.abs(dy);
if(drag.mode==="rotate"){
if(e.ctrlKey||drag.roll)setCamera(camera.yaw,camera.pitch,clamp(camera.roll+dx*.45,-180,180));
else setCamera(clamp(camera.yaw+dx*.45,-180,180),clamp(camera.pitch-dy*.45,-90,90),camera.roll);
}else if(drag.moved>4){panBy(dx,dy)}drag.last=p}
});
function up(e){var p=pos(e);ptrs.delete(e.pointerId);showHand(p,false,750);if(ptrs.size<2)pinch=0;if(!drag)return;
if(drag.mode==="place"){var planeZ=+$("z").value||0,w=s2w(drag.sx,drag.sy,planeZ),v=s2w(p[0],p[1],planeZ);addBody(w[0],w[1],planeZ,(v[0]-w[0])*0.1,(v[1]-w[1])*0.1,+$("vz").value||0)}
else if(drag.mode==="move-selected"&&sel&&bodies.indexOf(sel)>=0&&drag.moved>4){
 var start=s2w(drag.sx,drag.sy,drag.planeZ),end=s2w(p[0],p[1],drag.planeZ);
 if(start.every(Number.isFinite)&&end.every(Number.isFinite)){
  var pending={m:$("m").value,name:$("name").value,vx:$("vx").value,vy:$("vy").value,vz:$("vz").value};
  $("x").value=String(sel.x+end[0]-start[0]);
  $("y").value=String(sel.y+end[1]-start[1]);
  $("z").value=String(drag.planeZ);
  applySelectedUpdate(true);
  ["m","name","vx","vy","vz"].forEach(function(k){$(k).value=pending[k]});
 }
}
else if(drag.mode==="rotate"&&drag.moved<=4){sel=pick(p[0],p[1]);fillForm();info()}
drag=null;cv.classList.remove("grabbing")}
cv.addEventListener("pointerup",up);cv.addEventListener("pointercancel",function(e){ptrs.delete(e.pointerId);drag=null;cv.classList.remove("grabbing");hideHand()});cv.addEventListener("pointerleave",function(){if(!drag&&ptrs.size===0)hideHand()});
cv.addEventListener("wheel",function(e){e.preventDefault();var p=pos(e);zoomAt(p[0],p[1],Math.exp(-e.deltaY*0.0015))},{passive:false});

/* In barycentre mode, editing the bodies moves the barycentre: absorb that jump so the camera stays put. */
function holdCamera(before){if($("follow").value!=="com")return;var c=com();followOffset.x-=c.x-before.x;followOffset.y-=c.y-before.y;followOffset.z-=c.z-before.z}
function addBody(x,y,z,vx,vy,vz){
  var before=com();
  var m=Math.max(+$("m").value||1,0.01);
  var visualRadius=null,presetRadiusUnits=null,definition=activePresetDefinition();
  var sizing=definition&&typeof definition.estimateAddedBodySizing==="function"?definition.estimateAddedBodySizing(m):null;
  if(sizing&&Number.isFinite(sizing.visualRadius)&&sizing.visualRadius>0&&Number.isFinite(sizing.physicalRadiusUnits)&&sizing.physicalRadiusUnits>0){
    visualRadius=sizing.visualRadius;presetRadiusUnits=sizing.physicalRadiusUnits;
  }
  var b=mk(
    $("name").value||"Body "+(uid+1),
    m,x,y,vx,vy,null,z,vz,visualRadius
  );
  var colourControl=$("bodyColor");
  var chosenColor=colourControl?hexToHsl(colourControl.value):{hue:nextBodyHue,saturation:nextBodySaturation,lightness:nextBodyLightness};
  b.hue=chosenColor.hue;
  b.colorSaturation=chosenColor.saturation.toFixed(2)+"%";
  b.colorLightness=chosenColor.lightness.toFixed(2)+"%";
  b.fixedHue=true;
  nextBodyHue=(chosenColor.hue+BODY_HUE_STEP)%360;
  nextBodySaturation=chosenColor.saturation;
  nextBodyLightness=chosenColor.lightness;
  syncNextBodyColor();
  if(presetRadiusUnits!==null){
    b.presetAddedBody=true;
    b.presetRadiusUnits=presetRadiusUnits;
    if(activePresetSettings().collision&&activePresetSettings().collision.addedBodyRadiusMode==="physical")b.solidRadius=presetRadiusUnits;
  }
  bodies.push(b);
  sel=b;
  mergeCoincidentPlacement(b);
  holdCamera(before);
  var c=com();
  /* The new body has no past. Only as a viewpoint do earlier times count from where it appears. */
  window.GravityTrails.commit();
  if(sel===b){
    b.tr=[[x,y,z,c.x,c.y,c.z]];
    b.anchor={until:0,at:[x,y,z]};
  }
  accOK=false;
  if($("follow").value==="sel"){
    followOffset={x:0,y:0,z:0};
    view.cx=b.x;view.cy=b.y;view.cz=b.z;
  }
  fillForm();
  info();
}
$("readme").onclick=function(){$("readmeDialog").showModal()};
$("closeReadme").onclick=function(){$("readmeDialog").close()};
$("readmeDialog").addEventListener("click",function(e){if(e.target===$("readmeDialog"))$("readmeDialog").close()});
$("physicsModel").onchange=function(){
 var model=this.value;
 if(!window.GravityPhysicsModels[model]){syncPhysicsModelUI();return}
 selectedPhysicsModel=model;accOK=false;syncPhysicsModelUI();info();
};
var kdkSubstepsControl=$("kdkSubsteps");
if(kdkSubstepsControl)kdkSubstepsControl.onchange=function(){
 var value=Number(this.value);
 if([8,16,32,64].indexOf(value)<0){syncPhysicsModelUI();return}
 if(value===selectedKdkSubsteps)return;
 selectedKdkSubsteps=value;accOK=false;syncPhysicsModelUI();info();
};
$("zonalHarmonics").onchange=function(){
 selectedZonalHarmonics=!!this.checked;accOK=false;syncPhysicsModelUI();info();
};
$("zeroMomentum").onclick=function(){
 var settings=activePhysicsSettings(),model=window.GravityPhysicsModels[settings.model];
 if(!model||typeof model.removeBulkVelocity!=="function")return;
 if(!model.removeBulkVelocity(bodies))return;
 clearTrailHistory();accOK=false;if(sel)fillForm();info();
};
$("add").onclick=function(){addBody(+$("x").value||0,+$("y").value||0,+$("z").value||0,+$("vx").value||0,+$("vy").value||0,+$("vz").value||0)};
function applySelectedUpdate(positionOnly){
if(!sel)return;
var before=com(),oldMass=sel.m,moved=false,massChanged=false;
/* Apply only the boxes the user changed: the others still hold values from when the body was selected. */
function edited(k){return $(k).value!==filled[k]}
if(!positionOnly){
 if(edited("m")){sel.m=Math.max(+$("m").value||1,0.01);massChanged=sel.m!==oldMass;var grow=Math.cbrt(sel.m/oldMass);["solidRadius","visualRadius","presetRadiusUnits"].forEach(function(key){if(sel[key]!=null)sel[key]*=grow})}
 if(edited("name"))sel.name=$("name").value;
}
["x","y","z"].forEach(function(k){if(edited(k)){sel[k]=+$(k).value||0;moved=true}});
if(!positionOnly)["vx","vy","vz"].forEach(function(k){if(edited(k))sel[k]=+$(k).value||0});
var movedBody=moved?sel:null;
if(moved)mergeCoincidentPlacement(movedBody);
/* Preserve old samples. Insert one synchronized state at the edit instant and
   split any path whose body or camera reference frame jumps. */
accOK=false;holdCamera(before);
if(moved||massChanged){
 /* Follow selected: view all earlier history from the new position, as Add does. */
 window.GravityTrails.commit();
 if(moved&&sel===movedBody)sel.anchor={until:sel.tr.length,at:[sel.x,sel.y,sel.z]};
 /* Barycentre view: move the stored barycentres with the jump so old trails stay attached. */
 var after=com(),jx=after.x-before.x,jy=after.y-before.y,jz=after.z-before.z;
 bodies.forEach(function(q){q.tr.forEach(function(p){p[3]+=jx;p[4]+=jy;p[5]+=jz})});
 recordTrailSamples();
}
fillForm();info();
}
$("upd").onclick=function(){applySelectedUpdate(false)};
$("del").onclick=function(){if(!sel)return;var before=com();bodies=bodies.filter(function(b){return b!==sel});holdCamera(before);sel=null;accOK=false;info()};
$("bodyScale").oninput=function(){bodySizeScale=+this.value;$("bodyScaleVal").textContent=bodySizeScale.toFixed(1)+"×"};
$("speed").oninput=syncSpeedUI;
$("play").onclick=function(){setSimulationRunning(!running)};
$("step").onclick=function(){setSimulationRunning(false);step();collide();info()};
$("reset").onclick=function(){if(isEmptySpace){startEmpty();return}var k=pre.value||(presets[currentPreset]?currentPreset:firstSystemPresetName());if(k)load(k,selectedPhysicsModel,selectedZonalHarmonics)};
$("zin").onclick=function(){zoomAt(W/2,H/2,1.4)};$("zout").onclick=function(){zoomAt(W/2,H/2,1/1.4)};$("fit").onclick=function(){$("follow").value="none";fit()};
$("follow").onchange=function(){followed=null;if(this.value==="com"){/* keep the current view, then travel with the barycentre */var c=com();followOffset={x:view.cx-c.x,y:view.cy-c.y,z:view.cz-c.z}}else if(this.value==="sel")followOffset={x:0,y:0,z:0}};
$("camYaw").oninput=function(){setCamera(+this.value,camera.pitch,camera.roll)};$("camPitch").oninput=function(){setCamera(camera.yaw,+this.value,camera.roll)};$("camRoll").oninput=function(){setCamera(camera.yaw,camera.pitch,+this.value)};
$("topView").onclick=function(){resetCamera(true)};$("resetCamera").onclick=function(){resetCamera(false)};$("clearTrails").onclick=function(){clearTrailHistory()};
var fullTrailResolution=$("fullTrailResolution");
if(fullTrailResolution)fullTrailResolution.onchange=function(){window.GravityTrails.setFullResolution(this.checked,bodies)};
$("place").onchange=function(){cv.className=this.checked?"place":""};
$("theme").onclick=function(){nebulaOn=!nebulaOn};
matchMedia("(prefers-color-scheme: dark)").addEventListener("change",colors);
document.addEventListener("keydown",function(e){if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName))return;if(e.code==="Space"){e.preventDefault();$("play").click()}else if(e.key==="f")$("fit").click()});
window.addEventListener("resize",function(){resize()});
var resizeQueued=false;new ResizeObserver(function(){if(resizeQueued)return;resizeQueued=true;requestAnimationFrame(function(){resizeQueued=false;resize()})}).observe(cv);

/* ---------- interface for optional UI modules ---------- */
function refreshPresets(selected){
  var keep=selected||(isEmptySpace?null:currentPreset);
  populatePresetSelect();
  if(selected){currentPreset=selected;loadedDefinition=presets[selected];isEmptySpace=false}
  if(presets[keep])syncPresetSelection(keep);else pre.selectedIndex=-1;
}
var productionWasmExpected=/^https?:$/.test(location.protocol)&&!document.getElementById("wasmTestPanel");
var runtimeStepper=null,runtimeExecutionBackend=productionWasmExpected?"wasm-worker-error":"javascript-main",javascriptFallbackActive=false;
function activateJavaScriptFallback(message,uncommittedSteps){
  var owed=Number(uncommittedSteps);
  if(running&&Number.isFinite(owed)&&owed>0)javascriptFallbackPendingSteps+=Math.floor(owed);
  runtimeExecutionBackend="javascript-main";
  if(javascriptFallbackActive)return;
  javascriptFallbackActive=true;
  if(window.console&&console.warn)
    console.warn("WebAssembly physics Worker unavailable; continuing with the JavaScript physics engine.",
      message||"No additional error details were provided.");
}
window.GravitySimulator={
  isRunning:function(){return running},
  /* Legacy fixed-width state hook retained for the isolated test harness. */
  applyStep:function(values,fields,timeStep){
    var at=0;bodies.forEach(function(b){fields.forEach(function(k){b[k]=values[at++]})});
    t+=timeStep;recordTrailSamples();var count=bodies.length;accOK=true;collide();return bodies.length===count;
  },
  /* Apply one complete outer-step result. The Worker performs the same inner-substep
     collision checks; this final collision mirrors loop()'s post-step collision pass. */
  applyWorkerStep:function(state,timeStep,packed){
    var oldById=Object.create(null),nextById=Object.create(null),nextBodies=[];
    var mergeTargets=Object.create(null),stride=14,offset=state.offset|0,count=state.bodyCount|0;
    if(!(packed instanceof Float64Array)||!Number.isInteger(state.offset)||state.offset<0||
       !Number.isInteger(state.bodyCount)||state.bodyCount<0||
       offset+count*stride>packed.length)
      throw new Error("The physics Worker returned an invalid packed body-state buffer.");
    (state.merges||[]).forEach(function(merge){
      if(merge&&merge.removedId!=null&&merge.survivorId!=null)
        mergeTargets[merge.removedId]=merge.survivorId;
    });
    function survivingId(id){
      var seen=Object.create(null),next;
      while(id!=null&&mergeTargets[id]!=null&&!seen[id]){
        seen[id]=true;next=mergeTargets[id];id=next;
      }
      return id;
    }
    var selectedId=sel?survivingId(sel.id):null;
    var followedId=followed?survivingId(followed.id):null;
    bodies.forEach(function(body){oldById[body.id]=body});
    for(var i=0;i<count;i++){
      var at=offset+i*stride,id=packed[at],body=oldById[id];
      if(!body)throw new Error("The physics Worker returned an unknown body id: "+id);
      body.m=packed[at+1];
      body.x=packed[at+2];body.y=packed[at+3];body.z=packed[at+4];
      body.vx=packed[at+5];body.vy=packed[at+6];body.vz=packed[at+7];
      body.ax=packed[at+8];body.ay=packed[at+9];body.az=packed[at+10];
      body.visualRadius=Number.isFinite(packed[at+11])?packed[at+11]:null;
      body.solidRadius=Number.isFinite(packed[at+12])?packed[at+12]:null;
      body.presetRadiusUnits=Number.isFinite(packed[at+13])?packed[at+13]:null;
      if(!body.tr)body.tr=[];
      nextBodies.push(body);nextById[id]=body;
    }
    bodies=nextBodies;
    sel=selectedId!=null?nextById[selectedId]||null:null;
    followed=followedId!=null?nextById[followedId]||null:null;
    accOK=state.accelerationIsValid===true;
    t+=timeStep;recordTrailSamples();collide();
    return true;
  },
  snapshot:function(){
    var d=activePresetDefinition(),config=activeIntegratorConfiguration(),followedBody=followed||($("follow").value==="sel"?sel:null);
    return{baseId:d.baseId||d.id,presetName:d.name,emptySpace:isEmptySpace,physicsModel:activePhysicsSettings().model,
      zonalHarmonics:activePhysicsSettings().zonalHarmonics===true,integrationMethod:config.method,
      integrationSubsteps:config.substeps,fixedPointIterations:config.fixedPointIterations,
      elapsedSimulationTime:t,accelerationIsValid:accOK,selectedId:sel?sel.id:null,
      followedId:followedBody?followedBody.id:null,
      fullTrajectoryResolution:window.GravityTrails.isFullResolution(),bodies:bodies};
  },
  executionBackend:function(){return runtimeExecutionBackend},
  refreshPresets:refreshPresets,
  loadPreset:function(name){load(name)},
  startEmpty:startEmpty,
  currentPresetName:function(){return currentPreset||(loadedDefinition&&loadedDefinition.name)||""}
};

function runtimeWorkerOptions(){
  var physics=activePhysicsSettings(),integration=activeIntegrationSettings(),configuration=activeIntegratorConfiguration();
  var model=window.GravityPhysicsModels[physics.model],units=activePresetSettings().units||{};
  var collision=activePresetSettings().collision||{};
  var speedOfLight=model&&typeof model.speedOfLightFor==="function"
    ?model.speedOfLightFor({settings:physics,units:units}):1000;
  var mergeOnCollision=!!$("merge").checked&&collision.model==="mergeOverlap";
  var softenAtContact=physics.model==="newtonian"&&collision.model==="mergeOverlap"&&!mergeOnCollision;
  return{
    model:physics.model,timeStep:integration.timeStep,substeps:configuration.substeps,
    fixedPointIterations:configuration.fixedPointIterations,
    threads:window.GravityCpu?window.GravityCpu.threads(physics.model,bodies.length,physics.zonalHarmonics===true):1,
    debugMulticore:window.__GRAVITY_MULTICORE_DEBUG===true,
    G:Number.isFinite(+physics.G)?+physics.G:1,
    softening:collision.model==="mergeOverlap"&&physics.model==="newtonian"?0:(Number.isFinite(+physics.softening)?+physics.softening:0),
    speedOfLight:speedOfLight,zonalHarmonics:physics.zonalHarmonics===true,
    accelerationIsValid:accOK,
    mergeOnCollision:mergeOnCollision,
    softenAtContact:softenAtContact,
    massRadiusScale:Number.isFinite(+collision.massRadiusScale)?+collision.massRadiusScale:0
  };
}

/* Official Pages uses the C++/Wasm Worker. The isolated test-drive page owns its backend selector;
   downloaded file:// standalone copies intentionally retain the JavaScript physics fallback. */
if(productionWasmExpected&&window.createGravityWorkerStepper){
  try{
    runtimeStepper=window.createGravityWorkerStepper({
      sim:window.GravitySimulator,
      workerUrl:new URL("wasm/physics-worker.js",document.baseURI).href,
      folder:function(){return window.crossOriginIsolated?"dist-simd":"dist"},
      options:runtimeWorkerOptions,
      /* Larger bounded batches amortize Worker messaging; physics stays off the rendering thread. */
       maxBatchSteps:function(){var speedBatch=Math.max(1,Math.min(60,Math.ceil(+$("speed").value)*4));return bodies.length>=32?Math.min(speedBatch,4):speedBatch},
      onStartupError:function(message,uncommittedSteps){
        activateJavaScriptFallback(message,uncommittedSteps);
      },
      onError:function(message){
        /* After Wasm has reached ready, freezes are handled by the Worker watchdog.
           Exhausted recovery is a runtime failure, never a JavaScript-backend switch. */
        runtimeExecutionBackend="wasm-worker-error";
        setSimulationRunning(false);
        if(window.console&&console.warn)
          console.warn("WebAssembly physics Worker failed after startup and could not recover; simulation paused.",message);
      },
      onRecover:function(message){
        if(window.console&&console.warn)console.warn("Physics Worker restarted after lost progress.",message);
      }
    });
    window.GravityStepper=runtimeStepper;
    if(runtimeStepper.setActive(true)&&!javascriptFallbackActive){
      runtimeExecutionBackend="wasm-worker";
    }else if(!runtimeStepper.active()){
      activateJavaScriptFallback("The WebAssembly physics Worker could not start.");
    }
  }catch(error){
    activateJavaScriptFallback(error&&error.message?error.message:String(error));
  }
}else if(productionWasmExpected){
  activateJavaScriptFallback("The production WebAssembly physics Worker client is unavailable.");
}
if(window.initUserPresetsUI)window.initUserPresetsUI(window.GravitySimulator);
colors();resize();syncCameraUI();syncSpeedUI();load(pre.value);startSimulationClockWorker();requestAnimationFrame(loop);
})();