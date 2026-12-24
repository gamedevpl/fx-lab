import { addWhorls, timber } from "./woodland.js";
// Add smaller pieces to the authored meshes once, before VAO upload.
// Keep their parent IDs so they inherit the original Bullet contacts.
const stride = 12;

function mesh() {
  const vertices = [], indices = [];
  function face(rows) {
    const n = vertices.length / stride;
    for (const row of rows) vertices.push(...row);
    indices.push(n,n+1,n+2);
    if (rows.length === 4) indices.push(n,n+2,n+3);
  }
  function finish() {
    return [new Float32Array(vertices),new Uint32Array(indices)];
  }
  return {face,finish};
}

function pane(face, x, y, part) {
  // Irregular radial fracture. The centre and every perimeter point
  // coincide until the pane breaks. Each triangle has its own centroid.
  const sides = [[-x,-y],[-x*0.45,-y],[x*0.22,-y],[x,-y],[x,-0.27*y],
    [x,y],[0.68*x,y],[-0.24*x,y],[-x,y],[-x,0.43*y],[-x,-0.67*y]];
  const centre = [Math.cos(part*2.7)*x*0.42,Math.sin(part*5)*y*0.4];
  for (let k=0;k<sides.length;k++) {
    const tri = [centre,sides[k],sides[(k+1)%sides.length]];
    const cx = (tri[0][0]+tri[1][0]+tri[2][0])/3;
    const cy = (tri[0][1]+tri[1][1]+tri[2][1])/3;
    for (const sign of [-1,1]) {
      const rows = tri.map(([u,v])=>[u,v,sign*0.020,0,0,sign,u,v,6,part,cx,cy]);
      face(sign<0 ? rows.reverse() : rows);
    }
  }
}

function boards(face,box,x,part,loose) {
  // The paneled roof was a single box per rafter. Cut narrow strips,
  // nick the exposed ends and give each strip a different spring phase.
  const count = Math.ceil(2*x/0.245);
  for (let i=0;i<count;i++) {
    const id = (i+0.5)/count;
    // Long boards fracture across a shared, chipped seam. Some strips
    // retain a nailed section while the free end separates and spins.
    const a = part*13.4 + id*40.3;
    const half = Math.abs(box[2]);
    const split = Math.sin(a*3.1)>-.33;
    const cut = split ? half*.48*Math.sin(a) : half;
    for (const [lo,hi] of split ? [[-half,cut],[cut,half]] : [[-half,half]]) {
      const centre = [x*(2*id-1),0,(lo+hi)/2];
      const index = (lo===cut || (i+part)%3!==0)
        ? loose.push({part,local:centre,length:hi-lo})-1 : -1;
      // Thin splinters project from one torn end. They share the strip's
      // rest coordinates and pose so they cast shadows throughout the fall.
      if(split && hi===cut) {
        const tag = index<0 ? 1+id : 2+index+id;
        for(let j=0;j<4;j++) {
          const seed = a*13.7+j*8.7;
          const startX = centre[0]+(j-1.5)*x/(count*2);
          const len = .08+.19*(.5+.5*Math.cos(seed));
          const y = Math.abs(box[1])*.66*Math.sin(seed);
          const point=(dx,dy,z,n)=>[startX+dx,y+dy,cut+z,0,n,0,dx+id,z,4,part,tag,0];
          for (const n of [-1,1]) {
            face([point(-.018*n,0,-.17,n),point(.017*Math.cos(seed),.026*Math.sin(seed),len,n),
              point(.019*n,.003,-.17,n)]);
          }
        }
      }
      for (let offset=0;offset<box.length;offset+=4*stride) {
        const rows = [];
        for (let j=offset;j<offset+4*stride;j+=stride) {
          const row = Array.from(box.subarray(j,j+stride));
          const side = Math.sign(row[0]);
          row[0] = centre[0] + side*(x/count-0.0005);
          row[1] += 0.008*Math.cos(a);
          const end = row[2]<0 ? lo : hi;
          row[2] = end + (end===cut && split ? .157 : .056)*Math.sin(a+side+row[1]*7+end);
          row[7] *= (hi-lo)/(2*half);
          row[6] += id*2.9;
          row[10] = index<0 ? 1+id : 2+index+id;
          rows.push(row);
        }
        face(rows);
      }
    }
  }
}

// Slatted cases. Side rails and lids inherit the moving parent until the
// individual fastenings fail. Use the same endpoint solver as the roof.
function caseMesh(face,x,y,z,id,parts) {
  function block(c,r,m=4,free=false) {
    const row=free ? -parts.push({part:id,local:c,length:2*Math.max(r[0],r[2]),angle:r[0]>r[2]?Math.PI/2:0,caseBoard:true}) : .67;
    for(let d=0;d<3;d++) for(const s of [-1,1]) {
      const a=(d+1)%3,b=(d+2)%3;
      const n=[0,0,0]; n[d]=s;
      face([[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>{
        const p=[...c]; p[d]+=s*r[d]; p[a]+=s*u*r[a]; p[b]+=v*r[b];
        return [...p,...n,p[a]*1.3,p[b]*1.3,m,id,row,.0];
      }));
    }
  }
  for(const s of [-1,1]) {
    const w=x-.018;
    for(let j=0;j<4;j++) {
      const b=(j-1.5)*.5;
      block([b*w,s*(y-.016),0],[.25*w-.002,.016,z-.02],4,s>0 || j===1);
      block([s*(x-.014),b*(y-.032),0],[.014,(y-.032)*.25-.002,z-.016],4,j>0);
      block([0,b*(y-.032),s*(z-.009)],[w-.009,(y-.032)*.25-.002,.01],4,j>=2);
    }
    block([s*(x-.065),-y,0],[.026,.018,z+.007],10);
    for(const dir of [-1,1]) {
      block([s*(x-.045),-.49*y,dir*(z-.036)],[.017,.45*y,.016],10);
      block([s*(x-.079),-.21*y,dir*z],[.032,.05,.01],10);
    }
  }
}

export function refineBodies(vertices,loose=[]) {
  const {face,finish} = mesh();
  const size = 24*stride;
  for (let i=0;i<vertices.length;i+=size) {
    const box = vertices.subarray(i,i+size);
    const x = Math.abs(box[0]), y = Math.abs(box[1]), z = Math.abs(box[2]);
    const part = box[9];
    if (box[8]===6) {
      pane(face,x,y,part);
    } else if (box[8]===4 && x>.3 && x<.45 && y>.19 && z<.33) {
      caseMesh(face,x,y,z,part,loose);
    } else if (box[8]===4 && x<0.16 && ((z>0.88 && y<0.09) || (y>0.5 && z<0.12))) {
      timber(face,x,y,z,part,box[11],loose);
    } else if (box[8]===4 && x>0.5 && z>1.5 && y<0.15) {
      boards(face,box,x,part,loose);
    } else {
      for (let j=0;j<size;j+=4*stride) {
        face([0,1,2,3].map(k=>box.subarray(j+k*stride,j+(k+1)*stride)));
      }
    }
  }
  return finish();
}

// Fork secondary sprays out of the midpoint of each primary spruce
// bough. Keeping the same attachment height avoids swimming at the joint.
export function refineSpruce(vertices,indices,loose=[]) {
  const {face,finish} = mesh();
  for (let i=0;i<vertices.length;i+=stride) {
    if (vertices[i+8]!==2 || vertices[i+6]!==0 ||
        Math.abs(vertices[i+7]-0.48)>0.001 || vertices[i+stride+6]!==1) continue;
    const h = vertices[i+9], upper = vertices[i+11];
    const x = (vertices[i]+vertices[i+stride])/2;
    const y = (vertices[i+1]+vertices[i+stride+1])/2;
    const z = (vertices[i+2]+vertices[i+stride+2])/2;
    const span = Math.hypot(vertices[i+stride]-vertices[i],vertices[i+stride+2]-vertices[i+2]);
    for (const side of [-1,1]) {
      // Mark a few fragile tips with a per-spray seed shared by all vertices.
      let fork = upper && Math.sin(i*17+side*2)>0.78 ? 2.5+0.5*Math.sin(i+side) : upper;
      const angle = Math.atan2(z,x)+side*(0.68+0.24*Math.sin(i));
      const len = span*(0.76+0.14*Math.sin(i+side));
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const dip = 0.48+0.30*Math.sin(1.7*i+side);
      const norm = 1/Math.sqrt(1+dip*dip);
      // Tag one spray per height band for independent ground and object contacts.
      if (fork>1.5 && !loose.some(b => Math.floor(b.h*12)===Math.floor(h*12))) {
        fork = 4+loose.push({h,local:[x+dx*len/2,y-len*dip/2,z+dz*len/2],
          length:len,angle:Math.atan2(dx,dz)})-1;
      }
      function point(t,s) {
        const w = s*len*(0.27-0.17*t);
        return [x+dx*len*t-dz*w,y-len*t*dip,z+dz*len*t+dx*w,
          dx*dip*norm,norm,dz*dip*norm,(s+1)/2,1-t,2,h,0.55+0.45*t,fork];
      }
      face([point(0,-1),point(0,1),point(1,1),point(1,-1)]);
    }
  }
  addWhorls(face,vertices,loose);
  const [v,i] = finish();
  const data = new Float32Array(vertices.length+v.length);
  const elements = new Uint32Array(indices.length+i.length);
  data.set(vertices);
  // Shorten the crossed leader. Its authored tip extends past the last
  // whorl and would read as a long spike when the stem falls across camera.
  for (let k=0;k<vertices.length;k+=stride) {
    if (data[k+8]===2 && data[k+9]===1) data[k+1]=1+(data[k+1]-1)*.43;
  }
  data.set(v,vertices.length);
  elements.set(indices);
  elements.set(i.map(index=>index+vertices.length/stride),indices.length);
  return [data,elements];
}
