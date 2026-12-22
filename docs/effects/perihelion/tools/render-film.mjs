// node tools/render-film.mjs OUT.mp4   (PLAYWRIGHT_MODULE, CHROME_PATH, SIZE, FPS, SHUTTER_SAMPLES=1|2|4)
// CUT="0-17.4,400-408" joins stretches of film time into one edit.
// VIEW="dx,dy,dz,turn" moves the camera in metres and radians.
// Every frame is drawn at its own film time, however long it takes.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../', import.meta.url));
const dest = process.argv[2];
if (!dest || existsSync(dest)) throw Error('Supply a new output file');
const [width, height] = (process.env.SIZE || '1920x1080').split('x').map(Number);
const fps = Number(process.env.FPS || 60), samples = Number(process.env.SHUTTER_SAMPLES || 4);
const cut = process.env.CUT?.split(',').map(s => s.split('-').map(Number));
const view = process.env.VIEW?.split(',').map(Number);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true,
  args: ['--mute-audio', '--enable-gpu', ...(process.platform === 'darwin' ? ['--use-gl=angle', '--use-angle=metal'] : [])] });
const guard = setTimeout(() => browser.close(), 50 * 60 * 1000);
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const origin = 'http://localhost:55444', errors = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (url.origin !== origin || !file.startsWith(root) || !existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin + '/perihelion/capture.html');
  await page.waitForFunction(() => window.film?.ready, null, { timeout: 240000 });
  const frames = await page.evaluate(({ fps, width, height, cut, view }) => {
    const film = window.film, out = document.createElement('canvas');
    out.width = width; out.height = height;
    const ctx = out.getContext('2d', { alpha: false });
    const parts = cut || [[0, film.duration]];
    const total = parts.reduce((n, [a, b]) => n + Math.round((b-a)*fps), 0);
    // Film time of a frame. The shutter never reaches across a cut.
    const at = (i, shutter) => {
      for (const [a, b] of parts) {
        const n = Math.round((b-a)*fps);
        if (i < n) return Math.min(b, Math.max(a, a + (i + .5 + shutter)/fps));
        i -= n;
      }
    };
    window.grab = (i, count) => {
      for (let s = 0; s < count; s++) {
        const shutter = ((s + .5) / count - .5) * .55;
        film.draw(at(i, shutter), { sample: s, count, scale: 1, quality: 2, view });
        ctx.globalAlpha = 1 / (1 + s);
        ctx.drawImage(film.canvas, 0, 0);
      }
      if (film.gl.isContextLost() || film.gl.getError()) throw Error('GL error on frame ' + i);
      return out.toDataURL('image/jpeg', .98).split(',')[1];
    };
    return total;
  }, { fps, width, height, cut, view });
  const encoder = spawn('ffmpeg', ['-n', '-v', 'error', '-nostdin', '-f', 'image2pipe', '-framerate', String(fps),
    '-c:v', 'mjpeg', '-i', 'pipe:0', '-an',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:in_color_matrix=bt601,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '15', '-colorspace', 'bt709', '-color_trc', 'bt709',
    '-color_primaries', 'bt709', '-movflags', '+faststart', dest], { stdio: ['pipe', 'ignore', 'inherit'] });
  const done = once(encoder, 'close');
  const started = Date.now();
  try {
    for (let i = 0; i < frames; i++) {
      const data = await page.evaluate(([i, n]) => window.grab(i, n), [i, samples]);
      if (errors.length) throw Error(errors.join('\n'));
      if (!encoder.stdin.write(Buffer.from(data, 'base64'))) await once(encoder.stdin, 'drain');
      if ((i + 1) % 240 === 0) console.log(i + 1, '/', frames, Math.round((Date.now() - started) / 1000), 's');
    }
  } finally {
    encoder.stdin.end();
    const [exit] = await done;
    if (exit) throw Error('ffmpeg exit ' + exit);
  }
} finally {
  clearTimeout(guard);
  await browser.close();
}
