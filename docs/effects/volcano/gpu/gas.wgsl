// The volume spans 80 x 44 x 80 m. Trilinear backtracing carries XZ wind,
// buoyancy and soot. The shelf interrupts transport below its surface.
@group(0) @binding(0) var<uniform> tick:array<vec4f,4>;
@group(0) @binding(1) var old:texture_3d<f32>;
@group(0) @binding(2) var field:texture_storage_3d<rgba16float,write>;
@group(0) @binding(3) var lake:texture_2d<f32>;
@group(0) @binding(4) var shore:texture_2d<f32>;
@group(0) @binding(5) var linear:sampler;
@group(0) @binding(6) var crust:texture_2d<f32>;
@compute @workgroup_size(4,4,4)
fn transport(@builtin(global_invocation_id) id:vec3u){
  let span=vec3f(80.,44.,80.);
  let uv=(vec3f(id)+.5)/vec3f(textureDimensions(old));
  let p=uv*span-vec3f(40.,6.,40.);
  let dt=tick[0].y; let t=tick[0].x; let level=tick[0].z;
  let terrain=textureSampleLevel(shore,linear,p.xz/136.+.5,0.).x*40.-12.;
  let pool=textureSampleLevel(lake,linear,p.xz/136.+.5,0.);
  let h=p.y-max(terrain,level+pool.x);
  if(h<-.5){textureStore(field,vec3i(id),vec4f());return;}
  let here=textureLoad(old,vec3i(id),0);
  let back=uv-vec3f(here.x,1.+here.z*4.,here.y)*dt/span;
  var gas=textureSampleLevel(old,linear,back,0.);
  if(tick[0].w>0. || back.y<0.){gas=vec4f();}
  let wind=vec2f(sin(.53*p.z+.56*t+.5*p.y)+cos(.41*p.y+.24*t),
                 cos(.38*p.x+.73*t-.35*p.y)+sin(.69*p.y-.37*t));
  let radius=length(p.xz);
  let film=textureSampleLevel(crust,linear,p.xz/136.+.5,0.);
  let evaporate=select(0.,min(.84,film.z*3.),film.w<-.5);
  let breaker=smoothstep(.22,1.,pool.x)*smoothstep(1.,6.,length(pool.yz));
  let source=(saturate(pool.w-.46)+evaporate+.81*breaker)*exp(-.57*max(0.,h));
  let eruption=exp(-.065*(radius-17.)*(radius-17.))*tick[3].z*exp(-abs(h)*.09);
  let front=abs(tick[1].x-length(p-vec3f(.62,7.14,0.))/28.-.13);
  let gust=tick[1].y*exp(-32.*front*front-abs(h)*.95);
  let drift=mix(gas.xy,wind*(1.+gas.z)+pool.yz*source*.18,dt*1.25)
            +dt*gust*13.*normalize(p.xz+vec2f(.01));
  let heat=min(2.,gas.z*exp(-dt*.46)+dt*(source*3.4+eruption*2.7));
  let density=min(1.,gas.w*exp(-dt*.39)+dt*(source*(.43+.28*breaker)+1.45*gust+1.12*eruption));
  textureStore(field,vec3i(id),vec4f(drift,heat,density));
}
