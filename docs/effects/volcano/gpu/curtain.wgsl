// Both drawing and heat injection follow the ruled surface. Keep these
// material coordinates aligned with curtainPoint in the CPU impact tracer.
fn curtainPoint(start:vec3f,velocity:vec3f,span:f32,seed:f32,lane:f32,
                u:f32,y:f32,age:f32,phase:f32)->vec3f{
  let dir=normalize(velocity.xz+.0001);
  let tear=smoothstep(.35+.12*seed,.79,phase)*smoothstep(.26,.85,y);
  let slip=sin(lane*2.37+seed*9.);
  let spread=smoothstep(0.,.20,phase);
  let width=span*(.2+.8*spread);
  let x=2.*u-1.;
  let tangent=x*(.73+.38*y)+tear*(.18*(lane-1.5)+.07*slip);
  let crest=sin(u*8.+seed*21.)+.42*cos(u*18.+seed*8.);
  let along=.35*x*x+.48*y*y*sin(phase*4.7+seed*2.)+.20*y*crest+tear*slip*.72;
  let up=(y-.36)*(1.26+.54*spread)+y*y*(.31*crest-.84*phase)+tear*slip*.38;
  let carry=1.-.72*(1.-smoothstep(.04,.72,y))*(1.-smoothstep(.18,.56,phase));
  let side=width*(vec2f(-dir.y,dir.x)*tangent+dir*along);
  return start+carry*age*(velocity-vec3f(0.,9.75*age,0.))+vec3f(side.x,width*up,side.y);
}
