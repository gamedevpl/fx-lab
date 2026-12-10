import rest from "./smith-rest.json" with {type:"json"};
import {makeSpring, stepSpring, solveTwoBoneIK} from "../../src/joint-physics.js";
import {qFromTo, qRotVec, qEulerXYZ, mat4FromQT} from "../../src/joint-transforms.js";

const keys = Object.keys(rest);
const index = Object.fromEntries(keys.map((name,i)=>[name,i]));
const add = (a,b) => a.map((v,i)=>v+b[i]);
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const length = v => Math.hypot(...v);
const lengths = Object.fromEntries(keys.map(name=>[name,length(sub(rest[name][1],rest[name][0]))]));
const origin = [-.42,6.20,0], strikeLocal = [1.04,.922,0];
const sole = [.53,-.085,0];
export const SMITH_ORIGIN = origin;

export function createSmith() {
  const palette = new Float32Array(keys.length*16);
  const detail = new Float32Array(4);
  let balance, guard, nod, step, recoil, burn, refractory, contacts, flinches, stepping;
  let hand, spare, soleWorld, leftBoot, rightBoot, touchCooldown, burnedSide, feltHeat;
  function reset() {
    balance=makeSpring(); guard=makeSpring(); nod=makeSpring(); step=makeSpring();
    recoil=burn=refractory=contacts=flinches=0;
    touchCooldown=0;burnedSide=0;feltHeat=0;stepping=false; hand=rest.hammer[0]; spare=rest.tongs[0];
    evaluate(0,.15,0);
  }
  function bind(name, position, rotation) {
    const translation=sub(position,qRotVec(rotation,rest[name][0]));
    palette.set(mat4FromQT(rotation,translation),index[name]*16);
  }
  function chain(bone1,bone2,root,target,pole) {
    const {elbow,wrist}=solveTwoBoneIK(root,target,pole,lengths[bone1], lengths[bone2]);
    for (const [name,a,b] of [[bone1,root,elbow],[bone2,elbow,wrist]]) {
      bind(name,a,qFromTo(sub(rest[name][1],rest[name][0]),sub(b,a)));
    }
    return wrist;
  }
  function evaluate(time, lift, kneel) {
    const breath=Math.sin(time*1.9);
    const blinkPhase=(time+.31*Math.sin(time*.67))%4.36;
    const blink=Math.exp(-((blinkPhase-.21)**2)/.0027);
    detail.set([Math.min(1,blink+recoil*.86),recoil*.87+(breath+1)*.064,
      Math.max(-1,Math.min(1,balance.vel*.32)),breath]);
    const hip=[-.07*kneel-.075*guard.v,.87-.315*kneel-.047*guard.v+.006*breath,.045*balance.v];
    const pelvis=qEulerXYZ(.025*balance.v,0,.035*kneel);
    const chestAngle=-.31*(1-lift)-.12*kneel+.23*guard.v+.07*balance.v+.011*breath;
    const chest=qEulerXYZ(-.09*guard.v,-.12*guard.v,chestAngle);
    const spine=add(hip,qRotVec(pelvis,sub(rest.chest[0],rest.pelvis[0])));
    const upper=p=>add(spine,qRotVec(chest,sub(p,rest.chest[0])));
    bind("pelvis",hip,pelvis);
    bind("chest",spine,chest);
    bind("head",upper(rest.head[0]),qEulerXYZ(-.10*guard.v,.29*guard.v,chestAngle-.13+.20*nod.v));
    const contactLock=Math.max(0,1-lift*7);
    const theta=lift*1.89+.13*guard.v*(1-contactLock);
    const tool=qEulerXYZ(0,0,theta);
    const down=sub(strikeLocal,sole);
    const wristTarget=[down[0]-.58*lift-.15*guard.v*(1-contactLock),
      down[1]+.87*lift-.13*kneel+.08*guard.v*(1-contactLock),.14*lift];
    hand=chain("rightArm","rightForearm",upper(rest.rightArm[0]),wristTarget,[.02,1.05,.74]);
    bind("hammer",hand,tool);
    soleWorld=add(origin,add(hand,qRotVec(tool,sole)));
    spare=chain("leftArm","leftForearm",upper(rest.leftArm[0]),
      [.78-.04*lift-.34*guard.v,.984+.38*guard.v-.12*kneel,-.080-.15*guard.v],
      [-.14,1.02,-.64]);
    bind("tongs",spare,qEulerXYZ(0,-.11,-.16+.63*guard.v));
    for (const side of ["left","right"]) {
      const thigh=side+"Thigh",shin=side+"Shin",foot=side+"Foot";
      const ankle=rest[foot][0].slice();
      if(side==="right") {
        ankle[0]-=.21*step.v;
        ankle[1]+=.063*Math.sin(Math.PI*Math.min(1,Math.max(0,step.v)));
      }
      const root=add(hip,qRotVec(pelvis,sub(rest[thigh][0],rest.pelvis[0])));
      const planted=chain(thigh,shin,root,ankle,[.55,.50,ankle[2]*1.3]);
      bind(foot,planted,qEulerXYZ(0,0,0));
      if(side==="right") rightBoot=add(origin,planted); else leftBoot=add(origin,planted);
    }
  }
  function tick(dt,time,lift,kneel,probe,onEvent) {
    const h1=probe(add(origin,hand)), h2=probe(add(add(origin,spare),[.043,-.021,0]));
    const exposure=Math.max(h1.radiance,h2.radiance);
    feltHeat+=(exposure-feltHeat)*(1-Math.exp(-dt*5.2));
    refractory=Math.max(0,refractory-dt);
    recoil=Math.max(0,recoil-dt*1.32);
    burn=Math.max(0,burn-dt*.077);
    touchCooldown=Math.max(0,touchCooldown-dt);
    const touched=touchCooldown===0 && (h1.touch || h2.touch);
    if (touched || (!refractory && feltHeat>.76)) {
      if(touched) {contacts++;burn=Math.min(1,burn+.65);touchCooldown=.9;burnedSide=h1.touch?1:-1;}
      recoil=touched?1:.73;
      guard.vel+=touched?2.3:1.55; nod.vel+=1.75; balance.vel+=1.22;
      refractory=touched?1.15: .62;
      flinches++; onEvent?.("recoil",recoil);
    }
    stepSpring(guard,Math.min(1,recoil+feltHeat*.18+burn*.12),96,15,dt);
    stepSpring(nod,recoil*.7,92,11,dt);
    stepSpring(balance,recoil*.94,58,8,dt);
    stepSpring(step,Math.min(1,recoil*1.42),43,8,dt);
    if(!stepping && step.v>.59) {stepping=true; onEvent?.("step",.7);}
    if(step.v<.16) stepping=false;
    evaluate(time,lift,kneel);
  }
  reset();
  return {palette,detail,reset,tick,evaluate, impact(power){balance.vel-=power*.81;nod.vel-=power*.60;},
    get burn(){return burn*burnedSide;},
    state:()=>({contacts,flinches,burn,guard:guard.v,step:step.v,hammer:soleWorld,
      grip:add(origin,hand),supportHand:add(origin,spare),feet:[leftBoot,rightBoot]})};
}
