import {ceilingHeight} from "./ceiling.js?v=11";
import {acousticPath,heightAt} from "./acoustics.js";
import {bubbleSites,ruptured} from "./bubbles.js";
export function createVolcanoAudio(hostAudio,terrain,falls) {
  let ctx = null;
  let master = null;
  let rumbleGain = null;
  let sizzleGain = null;
  const fallGains=[], seepGains=[];
  let lakeDetail = null;
  let distantSurge = null;
  let ironRoom = null;
  let cavern = null;
  let ironTail = null;
  let banks;
  let duckUntil = 0;
  let duckDepth = 1;
  let subOsc = null;
  let brownBuf = null;
  let pinkBuf = null;
  let built = false;
  let visible = false;
  let paused = false;

  let curCool = 0;
  let curErupt = 0;
  const sites=bubbleSites(), spatial=new Set();
  let noiseState=137117;
  function noiseRandom(){
    noiseState=(Math.imul(noiseState,1664525)+1013904223)>>>0;
    return noiseState/4294967296;
  }
  const anvil=[.62,7.14,0];
  let listener=null,lastSpatial=-1, pops=0, screened=0;
  function setListener(eye,right,up,forward,lensX,lensY,split=0,left=7,rightStage=7){
    listener={eye,right,up,forward,lensX,lensY,split,left,rightStage};
  }
  function position(route,now,initial=false){
    if(!listener)return;
    const path=acousticPath(listener.eye,listener.right,route.point,terrain,route.ref);
    if(path.obstruction>.5)screened++;
    for(const [param,value] of [[route.pan.pan,path.pan],[route.gain.gain,path.gain],[route.filter.frequency,path.cutoff]]){
      if(initial)param.setValueAtTime(value,now);
      else param.setTargetAtTime(value,now,.025);
    }
  }
  function emitter(point,ref,destination,duration=Infinity,lastSource=null){
    const filter=ctx.createBiquadFilter(),gain=ctx.createGain(),pan=ctx.createStereoPanner();
    filter.type="lowpass";filter.Q.value=.707;
    filter.channelCount=1;filter.channelCountMode="explicit";
    filter.connect(gain);gain.connect(pan);pan.connect(destination);
    const route={point,ref,filter,gain,pan,end:ctx.currentTime+duration};
    spatial.add(route);
    position(route,ctx.currentTime,true);
    if(lastSource)retireAfter(lastSource,route);
    return route;
  }
  function retireAfter(source,route){
    source.addEventListener("ended",()=>{
      spatial.delete(route);
      route.filter.disconnect();route.gain.disconnect();route.pan.disconnect();
    },{once:true});
  }
  function bubbles(start,end,level){
    if(!listener || !canPlay() || !built || ctx.state!=="running")return;
    const {eye,right,up,forward,lensX,lensY}=listener;
    let closest=null,nearest=32;
    for(const vent of sites){
      if(!ruptured(vent,start,end) || heightAt(terrain,vent.x,vent.z)>level-.15)continue;
      const p=[vent.x,level+.20,vent.z],x=p[0]-eye[0],y=p[1]-eye[1],z=p[2]-eye[2];
      const project=axis=>x*axis[0]+y*axis[1]+z*axis[2];
      const depth=project(forward),distance=Math.hypot(x,y,z);
      if(depth<.22 || distance>=nearest || Math.abs(project(right))>depth*lensX ||
        Math.abs(project(up))>depth*lensY || acousticPath(eye,right,p,terrain,4).obstruction>.15)continue;
      const screenX=.5+.5*project(right)/(depth*lensX);
      if((screenX<listener.split?listener.left:listener.rightStage)<3)continue;
      nearest=distance;closest=p;
    }
    if(closest){playBubblePop(closest);pops++;}
  }
  const sampleLevel = {hammer:1.04, quench:2.85, recoil:.53, step:1.28, surge:.34};

  // Decode each of the five static samples once per unlocked context.
  const buffers=new Map(), voices=new Set(), lastPlayed=new Map();
  const played={hammer:0,quench:0,recoil:0,step:0,surge:0};
  let ready;
  function loadSamples() {
    if(!ctx)return;
    if(!ready) ready=(async()=>{
      for(const name of Object.keys(played)){
        try {
          const resp=await fetch(new URL("./sfx/"+name+".mp3",import.meta.url));
          if(!resp.ok)throw new Error(String(resp.status));
          buffers.set(name,await ctx.decodeAudioData(await resp.arrayBuffer()));
        }catch(error){console.warn("Forge sound unavailable",name,error.message);}
      }
    })();
    return ready;
  }
  function foley(name,power=1,point=anvil,force=false) {
    if(!canPlay() || !ensureBuilt() || ctx.state!=="running" || !buffers.has(name))return false;
    const now=ctx.currentTime;
    const interval=name==="surge"?1.25:name==="quench"?.14:.075;
    if(!force && now-(lastPlayed.get(name)??-10)<interval)return false;
    for(const voice of voices) if(voice.end<=now)voices.delete(voice);
    if(voices.size>=12)return false;
    const source=ctx.createBufferSource(), gain=ctx.createGain();
    source.buffer=buffers.get(name);
    const breath=name==="recoil";
    source.playbackRate.value=(breath ? .89 : .965)+.035*(played[name]%3);
    gain.gain.value=sampleLevel[name]*Math.max(.15,Math.min(1.3,power));
    if(breath){
      // Keep the effort, gate the short room already printed on the sample.
      const tone=ctx.createBiquadFilter();
      tone.type="highpass";tone.frequency.value=118; tone.Q.value=.62;
      const presence=ctx.createBiquadFilter();
      presence.type="highshelf";presence.frequency.value=2400;presence.gain.value=-4;
      source.connect(tone);tone.connect(presence);presence.connect(gain);
      gain.gain.setValueAtTime(gain.gain.value,now+.245);
      gain.gain.exponentialRampToValueAtTime(.0001,now+.49);
    }else source.connect(gain);
    const route=emitter(point,name==="surge"?16:breath?2.45:5,name==="surge"?distantSurge:master,
      Math.max(.85,source.buffer.duration/.96));
    gain.connect(route.filter);
    if(name==="hammer" || breath){
      // Send after obstruction and distance, before the dry stereo pan.
      const send=ctx.createGain();
      send.gain.value=breath ? .83 : .19;
      route.gain.connect(send);send.connect(cavern);
      if(!breath)route.gain.connect(ironRoom);
    }
    if (name === "hammer" || name === "quench" || name === "recoil" || name === "step") {
      makeSpace(now, name === "hammer" ? .26 : breath ? .87 : .51, name === "step" ? .29 : .15);
    }
    const offset=({quench:.145,step:.105,recoil:.028})[name] || 0;
    const voice={end:now+(source.buffer.duration-offset)/source.playbackRate.value};
    voices.add(voice);
    source.onended=()=>{voices.delete(voice);source.disconnect();};
    lastPlayed.set(name,now);played[name]++;
    source.start(now,offset);
    if (name === "hammer") {
      const tail = ctx.createBufferSource();
      tail.buffer = ironTail;
      tail.playbackRate.value = source.playbackRate.value;
      tail.connect(gain);
      tail.onended = () => tail.disconnect();
      retireAfter(voice.end>=now+ironTail.duration/source.playbackRate.value?source:tail,route);
      tail.start(now);
    }else retireAfter(source,route);
    return true;
  }

  // Only the upper lake bed yields. A second contact extends the existing dip,
  // leaving the rumble, iron decay and the smith's footsteps untouched.
  function makeSpace(now, depth, hold) {
    duckDepth = now < duckUntil ? Math.min(duckDepth, depth) : depth;
    duckUntil = Math.max(duckUntil, now + hold);
    const level = lakeDetail.gain;
    level.cancelAndHoldAtTime(now);
    level.linearRampToValueAtTime(duckDepth, now + .014);
    level.setValueAtTime(duckDepth, duckUntil);
    level.exponentialRampToValueAtTime(1, duckUntil + .31);
  }
  function canPlay() {
    if (!visible || paused || document.hidden) return false;
    if (hostAudio && typeof hostAudio.getState === "function") {
      const st = hostAudio.getState();
      if (!st.soundEnabled) return false;
    }
    return true;
  }

  function makeNoiseBuffer(ac, secs, type) {
    const len = Math.floor(ac.sampleRate * secs);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    if (type === "brown") {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = noiseRandom() * 2 - 1;
        last = (last + 0.024 * w) / 1.024;
        d[i] = Math.max(-1, Math.min(1, last * 3.4));
      }
    } else {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = noiseRandom() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.055;
        b6 = w * 0.115926;
      }
    }
    return buf;
  }

  // One stereo response for the voice and the strike. Each wall has its
  // own arrival time. Late reflections decorrelate as the high end decays.
  function cavernResponse(ac){
    const hz=ac.sampleRate;
    const ir=ac.createBuffer(2,Math.ceil(hz*1.94),hz);
    let seed=8141;
    for(let ear=0;ear<2;ear++){
      const channel=ir.getChannelData(ear);
      let energy=0,carry=0;
      for(let j=Math.ceil(.09*hz);j<ir.length;j++){
        const t=j/hz-.09;
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const w=seed/2147483648-1;
        carry+=.39*(w-carry);
        const sample=(carry+.62*w*Math.exp(-t*7))*(1-Math.exp(-22*t))*Math.exp(-3.76*t);
        channel[j]=sample;energy+=sample*sample;
      }
      const level=.19/Math.sqrt(energy);
      for(let j=0;j<ir.length;j++)channel[j]*=level;
      for(const [left,right,strength] of [[.071,.083,.16],[.134,.124,.114],[.207,.214,-.089]]){
        channel[Math.round(hz*(ear?right:left))]+=strength;
      }
    }
    const input=ac.createBiquadFilter(), room=ac.createConvolver();
    input.type="lowpass";input.frequency.value=3650;input.Q.value=.54;
    room.normalize=false;room.buffer=ir;
    input.connect(room);room.connect(master);
    return input;
  }

  function ensureBuilt() {
    if (built) return true;
    const ac = hostAudio?.getContext ? hostAudio.getContext() : null;
    if (!ac) return false;
    ctx = ac;
    built = true;
    loadSamples();

    brownBuf = makeNoiseBuffer(ctx, 4.0, "brown");
    pinkBuf = makeNoiseBuffer(ctx, 3.0, "pink");

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 14;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.16;

    master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(comp);
    comp.connect(ctx.destination);
    cavern=cavernResponse(ctx);

    // Continue the two measured modes of the recorded anvil beyond its short tail.
    // A soft attack leaves the dry transient intact. All strikes reuse this buffer.
    ironTail = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .84), ctx.sampleRate);
    const tail = ironTail.getChannelData(0);
    for (let i = 0; i < tail.length; i++) {
      const t = i / ctx.sampleRate;
      const attack = 1 - Math.exp(-t / .025);
      tail[i] = attack * (
        .064 * Math.sin(2 * Math.PI * 1556 * t) * Math.exp(-t / .16) +
        .035 * Math.sin(2 * Math.PI * 1314 * t) * Math.exp(-t / .112)
      ) * Math.min(1, (.84 - t) / .025);
    }

    lakeDetail = ctx.createGain();
    lakeDetail.connect(master);
    distantSurge = ctx.createBiquadFilter();
    distantSurge.type = "lowpass";
    distantSurge.frequency.value = 2900;
    distantSurge.Q.value = .58;
    distantSurge.connect(lakeDetail);

    // Two short, filtered wall returns keep the dry impact at the strike point.
    ironRoom = ctx.createBiquadFilter();
    ironRoom.type = "bandpass";
    ironRoom.frequency.value = 1350;
    ironRoom.Q.value = .61;
    for (const [seconds, level, point] of [[.043,.18,[-9,9,-11]],[.087,.14,[16,12,-14]]]) {
      const delay = ctx.createDelay(.1), gain = ctx.createGain();
      delay.delayTime.value = seconds;
      gain.gain.value = level;

      ironRoom.connect(delay);
      delay.connect(gain);
      gain.connect(emitter(point,14,master).filter);
    }

    // 1) Deep cavern magma rumble bed (lowpass brown noise + subtle 42 Hz tectonic sub-drone)
    const rSrc = ctx.createBufferSource();
    rSrc.buffer = brownBuf;
    rSrc.loop = true;
    const rFlt = ctx.createBiquadFilter();
    rFlt.type = "lowpass";
    rFlt.frequency.value = 115;
    rFlt.Q.value = .88;
    rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.28;
    rSrc.connect(rFlt);
    rFlt.connect(rumbleGain);
    rumbleGain.connect(lakeDetail);
    rSrc.start();

    subOsc = ctx.createOscillator();
    subOsc.type = "sine";
    subOsc.frequency.value = 41.0;
    const subG = ctx.createGain();
    subG.gain.value = .026;
    subOsc.connect(subG);
    subG.connect(rumbleGain);
    subOsc.start();

    // 2) Molten lava surface sizzle / distant churning roar
    const sSrc = ctx.createBufferSource();
    sSrc.buffer = pinkBuf;
    sSrc.loop = true;
    const sFlt = ctx.createBiquadFilter();
    sFlt.type = "bandpass";
    sFlt.frequency.value = 620;
    sFlt.Q.value = 0.7;
    sizzleGain = ctx.createGain();
    sizzleGain.gain.value = 0.075;
    sSrc.connect(sFlt);
    sFlt.connect(sizzleGain);
    // Independent wall returns from the left and right banks. Keep the
    // sub in the centre and rotate the midrange with the listener.
    const diffuse=ctx.createGain();diffuse.gain.value=.41;
    sizzleGain.connect(diffuse);diffuse.connect(lakeDetail);
    banks=ctx.createGain();banks.connect(lakeDetail);
    for(const [x,z,offset,hz] of [[-21,8,.69,471],[18,-13,1.81,865]]){
      const wash=ctx.createBufferSource(), tone=ctx.createBiquadFilter(), level=ctx.createGain();
      wash.buffer=pinkBuf;wash.loop=true;
      tone.type="bandpass";tone.frequency.value=hz;tone.Q.value=.53;
      level.gain.value=.085;
      wash.connect(tone);tone.connect(level);
      level.connect(emitter([x,3,z],24,banks).filter);
      wash.start(0,offset);
    }
    sSrc.start();
    for(let i=0;i<2;i++){
      const colour=ctx.createBiquadFilter(),gain=ctx.createGain();
      colour.type="bandpass";colour.frequency.value=1700+i*510;colour.Q.value=.74;
      const route=emitter([0,7,0],2.2,lakeDetail);
      gain.gain.value=0;sSrc.connect(colour);colour.connect(gain);gain.connect(route.filter);
      seepGains.push({gain,route});
    }

    // 3) Roaring ceiling lava falls cascade bed
    for(const [i,[x,z]] of falls.entries()){
      const src=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
      src.buffer=brownBuf;src.loop=true;filter.type="bandpass";filter.frequency.value=245+i*13;
      gain.gain.value=0;
      const route=emitter([x,3,z],17,lakeDetail);
      src.connect(filter);filter.connect(gain);gain.connect(route.filter);
      src.start(ctx.currentTime,(i*.571)%brownBuf.duration);
      fallGains.push({gain,route});
    }

    return true;
  }

  function playBubblePop(point) {
    if (!built || !ctx || ctx.state !== "running" || !canPlay()) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const f0 = 65 + noiseRandom() * 95;
    osc.type = "sine";
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * .63, now + 0.064);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.027, now + 0.009);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(g);
    g.connect(emitter(point,9,master,.17,osc).filter);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  let poolHits=0;
  function impactPool(point,amount,speed){
    if(!built || !ctx || ctx.state!=="running" || !canPlay() || amount<.008)return;
    const now=ctx.currentTime,energy=Math.min(1,Math.cbrt(amount)*speed*.13);
    const duration=.13+.33*energy;
    const osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.frequency.setValueAtTime(131-56*energy,now);
    osc.frequency.exponentialRampToValueAtTime(37+12*(1-energy),now+duration);
    gain.gain.setValueAtTime(.0001,now);
    gain.gain.exponentialRampToValueAtTime(.14*energy+.002,now+.012);
    gain.gain.exponentialRampToValueAtTime(.0001,now+duration);
    const route=emitter(point,8,master,duration+.02,osc);
    osc.connect(gain);gain.connect(route.filter);
    // The impact has a short granular skin above its lower cavity resonance.
    const hiss=ctx.createBufferSource(),colour=ctx.createBiquadFilter(),envelope=ctx.createGain();
    hiss.buffer=pinkBuf;colour.type="bandpass";colour.Q.value=.75;
    colour.frequency.setValueAtTime(1950-950*energy,now);
    colour.frequency.exponentialRampToValueAtTime(430,now+duration*.70);
    envelope.gain.setValueAtTime(.0001,now);
    envelope.gain.exponentialRampToValueAtTime(.23*energy+.014,now+.009);
    envelope.gain.exponentialRampToValueAtTime(.0001,now+duration*.70);
    hiss.connect(colour);colour.connect(envelope);envelope.connect(route.filter);
    hiss.start(now,(poolHits*.137)%pinkBuf.duration);hiss.stop(now+duration*.72);
    osc.start(now);osc.stop(now+duration+.01);poolHits++;
  }
  function playHammerBlow(power = 1, modeIdx = 0) {
    if (!canPlay()) return;
    if (!ensureBuilt() || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const p = Math.max(0.4, Math.min(1.5, power));

    if (buffers.has("hammer")) {
      foley("hammer", p);
      return;
    }
    makeSpace(now, .40, .15);

    const route=emitter(anvil,5,master,2.52);
    const dry=route.filter;
    // A) Heavy forged iron anvil metallic clang (inharmonic modal partials)
    const baseF = 310 + (modeIdx % 6) * 28;
    const ratios = [1.0, 1.51, 2.28, 3.19, 4.46, 6.12];
    ratios.forEach((ratio, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i < 2 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(baseF * ratio, now);
      osc.frequency.exponentialRampToValueAtTime(baseF * ratio * 0.992, now + 1.8);
      const amp = (0.16 / (1 + i * 0.65)) * p;
      const dur = 1.9 / (1 + i * 0.38);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(dry);
      osc.start(now);
      osc.stop(now + dur + 0.05);
    });

    // B) Shimmering cymatic singing harmonic (the magical vibrating ash & molten gold resonance!)
    const ringF = 440 + (modeIdx % 6) * 55;
    for (let k = 0; k < 2; k++) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(ringF * (k === 0 ? 1.0 : 1.007), now + 0.02);
      g.gain.setValueAtTime(0.0001, now + 0.02);
      g.gain.linearRampToValueAtTime(0.042 * p, now + 0.14);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
      osc.connect(g);
      g.connect(dry);
      osc.start(now + 0.02);
      osc.stop(now + 2.5);
      if(k===1)retireAfter(osc,route);
    }

    // C) Tectonic mountain shockwave sub-thud
    const sub = ctx.createOscillator();
    const subG = ctx.createGain();
    sub.type = "sine";
    sub.frequency.setValueAtTime(92, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.72);
    subG.gain.setValueAtTime(0.0001, now);
    subG.gain.linearRampToValueAtTime(0.38 * p, now + 0.008);
    subG.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);
    sub.connect(subG);
    subG.connect(dry);
    sub.start(now);
    sub.stop(now + 1.0);

    // D) Metallic impact transient crack
    const nSrc = ctx.createBufferSource();
    nSrc.buffer = pinkBuf;
    const nFlt = ctx.createBiquadFilter();
    nFlt.type = "highpass";
    nFlt.frequency.value = 1800;
    const nG = ctx.createGain();
    nG.gain.setValueAtTime(0.24 * p, now);
    nG.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    nSrc.connect(nFlt);
    nFlt.connect(nG);
    nG.connect(dry);
    nSrc.start(now);
    nSrc.stop(now + 0.1);
  }

  function playGeyser(power, point) {
    if (!canPlay()) return;
    if (!ensureBuilt() || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const p = Math.max(0.3, Math.min(1.4, power));

    if (buffers.has("surge")) {
      foley("surge", p * .77,point);
      return;
    }
    // Viscous surging magma fountain roar + heavy splash tail
    const nSrc = ctx.createBufferSource();
    nSrc.buffer = brownBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = "bandpass";
    flt.frequency.setValueAtTime(160, now);
    flt.frequency.exponentialRampToValueAtTime(520, now + 0.25);
    flt.frequency.exponentialRampToValueAtTime(140, now + 1.6);
    flt.Q.value = 0.8;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.22 * p, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.75);
    nSrc.connect(flt);
    flt.connect(g);
    g.connect(emitter(point,16,lakeDetail,1.9,nSrc).filter);
    nSrc.start(now);
    nSrc.stop(now + 1.85);
  }

  function playLakeStrike(power,point) {
    if (!canPlay()) return;
    if (!ensureBuilt() || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.42);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.26 * power, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    osc.connect(g);
    g.connect(emitter(point,14,master,.61,osc).filter);
    osc.start(now);
    osc.stop(now + 0.6);
    playGeyser(0.45 * power,point);
  }

  function playEruption(point) {
    if (!canPlay()) return;
    if (!ensureBuilt() || ctx.state !== "running") return;
    const now = ctx.currentTime;

    foley("surge",1.24,point,true);
    // Massive volcanic explosion sub-drop + roaring debris wall
    const sub = ctx.createOscillator();
    const subG = ctx.createGain();
    sub.type = "sawtooth";
    const subF = ctx.createBiquadFilter();
    subF.type = "lowpass";
    subF.frequency.setValueAtTime(160, now);
    subF.frequency.exponentialRampToValueAtTime(42, now + 2.8);
    sub.frequency.setValueAtTime(75, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 2.6);
    subG.gain.setValueAtTime(0.0001, now);
    subG.gain.linearRampToValueAtTime(0.42, now + 0.06);
    subG.gain.exponentialRampToValueAtTime(0.0001, now + 3.4);
    sub.connect(subF);
    subF.connect(subG);
    subG.connect(emitter(point,22,master,3.61,sub).filter);
    sub.start(now);
    sub.stop(now + 3.6);

    const nSrc = ctx.createBufferSource();
    nSrc.buffer = brownBuf;
    const nFlt = ctx.createBiquadFilter();
    nFlt.type = "lowpass";
    nFlt.frequency.setValueAtTime(1200, now);
    nFlt.frequency.exponentialRampToValueAtTime(180, now + 3.6);
    const nG = ctx.createGain();
    nG.gain.setValueAtTime(0.0001, now);
    nG.gain.linearRampToValueAtTime(0.46, now + 0.08);
    nG.gain.exponentialRampToValueAtTime(0.0001, now + 4.0);
    nSrc.connect(nFlt);
    nFlt.connect(nG);
    nG.connect(emitter(point,22,lakeDetail,4.21,nSrc).filter);
    nSrc.start(now);
    nSrc.stop(now + 4.2);
  }

  function update(dt, { isPaused, fallState,patchLights, coolAmt, eruptAmt, stage }) {
    paused = !!isPaused;

    curCool = coolAmt;
    curErupt = eruptAmt;

    const active = canPlay();
    if (active && !built && hostAudio?.getState?.().unlocked) {
      ensureBuilt();
    }
    if (!built || !ctx || !master) return;

    const now = ctx.currentTime;
    const wantMaster = active && ctx.state === "running" ? 0.82 : 0.0001;
    master.gain.setTargetAtTime(wantMaster, now, 0.08);

    const heatLife = Math.max(0.12, 1.0 - curCool * 0.82);
    const stageScale = stage >= 3 ? 1.0 : 0.45;
    rumbleGain.gain.setTargetAtTime((0.21 + 0.25 * curErupt) * heatLife * stageScale, now, 0.12);
    banks.gain.setTargetAtTime((1+.76*curErupt)*heatLife*stageScale,now,.14);
    sizzleGain.gain.setTargetAtTime((0.065 + 0.08 * curErupt) * heatLife * stageScale, now, 0.12);
    for(let i=0;i<seepGains.length;i++){
      const {gain,route}=seepGains[i],o=i*4;
      if(patchLights[o+3]>.005)for(let k=0;k<3;k++)route.point[k]=patchLights[o+k];
      gain.gain.setTargetAtTime(stage>=5?.085*patchLights[o+3]**2:0,now,.095);
    }
    for(let i=0;i<fallGains.length;i++){
      const {gain,route}=fallGains[i];
      route.point[1]=ceilingHeight(route.point[0],route.point[2])-.58;
      gain.gain.setTargetAtTime(stage>=6?.075*fallState[i*4+3]**2*heatLife:0,now,.12);
    }
    if(now-lastSpatial>=.05 || lastSpatial<0){
      lastSpatial=now;
      for(const route of spatial){
        if(route.end<=now){
          // Offline renders schedule into the future. Disconnecting here would
          // silence already scheduled events. The ended callback retires the graph.
          spatial.delete(route);
        } else if(active)position(route,now);
      }
    }
  }

  function setVisible(v) {
    visible = !!v;
    if (!visible && master && ctx) {
      master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.05);
    }
  }

  return {
    setVisible,setListener,bubbles,impactPool,
    foley,
    loaded:()=>{ensureBuilt();return ready;},
    stats:()=>({loaded:Array.from(buffers.keys()),played:{...played},poolHits,bubblePops:pops,rockOcclusions:screened,activeEmitters:spatial.size}),
    update,
    playHammerBlow,
    playGeyser,
    playLakeStrike,
    playEruption,
  };
}
