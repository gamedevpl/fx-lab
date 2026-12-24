// Height and forest cover for high views. The central valley is sampled
// directly from the road scene. Long glacial spurs continue past its bounds.
import { fbm2, noise2, skyline, roadCenterX, smoothstep, mix, terrainH } from "../scene/terrain.js";

export function relief(x,z) {
  const edge = smoothstep(0,1,Math.max((Math.abs(x)-1280)/2100,(-z-2070)/2300,(z-760)/2800));
  const inner = edge < 1 ? terrainH(x,z) : 0;
  if (edge === 0) return inner;
  const u = x+1060*(noise2(x/4160,z/3100)-.5);
  const v = z+770*(noise2(z/2670,x/3700)-.5);
  const valley = smoothstep(370,3440,Math.abs(u-590*Math.sin(v/1560)));
  const flank = .55+.45*Math.sin(v*.00124+u*.00039);
  let ribs = 0, amp = 1, k = .00034, mask = 1;
  for(let i=0;i<6;i++) {
    const n=1-Math.abs(2*noise2((u+.32*v)*k+1.73,(v-.3*u)*k+4.41)-1);
    ribs+=amp*mask*n*n;
    mask=Math.min(1,.17+n*.94); amp*=.49; k*=2.16;
  }
  const ridge = (370+410*flank+(495+425*flank)*ribs)*valley;
  const back = smoothstep(0,1,(-z-2600)/6900);
  // The lens on the long pass starts above a saddle, with both flanks
  // in view. Keep the near spur below that sightline for the whole pan.
  const saddle = smoothstep(8400,10900,z)*(1-smoothstep(2200,4000,Math.abs(x)));
  return mix(inner,skyline(x,z)+58+125*noise2(x/750,z/440)+ridge*(1-.59*back)*(1-.66*saddle),edge);
}

// Max height per 8 × 8 tile. Include one texel beyond every edge
// because the filtered relief is centred on half-texel coordinates.
export function tileHeights(a,size) {
  const tiles=size/8, top=new Uint8Array(tiles*tiles*4);
  for(let y=0;y<tiles;y++) for(let x=0;x<tiles;x++) {
    let high=0;
    for(let j=Math.max(0,8*y-1);j<Math.min(size,8*y+9);j++) {
      for(let i=Math.max(0,8*x-1);i<Math.min(size,8*x+9);i++) {
        const k=4*(j*size+i);
        high=Math.max(high,a[k]*256+a[k+1]);
      }
    }
    const p=4*(y*tiles+x);
    top[p]=high>>8; top[p+1]=high&255;
  }
  return top;
}

export function reliefTexture(device) {
  const size=768, a=new Uint8Array(size*size*4);
  for(let j=0;j<size;j++) for(let i=0;i<size;i++) {
    const x=(i+.5-size/2)*32, z=(j+.5-size/2)*32+2048;
    const h=relief(x,z), n=(j*size+i)*4;
    const word=Math.round(Math.max(0,Math.min(4095,h+64))*16);
    a[n]=word>>8; a[n+1]=word&255;
    a[n+2]=Math.round(255*fbm2(x*.002+1.8,z*.002,4));
    a[n+3]=Math.round(255*mix(smoothstep(14,60,Math.abs(x-roadCenterX(z))),1,smoothstep(2100,3600,Math.abs(z))));
  }
  const tex=device.createTexture({size:[size,size],mipLevelCount:4,format:"rgba8unorm",
    usage:GPUTextureUsage.COPY_DST|GPUTextureUsage.TEXTURE_BINDING});
  device.queue.writeTexture({texture:tex},a,{bytesPerRow:size*4},[size,size]);
  device.queue.writeTexture({texture:tex,mipLevel:3},tileHeights(a,size),{bytesPerRow:size/2},[size/8,size/8]);
  return tex;
}
