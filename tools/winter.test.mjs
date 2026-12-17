import test from "node:test";
import assert from "node:assert/strict";
import { cross3 } from "../docs/src/gl-utils.js";
import { EFFECTS } from "../docs/src/catalog.js";
import { APC, gate, rampSurface, primitives, batch, field, terrain, height, trench } from "../docs/effects/winter/geometry.js";
import { HIT, LENGTH, convoy, direct, aidCamera, aidHit } from "../docs/effects/winter/sequence.js";
import { barrage, particles } from "../docs/effects/winter/effects.js";
import { cameraFrame } from "../docs/effects/winter/index.js";
import { fieldControls } from "../docs/effects/winter/controls.js";
import { Battle } from "../docs/effects/winter/battle.js";
import { trace, solidMesh, rigid, advancePiece, ricochet } from "../docs/effects/winter/solids.js";
import { length, sub, pose, drawTrooper, squad, response, STEP } from "../docs/effects/winter/squad.js";

test("winter chapters are unique and have two comparison labels", () => {
  const winter = EFFECTS.find(e => e.id === "winter");
  assert.equal(winter.steps.length, 8);
  assert.equal(winter.defaultStep, 7);
  for (const [i, step] of winter.steps.entries()) {
    assert.equal(step.compareLeft, i - 1);
    assert.equal(step.compareRight, i);
    for(const lang of ["En","Pl"]) assert.ok(step["leftTag"+lang] && step["rightTag"+lang]);
    assert.equal(EFFECTS.flatMap(e => e.steps).filter(x => x.id === step.id).length, 1);
  }
});

test("braking precedes unloading and a hit stops the vehicle until the cut", () => {
  assert.ok(convoy(0).x < convoy(2).x);
  assert.equal(convoy(5).x, APC[0]);
  assert.equal(convoy(3).ramp, 0);
  assert.equal(convoy(5).ramp, 1);
  assert.equal(convoy(20, 2).x, convoy(2).x);
  assert.equal(barrage(HIT-.01, [], convoy(HIT-.01)).some(b => b.vehicle), false);
  assert.equal(barrage(LENGTH-.01, [], convoy(LENGTH-.01)).some(b => b.vehicle), true);
  assert.ok(height(3,trench(3)) < -1);
});

const play={yaw:.33,pitch:.91,dist:17.65,lookY:.93,pan:-.61,focusZ:-.48};
const view=cameraFrame(play,1200,700);
function project({basis,half,center},p){
  return [0,1].map(k=>p.reduce((sum,v,i)=>sum+(v-center[i])*basis[k*3+i],0)/half[k]);
}
function scene(){
  const battle=new Battle(terrain(),field().props);
  battle.reset(8.45,false);
  battle.build();
  return battle;
}
const middle=box=>box.upper.map((v,k)=>(v+box.lower[k])/2);

test("clicks on the projected roof follow the moving vehicle on desktop and mobile", () => {
  const b=scene();
  for(const [w,h] of [[1440,840],[390,844]]) for(const time of [1,5,8,11]) {
    const cam={};
    b.reset(time,false);
    const {state}=b.build();
    direct(cam,time);
    const camera=cameraFrame(cam,w,h,state.offset);
    const p=[state.x,1.9,APC[2]];
    const {target}=trace(camera,...project(camera,p),h,b.targets,b.floor);
    assert.equal(target?.type,"vehicle");
  }
});

test("repeated hits remove the cupola, both sides of the hull and the collision target",()=>{
  for(const dt of [0,.16,.68]){
    const b=scene(), pos=project(view,[APC[0],2,APC[2]]);
    b.click(view,...pos,700);
    assert.equal(b.lastHit.type,"vehicle");
    assert.equal(b.lost.size,2);
    assert.ok(b.pieces.some(p=>p.type==="turret"));
    for(let i=0;i<6 && b.sections.size<8;i++){
      b.advance(dt);
      b.build();
      b.click(view,...pos,700);
    }
    assert.equal(b.sections.size,8);
    assert.equal(b.lost.size,8);
    assert.equal(b.panels.size,14);
    b.advance(28);
    assert.ok(!b.build().events.some(e=>e.vehicle));
    assert.ok(!b.targets.some(p=>p.type==="vehicle"));
    b.reset(8.45,false);
    b.build();
    assert.equal(b.sections.size,0);
    assert.equal(b.pieces.length,0);
    assert.ok(b.targets.some(p=>p.type==="vehicle"));
  }
});

test("ejected parts retain their mounted meshes and material coordinates",()=>{
  const b=scene();
  const rows=data=>Object.entries(data).flatMap(([shape,list])=>{
    const result=[];
    for(let i=0;i<list.length;i+=16) result.push([shape,...list.slice(i,i+16)].join(","));
    return result;
  });
  const loose=new Set(["wheel","turret","armour"]);
  for(let i=0;i<5;i++){
    const truck=b.targets.find(m=>m.type==="vehicle");
    const mounted=new Set(rows(truck.data));
    const prior=new Set(b.pieces);
    b.hitVehicle();
    const parts=b.pieces.filter(p=>loose.has(p.type) && !prior.has(p));
    if(i===0) assert.deepEqual(new Set(parts.map(p=>p.type)),loose);
    for(const p of parts){
      const instances=rows(p.data);
      assert.ok(instances.length>=({wheel:37,turret:17,armour:6})[p.type],p.type);
      for(const row of instances) assert.ok(mounted.has(row),p.type+" lost its pre-impact pose");
    }
    b.advance(.37);
    b.build();
  }
});

test("boot prints follow grounded feet, survive seeks and clear under new craters",()=>{
  const b=scene();
  const prints=b.footsteps.slice();
  assert.ok(prints.length>35);
  b.reset(0,false);
  assert.equal(b.footsteps.length,0);
  for(let i=0;i<507;i++) b.advance(1/60);
  assert.deepEqual(b.footsteps,prints);
  const {x,z}=prints[0];
  b.fire(null,[x,b.floor(x,z),z]);
  assert.ok(b.footsteps.length>0 && b.footsteps.length<prints.length);
  assert.ok(b.footsteps.every(p=>Math.hypot(p.x-x,p.z-z)>1.4));
  b.reset(8.45,false);
  assert.deepEqual(b.footsteps,prints);
});

test("IK maintains two leg lengths and plants the supporting foot during a stride",()=>{
  for(let t=0;t<3;t+=.05){
    const actor=squad(t,convoy(t),()=>0).find(a=>a.id===2);
    const j=pose(actor);
    for(const k of [3,9]) for(const i of [k,k+1]){
      assert.ok(Math.abs(length(sub(j[i],j[i+1]))-.445)<.001);
    }
    assert.ok(Math.abs(Math.min(j[5][1],j[11][1])-.103)<1e-5);
  }
});

test("direct hits transfer the walking pose to physics, shed gear and never respawn a removed soldier",()=>{
  const b=scene(), target=()=>b.targets.find(p=>p.type==="soldier" && p.id===0);
  const original=target().position.slice();
  b.click(view,...project(view,original),700);
  assert.equal(b.lastHit.type,"soldier");
  assert.deepEqual(b.bodies.get(0).joints[1],original);
  assert.ok(b.flinches.size>0);
  b.advance(2.9);
  b.build();
  assert.ok(target().fallen);
  assert.ok(length(sub(target().position,original))>1);
  const [x,y,z]=target().position;
  assert.ok(y>=b.floor(x,z) && y-b.floor(x,z)<.8);
  b.click(view,...project(view,target().position),700);
  assert.equal(b.bodies.get(0).damage,2);
  assert.ok(b.pieces.some(p=>p.type==="kit"));
  b.advance(.17);
  b.build();
  b.click(view,...project(view,target().position),700);
  b.advance(25);
  b.build();
  assert.ok(b.removed.has(0));
  assert.equal(target(),undefined);
  assert.equal(b.hit,Infinity);
});

test("a fallen fir remains pickable and can be reduced to splinters and then cleared",()=>{
  const b=scene();
  const fir=b.props.find(p=>p.type==="fir" && Math.abs(p.box.lower[0]+11.8)<.4 && p.box.lower[2]>2);
  b.click(view,...project(view,middle(fir.box)),700);
  assert.equal(b.lastHit.type,"fir");
  b.advance(2);
  b.build();
  const log=b.pieces.find(p=>p.hinge && p.data===fir.data);
  assert.ok(log.angle>1.45);
  const row=solidMesh(log).round;
  const trunk=[row[3],row[7],row[11]];
  b.click(view,...project(view,trunk),700);
  assert.ok(!b.pieces.includes(log));
  const branch=b.pieces.find(p=>p.type==="shard");
  assert.ok(branch);
  b.fire({type:"shard",piece:branch},branch.center);
  assert.ok(!b.pieces.includes(branch));
  const chip=b.pieces.find(p=>p.type==="chip");
  assert.ok(chip);
  b.fire({type:"chip",piece:chip},chip.center);
  assert.ok(!b.pieces.includes(chip));
});

test("bursts open local gaps in timber, sandbags, fences, shelters, crates and obstacles",()=>{
  const b=scene();
  for(const type of ["floor","wall","bags","wire","shelter","crate","barrier","tree","brush"]){
    b.reset(8.45,false);
    const prop=b.props.find(p=>p.type===type && Math.abs(p.box.lower[0])<11);
    const point=middle(prop.box), [x,,z]=point, before=b.ground.sample(x,z);
    b.fire(prop,point);
    b.advance(.36);
    b.build();
    assert.ok(b.broken.has(prop.id),type);
    assert.ok(!b.targets.includes(prop),type);
    assert.ok(b.pieces.length>0,type);
    assert.ok(b.broken.size<b.props.length/3);
    if(type==="floor"){
      assert.ok(b.ground.sample(x,z)<before-.2);
      assert.equal(b.floor(x,z),b.ground.sample(x,z));
      b.reset(8.45,false);
      assert.equal(b.ground.sample(x,z),before);
      assert.equal(b.floor(x,z),-1.29);
    }
  }
});

test("the entire camera path produces finite geometry, lights and particles", () => {
  const b=scene();
  b.reset(0);
  for(let t=0;t<LENGTH;t+=.25) {
    const cam={};
    direct(cam,t);
    const {mesh,state,lookouts,events}=b.build();
    const fx=particles(mesh,events,t,cameraFrame(cam,1280,720),state,lookouts,b.marks);
    assert.equal(fx.stream.length%10,0);
    for(const a of Object.values(mesh.data)) assert.ok(a.length%16===0 && a.every(Number.isFinite));
    for(const a of [fx.stream,fx.lightData,fx.markData,fx.cloudData]) assert.ok(a.every(Number.isFinite));
    if(t>HIT) assert.ok(b.bodies.size>0 && b.lost.size>=2);
    b.advance(.25);
  }
  assert.equal(b.time,0);
  assert.equal(b.bodies.size,0);
});

test("an airborne wheel can knock down a soldier and a plank can break a fence without an explosion",()=>{
  const b=scene();
  b.takeover=b.time;
  function projectile(type,x,y,z){
    const group=batch();
    group.add("box",x,y,z,.47,.23,.47,0x444444);
    return rigid(type,group.data,[x,y,z],[6,0,0],[0,0,1],1,.2);
  }
  const [x,y,z]=b.targets.find(p=>p.type==="soldier" && p.id===1).position;
  const wheel=projectile("wheel",x-1.6,y,z);
  const wire=b.props.find(p=>p.type==="wire" && Math.abs(p.box.lower[0])<.1);
  const plank=projectile("frame",1,.98,wire.data.box[11]+1.6);
  plank.velocity=[0,0,-6];
  b.pieces.push(wheel,plank);
  b.advance(.45);
  assert.ok(wheel.spent && plank.spent);
  assert.ok(b.bodies.has(1));
  assert.ok(b.broken.has(wire.id));
  assert.equal(b.manual.length,0);
  assert.equal(b.hit,Infinity);
});

test("repeated impacts dig through the bank without a reset or unbounded debris growth",()=>{
  const b=scene();
  const floor=b.floor(0,4);
  for(let i=0;i<5;i++){
    b.fire(null,[0,b.floor(0,4),4]);
    b.advance(.08);
  }
  assert.ok(b.floor(0,4)<floor-1.5);
  for(let i=0;i<70;i++){
    const x=(i*17%23)-11,z=i%3===0?trench(x):i%2===0?5.5:-8;
    b.fire(null,[x,b.floor(x,z),z]);
    b.advance(.045);
  }
  assert.ok(b.pieces.length<=640 && b.manual.length<=6);
  assert.ok(b.broken.size>120);
  const {mesh}=b.build();
  for(const a of Object.values(mesh.data)) assert.ok(a.every(Number.isFinite));
  b.reset(8.45,false);
  assert.equal(b.floor(0,4),floor);
});

test("all seven passengers move from the cabin across the hinged ramp before turning",()=>{
  const b=scene(), visited=new Map(), prev=new Map();
  b.reset(3.95,false);
  for(let i=0;i<620;i++){
    const t=b.time, state=b.state();
    const troops=squad(t,state,b.floor).filter(a=>a.id>=5);
    assert.equal(troops.length,7);
    for(const a of troops){
      const j=pose(a), id=a.id;
      if(a.aboard) assert.ok(j[2][1]+.214<gate.clearance,"helmet intersects roof");
      if(a.onRamp){
        assert.equal(state.ramp,1);
        assert.ok(Math.abs(a.z-APC[2])<.52);
        const support=[j[5],j[11]].map(([x,y,z])=>y-.103-rampSurface(state,x,z,b.floor(x,z)));
        assert.ok(Math.min(...support)>-.001 && Math.min(...support)<.01,"floating boot");
      }
      const stages=visited.get(id)||new Set();
      stages.add(a.aboard?"bay":a.onRamp?"ramp":"snow");
      visited.set(id,stages);
      if(prev.has(id) && (a.aboard || a.onRamp)) assert.ok(length(sub(j[1],prev.get(id)))<.10);
      prev.set(id,j[1]);
    }
    b.advance(1/90);
  }
  for(const path of visited.values()) assert.deepEqual([...path],["bay","ramp","snow"]);
});

test("a hit during unloading releases the passengers in place and stops the queue",()=>{
  const b=scene();
  b.reset(5.58,false);
  b.build();
  const inside=b.targets.filter(m=>m.type==="soldier" && m.id>=5);
  assert.equal(inside.length,7);
  b.hitVehicle();
  for(const actor of inside) assert.deepEqual(b.bodies.get(actor.id).joints[1],actor.position);
  b.advance(4);
  b.build();
  assert.ok(b.targets.filter(m=>m.type==="soldier" && m.id>=5).every(m=>m.fallen));
});

test("a near miss interrupts fire, brings the hand up, checks a stride and allows recovery",()=>{
  const b=scene();
  b.reset(7.46,false);
  const position=t=>squad(t,b.state(t),b.floor);
  assert.ok(b.build().lookouts[0]);
  b.strike([-3.47,.16,-2.72],b.time,.79);
  const reaction=b.flinches.get(0);
  assert.ok(reaction && !b.bodies.has(0));
  assert.equal(response(reaction,b.time),0);
  b.advance(.44);
  assert.equal(b.build().lookouts[0],undefined);
  const actor=position(b.time).find(a=>a.id===0);
  const crouch=pose(actor,reaction,b.time);
  assert.ok(crouch[2][1]<pose(actor)[2][1]-.16);
  assert.ok(length(sub(crouch[8],crouch[2]))<.22);
  assert.ok(b.delays.get(5)>.12);
  b.advance(2);
  assert.ok(b.build().lookouts[0]);
  assert.ok(!b.flinches.has(0));
});

test("runners drop into the trench under gravity, then flex at landing",()=>{
  const b=scene();
  b.reset(9.2,false);
  let falling=false,absorbed=false;
  for(let i=0;i<260;i++){
    const person=squad(b.time,b.state(),b.floor).find(a=>a.id===5);
    falling ||= person.drop>.4;
    absorbed ||= falling && person.land>.55;
    b.advance(1/90);
  }
  assert.ok(falling && absorbed);
});

test("tyres rest on the lip and wake when a crater takes the support away",()=>{
  const b=scene();
  b.hitVehicle();
  const wheel=b.pieces.find(p=>p.type==="wheel");
  assert.ok(wheel.contacts.length>=120);
  const zTips=wheel.contacts.filter((_,i)=>i%3===2);
  assert.ok(Math.max(...zTips)-Math.min(...zTips)>.49,"both tread shoulders support a loose wheel");
  const [x,,z]=wheel.center;
  wheel.velocity=[0,-5,0];
  wheel.spin=0;
  wheel.center[1]=.42;
  advancePiece(wheel,(a,c)=>Math.abs(c-z)>.19?0:-1);
  assert.ok(wheel.center[1]>.5);
  wheel.awake=0;
  b.excavate(x,z,1.37,.91);
  assert.ok(wheel.awake>0);
  const y=wheel.center[1];
  for(let i=0;i<90;i++) advancePiece(wheel,b.floor);
  assert.ok(wheel.center[1]<y-.18);
});

test("solid detail meshes stay inside their picking bounds with outward unit normals",()=>{
  for(const [name,shape] of Object.entries(primitives(null))){
    if(name==="ground") continue;
    const {vertices:v,indices:f}=shape;
    for(let i=0;i<v.length;i+=6){
      for(let k=0;k<3;k++) assert.ok(Math.abs(v[i+k])<=.500001,name);
      assert.ok(Math.abs(Math.hypot(v[i+3],v[i+4],v[i+5])-1)<1e-6,name);
    }
    for(let i=0;i<f.length;i+=3){
      const [a,b,c]=f.slice(i,i+3).map(k=>k*6);
      const u=sub(v.slice(b,b+3),v.slice(a,a+3)), w=sub(v.slice(c,c+3),v.slice(a,a+3));
      const n=cross3(u,w);
      assert.ok(n.reduce((dot,x,k)=>dot+x*(v[a+3+k]+v[b+3+k]+v[c+3+k]),0)>0,name);
    }
  }
});

test("close view holds the ramp in frame and rejoins the wide shot before impact",()=>{
  const wide={},close={};
  for(const t of [5.4,6.55,7.23]){
    direct(wide,t);
    direct(close,t,true);
    assert.ok(close.dist>=3 && close.dist<wide.dist);
    for(const [w,h] of [[1440,810],[390,844]]){
      const camera=cameraFrame(close,w,h);
      const p=[APC[0]+gate.x-1,gate.y,APC[2]];
      assert.ok(project(camera,p).every(v=>Math.abs(v)<.95));
    }
  }
  direct(wide,9);
  direct(close,9,true);
  assert.deepEqual(close,wide);
  const low=cameraFrame({...play,dist:3,pitch:.24},1200,700);
  const {point}=trace(low,0,0,700,[],()=>-2.5);
  assert.ok(Math.abs(point[1]+2.5)<.013);
});

test("helmet vertices clear the hatch and the fabric stays with the same soldier on release",()=>{
  const {helmet:{vertices}}=primitives(null);
  for(let t=4.05;t<8.8;t+=.09){
    for(const actor of squad(t,convoy(t)).filter(p=>p.aboard)){
      const joints=pose(actor), gear=batch(), body=batch();
      drawTrooper(gear,joints,false,0,actor);
      drawTrooper(body,joints,1,0,null,actor.id);
      const h=gear.data.helmet;
      assert.equal(h[15],body.data.helmet[15]);
      for(let i=0;i<vertices.length;i+=6){
        const y=h[7]+vertices[i]*h[1]+vertices[i+1]*h[5]+vertices[i+2]*h[9];
        assert.ok(y<gate.clearance,"helmet crosses roof at "+t);
      }
    }
  }
});

test("a near miss triggers a stumble, a return, hand contact and a continuous recovery",()=>{
  const b=scene(), cam={};
  assert.equal(b.time,aidHit);
  b.fire(null,[-7.75,0,-1.47]);
  assert.ok(b.bodies.get(9).recover);
  const kit=()=>{
    b.build();
    return b.targets.find(m=>m.id===9 && m.type==="soldier").data;
  };
  const mounted=kit();
  b.advance(.28);
  assert.equal(kit().round.length,mounted.round.length,"the rifle stays with its wearer");
  assert.equal(b.orders.get(8).mode,"stumble");
  b.advance(.85);
  assert.equal(b.orders.get(8).mode,"return");
  b.advance(1.34);
  assert.equal(b.orders.get(8).mode,"assist");
  assert.equal(b.orders.get(8).buddy,9);
  aidCamera(cam,b.time);
  for(const [w,h] of [[1440,810],[390,844]]){
    const frame=cameraFrame(cam,w,h);
    const chest=b.bodies.get(9).joints[1];
    assert.ok(project(frame,chest).every(v=>Math.abs(v)<.8));
  }
  for(let i=0;i<36;i++){
    const actor=squad(b.time,b.state(),b.floor).find(a=>a.id===8);
    const wrist=pose(actor,b.flinches.get(8),b.time)[8], body=b.bodies.get(9);
    assert.ok(length(sub(wrist,body.joints[body.hand]))<.15);
    b.advance(STEP);
  }
  let previous=b.bodies.get(9).joints[1].slice();
  for(let i=0;i<110;i++){
    b.advance(STEP);
    const current=b.bodies.get(9)?.joints[1] || pose(squad(b.time,b.state(),b.floor).find(a=>a.id===9))[1];
    assert.ok(length(sub(current,previous))<.12,"no teleport from the ground to standing");
    previous=current.slice();
  }
  assert.ok(b.orders.has(9) && !b.bodies.has(9));
  assert.equal(kit().round.length,mounted.round.length,"no equipment appears on standing");
  assert.equal(b.orders.get(8).mode,"retreat");
  b.advance(3.1);
  const old=b.orders.get(8);
  assert.equal(old.mode,"cover");
  b.fire(null,[old.x,0,old.z+4.4]);
  b.advance(1.4);
  const changed=b.orders.get(8);
  assert.ok(changed.turns>old.turns);
  assert.notDeepEqual(changed.goal,old.goal);
});

test("a second impact interrupts aid and prevents the injured soldier from standing",()=>{
  const b=scene();
  b.fire(null,[-7.75,0,-1.47]);
  b.advance(2.6);
  assert.equal(b.orders.get(8).buddy,9);
  b.fire({type:"soldier",id:9},b.bodies.get(9).joints[1].slice());
  b.advance(4);
  assert.equal(b.bodies.get(9).damage,2);
  assert.ok(!b.orders.has(9));
  assert.ok(![...b.orders.values()].some(u=>u.buddy===9));
});

test("a hull strike buckles surviving plates, ejects suspension and ignites surviving bays",()=>{
  const b=scene();
  b.hitVehicle();
  b.build();
  assert.equal(b.pieces.filter(p=>p.type==="suspension").length,2);
  assert.ok(b.targets.find(m=>m.type==="vehicle").data.buckle.length>=16);
  b.advance(.48);
  assert.equal(b.stats.secondary,0);
  b.advance(.05);
  assert.equal(b.stats.secondary,1);
  b.advance(1.12);
  assert.equal(b.stats.secondary,2);
  assert.equal(b.build().events.filter(e=>e.secondary).length,2);
  b.reset(8.45,false);
  for(let i=0;i<5;i++) b.hitVehicle();
  b.advance(2);
  assert.equal(b.sections.size,8);
  assert.equal(b.stats.secondary,0);
});

test("fragments ricochet from the outer hull but pass through a missing bay",()=>{
  const b=scene();
  const shard=()=>({center:[APC[0],1.2,APC[2]+1.36],velocity:[0,0,-5],spin:2});
  const first=shard();
  assert.ok(ricochet(first,b.state()).spark);
  assert.ok(first.velocity[2]>0 && first.velocity[2]<5);
  assert.equal(ricochet(first,b.state()),undefined);
  b.sections.add(5);
  const next=shard();
  assert.equal(ricochet(next,b.state()),undefined);
  assert.equal(next.velocity[2],-5);
});

test("unsupported lining falls later and a reset cancels any pending collapse",()=>{
  const b=scene();
  const wall=b.props.find(p=>p.type==="wall" && Math.abs(p.box.lower[0]-5)<.51);
  b.fire(wall,middle(wall.box));
  const open=b.broken.size;
  b.advance(.14);
  assert.equal(b.stats.caveIns,0);
  b.advance(.74);
  assert.ok(b.stats.caveIns>0 && b.broken.size>open);
  assert.ok(b.build().events.some(e=>e.timber));
  b.reset(8.45,false);
  b.fire(wall,middle(wall.box));
  b.reset(0,false);
  b.advance(1);
  assert.equal(b.stats.caveIns,0);
  assert.equal(b.broken.size,0);
});

test("a pressure wave strips snow once per tree, leaves breath visible and resets cleanly",()=>{
  const b=scene();
  b.fire(null,[-7.02,0,4.27]);
  assert.equal(b.shed.size,0);
  b.advance(.37);
  const after=b.build();
  assert.ok(after.events.some(e=>e.tips?.length));
  assert.ok(after.events.some(e=>e.breath));
  assert.ok(b.shed.size>0);
  const exposed=row=>row.some((v,i)=>i%16===15 && Math.floor(v)===14);
  assert.ok(exposed(after.scenery.bough));
  const powder=b.stats.powder;
  b.fire(null,[-7.02,0,4.27]);
  b.advance(.65);
  assert.equal(b.stats.powder,powder);
  b.reset(8.45,false);
  assert.ok(!exposed(b.build().scenery.bough));
});

test("picking without firing tracks a soldier through a fall and single step ignores slow motion",()=>{
  const b=scene(), c=fieldControls(), cam={...play};
  const guard=()=>b.targets.find(m=>m.type==="soldier" && m.id===0);
  c.command("follow");
  assert.ok(c.pick(b,cam,view,...project(view,guard().position),700));
  assert.equal(c.debug().following,0);
  assert.equal(b.interactive,false);
  b.fire(guard(),guard().position.slice());
  b.advance(.48);
  b.build();
  c.track(cam,b.targets,b.state().offset);
  assert.deepEqual([cam.pan,cam.lookY,cam.focusZ],guard().position);
  c.command("pan");
  assert.equal(c.debug().following,null);
  assert.ok(c.down(0,0));
  const x=cam.pan;
  c.move(.3,.1,cam,view);
  assert.notEqual(cam.pan,x);
  c.up();
  c.command("speed");
  assert.equal(c.elapsed(1,false),.35);
  c.command("speed");
  assert.equal(c.elapsed(1,false),.1);
  assert.equal(c.elapsed(1,true),0);
  c.command("step");
  assert.equal(c.elapsed(1,true),STEP);
  assert.equal(c.elapsed(1,true),0);
  c.reset();
  assert.ok(c.automatic && c.rate===1);
});

test("right-drag pans, middle-drag orbits, clicks still fire in pan mode, and wheel zooms toward the pointer",()=>{
  const b=scene(), c=fieldControls(), cam={...play,minPitch:.24,maxPitch:1.39};
  // Right-drag pans directly in default orbit mode without firing.
  assert.ok(c.down(0,0,{button:2,clientX:400,clientY:300}));
  assert.equal(c.move(.002,.002,cam,cameraFrame(cam,1200,700),{clientX:401,clientY:301}),false);
  assert.equal(cam.pan,play.pan);
  assert.equal(c.move(.2,-.1,cam,cameraFrame(cam,1200,700),{clientX:520,clientY:335}),true);
  assert.notEqual(cam.pan,play.pan);
  assert.equal(c.up(),null);
  assert.equal(c.automatic,false);

  // Middle-drag orbits without firing; Shift + middle-drag pans.
  const yaw0=cam.yaw, pitch0=cam.pitch;
  assert.ok(c.down(0,0,{button:1,clientX:400,clientY:300}));
  assert.equal(c.move(.1,-.1,cam,cameraFrame(cam,1200,700),{clientX:460,clientY:340}),true);
  assert.ok(cam.yaw<yaw0 && cam.pitch>pitch0);
  assert.equal(c.up(),null);

  const panBeforeShiftMmb=cam.pan;
  assert.ok(c.down(0,0,{button:1,shiftKey:true,clientX:400,clientY:300}));
  assert.equal(c.move(.15,0,cam,cameraFrame(cam,1200,700),{clientX:490,clientY:300}),true);
  assert.notEqual(cam.pan,panBeforeShiftMmb);
  assert.equal(c.up(),null);

  // Shift + left-drag pans directly; Alt + left-drag orbits directly without firing.
  const panBeforeShiftLmb=cam.pan;
  assert.ok(c.down(0,0,{button:0,shiftKey:true,clientX:400,clientY:300}));
  assert.equal(c.move(-.15,0,cam,cameraFrame(cam,1200,700),{clientX:310,clientY:300}),true);
  assert.notEqual(cam.pan,panBeforeShiftLmb);
  assert.equal(c.up(),null);

  const yawBeforeAlt=cam.yaw;
  assert.ok(c.down(0,0,{button:0,altKey:true,clientX:400,clientY:300}));
  assert.equal(c.move(.1,0,cam,cameraFrame(cam,1200,700),{clientX:450,clientY:300}),true);
  assert.notEqual(cam.yaw,yawBeforeAlt);
  assert.equal(c.up(),null);

  // In Pan mode: jittery left-click still returns "click" without panning; right-drag orbits; right-click exits Pan.
  c.command("pan");
  const panSteady=cam.pan, zSteady=cam.focusZ;
  assert.ok(c.down(0,0,{button:0,clientX:400,clientY:300}));
  assert.equal(c.move(.005,.005,cam,cameraFrame(cam,1200,700),{clientX:403,clientY:303}),false);
  assert.equal(cam.pan,panSteady);
  assert.equal(cam.focusZ,zSteady);
  assert.equal(c.up(),"click");

  const yawInPan=cam.yaw;
  assert.ok(c.down(0,0,{button:2,clientX:400,clientY:300}));
  assert.equal(c.move(.1,0,cam,cameraFrame(cam,1200,700),{clientX:460,clientY:300}),true);
  assert.notEqual(cam.yaw,yawInPan);
  assert.equal(c.up(),null);
  assert.equal(c.debug().mode,"pan");

  assert.ok(c.down(0,0,{button:2,clientX:400,clientY:300}));
  assert.equal(c.up(),null);
  assert.equal(c.debug().mode,"orbit");

  // Wheel zooms toward the world ground point under the cursor.
  const zoomCam={...play,pan:0,focusZ:0,dist:16};
  const oldFrame=cameraFrame(zoomCam,1200,700);
  const groundPoint=(frame,nx,ny)=>{
    const {basis:m,half,center}=frame;
    const o=center.map((v,i)=>v+nx*half[0]*m[i]+ny*half[1]*m[3+i]);
    const t=(o[1]-zoomCam.lookY)/m[7];
    return [o[0]-m[6]*t,zoomCam.lookY,o[2]-m[8]*t];
  };
  const before=groundPoint(oldFrame,.45,.3);
  zoomCam.dist=8;
  c.wheel(.45,.3,16,8,zoomCam,oldFrame);
  const after=groundPoint(cameraFrame(zoomCam,1200,700),.45,.3);
  assert.ok(length(sub(before,after))<1e-5,"world point under cursor stays fixed during wheel zoom");

  // Right-drag pan releases Follow mode; wheel while following keeps the soldier centered.
  const guard=b.targets.find(m=>m.type==="soldier" && m.id===0);
  c.command("follow");
  assert.ok(c.pick(b,zoomCam,cameraFrame(zoomCam,1200,700),...project(cameraFrame(zoomCam,1200,700),guard.position),700));
  assert.equal(c.debug().following,0);
  const followPan=zoomCam.pan, followZ=zoomCam.focusZ;
  c.wheel(.5,.4,zoomCam.dist,zoomCam.dist*.7,zoomCam,cameraFrame(zoomCam,1200,700));
  assert.equal(zoomCam.pan,followPan);
  assert.equal(zoomCam.focusZ,followZ);
  assert.ok(c.down(0,0,{button:2,clientX:400,clientY:300}));
  assert.equal(c.move(.2,0,zoomCam,cameraFrame(zoomCam,1200,700),{clientX:520,clientY:300}),true);
  assert.equal(c.debug().following,null);
  assert.equal(c.debug().mode,"orbit");
  c.up();
});
