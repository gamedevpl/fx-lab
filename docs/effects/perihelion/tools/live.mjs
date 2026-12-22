// PLAYWRIGHT_MODULE=... node tools/live.mjs OUT_DIR SHOT T1,T2,... [grey] [quality] [WxH]
// Stills from the live page and the GPU time of each part, played at 60 frames per second.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const root = fileURLToPath(new URL('../../../', import.meta.url));
const [,, out, shot, times, grey = '', quality = 'medium', size = '1920x1080'] = process.argv, [width, height] = size.split('x').map(Number);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.CHANNEL, args: ['--mute-audio','--enable-unsafe-webgpu','--enable-gpu','--use-angle=metal','--enable-dawn-features=allow_unsafe_apis,disable_timestamp_query_conversion'] });
const guard = setTimeout(() => browser.close(), 5*60*1000);
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.route('**/*', r => { const u = new URL(r.request().url()), f = path.join(root, decodeURIComponent(u.pathname));
    return u.port === '55445' && f.startsWith(root) && existsSync(f) ? r.fulfill({ path: f }) : r.abort(); });
  page.on('pageerror', e => console.error('page:', e.message)); page.on('console', m => ['error','warning'].includes(m.type()) && console.error(m.text().slice(0, 900)));
  await page.goto('http://localhost:55445/effects/perihelion/live/blank.html');
  const result = await page.evaluate(async ({ shot, times, grey, quality, width, height, more, sharpness }) => {
    const { start, shots, filmPose } = await import('./index.js');
    const canvas = document.querySelector('canvas'); canvas.width = width; canvas.height = height;
    const demo = await start(canvas, { quality, sharpness }), s = shots.find(v => v.id === shot), pictures = [], rows = [];
    let next = 0;
    for (let i = 0; next < times.length; i++) {
      const at = i/60, pose = filmPose(s.start+at), tau = pose.lit ? pose.tau : 0;
      demo.frame({ tau, pose, grey, dt: 1/60, budget: 3, ...more });
      if (at >= times[next]-1e-6) {
        const blob = await new Promise(f => canvas.toBlob(f, 'image/jpeg', .95));
        pictures.push([at, tau, await new Promise(f => { const r = new FileReader(); r.onload = () => f(r.result); r.readAsDataURL(blob); })]); next++;
        rows.push(`${at.toFixed(2)} s, ${tau.toFixed(1)} s after: ` + Object.entries(demo.raw).map(([k, v]) => `${k} ${([...v].sort((a, b) => a-b)[v.length>>2] ?? 0).toFixed(1)}`).join('  ') + ` ms, ${demo.gas.steps} steps, gas ${(demo.gas.tau-tau).toFixed(2)} s ahead`);
      }
      await demo.device.queue.onSubmittedWorkDone(); await new Promise(f => setTimeout(f));
      if (demo.errors.length) return { rows: demo.errors.slice(0, 4), pictures };
    }
    return { rows, pictures };
  }, { shot, times: times.split(',').map(Number), grey: grey === 'grey' ? 1 : grey === 'count' ? 2 : 0, quality, width, height, more: JSON.parse(process.env.OPTS || '{}'), sharpness: +process.env.SHARPNESS || undefined });
  for (const [at,, url] of result.pictures) writeFileSync(path.join(out, `${shot}-${at.toFixed(2)}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
  console.log(result.rows.join('\n'));
} finally { clearTimeout(guard); await browser.close(); }
