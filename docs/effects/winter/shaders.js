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
out vec4 vFace;
out vec3 vLocal;
flat out vec4 vMat;
${view}
void main() {
  mat3 m=mat3(axisX.xyz,axisY.xyz,axisZ.xyz);
  vWorld=vec3(axisX.w,axisY.w,axisZ.w)+m*point;
  vec3 len2=vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]));
  vNormal=normalize(m*(normal/max(len2,vec3(1e-8))));
  // Face coordinates and half-extents in metres, independent of world pose.
  vec3 size=sqrt(len2), q=point*size, a=abs(normal);
  vFace=a.y>max(a.x,a.z)?vec4(q.xz,size.xz*.5):
        a.z>a.x?vec4(q.xy,size.xy*.5):vec4(q.zy,size.zy*.5);
  vLocal=q;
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
in vec4 vFace;
in vec3 vLocal;
uniform highp sampler3D uVolume;
uniform mat3 uBasis;
flat in vec4 vMat;
out vec4 outColor;
uniform mat3 uSun;
uniform sampler2DShadow uShadow;
uniform sampler2D uNoise,uScars,uBoots;
uniform vec4 uLights[4],uMarks[16],uPlumes[4];
uniform vec3 uAPC;
uniform float uDamage;
${split}

float visibility(vec3 p, vec3 n) {
  vec3 q=(p+.012*n)*uSun;
  vec3 uvz=.5+q*vec3(1./42.,1./42.,-1./240.);
  float edge=max(abs(q.x),abs(q.y));
  if(edge>20.9) return 1.;
  float occ=0.;
  for(int j=-1;j<=1;j+=2) for(int i=-1;i<=1;i+=2)
    occ+=texture(uShadow,uvz+vec3(vec2(i,j)*.000244,-.000066));
  return mix(occ*.25,1.,smoothstep(17.,20.9,edge));
}
void main(){
  float stage=chapter();
  vec3 p=vWorld, n=normalize(vNormal), albedo=vMat.rgb;
  float mat=floor(vMat.w);
  if((mat==7. && stage<3.) || (mat==8. && stage<4.)) discard;
  vec2 uv=p.xz+vec2(.31,.52)*p.y;
  bool vehicle=mat==2. || mat==9. || mat==10. || mat==11.;
  if(vehicle) uv=vFace.xy+fract(vMat.w)*vec2(8.7,4.2);
  if(mat==9.) uv=vLocal.xz+.6*vLocal.y;
  if(mat==6. || mat==12.) uv=vLocal.xy+vec2(.76,-.58)*vLocal.z;
  vec3 grain=texture(uNoise,uv*.088).rgb;
  float broad=texture(uNoise,uv*.021).r;
  float speck=texture(uNoise,uv*.29).g;
  float rough=.64*grain.r+.23*speck+.13*broad;
  vec3 emit=vec3(0.);
  float ao=1., sheen=0., edge=0.;
  vec3 viewDir=uBasis[2];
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
      // Compressed snow between the tyre lugs, with a raised, broken shoulder.
      // Match the rear axle's 24 lugs and 61 cm rolling radius.
      float phase=(p.x+3.21+.34*dist)*(24./.61)+.42*(grain.b-.5);
      float tread=cos(phase);
      float lug=smoothstep(-.41,.2,tread+.38*(speck-.5));
      float shoulder=smoothstep(.145,.26,dist);
      float powder=texture(uNoise,p.xz*.78).g;
      lug*=.84+.16*powder-.31*shoulder;
      float ridge=1.-smoothstep(.012,.085,abs(dist-.274+.058*(grain.r-.5)));
      float side=sign(p.z-uAPC.z)*sign(abs(p.z-uAPC.z)-1.14);
      float slope=track*(.27*sin(phase)*(1.-abs(tread))+.28*side*ridge);
      vec2 grit=texture(uNoise,p.xz*.44).gb-.5;
      n=normalize(n+vec3(grit.x,.0,grit.y)*(.105+.2*dirt+.17*shoulder*track));
      n=normalize(n+vec3(slope,0.,slope*side*.73)+vec3(.09,0.,-.13)*(crust-.5));
      sheen=.054+.19*track*(.56+.44*lug);
      albedo=vec3(.923,.91,.918)*(.949+.198*(rough-.5)+.074*fur+.108*(speck-.5));
      albedo*=1.-.29*scuff;
      albedo=mix(albedo,mix(vec3(.25,.218,.2),vec3(.6,.541,.494),rough),dirt*.95);
      albedo*=1.-track*(.08+.22*lug+.14*rough+.08*crust);
      albedo+=vec3(.07,.08,.11)*ridge*track;
      albedo*=.947+.106*powder;
      sheen+=.26*smoothstep(.82,.99,powder)*(1.-dirt);
      albedo-=vec3(.055,.027,0.)*(.6+.4*rough)*(1.-dirt);
      vec2 printUV=p.xz/32.+.5;
      float sole=texture(uBoots,printUV).r;
      float bank=textureOffset(uBoots,printUV,ivec2(-1,1)).r-sole;
      albedo*=1.-(sole*(.21+.18*crust)-.18*bank)*(1.-dirt);
      albedo*=1.-.69*scar;
      ao*=.97+.03*n.y;
      ao*=.56+.44*smoothstep(-1.5,-.05,p.y);
      vec2 b=max(abs(p.xz-uAPC.xz)-vec2(2.84,1.08),vec2(0));
      ao*=1.-.7*uAPC.y*exp(-dot(b,b)*2.);
      if(stage>=3. && uDamage==0.){
        // Paired dipped beams catch the snow just beyond the nose.
        float x=p.x-uAPC.x-3.18;
        float z=abs(p.z-uAPC.z)-.92;
        float beam=exp(-.51*(x-1.6)*(x-1.6)-z*z/(.08+.07*x*x));
        emit+=vec3(.18,.105,.032)*beam*smoothstep(.04,.69,x);
      }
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
      if(mat==0. || mat==1.){
        float fibre=texture(uNoise,vLocal.xy*vec2(2.07,.2)+vLocal.z*.22).g;
        albedo*=.913+.174*fibre;
      }
      if(mat==6.) {
        // Solid texture through the garment avoids UV seams at the elbow.
        vec3 st=vLocal*2.7+fract(vMat.w)*vec3(.19,1.3,1.7);
        float dye=texture(uVolume,st).r;
        float flecks=texture(uVolume,st*3.47).r;
        float print=dye+.27*(flecks-.5);
        albedo=mix(albedo,albedo*vec3(.49,.59,.63),1.-smoothstep(.358,.428,print));
        albedo=mix(albedo,albedo*vec3(1.34,1.29,1.21),smoothstep(.61,.67,print));
        albedo*=.914+.17*texture(uNoise,uv*.85).g;
        sheen=.043;
      }
      if(mat==12.){
        // The goggles reflect a pale sky above a dark tree line.
        vec3 ray=reflect(-viewDir,n);
        float sky=smoothstep(-.24,.5,ray.y);
        float line=1.-smoothstep(.01,.11,abs(ray.y-.28));
        albedo=mix(vec3(.065,.108,.122),vec3(.43,.655,.754),sky);
        emit=vec3(.18,.28,.34)*(.09+.45*sky+line*.39);
        sheen=.76;
      }
      if(mat==13. || mat==14.){
        float dust=texture(uNoise,uv*.44).r;
        float cap=smoothstep(.51,.762,n.y*.49+.63*rough+.49*(dust-.5)+.48*(fract(vMat.w)-.5));
        if(mat==14.) cap*=.12+.32*dust;
        albedo=mix(albedo*(.62+.69*dust),vec3(.86,.894,.93)*(.9+.16*rough),cap);
        sheen=cap*.094;
      }
      if(mat==5.) {
        float fabric=texture(uNoise,uv*.4).r;
        albedo=mix(albedo,vec3(.907,.918,.907),smoothstep(.33,.6,rough+.29*(fabric-.5)));
      }
      if(mat==1.) {
        // The seam belongs to the canvas, including on an airborne bag.
        if(fract(vMat.w)>.25){
          float seam=abs(vLocal.y+.007*(grain.r-.5));
          albedo*=.58+.42*smoothstep(.005,.016,seam);
        }
        float coat=smoothstep(.705,.76,n.y*.54+rough*.74+.18*(broad-.5));
        albedo=mix(albedo,vec3(.87,.899,.91),coat*.94);
      }
      if(vehicle){
        vec3 grit=texture(uNoise,uv*.74).rgb;
        float wear=texture(uNoise,uv*.39).r;
        float scrape=texture(uNoise,uv*vec2(.21,1.63)).r;
        vec2 rim=vFace.zw-abs(vFace.xy);
        float bevel=min(rim.x,rim.y);
        float exposed=smoothstep(.017,.062,min(vFace.z,vFace.w));
        edge=exposed*(1.-smoothstep(.002,.021,bevel))*(.33+.67*wear);
        float mud=1.-smoothstep(.21,.93,p.y-.49*wear);
        if(mat==9.){
          albedo=mix(albedo,vec3(.32,.276,.23),mud*(.24+.46*speck));
          float frost=smoothstep(.71,.93,.62*wear+.38*grit.y);
          albedo=mix(albedo,vec3(.64,.65,.66),frost*mix(.44,.108,mud));
          sheen=.096;
          edge=0.;
        }else if(mat==11.){
          float fresnel=pow(1.-clamp(dot(viewDir,n),0.,1.),3.);
          albedo=mix(albedo,vec3(.58,.85,.96),.28+.57*fresnel);
          sheen=.6;
        }else{
          float fleck=grit.y*.4+grit.r*.6;
          float chip=smoothstep(.683,.834,scrape*.67+fleck*.33+.29*edge);
          float runoff=texture(uNoise,uv*vec2(1.81,.16)).r;
          albedo*=.68+.34*wear+.14*grain.r+.12*fleck+.124*runoff;
          albedo*=1.-.25*smoothstep(.56,.8,runoff)*smoothstep(.2,.8,1.-abs(n.y));
          n=normalize(n+.064*(grit-.5));
          albedo=mix(albedo,vec3(.28,.225,.17),mud*(.17+.46*speck));
          albedo=mix(albedo,vec3(.599,.571,.493),chip*.69);
          float coat=mat==2.?smoothstep(.606,.794,n.y*.32+rough*.61+.18*(broad-.5)+.13*(fleck-.5)):0.;
          albedo=mix(albedo,vec3(.83,.88,.94),coat*.86);
          sheen=(.103+.235*wear+.24*chip)*(1.-.86*coat);
        }
        if(stage>=3. && mat!=9.){
          float burn=smoothstep(.34,2.81,p.y+rough*.8)*uDamage;
          albedo=mix(albedo,vec3(.12,.111,.108),burn);
          float hot=1.-smoothstep(.57,2.38,distance(p.xz,uAPC.xz));
          emit+=vec3(1.45,.25,.02)*hot*burn*smoothstep(.596,.78,rough)*max(n.y,0.);
          sheen*=1.-burn*.81;
        }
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
  else if(sheen>0.){
    vec3 halfVector=normalize(uSun[2]+viewDir);
    float gloss=pow(clamp(dot(n,halfVector),0.,1.),(mat==11. || mat==12.)?74.:24.);
    float grazing=pow(1.-clamp(dot(n,viewDir),0.,1.),3.);
    color+=sheen*(vec3(.94,.82,.62)*gloss*lit+.27*vec3(.54,.72,.95)*grazing*ao);
    color+=edge*vec3(.22,.23,.24)*(.48+.52*lit);
  }
  if(stage>=3.){
    // Spill from the amber lamps under the roof, clipped to the troop bay.
    vec3 bay=p-vec3(uAPC.x-2.85,1.805,uAPC.z);
    if(uDamage==0. && mat!=10. && abs(bay.z)<.92 && bay.y<.09 && bay.y> -1.13 && abs(bay.x)<2.9){
      vec3 lamp=vec3(max(0.,abs(bay.x)-.48),bay.y,abs(bay.z)-.735);
      float spill=(1.-smoothstep(.62,.94,abs(bay.z)))*(1.-smoothstep(0.,.09,bay.y));
      spill*=smoothstep(-1.13,-1.,bay.y)/(1.+dot(lamp,lamp)*4.3);
      spill*=smoothstep(-1.68,-.46,bay.x);
      color+=vec3(1.,.452,.144)*spill*(.27+max(0.,n.y))*(.15+albedo*.86);
    }
    for(int i=0;i<4;i++){
      if(uLights[i].w<=0.) continue;
      vec3 delta=uLights[i].xyz-p;
      float d2=dot(delta,delta);
      float att=uLights[i].w/(1.+.21*d2);
      vec3 L=delta*inversesqrt(max(d2,1e-6));
      float glint=sheen*pow(max(dot(reflect(-L,n),viewDir),0.),12.);
      color+=att*vec3(1.,.345,.068)*((.35+.65*max(dot(L,n),0.))*(albedo+.43)+glint);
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
uniform sampler2D uImage;
uniform highp sampler2D uDepth;
uniform float uMetres;
uniform vec2 uPx;
${split}
// Opposing depth samples cancel on a sloping plane. Short-range concavity
// darkens the seams under armour and boots without a halo across distant edges.
float horizon(vec2 dir,float z,float radius){
  float dz=(.5-texture(uDepth,vUv+dir*uPx).r)*240.-z;
  return dz*inversesqrt(radius*radius+dz*dz)*(1.-smoothstep(.21,.56,abs(dz)));
}
float contact(float z){
  float pixels=clamp(.078/uMetres,2.,12.);
  float sum=0.;
  vec2 dir=vec2(1.,0.);
  for(int i=0;i<4;i++){
    vec2 d=round(dir*pixels*(i%2==0?.66:1.39));
    float r=length(d)*uMetres;
    sum+=max(0.,horizon(d,z,r)+horizon(-d,z,r)-.065);
    dir=mat2(.707107,.707107,-.707107,.707107)*dir;
  }
  return min(.31,sum*.113);
}
void main(){
  vec4 pixel=texture(uImage,vUv);
  vec3 base=pixel.rgb;
  float z=(.5-texture(uDepth,vUv).r)*240.;
  float occ=chapter()>=2.?contact(z)*pixel.a:0.;
  if(chapter()>=7.) {
    // An inclined band of focus. Orthographic depth is linear in metres.
    // Ease out of the miniature focus band as a person fills the frame.
    float close=1.-smoothstep(4.,11.,uMetres/uPx.y);
    float defocus=abs((vUv.y-.477)*mix(1.45,.7,close)-z*mix(.023,.077,close));
    float blur=smoothstep(.19+.067*close,.935,defocus);
    float radius=blur*.0074/uPx.y;
    occ*=1.-.84*blur;
    vec3 blurColor=base, glow=vec3(0.);
    vec2 dir=vec2(1.,0.);
    for(int i=1;i<=12;i++) {
      dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
      vec2 offset=dir*sqrt(float(i)/12.)*uPx;
      vec3 sampleColor=texture(uImage,vUv+offset*(.84+.19*close+radius)).rgb;
      blurColor+=sampleColor;
      glow+=max(vec3(0.),texture(uImage,vUv+offset*(.016/uPx.y)).rgb-1.08);
    }
    base=mix(base,blurColor/13.,.62+.38*blur)+glow*.041;
    float vignette=dot(vUv-.5,vUv-.5);
    base=(base-.42)*1.092+.417;
    base*=1.-.43*vignette;
  }
  base*=1.-occ;
  // Shoulder preserves the amber rim around even the brightest part of a flash.
  vec3 high=max(vec3(0.),base-.85);
  outColor=vec4(min(base,vec3(.85))+.15*(1.-exp(-high/.23)),1.);
}`;
