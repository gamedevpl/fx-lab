// The same bounded source-to-receiver query drives metal, basalt and air.
// The heightfield is already resident for the lake. Near the forge, joint
// endpoints come from the current IK pose and the table uses its model dimensions.
export const FORGE_LIGHT = `
layout(std140) uniform ForgeLights { vec4 uPatches[4],hotTongue,hotVent,uBody[24],hotLeak,farVent; };
uniform sampler2D uTerrain;
float alongRay(vec3 p,vec3 d,vec3 c){
  return clamp(dot(c-p,d)/max(dot(d,d),.000001),0.,1.);
}
float ellipsoid(vec3 p,vec3 d,vec3 c,vec3 axes){
  vec3 o=(p-c)/axes, v=d/axes;
  return smoothstep(.83,1.08,length(o+v*alongRay(o,v,vec3(0))));
}
float bodyShadow(vec3 p,vec3 d,vec4 a,vec4 b){
  vec3 axis=b.xyz-a.xyz;
  float t=alongRay(p,d,a.xyz+axis*.5);
  // Closest pair on a ray segment and the joint axis, including its two caps.
  float k=dot(d,axis), aa=max(dot(d,d),1.e-6), bb=max(dot(axis,axis),1.e-6);
  vec3 r=p-a.xyz;
  float denom=aa*bb-k*k;
  if(denom>1.e-7)t=clamp((k*dot(axis,r)-bb*dot(d,r))/denom,0.,1.);
  float s=clamp(dot(p+t*d-a.xyz,axis)/bb,0.,1.);
  vec3 center=a.xyz+s*axis;
  float gap=length(p+alongRay(p,d,center)*d-center);
  return smoothstep(.80,1.05,gap/mix(a.w,b.w,s));
}
// World XZ to the iron head's local frame (the timber stays fixed).
vec2 ironAxes(vec2 xz){return mat2(.771246,-.636537,.636537,.771246)*xz;}
float sourceVisibility(vec3 p,vec3 source){
  vec3 d=source-p;
  float v=1.;
  if(dot(d.xz,d.xz)>.16){
    for(int j=1;j<=6;j++){
      vec3 q=p+d*(float(j)/7.);
      float h=textureLod(uTerrain,q.xz/136.+.5,0.).r*40.-12.;
      v=min(v,smoothstep(-.28,.04,q.y-h));
    }
  }
  vec3 center=vec3(.05,7.15,0.);
  if(length(p+d*alongRay(p,d,center)-center)>1.65 || v<.01)return v;
  v=min(v,ellipsoid(p,d,vec3(.62,6.42,0.),vec3(.38,.25,.43)));
  vec3 headPos=p,headRay=d;
  headPos.xz=ironAxes(p.xz-vec2(.62,0.));headRay.xz=ironAxes(d.xz);
  v=min(v,ellipsoid(headPos,headRay,vec3(0.,6.79,0.),vec3(.20,.24,.25)));
  v=min(v,ellipsoid(headPos,headRay,vec3(0.,6.99,-.48),vec3(.19,.084,.48)));
  // A slab gives the heel and its flat top a straight shadow edge.
  vec3 inv=1./(headRay+mix(vec3(-.00001),vec3(.00001),step(vec3(0),headRay)));
  vec3 lo=(vec3(-.30,6.96,-.27)-headPos)*inv, hi=(vec3(.30,7.115,.58)-headPos)*inv;
  vec3 entry=min(lo,hi), leave=max(lo,hi);
  if(max(0.,max(entry.x,max(entry.y,entry.z)))<min(1.,min(leave.x,min(leave.y,leave.z))))return 0.;
  for(int j=0;j<12;j++)v=min(v,bodyShadow(p,d,uBody[j*2],uBody[j*2+1]));
  return v;
}
vec4 forgeSource(int i){
  if(i==7)return farVent;
  if(i==6)return hotLeak;
  if(i==5)return hotVent;
  vec4 s=i==4?hotTongue:uPatches[min(i,3)];
  s.y+=i==4?.06:.032;
  return s;
}
float irradiance(int i,vec3 p,vec4 src){
  float d2=dot(src.xyz-p,src.xyz-p);
  float falloff=src.w/(1.+d2*(i>=5?.10:(i==4?1.3:10.)));
  if(falloff<.003)return 0.;
  return falloff*sourceVisibility(p,src.xyz);
}
float scatteredForgeLight(vec3 p){
  float light=0.;
  for(int i=0;i<8;i++)light+=irradiance(i,p,forgeSource(i));
  return light;
}
`;
