// Raymarched fire. The road pass follows a wall of light down to the last
// metre. The high pass follows the same energy as it lifts, rolls and cools.
import { VolumetricSystem } from "../scene/volumetric.js";
import { THERMAL_VISIBILITY } from "../scene/shaders.js";
import { heatBounds } from "../scene/thermal.js";
import { runupGLSL } from "./runup.js";
import { combustionGLSL } from "./combustion.js";
import { vapourGLSL } from "./vapour.js";
import { valleyGLSL } from "../scene/valley.js";
import { SKY_FS, noiseGLSL, deckGLSL, highSkyGLSL } from "./sky.js";

const FIRE_FS = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vUv;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform highp sampler2D uSceneDepth;
uniform bool uAbove;
uniform float uShock;
float uRidge=0.; // which drawing of the fire this pass makes, see main()
uniform highp sampler2D uCanopy;
uniform float uAfter;
uniform float uSmokeEdge;
uniform float uPlumeEdge;
uniform float uIce;    // thin discs of polar air
uniform float uSnow;  // how far the lifted snow has spread
uniform vec4 uCloud;  // ring radius, tube radius, height, roll
uniform vec3 uGlow;   // heat, stem, skirt
uniform float uHole;  // radius cleared in the sea of cloud
uniform int uFrame;
layout(location=0) out vec4 fragColor;
layout(location=1) out float fireDistance;
${noiseGLSL}
${deckGLSL}
${highSkyGLSL}
${valleyGLSL}

float ign(vec2 px,int frame) {
  vec2 p=px+float(frame&15)*vec2(5.588238,7.123456);
  return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));
}

// Artistic heat ramp in scene units: ember, orange, straw, white.
vec3 heatColor(float h) {
  vec3 c=mix(vec3(.10,.012,.003),vec3(1.5,.27,.035),smoothstep(0.,.32,h));
  c=mix(c,vec3(5.4,2.25,.52),smoothstep(.27,.62,h));
  return mix(c,vec3(14.,11.6,8.6),smoothstep(.58,1.,h));
}

// Interval of a sphere around the source.
vec2 sphere(vec3 rd,float radius) {
  vec3 oc=uCamPos-uBall.xyz;
  float b=dot(oc,rd), c=dot(oc,oc)-radius*radius, h=b*b-c;
  if(h<0.) return vec2(1e9,-1e9);
  h=sqrt(h);
  return vec2(max(0.,-b-h),-b+h);
}

// ---- The road -------------------------------------------------------------
// x: signed distance to the surface, y: how deep the point sits in a fold.
vec2 wall(vec3 p,float t) {
  vec3 rel=p-uBall.xyz;
  float d=length(rel)-uBall.w;
  float mature=smoothstep(.003,.149,uTau);
  float amp=uBall.w*mix(.039,.136,sqrt(mature));
  if(d>amp) return vec2(d-amp,0.);
  // The domain expands with the hot gas. A sample below the skin follows
  // a different roll than one directly above it, including on the limb.
  vec3 unit=rel/max(1.,uBall.w);
  const mat3 turn=mat3(.36,.48,-.80,-.80,.60,0.,.48,.64,.60);
  vec3 q=turn*unit*4.6+vec3(3.1,-.38,4.7);
  float age=log(1.+8.*uTau);
  // The flow on the skin rolls over the rim. Use the same coordinates
  // for the distance and for the radiance carried through the folds.
  float drift=smoothstep(.058,.325,uTau);
  float lower=1.-smoothstep(.06,.68,unit.y);
  vec3 shear=vec3(.29,-.71,.12)*age+turn*vec3(.12*unit.x,-.32-.28*lower,.22*unit.y)*drift;
  q+=turn*vec3(.06*unit.z,-.24*lower,.16*lower)*drift;
  vec3 warp=vec3(noise3(q+shear),noise3(q.zxy+shear+13.),noise3(q.yzx-shear+7.))-.5;
  vec3 v=turn*(q+warp*.49)+shear;
  float mass=lobes(v*6.35+15.);
  float dome=lobes(turn*v*12.7+1.25*warp+8.);
  float lobe=lobes(v.zxy*24.1+2.25*warp+dome);
  float sheet=noise3(v.yzx*1.77+mass);
  float lift=.88*(mass-.41)+.54*(dome-.44)+.23*(lobe-.43)+.19*(sheet-.5);
  lift+=.20*unit.x*unit.y-.09*unit.z;
  float surface=d-amp*clamp(lift,-.72,.79);
  if(surface>uBall.w*.02) return vec2(surface,0.);
  // Erosion affects radiance much more than silhouette. High frequencies
  // in the distance estimate used to turn every fold into a radial spike.
  vec3 cells=turn*v*11.+warp+vec3(lobe,sheet,dome);
  float foam=lobes(cells*5.31+age);
  float cracks=fbm3(cells*1.23+foam);
  float ridge=.39*dome+.26*mass+.18*lobe+.17*foam;
  float heat=.68+1.1*(.45-ridge)+.69*(cracks-.49)+.23*(sheet-.5);
  return vec2(surface,clamp(heat,.15,1.));
}

// The front from afar. Deep snow in the valley floor feeds a rolling mass,
// bare slopes give only a low, streaked dust.
float billow(vec3 q) {
  q+=3.*(noise3(q*.011)-.5);
  return .44*lobes(q*.0155)+.33*lobes(q*.045+5.)+.23*fbm3(q*.11+11.);
}
void snowWall(vec3 rd,float a,float b,float jitter,vec3 lamp,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  vec3 fireCenter=vec3(uBall.x,mix(uBall.y,uCloud.z,smoothstep(1.8,3.0,uTau)),uBall.z);
  float fireR=max(uBall.w,uCloud.x+uCloud.y);
  // Smooth silhouette occlusion behind the fireball midplane (C^inf across all t and rays).
  float tCenter=dot(fireCenter-uCamPos,rd);
  float dPerp=length(cross(fireCenter-uCamPos,rd));
  float lateClip=smoothstep(.85,1.75,uTau);
  float clearSilhouette=smoothstep(fireR*.96,fireR*1.46,dPerp);
  const int count=110;
  float previous=a;
  vec3 toBall=normalize(uBall.xyz+vec3(0.,uBall.w*.4,0.)-uCamPos);
  float along=pow(max(0.,dot(rd,toBall)),8.);
  for(int i=0;i<count;i++) {
    float k=(float(i)+jitter)/float(count);
    float t=a+(b-a)*k*k, stride=t-previous;
    previous=t;
    vec3 p=uCamPos+rd*t, rel=p-uBall.xyz;
    float r=length(rel);
    float wave=fbm3(vec3(p.x*.008,p.z*.006,uTau*.52));
    float spur=lobes(vec3(p.x*.026,p.y*.018,p.z*.019)-uTau*2.);
    float behind=uShock-r+115.*(wave-.53)+41.*(spur-.47);
    if(behind<.0) continue;
    float rCloud=length(p-fireCenter);
    if(rCloud<fireR*.88) break;
    float behindFire=smoothstep(tCenter-fireR*.18,tCenter+fireR*.22,t);
    float fireMask=mix(1.,smoothstep(fireR*.92,fireR*1.34,rCloud)*mix(1.,clearSilhouette,behindFire),lateClip);
    if(uTau<1.75 && r<uBall.w*1.12) {
      float skinClear=smoothstep(-4.,18.,wall(p,t).x);
      fireMask*=mix(skinClear,1.,smoothstep(1.05,1.75,uTau));
    }
    if(fireMask<.004) continue;
    vec4 land=valleyAt(p.xz);
    float up=p.y-land.r;
    if(up>300.) continue;
    vec3 dir=rel/max(1.,r);
    // How much the ground can give: loose snow, shelter, rising slope.
    float slope=(valleyAt(p.xz+dir.xz*46.).r-land.r)/46.;
    float patch_=noise3(vec3(p.xz*.0062,3.));
    float supply=clamp(.12+1.05*land.a+1.0*(patch_-.5)-.9*max(0.,-slope)+.5*clamp(slope,0.,.5),.10,1.35);
    float reach=mix(11.,32.,supply)+159.*supply*supply*(1.-exp(-behind/mix(150.,64.,supply)));
    if(up>reach*1.45+12.) continue;
    // The pattern rides with the front and churns upward. A second one is
    // tied to the ground, where trees and hollows shed their snow.
    vec3 q=dir*(900.-.75*behind)+vec3(0.,p.y*.55-uTau*70.,0.);
    float n=billow(q);
    float shed=fbm3(vec3(p.x*.017,p.y*.030-uTau*2.2,p.z*.017)-dir*uTau*1.3);
    n=mix(n,shed,.32+.25*(1.-min(1.,supply)));
    float y=up/max(2.,reach*(.42+1.23*wave));
    n+=.49*(lobes(q*.085+2.4*shed)-.43);
    float shape=(1.-y)*.62+1.7*(n-.51)-.55*exp(-behind/(16.+30.*y));
    float body=smoothstep(0.,mix(.34,.17,min(1.,supply)),shape)*mix(.45,1.,min(1.,supply));
    // The narrow front and the fast dust that hugs the ground behind it.
    float low=up/(7.+9.*patch_);
    float streak=noise3(vec3(dot(dir.xz,vec2(-dir.z,dir.x))+atan(dir.x,dir.z)*46.,r*.006-uTau*1.6,2.));
    body=max(body,exp(-low*low)*smoothstep(0.,7.,behind)*(.22+.55*streak));
    body*=smoothstep(-6.,1.,up)*(1.-smoothstep(185.,296.,up))*smoothstep(0.,25.+28.*spur,behind);
    body*=mix(.37,1.,smoothstep(.22,.70,wave+.45*(shed-.5)));
    body*=fireMask;
    if(lateClip>.001) {
      body*=mix(1.,smoothstep(65.,340.,t),lateClip*smoothstep(120.,260.,uCamPos.y));
    }
    if(body<.004) continue;
    // The front lifts progressively. Show the shearing crowns through gaps.
    float delay=smoothstep(.74,1.14,uTau);
    float lifting=smoothstep(12.,102.,behind+36.*(shed-.5));
    float load=mix(.14+.86*lifting,1.,delay);
    load*=mix(.073,1.,max(delay,smoothstep(155.,515.,t)));
    // Eroded lip, fine ejecta behind the front and a dense lee side.
    float grit=noise3(q*.057+2.*n+vec3(.11,-1.62,.29)*uTau);
    float eddy=smoothstep(.22,.74,.49*shed+.51*grit+.29*(n-.48));
    float lobe=smoothstep(.09,.48,y)*(1.-smoothstep(.76,1.08,y));
    float stepT=exp(-body*stride*.049*uSnow*load*(1.+lobe*(eddy-.50)*.86));
    // Light arrives from the glowing cloud base above and over the crest.
    float lit=clamp(.25+5.8*(n-mix(billow(q+vec3(0.,19.,0.)-dir*9.),shed,.35)),0.,1.);
    float toFire=max(0.,r-uBall.w);
    float thin=exp(-5.*max(0.,shape)), crest=smoothstep(.15,1.,y);
    vec3 light=lamp*(vec3(1.,.86,.70)*2.1*lit*(.10+.90*crest)
               +vec3(1.,.55,.22)*(3.1*thin*along*(.25+crest)+1.5*exp(-toFire*.014)))
               +vec3(.088,.115,.18)*uLight*(.41+.59*crest)+vec3(.030,.046,.078);
    light*=.81+.12*lit+.25*eddy;
    light+=vec3(.33,.31,.32)*(1.-thin)*lobe*lit*eddy*uLight;
    float gain=trans*(1.-stepT);
    sum+=gain*light; seen+=gain*t; weight+=gain;
    trans*=stepT;
    if(trans<.02) break;
  }
}

// ---- The overcast as a layer --------------------------------------------
// Base, top, body and gaps of the deck above the ridge.
const float deckLow=deckHeight-46., deckTop=deckHeight+190.;
float deckHole() {
  float h=deckHeight+40.-uBall.y;
  return max(sqrt(max(0.,uBall.w*uBall.w-h*h))*1.03,max(.46*uTear,uHole*smoothstep(.8,2.5,uTau)));
}
// x: density, y: height above the local base, z: distance from the opening
vec3 deckBody(vec3 p,float fine) {
  float r=distance(p.xz,uBall.xz), hole=deckHole();
  float broad=noise3(vec3(p.xz*.0031,2.)), mass=noise3(vec3(p.xz*.0088+4.,6.));
  float ragged=noise3(vec3(p.xz*.0125,p.y*.010+uTau*.5))*.62+noise3(vec3(p.xz*.037,p.y*.03+3.))*.38;
  float gap=r-hole+min(hole,260.)*1.1*(ragged-.5);
  float near_=hole>1. ? exp(-max(0.,gap)/150.) : 0.;
  // The ball lifts the deck before it breaks, and the rim curls upward.
  float bulge=uBall.w>40. ? 60.*exp(-pow(r/(uBall.w*.9+90.),2.))*smoothstep(150.,340.,uBall.w) : 0.;
  float base=deckHeight-34.+62.*(mass-.5)+34.*(broad-.5)+bulge+95.*near_*near_*(.35+ragged);
  float thick=70.+110.*broad+45.*near_;
  float y=(p.y-base)/thick;
  if(y<-.35 || y>1.25) return vec3(0.,y,gap);
  // A continuous ceiling over the pass until the flash cuts through.
  float cover=.12+.48*broad+.38*(mass-.5);
  vec3 q=vec3(p.x*.020,p.y*.034,p.z*.020)+vec3(uTau*.10,0.,0.);
  float puff=.62*lobes(q)+.38*lobes(q*2.7+5.);
  if(fine>0.) puff=mix(puff,lobes(q*6.3+9.),.20*fine);
  float shell=min(smoothstep(-.35,.30,y),1.-smoothstep(.45,1.25,y));
  float d=cover*shell+1.17*(puff-.45)-.12;
  d*=smoothstep(.16,.62,broad+.45*(mass-.5));
  if(hole>1.) d-=1.1*(1.-smoothstep(-60.,46.,gap));
  return vec3(smoothstep(.0,.30,d),y,gap);
}

// Luminous boiling fireball radiance shared between early ridgeSky and the
// seamless SDF morph into the rising mushroom cloud (zero crossfade pop).
vec3 ridgeFireRadiance(vec3 p,vec3 rd,vec2 f,float power) {
  vec3 dir=normalize(p-uBall.xyz);
  float limb=max(0.,dot(dir,-rd));
  float root=smoothstep(.0,.32,dir.y+.21*(f.y-.55));
  float h=(.18+.86*f.y)*mix(.86,1.02,power)+.071*limb-.17*(1.-root);
  float fissure=smoothstep(.13,.76,f.y);
  float lightFromWithin=.21+1.01*fissure+.29*(1.-smoothstep(-24.,-1.,f.x));
  vec3 fire=heatColor(h)*(.11+.58*power)*(.48+.52*limb)*(.22+.78*root)*lightFromWithin;
  vec3 floorLight=vec3(1.,.51,.19)*(.26+.68*power)*(.36+.64*limb)*(.53+.47*root);
  fire=sqrt(fire*fire+floorLight*floorLight);
  float topChannel=max(max(fire.r,fire.g),fire.b);
  float nearRim=smoothstep(.017,.14,uTau);
  fire+=vec3(.91,.42,.13)*nearRim*(1.-smoothstep(.22,.55,f.y));
  float curl=smoothstep(.25,.68,.71*f.y+.29*fbm3(p*.034+vec3(0.,-uTau*7.,0.)));
  fire*=mix(1.,(.29+.49*curl)/(1.+.125*topChannel),nearRim);
  fire+=vec3(.17,.047,.009)*(1.-curl)*nearRim;
  float pockets=fbm3(dir*39.+vec3(.11,-.74,.19)*uTau*4.+.91*f.y);
  float hotRidge=smoothstep(.35,.815,.65*f.y+.35*pockets+.31*(pockets-.5));
  vec3 amber=mix(vec3(.32,.078,.013),vec3(1.42,1.10,.81),hotRidge);
  float textureOn=smoothstep(.018,.056,uTau)*(1.-smoothstep(.096,.23,uTau));
  fire=mix(fire,fire*amber,nearRim*.87+.34*textureOn);
  fire*=1.+textureOn*clamp((hotRidge-.57)*1.51,-.66,.57);
  float fissures=lobes(dir*94.+pockets*1.94+vec3(0.,-uTau*9.,0.));
  float folds=smoothstep(.31,.655,.46*pockets+.31*fissures+.23*hotRidge);
  fire*=mix(vec3(1.),mix(vec3(.30,.105,.032),vec3(1.42,1.31,1.22),folds),textureOn);
  float late=smoothstep(.16,.42,uTau);
  fire+=vec3(.244,.099,.029)*(1.-hotRidge)*late;
  float diffuse=(.32+.68*late)*smoothstep(.04,.101,uTau)*(1.-smoothstep(.28,1.43,fire.r));
  fire+=vec3(.61,.316,.125)*diffuse*(.56+.78*folds+.36*fissures);
  vec3 updraft=dir*61.+vec3(.48,-5.7,1.26)*uTau+1.36*pockets;
  float incandescent=smoothstep(.35,.76,.53*fbm3(updraft)+.31*fissures+.16*folds);
  fire*=1.+nearRim*(incandescent-.42)*.53;
  fire+=vec3(.39,.24,.086)*(1.-hotRidge)*late*(.61+.84*incandescent);
  float returned=smoothstep(.40,.71,uTau)*(1.-smoothstep(.19,1.75,fire.g));
  fire+=vec3(.32,.273,.151)*returned*(.71+.31*incandescent+.29*folds);
  // Fierce pyroclastic contrast on the mature boiling fireball (t=0.55..3s):
  // punch blazing white-gold plasma fissures through deep dark volcanic soot ridges
  // instead of washing out into flat caramel-beige foam.
  float matureContrast=smoothstep(.52,1.65,uTau);
  float sootFold=1.-smoothstep(.34,.76,.54*f.y+.46*incandescent);
  float hotCrack=pow(smoothstep(.56,.90,.55*f.y+.45*incandescent+.18*(folds-.5)),1.6);
  vec3 dramatic=fire*mix(vec3(1.38,1.02,.64),vec3(.11,.055,.032),pow(sootFold,1.25));
  dramatic+=vec3(11.5,7.2,2.8)*hotCrack*(.45+.55*power)*matureContrast;
  fire=mix(fire,dramatic,matureContrast*.84);
  return mix(vec3(13.,14.2,16.)*(.10+uLight),fire,smoothstep(.005,.035,uTau));
}

// Fire and overcast share the same stretch of air, so one march takes both.
void ridgeSky(vec3 rd,float sceneT,float jitter,vec3 lamp,float power,bool withBall,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  vec2 ball=(withBall && uBall.w>2.) ? sphere(rd,uBall.w*1.12+4.) : vec2(1e9,-1e9);
  float a=1e9, b=-1e9;
  if(abs(rd.y)>.004) {
    float t0=(deckLow-uCamPos.y)/rd.y, t1=(deckTop-uCamPos.y)/rd.y;
    a=max(0.,min(t0,t1)); b=min(max(t0,t1),9000.);
  } else if(uCamPos.y>=deckLow && uCamPos.y<=deckTop) { a=0.; b=9000.; }
  ball.y=min(ball.y,sceneT); b=min(b,sceneT);
  bool hasBall=ball.y>ball.x, hasDeck=b>a;
  float least=max(.32,uBall.w*.0034);
  float pace=hasDeck ? clamp((b-a)/56.,6.,36.) : 1e9;
  float t=min(hasBall ? ball.x : 1e9,hasDeck ? a : 1e9), end=max(hasBall ? ball.y : 0.,hasDeck ? b : 0.);
  t+=jitter*(hasDeck && t==a ? pace : least);
  vec3 cool=vec3(.95,1.14,1.45);
  for(int i=0;i<168 && t<end;i++) {
    bool inBall=hasBall && t>=ball.x && t<ball.y, inDeck=hasDeck && t>=a && t<b;
    if(!inBall && !inDeck) { t=hasBall && t<ball.x ? ball.x+jitter*least : hasDeck && t<a ? a+jitter*pace : end; continue; }
    vec3 p=uCamPos+rd*t;
    float stride=inDeck ? pace*(1.+t*.00012) : 1e9, sFire=0., sCloud=0.;
    vec2 f=vec2(1e9,0.);
    if(inBall) {
      f=wall(p,t);
      if(f.x>0.) stride=min(stride,max(least,f.x*.62));
      else {
        float detail=clamp(t*.018,1.2,14.);
        stride=min(stride,max(least*.8,detail*.62));
        sFire=1.6/detail*smoothstep(0.,detail*1.4,-f.x);
      }
      if(t+stride>ball.y && t<ball.y) stride=max(least,ball.y-t+.01);
    } else if(hasBall && t<ball.x) stride=min(stride,ball.x-t+.01);
    vec3 c=vec3(0.);
    if(inDeck) {
      c=deckBody(p,1.-smoothstep(1500.,4200.,t));
      float down=1.-smoothstep(-.45,-.05,rd.y);
      float valleyFill=mix(.27+.73*smoothstep(.0,.63,abs(p.x)/1320.),.75+.25*smoothstep(.0,.63,abs(p.x)/1320.),down);
      sCloud=c.x*.0022*mix(1.,4.2,down)*smoothstep(.29,.72,noise3(vec3(p.xz*.00096,3.))+.14*c.x)*valleyFill;
    }
    float sigma=sFire+sCloud;
    if(sigma>1e-5) {
      float stepT=exp(-sigma*stride);
      vec3 light=vec3(0.);
      if(sFire>0.) light+=sFire*ridgeFireRadiance(p,rd,f,power);
      if(sCloud>0.) {
        vec3 from=uBall.xyz+vec3(0.,uBall.w*.25,0.)-p;
        float away=length(from), gap=max(0.,away-uBall.w);
        vec3 toFire=from/max(1.,away);
        // One sample towards the ball tells the lit side from the shaded one.
        float veil=deckBody(p+toFire*24.,0.).x;
        float under=exp(-2.1*max(0.,c.y)), edge=exp(-1.9*veil-1.2*c.x);
        float forward=pow(max(0.,dot(rd,toFire)),6.);
        float reach=3.6*exp(-gap*.0046)+1.5*exp(-gap*.00110);
        vec3 warm=mix(vec3(1.,.50,.20),lamp/max(.001,uLight),exp(-gap*.0012));
        vec3 cloud=warm*uLight*reach*(.10+.62*under*(.35+.65*edge)+1.25*edge*(.35+forward));
        // Polar dusk from above, a darker body, a little light off the snow.
        cloud+=cool*(.012+.052*smoothstep(.1,1.,c.y)+.040*exp(-3.*c.x))+vec3(.020,.028,.042)*under*(1.-c.x);
        float haze=1.-exp(-pow(t*.00030,1.6));
        cloud=mix(cloud,vec3(.070,.115,.200)+lamp*.30*exp(-gap*.0012),haze);
        light+=sCloud*cloud;
      }
      float gain=trans*(1.-stepT);
      sum+=gain*light/sigma; seen+=gain*t; weight+=gain;
      trans*=stepT;
      if(trans<.015) break;
    }
    t+=stride;
  }
}

void valleyPlume(vec3 rd,float sceneT,float jitter,vec3 lamp,float power,bool withDeck,float cover,inout vec3 sum,inout float trans,inout float seen,inout float weight);

${combustionGLSL}
// The rising cloud draws the air back in. Ash and smoke stream along the
// ground towards the stem, the opposite way to the shock.
void afterwind(vec3 rd,float sceneT,float jitter,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  float end=min(sceneT,1700.);
  float previous=0.;
  for(int i=0;i<64;i++) {
    float k=(float(i)+jitter)/64., t=end*k*k, stride=t-previous;
    previous=t;
    vec3 p=uCamPos+rd*t;
    float up=p.y-valleyAt(p.xz).r;
    if(up>150.) continue;
    vec2 rel=p.xz-uBall.xz;
    float r=length(rel);
    vec2 way=rel/max(1.,r);
    float inward=r+uTau*34.;
    vec3 q=vec3(way*r*.030,inward*.0105);
    q.xy+=1.4*(noise3(vec3(way*4.,inward*.004))-.5);
    // Near the ground two sheets slide across each other on the side wind.
    vec3 low=vec3((p.x-uTau*9.)*.0125,up*.05,p.z*.0060), lower=vec3((p.x+uTau*5.)*.024,up*.09+4.,p.z*.0105);
    float slide=.55*lobes(low+.8*noise3(low*.6))+.45*lobes(lower);
    float streak=mix(.6*lobes(q)+.4*lobes(q*vec3(2.6,2.6,2.1)+7.),slide+.05,1.-smoothstep(9.,34.,up));
    // Plumes rise as they near the stem.
    float close=1.-smoothstep(500.,1300.,r);
    float tall=7.+44.*close+24.*streak;
    float body=smoothstep(.32,.68,streak)*exp(-pow(max(0.,up)/tall,2.))*(1.-smoothstep(105.,150.,up));
    // Fade in smoothly after the ruins swap so t=3.5s never snaps.
    float afterFade=smoothstep(3.5,9.0,uTau);
    body*=afterFade;
    // Thin out before the last step, so the march has no visible end.
    float stepT=exp(-body*stride*.0028*smoothstep(5.,68.,t)*(1.-smoothstep(.72,1.,k)));
    // Cold daylight from above. Only the base of the stem still glows.
    vec3 light=vec3(.052,.050,.056)*(.55+.45*clamp(up/tall,0.,1.))+vec3(.072,.037,.019)*exp(-max(0.,r-260.)*.0062)*exp(-max(0.,up)/38.);
    // The smoke downwind of separate patches of fallen forest drifts
    // towards the stem. Ground position stays fixed as the wisps rise.
    if(t>54. && up>-.1 && up<125.) {
      float co=uTau;
      vec2 foot=p.xz+way*up*.75+vec2(.34,.08)*up;
      float wisp=noise3(vec3(p.x*.081,p.y*.057-co*.31,p.z*.075));
      foot+=up*.38*(vec2(wisp,noise3(vec3(p.zx*.023,co*.11)))-.5);
      float grove=fbm3(vec3(foot*.017,11.3));
      float seed=noise3(vec3(foot*.045,7.6));
      float area=smoothstep(.597,.782,grove+.22*(seed-.5))*smoothstep(70.,165.,t)*(1.-smoothstep(870.,1410.,t));
      float eddy=fbm3(vec3(p.xz*.052+way*co*.14,up*.052-co*.22));
      float drift=area*smoothstep(.24,.68,eddy+.22*(wisp-.5))*(1.-smoothstep(9.,102.,up+42.*(.5-seed)));
      float wood=area*smoothstep(.46,.79,seed+.22*(wisp-.5))*(1.-smoothstep(.2,4.7+6.*wisp,up));
      wood*=smoothstep(.33,.63,noise3(vec3(foot*.35,co*.25)));
      drift*=.087+1.34*smoothstep(.49,.81,seed+.19*(eddy-.5));
      float tar=1.-exp(-stride*(.016*drift+.080*wood));
      stepT*=1.-tar;
      light=mix(light,vec3(.005,.005,.009)*(.68+eddy),smoothstep(.0,.11,drift));
      light+=vec3(.244,.044,.008)*wood*(.22+1.89*wisp);
    }
    // A cold wisp curls off the overturned hull, below the main column.
    if(t<18.) {
      vec3 local=p-uRig;
      float time=uTau;
      float strands=fbm3(local*vec3(1.3,1.85,.88)+time*vec3(.14,-.27,.23));
      float layer=1.-smoothstep(.06,1.38,abs(local.y+.04+.52*(strands-.5)));
      float rolloff=1.-smoothstep(1.1,3.8,length(local.xz+vec2(.8,-.81)));
      float eddy=smoothstep(.38,.66,strands)*rolloff*layer;
      stepT*=exp(-eddy*stride*.23);
      light=mix(light,vec3(.02,.022,.031)*(.48+.68*strands),smoothstep(.001,.08,eddy));
    }
    float gain=trans*(1.-stepT);
    sum+=gain*light; seen+=gain*t; weight+=gain;
    trans*=stepT;
    if(trans<.03) break;
  }
}

${runupGLSL}
uniform vec2 uBeams;
// Integrate the headlight paths in mist. Limit them to the opaque hit.
vec3 beams(vec3 rd,float stop) {
  vec3 axle=normalize(cross(uForward,vec3(0.,1.,0.)));
  float end=min(stop,36.);
  vec3 eye=uCamPos-uRig-vec3(0.,1.44,0.)-uForward*3.45;
  float air=0.;
  float phase=pow(max(0.,-dot(rd,uForward)),4.);
  for(int j=0;j<20;j++) {
    vec3 p=eye+rd*((float(j)+.5)*end*.05);
    float t=dot(p,uForward);
    if(t<.05 || t>31.) continue;
    vec2 delta=vec2(dot(p,axle),p.y-t*(uForward.y-.094));
    vec2 scale=vec2(.16+.245*t,.13+.127*t);
    vec2 d=(vec2(delta.x)+vec2(1.,-1.)*(1.04+.041*t))/scale.x;
    float along=dot(uBeams,exp(-d*d));
    air+=along*exp(-pow(abs(delta.y/scale.y),2.))/(1.+.059*t*t);
  }
  return vec3(1.,.805,.52)*(.008+.051*phase)*air*end*.05;
}
${THERMAL_VISIBILITY}
${vapourGLSL}
void road(vec3 rd,float sceneT) {
  vec3 sum=vec3(0);
  float trans=1., seen=0., weight=0.;
  float jitter=ign(gl_FragCoord.xy,uFrame);
  float cover=0., deckT=1e9;
  if(uCamPos.y<deckHeight && rd.y>.004 && uRidge<.5) {
    deckT=(deckHeight-uCamPos.y)/rd.y;
    cover=deckCover((uCamPos+rd*deckT).xz);
  }
  if(uRidge>.5 && uTau<.015) {
    vec3 lens=uRig+vec3(0.,2.8,-3.3)-uCamPos;
    float spread=length(cross(rd,lens));
    sum+=vec3(1.,.72,.38)*(.72*exp(-spread*.52)+.056*exp(-spread*.082))*smoothstep(.93,.99,sceneT/length(lens))*(1.-smoothstep(.0,.015,uTau));
  }
  float power=.30+.70*smoothstep(.02,.95,uLight);
  vec3 lamp=mix(vec3(1.,.38,.11),vec3(1.,.83,.60),smoothstep(.12,.9,uLight))*uLight;

  if (uRidge<.5 && uAfter<.5 && uTau<.10 && dot(uBeams,uBeams)>.0) {
    sum+=beams(rd,sceneT)*(1.-smoothstep(0.,.10,uTau));
  }
  // In the long shot resolve stands, not thousands of independent sprites.
  // The green channel is the same canopy footprint used by the snow shader.
  float ridgeStart=rd.y<-.001 ? max(0.,(420.-uCamPos.y)/rd.y) : 0.;
  float ridgeEnd=min(sceneT,1600.);
  if(rd.y>.001) ridgeEnd=min(ridgeEnd,max(0.,(420.-uCamPos.y)/rd.y));
  if(uRidge>.5 && uTau>.008 && ridgeEnd>ridgeStart+1.) {
    float onset=smoothstep(.008,.066,uTau);
    float stride=(ridgeEnd-ridgeStart)/80.;
    for(int j=0;j<80;j++) {
      float t=ridgeStart+(float(j)+jitter)*stride;
      vec3 p=uCamPos+rd*t;
      float h=p.y-valleyAt(p.xz).r;
      if(h<.2 || h>237.) continue;
      float r=distance(p.xz,uBall.xz);
      if(r<uShock-265.) continue;
      // Radiant heat strips powder from the canopy before the pressure front.
      // The separate, faster sheet catches it and throws the snow forward.
      float gap=r-uBall.w;
      if(gap> -75. && gap<205. && uTau<.56){
        vec3 drift=vec3(p.x*.016,h*.017-uTau*3.1,p.z*.016);
        float heat=lobes(drift+1.25*noise3(drift*1.1));
        float shelf=fbm3(drift*2.9+heat*1.3);
        float plume=.55*heat+.45*shelf;
        float rollAt=fbm3(vec3(p.x*.0087,p.z*.0096,uTau*.77));
        float width=98.+116.*(heat-.5)+72.*(rollAt-.5)+48.*(shelf-.49);
        float slope=1.-smoothstep(.24,1.,abs(gap-22.)/max(width,25.));
        float cap=clamp(width*(.38+1.17*smoothstep(.36,.72,plume+.61*(rollAt-.5))),11.,146.);
        float cover=smoothstep(.14,.68,slope+1.24*(shelf-.47)+.86*(rollAt-.5)-.55*h/cap)*
           (1.-smoothstep(.49,1.19,h/cap))*onset*(1.-smoothstep(.26,.55,uTau));
        float rim=smoothstep(.16,.89,h/cap);
        float roll=clamp(.24+3.1*(heat-lobes(drift+vec3(.08,.33,-.26)+1.25*noise3(drift*1.1))),0.,1.);
        float facet=lobes(drift*5.2+shelf*1.39+vec3(.27,-1.7,.0)*uTau);
        float crumble=smoothstep(.18,.84,facet+.93*(shelf-.46));
        cover*=.24+1.62*crumble;
        float shade=.019+(.19+.99*rim+.44*shelf)*(.14+.88*roll)*(.11+1.66*crumble);
        float pGain=trans*(1.-exp(-stride*.0345*cover*(.45+.84*rollAt)));
        sum+=pGain*mix(vec3(.052,.038,.032),vec3(1.48,.78,.39)*shade,.68+.31*rim);
        seen+=pGain*t; weight+=pGain; trans-=pGain;
      }
      vec2 uv=(p.xz+vec2(768.,864.)+vec2(0.,h*.39))/vec2(1536.,1536.);
      if(any(lessThan(uv,vec2(.003))) || any(greaterThan(uv,vec2(.997)))) continue;
      vec2 margin=min(uv,1.-uv)*vec2(1536.,1536.);
      float fringe=smoothstep(4.,125.,min(margin.x,margin.y)+54.*(noise3(p*.014)-.5));
      float trees=textureLod(uCanopy,uv,3.).g*fringe;
      if(trees<.003) continue;
      vec3 q=p*vec3(.049,.041,.046)-vec3(.14,1.91,.37)*uTau;
      float curl=fbm3(q+.85*noise3(q*.73));
      float coverage=smoothstep(.07,.77,trees*2.7+.85*(curl-.53));
      float scatter=fbm3(p*.014-vec3(.11,uTau*1.6,.02));
      float gust=smoothstep(-8.,27.,uShock-r+49.*(scatter-.5))*(1.-smoothstep(15.,230.,uShock-r));
      float loft=7.+94.*smoothstep(.34,.79,scatter+.47*(curl-.53));
      float steam=fringe*onset*coverage*smoothstep(.25,6.,h)*(1.-smoothstep(loft*.11,loft,h));
      // Leave the glow on the burning crowns. Only lifted snow fills the air.
      steam*=.012+(.48+.88*smoothstep(140.,440.,t))*gust+.038*scatter;
      float gain=trans*smoothstep(-258.,-33.,r-uShock+73.*(curl-.5))*(1.-exp(-stride*(.011*steam)));
      vec3 radiance=mix(vec3(.062,.065,.074),vec3(.54,.51,.47),curl);
      sum+=gain*radiance; seen+=gain*t; weight+=gain; trans-=gain;
      if(trans<.06) break;
    }
  }
  if (uRidge<.5 && uTau>.02) fires(rd,sceneT,jitter,sum,trans,seen,weight);
  mist(rd,sceneT,jitter,lamp,sum,trans,seen,weight);
  slopeSteam(rd,sceneT,jitter,lamp,sum,trans,seen,weight);
  // Snow lifted by the shock, between the front and the fire.
  vec2 span=sphere(rd,uShock+uRidge*96.);
  float a=max(span.x,.5), b=min(sceneT,span.y);
  if(uRidge>0. && uShock>40. && b>a) snowWall(rd,a,b,jitter,lamp,sum,trans,seen,weight);
  else if(uShock>40. && b>a) {
    const int count=26;
    float previous=a;
    for(int i=0;i<count;i++) {
      float k=(float(i)+jitter)/float(count);
      float t=a+(b-a)*k*k;
      float stride=t-previous;
      previous=t;
      vec3 p=uCamPos+rd*t;
      vec3 rel=p-uBall.xyz;
      float r=length(rel), behind=uShock-r;
      if(r<uBall.w*.98) break;
      float ground=valleyAt(p.xz).r;
      float height=3.5+min(34.,behind*.13);
      float y=(p.y-ground)/height;
      // A low fast powder sheet runs ahead of the darker, rolling apron.
      if(y>1.5) continue;
      vec3 q=vec3(p.x,p.y*1.3,p.z)*.115-normalize(rel)*uTau*vec3(380.,220.,380.);
      float puff=fbm3(q)*.62+lobes(q*.41+7.)*.52;
      float body=smoothstep(.30,.78,puff+.34-.62*y)*smoothstep(0.,16.,behind);
      // Keep the carrier legible while the first powder passes the lens.
      float strip=lobes(q*vec3(4.,6.,1.5)+puff*2.);
      float ribbons=smoothstep(.27,.75,strip+.31*puff-.4*y);
      float sigma=(body*mix(.006,.021,smoothstep(12.,130.,t))+
                   .052*ribbons*exp(-abs(p.y-ground)*.42)*smoothstep(0.,9.,behind))*uSnow;
      float toFire=max(0.,r-uBall.w);
      // Dirty lower layers roll past the carrier while the wall is still distant.
      float grit=smoothstep(.18,.73,strip)*exp(-abs(p.y-ground)*.26)*smoothstep(4.,44.,behind);
      sigma*=(1.+1.8*grit)*mix(.53+.45*smoothstep(12.,60.,t),1.,uAway);
      float lanes=smoothstep(1.9,5.9,abs(p.x)+2.4*(strip-.5));
      // Powder peels from the shoulders. The packed tracks stay low.
      float lift=abs(p.y-ground);
      float drift=noise3(vec3(p.x*.82,p.y*2.81,p.z*.14-behind*.077)+strip*.76);
      float skinFlow=smoothstep(.14,.74,drift+.28*(ribbons-.5))*exp(-lift*(1.3+1.2*drift));
      sigma*=mix(1.,.51+.43*lanes+.34*skinFlow,uAway);
      sigma+=uAway*uSnow*(.019+.077*lanes)*skinFlow*smoothstep(0.,12.,behind)*(1.-smoothstep(41.,126.,behind));
      sigma*=mix(1.-.69*smoothstep(.048,.151,uTau),(.12+.47*lanes+.16*ribbons)*(1.-.84*smoothstep(-.02,.16,rd.y)),uAway);
      float stepT=exp(-sigma*stride);
      vec3 light=mix(vec3(1.),vec3(.22,.13,.09),grit)*lamp*(1.17*exp(-toFire*.0062)+.20)*(.23+.87*puff)+vec3(.030,.046,.078);
      sum+=trans*(1.-stepT)*light;
      seen+=trans*(1.-stepT)*t; weight+=trans*(1.-stepT);
      trans*=stepT;
      if(trans<.02) break;
    }
  }

  runup(rd,sceneT,jitter,sum,trans,seen,weight);
  // One unified continuous volume from ground fireball into the full 3D rising
  // mushroom cloud (no dual-render alpha crossfade, exact depth ordering with deck).
  if(uRidge>0. && trans>.02) {
    if(uTau<=2.0) ridgeSky(rd,sceneT,jitter,lamp,power,true,sum,trans,seen,weight);
    else valleyPlume(rd,sceneT,jitter,lamp,power,true,0.,sum,trans,seen,weight);
  }
  span=sphere(rd,uBall.w*1.12+4.);
  if(uRidge<.5 && trans>.02) {
    if(uTau<=2.0 && uBall.w>2. && span.y>span.x) {
      float t=span.x, end=min(sceneT,span.y);
      float least=max(.35,uBall.w*.0022);
      t+=jitter*least;
      for(int i=0;i<76 && t<end;i++) {
        vec3 p=uCamPos+rd*t;
        vec2 f=wall(p,t);
        if(f.x>0.) { t+=max(least,f.x*.62); continue; }
        float detail=clamp(t*.005,.86,3.);
        float stride=max(least*.52,detail*.54);
        // The cooler skin absorbs the core unevenly.
        float shell=1.-smoothstep(0.,detail*6.,-f.x);
        float sigma=mix(.56,1.34,shell*(1.-f.y))/detail*smoothstep(0.,detail,-f.x);
        float stepT=exp(-sigma*stride);
        float limb=clamp(dot(normalize(p-uBall.xyz),-rd),0.,1.);
        float h=.132+.602*f.y+.18*(1.-shell)+.084*power+.085*(limb-.48);
        vec3 fire=heatColor(h)*(.069+.585*power*power+.091*(1.-smoothstep(0.,245.,t)));
        fire+=vec3(.21,.105,.04)*power;
        fire*=mix(.72,1.30,limb);
        // Before breakaway the ball is a smooth and slightly blue front.
        fire=mix(vec3(13.,14.2,16.)*(.10+uLight)*(.52+.70*f.y),fire,smoothstep(.005,.039,uTau+.020*(.5-f.y)));
        {
          vec3 n=normalize(p-uBall.xyz);
          float age=smoothstep(.014,.205,uTau);
          float opacity=smoothstep(.01,.122,uTau);
          float top=(p.y-valleyAt(p.xz).r)/max(10.,uBall.w);
          float travel=smoothstep(.08,.318,uTau);
          vec3 axis=n*vec3(6.,4.7,7.)+vec3(.11,-.82,.12)*uTau;
          axis+=travel*vec3(.26*n.x,-.86,.31*n.y);
          float curtain=fbm3(axis+vec3(5.,3.,1.));
          float vein=fbm3(axis.zxy*4.3+curtain*1.4);
          float rip=fbm3(axis*18.+1.8*vein+uTau*vec3(.3,-.87,.21));
          float ridge=.32*curtain+.42*vein+.26*rip;
          // The underside picks up a rolling apron of earth and steam.
          float lift=.021+.068*age+.18*(ridge-.5);
          float bank=opacity*(1.-smoothstep(.084,.16,uTau))*
                     (1.-smoothstep(lift-.053,lift+.041,top+.051*(f.y-.5)));
          float ember=smoothstep(.28,.91,f.y+.31*(curtain-.5)+.19*(rip-.5));
          float nearSkin=smoothstep(.049,.179,uTau);
          if(nearSkin>0.) {
            float x=p.x, y=p.y;
            float d=length(p-uBall.xyz)-uBall.w;
            float tt=travel-.5;
            vec3 lane=vec3(x,y-tt*96.,d)*.009;
            vec3 flow=vec3(noise3(lane),noise3(lane.yzx+7.),noise3(lane.zxy-2.))-.5;
            vec3 q=vec3(x-29.*tt,y-132.*tt,d+18.*tt)*.051;
            q+=flow*(2.1+3.1*tt)+vec3(.6*flow.z,.32*flow.x,-.96*flow.y);
            vec3 swirl=vec3(noise3(q*1.22),noise3(q.yzx*1.46+4.),noise3(q.zxy*1.32+8.))-.5;
            q+=swirl*.94;
            float roll=fbm3(q+.76*noise3(q.zxy+.4));
            float rift=fbm3(q.zxy*2.7+roll*2.1);
            float seam=lobes(q*7.65+rift*1.82);
            float fine=fbm3(q.yzx*14.+seam*2.3);
            float filigree=noise3(q*26.+3.*swirl+fine);
            vec3 coals=(p-vec3(19.,88.,119.)*tt)*.175;
            vec3 fold=coals+vec3(swirl.x,swirl.z,swirl.y)*2.1;
            float roil=fbm3(fold+fbm3(fold.zxy*.81)*1.8);
            float froth=lobes(fold.yzx*6.3+2.7*roil);
            vec3 plumePos=(p-vec3(26.,83.,42.)*tt)*.046+flow*1.12;
            float cloud=lobes(plumePos+.66*swirl);
            float pad=fbm3(plumePos*1.62+cloud*.64);
            float plume=.61*pad+.39*roll+.24*(rift-.5)+.13*(seam-.5)+.085*(fine-.5)+.045*(filigree-.5);
            plume=mix(plume,.44*roil+.24*pad+.32*cloud+.23*(froth-.44)+.11*(fine-.5),.59*age);
            plume+=.29*(cloud-.45)+.11*(roil-.51);
            float gleam=smoothstep(.28,.76,plume+.012+.21*flow.y+.13*(cloud-.5));
            ember=mix(ember,gleam,max(nearSkin*.91,.78*age));
          }
          ember=mix(.12+.88*ember,.09+.91*ember,age);
          ember=clamp(ember+(.26-.2*age)*(f.y-.59),.17,1.);
          float bright=mix(.27,1.19,limb)*(.73+.52*curtain);
          vec3 rim=mix(vec3(1.,.61,.28),vec3(1.,.29,.061),age);
          vec3 gas=mix(rim,vec3(1.,.91,.73),ember*ember);
          gas*=bright*(.109+4.32*pow(ember,2.92))*(.47+.84*power);
          gas*=mix(vec3(.64,.226,.075),vec3(1.18,.97,.76),smoothstep(.29,.91,ember));
          float facet=fbm3(n*68.+vec3(.0,-1.,.4)*uTau*16.+vec3(2.*ridge));
          float blaze=smoothstep(.34,.79,.53*f.y+.47*facet+.16*(vein-.5));
          gas*=mix(mix(vec3(.21,.105,.032),vec3(1.68,1.38,.95),blaze),vec3(1.),age*.76);
          gas+=vec3(.71,.34,.113)*(1.-smoothstep(.051,.136,uTau))*(.36+.98*blaze);
          float rolling=fbm3(p*.091+2.2*ridge+vec3(1.,-11.,3.)*uTau);
          vec3 coalCoord=p*.181+vec3(2.,-17.,.6)*uTau+1.24*rolling;
          float churn=lobes(coalCoord+2.*noise3(coalCoord.yzx*1.36));
          float froth=smoothstep(.31,.71,.48*churn+.27*facet+.25*rolling+.28*(ember-.55));
          gas*=mix(vec3(1.),mix(vec3(.115,.05,.023),vec3(1.57,1.41,1.24),froth),age);
          gas*=mix(vec3(1.),mix(vec3(.31,.17,.061),vec3(1.59,1.25,1.12),
                    smoothstep(.334,.704,.61*rolling+.39*facet)),age*.91);
          float scatter=age*(1.-smoothstep(.073,.94,gas.r));
          float transmitted=(.52+.48*facet)*(.74+.26*rip)*smoothstep(.18,.72,limb);
          gas+=vec3(.83,.53,.26)*transmitted*scatter*(.61+.53*churn);
          gas+=scatter*vec3(.49,.218,.088)*(.61+.72*churn+.47*rolling+1.23*smoothstep(.35,.68,.51*facet+.49*churn));
          vec3 lobep=(p-vec3(3.,39.,12.)*uTau)*.079;
          float knuckle=lobes(lobep+.91*rolling+.44*churn);
          float folds=smoothstep(.32,.68,.44*knuckle+.33*rolling+.23*churn+.12*(facet-.5));
          float block=age*(1.-smoothstep(.28,.92,bank))*(1.-folds);
          gas*=mix(vec3(1.),vec3(.41,.235,.141),block);
          gas+=vec3(.092,.048,.009)*smoothstep(.31,.64,knuckle)*block;
          float skinWarm=smoothstep(.074,.131,uTau)*(1.-smoothstep(.211,.261,uTau));
          float saturated=smoothstep(.16,.54,(gas.r-gas.g)/max(.001,gas.r));
          gas.gb+=gas.r*vec2(.145,.076)*skinWarm*saturated;
          vec3 dust=vec3(.036,.024,.022)+vec3(.61,.20,.044)*pow(max(0.,1.-bank),2.);
          dust*=.31+1.24*rip;
          vec3 skin=mix(gas,dust,min(.89,bank));
          fire=mix(vec3(8.7,9.,9.2)*(.19+uLight)*(.81+.3*f.y),skin,smoothstep(.002,.021,uTau));
        }
        float open=1.-cover*smoothstep(deckHeight-32.,deckHeight+36.,p.y);
        float gain=trans*(1.-stepT)*open;
        sum+=gain*fire;
        seen+=gain*t; weight+=gain;
        trans*=mix(1.,stepT,open);
        if(trans<.015) break;
        t+=stride;
      }
    } else if(uTau>2.0 && uBall.w>1.) {
      valleyPlume(rd,sceneT,jitter,lamp,power,false,cover,sum,trans,seen,weight);
    }
  }

  float afterFade=smoothstep(3.5,9.0,uTau);
  if(uAfter>0. && afterFade>.001) {
    afterwind(rd,sceneT,jitter,sum,trans,seen,weight);
  }

  // Airborne ash dims the ground smoothly as aftermath develops.
  if(uAfter>0. && afterFade>.001) {
    bool land=sceneT<9000.;
    vec2 at=(uCamPos+rd*min(sceneT,6000.)).xz;
    float soot=land ? fbm3(vec3(at*.012,4.)) : .5;
    float agl=uCamPos.y-valleyAt(uCamPos.xz).r;
    float lowAir=1.-smoothstep(80.,360.,agl);
    float highFade=1.-smoothstep(1000.,2600.,uCamPos.y);
    float ash=(land ? (1.-exp(-sceneT*.00038))*mix(.38,1.,lowAir)*highFade
                    : mix(.72,.22,smoothstep(0.,.35,rd.y))*lowAir)*afterFade;
    vec3 toStem=normalize(vec3(uBall.x,max(340.,uCloud.z),uBall.z)-uCamPos);
    float near_=pow(max(0.,dot(rd,toStem)),12.)*exp(-max(0.,rd.y)*3.5);
    sum+=trans*ash*(vec3(.026,.034,.049)*(.74+.54*soot)+vec3(.026,.017,.012)*near_);
    float kept=mix(1.,(1.-ash)*(land ? mix(.84,.56+.41*smoothstep(.34,.66,soot),lowAir) : mix(1.,.55,lowAir)),afterFade);
    // What is left of the forest still smoulders in discrete broken coal pockets.
    if(land) {
      vec3 patchAt=vec3(at.x*.014,at.y*.009,11.);
      float pocket=fbm3(patchAt+noise3(patchAt*1.7)*.8);
      float coal=noise3(vec3(at*.25,1.))*.44+noise3(vec3(at*.08,14.))*.56;
      float embersAt=fbm3(vec3(at*.017,11.3))+.22*(noise3(vec3(at*.045,7.6))-.5);
      float ember=smoothstep(.54,.82,coal+.29*(pocket-.54))*smoothstep(.58,.80,embersAt);
      float flicker=noise3(vec3(at*.16,uTau*.33));
      sum+=trans*(1.-ash)*afterFade*smoothstep(110.,258.,sceneT)*vec3(.34,.072,.014)*
           (pow(ember,1.5)*(.06+.42*flicker*flicker))*(1.-smoothstep(380.,1100.,sceneT));
    }
    trans*=kept;
  }

  // Haze in the valley, weaker in front of a nearby silhouette.
  float range=distance(uCamPos,uBall.xyz);
  float edge=acos(clamp(dot(rd,(uBall.xyz-uCamPos)/range),-1.,1.))
            -asin(clamp(uBall.w/range,0.,1.));
  float depth=1.-exp(-min(sceneT,1400.)*.0011);
  sum+=trans*lamp*mix(vec3(.81,.89,.97),vec3(.42,.39,.38),uRidge)*depth*.18*(1.-afterFade)*(1.-.8*uAway)*exp(-max(0.,edge)*3.4);
  if (uRidge<.5 && uAfter<.5) {
    // Scatter into the sky beyond the irregular limb, keeping near silhouettes.
    if(uTau>.0 && uTau<.10) {
      float haze=(1.-smoothstep(.036,.10,uTau))*smoothstep(.0,.012,uTau)*(1.-uAway);
      float scatter=exp(-abs(edge)*4.7)*(.6+.7*fbm3(rd*8.));
      sum+=haze*depth*scatter*vec3(.73,.65,.56)*(.22+.78*trans);
    }
    // The lens is in the luminous outer folds before the mean radius arrives.
    float swallowed=smoothstep(-6.,76.,uShock-range);
    float powder=1.-smoothstep(-.108,.085,rd.y+.085*(fbm3(rd*8.+uTau*9.)-.5));
    float debris=smoothstep(1.7,23.,sceneT)*swallowed*mix(.68+.32*powder,.08+.56*powder,uAway);
    float occlude=1.-exp(-debris*(3.52+1.27*fbm3(rd*8.+uTau*9.)));
    sum+=trans*occlude*mix(vec3(.103,.078,.060),vec3(.068,.063,.065),uAway)*(.65+.88*fbm3(rd*14.-vec3(1.,5.,8.)*uTau*4.));
    trans*=1.-occlude;
  }
  if(uAfter<.5) {
    float gap=range-uBall.w;
    // The reverse camera sees backscatter in the powder, then the lens is lost.
    float engulf=1.-smoothstep(3.,16.,gap);
    if(uAway>0. && gap<32.) {
      float haze=1.-smoothstep(1.,32.,gap);
      float billow=fbm3(rd*7.3+vec3(.3,1.7,-6.)*uTau*3.);
      float low=1.-smoothstep(-.108,.085,rd.y+.085*(fbm3(rd*8.+uTau*9.)-.5));
      sum+=uAway*low*haze*haze*(.065+.68*(1.-trans)+.48*billow*billow)*vec3(1.45,1.06,.69);
      engulf=mix(engulf,1.-smoothstep(-2.,12.,gap+(billow-.5)*8.),uAway);
    }
    // White for the instant the fire arrives, then glowing folds, so that a
    // lens inside still sees the gas move and can tell that it is flying.
    vec3 inside=vec3(13.,12.,10.);
    if(engulf>0.) {
      vec3 folds=rd*2.1+uCamPos*.0085+vec3(.2,-1.5,.35)*uTau;
      folds+=1.3*(vec3(noise3(folds),noise3(folds.yzx+5.),noise3(folds.zxy-3.))-.5);
      float churn=.54*fbm3(folds*1.7)+.32*lobes(folds*3.3+uTau)+.14*lobes(folds*7.2-uTau*1.4);
      vec3 gas=mix(vec3(.24,.045,.008),vec3(2.9,1.45,.42),smoothstep(.24,.72,churn))*(.45+.65*uLight);
      inside=mix(inside,gas,1.-smoothstep(-95.,-6.,gap));
    }
    sum=mix(sum,inside,engulf);
    trans*=1.-engulf;
  }
  // Ground-level dust cloud around the ruins swap (t=3.5s). High cameras stay clear
  // above the valley floor so the rising fireball and mushroom cloud stay visible.
  if(uTau>1. && uTau<10.) {
    vec3 flow=rd*3.1+uCamPos*.011+vec3(.16,-.28,.08)*uTau;
    float dust=fbm3(flow)+.28*fbm3(flow*3.2);
    float agl=uCamPos.y-valleyAt(uCamPos.xz).r;
    float lowCam=1.-smoothstep(40.,145.,agl);
    float groundMask=0.;
    if(sceneT<9000.) {
      vec3 hitP=uCamPos+rd*sceneT;
      groundMask=(1.-smoothstep(95.,260.,hitP.y))*smoothstep(10.,140.,sceneT)*trans;
    }
    float mask=max(lowCam,groundMask*.92);
    float startT=mix(1.,2.2,1.-lowCam);
    float endT=mix(7.2,5.0,1.-lowCam);
    float cover=mask*smoothstep(startT,3.2,uTau)*(1.-smoothstep(3.8,endT+1.6*dust,uTau));
    float lift=smoothstep(-.25,.55,rd.y);
    vec3 haze=mix(vec3(.33,.24,.18),vec3(.056,.052,.054),smoothstep(1.,6.,uTau));
    haze=mix(haze,haze*vec3(.88,.94,1.12),lift*.45);
    sum=mix(sum,haze*(.45+dust),cover);
    trans*=1.-cover;
  }
  fragColor=vec4(min(sum,vec3(48.)),trans);
  fireDistance=weight>.02 ? seen/weight : 0.;
}

// ---- Above the clouds -----------------------------------------------------
float seaTop(vec2 xz) {
  float swell=noise3(vec3(xz*.0019,4.))*.7+noise3(vec3(xz*.0047,8.))*.3;
  float hills=lobes(vec3(xz*.0088,11.));
  float r=distance(xz,uBall.xz);
  float sector=swell-.50;
  float ring=(r-uShock+410.*sector)/(260.+.028*uShock);
  float push=exp(-ring*ring)-.5*exp(-.58*(ring+2.25)*(ring+2.25));
  float rim=(r-uHole+910.*sector)/540.;
  float roll=sin(rim*1.7+uTau*.34+hills*5.);
  return 210.+520.*swell+250.*hills+46.*push*smoothstep(300.,1450.,uShock)
        +(62.+31.*roll+66.*sector)*exp(-.46*rim*rim)*smoothstep(320.,1700.,uHole);
}

// Rolling ring of fire. With a zero ring radius it is a sphere.
float cap(vec3 p,out vec2 turn,out vec2 s) {
  vec3 rel=p-vec3(uBall.x,uCloud.z,uBall.z);
  float r=length(rel.xz);
  turn=rel.xz/max(1.,r);
  s=vec2(r-uCloud.x,rel.y);
  float flat_=length(vec2(max(0.,r-uCloud.x),rel.y*(rel.y>0. ? .96 : mix(1.,1.42,smoothstep(3.,12.,uTau)))));
  // A dimple under the crown separates it from the stem.
  float dimple=uCloud.y*.42*(1.-smoothstep(0.,uCloud.x*.95+1.,r))*(1.-smoothstep(-.8,.1,rel.y/uCloud.y))
              *smoothstep(0.,500.,uCloud.x);
  return flat_-uCloud.y+dimple;
}

struct Smoke { float d; float fold; float part; }; // part: 0 crown, 1 stem, 2 skirt
// Detail turns with the ring. Two phases overlap, so it never winds up.
vec3 rolled(vec2 turn,vec2 s,float phase,float index) {
  float angle=(phase-.5)*1.3;
  vec2 back=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*s;
  float r=uCloud.x+back.x;
  vec3 q=vec3(turn.x*r,back.y,turn.y*r)/uCloud.y*13.+index*vec3(17.,31.,9.);
  return q+2.6*vec3(noise3(q*.36),noise3(q*.36+20.),noise3(q*.36+40.));
}

Smoke column(vec3 p) {
  vec2 turn,ring;
  float d=cap(p,turn,ring);
  float amp=uCloud.y*.30;
  Smoke s=Smoke(d,0.,0.);
  if(d<amp*1.1) {
    float roll=uCloud.w/1.3;
    float big=0., mid=0., fine=0.;
    for(int i=0;i<2;i++) {
      float at=roll+.5*float(i), phase=fract(at);
      float w=1.-abs(2.*phase-1.);
      vec3 q=rolled(turn,ring,phase,floor(at)*2.+float(i));
      big+=w*lobes(q); mid+=w*lobes(q*2.3+19.); fine+=w*lobes(q*5.9+41.);
    }
    s.fold=1.-(.50*big+.32*mid+.18*fine);
    s.d=d-amp*(1.35*big+.52*mid+.20*fine-.98);
  }
  float r=distance(p.xz,uBall.xz);
  if(uGlow.y>.01) {
    float u=clamp(p.y/uCloud.z,0.,1.);
    float width=uGlow.y*(300.+820.*u*u*u+1000.*exp(-p.y*.0014));
    float body=max(r-width,p.y-uCloud.z);
    if(body<270.) {
      vec2 turn=(p.xz-uBall.xz)/max(r,1.);
      vec3 w=vec3((p.xz-uBall.xz)*.0135,p.y*.0082-uTau*.42);
      w+=1.8*vec3(noise3(w*.5),noise3(w*.5+30.),0.);
      w.xy+=turn.yx*vec2(1.,-1.)*uTau*.10;
      float n=.62*lobes(w)+.38*lobes(w*2.9+7.);
      body-=250.*(1.5*n-.72);
      if(body<s.d) s=Smoke(body,1.-n,1.);
    } else if(body<s.d) s.d=body;
  }
  if(uGlow.z>.01 && r<uHole+900.) {
    float spread=uGlow.z*3100.;
    float h=(120.+430.*exp(-r*.0011))*(1.-smoothstep(spread*.62,spread*1.08,r))*uGlow.z;
    vec3 w=vec3(p.xz*.0125,p.y*.017)-vec3((p.xz-uBall.xz)/max(r,1.)*uTau*.10,0.);
    float n=lobes(w);
    float body=(p.y-h*(.52+.95*n))*.7;
    if(body<s.d) s=Smoke(body,1.-n,2.);
  }
  return s;
}

// Smooth polynomial min returning (distance, blendFactor 0=a .. 1=b).
vec2 sminBlend(float a,float b,float k) {
  float h=clamp(.5+.5*(a-b)/k,0.,1.);
  return vec2(mix(a,b,h)-k*h*(1.-h),h);
}

// Rolled toroidal coordinates in dimensionless radius units (matches wall()'s
// rel/R space when uCloud.x==0 and roll angle==0 for seamless morphing).
vec3 rolledCauliflower(vec2 turn,vec2 s,float phase,float index) {
  float angle=(phase-.5)*1.35;
  float ca=cos(angle), sa=sin(angle);
  vec2 back=mat2(ca,-sa,sa,ca)*s;
  float r=uCloud.x+back.x;
  vec3 u=vec3(turn.x*r,back.y,turn.y*r)/max(150.,uCloud.y);
  const mat3 rot=mat3(.36,.48,-.80,-.80,.60,0.,.48,.64,.60);
  vec3 q=rot*u*16.+index*vec3(17.3,31.7,9.1);
  vec3 w=vec3(noise3(q*.35),noise3(q*.35+19.7),noise3(q*.35+41.3))-.5;
  return q+2.35*w;
}

// Unified 3D rising mushroom cloud SDF: morphs seamlessly from wall() sphere
// into a high-detail rolling toroidal cauliflower cap + wide turbulent suction
// stem + roaring radial base-surge dust collar hugging the valley floor.
Smoke valleyColumn(vec3 p,float morph,out vec2 wallHit,out float skirtMix) {
  wallHit=vec2(1e6,.5);
  skirtMix=0.;
  vec3 capCenter=vec3(uBall.x,uCloud.z,uBall.z);
  vec3 rel=p-capCenter;
  float rr=length(rel.xz);
  vec2 turn=rel.xz/max(1.,rr);
  vec2 ring=vec2(rr-uCloud.x,rel.y);
  float topFlat=mix(1.,.86,smoothstep(5.,18.,uTau));
  // Early underside lift exposes stem by t=9.5s; mature cap rounds organically into funnel neck.
  float botFlat=mix(1.,mix(1.82,1.46,smoothstep(14.,38.,uTau)),smoothstep(3.2,9.8,uTau));
  float flat_=length(vec2(max(0.,rr-uCloud.x),rel.y*(rel.y>0. ? topFlat : botFlat)));
  // Smooth C-infinity overshooting central convective dome + gentle turret billows
  // so the wide late-stage anvil crown rises organically with no plateau or axial cusp.
  float domeR=rr/max(1.,uCloud.x*.74);
  float crownDome=uCloud.y*.30*smoothstep(0.,680.,uCloud.x)
                 *exp(-domeR*domeR)
                 *smoothstep(-.15,.38,rel.y/max(1.,uCloud.y));
  float crownTurret=uCloud.y*.085*smoothstep(200.,1200.,uCloud.x)
                   *(lobes(vec3(p.xz*.00046,uCloud.w*.15+3.1))-.45)
                   *smoothstep(.08,.55,rel.y/max(1.,uCloud.y));
  float dimple=uCloud.y*.42*(1.-smoothstep(0.,uCloud.x*.95+1.,rr))
              *(1.-smoothstep(-.8,.1,rel.y/max(1.,uCloud.y)))
              *smoothstep(0.,360.,uCloud.x);
  float d=flat_-uCloud.y-crownDome-crownTurret+dimple;
  float amp=uCloud.y*mix(.155,.188,smoothstep(1.5,14.,uTau));
  float capD=d, capFold=.5;
  if(morph<.999) {
    wallHit=wall(p,0.);
  }
  if(morph>.001) {
    if(d<amp*1.15) {
      float roll=uCloud.w/1.35;
      float big=0., mid=0., fine=0.;
      for(int i=0;i<2;i++) {
        float at=roll+.5*float(i), phase=fract(at);
        float w=1.-abs(2.*phase-1.);
        vec3 q=rolledCauliflower(turn,ring,phase,floor(at)*2.+float(i));
        float b=lobes(q);
        float m=lobes(q*2.15+19.+.9*(b-.5));
        float f=lobes(q*4.7+41.+1.5*m);
        big+=w*b; mid+=w*m; fine+=w*f;
      }
      // Strictly envelope-bounded cauliflower displacement: zero detached floating specks.
      float lift=.68*(big-.46)+.24*(mid-.46)*smoothstep(.26,.70,big)+.08*(fine-.46)*smoothstep(.36,.76,big);
      capD=d-amp*clamp(lift*2.05,-.74,.76);
      capFold=clamp(1.-(.42*big+.35*mid+.23*fine),0.,1.);
    }
  }
  if(morph<.999) {
    capD=mix(wallHit.x,capD,morph);
    capFold=mix(wallHit.y,capFold,morph);
  }
  // Wide turbulent suction stem builds before lift-off (t=2.4..6.2s) with a sweeping
  // funnel neck smoothly fused into the cap underside (zero T-junction / pinch).
  float stemActive=smoothstep(2.4,6.2,uTau);
  float stemD=1e6, stemFold=.5;
  if(stemActive>.01 && p.y<uCloud.z+uCloud.y*.16) {
    float up=max(0.,p.y);
    float mature=smoothstep(6.,28.,uTau);
    float hCap=max(420.,uCloud.z);
    float u=clamp(up/hCap,0.,1.);
    float waist=mix(360.,245.,mature);
    float baseFlare=mix(265.,225.,mature)*exp(-up*.0044);
    float topFlare=(400.+.48*uCloud.x)*pow(u,1.75);
    float width=(waist+baseFlare+topFlare)*mix(.58,1.,stemActive);
    float stemTop=uCloud.z-uCloud.y*mix(.01,.06,mature);
    float body=max(rr-width,p.y-stemTop);
    if(body<260.) {
      float swirlRate=.07*uTau;
      float cs=cos(swirlRate), sn=sin(swirlRate);
      vec2 xzRel=p.xz-uBall.xz;
      vec2 xzSpin=vec2(cs*xzRel.x-sn*xzRel.y,sn*xzRel.x+cs*xzRel.y);
      float baseCurl=1.+.28*exp(-up*.005);
      vec3 sw=vec3(xzSpin*(.022*baseCurl),up*.014-uTau*.72);
      vec3 sWarp=vec3(noise3(sw*.65),noise3(sw*.65+23.1),noise3(sw*.65+47.3))-.5;
      vec3 q=sw+1.85*sWarp;
      float sBig=lobes(q);
      float sMid=lobes(q*2.25+11.3+1.1*(sBig-.5));
      float sFine=fbm3(q*4.8+27.1+1.4*sMid);
      float sDisp=.62*(sBig-.46)+.28*(sMid-.46)*smoothstep(.18,.65,sBig)+.10*(sFine-.48)*smoothstep(.28,.72,sBig);
      float sAmp=mix(148.,126.,mature)*(.85+.34*exp(-up*.0052));
      stemD=body-sAmp*clamp(sDisp*1.98,-.76,.80);
      stemFold=clamp(1.-(.42*sBig+.36*sMid+.22*sFine),0.,1.);
    } else {
      stemD=body;
    }
  }
  vec2 joined=sminBlend(capD,stemD,340.);
  float fold=mix(capFold,stemFold,joined.y);
  float part=joined.y;

  // Ragged turbulent volcanic base-surge collar hugging the valley floor around the stem foot
  // (bounded <=470 m and subsiding gently at late t>35s so the ruins at r=721 m frame column + peaks!).
  float skirtActive=smoothstep(2.6,7.0,uTau)*(1.-.55*smoothstep(34.,56.,uTau));
  if(skirtActive>.01 && p.y<420.) {
    float surgeR=mix(390.,470.,smoothstep(3.0,26.,uTau))*mix(.72,1.,skirtActive);
    if(rr<surgeR+220.) {
      float groundY=valleyAt(p.xz).r;
      float agl=p.y-groundY;
      float radialU=clamp(rr/max(1.,surgeR),0.,1.5);
      // Curling dark ash/dust roll around stem foot, breaking up into ragged lobes near edge.
      float crestH=(98.+62.*exp(-pow((radialU-.60)/.30,2.)))*(1.-smoothstep(.68,1.08,radialU))*skirtActive;
      float rawSkirt=max(agl-crestH,rr-surgeR);
      if(rawSkirt<180.) {
        vec3 skQ=vec3((p.xz-uBall.xz)*.026-turn*uTau*.62,agl*.032);
        vec3 skW=vec3(noise3(skQ*.75),noise3(skQ*.75+17.1),noise3(skQ*.75+33.7))-.5;
        vec3 sq=skQ+1.85*skW;
        float kBig=lobes(sq);
        float kMid=lobes(sq*2.35+9.4+1.1*(kBig-.5));
        float kFine=fbm3(sq*5.2+21.3+1.3*kMid);
        float kDisp=.62*(kBig-.46)+.28*(kMid-.46)*smoothstep(.24,.68,kBig)+.10*(kFine-.48)*smoothstep(.34,.74,kBig);
        float skirtD=rawSkirt-(105.+28.*(1.-radialU))*clamp(kDisp*2.05,-.76,.80);
        float skirtFold=clamp(1.-(.42*kBig+.36*kMid+.22*kFine),0.,1.);
        vec2 skJoin=sminBlend(joined.x,skirtD,120.);
        joined.x=skJoin.x;
        fold=mix(fold,skirtFold,skJoin.y);
        skirtMix=skJoin.y;
      }
    }
  }
  return Smoke(joined.x,fold,part);
}

void valleyPlume(vec3 rd,float sceneT,float jitter,vec3 lamp,float power,bool withDeck,float cover,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  float morph=smoothstep(2.0,5.2,uTau);
  float reach=max(uCloud.x+uCloud.y*1.45,max(uBall.w*1.22,920.));
  vec2 oc=uCamPos.xz-uBall.xz;
  float qa=dot(rd.xz,rd.xz), qb=dot(oc,rd.xz), qc=dot(oc,oc)-reach*reach;
  vec2 cl=vec2(1e9,-1e9);
  if(qa>1e-6) {
    float h=qb*qb-qa*qc;
    if(h>0.) {
      float sq=sqrt(h);
      cl=vec2(max(0.,(-qb-sq)/qa),min(sceneT,(-qb+sq)/qa));
    }
  } else if(qc<0.) {
    cl=vec2(0.,min(sceneT,22000.));
  }
  float capCeil=max(uCloud.z+uCloud.y*1.82,uBall.y+uBall.w*1.25);
  if(cl.y>cl.x && abs(rd.y)>1e-5) {
    float ty0=(-120.-uCamPos.y)/rd.y, ty1=(capCeil-uCamPos.y)/rd.y;
    cl.x=max(cl.x,min(ty0,ty1));
    cl.y=min(cl.y,max(ty0,ty1));
  }
  cl.y=min(cl.y,min(sceneT,22000.));
  bool hasCloud=cl.y>cl.x;

  float da=1e9, db=-1e9;
  if(withDeck) {
    if(abs(rd.y)>.004) {
      float t0=(deckLow-uCamPos.y)/rd.y, t1=(deckTop-uCamPos.y)/rd.y;
      da=max(0.,min(t0,t1)); db=min(min(max(t0,t1),9000.),sceneT);
    } else if(uCamPos.y>=deckLow && uCamPos.y<=deckTop) {
      da=0.; db=min(9000.,sceneT);
    }
  }
  bool hasDeck=db>da;
  if(!hasCloud && !hasDeck) return;

  const vec3 moon=normalize(vec3(-.62,.50,-.30));
  const vec3 cool=vec3(.95,1.14,1.45);
  vec3 capCenter=vec3(uBall.x,uCloud.z,uBall.z);
  vec3 core=vec3(uBall.x,uCloud.z-uCloud.y*.15,uBall.z);
  float fireLight=max(uLight,.78*uGlow.x);
  vec3 warmLamp=mix(vec3(1.,.36,.08),vec3(1.,.84,.54),smoothstep(.10,.85,fireLight));
  float least=max(1.4,min(uCloud.y*.0040,6.0));
  // Higher deck step density eliminates grainy right-edge cloud noise on t=3.5..5.5s.
  float pace=hasDeck ? clamp((db-da)/72.,5.,26.) : 1e9;
  float camElevDeck=smoothstep(120.,260.,uCamPos.y);
  float t=min(hasCloud ? cl.x : 1e9,hasDeck ? da : 1e9);
  float end=max(hasCloud ? cl.y : 0.,hasDeck ? db : 0.);
  t+=jitter*(hasDeck && t==da ? pace : least);

  for(int i=0;i<232 && t<end;i++) {
    bool inCloud=hasCloud && t>=cl.x && t<cl.y;
    bool inDeck=hasDeck && t>=da && t<db;
    if(!inCloud && !inDeck) {
      t=(hasCloud && t<cl.x) ? cl.x+jitter*least : (hasDeck && t<da) ? da+jitter*pace : end;
      continue;
    }
    vec3 p=uCamPos+rd*t;
    float stride=inDeck ? pace*(1.+t*.00010) : 1e9;
    float sFire=0., sCloud=0., detail=8.;
    Smoke s=Smoke(1e6,.5,0.);
    vec2 wallHit=vec2(1e6,.5);
    float skirtMix=0.;
    float closeErode=1.;
    if(inCloud) {
      s=valleyColumn(p,morph,wallHit,skirtMix);
      if(s.d>0.) {
        float stepK=s.d<460. ? .24 : .48;
        stride=min(stride,max(least,s.d*stepK));
      } else {
        float baseDetail=clamp(t*.0085,1.8,mix(12.,20.,smoothstep(6000.,16000.,t)));
        detail=mix(baseDetail,clamp(t*.0080,1.6,12.),max(s.part,skirtMix));
        // Tight interior stride eliminates subtle slice banding inside deep anvil shadow pockets.
        stride=min(stride,max(least*.32,detail*.28));
        float shellDepth=smoothstep(0.,detail*2.5,-s.d);
        float closeAmt=1.-smoothstep(900.,2600.,t);
        if(closeAmt>.01 && morph>.2 && -s.d<detail*3.2) {
          const mat3 rotW=mat3(.36,.48,-.80,-.80,.60,0.,.48,.64,.60);
          vec3 wp=rotW*(p*.034+vec3(0.,-uTau*.55,0.));
          wp+=1.35*(vec3(noise3(wp*.45),noise3(wp*.45+13.7),noise3(wp*.45+29.3))-.5);
          float wisp=lobes(wp)*.58+fbm3(wp*2.35+vec3(3.,-uTau*.7,7.))*.42;
          closeErode=mix(1.,smoothstep(.16,.76,wisp+.44*shellDepth),closeAmt*(1.-shellDepth*.68));
        }
        sFire=(1.95/detail)*shellDepth*closeErode;
      }
      if(t+stride>cl.y && t<cl.y) stride=max(least,cl.y-t+.01);
    } else if(hasCloud && t<cl.x) {
      stride=min(stride,cl.x-t+.01);
    }
    vec3 c=vec3(0.);
    if(inDeck) {
      // Clear out out-of-focus foreground cloud pillows near elevated overlook lenses (t=3.5..5.5s).
      float nearClear=mix(1.,smoothstep(620.,1280.,t),camElevDeck);
      if(nearClear>.002) {
        c=deckBody(p,1.-smoothstep(1500.,4200.,t));
        float down=1.-smoothstep(-.45,-.05,rd.y);
        float valleyFill=mix(.27+.73*smoothstep(.0,.63,abs(p.x)/1320.),.75+.25*smoothstep(.0,.63,abs(p.x)/1320.),down);
        sCloud=c.x*.0024*nearClear*mix(1.,4.0,down)*smoothstep(.27,.70,noise3(vec3(p.xz*.00096,3.))+.14*c.x)*valleyFill;
      }
    }
    float sigma=sFire+sCloud;
    if(sigma>1e-5) {
      float stepT=exp(-sigma*stride);
      vec3 light=vec3(0.);
      if(sFire>0.) {
        vec3 plumeRad=vec3(0.);
        if(morph>.001) {
          float probe=max(detail*2.4,14.);
          vec2 dummy; float dummySk;
          // 2-scale moon shadow probes carve deep dark canyons between bright moonlit cumulus crests!
          Smoke leeMoon=valleyColumn(p+moon*probe,morph,dummy,dummySk);
          Smoke leeMoonFar=valleyColumn(p+moon*(probe*3.6),morph,dummy,dummySk);
          float moonNear=clamp(.5+(leeMoon.d-s.d)/(probe*1.65),0.,1.);
          float moonFar=clamp(.5+(leeMoonFar.d-s.d)/(probe*4.8),0.,1.);
          float moonShade=clamp(moonNear*(.38+.62*moonFar),0.,1.);
          vec3 toCore=normalize(core-p);
          Smoke leeCore=valleyColumn(p+toCore*probe,morph,dummy,dummySk);
          float coreShade=clamp(.5+(leeCore.d-s.d)/(probe*1.65),0.,1.);
          float glowDistance=distance(p,core)/max(500.,uCloud.y);

          // Multi-scale crisp curl-filament micro-detail (replaces blurry lava-lamp foam).
          vec3 capU=(p-capCenter)/max(150.,uCloud.y);
          const mat3 rotM=mat3(.36,.48,-.80,-.80,.60,0.,.48,.64,.60);
          float micro1=fbm3(capU*36.+vec3(.11,-.65,.19)*uCloud.w*2.4+1.15*s.fold);
          float micro2=lobes(capU*82.+1.9*micro1+vec3(0.,-uCloud.w*4.2,0.));
          vec3 mp=rotM*(p*.046+vec3(.2,-.85,.1)*uTau)+1.45*micro1;
          float microSharp=fbm3(mp*1.65+1.1*micro2);
          float closeAmt=1.-smoothstep(1600.,5800.,t);
          float microWorld=closeAmt>.01 ? fbm3(mp) : microSharp;
          float fineFold=clamp(s.fold*.50+(1.-micro1)*.20+(1.-micro2)*.14+(1.-microSharp)*.10+(1.-microWorld)*.06,0.,1.);
          moonShade=clamp(moonShade+.26*(microSharp-.5)+.16*(microWorld-.5)*closeAmt,0.,1.);
          coreShade=clamp(coreShade+.24*(microSharp-.5)+.14*(microWorld-.5)*closeAmt,0.,1.);

          // Cap radiance: blazing HDR white-gold incandescent fissures framed by pitch-dark
          // volcanic ash billows that cool into high-contrast moonlit silver-white cumulus.
          float v=(p.y-uCloud.z)/max(1.,uCloud.y);
          float topCool=smoothstep(-.32,.56,v);
          float crust=clamp(smoothstep(3.2,13.,uTau)*(.56+.44*topCool)+smoothstep(13.,32.,uTau)*.44,0.,1.);
          float fissure=smoothstep(.36,.88,fineFold);
          float hotSeam=pow(smoothstep(.52,.92,fineFold),1.65);
          float under=1.-smoothstep(-.22,.40,v+.65*(s.fold-.48));
          float neckAsh=exp(-distance(p.xz,uBall.xz)/max(340.,uCloud.x*.56+440.))
                       *(1.-smoothstep(-.62,.06,v))*smoothstep(7.,24.,uTau)*smoothstep(.24,.72,1.-fineFold);
          float open=mix(.56+.44*fissure,max(under*(.22+.78*fissure),pow(fissure,1.95)*.96),crust);
          open*=1.-.58*neckAsh;
          float heatDrive=uGlow.x*mix(1.18,1.34,smoothstep(3.5,14.,uTau));
          float hot=clamp(heatDrive*(.14+.86*pow(fissure,1.35)+.38*hotSeam)*open,0.,1.38);
          vec3 capRad=heatColor(hot)*(.32+1.05*hot*hot)*smoothstep(.02,.13,hot);

          float capRelief=clamp(1.-fineFold*1.18,0.,1.);
          float ridgeMask=smoothstep(.16,.76,capRelief);
          float coolAge=smoothstep(10.,44.,uTau);
          // Deep pitch-charcoal cooled soot crests for fierce blackbody dynamic range (no muddy caramel!)
          vec3 warmSmoke=mix(vec3(.24,.15,.10),vec3(.085,.075,.080),smoothstep(4.0,16.,uTau));
          vec3 coolSmoke=mix(vec3(.095,.115,.155),vec3(.78,.83,.92),smoothstep(-.18,.78,v));
          vec3 capDust=mix(warmSmoke,coolSmoke,coolAge);
          vec3 dir=normalize(p-capCenter);
          float limb=clamp(dot(dir,-rd),0.,1.);
          float rimScatter=pow(1.-limb,2.0);
          float selfLit=uGlow.x*(.14+.66*under+.24*rimScatter*under)*(.18+.82*smoothstep(.22,.84,s.fold));
          float billowSculpt=.10+.90*clamp(.64*coreShade+.36*moonShade,0.,1.);
          capRad+=capDust*warmLamp*selfLit*mix(1.75,.85,coolAge)*billowSculpt;
          // Deep canyon AO + dramatic silver-white polar moonlight key & backlit rim on mature anvil dome
          float capAo=.12+1.18*pow(capRelief,1.25)*(.45+.55*moonFar);
          float moonFwd=pow(max(0.,dot(rd,moon))*.5+.5,4.2);
          float rimMoon=(.42+1.25*moonFwd)*rimScatter*smoothstep(-.08,.62,v)*(.35+.65*moonShade);
          vec3 moonKey=mix(vec3(.20,.28,.44),vec3(.46,.56,.74),coolAge*smoothstep(-.1,.65,v));
          vec3 moonLit=moonKey*(.04+2.15*pow(moonShade,1.45)+1.35*rimMoon)
                      +vec3(.009,.015,.030)*(.28+.72*smoothstep(-.4,.8,v));
          capRad+=capDust*moonLit*capAo*(.36+.64*ridgeMask);

          // Stem radiance: rugged volcanic soot column top-lit by blazing cap belly.
          vec3 stemRad=capRad;
          if(s.part>.01) {
            vec3 stU=vec3((p.xz-uBall.xz)*.055,p.y*.042-uTau*2.1);
            float stStreak=fbm3(stU+1.3*s.fold);
            float stTuft=lobes(stU*2.1+1.6*stStreak);
            float stemMicro=clamp(s.fold*.55+(1.-stStreak)*.27+(1.-stTuft)*.18,0.,1.);
            float up=clamp(p.y/max(1.,uCloud.z),0.,1.);
            float stRelief=clamp(1.-stemMicro*1.12,0.,1.);
            float stAo=.14+1.08*stRelief*(.5+.5*moonFar);
            vec3 stAlbedo=mix(vec3(.14,.105,.092),vec3(.135,.148,.182),smoothstep(14.,50.,uTau));
            float neckUp=smoothstep(.32,.95,up);
            float capBounce=fireLight*(1.35+4.4*neckUp)/(1.+1.1*glowDistance*glowDistance);
            float capFace=pow(clamp(coreShade,0.,1.),1.25);
            stemRad=stAlbedo*warmLamp*capBounce*(.10+1.85*capFace)*stAo;
            stemRad+=stAlbedo*(vec3(.19,.27,.42)*(.06+1.55*pow(moonShade,1.25))+vec3(.009,.014,.026))*stAo;
            float stEmber=uGlow.x*pow(smoothstep(.40,.86,stemMicro),1.6)*(.28+1.05*neckUp)*(1.-smoothstep(24.,52.,uTau));
            stemRad+=heatColor(stEmber)*(.32+.58*stEmber)*smoothstep(.02,.15,stEmber);
            float footCool=mix(1.,.18,smoothstep(14.,52.,uTau));
            stemRad+=vec3(.085,.028,.007)*footCool*exp(-max(0.,p.y-12.)*.015)*pow(stRelief,1.4)*(.22+.78*moonShade);
          }

          float neckMix=smoothstep(uCloud.z-uCloud.y*.78,uCloud.z-uCloud.y*.08,p.y);
          float stemWeight=s.part*(1.-.85*neckMix);
          plumeRad=mix(capRad,stemRad,stemWeight);

          // Base-surge dust collar radiance: dark churning volcanic ash billows (matching stem soot,
          // never light beige) lit dramatically along upper rims by the cap belly and crater glow.
          if(skirtMix>.01) {
            float rFoot=distance(p.xz,uBall.xz);
            float skRelief=clamp(1.-fineFold*1.14,0.,1.);
            float skAo=.12+1.05*pow(skRelief,1.2)*(.48+.52*moonFar);
            vec3 skAlbedo=mix(vec3(.115,.095,.092),vec3(.135,.150,.188),smoothstep(14.,52.,uTau));
            float skCapLit=fireLight*2.1/(1.+pow(rFoot/950.,2.))*(.12+.88*pow(clamp(coreShade*.72+moonNear*.28,0.,1.),1.25));
            float skCrater=exp(-rFoot*.0022)*uGlow.x*1.15*(1.-smoothstep(20.,50.,uTau));
            vec3 skirtRad=skAlbedo*(warmLamp*skCapLit+vec3(.19,.27,.42)*(.06+1.45*pow(moonShade,1.3))+vec3(.009,.014,.026))*skAo;
            skirtRad+=vec3(.75,.22,.04)*skCrater*pow(clamp(fineFold,0.,1.),1.7)*skAo;
            plumeRad=mix(plumeRad,skirtRad,skirtMix);
          }

          float air=1.-exp(-t*.000042);
          plumeRad=mix(plumeRad,vec3(.024,.038,.066)+warmLamp*fireLight*.11,air);
        }
        if(morph<.999) {
          vec3 earlyRad=ridgeFireRadiance(p,rd,wallHit,power);
          plumeRad=mix(earlyRad,plumeRad,morph);
        }
        float occ=(!withDeck && cover>0.) ? 1.-cover*smoothstep(deckHeight-32.,deckHeight+36.,p.y) : 1.;
        light+=sFire*plumeRad*occ;
      }
      if(sCloud>0.) {
        vec3 from=vec3(uBall.x,max(uBall.y+uBall.w*.25,uCloud.z),uBall.z)-p;
        float away=length(from), gap=max(0.,away-uBall.w);
        vec3 toFire=from/max(1.,away);
        float veil=deckBody(p+toFire*24.,0.).x;
        float under=exp(-2.1*max(0.,c.y)), edge=exp(-1.9*veil-1.2*c.x);
        float forward=pow(max(0.,dot(rd,toFire)),6.);
        float reach=3.6*exp(-gap*.0046)+1.5*exp(-gap*.00110);
        vec3 warm=mix(vec3(1.,.50,.20),lamp/max(.001,uLight),exp(-gap*.0012));
        vec3 cloud=warm*fireLight*reach*(.10+.62*under*(.35+.65*edge)+1.25*edge*(.35+forward));
        cloud+=cool*(.012+.052*smoothstep(.1,1.,c.y)+.040*exp(-3.*c.x))+vec3(.020,.028,.042)*under*(1.-c.x);
        float haze=1.-exp(-pow(t*.00030,1.6));
        cloud=mix(cloud,vec3(.070,.115,.200)+lamp*.30*exp(-gap*.0012),haze);
        light+=sCloud*cloud;
      }
      float gain=trans*(1.-stepT);
      sum+=gain*light/sigma; seen+=gain*t; weight+=gain;
      trans*=stepT;
      if(trans<.015) break;
    }
    t+=stride;
  }
}

// The march stops at two percent. White fire must not leak through the rest.
float seen_(float a) { return max(0.,a-.06)/.94; }

void high(vec3 rd) {
  vec3 sum=vec3(0);
  float trans=1., seen=0., weight=0.;
  float jitter=ign(gl_FragCoord.xy,uFrame);
  const vec3 moon=normalize(vec3(-.62,.50,-.30));
  vec3 lamp=mix(vec3(1.,.30,.07),vec3(1.,.74,.44),smoothstep(.10,.85,uLight));
  vec3 core=vec3(uBall.x,uCloud.z,uBall.z);
  // The lamp outlives the thermal pulse as long as the crown glows.
  float fireLight=max(uLight,.62*uGlow.x);
  vec3 skyline=highSky(normalize(vec3(rd.x,.012,rd.z)));

  // Fire and smoke.
  vec3 top=vec3(uBall.x,0.,uBall.z);
  float reach=max(uCloud.x+uCloud.y*1.35,uGlow.z*3400.);
  vec2 oc=uCamPos.xz-top.xz;
  float qa=dot(rd.xz,rd.xz), qb=dot(oc,rd.xz), qc=dot(oc,oc)-reach*reach;
  float h=qb*qb-qa*qc;
  float fireT=1e9;
  vec4 fire=vec4(0,0,0,1);
  if(uBall.w>1. && ((qa>1e-6 && h>0.) || (qa<=1e-6 && qc<0.))) {
    float t=qa>1e-6 ? max(0.,(-qb-sqrt(h))/qa) : 0.;
    float end=qa>1e-6 ? (-qb+sqrt(h))/qa : 60000.;
    if(rd.y<-1e-5) end=min(end,(20.-uCamPos.y)/rd.y);
    float least=max(9.,uCloud.y*.012);
    t+=jitter*least;
    float mark=0., total=0.;
    for(int i=0;i<118 && t<end;i++) {
      vec3 p=uCamPos+rd*t;
      Smoke s=column(p);
      if(s.d>0.) { t+=max(least,s.d*.56); continue; }
      float soft=s.part<.5 ? uCloud.y*.030 : 42.;
      float stride=soft*.75;
      float stepT=exp(-stride*(1.5/soft)*smoothstep(0.,soft*1.6,-s.d));
      vec3 radiance;
      // Cheap relief: compare the distance a short way towards the moon.
      Smoke lee=column(p+moon*soft*3.2);
      float shade=clamp(.5+(lee.d-s.d)/(soft*5.2),0.,1.);
      float glowDistance=distance(p,core)/max(500.,uCloud.y);
      if(s.part<.5) {
        // The top cools into a dark crust first. The underside stays white-hot
        // and shows through cracks, as on the Castle Romeo film.
        float v=(p.y-uCloud.z)/uCloud.y;
        float under=1.-smoothstep(-.12,.42,v+1.15*(s.fold-.5));
        float crust=smoothstep(2.5,13.,uTau);
        float crack=smoothstep(.70,.90,s.fold)*.62;
        float open=mix(1.,max(under,crack),crust);
        float hot=min(1.15,uGlow.x*1.22)*mix(.42+.62*smoothstep(.20,.66,s.fold),.20+.92*smoothstep(.24,.72,s.fold),smoothstep(6.,22.,uTau)*uIce)*open;
        vec3 dust=mix(vec3(.24,.145,.105),vec3(.62,.62,.66),smoothstep(-.1,.85,(p.y-uCloud.z)/uCloud.y)*smoothstep(18.,60.,uTau));
        radiance=heatColor(hot)*(1.+2.2*hot*hot)*smoothstep(.02,.16,hot);
        radiance+=dust*(vec3(.17,.23,.36)*(.10+.95*shade)+vec3(.016,.021,.034));
      } else {
        float up=clamp(p.y/uCloud.z,0.,1.);
        radiance=vec3(.17,.118,.095)*(vec3(.16,.21,.32)*(.12+.85*shade)+vec3(.012,.015,.024));
        // The stem still carries heat up into the ring.
        float ember=uGlow.x*smoothstep(.30,.78,s.fold)*(s.part>1.5 ? .34 : .50+.42*up);
        radiance+=heatColor(ember)*1.3*smoothstep(.03,.2,ember);
        radiance+=vec3(.30,.20,.15)*lamp*fireLight*5.5/(1.+2.4*glowDistance*glowDistance);
      }
      float gain=fire.a*(1.-stepT);
      fire.rgb+=gain*radiance;
      mark+=gain*t; total+=gain;
      fire.a*=stepT;
      if(fire.a<.015) break;
      t+=stride;
    }
    if(total>.02) fireT=mark/total;
  }

  // The sea of cloud. Insert the fire at its own depth along the ray.
  bool placed=false;
  float seaT=1e9;
  vec4 sea=vec4(0,0,0,1);
  float seaStart=1e9, seaEnd=-1e9;
  if(abs(rd.y)>.0002) {
    float t0=(1620.-uCamPos.y)/rd.y, t1=(130.-uCamPos.y)/rd.y;
    seaStart=max(0.,min(t0,t1)); seaEnd=min(60000.,max(t0,t1));
  } else if(uCamPos.y>=130. && uCamPos.y<=1620.) { seaStart=0.; seaEnd=60000.; }
  if(seaEnd>seaStart) {
    float t=seaStart;
    float limit=seaEnd;
    float mark=0., total=0.;
    t+=jitter*50.;
    for(int i=0;i<120 && t<limit;i++) {
      if(!placed && t>fireT) { sea.rgb+=seen_(sea.a)*fire.rgb; sea.a*=fire.a; placed=true; }
      vec3 p=uCamPos+rd*t;
      float r=distance(p.xz,uBall.xz);
      float torn=noise3(vec3(p.x*.00075,p.y*.0014,p.z*.00075)+vec3(0.,0.,uTau*.02))*.68
                +noise3(vec3(p.x*.0024,p.y*.0038,p.z*.0024)+3.)*.32;
      float open=mix(1.,smoothstep(uHole-480.,uHole+480.,r+1050.*(torn-.5)),smoothstep(0.,500.,uHole));
      float height=seaTop(p.xz);
      float d=p.y-height;
      if(d>150.) { t+=max(22.,(d-130.)*.55); continue; }
      vec3 q=p*vec3(.021,.031,.021)+vec3(uTau*.05,0.,0.);
      float n=.56*lobes(q)+.30*lobes(q*2.6+5.)+.14*noise3(q*7.);
      float valley=abs(p.x-370.*sin(p.z*.0012)+650.*(torn-.5));
      float bank=mix(.38,1.,smoothstep(350.,1850.,valley))*smoothstep(.26,.64,torn+.45*(n-.5));
      float density=smoothstep(.0,1.,(-d+150.*(n-.42))/95.)*open*bank*smoothstep(215.,472.,p.y);
      float stride=mix(28.,50.,smoothstep(3000.,16000.,t))*(1.+t*.00005);
      if(density>.004) {
        float stepT=exp(-density*stride*.009);
        float deep=clamp(-d/210.,0.,1.);
        float lee=seaTop(p.xz+moon.xz*170.)+170.*moon.y/max(.2,length(moon.xz))*-1.;
        float shade=1.-.82*smoothstep(-60.,190.,lee-p.y);
        vec3 light=vec3(.150,.200,.310)*(.16+.95*n)*(1.-.72*deep)*shade+vec3(.011,.016,.030);
        // Before the ball breaks through, the cloud glows from within.
        vec3 from=vec3(uBall.x,max(uBall.y,uCloud.z),uBall.z)-p;
        float away=max(0.,length(from)-uBall.w);
        float inside=fireLight*(9.5*exp(-away*.0021)+.55*exp(-away*.00062))*(.42+.85*deep*(1.-.45*n));
        vec3 toFire=normalize(from);
        float facing=clamp((height-seaTop(p.xz+toFire.xz*190.)+190.*toFire.y)/210.+.30,0.,1.);
        float outside=fireLight*(5.2*exp(-away*.00062)+1.5*exp(-away*.00020))*facing*(.10+1.05*n);
        light+=lamp*(inside+outside);
        float haze=1.-exp(-pow(t*.000052,1.7));
        light=mix(light,skyline,haze);
        float gain=sea.a*(1.-stepT);
        sea.rgb+=gain*light;
        mark+=gain*t; total+=gain;
        sea.a*=stepT;
        if(sea.a<.02) break;
      }
      t+=stride;
    }
    if(total>.02) seaT=mark/total;
    if(!placed) { sea.rgb+=seen_(sea.a)*fire.rgb; sea.a*=fire.a; placed=true; }
    // The dark valley floor where the clouds have gone.
    if(rd.y<-.0001 && sea.a>.01) {
      vec3 p=uCamPos+rd*((60.-uCamPos.y)/rd.y);
      float away=distance(p,vec3(uBall.x,max(uBall.y,uCloud.z*.5),uBall.z));
      float grain=fbm3(vec3(p.xz*.016,2.));
      vec3 floorColor=vec3(.014,.020,.033)*(.6+grain)+vec3(.24,.21,.20)*lamp*uLight*2.*exp(-away*.00042)*(.4+grain);
      float embers=smoothstep(.56,.74,fbm3(vec3(p.xz*.06,5.)))*exp(-distance(p.xz,uBall.xz)*.00046);
      floorColor+=vec3(.9,.17,.025)*embers*smoothstep(6.,24.,uTau)*.42;
      sea.rgb+=sea.a*mix(floorColor,skyline,1.-exp(-pow(length(p-uCamPos)*.000052,1.7)));
      sea.a=0.;
    }
  }

  if(!placed) { sea.rgb+=seen_(sea.a)*fire.rgb; sea.a*=fire.a; }
  sum=sea.rgb;
  trans=sea.a;

  // Brief shreds of condensation break apart above the torn cloud deck.
  float damp=smoothstep(2.8,5.6,uTau)*(1.-smoothstep(10.,19.,uTau));
  if(damp>.01) {
    vec4 front=vec4(0,0,0,1), back=vec4(0,0,0,1);
    float shell=6600.*(1.-exp(-uShock*1.05/6600.));
    float solid=min(fireT,seaT);
    for(int k=0;k<4;k++) {
      int i=uCamPos.y+rd.y*9000.>uCamPos.y ? k : 3-k;
      float level=i==0 ? 1720. : i==1 ? 2650. : i==2 ? 3420. : 4050.;
      float outer=sqrt(max(0.,shell*shell-level*level))*(i==1 ? .80 : 1.);
      if(outer<200.) continue;
      float thick=(i==0 ? 210. : i==1 ? 170. : 125.)*smoothstep(200.,1500.,outer)*mix(1.,.55,uIce);
      // The rising ball drills through, then the centre warms and clears.
      float inner=max(0.,uTau-9.-float(i)*1.5)*115.;
      float crown=1.-smoothstep(.75,1.15,abs(level-uCloud.z)/max(1.,uCloud.y));
      inner=max(inner,crown*(uCloud.x+uCloud.y)*.65);
      if(abs(rd.y)<1e-5) continue;
      float a=(level-thick-uCamPos.y)/rd.y, b=(level+thick-uCamPos.y)/rd.y;
      if(a>b) { float c=a; a=b; b=c; }
      vec2 middle=uBall.xz+vec2(sin(float(i)*2.4+.6),cos(float(i)*1.7))*outer*.055;
      vec2 oc=uCamPos.xz-middle;
      float qa=dot(rd.xz,rd.xz), qb=dot(oc,rd.xz), qc=dot(oc,oc)-outer*outer;
      if(qa>1e-6) {
        float qh=qb*qb-qa*qc;
        if(qh<=0.) continue;
        a=max(max(a,0.),(-qb-sqrt(qh))/qa); b=min(b,(-qb+sqrt(qh))/qa);
      } else {
        if(qc>=0.) continue;
        a=max(a,0.);
      }
      if(b<=a) continue;
      float stride=(b-a)/14.;
      for(int n=0;n<14;n++) {
        float t=a+(float(n)+jitter)*stride;
        vec3 p=uCamPos+rd*t;
        vec2 flat_=p.xz-middle;
        float r=length(flat_);
        // Uneven air: a ragged rim, thin streaks and a slightly bent sheet.
        vec2 way=flat_/max(1.,r);
        float ragged=noise3(vec3(way*2.1,float(i)*5.+2.))*.7+noise3(vec3(way*7.,float(i)*3.+9.))*.3;
        float u=r/(outer*(.71+.28*ragged));
        p.y+=198.*(noise3(vec3(flat_*.00052,float(i)*4.+1.))-.5);
        float streak=noise3(vec3(flat_*vec2(.0016,.0062),float(i)*9.));
        float grain=fbm3(vec3(flat_*.0011,float(i)*7.+uTau*.02));
        float lens=thick*sqrt(max(0.,1.-u*u))*(.45+.95*grain);
        float body=smoothstep(0.,.45,1.-abs(p.y-level)/max(1.,lens));
        body*=smoothstep(inner*.72,inner*1.25+1.,r+500.*(grain-.5))*(1.-smoothstep(.80,1.,u));
        // Cold air holds little water: veils of ice with the sky between them.
        float comb=noise3(vec3(way*9.+grain*1.5,r*.0042+float(i)*3.));
        body*=mix(.45+.85*streak*(.4+grain),smoothstep(.44,.84,.55*comb+.45*streak)*.48,uIce);
        body*=smoothstep(.39,.65,grain)*smoothstep(.15,.43,u);
        if(body<.003) continue;
        float stepT=exp(-body*damp*stride*.0022);
        vec3 from=core-p;
        float away=length(from);
        float gap=max(0.,away-uCloud.y);
        // Light comes from the ball, so the side that faces it is bright.
        float side=.55+.45*clamp((from.y/max(1.,away))*sign(level-p.y+1e-3)*-1.6+.4,-1.,1.);
        vec3 light=lamp*fireLight*(15.*exp(-gap*.00095)+2.2*exp(-gap*.00030))*side*mix(vec3(1.),vec3(.80,.95,1.22),uIce)+vec3(.030,.041,.066);
        float gain=1.-stepT;
        if(t<solid) { front.rgb+=front.a*gain*light; front.a*=stepT; }
        else { back.rgb+=back.a*gain*light; back.a*=stepT; }
      }
    }
    sum=front.rgb+front.a*(sum+trans*back.rgb);
    trans*=front.a*back.a;
  }

  // Scattered light in the clear air between the lens and the fire.
  float range=distance(uCamPos,core);
  float turned=acos(clamp(dot(rd,(core-uCamPos)/range),-1.,1.)), wide=asin(clamp(uCloud.y/range,0.,1.));
  float edge=max(0.,turned-wide);
  // Fades from the middle, so cloud in front of the ball shows no outline.
  float veil=seaT<fireT ? mix(.75,.30,uIce)*exp(-turned*turned/(wide*wide+.0001)*.6)+.25 : 1.;
  sum+=lamp*fireLight*veil*(1.05*exp(-edge*13.)+.22*exp(-edge*4.2)+.05*exp(-edge*1.5));
  // Ionized air near the cloud glows violet for a while.
  sum+=fire.a*vec3(.030,.012,.076)*exp(-edge*7.)*smoothstep(0.,.10,edge)*smoothstep(3.,10.,uTau)*(1.-smoothstep(26.,62.,uTau));
  fragColor=vec4(min(sum,vec3(48.)),trans);
  fireDistance=min(fireT,seaT)<1e8 ? min(min(fireT,seaT),60000.) : 0.;
}

void main() {
  float depth=texture(uSceneDepth,vUv).r;
  vec4 end=uInvViewProj*vec4(vUv*2.-1.,depth*2.-1.,1.);
  vec3 ray=end.xyz/end.w-uCamPos;
  float sceneT=depth>=.99999 ? 1e6 : length(ray);
  vec3 rd=normalize(ray);
  if(uAbove) {
    high(rd);
    if(vUv.x<uSmokeEdge) fragColor.rgb=vec3(dot(fragColor.rgb,vec3(.2126,.7152,.0722)));
  } else {
    if(vUv.x<uPlumeEdge) { fragColor=vec4(0.,0.,0.,1.); fireDistance=0.; return; }
    // Between the road and the overlook both drawings are made and mixed.
    vec4 mixed=vec4(0.); float reach=0., away=awayFrom(rd);
    for(int k=0;k<2;k++) {
      float share=k==0 ? 1.-uHigh : uHigh;
      if(share<=0.) continue;
      uRidge=float(k); uTear=max(uRidge*uTorn,uHole*smoothstep(.8,2.5,uTau)); uAway=k==0 ? away : 0.;
      road(rd,sceneT);
      mixed+=share*fragColor; reach+=share*fireDistance;
    }
    fragColor=mixed; fireDistance=reach;
  }
}
`;

export class FireVolumes extends VolumetricSystem {
  constructor(gl) {
    super(gl, SKY_FS, FIRE_FS);
    this.locations = new Map();
  }

  bind(prog, cam) {
    const gl = this.gl, s = this.state;
    if (!this.locations.has(prog)) this.locations.set(prog, new Map());
    const names = this.locations.get(prog);
    const at = name => {
      if (!names.has(name)) names.set(name, gl.getUniformLocation(prog, name));
      return names.get(name);
    };
    gl.useProgram(prog);
    gl.uniformMatrix4fv(at("uInvViewProj"), false, cam.invViewProj);
    gl.uniform3fv(at("uCamPos"), cam.pos);
    gl.uniform1i(at("uAbove"), s.above);
    gl.uniform4fv(at("uBall"), s.ball);
    gl.uniform1f(at("uTau"), s.tau);
    gl.uniform1f(at("uLight"), s.light);
    gl.uniform1f(at("uTorn"), s.tear);
    gl.uniform1f(at("uBehind"), s.behind);
    gl.uniform1f(at("uHigh"), s.ridge);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_3D, this.noiseTex);
    gl.uniform1i(at("uNoise"), 4);
    return at;
  }

  renderSky(cam, ws) {
    const gl = this.gl;
    const at = this.bind(this.skyProg, cam);
    gl.uniform1f(at("uDrift"), ws.t);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  renderVolumetrics(cam, ws, bricks, depth, ground, bounds, grove, valley, camWaveT, hdr, w, h, quality = 1, edges = null) {
    const gl = this.gl, s = this.state;
    const plume = edges?.plume ?? 0;
    if (plume !== this.prevPlume) { this.lastTime = -999; this.prevPlume = plume; }
    // Converge temporally while paused/still so IGN raymarch dither integrates to zero noise.
    const still = quality <= 1 && this.lastTime > -900 && s.tau === this.lastTau && cam.viewProj.every((v, i) => v === this.lastView[i]);
    if (!still) this.stillFrames = 0;
    this.lastTau = s.tau;
    this.lastView.set(cam.viewProj);
    if (still && this.stillFrames >= 18) return this.composite(hdr, w, h, depth, plume);
    this.frameIdx++;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.rawFbo);
    gl.viewport(0, 0, this.halfW, this.halfH);
    const at = this.bind(this.rayProg, cam);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.uniform1i(at("uSceneDepth"), 0);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D,ground);
    gl.uniform1i(at("uGround"),2);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D,grove);
    gl.uniform1i(at("uCanopy"),5);
    gl.uniform4f(at("uGroundBounds"),bounds.minX,bounds.minZ,bounds.maxX-bounds.minX,bounds.maxZ-bounds.minZ);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D,this.horizon);
    gl.uniform1i(at("uHorizon"),3);
    gl.uniform4fv(at("uHeatBounds"),heatBounds);
    gl.uniform2fv(at("uHeat"),s.heat ?? [0,0]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, valley);
    gl.uniform1i(at("uValley"), 1);
    gl.uniform2f(at("uDisc"), 0, 1);
    gl.uniform1f(at("uShock"), s.shock);
    gl.uniform1f(at("uDebrisRadius"),s.debris ?? 0);
    gl.uniform1f(at("uSnow"), s.snow);
    gl.uniform1f(at("uAfter"), s.after);
    gl.uniform1f(at("uSmokeEdge"), s.smokeEdge ?? 0);
    gl.uniform1f(at("uPlumeEdge"), plume);
    gl.uniform1f(at("uIce"), s.ice);
    gl.uniform4fv(at("uCloud"), s.cloud);
    gl.uniform3fv(at("uGlow"), s.glow);
    gl.uniform1f(at("uHole"), s.hole);
    gl.uniform1i(at("uFrame"), this.frameIdx);
    gl.uniform4fv(at("uHearth[0]"), this.hearth);
    if (s.carrier) {
      gl.uniform3fv(at("uRig"),s.carrier.pos);
      gl.uniform3fv(at("uForward"),s.carrier.forward);
      gl.uniform2f(at("uBeams"),s.carrier.leftHeadlight,s.carrier.rightHeadlight);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (still) this.stillFrames++;
    const full = { width: this.halfW, height: this.halfH };
    this.resolve(cam, ws.t, full, quality, false, hdr, w, h, depth, s.heat ? .68 - .34*s.ridge : .34, plume);
  }
}
