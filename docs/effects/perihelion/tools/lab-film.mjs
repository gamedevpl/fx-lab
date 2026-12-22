// CHANNEL=chrome PLAYWRIGHT_MODULE=... node tools/lab-film.mjs OUT.mp4 [FROM TO]
// CHANNEL=chrome PLAYWRIGHT_MODULE=... node tools/lab-film.mjs OUT_DIR --at T1,T2,...
// Records the FX Lab lesson itself, 60 frames per second. FROM, TO and T are edit
// times in seconds. A piece starts with a run-up, so it matches the whole film.
// SIZE=1920x1080 SHARPNESS=1 QUALITY=medium CRF=15 SOUND=file.wav BACKEND=webgl2
// POSE=x,y,z,yaw,pitch,fov keeps one fixed camera, to see how much the cloud itself grows.
// LESSON=folder renders another copy of docs/effects/perihelion for comparisons.
import { createReadStream, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const env = process.env, root = fileURLToPath(new URL('../../../', import.meta.url)), lesson = env.LESSON && path.resolve(env.LESSON);
const [,, out, a, b] = process.argv, [width, height] = (env.SIZE || '1920x1080').split('x').map(Number);
const still = a === '--at', size = width*height*4;
if (!out) throw new Error('Name an output');

const types = { '.js':'text/javascript', '.mjs':'text/javascript', '.html':'text/html', '.css':'text/css', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg', '.mp3':'audio/mpeg' };
let taken = null; // number of the last frame, in case it is sent twice
let take; // receives the raw pixels of one frame
const server = createServer(async (req, res) => {
  if (req.method === 'POST') { const parts = []; for await (const c of req) parts.push(c); const i = req.url.slice(7); if (i !== taken) { await take(Buffer.concat(parts)); taken = i; } return res.end(); }
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname), own = '/effects/perihelion/';
  const base = lesson && name.startsWith(own) ? lesson : root, file = path.join(base, base === root ? name : name.slice(own.length));
  if (name === '/favicon.ico') { res.statusCode = 204; return res.end(); }
  if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) { console.error('missing', name); res.statusCode = 404; return res.end(); }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream'); createReadStream(file).pipe(res);
});
server.keepAliveTimeout = 120000;
await new Promise(f => server.listen(0, '127.0.0.1', f));
const { cuts, cutAt, frameCount } = await import(new URL('../src/edit.js', import.meta.url));
const starts = cuts.map(c => Math.round(c.start*60)), warm = 24;

// Which frames to draw, and which of them to keep.
const plan = [];
if (still) for (const t of b.split(',').map(Number)) {
  const i = Math.round(t*60), first = Math.max(starts[cutAt(i/60)], i-warm);
  for (let k = first; k <= i; k++) plan.push({ i:k, fresh: k === first, keep: k === i });
} else {
  const from = Math.round((a ?? 0)*60), to = b === undefined ? frameCount : Math.round(b*60);
  const first = Math.max(starts[cutAt(from/60)], from-warm);
  for (let k = first; k < to; k++) plan.push({ i:k, fresh: k === first || starts.includes(k), keep: k >= from });
}
const kept = plan.filter(f => f.keep).length;
const raw = ['-v','error','-y','-f','rawvideo','-pix_fmt','rgba','-s',`${width}x${height}`];
const part = still ? null : `${out}.partial.mp4`;
if (still) mkdirSync(out, { recursive: true });
const colour = ['-vf','scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709'];
const video = still ? null : spawn('ffmpeg', [...raw,'-r','60','-i','-', ...(env.SOUND ? ['-i', env.SOUND] : []), ...colour,
  '-c:v','libx264','-preset',env.PRESET || 'medium','-crf',env.CRF || '15', ...(env.SOUND ? ['-c:a','aac','-b:a','320k'] : []), '-movflags','+faststart', part], { stdio:['pipe','inherit','inherit'] });
const done = video && new Promise((f, r) => video.on('close', c => c ? r(new Error(`ffmpeg ${c}`)) : f()));
done?.catch(() => {});

const browser = await chromium.launch({ headless: true, channel: env.CHANNEL, args: ['--mute-audio','--enable-unsafe-webgpu','--enable-gpu','--use-angle=metal','--js-flags=--expose-gc'] });
const guard = setTimeout(() => { console.error('Took too long'); process.exit(1); }, 60*60*1000), log = [];
let failed;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 }), problems = [];
  page.on('pageerror', e => problems.push(e.message)); page.on('console', m => m.type() === 'error' && problems.push(m.text().slice(0, 1500)));
  const site = `http://127.0.0.1:${server.address().port}`;
  await page.goto(site + '/effects/perihelion/live/blank.html');
  await page.evaluate(async ({ width, height, sharpness, quality, backend, pose }) => {
    document.body.innerHTML = '<section id="stage"><canvas id="c"></canvas><p id="hintLine"></p></section>';
    const { createPerihelionEffect } = await import('../index.js'), edit = await import('../src/edit.js');
    const canvas = document.getElementById('c'); canvas.width = width; canvas.height = height;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true });
    const nothing = () => {}, params = new URLSearchParams({ q: quality, ...(backend && { renderer: backend }) });
    const lab = await createPerihelionEffect(gl, { film: { sharpness }, params, isPaused: () => false, setPaused: nothing, setSplit: nothing,
      syncUrl: nothing, refit: nothing, followStep: nothing, audio: { getState: () => ({}) } });
    lab.setVisible(true); lab.enterStep(0); lab.resize(width, height); lab.setLanguage('pl');
    const sheet = new OffscreenCanvas(width, height), pen = sheet.getContext('2d', { willReadFrequently: true, alpha: false });
    const write = (text, y, px, weight, level, spacing = 0, left = null) => {
      if (level <= 0) return;
      pen.globalAlpha = level; pen.fillStyle = '#fff'; pen.textAlign = left === null ? 'center' : 'left'; pen.textBaseline = 'middle';
      pen.shadowColor = 'rgb(0 0 0 / .6)'; pen.shadowBlur = 3; pen.shadowOffsetY = 1;
      pen.letterSpacing = `${spacing}px`; pen.font = `${weight} ${px}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      pen.fillText(text, left ?? width/2+spacing/2, y); pen.globalAlpha = 1; pen.shadowColor = 'transparent';
    };
    const show = async i => {
      if (lab.showFrame) lab.showFrame(i); else lab.applyUrlParams(new URLSearchParams({ t: i/60 })); // an older copy
      for (let n = 0; n < 1500; n++) {
        if (pose) lab.applyUrlParams(new URLSearchParams({ cam: 'free', pose }));
        lab.render(width, height, {}, { enabled: false });
        const s = lab.getDebugState(); if (s.errors?.length) throw new Error(s.errors[0]);
        if (s.ready) return s;
        await new Promise(f => setTimeout(f));
      }
      throw new Error(`Frame ${i} never got ready: ${JSON.stringify(lab.getDebugState())}`);
    };
    const spent = window.spent = { draw: 0, read: 0, send: 0 };
    window.frame = async ({ i, fresh, keep }) => {
      const t0 = performance.now();
      const e = i/60, dark = e >= edit.pictureLength-1e-6;
      // The first frame of a shot settles before anybody sees it.
      let state = { e, shot: 'title' };
      if (!dark) for (let n = fresh && lab.showFrame ? 10 : 1; n > 0; n--) state = await show(i);
      spent.draw += performance.now()-t0;
      if (!keep) return null;
      pen.fillStyle = '#000'; pen.fillRect(0, 0, width, height);
      if (!dark) pen.drawImage(lab.picture || (document.querySelector('.peri-view').hidden ? canvas : document.querySelector('.peri-view')), 0, 0);
      const c = !dark && edit.captionAt(e), u = height/1080;
      if (c) write(c.text.replace('.', ','), 150*u, 34*u, 400, .92*c.level, 0, 132*u); // beside the cloud, never over it
      write('PERIHELION', height/2-17*u, 54*u, 500, edit.titleLevel(e), 17*u);
      if (edit.subtitleLevel) write('punkt najbliżej słońca', height/2+31*u, 21*u, 400, .8*edit.subtitleLevel(e));
      const t1 = performance.now(), pixels = pen.getImageData(0, 0, width, height).data, t2 = performance.now();
      for (let n = 0;; n++) {
        try { await fetch('/frame/' + i, { method: 'POST', body: new Blob([pixels]) }); break; } // a blob stays out of the debugger's log
        catch (error) { if (n > 3) throw error; await new Promise(f => setTimeout(f, 200)); }
      }
      if (i % 40 === 0) window.gc?.(); // sent blobs count against a quota until collected
      spent.read += t2-t1; spent.send += performance.now()-t2;
      return state;
    };
  }, { width, height, sharpness: +(env.SHARPNESS || 1), quality: env.QUALITY || 'medium', backend: env.BACKEND, pose: env.POSE });
  const begun = Date.now(); let count = 0;
  for (const f of plan) {
    take = async pixels => {
      if (pixels.length !== size) throw new Error(`Frame ${f.i} has ${pixels.length} bytes`);
      if (still) { const r = spawnSync('ffmpeg', [...raw,'-i','-','-frames:v','1', path.join(out, `${(f.i/60).toFixed(2).padStart(5, '0')}.png`)], { input: pixels, stdio: ['pipe','inherit','inherit'] }); if (r.status) throw new Error('ffmpeg'); }
      else if (!video.stdin.write(pixels)) await new Promise((ok, no) => { video.stdin.once('drain', ok); done.catch(no); });
    };
    const state = await page.evaluate(f => window.frame(f), f);
    if (problems.length) throw new Error(problems[0]);
    if (state) log.push({ i:f.i, p:state.p, tau:state.tau, shot:state.shot, lit:state.lit, ready:state.ready, backend: state.live ? 'webgpu' : 'webgl2', at:state.position?.map(v => +v.toFixed(3)) });
    if (++count % 600 === 0) console.log(`${count} of ${plan.length}, ${((Date.now()-begun)/count).toFixed(0)} ms a frame`);
  }
  if (env.TIMES) console.log(await page.evaluate(() => window.spent), 'ms in all');
  if (!still) {
    video.stdin.end(); await done;
    const found = Number(spawnSync('ffprobe', ['-v','error','-count_frames','-select_streams','v:0','-show_entries','stream=nb_read_frames','-of','csv=p=0', part]).stdout.toString().trim().replace(',', ''));
    if (found !== kept) throw new Error(`${found} frames in the file, ${kept} drawn`);
    renameSync(part, out);
  }
  if (env.LOG) writeFileSync(env.LOG, JSON.stringify(log));
} catch (e) { failed = e; }
clearTimeout(guard); server.close();
await Promise.race([browser.close(), new Promise(f => setTimeout(f, 5000))]);
if (failed) { video?.kill(); if (part) rmSync(part, { force: true }); console.error(failed); process.exit(1); }
console.log(still ? `${kept} stills` : `${out}: ${kept} frames`);
process.exit(0);
