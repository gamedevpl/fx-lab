import { smoothstep } from "./terrain.js";

// Separate clocks for a compressed footprint and its upturned powder lip.
export const snowBounds = [-40,-94,80,112];
export function bakeSnow(marks) {
  const [x0,z0,w,h] = snowBounds, ppm = 8;
  const width = w*ppm, height = h*ppm;
  const data = new Uint8Array(width*height*4);
  // Empty neighbours must never interpolate an earlier impact at the edge.
  for (let i=1;i<data.length;i+=2) data[i]=255;
  for (const {x,z,t,r,force} of marks) {
    const u = (x-x0)*ppm-.5, v = (z-z0)*ppm-.5;
    const time = Math.round((t-7)*24);
    const radius = r*ppm;
    for (let y=Math.max(0,Math.ceil(v-radius));y<=Math.min(v+radius,height-1);y++) {
      for (let i=Math.max(0,Math.ceil(u-radius));i<=Math.min(u+radius,width-1);i++) {
        const d = Math.hypot(i-u,y-v)/radius;
        if (d>=1) continue;
        const j = (y*width+i)*4;
        const dent = Math.round(255*force*(1-smoothstep(0.1,0.76,d)));
        const lip = Math.round(255*force*(1-smoothstep(0,0.31,Math.abs(d-.69))));
        if (dent>data[j]) { data[j]=dent; data[j+1]=time; }
        if (lip>data[j+2]) { data[j+2]=lip; data[j+3]=time; }
      }
    }
  }
  return {data,width,height};
}

export function uploadSnow(gl,marks) {
  const {data,width,height} = bakeSnow(marks);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,width,height,0,gl.RGBA,gl.UNSIGNED_BYTE,data);
  for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
  gl.bindTexture(gl.TEXTURE_2D,null);
  return {texture,vramBytes:data.byteLength};
}

export const snowGLSL = /* glsl */ `
uniform highp sampler2D uSnowContacts;
float snowHeight(vec2 p, float t) {
  const vec4 bounds = vec4(${snowBounds.join(",")});
  vec2 uv = (p-bounds.xy)/bounds.zw;
  vec2 edge = min(uv,1.0-uv)*bounds.zw;
  if (t<7.0 || min(edge.x,edge.y)<=0.0) return 0.0;
  vec4 mark = textureLod(uSnowContacts,uv,0.0);
  vec2 stamp = mark.rb*smoothstep(vec2(-0.02),vec2(0.12),vec2(t-7.0)-mark.ga*(255.0/24.0));
  return (-0.145*stamp.x + 0.064*stamp.y*(1.0-stamp.x))*smoothstep(0.0,2.0,min(edge.x,edge.y));
}`;
