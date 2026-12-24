// Gas, light and picture for the shots above the clouds.
// Lengths are metres and times are seconds after the first light, unless a
// comment says "cells". Grid x and z are level, y points up.
#include <metal_stdlib>
using namespace metal;

struct Sim {
  float dx, dt, tau, buoyancy;
  float3 origin; float confine;
  float radius, seed, skin, dustRate;
  uint reset; uint step; float2 lean; float kick, ring, rough, stir, churn, pad;
};

constexpr sampler lin(filter::linear, address::clamp_to_edge, coord::pixel);
constexpr sampler zero(filter::linear, address::clamp_to_zero, coord::pixel);
constexpr sampler wrap(filter::linear, address::repeat, coord::normalized);

typedef texture3d<float, access::sample> Vol;
typedef texture3d<float, access::write> VolOut;

static float3 dims(Vol t) { return float3(t.get_width(), t.get_height(), t.get_depth()); }
// Tiling noise: r gradient noise, g billows, b fine billows, a gradient fbm.
static float4 noiseAt(Vol n, float3 p) { return n.sample(wrap, p, level(0)); }

// ---- Noise -----------------------------------------------------------------
static float3 hash3(int3 c, int period) {
  uint3 q = uint3(((c % period) + period) % period);
  uint n = q.x*1597334677u ^ q.y*3812015801u ^ q.z*2798796415u;
  n = (n ^ (n >> 15))*2246822519u; n ^= n >> 13;
  uint3 v = uint3(n, n*3266489917u, n*668265263u);
  v ^= v >> 16;
  return float3(v & 0xffffffu)/16777215.;
}
static float gradient(float3 p, int period) {
  int3 i = int3(floor(p)); float3 f = fract(p), u = f*f*f*(f*(f*6.-15.)+10.);
  float v[8];
  for (int k = 0; k < 8; k++) {
    int3 o = int3(k&1, (k>>1)&1, k>>2);
    v[k] = dot(normalize(hash3(i+o, period)*2.-1. + 1e-4), f-float3(o));
  }
  return mix(mix(mix(v[0],v[1],u.x), mix(v[2],v[3],u.x), u.y), mix(mix(v[4],v[5],u.x), mix(v[6],v[7],u.x), u.y), u.z);
}
static float cells(float3 p, int period) {
  int3 i = int3(floor(p)); float best = 9.;
  for (int z=-1; z<=1; z++) for (int y=-1; y<=1; y++) for (int x=-1; x<=1; x++) {
    int3 o = int3(x,y,z);
    float3 d = float3(o) + hash3(i+o+91, period) - fract(p);
    best = min(best, dot(d,d));
  }
  return 1.-min(1., sqrt(best));
}
kernel void makeNoise(VolOut out [[texture(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = (float3(id)+.5)/float(out.get_width());
  float g = 0., a = .5;
  for (int o = 0; o < 4; o++) { g += a*gradient(p*float(6<<o), 6<<o); a *= .5; }
  float b1 = .62*cells(p*6.,6) + .26*cells(p*12.,12) + .12*cells(p*24.,24);
  float b2 = .60*cells(p*14.,14) + .27*cells(p*28.,28) + .13*cells(p*56.,56);
  out.write(float4(gradient(p*8.,8)*.9+.5, b1, b2, g*1.1+.5), id);
}

// ---- Gas -------------------------------------------------------------------
// Velocity sits on the lower faces of each cell, in cells per second.
static float3 flowAt(Vol v, float3 p) {
  return float3(v.sample(lin, p+float3(.5,0,0)).x, v.sample(lin, p+float3(0,.5,0)).y, v.sample(lin, p+float3(0,0,.5)).z);
}
static float3 back(Vol v, float3 p, float dt) {
  float3 a = flowAt(v, p), b = flowAt(v, p-.5*dt*a), c = flowAt(v, p-.75*dt*b);
  return p - dt*(2.*a+3.*b+4.*c)/9.;
}

// The ball at a given radius, half of it above the ground, with a ragged skin.
kernel void ignite(VolOut scal [[texture(0)]], VolOut vel [[texture(1)]], VolOut disp [[texture(2)]],
    VolOut w1 [[texture(3)]], VolOut w2 [[texture(4)]], Vol noise [[texture(5)]],
    constant Sim& s [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = s.origin + (float3(id)+.5)*s.dx;
  float3 centre = float3(18., 5.+.10*s.radius, -780.);
  float3 rel = p-centre;
  float r = length(rel);
  float3 way = rel/max(1.,r);
  float4 n = noiseAt(noise, way*.33+.5+s.seed), m = noiseAt(noise, way*.11+s.seed*.7);
  float skin = s.radius*(1.+s.rough*(.10*(m.a-.5)+.16*(n.g-.55))+.05*(n.b-.5));
  // Small dents in the skin are where the heavy cold air starts to break in.
  float4 d1 = noiseAt(noise, p/2100.+s.seed), d2 = noiseAt(noise, p/1000.+s.seed*.3);
  skin += (s.stir>0. ? 3. : 0.)*(26.*(d1.g-.5)+17.*(d1.b-.5)+9.*(d2.b-.5))*smoothstep(0.,200.,p.y);
  float body = smoothstep(s.dx*1.1, -s.dx*1.1, r-skin);
  float4 inside = noiseAt(noise, p/2600.+s.seed);
  // Surface material sits low in the middle of a contact burst.
  float dirt = body*smoothstep(.75, .15, length(float2(length(rel.xz), max(0.,p.y)*1.1))/s.radius);
  float heat = body*(.86+.34*(inside.a-.5))*(1.-.18*dirt);
  float light = body*(1.+.8*(m.r-.5)*.6+.22*dot(way.xz, s.lean));
  scal.write(float4(light, heat, body, dirt*.8), id);
  float3 swirl = float3(noiseAt(noise,p/1700.).a, noiseAt(noise,p/1700.+.37).a, noiseAt(noise,p/1700.+.71).a)-.5;
  // Eddies of every size the grid can hold, weaker as they get smaller.
  float wide=300., part=s.stir;
  for (int k=0;k<5 && wide>s.dx*4.;k++) {
    float3 q=p/(wide*4.)+float(k)*.193;
    swirl+=part*(float3(noiseAt(noise,q).r,noiseAt(noise,q+.37).r,noiseAt(noise,q+.71).r)-.5);
    wide*=.5; part*=.79;
  }
  // The shock that bounced off the ground has already pushed the ball upward.
  float3 push = float3(0., s.kick*body*smoothstep(0.,.5*s.radius,p.y)*(1.+s.ring*(.8-1.7*pow(length(rel.xz)/s.radius,2.))), 0.);
  vel.write(float4((swirl*50.*body+push)/s.dx, 0.), id);
  disp.write(float4(0.), id); w1.write(float4(0.), id); w2.write(float4(0.), id);
}

kernel void forces(Vol vel [[texture(0)]], Vol scal [[texture(1)]], Vol curl [[texture(2)]], VolOut out [[texture(3)]],
    Vol noise [[texture(4)]], constant Sim& s [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = float3(id)+.5;
  float4 v = vel.read(id);
  float4 a = scal.read(id), b = scal.sample(lin, p-float3(0,1,0));
  // Thin hot gas has little mass of its own, so it answers faster than the
  // plain buoyancy of a mixture would.
  float lift = .5*((a.x-.10*a.w)+(b.x-.10*b.w));
  v.y += s.dt*s.buoyancy*lift*(1.+1.2*saturate(lift))/s.dx;
  // Give back the small eddies that the grid wipes out.
  float3 grad;
  for (int i=0; i<3; i++) { float3 e=0.; e[i]=1.; grad[i]=length(curl.sample(lin,p+e).xyz)-length(curl.sample(lin,p-e).xyz); }
  float3 f = cross(grad/(length(grad)+1e-4), curl.read(id).xyz);
  v.xyz += s.dt*s.confine*f*smoothstep(.01,.12,a.z);
  // The real flow breaks into eddies far smaller than a cell. Their push on the
  // smallest eddies the grid can hold is put in by hand, strongest at the skin.
  if (s.churn>0. && a.z+a.w>.01) {
    float edge=0.; for (int i=0;i<3;i++) { float3 e=0.; e[i]=1.5; edge+=pow(scal.sample(zero,p+e).x-scal.sample(zero,p-e).x,2.); }
    float speed=length(flowAt(vel,p))*s.dx;
    float force=(.25+1.6*saturate(sqrt(edge)))*smoothstep(8.,110.,speed);
    float3 w=s.origin+p*s.dx+float3(23.,-70.,17.)*s.tau, push=0.; float wide=s.dx*13., part=1.;
    for (int k=0;k<2;k++) {
      float3 q=w/(wide*8.)+float(k)*.317;
      push+=part*(float3(noiseAt(noise,q).r,noiseAt(noise,q+.37).r,noiseAt(noise,q+.71).r)-.5); wide*=.52; part*=.8;
    }
    v.xyz+=s.dt*s.churn*25.*mix(1.,.35,smoothstep(5.,18.,s.tau))*force*push/s.dx;
  }
  out.write(v, id);
}
kernel void curlOf(Vol vel [[texture(0)]], VolOut out [[texture(1)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = float3(id)+.5;
  float3 x = flowAt(vel,p+float3(1,0,0))-flowAt(vel,p-float3(1,0,0));
  float3 y = flowAt(vel,p+float3(0,1,0))-flowAt(vel,p-float3(0,1,0));
  float3 z = flowAt(vel,p+float3(0,0,1))-flowAt(vel,p-float3(0,0,1));
  out.write(float4(.5*float3(y.z-z.y, z.x-x.z, x.y-y.x), 0), id);
}

kernel void advectFlow(Vol vel [[texture(0)]], VolOut out [[texture(1)]], constant Sim& s [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = float3(id)+.5, r;
  for (int i=0; i<3; i++) { float3 q=p; q[i]-=.5; r[i]=flowAt(vel, back(vel,q,s.dt))[i]; }
  out.write(float4(r,0), id);
}
kernel void sharpenFlow(Vol vel [[texture(0)]], Vol hat [[texture(1)]], VolOut out [[texture(2)]],
    constant Sim& s [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = float3(id)+.5, r; float3 first = hat.read(id).xyz;
  for (int i=0; i<3; i++) {
    float3 q=p; q[i]-=.5;
    float again = flowAt(hat, back(vel,q,-s.dt))[i];
    float value = first[i]+.5*(vel.read(id)[i]-again);
    float3 o=0.; o[i]=.5;
    float3 c = floor(back(vel,q,s.dt)+o-.5)+.5;
    float lo=1e9, hi=-1e9;
    for (int k=0;k<8;k++) { float w=vel.sample(lin,c+float3(k&1,(k>>1)&1,k>>2))[i]; lo=min(lo,w); hi=max(hi,w); }
    r[i]=clamp(value,lo,hi);
  }
  if (id.y==0) r.y=0.;
  // Let the sides breathe without reflecting.
  float3 n=dims(vel); float edge=min(min(p.x,n.x-p.x),min(p.z,n.z-p.z));
  out.write(float4(r*mix(.97,1.,smoothstep(0.,8.,edge)),0), id);
}

kernel void advectGas(Vol vel [[texture(0)]], Vol scal [[texture(1)]], VolOut out [[texture(2)]],
    constant Sim& s [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  out.write(scal.sample(zero, back(vel,float3(id)+.5,s.dt)), id);
}
kernel void sharpenGas(Vol vel [[texture(0)]], Vol scal [[texture(1)]], Vol hat [[texture(2)]], VolOut out [[texture(3)]],
    Vol noise [[texture(4)]], constant Sim& s [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p = float3(id)+.5, b = back(vel,p,s.dt);
  float4 value = hat.read(id)+.5*(scal.read(id)-hat.sample(zero, back(vel,p,-s.dt)));
  float3 c = floor(b-.5)+.5; float4 lo=1e9, hi=-1e9;
  for (int k=0;k<8;k++) { float4 w=scal.sample(zero,c+float3(k&1,(k>>1)&1,k>>2)); lo=min(lo,w); hi=max(hi,w); }
  value = clamp(value,lo,hi);
  // The skin loses its heat to the sky first. The inside stays covered.
  float3 g;
  for (int i=0;i<3;i++) { float3 e=0.; e[i]=1.5; g[i]=scal.sample(zero,p+e).z-scal.sample(zero,p-e).z; }
  float open = saturate(length(g)*1.5+.25*(1.-value.z));
  value.y /= 1.+s.dt*s.skin*open*value.y*value.y;
  // Wind along the ground picks up earth.
  if (id.y<3) {
    float3 v = flowAt(vel,p)*s.dx;
    float r = distance(s.origin.xz+p.xz*s.dx, float2(18.,-780.));
    // Bare soil, rock and wet ground give up very different amounts of earth.
    float2 at=s.origin.xz+p.xz*s.dx; float4 soil=noiseAt(noise,float3(at.x/2600.,s.tau*.011,at.y/2600.)+.21);
    float gives=s.stir>0. ? mix(.12,2.1,smoothstep(.38,.74,soil.g*.6+soil.b*.4)) : 1.;
    value.w += s.dt*s.dustRate*gives*smoothstep(12.,70.,length(v.xz))*smoothstep(4200.,2400.,r)*(1.-saturate(value.w));
  }
  float3 n=dims(vel); float edge=min(min(p.x,n.x-p.x),min(min(p.z,n.z-p.z),n.y-p.y));
  out.write(max(value*mix(.9,1.,smoothstep(0.,5.,edge)),0.), id);
}
// Where the air came from, in cells. The clouds and the fine billows ride on it.
kernel void advectOrigin(Vol vel [[texture(0)]], Vol from [[texture(1)]], VolOut out [[texture(2)]],
    constant Sim& s [[buffer(0)]], constant uint& reset [[buffer(1)]], uint3 id [[thread_position_in_grid]]) {
  if (reset) { out.write(float4(0.), id); return; }
  float3 p = float3(id)+.5, b = back(vel,p,s.dt);
  out.write(float4(from.sample(zero,b).xyz+b-p, 0), id);
}

kernel void divergence(Vol vel [[texture(0)]], VolOut out [[texture(1)]], uint3 id [[thread_position_in_grid]]) {
  float3 v=vel.read(id).xyz; uint3 n=uint3(dims(vel));
  if (any(id+1>=n)) { out.write(float4(0.), id); return; }
  float x=vel.read(id+uint3(1,0,0)).x, y=vel.read(id+uint3(0,1,0)).y, z=vel.read(id+uint3(0,0,1)).z;
  out.write(float4(x-v.x + y-(id.y==0 ? 0. : v.y) + z-v.z), id);
}
// Closed ground, open air on every other side.
static float around(Vol p, int3 id, int3 n, float self) {
  if (id.y<0) return self;
  if (any(id<0) || any(id>=n)) return -self;
  return p.read(uint3(id)).x;
}
static float sum6(Vol p, uint3 id, float self) {
  int3 i=int3(id), n=int3(dims(p));
  return around(p,i+int3(1,0,0),n,self)+around(p,i-int3(1,0,0),n,self)+around(p,i+int3(0,1,0),n,self)
       +around(p,i-int3(0,1,0),n,self)+around(p,i+int3(0,0,1),n,self)+around(p,i-int3(0,0,1),n,self);
}
kernel void relax(Vol p [[texture(0)]], Vol rhs [[texture(1)]], VolOut out [[texture(2)]], constant uint& finest [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  if (finest && any(id+1>=uint3(dims(p)))) { out.write(float4(0.), id); return; }
  float self=p.read(id).x;
  out.write(float4(mix(self,(sum6(p,id,self)-rhs.read(id).x)/6.,.86)), id);
}
kernel void residual(Vol p [[texture(0)]], Vol rhs [[texture(1)]], VolOut out [[texture(2)]], constant uint& finest [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  if (finest && any(id+1>=uint3(dims(p)))) { out.write(float4(0.), id); return; }
  float self=p.read(id).x;
  out.write(float4(rhs.read(id).x-(sum6(p,id,self)-6.*self)), id);
}
kernel void restrict_(Vol fine [[texture(0)]], VolOut out [[texture(1)]], uint3 id [[thread_position_in_grid]]) {
  out.write(4.*fine.sample(lin, float3(id)*2.+1.), id);
}
kernel void prolong(Vol coarse [[texture(0)]], Vol p [[texture(1)]], VolOut out [[texture(2)]], uint3 id [[thread_position_in_grid]]) {
  out.write(p.read(id)+coarse.sample(lin,(float3(id)+.5)*.5), id);
}
kernel void clearVol(VolOut out [[texture(0)]], uint3 id [[thread_position_in_grid]]) { out.write(float4(0.), id); }
kernel void project(Vol vel [[texture(0)]], Vol p [[texture(1)]], VolOut out [[texture(2)]], uint3 id [[thread_position_in_grid]]) {
  float3 v=vel.read(id).xyz; float c=p.read(id).x; int3 i=int3(id), n=int3(dims(p));
  v.x-=c-around(p,i-int3(1,0,0),n,c); v.y-=c-around(p,i-int3(0,1,0),n,c); v.z-=c-around(p,i-int3(0,0,1),n,c);
  if (id.y==0) v.y=0.;
  out.write(float4(v,0), id);
}
// How high and how wide the cloud is, for comparison with the measured one.
kernel void measure(Vol scal [[texture(0)]], device atomic_uint* out [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float4 s=scal.read(id);
  if (s.z>.12) {
    float2 c=float2(id.xz)+.5-.5*float2(dims(scal).xz);
    atomic_fetch_max_explicit(&out[0], id.y+1, memory_order_relaxed);
    atomic_fetch_max_explicit(&out[1], uint(length(c)*4.), memory_order_relaxed);
  }
}

kernel void health(Vol vel [[texture(0)]], Vol div [[texture(1)]], device atomic_uint* out [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 v=vel.read(id).xyz; float d=abs(div.read(id).x);
  if (any(isnan(v))) { atomic_fetch_add_explicit(&out[2],1,memory_order_relaxed); return; }
  atomic_fetch_max_explicit(&out[0],uint(min(length(v),1e6)*100.),memory_order_relaxed);
  atomic_fetch_max_explicit(&out[1],uint(min(d,1e6)*1000.),memory_order_relaxed);
}

// ---- Media -----------------------------------------------------------------
struct View {
  float3 eye; float tau;
  float3 right; float tanX;
  float3 up; float tanY;
  float3 forward; float heat;      // kelvin at the hottest point
  float3 origin; float dx;         // gas grid
  float3 coarse; float coarseDx;   // wide light grid
  float pad0; float2 pad1;
  float2 phase; float evaporated; float shock;
  float flash, exposure, veil, blend;
  uint frame, sample; float2 jitter;
  float coarseDy, sigma, crownY, crownR;
};
constant float3 zeroPoint = float3(18.,5.,-780.);
constant float3 moonWay = float3(-.7285,.5875,-.3525);
constant float3 moonLight = float3(.150,.200,.310)*.095;

static float3 planck(float kelvin) {
  if (kelvin<700.) return 0.;
  const float3 um=float3(.612,.549,.465);
  float3 b=1./(pow(um,5.)*(exp(14.388/(um*kelvin*.001))-1.));
  const float3 ref=float3(1./(pow(.612,5.)*(exp(14.388/(.612*6.2))-1.)), 1./(pow(.549,5.)*(exp(14.388/(.549*6.2))-1.)), 1./(pow(.465,5.)*(exp(14.388/(.465*6.2))-1.)));
  b/=ref;
  // Film holds a shorter range than the eye. The hue stays that of the heat.
  float y=dot(b,float3(.2126,.7152,.0722));
  return b/max(y,1e-9)*70.*pow(y,.56);
}

static float4 cubic(Vol t, float3 p) {
  float3 i=floor(p-.5)+.5, f=p-i, f2=f*f, f3=f2*f;
  float3 w0=(1.-3.*f+3.*f2-f3)/6., w1=(4.-6.*f2+3.*f3)/6., w3=f3/6., w2=1.-w0-w1-w3;
  float3 a=w0+w1, b=w2+w3, lo=i-1.+w1/a, hi=i+1.+w3/b;
  float4 s=0.;
  for (int k=0;k<8;k++) {
    bool3 h=bool3(k&1,k&2,k&4); float3 w=select(a,b,h);
    s+=w.x*w.y*w.z*t.sample(zero, select(lo,hi,h));
  }
  return s;
}

// The overcast before the flash. One field for its underside, body and top.
static float deck(Vol noise, float3 p, float3 now, constant View& v, float detail) {
  if (p.y<300. || p.y>1250.) return 0.;
  float4 a=noiseAt(noise,float3(p.x,0.,p.z)/21000.+.13), b=noiseAt(noise,float3(p.x,300.,p.z)/6900.+.41);
  float hills=smoothstep(.25,.80,b.g*.75+b.a*.35);
  float bottom=381.-40.*(b.r-.5), crest=500.+240.*smoothstep(.30,.72,a.a)+330.*hills*hills;
  float h=(p.y-bottom)/max(60.,crest-bottom);
  if (h<-.3||h>1.5) return 0.;
  float body=1.05-h*.55-.55*smoothstep(.55,1.15,h);
  body*=smoothstep(-.10,.10,h);
  float4 c=noiseAt(noise,p*float3(1.,1.25,1.)/1500.);
  body-=(1.-c.g)*.78*smoothstep(-.1,.75,h);
  if (detail>0.) { float4 d=noiseAt(noise,p/330.+c.a*.25); body-=detail*((1.-d.g)*.20+(1.-d.b)*.10); }
  float open=1.;
  if (v.evaporated>1.) {
    float r=length((p-zeroPoint)*float3(1.,.8,1.));
    float4 e=noiseAt(noise,float3(p.x,p.y*.7,p.z)/3300.+.77), f=noiseAt(noise,p/900.);
    r+=(e.a-.5)*3600.+(f.g-.55)*900.+(b.a-.5)*1900.;
    open=smoothstep(v.evaporated-500.,v.evaporated+700.,r);
    body-=.55*(1.-open);
  }
  return saturate(body*3.2)*open;
}

// Snow and dust that the shock tore off the ground still hang over the valley.
static float surge(Vol noise, float3 p, float3 now, constant View& v, float detail) {
  if (now.y>520.) return 0.;
  float r=distance(now.xz,zeroPoint.xz), edge=min(v.shock*.92,6400.);
  if (r>edge) return 0.;
  float4 a=noiseAt(noise,float3(p.x,p.y*1.6,p.z)/1900.+.21), b=noiseAt(noise,p/520.+a.a*.4);
  float tall=70.+300.*a.g*smoothstep(0.,1300.,edge-r)*mix(1.,.55,smoothstep(1500.,6000.,r));
  float body=1.-now.y/tall-(1.-b.g)*.55*detail-(1.-b.b)*.20*detail;
  return saturate(body*2.2)*smoothstep(0.,500.,edge-r)*smoothstep(6400.,4200.,r);
}

struct Gas { float hot, smoke, dust, cloud, kelvin, away; };
static Gas gasAt(float3 p, constant View& v, Vol scal, Vol disp, Vol w1, Vol w2, Vol noise, float detail, float3 normal=0.) {
  Gas g={0,0,0,0,0,distance(p.xz,zeroPoint.xz)};
  float3 q=(p-v.origin)/v.dx, n=dims(scal), born=p;
  if (all(q>0.) && all(q<n)) {
    float big=0., small=0.;
    float4 s;
    if (detail>0.) {
      // Billows finer than the grid travel with the gas in two overlapping
      // phases. They push the surface out along its normal.
      float3 a=p+w1.sample(zero,q).xyz*v.dx, b=p+w2.sample(zero,q).xyz*v.dx+float3(911.,373.,547.);
      float4 na=noiseAt(noise,a/v.pad1.x), nb=noiseAt(noise,b/v.pad1.x);
      float4 ma=noiseAt(noise,a/v.pad1.y+na.a*.30), mb=noiseAt(noise,b/v.pad1.y+nb.a*.30);
      big=na.g*v.phase.x+nb.g*v.phase.y-.52; small=(ma.g*.55+ma.b*.45)*v.phase.x+(mb.g*.55+mb.b*.45)*v.phase.y-.52;
      s=cubic(scal,q-normal*detail*(.153*v.pad1.x*big+.202*v.pad1.y*small)/v.dx);
    } else s=cubic(scal,q);
    if (p.y<1500. || s.z<.5) born=p+disp.sample(zero,q).xyz*v.dx;
    if (s.z+s.w>.004) {
      float rough=.55*big+.45*small;
      g.smoke=smoothstep(.10,.46,s.z+detail*.30*small*smoothstep(0.,.15,s.z));
      g.dust=smoothstep(.05,.50,s.w+detail*rough*.8*smoothstep(0.,.10,s.w));
      // Folds let the inside show. Ridges have met the cold air.
      float heat=s.y*(1.-detail*1.5*rough*smoothstep(1.05,.35,s.y));
      g.kelvin=300.+(v.heat-300.)*pow(saturate(heat*(1.-.35*g.dust*(1.-s.z))),.8);
      g.hot=g.smoke;
    }
  }
  if (p.y<1600. || born.y<1250.) g.cloud=deck(noise,born,p,v,detail)*(1.-g.smoke);
  if (p.y<520.) g.dust=max(g.dust,.42*surge(noise,float3(born.x,p.y,born.z),p,v,.4+.6*detail));
  return g;
}

struct Medium { float3 emit; float sigma; float3 albedo; };
static Medium mediumOf(Gas g, constant View& v) {
  float a=g.smoke*v.sigma, b=g.dust*.020, c=g.cloud*.024;
  Medium m; m.sigma=a+b+c;
  // Oxides of nitrogen tint the young cloud. Water turns it pale later.
  float3 smoke=mix(float3(.50,.30,.20),float3(.70,.66,.64),smoothstep(22.,75.,v.tau));
  m.albedo=(a*smoke+b*mix(float3(.46,.34,.25),float3(.80,.80,.82),smoothstep(1100.,2300.,g.away))+c*.985)/max(1e-6,m.sigma);
  m.emit=a/max(1e-6,m.sigma)*planck(g.kelvin);
  return m;
}

// Averages for the light. Alpha holds extinction per metre.
kernel void mediaFine(Vol scal [[texture(0)]], Vol disp [[texture(1)]], Vol w1 [[texture(2)]], Vol w2 [[texture(3)]], Vol noise [[texture(4)]],
    VolOut emit [[texture(5)]], VolOut albedo [[texture(6)]], constant View& v [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 e=0., al=0.; float sg=0.;
  for (int k=0;k<8;k++) {
    float3 o=(float3(k&1,(k>>1)&1,k>>2)-.5)*.5;
    Medium m=mediumOf(gasAt(v.origin+(float3(id)+.5+o)*v.dx*4.,v,scal,disp,w1,w2,noise,.5),v);
    e+=m.emit*m.sigma; al+=m.albedo*m.sigma; sg+=m.sigma;
  }
  emit.write(float4(e/max(sg,1e-7),sg/8.),id); albedo.write(float4(al/max(sg,1e-7),1),id);
}
kernel void mediaCoarse(Vol noise [[texture(0)]], Vol fine [[texture(1)]], VolOut emit [[texture(2)]],
    constant View& v [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p=v.coarse+(float3(id)+.5)*float3(v.coarseDx,v.coarseDy,v.coarseDx);
  float3 q=(p-v.origin)/(v.dx*4.), n=dims(fine);
  if (all(q>1.)&&all(q<n-1.)) { emit.write(fine.sample(lin,q),id); return; }
  float d=0.;
  for (int k=0;k<8;k++) d+=deck(noise,p+(float3(k&1,(k>>1)&1,k>>2)-.5)*float3(200.,50.,200.),p,v,.5);
  emit.write(float4(0,0,0,d/8.*.024),id);
}

static float3 cell_coarse(constant View& v) { return float3(v.coarseDx,v.coarseDy,v.coarseDx); }
static float red_(Vol t, float3 p, constant View& v) { return t.sample(lin,(p-v.origin)/(v.dx*4.)).x; }
static float3 night(float3 rd) {
  float up=max(0.,rd.y);
  return .14*(rd.y<0. ? float3(.006,.009,.015) : mix(float3(.026,.046,.086),float3(.0032,.0070,.021),smoothstep(0.,.42,up))+float3(.070,.036,.026)*exp(-up*15.));
}
static bool inFine(float3 p, constant View& v, float3 n) { float3 q=(p-v.origin)/(v.dx*4.); return all(q>0.)&&all(q<n); }
static float moonThrough(float3 p, constant View& v, Vol fine, Vol coarse, float start) {
  float3 n=dims(fine); float od=0., t=start;
  for (int i=0;i<26;i++) {
    float stride=v.dx*(2.+.35*float(i)); float3 a=p+moonWay*(t+.5*stride);
    if (inFine(a,v,n)) od+=stride*fine.sample(lin,(a-v.origin)/(v.dx*4.)).a;
    else if (a.y<1300.) od+=stride*coarse.sample(lin,(a-v.coarse)/float3(v.coarseDx,v.coarseDy,v.coarseDx)).a;
    t+=stride; if (od>8.) break;
  }
  // Light spreads forward in cloud, so it gets further than a straight ray.
  return .65*exp(-od)+.30*exp(-od*.22)+.05*exp(-od*.05);
}
// What each cell sends out: its own glow and the light it passes on.
kernel void source(Vol emit [[texture(0)]], Vol albedo [[texture(1)]], Vol red [[texture(2)]], Vol green [[texture(3)]], Vol blue [[texture(4)]],
    Vol fine [[texture(5)]], Vol coarse [[texture(6)]], VolOut out [[texture(7)]],
    constant View& v [[buffer(0)]], constant uint& wide [[buffer(1)]], uint3 id [[thread_position_in_grid]]) {
  float4 e=emit.read(id);
  if (e.a<1e-6) { out.write(float4(0.),id); return; }
  float3 cell=wide ? float3(v.coarseDx,v.coarseDy,v.coarseDx) : float3(v.dx*4.);
  float3 p=(wide ? v.coarse : v.origin)+(float3(id)+.5)*cell;
  float3 al=wide ? float3(.985) : albedo.read(id).rgb;
  float3 around=float3(red.read(id).x,green.read(id).x,blue.read(id).x);
  float3 moon=moonLight*moonThrough(p,v,fine,coarse,0.);
  out.write(float4(e.rgb+al*(around+moon),e.a),id);
}

static float3 turned(float3 d, uint frame) {
  float a=float(frame)*2.39996, b=float(frame)*1.7549;
  float2x2 r=float2x2(cos(a),-sin(a),sin(a),cos(a)), q=float2x2(cos(b),-sin(b),sin(b),cos(b));
  d.xz=r*d.xz; d.xy=q*d.xy; return d;
}
static float3 fibonacci(int i, int n) {
  float y=1.-(2.*float(i)+1.)/float(n), a=float(i)*2.399963, r=sqrt(max(0.,1.-y*y));
  return float3(cos(a)*r,y,sin(a)*r);
}
// Every cell looks around itself. One pass per frame adds one more bounce.
kernel void gather(Vol fine [[texture(0)]], Vol coarse [[texture(1)]], Vol r0 [[texture(2)]], Vol g0 [[texture(3)]], Vol b0 [[texture(4)]],
    VolOut r1 [[texture(5)]], VolOut g1 [[texture(6)]], VolOut b1 [[texture(7)]],
    constant View& v [[buffer(0)]], constant uint& wide [[buffer(1)]], uint3 id [[thread_position_in_grid]]) {
  float3 cell=wide ? float3(v.coarseDx,v.coarseDy,v.coarseDx) : float3(v.dx*4.);
  float3 p=(wide ? v.coarse : v.origin)+(float3(id)+.5)*cell, n=dims(fine);
  const int rays=wide ? 72 : 56;
  float4 R=0., G=0., B=0.;
  // From far away the crown fills a small part of the view. Give it its own rays.
  float3 to=float3(zeroPoint.x,v.crownY,zeroPoint.z)-p; float far=length(to);
  bool aim=far>v.crownR*1.25; const int extra=aim ? 28 : 0;
  float cone=aim ? sqrt(1.-pow(v.crownR/far,2.)) : 2.;
  float3 axis=to/far, side=normalize(cross(axis,float3(.31,.2,.93))), top=cross(side,axis);
  for (int i=0;i<rays+extra;i++) {
    float3 d, sum=0.; float through=1., t=v.dx*1.6, weight=1./float(rays);
    if (i<rays) { d=turned(fibonacci(i,rays),v.frame); if (dot(d,axis)>cone) continue; }
    else {
      float u=(float(i-rays)+.5)/float(extra), c=mix(1.,cone,u), a=float(i)*2.399963+float(v.frame)*1.27, r=sqrt(1.-c*c);
      d=axis*c+side*r*cos(a)+top*r*sin(a); weight=(1.-cone)*.5/float(extra);
    }
    float3 ia=(v.origin-p)/d, ib=(v.origin+n*v.dx*4.-p)/d, lo3=min(ia,ib), hi3=max(ia,ib);
    float enter=max(max(lo3.x,lo3.y),max(lo3.z,0.)), leave=min(hi3.x,min(hi3.y,hi3.z));
    for (int k=0;k<140;k++) {
      float3 a=p+d*t; float4 s; float stride;
      if (a.y<5.) { sum+=through*float3(.006,.008,.012); through=0.; break; }
      if (inFine(a,v,n)) { s=fine.sample(lin,(a-v.origin)/(v.dx*4.)); stride=v.dx*4.*(1.+.012*float(k)); }
      else {
        if (t>32000.) break;
        if (a.y>1300.) {
          // Clear air: go straight to the crown or back down to the cloud.
          float next=leave>enter&&enter>t ? enter+1. : 1e9;
          if (d.y<0.) next=min(next,(1298.-p.y)/d.y);
          if (next>5e4) break;
          t=max(next,t+1.); continue;
        }
        s=coarse.sample(zero,(a-v.coarse)/cell_coarse(v)); stride=max(150.,t*.06);
      }
      float kept=exp(-s.a*stride); sum+=through*(1.-kept)*s.rgb; through*=kept;
      if (through<.01) { through=0.; break; }
      t+=stride;
    }
    sum+=through*night(d);
    float4 y=float4(1.,d*1.5)*weight;
    R+=sum.r*y; G+=sum.g*y; B+=sum.b*y;
  }
  r1.write(mix(r0.read(id),R,v.blend),id); g1.write(mix(g0.read(id),G,v.blend),id); b1.write(mix(b0.read(id),B,v.blend),id);
}

// ---- Picture ---------------------------------------------------------------
static float hash1(float3 p) { p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
static float3 stars(float3 rd, float pixel) {
  float3 sum=0.;
  for (int layer=0;layer<2;layer++) {
    float scale=layer==0 ? 170. : 330.; float3 p=rd*scale, c=floor(p);
    if (hash1(c+float(layer)*17.)>.976) {
      float3 at=float3(hash1(c+3.1),hash1(c+7.7),hash1(c+11.9))*.6+.2; float d=length(fract(p)-at), size=max(.10,pixel*scale*.9);
      sum+=mix(float3(1.,.82,.64),float3(.70,.83,1.),hash1(c+23.))*(layer==0 ? 4.6 : 1.5)*pow(hash1(c+41.),2.)*exp(-d*d/(size*size))*(.0144/(size*size));
    }
  }
  return sum;
}

kernel void picture(Vol scal [[texture(0)]], Vol disp [[texture(1)]], Vol w1 [[texture(2)]], Vol w2 [[texture(3)]], Vol noise [[texture(4)]],
    Vol fine [[texture(5)]], Vol coarse [[texture(6)]], Vol fr [[texture(7)]], Vol fg [[texture(8)]], Vol fb [[texture(9)]],
    Vol cr [[texture(10)]], Vol cg [[texture(11)]], Vol cb [[texture(12)]], texture2d<float,access::read_write> out [[texture(13)]],
    constant View& v [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
  float2 size=float2(out.get_width(),out.get_height());
  float2 uv=(float2(id)+.5+v.jitter)/size*2.-1.;
  float3 rd=normalize(v.forward+v.right*uv.x*v.tanX-v.up*uv.y*v.tanY);
  float pixel=2.*v.tanY/size.y;
  float dither=fract(52.9829189*fract(dot(float2(id)+float(v.frame%64)*float2(5.588238,7.123456),float2(.06711056,.00583715)))+float(v.sample)*.61803399);
  float3 boxLo=v.origin, boxHi=v.origin+dims(scal)*v.dx, n=dims(fine);
  float3 inv=1./rd, ta=(boxLo-v.eye)*inv, tb=(boxHi-v.eye)*inv, tmin=min(ta,tb), tmax=max(ta,tb);
  float boxIn=max(max(tmin.x,tmin.y),max(tmin.z,0.)), boxOut=min(tmax.x,min(tmax.y,tmax.z));
  float floorT=rd.y<-1e-5 ? (5.-v.eye.y)/rd.y : 1e9, limit=min(floorT,70000.);
  float3 sum=0.; float through=1., t=0., air=0.; float3 glow=0.;
  float previous=0.;
  for (int i=0;i<1500 && t<limit;i++) {
    float3 p=v.eye+rd*t;
    bool box=t>=boxIn&&t<boxOut;
    // Skip clear air.
    if (!box && p.y>1260.) {
      float next=1e9; if (boxOut>boxIn&&t<boxIn) next=boxIn; if (rd.y<0.) next=min(next,(1255.-v.eye.y)/rd.y);
      if (next>=limit) break; t=max(t+1.,next+dither*20.); previous=t; continue;
    }
    float stride=max(box ? v.dx*.42 : 16.,t*(box ? .0022 : .0030));
    if (box) {
      float4 near=fine.sample(lin,(p-v.origin)/(v.dx*4.));
      float3 e=float3(red_(fr,p,v),red_(fg,p,v),red_(fb,p,v));
      glow+=through*e*stride*7e-7;
      if (near.a<1e-6) { t+=v.dx*2.2; continue; }
    }
    float3 at=p+rd*stride*dither, dn=0.;
    if (box) {
      float3 q=(at-v.origin)/(v.dx*4.);
      for (int k=0;k<3;k++) { float3 e=0.; e[k]=.9; dn[k]=fine.sample(lin,q-e).a-fine.sample(lin,q+e).a; }
    }
    float3 normal=dn/(length(dn)+.0030);
    Gas g=gasAt(at,v,scal,disp,w1,w2,noise,1.,normal);
    Medium m=mediumOf(g,v);
    if (m.sigma>1e-6) {
      float kept=exp(-m.sigma*stride);
      float3 L; float3 lean;
      bool inside=box&&inFine(at,v,n);
      // Read the light just outside the surface, where it arrives.
      if (inside) {
        float3 q=(at-v.origin)/(v.dx*4.)+dn/(length(dn)+.0015)*.85;
        float4 r=fr.sample(lin,q), gr=fg.sample(lin,q), b=fb.sample(lin,q);
        L=float3(r.x,gr.x,b.x); lean=r.yzw*.21+gr.yzw*.72+b.yzw*.07;
      } else {
        float3 q=(at-v.coarse)/float3(v.coarseDx,v.coarseDy,v.coarseDx); q.y+=.35;
        float4 r=cr.sample(lin,q), gr=cg.sample(lin,q), b=cb.sample(lin,q);
        L=float3(r.x,gr.x,b.x); lean=r.yzw*.21+gr.yzw*.72+b.yzw*.07;
      }
      // Fine relief: how much material lies towards the light and the moon.
      float y=dot(L,float3(.21,.72,.07)), focus=saturate(length(lean)/max(1e-5,y));
      float3 to=normalize(lean+1e-6); float od=0., om=0., reach=max(26.,pixel*t*3.);
      for (int k=0;k<4;k++) {
        float far=reach*(1.+float(k)*1.7), w=reach*1.7;
        Medium a=mediumOf(gasAt(at+to*far,v,scal,disp,w1,w2,noise,1.,normal),v); od+=a.sigma*w;
        Medium b=mediumOf(gasAt(at+moonWay*far,v,scal,disp,w1,w2,noise,1.,normal),v); om+=b.sigma*w;
      }
      float direct=mix(1.,1.9*(.75*exp(-od*.8)+.25*exp(-od*.12)),.35+.65*focus);
      float moon=(.7*exp(-om)+.3*exp(-om*.18))*moonThrough(at,v,fine,coarse,reach*7.);
      float forward=dot(rd,moonWay), silver=1.+1.6*pow(saturate(forward),6.);
      float3 light=m.emit+m.albedo*(L*direct+moonLight*moon*silver);
      float haze=1.-exp(-pow(t*.000045,1.7));
      light=mix(light,night(normalize(float3(rd.x,.012,rd.z))),haze);
      sum+=through*(1.-kept)*light; air+=through*(1.-kept)*t; through*=kept;
      if (through<.004) { through=0.; break; }
    }
    t+=stride;
  }
  if (through>0.) {
    float3 behind;
    if (floorT<70000.) {
      float3 p=v.eye+rd*floorT; float4 a=noiseAt(noise,float3(p.x,0,p.z)/2600.), b=noiseAt(noise,float3(p.x,0,p.z)/420.);
      float r=distance(p.xz,zeroPoint.xz);
      float3 L=inFine(p+float3(0,60,0),v,n) ? float3(red_(fr,p+float3(0,80,0),v),red_(fg,p+float3(0,80,0),v),red_(fb,p+float3(0,80,0),v)) : float3(.004,.007,.012);
      // Snow far out, burnt earth close in.
      float burnt=smoothstep(3600.,2100.,r+1300.*(a.a-.5));
      behind=L*mix(float3(.55,.57,.62),float3(.05,.04,.035),burnt)*(.55+.9*b.a);
      behind+=float3(1.6,.30,.045)*smoothstep(.62,.80,b.b*.6+a.a*.5)*burnt*.10*smoothstep(3.,12.,v.tau);
      behind=mix(behind,night(normalize(float3(rd.x,.012,rd.z))),1.-exp(-pow(floorT*.000052,1.7)));
    } else behind=night(float3(rd.x,max(rd.y,.012),rd.z))+stars(rd,pixel)*.45*smoothstep(-.01,.10,rd.y);
    sum+=through*behind;
  }
  sum+=glow;
  float4 old=out.read(id);
  out.write(v.sample==0 ? float4(sum,1.) : float4(mix(old.rgb,sum,1./float(v.sample+1)),1.),id);
}

// ---- Lens and film ---------------------------------------------------------
kernel void develop(texture2d<float> hdr [[texture(0)]], texture2d<float> b1 [[texture(1)]], texture2d<float> b2 [[texture(2)]], texture2d<float> b3 [[texture(3)]],
    texture2d<float,access::write> out [[texture(4)]], constant View& v [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
  constexpr sampler s(filter::linear,address::clamp_to_edge);
  float2 uv=(float2(id)+.5)/float2(out.get_width(),out.get_height());
  float3 c=hdr.read(id).rgb*.90+b1.sample(s,uv).rgb*.055+b2.sample(s,uv).rgb*.030+b3.sample(s,uv).rgb*.015;
  c*=v.exposure*(1.-.22*pow(length(uv-.5)*1.25,2.));
  // AgX, after the polynomial fit by Benjamin Wrensch.
  const float3x3 in=float3x3(float3(.842479062253094,.0423282422610123,.0423756549057051),float3(.0784335999999992,.878468636469772,.0784336),float3(.0792237451477643,.0791661274605434,.879142973793104));
  const float3x3 back_=float3x3(float3(1.19687900512017,-.0528968517574562,-.0529716355144438),float3(-.0980208811401368,1.15190312990417,-.0980434501171241),float3(-.0990297440797205,-.0989611768448433,1.15107367264116));
  c=in*c; c=saturate((log2(max(c,1e-10))+12.47393)/(4.026069+12.47393));
  float3 x2=c*c, x4=x2*x2;
  c=15.5*x4*x2-40.14*x4*c+31.96*x4-6.868*x2*c+.4298*x2+.1191*c-.00232;
  float y=dot(c,float3(.2126,.7152,.0722));
  c=pow(max(c,0.),1.18); c=mix(float3(dot(c,float3(.2126,.7152,.0722))),c,1.32);
  c=saturate(back_*c);
  float g=hash1(float3(float2(id),float(v.frame)))+hash1(float3(float2(id)+71.,float(v.frame)))-1.;
  c+=g*.010*(1.-.6*y);
  out.write(float4(saturate(c),1),id);
}

// ---- Check -----------------------------------------------------------------
// The same gas as plain grey smoke in daylight: no fire, clouds, stars, bloom
// or film curve. veil 1 shows what the grid holds, veil 2 adds the fine billows.
constant float3 checkSun = float3(-.62,.62,.48);
kernel void checkShade(Vol scal [[texture(0)]], VolOut out [[texture(1)]], constant View& v [[buffer(0)]], uint3 id [[thread_position_in_grid]]) {
  float3 p=float3(id)+.5, sun=normalize(checkSun); float od=0., t=1.;
  for (int k=0;k<44;k++) { float w=1.+.06*float(k); float4 s=scal.sample(zero,p+sun*(t+.5*w)); od+=saturate(s.z+s.w)*w; t+=w; }
  float open=0.;
  for (int j=0;j<6;j++) {
    float3 d=fibonacci(j,12); d.y=abs(d.y); d=normalize(d); float o=0.;
    for (int k=0;k<7;k++) { float4 s=scal.sample(zero,p+d*(1.5+2.6*float(k))); o+=saturate(s.z+s.w)*2.6; }
    open+=exp(-o*v.dx*v.sigma*.35)/6.;
  }
  od*=v.dx*v.sigma;
  out.write(float4(.8*exp(-od)+.2*exp(-od*.2),open,0,0),id);
}
kernel void checkPicture(Vol scal [[texture(0)]], Vol disp [[texture(1)]], Vol w1 [[texture(2)]], Vol w2 [[texture(3)]], Vol noise [[texture(4)]],
    Vol fine [[texture(5)]], Vol shade [[texture(6)]], texture2d<float,access::read_write> out [[texture(7)]],
    constant View& v [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
  float2 size=float2(out.get_width(),out.get_height()), uv=(float2(id)+.5+v.jitter)/size*2.-1.;
  float3 rd=normalize(v.forward+v.right*uv.x*v.tanX-v.up*uv.y*v.tanY), sun=normalize(checkSun);
  float dither=fract(52.9829189*fract(dot(float2(id),float2(.06711056,.00583715)))+float(v.sample)*.61803399);
  float3 inv=1./rd, ta=(v.origin-v.eye)*inv, tb=(v.origin+dims(scal)*v.dx-v.eye)*inv, a=min(ta,tb), b=max(ta,tb);
  float t=max(max(a.x,a.y),max(a.z,0.)), end=min(b.x,min(b.y,b.z)), through=1.; float sum=0.;
  bool billows=v.veil>1.5;
  for (int i=0;i<1400&&t<end;i++) {
    float3 at=v.eye+rd*(t+v.dx*.35*dither), q=(at-v.origin)/v.dx;
    if (fine.sample(lin,q/4.).a<1e-6 && saturate(scal.sample(zero,q).z+scal.sample(zero,q).w)<.004) { t+=v.dx*1.5; continue; }
    float d, near=0.;
    if (billows) {
      float3 dn=0.; for (int k=0;k<3;k++) { float3 e=0.; e[k]=.9; dn[k]=fine.sample(lin,q/4.-e).a-fine.sample(lin,q/4.+e).a; }
      float3 normal=dn/(length(dn)+.0030);
      Gas g=gasAt(at,v,scal,disp,w1,w2,noise,1.,normal); d=saturate(g.smoke+g.dust);
      for (int k=0;k<4;k++) { Gas h=gasAt(at+sun*26.*(1.+1.7*float(k)),v,scal,disp,w1,w2,noise,1.,normal); near+=saturate(h.smoke+h.dust)*44.; }
    } else { float4 s=cubic(scal,q); d=saturate(s.z+s.w); }
    if (d>.002) {
      float kept=exp(-d*v.sigma*v.dx*.35); float4 s=shade.sample(lin,q);
      float direct=s.x; if (billows) direct=sqrt(direct*exp(-near*v.sigma*.8));
      sum+=through*(1.-kept)*(.78*direct+.26*s.y+.02); through*=kept; if (through<.004) { through=0.; break; }
    }
    t+=v.dx*.35;
  }
  float c=sum+through*(rd.y<0. ? .10 : mix(.20,.12,saturate(rd.y*1.6)));
  float4 old=out.read(id); out.write(v.sample==0 ? float4(float3(c),1.) : float4(mix(old.rgb,float3(c),1./float(v.sample+1)),1.),id);
}
kernel void checkDevelop(texture2d<float> hdr [[texture(0)]], texture2d<float,access::write> out [[texture(1)]], uint2 id [[thread_position_in_grid]]) {
  out.write(float4(pow(saturate(hdr.read(id).rgb),1./2.2),1.),id);
}
