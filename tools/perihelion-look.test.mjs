import test from 'node:test';
import assert from 'node:assert/strict';
import { printSettings } from '../docs/effects/perihelion/tools/print.js';
import { plates } from '../docs/effects/perihelion/tools/nb3-stats.js';
import { forestFootprints } from '../docs/effects/perihelion/scene/scene.js';
test('all ten NB3 reference shots have measurements',()=>{
  assert.equal(plates.length,10);
  for(const [i,p] of plates.entries()){
    assert.equal(p.id.slice(0,2), String(i+1).padStart(2,'0'));
    for (const data of [p.base,p.goal]){
      assert.ok(data.q.every((v,k)=>Number.isFinite(v)&&v>0&&v<255&&(!k||v>data.q[k-1])));
      assert.ok(data.detail[1]>data.detail[0]);
    }
  }
});
test('tone curves remain monotone across the entire picture and match both end stops',()=>{
  for(let i=-144;i<1971;i++){
    const t=i/24, {lut,cast,detail}=printSettings(t);
    assert.ok(lut[0]===0&&Math.abs(lut[255]-1)<1e-6);
    assert.ok(cast.every(Number.isFinite)&&Number.isFinite(detail));
    assert.ok(lut.every((v,k)=>k===0||v>=lut[k-1]),'bad curve '+t);
  }
});
test('shadow of a spruce south of the old map boundary points away from the valley',()=>{
  const map=forestFootprints([18,78,411,15,0,1,.03,.95]);
  const at=(x,z,c)=>map[((z+864)*1536+x+768)*4+c];
  assert.ok(at(18,411,0)>125);
  assert.ok(at(18,434,2)>60);
  assert.equal(at(18,392,2),0);
  assert.equal(at(28,434,2),0);
});

import { filmPose } from '../docs/effects/perihelion/src/film.js';
import { shutter } from '../docs/effects/perihelion/tools/shutter.js';

test('opening holds the pass, follows the road and centres the approaching light',()=>{
  let last;
  for(let f=0;f<144;f++){
    const pose=filmPose(800+f/24);
    const {position:[x,y,z],pitch,yaw,fov,shot}=pose;
    assert.equal(shot,f<54?6:f<96?3:2);
    assert.ok(!pose.lit && pose.tau===0);
    if(last && last.shot===shot) {
      assert.ok(y<last.position[1] && z<last.position[2] && fov<last.fov);
    }
    const lampElevation=Math.atan2(27-y,Math.hypot(x-1,z+12));
    const height=.5+Math.tan(pitch-lampElevation)/(2*Math.tan(fov*Math.PI/360));
    assert.ok(Math.abs(yaw-Math.atan2(x-1,z+12))<.055);
    if(f>=54) assert.ok(height>.47 && height<.76, String(height));
    if(f===143) assert.ok(Math.abs(height-.5)<.055);
    last=pose;
  }
});

test('motion samples stay inside every opening shot and the end of the picture',()=>{
  for(const end of [-3.75,-2,0,87.5]){
    const t=end-1/24;
    const taps=shutter(t,24,end);
    assert.ok(taps.every((x,j)=>x>=t&&x<end&&(!j||x>taps[j-1])));
  }
  assert.equal(shutter(0,24,87.5).length,12);
  for(const t of [37.6,50.6]) assert.ok(shutter(t,24,87.5).length>=6);
});

test('print restores night locally without affecting the window or the title',()=>{
  assert.equal(printSettings(-5).dusk, .34);
  assert.equal(printSettings(0).dusk, 0);
  assert.equal(printSettings(58.49).ash, 0);
  for(const t of [58.5,65,71.09]) assert.equal(printSettings(t).ash,.17);
  for(const t of [71.1,81,84]) assert.equal(printSettings(t).ash,0);
});



import { buildValleyForest } from '../docs/effects/perihelion/scene/scene.js';
import { spraySeeds } from '../docs/effects/perihelion/scene/drift.js';
import { roadCenterX } from '../docs/effects/perihelion/scene/terrain.js';
import { cuts, cutAt, pictureLength } from '../docs/effects/perihelion/src/edit.js';

test('60 fps approach and every shot have graded shutter samples within one exposure',()=>{
  let endOfLast=-Infinity;
  for(let f=-360;f<Math.round(60*pictureLength);f++) {
    const t=f/60, shot=cuts[cutAt(t)];
    const end=t<0?(t< -3.75?-3.75:t< -2?-2:0):shot.start+shot.length;
    const subframes=shutter(t,60,end);
    assert.ok(subframes.length>=2);
    assert.ok(subframes.every(s=>s>t && s<end && s<t+1/120 && cutAt(s)===cutAt(t)));
    assert.ok(subframes[0]>endOfLast);
    endOfLast=subframes.at(-1);
  }
  assert.equal(60*(pictureLength+6+5.4),5610);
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
