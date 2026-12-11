// Effect-local listener: moving the volcano camera cannot move another lab's audio.
export function heightAt(field,x,z){
  const cell=v=>Math.max(0,Math.min(191,Math.floor((v/136+.5)*192)));
  return field[cell(z)*192+cell(x)]*(40/255)-12;
}
export function acousticPath(ear,right,source,terrain,reference){
  const dx=source[0]-ear[0],dy=source[1]-ear[1],dz=source[2]-ear[2];
  const distance=Math.max(.001,Math.hypot(dx,dy,dz));
  const pan=Math.max(-1,Math.min(1,(dx*right[0]+dy*right[1]+dz*right[2])/distance));
  const steps=Math.min(48,Math.max(2,Math.ceil(Math.hypot(dx,dz)/.65)));
  let cover=0;
  for(let i=1;i<steps;i++){
    const t=i/steps;
    cover=Math.max(cover,heightAt(terrain,ear[0]+t*dx,ear[2]+t*dz)-ear[1]-t*dy-.12);
  }
  const obstruction=1-Math.exp(-cover*1.6);
  return {pan,distance,obstruction,gain:(1-.68*obstruction)*reference/(reference+.46*Math.max(0,distance-reference)),
    cutoff:16500*Math.pow(950/16500,obstruction)};
}
