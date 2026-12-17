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

// A single-channel map keeps the prints in world space. Only upload the
// small square under each new boot. Reset and shot changes replace the list.
export function bootMap(gl){
  const n=2048, scale=n/32, width=32, r=width/2;
  const pixels=new Uint8Array(n*n), patch=new Uint8Array(width*width);
  const texture=gl.createTexture(), target=gl.TEXTURE_2D;
  gl.bindTexture(target,texture);
  gl.texImage2D(target,0,gl.R8,n,n,0,gl.RED,gl.UNSIGNED_BYTE,null);
  gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(target,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(target,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  let current,count=0;
  function stamp({x,z,dir},upload){
    const c=Math.cos(dir),s=Math.sin(dir);
    const u=n/2+scale*(x+.055*c),v=n/2+scale*(z-.055*s);
    const left=Math.round(u)-r, top=Math.round(v)-r;
    if(left<0 || top<0 || left+width>n || top+width>n) return;
    for(let j=0;j<width;j++) for(let i=0;i<width;i++){
      const dx=(left+i+.5-u)/scale,dz=(top+j+.5-v)/scale;
      const a=dx*c-dz*s,b=dx*s+dz*c;
      // Heel and forefoot with a narrow gap under the instep.
      const d=Math.min(((a+.1)/.068)**2+(b/.071)**2,((a-.065)/.114)**2+(b/.086)**2);
      const rib=Math.cos((a-.34*Math.abs(b))*134);
      const tread=.61+.39*Math.max(0,Math.min(1,1.4*rib+.52));
      const value=255*tread*Math.max(0,Math.min(1,1.48-1.08*d));
      const k=(top+j)*n+left+i;
      patch[j*width+i]=pixels[k]=Math.max(pixels[k],value);
    }
    if(upload) gl.texSubImage2D(target,0,left,top,width,width,gl.RED,gl.UNSIGNED_BYTE,patch);
  }
  return function bind(steps){
    gl.bindTexture(target,texture);
    if(steps!==current){
      // A seek or a new crater can invalidate many marks in one frame.
      pixels.fill(0);
      for(const step of steps) stamp(step,false);
      gl.texSubImage2D(target,0,0,0,n,n,gl.RED,gl.UNSIGNED_BYTE,pixels);
      count=steps.length;
      current=steps;
    }
    while(count<steps.length) stamp(steps[count++],true);
  };
}
