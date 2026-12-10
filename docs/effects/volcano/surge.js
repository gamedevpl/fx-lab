// Polar profile shared by the rendered breaker and the CPU release curves.
export const BREAKERS = [[-0.94, 0.66], [-2.28, 0.49], [0.67, 0.41]];

export function frontRadius(level, age) {
  return 11.2 - level * 0.68 + age * 6.4;
}

export function frontGain(age, power) {
  return age >= 0 && age <= 6.2 ? power * Math.exp(-age * 0.49) * Math.min(1, age * 9) : 0;
}

// At the middle of the breaker sector the top of the rolled section has turn = pi/2.
export function lipRoot(angle, level, age, power, surfaceLevel) {
  const front = frontRadius(level, age);
  const lobe = Math.max(0, Math.min(1, 0.5 + 0.5 * Math.cos(angle * 2 - 0.72)));
  const gain = frontGain(age, power) * (0.12 + 0.88 * lobe ** 2.1);
  const radius = front + 1.6 * Math.sin(angle * 3 + 0.4) + 0.70 * Math.cos(angle * 5) + 1.10 * gain;
  const edge = 0.13 * Math.sin(angle * 26 + front * 0.15) + 0.18 * Math.cos(angle * 15 - front * 0.15);
  return [Math.cos(angle) * radius, surfaceLevel + 5.07 * gain - 0.27 + edge, Math.sin(angle) * radius];
}

export const SURGE_GLSL = `
float crestRadius(float angle,float radius){return radius+1.6*sin(angle*3.+.4)+.70*cos(angle*5.);}
float crestStrength(float angle){return .12+.88*pow(clamp(.5+.5*cos(angle*2.-.72),0.,1.),2.1);}
`;
