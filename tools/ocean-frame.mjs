// Profile the actual sequence of passes, including all dispatches within
// a FLIP step. Keep the more intrusive per-kernel timings in ocean-profile.
import {resolve} from "node:path";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser=await chromium.launch({channel:"chrome",headless:true});
try {
  const page=await browser.newPage();
  const root=process.argv[2] || "http://127.0.0.1:8643/";
  const {OCEAN_BASELINE, OCEAN_VIEW="side", OCEAN_WIDTH="896", OCEAN_START="228", OCEAN_FRAMES="80"}=process.env;
  const width=Number(OCEAN_WIDTH),start=Number(OCEAN_START),frames=Number(OCEAN_FRAMES);
  if(![start,width,frames].every(Number.isSafeInteger) || width<64 || start<0 || frames<2) throw Error("Invalid profile range");
  if(OCEAN_BASELINE){
    await page.route(/\/effects\/ocean\/baseline\/[\w-]+\.js$/,route=>{
      const file=new URL(route.request().url()).pathname.split("/").pop();
      return route.fulfill({path:resolve(OCEAN_BASELINE,file),contentType:"text/javascript"});
    });
  }
  const url=new URL("effects/ocean/",root);
  url.searchParams.set("quality",process.env.OCEAN_QUALITY || "60");
  await page.goto(url.href);
  const runs=await page.evaluate(async({baseline,width,start,frames,view,interact})=>{
    const {profiler,timed}=await import("./flip/profile.js");
    const adapter=await navigator.gpu?.requestAdapter({powerPreference:"high-performance"});
    if(!adapter) throw Error("No WebGPU adapter");
    const timestamps=adapter.features.has("timestamp-query");
    const device=await adapter.requestDevice({requiredFeatures:timestamps ? ["timestamp-query"] : []});
    device.pushErrorScope("validation");
    const height=Math.round(width*9/16);
    const target=device.createTexture({size:[width,height],format:"rgba8unorm",usage:GPUTextureUsage.RENDER_ATTACHMENT});
    const meter=timestamps && profiler(device);
    const tests=[];
    for(const folder of baseline ? ["baseline","flip"] : ["flip"]){
      const {createRenderer,oceanViews}=await import("./"+folder+"/render.js");
      const {createOpenWave}=await import("./"+folder+"/solve.js");
      if(!Object.hasOwn(oceanViews,view)) throw Error("Invalid ocean view");
      const wave=createOpenWave(device);
      tests.push({folder,wave,render:createRenderer(device,"rgba8unorm",wave),
        camera:{...oceanViews[view],quality:width/1280,climate:"sunset"},samples:[]});
    }
    // Decorate only the encoder used by this test. Attach timestamps to
    // real pass boundaries on the inner encoder so split() stays inactive.
    function observe(encoder,counters){
      function pass(options,compute){
        const desc=meter ? timed(encoder,options.label,options) : options;
        const p=compute ? encoder.beginComputePass(desc) : encoder.beginRenderPass(desc);
        counters.passes++;
        return new Proxy(p,{get(obj,key){
          if(key==="dispatchWorkgroups")return (x,y=1,z=1)=>{
            counters.dispatches++;
            counters.groups+=x*y*z;
            obj.dispatchWorkgroups(x,y,z);
          };
          if(key==="draw")return (...args)=>{
            counters.draws++;
            counters.vertices+=args[0]*(args[1]??1);
            obj.draw(...args);
          };
          return obj[key].bind(obj);
        }});
      }
      return new Proxy(encoder,{get(obj,key){
        if(key==="beginComputePass")return opts=>pass(opts,true);
        if(key==="beginRenderPass")return opts=>pass(opts,false);
        return obj[key].bind(obj);
      }});
    }
    const tick=i=>start+Math.floor(i*90/60);
    for(let i=0;i<frames+8;i++){
      // Both simulations see the same times. Alternate order on each
      // pair of frames so neither run always gets the two-step frame first.
      if(i%2===0) tests.reverse();
      for(const test of tests){
        const encoder=device.createCommandEncoder();
        const stats={passes:0,draws:0,vertices:0,dispatches:0,groups:0};
        const e=i<8 ? encoder : observe(encoder,stats);
        if(i>=8 && meter)meter.begin(encoder);
        const t=performance.now();
        test.wave.seek(e,tick(i));
        if(interact)test.camera.press=[.59+.097*Math.sin(i*.14),.68,.98,+(i%45===0)];
        test.render(e,target,test.camera);
        const cpu=performance.now()-t;
        if(i<8 || !meter){
          device.queue.submit([encoder.finish()]);
          await device.queue.onSubmittedWorkDone();
        }
        if(i>=8) {
          const times=meter ? await meter.submit(encoder) : {};
          test.samples.push({tick:tick(i),steps:tick(i)-tick(i-1),...stats,cpu,...times});
        }
      }
    }
    const error=await device.popErrorScope();
    device.destroy();
    if(error) throw Error(error.message);
    return tests.map(({folder,samples,wave})=>({folder,width,height,view,particles:wave.count,samples}));
  },{baseline:!!OCEAN_BASELINE,width,start,frames,view:OCEAN_VIEW,interact:process.env.OCEAN_INTERACT==="1"});
  if(process.env.OCEAN_JSON) console.log(JSON.stringify(runs));
  else {
    const rows=[];
    for(const {folder,samples} of runs){
      for(const steps of [1,2,0]){
        const s=samples.filter(v=>!steps || v.steps===steps);
        const sorted=k=>s.map(v=>v[k]).sort((a,b)=>a-b);
        const p=(k,f)=>sorted(k)[Math.ceil(s.length*f)-1];
        const span="GPU span";
        rows.push({folder,view:OCEAN_VIEW,width,steps:steps||"all",n:s.length,
          draws:p("draws",.5),vertices:p("vertices",.5),passes:p("passes",.5),
          dispatches:p("dispatches",.5),groups:p("groups",.5),cpuMs:p("cpu",.5)?.toFixed(2),
          gpuMs:p(span,.5)?.toFixed(2),p90Ms:p(span,.9)?.toFixed(2),
          withinBudget:span in s[0] ? s.filter(v=>v[span]<=1000/60).length+"/"+s.length : "n/a"});
      }
    }
    console.table(rows);
  }
} finally {await browser.close();}
