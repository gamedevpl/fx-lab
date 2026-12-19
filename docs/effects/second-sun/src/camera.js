// Ground Witness, Overlook and the seven-shot edit
// plus seamless Free-Cam orbit/WASD fly-around that works while paused or playing
// and is strictly terrain-clamped so the eye can NEVER clip underground.

import { terrainH, clamp, smoothstep, mix, WORLD } from "./terrain.js";
import { mat4Create, mat4LookAt, mat4Perspective, mat4Multiply, mat4Invert } from "./math.js";

export class CameraController {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = "ground"; // "ground" | "overlook" | "film" | "free"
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
      if (this.mode !== "free") this.enterFreeFromCurrent();
      const fwd = this.getForward();
      const step = -Math.sign(e.deltaY) * 2.8;
      this.freePos[0] += fwd[0] * step;
      this.freePos[1] += fwd[1] * step;
      this.freePos[2] += fwd[2] * step;
      this.clampFreeAboveGround();
    }, { passive: false });

    window.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      const k = e.code;
      if (["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ShiftLeft", "ShiftRight"].includes(k)) {
        this.keys.add(k);
        if (this.mode !== "free") this.enterFreeFromCurrent();
      }
    });
    window.addEventListener("keyup", (e) => { this.keys.delete(e.code); });
  }

  enterFreeFromCurrent() {
    this.freePos = [this.pos[0], this.pos[1], this.pos[2]];
    this.freeYaw = this.yaw;
    this.freePitch = this.pitch;
    this.mode = "free";
    if (this.onModeChange) this.onModeChange("free");
  }

  clampFreeAboveGround() {
    const gh = terrainH(this.freePos[0], this.freePos[2]);
    if (this.freePos[1] < gh + 0.55) this.freePos[1] = gh + 0.55;
    this.freePos[0] = clamp(this.freePos[0], -420, 420);
    this.freePos[2] = clamp(this.freePos[2], -650, 220);
    this.freePos[1] = clamp(this.freePos[1], gh + 0.55, 340);
  }

  setMode(m) {
    this.mode = m;
    this.hasPrev = false;
    if (m === "free") {
      this.clampFreeAboveGround();
    }
    if (this.onModeChange) this.onModeChange(m);
  }

  setFreePose(pos, yaw, pitch, fovDeg = 48.0) {
    this.mode = "free";
    this.freePos = [pos[0], Math.max(terrainH(pos[0], pos[2]) + 0.55, pos[1]), pos[2]];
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
    } else if (this.mode === "ground") {
      // Camera 1: Ground Witness — strictly eye-level (+1.78m above exact road/shoulder terrainH!)
      const gx = -1.2;
      const gz = 0.0;
      const groundY = terrainH(gx, gz);
      let x = gx, y = groundY + 1.78, z = gz;

      // Subtle living breath only in calm Phase 1; ROCK-SOLID during Phase 3 Waiting (4.2..7.8s)!
      const calmFactor = 1.0 - smoothstep(2.6, 3.3, simTime);
      const breathY = Math.sin(simTime * 1.45) * 0.012 * calmFactor;
      const breathYaw = Math.sin(simTime * 0.7) * 0.003 * calmFactor;

      // Physically damped shockwave impact recoil right as shock front hits camera at t = 8.08s!
      const dtHit = simTime - 8.07;
      let hitX = 0, hitY = 0, hitPitch = 0, hitRoll = 0, hitYaw = 0;
      if (dtHit > 0.0 && dtHit < 3.2) {
        const env = Math.exp(-dtHit * 2.1) * smoothstep(0.0, 0.055, dtHit);
        const kick = Math.exp(-dtHit * 4.5) * smoothstep(0.0, 0.03, dtHit);
        hitX = Math.sin(dtHit * 24.0) * 0.08 * env;
        hitY = -0.14 * kick + Math.sin(dtHit * 31.0) * 0.05 * env;
        hitPitch = -0.065 * kick + Math.sin(dtHit * 19.0) * 0.018 * env;
        hitRoll = 0.052 * Math.sin(dtHit * 11.5) * env;
        hitYaw = Math.sin(dtHit * 16.0) * 0.016 * env;
      }

      // Follow the crown after the hit. Leave the broken fence in frame as
      // a scale reference while the upper edge clears the cloud bank.
      const aftermathTilt = smoothstep(6.7, 15.6, simTime) * 0.207;
      const follow = smoothstep(17.2, WORLD.DURATION, simTime);
      const widen = smoothstep(10.0, WORLD.DURATION, simTime);

      this.pos[0] = x + hitX;
      this.pos[1] = Math.max(groundY + 1.45, y + breathY + hitY);
      this.pos[2] = z;
      this.yaw = -0.024 + breathYaw + hitYaw;
      this.pitch = 0.068 + aftermathTilt + .072*widen + .074*follow + hitPitch;
      this.roll = hitRoll;
      this.fovDeg = 49.0 + 25.0*widen + 7.2*follow;
    } else if (this.mode === "overlook") {
      // Camera 2: Elevated Flank Overlook — sweeping wide alpine vista (concepts/c/05-mushroom.jpg framing!)
      // Looks cleanly across cabin, road, APC, forested valley, dark frozen river, craggy peaks & parted overcast cloud deck!
      const ox = 48.0 - smoothstep(0.0, WORLD.DURATION, simTime) * 5.0;
      const oz = 24.0 - smoothstep(0.0, WORLD.DURATION, simTime) * 4.0;
      const gh = terrainH(ox, oz);
      const oy = gh + 32.0;

      // Subtle damped shock jolt when wave passes overlook (z=+24 -> dist ~804m -> t ~ 8.31s)
      const dtHit = simTime - 8.28;
      let joltP = 0, joltR = 0;
      if (dtHit > 0.0 && dtHit < 2.2) {
        const env = Math.exp(-dtHit * 2.8) * smoothstep(0.0, 0.05, dtHit);
        joltP = Math.sin(dtHit * 22.0) * 0.012 * env;
        joltR = Math.sin(dtHit * 14.0) * 0.016 * env;
      }

      this.pos[0] = ox;
      this.pos[1] = oy;
      this.pos[2] = oz;
      // Frame the whole vertical mushroom punching through the glowing parted cloud deck!
      const lookUp = smoothstep(7.5, 14.4, simTime) * 0.163;
      this.yaw = 0.08 - smoothstep(0.0, WORLD.DURATION, simTime) * 0.04;
      const late = smoothstep(10, WORLD.DURATION, simTime);
      const follow = smoothstep(17.2, WORLD.DURATION, simTime);
      this.pitch = 0.02 + lookUp + joltP + .119*late + .070*follow;
      this.roll = joltR;
      this.fovDeg = 54.0 + 23.0*late + 5.8*follow;
    } else {
      // Free-Cam WASD/QE movement
      const speed = (this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 36.0 : 12.0) * Math.min(0.08, realDt);
      const fwd = this.getForward(this.freeYaw, this.freePitch);
      const right = [Math.cos(this.freeYaw), 0.0, -Math.sin(this.freeYaw)];
      if (this.keys.has("KeyW")) { this.freePos[0] += fwd[0]*speed; this.freePos[1] += fwd[1]*speed; this.freePos[2] += fwd[2]*speed; }
      if (this.keys.has("KeyS")) { this.freePos[0] -= fwd[0]*speed; this.freePos[1] -= fwd[1]*speed; this.freePos[2] -= fwd[2]*speed; }
      if (this.keys.has("KeyD")) { this.freePos[0] += right[0]*speed; this.freePos[2] += right[2]*speed; }
      if (this.keys.has("KeyA")) { this.freePos[0] -= right[0]*speed; this.freePos[2] -= right[2]*speed; }
      if (this.keys.has("KeyE")) { this.freePos[1] += speed; }
      if (this.keys.has("KeyQ")) { this.freePos[1] -= speed; }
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
