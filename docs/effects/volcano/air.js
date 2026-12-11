import { FORGE_LIGHT } from "./forge-light.js";
import { SURGE_GLSL } from "./surge.js?v=7";

// Tileable noise is resident on the GPU. Density and light move through it in world space.
export function airNoise(size = 32) {
  let seed = 3391;
  const tile = new Uint8Array(size ** 3);
  const field = new Float32Array(size ** 3);
  for (const cells of [4, 8, 16]) {
    const lattice = new Float32Array(cells ** 3);
    for (let i = 0; i < lattice.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      lattice[i] = seed / 4294967296;
    }
    const at = (x, y, z) =>
      lattice[((z % cells) * cells + (y % cells)) * cells + (x % cells)];
    for (let z = 0; z < size; z++)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const p = [x, y, z].map((v) => (v * cells) / size),
            base = p.map(Math.floor),
            f = p.map((v, i) => {
              const a = v - base[i];
              return a * a * (3 - 2 * a);
            });
          let n = 0;
          for (let k = 0; k < 8; k++) {
            const dx = k & 1,
              dy = (k >> 1) & 1,
              dz = (k >> 2) & 1;
            n +=
              at(base[0] + dx, base[1] + dy, base[2] + dz) *
              (dx ? f[0] : 1 - f[0]) *
              (dy ? f[1] : 1 - f[1]) *
              (dz ? f[2] : 1 - f[2]);
          }
          field[(z * size + y) * size + x] += (n * (4 / cells)) / 1.75;
        }
  }
  for (let i = 0; i < tile.length; i++) tile[i] = Math.round(field[i] * 255);
  return tile;
}

export const CAMERA_RAY = `
uniform vec3 uEye, uRight, uUp, uForward;
uniform vec2 uLens;
uniform sampler2D uDepth;
vec3 cameraRay(vec2 uv) {return normalize(uForward+(uv.x*2.-1.)*uRight*uLens.x+(uv.y*2.-1.)*uUp*uLens.y);}
float sceneDistance(vec2 uv,vec3 ray) {
  float depth=texture(uDepth,uv).r;
  return (.22*220.)/(220.-depth*(220.-.22))/max(.05,dot(ray,uForward));
}
`;

export const AIR_FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 outColor;
uniform sampler3D uNoise;
uniform sampler2D uShore,uThermal;
uniform float uHasThermal;
${SURGE_GLSL}
uniform vec4 uWave, uVent;
${FORGE_LIGHT}
uniform float uTime,uLevel,uCool,uDust;
${CAMERA_RAY}
float sq(float v){return v*v;}
float plume(vec3 p,vec4 vent,float size){
  vec3 d=p-vent.xyz;
  if(d.y<0. || d.y>18. || vent.w<=.001) return 0.;
  float width=size*(.55+d.y*.12);
  d.xz-=vec2(sin(d.y*.39+uTime*.53),cos(d.y*.28+uTime*.27))*d.y*.105;
  return vent.w*exp(-dot(d.xz,d.xz)/(width*width))*exp(-d.y*.095);
}
void main() {
  vec3 ray=cameraRay(vUv);
  float limit=min(78.,sceneDistance(vUv,ray)), T=1.;
  vec3 scatter=vec3(0);
  // Fixed ray positions prevent noise swimming or periodic slice jumps in free orbit.
  for(int i=0;i<20;i++){
    float a=float(i)/20.,b=float(i+1)/20.;
    float ds=limit*(b*b-a*a), t=limit*.5*(b*b+a*a);
    vec3 p=uEye+ray*t;
    float h=p.y-uLevel, r=length(p.xz);
    float rock=texture(uShore,p.xz/136.+.5).r*40.-12.;
    float air=smoothstep(-.45,.65,p.y-rock);
    float n=texture(uNoise,p*.043+vec3(uTime*.006,-uTime*.024,0)).r;
    float detail=texture(uNoise,p*.115-vec3(.006,.036,.009)*uTime).r;
    float sheet=exp(-abs(h-1.6-n*2.7)*.30)*smoothstep(5.,15.,r);
    float column=plume(p,uVent,2.4);
    float local=0.;
    for(int j=0;j<4;j++)local+=plume(p,uPatches[j],.165)*exp(-max(0.,p.y-uPatches[j].y)*1.9);
    float dust=plume(p,vec4(.62,7.13,0.,uDust),.38)*exp(-max(p.y-7.13,0.)*4.);
    float curl=smoothstep(.22,.73,.68*n+.32*detail);
    float density=air*(.002+sheet*.080*curl+column*.28*curl+local*.55*curl+dust*.62*detail);
    vec2 radial=p.xz/max(r,.1);
    float blocker=texture(uShore,(p.xz+radial*3.)/136.+.5).r*40.-12.;
    float visibility=mix(.17,1.,smoothstep(-.6,1.8,p.y-1.1-blocker));
    float angle=atan(p.z,p.x);
    float crest=uWave.w*crestStrength(angle)*exp(-sq((r-crestRadius(angle,uWave.x))/4.5));
    if(crest>.008)crest*=sourceVisibility(p,vec3(radial.x*crestRadius(angle,uWave.x),uWave.y+1.5,radial.y*crestRadius(angle,uWave.x)));
    float bed=(uHasThermal>.5 && h<14.)?texture(uThermal,p.xz/136.+.5).b:0.;
    float light=visibility*exp(-max(h,0.)*.095)*(1.-.78*uCool);
    float inner=column>.04?texture(uNoise,(p-vec3(.3,1.4,.4))*.115-vec3(.006,.036,.009)*uTime).r:0.;
    float selfShade=exp(-column*(1.+inner)*2.1);
    vec3 incoming=vec3(.012,.009,.014)+vec3(.65,.12,.021)*light*(.32+1.15*crest+.95*bed)*selfShade;
    incoming+=vec3(.97,.24,.046)*scatteredForgeLight(p);
    float absorb=1.-exp(-density*ds);
    scatter+=T*absorb*incoming; T*=1.-absorb;
  }
  // Small flame at a fresh contact is integrated analytically to survive the coarse ray spacing.
  for(int i=0;i<4;i++){
  vec4 contact=uPatches[i];
  if(contact.w<=.84)continue;
  float flame=clamp((contact.w-.84)*3.,0.,1.);
  vec3 base=contact.xyz;
  for(int j=0;j<3;j++){
    float q=float(j)/3.;
    vec3 wick=base+vec3(.026*sin(uTime*9.+q*4.)*q,.038+q*.17,.018*cos(uTime*7.)*q);
    float along=clamp(dot(wick-uEye,ray),0.,limit);
    vec3 d=uEye+ray*along-wick;
    float radius=.032*(1.-q*.72);
    float fire=exp(-dot(d,d)/(radius*radius))*smoothstep(-.02,.04,limit-dot(wick-uEye,ray));
    scatter+=vec3(1.12,.235,.026)*fire*flame*(1.-q)*T;
  }
  }
  outColor=vec4(scatter,T);
}
`;

// Integrate optical depth along both signs of each local axis once, then project
// the lit density along the camera axis into an eight-frame smoke flipbook.
export function bakeSmokeLighting(noise) {
  const size = 32,
    plane = size * size,
    volume = plane * size,
    width = size * 4;
  const positive = new Uint8Array(width * size * 2 * 4),
    negative = new Uint8Array(positive.length);
  const fields = Array.from({ length: 6 }, () => new Float32Array(volume));
  const density = new Float32Array(volume);
  const n = (x, y, z) =>
    noise[((z & 31) * 32 + (y & 31)) * 32 + (x & 31)] / 255;
  for (let frame = 0; frame < 8; frame++) {
    const phase = frame * Math.PI * 0.25;
    for (let z = 0; z < size; z++)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const fy = (y - 16) / 15,
            fz = (z - 16) / 15;
          const fx = (x - 16) / 15 - 0.16 * Math.sin(fy * 3 + phase);
          const eddy = n(
            x + Math.round(3 * Math.sin(phase)),
            y + Math.round(4 * Math.cos(phase)),
            z,
          );
          const outline =
            1 - fx * fx * (1.15 + 0.2 * fy) - fy * fy * 1.12 - fz * fz * 1.2;
          density[(z * size + y) * size + x] =
            Math.min(1, Math.max(0, outline + (eddy - 0.53) * 1.32 - 0.22)) *
            eddy *
            0.37;
        }
    for (let axis = 0; axis < 3; axis++) {
      const stride = [1, size, plane][axis];
      const row = [size, 1, 1][axis],
        layer = [plane, plane, size][axis];
      for (let j = 0; j < size; j++)
        for (let k = 0; k < size; k++) {
          let front = 0,
            back = 0;
          for (let i = 0; i < size; i++) {
            const a = k * layer + j * row + i * stride,
              b = k * layer + j * row + (size - 1 - i) * stride;
            fields[axis][a] = Math.exp(-front);
            fields[axis + 3][b] = Math.exp(-back);
            front += density[a];
            back += density[b];
          }
        }
    }
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const sum = [0, 0, 0, 0, 0, 0];
        let trans = 1;
        for (let z = size - 1; z >= 0; z--) {
          const id = (z * size + y) * size + x,
            opacity = 1 - Math.exp(-density[id]);
          for (let d = 0; d < 6; d++) sum[d] += trans * opacity * fields[d][id];
          trans *= 1 - opacity;
        }
        const offset =
          (((frame >> 2) * size + y) * width + (frame % 4) * size + x) * 4;
        for (let k = 0; k < 3; k++) {
          positive[offset + k] = Math.round(
            (255 * sum[k]) / Math.max(1 - trans, 0.001),
          );
          negative[offset + k] = Math.round(
            (255 * sum[k + 3]) / Math.max(1 - trans, 0.001),
          );
        }
        positive[offset + 3] = negative[offset + 3] = Math.round(
          255 * (1 - trans),
        );
      }
  }
  return { positive, negative, width, height: size * 2 };
}
