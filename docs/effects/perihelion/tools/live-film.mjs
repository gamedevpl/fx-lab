// PLAYWRIGHT_MODULE=... node tools/live-film.mjs OUT.mp4 SHOT FROM TO [quality] [WxH] [grey]
// Records the live view frame by frame at 60 per second.
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const [,, out, shot, from, to, quality = 'medium', size = '1920x1080', grey = ''] = process.argv, [width, height] = size.split('x').map(Number);
const browser = await chromium.launch({ headless: true, channel: process.env.CHANNEL, args: ['--mute-audio','--enable-unsafe-webgpu','--enable-gpu','--use-angle=metal'] });
const guard = setTimeout(() => browser.close(), 15*60*1000);
const video = spawn('ffmpeg', ['-v','error','-y','-f','image2pipe','-c:v','mjpeg','-r','60','-i','-','-c:v','libx264','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',out], { stdio:['pipe','inherit','inherit'] });
const done = new Promise((f, r) => video.on('close', c => c ? r(new Error(`ffmpeg ${c}`)) : f()));
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.route('**/*', r => { const u = new URL(r.request().url()), f = path.join(root, decodeURIComponent(u.pathname));
    return u.port === '55445' && f.startsWith(root) && existsSync(f) ? r.fulfill({ path: f }) : r.abort(); });
  page.on('pageerror', e => console.error('page:', e.message));
  await page.goto('http://localhost:55445/effects/perihelion/live/blank.html');
  await page.evaluate(async ({ shot, quality, width, height, sharpness }) => {
    const { start, shots, filmPose } = await import('./index.js');
    const canvas = document.querySelector('canvas'); canvas.width = width; canvas.height = height;
    const demo = await start(canvas, { quality, sharpness }), s = shots.find(v => v.id === shot);
    window.frame = async (i, grey, keep) => {
      const pose = filmPose(s.start+i/60), tau = pose.lit ? pose.tau : 0;
      demo.frame({ tau, pose, grey, dt: 1/60 });
      const blob = keep && await new Promise(f => canvas.toBlob(f, 'image/jpeg', .96));
      await demo.device.queue.onSubmittedWorkDone(); await new Promise(f => setTimeout(f));
      if (!keep) return '';
      return await new Promise(f => { const r = new FileReader(); r.onload = () => f(r.result.split(',')[1]); r.readAsDataURL(blob); });
    };
  }, { shot, quality, width, height, sharpness: +process.env.SHARPNESS || undefined });
  for (let i = 0; i < Math.round(+to*60); i++) {
    const data = await page.evaluate(([i, grey, keep]) => window.frame(i, grey, keep), [i, grey === 'grey', i >= +from*60]);
    if (data && !video.stdin.write(Buffer.from(data, 'base64'))) await new Promise(f => video.stdin.once('drain', f));
  }
  video.stdin.end(); await done;
} finally { clearTimeout(guard); await browser.close(); }
