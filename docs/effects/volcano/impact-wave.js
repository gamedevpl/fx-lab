// Polar sections through the rendered island. The half-float solver and its
// CPU counterpart use the same sub-texel waterline, including while draining.
export const ANVIL_FACE = [.62,7.14,0];
export const COAST_ANGLES=128, COAST_LEVELS=17;
const radiusLimit=24, rockSpeed=28, waterSpeed=7.9, duration=.31;
const tau=2*Math.PI;
const mix=(a,b,t)=>a+(b-a)*t;

export function bakeImpactCoast(shore){
  const n=Math.sqrt(shore.length);
  function height(x,z){
    const u=(x/136+.5)*n-.5,v=(z/136+.5)*n-.5;
    const i=Math.floor(u)+n*Math.floor(v),fx=u-Math.floor(u),fz=v-Math.floor(v);
    return mix(mix(shore[i],shore[i+1],fx),mix(shore[i+n],shore[i+n+1],fx),fz)*40/255-12;
  }
  // R encodes the radius, G the local slope through a two-metre bank section.
  const bytes=new Uint8Array(2*COAST_ANGLES*COAST_LEVELS);
  for(let a=0;a<COAST_ANGLES;a++){
    const dx=Math.cos(tau*a/COAST_ANGLES),dz=Math.sin(tau*a/COAST_ANGLES);
    let r=0,above=height(ANVIL_FACE[0],0),next=0;
    for(let j=0;j<COAST_LEVELS;j++){
      const level=-4*j/(COAST_LEVELS-1);
      while(r<radiusLimit && above>level){
        next=height(ANVIL_FACE[0]+(r+.125)*dx,(r+.125)*dz);
        if(next<=level)break;
        r+=.125;above=next;
      }
      const crossing=r+.125*(above-level)/Math.max(.0001,above-next);
      const sample=(j*COAST_ANGLES+a)*2;
      bytes[sample]=Math.round(255*Math.min(1,crossing/radiusLimit));
      const inner=height(ANVIL_FACE[0]+(crossing-1)*dx,(crossing-1)*dz);
      const outer=height(ANVIL_FACE[0]+(crossing+1)*dx,(crossing+1)*dz);
      bytes[sample+1]=Math.round(255*Math.max(0,Math.min(1,(inner-outer)/4)));
    }
  }
  return bytes;
}
function coastSample(bytes,azimuth,level,channel){
  const angle=azimuth/tau*COAST_ANGLES,k=Math.floor(angle);
  const a=((k%COAST_ANGLES)+COAST_ANGLES)%COAST_ANGLES,b=(a+1)%COAST_ANGLES;
  const row=Math.min(1,Math.max(0,-level/4))*(COAST_LEVELS-1),lo=Math.floor(row),hi=Math.min(COAST_LEVELS-1,lo+1);
  const at=j=>mix(bytes[2*(j*COAST_ANGLES+a)+channel],bytes[2*(j*COAST_ANGLES+b)+channel],angle-k);
  return mix(at(lo),at(hi),row-lo)/255;
}
export function coastRadius(bytes,azimuth,level){
  return coastSample(bytes,azimuth,level,0)*radiusLimit;
}

// x,z are horizontal offsets from the hammer. The speed and vertical scale
// model a compressive pulse travelling through the basalt under its surface.
export function rockArrival(x,y,z){
  return Math.hypot(x+.10*z,.81*(y-ANVIL_FACE[1]),.95*z)/rockSpeed;
}
export const waterDuration=.52;
export function pulse(age,span=duration){
  const u=Math.max(0,Math.min(1,age/span));
  return 16*u*u*(1-u)*(1-u);
}
export function updateBankTransfer(coast,site,level){
  const boundary=coastRadius(coast,site.angle,level),off=site.r-boundary;
  if(off<0 || off>=3.3)return false;
  const slope=coastSample(coast,site.angle,level,1);
  // The receiving face follows the bank normal. Narrow shoulders split the
  // impulse sideways, while exposed faces receive most of its momentum.
  const da=tau/COAST_ANGLES;
  const gradient=(coastRadius(coast,site.angle+da,level)-coastRadius(coast,site.angle-da,level))/(2*da*boundary);
  const inverse=1/Math.hypot(1,gradient);
  site.nx=(site.dx+gradient*site.dz)*inverse;
  site.nz=(site.dz-gradient*site.dx)*inverse;
  const exposure=(.80*site.nx+.60*site.nz)**2;
  site.arrival=rockArrival(site.dx*boundary,level,site.dz*boundary)+off/waterSpeed;
  site.gain=(.46+.98*slope)*(.40+.82*exposure)*(1-off/3.3)**.8;
  return true;
}

export const SOLID_WAVE = `
uniform vec4 uImpactWave; // most recent and previous (age, strength)
const vec3 waveOrigin=vec3(${ANVIL_FACE.map(v=>v.toFixed(3)).join(",")});
float rockArrival(vec3 p){
  vec3 d=p-waveOrigin;
  return length(vec3(d.x+.10*d.z,.81*d.y,.95*d.z))/${rockSpeed.toFixed(1)};
}
float impactPulse(float age){
  float u=clamp(age/${duration},0.,1.);
  return 16.*u*u*(1.-u)*(1.-u);
}
float frontAt(float arrival){
  return uImpactWave.y*impactPulse(uImpactWave.x-arrival)+uImpactWave.w*impactPulse(uImpactWave.z-arrival);
}
`;
export const WATER_WAVE = `
${SOLID_WAVE}
uniform sampler2D uImpactCoast;
float waterPulse(float age){
  float u=clamp(age/${waterDuration},0.,1.);return 16.*u*u*(1.-u)*(1.-u);
}
float waterFront(float arrival){
  return uImpactWave.y*waterPulse(uImpactWave.x-arrival)+uImpactWave.w*waterPulse(uImpactWave.z-arrival);
}
float sourceToWater(vec2 p,float level,out float offshore,out float coupling,out vec2 normal){
  vec2 d=p-waveOrigin.xz;
  float r=max(length(d),.0001);
  vec2 uv=vec2(atan(d.y,d.x)/6.28318530718+.5/${COAST_ANGLES}.,
    (.5+clamp(-level/4.,0.,1.)*${COAST_LEVELS-1}.)/${COAST_LEVELS}.);
  vec2 bankSection=textureLod(uImpactCoast,uv,0.).rg;
  float edge=bankSection.r*${radiusLimit}.;
  vec2 stepUv=vec2(1./${COAST_ANGLES}.,0.);
  float gradient=(textureLod(uImpactCoast,uv+stepUv,0.).r-textureLod(uImpactCoast,uv-stepUv,0.).r)*
    ${radiusLimit}./(2.*6.28318530718/${COAST_ANGLES}.*max(edge,.1));
  vec2 dir=d/r;
  normal=normalize(dir-gradient*vec2(-dir.y,dir.x)+vec2(.00001));
  float facing=dot(normal,vec2(.8,.6));
  coupling=(.46+.98*bankSection.g)*(.40+.82*facing*facing);
  offshore=r-edge;
  vec2 bank=waveOrigin.xz+d*(edge/r);
  return rockArrival(vec3(bank.x,level,bank.y))+max(0.,offshore)/${waterSpeed};
}
`;
