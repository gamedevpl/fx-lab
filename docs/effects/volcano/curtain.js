// Centroids of the eight ruled patches follow the same material coordinates as
// curtainPoint in the vertex shader. Fine silhouette detail stays on the GPU.
const smooth = (lo,hi,x) => {
  const t=Math.max(0,Math.min(1,(x-lo)/(hi-lo)));
  return t*t*(3-2*t);
};
export function curtainPoint(p,v,life,width,seed,u,y,lane,t) {
  const phase=Math.min(1,t/life), x=2*u-1;
  const r=Math.hypot(v[0]+.0001,v[2]+.0001)||1;
  const dx=(v[0]+.0001)/r,dz=(v[2]+.0001)/r;
  const tear=smooth(.35+.12*seed,.79,phase)*smooth(.26,.85,y);
  const slip=Math.sin(lane*2.37+seed*9);
  const spread=smooth(0,.20,phase),w=width*(.20+.80*spread);
  const tangent=x*(.73+.38*y)+tear*(.18*(lane-1.5)+.07*slip);
  const crest=Math.sin(u*8+seed*21)+.42*Math.cos(u*18+seed*8);
  const along=.35*x*x+.48*y*y*Math.sin(phase*4.7+seed*2)+.20*y*crest+tear*slip*.72;
  const up=(y-.36)*(1.26+.54*spread)+y*y*(.31*crest-.84*phase)+tear*slip*.38;
  const carry=1-.72*(1-smooth(.04,.72,y))*(1-smooth(.18,.56,phase));
  return [p[0]+v[0]*t*carry+w*(-dz*tangent+dx*along),
    p[1]+(v[1]*t-9.75*t*t)*carry+w*up,
    p[2]+v[2]*t*carry+w*(dx*tangent+dz*along)];
}
