import test from 'node:test';
import assert from 'node:assert/strict';
import {refineCorridor,snowSurface} from '../docs/effects/perihelion/scene/crust.js';
import {shutter} from '../docs/effects/perihelion/tools/shutter.js';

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
test('v16 shutter budget follows the motion in each shot',()=>{
  for(const [t,n] of [[.5,18],[10,4],[14,10],[14.5,18],[25.5,18],[38,8],[80.5,6]]){
    assert.equal(shutter(t,60,t+1,'preview').length,n);
  }
});
