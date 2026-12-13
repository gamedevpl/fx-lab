// Run against docs/ served on localhost. PLAYWRIGHT_MODULE can point to
// a locally installed Playwright entry point outside this dependency-free app.
import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root=new URL(process.argv[2] || "http://127.0.0.1:8643/");
const breaker=new URL("ocean/breaker/?lang=pl&frame=44",root);
const browser=await chromium.launch({channel:"chrome",headless:true});
try {
  const page=await browser.newPage({viewport:{width:1024,height:576}});
  const failures=[];
  page.on("pageerror",error=>failures.push(error.message));
  page.on("console",message=>{
    if(message.type()==="warning" && message.text().includes("Ocean · WebGL2")) console.warn(message.text());
    if(message.type()==="error") {
      failures.push(message.text());
      console.error(message.text());
    }
  });
  await page.goto(breaker.href);
  await page.locator(".ocean-flight time").waitFor();
  assert.equal(new URL(page.url()).pathname,new URL("ocean/",root).pathname);
  const clock=page.locator("time");
  const frozen=await clock.innerText();
  assert.equal(await page.locator("#water").isVisible(),false);
  assert.match(frozen,/3,20/);
  const speed=page.locator("#speed");
  for(const label of ["1×","0,5×","0,25×","0,125×"]) {
    assert.equal(await speed.innerText(),label);
    await speed.click();
  }
  assert.equal(await speed.innerText(),"1×");
  assert.match(frozen,/0,49/);
  for(const name of ["under","slice","front","side"]) {
    const button=page.locator('[data-view="'+name+'"]');
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"),"true");
    assert.equal(await clock.innerText(),frozen);
  }
  await page.locator("#advance").click();
  await page.waitForFunction(()=>document.querySelector("time").textContent.startsWith("0,50"));
  const result=await page.evaluate(async()=>{
    const {createWave}=await import("../effects/ocean/flip/solve.js");
    const {createVolume}=await import("../effects/ocean/flip/volume.js");
    const {sprayCapacity}=await import("../effects/ocean/flip/spray.js");
    const {tank,stride,durationSteps}=await import("../effects/ocean/flip/seed.js");
    const {nx,ny,nz}=tank;
    const adapter=await navigator.gpu.requestAdapter();
    const device=await adapter.requestDevice();
    device.pushErrorScope("validation");
    const wave=createWave(device);
    const buffer=device.createBuffer({size:wave.particles.size+wave.mist.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    // Sample the same filtered 3D field as the optics. Particle positions
    // alone cannot catch a packing error in the scatter/reconstruction path.
    const volume=createVolume(device,wave);
    const bytes=nx*ny*nz*4;
    const density=device.createBuffer({size:bytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC});
    const readback=device.createBuffer({size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const module=device.createShaderModule({code:`
      @group(0) @binding(0) var field:texture_3d<f32>;
      @group(0) @binding(1) var<storage,read_write> dst:array<f32>;
      @compute @workgroup_size(4,4,4)
      fn sampleField(@builtin(global_invocation_id) p:vec3u) {
        let n=textureDimensions(field,0);
        if(any(p>=n)){return;}
        dst[p.x+n.x*(p.y+n.y*p.z)]=textureLoad(field,vec3i(p),0).x;
      }`});
    const probe=device.createComputePipeline({layout:"auto",compute:{module,entryPoint:"sampleField"}});
    const bindings=device.createBindGroup({layout:probe.getBindGroupLayout(0),entries:[
      {binding:0,resource:volume.density},{binding:1,resource:{buffer:density}},
    ]});
    let tick=0;
    async function read(frame) {
      while(tick<frame){
        const encoder=device.createCommandEncoder();
        for(let i=0;i<6 && tick<frame;i++,tick++) wave.step(encoder);
        device.queue.submit([encoder.finish()]);
      }
      const encoder=device.createCommandEncoder();
      volume.update(encoder);
      const pass=encoder.beginComputePass();
      pass.setPipeline(probe);
      pass.setBindGroup(0,bindings);
      pass.dispatchWorkgroups(Math.ceil(nx/4),Math.ceil(ny/4),Math.ceil(nz/4));
      pass.end();
      encoder.copyBufferToBuffer(density,0,readback,0,bytes);
      encoder.copyBufferToBuffer(wave.particles,0,buffer,0,wave.particles.size);
      encoder.copyBufferToBuffer(wave.mist,0,buffer,wave.particles.size,wave.mist.size);
      device.queue.submit([encoder.finish()]);
      await Promise.all([buffer.mapAsync(GPUMapMode.READ),readback.mapAsync(GPUMapMode.READ)]);
      const field=new Float32Array(readback.getMappedRange());
      let mass=0,roof=0;
      for(let k=0;k<field.length;k++){
        mass+=field[k];
        if(Math.floor(k/nx)%ny>=ny-2)roof+=field[k];
      }
      const volumeRatio=+(mass*4/wave.count).toFixed(3);
      readback.unmap();
      const mapped=buffer.getMappedRange();
      const points=new Float32Array(mapped,0,wave.particles.size/4);
      const tracers=new Float32Array(mapped,wave.particles.size);
      const count=new Uint16Array(nx*ny);
      let foam=0,invalid=0;
      for(let i=0;i<points.length;i+=stride) {
        const x=points[i],y=points[i+1],z=points[i+2];
        if(!(x>=0 && x<nx && y>=0 && y<ny && z>=0 && z<nz))invalid++;
        for(let k=3;k<stride;k++) if(!Number.isFinite(points[i+k]))invalid++;
        if(points[i+3]>.3)foam++;
        if(z<3) count[Math.floor(x)*ny+Math.floor(y)]++;
      }
      let spray=0,air=0,deep=0,surface=0;
      for(let i=0;i<tracers.length;i+=8){
        if(tracers[i+3]<=0) continue;
        for(let j=0;j<8;j++) if(!Number.isFinite(tracers[i+j]))invalid++;
        if(i<sprayCapacity*8){spray++;continue;}
        air++;
        if(tracers[i+1]<-.5)deep++;
        if(Math.abs(tracers[i+1])<.25)surface++;
      }
      buffer.unmap();
      // Search a central slab for water above and below an air gap. Reject
      // stray spray by requiring two adjacent occupied rows above it.
      let overhang=0;
      for(let x=0;x<nx;x++) {
        const occupied=y=>count[x*ny+y]>=4;
        let gap=0;
        for(let y=5;y<ny-1;y++) {
          if(!occupied(y)){gap++;continue;}
          if(gap>=3 && occupied(y+1)){overhang++;break;}
          gap=0;
        }
      }
      return {frame,foam,invalid,overhang,spray,air,deep,surface,volumeRatio,roof};
    }
    const before=await read(0), curl=await read(46), crash=await read(96);
    const wake=await read(165), end=await read(durationSteps);
    wave.reset();
    tick=0;
    const reset=await read(0);
    const error=(await device.popErrorScope())?.message;
    device.destroy();
    return {before,curl,crash,wake,end,reset,error,particles:wave.count};
  });
  console.table([result.before,result.curl,result.crash,result.wake,result.end,result.reset]);
  assert.equal(result.error,undefined);
  assert.equal(result.before.overhang,0);
  assert.ok(result.curl.overhang>=4);
  assert.ok(result.crash.foam>result.before.foam);
  assert.ok(result.curl.spray>0 && result.crash.air>result.curl.air);
  assert.ok(result.wake.deep>result.crash.deep && result.end.deep<result.wake.deep);
  assert.ok(result.end.surface>0 && result.end.foam>result.before.foam);
  assert.ok(result.end.spray<result.crash.spray);
  assert.deepEqual(result.reset,result.before);
  for(const row of [result.before,result.curl,result.crash,result.wake,result.end]) {
    assert.equal(row.invalid,0);
    // The foamy interface is slightly eroded by design.
    assert.ok(row.volumeRatio>.95 && row.volumeRatio<1.005);
    assert.equal(row.roof,0);
  }

  // Legacy frozen links open the lab. Its mode link must lead to the
  // free-running ocean, with a different fourth view and no lab clock.
  await page.locator("#mode").click();
  await page.locator('[data-view="surface"]').waitFor();
  assert.equal(await page.locator("#stepTitle").innerText(),"Otwarty ocean");
  assert.doesNotMatch(await clock.innerText(),/\//);
  await page.locator("#pauseBtn").click();
  const stopped=await clock.innerText();
  await page.locator("#weather").click();
  assert.equal(new URL(page.url()).searchParams.get("weather"),"sunset");
  await page.keyboard.press("w");
  assert.equal(await page.locator("#weather").innerText(),"Burza");
  assert.equal(await page.evaluate(()=>FXLAB.audio.getState().unlocked),true);
  await page.keyboard.press("m");
  assert.equal(await page.locator("#audioBtn").getAttribute("aria-pressed"),"false");
  for(const name of ["swim","film","surface","under","front","side","overhead"]) {
    await page.locator('[data-view="'+name+'"]').click();
    assert.equal(await clock.innerText(),stopped);
  }
  assert.equal(new URL(page.url()).searchParams.get("mode"),"sea");
  assert.equal(await page.locator("#water").isVisible(),false);
  assert.equal(await page.evaluate(()=>FXLAB.backend()),"webgpu");
  assert.equal(await page.locator("#stepsBar [aria-selected=true] b").textContent(),"SOTA");
  await page.locator("#actionBtn").click();
  assert.equal(await page.locator('[data-tool="push"]').getAttribute("aria-pressed"),"true");
  assert.equal(new URL(page.url()).searchParams.get("tool"),"push");
  await page.mouse.click(658,326);
  await page.keyboard.press("f");
  assert.equal(await page.locator('[data-tool="lift"]').getAttribute("aria-pressed"),"true");
  assert.equal(await clock.innerText(),stopped);
  await page.keyboard.press("f");
  assert.equal(await page.locator('[data-tool="orbit"]').getAttribute("aria-pressed"),"true");
  assert.equal(new URL(page.url()).searchParams.has("tool"),false);

  // Opt in to a real-time run. Report presented clock changes, not GPU
  // dispatch counts. Keep timing separate from correctness assertions.
  if(process.env.OCEAN_BENCH==="1") {
    await page.setViewportSize({width:1440,height:810});
    const bench=new URL("ocean/?lang=pl&mode=sea&frame=0",root);
    bench.searchParams.set("view",process.env.OCEAN_VIEW || "side");
    if(process.env.OCEAN_QUALITY) bench.searchParams.set("quality",process.env.OCEAN_QUALITY);
    await page.goto(bench.href);
    await clock.waitFor();
    if(!await page.evaluate(()=>FXLAB.audio.getState().soundEnabled)) await page.locator("#audioBtn").click();
    await page.waitForFunction(()=>FXLAB.audio.getState().unlocked);
    await page.locator("#pauseBtn").click();
    const timing=await page.evaluate(async()=>{
      const output=document.querySelector("time"),canvas=document.querySelector("#wave");
      const records=[];
      const seconds=()=>parseFloat(output.textContent.replace(",","."));
      let last=seconds(),start=performance.now(),frames=0;
      const timeout=start+30000;
      for(let end=2;end<=16;end+=2){
        while(last<end && performance.now()<timeout){
          await new Promise(requestAnimationFrame);
          const t=seconds();
          if(t!==last){frames++;last=t;}
        }
        const now=performance.now();
        records.push({end,frames,seconds:(now-start)/1000,fps:Math.round(1000*frames/(now-start)),width:canvas.width});
        if(now>timeout) break;
        frames=0;
        start=now;
      }
      return records;
    });
    console.table(timing);
    const total=timing.reduce((a,r)=>a+r.frames,0);
    const elapsed=timing.reduce((a,r)=>a+r.seconds,0);
    console.log("Playback",bench.searchParams.get("view"),total+" frames in "+elapsed.toFixed(2)+" s,",
      (total/elapsed).toFixed(2)+" FPS");
    await page.setViewportSize({width:1024,height:576});
  }

  const open=new URL("ocean/?lang=pl&mode=sea&frame=737&view=surface",root);
  if(process.env.OCEAN_QUALITY) open.searchParams.set("quality",process.env.OCEAN_QUALITY);
  await page.goto(open.href);
  await clock.waitFor();
  assert.equal(await clock.innerText(),"8,19 s");
  await page.locator("#advance").click();
  await page.waitForFunction(()=>document.querySelector("time").textContent==="8,20 s");
  await page.reload();
  await clock.waitFor();
  assert.equal(await clock.innerText(),"8,20 s");
  await page.locator("#pauseBtn").click();
  await page.waitForFunction(()=>parseFloat(document.querySelector("time").textContent.replace(",","."))>8.5);
  await page.locator("#pauseBtn").click();

  const buoy=await page.evaluate(async()=>{
    const {createOpenWave}=await import("../effects/ocean/flip/solve.js");
    const device=await (await navigator.gpu.requestAdapter()).requestDevice();
    device.pushErrorScope("validation");
    const wave=createOpenWave(device);
    const {tank,stride}=await import("../effects/ocean/flip/seed.js");
    const {nx,ny,nz,depth,h}=tank;
    const points=device.createBuffer({size:wave.particles.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    // Track the leading edge in a narrow central slab. Require several
    // particles per cell so stray spray cannot masquerade as the lip.
    function front(p) {
      const counts=new Uint16Array(nx*ny);
      for(let i=0;i<p.length;i+=stride) {
        if(p[i+2]<3 || p[i+2]>=nz-3) counts[Math.floor(p[i+1])*nx+Math.floor(p[i])]++;
      }
      const edge=[];
      for(let j=depth;j<ny;j++) {
        for(let i=nx-1;i>=0;i--) {
          if(counts[j*nx+i]>=9){edge[j-depth]=i*h;break;}
        }
      }
      const at=fraction=>edge[Math.round((edge.length-1)*fraction)];
      return {foot:at(.23),lip:at(.81)};
    }
    // A fast central section can be hidden behind a slow shoulder.
    // Track the visible edge in the actual side view across the handoff.
    const {createRenderer,oceanViews}=await import("../effects/ocean/flip/render.js");
    const render=createRenderer(device,"rgba8unorm",wave);
    const width=768, height=432, bytesPerRow=width*4;
    const scene=device.createTexture({size:[width,height],format:"rgba8unorm",
      usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.RENDER_ATTACHMENT});
    const pixels=device.createBuffer({size:bytesPerRow*height,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    function silhouette(rgba) {
      // The blue-green edge against the warm sky, right of the buoy.
      // Ignore isolated drops and average the flank just below the tip.
      const rows=[];
      for(let y=60;y<186 && rows.length<24;y++) {
        let run=0;
        for(let x=width/2;x<710;x++) {
          const i=y*bytesPerRow+4*x;
          run=rgba[i]<204 && rgba[i+1]-rgba[i]>12 ? run+1 : 0;
          if(run===4){ rows.push({x:x-3,y});break; }
        }
      }
      if(rows.length<24) throw Error("No continuous crest in the side view");
      const flank=rows.slice(7);
      return {x:flank.reduce((sum,row)=>sum+row.x,0)/flank.length,y:rows[0].y};
    }
    const views=[],shots=[174,183,192,201,210,219];
    const profiles=[];
    const samples=[187,198,207,216,228];
    const {filmGrid}=await import("../effects/ocean/flip/film.js");
    const dst=device.createBuffer({size:48+wave.film.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const rows=[];
    // Sample the painted shaft only, excluding the float and the lamp.
    function runoff(film) {
      const {width,height,bottom,span,deck}=filmGrid;
      let amount=0,wet=0,count=0;
      for(let i=0;i<film.length;i+=4) {
        const y=bottom+(Math.floor(i/(4*width))+.5)*span/height-deck;
        if(y<.44 || y>1.17) continue;
        amount+=film[i];
        wet+=film[i+1];
        count++;
      }
      return {amount:amount/count,wet:wet/count};
    }
    // Measure real particle exclusion in the tilted body frame, including
    // the part of the fender wrapped to the other side of the volume.
    function contact(p,row) {
      const {x,y,z,tx,tz}=row;
      const len=Math.hypot(tx,1,tz);
      let inside=0,touch=0;
      for(let i=0;i<p.length;i+=stride) {
        const dx=(p[i]-nx/2)*h-x;
        if(Math.abs(dx)>2) continue;
        const dy=(p[i+1]-depth)*h-y;
        const rawZ=p[i+2]*h-z;
        const dz=rawZ-Math.round(rawZ/(nz*h))*nz*h;
        const axial=(dx*tx+dy+dz*tz)/len;
        const radius=Math.sqrt(Math.max(0,dx*dx+dy*dy+dz*dz-axial*axial));
        if(axial>-.12 && axial<.21 && radius<.62) inside++;
        if(axial>.44 && axial<1.17) {
          const gap=radius-(.39-.157*axial);
          if(gap<0) inside++;
          if(gap<h) touch++;
        }
      }
      return {inside,touch};
    }
    const wash=wave.wake.field;
    const foamPitch=wash.width*8;
    const layerBytes=foamPitch*wash.height;
    const tracer=device.createBuffer({size:2*layerBytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const history=device.createBuffer({size:32+nx*nz*8,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const impacts=[250,276,300,318,384,1020,1045];
    // Keep the particle identities of the two disconnected crests. A
    // visual crossfade cannot put their water into the same 50 cm cells.
    const crossing=[1746,1821,1866];
    const origin=new Int8Array(wave.count);
    function collision(p,launch) {
      const cells=new Map();
      let upward=0;
      for(let i=0;i<p.length;i+=stride) {
        const x=(p[i]-nx/2)*h,y=(p[i+1]-depth)*h,z=p[i+2]*h;
        if(launch && y>.22 && Math.abs(x)>2.6 && Math.abs(x)<6.65 && x*p[i+4]<-4) {
          origin[i/stride]=x<0 ? 1 : 2;
        }
        if(Math.abs(x)>2.5 || y<-.4) continue;
        if(y>.52 && p[i+5]>1.35) upward++;
        const key=Math.floor(x*2)+100*Math.floor(z*2)+10000*Math.floor(y*2);
        cells.set(key,(cells.get(key)||0)|origin[i/stride]);
      }
      return {mixed:[...cells.values()].filter(v=>v===3).length,upward};
    }
    const approach=[...samples,...shots].sort((a,b)=>a-b);
    for(const frame of [0,...approach,250,276,300,318,340,384,420,505,612,738,945,1020,1045,1110,...crossing,0]){
      // Accumulate rain during real playback. Loading a paused link at
      // 19.44 s would reset the glass, hiding correlated late rain hits.
      if(frame===crossing[0]){
        for(let t=1650;t<frame;t+=3){
          const rain=device.createCommandEncoder();
          wave.seek(rain,t);
          render(rain,scene,{...oceanViews.film,climate:"auto"});
          device.queue.submit([rain.finish()]);
          if(t%12===0) await device.queue.onSubmittedWorkDone();
        }
      }
      const e=device.createCommandEncoder();
      wave.seek(e,frame);
      e.copyBufferToBuffer(wave.hull,0,dst,0,48);
      e.copyBufferToBuffer(wave.measures,0,history,0,32);
      e.copyTextureToBuffer({texture:wave.current.field},{buffer:history,offset:32,bytesPerRow:nx*8},[nx,nz]);
      e.copyBufferToBuffer(wave.film,0,dst,48,wave.film.size);
      e.copyTextureToBuffer({texture:wash},{buffer:tracer,bytesPerRow:foamPitch},[wash.width,wash.height]);
      e.copyTextureToBuffer({texture:wave.wake.foam},{buffer:tracer,offset:layerBytes,bytesPerRow:foamPitch},[wash.width,wash.height]);
      let meter;
      if(shots.includes(frame)) {
        meter=render(e,scene,{...oceanViews.side,meter:true});
        e.copyTextureToBuffer({texture:scene},{buffer:pixels,bytesPerRow},[width,height]);
      }
      const inspect=samples.includes(frame) || impacts.includes(frame) || crossing.includes(frame);
      if(inspect) e.copyBufferToBuffer(wave.particles,0,points,0,points.size);
      device.queue.submit([e.finish()]);
      if(meter) {
        const sample=await meter();
        if(sample.wet || !Number.isFinite(sample.hit.pan) || sample.energy<0) throw Error("Invalid hydrophone");
        await pixels.mapAsync(GPUMapMode.READ);
        views.push({frame,...silhouette(new Uint8Array(pixels.getMappedRange()))});
        pixels.unmap();
        // Compare identical particle and optical quality settings. Only
        // the coarse ray steps may use the column texture. A shifted lip
        // here is visible as a jump when the playback scale changes.
        const edges=[];
        for(const cacheColumns of [false,true]){
          const draw=device.createCommandEncoder();
          render(draw,scene,{...oceanViews.side,quality:.7,cacheColumns});
          draw.copyTextureToBuffer({texture:scene},{buffer:pixels,bytesPerRow},[width,height]);
          device.queue.submit([draw.finish()]);
          await pixels.mapAsync(GPUMapMode.READ);
          edges.push(silhouette(new Uint8Array(pixels.getMappedRange())));
          pixels.unmap();
        }
        const [direct,cached]=edges;
        if(Math.hypot(direct.x-cached.x,direct.y-cached.y)>3){
          throw Error("Column lookup displaced the crest at "+frame);
        }
      }
      await dst.mapAsync(GPUMapMode.READ);
      const data=dst.getMappedRange();
      const [x,y,z,t,vx,vy,vz,enabled,tx,tz,wx,wz]=new Float32Array(data);
      const row={frame,x,y,z,t,vx,vy,vz,enabled,tx,tz,wx,wz,...runoff(new Float32Array(data,48))};
      await tracer.mapAsync(GPUMapMode.READ);
      const all=tracer.getMappedRange();
      const values=new Float16Array(all,0,layerBytes/2);
      const air=new Float16Array(all,layerBytes);
      let crowns=0,aged=0;
      for(let j=0;j<air.length;j+=4){
        crowns+=air[j];aged+=air[j+1];
        if(!(air[j]>=0 && air[j]<=1 && air[j+1]>=0 && air[j+1]<=1)){
          throw Error("Invalid foam layers");
        }
      }
      let rafts=0,spinning=0;
      for(let j=0;j<values.length;j+=4) {
        if(!(values[j]>=0 && values[j]<=1)) throw Error("Invalid wake coverage");
        if(values[j]>.016) {
          rafts++;
          if(Math.abs(values[j+1])>.025) spinning++;
        }
      }
      await history.mapAsync(GPUMapMode.READ);
      const measured=history.getMappedRange();
      const [extra,near,impact]=new Uint32Array(measured,0,3);
      const currents=new Float16Array(measured,32);
      let residual=0;
      for(let j=0;j<currents.length;j+=4){
        residual+=Math.abs(currents[j])+Math.abs(currents[j+1])+Math.abs(currents[j+2]);
      }
      Object.assign(row,{rafts,spinning,extra,near,impact,residual,crowns,aged});
      history.unmap();
      tracer.unmap();
      if(inspect) {
        await points.mapAsync(GPUMapMode.READ);
        const p=new Float32Array(points.getMappedRange());
        if(samples.includes(frame)) profiles.push(front(p));
        if(impacts.includes(frame)) Object.assign(row,contact(p,row));
        if(crossing.includes(frame)) Object.assign(row,collision(p,frame===crossing[0]));
        points.unmap();
      }
      rows.push(row);
      dst.unmap();
      if(frame===crossing[0]){
        for(const t of [1746,1749,1750]){
          const rain=device.createCommandEncoder();
          wave.seek(rain,t);
          render(rain,scene,{...oceanViews.film,climate:"auto"});
          if(t===1750)rain.copyBufferToBuffer(render.glass,0,pixels,0,render.glass.size);
          device.queue.submit([rain.finish()]);
        }
        await pixels.mapAsync(GPUMapMode.READ);
        const cells=new Float32Array(pixels.getMappedRange(),0,render.glass.size/4);
        const drops=cells.filter((v,i)=>i%4===2 && v>0).length;
        pixels.unmap();
        if(!drops || drops>80) throw Error("Unexpected rain coverage at 19.44 s: "+drops);
      }
    }
    // Glancing upward to the right of the buoy, outside Snell's window.
    // The projected noise used to draw bright, hard-edged islands here.
    for(const tick of [108,111,114]){
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      render(e,scene,{yaw:.61,pitch:-.301,radius:4.45,level:.61,climate:"day",quality:1});
      e.copyTextureToBuffer({texture:scene},{buffer:pixels,bytesPerRow},[width,height]);
      device.queue.submit([e.finish()]);
      await pixels.mapAsync(GPUMapMode.READ);
      const rgba=new Uint8Array(pixels.getMappedRange());
      let edges=0,samples=0,min=255,max=0;
      for(let y=24;y<168;y++) for(let x=416;x<736;x++){
        const i=y*bytesPerRow+4*x+1;
        samples++;
        min=Math.min(min,rgba[i]);
        max=Math.max(max,rgba[i]);
        if(Math.abs(rgba[i]-rgba[i+4*5])>25) edges++;
      }
      pixels.unmap();
      // Keep the broad gradients. Before the fix 10–12% of horizontal
      // five-pixel spans jumped by more than 25 green levels at 768×432.
      if(max-min<20 || edges/samples>.03){
        throw Error("Unexpected underside contrast at "+tick+": range="+(max-min)+", edges="+edges/samples);
      }
    }
    // Follow the same lens through the actual plunge. Check the air
    // field in 3D and both physical attachments on the visible chain.
    const field=wave.air.field;
    const pitch=Math.ceil(field.width*4/256)*256;
    const bytes=pitch*field.height*field.depthOrArrayLayers;
    const motionOffset=bytes+render.cable.size;
    const readback=device.createBuffer({size:motionOffset+render.glassMotion.size,
      usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
    const lane=(array,stride,index)=>array.filter((_,i)=>i%stride===index);
    const flight=[];
    for(const tick of [0,222,247,252,255,258,264,276,312,380,387,393,396,402,419,441]){
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      const read=render(e,scene,{...oceanViews.film,climate:"sunset",meter:true});
      e.copyTextureToBuffer({texture:field},{buffer:readback,bytesPerRow:pitch,rowsPerImage:field.height},
        [field.width,field.height,field.depthOrArrayLayers]);
      e.copyBufferToBuffer(render.cable,0,readback,bytes,render.cable.size);
      e.copyBufferToBuffer(render.glassMotion,0,readback,motionOffset,render.glassMotion.size);
      device.queue.submit([e.finish()]);
      const data=await read();
      await readback.mapAsync(GPUMapMode.READ);
      const buffer=readback.getMappedRange();
      const plume=new Uint8Array(buffer,0,bytes), nodes=new Float32Array(buffer,bytes,render.cable.size/4);
      const motion=new Float32Array(buffer,motionOffset);
      if(!motion.every(Number.isFinite)) throw Error("Invalid lens state at "+tick);
      const surge=mean(lane(motion,8,2)),mist=mean(lane(motion,8,3));
      let cells=0,levels=new Set(),maxLink=0,stale=0;
      for(let j=0;j<plume.length;j+=4) if(j%pitch<field.width*4){
        // Dry cells above the upstream half of the tank must drain.
        if(j%pitch<field.width*1.25 && plume[j+3]===0 && plume[j]>6) stale++;
        if(plume[j]<=24) continue;
        cells++;
        levels.add(Math.floor(j/pitch)%field.height);
      }
      for(let i=8;i<nodes.length;i+=8){
        const d=Math.hypot(...[0,1,2].map(k=>nodes[i+k]-nodes[i+k-8]));
        maxLink=Math.max(maxLink,d);
      }
      if(!nodes.every(Number.isFinite) || maxLink>.32 ||
        data.shackle.some((v,i)=>Math.abs(v-nodes[i])>.001) ||
        [1.05,-9.6,.48].some((v,i)=>Math.abs(v-nodes[nodes.length-8+i])>.001)){
        throw Error("Chain lost an attachment at "+tick+" (max link "+maxLink+")");
      }
      flight.push({tick,cells,stale,levels:levels.size,maxLink,wet:data.wet,film:data.film,surge,mist});
      readback.unmap();
    }
    const immersion=flight.findIndex(s=>s.wet);
    if(!(immersion>0 && flight.slice(immersion+1).some(s=>!s.wet && s.film>0))) throw Error("Cinema missed emergence");
    if(flight[0].cells || !flight.some(s=>s.cells>300 && s.levels>6)) throw Error("Missing volume of entrained air");
    if(flight[0].surge || flight[0].mist || !flight.some(s=>s.wet && s.surge>.2 && s.mist>.02)){
      throw Error("The lens missed the aerated plume or started with a phantom splash");
    }
    // Sample a 4 m square in the foreground at the end of the film,
    // beyond the lifetime of the local breaker and its wake.
    const {createSeaFields}=await import("../effects/ocean/flip/sea.js");
    // Compare both 128² spectra, including signed parcel displacement.
    // Rewind also has to clear travel and the previous foam lifetime.
    const {gpuSpectrum}=await import("../effects/ocean/flip/fft.js");
    const {seaElapsed}=await import("../effects/ocean/flip/sea.js");
    const {SIZE}=await import("../effects/ocean/spectrum.js");
    const map=device.createTexture({size:[SIZE,SIZE,4],format:"rg16float",
      usage:GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST});
    const fft=gpuSpectrum(device,map);
    const copy=device.createBuffer({size:SIZE*SIZE*16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    const reference=createSeaFields();
    let last=-1,errors=[0,0,0,0];
    for(const time of [0,1/90,3/90,7.7,7.72,7.74,127.99,128,1000000,1000000+1/90,0]) {
      const e=device.createCommandEncoder();
      fft(e,time,seaElapsed(last,time));
      e.copyTextureToBuffer({texture:map},{buffer:copy,bytesPerRow:SIZE*4,rowsPerImage:SIZE},[SIZE,SIZE,4]);
      device.queue.submit([e.finish()]);
      reference.update(time);
      const cpu=[reference.upload(),reference.uploadTravel()];
      await copy.mapAsync(GPUMapMode.READ);
      const data=new Float16Array(copy.getMappedRange());
      for(let i=0;i<data.length;i++){
        const d=Math.floor(i/(4*SIZE*SIZE)),j=i%(4*SIZE*SIZE);
        const channel=2*d+(i&1);
        errors[channel]=Math.max(errors[channel],Math.abs(data[i]-cpu[d][j]));
        if(d && !seaElapsed(last,time) && data[i]!==0) throw Error("Parcel travel survived a seek");
      }
      copy.unmap();
      last=time;
    }
    copy.destroy();
    map.destroy();
    if(!errors.every((v,i)=>v<[.004,.006,.0005,.0005][i])) throw Error("FFT field mismatch "+errors);
    // Measure the actual camera buffer after the waterline compute pass.
    const surface=oceanViews.surface;
    for(const tick of [0,90,168]){
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      const read=render(e,scene,{...surface,meter:true});
      device.queue.submit([e.finish()]);
      const {eye,time}=await read();
      reference.update(time);
      const radius=(surface.radius-.14)*Math.cos(surface.pitch);
      const ride=reference.level(.19+radius*Math.sin(surface.yaw),-radius*Math.cos(surface.yaw));
      const height=surface.level+surface.radius*Math.sin(surface.pitch)+ride+.035*Math.sin(time*2.71);
      if(!(Math.abs(eye-height)<.003)) throw Error("Waterline camera lost spectral contact at "+tick);
    }
    const ocean=createSeaFields();
    const side=128;
    const plane=side*side*8;
    const caps=device.createBuffer({size:plane*2,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    async function openFoam(tick) {
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      render(e,scene,{...oceanViews.film,climate:"sunset"});
      const texture=render.whitecaps;
      const origin=[texture.width/2,texture.height/2-2*side];
      e.copyTextureToBuffer({texture,origin},{buffer:caps,bytesPerRow:side*8},[side,side]);
      e.copyTextureToBuffer({texture:render.spill,origin},{buffer:caps,offset:plane,bytesPerRow:side*8},[side,side]);
      device.queue.submit([e.finish()]);
      await caps.mapAsync(GPUMapMode.READ);
      const data=new Float16Array(caps.getMappedRange()).slice();
      caps.unmap();
      return data;
    }
    const first=await openFoam(660);
    const stages={};
    let end;
    for(let tick=663;tick<=750;tick+=3) {
      end=await openFoam(tick);
      if(!end.every(Number.isFinite)) throw Error("Nonfinite spilling sheet");
      if(![696,720,750].includes(tick)) continue;
      ocean.update(tick/90);
      let rising=0,falling=0,overhang=0,hit=0,trail=0,centre=0;
      for(let i=0;i<plane/2;i+=4) {
        const k=i+plane/2;
        const x=(i/4%side+.5)/32,z=(Math.floor(i/4/side)+.5)/32-8;
        const r=end[k+2];
        if(r>.012 && end[k+3]>.22) rising++;
        if(r>.012 && end[k+3]<-.22) falling++;
        // The underside must clear both the undisturbed FFT surface
        // and the raised foot, with room for wind and half-float error.
        if(r>.019 && end[k+1]-r>ocean.level(x,z)+end[k]+.016) overhang++;
        if(r>.012 && Math.abs(end[k+3])>.22) centre+=x;
        if(end[i+1]>.22) hit++;
        if(end[i]>.09 && Math.hypot(end[i+2],end[i+3])>.01) trail++;
      }
      stages[tick]={rising,falling,overhang,hit,trail,x:centre/Math.max(1,rising+falling)};
    }
    const rise=stages[696],breakage=stages[720],drain=stages[750];
    if(rise.rising<80 || rise.hit || rise.trail ||
      breakage.x-rise.x<.6 || breakage.overhang<8 || breakage.falling<30 || breakage.hit<50 ||
      drain.rising || drain.hit>10 || drain.trail<120) {
      throw Error("Expected lift, overturn, impact and drifting residue: "+JSON.stringify(stages));
    }
    const paused=await openFoam(750),rewound=await openFoam(660);
    if(!end.every((x,i)=>x===paused[i]) || !first.every((x,i)=>x===rewound[i])){
      throw Error("Open foam changed on pause or retained future history on rewind");
    }
    caps.destroy();
    // Move the glass through the actual water while leaving the orbit
    // target fixed. A preset cut would deliberately clear lens history.
    async function listen(tick,pitch,yaw=oceanViews.side.yaw) {
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      const sample=render(e,scene,{...oceanViews.side,pitch,yaw,climate:"storm",meter:true});
      device.queue.submit([e.finish()]);
      return sample();
    }
    const below=await listen(1,-.54);
    const above=await listen(2,.2);
    const later=await listen(10,.2);
    if(!below.wet || above.wet || above.film!==1 || !(later.film<1 && later.film>0)){
      throw Error("Lens did not retain and drain water");
    }
    // A uniform fade would pass the centre probe above. On a vertical
    // window the top clears while the sheet still covers the bottom.
    const glass=device.createBuffer({size:render.glass.size+render.glassMotion.size,
      usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
    async function readGlass() {
      const e=device.createCommandEncoder();
      e.copyBufferToBuffer(render.glass,0,glass,0,render.glass.size);
      e.copyBufferToBuffer(render.glassMotion,0,glass,render.glass.size,render.glassMotion.size);
      device.queue.submit([e.finish()]);
      await glass.mapAsync(GPUMapMode.READ);
      const all=new Float32Array(glass.getMappedRange()).slice();
      glass.unmap();
      if(!all.every(Number.isFinite)) throw Error("Nonfinite water film");
      const cells=all.subarray(0,render.glass.size/4),motion=all.subarray(cells.length);
      return {all,layer:lane(cells,4,3),drops:lane(cells,4,2).filter(Boolean).length,
        flowX:mean(lane(motion,8,0)),surge:mean(lane(motion,8,2)),mist:mean(lane(motion,8,3))};
    }
    for(let i=14;i<=42;i+=4) await listen(i,.2);
    const drainage=await readGlass();
    const runoffGlass=drainage.layer;
    const band=runoffGlass.length/4;
    const upper=mean(runoffGlass.slice(0,band)),lower=mean(runoffGlass.slice(-band));
    if(!(lower>upper+.32 && upper<.3)) throw Error("Lens failed to drain from the top: "+upper+", "+lower);
    if(!drainage.drops || drainage.surge>.01 || drainage.mist>.01) throw Error("Clean breach failed to clear into beads");
    await listen(42,.2);
    const heldGlass=await readGlass();
    if(heldGlass.all.some((v,i)=>Math.abs(v-drainage.all[i])>.0001)) throw Error("Film changed on pause");
    for(let i=48;i<=162;i+=6) await listen(i,.2);
    if(mean((await readGlass()).layer)>.04) throw Error("Lens sheet stayed on the glass");
    // Repeat a clean emergence. Opposite accelerations must deflect the
    // same water to opposite sides of the glass.
    async function turn(delta) {
      await listen(1,-.54);
      const cut=await readGlass();
      if(cut.surge || cut.drops || cut.mist) throw Error("Lens history survived rewind");
      await listen(2,.2);
      await listen(5,.2);
      await listen(8,.2,oceanViews.side.yaw+delta);
      return (await readGlass()).flowX;
    }
    if(await turn(.025)-await turn(-.025)<.12) throw Error("Wet lens ignored camera inertia");
    glass.destroy();
    async function swim(tick,quality) {
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      const read=render(e,scene,{...oceanViews.swim,quality,meter:true});
      device.queue.submit([e.finish()]);
      return read();
    }
    const ride=[];
    for(let i=170;i<455;i+=6) ride.push(await swim(i,.7));
    const submerged=ride.findIndex(sample=>sample.wet);
    const span=ride.map(sample=>sample.eye);
    if(submerged<0 || !ride.slice(submerged+1).some(sample=>!sample.wet && sample.film>0)){
      throw Error("No swimmer immersion and recovery");
    }
    if(!(Math.max(...span)-Math.min(...span)>.32 && ride.some(s=>Math.abs(s.roll)>.009))){
      throw Error("Swimmer did not heave and roll");
    }
    const held=await swim(452,1);
    if(held.eye!==ride.at(-1).eye || held.roll!==ride.at(-1).roll) throw Error("Camera moved on pause");
    // Test a visible water hit, signed displacement, volume balance,
    // outgoing waves, and clean release before the next breaker is active.
    async function disturb(tick,press,camera=oceanViews.overhead) {
      const e=device.createCommandEncoder();
      wave.seek(e,tick);
      const read=render(e,scene,{...camera,press,meter:true});
      e.copyTextureToBuffer({texture:wave.current.field},{buffer:history,bytesPerRow:nx*8},[nx,nz]);
      device.queue.submit([e.finish()]);
      const data=await read();
      await history.mapAsync(GPUMapMode.READ);
      const field=new Float16Array(history.getMappedRange(),0,nx*nz*4);
      if(!field.every(Number.isFinite))throw Error("Nonfinite surface after pointer input");
      const levels=field.filter((_,i)=>i%4===0);
      history.unmap();
      return {data,levels};
    }
    const miss=await disturb(0,[.45,.05,1,1],oceanViews.side);
    if(miss.levels.some(Boolean) || miss.data.touch)throw Error("Sky received pressure");
    const push=await disturb(1,[.61,.56,1,1]);
    const low=Math.min(...push.levels);
    const centre=push.levels.indexOf(low);
    const volumeChange=push.levels.reduce((sum,y)=>sum+y,0)*h*h;
    if(!(low<-.33 && Math.max(...push.levels)>.034 && Math.abs(volumeChange)<.003 &&
        push.data.touch?.pan>0))throw Error("Missing balanced pressure impulse or stereo position");
    const strength=await disturb(2,[.61,.56,1,0]);
    if(strength.data.touch)throw Error("Stationary press retriggered the splash");
    const after=await disturb(64);
    let amplitude=0;
    for(let i=0;i<after.levels.length;i++) {
      const x=i%nx-centre%nx;
      const z=Math.abs(Math.floor(i/nx)-Math.floor(centre/nx));
      const r=h*Math.hypot(x,Math.min(z,nz-z));
      if(r>1.45 && r<2.5)amplitude=Math.max(amplitude,Math.abs(after.levels[i]));
    }
    if(!(amplitude>.032 && after.levels[centre]>-.13))throw Error("Pressure did not travel outwards");
    const clean=await disturb(0);
    if(clean.levels.some(Boolean))throw Error("Pressure survived rewind");
    const lift=await disturb(1,[.61,.56,-1,1]);
    if(Math.abs(lift.levels[centre]+low)>.004)throw Error("Lift did not reverse the displacement");
    for(let i=2;i<=38;i+=2)await disturb(i,[.61,.56,-1,0]);
    const peak=await disturb(39);
    if(peak.levels[centre]<.18)throw Error("Held pressure lost its contact");
    const pressure={low,amplitude,volumeChange,lift:lift.levels[centre],held:peak.levels[centre]};
    const {createSound}=await import("../effects/ocean/flip/sound.js");
    const ctx=new OfflineAudioContext(2,48000,24000);
    const audio=createSound(ctx);
    audio.update({...above,touch:push.data.touch},0);
    audio.update(below,1);
    const sound=await ctx.startRendering();
    const left=sound.getChannelData(0),right=sound.getChannelData(1);
    let dry=0,wet=0,stereo=0;
    for(let i=12000;i<24000;i++) {
      dry+=Math.abs(left[i]-left[i-1]);
      wet+=Math.abs(left[i+24000]-left[i+23999]);
      stereo+=Math.abs(right[i]-left[i]);
    }
    if(!(dry>wet*2 && wet>0 && stereo>0)) throw Error("Missing stereo or immersion filter");
    const error=(await device.popErrorScope())?.message;
    device.destroy();
    return {rows,profiles,views,flight,error,count:wave.count,pressure};
  });
  assert.equal(buoy.error,undefined);
  assert.equal(buoy.count,process.env.OCEAN_QUALITY==="full" ? 559285 : 236000);
  console.table(buoy.views);
  console.table(buoy.flight);
  console.log("Pressure in metres, volume in cubic metres",buoy.pressure);
  // Over consecutive 100 ms spans the visible front should advance
  // even when the top of the crest reaches its maximum height.
  const projected=buoy.views;
  for(let i=1;i<projected.length;i++) {
    assert.ok(projected[i-1].x-projected[i].x>8,"Stalled front at step "+projected[i].frame);
  }
  assert.ok(projected[0].y-projected[3].y>10,"Crest reached its peak too early");
  // Start with a slope and cross vertical in motion. The upper front
  // must advance throughout the handoff, even before a cavity forms.
  const fronts=buoy.profiles;
  assert.ok(fronts[0].foot-fronts[0].lip>.85);
  for(let i=1;i<fronts.length;i++) assert.ok(fronts[i].lip>fronts[i-1].lip+.28);
  assert.ok(fronts.at(-1).lip-fronts.at(-1).foot>.85);
  const at=tick=>buoy.rows.find(row=>row.frame===tick);
  console.table(buoy.rows.filter(row=>row.mixed!==undefined).map(({frame,mixed,upward})=>({frame,mixed,upward})));
  assert.equal(at(1746).mixed,0);
  assert.ok(at(1821).mixed>8 && at(1821).upward>150,"No upward jet where the fronts meet");
  assert.ok(at(1866).mixed>28,"Opposing fronts did not exchange water");
  const {stale}=buoy.flight.at(-1);
  assert.ok(stale<40,"Persistent dry air trail behind the impact in "+stale+" cells");
  for(const row of buoy.rows) {
    assert.ok(Object.values(row).every(Number.isFinite));
    assert.equal(row.enabled,1);
    assert.ok(Math.abs(row.x-1.05)<2 && Math.abs(row.z-.48)<1.5 && Math.abs(row.y)<2);
  }
  assert.ok(at(318).y>.25 && at(318).tx>.16);
  assert.ok(at(384).x>at(207).x+.6 && at(505).x<at(384).x);
  assert.ok(at(1045).y>.18 && at(1045).tx>.14);
  for(const row of buoy.rows.filter(r=>r.inside!==undefined)) {
    assert.equal(row.inside,0,"Water inside buoy at step "+row.frame);
  }
  console.table([276,318,384,1020].map(frame=>{const {amount,touch,wet,y,tx}=at(frame);return {frame,amount,touch,wet,y,tx};}));
  assert.equal(at(228).amount,0);
  for(const frame of [276,1020]) {
    assert.ok(at(frame).touch>30 && at(frame).amount>.35,"Wave missed the shaft at "+frame);
  }
  assert.ok(at(318).amount<at(276).amount && at(318).wet>at(318).amount);
  assert.ok(at(384).amount<.15 && at(384).wet>.15,"Film should drain before paint dries");
  assert.equal(at(738).wet,0);
  assert.ok(at(384).spinning>50,"Missing turbulent wake");
  assert.ok(at(505).rafts>100 && at(612).rafts>0,"Foam vanished with the impact");
  assert.ok(at(276).crowns>0 && at(384).aged>0);
  assert.ok(at(384).aged/at(384).crowns>at(250).aged/at(250).crowns);
  assert.equal(at(738).crowns+at(738).aged,0);
  assert.equal(at(738).rafts,0);
  assert.ok(at(219).extra>at(219).near && at(219).near>0);
  assert.ok(at(276).near>100 && at(276).impact>at(219).impact);
  assert.ok(at(738).residual>0 && at(945).residual>0,"Previous breaker left no current");
  assert.equal(at(738).extra,0);
  assert.equal(at(0).residual,0);
  assert.ok(at(1110).rafts>100,"Missing wake after the second break");
  assert.deepEqual(buoy.rows.at(-1),at(0));

  await page.addInitScript(()=>Object.defineProperty(navigator,"gpu",{value:undefined}));
  await page.goto(breaker.href);
  await page.locator(".ocean-camera").waitFor();
  assert.equal(await page.evaluate(()=>FXLAB.backend()),"webgl2");
  assert.equal(await page.locator('[data-renderer="webgpu"]').isDisabled(),true);
  assert.equal(await page.locator("#stepsBar [aria-selected=true] b").textContent(),"SOTA");
  assert.deepEqual(failures,[]);
  console.log("Ocean WebGPU passed. Particle counts",result.particles,"(section),",buoy.count,"(open ocean).");
} finally {
  await browser.close();
}
