import {shelfRelief} from "./shelf-relief.js";
import {ceilingHeight,outlets} from "./ceiling.js?v=12";
// Procedural 3D geometry builders for Living Volcano (v5.1, zero external assets).
// World scale: 1 unit = 1 meter. Outer caldera radius ~112 m, basalt ridge top ~6.2 m, smith ~2.0 m.

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}

function fbm2(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    s += a * vnoise2(x * f, y * f);
    f *= 2.04;
    a *= 0.5;
  }
  return s;
}

function ridgeNoise2(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) {
    const n = 1.0 - Math.abs(vnoise2(x * f, y * f) * 2.0 - 1.0);
    s += a * n * n;
    f *= 2.07;
    a *= 0.5;
  }
  return s;
}

// Shared asymmetric volcanic ridge footprint (matches shaders.js ridgeRadiusAtAngle)
export function ridgeRadiusAtAngle(ang) {
  const axial = Math.cos(ang + .22);
  return (6.4 + 1.65 * axial + .57 * Math.sin(3 * ang + .6))
    / Math.sqrt(1 - .68 * axial * axial) + .36 * Math.cos(5 * ang - .8);
}

function computeSmoothNormals(verts, indices, stride) {
  const nVerts = verts.length / stride;
  for (let i = 0; i < nVerts; i++) {
    verts[i * stride + 3] = 0;
    verts[i * stride + 4] = 0;
    verts[i * stride + 5] = 0;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * stride;
    const ib = indices[i + 1] * stride;
    const ic = indices[i + 2] * stride;
    const abx = verts[ib] - verts[ia], aby = verts[ib + 1] - verts[ia + 1], abz = verts[ib + 2] - verts[ia + 2];
    const acx = verts[ic] - verts[ia], acy = verts[ic + 1] - verts[ia + 1], acz = verts[ic + 2] - verts[ia + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    verts[ia + 3] += nx; verts[ia + 4] += ny; verts[ia + 5] += nz;
    verts[ib + 3] += nx; verts[ib + 4] += ny; verts[ib + 5] += nz;
    verts[ic + 3] += nx; verts[ic + 4] += ny; verts[ic + 5] += nz;
  }
  for (let i = 0; i < nVerts; i++) {
    const o = i * stride + 3;
    const l = Math.hypot(verts[o], verts[o + 1], verts[o + 2]) || 1;
    verts[o] /= l; verts[o + 1] /= l; verts[o + 2] /= l;
  }
}

// 1) High-resolution radial disc grid for the 3D displaced lava sea.
export function buildLavaSeaMesh(rings = 140, segs = 180, maxR = 66.0) {
  // Keep the near grid byte-for-byte identical. The coarser apron runs
  // under the outer cliffs, outside the dynamic shallow-water domain.
  const skirt = 12, total = rings + skirt;
  const verts = new Float32Array((total + 1) * (segs + 1) * 4);
  let v = 0;
  for (let r = 0; r <= total; r++) {
    const t = Math.min(1,r / rings);
    const rad = 2.5 + (maxR - 2.5) * Math.pow(t, 1.38) + Math.max(0, r-rings)*6;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      verts[v++] = Math.cos(a) * rad;
      verts[v++] = Math.sin(a) * rad;
      verts[v++] = t;
      verts[v++] = a;
    }
  }
  const indices = new Uint32Array(total * segs * 6);
  let idx = 0;
  const row = segs + 1;
  for (let r = 0; r < total; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * row + s;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices[idx++] = a; indices[idx++] = b; indices[idx++] = c;
      indices[idx++] = b; indices[idx++] = d; indices[idx++] = c;
    }
  }
  return { verts, indices };
}

function createRockBuilder() {
  const pos = [];
  const idx = [];
  const stride = 9;

  function addVert(x, y, z, nx, ny, nz, u, v, matId) {
    const id = pos.length / stride;
    pos.push(x, y, z, nx, ny, nz, u, v, matId);
    return id;
  }
  function addTri(a, b, c) { idx.push(a, b, c); }

  // Fractured basalt rock outcrop / jagged reef slab (craggy flat/stepped volcanic strata, NOT pointy party hats!)
  function addBasaltOutcrop(cx, cy, cz, rx, ry, rz, yaw, seed, matId = 0) {
    // The scree beneath the distant cliffs occupies only a few pixels.
    // Keep the full profile for the forge and nearby reefs.
    const segs = matId === 1 ? 8 : 12, stacks = matId === 1 ? 3 : 7;
    const ca = Math.cos(yaw), sa = Math.sin(yaw);
    const start = pos.length / stride;
    for (let j = 0; j <= stacks; j++) {
      const t = j / stacks;
      // Stepped fractured cliff silhouette: wide irregular base, jagged terraced ledges, fractured flat-ish broken crest
      const stepLedge = 1.0 - 0.18 * Math.floor(t * 4.0) / 4.0;
      const taper = Math.pow(1.0 - t * 0.78, 0.52) * stepLedge;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const n = ridgeNoise2(Math.cos(a) * 1.3 + seed, Math.sin(a) * 1.3 + t * 2.2 + seed * 2.1, 3);
        const jag = 0.62 + 0.68 * n;
        const lx = Math.cos(a) * rx * taper * jag;
        const lz = Math.sin(a) * rz * taper * jag;
        const ly = t * ry + (hash2((i % segs) * 4.3 + seed, j * 6.1) - 0.5) * ry * 0.12 * (t > 0.2 ? 1 : 0);
        const wx = cx + lx * ca - lz * sa;
        const wz = cz + lx * sa + lz * ca;
        addVert(wx, cy + ly, wz, Math.cos(a), 0.3, Math.sin(a), i / segs, t, matId);
      }
    }
    const row = segs + 1;
    for (let j = 0; j < stacks; j++) {
      for (let i = 0; i < segs; i++) {
        const a = start + j * row + i, b = a + 1, c = a + row, d = c + 1;
        addTri(a, c, b); addTri(b, c, d);
      }
    }
    // Fractured broken top cap
    const topCenter = addVert(cx, cy + ry * 0.96, cz, 0, 1, 0, 0.5, 1, matId);
    const topStart = start + stacks * row;
    for (let i = 0; i < segs; i++) {
      addTri(topStart + i, topCenter, topStart + i + 1);
    }
  }

  function finish() {
    const verts = new Float32Array(pos);
    const indices = new Uint32Array(idx);
    computeSmoothNormals(verts, indices, stride);
    return { verts, indices };
  }

  return { addVert, addTri, addBasaltOutcrop, finish, positions: pos, getIndexCount: () => idx.length, getVertCount: () => pos.length / stride };
}

// 2) Hero volcanic environment mesh:
//    - Dramatic craggy jagged black basalt promontory ridge (like the dark rocky ledge in 00:04, 00:11, 00:37, 00:58)
//    - Asymmetric fractured basalt shoulders & distant jagged reefs (zero smooth cones or cupcakes!)
//    - Monumental dark cavern walls far in the smoky abyss
export function buildVolcanoEnvironmentMesh() {
  const b = createRockBuilder();

  // ---- A) Central jagged volcanic basalt promontory ----
  const rings = 56, segs = 96;
  const baseIdx = b.getVertCount();
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const edgeR = ridgeRadiusAtAngle(a);
      const rad = edgeR * 1.45 * Math.pow(t, 1.12);
      const px = Math.cos(a) * rad;
      const pz = Math.sin(a) * rad;

      const rn = rad / edgeR;
      // An oblique cap rock projects from the ridge. Its narrow nose carries
      // the forge; a broken step below it catches melt before the shore.
      const crest = .245 - .092*Math.cos(a+.28) + .026*Math.cos(4*a-.7)
        + .021*Math.sin(7*a+.3);
      const margin = Math.max(0, Math.min(1, (rad-1.10)/1.28));
      const slope = Math.max(0, (rn - crest) / (1.45 - crest));
      const lip = Math.min(1, slope / (.18+.055*Math.sin(3*a+.4)));
      const ledge = lip * lip * (3 - 2 * lip);
      const apron = Math.max(0, (slope - .28) / .72);
      const crags = (ridgeNoise2(px*.34+4.1,pz*.34-2.7,4)-.46)*1.8
        + (ridgeNoise2(px*.78-1.9,pz*.78+5.3,3)-.46)*.51;
      const bench = Math.max(0, 1 - Math.abs(slope - .39) / .19);
      const chute = Math.exp(-((pz + .44*px - .68)**2)/.68);
      const seam = .48*px + .87*pz + .34*Math.sin(px*1.72);
      const fracture = .28*Math.floor(seam*1.5) - .42*seam;
      const y = 6.20 + shelfRelief(px,pz) + margin*(fracture+.52*crags) - (3.15 + .85*Math.sin(a-.6))*ledge
        - 9.5 * apron + lip*(crags + .69*bench - 1.05*chute);
      b.addVert(px, y, pz, 0, 1, 0, px * 0.08, pz * 0.08, 0);
    }
  }
  const row = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const i0 = baseIdx + r * row + s;
      const i1 = i0 + 1;
      const i2 = i0 + row;
      const i3 = i2 + 1;
      b.addTri(i0, i1, i2);
      b.addTri(i1, i3, i2);
    }
  }

  // Break the cap along oblique faults. Seed each splinter on a vertex
  // of the actual shelf, with the work area and planted feet left clear.
  const cap=b.positions;
  for(let i=0;i<164;i++){
    const ring=4+Math.floor(hash2(i,8)*15);
    const sector=Math.floor(hash2(i,91)*segs);
    const k=9*(baseIdx+ring*row+sector);
    const x=cap[k],y=cap[k+1],z=cap[k+2];
    if(Math.hypot(x,z)<1.07 || Math.hypot(x-.62,z)<.71 || y<2.1)continue;
    const size=.026+.29*Math.pow(hash2(i,54),3);
    const start=b.getVertCount(),yaw=-.39+.61*hash2(i,4);
    for(let j=0;j<2;j++)for(let m=0;m<5;m++){
      const a=2*Math.PI*m/5;
      const r=size*(1-.31*j)*(.72+.58*hash2(i,m));
      const u=r*Math.cos(a)+.21*size*j,v=.51*r*Math.sin(a);
      b.addVert(x+u*Math.cos(yaw)-v*Math.sin(yaw),y+size*(j?.24+.34*hash2(i,m):-.64),
        z+v*Math.cos(yaw)+u*Math.sin(yaw),0,1,0,x,z,0);
    }
    for(let m=0;m<5;m++){
      const a=start+m,c=start+(m+1)%5;
      b.addTri(a,a+5,c);b.addTri(c,a+5,c+5);
      if(m>0 && m<4)b.addTri(start+5,c+5,a+5);
    }
  }

  // ---- B) Asymmetric fractured basalt shoulder outcrops flanking the ridge (low & jagged, never blocking the smith!) ----
  const outcrops = [
    // [cx, cy, cz, rx, ry, rz, yaw, seed]
    [-3.9, 1.8,  1.3, 3.8, 3.5, 1.6,  0.35, 1.3],
    [ 5.2,  .6, -1.1, 3.1, 2.8, 1.8, -0.42, 2.7],
    [-2.2,  .3, -3.7, 3.4, 3.0, 1.4,  0.90, 4.1],
    [  .6,  .3,  3.3, 3.4, 2.9, 1.2, -0.80, 5.5],
    [-10.4, -4.1, 3.6, 3.2, 3.4, 2.4,  0.15, 6.9],
    [ 10.8, -4.1, 4.0, 3.5, 2.8, 2.5, -0.25, 8.2],
  ];
  for (const o of outcrops) {
    b.addBasaltOutcrop(o[0], o[1], o[2], o[3], o[4], o[5], o[6], o[7], 0);
  }

  // ---- C) Low jagged volcanic reefs / broken obsidian ledges scattered sparsely in the distant lake ----
  const shelfIndices=b.getIndexCount();
  const reefs = [
    [-29, -5.2, -16, 6.5, 4.7, 3.2,  0.55, 11.4],
    [ 31, -5.2, -18, 7.2, 4.2, 3.5, -0.60, 14.2],
    [-36, -5.2,  12, 6.0, 4.1, 3.0,  1.15, 17.8],
    [ 37, -5.2,  15, 6.4, 3.7, 3.4, -1.05, 20.6],
    [-19, -5.2, -39, 8.5, 5.3, 4.0,  0.22, 23.9],
    [ 22, -5.2, -41, 9.0, 6.1, 4.2, -0.30, 27.1],
    [  0, -5.2, -47, 10.5, 5.5, 4.6, 0.08, 31.5],
  ];
  for (const r of reefs) {
    b.addBasaltOutcrop(r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], 0);
  }

  // D) Staggered basalt headlands. Closed cross sections run from the
  // submerged toe through tilted ash beds to a second, steeper back face.
  // Leave sight lines through both ranks toward the incandescent gullies.
  // Bearing is measured east from -Z. Crest heights are above world zero.
  const spurs = [
    // bearing, radius, half span (radians), depth, height, shoulder bias
    [-1.76,48,.26,6,9, .8],[-1.08,47,.27,7,5,-.5],[-.65,41,.16,4,3,.7],
    [-.09,49,.31,7,6,.47],[.72,45,.29,6,8,-.25],[1.16,52,.35,6,12,.9],
    [1.87,51,.24,7,8,-.4],[2.67,53,.25,6,5,.8],[-2.63,49,.29,5,11,-.5],
    [-2.94,84,.37,11,26,.7],[-2.18,79,.44,13,16,-.6],[-1.48,76,.32,9,24,-.7],
    [-.86,82,.35,12,17,.8],[-.43,74,.31,11,24,-.6],[.08,79,.24,8,9,.4],
    [.76,81,.32,10,26,-.7],[1.47,72,.38,8,14,.9],[2.25,85,.42,12,25,-.6],
  ];
  const profile=[[1,-.12],[.78,.24],[.57,.34],[.51,.59],[.28,.65],[.24,.91],
    [.07,1],[-.26,.89],[-.52,.62],[-.91,-.12]];
  for(const [id,[az,r,arc,depth,top,bias]] of spurs.entries()){
    const first=b.getVertCount(), steps=Math.ceil(arc*r*2.15), stride=profile.length;
    const seed=17.49*id;
    for(let i=0;i<=steps;i++){
      const u=i/steps*2-1, a=az+u*arc;
      const shape=Math.max(0,1-u*u)**.54;
      // Slide groups of fault blocks along a common dipping bed. Each
      // spur gets a different breach, escarpment and erosion profile.
      const dip=.78+hash2(32,id)*.34;
      const fault=Math.floor((u+.15)*5+seed);
      const notch=1.-(.34+.6*hash2(id,3))*Math.exp(-((u+.55-hash2(id,9))**2)/.024);
      const slope=shape**dip*(1+bias*u*.81)*notch*(.88+.23*hash2(fault,seed));
      const rib=ridgeNoise2(seed+u*4,2.4,3)-.44;
      const ledge=top*(.86+.35*rib+.22*vnoise2(u*6,seed));
      for(const [j,[setback,h]] of profile.entries()){
        const tear=hash2(id+31*i,j)-.5;
        const rad=r+3.8*Math.sin(a*7+seed)-depth*shape*(setback+.86*rib+.21*tear+.39*hash2(fault,seed));
        const y=-8+slope*(8+ledge)*(h+.072*tear)+.74*shape*Math.sin(7*u+id);
        b.addVert(Math.sin(a)*rad,y,-Math.cos(a)*rad,0,1,0,u,h,1);
        if(i && j){
          const k=first+i*stride+j;
          b.addTri(k-stride-1,k-1,k);b.addTri(k-stride-1,k,k-stride);
        }
      }
    }
    // Broken talus and exposed columns at the foot of the bulkhead.
    // Nearby chunks sit in the same heightfield that reflects waves.
    for(let k=0;k<6;k++){
      const u=(k<3?-1:1)*(.51+.57*hash2(k,id+18));
      const a=az+u*arc;
      const base=r-depth*(.38+.86*hash2(k,id+73));
      const w=depth*(.18+.59*hash2(id+6,k));
      const ht=top*(.18+.72*hash2(k+83,id))*Math.max(.18,1.19-Math.abs(u));
      b.addBasaltOutcrop(Math.sin(a)*base,-7,-Math.cos(a)*base,
        w,6.6+ht,w*(.36+.4*hash2(id,k)),-a+bias*.4,seed+7.13*k,1);
    }
  }

  // Close the chamber above the fissures. Periodic Cartesian noise keeps
  // the meridian welded. The wall undercuts the lip of the upper vault.
  const shoreIndices=b.getIndexCount();
  const segments=208, levels=22, wall=b.getVertCount();
  for(let j=0;j<=levels;j++){
    const t=j/levels;
    const y=-10+79*t;
    const arch=Math.max(0,(t-.58)/.42);
    for(let i=0;i<segments;i++){
      const a=i/segments*Math.PI*2;
      const x=Math.sin(a),z=-Math.cos(a);
      const rib=9*Math.cos(8*a+Math.sin(3*a)*1.6)+3*Math.sin(19*a+.028*y);
      const cleft=12*(ridgeNoise2(8*x+y*.035,8*z+.061*y,3)-.46);
      const radius=(112+rib+cleft)*(1-.98*arch**3);
      b.addVert(x*radius,y,z*radius,-x,0,-z,x,z,1);
      if(j){
        const l=wall+j*segments+i,r=wall+j*segments+(i+1)%segments;
        b.addTri(l-segments,l,r);b.addTri(l-segments,r,r-segments);
      }
    }
  }
  const capPoint=b.addVert(0,69,0,0,-1,0,0,0,1);
  const lip=wall+levels*segments;
  for(let i=0;i<segments;i++)b.addTri(lip+i,capPoint,lip+(i+1)%segments);

  // The pendant shelf is a lower overhang beneath the vault. Exclude its underside from
  // bathymetry so that liquid can still flow beneath both fissures.
  const ceilingBase=b.getVertCount(), cols=50, rows=25;
  for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
    const x=-82+3*i, edge=-6+2.3*Math.sin(x*.23)+1.4*Math.cos(x*.42);
    const z=edge+Math.min(j,15)/15*(-56-edge)-Math.max(0,j-15)*6.3;
    b.addVert(x,ceilingHeight(x,z),z,0,-1,0,x*.12,z*.12,2);
  }
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const a=ceilingBase+j*(cols+1)+i,c=a+cols+1;
    b.addTri(a,c,a+1);b.addTri(a+1,c,c+1);
  }
  // Jagged lips frame the long fissure. The tips merge into the roof mesh.
  for(const [x,z] of outlets)for(const sign of [-1,1]){
    const first=b.getVertCount(), segments=14;
    for(let i=0;i<=segments;i++){
      const u=i/segments,dx=(u-.5)*5.4,edge=Math.sin(Math.PI*u);
      const seam=z-.32*Math.sin(dx*2.2)-.10*Math.sin(dx*5.);
      const width=edge*(.42+.17*Math.sin(dx*4.+sign));
      for(let j=0;j<3;j++){
        const zz=seam+sign*(.09+j*width);
        let y=ceilingHeight(x+dx,zz)+.12;
        if(j===1)y-=edge*(.57+.23*Math.cos(dx*3.12+sign));
        b.addVert(x+dx,y,zz,0,-1,0,u,j*.5,2);
      }
    }
    for(let i=0;i<segments;i++)for(let j=0;j<2;j++){
      const a=first+i*3+j;
      if(sign>0){b.addTri(a,a+3,a+1);b.addTri(a+1,a+3,a+4);}
      else{b.addTri(a,a+1,a+3);b.addTri(a+1,a+4,a+3);}
    }
  }
  // Columnar basalt has fractured along the roof seam. Use the same
  // underside as the pendant simulation, leaving the outlet itself open.
  for(const [x,z] of outlets)for(let i=0;i<56;i++){
    const dx=12*hash2(i,53)-6;
    const dz=(i%2?1:-1)*(.88+2.3*hash2(i,51))-.38*Math.sin(dx*2.2);
    const cx=x+dx,cz=z+dz;
    const len=.21+hash2(i,52)**2*(.64+.41*Math.abs(dx));
    const radius=.26+.76*hash2(i,54);
    const first=b.getVertCount();
    for(let j=0;j<4;j++)for(let k=0;k<6;k++){
      const a=k*Math.PI/3+.25*Math.sin(i);
      const r=radius*[1,.83,.49,.11][j]*(.79+.41*hash2(i,k));
      const xx=cx+Math.cos(a)*r+.07*j;
      const zz=cz+Math.sin(a)*r*.81;
      const y=ceilingHeight(xx,zz)+.38-len*[0,.4,.87,1.][j]-.21*hash2(i,j*6+k);
      b.addVert(xx,y,zz,0,-1,0,xx,zz,2);
    }
    for(let j=0;j<3;j++)for(let k=0;k<6;k++){
      const a=first+j*6+k,c=first+j*6+(k+1)%6;
      b.addTri(a,c,a+6);b.addTri(c,c+6,a+6);
    }
    for(let k=1;k<5;k++)b.addTri(first+18,first+18+k,first+19+k);
  }
  return {...b.finish(),shelfIndices,shoreIndices};
}

// 5) Volumetric 3D molten lava fall column mesh (unit tube: angle, v=0..1, nx, nz).
export function buildLavaFallTubeGeo(segs = 14, stacks = 34) {
  const verts = new Float32Array((stacks + 1) * (segs + 1) * 4);
  let p = 0;
  for (let j = 0; j <= stacks; j++) {
    const v = j / stacks;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      verts[p++] = a; verts[p++] = v;
      verts[p++] = Math.cos(a); verts[p++] = Math.sin(a);
    }
  }
  const indices = new Uint16Array(stacks * segs * 6);
  let k = 0;
  const row = segs + 1;
  for (let j = 0; j < stacks; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
      indices[k++] = a; indices[k++] = c; indices[k++] = b;
      indices[k++] = b; indices[k++] = c; indices[k++] = d;
    }
  }
  return { verts, indices };
}

// 6) Unit billboard quad for fluid ballistic magma splashes, droplets, smoke plumes, and embers.
export function buildBillboardQuadGeo() {
  const verts = new Float32Array([
    -1, -1, 0, 0,
     1, -1, 1, 0,
    -1,  1, 0, 1,
     1,  1, 1, 1,
  ]);
  const indices = new Uint16Array([0, 1, 2, 1, 3, 2]);
  return { verts, indices };
}

// Highest rock surface in each lake cell, shared by wave reflection and gas lighting.
export function bakeShoreHeight(mesh, size = 192) {
  const values = new Uint8Array(size * size);
  // Submerged ridges slow the front between deeper channels. Even the highest
  // sill stays below the drained lake, so visible shore still comes from rock triangles.
  for(let z=0;z<size;z++)for(let x=0;x<size;x++){
    const wx=((x+.5)/size-.5)*136,wz=((z+.5)/size-.5)*136;
    const bend=2.7*Math.sin(.14*wz)+3.6*Math.sin(.10*wx+.12*wz);
    const fold=.5+.5*Math.cos(.42*wx-.24*wz+bend);
    const shelf=fold*fold*(.52+.48*vnoise2(wx*.18,wz*.18));
    const bed=-11.7+6.6*shelf;
    values[z*size+x]=Math.round((bed+12)*255/40);
  }
  // The vault projects onto the entire lake. Only include the shelf,
  // reefs and buttresses in the bathymetry, never the ceiling above them.
  const { verts, indices, shoreIndices=indices.length } = mesh;
  for (let i = 0; i < shoreIndices; i += 3) {
    const a = indices[i] * 9,
      b = indices[i + 1] * 9,
      c = indices[i + 2] * 9;
    if(verts[a+8]===2)continue;
    const ax = verts[a],
      az = verts[a + 2],
      bx = verts[b],
      bz = verts[b + 2],
      cx = verts[c],
      cz = verts[c + 2];
    const det = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (Math.abs(det) < 0.00001) continue;
    const grid = (v) => (v / 136 + 0.5) * size - 0.5;
    const x0 = Math.max(0, Math.ceil(grid(Math.min(ax, bx, cx)))),
      x1 = Math.min(size - 1, Math.floor(grid(Math.max(ax, bx, cx))));
    const z0 = Math.max(0, Math.ceil(grid(Math.min(az, bz, cz)))),
      z1 = Math.min(size - 1, Math.floor(grid(Math.max(az, bz, cz))));
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const dx = ((x + 0.5) / size - 0.5) * 136 - ax,
          dz = ((z + 0.5) / size - 0.5) * 136 - az;
        const u = (dx * (cz - az) - dz * (cx - ax)) / det,
          v = ((bx - ax) * dz - (bz - az) * dx) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const height =
          verts[a + 1] + u * (verts[b + 1] - verts[a + 1]) + v * (verts[c + 1] - verts[a + 1]);
        values[z * size + x] = Math.max(
          values[z * size + x],
          Math.min(255, Math.round(((height + 12) * 255) / 40)),
        );
      }
  }
  return values;
}
