import { bubbleSites, ruptured } from "./bubbles.js";
import { getForgeCameraTarget } from "./cinematography.js?v=3";
import { ANVIL_FACE, COAST_ANGLES, COAST_LEVELS } from "./impact-wave.js?v=2";
import { eruptionBranch } from "./eruption.js?v=1";
import { curtainPoint } from "./curtain.js?v=10";
import {createCeiling,outlets} from "./ceiling.js?v=12";
import { createLake, forgeVents } from "./surge.js?v=16";
// FX Lab: Living Volcano — "Forge in the Volcano" (v5.1, 3D WebGL2 + Fluid Ballistic Splashes + Chladni Anvil + Web Audio).
// Built up in 8 stacked educational eras (with A|B split comparison & live interactivity):
//   0: 1996  two scrolling noise layers + palette lookup
//   1: 2010  2-phase Valve flow map swirling around the basalt ridge
//   2: 2015  one temperature field -> HDR blackbody glow + folded dark pahoehoe crust
//   3: 2018  lava as the light source: jagged obsidian silhouettes, rim-light, specular, burblers
//   4: 2026  atmosphere: fiery volcanic height fog, soft-particle smoke plumes, embers, heat haze, mip bloom
//   5: SIM   384x384 wave/heat/crest simulation driving real 3D vertex-displaced magma waves & lowering lake
//   6: FALLS volumetric 3D ceiling lava falls + 5,400 GPU-instanced fluid ballistic magma fountains
//   7: FORGE 5-act 47 s forging choreography with Chladni black-ash & molten-gold anvil close-ups, eruption & audio

import {
  clamp, lerp, smoothstep, makeLookAt, makePerspective,
  FULL_VS, linkPrograms, makeTex2D, hdrFormat,
} from "../../src/gl-utils.js";
import {
  buildLavaSeaMesh, buildVolcanoEnvironmentMesh,
  buildLavaFallTubeGeo, buildBillboardQuadGeo, bakeShoreHeight,
} from "./mesh.js?v=19";
import {
  SIM_FS, SKY_BG_FS, LAVA_VS, LAVA_FS, ROCK_VS, ROCK_FS, SHELF_DEPTH_FS,
  ANVIL_VS, ANVIL_FS, FALL_VS, FALL_FS, SPLASH_VS, SPLASH_FS,
  SMOKE_VS, SMOKE_FS, POST_FS, CONTACT_VS, CONTACT_FS, LAYERS_FS,
} from "./shaders.js?v=20";
import { createVolcanoAudio } from "./audio.js?v=10";

import { contactGeometry, createContactSystem, ribbonGeometry, CONTACT_STRIDE, SHEET_CAPACITY } from "./contact.js?v=19";
import { AIR_FS, airNoise, bakeSmokeLighting } from "./air.js?v=19";

import { createSmith, hammerStroke, restingStroke, forgeStroke, BLOWS, BLOW_POWER, STROKES, SMITH_ORIGIN } from "./smith.js?v=17";
import { decodeForgeMeshes } from "./forge-mesh.js?v=7";

const meshResponse = await fetch(new URL("./forge-mesh.bin?v=12", import.meta.url));
if (!meshResponse.ok) throw new Error("Forge geometry: " + meshResponse.status);
const forgeMeshes = decodeForgeMeshes(await meshResponse.arrayBuffer());

// Keep packed color, AO and normal channels independent of image alpha.
async function basaltMap(name, flatPixel) {
  const url = new URL("./shelf-" + name + ".webp", import.meta.url);
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error("HTTP " + response.status);
    return await createImageBitmap(await response.blob(), {
      premultiplyAlpha:"none", colorSpaceConversion:"none"
    });
  } catch (error) {
    console.warn("Volcano basalt map unavailable", name, error);
    return {width:1,height:1,pixel:new Uint8Array(flatPixel)};
  }
}
const basaltAlbedo = await basaltMap("color-ao", [46,51,58,197]);
const basaltNormal = await basaltMap("surface", [128,128,128,211]);
function uploadBasalt(gl, image) {
  if(image.pixel)return makeTex2D(gl,1,1,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,gl.LINEAR,image.pixel,gl.REPEAT);
  const tex=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,image);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  return tex;
}

const MAX_PULSES = 4, N_GEYSERS = 10;
const SIM_N = 384, SIM_DT = 1 / 60, LOW_LEVEL = -4.0;
// Recurring mouths between reefs. Coordinates are in the lake XZ plane;
// each pressure pulse feeds the surface, ballistics, local light and sound.
const VENT_BEATS = [
  [6.8,0,.62], [7.6,2,.48], [8.2,4,1.14], [9.4,1,.65], [10.1,0,.52],
  [11.4,5,1.28], [12.4,3,.75], [13.1,2,.47], [17.6,0,.58], [20.1,3,.54],
  [22.7,1,.57], [24.7,2,.56], [25.22,4,.72], [26.58,0,.70], [27.12,1,.55],
  [28.85,3,.61], [31.3,2,.64], [32.86,5,1.18], [33.7,0,.66], [35.9,1,.56],
  [37.22,2,.76],
];
const ANVIL_POS = [0.62, 6.20, 0.0];


// GPU-instanced fluid ballistic splash ring buffer (torn magma sheets + liquid droplets + anvil sparks)
const MAX_SPLASHES = 5400;
const SPLASH_FLOATS = 12;

// Static GPU-instanced soft-particle smoke plumes + rising embers
const N_SMOKE = 115;
const N_EMBERS = 240;
const N_ATMOS = N_SMOKE + N_EMBERS;

const FORGE_LOOP = 47;
const ACTS = [
  [0,  "ACT I · THE SLEEPING LAKE"],
  [6,  "ACT II · THE COMMAND"],
  [14, "ACT III · THE OFFERING"],
  [24, "ACT IV · THE FORGING"],
  [38, "ACT V · THE ERUPTION"],
];
const MODES = [[1, 2], [2, 4], [3, 5], [1, 6], [2, 3], [4, 6]];

function mulMat4(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    out[c * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8]  * b2 + a[12] * b3;
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9]  * b2 + a[13] * b3;
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

// Both backends receive identical event, camera, contact and skeletal data.
export async function createVolcanoEffect(gl, opts = {}) {
  const lavaGeo = buildLavaSeaMesh(140, 180, 66.0);
  const envGeo = buildVolcanoEnvironmentMesh();
  const anvilGeo = forgeMeshes.anvil;
  const smith = createSmith();
  const smithGeo = forgeMeshes.smith;
  // A fixed light-space volume encloses the bench and the cast silhouettes.
  // Resolution depends on the physical work area and stays fixed on resize.
  const shadowSize=512, shadowUnit=8;
  const shelfView=makeLookAt([-4.92,11.44,-2.76],[0,7,0],[0,1,0]);
  const shelfFrame=mulMat4(new Float32Array([
    .25,0,0,0, 0,.25,0,0, 0,0,-1/7,0, 0,0,-1,1
  ]),shelfView);
  const trace = contactGeometry([
    { mesh: envGeo, origin: [0, 0, 0] },
    { mesh: anvilGeo, anvil: true, origin: ANVIL_POS },
  ]);
  const shoreField=bakeShoreHeight(envGeo);
  const lake=createLake(shoreField);
  const contact=createContactSystem(trace,lake);
  const vAudio=createVolcanoAudio(opts.audio || null,shoreField,outlets);
  const ribbon = ribbonGeometry();
  const fallGeo = buildLavaFallTubeGeo(22, 36);
  // ---- GPU-instanced velocity-aligned fluid ballistic splashes & droplets VAO ----
  const quadGeo = buildBillboardQuadGeo();
  const splashData = new Float32Array(MAX_SPLASHES * SPLASH_FLOATS);
  const blockSize=32;
  const splashBlockEnd=new Float64Array(Math.ceil(MAX_SPLASHES/blockSize)).fill(-Infinity);
  let splashBase=0;
  let splashHead = 0;
  let splashChanged = 0,
    splashUsed = 0,
    splashUntil = -1;
  function resetSpray() {
    splashHead = 0;
    splashChanged = 0;
    splashUsed = 0;
    splashUntil = -1;
    splashBlockEnd.fill(-Infinity);
    contact.reset();
    tongueLight.fill(0);
  }

  // ---- Static GPU-instanced volcanic smoke plumes & rising embers VAO ----
  const atmosData = new Float32Array(N_ATMOS * 8);
  {
    let seed = 1337;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    let p = 0;
    for (let i = 0; i < N_SMOKE; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = 14.0 + Math.pow(rnd(), 0.72) * 40.0;
      const mouth=i>=21 && i<35 ? forgeVents[(i-21)%forgeVents.length] : null;
      atmosData[p++] = mouth ? mouth[0]+Math.cos(a)*1.3 : Math.cos(a)*rad;
      atmosData[p++] = 0;
      atmosData[p++] = mouth ? mouth[1]+Math.sin(a)*1.3 : Math.sin(a)*rad;
      atmosData[p++] = 5.5 + rnd() * 9.0;
      atmosData[p++] = rnd();
      atmosData[p++] = 0.032 + rnd() * 0.042;
      atmosData[p++] = 0.0;
      atmosData[p++] = 15.0 + rnd() * 17.0;
    }
    for (let i = 0; i < N_EMBERS; i++) {
      const a = rnd() * Math.PI * 2;
      const rad = 3.0 + rnd() * 44.0;
      const atForge=i<16, nearby=.32+(rad-3.)*.063;
      atmosData[p++] = atForge ? ANVIL_FACE[0]+Math.cos(a)*nearby : Math.cos(a)*rad;
      atmosData[p++] = atForge ? ANVIL_FACE[1]+.38+.27*Math.sin(a*4.) : 0;
      atmosData[p++] = atForge ? ANVIL_FACE[2]+Math.sin(a)*nearby : Math.sin(a)*rad;
      atmosData[p++] = (.048+rnd()*.095)*(atForge ? .072 : 1);
      atmosData[p++] = rnd();
      atmosData[p++] = 0.06 + rnd() * 0.12;
      atmosData[p++] = atForge ? 2 : 1;
      atmosData[p++] = 22.0 + rnd() * 16.0;
    }
  }
  let materialTime = 0;
  let simCur = 0, simAcc = 0;
  const strikes = [];
  let level = 0, levelTarget = 0, wet = 0;
  let simTime = 0, heatView = false, heatHaze = true, curStage = 7;

  const coatStamps=new Float32Array(12*4);
  let simSteps=0;
  const tongueLight=new Float32Array(4);
  const vent = new Float32Array(4), farVent = new Float32Array(4);
  // One uniform-buffer upload feeds all opaque, contact and participating-media draws.
  const lightData=new Float32Array((8+24)*4);
  let lastDrawCalls = 0;
  let lastTriangles = 0, lastWork={};
  const emptyLayer=new Float32Array(4);

  let gpu, fallbackReason;
  if (opts.params?.get("renderer") === "webgpu") {
    try {
      const { createForgeGPU } = await import("./webgpu.js?v=5");
      gpu = await createForgeGPU(opts.canvas, {
        lavaGeo, envGeo, smithGeo, anvilGeo, ribbon, fallGeo, shoreField,
        basaltAlbedo, basaltNormal, coast:lake.coast, maxSpray:MAX_SPLASHES,
        smithOrigin: SMITH_ORIGIN, anvilOrigin: ANVIL_POS, shelfFrame, shadowSize,
        contactCapacity:contact.data.length / CONTACT_STRIDE, sheetCapacity:SHEET_CAPACITY,
      });
    } catch (error) {
      fallbackReason=error.message;
      console.warn("Volcano WebGPU unavailable, using WebGL2",error);
    }
  }
  let renderer = gpu || webGLRenderer();
  let simOk = renderer.simOk;
  let rendererButton;
  function showSwitch(visible){
    if (!opts.canvas) return;
    if (!rendererButton && visible) {
      rendererButton=document.createElement("button");
      rendererButton.id="volcanoRenderer";
      rendererButton.type="button";
      rendererButton.addEventListener("click",()=>{
        const url=new URL(location.href);
        url.searchParams.set("renderer",gpu?"webgl2":"webgpu");
        location.assign(url);
      });
      document.getElementById("resetBtn")?.after(rendererButton);
    }
    if (rendererButton) {
      rendererButton.hidden=!visible;
      rendererButton.textContent=gpu?"→ WebGL2":"→ WebGPU";
      rendererButton.title=gpu?"Switch to WebGL2":"Try the WebGPU simulation";
    }
  }
  function clearSim() {
    materialTime=0;
    lake.reset();
    renderer.reset();
  }

  function landOnRock(point,amount,heat) {
    if (Math.hypot(point[0]-.62,point[2])<2) vAudio.foley("quench",Math.min(1,Math.sqrt(amount)*4)*heat,point);
  }
  function landInLake(point, amount, heat, speed) {
    const [x, y, z] = point;
    const strength = Math.min(0.7, Math.cbrt(amount) * (0.45 + speed * 0.18));
    if(strikes.length<12)strikes.push([x,z,-strength,Math.max(.68,Math.cbrt(amount)*2.6),0]);
    vAudio.impactPool(point,amount,speed);
    // The rebound and the heat impulse originate at the same intersection.
    for (let i = 0; i < 4; i++) {
      const angle = i * Math.PI / 2 + x + z;
      emitSplash(x, y + 0.03, z, simTime, Math.cos(angle) * strength * 2,
        0.7 + strength * 2.8, Math.sin(angle) * strength * 2,
        0.38 + strength * 0.32, 0.035 + strength * 0.05, 1, heat);
    }
  }

  function stepSim(dt=SIM_DT,draw=simOk,clock=simTime) {
    const s=strikes.shift();
    lake.step(level,s,dt);
    if(!draw){
      if(!simOk)contact.takeStamps(coatStamps);
      return;
    }
    if(gpu) {
      const count=contact.takeStamps(coatStamps);
      const power=clock===simTime ? erupt : (clock>=38.2 ? Math.exp(-(clock-38.2)*.45) : 0);
      gpu.simulate({dt,clock,level,strike:s,wave:lake.wave,coatStamps,count,erupt:power,cool,stage:curStage});
    } else renderer.simulate(s,clock);
  }

  // ---- Fluid Ballistic Magma Splash & Droplet Spawners ("mega chlupanie do góry"!) ----
  function emitSplash(ox, oy, oz, launchT, vx, vy, vz, life, size, kind = 1, heat = 1.0, seed = Math.random(), tileHit=null) {
    if(simTime>splashUntil && splashUsed){
      splashUsed=0;splashHead=0;splashChanged=0;
    }
    // Keep the 48-byte instance. A negative heat packs a cutoff in 1/1024 s
    // and fractional emissivity; the original lifetime still times sheet tears.
    let cutoff=0;
    if(tileHit)cutoff=contact.book(splashHead,tileHit,launchT,size*.22,heat);
    else if(kind>=0 && kind<1.5) {
      cutoff=contact.schedule(splashHead,[ox,oy,oz],[vx,vy,vz],kind>.5 && kind<.9?12:19.5,
        level,launchT,kind===0?size*.33:size*.84,heat);
    }else contact.cancel(splashHead);
    const packedHeat=cutoff ? -(1+Math.ceil(cutoff*1024)+heat*.25) : heat;
    const o = splashHead * SPLASH_FLOATS;
    splashData[o + 0] = ox; splashData[o + 1] = oy; splashData[o + 2] = oz; splashData[o + 3] = launchT;
    splashData[o + 4] = vx; splashData[o + 5] = vy; splashData[o + 6] = vz; splashData[o + 7] = life;
    splashData[o + 8] = size; splashData[o + 9] = seed; splashData[o + 10] = kind; splashData[o + 11] = packedHeat;
    const block=Math.floor(splashHead/blockSize);
    splashBlockEnd[block]=Math.max(splashBlockEnd[block],launchT+(cutoff||life));
    splashHead = (splashHead + 1) % MAX_SPLASHES;
    splashChanged=Math.min(MAX_SPLASHES,splashChanged+1);
    splashUsed=Math.min(MAX_SPLASHES,splashUsed+1);
    splashUntil=Math.max(splashUntil,launchT+(cutoff||life));
  }

  // Eight adjacent quads share one sheet trajectory. Two beads leave its torn lip.
  // The ten records use the same instance format and draw as the distant spray.
  const curtainRecords = 10;
  function emitCurtain(x, y, z, start, vx, vy, vz, life, width, heat) {
    const seed = Math.random();
    const origin=[x,y,z],vel=[vx,vy,vz];
    for(let piece=0;piece<8;piece++){
      const lane=piece%4,u=(lane+.5)/4,h=(Math.floor(piece/4)+.5)/2;
      let prev=curtainPoint(origin,vel,life,width,seed,u,h,lane,0),impact=null;
      for(let j=1;j<=16;j++){
        const t=life*j/16,now=curtainPoint(origin,vel,life,width,seed,u,h,lane,t);
        const hit=trace(prev,now);
        if(hit && hit.point[1]>level-.035){
          const d=Math.hypot(...now.map((v,k)=>v-prev[k]));
          const f=Math.hypot(...hit.point.map((v,k)=>v-prev[k]))/Math.max(.00001,d);
          impact={...hit,time:life*(j-1+f)/16,velocity:now.map((v,k)=>(v-prev[k])*16/life)};
          break;
        }
        prev=now;
      }
      emitSplash(x,y,z,start,vx,vy,vz,life,width,-1-piece,heat,seed,impact);
    }
    for(let wing=0;wing<2;wing++){
      const lane=1+wing,u=(lane+.44)/4,h=.78+.055*Math.sin(seed*11+wing);
      const t=life*(.41+.10*seed+.14*wing);
      const at=curtainPoint(origin,vel,life,width,seed,u,h,lane,t);
      const earlier=curtainPoint(origin,vel,life,width,seed,u,h,lane,t-.008);
      const v=at.map((a,k)=>(a-earlier[k])/.008);
      const r=width*(.033+.032*((seed*5.7+wing*.37)%1));
      emitSplash(...at,start+t,...v,life-t,r,1,heat,seed);
    }
  }

  function spawnGeyserBurst(x, z, power = 1.0, count = 240) {
    const p = clamp(power, 0.35, 1.65);
    // Layer A: Torn viscous fluid magma plumes/curtains rising from the fountain column (kind = 0)
    const families = Math.max(1, Math.floor(count * .24 / curtainRecords));
    const sheets = families * curtainRecords;
    for (let i = 0; i < families; i++) {
      const a = Math.random() * Math.PI * 2;
      const phase=i/Math.max(1,families-1);
      const rad = Math.random() * .43 * p;
      const speedH = (.46 + Math.random() * 1.65) * p;
      const speedY = (12.7 + Math.random()*3.2) * p * (1-.24*phase);
      emitCurtain(
        x + Math.cos(a) * rad, level - 0.2, z + Math.sin(a) * rad,
        simTime + phase*(.63+.23*p) + Math.random()*.09,
        Math.cos(a) * speedH, speedY, Math.sin(a) * speedH,
        speedY * (.088 + Math.random() * .018), (.51 + Math.random() * .76) * p,
        0.95 + Math.random() * 0.35
      );
    }
    // Layer B: Dense shower of heavy liquid magma droplets & dark cooling clots arcing outward (kind = 1)
    const drops = count - sheets;
    for (let i = 0; i < drops; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = (.18 + Math.random() * 1.25) * p;
      const speedH = (1.2 + Math.random() * 5.3) * p;
      const speedY = (8.5 + Math.random() * 10.2) * p;
      emitSplash(
        x + Math.cos(a) * rad, level - 0.1, z + Math.sin(a) * rad,
        simTime + Math.random() * (.62+.25*p),
        Math.cos(a) * speedH, speedY, Math.sin(a) * speedH,
        speedY * .105 + .12, (.075 + Math.random() * .15) * Math.sqrt(p),
        1, 0.72 + Math.random() * 0.65
      );
    }
  }

  function spawnShoreSpray(bank,dir,power) {
    let seed=(Math.round((bank[0]+70)*9371+(bank[1]+70)*1231)>>>0);
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    for(let i=0;i<48;i++){
      const lateral=(random()-.5)*3.9;
      const x=bank[0]-dir[1]*lateral,z=bank[1]+dir[0]*lateral;
      const speed=(.8+random()*2.2)*power, pinch=random();
      const grit=i%5!==0;
      emitSplash(x,level+.12,z,simTime+.23*pinch,-dir[0]*speed+.7*lateral,
        (3.+pinch*6.5)*power,-dir[1]*speed-.54*lateral,.70+.50*pinch,
        grit ? .04+.07*pinch : .20+.20*pinch, grit ? .8 : .58, .86+.29*pinch,random());
    }
  }

  // Small torn beads inherit the shedding rim's momentum. Their seeds are
  // local to the tear so the other stage effects keep their random sequence.
  function spawnRimDrops(point, velocity, dir, width, seed) {
    for (let i=0; i<16; i++) {
      const angle=i*2.39996+seed*3.1;
      const mass=.5+.5*Math.cos(angle*2.6);
      const side=Math.sin(angle)*width*(.4+.68*mass);
      const clot=i%4===0;
      const radius=clot ? width*(.10+.17*mass) : .026+.07*mass;
      const retained=clot ? .55+.38*mass : .78+.24*mass;
      emitSplash(point[0]-dir[1]*side, point[1]-.42*mass, point[2]+dir[0]*side,
        simTime, velocity[0]*retained-dir[1]*side*1.35+.64*Math.cos(angle),
        velocity[1]*retained+2.4*Math.sin(angle*1.8), velocity[2]*retained+dir[0]*side*1.35,
        .73+.64*mass, radius, clot ? .58 : .8, .83+.38*mass, mass);
    }
  }

  function spawnAnvilSparks(power = 1.0, at = simTime) {
    // Short, heavy ejecta actually land on the steel and cool there.
    for(let j=0;j<9;j++){
      const a=j*2.39996+power, speed=.39+.082*j;
      emitSplash(.62+.048*Math.cos(a),7.151,.042*Math.sin(a),at,
        Math.cos(a)*speed,(.44+.088*j)*power,Math.sin(a)*speed,.54,.011+j*.0006,
        1,1.08+.16*Math.cos(j),.13+.09*j);
    }
    for (let i = 0; i < 120; i++) {
      const a = Math.random() * Math.PI * 2;
      const scale=i%3!==0;
      const spdH = (scale ? 1.25 : .76) + Math.random()*(scale ? 3.3 : 3.6);
      const spdY = (scale ? .55 : 1.1) + Math.random()*(scale ? 1.65 : 3.75);
      emitSplash(
        ANVIL_FACE[0] + (Math.random() - 0.5) * 0.10,
        ANVIL_FACE[1] + 0.024,
        ANVIL_FACE[2] + (Math.random() - 0.5) * 0.15,
        at + Math.random() * 0.032,
        Math.cos(a) * spdH, spdY * power, Math.sin(a) * spdH,
        (scale ? .28 : .34) + Math.random() * .52, .006 + Math.random() * .011,
        scale ? 3 : 2, (scale ? .60 : 1.1) + Math.random() * .24
      );
    }
  }

  function spawnLakeStrikeSplash(x, z, strength = 1.0) {
    for (let i = 0; i < 36; i++) {
      const a = Math.random() * Math.PI * 2;
      emitSplash(
        x + Math.cos(a) * 0.8, level - 0.15, z + Math.sin(a) * 0.8,
        simTime + Math.random() * 0.12,
        Math.cos(a) * (1.8 + Math.random() * 4.8), (9.0 + Math.random() * 9.5) * strength, Math.sin(a) * (1.8 + Math.random() * 4.8),
        0.95 + Math.random() * 0.75, 0.85 + Math.random() * 1.15, 0, 0.95
      );
    }
    for (let i = 0; i < 120; i++) {
      const a = Math.random() * Math.PI * 2;
      emitSplash(
        x + Math.cos(a) * 0.9, level - 0.1, z + Math.sin(a) * 0.9,
        simTime + Math.random() * 0.15,
        Math.cos(a) * (2.2 + Math.random() * 7.8), (10.5 + Math.random() * 12.5) * strength, Math.sin(a) * (2.2 + Math.random() * 7.8),
        1.15 + Math.random() * 1.0, 0.065 + Math.random() * 0.13, 1, 0.88 + Math.random() * 0.45
      );
    }
  }

  // Thick cores and side branches share the existing instanced tube draw.
  // Store the launch data once. The leading bulb detaches ballistically
  // at the same instant the tube neck closes.
  const spines=[];
  function eruptSpine(x,z,a,start,vy,speed,radius,seed){
    const y=level+lake.sample(x,z)-.48;
    const split=vy/19.5*(.68+.21*Math.cos(seed));
    spines.push({x,y,z,a,start,vy,speed,radius,seed,split});
    const dx=Math.cos(a)*speed,dz=Math.sin(a)*speed;
    for(let j=0;j<4;j++){
      const side=Math.sin(seed+2.4*j)*j;
      emitSplash(x+dx*split,y+split*(vy-9.75*split),z+dz*split,
        start+split,dx+side,vy-19.5*split-j*.45,dz-side*.47,
        3.4,radius*(j===0?.68:.16),1,1.19,.48+.41*Math.sin(seed+j));
    }
  }
  function spawnEruptionWall() {
    spines.length=0;
    // A broad low fan precedes the high column and two lateral aftershocks.
    // Keep the 24 curtains, 32 splitting cores and 720 ballistic parcels
    // within the existing launch buffer.
    for(let i=0;i<24;i++){
      const {x,z,azimuth:a,delay,vertical:vy,outward:v}=eruptionBranch(i);
      const start=simTime+delay;
      const radius=.89+.29*Math.sin(i*1.72)+.34*Math.random();
      eruptSpine(x,z,a,start,vy*.96,v*.79,radius,i*1.92);
      if(i%3===0)eruptSpine(x,z,a+.72,start+.13,vy*.68,v*1.21,.56,i*1.21);
      emitCurtain(x,level-.3,z,start,
        Math.cos(a)*v,vy,Math.sin(a)*v,vy*.102+.11+Math.random()*.23,
        radius*(2.18+Math.random()*1.14),.97+Math.random()*.29);
    }
    for(let i=0;i<720;i++){
      const {x,z,azimuth,delay,vertical,outward}=eruptionBranch(i%24);
      const a=azimuth+(Math.random()-.5)*1.74;
      const r=Math.random()*2.2;
      const v=outward*(.42+.99*Math.random());
      const vy=vertical*(.51+.65*Math.random());
      const size=.048+.21*Math.random()**2;
      emitSplash(x+Math.cos(a)*r,level-.18,z+Math.sin(a)*r,
        simTime+delay+.43*Math.random(),Math.cos(a)*v,vy,Math.sin(a)*v,
        vy*.104+.23,size,1,.76+Math.random()*.51);
    }
  }

  // ---- Analytic pulses + click strikes ----
  const pulses = new Float32Array(MAX_PULSES * 4);
  let pulseIdx = 0;
  function addPulse(x, z, strength = 1) {
    const o = pulseIdx * 4;
    pulses[o] = x; pulses[o + 1] = z; pulses[o + 2] = simTime; pulses[o + 3] = strength;
    pulseIdx = (pulseIdx + 1) % MAX_PULSES;
    if (strikes.length < 10) strikes.push([x, z, 1.35 * strength, 2.8, 0]);
    if (curStage >= 5) spawnLakeStrikeSplash(x, z, strength);
    vAudio.playLakeStrike(strength,[x,level+.2,z]);
  }
  const ventsForSpray=bubbleSites();
  function ruptureSpray(start,end){
    for(const site of ventsForSpray){
      const {x,z,phase,rate}=site;
      if(!ruptured(site,start,end) || !lake.isOpenWater(x,z,level))continue;
      const y=level+lake.sample(x,z);
      // Deterministic satellites don't consume the random sequence of the
      // main eruption. Their ballistic paths use the usual contact queue.
      for(let j=0;j<4;j++){
        const a=phase*17+j*2.4, dx=Math.sin(a),dz=Math.cos(a);
        const speed=1.1+.44*dz;
        emitSplash(x+dx*.32,y+.07,z+dz*.32,end,dx*speed,2.7+rate*5+dx,dz*speed,
          .63,.047+.024*dz,1,1.16,.5+.48*dx);
      }
    }
  }
  function setLowered(on) { levelTarget = on ? LOW_LEVEL : 0; }

  // ---- Lava falls + geysers ----
  const ceiling=createCeiling();
  const fallU=ceiling.columns;
  // The opaque melt pass also carries a short, fed column at each open vent.
  const meltSections=new Float32Array(ceiling.sections.length+(N_GEYSERS+32)*4);
  const meltShapes=new Float32Array(meltSections.length);
  let fallsOn=false;
  const geyserU = new Float32Array(N_GEYSERS * 4);
  let geyserIdx = 0;
  const pendingGeysers = [];

  function queueGeyser(delay, x, z, strength) {
    pendingGeysers.push([simTime + delay, x, z, strength]);
    pendingGeysers.sort((a, b) => a[0] - b[0]);
  }
  function eruptGeysers(count = 5, rMin = 16, rMax = 34, power = 0.95) {
    const a0 = Math.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = a0 + (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.7;
      const rad = rMin + Math.random() * (rMax - rMin);
      queueGeyser(i * 0.16 + Math.random() * 0.12, Math.sin(a) * rad, Math.cos(a) * rad,
        clamp(power * (0.75 + Math.random() * 0.55), 0.35, 1.45));
    }
  }

  function ventBurst(x,z,power) {
    geyserU.set([x,z,simTime,power],geyserIdx*4);
    geyserIdx=(geyserIdx+1)%N_GEYSERS;
    spawnGeyserBurst(x,z,power,Math.round(44+106*power*power));
  }

  function updateColumns(dt) {
    ceiling.step(dt,fallsOn,level,lake.sample,(point,amount,heat,speed)=>{
      landInLake(point,amount,heat,speed);
      if(amount<.04)return;
      // The heavy drop lifts a broken crown around its impact. Both the
      // return spray and cooling gas start at the displaced water surface.
      const [x,y,z]=point;
      const scale=Math.min(1,Math.cbrt(amount)*1.43);
      for(let k=0;k<38;k++){
        const a=2.39996*k+x;
        const seed=.5+.5*Math.sin(k*17.73+z);
        const v=scale*(2.2+4.7*seed);
        const lift=scale*speed*(.17+.28*seed*seed);
        emitSplash(x+Math.cos(a)*.38,y+.028,z+Math.sin(a)*.38,simTime+k*.0026,
          Math.cos(a)*v,lift,Math.sin(a)*v,.16+lift/9.75,scale*(.056+.117*(1.-seed)),1,heat,seed);
      }
    },(x,y,z,r,seed)=>{
      // Pull hot flecks off the thinning neck. They share the parent's
      // gravity and separate with different angular and vertical velocities.
      for(let j=0;j<16;j++){
        const a=2.39996*j+seed;
        const t=.014*j;
        const u=.5+.5*Math.sin(13.57*j+seed);
        const side=.41+.84*u;
        emitSplash(x+.38*r*Math.cos(a),y+r*(.67+u)-t*(4.25+6*t),z+.34*r*Math.sin(a),
          simTime+t,.22+side*Math.cos(a),-2.7-12*t+1.93*u,side*Math.sin(a),
          2.4,r*(.043+.087*u*u),.7,1.08,u);
      }
    });
    while (pendingGeysers.length && pendingGeysers[0][0] <= simTime) {
      const [,x,z,power] = pendingGeysers.shift();
      if(!lake.isOpenWater(x,z,level))continue;
      ventBurst(x,z,power);
      if (strikes.length < 12) strikes.push([x,z,1.28*power,1.25+1.35*power,0]);
      vAudio.playGeyser(power,[x,level+1.6,z]);
    }
  }

  // ---- The Smith, Forging Timeline, Camera Shake & Director Cuts ----
  const gust=new Float32Array(3);
  let impactTime=-Infinity;
  let stroke = restingStroke, kneel = 0, cym = 0, cool = 0, flash = 0, erupt = 0, shake = 0;
  let cymMode = MODES[0], blowCount = 0;
  let swingT = -1, manualKind=0;
  function windUp(){
    if(swingT>=0)return;
    manualKind=STROKES[blowCount%STROKES.length];
    swingT=0;
  }
  const manualContactAt=.46;
  let smithClockOffset=0;
  let forgeT = 0;
  let directorCutEnabled = true;

  function forgeSurge(power, giant = false, lakeLevel = level) {
    contact.burst(lakeLevel,power,giant,s=>strikes.push(s));
  }
  function hammerBlow(power = 1) {
    smith.impact(power);

    cymMode = MODES[blowCount % MODES.length];
    const modeIdx = blowCount;
    blowCount++;
    cym = 1.0;
    impactTime=simTime;
    gust[1]=clamp(power,0,1.8);
    gust[2]=blowCount*2.39996;
    flash = Math.max(flash, 0.18 * power);
    shake = Math.max(shake, 0.38 * power);

    forgeSurge(power);
    spawnAnvilSparks(power);
    vAudio.playHammerBlow(power, modeIdx);
  }

  function eruption() {
    flash = 0.85;
    erupt = 1.0;
    shake = 0.95;
    fallsOn = false;

    forgeSurge(1.45,true);
    spawnEruptionWall();
    eruptGeysers(N_GEYSERS, 16, 38, 1.3);
    vAudio.playEruption([0,level+3,-20]);
  }

  const FORGE_EVENTS = [
    ...VENT_BEATS.map(([time, site, power]) => [time, () => queueGeyser(0,...forgeVents[site],power)]),
    [14.5, () => setLowered(true)],
    [16.5, () => { fallsOn = true; }],
    ...BLOWS.map((t,i) => [t, () => hammerBlow(BLOW_POWER[i])]),
    [38.2, eruption],
    [44.2, () => setLowered(false)],
  ];

  function resetForge() {
    smith.reset();
    stroke=restingStroke; kneel=0;
    smithClockOffset=-simTime;
    forgeT = 0; blowCount = 0; cym = 0; cool = 0; flash = 0; erupt = 0; shake = 0;
    impactTime=-Infinity; gust.fill(0); swingT = -1;
    spines.length=0;
    fallsOn = false; ceiling.reset(); setLowered(false);
    pendingGeysers.length = 0; geyserU.fill(0); geyserIdx=0;
  }

  function updateForge(dt) {
    const prev = forgeT;
    forgeT += dt;
    for (const [t, fn] of FORGE_EVENTS) if (prev < t && forgeT >= t) fn();
    stroke = forgeStroke(forgeT,prev);
    kneel = smoothstep(14, 16, forgeT) * (1 - smoothstep(23.5, 25, forgeT));
    cool = .74*smoothstep(40.4, 43.65, forgeT) * (1 - smoothstep(43.7, FORGE_LOOP, forgeT));
    if (forgeT >= FORGE_LOOP) {
      forgeT %= FORGE_LOOP; blowCount=0; cym=0;
      smith.renewBillet();
    }
  }

  function currentAct() {
    let name = ACTS[0][1];
    for (const [t, n] of ACTS) if (forgeT >= t) name = n;
    return name;
  }

  let directed = null;
  function cameraFrame(cam){
    const onTrack=directed && directed.yaw===cam.yaw && directed.dist===cam.dist &&
      directed.pitch===cam.pitch && directed.lookY===cam.lookY;
    const aim=directorCutEnabled && curStage===7 ? cam.pivot ?? (onTrack?directed.pivot:null) : null;
    // Smoothly pivot lookAt target toward the Chladni anvil face whenever zooming in close!
    const closeBlend = smoothstep(8.0, 3.8, cam.dist);
    const portrait=smoothstep(7.23,7.63,cam.lookY)*closeBlend;
    const roof=smoothstep(9.5,14.,cam.lookY)*(1-closeBlend);
    // At working distance, keep the smith left of centre and the wet bank
    // inside the orbit. A world-space pivot stays put when the player drags.
    const shelf=(1-closeBlend)*(1-smoothstep(12,21,cam.dist));
    const tx = aim?.[0] ?? lerp(-14*roof, ANVIL_FACE[0], closeBlend)-portrait*.93+1.55*shelf;
    const ty = aim?.[1] ?? lerp(cam.lookY, ANVIL_FACE[1], closeBlend)+portrait*.59;
    const tz = aim?.[2] ?? lerp(-12*roof, ANVIL_FACE[2], closeBlend)-.88*shelf;

    const cp = Math.cos(cam.pitch);
    let eyeX = tx + Math.sin(cam.yaw) * cp * cam.dist;
    let eyeY = ty + Math.sin(cam.pitch) * cam.dist;
    let eyeZ = tz + Math.cos(cam.yaw) * cp * cam.dist;

    if (shake > 0.005) {
      const amp = shake * shake * (closeBlend > 0.5 ? 0.035 : 0.36);
      eyeX += Math.sin(simTime * 53.0) * amp;
      eyeY += Math.cos(simTime * 67.0) * amp * 0.85;
    }

    const eye = [eyeX, eyeY, eyeZ];
    const target = [tx, ty, tz];
    const near = 0.22, far = 220.0;
    const fovRad = (cam.fovDeg * Math.PI) / 180;
    const view = makeLookAt(eye, target, [0, 1, 0]);
    const camRight = [view[0], view[4], view[8]];
    const camUp    = [view[1], view[5], view[9]];
    const camFwd   = [-view[2], -view[6], -view[10]];

    const tanHalfFov=Math.tan(fovRad*.5);
    return {eye,view,camRight,camUp,camFwd,near,far,fovRad,tanHalfFov,portrait};
  }


  const api = {
    addPulse, setLowered, eruptGeysers,
    hammerBlow(power=1) {
      manualKind=STROKES[blowCount%STROKES.length];
      hammerBlow(power);
      swingT=manualContactAt;
      stroke=hammerStroke(0);
      smith.evaluate(simTime+smithClockOffset,stroke.lift,kneel,stroke.work,stroke);
    },
    setFalls: (on) => { fallsOn = !!on; },
    setHeatHaze: (on) => { heatHaze=!!on; },
    setHeatView: (on) => { heatView = !!on; },
    setDirectorCut: (on) => { directorCutEnabled = !!on; },
    setForgeTime: (t) => {
      resetForge();
      strikes.length=0;
      resetSpray();
      clearSim();
      forgeT = Math.max(0, t);
      const low = t >= 14.5 && t < 44.2, falls = t >= 16.5 && t < 38.2;
      setLowered(low); level = low ? LOW_LEVEL : 0;
      fallsOn=falls;
      for(let elapsed=0;elapsed<Math.min(t,42)-16.5;elapsed+=1/60)
        ceiling.step(1/60,elapsed<21.7,level,lake.sample);
      blowCount = BLOWS.filter(b => b <= t).length;
      cymMode = MODES[Math.max(0, blowCount - 1) % MODES.length];
      const lastBlow = BLOWS.filter(b => b <= t).pop();
      if (lastBlow !== undefined && t - lastBlow < 1.8) {
        cym = Math.exp(-(t - lastBlow) * 0.4);
        impactTime=simTime-(t-lastBlow);
        gust[1]=BLOW_POWER[blowCount-1]; gust[2]=blowCount*2.39996;
        spawnAnvilSparks(BLOW_POWER[blowCount-1],impactTime);
      }
      if (t >= 38.2 && t < 41.2) {
        erupt = Math.exp(-(t - 38.2) * 0.45);
        flash = Math.exp(-(t - 38.2) * 2.5) * 0.35;

        spawnEruptionWall();
      }
      // Reconstruct recent GPU motion on a diagnostic seek. Older events need
      // only their contact and thermal history, keeping expensive draws bounded.
      renderer.beginSimulation?.();
      const warmFrom=Math.max(0,t-6);
      for(let clock=warmFrom;clock<Math.min(BLOWS[0],t)-1e-6;clock+=SIM_DT)
        stepSim(SIM_DT,simOk,clock);
      // Seeking into the first backswing must restore momentum and planted
      // feet as well as the hammer target. No loose iron exists before blow 1.
      const firstContact=Math.min(BLOWS[0],forgeT);
      for(let clock=Math.max(0,firstContact-3);clock<firstContact-1e-8;){
        const dt=Math.min(1/60,firstContact-clock);
        clock+=dt;
        const pose=forgeStroke(clock), crouch=smoothstep(14,16,clock)*(1-smoothstep(23.5,25,clock));
        smith.tick(dt,clock,pose.lift,crouch,contact.probeHeat,undefined,pose.work,pose);
      }
      const events = [...BLOWS, 38.2].filter((at) => at <= t);
      for (let i = 0; i < events.length; i++) {
        const at = events[i],
          giant = at === 38.2;
        const power=giant?1.45:BLOW_POWER[i];
        if (!giant) smith.impact(power);
        forgeSurge(power, giant, LOW_LEVEL);
        const elapsed = (events[i + 1] ?? t) - at;
        // A replayed cold deposit remains present after the next blow.
        for (let age = 0; age < Math.min(elapsed, 14); age += 1 / 60) {
          const dt=Math.min(1/60,elapsed-age);
          stepSim(dt,simOk && at+age>=warmFrom,at+age);
          const displayClock=simTime;
          simTime=displayClock+(at+age+dt-t);
          contact.arrive(simTime,level);
          contact.step(dt,level,null,null,spawnShoreSpray,spawnRimDrops);
          simTime=displayClock;
          const pose=forgeStroke(at+age+dt);
          smith.tick(dt,at+age+dt,pose.lift,0,contact.probeHeat,undefined,pose.work,pose);
        }
      }

      for(const [at,site,power] of VENT_BEATS){
        const age=t-at;
        if(age<0 || age>4.5)continue;
        const [x,z]=forgeVents[site], clock=simTime;
        simTime=clock-age;
        if(lake.isOpenWater(x,z,level))ventBurst(x,z,power);
        simTime=clock;
      }
      renderer.endSimulation?.();
      stroke=forgeStroke(t);
      kneel=smoothstep(14,16,t)*(1-smoothstep(23.5,25,t));
      smithClockOffset=t-simTime;
      smith.evaluate(t,stroke.lift,kneel,stroke.work,stroke);
      // Force immediate director camera cut on the very next frame!
      directed = null;
    },
    getContactStats: ()=>({...contact.getStats(),ceilingImpacts:ceiling.landings,ceilingSections:ceiling.count}),
    getSmithState: smith.state,
    getAudioState: vAudio.stats,
    setAudioCamera(cam,aspect){
      const f=cameraFrame(cam);
      vAudio.setListener(f.eye,f.camRight,f.camUp,f.camFwd,f.tanHalfFov*aspect,f.tanHalfFov);
    },
    prepareAudio: vAudio.loaded,
    getForgeCamera: () => getForgeCameraTarget(forgeT),
    getTime: () => simTime,
    getLevel: () => level,
    getForgeTime: () => forgeT,
    getPerfStats: () => gpu ? gpu.stats() : ({ ...lastWork, drawCalls: lastDrawCalls, triangles: lastTriangles, simN: SIM_N, maxSplashes: MAX_SPLASHES }),
    getRendererInfo: () => ({ backend:gpu?"webgpu":"webgl2",fallbackReason,adapter:gpu?.adapter }),
    getCanvas: () => gpu?.canvas || gl.canvas,
  };

  return {
    id: "volcano",
    get backend(){return gpu?"webgpu":"webgl2";},
    get usesExternalCanvas(){return !!gpu;},
    keepCanvasInput: true,
    get gpuCanvas(){return gpu?.canvas;},
    getUrlParams: () => gpu ? {renderer:"webgpu"} : {},
    maxPixels: 1200000,
    defaultCamera: {
      yaw: -0.14, pitch: 0.08, dist: 29, lookY: 6.4, fovDeg: 48,
      minDist: 1.35, maxDist: 44, minPitch: -0.02, maxPitch: 1.22,
      autoOrbitSpeed: 0.022,
    },

    setVisible(isVis) {
      vAudio.setVisible(isVis);
      gpu?.setVisible(isVis);
      showSwitch(isVis);
      if (isVis && window.FXLAB) window.FXLAB.volcano = api;
    },
    enterStep(stepIdx) {
      curStage = stepIdx;
      impactTime=-Infinity; gust.fill(0);
      directed = null;
      resetSpray();
      ceiling.reset();
      strikes.length=0;
      clearSim();
      if (stepIdx === 6) {
        fallsOn = true; setLowered(true); cool = 0; flash = 0; erupt = 0;
        eruptGeysers(4, 16, 32, 0.95);
      } else if (stepIdx === 7) {
        resetForge();
      } else {
        fallsOn = false; setLowered(false); cool = 0; flash = 0; erupt = 0;
      }
    },
    onReset() {
      heatView = false;
      simTime=0; simAcc=0; simSteps=0; simCur=0; pulseIdx=0;
      pulses.fill(0);
      strikes.length = 0;
      resetSpray();
      levelTarget = 0; level = 0; wet = 0;
      resetForge();
      if(curStage===6){fallsOn=true;setLowered(true);}
      stroke = restingStroke; kneel = 0;
      directed = null;
      clearSim();
    },
    triggerAction(actionId) {
      if (actionId === "heat") heatView = !heatView;
      else if (actionId === "level") setLowered(levelTarget === 0);
      else if (actionId === "geyser") eruptGeysers(5, 16, 33, 1.0);
      else if (actionId === "blow") windUp();
    },
    isActionActive(actionId) {
      if (actionId === "heat") return heatView;
      if (actionId === "level") return levelTarget !== 0;
      return false;
    },
    onKeyDown(ev) {
      if (ev.target?.closest?.("input, textarea, select")) return false;
      const k = ev.key.toLowerCase();
      if (k === "t") { heatView = !heatView; return true; }
      if (k === "l") { setLowered(levelTarget === 0); return true; }
      if (k === "f") { fallsOn = !fallsOn; return true; }
      if (k === "g") { eruptGeysers(5, 16, 33, 1.0); return true; }
      if (k === "h") { windUp(); return true; }
      return false;
    },
    onCanvasClick(ndcX, ndcY, w, h, step, cam) {
      const {eye,camFwd,camRight,camUp,tanHalfFov:th}=cameraFrame(cam);
      const ax = ndcX * th * (w / Math.max(1, h)), ay = ndcY * th;
      const dx = camFwd[0] + camRight[0] * ax + camUp[0] * ay;
      const dy = camFwd[1] + camRight[1] * ax + camUp[1] * ay;
      const dz = camFwd[2] + camRight[2] * ax + camUp[2] * ay;
      if (dy > -1e-3) return;
      const t = (level - eye[1]) / dy;
      const x = eye[0] + dx * t, z = eye[2] + dz * t;
      if (Math.hypot(x, z) > 56) return;
      addPulse(x, z, 1.0);
    },
    stepAutoOrbit(cam, dt) {
      if (curStage === 7 && directorCutEnabled) {
        directed = getForgeCameraTarget(forgeT);
        const {yaw,pitch,dist,lookY}=directed;
        Object.assign(cam,{yaw,pitch,dist,lookY});
      } else {
        cam.yaw += 0.022 * dt;
      }
    },
    getTechBadge(stepIdx) {
      if (fallbackReason) return "WEBGL2 · WEBGPU UNAVAILABLE";
      if (gpu && !heatView) return "WEBGPU · " + (stepIdx===7 ? currentAct() : gpu.badge(stepIdx));
      if (heatView) return "DEBUG · TEMPERATURE + FLOW";
      if (stepIdx === 7) return currentAct();
      return [
        "1996 · UV SCROLL + PALETTE",
        "2010 · 2-PHASE FLOW MAP",
        "2015 · BLACKBODY + PAHOEHOE CRUST",
        "2018 · LAVA AS LIGHT SOURCE",
        "2026 · VOLCANIC FOG · SMOKE · BLOOM",
        simOk ? "384² 3D WAVE + CREST SIMULATION" : "SIMULATION NEEDS FLOAT TARGETS",
        "CEILING SEEPS + BALLISTIC SPRAY",
      ][stepIdx] || "WEBGL2";
    },
    resize(w, h) {
      renderer.resize(w,h);
    },
    update(dt, paused) {
      vAudio.update(dt,{isPaused:paused,fallState:fallU,patchLights:contact.lights,coolAmt:cool,eruptAmt:erupt,stage:curStage});

      if (paused) return;
      simTime += dt;
      if(curStage>=3 && cool<.65)vAudio.bubbles(simTime-dt,simTime,level);

      if (curStage >= 7) updateForge(dt);
      else {
        stroke = restingStroke;
        kneel += (0 - kneel) * Math.min(1, dt * 3);
      }

      if (swingT >= 0) {
        const before = swingT;
        swingT += dt;
        if (before < manualContactAt && swingT >= manualContactAt) hammerBlow(BLOW_POWER[blowCount%BLOW_POWER.length]);
        const age=before<manualContactAt && swingT>=manualContactAt?0:swingT-manualContactAt;
        stroke=hammerStroke(age,1,manualKind,manualContactAt);
        if (age>0 && stroke===restingStroke) swingT = -1;
      }

      cym *= Math.exp(-dt * 0.28);
      flash *= Math.exp(-dt * 2.4);
      erupt *= Math.exp(-dt * 0.45);
      shake *= Math.exp(-dt * 4.5);

      const prev = level;
      level += (levelTarget - level) * Math.min(1, dt * 0.65);
      if (Math.abs(levelTarget - level) < 0.004) level = levelTarget;
      wet = Math.max(wet - dt * 0.06, 0);
      if (level < prev) wet = Math.min(1, wet + (prev - level) * 0.95);
      if (level > prev) wet = Math.max(0, wet - (level - prev) * 0.85);

      updateColumns(dt);
      if(curStage>=6 && cool<.65)ruptureSpray(simTime-dt,simTime);
      if (curStage >= 5) {
        let remain = dt;
        while (remain > 0.000001) {
          const substep = Math.min(1 / 60, remain);
          contact.arrive(simTime-remain+substep,level,landOnRock);
          contact.step(substep, level, landInLake, landOnRock, spawnShoreSpray, spawnRimDrops);
          smith.tick(substep,simTime+smithClockOffset-remain+substep,stroke.lift,kneel,contact.probeHeat,vAudio.foley,stroke.work,stroke);
          remain -= substep;
        }
      }

      if(curStage<5) smith.evaluate(simTime+smithClockOffset,stroke.lift,kneel,stroke.work,stroke);
      simAcc=Math.min(simAcc+dt,SIM_DT*3);
      if(simOk) renderer.beginSimulation?.();
      while(simAcc>=SIM_DT){stepSim();simAcc-=SIM_DT;}
      if(simOk) renderer.endSimulation?.();
    },
    render(w, h, step, split, cam) {
      if(gpu?.lost) {
        fallbackReason="GPU device lost";
        gpu.canvas.remove();
        gpu=null;
        renderer=webGLRenderer();
        simOk=renderer.simOk;
        opts.canvas.style.opacity="";
        showSwitch(true);
        splashChanged=splashUsed;
      }
      renderer.resize(w,h);
      const aspect = w / Math.max(1, h);
      const fix = (st) => (!simOk && st === 5 ? 4 : st);
      const stageLeft = fix(split.enabled ? step.compareLeft : step.stage);
      const stageRight = fix(split.enabled ? step.compareRight : step.stage);
      const splitX = split.enabled ? clamp(split.pos, 0, 1) : 0.0;
      curStage = Math.max(stageLeft, stageRight);

      const {eye,view,camRight,camUp,camFwd,near,far,fovRad,tanHalfFov,portrait}=cameraFrame(cam);
      vAudio.setListener(eye,camRight,camUp,camFwd,tanHalfFov*aspect,tanHalfFov,splitX,stageLeft,stageRight);
      const proj=makePerspective(fovRad,aspect,near,far);
      const viewProj=mulMat4(proj,view);
      gust[0]=Math.min(8,Math.max(0,simTime-impactTime));
      const countContact = curStage >= 5 ? contact.pack(level) : 0;
      if(countContact)tongueLight.set(contact.tip);
      else tongueLight.fill(0);
      vent.fill(0); farVent.fill(0);
      let meltCount=ceiling.count;
      meltSections.set(ceiling.sections);
      meltShapes.set(ceiling.shapes);
      for (let i=0;i<N_GEYSERS;i++){
        const o=i*4, age=simTime-geyserU[o+2], power=geyserU[o+3];
        if(!power || age<0 || age>4.5)continue;
        const x=geyserU[o], z=geyserU[o+1];
        const rise=Math.max(0,age*(13.9*power-9.75*age));
        if(curStage>=6 && rise>.06){
          const offset=meltCount++*4;
          const root=level+lake.sample(x,z)-.35;
          meltSections.set([x,z,root,root+rise+.12],offset);
          meltShapes.set([(.54+.67*power)*Math.min(1,rise),-1,age,x*.31+z*.83],offset);
        }
        const src=x*x+z*z<20*20 ? vent : farVent;
        const intensity=power*power*(1-Math.exp(-age*8))*Math.exp(-age*.99);
        if(intensity<=src[3])continue;
        src.set([x,level+.35+rise*.78,z,intensity]);
      }
      if(curStage>=6)for(const jet of spines){
        const age=simTime-jet.start;
        if(age<=0)continue;
        const shed=Math.min(1,Math.max(0,(age-jet.split)/(.52+.28*jet.split)));
        const height=age*(jet.vy-9.75*age)*(1-.94*shed*shed);
        if(shed>=1 || height<.05)continue;
        const offset=meltCount++*4;
        meltSections.set([jet.x,jet.z,jet.y,jet.y+height],offset);
        meltShapes.set([jet.radius*Math.min(1,height)*(1-shed*shed),
          -2-jet.speed*age*(1-shed),age/jet.split,jet.a],offset);
      }
      const lightUpload=curStage>=4 && !heatView;
      if(lightUpload){
        lightData.fill(0,0,24);
        if(curStage>=5)lightData.set(contact.lights);
        lightData.set(tongueLight,16);
        lightData.fill(0,124);
        if(curStage>=6){
          lightData.set(vent,20); lightData[23]*=6.5;
          lightData.set(farVent,124); lightData[127]*=6.5;
        }
        lightData.set(smith.updateBlockers(),24);
        lightData.set(ceiling.lamp,120);
      }
      const frame={w,h,eye,viewProj,camRight,camUp,camFwd,near,far,tanHalfFov,aspect,portrait,
        stageLeft,stageRight,splitX,countContact,meltCount,lightUpload};
      if(gpu) {
        gpu.render({...frame,simTime,level,cool,erupt,flash,heatView,heatHaze,
          smith,gust,cymMode,ceilingCount:curStage>=6?ceiling.count:0,sheetCount:countContact ? contact.sheetCount : 0,focus:cam.dist,wave:lake.wave,lightData,contacts:contact.data,meltSections,meltShapes,
          splashHead,splashChanged,splashUsed,splashData});
        splashChanged=0;
      } else renderer.render(frame);
    },
  };

  // All WebGL resources, including the legacy simulation, are lazy.
  function webGLRenderer() {
    gl ??= opts.getWebGL();
    const fmt = hdrFormat(gl);

    const [
      progSim, progBg, progLava, progRock, progAnvil,
      progFall, progSplash, progSmoke, progPost, progContact, progAir, progLayers, progShelfDepth,
    ] = linkPrograms(gl, [
      [FULL_VS, SIM_FS],
      [FULL_VS, SKY_BG_FS],
      [LAVA_VS, LAVA_FS],
      [ROCK_VS, ROCK_FS],
      [ANVIL_VS, ANVIL_FS],
      [FALL_VS, FALL_FS],
      [SPLASH_VS, SPLASH_FS],
      [SMOKE_VS, SMOKE_FS],
      [FULL_VS, POST_FS],
      [CONTACT_VS, CONTACT_FS],
      [FULL_VS, AIR_FS],
      [FULL_VS, LAYERS_FS],
      [ROCK_VS, SHELF_DEPTH_FS],
    ]);

    const uLoc = (p, names) => Object.fromEntries(names.map(n => [n, gl.getUniformLocation(p, n)]));
    const rayUniforms = ["uDepth", "uEye", "uRight", "uUp", "uForward", "uLens"];
    const forgeUniforms = ["uTerrain", "uForgeLevel", "uContact", "uTongue", "uThermal", "uHasThermal"];
    const layerUniforms = ["uAccumulate", "uMedia", "uOpaqueDepth"];
    const uLayers = uLoc(progLayers, ["uDepth", "uAir", "uLayers", "uSplitX", "uStageLeft", "uStageRight"]);
    const uAir = uLoc(progAir, ["uImpactWave",
      ...rayUniforms,
      ...forgeUniforms,
      "uNoise",
      "uShore",
      "uTime",
      "uLevel",
      "uCool",
      "uGust",
      "uVent",
    ]);
    const uContact = uLoc(progContact, [
      ...forgeUniforms,
      "uCamPos",
      "uViewProj",
      "uRes",
      "uTime",
      "uHeatView",
      "uSplitX",
      "uStageLeft",
      "uStageRight",
    ]);

    const uSim = uLoc(progSim, ["uImpactWave","uImpactCoast","uStamps[0]","uStampBounds","uStampCount","uPrev", "uFlux", "uLevel", "uTime", "uStrike", "uDirected", "uShore", "uPrevCrust", "uMaterialTime"]);
    const uBg = uLoc(progBg, [
      "uCamRight", "uCamUp", "uCamFwd", "uTanHalfFov", "uAspect", "uTime",
      "uSplitX", "uErupt", "uCool", "uLevel", "uStageLeft", "uStageRight",
    ]);
    const uLava = uLoc(progLava, ["uImpactWave","uImpactCoast",
      "uCrust", "uSurfaceFlux", "uMaterialTime",
      "uViewProj", "uSim", "uLevel", "uTime", "uSplitX", "uSimOn", "uErupt", "uCool",
      "uStageLeft", "uStageRight", "uPulse", "uRes", "uCamPos", "uHeatView",
      "uFall", "uGeyser", "uCym",
      ...forgeUniforms,
    ]);
    const uRock = uLoc(progRock, ["uBasaltColor","uBasaltSurface","uImpactWave","uStoneFilm",
      "uViewProj", "uIsSmith", "uSmithOrigin", "uJointDQ[0]", "uBurn", "uBillet", "uDetail", "uWork", "uIronGlow", "uTime",
      "uRes", "uCamPos", "uSplitX", "uLevel", "uWet", "uErupt", "uFlash", "uHeatView",
      "uStageLeft", "uStageRight", "uFall", "uGeyser", "uCym",
      ...forgeUniforms,
    ]);
    const uAnvil = uLoc(progAnvil, [
      "uViewProj", "uAnvilOrigin", "uIronGlow", "uImpactAge", "uRes", "uCamPos", "uTime", "uSplitX",
      "uLevel", "uErupt", "uFlash", "uHeatView", "uStageLeft", "uStageRight", "uCym",
      ...forgeUniforms,
    ]);
    const uFall = uLoc(progFall, [
      "uViewProj", "uSections", "uShapes", "uLevel", "uTime",
      "uRes", "uCamPos", "uSplitX", "uErupt", "uStageLeft", "uStageRight", "uCym",
    ]);
    const uSplash = uLoc(progSplash, [
      ...layerUniforms,
      "uViewProj", "uCamPos", "uCamRight", "uCamUp", "uTime", "uLevel",
      "uRes", "uSplitX", "uErupt", "uStageLeft", "uStageRight", "uCym",
    ]);
    const uSmoke = uLoc(progSmoke, [
      ...forgeUniforms,
      ...layerUniforms,
      "uPositive","uNegative","uFalls","uGust","uCamPos","uTongue",
      "uViewProj", "uCamRight", "uCamUp", "uTime", "uLevel", "uErupt",
      "uDepth", "uRes", "uNear", "uFar", "uSplitX", "uStageLeft", "uStageRight", "uCym",
    ]);
    const uPost = uLoc(progPost, [
      ...rayUniforms,...forgeUniforms,"uAir","uLevel","uResolved","uVent","uHaze","uGust","uFocusPoint","uLeak",
      "uSrc", "uTime", "uSplitX", "uHeatView", "uFlash", "uErupt", "uStageLeft", "uStageRight",
    ]);

    const vaoEmpty = gl.createVertexArray();

    function makeIndexedVao(verts, indices, attribs, idxType = gl.UNSIGNED_INT) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
      const ebo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      for (const [loc, size, stride, offset] of attribs) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, offset * 4);
      }
      gl.bindVertexArray(null);
      return { vao, count: indices.length, idxType };
    }

    const meshLava = makeIndexedVao(lavaGeo.verts, lavaGeo.indices, [[0, 4, 4, 0]]);
    const meshEnv = makeIndexedVao(envGeo.verts, envGeo.indices, [
      [0, 3, 9, 0], [1, 3, 9, 3], [2, 2, 9, 6], [3, 1, 9, 8],
    ]);

    const meshAnvil = makeIndexedVao(anvilGeo.verts, anvilGeo.indices, [
      [0, 3, 9, 0], [1, 3, 9, 3], [2, 2, 9, 6], [3, 1, 9, 8],
    ], gl.UNSIGNED_SHORT);

    const meshSmith = makeIndexedVao(smithGeo.verts, smithGeo.indices, [
      [0, 3, 9, 0], [1, 3, 9, 3], [2, 2, 9, 6], [3, 1, 9, 8],
    ], gl.UNSIGNED_SHORT);

    const shelfDepth=gl.createTexture(), shelfFB=gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D,shelfDepth);
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT16,shadowSize,shadowSize);
    for(const param of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,param,gl.CLAMP_TO_EDGE);
    for(const param of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,param,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL);
    gl.bindFramebuffer(gl.FRAMEBUFFER,shelfFB);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,shelfDepth,0);
    gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error("Forge shadow depth target");
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    for(const program of [progRock,progAnvil]){
      gl.useProgram(program);
      gl.uniform1i(gl.getUniformLocation(program,"uShelfDepth"),shadowUnit);
      gl.uniformMatrix4fv(gl.getUniformLocation(program,"uShelfFrame"),false,shelfFrame);
    }
    const uDepth=uLoc(progShelfDepth,["uViewProj","uIsSmith","uSmithOrigin","uJointDQ[0]","uDetail","uWork"]);
    gl.useProgram(progShelfDepth);
    gl.uniformMatrix4fv(uDepth.uViewProj,false,shelfFrame);
    let shadowPose=-1;
    function drawShelfDepth(){
      gl.bindFramebuffer(gl.FRAMEBUFFER,shelfFB);
      gl.viewport(0,0,shadowSize,shadowSize);
      gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.disable(gl.BLEND);
      gl.depthMask(true);gl.depthFunc(gl.LEQUAL);gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(progShelfDepth);
      gl.uniform1f(uDepth.uIsSmith,0);
      gl.bindVertexArray(meshEnv.vao);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.45,2);
      gl.drawElements(gl.TRIANGLES,envGeo.shelfIndices,meshEnv.idxType,0);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.uniform1f(uDepth.uIsSmith,-1);
      gl.uniform3fv(uDepth.uSmithOrigin,ANVIL_POS);
      gl.bindVertexArray(meshAnvil.vao);
      gl.drawElements(gl.TRIANGLES,meshAnvil.count,meshAnvil.idxType,0);
      gl.uniform1f(uDepth.uIsSmith,1);
      gl.uniform3fv(uDepth.uSmithOrigin,SMITH_ORIGIN);
      gl.uniform4fv(uDepth["uJointDQ[0]"],smith.joints);
      gl.uniform4fv(uDepth.uDetail,smith.detail);
      gl.uniform4fv(uDepth.uWork,smith.workpiece);
      gl.bindVertexArray(meshSmith.vao);
      gl.drawElements(gl.TRIANGLES,meshSmith.count,meshSmith.idxType,0);
      shadowPose=smith.poseVersion;
    }

    const impactCoast=makeTex2D(gl,COAST_ANGLES,COAST_LEVELS,gl.RG8,gl.RG,gl.UNSIGNED_BYTE,gl.LINEAR,lake.coast);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
    const shoreTex = makeTex2D(
      gl,
      192,
      192,
      gl.R8,
      gl.RED,
      gl.UNSIGNED_BYTE,
      gl.LINEAR,
      shoreField,
    );
    const basaltColor=uploadBasalt(gl,basaltAlbedo), basaltSurface=uploadBasalt(gl,basaltNormal);
    const noiseTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, noiseTex);
    const noise = airNoise();
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, 32, 32, 32, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
    const smokeAtlas = bakeSmokeLighting(noise);
    const smokeMaps = [smokeAtlas.positive, smokeAtlas.negative].map((bytes) =>
      makeTex2D(
        gl,
        smokeAtlas.width,
        smokeAtlas.height,
        gl.RGBA8,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        gl.LINEAR,
        bytes,
      ),
    );
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const meshContact = makeIndexedVao(ribbon.verts, ribbon.indices, [[0, 3, 3, 0]], gl.UNSIGNED_SHORT);
    gl.bindVertexArray(meshContact.vao);
    const lastContactData = new Float32Array(contact.data.length).fill(NaN);
    const contactVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, contactVbo);
    gl.bufferData(gl.ARRAY_BUFFER, contact.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, CONTACT_STRIDE * 4, 16 * i);
      gl.vertexAttribDivisor(i + 1, 1);
    }
    gl.bindVertexArray(null);

    const meshFall = makeIndexedVao(fallGeo.verts, fallGeo.indices, [[0, 4, 4, 0]], gl.UNSIGNED_SHORT);
    const vaoSplash = gl.createVertexArray();
    gl.bindVertexArray(vaoSplash);
    const vboSplashQuad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboSplashQuad);
    gl.bufferData(gl.ARRAY_BUFFER, quadGeo.verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    const eboSplashQuad = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eboSplashQuad);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadGeo.indices, gl.STATIC_DRAW);
    const vboSplashInst = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboSplashInst);
    gl.bufferData(gl.ARRAY_BUFFER, splashData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 0);  gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 16); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 48, 32); gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    const vaoSmoke = gl.createVertexArray();
    gl.bindVertexArray(vaoSmoke);
    const vboQuad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboQuad);
    gl.bufferData(gl.ARRAY_BUFFER, quadGeo.verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    const eboQuad = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eboQuad);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, quadGeo.indices, gl.STATIC_DRAW);
    const vboAtmos = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboAtmos);
    gl.bufferData(gl.ARRAY_BUFFER, atmosData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);  gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16); gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    // ---- HDR Scene FBO + Depth Texture + Depth Copy FBO ----
    let bufW = 0, bufH = 0;
    let texScene = null, texDepth = null, texDepthCopy = null;
    let fboScene = null, fboDepthCopy = null, fboAir=null, texAir=null;
    let airW=1,airH=1, fboLayers=null, texLayers=null;

    function allocTargets(w, h) {
      if (w === bufW && h === bufH) return;
      if (texAir) gl.deleteTexture(texAir);
      if (fboAir) gl.deleteFramebuffer(fboAir);
      airW = Math.max(1, Math.ceil(w / 2));
      airH = Math.max(1, Math.ceil(h / 2));
      texAir = makeTex2D(gl, airW, airH, fmt.internalFmt, fmt.fmt, fmt.type, gl.LINEAR);
      fboAir = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboAir);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texAir, 0);

      if (texScene) gl.deleteTexture(texScene);
      if (texDepth) gl.deleteTexture(texDepth);
      if (texDepthCopy) gl.deleteTexture(texDepthCopy);
      if (fboScene) gl.deleteFramebuffer(fboScene);
      if (fboDepthCopy) gl.deleteFramebuffer(fboDepthCopy);
      bufW = w; bufH = h;

      texScene = makeTex2D(gl, w, h, fmt.internalFmt, fmt.fmt, fmt.type, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

      const makeDepthTex = () => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      texDepth = makeDepthTex();
      texDepthCopy = makeDepthTex();

      fboScene = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texScene, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texDepth, 0);

      if (fmt.isFloat) {
        if (fboLayers) gl.deleteFramebuffer(fboLayers);
        if (texLayers) gl.deleteTexture(texLayers);
        texLayers = makeTex2D(gl, w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.NEAREST);
        fboLayers = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboLayers);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texLayers, 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texDepth, 0);
      }

      fboDepthCopy = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fboDepthCopy);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texDepthCopy, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // ---- 384x384 RGBA16F ping-pong lake wave/heat/crest simulation ----
    const simOk = fmt.isFloat;
    const simTex = [], crustTex = [], fluxTex = [], simFbo = [];
    function clearTargets(){
      if (!simOk) return;
      for (const f of simFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    if (simOk) {
      for (let i = 0; i < 2; i++) {
        simTex[i] = makeTex2D(gl, SIM_N, SIM_N, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
        crustTex[i] = makeTex2D(gl, SIM_N, SIM_N, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR);
        fluxTex[i] = makeTex2D(gl, SIM_N, SIM_N, gl.RG16F, gl.RG, gl.HALF_FLOAT, gl.NEAREST);
        simFbo[i] = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, simFbo[i]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, simTex[i], 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, crustTex[i], 0);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, fluxTex[i], 0);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
      }
      clearTargets();
    }
    function bindImpactWave(u){
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D,impactCoast);
      gl.uniform1i(u.uImpactCoast,6);
      gl.uniform4fv(u.uImpactWave,lake.wave);
    }
    function simulate(s,clock){
      gl.bindFramebuffer(gl.FRAMEBUFFER, simFbo[1 - simCur]);
      gl.viewport(0, 0, SIM_N, SIM_N);
      gl.useProgram(progSim);
      bindImpactWave(uSim);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, simTex[simCur]);
      materialTime += SIM_DT;
      gl.uniform1f(uSim.uMaterialTime, materialTime);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, crustTex[simCur]);
      gl.uniform1i(uSim.uPrevCrust, 2);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D,fluxTex[simCur]); gl.uniform1i(uSim.uFlux,3);
      gl.uniform1i(uSim.uPrev, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D,shoreTex);gl.uniform1i(uSim.uShore,1);
      gl.uniform1f(uSim.uLevel, level);
      gl.uniform1f(uSim.uTime,clock);
      gl.uniform4f(uSim.uStrike, s ? s[0] : 0, s ? s[1] : 0, s ? s[2] : 0, s ? s[3] : 1);
      gl.uniform1f(uSim.uDirected, s ? s[4] : 0);
      const count=contact.takeStamps(coatStamps);
      gl.uniform1i(uSim.uStampCount,count);
      if(count){
        let x0=68,z0=68,x1=-68,z1=-68;
        for(let j=0;j<count*4;j+=4){
          const x=coatStamps[j],z=coatStamps[j+1],r=coatStamps[j+2]*2;
          x0=Math.min(x0,x-r);x1=Math.max(x1,x+r);
          z0=Math.min(z0,z-r);z1=Math.max(z1,z+r);
        }
        gl.uniform4f(uSim.uStampBounds,x0,z0,x1,z1);
        gl.uniform4fv(uSim["uStamps[0]"],coatStamps,0,count*4);
      }
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      simCur = 1 - simCur; simSteps++;
    }

    const lightBuffer=gl.createBuffer(), lightBinding=0;
    gl.bindBuffer(gl.UNIFORM_BUFFER,lightBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER,lightData.byteLength,gl.DYNAMIC_DRAW);
    for(const program of [progLava,progRock,progAnvil,progContact,progAir,progSmoke]){
      const block=gl.getUniformBlockIndex(program,"ForgeLights");
      if(block!==gl.INVALID_INDEX)gl.uniformBlockBinding(program,block,lightBinding);
    }
    function bindForgeLight(u) {
      if(u.uTerrain){
        gl.activeTexture(gl.TEXTURE7);
        gl.bindTexture(gl.TEXTURE_2D,shoreTex);
        gl.uniform1i(u.uTerrain,7);
      }

      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, simOk ? simTex[simCur] : shoreTex);
      gl.uniform1i(u.uThermal, 4);
      gl.uniform1f(u.uHasThermal, simOk && curStage >= 5 ? 1 : 0);
      gl.uniform1f(u.uForgeLevel,level);
      gl.uniform4fv(u.uContact, contact.focus);
      gl.uniform4fv(u.uTongue, tongueLight);
    }
    return {simOk, reset:clearTargets, simulate, resize:allocTargets,
      beginSimulation(){
          gl.disable(gl.DEPTH_TEST);gl.disable(gl.BLEND);gl.disable(gl.CULL_FACE);
          gl.bindVertexArray(vaoEmpty);
      },
      endSimulation(){gl.bindFramebuffer(gl.FRAMEBUFFER,null);},
      render({w,h,eye,viewProj,camRight,camUp,camFwd,near,far,tanHalfFov,aspect,portrait,
        stageLeft,stageRight,splitX,countContact,meltCount,lightUpload}){
        let drawCalls = 0, tris = 0;
        let uploadBytes = 0,
          instanceCount = 0,
          airPixels = 0;
        const bindRay = (u) => {
          gl.uniform3fv(u.uEye, eye);
          gl.uniform3fv(u.uRight, camRight);
          gl.uniform3fv(u.uUp, camUp);
          gl.uniform3fv(u.uForward, camFwd);
          gl.uniform2f(u.uLens, tanHalfFov * aspect, tanHalfFov);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, texDepthCopy);
          gl.uniform1i(u.uDepth, 1);
        };
        if(lightUpload){
          gl.bindBuffer(gl.UNIFORM_BUFFER,lightBuffer);
          gl.bufferSubData(gl.UNIFORM_BUFFER,0,lightData);
          uploadBytes+=lightData.byteLength;
        }
        gl.bindBufferBase(gl.UNIFORM_BUFFER,lightBinding,lightBuffer);
        if (splashChanged) {
          gl.bindBuffer(gl.ARRAY_BUFFER, vboSplashInst);
          const first = (splashHead + MAX_SPLASHES - splashChanged) % MAX_SPLASHES;
          const upload = (start, count) => {
            if (count <= 0) return;
            gl.bufferSubData(
              gl.ARRAY_BUFFER,
              start * SPLASH_FLOATS * 4,
              splashData,
              start * SPLASH_FLOATS,
              count * SPLASH_FLOATS,
            );
            uploadBytes += count * SPLASH_FLOATS * 4;
          };
          const beforeWrap = Math.min(splashChanged, MAX_SPLASHES - first);
          upload(first, beforeWrap);
          upload(0, splashChanged - beforeWrap);
          splashChanged = 0;
        }

        const shadowChanged=curStage>=3 && !heatView && shadowPose!==smith.poseVersion;
        if(shadowChanged){
          drawShelfDepth();
          drawCalls+=3;tris+=(meshSmith.count+meshAnvil.count+envGeo.shelfIndices)/3;
        }
        gl.activeTexture(gl.TEXTURE0+shadowUnit);
        gl.bindTexture(gl.TEXTURE_2D,shelfDepth);

        // ---- PASS 1: HDR 3D SCENE INTO fboScene ----
        gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.007, 0.002, 0.0015, 1.0);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

        // 1A) Volcanic abyss sky backdrop
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.bindVertexArray(vaoEmpty);
        gl.useProgram(progBg);
        gl.uniform3fv(uBg.uCamRight, camRight);
        gl.uniform3fv(uBg.uCamUp, camUp);
        gl.uniform3fv(uBg.uCamFwd, camFwd);
        gl.uniform1f(uBg.uTanHalfFov, tanHalfFov);
        gl.uniform1f(uBg.uAspect, aspect);
        gl.uniform1f(uBg.uTime, simTime);
        gl.uniform1f(uBg.uSplitX, splitX);
        gl.uniform1f(uBg.uErupt, erupt);
        gl.uniform1f(uBg.uCool, curStage >= 7 ? cool : 0);
        gl.uniform1f(uBg.uLevel, level);
        gl.uniform1i(uBg.uStageLeft, stageLeft);
        gl.uniform1i(uBg.uStageRight, stageRight);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        drawCalls++;

        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.depthFunc(gl.LEQUAL);

        // 1B) 3D Displaced Lava Sea
        gl.useProgram(progLava);
        bindImpactWave(uLava);
        bindForgeLight(uLava);
        gl.bindVertexArray(meshLava.vao);
        gl.uniformMatrix4fv(uLava.uViewProj, false, viewProj);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, simOk ? simTex[simCur] : null);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, simOk ? crustTex[simCur] : shoreTex);
        gl.uniform1i(uLava.uCrust,3);
        if(heatView && simOk){
          gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,fluxTex[simCur]);
          gl.uniform1i(uLava.uSurfaceFlux,5);
        }
        gl.uniform1f(uLava.uMaterialTime, materialTime);
        gl.uniform1i(uLava.uSim, 0);
        gl.uniform1f(uLava.uLevel, level);
        gl.uniform1f(uLava.uTime, simTime);
        gl.uniform1f(uLava.uSplitX, splitX);
        gl.uniform1f(uLava.uSimOn, simOk && curStage >= 5 ? 1 : 0);
        gl.uniform1f(uLava.uErupt, erupt);
        gl.uniform1f(uLava.uCool, curStage >= 7 ? cool : 0);
        gl.uniform1i(uLava.uStageLeft, stageLeft);
        gl.uniform1i(uLava.uStageRight, stageRight);
        gl.uniform4fv(uLava.uPulse, pulses);
        gl.uniform2f(uLava.uRes, w, h);
        gl.uniform3fv(uLava.uCamPos, eye);
        gl.uniform1f(uLava.uHeatView, heatView ? 1 : 0);
        gl.uniform4fv(uLava.uFall, fallU);
        gl.uniform4fv(uLava.uGeyser, geyserU);
        gl.uniform4f(uLava.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);
        gl.drawElements(gl.TRIANGLES, meshLava.count, meshLava.idxType, 0);
        drawCalls++; tris += meshLava.count / 3;

        // 1C) Jagged Black Basalt Ridge, Reefs, Cavern Walls + Articulated Hooded Smith
        gl.useProgram(progRock);
        gl.uniform4fv(uRock.uImpactWave,lake.wave);
        bindForgeLight(uRock);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,basaltColor);gl.uniform1i(uRock.uBasaltColor,1);
        gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,basaltSurface);gl.uniform1i(uRock.uBasaltSurface,2);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D,simOk?crustTex[simCur]:shoreTex);
        gl.uniform1i(uRock.uStoneFilm,3);
        gl.uniformMatrix4fv(uRock.uViewProj, false, viewProj);
        gl.uniform1f(uRock.uTime, simTime);
        gl.uniform4fv(uRock.uIronGlow,smith.ironGlow);
        gl.uniform2f(uRock.uRes, w, h);
        gl.uniform3fv(uRock.uCamPos, eye);
        gl.uniform1f(uRock.uSplitX, splitX);
        gl.uniform1f(uRock.uLevel, level);
        gl.uniform1f(uRock.uWet, wet);
        gl.uniform1f(uRock.uErupt, erupt);
        gl.uniform1f(uRock.uFlash, flash);
        gl.uniform1f(uRock.uHeatView, heatView ? 1 : 0);
        gl.uniform1i(uRock.uStageLeft, stageLeft);
        gl.uniform1i(uRock.uStageRight, stageRight);
        gl.uniform4fv(uRock.uFall, fallU);
        gl.uniform4fv(uRock.uGeyser, geyserU);
        gl.uniform4f(uRock.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);

        gl.uniform1f(uRock.uIsSmith, 0.0);
        gl.bindVertexArray(meshEnv.vao);
        gl.drawElements(gl.TRIANGLES, meshEnv.count, meshEnv.idxType, 0);
        drawCalls++; tris += meshEnv.count / 3;

        gl.uniform1f(uRock.uIsSmith, 1.0);
        gl.uniform3fv(uRock.uSmithOrigin, SMITH_ORIGIN);
        gl.uniform4fv(uRock["uJointDQ[0]"],smith.joints);
        gl.uniform2fv(uRock.uBillet,smith.billet);
        gl.uniform4fv(uRock.uWork,smith.workpiece);
        gl.uniform1f(uRock.uBurn, smith.burn);
        gl.uniform4fv(uRock.uDetail,smith.detail);
        gl.bindVertexArray(meshSmith.vao);
        gl.drawElements(gl.TRIANGLES, meshSmith.count, meshSmith.idxType, 0);
        drawCalls++; tris += meshSmith.count / 3;

        // 1D) Hero Forging Anvil
        gl.useProgram(progAnvil);
        bindForgeLight(uAnvil);
        gl.bindVertexArray(meshAnvil.vao);
        gl.uniformMatrix4fv(uAnvil.uViewProj, false, viewProj);
        gl.uniform3fv(uAnvil.uAnvilOrigin, ANVIL_POS);
        gl.uniform4fv(uAnvil.uIronGlow,smith.ironGlow);
        gl.uniform1f(uAnvil.uImpactAge,gust[0]);
        gl.uniform2f(uAnvil.uRes, w, h);
        gl.uniform3fv(uAnvil.uCamPos, eye);
        gl.uniform1f(uAnvil.uTime, simTime);
        gl.uniform1f(uAnvil.uSplitX, splitX);
        gl.uniform1f(uAnvil.uLevel, level);
        gl.uniform1f(uAnvil.uErupt, erupt);
        gl.uniform1f(uAnvil.uFlash, flash);
        gl.uniform1f(uAnvil.uHeatView, heatView ? 1 : 0);
        gl.uniform1i(uAnvil.uStageLeft, stageLeft);
        gl.uniform1i(uAnvil.uStageRight, stageRight);
        gl.uniform4f(uAnvil.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);
        gl.drawElements(gl.TRIANGLES, meshAnvil.count, meshAnvil.idxType, 0);
        drawCalls++; tris += meshAnvil.count / 3;

        // 1E) Volumetric 3D Ceiling Lava Falls (Stage >= 6)
        if (curStage >= 6) {
          gl.useProgram(progFall);
          gl.bindVertexArray(meshFall.vao);
          gl.uniformMatrix4fv(uFall.uViewProj, false, viewProj);
          gl.uniform1f(uFall.uLevel, level);
          gl.uniform1f(uFall.uTime, simTime);
          gl.uniform2f(uFall.uRes, w, h);
          gl.uniform3fv(uFall.uCamPos, eye);
          gl.uniform1f(uFall.uSplitX, splitX);
          gl.uniform1f(uFall.uErupt, erupt);
          gl.uniform1i(uFall.uStageLeft, stageLeft);
          gl.uniform1i(uFall.uStageRight, stageRight);
          gl.uniform4f(uFall.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);
          const count=meltCount;
          if(count){
            gl.uniform4fv(uFall.uSections,meltSections,0,count*4);
            gl.uniform4fv(uFall.uShapes,meltShapes,0,count*4);
            gl.drawElementsInstanced(gl.TRIANGLES,meshFall.count,meshFall.idxType,0,count);
            drawCalls++;tris+=count*meshFall.count/3;instanceCount+=count;
          }
        }

        if (countContact) {
          gl.useProgram(progContact);
          bindForgeLight(uContact);
          gl.bindVertexArray(meshContact.vao);
          gl.bindBuffer(gl.ARRAY_BUFFER, contactVbo);
          // Coalesce changed records. A settled cold deposit needs no further upload.
          let first = 0,
            end = countContact * CONTACT_STRIDE;
          while (first < end && contact.data[first] === lastContactData[first]) first++;
          while (end > first && contact.data[end - 1] === lastContactData[end - 1]) end--;
          if (end > first) {
            gl.bufferSubData(gl.ARRAY_BUFFER, first * 4, contact.data, first, end - first);
            lastContactData.set(contact.data.subarray(first, end), first);
            uploadBytes += (end - first) * 4;
          }
          gl.uniformMatrix4fv(uContact.uViewProj, false, viewProj);
          gl.uniform3fv(uContact.uCamPos, eye);
          gl.uniform1f(uContact.uTime, simTime);
          gl.uniform2f(uContact.uRes, w, h);
          gl.uniform1f(uContact.uSplitX, splitX);
          gl.uniform1i(uContact.uStageLeft, stageLeft);
          gl.uniform1i(uContact.uStageRight, stageRight);
          gl.uniform1f(uContact.uHeatView, heatView ? 1 : 0);
          gl.drawElementsInstanced(gl.TRIANGLES, meshContact.count, meshContact.idxType, 0, countContact);
          drawCalls++;
          tris += (countContact * meshContact.count) / 3;
          instanceCount += countContact;
        }

        // Copy scene depth BEFORE alpha passes for soft-particle volcanic smoke depth fade!
        if (curStage >= 4 && !heatView) {
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fboScene);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fboDepthCopy);
          gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
          gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
        }

        if (curStage >= 4 && !heatView) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, fboAir);
          gl.viewport(0, 0, airW, airH);
          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.BLEND);
          gl.useProgram(progAir);
          gl.bindVertexArray(vaoEmpty);
          bindRay(uAir);
          bindForgeLight(uAir);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_3D, noiseTex);
          gl.uniform1i(uAir.uNoise, 2);
          gl.activeTexture(gl.TEXTURE3);
          gl.bindTexture(gl.TEXTURE_2D, shoreTex);
          gl.uniform1i(uAir.uShore, 3);
          gl.uniform1f(uAir.uTime, simTime);
          gl.uniform1f(uAir.uLevel, level);
          gl.uniform1f(uAir.uCool, curStage >= 7 ? cool : 0);
          gl.uniform3fv(uAir.uGust,gust);
          gl.uniform4fv(uAir.uImpactWave,lake.wave);
          gl.uniform4fv(uAir.uVent, vent);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          drawCalls++;
          airPixels = airW * airH;
        }

        const accumulate = fmt.isFloat && curStage >= 4 && !heatView;
        const bindParticleLayer = (u) => {
          gl.uniform1i(u.uAccumulate, accumulate ? 1 : 0);
          gl.activeTexture(gl.TEXTURE4);
          gl.bindTexture(gl.TEXTURE_2D, texAir);
          gl.uniform1i(u.uMedia, 4);
          gl.activeTexture(gl.TEXTURE5);
          gl.bindTexture(gl.TEXTURE_2D, texDepthCopy);
          gl.uniform1i(u.uOpaqueDepth, 5);
          if (accumulate) gl.blendFunc(gl.ONE, gl.ONE);
        };
        gl.viewport(0, 0, w, h);
        gl.enable(gl.DEPTH_TEST);
        gl.bindFramebuffer(gl.FRAMEBUFFER, accumulate ? fboLayers : fboScene);
        if (accumulate) gl.clearBufferfv(gl.COLOR, 0, emptyLayer);

        // 1F) 5,400 GPU-Instanced Fluid-Erosion Ballistic Magma Splashes, Droplets & Anvil Sparks!
        if (curStage >= 5 && !heatView && splashUsed && simTime<=splashUntil) {
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.useProgram(progSplash);bindParticleLayer(uSplash);
          gl.bindVertexArray(vaoSplash);
          gl.uniformMatrix4fv(uSplash.uViewProj, false, viewProj);
          gl.uniform3fv(uSplash.uCamPos, eye);
          gl.uniform3fv(uSplash.uCamRight, camRight);
          gl.uniform3fv(uSplash.uCamUp, camUp);
          gl.uniform1f(uSplash.uTime, simTime);
          gl.uniform1f(uSplash.uLevel, level);
          gl.uniform2f(uSplash.uRes, w, h);
          gl.uniform1f(uSplash.uSplitX, splitX);
          gl.uniform1f(uSplash.uErupt, erupt);
          gl.uniform1i(uSplash.uStageLeft, stageLeft);
          gl.uniform1i(uSplash.uStageRight, stageRight);
          gl.uniform4f(uSplash.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);
          // Old slots stay on the GPU. Skip expired leading and trailing blocks
          // by rebasing the instance attributes, without moving or reuploading data.
          let first=0,last=Math.ceil(splashUsed/blockSize)-1;
          while(first<=last && splashBlockEnd[first]<simTime)first++;
          while(last>=first && splashBlockEnd[last]<simTime)last--;
          const base=first*blockSize;
          const submitted=Math.max(0,Math.min(splashUsed,(last+1)*blockSize)-base);
          if(submitted && splashBase!==base){
            gl.bindBuffer(gl.ARRAY_BUFFER,vboSplashInst);
            for(let k=0;k<3;k++)gl.vertexAttribPointer(k+1,4,gl.FLOAT,false,48,base*48+k*16);
            splashBase=base;
          }
          if(submitted)gl.drawElementsInstanced(gl.TRIANGLES,6,gl.UNSIGNED_SHORT,0,submitted);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
          if(submitted)drawCalls++; tris+=2*submitted;instanceCount+=submitted;
        }

        // 1G) Soft-Particle Volcanic Smoke Plumes & Drifting Embers
        if (curStage >= 4 && !heatView) {
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.useProgram(progSmoke);bindForgeLight(uSmoke);bindParticleLayer(uSmoke);
          gl.bindVertexArray(vaoSmoke);
          gl.uniform3fv(uSmoke.uCamPos,eye); gl.uniform4fv(uSmoke.uFalls,fallU);
          gl.uniform3fv(uSmoke.uGust,gust);
          gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,smokeMaps[0]);gl.uniform1i(uSmoke.uPositive,2);
          gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,smokeMaps[1]);gl.uniform1i(uSmoke.uNegative,3);
          gl.uniformMatrix4fv(uSmoke.uViewProj, false, viewProj);
          gl.uniform3fv(uSmoke.uCamRight, camRight);
          gl.uniform3fv(uSmoke.uCamUp, camUp);
          gl.uniform1f(uSmoke.uTime, simTime);
          gl.uniform1f(uSmoke.uLevel, level);
          gl.uniform1f(uSmoke.uErupt, erupt);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texDepthCopy);
          gl.uniform1i(uSmoke.uDepth, 0);
          gl.uniform2f(uSmoke.uRes, w, h);
          gl.uniform1f(uSmoke.uNear, near);
          gl.uniform1f(uSmoke.uFar, far);
          gl.uniform1f(uSmoke.uSplitX, splitX);
          gl.uniform1i(uSmoke.uStageLeft, stageLeft);
          gl.uniform1i(uSmoke.uStageRight, stageRight);
          gl.uniform4f(uSmoke.uCym, cym, cymMode[0], cymMode[1], curStage >= 7 ? cool : 0);
          gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0, N_ATMOS);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
          drawCalls++; tris += 2 * N_ATMOS;instanceCount+=N_ATMOS;
        }

        if (accumulate) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, fboScene);
          gl.disable(gl.DEPTH_TEST);
          gl.enable(gl.BLEND);
          gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
          gl.useProgram(progLayers);
          gl.bindVertexArray(vaoEmpty);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texLayers);
          gl.uniform1i(uLayers.uLayers, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, texDepthCopy);
          gl.uniform1i(uLayers.uDepth, 1);
          gl.activeTexture(gl.TEXTURE2);
          gl.bindTexture(gl.TEXTURE_2D, texAir);
          gl.uniform1i(uLayers.uAir, 2);
          gl.uniform1f(uLayers.uSplitX, splitX);
          gl.uniform1i(uLayers.uStageLeft, stageLeft);
          gl.uniform1i(uLayers.uStageRight, stageRight);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          drawCalls++;
          tris += 2;
          gl.disable(gl.BLEND);
        }

        // ---- PASS 2: COMPOSITE (HEAT HAZE + 4-LEVEL MIP BLOOM + ACES + SPLIT LINE) ----
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, w, h);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.bindVertexArray(vaoEmpty);
        gl.useProgram(progPost);
        gl.uniform3f(uPost.uFocusPoint,lerp(ANVIL_FACE[0],-.30,portrait),lerp(ANVIL_FACE[1],7.91,portrait),0);
        gl.uniform3fv(uPost.uGust,gust);
        gl.uniform4fv(uPost.uLeak,ceiling.lamp);
        gl.uniform4fv(uPost.uVent,vent[3]>=farVent[3]?vent:farVent); gl.uniform1f(uPost.uHaze,heatHaze?1:0);
        gl.uniform1i(uPost.uResolved,accumulate?1:0);
        bindRay(uPost);bindForgeLight(uPost);gl.uniform1f(uPost.uLevel,level);
        gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,texAir);gl.uniform1i(uPost.uAir,2);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texScene);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.uniform1i(uPost.uSrc, 0);
        gl.uniform1f(uPost.uTime, simTime);
        gl.uniform1f(uPost.uSplitX, splitX);
        gl.uniform1f(uPost.uHeatView, heatView ? 1 : 0);
        gl.uniform1f(uPost.uFlash, flash);
        gl.uniform1f(uPost.uErupt, erupt);
        gl.uniform1i(uPost.uStageLeft, stageLeft);
        gl.uniform1i(uPost.uStageRight, stageRight);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        drawCalls++;

        const gustActive=airPixels>0 && gust[1]>0 && gust[0]<1.30;
        const groundDust=airPixels>0 && ((lake.wave[1] && lake.wave[0]<2.5) || (lake.wave[3] && lake.wave[2]<2.5));
        lastWork = {
          sceneDraws: drawCalls,
          simulationDraws: simSteps,
          bufferUploadBytes: uploadBytes,
          textureUploadBytes: 0,
          instances: instanceCount,
          depthCopyPixels: airPixels ? w * h : 0,
          mipChains: 1,
          volumePixels: airPixels,
          volumeSteps: airPixels * 20,
          distantSamplesPerCoveredRay:airPixels?4:0,distantSampleUpperBound:airPixels*4,
          groundDustSamplesPerCoveredRay:groundDust?16:0,
          shelfShadowBytes:shadowSize*shadowSize*2, shelfShadowDraws:shadowChanged?3:0,
          basaltTextureBaseBytes:4*(basaltAlbedo.width*basaltAlbedo.height+basaltNormal.width*basaltNormal.height),
          gustSamplesPerCoveredRay: gustActive ? 8 : 0,
          gustRefractionSamplesPerCoveredRay: gustActive && heatHaze ? 3 : 0,
          transparencyTargetBytes: fmt.isFloat ? w * h * 8 : 0,
          volumeTargetBytes: airW * airH * (fmt.isFloat ? 8 : 4),
          simulatedTexels: simSteps * SIM_N * SIM_N,
          forgeLightBufferBytes:lightUpload?lightData.byteLength:0,
          smithPaletteBytes: smith.joints.byteLength,
          crustTargetBytes: simOk ? 2 * SIM_N * SIM_N * 8 : 0,
          fluxTargetBytes: simOk ? 2 * SIM_N * SIM_N * 4 : 0,
          crustWrittenTexels: simSteps * SIM_N * SIM_N,
        };
        lastDrawCalls = drawCalls + simSteps;
        simSteps = 0;
        lastTriangles = Math.round(tris) + 4 + (airPixels ? 2 : 0) + 2 * lastWork.simulationDraws;

      },
    };
  }
}
