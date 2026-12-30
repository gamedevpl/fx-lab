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
float reveal() {
  float front = 1.-smoothstep(.0,.32,length(angles));
  return front * smoothstep(.49,1.,size) * smoothstep(.48,1.,density);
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
  } else if (spacing > 0.) {
    // At the locked angle the snow and the skier share one sample grid.
    result = vec4(night*.52,1.);
  } else if (stage == 1) {
    float z = smoothstep(.185,.88,samplePt.a);
    vec3 heat = mix(vec3(.087,.38,1.),vec3(.11,.96,.81),smoothstep(.0,.51,z));
    heat = mix(heat,vec3(1.,.34,.08),smoothstep(.51,1.,z));
    result = vec4(mix(night+colour*.13,heat,step(.05,samplePt.a)),1.);
  } else {
    // At the reference angle the background comes from the same frame.
    // Mask the skier out: only the point pass can fill the silhouette.
    float empty = 1.-step(.42,samplePt.a);
    result = vec4(mix(night,colour,empty*reveal()),1.);
  }
}`;

export const project = `#version 300 es
precision highp float;
${shared}
out vec4 tint;
void main() {
  if (spacing > 0.) {
    // At zero rotation the reprojection is the identity. Keep every
    // sample centre fixed and use its depth to order overlapping discs.
    int cols = int(ceil(viewport.x/spacing));
    vec2 pos = (vec2(gl_VertexID % cols,gl_VertexID / cols)+.5)*spacing;
    float depth = sampleFrame((pos-centre)/zoom/pixels+.5).a;
    gl_Position = vec4((2.*pos/viewport-1.)*vec2(1.,-1.),-depth*.28,1.);
    gl_PointSize = 2.*radius*spacing*size;
    tint = vec4(1.);
    return;
  }
  ivec2 ij = ivec2(gl_VertexID % 512, gl_VertexID / 512);
  vec4 c = texelFetch(pose,ij,0);
  vec2 p = vec2(ij)+.5-.5*pixels;
  float matched = reveal();
  // Gradually introduce fine samples as the discs close up.
  bool coarse = ij.x % 3 == 0 && ij.y % 3 == 0;
  float detail = smoothstep(.52,.98,size) * (1.-smoothstep(1.,1.95,size));
  gl_PointSize = 1.;
  gl_Position = vec4(3.,3.,3.,1.);
  if (c.a == 0. || hash(p)>density || (!coarse && detail < .02)) return;
  float z = (c.a * 127.5 - 51.)*.63;
  vec2 jitter = vec2(hash(p+3.),hash(p-9.))-.5;
  p += jitter*(1.-matched)*.87;
  float ca=cos(angles.x), sa=sin(angles.x), ce=cos(angles.y), se=sin(angles.y);
  // Undo the pinhole projection first, so that zero rotation lands a
  // sample back on its own pixel regardless of estimated depth.
  const float lens = 565.;
  p *= 1.-z/lens;
  float v = sa*p.x+ca*z;
  vec3 r = vec3(ca*p.x-sa*z,ce*p.y+se*v,ce*v-se*p.y);
  float k = zoom*lens / (lens-r.z);
  vec2 screen = centre + k*r.xy;
  gl_Position = vec4((2.*screen/viewport-1.)*vec2(1.,-1.),-r.z/550.,1.);
  float pitch = coarse ? mix(3.35,1.,detail) : detail;
  gl_PointSize = max(1., k*2.15*pitch*size);
  vec3 lit = c.rgb*(1.+.38*(1.-c.rgb)) + vec3(.060,.105,.15);
  tint = vec4(mix(lit,c.rgb,matched), min(1.,pitch*1.6));
}`;

export const discs = `#version 300 es
precision highp float;
${shared}
in vec4 tint;
out vec4 result;
void main() {
  if (gl_FragCoord.x < divider) discard;
  vec2 local = gl_PointCoord*2.-1.;
  float r2 = dot(local, local);
  if (r2 >= 1.) discard;
  if (spacing > 0.) {
    // Each disc carries the same local patch of colour as it grows.
    // At 1x every patch maps exactly back to its source texels.
    vec2 px = vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y);
    vec2 offset = local * (radius*spacing) * (1.-size);
    vec3 colour = sampleFrame((px+offset-centre)/zoom/pixels+.5).rgb;
    float rim = smoothstep(.87,1.,r2);
    // Rank every soft rim behind opaque neighbours, including across
    // the depth discontinuity between the skier and the snow.
    gl_FragDepth = gl_FragCoord.z + (rim > 0. ? .15 + .2*rim : 0.);
    result = vec4(colour,1.-rim);
    return;
  }
  float coverage = 1.-smoothstep(.52,1.,r2);
  // Prefer the centre of a disc over the translucent rim of its neighbour.
  // At the reference pose, texture filtering gives subpixel colour detail.
  float match = reveal() * (1. - smoothstep(1.,1.28,size));
  gl_FragDepth = gl_FragCoord.z + .12*r2*match;
  vec2 px = vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y);
  vec3 filtered = texture(pose,(px-centre)/zoom/pixels+.5).rgb;
  result = vec4(mix(tint.rgb,filtered,match),tint.a*mix(coverage,1.,match));
}`;
