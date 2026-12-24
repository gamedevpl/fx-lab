import { filmSampling } from "../src/quality.js";
import { simulateContacts } from "./contacts.js";
import { brushFires, flamePower } from "./wake.js";
import { uploadSnow } from "./snow.js";
// Complete 5-Pass WebGL2 HDR PBR + 2-Level Sparse Brickmap Volumetric Renderer
// with hardware GPU timing (EXT_disjoint_timer_query_webgl2) and exact VRAM accounting.
//
// Pass 1: 2048x2048 Directional PCF Shadow Map (Moonlight -> Nuclear Second Sun pivot!)
// Pass 2: Full-Res HDR RGBA16F Forward PBR (Sky + Overcast Deck + Terrain + instanced valley forest +
//         28 Hero Spruces + Log Cabin + Bullet fragments + BTR-80 APC + Poles/Wires + Shrubs)
// Pass 3: Half-Res Volumetric Raymarching (Sparse Brickmap + Wilson Dome + Unbroken Shock Wall)
//         -> Temporal Reprojection -> Depth-Aware Bilateral Upsample into hdrColorOnlyFbo (zero feedback loop!)
// Pass 4: Deterministic Multi-Mass GPU Particles (depth-tested against opaque scene)
// Pass 5: 3-Level Kawase HDR Bloom + AgX Filmic Tonemapping + Auto-Exposure + Impact Refraction

import { compileProgram, SHADOW_VS, SHADOW_FS, TERRAIN_VS, TERRAIN_FS, MESH_VS, MESH_FS, FOREST_VS, FOREST_FS } from "./shaders.js";
import {
  buildTerrainMesh, buildTerrainHeightTex, HMAP_BOUNDS, APC_WHEEL_LOCAL,
  buildValleyForest, buildHeroTrees, buildPolesAndWires, buildShrubs,
  evalHeroTreeState, getApcState, getWorldState,
} from "./scene.js";
import { VolumetricSystem } from "./volumetric.js";
import { ParticleSystem } from "./particles.js";
import { heatPulse, heatBounds } from "./thermal.js";
import { uploadCrust } from "./crust.js";
import { createTrackTexture, trackBounds, trackSeconds } from "./tracks.js";
import { PostProcessor } from "./post.js";
import { mat4Create, mat4Identity, mat4LookAt, mat4Ortho, mat4Multiply, mat4FromTRS, quatSlerpInto } from "./math.js";
import { WORLD, clamp, mix, smoothstep, roadCenterX, terrainH, cameraArrival, cabinImpact } from "./terrain.js";

// Keep trees which may bend, topple or shadow the frame from outside it.
// Only reject complete bounds beyond the sides of the perspective frustum.
export function sidePlanes(m) {
  return [-1,1].map(s => {
    const p = [0,4,8,12].map(i=>m[i+3]+s*m[i]);
    const norm = Math.hypot(p[0],p[1],p[2]);
    return p.map(v=>v/norm);
  });
}
export function inView(planes,x,y,z,r) {
  for(const p of planes) if(p[0]*x+p[1]*y+p[2]*z+p[3] < -r) return false;
  return true;
}

export class SliceRenderer {
  constructor(gl, assets, Volumes = VolumetricSystem, quality = "film") {
    this.interactive = quality!=="film" && !quality.startsWith("film-");
    const spec = this.interactive ? null : filmSampling(quality.split("-")[1]);
    this.shadowSize = spec ? Math.min(spec.shadow, gl.getParameter(gl.MAX_TEXTURE_SIZE)) : quality==="low" ? 1024 : quality==="medium" ? 1536 : 2048;
    this.fogScale = spec ? spec.fog : quality==="low" ? .355 : quality==="medium" ? .435 : .5;
    this.gl = gl;
    this.assets = assets;

    // Hardware GPU timer query extension (for 100% honest GPU ms reporting!)
    this.timerExt = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.pendingQueries = [];
    this.lastGpuMs = 0.0;
    this.gpuMsEma = 0.0;

    // Compile shader programs
    this.shadowProg = compileProgram(gl, SHADOW_VS, SHADOW_FS, "shadow");
    this.terrainProg = compileProgram(gl, TERRAIN_VS, TERRAIN_FS, "terrain");
    this.meshProg = compileProgram(gl, MESH_VS, MESH_FS, "mesh");
    this.forestProg = compileProgram(gl, FOREST_VS, FOREST_FS, "forest");

    // Build procedural GPU world geometry + exact 512x512 baked terrain heightmap texture for volumetrics!
    this.reliefLevel = spec || quality==="high" ? 2 : quality==="low" ? 0 : 1;
    this.terrain = buildTerrainMesh(gl,this.reliefLevel);
    this.crust = uploadCrust(gl);
    this.terrainHeight = buildTerrainHeightTex(gl);
    this.valleyForest = buildValleyForest(gl);
    this.heroTrees = buildHeroTrees();
    this.brushLights = new Float32Array(brushFires.length*4);
    brushFires.forEach(({x,y,z},i)=>this.brushLights.set([x,y+.32,z],4*i));
    this.polesWires = buildPolesAndWires(gl, assets.manifest.poleInsulators);
    this.shrubs = buildShrubs();

    // Build Volumetric, Particle, and Post-Processing subsystems
    this.volumetrics = new Volumes(gl);
    this.trackSpan = trackSeconds;
    this.contacts = simulateContacts(this.heroTrees,assets.meshes,assets.bullet);
    this.particles = new ParticleSystem(gl, this.heroTrees, this.polesWires.poles, assets.manifest, this.valleyForest.instances, this.contacts.marks);
    this.post = new PostProcessor(gl);
    this.post.reliefLevel=this.reliefLevel;

    // 60 Hz Bullet rigid-body pose RGBA32F texture (4 x numParts, live and rest -> 1 single draw call!)
    this.snow = uploadSnow(gl,this.contacts.marks);
    this.numDynParts = assets.bullet.numParts + this.contacts.count;
    this.dynPoseBuf = new Float32Array(this.numDynParts * 4 * 4);
    for (let p = 0; p < assets.bullet.numParts; p++) {
      const row = assets.bullet.data.subarray(7*p,7*p+7);
      this.dynPoseBuf.set(row.subarray(0,3),16*p+8);
      this.dynPoseBuf.set(row.subarray(3),16*p+12);
    }
    this.dynPoseTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.dynPoseTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, this.numDynParts, 0, gl.RGBA, gl.FLOAT, this.dynPoseBuf);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    this._qTmp = new Float32Array(4);

    // 2048x2048 Directional Shadow Map FBO
    this.shadowTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, this.shadowSize, this.shadowSize, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.shadowFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.shadowVramBytes = this.shadowSize * this.shadowSize * 4;

    // Full-res HDR FBO (RGBA16F + DEPTH_COMPONENT24) + Color-Only alias FBO (zero depth feedback loop!)
    this.fullW = 0;
    this.fullH = 0;
    this.hdrColorTex = null;
    this.hdrDepthTex = null;
    this.hdrFbo = null;
    this.hdrColorOnlyFbo = null;
    this.hdrVramBytes = 0;

    // Reusable matrices
    this.identityMat = mat4Create();
    this.lightView = mat4Create();
    this.lightProj = mat4Create();
    this.lightVP = mat4Create();

    // Flatten APC wheel centers for uniform upload
    this.tracks = createTrackTexture(gl);
    this.apcWheelsFlat = new Float32Array(24);
    const wc = APC_WHEEL_LOCAL;
    for (let i = 0; i < 8; i++) {
      this.apcWheelsFlat[i * 3]     = wc[i][0];
      this.apcWheelsFlat[i * 3 + 1] = wc[i][1];
      this.apcWheelsFlat[i * 3 + 2] = wc[i][2];
    }

    // Layer toggles
    this.flags = {
      shadows: true,
      volumetrics: true,
      particles: true,
      exposure: true,
      quality: 1.0, // 1.0 = ultra, 0.65 = medium
    };
  }

  resize(w, h) {
    if (w === this.fullW && h === this.fullH) return;
    const gl = this.gl;
    this.fullW = w;
    this.fullH = h;

    if (this.hdrColorTex) {
      gl.deleteTexture(this.hdrColorTex);
      gl.deleteTexture(this.hdrDepthTex);
      gl.deleteFramebuffer(this.hdrFbo);
      gl.deleteFramebuffer(this.hdrColorOnlyFbo);
    }

    this.hdrColorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.hdrColorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.hdrDepthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.hdrDepthTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this.hdrFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.hdrColorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.hdrDepthTex, 0);

    // Color-only alias FBO (allows sampling hdrDepthTex in bilateral upsample with ZERO feedback loop!)
    this.hdrColorOnlyFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrColorOnlyFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.hdrColorTex, 0);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.hdrVramBytes = w * h * (8 + 4); // RGBA16F + DEPTH24

    this.volumetrics.resize(w, h, this.fogScale);
    this.post.resize(w, h);
  }

  getTotalVramBytes() {
    return (
      this.assets.stats.totalAssetVramBytes +
      this.terrain.vramBytes + this.crust.bytes + this.tracks.vramBytes + this.snow.vramBytes +
      this.terrainHeight.vramBytes + this.terrain.valley.vramBytes +
      this.valleyForest.vramBytes +
      this.polesWires.vramBytes +
      this.particles.vramBytes +
      this.shadowVramBytes +
      this.hdrVramBytes +
      this.volumetrics.vramBytes +
      this.post.vramBytes +
      this.dynPoseBuf.byteLength
    );
  }

  _uploadBulletPoses(t, apcState) {
    const gl = this.gl;
    const b = this.assets.bullet;
    const fFloat = clamp((t - b.tStart) * b.fps, 0.0, b.numFrames - 1.0001);
    const f0 = Math.floor(fFloat);
    const f1 = Math.min(b.numFrames - 1, f0 + 1);
    const frac = fFloat - f0;
    const stride = b.numParts * 7;
    const off0 = f0 * stride;
    const off1 = f1 * stride;
    const d = b.data;

    const apcCrateIds = this.assets.manifest.physics.apcCratePartIds || [135, 136];
    const apcHitZ = -39.5;
    const apcHitX = roadCenterX(apcHitZ) + 1.15;
    const apcHitY = terrainH(apcHitX, apcHitZ);

    const out = this.dynPoseBuf;
    for (let p = 0; p < b.numParts; p++) {
      const i0 = off0 + p * 7;
      const i1 = off1 + p * 7;
      let px = mix(d[i0], d[i1], frac);
      let py = mix(d[i0 + 1], d[i1 + 1], frac);
      let pz = mix(d[i0 + 2], d[i1 + 2], frac);
      quatSlerpInto(
        this._qTmp,
        d[i0 + 3], d[i0 + 4], d[i0 + 5], d[i0 + 6],
        d[i1 + 3], d[i1 + 4], d[i1 + 5], d[i1 + 6],
        frac
      );

      if ((p === apcCrateIds[0] || p === apcCrateIds[1]) && t < apcState.hitT) {
        px += apcState.pos[0] - apcHitX;
        py += apcState.pos[1] - apcHitY;
        pz += apcState.pos[2] - apcHitZ;
      }

      // Row p: texel (0, p) = pos.xyz, texel (1, p) = quat.xyzw
      const base = p * 16;
      out[base]     = px;
      out[base + 1] = py;
      out[base + 2] = pz;
      out[base + 3] = 1.0;
      out[base + 4] = this._qTmp[0];
      out[base + 5] = this._qTmp[1];
      out[base + 6] = this._qTmp[2];
      out[base + 7] = this._qTmp[3];
    }

    this.contacts.sample(t,out,b.numParts*16);
    gl.bindTexture(gl.TEXTURE_2D, this.dynPoseTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, this.numDynParts, gl.RGBA, gl.FLOAT, out);
  }

  _pollGpuTimer() {
    if (!this.timerExt) return;
    const gl = this.gl;
    while (this.pendingQueries.length > 0) {
      const q = this.pendingQueries[0];
      const avail = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = gl.getParameter(this.timerExt.GPU_DISJOINT_EXT);
      if (!avail) break;
      this.pendingQueries.shift();
      if (!disjoint) {
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        this.lastGpuMs = ns / 1e6;
        this.gpuMsEma = this.gpuMsEma === 0 ? this.lastGpuMs : (this.gpuMsEma * 0.85 + this.lastGpuMs * 0.15);
      }
      gl.deleteQuery(q);
    }
  }

  _bindCommonPbrUniforms(prog, cam, ws, apcState, sparks, camWaveT) {
    const gl = this.gl;
    gl.uniform3fv(gl.getUniformLocation(prog, "uCamPos"), cam.pos);
    gl.uniform3fv(gl.getUniformLocation(prog, "uKeyDir"), ws.keyDir);
    gl.uniform3fv(gl.getUniformLocation(prog, "uKeyColor"), ws.keyColor);
    gl.uniform3fv(gl.getUniformLocation(prog, "uAmbientSky"), ws.ambientSky);
    gl.uniform3fv(gl.getUniformLocation(prog, "uAmbientGround"), ws.ambientGround);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog, "uLightVP"), false, this.lightVP);
    gl.uniform1f(gl.getUniformLocation(prog, "uShadowStart"), this.shadowStart);
    gl.uniform1f(gl.getUniformLocation(prog, "uShadowEnabled"), this.flags.shadows ? 1.0 : 0.0);
    gl.uniform1f(gl.getUniformLocation(prog, "uCloudShadow"), ws.cloudShadow);
    gl.uniform3fv(gl.getUniformLocation(prog, "uBlastCenter"), ws.blastCenter);
    gl.activeTexture(gl.TEXTURE14);
    gl.bindTexture(gl.TEXTURE_2D,this.terrain.valley.tex);
    gl.uniform1i(gl.getUniformLocation(prog,"uValley"),14);
    gl.uniform2fv(gl.getUniformLocation(prog,"uDisc"),ws.disc);
    gl.uniform1f(gl.getUniformLocation(prog, "uPowderRadius"), ws.powderRadius);
    gl.uniform1f(gl.getUniformLocation(prog, "uCamWaveT"), camWaveT);
    gl.uniform1f(gl.getUniformLocation(prog, "uFlashGlow"), ws.flash1 * 3.0 + ws.flash2 * 2.5 + ws.fireballGlow);
    gl.uniform1f(gl.getUniformLocation(prog, "uTime"), ws.t);

    gl.uniform2fv(gl.getUniformLocation(prog, "uHeat"), ws.heat ?? heatPulse(ws.t));
    gl.activeTexture(gl.TEXTURE13);
    gl.bindTexture(gl.TEXTURE_2D, this.assets.heat.texture);
    gl.uniform1i(gl.getUniformLocation(prog, "uHorizon"), 13);
    gl.uniform4fv(gl.getUniformLocation(prog, "uHeatBounds"), heatBounds);

    brushFires.forEach((site,i)=>{
      const age = ws.t-site.time;
      const flicker = .85+.17*Math.sin(13.2*age+i)+.09*Math.sin(21*age);
      this.brushLights[4*i+3] = flamePower(site,ws.t)*flicker;
    });
    gl.uniform4fv(gl.getUniformLocation(prog,"uBrush[0]"),this.brushLights);

    // Local dynamic lights and hull contact shadow
    gl.uniform3fv(gl.getUniformLocation(prog, "uApcPos"), apcState.pos);
    gl.uniform3fv(gl.getUniformLocation(prog, "uApcFwd"), apcState.forward);
    gl.uniform2f(gl.getUniformLocation(prog, "uApcLights"), apcState.leftHeadlight, apcState.rightHeadlight);


    const embPos = this.assets.manifest.physics.cabinEmberCenter || [-15.3, 22.1, -38.8];
    const cabinGlow = 1.15 - 0.6*smoothstep(cabinImpact,cabinImpact+.1,ws.t) + 1.45*smoothstep(8.4,11.2,ws.t);
    gl.uniform3fv(gl.getUniformLocation(prog, "uCabinEmberPos"), embPos);
    gl.uniform1f(gl.getUniformLocation(prog, "uCabinGlow"), ws.burnt || ws.panes ? 0 : cabinGlow);
    gl.uniform1f(gl.getUniformLocation(prog, "uBurnt"), ws.burnt ?? 0);
    gl.uniform1f(gl.getUniformLocation(prog, "uPanes"), ws.panes ?? 0);

    const sp0 = sparks[0] ? [...sparks[0].pos, sparks[0].intensity] : [0, 0, 0, 0];
    const sp1 = sparks[1] ? [...sparks[1].pos, sparks[1].intensity] : [0, 0, 0, 0];
    gl.uniform4fv(gl.getUniformLocation(prog, "uSpark0"), sp0);
    gl.uniform4fv(gl.getUniformLocation(prog, "uSpark1"), sp1);
  }

  _bindTreeGround(prog) {
    const {minX,minZ,maxX,maxZ} = HMAP_BOUNDS;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE12);
    gl.bindTexture(gl.TEXTURE_2D, this.terrainHeight.tex);
    gl.uniform1i(gl.getUniformLocation(prog, "uTreeGround"), 12);
    gl.uniform4f(gl.getUniformLocation(prog, "uGroundBounds"), minX, minZ, maxX-minX, maxZ-minZ);
  }

  _drawCarrier(prog, apcState) {
    const gl = this.gl, m = this.assets.meshes;
    gl.uniform1i(gl.getUniformLocation(prog,"uMode"), 2);
    gl.uniform1f(gl.getUniformLocation(prog,"uWreck"),apcState.wreck ? 1 : 0);
    gl.uniformMatrix4fv(gl.getUniformLocation(prog,"uModel"), false, apcState.hullMat);
    gl.uniform1f(gl.getUniformLocation(prog, "uApcWheelAngle"), apcState.wheelAngle);
    gl.uniform3fv(gl.getUniformLocation(prog, "uApcWheels"), this.apcWheelsFlat);
    gl.uniform1fv(gl.getUniformLocation(prog, "uApcWheelDrop"), apcState.wheelDrops);
    gl.bindVertexArray(m.apc.vao);
    gl.drawElements(gl.TRIANGLES, m.apc.numIndices, gl.UNSIGNED_INT, 0);
  }

  _drawSceneMeshes(prog, isShadow, t, apcState, wireInfo) {
    this._bindTreeGround(prog);
    const gl = this.gl;
    const m = this.assets.meshes;
    const uModel = gl.getUniformLocation(prog, "uModel");
    const uMode = gl.getUniformLocation(prog, "uMode");
    const uTreeP = gl.getUniformLocation(prog, "uTreeParams");
    const uTreeD = gl.getUniformLocation(prog, "uTreeDir");
    const uAfterSnap = gl.getUniformLocation(prog, "uAfterSnap");
    const uFlex = gl.getUniformLocation(prog, "uFlex");
    const uLoose = gl.getUniformLocation(prog, "uLoose");
    gl.uniform1i(uLoose,this.assets.bullet.numParts);
    const uSnowStrip = isShadow ? null : gl.getUniformLocation(prog, "uSnowStrip");

    // 1) Static Cabin/Barn/Fence Foundations & Surviving Lower Log Walls (mode 0)
    gl.uniform1i(uMode, 0);
    gl.uniformMatrix4fv(uModel, false, this.identityMat);
    if (uSnowStrip) gl.uniform1f(uSnowStrip, 0.0);
    const part = mesh => this.withoutCabin ? mesh.withoutCabin : mesh.numIndices;
    gl.bindVertexArray(m.structSta.vao);
    gl.drawElements(gl.TRIANGLES, this.ownHouse ? m.structSta.withoutCabin : m.structSta.numIndices, gl.UNSIGNED_INT, 0);

    // 2) Batched 60 Hz Bullet rigid bodies (mode 3)
    gl.uniform1i(uMode, 3);
    gl.bindVertexArray(m.structDyn.vao);
    gl.drawElements(gl.TRIANGLES, part(m.structDyn), gl.UNSIGNED_INT, 0);

    this._drawCarrier(prog, apcState);

    // 4) 6 Creosote Utility Poles (matrices already updated in polesWires.updateWires!) (mode 0)
    gl.uniform1i(uMode, 0);
    gl.bindVertexArray(m.pole.vao);
    for (const p of this.polesWires.poles) {
      gl.uniformMatrix4fv(uModel, false, p.mat);
      gl.drawElements(gl.TRIANGLES, m.pole.numIndices, gl.UNSIGNED_INT, 0);
    }

    // 5) 18 Live Dynamic Catenary / Snapping Power Wires (mode 0, main pass only)
    if (!isShadow && wireInfo.vertCount > 0) {
      gl.uniform1i(uMode, 0);
      gl.uniformMatrix4fv(uModel, false, this.identityMat);
      gl.bindVertexArray(this.polesWires.vao);
      gl.drawArrays(gl.TRIANGLES, 0, wireInfo.vertCount);
    }

    // 6) 24 Bare Winter Roadside Shrubs (mode 4)
    if (!isShadow) {
      gl.uniform1i(uMode, 4);
      gl.bindVertexArray(m.shrub.vao);
      for (const sh of this.shrubs) {
        const dt = t - sh.hitT;
        const whip = smoothstep(0, .18, dt) * (0.65 * Math.exp(-Math.max(0, dt - 0.25) * 1.1) + 0.35);
        mat4FromTRS(sh.mat, sh.x, sh.y, sh.z, sh.yaw, 0, 0, sh.sc, sh.sc, sh.sc);
        gl.uniformMatrix4fv(uModel, false, sh.mat);
        gl.uniform4f(uTreeP, 0.0, whip, 0.0, 0.0);
        gl.uniform4f(uTreeD, 0.0, 1.0, sh.sc, sh.phase);
        gl.drawElements(gl.TRIANGLES, m.shrub.numIndices, gl.UNSIGNED_INT, 0);
      }
    }

    // 7) 28 Hero Foreground & Midground Botanical Spruces (mode 1 — async bend, snow-strip, splinter snap!)
    gl.disable(gl.CULL_FACE); // double-sided feathery pine needle boughs!
    gl.uniform1i(uMode, 1);
    const spMeshes = [m.spruce0, m.spruce1, m.spruce2];
    for (const tr of this.heroTrees) {
      // After a snap individual branches can leave the original bounds.
      if(this.interactive && !isShadow && t<tr.hitT &&
          !inView(this.planes,tr.x,tr.y+.5*tr.height,tr.z,.85*tr.height)) continue;
      const st = evalHeroTreeState(tr, t);
      mat4FromTRS(tr.modelMat, tr.x, tr.y, tr.z, tr.yaw, 0, 0, tr.scale, tr.scale, tr.scale);
      gl.uniformMatrix4fv(uModel, false, tr.modelMat);
      // Transform world fallDir into tree-local XZ frame (rotate by -tree.yaw)!
      const cy = Math.cos(-tr.yaw), sy = Math.sin(-tr.yaw);
      const ldx = tr.fallDirX * cy + tr.fallDirZ * sy;
      const ldz = -tr.fallDirX * sy + tr.fallDirZ * cy;
      gl.uniform4f(uTreeP, st.calmSway, st.whipAmt, st.fallAngle, tr.breakH);
      gl.uniform4f(uTreeD, ldx, ldz, st.progress, tr.phase);
      gl.uniform1i(uLoose,this.assets.bullet.numParts+this.contacts.offsets[tr.idx]);
      gl.uniform1f(uAfterSnap, tr.survive ? 0 : t-tr.hitT-tr.snapDelay);
      gl.uniform4f(uFlex, st.curvature, st.branchKick, st.shear, st.crush);
      if (uSnowStrip) gl.uniform1f(uSnowStrip, st.snowStrip);
      const sm = spMeshes[tr.variant];
      gl.bindVertexArray(sm.vao);
      gl.drawElements(gl.TRIANGLES, sm.numIndices, gl.UNSIGNED_INT, 0);
    }
  }

  // Lighting and carrier pose for one instant. Perihelion supplies its own.
  sample(t) {
    return { ws: getWorldState(t), apcState: getApcState(t) };
  }

  _visibleForest() {
    const forest = this.valleyForest, all = forest.instances;
    if (!this.interactive) return forest.count;
    const visible = forest.visible ??= new Float32Array(all.length);
    let used = 0;
    for(let i=0;i<all.length;i+=8) {
      // Include the full swept height and downhill displacement.
      if(!inView(this.planes, all[i], all[i+1], all[i+2], 2.2*all[i+3]+3)) continue;
      for(let j=0;j<8;j++) visible[used++]=all[i+j];
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, forest.ivbo);
    if(used) gl.bufferSubData(gl.ARRAY_BUFFER,0,visible,0,used);
    return used/8;
  }

  render(cam, simTime, edges = null) {
    if(this.interactive) this.planes=sidePlanes(cam.viewProj);
    // All passes share the same camera, depth, time and spatial samples.
    this.shadowStart = (edges?.shadows ?? 0) * this.fullW;
    const gl = this.gl;
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.depthFunc(gl.LESS);
    gl.disable(gl.CULL_FACE);
    gl.blendEquation(gl.FUNC_ADD);
    this._pollGpuTimer();

    // Begin hardware GPU frame timer if supported
    let gpuQ = null;
    if (this.timerExt && this.pendingQueries.length < 4) {
      gpuQ = gl.createQuery();
      gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, gpuQ);
    }

    const { ws, apcState } = this.sample(simTime);
    this._uploadBulletPoses(simTime, apcState);
    const wireInfo = this.polesWires.updateWires(simTime, cam.pos);
    // Exact local acoustic/blast arrival time at active camera position (syncs dust, refraction, wave fade & audio!)
    const camWaveT = cameraArrival(cam.pos);

    // Compute Directional Shadow Camera tightly framing road, cabin, barn, fence, APC & 28 hero spruces!
    const shCenter = [-2.0, 21.0, -38.0];
    const shEye = [
      shCenter[0] + ws.keyDir[0] * 110.0,
      shCenter[1] + ws.keyDir[1] * 110.0,
      shCenter[2] + ws.keyDir[2] * 110.0,
    ];
    mat4LookAt(this.lightView, shEye, shCenter, [0, 1, 0]);
    mat4Ortho(this.lightProj, -66, 66, -54, 62, 5.0, 235.0);
    mat4Multiply(this.lightVP, this.lightProj, this.lightView);

    const tex = this.assets.textures;

    // =========================================================================
    // PASS 1: 2048x2048 DIRECTIONAL SHADOW MAP (with feathered needle cutout!)
    // =========================================================================
    if (this.flags.shadows) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      gl.useProgram(this.shadowProg);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.shadowProg, "uLightVP"), false, this.lightVP);
      gl.uniform1f(gl.getUniformLocation(this.shadowProg, "uTime"), simTime);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex.spruceAlbedo.tex);
      gl.uniform1i(gl.getUniformLocation(this.shadowProg, "uSpruceAlbedo"), 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.dynPoseTex);
      gl.uniform1i(gl.getUniformLocation(this.shadowProg, "uDynPoseTex"), 1);

      this._drawSceneMeshes(this.shadowProg, true, simTime, apcState, wireInfo);
    }

    // =========================================================================
    // PASS 2: FULL-RES HDR RGBA16F OPAQUE FORWARD PBR + SKY/OVERCAST DECK
    // =========================================================================
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrFbo);
    gl.viewport(0, 0, this.fullW, this.fullH);
    gl.depthMask(true);
    gl.clearColor(0.02, 0.04, 0.08, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // 2a) Full-Res Polar Twilight Sky + Molten-Gold Parting Overcast Cloud Deck
    this.volumetrics.renderSky(cam, ws);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    // 2b) Adaptive Alpine Winter Terrain (icy ruts, snow sparkle, frozen river, snow-streaked peaks!)
    gl.useProgram(this.terrainProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.terrainProg, "uViewProj"), false, cam.viewProj);
    this._bindCommonPbrUniforms(this.terrainProg, cam, ws, apcState, wireInfo.sparks, camWaveT);

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uShadowMap"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex.snowNormRough.tex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uSnowNormRough"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex.roadAlbedo.tex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uRoadAlbedo"), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, tex.roadNormRough.tex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uRoadNormRough"), 3);

    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_3D, this.volumetrics.noiseTex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uRelief"), 4);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.valleyForest.shadeTex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uGrove"), 5);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.tracks.texture);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg, "uTracks"), 6);
    gl.uniform4fv(gl.getUniformLocation(this.terrainProg, "uTrackBounds"), trackBounds);
    gl.uniform1f(gl.getUniformLocation(this.terrainProg, "uTrackSeconds"), this.trackSpan);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D,this.snow.texture);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg,"uSnowContacts"),7);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_2D,this.crust.tex);
    gl.uniform1i(gl.getUniformLocation(this.terrainProg,"uCrust"),8);
    gl.uniform1f(gl.getUniformLocation(this.terrainProg,"uCloseRoad"),this.reliefLevel);
    gl.uniform1f(gl.getUniformLocation(this.terrainProg,"uRolling"),ws.drive ?? -1);
    gl.bindVertexArray(this.terrain.vao);
    gl.drawElements(gl.TRIANGLES, this.terrain.numIndices, gl.UNSIGNED_INT, 0);

    // 2c) Clustered Valley Taiga Forest Spruces (folding progressively under Phase 3 shock wall!)
    gl.disable(gl.CULL_FACE);
    gl.useProgram(this.forestProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.forestProg, "uViewProj"), false, cam.viewProj);
    this._bindCommonPbrUniforms(this.forestProg, cam, ws, apcState, wireInfo.sparks, camWaveT);

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
    gl.uniform1i(gl.getUniformLocation(this.forestProg, "uShadowMap"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tex.spruceAlbedo.tex);
    gl.uniform1i(gl.getUniformLocation(this.forestProg, "uSpruceAlbedo"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex.spruceNormSnow.tex);
    gl.uniform1i(gl.getUniformLocation(this.forestProg, "uSpruceNormSnow"), 2);

    this._bindTreeGround(this.forestProg);
    gl.bindVertexArray(this.valleyForest.vao);
    const n = this._visibleForest();
    const indices = this.interactive && ws.burnt>.5 ? this.valleyForest.trunkIndices : this.valleyForest.numIndices;
    gl.drawElementsInstanced(gl.TRIANGLES, indices, gl.UNSIGNED_SHORT, 0, n);

    // 2d) Unified Hero PBR Meshes (Cabin, Barn, Fence, Bullet pieces, BTR-80, Poles, Wires, Shrubs, 28 Hero Spruces)
    gl.useProgram(this.meshProg);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.meshProg, "uViewProj"), false, cam.viewProj);
    this._bindCommonPbrUniforms(this.meshProg, cam, ws, apcState, wireInfo.sparks, camWaveT);

    const bindTex = (unit, name, tObj) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tObj);
      gl.uniform1i(gl.getUniformLocation(this.meshProg, name), unit);
    };
    bindTex(0, "uShadowMap", this.shadowTex);
    bindTex(1, "uSpruceAlbedo", tex.spruceAlbedo.tex);
    bindTex(2, "uSpruceNormSnow", tex.spruceNormSnow.tex);
    bindTex(3, "uBarkAlbedo", tex.barkAlbedo.tex);
    bindTex(4, "uBarkNormRough", tex.barkNormRough.tex);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_3D, this.volumetrics.noiseTex);
    gl.uniform1i(gl.getUniformLocation(this.meshProg, "uRelief"), 5);
    bindTex(6, "uLogNormRough", tex.logNormRough.tex);
    bindTex(7, "uArmorAlbedo", tex.armorAlbedo.tex);
    bindTex(8, "uArmorNormRough", tex.armorNormRough.tex);
    bindTex(9, "uBrickAlbedo", tex.brickAlbedo.tex);
    bindTex(10, "uBrickNormRough", tex.brickNormRough.tex);
    bindTex(11, "uDynPoseTex", this.dynPoseTex);

    this._drawSceneMeshes(this.meshProg, false, simTime, apcState, wireInfo);

    // =========================================================================
    // PASS 3: HALF-RES 3D VOLUMETRICS (Sparse Brickmap + Wilson + Exact Ray-Cylinder Shock Wall)
    // =========================================================================
    if (this.flags.volumetrics && edges?.plume !== 1) {
      this.volumetrics.renderVolumetrics(
        cam, ws, this.assets.brickmap, this.hdrDepthTex,
        this.terrainHeight.tex, HMAP_BOUNDS, this.valleyForest.shadeTex, this.terrain.valley.tex, camWaveT,
        this.hdrColorOnlyFbo, this.fullW, this.fullH, this.flags.quality, edges
      );
    }

    // =========================================================================
    // PASS 4: DETERMINISTIC MULTI-MASS GPU PARTICLES (Depth-Tested!)
    // =========================================================================
    if (this.flags.particles && edges?.particles !== 1) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdrColorOnlyFbo);
      gl.viewport(0, 0, this.fullW, this.fullH);
      if (edges?.particles) {
        const x = Math.round(edges.particles * this.fullW);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, 0, this.fullW - x, this.fullH);
      }
      this.particles.render(cam, ws, camWaveT, this.hdrDepthTex, this.assets.heat.texture, this.assets.brickmap.wake.trajectories, this.volumetrics.noiseTex, apcState.pos);
      gl.disable(gl.SCISSOR_TEST);
    }

    // =========================================================================
    // PASS 5: MULTI-LEVEL KAWASE HDR BLOOM + AGX FILMIC TONEMAPPING -> SCREEN
    // =========================================================================
    this.post.render(this.hdrColorTex, ws, this.flags.exposure, camWaveT, this.hdrDepthTex, cam, this.assets.heat.texture, edges?.lens ?? 0,
      this.flags.volumetrics && edges?.plume!==1 ? this.volumetrics.histTex[this.volumetrics.histIdx] : null, edges?.plume ?? 0);

    if (gpuQ) {
      gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      this.pendingQueries.push(gpuQ);
    }

    return { ws, apcState };
  }
}
