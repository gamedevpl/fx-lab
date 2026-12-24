// The film, an orbit around the cloud and a free flight. Forked from Second Sun.
// The free camera works while paused and stays above the ground.

import { terrainH, meshHeight, flightBounds, clamp, mix, WORLD } from "./terrain.js";
import { mat4Create, mat4LookAt, mat4Perspective, mat4Multiply, mat4Invert } from "./math.js";

export const cameraModes = ["film","orbit","free"];
const sky = { x:16000, back:-18000, front:20000, ceiling:14000 };

export class CameraController {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = "film";
    this.high = false;      // above the clouds there is room to fly
    this.cloud = 2000;      // height of the crown, for the orbit
    this.setOrbit(.3);
    this.velocity = [0,0,0];
    this.fovDeg = 48.0;
    this.near = 0.25;
    this.far = 3600.0;

    this.pos = [0, 25, 0];
    this.yaw = -0.025;
    this.pitch = 0.08;
    this.roll = 0.0;

    // Free-cam persistent state (initialized smoothly from active preset when user drags/flies!)
    this.freePos = [-1.2, terrainH(-1.2, 0.0) + 1.78, 0.0];
    this.freeYaw = -0.025;
    this.freePitch = 0.08;

    this.view = mat4Create();
    this.proj = mat4Create();
    this.viewProj = mat4Create();
    this.invViewProj = mat4Create();
    this.prevViewProj = mat4Create();
    this.hasPrev = false;

    this.keys = new Set();
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this.onModeChange = null;

    if (canvas) this._bindEvents();
  }

  _bindEvents() {
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      c.setPointerCapture(e.pointerId);
      if (this.mode !== "free") this.enterFreeFromCurrent();
    });
    c.addEventListener("pointermove", (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.freeYaw -= dx * 0.0036;
      this.freePitch = clamp(this.freePitch - dy * 0.0032, -1.32, 1.38);
    });
    c.addEventListener("pointerup", () => { this.dragging = false; });
    c.addEventListener("pointercancel", () => { this.dragging = false; });
    c.addEventListener("contextmenu", (e) => e.preventDefault());
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.dolly(-clamp(e.deltaY*.0012,-.4,.4));
    }, { passive: false });

    window.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      const k = e.code;
      if (["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ShiftLeft", "ShiftRight"].includes(k)) {
        if (this.mode !== "free") this.enterFreeFromCurrent();
        this.keys.add(k);
      }
    });
    window.addEventListener("keyup", (e) => { this.keys.delete(e.code); });
    window.addEventListener("blur",()=>this.stop());
  }

  enterFreeFromCurrent() {
    this.freePos = [this.pos[0], this.pos[1], this.pos[2]];
    this.freeYaw = this.yaw;
    this.freePitch = this.pitch;
    this.setMode("free");
  }

  clampFreeAboveGround() {
    const b=this.high ? sky : flightBounds, p=this.freePos;
    p[0]=clamp(p[0],-b.x,b.x);
    p[2]=clamp(p[2],b.back,b.front);
    const floor=this.high ? 1250 : Math.max(terrainH(p[0],p[2]),meshHeight(p[0],p[2]))+.85;
    p[1]=clamp(p[1],floor,b.ceiling);
  }

  setOrbit(angle, elevation=.06, radius=6400) {
    this.azimuth=Math.atan2(Math.sin(angle),Math.cos(angle));
    this.elevation=clamp(elevation,-.30,1.2);
    this.radius=clamp(radius,3200,16000);
  }

  // A wheel notch corresponds to a few metres on the road and a much
  // longer dolly high over the valley. Keep the look target in orbit mode.
  dolly(amount) {
    if (this.mode==="orbit") {
      this.setOrbit(this.azimuth,this.elevation,this.radius*Math.exp(-amount));
      return;
    }
    if (this.mode!=="free") this.enterFreeFromCurrent();
    const forward=this.getForward(this.freeYaw,this.freePitch);
    const distance=amount*(23+1.25*this.flightHeight());
    for (let i=0;i<3;i++) this.freePos[i]+=distance*forward[i];
    this.clampFreeAboveGround();
  }

  flightHeight() {
    const [x,y,z]=this.freePos;
    return this.high ? clamp(y-900,350,3000) : clamp(y-terrainH(x,z),0,330);
  }

  pan(dx,dy) {
    if (this.mode!=="free") this.enterFreeFromCurrent();
    const scale=2*Math.tan(this.fovDeg*Math.PI/360)*(13+this.flightHeight());
    const sy=Math.sin(this.freeYaw), cy=Math.cos(this.freeYaw);
    const up=scale*dy*Math.sin(this.freePitch);
    this.freePos[0]-=scale*dx*cy+up*sy;
    this.freePos[1]-=scale*dy*Math.cos(this.freePitch);
    this.freePos[2]+=scale*dx*sy-up*cy;
    this.clampFreeAboveGround();
  }

  stop() {
    this.velocity.fill(0);
    this.keys.clear();
  }

  setMode(m) {
    this.stop();
    this.mode = m;
    this.hasPrev = false;
    if (m === "free") {
      this.clampFreeAboveGround();
    }
    if (this.onModeChange) this.onModeChange(m);
  }

  setFreePose(pos, yaw, pitch, fovDeg = 48.0) {
    this.mode = "free";
    this.stop();
    this.freePos = [...pos];
    this.clampFreeAboveGround();
    this.freeYaw = yaw;
    this.freePitch = pitch;
    this.fovDeg = fovDeg;
    this.hasPrev = false;
    if (this.onModeChange) this.onModeChange("free");
  }

  getForward(yaw = this.yaw, pitch = this.pitch) {
    const cp = Math.cos(pitch);
    return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  }

  update(simTime, realDt, aspect, jitterX = 0, jitterY = 0) {
    if (this.hasPrev) {
      this.prevViewProj.set(this.viewProj);
    }

    if (this.mode === "film" && this.lens) {
      this.pos = [...this.lens.position];
      this.yaw = this.lens.yaw;
      this.pitch = this.lens.pitch;
      this.fovDeg = this.lens.fov;
      this.roll = 0;
    } else if (this.mode === "orbit") {
      // Around the stem, always above the clouds. The aim follows the crown.
      const distance=this.radius*Math.cos(this.elevation), aim=Math.max(1050,.62*this.cloud);
      const px=WORLD.BLAST_X+Math.sin(this.azimuth)*distance, pz=WORLD.BLAST_Z+Math.cos(this.azimuth)*distance;
      const altitude=clamp(aim+this.radius*Math.sin(this.elevation),1350,sky.ceiling);
      this.pos=[px,altitude,pz];
      this.yaw=this.azimuth;
      this.pitch=Math.atan2(aim-altitude,distance);
      this.fovDeg=Math.max(52,Math.min(100,2*Math.atan(.42/aspect)*180/Math.PI));
      this.roll=0;
    } else {
      const dt=clamp(realDt,0,.08);
      const key=k=>Number(this.keys.has(k));
      const boost=key("ShiftLeft") || key("ShiftRight");
      const speed=(boost?3:1)*(12+.64*this.flightHeight());
      const f=this.getForward(this.freeYaw,this.freePitch);
      const right=[Math.cos(this.freeYaw),0,-Math.sin(this.freeYaw)];
      const dir=f.map((a,i)=>a*(key("KeyW")-key("KeyS"))+
        right[i]*(key("KeyD")-key("KeyA"))+(i===1?key("KeyE")-key("KeyQ"):0));
      const gain=speed/Math.max(1,Math.hypot(...dir));
      for(let i=0;i<3;i++) {
        const velocity=mix(this.velocity[i],gain*dir[i],1-Math.exp(-18*dt));
        this.velocity[i]=Math.abs(velocity)<.01 ? 0 : velocity;
        this.freePos[i]+=this.velocity[i]*dt;
      }
      this.clampFreeAboveGround();
      this.pos[0] = this.freePos[0];
      this.pos[1] = this.freePos[1];
      this.pos[2] = this.freePos[2];
      this.yaw = this.freeYaw;
      this.pitch = this.freePitch;
      this.roll = 0.0;
    }

    const fwd = this.getForward();
    const target = [this.pos[0] + fwd[0], this.pos[1] + fwd[1], this.pos[2] + fwd[2]];
    const up = [Math.sin(this.roll), Math.cos(this.roll), 0.0];

    mat4LookAt(this.view, this.pos, target, up);
    mat4Perspective(this.proj, (this.fovDeg * Math.PI) / 180.0, aspect, this.near, this.far);
    this.proj[8] += jitterX;
    this.proj[9] += jitterY;
    mat4Multiply(this.viewProj, this.proj, this.view);
    mat4Invert(this.invViewProj, this.viewProj);

    if (!this.hasPrev) {
      this.prevViewProj.set(this.viewProj);
      this.hasPrev = true;
    }
  }

  getAGL() {
    return this.pos[1] - terrainH(this.pos[0], this.pos[2]);
  }
}
