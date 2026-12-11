import rest from "./smith-rest.json" with {type:"json"};
import {makeSpring, stepSpring, solveTwoBoneIK} from "../../src/joint-physics.js";
import {qMul, qFromTo, qRotVec, qEulerXYZ, mat4FromQT} from "../../src/joint-transforms.js";
import {lerp, smoothstep} from "../../src/gl-utils.js";

const keys = Object.keys(rest);
const index = Object.fromEntries(keys.map((name,i)=>[name,i]));
const add = (a,b) => a.map((v,i)=>v+b[i]);
const sub = (a,b) => a.map((v,i)=>v-b[i]);
const length = v => Math.hypot(...v);
const lengths = Object.fromEntries(keys.map(name=>[name,length(sub(rest[name][1],rest[name][0]))]));
const origin = [-.42,6.20,0], strikeLocal = [1.04,.946,0];
const sole = [.53,-.085,0];
const jaws = [.31,-.04,0], billetFace = [.31,-.028,.105];
export const SMITH_ORIGIN = origin;
export const restingStroke = Object.freeze({lift:0, work:0, coil:0, drive:0, sweep:0});

// Each blow has its own backswing, path around the shoulder and recovery.
// All three trajectories pass through the same contact pose at age zero.
const strokes=[
  {lead:1.04, apex:.25, down:.22, recover:.93, arc:.95, height:1, rebound:.20},
  {lead:.71, apex:.18, down:.155, recover:.64, arc:-.48, height:.60, rebound:.32},
  {lead:1.19, apex:.29, down:.255, recover:1.05, arc:1.49, height:1.04, rebound:.13}
];
export function hammerStroke(age,strength=1,kind=0,lead=strokes[kind].lead) {
  const shape=strokes[kind];
  if(age<0)age*=shape.lead/lead;
  if(age<=-shape.lead || age>=shape.recover)return restingStroke;
  const work=smoothstep(-shape.lead,-shape.apex,age)*(1-smoothstep(.18,shape.recover,age));
  const wind=smoothstep(-shape.lead+.10,-shape.apex,age);
  // Accelerate the tool through the bottom of its arc; let it ring up once.
  const down=Math.min(1,Math.max(0,1+age/shape.down));
  const lift=wind*(1-down*down)+shape.rebound*smoothstep(0,.115,age)*(1-smoothstep(.13,.43,age));
  const coil=smoothstep(-shape.lead,-shape.apex-.08,age)*(1-smoothstep(-shape.apex-.08,-.035,age));
  const drive=smoothstep(-shape.down-.06,-.015,age)*(1-smoothstep(.08,shape.recover-.08,age));
  const sweep=shape.arc*(coil-.46*smoothstep(.03,.20,age)*(1-smoothstep(.21,shape.recover,age)));
  return {work,lift:lift*strength*shape.height,coil,drive,sweep};
}

export function createSmith() {
  const palette = new Float32Array(keys.length*16);
  const joints=new Float32Array(keys.length*8), billet=new Float32Array(2);
  let cloth,heatSide=0;
  let hammerRotation,tongRotation;
  const detail = new Float32Array(4);
  let balance, guard, nod, step, recoil, burn, refractory, contacts, flinches, stepping, holdTime;
  let hand, spare, soleWorld, billetWorld, leftBoot, rightBoot, touchCooldown, burnedSide, feltHeat;
  function reset() {
    cloth=makeSpring();heatSide=0;billet.set([.96,.79]);
    balance=makeSpring(); guard=makeSpring(); nod=makeSpring(); step=makeSpring();
    recoil=burn=refractory=contacts=flinches=holdTime=0;
    touchCooldown=0;burnedSide=0;feltHeat=0;stepping=false; hand=rest.hammer[0]; spare=rest.tongs[0];
    evaluate(0,0,0,0);
  }
  const shapes=[["chest",.19,.225],["head",.127,.135],["leftArm",.094,.071],
    ["leftForearm",.072,.053],["rightArm",.094,.071],["rightForearm",.072,.053],
    ["pelvis",.17,.18],["leftThigh",.123,.081],["rightThigh",.123,.081],
    ["leftShin",.084,.062],["rightShin",.084,.062],["hammer",.023,.053]];
  const blockers=new Float32Array(8*shapes.length);
  function bind(name, position, rotation) {
    const translation=sub(position,qRotVec(rotation,rest[name][0]));
    const dual=qMul([...translation,0],rotation);
    const o=index[name]*8; joints.set(rotation,o);
    for(let i=0;i<4;i++)joints[o+4+i]=dual[i]*.5;
    palette.set(mat4FromQT(rotation,translation),index[name]*16);
  }
  function updateBlockers(){
    for(let j=0;j<shapes.length;j++){
      const [name,r0,r1]=shapes[j],base=index[name]*16;
      for(let end=0;end<2;end++){
        const [x,y,z]=rest[name][end],off=j*8+4*end;
        for(let k=0;k<3;k++)blockers[off+k]=origin[k]+palette[base+k]*x+
          palette[base+4+k]*y+palette[base+8+k]*z+palette[base+12+k];
        blockers[off+3]=end?r1:r0;
      }
    }
    return blockers;
  }
  function chain(bone1,bone2,root,target,pole) {
    const {elbow,wrist}=solveTwoBoneIK(root,target,pole,lengths[bone1], lengths[bone2]);
    for (const [name,a,b] of [[bone1,root,elbow],[bone2,elbow,wrist]]) {
      bind(name,a,qFromTo(sub(rest[name][1],rest[name][0]),sub(b,a)));
    }
    return wrist;
  }
  function evaluate(time, lift, kneel, work=1, stroke=restingStroke) {
    const {coil,drive,sweep}=stroke;
    const breath=Math.sin(time*1.9);
    const restWeight=1-work;
    const shift=Math.sin(time*1.11+.42*Math.sin(time*.7));
    const reach=.5+.5*Math.sin(time*1.65+.85*Math.sin(time*.73));
    const sinceContact=1.6-holdTime;
    const turn=holdTime>0 ? restWeight*smoothstep(.22,.74,sinceContact)*(1-smoothstep(1.09,1.58,sinceContact)) : 0;
    const blinkPhase=(time+.31*Math.sin(time*.67))%4.36;
    const blink=Math.exp(-((blinkPhase-.21)**2)/.0027);
    detail.set([Math.min(1,blink+recoil*.86),recoil*.87+(breath+1)*.064,
      Math.max(-1,Math.min(1,cloth.v)),breath]);
    const hip=[.115*drive-.094*coil-.07*kneel-.075*guard.v+.029*shift*restWeight,.87-.063*coil-.09*drive-.25*kneel-.047*guard.v+.006*breath,
      .045*balance.v+.088*coil-.082*drive+.052*shift*restWeight+.048*lift-.035*heatSide*guard.v];
    const pelvis=qEulerXYZ(.025*balance.v+.048*shift*restWeight,.08*lift-.31*coil+.19*drive,.035*kneel+.11*coil-.12*drive);
    const chestAngle=lerp(-.10-.12*reach,-.31*(1-lift),work)-.14*kneel-.21*drive+.12*coil+.23*guard.v+.07*balance.v+.011*breath;
    const chest=qEulerXYZ(-.13*heatSide*guard.v+.045*shift*restWeight,-.12*guard.v+.18*lift-.44*coil+.32*drive,chestAngle);
    const spine=add(hip,qRotVec(pelvis,sub(rest.chest[0],rest.pelvis[0])));
    const upper=p=>add(spine,qRotVec(chest,sub(p,rest.chest[0])));
    const hammerShoulder=upper(rest.rightArm[0]);
    hammerShoulder[0]+=.052*drive-.032*coil;
    hammerShoulder[1]+=.063*coil-.034*drive;
    bind("pelvis",hip,pelvis);
    bind("chest",spine,chest);
    bind("head",upper(rest.head[0]),qEulerXYZ(-.10*guard.v,.29*guard.v-.17*shift*restWeight-.26*turn,
      chestAngle*.69-.19-.18*turn-.14*coil-.13*reach*restWeight+.20*nod.v));
    const contactLock=work*Math.max(0,1-lift*7);
    const theta=lerp(-.96+.12*shift,lift*1.78,work)+.13*guard.v*(1-contactLock);
    const tool=qEulerXYZ(.32*sweep,-.44*sweep,theta+.18*coil);
    const down=sub(strikeLocal,sole);
    const wristTarget=[lerp(.18+.05*reach,down[0]-.43*lift-.13*coil,work)-.15*guard.v*(1-contactLock),
      lerp(1.02+.025*breath,down[1]+.81*lift,work)-.14*kneel+.08*guard.v*(1-contactLock),
      lerp(.31+.055*shift,.19*lift+.23*sweep,work)+.085*Math.max(0,heatSide)*guard.v*(1-contactLock)];
    hand=chain("rightArm","rightForearm",hammerShoulder,wristTarget,[-.14-.25*coil+.31*drive,1.04+.30*coil,.61+.17*sweep+.10*shift*restWeight]);
    bind("hammer",hand,tool);hammerRotation=tool;
    soleWorld=add(origin,add(hand,qRotVec(tool,sole)));
    // Keep the blank against the table while the struck metal rings, then turn it.
    const hold=smoothstep(0,.36,holdTime);
    const handling = restWeight*(1-reach)*(1-hold);
    const follow=restWeight*hold;
    const withdraw = guard.v*(1-contactLock);
    const tongs=qEulerXYZ(.83*turn,.28*handling+.28*turn,-.18-.25*handling+.10*follow+.46*withdraw);
    const jawTarget=[strikeLocal[0]-.21*turn-.13*handling+.02*follow-.34*withdraw,
      .934+.085*turn+.055*handling+.36*withdraw,-.105-.06*handling+.028*follow-.15*withdraw-.07*Math.max(0,-heatSide)*withdraw];
    spare=chain("leftArm","leftForearm",upper(rest.leftArm[0]),sub(jawTarget,qRotVec(tongs,jaws)),
      [-.14,1.02,-.64]);
    bind("tongs",spare,tongs);tongRotation=tongs;
    billetWorld=add(origin,add(spare,qRotVec(tongs,billetFace)));
    for (const side of ["left","right"]) {
      const thigh=side+"Thigh",shin=side+"Shin",foot=side+"Foot";
      const ankle=rest[foot][0].slice();
      ankle[0]+=side==="right"?-.13:.09;
      ankle[2]+=side==="right"?.073:-.032;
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
  // The heel of the palm and curled fingers occupy different heights when
  // the tongs roll. Probe both in the same rigid frame as the rendered glove.
  function gloveHeat(wrist,rotation,probe){
    const base=add(origin,wrist);
    const palm=probe(add(base,qRotVec(rotation,[.004,-.006,0])),.056);
    const fingers=probe(add(base,qRotVec(rotation,[.052,-.043,0])),.039);
    return {radiance:Math.max(palm.radiance,fingers.radiance), touch:palm.touch||fingers.touch};
  }
  function tick(dt,time,lift,kneel,probe,onEvent,work=1,stroke=restingStroke) {
    holdTime=Math.max(0,holdTime-dt);
    const h1=gloveHeat(hand,hammerRotation,probe), h2=gloveHeat(spare,tongRotation,probe);
    const exposure=Math.max(h1.radiance,h2.radiance);
    if(exposure>.25)heatSide+=(Math.tanh(5*(h1.radiance-h2.radiance))-heatSide)*(1-Math.exp(-dt*9));
    if(h1.touch || h2.touch)heatSide=h1.touch?1:-1;
    const touchingTable=Math.abs(billetWorld[1]-7.14)<.065;
    billet[0]=Math.max(.05,billet[0]-dt*(touchingTable?.027:.012)+dt*.052*exposure);
    billet[1]+=(billet[0]*(touchingTable?.59:.84)-billet[1])*(1-Math.exp(-dt*(touchingTable?1.5:.65)));
    stepSpring(cloth,balance.vel*.29+heatSide*guard.v*.38+lift*.19,40,6.6,dt);
    feltHeat+=(exposure-feltHeat)*(1-Math.exp(-dt*5.2));
    refractory=Math.max(0,refractory-dt);
    recoil=Math.max(0,recoil-dt*1.32);
    burn=Math.max(0,burn-dt*.077);
    touchCooldown=Math.max(0,touchCooldown-dt);
    const touched=touchCooldown===0 && (h1.touch || h2.touch);
    if(touched) {
      contacts++; burn=Math.min(1,burn+.65); touchCooldown=.9; burnedSide=h1.touch?1:-1;
    }
    if (touched || (!refractory && feltHeat>.76)) {
      // A bead can arrive while the smith is already pulling away from its heat.
      // Deepen that movement without firing a second breath on the same recoil.
      const alreadyRecoiling=refractory>0 && recoil>.48;
      recoil=touched?1:.73;
      guard.vel+=alreadyRecoiling?.75:touched?2.3:1.55;
      refractory=touched?1.15: .62;
      if (!alreadyRecoiling) {
        nod.vel+=1.75; balance.vel+=1.22;
        flinches++; if(onEvent){
          const head=index.head*16,[x,y,z]=rest.head[1];
          onEvent("recoil",recoil,origin.map((v,k)=>v+palette[head+k]*x+palette[head+k+4]*y+palette[head+k+8]*z+palette[head+k+12]));
        }
      }
    }
    stepSpring(guard,Math.min(1,recoil+feltHeat*.18+burn*.12),96,15,dt);
    stepSpring(nod,recoil*.7,92,11,dt);
    stepSpring(balance,recoil*.94,58,8,dt);
    stepSpring(step,Math.min(1,recoil*1.42),43,8,dt);
    if(!stepping && step.v>.59) {stepping=true; onEvent?.("step",.7,rightBoot);}
    if(step.v<.16) stepping=false;
    evaluate(time,lift,kneel,work,stroke);
  }
  reset();
  return {palette,joints,billet,detail,updateBlockers,reset,tick,evaluate, impact(power){billet[0]=Math.min(1.16,billet[0]+.18*power);billet[1]=Math.min(1.08,billet[1]+.28*power);balance.vel-=power*.81;nod.vel-=power*.60;holdTime=1.6;},
    get burn(){return burn*burnedSide;},
    state:()=>({billetHeat:Array.from(billet),contacts,flinches,burn,guard:guard.v,step:step.v,hammer:soleWorld,billet:billetWorld,
      grip:add(origin,hand),supportHand:add(origin,spare),feet:[leftBoot,rightBoot]})};
}
