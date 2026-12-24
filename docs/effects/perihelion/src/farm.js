// The house beside the road, twice: whole on the evening before, and what is
// left of it minutes after. Both are built from one outline, so the chimney,
// the corner by the road and the middle window stay where they were.
import { CABIN_POS, meshHeight, noise2, fbm2, clamp, mix, smoothstep, roadCenterX, terrainH } from "../scene/terrain.js";
import { wreckState } from "./carrier.js";
import { buildHeroTrees } from "../scene/scene.js";

// Metres in the axes of the house: x along the front, z towards the road.
export const house = {
  yard: terrainH(CABIN_POS.x, CABIN_POS.z),
  half: [4.5, 3.2], base: .62, course: .285, courses: 11, log: .165,
  windows: [-2.82, 0, 2.82], pane: [.58, .57], sill: 1.75, // half size, lower edge above the yard
  eave: 3.72, ridge: 6.22, roof: [5.35, 3.95],
  chimney: { x: -1.4, z: -.7, top: 7.15, broken: 4.5, shaft: .5, hearth: .8 },
};
const c = Math.cos(CABIN_POS.yaw), s = Math.sin(CABIN_POS.yaw);
export const toWorld = (x, y, z) => [CABIN_POS.x + x*c + z*s, house.yard + y, CABIN_POS.z - x*s + z*c];
export const toHouse = (x, z) => { const a = x - CABIN_POS.x, b = z - CABIN_POS.z; return [a*c - b*s, a*s + b*c]; };
const turn = (x, y, z) => [x*c + z*s, y, -x*s + z*c];
export const keyWindow = toWorld(house.windows[1], house.sill + house.pane[1], house.half[1]);
// The old fence, post by post, from the road corner to the yard.
const fence = [[2.2,29.2],[3.3,25.4],[4.4,21.7],[5.5,17.9],[6.6,14.2],[7.65,10.4],[8.7,6.7],[9.8,2.9],[10.8,-.85],[11.9,-4.6],[12.9,-8.4],[13.9,-12.15],[14.9,-15.9]];

function random(seed) {
  let n = seed >>> 0;
  return () => { n = Math.imul(1664525, n) + 1013904223 >>> 0; let v = n ^ n >>> 15; v = Math.imul(v, 0x2c1b3c6d); return ((v ^ v >>> 13) >>> 0) / 4294967296; };
}
const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]], add = (a, b, k = 1) => [a[0]+b[0]*k, a[1]+b[1]*k, a[2]+b[2]*k];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const unit = v => { const l = Math.hypot(...v) || 1; return v.map(n => n/l); };

// Materials of the mesh shader that belong to these two states.
const CHAR = 20, STONE = 21, RUBBLE = 22, LOG = 23, GLASS = 24, SNOW = 25, PAINT = 26;

class Mesh {
  constructor() { this.v = []; this.i = []; this.p = []; this.piece = [0,0,0,-1]; this.fate = () => -1; }
  point(p, n, u, v, m, seed = 0, ao = 1, extra = 0) { this.v.push(...p, ...n, u, v, m, seed, ao, extra); this.p.push(...this.piece); return this.v.length/12 - 1; }

  // Four chipped strata share a silhouette. Normals follow the fractured faces.
  fieldstone(centre, axis, half, seed) {
    const rng = random(1+Math.floor(seed*99733)), across = [-axis[2],0,axis[0]];
    const count = 7, phase = rng()*.7, ring = [];
    const size = Array.from({length:count},()=>.89+rng()*.19);
    this.piece = [...centre,-1];
    for (const [height,span] of [[-.94,.64],[-.50,1],[.41,.99],[.88,.75]]) {
      ring.push(size.map((k,j)=>{
        const angle=phase+Math.PI*2*j/count+.19*(rng()-.5);
        const shape=t=>Math.sign(t)*Math.pow(Math.abs(t),.71);
        const a=shape(Math.cos(angle))*half[0]*span*k*(.93+.14*rng());
        const b=shape(Math.sin(angle))*half[2]*span*k*(.95+.10*rng());
        const p=add(add(centre,axis,a),across,b);
        p[1]+=(height+.32*(rng()-.5))*half[1]+a*.085;
        return p;
      }));
    }
    const face=(a,b,c)=>{
      let n=unit(cross(sub(b,a),sub(c,a)));
      if(n.reduce((dot,v,i)=>dot+v*(a[i]-centre[i]),0)<0){ [b,c]=[c,b]; n=n.map(v=>-v); }
      for(const p of [a,b,c]) {
        const h=(p[1]-centre[1])/half[1];
        this.i.push(this.point(p,n,p[0]+.43*p[2],p[1]-.71*p[2],STONE,seed,.66+.24*h,.39));
      }
    };
    for(let i=0;i<count;i++){
      const j=(i+1)%count;
      for(let k=1;k<ring.length;k++){
        const a=ring[k-1], b=ring[k];
        face(a[i],a[j],b[i]); face(b[i],a[j],b[j]);
      }
      face(ring[0][i],ring[0][j],add(centre,[0,-1,0],half[1]));
      face(ring[3][i],ring[3][j],add(centre,[0,1,0],half[1]));
    }
  }

  // A box between eight corners. `rough` breaks the edges.
  box(centre, axes, half, m, { seed = 0, ao = 1, extra = 0, rough = 0, rand = Math.random, scale = 1 } = {}) {
    const at = []; this.piece = [...centre, this.fate(centre, m, seed)];
    for (let k = 0; k < 8; k++) {
      let p = centre;
      for (let a = 0; a < 3; a++) p = add(p, axes[a], half[a]*(k >> a & 1 ? 1 : -1)*(1 - rough*rand()));
      at.push(p);
    }
    // Cut irregular facets on masonry. Keep the eight original corners as
    // guides and use one shared intersection for each edge end.
    if (m===STONE && rough>.05) {
      const chip=random(Math.floor(105431*seed)+1361);
      const points=at.map((a,k)=>axes.map((_,d)=>add(a, sub(at[k^(1<<d)],a),
        Math.min(.27,(.002+(.011+.012*rough)*chip()**2)/half[d]))));
      const face=poly=>{
        const origin=poly[0], e=unit(sub(poly[1],origin));
        let n=unit(cross(e,sub(poly.at(-1),origin)));
        const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
        if(dot(n,sub(origin,centre))<0) { n=n.map(a=>-a); poly.reverse(); }
        const up=cross(n,e), b=this.v.length/12;
        for(const p of poly) this.point(p,n,seed+dot(sub(p,origin),e)*scale,seed*3.1+dot(sub(p,origin),up)*scale,m,seed,ao,extra);
        for(let i=2;i<poly.length;i++) this.i.push(b,b+i-1,b+i);
      };
      for(let d=0;d<3;d++) for(let side=0;side<2;side++) {
        const u=(d+1)%3, v=(d+2)%3, j=side<<d;
        const quad=[j,j^(1<<u),j^(1<<u)^(1<<v),j^(1<<v)];
        face(quad.flatMap((k,i)=>i%2 ? [points[k][u],points[k][v]] : [points[k][v],points[k][u]]));
      }
      for(const tri of points) face([...tri]);
      return;
    }
    for (const [q, u, w] of [[[1,3,7,5],2,1],[[0,4,6,2],2,1],[[2,6,7,3],0,2],[[0,1,5,4],0,2],[[4,5,7,6],0,1],[[0,2,3,1],0,1]]) {
      let n = unit(cross(sub(at[q[1]], at[q[0]]), sub(at[q[3]], at[q[0]])));
      const out = sub(q.reduce((a, j) => add(a, at[j], .25), [0,0,0]), centre);
      if (n[0]*out[0]+n[1]*out[1]+n[2]*out[2] < 0) n = n.map(e => -e);
      const b = this.v.length/12;
      q.forEach(j => this.point(at[j], n, (j >> u & 1)*half[u]*2*scale + seed, (j >> w & 1)*half[w]*2*scale + seed*3.1, m, seed, ao, extra));
      this.i.push(b, b+1, b+2, b, b+2, b+3);
    }
  }

  // A round beam. Broken ends are splinters of uneven length.
  beam(a, b, r0, r1, m, { seed = 0, ao = 1, extra = 0, rough = .06, jag0 = 0, jag1 = 0, sides = 9, step = .45, heat } = {}) {
    const rand = random(seed*7919 + 17), way = sub(b, a), length = Math.hypot(...way), w = way.map(n => n/length);
    const middle_ = add(a, way, .5); this.piece = [...middle_, this.fate(middle_, m, seed)];
    const u = unit(cross(Math.abs(w[1]) > .9 ? [1,0,0] : [0,1,0], w)), v = cross(w, u);
    const rings = Math.max(2, Math.ceil(length/step) + 1), first = this.v.length/12;
    // Wood tears along a slope, with a few long splinters on the high side.
    const tear = (jag, at) => Array.from({ length: sides }, (_, j) => jag*(.55*(.5 + .5*Math.cos(j*6.283/sides + at)) + .45*rand()**2.5)), cut0 = tear(jag0, 6.283*rand()), cut1 = tear(jag1, 6.283*rand());
    const bow = rough*.5*Math.sin(seed*13.7)*length*.12;
    for (let k = 0; k < rings; k++) for (let j = 0; j <= sides; j++) {
      const f = k/(rings-1), e = j % sides, angle = 2*Math.PI*e/sides;
      const along = f*length + (k === 0 ? -cut0[e] : k === rings-1 ? cut1[e] : 0);
      let r = mix(r0, r1, f)*(1 + rough*(2*noise2(along*1.7 + seed*31, e*1.9 + seed) - 1) + rough*.7*Math.sin(3*angle + seed*9));
      if (k === 0 && jag0 || k === rings-1 && jag1) r *= .62 + .33*rand();
      const x = Math.cos(angle), y = Math.sin(angle), p = add(add(add(a, w, along), u, x*r), v, y*r + bow*Math.sin(f*Math.PI));
      this.point(p, add([x*u[0],x*u[1],x*u[2]], v, y), j/sides, along + seed*3.7, m, seed, ao, heat ? heat(p) : extra);
    }
    for (let k = 0; k < rings-1; k++) for (let j = 0; j < sides; j++) {
      const p = first + k*(sides+1) + j, q = p + sides + 1;
      this.i.push(p, p+1, q, p+1, q+1, q);
    }
    for (const [end, back, sign] of [[0, jag0, -1], [rings-1, jag1, 1]]) {
      const middle = this.point(add(sign < 0 ? a : b, w, -sign*back*.3), w.map(n => n*sign), .5, seed, m, seed, ao*.8, -1);
      const at = Array.from({ length: sides + 1 }, (_, j) => { const k = 12*(first + end*(sides+1) + j); return this.point(this.v.slice(k, k+3), w.map(n => n*sign), .5 + .4*Math.cos(j*2*Math.PI/sides), seed + .4*Math.sin(j*2*Math.PI/sides), m, seed, ao, -1); });
      for (let j = 0; j < sides; j++) this.i.push(middle, at[sign > 0 ? j : j+1], at[sign > 0 ? j+1 : j]);
    }
  }

  // A sheet over a grid. `at(u, v)` returns a point, or null for a hole.
  sheet(nu, nv, at, m, info = () => [0, 1, 0]) {
    const p = [], e = 1e-3; this.piece = [0, 0, 0, -1];
    for (let j = 0; j <= nv; j++) for (let k = 0; k <= nu; k++) {
      const u = k/nu, v = j/nv, q = at(u, v), a = at(Math.min(1, u+e), v), b = at(Math.max(0, u-e), v), f = at(u, Math.min(1, v+e)), g = at(u, Math.max(0, v-e));
      let n = unit(cross(sub(f, g), sub(a, b))); if (n[1] < 0) n = n.map(x => -x);
      const [seed, ao, extra] = info(q, n); p.push(this.point(q, n, q[0], q[2], m, seed, ao, extra));
    }
    for (let j = 0; j < nv; j++) for (let k = 0; k < nu; k++) { const q = j*(nu+1) + k; this.i.push(p[q], p[q+1], p[q+nu+1], p[q+1], p[q+nu+2], p[q+nu+1]); }
  }

  upload(gl) {
    const vao = gl.createVertexArray(), vertices = Float32Array.from(this.v), indices = Uint32Array.from(this.i);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    for (const [at, size, from] of [[0,3,0],[1,3,12],[2,2,24],[3,4,32]]) { gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 48, from); }
    // Middle of the piece each corner belongs to, and how it flies. -1 stays.
    const pieces = Float32Array.from(this.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, pieces, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 16, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: indices.length, vramBytes: vertices.byteLength + pieces.byteLength + indices.byteLength };
  }
}

// Bricks in courses, with a dark core. `keep(angle, k)` says which ones stay.
function masonry(mesh, rand, { x, z, half, from, to, keep = () => true, soot = () => 0, tint = 0 }) {
  const tall = .15, count = Math.round((to - from)/tall), long = .3;
  for (let k = 0; k < count; k++) {
    const y = from + (k + .5)*tall, side = Math.max(2, Math.round(2*half/long)), wide = 2*half/side;
    for (let face = 0; face < 4; face++) for (let j = 0; j <= side; j++) {
      // Every other course starts with half a brick.
      const shift = k + face & 1, lo = clamp(-half + (j - (shift ? .5 : 0))*wide, -half, half), hi = clamp(-half + (j + (shift ? .5 : 1))*wide, -half, half);
      if (hi - lo < .02) continue;
      const f = (lo + hi)/2, r = half - .075, q = [[f,r],[r,-f],[-f,-r],[-r,f]][face];
      const angle = Math.atan2(q[1], q[0]);
      if (!keep(angle, y, q, rand)) continue;
      const yaw = (face & 1 ? Math.PI/2 : 0) + (rand()-.5)*.03, a = turn(Math.cos(yaw), 0, Math.sin(yaw)), b = turn(-Math.sin(yaw), 0, Math.cos(yaw));
      const out = 1 + (keep && to<=5.2 ? .049 : .018)*(rand() - .5)/half;
      mesh.box(toWorld(x + q[0]*out, y, z + q[1]*out), [a, [0,1,0], b], [(hi - lo)/2 - .006, tall*.465, .075], STONE,
        { seed: rand() + tint, ao: 1, extra: soot(y, rand), rough: to<=5.2 ? .17 : .06, rand });
    }
  }
}

// The same embers locate the residual smoke and the crackle in both ears.
export const roadsideCoals = [[-4.5,-35.6,.47],[3.05,-34.2,.91]].map(([x,z,strength]) =>
  ({ position:[x, meshHeight(x,z)+.04, z], strength }));

// The intact vehicle is normally seen from above its wheels. A roll
// exposes the underside. Build the ribs and axles in its local frame.
function undercarriage(mesh) {
  const {hullMat:m,wheelDrops} = wreckState();
  const axes=[0,4,8].map(i=>[m[i],m[i+1],m[i+2]]);
  const part=(x,h,z) => add(add(add(Array.from(m.slice(12,15)),axes[0],x),axes[1],h),axes[2],z);
  const girder=(x,y,z,half) => mesh.box(part(x,y,z),axes,half,10);
  const rod=(a,b,r) => mesh.beam(a,b,r,r,10,{sides:8,rough:0});
  for(const x of [-.78,.78]) {
    girder(x,.31,0,[.074,.12,2.81]);
    girder(x,.18,0,[.096,.027,2.82]);
    for(let i=0;i<11;i++) rod(part(x,.16,i*.51-2.55),part(x,.11,i*.51-2.55),.037);
  }
  rod(part(0,.27,-2.36),part(0,.27,2.42),.108);
  for(const [i,z] of [-2.18,-.76,.77,2.26].entries()) {
    girder(0,.26,z,[.87,.088,.12]);
    girder(0,.23,z,[.256,.15,.25]);
    for(let j=0;j<2;j++) {
      const x=j*2-1;
      const hub=part(x*1.14,.6,z);
      hub[1]+=wheelDrops[i*2+j];
      rod(part(x*.3,.29,z),hub,.074);
      rod(part(x*.73,.27,z+.42),hub,.04);
      rod(part(x*.73,.27,z-.42),hub,.04);
    }
  }
  for(const x of [-.43,-.35,.49]) {
    const bend=part(x-.09,-.07,1.58);
    rod(part(x,.28,.8),bend,.022);
    rod(bend,part(x+.04,.3,2.55),.022);
  }
}

export function buildRuins(poles = []) {
  const mesh = new Mesh(), rand = random(4101), { half: [hx, hz], base, course, log, chimney } = house;
  const ground = (x, z) => meshHeight(x, z) - house.yard; // above the yard
  // What came down lies in three heaps: against the back wall, by the chimney
  // and out through the front, where the wind behind the shock pushed it.
  const heaps = [[-2.7,-1.7,2.5,1.6,1.05,.3],[1.9,-1.5,2.1,1.5,.85,-.4],[2.4,4.1,2.5,1.25,.62,.18],[-3.7,3.6,1.7,1.1,.42,-.3],[.2,.7,2.0,1.0,.34,.9]];
  const pile = (x, z) => {
    let h = 0;
    for (const [a, b, rx, rz, high, yaw] of heaps) {
      const u = (x-a)*Math.cos(yaw) + (z-b)*Math.sin(yaw), v = -(x-a)*Math.sin(yaw) + (z-b)*Math.cos(yaw);
      const d = Math.hypot(u/rx, v/rz) + .55*(fbm2(x*.9 + 7, z*.9 - 3, 3) - .44);
      h += high*(1 - smoothstep(.05, 1.12, d));
    }
    const inside = 1 - smoothstep(-.3, .5, Math.max(Math.abs(x) - hx, Math.abs(z) - hz));
    h += inside*.30;
    return h*(.72 + .62*fbm2(x*2.1, z*2.1, 3)) + (h > .02 ? .10*(noise2(x*5.3, z*5.3) - .4)*Math.min(1, h*4) : 0);
  };
  const top = (x, z) => { const [wx,, wz] = toWorld(x, 0, z); return ground(wx, wz) + pile(x, z); };
  // Three places still hold heat. Everything else has gone cold and grey.
  const hot = [[-2.3,-1.2,1.0],[2.7,-1.1,.7],[2.0,3.7,.6]];
  const heat = p => { const [x, z] = toHouse(p[0], p[2]), y = p[1] - house.yard; return Math.min(1, hot.reduce((n, [a, b, k]) => n + k*Math.exp(-((x-a)**2 + (z-b)**2)*1.5 - (y - top(x, z))**2*4), 0)); };

  mesh.sheet(92, 78, (u, v) => {
    const x = mix(-8.2, 8.2, u), z = mix(-6.2, 7.2, v), h = pile(x, z), [wx,, wz] = toWorld(x, 0, z);
    return [wx, meshHeight(wx, wz) + h - .09*(1 - smoothstep(0, .12, h)), wz];
  }, RUBBLE, p => { const [x, z] = toHouse(p[0], p[2]); return [0, clamp(.62 + .8*(pile(x, z) - .5*(pile(x+.35, z) + pile(x-.35, z+.3))), .4, 1), heat(p)]; });

  // Foundation stones. Some have rolled away.
  const walls = [[[-hx,hz],[hx,hz]],[[hx,hz],[hx,-hz]],[[hx,-hz],[-hx,-hz]],[[-hx,-hz],[-hx,hz]]];
  for (const [i, [a, b]] of walls.entries()) {
    const length = Math.hypot(b[0]-a[0], b[1]-a[1]);
    for (let at = 0, k = 0; at < length; k++) {
      const wide = .38 + .42*rand(), f = (at + wide/2)/length, x = mix(a[0], b[0], f), z = mix(a[1], b[1], f); at += wide*.96;
      if (rand() < (i === 0 ? .06 : .13) && f > .1 && f < .9) continue;
      const high = base*(.44 + .83*rand()), yaw = Math.atan2(b[1]-a[1], b[0]-a[0]) + (rand()-.5)*.16;
      for (let y = -.35, q = 0; q < 2; q++) {
        const tall = (high + .35)/2;
        mesh.box(toWorld(x + (rand()-.5)*.07, y + tall*(q+.5), z + (rand()-.5)*.07), [turn(Math.cos(yaw), .03*(rand()-.5), Math.sin(yaw)), [0,1,0], turn(-Math.sin(yaw), .03*(rand()-.5), Math.cos(yaw))],
          [wide*.5, tall*.5, .17 + .09*rand()], STONE, { seed: 2 + rand(), ao: q ? 1 : .6, extra: .25 + .48*rand(), rough: .58, rand });
      }
    }
  }

  // Shallow laid stone facing, packed with loose shards at the foot.
  const lay = random(374395);
  for(const [a,b] of walls.slice(0,2)){
    const len=Math.hypot(b[0]-a[0],b[1]-a[1]);
    const dx=(b[0]-a[0])/len, dz=(b[1]-a[1])/len;
    const stone=(l,out,y,w,h,d)=>{
      const x=a[0]+l*dx-out*dz,z=a[1]+l*dz+out*dx;
      const yaw=Math.atan2(dz,dx)+.45*(lay()-.5);
      mesh.fieldstone(toWorld(x,y??top(x,z)+.12*h,z),turn(Math.cos(yaw),0,Math.sin(yaw)),[w,h,d],2+lay());
    };
    for(let layer=0;layer<2;layer++){
      for(let l=0;l<len-.10;){
        const w=Math.min(len-l,.32+.43*lay()), at=l+.49*w;
        l+=w*.96;
        if(lay()<(layer?.23:.08))continue;
        stone(at,.18+.10*lay(),.045+.31*layer+.075*lay(),w*.53,.16+.066*lay(),.17+.08*lay());
        if(!layer && lay()<.63)for(let k=0;k<6;k++){
          const r=.041+.114*lay()**2;
          stone(at+(lay()-.5)*.81,.38+.76*lay()**2,null,r,r*.79,r*.89);
        }
      }
    }
  }

  // Most of the logs have left their sockets. A few courses still bind
  // the two leeward corners, with nothing at the former window height.
  const left = [
    x => Math.max(1.86*smoothstep(3.,4.5,x),x < -3.4 ? .88 : 0),
    z => Math.max(1.92*smoothstep(1.4,3.2,z),z < -2.6 ? .7 : 0),
    x => x > 3.4 ? .91 : 0,
    z => z > 1.8 ? .94 : 0,
  ];
  walls.forEach(([a, b], i) => {
    const along = i % 2 ? 1 : 0, from = -(along ? hz : hx) - .34, to = -from;
    for (let k = 0; k < 8; k++) {
      let start = null;
      for (let n = 0, last = Math.ceil((to - from)/.1); n <= last; n++) {
        const t = Math.min(to, from + n*.1);
        const stands = n < last && left[i](clamp(t, from + .3, to - .3)) > k + .25 + .9*(noise2(t*1.3 + 11*i, k*3.1) - .5);
        if (stands && start === null) start = t;
        if (stands || start === null) continue;
        const broken0 = start > from + .05, broken1 = t < to - .05;
        if (t - start > .5) {
          const y = base + (k + .5 + (along ? .5 : 0))*course, p = q => along ? toWorld(a[0], y, q) : toWorld(q, y, a[1]);
          mesh.beam(p(start), p(t), log*(.93 + .1*rand()), log*(.86 + .1*rand()), CHAR, { seed: rand()*9, jag0: broken0 ? .34 : .02, jag1: broken1 ? .34 : .02, ao: .75 + .25*Math.min(1, k/3), rough: .1, step: .22, heat });
        }
        start = null;
      }
    }
  });
  // The chimney outlived the house. It lost its crown on the side of the blast.
  const { x: cx, z: cz, hearth, shaft, broken } = chimney;
  const soot = (y, r) => clamp(.67 - .13*y + .56*(r() - .5), .074, 1);
  masonry(mesh, rand, { x: cx, z: cz, half: hearth, from: -.1, to: 1.85, soot, keep: (angle, y, q) => !(q[1] > hearth*.8 && Math.abs(q[0]) < .4 && y < 1.15 && y > .15) });
  masonry(mesh, rand, { x: cx, z: cz, half: hearth*.8, from: 1.85, to: 2.15, soot });
  masonry(mesh, rand, { x: cx, z: cz, half: shaft, from: 2.15, to: broken + .7, soot, keep: (angle, y, q, r) => y < broken - .75 + .95*Math.sin(angle*1 + .9) + .42*noise2(angle*2.2 + 9, 3) + .61*(r() - .5) });
  const dark = [turn(1,0,0), [0,1,0], turn(0,0,1)];
  mesh.box(toWorld(cx, .85, cz), dark, [hearth*.62, .95, hearth*.62], STONE, { seed: 2.3, ao: .2, extra: 1 });
  mesh.box(toWorld(cx, 2.7, cz), dark, [shaft*.72, .9, shaft*.72], STONE, { seed: 2.3, ao: .2, extra: 1 });

  // Roof and wall timber. Both ends rest on something, and so does the middle.
  const rest = (a, b, r, lift = 0) => {
    const at = f => top(mix(a[0], b[0], f), mix(a[1], b[1], f)) + r*.55, y0 = Math.max(at(0), a[2] ?? -9), y1 = Math.max(at(1), b[2] ?? -9);
    let up = 0; for (let f = .05; f < 1; f += .05) up = Math.max(up, at(f) - .22 - mix(y0, y1, f));
    return [toWorld(a[0], y0 + up + lift, a[1]), toWorld(b[0], y1 + up + lift, b[1])];
  };
  const large = [
    [[-.7,-.2,1.15],[1.9,3.2],.14], [[3.5,2.9,.94],[1.3,1.6],.12],
    [[-4.7,1.2],[-5.8,4.6],.12], [[-.8,4.2],[-2.2,5.3],.09],
  ];
  for (const [a, b, r] of large) { const [p, q] = rest(a, b, r); mesh.beam(p, q, r*1.05, r*.82, CHAR, { seed: rand()*9, jag0: .22, jag1: .42, rough: .13, step: .24, heat }); }
  for (let k = 0; k < 32; k++) {
    const [hxp, hzp, rx, rz] = heaps[k % 5], a = 2*Math.PI*rand(), d = .95*Math.sqrt(rand()), x = hxp + rx*d*Math.cos(a), z = hzp + rz*d*Math.sin(a);
    const yaw = Math.PI*rand(), long = .22 + 1.12*rand()**1.5, r = .03 + .055*rand(), dx = Math.cos(yaw)*long, dz = Math.sin(yaw)*long;
    const [p, q] = rest([x-dx, z-dz], [x+dx, z+dz], r); mesh.beam(p, q, r, r*.7, CHAR, { seed: rand()*9, jag0: .16, jag1: .24, sides: 6, rough: .16, step: .3, heat });
  }

  // Bricks, stones and split wood. Thick by the walls, thin towards the road.
  const scrap = (x, z, m, size) => {
    const y = top(x, z), yaw = 6.283*rand(), tilt = (rand()-.5)*.9, roll = (rand()-.5)*.7;
    const a = unit(turn(Math.cos(yaw), tilt, Math.sin(yaw))), b = unit(cross(turn(-Math.sin(yaw), roll, Math.cos(yaw)), a)), up = b[1] < 0 ? b.map(n => -n) : b;
    const p = toWorld(x, y + size[1]*(.45 - .9*rand()), z); // some lie half in the ash
    mesh.box(p, [a, up, cross(a, up)], size, m, { seed: rand() + (m === STONE && rand() < .25 ? 2 : 0), ao: .85, extra: m === STONE ? .35 + .6*rand() : heat(p), rough: m === STONE ? .20 + .4*rand() : .3, rand, scale: 1 });
  };
  // Torn wood ends in points and lies as it fell, across a stone or in the ash.
  const splinter = (x, z, long, r) => {
    const yaw = Math.PI*rand(), dx = Math.cos(yaw)*long, dz = Math.sin(yaw)*long, tilt = .16*long*(rand()-.35);
    const at = e => toWorld(x + e*dx, top(x + e*dx, z + e*dz) + r*.3 + (e > 0 ? tilt : 0), z + e*dz);
    mesh.beam(at(-1), at(1), r, r*(.45 + .4*rand()), CHAR, { seed: rand()*9, jag0: long*.25, jag1: long*(.3 + .4*rand()), sides: 5, rough: .3, step: .16, heat });
  };
  for (let k = 0; k < 1150; k++) {
    const near = k < 760, [ax, az, rx, rz] = heaps[k % 5], angle = 6.283*rand(), d = near ? 1.15*Math.sqrt(rand()) : 0;
    const x = near ? ax + rx*d*Math.cos(angle) : (rand()-.5)*15 + 1.5, z = near ? az + rz*d*Math.sin(angle) : 3 + 9*rand()**1.7*(rand() < .8 ? 1 : -1);
    if (!near && rand() > .85 - .5*smoothstep(3, 11, Math.hypot(x, z - 2))) continue;
    // Away from the walls things lie in clumps, with bare ash between them.
    if (!near && fbm2(x*.52 + 20, z*.52 + 5, 3) < .36 + .16*rand()) continue;
    const kind = rand(), size = .35 + .9*rand()**2.2;
    if (kind < (near ? .36 : .15)) scrap(x, z, STONE, [.15*size, .075*(.5 + .5*rand()), .10*size]);
    else if (kind < .52) scrap(x, z, CHAR, [.05 + .16*rand()**2, .010 + .025*rand(), .02 + .05*rand()]);
    else splinter(x, z, .07 + .42*rand()**2.4, .010 + .022*rand());
  }
  // Graded fragments settle through the larger rubble. The seed is
  // separate so changing the gravel cannot move the fence or the logs.
  const chip=random(50117);
  for(let i=0;i<240;i++) {
    const a=chip()*6.283, r=.58+3.4*chip()**1.5;
    const x=cx+Math.sin(a)*r+.29*r, z=cz+Math.cos(a)*r+.37*r;
    const s=.008+.041*chip()**2, yaw=6.28*chip(), side=turn(Math.cos(yaw),0,Math.sin(yaw));
    const up=unit([.43*(chip()-.5),1,.43*(chip()-.5)]);
    mesh.box(toWorld(x,top(x,z)+s*.14,z),[side,up,cross(side,up)],[s*1.34,.66*s,s],STONE,
      {seed:chip()+(chip()<.52 ? 0 : 2),ao:.66+.25*chip(),rough:.54,rand:chip,extra:.27+.65*chip()});
  }
  // The crown of the chimney lies where it fell.
  for (let k = 0; k < 90; k++) { const d = rand(); scrap(cx + .9 + 2.2*d + (rand()-.5)*.9, cz + 1.0 + 1.5*d + (rand()-.5)*.9, STONE, [.135, .065, .07]); }

  // Fence, poles and trees end in stumps. The fall points away from the blast.
  const stump = (x, z, r, high, seed, loose = .10) => {
    const y = meshHeight(x, z), lean = loose*(rand()-.5);
    mesh.beam([x, y - .25, z], [x + lean*high, y + high, z + high*(.03 + .7*loose*rand())], r*1.12, r*(high > 2 ? .72 : .92), CHAR, { seed, jag1: r*(1.4 + 2.2*rand()), sides: 10, rough: .12, step: Math.max(.25, high/9) });
  };
  for (const [k, [x, z]] of fence.entries()) {
    // Some posts are gone without a trace, some were pulled out of line.
    const high = [.62,.12,.85,0,.42,1.05,0,.16,.7,0,.34,.9,.2][k], [wx,, wz] = toWorld(x + .5*(rand()-.5), 0, z + 1.5*(rand()-.5));
    if (high) stump(wx, wz, .055 + .03*rand(), high, 3 + k*.37, .9);
    if (k % 3 === 1) continue;
    const a = (rand()-.5)*1.1 + .3, long = 1.2 + 1.4*rand(), [p, q] = [0, 1].map(e => { const px = wx + .5 + e*long*Math.sin(a), pz = wz + .3 + e*long*Math.cos(a); return [px, meshHeight(px, pz) + .035, pz]; });
    mesh.beam(p, q, .05, .035, CHAR, { seed: rand()*9, jag0: .1, jag1: .3, sides: 6, rough: .15, step: .3 });
  }
  for (const { x, z } of poles) stump(x, z, .15, .5 + 1.3*rand(), rand()*9);
  const eye = [-.2, -28.3];
  for (const [k, tree] of buildHeroTrees().entries()) {
    const r = tree.height*.0125, tall = [2.6,.8,1.1,4.4,.6,3.4,1.5,5.2,.9,2.1,.5,3.0,1.2,.7][k % 14];
    if (Math.hypot(tree.x - eye[0], tree.z - eye[1]) < 3) continue;
    stump(tree.x, tree.z, r, tall, rand()*9);
    if (k % 5 === 4) continue;
    // The trunk beside its stump, half burnt away.
    const way = Math.atan2(tree.x - 18, tree.z + 780) + (rand()-.5)*.9, long = tree.height*(.22 + .3*rand()), from = .9 + 1.4*rand();
    const at = d => [tree.x + d*Math.sin(way), tree.z + d*Math.cos(way)], [ax, az] = at(from), [bx, bz] = at(from + long);
    if (Math.abs(bx - roadCenterX(bz)) < 4.4 || Math.abs(ax - roadCenterX(az)) < 4.4 || Math.hypot(bx - eye[0], bz - eye[1]) < 4) continue;
    let y0 = meshHeight(ax, az), y1 = meshHeight(bx, bz), up = 0;
    for (let f = .1; f < 1; f += .1) { const [x, z] = at(from + long*f); up = Math.max(up, meshHeight(x, z) - mix(y0, y1, f) - r*.6); }
    mesh.beam([ax, y0 + r*.6 + up, az], [bx, y1 + r*.4 + up, bz], r, r*.45, CHAR, { seed: rand()*9, jag0: r*2, jag1: .5, sides: 9, rough: .12, step: .5 });
    for (let j = 0; j < 7; j++) { // stubs of the branches
      const f = .1 + .8*rand(), [x, z] = at(from + long*f), a = way + (rand() < .5 ? 1 : -1)*(.7 + .7*rand()), y = mix(y0, y1, f) + up + r*.6, l = .25 + .6*rand();
      mesh.beam([x, y, z], [x + l*Math.sin(a), y + l*(.2 + .8*rand()), z + l*Math.cos(a)], .035, .012, CHAR, { seed: rand()*9, sides: 5, rough: .1, step: .3 });
    }
  }
  // Debris fans interrupt the tracks. Keep a damp, darker path down the middle.
  for (const [x0, z0] of [[-3.1,-34.5],[3.4,-39],[-2.2,-48],[1.3,-32.8]]) {
    for (let i=0; i<104; i++) {
      const x=x0+(rand()-.5)*5, z=z0+(rand()-.5)*7, a=rand()*Math.PI;
      const r=.009+.065*rand()**3, len=r*(1.4+rand()**4*12);
      const end=sign=>{
        const u=x+sign*Math.cos(a)*len, v=z+sign*Math.sin(a)*len;
        return [u,meshHeight(u,v)+r*.45,v];
      };
      mesh.beam(end(-1),end(1),r,r*(.3+.6*rand()),CHAR,
        {seed:rand()*9, sides:5, rough:.32, jag1:len*.46, step:.3, heat});
    }
  }
  undercarriage(mesh);
  // Collapsed span with its broken cross-arm, insulators and catenaries.
  const post = (x,z,h) => [x,meshHeight(x,z)+h,z];
  const basePole=post(6.8,-47.7,-.19), head=post(1.6,-40.2,1.62);
  const wood = (p,q,r,taper=.69) => mesh.beam(p,q,r,r*taper,CHAR,
    { seed:rand()*8, jag0:.09, jag1:2.1*r, sides:10, rough:.076, heat });
  wood(basePole,head,.22);
  const arm = k => add(head,[.79,.27,.54],k);
  wood(arm(-2.2),arm(1.67),.081,.94);
  wood(arm(-1.73),post(-1.16,-40.8,0.),.048);
  for (const k of [-1.76,-.35,1.39]) {
    const a=arm(k), pin=add(a,[-.04,.22,-.06]);
    mesh.beam(a,pin,.054,.047,STONE,{sides:10,seed:rand(),ao:.55});
    const end=post(-6.2+k,-32.2+rand(),.015);
    let last=pin;
    for (let j=1;j<=20;j++) {
      const t=j/20, p=add(pin,sub(end,pin),t);
      p[1]=Math.max(meshHeight(p[0],p[2])+.012,p[1]-3.4*t*(1.-t));
      p[2]+=Math.sin(Math.PI*t)*k*.54;
      mesh.beam(last,p,.013,.013,CHAR,{sides:5,rough:0,seed:rand()});
      last=p;
    }
  }
  // Splinter tangles gather against the fallen span and ruined log courses.
  for(const [x,z,radius] of [[-5,-36,2.1],[-3.4,-45,3.8],[5,-49,3.2],[-8,-31.2,1.7],[.1,-40,1.5],[-10,-35,2.4]]) {
    for(let i=0;i<42;i++) {
      const a=rand()*6.28, r=Math.sqrt(rand())*radius;
      const ax=x+Math.sin(a)*r, az=z+Math.cos(a)*r;
      const h=(1-r/radius)*.64, size=.025+rand()**2*.126;
      wood(post(ax,az,-.05),post(ax+rand()*1.23-.63,az+rand()**2*1.8,h*rand()+size*.7),size,.39+rand()*.5);
    }
  }
  // No unsupported rafters after the high corner is torn away.
  for(const [a,b] of [[[4.41,3.1,.94],[5.4,5.6]], [[4.8,4.2],[3.3,6.1]]]) {
    const [p,q]=rest(a,b,.12);
    wood(p,q,.12,.58);
  }
  for(let i=0;i<40;i++) {
    const x=3.05+1.33*(rand()-.5),z=-34.2+1.12*(rand()-.5);
    wood(post(x,z,-.064),post(x+rand()-.5,z+.18+rand()*.55,.06+rand()**3*.47),.017+.044*rand());
  }
  const smoke = [[cx + .3, 4.1, cz, .55], [-2.3, .9, -1.2, 1], [2.7, .8, -1.1, .7], [2.0, .5, 3.7, .6]].map(([x, y, z, k]) => [...toWorld(x, y, z), k]);
  for (const { position, strength } of roadsideCoals) smoke.push([...position, strength]);
  return { mesh, smoke: Float32Array.from(smoke.flat()) };
}

export function buildHouse() {
  const mesh = new Mesh(), rand = random(907), { half: [hx, hz], base, course, courses, log, windows, pane: [pw, ph], sill, eave, ridge, roof: [rx, rz], chimney } = house;
  const X = turn(1,0,0), Y = [0,1,0], Z = turn(0,0,1), axes = [X, Y, Z], ground = (x, z) => { const [a,, b] = toWorld(x, 0, z); return meshHeight(a, b) - house.yard; };
  // What the blow leaves: a few courses of logs and most of the chimney.
  const loose = random(5511);
  mesh.fate = ([wx, wy, wz], m) => {
    const [x, z] = toHouse(wx, wz), y = wy - house.yard, stack = m === STONE && Math.hypot(x - chimney.x, z - chimney.z) < 1.3;
    const left = stack ? chimney.broken - .4 + .8*noise2(wx*1.7, wz*1.7) : m === STONE ? 9 : 1.0 + 1.5*noise2(x*.45 + 4, z*.6 + 2);
    return y < left ? -1 : loose()*.999;
  };
  const board = (x, y, z, half, m = LOG, o = {}) => mesh.box(toWorld(x, y, z), o.axes || axes, half, m, { seed: 1 + rand(), rough: .015, rand, ...o });

  // Field stones under the walls.
  for (const [a, b] of [[[-hx,hz],[hx,hz]],[[hx,hz],[hx,-hz]],[[hx,-hz],[-hx,-hz]],[[-hx,-hz],[-hx,hz]]]) {
    const length = Math.hypot(b[0]-a[0], b[1]-a[1]), yaw = Math.atan2(b[1]-a[1], b[0]-a[0]);
    for (let y = -.4, row = 0; row < 3; row++) {
      const tall = [.45,.31,.27][row];
      for (let at = -.2*rand(); at < length;) {
        const wide = .34 + .42*rand(), f = (at + wide/2)/length; at += wide;
        mesh.box(toWorld(mix(a[0], b[0], f), y + tall/2, mix(a[1], b[1], f)), [turn(Math.cos(yaw), 0, Math.sin(yaw)), Y, turn(-Math.sin(yaw), 0, Math.cos(yaw))],
          [wide*.485, tall*.48, .2 + .035*rand()], STONE, { seed: 2 + rand(), ao: .7 + .1*row, extra: 0, rough: .09, rand });
      }
      y += tall;
    }
  }
  // Round logs. They cross at the corners and stop at the windows and the door.
  const open = (x, y) => windows.find(w => Math.abs(x - w) < pw + .08 && y > sill - .08 && y < sill + 2*ph + .08) !== undefined;
  const door = { z: -.55, half: .47, top: 2.5 };
  for (let k = 0; k < courses; k++) for (let wall = 0; wall < 4; wall++) {
    const along = wall % 2, y = base + (k + .5 + (along ? .5 : 0))*course, side = wall < 2 ? 1 : -1, end = (along ? hz : hx) + .30;
    const free = t => wall === 0 ? !open(t, y) : wall === 1 ? !(Math.abs(t - door.z) < door.half + .06 && y < door.top) : true;
    for (let n = 0, start = null, last = Math.ceil(2*end/.02); n <= last; n++) {
      const t = Math.min(end, -end + n*.02);
      if (free(t) && n < last) { start ??= t; continue; }
      if (start !== null && t - start > .1) {
        const e = v => v + (Math.abs(Math.abs(v) - end) < .03 ? Math.sign(v)*.09*(rand()-.5) : 0), p = q => along ? toWorld(side*hx, y, q) : toWorld(q, y, side*hz);
        mesh.beam(p(e(start)), p(e(t)), log*(.97 + .05*rand()), log*(.93 + .06*rand()), LOG, { seed: rand()*9, rough: .035, sides: 12, step: .5, ao: 1, extra: k > 8 ? 0 : k < 2 ? .6 : .32 });
      }
      start = null;
    }
  }
  // Moss and clay between the logs, a little behind their faces.
  const fill = (x, z, w, d, up = 0) => { for (let k = 0; k < courses; k++) board(x, base + (k+.5)*course + up, z, [w, course/2, d], CHAR, { ao: .4 }); };
  for (const z of [-hz, hz]) {
    if (z < 0) { fill(0, z, hx, .06); continue; }
    let from = -hx; for (const w of [...windows, null]) { const to = w === null ? hx : w - pw - .05; fill((from+to)/2, z, (to-from)/2, .06); from = w + pw + .05; }
    for (const w of windows) { board(w, (base + sill - .05)/2, z, [pw + .05, (sill - .05 - base)/2, .06], CHAR, { ao: .4 }); const y = sill + 2*ph + .05, high = base + courses*course; board(w, (y + high)/2, z, [pw + .05, (high - y)/2, .06], CHAR, { ao: .4 }); }
  }
  for (const x of [-hx, hx]) fill(x, 0, .06, hz, .1);

  const slope = (ridge - eave)/rz, roofY = z => ridge - slope*Math.abs(z), down = side => unit(turn(0, -slope, side));
  // Gables of upright boards, then rafters, battens and the boards at the edge.
  for (const x of [-hx, hx]) for (let z = -hz; z < hz; z += .2) {
    const y0 = base + courses*course, y1 = roofY(z + .1) - .12; if (y1 > y0) board(x, (y0+y1)/2, z + .1, [.045 + .008*rand(), (y1-y0)/2, .094], LOG, { extra: 0, scale: .6, seed: 11 + rand() });
  }
  for (const side of [-1, 1]) {
    const d = down(side), n = unit(cross(d, X)).map(v => side < 0 ? v : v), up = n[1] < 0 ? n.map(v => -v) : n, long = Math.hypot(rz, rz*slope)/2;
    for (let k = 0; k < 34; k++) board(-rx + (k+.5)*rx/17, roofY(rz/2), side*rz/2, [rx/34, .035, long], LOG, { axes: [X, up, d], extra: 0, seed: 12.4 + .1*(k%5) });
    for (let x = -rx + .35; x < rx; x += .77) board(x, roofY(rz*.86) - .10, side*rz*.86, [.055, .07, .62], LOG, { axes: [X, up, d], extra: 0, seed: 12 + rand() });
    board(0, roofY(rz) - .03, side*(rz + .02), [rx, .085, .022], LOG, { extra: .2, seed: 12.7 });
    for (const x of [-rx, rx]) board(x, roofY(rz/2) - .05, side*rz/2, [.025, .11, long + .02], LOG, { axes: [X, up, d], extra: .1, seed: 11.8 });
  }
  // One blanket of snow over both slopes: thinner on the ridge and round the
  // chimney, thick and rounded where it hangs over the eaves.
  const { x: cx, z: cz, shaft } = chimney, side = q => q < 0 ? 0 : 1;
  const roofSnow = (u, v) => {
    // More rows near the edges, where the blanket curls over.
    const ease = t => t*(1.5 - .5*t*t), x = ease(2*u - 1)*(rx + .10), q = ease(2*v - 1), z = q*(rz + .17), edge = Math.min(rx + .10 - Math.abs(x), (rz + .17 - Math.abs(z))*1.15);
    const warm = Math.exp(-Math.max(0, Math.hypot(x - cx, (z - cz)*.8) - shaft)*2.4), round = Math.sqrt(clamp(1 - (1 - Math.min(1, edge/.30))**2, 0, 1));
    let thick = .30 + .10*(fbm2(x*.55 + 3, z*.7 + 9, 3) - .45) + .13*smoothstep(.55, .95, Math.abs(q)) - .06*Math.exp(-q*q*40) + .035*(noise2(x*2.3, z*3.1) - .5);
    thick *= round*(1 - .82*warm); // thin round the warm chimney
    // The lower lip sags between the rafters and has broken off in places.
    const melt = smoothstep(.47,.59,noise2(x*3.1 + 1,side(q)*6+z*.87));
    const lip = .079 + .118*noise2(x*1.15 + 8, side(q)*3) + .04*noise2(x*6.2, 2) - .033*melt;
    return toWorld(x + .05*(noise2(z*2.2, x*2) - .5), Math.min(roofY(z), ridge - .035) + .02 + thick - (1 - round)*lip, z + Math.sign(q)*(.023*noise2(x*1.7 + 4, 5)+.021*melt)*smoothstep(.84,1.,Math.abs(q)));
  };
  mesh.sheet(244, 136, roofSnow, SNOW, (p, n) => [0, 1, 0]);
  // Ice under the eave, where the chimney side melts first.
  for (let k = 0; k < 46; k++) {
    const x = -rx + .2 + (2*rx - .4)*rand(), long = (.05 + .30*rand()**3)*(1 + .9*Math.exp(-((x - cx)**2)*.5)), [a, b] = [toWorld(x, roofY(rz) - .07, rz + .06), toWorld(x, roofY(rz) - .07 - long, rz + .06)];
    mesh.beam(a, b, .012 + .02*long, .002, SNOW, { seed: 1, extra: 1, sides: 6, rough: .12, step: .08 });
  }
  masonry(mesh, rand, { x: cx, z: cz, half: chimney.hearth, from: -.1, to: 2.0, soot: () => .5 });
  masonry(mesh, rand, { x: cx, z: cz, half: shaft, from: 2.0, to: chimney.top - .15, soot: (y, r) => clamp(1.4*smoothstep(chimney.top - .75, chimney.top, y) + .25*r(), 0, 1) });
  masonry(mesh, rand, { x: cx, z: cz, half: shaft + .07, from: chimney.top - .15, to: chimney.top, soot: () => .9 });
  board(cx, (ridge + chimney.top)/2 - .55, cz, [shaft*.75, (chimney.top - ridge)/2 + .3, shaft*.75], STONE, { ao: .2, extra: 1 });
  for (const [x, z, w, d] of [[-.42,0,.13,.5],[.42,0,.13,.5],[0,-.42,.4,.13],[0,.42,.4,.13]]) cap(cx + x, chimney.top, cz + z, w, d, .10);

  function cap(x, y, z, w, d, high) { // a small cushion of snow
    mesh.sheet(12, 8, (u, v) => { const a = 2*u-1, b = 2*v-1, k = Math.sqrt(Math.max(0, 1 - Math.max(Math.abs(a), Math.abs(b))**4)); return toWorld(x + a*w, y - .015 + high*k*(.8 + .5*noise2((x+a*w)*4.1, (z+b*d)*4.1 + 5)), z + b*d); }, SNOW, () => [0, 1, 0]);
  }

  // Three windows set back into the wall. The old paint has worn thin.
  windows.forEach((w, i) => {
    const y = sill + ph, z = hz + .10, deep = [.03, .19];
    for (const e of [-1, 1]) board(w + e*(pw + .035), y, hz + .01, [.035, ph + .05, .16], PAINT, { ao: .8 });
    for (const e of [-1, 1]) board(w + e*(pw + .11), y + .02, hz + .175, [.075, ph + .13, .022], PAINT);
    board(w, y + ph + .04, hz + .01, [pw + .07, .035, .16], PAINT, { ao: .6 });
    board(w, y + ph + .13, hz + .185, [pw + .24, .075, .034], PAINT);
    board(w, sill - .055, hz + .12, [pw + .2, .034, .17], PAINT, { axes: [X, unit(turn(0, 1, .12)), unit(turn(0, -.12, 1))] });
    cap(w, sill - .025, hz + .16, pw + .17, .105, .075 + .02*i);
    cap(w, y + ph + .205, hz + .18, pw + .23, .045, .05);
    board(w, y, z - deep[0], [.022, ph, .022], PAINT); board(w, y + .06, z - deep[0], [pw, .019, .021], PAINT);
    for (const e of [-1, 1]) { board(w + e*(pw - .025), y, z - deep[0], [.028, ph, .025], PAINT); board(w, y + e*(ph - .025), z - deep[0], [pw, .028, .025], PAINT); }
    mesh.piece = [...toWorld(w, y, z - .045), loose()*.999];
    const at = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a, b]) => mesh.point(toWorld(w + a*pw, y + b*ph, z - .045), Z, (a+1)/2, (b+1)/2, GLASS, i, 1, 0));
    mesh.i.push(at[0], at[1], at[2], at[0], at[2], at[3]);
  });

  // The way in: a plank door under a small roof on two posts.
  for (let k = 0; k < 6; k++) board(hx + .09, 1.55, door.z - door.half + .08 + k*.157, [.03, .93, .075], LOG, { extra: 0, seed: 11.3 + .1*rand() });
  for (const e of [-1, 1]) board(hx + .06, 1.58, door.z + e*(door.half + .05), [.13, 1.0, .055], PAINT);
  board(hx + .06, 2.58, door.z, [.13, .055, door.half + .1], PAINT); board(hx + .58, .36, door.z + .1, [.56, .10, .98], LOG, { extra: .8 }); board(hx + 1.28, .12, door.z + .1, [.2, .09, .75], LOG, { extra: .9 });
  for (const e of [-1, 1]) { const z = door.z + .1 + e*.92; mesh.beam(toWorld(hx + 1.02, -.2, z), toWorld(hx + 1.02, 2.7, z), .075, .068, LOG, { seed: 6 + e, sides: 9, extra: .3 }); board(hx + .56, 2.74, z, [.62, .06, .05], LOG, { extra: .2 }); }
  const porch = x => 3.02 - .30*(x - hx);
  board(hx + .6, porch(hx + .6) - .06, door.z + .1, [.72, .03, 1.2], LOG, { axes: [unit(turn(1, -.3, 0)), unit(turn(.3, 1, 0)), Z], extra: 0 });
  mesh.sheet(24, 36, (u, v) => { const x = hx + .02 + 1.40*u, b = 2*v - 1, k = Math.sqrt(Math.max(0, 1 - Math.max(Math.abs(b)**7, u**9))); return toWorld(x, porch(x) - .03 + k*(.20 + .06*noise2(x*2, b*3)), door.z + .1 + b*1.27); }, SNOW);
  // Split firewood within reach of the door.
  for (let k = 0; k < 58; k++) { const row = Math.floor(k/12), z = .95 + (k % 12)*.165 + (row & 1)*.08; if (z > 2.9) continue; mesh.beam(toWorld(hx + .22, .45 + row*.145, z), toWorld(hx + .62 + .06*rand(), .45 + row*.145, z), .072 + .012*rand(), .07 + .012*rand(), LOG, { seed: rand()*9, sides: 7, rough: .12, extra: row > 3 ? .9 : 0 }); }

  // The shed against the far wall.
  for (let k = 0; k < 8; k++) for (const z of [-1.8, 2.6]) mesh.beam(toWorld(-7.4, .5 + k*.24, z), toWorld(-4.7, .5 + k*.24, z), .125, .12, LOG, { seed: rand()*9, sides: 9, rough: .05, extra: .5 });
  for (let k = 0; k < 8; k++) mesh.beam(toWorld(-7.2, .55 + k*.24, -2), toWorld(-7.2, .55 + k*.24, 2.8), .125, .12, LOG, { seed: rand()*9, sides: 9, rough: .05, extra: .5 });
  board(-5.95, 1.3, .4, [1.2, 1.1, 2.1], CHAR, { ao: .4 });
  const lean = x => 2.55 + .28*(x + 4.6);
  board(-6.1, lean(-6.1) - .02, .4, [1.62, .035, 2.6], LOG, { axes: [unit(turn(1, .28, 0)), unit(turn(-.28, 1, 0)), Z], extra: 0 });
  mesh.sheet(30, 48, (u, v) => { const x = -7.78 + 3.2*u, b = 2*v - 1, k = Math.sqrt(Math.max(0, 1 - Math.max(Math.abs(b)**9, (1-u)**14))); return toWorld(x, lean(x) + .01 + k*(.27 + .09*noise2(x*1.3, b*4)) - (1-k)*.08, .4 + b*2.72); }, SNOW);

  // Small sled tipped against the wall, runners buried in the drift.
  const sled = [X,unit(turn(0,1,-.28)),unit(turn(0,.28,1))];
  const slat = (dx,h,t,half,m) => {
    const centre=add(add(toWorld(1.32+dx,ground(1.32,3.61)+.14,3.97),sled[1],h),sled[2],t);
    mesh.box(centre,sled,half,m,{seed:11.2+dx,rough:.01,rand});
  };
  for (const x of [-.135,-.045,.045,.135]) slat(x,.57,.047,[.039,.435,.017],LOG);
  for (const y of [.26,.82]) slat(0,y,-.021,[.221,.049,.048],LOG);
  for (const x of [-.19,.19]) {
    slat(x,.54,-.093,[.022,.51,.053],PAINT);
    slat(x,1.101,-.035,[.022,.064,.11],PAINT);
  }
  slat(0,1.15,.016,[.263,.026,.033],LOG);
  // Drifts lean on the walls, so nothing stands on the snow like a box.
  mesh.sheet(110, 84, (u, v) => {
    const x = mix(-10, 7.4, u), z = mix(-5.6, 6.2, v), out = Math.max(Math.abs(x) - hx - .1, Math.abs(z) - hz - .1), shed = Math.max(Math.abs(x + 6.1) - 1.3, Math.abs(z - .4) - 2.4);
    const d = Math.max(0, Math.min(out, shed)), path = Math.exp(-(((z - door.z - .1)/.8)**2))*smoothstep(4.2, 4.8, x);
    const h = (.40 + .42*(fbm2(x*.5 + 1, z*.5, 3) - .4) + .16*Math.exp(-(((x - 4.4)/1.3)**2) - ((z - 3.6)/1.2)**2))*Math.exp(-d*1.25)*(1 - .75*path), rim = smoothstep(0, .12, Math.min(u, 1-u, v, 1-v));
    return toWorld(x, ground(x, z) - .05 + (h*rim)*(.85 + .3*noise2(x*3.1, z*3.1)), z);
  }, SNOW);
  return { mesh };
}
