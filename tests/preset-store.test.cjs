// Run: node tests/preset-store.test.cjs
const fs=require('fs'),path=require('path'),assert=require('assert');
global.window=global;const mem={};global.localStorage={getItem:k=>mem[k]??null,setItem:(k,v)=>mem[k]=String(v)};
const load=f=>(0,eval)(fs.readFileSync(path.join(__dirname,'..',f),'utf8'));
['physics/newtonian.js','physics/eih-1pn.js','integrators/runge-kutta-4.js','presets/registry.js','presets/binary-star.js'].forEach(load);
GravitySimulatorPresets["Solar System zonal test base"]={
 id:"solar-system",name:"Solar System zonal test base",
 settings:{physics:{model:"newtonian",zonalHarmonics:true,zonalHarmonicsAvailable:true},integration:{method:"leapfrogKDK",timeStep:0.01,substeps:1},collision:{model:"mergeOverlap",massRadiusScale:1.2}},
 createBodies:function(){return []}
};
load("presets/user-store.js");
const S=GravityUserPresets,body=x=>({name:'A',m:1,x,y:0,z:0,vx:0,vy:0,vz:0});
const snap=x=>({baseId:'binary-star',bodies:[body(x)]}),names=t=>Object.keys(JSON.parse(t).presets).sort();
const file=o=>JSON.stringify({format:'gravity-simulator-user-presets',version:1,presets:o});
const onlyFile=file({Theirs:snap(1),Shared:snap(1)});
let events=[];S.onChange((n,r)=>events.push(n+(r?'-':'+')));
S.save('Shared',Object.assign(snap(2),{physicsModel:'eih1pn'}));S.save('Mine',snap(3));
assert.strictEqual(JSON.parse(S.exportFile()).presets.Shared.physicsModel,'eih1pn');
assert.strictEqual(GravitySimulatorPresets.Shared.settings.physics.model,'eih1pn');
const out=S.fileText(onlyFile,['Mine']);
assert.deepStrictEqual(names(out),['Mine','Shared','Theirs']);assert.strictEqual(JSON.parse(out).presets.Shared.bodies[0].x,1);
assert.deepStrictEqual(names(S.fileText(onlyFile,[],'Shared')),['Mine','Theirs']);
assert.throws(()=>S.fileText('not json',['Mine']));
assert.deepStrictEqual(S.conflicts(onlyFile),['Shared']);
S.importFile(onlyFile,true);assert.deepStrictEqual(S.names().sort(),['Mine','Shared','Theirs']);
assert.strictEqual(JSON.parse(S.exportFile()).presets.Shared.bodies[0].x,2);
assert.strictEqual(GravitySimulatorPresets.Shared.settings.physics.model,'eih1pn');
S.importFile(onlyFile);assert.strictEqual(JSON.parse(S.exportFile()).presets.Shared.bodies[0].x,1);assert.ok(S.names().includes('Mine'));
assert.strictEqual(GravitySimulatorPresets.Shared.settings.physics.model,'newtonian','legacy version-1 records without physicsModel must inherit the base preset model');
assert.throws(()=>S.importFile(file({Bad:Object.assign(snap(1),{physicsModel:'missing-model'})})),/unavailable physics model/);
S.remove('Mine');assert.deepStrictEqual(events,['Shared+','Mine+','Mine-']);

// A Solar System-based user preset must retain the optional zonal-gravity selection.
S.save('Solar zonal enabled',{baseId:'solar-system',physicsModel:'newtonian',zonalHarmonics:true,bodies:[body(5)]});
assert.strictEqual(GravitySimulatorPresets['Solar zonal enabled'].settings.physics.zonalHarmonics,true);
S.save('Solar zonal disabled',{baseId:'solar-system',physicsModel:'newtonian',zonalHarmonics:false,bodies:[body(6)]});
assert.strictEqual(GravitySimulatorPresets['Solar zonal disabled'].settings.physics.zonalHarmonics,false);
S.importFile(file({'Solar legacy':{baseId:'solar-system',bodies:[body(7)]}}),true);
assert.strictEqual(GravitySimulatorPresets['Solar legacy'].settings.physics.zonalHarmonics,true,
  'legacy user presets inherit the Solar System base preset zonal-gravity default');
assert.throws(()=>S.importFile(file({'Bad zonal':{baseId:'solar-system',zonalHarmonics:'yes',bodies:[body(1)]}}),true),
  /invalid planetary zonal-gravity setting/);
mem['gravitySimulator.userPresets.v1']='{broken';S.save('New',snap(4));
assert.strictEqual(mem['gravitySimulator.userPresets.v1.damaged'],'{broken');
console.log('preset store: all checks passed');
