// Yard-scale gust. The geometry mask is shared by the GPU and CPU paths.
// XYZ hold the deflected flow and W the local pressure arrival in scene time.
import { CABIN_POS, BARN_POS, terrainH, roadCenterX, waveArrivalTime, smoothstep, clamp } from "./terrain.js";
import { buildHeroTrees } from "./scene.js";

export const yard = {
  width:64, height:28, depth:48, frames:72, start:4.75, hz:4,
  origin:[-32,15,-66], pitch:[1,1,1.5]
};
export const spray = {count:1024, steps:64, hz:24};
const {width,height,depth,origin,pitch} = yard;
const {count,steps,hz} = spray;
const crowns = buildHeroTrees().filter(tr=>tr.z>-65 && tr.z < 1 && Math.abs(tr.x)<29);

export function windGrid() {
  const data = new Float32Array(width*height*depth*4);
  const screens = [
    [CABIN_POS.x,CABIN_POS.z,6,6], [BARN_POS.x,BARN_POS.z,5,5],
    [roadCenterX(-39.5)+1.15,-39.5,1.7,3.1],
    ...crowns.map(tr=>[tr.x,tr.z,1.9,tr.height*.72])
  ];
  for (let z=0;z<depth;z++) for (let x=0;x<width;x++) {
    const px=origin[0]+x+.5, pz=origin[2]+(z+.5)*pitch[2];
    const bed=terrainH(px,pz);
    const nearby=screens.filter(([cx,cz,w])=>Math.abs(px-cx)<w*2.7 && pz>cz-w*2 && pz<cz+w*5);
    for(let y=0;y<height;y++) {
      const py=origin[1]+y+.5, h=py-bed;
      let lateral=-.5, lift=.4, speed=1;
      for(const [cx,cz,w,top] of nearby) {
        const dx=(px-cx)/w, dz=(pz-cz)/w;
        const shadow=(1-smoothstep(top-.6,top+2.7,h))*smoothstep(-2,-.55,dz)*(1-smoothstep(1,5,dz));
        const core=shadow*(1-smoothstep(.35,1.3,Math.abs(dx)));
        const edge=shadow*Math.exp(-2.8*(Math.abs(dx)-1.04)**2);
        // A shear layer at either corner rolls back into the lee.
        lateral+=Math.sign(dx)*edge*(9-16*smoothstep(0,2.4,dz));
        lift+=4.2*core+1.6*edge;
        speed*=1-.88*core+.28*edge;
      }
      const i=4*((z*height+y)*width+x);
      data[i]=lateral; data[i+1]=lift;
      data[i+2]=h<0?0:18*speed*(.52+.48*smoothstep(0,3,h));
      data[i+3]=waveArrivalTime(px,pz,py);
    }
  }
  return data;
}

// Interleaved position/birth and launch velocity/drag. Stable across seeks.
export function spraySeeds() {
  const data=new Float32Array(count*8);
  let seed=76213;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<count;i++) {
    let x,y,z,t;
    if(i%4===0) {
      x=CABIN_POS.x+(rand()-.5)*10;
      z=CABIN_POS.z+(rand()-.5)*7;
      y=terrainH(x,z)+6.05-.29*Math.abs(z-CABIN_POS.z);
      t=waveArrivalTime(x,z,y)+.03;
    } else if (i%4===1) {
      const tree=crowns[Math.floor(rand()*crowns.length)];
      x=tree.x+(rand()-.5)*2.6; z=tree.z+(rand()-.5)*2.6;
      y=tree.y+tree.height*(.37+.49*rand());
      t=tree.hitT+.035;
    } else {
      z=-63+rand()*57;
      x=roadCenterX(z)+(rand()<.5?-1:1)*(3.05+rand()*3.92);
      y=terrainH(x,z)+.08;
      t=waveArrivalTime(x,z,y)+.064;
    }
    const fine=rand();
    const bank=i%4>=2;
    const birth=t+(bank?.26:.18)*rand(), cross=(rand()-.5)*5;
    const lift=bank?.34+rand()*1.5:1.6+rand()*5.6;
    const run=bank?6.+rand()*8:2+rand()*6;
    data.set([x,y,z,birth,cross,lift,run,1.15+fine*4],i*8);
  }
  return data;
}

export const windWGSL = `
@group(0) @binding(4) var<storage,read> flow: array<vec4f>;
fn gust(i:u32,t:f32) -> vec3f {
  let cell = flow[i];
  let age=t-cell.w;
  let strength=smoothstep(0.,.145,age)*exp(-max(0.,age-.19)*1.8);
  let curl=sin(f32(i%${width}u)*.57+age*7.)*sin(f32(i/${width*height}u)*.63-age*4.);
  return strength*(cell.xyz + vec3f(2.9*curl,1.6*curl,-2.*curl));
}`;

export const sprayWGSL = windWGSL + `
@group(0) @binding(0) var<storage,read> seeds: array<vec4f>;
@group(0) @binding(1) var<storage,read_write> path: array<vec4f>;
@compute @workgroup_size(64)
fn carry(@builtin(global_invocation_id) id: vec3u) {
  let spawn=seeds[2u*id.x];
  let launch=seeds[2u*id.x+1u];
  var p=spawn.xyz;
  var v=launch.xyz;
  for(var f=0u; f<${steps}u; f++) {
    path[f*${count}u+id.x]=vec4f(p,spawn.w);
    let at=(p-vec3f(${origin}))/vec3f(${pitch});
    let cell=vec3u(clamp(at,vec3f(0),vec3f(${width-1},${height-1},${depth-1})));
    let air=gust((cell.z*${height}u+cell.y)*${width}u+cell.x,spawn.w+f32(f)/${hz}.);
    v+=((air-v)*launch.w-vec3f(0.,6.,0.))/${hz}.;
    p+=v/${hz}.;
  }
}`;

export function gust(grid,i,t,out) {
  const age=t-grid[4*i+3];
  const strength=smoothstep(0,.145,age)*Math.exp(-Math.max(0,age-.19)*1.8);
  const curl=Math.sin((i%width)*.57+age*7)*Math.sin(Math.floor(i/(width*height))*.63-age*4);
  out[0]=strength*(grid[4*i]+2.9*curl);
  out[1]=strength*(grid[4*i+1]+1.6*curl);
  out[2]=strength*(grid[4*i+2]-2*curl);
}

export function carryCPU(grid,seeds) {
  const path=new Float32Array(count*steps*4), air=[0,0,0];
  for(let i=0;i<count;i++) {
    const p=seeds.slice(8*i,8*i+4), v=seeds.slice(8*i+4,8*i+8);
    for(let f=0;f<steps;f++) {
      path.set(p,4*(f*count+i));
      const x=clamp(Math.floor(p[0]-origin[0]),0,width-1);
      const y=clamp(Math.floor(p[1]-origin[1]),0,height-1);
      const z=clamp(Math.floor((p[2]-origin[2])/pitch[2]),0,depth-1);
      gust(grid,(z*height+y)*width+x,p[3]+f/hz,air);
      for(let j=0;j<3;j++) {
        v[j]+=((air[j]-v[j])*v[3]-(j===1?6:0))/hz;
        p[j]+=v[j]/hz;
      }
    }
  }
  return path;
}
