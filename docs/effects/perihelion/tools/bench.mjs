// MARKS='[["road, fire",11.5]]' SIZE=1920x1080 node tools/bench.mjs   (PLAYWRIGHT_MODULE)
// Frame time of a shot, and how much of it goes away without each pass.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const root = fileURLToPath(new URL('../../', import.meta.url));
const [width, height] = (process.env.SIZE || '1920x1080').split('x').map(Number);
const browser = await chromium.launch({ headless: true, args: ['--mute-audio','--enable-gpu','--use-gl=angle','--use-angle=metal'] });
const guard = setTimeout(() => browser.close(), 6*60*1000);
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.route('**/*', r => { const u = new URL(r.request().url()), f = path.resolve(root, '.'+decodeURIComponent(u.pathname));
    return u.port === '55444' && f.startsWith(root) && existsSync(f) ? r.fulfill({ path: f }) : r.abort(); });
  page.on('pageerror', e => console.error(e.message));
  await page.goto('http://localhost:55444/perihelion/capture.html');
  await page.waitForFunction(() => window.film?.ready, null, { timeout: 240000 });
  const out = await page.evaluate(async ({ marks, parts }) => {
    const { gl, draw, renderer: r } = window.film, px = new Uint8Array(4), rows = [];
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const m = r.assets.meshes, k = n => Math.round(n/3000) + 'k';
    rows.push('triangles: hero trees ' + k(r.heroTrees.reduce((n, t) => n + [m.spruce0, m.spruce1, m.spruce2][t.variant].numIndices, 0)) + ' in ' + r.heroTrees.length +
      ', forest ' + k(r.valleyForest.numIndices*r.valleyForest.count) + ' in ' + r.valleyForest.count + ', terrain ' + k(r.terrain.numIndices) + ', carrier ' + k(m.apc.numIndices) +
      ', buildings ' + k(m.structSta.numIndices+m.structDyn.numIndices) + ', particles ' + r.particles.count);
    const count = r.valleyForest.count, hero = r.heroTrees, sky = r.volumetrics.renderSky, pr = r.particles.render, vol = r.volumetrics.renderVolumetrics;
    const off = {
      all() {}, 'no fire': () => { r.volumetrics.renderVolumetrics = () => {}; }, 'no sky': () => { r.volumetrics.renderSky = () => {}; },
      'no shadow': () => { r.flags.shadows = false; }, 'no particles': () => { r.particles.render = () => {}; },
      'no hero trees': () => { r.heroTrees = []; }, 'no forest': () => { r.valleyForest.count = 0; }, 'no lens': () => { window.noLens = true; },
    };
    const reset = () => { r.volumetrics.renderVolumetrics = vol; r.volumetrics.renderSky = sky; r.flags.shadows = true; r.particles.render = pr;
      r.heroTrees = hero; r.valleyForest.count = count; window.noLens = false; };
    for (const [name, p] of marks) {
      const best = {};
      // Interleave the variants, keep the fastest frames: other programs only ever add time.
      for (let round = 0; round < 6; round++) for (const part of parts) {
        off[part]();
        for (let i = 0; i < 9; i++) {
          const a = performance.now(); draw(p + (round*9+i)/240, { scale: .5 }); sync();
          if (i > 2) (best[part] ||= []).push(performance.now()-a);
        }
        reset();
        await new Promise(f => setTimeout(f, 4));
      }
      const v = k => best[k].sort((a, b) => a-b)[3];
      rows.push(name.padEnd(20) + parts.map(k => k === 'all' ? `whole ${v(k).toFixed(1)} ms` : `${k.slice(3)} ${(v('all')-v(k)).toFixed(1)}`).join(' | '));
    }
    return rows;
  }, { marks: JSON.parse(process.env.MARKS), parts: ['all','no fire','no sky','no shadow','no particles','no hero trees','no forest','no lens'] });
  console.log(out.join('\n'));
} finally { clearTimeout(guard); await browser.close(); }
