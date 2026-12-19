import { brushFires, flamePower } from "./wake.js";
import { buildHeroTrees, branchPoint, treeContactTime } from "./scene.js";
import { smoothstep, terrainH, WORLD } from "./terrain.js";

// Roadside emitters stay at their world positions through camera cuts.
// The engine and the tyre patch each follow a different part of the carrier.
const names = ["diesel","snow","fire","timber","metal","wind"];
async function readMono(ctx,name) {
  const url = new URL("../../../audio-pack-eleven/winter/"+name+".mp3",import.meta.url);
  const response = await fetch(url);
  if (!response.ok) throw Error("Missing "+name+" sound");
  const source = await ctx.decodeAudioData(await response.arrayBuffer());
  const mono = ctx.createBuffer(1,source.length,source.sampleRate);
  const out = mono.getChannelData(0);
  for (let ch=0;ch<source.numberOfChannels;ch++) {
    const samples = source.getChannelData(ch);
    for(let i=0;i<out.length;i++) out[i]+=samples[i]/source.numberOfChannels;
  }
  let sum = 0;
  for (const sample of out) sum+=sample*sample;
  const scale = .1/Math.sqrt(Math.max(1e-8,sum/out.length));
  for (let i=0;i<out.length;i++) out[i]*=scale;
  return mono;
}

function sourceAt(ctx,output,ref,position) {
  const pan = ctx.createPanner();
  pan.panningModel="HRTF";
  pan.distanceModel="inverse";
  pan.refDistance=ref;
  pan.setPosition(...position);
  pan.connect(output);
  return pan;
}

export function fallingWood() {
  const cues=[];
  for(const tree of buildHeroTrees()) {
    if (tree.survive) continue;
    const start = tree.hitT+tree.snapDelay;
    const id = "spruce-"+tree.idx;
    const hero = tree.roadFall;
    const rate = .69+.12*Math.sin(tree.phase);
    const at = (fraction,h) => {
      const t = start+fraction*tree.fallDuration;
      return branchPoint(tree,h,[0,h,0],t);
    };
    cues.push({id:id+"-snap",time:start,pos:at(0,tree.breakH),name:"timber",
      gain:hero ? .91 : .34, rate,offset:0});
    if (hero) {
      for (const [fraction,h] of [[.28,.51],[.58,.74],[.81,.9]]) {
        cues.push({id:id+"-fork-"+h,time:start+fraction*tree.fallDuration,
          pos:at(fraction,h),name:"timber",gain:.49,rate:.76+.45*fraction,offset:.12+.3*h});
      }
    }
    const reach=hero ? [.15,.52,.94] : [.55];
    for (const f of reach) {
      const h=tree.breakH+f*(1-tree.breakH);
      const time=treeContactTime(tree,f);
      const pos=branchPoint(tree,h,[0,h,0],time);
      cues.push({id:id+"-land-"+f,time,pos,name:"snow",gain:hero ? .73 : .25,
        rate:rate+.31*f,offset:.025});
    }
  }
  return cues;
}

// Hundreds of endpoints can land together. Keep the strongest first
// contact in each short window so quiet impacts stay individually legible.
export function debrisCues(marks) {
  const seen=new Set(), windows=new Map();
  for (const mark of marks) {
    if (mark.piece===undefined || seen.has(mark.piece) || mark.force<.18) continue;
    seen.add(mark.piece);
    const slot=Math.floor(mark.t*8);
    if ((windows.get(slot)?.force ?? 0)<mark.force) windows.set(slot,mark);
  }
  return [...windows.values()].map(({piece,x,z,t,board,force})=>({
    id:"impact-"+piece,time:t,pos:[x,terrainH(x,z)+.1,z],
    name:board ? "timber" : "snow", rate:.86+.19*Math.sin(piece),
    gain:force*(board ? .61 : .39),offset:board ? .31 : .04
  }));
}

// The last dry pockets light along the landed spruce. Keep the crack and
// the following fall of loose snow together when the listener turns.
export function settlingCues() {
  const cues=[];
  brushFires.forEach(({x,y,z,time},i)=>{
    if (time<16) return;
    const pos=[x,y,z], at=time+.73+.16*(i%3);
    cues.push({id:"settle-"+i,time:at,pos,name:"timber",rate:.79+.08*(i%4),
      gain:.27,offset:.12+.08*(i%3)});
    cues.push({id:"sift-"+i,time:at+.23,pos,name:"snow",rate:.64+.11*(i%3),
      gain:.16,offset:.08});
  });
  cues.push({id:"loose-sheet",time:20.98,pos:[-10.4,22.4,-33.5],
    name:"metal",rate:.68,gain:.185,offset:.23});
  return cues;
}

export class LocationAudio {
  constructor(ctx,output,marks) {
    this.ctx=ctx;
    this.output=output;
    this.clips={};
    this.loops=[];
    this.disposed=false;
    this.cues=[...fallingWood(),...debrisCues(marks),...settlingCues()];
    this.ready=Promise.all(names.map(async name=>{
      try {
        const sample=await readMono(ctx,name);
        if (!this.disposed) this.clips[name]=sample;
      } catch(error) {
        if (!this.disposed) console.warn("Second Sun sound unavailable", name, error);
      }
    })).then(()=>{ if (!this.disposed) this.start(); });
  }

  start() {
    const loop=(name,pan,rate,cutoff,offset=0)=>{
      const ctx=this.ctx;
      if (!this.clips[name]) return null;
      const source=ctx.createBufferSource(), gain=ctx.createGain(), filter=ctx.createBiquadFilter();
      source.buffer=this.clips[name];
      source.loop=true;
      source.playbackRate.value=rate;
      gain.gain.value=0;
      filter.type="lowpass";
      filter.frequency.value=cutoff;
      source.connect(filter).connect(gain).connect(pan);
      source.start(0,offset);
      const track={gain:gain.gain,source,pan};
      this.loops.push(track);
      return track;
    };
    const spatial=(ref,point)=>sourceAt(this.ctx,this.output,ref,point);
    this.motor=loop("diesel",spatial(12,[0,0,0]),.834,2200,.11);
    this.tyres=loop("snow",spatial(10,[0,0,0]),.72,3900,.07);
    this.eaves=loop("fire",spatial(12,[-13,25,-36]),1.03,5800,.58);
    this.brush=brushFires.map(({x,y,z},i)=>
      loop("fire",spatial(5,[x,y,z]),.74+i*.081,4400,1.12+i*.79));
    this.wind=[-1,1].map(side=>{
      const pan=this.ctx.createStereoPanner();
      pan.pan.value=side*.84;
      pan.connect(this.output);
      return loop("wind",pan,.93+side*.083,1800,side>0 ? 0 : 3.2);
    });
  }

  update(t,speed,apc,dtWave) {
    if (!this.wind) return;
    const now=this.ctx.currentTime;
    const age=t-WORLD.DET_TIME;
    const dip=1-.63*smoothstep(0,.11,age)+.56*smoothstep(.22,1.3,age);
    const wait=dip*(1-.83*smoothstep(-.18,0,dtWave));
    const level=(track,value)=>track?.gain.setTargetAtTime(value,now,.029);
    const [x,y,z]=apc.pos;
    const rate=Math.max(.36,speed);
    if (this.motor) {
      this.motor.pan.setPosition(x,y+1.4,z+1.75);
      this.motor.source.playbackRate.setTargetAtTime(rate*(.84+.023*Math.sin(t*3)),now,.08);
      level(this.motor,.49*wait*(1-smoothstep(0,.17,t-apc.hitT)));
    }
    if (this.tyres) {
      this.tyres.pan.setPosition(x-1.11,y+.16,z+1.8);
      this.tyres.source.playbackRate.setTargetAtTime(.77*rate,now,.04);
      const scrape=smoothstep(0,.14,t-apc.hitT)*(1-smoothstep(.44,1.05,t-apc.hitT));
      level(this.tyres,.102*wait*(1-smoothstep(0,.17,t-apc.hitT))+.43*scrape);
    }
    const burning=smoothstep(3.9,7.44,t)*(1-smoothstep(7.85,8.24,t));
    level(this.eaves,.19*burning*wait+.47*smoothstep(9.58,12.25,t));
    this.brush.forEach((track,i)=>{
      level(track,.26*flamePower(brushFires[i],t));
    });
    const returning=smoothstep(.6,5.1,dtWave);
    this.wind.forEach((side,i)=>{
      const gust=.102+.052*smoothstep(15,21,t)*(.8+.55*Math.sin(.96*t+i*1.77));
      level(side,.06*wait+gust*returning);
    });
  }

  oneShot({name,rate,offset,pos,gain},speed) {
    if (!this.clips[name]) return null;
    const ctx=this.ctx, src=ctx.createBufferSource(), envelope=ctx.createGain();
    src.buffer=this.clips[name];
    src.playbackRate.value=rate*Math.max(.35,speed);
    const pan=sourceAt(ctx,this.output,12,pos);
    const now=ctx.currentTime;
    envelope.gain.setValueAtTime(0,now);
    envelope.gain.linearRampToValueAtTime(gain,now+.004);
    envelope.gain.setTargetAtTime(0,now+.18,.21);
    src.connect(envelope).connect(pan);
    src.start(now,offset);
    return src;
  }

  pause() {
    for(const track of this.loops) track.gain.setTargetAtTime(0,this.ctx.currentTime,.025);
  }

  dispose() {
    this.disposed=true;
    for(const track of this.loops) track.source.stop();
    this.loops.length=0;
  }
}
