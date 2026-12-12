// Local particle-in-cell patch around the island. Accumulate momentum in
// fixed point, then interpolate the PIC velocity and FLIP increment separately.
struct Parcel { pos:vec4f, vel:vec4f } // radius, enthalpy in w
struct Cell { x:atomic<i32>, y:atomic<i32>, z:atomic<i32>, mass:atomic<i32> }
struct Vertex { pos:vec4f, vel:vec4f, data:vec4f }
struct Args { vertices:u32, count:atomic<u32>, start:u32, base:u32 }
struct SprayTick { time:vec4f, wave:vec4f, impulse:vec4f, control:vec4f }
@group(0) @binding(0) var<uniform> t:SprayTick;
@group(0) @binding(1) var lake:texture_2d<f32>;
@group(0) @binding(2) var ground:texture_2d<f32>;
@group(0) @binding(3) var linear:sampler;
@group(0) @binding(4) var<storage,read_write> particles:array<Parcel>;
@group(0) @binding(5) var<storage,read_write> grid:array<Cell>;
@group(0) @binding(6) var<storage,read_write> film:array<atomic<u32>>;
@group(0) @binding(7) var<storage,read_write> visible:array<Vertex>;
@group(0) @binding(8) var<storage,read_write> args:Args;
// Scalar layout keeps the stride at 44 bytes. Material ID and visual
// variation share one word. See uploadSpray in webgpu.js.
struct Launch { x:f32,y:f32,z:f32,start:f32,vx:f32,vy:f32,vz:f32,life:f32,size:f32,code:u32,heat:f32 }
@group(0) @binding(9) var<storage,read> launches:array<Launch>;
@group(0) @binding(10) var<uniform> draw:vec4f;
@group(0) @binding(11) var<storage,read_write> bins:array<atomic<u32>>;
@group(0) @binding(12) var<storage,read_write> emberHeat:array<atomic<u32>>;
struct Melt { span:vec4f, shape:vec4f }
@group(0) @binding(13) var<storage,read> melt:array<Melt>;

fn index3(c:vec3i)->u32 {
  return u32(c.x+48*(c.z+48*c.y));
}
fn inside(p:vec3i)->bool {
  return all(p>=vec3i(1)) && all(p<vec3i(46,30,46));
}
fn offset(k:u32)->vec3i{return vec3i(i32(k&1),i32((k>>1)&1),i32(k>>2));}
fn weight(d:vec3f)->f32 {let w=1.-abs(d);return w.x*w.y*w.z;}
fn gc(p:vec3f)->vec3f {return p+vec3f(23.5,6.5,23.5);}
fn rnd(i:u32)->f32{
  var h=i*747796405u+2891336453u;
  h=((h>>((h>>28u)+4u))^h)*277803737u;
  return f32((h>>22u)^h)/4294967296.;
}
@compute @workgroup_size(64)
fn scatter(@builtin(global_invocation_id) id:vec3u){
  let j=id.x;
  var b=particles[j];
  if(t.time.w>0.){b=Parcel();}
  if(b.pos.w<=0.){
    let seed=j*31u+u32(t.time.x*60.)*139u;
    let u=rnd(seed); let v=rnd(seed+1);
    let r=rnd(seed+2);
    let a=6.2831853*u;
    let radial=vec2f(cos(a),sin(a));
    var xz=radial*(5.2+v*16.);
    if(t.impulse.z!=0. && j%5u==0u){xz=t.impulse.xy+radial*(v*t.impulse.w);}
    let uv=xz/136.+.5;
    let water=textureSampleLevel(lake,linear,uv,0.);
    let flux=water.yz;
    let crest=smoothstep(.22,1.3,water.x)*smoothstep(.72,5.,length(flux));
    let jet=ventField(xz,t.control.z);
    let load=1.38*crest+1.34*jet;
    if(r>.032*load || water.w<.14){ particles[j]=Parcel();return; }
    let dir=normalize(flux+.4*radial+vec2f(.002));
    let kick=dir*(1.1+2.6*rnd(seed+7)+1.55*crest)+.8*radial;
    let vy=1.25+(3.8+14.*jet+3.1*crest)*rnd(seed+5)+1.42*crest;
    b.pos=vec4f(xz.x,t.time.z+water.x+.07,xz.y,.013+.065*pow(rnd(seed+9),2.));
    b.vel=vec4f(kick.x,vy,kick.y,.64+.48*water.w);
    particles[j]=b;
  }
  let g=gc(b.pos.xyz);
  let base=vec3i(floor(g));
  if(!inside(base)){return;}
  for(var k=0u;k<8u;k++){
    let corner=base+offset(k);
    let slot=index3(corner);
    let m=i32(round(1024.*weight(g-vec3f(corner))));
    let impulse=vec3i(round(b.vel.xyz*f32(m)));
    atomicAdd(&grid[slot].x,impulse.x);
    atomicAdd(&grid[slot].y,impulse.y);
    atomicAdd(&grid[slot].z,impulse.z);
    atomicAdd(&grid[slot].mass,m);
  }
}
fn excess(c:vec3i)->f32{
  return max(0.,f32(atomicLoad(&grid[index3(c)].mass))/1024.-2.4);
}
@compute @workgroup_size(64)
fn gather(@builtin(global_invocation_id) id:vec3u){
  var b=particles[id.x];
  if(b.pos.w<=0.){return;}
  let dt=t.time.y;
  let g=gc(b.pos.xyz);
  let base=vec3i(floor(g));
  var v=b.vel.xyz;
  if(inside(base)){
    var pic=vec3f(); var delta=vec3f();
    var sum=0.;
    for(var k=0u;k<8u;k++){
      let corner=base+offset(k); let i=index3(corner);
      let m=atomicLoad(&grid[i].mass);
      if(m<2){continue;}
      let w=weight(g-vec3f(corner));
      let before=vec3f(f32(atomicLoad(&grid[i].x)),f32(atomicLoad(&grid[i].y)),f32(atomicLoad(&grid[i].z)))/f32(m);
      var pressure=vec3f();
      for(var axis=0;axis<3;axis++){
        var e=vec3i(); e[axis]=1;
        pressure[axis]=excess(corner+e)-excess(corner-e);
      }
      let change=dt*clamp(-pressure*2.7,vec3f(-30.),vec3f(30.));
      pic+=w*(before+change);delta+=w*change;sum+=w;
    }
    if(sum>.001){v=mix(v+delta/sum,pic/sum,mix(.32,.058,saturate(b.vel.w)));}
  }
  v.y-=dt*16.;
  let p=b.pos.xyz+dt*v;
  let uv=p.xz/136.+.5;
  let water=textureSampleLevel(lake,linear,uv,0.);
  let terrain=textureSampleLevel(ground,linear,uv,0.).x*40.-12.;
  let heat=b.vel.w-dt*(.13+.012/b.pos.w);
  let hit=p.y<=max(terrain,t.time.z+water.x);
  if(hit || heat<.04 || length(p.xz)>57.){
    if(hit && heat>0.){
      let dim=textureDimensions(lake);
      let cell=vec2u(saturate(uv)*vec2f(dim));
      atomicAdd(&film[cell.x+cell.y*dim.x],u32(4096.*b.pos.w*heat));
    }
    b=Parcel();
  } else {
    b.pos=vec4f(p,b.pos.w);
    b.vel=vec4f(v,heat);
  }
  particles[id.x]=b;
}
// The next transport step advects heat at the moving spray positions.
fn radiate(p:vec3f,size:f32,heat:f32){
  let cell=vec3i(floor((p+vec3f(40.,6.,40.))*vec3f(.4,24./44.,.4)));
  if(all(cell>=vec3i()) && all(cell<vec3i(32,24,32))){
    let power=min(.91,size)*saturate(heat*.94);
    atomicAdd(&emberHeat[cell.x+32*(cell.y+24*cell.z)],u32(8192.*power*power));
  }
}
fn emit(p:vec4f,v:vec4f,data:vec4f){
  let index=atomicAdd(&args.count,1u);
  visible[index]=Vertex(p,v,data);
  if(data.x>=0. && data.x<1.5 && p.w>.026){radiate(p.xyz,p.w,v.w);}
  let cell=vec3i(floor((p.xyz/vec3f(34.,19.,34.)+vec3f(.5,.28,.5))*vec3f(32.,16.,32.)));
  if(data.x>=0. && all(cell>=vec3i()) && all(cell<vec3i(32,16,32))){
    let energy=min(p.w,.31)*clamp(v.w,0.,1.4);
    atomicAdd(&bins[cell.x+32*(cell.y+16*cell.z)],u32(4096.*energy*energy));
  }
}
@compute @workgroup_size(64)
fn compact(@builtin(global_invocation_id) id:vec3u){
  let j=id.x;
  // Backlight the steam at the lip and leave a hot trail behind a fall.
  if(j<u32(fract(draw.y)*32.)){
    let m=melt[j];
    for(var k=0;k<4;k++){
      let p=mix(m.span.z,m.span.w,(f32(k)+.5)*.25);
      radiate(vec3f(m.span.x,p,m.span.y),m.shape.x*.34,.93);
    }
  }
  if(j<arrayLength(&particles)){
    let b=particles[j];
    if(b.pos.w>0.){emit(b.pos,b.vel,vec4f(1.,rnd(j),0.,0.));}
    else if(j<1536u && draw.w<1.46){
      // Reuse dormant parcel slots, so the indirect list can never overflow.
      // Keep stable seeds throughout a hit. Iron scale skips twice before
      // settling, loose ash travels with the outgoing pressure pulse.
      let seed=rnd(j+17011u);
      let a=rnd(j+330u)*6.2831853;
      let dir=vec2f(cos(a),sin(a));
      let ash=j>=608u;
      let start=select(.025+seed*.17,.49+seed*3.1,ash);
      let age=draw.w-start*select(.29,.036,ash)-rnd(j+17u)*.087;
      let life=select(.54,.91,ash)*(.52+.48*rnd(j+41u));
      if(age>0. && age<life){
        let skid=1.-exp(-5.*age);
        let xz=dir*(start+skid*select(.068,1.12,ash)*seed);
        let stone=textureSampleLevel(ground,linear,xz/136.+.5+vec2f(.62/136.,0.),0.).x*40.-12.;
        let phase=age/life;
        let y=select(7.125+.052*abs(sin(phase*6.2831853))*(1.-phase),
                     stone+.026+.31*skid*(1.-phase)*(.42+seed),ash);
        let size=select(.0014,.021,ash)*(.6+seed)*(1.-phase*phase);
        emit(vec4f(.62+xz.x,y,xz.y,size),vec4f(dir.x,.5,dir.y,0.),
             vec4f(select(4.,5.,ash),seed,phase,0.));
      }
    }
  }
  if(j<240u){
    let seed=rnd(j*19u+21u);
    let phase=fract(draw.x*(.082+seed*.061)+rnd(j+991u));
    let angle=rnd(j+67u)*6.2831853;
    let base=(5.+seed*21.)*vec2f(cos(angle),sin(angle));
    let at=base+vec2f(sin(angle+phase*9.),cos(angle+phase*13.))*(.2+phase);
    let p=vec3f(at.x,draw.z+phase*(18.+seed*17.),at.y);
    let fade=smoothstep(0.,.19,phase)*(1.-smoothstep(.64,1.,phase));
    emit(vec4f(p,.007+.023*seed),vec4f(.41,1.6,.24,.46*fade),vec4f(2.,seed,phase,0.));
  }
  if(j>=u32(draw.y)){return;}
  let b=launches[j];
  let age=draw.x-b.start;
  var heat=b.heat;
  if(heat<0.){
    if(age>(floor(-heat)-1.)/1024.){return;}
    heat=fract(-heat)*4.;
  }
  if(age<0. || age>=b.life){return;}
  let kind=(f32(b.code>>21u)-800.)*.01;
  let seed=f32(b.code&2097151u)/2097151.;
  let origin=vec3f(b.x,b.y,b.z);
  let launch=vec3f(b.vx,b.vy,b.vz);
  let g=select(select(19.5,12.,kind>.5 && kind<.9),14.5,kind>1.5);
  let v=launch-vec3f(0.,g*age,0.);
  var p=origin+age*(launch+v)*.5;
  let life=age/b.life;
  let tail=1.-smoothstep(.67,1.,life);
  let water=textureSampleLevel(lake,linear,p.xz/136.+.5,0.);
  if(p.y<draw.z+water.x-.1 && v.y<0.){return;}
  var size=b.size*tail;
  if(kind<-.5){
    let piece=i32(-kind-1.);
    let lane=f32(piece%4);
    let mid=curtainPoint(origin,launch,b.size,seed,lane,
                         (lane+.5)*.25,.25+.5*f32(piece/4),age,life);
    radiate(mid,size*.28,heat*tail);
    // Retain launch data so adjacent quads evaluate the same material edge.
    emit(vec4f(origin,b.size),vec4f(launch,heat*tail),vec4f(kind,seed,life,age));
    return;
  }
  emit(vec4f(p,size),vec4f(v,heat*tail),vec4f(kind,seed,life,1.));
}
