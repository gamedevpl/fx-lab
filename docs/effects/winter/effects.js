import { mulberry32, smoothstep } from "../../src/gl-utils.js";
import { APC } from "./geometry.js";
import { convoy } from "./sequence.js";

const { sin, cos, exp, PI, max, min } = Math;
const tau=2*PI;
// Positions and ages, rather than a mutable simulation, drive all passes.
// A split or a change of chapter therefore shows exactly the same instant.
export const strikes = [
  [0,-1.5,-1.8,.96],[2.67,-6.65,-2.5,.87],[6.36,6.9,5.9,.75],
  [7.46,-3.47,-2.72,.79],
  [9.6,4.35,-1.7,.67],[14.72,2,-9,1.08],[18.68,7.36,5.9,.89],[21.21,-8.2,-2.56,.86],
];
export function barrage(time,manual,state,until=Infinity) {
  const events=[];
  for(const [start,x,z,size] of strikes){
    if(start>until) continue;
    const age=time-start;
    if(age>=0 && age<8) events.push({x,y:.16,z,age,size,seed:Math.round(23+start*71)});
  }
  if(state.age>=0 && !(state.collapse>3.6)){
    events.push({x:state.x+.1,y:2.13,z:APC[2],size:1.04,age:state.age,seed:313,vehicle:true,fade:1-smoothstep(0,3.6,state.collapse??-1)});
  }
  for(const event of manual) events.push({...event,age:time-event.start});
  return events;
}
// The muzzle flashes and their reports share one clock.
export function firingCycle(time,lookout) {
  if(lookout===undefined) return {phase:(time+.07)%2.87,spacing:.205};
  return {phase:(time+1.6*lookout+.89)%3.75,spacing:.176};
}

// kind: 0 luminous halo, 1 hot billows, 2 powder snow, 3 sparks, 4 snowflakes.
// The final value controls at which chapter a billboard becomes visible.
export function particles(mesh,events,time,camera,state,lookouts=[],scars=[]) {
  const sprites=[], lights=[], marks=[], shadows=[];
  const {basis,half,center}=camera;
  function puff(x,y,z,r,kind,opacity,heat,angle,seed,stage){
    if(opacity<=.003 || r<=0) return;
    if(Math.abs((x-center[0])*basis[0]+(z-center[2])*basis[2])>half[0]+r ||
       Math.abs((x-center[0])*basis[3]+(y-center[1])*basis[4]+(z-center[2])*basis[5])>half[1]+r) return;
    const depth=x*basis[6]+y*basis[7]+z*basis[8];
    sprites.push([x,y,z,r,kind,opacity,heat,angle,seed,stage,depth]);
  }
  // Common crosswind integrated over a particle's lifetime. Using birth
  // time keeps every streak continuous when changing speed or pausing.
  const wind=t=>.88*t+.42*(cos((time-t)*1.21)-cos(time*1.21));
  function burst({x,y,z,age:t,size:k,seed,vehicle,fade=1,manual,wood}){
    if(manual && t>3.45) return;
    if(manual) t*=1.24;
    const random=mulberry32(seed);
    const flash=exp(-t*8)*5+1.55*exp(-t*1.35)+(vehicle ? .38+.15*sin(t*14):0);
    lights.push([x,y+k,z,k*flash*fade]);
    marks.push([x,z,k*(vehicle?2.4:1.65),vehicle?1:1-smoothstep(6,8,t)]);
    // Approximate sun extinction under the plume. The shadow widens and
    // advects with the puffs, then softens away before they leave the frame.
    const cloud=vehicle?Math.min(t,1.42):t;
    const cloudAlpha=smoothstep(.15,.83,t)*(vehicle ? .64:1-smoothstep(1.6,4.3,t));
    if(cloudAlpha>0) shadows.push([x+cloud*2.48,y*.54+z+cloud*.98,k*(1.9+.68*cloud),cloudAlpha*fade]);
    if(t<.67) puff(x,y+.66*k,z,k*(2.5+3*t),0,exp(-t*6),1,0,0,3);
    for(let i=0;i<46;i++){
      const a=i*2.4+random(), speed=k*(1+random()*5);
      const up=(3+random()*8)*k, vx=cos(a)*speed, vz=sin(a)*speed;
      const s=(.038+random()**3*.19)*k, spin=random()*11;
      if(t>2.7) continue;
      const px=x+vx*t, py=y+t*(up-4.91*t), pz=z+vz*t;
      if(py>0) mesh.add("box",px,py,pz,s,s*.66,s*1.72,0x423930,spin*t,a+t*8,t*13,8);
      if(i<12 && t<1.86){
        // Wind pulls the trail away from the core. Larger chunks carry
        // a denser trail than the light splinters.
        const mass=min(1,s/k*5),duration=.19+.26*mass;
        for(let l=0;l<18;l++){
          const dt=l*duration/18, u=t-dt;
          if(u<0) break;
          const swirl=sin(l*2.43+i)*dt*.34;
          const radius=k*(.066+.062*mass+dt*.54)*(1+.23*sin(i*4.6+l*3.1));
          puff(x+vx*u+swirl+dt*.43,y+u*(up-4.91*u)+swirl,z+vz*u-swirl,radius,2,
            (.29+.44*mass)*(1-dt/duration)*(1-smoothstep(.52,1.73,t)),.48+.38*sin(i*7),a+l*1.72+u,seed+i+l,5);
        }
      }
    }
    for(let i=0;i<80;i++){
      const a=random()*tau,v=k*(1+random()*9), u=t/(1+.53*t);
      const px=x+cos(a)*v*u, py=y+u*(1+random()*10)-t*t*3.65, pz=z+sin(a)*v*u;
      const r=.028+random()*.071;
      if(py>.04){
        puff(px,py,pz,r,3,1-smoothstep(.25,1.44,t),1,a,0,4);
        if(t<.58 && i%3===0) {
          const streak=.042*(1-t);
          mesh.beam([px,py,pz],[px-streak*cos(a)*v,py-streak*(py-y)/Math.max(t,.05),
            pz-streak*sin(a)*v],.019,.018,0xff963c,8);
        }
      }
    }
    // Rolling fireball: fast lateral expansion, slower convection and cooling.
    for(let i=0;i<(manual?15:28);i++){
      const a=tau*random(), band=i%3, delay=.026*band+random()*.12;
      const u=max(0,t-delay), grow=1-exp(-4.7*u), drift=wind(u)*min(1.46,u*.61);
      const radius=k*(.51+random()*.65+u*.33)*grow;
      const ring=(.22+random()*.63+band*.49)*grow*k;
      const py=y+k*((.22+random()*1.14)*grow+u*(1.71-.44*band+random()*.91));
      const heat=1-smoothstep(.18+random()*.4,1.04+random()*.89,u);
      const alpha=manual ? .83*(1-smoothstep(.46,2.76,u)):.97*(1-smoothstep(1.7+random()*1.14,4.7+random()*2.6,u))*fade;
      puff(x+cos(a)*ring+drift,py,z+sin(a)*ring+drift*.29,radius,1,alpha,heat,a+.39*u,seed+i*3,5);
    }
    for(let i=0;i<26;i++){
      const a=tau*i/26, r=k*(.6+(2.6+random()*1.5)*(1-exp(-1.68*t)));
      puff(x+r*cos(a),.18+.36*t+random()*.33,z+r*sin(a),k*(.35+.73*t)*min(1,6*t),2,
        .73*(1-smoothstep(.42,2.52,t)),.96,a+t*.5,i,5);
    }
    if(wood) for(let j=0;j<52;j++){
      const v=.9+random()*2.9, a=j*2.39;
      const py=y+t*(random()*3.2-3.1*t);
      if(py>0) puff(x+cos(a)*v*t,py,z+sin(a)*v*t,.06+random()*.23,2,
        .97*(1-smoothstep(.7,1.8,t)),1,a+t,seed+j,5);
    }
    if(vehicle) {
      // Persistent smaller flames and smoke after the main charge has cooled.
      for(let j=0;j<20;j++){
        const f=(t*.35+j/20)%1;
        puff(x+f*wind(f/.35)+.44*sin(17*j),y+6.6*f,z+.47*cos(9*j)+.31*f*wind(f/.35),.6+1.24*f,1,
          (1-f*f)*.9*fade,1-smoothstep(.04,.31,f),f+j,j,5);
      }
    }
  }
  for(const event of events){
    if(event.tips){
      for(const [i,tip] of event.tips.entries()){
        const u=event.age-(i%4)*.061;
        if(u<=0) continue;
        const x=tip[0]+.5*wind(u)+u*.31*cos(i), z=tip[2]+.22*wind(u)+u*.27*sin(i);
        const y=tip[1]-3.46*u*u;
        if(y<-.1) continue;
        puff(x,y,z,.095+u*.31,2,.75*event.size*(1-smoothstep(.35,1.08,u)),1,i+u,event.seed+i,5);
        for(let j=0;j<3;j++)
          puff(x+sin(i+j)*u*.36,y-u*.26*j,z+cos(7*i+j)*u*.42,.056-j*.01,4,
            1-smoothstep(.46,1.23,u),1,0,0,6);
      }
      continue;
    }
    if(event.breath){
      for(let j=0;j<4;j++){
        const u=event.age-.052*j;
        if(u<0) continue;
        const d=.27*(1-exp(-4.1*u));
        puff(event.x+event.dx*d+wind(u)*u*.46,event.y+.29*u,event.z+event.dz*d+.16*u,
          (.048+.21*u)*event.size,2,.48*(1-smoothstep(.06,.63,u)),.98,j+u,event.seed+j,6);
      }
      continue;
    }
    if(event.spark){
      const {x,y,z,velocity:v,age:u}=event;
      puff(x,y,z,.295,0,.62*exp(-23*u),1,0,0,4);
      for(let j=0;j<6;j++){
        const tip=t=>[x+t*(v[0]+sin(j*3.1)),y+t*(v[1]+1.6*cos(j*2.7))-4.9*t*t,z+t*(v[2]+sin(j*5))];
        const q=tip(u);
        if(q[1]<0) continue;
        puff(...q,.036,3,1-smoothstep(.06,.31,u),1,0,0,4);
        if(u<.19) mesh.beam(tip(max(0,u-.024)),q,.011,.012,0xffbb4e,8);
      }
      continue;
    }
    if(!event.landing){burst(event);continue;}
    // A landing displaces snow without adding another flash or shell crater.
    const {x,y,z,age:t,size:k,seed}=event;
    for(let i=0;i<9;i++){
      const a=i*2.4+seed, d=k*(.14+(.8+.34*cos(a*3.1))*t);
      puff(x+cos(a)*d,y+.075+k*t*(1.12-.98*t),z+sin(a)*d,
        k*(.17+.54*t),2,.72*(1-smoothstep(.04,.64,t)),.94,a+t,seed+i,5);
    }
  }

  const muzzle=[state.x+3.28,2.56,APC[2]];
  const {phase:shot,spacing}=firingCycle(time);
  const damaged=state.age>=0?1:0;
  if(shot<.76 && damaged<.15){
    const f=shot%spacing;
    puff(...muzzle,.86,0,exp(-f*22),1,0,0,3);
    lights.push([...muzzle,exp(-f*26)*1.95]);
    const d=f*56;
    mesh.beam([muzzle[0]+d,2.56+d*.06,muzzle[2]],[muzzle[0]+d+1.05,2.62+d*.06,muzzle[2]],.036,.036,0xff882f,7);
  }
  for(let i=0;i<8;i++){
    const t=shot-i*.1;
    if(t>0 && t<1.6 && damaged<.15)
      puff(muzzle[0]+t*2.34,2.57+t*.71,muzzle[2]+.16*sin(i),.18+t*.53,2,
        .67*(1-smoothstep(.05,1.36,t)),1,t,i,5);
  }
  // Brief bursts along the trench. Small ice puffs read differently from
  // the sustained column of soot above the hull.
  lookouts.forEach((start,i)=>{
    const {phase,spacing}=firingCycle(time,i);
    if(phase>1.92) return;
    const end=[start[0]+5.5,.15,start[2]-(i ? .92:.43)];
    for(let j=0;j<4;j++){
      const dt=phase-j*spacing;
      if(dt<0) break;
      const along=f=>start.map((v,k)=>v+(end[k]-v)*f);
      if(dt<.15){
        puff(...start,.33,0,exp(-dt*29),1,0,0,3);
        mesh.beam(along(dt/.15),along(Math.min(1,dt/.15+.19)),.021,.021,0xff6530,7);
      }
      puff(start[0]+dt*1.56,start[1]+dt*.47,start[2],.058+.31*dt,2,
        .82*(1-smoothstep(.04,.77,dt)),.93,dt,j,5);
      const age=dt-.15;
      if(age<=0) continue;
      for(let k=0;k<6;k++){
        puff(end[0]+age*sin(k*2.4),end[1]+age*(2+sin(k*3.1))-2*age*age,
          end[2]+age*cos(k*2.4),.072+age*.42,2,.8*(1-smoothstep(.1,.81,age)),1,k,j+k,5);
      }
    }
  });
  if(!damaged){
    // Each exhaust puff starts at the tailpipe position at emission.
    for(let i=0;i<17;i++){
      const u=(time*1.04+i/17)%1, age=u/1.04;
      const {offset}=convoy(max(0,time-age));
      const x=APC[0]+offset-3.24-.94*u+.26*wind(age);
      puff(x,.85+.55*u*u,APC[2]+1.21+.18*wind(age)+.089*sin(i),.092+u*.38,2,
        .42*(1-u)*(.79+.21*sin(time*31)),.35+.46*u,i,i*91,5);
    }
  }else if(damaged && state.collapse<2.8){
    // Buoyant sparks lose their initial velocity to the same wind as soot.
    for(let i=0;i<38;i++){
      const t=(state.age+i*.83)%2.23;
      if(t>state.age) continue;
      const x=state.x+.16+.65*sin(i*41)+wind(t)*t*.65;
      const y=2.12+t*(2.5+.96*sin(i*29))-.22*t*t;
      puff(x,y,APC[2]+.56*cos(i*8)+wind(t)*.43,.021+.015*sin(i*7),3,
        (1-smoothstep(1.13,2.2,t))*(1-smoothstep(0,2.8,state.collapse)),1,0,0,4);
    }
  }
  // Wheel spray stops when the carrier brakes.
  if(time<5.4 && !damaged){
    for(let i=0;i<36;i++){
      const side=i%2?1:-1, u=(time*1.14+i/36)%1;
      puff(state.x-2.37-u*2.38,.26+u*.44,APC[2]+side*(1.22+.24*u),
        .26+u*.54,2,.52*(1-u)*(1-smoothstep(3,5.4,time)),.84,i+time,i,5);
    }
  }
  // World-relative snowfall. A small population of nearer defocused flakes
  // is deliberately sparse so the silhouette of the vehicle remains visible.
  const rng=mulberry32(835);
  for(let i=0;i<1450;i++){
    const f=(rng()+time*(.052+.046*rng()))%1;
    const x=(rng()*42+time*1.08)%42-21+.54*sin(i+time);
    const y=15*(1-f), z=42*rng()-21+.53*cos(i+time*.87);
    const depth=(x-center[0])*basis[6]+(y-center[1])*basis[7]+(z-center[2])*basis[8];
    const blur=smoothstep(.32,1.5,depth/half[1]);
    puff(x,y,z,(.017+rng()*.024)*(1+blur*2.9),4,
      .93*(1-.63*blur)*smoothstep(0,.1,f)*(1-smoothstep(.93,1,f)),1,0,0,6);
  }
  sprites.sort((a,b)=>a[10]-b[10]);
  const stream=new Float32Array(sprites.length*10);
  sprites.forEach((s,i)=>{for(let j=0;j<10;j++) stream[i*10+j]=s[j];});
  lights.sort((a,b)=>b[3]-a[3]);
  const lightData=new Float32Array(16), markData=new Float32Array(64);
  lightData.set(lights.slice(0,4).flat());
  markData.set([...marks,...scars].slice(-16).flat());
  const cloudData=new Float32Array(16);
  cloudData.set(shadows.slice(-4).flat());
  return {stream,lightData,markData,cloudData,damaged};
}
