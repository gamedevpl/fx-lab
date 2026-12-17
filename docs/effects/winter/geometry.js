// One unit mesh per primitive. The instance stream holds three scaled axes,
// a translation and a material. All dimensions in the scene are in metres.
import { cross3, norm3, smoothstep, mulberry32 } from "../../src/gl-utils.js";

const { sin, cos, abs, hypot, exp, PI } = Math;
const TAU = 2 * PI;

export const APC = [-0.95, 0, 1.05];
// Hinge at the rear edge of the deck. Both the mesh and the gait use
// the upper face of the lowered ramp, measured along the road.
export const gate={x:-3.32,y:.65,angle:2.026,length:1.52,deck:.712,clearance:1.94};
export function rampSurface(state,x,z,ground){
  const along=state.x+gate.x-x, side=Math.abs(z-APC[2]);
  if(side>.91 || along< -4.87 || state.sections?.size) return ground;
  if(along<=0) return gate.deck;
  const angle=gate.angle*state.ramp;
  if(angle<=Math.PI/2 || along>gate.length*sin(angle)-.06*cos(angle)) return ground;
  return Math.max(ground,gate.y+(.06+along*cos(angle))/sin(angle));
}
export const craters = [
  [4.6,-1.7,1.52], [-6.6,-2.5,1.5], [7,5.9,1.25], [-2.7,7,1.6],
  [2,-9,2.1], [-9,6,1], [10,-1,1.15], [-3,-11,1.4], [11,10,2.2],
  [12,-10,1.7], [-13,1,1.8], [-15,-12,2], [-9,13,2], [-1,14,1.5],
];

export function trench(x) {
  return -5.3 - 1.7 * smoothstep(-6,-4,x) + 1.9 * smoothstep(-1,1,x)
    - 2 * smoothstep(6,8,x) + 2.4 * smoothstep(12,14,x);
}
export function height(x,z) {
  const d = abs(z - trench(x));
  const rough = sin(x*2.7 + z)*sin(z*3.1) + .48*sin(x*7.9 - z*8.6);
  let y = (.04*rough + .12*sin(x*.73)*cos(z*.6)) * smoothstep(1.65,4,abs(z-1));
  if (d < 3) y += -1.52*(1-smoothstep(.71,1.04,d)) + (.23+.07*rough)*exp(-6*(d-1.23)**2);
  for (const [cx,cz,r] of craters) {
    if (abs(x-cx)>r*1.6 || abs(z-cz)>r*1.6) continue;
    const a = hypot((x-cx)*(1+.12*sin(cz)),(z-cz)*(1+.12*cos(cx)))/r + rough*.105;
    y += r*((.187+rough*.071)*exp(-17*(a-.96)**2) - .58*(1-smoothstep(.16,.91,a)));
  }
  return y;
}

export function terrain() {
  const vertices = [], indices = [];
  // Concentrate the vertex budget on the central trench and shell holes.
  const extent = 96, row = extent * 2 + 1;
  const coord = i => i*.175 + Math.sign(i)*Math.max(0,abs(i)-80)**2*.34;
  for (let j=-extent; j<=extent; j++) for (let i=-extent; i<=extent; i++) {
    const x=coord(i), z=coord(j), h=height(x,z);
    const n=norm3(height(x-.08,z)-height(x+.08,z), .16, height(x,z-.08)-height(x,z+.08));
    const k=vertices.length/6;
    vertices.push(x,h,z,...n);
    if (i<extent && j<extent) indices.push(k,k+row,k+1, k+row,k+row+1,k+1);
  }
  const verts=new Float32Array(vertices);
  let revision=0;
  // Interpolate the actual two triangles, including every hole cut this take.
  function cell(x) {
    if(abs(x)<=14) return extent+x/.175;
    const i=Math.floor((Math.sqrt(.175**2+1.36*(abs(x)-14))-.175)/.68)+80;
    return extent+Math.sign(x)*(i+(abs(x)-coord(i))/(coord(i+1)-coord(i)));
  }
  function sample(x,z) {
    const u=cell(x),v=cell(z), a=Math.floor(u), b=Math.floor(v);
    if(a<0 || b<0 || a>=row-1 || b>=row-1) return height(x,z);
    const i=6*(a+b*row)+1, j=i+6*row, s=u-a, t=v-b;
    if(s+t<1) return (1-s-t)*verts[i]+s*verts[i+6]+t*verts[j];
    return (s+t-1)*verts[j+6]+(1-t)*verts[i+6]+(1-s)*verts[j];
  }
  // Update only the affected patch, including the lip of the trench. The
  // grid grows coarser near the horizon, so use metre coordinates throughout.
  const original=verts.slice();
  function excavate(x,z,r,depth){
    if(depth<.02) return;
    let changed=false;
    for(let i=0;i<verts.length;i+=6) {
      const dx=verts[i]-x,dz=verts[i+2]-z;
      if(abs(dx)>1.5*r || abs(dz)>1.5*r) continue;
      const d=hypot(dx,dz)/r+.055*sin(11*dx+5*dz)*cos(8*dz);
      if(d>1.41) continue;
      const bowl=1-smoothstep(.03,1,d);
      const rim=.14*exp(-24*(d-1)**2);
      verts[i+1]=Math.min(original[i+1]+.32,Math.max(-2.55,verts[i+1]+depth*(rim-bowl)));
      changed=true;
    }
    if(!changed) return;
    for(let j=1;j<row-1;j++) for(let k=1;k<row-1;k++){
      const i=6*(k+j*row);
      if(abs(verts[i]-x)>1.54*r+.5 || abs(verts[i+2]-z)>1.54*r+.5) continue;
      const tx=(verts[i-5]-verts[i+7])/(verts[i+6]-verts[i-6]);
      const tz=(verts[i+1-6*row]-verts[i+1+6*row])/(verts[i+2+6*row]-verts[i+2-6*row]);
      verts.set(norm3(tx,1,tz),i+3);
    }
    revision++;
  }
  return {vertices:verts,indices,sample,excavate,get revision(){return revision;},
    reset(){if(revision){verts.set(original);revision++;}}};
}

// Profile is a series of (height, radius) pairs. Flat normals keep the
// chamfered rims, helmets and stamped steel panels legible from far away.
function lathe(n, profile) {
  const vertices=[], indices=[];
  function point(i,j) {
    const a=(i+.5)*TAU/n, [y,r]=profile[j];
    return [sin(a)*r,y,cos(a)*r];
  }
  for(let i=0;i<n;i++) for(let j=0;j<profile.length-1;j++){
    const a=point(i,j), b=point(i+1,j), c=point(i+1,j+1), d=point(i,j+1);
    const u=c.map((v,k)=>v-a[k]), v=d.map((v,k)=>v-b[k]);
    const normal=norm3(...cross3(u,v)), k=vertices.length/6;
    for(const p of [a,b,c,d]) vertices.push(...p,...normal);
    if(profile[j][1]) indices.push(k,k+1,k+2);
    if(profile[j+1][1]) indices.push(k,k+2,k+3);
  }
  return {vertices,indices};
}
function cylinder(n,r,top=r) {
  return lathe(n,[[-.5,0],[-.5,r],[.5,top],[.5,0]]);
}
export function primitives(ground=terrain()) {
  return {
    ground, box:cylinder(4,Math.SQRT1_2), round:cylinder(16,.5),
    plate:cylinder(8,.54,.42), cone:cylinder(7,.5,.015),
    ball:lathe(8,[[-.5,0],[-.34,.4],[0,.52],[.34,.4],[.5,0]]),
  };
}
export function batch() {
  const data = {};
  // Optional yaw, local roll and local pitch. Kind 1 receives a snow cap,
  // 2 is APC paint, 3 emissive, 4 earth, 9 rubber, 10 bare steel, 11 optics.
  function add(shape,x,y,z,w,h,d,col,ry=0,rz=0,rx=0,kind=0) {
    const a=cos(ry), b=sin(ry), c=cos(rz), s=sin(rz), f=cos(rx), g=sin(rx);
    (data[shape] ??= []).push(
      a*c*w, s*w, -b*c*w, x,
      (b*g-a*s*f)*h, c*f*h, (a*g+b*s*f)*h, y,
      (b*f+a*s*g)*d, -c*g*d, (a*f-b*s*g)*d, z,
      (col>>16)/255, ((col>>8)&255)/255, (col&255)/255, kind
    );
  }
  function beam(p,q,w,d,col,kind=0,shape="box") {
    const x=q[0]-p[0],y=q[1]-p[1],z=q[2]-p[2];
    add(shape,p[0]+x/2,p[1]+y/2,p[2]+z/2,w,hypot(x,y,z),d,col,
      Math.atan2(-z,x),-Math.atan2(hypot(x,z),y),0,kind);
  }
  return {data,add,beam};
}

export function field() {
  const mesh=batch(), props=[];
  let {add,beam}=mesh;
  function prop(type,draw) {
    const group=batch();
    ({add,beam}=group);
    draw();
    props.push({type,id:props.length,data:group.data});
    ({add,beam}=mesh);
  }
  const rng=mulberry32(2731), pick=items=>items[Math.floor(rng()*items.length)];
  const steel=0x424341, wood=0x5c4737, snow=0xe6edf2;
  add("ground",0,0,0,1,1,1,snow,0,0,0,4);
  // A plank floor and retaining walls follow the cut in the height field.
  for(let i=-48;i<48;i++) {
    const x=i*.5, z=trench(x);
    prop("floor",()=>add("box",x,-1.35,z,.48,.12,1.64,wood));
    for(const sign of [-1,1]){
      const a=z+sign*.79, b=trench(x+.5)+sign*.79;
      prop("wall",()=>{
        if(i%2===0) add("box",x,-.55,a-sign*.09,.14,1.78,.14,wood,0,.03,0,1);
        for(let j=0;j<6;j++){
          const y=-1.24+j*.26;
          beam([x,y,a],[x+.5,y,b],.246,.11,pick([wood,0x765d46,0x654e3b]),j===5?1:0);
        }
      });
      if (i%2===0 && (i+36)%9<6) {
        const zz=z+sign*1.27, h=height(x,zz);
        prop("bags",()=>{
          for(let l=0;l<(i%4?1:2);l++) add("ball",x,h+.07+l*.19,zz,1.18,.36,.57,0x918369,rng()*.16,0,0,1);
        });
      }
    }
  }
  // Rim scree, ripped soil and splinters.
  for(const [x,z,r] of craters) prop("scree",()=>{for(let j=0;j<80;j++){
    const a=rng()*TAU, dist=r*(.62+1.17*rng()**2), size=.043+.22*rng()**3;
    const px=x+dist*cos(a), pz=z+dist*sin(a);
    add("plate",px,height(px,pz),pz,size,size*(.35+rng()),size*1.64,
      pick([0x4c423d,0x716359,0x343338,0x867c73]),a,rng(),rng());
  }});
  function barricade(x,z) {
    const h=height(x,z)+.64, yaw=rng()*2;
    for (const tilt of [-.79,.79]){
      add("box",x,h,z,.125,2.28,.071,steel,yaw,tilt,0,1);
      add("box",x,h,z,.061,2.28,.151,steel,yaw,tilt);
    }
    add("box",x,h,z,.131,2.17,.142,steel,yaw+PI/2,PI/2,0,1);
    add("box",x,h,z,.36,.25,.25,0x655847,yaw,0,0,1);
  }
  for (const p of [[-5,5.5],[.4,6.8],[3.3,6.25],[9,4.9],[8,-2.4],[-8.75,-1.62],[-11,4.7],[10,-3.7],[13,5.6],[-8,-8],[5,-9]]) prop("barrier",()=>barricade(...p));
  // Low concertina wire and weathered posts along the near defensive line.
  for(let x=-18;x<19;x+=2) {
    if(x===4 || x===6) continue;
    prop("wire",()=>{
      const z=5.45+.32*sin(x*.5);
      add("box",x,.35,z,.09,1,.1,wood,0,rng()*.2,0,1);
      for(const y of [.38,.73]) beam([x,y,z],[x+2,y,5.45+.32*sin(x*.5+1)],.024,.024,steel);
      for(let i=0;i<5;i++) {
        const px=x+.4*i;
        add("box",px,.73,5.45+.32*sin(px*.5),.03,.22,.025,steel,0,.7);
      }
    });
  }
  // Snow-covered firs with broken branch silhouettes.
  function pine(x,z,h) {
    const y=height(x,z);
    add("round",x,y+h*.34,z,.26,h*.8,.26,wood);
    for(let i=0;i<7;i++){
      const s=h*(.22-.024*i), py=y+h*(.15+.113*i);
      add("cone",x,py+s*.72,z,1.97*s,1.98*s,1.97*s,0x253d40,i);
      for(let j=0;j<8;j++){
        const a=j*TAU/8+i*.54, r=s*(.6+rng()*.34);
        const px=x+cos(a)*r*.78, pz=z-sin(a)*r*.78;
        add("ball",px,py,pz,r*1.42,.51*s,.74*s,0x2d4645,a,-.4);
        add("plate",px,py+(.16+rng()*.09)*s,pz,r*(.9+rng()*.34),.21*s,.57*s,snow,a,-.38);
      }
    }
    add("cone",x,y+h*.962,z,h*.125,h*.248,h*.125,snow);
  }
  for(const p of [[-17,-14,6],[-15,-13,4.2],[-16,11,5.5],[-18,9,7],[14,12,5.2],
    [16,11,4.2],[11,-15,6.2],[11,-17,4.7],[-6,-15,5.8],[-4,-17,7.2],[3,16,5.4],
    [-10.4,4.7,4.6],[-11.8,5.3,3.2],[-7.55,-8.9,4.9],[8.65,-9.6,4.8],[9.9,-9.1,3.5],[10.45,6.7,4.9]]) prop("fir",()=>pine(...p));
  // Splintered trunks and bare forks on the exposed stretch of field.
  for(const [x,z,h] of [[-10,-2,2.9],[-8.7,6,2.3],[8.46,7,3.8],[10,-5,2.5],[-4,9,1.9],[-9,-9,4.8],[1,-10,2.9]]){
    prop("tree",()=>{
      const root=height(x,z);
      const pt=t=>[x+t*.32,root+t*h,z+.24*t];
      beam(pt(-.12),pt(1),.18,.19,0x43332a,0,"plate");
      for(let j=0;j<11;j++){
        const f=.24+rng()*.71, a=rng()*TAU, len=h*(.16+.26*rng());
        const b=pt(f), tip=[b[0]+len*cos(a),b[1]+len*.72,b[2]+len*sin(a)];
        beam(b,tip,.063,.071,0x493935,0,"cone");
        for(let k=0;k<4;k++){
          const w=.34+.14*k, fork=b.map((v,i)=>v+(tip[i]-v)*w);
          beam(fork,[fork[0]+.28*cos(a+k),fork[1]+len*.36,fork[2]+.32*sin(a+k)],.033,.036,0x4c3a2f,0,"cone");
        }
      }
    });
  }
  for(let j=0;j<65;j++){
    const x=rng()*40-20,z=rng()*35-17;
    if(abs(z-1)<3.8 || abs(z-trench(x))<1.6) continue;
    const h=height(x,z),size=.22+.85*rng()**2;
    prop("brush",()=>{for(let i=0;i<5;i++) beam([x,h-.1,z],[x+(rng()-.5)*size,h+size*rng(),z+(rng()-.5)*size],.04,.045,wood);});
  }
  // A faded canvas field shelter bridging one end of the trench.
  const tx=-3.6,tz=-7;
  prop("shelter",()=>{
    for (const side of [-1,1]) {
      add("box",tx,1.83,tz+side*.98,3.8,.12,2.33,0x807961,0,0,side*.5,5);
      add("box",tx,.63,tz+side*1.86,3.57,1.42,.09,0x787359);
      for(let j=-1;j<=1;j++){
        add("box",tx+j*1.75,1.893,tz+side*.98,.045,.02,2.38,0x645e4d,0,0,side*.5);
      }
      for (let j=-1;j<=1;j++){
        const x=tx+j*1.75;
        beam([x,0,tz+side*1.84],[x,1.39,tz+side*1.84],.1,.1,wood);
        beam([x,1.36,tz+side*1.8],[x+.27*j,0,tz+side*2.85],.025,.025,0x302a22);
      }
    }
  });
  for (let x=2;x<=8;x+=1.36) for (const z of [-8,-8.95]) {
    prop("crate",()=>{
      add("box",x,.32,z,1.25,.84,.86,0x62563b,0,0,0,1);
      for (const s of [-1,1]) add("box",x+s*.43,.34,z,.08,.84,.89,steel);
    });
  }
  return {fixed:mesh.data,props};
}

// Each axle has two independently removable hull bays. Picking, collision
// and rendering all consult the same set of missing sections.
export const axles=[-2.26,-.77,.76,2.18];
export function bay(x,z) {
  return Math.max(0,Math.min(3,Math.floor((x+3)/1.5)))*2+(z<0?0:1);
}
// The same assemblies are rendered on the carrier and released as rigid bodies.
const paint=0x657051, trim=0x444c3c, dark=0x1b2428, plate=0x88906c;
export function fittings(add,state) {
  const {age,offset,sections}=state;
  const damage=smoothstep(.03,.31,age);
  const bounce=(age>0 ? .27*exp(-age*4)*sin(age*18):0)+(state.jolt||0);
  const tilt=state.tilt||0;
  function part(shape,x,y,z,w,h,d,c,ry=0,rz=0,rx=0,kind=2,bayX=x) {
    if(sections?.size){
      const section=bay(bayX,z);
      if(sections.has(section)) return;
      const ax=section>>1;
      const sag=state.lost.has(axles[ax]+":"+(z<0?-1:1)) ? .27:.055;
      y-=sag+.09*sin(ax*13+z);
      rz+=.08*sin(ax*6.8+z*2);
      rx+=.074*cos(ax*11);
      if(kind===2) c=y>1.3?0x383432:0x282728;
    }
    if(kind===3 && age>=0) c=0x302a22;
    // The fractional part seeds the finish in object space, even after ejection.
    const seed=kind===9 ? .5 : .5+.4*sin(17*x+13*z+5*w);
    add(shape,x+state.x,y+bounce-.16*damage+z*tilt,z+APC[2],w,h,d,c,ry,rz+damage*.028,rx-tilt,kind+seed);
  }
  const box=(...args)=>part("box",...args);
  function wheel(x,s){
    part("round",x,.603,s*1.14,1.16,.5,1.16,0x242729,0,0,PI/2,9);
    part("round",x,.603,s*1.395,.88,.045,.88,0x454947,0,0,PI/2,9);
    part("round",x,.603,s*1.43,.67,.074,.67,paint,0,0,PI/2);
    part("round",x,.603,s*1.48,.29,.12,.29,trim,0,0,PI/2);
    part("round",x,.603,s*.88,.7,.045,.7,trim,0,0,PI/2);
    for(let j=0;j<22;j++){
      const a=j*TAU/22-offset/.61;
      box(x+.57*cos(a),.603+.57*sin(a),s*1.15,.095,.106,.535,0x353431,.09*(j%2?1:-1),a,0,9);
      if(j%2===0) box(x+.26*cos(a),.603+.26*sin(a),s*1.488,.053,.054,.04,dark,0,a,0,9);
    }
  }
  function panel(i,s){
    const x=-2.76+i*.81;
    box(x,1.55,1.297*s,.78,.51,.1,i===2?0x349bb0:paint);
    box(x,1.9,1.17*s,.78,.39,.09,i===2?0x42b1be:plate,0,0,-s*.59);
    for(const p of [-.3,.3]) for(const h of [1.4,1.72]) box(x+p,h,1.36*s,.055,.055,.048,trim,0,0,0,2,x);
    if(i===4) for(const q of [-1,1]) box(x+.06,1.545+.091*q,1.354*s,.3,.06,.025,0xe5e3d3,0,-q*.61);
  }
  function turret(){
    part("round",.33,2.13,0,1.69,.2,1.69,dark);
    part("plate",.34,2.34,0,1.86,.42,1.72,paint);
    part("round",.19,2.554,0,.91,.044,.91,dark);
    part("round",.19,2.61,0,.81,.083,.81,plate);
    // Hatch hinges, grab handle and a hooded periscope.
    for(const s of [-1,1]){
      box(-.18,2.64,.19*s,.146,.094,.113,trim);
      box(.14,2.692,.121*s,.034,.084,.034,dark);
      for(let j=0;j<3;j++) box(.26+j*.155,2.39,.83*s,.084,.095,.075,trim,0,0,s*.25);
    }
    box(.14,2.73,0,.043,.039,.278,dark);
    box(.52,2.674,-.44,.44,.32,.366,trim);
    box(.748,2.692,-.44,.05,.15,.273,0x3c7885,0,0,0,11);
    box(.57,2.843,-.44,.536,.038,.395,plate);
    box(1.15,2.43,0,.61,.32,.36,trim,0,.045);
    const tube=(x,d,len,c)=>part("round",x,2.49+.06*(x-2.05),0,d,len,d,c,0,-PI/2+.06,0,10);
    tube(2.05,.14,1.9,dark);
    tube(1.56,.225,.33,trim);
    tube(2.77,.172,.078,trim);
    tube(3.04,.198,.33,trim);
    tube(3.209,.125,.02,0x101213);
  }
  return {part,box,wheel,panel,turret};
}

// An eight-wheel carrier. Local +X is the nose, +Z the near side.
export function carrier(mesh,state) {
  const {age,ramp,sections}=state;
  const cut=sections?.size||0;
  if(cut===8) return;
  const {part,box,wheel,panel,turret}=fittings(mesh.add,state);
  if(cut){
    // Torn deck, a hollow troop compartment, broken ribs and exposed gearbox.
    for(let i=0;i<4;i++) for(const s of [-1,1]){
      const x=-2.25+i*1.5;
      box(x,.84,s*.63,1.49,.47,1.23,trim);
      box(x,1.34,s*1.16,1.52,.79,.18,paint);
      box(x,1.23,s*.28,1.5,.15,.13,trim);
      box(x+.56,1.34,s*.69,.105,.85,1.23,trim);
      box(x,1.82,s*.61,1.43,.17,1.13,paint,0,.13*s);
      for(let j=0;j<4;j++){
        const a=i*19+j*7+s;
        box(x-.58+.36*j,1.94+.08*cos(a),s*(.47+.31*sin(a)),.26,.065,.69,trim,a,.61*sin(a),.3);
      }
      if(i===3) for(let j=0;j<5;j++) box(x-.54+j*.25,1.31,s*.47,.21,.53,.73,dark);
    }
  }else{
    // Hollow troop bay, two side sponsons and a solid front bulkhead.
    box(-.12,.555,0,5.97,.27,2.1,trim);
    box(-.86,gate.deck-.06,0,4.87,.12,1.85,0x353934,0,0,0,10);
    box(2.19,1.215,0,1.35,1.13,2.54,paint);
    box(-.445,1.985,0,5.59,.09,2.22,paint);
    box(1.94,1.824,0,.79,.34,2.22,paint);
    for(const s of [-1,1]){
      box(-.18,1.235,1.101*s,6.08,1.1,.358,paint);
      box(-.42,1.85,1.002*s,5.5,.22,.21,trim);
      box(-3.2,1.32,1.05*s,.21,1.44,.285,trim);
      box(-3.31,1.33,.921*s,.065,1.29,.062,dark,0,0,0,10);
      box(-3.25,.618,.992*s,.18,.196,.38,dark,0,0,0,10);
      for(let j=0;j<4;j++){
        const x=-2.89+1.12*j;
        box(x,1.29,.894*s,.06,1.21,.06,0x494941,0,0,0,10);
        box(x,1.808,.85*s,.28,.05,.058,0xff963d,0,0,0,3);
      }
    }
    box(-3.17,1.997,0,.21,.115,1.93,trim);
    box(-3.275,1.928,0,.047,.045,1.817,dark,0,0,0,10);
    box(2.65,1.56,0,1.37,.34,2.5,plate,0,-.55);
    box(2.93,1.05,0,.7,.41,2.33,trim,0,.5);
  }
  if(!cut || (!sections.has(0) && !sections.has(1))){
    const door=ramp*gate.angle;
    // The inside stays dry. The cleats turn with the ramp around its hinge.
    const rampPart=(along,rise,z,w,h,d,c)=>box(
      gate.x+rise*cos(door)-along*sin(door),gate.y+rise*sin(door)+along*cos(door),
      z,w,h,d,c,0,door,0,10);
    rampPart(gate.length/2,0,0,.12,gate.length,1.78,trim);
    for(const s of [-1,1]) {
      rampPart(.76,.074,.83*s,.054,1.52,.083,plate);
      for(let i=0;i<7;i++) rampPart(.12+i*.209,.069,.452*s,.035,.065,.51,dark);
    }
  }
  if(!cut) box(3.21,1.08,0,.21,.23,2.57,dark);
  for(const s of [-1,1]){
    for (const x of axles) {
      if(state.lost?.has(x+":"+s)) {
        part("round",x,.65,s*1.14,.42,.49,.42,0x35312d,0,0,PI/2);
        continue;
      }
      wheel(x,s);
    }
    if(!cut) box(-.09,1.225,s*1.29,6.26,.105,.36,trim);
    for(let i=0;i<7;i++){
      const x=-2.76+i*.81;
      if(state.panels?.has(i+":"+s)) {
        box(x,1.53,1.284*s,.78,.51,.07,0x262528);
        continue;
      }
      panel(i,s);
    }
    for(let i=0;i<3;i++){
      box(-2.63+i*.7,2.15,s*.85,.65,.38,.46,trim);
      box(-2.63+i*.7,2.35,s*.85,.68,.054,.49,plate);
      box(-2.63+i*.7,2.2,s*.85,.08,.42,.49,dark);
    }
    box(1.86,2.08,.64*s,.57,.21,.58,trim,0,-.14);
    box(2.15,2.11,.64*s,.065,.132,.52,0x182b33,0,-.14,0,11);
    box(3,1.5,.92*s,.23,.22,.38,trim,0,-.38);
    box(3.14,1.52,.92*s,.08,.115,.27,0xffd789,0,-.36,0,3);
    box(3.124,1.612,.92*s,.122,.025,.366,trim,0,-.38,0,10);
    for(const d of [-.072,.072]) box(3.191,1.504,.92*s+d,.017,.155,.017,dark,0,-.36,0,10);
    box(-3.26,1.53,1.1*s,.07,.17,.19,0xa13323);
    if(!cut) part("round",-2.85,3.05,s*.6,.034,2.07,.034,dark,0,.065);
    part("round",-2.8,2.28,s*.6,.13,.51,.13,dark);
    part("round",-1.36,2.09,s*.31,.58,.14,.58,dark);
    part("round",-1.36,2.19,s*.31,.45,.09,.45,paint);
  }
  for(let i=0;i<11;i++) box(-2.63+.073*i,2.06,0,.045,.05,1,dark);
  if(cut) return;
  if(age>=0) {
    part("round",.33,2.09,0,1.64,.08,1.64,0x141519);
    for(let i=0;i<21;i++){
      const a=i*2.4;
      box(.3+.81*cos(a),2.13+.14*sin(i),.66*sin(a),.12,.28+.28*abs(cos(i)),.31,dark,a,sin(a*6),cos(i));
    }
  } else {
    turret();
  }
  // Tie-down rails, grab handles, stowage straps and towing brackets.
  for(const s of [-1,1]){
    for (let j=0;j<4;j++) {
      const x=-2.77+j*.49;
      box(x,2.41,s*1.03,.04,.16,.04,dark);
      box(x+.14,2.49,s*1.03,.32,.034,.04,dark);
      box(x+.28,2.41,s*1.03,.04,.16,.04,dark);
    }
    for(const z of [.48,.84]) box(3.34,.99,s*z,.16,.21,.08,trim);
    box(.11,2.135,1.04*s,1.62,.043,.044,dark);
    for(const x of [-.67,.88]) box(x,2.085,1.04*s,.042,.14,.042,dark);
    box(1.84,1.38,1.37*s,.86,.065,.03,trim);
  }
}
