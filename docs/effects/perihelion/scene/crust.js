// Add vertices only where a close camera can resolve the ploughed road.
// A shared row of triangles stitches each refined edge to the original mesh.
export function refineCorridor(grid,v,indices,level) {
  const {xs,zs}=grid, w=xs.length;
  if(!level)return {vertices:v,indices};
  const x0=xs.findIndex(x=>x>=-5), x1=xs.findIndex(x=>x>=8.6);
  const z0=zs.findIndex(z=>z<=6), z1=zs.findIndex(z=>z<=-61);
  if(x0<0||x1<=x0||z0<0||z1<=z0)throw Error('Missing road coverage');
  const nx=level===1?2:3,nz=level===1?3:5;
  const rw=(x1-x0)*nx+1,rh=(z1-z0)*nz+1, base=v.length/12;
  const data=new Float32Array(v.length+12*(rw-2)*(rh-2));
  data.set(v);
  const ids=new Uint32Array(indices.length+6*rw*rh);
  let p=0;
  for(let j=0;j<zs.length-1;j++){
    const start=6*j*(w-1),end=start+6*(w-1);
    if(j>=z0&&j<z1){
      ids.set(indices.subarray(start,start+6*x0),p);p+=6*x0;
      ids.set(indices.subarray(start+6*x1,end),p);p+=end-start-6*x1;
    }else{ids.set(indices.subarray(start,end),p);p+=end-start;}
  }
  const id=(i,j)=>base+(j-1)*(rw-2)+i-1;
  for(let j=1;j<rh-1;j++) {
    const z=z0+Math.floor(j/nz), b=(j%nz)/nz;
    for(let i=1;i<rw-1;i++){
      const x=x0+Math.floor(i/nx),a=(i%nx)/nx;
      const t=12*(z*w+x),o=id(i,j)*12;
      for(let f=0;f<12;f++) {
        const q=t+f;
        data[o+f]=(1-b)*((1-a)*v[q]+a*v[q+12])+b*((1-a)*v[q+12*w]+a*v[q+12*w+12]);
      }
    }
  }
  const tri=(a,b,c)=>{ids[p++]=a;ids[p++]=b;ids[p++]=c};
  for(let j=1;j<rh-2;j++)for(let i=1;i<rw-2;i++){
    const a=id(i,j),b=a+1,c=a+rw-2;
    tri(a,b,c);tri(b,c+1,c);
  }
  // Walk clockwise, merging the two parameterisations in increasing order.
  function bridge(n,m,outer,inner) {
    let a=0,b=1;
    while(a<n||b<n*m-1){
      if(a<n&&(b===n*m-1||(a+1)*m<=b+1)) {
        tri(outer(a),outer(a+1),inner(b));a++;
      } else {
        tri(outer(a),inner(b+1),inner(b));b++;
      }
    }
  }
  bridge(x1-x0,nx,i=>z0*w+x0+i,i=>id(i,1));
  bridge(z1-z0,nz,i=>(z0+i)*w+x1,i=>id(rw-2,i));
  bridge(x1-x0,nx,i=>z1*w+x1-i,i=>id(rw-1-i,rh-2));
  bridge(z1-z0,nz,i=>(z1-i)*w+x0,i=>id(1,rh-1-i));
  return {vertices:data,indices:ids.subarray(0,p)};
}

// A five metre periodic tile of packed crystals, small sheared flakes,
// and compacted clumps. All four channels describe one height field.
export function snowSurface(n=512) {
  let seed=762087;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const h=new Float32Array(n*n),out=new Uint8ClampedArray(n*n*4);
  const at=(x,y)=>(x&(n-1))+n*(y&(n-1));
  for(let j=0;j<h.length;j++)h[j]=rand()*.04;
  for(const [count,span,amp] of [[64,.17,.22],[570,.049,.26],[4900,.018,.24],[27000,.007,.16]]){
    for(let k=0;k<count;k++){
      const x=n*rand(),y=n*rand(),theta=rand()*Math.PI;
      const r=Math.max(1,n*span*(.29+rand()*.71)),s=r*(.26+.73*rand());
      const a=Math.sin(theta),b=Math.cos(theta),rise=amp*(.43+.58*rand())*(rand()>.21?1:-.61);
      for(let i=Math.floor(x-r);i<=x+r;i++)for(let j=Math.floor(y-r);j<=y+r;j++) {
        const u=(i-x)*a+(j-y)*b, v=(i-x)*b-(j-y)*a;
        const f=1-(u*u/(r*r)+v*v/(s*s));
        if(f>0)h[at(i,j)]+=rise*Math.min(1,f*(1.3+.32*u/r));
      }
    }
  }
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const o=4*at(i,j),l=h[at(i-1,j)],r=h[at(i+1,j)],a=h[at(i,j-1)],b=h[at(i,j+1)];
    const y=h[o/4];
    out[o]=128+(l-r)*570;
    out[o+1]=128+(a-b)*570;
    out[o+2]=148+580*(y-.25*(a+b+l+r));
    out[o+3]=100+205*y;
  }
  return new Uint8Array(out.buffer);
}
export function uploadCrust(gl){
  const tex=gl.createTexture(),n=512;
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,n,n,0,gl.RGBA,gl.UNSIGNED_BYTE,snowSurface(n));
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  const aniso=gl.getExtension('EXT_texture_filter_anisotropic');
  if(aniso)gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  return {tex,bytes:Math.ceil(n*n*16/3)};
}
