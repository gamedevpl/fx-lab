struct Frame {
  view:mat4x4f,
  shadow:mat4x4f,
  eye:vec4f, // w = time
  right:vec4f, // w = tanHalfFov * aspect
  up:vec4f, // w = tanHalfFov
  forward:vec4f, // w = level
  screen:vec4f, // size, near, far
  stages:vec4f, // left, right, split, heat view
  energy:vec4f, // eruption, cold, flash, haze
  gust:vec4f, // age, strength, phase, 10 * radial mode + angular mode
  wave:vec4f,
  iron:vec4f,
  work:vec4f,
  detail:vec4f,
  metal:vec4f, // billet, glove heat, dt
  smith:vec4f,
  anvil:vec4f, // xyz = origin, w = camera focus distance
  pose:array<vec4f,30>,
  lamps:array<vec4f,8>,
  blockers:array<vec4f,24>,
}
struct Contact { a:vec4f, b:vec4f, c:vec4f, info:vec4f }
struct Link { now:vec4f, last:vec4f }
@group(0) @binding(0) var<uniform> f:Frame;
@group(0) @binding(1) var linear:sampler;
@group(0) @binding(2) var lake:texture_2d<f32>;
@group(0) @binding(3) var crust:texture_2d<f32>;
@group(0) @binding(4) var terrain:texture_2d<f32>;
fn water(p:vec2f)->vec4f {return textureSampleLevel(lake,linear,p/136.+.5,0.);}
fn skin(p:vec2f)->vec4f {return textureSampleLevel(crust,linear,p/136.+.5,0.);}
fn rock(p:vec2f)->f32 {return textureSampleLevel(terrain,linear,p/136.+.5,0.).x*40.-12.;}
fn clip(p:vec4f)->vec4f{return vec4f(p.xy,.5*(p.z+p.w),p.w);}
fn project(p:vec3f)->vec4f {return clip(f.view*vec4f(p,1.));}
fn stage(x:f32)->f32 {return select(f.stages.y,f.stages.x,x<f.stages.z*f.screen.x);}
fn hash(p:vec2f)->f32 {
  var a=fract(vec3f(p.xyx)*vec3f(.1031,.103,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f)->f32 {
  let q=floor(p);
  let u=fract(p); let v=u*u*(3.-2.*u);
  return mix(mix(hash(q),hash(q+vec2f(1,0)),v.x),mix(hash(q+vec2f(0,1)),hash(q+1.),v.x),v.y);
}
fn fbm(p:vec2f)->f32 {
  let a=mat2x2f(1.7,-1.23,1.23,1.7);
  var q=p;
  var c=0.; var w=.51;
  for(var i=0;i<5;i++){ c+=w*noise(q); q=a*q+vec2f(6.7,2.4); w*=.507; }
  return c;
}
fn magma(h:f32)->vec3f {
  let t=clamp(h,0.,1.54);
  return vec3f(2.42*pow(t,3.8),.54*pow(t,5.6),.042*pow(t,8.7));
}
fn rockTime(p:vec3f)->f32 {
  let d=p-vec3f(.62,7.14,0.);
  return length(vec3f(d.x+.10*d.z,.81*d.y,.95*d.z))/28.;
}
fn pulse(t:f32)->f32{let x=saturate(t/.31);return 16.*x*x*(1.-x)*(1.-x);}
fn front(p:vec3f)->f32 {
  let arrival=rockTime(p);
  return pulse(f.wave.x-arrival)*f.wave.y+pulse(f.wave.z-arrival)*f.wave.w;
}
fn bounceUV(p:vec3f)->vec3f{return p/vec3f(34.,19.,34.)+vec3f(.5,.28,.5);}
// Occlusion of near-field lighting by the moving skeleton and iron.
fn along(p:vec3f,d:vec3f,point:vec3f)->f32{
  return saturate(dot(point-p,d)/max(dot(d,d),1.e-6));
}
fn blocked(p:vec3f,s:vec3f)->f32{
  let d=s-p;
  if(length(p+d*along(p,d,vec3f(.05,7.15,0.))-vec3f(.05,7.15,0.))>1.65){return 1.;}
  let centre=f.anvil.xyz+vec3f(0.,.61,0.);
  let barrel=vec3f(.28,.34,.33);
  let base=(p-centre)/barrel;
  var vis=smoothstep(.81,1.08,length(base+d/barrel*along(base,d/barrel,vec3f())));
  let basis=mat2x2f(.771246,-.636537,.636537,.771246);
  let axis=basis*d.xz;let origin=basis*(p.xz-f.anvil.xz);
  let inv=1./(vec3f(axis.x,d.y,axis.y)+.000001);
  let local=vec3f(origin.x,p.y,origin.y);
  let lo=(vec3f(-.30,6.96,-.27)-local)*inv;
  let hi=(vec3f(.30,7.115,.58)-local)*inv;
  let a=min(lo,hi);let b=max(lo,hi);
  if(max(0.,max(a.x,max(a.y,a.z)))<min(1.,min(b.x,min(b.y,b.z)))){return 0.;}
  for(var i=0;i<24;i+=2){
    let u=f.blockers[i];let v=f.blockers[i+1];let h=v.xyz-u.xyz;
    let r=p-u.xyz;
    let k=dot(d,h);let dd=max(dot(d,d),1.e-6);let hh=max(dot(h,h),1.e-6);
    let at=saturate((k*dot(h,r)-hh*dot(d,r))/max(1.e-7,dd*hh-k*k));
    let z=saturate(dot(r+at*d,h)/hh);
    let c=u.xyz+z*h;
    let gap=length(p+d*along(p,d,c)-c);
    vis=min(vis,smoothstep(.76,1.03,gap/max(.001,mix(u.w,v.w,z))));
  }
  return vis;
}
fn ray(uv:vec2f)->vec3f {
  let q=(uv*2.-1.)*vec2f(f.right.w,-f.up.w);
  return f.forward.xyz+q.x*f.right.xyz+q.y*f.up.xyz;
}

// Each sheet owns a centre and two marginal chains. The packed draw
// index changes as crests subside. The solver address stays stable.
fn sheetSlot(s:Contact)->u32 {return u32(s.info.w)&31u;}
fn sheetBase(s:Contact)->u32 {return (9u+3u*sheetSlot(s))*25u;}
fn edgeWidth(tag:f32,t:f32,age:f32)->f32{
  let bead=sin(21.*t+tag-3.*age)+.63*sin(38.*t-tag*.49);
  let fade=1.-smoothstep(.72,1.,age);
  return (.058+.044*bead+.072*bead*bead)*fade;
}
// Geometry shared by the XPBD shedding pass and the surface pass.
struct Rim { p:vec3f, n:vec3f }
fn rimPoint(s:Contact,ring:vec3f,center:vec3f,chord:vec3f)->Rim{
    let t=ring.x;let seed=s.info.y;
    let crossSection=sqrt(saturate(4.*t*(1.-t)));
    let dir=normalize(mix(s.b.xyz-s.a.xyz,s.c.xyz-s.b.xyz,t)+vec3f(.0001));
    var radius=vec2f();var p=center;
    let tangent=normalize(chord+.0001*dir);
    let age=s.info.z;
    let fold=sin(9.*t+seed+ring.y*4.-age*7.);
    let axis=s.c.xz-s.a.xz;
    let across=normalize(vec3f(-axis.y,.0,axis.x)+vec3f(.0001,0.,0.));
    let twist=.36*fold+.38*ring.y+.54*sin(3.*t+age*4.+seed);
    let binormal=normalize(cross(across,tangent)+vec3f(.00001));
    let side=across*cos(twist)+binormal*sin(twist);
    let n=normalize(cross(side,tangent)+vec3f(.00001));
    let lip=exp(-pow(abs(t-.913)*11.,2.));
    let neck=1.-.61*exp(-pow(abs(t-.62-.07*fold)*7.,2.))*smoothstep(.15,.55,age);
    let ripple=sin(ring.y*6.8+seed)+.48*cos(ring.y*13.+seed*.8);
    let rim=smoothstep(.35,1.,t)*smoothstep(0.,.26,age);
    let tension=1.-smoothstep(.73,1.,age);
    let span=s.a.w*(.24+.76*tension)*(.68+.32*crossSection);
    p+=tangent*span*ripple*rim*.44+n*span*(.34*fold+.42*ring.y*ring.y)*crossSection;
    p.y-=span*rim*(.7*ring.y*ring.y+.42*lip);
    p+=side*span*(.26*sin(8.*t+seed)+.17*sin(17.*t+seed*.4))*crossSection;
    radius.x=span*(1.25+.32*sin(t*9.1+seed)+.26*fold+.26*lip)*neck*sqrt(crossSection);
    radius.y=s.b.w*(crossSection*neck+lip*(1.22+.42*fold))*(.5+.5*tension);
    let normal=normalize(ring.y*side*max(radius.y,.001)+ring.z*n*max(radius.x,.001)+tangent*.01);
    return Rim(p+ring.y*side*radius.x+ring.z*n*radius.y,normal);
}
