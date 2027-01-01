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
/* Cache the effective radii and prior positions once per collision pass. */
var radii=bodies.map(radius);
var previousById=Object.create(null);
if(Array.isArray(q.previousPositions)){
 for(i=0;i<q.previousPositions.length;i++){
  var prior=q.previousPositions[i];
  if(prior&&prior.id!=null)previousById[String(prior.id)]=prior;
 }
}
var hasPrevious=Object.keys(previousById).length>0;
var broadPhaseSlack=1+16*Number.EPSILON;
for(i=0;i<bodies.length;i++){for(j=i+1;j<bodies.length;j++){
a=bodies[i];b=bodies[j];
var radiusSum=radii[i]+radii[j],radiusSum2=radiusSum*radiusSum;
var dx=a.x-b.x,dy=a.y-b.y,dz=a.z-b.z;
var distance2=dx*dx+dy*dy+dz*dz;
var overlaps=distance2===0||Math.hypot(dx,dy,dz)<radiusSum;
/* A segment test catches bodies that cross between substeps without ending overlapped. */
if(!overlaps&&hasPrevious){
 var pa=previousById[String(a.id)],pb=previousById[String(b.id)];
 if(pa&&pb){
  var rx=pa.x-pb.x,ry=pa.y-pb.y,rz=pa.z-pb.z;
  var vx=(a.x-pa.x)-(b.x-pb.x),vy=(a.y-pa.y)-(b.y-pb.y),vz=(a.z-pa.z)-(b.z-pb.z);
  var vv=vx*vx+vy*vy+vz*vz;
  var fraction=vv>0?Math.max(0,Math.min(1,-(rx*vx+ry*vy+rz*vz)/vv)):1;
  var closest=Math.hypot(rx+fraction*vx,ry+fraction*vy,rz+fraction*vz);
  overlaps=closest<radiusSum||(radiusSum===0&&closest===0);
 }
}
if(!hasPrevious&&distance2>radiusSum2*broadPhaseSlack&&distance2!==0)continue;
if(overlaps){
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
}};
})(window);
