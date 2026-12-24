// A fixed-step contact cache for pieces which separate from the authored
// bodies. Solve two end points per strip and project back to a rigid length.
// The animation clock only reads the results, including during reverse seeks.
import { waveArrivalTime, terrainH, CABIN_POS, BARN_POS, clamp, smoothstep } from "./terrain.js";
import { getApcState, branchPoint, treeContactTime } from "./scene.js";

const start = 7, hz = 40;
export const settleTime = 16.5;
const frames = 1+Math.round((settleTime-start)*hz);
function boardPoint(b,part,t,x,z,y=0) {
  const frame = clamp(Math.round((t-b.tStart)*b.fps),0,b.numFrames-1);
  const i = (frame*b.numParts+part)*7;
  const [a,c,d,w] = b.data.subarray(i+3,i+7);
  return [b.data[i]+y*2*(a*c-d*w)+x*(1-2*(c*c+d*d))+z*2*(a*d+c*w),
    b.data[i+1]+y*(1-2*(a*a+d*d))+x*2*(a*c+d*w)+z*2*(c*d-a*w),
    b.data[i+2]+y*2*(c*d+a*w)+x*2*(a*d-c*w)+z*(1-2*(a*a+c*c))];
}

function releaseBoards(bullet,boards) {
  return boards.map(({part,local,length,rail,caseBoard,angle=0},i) => {
    const rest = part*7;
    const arrival = waveArrivalTime(bullet.data[rest],bullet.data[rest+2],bullet.data[rest+1]);
    const t = caseBoard ? Math.max(7.955,arrival)+.034+.058*(.5+.5*Math.sin(i*81+part)) : arrival + (rail ? .16+.14*Math.sin(part*44) : .035+.39*(.5+.5*Math.sin(i*81+part)));
    const ends = [-1,1].map(side => {
      const z = local[2]+side*length*Math.cos(angle)/2;
      const x = local[0]+side*length*Math.sin(angle)/2;
      const p = boardPoint(bullet,part,t,x,z,local[1]);
      const old = boardPoint(bullet,part,t-2/bullet.fps,x,z,local[1]);
      const v = p.map((a,j)=>clamp((a-old[j])*bullet.fps/2,-13,15));
      if (caseBoard) return point(p, v[0]+2.9*Math.sin(i*2.7)+side*1.7,
          v[1]+1.2+2.3*Math.cos(part+i)+side*1.75, v[2]+2.8+3.1*Math.cos(i));
      if (rail) return point(p,v[0]+side*2.7*Math.cos(part),v[1]+side*3.2,v[2]+3);
      return point(p,v[0]+side*3.2*Math.cos(i),v[1]+1.7+side*2.7*Math.sin(part+i),v[2]+2.4);
    });
    return {t,ends,local,length,r:caseBoard ? .037 : .105,scale:1,angle};
  });
}

function releaseSpray(tree,{h,local,length,angle,limb},j) {
  const s = tree.height, phase = tree.phase+j*4;
  const fraction = limb ? .48+.38*(.5+.5*Math.sin(phase)) : .08+.41*(.5+.5*Math.cos(phase));
  const t = tree.hitT+tree.snapDelay+fraction*tree.fallDuration;
  const ends = [-1,1].map(side => {
    const span = length*side/2;
    const pos = [local[0]+span*Math.sin(angle),local[1],local[2]+span*Math.cos(angle)];
    const p = branchPoint(tree,h,pos,t);
    const prev = branchPoint(tree,h,pos,t-1/hz);
    const v = p.map((a,i)=>clamp((a-prev[i])*hz,-15,15));
    return point(p,v[0]+1.5*tree.fallDirX+side*Math.cos(phase),
      v[1]+1.75+side*1.6,v[2]+2.4+side*Math.sin(phase));
  });
  return {t,ends,local,length:length*s,r:limb ? .155 : .105,scale:s,angle};
}

function point([x,y,z],vx,vy,vz) {
  return {x,y,z,vx:vx/hz,vy:vy/hz,vz:vz/hz};
}

function obstacle(site,w,d,height) {
  return {x:site.x,z:site.z,top:terrainH(site.x,site.z)+height,w,d,
    c:Math.cos(site.yaw),s:Math.sin(site.yaw)};
}

function contact(p,r,box) {
  if (p.y>box.top+r) return false;
  const dx = p.x-box.x, dz = p.z-box.z;
  const x = dx*box.c-dz*box.s, z = dz*box.c+dx*box.s;
  const u = box.w+r-Math.abs(x), v = box.d+r-Math.abs(z);
  if (Math.min(u,v)<=0) return false;
  if (box.top+r-p.y<Math.min(u,v)) {
    p.y = box.top+r;
    p.supported = true;
  } else if (u<v) {
    p.x += Math.sign(x)*u*box.c;
    p.z -= Math.sign(x)*u*box.s;
  } else {
    p.x += Math.sign(z)*v*box.s;
    p.z += Math.sign(z)*v*box.c;
  }
  return true;
}

function separate(ends) {
  // Sweep along the road, checking only neighbouring contact spheres.
  ends.sort((a,b)=>a.z-b.z);
  for (let i=0;i<ends.length;i++) {
    const p = ends[i];
    for (let j=i+1;j<ends.length && ends[j].z-p.z<0.31;j++) {
      const q = ends[j];
      if (p.id===q.id || Math.abs(q.x-p.x)>p.r+q.r) continue;
      const dx=q.x-p.x, dy=q.y-p.y, dz=q.z-p.z;
      const d = Math.sqrt(dx*dx+dy*dy+dz*dz);
      if (d>=p.r+q.r || d<1e-6) continue;
      const k = 0.5*((p.r+q.r)/d-1);
      q.x+=k*dx; q.y+=k*dy; q.z+=k*dz;
      p.x-=k*dx; p.y-=k*dy; p.z-=k*dz;
    }
  }
}

function constrain({ends:[a,b],length}) {
  const x=b.x-a.x, y=b.y-a.y, z=b.z-a.z;
  const k = 0.5*(1-length/Math.max(1e-5,Math.hypot(x,y,z)));
  a.x+=k*x; a.y+=k*y; a.z+=k*z;
  b.x-=k*x; b.y-=k*y; b.z-=k*z;
}

export function simulateContacts(trees,meshes,bullet) {
  const rods = releaseBoards(bullet,meshes.structDyn.loose);
  const offsets = [];
  for (const tree of trees) {
    offsets.push(rods.length);
    if (!tree.survive) meshes["spruce"+tree.variant].loose.forEach((s,j) => rods.push(releaseSpray(tree,s,j)));
  }
  const count = rods.length, marks = [], history = new Float32Array(frames*count*6);
  const walls = [obstacle(CABIN_POS,4.93,3.55,2.77),obstacle(BARN_POS,3.6,2.8,2.15)];
  const active = [], ends = [];
  let contacts = 0;
  for (let frame=0;frame<frames;frame++) {
    const t = start+frame/hz;
    const apc = getApcState(t);
    const hull = {x:apc.pos[0],z:apc.pos[2],top:apc.pos[1]+2.25,w:1.55,d:3.64,
      c:Math.cos(apc.yaw),s:Math.sin(apc.yaw)};
    for (let id=0;id<count;id++) {
      const rod = rods[id];
      if (t<rod.t || rod.active) continue;
      rod.active = true;
      active.push(rod);
      for (const p of rod.ends) {
        p.id=id; p.r=rod.r;
        ends.push(p);
      }
    }
    for (const p of ends) {
      p.ox=p.x; p.oy=p.y; p.oz=p.z;
      p.x+=p.vx; p.y+=p.vy-9.81/(hz*hz); p.z+=p.vz;
      p.supported=false;
    }
    for (let k=0;k<3;k++) {
      for (const rod of active) constrain(rod);
      separate(ends);
      for (const p of ends) {
        for (const box of walls) if (contact(p,p.r,box)) contacts++;
        if (contact(p,p.r,hull)) contacts++;
        if (k===2) {
          const floor = terrainH(p.x,p.z)+p.r;
          if (p.y<=floor) {
            if (p.vy < -1.5/hz)
              marks.push({piece:p.id,board:p.id<meshes.structDyn.loose.length,x:p.x,z:p.z,t,r:0.3+Math.min(.4,-p.vy),force:Math.min(0.52,-p.vy*2)});
            p.y=floor;
            p.supported=true;
          }
        }
      }
    }
    for (const p of ends) {
      // Friction wins over the small horizontal corrections from stacked wood.
      const speed = Math.hypot(p.x-p.ox,p.z-p.oz);
      const [a,b]=rods[p.id].ends;
      const resting = a.supported || b.supported;
      // Static friction resists the residual correction on a supported pile.
      if(p.supported && speed<.004 && Math.abs(p.y-p.oy)<.004) {
        p.x=p.ox;
        p.z=p.oz;
        p.y=Math.max(p.y,terrainH(p.x,p.z)+p.r);
      }
      const drag = p.supported ? .63*smoothstep(.002,.021,speed) : resting ? .90 : .993;
      p.vx = (p.x-p.ox)*drag;
      p.vz = (p.z-p.oz)*drag;
      p.vy = p.supported ? (p.vy < -0.035 ? -0.17*p.vy : 0) : (p.y-p.oy)*(resting ? .90 : .996);
      const i = (frame*count+p.id)*6+(p===rods[p.id].ends[1]?3:0);
      history[i]=p.x; history[i+1]=p.y; history[i+2]=p.z;
    }
  }
  for (const tree of trees) if (!tree.survive) {
    const length = (1-tree.breakH)*tree.height;
    for (let i=0;i<=length;i+=0.38) {
      const d=i+tree.height*0.052;
      marks.push({x:tree.x+d*tree.fallDirX,z:tree.z+d*tree.fallDirZ,
        r:0.65+0.61*Math.sin(i/length*Math.PI),t:treeContactTime(tree,i/length),force:0.94-0.41*i/length});
    }
  }
  function sample(t,out,offset) {
    const f = clamp((t-start)*hz,0,frames-1.00001);
    const a = Math.floor(f), blend = f-a;
    for (let i=0;i<count;i++) {
      const {local,angle,scale,t:born} = rods[i];
      const j = offset+16*i;
      out[j+3] = smoothstep(born,born+0.19,t);
      if (!out[j+3]) continue;
      const first = Math.max(a,Math.ceil((born-start)*hz));
      const mix = first===a ? blend : 0;
      const pa = (first*count+i)*6, pb = pa+count*6;
      for (let axis=0;axis<3;axis++) {
        const k = pa+axis, l = pb+axis;
        out[j+axis] = history[k]+mix*(history[l]-history[k]);
        out[j+4+axis] = history[k+3]+mix*(history[l+3]-history[k+3]);
        out[j+8+axis] = local[axis];
      }
      out[j+7] = scale;
      out[j+11] = angle;
    }
  }
  return {count,offsets,marks,sample,contacts};
}
