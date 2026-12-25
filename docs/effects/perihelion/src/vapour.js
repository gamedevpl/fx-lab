// The same shallow volume follows the road in both camera directions.
export const vapourGLSL = /* glsl */ `
uniform highp sampler2D uGround;
uniform vec4 uGroundBounds;
void mist(vec3 rd,float stop,float jitter,vec3 lamp,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  // The veil belongs to the yard and thins out as the lens leaves it.
  float close=(1.-smoothstep(45.,80.,abs(uCamPos.x)))*(1.-smoothstep(80.,130.,abs(uCamPos.z+38.)))*(1.-smoothstep(32.,60.,uCamPos.y));
  if(uHeat.y<.002 || close<=0.) return;
  float end=min(stop,57.);
  if(rd.y>.001) end=min(end,(29.-uCamPos.y)/rd.y);
  if(end<.6) return;
  float along=clamp(dot(rd,normalize(uBall.xyz-uCamPos)),0.,1.);
  vec3 lit=mix(vec3(.48,.54,.67),vec3(1.34,1.08,.87),uHeat.x)+lamp*(.80+2.6*along);
  lit*=mix(vec3(1.),vec3(.39,.46,.56),uAway);
  float last=.5;
  for(int i=1;i<=16;i++) {
    float k=float(i)/16.;
    float t=.5+(end-.5)*k*k;
    float sampleT=mix(last,t,jitter);
    vec3 p=uCamPos+rd*sampleT;
    float stepLen=t-last;
    last=t;
    float ground=textureLod(uGround,(p.xz-uGroundBounds.xy)/uGroundBounds.zw,0.).x;
    float h=p.y-ground;
    if(h<-.14 || h>3.6) continue;
    vec3 rel=p-uBall.xyz;
    float r=length(rel), gap=r-uBall.w;
    if(gap<0.) break;
    float past=max(0.,uShock-r);
    float gust=smoothstep(0.,13.,past);
    // Warm veil peeling off towards the light, then torn back along the road.
    vec3 q=vec3(p.x,h,p.z);
    q.xz+=rel.xz/r*(uTau*10.+h*1.6-past*.35);
    q.y-=uTau*3.+gust*.26;
    float roll=noise3(q*vec3(.69,1.44,.48));
    float veil=noise3(q*vec3(2.4,4.7,1.35)+3.6*roll);
    float lift=.14+.74*uHeat.y+.67*gust;
    float density=smoothstep(.26,.65,.6*roll+.4*veil-h*.245/lift);
    if(density<.003) continue;
    float hot=flashVisibility(vec3(p.x,ground+.08,p.z));
    float bed=smoothstep(-.08,.10,h)*(1.-smoothstep(.85,2.4,h/lift));
    float plume=hot*bed*density*uHeat.y*smoothstep(0.,3.,gap);
    float boiling=uAway*smoothstep(.005,.067,uTau)*(1.-gust);
    float sheet=exp(-h*4.8)*bed*hot*smoothstep(.38,.75,roll+.5*(veil-.5));
    float sigma=plume*mix(.079+.064*boiling,.048,gust)+.54*boiling*sheet;
    // Turbulent strips lift off the banks. Near the track the remaining
    // vapour has a short path before the crosswind carries it away.
    float banks=smoothstep(1.7,4.6,abs(p.x)+1.2*(roll-.5));
    float shred=smoothstep(.35,.76,veil+.35*(roll-.5));
    sigma*=mix(.38+.45*banks,(.008+.24*banks)*(.17+1.52*shred),uAway);
    if(uAway>0.) {
      // The road centre has already been swept. Feed the low lateral veil
      // along the dirty outer edges of the ruts, then lift it behind the hull.
      float path=abs(p.x-(5.4*sin(-p.z*.0125)-3.2*(1.-cos(p.z*.0075))));
      float loose=smoothstep(1.46,3.87,path+1.1*(roll-.5));
      float side=sign(p.x-2.);
      float trail=max(0.,uTau-.18);
      vec3 flow=vec3((p.x+side*trail*15.)*.79,h*3.2,(p.z-trail*171.)*.23);
      float filaments=noise3(flow+1.76*noise3(flow*.57));
      float rise=exp(-max(0.,h)*mix(7.,3.8,loose));
      float bank=loose*rise*smoothstep(.30,.75,filaments)*smoothstep(-.045,.04,h);
      sigma=mix(sigma,sigma*(.24+.32*loose)+bank*(.048*boiling+.37*gust*uHeat.y),uAway);
    }
    float gain=trans*(1.-exp(-stepLen*sigma*close));
    vec3 backlight=vec3(2.34,1.05,.34)*boiling*(.063+.43*sheet)*(.53+.66*roll);
    sum+=gain*(lit*(.5+.72*veil)+backlight);
    seen+=gain*sampleT; weight+=gain;
    trans-=gain;
  }
}

// Valley-wide thermal flash sublimation steam boiling off every blast-facing snow slope
// across the entire valley (not confined to the cabin yard!). Stops when the shock strips the snow.
void slopeSteam(vec3 rd,float stop,float jitter,vec3 lamp,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  if(uAfter>.5 || uTau<.014 || uTau>2.8 || uLight<.015 || trans<.03) return;
  float pulse=smoothstep(.014,.11,uTau)*(1.-smoothstep(1.35,2.75,uTau));
  if(pulse<.005) return;
  float end=min(stop,1750.);
  if(end<4.) return;
  vec3 toFireCam=normalize(uBall.xyz+vec3(0.,uBall.w*.35,0.)-uCamPos);
  float fwdScatter=pow(max(0.,dot(rd,toFireCam)),4.);
  vec3 steamLit=mix(vec3(.52,.58,.68),vec3(1.18,.96,.76),smoothstep(.05,.65,uLight))
               +lamp*(.65+1.85*fwdScatter);
  float last=2.0;
  for(int i=1;i<=42;i++) {
    float k=float(i)/42.;
    float t=2.0+(end-2.0)*k*k;
    float sampleT=mix(last,t,jitter);
    float stepLen=t-last;
    last=t;
    vec3 p=uCamPos+rd*sampleT;
    float ground=valleyAt(p.xz).r;
    float h=p.y-ground;
    if(h<-.5 || h>34.) continue;
    vec2 relXZ=p.xz-uBall.xz;
    float r=length(relXZ);
    // Stop where the fireball or advancing shockwave has already stripped the snow.
    if(r<uBall.w*.96 || r<uShock-18.) continue;
    // Defer to close-up mist() inside the cabin yard so Road/Cabin views never double up.
    float yardClear=smoothstep(48.,118.,length(p.xz-vec2(0.,-37.)));
    if(yardClear<.01) continue;
    // Estimate terrain normal from valleyAt so only blast-facing snow slopes boil & steam.
    float gX=valleyAt(p.xz+vec2(12.,0.)).r-valleyAt(p.xz-vec2(12.,0.)).r;
    float gZ=valleyAt(p.xz+vec2(0.,12.)).r-valleyAt(p.xz-vec2(0.,12.)).r;
    vec3 slopeN=normalize(vec3(-gX,24.,-gZ));
    vec3 toBall=normalize(vec3(uBall.x,max(uBall.y+uBall.w*.38,240.),uBall.z)-p);
    float facing=smoothstep(-0.08,0.42,dot(slopeN,toBall));
    if(facing<.01) continue;
    // Inverse-square radiant flux across 1 Mt thermal range (reaches foreground slopes at 1.4..2.2 km).
    float flux=1.95/(1.+pow(r/2100.,1.55));
    float liftH=(5.5+24.5*smoothstep(.02,.48,uTau))*clamp(flux,0.42,1.30);
    if(h>liftH*1.35) continue;
    float shockEdge=smoothstep(-18.,55.,r-uShock);
    // Rising turbulent thermal vapour sheets & curling plumes peeling straight off the snowpack.
    float rise=uTau*20.;
    vec3 q1=vec3(p.x*.026,h*.060-rise*.12,p.z*.026);
    float bank=fbm3(q1+1.15*noise3(q1*.55));
    vec3 q2=vec3(p.x*.076,h*.125-rise*.30,p.z*.076)+1.65*(vec3(bank,noise3(q1+7.3),noise3(q1+15.1))-.5);
    float wisp=lobes(q2)*.60+fbm3(q2*2.2+5.4)*.40;
    float profile=smoothstep(-.3,1.1,h)*(1.-smoothstep(liftH*.20,liftH*(.72+.55*bank),h));
    float wisps=smoothstep(.24,.70,.50*bank+.50*wisp-.16*(h/max(1.,liftH)));
    // Thin low boiling sheet right along the snow skin + curling rising plumes above it.
    float skinBoil=exp(-max(0.,h)*.38)*smoothstep(.22,.64,wisp+.24*bank);
    float density=(wisps*profile*1.05+skinBoil*0.78)*facing*flux*pulse*yardClear*shockEdge;
    if(density<.003) continue;
    float sigma=density*.064*smoothstep(5.,26.,sampleT)*(1.-smoothstep(.82,1.,k));
    float gain=trans*(1.-exp(-stepLen*sigma));
    float topRim=smoothstep(.15,.85,h/max(1.,liftH));
    vec3 col=steamLit*(.46+.70*wisp+.32*topRim)+vec3(1.,.60,.26)*uLight*flux*(.24+.58*skinBoil);
    sum+=gain*col;
    seen+=gain*sampleT; weight+=gain;
    trans-=gain;
    if(trans<.03) break;
  }
}
`;
