// Staggered shallow-water cells. G and B store outgoing discharge on the
// east and north faces. Both cells use the same face when integrating mass.
struct Tick {
  clock: vec4f, // seconds, dt, lake level, reset
  wave: vec4f,
  impact: vec4f,
  control: vec4f, // directed, stamp count, eruption, cooling
  stamps: array<vec4f,12>,
}
@group(0) @binding(0) var<uniform> tick: Tick;
@group(0) @binding(1) var prev: texture_2d<f32>;
@group(0) @binding(2) var skin: texture_2d<f32>;
@group(0) @binding(3) var shore: texture_2d<f32>;
@group(0) @binding(4) var coast: texture_2d<f32>;
@group(0) @binding(5) var linear: sampler;
@group(0) @binding(6) var waterOut: texture_storage_2d<rgba16float,write>;
@group(0) @binding(7) var skinOut: texture_storage_2d<rgba16float,write>;
@group(0) @binding(8) var<storage,read_write> returns: array<atomic<u32>>;

fn bed(uv:vec2f)->f32 {return textureSampleLevel(shore,linear,uv,0).x*40.-12.;}
fn pulse(t:f32)->f32 {
  let x=saturate(t/.52);
  return 16.*x*x*(1.-x)*(1.-x);
}
fn pressure(c:vec4f)->f32 {return c.x+.24*c.w;}
fn flux(c:vec4f,n:vec4f,old:f32,h:f32,k:f32,dt:f32)->f32 {
  let depth=clamp(min(h,k),0.,7.);
  if(depth<=0.){return 0.;}
  let drag=mix(1.47,.24,smoothstep(.35,1.05,.5*(c.w+n.w)))+.8*abs(c.w-n.w);
  return (old+dt*depth*10.4*(pressure(c)-pressure(n)))*exp(-tick.clock.y*drag);
}
fn deposit(p:vec2f)->vec3f {
  var loads=vec3f();
  for(var i=0u;i<u32(tick.control.y);i++){
    let hit=tick.stamps[i];
    let d=(p-hit.xy)/max(hit.z,.16);
    let mass=(floor(-hit.w)-1.)/2048.*exp(-2.*dot(d,d));
    let heat=2.*fract(-hit.w);
    let liquid=mass*smoothstep(.22,.62,heat);
    loads+=vec3f(mass-liquid,liquid,heat*liquid);
  }
  return loads;
}

@compute @workgroup_size(8,8)
fn lake(@builtin(global_invocation_id) id:vec3u){
  let cell=vec2i(id.xy);
  let dims=textureDimensions(prev);
  let ds=1./vec2f(dims);
  let uv=(vec2f(cell)+.5)*ds;
  let p=(uv-.5)*136.;
  let dt=tick.clock.y;
  let level=tick.clock.z;
  let init=tick.clock.w>0.;
  let h=level-bed(uv);
  let seconds=tick.clock.x;
  let ex=vec2f(ds.x,0.);
  let ez=vec2f(0.,ds.y);
  let feedback=f32(atomicExchange(&returns[id.y*dims.x+id.x],0u))*(1./4096.);
  if(dot(p,p)>60.*60.){
    textureStore(waterOut,cell,vec4f());
    textureStore(skinOut,cell,vec4f());
    return;
  }
  var c=textureLoad(prev,cell,0);
  var m=textureLoad(skin,cell,0);
  if(init){c=vec4f(); m=vec4f();}
  if(h<=0.){
    // Dry basalt retains a solid layer, flowing film, and thermal energy.
    var film=select(vec3f(),m.xyz,m.w<0.);
    var change=deposit(p)+vec3f(0.,1.,1.18)*min(.55,feedback);
    let dirs=array(ex,-ex,ez,-ez);
    if(!init){
      for(var i=0;i<4;i++){
        let at=uv+dirs[i];
        let dh=level-bed(at);
        let other=textureSampleLevel(skin,linear,at,0);
        let slope=clamp((h-dh)*2.1,-1.,1.);
        if(dh>0.){
          let wash=dt*.36*max(0.,textureSampleLevel(prev,linear,at,0).x+h-.06);
          change+=vec3f(0.,wash,1.1*wash);
        } else {
          let flow=select(vec2f(),other.yz,other.w<0.);
          change+=vec3f(0.,dt*1.3*(max(0.,slope)*flow-max(0.,-slope)*film.yz));
        }
      }
    }
    film=max(film+change,vec3f());
    let heat=clamp(film.z/max(.0001,film.y)-dt*(.09+.18/(.32+sqrt(film.y))),0.,1.65);
    let freeze=film.y*(1.-smoothstep(.20,.74,heat))*min(1.,dt*2.);
    let moving=min(2.,film.y-freeze);
    textureStore(skinOut,cell,vec4f(min(3.,film.x+freeze),moving,moving*heat,-1.));
    textureStore(waterOut,cell,vec4f());
    return;
  }
  let east=textureLoad(prev,cell+vec2i(1,0),0);
  let north=textureLoad(prev,cell+vec2i(0,1),0);
  let west=textureLoad(prev,cell-vec2i(1,0),0);
  let south=textureLoad(prev,cell-vec2i(0,1),0);
  let he=level-bed(uv+ex);
  let hn=level-bed(uv+ez);
  let rate=dt/(136.*ds.x);
  // Symplectic update. Use the same NEW face flux for both incident cells.
  // c*dt/dx <= .536 (depth <= 7m), below the 2-D CFL limit of 1/sqrt(2).
  let hw=level-bed(uv-ex);
  let hs=level-bed(uv-ez);
  var q=vec2f(flux(c,east,c.y,h,he,rate),flux(c,north,c.z,h,hn,rate));
  let incoming=vec2f(flux(west,c,west.y,hw,h,rate),flux(south,c,south.z,hs,h,rate));
  let div=select((q.x-incoming.x)+(q.y-incoming.y),0.,init);
  var eta=c.x-rate*div;
  if(init){eta=0.;}
  let spin=vec2f(sin(.43*p.y+seconds*.39)+.46*cos(.77*p.y-seconds*.27),
                 cos(.39*p.x-seconds*.31)-.47*sin(.69*p.x+seconds*.19));
  let speed=clamp(.5*(c.yz+vec2f(west.y,south.z))/max(.6,min(h,7.)),vec2f(-4.),vec2f(4.));
  let drift=select(speed,vec2f(),init)+.41*spin;
  let back=uv-dt*drift/136.;
  let raft=textureSampleLevel(skin,linear,back,0);
  let advected=textureSampleLevel(prev,linear,back,0).w;
  let vent=pow(saturate(.53+.28*sin(.52*p.x+.42*seconds)+.29*sin(.44*p.y-.61*seconds)+.18*spin.y),4.);
  var heat=mix(advected,.48+vent*.8+.09*spin.x,dt*.63);
  if(init || m.w<0.){
    heat=.54+.45*vent+.07*spin.x;
    eta=.035*spin.y;
    q=vec2f();
  }
  // Match the vent locations and mass-compensated return flows used by
  // the interaction proxy. Each mouth heats and feeds the local current.
  let rel=p-vec2f(14.,16.);
  let side=rel.y-.32*rel.x;
  let v1=.43*pow(abs(rel.x+.42*rel.y),2.)+2.7*side*side+.37*sin(rel.x*1.3)*side;
  let v2=dot(p+vec2f(20.,11.),p+vec2f(20.,11.));
  let rx=p.x+6.;
  let bend=p.y+15.-.32*rx-1.6*sin(.21*rx);
  let rift=.066*rx*rx+1.65*bend*bend;
  let supply=(exp(-v1/4.5)-.2*exp(-v1/22.5))*(.38+.24*sin(seconds*1.14))
    +(exp(-v2/6.)-.25*exp(-v2/24.))*(.26+.2*cos(seconds*.78))
    +(exp(-rift/2.5)-.20*exp(-rift/12.5))*(.84+.26*sin(.68*seconds)+.18*cos(.39*seconds+.7));
  heat+=dt*max(0.,supply)*.62;
  eta+=dt*supply;
  let radius=length(p);
  q+=dt*spin*(.55+1.18*vent)*min(h,1.);
  if(tick.impact.z!=0.){
    let rel=p-tick.impact.xy;
    let axis=tick.impact.xy/max(.01,length(tick.impact.xy));
    let across=dot(rel,vec2f(-axis.y,axis.x));
    let along=dot(rel,axis)+.32*across+.038*across*across;
    let r2=pow(max(.1,tick.impact.w),2.);
    let k=select(dot(rel,rel),along*along+.32*across*across,tick.control.x!=0.);
    let impulse=tick.impact.z*exp(-k/r2);
    eta+=impulse;
    q-=2.4*tick.control.x*axis*impulse;
    heat+=abs(impulse)*.33;
  }
  // Finite packet travelling from the measured waterline. Only its rising
  // flank pushes water out. The following drawdown leaves a broken wake.
  if(radius<38. && (tick.wave.y+tick.wave.w)>0.){
    let rel=p-vec2f(.62,0.);
    let angle=fract(atan2(rel.y,rel.x)/6.2831853+.5/128.);
    let st=vec2f(angle,(.5-4.*level)/17.);
    let bank=textureSampleLevel(coast,linear,st,0).xy;
    let off=length(rel)-24.*bank.x;
    if(off>=0. && off<16.){
      let dir=normalize(rel);
      let da=vec2f(1./128.,0.);
      let slope=(textureSampleLevel(coast,linear,fract(st+da),0).x-textureSampleLevel(coast,linear,fract(st-da),0).x)*10.19/max(.1,bank.x);
      let normal=normalize(dir+slope*vec2f(dir.y,-dir.x));
      let a=dir*bank.x*24.;
      let arrival=length(vec3f(a.x+.1*a.y,.81*(level-7.14),.95*a.y))/28.+off/(7.65+.37*spin.x+.24*sin(19.*angle));
      let impulse=pulse(tick.wave.x-arrival)*tick.wave.y+pulse(tick.wave.z-arrival)*tick.wave.w;
      let gain=(.46+.98*bank.y)*(.40+.82*pow(abs(dot(normal,vec2f(.8,.6))),2.));
      let coupling=gain*exp(-off*.19)*min(1.,h/.88);
      let before=pulse(tick.wave.x-arrival-dt)*tick.wave.y+pulse(tick.wave.z-arrival-dt)*tick.wave.w;
      let wake=pulse(tick.wave.x-arrival-.38)*tick.wave.y+pulse(tick.wave.z-arrival-.38)*tick.wave.w;
      let shoreDrive=1.-smoothstep(.0,3.8,off);
      eta+=coupling*((.39+shoreDrive*1.04)*(impulse-before)-dt*.46*wake);
      q+=normal*coupling*dt*((17.+28.*shoreDrive)*impulse-12.*wake);
      heat+=dt*coupling*impulse*1.44;
    }
  }
  let surge=smoothstep(.03,.92,tick.control.z)*exp(-.041*(radius-17.+spin.x*2.)*(radius-17.+spin.x*2.));
  eta=clamp(eta*exp(-.11*dt)+surge*dt*1.72-min(.22,feedback*.19),-2.2,3.8);
  q=select(vec2f(),clamp(q,vec2f(-18.),vec2f(18.)),vec2f(he,hn)>vec2f(0.));
  heat=clamp(heat+min(.3,feedback)+dt*(surge*.39-tick.control.w*.68),0.,1.48);
  let stretch=abs(north.y-c.y)+abs(east.z-c.z);
  let cracks=clamp(max(0.,raft.z)*exp(-dt*1.3)+dt*(stretch*.47+max(div,0.)*.83),0.,1.);
  let offset=select(vec2f(),raft.xy,!init && raft.w>=0. && bed(back)<level);
  let carry=(offset-dt*drift)*exp(-dt*(.17+smoothstep(.63,1.3,heat)*.83+.28*cracks));
  textureStore(waterOut,cell,vec4f(eta,q,heat));
  textureStore(skinOut,cell,vec4f(carry,select(cracks,0.,init),max(0.,-div)*.22));
}
