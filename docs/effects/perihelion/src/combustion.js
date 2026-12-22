// Each emitter is attached to world geometry. Both the smoke pass and
// the surface shader receive the same animated fuel and position.
import { meshHeight, smoothstep } from "../scene/terrain.js";
import { fencePost } from "../scene/thermal.js";
import { toWorld } from "./farm.js";

const rail = (post, height) => {
  const [x,y,z] = fencePost(post);
  return [x,y+height,z];
};
const verge = (x,z) => [x,meshHeight(x,z)+.08,z];
const sites = [
  [rail(2,.7),.67], [rail(3,1.04),.85], [rail(5,.32),1.06],
  [toWorld(4.6,3.54,3.3),1.68], [verge(10.6,-53),2.65],
  [verge(12.2,-38),2.0], [verge(-5.3,-56),1.73], [verge(9.8,-24.5),1.46]
];

export function hearths(ruinSmoke) {
  const ashes = [5,4,3,2,1,0].map((i,k) =>
    [Array.from(ruinSmoke.slice(i*4,i*4+3)),[.83,.43,1.51,1.25,1.04,.15][k]]);
  ashes.splice(2,0,[verge(-3.3,-46),.46],[verge(9.8,-54),1.25]);
  const data = new Float32Array(32);
  return now => {
    data.fill(0);
    if (!now.lit || now.ridge || now.above || (now.after && !now.home)) return data;
    const time = now.home ? (now.tau-170)*.5 : now.tau*14;
    (now.home ? ashes : sites).forEach(([p,size],i) => {
      const start = .022+.012*((i*3)%5);
      const rise = now.home ? 1 : smoothstep(start,start+.065,now.tau);
      const gust = now.home ? 0 : smoothstep(.19,.225,now.tau);
      const flame = size*rise*(1-gust);
      data.set(p,4*i);
      data[4*i+3] = flame*(1+.013*Math.sin(time*6+i)+.009*Math.sin(time*13+i*5));
    });
    return data;
  };
}

export const combustionGLSL = /* glsl */ `
uniform vec4 uHearth[8];
// A short ray through a sheared plume. Fine tongues draw heat from a
// broader fuel bed. Soot shares the curl and survives above the flame.
void fires(vec3 rd,float stop,float jitter,inout vec3 sum,inout float trans,inout float seen,inout float weight) {
  float clock=uAfter>.5 ? (uTau-170.)*.61 : uTau*18.;
  vec2 wind=uAfter>.5 ? vec2(-.24,-.31) : vec2(.04,-.35+1.12*smoothstep(.193,.219,uTau));
  for(int i=0;i<8;i++) {
    vec4 source=uHearth[i];
    float scale=source.w;
    if(scale<.045 || trans<.035) continue;
    // A long spill, a small heap and a broken roof have different beds.
    float salt=float(i)*17.31;
    float angle=salt+1.1;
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
      float spread=.72+.17*h;
      if(dot(at.xz,at.xz)>spread*spread*3.) continue;
      float rise=phase*1.72;
      // The unburnt gaps stay fixed between the logs. Different parts of
      // the same flame lift together, curling back towards the smoke column.
      vec3 flow=vec3(at.x,h-rise,at.z);
      vec3 swirl=flow*vec3(2.1,1.6,2.1);
      vec3 curl=vec3(noise3(swirl+3.),noise3(swirl.yzx+17.),noise3(swirl.zxy+31.))-.5;
      vec2 uv=at.xz+curl.xz*(.07+.38*h)+vec2(.17,.13)*sin(2.9*h-phase*3.1)*min(1.,h);
      vec3 q=vec3(uv.x,h-rise,uv.y);
      float roll=fbm3(q*vec3(2.8,1.64,2.8)+curl*.94);
      float lace=noise3(q*vec3(9.2,4.7,9.2)+2.3*curl+roll);
      float knot=roll*.66+lace*.34;
      float d=length(uv*vec2(.84,1.22));
      float edge=smoothstep(-.16,.045,at.y)*(1.-smoothstep(3.,5.65,h));
      float veil=1.-smoothstep(1.35,1.68,max(abs(at.x),abs(at.z)));
      float billow=1.-smoothstep(.41,1.25,d/spread+2.05*(.51-knot));
      float soot=billow*edge*veil*smoothstep(.15,1.76,h);
      float flame=0., body=0.;
      if(h<2.7 && d<1.17) {
        vec2 bed=vec2(dot(uv,axis),dot(uv,vec2(-axis.y,axis.x)));
        float coal=fbm3(vec3(bed*vec2(4.5,8.),salt));
        float taper=mix(.9,1.38,.5+.5*cos(salt*3.1));
        float depth=length(bed*vec2(.73,taper));
        float slope=mix(.34,.59,.5+.5*cos(salt+.6));
        float sheet=lobes(vec3(uv.x*7.1,2.5*(h-rise),uv.y*8.6)+curl*.9+roll*1.6);
        float fray=noise3(q*vec3(19.,7.,19.)+curl*2.+3.7*sheet);
        float fork=mix(abs(bed.y+.34*bed.x+.13*sin(bed.x*9.+salt)),depth,.61);
        float fuel=.62+.095*lean-1.09*fork-slope*h+1.04*(coal-.51)+1.38*(knot-.5);
        // A thin luminous reaction sheet encloses the burning gas.
        float front=fuel+.52*(sheet-.51)+.33*(fray-.5);
        float root=smoothstep(.0,.54,front)*(1.-smoothstep(.18,1.14,h));
        float fade=edge*(1.-smoothstep(1.85,2.7,h))*(1.-smoothstep(.8,1.15,d));
        float rim=exp(-19.*abs(front-.13))*smoothstep(-.18,.26,fuel);
        flame=(.93*rim+.48*root+.31*smoothstep(.07,.34,front))*fade;
        body=fade*smoothstep(-.08,.20,front);
      }
      float hot=clamp(flame*.94+.15*body,0.,1.);
      float mass=soot*1.86+body*.51+flame*4.32;
      float gain=trans*(1.-exp(-mass*stride));
      vec3 smoke=mix(vec3(.006,.005,.006),vec3(.055,.058,.068),smoothstep(.38,.86,knot));
      if(uAfter<.5) smoke+=vec3(.31,.18,.104)*(.28+roll);
      vec3 fire=mix(vec3(.52,.008,.001),vec3(2.7,.255,.004),smoothstep(.02,.48,hot));
      fire=mix(fire,vec3(7.5,3.55,.48),smoothstep(.48,1.,hot));
      vec3 light=smoke+vec3(.48,.043,.004)*exp(-h*1.88)*(1.-.56*d);
      float amount=(body*.51+flame*4.32)/max(.001,mass);
      sum+=gain*mix(light,fire*(uAfter>.5?.37:1.),amount);
      seen+=gain*t*scale; weight+=gain; trans-=gain;
      if(trans<.035) break;
    }
  }
}
`;
