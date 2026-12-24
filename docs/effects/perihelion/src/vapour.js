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
`;
