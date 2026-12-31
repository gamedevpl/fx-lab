import { FULL_VS, linkPrograms } from "../../src/gl-utils.js";
import { interpolate, reference, project, discs } from "./shaders.js?v=4";
import { SIZE_ONLY } from "./lesson.js?v=4";

async function load(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error("Missing slalom atlas " + path);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
}

// Track rows contain the crop centre and accumulated background travel.
// A point on the piste keeps the same ID while the camera follows the skier.
export function motionAt({ camera,torso },frame) {
  const a = Math.floor(frame), b = Math.min(63,a+1), f = frame-a;
  const lerp = (rows,k) => rows[a][k] + (rows[b][k]-rows[a][k])*f;
  const centre = [0,1].map(k => lerp(camera,k));
  const travel = [2,3].map(k => lerp(camera,k));
  const pan = centre.map((n,k) => camera[0][k]+travel[k]-n);
  const offset = i => centre.map((n,k) => n+camera[i][k+2]-travel[k]);
  const skier = [0,1].map(k => lerp(torso,k));
  return { a,b,f,centre,pan,offsetA:offset(a),offsetB:offset(b),skier };
}

export async function makeRenderer(gl) {
  const [metadata, ...images] = await Promise.all([
    fetch(new URL("pan.json", import.meta.url)).then(response => response.json()),
    ...[0,1,2,3].map(n => load(`colour-${n}.webp`)),
    ...[0,1,2,3].map(n => load(`depth-${n}.png`)), load("velocity.png"),
    ...[0,1,2,3].map(n => load(`piste-${n}.webp`)), load("gates.webp"),
  ]);
  const { gates } = metadata;
  const [pose, source, points] = linkPrograms(gl, [
    [FULL_VS, interpolate], [FULL_VS, reference], [project, discs],
  ]).map(program => {
    const uniforms = {};
    for (let i=0; i<gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(program, i);
      uniforms[name] = gl.getUniformLocation(program, name);
    }
    return { program, ...uniforms };
  });
  const vao = gl.createVertexArray();
  const target = gl.TEXTURE_2D;
  function makeTexture(image, nearest = false) {
    const tex = gl.createTexture();
    gl.bindTexture(target,tex);
    for (const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(target,axis,gl.CLAMP_TO_EDGE);
    for (const mode of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target,mode,nearest ? gl.NEAREST : gl.LINEAR);
    if (image) {
      gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      image.close();
    } else gl.texStorage2D(target,1,gl.RGBA8,512,288);
    return tex;
  }
  gl.activeTexture(gl.TEXTURE0);
  const maps = images.map((image,i) => makeTexture(image, i>=4 && i<8));
  const frame = makeTexture();
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,target,frame,0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw new Error("RGB-D framebuffer incomplete");
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  function bind(unit, texture, uniform) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target,texture);
    gl.uniform1i(uniform,unit);
  }
  let previous = -1;
  function interpolateFrame(position) {
    if (position === previous) return;
    previous = position;
    const a = Math.floor(position/16);
    const b = Math.min(3, Math.floor((position+1)/16));
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.viewport(0,0,512,288);
    gl.useProgram(pose.program);
    bind(0,maps[a],pose.rgbA);
    bind(1,maps[b],pose.rgbB);
    bind(2,maps[4+a],pose.depthA);
    bind(3,maps[4+b],pose.depthB);
    bind(4,maps[8],pose.velocity);
    gl.uniform1f(pose.frame,position);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
  }
  const compact = matchMedia("(max-width: 780px)");
  return function draw(w,h,stage,split,state) {
    const hud = !document.body.classList.contains("no-hud");
    const small = compact.matches && hud;
    const x = w * ((small || !hud || split.enabled) ? .5 : .615);
    const y = h * (small ? .363 : hud ? .46 : .5);
    const zoom = Math.min(h/(small?385:295), w/332) / state.dist;
    const spacing = Math.max(2.25,3/zoom);
    function use(pass) {
      gl.useProgram(pass.program);
      bind(0,frame,pass.pose);
      gl.uniform2f(pass.viewport,w,h);
      gl.uniform2f(pass.centre,x,y);
      gl.uniform1f(pass.zoom,zoom);
    }
    gl.bindVertexArray(vao);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.colorMask(true,true,true,true);
    for (let i=0;i<5;i++) gl.bindSampler(i,null);
    interpolateFrame(state.frame);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.viewport(0,0,w,h);
    gl.depthMask(true);
    gl.clearDepth(1);
    gl.clearColor(.012,.024,.044,1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const divider = split.enabled ? Math.round(split.pos*w) : 0;
    gl.enable(gl.SCISSOR_TEST);
    if (stage < SIZE_ONLY || divider) {
      use(source);
      if (divider) {
        gl.scissor(0,0,divider,h);
        gl.uniform1i(source.stage,0);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      }
      if (stage < SIZE_ONLY) {
        gl.scissor(divider,0,w-divider,h);
        gl.uniform1i(source.stage,stage);
        gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      }
    }
    if (stage >= SIZE_ONLY) {
      gl.scissor(divider,0,w-divider,h);
      use(points);
      const { a,b,f,centre,pan,offsetA,offsetB,skier } = motionAt(metadata,state.frame);
      const mix = (x,y) => x+(y-x)*f;
      bind(1,maps[9+Math.floor(a/16)],points.pisteA);
      bind(2,maps[9+Math.floor(b/16)],points.pisteB);
      bind(3,maps[13],points.gates);
      gl.uniform2fv(points.offsetA,offsetA);
      gl.uniform2fv(points.offsetB,offsetB);
      gl.uniform2f(points.angles,state.yaw,state.pitch);
      gl.uniform1f(points.frame,state.frame);
      gl.uniform1f(points.spacing,spacing);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      function cloud(layer,origin,left,right,top,bottom) {
        gl.uniform2fv(points.pan,origin);
        const col = Math.floor((left-origin[0])/spacing)-1;
        const row = Math.floor((top-origin[1])/spacing)-1;
        const cols = Math.ceil((right-origin[0])/spacing)-col+2;
        const rows = Math.ceil((bottom-origin[1])/spacing)-row+2;
        gl.uniform2f(points.firstCell,col,row);
        gl.uniform1i(points.cols,cols);
        gl.uniform1i(points.layer,layer);
        gl.drawArrays(gl.POINTS,0,cols*rows);
      }
      // Keep gaps in front of the skier empty when sampling sparsely.
      // Write depth only from the same projected points, never a silhouette image.
      if (state.size<1 || state.density<1) {
        gl.colorMask(false,false,false,false);
        gl.uniform1i(points.depthOnly,1);
        gl.uniform1f(points.size,1);
        gl.uniform1f(points.density,1);
        cloud(1,skier,-256,256,-144,144);
        gl.colorMask(true,true,true,true);
      }
      gl.uniform1i(points.depthOnly,0);
      gl.uniform1f(points.size,state.size);
      gl.uniform1f(points.density,state.density);
      const c = Math.cos(state.yaw), shift = 106*Math.abs(Math.sin(state.yaw));
      const left = ((divider-x)/zoom-shift)/c, right = ((w-x)/zoom+shift)/c;
      const tilt = Math.abs(Math.sin(state.pitch))*(Math.max(-left,right)*Math.abs(Math.sin(state.yaw))+106);
      cloud(0,pan,left,right,(-y/zoom-tilt)/Math.cos(state.pitch),((h-y)/zoom+tilt)/Math.cos(state.pitch));
      cloud(1,skier,-256,256,-144,144);
      gl.uniform1i(points.layer,2);
      gl.uniform2f(points.firstCell,0,0);
      for (let j=0;j<gates.length;j++) {
        const cur = gates[j];
        if (cur[0]!==a) continue;
        const next = gates[j+1]?.[0]===b ? j+1 : j;
        const [,top,mid,foot,y0,y1,width] = cur.map((n,k) => mix(n,gates[next][k]));
        const columns = Math.ceil(width/spacing);
        gl.uniform1i(points.cols,columns);
        gl.uniform3f(points.gateX,top-centre[0],mid-centre[0],foot-centre[0]);
        gl.uniform3f(points.gateY,y0-centre[1],y1-centre[1],width);
        gl.uniform2f(points.strip,j,next);
        gl.drawArrays(gl.POINTS,0,columns*(1+Math.floor((y1-y0)/spacing)));
      }
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  };
}
