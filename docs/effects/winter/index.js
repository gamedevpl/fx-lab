import { fieldControls } from "./controls.js?v=2";
import {
  FULL_VS, linkPrograms, makeTex2D, hdrFormat, cameraBasisFromOrbit, mulberry32, lerp,
} from "../../src/gl-utils.js";
import { primitives, field, APC, terrain } from "./geometry.js";
import { createWinterAudio } from "./audio.js";
import { Battle } from "./battle.js";
import { scarMap, bootMap } from "./scars.js";
import { direct, aidCamera, aidHit, HIT, LENGTH } from "./sequence.js";
import { particles } from "./effects.js";
import { MESH_VS, FIELD_FS, DEPTH_FS, PUFF_VS, PUFF_FS, POST_FS } from "./shaders.js";

function basis(yaw,pitch) {
  const {right,up,fwd}=cameraBasisFromOrbit(yaw,pitch,1,0);
  return new Float32Array([...right,...up,...fwd.map(v=>-v)]);
}
export function cameraFrame(cam,w,h,offset=0) {
  const aspect=w/h, sy=cam.dist*.5/Math.min(1,aspect**.7);
  return {basis:basis(cam.yaw,cam.pitch),center:[offset+(cam.pan||0),cam.lookY,cam.focusZ||0],half:[sy*aspect,sy]};
}
function noiseMap(gl) {
  // Tileable fBm, fine grain and a directional derivative for billow lighting.
  const size=256, rng=mulberry32(153), data=new Uint8Array(size*size*4);
  const grid=Float32Array.from({length:size*size},rng);
  const at=(x,y,n)=>grid[(x&(n-1))+size*(y&(n-1))];
  const fade=t=>t*t*(3-2*t);
  for(let i=0;i<grid.length;i++) {
    let v=0;
    for(let n=8,amp=.48;n<=256;n*=2,amp*=.61){
      const x=(i%size)*n/size,y=(i>>8)*n/size,a=x|0,b=y|0,f=fade(x-a);
      v+=amp*(lerp(lerp(at(a,b,n),at(a+1,b,n),f),lerp(at(a,b+1,n),at(a+1,b+1,n),f),fade(y-b))-.5);
    }
    data[4*i]=Math.min(255,Math.max(0,128+v*310));
    data[4*i+1]=grid[i]*255;
    data[4*i+3]=255;
  }
  for(let i=0;i<grid.length;i++) {
    const j=((i+256)&0xff00)|((i-1)&255);
    data[4*i+2]=Math.min(255,Math.max(0,127+4*(data[4*i]-data[4*j])));
  }
  const tex=makeTex2D(gl,size,size,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,gl.LINEAR,data,gl.REPEAT);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  return tex;
}

// Tileable 3D density, plus its slope toward the sun. The view can orbit
// without the billows turning with the camera. Bake the octaves only once.
function turbulence(gl){
  const n=64, count=n*n*n, rng=mulberry32(141);
  const density=new Float32Array(count);
  const data=new Uint8Array(count*2), fade=t=>t*t*(3-2*t);
  for(let m=4,amp=.62;m<=n;m*=2,amp*=.58){
    const mask=m-1, values=Float32Array.from({length:m**3},rng);
    const at=(x,y,z)=>values[(x&mask)+m*((y&mask)+m*(z&mask))];
    for(let i=0;i<count;i++){
      const a=(i&63)*m/n, b=((i>>6)&63)*m/n, c=(i>>12)*m/n;
      const x=a|0,y=b|0,z=c|0,u=fade(a-x),v=fade(b-y),w=fade(c-z);
      const slice=k=>lerp(lerp(at(x,y,k),at(x+1,y,k),u),lerp(at(x,y+1,k),at(x+1,y+1,k),u),v);
      density[i]+=amp*(lerp(slice(z),slice(z+1),w)-.5);
    }
  }
  for(let i=0;i<count;i++){
    const up=((i-2)&63)|((i+64)&4032)|((i-4096)&258048);
    data[2*i]=Math.max(0,Math.min(255,128+density[i]*299));
    data[2*i+1]=Math.max(0,Math.min(255,128+(density[i]-density[up])*524));
  }
  const tex=gl.createTexture(), target=gl.TEXTURE_3D;
  gl.bindTexture(target,tex);
  gl.texImage3D(target,0,gl.RG8,n,n,n,0,gl.RG,gl.UNSIGNED_BYTE,data);
  gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.bindTexture(target,null);
  return tex;
}

function renderer(gl,ground,fixed,controls) {
  let revision=-1, lastScenery;
  const hdr=hdrFormat(gl);
  const programs=linkPrograms(gl,[[MESH_VS,DEPTH_FS],[MESH_VS,FIELD_FS],[PUFF_VS,PUFF_FS],[FULL_VS,POST_FS]]);
  const [shadow,scene,clouds,post]=programs.map(program=>{
    const loc={program};
    for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
      const name=gl.getActiveUniform(program,i).name.replace("[0]","");
      loc[name]=gl.getUniformLocation(program,name);
    }
    return loc;
  });
  const bind=(unit,texture)=>{
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.bindTexture(gl.TEXTURE_2D,texture);
  };
  gl.activeTexture(gl.TEXTURE0);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  const scars=scarMap(gl), boots=bootMap(gl), noise=noiseMap(gl), volume=turbulence(gl), shadowSize=2048;
  function target(w,h,depthOnly) {
    const fbo=gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    const depth=makeTex2D(gl,w,h,gl.DEPTH_COMPONENT24,gl.DEPTH_COMPONENT,gl.UNSIGNED_INT,depthOnly?gl.LINEAR:gl.NEAREST);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,depth,0);
    let color;
    if(depthOnly){
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
      gl.drawBuffers([gl.NONE]);
      gl.readBuffer(gl.NONE);
    } else {
      color=makeTex2D(gl,w,h,hdr.internalFmt,hdr.fmt,hdr.type,gl.LINEAR);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,color,0);
    }
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw new Error("Incomplete Winter Front framebuffer");
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    return {fbo,color,depth,w,h};
  }
  const sunMap=target(shadowSize,shadowSize,true);
  const sun={basis:basis(-1.96,.565),center:[0,0,0],half:[21,21]};
  let frame, staticMap;
  function releaseFrame(all=false){
    if(frame){
      gl.deleteFramebuffer(frame.fbo);
      gl.deleteTexture(frame.color);
      gl.deleteTexture(frame.depth);
      frame=null;
    }
    if(all && staticMap){
      gl.deleteTexture(staticMap.depth);
      gl.deleteFramebuffer(staticMap.fbo);
      staticMap=null;
    }
  }
  function attrib(i,n,stride,offset,divisor) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i,n,gl.FLOAT,false,stride*4,offset*4);
    gl.vertexAttribDivisor(i,divisor);
  }
  function buffer(type,data) {
    const b=gl.createBuffer();
    gl.bindBuffer(type,b);
    gl.bufferData(type,data,gl.STATIC_DRAW);
    return b;
  }
  const geometry={};
  gl.bindVertexArray(null);
  for(const [name,{vertices,indices}] of Object.entries(primitives(ground))){
    geometry[name]={
      verts:buffer(gl.ARRAY_BUFFER,new Float32Array(vertices)),
      tris:buffer(gl.ELEMENT_ARRAY_BUFFER,new Uint32Array(indices)), count:indices.length,
    };
  }
  function instances() {
    const groups=[];
    for(const [shape,g] of Object.entries(geometry)){
      const vao=gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,g.verts);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.tris);
      attrib(0,3,6,0,0); attrib(1,3,6,3,0);
      const stream=buffer(gl.ARRAY_BUFFER,new Float32Array());
      for(let i=0;i<4;i++) attrib(i+2,4,16,i*4,1);
      groups.push({shape,vao,stream,count:g.count,n:0});
    }
    return groups;
  }
  const world=instances(), moving=instances();
  const puffVAO=gl.createVertexArray(), puffData=gl.createBuffer();
  gl.bindVertexArray(puffVAO);
  gl.bindBuffer(gl.ARRAY_BUFFER,puffData);
  attrib(0,4,10,0,1); attrib(1,4,10,4,1); attrib(2,2,10,8,1);
  gl.bindVertexArray(null);

  function view(p,cam) {
    gl.useProgram(p.program);
    gl.uniformMatrix3fv(p.uBasis,false,cam.basis);
    gl.uniform3fv(p.uCenter,cam.center);
    gl.uniform2fv(p.uHalf,cam.half);
  }
  function draw(groups) {
    for(const g of groups) if(g.n){
      gl.bindVertexArray(g.vao);
      gl.drawElementsInstanced(gl.TRIANGLES,g.count,gl.UNSIGNED_INT,0,g.n);
    }
  }
  function upload(groups,data,usage){
    for(const g of groups){
      const list=data[g.shape];
      g.n=list?list.length/16:0;
      if(g.n){
        gl.bindBuffer(gl.ARRAY_BUFFER,g.stream);
        gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(list),usage);
      }
    }
  }
  function render(w,h,st,split,cam,battle,sound){
    if(w!==frame?.w || h!==frame?.h) {releaseFrame();frame=target(w,h,false);}
    const {mesh,state,lookouts,walkers,events,scenery}=battle.build();
    if(revision!==ground.revision || scenery!==lastScenery){
      if(revision!==ground.revision){
        gl.bindBuffer(gl.ARRAY_BUFFER,geometry.ground.verts);
        gl.bufferSubData(gl.ARRAY_BUFFER,0,ground.vertices);
        revision=ground.revision;
      }
      if(scenery!==lastScenery){
        upload(world,{...fixed,...scenery},gl.STATIC_DRAW);
        lastScenery=scenery;
      }
      if(staticMap){
        gl.deleteTexture(staticMap.depth);
        gl.deleteFramebuffer(staticMap.fbo);
        staticMap=null;
      }
    }
    controls.track(cam,battle.targets,state.offset);
    const camera=cameraFrame(cam,w,h,state.offset), time=battle.time;
    sound.frame(camera,time,state,lookouts,walkers,st.stage,battle.script && !battle.interactive,events);
    const fx=particles(mesh,events,time,camera,state,lookouts,battle.marks);
    const {stream,lightData,markData,cloudData,damaged}=fx;
    upload(moving,mesh.data,gl.STREAM_DRAW);
    const compare=[split.enabled?split.pos*w:0,st.compareLeft,st.stage];
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(gl.LESS);
    gl.clearDepth(1);
    if(st.stage>=2){
      gl.viewport(0,0,shadowSize,shadowSize);
      view(shadow,sun);
      // The stationary light only needs to see the static landscape once.
      if(!staticMap){
        staticMap=target(shadowSize,shadowSize,true);
        gl.bindFramebuffer(gl.FRAMEBUFFER,staticMap.fbo);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        draw(world);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER,staticMap.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER,sunMap.fbo);
      gl.blitFramebuffer(0,0,shadowSize,shadowSize,0,0,shadowSize,shadowSize,gl.DEPTH_BUFFER_BIT,gl.NEAREST);
      draw(moving);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,frame.fbo);
    gl.viewport(0,0,w,h);
    gl.clearColor(.82,.87,.94,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    view(scene,camera);
    gl.uniform3fv(scene.uSplit,compare);
    gl.uniformMatrix3fv(scene.uSun,false,sun.basis);
    gl.uniform3f(scene.uAPC,state.x,1-state.sections.size/8,APC[2]);
    gl.uniform4fv(scene.uLights,lightData);
    gl.uniform4fv(scene.uMarks,markData);
    gl.uniform4fv(scene.uPlumes,cloudData);
    gl.uniform1f(scene.uDamage,damaged);
    bind(0,noise); bind(1,sunMap.depth); bind(2,scars);
    gl.activeTexture(gl.TEXTURE4);
    boots(battle.footsteps);
    gl.uniform1i(scene.uBoots,4);
    gl.uniform1i(scene.uScars,2);
    gl.uniform1i(scene.uNoise,0);
    gl.uniform1i(scene.uShadow,1);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D,volume);
    gl.uniform1i(scene.uVolume,3);
    draw(world); draw(moving);
    gl.disable(gl.CULL_FACE);
    if(st.stage>=3 || battle.interactive) {
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      // Keep the remaining solid surface coverage for contact shadows.
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ZERO,gl.ONE_MINUS_SRC_ALPHA);
      view(clouds,camera);
      gl.uniform3fv(clouds.uSplit,battle.interactive && st.stage<3?[0,5,5]:compare);
      gl.uniform1i(clouds.uVolume,3);
      gl.uniform1i(clouds.uNoise,0);
      gl.uniform1f(clouds.uTime,time);
      gl.bindVertexArray(puffVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER,puffData);
      gl.bufferData(gl.ARRAY_BUFFER,stream,gl.STREAM_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,stream.length/10);
      gl.disable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(true);
    }
    gl.bindTexture(gl.TEXTURE_3D,null);
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.useProgram(post.program);
    bind(0,frame.color); bind(1,frame.depth);
    gl.uniform1i(post.uImage,0);
    gl.uniform1i(post.uDepth,1);
    gl.uniform2f(post.uPx,1/w,1/h);
    gl.uniform1f(post.uMetres,2*camera.half[1]/h);
    gl.uniform3fv(post.uSplit,compare);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    bind(4,null); bind(2,null); bind(1,null); bind(0,null);
  }
  return {render,releaseFrame};
}

export function createWinterEffect(gl,{audio}={}) {
  const sound=createWinterAudio(audio), controls=fieldControls();
  const ground=terrain(), {fixed,props}=field();
  const battle=new Battle(ground,props), gpu=renderer(gl,ground,fixed,controls);
  const reduced=globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  let stage=7, freePlay=false, close=false, aid=false, held=0, repeated=false;
  let aidTake=false;
  function restart(cam){
    aidTake=aid;
    if(freePlay) return playground(cam);
    if(aid){
      battle.reset(aidHit-.6,false);
      aidCamera(cam,battle.time);
      return;
    }
    battle.reset(close?5.4:.59,stage>=3);
    if(close) direct(cam,battle.time,true);
  }
  function playground(cam) {
    battle.reset(8.45,false);
    battle.takeover=battle.time;
    Object.assign(cam,{yaw:.33,pitch:.91,dist:17.65,lookY:.93,pan:-.61,focusZ:-.48});
  }
  return {
    id:"winter", maxPixels:1450000, disableDblClickReset:true, supportsSecondaryButtons:true,
    defaultCamera:{yaw:.41,pitch:.68,dist:13.6,lookY:1.52,minPitch:.24,maxPitch:1.39,minDist:3,maxDist:32,autoOrbitSpeed:reduced?0:1},
    stepAutoOrbit(cam,dt){
      if(!controls.automatic) return;
      const t=battle.time+dt*controls.rate;
      if(aid && aidTake) aidCamera(cam,t);
      else if(!battle.interactive) direct(cam,t%LENGTH,close);
    },
    getTechBadge(){return "WebGL2 · RTS VFX";},
    getDebugState(){return {...battle.debug(),audio:sound.debug(),camera:controls.debug()};},
    enterStep(i){
      held=0;
      if(!aid && !battle.interactive && (stage>=3)!==(i>=3)){
        sound.reset();
        battle.reset(battle.time,i>=3);
      }
      stage=i;
    },
    onReset(cam){controls.reset();sound.reset();repeated=false;held=0;restart(cam);},
    getUrlParams(){return freePlay?{shot:"play"}:close?{shot:"detail"}:aid?{shot:"aid"}:{};},
    applyUrlParams(params,cam){
      freePlay=params.get("shot")==="play";
      close=params.get("shot")==="detail";
      aid=params.get("shot")==="aid";
      if(freePlay || close || aid) return restart(cam);
      const start={ramp:4.02,react:7.08,hit:HIT-.84,wreck:17.3}[params.get("shot")];
      if(typeof start==="number"){
        battle.reset(start,stage>=3);
        direct(cam,start);
      }
    },
    onKeyDown(ev){return controls.key(ev);},
    onPause(on){controls.setPaused(on);},
    setLanguage(value){controls.language(value);},
    onPointerDown(x,y,w,h,st,cam,id,ev){return controls.down(x,y,ev);},
    onPointerMove(x,y,w,h,st,cam,ev){return controls.move(x,y,cam,cameraFrame(cam,w,h),ev);},
    onPointerUp(id,cancelled){return controls.up(cancelled);},
    onWheel(x,y,oldDist,newDist,w,h,cam){controls.wheel(x,y,oldDist,newDist,cam,cameraFrame({...cam,dist:oldDist},w,h));},
    onPinch(x0,y0,x1,y1,oldDist,newDist,w,h,cam){
      controls.pinch(x0,y0,x1,y1,oldDist,newDist,cam,cameraFrame({...cam,dist:oldDist},w,h),cameraFrame(cam,w,h));
    },
    setVisible(on){controls.visible(on);held=0;sound.setVisible(on);if(!on) gpu.releaseFrame(true);},
    setActionHeld(id,on){
      if(on) repeated=false;
      held=id==="blast" && on ? .42:0;
    },
    onCanvasClick(x,y,w,h,st,cam){
      const frame=cameraFrame(cam,w,h,battle.state().offset);
      if(controls.pick(battle,cam,frame,x,y,h)) return;
      aidTake=false;
      battle.click(frame,x,y,h);
      sound.impact(battle.lastImpact);
    },
    triggerAction(){
      // Releasing a held button also sends a click.
      if(!repeated){
        aidTake=false;
        battle.hitVehicle();
        sound.impact(battle.lastImpact);
      }
      repeated=false;
    },
    update(dt,paused){
      dt=controls.elapsed(dt,paused);
      if(dt<=0) return;
      if(!paused && held>0 && battle.sections.size<8){
        held-=dt;
        if(held<=0){
          aidTake=false;
          battle.hitVehicle();
          sound.impact(battle.lastImpact);
          held=.36;
          repeated=true;
        }
      }
      const serial=battle.serial, before=battle.time;
      if(aid && !battle.interactive && before<aidHit && before+dt>=aidHit){
        battle.advance(aidHit-before,sound.landing);
        dt-=aidHit-before;
        if(stage>=3) battle.fire(null,[-7.75,0,-1.47]);
      }
      battle.advance(dt,sound.landing);
      const wrapped=battle.time<before;
      if(wrapped) sound.reset();
      if((battle.serial>serial || wrapped) && battle.lastImpact) sound.impact(battle.lastImpact);
    },
    render(w,h,st,split,cam){gpu.render(w,h,st,split,cam,battle,sound);},
  };
}
