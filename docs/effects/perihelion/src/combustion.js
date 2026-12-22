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
    [Array.from(ruinSmoke.slice(i*4,i*4+3)),[.92,.41,1.74,1.4,.62,.20][k]]);
  ashes.splice(2,0,[verge(-3.3,-46),.59],[verge(9.8,-54),1.91]);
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
      data[4*i+3] = flame*(.95+.075*Math.sin(time*6+i)+.048*Math.sin(time*13+i*5));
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
  vec2 wind=uAfter>.5 ? vec2(-.33,-.26) : vec2(.04,-.35+1.12*smoothstep(.193,.219,uTau));
  for(int i=0;i<8;i++) {
    vec4 source=uHearth[i];
    float scale=source.w;
    if(scale<.045 || trans<.035) continue;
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
    int count=uAfter>.5?46:26;
    float stride=(t1-t0)/float(count);
    float phase=clock*(1.17+.28*sin(float(i)*4.))+float(i)*17.31;
    for(int j=0;j<count;j++) {
      float t=t0+(float(j)+mix(.5,jitter,.46))*stride;
      vec3 at=rel+path*t;
      float h=max(0.,at.y);
      float spread=.55+.23*h;
      if(dot(at.xz,at.xz)>spread*spread*2.7) continue;
      vec3 q=vec3(at.x+.21*sin(h*3.1+phase*2.7),h-phase*1.35,at.z+.12*cos(h*4.-phase));
      vec3 curl=vec3(noise3(q+3.),noise3(q.yzx+17.),noise3(q.zxy+31.))-.5;
      vec2 off=at.xz+curl.xz*(.19+.35*h);
      float d=length(off*vec2(.78,1.21))/spread;
      d*=.91+.29*sin(float(i)*7.);
      if (d>1.36) continue;
      float roll=fbm3(q*vec3(2.4,1.7,2.4)+curl*1.26);
      float fray=noise3(q*vec3(7.7,3.6,7.7)+roll*2.8+curl*2.);
      float knot=roll*.66+fray*.34;
      float edge=smoothstep(-.16,.06,at.y)*(1.-smoothstep(3.,5.7,h));
      float soot=smoothstep(.18,.69,roll+.11-.44*d+.41*(fray-.5))*edge;
      soot*=1.-smoothstep(.94,1.34,d);
      float tongues=noise3(q*vec3(7.5,3.8,7.6)+1.6*curl+roll);
      float coal=fbm3(vec3(at.xz*4.3,float(i)*14.));
      float fuel=.78-1.06*d-.56*h+1.67*(knot-.48)+.76*(tongues-.5)+.87*(coal-.5);
      float heat=smoothstep(.035,.67,fuel)*edge;
      float mass=soot*1.88+heat*5.5;
      float gain=trans*(1.-exp(-mass*stride));
      vec3 smoke=mix(vec3(.026,.017,.013),vec3(.061,.069,.083),roll*roll);
      if(uAfter<.5) smoke+=vec3(.39,.21,.115)*(.3+roll);
      vec3 fire=mix(vec3(.92,.018,.001),vec3(3.2,.39,.015),smoothstep(.0,.53,heat));
      fire=mix(fire,vec3(8.,4.1,.95),smoothstep(.44,1.,heat));
      vec3 light=smoke+vec3(.60,.071,.008)*exp(-h*1.84)*(1.-.6*d);
      sum+=gain*mix(light,fire,heat*(uAfter>.5?.23:1.));
      seen+=gain*t*scale; weight+=gain; trans-=gain;
      if(trans<.035) break;
    }
  }
}
`;
