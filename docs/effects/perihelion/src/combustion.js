// Each emitter is attached to world geometry. Both the smoke pass and
// the surface shader receive the same animated fuel and position.
import { meshHeight, smoothstep } from "../scene/terrain.js";
import { fencePost } from "../scene/thermal.js";
import { toWorld } from "./farm.js";

const rail = (post, height, along = 0) => {
  const [x0,y0,z0] = fencePost(post);
  const [x1,y1,z1] = fencePost(post + 1);
  return [x0 + (x1-x0)*along, y0 + (y1-y0)*along + height, z0 + (z1-z0)*along];
};
const verge = (x,z) => [x,meshHeight(x,z)+.08,z];
// Stagger fence ignitions unevenly along rails (not identical blobs on consecutive posts).
export const sites = [
  [rail(2,.72,.28),.52], [rail(3,.96,.62),1.12], [rail(5,.44,.15),.68],
  [toWorld(4.6,3.54,3.3),1.68], [verge(10.6,-53),2.65],
  [verge(12.2,-38),2.0], [verge(-5.3,-56),1.73], [verge(9.8,-24.5),1.46]
];

// Fuel is in world space. Smoke can precede the first sustained flame.
export function ignition(tau, i) {
  const start = .018 + .005*((i*3)%5);
  return smoothstep(start,start+.10,tau)*(1-smoothstep(.188,.214,tau));
}

export function hearths(ruinSmoke) {
  const ashes = [5,4,3,2,1,0].map((i,k) =>
    [Array.from(ruinSmoke.slice(i*4,i*4+3)),[.48,.21,.76,.22,.33,.06][k]]);
  ashes.splice(2,0,[verge(-3.3,-46),.09],[verge(9.8,-54),.18]);
  const data = new Float32Array(32);
  return now => {
    data.fill(0);
    if (!now.lit || now.above || (now.after && !now.home)) return data;
    const time = now.home ? now.tau*.5 : now.tau*14;
    (now.home ? ashes : sites).forEach(([p,size],i) => {
      const flame = size*(now.home ? 1 : ignition(now.tau,i));
      data.set(p,4*i);
      data[4*i+3] = flame*(1+.068*Math.sin(time*4+i)+.032*Math.sin(time*11+i*5));
    });
    return data;
  };
}

export const combustionGLSL = /* glsl */ `
uniform vec4 uHearth[8];
uniform vec3 uRig;
uniform vec3 uForward;
// Above the axles, entrainment mixes the three sources into one wake.
void tyreSmoke(vec3 rd,float stop,float jitter,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  vec3 org=uCamPos-uRig-vec3(.53,1.10,-.48);
  vec3 ray=rd;
  vec2 slope=vec2(-.38,-.24);
  org.xz-=slope*org.y;
  ray.xz-=slope*ray.y;
  vec3 inv=1./(ray+vec3(.00001));
  vec3 aa=(vec3(-7.,.02,-7.)-org)*inv, bb=(vec3(7.,10.,7.)-org)*inv;
  vec3 a=min(aa,bb),b=max(aa,bb);
  float nearT=max(.08,max(a.x,max(a.y,a.z)));
  float farT=min(stop,min(b.x,min(b.y,b.z)));
  if(farT<=nearT) return;
  float stride=(farT-nearT)/56.;
  float age=uTau*.5;
  for(int j=0;j<56;j++){
    float t=nearT+(float(j)+.32+.36*jitter)*stride;
    vec3 p=org+ray*t;
    float h=p.y;
    float pulse=.5+.5*sin(age*1.84-h*.93+1.25*sin(.67*age));
    float width=.22+.092*pulse+(.29+.085*pulse)*h;
    float life=smoothstep(.03,.52,h)*(1.-smoothstep(4.4,9.95,h));
    vec3 flow=vec3(p.x,h-1.42*age,p.z);
    vec3 curl=vec3(noise3(flow*.62+1.),noise3(flow.yzx*.84+7.),noise3(flow.zxy*.67+12.))-.5;
    vec2 drift=vec2(.37*sin(h*1.52-age*1.83),.27*cos(h*.98-age*1.4));
    vec2 bend=vec2(.39*cos(.9*h-.64*age),.27*sin(1.7*h-age));
    vec2 uv=p.xz+curl.xz*(.32+.94*h)+(drift+bend)*smoothstep(.0,1.58,h);
    vec2 axis=uForward.xz;
    float x=length(uv-2.16*axis)/width;
    float y=length(uv-.74*axis)/(width*.81);
    float z=length(uv+2.24*axis)/(width*.77);
    // Eddy trains are shed independently and merge above the chassis.
    float clump=noise3(flow*.91+curl);
    float fuel=(.74+.46*pulse)*exp(-x*x*.75)+(.19+.53*clump)*exp(-y*y)+(.73-.38*pulse)*exp(-z*z*1.1);
    fuel+=smoothstep(.44,2.4,h)*.47*exp(-dot(uv,uv)/max(1.,width*width*1.6))*(.21+clump);
    if(fuel<.004) continue;
    vec3 cell=flow*(1.72/(1.+.18*h))+curl*1.78;
    float knot=fbm3(cell);
    float edge=noise3(cell*3.2+curl*1.8);
    float density=smoothstep(.23,.82,knot+.34*(edge-.5)+.42*(fuel-.44));
    float sigma=(.23+3.48*density)*life*fuel/(.39+.33*h);
    float gain=trans*(1.-exp(-sigma*stride));
    float rim=smoothstep(.01,.34,knot-noise3(cell+vec3(-.44,.52,.1)));
    vec3 tint=mix(vec3(.002,.003,.005),vec3(.027,.031,.042),(.21+.83*rim)*(1.-.75*density));
    float fold=fbm3(cell+vec3(-.69,.55,.18)+curl*.4);
    tint*=1.24-.63*smoothstep(.18,.75,fold);
    tint+=vec3(.107,.020,.004)*exp(-h*2.55)*fuel*(.61+.62*pulse);
    sum+=gain*tint; seen+=gain*t; weight+=gain; trans-=gain;
    if(trans<.02)break;
  }
}
// A short ray through a sheared plume. Fine tongues draw heat from a
// broader fuel bed. Soot shares the curl and survives above the flame.
void fires(vec3 rd,float stop,float jitter,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  if(uAfter>.5) tyreSmoke(rd,stop,jitter,sum,trans,seen,weight);
  float clock=uAfter>.5 ? uTau*.61 : uTau*18.;
  vec2 wind=uAfter>.5 ? vec2(-.12,-.21) : vec2(.04,-.35+1.12*smoothstep(.193,.219,uTau));
  for(int i=0;i<12;i++) {
    vec4 source;
    if(i<8) source=uHearth[i];
    else {
      // The burning rubber moves with the two exposed axles.
      if(uAfter>.5) {
        if(i>10) break;
        // The axles on the upper side of the wreck are exposed to air.
        float along=i==8?2.16:(i==9?.74:-2.24);
        source=vec4(uRig+uForward*along+vec3(.53,1.04,-.48),
          i==8?.54:(i==9?.32:.41));
      } else {
      if(uTau>.217) break;
      float side=i%2==0 ? -1. : 1.;
      vec3 axle=normalize(cross(uForward,vec3(0.,1.,0.)));
      vec3 origin=uRig+uForward*(i<10?2.18:-2.26)+axle*side*1.36;
      float fuel=smoothstep(.033,.098,uTau)*(1.-smoothstep(.184,.217,uTau));
      source=vec4(origin+vec3(0.,.61,0.),fuel*(i<10?.67:.46*smoothstep(.137,.174,uTau)));
      }
    }
    float scale=source.w;
    if(scale<.045 || trans<.035) continue;
    // A long spill, a small heap and a broken roof have different beds.
    float salt=float(i)*17.31;
    float angle=uAfter<.5 && i<3 ? 1.57 : salt+1.1;
    vec2 axis=vec2(cos(angle),sin(angle));
    float lean=.5+.5*sin(salt*2.7+clock*2.9);
    vec3 rel=(uCamPos-source.xyz)/scale;
    // Intersect in leaning coordinates, so even thin columns stay cheap.
    vec3 path=rd;
    rel.xz-=wind*rel.y; path.xz-=wind*path.y;
    vec3 inv=1./(path+vec3(1e-7));
    vec3 a=(vec3(-1.72,-.16,-1.72)-rel)*inv;
    vec3 b=(vec3(1.72,5.7,1.72)-rel)*inv;
    vec3 l=min(a,b), r=max(a,b);
    float t0=max(.05,max(max(l.x,l.y),l.z));
    float t1=min(stop/scale,min(min(r.x,r.y),r.z));
    if(t0>=t1) continue;
    int count=uAfter>.5?52:28;
    float stride=(t1-t0)/float(count);
    float phase=clock*(1.17+.28*sin(float(i)*4.))+salt;
    for(int j=0;j<count;j++) {
      float t=t0+(float(j)+mix(.5,jitter,.46))*stride;
      vec3 at=rel+path*t;
      float h=max(0.,at.y);
      float spread=.69+.13*h;
      if(dot(at.xz,at.xz)>spread*spread*3.) continue;
      float rise=phase*1.48;
      // The unburnt gaps stay fixed between the logs. Different parts of
      // the same flame lift together, curling back towards the smoke column.
      vec3 flow=vec3(at.x,h-rise,at.z);
      vec3 swirl=flow*vec3(2.1,1.6,2.1);
      vec3 curl=vec3(noise3(swirl+3.),noise3(swirl.yzx+17.),noise3(swirl.zxy+31.))-.5;
      vec2 uv=at.xz+curl.xz*(.035+.29*h)+vec2(.17,.13)*sin(2.9*h-phase*3.1)*min(1.,h);
      vec3 q=vec3(uv.x,h-rise,uv.y);
      float roll=fbm3(q*vec3(2.8,1.64,2.8)+curl*.94);
      float lace=noise3(q*vec3(9.2,4.7,9.2)+2.3*curl+roll);
      float knot=roll*.66+lace*.34;
      float d=length(uv*vec2(.84,1.22));
      float edge=smoothstep(-.16,.045,at.y)*(1.-smoothstep(3.,5.65,h));
      float veil=1.-smoothstep(1.35,1.68,max(abs(at.x),abs(at.z)));
      float billow=1.-smoothstep(.41,1.25,d/spread+2.05*(.51-knot));
      float head=smoothstep(.13,1.38,h);
      // Darker billowing woodsmoke rising above rail & roof fires anchors flames in charring timber.
      float sootBoost=(uAfter<.5 && i<4) ? 1.85 : 1.0;
      float soot=billow*edge*veil*head*sootBoost*(.28+1.32*smoothstep(.34,.72,knot))*(1.-smoothstep(2.2,5.6,h)*.74);
      float flame=0., body=0.;
      if(h<2.7 && d<1.17) {
        vec2 bed=vec2(dot(uv,axis),dot(uv,vec2(-axis.y,axis.x)));
        vec2 footprint=vec2(dot(at.xz,axis),dot(at.xz,vec2(-axis.y,axis.x)));
        float coal=fbm3(vec3(footprint*vec2(5.,9.),salt));
        // Interrupted parallel fuel beds. Their roots stay on the timber.
        float split=abs(bed.y+.085*sin(6.7*bed.x+salt));
        float tongues=min(split,abs(split-.29)+.046);
        float gaps=smoothstep(.36,.67,coal)*exp(-h*2.7);
        float taper=mix(.9,1.38,.5+.5*cos(salt*3.1));
        float railStretch=(uAfter<.5 && i<3) ? .38 : .55;
        float depth=length(bed*vec2(railStretch,taper*((uAfter<.5 && i<3) ? 1.32 : 1.)));
        float slope=mix(.36,.58,.5+.5*cos(salt+.6));
        float sheet=lobes(vec3(uv.x*7.1,2.5*(h-rise),uv.y*8.6)+curl*.9+roll*1.6);
        float fray=noise3(q*vec3(19.,7.,19.)+curl*2.+3.7*sheet);
        float fork=.74*depth+1.42*tongues*(1.-.75*smoothstep(.1,1.3,h));
        float fuel=.50+.082*lean-fork-slope*h+.27*(gaps-.25)+.49*(coal-.51)+1.82*(knot-.5);
        // A thin luminous reaction sheet encloses the burning gas.
        float front=fuel+.56*(sheet-.51)+.38*(fray-.5);
        float root=smoothstep(.04,.58,front)*(1.-smoothstep(.18,1.10,h));
        float fade=edge*(1.-smoothstep(1.75,2.6,h))*(1.-smoothstep(.76,1.12,d));
        float rim=exp(-21.*abs(front-.14))*smoothstep(-.16,.28,fuel);
        flame=(.76*rim+.38*root+.28*smoothstep(.12,.46,front))*fade;
        body=fade*smoothstep(-.06,.22,front);
      }
      if(uAfter>.5) {
        // Timber and torn rubber carry flame. Elsewhere smoke escapes
        // through a crust of ash, lit underneath by embers.
        float live=i>=8?(i==8?.43:(i==9?.014:.18)):((i==0 || i==4) ? 1. : .14);
        float pulse=smoothstep(.22,.74,.5+.28*sin(phase)+.23*sin(.46*phase+salt));
        float burn=live*(.32+.68*pulse)*(1.-smoothstep(.26,1.21+.53*pulse,h));
        flame*=burn;
        body*=burn;
        float baseFade=smoothstep(-.16,.045,at.y+.09*(lace-.5));
        flame*=baseFade;
        body*=baseFade;
        soot*=i>=8 ? .78*(1.-smoothstep(.85,2.4,h)) : .57+.4*roll;
      }
      float hot=clamp(flame*.93+.17*body+.16*exp(-h*2.)-.08*h,0.,1.);
      float mass=soot*1.18+body*.43+flame*3.86;
      float gain=trans*(1.-exp(-mass*stride));
      vec3 smoke=mix(vec3(.006,.005,.006),vec3(.039,.035,.034),smoothstep(.38,.86,knot));
      if(uAfter<.5) smoke+=mix(vec3(.31,.18,.104),vec3(.09,.062,.045),smoothstep(.35,1.6,h))*(.28+roll);
      vec3 fire=mix(vec3(.52,.008,.001),vec3(2.7,.255,.004),smoothstep(.02,.48,hot));
      fire=mix(fire,vec3(7.4,2.77,.27),smoothstep(.48,1.,hot));
      vec3 light=smoke+vec3(.41,.058,.004)*(uAfter>.5 && i>=8 ? .22 : 1.)*exp(-h*1.62)*(1.-.56*d);
      float amount=(body*.43+flame*3.86)/max(.001,mass);
      sum+=gain*mix(light,fire*(uAfter>.5?.38:1.26),amount);
      seen+=gain*t*scale; weight+=gain; trans-=gain;
      if(trans<.035) break;
    }
  }
}
`;
