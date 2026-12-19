// Browser-only checks for the compute path and live Web Audio mix.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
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
  await page.route(origin+'/audio.html',route=>route.fulfill({
    contentType:'text/html',body:'<!doctype html>'
  }));
  await page.goto(origin+'/audio.html');
  const metrics = await page.evaluate(async requireGPU => {
    const { bakeWake } = await import('./src/wake.js');
    const { SpatialAudioEngine } = await import('./src/audio.js');
    const { getApcState } = await import('./src/scene.js');
    const { filmPose } = await import('./src/film.js');
    const cpu = await bakeWake(null), wake = await bakeWake();
    const delta = cpu.data.reduce((d,v,j)=>d+Math.abs(v-wake.data[j]),0);
    const avgByteDiff = delta/cpu.data.length;
    if ((requireGPU && wake.backend!=='WebGPU') || avgByteDiff>1)
      throw Error(JSON.stringify({backend:wake.backend,avgByteDiff}));

    // Suspend on both sides of the impact to drive the actual live mixer.
    const ctx = new OfflineAudioContext(2,48000*8,48000);
    const engine = new SpatialAudioEngine();
    engine.init(ctx,ctx.destination);
    const drive = sec => {
      const lens = filmPose(sec);
      const cam = {pos:lens.position,mode:'film',getForward:()=>[0,0,-1]};
      engine.update(lens.t,true,1,cam,getApcState(lens.t));
      return [...engine.firedEvents];
    };
    let first = null;
    const stamps = [.10,.16,.24,.35,.55,1,2.1,3.8,4.7,5.95,6.12,6.23,6.24,6.29,6.42,6.6,6.9,7.2,7.5,7.8];
    drive(0);
    const checkpoints = stamps.map(sec=>ctx.suspend(sec).then(()=>{
      const triggered = drive(sec);
      if (triggered.length && !first) first = [sec,triggered];
      return ctx.resume();
    }));
    const result = await ctx.startRendering();
    await Promise.all(checkpoints);
    const peak = (lo,hi) => Math.max(...[0,1].map(ch=>result.getChannelData(ch)
      .subarray(lo*48000,hi*48000).reduce((a,b)=>Math.max(a,Math.abs(b)),0)));
    const quiet = peak(1.7,6.23), blast = peak(6.245,7.95);
    const replay = drive(.01);
    engine.release();
    if (!(quiet<.0001 && blast>.05 && blast<.94) || first?.[0]!==6.24 ||
        first[1][0]!=='shock' || replay.length)
      throw Error(JSON.stringify({quiet,blast,first,replay}));
    return {quiet,blast,first,replay,backend:wake.backend,avgByteDiff};
  },process.argv.includes('--require-gpu'));
  // Render the same view with and without the compute device. The cold
  // open is a control for jitter. Only the later sky should change.
  await page.setViewportSize({width:640,height:360});
  async function capture() {
    await page.goto(origin+'/capture.html?paused=1&hud=0&scale=1');
    await page.waitForFunction(()=>window.__slice?.ready);
    return page.evaluate(()=>{
      const {flowBackend, wakeBackend, filmSample} = window.__slice;
      const gl = document.getElementById('glCanvas').getContext('webgl2');
      function sky(t) {
        filmSample(t);
        const data = new Uint8Array(320*160*4);
        gl.readPixels(160,180,320,160,gl.RGBA,gl.UNSIGNED_BYTE,data);
        if (gl.getError() || gl.isContextLost()) throw Error('Failed to sample sky');
        return Array.from(data.filter((_,i)=>i%16===1));
      }
      return {flowBackend,wakeBackend,opening:sky(.05),cloud:sky(11.9)};
    });
  }
  const live = await capture();
  await page.addInitScript(()=>Object.defineProperty(navigator,'gpu',{value:undefined}));
  const fallback = await capture();
  const diff = key=>live[key].reduce((n,v,i)=>n+Number(Math.abs(v-fallback[key][i])>3),0);
  const control = diff('opening'), plume = diff('cloud');
  const gpu = live.flowBackend==='WebGPU';
  const stats = {flow:live.flowBackend,fallback:fallback.flowBackend,control,plume};
  if ((process.argv.includes('--require-gpu') && !gpu) ||
      fallback.flowBackend!=='WebGL2' || fallback.wakeBackend!=='CPU' ||
      (gpu && plume<=control+50) || Math.max(...fallback.cloud)<40)
    throw Error(JSON.stringify(stats));
  console.log(stats);
  if (errors.length) throw Error(errors.join('\n'));
  console.log(metrics);
} finally {
  clearTimeout(timeout);
  await browser.close();
}
