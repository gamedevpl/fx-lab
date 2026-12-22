// node tools/render-sound.mjs OUT.wav   (PLAYWRIGHT_MODULE, CHROME_PATH, CUT, VIEW as in render-film.mjs)
// Without CUT it plays the whole edit from src/edit.js, title included.
// Plays src/sound.js along the film clock and writes what the camera hears.
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = fileURLToPath(new URL('../../../', import.meta.url));
const dest = process.argv[2];
if (!dest || existsSync(dest)) throw Error('Supply a new output file');
const cut = process.env.CUT?.split(',').map(s => s.split('-').map(Number));
const view = process.env.VIEW?.split(',').map(Number);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, headless: true, args: ['--mute-audio'] });
const guard = setTimeout(() => browser.close(), 15 * 60 * 1000);
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  const origin = 'http://localhost:55444', problems = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/blank') return route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html>' });
    const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
    if (url.origin !== origin || !file.startsWith(root) || !existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => m.type() !== 'log' && problems.push(m.text()));
  await page.goto(origin + '/blank');
  const { left, right, took, blows, end } = await page.evaluate(async ({ cut, view }) => {
    const { Sound, loadTakes } = await import('/effects/perihelion/src/sound.js');
    const { filmPose } = await import('/effects/perihelion/src/film.js');
    const { carrierPosition } = await import('/effects/perihelion/src/carrier.js');
    const { duration, pictureLength, filmTime } = await import('/effects/perihelion/src/edit.js');
    const rate = 48000, step = 1/60, total = cut ? cut.reduce((n, [a, b]) => n + b - a, 0) : duration;
    const ctx = new OfflineAudioContext(2, Math.round(total*rate), rate);
    const sound = new Sound(ctx, ctx.destination, await loadTakes(ctx));
    const blow = sound.blow.bind(sound), blows = [];
    sound.blow = (...a) => { blows.push([+ctx.currentTime.toFixed(2), Math.round(a[1])]); blow(...a); };
    const at = t => {
      if (!cut) return filmTime(t);
      for (const [a, b] of cut) {
        if (t < b-a) return a+t;
        t -= b-a;
      }
      return cut.at(-1)[1];
    };
    const tick = () => {
      if (!cut && ctx.currentTime + 1e-4 >= pictureLength) { if (sound.last) sound.pause(); return; }
      const pose = filmPose(at(ctx.currentTime + 1e-4));
      if (view) {
        pose.yaw += view[3];
        pose.position = pose.position.map((v, i) => v + view[i]);
      }
      sound.update(pose, undefined, carrierPosition(pose));
    };
    tick();
    let failed = null;
    for (let i = 1; i*step < total - .01; i++) {
      ctx.suspend(i*step).then(() => {
        try { tick(); } catch (e) { failed ||= e; }
        ctx.resume();
      });
    }
    const from = performance.now(), out = await ctx.startRendering();
    if (failed) throw failed;
    const pack = ch => {
      const bytes = new Uint8Array(out.getChannelData(ch).buffer);
      let s = '';
      for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i+32768));
      return btoa(s);
    };
    return { left: pack(0), right: pack(1), took: (performance.now()-from)/1000, blows, end: Math.round((cut ? total : pictureLength)*rate) };
  }, { cut, view });
  if (problems.length) throw Error(problems.join('\n'));
  const [l, r] = [left, right].map(s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); });
  const head = Buffer.alloc(44), body = Buffer.alloc(l.length*4);
  head.write('RIFF', 0); head.writeUInt32LE(36 + body.length, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22); head.writeUInt32LE(48000, 24);
  head.writeUInt32LE(192000, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(body.length, 40);
  const seconds = Number(process.env.FADE ?? 2.2) * 48000;
  for (let i = 0; i < l.length; i++) {
    const k = Math.max(0, Math.min(1, (end-i)/Math.max(1, seconds))) * 32767;
    body.writeInt16LE(Math.round(Math.max(-1, Math.min(1, l[i]))*k), i*4);
    body.writeInt16LE(Math.round(Math.max(-1, Math.min(1, r[i]))*k), i*4+2);
  }
  writeFileSync(dest, Buffer.concat([head, body]));
  console.log((l.length/48000).toFixed(1), 's of sound in', took.toFixed(1), 's. Blows [edit time, metres]:', JSON.stringify(blows));
} finally {
  clearTimeout(guard);
  await browser.close();
}
