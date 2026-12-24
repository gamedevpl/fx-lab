import test from 'node:test';
import assert from 'node:assert/strict';
import {filmSampling,pixelOffset} from '../docs/effects/perihelion/src/quality.js';
import {shutter} from '../docs/effects/perihelion/tools/shutter.js';
import {refineBodies} from '../docs/effects/perihelion/scene/fracture.js';
import {cuts,cutAt,frameCount,filmTime} from '../docs/effects/perihelion/src/edit.js';
import {buildRuins} from '../docs/effects/perihelion/src/farm.js';

test("offline settings are explicit and cannot alter live grids",()=>{
  const base=filmSampling(), p=filmSampling("preview"), high=filmSampling("ultra");
  assert.deepEqual(p.cells,[192,224,192]);
  assert.deepEqual([p.shadow,p.fog,p.steps],[4096,.75,384]);
  assert.ok(base.steps<p.steps && high.steps>p.steps);
  assert.throws(()=>filmSampling("typo"));
  for (const spec of [base,p,high]) {
    assert.ok(spec.cells.every(x=>x%16===0));
    assert.ok(spec.cells.reduce((x,y)=>x*y)*4<=128*1024*1024);
    spec.cells[0]=0;
  }
  assert.equal(filmSampling().cells[0],128);
});

test("lattice is centred and bounded for each shutter size",()=>{
  for(const n of [1,2,4,5,6,8,10,12,16,18,32]){
    const taps=Array.from({length:n},(_,i)=>pixelOffset(i,n));
    assert.equal(new Set(taps.map(t=>t.join())).size,n);
    assert(taps.every(([x,y])=>Math.hypot(x,y)<.58));
    for (const axis of [0,1]) assert(Math.abs(taps.reduce((s,p)=>s+p[axis],0))<1e-8);
  }
});

test("all scene exposures remain in their cut and advance on the 60 Hz clock",()=>{
  assert.equal(frameCount+360,5610);
  let pictures=0;
  for(let i=-360;i<frameCount-324;i++){
    const t=i/60, cut=cuts[cutAt(t)];
    const times=shutter(t,60,cut.start+cut.length,"preview");
    assert([4,6,8,10,18].includes(times.length));
    assert(times[0]>t && times.at(-1)<t+1/120);
    assert(times.every((a,k)=>cutAt(a)===cutAt(t) && filmTime(a)>=filmTime(t) && (!k || times[k-1]<a)));
    pictures++;
  }
  assert.equal(pictures,5286);
});
test("case faces split in two orientations and the fasteners stay with the chassis",()=>{
  const box=new Float32Array(24*12);
  box.set([.366,.247,.305,0,1,0,0,1,4,216,.63,0]);
  const loose=[];
  const [v,idx]=refineBodies(box,loose);
  assert.equal(loose.length,15);
  assert.equal(loose.filter(b=>b.angle===Math.PI/2).length,4);
  assert(loose.every(b=>b.part===216 && b.length>.5 && b.caseBoard));
  assert(v.every(Number.isFinite));
  assert(idx.every(i=>i<v.length/12));
  assert.equal(v.filter((x,i)=>i%12===10 && x<0).length,loose.length*24);
});

test("spalled masonry has valid triangles, face normals and stable rubble",()=>{
  const {mesh}=buildRuins();
  assert(mesh.v.every(Number.isFinite));
  assert(mesh.i.every(i=>i>=0 && i*12<mesh.v.length));
  let count=0;
  for(let i=0;i<mesh.v.length;i+=12) if(mesh.v[i+8]===21){
    count++;
    assert(Math.abs(Math.hypot(...mesh.v.slice(i+3,i+6))-1)<1e-5);
  }
  assert(count>240*60);
  assert.equal(mesh.p.length*3,mesh.v.length);
});
