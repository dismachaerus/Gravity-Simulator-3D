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

/* Exact-coordinate placement merging is separate from the existing overlap resolver. */
function placementResolve(bodies,placedBody,selected,followed,scale=1.2){
  return GravityCollisionModels.mergeOverlap.resolveCoincidentPlacement({
    bodies,triggerBody:placedBody,selected,followed,massRadiusScale:scale
  });
}
{
  const survivor={id:3001,m:2,x:4,y:5,z:6,vx:3,vy:0,vz:0,solidRadius:2,visualRadius:4,presetRadiusUnits:2};
  const placed={id:3002,m:1,x:4,y:5,z:6,vx:0,vy:0,vz:0,solidRadius:1,visualRadius:2,presetRadiusUnits:1};
  const unrelatedA={id:3003,m:1,x:100,y:0,z:0,vx:0,vy:0,vz:0};
  const unrelatedB={id:3004,m:1,x:100,y:0,z:0,vx:0,vy:0,vz:0};
  const merelyOverlapping={id:3005,m:1,x:4.1,y:5,z:6,vx:0,vy:0,vz:0,solidRadius:100};
  const result=placementResolve([survivor,placed,unrelatedA,unrelatedB,merelyOverlapping],placed,placed,placed);
  assert.strictEqual(result.changed,true);
  assert.strictEqual(result.bodies.length,4,"Only the newly placed body's exact-coordinate pair should merge.");
  assert.strictEqual(result.bodies.includes(placed),false);
  assert.strictEqual(result.bodies.includes(unrelatedA),true);
  assert.strictEqual(result.bodies.includes(unrelatedB),true,"Unrelated coincident bodies must remain untouched.");
  assert.strictEqual(result.bodies.includes(merelyOverlapping),true,"Contact-radius overlap without exact coincidence must not merge.");
  assert.strictEqual(result.selected,survivor);
  assert.strictEqual(result.followed,survivor);
  assert.strictEqual(survivor.m,3);
  assert.deepStrictEqual([survivor.x,survivor.y,survivor.z],[4,5,6],"The exact placement coordinate must remain unchanged.");
  assert.strictEqual(survivor.vx,2,"Momentum must be conserved using the existing merge rule.");
  assert.ok(Math.abs(survivor.solidRadius-Math.cbrt(9))<1e-14);
  assert.ok(Math.abs(survivor.visualRadius-Math.cbrt(72))<1e-14);
  assert.ok(Math.abs(survivor.presetRadiusUnits-Math.cbrt(9))<1e-14);
  assert.deepStrictEqual(result.merges,[{removedId:3002,survivorId:3001}]);
}
{
  const placed={id:3010,m:1,x:0,y:0,z:0,vx:0,vy:0,vz:0,visualRadius:2};
  const contactOnly={id:3011,m:1,x:0.01,y:0,z:0,vx:0,vy:0,vz:0,visualRadius:2};
  const result=placementResolve([placed,contactOnly],placed,placed,null);
  assert.strictEqual(result.changed,false,"A near contact-radius overlap must not merge when coordinates differ.");
  assert.strictEqual(result.bodies.length,2);
}
{
  const placed={id:3020,m:1,x:10,y:20,z:30,vx:1,vy:0,vz:0};
  const smaller={id:3021,m:2,x:10,y:20,z:30,vx:0,vy:0,vz:0};
  const larger={id:3022,m:4,x:10,y:20,z:30,vx:0,vy:0,vz:0};
  const result=placementResolve([placed,smaller,larger],placed,placed,placed);
  assert.strictEqual(result.changed,true);
  assert.strictEqual(result.bodies.length,1,"All bodies exactly coincident with the placed body should join it.");
  assert.strictEqual(result.bodies[0],larger,"The most massive body must survive, as in ordinary merging.");
  assert.strictEqual(larger.m,7);
  assert.strictEqual(result.selected,larger);
  assert.strictEqual(result.followed,larger);
  assert.strictEqual(larger.vx,1/7);
  assert.deepStrictEqual(result.merges,[{removedId:3020,survivorId:3021},{removedId:3021,survivorId:3022}]);
}
{
  const body={id:3030,m:1,x:0,y:0,z:0};
  const result=placementResolve([body],body,body,null);
  assert.strictEqual(result.changed,false,"A placed body with no exact-coordinate partner must remain unchanged.");
  assert.strictEqual(result.selected,body);
}
console.log("Exact-coordinate placement merge tests passed; the original overlap resolver remains unchanged.");
