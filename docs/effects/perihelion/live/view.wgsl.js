// Light and picture. The gas grid holds the large shape, noise that travels
// with the gas adds what is finer than a cell.
const shared = /* wgsl */`
struct View {
  eye: vec4f,      // camera, clock
  right: vec4f,    // scaled by the half width of the picture, light under the deck
  up: vec4f,       // how surprised the lens is, 0 to 1
  way: vec4f,      // forward, hottest kelvin
  box: vec4f,      // corner of the gas grid, cell size
  cells: vec4f,    // grid size, how far the grid is ahead of the clock
  size: vec4f,     // marched picture, final picture
  state: vec4f,    // weights of both billow sets, evaporated radius, shock radius
  mode: vec4f,     // grey check, frame, restart, pixel angle
  jitter: vec4f,   // of this frame, exposure bias, seconds since the last frame
  eye0: vec4f,     // the previous camera, seconds of the clock since then
  right0: vec4f, up0: vec4f, way0: vec4f,
  crown: vec4f,    // centre and radius
  fine: vec4f,     // size of both billow sets, extinction of the smoke, steps
  oldBox: vec4f, timing: vec4f,
};
@group(0) @binding(0) var<uniform> v: View;
@group(0) @binding(1) var lin: sampler;
@group(0) @binding(2) var rep: sampler;
@group(0) @binding(3) var noise: texture_3d<f32>;
const zero = vec3f(18., 5., -780.);
const moonWay = vec3f(-.7285,.5875,-.3525);
const moonLight = vec3f(.150,.200,.310)*.095;
fn noiseAt(p: vec3f) -> vec4f { return textureSampleLevel(noise, rep, p, 0.); }
// Texels of the noise under one marched pixel, for a pattern that repeats every metre.
var<private> blur: f32 = 0.;
fn noiseOf(p: vec3f, period: f32) -> vec4f { return textureSampleLevel(noise, rep, p/period, log2(max(1., blur/period))); }
fn inBox(p: vec3f) -> vec3f { return (p-v.box.xyz)/(v.box.w*v.cells.xyz); }
// Project the rising head into the shear over the pass. Use the same
// mapping for the light probes, emptiness grid and motion history.
fn spreadOf(clock: f32, y: f32, centre: f32) -> f32 {
  let cap = smoothstep(.68, 1.04, y/max(1100.,centre));
  return 1.+smoothstep(8.,48.,clock)*(.29+.88*cap);
}
fn parcel(p: vec3f) -> vec3f {
  let d = (p.xz-zero.xz)/spreadOf(v.eye.w,p.y,v.crown.y);
  return vec3f(d.x,p.y,d.y)+vec3f(zero.x,0.,zero.z);
}
// Condensation becomes visible in dilute pockets as the head cools.
// Keep extinction in the lighting volume and primary rays in step.
fn opacityOf(density: f32) -> f32 {
  let cool = smoothstep(13.,35.,v.eye.w);
  return smoothstep(.10-.062*cool,.46-.19*cool,density);
}
fn holds(q: vec3f) -> bool { return all(q > vec3f(0.)) && all(q < vec3f(1.)); }
// 0 the scene, 1 grey smoke, 2 steps per ray, 3 and up: grey left of a line.
// Grey is stored faint, so it never sways the lens beside it.
const greyRange = 512.;
fn greyAt(x: f32) -> bool { return v.mode.x > .5 && (v.mode.x < 2.5 || x < v.mode.x-3.); }
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(.2126,.7152,.0722)); }
fn planck(kelvin: f32) -> vec3f {
  if (kelvin < 700.) { return vec3f(0.); }
  let um = vec3f(.612,.549,.465); let top = vec3f(1.,1.,1.);
  var b = 1./(pow(um,vec3f(5.))*(exp(14.388/(um*kelvin*.001))-1.));
  b /= 1./(pow(um,vec3f(5.))*(exp(14.388/(um*6.2))-1.));
  // Film holds a shorter range than the eye. The hue stays that of the heat.
  let y = luma(b); return b/max(y,1e-9)*70.*pow(y,.70);
}
fn night(rd: vec3f) -> vec3f {
  let up = max(0., rd.y);
  let sky = mix(vec3f(.026,.046,.086),vec3f(.0032,.0070,.021),smoothstep(0.,.42,up))+vec3f(.070,.036,.026)*exp(-up*15.);
  return .14*select(sky, vec3f(.006,.009,.015), rd.y < 0.);
}
// The flash fills the air between snow and overcast, long before the ball is
// larger than a cell of the grid. This is that light, by distance from the ball.
fn flashAt(r: f32) -> vec3f {
  if (v.right.w < .001) { return vec3f(0.); }
  return v.right.w*mix(vec3f(1.,.84,.62),vec3f(1.,.56,.24),smoothstep(1.8,11.,v.eye.w))*(34./pow(1.+r*r/1.7e6,1.02));
}
// Air lit from the clouds below it, strongest over the ball.
fn airAt(rd: vec3f) -> vec3f {
  if (v.right.w < .001) { return vec3f(0.); }
  let to = normalize(vec3f(zero.x,900.,zero.z)-v.eye.xyz); let off = acos(clamp(dot(rd,to),-1.,1.));
  return v.right.w*(mix(vec3f(1.,.88,.72),vec3f(1.,.60,.30),smoothstep(1.8,11.,v.eye.w))*(.60*exp(-off*10.)+.075*exp(-off*3.6))+vec3f(.26,.44,.90)*.050*exp(-max(0.,rd.y)*3.));
}
fn turned(d0: vec3f, k: f32) -> vec3f {
  var d = d0; let a = k*2.39996; let b = k*1.7549;
  d = vec3f(cos(a)*d.x+sin(a)*d.z, d.y, -sin(a)*d.x+cos(a)*d.z);
  return vec3f(cos(b)*d.x+sin(b)*d.y, -sin(b)*d.x+cos(b)*d.y, d.z);
}
fn spread(i: i32, n: i32) -> vec3f {
  let y = 1.-(2.*f32(i)+1.)/f32(n); let a = f32(i)*2.399963; let r = sqrt(max(0.,1.-y*y));
  return vec3f(cos(a)*r, y, sin(a)*r);
}
`;

// Warp both snapshots to shutter time. The offsets themselves travel too.
export const flowCode = shared + /* wgsl */`
@group(0) @binding(4) var vel: texture_3d<f32>;
@group(0) @binding(5) var a: texture_3d<f32>;
@group(0) @binding(6) var b: texture_3d<f32>;
@group(0) @binding(7) var c: texture_3d<f32>;
@group(0) @binding(8) var outA: texture_storage_3d<rgba16float, write>;
@group(0) @binding(9) var outB: texture_storage_3d<rgba16float, write>;
@group(0) @binding(10) var outC: texture_storage_3d<rgba16float, write>;
@group(0) @binding(11) var a0: texture_3d<f32>;
@group(0) @binding(12) var b0: texture_3d<f32>;
@group(0) @binding(13) var c0: texture_3d<f32>;
fn origins(cur: texture_3d<f32>, old: texture_3d<f32>, p: vec3f, u: vec3f) -> vec4f {
  let dt = min(v.timing.x, v.cells.w);
  let drift = u*dt;
  let prev = u*(dt-v.timing.x);
  let q0 = (p+prev-v.oldBox.xyz)/(v.oldBox.w*v.cells.xyz);
  let w = dt/max(.0001,v.timing.x);
  let fresh = textureSampleLevel(cur,lin,inBox(p+drift),0.).xyz+drift;
  let past = textureSampleLevel(old,lin,q0,0.).xyz+prev;
  return vec4f(mix(fresh,past,w),0.);
}
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = v.box.xyz+(vec3f(id)*2.+1.)*v.box.w;
  let u = textureSampleLevel(vel,lin,inBox(p),0.).xyz;
  textureStore(outA,id,origins(a,a0,p,u));
  textureStore(outB,id,origins(b,b0,p,u));
  textureStore(outC,id,origins(c,c0,p,u));
}`;

// The gas at the exact instant of the picture, between two solver steps.
export const instantCode = shared + /* wgsl */`
@group(0) @binding(4) var vel: texture_3d<f32>;
@group(0) @binding(5) var gas: texture_3d<f32>;
@group(0) @binding(6) var out: texture_storage_3d<rgba8unorm, write>;
@group(0) @binding(7) var older: texture_3d<f32>;
fn filtered(field: texture_3d<f32>, q: vec3f) -> vec4f {
  let e = .30/v.cells.xyz;
  let a = textureSampleLevel(field, lin, q+e*vec3f(1.,1.,1.), 0.)+textureSampleLevel(field, lin, q+e*vec3f(-1.,-1.,1.), 0.);
  let b = textureSampleLevel(field, lin, q+e*vec3f(-1.,1.,-1.), 0.)+textureSampleLevel(field, lin, q+e*vec3f(1.,-1.,-1.), 0.);
  return .25*(a+b)*select(0.,1.,holds(q));
}
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = v.box.xyz+(vec3f(id)+.5)*v.box.w;
  let u = textureLoad(vel,id,0).xyz;
  let dt = min(v.timing.x,v.cells.w);
  var g = filtered(gas,inBox(p+u*dt));
  if (dt>0.) {
    let q0 = (p+u*(dt-v.timing.x)-v.oldBox.xyz)/(v.oldBox.w*v.cells.xyz);
    g = mix(g,filtered(older,q0),dt/max(.0001,v.timing.x));
  }
  textureStore(out,id,g*vec4f(1.,1./1.5,1.,1.));
}`;

// Extinction and glow at half the grid resolution.
export const mediumCode = shared + /* wgsl */`
@group(0) @binding(4) var gas: texture_3d<f32>;
@group(0) @binding(5) var out: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let g = textureSampleLevel(gas, lin, (vec3f(id)+.5)/vec3f(textureDimensions(out)), 0.);
  let smoke = opacityOf(g.z)*v.fine.z; let dust = smoothstep(.05,.50,g.w)*.020;
  let glow = planck(300.+(v.way.w-300.)*pow(saturate(1.5*g.y*(1.-.35*dust/.02*(1.-g.z))),.8));
  textureStore(out, id, vec4f(glow*smoke/max(1e-6,smoke+dust), smoke+dust));
}`;
// Which way the surface faces, how near the smoke is, and what reaches each
// cell straight from the moon or from the lamp of the grey check.
export const shapeCode = shared + /* wgsl */`
@group(0) @binding(4) var medium: texture_3d<f32>;
@group(0) @binding(5) var face: texture_storage_3d<rgba16float, write>;
@group(0) @binding(6) var open: texture_storage_3d<rgba16float, write>;
fn sigma(q: vec3f) -> f32 { return textureSampleLevel(medium, lin, q, 0.).a; }
fn along(q: vec3f, way: vec3f) -> f32 {
  let stepIn = way/v.cells.xyz; var t = 2.; var od = 0.;
  for (var i = 0; i < 20; i++) {
    let w = 2.+.55*f32(i); let a = q+stepIn*(t+.5*w); if (!holds(a)) { break; }
    od += sigma(a)*w*v.box.w; t += w; if (od > 8.) { break; }
  }
  return od;
}
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec3f(textureDimensions(face)); let q = (vec3f(id)+.5)/n; let e = .9/n;
  let x = vec3f(e.x,0.,0.); let y = vec3f(0.,e.y,0.); let z = vec3f(0.,0.,e.z);
  let ax = sigma(q-x); let bx = sigma(q+x); let ay = sigma(q-y); let by = sigma(q+y); let az = sigma(q-z); let bz = sigma(q+z);
  let grad = vec3f(ax-bx, ay-by, az-bz); let here = sigma(q);
  var close = max(here, max(max(max(ax,bx),max(ay,by)),max(az,bz)));
  for (var k = 0; k < 8; k++) { close = max(close, sigma(q+(vec3f(vec3i(k & 1, (k >> 1u) & 1, k >> 2u))*2.-1.)*2./n)); }
  textureStore(face, id, vec4f(grad/(length(grad)+.0030), close));
  if (close < 1e-6) { textureStore(open, id, vec4f(1.)); return; }
  let od = along(q, moonWay);
  // Light spreads forward in cloud, so it gets further than a straight ray.
  let moon = .65*exp(-od)+.30*exp(-od*.22)+.05*exp(-od*.05);
  var lamp = 0.; var sky = 0.;
  if (v.mode.x > .5) { let o = along(q, normalize(vec3f(-.62,.62,.48))); lamp = .8*exp(-o)+.2*exp(-o*.2); }
  // How much open air a place sees. Folds see little of it and stay hot.
  for (var j = 0; j < 5; j++) { var d = spread(j, 10); d.y = abs(d.y); sky += .2*exp(-along(q, d)*.25); }
  textureStore(open, id, vec4f(moon, lamp, sky, 1.));
}`;

// How far it is to the nearest smoke, in blocks of two cells. Rays jump that far.
export const gapCode = shared + /* wgsl */`
override axis: i32 = 0;
@group(0) @binding(4) var from_: texture_3d<f32>;
@group(0) @binding(5) var out: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec3i(textureDimensions(out)); let c = vec3i(id); var best = 14.; let way = select(vec3i(0,1,0), vec3i(0,0,1), axis == 2);
  if (axis == 0) {
    for (var k = -13; k <= 13; k++) {
      let q = c+vec3i(k,0,0); if (q.x < 0 || q.x >= n.x) { continue; }
      if (textureLoad(from_, q, 0).a > 1e-6) { best = min(best, f32(abs(k))); }
    }
    textureStore(out, id, vec4f(best)); return;
  }
  for (var k = -13; k <= 13; k++) {
    let q = c+way*k; if (any(q < vec3i(0)) || any(q >= n)) { continue; }
    best = min(best, max(f32(abs(k)), textureLoad(from_, q, 0).x));
  }
  textureStore(out, id, vec4f(best));
}`;

// Every cell looks around itself. One pass per frame adds one more bounce.
export const gatherCode = shared + /* wgsl */`
@group(0) @binding(4) var medium: texture_3d<f32>;
@group(0) @binding(5) var old: texture_3d<f32>;
@group(0) @binding(6) var oldWay: texture_3d<f32>;
@group(0) @binding(7) var out: texture_storage_3d<rgba16float, write>;
@group(0) @binding(8) var outWay: texture_storage_3d<rgba16float, write>;
@compute @workgroup_size(4,4,4) fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec3f(textureDimensions(out)); let q = (vec3f(id)+.5)/n;
  const rays = 28; var sum = vec3f(0.); var lean = vec3f(0.); let cell = 4.*v.box.w;
  for (var i = 0; i < rays; i++) {
    let d = turned(spread(i, rays), v.mode.y); let w = d*v.box.w/(v.box.w*v.cells.xyz);
    var t = 2.; var through = 1.; var c = vec3f(0.);
    for (var k = 0; k < 26; k++) {
      let stride = 3.+.35*f32(k); let a = q+w*(t+.5*stride); if (!holds(a)) { break; }
      let m = textureSampleLevel(medium, lin, a, 0.);
      if (m.a > 1e-6) {
        let kept = exp(-m.a*stride*v.box.w);
        c += through*(1.-kept)*(m.rgb+.62*vec3f(1.,.86,.76)*textureSampleLevel(old, lin, a, 0.).rgb); through *= kept;
        if (through < .02) { through = 0.; break; }
      }
      t += stride;
    }
    c += through*select(night(d), vec3f(.35)*textureSampleLevel(old, lin, vec3f(q.x,.02,q.z), 0.).rgb+moonLight*.55, d.y < -.1);
    sum += c; lean += d*luma(c);
  }
  let blend = select(.16, 1., v.mode.z > .5);
  textureStore(out, id, mix(textureLoad(old, id, 0), vec4f(sum/f32(rays), 1.), blend));
  textureStore(outWay, id, mix(textureLoad(oldWay, id, 0), vec4f(lean*1.5/f32(rays), 0.), blend));
}`;

const deckShape = /* wgsl */`
// The overcast before the flash. The map holds its underside, top and hills.
const mapSize = 64000.;
// Metres of clear air found on the last look, straight down to the cloud tops.
var<private> clearance: f32;
// detail: 1 all of it, 0 without tatters for shade, -1 the most there can be, for a search.
fn deckAt(born: vec3f, p: vec3f, detail: f32) -> f32 {
  clearance = max(0., born.y-1110.);
  if (born.y < 300. || born.y > 1280.) { return 0.; }
  let m = textureSampleLevel(deckMap, lin, (born.xz-zero.xz)/mapSize+.5, 0.);
  let span = max(60., m.y-m.x);
  let h = (born.y-m.x)/span;
  if (h < -.1 || h > 1.05) {
    clearance = select(max(0., born.y-m.x-1.05*span), max(0., m.x-.1*span-born.y), h < -.1);
    return 0.;
  }
  var body = (1.05-h*.55-.55*smoothstep(.55,1.15,h))*smoothstep(-.10,.10,h);
  let wide = length((born-zero)*vec3f(1.,.8,1.))+(m.z-.5)*3600.+(m.w-.55)*900.-v.state.z;
  if (v.state.z > 900. && wide < -1450.) { clearance = max(80., (-wide-1450.)*.65); return 0.; }
  let c = noiseAt(born*vec3f(1.,1.25,1.)/1500.);
  body -= (1.-c.g)*.78*smoothstep(-.1,.75,h);
  if (body <= 0.) { clearance = 25.; return 0.; }
  if (detail > 0. && body < .92) { let d = noiseOf(born+c.a*82.5, 330.); body -= detail*((1.-d.g)*.20+(1.-d.b)*.10); }
  var open = 1.; var rim = 0.;
  if (v.state.z > 1.) {
    // The ball boiled a ragged hole into the clouds.
    var r = wide+v.state.z+(c.g-.5)*1300.; let off = r-v.state.z;
    // Only the edge itself needs its fine tatters.
    if (detail < 0.) { r += 310.; }
    if (detail > 0. && off > -900. && off < 2700.) { r += (noiseOf(born, 410.).g-.5)*620.*detail; }
    let part = smoothstep(0.,900.,v.state.z);
    rim = part*(1.-smoothstep(300., 2300., r-v.state.z));
    open = mix(1.,smoothstep(v.state.z-640., v.state.z+860., r),part);
    body -= .31*(1.-open);
    // The underside of the rim hangs in shreds. A flat one would cut a straight edge.
    if (rim > .01 && h < .75) { body *= mix(1., smoothstep(.0, .62, h+.9*(c.b-.42)), rim); }
    if (open < .01) { clearance = 60.; }
  }
  // Ragged gaps along the valley keep the floor and ridges in sight.
  let valley = abs(born.x-370.*sin(born.z*.0012)+750.*(c.r-.5));
  let cover = smoothstep(.51,.705,m.z+.41*(m.w-.5)+.45*(c.b-.5));
  let broken = cover*smoothstep(465.,1820.,valley)*smoothstep(.10,.29,h)*(1.-smoothstep(.46,.79,h));
  let density = saturate(body*mix(2.2,1.33,rim))*open*broken;
  if (density <= .002 && clearance < 40.) { clearance = max(45., (465.-valley)*.35); }
  return density;
}
// Trace a sample back into the original deck. A lifted crest leaves a
// trough. The ragged lip continues to roll after the front has moved on.
fn backTraceDeck(p: vec3f) -> vec3f {
  if (v.state.z < .1) { return vec3f(0.); }
  let u = p.xz-zero.xz; let radius = length(u); let dir = u/max(1.,radius);
  let w = 260.+.028*v.state.w;
  if (radius > v.state.z+3300. && abs(radius-v.state.w) > 5.*w) { return vec3f(0.); }
  let field = noiseAt(vec3f(u/2850.,.26));
  let billow = field.g-.5;
  let crest = (distance(p,zero)-v.state.w+410.*billow)/w;
  let lead = exp(-crest*crest);
  let wake = exp(-.58*(crest+2.25)*(crest+2.25));
  let angle = (radius-v.state.z+910.*billow)/540.;
  let lift = exp(-.46*angle*angle)*smoothstep(320.,1700.,v.state.z);
  let roll = sin(angle*1.7+v.eye.w*.34+field.b*5.);
  let shear = (p.y-790.)*.002;
  let wind = dir*(32.*lead+lift*(85.*shear+35.*roll))+vec2f(dir.y,-dir.x)*lift*billow*230.;
  let height = (42.*lead-17.*wake)*(.91+.76*billow)+lift*(52.+23.*roll+56.*billow);
  return vec3f(-wind.x,-height,-wind.y);
}
`;
export const mapCode = shared + /* wgsl */`
@group(0) @binding(4) var out: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = ((vec2f(id.xy)+.5)/vec2f(textureDimensions(out))-.5)*64000.+zero.xz;
  let a = noiseAt(vec3f(p.x,0.,p.y)/21000.+.13); let b = noiseAt(vec3f(p.x,300.,p.y)/6900.+.41); let e = noiseAt(vec3f(p.x,400.,p.y)/3300.+.77);
  let hills = smoothstep(.25,.80,b.g*.75+b.a*.35);
  textureStore(out, id.xy, vec4f(381.-40.*(b.r-.5), 500.+240.*smoothstep(.30,.72,a.a)+330.*hills*hills, e.a*.65+b.a*.35, noiseAt(vec3f(p.x,600.,p.y)/900.).g));
}`;

// How much light of the cloud reaches the cloud deck around it. The map is
// polar, so it is finest at the hole.
export const spillCode = shared + /* wgsl */`
@group(0) @binding(4) var medium: texture_3d<f32>;
@group(0) @binding(5) var old: texture_2d<f32>;
@group(0) @binding(6) var out: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(out)); let u = (vec2f(id.xy)+.5)/n;
  let r = u.x*u.x*30000.; let a = u.y*6.2831853; let p = vec3f(zero.x+cos(a)*r, 760., zero.z+sin(a)*r);
  let R = v.crown.w; let top = v.crown.y+R; let low = 60.; let side = vec3f(-sin(a),0.,cos(a));
  var sum = vec3f(0.); var high = 0.;
  const across = 5; const tall = 7;
  for (var i = 0; i < across; i++) { for (var j = 0; j < tall; j++) {
    let h = fract(vec2f(f32(i*7+j)*.7548+v.mode.y*.618, f32(j*5+i)*.5698+v.mode.y*.755));
    let to = vec3f(zero.x, mix(low, top, (f32(j)+h.y)/f32(tall)), zero.z)+side*R*((f32(i)+h.x)/f32(across)*2.-1.);
    let d = to-p; let far = length(d); let way = d/far;
    let inv = 1./select(way, vec3f(1e-7), abs(way) < vec3f(1e-7)); let ta = (v.box.xyz-p)*inv; let tb = (v.box.xyz+v.box.w*v.cells.xyz-p)*inv;
    let lo = min(ta,tb); let hi = max(ta,tb); var t = max(max(lo.x,lo.y),max(lo.z,0.)); let end = min(min(hi.x,min(hi.y,hi.z)), far+R);
    if (r < R*.9) { t = max(t, 60.); }
    let stride = max(v.box.w*2., (end-t)/30.); var through = 1.; var c = vec3f(0.);
    for (var k = 0; k < 30 && t < end; k++) {
      let m = textureSampleLevel(medium, lin, inBox(p+way*(t+.5*stride)), 0.); let kept = exp(-m.a*stride);
      c += through*(1.-kept)*m.rgb; through *= kept; t += stride; if (through < .02) { break; }
    }
    let solid = 2.*R*(top-low)/f32(across*tall)/(far*far+R*R*.35); sum += c*solid; high += luma(c)*solid*way.y;
  } }
  let blend = select(.25, 1., v.mode.z > .5);
  textureStore(out, id.xy, mix(textureLoad(old, id.xy, 0), vec4f(sum/12.566, high/max(1e-6, luma(sum))), blend));
}`;

export const marchCode = shared + /* wgsl */`
@group(0) @binding(4) var deckMap: texture_2d<f32>;
@group(0) @binding(5) var gas: texture_3d<f32>;
@group(0) @binding(6) var face: texture_3d<f32>;
@group(0) @binding(7) var openness: texture_3d<f32>;
@group(0) @binding(8) var born: texture_3d<f32>;
@group(0) @binding(9) var set1: texture_3d<f32>;
@group(0) @binding(10) var set2: texture_3d<f32>;
@group(0) @binding(11) var light: texture_3d<f32>;
@group(0) @binding(12) var lightWay: texture_3d<f32>;
@group(0) @binding(13) var spill: texture_2d<f32>;
@group(0) @binding(16) var gap: texture_3d<f32>;
@group(0) @binding(14) var out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(15) var depth: texture_storage_2d<r32float, write>;
` + deckShape + /* wgsl */`
struct Gas { smoke: f32, dust: f32, kelvin: f32, fold: f32 };
fn gasAt(p: vec3f, q: vec3f, normal: vec3f) -> Gas {
  var g = Gas(0., 0., 300., 0.);
  // Preserve texture contrast during handover. Sample one moving surface
  // for both extinction and light, so highlights cannot change owners early.
  let detail = foldsAt(p,q);
  let big = detail.x; let small = detail.y;
  let cap = smoothstep(9.,26.,v.eye.w)*smoothstep(900.,2450.,p.y);
  let s = textureSampleLevel(gas, lin, q-normal*((.27+.11*cap)*v.fine.x*big+.34*v.fine.y*small)/(v.box.w*v.cells.xyz), 0.);
  if (s.z+s.w < .004) { return g; }
  let rough = .49*big+.51*small;
  g.smoke = opacityOf(s.z+.30*small*smoothstep(0.,.15,s.z));
  g.dust = smoothstep(.05,.50,s.w+rough*.8*smoothstep(0.,.10,s.w));
  // Folds let the inside show. Ridges have met the cold air.
  let hot = 1.5*s.y; let crust = 1.5+2.2*smoothstep(5.,16.,v.eye.w); let heat = hot*(1.-crust*(rough+.05)*(1.-smoothstep(.45,1.15,hot)));
  g.kelvin = 300.+(v.way.w-300.)*pow(saturate(heat*(1.-.35*g.dust*(1.-s.z))),.8);
  g.fold = mix(rough,.66*big+.34*small,cap); return g;
}
fn foldAt(a: vec3f) -> vec2f {
  let n = noiseOf(a, v.fine.x);
  let m = noiseOf(a+n.a*.30*v.fine.y, v.fine.y);
  let r = noiseOf(a+31.*m.abr, v.fine.y*.53);
  // Break the cap into rounded, nested lobes in the advected parcel.
  // Never scroll a fresh octave over the surface as the head cools.
  let cap = smoothstep(7.,25.,v.eye.w);
  let large = noiseOf(a+54.*n.abr,1330.);
  let knuckle = smoothstep(.19,.79,.78*large.g+.22*large.a);
  let mid = .68*n.g+.32*m.a;
  let lobes = (knuckle-.51)*.65 + (smoothstep(.21,.79,n.g)-.5)*.51;
  let grooves = (m.g*.48+m.a*.52-.52)*1.52;
  return vec2f(mix((mid-.51)*1.25,lobes,cap),
      mix(mix(grooves,(r.g-.52)*1.52,.33),.6*grooves+.52*(n.b-.49),cap));
}
fn foldsAt(p: vec3f,q: vec3f) -> vec2f {
  var d = vec2f(0.);
  if (v.state.x>.0001) { d += v.state.x*foldAt(p+textureSampleLevel(set1,lin,q,0.).xyz); }
  if (v.state.y>.0001) { d += v.state.y*foldAt(p+textureSampleLevel(set2,lin,q,0.).xyz+vec3f(911.,373.,547.)); }
  d *= inverseSqrt(dot(v.state.xy,v.state.xy));
  // Strain stretches the oldest parcel coordinates into ribbons. Fresh
  // convection rides with the rising rim rather than inheriting that shear.
  let cap = smoothstep(13.,31.,v.eye.w)*smoothstep(.42,.91,p.y/max(900.,v.crown.y));
  if (cap > 0.) {
    let h = p.y-v.crown.y;
    let radius = length(p.xz-zero.xz);
    let angle = .31*sin(.0009*radius)+.026*v.eye.w;
    let pivot = (p.xz-zero.xz)*(1.32-.004*v.eye.w);
    let q1 = vec3f(pivot.x,h-.12*radius,pivot.y);
    let u = q1+vec3f(sin(angle),cos(angle),-.2)*135.;
    let billow = noiseOf(u,1410.);
    let fray = noiseOf(u+billow.arg*63.,575.);
    let puff = smoothstep(.27,.70,.67*billow.g+.33*fray.g);
    d = vec2f(d.x*(1.-.39*cap)+cap*.76*(puff-.5),d.y+.82*cap*(fray.g-.5));
  }
  return d;
}
fn coverAt(p: vec3f, normal: vec3f) -> f32 {
  let q = inBox(p); let d = foldsAt(p,q);
  let s = textureSampleLevel(gas, lin, q-normal*(.153*v.fine.x*d.x+.202*v.fine.y*d.y)/(v.box.w*v.cells.xyz), 0.);
  return smoothstep(.10,.46,s.z+.30*d.y*smoothstep(0.,.15,s.z))+smoothstep(.05,.50,s.w);
}
fn spillAt(p: vec3f) -> vec4f {
  let d = p.xz-zero.xz; let r = length(d);
  let l = textureSampleLevel(spill, rep, vec2f(clamp(sqrt(r/30000.),.006,.994), atan2(d.y,d.x)/6.2831853+1.), 0.);
  let past = min(1., 29000./max(r,1.)); return vec4f(l.rgb*past*past, l.a);
}
fn hash1(p0: vec3f) -> f32 { var p = fract(p0*.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
// Shared valley and distant ridgelines packed at 1/16 m.
@group(0) @binding(17) var reliefMap: texture_2d<f32>;
fn reliefAt(xz: vec2f) -> vec4f {
  return textureSampleLevel(reliefMap,lin,clamp((xz-vec2f(0.,2048.))/24576.+.5,vec2f(.002),vec2f(.998)),0.);
}
fn passOuterHeight(xz: vec2f) -> f32 {
  let edge = max(abs(xz.x), abs(xz.y-2048.));
  let n1 = noiseAt(vec3f(xz.x*.000090,.17,xz.y*.000090));
  let n2 = noiseAt(vec3f(xz.x*.00024+n1.r*.32,.41,xz.y*.00024+n1.g*.32));
  let ridge = 1.-abs(n1.g*2.-1.);
  let crag = 1.-abs(n2.a*2.-1.);
  let calm = mix(1., .62, smoothstep(12500., 24000., edge));
  return (150.+560.*ridge*ridge+260.*crag*crag)*calm;
}
fn passHeight(xz: vec2f) -> f32 {
  let baked = dot(reliefAt(xz).rg,vec2f(256.,1.))*(255./16.)-64.;
  let edge = max(abs(xz.x),abs(xz.y-2048.));
  let blend = smoothstep(9200.,11900.,edge);
  if (blend <= 0.) { return baked; }
  return mix(baked, passOuterHeight(xz), blend);
}
fn passHit(eye: vec3f, rd: vec3f, end: f32) -> f32 {
  let invRd = 1./select(rd, vec3f(1e-7), abs(rd) < vec3f(1e-7));
  // Extend procedural polar mountains smoothly well beyond the baked 24.6 km tile so
  // high overhead views never expose a straight square heightfield border.
  let a = (vec3f(-32000.,-32.,-30000.)-eye)*invRd;
  let b = (vec3f(32000.,3100.,34000.)-eye)*invRd;
  let lo = min(a,b); let hi = max(a,b);
  var t = max(0.,max(lo.x,max(lo.y,lo.z)));
  let stop = min(end,min(hi.x,min(hi.y,hi.z)));
  var prev = t;
  for (var i=0; i<288 && t<stop; i++) {
    let p = eye+t*rd; let gap = p.y-passHeight(p.xz);
    if (gap<=0.) {
      for (var j=0; j<7; j++) {
        let mid = (t+prev)*.5; let q = eye+rd*mid;
        if (q.y>passHeight(q.xz)) {prev=mid;} else {t=mid;}
      }
      return t;
    }
    prev=t;
    let inBaked = abs(p.x) < 11800. && p.z > -9800. && p.z < 13800.;
    if (inBaked) {
      let cell = (p.xz-vec2f(0.,2048.))/256.+48.;
      let tile = clamp(vec2i(floor(cell)),vec2i(0),vec2i(95));
      let roof = dot(textureLoad(reliefMap,tile,3).rg,vec2f(256.,1.))*(255./16.)-64.;
      let edge = (vec2f(tile)+step(vec2f(0.),rd.xz)-cell)*256./select(rd.xz,vec2f(1e-7),abs(rd.xz)<vec2f(1e-7));
      let clear = min(min(edge.x,edge.y), (p.y-roof)/max(-rd.y,.0001));
      t += max(max(9.,gap*.22),clear+.01);
    } else {
      t += max(42., gap*.34);
    }
  }
  return 1e9;
}
// Intersect the canopy in terrain space. The same stems persist across views.
fn treeLine(p:vec3f, ray:vec3f, t:f32) -> vec3f {
  var treeSum = vec3f(0.);
  if(p.y>1260. || t>18400.) {return treeSum;}
  let px = clamp(v.mode.w*t,.35,6.);
  let stepSize = 2.4+px*.31;
  for(var j=0; j<32; j++) {
    let q = p-ray*(f32(j)+.37)*stepSize;
    let turn = mat2x2f(.819,.574,-.574,.819);
    let drift = (noiseAt(vec3f(q.xz/2350.,.229)).gb-.5)*8.;
    let key = floor((turn*q.xz+drift)/11.);
    let rnd = hash1(vec3f(key,11.3));
    let site = transpose(turn)*((key + vec2f(.5)+.91*(vec2f(hash1(vec3f(key,3.8)),hash1(vec3f(key,5.9)))-.5))*11.-drift);
    let data = reliefAt(site);
    let base = dot(data.rg,vec2f(256.,1.))*(255./16.)-64.;
    let h = q.y-base;
    if(h>44.) {continue;}
    let lane = abs(site.x-49.*sin(site.y*.002));
    let gap = smoothstep(13.,48.,lane)*(1.-smoothstep(590.,1020.,base));
    let standNoise = noiseAt(vec3f(site/1050.,.26)).r;
    let growth = gap*smoothstep(.30,.64,data.b+.56*(standNoise-.5)+.16*(rnd-.5));
    if(growth<.08 || rnd>.16+.65*growth){ continue; }
    let seed = hash1(vec3f(key,14.2));
    let u = (h+1.)/(9.+18.*seed);
    let arm = q.xz-site;
    let tier = sin(29.*u+11.*rnd)*.057+.053*sin(14.*u+2.*seed);
    let radius = (4.1+1.6*seed)*(1.-.90*u)*(1.+tier*(1.-smoothstep(2.,6.,px)));
    let trunk = smoothstep(-.09,.12,u)*(1.-smoothstep(.85,1.08,u));
    let density = trunk*(1.-smoothstep(radius-.83,radius+.92+.39*px,length(arm)));
    let lit = saturate(.33+.61*dot(normalize(arm+vec2f(.01)),moonWay.xz)+.26*u);
    let layer = density*(1.-treeSum.x);
    treeSum += vec3f(1.,lit,u)*layer;
  }
  return treeSum;
}
fn passLight(p: vec3f, ray: vec3f, t: f32) -> vec3f {
  let d = vec2f(23.,0.);
  let slope = vec3f(passHeight(p.xz-d)-passHeight(p.xz+d),46.,passHeight(p.xz-d.yx)-passHeight(p.xz+d.yx));
  let faults = noiseAt(p*vec3f(1.,.51,1.4)/1150.);
  let grit = noiseAt(p/320.);
  let slate = noiseOf(p*vec3f(.7,1.8,1.)+faults.xyz*36.,127.);
  let inBaked = 1.-smoothstep(9400.,11800.,max(abs(p.x),abs(p.z-2048.)));
  let patches = mix(vec4f(.5,.5,0.,0.), reliefAt(p.xz), inBaked);
  let strata = .5-abs(slate.r-.5)*2.;
  let n = normalize(slope+vec3f(faults.r-.5,(grit.a-.5)*.51,faults.b-.5)*26.+(slate.abr-.5)*14.);
  let r = length(p.xz-zero.xz); let L = spillAt(p);
  let pine = (1.-smoothstep(530.,1140.,p.y))*smoothstep(.33,.56,patches.b+.21*(grit.b-.5))*patches.a;
  let snow = smoothstep(.58,.91,n.y+.29*(faults.g-.5)+.28*(grit.a-.5)+.20*strata);
  let rock = vec3f(.075,.088,.112)*(.75+.58*grit.r+.30*strata);
  let ash = 1.-smoothstep(-230.,330.,r+350.*(faults.g-.5)-min(2800.,v.state.w));
  let albedo = mix(rock,vec3f(.58,.68,.84),snow)*(.68+.48*grit.g+.24*slate.b)*(1.-.47*pine)*(1.-.85*ash);
  let toward = normalize(vec3f(zero.x,clamp(v.crown.y,500.,4900.),zero.z)-p);
  let shade = smoothstep(-85.,95.,p.y+400.*toward.y-passHeight(p.xz+400.*toward.xz));
  let direct = (.045+1.38*shade*saturate(dot(n,toward)))*(L.rgb*1.72+flashAt(r)*.85);
  // Mushroom cap casts a distinct dark shadow on the valley while the crater and base surge rim glow softly.
  let capR = max(1400., v.crown.w*1.35);
  let capShadow = 1.-.68*smoothstep(8.,30.,v.eye.w)*(1.-smoothstep(capR*.38,capR*1.45,r));
  let craterBounce = vec3f(.52,.18,.045)*exp(-r*.0011)*smoothstep(5.,20.,v.eye.w)*(1.-smoothstep(48.,72.,v.eye.w))*(.35+.65*n.y);
  let cool = moonLight*(.14+1.15*saturate(dot(n,moonWay)))*capShadow;
  let fog = 1.-exp(-t*(.000042+.000022*exp(-p.y/540.)));
  let sky = night(normalize(vec3f(ray.x,.013,ray.z)))+vec3f(.006,.009,.016)+L.rgb*.12+airAt(ray)*.45;
  // Smooth radial distance fade — horizontal views haze cleanly over outer ranges (no distant sparkle),
  // while steep downward overhead views keep continuous alpine mountains across all 4 corners!
  let horizView = smoothstep(-.42, -.06, ray.y);
  let fade = max(smoothstep(24000.,36000.,t)*.78, horizView*smoothstep(12000.,21000.,t)*.92);
  let edgeFog = mix(night(vec3f(ray.x,max(ray.y,.012),ray.z))+airAt(ray),
                    night(normalize(vec3f(ray.x,.012,ray.z)))+airAt(ray),smoothstep(.012,.068,-ray.y));
  let track = (1.-smoothstep(5.,19.,abs(p.x-49.*sin(p.z*.002))))*(1.-smoothstep(1000.,3600.,abs(p.z)))*inBaked;
  let moon = vec3f(.013,.023,.052)*(.36+.51*max(n.y,0.))*(1.-smoothstep(.0,.48,v.eye.w));
  let rockLight=.69+.53*grit.b+.38*(slate.g-.4)+.43*(faults.g-.48);
  let land = albedo*(cool+direct+moon+craterBounce)*(1.-.44*track)*rockLight;
  let tops = treeLine(p,ray,t);
  let delay = 67.*(grit.r-.5)+54.*(patches.g-.5);
  let alive = 1.-smoothstep(-12.,275.,v.state.w-r-delay);
  let treeline = tops.x*alive;
  let highlights = (.071+.34*tops.y+.081*tops.z)*(.66+.56*slate.g);
  let needles = vec3f(.43,.58,.77)*highlights*(cool+direct+moon);
  let shadeBand = smoothstep(.13,.62,pine)*(1.-track);
  let contact = min(.38, (.18+.25*tops.x)*shadeBand);
  let debris = (1.-alive)*shadeBand*smoothstep(.20,.72,slate.b);
  let ground = mix(land*(1.-contact)*(1.-.43*debris),needles,treeline);

  return mix(mix(ground,sky,fog*(1.-.34*treeline)),edgeFog,fade);
}
// Thin layers at distinct altitudes catch the light before the column
// breaks through. Integrate along the line of sight, clipped by opaque gas.
fn veil(ray: vec3f, stop: f32, h: f32, width: f32, depth: f32, age: f32, salt: f32) -> vec4f {
  // A faint undisturbed bank is also present before the rising head arrives.
  let axis = vec3f(zero.x+salt*90.,h,zero.z);
  // Broken banks at fixed world coordinates. A broad weather mask survives
  // perspective foreshortening. Trace only the part in front of the gas.
  let inv = 1./vec3f(width*1.98,depth,width*1.42);
  let eye = (v.eye.xyz-axis)*inv;
  let dir = ray*inv;
  let a = dot(dir,dir); let b = dot(dir,eye);
  let disc = b*b-a*(dot(eye,eye)-1.);
  if (disc <= 0.) { return vec4f(0.); }
  let lo = max(0.,(-b-sqrt(disc))/a);
  let hi = min(stop,(-b+sqrt(disc))/a);
  if (hi<=lo) { return vec4f(0.); }
  let ds = (hi-lo)*.125;
  let wake = smoothstep(0.,3.5,age)*exp(-age*.105);
  let clearing = smoothstep(0.,9.,age);
  let radius = width*(.22+.16*clearing);
  var lit = vec3f(0.); var kept = 1.;
  for (var i=0;i<8;i++) {
    let at = lo+(f32(i)+.5)*ds;
    let p = v.eye.xyz+ray*at-axis;
    let dist = length(p.xz);
    let extent = dot(p*inv,p*inv);
    let q = vec3f(p.x+age*7.,p.y*1.52,p.z+age*2.)/24800.+vec3f(salt,.644*salt,.432);
    let weather = noiseAt(q);
    let drift = noiseAt(q*2.95+.072*(weather.arg-.5));
    let bank = smoothstep(.49,.74,.72*weather.r+.28*drift.a);
    let offset = dist-radius+620.*(weather.a-.5)+290.*(drift.r-.5);
    let lip = exp(-abs(offset)*.00235)*wake*smoothstep(.22,.69,weather.a+.28*(drift.r-.5));
    if(bank+.99*lip < .015){continue;}
    let tuft = noiseAt(q*6.2+.11*drift.bra);
    let y = p.y/depth+.46*(weather.r-.5)+.39*(drift.a-.5)-.68*lip;
    let body = 1.-smoothstep(.15,.83,abs(y)+.36*(tuft.g-.47));
    let edge = (1.-smoothstep(.39,1.,extent))*mix(1.,smoothstep(-660.,90.,offset),clearing);
    let rho = body*edge*(bank*.31+lip*1.45)*smoothstep(.23,.72,tuft.a+.34*(drift.g-.45));
    let opacity = smoothstep(200.,1200.,at)*(1.-exp(-min(ds,890.)*rho*.00076));
    let warm = vec3f(.94,.58,.32)*exp(-dist*.00051)*(.028+v.right.w*.92)*smoothstep(.02,.3,v.eye.w);
    lit += kept*opacity*(moonLight*1.65+warm+vec3f(.073,.064,.061)*lip)*(.66+.60*tuft.g-.23*y);
    kept *= 1.-opacity;
  }
  return vec4f(lit,1.-kept);
}
fn stars(rd: vec3f) -> vec3f {
  let p = rd*210.; let c = floor(p); if (hash1(c) < .985) { return vec3f(0.); }
  let at = vec3f(hash1(c+3.1),hash1(c+7.7),hash1(c+11.9))*.6+.2; let d = length(fract(p)-at); let size = max(.09, v.mode.w*210.);
  return mix(vec3f(1.,.82,.64),vec3f(.70,.83,1.),hash1(c+23.))*1.6*pow(hash1(c+41.),3.)*exp(-d*d/(size*size))*(.0081/(size*size));
}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2f(id.xy) >= v.size.xy)) { return; }
  let uv = (vec2f(id.xy)+.5+v.jitter.xy)/v.size.xy*2.-1.;
  let rd = normalize(v.way.xyz+v.right.xyz*uv.x-v.up.xyz*uv.y); let eye = v.eye.xyz; let dx = v.box.w;
  let dither = fract(52.9829189*fract(dot(vec2f(id.xy)+(v.mode.y%64.)*vec2f(5.588238,7.123456),vec2f(.06711056,.00583715))));
  let pad = (spreadOf(v.eye.w,1e5,v.crown.y)-1.)*.5*dx*v.cells.xyz*vec3f(1.,0.,1.);
  let inv = 1./select(rd, vec3f(1e-7), abs(rd) < vec3f(1e-7)); let ta = (v.box.xyz-pad-eye)*inv; let tb = (v.box.xyz+dx*v.cells.xyz+pad-eye)*inv; let lo = min(ta,tb); let hi = max(ta,tb);
  let boxIn = max(max(lo.x,lo.y),max(lo.z,0.)); let boxOut = min(hi.x,min(hi.y,hi.z)); let hit = boxOut > boxIn;
  let grey = greyAt((f32(id.x)+.5)/v.size.x);
  let ground = select(1e9, (-32.-eye.y)/rd.y, rd.y < -1e-5); var limit = min(ground, 60000.);
  var peak = 1e9;
  if (!grey) { peak = passHit(eye,rd,limit); limit = min(limit,peak); }
  // The deck is a slab. Leave it out for the grey check.
  let lowActive = v.eye.w > .01 && v.eye.w < 9.;
  var deckIn = 1e9; var deckOut = 1e9;
  if (!grey) {
    let a = (select(1660.,3180.,lowActive)-eye.y)*inv.y;
    let b = (select(160.,-28.,lowActive)-eye.y)*inv.y; deckIn = max(0., min(a,b)); deckOut = max(a,b); if (deckOut <= 0.) { deckIn = 1e9; deckOut = 1e9; }
  }
  let lamp = normalize(vec3f(-.62,.62,.48));
  let haze = night(normalize(vec3f(rd.x,.012,rd.z)))+airAt(rd); let above = night(vec3f(0.,.4,0.))*.8;
  var sum = vec3f(0.); var through = 1.; var far = 0.; var t = 0.; var fine = false; var glow = vec3f(0.); var count = 0.; var gasShade = -1.; var deckShade = vec2f(-1.);
  for (var i = 0; i < i32(v.fine.w) && t < limit; i++) {
    count += 1.; let box = hit && t >= boxIn && t < boxOut; let slab = t >= deckIn && t < deckOut;
    if (!box && !slab) {
      var next = 1e9; if (hit && t < boxIn) { next = boxIn; } if (t < deckIn) { next = min(next, deckIn); }
      if (next >= limit) { break; }
      t = next+.5; fine = false; continue;
    }
    let near = max(1., t*v.mode.w*1.2); blur = t*v.mode.w*128.;
    var stride = select(max(40., t*.019), max(dx*.70, near), box);
    if (fine) { stride = select(max(29., t*.009), max(dx*.55, near), box); }
    // Limit step jitter inside dense cloud and near the dew layer to prevent dither grid patterns.
    let dew=slab && !grey && v.eye.w>.6 && v.eye.w<5.25 &&
            abs(distance(eye+rd*t,zero)-v.state.w+185.)<535.;
    if (dew) { stride=min(stride,17.); }
    let jitterAmp = select(select(dither, .5+.34*(dither-.5), through<.88), .5+.28*(dither-.5), dew);
    let p = eye+rd*(t+min(stride,limit-t)*jitterAmp); let local = parcel(p); let q = inBox(local);
    var sigma = 0.; var color = vec3f(0.); var jump = 0.; var bare = false; var free = 0.;
    if (box && !holds(q)) {
      let off = length(q.xz-clamp(q.xz,vec2f(0.),vec2f(1.)));
      jump = off*dx*v.cells.x*.6;
    } else if (box) {
      let f = textureSampleLevel(face, lin, q, 0.);
      glow += through*textureSampleLevel(light, lin, q, 0.).rgb*stride*6e-7;
      if (f.a < 1e-6) { bare = true; jump = max(dx, (textureSampleLevel(gap, lin, q, 0.).x-.8)*2.*dx);
        if (!grey && rd.y < 0. && p.y > 1660.) { jump = min(jump, max(dx, (p.y-1660.)/-rd.y)); }
        if (!grey && rd.y > 0. && p.y < 160.) { jump = min(jump, max(dx, (160.-p.y)/rd.y)); }
        jump /= 1.+1.2*abs(rd.y)*smoothstep(9.,34.,v.eye.w); free = jump; }
      else {
        let g = gasAt(local, q, f.xyz); let a = g.smoke*v.fine.z; let b = g.dust*.020; sigma = a+b;
        if (sigma > 1e-5) {
          // Fine relief: is there more of it in the way of the light?
          let o = textureSampleLevel(openness, lin, q+f.xyz*1.2/v.cells.xyz, 0.);
          if (grey) {
            color = vec3f(.78*sqrt(o.y*exp(-coverAt(local+lamp*42., f.xyz)*2.6))+.26*o.z+.02);
          } else {
            let w = q+f.xyz*2.6/v.cells.xyz; let L = textureSampleLevel(light, lin, w, 0.).rgb; let lean = textureSampleLevel(lightWay, lin, w, 0.).xyz;
            let focus = saturate(length(lean)/max(1e-5, luma(L))); let to = normalize(lean+moonWay*luma(moonLight)*o.x*2.+1e-6);
            if (through > .3 || gasShade < 0.) { gasShade = coverAt(local+to*42., f.xyz)*2.4; } let cover = gasShade;
            let direct = mix(1., 2.1*(.85*exp(-cover)+.15*exp(-cover*.15)), .65+.35*focus);
            let tint = mix(vec3f(.50,.30,.20),vec3f(.70,.66,.64),smoothstep(22.,75.,v.eye.w));
            let away = distance(p.xz, zero.xz);
            let albedo = (a*tint+b*mix(vec3f(.46,.34,.25),vec3f(.80,.80,.82),smoothstep(1100.,2300.,away)))/sigma;
            let silver = 1.+4.5*pow(saturate(dot(rd,moonWay)*.5+.5),5.);
            // Light from inside leaks through the folds, while cold ridges hold it back.
            let old = smoothstep(3.,12.,v.eye.w); let late = smoothstep(14.,34.,v.eye.w);
            let leak = mix(1., clamp(1.-3.2*(g.fold+.06), .16, 2.2)*mix(1.5,.42,smoothstep(.12,.62,o.z)), old*.9);
            // The open side has given its heat away, the folds have not.
            let edgeLight = late*smoothstep(1050.,2600.,p.y);
            let kelvin = 300.+(g.kelvin-300.)*mix(1., mix(1.12+.085*edgeLight,.80+.085*late,smoothstep(.08,.60,o.z)), old);
            color = a/sigma*planck(kelvin)+albedo*(flashAt(away)*.16*exp(-p.y/700.)+L*direct*leak*mix(1.,.42,old)*(1.+1.27*late)+moonLight*(1.+2.65*edgeLight)*clamp(1.-1.8*g.fold,.49,1.56)*(o.x*(.35+.65*exp(-cover))*silver+.22*o.z));
            // The first incandescent surface throws light back into the
            // cooler rim. Avoid a black seam where dust crosses the limb.
            let spill = smoothstep(.0,.1,v.eye.w)*(1.-smoothstep(1.,6.,v.eye.w))*exp(-away*.0011);
            color += vec3f(.62,.44,.28)*spill;
            // Cool the entrained dust close to the floor, especially
            // isolated thin pockets that catch too much of the spill map.
            let base = (1.-smoothstep(80.,660.,p.y))*smoothstep(2.6,7.8,v.eye.w);
            let soot = mix(vec3f(.105,.066,.048),vec3f(.38,.25,.16),o.z);
            color = mix(color,soot*min(1.3,luma(color)+.06),base*.97);
            // Smoothly blend dark entrained volcanic ash ribs from foot up toward the neck so
            // early stems show dramatic soot-vs-fire contrast with zero abrupt gray-to-orange step.
            let stemU=p.y/max(1.,v.crown.y);
            let trunk=smoothstep(3.,11.,v.eye.w)*(1.-smoothstep(.32,.96,stemU));
            let ribs=clamp(1.05+3.3*g.fold-.44*o.z,.14,1.24);
            let sootCoat=smoothstep(-.26,.46,g.fold+o.z*.24)*(1.-.58*smoothstep(.45,.95,stemU));
            let ashLuma=min(1.5,luma(color));
            let darkAsh=vec3f(.13,.105,.10)*ashLuma*ribs + moonLight*(.75+1.95*o.x)*(.45+.75*smoothstep(-.25,.45,g.fold));
            let stemMix=mix(color*vec3f(.28,.22,.20)*ribs+moonLight*o.x*ribs*1.05, darkAsh, sootCoat*.84);
            color=mix(color,stemMix,trunk*smoothstep(.04,.22,1.-stemU));
            // Convex ribs see the sky. Concave folds pick up amber light
            // from within. Drive both by the local gas and optical thickness.
            let foldOcclusion = smoothstep(.02,.47,g.fold+o.z*.16)*smoothstep(.04,1.7,cover);
            let cavity = old*(1.-trunk)*foldOcclusion;
            color *= 1.-.26*cavity;
            color += vec3f(.095,.029,.008)*cavity*(1.-late*.92)*exp(-max(0.,p.y-v.crown.y)*.0019);
            color += moonLight*o.x*edgeLight*.35*(1.-foldOcclusion)*smoothstep(.02,.63,o.x);

            // Sunlit ridges and dark seams, with amber light escaping from
            // the underside of the head after its outer edge has cooled.
            if (edgeLight > 0.) {
              let k = (p.y-v.crown.y)/v.crown.w;
              let rim = pow(1.-abs(clamp(dot(rd,f.xyz),-1.,1.)),2.);
              // Occlusion across two scales exposes the dark joints between
              // billows even when the incandescent core is below the horizon.
              let canopy = coverAt(local+moonWay*118.+f.xyz*31.,f.xyz);
              let horizon = textureSampleLevel(openness,lin,q+moonWay*2.7/v.cells.xyz,0.).x;
              let key = exp(-1.68*canopy)*(.42+.58*horizon);
              let relief = mix(exp(-cover),key,.74)*(.31+.69*o.x)*(.52+.92*o.z);
              let contrast = clamp(1.+2.8*g.fold,.28,2.1);
              let side = saturate(.43-.29*(p.x-zero.x)/v.crown.w+.37*dot(f.xyz,moonWay));
              let faceLight = (relief*(.29+.94*rim)+.10*o.x)*(.13+.94*side*side);
              let silverEdge = vec3f(1.12,1.05,.96)*faceLight*contrast*smoothstep(-.63,.43,k);
              let window = exp(-pow(abs(k+.16)*3.65,2.))*(1.-o.z*.92);
              let pocket = smoothstep(.25,1.14,leak)*clamp(1.-2.2*g.fold,.38,1.62);
              let core = vec3f(1.,.29,.065)*window*mix(.042,1.18,pocket*pocket)*exp(-max(0.,v.eye.w-28.)*.125);
              let scatter = vec3f(.22,.105,.052)*o.z*exp(-abs(k+.16)*2.6)*(.30+.70*contrast);
              color += edgeLight*(silverEdge*.95+core*.46+scatter*.40);
            }
          }
        }
      }
    }
    if (!grey && p.y > 160. && p.y < 1660. && t < 34000. && sigma < .03 && (slab || p.y > 330.)) {
      var from_ = p; if (holds(q)) { from_ += textureSampleLevel(born, lin, q, 0.).xyz; }
      from_ += backTraceDeck(p);
      let d = deckAt(from_, p, select(-1., 1., fine));
      // Slopes of the cloud tops are gentle, so the way down is a safe way ahead.
      let deckJump = max(max(34., t*.0055), clearance*1.6);
      if (box) { jump = min(max(jump, 1.), deckJump); } else { jump = deckJump; }
      if (d > .002) {
        let c = d*.00172*(1.-smoothstep(22000.,34000.,t)); let m = textureSampleLevel(deckMap, lin, (from_.xz-zero.xz)/mapSize+.5, 0.);
        let L = spillAt(p); let deep = max(0., m.y-from_.y);
        let flat_ = normalize(vec3f(zero.x-p.x, 0., zero.z-p.z)); let to = normalize(flat_*sqrt(max(.02,1.-L.a*L.a))+vec3f(0.,L.a,0.));
        if (through > .3 || deckShade.x < 0.) { deckShade = vec2f(deckAt(from_+to*110., p, 0.), deckAt(from_+moonWay*110., p, 0.)); }
        let shade = deckShade.x; let moonShade = deckShade.y;
        let reflected = vec3f(.22,.084,.032)*smoothstep(17.,31.,v.eye.w)*exp(-distance(p.xz,zero.xz)*.00031);
        let bright = (L.rgb+reflected)*mix(.4,1.,smoothstep(440.,1000.,p.y))*(.125+1.95*exp(-shade*3.5))*(.26+.74*exp(-deep/210.));
        var moon = (.18+.95*exp(-moonShade*2.4))*(.25+.75*exp(-deep/200.));
        if (holds(q)) { moon *= textureSampleLevel(openness, lin, q, 0.).x; }
        // From below: thin places let it through, the high heads stay dark.
        let climb = max(0., from_.y-m.x); let soaked = 1.5*exp(-climb/92.)+.055*exp(-climb/400.);
        let scattering = vec3f(.59,.43,.29)*smoothstep(.0,.1,v.eye.w)*(1.-smoothstep(1.,6.,v.eye.w))*exp(-length(p-v.crown.xyz)*.0011);
        let under = flashAt(distance(p.xz, zero.xz))*soaked*(1.35-.95*d)+scattering;
        color = (color*sigma+c*(bright+under+moonLight*moon*1.15+above))/max(.0000001,sigma+c); sigma += c;
      }
    }
    // Condensation is suspended in a moist layer behind the passing front.
    // Powder is a separate, terrain-bound volume. Both survive empty gas cells.
    if (!grey && slab && v.state.w>250. && sigma<.028) {
      let sphereGap=v.state.w-distance(p,zero);
      let reach=1.-smoothstep(6000.,12400.,v.state.w);
      if (reach>.0 && sphereGap > -510. && sphereGap<1710.) {
        let qWind=noiseOf(p/vec3f(1.,.88,1.)-vec3f(0.,38.*v.eye.w,0.),875.);
        let small=noiseOf(p+qWind.xyz*94.,216.);
        let height=passHeight(p.xz);
        let agl=p.y-height;
        let r=distance(p.xz,zero.xz);
        let rise=smoothstep(.6,1.9,v.eye.w)*(1.-smoothstep(2.56,5.25,v.eye.w));
        let wake=sphereGap-135.-.036*v.state.w+84.*(qWind.r-.5)+38.*(small.a-.5);
        let damp=noiseAt(p/1910.+vec3f(.17,.43,.06));
        let vapor=rise*smoothstep(60.,285.,agl)*(1.-smoothstep(610.,1920.,p.y+1030.*(damp.g-.5)))*
          smoothstep(.24,.71,.64*damp.b+.36*damp.g+.25*(qWind.g-.5)+.045*(small.r-.5))*
          smoothstep(-91.,-6.,wake)*(1.-smoothstep(38.,250.+124.*damp.r,wake))*.000455;
        var scud=0.;
        if(agl<340. && agl>=0. && r>200. && height<1490.) {
          let dir=(p.xz-zero.xz)/max(r,1.);
          let here=vec3f(p.x,height,p.z);
          let upslope=passHeight(p.xz+dir*148.)-height;
          let toe=smoothstep(39.,113.,upslope);
          let screen=max(passHeight(p.xz-dir*180.)-height*.94,passHeight(p.xz-dir*485.)-height*.83);
          let access=1.-smoothstep(35.,160.,screen);
          let lag=v.state.w-distance(here,zero)+116.*(qWind.b-.5)+67.*(small.r-.5);
          let lift=(49.+158.*qWind.r+86.*small.g)*(1.+.32*toe);
          // A second puff curls back locally from exposed cliff feet.
          let rollBack = lag-116.*(small.a-.5)-1.4*agl;
          let rebound=toe*smoothstep(182.,392.,rollBack)*(1.-smoothstep(401.,735.,rollBack))*
            smoothstep(.09,.65,damp.r+.35*(qWind.g-.5));
          let first=smoothstep(-38.,106.,lag)*(1.-smoothstep(112.,613.,lag));
          let snow=smoothstep(.19,.62,qWind.g+.24*(small.a-.5)+.26*(damp.r-.5));
          scud=.0071*access*snow*(first+.54*rebound)*(1.-smoothstep(5.,lift,agl))*
            (1.-smoothstep(450.,1410.,height))*(1.-smoothstep(130.,330.,abs(upslope)));
        }
        let density=(scud+vapor)*reach;
        if(density>1e-6) {
          let light=spillAt(p).rgb*.84+flashAt(r)*.28+moonLight*1.25;
          let occlusion=exp(-max(.0,scud)*48.*(1.-smoothstep(4.,190.,agl)));
          let powder=light*(.20+.67*qWind.g+.23*small.r)*occlusion+moonLight*scud*7.;
          let drop=vec3f(.114,.129,.15)+min(light,vec3f(3.))*vec3f(.66,.72,.81);
          color=(sigma*color+reach*(vapor*drop+scud*powder))/(sigma+density);
          sigma+=density;
        }
        let sampleSpan=mix(68.,32.,rise*smoothstep(55.,265.,agl));
        jump=min(jump,sampleSpan); free=min(free,sampleSpan);
      } else if(reach>0.) { jump=min(jump,max(74.,abs(sphereGap-530.)-980.)); }
    }
    // Entrained fog across the foot of the ball. Integrate in front of
    // the ridgeline so the terrain still hides the actual gas behind it.
    if (!grey && slab && p.y<890. && v.eye.w>.12 && v.eye.w<6. && sigma<.024) {
      let r = distance(p.xz,zero.xz);
      let eddy = noiseOf(p+vec3f(0.,-27.*v.eye.w,0.),1780.);
      let band = 1.-smoothstep(90.,365.,abs(p.y-135.+385.*(eddy.a-.5)));
      let mist = (.0015+.0038*(1.-smoothstep(1000.,1650.,r)))*band*smoothstep(.10,.74,eddy.g+.18*eddy.a)*
        (1.-smoothstep(1310.,2510.,r))*smoothstep(.12,1.,v.eye.w)*(1.-smoothstep(3.,6.,v.eye.w));
      let warm = vec3f(.79,.66,.48)*(.39+.93*eddy.g);
      color = mix(color,warm,mist/max(.000001,mist+sigma));
      sigma += mist;
      jump = min(jump,94.); free = min(free,94.);
    }
    // Volumetric radial base-surge dust collar hugging the valley floor around the stem foot.
    if (!grey && v.eye.w > 4.5 && p.y < 920. && sigma < .024) {
      let r = distance(p.xz, zero.xz);
      let surgeR = 720. + 52.*min(v.eye.w, 48.);
      if (r < surgeR + 750.) {
        let gh = passHeight(p.xz);
        let agl = p.y - gh;
        let surgeH = (195. + 175.*exp(-pow((r - surgeR*.58)/max(320., surgeR*.34), 2.))) * smoothstep(4.5, 13., v.eye.w);
        if (agl > -20. && agl < surgeH*1.35) {
          let sq = noiseOf(p - vec3f((p.xz-zero.xz)/max(r,1.)*v.eye.w*26., 0.).xzy, 680.);
          let sf = noiseOf(p*1.9 + sq.xyz*95., 260.);
          let profile = smoothstep(-10., 45., agl) * (1.-smoothstep(surgeH*.45, surgeH*(.92+.42*sq.g), agl));
          let ring = (1.-smoothstep(surgeR*.72, surgeR*1.28+320.*(sq.r-.5), r)) * smoothstep(140., 420., r);
          let dens = .0038 * profile * ring * smoothstep(.24, .74, .65*sq.g + .35*sf.a);
          if (dens > 1e-5) {
            let sLit = (spillAt(p).rgb*1.1 + vec3f(.42,.15,.04)*exp(-r*.0012)*smoothstep(5.,18.,v.eye.w)*(1.-smoothstep(42.,68.,v.eye.w)))*(.28+.85*sq.r) + moonLight*(.45+.95*sf.g);
            color = (color*sigma + dens*sLit*vec3f(.62,.54,.49)) / max(1e-6, sigma+dens);
            sigma += dens;
          }
          jump = min(jump, 46.); free = min(free, 46.);
        }
      }
    }
    if (dew) { jump=min(jump,22.); free=min(free,17.); }
    if (sigma > 1e-5) {
      if (!fine) { fine = true; if (stride > dx) { continue; } }
      // Cloud without fire in it is coarser than the grid of the fire. What lies
      // behind a nearly solid front hardly shows, so it is read in longer steps.
      if (bare) { stride = max(stride, min(max(29., t*.009), free)); }
      stride *= 1.+1.1*smoothstep(.55, .95, 1.-through);
      stride = min(stride, limit-t);
      let kept = exp(-sigma*stride);
      if (!grey) { color = mix(color, haze, 1.-exp(-pow(t*.000031,1.7))); }
      sum += through*(1.-kept)*color; far += through*(1.-kept)*t; through *= kept;
      if (through < .04) { through = 0.; break; }
      t += stride;
    } else {
      fine = false;
      t += max(stride, jump*(.8+.2*dither));
    }
  }
  let seen = far/max(1e-4, 1.-through);
  if (through > 0.) {
    var behind: vec3f;
    if (grey) { behind = vec3f(select(mix(.20,.12,saturate(rd.y*1.6)), .10, rd.y < 0.)); }
    else if (peak < min(ground,60000.)) { behind = passLight(eye+rd*peak,rd,peak); }
    else if (ground < 60000.) {
      let p = eye+rd*ground; let a = noiseAt(vec3f(p.x,0.,p.z)/2600.); let b = noiseAt(vec3f(p.x,0.,p.z)/420.); let r = distance(p.xz, zero.xz);
      let burnt = 1.-smoothstep(2100.,3600.,r+1300.*(a.a-.5)); let L = spillAt(p).rgb+flashAt(r)*.45+vec3f(.004,.007,.012);
      behind = L*mix(vec3f(.55,.57,.62),vec3f(.05,.04,.035),burnt)*(.55+.9*b.a);
      // Read the valley road, darker treeline and scoured slopes through breaks.
      let track = abs(p.x-55.*sin(p.z*.002)-100.*sin(p.z*.00078));
      let pine = smoothstep(90.,280.,track)*smoothstep(.37,.59,b.b+.75*(a.r-.5));
      behind *= (.36+.93*a.g)*(1.-.72*pine)*(1.-.67*(1.-smoothstep(9.,24.,track)));
      // Lifted snow and dust fill the air between the ground and the clouds.
      let under = min(380., eye.y)/max(.02, -rd.y); let murk = (1.-exp(-under/1150.))*smoothstep(.4, 4., v.eye.w);
      let puff = noiseAt((p+vec3f(0.,v.eye.w*9.,0.)-rd*under*.5)/1700.);
      behind = mix(behind, (spillAt(p).rgb*.42+flashAt(r+250.)*.19)*vec3f(.90,.68,.50)*(.45+1.1*puff.g)+vec3f(.003,.005,.009), murk*.46);
      behind = mix(behind, haze, 1.-exp(-pow(ground*.000052,1.7)));
    } else { behind = night(vec3f(rd.x,max(rd.y,.012),rd.z))+airAt(rd)+stars(rd)*.055*smoothstep(-.01,.10,rd.y)/(1.+v.right.w*40.); }
    // The fallback plane and the horizon meet the same tinted air.
    let farAir = smoothstep(19500.,28000.,limit)*(1.-smoothstep(-.032,.028,rd.y));
    if (!grey) { behind = mix(behind,haze,farAir); }
    sum += through*behind;
  }
  if (!grey) {
    sum += glow;
    // The carrier lamps catch the road through the cleft before ignition.
    let roadSite=vec3f(1.,27.,-12.)-eye;
    let miss=length(cross(rd,roadSite))/length(roadSite);
    let lampVis=(1.-smoothstep(.0,.09,v.eye.w))*smoothstep(.965,.99,dot(rd,normalize(roadSite)))*
      smoothstep(.90,.992,limit/length(roadSite))*through;
    let size=mix(.00077,.00103,1.-smoothstep(3200.,7900.,length(roadSite)));
    let rangeFall=mix(.078,1.,1.-smoothstep(4000.,13200.,length(roadSite)));
    sum+=vec3f(1.35,.86,.37)*lampVis*rangeFall*(exp(-miss/size)+.047*exp(-miss*210.));
    let stop = mix(min(seen,limit),limit,smoothstep(.64,.99,through));
    let age = v.eye.w;
    // A sightline through the torn deck sees the same lit atmosphere
    // whether it ends on the far ground, a mountain or a wisp of cloud.
    let rise = smoothstep(.08,.7,age)*(1.-smoothstep(3.,7.,age));
    let distanceToGas = max(1.,length(eye-v.crown.xyz));
    let sight = length(cross(rd,v.crown.xyz-eye))/max(300.,v.crown.w);
    let forward = smoothstep(.7,.95,dot(rd,(v.crown.xyz-eye)/distanceToGas));
    let glowPath = rise*forward*exp(-sight*sight*.64)*smoothstep(.42,.91,stop/distanceToGas);
    sum += vec3f(.28,.225,.161)*glowPath;
    let high = veil(rd,stop,3860.+7.*age,4850.,825.,max(0.,age-16.),1.);
    let low = veil(rd,stop,2290.+6.*age,4890.,603.,max(0.,age-5.),-.7);
    let veilFade = smoothstep(.045, .14, rd.y);
    sum = (sum*(1.-high.a*veilFade)+high.rgb*veilFade)*(1.-low.a*veilFade)+low.rgb*veilFade;
    let bearing = normalize(v.crown.xyz-eye);
    let dusk = smoothstep(13.,35.,age)*smoothstep(2000.,9000.,length(v.crown.xyz-eye));
    let halo = exp(-length(rd-bearing)*6.);
    let band = exp(-abs(rd.y-.064)*12.);
    let veilLight = vec3f(.024,.012,.007)*halo+vec3f(.010,.012,.018)*band;
    // Use optical distance to the far bank for sky, terrain and deck.
    // The terrain hit can drop out of range at the lip of the saddle.
    let lowAir = noiseAt((eye+rd*15700.)/2750.);
    let height = rd.y+.026+.018*(lowAir.a-.5);
    let saddle = exp(-pow(abs(height)*13.2,2.));
    let farMist = vec3f(.019,.025,.041)+veilLight*.72+vec3f(.009,.007,.005)*lowAir.r;
    let back = smoothstep(18500.,26000.,stop);
    let relief = smoothstep(7500.,18500.,stop);
    let atmosphere = clamp(.15*relief+.85*back,0.,1.);
    sum += dusk*veilLight*(.05+.95*through)*smoothstep(4200.,11500.,stop);
    sum = mix(sum,farMist,dusk*atmosphere*mix(saddle,1.,back*(1.-smoothstep(-.05,.034,rd.y)))*(.06+.94*through));
  }
  // The unlit diagnostic uses its own intensity range. Publish each pixel once.
  var pixel = vec4f(min(sum, vec3f(2000.)), 1.-through);
  if (v.mode.x > 1.5 && v.mode.x < 2.5) { pixel = vec4f(vec3f(count/v.fine.w)/greyRange, 1.); }
  else if (grey) { pixel = vec4f(sum/greyRange, 1.-through); }
  textureStore(out, id.xy, pixel);
  textureStore(depth, id.xy, vec4f(select(seen, limit, through > .6)));
}`;

// Puts the noisy small picture on top of what earlier frames already found.
export const settleCode = shared + /* wgsl */`
@group(0) @binding(4) var now: texture_2d<f32>;
@group(0) @binding(5) var depth: texture_2d<f32>;
@group(0) @binding(6) var old: texture_2d<f32>;
@group(0) @binding(7) var out: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var vel: texture_3d<f32>;
fn squeeze(c: vec3f) -> vec3f { return c/(1.+luma(c)); }
fn stretch(c: vec3f) -> vec3f { return c/max(1e-4, 1.-luma(c)); }
// Catmull-Rom in five taps. Plain blending would blur the picture a little
// more every frame that it is carried along.
fn carried(uv: vec2f) -> vec3f {
  let at = uv*v.size.zw; let c = floor(at-.5)+.5; let f = at-c;
  let w0 = f*(-.5+f*(1.-.5*f)); let w1 = 1.+f*f*(-2.5+1.5*f); let w2 = f*(.5+f*(2.-1.5*f)); let w3 = f*f*(-.5+.5*f);
  let w = w1+w2; let a = (c-1.)/v.size.zw; let b = (c+w2/w)/v.size.zw; let d = (c+2.)/v.size.zw;
  let k = vec4f(w.x*w0.y, w0.x*w.y, w3.x*w.y, w.x*w3.y); let m = w.x*w.y;
  let sum = squeeze(textureSampleLevel(old, lin, b, 0.).rgb)*m
    +squeeze(textureSampleLevel(old, lin, vec2f(b.x,a.y), 0.).rgb)*k.x+squeeze(textureSampleLevel(old, lin, vec2f(a.x,b.y), 0.).rgb)*k.y
    +squeeze(textureSampleLevel(old, lin, vec2f(d.x,b.y), 0.).rgb)*k.z+squeeze(textureSampleLevel(old, lin, vec2f(b.x,d.y), 0.).rgb)*k.w;
  return max(vec3f(0.), sum/(m+k.x+k.y+k.z+k.w));
}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy)+.5)/v.size.zw; if (any(uv > vec2f(1.))) { return; }
  let at = uv*v.size.xy-v.jitter.xy; let c = vec2i(floor(at)); let top = vec2i(v.size.xy)-1;
  var sum = vec3f(0.); var weight = 0.; var m1 = vec3f(0.); var m2 = vec3f(0.); var near = 1e9; var spread_ = 0.; var middle = 1e9;
  // The limits for the past fade smoothly from pixel to pixel, or the small
  // picture would show through as blocks.
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(c+vec2i(x,y), vec2i(0), top); let s = squeeze(textureLoad(now, q, 0).rgb);
    let d = vec2f(q)+.5-at; let w = exp(-dot(d,d)*4.5); sum += s*w; weight += w; let g = exp(-dot(d,d)*.9); m1 += s*g; m2 += s*s*g; spread_ += g; let far = textureLoad(depth, q, 0).x; near = min(near, far); if (x == 0 && y == 0) { middle = far; }
  } }
  let fresh = sum/weight; m1 /= spread_;
  let tolerance = select(.004, .004/greyRange, greyAt(uv.x));
  let dev = sqrt(max(vec3f(0.), m2/spread_-m1*m1))+tolerance;
  // At an edge the nearer surface decides the motion, inside a surface its own depth does.
  if (middle < near*1.12) { near = middle; }
  let ndc = uv*2.-1.; let rd = normalize(v.way.xyz+v.right.xyz*ndc.x-v.up.xyz*ndc.y);
  // Where this piece of cloud was in the previous picture. The gas has moved too.
  let here = v.eye.xyz+rd*near; let q = inBox(parcel(here)); var moved = vec3f(0.);
  if (holds(q)) { moved = textureSampleLevel(vel, lin, q, 0.).xyz*v.eye0.w;
    let past = v.eye.w-v.eye0.w;
    let before = spreadOf(past,here.y-moved.y,v.crown.y-118.*v.eye0.w);
    let from_ = (parcel(here).xz-zero.xz-moved.xz)*before+zero.xz;
    moved = vec3f(here.x-from_.x,moved.y,here.z-from_.y);
  }
  let p = here-moved-v.eye0.xyz; let z = dot(p, v.way0.xyz);
  let was = vec2f(dot(p,v.right0.xyz)/(z*dot(v.right0.xyz,v.right0.xyz)), -dot(p,v.up0.xyz)/(z*dot(v.up0.xyz,v.up0.xyz)))*.5+.5;
  // A sample that fell close to this pixel counts for more.
  var blend = clamp(.16*weight, .05, .16); var last = vec3f(0.);
  if (v.mode.z > .5 || greyAt(was.x) != greyAt(uv.x) || z <= 0. || any(was < vec2f(0.)) || any(was > vec2f(1.))) { blend = 1.; }
  else {
    // Pull a colour that no longer fits towards the mean, all channels alike, so no hue appears.
    last = carried(was); let off = abs(last-m1)/(1.7*dev); last = m1+(last-m1)/max(1., max(off.x, max(off.y, off.z)));
  }
  textureStore(out, id.xy, vec4f(stretch(mix(last, fresh, blend)), 1.));
}`;

export const shrinkCode = /* wgsl */`
@group(0) @binding(0) var lin: sampler;
@group(0) @binding(1) var from_: texture_2d<f32>;
@group(0) @binding(2) var out: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = vec2f(textureDimensions(out)); let uv = (vec2f(id.xy)+.5)/n; let e = .5/n; var s = vec3f(0.);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { s += textureSampleLevel(from_, lin, uv+vec2f(f32(x),f32(y))*e, 0.).rgb*f32((2-abs(x))*(2-abs(y)))/16.; } }
  textureStore(out, id.xy, vec4f(s, 1.));
}`;
export const growCode = /* wgsl */`
@group(0) @binding(0) var lin: sampler;
@group(0) @binding(1) var small: texture_2d<f32>;
@group(0) @binding(2) var same: texture_2d<f32>;
@group(0) @binding(3) var out: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy)+.5)/vec2f(textureDimensions(out)); let e = 1./vec2f(textureDimensions(small)); var s = vec3f(0.);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { s += textureSampleLevel(small, lin, uv+vec2f(f32(x),f32(y))*e, 0.).rgb*f32((2-abs(x))*(2-abs(y)))/16.; } }
  textureStore(out, id.xy, vec4f(mix(textureLoad(same, id.xy, 0).rgb, s, .58), 1.));
}`;

// The lens closes for the fire and opens again, more slowly, as it fades.
export const meterCode = shared + /* wgsl */`
@group(0) @binding(4) var small: texture_2d<f32>;
@group(0) @binding(5) var<storage, read_write> lens: vec4f;
@compute @workgroup_size(1) fn main() {
  let n = vec2i(textureDimensions(small)); var sum = 0.;
  for (var y = 0; y < n.y; y++) { for (var x = 0; x < n.x; x++) { sum += pow(luma(textureLoad(small, vec2i(x,y), 0).rgb), 3.); } }
  let bright = pow(sum/f32(n.x*n.y)+1e-12, 1./3.);
  let want = min(3.0, 1.15/pow(max(bright, .02), .80));
  let speed = select(1.6, mix(7., 1.9, v.up.w), want < lens.x);
  lens.x = select(exp(mix(log(max(lens.x,1e-4)), log(want), 1.-exp(-v.jitter.w*speed))), want, v.mode.z > .5);
  lens.y = bright;
}`;

export const developCode = shared + /* wgsl */`
@group(0) @binding(4) var picture: texture_2d<f32>;
@group(0) @binding(5) var bloom: texture_2d<f32>;
@group(0) @binding(6) var<storage, read> lens: vec4f;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u)*2.-1., f32(i & 2u)*2.-1., 0., 1.); }
fn hash1(p0: vec3f) -> f32 { var p = fract(p0*.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
@fragment fn develop(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let uv = at.xy/v.size.zw; var c = textureSampleLevel(picture, lin, uv, 0.).rgb;
  if (greyAt(uv.x)) { return vec4f(pow(saturate(c*greyRange), vec3f(1./2.2)), 1.); }
  let around = textureSampleLevel(bloom, lin, uv, 0.).rgb;
  // The settled picture is a little soft. Sharpen against the neighbours, never past them by much.
  // Skip sharpening on restart frames, which only hold a single dithered sample.
  if (v.mode.z < .5) {
    let px = 1.3/v.size.zw;
    let n1 = textureSampleLevel(picture, lin, uv+vec2f(px.x,0.), 0.).rgb; let n2 = textureSampleLevel(picture, lin, uv-vec2f(px.x,0.), 0.).rgb;
    let n3 = textureSampleLevel(picture, lin, uv+vec2f(0.,px.y), 0.).rgb; let n4 = textureSampleLevel(picture, lin, uv-vec2f(0.,px.y), 0.).rgb;
    let edge = c/max(vec3f(1e-5), (n1+n2+n3+n4)*.25); c *= clamp(pow(edge, vec3f(1.42)), vec3f(.74), vec3f(1.30));
  }
  c = mix(c, around, .08);
  // Burn in the bright areas, as a printer would. The folds inside keep their contrast.
  let area = luma(around)*lens.x*v.jitter.z; c *= pow(max(1., area/.8), -.22);
  c *= lens.x*v.jitter.z*(1.-.10*pow(length(uv-.5)*1.20,2.));
  // AgX, after the polynomial fit by Benjamin Wrensch.
  let into = mat3x3f(.842479062253094,.0423282422610123,.0423756549057051,.0784335999999992,.878468636469772,.0784336,.0792237451477643,.0791661274605434,.879142973793104);
  let back = mat3x3f(1.19687900512017,-.0528968517574562,-.0529716355144438,-.0980208811401368,1.15190312990417,-.0980434501171241,-.0990297440797205,-.0989611768448433,1.15107367264116);
  c = into*c; c = saturate((log2(max(c,vec3f(1e-10)))+12.47393)/(4.026069+12.47393));
  let x2 = c*c; let x4 = x2*x2;
  c = 15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+.4298*x2+.1191*c-.00232;
  let y = luma(c);
  c = pow(max(c,vec3f(0.)),vec3f(1.18)); c = mix(vec3f(luma(c)),c,1.32); c = saturate(back*c);
  c += (hash1(vec3f(at.xy,v.mode.y%97.))+hash1(vec3f(at.xy+71.,v.mode.y%97.))-1.)*.012*(1.-.6*y);
  return vec4f(saturate(c), 1.);
}`;
