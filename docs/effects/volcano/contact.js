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
      if (x1 < -12 || x0 > 12 || z1 < -12 || z0 > 12) continue;
      const e = sub(b, a),
        f = sub(c, a),
        normal = unit(cross(e, f));
      const tri = { a, e, f, normal, iron: anvil && verts[indices[i] * 9 + 8] !== 2 };
      for (let x = x0; x <= x1; x++)
        for (let z = z0; z <= z1; z++) {
          const id = key(x, z);
          if (!bins.has(id)) bins.set(id, []);
          bins.get(id).push(tri);
        }
    }
  }
  return function trace(from, to) {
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
  };
}

const MAX_PATCHES = 96;
const MAX_TONGUES = 9;
const MAX_DROPS = 32;
const MAX_FLOWS = 24;
export const CONTACT_CAPACITY = MAX_PATCHES + 4 * MAX_TONGUES + MAX_DROPS + MAX_FLOWS;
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
    const delay = wing ? .10 + .09 * Math.sin(seed) : 0;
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

export function createContactSystem(trace, lake) {
  const tongues = [],
    drops = [],
    patches = [],
    flows = [];
  const data = new Float32Array(CONTACT_CAPACITY * CONTACT_STRIDE);
  let frameCount = 0,
    serial = 0,
    stats,
    lights = new Float32Array(16);
  const focus = lights.subarray(0,4);
  const tip = new Float32Array(4);
  const hotSegments=[];
  function reset() {
    tongues.length = drops.length = patches.length = flows.length = 0;
    stats = {
      released: 0,
      impacts: 0,
      edgeDrops: 0,
      impactSpray: 0,
      merged: 0,
      lakeReturns: 0,
      runoutSegments: 0,
    };
    serial = 0;
    frameCount = 0;
    lights.fill(0);
    hotSegments.length=0;
    tip.fill(0);
  }
  reset();
  function burst(level, power, eruption = false, enqueue) {
    const k = serial++;
    const sites = [
      [0.66, 0.12],
      [0.346, -0.07],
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
      const inlet=2.2+i*.55;
      enqueue?.([root[0]+dir[0]*inlet,root[1]+dir[1]*inlet,
        power*(2.45-.30*i),2.35+.32*i,1]);
      const target = i===0 ? [x,y,z] : i===1
        ? [root[0]-.9*dir[0],level+2.35*power,root[1]-1.7*dir[1]]
        : [13.5,level+3.2,8.3];
      tongues.push({
        age:0,waiting:!!lake,wait:0,root,dir,
        target,seed,power,
        width:(1.38+.25*i)*Math.sqrt(power), lobes:null, released:0,
        remaining:(.078+.026*Math.cos(seed))*power
      });
    }
  }
  function deposit(point, normal, amount, heat, heading, iron, runLength = 0) {
    let patch = patches.find(
      (p) =>
        p.iron === iron && Math.hypot(...sub(point, p.point)) < (iron ? .036 : .064) && dot(normal, p.n) > 0.84,
    );
    if (patch) {
      if (iron) {
        const incoming = amount / (patch.amount + amount);
        patch.skin = mix(patch.skin, heat, incoming);
        patch.heat = mix(patch.heat, heat, incoming);
      } else {
        patch.heat = Math.min(1.35, Math.max(patch.heat, heat) + 0.085);
      }
      patch.amount = Math.min(0.18, patch.amount + amount);
      patch.runLength = Math.max(patch.runLength, runLength);
      stats.merged++;
    } else {
      if (patches.length >= MAX_PATCHES) {
        let cold = 0;
        for (let i = 1; i < patches.length; i++)
          if (patches[i].heat < patches[cold].heat) cold = i;
        patches.splice(cold, 1);
      }
      patch = {
        point: point.slice(),
        n: normal.slice(),
        amount,
        heat,
        iron, skin: heat, runLength,
        heading: unit(heading),
        seed: serial + point[0] * 2.1,
      };
      patches.push(patch);
    }
    return patch;
  }
  function release(p, vel, amount, heat, seed, secondary=false) {
    if (drops.length < MAX_DROPS)
      drops.push({ p: p.slice(), vel, amount, heat, seed, secondary });
  }
  function step(dt, level, onLakeImpact, onStoneImpact, onBreak, onRimShed) {
    const surface=(x,z)=>level+(lake?.sample(x,z) || 0);
    hotSegments.length=0;
    const airborneAtStart = drops.length;
    for (let i = tongues.length - 1; i >= 0; i--) {
      const t = tongues[i];
      const head=lake?.sample(...t.root) || 0;
      const discharge=lake?.incoming(...t.root) || 0;
      if(t.waiting){
        t.wait+=dt;
        if(t.wait>1.3){tongues.splice(i,1);continue;}
        if(head<.18 || discharge<.16)continue;
        t.waiting=false;
        onBreak?.(t.root,t.dir,Math.min(1.4,.48+.19*discharge));
        t.width*=clamp(.65+.11*discharge+.22*head,.68,1.4);
      }
      if (!t.lobes) t.lobes = launchSheets(t, level + Math.max(0, head));
      t.age += dt;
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
      if (t.lobes.every(lobe => t.age >= lobe.delay + lobe.life)) tongues.splice(i, 1);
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
        deposit(hit.point, hit.n, d.amount * 0.45, d.heat, velocity, !!hit.iron);
        if (flows.length < MAX_FLOWS)
          flows.push({
            p: hit.point,
            n: hit.n,
            vel: velocity,
            iron: !!hit.iron,
            heat: d.heat,
            amount: d.amount * 0.55,
            dist: 0,
            lastMark: hit.point,
          });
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
      f.heat -= dt * 0.42;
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
      f.vel = add(
        f.vel.map((v) => v * Math.exp(-dt * (f.heat > 0.72 ? 1.1 : 4.7))),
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
      if (f.dist > 0.055) {
        const laid = f.amount * 0.16;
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
      // The iron draws heat from the exposed skin. A thick bead feeds it from the core
      // for longer than the thin film left by a draining rivulet.
      if (p.iron) {
        const depth = Math.sqrt(p.amount);
        const loss = 1.65 + .13 / Math.max(.025,depth);
        const target = p.heat * 1.25 / (1.25 + loss);
        p.skin += (target - p.skin) * (1 - Math.exp(-(1.25 + loss) * dt));
      }
      p.heat = Math.max(
        0,
        p.heat - dt * (0.09 + 0.023 / Math.sqrt(Math.max(0.003, p.amount))),
      );
      if (p.iron) p.skin = Math.min(p.skin, p.heat);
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
    for (const t of tongues) {
      if (!t.lobes) continue;
      const foot = clamp(1 - t.age / .80, 0, 1) * Math.min(1, t.age * 14);
      if (foot > 0) {
        const root = t.lobes[0].origin;
        write(root, [t.dir[0], t.dir[1], t.width * 2.35], root, t.width * foot,
          .64 * foot, .87, 3, t.seed, [0, 1, 0]);
      }
      for (const lobe of t.lobes) {
        const age = t.age - lobe.delay;
        if (age <= 0 || age >= lobe.life) continue;
        const phase = age / lobe.life;
        const a = parcel(lobe, age, 0).p, half = parcel(lobe, age, .5).p;
        const c = parcel(lobe, age, 1).p;
        // Fit the quadratic through the actual middle parcel, keeping the head
        // coincident with the simulated drops at release.
        const b = half.map((n, k) => 2 * n - .5 * (a[k] + c[k]));
        const width = lobe.width * Math.min(1, age * 10);
        write(a, b, c, width, width * .31, 1.12, 0, lobe.seed, [phase, 0, 0]);
        if (tip[3] === 0) tip.set([...half, 1 - phase * phase]);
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
      if (!neck || neck.age === 0) continue;
      const mid = add(neck.anchor, neck.out, neck.radius);
      write(neck.anchor, mid, neck.tip, neck.radius, neck.radius,
        flow.heat, 5, flow.amount * 30, [neck.age / neck.life, 0, 0]);
    }
    for (const p of patches) {
      let dir = add(p.heading, p.n, -dot(p.n, p.heading));
      if (Math.hypot(...dir) < 0.08) dir = cross(p.n, [0, 0, 1]);
      dir = unit(dir);
      const wide = Math.sqrt(p.amount) * 0.39 + 0.009,
        h = wide * 0.23;
      const mid = add(p.point, p.n, h * 0.28);
      const halfLength = Math.max(wide * 2.7, p.runLength + 0.012);
      write(
        add(mid, dir, -halfLength),
        p.iron ? [p.skin, mid[1], mid[2]] : mid,
        add(mid, dir, halfLength),
        wide,
        h,
        p.heat,
        p.iron ? 4 : 2,
        p.seed,
        p.n,
      );
    }
    return frameCount;
  }
  // Check a glove against the swept paths from this fixed step and the hot deposited skin.
  function probeHeat(point) {
    let radiance=0,touch=false;
    function source(x,y,z,heat,radius) {
      if(heat<.28)return;
      const dx=x-point[0],dy=y-point[1],dz=z-point[2];
      const d2=dx*dx+dy*dy+dz*dz;
      radiance=Math.max(radiance,heat/(1.+8.*d2));
      if(heat>.66 && d2<(radius+.065)**2)touch=true;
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
    burst,
    step,
    pack,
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
