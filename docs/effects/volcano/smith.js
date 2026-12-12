import {createSmithBalance} from "./smith-balance.js?v=3";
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
export const restingStroke = Object.freeze({lift:0, work:0, coil:0, drive:0, sweep:0, gather:0, hang:0, finish:0, plant:0});

// Each blow has its own backswing, path around the shoulder and recovery.
// All three trajectories pass through the same contact pose at age zero.
const strokes=[
  {lead:1.28, apex:.40, down:.205, recover:1.03, arc:.96, height:1, rebound:.23, body:1},
  {lead:.71, apex:.16, down:.135, recover:.62, arc:-.53, height:.56, rebound:.33, body:.48},
  {lead:1.29, apex:.47, down:.195, recover:1.12, arc:1.44, height:1.09, rebound:.115, body:1.30},
  {lead:1.06,apex:.31,down:.163,recover:.89,arc:.33,height:.82,rebound:.30,body:.79},
  {lead:.84,apex:.22,down:.141,recover:.71,arc:-.79,height:.63,rebound:.16,body:.61},
  {lead:1.21,apex:.52,down:.21,recover:1.40,arc:1.21,height:1.18,rebound:.085,body:1.35}
];
export function hammerStroke(age,strength=1,kind=0,lead=strokes[kind].lead) {
  const shape=strokes[kind];
  if(age<0)age*=shape.lead/lead;
  if(age<=-shape.lead || age>=shape.recover)return restingStroke;
  const work=smoothstep(-shape.lead,-shape.apex,age)*(1-smoothstep(.22,shape.recover,age));
  // Sink first, draw the iron behind the shoulder, then suspend its weight.
  // The hips release before the wrist, which accelerates late into contact.
  const gather=shape.body*smoothstep(-shape.lead,-shape.lead+.19,age)*(1-smoothstep(-shape.lead+.19,-shape.apex,age));
  const wind=smoothstep(-shape.lead+.15,-shape.apex,age);
  const hang=shape.body*wind*(1-smoothstep(-shape.down-.05,-.015,age));
  const down=Math.min(1,Math.max(0,1+age/shape.down));
  const rebound=smoothstep(0,.10,age)*(1-smoothstep(.11,.40,age));
  const lift=wind*(1-down*down)+shape.rebound*rebound;
  const coil=shape.body*smoothstep(-shape.lead+.04,-shape.apex-.10,age)*(1-smoothstep(-shape.down-.18,-.045,age));
  const drive=shape.body*smoothstep(-shape.down-.16,-.02,age)*(1-smoothstep(.10,shape.recover-.12,age));
  const finish=shape.body*smoothstep(0,.18,age)*(1-smoothstep(.32,shape.recover,age));
  const plant=smoothstep(-shape.down-.14,-shape.down+.02,age)*(1-smoothstep(.15,.49,age));
  const sweep=shape.arc*(wind*(1-smoothstep(-shape.down,0,age))-.55*finish);
  return {work,lift:lift*strength*shape.height,coil,drive,sweep,gather,hang,finish,plant};
}

export const BLOWS = [26.0, 28.96, 30.85, 33.38, 35.67, 37.58];
export const STROKES = [0,1,2,3,4,5];
export const BLOW_POWER = [1,.73,1.08,.94,.78,1.12];

export function forgeStroke(t,previous=t) {
  for (let i=0; i<BLOWS.length; i++) {
    const age=previous<BLOWS[i] && t>=BLOWS[i]?0:t-BLOWS[i];
    const pose=hammerStroke(age,.94+.06*Math.cos(i*1.7),STROKES[i]);
    if(pose!==restingStroke)return pose;
  }
  return restingStroke;
}

export function createSmith() {
  const palette = new Float32Array(keys.length*16);
  const joints=new Float32Array(keys.length*8), billet=new Float32Array(2);
  const ironGlow=new Float32Array(4),mouth=new Float32Array(3);
  let focusYaw,focusPitch,cloth,jaw,heatSide=0,poseVersion=0;
  let hammerRotation,tongRotation,hammerElbow;
  // Reduction in thickness, displaced length, fresh scale and exertion.
  const workpiece = new Float32Array(4);
  const detail = new Float32Array(4);
  let body, guard, nod, recoil, burn, refractory, contacts, flinches, holdTime, inspectTime;
  let hammerVX=0, hammerVZ=0, blowPower=0, glance=0, release=0;
  let hand, spare, soleWorld, billetWorld, leftBoot, rightBoot, touchCooldown, burnedSide, feltHeat;
  function renewBillet(){
    workpiece.fill(0);billet.set([.96,.79]);
  }
  function reset() {
    renewBillet();cloth=makeSpring();jaw=makeSpring();focusYaw=makeSpring();focusPitch=makeSpring();heatSide=0;
    body=createSmithBalance(); guard=makeSpring(); nod=makeSpring(); hammerVX=hammerVZ=blowPower=glance=release=0;
    recoil=burn=refractory=contacts=flinches=holdTime=inspectTime=0;
    touchCooldown=0;burnedSide=0;feltHeat=0; hand=rest.hammer[0]; spare=rest.tongs[0];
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
    if(bone2==="rightForearm")hammerElbow=elbow;
    for (const [name,a,b] of [[bone1,root,elbow],[bone2,elbow,wrist]]) {
      bind(name,a,qFromTo(sub(rest[name][1],rest[name][0]),sub(b,a)));
    }
    return wrist;
  }
  function evaluate(time, lift, kneel, work=1, stroke=restingStroke) {
    poseVersion++;
    const {coil,drive,sweep,gather,hang,finish}=stroke;
    const strain=workpiece[3];
    const breath=Math.sin(time*1.9+.43*Math.cos(.64*time)+strain*.64)*(1+.43*strain);
    const restWeight=1-work;
    const shift=Math.sin(time*1.11+.42*Math.sin(time*.7));
    const reach=.5+.5*Math.sin(time*1.65+.85*Math.sin(time*.73));
    const sinceContact=1.6-holdTime;
    const turn=holdTime>0 ? restWeight*smoothstep(.22,.74,sinceContact)*(1-smoothstep(1.09,1.58,sinceContact)) : 0;
    // After a heavy pass he brings the worked edge up to his eyes, rolls it
    // in the tongs, and sets it down before accepting another stroke.
    const inspectAge=2.65-inspectTime;
    const inspect=restWeight*(1-Math.min(1,guard.v))*smoothstep(.72,1.34,inspectAge)*
      (1-smoothstep(1.86,2.65,inspectAge));
    // The eyes pick up flying scale before the neck turns. A heat recoil
    // or an incoming backswing takes precedence over the recovery gesture.
    const free=restWeight*(1-smoothstep(.04,.64,guard.v))*(1-inspect);
    const side=Math.sin(blowPower*18);
    const effort=smoothstep(.69,.98,blowPower);
    glance=free*effort*smoothstep(.36,.76,sinceContact)*(1-smoothstep(.88,1.24,sinceContact));
    release=free*(.45+.55*strain)*smoothstep(.81,1.1,sinceContact)*(1-smoothstep(1.11,1.59,sinceContact));
    const blinkPhase=(time+.31*Math.sin(time*.67))%4.36;
    const blink=Math.exp(-((blinkPhase-.21)**2)/.0027);
    const squint=.83*effort*Math.exp(-((sinceContact-.093)**2)/.004)+
      .66*glance*Math.exp(-((sinceContact-.99)**2)/.0038);
    // Hold the breath at the apex. A sharp release at contact gives
    // way to a longer, uneven exhalation while the rib cage settles.
    const gasp=effort*smoothstep(.04,.18,sinceContact)*(1-smoothstep(.23,.66,sinceContact));
    const ribs=breath*(1-.63*work)+.74*gather+.52*hang-.81*drive-.67*gasp-.42*release;
    const tension=.12*hang+.26*drive+.11*inspect+.13*release;
    detail.set([Math.min(1,blink+recoil*.86+tension+squint),
      Math.max(0,Math.min(1.15,jaw.v)),Math.max(-1,Math.min(1,cloth.v)),ribs]);
    const sway=body.sway.v;
    const roll=.53*sway-.051*body.sway.vel;
    const hip=[body.hips.v+.044*drive-.043*coil-.07*kneel+.022*shift*restWeight,
      .865-.118*gather-.03*coil-.104*drive-.25*kneel-.062*guard.v+.006*breath,
      .024*coil-.021*drive+.68*sway+.043*shift*restWeight+.028*lift-.055*heatSide*guard.v];
    const pelvis=qEulerXYZ(.08*(.5-body.load)+.045*shift*restWeight-.62*sway,
      -.48*coil+.42*drive+.10*body.twist.v,.055*kneel+.09*coil-.11*drive);
    // Both soles are world-space constraints. Lower the pelvis if a locked
    // ankle would otherwise exceed the reach of its leg during a weight shift.
    const ankles=[add(rest.leftFoot[0],[.09,0,-.032]),add(rest.rightFoot[0],[-.13+body.rear,body.heel,.073])];
    for(const [i,side] of ["left","right"].entries()){
      const socket=qRotVec(pelvis,sub(rest[side+"Thigh"][0],rest.pelvis[0]));
      const ankle=ankles[i], reachLimit=.984*(lengths[side+"Thigh"]+lengths[side+"Shin"]);
      const dx=hip[0]+socket[0]-ankle[0],dz=hip[2]+socket[2]-ankle[2];
      hip[1]=Math.min(hip[1],ankle[1]-socket[1]+Math.sqrt(Math.max(0,reachLimit*reachLimit-dx*dx-dz*dz)));
    }
    const chestAngle=lerp(-.10-.12*reach,-.28*(1-lift),work)-.14*kneel+.055*drive+.14*coil-.15*gather+
      body.lean.v*(1-.39*drive)+.10*guard.v+.021*ribs-.048*strain*restWeight+.068*glance-.073*release+.038*inspect;
    const chest=qEulerXYZ(-.22*heatSide*guard.v-.17*hang+.12*finish+.05*shift*restWeight+roll,
      -.12*guard.v+.12*lift-.24*coil-.12*drive+.68*body.twist.v,chestAngle);
    const spine=add(hip,qRotVec(pelvis,sub(rest.chest[0],rest.pelvis[0])));
    const upper=p=>add(spine,qRotVec(chest,sub(p,rest.chest[0])));
    const hammerShoulder=upper(rest.rightArm[0]);
    hammerShoulder[0]-=.036*drive+.052*coil;
    hammerShoulder[1]+=.016*ribs+.017*glance-.037*release+.072*hang-.035*drive+.068*body.scapula.v;
    hammerShoulder[2]+=.039*body.scapula.v+.051*drive;
    bind("pelvis",hip,pelvis);
    bind("chest",spine,chest);
    bind("head",upper(rest.head[0]),qEulerXYZ(-.17*heatSide*guard.v+.09*hang-.10*inspect+.05*breath*restWeight-.118*side*glance-.67*roll+.049*release,
      .47*heatSide*guard.v-.14*shift*restWeight-.17*turn+.12*inspect+.10*finish+focusYaw.v+.4*side*glance+.079*side*release,
      chestAngle*.31-.12-.13*turn-.08*inspect-.17*hang-.12*gather+.30*nod.v+.036*breath*restWeight+focusPitch.v+.32*glance-.13*release+.038*strain*ribs));
    // The emitter keeps following the jaw throughout the breath.
    const head=index.head*16;
    for(let k=0;k<3;k++)mouth[k]=origin[k]+palette[head+k]*(.178-.004*detail[1])+
      palette[head+k+4]*(1.671-.013*detail[1])+palette[head+k+12];
    const contactLock=work*(1-smoothstep(.02,.42,lift));
    const setDown=Math.max(contactLock,stroke.plant*work);
    // Clear the heel of the anvil before lowering the head. Lead the
    // backswing with wrist extension and let the elbow follow on the return.
    const clear=smoothstep(.035,.46,work);
    const carry=1-smoothstep(.36,.97,work);
    const arc=4*work*restWeight;
    const theta=lerp(-.96+.12*shift,lift*1.93,clear)+.15*guard.v*(1-contactLock);
    let tool=qEulerXYZ(.19*sweep-.06*carry,-.31*sweep-.93*carry,
      theta+.19*hang+.12*finish+.23*arc);
    const target=[strikeLocal[0],strikeLocal[1]-.024*workpiece[0],0];
    const down=sub(target,sole);
    const wristTarget=[lerp(.18+.05*reach,down[0]-.36*lift-.088*hang,work)-.15*guard.v*(1-contactLock),
      lerp(1.02+.025*breath,down[1]+.88*lift-.09*gather+.065*finish,work)+.09*arc-.14*kneel*(1-contactLock)+.08*guard.v*(1-contactLock),
      lerp(.31+.055*shift,.26*lift+.14*sweep+.115*finish,work)+.11*arc+.085*Math.max(0,heatSide)*guard.v*(1-contactLock)];
    function protract(root,goal,max,lock){
      const offset=sub(goal,root);
      const distance=length(offset);
      if(distance>max)for(let k=0;k<3;k++)root[k]+=offset[k]*(1-max/distance)*lock;
    }
    // Keep room for the elbow throughout the rebound. The moving chest
    // used to overtake the wrist and reverse the bend plane near the hit.
    const extend=Math.sin(Math.PI*Math.min(1,lift));
    wristTarget[0]+=.21*extend*work;
    wristTarget[2]+=.074*extend*work;
    const reachX=wristTarget[0]-hammerShoulder[0];
    const clearance=.24*(1-smoothstep(.22,.48,Math.abs(wristTarget[1]-hammerShoulder[1])));
    const reserve=Math.max(0,clearance-reachX)*work;
    hammerShoulder[0]-=reserve*contactLock;
    wristTarget[0]+=reserve*(1-contactLock);
    protract(hammerShoulder,wristTarget,.981*(lengths.rightArm+lengths.rightForearm),contactLock);
    hand=chain("rightArm","rightForearm",hammerShoulder,wristTarget,
      add(hammerShoulder,[-.045-.27*hang,-.19+.075*body.elbow.v,.52+.05*sweep+.07*body.scapula.v]));
    // Ease the handle into the palm's cone of motion. Swing the whole
    // glove and tool as one piece and leave the striking face locked.
    const shaft=qRotVec(tool,[1,0,0]);
    const forearm=sub(hand,hammerElbow).map(v=>v/lengths.rightForearm);
    const cosine=forearm.reduce((sum,n,k)=>sum+n*shaft[k],0);
    const angle=Math.acos(Math.max(-1,Math.min(1,cosine)));
    const limited=Math.max(.94,Math.min(1.76,angle));
    if(angle!==limited){
      const blend=Math.tan(angle-limited)/Math.max(.001,Math.sin(angle));
      const goal=shaft.map((n,k)=>n+blend*(1-contactLock)*(forearm[k]-cosine*n));
      tool=qMul(qFromTo(shaft,goal),tool);
    }
    bind("hammer",hand,tool);hammerRotation=tool;
    soleWorld=add(origin,add(hand,qRotVec(tool,sole)));
    // Keep the blank against the table while the struck metal rings, then turn it.
    const hold=smoothstep(0,.36,holdTime);
    const handling = restWeight*(1-reach)*(1-hold);
    const follow=restWeight*hold;
    const withdraw = guard.v*(1-Math.max(contactLock,stroke.plant));
    const tongs=qEulerXYZ(.83*turn+1.08*inspect,.28*handling+.28*turn-.27*inspect,
      (-.18-.25*handling+.10*follow+.46*withdraw+.47*inspect)*(1-setDown));
    const jawTarget=[strikeLocal[0]-.08*hang-.21*turn-.13*handling+.02*follow-.34*withdraw-.30*inspect,
      .934+.085*turn+.055*handling+.36*withdraw+.29*inspect,-.105-.06*handling+.028*follow-.15*withdraw-.12*inspect-.07*Math.max(0,-heatSide)*withdraw];
    const shoulder=upper(rest.leftArm[0]), tongWrist=sub(jawTarget,qRotVec(tongs,jaws));
    shoulder[1]+=.011*ribs-.027*finish+.017*inspect;
    // A shortening and widening billet stays seated on the anvil. The
    // shoulder girdle reaches forward before the tool can slide in the grip.
    const tip=[billetFace[0],billetFace[1]-.024*workpiece[0],billetFace[2]+workpiece[1]];
    const seated=sub(target,qRotVec(tongs,tip));
    for(let k=0;k<3;k++)tongWrist[k]=lerp(tongWrist[k],seated[k],setDown);
    protract(shoulder,tongWrist,.978*(lengths.leftArm+lengths.leftForearm),setDown);
    // Reserve reach for the elbow. When the thorax leans back, slide the
    // billet towards the smith along the table instead of lifting it off.
    const delta=sub(tongWrist,shoulder), armReach=(.984-.035*hang)*(lengths.leftArm+lengths.leftForearm);
    const horizontal=Math.hypot(delta[0],delta[2]);
    const limit=Math.sqrt(Math.max(0,armReach*armReach-delta[1]*delta[1]));
    if(horizontal>limit){
      tongWrist[0]=shoulder[0]+delta[0]*limit/horizontal;
      tongWrist[2]=shoulder[2]+delta[2]*limit/horizontal;
    }
    spare=chain("leftArm","leftForearm",shoulder,tongWrist,[-.14+.09*body.elbow.v,1.02+.11*body.scapula.v,-.64]);
    bind("tongs",spare,tongs);tongRotation=tongs;
    billetWorld=add(origin,add(spare,qRotVec(tongs,tip)));
    ironGlow.set(billetWorld);
    ironGlow[3]=(.78*billet[0]+.22*billet[1])**3+.44*workpiece[2];
    for (const [i,side] of ["left","right"].entries()) {
      const thigh=side+"Thigh",shin=side+"Shin",foot=side+"Foot";
      const ankle=ankles[i];
      const root=add(hip,qRotVec(pelvis,sub(rest[thigh][0],rest.pelvis[0])));
      const planted=chain(thigh,shin,root,ankle,[.55,.50,ankle[2]*1.3]);
      bind(foot,planted,qEulerXYZ(0,0,side==="right"?-1.6*body.heel:0));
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
    inspectTime=Math.max(0,inspectTime-dt);
    const h1=gloveHeat(hand,hammerRotation,probe), h2=gloveHeat(spare,tongRotation,probe);
    const exposure=Math.max(h1.radiance,h2.radiance);
    if(exposure>.25)heatSide+=(Math.tanh(5*(h1.radiance-h2.radiance))-heatSide)*(1-Math.exp(-dt*9));
    if(h1.touch || h2.touch)heatSide=h1.touch?1:-1;
    const touchingTable=Math.abs(billetWorld[1]-7.14)<.065;
    workpiece[2]*=Math.exp(-dt*2.6);
    workpiece[3]*=Math.exp(-dt*.14);
    billet[0]=Math.max(.05,billet[0]-dt*(touchingTable?.029:.009)+dt*.052*exposure);
    billet[1]+=(billet[0]*(touchingTable?.59:.84)-billet[1])*(1-Math.exp(-dt*(touchingTable?1.5:.65)));
    stepSpring(cloth,body.twist.vel*.15+body.lean.vel*.12+heatSide*guard.v*.38+lift*.19,40,6.6,dt);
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
        nod.vel+=1.75; body.flinch(touched?1:.76,heatSide);
        flinches++; if(onEvent){
          onEvent("recoil",recoil,mouth);
        }
      }
    }
    stepSpring(guard,Math.min(1,recoil+feltHeat*.18+burn*.12),96,15,dt);
    stepSpring(nod,recoil*.7,92,11,dt);
    const exhale=1.6-holdTime;
    const pant=smoothstep(.53,.87,exhale)*(1-smoothstep(1.02,1.58,exhale));
    const air=.11+.105*Math.sin(time*1.9+.43*Math.cos(.64*time));
    const breathe=air*(.43+.64*workpiece[3])+pant*(.29+.48*workpiece[3])+.29*stroke.gather;
    const effort=blowPower*smoothstep(.0,.08,exhale)*(1-smoothstep(.13,.41,exhale));
    const open=(1-.81*stroke.work)*breathe+.72*effort+1.12*recoil+.23*stroke.drive;
    stepSpring(jaw,Math.min(1.1,open),211,23,dt);
    // Look at the moving hot end. The head follows the eyes with a short
    // delay, leaving the full startle reflex free to turn away.
    const eye=index.head*16, head=rest.head[0];
    const sight=billetWorld.map((n,k)=>n-origin[k]-palette[eye+k]*head[0]-
      palette[eye+4+k]*(head[1]+.20)-palette[eye+8+k]*head[2]-palette[eye+12+k]);
    const lateral=Math.atan2(-sight[2],Math.max(.15,sight[0]));
    const downward=Math.atan2(sight[1],Math.max(.18,Math.hypot(sight[0],sight[2])));
    const attention=(1-.81*guard.v)*(1-.55*stroke.hang);
    stepSpring(focusYaw,attention*.66*Math.max(-.55,Math.min(.55,lateral)),72,14,dt);
    stepSpring(focusPitch,attention*.64*Math.max(-.69,Math.min(.19,downward)),86,15,dt);
    const previous=soleWorld;
    let landed=false;
    for(let remaining=dt;remaining>1e-8;){
      const h=Math.min(1/120,remaining);
      landed=body.advance(h,stroke,guard.v,previous[0]-origin[0]) || landed;
      remaining-=h;
    }
    evaluate(time,lift,kneel,work,stroke);
    if(landed)onEvent?.("step",.7,rightBoot);
    if(dt>0){
      const k=1-Math.exp(-dt*26);
      hammerVX+=((soleWorld[0]-previous[0])/dt-hammerVX)*k;
      hammerVZ+=((soleWorld[2]-previous[2])/dt-hammerVZ)*k;
    }
  }
  function impact(power){
    workpiece[0]=Math.min(.46,workpiece[0]+(.045+.047*billet[0])*power*(1-workpiece[0]));
    workpiece[1]=.098*(1/Math.pow(1-workpiece[0],.46)-1);
    workpiece[2]=power;
    workpiece[3]=Math.min(1,workpiece[3]+power*.28);
    billet[0]=Math.min(1.16,billet[0]+.18*power);
    billet[1]=Math.min(1.08,billet[1]+.28*power);
    body.impulse(power,Math.tanh(hammerVX),Math.tanh(hammerVZ));
    nod.vel-=power*.60;
    jaw.vel+=power*2.27;
    holdTime=1.6;blowPower=power;
    inspectTime=power>=1.05?2.65:0;
  }
  reset();
  return {palette,joints,billet,ironGlow,workpiece,renewBillet,detail,updateBlockers,reset,tick,evaluate,impact,
    get poseVersion(){return poseVersion;},
    get burn(){return burn*burnedSide;},
    state:()=>({glance,release,workpiece:Array.from(workpiece),billetHeat:Array.from(billet),contacts,flinches,burn,guard:guard.v,step:-body.rear/.19,balance:body.state(),hammer:soleWorld,billet:billetWorld,
      grip:add(origin,hand),supportHand:add(origin,spare),feet:[leftBoot,rightBoot]})};
}
