// Run the actual lesson bus at the film frame rate, including moving HRTF
// sources. OfflineAudioContext lets us do this independently of render time.
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const dest=process.argv[2];
if (!dest || existsSync(dest)) throw Error("Supply a new output file, e.g. captures/world.f32");
const docs=fileURLToPath(new URL("../../../",import.meta.url));
const origin="http://localhost:55443";
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || undefined,headless:true,
  args:["--enable-gpu",...(process.platform==="darwin" ? ["--use-gl=angle","--use-angle=metal"] : [])]});
const timeout=setTimeout(()=>browser.close(),90000);
try {
  const page=await browser.newPage({serviceWorkers:"block"});
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/*",route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(docs,"."+decodeURIComponent(url.pathname));
    if (url.origin!==origin || !file.startsWith(docs) || !existsSync(file)) return route.abort();
    return route.fulfill({path:file});
  });
  // Read the same contact cache as the film renderer, including bouncing debris.
  await page.setViewportSize({width:480,height:270});
  await page.goto(origin+"/effects/second-sun/capture.html?paused=1&hud=0");
  await page.waitForFunction(()=>window.__slice?.ready);
  const {events,audio}=await page.evaluate(async ()=>{
    const {SpatialAudioEngine}=await import("./src/audio.js");
    const {getApcState}=await import("./src/scene.js");
    const {duration,filmPose}=await import("./src/film.js");
    const {CameraController}=await import("./src/camera.js");
    const sr=48000, fps=60;
    const ctx=new OfflineAudioContext(2,sr*duration,sr);
    const engine=new SpatialAudioEngine(window.__slice.contactMarks);
    const camera=new CameraController(null);
    camera.setMode("film");
    engine.init(ctx,ctx.destination);
    await engine.location.ready;
    if (Object.keys(engine.location.clips).length!==6) throw Error("Missing audio pack");
    engine.resetEvents(filmPose(0).t);
    function drive(i) {
      camera.lens=filmPose(i/fps);
      const t=camera.lens.t;
      camera.update(t,1/fps,16/9);
      engine.update(t,true,1,camera,getApcState(t));
    }
    drive(0);
    const jobs=[];
    for (let i=1;i<fps*duration;i++) {
      jobs.push(ctx.suspend(i/fps).then(()=>{drive(i);return ctx.resume()}));
    }
    const result=await ctx.startRendering();
    await Promise.all(jobs);
    const events=[...engine.firedEvents];
    engine.release();
    const data=new Float32Array(result.length*2);
    for(let ch=0;ch<2;ch++) {
      const samples=result.getChannelData(ch);
      for (let j=0;j<samples.length;j++) data[2*j+ch]=samples[j];
    }
    if (!data.every(Number.isFinite)) throw Error("Nonfinite audio");
    const bytes=new Uint8Array(data.buffer);
    let audio="";
    for(let j=0;j<bytes.length;j+=24576) audio+=btoa(String.fromCharCode(...bytes.subarray(j,j+24576)));
    return {events,audio};
  });
  if (errors.length || !events.includes("shock") || !events.includes("spruce-2-snap") ||
      !events.includes('settle-6') || !events.includes('loose-sheet') ||
      !events.some(id=>id.startsWith("impact-")))
    throw Error(JSON.stringify({errors,events}));
  const pcm=Buffer.from(audio,"base64");
  writeFileSync(dest,pcm,{flag:"wx"});
  console.log(pcm.length/8,"stereo frames at 48 kHz,",events.length,"cues");
} finally {
  clearTimeout(timeout);
  await browser.close();
}
