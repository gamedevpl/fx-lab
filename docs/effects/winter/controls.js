import { clamp } from "../../src/gl-utils.js";
import { STEP } from "./squad.js";
import { trace } from "./solids.js";

const speeds=[1,.35,.1];
const labels={
  en:["Pan","Follow","Release","Pick a soldier","Speed","Step","Drag to pan (or right-drag anytime)","Select a soldier without firing","One simulation tick"],
  pl:["Przesuń","Śledź","Odłącz","Wskaż żołnierza","Tempo","Krok","Przeciągnij kadr (lub PPM w dowolnym trybie)","Wybierz żołnierza bez strzału","Jeden krok symulacji"],
};

function panCamera(cam,dx,dz){
  const cy=Math.cos(cam.yaw), sy=Math.sin(cam.yaw);
  cam.pan=clamp((cam.pan||0)+dx*cy+dz*sy,-19,19);
  cam.focusZ=clamp((cam.focusZ||0)-dx*sy+dz*cy,-17,17);
}

// Camera control belongs to this effect. The shared player still owns
// pause, default left-drag orbit, pinch, sound and the comparison divider.
export function fieldControls(){
  let mode="orbit",following=null,speed=0,steps=0,paused=false,manual=false;
  let drag,lang="en",panel,pause,home;
  function syncCursor(){
    const c=globalThis.document?.getElementById?.("c");
    if(!c) return;
    if(!panel){c.style.cursor="";return;}
    if(drag?.moved) c.style.cursor=drag.kind==="pan"?"move":"grabbing";
    else if(mode==="pick") c.style.cursor="crosshair";
    else if(mode==="pan") c.style.cursor="move";
    else c.style.cursor="";
  }
  function refresh(){
    syncCursor();
    if(!panel) return;
    const [pan,follow,release,pick,rate,step,panTip,followTip,stepTip]=labels[lang];
    const label=(key,name,hint,on)=>{
      const el=panel.querySelector('[data-field="'+key+'"]');
      el.textContent=name;el.title=hint;el.setAttribute("aria-label",hint);
      if(on!=null) el.setAttribute("aria-pressed",on);
      el.style.background=on?"var(--amber,#ffbf70)":"";
      el.style.color=on?"var(--ink,#101519)":"";
    };
    label("pan",pan,panTip+" (P)",mode==="pan");
    label("follow",following!=null?release+" #"+(following+1):mode==="pick"?pick:follow,
      (mode==="orbit" || mode==="pan"?followTip:release)+" (F)",mode==="pick" || following!=null);
    label("speed",speeds[speed].toLocaleString(lang)+"×",rate+" (T)",speed!==0);
    label("step",step,stepTip+" (.)");
  }
  function change(next){
    manual=true;drag=null;following=null;mode=next;
    refresh();
  }
  function command(key){
    if(key==="pan") change(mode==="pan"?"orbit":"pan");
    if(key==="follow") change(mode==="pick" || following!=null?"orbit":"pick");
    if(key==="speed"){speed=(speed+1)%speeds.length;refresh();}
    if(key==="step"){
      if(!paused) pause?.click();
      steps++;
    }
  }
  function visible(on){
    if(!globalThis.document?.getElementById) return;
    if(!on && panel){
      home.before(pause);
      home.remove();
      pause.style.display="";
      panel.remove();
      panel=null;
      drag=null;
      syncCursor();
    }
    const card=document.getElementById("card");
    if(!on || panel || !card) return;
    pause=document.getElementById("pauseBtn");
    if(!pause) return;
    home=document.createComment("pause");
    pause.before(home);
    panel=document.createElement("div");
    panel.id="winterTools";
    panel.className="row";
    panel.style.marginTop="6px";
    home.parentElement.after(panel);
    for(const key of ["pan","follow","speed","step"]){
      const button=document.createElement("button");
      button.type="button";button.dataset.field=key;
      button.addEventListener("click",()=>command(key));
      if(key==="step"){
        panel.append(pause);
        pause.style.display="inline-block";
      }
      panel.append(button);
    }
    refresh();
  }
  return {
    visible,command,
    language(value){lang=value==="pl"?"pl":"en";refresh();},
    reset(){mode="orbit";drag=null;speed=steps=0;following=null;manual=false;refresh();},
    setPaused(on){paused=on;},
    get automatic(){return !manual;},
    get rate(){return speeds[speed];},
    elapsed(dt,freeze){
      paused=freeze;
      const elapsed=steps?steps*STEP:freeze?0:dt*speeds[speed];
      steps=0;
      return elapsed;
    },
    debug:()=>({mode,following,rate:speeds[speed],paused}),
    key(ev){
      if(ev.ctrlKey || ev.metaKey || ev.altKey) return false;
      const key={KeyF:"follow",KeyP:"pan",KeyT:"speed",Period:"step"}[ev.code];
      if(ev.code==="Escape" && mode!=="orbit"){change("orbit");return true;}
      if(!key) return false;
      if(!ev.repeat || key==="step") command(key);
      return true;
    },
    down(x,y,ev){
      const btn=ev?.button??0, shift=!!ev?.shiftKey, alt=!!ev?.altKey;
      let kind=null, fireOnClick=false, cancelOnClick=false, threshold=3;
      if(btn===2){
        kind=mode==="pan"?"orbit":"pan";
        cancelOnClick=true;
      }else if(btn===1){
        kind=shift?"pan":"orbit";
        threshold=2;
      }else if(btn===0){
        if(alt){kind="orbit";threshold=2;}
        else if(shift){kind=mode==="pan"?"orbit":"pan";threshold=2;}
        else if(mode==="pan"){kind="pan";fireOnClick=true;threshold=6;}
      }
      if(!kind) return false;
      drag={kind,x,y,sx:x,sy:y,px:ev?.clientX,py:ev?.clientY,lx:ev?.clientX,ly:ev?.clientY,
        moved:false,fireOnClick,cancelOnClick,threshold};
      return true;
    },
    move(x,y,cam,frame,ev){
      if(!drag) return false;
      if(!drag.moved){
        const d=ev && typeof drag.px==="number"
          ? Math.hypot(ev.clientX-drag.px,ev.clientY-drag.py)
          : Math.hypot(x-drag.sx,y-drag.sy)*600;
        if(d<drag.threshold) return false;
        drag.moved=true;
      }
      manual=true;
      if(drag.kind==="pan"){
        if(following!=null){
          following=null;
          if(mode==="follow") mode="orbit";
          refresh();
        }
        const dx=(drag.x-x)*frame.half[0], dz=(y-drag.y)*frame.half[1]/Math.sin(cam.pitch);
        panCamera(cam,dx,dz);
        drag.x=x;drag.y=y;
      }else{
        if(ev && typeof drag.lx==="number"){
          const dx=ev.clientX-drag.lx, dy=ev.clientY-drag.ly;
          drag.lx=ev.clientX;drag.ly=ev.clientY;
          cam.yaw-=dx*.0065;
          cam.pitch=clamp(cam.pitch+dy*.0055,cam.minPitch??.24,cam.maxPitch??1.39);
        }else{
          cam.yaw-=(x-drag.x)*2.4;
          cam.pitch=clamp(cam.pitch-(y-drag.y)*1.4,cam.minPitch??.24,cam.maxPitch??1.39);
          drag.x=x;drag.y=y;
        }
      }
      syncCursor();
      return true;
    },
    up(cancelled=false){
      const prev=drag;
      drag=null;
      syncCursor();
      if(!prev || cancelled || prev.moved) return null;
      if(prev.fireOnClick) return "click";
      if(prev.cancelOnClick && mode!=="orbit") change("orbit");
      return null;
    },
    wheel(x,y,oldDist,newDist,cam,frame){
      manual=true;
      if(following!=null || oldDist<=0 || oldDist===newDist) return;
      const k=1-newDist/oldDist;
      panCamera(cam,x*frame.half[0]*k,-y*frame.half[1]*k/Math.sin(cam.pitch));
    },
    pinch(x0,y0,x1,y1,oldDist,newDist,cam,oldFrame,newFrame){
      manual=true;
      if(following!=null && Math.hypot(x1-x0,y1-y0)>.015){
        following=null;
        if(mode==="follow") mode="orbit";
        refresh();
      }
      if(following!=null) return;
      if(oldDist>0 && oldDist!==newDist){
        const k=1-newDist/oldDist;
        panCamera(cam,x0*oldFrame.half[0]*k,-y0*oldFrame.half[1]*k/Math.sin(cam.pitch));
      }
      panCamera(cam,(x0-x1)*newFrame.half[0],(y1-y0)*newFrame.half[1]/Math.sin(cam.pitch));
    },
    pick(battle,cam,frame,x,y,h){
      if(mode!=="pick") return false;
      if(!battle.targets.length) battle.build();
      const {target}=trace(frame,x,y,h,battle.targets,battle.floor);
      if(target?.type==="soldier"){
        mode="follow"; following=target.id;
        cam.dist=clamp(cam.dist,3,5.3);
        refresh();
      }
      return true;
    },
    track(cam,targets,offset){
      if(following==null) return;
      const model=targets.find(m=>m.type==="soldier" && m.id===following);
      if(!model){change("orbit");return;}
      const [x,y,z]=model.position;
      cam.pan=x-offset;cam.focusZ=z;
      cam.lookY=y-(model.fallen?0:.24);
    },
  };
}
