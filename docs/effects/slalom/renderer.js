import { FULL_VS, linkPrograms } from "../../src/gl-utils.js";
import { interpolate, background, project, discs } from "./shaders.js?v=3";
import { SIZE_ONLY } from "./lesson.js?v=3";

async function load(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error("Missing slalom atlas " + path);
  return createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
}

export async function makeRenderer(gl) {
  const images = await Promise.all([
    ...[0,1,2,3].map(n => load(`colour-${n}.webp`)),
    ...[0,1,2,3].map(n => load(`depth-${n}.png`)), load("velocity.png"),
  ]);
  const [pose, ground, points] = linkPrograms(gl, [
    [FULL_VS, interpolate], [FULL_VS, background], [project, discs],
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
    // Keep the grid legible on a phone. Its spacing is independent of size.
    const spacing = Math.max(5, Math.round(4*zoom));
    // Extend the input grid into the snow so turning does not expose a hard edge.
    const rotated = state.yaw !== 0 || state.pitch !== 0;
    const border = Math.ceil((rotated ? 175*zoom : 0)/spacing) + 1;
    const cols = Math.ceil(w/spacing) + 2*border;
    const rows = Math.ceil(h/spacing) + 2*border;
    function use(pass) {
      gl.useProgram(pass.program);
      bind(0,frame,pass.pose);
      gl.uniform2f(pass.viewport,w,h);
      gl.uniform2f(pass.centre,x,y);
      gl.uniform2f(pass.angles,state.yaw,state.pitch);
      gl.uniform1f(pass.zoom,zoom);
      gl.uniform1f(pass.size,state.size);
      gl.uniform1f(pass.density,state.density);
      gl.uniform1f(pass.divider,split.enabled ? split.pos*w : 0);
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
    gl.clear(gl.DEPTH_BUFFER_BIT);
    use(ground);
    gl.uniform1i(ground.stage,stage);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    if (stage >= SIZE_ONLY) {
      use(points);
      gl.uniform1f(points.spacing,spacing);
      gl.uniform1i(points.cols,cols);
      gl.uniform1f(points.border,border);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArraysInstanced(gl.POINTS,0,cols*rows,rotated ? 2 : 1);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  };
}
