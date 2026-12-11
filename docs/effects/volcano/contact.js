import { BREAKERS, lipRoot, surgeHeight } from "./surge.js?v=7";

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
export const CONTACT_CAPACITY = MAX_PATCHES + MAX_TONGUES + MAX_DROPS + 3;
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

function tongueShape(t, age, surfaceLevel) {
  const grow = clamp(age / 0.85, 0, 1),
    reach = grow * grow * (3 - 2 * grow);
  const retreat = clamp((age - 0.98) / 0.7, 0, 1);
  const root = lipRoot(t.angle, t.level, age + t.delay, t.power, surfaceLevel);
  const end = root.map((v, i) =>
    mix(v, t.target[i], reach * (1 - retreat * retreat)),
  );
  end[0] += Math.max(0, age - 0.75) * 0.26;
  end[2] += Math.max(0, age - 0.75) * 0.16;
  end[1] += Math.sin(grow * Math.PI) * 1.25 - Math.max(0, age - 0.82) * 1.65;
  const mid = root.map((v, i) => mix(v, end[i], 0.57));
  mid[1] +=
    reach * (1 - retreat) * (t.arch + 0.22 * Math.sin(age * 5 + t.seed));
  mid[0] += Math.sin(t.seed * 2.7) * reach * (1 - retreat) * 0.85;
  return { a: root, b: mid, c: end };
}

export function createContactSystem(trace) {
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
  function burst(level, power, eruption = false) {
    const k = serial++;
    const sites = [
      [0.66, 0.12],
      [0.346, -0.07],
      [3.5, -2.5],
      [-3.4, -3.15],
    ];
    const [x, z] = sites[k % sites.length];
    const y = Math.max(level, trace([x, 12, z], [x, -8, z])?.point[1] ?? 6.2);
    const targets = [
      [x, y + 0.73, z],
      [-4.8, 6.6, -3.7],
      [13.5, level + 3.2, 8.3],
    ];
    const count = eruption ? 3 : 2;
    for (let i = 0; i < count; i++) {
      if (tongues.length >= MAX_TONGUES) tongues.shift();
      const delay = i * 0.12;
      const target = targets[i];
      tongues.push({
        age: -delay,
        delay, level, power,
        angle: BREAKERS[i][0],
        target,
        arch: (4.0 + 1.6 * i) * power,
        width: (i === 0 ? 0.93 : 1.55) * Math.sqrt(power),
        seed: k * 1.71 + i + 0.23,
        released: 0,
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
  function step(dt, level, onLakeImpact, onStoneImpact, wave) {
    hotSegments.length=0;
    for (let i = tongues.length - 1; i >= 0; i--) {
      const t = tongues[i];
      t.age += dt;
      while (t.released < 3 && t.age >= 0.79 + 0.085 * t.released) {
        const at = 0.79 + 0.085 * t.released;
        const tip = tongueShape(t, at, level).c;
        const vel = sub(tip, tongueShape(t, at - 0.004, level).c).map(
          (v) => v / 0.004,
        );
        release(
          tip,
          vel,
          0.032 / (1 + t.released * 0.52),
          1.22,
          t.seed + t.released,
        );
        stats.released++;
        t.released++;
      }
      if (t.age > 1.68) tongues.splice(i, 1);
    }
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i],
        next = add(d.p, d.vel, dt);
      next[1] -= 0.5 * GRAVITY * dt * dt;
      d.vel[1] -= GRAVITY * dt;
      // Compare the two contacts along the same swept segment. A submerged
      // triangle cannot catch the drop before it reaches the lake surface.
      const above=d.p[1]-surgeHeight(d.p[0],d.p[2],level,wave);
      const after=next[1]-surgeHeight(next[0],next[2],level,wave);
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
        if (flows.length < 24)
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
        release(add(next, f.n, 0.018), f.vel, f.amount, f.heat, i + 0.37);
        stats.edgeDrops++;
        flows.splice(i, 1);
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
  function pack(wave, level) {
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
    if (wave[3] > 0.025) {
      for (const [angle, span] of BREAKERS) {
        write(
          [angle, wave[0], level],
          [span, wave[3], wave[0] * 0.15],
          [0, 0, 0],
          0.9,
          0.35,
          1.05,
          3,
          angle,
          [0, 1, 0],
        );
      }
    }
    for (const t of tongues) {
      if (t.age < 0) continue;
      const s = tongueShape(t, t.age, level);
      const env = Math.max(0.025, Math.min(1, t.age * 6, (1.68 - t.age) * 2.1));
      if (tip[3] === 0) tip.set([...s.c, env]);
      write(
        s.a,
        s.b,
        s.c,
        t.width * env,
        (0.19 + 0.23 * env) * env,
        1.1,
        0,
        t.seed,
        [0, 1, 0],
      );
    }
    for (const d of drops) {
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
