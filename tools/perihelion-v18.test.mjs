import test from 'node:test';
import assert from 'node:assert/strict';
import {shutter} from '../docs/effects/perihelion/tools/shutter.js';

for(const [fps,angle,seconds] of [[24,180,1/48],[60,180,1/120],[60,270,1/80]]){
  test('Native shutter '+fps+' fps, '+angle+' degrees',()=>{
    for(const start of [0,13,25])for(let n=0;n<fps*2;n++){
      const t=start+n/fps;
      const s=shutter(t,fps,100,'ultra',angle);
      assert(s.length>=8);
      for(const [j,value] of s.entries()){
        assert(Math.abs(value-(t+seconds*(j+.5)/s.length))<1e-10);
        assert(value>=t && value<t+1/fps);
      }
      if(angle===180)assert.deepEqual(s,shutter(t,fps,100,'ultra'));
    }
    const cut=17.4;
    assert(shutter(cut-.001,fps,cut,'ultra',angle).every(t=>t<cut && t>cut-.001));
  });
}
test("Invalid exposure never renders",()=>{
  for (const a of [null,0,-1,Infinity,NaN,361])assert.throws(()=>shutter(0,60,1,'ultra',a),RangeError);
});
