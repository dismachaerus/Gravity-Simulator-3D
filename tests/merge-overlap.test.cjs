"use strict";
const assert=require("node:assert/strict");
global.window=global;
require("../physics/merge-overlap.js");

function body(id,m,x,y,z,vx=0) {
  return {id,m,x,y,z,vx,vy:0,vz:0,solidRadius:null,visualRadius:null};
}
function resolve(bodies,selected,followed,triggerBody,scale=1.2) {
  return GravityCollisionModels.mergeOverlap.resolve({
    bodies,selected,followed,triggerBody,massRadiusScale:scale
  });
}
{
  const a=body(1,1,0,0,0),b=body(2,1,0.1,0,0);
  a.solidRadius=10;b.solidRadius=10;
  const result=resolve([a,b],a,b,b);
  assert.strictEqual(result.changed,false);
  assert.strictEqual(result.bodies.length,2);
  assert.strictEqual(result.selected,a);
  assert.strictEqual(result.followed,b);
  assert.deepStrictEqual(result.merges,[]);
}
{
  const a=body(3,1,0,0,0),b=body(4,1,0,0,Number.EPSILON);
  a.solidRadius=100;b.solidRadius=100;
  const result=resolve([a,b],a,b,b);
  assert.strictEqual(result.changed,false);
  assert.strictEqual(result.bodies.length,2);
}
{
  const survivor=body(10,2,4,5,6,3),placed=body(11,1,4,5,6,0);
  survivor.solidRadius=2;placed.solidRadius=1;
  survivor.visualRadius=4;placed.visualRadius=2;
  const result=resolve([survivor,placed],placed,placed,placed);
  assert.strictEqual(result.changed,true);
  assert.strictEqual(result.bodies.length,1);
  assert.strictEqual(result.bodies[0],survivor);
  assert.strictEqual(survivor.m,3);
  assert.deepStrictEqual([survivor.x,survivor.y,survivor.z],[4,5,6]);
  assert.strictEqual(survivor.vx,2);
  assert.strictEqual(result.selected,survivor);
  assert.strictEqual(result.followed,survivor);
  assert.deepStrictEqual(result.merges,[{removedId:11,survivorId:10}]);
  assert.ok(Math.abs(survivor.solidRadius-Math.cbrt(9))<1e-14);
  assert.ok(Math.abs(survivor.visualRadius-Math.cbrt(72))<1e-14);
}
{
  const a=body(20,1,-2,7,9,0),b=body(21,2,-2,7,9,3),c=body(22,3,-2,7,9,6);
  const result=resolve([a,b,c],c,null,c);
  assert.strictEqual(result.changed,true);
  assert.strictEqual(result.bodies.length,1);
  assert.strictEqual(result.bodies[0],c);
  assert.strictEqual(c.m,6);
  assert.strictEqual(c.vx,4);
  assert.strictEqual(result.selected,c);
  assert.deepStrictEqual(result.merges,[{removedId:20,survivorId:22},{removedId:21,survivorId:22}]);
}
{
  const trigger=body(30,1,10,0,0),a=body(31,1,0,0,0),b=body(32,1,0,0,0);
  const result=resolve([trigger,a,b],trigger,null,trigger);
  assert.strictEqual(result.changed,false);
  assert.strictEqual(result.bodies.length,3);
}
assert.throws(()=>GravityCollisionModels.mergeOverlap.resolve({bodies:[],massRadiusScale:-1}),/non-negative/);
console.log("Exact-coordinate placement merge tests passed; overlaps and natural coincident pairs never merge.");
