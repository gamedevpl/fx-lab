// The gas: one megaton of hot air, solved on a grid that grows with the cloud.
// Lengths are metres, speeds metres per second, times seconds after the flash.
// Half the size, so distant smoke reads neighbouring texels and not scattered ones.
export const halveCode = /* wgsl */`
@group(0) @binding(0) var from_: texture_3d<f32>;
@group(0) @binding(1) var out: texture_storage_3d<rgba8unorm, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  var sum = vec4f(0.);
  for (var k = 0u; k < 8u; k++) { sum += textureLoad(from_, 2u*id+vec3u(k & 1u, (k >> 1u) & 1u, k >> 2u), 0); }
  textureStore(out, id, sum/8.);
}`;
export const noiseCode = /* wgsl */`
@group(0) @binding(0) var out: texture_storage_3d<rgba8unorm, write>;
fn hash3(c: vec3i, period: i32) -> vec3f {
  let q = vec3u(((c % period) + period) % period);
  var n = (q.x*1597334677u) ^ (q.y*3812015801u) ^ (q.z*2798796415u);
  n = (n ^ (n >> 15u))*2246822519u; n ^= n >> 13u;
  var v = vec3u(n, n*3266489917u, n*668265263u);
  v ^= v >> vec3u(16u);
  return vec3f(v & vec3u(0xffffffu))/16777215.;
}
fn gradient(p: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(p)); let f = fract(p); let u = f*f*f*(f*(f*6.-15.)+10.);
  var v: array<f32, 8>;
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1u) & 1, k >> 2u);
    v[k] = dot(normalize(hash3(i+o, period)*2.-1.+1e-4), f-vec3f(o));
  }
  return mix(mix(mix(v[0],v[1],u.x), mix(v[2],v[3],u.x), u.y), mix(mix(v[4],v[5],u.x), mix(v[6],v[7],u.x), u.y), u.z);
}
fn cells(p: vec3f, period: i32) -> f32 {
  let i = vec3i(floor(p)); var best = 9.;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec3i(x,y,z); let d = vec3f(o)+hash3(i+o+91, period)-fract(p);
    best = min(best, dot(d,d));
  } } }
  return 1.-min(1., sqrt(best));
}
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec3f(id)+.5)/vec3f(textureDimensions(out));
  var g = 0.; var a = .5; var f = 6;
  for (var o = 0; o < 4; o++) { g += a*gradient(p*f32(f), f); a *= .5; f *= 2; }
  let b1 = .62*cells(p*6.,6)+.26*cells(p*12.,12)+.12*cells(p*24.,24);
  let b2 = .62*cells(p*14.,14)+.38*cells(p*28.,28);
  textureStore(out, id, vec4f(gradient(p*8.,8)*.9+.5, b1, b2, g*1.1+.5));
}`;

const sim = /* wgsl */`
struct Sim {
  start: vec4f,   // corner of the grid before the step, cell size
  to: vec4f,     // the same after it
  time: vec4f,   // step, clock, ball radius, seed
  cells: vec4f,
  push: vec4f,   // buoyancy, kick, ring, roughness
  small: vec4f,  // starting eddies, unresolved eddies, cooling, dust
  again: vec4f,  // restart the first and second set of billows, lean
};
@group(0) @binding(0) var<uniform> s: Sim;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var rep: sampler;
@group(0) @binding(3) var noise: texture_3d<f32>;
const zero = vec3f(18., 5., -780.);
fn noiseAt(p: vec3f) -> vec4f { return textureSampleLevel(noise, rep, p, 0.); }
fn before(p: vec3f) -> vec3f { return (p-s.start.xyz)/(s.start.w*s.cells.xyz); }
fn after(p: vec3f) -> vec3f { return (p-s.to.xyz)/(s.to.w*s.cells.xyz); }
fn world(id: vec3u) -> vec3f { return s.to.xyz+(vec3f(id)+.5)*s.to.w; }
fn three(q: vec3f) -> vec3f { return vec3f(noiseAt(q).r, noiseAt(q+.37).r, noiseAt(q+.71).r)-.5; }
`;

const travel = /* wgsl */`
@group(0) @binding(4) var vel: texture_3d<f32>;
fn flow(p: vec3f) -> vec3f { return textureSampleLevel(vel, lin, before(p), 0.).xyz; }
fn back(p: vec3f, dt: f32) -> vec3f {
  return p-dt*flow(p-.5*dt*flow(p));
}
`;

// Half the ball stands above the ground. Its skin is ragged at every size.
export const igniteCode = sim + /* wgsl */`
@group(0) @binding(4) var outVel: texture_storage_3d<rgba16float, write>;
@group(0) @binding(5) var outGas: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = world(id); let R = s.time.z; let seed = s.time.w; let dx = s.to.w;
  let rel = p-vec3f(zero.x, 5.+.10*R, zero.z); let r = length(rel); let way = rel/max(1., r);
  let n = noiseAt(way*.33+.5+seed); let m = noiseAt(way*.11+seed*.7);
  let d1 = noiseAt(p/2100.+seed); let d2 = noiseAt(p/1000.+seed*.3);
  var skin = R*(1.+s.push.w*(.10*(m.a-.5)+.16*(n.g-.55))+.05*(n.b-.5));
  skin += 3.*(26.*(d1.g-.5)+17.*(d1.b-.5)+9.*(d2.b-.5))*smoothstep(0.,200.,p.y)*smoothstep(0.,900.,R);
  let body = 1.-smoothstep(-dx*1.1, dx*1.1, r-skin);
  let inside = noiseAt(p/2600.+seed);
  // Earth sits low in the middle of a contact burst.
  let dirt = body*(1.-smoothstep(.15,.75,length(vec2f(length(rel.xz),max(0.,p.y)*1.1))/R));
  let heat = body*(.86+.34*(inside.a-.5))*(1.-.18*dirt);
  let light = body*(1.+.48*(m.r-.5)+.22*dot(way.xz, s.again.zw));
  textureStore(outGas, id, vec4f(light, heat, body, dirt*.8));
  var swirl = vec3f(noiseAt(p/1700.).a, noiseAt(p/1700.+.37).a, noiseAt(p/1700.+.71).a)-.5;
  var wide = 300.; var part = s.small.x;
  for (var k = 0; k < 3; k++) { swirl += part*three(p/(wide*4.)+f32(k)*.193); wide *= .5; part *= .79; }
  // The shock that bounced off the ground has already pushed the ball upward.
  let up = s.push.y*body*smoothstep(0.,.5*R,p.y)*(1.+s.push.z*(.8-1.7*pow(length(rel.xz)/R,2.)));
  textureStore(outVel, id, vec4f(swirl*50.*body+vec3f(0.,up,0.), 0.));
}`;

export const carryCode = sim + travel + /* wgsl */`
@group(0) @binding(5) var gas: texture_3d<f32>;
@group(0) @binding(6) var outVel: texture_storage_3d<rgba16float, write>;
@group(0) @binding(7) var outGas: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let at = before(back(world(id), s.time.x));
  textureStore(outVel, id, vec4f(textureSampleLevel(vel, lin, at, 0.).xyz, 0.));
  textureStore(outGas, id, textureSampleLevel(gas, lin, at, 0.));
}`;

// Takes back what the first pass blurred, then lifts, stirs and cools the gas.
export const sharpenCode = sim + travel + /* wgsl */`
@group(0) @binding(5) var gas: texture_3d<f32>;
@group(0) @binding(6) var hatVel: texture_3d<f32>;
@group(0) @binding(7) var hatGas: texture_3d<f32>;
@group(0) @binding(8) var outVel: texture_storage_3d<rgba16float, write>;
@group(0) @binding(9) var outGas: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = world(id); let dt = s.time.x; let dx = s.to.w; let tau = s.time.y;
  let b = back(p, dt); let there = after(back(p, -dt)); let here = before(p);
  var v = textureLoad(hatVel, id, 0).xyz+.5*(textureSampleLevel(vel, lin, here, 0.).xyz-textureSampleLevel(hatVel, lin, there, 0.).xyz);
  var g = textureLoad(hatGas, id, 0)+.5*(textureSampleLevel(gas, lin, here, 0.)-textureSampleLevel(hatGas, lin, there, 0.));
  let size = vec3i(s.cells.xyz); let c = vec3i(floor(before(b)*s.cells.xyz-.5));
  var lo = vec4f(1e9); var hi = vec4f(-1e9); var vlo = vec3f(1e9); var vhi = vec3f(-1e9);
  for (var k = 0; k < 8; k++) {
    let q = clamp(c+vec3i(k & 1, (k >> 1u) & 1, k >> 2u), vec3i(0), size-1);
    let a = textureLoad(gas, q, 0); lo = min(lo, a); hi = max(hi, a);
    let w = textureLoad(vel, q, 0).xyz; vlo = min(vlo, w); vhi = max(vhi, w);
  }
  v = clamp(v, vlo, vhi); g = clamp(g, lo, hi);
  let speed = length(v); let edge = hi-lo;

  // Thin hot gas has little mass of its own, so it answers fast.
  let lift = g.x-.10*g.w;
  v.y += dt*s.push.x*lift*(1.+1.2*saturate(lift));
  // Let the shoulders turn outwards as the crown cools. The narrow
  // ascending core continues to feed it. Project the velocity as usual.
  let shoulder = smoothstep(10.,26.,tau)*smoothstep(1650.,3500.,p.y)
               *saturate(g.z*1.8)*(1.-smoothstep(39.,53.,tau));
  let spread = p.xz-zero.xz;
  let flare = shoulder*dt*12.2*spread/max(550.,length(spread));
  v += vec3f(flare.x,-.012*shoulder*dt*max(0.,v.y),flare.y);
  // The real flow breaks into eddies far smaller than a cell. Their push on the
  // smallest eddies the grid can hold is put in by hand, strongest at the skin.
  if (g.z+g.w > .01) {
    let force = (.25+1.6*saturate(edge.x*1.4))*smoothstep(8.,110.,speed)*mix(1.,.35,smoothstep(5.,18.,tau));
    let w = p+vec3f(23.,-70.,17.)*tau; let wide = max(200., dx*6.5);
    v += dt*s.small.y*25.*force*(three(w/(wide*8.))+.8*three(w/(wide*4.2)+.317));
  }
  // The skin loses its heat to the sky first. The inside stays covered.
  g.y /= 1.+dt*s.small.z*saturate(edge.z*1.6+.25*(1.-g.z))*g.y*g.y;
  // Wind along the ground picks up earth, more in some places than in others.
  if (p.y < 100.) {
    let soil = noiseAt(vec3f(p.x/2600.,tau*.011,p.z/2600.)+.21); let r = distance(p.xz, zero.xz);
    g.w += dt*s.small.w*mix(.12,2.1,smoothstep(.38,.74,soil.g*.6+soil.b*.4))*smoothstep(12.,70.,length(v.xz))
      *(1.-smoothstep(1800.,3000.,r))*(1.-saturate(g.w))*min(1.,100./dx);
  }
  let q = vec3f(id)+.5; let n = s.cells.xyz;
  let side = min(min(q.x,n.x-q.x), min(min(q.z,n.z-q.z), n.y-q.y));
  let open = smoothstep(0.,6.,side);
  textureStore(outVel, id, vec4f(v*mix(.95,1.,open), 0.));
  textureStore(outGas, id, max(g*mix(.85,1.,open), vec4f(0.)));
}`;

// Where the air came from, in metres. Clouds and fine billows ride on it.
export const originCode = sim + travel + /* wgsl */`
@group(0) @binding(5) var a0: texture_3d<f32>;
@group(0) @binding(6) var b0: texture_3d<f32>;
@group(0) @binding(7) var c0: texture_3d<f32>;
@group(0) @binding(8) var a1: texture_storage_3d<rgba16float, write>;
@group(0) @binding(9) var b1: texture_storage_3d<rgba16float, write>;
@group(0) @binding(10) var c1: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = s.to.xyz+(vec3f(id)*2.+1.)*s.to.w; let b = back(p, s.time.x); let q = before(b); let d = b-p;
  textureStore(a1, id, vec4f(textureSampleLevel(a0, lin, q, 0.).xyz+d, 0.));
  textureStore(b1, id, vec4f(select(textureSampleLevel(b0, lin, q, 0.).xyz+d, vec3f(0.), s.again.x > .5), 0.));
  textureStore(c1, id, vec4f(select(textureSampleLevel(c0, lin, q, 0.).xyz+d, vec3f(0.), s.again.y > .5), 0.));
}`;
export const clearCode = /* wgsl */`
@group(0) @binding(0) var a: texture_storage_3d<rgba16float, write>;
@group(0) @binding(1) var b: texture_storage_3d<rgba16float, write>;
@group(0) @binding(2) var c: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  textureStore(a, id, vec4f(0.)); textureStore(b, id, vec4f(0.)); textureStore(c, id, vec4f(0.));
}`;

// ---- Pressure: red and black sweeps on five nested grids -------------------
// Closed ground, open air on every other side.
const level = /* wgsl */`
struct Level { n: vec3i, colour: i32 };
@group(0) @binding(0) var<uniform> l: Level;
fn at(c: vec3i) -> i32 { return c.x+l.n.x*(c.y+l.n.y*c.z); }
`;
const around = /* wgsl */`
fn near(c: vec3i, self_: f32) -> f32 {
  if (c.y < 0) { return self_; }
  if (any(c < vec3i(0)) || any(c >= l.n)) { return -self_; }
  return p[at(c)];
}
fn sum6(c: vec3i, v: f32) -> f32 {
  return near(c+vec3i(1,0,0),v)+near(c-vec3i(1,0,0),v)+near(c+vec3i(0,1,0),v)+near(c-vec3i(0,1,0),v)+near(c+vec3i(0,0,1),v)+near(c-vec3i(0,0,1),v);
}
`;
export const divergenceCode = level + /* wgsl */`
@group(0) @binding(1) var vel: texture_3d<f32>;
@group(0) @binding(2) var<storage, read_write> rhs: array<f32>;
fn u(c: vec3i) -> vec3f { return textureLoad(vel, clamp(c, vec3i(0), l.n-1), 0).xyz; }
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); if (any(c >= l.n)) { return; }
  let v = u(c);
  let low = select(.5*(v.y+u(c-vec3i(0,1,0)).y), 0., c.y == 0);
  rhs[at(c)] = .5*(u(c+vec3i(1,0,0)).x-u(c-vec3i(1,0,0)).x+u(c+vec3i(0,0,1)).z-u(c-vec3i(0,0,1)).z+v.y+u(c+vec3i(0,1,0)).y)-low;
}`;
export const relaxCode = level + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> p: array<f32>;
@group(0) @binding(2) var<storage, read> rhs: array<f32>;
` + around + /* wgsl */`
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let half_ = vec3i(id); let c = vec3i(half_.x*2+((half_.y+half_.z+l.colour) & 1), half_.yz);
  if (any(c >= l.n)) { return; }
  let i = at(c); let v = p[i];
  p[i] = v+1.12*((sum6(c,v)-rhs[i])/6.-v);
}`;
export const restrictCode = level + /* wgsl */`
@group(0) @binding(1) var<storage, read> p: array<f32>;
@group(0) @binding(2) var<storage, read> rhs: array<f32>;
@group(0) @binding(3) var<storage, read_write> coarse: array<f32>;
@group(0) @binding(4) var<storage, read_write> guess: array<f32>;
` + around + /* wgsl */`
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let m = l.n/2; let c = vec3i(id); if (any(c >= m)) { return; }
  var sum = 0.;
  for (var k = 0; k < 8; k++) {
    let f = c*2+vec3i(k & 1, (k >> 1u) & 1, k >> 2u); let i = at(f); let v = p[i];
    sum += rhs[i]-(sum6(f,v)-6.*v);
  }
  let j = c.x+m.x*(c.y+m.y*c.z); coarse[j] = sum*.5; guess[j] = 0.;
}`;
export const prolongCode = level + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> p: array<f32>;
@group(0) @binding(2) var<storage, read> coarse: array<f32>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); if (any(c >= l.n)) { return; }
  let m = l.n/2; let base = c/2; let way = (c & vec3i(1))*2-1; var sum = 0.;
  for (var k = 0; k < 8; k++) {
    let o = vec3i(k & 1, (k >> 1u) & 1, k >> 2u); let q = clamp(base+o*way, vec3i(0), m-1);
    let w = mix(vec3f(.75), vec3f(.25), vec3f(o)); sum += w.x*w.y*w.z*coarse[q.x+m.x*(q.y+m.y*q.z)];
  }
  p[at(c)] += sum;
}`;
export const projectCode = level + /* wgsl */`
@group(0) @binding(1) var<storage, read> p: array<f32>;
@group(0) @binding(2) var vel: texture_3d<f32>;
@group(0) @binding(3) var out: texture_storage_3d<rgba16float, write>;
` + around + /* wgsl */`
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let c = vec3i(id); let v = p[at(c)];
  let g = .5*vec3f(near(c+vec3i(1,0,0),v)-near(c-vec3i(1,0,0),v), near(c+vec3i(0,1,0),v)-near(c-vec3i(0,1,0),v), near(c+vec3i(0,0,1),v)-near(c-vec3i(0,0,1),v));
  textureStore(out, id, vec4f(textureLoad(vel, id, 0).xyz-g, 0.));
}`;
