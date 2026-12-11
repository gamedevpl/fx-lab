// Polar profile shared by the rendered breaker and the CPU release curves.
export const BREAKERS = [[-0.94, 0.66], [-2.28, 0.49], [0.67, 0.41]];

export function frontRadius(level, age) {
  return 11.2 - level * 0.68 + age * 6.4;
}

export function frontGain(age, power) {
  return age >= 0 && age <= 6.2 ? power * Math.exp(-age * 0.49) * Math.min(1, age * 9) : 0;
}

function crestRadius(angle, front) {
  const bank=angle+.38*Math.sin(2*angle+.6)+.19*Math.sin(5*angle-.7);
  const reach=2.3*Math.sin(3*bank+.4)+1.2*Math.cos(5*bank-.3)+.58*Math.sin(9*angle+front*.09);
  const speed=.12*Math.sin(angle+.94)*Math.cos(3*bank);
  return front+reach+(front-12)*speed;
}
function crestStrength(angle) {
  const bank=angle+.27*Math.sin(3*angle+.8);
  const lobe=.5+.5*Math.cos(bank*2-.72);
  const broken=.5+.5*Math.sin(5*bank+.9*Math.cos(3*angle));
  return .055+.95*lobe**1.8*(.30+.70*broken);
}
export function surgeHeight(x,z,level,wave) {
  if(!wave || !wave[3]) return level;
  const angle=Math.atan2(z,x), d=Math.hypot(x,z)-crestRadius(angle,wave[0]);
  return level+wave[3]*(3.25*crestStrength(angle)*Math.exp(-d*d/(d<0?12:3.2))-.62*(.22+.78*crestStrength(angle))*Math.exp(-((d+5)**2)/6.25));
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
float crestRadius(float a,float front){
  float bank=a+.38*sin(2.*a+.6)+.19*sin(5.*a-.7);
  float reach=2.3*sin(3.*bank+.4)+1.2*cos(5.*bank-.3)+.58*sin(9.*a+front*.09);
  return front+reach+(front-12.)*.12*sin(a+.94)*cos(3.*bank);
}
float crestStrength(float a){
  float bank=a+.27*sin(3.*a+.8), lobe=.5+.5*cos(bank*2.-.72);
  return .055+.95*pow(max(0.,lobe),1.8)*(.30+.70*(.5+.5*sin(5.*bank+.9*cos(3.*a))));
}
`;
