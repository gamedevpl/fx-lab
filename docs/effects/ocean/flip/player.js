import { createSound } from "./sound.js?v=2";
import { ocean, realtime } from "./settings.js";
import { climates } from "./weather.js";
import { durationSteps, tank } from "./seed.js";
import { createOpenWave, createWave } from "./solve.js";
import { createOptics, createRenderer, oceanViews, views as labViews } from "./render.js";
import { createControls, step } from "./controls.js";

// FX Lab supplies the animation clock, scene lifetime, sound bus and URL.
// This canvas only exists while the FLIP renderer is available.
export async function createPlayer(device, {params,audio,setPaused,onRendererChange,onReplay}, failed) {
  const canvas=document.createElement("canvas");
  canvas.id="wave";
  canvas.hidden=true;
  const context=canvas.getContext("webgpu");
  const format=navigator.gpu.getPreferredCanvasFormat();
  context.configure({device,format,alphaMode:"opaque"});
  device.pushErrorScope("validation");
  const optics=createOptics(device,format);
  const wave=ocean ? createOpenWave(device) : createWave(device);
  const render=createRenderer(device,format,wave,optics);
  const error=await device.popErrorScope();
  if(error) throw error;

  const end=ocean ? Infinity : durationSteps;
  const speeds=[1,.5,.25,.125];
  const initialSpeed=Number(params.get("speed"));
  let speed=speeds.includes(initialSpeed) ? initialSpeed : 1;
  let carry=0;
  const director=params.get("director")==="1";
  let clean=params.get("clean")==="1",previousHud;
  let playing=director || !(params.has("frame") || matchMedia("(prefers-reduced-motion: reduce)").matches);
  let goal=Math.max(0,Math.min(end,1e8,parseInt(params.get("frame"),10)||0));
  // A paused URL may open several hundred steps after release. Drain the
  // queue between batches so a deep link cannot monopolise the GPU.
  const start=ocean ? wave.beginAt(goal) : 0;
  let tick=start, progress=-1;
  while(goal-tick>12) {
    const percent=Math.floor(100*(tick-start)/(goal-start));
    if(percent>=progress+5 || progress<0) {
      onReplay?.(percent);
      progress=percent;
    }
    const encoder=device.createCommandEncoder();
    if(ocean) {
      tick+=12;
      wave.seek(encoder,tick);
    } else {
      for(let i=0;i<12;i++) wave.step(encoder);
      tick+=12;
    }
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  }

  const views=ocean ? oceanViews : labViews;
  const names=ocean ? ["side","front","under","surface","swim","film","overhead"] : Object.keys(views);
  let view=Object.hasOwn(views,params.get("view")) ? params.get("view") : "side";
  let camera={...views[view]}, dirty=true, pending=0, elapsed=0;
  let climate=climates.includes(params.get("weather")) ? params.get("weather") : "auto";
  let tool=ocean && ["push","lift"].includes(params.get("tool")) ? params.get("tool") : "orbit";
  let stroke,pulse,lang="en",visible=false,first=true,stopped=false,mix,sequence=0;
  const pointers=new Map();
  const events=new AbortController();
  const controls=createControls(canvas,{select,choose,rate,advance,changeWeather});
  function refresh(sync=true) {
    if(tool==="orbit") delete canvas.dataset.brush;
    else canvas.dataset.brush=tool;
    controls.refresh(lang,view,tool,climate,speed);
    if(sync && visible) window.FXLAB.syncUrl();
  }
  function release() {
    pointers.clear();
    stroke=pulse=null;
  }
  function choose(key) {
    if(!ocean) return;
    release();
    tool=key;
    refresh();
    onRendererChange();
  }
  function select(key) {
    release();
    view=key;
    camera={...views[key]};
    dirty=true;
    refresh();
  }
  function changeWeather() {
    if(!ocean) return;
    climate=climates[(climates.indexOf(climate)+1)%climates.length];
    dirty=true;
    refresh();
  }
  function rate() {
    speed=speeds[(speeds.indexOf(speed)+1)%speeds.length];
    refresh();
  }
  function silence() {
    sequence++;
    mix?.silence();
  }
  function audible() {
    const {soundEnabled,unlocked}=audio.getState();
    return ocean && playing && visible && soundEnabled && unlocked && !document.hidden && !stopped;
  }
  function pause(paused) {
    playing=!paused;
    if(paused) silence();
    carry=elapsed=0;
    if(quality<1) resize();
    refresh();
  }
  function restart() {
    silence();
    release();
    if(!ocean) wave.reset();
    else if(tick===0) wave.current.clear();
    tick=goal=carry=0;
    dirty=true;
  }
  function advance() {
    if(tick===end) restart();
    goal=tick+1;
    setPaused(true);
    refresh();
  }
  function onKeyDown(event) {
    if(event.altKey || event.metaKey || event.ctrlKey) return false;
    switch(event.code) {
      case "ArrowRight": advance();break;
      case "KeyV": select(names[(names.indexOf(view)+1)%names.length]);break;
      case "KeyW": changeWeather();break;
      case "KeyF": if(!ocean)return false;choose({orbit:"push",push:"lift",lift:"orbit"}[tool]);break;
      case "Escape": if(tool==="orbit")return false;choose("orbit");break;
      case "KeyT": rate();break;
      case "KeyH":
        clean=document.body.classList.toggle("no-hud");
        refresh();
        break;
      default:return false;
    }
    return true;
  }
  function zoom(ratio) {
    camera.radius=Math.max(camera.swim ? 2.5 : 1.7,Math.min(10,camera.radius*ratio));
    dirty=true;
  }
  function point(e,sign) {
    const bounds=canvas.getBoundingClientRect();
    const strength=e.pointerType==="pen" ? .45+.75*e.pressure : 1;
    return [(e.clientX-bounds.left)/bounds.width,(e.clientY-bounds.top)/bounds.height,sign*strength];
  }
  if(ocean) canvas.oncontextmenu=e=>e.preventDefault();
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(!ocean) return;
    if(pointers.size>1) {stroke=pulse=null;return;}
    if(e.button!==0) return;
    if(tool==="orbit" && !e.shiftKey) return;
    const sign=tool==="lift" && !e.shiftKey ? -1 : 1;
    pulse=point(e,sign);
    stroke={id:e.pointerId,sign,point:pulse};
    dirty=true;
  };
  canvas.onpointerup=e=>{
    pointers.delete(e.pointerId);
    stroke=null;
  };
  canvas.onlostpointercapture=canvas.onpointercancel=e=>{
    if(!pointers.delete(e.pointerId))return;
    stroke=pulse=null;
  };
  window.addEventListener("blur",release,{signal:events.signal});
  canvas.onpointermove=e=>{
    const old=pointers.get(e.pointerId);
    if(!old) return;
    const dx=e.clientX-old[0],dy=e.clientY-old[1];
    if(stroke?.id===e.pointerId) {
      stroke.point=point(e,stroke.sign);
      pointers.set(e.pointerId,[e.clientX,e.clientY]);
      return;
    }
    if(pointers.size===2) {
      const other=[...pointers.keys()].find(id=>id!==e.pointerId);
      const [x,y]=pointers.get(other);
      zoom(Math.hypot(old[0]-x,old[1]-y)/Math.max(1,Math.hypot(e.clientX-x,e.clientY-y)));
    } else if(view==="slice") {
      zoom(Math.exp(dy*.005));
    } else {
      camera.yaw+=dx*.007;
      camera.pitch+=dy*.007;
      dirty=true;
    }
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
  };
  canvas.onwheel=e=>{
    e.preventDefault();
    zoom(Math.exp(e.deltaY*.001));
  };
  canvas.ondblclick=()=>{if(tool==="orbit")select(view);};
  // Retain every pressure step. Under sustained GPU load trade some
  // shading resolution for smoother motion, restoring it on pause.
  const floor=realtime ? .5 : .56;
  let quality=realtime && speed===1 ? .85 : 1;
  let slow=0, fast=0, breaking=false, lastBreak=realtime ? .5625 : .7;
  let latency=0;
  function resize() {
    const cap=Math.min(devicePixelRatio,Math.sqrt(1280*720/(innerWidth*innerHeight)));
    const scale=cap*(playing ? quality : 1);
    canvas.width=Math.max(1,Math.round(innerWidth*scale));
    canvas.height=Math.max(1,Math.round(innerHeight*scale));
    dirty=true;
  }
  function adapt(elapsed) {
    if(!ocean || !playing || !elapsed) return;
    const packet=wave.getPacket();
    const active=packet.age>=-.08 && packet.age<4.5;
    // Learn the affordable scale from one plunge to the next, starting
    // a few frames before release. Leave slow motion at full detail
    // whenever the measured frame times allow it.
    if(active!==breaking) {
      if(breaking && speed===1) lastBreak=quality;
      breaking=active;
      slow=fast=0;
      if(active && speed===1 && quality>lastBreak){
        quality=lastBreak;
        resize();
      }
    }
    // A mix of 16 ms and 33 ms frames can miss every third refresh.
    slow=elapsed>.0195 ? slow+1 : Math.max(0,slow-.06);
    fast=elapsed<.018 ? fast+1 : Math.max(0,fast-14);
    // At 720 × 405 only step down again under sustained load. Require
    // a longer stretch at refresh rate before reallocating the history.
    const reduce=slow>(realtime && quality<=.5625 ? 5 : 1.82);
    // At vsync a 9 ms and a 16 ms render appear equally fast. Check the
    // actual queue latency before enlarging the targets. Avoid allocating
    // a larger history just before the next breaker changes the workload.
    const room=!realtime || (latency<11 && (!breaking || latency<8) &&
      !(packet.age<0 && packet.age>-.85) && (!breaking || packet.age<3.8));
    if((reduce && quality>floor) || (!reduce && room && fast>(breaking ? 192 : realtime ? 90 : 30) && quality<1)) {
      quality=reduce ? Math.max(floor,quality-.15) : Math.min(1,quality+.15);
      fast=slow=0;
      resize();
    }
  }
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden){release();silence();elapsed=0;}
  },{signal:events.signal});
  const unsubscribe=audio.subscribe(()=>{ if(!audible()) silence(); });
  function draw(compare) {
    if(!visible || document.hidden || (!director && pending>=2)) return;
    canvas.classList.toggle("compare",compare);
    if(!director) adapt(elapsed);
    if(playing) {
      carry+=elapsed*speed/tank.dt;
      if(tick===end && carry>=1) restart();
      const steps=Math.floor(carry);
      goal=Math.min(end,tick+(director ? steps : Math.min(5,steps)));
      carry=Math.min(5,carry-(goal-tick));
    }
    elapsed=0;
    if(!dirty && goal===tick) return;
    if(audible() && !mix) mix=createSound(audio.getContext(),audio.getLessonBus());
    // A quick tap survives pointerup between frames. Hold pressure only
    // as simulation time advances, including single-step playback.
    const press=pulse ? [...pulse,1] : stroke && goal>tick ? [...stroke.point,0] : null;
    pulse=null;
    const encoder=device.createCommandEncoder();
    if(ocean) {
      wave.seek(encoder,goal);
      tick=goal;
    } else {
      while(tick<goal){wave.step(encoder);tick++;}
    }
    const sample=render(encoder,context.getCurrentTexture(),{
      ...camera,climate,press,meter:audible(),quality:playing ? quality : 1,
    });
    device.queue.submit([encoder.finish()]);
    if(sample) {
      const session=sequence;
      sample().then(data=>{
        if(session===sequence && audible()) mix.update(data);
      }).catch(error=>{if(!stopped) console.warn(error);});
    }
    pending++;
    const submitted=performance.now();
    device.queue.onSubmittedWorkDone().then(()=>{
      pending--;
      const duration=performance.now()-submitted;
      latency+=.12*(duration-latency);
    }).catch(failed);
    dirty=!!press && !playing;
    const sec=v=>(v*tank.dt).toFixed(2).replace(".",lang==="pl" ? "," : ".");
    controls.clock.textContent=sec(tick)+(ocean ? "" : " / "+sec(end))+" s";
  }

  return {
    step, resize, onKeyDown, pause, render:draw,
    badge:(ocean ? "WebGPU · FFT + FLIP 3D" : "WebGPU · FLIP 3D")+" · "+wave.count.toLocaleString("en"),
    toolsOpen:()=>tool!=="orbit",
    toggleTools:()=>choose(tool==="orbit" ? "push" : "orbit"),
    getDebugState:()=>({tick,view,tool,climate,speed,playing,particles:wave.count,quality:realtime ? "60" : "full"}),
    getUrlParams() {
      return {
        mode:ocean ? (playing ? null : "sea") : "lab",
        frame:playing ? null : goal,
        speed:speed===1 ? null : speed,
        view:view==="side" ? null : view,
        weather:climate==="auto" ? null : climate,
        tool:tool==="orbit" ? null : tool,
        quality:ocean && !realtime ? "full" : null,
        clean:clean ? 1 : null,
      };
    },
    setLanguage(value) {
      if(lang!==value) dirty=true;
      lang=value;
      refresh(false);
    },
    setVisible(on) {
      if(visible===on) return;
      visible=on;
      release();
      controls.setVisible(on);
      if(!on){
        silence();
        // A later click on the chapter strip must return to the visible lab.
        clean=false;
        document.body.classList.toggle("no-hud",previousHud);
        return;
      }
      previousHud=document.body.classList.contains("no-hud");
      if(first && !playing) setPaused(true);
      if(clean) document.body.classList.add("no-hud");
      first=false;
      playing=director || !audio.getState().paused;
      resize();
      refresh(false);
    },
    update(dt,paused) {
      if(!director && playing===paused) pause(paused);
      elapsed=director ? dt : Math.min(.09,elapsed+dt);
    },
    reset() {
      restart();
      select(view);
    },
    dispose() {
      stopped=true;
      if(visible) document.body.classList.toggle("no-hud",previousHud);
      release();
      silence();
      unsubscribe();
      events.abort();
      controls.dispose();
      context.unconfigure();
    },
  };
}
