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
uniform float uTorn;   // radius of overcast torn away by the shock, seen from afar
uniform float uHigh;   // 0: the close drawing of the fire, 1: the distant one
uniform float uBehind; // 1 while the land behind the lens is lit by the fire
float uTear=0.;  // the part of uTorn this ray sees
float uAway=0.;  // 1 for rays that leave the fire behind
// Taken from the ray, not from the lens, so a turn of the head changes nothing.
float awayFrom(vec3 rd) {
  vec2 to=uBall.xz-uCamPos.xz;
  return uBehind*smoothstep(-.25,.55,-dot(rd.xz,to)/(length(to)+40.));
}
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

  // Seen from afar the fire pass marches the deck as a layer.
  uTear=max(uHigh*uTorn,uTorn*smoothstep(.8,2.5,uTau));
  uAway=awayFrom(rd)*(1.-uHigh);
  float up=clamp(rd.y,0.,1.);
  vec3 horizon=mix(vec3(.018,.030,.058),vec3(.095,.155,.265),smoothstep(.002,.05,uLight));
  vec3 sky=mix(horizon,vec3(.003,.007,.021),smoothstep(0.,.24,up));
  vec3 warm=mix(vec3(1.,.42,.13),vec3(1.,.86,.66),smoothstep(.15,.9,uLight));
  sky+=warm*uLight*(.80*exp(-edge*5.)+.20*exp(-edge*1.4));
  // Above the overcast, stars emerge gently in the polar sky as the glare subsides.
  float highStars=smoothstep(deckHeight,deckHeight+260.,uCamPos.y)*smoothstep(-.01,.12,rd.y)/(1.+uLight*60.);
  if(highStars>.002) sky+=stars(rd)*highStars*.55;
  if(uHigh<1.) {
    float low=deckHeight-73., top=deckHeight+499.;
    float b=1e9, e=-1e9;
    if(abs(rd.y)>.004) {
      float t0=(low-uCamPos.y)/rd.y, t1=(top-uCamPos.y)/rd.y;
      b=max(0.,min(t0,t1)); e=min(9100.,max(t0,t1));
    } else if(uCamPos.y>=low && uCamPos.y<=top) { b=0.; e=9100.; }
    if(b<e) {
      float trans=1.; vec3 lit=vec3(0.);
      for(int i=0;i<12 && trans>.025;i++) {
        vec3 p=uCamPos+rd*mix(b,e,(float(i)+.5)/12.);
        vec3 q=vec3(p.x+uDrift*2.,p.y*1.64,p.z)*.00215;
        float weather=fbm3(q+3.*noise3(q*.47));
        float h=(p.y-deckHeight)/470.;
        float thick=smoothstep(.36,.64,weather+.12*(noise3(q*9.)-.5)-.68*(h-.43)*(h-.43));
        float gap=max(0.,distance(p,uBall.xyz)-uBall.w);
        float power=uLight*(2.9*exp(-gap*.0048)+.82*exp(-gap*.00094))*mix(1.,.34,uAway);
        float shade=noise3(q+vec3(-.25,.44,-.29));
        vec3 col=mix(vec3(.004,.006,.014),vec3(.041,.062,.105),smoothstep(.12,.78,.85*weather+.45*h-.42*shade));
        col+=mix(warm,vec3(.54,.62,.75),uAway)*power*(.56+.64*weather)*(1.-.48*thick);
        float a=1.-exp(-.009*thick*deckCover(p.xz)*(e-b)/12.);
        lit+=trans*a*col; trans*=1.-a;
      }
      float horizonFade=(uCamPos.y>=low && uCamPos.y<=top) ? 1. : smoothstep(.008,.09,abs(rd.y));
      sky=mix(sky,lit+trans*sky,horizonFade*(1.-uHigh));
    }
  }
  fragColor=vec4(sky,1.);
}
`;
