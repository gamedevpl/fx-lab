// The same underside defines the basalt mesh and the emitting fissures.
export const outlets = [
  [-21, -14],
  [-10, -28],
];
export function ceilingHeight(x, z) {
  return (
    36.2 +
    0.088 * (-z - 14) +
    0.82 * Math.sin(x * 0.17 + z * 0.09) +
    0.4 * Math.cos(z * 0.31 - x * 0.22)
  );
}
export function createCeiling() {
  const columns = new Float32Array(outlets.length * 4);
  const shapes = new Float32Array(16 * 4),
    sections = new Float32Array(16 * 4);
  const beads = [],
    pockets = [0, 0],
    cycles = [0, 0],
    supply = [0, 0],
    strand = [0, 0],
    impact = [0, 0];
  const lamp = new Float32Array(4);
  let count = 0,
    landings = 0;
  function reset() {
    pockets.fill(0);
    cycles.fill(0);
    supply.fill(0);
    strand.fill(0);
    impact.fill(0);
    columns.fill(0);
    beads.length = 0;
    count = landings = 0;
    lamp.fill(0);
    outlets.forEach(([x, z], i) => {
      columns[i * 4] = x;
      columns[i * 4 + 1] = z;
    });
  }
  reset();
  function record(x, z, top, bottom, r, hanging, phase, seed) {
    sections.set([x, z, top, bottom], count * 4);
    shapes.set([r, hanging, phase, seed], count * 4);
    count++;
  }
  function step(dt, open, level, surface, onImpact, onRelease) {
    if (dt <= 0) return;
    count = 0;
    lamp.fill(0);
    for (let i = 0; i < outlets.length; i++) {
      const [x, z] = outlets[i],
        mouth = ceilingHeight(x, z) + 0.16,
        radius = i ? 0.42 : 0.71;
      supply[i]=Math.max(0,Math.min(1,supply[i]+dt*(open?2.45:-1.6)));
      strand[i]=Math.max(0,strand[i]-dt*2.35);
      impact[i] *= Math.exp(-dt * 2.7);
      const period = (i ? 2.36 : 1.55) + 0.35 * Math.sin(1.7 * cycles[i] + i);
      if (open) pockets[i] += dt / period;
      const draining = !open && pockets[i] > 0;
      if (pockets[i] >= 1 || draining) {
        const fill = Math.min(1, pockets[i]);
        pockets[i] = Math.max(0, pockets[i] - 1);
        cycles[i]++;
        const y = mouth - radius * (.82 + 4.21 * fill ** 2.4);
        strand[i]=fill;
        const size = radius * Math.cbrt(fill);
        // Releasing the controls lets a small pocket recede into its lip.
        // Reserve four moving slots per outlet even during rapid toggles.
        const slots=4-beads.filter(b=>b.i===i).length;
        const split=fill>.55?Math.min(slots,i?2:3):0;
        if(split){
          const seed=cycles[i]-1+i;
          const spin=seed*2.39+.38;
          const dx=Math.cos(spin),dz=Math.sin(spin);
          // Allocate volume, not radius. If the previous batch is still in
          // flight the new parent retains the mass of any omitted lobe.
          const thread=split>1?.024+.015*Math.sin(spin):0;
          const lobe=split>2?.142+.057*Math.cos(spin):0;
          const mass=[1-thread-lobe,thread,lobe];
          const kick=1.47+.31*Math.cos(seed*1.72);
          const slip=kick*lobe-.38*thread;
          const drift=.27*Math.sin(spin+1.4);
          const fall=-4.25-2.36*thread-.63*lobe;
          onRelease?.(x,y,z,size,cycles[i]+i);
          for(let j=0;j<split;j++){
            const offset=[.08,-.14,.48][j]*size;
            const speed=[-slip,-.38-slip,kick-slip][j];
            beads.push({
              i,seed:seed+j*.81,
              x:x+size*.18+offset*dx,z:z-size*.12+offset*dz,
              y:y+size*[0,1.69,.28][j],
              vy:fall+[0,2.36,.63][j],
              vx:drift+dx*speed,vz:.13*Math.cos(spin)+dz*speed,
              r:size*.83*Math.cbrt(mass[j]),age:0,
            });
          }
        }
      }
      const p = pockets[i];
      const feed=supply[i];
      if(feed>0){
        // The seam keeps feeding two small lips while the central mass
        // breaks free. During recoil the old neck draws back into the roof.
        if(feed*radius>lamp[3])lamp.set([x,mouth-.38,z,feed*radius]);
        for(const side of [-1,1]){
          const ax=x+side*radius*(side>0?1.14:1.55), az=z-side*.31;
          const root=ceilingHeight(ax,az)+.11;
          const pulse=.5+.5*Math.sin(6.283185*(p+side*.32)+i);
          const length=radius*feed*(.56+.9*pulse);
          record(ax,az,root,root-length,radius*feed*(.21+.19*pulse),2,pulse,i+side*3.1);
        }
        const remnant=radius*feed*(.68+2.25*strand[i]**2);
        record(x,z,mouth,mouth-remnant,radius*feed*.71,2,strand[i],i+.68);
      }
      if (p > 0.015)
        record(
          x,
          z,
          mouth,
          mouth - radius * (1.04 + 5.32 * p ** 2.4),
          radius * Math.cbrt(p),
          1,
          p,
          cycles[i] + i,
        );
      columns[i * 4 + 2] = impact[i];
      columns[i * 4 + 3] = p;
    }
    for (let j = beads.length - 1; j >= 0; j--) {
      const b = beads[j];
      b.age += dt;
      b.y += dt * (b.vy - 6 * dt);
      b.vy -= 12 * dt;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      // Surface tension pulls back the tail before drag stretches it.
      const response=Math.sqrt(.54/Math.max(.15,b.r));
      const mode=(10.2+1.9*Math.sin(b.seed))*response*b.age;
      const elongation=1.03+(.74*Math.cos(mode)+.37*Math.sin(mode))*
        Math.exp(-1.68*b.age*response)+.31*b.age+.15*Math.sin(.53*mode);
      const stretch=b.r*elongation;
      const y = level + surface(b.x, b.z);
      if (b.y - stretch <= y) {
        impact[b.i] = Math.max(impact[b.i], Math.min(1, b.r * 1.7));
        columns[b.i * 4 + 2] = impact[b.i];
        landings++;
        onImpact?.([b.x, y, b.z], b.r ** 3 * 1.9, 1.05, -b.vy);
        beads.splice(j, 1);
        continue;
      }
      record(
        b.x,
        b.z,
        b.y + stretch*1.33,
        b.y - stretch,
        b.r*Math.sqrt(1.69*b.r/stretch),
        0,
        b.age,
        b.seed,
      );
      const power = b.r * 1.55;
      if (power > lamp[3]) lamp.set([b.x, b.y, b.z, power]);
    }
  }
  return {
    step,
    reset,
    columns,
    shapes,
    sections,
    lamp,
    get count() {
      return count;
    },
    get landings() {
      return landings;
    },
  };
}
