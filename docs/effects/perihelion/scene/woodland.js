// Local geometry in the same rest space as the authored meshes. Keep the
// branch attachment height constant across every fork for both render passes.
import { waveArrivalTime, smoothstep } from "./terrain.js";
import { quatSlerpInto } from "./math.js";

const stride = 12;
const add = (a,b,k=1) => a.map((v,i)=>v+k*b[i]);
const norm = v => {
  const d = Math.max(1e-8,Math.hypot(...v));
  return v.map(x=>x/d);
};
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
const mix = (a,b,t) => a.map((v,i)=>v+(b[i]-v)*t);
function random(seed) {
  return () => {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
}

function tube(face,from,to,base,tip,extra,sides=5) {
  const dir = norm(add(to,from,-1));
  const across = norm(cross(dir,Math.abs(dir[2])<0.92 ? [0,0,1] : [1,0,0]));
  const up = cross(dir,across);
  const rows = [];
  for (let i=0;i<=sides;i++) {
    const a = i*Math.PI*2/sides;
    const n = up.map((v,k)=>v*Math.sin(a)+across[k]*Math.cos(a));
    const a0 = [...add(from,n,base),...n,i/sides,0,...extra];
    const a1 = [...add(to,n,tip),...n,i/sides,1,...extra];
    if (i) face([rows[0],a0,a1,rows[1]]);
    rows[0]=a0;
    rows[1]=a1;
  }
}

// Read one centreline from each pair of crossed boughs. Small pendulous
// shoots leave the main limb at different angles and curl up at the tips.
export function addWhorls(face,v,loose) {
  const rng = random(v.length);
  const crown = random(1307+v.length);
  const mean = (a,b) => [0,1,2].map(j=>(v[a+j]+v[b+j])*0.5);
  for (let i=0;i+32*stride<=v.length;i+=stride) {
    if (v[i+8]!==2 || v[i+6]!==0 || v[i+7]!==1 || v[i+10]!==0 ||
        v[i+stride+6]!==1 || Math.abs(v[i+stride*8+7]-.48)>.001) continue;
    const h = v[i+9], upper = v[i+11];
    const start = mean(i,i+stride), mid = mean(i+2*stride,i+3*stride);
    const end = mean(i+10*stride,i+11*stride);
    const [dx,,dz] = add(end,start,-1);
    const angle = Math.atan2(dz,dx), len = Math.hypot(dx,dz);
    const axis = t => t<.52 ? mix(start,mid,t/.52) : mix(mid,end,(t-.52)/.48);
    const weight = 1-h*.64;
    tube(face,mid,axis(.94),len*.017,len*.004,[1,h,.56,upper],4);
    const count = h<.68 ? 10 : 6;
    for (let k=0;k<count;k++) {
      const t = .19+.72*(k+.68*rng())/count;
      const base = axis(t);
      const sign = k%2 ? -1 : 1;
      const a = angle + sign*(.58+.78*rng());
      const axisX = Math.cos(a), axisZ = Math.sin(a);
      const run = len*(.36+.44*rng())*(1-.63*t);
      const sag = (.34+1.05*rng())*weight;
      const roll = sign*(rng()-.2)*1.3;
      const side = [-axisZ*Math.cos(roll),Math.sin(roll),axisX*Math.cos(roll)];
      const width = run*(.31+.16*rng());
      const phase = rng()*6.28;
      function pair(u) {
        const rise = -.94*u*sag - .13*Math.sin(u*Math.PI)+.24*u**4;
        const c = add(base,[axisX*u,rise,axisZ*u],run);
        const turn=.32*Math.sin(phase+u*2.7);
        const wing=norm(add(side,[0,1,0],turn));
        const n = norm(cross(wing,[axisX,-.94*sag-.41*Math.cos(Math.PI*u)+.96*u**3,axisZ]));
        const extent = width*(.74+.28*Math.sin(u*Math.PI));
        return [-1,1].map(s=>[
          ...add(c,wing,s*extent+.084*run*Math.sin(u*4+phase)), ...n,
          (s+1)*.5,1-u,2,h,t+u*(1-t),upper]);
      }
      // Two thinner, oblique shoots fork out of the hanging limb.
      // Their tips have real depth, even seen edge on in the reverse shot.
      for (let j=0;j<2;j++) {
        const u=.47+.27*j, [left,right]=pair(u);
        const root=mix(left,right,.5), wing=norm(add(right.slice(0,3),left.slice(0,3),-1));
        const direction=norm([axisX,-sag+.3,axisZ]);
        const raised=norm(add(wing,root.slice(3,6),j?1.24:-1.3));
        const tangent=norm(add(direction,raised,j ? .74:-.61));
        const normal=norm(cross(raised,tangent));
        const l=run*(j ? .39:.49), b=root[10];
        const vertex=(t,s)=>[...add(add(root.slice(0,3),tangent,l*t),raised,l*s*.29),
                              ...normal,(s+1)*.5,1-t,2,h,b+t*(1-b),upper];
        face([vertex(0,-1),vertex(0,1),vertex(1,1),vertex(1,-1)]);
      }
      let prev=pair(0);
      for(const u of [.38,.74,1]) {
        const next=pair(u);
        face([prev[0],prev[1],next[1],next[0]]);
        prev=next;
      }
    }
    // Young leaders fill the gaps between old whorls. Offset each branch
    // axially and rotate it around the stem to avoid a stack of flat disks.
    if (h>.4) {
      const high = h>.66;
      const a = angle + .42 + crown()*.59;
      const length = (.036+.224*(1-h))*(.78+.61*crown());
      const level = Math.min(.995,h+.012+.027*crown());
      const lean = .08+.24*crown();
      const p = add(start,[0,1,0],level-h);
      const q = add(p,[Math.cos(a),-lean,Math.sin(a)],length*.54);
      const top = add(q,[Math.cos(a),h*.46-.27,Math.sin(a)],length*.46);
      // Detach the complete fork with all of its needles as one contact body.
      const shed = upper && level<.93 && Math.sin(i*2.34)>.23 &&
        !loose.some(b=>b.limb && Math.floor(b.h*20)===Math.floor(level*20));
      const tag = shed ? 4+loose.push({h:level,local:mix(p,top,.5),
        length,angle:Math.PI*.5-a,limb:true})-1 : upper;
      tube(face,p,q,.0036,.0019,[1,level,.24,tag],5);
      tube(face,q,top,.0019,.0006,[1,level,.72,tag],5);
      // A broken lateral keeps its smaller forks attached as it tumbles.
      if(shed) {
        for(const sign of [-1,1]) {
          const d = a+sign*.82;
          const elbow=add(q,[Math.cos(d),-.31,Math.sin(d)],length*.28);
          const tip=add(elbow,[Math.cos(d+.37),-.08,Math.sin(d+.37)],length*.24);
          tube(face,q,elbow,.00155,.00094,[1,level,.57,tag],5);
          tube(face,elbow,tip,.00094,.00024,[1,level,.84,tag],4);
        }
      }
      const count = high ? 7 : 5;
      for (let j=0;j<count;j++) {
        const t = (j+.5*crown())/count;
        const base = t<.54 ? mix(p,q,t/.54) : mix(q,top,(t-.54)/.46);
        const dir = a+(j%2?1:-1)*(.5+.76*crown());
        const l = length*(.31+.39*crown())*(1-.38*t);
        const curl = .44+.86*crown()-.52*h;
        const side = [-Math.sin(dir),crown()-.5,Math.cos(dir)];
        const shoot = u=> {
          const y = -.17*Math.sin(u*Math.PI)-u*curl+.16*u*u;
          const c = add(base,[Math.cos(dir)*u,y,Math.sin(dir)*u],l);
          const n = norm(cross(side,[Math.cos(dir),-curl+u*.44,Math.sin(dir)]));
          return [-1,1].map(s=>[...add(c,side,s*l*(.18+.1*u)),...n,
            (s+1)*.5,1-u,2,level,t+u*(1-t),tag]);
        };
        const root = shoot(0), joint = shoot(.57), tip = shoot(1);
        face([root[0],root[1],joint[1],joint[0]]);
        face([joint[0],joint[1],tip[1],tip[0]]);
      }
    }
    i+=31*stride;
  }
}

// Curved dogwood stems, thin terminal forks and short dead shoots.
export function winterBrush() {
  const rng = random(287);
  const vertices = [], indices = [];
  function face(rows) {
    const i=vertices.length/stride;
    for (const row of rows) vertices.push(...row);
    indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  function grow(from,dir,length,r,level) {
    const end = add(from,dir,length);
    const middle = add(mix(from,end,.52),[rng()-.5,rng()-.5,rng()-.5],length*.18);
    const props = [1,0,.62,0];
    tube(face,from,middle,r,r*.75,props,4);
    tube(face,middle,end,r*.75,r*.46,props,4);
    if (!level) return;
    const turn = rng()*Math.PI*2;
    for (let j=0;j<3;j++) {
      const a = turn+2.35*j;
      const branch = norm(add(dir,[Math.cos(a),rng()-.25,Math.sin(a)],.56+rng()*.49));
      grow(j===0 ? end : mix(middle,end,rng()),branch,length*(.33+.36*rng()),r*.49,level-1);
    }
  }
  for (let i=0;i<8;i++) {
    const a=i*2.39, r=.14+.25*rng();
    const dir=norm([Math.cos(a)*r*2,.76,Math.sin(a)*r*2]);
    grow([dir[0]*r,0,dir[2]*r],dir,.42+rng()*.92,.012+.017*rng(),2);
  }
  return [new Float32Array(vertices),new Uint32Array(indices)];
}

// A sawn face, a live edge and an uneven snow lip share one swept section.
// Respect the parent part id so each chipped end travels with its own rail.
export function timber(face,x,y,z,part,coat,loose) {
  const rng = random(903+part);
  const upright = y>z, half = upright ? y : z;
  const h = upright ? z : y;
  const long = half>1.45;
  const sag = long ? (rng()-.7)*.09 : 0;
  const twist = (rng()-.5)*.135;
  const bevel = Math.min(x,h)*(.19+.28*rng());
  const outline = [[-x+bevel,-h],[x-bevel,-h],[x,-h+bevel],[x,h-bevel],
    [x-bevel,h],[-x+bevel,h],[-x,h-bevel],[-x,-h+bevel]];
  const steps = long ? 18 : 10;
  const offset = rng()*8;
  // Some rails tear across the grain when the posts go. Both halves
  // have exactly the same cut profile until the free end breaks away.
  const cut = long && !upright && part%3!==0 ? 6+Math.floor(rng()*7) : steps;
  const seam = half*(cut*2/steps-1);
  const piece = cut===steps ? 0 : loose.push({
    part,local:[0,0,(seam+half)/2],length:half-seam,rail:true
  });
  const rings = [];
  for (let k=0;k<=steps;k++) {
    const u = k/steps, angle = (u-.5)*twist;
    const bow = Math.sin(Math.PI*u);
    const raise = Math.max(0,Math.sin(offset+u*7))*.014+.006*rng();
    const ring = outline.map(([a,b])=>{
      const dx = a*Math.cos(angle)-b*Math.sin(angle)+.006*(rng()-.5)+.011*bow;
      const dy = a*Math.sin(angle)+b*Math.cos(angle)+bow*sag+.007*(rng()-.5);
      const chip = k===0||k===steps ? Math.min(.13,half*.29) : k===cut ? .42 : 0;
      const along = (u*2-1)*half + (rng()-.5)*chip;
      // The longitudinal axis of a vertical post points up.
      const pos = upright ? [dx,along,-dy] : [dx,dy+(b===h ? raise : 0),along];
      return pos;
    });
    rings.push(ring);
  }
  function panel(ps,i,t,cap=false) {
    const n=norm(cross(add(ps[1],ps[0],-1),add(ps[2],ps[0],-1)));
    face(ps.map((p,j)=>[...p,...n,offset+(j===0||j===3 ? 0 : .27)+i*.17,
      (t+(j>1?1:0))*half*2/steps,4,part,t>=cut ? -piece : cap ? .68 : .92,coat]));
  }
  for (let i=0;i<8;i++) {
    const j=(i+1)%8;
    for (let k=0;k<steps;k++) {
      panel([rings[k][i],rings[k][j],rings[k+1][j],rings[k+1][i]],i,k);
    }
    if (piece) {
      panel([rings[cut][i],rings[cut][j],[0,0,seam]],i,cut-1,true);
      panel([rings[cut][j],rings[cut][i],[0,0,seam]],i,cut,true);
    }
    panel([rings[0][j],rings[0][i],upright ? [0,-half,0] : [0,0,-half]],i,0,true);
    panel([rings[steps][i],rings[steps][j],upright?[0,half,0]:[0,0,half]],i,steps,true);
  }
}

// The original bake released some panels before the gust. Hold their rest
// poses until local arrival and ease back onto the recorded airborne arc.
// Traverse backwards so the source poses are never overwritten before use.
function alignRelease({data,numParts,numFrames,tStart,fps}) {
  const step = numParts*7;
  const q = new Float32Array(4);
  for (let part=0;part<numParts;part++) {
    const rest = 7*part;
    const at = waveArrivalTime(data[rest],data[rest+2],data[rest+1]);
    const hold = Math.ceil((at-tStart)*fps);
    let first=1;
    for (;first<=hold && first<numFrames;first++) {
      const row = first*step+rest;
      if (data.subarray(row,row+7).some((v,j)=>Math.abs(v-data[rest+j])>.0001)) break;
    }
    const lag = hold+1-first;
    if (lag<=0) continue;
    const span = Math.ceil(.28*fps);
    for(let i=Math.min(hold+span-1,numFrames-1);i>0;i--) {
      const out = i*step+rest;
      if (i<=hold) {
        data.copyWithin(out,rest,rest+7);
        continue;
      }
      const frame = i-lag*(1-smoothstep(0,span,i-hold));
      const a = Math.floor(frame)*step+rest, b = a+step;
      const u = frame-Math.floor(frame);
      quatSlerpInto(q,data[a+3],data[a+4],data[a+5],data[a+6],
        data[b+3],data[b+4],data[b+5],data[b+6],u);
      for(let j=0;j<3;j++) data[out+j]=data[a+j]+(data[b+j]-data[a+j])*u;
      data.set(q,out+3);
    }
  }
}

// RoadPlank_0..7 at the verge. Sink the lower boards into snow, rest the
// next ones across them, and blend into the baked sweep in the air.
export function settleTimber(bullet) {
  const {data,numParts,numFrames,tStart,fps}=bullet;
  const offsets = [
    [-.3,-.13,-1.23],[-.44,-.15,-.27],[.01,-.11,.60],
    [-.53,-.26,.22],[-.22,-.13,-.34],[-.27,-.14,.55],
    [-.65,-.13,-.21],[-.36,-.18,.81],
  ];
  for (let k=0;k<offsets.length;k++) {
    const part = 66+k;
    if (Math.abs(data[part*7+2]+23+k*1.15)>.01) continue;
    for (let i=0;i<numFrames;i++) {
      const t = Math.max(0,(tStart+i/fps-7.98)/.48);
      if (t>=1) break;
      const weight = 1-t*t*(3-2*t);
      const base = (i*numParts+part)*7;
      for (let j=0;j<3;j++) data[base+j]+=offsets[k][j]*weight;
    }
  }
  alignRelease(bullet);
}
