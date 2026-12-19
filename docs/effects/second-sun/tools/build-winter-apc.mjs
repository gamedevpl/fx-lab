// Bake the Winter Front carrier without depending on the Winter Front runtime.
import { writeFileSync } from 'node:fs';
import { APC, axles, batch, carrier, primitives } from '../../winter/geometry.js';

function pose(offset) {
  const mesh = batch();
  carrier(mesh, {age:-1, x:0, ramp:0, offset});
  // Closed ramp in this shot. Hinges, pins and steel grab rails belong to
  // the carrier, well in front of the original painted plate.
  const metal=0x5c6557, dark=0x252d27;
  function fit(shape,x,y,z,w,h,d,col,rz=0,rx=0) {
    mesh.add(shape,x,y,z+APC[2],w,h,d,col,0,rz,rx,10);
  }
  for(const s of [-1,1]) {
    const z=s*.57;
    fit("round",-3.49,1.52,z,.041,.65,.041,metal);
    for(const y of [1.207,1.835]) {
      fit("round",-3.437,y,z,.058,.134,.058,dark,Math.PI/2);
      fit("nut",-3.509,y,z,.057,.024,.057,metal,Math.PI/2);
    }
    for(const y of [1.25,1.73]) {
      fit("box",-3.423,y,s*.42,.044,.094,.186,dark);
      fit("round",-3.454,y,s*.422,.065,.123,.065,metal);
      fit("nut",-3.451,y,s*.356,.041,.04,.041,metal,Math.PI/2);
    }
    fit("round",-3.435,.732,s*.46,.127,.29,.127,metal,0,Math.PI/2);
    for (const q of [-1,1]) {
      fit("box",-3.403,.798,s*.46+q*.087,.104,.225,.062,dark);
    }
  }
  for(const y of [1.27,1.335,1.4]) {
    fit("box",-3.429,y,0,.03,.044,.45,dark);
    fit("box",-3.452,y+.014,0,.064,.023,.47,metal,0,.0);
  }
  return mesh.data;
}
const idle = pose(0);
const rolled = pose(0.1);
const shapes = primitives({});
const vertices = [], indices = [];
const wheels = new Set();

for (const [name, parts] of Object.entries(idle)) {
  const shape = shapes[name];
  for (let i=0; i<parts.length; i+=16) {
    const m = parts.slice(i,i+16);
    const kind = Math.floor(m[15]);
    const [x,y,z] = [m[3],m[7],m[11]-APC[2]];
    const moving = m.some((v,j) => Math.abs(v-rolled[name][i+j]) > 1e-6);
    let pivot = [0,0,0], id = 0;
    if (moving) {
      // Only wheel subassemblies respond to rolling the same pose in place.
      const ax = axles.reduce((a,b) => Math.abs(x-a)<Math.abs(x-b) ? a : b);
      id = 1 + (3-axles.indexOf(ax))*2 + Number(z>0);
      pivot = [ax,.603,Math.sign(z)*1.14];
      wheels.add(id);
    }
    const mat = kind===9 ? 8 : kind===3 ? (x>0 ? 11 : 12) : kind===11 ? 17 : kind===10 ? 18 : 16;
    const base = vertices.length/12;
    const inv = [0,4,8].map(j=>1/(m[j]**2+m[j+1]**2+m[j+2]**2));
    const a=shape.vertices;
    for (let j=0; j<a.length; j+=6) {
      const p=[], n=[];
      for(let k=0;k<3;k++){
        p.push([x,y,z][k]-pivot[k]+a[j]*m[k]+a[j+1]*m[k+4]+a[j+2]*m[k+8]);
        n.push(a[j+3]*m[k]*inv[0]+a[j+4]*m[k+4]*inv[1]+a[j+5]*m[k+8]*inv[2]);
      }
      const l = Math.hypot(...n)||1;
      // Winter Front faces +X. Rotate into the road's -Z space.
      vertices.push(p[2],p[1],-p[0], n[2]/l,n[1]/l,-n[0]/l,
        p[0]+p[2]*.75,p[1]+p[2]*.35,mat,id,
        mat===8?0.83:Math.round(m[12]*255)*256+Math.round(m[13]*255),m[14]);
    }
    for (const index of shape.indices) indices.push(index+base);
  }
}
if(wheels.size!==8 || !vertices.every(Number.isFinite)) throw Error('Invalid carrier geometry');
const data = [new Uint32Array([0x48534D56,1,vertices.length/12,indices.length]),
  new Float32Array(vertices),new Uint32Array(indices)];
writeFileSync(new URL('../assets/winter-apc.bin',import.meta.url),
  Buffer.concat(data.map(view=>Buffer.from(view.buffer))));
console.log(vertices.length/12, 'vertices',indices.length/3, 'triangles');
