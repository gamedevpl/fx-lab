// Polar profile shared by the rendered breaker and the CPU release curves.
export const BREAKERS = [[-0.94, 0.66], [-2.28, 0.49], [0.67, 0.41]];

export function frontRadius(level, age) {
  return 11.2 - level * 0.68 + age * 6.4;
}

export function frontGain(age, power) {
  return age >= 0 && age <= 6.2 ? power * Math.exp(-age * 0.49) * Math.min(1, age * 9) : 0;
}

function crestRadius(angle, front) {
  return front + 1.6*Math.sin(angle*3+.4)+.70*Math.cos(angle*5)
    +.64*Math.sin(angle*7+front*.073)+.32*Math.cos(angle*11-front*.14);
}
function crestStrength(angle) {
  const lobe=.5+.5*Math.cos(angle*2-.72);
  return (.12+.88*lobe**2.1)*(.78+.14*Math.sin(angle*5+.38)+.08*Math.cos(angle*9));
}
export function surgeHeight(x,z,level,wave) {
  if(!wave || !wave[3]) return level;
  const angle=Math.atan2(z,x), d=Math.hypot(x,z)-crestRadius(angle,wave[0]);
  return level+wave[3]*(3.25*crestStrength(angle)*Math.exp(-d*d/(d<0?12:3.2))-.62*Math.exp(-((d+5)**2)/6.25));
}
// At the middle of the breaker sector the top of the rolled section has turn = pi/2.
export function lipRoot(angle, level, age, power, surfaceLevel) {
  const front = frontRadius(level, age);
  const gain = frontGain(age, power) * crestStrength(angle);
  const radius = crestRadius(angle, front) + 1.10 * gain;
  const edge = 0.13 * Math.sin(angle * 26 + front * 0.15) + 0.18 * Math.cos(angle * 15 - front * 0.15);
  return [Math.cos(angle) * radius, surfaceLevel + 5.07 * gain - 0.27 + edge, Math.sin(angle) * radius];
}

export const SURGE_GLSL = `
float crestRadius(float angle,float radius){return radius+1.6*sin(angle*3.+.4)+.70*cos(angle*5.)+.64*sin(angle*7.+radius*.073)+.32*cos(angle*11.-radius*.14);}
float crestStrength(float angle){return (.12+.88*pow(clamp(.5+.5*cos(angle*2.-.72),0.,1.),2.1))*(.78+.14*sin(angle*5.+.38)+.08*cos(angle*9.));}
`;
