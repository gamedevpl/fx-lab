import { mulberry32, norm3, smoothstep } from "../../src/gl-utils.js";
import { batch, carrier, fittings, APC, axles, bay, trench } from "./geometry.js";
import { convoy, HIT, LENGTH } from "./sequence.js";
import { strikes, barrage } from "./effects.js";
import { squad, stepSupport, pose, response, drawTrooper, looseKit, release, kick, fall, STEP, sub, length } from "./squad.js";
import { bounds, distanceToBox, trace, append, breakProp, rigid, solidMesh, fling, advancePiece, fracture, ricochet } from "./solids.js";

import { coverProps, order, assignBuddy, recover, stepOrders } from "./tactics.js";

const {abs,min,max,hypot}=Math;
const resistance={floor:1.04,wall:1.46,bags:2.16,barrier:2.07,crate:2.36,shelter:1.52,
  wire:2.65,tree:1.38,fir:1.26,brush:2.52,scree:.78};

function hullBox(x){
  return {lower:[x-3.18,.19,APC[2]-1.42],upper:[x+3.19,2.13,APC[2]+1.42]};
}
function radial(pos,point,id) {
  const x=pos[0]-point[0],z=pos[2]-point[2];
  return hypot(x,z)<.28?[Math.cos(id*2.39),0,Math.sin(id*2.39)]:norm3(x,0,z);
}

// Scheduled hits and pointer hits enter through the same impulse path.
// Jumping to a shot runs the same fixed steps as playing through the opening.
export class Battle {
  constructor(ground,props) {
    this.ground=ground;
    this.props=props;
    this.cover=coverProps(props);
    for(const prop of props) prop.box=bounds(prop.data);
    this.fragile=props.filter(p=>["wire","wall","crate","bags","brush"].includes(p.type));
    this.boards=new Map(props.filter(p=>p.type==="floor").map(p=>[Math.round(p.data.box[3]*2),p]));
    this.reset();
  }
  reset(time=.59,script=true){
    this.ground.reset();
    this.time=0; this.tick=0; this.next=0; this.hit=Infinity;
    this.script=script;
    this.takeover=Infinity;
    this.sections=new Set(); this.collapse=Infinity; this.serial=0;
    this.removed=new Set();
    this.orders=new Map();
    this.shed=new Map();
    this.dents=new Set(); this.pending=[]; this.effects=[];
    this.stats={ricochets:0,caveIns:0,secondary:0,powder:0};
    this.manual=[]; this.pieces=[]; this.marks=[]; this.landings=[];
    this.footsteps=[]; this.strides=new Map(); this.support=new Map();
    this.bodies=new Map(); this.flinches=new Map(); this.delays=new Map();
    this.lost=new Set(); this.panels=new Set(); this.broken=new Set();
    this.intact=null; this.targets=[]; this.lastHit=null; this.lastImpact=null; this.recoil=null; this.strain=0;
    this.advance(time);
  }
  get interactive(){return this.takeover!==Infinity;}
  state(t=this.time){
    const state=convoy(t,this.hit);
    state.sections=this.sections;
    state.dents=this.dents;
    state.orders=this.orders;
    state.delays=this.delays;
    state.support=this.support;
    state.collapse=t-this.collapse;
    state.lost=this.lost; state.panels=this.panels;
    const r=this.recoil;
    if(r){
      const dt=max(0,t-r.start), pulse=r.force*Math.exp(-dt*3.8)*Math.sin(dt*16);
      state.jolt=pulse*.22;
      state.tilt=pulse*.14*r.side;
    }
    return state;
  }
  floor=(x,z)=>{
    const y=this.ground.sample(x,z);
    if(y>=-1.29) return y;
    const board=this.boards.get(Math.round(x*2));
    return board && !this.broken.has(board.id) && abs(z-board.data.box[11])<.82?-1.29:y;
  };

  eject(type,center,dir,force,draw,radius){
    const group=batch();
    draw(group.add);
    this.pieces.push(rigid(type,group.data,center,[dir[0]*force,force*1.35,dir[2]*force],
      [dir[2],.54,-dir[0]],force*1.85,radius));
  }
  damageHull(point,t,destroy,state) {
    // Capture the suspension and surviving bays immediately before this hit.
    const {x}=state;
    const mount={...state,sections:new Set(this.sections),lost:new Set(this.lost)};
    const detach=draw=>add=>draw(fittings(add,mount));
    const first=this.hit===Infinity;
    if(destroy && first){
      this.hit=t;
      for(const [delay,dx,dz,size] of [[.51,-1.42,-.51,.67],[1.61,1.94,.76,.44]]){
        this.pending.push({at:t+delay,dx,dz,size});
      }
      const pos=[x+.33,2.34,APC[2]];
      this.eject("turret",pos,[.64,0,.81],4.7,detach(parts=>parts.turret()),.36);
    }
    // After the turret, tear out the nearest two bays per direct hit.
    // The remaining shell is also the collision proxy for the ragdolls.
    const cuts=[];
    if(!first && destroy && this.sections.size<8){
      const bays=[];
      for(let i=0;i<8;i++){
        if(this.sections.has(i)) continue;
        const s=i%2?1:-1, px=x+axles[i>>1];
        bays.push({i,s,px,dist:hypot(px-point[0],APC[2]+s*.85-point[2])});
      }
      bays.sort((a,b)=>a.dist-b.dist);
      for(const {i,s,px} of bays.slice(0,2)){
        this.sections.add(i);
        cuts.push(i);
        for(let j=0;j<5;j++){
          const p=[px+.47*Math.sin(i+j),.68+j*.27,APC[2]+s*(.64+.41*Math.cos(i*3+j))];
          const dir=radial(p,point,i+j);
          this.eject("frame",p,dir,2.4+.68*j,add=>{
            add("box",...p,j===0?1.32:.78,.11,j%2 ? .28:.65,j%2?0x393631:0x232123,i,j*.47);
            add("box",p[0],p[1]+.076,p[2],.067,.18,.56,0x514539,i,j*.47);
          },.14);
        }
      }
      if(this.sections.size===8) this.collapse=t;
    }
    const parts=[];
    for(const s of [-1,1]){
      for(const wx of axles){
        const id=wx+":"+s, p=[x+wx,.62,APC[2]+1.26*s];
        const section=2*axles.indexOf(wx)+(s>0?1:0);
        if(!this.lost.has(id) && (first || cuts.includes(section))) parts.push({id,p,s,wx});
      }
    }
    parts.sort((a,b)=>length(sub(a.p,point))-length(sub(b.p,point)));
    if(destroy) for(const {id,p,s,wx} of parts.slice(0,2)){
      this.lost.add(id);
      this.eject("suspension",[x+wx,.76,APC[2]+s],[-.62,0,s],2.96,detach(parts=>parts.suspension(wx,s)),.22);
      this.eject("wheel",p,[p[0]<x?-.47:.59,0,s],3.7+.23*this.lost.size,detach(parts=>parts.wheel(wx,s)),.394);
    }
    const side=point[2]<APC[2]?-1:1;
    const order=[0,1,2,3,4,5,6].sort((a,b)=>abs(x-2.76+a*.81-point[0])-abs(x-2.76+b*.81-point[0]));
    let count=cuts.length?Infinity:first&&destroy?3:1;
    for(const s of [side,-side]) for(const i of order){
      const id=i+":"+s;
      if(this.panels.has(id)) continue;
      if(cuts.length && !cuts.includes(2*Math.floor((.24+i*.81)/1.5)+(s>0?1:0))) continue;
      this.panels.add(id);
      const p=[x-2.76+i*.81,1.61,APC[2]+s*1.36];
      this.eject("armour",p,[i*.21-.56,0,s],2.65+i*.23,detach(parts=>parts.panel(i,s)),.127);
      if(!--count) return;
    }
  }
  dent(point,state,radius){
    for(let i=0;i<7;i++) for(const s of [-1,1]){
      const key=i+":"+s, x=-2.76+i*.81;
      if(this.panels.has(key) || this.sections.has(bay(x,s))) continue;
      if(hypot(point[0]-state.x-x,point[2]-APC[2]-1.34*s)<radius) this.dents.add(key);
    }
  }
  effect(event,start,duration){
    this.effects.push({...event,start,duration,seed:(start*1793+this.tick+this.effects.length)|0});
    if(this.effects.length>96) this.effects.shift();
  }
  // Blast fronts hit branches later than the initial flash. Geometry
  // stores the points on the actual sprays, including off-centre crowns.
  shake(point,t,power){
    for(const prop of this.cover){
      if(prop.type!=="fir" || this.broken.has(prop.id) || this.shed.has(prop.id)) continue;
      const branches=prop.data.bough;
      const d=hypot(branches[3]-point[0],branches[11]-point[2]);
      if(d>power*8.3) continue;
      if(this.pending.some(job=>job.fir===prop)) continue;
      this.pending.push({at:t+d/18,fir:prop});
      const tips=[];
      for(let i=32;i<branches.length;i+=16*5){
        tips.push([branches[i+3]+branches[i]*.32,branches[i+7]+branches[i+1]*.32,branches[i+11]+branches[i+2]*.32]);
      }
      this.effect({tips,size:max(.28,1-d/(power*9.1))},t+d/18,1.46);
    }
  }
  // Delayed effects only fire while their source still exists.
  propagate(t,state){
    if(!this.pending.length) return;
    for(let i=this.pending.length-1;i>=0;i--){
      const job=this.pending[i];
      if(t<job.at) continue;
      this.pending.splice(i,1);
      const {wall,fir,dx,dz,size}=job;
      if(fir){
        this.stats.powder++;
        if(this.broken.has(fir.id)) continue;
        // Flag the exposed sprays without changing the reset geometry.
        const bough=fir.data.bough.slice();
        for(let k=15;k<bough.length;k+=16){
          if((k+fir.id)%3!==0) bough[k]++;
        }
        this.shed.set(fir.id,{...fir.data,bough});
        this.intact=null;
      }else if(wall){
        if(this.broken.has(wall.id)) continue;
        const [x,,z]=wall.box.lower.map((v,k)=>(v+wall.box.upper[k])*.5);
        const point=[x,-.45,z];
        this.broken.add(wall.id);
        const first=this.pieces.length;
        breakProp(wall,point,.42,this.tick,this.pieces,this.floor);
        for(let k=first;k<this.pieces.length;k++){
          const plank=this.pieces[k];
          plank.velocity=[plank.velocity[0]*.37,.31,job.inward*(.62+.17*(k%5))];
          plank.spin*=.29;
        }
        this.excavate(x,z,.73,.47);
        this.effect({landing:true,x,y:0,z,size:.94,timber:true},t,.64);
        this.stats.caveIns++;
      }else if(!state.sections.has(bay(dx,dz))){
        const point=[state.x+dx,1.77,APC[2]+dz];
        this.stats.secondary++;
        this.effect({secondary:true,x:point[0],y:point[1],z:point[2],size},t,4.7);
        this.recoil={force:.55,side:Math.sign(dz),start:t};
        this.dent(point,state,2.4);
        this.shake(point,t,size);
        for(const piece of this.pieces){
          if(!piece.hinge && length(sub(piece.center,point))<3.7*size)
            fling(piece,radial(piece.center,point,piece.angle),3.7*size);
        }
        for(const actor of squad(t,state,this.floor)){
          if(this.bodies.has(actor.id) || this.removed.has(actor.id) || actor.aboard) continue;
          const d=hypot(actor.x-point[0],actor.z-point[2]);
          if(d>8.5*size || response(this.flinches.get(actor.id),t)>.37) continue;
          this.flinches.set(actor.id,{start:t+.033*d,force:.34+size*.46,axis:radial([actor.x,0,actor.z],point,actor.id),
            hold:.21,brake:true});
          if(!this.orders.has(actor.id)) order(this,actor,point,t,.56);
        }
        this.fragments(point,size);
      }
    }
  }
  fragments(point,size){
    const rng=mulberry32(391+this.tick);
    for(let i=0;i<11;i++){
      const a=i*2.4+rng(),v=(5.5+7*rng())*size;
      const m=batch();
      m.add("box",...point,.037,.053,.138,0x514b44,a,rng(),rng(),10);
      const p=rigid("splinter",m.data,point,[v*Math.cos(a),1.4+rng()*4,v*Math.sin(a)],
        [rng(),rng(),rng()],18,.033);
      p.material="metal";
      this.pieces.push(p);
    }
  }
  knockDown(actor,joints,axis,speed,glancing=false){
    const {id,pace,dir}=actor;
    const body=release(joints,[pace*1.83*Math.cos(dir),0,-pace*1.83*Math.sin(dir)]);
    this.flinches.delete(id);
    body.since=this.tick*STEP;
    this.orders.delete(id);
    this.bodies.set(id,body);
    if(glancing){
      body.slung=true;
      return body;
    }
    const gun=joints[8].slice();
    this.eject("rifle",gun,axis,speed,add=>{
      add("box",...gun,.89,.081,.069,0x2b2c26);
      add("box",gun[0]-.24,gun[1],gun[2],.45,.142,.094,0x393a2a);
    },.065);
    return body;
  }
  // Sample heavy projectiles and the falling trunk at 90 Hz. Transfers
  // momentum directly, without spawning another explosion at each contact.
  contacts(t,state){
    let people;
    const touch=(p,q,r,axis,speed)=>{
      people??=squad(t,state,this.floor);
      let hit=false;
      for(const actor of people){
        const {id,x,z}=actor;
        if(actor.aboard || this.bodies.has(id) || this.removed.has(id) || abs(x-q[0])>r+.6 || abs(z-q[2])>r+.6) continue;
        const joints=pose(actor,this.flinches.get(id),t);
        if(!joints.some(j=>length(sub(j,q))<r+.17)) continue;
        const body=this.knockDown(actor,joints,axis,2.4);
        kick(body,axis[0],axis[2],min(1.05,speed*.128),axis[2]*2.6);
        hit=true;
      }
      for(const prop of this.fragile){
        if(this.broken.has(prop.id) || q[0]<prop.box.lower[0]-r || q[0]>prop.box.upper[0]+r) continue;
        if(distanceToBox(q,prop.box)>r) continue;
        this.broken.add(prop.id);
        breakProp(prop,q,.54,Math.round(t*153),this.pieces,this.floor);
        hit=true;
      }
      if(hit && !p.hinge){
        p.velocity[0]*=.51;
        p.velocity[1]=max(.51,abs(p.velocity[1])*.32);
        p.velocity[2]*=.51;
        p.spin*=-.47;
        p.spent=true;
      }
    };
    for(const p of this.pieces){
      if(p.awake<=0 || p.spent) continue;
      if(p.hinge){
        if(p.angle<.58 || p.spin<.63) continue;
        const dir=[-p.axis[2],0,p.axis[0]];
        for(const f of [.32,.58,.82]){
          const len=p.height*f, d=len*Math.sin(p.angle);
          touch(p,[p.center[0]+dir[0]*d,p.center[1]+len*Math.cos(p.angle),p.center[2]+dir[2]*d],
            p.type==="fir" ? .46:.23,dir,len*p.spin);
        }
      }else if(p.grade===2 && p.awake<3.41 && p.center[1]<3.2){
        const [vx,,vz]=p.velocity, speed=length(p.velocity);
        if(speed<3.82) continue;
        touch(p,p.center,p.type==="wheel" ? .5:p.type==="turret" ? .69:.29,norm3(vx,0,vz),speed);
      }
    }
  }
  excavate(x,z,r,depth){
    this.ground.excavate(x,z,r,depth);
    for(const piece of this.pieces){
      if(piece.awake>0 || piece.hinge) continue;
      if(hypot(piece.center[0]-x,piece.center[2]-z)<r*1.45+piece.radius) piece.awake=1.6;
    }
    const intact=p=>hypot(p.x-x,p.z-z)>=r;
    if(!this.footsteps.every(intact)) this.footsteps=this.footsteps.filter(intact);
  }
  strike(point,t,size,target=null,manual=false,vehicle=false){
    const seed=17+Math.floor(t*937)+7919*(++this.serial);
    const state=this.state(t), rng=mulberry32(seed);
    const existing=this.pieces;
    this.pieces=[];
    const direct=target?.type==="vehicle" && this.sections.size<8;
    const range=distanceToBox(point,hullBox(state.x));
    const before=this.hit;
    if(this.sections.size<8 && (vehicle || direct || range<3.1*size)) {
      this.recoil={force:direct?1.18:max(.21,1-range/3.5),side:point[2]<APC[2]?1:-1,start:t};
      if(manual && range<1.6*size) this.strain+=max(.25,1.22-range/(1.6*size));
      if(vehicle || direct || (manual && range<1.45*size))
        this.damageHull(point,t,vehicle||direct||this.strain>=1||before!==Infinity,state);
    }
    const destroyed=before===Infinity && this.hit!==Infinity;
    const origin=destroyed?[state.x,1.37,APC[2]]:point;
    const material=target?.piece?.material || target?.type || "ground";
    this.lastImpact={point:origin,material,destroyed,size,serial:this.serial};
    const radius=destroyed?4.7:(manual?3.34:2.13)*size;
    const power=destroyed?1.24:size;
    this.shake(point,t,power);
    if(range<3.8*power) this.dent(point,state,3.65*power);
    if(range<6 && !vehicle) this.fragments([point[0],max(.21,point[1]+.31),point[2]],size);
    const people=squad(t,state,this.floor);
    const struck=[];
    // Include fallen characters even if the original walking path has ended.
    const all=new Map(people.map(person=>[person.id,person]));
    for(const id of this.bodies.keys()) if(!all.has(id)) all.set(id,null);
    for(const [id,person] of all){
      if(this.removed.has(id)) continue;
      let body=this.bodies.get(id);
      const aimed=target?.type==="soldier" && target.id===id;
      if(!body && person.aboard && (!state.ramp || (!destroyed && !aimed))) continue;
      const joints=body?.joints || pose(person,this.flinches.get(id),t);
      const dist=body?min(...joints.map(j=>length(sub(j,origin)))):length(sub(joints[0],origin));
      const axis=radial(joints[0],origin,id+1.34);
      // The bank absorbs much of the shock below ground level.
      const shelter=joints[0][1]<-.14 && origin[1]>.6 ? .58:1;
      const reach=radius*shelter;
      if(aimed || dist<reach){
        struck.push(id);
        if(body && (aimed || dist<reach*.64)){
          // A second impact strips equipment. At the final stage the
          // silhouette breaks up into cloth and equipment, with no respawn.
          body.damage++;
          const gone=body.damage>=3;
          const gear=gone?[0,1,3,4,5,6,7,9,10,11,12,13]:[1,2,8,14];
          for(const j of gear){
            const pos=joints[j].slice(), dir=radial(pos,origin,j+id);
            this.eject("kit",pos,dir,1.56+2.6*rng(),add=>{
              if(!gone && (j===2 || j===1)) looseKit(add,j,pos,id);
              else add("plate",...pos,.137+rng()*.16,.07,.14+rng()*.18,j%2?0x4b412e:0x75664c);
            },.08);
          }
          if(gone){
            this.removed.add(id);
            this.bodies.delete(id);
            continue;
          }
        }
        if(!body){
          const glancing=!aimed && !person.aboard && !person.onRamp && dist>reach*.72;
          body=this.knockDown(person,joints,axis,3.8+rng(),glancing);
          if(glancing){body.recover=true;body.threat=origin;}
        }else{
          body.recover=false;
          body.rise=null;
        }
        if(person?.aboard) kick(body,-1,.17*axis[2],.59,1.1);
        else kick(body,axis[0],axis[2],aimed?1.32:1.31-.82*dist/reach,7*(rng()-.5));
      }else if(!body){
        const range=radius*3.25+1.45;
        if(dist>=range) continue;
        const force=(.24+.76*(1-smoothstep(reach,range,dist)))*(.74+.26*shelter);
        if((manual || vehicle || t>=6) && (id>=2 || manual || destroyed) && force>.265){
          order(this,person,origin,t,force);
        }
        const current=this.flinches.get(id);
        // Keep the stronger reaction during overlapping blasts.
        if(current && response(current,t)>.12){
          current.hold=max(current.hold,t-current.start+.25+.56*force);
          continue;
        }
        const delay=.04+.014*(id%4)+.012*dist;
        this.flinches.set(id,{start:t+delay,axis,force,hold:.28+.62*force+.047*(id%3),
          brake:person.pace>.3 && !person.onRamp});
      }
    }
    const survivors=[];
    for(const piece of existing){
      const aim=target?.piece===piece;
      const dist=piece.hinge?distanceToBox(origin,bounds(solidMesh(piece))):length(sub(piece.center,origin));
      if(aim || dist<(piece.hinge?1.36:piece.grade ? .97:1.55)*power){
        fracture(piece,origin,seed+Math.floor(rng()*65536),this.pieces);
        continue;
      }
      if(!piece.hinge && dist<3.32*power) fling(piece,radial(piece.center,origin,piece.angle),2.65);
      survivors.push(piece);
    }
    this.pieces=survivors.concat(this.pieces);
    for(const prop of this.props){
      if(this.broken.has(prop.id)) continue;
      if(prop!==target && distanceToBox(origin,prop.box)>resistance[prop.type]*power) continue;
      this.broken.add(prop.id);
      const data=this.shed.get(prop.id);
      breakProp(data?{...prop,data}:prop,origin,power,seed,this.pieces,this.floor);
    }
    // Undermining a bank leaves a short unsupported length of timber.
    if(manual && (target?.type==="wall" || target?.type==="floor" || target?.type==="bags")){
      for(const wall of this.cover){
        if(wall.type!=="wall" || this.broken.has(wall.id)) continue;
        const d=distanceToBox(origin,wall.box);
        if(d>2.66*power || this.pending.some(job=>job.wall===wall)) continue;
        const x=wall.box.lower[0],z=wall.box.lower[2];
        const inward=z>trench(x)?-1:1;
        this.pending.push({wall,inward,at:t+.16+.16*d+.04*(wall.id%3)});
      }
    }
    // Debris can settle and be launched again. Bound the total cost even
    // when the user repeatedly hits the same patch of snow.
    this.limitDebris();
    if(!manual && !vehicle) this.excavate(point[0],point[2],size*1.36,.27*size);
    if(manual){
      const [x,y,z]=point;
      const deep=target?.type==="floor" || target?.type==="wall";
      const depth=direct ? .18:deep ? .95:target?.type==="soldier" ? .32:.65;
      const r=direct?1.64:deep?1.94:1.55*size;
      this.excavate(x,z,r,depth*max(.35,1-.225*abs(y-this.floor(x,z))));
      this.marks.push([x,z,r,1]);
      if(this.marks.length>12) this.marks.shift();
      this.manual.push({x,y:y+.075,z,size:destroyed ? .48:size,start:t-.043,seed:rng()*4637|0,
        manual:true,wood:target?.type==="fir" || target?.type==="tree"});
      if(this.manual.length>6) this.manual.shift();
      this.lastHit={type:target?.type||"ground",id:target?.id,point,struck};
    }
  }
  limitDebris(){
    if(this.pieces.length>640){
      // Recycle fine dust first. A large fallen trunk must stay targetable.
      this.pieces.sort((a,b)=>(a.hinge?3:a.grade)-(b.hinge?3:b.grade));
      this.pieces.splice(0,this.pieces.length-640);
    }
  }
  fire(target,point) {
    const t=this.time;
    if(!this.interactive) this.takeover=t;
    const size=target?.type==="soldier" ? .68:target?.type==="vehicle"?1.13:.94;
    this.strike(point,t,size,target,true);
    // Two pointer events may arrive between frames, including while paused.
    this.targets=[];
  }
  click(camera,x,y,h) {
    if(!this.targets.length) this.build();
    const {target,point}=trace(camera,x,y,h,this.targets,this.floor);
    this.fire(target,point);
  }
  hitVehicle(){
    const remaining=[5,2,4,3,7,0,1,6].find(i=>!this.sections.has(i));
    const x=this.state().x;
    if(remaining==null) this.fire(null,[x,this.floor(x,APC[2]),APC[2]]);
    else this.fire({type:"vehicle"},[x+axles[remaining>>1],1.53,APC[2]+(remaining%2 ? .68:-.68)]);
  }
  // Advance vertical motion even when jumping to a shot. The half-stride
  // used by the boot sounds also selects which sole touches the snow.
  advanceSquad(t,state){
    const people=squad(t,state,this.floor);
    for(const actor of people){
      const {id,pace,phase,dir}=actor;
      if(this.removed.has(id) || this.bodies.has(id) || actor.aboard) continue;
      stepSupport(actor,t,this.support);
      // Emit once per exhale in world space. Runners exhale more vapour.
      if((this.tick+id*57)%138===0 && !actor.onRamp){
        const head=pose(actor,this.flinches.get(id),t)[2];
        const dx=Math.cos(dir),dz=-Math.sin(dir);
        this.effect({breath:true,x:head[0]+.16*dx,y:head[1]-.052,z:head[2]+.16*dz,dx,dz,size:.76+actor.pace*.3},t,.83);
      }
      if(pace<=.3 || actor.onRamp || actor.drop>.035 || this.tick%3!==0) continue;
      const stride=Math.floor(phase/Math.PI);
      if(this.strides.get(id)===stride) continue;
      this.strides.set(id,stride);
      const foot=pose(actor,this.flinches.get(id),t)[stride%2 ? 11:5];
      const [x,y,z]=foot;
      if(Math.abs(x)>15.8 || Math.abs(z)>15.8) continue;
      const snow=this.ground.sample(x,z);
      if(snow<-.28 || Math.abs(y-.103-snow)>.035) continue;
      this.footsteps.push({x,z,dir});
    }
    if(this.orders.size){
      if(this.tick%6===0) assignBuddy(this,t);
      stepOrders(this,state,t,people);
    }
  }
  advance(dt,onLanding){
    if(!this.interactive && this.time+dt>=LENGTH){
      this.reset(Math.round(((this.time+dt)%LENGTH)*1e9)/1e9,this.script);
      return;
    }
    this.time+=dt;
    while(this.tick*STEP<this.time-1e-8){
      const t=this.tick*STEP;
      if(this.script && !this.interactive){
        while(this.next<strikes.length && strikes[this.next][0]<=t){
          const [,x,z,size]=strikes[this.next++];
          this.strike([x,.16,z],t,size);
        }
        if(t>=HIT && this.hit===Infinity) this.strike([APC[0],2.1,APC[2]],t,1,null,false,true);
      }
      // Slow the gait clock with the pose. Resuming never skips a stride.
      for(const [id,reaction] of this.flinches){
        if(t>reaction.start+reaction.hold+.83) this.flinches.delete(id);
        else if(reaction.brake){
          const pause=smoothstep(.05,.81,response(reaction,t));
          this.delays.set(id,(this.delays.get(id)||0)+STEP*pause*.91);
        }
      }
      const state=this.state(t);
      this.propagate(t,state);
      for(const [id,body] of this.bodies){
        fall(body,this.floor,state);
        recover(this,id,body,t);
      }
      for(const piece of this.pieces){
        const speed=advancePiece(piece,this.floor);
        if(piece.awake>0 && piece.center[1]<2.1 && abs(piece.center[0]-state.x)<3.22){
          const hit=ricochet(piece,state);
          if(hit){
            this.stats.ricochets++;
            this.effect(hit,t,.34);
          }
        }
        if(speed>4 && (piece.hinge || piece.grade===2)){
          onLanding?.(piece,speed);
          const [x,,z]=piece.contact||piece.center;
          if(!piece.hinge){
            this.landings.push({x,y:this.floor(x,z),z,landing:true,start:t,
              size:min(1,speed*.096),seed:this.tick+this.landings.length});
            if(this.landings.length>16) this.landings.shift();
          }
        }
      }
      if(this.pieces.length) this.contacts(t,state);
      this.advanceSquad(t,state);
      this.tick++;
    }
    this.limitDebris();
    this.effects=this.effects.filter(e=>this.time-e.start<e.duration);
    this.manual=this.manual.filter(e=>this.time-e.start<8);
    this.landings=this.landings.filter(e=>this.time-e.start<.64);
  }
  build(){
    const t=this.time, state=this.state(), mesh=batch(), lookouts=[];
    // Keep undamaged scenery in a static GPU stream. Only a change to
    // the set of props or their snow cover invalidates this stream.
    if(!this.intact || this.intact.length!==this.props.length-this.broken.size){
      this.intact=this.props.filter(p=>!this.broken.has(p.id));
      const scenery=batch();
      for(const prop of this.intact) append(scenery,this.shed.get(prop.id)||prop.data);
      this.scenery=scenery.data;
    }
    const models=[], walkers=[];
    const truck=batch();
    carrier(truck,state);
    if(this.sections.size<8) models.push({type:"vehicle",data:truck.data});
    for(const person of squad(t,state,this.floor)){
      if((person.aboard && !state.ramp) || this.removed.has(person.id) || this.bodies.has(person.id)) continue;
      if(person.pace>.3) walkers.push(person);
      const group=batch(), reaction=this.flinches.get(person.id);
      const j=pose(person,reaction,t);
      const flinch=response(reaction,t);
      const muzzle=drawTrooper(group,j,false,flinch,person);
      if(person.id<2 && flinch<.05 && (!person.mode || person.mode==="cover")) lookouts[person.id]=muzzle;
      models.push({type:"soldier",id:person.id,data:group.data,position:j[1]});
    }
    for(const [id,body] of this.bodies){
      const group=batch();
      let sling=null;
      if(body.slung && body.damage===1){
        const hung=smoothstep(0,.29,t-body.since);
        sling=body.rise ? 1-smoothstep(.34,.99,t-body.rise.start) : hung;
      }
      drawTrooper(group,body.joints,body.damage,0,null,id,sling);
      models.push({type:"soldier",id,data:group.data,position:body.joints[1],fallen:true});
    }
    for(const piece of this.pieces) models.push({type:piece.type,piece,data:solidMesh(piece)});
    this.targets=this.intact.concat(models);
    for(const model of models) append(mesh,model.data);
    const events=barrage(t,this.manual,state,this.script?this.takeover:-1);
    for(const hit of this.landings) events.push({...hit,age:t-hit.start});
    for(const effect of this.effects) if(t>=effect.start) events.push({...effect,age:t-effect.start});
    return {mesh,state,lookouts,walkers,events,scenery:this.scenery};
  }
  debug(){
    return {...this.stats,dents:this.dents.size,time:this.time,manual:this.interactive,hit:this.lastHit,vehicle:this.hit<Infinity,
      sections:this.sections.size,removed:[...this.removed],fallen:[...this.bodies.keys()],broken:[...this.broken].map(i=>this.props[i].type),
      wheels:this.lost.size,panels:this.panels.size,pieces:this.pieces.length,
      orders:[...this.orders.values()].map(({id,mode,goal,turns,buddy})=>({id,mode,goal,turns,buddy})),
      recovering:[...this.bodies].filter(([,body])=>body.recover).map(([id])=>id),
      holes:this.ground.revision,soldiers:this.targets.filter(m=>m.type==="soldier").map(m=>({id:m.id,position:m.position,fallen:!!m.fallen}))};
  }
}
