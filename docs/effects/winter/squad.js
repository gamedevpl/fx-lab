// The walking rig and the ragdoll share the same world-space joint layout.
// A shot can therefore release the exact pose that was under the pointer.
import { cross3, norm3, smoothstep, lerp } from "../../src/gl-utils.js";
import { height, trench, APC, bay, gate, rampSurface } from "./geometry.js";

export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const plus=(p,v,k=1)=>[p[0]+v[0]*k,p[1]+v[1]*k,p[2]+v[2]*k];
export const length=v=>Math.hypot(...v);
const unit=v=>norm3(...v);
const midpoint=(a,b)=>plus(a,sub(b,a),.5);
const {sin,cos,max,min,abs,PI,hypot}=Math;

// Legs and shoulders are aligned with the route, even on bends. Once a
// soldier is down the solver owns the pose and the route no longer moves it.
export function squad(t,state,floor=height) {
  const people=[];
  function add(id,x,z,phase,dir,kneel,base=floor(x,z),pace=0){
    people.push({id,x,z,phase,dir,kneel,base,pace,floor});
  }
  add(0,-1.7,-3.94,t*1.8,.12,1);
  add(1,2.32,-3.87,t*1.9,.52,1);
  for(let i=0;i<3;i++){
    const run=(t-(state.delays?.get(i+2)||0))*(1+.061*sin(i*7.31));
    const x=-6.25+1.91*i+1.79*run, z=3.45+.46*sin(i*7+x*.63);
    if(x<32) add(2+i,x,z,run*7.64+i*3,-.25*cos(i*7+x*.63),0,floor(x,z),.94);
  }
  // Two files travel with the hull from the start. Each person advances
  // from their own place in the queue, ducks under the lintel and turns
  // only after clearing the end of the ramp.
  for(let i=0;i<7;i++){
    const exit=5.17+i*.57, lane=i%2?1:-1;
    const queue=1.09+Math.floor(i/2)*1.047;
    const radius=.918+i*.064, speed=1.82;
    const edge=gate.length*sin(gate.angle)-.06*cos(gate.angle);
    const stop=6+i*.77;
    function route(u){
      const dt=max(0,u+queue/speed+.15);
      const along=speed*(dt<.3?dt*dt/.6:dt-.15)-queue;
      const travel=along+.49*max(0,u-.84);
      const turn=min(PI,max(0,travel-edge)/radius);
      const forward=min(stop,max(0,travel-edge-PI*radius));
      const x=state.x+gate.x-min(edge,travel)-radius*sin(turn)+forward;
      let z=APC[2]+lane*(.405+radius*(1-cos(turn)));
      if(lane<0) z+=smoothstep(.2,stop,forward)*(trench(x)-z);
      else z+=.31*sin(forward*.82)*smoothstep(0,1,forward);
      return {x,z,travel,forward};
    }
    const u=t-exit-(state.delays?.get(i+5)||0);
    // A hit interrupts unloading. Passengers visible at impact are handled
    // by the same joint solver as troops outside the carrier.
    if(state.age>=0 && t-state.age<exit-1e-8) continue;
    const {x,z,travel,forward}=route(u), prev=route(u-.045);
    const velocity=hypot(x-prev.x,z-prev.z)/.045;
    const slow=smoothstep(stop-.65,stop,forward);
    const heading=velocity<.001?PI:Math.atan2(prev.z-z,x-prev.x);
    const angle=.27+i*.143-heading;
    const dir=heading+slow*Math.atan2(sin(angle),cos(angle));
    const duck=1-smoothstep(.04,1.19,travel);
    const surface=(a,b)=>rampSurface(state,a,b,floor(a,b));
    const phase=PI*((min(travel,edge)+queue)/.561+max(0,travel-edge)/.804+i);
    const pace=min(1,velocity/1.82)*(1-slow);
    people.push({id:i+5,x,z,phase,dir,kneel:lane>0?slow:0,base:surface(x,z),pace,
      floor:surface,aboard:travel<0,onRamp:travel>=0 && travel<edge,duck,stride:lerp(.28,.402,smoothstep(edge-.28,edge+.28,travel))});
  }
  // A live order supersedes the scripted route, including for a runner
  // whose original track has since left the scene.
  if(state.orders) for(const unit of state.orders.values()){
    const existing=people.find(p=>p.id===unit.id);
    const actor=existing||{};
    const {id,x,z,dir,kneel,phase,pace,stumble,aid,reach,scan,mode}=unit;
    Object.assign(actor,{id,x,z,dir,kneel,phase,pace,stumble,aid,reach,scan,mode,
      base:floor(x,z),floor,aboard:false,onRamp:false,duck:0,stride:.39});
    if(!existing) people.push(actor);
  }
  // A falling character can be above the sampled terrain for several ticks.
  if(state.support) for(const actor of people){
    const support=state.support.get(actor.id);
    if(!support || actor.aboard || actor.onRamp) continue;
    actor.terrainY=actor.base;
    actor.base=max(actor.base,support.y);
    actor.drop=actor.base-actor.terrainY;
    actor.land=landingBend(t-support.landed);
  }
  return people;
}

function landingBend(dt){
  return smoothstep(0,.105,dt)*(1-smoothstep(.105,.47,dt));
}

// Drop off a lip under gravity. Retain the vertical speed on the descent
// and absorb the landing through the knees instead of snapping to the floor.
export function stepSupport(actor,t,support){
  const {id,terrainY=actor.base}=actor;
  const prev=support.get(id);
  let speed=0, y=terrainY, landed=prev?.landed??-Infinity;
  if(prev && !actor.aboard && !actor.onRamp){
    speed=prev.speed-9.81*STEP;
    y=prev.y+speed*STEP;
    if(y<=terrainY){
      if(speed<-2.1) landed=t;
      speed=0;
      y=terrainY;
    }
  }
  support.set(id,{y,speed,landed});
}

// Index 0 is the pelvis, 1 the chest, 2 the head. Each side has a hip,
// knee, ankle, shoulder, elbow and wrist. Knees use a two-link solution.
// Two rigid links with a preferred bend direction. Project the pole onto
// the joint plane so the knee follows the foot even on the trench slope.
export function solveJoint(start,end,pole,a,b){
  const chord=sub(end,start), d=max(.00001,length(chord)), axis=unit(chord);
  const x=(d*d+a*a-b*b)/(2*d);
  const radius=Math.sqrt(max(0,a*a-x*x));
  const bend=unit(cross3(axis,cross3(pole,axis)));
  return plus(plus(start,axis,x),bend,radius);
}
// A pressure wave interrupts the action. The torso recoils first, then the
// supporting foot catches the weight. Hands stay up until the threat passes.
export function response(reaction,t){
  if(!reaction || t<reaction.start) return 0;
  const age=t-reaction.start;
  return reaction.force*smoothstep(0,.14,age)*(1-smoothstep(reaction.hold,reaction.hold+.83,age));
}
export function pose(actor,reaction=null,t=0) {
  const {x,z,base,phase,dir,pace,floor,duck=0,stumble=0,aid=0}=actor;
  const age=reaction?t-reaction.start:99;
  // A glancing impact bends the spine away from the impulse, plants a
  // recovery foot and draws both hands in before the gait resumes.
  const recoil=age>=0 && age<1.6?(1-Math.exp(-29*age))*Math.exp(-2.6*age)*reaction.force:0;
  const flinch=response(reaction,t);
  const brace=smoothstep(.06,.68,flinch);
  const catchStep=flinch*smoothstep(.07,.31,age);
  const stagger=sin(PI*smoothstep(.06,.31,age))*flinch;
  const airborne=smoothstep(.05,.46,actor.drop||0);
  const kneel=max(actor.kneel,stumble,flinch*.63,(actor.land||0)*.62,airborne*.32);
  const run=pace*(1-kneel);
  const push=reaction?.axis||[0,0,0];
  const turn=flinch*.47*(push[2]*cos(dir)+push[0]*sin(dir));
  const fwd=[cos(dir+turn),0,-sin(dir+turn)], side=[sin(dir+turn),0,cos(dir+turn)];
  const p=(u,v,w)=>[x+u*fwd[0]+w*side[0],base+v,z+u*fwd[2]+w*side[2]];
  const away=push[0]*side[0]+push[2]*side[2];
  const feet=[];
  let waist=lerp(lerp(.884,.539,kneel)+.039*run*cos(phase*2),.461+.022*run*cos(phase*2),duck)+.012*sin(phase*.45);
  waist-=stumble*.192+aid*.172+flinch*lerp(.058,.17,actor.kneel);
  for(const s of [-1,1]){
    const f=(phase/(2*PI)+(s===1 ? .5:0))%1;
    // Match stance velocity to forward travel to reduce foot sliding.
    const step=actor.stride??.392;
    const stride=step*(f<.5?1-4*f:-1+2*smoothstep(.5,1,f));
    const lift=f<.5?0:sin(2*PI*(f-.5))**1.25;
    const footX=-.12*stumble+lerp(stride*run+s*.105*(1-run),s>0 ? .37:-.46,kneel);
    const stepping=s===(away<0?-1:1);
    const foot=plus(p(footX,0,.136*s),push,catchStep*(stepping?.34:.045));
    // Shorten the stride into a rising bank and tuck both knees in flight.
    let surface=floor(foot[0],foot[2]);
    for(let i=0;i<6 && surface>base+.29;i++){
      const pull=smoothstep(.29,.62,surface-base)*.51;
      foot[0]=lerp(foot[0],x,pull);
      foot[2]=lerp(foot[2],z,pull);
      surface=floor(foot[0],foot[2]);
    }
    surface=max(surface,base-.184+.26*airborne);
    foot[1]=surface+.103+.235*run*lift+(stepping?.114*stagger:0);
    const span=hypot(foot[0]-x-.101*s*side[0]-push[0]*(.14*recoil+.165*catchStep),
      foot[2]-z-.101*s*side[2]-push[2]*(.14*recoil+.165*catchStep));
    waist=min(waist,foot[1]-base+Math.sqrt(max(.15,.88**2-span**2)));
    feet.push(foot);
  }
  const lean=.82*stumble+.65*aid+lerp(.075+.122*run+.251*flinch+.021*cos(phase*.5)*(1-run),.59,duck);
  const sway=.089*sin(phase)*run+.023*sin(phase*.66)*(1-run)+.129*stumble;
  const pelvis=plus(p(0,waist,0),push,.14*recoil+.165*catchStep);
  const torso=unit(plus([lean*fwd[0]+side[0]*sway,.52,lean*fwd[2]+side[2]*sway],push,.35*recoil-.056*catchStep));
  const chest=plus(pelvis,torso,.525), neck=plus(chest,torso,.178);
  const j=[pelvis,chest,plus(plus(neck,fwd,.071+.086*flinch),torso,-.068*brace)];
  for(const s of [-1,1]){
    const hip=plus(pelvis,side,.101*s), ankle=feet[s===1?1:0];
    const knee=solveJoint(hip,ankle,plus(fwd,side,.12*s),.445,.445);
    const twist=s*(.052*run*sin(phase)+.022*cos(phase*.58));
    const shoulder=plus(plus(plus(chest,side,.205*s),fwd,twist),torso,-.046);
    const guard=duck*(s>0?.085:.16);
    const grip=plus(plus(plus(chest,fwd,(s>0 ? .258:.465)-guard),side,.045+s*.021),
      torso,-.107-.034*duck+.027*run*cos(phase*2));
    const protect=s<0 ? plus(plus(j[2],side,-.16),torso,.035)
      : plus(plus(plus(chest,torso,-.25),fwd,.208),side,.19);
    const wrist=grip.map((v,k)=>lerp(v,protect[k],brace));
    // The nearest hand checks the fall. During assistance it reaches
    // towards the other soldier's actual shoulder, within arm's length.
    if(s<0 && (stumble>0 || aid>0)){
      const plant=p(.68,0,-.24);
      plant[1]=max(base-.12,floor(plant[0],plant[2]))+.057;
      const goal=aid>stumble && actor.reach?actor.reach:plant;
      const delta=sub(goal,shoulder);
      const touch=plus(shoulder,delta,min(1,.575/max(.001,length(delta))));
      for(let k=0;k<3;k++) wrist[k]=lerp(wrist[k],touch[k],max(stumble,aid));
    }
    const elbow=solveJoint(shoulder,wrist,plus([0,-1,0],side,s*.48),.301,.28);
    j.push(hip,knee,ankle,shoulder,elbow,wrist);
  }
  return j;
}

const boneLinks=[
  [0,1],[1,2],[0,2],[3,9],[6,12],[3,12],[6,9],[3,6],[9,12],[3,1],[9,1],
  [6,0],[12,0],[6,2],[12,2],[4,10,.23],[5,11,.12],[7,13,.11],
];
for(const k of [3,9]) boneLinks.push([0,k],[k,k+1],[k+1,k+2],[1,k+3],[k+3,k+4],[k+4,k+5],
  [k,k+2,.014],[k+3,k+5,.011],[1,k+4,.039],[k+1,1,.037],[k+5,0,.018]);

export function release(joints,velocity) {
  return {
    damage:1,velocity,joints:joints.map(p=>p.slice()), previous:joints.map(p=>p.slice()), awake:0,
    links:boneLinks.map(([a,b,stiffness=1])=>[a,b,length(sub(joints[a],joints[b])),stiffness]),
  };
}
export const STEP=1/90;

export function kick(body,dx,dz,force,spin) {
  body.awake=2.3;
  body.air=0;
  body.impulse=[dx,0,dz];
  const center=body.joints[0];
  body.previous=body.joints.map(([x,y,z],i)=>{
    const axial=y-center[1], twist=(i%2?1:-1)*.28;
    const speed=(3.85+1.77*axial+twist)*force;
    return [x-STEP*(dx*speed+spin*(z-center[2])+(body.velocity?.[0]||0)),y-STEP*(force*(4.4-.5*axial)+twist),
      z-STEP*(dz*speed-spin*(x-center[0])+(body.velocity?.[2]||0))];
  });
  body.velocity=null;
}
const radii=[.184,.207,.158,.13,.097,.083,.118,.074,.059,.13,.097,.083,.118,.074,.059];
export function fall(body,floor,state) {
  if(body.awake<=0) return;
  body.awake-=STEP;
  const {joints,previous,links}=body;
  for(let i=0;i<joints.length;i++){
    const p=joints[i], prev=previous[i];
    for(let k=0;k<3;k++){
      const delta=(p[k]-prev[k])*.996;
      prev[k]=p[k];
      p[k]+=delta;
    }
    p[1]-=9.81*STEP*STEP;
  }
  // For the first landing, reach down on the falling side and tuck the
  // head. The arm constraints distribute the contact impulse to the torso.
  body.air+=STEP;
  // Fold the knees in flight, then reach out along the direction of fall.
  // Counter-move the pelvis/chest to keep these internal forces balanced.
  if(body.air<.5){
    const tuck=sin(body.air*PI*2);
    for(const i of [4,10]) {
      joints[i][1]+=.0017*tuck;
      joints[0][1]-=.0017*tuck;
    }
  }
  if(body.air<1.6 && joints[1][1]<previous[1][1]){
    const gap=joints[1][1]-floor(joints[1][0],joints[1][2]);
    const brace=smoothstep(.18,.42,gap)*(1-smoothstep(.58,1.04,gap));
    for(const i of [8,14]) {
      const hand=joints[i], chest=joints[1];
      const goal=plus(chest,body.impulse,.28);
      goal[1]=floor(hand[0],hand[2])+.06;
      for(let k=0;k<3;k++){
        const d=(goal[k]-hand[k])*.017*brace;
        hand[k]+=d;
        chest[k]-=d*.25;
      }
    }
    joints[2][1]+=.002*brace;
  }
  for(let pass=0;pass<6;pass++){
    for(const [a,b,len,stiff] of links){
      const p=joints[a], q=joints[b], dx=q[0]-p[0],dy=q[1]-p[1],dz=q[2]-p[2];
      const factor=.5*stiff*(1-len/max(.0001,Math.hypot(dx,dy,dz)));
      p[0]+=dx*factor; p[1]+=dy*factor; p[2]+=dz*factor;
      q[0]-=dx*factor; q[1]-=dy*factor; q[2]-=dz*factor;
    }
    if(pass!==2 && pass!==5) continue;
    for(let i=0;i<joints.length;i++){
      const p=joints[i], prev=previous[i], r=radii[i];
      let ground=floor(p[0],p[2])+r;
      const dx=p[0]-state.x,dz=p[2]-APC[2], ax=3.16+r-abs(dx),az=1.36+r-abs(dz);
      const bayOpen=!state.sections?.size && state.ramp>.08;
      if(bayOpen && dx<1.46 && abs(dz)<.92 && p[1]<gate.clearance && p[1]>.3){
        ground=max(ground,rampSurface(state,p[0],p[2],ground-r)+r);
        if(dx>gate.x){
          p[1]=min(gate.clearance-r-(state.age>=0?.16:0),p[1]);
          p[2]=APC[2]+min(.91-r,max(-.91+r,dz));
          p[0]=min(state.x+1.46-r,p[0]);
          if(state.ramp<.7) p[0]=max(state.x+gate.x+r,p[0]);
        }
      } else if(ax>0 && az>0 && !state.sections?.has(bay(dx,dz))){
        const roof=state.sections?.size?1.54:state.age>=0?1.9:2.04;
        if(p[1]>roof-.14) ground=max(ground,roof+r);
        else {
          const k=ax<az?0:2, shift=k===0?(dx<0?-ax:ax):(dz<0?-az:az);
          p[k]+=shift;
          prev[k]+=shift;
        }
      }
      if(p[1]<ground) {
        const impact=max(0,prev[1]-p[1]);
        p[1]=ground;
        prev[1]=ground-impact*.1;
        for(const k of [0,2]) prev[k]+=(p[k]-prev[k])*.28;
      }
    }
  }
}

const cloth=0x938360, boots=0x38342e, pack=0x6a6447, tape=0x328dcc, dark=0x252928;
const web=0x4f4b39, flap=0x857a55, hardware=0x464c48;
const camouflage=id=>6+(id*.618)%1;

export function looseKit(add,joint,pos,id) {
  const fabric=camouflage(id);
  if(joint===2){
    add("helmet",...pos,.362,.184,.343,cloth,0,0,0,fabric);
    add("round",pos[0],pos[1]-.053,pos[2],.368,.027,.349,tape);
  }else add("pad",...pos,.244,.501,.412,pack,0,0,0,fabric);
}

export function drawTrooper(mesh,j,down=false,flinch=0,actor=null,id=actor?.id||0,sling=null) {
  const {add,beam}=mesh;
  const up=unit(sub(j[1],j[0])), forward=unit(cross3(up,sub(j[12],j[6]))), right=cross3(forward,up);
  const local=(origin,u,v,w)=>plus(plus(plus(origin,forward,u),up,v),right,w);
  const chest=(...args)=>local(j[1],...args);
  // Keep the print fixed to the garment, including when a body rolls.
  const fabric=camouflage(id);
  function part(shape,pos,w,h,d,c,kind=0,x=forward,y=up,z=right) {
    (mesh.data[shape]??=[]).push(
      x[0]*w,x[1]*w,x[2]*w,pos[0], y[0]*h,y[1]*h,y[2]*h,pos[1], z[0]*d,z[1]*d,z[2]*d,pos[2],
      (c>>16)/255,((c>>8)&255)/255,(c&255)/255,kind);
  }
  // Refer twist to the shoulders. A vertical leg has no world-space
  // azimuth, so deriving its roll from the gait would spin the print.
  function sleeve(a,b,w,d){
    const delta=sub(b,a), y=unit(delta);
    let tangent=cross3(y,right);
    if(length(tangent)<.05) tangent=cross3(y,up);
    const x=unit(tangent);
    part("sleeve",midpoint(a,b),w,length(delta),d,cloth,fabric,x,y,cross3(x,y));
  }
  function band(a,b,t,len,width,color){
    const axis=sub(b,a);
    beam(plus(a,axis,t-len),plus(a,axis,t+len),width,width,color,0,"round");
  }
  for(const k of [3,9]){
    const [hip,knee,ankle,shoulder,elbow,hand]=j.slice(k,k+6);
    const side=k===3?-1:1;
    sleeve(hip,knee,.239,.216);
    sleeve(knee,ankle,.193,.182);
    part("pad",plus(midpoint(hip,knee),right,.089*side),.133,.152,.057,pack,fabric);
    band(hip,knee,.826,.047,.192,web);
    band(knee,ankle,.142,.043,.194,web);
    part("pad",knee,.178,.182,.171,web);
    part("pad",plus(knee,forward,.068),.094,.171,.16,0x6e6c57);
    part("pad",plus(knee,forward,.108),.026,.108,.122,0x505045);
    for(const dy of [-.022,.022]) part("pad",local(knee,.121,dy,0),.009,.013,.087,0x686955);
    const cuff=plus(ankle,sub(knee,ankle),.31);
    beam(ankle,cuff,.167,.177,boots,0,"pad");
    band(ankle,knee,.27,.043,.168,web);
    if(actor){
      const [x,y,z]=ankle, dx=cos(actor.dir),dz=-sin(actor.dir);
      const slope=actor.floor(x+.115*dx,z+.115*dz)-actor.floor(x-.115*dx,z-.115*dz);
      const angle=Math.atan(max(-.59,min(.59,slope/.23)));
      // Sole and toe box rotate about the ankle as the foot meets the ramp.
      function boot(u,v,w,h,d,c){
        const dist=u*cos(angle)-v*sin(angle);
        add("pad",x+dist*dx,y+v*cos(angle)+u*sin(angle),z+dist*dz,w,h,d,c,actor.dir,angle);
      }
      boot(.054,-.08,.322,.047,.171,0x222522);
      boot(.052,-.015,.307,.126,.159,boots);
      boot(.029,.031,.147,.079,.152,web);
      for(const u of [.062,.089]) boot(u,.061,.014,.017,.106,0x69604a);
    }else part("pad",plus(ankle,forward,.055),.32,.169,.171,boots);
    sleeve(shoulder,elbow,.187,.178);
    part("pad",shoulder,.18,.173,.169,cloth,fabric);
    part("pad",elbow,.15,.157,.153,pack,fabric);
    sleeve(elbow,hand,.166,.151);
    band(shoulder,elbow,.38,.102,.189,tape);
    band(elbow,hand,.832,.079,.14,web);
    part("pad",hand,.123,.119,.114,boots);
    part("pad",plus(hand,right,side*.048),.104,.077,.034,web);
    part("pad",plus(hand,up,.048),.083,.053,.08,boots);
  }
  part("pad",j[0],.321,.26,.408,pack,fabric);
  part("pad",midpoint(j[0],j[1]),.369,.641,.441,cloth,fabric);
  part("pad",chest(.016,-.233,0),.391,.388,.47,pack,fabric);
  part("pad",chest(0,-.441,0),.398,.081,.464,web);
  part("box",chest(.197,-.44,0),.025,.066,.094,hardware);
  if(down<2){
    part("pad",chest(-.255,-.17,0),.244,.501,.412,pack,fabric);
    part("pad",chest(-.354,-.209,0),.091,.262,.312,flap,fabric);
    part("pad",chest(-.29,.013,0),.228,.134,.411,pack,fabric);
    for(const s of [-1,1]){
      part("pad",chest(-.281,-.219,.201*s),.16,.258,.081,web);
      part("pad",chest(-.28,-.132,.212*s),.176,.062,.088,flap);
      part("box",chest(-.399,-.14,.093*s),.02,.37,.036,web);
      part("box",chest(-.413,-.118,.093*s),.018,.044,.052,hardware);
    }
    part("box",chest(-.285,-.224,0),.223,.041,.461,web);
    part("round",chest(-.264,.113,-.137),.026,.16,.026,dark);
    part("round",chest(-.264,.236,-.137),.011,.22,.011,boots);
  }
  for(const z of [-.126,0,.126]){
    part("pad",chest(.229,-.277,z),.087,.173,.115,web);
    part("pad",chest(.237,-.226,z),.091,.077,.12,flap,fabric);
    part("box",chest(.274,-.269,z),.021,.067,.028,pack);
  }
  for(const z of [-.147,.147]){
    part("pad",chest(.106,-.044,z),.167,.191,.076,web);
    part("pad",chest(.196,-.132,z),.056,.173,.084,flap);
    part("box",chest(.227,-.102,z),.025,.041,.063,hardware);
  }
  part("pad",chest(.014,.007,0),.302,.152,.323,web);

  // Counter the forward lean at the neck. During a flinch the chin
  // tucks back down. Released bodies inherit the shoulder frame.
  const level=actor?(.68-.35*flinch)*Math.atan2(-forward[1],up[1]):0;
  const levelled=plus(forward.map(a=>a*cos(level)),up,sin(level));
  const vertical=cross3(right,levelled);
  const glance=actor ? ((actor.scan||0)+.147*sin(actor.phase*.39+id))*(1-flinch) : 0;
  const gaze=plus(levelled.map(a=>a*cos(glance)),right,sin(glance));
  const ear=cross3(gaze,vertical);
  const headPoint=(u,v,w)=>plus(plus(plus(j[2],gaze,u),vertical,v),ear,w);
  function head(shape,u,v,w,a,b,c,color,kind=0){
    part(shape,headPoint(u,v,w),a,b,c,color,kind,gaze,vertical,ear);
  }
  head("pad",0,-.006,0,.268,.319,.254,0x4f4938);
  head("pad",.062,-.037,0,.184,.174,.216,0xad7550);
  head("pad",.069,-.095,0,.212,.111,.218,id%3===0?0x494d3f:0x655b46,fabric);
  head("pad",.14,-.066,0,.089,.092,.146,web);
  head("pad",.011,-.145,0,.291,.077,.282,pack,fabric);
  if(down<2){
    head("helmet",-.012,.119,0,.362,.184,.343,cloth,fabric);
    head("round",-.012,.032,0,.359,.027,.342,web);
    head("round",-.012,.066,0,.368,.027,.349,tape);
    head("pad",.16,.083,0,.034,.077,.092,web);
    head("box",.176,.084,0,.019,.04,.055,hardware);
    for(const s of [-1,1]){
      head("pad",-.032,-.018,.138*s,.117,.141,.06,dark);
      head("pad",-.036,-.02,.155*s,.093,.113,.055,pack);
      head("pad",.01,.026,.162*s,.17,.029,.024,web);
      head("box",.071,-.001,.118*s,.121,.043,.025,dark);
    }
    beam(headPoint(-.015,-.033,.143),headPoint(.171,-.084,.086),.012,.013,dark);
    head("pad",.171,-.084,.086,.043,.028,.027,dark);
  }
  head("pad",.124,-.006,0,.089,.097,.257,0x151d21);
  for(const s of [-1,1]) head("lens",.151,-.003,.052*s,.057,.076,.133,0x44738a,12);
  if(down && sling==null) return null;
  // A glancing impact leaves the rifle on the sling. Guide it back to
  // the hands as the kneeling pose takes over from the fallen rig.
  const brace=max(smoothstep(.06,.68,flinch),actor?.stumble||0,actor?.aid||0);
  const hang=(a,b)=>a.map((v,k)=>lerp(v,b[k],sling||0));
  const stock=hang(chest(.022,-.051,.105),chest(.029,.053,.249));
  const grip=hang(j[14],chest(.124,-.194,.289));
  const aid=actor?.aid||0;
  const low=plus(plus(plus(grip,forward,.174),up,-.135),right,.21*aid);
  const guard=hang(j[8].map((v,k)=>lerp(v,low[k],brace)),chest(.187,-.394,.31));
  const axis=unit(hang(plus(plus(forward,up,-brace*.75),right,.87*aid),plus(forward.map(a=>a*.3),up,-.95)));
  const barrel=t=>plus(guard,axis,t);
  const tip=barrel(.373);
  beam(stock,grip,.096,.076,dark);
  beam(plus(grip,up,.034),plus(guard,up,.034),.094,.074,hardware);
  beam(grip,guard,.085,.071,dark);
  beam(grip,plus(grip,up,-.142),.065,.054,boots);
  const mag=plus(grip,forward,.099);
  beam(mag,plus(plus(mag,up,-.186),forward,.044),.086,.055,dark);
  part("box",plus(grip,up,.086),.16,.043,.061,dark);
  part("pad",plus(grip,up,.126),.082,.071,.061,hardware);
  beam(guard,tip,.037,.037,dark,0,"round");
  beam(guard,barrel(.145),.076,.071,web,0,"pad");
  for(const t of [.038,.068,.098,.128]) beam(barrel(t),barrel(t+.011),.081,.077,dark);
  beam(barrel(.14),plus(barrel(.14),up,.078),.026,.026,dark);
  beam(barrel(.306),tip,.054,.054,hardware,0,"round");
  beam(tip,barrel(.376),.032,.032,0x0d1010,0,"round");
  return tip;
}
