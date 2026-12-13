import { createTemporal } from "./temporal.js";
import { timed } from "./profile.js";
import { view } from "./optics.js";
import { oceanField } from "./sea.js";
import { airProbe } from "./aeration.js";
import { glassSize,sheet } from "./sheet.js";

const sites=glassSize[0]*glassSize[1];
const code=view+oceanField+airProbe+sheet+/* wgsl */ `
@group(0) @binding(10) var scene:texture_2d<f32>;
@group(0) @binding(12) var filmMap:texture_2d<f32>;

@vertex
fn quad(@builtin(vertex_index) vertex:u32) -> @builtin(position) vec4f {
  let p=vec2f(f32((vertex<<1u)&2u),f32(vertex&2u));
  return vec4f(2.*p-1.,0.,1.);
}
// Integrate a defocused highlight over a disc about the refracted ray.
// More samples only when the port is engulfed. A stable rotation avoids
// spokes on high contrast silhouettes without adding temporal sparkle.
fn aperture(center:vec2f,radius:f32,uv:vec2f) -> vec3f {
  let clear=textureSampleLevel(scene,field,center,0.).rgb;
  if(radius<.0009){return clear;}
  let count=select(9,24,radius>.015);
  let angle=hash(floor(uv*cam.pixels))*6.2831853;
  var axis=vec2f(cos(angle),sin(angle));
  var sum=clear*clear;
  var total=1.;
  let size=vec2f(1./cam.aspect,1.)*radius;
  for(var i=1;i<=count;i++){
    let r=sqrt(f32(i)/f32(count));
    let c=textureSampleLevel(scene,field,center+size*axis*r,0.).rgb;
    let weight=1.+1.72*smoothstep(.71,.99,max(c.r,max(c.g,c.b)));
    sum+=weight*c*c;
    total+=weight;
    axis=vec2f(-.73737*axis.x-.67549*axis.y,.67549*axis.x-.73737*axis.y);
  }
  return sqrt(sum/total);
}
@fragment
fn background(@builtin(position) pixel:vec4f) -> @location(0) vec4f {
  let uv=pixel.xy/vec2f(textureDimensions(scene));
  let state=textureSampleLevel(filmMap,field,uv,0.);
  let film=state.x*(1.-smoothstep(-.055,-.01,state.y));
  // The temporal buffer stores signed path length. On the air side,
  // let a breaker inside the near focus distance soften before it hits.
  let ray=textureLoad(scene,vec2i(pixel.xy),0);
  let close=select(0.,1.-smoothstep(.15,.55,abs(ray.w)),state.y<0.);
  let surge=max(state.z,.44*close);
  let air=state.w;
  if(abs(state.y)>.094 && film+surge+air<.008){
    return vec4f(ray.rgb,1.);
  }

  let texel=vec2f(1./cam.aspect,1.);
  let down=vec2f(-cam.right.y,cam.up.y);
  let q=uv/texel;
  let run=q-down*cam.time*.96;
  let offset=vec2f(rough(run*3.7),rough(run.yx*4.2+32.))-.5;
  let fine=vec2f(rough(run*11.+offset*1.6),rough(run.yx*9.-offset*2.))-.5;
  let swell=offset+.36*fine;
  let dx=vec2f(1.13/dims.x,0.);
  let dy=vec2f(0.,1.13/dims.y);
  let l=textureSampleLevel(filmMap,field,uv-dx,0.).xy;
  let r=textureSampleLevel(filmMap,field,uv+dx,0.).xy;
  let t=textureSampleLevel(filmMap,field,uv-dy,0.).xy;
  let b=textureSampleLevel(filmMap,field,uv+dy,0.).xy;
  let gradient=vec2f(r.x-l.x,b.x-t.x);
  let curvature=l.x+r.x+t.x+b.x-4.*state.x;
  let slope=gradient/(.33+length(gradient));
  // The moving contact line pulls a narrow, curved lens up the port.
  // Reference the same signed density as the ocean. Pinning and impact
  // displace just the rim, leaving the two actual media on either side.
  let slip=rough(q*vec2f(19.,5.)+2.*offset+cam.time*.54)-.5;
  let flood=smoothstep(-.075,.028,state.y)*surge;
  let signed=state.y+.006*film+(.035*swell.y+.022*slip)*(.85+1.6*surge+air);
  let width=.027+.046*surge+.017*air;
  let edge=1.-smoothstep(.0,width,abs(signed));
  let lip=vec2f(r.y-l.y,b.y-t.y);
  let curve=lip/(.003+length(lip));
  let crest=(curve+.88*fine)*edge*(1.-1.65*signed/width);
  let wet=smoothstep(.008,.22,film);
  let coat=smoothstep(.18,.62,film);
  let lobe=clamp(.65+.85*swell.x+.34*fine.y,.15,1.);
  let veil=clamp(surge*(.55+.78*lobe)+air*(.34+.5*lobe),0.,1.);
  // The lens is swept by lobes of water during entry. Their deflection
  // pulls the underwater view up over the glass ahead of the contact line.
  let sweep=flood*(.44+lobe)*(.69*down+.76*fine);
  let normal=normalize(vec3f(1.13*crest+wet*slope*1.1-sweep
    +swell*(.49*film*coat+1.83*veil),1.));
  let bent=refract(vec3f(0.,0.,-1.),normal,.7502);
  let center=uv+texel*bent.xy*(.22+.25*veil+.22*flood);
  let focus=clamp(.75*abs(curvature)+.34*length(slope),0.,1.);
  let radius=.009*film+.029*focus*wet+.029*edge+.061*veil*veil+.025*flood;
  let color=aperture(center,radius,uv);
  let ambient=.16+.84*cam.weather.x;
  let rim=pow(max(0.,dot(normal.xy,vec2f(.28,.96))),2.);
  let line=1.-smoothstep(.0,.32*width,abs(signed));
  let glow=smoothstep(.0,.42*width,signed)*(1.-smoothstep(.42*width,width,signed));
  let tint=vec3f(.7,.93,1.)*ambient;
  let transmission=1.-.065*film*coat-.17*line-.14*veil-.13*length(normal.xy)*coat;
  let c=color*transmission+tint*(.032*film*coat+.09*veil+.11*glow+.38*rim*max(coat,edge));
  let froth=clamp(air*(.61+.28*lobe+.34*fine.x),0.,.9);
  return vec4f(mix(c,tint*(.61+.28*lobe),froth),1.);
}
`;

export function createLens(device,format,resources) {
  const usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
  const states=[0,1].map(()=>({
    film:device.createBuffer({size:16*sites,usage}),
    motion:device.createBuffer({size:32*sites,usage}),
  }));
  const module=device.createShaderModule({label:"Wet lens",code});
  const compute=device.createComputePipeline({layout:"auto",compute:{module,entryPoint:"soak"}});
  const base=device.createRenderPipeline({layout:"auto",vertex:{module,entryPoint:"quad"},
    fragment:{module,entryPoint:"background",targets:[{format}]}});
  const coat=device.createComputePipeline({layout:"auto",compute:{module,entryPoint:"coat"}});
  const temporal=createTemporal(device,resources);
  const surface=device.createTexture({size:glassSize,format:"rgba16float",
    usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING});
  const slots=resources.slice(0,16);
  slots[11]=slots[12]=surface.createView();
  slots[14]={buffer:temporal.prior};
  const bind=(pipeline,keys)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
    entries:keys.map(binding=>({binding,resource:slots[binding]}))});
  const sample=states.map(({film,motion},i)=>{
    slots[8]={buffer:film};
    slots[9]={buffer:states[1-i].film};
    slots[18]={buffer:states[1-i].motion};
    slots[19]={buffer:motion};
    const soak=bind(compute,[0,1,2,4,5,7,8,9,13,14,15,18,19]);
    slots[9]={buffer:film};
    slots[18]={buffer:motion};
    return {soak,coat:bind(coat,[0,9,11,18])};
  });
  let scene,raw,views,display,level,last=-1,slot=0;
  return {
    get film(){return states[slot].film;},
    get motion(){return states[slot].motion;},
    centerOffset:16*(sites/2+glassSize[0]/2),
    prepare(encoder,target,cam,time,depth) {
      const {width,height}=target;
      if(!scene || width!==scene.width || height!==scene.height) {
        scene?.destroy();
        scene=device.createTexture({size:[width,height],format,
          usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.TEXTURE_BINDING});
        raw=scene.createView();
        views=temporal.resize([width,height],raw,depth);
        display=views.map(view=>{
          slots[10]=view;
          return bind(base,[0,2,4,5,10,12]);
        });
      }
      if(cam.level!==level || time<last || time-last>.25) {
        encoder.clearBuffer(states[slot].film);
        encoder.clearBuffer(states[slot].motion);
      }
      slot=1-slot;
      level=cam.level;
      last=time;
      const pass=encoder.beginComputePass(timed(encoder,"Glass contact"));
      pass.setPipeline(compute);
      pass.setBindGroup(0,sample[slot].soak);
      pass.dispatchWorkgroups(sites/64);
      pass.setPipeline(coat);
      pass.setBindGroup(0,sample[slot].coat);
      pass.dispatchWorkgroups(sites/64);
      pass.end();
      return raw;
    },
    finish(encoder,target) {
      const background=display[temporal.resolve(encoder,views)];
      const pass=encoder.beginRenderPass(timed(encoder,"Lens",{colorAttachments:[
        {view:target.createView(),loadOp:"clear",storeOp:"store",clearValue:[0,0,0,1]},
      ]}));
      pass.setPipeline(base);
      pass.setBindGroup(0,background);
      pass.draw(3);
      pass.end();
    },
  };
}
