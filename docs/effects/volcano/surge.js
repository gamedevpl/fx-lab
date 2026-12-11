import { ANVIL_FACE, bakeImpactCoast, updateBankTransfer, waterDuration, pulse } from "./impact-wave.js?v=2";
// Low-resolution counterpart of the GPU face-flux solver. It supplies heights
// and incoming discharge for CPU collisions without reading back a render target.
const N = 96,
  DOMAIN = 136,
  DX = DOMAIN / N;
// Mouths in the basin, including four vents around the shelf.
export const forgeVents = [[-4,-10], [12,9], [4,-13], [-16,6], [-26,-19], [17,-31], [-29,8]];
export function createLake(shore) {
  const bed = new Float32Array(N * N);
  const height = bed.slice(),
    thermal=bed.slice(), head=bed.slice(),
    east = bed.slice(),
    north = bed.slice(),
    depth = bed.slice();
  let lastLevel = Infinity,
    simTime = 0;
  const vents = [];
  const coast=bakeImpactCoast(shore),wave=new Float32Array(4);
  const shoreCells=[], pickups=[];
  let pickupLevel=Infinity;
  for (let z = 0; z < N; z++)
    for (let x = 0; x < N; x++) {
      const sx = 2 * x,
        sz = 2 * z,
        i = z * N + x;
      bed[i] =
        ((shore[sz * 192 + sx] +
          shore[sz * 192 + sx + 1] +
          shore[(sz + 1) * 192 + sx] +
          shore[(sz + 1) * 192 + sx + 1]) *
          10) /
          255 -
        12;
      const worldX = (x + 0.5) * DX - 68,
        worldZ = (z + 0.5) * DX - 68;
      const dx=worldX-ANVIL_FACE[0], r=Math.hypot(dx,worldZ);
      if(r>1 && r<27 && bed[i]<.5)
        shoreCells.push({i,r,dx:dx/r,dz:worldZ/r,angle:Math.atan2(worldZ,dx),gain:0,arrival:0,nx:0,nz:0});
      const vx = worldX - 14,
        vz = worldZ - 16,
        side = vz - 0.32 * vx;
      const a =
          0.43 * (vx + 0.42 * vz) ** 2 +
          2.7 * side * side +
          0.37 * Math.sin(vx * 1.3) * side,
        b = (worldX + 20) ** 2 + (worldZ + 11) ** 2;
      const rx=worldX+6, bend=worldZ+15-.32*rx-1.6*Math.sin(.21*rx);
      const rift=.066*rx*rx+1.65*bend*bend;
      if (a < 210 || b < 220 || rift < 125)
        vents.push([
          i,
          Math.exp(-a / 4.5) - 0.2 * Math.exp(-a / 22.5),
          Math.exp(-b / 6) - 0.25 * Math.exp(-b / 24),
          Math.exp(-rift/2.5)-.20*Math.exp(-rift/12.5),
        ]);
      if (Math.hypot((x + 0.5) * DX - 68, (z + 0.5) * DX - 68) > 58)
        bed[i] = 60;
    }
  function setLevel(level) {
    if (level === lastLevel) return;
    for (let i = 0; i < depth.length; i++)
      depth[i] = Math.max(0, Math.min(10, level - bed[i]));
    lastLevel = level;
  }
  function index(x, z) {
    return (
      Math.max(1, Math.min(N - 2, Math.floor((z + 68) / DX))) * N +
      Math.max(1, Math.min(N - 2, Math.floor((x + 68) / DX)))
    );
  }
  function impulse(x, z, amount, radius, elongated) {
    const center = index(x, z),
      span = Math.ceil((radius * (elongated ? 4.5 : 2.7)) / DX);
    const r = Math.hypot(x, z) || 1;
    for (let row = -span; row <= span; row++)
      for (let col = -span; col <= span; col++) {
        const i = center + row * N + col;
        if (!depth[i]) continue;
        const dx = ((i % N) + 0.5) * DX - 68 - x,
          dz = (Math.floor(i / N) + 0.5) * DX - 68 - z;
        const across = (-dx * z + dz * x) / r,
          along = (dx * x + dz * z) / r;
        const skew=along+.32*across+.038*across*across;
        const shape = elongated
          ? skew*skew + across*across*.32
          : dx * dx + dz * dz;
        const load = amount * Math.exp(-shape / (radius * radius));
        const trough=elongated ? .37*amount*Math.exp(-((skew-Math.sign(elongated)*radius*1.75)**2+.38*across*across)/(radius*radius)) : 0;
        height[i] += load-trough;
        if (elongated) {
          east[i] -= elongated * (x / r) * load * 2.4;
          north[i] -= elongated * (z / r) * load * 2.4;
        }
      }
  }
  function exciteBank(level,dt){
    if(pickupLevel!==level){
      pickups.length=0;
      for(const site of shoreCells){
        if(depth[site.i] && updateBankTransfer(coast,site,level))pickups.push(site);
      }
      pickupLevel=level;
    }
    for(const {i,arrival,gain,nx,nz} of pickups){
      let load=0,force=0;
      for(let j=0;j<4;j+=2){
        const age=wave[j]-arrival,power=wave[j+1];
        if(!power || age<0 || age>waterDuration+dt)continue;
        const now=pulse(age,waterDuration)*power;
        load+=now-pulse(age-dt,waterDuration)*power;
        force+=now;
      }
      height[i]+=1.18*load*gain*Math.min(1,depth[i]/.88);
      east[i]+=dt*42*force*gain*nx*Math.min(1,depth[i],depth[i+1]);
      north[i]+=dt*42*force*gain*nz*Math.min(1,depth[i],depth[i+N]);
    }
  }
  function step(level, strike, dt) {
    setLevel(level);
    simTime += dt;
    for(let j=0;j<4;j+=2)if(wave[j+1]){
      wave[j]+=dt;
      if(wave[j]>6)wave[j+1]=0;
    }
    if((wave[1] && wave[0]<2) || (wave[3] && wave[2]<2))exciteBank(level,dt);
    const v1 = 0.38 + 0.24 * Math.sin(simTime * 1.14),
      v2 = 0.26 + 0.2 * Math.cos(simTime * 0.78);
    const supply=.84+.26*Math.sin(.68*simTime)+.18*Math.cos(.39*simTime+.7);
    const decay=Math.exp(-.48*dt);
    for(let i=0;i<thermal.length;i++)thermal[i]=depth[i]>0?thermal[i]*decay:0;
    for (const [i, a, b, rift] of vents){
      if(depth[i]<=0)continue;
      const feed=a*v1+b*v2+rift*supply;
      height[i]+=feed*dt;
      thermal[i]=Math.min(1.4,thermal[i]+dt*2.09*Math.max(0,feed));
    }
    if (strike) impulse(...strike);
    const pressure = (12 * dt) / DX;
    for(let i=0;i<head.length;i++)head[i]=height[i]+.132*thermal[i];
    const drag=(a,b)=>{
      const x=Math.min(1,Math.max(0,(.5*(a+b)-.01)/.82));
      return Math.exp(-dt*(.70-.51*x*x*(3-2*x)+.18*Math.abs(a-b)));
    };
    for (let i = N + 1; i < N * (N - 1) - 1; i++) {
      const d = depth[i];
      east[i] =
        d > 0 && depth[i + 1] > 0
          ? drag(thermal[i],thermal[i+1]) * east[i] +
            pressure * Math.min(d, depth[i + 1]) * (head[i] - head[i + 1])
          : 0;
      north[i] =
        d > 0 && depth[i + N] > 0
          ? drag(thermal[i],thermal[i+N]) * north[i] +
            pressure * Math.min(d, depth[i + N]) * (head[i] - head[i + N])
          : 0;
    }
    for (let i = N + 1; i < N * (N - 1) - 1; i++)
      height[i] =
        depth[i] > 0
          ? height[i] -
            (dt / DX) * (east[i] - east[i - 1] + north[i] - north[i - N])
          : 0;
  }
  function sample(x, z) {
    const gx = (x + 68) / DX - 0.5,
      gz = (z + 68) / DX - 0.5;
    const i = index(x - DX * 0.5, z - DX * 0.5),
      u = gx - Math.floor(gx),
      v = gz - Math.floor(gz);
    return (
      (height[i] * (1 - u) + height[i + 1] * u) * (1 - v) +
      (height[i + N] * (1 - u) + height[i + N + 1] * u) * v
    );
  }
  function bank(angle, level) {
    setLevel(level);
    const x = Math.cos(angle),
      z = Math.sin(angle);
    // Walk inward from open water to include the projecting basalt shoulders.
    let r = 27;
    while (r > 3 && depth[index(x * r, z * r)] > 0.7) r -= DX * 0.35;
    r += DX * 1.1;
    return [x * r, z * r];
  }
  function radialFlux(x, z) {
    const i = index(x, z),
      r = Math.hypot(x, z) || 1;
    return ((east[i]+east[i-1])*x+(north[i]+north[i-N])*z)/(2*r);
  }
  return {
    step,
    sample,
    bank,
    incoming:(x,z)=>Math.max(0,-radialFlux(x,z)),
    outgoing:(x,z)=>Math.max(0,radialFlux(x,z)),
    coast,wave,
    strikeRock(power){
      wave[2]=wave[0];wave[3]=wave[1];wave[0]=0;wave[1]=power;
    },
    isOpenWater: (x,z,level) => bed[index(x,z)] < level-.7,
    reset() {
      wave.fill(0);pickupLevel=Infinity;
      height.fill(0);thermal.fill(0);
      east.fill(0);
      north.fill(0);
      lastLevel = Infinity;
      simTime = 0;
    },
  };
}
