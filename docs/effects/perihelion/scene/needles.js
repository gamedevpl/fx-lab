// A twig atlas in branch space. Each tapered needle carries its own
// highlight direction and a snow catchment on the same silhouette.
export function spruceSpray() {
  let seed=21771;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const w=768,h=1024;
  const paint=new Uint8ClampedArray(w*h*4), normal=new Uint8ClampedArray(paint.length);
  for(let i=0;i<paint.length;i+=4) {
    paint.set([47,76,62,0],i);
    normal.set([128,128,255,0],i);
  }
  function stroke(x,y,dx,dy,r,tint,snow,wood=false) {
    const length=Math.hypot(dx,dy), nx=-dy/length,ny=dx/length;
    const steps=Math.ceil(length*1.35);
    for(let i=0;i<=steps;i++) {
      const t=i/steps, width=r*(1-(wood ? .50:.92)*t), l=t*length;
      const bend=wood?0:l*(1-t)*(.16+.27*nx);
      const a=x+t*dx+nx*bend, b=y+t*dy+ny*bend;
      for(let j=-width-.6;j<=width+.6;j+=.63) {
        const u=Math.round(a+nx*j), v=Math.round(b+ny*j);
        if(u<0||u>=w||v<0||v>=h) continue;
        const k=(u+v*w)*4, s=Math.max(-1,Math.min(1,j/(width+.1)));
        const alpha=255*Math.min(1,width+.7-Math.abs(j));
        if(alpha<paint[k+3]*.71) continue;
        const light=tint*(.86+.25*t-.26*s);
        paint[k]=(wood?103:60)*light;
        paint[k+1]=(wood?73:91)*light;
        paint[k+2]=(wood?47:83)*light;
        paint[k+3]=Math.max(alpha,paint[k+3]);
        normal[k]=128+91*s*nx;
        normal[k+1]=128+91*s*ny;
        normal[k+2]=247-38*s*s;
        normal[k+3]=snow*(.82-.24*s)*(1-.36*t);
      }
    }
  }
  function tuft(x,y,dx,dy,shade,snow) {
    stroke(x,y,dx,dy,2.1,shade,snow,true);
    const count=Math.ceil(Math.hypot(dx,dy)*.52);
    for(let i=0;i<count;i++) {
      const age=(i+rand())/count;
      const angle=Math.atan2(dy,dx)+(i%2?1:-1)*(.44+.92*rand())*(1-.49*age);
      const size=(15+rand()*31)*(1-.38*age);
      stroke(x+age*dx,y+age*dy,size*Math.cos(angle),size*Math.sin(angle),
          1.04+rand()*.74,shade*(.68+.54*rand()),snow*(.42+.69*rand()));
    }
  }
  function limb(x,y,dx,dy) {
    const side=Math.sign(dx), shade=.78+rand()*.41;
    const snow=93+195*rand();
    stroke(x,y,dx,dy,4.2,shade,snow,true);
    const count=4+Math.floor(Math.abs(dx)/42);
    for(let j=0;j<count;j++) {
      const f=.07+.85*(j+rand())/count;
      const angle=Math.atan2(dy,dx)+side*(j%2?1:-1)*(.32+rand()*.86);
      const s=(.22+rand()*.19)*Math.hypot(dx,dy)*(1-.35*f);
      tuft(x+f*dx,y+f*dy,s*Math.cos(angle),s*Math.sin(angle),shade*.93,snow);
    }
    tuft(x+dx*.44,y+dy*.44,dx*.56,dy*.56,shade,snow);
  }
  const axis=y=>w*.5+Math.sin(y*.012)*6+Math.sin(y*.026)*2;
  for(let y=1024;y>=48;y-=8) stroke(axis(y),y,axis(y-8)-axis(y),-8,3+.005*y,.81,33,true);
  for(let i=0;i<35;i++) {
    const t=(i+rand()*.68)/35, y=980-864*t;
    const span=(.76+.24*rand())*305*(1-.72*t**1.58);
    limb(axis(y),y,(i%2?1:-1)*span,-Math.min(y-55,span*(.32+.51*rand())+40));
  }
  tuft(axis(149),149,1,-116,1.19,184);
  return {spruceAlbedo:paint,spruceNormSnow:normal,width:w,height:h};
}
