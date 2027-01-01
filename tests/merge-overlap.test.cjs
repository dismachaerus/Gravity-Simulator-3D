"use strict";
const assert=require("node:assert/strict");
global.window=global;
require("../physics/merge-overlap.js");

function referenceResolve(q){
  var bodies=q.bodies,selected=q.selected,followed=q.followed,scale=q.massRadiusScale;
  if(!Number.isFinite(scale)||scale<0)throw new Error("Collision mass-radius scale must be non-negative.");
  var changed=false,i,j,a,b,d,M,swap,merges=[];
  function radius(body){return body.solidRadius!=null?body.solidRadius:scale*Math.cbrt(body.m)}
  function join(x,y){return Math.cbrt(x*x*x+y*y*y)}
  function combineRadii(a,b,M){
    var solid=a.solidRadius!=null||b.solidRadius!=null?join(radius(a),radius(b)):null;
    if(a.visualRadius!=null||b.visualRadius!=null)a.visualRadius=join(a.visualRadius!=null?a.visualRadius:1.8*Math.cbrt(a.m),b.visualRadius!=null?b.visualRadius:1.8*Math.cbrt(b.m));
    if(a.presetRadiusUnits!=null){var other=b.solidRadius!=null?b.solidRadius:b.presetRadiusUnits;a.presetRadiusUnits=solid!=null?solid:other!=null?join(a.presetRadiusUnits,other):a.presetRadiusUnits*Math.cbrt(M/a.m)}
    if(solid!=null)a.solidRadius=solid;
  }
  for(i=0;i<bodies.length;i++){for(j=i+1;j<bodies.length;j++){a=bodies[i];b=bodies[j];d=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
    if(d<radius(a)+radius(b)){if(b.m>a.m){swap=a;a=b;b=swap}M=a.m+b.m;
      combineRadii(a,b,M);
      a.vx=(a.m*a.vx+b.m*b.vx)/M;a.vy=(a.m*a.vy+b.m*b.vy)/M;a.vz=(a.m*a.vz+b.m*b.vz)/M;
      a.x=(a.m*a.x+b.m*b.x)/M;a.y=(a.m*a.y+b.m*b.y)/M;a.z=(a.m*a.z+b.m*b.z)/M;a.m=M;
      if(selected===b)selected=a;
      if(followed===b)followed=a;
      merges.push({removedId:b.id,survivorId:a.id});var removeIndex=bodies.indexOf(b);if(removeIndex!==-1)bodies.splice(removeIndex,1);changed=true;i=-1;break;
    }
  }}
  return{bodies:bodies,selected:selected,followed:followed,changed:changed,merges:merges};
}
function random(seed){let s=seed>>>0;return()=>{s=(1664525*s+1013904223)>>>0;return s/4294967296;};}
function clone(x){return JSON.parse(JSON.stringify(x));}
for(let seed=1;seed<=250;seed++){
  const rand=random(seed),count=2+Math.floor(rand()*24),bodies=[];
  for(let i=0;i<count;i++){
    const spread=seed%4===0?2:100;
    const b={
      id:i+1,m:0.1+rand()*1e6,
      x:(rand()-0.5)*spread,y:(rand()-0.5)*spread,z:(rand()-0.5)*spread,
      vx:rand()*10,vy:rand()*10,vz:rand()*10
    };
    if((i+seed)%7===0)b.solidRadius=rand()*3;
    if((i+seed)%9===0)b.visualRadius=rand()*5;
    if((i+seed)%11===0)b.presetRadiusUnits=rand()*4;
    bodies.push(b);
  }
  if(seed%2===0&&bodies.length>2){bodies[0].x=0;bodies[0].y=0;bodies[0].z=0;bodies[1].x=0;bodies[1].y=0;bodies[1].z=0;}
  if(seed%5===0&&bodies.length>3){bodies[2].m=1e9;bodies[3].x=bodies[2].x;bodies[3].y=bodies[2].y;bodies[3].z=bodies[2].z;}
  const scale=seed%3===0?0.25:1.2;
  const expected=referenceResolve({bodies:clone(bodies),massRadiusScale:scale});
  const actual=GravityCollisionModels.mergeOverlap.resolve({bodies:clone(bodies),massRadiusScale:scale});
  assert.deepStrictEqual(actual,expected,"Collision merge result differs for deterministic case "+seed);
}
assert.throws(()=>GravityCollisionModels.mergeOverlap.resolve({bodies:[],massRadiusScale:-1}),/non-negative/);

/* Exact coincidence must merge even when a preset uses zero collision-radius scale. */
{
  const a={id:4001,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0};
  const b={id:4002,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0};
  const result=GravityCollisionModels.mergeOverlap.resolve({bodies:[a,b],massRadiusScale:0});
  assert.equal(result.bodies.length,1,"Exactly coincident point bodies must not reach an unsoftened force evaluation.");
}

/* Two bodies whose paths cross during a substep collide even if their endpoints are separated. */
{
  const a={id:4101,m:1,x:10,y:0,z:0,vx:20,vy:0,vz:0};
  const b={id:4102,m:1,x:-10,y:0,z:0,vx:-20,vy:0,vz:0};
  const result=GravityCollisionModels.mergeOverlap.resolve({
    bodies:[a,b],massRadiusScale:1.2,
    previousPositions:[{id:4101,x:-10,y:0,z:0},{id:4102,x:10,y:0,z:0}]
  });
  assert.equal(result.bodies.length,1,"A swept path intersection inside the physical radii must merge.");
  assert.equal(result.merges.length,1);
}

/* A close pass that stays outside the sum of physical radii is not an artificial collision. */
{
  const a={id:4201,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0};
  const b={id:4202,m:1,x:2.5,y:0,z:0,vx:0,vy:0,vz:0};
  const result=GravityCollisionModels.mergeOverlap.resolve({
    bodies:[a,b],massRadiusScale:1.2,
    previousPositions:[{id:4201,x:0,y:0,z:0},{id:4202,x:2.5,y:0,z:0}]
  });
  assert.equal(result.bodies.length,2,"A near but non-overlapping pair must remain separate.");
}

/* The main-thread engine relies on these references being returned on every
   collision check, including checks where no bodies overlap. */
{
  const a={id:1001,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0};
  const b={id:1002,m:1,x:1000,y:0,z:0,vx:0,vy:0,vz:0};
  const unchanged=GravityCollisionModels.mergeOverlap.resolve({
    bodies:[a,b],selected:a,followed:b,massRadiusScale:1
  });
  assert.strictEqual(unchanged.selected,a,"A no-collision check must preserve the selected body.");
  assert.strictEqual(unchanged.followed,b,"A no-collision check must preserve the followed body.");
}
{
  const survivor={id:2001,m:2,x:0,y:0,z:0,vx:0,vy:0,vz:0};
  const removed={id:2002,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0};
  const merged=GravityCollisionModels.mergeOverlap.resolve({
    bodies:[survivor,removed],selected:removed,followed:removed,massRadiusScale:1
  });
  assert.strictEqual(merged.bodies.length,1,"Overlapping bodies must still merge.");
  assert.strictEqual(merged.selected,survivor,"Selection must follow a removed body to its survivor.");
  assert.strictEqual(merged.followed,survivor,"Camera follow must follow a removed body to its survivor.");
}

console.log("Collision broad-phase equivalence: 250 deterministic cases passed.");
