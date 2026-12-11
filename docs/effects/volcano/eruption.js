// The same fissures drive the authored ejecta and the GPU fields. Distance
// in metres, delay from the start of the eruption, velocity in m/s.
export const fissures = [
  {x:-16, z: -6, radius:4.7, delay:0,    speed:23, azimuth:-2.99, arc:1.04},
  {x:  7, z:-16, radius:4.2, delay:.24,  speed:28, azimuth:-.81,  arc:.66},
  {x: -8, z:-17, radius:5.5, delay:.59,  speed:34, azimuth:-1.84, arc:.47},
  {x:18.5,z: -7, radius:3.4, delay:1.18, speed:19, azimuth:-.17,  arc:1.18},
  {x:-19, z:  5, radius:3.8, delay:1.57, speed:22, azimuth: 2.71, arc:.95},
];

// Use a separate deterministic variation for each branch. Neither a seek
// nor a change to the ambient embers should move a vent.
export function eruptionBranch(i) {
  const mouth=fissures[i%fissures.length];
  const phase=Math.floor(i/fissures.length);
  const twist=2.399963*i+1.12*phase;
  const r=mouth.radius*(.21+.182*phase);
  const x=mouth.x+r*Math.cos(twist);
  const z=mouth.z+r*Math.sin(twist);
  const azimuth=mouth.azimuth+mouth.arc*Math.sin(twist)*1.12;
  const delay=mouth.delay+phase*.086+.047*(1+Math.cos(twist*3.1));
  const vertical=mouth.speed*(.76+.22*Math.cos(twist*.7)+.09*(phase===0));
  const outward=2.9+mouth.arc*4.3+2.6*Math.sin(twist*1.6);
  return {x,z,azimuth,delay,vertical,outward};
}

// Compile static vent data into all three kernels. No per-step vent upload.
export const ventSource=`
fn ventField(p:vec2f,power:f32)->f32{
  if(power<.18){return 0.;}
  let age=-log(power)/.45;
  let mouths=array(${fissures.map(m=>'vec4f('+[m.x,m.z,m.radius,m.delay].join(',')+')').join(',')});
  var pressure=0.;
  for(var i=0u;i<${fissures.length}u;i++){
    let vent=mouths[i];
    let dt=age-vent.w;
    if(dt<0. || dt>2.1){continue;}
    let q=(p-vent.xy)/vent.z;
    let pulse=smoothstep(.0,.21,dt)*(1.-smoothstep(.42,2.1,dt));
    pressure+=pulse*exp(-dot(q,q)*.83);
  }
  return pressure;
}`;
