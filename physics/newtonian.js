(function(root){
"use strict";
var models=root.GravityPhysicsModels||(root.GravityPhysicsModels=Object.create(null));
var sx=new Float64Array(0),sy=new Float64Array(0),sz=new Float64Array(0),cx=new Float64Array(0),cy=new Float64Array(0),cz=new Float64Array(0);
function add(sum,corr,i,v){var a=v-corr[i],n=sum[i]+a;corr[i]=(n-sum[i])-a;sum[i]=n}
models.newtonian={computeAccelerations:function(q){
var b=q.bodies,n=b.length,i,j,a,c,dx,dy,dz,d2,f,G=q.G,soft=q.softening;
if(!Number.isFinite(G)||!Number.isFinite(soft)||soft<0)throw new Error("Newtonian model needs finite G and non-negative softening.");
if(sx.length!==n){sx=new Float64Array(n);sy=new Float64Array(n);sz=new Float64Array(n);cx=new Float64Array(n);cy=new Float64Array(n);cz=new Float64Array(n)}
else{sx.fill(0);sy.fill(0);sz.fill(0);cx.fill(0);cy.fill(0);cz.fill(0)}
for(i=0;i<n;i++){a=b[i];for(j=i+1;j<n;j++){c=b[j];dx=c.x-a.x;dy=c.y-a.y;dz=c.z-a.z;d2=dx*dx+dy*dy+dz*dz+soft;if(d2===0)continue;f=G/(d2*Math.sqrt(d2));add(sx,cx,i,c.m*f*dx);add(sy,cy,i,c.m*f*dy);add(sz,cz,i,c.m*f*dz);add(sx,cx,j,-a.m*f*dx);add(sy,cy,j,-a.m*f*dy);add(sz,cz,j,-a.m*f*dz)}}
for(i=0;i<n;i++){b[i].ax=sx[i];b[i].ay=sy[i];b[i].az=sz[i]}
}};
})(window);
