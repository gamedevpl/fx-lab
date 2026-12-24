// Bare page for stills and offline export. ?play=1 runs the film live.
import { loadAllAssets } from "../scene/assets.js";
import { CameraController } from "../scene/camera.js";
import { PerihelionRenderer } from "./renderer.js";
import { carrierAtFlash, duration, filmPose } from "./film.js";

const canvas = document.getElementById("view");
const params = new URLSearchParams(location.search);
const gl = canvas.getContext("webgl2", { antialias:false, alpha:false, depth:false, preserveDrawingBuffer:true });
if (!gl?.getExtension("EXT_color_buffer_float")) throw Error("WebGL2 with float targets is required");
gl.getExtension("OES_texture_float_linear");

const assets = await loadAllAssets(gl, undefined, true, carrierAtFlash);
const renderer = new PerihelionRenderer(gl, assets);
const cam = new CameraController(null);
let shot = -1;

// The film camera moved by x, y, z metres and turned by some radians.
export const shifted = (pose, view) => view ? { ...pose, yaw: pose.yaw + view[3],
  position: pose.position.map((v, i) => v + view[i]) } : pose;

function draw(p, { sample = 0, count = 1, scale = .5, quality = 1, view } = {}) {
  const pose = shifted(filmPose(p), view);
  if (canvas.width !== innerWidth || canvas.height !== innerHeight) {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
  }
  renderer.resize(canvas.width, canvas.height);
  renderer.volumetrics.resize(canvas.width, canvas.height, scale);
  if (pose.shot !== shot || quality > 1) {
    renderer.volumetrics.lastTime = -999;
    cam.hasPrev = false;
  }
  shot = pose.shot;
  cam.mode = "film";
  cam.lens = pose;
  const dx = count === 4 ? [-1,3,-3,1][sample]/8 : (sample+.5)/count-.5;
  const dy = count === 4 ? [-3,-1,1,3][sample]/8 : -dx;
  cam.update(pose.scene, 0, canvas.width/canvas.height, 2*dx/canvas.width, 2*dy/canvas.height);
  // Only the road needs depth of field.
  if (pose.above || pose.ridge || pose.after || window.noLens) cam.lens = null;
  renderer.flags.quality = quality;
  if (quality > 1) renderer.volumetrics.frameIdx = sample;
  renderer.renderFilm(cam, p);
  return pose;
}

window.film = { draw, duration, gl, canvas, renderer, ready: true };
if (params.get("play") === "1") {
  const start = performance.now();
  const tick = () => {
    draw(((performance.now()-start)/1000) % duration);
    requestAnimationFrame(tick);
  };
  tick();
}
