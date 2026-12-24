// Cut the static skirts once, before both shadow and colour uploads.
// The axle coordinates are local to the hull. Wheel vertices are axle-local.
import { APC_WHEEL_LOCAL } from "./scene.js";

export function openWheelWells(v, indices) {
  const out = [], vertices = Array.from(v);
  const at = (i,k) => vertices[12*i+k];
  function split(poly, signed) {
    const inside=[], outside=[];
    let a=poly.at(-1), da=signed(a);
    for(const b of poly) {
      const db=signed(b);
      if ((da<0)!==(db<0)) {
        const f=da/(da-db), m=vertices.length/12;
        for(let k=0;k<12;k++) vertices.push(at(a,k)+f*(at(b,k)-at(a,k)));
        inside.push(m); outside.push(m);
      }
      (db<0 ? inside : outside).push(b);
      a=b; da=db;
    }
    return [inside,outside];
  }
  const wells = APC_WHEEL_LOCAL.map(([x,y,z]) => {
    const side=Math.sign(x), planes=[i=>.79-side*at(i,0)];
    for(let k=0;k<=32;k++) {
      const t=k*Math.PI/32, c=Math.cos(t), s=Math.sin(t);
      planes.push(i=>c*(at(i,2)-z)+s*(at(i,1)-y)-.681);
    }
    return {side,z,planes};
  });
  for(let i=0;i<indices.length;i+=3) {
    const tri=[indices[i],indices[i+1],indices[i+2]];
    if(at(tri[0],9)>0 || tri.every(j=>at(j,1)>1.30)) {out.push(...tri);continue;}
    let parts=[tri];
    for(const {side,z,planes} of wells) {
      if(tri.every(j=>at(j,0)*side<.79)||tri.every(j=>at(j,2)>z+.69)||tri.every(j=>at(j,2)<z-.69)) continue;
      const next=[];
      for(let piece of parts) {
        for(const plane of planes) {
          const [inner,outer]=split(piece,plane);
          if(outer.length>=3) next.push(outer);
          if(inner.length<3) break;
          piece=inner;
        }
      }
      parts=next;
    }
    for(const q of parts) for(let j=2;j<q.length;j++) out.push(q[0],q[j-1],q[j]);
  }
  // Rolled metal lip and dark liner, including the back of the wheel bay.
  for(const [x,y,z] of APC_WHEEL_LOCAL) {
    const sign=Math.sign(x), base=vertices.length/12;
    const vert=(a,r,c,s,normal,u,w)=>vertices.push(a*sign,y+r*s,z+r*c,...normal,u,w,10,0,.7,0);
    for(let j=0;j<=32;j++) {
      const t=j*Math.PI/32, c=Math.cos(t), s=Math.sin(t);
      const n=[sign,0,0], radial=[0,-s,-c], a=base+j*6;
      vert(.785,0,c,s,n,0,0); vert(.785,.687,c,s,n,c,s);
      vert(.785,.681,c,s,radial,0,t); vert(1.401,.681,c,s,radial,1,t);
      vert(1.401,.681,c,s,n,0,t); vert(1.401,.711,c,s,n,1,t);
      if(!j) continue;
      for(const offset of [0,2,4]) {
        const k=a+offset;
        const face=[k-6,k-5,k+1,k-6,k+1,k];
        out.push(...(sign<0?face:face.reverse()));
      }
    }
  }
  // Cross shafts, collars, differential housings and ventral ribs. The
  // underside fills the frame once the vehicle lands on its flank.
  function shaft(start, end, radius, paint, facets=12) {
    const d=end.map((x,k)=>x-start[k]);
    const len=Math.hypot(...d), axis=d.map(x=>x/len);
    const U=Math.abs(axis[1])>.9999?[1,0,0]:[-axis[2],0,axis[0]], n=Math.hypot(...U);
    const u=U.map(x=>x/n), v=[axis[1]*u[2],axis[2]*u[0]-axis[0]*u[2],-axis[1]*u[0]];
    const rings=[[0,0],[0,.8],[.08,1],[.92,1],[1,.8],[1,0]];
    for(let j=0;j<=facets;j++) {
      const t=2*Math.PI*j/facets;
      const normal=u.map((x,k)=>x*Math.cos(t)+v[k]*Math.sin(t));
      for(const [f,r] of rings) {
        const a=vertices.length/12;
        const pos=start.map((x,k)=>x+f*d[k]+r*radius*normal[k]);
        const face=axis.map((x,k)=>r===1?normal[k]:(2*f-1)*x);
        vertices.push(...pos,...face,t*radius,f*len+.005*r,18,0,paint*257,paint/255);
        if(j && r+f>0) out.push(a-7,a-1,a,a-7,a,a-6);
      }
    }
  }
  for(const [x,,z] of APC_WHEEL_LOCAL) {
    if(x>0) continue;
    // Boots, mount flanges and diagonal links on paired half shafts.
    for(const s of [-1,1]) {
      const A=[s*.22,.306,z], B=[s*.729,.358,z];
      shaft(A,B,.048,68);
      for(let j=0;j<5;j++) {
        const f=.59+j*.077;
        const at=t=>A.map((v,k)=>v+(B[k]-v)*t);
        shaft(at(f),at(f+.056),.067+.007*j,37,9);
      }
      shaft([s*.31,.372,z-.46],[s*.734,.322,z-.02],.042,81);
      shaft([s*.735,.322,z-.02],[s*.32,.362,z+.49],.036,75);
      for(const off of [-.135,.135]) {
        shaft([s*.19,.377,z+off],[s*.19,.29,z+off+.003],.031,91,6);
      }
    }
    const axle=(a,b,r,c)=>shaft([a,.426,z],[b,.426,z],r,c);
    axle(-.784,.784,.076,63);
    axle(-.243,.243,.176,71);
    for(const s of [-1,1]) {
      axle(.27*s,.34*s,.109,91);
      axle(.67*s,.785*s,.134,77);
      shaft([.44*s,.4,z-.37],[.733*s,.46,z],.05,64);
      shaft([.44*s,.4,z+.37],[.733*s,.46,z],.05,64);
    }
  }
  for(const x of [-.65,-.32,.031,.32,.65])
    shaft([x,.438,-2.81],[x,.438,3.01],x===.031?.091:.055,69);
  for(const x of [-.47,.56]) {
    let a=[x,.389,-2.62];
    for(let j=1;j<=16;j++) {
      const b=[x+.064*Math.sin(j*1.7+x*3),.302+.059*Math.cos(j*2.7),-2.62+.338*j];
      shaft(a,b,.017,61,7);
      a=b;
    }
  }
  // Forged towing eyes, the clevis pins and folded guards on the glacis.
  for(const s of [-1,1]) {
    const x=s*.682;
    shaft([x,1.05,-3.29],[x,1.05,-3.49],.059,86);
    shaft([x-.087,1.05,-3.477],[x+.087,1.05,-3.477],.025,128,8);
    const eye=a=>[x+.078*Math.cos(a),.97+.1*Math.sin(a),-3.49-.028*Math.cos(a*2)];
    for(let i=0;i<14;i++)shaft(eye(i*.448799),eye((i+1)*.448799),.0215,102,7);
    for(const z of [-3.239,3.407]){
      const h=z<0?1.57:1.55, w=z<0?.90:.98;
      shaft([s*(w-.171),h+.148,z],[s*(w+.171),h+.148,z],.017,94,7);
      for(const sign of [-1,1]){
        const a=s*(w+sign*.171);
        shaft([a,h-.10,z*.964],[a,h+.148,z],.016,82,7);
      }
    }
    // Wrapped welds and hinge pins remain part of the same mesh after impact.
    for(const [wx,wy,z] of APC_WHEEL_LOCAL){
      if(wx<0)continue;
      for(let j=2;j<=8;j++){
        const a=j*Math.PI/10, y=wy+.73*Math.sin(a), b=z+.73*Math.cos(a);
        shaft([s*1.389,y,b],[s*1.433,y,b],.025,106,6);
      }
    }
    for(const h of [.96,1.47]) {
      shaft([s*.53,h-.092,3.418],[s*.53,h+.091,3.418],.031,87);
      for(const k of [-1,1])shaft([s*.535,h+k*.075,3.34],[s*.535,h+k*.075,3.421],.035,65);
    }
    let prev=[s*.552,.39,-2.61];
    for(let j=1;j<=25;j++) {
      const q=j/25;
      const end=[s*(.55+.074*Math.sin(13*q)),.264+.102*Math.cos(21*q+s),-2.61+5.33*q];
      shaft(prev,end,.021,47,7);
      if(j%5===1)shaft(end,[end[0],.46,end[2]+.012],.03,76,6);
      prev=end;
    }
  }
  return [new Float32Array(vertices),new Uint32Array(out)];
}
