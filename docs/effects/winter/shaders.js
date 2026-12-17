const view = `
uniform mat3 uBasis;
uniform vec3 uCenter;
uniform vec2 uHalf;
vec4 project(vec3 p) {
  vec3 q = (p-uCenter)*uBasis;
  return vec4(q.xy/uHalf,-q.z/120.,1.);
}`;
const split = `
uniform vec3 uSplit;
float chapter() { return gl_FragCoord.x < uSplit.x ? uSplit.y : uSplit.z; }
`;
export const MESH_VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 axisX;
layout(location=3) in vec4 axisY;
layout(location=4) in vec4 axisZ;
layout(location=5) in vec4 material;
out vec3 vWorld;
out vec3 vNormal;
flat out vec4 vMat;
${view}
void main() {
  mat3 m=mat3(axisX.xyz,axisY.xyz,axisZ.xyz);
  vWorld=vec3(axisX.w,axisY.w,axisZ.w)+m*point;
  vec3 len2=vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
  vNormal=normalize(m*(normal/max(len2,vec3(1e-8))));
  vMat=material;
  gl_Position=project(vWorld);
}`;

export const DEPTH_FS = `#version 300 es
precision highp float;
void main() {}`;

export const FIELD_FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vWorld;
in vec3 vNormal;
flat in vec4 vMat;
out vec4 outColor;
uniform mat3 uSun;
uniform sampler2DShadow uShadow;
uniform sampler2D uNoise,uScars;
uniform vec4 uLights[4],uMarks[16],uPlumes[4];
uniform vec3 uAPC;
uniform float uDamage;
${split}

float visibility(vec3 p, vec3 n) {
  vec3 q=(p+.016*n)*uSun;
  vec3 uvz=.5+q*vec3(1./42.,1./42.,-1./240.);
  float edge=max(abs(q.x),abs(q.y));
  if(edge>20.9) return 1.;
  float occ=0.;
  for(int j=-1;j<=1;j+=2) for(int i=-1;i<=1;i+=2)
    occ+=texture(uShadow,uvz+vec3(vec2(i,j)*.000318,-.000095));
  return mix(occ*.25,1.,smoothstep(17.,20.9,edge));
}
void main(){
  float stage=chapter();
  vec3 p=vWorld, n=normalize(vNormal), albedo=vMat.rgb;
  float mat=vMat.w;
  if((mat==7. && stage<3.) || (mat==8. && stage<4.)) discard;
  vec2 uv=p.xz+vec2(.31,.52)*p.y;
  if(mat==2.) uv-=uAPC.xz;
  vec3 grain=texture(uNoise,uv*.088).rgb;
  float broad=texture(uNoise,uv*.021).r;
  float speck=texture(uNoise,uv*.29).g;
  float rough=.64*grain.r+.23*speck+.13*broad;
  vec3 emit=vec3(0.);
  float ao=1.;
  if(mat==4.){
    if(stage>=1.){
      // Ploughed furrows, coarse patches of exposed earth and herringbone treads.
      float angle=p.x*.16+p.z;
      float fur=cos(angle*11.4+1.21*grain.r);
      float dirt=smoothstep(.55,.82,rough*.65+broad*.26+fur*.074+.86*(1.-n.y)+.61*abs(p.y));
      float crust=texture(uNoise,p.xz*.19).r;
      float scuff=smoothstep(.58,.84,grain.r*.62+crust*.38+fur*.09);
      float scar=1.-texture(uScars,p.xz/48.+.5+vec2(crust-.5,grain.r-.5)*.0046).r;
      float dist=abs(abs(p.z-uAPC.z)-1.14);
      float track=(1.-smoothstep(.2,.34,dist+grain.g*.047))*(1.-smoothstep(2.06,2.4,p.x-uAPC.x));
      float lug=smoothstep(.06,.46,cos(p.x*24.+5.*dist));
      albedo=vec3(.923,.91,.918)*(.949+.198*(rough-.5)+.074*fur+.108*(speck-.5));
      albedo*=1.-.29*scuff;
      albedo=mix(albedo,mix(vec3(.25,.218,.2),vec3(.6,.541,.494),rough),dirt*.95);
      albedo*=1.-track*(.08+.16*lug+.18*rough+.11*crust);
      albedo*=1.-.69*scar;
      ao*=.97+.03*n.y;
      ao*=.56+.44*smoothstep(-1.5,-.05,p.y);
      vec2 b=max(abs(p.xz-uAPC.xz)-vec2(2.84,1.08),vec2(0));
      ao*=1.-.7*uAPC.y*exp(-dot(b,b)*2.);
      if(stage>=3.) for(int i=0;i<16;i++){
        vec4 m=uMarks[i];
        if(m.w==0.) continue;
        float d=distance(m.xy,p.xz)/max(.001,m.z);
        float burn=(1.-smoothstep(.66,1.51,d+1.21*(rough-.5)))*m.w;
        albedo=mix(albedo,vec3(.143,.118,.111)+rough*.12,burn);
      }
    }
  } else {
    if(stage>=1.){
      albedo*=.74+.53*rough;
      if(mat==6.) {
        vec2 st=vec2(dot(p,vec3(.53,.07,.29)),dot(p,vec3(.29,.57,-.18)));
        float camo=texture(uNoise,st).r;
        albedo*=.77+.47*smoothstep(.43,.58,camo);
      }
      if(mat==5.) {
        float fabric=texture(uNoise,uv*.4).r;
        albedo=mix(albedo,vec3(.907,.918,.907),smoothstep(.33,.6,rough+.29*(fabric-.5)));
      }
      if(mat==1. || mat==2.) {
        float coat=smoothstep(.705,.76,n.y*(mat==1.?.54:.32)+rough*.74+.18*(broad-.5));
        if(mat==2.){
          float wear=texture(uNoise,uv*.3).r;
          vec2 chipUV=vec2(uv.x+.41*uv.y,uv.y*3.47);
          float scrape=texture(uNoise,chipUV*.31).r;
          float mud=1.-smoothstep(.42,.93,p.y-.65*wear);
          albedo*=.74+.44*wear+.13*grain.r;
          albedo=mix(albedo,vec3(.29,.239,.181),mud*(.19+.44*speck));
          albedo=mix(albedo,vec3(.44,.425,.36),smoothstep(.746,.79,scrape)*.61);
          albedo=mix(albedo,vec3(.69,.694,.57),smoothstep(.76,.88,wear)*.65);
        }
        albedo=mix(albedo,vec3(.87,.899,.91),coat*.94);
      }
      if(mat==2. && stage>=3.){
        float burn=smoothstep(.34,2.81,p.y+rough*.8)*uDamage;
        albedo=mix(albedo,vec3(.106,.098,.098),burn);
        emit+=vec3(2.,.35,.03)*burn*smoothstep(.606,.807,rough)*max(n.y,0.);
      }
      if(mat==3. && stage>=3.) emit=albedo*1.38*(1.-uDamage);
      if(mat==7.) emit=albedo*2.28;
    }
  }
  if(stage<0.) albedo=vec3(.68,.677,.636);
  float lit=stage>=2.?visibility(p,n):1.;
  if(stage>=5.) for(int i=0;i<4;i++){
    vec4 shadow=uPlumes[i];
    vec2 delta=p.xz-shadow.xy;
    float falloff=dot(delta,delta)/max(.001,shadow.z*shadow.z);
    lit*=1.-.86*shadow.w*(1.-smoothstep(.15,1.63,falloff+.67*(rough-.5)));
  }
  float sun=max(dot(n,uSun[2]),0.);
  vec3 ambient=mix(vec3(.34,.36,.41),vec3(.621,.688,.808),n.y*.5+.5);
  vec3 color=albedo*(ambient*ao+vec3(.76,.618,.404)*sun*lit);
  if(stage<2.) color=albedo*(.6+.5*sun);
  if(stage>=3.){
    for(int i=0;i<4;i++){
      if(uLights[i].w<=0.) continue;
      vec3 delta=uLights[i].xyz-p;
      float d2=dot(delta,delta);
      float att=uLights[i].w/(1.+.21*d2);
      color+=att*vec3(1.,.345,.068)*(.35+.65*max(dot(delta/sqrt(max(d2,1e-6)),n),0.))*(albedo+.43);
    }
  }
  outColor=vec4(color+emit,1.);
}`;

export const PUFF_VS = `#version 300 es
precision highp float;
layout(location=0) in vec4 posRad;
layout(location=1) in vec4 prop;
layout(location=2) in vec2 seedStage;
out vec2 vCoord;
flat out vec4 vProp;
flat out vec2 vSeedStage;
${view}
void main(){
  vec2 p=vec2((gl_VertexID&1)*2-1,(gl_VertexID>>1)*2-1);
  vCoord=p;
  vProp=prop;
  vSeedStage=seedStage;
  gl_Position=project(posRad.xyz+uBasis*vec3(p*posRad.w,0.));
}`;

export const PUFF_FS = `#version 300 es
precision highp float;
in vec2 vCoord;
flat in vec4 vProp;
flat in vec2 vSeedStage;
uniform sampler2D uNoise;
uniform float uTime;
uniform mat3 uBasis;
uniform highp sampler3D uVolume;
out vec4 outColor;
${split}
void main(){
  if(chapter()<vSeedStage.y) discard;
  float kind=vProp.x, opacity=vProp.y, heat=vProp.z, a=vProp.w;
  float r=length(vCoord);
  if(r>1.) discard;
  vec3 rgb;
  if(kind==0.){
    opacity*=exp(-4.3*r*r)*(1.-smoothstep(.6,1.,r));
    rgb=vec3(5.,2.63,.93);
  } else if(kind==3.){
    rgb=vec3(4.,1.44,.24)+vec3(1.,.82,.35)*(1.-r);
    opacity*=1.-smoothstep(.13,1.,r);
  } else if(kind==4.){
    rgb=vec3(1.2,1.29,1.38);
    opacity*=1.-smoothstep(.02,1.,r);
  } else if(kind==1.){
    // Integrate extinction and hot emission along the view ray inside
    // each expanding sphere. Sample in world space, including during orbit.
    float span=sqrt(max(0.,1.-r*r));
    vec3 seed=fract(vSeedStage.x*vec3(.431,.762,.143));
    seed+=vec3(.019,-.062,.007)*uTime;
    vec3 sum=vec3(0.);
    float trans=1.;
    for(int i=0;i<7;i++){
      vec3 p=uBasis*vec3(vCoord,span*(1.-(float(i)+.5)*2./7.));
      vec2 n=textureLod(uVolume,seed+p*.49,0.).rg;
      float f=textureLod(uVolume,seed*1.67+p*1.13+vec3(0.,-.046*uTime,0.),0.).r;
      float billow=.74*n.r+.26*f;
      float rho=smoothstep(.02,.48,.86-dot(p,p)+1.4*(billow-.5));
      float alpha=1.-exp(-.77*rho*span);
      float light=dot(p,vec3(-.48,.46,-.19))+.81*(n.g-.5)+.6*(billow-.5);
      vec3 soot=mix(vec3(.061,.053,.063),vec3(.557,.535,.509),smoothstep(-.32,.82,light));
      float t=heat*.947+(billow-.51)*1.44+.046*(1.-r);
      vec3 flame=mix(vec3(.61,.066,.007),vec3(1.92,.403,.019),smoothstep(.48,.88,t));
      flame+=vec3(1.4,1.38,.54)*smoothstep(.87,1.36,t);
      sum+=trans*alpha*mix(soot,flame,smoothstep(.48,.708,t));
      trans*=1.-alpha;
    }
    rgb=sum/max(.001,1.-trans);
    opacity*=(1.-trans)*(1.-smoothstep(.76,1.,r));
  } else {
    // Advect two noise bands at different rates within each rotating puff.
    float c=cos(a), s=sin(a);
    vec2 uv=mat2(c,s,-s,c)*vCoord;
    vec2 off=vec2(.41,.761)*vSeedStage.x;
    vec3 n=texture(uNoise,uv*.25+off+vec2(0.,-.051*uTime)).rgb;
    float f=texture(uNoise,uv*.68+off+n.r*.102+vec2(.04,-.093)*uTime).r;
    float billow=.74*n.r+.26*f;
    float shape=1.-r+(billow-.5)*.8;
    opacity*=smoothstep(.01,.38,shape)*(1.-smoothstep(.78,1.,r));
    float ridge=texture(uNoise,uv*.25+off+vec2(-.024,.028-.051*uTime)).r;
    float light=dot(vCoord,vec2(-.41,.63))+.36*(n.b-.5)+.66*(billow-.5)+1.2*(n.r-ridge);
    vec3 soot=mix(vec3(.068,.063,.078),vec3(.56,.537,.515),smoothstep(-.5,.94,light));
    rgb=mix(soot,vec3(.85,.89,.93)+.32*light,heat);
  }
  outColor=vec4(rgb,opacity);
}`;

export const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uImage,uDepth;
uniform vec2 uPx;
${split}
void main(){
  vec3 base=texture(uImage,vUv).rgb;
  if(chapter()>=7.) {
    // An inclined band of focus. Orthographic depth is linear in metres.
    float z=(.5-texture(uDepth,vUv).r)*240.;
    float defocus=abs((vUv.y-.477)*1.45-z*.023);
    float blur=smoothstep(.19,.935,defocus);
    float radius=blur*.0074/uPx.y;
    vec3 blurColor=base, glow=vec3(0.);
    vec2 dir=vec2(1.,0.);
    for(int i=1;i<=12;i++) {
      dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
      vec2 offset=dir*sqrt(float(i)/12.)*uPx;
      vec3 sampleColor=texture(uImage,vUv+offset*(.84+radius)).rgb;
      blurColor+=sampleColor;
      glow+=max(vec3(0.),texture(uImage,vUv+offset*(.016/uPx.y)).rgb-1.08);
    }
    base=mix(base,blurColor/13.,.62+.38*blur)+glow*.041;
    float vignette=dot(vUv-.5,vUv-.5);
    base=(base-.42)*1.092+.417;
    base*=1.-.43*vignette;
  }
  // Shoulder preserves the amber rim around even the brightest part of a flash.
  vec3 high=max(vec3(0.),base-.85);
  outColor=vec4(min(base,vec3(.85))+.15*(1.-exp(-high/.23)),1.);
}`;
