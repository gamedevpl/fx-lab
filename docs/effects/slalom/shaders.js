// Top-left origin throughout the atlases and the RGB-D framebuffer.
export const interpolate = `#version 300 es
precision highp float;
uniform sampler2D rgbA, rgbB, depthA, depthB, velocity;
uniform float frame;
in vec2 vUv;
out vec4 result;

vec2 tile(float id, float cols, vec2 uv, vec2 pixels) {
  vec2 edge = 0.5 / pixels;
  vec2 cell = vec2(mod(id, cols), mod(floor(id / cols), cols));
  return (cell + clamp(uv, edge, 1.0-edge)) / cols;
}
vec2 motion(float id, vec2 uv) {
  vec2 rg = texture(velocity, tile(id, 8., uv, vec2(128,72))).rg;
  return (rg * 255. - 128.) * 0.25 / vec2(512,288);
}
void main() {
  float i = floor(frame), f = fract(frame);
  vec2 delta = motion(i, vUv);
  delta = motion(i, vUv - f * delta);
  vec2 a = tile(i, 4., vUv - f * delta, vec2(512,288));
  vec2 b = tile(min(i + 1., 63.), 4., vUv + (1.-f) * delta, vec2(512,288));
  float za = texture(depthA, a).r, zb = texture(depthB, b).r;
  // Do not interpolate a depth value with the empty space behind the skier.
  float t = (za == 0.) != (zb == 0.) ? step(.5, f) : f;
  vec3 colour = mix(texture(rgbA, a).rgb, texture(rgbB, b).rgb, t);
  result = vec4(colour, mix(za, zb, t));
}`;

const shared = `
uniform highp sampler2D pose;
uniform vec2 viewport, centre, angles;
uniform float zoom, size, density, divider, spacing;
const vec2 pixels = vec2(512., 288.);
const float radius = .76;
// Outside the filmed crop, fade the edge into the snow. Mirroring the
// source repeats the skier upside down on tall phone displays.
vec4 sampleFrame(vec2 uv) {
  vec2 d = abs(uv-.5);
  float edge = max(d.x,d.y);
  vec4 c = texture(pose,uv);
  c.rgb = mix(c.rgb,vec3(.77,.81,.86),smoothstep(.48,.54,edge));
  c.rgb *= 1.-.89*smoothstep(.435,.85,edge);
  if (edge>.5) c.a = 0.;
  return c;
}
float hash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(.1031,.1030,.0973));
  h += dot(h,h.yzx + 33.33);
  return fract((h.x+h.y)*h.z);
}
`;

export const background = `#version 300 es
precision highp float;
${shared}
uniform int stage;
out vec4 result;

// Project a field of snow grains onto a continuous slope. The vanishing
// point moves with the orbit and there is no edge to the ground plane.
vec3 slope(vec2 p) {
  vec3 sky = vec3(.016,.038,.084) + vec3(.058,.136,.208)*exp(-dot(p,p)*3.2);
  float horizon = .02 - .66*angles.y + .055*p.x;
  float y = max(p.y - horizon, .008);
  vec2 grid = vec2(p.x*10., 9.) / y;
  float a = angles.x;
  grid = mat2(cos(a),sin(a),-sin(a),cos(a))*grid;
  vec2 cell = floor(grid);
  vec2 jitter = vec2(hash(cell),hash(cell.yx+53.));
  float d = length(fract(grid)-.15-.7*jitter);
  float light = (1.-smoothstep(.044,.145,d)) * smoothstep(.01,.32,y);
  sky += vec3(.38,.72,1.)*light*(.15+.68*jitter.y);
  return sky;
}
void main() {
  vec2 px = vec2(gl_FragCoord.x, viewport.y-gl_FragCoord.y);
  vec2 q = (px-centre)/zoom;
  vec2 uv = q/pixels+.5;
  vec4 samplePt = sampleFrame(uv);
  vec3 colour = samplePt.rgb;
  vec3 night = slope((px-centre)/viewport.y);
  if (px.x < divider || stage == 0) {
    result = vec4(colour,1.);
  } else if (stage == 1) {
    float z = smoothstep(.185,.88,samplePt.a);
    vec3 heat = mix(vec3(.087,.38,1.),vec3(.11,.96,.81),smoothstep(.0,.51,z));
    heat = mix(heat,vec3(1.,.34,.08),smoothstep(.51,1.,z));
    result = vec4(mix(night+colour*.13,heat,step(.05,samplePt.a)),1.);
  } else {
    result = vec4(night*.52,1.);
  }
}`;

export const project = `#version 300 es
precision highp float;
${shared}
uniform int cols;
uniform float border;
out vec2 sourceOffset;
out vec3 tint;
flat out int snow;
void main() {
  vec2 cell = vec2(gl_VertexID % cols,gl_VertexID / cols) - border;
  vec2 original = (cell+.5)*spacing;
  vec2 p = (original-centre)/zoom;
  gl_Position = vec4(3.,3.,3.,1.);
  gl_PointSize = 1.;
  if (hash(cell) >= density) return;
  vec4 samplePt = sampleFrame(p/pixels+.5);
  float depth = samplePt.a;
  // At the reference angle the whole frame fits on one grid. As the
  // camera moves, the back layer continues behind the visible skier.
  bool front = all(equal(angles,vec2(0.)));
  snow = gl_InstanceID == 0 && !front ? 1 : 0;
  // Bright snow inside the coarse silhouette belongs to the back layer.
  if (!front && snow == 0 && (depth == 0. || samplePt.g > .79)) return;
  float ca=cos(angles.x), sa=sin(angles.x), ce=cos(angles.y), se=sin(angles.y);
  vec2 screen = original;
  float z = depth > 0. ? (depth*127.5-51.)*.72 : -185.;
  if (snow == 1) {
    // The snow recedes from the boots towards the top of the frame.
    float distance = clamp((110.-p.y)*.54,-42.,148.);
    screen += zoom*distance*vec2(sa,-se);
    z = -350.;
  } else if (!front) {
    // Unproject the estimated front surface, then rotate around the skier.
    const float lens = 565.;
    p *= 1.-z/lens;
    float v = sa*p.x+ca*z;
    vec3 r = vec3(ca*p.x-sa*z,ce*p.y+se*v,ce*v-se*p.y);
    screen = centre + r.xy*zoom*lens/(lens-r.z);
    z = r.z;
  }
  tint = samplePt.rgb;
  sourceOffset = original - screen;
  gl_Position = vec4((2.*screen/viewport-1.)*vec2(1.,-1.),-z/750.,1.);
  // Rotation changes the projected centres and depth, never the radius.
  gl_PointSize = 2.*radius*spacing*size;
}`;

export const discs = `#version 300 es
precision highp float;
${shared}
in vec2 sourceOffset;
in vec3 tint;
flat in int snow;
out vec4 result;
void main() {
  if (gl_FragCoord.x < divider) discard;
  vec2 local = gl_PointCoord*2.-1.;
  float r2 = dot(local,local);
  if (r2 >= 1.) discard;
  vec2 px = vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y);
  // Carry the original colour patch with each projected disc.
  vec2 offset = sourceOffset + local*(radius*spacing)*(1.-size);
  vec2 uv = (px+offset-centre)/zoom/pixels+.5;
  vec3 colour = sampleFrame(uv).rgb;
  float turn = length(angles);
  if (snow == 1) {
    // A single view cannot tell us what was behind the skier. Extend
    // the snow over the centre of the piste and shade the sloping grid
    // in blue as it turns away, making the separated layers easier to see.
    vec2 p = abs(uv-.5);
    float field = 1.-smoothstep(.26,.46,p.x);
    vec3 fill = vec3(.887,.904,.92)*(1.-.89*smoothstep(.435,.85,p.y));
    colour = mix(colour,fill,field*smoothstep(0.,.025,turn));
    float light = .035+.16*exp(-dot(p,p)*6.);
    float slope = smoothstep(.5,.82,uv.y);
    vec3 blue = vec3(.27,.58,.94)*(light+.12*(1.-r2)+slope*.13);
    colour = mix(colour,blue,smoothstep(.04,.62,turn));
  } else {
    // The local patch resolves to a single lit colour at oblique angles.
    float side = smoothstep(0.,.42,turn);
    vec3 lit = tint + .37*tint*(1.-tint) + vec3(.05,.085,.12);
    colour = mix(colour,lit,side);
  }
  float rim = smoothstep(.87,1.,r2);
  gl_FragDepth = gl_FragCoord.z + (rim > 0. ? .15+.2*rim : 0.);
  result = vec4(colour,1.-rim);
}`;
