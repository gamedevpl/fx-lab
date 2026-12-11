// Each lattice cell owns a single vent. Use the same unsigned integer operations
// in JS and GLSL so a rupture cannot drift out of step with its sound.
const saltX=1664525,saltZ=1013904223,saltMix=2246822519;
const rupture=.72;
function ventSeed(x,z){
  let h=(Math.imul(x,saltX)^Math.imul(z,saltZ))>>>0;
  h=Math.imul(h^(h>>>16),saltMix)>>>0;
  return (h^(h>>>13))>>>0;
}
export const BUBBLE_GLSL=`
vec2 bubbleSeed(ivec2 cell){
  uint h=uint(cell.x)*${saltX}u ^ uint(cell.y)*${saltZ}u;
  h=(h^(h>>16u))*${saltMix}u;
  h=h^(h>>13u);
  return vec2(h&1023u,(h>>10u)&1023u)/1024.;
}
const float rupture=${rupture};
`;
export function bubbleSites(){
  const sites=[];
  for(let z=-10;z<10;z++)for(let x=-10;x<10;x++){
    const h=ventSeed(x,z),a=(h&1023)/1024,b=((h>>>10)&1023)/1024;
    if(a<=.62)continue;
    const px=(x+.25+a*.5)/.17,pz=(z+.25+b*.5)/.17;
    if(Math.hypot(px,pz)<55)sites.push({x:px,z:pz,rate:.18+b*.14,phase:a*7});
  }
  return sites;
}
export function ruptured(site,start,end){
  return Math.floor(start*site.rate+site.phase-rupture)<Math.floor(end*site.rate+site.phase-rupture);
}
