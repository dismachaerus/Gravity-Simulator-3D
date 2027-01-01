(function(root){
"use strict";
var models=root.GravityCollisionModels||(root.GravityCollisionModels=Object.create(null));
models.mergeOverlap={resolve:function(q){
var bodies=q.bodies,selected=q.selected,followed=q.followed,scale=q.massRadiusScale;
if(!Number.isFinite(scale)||scale<0)throw new Error("Collision mass-radius scale must be non-negative.");
var changed=false,i,j,a,b,M,swap,merges=[];
function radius(body){return body.solidRadius!=null?body.solidRadius:scale*Math.cbrt(body.m)}
function join(x,y){return Math.cbrt(x*x*x+y*y*y)}
/* Equal-volume merge for any radius stored on either body. Call before the masses change. */
function combineRadii(a,b,M){
 var solid=a.solidRadius!=null||b.solidRadius!=null?join(radius(a),radius(b)):null;
 if(a.visualRadius!=null||b.visualRadius!=null)a.visualRadius=join(a.visualRadius!=null?a.visualRadius:1.8*Math.cbrt(a.m),b.visualRadius!=null?b.visualRadius:1.8*Math.cbrt(b.m));
 if(a.presetRadiusUnits!=null){var other=b.solidRadius!=null?b.solidRadius:b.presetRadiusUnits;a.presetRadiusUnits=solid!=null?solid:other!=null?join(a.presetRadiusUnits,other):a.presetRadiusUnits*Math.cbrt(M/a.m)}
 if(solid!=null)a.solidRadius=solid;
}
/* Called only after a user explicitly adds or repositions a body.
   Strict equality in X, Y and Z is intentional; physical-radius overlap is irrelevant. */
var trigger=q.triggerBody||null;
for(i=0;i<bodies.length;i++){
 a=bodies[i];
 if(trigger&&a!==trigger)continue;
 for(j=0;j<bodies.length;j++){
  if(i===j||(!trigger&&j<i))continue;
  b=bodies[j];
  if(!Number.isFinite(a.x)||!Number.isFinite(a.y)||!Number.isFinite(a.z)||
     a.x!==b.x||a.y!==b.y||a.z!==b.z)continue;
  var survivorIndex=i,removeIndex=j;
  if(b.m>a.m){swap=a;a=b;b=swap;survivorIndex=j;removeIndex=i}
  M=a.m+b.m;
  combineRadii(a,b,M);
  a.vx=(a.m*a.vx+b.m*b.vx)/M;a.vy=(a.m*a.vy+b.m*b.vy)/M;a.vz=(a.m*a.vz+b.m*b.vz)/M;
  a.m=M;
  /* Positions are already exactly equal; retain that exact coordinate triple. */
  if(selected===b)selected=a;
  if(followed===b)followed=a;
  if(trigger===b)trigger=a;
  merges.push({removedId:b.id,survivorId:a.id});
  bodies.splice(removeIndex,1);
  if(removeIndex<survivorIndex)survivorIndex--;
  changed=true;i=-1;break;
 }
}
return{bodies:bodies,selected:selected,followed:followed,changed:changed,merges:merges};
}};
})(window);
