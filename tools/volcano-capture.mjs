import {diagnosticCameras,recordMotion} from "./volcano-motion.mjs";
// Run with Node 22+ and a local Chrome. All recorded frames go into the supplied directory.
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const output = process.argv[2];
if (!output)
  throw new Error("Usage: node tools/volcano-capture.mjs OUTPUT [--loop]");
const longRun = process.argv.includes("--loop");
const motion=process.argv.includes("--motion");
const webgpu=process.argv.includes("--webgpu");
if(webgpu && motion)throw Error("Use --webgpu --loop for the native WebGPU take");
const checksOnly = process.argv.includes("--checks-only");
const sound = process.argv.includes("--sound");
const revision = process.env.VOLCANO_REV;
const chrome =
  process.env.CHROME_BIN ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const root = fileURLToPath(new URL("../docs/", import.meta.url));
const server = createServer(async (req, res) => {
  try {
    let path = resolve(
      root,
      "." + decodeURIComponent(new URL(req.url, "http://localhost").pathname),
    );
    if (!path.startsWith(root.replace(/\/$/, "") + sep))
      throw new Error("outside root");
    if (req.url.split("?")[0].endsWith("/")) path = join(path, "index.html");
    const mime = {
      ".js": "text/javascript",
      ".css": "text/css",
      ".html": "text/html",
      ".json": "application/json",
    };
    res.setHeader(
      "Content-Type",
      mime[extname(path)] || "application/octet-stream",
    );
    const rel = path.slice(root.length);
    const bytes = revision
      ? execFileSync("git", ["show", revision + ":docs/" + rel], {
          cwd: root,
          stdio: ["ignore", "pipe", "ignore"],
          maxBuffer: 12_000_000,
        })
      : await readFile(path);
    res.end(motion && rel==="effects/volcano/index.js"?diagnosticCameras(bytes.toString()):bytes);
  } catch {
    res.writeHead(404).end();
  }
});
await mkdir(output, { recursive: true });
const profile = await mkdtemp(join(output, ".headless-chrome-"));
let browser;
let exiting;
const pending = new Map();
async function cleanup() {
  if (browser && browser.exitCode === null && browser.signalCode === null) {
    browser.kill("SIGTERM");
    await exiting;
  }
  server.closeAllConnections();
  server.close();
  await rm(profile, {
    recursive: true,
    force: true,
    maxRetries: 4,
    retryDelay: 200,
  });
}
process.once("SIGINT", () => {
  void cleanup().finally(() => process.exit(130));
});
process.once("SIGTERM", () => {
  void cleanup().finally(() => process.exit(143));
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  browser = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-pipe",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--mute-audio",
      "--renderer-process-limit=1",
      "--window-size=640,360",
      "--user-data-dir=" + profile,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  exiting = once(browser, "exit");
  exiting.then(() => {
    for (const p of pending.values()) p.reject(new Error("Chrome closed"));
  });
  let input = "",
    seq = 0,
    session;
  const errors = [];
  browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
    input += chunk;
    let end;
    while ((end = input.indexOf("\0")) >= 0) {
      const msg = JSON.parse(input.slice(0, end));
      input = input.slice(end + 1);
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        errors.push(
          msg.params.exceptionDetails.exception?.description ||
            msg.params.exceptionDetails.text,
        );
      }
    }
  });
  function call(method, params = {}, sessionId = session) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Timeout: " + method));
      }, 90000);
      pending.set(id, { resolve, reject, timer });
      browser.stdio[3].write(
        JSON.stringify({ id, method, params, sessionId }) + "\0",
      );
    });
  }
  async function evaluate(expression,userGesture=false) {
    const ans = await call("Runtime.evaluate", {
      expression,
      userGesture,
      returnByValue: true,
      awaitPromise: true,
    });
    if (ans.exceptionDetails)
      throw new Error(
        ans.exceptionDetails.exception?.description ||
          ans.exceptionDetails.text,
      );
    return ans.result.value;
  }
  const { targetInfos } = await call("Target.getTargets");
  const target = targetInfos.find((t) => t.type === "page");
  ({ sessionId: session } = await call("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  }));
  await call("Runtime.enable");
  await call("Page.enable");
  await call("Emulation.setDeviceMetricsOverride", {
    width: webgpu && longRun ? 1280 : motion?960:640,
    height: webgpu && longRun ? 720 : motion?540:360,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call("Page.addScriptToEvaluateOnNewDocument", {
    source: "(" + instrument.toString() + ")()",
  });
  if(webgpu){
    const {watchGPU}=await import("./volcano-webgpu.mjs");
    await call("Page.addScriptToEvaluateOnNewDocument",{source:"("+watchGPU.toString()+")()"});
  }
  async function loadTake(take, renderer = webgpu ? "webgpu" : "webgl2") {
    await call("Page.navigate", {
      url:
        "http://127.0.0.1:" +
        server.address().port +
        "/volcano/?director=1&hud=0&mute=1&split=0&step=8&" + (renderer ? "renderer="+renderer+"&" : "") + "capture=" +
        take,
    });
    const deadline = Date.now() + 60000;
    for (;;) {
      if (
        await evaluate(
          "window.captureTake==='" +
            take +
            "' && !!window.FXLAB?.__director",
        )
      )
        break;
      if (Date.now() >= deadline) {
        throw new Error("Director unavailable for " + take + ": " + errors.join("\n"));
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    await evaluate("window.d=FXLAB.__director; d.waitReady()");
    await evaluate(
      "d.setStep(7); d.setSplit(false); d.setHud(false); window.v=FXLAB.volcano; v.setDirectorCut(false)",
    );
  }
  if(motion)await recordMotion(output,loadTake,evaluate);
  const shots = [
    ["wide", 0.1, 0.12, 27, 5.3],
    ["crest", -0.75, 0.13, 16, 5.8],
    ["anvil", 0.26, 0.41, 2.45, 7.12],
    ["orbit", 1.08, 0.27, 5.2, 6.8],
  ];
  const stats = {};
  if(webgpu){
    const {verifyWebGPU,verifyRendererSelection}=await import("./volcano-webgpu.mjs");
    if(checksOnly && !revision) await verifyRendererSelection({call,loadTake,evaluate});
    stats.webgpu=await verifyWebGPU({loadTake,evaluate,output,record:longRun});
  }
  for (const [name, yaw, pitch, dist, lookY] of webgpu || checksOnly || motion ? [] : shots) {
    // Older builds retain the simulation clock on reset. Each angle starts with a fresh document.
    await loadTake(name);
    await evaluate(
      "d.resetEffect(); seedCapture(); v.setDirectorCut(false); d.setCamera(" +
        JSON.stringify({ yaw, pitch, dist, lookY }) +
        "); v.hammerBlow(1)",
    );
    const frames = [];
    for (let i = 0; i < 25; i++) {
      const result =
        await evaluate(`(async()=>{ window.auditFrame=${i === 8 || i === 18}; if(auditFrame)resetCoverage();
        ${name === "orbit" ? "d.setCamera({yaw:" + String(yaw + i * 0.018) + "});" : ""}
        for(let k=0;k<6;k++){if(k===5)resetCounts();await d.step(1/60,k===5)}
        const gl=document.querySelector('#c').getContext('webgl2');
        return {image:gl.canvas.toDataURL('image/jpeg',0.88).split(',')[1],counts:{...counts},coverage:auditFrame?coverage(gl):undefined,state:v.getContactStats?.(),engine:v.getPerfStats(),error:gl.getError()} })()`);
      if (result.error) throw new Error("WebGL error " + result.error);
      if (i === 0 && !revision) {
        const invalid = await evaluate("(" + finiteTargets.toString() + ")()");
        if (invalid.length)
          throw new Error(
            "Non-finite render targets: " + JSON.stringify(invalid),
          );
      }
      await writeFile(
        join(output, name + "-" + String(i).padStart(2, "0") + ".jpg"),
        Buffer.from(result.image, "base64"),
      );
      frames.push({
        frame: i,
        counts: result.counts,
        coverage: result.coverage,
        state: result.state,
        engine: result.engine,
      });
    }
    stats[name] = frames;
    console.log("Recorded " + name);
  }
  if (longRun && !webgpu) {
    await evaluate(
      "d.resetEffect(); seedCapture(); v.setDirectorCut(false); d.setCamera({yaw:.1,pitch:.16,dist:27,lookY:5.7})",
    );
    const loop = [];
    const sequence = join(output, "sequence");
    await mkdir(sequence, { recursive: true });
    await evaluate("window.auditFrame=false");
    const captureRate = 24;
    for (let i = 0; i < 48 * captureRate; i++) {
      const ticks =
        Math.floor(((i + 1) * 60) / captureRate) -
        Math.floor((i * 60) / captureRate);
      const result = await evaluate(`(async()=>{
        for(let k=0;k<${ticks};k++){
          if(k===${ticks - 1}){resetCounts();const camera=v.getForgeCamera?.();if(camera)d.setCamera(camera);}
          await d.step(1/60,k===${ticks - 1});
        }
        const gl=document.querySelector('#c').getContext('webgl2');
        return {image:gl.canvas.toDataURL('image/jpeg',.91).split(',')[1],t:v.getForgeTime(),counts:{...counts},state:v.getContactStats?.(),smith:v.getSmithState?.(),error:gl.getError()}
      })()`);
      if (result.error) throw new Error("Loop GL error " + result.error);
      const { image, ...sample } = result;
      await writeFile(
        join(sequence, String(i).padStart(4, "0") + ".jpg"),
        Buffer.from(image, "base64"),
      );
      loop.push(sample);
      if ((i + 1) % (4 * captureRate) === 0) {
        const invalid = await evaluate("(" + finiteTargets.toString() + ")()");
        if (invalid.length)
          throw new Error(
            "Non-finite loop targets: " + JSON.stringify(invalid),
          );
      }
      if ((i + 1) % (12 * captureRate) === 0)
        console.log("Forge seconds " + (i + 1) / captureRate);
    }
    stats.loop = loop;
  }
  if (!webgpu && (longRun || checksOnly)) {
    if (checksOnly) await loadTake("actions");
    for (let i = 0; i < 8; i++) {
      const e = await evaluate(
        `(async()=>{d.setStep(${i});d.setSplit(true,.42);await d.step(1/60);return document.querySelector('#c').getContext('webgl2').getError()})()`,
      );
      if (e) throw new Error("Stage " + i + " GL error " + e);
    }
    const actions = await evaluate(`(async()=>{
      d.setStep(7); d.setSplit(false); d.resetEffect(); seedCapture(); v.setDirectorCut(false);
      resetCounts(); d.triggerAction();
      for(let i=0;i<49;i++)await d.step(1/60,false);
      const beforeBank=v.getContactStats();
      for(let i=49;i<137;i++)await d.step(1/60,i===136);
      const strikeUploads={textureBytes:counts.textureBytes,bufferBytes:counts.bufferBytes};
      const manual=v.getContactStats();
      v.setHeatView(true);await d.step(1/60);const heat=v.getPerfStats();
      v.setHeatView(false);v.setForgeTime(42);const first=v.getContactStats();v.setForgeTime(42);
      return {manual,beforeBank,heat,strikeUploads,seekStable:JSON.stringify(first)===JSON.stringify(v.getContactStats()),
        error:document.querySelector('#c').getContext('webgl2').getError()};
    })()`);
    if (
      actions.beforeBank.released || !actions.manual.released ||
      actions.heat.volumeSteps ||
      actions.strikeUploads.textureBytes ||
      !actions.seekStable ||
      actions.error
    )
      throw new Error("Forge actions: " + JSON.stringify(actions));
    stats.actions = actions;
    if(!revision){
      stats.gust=await evaluate("("+measureImpactGust.toString()+")()");
      const {windup,early,optics,dust,wake,end,seek}=stats.gust;
      if(windup.pixels || end.pixels || early.pixels<40 || wake.pixels<40 || seek.pixels<40 ||
         optics.pixels<8 || dust.pixels<40 || Math.abs(seek.age-.31)>.002 || early.age>=wake.age)
        throw Error("Hammer gust timing: "+JSON.stringify(stats.gust));
      if(actions.heat.basaltTextureBaseBytes!==2*1024*1024*4)throw Error("Basalt maps missing at startup");
      stats.ash=await evaluate("("+measureGroundDust.toString()+")()");
      if(stats.ash.before || stats.ash.end || stats.ash.shoulder<100 || stats.ash.wake<40)
        throw Error("Basalt dust interval: "+JSON.stringify(stats.ash));
      stats.shelf=await evaluate("("+measureShelfShadows.toString()+")()");
      if(stats.shelf.cocked<100 || stats.shelf.contact<100 || stats.shelf.changed<50 ||
         stats.shelf.poseDraws!==3 || stats.shelf.repeatDraws!==0)throw Error("Forge silhouette shadows: "+JSON.stringify(stats.shelf));
      stats.visibility=await evaluate("("+shadowProbe.toString()+")()");
      const v=stats.visibility;
      if(v.rock>3 || v.table>3 || v.armDown>3 || v.clear<245 || v.armRaised<245)
        throw new Error("Forge shadow transmission: "+JSON.stringify(v));
    }
    const haze=await evaluate(`(async()=>{
      d.resetEffect();d.setCamera({yaw:.25,pitch:.16,dist:17,lookY:6.1});v.hammerBlow(1);
      for(let i=0;i<56;i++)await d.step(1/60,false);
      const gl=document.querySelector('#c').getContext('webgl2');
      async function sample(enabled){
        v.setHeatHaze(enabled);await d.step(0);
        const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        return pixels;
      }
      const cold=await sample(false),hot=await sample(true),repeat=await sample(true);
      let changed=0,unstable=0;
      for(let i=0;i<hot.length;i+=4){
        if(Math.max(...[0,1,2].map(k=>Math.abs(hot[i+k]-cold[i+k])))>=3)changed++;
        if(hot[i]!==repeat[i])unstable++;
      }
      return {changed,unstable};
    })()`);
    if(!haze.changed || haze.unstable)throw new Error("Haze at fixed time: "+JSON.stringify(haze));
    stats.haze=haze;
    if(process.argv.includes("--haze-pair")){
      const dir=join(output,"haze-frames");
      await mkdir(dir,{recursive:true});
      await evaluate(`d.resetEffect();d.setCamera({yaw:.25,pitch:.16,dist:17,lookY:6.1});v.hammerBlow(1);
        window.pair=document.createElement("canvas");pair.width=880;pair.height=304;`);
      for(let i=0;i<96;i++){
        const ticks=Math.floor((i+1)*2.5)-Math.floor(i*2.5);
        const jpeg=await evaluate(`(async()=>{
          for(let k=0;k<${ticks};k++)await d.step(1/60,false);
          const ctx=pair.getContext("2d");const source=document.querySelector("#c");
          for(let side=0;side<2;side++){
            v.setHeatHaze(!!side);await d.step(0);
            ctx.drawImage(source,104,75,404,256,side*440,0,440,280);
          }
          ctx.fillStyle="#151110";ctx.fillRect(0,280,880,24);ctx.fillStyle="#eee";ctx.font="14px sans-serif";
          ctx.fillText("Refrakcja wyłączona",10,297);ctx.fillText("Refrakcja włączona",450,297);
          return pair.toDataURL("image/jpeg",.94).split(",")[1];})()`);
        await writeFile(join(dir,String(i).padStart(3,"0")+".jpg"),Buffer.from(jpeg,"base64"));
      }
    }
    const liveAudio=await evaluate(`(async()=>{
      const host=window.FXLAB.audio;
      if(!host.getState().soundEnabled)host.toggleSound();
      await host.getContext().resume();await v.prepareAudio();v.hammerBlow(1);
      const report={state:host.getContext().state,...v.getAudioState()};
      if(host.getState().soundEnabled)host.toggleSound();
      return report;
    })()`,true);
    if(liveAudio.state!=="running"||liveAudio.loaded.length!==5||!liveAudio.played.hammer)
      throw new Error("Live audio: "+JSON.stringify(liveAudio));
    stats.liveAudio=liveAudio;
    const material = await evaluate(`(async()=>{
      d.setStep(5); d.resetEffect();
      async function sample(ticks){
        for(let i=0;i<ticks;i++) await d.step(1/60,i===ticks-1);
        return readCrust();
      }
      const rest=await sample(4);
      v.addPulse(20,0,1.3);
      const struck=await sample(18), later=await sample(90);
      d.resetEffect();
      const reset=await sample(4);
      return {rest,struck,later,reset,error:document.querySelector('#c').getContext('webgl2').getError()};
    })()`);
    if (material.error || material.rest.fracture !== 0 ||
        material.struck.fracture <= 0.05 || material.later.fracture <= 0.01 ||
        material.struck.displaced === 0 || material.reset.fracture !== 0)
      throw new Error("Crust history: " + JSON.stringify(material));
    stats.material = material;
    if(!revision){
      stats.wave=await evaluate("("+measureShoreTransmission.toString()+")()");
      const arrivals=stats.wave.arrivals;
      if(arrivals.some(t=>t===null) || arrivals[0]<stats.wave.solidAtBank-.08 ||
         !(arrivals[1]>arrivals[0]+.10 && arrivals[2]>arrivals[1]+.28))
        throw Error("GPU wave transmission: "+JSON.stringify(stats.wave));
      stats.flow=await evaluate(`(async()=>{
        d.setStep(7);d.resetEffect();
        for(let i=0;i<120;i++)await d.step(1/60,false);
        const quiet=readLake();
        const variants=[];
        for(const [seed,angle] of [[78217,-.8],[23119,.85]]){
          d.resetEffect();seedCapture(seed);
          d.setCamera({yaw:angle,pitch:.25,dist:19,lookY:4});
          v.hammerBlow(angle<0?.90:1.13);v.addPulse(18,angle*11,.82);resetCounts();
          for(let i=0;i<152;i++)await d.step(1/60,i===151);
          variants.push({state:v.getContactStats(),cost:{...counts},lake:readLake()});
        }
        return {quiet,variants};
      })()`);
      stats.basalt=await evaluate(`(async()=>{
        d.resetEffect();d.setStep(5);d.setSplit(false);seedCapture();
        v.hammerBlow(1);
        for(let i=0;i<185;i++)await d.step(1/60,i===184);
        const fresh={film:readCrust(),contact:v.getContactStats()};
        for(let i=0;i<660;i++)await d.step(1/60,i===659);
        const cold={film:readCrust(),contact:v.getContactStats()};
        return {fresh,cold};
      })()`);
      const {fresh,cold}=stats.basalt;
      if(fresh.contact.fragmentLandings<1 || !(fresh.film.hotFilm>1) ||
         !(cold.film.solidFilm>fresh.film.solidFilm && cold.film.hotFilm<fresh.film.hotFilm*.28) ||
         cold.contact.solid<1)throw Error("Rock adhesion and freezing: "+JSON.stringify(stats.basalt));
      if(stats.flow.quiet.height<=.005 || stats.flow.quiet.flux<=.01 ||
        stats.flow.variants.some(v=>!v.state.released || !v.state.anvilDeposits ||
          v.cost.textureBytes || v.cost.readbacks || v.lake.flux<=.02))
        throw Error("Lake motion regression "+JSON.stringify(stats.flow));
    }

    const fallback = await evaluate(`(async()=>{
      const gl=document.querySelector('#c').getContext('webgl2');
      const original=gl.getExtension.bind(gl);
      const {createVolcanoEffect}=await import('/effects/volcano/index.js?v=24');
      let fx;
      try{
        gl.getExtension=name=>/^(EXT_color_buffer_float|EXT_color_buffer_half_float)$/.test(name)?null:original(name);
        fx=await createVolcanoEffect(gl);
      }finally{delete gl.getExtension;}
      fx.setVisible(true);fx.enterStep(7);window.FXLAB.volcano.hammerBlow(1);
      fx.update(1/60,false);fx.render(gl.drawingBufferWidth,gl.drawingBufferHeight,
        {stage:7,compareLeft:6,compareRight:7},{enabled:false,pos:.5},fx.defaultCamera);
      const metrics=window.FXLAB.volcano.getPerfStats();fx.setVisible(false);
      return {metrics,error:gl.getError()};
    })()`);
    if (
      fallback.error ||
      fallback.metrics.simulationDraws ||
      fallback.metrics.crustTargetBytes ||
      fallback.metrics.transparencyTargetBytes
    )
      throw new Error("RGBA8 fallback: " + JSON.stringify(fallback));
    stats.fallback = fallback;
  }
  if(sound) {
    const room=await evaluate("("+breathRoomProbe.toString()+")()");
    const {pcm,...report}=await evaluate("("+soundTake.toString()+")()");
    report.breathRoom=room;
    if(report.smith.contacts<1 || report.audio.loaded.length!==5 || report.audio.played.hammer!==6 || !report.audio.played.quench ||
       !report.audio.played.recoil || !report.audio.played.step || !report.audio.played.surge || !report.audio.bubblePops || !report.audio.rockOcclusions)
      throw new Error("Sound take: "+JSON.stringify(report));
    await writeFile(join(output,"forge.wav"),Buffer.from(pcm,"base64"));
    stats.sound=report;
    console.log("Sound take",JSON.stringify(report));
  }
  if (errors.length) throw new Error(errors.join("\n"));
  if(!motion)await writeFile(
    join(output, webgpu ? (longRun?"webgpu-loop.json":"webgpu-checks.json") : checksOnly ? "runtime-checks.json" : "metrics.json"),
    JSON.stringify(stats, null, 2),
  );
} finally {
  await cleanup();
}

function instrument() {
  window.captureTake=new URLSearchParams(location.search).get("capture");
  let seed;
  window.seedCapture = (value=443771) => {
    seed = value;
  };
  seedCapture();
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  window.resetCounts = () => {
    window.counts = {
      draws: 0, readbacks:0, uniformBytes:0, passes:{},
      triangles: 0,
      instances: 0,
      bufferBytes: 0,
      textureBytes: 0,
      blitPixels: 0,
      mipChains: 0,
      fbBinds: 0,
    };
  };
  resetCounts();
  const proto = WebGL2RenderingContext.prototype;
  const groundDustUniforms=new WeakSet();
  const gustUniforms=new WeakMap(), lookup=proto.getUniformLocation;
  proto.getUniformLocation=function(program,name){
    const loc=lookup.call(this,program,name);
    if(name==="uImpactWave" && loc && lookup.call(this,program,"uNoise"))groundDustUniforms.add(loc);
    if(name==="uGust" && loc){
      const layer=lookup.call(this,program,"uSrc") ? "optics" : (lookup.call(this,program,"uNoise") ? "dust" : "embers");
      gustUniforms.set(loc,layer);
    }
    return loc;
  };
  const crustTargets = new WeakSet();
  let drawTarget, lastCrustTarget;
  const drawBuffers = proto.drawBuffers;
  proto.drawBuffers = function (buffers) {
    if (buffers[1] === this.COLOR_ATTACHMENT1 && drawTarget) crustTargets.add(drawTarget);
    return drawBuffers.call(this, buffers);
  };
  window.readWaveHeights=points=>{
    const gl=document.querySelector("#c").getContext("webgl2");
    const previous=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    if(!lastCrustTarget)throw Error("Missing lake simulation target");
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,lastCrustTarget);
    try{
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      const kind=gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
      const format=gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT);
      if(kind!==gl.FLOAT && kind!==gl.HALF_FLOAT)throw Error("Unexpected lake height format");
      const pixel=kind===gl.FLOAT?new Float32Array(4):new Uint16Array(4);
      return points.map(([x,z])=>{
        gl.readPixels(Math.floor((x/136+.5)*384),Math.floor((z/136+.5)*384),1,1,format,kind,pixel);
        if(kind===gl.FLOAT){
          if(!Number.isFinite(pixel[0]))throw Error("Nonfinite lake height");
          return pixel[0];
        }
        const bits=pixel[0], exp=(bits>>10)&31, frac=bits&1023;
        if(exp===31)throw Error("Nonfinite lake height");
        return (bits&32768?-1:1)*(exp?(1+frac/1024)*2**(exp-15):frac*2**-24);
      });
    }finally{gl.bindFramebuffer(gl.READ_FRAMEBUFFER,previous);}
  };
  window.readLake=()=>{
    const gl=document.querySelector("#c").getContext("webgl2");
    const previous=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,lastCrustTarget);
    try{
      function peak(attachment){
        gl.readBuffer(attachment);
        const type=gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
        const format=gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_FORMAT);
        const channels=format===gl.RG?2:4;
        const values=type===gl.FLOAT?new Float32Array(384*384*channels):new Uint16Array(384*384*channels);
        if(type!==gl.FLOAT && type!==gl.HALF_FLOAT)throw Error("Lake probe format");
        gl.readPixels(0,0,384,384,format,type,values);
        let max=0;
        for(let i=0;i<values.length;i+=channels){
          let value=values[i];
          if(type===gl.HALF_FLOAT){
            const exp=(value>>10)&31,frac=value&1023;
            value=exp===31?NaN:exp?(1+frac/1024)*2**(exp-15):frac*2**-24;
          }
          if(!Number.isFinite(value))throw Error("Nonfinite lake field");
          max=Math.max(max,Math.abs(value));
        }
        return max;
      }
      return {height:peak(gl.COLOR_ATTACHMENT0),flux:peak(gl.COLOR_ATTACHMENT2)};
    }finally{gl.readBuffer(gl.COLOR_ATTACHMENT0);gl.bindFramebuffer(gl.READ_FRAMEBUFFER,previous);}
  };
  window.readCrust = () => {
    const gl = document.querySelector("#c").getContext("webgl2");
    const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    if (!lastCrustTarget) throw new Error("Missing crust simulation target");
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, lastCrustTarget);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    try {
      const size = 384;
      const type = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
      const half = type === gl.HALF_FLOAT;
      if (!half && type !== gl.FLOAT) throw new Error("Unexpected crust format " + type);
      const pixels = half ? new Uint16Array(size * size * 4) : new Float32Array(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, type, pixels);
      function value(v) {
        if (!half) return v;
        const exp = (v >>> 10) & 31, mantissa = v & 1023;
        if (exp === 31) return NaN;
        return (v & 32768 ? -1 : 1) * (exp ? (1 + mantissa / 1024) * 2 ** (exp - 15) : mantissa * 2 ** -24);
      }
      let fracture=0,fractured=0,displaced=0,solidFilm=0,hotFilm=0;
      for (let i = 0; i < pixels.length; i += 4) {
        const f = value(pixels[i + 2]);
        const off = Math.hypot(value(pixels[i]), value(pixels[i + 1]));
        if (!Number.isFinite(f + off + value(pixels[i + 3]))) throw new Error("Nonfinite crust");
        if(value(pixels[i+3])<-.5){
          solidFilm+=value(pixels[i]);hotFilm-=f;
          continue;
        }
        fracture = Math.max(fracture, f);
        if (f > .01) fractured++;
        if (off > .01) displaced++;
      }
      return {fracture, fractured, displaced, solidFilm, hotFilm};
    } finally {
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
    }
  };
  const shaderSource = proto.shaderSource,
    programs = new WeakMap();
  const stages=new WeakMap(),passes=new WeakMap();
  let activePass="host";
  const attach=proto.attachShader,use=proto.useProgram;
  proto.attachShader=function(program,shader){
    if(stages.has(shader))passes.set(program,stages.get(shader));
    return attach.call(this,program,shader);
  };
  const shadowSwitch=new WeakMap();
  proto.useProgram=function(program){
    activePass=passes.get(program)||"host";use.call(this,program);
    if(window.auditUnshadowed!==undefined && (activePass==="anvil" || activePass==="basaltAndSmith")){
      if(!shadowSwitch.has(program))shadowSwitch.set(program,lookup.call(this,program,"uAuditUnshadowed"));
      this.uniform1i(shadowSwitch.get(program),window.auditUnshadowed?1:0);
    }
  };
  proto.shaderSource = function (shader, source) {
    if(this.getShaderParameter(shader,this.SHADER_TYPE)===this.FRAGMENT_SHADER){
      const shelf="float shelfVisibility(vec3 p,vec3 geometricNormal){";
      if(source.includes(shelf))source=source.replace(shelf,"uniform bool uAuditUnshadowed;\n"+shelf+"if(uAuditUnshadowed)return 1.;");
      const features=[["void main(){}","shelfDepth"],["out vec4 outCrust","simulation"],["float elev =","sky"],["in float vWaveH","lake"],
        ["in float vMat;","basaltAndSmith"],["in float vTopMask;","anvil"],["in float vOpen;","ceiling"],
        ["in float vKind;","particles"],["uniform sampler2D uPositive,uNegative","particles"],
        ["uniform int uResolved","composite"],["in float vMetalSkin","contact"],["uDepth, uLayers","layerResolve"],
        ["uShore,uThermal","gas"]];
      stages.set(shader,features.find(([text])=>source.includes(text))?.[1]||"host");
    }
    if (
      source.includes("in float vKind;") &&
      source.includes("out vec4 outColor;")
    ) {
      source =
        source.replace(
          "void main()",
          "uniform bool uAuditLayers;\nvoid materialMain()",
        ) +
        "\nvoid main(){materialMain();if(uAuditLayers){if(outColor.a<.00392)discard;outColor=vec4(1./255.,0.,0.,1.);}}";
    }
    shaderSource.call(this, shader, source);
  };
  let target = null,
    reset = true,
    diagnostic = false;
  let splashFragments = 0;
  window.resetCoverage = () => {
    reset = true;
    splashFragments = 0;
  };
  function replay(gl, draw, args) {
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    if (!programs.has(program))
      programs.set(program, gl.getUniformLocation(program, "uAuditLayers"));
    const loc = programs.get(program);
    if (loc === null) return;
    const read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
      write = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const blend = [gl.BLEND_SRC_RGB,gl.BLEND_DST_RGB,gl.BLEND_SRC_ALPHA,gl.BLEND_DST_ALPHA]
      .map(parameter=>gl.getParameter(parameter));
    diagnostic = true;
    try {
      if (!target) {
        const fb = gl.createFramebuffer(),
          color = gl.createRenderbuffer(),
          depth = gl.createRenderbuffer();
        const w = gl.drawingBufferWidth,
          h = gl.drawingBufferHeight;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.bindRenderbuffer(gl.RENDERBUFFER, color);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
        gl.framebufferRenderbuffer(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.RENDERBUFFER,
          color,
        );
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(
          gl.FRAMEBUFFER,
          gl.DEPTH_ATTACHMENT,
          gl.RENDERBUFFER,
          depth,
        );
        target = { fb, w, h };
      }
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.fb);
      if (reset) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, write);
        gl.blitFramebuffer(
          0,
          0,
          target.w,
          target.h,
          0,
          0,
          target.w,
          target.h,
          gl.DEPTH_BUFFER_BIT,
          gl.NEAREST,
        );
        gl.clearBufferfv(gl.COLOR, 0, new Float32Array(4));
        reset = false;
      }
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniform1i(loc, 1);
      draw.apply(gl, args);
      gl.uniform1i(loc, 0);
      gl.blendFuncSeparate(...blend);
    } finally {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, write);
      diagnostic = false;
    }
    if (gl.getAttribLocation(program,"aMeta") >= 0) splashFragments = coverage(gl).fragments;
  }
  window.coverage = (gl) => {
    if (!target || reset) return null;
    const pixels = new Uint8Array(target.w * target.h * 4),
      read = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    diagnostic = true;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.fb);
    gl.readPixels(0, 0, target.w, target.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    diagnostic = false;
    let fragments = 0,
      covered = 0,
      peak = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const n = pixels[i];
      fragments += n;
      if (n) covered++;
      peak = Math.max(peak, n);
    }
    return { fragments, covered, peak, splashFragments, atmosphereFragments: fragments-splashFragments };
  };
  for (const name of [
    "readPixels","getBufferSubData","uniform1f","uniform1i","uniform2f","uniform3f","uniform4f",
    "uniform1fv","uniform2fv","uniform3fv","uniform4fv","uniformMatrix4fv",
    "drawArrays",
    "drawElements",
    "drawElementsInstanced",
    "bufferSubData",
    "texImage2D",
    "texSubImage2D",
    "texImage3D",
    "texSubImage3D",
    "blitFramebuffer",
    "generateMipmap",
    "bindFramebuffer",
  ]) {
    const original = proto[name];
    proto[name] = function (...a) {
      if(name==="uniform4fv" && window.hideGroundDust && groundDustUniforms.has(a[0]))a[1]=[0,0,0,0];
      if(name==="uniform3fv" && window.inspectGust && gustUniforms.has(a[0])){
        window.observedGustAge=a[1][0];
        if(window.gustLayer && window.gustLayer!==gustUniforms.get(a[0]))a[1]=[8,0,0];
      }
      if (diagnostic) return original.apply(this, a);
      if(name==="readPixels" || name==="getBufferSubData")counts.readbacks++;
      if(name.startsWith("uniform") && a[0]!==null){
        const arr=name.includes("Matrix")?a[2]:a[1];
        const size=ArrayBuffer.isView(arr)?(a[3] && !name.includes("Matrix")?a[3]:arr.length):Array.isArray(arr)?arr.length:a.length-1;
        counts.uniformBytes+=size*4;
      }
      if (name.startsWith("draw")) {
        counts.draws++;counts.passes[activePass]=(counts.passes[activePass]||0)+1;
        const n = name === "drawArrays" ? a[2] : a[1],
          inst = name === "drawElementsInstanced" ? a[4] : 1;
        counts.triangles +=
          (a[0] === this.TRIANGLE_STRIP ? n - 2 : n / 3) * inst;
        if (name === "drawElementsInstanced") counts.instances += inst;
      }
      if (name === "bufferSubData")
        counts.bufferBytes +=
          a[4] === undefined ? a[2].byteLength : a[4] * a[2].BYTES_PER_ELEMENT;
      if (name.startsWith("tex")) {
        // The forge creates textures from typed arrays. A null source only allocates storage.
        const data = a.find(ArrayBuffer.isView);
        if (data) counts.textureBytes += data.byteLength;
        else if(name==="texImage2D" && a[5] instanceof ImageBitmap)counts.textureBytes+=4*a[5].width*a[5].height;
      }
      if (name === "blitFramebuffer")
        counts.blitPixels += Math.abs((a[2] - a[0]) * (a[3] - a[1]));
      if (name === "generateMipmap") counts.mipChains++;
      if (name === "bindFramebuffer") {
        counts.fbBinds++;
        if (a[0] !== this.READ_FRAMEBUFFER) drawTarget = a[1];
      }
      if (name === "drawArrays" && crustTargets.has(drawTarget)) lastCrustTarget = drawTarget;
      const result = original.apply(this, a);
      if (
        window.auditFrame &&
        name === "drawElementsInstanced" &&
        this.isEnabled(this.BLEND)
      )
        replay(this, original, a);
      return result;
    };
  }
}

function finiteTargets() {
  const gl = document.querySelector("#c").getContext("webgl2");
  const unit = gl.getParameter(gl.ACTIVE_TEXTURE),
    original = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const target = gl.createFramebuffer(),
    bad = [];
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target);
  for (const [slot, scale, label] of [
    [0, 1, "scene"],
    [2, 2, "air"],
  ]) {
    gl.activeTexture(gl.TEXTURE0 + slot);
    const texture = gl.getParameter(gl.TEXTURE_BINDING_2D);
    gl.framebufferTexture2D(
      gl.READ_FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    const w = Math.ceil(gl.drawingBufferWidth / scale),
      h = Math.ceil(gl.drawingBufferHeight / scale);
    const type = gl.getParameter(gl.IMPLEMENTATION_COLOR_READ_TYPE);
    if (type === gl.FLOAT || type === gl.HALF_FLOAT) {
      const pixels =
        type === gl.FLOAT
          ? new Float32Array(w * h * 4)
          : new Uint16Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, type, pixels);
      const n = pixels.reduce(
        (sum, v) =>
          sum +
          (type === gl.FLOAT ? !Number.isFinite(v) : (v & 0x7c00) === 0x7c00),
        0,
      );
      if (n) bad.push([label, n]);
    }
  }
  gl.activeTexture(unit);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, original);
  gl.deleteFramebuffer(target);
  return bad;
}

// Read the production visibility function on both sides of known occluders.
// Sample the actual GPU height attachment along one section. Subtract the
// unstruck take so that convection does not count as arrival of the front.
async function measureShoreTransmission(){
  const {coastRadius,bakeImpactCoast,rockArrival,ANVIL_FACE}=await import("/effects/volcano/impact-wave.js?v=2");
  const {buildVolcanoEnvironmentMesh,bakeShoreHeight}=await import("/effects/volcano/mesh.js?v=19");
  const coast=bakeImpactCoast(bakeShoreHeight(buildVolcanoEnvironmentMesh()));
  const angle=.70,dx=Math.cos(angle),dz=Math.sin(angle),level=-4;
  const edge=coastRadius(coast,angle,level),distances=[1,4,9];
  const points=distances.map(s=>[ANVIL_FACE[0]+dx*(edge+s),dz*(edge+s)]);
  const angles=[-2.28,-.85,.70,2.1],offshore=4;
  for(const a of angles){
    const radius=coastRadius(coast,a,level)+offshore;
    points.push([ANVIL_FACE[0]+radius*Math.cos(a),radius*Math.sin(a)]);
  }
  async function take(hit){
    d.setStep(5);d.resetEffect();seedCapture();v.setDirectorCut(false);
    v.setForgeTime(17);if(hit)v.hammerBlow(1);
    const samples=[];
    for(let i=1;i<=138;i++){
      await d.step(1/60,false);
      if(i%3===0)samples.push(readWaveHeights(points));
    }
    return samples;
  }
  const base=await take(false),hit=await take(true);
  const arrivals=distances.map((_,j)=>{
    const at=hit.findIndex((r,i)=>r[j]-base[i][j]>.12);
    return at<0?null:(at+1)/20;
  });
  const peakHeight=angles.map((_,k)=>Math.max(...hit.map((row,i)=>row[distances.length+k]-base[i][distances.length+k])));
  return {level,angle,edge,distances,atFourMetres:{angles,peakHeight},solidAtBank:rockArrival(dx*edge,level,dz*edge),arrivals};
}

// Two renders of the same state isolate optical air, dust and entrained embers
// from the hammer sparks, flash, camera motion and continuously moving lake.
async function measureImpactGust(){
  d.resetEffect();d.setStep(7);seedCapture();v.setDirectorCut(false);
  d.setCamera({yaw:.83,pitch:.16,dist:3,lookY:7.23});
  const gl=document.querySelector("#c").getContext("webgl2");
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const pixels=()=>{const image=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,image);return image;};
  async function sample(layer){
    window.gustLayer=layer;await d.step(0);const effect=pixels();
    window.gustLayer="off";await d.step(0);const base=pixels();window.gustLayer=null;
    let changed=0;
    for(let i=0;i<effect.length;i+=4){
      if(Math.max(Math.abs(effect[i]-base[i]),Math.abs(effect[i+1]-base[i+1]),Math.abs(effect[i+2]-base[i+2]))>=4)changed++;
    }
    return {pixels:changed,age:window.observedGustAge};
  }
  async function advance(n){for(let i=0;i<n;i++)await d.step(1/60,false);}
  window.inspectGust=true;
  try{
    d.triggerAction();await advance(25);const windup=await sample();
    await advance(9);const early=await sample();
    const optics=await sample("optics"), dust=await sample("dust");
    await advance(19);const wake=await sample();
    await advance(69);const end=await sample();
    v.setForgeTime(26.31);const seek=await sample();
    return {windup,early,optics,dust,wake,end,seek};
  }finally{window.inspectGust=false;window.gustLayer=null;}
}

async function measureGroundDust(){
  d.resetEffect();d.setStep(7);seedCapture();v.setDirectorCut(false);
  d.setCamera({yaw:.70,pitch:.42,dist:10,lookY:4.85});
  const gl=document.querySelector("#c").getContext("webgl2"),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const pixels=()=>{const out=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,out);return out;};
  async function compare(steps){
    for(let i=0;i<steps;i++)await d.step(1/60,false);
    await d.step(0);const withAsh=pixels();
    window.hideGroundDust=true;await d.step(0);const withoutAsh=pixels();window.hideGroundDust=false;
    let changed=0;
    for(let i=0;i<withAsh.length;i+=4)if(Math.abs(withAsh[i]-withoutAsh[i])>=4)changed++;
    return changed;
  }
  try{
    const before=await compare(1);v.hammerBlow(1);
    return {before,shoulder:await compare(29),wake:await compare(25),end:await compare(110)};
  }finally{window.hideGroundDust=false;}
}

async function measureShelfShadows(){
  d.resetEffect();d.setCamera({yaw:.25,pitch:.36,dist:3.65,lookY:7.24});
  const gl=document.querySelector("#c").getContext("webgl2"),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  async function mask(t){
    v.setForgeTime(t);window.auditUnshadowed=false;await d.step(0);
    const poseDraws=v.getPerfStats().shelfShadowDraws;
    const pixels=new Uint8Array(w*h*4),base=new Uint8Array(pixels.length);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    window.auditUnshadowed=true;await d.step(0);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,base);
    const m=new Uint8Array(w*Math.floor(h*.55));let total=0;
    for(let i=0;i<m.length;i++){
      if(base[4*i]-pixels[4*i]>10){m[i]=1;total++;}
    }
    return {m,total,poseDraws,repeatDraws:v.getPerfStats().shelfShadowDraws};
  }
  try{
    const a=await mask(25.73),b=await mask(26.02);
    return {cocked:a.total,contact:b.total,changed:a.m.reduce((n,x,i)=>n+(x!==b.m[i]),0),
      poseDraws:b.poseDraws,repeatDraws:b.repeatDraws};
  }finally{window.auditUnshadowed=false;await d.step(0);delete window.auditUnshadowed;}
}
async function shadowProbe(){
  const {FORGE_LIGHT}=await import("/effects/volcano/forge-light.js");
  const {FULL_VS,linkProgram,makeTex2D}=await import("/src/gl-utils.js");
  const {buildVolcanoEnvironmentMesh,bakeShoreHeight}=await import("/effects/volcano/mesh.js?v=19");
  const {createSmith}=await import("/effects/volcano/smith.js?v=17");
  const gl=new OffscreenCanvas(1,1).getContext("webgl2");
  try{
    const prog=linkProgram(gl,FULL_VS,`#version 300 es
      precision highp float;
      ${FORGE_LIGHT}
      uniform vec3 start,end;
      out vec4 result;
      void main(){result=vec4(vec3(sourceVisibility(start,end)),1.);}`);
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE0);
    makeTex2D(gl,192,192,gl.R8,gl.RED,gl.UNSIGNED_BYTE,gl.LINEAR,bakeShoreHeight(buildVolcanoEnvironmentMesh()));
    const buf=gl.createBuffer(),smith=createSmith(),data=new Float32Array(gl.getActiveUniformBlockParameter(prog,gl.getUniformBlockIndex(prog,"ForgeLights"),gl.UNIFORM_BLOCK_DATA_SIZE)/4);
    const block=gl.getUniformBlockIndex(prog,"ForgeLights");
    gl.uniformBlockBinding(prog,block,0);
    gl.bindBufferBase(gl.UNIFORM_BUFFER,0,buf);
    function pose(lift){
      smith.evaluate(3,lift,0,lift);
      data.set(smith.updateBlockers(),24);
      gl.bufferData(gl.UNIFORM_BUFFER,data,gl.STREAM_DRAW);
    }
    function transmission(a,b){
      gl.uniform3fv(gl.getUniformLocation(prog,"start"),a);
      gl.uniform3fv(gl.getUniformLocation(prog,"end"),b);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      const pixel=new Uint8Array(4);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      return pixel[0];
    }
    pose(0);
    const arm=24+5*8;
    const midpoint=[0,1,2].map(k=>(data[arm+k]+data[arm+k+4])*.5);
    const before=[midpoint[0]-.12,...midpoint.slice(1)],after=[midpoint[0]+.12,...midpoint.slice(1)];
    const rock=transmission([-8,2,0],[8,2,0]),clear=transmission([-8,14,0],[8,14,0]);
    const table=transmission([.23,7.04,.15],[1.06,7.04,.15]),armDown=transmission(before,after);
    pose(1);
    return {rock,clear,table,armDown,armRaised:transmission(before,after)};
  }finally{gl.getExtension("WEBGL_lose_context")?.loseContext();}
}

// Listen only to the actual voice send, with the main mix routed to a
// silent sink. A real tail must remain after the dry sample fades at .49s.
async function breathRoomProbe(){
  const {createVolcanoAudio}=await import("/effects/volcano/audio.js?v=10");
  const hz=44100,ac=new OfflineAudioContext(2,hz*2,hz);
  const mute=ac.createGain();mute.gain.value=0;mute.connect(ac.destination);
  const clock=new Proxy(ac,{get(context,key){
    if(key==="state")return "running";
    if(key==="destination")return mute;
    if(key==="createConvolver")return ()=>{
      const room=ac.createConvolver();room.connect(ac.destination);return room;
    };
    const value=Reflect.get(context,key,context);
    return typeof value==="function"?value.bind(context):value;
  }});
  const audio=createVolcanoAudio({getState:()=>({soundEnabled:true,unlocked:true}),getContext:()=>clock},
    new Uint8Array(192*192),[]);
  audio.setVisible(true);await audio.loaded();
  audio.setListener([0,8,2],[1,0,0],[0,1,0],[0,0,-1],1,1);
  if(!audio.foley("recoil",1,[0,8,0]))throw Error("Voice failed to start");
  const wet=await ac.startRendering(),l=wet.getChannelData(0),r=wet.getChannelData(1);
  function rms(start,end,delta=false){
    let sum=0;
    for(let i=start*hz;i<end*hz;i++)sum+=Math.pow(delta?l[i]-r[i]:l[i],2);
    return Math.sqrt(sum/((end-start)*hz));
  }
  const metrics={pre:rms(0,.05),early:rms(.1,.4),late:rms(.6,1),side:rms(.6,1,true),decay:rms(1.5,2)};
  if(!(metrics.pre<1e-6 && metrics.early>metrics.late && metrics.late>.00001 &&
       metrics.side>.00001 && metrics.decay<.25*metrics.late))throw Error("Cavern response "+JSON.stringify(metrics));
  return metrics;
}

// The actual forge schedules its Web Audio nodes on the same 60 Hz clock as the camera.
// An offline context advances only during rendering, so supply the simulation scheduling time.
async function soundTake() {
  const hz=44100, frames=47*hz, channels=2, block=channels*2;
  const offline=new OfflineAudioContext(channels,frames,hz);
  let time=0;
  const clock=new Proxy(offline,{get(target,key){
    if(key==="currentTime")return time;
    if(key==="state")return "running";
    const value=Reflect.get(target,key,target);
    return typeof value==="function"?value.bind(target):value;
  }});
  const audio={getState:()=>({soundEnabled:true,unlocked:true}),getContext:()=>clock};
  const gl=document.querySelector('#c').getContext('webgl2');
  const get=gl.getExtension.bind(gl);
  const {createVolcanoEffect}=await import('/effects/volcano/index.js?v=24');
  let fx;
  try {
    gl.getExtension=n=>/^(EXT_color_buffer_float|EXT_color_buffer_half_float)$/.test(n)?null:get(n);
    fx=await createVolcanoEffect(gl,{audio});
  }finally{delete gl.getExtension;}
  fx.setVisible(true);fx.enterStep(7);fx.onReset();
  const api=window.FXLAB.volcano;
  try {
    await api.prepareAudio();
    seedCapture();
    for(let i=0;i<47*60;i++){
      time=(i+1)/60;
      api.setAudioCamera({...api.getForgeCamera(),fovDeg:fx.defaultCamera.fovDeg},16/9);
      fx.update(1/60,false);
    }
    const mixed=await offline.startRendering();
    const left=mixed.getChannelData(0), right=mixed.getChannelData(1);
    const bytes=new Uint8Array(44+frames*block), dv=new DataView(bytes.buffer);
    for(const [offset,label] of [[0,"RIFF"],[8,"WAVEfmt "],[36,"data"]]){
      for(let i=0;i<label.length;i++)bytes[offset+i]=label.charCodeAt(i);
    }
    for(const [offset,value] of [[4,bytes.length-8],[16,16],[24,hz],[28,block*hz],[40,frames*block]])dv.setUint32(offset,value,true);
    for(const [offset,value] of [[20,1],[22,channels],[32,block],[34,16]])dv.setUint16(offset,value,true);
    let peak=0,sum=0,difference=0;
    for(let i=0;i<frames;i++){
      peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
      sum+=left[i]**2+right[i]**2;
      difference+=(left[i]-right[i])**2;
      dv.setInt16(44+block*i,Math.round(left[i]*32767),true);
      dv.setInt16(46+block*i,Math.round(right[i]*32767),true);
    }
    if(!Number.isFinite(peak)||peak<.01||peak>=1)throw new Error("Unexpected audio peak "+peak);
    const stereoDifference=Math.sqrt(difference/frames);
    if(!(stereoDifference>.0001))throw new Error("Stereo mix collapsed to mono");
    const chunks=[];
    for(let i=0;i<bytes.length;i+=16384)chunks.push(String.fromCharCode(...bytes.subarray(i,i+16384)));
    return {audio:api.getAudioState(),smith:api.getSmithState(),peak,rms:Math.sqrt(sum/(frames*channels)),stereoDifference,pcm:btoa(chunks.join(""))};
  }finally{fx.setVisible(false);}
}
