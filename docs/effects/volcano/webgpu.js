// Default native renderer. Only static meshes, textures, authored events and the
// smith palette cross the API boundary. No WebGL canvas or simulation copies.
import {ventSource} from "./eruption.js?v=1";
const N=512, PARCELS=16384, VOLUME=[64,32,64], LIGHT_GRID=[32,16,32];
const headerBytes=(244+96)*4;
const source = async name => {
  const response=await fetch(new URL("./gpu/"+name+".wgsl?v=5",import.meta.url));
  if(!response.ok)throw Error(name+" shader HTTP "+response.status);
  return response.text();
};

export async function createForgeGPU(host,assets){
  const adapter=await navigator.gpu?.requestAdapter();
  if(!adapter)throw Error("No WebGPU adapter");
  const device=await adapter.requestDevice();
  const canvas=document.createElement("canvas");
  canvas.id="volcano-gpu";
  canvas.style.cssText="position:fixed;inset:0;width:100%;height:100%;z-index:-3;pointer-events:none;display:none";
  canvas.setAttribute("aria-hidden","true");
  try{
    const context=canvas.getContext("webgpu");
    if(!context)throw Error("No WebGPU context");
    const format=navigator.gpu.getPreferredCanvasFormat();
    context.configure({device,format,alphaMode:"opaque"});
    device.pushErrorScope("validation");
    const renderer=await build(device,canvas,context,format,assets);
    const error=await device.popErrorScope();
    if(error)throw Error(error.message);
    host.after(canvas);
    const info=adapter.info;
    return Object.assign(renderer,{canvas,adapter:{vendor:info?.vendor,architecture:info?.architecture,
      fallback:info?.isFallbackAdapter}});
  }catch(error){
    canvas.remove();
    device.destroy();
    throw error;
  }
}

async function build(d,canvas,context,format,assets){
  const B=GPUBufferUsage,T=GPUTextureUsage,q=d.queue;
  const modules={};
  const frame=await source("frame");
  const curtain=await source("curtain");
  for(const name of ["lake","spray","gas","constraints","world","air"]){
    const prelude=["constraints","world","air"].includes(name)?frame+"\n":ventSource+"\n";
    const sheet=name==="spray" || name==="world" ? curtain : "";
    const mod=d.createShaderModule({label:name,code:prelude+sheet+await source(name)});
    const report=await mod.getCompilationInfo();
    const errors=report.messages.filter(m=>m.type==="error");
    if(errors.length)throw Error(name+": "+errors.map(m=>m.lineNum+" "+m.message).join("\n"));
    modules[name]=mod;
  }
  const pipelines={};
  async function compute(name,entryPoint){
    pipelines[entryPoint]=await d.createComputePipelineAsync({label:entryPoint,layout:"auto",
      compute:{module:modules[name],entryPoint}});
  }
  for(const [name,entries] of Object.entries({lake:["lake"],spray:["scatter","gather","compact"],
    gas:["transport"],constraints:["constrain","bounce"]})){
    for(const entry of entries)await compute(name,entry);
  }
  const meshLayout={arrayStride:36,attributes:["float32x3","float32x3","float32x2","float32"]
    .map((format,shaderLocation)=>({shaderLocation,format,offset:[0,12,24,32][shaderLocation]}))};
  const unit=n=>({arrayStride:n*4,attributes:[{shaderLocation:0,offset:0,format:"float32x"+n}]});
  const hdr={format:"rgba16float"};
  const blend={color:{srcFactor:"src-alpha",dstFactor:"one-minus-src-alpha"},
    alpha:{srcFactor:"one",dstFactor:"one-minus-src-alpha"}};
  async function pipeline(name,vs,fs,layout,targets=[hdr]){
    const post=vs==="full",module=post?modules.air:modules.world;
    const desc={label:name,layout:"auto",vertex:{module,entryPoint:vs,buffers:layout?[layout]:[]}};
    if(fs)desc.fragment={module,entryPoint:fs,targets};
    if(!post)desc.depthStencil={format:fs?"depth24plus":"depth16unorm",
      depthWriteEnabled:name!=="particles",depthCompare:"less-equal",
      ...(!fs?{depthBias:2,depthBiasSlopeScale:1.55}:{})};
    pipelines[name]=await d.createRenderPipelineAsync(desc);
  }
  await pipeline("shadow","shadowVS",null,meshLayout);
  await pipeline("body","meshVS","meshFS",meshLayout);
  await pipeline("sea","seaVS","seaFS",unit(4));
  await pipeline("jets","tubeVS","streamFS",unit(4));
  await pipeline("contacts","stripVS","streamFS",unit(3));
  await pipeline("particles","particleVS","particleFS",null,[{...hdr,blend}]);
  await pipeline("fog","full","integrate",null,[hdr,hdr]);
  await pipeline("bloom","full","downsample");
  await pipeline("display","full","composite",null,[{format}]);
  await pipeline("stoneMip","full","reduce",null,[{format:"rgba8unorm"}]);

  let persistentBytes=0,textureInitBytes=0,geometryBytes=0,textureInitDraws=0;
  function buffer(label,bytes,usage=B.STORAGE,data){
    const size=Math.ceil(bytes/4)*4;
    const b=d.createBuffer({label,size,usage:usage|B.COPY_DST,mappedAtCreation:!!data});
    if(data){
      new Uint8Array(b.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
      b.unmap();geometryBytes+=size;
    }
    persistentBytes+=size;
    return {buffer:b};
  }
  function mesh(label,geo){
    return {v:buffer(label,geo.verts.byteLength,B.VERTEX,geo.verts).buffer,
      i:buffer(label+" indices",geo.indices.byteLength,B.INDEX,geo.indices).buffer,
      count:geo.indices.length,format:geo.indices.BYTES_PER_ELEMENT===2?"uint16":"uint32"};
  }
  const env=mesh("cavern",assets.envGeo),anvil=mesh("anvil",assets.anvilGeo),
    smith=mesh("smith",assets.smithGeo),sea=mesh("lake",assets.lavaGeo),
    tube=mesh("jet",assets.fallGeo),strip=mesh("tongue",assets.ribbon);
  const bytesPerPixel={rgba16float:8,depth16unorm:2,depth24plus:4,rgba8unorm:4,r8unorm:1,rg8unorm:2};
  function texture(label,size,format="rgba16float",usage=T.STORAGE_BINDING|T.COPY_SRC,transient=false){
    const tex=d.createTexture({label,size,format,dimension:size.length===3?"3d":"2d",usage:usage|T.TEXTURE_BINDING});
    const bytes=bytesPerPixel[format]*size.reduce((p,n)=>p*n,1);
    if(!transient)persistentBytes+=bytes;
    return {tex,view:tex.createView(),bytes};
  }
  function upload(label,w,h,format,data){
    const result=texture(label,[w,h],format,T.COPY_DST);
    textureInitBytes+=result.bytes;
    q.writeTexture({texture:result.tex},data.pixel||data,{bytesPerRow:w*bytesPerPixel[format]},[w,h]);
    return result.view;
  }
  const ground=upload("terrain",192,192,"r8unorm",assets.shoreField);
  const bank=upload("coast",128,17,"rg8unorm",assets.coast);
  const pair=(label,size)=>[0,1].map(i=>texture(label+i,size));
  const water=pair("surface",[N,N]),skin=pair("crust",[N,N]),gas=pair("plume",VOLUME);
  const bounced=texture("indirect light",LIGHT_GRID);
  const shadow=texture("shadow",[assets.shadowSize,assets.shadowSize],"depth16unorm",T.RENDER_ATTACHMENT);
  const linear=d.createSampler({minFilter:"linear",magFilter:"linear"});
  const tile=d.createSampler({minFilter:"linear",magFilter:"linear",mipmapFilter:"linear",addressModeU:"repeat",addressModeV:"repeat"});
  const rockMaps=[assets.basaltAlbedo,assets.basaltNormal].map((image,i)=>{
    const label="basalt "+i;
    const {width,height}=image;
    if(image.pixel)return upload(label,width,height,"rgba8unorm",image);
    const mipLevelCount=1+Math.floor(Math.log2(Math.max(width,height)));
    const texture=d.createTexture({label,size:[width,height],format:"rgba8unorm",mipLevelCount,
      usage:T.RENDER_ATTACHMENT|T.COPY_DST|T.TEXTURE_BINDING});
    q.copyExternalImageToTexture({source:image},{texture},[width,height]);
    textureInitBytes+=width*height*4;
    persistentBytes+=width*height*4;
    const e=d.createCommandEncoder();
    const level=baseMipLevel=>texture.createView({baseMipLevel,mipLevelCount:1});
    for(let i=1;i<mipLevelCount;i++){
      const pass=e.beginRenderPass({colorAttachments:[{view:level(i),loadOp:"clear",storeOp:"store"}]});
      pass.setPipeline(pipelines.stoneMip);
      pass.setBindGroup(0,group("stoneMip",{1:linear,8:level(i-1)}));
      pass.draw(3);pass.end();
      textureInitDraws++;
      persistentBytes+=4*Math.max(1,width>>i)*Math.max(1,height>>i);
    }
    q.submit([e.finish()]);
    return texture.createView();
  });
  const comparison=d.createSampler({minFilter:"linear",magFilter:"linear",compare:"less-equal"});
  const uniform=buffer("frame",headerBytes,B.UNIFORM),tick=buffer("tick",256,B.UNIFORM);
  const controls=buffer("sprite time",16,B.UNIFORM);
  const grid=buffer("PIC momentum",48*32*48*16);
  const returns=buffer("return impulse",N*N*4);
  const parcels=buffer("secondary spray",PARCELS*32,B.STORAGE|B.COPY_SRC);
  const visible=buffer("live particles",(PARCELS+assets.maxSpray+240)*48);
  const emberHeat=buffer("airborne heat",32*24*32*4,B.STORAGE|B.COPY_SRC);
  const bins=buffer("emissive bins",LIGHT_GRID.reduce((a,b)=>a*b)*4);
  const launches=buffer("authored particles",assets.maxSpray*44);
  const packed=new Float32Array(assets.maxSpray*11);
  const codes=new Uint32Array(packed.buffer);
  const indirect=buffer("particle arguments",16,B.INDIRECT|B.STORAGE|B.COPY_SRC);
  const contacts=buffer("contact strips",assets.contactCapacity*64,B.STORAGE|B.COPY_SRC);
  const tubes=buffer("jets",64*32);
  const links=buffer("XPBD chains",(3*assets.sheetCapacity+9)*25*32,B.STORAGE|B.COPY_SRC);
  q.writeBuffer(indirect.buffer,0,new Uint32Array([6,0,0,0]));

  // The two groups reference opposite sides of the ping-pong state. No
  // bind group or GPU resource allocation in the steady-state frame loop.
  function group(name,bindings){
    return d.createBindGroup({label:name,layout:pipelines[name].getBindGroupLayout(0),
      entries:Object.entries(bindings).map(([binding,resource])=>({binding:+binding,resource}))});
  }
  const sim=[0,1].map(i=>{
    const a=1-i;
    const fluid={0:tick,1:water[i].view,3:linear,4:parcels,5:grid};
    return {
      lake:group("lake",[tick,water[a].view,skin[a].view,ground,bank,linear,water[i].view,skin[i].view,returns]),
      scatter:group("scatter",fluid),
      gather:group("gather",{...fluid,2:ground,6:returns}),
      transport:group("transport",[tick,gas[a].view,gas[i].view,water[i].view,ground,linear,skin[i].view,emberHeat]),
    };
  });
  const scene=[0,1].map(i=>{
    const fluid={0:uniform,1:linear,2:water[i].view};
    const stream={0:uniform,1:linear,5:bounced.view};
    return {
      compact:group("compact",{1:water[i].view,2:ground,3:linear,4:parcels,7:visible,8:indirect,9:launches,10:controls,11:bins,12:emberHeat,13:tubes}),
      constrain:group("constrain",{...fluid,5:contacts,6:links,9:parcels}),
      bounce:group("bounce",{...fluid,4:ground,7:bounced.view,8:bins}),
      shadow:group("shadow",{0:uniform,11:links}),
      body:group("body",{...stream,2:water[i].view,3:skin[i].view,6:shadow.view,7:comparison,8:rockMaps[0],9:rockMaps[1],10:tile,11:links}),
      sea:group("sea",{...fluid,3:skin[i].view,4:ground,5:bounced.view}),
      contacts:group("contacts",{...stream,11:links,12:contacts}),
      jets:group("jets",{...stream,13:tubes}),
      particles:group("particles",{0:uniform,14:visible}),
    };
  });
  let targets=[],targetBytes=0,post;
  function resize(w,h){
    if(post && w===canvas.width && h===canvas.height)return;
    for(const target of targets)target.tex.destroy();
    canvas.width=w;canvas.height=h;
    const full=[w,h],half=full.map(n=>Math.ceil(n/2)),quarter=full.map(n=>Math.ceil(n/4));
    const rt=(label,size,format="rgba16float")=>texture(label,size,format,T.RENDER_ATTACHMENT,true);
    const hdr=rt("HDR",full),depth=rt("camera",full,"depth24plus"),mist=rt("mist",half),
      warp=rt("distortion",half),glare=rt("glare",quarter);
    targets=[hdr,depth,mist,warp,glare];
    targetBytes=targets.reduce((sum,t)=>sum+t.bytes,0);
    post={hdr,depth,mist,warp,glare,half,
      fog:gas.map(g=>group("fog",{0:uniform,1:linear,4:ground,5:bounced.view,6:g.view,7:depth.view})),
      bloom:group("bloom",{0:uniform,1:linear,8:hdr.view}),
      display:group("display",{0:uniform,1:linear,7:depth.view,8:hdr.view,9:mist.view,10:glare.view,11:warp.view})};
  }

  let index=0,needsReset=true,elapsed=0,stats={},lost=false,pending;
  const tickData=new Float32Array(64),frameData=new Float32Array(headerBytes/4);
  const drawData=new Float32Array(4),jetData=new Float32Array(64*8);
  const errors=[];
  d.onuncapturederror=e=>{
    if(errors.length<4)errors.push(e.error.message);
    console.error("Volcano WebGPU",e.error.message);
  };
  d.lost.then(info=>{
    if(info.reason==="destroyed")return;
    lost=true;errors.push(info.message);
  });
  const counters=()=>({drawCalls:0,computeDispatches:0,simulationSteps:0,textureUploadBytes:0,
    bufferUploadBytes:0,readbacks:0,trianglesExcludingIndirect:0,dispatches:{},draws:{},submissions:0});
  let cost=counters();
  function write(dst,data,start=0,count=data.length,offset=0){
    if(!count)return;
    q.writeBuffer(dst.buffer,offset,data,start,count);
    cost.bufferUploadBytes+=count*data.BYTES_PER_ELEMENT;
  }
  function dispatch(pass,groups,name,x,y=1,z=1){
    pass.setPipeline(pipelines[name]);
    pass.setBindGroup(0,groups[name]);
    pass.dispatchWorkgroups(x,y,z);
    cost.computeDispatches++;
    cost.dispatches[name]=(cost.dispatches[name]||0)+1;
  }
  function submit(e){q.submit([e.finish()]);cost.submissions++;}
  function reset(){
    pending=null;needsReset=true;elapsed=0;index=0;cost=counters();stats={};
  }
  function simulate({dt,clock,level,strike,wave,coatStamps,count,erupt,cool,stage}){
    if(lost)return;
    if(stage<4 && !needsReset){elapsed+=dt;return;}
    // Include the last simulation tick and rendering in one submission.
    // Earlier ticks must consume their uniforms before we overwrite them.
    if(pending){submit(pending);pending=null;}
    tickData.set([clock,dt,level,+needsReset]);
    tickData.set(wave,4);
    tickData.set(strike?strike.slice(0,4):[0,0,0,1],8);
    tickData.set([strike?.[4]||0,count,erupt,cool],12);
    if(count)tickData.set(coatStamps.subarray(0,count*4),16);
    write(tick,tickData,0,16+4*count);
    index=1-index;
    const g=sim[index],e=d.createCommandEncoder();
    if(needsReset)for(const b of [links,returns,parcels,emberHeat])e.clearBuffer(b.buffer);
    e.clearBuffer(grid.buffer);
    const pass=e.beginComputePass();
    dispatch(pass,g,"lake",N/8,N/8);
    if(stage>=5){
      dispatch(pass,g,"scatter",PARCELS/64);
      dispatch(pass,g,"gather",PARCELS/64);
    }
    dispatch(pass,g,"transport",...VOLUME.map(n=>n/4));
    pass.end();pending=e;
    cost.simulationSteps++;
    elapsed+=dt;
    needsReset=false;
  }
  // Match Launch in spray.wgsl. All kinematics and the packed thermal
  // cutoff stay float32. Kinds range from -8 to 3 in hundredths. The
  // remaining 21 bits are a normalised seed shared by adjacent patches.
  function uploadSpray(data,start,count){
    for(let i=0;i<count;i++){
      const src=(start+i)*12,dst=i*11;
      for(let j=0;j<9;j++)packed[dst+j]=data[src+j];
      codes[dst+9]=((800+Math.round(data[src+10]*100))<<21)|Math.round(data[src+9]*2097151);
      packed[dst+10]=data[src+11];
    }
    write(launches,packed,0,count*11,start*44);
  }
  function pack(f){
    const a=frameData,s=f.smith;
    a.set(f.viewProj);a.set(assets.shelfFrame,16);
    a.set([...f.eye,f.simTime,...f.camRight,f.tanHalfFov*f.aspect,...f.camUp,f.tanHalfFov,...f.camFwd,f.level],32);
    a.set([f.w,f.h,f.near,f.far,f.stageLeft,f.stageRight,f.splitX,+f.heatView,
      f.erupt,f.cool,f.flash,+f.heatHaze],48);
    a.set(f.gust,60);a[63]=10*f.cymMode[0]+f.cymMode[1];
    a.set(f.wave,64);a.set(s.ironGlow,68);a.set(s.workpiece,72);a.set(s.detail,76);
    a.set([...s.billet,s.burn,elapsed,...assets.smithOrigin,f.countContact,...assets.anvilOrigin,f.focus],80);
    a.set(s.joints,92);
    a.fill(0,212);
    if(f.lightUpload){a.set(f.lightData.subarray(0,24),212);a.set(f.lightData.subarray(120),236);a.set(f.lightData.subarray(24,120),244);}
    write(uniform,a);
    write(contacts,f.contacts,0,f.countContact*16);
    for(let i=0;i<f.meltCount;i++){
      jetData.set(f.meltSections.subarray(i*4,i*4+4),i*8);
      jetData.set(f.meltShapes.subarray(i*4,i*4+4),i*8+4);
    }
    write(tubes,jetData,0,8*f.meltCount);
    if(f.splashChanged){
      const start=(f.splashHead+assets.maxSpray-f.splashChanged)%assets.maxSpray;
      const count=Math.min(f.splashChanged,assets.maxSpray-start);
      uploadSpray(f.splashData,start,count);
      uploadSpray(f.splashData,0,f.splashChanged-count);
    }
    // The integer part is the launch count. At most 16 ceiling sections
    // fit exactly in the five fractional bits, even at full spray capacity.
    drawData.set([f.simTime,f.splashUsed+f.ceilingCount/32,f.level,f.gust[0]]);
    write(controls,drawData);
  }
  const depthStencilAttachment=t=>({view:t.view,depthLoadOp:"clear",depthClearValue:1,depthStoreOp:"store"});
  const color=view=>({view,loadOp:"clear",clearValue:[.037,.012,.014,1],storeOp:"store"});
  function render(f){
    if(lost)return;
    if(needsReset)simulate({clock:f.simTime,dt:0,level:f.level,wave:f.wave,count:0,erupt:f.erupt,
      cool:f.cool,stage:Math.max(f.stageLeft,f.stageRight)});
    pack(f);
    const g=scene[index],e=pending||d.createCommandEncoder();
    pending=null;
    const stage=Math.max(f.stageLeft,f.stageRight);
    e.clearBuffer(indirect.buffer,4,4);
    e.clearBuffer(bins.buffer);
    e.clearBuffer(emberHeat.buffer);
    const simPass=e.beginComputePass();
    if(elapsed>0 || !stats.drawCalls)dispatch(simPass,g,"constrain",Math.ceil((9+f.countContact)/32));
    if(stage>=5)dispatch(simPass,g,"compact",PARCELS/64);
    dispatch(simPass,g,"bounce",...LIGHT_GRID.map(n=>n/4));
    simPass.end();
    function select(pass,name,bind=g[name]){
      pass.setPipeline(pipelines[name]);pass.setBindGroup(0,bind);
      cost.drawCalls++;cost.draws[name]=(cost.draws[name]||0)+1;
    }
    function draw(pass,name,model,count=1,first=0,indices=model.count){
      if(!count)return;
      select(pass,name);
      pass.setVertexBuffer(0,model.v);
      pass.setIndexBuffer(model.i,model.format);
      pass.drawIndexed(indices,count,0,0,first);
      cost.trianglesExcludingIndirect+=indices/3*count;
    }
    function solids(pass,name){
      draw(pass,name,env,1,0,name==="shadow"?assets.envGeo.shelfIndices:env.count);
      draw(pass,name,anvil,1,1);
      draw(pass,name,smith,1,2);
    }
    const depth=e.beginRenderPass({colorAttachments:[],depthStencilAttachment:depthStencilAttachment(shadow)});
    solids(depth,"shadow");depth.end();
    const pass=e.beginRenderPass({colorAttachments:[color(post.hdr.view)],depthStencilAttachment:depthStencilAttachment(post.depth)});
    solids(pass,"body");draw(pass,"sea",sea);
    if(stage>=6)draw(pass,"jets",tube,f.meltCount);
    if(stage>=5){
      draw(pass,"contacts",strip,f.countContact+2*f.sheetCount);
      select(pass,"particles");pass.drawIndirect(indirect.buffer,0);
    }
    pass.end();
    function quad(name,bind,...views){
      const pass=e.beginRenderPass({colorAttachments:views.map(color)});
      select(pass,name,bind);pass.draw(3);pass.end();
      cost.trianglesExcludingIndirect++;
    }
    quad("fog",post.fog[index],post.mist.view,post.warp.view);
    quad("bloom",post.bloom,post.glare.view);
    quad("display",post.display,context.getCurrentTexture().createView());
    submit(e);
    stats={...cost,backend:"webgpu",width:f.w,height:f.h,simN:N,maxSplashes:assets.maxSpray,
      activeSheets:f.sheetCount,edgeChains:2*f.sheetCount,secondaryCapacity:PARCELS,volumeCells:VOLUME.reduce((a,b)=>a*b),volumeSamples:post.half[0]*post.half[1]*20,
      distantSamplesPerCoveredRay:4,distantSampleUpperBound:post.half[0]*post.half[1]*4,
      simulatedTexels:cost.simulationSteps*N*N,persistentBytes,targetBytes,textureInitBytes,textureInitDraws,geometryBytes,
      simulationFieldWriteBytes:cost.simulationSteps*(water[0].bytes+skin[0].bytes+gas[0].bytes),
      errors,deviceLost:lost};
    elapsed=0;cost=counters();
  }
  return {get lost(){return lost;},simOk:true,resize,simulate,render,reset,stats:()=>({...stats,errors,deviceLost:lost}),
    setVisible:on=>{canvas.style.display=on?"block":"none";},
    badge:i=>["UV","FLOW","CRUST","LIGHT","3D VOLUME","512² SHALLOW WATER","FLIP / PIC"][i]};
}
