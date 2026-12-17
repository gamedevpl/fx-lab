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
// chamfered rims and stamped steel panels legible from far away.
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
// Shared rings for smooth surfaces. The section exponent rounds off a
// rectangle (padded webbing) or keeps it circular (cloth and rubber).
function mould(n,profile,exponent=1) {
  const vertices=[], indices=[];
  const signed=(x,e)=>Math.sign(x)*abs(x)**e;
  for(let j=0;j<profile.length;j++){
    const [y,r]=profile[j], [y0,r0]=profile[j-1]||profile[j], [y1,r1]=profile[j+1]||profile[j];
    for(let i=0;i<n;i++){
      const s=sin(i*TAU/n), c=cos(i*TAU/n);
      const x=signed(s,exponent), z=signed(c,exponent);
      const nx=signed(s,2-exponent), nz=signed(c,2-exponent);
      const normal=r?norm3(nx*(y1-y0),r0-r1,nz*(y1-y0)):[0,j?1:-1,0];
      vertices.push(x*r,y,z*r,...normal);
      if(!j) continue;
      const a=(j-1)*n+i, b=(j-1)*n+(i+1)%n;
      if(r0) indices.push(a,b,b+n);
      if(r) indices.push(a,b+n,a+n);
    }
  }
  return {vertices,indices};
}

// A drooping fir spray. Each side shoot has a rounded ridge that can
// catch snow, a ragged tip and a shaded underside. +X points outwards.
function bough(){
  const vertices=[], indices=[];
  function shoot(a,b,span){
    const base=vertices.length/6;
    const dx=b[0]-a[0], dz=b[2]-a[2], len=hypot(dx,dz);
    for(const [t,r] of [[0,.5],[.4,1],[.79,.56],[1,0]]){
      const x=a[0]+t*dx,y=a[1]+t*(b[1]-a[1])-.074*sin(t*PI),z=a[2]+t*dz;
      for(let j=0;j<5;j++){
        const s=sin(j*TAU/5), c=cos(j*TAU/5);
        const normal=norm3(dz/len*s+.12,c*1.9,-dx/len*s);
        vertices.push(x+dz/len*s*span*r,y+c*span*1.31*r,z-dx/len*s*span*r,...normal);
      }
    }
    for(let i=0;i<3;i++) for(let j=0;j<5;j++){
      const p=base+i*5+j,q=base+i*5+(j+1)%5;
      indices.push(p,p+5,q);
      if(i<2) indices.push(q,p+5,q+5);
    }
  }
  shoot([-.5,.2,0],[.5,-.13,0],.146);
  for(const s of [-1,1]) for(let i=0;i<4;i++){
    const u=i*.17, f=sin(i*51+s*17);
    shoot([-.447+u,.17-u*.57,0],[-.166+u+.059*f,-.34+.09*f,s*(.42-.33*u+.047*f)],.117-.053*u);
  }
  return {vertices,indices};
}

// Buckle the exposed face of a retained plate between its four fasteners.
// The back and edges remain rigid. Fracture reuses this very same mesh.
function buckle(){
  const vertices=[],indices=[];
  const surface=(x,y)=>.012-.313*Math.exp(-32*((x+.086)**2+(y-.043)**2))
    +.227*sin(18*x+5*y)*Math.exp(-16*(y-.55*x)**2)*(1-4*x*x);
  for(let j=0;j<=10;j++) for(let i=0;i<=14;i++){
    const x=i/14-.5,y=j/10-.5;
    vertices.push(x,y,surface(x,y),...norm3(surface(x-.01,y)-surface(x+.01,y),
      surface(x,y-.01)-surface(x,y+.01),.02));
    if(i<14 && j<10){
      const k=j*15+i;
      indices.push(k,k+1,k+15,k+15,k+1,k+16);
    }
  }
  return {vertices,indices};
}

export function primitives(ground=terrain()) {
  return {
    ground, buckle:buckle(), bough:bough(), box:cylinder(4,Math.SQRT1_2), round:cylinder(16,.5),
    plate:cylinder(8,.54,.42), cone:cylinder(7,.5,.015),
    pad:mould(12,[[-.5,0],[-.485,.37],[-.38,.49],[.34,.49],[.475,.4],[.5,0]],.54),
    lens:mould(16,[[-.5,0],[-.38,.33],[0,.5],[.38,.33],[.5,0]]),
    helmet:mould(20,[[-.5,0],[-.5,.43],[-.465,.5],[-.32,.488],[.05,.45],[.26,.36],[.43,.22],[.5,0]],.91),
    // The local Y axis follows the limb, with a tucked cuff at the far end.
    sleeve:mould(10,[[-.5,0],[-.465,.42],[-.29,.49],[-.135,.46],[-.09,.49],[.17,.423],
      [.23,.455],[.29,.39],[.37,.437],[.47,.36],[.5,0]]),
    rim:lathe(32,[[-.5,.465],[-.38,.498],[.36,.498],[.5,.461],[.42,.405],[-.41,.4],[-.5,.465]]),
    nut:cylinder(6,.5),
    tyre:mould(36,[[-.5,0],[-.5,.36],[-.47,.437],[-.39,.485],[-.29,.5],[.29,.5],
      [.39,.485],[.47,.437],[.5,.36],[.5,0]]),
    ball:lathe(8,[[-.5,0],[-.34,.4],[0,.52],[.34,.4],[.5,0]]),
  };
}
export function batch() {
  const data = {};
  // Optional yaw, local roll and local pitch. Kind 1 receives a snow cap,
  // 2 is APC paint, 3 emissive, 4 earth, 5 canvas, 6 camouflage, 7 flare,
  // 8 debris, 9 rubber, 10 bare steel, 11 optics, 12 goggles, 13 fir.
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
          for(let l=0;l<(i%4?1:2);l++){
            const yaw=rng()*.16, by=h+.072+l*.213;
            add("pad",x,by,zz,1.055,.291,.53,0x928263,yaw,.044*sin(i*7),0,1.5);
          }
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
    add("round",x,y+h*.386,z,.148,h*.91,.148,wood);
    // Stagger the whorls, breaking up both the outline and the snow line.
    const seed=sin(x*17+z*28);
    for(let i=0;i<7;i++){
      const radius=h*(.287-.033*i), py=y+h*(.223+.115*i);
      for(let j=0;j<8;j++){
        const a=j*TAU/8+i*2.39+seed+.24*sin(j*13+i*5);
        const len=radius*(.81+rng()*.46), tilt=-.21-.48*rng()+i*.042;
        const roll=rng()-.5, r=.49*len*cos(tilt);
        const cy=py+h*.034*sin(j*7+i*2)+len*.49*sin(tilt);
        add("bough",x+cos(a)*r,cy,z-sin(a)*r,len,len*.58,len*.91,
          j%3===0?0x36554a:0x26433f,a,tilt,roll*.59,13+.44+.37*roll);
      }
    }
    for(let j=0;j<9;j++){
      const a=2.4*j, r=h*(.032-.003*j);
      add("bough",x+cos(a)*r,y+h*(.878+j*.016),z-sin(a)*r,h*.091,h*.068,h*.067,
        0x304b42,a,.14+j*.14,0,13.4);
    }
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
    const roll=-offset/.61;
    function disc(shape,r,z,width,c,kind=2){
      part(shape,x,.603,s*z,r,width,r,c,0,roll,PI/2,kind);
    }
    disc("tyre",1.148,1.14,.531,0x292d30,9);
    disc("rim",.938,1.376,.043,0x333739,9);
    disc("rim",.793,1.398,.047,0x454947,9);
    disc("rim",.722,1.434,.086,plate);
    disc("round",.658,1.418,.062,trim);
    disc("round",.465,1.448,.061,paint);
    disc("round",.294,1.484,.067,trim);
    disc("round",.236,1.522,.036,paint);
    disc("round",.706,.88,.064,trim);
    for(let j=0;j<24;j++){
      const a=j*TAU/24+roll;
      // Opposite tread halves leave a V in the snow. The outer shoulders
      // also support the detached assembly when only one side touches.
      for(const side of [-1,1]){
        box(x+.562*cos(a),.603+.562*sin(a),s*1.14+side*.126,
          .093,.091,.282,0x343737,0,a,.33*side,9);
      }
      if(j%2) continue;
      function stud(dist,z,width,h,c,kind){
        part("nut",x+dist*cos(a),.603+dist*sin(a),s*z,width,h,width,c,0,a,PI/2,kind);
      }
      stud(.266,1.45,.082,.022,dark,9);
      stud(.185,1.486,.045,.036,0x939181,10);
    }
  }
  function panel(i,s){
    const x=-2.76+i*.81;
    const bent=state.dents?.has(i+":"+s);
    const color=i===2?0x349bb0:paint;
    if(bent){
      box(x,1.55,1.285*s,.78,.51,.051,trim);
      part("buckle",x,1.55,s*1.345,.775,.50,.153,color,s<0?PI:0);
      for(const sign of [-1,1]) box(x+.37*sign,1.55,1.323*s,.032,.5,.051,trim);
      box(x-.094,1.56,1.333*s,.191,.021,.022,dark,0,s*.38,0,10,x);
    }else box(x,1.55,1.297*s,.78,.51,.1,color);
    box(x,1.9,1.17*s,.78,.39,.09,i===2?0x42b1be:plate,0,0,-s*.59);
    box(x,1.815,1.316*s,.749,.024,.061,trim);
    for(const p of [-.304,.304]){
      for(const h of [1.393,1.723]){
        part("round",x+p,h,1.351*s,.077,.014,.077,trim,0,0,PI/2,10,x);
        part("nut",x+p,h,1.37*s,.052,.034,.052,0x747762,0,p,PI/2,10,x);
      }
      box(x+p,1.898,1.233*s,.043,.178,.034,trim,0,0,-s*.59,10,x);
    }
    if(i===1 || i===5){
      box(x,1.592,s*1.354,.354,.058,.032,dark);
      for(const p of [-.138,.138]) box(x+p,1.58,s*1.388,.033,.068,.084,trim);
      part("round",x,1.56,s*1.42,.031,.298,.031,0x878675,0,PI/2,0,10);
    }
    if(i===4) for(const q of [-1,1]) box(x+.06,1.545+.091*q,1.354*s,.3,.06,.025,0xe5e3d3,0,-q*.61);
  }
  function suspension(x,s){
    // Hinged wishbones and a damper go with the wheel when it tears loose.
    for(const dir of [-1,1]){
      box(x+.201*dir,.617,.986*s,.471,.071,.084,trim,0,-dir*.31,0,10,x);
      part("round",x+.387*dir,.545,s*.997,.129,.15,.129,dark,0,0,PI/2,10,x);
    }
    part("round",x,.899,s*1.033,.099,.6,.099,plate,0,.19,0,10);
    for(let i=0;i<6;i++) part("round",x-.011*i,.861+i*.048,s*1.033,.177,.024,.177,trim,0,.19,0,10,x);
  }
  function turret(){
    part("round",.33,2.13,0,1.69,.2,1.69,dark);
    part("plate",.34,2.34,0,1.86,.42,1.72,paint);
    part("round",.19,2.554,0,.91,.044,.91,dark);
    part("round",.19,2.61,0,.81,.083,.81,plate);
    part("rim",.19,2.638,0,.787,.037,.787,paint);
    for(let i=0;i<12;i++){
      const a=i*TAU/12;
      part("nut",.19+.362*cos(a),2.665,.362*sin(a),.042,.029,.042,trim,a,0,0,10);
    }
    for(const s of [-1,1]){
      const z=s*.762;
      box(.274,2.347,z,.813,.235,.09,trim,0,0,s*.269);
      box(.274,2.368,z+s*.038,.741,.181,.078,paint,0,0,s*.269);
      for(const x of [-.052,.604]) part("nut",x,2.356,z+s*.082,.055,.034,.055,trim,0,0,PI/2,10);
      // Recessed observation slit and armoured brow.
      box(.671,2.372,s*.509,.27,.12,.064,dark,s*.78,0,s*.21);
      box(.69,2.384,s*.53,.218,.065,.028,0x385160,s*.78,0,s*.21,11);
      box(.667,2.441,s*.51,.277,.025,.136,plate,s*.78);
    }
    // Hatch hinges, grab handle and a hooded periscope.
    for(const s of [-1,1]){
      box(-.18,2.64,.19*s,.146,.094,.113,trim);
      box(.14,2.692,.121*s,.034,.084,.034,dark);
      for(let j=0;j<3;j++) box(.26+j*.155,2.39,.83*s,.084,.095,.075,trim,0,0,s*.25);
    }
    box(.14,2.73,0,.043,.039,.278,dark);
    box(.52,2.674,-.44,.44,.32,.366,trim);
    box(.748,2.692,-.44,.05,.15,.273,0x3c7885,0,0,0,11);
    for(const z of [-.55,-.33]) box(.77,2.695,z,.053,.172,.022,dark,0,0,0,10);
    box(.57,2.843,-.44,.536,.038,.395,plate);
    box(1.15,2.43,0,.61,.32,.36,trim,0,.045);
    const tube=(x,d,len,c)=>part("round",x,2.49+.06*(x-2.05),0,d,len,d,c,0,-PI/2+.06,0,10);
    tube(2.05,.14,1.9,dark);
    tube(1.56,.225,.33,trim);
    for(let j=0;j<5;j++) tube(1.465+j*.048,.237,.023,0x424846);
    tube(2.77,.172,.078,trim);
    tube(3.04,.198,.33,trim);
    tube(3.209,.125,.02,0x101213);
    for(const s of [-1,1]) for(let i=0;i<3;i++)
      box(2.966+i*.069,2.551,s*.095,.038,.074,.012,0x13181a,0,.06,0,10);
  }
  return {part,box,wheel,panel,turret,suspension};
}

// An eight-wheel carrier. Local +X is the nose, +Z the near side.
export function carrier(mesh,state) {
  const {age,ramp,sections}=state;
  const cut=sections?.size||0;
  if(cut===8) return;
  const {part,box,wheel,panel,turret,suspension}=fittings(mesh.add,state);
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
      // Recessed tail lamps, rear handholds and the pivots of the gate.
      box(-3.327,1.364,1.055*s,.041,1.186,.182,paint);
      box(-3.357,1.633,1.056*s,.033,.246,.136,dark,0,0,0,10);
      for(const h of [1.58,1.68])
        part("round",-3.382,h,1.056*s,.086,.036,.086,h<1.6?0x9e1912:0xb95019,0,PI/2,0,3);
      for(const h of [.913,1.296]) box(-3.386,h,1.055*s,.089,.034,.045,trim,0,0,0,10);
      part("round",-3.429,1.104,1.055*s,.029,.412,.029,plate,0,0,0,10);
      part("round",-3.345,.65,.902*s,.167,.285,.167,trim,0,0,PI/2,10);
      part("nut",-3.345,.65,1.061*s,.115,.05,.115,plate,0,0,PI/2,10);
      box(-3.31,1.33,.921*s,.065,1.29,.062,dark,0,0,0,10);
      box(-3.25,.618,.992*s,.18,.196,.38,dark,0,0,0,10);
      for(let j=0;j<4;j++){
        const x=-2.89+1.12*j;
        box(x,1.29,.894*s,.06,1.21,.06,0x494941,0,0,0,10);
        box(x,1.808,.85*s,.28,.05,.058,0xff963d,0,0,0,3);
      }
    }
    part("round",-3.14,.86,1.21,.153,.29,.153,0x353433,0,PI/2,0,10);
    part("round",-3.297,.86,1.21,.108,.031,.108,0x141619,0,PI/2,0,10);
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
    // Stiffeners and a recessed service cover on the outside of the door.
    rampPart(.843,-.069,0,.029,.824,.872,dark);
    rampPart(.843,-.081,0,.028,.774,.823,paint);
    for(const s of [-1,1]){
      rampPart(.754,-.078,.692*s,.049,1.308,.094,trim);
      rampPart(.866,-.113,.132*s,.072,.041,.046,trim);
      for(const h of [.501,1.165]) rampPart(h,-.105,.357*s,.029,.044,.044,plate);
    }
    rampPart(.866,-.145,0,.04,.045,.311,plate);
    for(const s of [-1,1]) {
      rampPart(.76,.074,.83*s,.054,1.52,.083,plate);
      rampPart(.76,.064,.117*s,.023,1.51,.031,plate);
      for(let i=0;i<7;i++){
        const along=.12+i*.209;
        rampPart(along,.069,.452*s,.035,.065,.51,dark);
        rampPart(along,.087,.452*s,.008,.024,.501,0x777b72);
        rampPart(along,.103,.828*s,.021,.033,.035,trim);
      }
    }
  }
  if(!cut) box(3.21,1.08,0,.21,.23,2.57,dark);
  for(const s of [-1,1]){
    for (const x of axles) {
      if(state.lost?.has(x+":"+s)) {
        part("round",x,.65,s*1.14,.42,.49,.42,0x35312d,0,0,PI/2);
        continue;
      }
      suspension(x,s);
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
    if(!cut) part("round",-2.85,3.05,s*.6,.034,2.07,.034,dark,0,.065);
    part("round",-2.8,2.28,s*.6,.13,.51,.13,dark);
    part("round",-1.36,2.09,s*.31,.58,.14,.58,dark);
    part("round",-1.36,2.19,s*.31,.45,.09,.45,paint);
    part("rim",-1.36,2.214,s*.31,.46,.046,.46,trim);
    for(const p of [-.072,.072]) box(-1.36+p,2.259,s*.31,.029,.065,.033,dark);
    box(-1.36,2.296,s*.31,.177,.024,.033,dark);
    for(let k=0;k<4;k++) box(2.184,2.122,s*(.42+.145*k),.034,.168,.022,dark,0,-.14);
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
