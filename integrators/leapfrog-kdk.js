(function(root){
"use strict";
var integrators=root.GravityIntegrators||(root.GravityIntegrators=Object.create(null));
integrators.leapfrogKDK={advance:function(q){
var b=q.bodies,sub=q.substeps,step=q.timeStep;
if(!Number.isInteger(sub)||sub<1||!Number.isFinite(step)||step<=0)throw new Error("Leapfrog KDK needs a positive timestep and integer substep count.");
function positionsOf(list){
 var previous=new Array(list.length);
 for(var p=0;p<list.length;p++){var body=list[p];previous[p]={id:body.id,x:body.x,y:body.y,z:body.z}}
 return previous;
}
var dt=step/sub,h=dt/2,i,k,x;
for(k=0;k<sub;k++){
 if(k&&q.collide&&!q.collisionsEnabled)q.collide();
 if(!q.accelerationIsValid())q.computeAccelerations();
 var previousPositions=q.collisionsEnabled&&q.collide?positionsOf(b):null;
 for(i=0;i<b.length;i++){x=b[i];x.vx+=x.ax*h;x.vy+=x.ay*h;x.vz+=x.az*h;x.x+=x.vx*dt;x.y+=x.vy*dt;x.z+=x.vz*dt}
 q.computeAccelerations();for(i=0;i<b.length;i++){x=b[i];x.vx+=x.ax*h;x.vy+=x.ay*h;x.vz+=x.az*h}
 if(previousPositions)q.collide(previousPositions);
}
}};
})(window);
