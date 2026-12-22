// The same shallow volume follows the road in both camera directions.
export const vapourGLSL = /* glsl */ `
uniform highp sampler2D uGround;
uniform vec4 uGroundBounds;
void mist(vec3 rd,float stop,float jitter,vec3 lamp,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  if(uHeat.y<.002 || abs(uCamPos.x)>80. || abs(uCamPos.z+38.)>130. || uCamPos.y>60.) return;
  float end=min(stop,57.);
  if(rd.y>.001) end=min(end,(29.-uCamPos.y)/rd.y);
  if(end<.6) return;
  float along=clamp(dot(rd,normalize(uBall.xyz-uCamPos)),0.,1.);
  vec3 lit=mix(vec3(.48,.54,.67),vec3(1.34,1.08,.87),uHeat.x)+lamp*(.80+2.6*along);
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
    float sigma=plume*mix(.126+.088*boiling,.065,gust)+.54*boiling*sheet;
    float gain=trans*(1.-exp(-stepLen*sigma));
    vec3 backlight=vec3(2.34,1.05,.34)*boiling*(.21+1.17*sheet)*(.53+.66*roll);
    sum+=gain*(lit*(.5+.72*veil)+backlight);
    seen+=gain*sampleT; weight+=gain;
    trans-=gain;
  }
}
`;
