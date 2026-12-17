import { smoothstep } from "../../src/gl-utils.js";
import { APC, gate } from "./geometry.js";
import { STEP, response, pose, length, sub, solveJoint } from "./squad.js";

const {abs, atan2, cos, sin, hypot, min, max, round} = Math;
const span=12, row=span*2+1, cell=.46, middle=span*row+span;
const moves=[-1,1,-row,row,-row-1,-row+1,row-1,row+1];
const dist=(a,b)=>hypot(a.x-b.x,a.z-b.z);
const approach=(a,b,step)=>a+max(-step,min(step,b-a));
const direction=(a,b)=>atan2(a.z-b.z,b.x-a.x);
const coverTypes=new Set(["bags","wall","barrier","crate","tree","fir","shelter"]);
const heavy=new Set(["wheel","turret","frame","armour"]);

// A small local flood from the soldier's actual landing spot. Search once
// per order, then steer along the path until the terrain changes again.
function route(unit,battle,state,buddy){
  const count=row*row, parent=new Int16Array(count).fill(-1);
  const height=new Float32Array(count), obstacle=new Float32Array(count);
  const queue=new Int16Array(count);
  const X=i=>unit.x+(i%row-span)*cell, Z=i=>unit.z+(Math.floor(i/row)-span)*cell;
  function block(x,z,rx,rz,h){
    if(abs(x-unit.x)>span*cell+rx || abs(z-unit.z)>span*cell+rz) return;
    const cx=(x-unit.x)/cell+span,cz=(z-unit.z)/cell+span;
    for(let j=max(0,Math.ceil(cz-rz/cell));j<=min(row-1,cz+rz/cell);j++){
      for(let i=max(0,Math.ceil(cx-rx/cell));i<=min(row-1,cx+rx/cell);i++){
        const k=i+j*row;
        obstacle[k]=max(obstacle[k],h);
      }
    }
  }
  if(!state.sections.size){
    block(state.x,APC[2],3.64,1.81,state.age<0?1.9:.1);
    if(state.ramp) block(state.x+gate.x-.66,APC[2],1.05,1.14,.1);
  }else for(let i=0;i<8;i++){
    if(!state.sections.has(i)) block(state.x-2.25+1.5*(i>>1),APC[2]+(i%2?.72:-.72),1.02,1.03,.86);
  }
  for(const p of battle.cover){
    if(battle.broken.has(p.id)) continue;
    const {lower:a,upper:b}=p.box;
    const tree=p.type==="fir" || p.type==="tree";
    block((a[0]+b[0])/2,(a[2]+b[2])/2,tree?.48:(b[0]-a[0])/2+.22,tree?.48:(b[2]-a[2])/2+.22,max(.36,b[1]));
  }
  for(const p of battle.pieces){
    const [x,y,z]=p.center;
    if(p.hinge && p.angle>.8){
      for(let h=0;h<p.height;h+=.4) block(x-h*p.axis[2],z+h*p.axis[0],.44,.44,.47);
    }else if(heavy.has(p.type) && y<1.35){
      const size=p.type==="turret"?1.07:p.type==="wheel"?.82:.61;
      block(x,z,size,size,.6);
    }
  }
  const fire=unit.threat, before=dist(unit,fire);
  const occupied=[];
  for(const other of battle.orders.values()){
    if(other!==unit && other.goal) occupied.push(other.goal);
  }
  const origin=unit.z<APC[2]?-1:1;
  let head=0,tail=1,best=middle,score=-Infinity;
  queue[0]=middle; parent[middle]=middle;
  height[middle]=battle.floor(unit.x,unit.z);
  while(head<tail){
    const p=queue[head++],x=X(p),z=Z(p),dx=x-fire.x,dz=z-fire.z;
    const range=max(.01,hypot(dx,dz)), travel=hypot(x-unit.x,z-unit.z);
    const col=p%row;
    if(p!==middle && (buddy || travel>=1.55)){
      let shade=0;
      // Prefer an intervening object or a bank above the kneeling chest.
      for(let k=1;k<=4;k++){
        const sx=round(k*dx/range), sz=round(k*dz/range), q=p-sx-sz*row;
        if(q<0 || q>=count || col-sx<0 || col-sx>=row) break;
        shade=max(shade,obstacle[q],battle.floor(X(q),Z(q))-height[p]);
      }
      let value=min(1.35,shade)*2.65+.76*min(2.94,range-before)-.36*travel;
      if(abs(x)>14 || abs(z)>13) value-=3;
      if(state.age>=0 && abs(x-state.x)<4.3 && abs(z-APC[2])<2.2) value-=2.6;
      if(unit.retreat) value+=min(3.92,range-before)*.65;
      value+=.19*min(3,(z-unit.z)*origin)+.16*sin(p*3.1+unit.id*13);
      if(buddy) value=-abs(hypot(x-buddy[0],z-buddy[2])-.63)*6-.14*travel;
      for(const slot of occupied) value-=max(0,1.38-hypot(x-slot.x,z-slot.z))*4;
      if(value>score){best=p;score=value;}
    }
    for(const delta of moves){
      const i=p+delta;
      if(i<0 || i>=count || abs(i%row-col)>1 || parent[i]!==-1 || obstacle[i]) continue;
      if(abs(delta)===row+1 || abs(delta)===row-1){
        if(obstacle[p+Math.sign(delta)*row] || obstacle[p+delta-Math.sign(delta)*row]) continue;
      }
      const y=battle.floor(X(i),Z(i));
      if(y-height[p]>.51 || height[p]-y>.86) continue;
      if(hypot(X(i)-fire.x,Z(i)-fire.z)<min(before-.25,1.82)) continue;
      parent[i]=p; height[i]=y; queue[tail++]=i;
    }
  }
  const path=[];
  for(let i=best;i!==middle;i=parent[i]) path.push({x:X(i),z:Z(i)});
  unit.path=path;
  unit.goal=path[0];
  unit.revision=battle.ground.revision;
  unit.broken=battle.broken.size;
  unit.turns++;
}

// Only an explosion or a fall transfers a person off the march route.
// In particular, never turn across someone else still coming down the ramp.
export function order(battle,actor,point,start,force){
  if(actor.aboard || actor.onRamp) return;
  const {id,x,z,dir,kneel,phase,pace}=actor;
  const old=battle.orders.get(id);
  battle.orders.set(id,{id,x,z,dir,kneel,phase,pace,speed:pace*1.83,
    threat:{x:point[0],z:point[2]},start,force,turns:old?.turns||0,
    mode:"brace",retreat:force>.73 && id%3!==0,aid:0,stall:0,
    trip:id>=2 && force>.59 && pace>.35 && id%3!==0,stumble:0});
}

export function assignBuddy(battle,t){
  // One nearby survivor may turn back once the immediate danger passes.
  for(const [id,body] of battle.bodies){
    if(body.damage!==1 || body.assigned || t-body.since<.61 || t-body.since>.71) continue;
    const [x,,z]=body.joints[0];
    let choice, best=5.8;
    for(const u of battle.orders.values()){
      if(u.id<2 || u.buddy!=null || battle.bodies.has(u.id)) continue;
      const d=hypot(u.x-x,u.z-z);
      if(d<best){best=d;choice=u;}
    }
    if(choice){
      choice.buddy=id;
      choice.check=t+.12;
      choice.arrived=null;
      choice.replan=choice.check;
      body.assigned=true;
      return;
    }
  }
}

// A glancing impact can be survived. Drive the same released skeleton
// back to a planted kneel before giving locomotion control of the feet.
export function recover(battle,id,body,t){
  if(body.damage!==1) return;
  if(body.assigned){
    // Meet the helper's hand with the nearer wrist. A fresh impact can
    // interrupt the reach at any point in the recovery.
    const helper=[...battle.orders.values()].find(u=>u.buddy===id && u.aid>.25);
    if(helper){
      const actor={...helper,base:battle.floor(helper.x,helper.z),floor:battle.floor};
      const hand=pose(actor,battle.flinches.get(helper.id),t)[8];
      const i=body.hand??=(length(sub(hand,body.joints[6]))<length(sub(hand,body.joints[12]))?8:14);
      const wrist=body.joints[i], shoulder=body.joints[i-2], delta=sub(hand,shoulder);
      const limit=min(1,.574/max(.001,length(delta)));
      for(let k=0;k<3;k++){
        wrist[k]+=(shoulder[k]+limit*delta[k]-wrist[k])*.35*helper.aid;
        body.previous[i][k]=wrist[k];
      }
      const elbow=solveJoint(shoulder,wrist,[0,-1,.3],.301,.28);
      for(let k=0;k<3;k++){
        body.joints[i-1][k]=body.previous[i-1][k]=elbow[k];
      }
    }
  }
  if(!body.recover) return;
  const age=t-body.since;
  if(age<(body.assigned ? 2.64:1.22) || body.air<.94) return;
  const [x,y,z]=body.joints[0];
  if(!body.rise){
    if(y-battle.floor(x,z)>.46 || length(sub(body.previous[0],body.joints[0]))>.046) return;
    const a=body.joints[1];
    body.rise={x,z,dir:atan2(z-a[2],a[0]-x),id,pace:0,phase:0,kneel:1,start:t,floor:battle.floor};
  }
  const anchor=body.rise;
  const u=smoothstep(0,.99,t-anchor.start);
  anchor.base=battle.floor(anchor.x,anchor.z);
  anchor.stumble=1-smoothstep(.22,.85,u);
  const target=pose(anchor);
  for(let i=0;i<target.length;i++){
    const gain=u*(i===5 || i===11 ? .43:.19)+u**8*.81;
    const joint=body.joints[i];
    for(let k=0;k<3;k++){
      joint[k]+=(target[i][k]-joint[k])*min(1,gain);
      body.previous[i][k]=joint[k];
    }
  }
  if(u===1){
    battle.bodies.delete(id);
    battle.support.delete(id);
    order(battle,anchor,body.threat,t,.47);
  }
}

function nextToHit(u,battle){
  const at=battle.lastImpact?.point;
  return at && [u,u.goal].some(p=>p && hypot(p.x-at[0],p.z-at[2])<5.4);
}

export function stepOrders(battle,state,t,people){
  for(const u of battle.orders.values()){
    const age=t-u.start;
    const flinch=response(battle.flinches.get(u.id),t);
    const body=battle.bodies.get(u.buddy);
    const ally=body?.damage===1?body.joints[1]:null;
    const timeToLeave=u.arrived!=null && t-u.arrived>1.84;
    if(u.buddy!=null && (!ally || timeToLeave || t-u.check>5.5)){
      u.buddy=null;u.arrived=null;u.path=null;
    }
    const help=u.buddy!=null;
    u.stumble=u.trip?smoothstep(.07,.31,age)*(1-smoothstep(.39,.91,age)):0;
    const wait=age<.17+u.force*.39 || (help && t<u.check) || u.stumble>.25;
    if(!wait && (!u.path || ((u.revision!==battle.ground.revision || u.broken!==battle.broken.size) && nextToHit(u,battle)) ||
      (help && t>=u.replan && !u.arrived) || u.stall>.39)){
      route(u,battle,state,help?ally:null);
      u.stall=0;
      if(help) u.replan=t+.48;
    }
    if(u.path?.length && dist(u,u.path.at(-1))<.147) u.path.pop();
    const next=u.path?.at(-1);
    const stopped=!next || wait;
    // Once contact is made, keep the grip while the casualty rolls.
    const near=help && hypot(ally[0]-u.x,ally[2]-u.z)<(u.arrived!=null ? 1.41 : next ? .823 : 1.05);
    if(near && !wait) u.arrived??=t;
    u.mode=wait?(u.stumble>.18?"stumble":"brace"):near?"assist":next?(help?"return":u.retreat?"retreat":"move"):"cover";
    u.aid=approach(u.aid,near && !wait?1:0,STEP*3.6);
    if(near) u.reach=ally.slice();
    const resting=(!wait && stopped) || near;
    const target=resting?(help?{x:ally[0],z:ally[2]}:u.threat):next;
    const speed=stopped || near?0:(help?2.54:1.98+.33*sin(8.42*u.id))*(1-.82*flinch);
    u.speed=approach(u.speed,speed,STEP*(stopped?9:5));
    const turn=target?direction(u,target):u.dir;
    const a=atan2(sin(turn-u.dir),cos(turn-u.dir));
    u.dir+=max(-.069,min(.069,a));
    u.kneel=approach(u.kneel,resting?.91+.08*sin(t*3+u.id):0,STEP*2.7);
    const step=stopped || near?0:u.speed*STEP*max(.16,cos(a));
    let dx=step*cos(u.dir),dz=-step*sin(u.dir);
    if(step>0){
      for(const p of people){
        if(p.id===u.id || p.aboard || battle.bodies.has(p.id)) continue;
        const d=dist(u,p);
        if(d<.71 && d>.001){
          const w=(.71-d)*step*2.1/d;
          dx+=w*(u.x-p.x);dz+=w*(u.z-p.z);
        }
      }
      const x=u.x+dx,z=u.z+dz;
      const underHull=state.sections.size<8 && abs(x-state.x)<3.42 && abs(z-APC[2])<1.58;
      if(underHull || battle.floor(x,z)-battle.floor(u.x,u.z)>.17){
        u.stall+=STEP;dx=0;dz=0;
      }
    }
    u.x+=dx;u.z+=dz;
    u.pace=approach(u.pace,min(1,hypot(dx,dz)/STEP/1.94),STEP*6);
    u.phase+=hypot(dx,dz)*Math.PI/.781+STEP*(1-u.pace)*1.12;
    u.scan=(resting?.51:.23)*sin(t*2.32+u.id*7.35);
  }
}

export function coverProps(props){return props.filter(p=>coverTypes.has(p.type));}
