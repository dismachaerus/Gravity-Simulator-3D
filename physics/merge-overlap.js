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
/* Cache the effective radii once per body instead of evaluating cbrt for every pair. */
var radii=bodies.map(radius);
var broadPhaseSlack=1+16*Number.EPSILON;
for(i=0;i<bodies.length;i++){for(j=i+1;j<bodies.length;j++){
a=bodies[i];b=bodies[j];
var radiusSum=radii[i]+radii[j],radiusSum2=radiusSum*radiusSum;
var dx=a.x-b.x,dy=a.y-b.y,dz=a.z-b.z;
var distance2=dx*dx+dy*dy+dz*dz;
/* Reject clearly separated pairs cheaply; Math.hypot retains the exact prior overlap decision near contact. */
if(distance2>radiusSum2*broadPhaseSlack)continue;
if(Math.hypot(dx,dy,dz)<radiusSum){
var survivorIndex=i,removeIndex=j;
if(b.m>a.m){swap=a;a=b;b=swap;survivorIndex=j;removeIndex=i}
M=a.m+b.m;
combineRadii(a,b,M);
a.vx=(a.m*a.vx+b.m*b.vx)/M;a.vy=(a.m*a.vy+b.m*b.vy)/M;a.vz=(a.m*a.vz+b.m*b.vz)/M;
a.x=(a.m*a.x+b.m*b.x)/M;a.y=(a.m*a.y+b.m*b.y)/M;a.z=(a.m*a.z+b.m*b.z)/M;a.m=M;
if(selected===b)selected=a;
if(followed===b)followed=a;
merges.push({removedId:b.id,survivorId:a.id});
bodies.splice(removeIndex,1);
radii.splice(removeIndex,1);
if(removeIndex<survivorIndex)survivorIndex--;
radii[survivorIndex]=radius(a);
changed=true;i=-1;break;
}
}}
return{bodies:bodies,selected:selected,followed:followed,changed:changed,merges:merges};
},
resolveCoincidentPlacement:function(q){
var bodies=q.bodies,selected=q.selected,followed=q.followed,trigger=q.triggerBody,scale=q.massRadiusScale;
if(!Number.isFinite(scale)||scale<0)throw new Error("Collision mass-radius scale must be non-negative.");
var changed=false,i,j,a,b,M,swap,merges=[];
if(!trigger||bodies.indexOf(trigger)===-1||!Number.isFinite(trigger.x)||!Number.isFinite(trigger.y)||!Number.isFinite(trigger.z)){
return{bodies:bodies,selected:selected,followed:followed,changed:false,merges:merges};
}
function radius(body){return body.solidRadius!=null?body.solidRadius:scale*Math.cbrt(body.m)}
function join(x,y){return Math.cbrt(x*x*x+y*y*y)}
/* Use exactly the same physical and drawn-radius combination rules as overlap merging. */
function combineRadii(a,b,M){
 var solid=a.solidRadius!=null||b.solidRadius!=null?join(radius(a),radius(b)):null;
 if(a.visualRadius!=null||b.visualRadius!=null)a.visualRadius=join(a.visualRadius!=null?a.visualRadius:1.8*Math.cbrt(a.m),b.visualRadius!=null?b.visualRadius:1.8*Math.cbrt(b.m));
 if(a.presetRadiusUnits!=null){var other=b.solidRadius!=null?b.solidRadius:b.presetRadiusUnits;a.presetRadiusUnits=solid!=null?solid:other!=null?join(a.presetRadiusUnits,other):a.presetRadiusUnits*Math.cbrt(M/a.m)}
 if(solid!=null)a.solidRadius=solid;
}
/* Only pairs containing the body the user just placed are eligible.
   Exact X/Y/Z equality is intentional; contact-radius overlap is not enough. */
for(i=0;i<bodies.length;i++){for(j=i+1;j<bodies.length;j++){
 a=bodies[i];b=bodies[j];
 if(a!==trigger&&b!==trigger)continue;
 if(a.x!==trigger.x||a.y!==trigger.y||a.z!==trigger.z||
    b.x!==trigger.x||b.y!==trigger.y||b.z!==trigger.z)continue;
 var removeIndex=j;
 if(b.m>a.m){swap=a;a=b;b=swap;removeIndex=i}
 M=a.m+b.m;
 combineRadii(a,b,M);
 a.vx=(a.m*a.vx+b.m*b.vx)/M;a.vy=(a.m*a.vy+b.m*b.vy)/M;a.vz=(a.m*a.vz+b.m*b.vz)/M;a.m=M;
 /* The coordinates already match exactly; do not numerically reposition the survivor. */
 if(selected===b)selected=a;
 if(followed===b)followed=a;
 if(trigger===b)trigger=a;
 merges.push({removedId:b.id,survivorId:a.id});
 bodies.splice(removeIndex,1);
 changed=true;i=-1;break;
}}
return{bodies:bodies,selected:selected,followed:followed,changed:changed,merges:merges};
}
};
})(window);
