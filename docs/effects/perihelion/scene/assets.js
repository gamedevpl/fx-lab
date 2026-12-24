import { spruceSpray } from "./needles.js";
import { openWheelWells } from "./wheel-wells.js";
import { winterBrush, settleTimber } from "./woodland.js";
import { buildFlow } from "./flow.js";
import { uploadFlame } from "./flame.js";
import { bakeWake, uploadWake } from "./wake.js";
import { refineBodies, refineSpruce } from "./fracture.js";
import { bakeHeat, uploadHeat } from "./thermal.js";
import { measurePlume } from "./plume-motion.js";
import { toHouse } from "../src/farm.js";
import { terrainH } from "./terrain.js";
// Binary asset, PBR texture, 60 Hz Bullet trajectory, and 2-level OpenVDB
// sparse voxel brickmap loader with exact GPU VRAM & disk byte accounting.

const TEX_LIST = [
  { key: "spruceAlbedo",    url: "assets/tex/spruce_bough_albedo.png",      srgb: true,  clamp: true },
  { key: "spruceNormSnow",  url: "assets/tex/spruce_bough_normal_snow.png", srgb: false, clamp: true },
  { key: "barkAlbedo",      url: "assets/tex/bark_albedo.jpg",              srgb: true,  clamp: false },
  { key: "barkNormRough",   url: "assets/tex/bark_normal_rough.png",        srgb: false, clamp: false },
  { key: "logAlbedo",       url: "assets/tex/log_albedo.jpg",               srgb: true,  clamp: false },
  { key: "logNormRough",    url: "assets/tex/log_normal_rough.png",         srgb: false, clamp: false },
  { key: "snowNormRough",   url: "assets/tex/snow_normal_rough.png",        srgb: false, clamp: false },
  { key: "roadAlbedo",      url: "assets/tex/road_rut_albedo.jpg",          srgb: true,  clamp: false },
  { key: "roadNormRough",   url: "assets/tex/road_rut_normal_rough.png",    srgb: false, clamp: false },
  { key: "armorAlbedo",     url: "assets/tex/armor_albedo.jpg",             srgb: true,  clamp: false },
  { key: "armorNormRough",  url: "assets/tex/armor_normal_rough.png",       srgb: false, clamp: false },
  { key: "brickAlbedo",     url: "assets/tex/brick_albedo.jpg",             srgb: true,  clamp: false },
  { key: "brickNormRough",  url: "assets/tex/brick_normal_rough.png",       srgb: false, clamp: false },
];

const MESH_LIST = [
  { key: "spruce0",   url: "assets/spruce_v0.bin" },
  { key: "spruce1",   url: "assets/spruce_v1.bin" },
  { key: "spruce2",   url: "assets/spruce_v2.bin" },
  { key: "apc",       url: "assets/winter-apc.bin" },
  { key: "pole",      url: "assets/pole.bin" },
  { key: "shrub",     url: "assets/shrub.bin" },
  { key: "structSta", url: "assets/structures_static.bin" },
  { key: "structDyn", url: "assets/structures_dynamic.bin" },
];

// Models, textures and baked motion come from Second Sun, unchanged.
const assetURL = path => new URL("../../second-sun/" + path, import.meta.url);

async function fetchBuffer(url) {
  const res = await fetch(assetURL(url));
  if (!res.ok) throw new Error(`Failed to fetch ${url}: ${res.status}`);
  return await res.arrayBuffer();
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image ${url}`));
    img.src = assetURL(url).href;
  });
}

function uploadMeshVAO(gl, buf, key) {
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x48534D56) throw new Error(`Invalid mesh magic: 0x${magic.toString(16)}`);
  const numVerts = dv.getUint32(8, true);
  const numIndices = dv.getUint32(12, true);
  const vByteLen = numVerts * 12 * 4;
  let vData = new Float32Array(buf, 16, numVerts * 12);
  let iData = new Uint32Array(buf, 16 + vByteLen, numIndices);

  // Snow now rides the planks. Drop the fixed drift boxes from both passes.
  if (key === "structSta") iData = iData.filter(i => vData[i*12+8] !== 0 || vData[i*12+11] < 0.5);
  if (key === "apc") [vData,iData] = openWheelWells(vData,iData);
  const loose = [];
  if (key==="shrub") [vData,iData] = winterBrush();
  if (key === "structDyn") {
    [vData,iData] = refineBodies(vData,loose);
    // Spare planks beside the verge, already broken in the rest pose.
    // Keep the baked IDs and loose-piece indices of the actual fence.
    iData = iData.filter(i => vData[i*12+9] < 66 || vData[i*12+9] > 73);
  }
  if (key.startsWith("spruce")) [vData,iData] = refineSpruce(vData,iData,loose);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW);

  const stride = 12 * 4;
  // loc 0: pos(3), loc 1: norm(3), loc 2: uv(2), loc 3: extra(4: matId, hRatio/partId, branchDist/snowBias, isUpper)
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(2);
  gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);
  gl.enableVertexAttribArray(3);
  gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, iData, gl.STATIC_DRAW);

  gl.bindVertexArray(null);

  return {
    vao, vbo, ebo, loose, vData, iData, numVerts: vData.length/12, numIndices: iData.length,
    vramBytes: vData.byteLength + iData.byteLength,
    diskBytes: buf.byteLength,
  };
}

function putLast(gl, mesh, place) {
  const { vData, iData } = mesh, rest = [], cabin = [];
  for (let k = 0; k < iData.length; k += 3) {
    const [x, z] = toHouse(...place(vData, 12*iData[k]));
    (x > -8.2 && x < 7.2 && Math.abs(z) < 4.6 ? cabin : rest).push(iData[k], iData[k+1], iData[k+2]);
  }
  gl.bindVertexArray(mesh.vao);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint32Array.from([...rest, ...cabin]), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  mesh.withoutCabin = rest.length;
  delete mesh.vData; delete mesh.iData;
}

function uploadTexture2D(gl, img, srgb, clamp, anisoExt, maxAniso) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const internalFmt = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const wrap = clamp ? gl.CLAMP_TO_EDGE : gl.REPEAT;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (anisoExt && maxAniso > 1) {
    gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, maxAniso));
  }
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.bindTexture(gl.TEXTURE_2D, null);
  // Mipmap pyramid is ~1.333x base RGBA8
  const vramBytes = Math.round(img.width * img.height * 4 * 1.333);
  return { tex, width: img.width, height: img.height, vramBytes };
}

function uploadBrickmap3D(gl, buf, meta) {
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x4B524256) throw new Error(`Invalid brickmap magic: 0x${magic.toString(16)}`);
  const macro = dv.getUint32(8, true);
  const pad = dv.getUint32(12, true);
  const numKf = dv.getUint32(16, true);
  const poolBx = dv.getUint32(20, true);
  const poolBy = dv.getUint32(24, true);
  const poolBz = dv.getUint32(28, true);

  const indirLen = macro * macro * (macro * numKf) * 4;
  const indirData = new Uint8Array(buf, 32, indirLen);
  const poolW = poolBx * pad;
  const poolH = poolBy * pad;
  const poolD = poolBz * pad;
  const poolLen = poolW * poolH * poolD * 4;
  const poolData = new Uint8Array(buf, 32 + indirLen, poolLen);

  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  const indirTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, indirTex);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, macro, macro, macro * numKf, 0, gl.RGBA, gl.UNSIGNED_BYTE, indirData);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

  const poolTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, poolTex);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, poolW, poolH, poolD, 0, gl.RGBA, gl.UNSIGNED_BYTE, poolData);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);

  gl.bindTexture(gl.TEXTURE_3D, null);

  return {
    motion: measurePlume(indirData, poolData, macro, pad, poolW, poolH, numKf),
    indirTex, poolTex,
    macro, pad, numKf,
    poolDims: [poolW, poolH, poolD],
    meta,
    vramBytes: indirLen + poolLen,
    diskBytes: buf.byteLength,
  };
}

function parseBulletTraj(buf) {
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic !== 0x544C5542) throw new Error(`Invalid bullet magic: 0x${magic.toString(16)}`);
  const numFrames = dv.getUint32(8, true);
  const numParts = dv.getUint32(12, true);
  const tStart = dv.getFloat32(16, true);
  const fps = dv.getFloat32(20, true);
  const data = new Float32Array(buf, 24, numFrames * numParts * 7);
  return { numFrames, numParts, tStart, fps, data, diskBytes: buf.byteLength };
}

// One torn fence rail flies straight through the lens of the first shot. Bend
// such paths outwards, so the timber passes close by and nothing cuts the view.
export const lensPoint = [-.2, terrainH(-.2, -28.3) + 1.62, -28.3];
export function clearLens({ numFrames, numParts, data }, [ex, ey, ez] = lensPoint, room = 2.5) {
  for (let part = 0; part < numParts; part++) for (let f = numFrames-1, rest = part*7; f >= 0; f--) {
    const o = (f*numParts + part)*7, dz = data[o+2] - ez;
    if (Math.abs(dz) > 14) continue;
    let dx = data[o] - ex, dy = data[o+1] - ey;
    const d = Math.hypot(dx, dy) || 1e-3; if (d > room*2.2) continue;
    // What has not moved yet stays where it was built.
    const moved = Math.min(1, Math.hypot(data[o]-data[rest], data[o+1]-data[rest+1], data[o+2]-data[rest+2])/2.5);
    const push = ((d**4 + room**4)**.25 - d)*Math.exp(-((dz/6)**2))*moved*moved*(3 - 2*moved);
    data[o] += dx/d*push; data[o+1] += Math.max(-.1, dy/d)*push;
  }
}

export async function loadAllAssets(gl, onProgress = () => {}, useWebGPU = true, carrierTime) {
  const anisoExt = gl.getExtension("EXT_texture_filter_anisotropic") ||
                   gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic");
  const maxAniso = anisoExt ? gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;

  let done = 0;
  const total = TEX_LIST.length + MESH_LIST.length + 4;
  const bump = (label) => { done++; onProgress(done / total, label); };

  const [manifest, brickMeta, brickBuf, bulletBuf, thermal, wake] = await Promise.all([
    fetch(assetURL("assets/scene_manifest.json")).then(r => r.json()).then(x => { bump("manifest"); return x; }),
    fetch(assetURL("assets/cloud_brickmap.json")).then(r => r.json()).then(x => { bump("brickmap meta"); return x; }),
    fetchBuffer("assets/cloud_brickmap.bin").then(x => { bump("OpenVDB sparse brickmap"); return x; }),
    fetchBuffer("assets/bullet_traj.bin").then(x => { bump("60 Hz Bullet trajectories"); return x; }),
    bakeHeat(useWebGPU ? navigator.gpu : null, carrierTime),
    bakeWake(),
  ]);

  const brickmap = uploadBrickmap3D(gl, brickBuf, brickMeta);
  const flow = buildFlow(gl,brickmap,brickBuf);
  const meshBufs = await Promise.all(
    MESH_LIST.map(m => fetchBuffer(m.url).then(buf => { bump(m.key); return [m.key, buf]; }))
  );
  const spray = spruceSpray();
  const texImgs = await Promise.all(
    TEX_LIST.map(async t => {
      const img = spray[t.key] ? new ImageData(spray[t.key],spray.width,spray.height) : await loadImage(t.url);
      bump(t.key); return [t,img];
    })
  );

  const meshes = {};
  let meshVram = 0, meshDisk = 0;
  for (const [key, buf] of meshBufs) {
    meshes[key] = uploadMeshVAO(gl, buf, key);
    meshVram += meshes[key].vramBytes;
    meshDisk += meshes[key].diskBytes;
  }

  const textures = {};
  let texVram = 0;
  for (const [spec, img] of texImgs) {
    textures[spec.key] = uploadTexture2D(gl, img, spec.srgb, spec.clamp, anisoExt, maxAniso);
    texVram += textures[spec.key].vramBytes;
  }

  brickmap.flow = await flow;
  brickmap.fire = uploadFlame(gl);
  brickmap.wake = uploadWake(gl,wake);
  const bullet = parseBulletTraj(bulletBuf);
  settleTimber(bullet);
  clearLens(bullet,lensPoint,3.35);
  // The cabin comes last in both lists, so it can be left out.
  putLast(gl, meshes.structSta, (v, i) => [v[i], v[i+2]]);
  putLast(gl, meshes.structDyn, (v, i) => { const p = 7*Math.round(v[i+9]); return [bullet.data[p], bullet.data[p+2]]; });

  return {
    manifest,
    heat: uploadHeat(gl,thermal),
    meshes,
    textures,
    brickmap,
    bullet,
    stats: {
      meshVramBytes: meshVram,
      texVramBytes: texVram,
      brickmapVramBytes: brickmap.vramBytes,
      meshDiskBytes: meshDisk,
      brickmapDiskBytes: brickmap.diskBytes,
      bulletDiskBytes: bullet.diskBytes,
      wakeVramBytes: brickmap.wake.vramBytes,
      flowVramBytes: brickmap.flow.vramBytes,
      fireVramBytes: brickmap.fire.vramBytes,
      totalAssetVramBytes: brickmap.fire.vramBytes + brickmap.flow.vramBytes + brickmap.wake.vramBytes + thermal.data.byteLength + meshVram + texVram + brickmap.vramBytes,
    },
  };
}
