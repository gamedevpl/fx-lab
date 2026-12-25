// An orbit around the cloud and a free flight. Forked from Second Sun.
// The free camera works while paused and stays above the ground.

import { terrainH, meshHeight, flightBounds, clamp, mix, WORLD } from "./terrain.js";
import { mat4Create, mat4LookAt, mat4Perspective, mat4Multiply, mat4Invert } from "./math.js";
import { clearHeight, groundBelow, sky, widest } from "./orbit.js";

export const cameraModes = ["orbit","free"];

export class CameraController {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = "free";
    this.high = false;      // above the clouds there is room to fly
    this.cloud = 2000;      // height of the crown, for the orbit
    this.pivot = [-13.8, terrainH(-13.8, -38.5) + 2.5, -38.5];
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
    const floor=this.high ? Math.max(sky.floor,groundBelow(p[0],p[2])+140) : Math.max(terrainH(p[0],p[2]),meshHeight(p[0],p[2]))+.85;
    p[1]=clamp(p[1],floor,b.ceiling);
    this.solid?.(p);
  }

  setOrbit(angle, elevation=.06, radius=6400) {
    this.azimuth=Math.atan2(Math.sin(angle),Math.cos(angle));
    this.elevation=clamp(elevation,-.30,1.46);
    this.radius=clamp(radius,3200,16000);
  }

  setValleyOrbit(angle, elevation=.06, radius=28, pivot = this.pivot) {
    this.azimuth=Math.atan2(Math.sin(angle),Math.cos(angle));
    this.elevation=clamp(elevation,-1.25,1.46);
    this.radius=clamp(radius,4,4500);
    if (pivot) this.pivot=[pivot[0],pivot[1],pivot[2]];
  }

  // The lens stays between the sea of cloud and the ceiling. Stop the angle there
  // too, or a drag past the edge has to be undone before the view moves again.
  turnOrbit(turn, lift) {
    if (!this.high) {
      const nextAz=Math.atan2(Math.sin(this.azimuth+turn),Math.cos(this.azimuth+turn));
      const ce=Math.cos(this.elevation);
      const px=clamp(this.pivot[0]+Math.sin(nextAz)*ce*this.radius,-flightBounds.x,flightBounds.x);
      const pz=clamp(this.pivot[2]+Math.cos(nextAz)*ce*this.radius,flightBounds.back,flightBounds.front);
      const ground=Math.max(terrainH(px,pz),meshHeight(px,pz))+.85;
      const reach=y=>Math.asin(clamp((y-this.pivot[1])/this.radius,-1,1));
      const lo=Math.max(-1.25,reach(ground)), hi=Math.max(lo,Math.min(1.46,reach(flightBounds.ceiling)));
      const deliberate=lift && (this.elevation>=lo || Math.abs(lift)>=Math.abs(turn)*.25 || Math.abs(lift)>=.015);
      const elevation=deliberate ? clamp(clamp(this.elevation,lo,hi)+lift,lo,hi) : this.elevation;
      this.setValleyOrbit(nextAz,elevation,this.radius);
      return;
    }
    const nextAz=Math.atan2(Math.sin(this.azimuth+turn),Math.cos(this.azimuth+turn));
    const aim=this.orbitAim(), radius=this.orbitRadius(this.cloud,nextAz), reach=y=>Math.asin(clamp((y-aim)/radius,-1,1));
    const lo=Math.max(-.30,reach(this.orbitFloor(this.cloud,nextAz,this.elevation))), hi=Math.max(lo,Math.min(1.46,reach(sky.ceiling)));
    // Keep a low angle in mind while a ridge holds the lens above it, even with minor vertical mouse jitter.
    const deliberate=lift && (this.elevation>=lo || Math.abs(lift)>=Math.abs(turn)*.25 || Math.abs(lift)>=.015);
    const elevation=deliberate ? clamp(clamp(this.elevation,lo,hi)+lift,lo,hi) : this.elevation;
    this.setOrbit(nextAz,elevation,this.radius);
  }

  orbitAim(cloud = this.cloud) { return Math.max(1050,.62*cloud); }

  // Outside the growing crown and inside the edge of the mountains.
  orbitRadius(cloud = this.cloud, azimuth = this.azimuth) {
    return Math.min(Math.max(this.radius,1425+.41*cloud),widest(azimuth));
  }

  orbitFloor(cloud = this.cloud, azimuth = this.azimuth, elevation = this.elevation) {
    const distance=this.orbitRadius(cloud,azimuth)*Math.cos(elevation);
    const x=WORLD.BLAST_X+Math.sin(azimuth)*distance, z=WORLD.BLAST_Z+Math.cos(azimuth)*distance;
    return Math.max(1350,clearHeight(azimuth,distance,this.orbitAim(cloud)),groundBelow(x,z)+90);
  }

  _pickValleyPivot() {
    const fwd=this.getForward(this.yaw,this.pitch);
    // Prefer a nearby landmark if the lens already points near the cabin or yard.
    for (const mark of [[-13.8,terrainH(-13.8,-38.5)+2.5,-38.5],[-2,terrainH(-2,-38)+2,-38]]) {
      const dx=mark[0]-this.pos[0], dy=mark[1]-this.pos[1], dz=mark[2]-this.pos[2];
      const d=Math.hypot(dx,dy,dz);
      if (d>=6 && d<=110 && (dx*fwd[0]+dy*fwd[1]+dz*fwd[2])/d > .92) {
        return { dist:d, pivot:[this.pos[0]+fwd[0]*d,this.pos[1]+fwd[1]*d,this.pos[2]+fwd[2]*d] };
      }
    }
    // Otherwise anchor on the terrain ahead along the gaze ray.
    for (let d=8; d<=260; d+=2) {
      const x=this.pos[0]+fwd[0]*d, y=this.pos[1]+fwd[1]*d, z=this.pos[2]+fwd[2]*d;
      if (y <= terrainH(x,z)+1.5) return { dist:d, pivot:[x,y,z] };
    }
    const dist=clamp(26+.9*this.flightHeight(),16,180);
    return { dist, pivot:[this.pos[0]+fwd[0]*dist,this.pos[1]+fwd[1]*dist,this.pos[2]+fwd[2]*dist] };
  }

  // Take up the orbit from where the flight ended.
  enterOrbitFromCurrent() {
    if (!this.high) {
      const { dist, pivot } = this._pickValleyPivot();
      this.setValleyOrbit(this.yaw,-this.pitch,dist,pivot);
      this.setMode("orbit");
      return;
    }
    const dx=this.pos[0]-WORLD.BLAST_X, dz=this.pos[2]-WORLD.BLAST_Z, dy=this.pos[1]-this.orbitAim();
    const flat=Math.hypot(dx,dz);
    this.setOrbit(flat>1 ? Math.atan2(dx,dz) : this.yaw,Math.atan2(dy,flat),Math.hypot(flat,dy));
    this.setMode("orbit");
    this.turnOrbit(0,0);
  }

  // A wheel notch corresponds to a few metres on the road and a much
  // longer dolly high over the valley. Keep the look target in orbit mode.
  dolly(amount) {
    if (this.mode==="orbit") {
      if (!this.high) {
        this.setValleyOrbit(this.azimuth,this.elevation,this.radius*Math.exp(-amount));
        return;
      }
      const base=amount>0 ? this.orbitRadius() : Math.min(this.radius,widest(this.azimuth));
      this.setOrbit(this.azimuth,this.elevation,base*Math.exp(-amount));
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
    return this.high ? clamp(y-900,350,3000) : clamp(y-terrainH(x,z),0,2400);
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

  valleyOrbitPosition() {
    const ce=Math.cos(this.elevation);
    const p=[
      this.pivot[0]+Math.sin(this.azimuth)*ce*this.radius,
      this.pivot[1]+Math.sin(this.elevation)*this.radius,
      this.pivot[2]+Math.cos(this.azimuth)*ce*this.radius,
    ];
    p[0]=clamp(p[0],-flightBounds.x,flightBounds.x);
    p[2]=clamp(p[2],flightBounds.back,flightBounds.front);
    const floor=Math.max(terrainH(p[0],p[2]),meshHeight(p[0],p[2]))+.85;
    p[1]=clamp(p[1],floor,flightBounds.ceiling);
    if (this.solid?.(p)) {
      const nextFloor=Math.max(terrainH(p[0],p[2]),meshHeight(p[0],p[2]))+.85;
      p[1]=clamp(p[1],nextFloor,flightBounds.ceiling);
    }
    return p;
  }

  orbitPosition(cloud) {
    if (!this.high) return this.valleyOrbitPosition();
    const radius = this.orbitRadius(cloud), distance = radius*Math.cos(this.elevation);
    const x = WORLD.BLAST_X+Math.sin(this.azimuth)*distance, z = WORLD.BLAST_Z+Math.cos(this.azimuth)*distance;
    const floor = this.orbitFloor(cloud);
    return [x, clamp(this.orbitAim(cloud)+radius*Math.sin(this.elevation),floor,sky.ceiling), z];
  }

  update(simTime, realDt, aspect, jitterX = 0, jitterY = 0) {
    if (this.hasPrev) {
      this.prevViewProj.set(this.viewProj);
    }

    if (this.mode === "orbit") {
      if (!this.high) {
        this.pos = this.valleyOrbitPosition();
        const dx=this.pivot[0]-this.pos[0], dy=this.pivot[1]-this.pos[1], dz=this.pivot[2]-this.pos[2];
        const flat=Math.hypot(dx,dz);
        this.yaw=flat>1e-4 ? Math.atan2(-dx,-dz) : this.azimuth;
        this.pitch=clamp(Math.atan2(dy,Math.max(1e-4,flat)),-1.32,1.38);
        this.roll=0;
      } else {
        // Around the stem, always above the clouds. The aim follows the crown.
        const radius=this.orbitRadius(), distance=radius*Math.cos(this.elevation), aim=this.orbitAim();
        const lensRadius=Math.max(this.radius,1425+.41*this.cloud);
        this.pos = this.orbitPosition(this.cloud);
        this.yaw=this.azimuth;
        this.pitch=Math.atan2(aim-this.pos[1],distance);
        const overhead = clamp((this.elevation - 0.65) / 0.55, 0, 1);
        const baseFov = mix(Math.max(28, 52 * Math.min(1, 7000 / lensRadius)), 52, overhead);
        this.fovDeg = Math.max(baseFov, Math.min(100, 2 * Math.atan(.42 / aspect) * 180 / Math.PI));
        this.roll=0;
      }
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
    const extra = Math.max(0, this.pos[1] - 600);
    this.near = 0.25 + extra * 0.002;
    this.far = 3600.0 + extra * 2.4;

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
