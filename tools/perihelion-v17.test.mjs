import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPolesAndWires, wireBreak} from '../docs/effects/perihelion/scene/scene.js';

function capture(){
  let mesh;
  const noop=()=>{};
  const gl={createVertexArray:noop,bindVertexArray:noop,createBuffer:noop,bindBuffer:noop,
    bufferData:noop,enableVertexAttribArray:noop,vertexAttribPointer:noop,
    bufferSubData(target,offset,values){mesh=values.slice()}};
  const {poles,updateWires}=buildPolesAndWires(gl);
  const breaks=poles.slice(1).flatMap((b,i)=>[0,1,2].map(j=>wireBreak(poles[i],b,i,j)));
  return {breaks,at(t,eye=[0,3,-4]){
    const {vertCount}=updateWires(t,eye);
    assert.equal(vertCount,mesh.length/12);
    assert(mesh.every(Number.isFinite));
    return mesh;
  }};
}
test('wire ribbons have a continuous silhouette until the blast severs each span',()=>{
  const {at,breaks}=capture();
  for(const time of [12.6,Math.min(...breaks)-.05,breaks[6]+.075,Math.max(...breaks)+.33]){
    const data=at(time);
    const pos=n=>data.slice(12*n,12*n+3);
    const count=data.length/(12*6*breaks.length);
    assert(Number.isInteger(count) && count>2);
    for(let n=0;n<data.length/12;n++) assert.equal(data[12*n+8],19);
    for(let span=0;span<breaks.length;span++){
      for(let j=1;j<count;j++){
        const k=(span*count+j)*6;
        if(j===count/2 && time>breaks[span]){
          assert.notDeepEqual(pos(k),pos(k-1));
          continue;
        }
        assert.deepEqual(pos(k),pos(k-1));
        assert.deepEqual(pos(k+1),pos(k-2));
      }
    }
  }
});
test('scrubbing through a broken line reconstructs the intact mesh exactly',()=>{
  const {at,breaks}=capture();
  const t=Math.min(...breaks)-.3,frame=at(t);
  assert.notDeepEqual(frame,at(t,[10,1,0]));
  assert.notDeepEqual(frame,at(Math.max(...breaks)+1));
  assert.deepEqual(at(t),frame);
});
