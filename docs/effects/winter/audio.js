import { clamp, smoothstep } from "../../src/gl-utils.js";
import { APC } from "./geometry.js";
import { firingCycle, strikes } from "./effects.js";
import { HIT } from "./sequence.js";

export const clips=["shell","hull","metal","timber","snow","diesel","wind","fire","ramp","boot","cannon","rifle","incoming"];
const metal=new Set(["vehicle","turret","armour","frame","wheel","suspension","metal","rifle","barrier","wire"]);
const wood=new Set(["tree","fir","floor","wall","crate","shelter","brush"]);

// An orthographic projection has no eye position. Put the listener just
// behind the focal plane, along its normal, and back away on zoom-out.
export function position(view,point) {
  if(!view || !point) return {pan:0,gain:1,distance:0,cutoff:20000,send:0,delay:0};
  const {basis,center,half}=view;
  const x=point[0]-center[0], y=point[1]-center[1], z=point[2]-center[2];
  const eye=.42+.85*half[1];
  const lateral=x*basis[0]+y*basis[1]+z*basis[2];
  const distance=Math.hypot(x-eye*basis[6],y-eye*basis[7],z-eye*basis[8]);
  const pan=clamp(1.34*lateral/Math.hypot(1.5,distance),-.94,.94);
  const gain=1.18/(1+(distance/4.15)**2)**.64;
  const cutoff=1050+17500/(1+(distance/4.7)**2.4);
  const send=.045+.34*smoothstep(1.4,15,distance);
  return {pan,gain,distance,cutoff,send,delay:Math.min(.085,distance/343)};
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

  // One pair of short, dark returns for the field. No feedback loop.
  let reflections;
  function returns(){
    if(reflections) return reflections.input;
    const input=ctx.createBiquadFilter(), nodes=[input];
    input.type="lowpass";
    input.frequency.value=2650;
    input.Q.value=-3;
    for(const [seconds,pan] of [[.031,-.83],[.071,.79]]){
      const delay=ctx.createDelay(.1), side=ctx.createStereoPanner();
      delay.delayTime.value=seconds;
      side.pan.value=pan;
      input.connect(delay).connect(side).connect(host.getLessonBus());
      nodes.push(delay,side);
    }
    reflections={input,nodes};
    return input;
  }
  function reset(){
    epoch++;
    previous=undefined;
    lastBoot=lastLanding=lastBlast=-Infinity;
    feet.clear();
    beds.clear();
    for(const voice of active) stop(voice);
    for(const node of reflections?.nodes||[]) node.disconnect();
    reflections=null;
  }
  function stop(voice){
    const t=ctx.currentTime;
    voice.gain.gain.setTargetAtTime(0,t,.008);
    voice.send?.gain.setTargetAtTime(0,t,.008);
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
  // Follow camera moves even during the tail of an impact. Transients
  // stay at their emission point while continuous engines move with the hull.
  function place(voice,initial=false){
    const {gain,stereo,tone,send,point,level}=voice;
    const pos=position(view,point), t=ctx.currentTime;
    function set(param,value){
      if(initial) param.value=value;
      else param.setTargetAtTime(value,t,.032);
    }
    const amplitude=level*pos.gain;
    set(gain.gain,amplitude);
    set(stereo.pan,pos.pan);
    if(tone){
      set(tone.frequency,Math.min(ctx.sampleRate*.46,pos.cutoff));
      set(send.gain,amplitude*pos.send);
    }
    return pos.delay;
  }
  function start(name,point,level,rate=1,loop=false){
    const buffer=samples.get(name);
    if(!buffer || active.size>=32) return;
    const source=ctx.createBufferSource(), gain=ctx.createGain(), stereo=ctx.createStereoPanner();
    source.buffer=buffer;
    source.loop=loop;
    source.playbackRate.value=rate;
    const voice={source,gain,stereo,point:point?.slice(),level:loop?0:level};
    if(point){
      // A point source has one position. Leave the wind in native stereo.
      const tone=voice.tone=ctx.createBiquadFilter(), send=voice.send=ctx.createGain();
      tone.type="lowpass";
      tone.channelCount=1;
      tone.channelCountMode="explicit";
      tone.Q.value=-3;
      source.connect(tone).connect(stereo);
      tone.connect(send).connect(returns());
    }else source.connect(stereo);
    stereo.connect(gain).connect(host.getLessonBus());
    const delay=place(voice,true);
    active.add(voice);
    source.onended=()=>{
      active.delete(voice);
      for(const node of [source,voice.tone,voice.send,stereo,gain]) node?.disconnect();
    };
    source.start(ctx.currentTime+(loop?0:delay));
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
    voice.point=point;
    voice.level=level;
    place(voice);
    voice.source.playbackRate.setTargetAtTime(rate,ctx.currentTime,.06);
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
    for(const voice of active) if(!voice.source.loop) place(voice);
    const dt=time-(previous??time);
    previous=time;
    const hull=[state.x,1,APC[2]], moving=1-smoothstep(.5,4.3,time);
    bed("wind",null,.09);
    bed("diesel",[state.x+.95,1.12,APC[2]],state.age<0 ? .086+.15*moving : 0,.74+.38*moving);
    bed("fire",hull,state.age>=0 ? .29*(1-smoothstep(0,3.6,state.collapse)) : 0);
    if(dt<=0 || dt>.1) return;
    const crossed=t=>time-dt<t && time>=t;
    if(state.age<0 && crossed(4)) start("ramp",[state.x-3,1,APC[2]],.34,.62);
    let nearest;
    for(const actor of walkers){
      const step=Math.floor(actor.phase/Math.PI);
      const last=feet.get(actor.id);
      feet.set(actor.id,step);
      if(last===undefined || step===last || time-lastBoot<.09 || actor.aboard || actor.drop>.09) continue;
      const point=[actor.x,actor.base,actor.z];
      const distance=position(view,point).distance;
      if(distance>9 || (nearest && distance>=nearest.distance)) continue;
      nearest={actor,step,point,distance};
    }
    if(nearest){
      const {actor,step,point}=nearest;
      lastBoot=time;
      start("boot",point,.22*actor.pace,.88+.05*((actor.id+step)%6));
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
