// Observe clock changes on animation frames throughout an uninterrupted run.
// The counter measures the player's cadence, not display scanout.
import {writeFile} from "node:fs/promises";
import assert from "node:assert/strict";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const root=process.argv[2] || "http://127.0.0.1:8643/";
const action=process.env.OCEAN_INTERACT==="1";
const camera=process.env.OCEAN_VIEW || (action ? "overhead" : "film");
const url=new URL("ocean/?mode=sea&frame=0&weather=sunset&lang=en",root);
url.searchParams.set("view",camera);
url.searchParams.set("quality",process.env.OCEAN_QUALITY || "60");
const browser=await chromium.launch({channel:"chrome",headless:true});
try {
  const page=await browser.newPage({viewport:{width:1440,height:810}});
  const failures=[];
  page.on("pageerror",error=>failures.push(error.message));
  page.on("console",msg=>{if(msg.type()==="error")failures.push(msg.text());});
  await page.goto(url.href);
  await page.locator(".ocean-flight time").waitFor();
  assert.equal(await page.locator(".ocean-views [aria-pressed=true]").getAttribute("data-view"),camera);
  await page.keyboard.press("Control");
  await page.waitForFunction(()=>FXLAB.audio.getState().unlocked);
  await page.mouse.move(820,525);
  const measure=page.evaluate(async()=>{
    const canvas=document.querySelector("#wave"),clock=document.querySelector("time");
    const samples=[];
    let input="idle";
    canvas.addEventListener("pointerdown",e=>{input=e.shiftKey ? "press" : "orbit";});
    canvas.addEventListener("pointerup",()=>{input="idle";});
    const frame=()=>new Promise(requestAnimationFrame);
    const start=await frame();
    document.querySelector("#pauseBtn").click();
    // The first player callback establishes its clock origin.
    let now=await frame(),last=now,t=0;
    const origin=now;
    while(t<30 && now-start<48000) {
      now=await frame();
      const value=parseFloat(clock.textContent);
      if(t===value)continue;
      t=value;
      samples.push([t,now-origin,now-last,canvas.width,canvas.height,input]);
      last=now;
    }
    return samples;
  });
  if(action) {
    // Real pointer capture and wheel events via Playwright. Alternate
    // pressing, sweeping and orbiting without pausing playback.
    let active=true;
    measure.then(()=>{active=false;},()=>{active=false;});
    for(let i=0;active && i<24;i++){
      const sign=i%2 ? -1 : 1;
      await page.mouse.move(734+sign*116,480);
      await page.keyboard.down("Shift");
      await page.mouse.down();
      await page.waitForTimeout(380);
      for(let j=1;j<=24;j++){
        await page.mouse.move(734+sign*(116-10*j),480+Math.sin(j*.19)*78);
        await page.waitForTimeout(23);
      }
      await page.mouse.up();
      await page.keyboard.up("Shift");
      await page.mouse.down();
      await page.mouse.move(734-sign*36,402+43*sign,{steps:10});
      await page.mouse.up();
      await page.mouse.wheel(0,sign*106);
      await page.waitForTimeout(510);
    }
  }
  const samples=await measure;
  assert.deepEqual(failures,[]);
  assert.ok(samples.at(-1)?.[0]>=30,"Playback did not reach 30 s");
  if(action)for(const kind of ["press","orbit"])assert.ok(samples.some(s=>s[5]===kind),kind+" input missing");
  if(process.env.OCEAN_CSV) {
    const lines=samples.map(([t,elapsed,dt,w,h,input])=>[t,elapsed.toFixed(2),dt.toFixed(2),w,h,input].join(","));
    await writeFile(process.env.OCEAN_CSV,["time_s,elapsed_ms,interval_ms,width,height,input",...lines,""].join("\n"));
  }
  function stats(list){
    if(!list.length)return {frames:0,fps:0};
    const time=list.map(s=>s[2]).sort((a,b)=>a-b);
    const p=f=>+time[Math.ceil(time.length*f)-1].toFixed(2);
    return {frames:time.length,fps:+(time.length*1000/time.reduce((a,b)=>a+b,0)).toFixed(2),
      p95:p(.95),p99:p(.99),max:p(1),over25:time.filter(t=>t>25).length,
      width:[...new Set(list.map(s=>s[3]))].join("/")};
  }
  console.table(Array.from({length:30},(_,i)=>({second:i+1,...stats(samples.filter(s=>s[0]>i && s[0]<=i+1))})));
  console.log(camera,action ? "interactive" : "playback",stats(samples));
  if(action)for(const kind of ["press","orbit"])console.log(kind,stats(samples.filter(s=>s[5]===kind)));
} finally {await browser.close();}
