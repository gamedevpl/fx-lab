import { clamp, smoothstep } from "../../src/gl-utils.js";
import { APC } from "./geometry.js";
import { firingCycle, strikes } from "./effects.js";
import { HIT } from "./sequence.js";

export const clips=["shell","hull","metal","timber","snow","diesel","wind","fire","ramp","boot","cannon","rifle","incoming"];
const metal=new Set(["vehicle","turret","armour","frame","wheel","suspension","metal","rifle","barrier","wire"]);
const wood=new Set(["tree","fir","floor","wall","crate","shelter","brush"]);

// Orthographic camera. Wider shots pull the listener back with the lens.
export function position(view,point) {
  if(!view || !point) return {pan:0,gain:1};
  const {basis,center,half}=view;
  const dx=point[0]-center[0], dz=point[2]-center[2];
  const pan=clamp((basis[0]*dx+basis[2]*dz)/half[0],-1,1)*.86;
  const gain=Math.min(1.15,10/Math.hypot(5,half[1],dx,dz));
  return {pan,gain};
}

export function impactLayers({material,destroyed,size,serial}) {
  const pitch=.88+.045*(serial*3%5);
  if(destroyed) return [["hull",.86,1],["shell",.33,.84],["metal",.24,.7]];
  if(metal.has(material)) return [[serial%2?"shell":"cannon",.3*size,pitch],["metal",.37,pitch*.92]];
  if(wood.has(material)) return [["cannon",.23*size,pitch],["timber",.52,pitch]];
  const blast=serial%3===0?"hull":serial%3===1?"shell":"cannon";
  return [[blast,(blast==="hull" ? .55 : .31)*size,pitch],["snow",.21,pitch]];
}

// Crossing a flash between frames counts once, even in a split view.
export function fired(time,dt,lookout) {
  const {phase,spacing}=firingCycle(time,lookout);
  return phase<4*spacing && phase%spacing<dt;
}

export function createWinterAudio(host) {
  let ctx,view,previous,unsubscribe,enabled=false,epoch=0;
  let lastBoot=-Infinity,lastLanding=-Infinity,lastBlast=-Infinity;
  const samples=new Map(), pending=new Map(), active=new Set(), beds=new Map();
  const feet=new Map(), played={};

  function reset(){
    epoch++;
    previous=undefined;
    lastBoot=lastLanding=lastBlast=-Infinity;
    feet.clear();
    beds.clear();
    for(const voice of active) stop(voice);
  }
  function stop(voice){
    const t=ctx.currentTime;
    voice.gain.gain.setTargetAtTime(0,t,.008);
    voice.source.stop(t+.04);
    active.delete(voice);
  }
  function load(name,decoder){
    if(pending.has(name) || samples.has(name)) return;
    const url=new URL("../../audio-pack-eleven/winter/"+name+".mp3",import.meta.url);
    const task=fetch(url).then(async response=>{
      if(!response.ok) throw new Error(response.status);
      const buffer=await decoder.decodeAudioData(await response.arrayBuffer());
      samples.set(name,buffer);
    }).catch(()=>{}).finally(()=>pending.delete(name));
    pending.set(name,task);
  }
  function sync(){
    const {soundEnabled,unlocked,paused}=host.getState();
    const on=soundEnabled && unlocked && !paused && !document.hidden;
    if(on && !enabled) ctx=host.getContext();
    if(enabled && !on) reset();
    enabled=on && !!ctx;
    // Decode before the first tap without opening a playback device.
    if(!soundEnabled || paused || document.hidden || pending.size || samples.size===clips.length) return;
    let decoder=ctx;
    if(!decoder){
      try { decoder=new OfflineAudioContext(2,1,44100); }
      catch { return; } // Retry with the shared context after unlock.
    }
    for(const name of clips) load(name,decoder);
  }
  function setVisible(on){
    unsubscribe?.();
    if(!host) return;
    if(!on){
      document.removeEventListener("visibilitychange",sync);
      enabled=false;
      reset();
      return;
    }
    unsubscribe=host.subscribe(sync);
    document.addEventListener("visibilitychange",sync);
    sync();
  }
  function start(name,point,level,rate=1,loop=false){
    const buffer=samples.get(name);
    if(!buffer || active.size>=32) return;
    const source=ctx.createBufferSource(), gain=ctx.createGain(), stereo=ctx.createStereoPanner();
    const pos=position(view,point);
    source.buffer=buffer;
    source.loop=loop;
    source.playbackRate.value=rate;
    stereo.pan.value=pos.pan;
    gain.gain.value=loop?0:level*pos.gain;
    source.connect(stereo).connect(gain).connect(host.getLessonBus());
    const voice={source,gain,stereo};
    active.add(voice);
    source.onended=()=>{
      active.delete(voice);
      source.disconnect();
      stereo.disconnect();
      gain.disconnect();
    };
    source.start();
    played[name]=(played[name]||0)+1;
    return voice;
  }
  function bed(name,point,level,rate=1){
    let voice=beds.get(name);
    if(level<=0){
      if(voice) stop(voice);
      beds.delete(name);
      return;
    }
    if(!voice){
      voice=start(name,point,level,rate,true);
      if(!voice) return;
      beds.set(name,voice);
    }
    const pos=position(view,point), t=ctx.currentTime;
    voice.gain.gain.setTargetAtTime(level*pos.gain,t,.07);
    voice.stereo.pan.setTargetAtTime(pos.pan,t,.04);
    voice.source.playbackRate.setTargetAtTime(rate,t,.06);
  }
  function impact(hit){
    if(!enabled || ctx.currentTime-lastBlast<.055) return;
    const now=lastBlast=ctx.currentTime, id=epoch;
    const layers=impactLayers(hit);
    // A first click may unlock the context and fire in the same gesture.
    const main=layers[0][0];
    if(!samples.has(main)) host.playCue({type:"blast",power:hit.size,stage:3});
    for(const [name,level,rate] of layers){
      if(samples.has(name)) start(name,hit.point,level,rate);
      else if(name!==main) pending.get(name)?.then(()=>{
        if(enabled && epoch===id && ctx.currentTime-now<.14) start(name,hit.point,level,rate);
      });
    }
  }
  function landing(piece,speed){
    if(!enabled || ctx.currentTime-lastLanding<.11) return;
    lastLanding=ctx.currentTime;
    const level=Math.min(.23,speed*.022);
    start(piece.hinge?"timber":"metal",piece.center,level,.63+speed*.029);
  }
  function frame(camera,time,state,lookouts,walkers,stage,scripted,events=[]){
    view=camera;
    if(!enabled) return;
    const dt=time-(previous??time);
    previous=time;
    const hull=[state.x,1,APC[2]], moving=1-smoothstep(.5,4.3,time);
    bed("wind",null,.09);
    bed("diesel",hull,state.age<0 ? .086+.15*moving : 0,.74+.38*moving);
    bed("fire",hull,state.age>=0 ? .29*(1-smoothstep(0,3.6,state.collapse)) : 0);
    if(dt<=0 || dt>.1) return;
    const crossed=t=>time-dt<t && time>=t;
    if(state.age<0 && crossed(4)) start("ramp",[state.x-3,1,APC[2]],.34,.62);
    for(const actor of walkers){
      const step=Math.floor(actor.phase/Math.PI);
      const last=feet.get(actor.id);
      feet.set(actor.id,step);
      if(last===undefined || step===last || time-lastBoot<.13) continue;
      lastBoot=time;
      start("boot",[actor.x,0,actor.z],.18*actor.pace,.88+.05*((actor.id+step)%6));
    }
    if(stage<3) return;
    if(scripted){
      if(crossed(HIT-.69)) start("incoming",hull,.116,.63);
      for(const [t,x,z,size] of strikes){
        if(size>.86 && crossed(t-.5)) start("incoming",[x,0,z],.048,.61+.22*size);
      }
    }
    let debrisSound=false;
    for(const ev of events){
      // Battle steps cover [previous, time), including the first tick.
      if(ev.age<=0 || ev.age>dt+1e-8) continue;
      const point=[ev.x,ev.y,ev.z];
      if(ev.secondary) start("shell",point,.39*ev.size,1.23);
      if(stage>=4 && !debrisSound && (ev.spark || ev.timber)){
        start(ev.spark?"metal":"timber",point,ev.spark ? .069 : .14,ev.spark ? 1.52 : .81);
        debrisSound=true;
      }
    }
    if(state.age<0 && fired(time,dt)){
      const muzzle=[state.x+3.28,2.56,APC[2]], pitch=1.09+.05*Math.sin(23*time);
      start("cannon",muzzle,.2,pitch);
      start("rifle",muzzle,2.8,pitch*.75);
    }
    lookouts.forEach((point,i)=>{
      if(fired(time,dt,i)) start("rifle",point,3.4,1+.07*Math.sin(34*time+i));
    });
  }
  return {setVisible,reset,frame,impact,landing,
    debug:()=>({enabled,loaded:samples.size,active:active.size,loops:[...beds.keys()],played:{...played}})};
}
