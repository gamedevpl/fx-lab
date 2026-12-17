import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { clips, createWinterAudio, fired, impactLayers, position } from "../docs/effects/winter/audio.js";
import { Battle } from "../docs/effects/winter/battle.js";
import { field, terrain } from "../docs/effects/winter/geometry.js";
import { cameraFrame } from "../docs/effects/winter/index.js";

const camera={yaw:0,pitch:.7,lookY:1,dist:12};
const view=cameraFrame(camera,1200,700);

test("each Winter Front sample matches its recorded source",()=>{
  const base=new URL("../docs/audio-pack-eleven/winter/",import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL("manifest.json",base)));
  assert.deepEqual(Object.keys(manifest).sort(),clips.map(key=>key+".mp3").sort());
  for(const [name,entry] of Object.entries(manifest)){
    const bytes=readFileSync(new URL(name,base));
    assert.equal(bytes.length,entry.bytes,name);
    assert.equal(createHash("sha256").update(bytes).digest("hex"),entry.sha256,name);
    assert.equal(entry.loop,["diesel.mp3","wind.mp3","fire.mp3"].includes(name));
  }
});

test("orbit reverses the stereo image and zooming out attenuates the field",()=>{
  const p=[6,0,0], close=position(view,p);
  const reverse=cameraFrame({...camera,yaw:Math.PI},1200,700);
  const far=cameraFrame({...camera,dist:32},1200,700);
  assert.ok(close.pan>0 && position(reverse,p).pan<0);
  assert.ok(position(far,p).gain<close.gain);
  assert.ok(position(view,[100,0,0]).pan<=1);
});

test("each visible four-shot burst has four reports across different frame rates",()=>{
  for(const fps of [20,30,60,120]){
    for(const [shooter,begin] of [[undefined,2.8],[0,2.86],[1,1.26]]){
      const reports=[];
      for(let i=1;i<=4*fps;i++){
        const t=i/fps;
        if(t>1 && fired(t,1/fps,shooter)) reports.push(t);
        assert.equal(fired(t,0,shooter),false);
      }
      assert.equal(reports.length,4);
      reports.forEach((time,i)=>{
        const flash=begin+i*(shooter===undefined ? .205 : .176);
        assert.ok(Math.abs(time-flash)<1/fps+1e-8);
      });
    }
  }
});

test("the first hull hit, subsequent hits, snow and split timber have distinct layers",()=>{
  const battle=new Battle(terrain(),field().props);
  battle.reset(8.45,false);
  const names=()=>impactLayers(battle.lastImpact).map(layer=>layer[0]);
  battle.hitVehicle();
  assert.deepEqual(names(),["hull","shell","metal"]);
  battle.hitVehicle();
  assert.ok(names().includes("metal") && !names().includes("hull"));
  const landed=[];
  battle.advance(2,(piece,speed)=>landed.push({piece,speed}));
  assert.ok(landed.some(({piece,speed})=>piece.grade===2 && speed>4));
  battle.fire(null,[0,0,6]);
  assert.ok(names().includes("snow"));
  const tree=battle.props.find(prop=>prop.type==="fir" && !battle.broken.has(prop.id));
  const point=tree.box.lower.map((v,i)=>(v+tree.box.upper[i])*.5);
  battle.fire(tree,point);
  assert.ok(names().includes("timber"));
  const log=battle.pieces.find(piece=>piece.data===tree.data);
  battle.fire({type:"fir",piece:log},log.center);
  const shard=battle.pieces.find(piece=>piece.material==="fir");
  battle.fire({type:shard.type,piece:shard},shard.center);
  assert.ok(names().includes("timber"));
});

test("seeking to the wreck skips past hits and pause, mute and scene exit retire every voice",async t=>{
  const doc=new EventTarget();
  globalThis.document=doc;
  t.after(()=>delete globalThis.document);
  t.mock.method(globalThis,"fetch",async()=>new Response(new Uint8Array([0])));
  let sources=0;
  const param=()=>({setTargetAtTime(){}});
  const node=()=>({gain:param(),pan:param(),playbackRate:param(),connect(dest){return dest;},
    start(){sources++;},stop(){sources--;}});
  const context={currentTime:1,createBufferSource:node,createGain:node,createStereoPanner:node,decodeAudioData:async()=>({})};
  const prefs={unlocked:true,soundEnabled:true,paused:false};
  let notify;
  const audio=createWinterAudio({
    getState:()=>prefs,getContext:()=>context,getLessonBus:()=>({}),
    subscribe(fn){notify=fn;return ()=>{notify=null;};},
  });
  const scene=new Battle(terrain(),field().props);
  scene.reset(17.3);
  const frame=()=>audio.frame(view,scene.time,scene.state(),[],[],7,true);
  audio.setVisible(true);
  await new Promise(resolve=>setImmediate(resolve));
  frame();
  frame();
  assert.deepEqual(audio.debug().played,{wind:1,fire:1});
  assert.equal(sources,2);
  prefs.paused=true;notify();frame();
  assert.equal(sources,0);
  prefs.paused=false;notify();frame();
  assert.equal(sources,2);
  audio.impact(scene.lastImpact);
  assert.ok(sources>2);
  prefs.soundEnabled=false;notify();
  assert.equal(sources,0);
  prefs.soundEnabled=true;notify();frame();
  doc.hidden=true;doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(sources,0);
  doc.hidden=false;doc.dispatchEvent(new Event("visibilitychange"));frame();
  assert.equal(sources,2);
  audio.setVisible(false);
  assert.equal(sources,0);
  assert.equal(notify,null);
});
