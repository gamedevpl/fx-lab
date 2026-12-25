// Pass 5 HDR Post-Processing:
// - 4-level Kawase HDR Bloom pyramid (gives nuclear flash, magma crevices, APC headlights & sparks real cinema halation!)
// - Authentic Blender/Troy Sobotka AgX Filmic Tonemapping (preserves fiery orange-gold highlights without ugly neon clipping!)
// - Physical auto-exposure iris, subtle shockwave pressure refraction at impact, and micro film grain.

import { frontOrigin } from "./terrain.js";
import { heatPulse, heatBounds } from "./thermal.js";
import { compileProgram, THERMAL_VISIBILITY } from "./shaders.js";

function smoothPulse(age) {
  return age > 0 && age < .17 ? Math.sin(Math.PI * age / .17) * Math.exp(-age*9) : 0;
}

const FULLSCREEN_VS = /* glsl */ `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

const BLOOM_PREFILTER_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uHdrTex;
uniform float uThreshold;
out vec4 fragColor;

void main() {
  vec2 tx = 1.0 / vec2(textureSize(uHdrTex, 0));
  vec3 c = (
    texture(uHdrTex, vUv + vec2(-0.5, -0.5) * tx).rgb +
    texture(uHdrTex, vUv + vec2( 0.5, -0.5) * tx).rgb +
    texture(uHdrTex, vUv + vec2(-0.5,  0.5) * tx).rgb +
    texture(uHdrTex, vUv + vec2( 0.5,  0.5) * tx).rgb
  ) * 0.25;
  // Soft Karis clamp against single-pixel firefly spikes
  c = min(c, vec3(32.0));
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float soft = clamp((lum - uThreshold + 0.35) / 0.70, 0.0, 1.0);
  float contrib = max(lum - uThreshold, 0.0) + soft * soft * 0.18;
  fragColor = vec4(c * (contrib / max(lum, 1e-4)), 1.0);
}
`;

const BLOOM_BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSrcTex;
uniform vec2 uOffset;
out vec4 fragColor;

void main() {
  vec2 tx = uOffset / vec2(textureSize(uSrcTex, 0));
  vec3 c = texture(uSrcTex, vUv).rgb * 0.28;
  c += texture(uSrcTex, vUv + vec2( tx.x,  tx.y)).rgb * 0.18;
  c += texture(uSrcTex, vUv + vec2(-tx.x,  tx.y)).rgb * 0.18;
  c += texture(uSrcTex, vUv + vec2( tx.x, -tx.y)).rgb * 0.18;
  c += texture(uSrcTex, vUv + vec2(-tx.x, -tx.y)).rgb * 0.18;
  fragColor = vec4(c, 1.0);
}
`;

const COMPOSITE_AGX_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;

uniform sampler2D uHdrTex;
uniform sampler2D uBloom0;
uniform sampler2D uBloom1;
uniform sampler2D uBloom2;
uniform float uExposure;
uniform float uBurn; // longer exposure for land lit from behind the viewer
uniform vec2 uFireAt;
uniform float uTime;
uniform mat4 uInvViewProj;
uniform mat4 uViewProj;
uniform vec3 uEye;
uniform float uShimmer;
${THERMAL_VISIBILITY}
uniform float uFlash1;
uniform float uFlash2;
uniform vec3 uSource;
uniform float uAspect;
uniform highp sampler2D uDepth;
uniform vec2 uClip; // 1/near, 1/far
uniform vec2 uLens; // focus distance and aperture in pixels at 1080p
uniform float uFilm;
uniform float uLayers;
uniform highp sampler2D uAir;
uniform float uAirStart;
uniform float uLensStart;
uniform vec4 uPressure; // xyz origin, w radius
uniform float uShockRefract;

out vec4 fragColor;

// Authentic AgX Filmic Tonemapper (Inset matrix -> Log2 sigmoid -> Outset matrix)
vec3 agxDefaultContrastApprox(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return + 15.5     * x4 * x2
         - 40.14    * x4 * x
         + 31.96    * x4
         - 6.868    * x2 * x
         + 0.4298   * x2
         + 0.1191   * x
         - 0.00232;
}

vec3 agxTonemap(vec3 val) {
  const mat3 agx_mat = mat3(
    0.842479062253094,  0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772,  0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104
  );
  const mat3 agx_mat_inv = mat3(
     1.19687900512017,   -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368,  1.15190312990417,   -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433,  1.15107367264116
  );
  const float min_ev = -12.47393;
  const float max_ev =   4.026069;

  val = max(val, vec3(1e-6));
  val = agx_mat * val;
  val = clamp(log2(val), min_ev, max_ev);
  val = (val - min_ev) / (max_ev - min_ev);
  val = agxDefaultContrastApprox(val);
  val = agx_mat_inv * val;
  // Punchy cinema AgX look (rich dark polar shadows + vibrant fiery orange-gold highlights!)
  vec3 luma = vec3(dot(val, vec3(0.2126, 0.7152, 0.0722)));
  val = mix(luma, val, 1.18);
  // Subtle filmic toe contrast for deep polar twilight blacks (AgX curve already outputs sRGB display gamma!)
  val = clamp(val, 0.0, 1.0);
  val = pow(val, vec3(1.12));
  return clamp(val, 0.0, 1.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// HDR alpha retains the opaque surface gloss through smoke and sparks.
// Only add a local reflection when a sample crosses visible geometry.
// Integrate cosine-weighted visibility along each projected normal slice.
// Reconstruct positions directly so a free camera can change focal length.
vec3 visibleSurface(vec2 uv) {
  vec4 f=uInvViewProj*vec4(uv*2.-1.,textureLod(uDepth,uv,0.).x*2.-1.,1.);
  return f.xyz/f.w;
}
float arc(float a,float c,float s){
  return .25*(c*(1.-cos(2.*a))+s*(2.*a-sin(2.*a)));
}
vec3 skyVisibility(vec3 hdr,vec2 uv,vec3 p,vec3 normal,float depth){
  vec3 eye=normalize(uEye-p), n=normalize(normal);
  if(dot(n,eye)<0.)n=-n;
  vec2 texel=1./vec2(textureSize(uDepth,0));
  float reach=min(.74,.32+.016*depth);
  float span=clamp(reach/depth*float(textureSize(uDepth,0).y),5.,54.);
  float light=0.;
  vec3 bounce=vec3(0.);
  int count=uLayers>1.?5:3;
  float weight=1./float(count);
  for(int i=0;i<5;i++){
    if(i>=count)break;
    float angle=(float(i)+.29)*3.14159265*weight;
    vec2 d=vec2(cos(angle),sin(angle));
    vec4 farPoint=uInvViewProj*vec4((uv+d*texel*6.)*2.-1.,.98,1.);
    vec3 incline=farPoint.xyz/farPoint.w-uEye;
    vec3 tangent=normalize(incline-eye*dot(incline,eye));
    float vx=max(.00001,dot(eye,n)),vy=dot(tangent,n);
    float theta=atan(vy,vx);
    float projection=length(vec2(vx,vy));
    vec2 horizon=vec2(-1.);
    for(int k=0;k<2;k++){
      float side=float(k)*2.-1.;
      float unblocked=cos(1.57079633+theta*side);
      horizon[k]=unblocked;
      float past=0.;
      for(int j=0;j<4;j++) {
        float stepSize=vec4(.038,.148,.42,1.)[j];
        vec2 q=uv+round(d*max(1.4,span*stepSize))*texel*side;
        if(any(lessThanEqual(q,vec2(0)))||any(greaterThanEqual(q,vec2(1))))break;
        vec3 r=visibleSurface(q)-p;
        float len=length(r);
        vec3 ray=r/max(len,.00001);
        float falloff=(1.-smoothstep(.20*reach,1.35*reach,len))*smoothstep(.0008,.005,len);
        float candidate=dot(eye,ray)-.046;
        float block=max(0.,candidate-unblocked)*falloff;
        // Thin moving silhouettes contribute only a fraction of a solid wall.
        horizon[k]=max(horizon[k],unblocked+block*(.76+.24*smoothstep(.0,.13,past)));
        past=block;
        if(j==2 && falloff>0.){
          vec3 receiver=min(vec3(1.),sqrt(max(hdr,vec3(0.)))*1.6);
          bounce+=min(textureLod(uHdrTex,q,0.).rgb,vec3(1.8))*receiver*
                  max(0.,dot(n,ray))*falloff;
        }
      }
    }
    vec2 h=acos(clamp(horizon,vec2(-1.),vec2(1.)));
    float cs=vx/projection,sn=vy/projection;
    light+=projection*(arc(-h.x,cs,sn)+arc(h.y,cs,sn));
  }
  float occ=clamp(1.-light*weight,0.,.84);
  float opaque=1.-smoothstep(.49,3.,dot(hdr,vec3(.21,.72,.07)));
  return hdr*(1.-opaque*occ*.83)+bounce*(.087*weight)*opaque;
}
vec3 localReflection(vec3 wp, vec3 N, vec3 incoming, float strength) {
  vec3 ray=reflect(incoming,N);
  float last=-.01;
  for(int j=1;j<=20;j++) {
    float stepLength=.056*float(j*j);
    vec4 clip=uViewProj*vec4(wp+ray*stepLength,1.);
    if(clip.w<=0.) break;
    vec2 p=clip.xy/clip.w*.5+.5;
    float edge=max(abs(p.x-.5),abs(p.y-.5));
    if(edge>=.5) break;
    float delta=clip.w-1./mix(uClip.x,uClip.y,textureLod(uDepth,p,0.).r);
    if(last<0. && delta>=0. && delta<.08+.085*float(j)) {
      float attenuation=(1.-smoothstep(.40,.5,edge))*(1.-smoothstep(11.,23.,stepLength));
      attenuation*=1.-smoothstep(.026,.08+.085*float(j),delta);
      vec2 texel=1./vec2(textureSize(uHdrTex,0));
      vec3 light=textureLod(uHdrTex,p,0.).rgb*.5;
      light+=.25*(textureLod(uHdrTex,p+texel,0.).rgb+textureLod(uHdrTex,p-texel,0.).rgb);
      float fresnel=pow(1.-clamp(abs(dot(incoming,N)),0.,1.),3.);
      return min(light,vec3(3.))*strength*(.20+.80*fresnel)*attenuation;
    }
    last=delta;
  }
  return vec3(0.);
}

void main() {
  vec2 uv = vUv;
  if (uv.x < uLensStart) {
    // Fixed exposure before the lens, bloom and final grade.
    fragColor = vec4(pow(clamp(texture(uHdrTex, uv).rgb, 0.0, 1.0), vec3(1.0/2.2)), 1.0);
    return;
  }
  // Intersect the view ray with rising air in the clearing. Restrict
  // distortion to the low layer, including the air above the ridge.
  if (uShimmer > 0.001) {
    vec4 farPoint = uInvViewProj*vec4(uv*2.0-1.0,1.0,1.0);
    vec3 ray = normalize(farPoint.xyz/farPoint.w-uEye);
    float z = 1.0/mix(uClip.x,uClip.y,texture(uDepth,uv).r);
    float travel = min(z,clamp(dot(vec3(-4,23.5,-39)-uEye,ray),0.0,46.0));
    vec3 sampleAt = uEye+ray*travel;
    vec2 p = sampleAt.xz;
    float roof = 1.0-smoothstep(3.0,8.0,length(p-vec2(-13.8,-38.5)));
    float layer = 1.0-smoothstep(0.7,3.8,abs(sampleAt.y-22.9-4.9*roof));
    layer *= 1.0-smoothstep(12.0,26.0,abs(p.x));
    layer *= 1.0-smoothstep(25.0,42.0,abs(p.y+39.0));
    float grove=smoothstep(3.,7.,abs(p.x))*(1.-smoothstep(14.,25.,abs(p.x)));
    grove*=smoothstep(21.,27.,sampleAt.y)*(1.-smoothstep(35.,45.,sampleAt.y));
    grove*=1.-smoothstep(12.,34.,abs(p.y+39.));
    layer=max(layer,grove);
    float flow = sampleAt.y*5.2-uTime*4.2 + sin(p.x*3.4+uTime*2.4);
    vec2 warp = sin(p*6.4 + flow) + 0.46*sin(p.yx*14.1+flow*2.11);
    // The shimmer breaks up across the cold stripes cast at flash time.
    float lit = flashVisibility(sampleAt-vec3(0,0.76,0));
    vec2 wisps = sin(p.yx*3.2+flow*.67+warp*.74);
    warp+=sin(p*vec2(23.,12.)+sampleAt.y*11.-uTime*7.5+wisps*1.5)*.43;
    uv += (warp+.44*wisps)*vec2(.00146,.00276)*uShimmer*
          layer*smoothstep(4.0,22.0,travel)*(.32+.68*lit);
  }
  // Refraction is strongest at a grazing angle. Clip the light path at
  // the first surface so a distant front cannot warp a nearby roof.
  if (uPressure.w > 1.) {
    vec4 end = uInvViewProj * vec4(uv*2.-1., texture(uDepth,uv).r*2.-1., 1.);
    vec3 travel = end.xyz/end.w - uEye;
    float len = max(.001,length(travel));
    vec3 ray = travel/len;
    vec3 eye = uEye-uPressure.xyz;
    float nearest = clamp(-dot(eye,ray),0.,len);
    vec3 normal = eye+nearest*ray;
    float radius = length(normal);
    normal /= max(.001,radius);
    float width = clamp(.008*uPressure.w,1.3,4.8);
    float edge = (radius-uPressure.w)/width;
    float pulse = exp(-edge*edge)*smoothstep(1.,16.,nearest);
    vec2 axis = (uViewProj*vec4(normal,0.)).xy;
    float grazing = 1.-abs(dot(ray,normal));
    vec2 shift = axis * (.00068 + .0013*grazing) * pulse;
    shift += vec2(.00039,.00117)*uShockRefract*sin(vec2(88.,123.)*(uTime-uEye.z*.001));
    uv = clamp(uv+shift,vec2(uLensStart,.0001),vec2(.9999));
  }
  vec3 hdr = texture(uHdrTex,uv).rgb;

  vec3 bloom = texture(uBloom0, uv).rgb * 0.36
             + texture(uBloom1, uv).rgb * 0.42
             + texture(uBloom2, uv).rgb * 0.34;

  // Bright airborne scatter behind foreground silhouettes, with a much
  // weaker lens veil. Off-axis views retain the bounce on the snow.
  vec2 offset = (uv - uSource.xy) * vec2(uAspect, 1.0);
  float glare = 0.0;
  if (uSource.z > 0.0 && (uFlash1 + uFlash2) > 0.001) {
    float r = length(offset);
    float eyeDepth = 1.0 / mix(uClip.x, uClip.y, texture(uDepth,uv).r);
    float scatter = smoothstep(0.0, 0.73, eyeDepth / max(uSource.z, 1.0));
    float onset = smoothstep(0.0, 0.057, uTime - 2.8);
    float pulse = uFlash1 * 1.74 + uFlash2 * exp(-max(uTime - 3.26, 0.0) * 1.64) * 0.65;
    float corona = exp(-r * mix(10.0, 6.1, onset)) + 2.0 * exp(-r * 27.0);
    float streak = exp(-abs(offset.y) * 130.0 - abs(offset.x) * 4.7);
    vec3 temp = mix(vec3(1.0,0.75,0.46),vec3(.975,1.,1.05), min(1.0, 2.7*uFlash1));
    float incident = (0.32 + 12.0 * scatter) * corona + 0.54*streak;
    // Halation moves with the source. Detail returns at the edges first.
    float veil = exp(-r*r * 1.86);
    // The bloom contracts towards the source as the foreground comes back.
    // Wide scattering comes from the lens, light on snow comes from the scene.
    float field = 1.0-smoothstep(0.52,1.32,length((uSource.xy-0.5)*vec2(uAspect,1.0)));
    float persistence = smoothstep(0.0,0.038,uTime-2.8)*exp(-max(0.0,uTime-2.99)*3.95);
    glare = pulse*veil + field*persistence*(1.9+0.38*veil);
    hdr += field*persistence*vec3(3.15,3.21,3.33)*(0.58+0.42*scatter);
    hdr += temp * veil * (1.13 * uFlash1 + 0.14 * uFlash2) * (0.32 + scatter);
    hdr += temp * pulse * incident * 4.6;
    hdr *= 1.0 + uFlash1*1.65*field;
  }

  {
    // Reconstruct eye-space depth from the same projection used for the scene.
    vec2 pixel = 1.0 / vec2(textureSize(uDepth, 0));
    float invZ = mix(uClip.x, uClip.y, texture(uDepth, uv).r);
    float z = 1.0 / invZ;
    vec4 wp=uInvViewProj*vec4(uv*2.-1.,texture(uDepth,uv).r*2.-1.,1.);
    vec3 surface=wp.xyz/wp.w;
    vec3 normal=cross(dFdx(surface),dFdy(surface));
    float gloss=1.-texture(uHdrTex,uv).a;
    // The volume buffer stores remaining transmittance in alpha. Contact
    // shading and reflections belong to surfaces, never to the veil in front.
    float transmission=uv.x>=uAirStart ? textureLod(uAir,uv,0.).a : 1.;
    float surfaceWeight=smoothstep(.04,.90,transmission);
    vec3 inAir=hdr;
    if(surfaceWeight>0. && gloss>.03 && z<60. && dot(normal,normal)>1e-14) {
      hdr+=localReflection(surface,normalize(normal),normalize(surface-uEye),gloss*(1.-smoothstep(35.,60.,z)));
    }
    float coc = uFilm>.5 ? min(6.0, abs(invZ * uLens.x - 1.0) * uLens.y*.76) : 0.;
    // Nearby geometry needs soft contact under tires, eaves, needles and debris.
    vec2 d = vec2(0.788, 0.616);
    mat2 spin = mat2(-0.73737, 0.67549, -0.67549, -0.73737);
    if (surfaceWeight > 0. && z < 260.0) {
      float nearW = (uLayers > .5 && dot(normal, normal) > 1e-14) ? (1. - smoothstep(34., 55., z)) : 0.;
      vec3 nearHdr = nearW > 0.001 ? skyVisibility(hdr, uv, surface, normal, z) : hdr;
      float farW = (1. - nearW) * (1.0 - smoothstep(170.0, 260.0, z));
      vec3 farHdr = hdr;
      if (farW > 0.001) {
        float ao = 0.0;
        float radius = clamp(0.78 / z, 0.002, 0.055);
        for (int i = 0; i < 12; ++i) {
          float r = sqrt((float(i) + 0.5) / 12.0);
          vec2 delta = d * radius * r * vec2(1./uAspect, 1.0);
          float a = z - 1.0 / mix(uClip.x, uClip.y, texture(uDepth, uv + delta).r);
          float b = z - 1.0 / mix(uClip.x, uClip.y, texture(uDepth, uv - delta).r);
          float span = radius * z * r;
          float endpoints = a * inversesqrt(a*a + span*span) + b * inversesqrt(b*b + span*span);
          ao += max(0.0, endpoints - 0.06) * (1.0 - smoothstep(0.5, 3.0, max(abs(a), abs(b))));
          d = spin * d;
        }
        farHdr *= exp(-ao * 0.093 * farW);
      }
      hdr = mix(farHdr, nearHdr, nearW);
    }
    hdr=mix(inAir,hdr,surfaceWeight);
    coc*=surfaceWeight;
    if (coc > 0.7 && uShockRefract < 0.25) {
      vec3 sum = hdr;
      float weight = 1.0;
      for (int i = 0; i < 20; ++i) {
        vec2 q = uv + d * coc * sqrt((float(i) + 0.5) / 20.0) * pixel * (1.0 / 1080.0 / pixel.y);
        float sampleZ = mix(uClip.x, uClip.y, texture(uDepth, q).r);
        float w = 1.0 - smoothstep(0.04, 0.30, (sampleZ - invZ) * z);
        sum += texture(uHdrTex, q).rgb * w;
        weight += w;
        d = spin * d;
      }
      hdr = mix(hdr, sum / weight, smoothstep(0.7, 2.4, coc) * (1.0 - smoothstep(0.0,0.25,uShockRefract)));
    }
  }

  vec3 halo=bloom*mix(vec3(.23),vec3(.256,.223,.207),uFilm);
  float open=1.;
  if(uBurn>1.001) {
    // Camera-wide auto-exposure follows where the lens points, never splitting one frame left-to-right.
    vec4 centerPoint=uInvViewProj*vec4(0.,0.,1.,1.);
    vec3 look=normalize(centerPoint.xyz/centerPoint.w-uEye);
    vec2 toFire=uFireAt-uEye.xz;
    open=pow(uBurn,smoothstep(-.15,.65,-dot(look.xz,toFire)/(length(toFire)+40.)));
  }
  vec3 col = (hdr + halo) * uExposure * open;
  col = agxTonemap(col);

  // Subtle natural cinema lens vignette
  vec2 vigUv = uv * 2.0 - 1.0;
  float vig = 1.0 - dot(vigUv * vec2(0.42, 0.55), vigUv * vec2(0.42, 0.55)) * 0.40;
  col *= mix(clamp(vig, 0.62, 1.0), 1.0, min(glare, 1.0));
  vec3 glareTint = mix(vec3(1.,.98,.93),vec3(.989,.998,1.),smoothstep(.04,.72,uFlash1));
  col = mix(col,glareTint,1.0-exp(-0.88*glare));

  // Triangular-PDF micro dither + 35mm film grain (completely eliminates 8-bit polar sky banding!)
  vec2 gSeed = gl_FragCoord.xy + fract(uTime * 17.3) * 100.0;
  float triDither = (hash12(gSeed) + hash12(gSeed + vec2(71.3, 37.9)) - 1.0);
  float grain = triDither * mix(.010,.015,uFilm);
  col = clamp(col + grain, 0.0, 1.0);

  // Note: AgX sigmoid polynomial already encodes display sRGB transfer — NO double pow(1/2.2)!
  fragColor = vec4(col, 1.0);
}
`;

export class PostProcessor {
  constructor(gl) {
    this.gl = gl;
    this.prefilterProg = compileProgram(gl, FULLSCREEN_VS, BLOOM_PREFILTER_FS, "bloomPre");
    this.blurProg = compileProgram(gl, FULLSCREEN_VS, BLOOM_BLUR_FS, "bloomBlur");
    this.compProg = compileProgram(gl, FULLSCREEN_VS, COMPOSITE_AGX_FS, "postAgx");
    this.emptyVao = gl.createVertexArray();

    this.w = 0; this.h = 0;
    this.levels = [];
    this.vramBytes = 0;
  }

  resize(fullW, fullH) {
    if (fullW === this.w && fullH === this.h) return;
    const gl = this.gl;
    this.w = fullW; this.h = fullH;
    for (const lv of this.levels) {
      gl.deleteTexture(lv.texA); gl.deleteFramebuffer(lv.fboA);
      gl.deleteTexture(lv.texB); gl.deleteFramebuffer(lv.fboB);
    }
    this.levels = [];
    let lw = Math.max(32, Math.floor(fullW / 2));
    let lh = Math.max(32, Math.floor(fullH / 2));
    let vram = 0;

    const makeRT = (w, h) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      vram += w * h * 8;
      return { tex, fbo };
    };

    for (let i = 0; i < 3; i++) {
      const a = makeRT(lw, lh);
      const b = makeRT(lw, lh);
      this.levels.push({ w: lw, h: lh, texA: a.tex, fboA: a.fbo, texB: b.tex, fboB: b.fbo });
      lw = Math.max(16, Math.floor(lw / 2));
      lh = Math.max(16, Math.floor(lh / 2));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.vramBytes = vram;
  }

  render(hdrTex, ws, exposureEnabled, camWaveT, depthTex, cam, thermal, lensStart = 0, air = null, airStart = 0) {
    const lens = cam.lens;
    const gl = this.gl;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);

    // 1) Bloom threshold & downsample into level 0
    const l0 = this.levels[0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, l0.fboA);
    gl.viewport(0, 0, l0.w, l0.h);
    gl.useProgram(this.prefilterProg);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hdrTex);
    gl.uniform1i(gl.getUniformLocation(this.prefilterProg, "uHdrTex"), 0);
    gl.uniform1f(gl.getUniformLocation(this.prefilterProg, "uThreshold"), 0.88);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2) Multi-level Kawase blur cascade (0 -> 1 -> 2)
    gl.useProgram(this.blurProg);
    const uSrc = gl.getUniformLocation(this.blurProg, "uSrcTex");
    const uOff = gl.getUniformLocation(this.blurProg, "uOffset");
    gl.uniform1i(uSrc, 0);

    for (let i = 0; i < this.levels.length; i++) {
      const lv = this.levels[i];
      if (i > 0) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, lv.fboA);
        gl.viewport(0, 0, lv.w, lv.h);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.levels[i - 1].texB);
        gl.uniform2f(uOff, 1.0, 1.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, lv.fboB);
      gl.viewport(0, 0, lv.w, lv.h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lv.texA);
      gl.uniform2f(uOff, 1.5 + i * 0.85, 1.5 + i * 0.85);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // 3) Final AgX Tonemapping + Bloom + Camera-Position-Synced Shockwave Refraction -> Screen (FBO 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(this.compProg);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uLensStart"), lensStart);

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, hdrTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uHdrTex"), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.levels[0].texB);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uBloom0"), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.levels[1].texB);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uBloom1"), 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.levels[2].texB);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uBloom2"), 3);

    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, depthTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uDepth"), 4);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D,air ?? hdrTex);
    gl.uniform1i(gl.getUniformLocation(this.compProg,"uAir"),6);
    gl.uniform1f(gl.getUniformLocation(this.compProg,"uAirStart"),air ? airStart : 2);

    gl.uniform1f(gl.getUniformLocation(this.compProg,"uLayers"),this.reliefLevel ?? 0);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uClip"), 1 / cam.near, 1 / cam.far);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uLens"), lens?.focus ?? 0, lens?.aperture ?? 0);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uFilm"), lens ? 1 : 0);

    // Project the moving light into the current lens, including free camera.
    const [x,y,z] = ws.blastCenter;
    const m = cam.viewProj;
    const project = i => m[i]*x + m[i+4]*y + m[i+8]*z + m[i+12];
    const w = project(3);
    const iw = 0.5 / Math.max(0.1, w);
    gl.uniform3f(gl.getUniformLocation(this.compProg, "uSource"), 0.5 + iw*project(0), 0.5 + iw*project(1), w);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uAspect"), this.w / this.h);

    const expVal = exposureEnabled ? ws.exposure : 1.05;
    // Synchronized strictly to LOCAL active camera wave arrival camWaveT (works after pause, scrub & Free-Cam!)
    const dtHit = ws.t - camWaveT;
    const refract = smoothPulse(dtHit);
    gl.uniform4f(gl.getUniformLocation(this.compProg,"uPressure"),...frontOrigin,ws.waveRadius);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uExposure"), expVal);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uBurn"), exposureEnabled ? ws.burn ?? 1 : 1);
    gl.uniform2f(gl.getUniformLocation(this.compProg, "uFireAt"), ws.blastCenter[0], ws.blastCenter[2]);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.compProg, "uInvViewProj"), false, cam.invViewProj);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.compProg, "uViewProj"), false, cam.viewProj);
    gl.uniform3fv(gl.getUniformLocation(this.compProg, "uEye"), cam.pos);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D,thermal);
    gl.uniform1i(gl.getUniformLocation(this.compProg, "uHorizon"),5);
    gl.uniform4fv(gl.getUniformLocation(this.compProg, "uHeatBounds"),heatBounds);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uShimmer"), (ws.heat ?? heatPulse(ws.t))[1]);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uTime"), ws.t);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uFlash1"), ws.flash1);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uFlash2"), ws.flash2);
    gl.uniform1f(gl.getUniformLocation(this.compProg, "uShockRefract"), refract);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
