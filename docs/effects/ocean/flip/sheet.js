// The glass has its own time history. Units are window heights per second
// for flow, metres per second for camera motion, and cells for bead centres.
export const glassSize=[128,72];
const [width,height]=glassSize;

export const sheet=/* wgsl */ `
const gridSize=vec2i(${width},${height});
const dims=vec2f(gridSize);
struct Motion {
  flow:vec2f, surge:f32, air:f32,
  travel:vec3f, depth:f32,
}
@group(0) @binding(8) var<storage,read_write> contact:array<vec4f>;
@group(0) @binding(9) var<storage,read> stamps:array<vec4f>;
@group(0) @binding(11) var filmOut:texture_storage_2d<rgba16float,write>;
@group(0) @binding(14) var<uniform> prior:Camera;
@group(0) @binding(18) var<storage,read> before:array<Motion>;
@group(0) @binding(19) var<storage,read_write> after:array<Motion>;

fn glassPoint(c:Camera,uv:vec2f) -> vec3f {
  let pos=(2.*uv-1.)*vec2f(c.aspect,-1.);
  return c.eye+glass*(c.forward+c.tangent*(pos.x*c.right+pos.y*c.up));
}
fn inGlass(c:vec2i) -> bool {return all(c>=vec2i(0)) && all(c<gridSize);}
fn slot(c:vec2i) -> i32 {return c.y*gridSize.x+c.x;}
// Water below the meniscus supplies the sheet. No inflow beyond the rim.
fn layer(c:vec2i) -> f32 {
  if(!inGlass(c)){return 0.;}
  let w=stamps[slot(c)].w;
  return select(w,1.,w<0.);
}
fn upstreamFilm(p:vec2f) -> f32 {
  let c=vec2i(floor(p));
  let f=fract(p);
  return mix(mix(layer(c),layer(c+vec2i(1,0)),f.x),
    mix(layer(c+vec2i(0,1)),layer(c+vec2i(1,1)),f.x),f.y);
}
fn laplacian(c:vec2i) -> f32 {
  return layer(c-X.xy)+layer(c+X.xy)+layer(c-Y.xy)+layer(c+Y.xy)-4.*layer(c);
}
fn rough(p:vec2f) -> f32 {
  let f=fract(p);
  return textureSampleLevel(noiseMap,repeatMap,(floor(p)+f*f*(3.-2.*f)+.5)/256.,0.).x;
}

// Keep the random threshold independent of elapsed time. Multiplying
// floating point coordinates by the tick lost the low bits in long storms,
// turning many rare rain hits into exact zeroes on the same frame.
fn randomDrop(key:u32) -> f32 {
  let state=key*747796405u+2891336453u;
  let word=((state>>((state>>28u)+4u))^state)*277803737u;
  return f32(((word>>22u)^word)>>8u)/16777216.;
}

@compute @workgroup_size(64)
fn soak(@builtin(global_invocation_id) id:vec3u) {
  let cell=vec2i(i32(id.x)%gridSize.x,i32(id.x)/gridSize.x);
  let p=vec2f(cell)+.5;
  let uv=p/dims;
  let point=glassPoint(cam,uv);
  let fluid=fetchSea(point);
  let depth=fluid.liquid.x-iso;
  let stamp=stamps[id.x];
  let prev=before[id.x];
  let live=any(stamp.xy!=vec2f(0.));
  let dt=select(0.,cam.frame.y,live);
  let start=stamp.w;
  let submerged=depth>0.;
  let emerge=start<0. && !submerged;
  let enter=live && start>=0. && submerged;

  // Measure the movement of this point of the port, including bank and
  // pitch. Suppress impulses on preset cuts and while the clock is held.
  let travel=select(prev.travel,clamp((point-glassPoint(prior,uv))/max(dt,.001),
    vec3f(-8.),vec3f(8.)),dt>0.);
  let impulse=prev.travel-travel;
  let kick=vec2f(dot(impulse,cam.right),-dot(impulse,cam.up));
  let down=vec2f(-cam.right.y,cam.up.y);
  let speed=select(0.,(depth-prev.depth)*.34/max(dt,.011),dt>0.);
  let splash=smoothstep(.22,2.4,abs(speed));
  let bubbles=aeration(fluid.point);
  let spray=fluid.region*max(0.,fluid.liquid.w);
  let foam=fluid.region*(1.65*bubbles.x+1.23*bubbles.y+.14*fluid.liquid.z+.29*fluid.liquid.y);
  let cloud=smoothstep(.015,.43,foam+.09*spray)*smoothstep(-.26,.04,depth);
  let air=max(cloud,prev.air*exp(-dt*select(12.,5.8,submerged)));
  // The leading meniscus reaches across nearby dry glass. Base its
  // reach on approach speed. A stationary split shot stays in focus.
  let approach=smoothstep(.07,1.35,speed);
  let front=approach*smoothstep(-.026-.13*approach,0.,depth);
  var surge=prev.surge*exp(-dt*mix(select(19.,14.,submerged),5.,air));
  if(!submerged){surge=max(surge,.95*front);}
  if(enter){surge=max(surge,.28+.72*smoothstep(.04,1.24,speed));}
  if(emerge){surge=max(surge,.17+.83*splash);}
  let scale=dims/vec2f(cam.aspect,1.);
  let age=select(select(1.,0.,enter),min(1.,-1.-start+dt),start<0.);
  if(submerged){
    contact[id.x]=vec4f(p,0.,-1.-age);
    after[id.x]=Motion(vec2f(0.),surge,air,travel,depth);
    return;
  }

  // A heterogeneous contact angle splits the receding front into fingers.
  // Relax tangential velocity against viscous drag. Surface tension acts
  // along the gradient of curvature, countering steep thickness jumps.
  let q=uv*vec2f(cam.aspect,1.);
  let grain=rough(q*vec2f(4.5,2.6)+.58*rough(q*3.2));
  let pin=rough(q*vec2f(16.,4.5)+1.2*grain);
  let grip=.71*grain+.29*pin;
  let mobility=.68+1.68*grip;
  let slope=vec2f(layer(cell+X.xy)-layer(cell-X.xy),layer(cell+Y.xy)-layer(cell-Y.xy));
  let tension=vec2f(laplacian(cell+X.xy)-laplacian(cell-X.xy),
                    laplacian(cell+Y.xy)-laplacian(cell-Y.xy));
  let crossFlow=vec2f(down.y,-down.x)*(.25*(pin-.5)+.24*(grain-.5));
  let load=smoothstep(.02,.54,start);
  let terminal=(down*mobility+crossFlow)*(.54+.46*load)+.052*tension-.095*slope;
  let drift=mix(prev.flow,terminal,1.-exp(-dt*13.));
  let flow=clamp(drift+.12*load*clamp(kick,vec2f(-1.6),vec2f(1.6)),vec2f(-2.6),vec2f(2.6));
  let moving=select(flow,(down*mobility+crossFlow)*(.52+.3*splash),emerge);

  // Backtrace the column and approximate compression by local divergence.
  // Limit both corrections so an empty cell cannot generate new liquid.
  let incoming=upstreamFilm(vec2f(cell)-dt*scale*flow);
  let hi=gridSize-1;
  let dv=before[slot(min(hi,cell+X.xy))].flow.x-before[slot(max(vec2i(0),cell-X.xy))].flow.x;
  let dw=before[slot(min(hi,cell+Y.xy))].flow.y-before[slot(max(vec2i(0),cell-Y.xy))].flow.y;
  let squeeze=clamp(-.065*dt*dot(scale,vec2f(dv,dw)),-.07,.05);
  let drain=dt*(.24+.56*grip+.22*pin);
  var film=clamp(incoming*(1.+squeeze)-drain,0.,1.16);
  if(emerge){film=1.;}
  if(!emerge && start>film){
    film=max(film,min(.19,start)*exp(-dt*8.)-.22*dt);
  }
  // Pin small beads where the film ruptures. Drops merge by mass and
  // centroid, then accelerate and leave a thinner wet track behind them.
  let rupture=start>=.31 && film<.31;
  let rain=cam.weather.y*.0022+min(1.,spray)*.065;
  let seed=u32(round(cam.time/DT))*u32(gridSize.x*gridSize.y)+id.x;
  var mass=0.;
  var sum=vec2f(0.);
  if(randomDrop(seed)<select(rain*dt,.001+.011*(1.-grip),rupture)){
    let a=randomDrop(seed^0x748ea92bu);
    mass=.057+.94*a*a*a;
    sum=(p+vec2f(randomDrop(seed^0x357ac431u),randomDrop(seed^0x91998a09u))-.5)*mass;
  }
  for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
    let neighbor=cell+vec2i(x,y);
    if(!inGlass(neighbor)){continue;}
    let i=slot(neighbor);
    let old=stamps[i];
    let amount=max(0.,old.z-dt*(.061+.33*old.z));
    if(amount==0.){continue;}
    let speed=smoothstep(.15,1.3,old.z);
    let slide=dt*scale*speed*(.23*down+.14*before[i].flow);
    let pos=old.xy+clamp(slide,vec2f(-.99),vec2f(.99));
    if(all(vec2i(floor(pos))==cell)) {
      mass+=amount;
      sum+=amount*pos;
    } else if(x==0 && y==0) {film=max(film,.086*speed);}
  }}
  let centroid=select(p,sum/max(.000001,mass),mass>0.);
  contact[id.x]=vec4f(centroid,mass,film);
  after[id.x]=Motion(moving,surge,air,travel,depth);
}

// Resolve sub-cell centroids into the same optical height as the sheet.
// The footprint broadens with mass and a running drop leaves a narrow
// shoulder uphill. The resulting relief only bends light from the scene.
@compute @workgroup_size(64)
fn coat(@builtin(global_invocation_id) id:vec3u) {
  let cell=vec2i(i32(id.x)%gridSize.x,i32(id.x)/gridSize.x);
  let state=before[id.x];
  let film=stamps[id.x].w;
  var relief=0.;
  if(film>=0. && film<.36){
    let down=vec2f(-cam.right.y,cam.up.y);
    let aspect=vec2f(cam.aspect*dims.y/dims.x,1.);
    for(var y=-1;y<=1;y++){for(var x=-1;x<=1;x++){
      let n=cell+vec2i(x,y);
      if(!inGlass(n)){continue;}
      let bead=stamps[slot(n)];
      if(bead.z<=0.){continue;}
      let q=(vec2f(cell)+.5-bead.xy)*aspect;
      let run=smoothstep(.12,1.,bead.z);
      let radius=.6+.63*sqrt(min(1.,bead.z));
      let r=q+down*run*max(0.,-dot(q,down))*.26;
      let cap=max(0.,1.-dot(r,r)/(radius*radius));
      relief+=(.085+.24*run)*smoothstep(.0,.18,bead.z)*cap*cap;
    }}
  }
  // Continue the water below the line for smooth optical derivatives.
  let height=select(film+relief*(1.-smoothstep(.0,.36,film)),1.,film<0.);
  textureStore(filmOut,cell,vec4f(height,state.depth,state.surge,state.air));
}
`;
