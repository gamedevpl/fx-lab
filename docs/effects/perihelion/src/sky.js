// Two skies. On the road the overcast closes the valley and carries the
// light. Above it there are only stars and a thin band of polar dusk.
import { WORLD } from "../scene/terrain.js";

export const noiseGLSL = /* glsl */ `
uniform sampler3D uNoise;
// Ease between texels. Linear steps show when a fold fills the screen.
vec3 eased(vec3 p) { vec3 f=fract(p); return floor(p)+f*f*(3.-2.*f); }
float noise3(vec3 p) { return textureLod(uNoise,(eased(p)+.5)/64.,0.).r; }
float lobes(vec3 p) { return textureLod(uNoise,(eased(p)+.5)/64.,0.).g; }
float fbm3(vec3 p) {
  return .55*noise3(p)+.29*noise3(p*2.07+13.1)+.16*noise3(p*4.31-7.3);
}
`;

// The hole follows the ball through the deck. Its rim stays ragged.
export const deckGLSL = /* glsl */ `
const float deckHeight=${WORLD.CLOUD_DECK_Y.toFixed(1)};
uniform vec4 uBall;   // centre and radius
uniform float uTau;
uniform float uTear;  // radius of overcast torn away by the shock
uniform float uAway;  // the lens looks away from the fire
uniform float uLight; // relative brightness of the fireball
float deckCover(vec2 xz) {
  float r=distance(xz,uBall.xz);
  float h=deckHeight-uBall.y;
  float hole=sqrt(max(0.,uBall.w*uBall.w-h*h))*1.06;
  hole=max(hole,uTear);
  float torn=fbm3(vec3(xz*.021,uTau*3.));
  float open=smoothstep(hole-26.,hole+74.,r+(190.+.34*uTear)*(torn-.5));
  return hole<1. ? 1. : open;
}
`;

// Sky above the clouds. The far edge of the cloud sea fades into it.
export const highSkyGLSL = /* glsl */ `
vec3 highSky(vec3 rd) {
  float up=max(0.,rd.y);
  vec3 toBall=uBall.xyz-uCamPos;
  float span=length(toBall);
  float edge=max(0.,acos(clamp(dot(rd,toBall/span),-1.,1.))-asin(clamp(uBall.w/span,0.,1.)));
  vec3 sky=mix(vec3(.026,.046,.086),vec3(.0032,.0070,.021),smoothstep(0.,.42,up));
  sky+=vec3(.070,.036,.026)*exp(-up*15.);
  // The air scatters the light. Stars drown first and return last.
  vec3 air=vec3(1.,.62,.32)*exp(-edge*8.)+vec3(.26,.30,.44)*exp(-edge*2.2)*.42;
  return sky+air*uLight*.38;
}
`;

export const SKY_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform bool uAbove;
uniform float uDrift;
uniform float uRidge; // there the fire pass marches the deck as a layer
out vec4 fragColor;
${noiseGLSL}
${deckGLSL}
${highSkyGLSL}

float hash31(vec3 p) {
  p=fract(p*.1031);
  p+=dot(p,p.zyx+31.32);
  return fract((p.x+p.y)*p.z);
}

vec3 stars(vec3 rd) {
  vec3 sum=vec3(0);
  for(int layer=0;layer<2;layer++) {
    float scale=layer==0 ? 170. : 330.;
    vec3 p=rd*scale, cell=floor(p);
    float pick=hash31(cell+float(layer)*17.);
    if(pick>.976) {
      vec3 at=vec3(hash31(cell+3.1),hash31(cell+7.7),hash31(cell+11.9))*.6+.2;
      float d=length(fract(p)-at);
      float size=layer==0 ? .14 : .17;
      float power=layer==0 ? 4.6 : 1.5;
      vec3 tint=mix(vec3(1.,.82,.64),vec3(.70,.83,1.),hash31(cell+23.));
      sum+=tint*power*pow(fract(pick*917.),2.)*exp(-d*d/(size*size));
    }
  }
  return sum;
}

void main() {
  vec4 far=uInvViewProj*vec4(vUv*2.-1.,1.,1.);
  vec3 rd=normalize(far.xyz/far.w-uCamPos);
  vec3 toBall=uBall.xyz-uCamPos;
  float span=length(toBall);
  float away=acos(clamp(dot(rd,toBall/span),-1.,1.));
  float edge=max(0.,away-asin(clamp(uBall.w/span,0.,1.)));

  if(uAbove) {
    vec3 sky=highSky(rd);
    sky+=stars(rd)*smoothstep(-.01,.10,rd.y)/(1.+uLight*90.);
    fragColor=vec4(sky,1.);
    return;
  }

  float up=clamp(rd.y,0.,1.);
  vec3 horizon=vec3(.095,.155,.265);
  vec3 sky=mix(horizon,vec3(.028,.056,.128),smoothstep(0.,.24,up));
  vec3 warm=mix(vec3(1.,.42,.13),vec3(1.,.86,.66),smoothstep(.15,.9,uLight));
  sky+=warm*uLight*(.80*exp(-edge*5.)+.20*exp(-edge*1.4));
  if(rd.y>.008 && uRidge<.5) {
    float t=(deckHeight-uCamPos.y)/rd.y;
    vec3 p=uCamPos+rd*t;
    float r=distance(p.xz,uBall.xz);
    vec2 q=p.xz*.0145+vec2(uDrift*.05,0.);
    float base=fbm3(vec3(q,2.)), fine=fbm3(vec3(q*4.7+base*4.,9.));
    float thick=smoothstep(.27,.72,base*.62+fine*.38);
    float gap=max(0.,r-uBall.w*.9);
    // Light soaks through the deck from below, and later from within.
    float lit=uLight*(2.7*exp(-gap*.0048)+.72*exp(-gap*.0011))*(.34+.92*(1.-thick))*(1.+4.*uAway);
    vec3 cloud=mix(vec3(.058,.095,.165),vec3(.010,.020,.044),thick)+warm*lit;
    float cover=smoothstep(.12,.55,base*.6+fine*.5)*deckCover(p.xz);
    sky=mix(sky,cloud,cover*smoothstep(.008,.10,rd.y)*(1.-smoothstep(5200.,8500.,t)));
  }
  fragColor=vec4(sky,1.);
}
`;
