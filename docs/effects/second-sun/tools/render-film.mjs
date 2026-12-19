// Render a fixed shutter per frame even when drawing takes longer than playback.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../', import.meta.url));
const dest = process.argv[2];
if (!dest || existsSync(dest)) throw Error('Supply a new output file, e.g. captures/film.mp4');
const fps = 60, samples = Number(process.env.SHUTTER_SAMPLES ?? 4);
if (![1,2,4].includes(samples)) throw Error('SHUTTER_SAMPLES must be 1, 2 or 4');
const viewport = { width: 1920, height: 1080 };
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || undefined,
  headless: true,
  args: ['--mute-audio', '--enable-gpu', ...(process.platform === 'darwin'
    ? ['--use-gl=angle', '--use-angle=metal'] : [])],
});
const timeout = setTimeout(() => browser.close(), 30 * 60 * 1000);
try {
  const page = await browser.newPage({viewport, deviceScaleFactor: 1, serviceWorkers: 'block'});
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
  const requireGPU = process.argv.includes('--require-gpu');
  await page.goto(origin + '/capture.html?paused=1&hud=0&scale=1' + (requireGPU ? '&thermal=webgpu' : ''));
  await page.waitForFunction(() => window.__slice?.ready);
  const paths = await page.evaluate(() => {
    const {flowBackend, wakeBackend, thermalBackend} = window.__slice;
    return {flowBackend, wakeBackend, thermalBackend};
  });
  console.log('Samples', samples, paths);
  if (requireGPU && Object.values(paths).some(v=>v!=='WebGPU')) throw Error('WebGPU capture unavailable');
  const frames = await page.evaluate(({fps, viewport}) => {
    const src = document.querySelector('#glCanvas');
    if (src.width !== viewport.width || src.height !== viewport.height) throw Error('Unexpected framebuffer size');
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d', {alpha: false});
    const gl = src.getContext('webgl2');
    window.captureFilmFrame = (i, count) => {
      for (let s = 0; s < count; ++s) {
        const offset = ((s + 0.5) / count - 0.5) * 0.58;
        window.__slice.filmSample((i + 0.5 + offset) / fps, s, count, 1);
        ctx.globalAlpha = 1 / (1 + s);
        ctx.drawImage(src, 0, 0);
      }
      if (gl.isContextLost() || gl.getError()) throw Error('GL error on frame ' + i);
      return out.toDataURL('image/jpeg', 0.99).split(',')[1];
    };
    return window.__slice.filmDuration * fps;
  }, {fps, viewport});
  const encoder = spawn('ffmpeg', [
    '-n', '-v', 'error', '-nostdin', '-f', 'image2pipe', '-framerate', String(fps),
    '-c:v', 'mjpeg', '-i', 'pipe:0', '-an',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:in_color_matrix=bt601,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '13', '-colorspace', 'bt709',
    '-color_trc', 'bt709', '-color_primaries', 'bt709', '-movflags', '+faststart', dest,
  ], {stdio: ['pipe', 'ignore', 'inherit']});
  const done = once(encoder, 'close');
  encoder.stdin.on('error', e => errors.push(e.message));
  const started = Date.now();
  try {
    for (let i = 0; i < frames; ++i) {
      const data = await page.evaluate(([i,n]) => window.captureFilmFrame(i,n), [i,samples]);
      if (errors.length || encoder.stdin.destroyed) throw Error(errors.join('\n') || 'Encoder closed');
      if (!encoder.stdin.write(Buffer.from(data, 'base64'))) await once(encoder.stdin, 'drain');
      if (i === 9 || (i+1) % 60 === 0) console.log(i+1, '/', frames, (Date.now()-started)/1000, 'seconds');
    }
  } finally {
    encoder.stdin.end();
    const [exit] = await done;
    if (exit !== 0) throw Error('ffmpeg failed with exit code ' + exit);
  }
} finally {
  clearTimeout(timeout);
  await browser.close();
}
