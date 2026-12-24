// Dark rolling front where the bright wall meets the valley floor.
// The advancing lip, lifted clods and retreating wake move in different frames.
// All three passes must meet the same strip of road on a seek.
export function debrisRadius(ball, shock) {
  return ball + Math.min(12, Math.max(0, shock - ball) * .52);
}

export const runupGLSL = /* glsl */ `
uniform float uDebrisRadius;
void runup(vec3 rd,float stop,float jitter,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  if(uAway>.99 || uRidge>.5 || uAfter>.5 || uTau<.042 || uTau>.30 || trans<.025) return;
  float build=smoothstep(.042,.102,uTau);
  // Stay behind the first spray and keep pushing after it has passed.
  float radius=uDebrisRadius;
  float width=mix(9.,13.,build);
  vec2 zone=sphere(rd,radius+width*1.36);
  float lo=max(.12,zone.x), hi=min(stop,zone.y);
  vec2 inside=sphere(rd,radius-width*1.46);
  if(inside.x<1e8) hi=min(hi,inside.x);
  if(hi<=lo || (rd.y>.0 && uCamPos.y+lo*rd.y>92.)) return;
  float age=uTau*9.;
  float stride=(hi-lo)/32.;
  for(int i=0;i<32;i++) {
    float t=lo+(float(i)+mix(.5,jitter,.84))*stride;
    vec3 at=uCamPos+t*rd;
    float h=at.y-valleyAt(at.xz).r;
    if(h<-.45 || h>61.) continue;
    vec2 radial=at.xz-uBall.xz;
    float r=length(radial), lead=r-radius;
    // Curl the face up and back. The ground pattern moves under the lip.
    float x=atan(radial.x,radial.y)*638.;
    vec2 flow=vec2(lead,h-6.);
    float angle=age*.92+1.5*exp(-dot(flow,flow)/118.);
    float c=cos(angle), s=sin(angle);
    vec2 roll=mat2(c,-s,s,c)*flow;
    vec3 q=vec3(x,roll)*.126;
    float clump=fbm3(q+.53*noise3(q.zxy+.7));
    float billow=lobes(q*12.8+3.1*clump);
    float soil=fbm3(at*vec3(.46,.19,.12)-vec3(.0,age,age*3.1));
    float grain=noise3(q*9.4+billow*2.3+soil);
    float detail=.51*clump+.23*billow+.16*soil+.10*grain;
    float rise=fbm3(vec3(x*.068,.26*age,lead*.016));
    float cluster=lobes(vec3(x*.53,age*1.29,lead*.32));
    float height=(7.+21.*rise)*(.78+.69*cluster)*(1.-.09*smoothstep(.22,.28,uTau));
    float radialEdge=(lead+4.)/width;
    float crest=length(vec2(radialEdge,(h-.33*height)/(.74*height)));
    // A broken line of opaque lobes bites into the bright background.
    float knuckle=lobes(vec3(x*.67,(lead-3.)*.58,(h-age*2.47)*.73)+clump*2.1);
    float torn=crest+1.23*(.51-detail)+.28*(.5-grain)+1.55*(.44-knuckle);
    float core=1.-smoothstep(.61,1.03,torn);
    float skim=(1.-smoothstep(.62,1.29,abs(radialEdge)))*exp(-h*.25);
    float spray=smoothstep(.53,.71,detail+.19*(grain-.5))*
                (1.-smoothstep(.83,1.65,crest));
    float density=(core*.56+.61*skim+.063*spray)*build*smoothstep(-1.,2.,uShock-r)
                 *(1.-smoothstep(42.,61.,h))*(1.-smoothstep(1.05,1.35,abs(lead/width)));
    if(density<.0002) continue;
    float shadow=lobes(vec3(x*.67,(lead-4.3)*.58,(h+1.8-age*2.47)*.73)+clump*2.1);
    float back=smoothstep(-.07,.27,knuckle-shadow);
    float rim=(.09+.91*back)*smoothstep(.16,.76,torn)*smoothstep(.04,.71,h/height);
    float ash=pow(max(0.,detail),2.6);
    vec3 dark=vec3(.006,.004,.008)+vec3(.34,.26,.23)*ash;
    vec3 glow=vec3(1.,.51,.205)*(.07+4.85*rim)*(.26+1.7*ash);
    float up=smoothstep(.0,1.2,h/height);
    float fold=smoothstep(.27,.75,billow+.6*(grain-.5));
    float face=smoothstep(.02,.74,radialEdge);
    float heated=smoothstep(.211,.279,uTau);
    vec3 light=dark*(.28+2.7*fold*face)+glow*up*(.68+fold)+vec3(.31,.28,.24)*spray;
    light+=vec3(1.,.51,.19)*heated*(.06+1.5*ash)*(.16+1.73*rim);
    density*=(1.-.41*heated)*(1.-uAway);
    float gain=trans*(1.-exp(-density*stride));
    sum+=gain*light; trans-=gain; weight+=gain; seen+=gain*t;
    if(trans<.018) break;
  }
}
`;
