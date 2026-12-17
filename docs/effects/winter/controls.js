import { clamp } from "../../src/gl-utils.js";
import { STEP } from "./squad.js";
import { trace } from "./solids.js";

const speeds=[1,.35,.1];
const labels={
  en:["Pan","Follow","Release","Pick a soldier","Speed","Step","Drag to pan","Select a soldier without firing","One simulation tick"],
  pl:["Przesuń","Śledź","Odłącz","Wskaż żołnierza","Tempo","Krok","Przeciągnij kadr","Wybierz żołnierza bez strzału","Jeden krok symulacji"],
};

// Camera control belongs to this effect. The shared player still owns
// pause, orbit, pinch, sound and the comparison divider.
export function fieldControls(){
  let mode="orbit",following=null,speed=0,steps=0,paused=false,manual=false;
  let drag,lang="en",panel,pause,home;
  function refresh(){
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
    down(x,y){
      if(mode!=="pan") return false;
      drag={x,y};
      return true;
    },
    move(x,y,cam,frame){
      if(!drag) return;
      const dx=(drag.x-x)*frame.half[0], dz=(y-drag.y)*frame.half[1]/Math.sin(cam.pitch);
      cam.pan=clamp((cam.pan||0)+dx*Math.cos(cam.yaw)+dz*Math.sin(cam.yaw),-19,19);
      cam.focusZ=clamp((cam.focusZ||0)-dx*Math.sin(cam.yaw)+dz*Math.cos(cam.yaw),-17,17);
      drag={x,y};
    },
    up(){drag=null;},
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
