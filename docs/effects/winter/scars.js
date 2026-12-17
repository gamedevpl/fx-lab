import { mulberry32 } from "../../src/gl-utils.js";
import { craters, trench } from "./geometry.js";

// Bake the long-lived scars once. The mask is registered in metres to the
// height field, including the sloping crater walls, so it survives an orbit.
export function scarMap(gl) {
  const size=1536, scale=size/48, rng=mulberry32(3472);
  const c=document.createElement("canvas");
  c.width=c.height=size;
  const ctx=c.getContext("2d");
  ctx.fillStyle="white";
  ctx.fillRect(0,0,size,size);
  ctx.translate(size/2,size/2);
  ctx.scale(scale,scale);
  function dab(x,z,w,h,angle,alpha) {
    ctx.globalAlpha=alpha;
    ctx.beginPath();
    ctx.ellipse(x,z,w,h,angle,0,Math.PI*2);
    ctx.fill();
  }
  ctx.fillStyle="#140e0b";
  function scar(x,z,r){
    dab(x,z,r*.92,r*.82,rng()*6,.58);
    for(let i=0;i<550;i++){
      const a=6.283*rng(), len=.59+1.38*rng()**2, d=r*len;
      const w=r*(.02+.14*rng()**3)*Math.min(1,1.08/len);
      const streak=i%7===0?2.8:.64;
      dab(x+d*Math.cos(a),z+d*Math.sin(a),w*streak,w*.45,a+.42*rng(),(.23+rng()*.66)/len);
    }
    for(let i=0;i<72;i++){
      const a=6.283*rng(), d=r*(.79+.41*rng());
      dab(x+d*Math.cos(a),z+d*Math.sin(a),r*(.09+.38*rng()),r*.012,a,.63);
    }
  }
  for(const p of craters) scar(...p);
  for(let i=0;i<90;i++) {
    const x=rng()*42-21,z=rng()*36-18;
    if(Math.abs(z-1)>2) scar(x,z,.1+.49*rng()**2);
  }
  for(let i=0;i<7600;i++) {
    const x=48*rng()-24, z=trench(x)+(rng()>.5?1:-1)*(.76+1.62*rng()**3);
    dab(x,z,.02+.12*rng(),.012+.073*rng(),rng()*6,.06+rng()*.42);
  }
  // Old cross-field tracks and scattered boot prints at the trench lip.
  for(let j=0;j<4;j++) for(let i=-150;i<150;i++){
    const z=i*.144, x=-14+j*8.15+1.9*Math.sin(z*.29+j)+.21*z;
    if(Math.abs(z-trench(x))<1 || Math.abs(z-1)<1.9) continue;
    for(const s of [-1,1]) {
      const px=x+s*1.03;
      dab(px,z,.167,.043,s*.24,.08+rng()*.23);
      dab(px+.11,z,.044,.094,-.25,.25);
    }
  }
  for(let j=0;j<5;j++) for(let i=0;i<74;i++) {
    const x=.52*i-18, z=(j<2?3.4:-1.72)+.78*Math.sin(x*.31+j*4)+.24*(i%2);
    dab(x,z,.13,.062,.5*(rng()-.5),.17+.28*rng());
    dab(x-.13,z,.046,.054,0,.24);
  }
  const tex=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,gl.RGBA,gl.UNSIGNED_BYTE,c);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}
