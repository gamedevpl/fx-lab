// The walking rig and the ragdoll share the same world-space joint layout.
// A shot can therefore release the exact pose that was under the pointer.
import { cross3, norm3, smoothstep, lerp } from "../../src/gl-utils.js";
import { height, trench, APC, bay } from "./geometry.js";

export const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const plus=(p,v,k=1)=>[p[0]+v[0]*k,p[1]+v[1]*k,p[2]+v[2]*k];
export const length=v=>Math.hypot(...v);
const unit=v=>norm3(...v);
const midpoint=(a,b)=>plus(a,sub(b,a),.5);
const {sin,cos,max,min,abs,PI}=Math;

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
    const x=-6.25+1.91*i+1.79*t, z=3.45+.46*sin(i*7+x*.63);
    if(x<32) add(2+i,x,z,t*7.64+i*3,-.25*cos(i*7+x*.63),0,floor(x,z),.94);
  }
  for(let i=0;i<7;i++){
    const u=t-4.72-i*.62;
    if(u<0 || u<state.age) continue;
    const lane=i%2?1:-1, stop=1.6+i*.77;
    function route(dt) {
      const along=Math.min(1,dt/1.26), side=smoothstep(.38,1.57,dt);
      const forward=Math.max(0,dt-1.12);
      const x=state.x-3.49-1.38*sin(along*1.91)+Math.min(stop+4.4,forward*2.31);
      const shelter=smoothstep(1.8+i*.23,4.8+i*.28,dt);
      let z=APC[2]+lane*(.34+side*(1.6+.12*i));
      if(lane<0) z+=shelter*(trench(x)-z);
      else z+=.45*sin(min(forward,(stop+4.4)/2.31)*1.86)*side;
      return [x,z];
    }
    const [x,z]=route(u), [x0,z0]=route(u-.06);
    const halt=Math.max(1.12+(stop+4.4)/2.31,lane<0?4.8+i*.28:0);
    const slow=smoothstep(halt-.24,halt,u);
    const heading=Math.atan2(z0-z,x-x0);
    const dir=lerp(heading,.27+i*.143,slow);
    const h=floor(x,z)+.59*max(0,1-u/.84);
    add(i+5,x,z,u*8.83+i,dir,lane>0?slow:0,h,1-slow);
  }
  return people;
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
export function pose(actor,reaction=null,t=0) {
  const {x,z,base,phase,dir,pace,floor}=actor;
  const age=reaction?t-reaction.start:99;
  // A glancing impact bends the spine away from the impulse, plants a
  // recovery foot and draws both hands in before the gait resumes.
  const recoil=age<1.6?(1-Math.exp(-29*age))*Math.exp(-2.2*age)*reaction.force:0;
  const flinch=age<1.6?smoothstep(0,.15,age)*(1-smoothstep(.35,1.52,age))*reaction.force:0;
  const kneel=max(actor.kneel,flinch*.63), run=pace*(1-kneel);
  const fwd=[cos(dir),0,-sin(dir)], side=[sin(dir),0,cos(dir)];
  const p=(u,v,w)=>[x+u*fwd[0]+w*side[0],base+v,z+u*fwd[2]+w*side[2]];
  const push=reaction?.axis||[0,0,0];
  const away=push[0]*side[0]+push[2]*side[2];
  const feet=[];
  let waist=lerp(.884,.539,kneel)+.039*run*cos(phase*2)+.012*sin(phase*.45);
  for(const s of [-1,1]){
    const f=(phase/(2*PI)+(s===1 ? .5:0))%1;
    // Match stance velocity to forward travel to reduce foot sliding.
    const step=actor.id<5 ? .392:.409;
    const stride=step*(f<.5?1-4*f:-1+2*smoothstep(.5,1,f));
    const lift=f<.5?0:sin(2*PI*(f-.5))**1.25;
    const footX=lerp(stride*run+s*.105*(1-run),s>0 ? .37:-.46,kneel);
    const ramp=max(0,base-floor(x,z));
    const foot=plus(p(footX,0,.136*s),push,flinch*(away*s>0 ? .27:.05));
    let surface=floor(foot[0],foot[2])+ramp;
    // At a steep lip, shorten the step until a boot fits on the bank.
    for(let i=0;i<8 && abs(surface-base)>.41;i++){
      foot[0]=lerp(foot[0],x,.34);
      foot[2]=lerp(foot[2],z,.34);
      surface=floor(foot[0],foot[2])+ramp;
    }
    foot[1]=surface+.103+.235*run*lift;
    const span=Math.hypot(foot[0]-x,foot[2]-z);
    waist=min(waist,foot[1]-base+Math.sqrt(max(.15,.88**2-span**2)));
    feet.push(foot);
  }
  const lean=.075+.122*run+.093*flinch+.021*cos(phase*.5)*(1-run);
  const sway=.036*sin(phase)*run+.018*sin(phase*.66)*(1-run);
  const pelvis=plus(p(0,waist,0),push,.14*recoil);
  const torso=unit(plus([lean*fwd[0]+side[0]*sway,.52,lean*fwd[2]+side[2]*sway],push,.32*recoil));
  const chest=plus(pelvis,torso,.525), neck=plus(chest,torso,.178);
  const j=[pelvis,chest,plus(neck,fwd,.071+.051*flinch)];
  for(const s of [-1,1]){
    const hip=plus(pelvis,side,.101*s), ankle=feet[s===1?1:0];
    const knee=solveJoint(hip,ankle,plus(fwd,side,.12*s),.445,.445);
    const twist=s*(.052*run*sin(phase)+.022*cos(phase*.58));
    const shoulder=plus(plus(plus(chest,side,.205*s),fwd,twist),torso,-.046);
    const guard=flinch*(s>0 ? .17:.32);
    const wrist=plus(plus(plus(chest,fwd,(s>0 ? .258:.465)-guard),side,.045+s*(.021+.105*flinch)),
      torso,-.107+.027*run*cos(phase*2)+flinch*(s>0 ? .034:.265));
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

export function release(joints) {
  return {
    damage:1,joints:joints.map(p=>p.slice()), previous:joints.map(p=>p.slice()), awake:0,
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
    return [x-STEP*(dx*speed+spin*(z-center[2])),y-STEP*(force*(4.4-.5*axial)+twist),
      z-STEP*(dz*speed-spin*(x-center[0]))];
  });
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
      if(ax>0 && az>0 && !state.sections?.has(bay(dx,dz))){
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

const cloth=0x897957, boots=0x302d28, pack=0x64583d, tape=0x367dbd, dark=0x252928;
export function drawTrooper(mesh,j,down=false) {
  const {add,beam}=mesh;
  const up=unit(sub(j[1],j[0])), forward=unit(cross3(up,sub(j[12],j[6]))), right=cross3(forward,up);
  const local=(origin,u,v,w)=>plus(plus(plus(origin,forward,u),up,v),right,w);
  const chest=(...args)=>local(j[1],...args);
  // The shoulder frame carries the vest and equipment even as the body rolls.
  function part(shape,pos,w,h,d,c,kind=0) {
    (mesh.data[shape]??=[]).push(
      ...forward.map(a=>a*w),pos[0], ...up.map(a=>a*h),pos[1], ...right.map(a=>a*d),pos[2],
      (c>>16)/255,((c>>8)&255)/255,(c&255)/255,kind);
  }
  for(const k of [3,9]){
    beam(j[k],j[k+1],.205,.185,cloth,6,"plate");
    beam(j[k+1],j[k+2],.161,.164,pack,6,"plate");
    add("ball",...j[k+1],.19,.175,.174,0x423e31);
    part("ball",plus(j[k+2],forward,.055),.32,.169,.171,boots);
    beam(j[k+3],j[k+4],.16,.155,cloth,6,"plate");
    part("ball",j[k+3],.17,.169,.177,cloth,6);
    beam(j[k+4],j[k+5],.134,.129,cloth,6,"plate");
    beam(midpoint(j[k+3],j[k+4]),plus(j[k+3],sub(j[k+4],j[k+3]),.29),.17,.17,tape,0,"round");
    add("ball",...j[k+5],.115,.115,.122,boots);
  }
  part("ball",j[0],.334,.285,.421,pack,6);
  part("ball",midpoint(j[0],j[1]),.41,.671,.475,cloth,6);
  part("plate",chest(.021,-.233,0),.442,.38,.50,0x665c3e,6);
  if(down<2){
    part("ball",chest(-.263,-.17,0),.31,.53,.416,pack,6);
    part("box",chest(-.317,-.13,0),.129,.218,.348,0x74623e,6);
    part("box",chest(-.293,-.26,0),.191,.035,.398,boots);
    part("box",chest(-.264,.147,-.137),.018,.33,.016,boots);
  }
  for(const z of [-.133,0,.133]) part("box",chest(.234,-.265,z),.076,.164,.109,pack,6);
  for(const z of [-.15,.15]) part("box",chest(.177,-.108,z),.067,.212,.061,0x564f37);
  part("ball",chest(.019,.01,0),.34,.173,.361,pack);
  part("ball",j[2],.271,.31,.277,0xb48461);
  if(down<2){
    part("ball",local(j[2],-.025,.083,0),.371,.265,.356,cloth,6);
    part("round",local(j[2],-.021,.051,0),.377,.036,.364,tape);
    part("plate",local(j[2],-.017,.074,0),.391,.041,.378,cloth,6);
  }
  part("box",local(j[2],.132,.008,0),.069,.082,.231,0x1b2428);
  part("box",local(j[2],.169,.018,0),.016,.031,.18,0x466573);
  if(down) return null;
  const stock=chest(.022,-.051,.105), grip=j[14], tip=plus(j[8],forward,.373);
  beam(stock,grip,.099,.085,dark);
  beam(grip,tip,.052,.059,dark,0,"round");
  beam(grip,j[8],.111,.087,dark);
  beam(grip,plus(grip,up,-.183),.083,.07,boots);
  part("box",plus(grip,up,.085),.15,.066,.073,dark);
  return tip;
}
