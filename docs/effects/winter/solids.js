import { mulberry32, norm3, cross3 } from "../../src/gl-utils.js";
import { batch, APC, bay } from "./geometry.js";
import { STEP, sub, plus, length } from "./squad.js";

const {abs,min,max,cos,sin,hypot}=Math;
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export function append(mesh,data){
  for(const key in data){
    const row=mesh.data[key]??=[];
    for(const n of data[key]) row.push(n);
  }
}

// Keep the renderer and picking geometry in the same coordinate system.
// Each model is made of oriented instances. A ray is projected onto the
// three stored axes, so a click on the ramp, a raised arm or a bent trunk
// follows that part instead of snapping to its ground footprint.
export function bounds(data) {
  const lower=[Infinity,Infinity,Infinity],upper=[-Infinity,-Infinity,-Infinity];
  for(const row of Object.values(data)) for(let i=0;i<row.length;i+=16){
    for(let k=0;k<3;k++){
      const c=row[i+3+4*k],r=.5*(abs(row[i+k])+abs(row[i+4+k])+abs(row[i+8+k]));
      lower[k]=min(lower[k],c-r);
      upper[k]=max(upper[k],c+r);
    }
  }
  return {lower,upper};
}
export function distanceToBox(p,box){
  const [x,y,z]=p.map((v,k)=>max(0,box.lower[k]-v,v-box.upper[k]));
  return hypot(x,y,z);
}
function intersect(row,i,origin,dir,pad){
  let near=-Infinity,far=Infinity;
  const x=origin[0]-row[i+3],y=origin[1]-row[i+7],z=origin[2]-row[i+11];
  for(let k=i;k<i+12;k+=4){
    const a=row[k],b=row[k+1],c=row[k+2];
    const d=a*dir[0]+b*dir[1]+c*dir[2],o=x*a+y*b+z*c;
    const l2=a*a+b*b+c*c, half=.5*l2+pad*Math.sqrt(l2);
    if(abs(d)<1e-8){
      if(abs(o)>half) return Infinity;
    }else{
      const t=-o/d, r=half/abs(d);
      near=max(near,t-r);
      far=min(far,t+r);
      if(near>far) return Infinity;
    }
  }
  return near;
}
export function trace(camera,x,y,h,targets,sample){
  const {basis:b,half,center}=camera;
  const origin=Array.from(center,(v,i)=>v+x*half[0]*b[i]+y*half[1]*b[3+i]);
  const dir=[-b[6],-b[7],-b[8]];
  // A low-angle ray must stop on the near bank, even if a soldier is
  // standing directly under the cursor behind it.
  const incline=max(.01,b[7]);
  let depth=(origin[1]-1.5)/incline, samplePoint;
  // Even the lowest orbit must reach the bottom of a fresh crater.
  const limit=(origin[1]+2.6)/incline;
  for(;depth<limit;depth+=.05){
    samplePoint=plus(origin,dir,depth);
    if(samplePoint[1]<=sample(samplePoint[0],samplePoint[2])) break;
  }
  let target=null;
  const tolerance=min(.155,max(.024,5*half[1]/h));
  for(const model of targets){
    if(model.type==="scree") continue;
    const pad=model.type==="soldier"?tolerance:.021;
    for(const row of Object.values(model.data)) for(let i=0;i<row.length;i+=16) {
      const t=intersect(row,i,origin,dir,pad);
      if(t<depth){
        depth=t;
        target=model;
      }
    }
  }
  return {point:plus(origin,dir,depth),target};
}

function rotate(p,k,c,s) {
  // Rodrigues rotation about the object's own centre.
  return plus(plus(p.map(v=>v*c),cross3(k,p),s),k,dot(p,k)*(1-c));
}
// Sample the ends of the lugs and the turret's projecting parts. A wheel
// crossing a trench lip can rest on a tread while its centre is over air.
function contacts(type,data,origin){
  const points=[];
  function tip(row,i,x,y,z){
    points.push(...[0,1,2].map(k=>row[i+3+4*k]-origin[k]
      +x*row[i+k]+y*row[i+4+k]+z*row[i+8+k]));
  }
  if(type==="wheel" && data.box){
    for(let i=0;i<data.box.length;i+=16){
      if(Math.abs(data.box[i+10])<.24) continue;
      // The opposite tread angles identify the two shoulders even
      // when the damaged axle has shifted away from the spin centre.
      const side=Math.sign(data.box[i+6]);
      tip(data.box,i,.5,0,.49*side);
    }
  }
  if(type==="turret" && data.round && data.plate){
    for(let i=0;i<8;i++){
      const a=i*Math.PI/4;
      for(const h of [-.5,.5]) tip(data.plate,0,.49*cos(a),h,.49*sin(a));
    }
    for(let i=0;i<data.round.length;i+=16){
      for(const h of [-.5,.5]) tip(data.round,i,0,h,0);
    }
    for(let i=0;i<data.box.length;i+=16) tip(data.box,i,0,.5,0);
  }
  return points.length?points:null;
}
export function rigid(type,data,center,velocity,axis,spin,radius) {
  return {type,data,center,origin:center.slice(),velocity,axis:norm3(...axis),
    spin,radius,angle:0,awake:3.5,contacts:contacts(type,data,center),
    grade:["wheel","turret","armour","frame"].includes(type)?2:1};
}
// Deposit small fragments quickly. Long pieces instead use their rotated
// extent and lose spin on contact, so planks don't stand upright in the snow.
function clearance(p) {
  if(p.type==="chip") return p.radius;
  const {axis:k,angle}=p, c=cos(angle), s=sin(angle);
  const a=k[2]*s+k[1]*k[0]*(1-c), b=c+k[1]*k[1]*(1-c), d=-k[0]*s+k[1]*k[2]*(1-c);
  let extent=0;
  for(const rows of Object.values(p.data)){
    for(let i=0;i<rows.length;i+=16){
      let r=0;
      for(let j=i;j<i+12;j+=4) r+=abs(a*rows[j]+b*rows[j+1]+d*rows[j+2]);
      extent=max(extent,.5*r-a*(rows[i+3]-p.origin[0])-b*(rows[i+7]-p.origin[1])-d*(rows[i+11]-p.origin[2]));
    }
  }
  return max(.025,extent*.89);
}
function supportHeight(p,floor,ground,save=false){
  if(!p.contacts) return ground+clearance(p);
  const c=cos(p.angle),s=sin(p.angle),v=p.contacts;
  const X=rotate([1,0,0],p.axis,c,s),Y=rotate([0,1,0],p.axis,c,s),Z=rotate([0,0,1],p.axis,c,s);
  let y=-Infinity;
  for(let i=0;i<v.length;i+=3){
    const x=p.center[0]+X[0]*v[i]+Y[0]*v[i+1]+Z[0]*v[i+2];
    const z=p.center[2]+X[2]*v[i]+Y[2]*v[i+1]+Z[2]*v[i+2];
    const surface=floor(x,z);
    const h=surface-X[1]*v[i]-Y[1]*v[i+1]-Z[1]*v[i+2];
    if(h<=y) continue;
    y=h;
    if(save) p.contact=[x,surface,z];
  }
  return y;
}
export function solidMesh(piece) {
  if(piece.cached) return piece.cached;
  const data={}, {angle,axis,center,origin}=piece;
  const c=cos(angle),s=sin(angle);
  for(const key in piece.data) {
    const row=piece.data[key], out=data[key]=[];
    for(let i=0;i<row.length;i+=16){
      const offset=sub([row[i+3],row[i+7],row[i+11]],origin);
      const q=plus(center,rotate(offset,axis,c,s));
      for(let k=0;k<3;k++){
        const j=i+k*4;
        out.push(...rotate(row.slice(j,j+3),axis,c,s),q[k]);
      }
      out.push(...row.slice(i+12,i+16));
    }
  }
  piece.cached=data;
  return data;
}

export function advancePiece(p,floor) {
  if(p.awake<=0) return;
  p.awake-=STEP;
  p.cached=null;
  if(p.hinge){
    // A trunk pivots around the splintered stump, then settles on the snow.
    p.spin+=STEP*(1.9+3.1*sin(p.angle));
    p.angle+=STEP*p.spin;
    if(p.angle>1.514){
      const speed=p.spin*p.height;
      p.angle=1.514;
      p.spin*=-.18;
      if(abs(p.spin)<.25) p.awake=0;
      return speed;
    }
    return;
  }
  const v=p.velocity, q=p.center;
  v[1]-=9.81*STEP;
  for(let k=0;k<3;k++) q[k]+=v[k]*STEP;
  p.angle+=p.spin*STEP;
  const ground=floor(q[0],q[2]);
  if(q[1]>ground+2.6 && !p.contacts) return;
  const y=supportHeight(p,floor,ground,v[1]<-4);
  if(q[1]<y) {
    const speed=-v[1];
    q[1]=y;
    const rubber=p.type==="wheel",drag=rubber?.939:.877;
    v[1]=max(0,-v[1]*(rubber?.39:.27));
    v[0]*=drag; v[2]*=drag;
    p.spin*=.84;
    if(p.type!=="chip" && v[1]<.28){
      // Gravity seeks a low-energy orientation around the spin axis.
      p.angle+=.018;
      const ahead=supportHeight(p,floor,ground);
      p.angle-=.036;
      const behind=supportHeight(p,floor,ground);
      p.angle+=.018;
      p.spin+=Math.max(-.36,Math.min(.36,9*(behind-ahead)));
    }
    if(length(v)<.085 && abs(p.spin)<.09) p.awake=0;
    return speed;
  }
}
export function fling(piece,axis,force) {
  piece.hinge=false;
  piece.spent=false;
  piece.velocity=[axis[0]*force,force*1.1,axis[2]*force];
  piece.spin=force*1.9;
  piece.awake=2.8;
}

// Fracture in the current world pose, including when a second blast
// catches a rotating wheel in midair or the crown of a fallen tree.
export function fracture(p,point,seed,pieces) {
  if(!p.grade) return;
  const rng=mulberry32(seed), data=solidMesh(p);
  function emit(q,w,h,d,color,grade,shape="box"){
    const mesh=batch(), dir=norm3(q[0]-point[0]+rng()-.5,0,q[2]-point[2]+rng()-.5);
    const v=1.45+rng()*4.15;
    mesh.add(shape,...q,w,h,d,color,rng()*6,rng()*2,rng()*3);
    const piece=rigid(grade?"shard":"chip",mesh.data,q,[dir[0]*v,1.58+rng()*4.21,dir[2]*v],
      [rng()-.5,rng()-.5,rng()-.5],4+rng()*12,.044);
    piece.grade=grade;
    piece.material=p.material||p.type;
    pieces.push(piece);
  }
  if(p.hinge){
    const trunk=data.round||data.plate;
    const axis=trunk.slice(4,7), mid=[trunk[3],trunk[7],trunk[11]];
    const count=Math.ceil(length(axis)/.7);
    for(let i=0;i<count;i++){
      const q=plus(mid,axis,(i+.5)/count-.5);
      emit(q,.22,length(axis)/count,.19,0x684934,1,"plate");
    }
    const branches=data.bough||data.cone;
    for(let i=0;i<branches.length;i+=48){
      const pos=[branches[i+3],branches[i+7],branches[i+11]];
      if(p.type==="fir"){
        emit(pos,.64,.18,.29,0x29403a,1,"plate");
        emit(pos,.28,.11,.21,0xcad3dc,0,"ball");
      }else emit(pos,.59,.049,.051,0x493524,1);
    }
    return;
  }
  const row=Object.values(data)[0], grade=p.grade-1;
  const count=grade?6:3;
  const color=(Math.round(row[12]*255)<<16)|(Math.round(row[13]*255)<<8)|Math.round(row[14]*255);
  for(let i=0;i<count;i++){
    const q=p.center.map(v=>v+(rng()-.5)*(grade ? .7:.24));
    const size=(.65+rng()*.64)*(grade ? .53:.174);
    emit(q,size,size*.2,size*(.21+rng()*.48),color,grade);
  }
}

export function breakProp(prop,point,size,seed,pieces,floor){
  const rng=mulberry32(seed+prop.id*17);
  const mid=prop.box.lower.map((v,k)=>(v+prop.box.upper[k])*.5);
  const away=norm3(mid[0]-point[0]+.14,0,mid[2]-point[2]+.16);
  if(prop.type==="tree" || prop.type==="fir"){
    const trunk=prop.data.round||prop.data.plate;
    const base=[trunk[3]-.43*trunk[4],0,trunk[11]-.43*trunk[6]];
    base[1]=floor(base[0],base[2]);
    const tree=rigid(prop.type,prop.data,base,[0,0,0],[away[2],0,-away[0]],.48,.21);
    tree.hinge=true;
    tree.height=prop.box.upper[1]-base[1];
    pieces.push(tree);
    return;
  }
  function launch(key,row,center,radius) {
    const dir=norm3(center[0]-point[0]+1.5*rng()-.75,0,center[2]-point[2]+1.5*rng()-.75);
    const speed=(1.68+rng()*3.92)*size;
    const piece=rigid("debris",{[key]:row},center,[dir[0]*speed,1.8+rng()*4.6,dir[2]*speed],
      [rng()-.5,rng()-.5,rng()-.5],rng()*9+2,radius);
    piece.material=prop.type;
    pieces.push(piece);
  }
  if(prop.type==="crate" || prop.type==="shelter"){
    const count=prop.type==="crate"?11:25;
    for(let i=0;i<count;i++){
      const m=batch(),c=mid.map((v,k)=>v+(rng()-.5)*(prop.box.upper[k]-prop.box.lower[k])*.86);
      const cloth=prop.type==="shelter" && i<10;
      m.add("box",...c,.28+rng()*.78,.062,cloth ? .7:.15,cloth?0x827a60:0x705238,rng()*6,rng()*2,rng());
      launch("box",m.data.box,c,.094);
    }
    return;
  }
  for(const [key,row] of Object.entries(prop.data)){
    for(let i=0;i<row.length;i+=16){
      if(prop.type==="scree" && i%64) continue;
      const center=[row[i+3],row[i+7],row[i+11]];
      launch(key,row.slice(i,i+16),center,prop.type==="bags" ? .19:.084);
    }
  }
}

// Sweep inward crossings against the surviving hull. A fragment already
// inside can leave normally. Open bays no longer reflect projectiles.
export function ricochet(piece,state){
  if(piece.hinge || state.sections.size===8 || piece.grade===2 || piece.bounces>=2) return;
  const p=piece.center, v=piece.velocity, d=[p[0]-state.x,p[1]-1.16,p[2]-APC[2]];
  const extent=[3.19,.89,1.38];
  if(d.some((x,k)=>abs(x)>extent[k])) return;
  let axis=-1,time=-1,side=0;
  for(let k=0;k<3;k++){
    const from=d[k]-STEP*v[k], sign=Math.sign(from);
    if(abs(from)<=extent[k] || sign*v[k]>=-1.6) continue;
    const enter=(sign*extent[k]-from)/(STEP*v[k]);
    if(enter>time){axis=k;side=sign;time=enter;}
  }
  if(axis<0 || state.sections.has(bay(d[0],d[2]))) return;
  if(axis===0 && side<0 && state.ramp>.65 && abs(d[2])<.9 && d[1]>-.43) return;
  p[axis]+=side*(extent[axis]+.013)-d[axis];
  for(let k=0;k<3;k++) v[k]*=k===axis?-.63:.8;
  piece.spin*=-.71;
  piece.bounces=(piece.bounces||0)+1;
  return {x:p[0],y:p[1],z:p[2],velocity:v.slice(),spark:true};
}
