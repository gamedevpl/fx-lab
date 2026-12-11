import { ANVIL_FACE, rockArrival } from "./impact-wave.js?v=2";
const banks=[-.94,.67,-2.28];

// The contact geometry uses the same triangles that are rendered. A small XZ index
// keeps segment queries local to the forge, including overhangs and the anvil lip.
const CELL = 1.5;
const GRAVITY = 12;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mix = (a, b, t) => a + (b - a) * t;
const add = (a, b, s = 1) => a.map((v, i) => v + b[i] * s);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a) => a.map((v) => v / (Math.hypot(...a) || 1));
const down = [0, -1, 0];

export function contactGeometry(surfaces) {
  const bins = new Map();
  const key = (x, z) => x * 256 + z;
  for (const { mesh, origin, anvil = false } of surfaces) {
    const { verts, indices } = mesh;
    const point = (i) => [0, 1, 2].map((k) => verts[i * 9 + k] + origin[k]);
    for (let i = 0; i < indices.length; i += 3) {
      const a = point(indices[i]),
        b = point(indices[i + 1]),
        c = point(indices[i + 2]);
      const x0 = Math.floor(Math.min(a[0], b[0], c[0]) / CELL),
        x1 = Math.floor(Math.max(a[0], b[0], c[0]) / CELL);
      const z0 = Math.floor(Math.min(a[2], b[2], c[2]) / CELL),
        z1 = Math.floor(Math.max(a[2], b[2], c[2]) / CELL);
      if (x1 < -46 || x0 > 46 || z1 < -46 || z0 > 46) continue;
      const e = sub(b, a),
        f = sub(c, a),
        normal = unit(cross(e, f));
      const ee=dot(e,e), ef=dot(e,f), ff=dot(f,f);
      const inv=1/(ee*ff-ef*ef);
      if(!Number.isFinite(inv))continue;
      const tri = { a, e, f, normal, ee, ef, ff, inv, visit:0, iron: anvil && verts[indices[i] * 9 + 8] !== 2 };
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const id = key(x, z);
          if (!bins.has(id)) bins.set(id, []);
          bins.get(id).push(tri);
        }
    }
  }
  function trace(from, to) {
    const dir = sub(to, from);
    let time = 1.00001,
      hit = null;
    for (
      let x = Math.floor(Math.min(from[0], to[0]) / CELL);
      x <= Math.floor(Math.max(from[0], to[0]) / CELL);
      x++
    ) {
      for (
        let z = Math.floor(Math.min(from[2], to[2]) / CELL);
        z <= Math.floor(Math.max(from[2], to[2]) / CELL);
        z++
      ) {
        for (const tri of bins.get(key(x, z)) || []) {
          const p = cross(dir, tri.f),
            det = dot(tri.e, p);
          if (Math.abs(det) < 1e-9) continue;
          const s = sub(from, tri.a),
            u = dot(s, p) / det;
          if (u < 0 || u > 1) continue;
          const q = cross(s, tri.e),
            v = dot(dir, q) / det;
          if (v < 0 || v + u > 1) continue;
          const t = dot(tri.f, q) / det;
          if (t < 0 || t >= time || t > 1) continue;
          time = t;
          const n =
            dot(tri.normal, dir) > 0 ? tri.normal.map((a) => -a) : tri.normal;
          hit = { point: add(from, dir, t), n, iron: tri.iron };
        }
      }
    }
    return hit;
  }
  // XZ travel is linear. Visit the cells under the arc once and intersect its
  // parabola with each triangle plane. No per-frame GPU queries or depth reads.
  let visit=0;
  trace.flight = function(p, v, g, level) {
    const disc=v[1]*v[1]+2*g*(p[1]-level+.35);
    if(disc<=0)return null;
    const end=Math.min(6,(v[1]+Math.sqrt(disc))/g);
    if(end<=0)return null;
    const steps=Math.max(1,Math.ceil(Math.max(Math.abs(v[0]),Math.abs(v[2]))*end/CELL));
    const id=++visit;
    let x0=Math.floor(p[0]/CELL),z0=Math.floor(p[2]/CELL),best=null;
    for(let k=1;k<=steps;k++){
      const time=end*k/steps;
      const x1=Math.floor((p[0]+v[0]*time)/CELL),z1=Math.floor((p[2]+v[2]*time)/CELL);
      for(let x=Math.min(x0,x1);x<=Math.max(x0,x1);x++)
        for(let z=Math.min(z0,z1);z<=Math.max(z0,z1);z++){
          const list=bins.get(key(x,z));
          if(!list)continue;
          for(const tri of list){
            if(tri.visit===id)continue;
            tri.visit=id;
            const n=tri.normal, A=-.5*g*n[1], B=dot(v,n), C=dot(sub(p,tri.a),n);
            const d=B*B-4*A*C;
            if(d<0)continue;
            const times=Math.abs(A)<1e-8 ? [-C/B] : [(-B-Math.sqrt(d))/(2*A),(-B+Math.sqrt(d))/(2*A)];
            for(const t of times){
              if(!(t>.004 && t<=end) || (best && t>=best.time))continue;
              const point=add(p,v,t);point[1]-=.5*g*t*t;
              if(point[1]<level-.035)continue;
              const q=sub(point,tri.a),qe=dot(q,tri.e),qf=dot(q,tri.f);
              const u=(qe*tri.ff-qf*tri.ef)*tri.inv,w=(qf*tri.ee-qe*tri.ef)*tri.inv;
              if(u<0 || w<0 || u+w>1)continue;
              const velocity=[v[0],v[1]-g*t,v[2]];
              best={time:t,point,velocity,n:dot(n,velocity)>0?n.map(x=>-x):n,iron:tri.iron};
            }
          }
        }
      if(best && best.time<=time)break;
      x0=x1;z0=z1;
    }
    return best;
  };
  return trace;
}

const MAX_PATCHES = 128;
const MAX_TONGUES = 9;
export const SHEET_CAPACITY = MAX_TONGUES * 3;
const MAX_DROPS = 48;
const MAX_FLOWS = 36;
export const CONTACT_CAPACITY = MAX_PATCHES + 12 * MAX_TONGUES + MAX_DROPS + MAX_FLOWS;
export const CONTACT_STRIDE = 16;

// A closed swept sheet for the lip, reused as a stretched drop and flattened rivulet.
export function ribbonGeometry() {
  const rings = 24,
    sides = 12,
    vertices = [],
    indices = [];
  for (let i = 0; i <= rings; i++)
    for (let j = 0; j <= sides; j++) {
      vertices.push(
        i / rings,
        Math.cos((2 * Math.PI * j) / sides),
        Math.sin((2 * Math.PI * j) / sides),
      );
      if (i < rings && j < sides) {
        const a = i * (sides + 1) + j,
          b = a + sides + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  return {
    verts: new Float32Array(vertices),
    indices: new Uint16Array(indices),
  };
}

// A short pulse leaves the bank. Parcels emitted late have less momentum, so
// the foot collapses while the first material is still crossing the shelf.
function launchSheets(t, surface) {
  const y = surface + .12;
  const height = t.target[1] - y;
  const flight = .47 + Math.sqrt(2 * Math.max(1.6, height) / GRAVITY);
  const vx = (t.target[0] - t.root[0]) / flight;
  const vz = (t.target[2] - t.root[1]) / flight;
  const vy = height / flight + .5 * GRAVITY * flight;
  const tangent = [-t.dir[1], t.dir[0]];
  return [0, -1, 1].map((wing, i) => {
    const seed = t.seed + i * 2.71, side = wing * t.width;
    const spread = wing * (1.8 + .95 * Math.sin(seed));
    const delay = wing ? .15+.105*wing+.035*Math.sin(seed) : 0;
    return {
      origin: [t.root[0] + tangent[0] * side, y, t.root[1] + tangent[1] * side],
      v: [wing ? vx * .22 + tangent[0] * spread + t.dir[0] * 1.6 : vx,
          wing ? vy * (.66 + .11 * Math.sin(seed)) : vy,
          wing ? vz * .22 + tangent[1] * spread + t.dir[1] * 1.6 : vz],
      delay, seed,
      width: t.width * (wing ? .68 : 1.08),
      feed: .38 + .09 * Math.cos(seed),
      life: wing ? 1.36 + .20 * Math.sin(seed) : Math.min(1.74, flight * .94),
      shed: 0,
    };
  });
}

// u labels successive parcels from the tail (0) to the leading rim (1).
function parcel(lobe, age, u) {
  const f = Math.max(0, age - lobe.feed * (1 - u));
  const strength = .48 + .52 * u;
  const velocity = lobe.v.map(n => n * strength);
  const p = add(lobe.origin, velocity, f);
  p[1] -= .5 * GRAVITY * f * f;
  velocity[1] -= GRAVITY * f;
  return { p, velocity };
}

// Follow the local basalt profile up from the wet bank. The last two
// stations turn along the shoulder and curl back over its exposed face.
function shelfProfile(t,level,trace) {
  const [dx,dz]=t.dir, along=[-dz,dx];
  const points=[];
  for(let i=0;i<6;i++){
    const run=-1.05+i*1.12,side=.085*run*run*Math.sin(t.seed+1);
    const x=t.root[0]-dx*run+along[0]*side,z=t.root[1]-dz*run+along[1]*side;
    const floor=trace([x,12,z],[x,level-3,z]);
    points.push([x,Math.max(level-.16,floor?.point[1]??level-.16)+.09,z]);
    if(i>=2 && floor && floor.point[1]>level+1.6)break;
  }
  const last=points.at(-1),side=Math.sin(t.seed+.7)>.0?1:-1;
  const x=last[0]+1.07*side*along[0]+dx*.83,z=last[2]+1.07*side*along[1]+dz*.83;
  const floor=trace([x,12,z],[x,level-2,z]);
  if(!floor || floor.point[1]<level+.10 || last[1]<level+.5)return null;
  points.push([mix(last[0],x,.52),Math.max(last[1],floor.point[1])+.78,mix(last[2],z,.52)]);
  points.push([x,floor.point[1]+.65,z]);
  return {points,floor,dripped:false};
}

export function createContactSystem(trace, lake) {
  const tongues = [],
    drops = [],
    patches = [],
    flows = [];
  const data = new Float32Array(CONTACT_CAPACITY * CONTACT_STRIDE);
  let frameCount = 0, sheetCount = 0,
    serial = 0,
    stats,
    lights = new Float32Array(16);
  const focus = lights.subarray(0,4);
  const tip = new Float32Array(4);
  const hotSegments=[];
  const flights = new Map(), stamps = new Map();
  let nextLanding=Infinity, surfaceClock=0;
  function paint(point, radius, load, heat) {
    if(radius<=0 || load<=0)return;
    const key=Math.floor(point[0]*2)+512*Math.floor(point[2]*2);
    const old=stamps.get(key);
    if(old){
      const fraction=load/(load+old[3]);
      old[4]=mix(old[4],surfaceClock,fraction);old[5]=mix(old[5],heat,fraction);
      old[2]=Math.max(old[2],radius);old[3]=Math.min(3,old[3]+load);
    }
    else stamps.set(key,[point[0],point[2],radius,load,surfaceClock,heat]);
  }
  function takeStamps(out) {
    let count=0;
    for(const [key,mark] of stamps){
      if(count*4>=out.length)break;
      const i=count++*4,age=surfaceClock-mark[4];
      out[i]=mark[0];out[i+1]=mark[1];out[i+2]=mark[2];
      // A seek can replay older impacts on the CPU before the GPU warm-up.
      // Encode their chilled fraction without another uniform or a texture upload.
      const temperature=clamp(mark[5]-age*(.14+.14/(.25+Math.sqrt(mark[3]))),0,1.35);
      out[i+3]=-(1+Math.round(mark[3]*2048)+temperature*.5);
      stamps.delete(key);
    }
    return count;
  }
  function schedule(slot,origin,velocity,gravity,level,start,radius,heat) {
    flights.delete(slot);
    const hit=trace.flight?.(origin,velocity,gravity,level);
    if(!hit)return 0;
    return book(slot,hit,start,radius,heat*clamp(1-.13*hit.time,.66,1));
  }
  function book(slot,hit,start,radius,heat) {
    const at=start+hit.time;
    flights.set(slot,{hit,at,radius,heat});
    nextLanding=Math.min(nextLanding,at);
    return hit.time;
  }
  function arrive(clock,level,onStoneImpact) {
    if(clock<nextLanding)return;
    nextLanding=Infinity;
    for(const [slot,event] of flights){
      if(event.at>clock){nextLanding=Math.min(nextLanding,event.at);continue;}
      flights.delete(slot);
      const {hit,radius,heat}=event;
      if(hit.point[1]<level+(lake?.sample(hit.point[0],hit.point[2])||0)-.12)continue;
      const amount=clamp(3.2*radius**2,.001,1.3);
      stick(hit,hit.velocity,amount,heat,radius);
      stats.fragmentLandings++;
      if(radius>.18)onStoneImpact?.(hit.point,amount,heat);
    }
  }
  function reset() {
    tongues.length = drops.length = patches.length = flows.length = 0;
    flights.clear();stamps.clear();nextLanding=Infinity;surfaceClock=0;
    stats = {
      fragmentLandings:0, shelfLandings:0, returns:0,
      released: 0,
      impacts: 0,
      edgeDrops: 0,
      impactSpray: 0,
      merged: 0,
      lakeReturns: 0,
      runoutSegments: 0,
    };
    serial = 0;
    frameCount = sheetCount = 0;
    lights.fill(0);
    hotSegments.length=0;
    tip.fill(0);
  }
  reset();
  function burst(level, power, eruption = false, enqueue) {
    const k = serial++;
    const fromRock=!eruption && !!lake?.strikeRock;
    if(fromRock)lake.strikeRock(power);
    const sites = [
      [0.366, -0.078],
      [0.66, 0.12],
      [3.5, -2.5],
      [-3.4, -3.15],
    ];
    const [x, z] = sites[k % sites.length];
    const y = Math.max(level, trace([x, 12, z], [x, -8, z])?.point[1] ?? 6.2);

    const count = eruption ? 3 : 2;
    for (let i = 0; i < count; i++) {
      if (tongues.length >= MAX_TONGUES) tongues.shift();
      const angle=banks[i]+.085*Math.sin(k*1.72+i);
      const dir=[Math.cos(angle),Math.sin(angle)];
      const root=lake?.bank(angle,level) || dir.map(n=>n*(12-level*.55));
      const seed=k*1.71+i+.23;
      const inlet=3.0+i*.55;
      if(!fromRock)enqueue?.([root[0]+dir[0]*inlet,root[1]+dir[1]*inlet,
        power*(2.45-.30*i),2.35+.32*i,1]);
      const target = i===0 ? [x,y,z] : i===1
        ? [root[0]-.9*dir[0],level+2.35*power,root[1]-1.7*dir[1]]
        : [13.5,level+3.2,8.3];
      // A tongue retains its three solver slots as older contacts drain.
      let slot=0;
      while(tongues.some(t=>t.slot===slot))slot++;
      tongues.push({
        slot,generation:k%524288,age:0,waiting:!!lake,wait:0,root,dir,enqueue,returnSent:false,fromRock,
        rootDelay:fromRock ? rockArrival(root[0]-ANVIL_FACE[0],level,root[1]) : (i===0?.33:.44),
        target,seed,power,
        width:(1.38+.25*i)*Math.sqrt(power), lobes:null, released:0,
        remaining:(.078+.026*Math.cos(seed))*power
      });
    }
  }
  function deposit(point, normal, amount, heat, heading, iron, runLength = 0) {
    if(!iron && normal[1]>-.18)paint(point,Math.max(.25,Math.sqrt(amount)*1.12,runLength),Math.min(1,amount*3.1),heat);
    let patch = patches.find(
      (p) =>
        p.iron === iron && Math.hypot(...sub(point, p.point)) < (iron ? .036 : .15+.50*Math.sqrt(amount)) && dot(normal, p.n) > 0.84,
    );
    if (patch) {
      if (iron) {
        const incoming = amount / (patch.amount + amount);
        patch.skin = mix(patch.skin, heat, incoming);
        patch.heat = mix(patch.heat, heat, incoming);
      } else {
        const incoming=amount/(patch.amount+amount);
        patch.skin=mix(patch.skin,heat,incoming);
        patch.heat=mix(patch.heat,heat,incoming);
      }
      patch.amount = Math.min(iron?.18:1.55, patch.amount + amount);
      patch.runLength = Math.max(patch.runLength, runLength);
      stats.merged++;
    } else {
      if (patches.length >= MAX_PATCHES) {
        let cold=-1,score=Infinity;
        for(let i=0;i<patches.length;i++){
          const p=patches[i];
          if(!iron && p.iron)continue;
          const weight=(.12+p.heat)*Math.sqrt(p.amount)*(p.point[1]>4?2.3:1);
          if(weight<score){score=weight;cold=i;}
        }
        // The surface film already received this footprint. Reserve the close
        // geometry for accumulations that still have a visible raised lip.
        if(cold<0 || (!iron && score>(.12+heat)*Math.sqrt(amount)*(point[1]>4?2.3:1)))return;
        patches.splice(cold,1);
      }
      patch = {
        point: point.slice(),
        n: normal.slice(),
        amount,
        heat,
        iron, skin: heat, age:0, runLength,
        heading: unit(heading),
        seed: serial + point[0] * 2.1,
      };
      patches.push(patch);
    }
    return patch;
  }
  function stick(hit,velocity,amount,heat,radius=0) {
    const tangent=add(velocity,hit.n,-dot(velocity,hit.n));
    const iron=!!hit.iron;
    const portion=iron?.55:.46;
    // Feed the nearest moving rivulet on this face rather than consuming
    // a slot for each tiny satellite. Mix heat and momentum by mass.
    const stream=flows.find(f=>!f.pendant && f.iron===iron && dot(f.n,hit.n)>.88 &&
        Math.hypot(...sub(f.p,hit.point))<(iron?.026:.115+.16*Math.cbrt(amount)));
    if(stream){
      const fraction=amount*portion/(stream.amount+amount*portion);
      stream.heat=mix(stream.heat,heat,fraction);
      stream.amount+=amount*portion;
      stream.vel=stream.vel.map((v,k)=>mix(v,tangent[k]*(iron?.41:.22),fraction));
      deposit(hit.point,hit.n,amount*(1-portion),heat,tangent,iron);
      return;
    }
    if(flows.length===MAX_FLOWS){
      let index=-1,best=iron?Infinity:amount*heat*portion;
      for(let j=0;j<flows.length;j++){
        const f=flows[j],weight=f.amount*f.heat;
        if(f.pendant || f.iron || weight>=best)continue;
        best=weight;index=j;
      }
      if(index!==-1){
        const [f]=flows.splice(index,1);
        deposit(f.p,f.n,f.amount,f.heat,f.vel,f.iron,f.dist*.5);
      }
    }
    const mobile=flows.length<MAX_FLOWS ? portion : 0;
    deposit(hit.point,hit.n,amount*(1-mobile),heat,tangent,iron);
    if(mobile)flows.push({p:hit.point,n:hit.n,vel:tangent.map(n=>n*(iron?.41:.22)),
      iron,heat,amount:amount*mobile,dist:0,lastMark:hit.point,
      hold:iron?0:.12+.40*Math.min(.65,radius),width:radius});
  }
  function release(p, vel, amount, heat, seed, secondary=false) {
    if (drops.length < MAX_DROPS)
      drops.push({ p: p.slice(), vel, amount, heat, seed, secondary });
  }
  function step(dt, level, onLakeImpact, onStoneImpact, onBreak, onRimShed) {
    surfaceClock+=dt;
    const surface=(x,z)=>level+(lake?.sample(x,z) || 0);
    hotSegments.length=0;
    const airborneAtStart = drops.length;
    for (let i = tongues.length - 1; i >= 0; i--) {
      const t = tongues[i];
      const head=lake?.sample(...t.root) || 0;
      const discharge=t.fromRock ? lake.outgoing(...t.root) : (lake?.incoming(...t.root) || 0);
      if(t.waiting){
        t.wait+=dt;
        if(t.wait>1.3+(t.fromRock?t.rootDelay:0)){tongues.splice(i,1);continue;}
        if(t.wait<t.rootDelay || head<.15 || discharge<.14)continue;
        t.waiting=false;
        onBreak?.(t.root,t.dir,Math.min(1.4,.48+.19*discharge));
        t.width*=clamp(.65+.11*discharge+.22*head,.68,1.4);
      }
      if (!t.lobes) {
        t.lobes=launchSheets(t,level+Math.max(0,head));
        t.shelf=shelfProfile(t,level,trace);
      }
      t.age += dt;
      if(!t.returnSent && t.age>=1.02){
        const [x,z]=t.root,[dx,dz]=t.dir;
        t.enqueue?.([x+dx*1.35-dz*.75,z+dz*1.35+dx*.75,.90*t.power,2.1,-1]);
        t.returnSent=true;
        stats.returns++;
      }
      if(t.shelf && !t.shelf.dripped && t.age>=1.13){
        const {floor,points}=t.shelf, end=points.at(-1);
        // Fluid wets the supported length. Only the free end leaves the rock.
        for(const station of points.slice(1,-2)){
          const hit=trace(add(station,[0,1,0],.3),add(station,down,.85));
          if(hit && hit.point[1]>level+.15)deposit(hit.point,hit.n,.17*t.power,1.08,
            [-t.dir[0],0,-t.dir[1]],false,.28);
        }
        const neck=[end[0],Math.max(floor.point[1]+.12,end[1]-.46),end[2]];
        release(neck,[.24*t.dir[0],-1.6,.24*t.dir[1]],.075*t.power,1.10,t.seed+.83,true);
        t.shelf.dripped=true;stats.shelfLandings++;
      }
      for (const lobe of t.lobes) {
        const age = t.age - lobe.delay;
        // An edge tears in several places while the larger pieces retain their
        // bulk velocity. Cosmetic spray uses the same point and derivative.
        const firstTear = lobe.life * (.15 + .035 * Math.sin(lobe.seed));
        if (lobe.shed < 5 && age >= firstTear + lobe.shed * .145) {
          const u = 1 - .09 * lobe.shed;
          const {p, velocity} = parcel(lobe, age, u);
          onRimShed?.(p, velocity, t.dir, lobe.width, lobe.seed + lobe.shed);
          lobe.shed++;
        }
      }
      const main = t.lobes[0];
      if (t.released < 3 && t.age >= main.life * .44 + t.released * .12) {
        const u = [1, .986, .87][t.released];
        const {p, velocity} = parcel(main, t.age, u);
        const amount = t.remaining * [.48, .63, 1][t.released];
        release(p, velocity, amount, 1.22, t.seed + t.released);
        t.remaining -= amount;
        t.released++;
        stats.released++;
      }
      if ((!t.shelf || t.age>2.65) && t.lobes.every(lobe => t.age >= lobe.delay + lobe.life)) tongues.splice(i, 1);
    }
    for (let i = airborneAtStart - 1; i >= 0; i--) {
      const d = drops[i],
        next = add(d.p, d.vel, dt);
      next[1] -= 0.5 * GRAVITY * dt * dt;
      d.vel[1] -= GRAVITY * dt;
      // Compare the two contacts along the same swept segment. A submerged
      // triangle cannot catch the drop before it reaches the lake surface.
      const above=d.p[1]-surface(d.p[0],d.p[2]);
      const after=next[1]-surface(next[0],next[2]);
      const lakePoint=above>=0 && after<=0 && above>after
        ? d.p.map((v,k)=>mix(v,next[k],above/(above-after))) : null;
      const hit = trace(d.p, lakePoint || next);
      hotSegments.push({a:d.p,b:hit?.point || lakePoint || next,heat:d.heat,radius:Math.cbrt(d.amount)*.137});
      if (hit) {
        const tangent = sub(
          d.vel,
          hit.n.map((v) => v * dot(d.vel, hit.n)),
        );
        const velocity = tangent.map((v) => v * 0.41);
        // A fast bead striking the anvil ejects a small part of its mass across the table.
        // Secondary beads cannot spawn another crown.
        const hardLanding=!d.secondary && d.amount>.011 && d.vel[1]<-1.6 && hit.n[1]>.86 &&
          Math.abs(hit.point[1]-7.122)<.10 && Math.abs(hit.point[0]-.62)<.46;
        if(hardLanding && drops.length+4<=MAX_DROPS) {
          const eject=d.amount*.16;
          d.amount-=eject;
          for(let k=0;k<4;k++){
            const outward=Math.atan2(hit.point[2],hit.point[0]-.62);
            const angle=outward+k*Math.PI*.5+.18*Math.sin(d.seed*3.1);
            const speed=1.65+Math.min(1.5,Math.abs(d.vel[1])*.20);
            release(add(hit.point,hit.n,.025),
              [Math.cos(angle)*speed+velocity[0]*.15,2.12+.32*Math.cos(k+d.seed),Math.sin(angle)*speed],
              eject*.25,d.heat,d.seed+k*.29,true);
            stats.impactSpray++;
          }
        }
        stick(hit,d.vel,d.amount,d.heat,Math.cbrt(d.amount)*.137);
        onStoneImpact?.(hit.point,d.amount,d.heat);
        stats.impacts++;
        drops.splice(i, 1);
      } else if (lakePoint || after < 0) {
        if (lakePoint) {
          stats.lakeReturns++;
          onLakeImpact?.(lakePoint, d.amount, d.heat, Math.abs(d.vel[1]));
        }
        drops.splice(i, 1);
      } else {
        d.p = next;
        d.heat = Math.max(0.56, d.heat - dt * 0.17);
      }
    }
    for (let i = flows.length - 1; i >= 0; i--) {
      const f = flows[i];
      f.heat -= dt * (f.iron?.42:.12+.042/Math.max(.18,Math.cbrt(f.amount)));
      if(f.hold>0){f.hold-=dt;continue;}
      if (f.pendant) {
        const neck = f.pendant;
        neck.age += dt;
        const u = Math.min(1, neck.age / neck.life);
        const point = add(neck.anchor, neck.out, neck.radius * (.45 + 1.5 * u));
        point[1] -= neck.length * u * u;
        const hit = trace(neck.tip, point);
        if (hit) {
          deposit(hit.point, hit.n, f.amount, f.heat, f.vel, hit.iron);
          flows.splice(i, 1);
          continue;
        }
        neck.tip = point;
        if (u >= 1) {
          const velocity = neck.out.map(n => n * 1.5 * neck.radius / neck.life);
          velocity[1] = -2 * neck.length / neck.life;
          release(point, velocity, f.amount * .79, f.heat, i + .37, true);
          deposit(f.p, f.n, f.amount * .21, f.heat, f.vel, f.iron);
          stats.edgeDrops++;
          flows.splice(i, 1);
        }
        continue;
      }
      const tangent = add(down, f.n, -dot(down, f.n));
      // Small beads lose momentum against the cold face faster than a
      // deep rivulet, which can still reach and spill over the lip.
      const drag=(f.heat > .72 ? 1.1 : 4.7)+(f.iron ? 5.2/(1+f.amount*2400) : 0);
      f.vel = add(
        f.vel.map((v) => v * Math.exp(-dt * drag)),
        tangent,
        dt * 4.3,
      );
      if (
        f.heat < 0.47 ||
        f.amount < 0.001 ||
        (Math.hypot(...f.vel) < 0.045 && f.heat < 0.92)
      ) {
        deposit(f.p, f.n, f.amount, f.heat, f.vel, f.iron);
        flows.splice(i, 1);
        continue;
      }
      const next = add(f.p, f.vel, dt);
      const probe = trace(add(next, f.n, 0.055), add(next, f.n, -0.09));
      if (!probe || dot(probe.n, f.n) < 0.6) {
        const radius = .14 * Math.cbrt(f.amount);
        const out = unit([f.vel[0], 0, f.vel[2]]);
        const anchor = add(next, f.n, Math.max(.018, radius));
        f.pendant = {anchor, out, tip:anchor, radius, age:0,
          life:.22 + 1.5 * radius, length:radius * (2.8 + f.heat)};
        continue;
      }
      f.dist += Math.hypot(...sub(probe.point, f.p));
      f.p = probe.point;
      f.iron = !!probe.iron;
      f.n = probe.n;
      if (f.dist > (f.iron?.055:.13+.22*Math.cbrt(f.amount))) {
        const laid = f.amount * (f.iron?.16:.23);
        const segment = sub(f.p, f.lastMark),
          center = add(f.lastMark, segment, 0.5);
        deposit(
          center,
          f.n,
          laid,
          f.heat,
          segment, f.iron,
          Math.hypot(...segment) * 0.52,
        );
        stats.runoutSegments++;
        f.lastMark = f.p;
        f.amount -= laid;
        f.dist = 0;
      }
    }
    for (const p of patches) {
      p.age+=dt;
      // The iron draws heat from the exposed skin. A thick bead feeds it from the core
      // for longer than the thin film left by a draining rivulet.
      {
        const depth = Math.sqrt(p.amount);
        const loss = p.iron ? 1.65+.13/Math.max(.025,depth) : .70+.105/Math.max(.03,depth);
        const target = p.heat * 1.25 / (1.25 + loss);
        p.skin += (target - p.skin) * (1 - Math.exp(-(1.25 + loss) * dt));
      }
      p.heat = Math.max(
        0,
        p.heat - dt * (0.09 + 0.023 / Math.sqrt(Math.max(0.003, p.amount))),
      );
      p.skin = Math.min(p.skin, p.heat);
    }
    lights.fill(0);
    for(let slot=0;slot<4;slot++){
      let best=null, score=.009;
      for(const p of patches){
        const visibleHeat=p.iron?mix(p.skin,p.heat,.19):p.heat;
        const power=visibleHeat*Math.sqrt(p.amount);
        if(power<=score)continue;
        let distinct=true;
        for(let j=0;j<slot*4;j+=4){
          const dx=p.point[0]-lights[j],dy=p.point[1]-lights[j+1],dz=p.point[2]-lights[j+2];
          if(dx*dx+dy*dy+dz*dz<.24*.24)distinct=false;
        }
        if(distinct){best=p;score=power;}
      }
      if(!best)break;
      for(let k=0;k<3;k++)lights[slot*4+k]=best.point[k]+best.n[k]*.018;
      lights[slot*4+3]=Math.min(1.25,score*6.8);
    }
  }
  function pack(level) {
    frameCount = 0;
    tip.fill(0);
    function write(a, b, c, width, thickness, heat, kind, seed, normal) {
      const o = frameCount++ * CONTACT_STRIDE;
      data.set(
        [
          ...a,
          width,
          ...b,
          thickness,
          ...c,
          heat,
          kind,
          seed,
          normal[0],
          normal[2],
        ],
        o,
      );
    }
    // Put the active sheets first. The GPU extends each with two solved
    // filaments in the same instanced draw without duplicating this data.
    for(const t of tongues){
      if(!t.lobes)continue;
      for (const [wing,lobe] of t.lobes.entries()) {
        const age = t.age - lobe.delay;
        if (age <= 0 || age >= lobe.life) continue;
        const phase = age / lobe.life;
        const a = parcel(lobe, age, 0).p, half = parcel(lobe, age, .5).p;
        const c = parcel(lobe, age, 1).p;
        // Fit the quadratic through the actual middle parcel, keeping the head
        // coincident with the simulated drops at release.
        const b = half.map((n, k) => 2 * n - .5 * (a[k] + c[k]));
        const width = lobe.width * Math.min(1, age * 10);
        // Exact 24-bit integer in a float. Five bits index the 27 chains.
        // Shape seeds can coincide across bursts, so never use them as IDs.
        const id=t.generation*32+t.slot*3+wing;
        write(a, b, c, width, width * .31, 1.12, 0, lobe.seed, [phase, 0, id]);
        if (tip[3] === 0) tip.set([...half, 1 - phase * phase]);
      }
    }
    sheetCount=frameCount;
    for (const t of tongues) {
      if (!t.lobes) continue;
      const foot = clamp(1-t.age/1.82,0,1)*Math.min(1,t.age*7);
      if (foot > 0) {
        const root = t.lobes[0].origin;
        const lateral=(1-foot)*1.8;
        const moving=[root[0]-t.dir[1]*lateral,level+.78*(root[1]-level)*foot,root[2]+t.dir[0]*lateral];
        write(moving, [t.dir[0], t.dir[1], t.width * 2.35], moving, t.width * foot,
          .64 * foot, .87, 3, t.seed, [0, 1, 0]);
      }
      if(t.shelf){
        const path=t.shelf.points, last=path.length-1;
        const front=Math.min(1,t.age/.94)*last;
        const retreat=clamp((t.age-1.38)/1.27,0,1);
        const length=Math.min(front,last*(1-retreat));
        const widthAt=u=>t.width*(.39+.29*Math.sin(Math.PI*u)+.12*Math.sin(7*u+t.seed))*
          (1-.68*u)*(1-.70*retreat);
        const knot=(k)=>{
          const p=path[k].slice();
          if(k===last)p[1]-=.46*clamp((t.age-.78)/.35,0,1);
          return p;
        };
        for(let j=0;j<Math.ceil(length);j++){
          const a=knot(j),end=knot(j+1),f=Math.min(1,length-j),c=add(a,sub(end,a),f);
          const b=add(a,sub(c,a),.5);
          b[1]+=(j===last-1?.20:.07)*f;
          write(a,b,c,widthAt(j/last),widthAt((j+f)/last),1.08-.26*retreat,6,t.seed,
            [j/last,0,(j+f)/last]);
        }
      }
    }
    for (const d of drops) {
      if(!tip[3] || (d.amount>.018 && d.p[1]>level+2))tip.set([...d.p,Math.min(1,d.heat*Math.cbrt(d.amount)*2.5)]);
      const axis = unit(d.vel),
        radius = Math.cbrt(d.amount) * 0.137,
        stretch = radius * (1 + Math.min(1.8, Math.hypot(...d.vel) * 0.12));
      write(
        add(d.p, axis, -stretch),
        d.p,
        add(d.p, axis, stretch),
        radius,
        radius,
        d.heat,
        1,
        d.seed,
        [0, 1, 0],
      );
    }
    for (const flow of flows) {
      const neck = flow.pendant;
      if(!neck && !flow.iron){
        const half= Math.max(.025,Math.cbrt(flow.amount)*.44);
        const dir=unit(Math.hypot(...flow.vel)>.015?flow.vel:cross(flow.n,[0,0,1]));
        const center=add(flow.p,flow.n,half*.17);
        const start=add(flow.lastMark,flow.n,half*.16);
        const end=add(center,dir,half*.76);
        write(add(start,dir,-half*.30),[flow.heat,center[1],center[2]],end,
          half*.58,half*.16,flow.heat,2.1,flow.width*31,flow.n);
      }
      if (!neck || neck.age === 0) continue;
      const mid = add(neck.anchor, neck.out, neck.radius);
      write(neck.anchor, mid, neck.tip, neck.radius, neck.radius,
        flow.heat, 5, flow.amount * 30, [neck.age / neck.life, 0, 0]);
    }
    for (const p of patches) {
      let dir = add(p.heading, p.n, -dot(p.n, p.heading));
      if (Math.hypot(...dir) < 0.08) dir = cross(p.n, [0, 0, 1]);
      dir = unit(dir);
      const spread=1-Math.exp(-p.age*8);
      const wide=Math.sqrt(p.amount)*(p.iron?.39:.55+.36*spread)+.009;
      const h=wide*(p.iron?.23:.09+.19*(1-spread));
      const mid = add(p.point, p.n, h * 0.28);
      let halfLength = Math.max(wide * (p.iron?1.13:1.22), p.runLength + 0.012);
      // A bead stuck to the upright side of the iron can trail below
      // the rim but its upstream end cannot grow into open air.
      if(p.iron && Math.abs(dir[1])>.15 && p.point[1]<7.122){
        const room=Math.max(0,7.122-mid[1])/Math.abs(dir[1]);
        if(room<halfLength){
          const excess=.5*(halfLength-room);
          for(let k=0;k<3;k++)mid[k]-=Math.sign(dir[1])*dir[k]*excess;
          halfLength-=excess;
        }
      }
      write(
        add(mid, dir, -halfLength),
        [p.skin, mid[1], mid[2]],
        add(mid, dir, halfLength),
        wide,
        h,
        p.heat,
        p.iron ? 4 : (p.n[1]<0?2.25:p.runLength>0?2.1:2),
        p.seed,
        p.n,
      );
    }
    return frameCount;
  }
  // Check a glove against the swept paths from this fixed step and the hot deposited skin.
  function probeHeat(point,probeRadius=.065) {
    let radiance=0,touch=false;
    function source(x,y,z,heat,radius) {
      if(heat<.28)return;
      const dx=x-point[0],dy=y-point[1],dz=z-point[2];
      const d2=dx*dx+dy*dy+dz*dz;
      radiance=Math.max(radiance,heat/(1.+8.*d2));
      if(heat>.66 && d2<(radius+probeRadius)**2)touch=true;
    }
    for(const s of hotSegments){
      const vx=s.b[0]-s.a[0],vy=s.b[1]-s.a[1],vz=s.b[2]-s.a[2];
      const t=clamp(((point[0]-s.a[0])*vx+(point[1]-s.a[1])*vy+(point[2]-s.a[2])*vz)/(vx*vx+vy*vy+vz*vz+1e-10),0,1);
      source(s.a[0]+t*vx,s.a[1]+t*vy,s.a[2]+t*vz,s.heat,s.radius);
    }
    for(const p of patches)source(...p.point,p.heat,Math.sqrt(p.amount)*.39);
    return {radiance,touch};
  }
  return {
    reset,
    schedule, book, cancel:slot=>flights.delete(slot), arrive, takeStamps,
    burst,
    step,
    pack,
    get sheetCount(){return sheetCount;},
    probeHeat,
    data,
    lights,
    focus,
    tip,
    getStats: () => ({
      ...stats,
      tongues: tongues.length,
      drops: drops.length,
      flows: flows.length,
      patches: patches.length,
      anvilDeposits: patches.filter(p => p.iron).length,
      hot: Array.from(focus),
      emitters: Array.from(lights).filter((v,i)=>i%4===3 && v>0).length,
      solid: patches.filter((p) => p.heat < 0.25).length,
    }),
  };
}
