import { WORLD, terrainGrid, riverCenterX, smoothstep, clamp, noise2 } from './terrain.js';

// The source travels vertically. Each receiver has a single horizon height
// at the source's XZ. Cache it once, then test the rising disc each frame.
export const valleySize = 769;
export const valleyPitch = 7;

function axisSamples(axis, origin, size, pitch) {
  const sign = Math.sign(axis[1]-axis[0]);
  let i = sign > 0 ? 0 : axis.length-2;
  return Array.from({length:size}, (_,j) => {
    const p = origin + (j-(size-1)/2)*pitch;
    if (sign > 0) while (i<axis.length-2 && axis[i+1]<p) i++;
    else while (i>0 && axis[i]<p) i--;
    return {i, f:clamp((p-axis[i])/(axis[i+1]-axis[i]),0,1)};
  });
}

// Resample the actual triangle mesh, including its coarse distant ridges.
export function valleyHeights(vertices, size=valleySize, pitch=valleyPitch) {
  const {xs,zs}=terrainGrid;
  const cols=axisSamples(xs,WORLD.BLAST_X,size,pitch);
  const rows=axisSamples(zs,WORLD.BLAST_Z,size,pitch);
  const heights=new Float32Array(size*size);
  const stride=xs.length*12;
  for (let z=0;z<size;z++) for (let x=0;x<size;x++) {
    const {i,f:u}=cols[x], {i:j,f:v}=rows[z];
    const a=12*i+stride*j+1, b=vertices[a+12], c=vertices[a+stride];
    heights[z*size+x]=u+v<=1 ? vertices[a]*(1-u-v)+b*u+c*v :
      b*(1-v)+c*(1-u)+vertices[a+stride+12]*(u+v-1);
  }
  return heights;
}

export function valleyField(heights, size=valleySize, pitch=valleyPitch) {
  const field=new Float32Array(size*size*4);
  const centre=(size-1)/2;
  for (let z=0;z<size;z++) {
    const wz=WORLD.BLAST_Z+(z-centre)*pitch;
    const river=riverCenterX(wz);
    for(let x=0;x<size;x++) {
      const k=z*size+x, y=heights[k];
      const dx=centre-x, dz=centre-z;
      const wx=WORLD.BLAST_X-dx*pitch;
      const steps=Math.max(Math.abs(dx),Math.abs(dz));
      let horizon=-64, leverage=0;
      // Project each intervening crest back onto the vertical source axis.
      // Keep the dominant ridge's parallax for trees and suspended snow.
      for(let j=2;j<steps;j+=1+(j>>5)) {
        const f=j/steps;
        const u=x+dx*f, v=z+dz*f;
        const ix=Math.floor(u), iz=Math.floor(v), a=iz*size+ix;
        const near=heights[a]+(heights[a+1]-heights[a])*(u-ix);
        const far=heights[a+size]+(heights[a+size+1]-heights[a+size])*(u-ix);
        const top=near+(far-near)*(v-iz);
        const intercepted=y+(top-y-1.6)/f;
        if(intercepted>horizon) {
          horizon=intercepted;
          leverage=(1-f)/f;
        }
      }
      const floor=1-smoothstep(5,115,y);
      const channel=(1-smoothstep(12,134,Math.abs(wx-river))) *
        smoothstep(-1110,-932,wz)*(1-smoothstep(-230,-165,wz));
      const patch=noise2(wx*.009,wz*.013);
      // A relative moisture mask, not a meteorological reading.
      field[4*k]=y;
      field[4*k+1]=Math.min(4096,horizon);
      field[4*k+2]=leverage;
      field[4*k+3]=clamp(.06+.36*floor+.26*channel+.42*patch,0,1);
    }
  }
  return field;
}

export function uploadValley(gl, vertices) {
  const field=valleyField(valleyHeights(vertices));
  const tex=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA16F,valleySize,valleySize,0,gl.RGBA,gl.FLOAT,field);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D,null);
  return {tex,vramBytes:field.length*2};
}

export const valleyGLSL = `
uniform highp sampler2D uValley;
uniform vec2 uDisc; // fade, apparent half-height in scene units
const vec2 basinOrigin=vec2(${WORLD.BLAST_X.toFixed(1)},${WORLD.BLAST_Z.toFixed(1)});
vec4 valleyAt(vec2 xz) {
  return textureLod(uValley, .5+(xz-basinOrigin)/${(valleySize*valleyPitch).toFixed(1)},0.);
}
float ridgeLight(vec3 p, float sourceY) {
  vec4 terrain=valleyAt(p.xz);
  float limit=terrain.g-terrain.b*max(0.,p.y-terrain.r-1.);
  float illuminated=smoothstep(-uDisc.y,uDisc.y,sourceY-limit);
  float reach=1.-smoothstep(2280.,2670.,length(p.xz-basinOrigin));
  return mix(1.,illuminated,reach*uDisc.x);
}
`;

// One terrain response for surface disturbance and airborne streaks.
// Delay applies to entrained powder only. The pressure clock stays intact.
export const driftGLSL = `
vec4 slopeDrift(vec2 xz) {
  vec2 rel=xz-basinOrigin;
  vec2 ray=rel/max(length(rel),1.);
  vec2 across=vec2(-ray.y,ray.x);
  float upwind=valleyAt(xz-35.*ray).r;
  float height=valleyAt(xz).r;
  float grade=clamp((height-upwind)/21.,-1.,1.);
  float crossSlope=clamp((valleyAt(xz+19.*across).r-valleyAt(xz-19.*across).r)/22.,-1.,1.);
  float windward=smoothstep(.05,.81,grade);
  float lee=smoothstep(.04,.64,-grade);
  float flank=smoothstep(6.,44.,height)*smoothstep(55.,170.,length(rel));
  return flank*vec4(21.*windward+13.*lee+5.*abs(crossSlope),windward,crossSlope,lee);
}
`;
