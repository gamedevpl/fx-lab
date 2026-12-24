import test from 'node:test';
import assert from 'node:assert/strict';
import { forestFootprints } from '../docs/effects/perihelion/scene/scene.js';
import { buildValleyForest } from '../docs/effects/perihelion/scene/scene.js';
import { spraySeeds } from '../docs/effects/perihelion/scene/drift.js';
import { roadCenterX } from '../docs/effects/perihelion/scene/terrain.js';
import {refineBodies} from '../docs/effects/perihelion/scene/fracture.js';
import {buildRuins} from '../docs/effects/perihelion/src/farm.js';
import {refineCorridor,snowSurface} from '../docs/effects/perihelion/scene/crust.js';

test('shadow of a spruce south of the old map boundary points away from the valley',()=>{
  const map=forestFootprints([18,78,411,15,0,1,.03,.95]);
  const at=(x,z,c)=>map[((z+864)*1536+x+768)*4+c];
  assert.ok(at(18,411,0)>125);
  assert.ok(at(18,434,2)>60);
  assert.equal(at(18,392,2),0);
  assert.equal(at(28,434,2),0);
});

test('exposed foreground stems sustain lasting damage in the ridge view',()=>{
  const gl=new Proxy({}, {get:()=>()=>0});
  const {instances:trees}=buildValleyForest(gl);
  let broken=0,all=0;
  for(let i=0;i<trees.length;i+=8){
    if(trees[i+2]<165||Math.abs(trees[i]-55)>390)continue;
    all++;
    if(trees[i+7]>=.91)broken++;
  }
  assert.ok(all>1000&&broken/all>.90);
});

test('road snow leaves the banks in a mostly horizontal direction',()=>{
  const data=spraySeeds();
  for(let i=0;i<data.length;i+=8){
    if((i/8)%4<2)continue;
    const margin=Math.abs(data[i]-roadCenterX(data[i+2]));
    assert.ok(margin>=3 && data[i+6]>3*data[i+5]);
  }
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

function sample(){
  const xs=[-8,-5,-1,3,7,9,10],zs=[7,6,0,-12,-30,-44,-61,-70];
  const v=[],i=[],w=xs.length;
  for(const z of zs)for(const x of xs)v.push(x,x*.25+z*.5,z,0,1,0,0,0,0,0,1,0);
  for(let y=0;y<zs.length-1;y++) for(let x=0;x<w-1;x++){
    const a=y*w+x;
    i.push(a,a+1,a+w,a+1,a+w+1,a+w);
  }
  return [{xs,zs},new Float32Array(v),new Uint32Array(i)];
}
for(const level of [0,1,2]) test('road joins the terrain without cracks, scale '+level,()=>{
  const [grid,v,idx]=sample();
  const {vertices:r,indices}=refineCorridor(grid,v,idx,level);
  if(!level){assert.equal(r,v);assert.equal(indices,idx)}
  else assert(r.length>v.length);
  const links=new Map();
  let sum=0;
  for(let p=0;p<indices.length;p+=3){
    const [a,b,c]=Array.from(indices.subarray(p,p+3),x=>12*x);
    const area=(r[b+2]-r[a+2])*(r[c]-r[a])-(r[b]-r[a])*(r[c+2]-r[a+2]);
    assert(area>0);
    sum+=area/2;
    for(const [x,y] of [[a,b],[b,c],[c,a]]){
      assert(Math.abs(r[x+1]-r[x]*.25-r[x+2]*.5)<.00001);
      const key=[Math.min(x,y),Math.max(x,y)].join(',');
      const entry=links.get(key)??{x,y,n:0};
      if(entry.n)assert.equal(entry.y,x);
      entry.n++;
      links.set(key,entry);
    }
  }
  for(const {x,y,n} of links.values()){
    const boundary=(r[x]===r[y]&&[-8,10].includes(r[x])) ||
      (r[x+2]===r[y+2]&&[7,-70].includes(r[x+2]));
    assert.equal(n,boundary?1:2);
  }
  assert(Math.abs(sum-18*77)<.0001);
});
test('ice grain repeats exactly and stores slope, pores and relief',()=>{
  const a=snowSurface(); assert.equal(a.length,512*512*4);
  assert.deepEqual(a,snowSurface());
  for(let i=0;i<4;i++){
    let distinct=new Set(),total=0;
    for(let k=i;k<a.length;k+=4){distinct.add(a[k]);total+=a[k]}
    assert(distinct.size>96);
    if(i<2)assert(Math.abs(total/(512*512)-128)<1);
  }
});
