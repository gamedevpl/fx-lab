// Browser-only checks for the compute path and live Web Audio mix.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  args: ['--mute-audio', '--enable-gpu', ...(process.platform === 'darwin'
    ? ['--use-gl=angle', '--use-angle=metal'] : [])],
});
const timeout = setTimeout(() => browser.close(), 45 * 1000);
try {
  const page = await browser.newPage({serviceWorkers: 'block'});
  const origin = 'http://localhost:55443';
  // Serve the current checkout without starting a separate HTTP server.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (url.origin !== origin || !file.startsWith(root) || !existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error') errors.push(m.text());
  });
  const lab=origin+'/effects/second-sun';
  await page.route(lab+'/audio.html',route=>route.fulfill({
    contentType:'text/html',body:'<!doctype html>'
  }));
  await page.goto(lab+'/audio.html');
  const metrics = await page.evaluate(async requireGPU => {
    const { bakeHeat } = await import('./src/thermal.js');
    const [print,reference] = await Promise.all([bakeHeat(),bakeHeat(null)]);
    const heatDiff = print.data.reduce((d,v,j)=>Math.max(d,Math.abs(v-reference.data[j])),0);
    if ((requireGPU && print.backend!=='WebGPU') || heatDiff>1)
      throw Error(JSON.stringify({thermal:print.backend,heatDiff}));
    const { bakeWake, brushFires, yard } = await import('./src/wake.js');
    const { SpatialAudioEngine } = await import('./src/audio.js');
    const { getApcState } = await import('./src/scene.js');
    const { filmPose } = await import('./src/film.js');
    const cpu = await bakeWake(null), wake = await bakeWake();
    const delta = cpu.data.reduce((d,v,j)=>d+Math.abs(v-wake.data[j]),0);
    const avgByteDiff = delta/cpu.data.length;
    if ((requireGPU && wake.backend!=='WebGPU') || avgByteDiff>1)
      throw Error(JSON.stringify({backend:wake.backend,avgByteDiff}));

    if (!wake.paths.length || wake.paths.length!==cpu.paths.length)
      throw Error("Missing transported powder");
    const pathError=wake.paths.reduce((sum,v,i)=>sum+Math.abs(v-cpu.paths[i]),0)/cpu.paths.length;
    if (!(pathError<.005) || !wake.paths.every(Number.isFinite))
      throw Error("Powder diverged from CPU by "+pathError);
    const cold = wake.data.some((value,j)=>j%4===3 && value>40);
    if (!cold) throw Error("No suspended snow in yard");

    // A mostly empty grid can pass the mean even if a small fire is missing.
    for(const {x,y,z} of brushFires) {
      const [a,b,c]=[x,y,z].map((p,j)=>Math.floor((p-yard.origin[j])/yard.pitch[j]));
      const i=4*((((yard.frames-1)*yard.depth+c)*yard.height+b)*yard.width+a);
      if(wake.data[i+1]<45 || wake.data[i]<24 || Math.abs(cpu.data[i+1]-wake.data[i+1])>4)
        throw Error('Missing local heat or smoke at '+[x,z]);
    }

    // Suspend on both sides of the impact to drive the actual live mixer.
    const ctx = new OfflineAudioContext(2,48000*8,48000);
    const engine = new SpatialAudioEngine();
    engine.init(ctx,ctx.destination);
    await engine.location.ready;
    if (Object.keys(engine.location.clips).length!==6) throw Error('Missing location sounds');
    const {CameraController} = await import('./src/camera.js');
    const cam = new CameraController(null);
    cam.setMode('film');
    const drive = sec => {
      const lens = filmPose(sec);
      cam.lens = lens;
      cam.update(lens.t,1/60,16/9);
      engine.update(lens.t,true,1,cam,getApcState(lens.t));
      return [...engine.firedEvents];
    };
    let first = null;
    const stamps = [.10,.16,.24,.35,.55,1,1.10,1.5,2.1,3.8,4.7,5.95,6.12,6.23,6.24,6.29,6.42,6.6,6.9,7.2,7.5,7.8];
    drive(0);
    const checkpoints = stamps.map(sec=>ctx.suspend(sec).then(()=>{
      const triggered = drive(sec);
      if (triggered.includes('shock') && !first) first = [sec,triggered];
      return ctx.resume();
    }));
    const result = await ctx.startRendering();
    await Promise.all(checkpoints);
    const peak = (lo,hi) => Math.max(...[0,1].map(ch=>result.getChannelData(ch)
      .subarray(lo*48000,hi*48000).reduce((a,b)=>Math.max(a,Math.abs(b)),0)));
    const rms=(a,b,ch=0)=>{
      const x=result.getChannelData(ch).subarray(a*48000,b*48000);
      return Math.sqrt(x.reduce((s,v)=>s+v*v,0)/x.length);
    };
    const road=rms(.65,1.08), valley=rms(2.4,4.1), back=rms(4.95,5.84);
    const stereo = rms(.65,1.08,1);
    const events=[...engine.firedEvents];
    const blast = peak(6.245,7.95);
    const replay = drive(.01);
    engine.release();
    if (!(road>.004 && back>.003 && valley>0 && valley<road*.65 &&
          stereo>road && blast>.05 && blast<.94) || first?.[0]!==6.24 ||
        !events.includes('spruce-2-snap') || !events.includes('eave') || replay.length)
      throw Error(JSON.stringify({road,valley,back,stereo,blast,first,events,replay}));
    // Freeze the source, turn the listener through it, and then pause.
    // The energy should move to the opposite ear without a 2D pan command.
    const turn = new OfflineAudioContext(2,48000*3,48000);
    const moving = new SpatialAudioEngine();
    moving.init(turn,turn.destination);
    await moving.location.ready;
    const vehicle=getApcState(3.2);
    const [x,y,z]=vehicle.pos;
    const look=(side,play)=>moving.update(3.2,play,1,{
      pos:[x,y+1.4,z+12],mode:'free',getForward:()=>[side*Math.sqrt(.75),0,-.5]
    },vehicle);
    moving.resetEvents(3.2);
    look(-1,true);
    const change=turn.suspend(1.1).then(()=>{look(1,true);return turn.resume()});
    const stop=turn.suspend(2.2).then(()=>{look(1,false);return turn.resume()});
    const rotated=await turn.startRendering();
    await Promise.all([change,stop]);
    // Chromium applies scheduled listener and source positions during rendering.
    if(moving.location.brush.length!==brushFires.length ||
        moving.location.brush.some((track,i)=>track?.pan.panningModel!=='HRTF' ||
          Math.abs(track.pan.positionX.value-brushFires[i].x)>.001 ||
          Math.abs(track.pan.positionZ.value-brushFires[i].z)>.001))
      throw Error('Detached fire audio '+JSON.stringify(moving.location.brush.map(track=>
        [track?.pan.panningModel,track?.pan.positionX.value,track?.pan.positionZ.value])));
    moving.release();
    const power=(ch,a,b)=>rotated.getChannelData(ch)
      .subarray(a*48000,b*48000).reduce((sum,v)=>sum+v*v,0);
    const right=power(1,.2,1)/power(0,.2,1);
    const left=power(0,1.3,2.1)/power(1,1.3,2.1);
    const paused=power(0,2.8,3)+power(1,2.8,3);
    if (!(right>1.08 && left>1.08 && paused<.0001))
      throw Error(JSON.stringify({right,left,paused}));
    // Solo the fallen branches. Seeking back before ignition must also
    // remove their crackle, even though the audio clock keeps advancing.
    const {LocationAudio}=await import('./src/location-audio.js');
    const yardMix=new OfflineAudioContext(2,48000*2,48000);
    const yardAudio=new LocationAudio(yardMix,yardMix.destination,[]);
    await yardAudio.ready;
    for(const track of yardAudio.loops) {
      if(!yardAudio.brush.includes(track)) track.pan.disconnect();
    }
    yardMix.listener.setPosition(...filmPose(21).position);
    const seek=t=>yardAudio.update(t,1,getApcState(t),t-8);
    seek(9);
    const ignite=yardMix.suspend(.4).then(()=>{seek(filmPose(21).t);return yardMix.resume()});
    const rewind=yardMix.suspend(1.3).then(()=>{seek(9);return yardMix.resume()});
    const fire=await yardMix.startRendering();
    await Promise.all([ignite,rewind]);
    yardAudio.dispose();
    const energy=(a,b)=>[0,1].map(ch=>fire.getChannelData(ch)
      .subarray(a*48000,b*48000).reduce((sum,v)=>sum+v*v,0));
    const crackle=energy(.65,1.27);
    if(!crackle.every(v=>v>.001) || ![...energy(0,.35),...energy(1.8,2)].every(v=>v<1e-6))
      throw Error('Brush fire sound out of sync '+JSON.stringify(crackle));
    return {road,valley,back,stereo,blast,first,replay,right,left,paused,crackle,
      backend:wake.backend,avgByteDiff,pathError,thermal:print.backend,heatDiff};
  },process.argv.includes('--require-gpu'));
  // Render the same view with and without the compute device. The cold
  // open is a control for jitter. Only the later sky should change.
  await page.setViewportSize({width:640,height:360});
  async function capture() {
    await page.goto(lab+'/capture.html?paused=1&hud=0&scale=1');
    await page.waitForFunction(()=>window.__slice?.ready);
    return page.evaluate(()=>{
      const {flowBackend, wakeBackend, thermalBackend, filmSample} = window.__slice;
      const gl = document.getElementById('glCanvas').getContext('webgl2');
      function sky(t) {
        filmSample(t);
        const data = new Uint8Array(320*160*4);
        gl.readPixels(160,180,320,160,gl.RGBA,gl.UNSIGNED_BYTE,data);
        if (gl.getError() || gl.isContextLost()) throw Error('Failed to sample sky');
        return Array.from(data.filter((_,i)=>i%16===1));
      }
      // Re-render the break over the road after visiting the last shot.
      // Compare the entire view, including the ground and moving wires.
      function view(t) {
        filmSample(t);
        const frame = new Uint8Array(640*360*4);
        gl.readPixels(0,0,640,360,gl.RGBA,gl.UNSIGNED_BYTE,frame);
        if(gl.isContextLost() || gl.getError()) throw Error('Failed to sample road');
        return frame;
      }
      // Orbit the same frozen crown through the last frame. Compare the
      // moving frame to the settled image at that exact camera transform.
      function crown() {
        const pixels = new Uint8Array(180*100*4);
        gl.readPixels(220,174,180,100,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        if (gl.getError() || gl.isContextLost()) throw Error('Failed to sample orbit');
        return pixels.filter((_,i)=>i%4===1);
      }
      const {setOrbit,stepCaptureFrame,duration} = window.__slice;
      const orbit = i => {
        setOrbit(-2.00993+i*.03,.23266,1000);
        stepCaptureFrame(duration);
      };
      const difference = (a,b) => a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0)/a.length;
      // A partial refinement must never appear in the composite, even if
      // the camera moves before it finishes. Then check that detail returns.
      for (const z of [-520,-610]) {
        window.__slice.setFreePose([18,245,z],0,.3,48);
        stepCaptureFrame(13);
        const preview = crown();
        stepCaptureFrame(13);
        if (difference(preview,crown()) > .05) throw Error('Partial smoke sample on screen');
        if (gl.isEnabled(gl.SCISSOR_TEST)) throw Error('Smoke scissor leaked');
        if (z===-610) {
          stepCaptureFrame(13);
          if (difference(preview,crown()) < .1) throw Error('Smoke refinement missing');
        }
      }
      orbit(12);
      const farSide = crown();
      for(let i=11;i>0;i--) orbit(i);
      orbit(0);
      const moving = crown();
      for(let i=0;i<18;i++) orbit(0);
      const settled = crown();
      orbit(0);
      const turn = difference(farSide,settled), error = difference(moving,settled);
      const drift = difference(settled,crown());
      if (turn < 1 || error > 8 || drift > .05) throw Error(JSON.stringify({turn,error,drift}));

      // The opening flare washes out even the road before the sky warms.
      const flash = view(.18);
      const rgb = [0,0,0];
      for(let i=0;i<flash.length;i+=4)
        for(let c=0;c<3;c++) rgb[c]+=flash[i+c];
      const white=rgb.map(sum=>sum/(flash.length/4));
      if(Math.min(...white)<245 || Math.abs(white[2]-white[0])>6)
        throw Error('Flash exposure or tint '+JSON.stringify(white));

      // In the 640 x 360 valley shot the veil briefly hides the core.
      // Compare it with the crown in the same frame as exposure recovers.
      const contrast = seconds => {
        const pixels = view(seconds);
        const green = (x,y,w,h) => {
          let sum=0;
          for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++)
            sum+=pixels[(640*j+i)*4+1];
          return sum/(w*h);
        };
        return Math.abs(green(294,147,55,51)-green(268,215,104,22));
      };
      const wilson = [1.12,1.85,2.80].map(contrast);
      if (wilson[1] >= .6*Math.min(wilson[0],wilson[2]) || wilson[2]<30)
        throw Error('Missing cover or breakthrough '+JSON.stringify(wilson));
      const opening=sky(.05), first=view(8.22);
      const late=view(window.__slice.filmDuration-.1);
      const prior=view(window.__slice.filmDuration-.26);
      const again=view(8.22);
      let changed=0, coals=0, flicker=0;
      for(let i=0;i<late.length;i+=4) {
        if(Math.abs(first[i]-again[i])>2 || Math.abs(first[i+1]-again[i+1])>2 ||
            Math.abs(first[i+2]-again[i+2])>2) changed++;
        if(i<640*170*4 && late[i]>140 && late[i]>1.6*late[i+1] && late[i+1]>late[i+2]) {
          coals++;
          if (late[i]>190 && Math.abs(late[i+1]-prior[i+1])>20) flicker++;
        }
      }
      if(changed>64 || coals<150 || flicker<30) throw Error(JSON.stringify({flowBackend,changed,coals,flicker}));
      return {flowBackend,wakeBackend,thermalBackend,white,wilson,opening,cloud:sky(11.9),changed,coals,flicker,orbit:{turn,error,drift}};
    });
  }
  // Exercise the public player's own restart paths, including a paused
  // free camera in the dust where each pixel sees the volume.
  await page.goto(origin+'/second-sun/index.html?cam=free&pose=18,53,-520,.15,.04,52&paused=1&t=12&speed=0.5');
  await page.waitForFunction(()=>window.FXLAB?.debug()?.position[2]===-520);
  const pose = () => page.evaluate(()=>{
    const {position,mode,yaw,pitch,fov,speed} = FXLAB.debug();
    return JSON.stringify([position,mode,yaw,pitch,fov,speed]);
  });
  const start = await pose();
  for (const action of ['button','key']) {
    if (action==='button') await page.evaluate(()=>document.getElementById('resetBtn').click());
    else await page.keyboard.press('r');
    await page.waitForFunction(()=>!FXLAB.debug().paused && FXLAB.debug().time>0 && FXLAB.debug().time<1);
    if (await pose()!==start) throw Error('Free camera moved on restart via '+action);
    await page.keyboard.press('Space');
    await page.evaluate(()=>{
      const timeline=document.querySelector('.sun-time input');
      timeline.value='1';
      timeline.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(()=>FXLAB.debug().paused && FXLAB.debug().time>22);
  }
  await page.keyboard.press('f');
  await page.waitForFunction(()=>FXLAB.debug().mode==='orbit' && FXLAB.debug().time>22);
  const live = await capture();
  await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));
  const fallback = await capture();
  const diff = key=>live[key].reduce((n,v,i)=>n+Number(Math.abs(v-fallback[key][i])>3),0);
  const control = diff('opening'), plume = diff('cloud');
  const gpu = live.flowBackend==='WebGPU';
  const stats = {flow:live.flowBackend,fallback:fallback.flowBackend,control,plume,
    white:[live.white,fallback.white], wilson:[live.wilson,fallback.wilson], orbit:[live.orbit,fallback.orbit], rewind:[live.changed,fallback.changed],coals:[live.coals,fallback.coals],
    flicker:[live.flicker,fallback.flicker]};
  if ((process.argv.includes('--require-gpu') && !gpu) ||
      fallback.flowBackend!=='WebGL2' || fallback.wakeBackend!=='CPU' || fallback.thermalBackend!=='CPU' ||
      (gpu && plume<=control+50) || Math.max(...fallback.cloud)<40)
    throw Error(JSON.stringify(stats));
  console.log(stats);
  if (errors.length) throw Error(errors.join('\n'));
  console.log(metrics);
} finally {
  clearTimeout(timeout);
  await browser.close();
}
