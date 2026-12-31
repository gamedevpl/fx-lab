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
uniform vec2 viewport, centre;
uniform float zoom;
const vec2 pixels = vec2(512.,288.);
vec4 sampleFrame(vec2 uv) {
  vec2 d = abs(uv-.5);
  float edge = max(d.x,d.y);
  vec4 c = texture(pose,uv);
  c.rgb = mix(c.rgb,vec3(.77,.81,.86),smoothstep(.48,.54,edge));
  c.rgb *= 1.-.89*smoothstep(.435,.85,edge);
  if (edge>.5) c.a = 0.;
  return c;
}
float snowDepth(vec2 p) {
  return clamp((p.y-104.)*.47-15.,-98.,9.);
}
`;

// Only the two reference views and the comparison strip use a quad.
export const reference = `#version 300 es
precision highp float;
${shared}
uniform int stage;
out vec4 result;
void main() {
  vec2 p = (vec2(gl_FragCoord.x,viewport.y-gl_FragCoord.y)-centre)/zoom;
  vec4 s = sampleFrame(p/pixels+.5);
  if (stage == 0) {
    result = vec4(s.rgb,1.);
    return;
  }
  float z = s.a > 0. ? (s.a*127.5-51.)*.72 : snowDepth(p);
  vec3 heat = mix(vec3(.03,.07,.27),vec3(.08,.51,.98),smoothstep(-148.,-20.,z));
  heat = mix(heat,vec3(.11,.96,.81),smoothstep(-20.,5.,z));
  heat = mix(heat,vec3(1.,.34,.08),smoothstep(5.,40.,z));
  result = vec4(heat*(.55+.45*s.g),1.);
}`;

export const project = `#version 300 es
precision highp float;
${shared}
uniform sampler2D pisteA, pisteB, gates;
uniform vec3 gateX, gateY;
uniform vec2 strip;
uniform vec2 angles, pan, firstCell;
uniform vec2 offsetA, offsetB;
uniform float frame, size, density, spacing;
uniform int cols, layer;
out vec3 colour;
out vec3 gradientX, gradientY;

float hash(vec2 p) {
  vec3 h = fract(p.xyx * vec3(.1031,.1030,.0973));
  h += dot(h,h.yzx + 33.33);
  return fract((h.x+h.y)*h.z);
}

// Read a point's RGB at the same tracked location in consecutive samples.
// The larger field of view includes snow occluded in the reference image.
vec3 piste(sampler2D atlas, float i, vec2 p) {
  vec2 uv = p/vec2(768.,432.);
  vec2 tile = vec2(mod(i,4.),mod(floor(i*.25),4.));
  vec2 edge = .5/pixels;
  vec3 rgb = texture(atlas,(tile+clamp(uv,edge,1.-edge))*.25).rgb;
  vec2 outside = abs(uv-.5);
  return mix(rgb,vec3(.86,.89,.93),smoothstep(.47,.51,max(outside.x,outside.y)));
}

void main() {
  gl_Position = vec4(3.,3.,3.,1.);
  gl_PointSize = 1.;
  vec2 index = firstCell + vec2(gl_VertexID % cols,gl_VertexID / cols);
  if (hash(index) >= density) return;
  // Each set of points follows its own track through the shot.
  vec2 jitter = vec2(hash(index+8.),hash(index-71.))-.5;
  vec2 p = (index + vec2(.5*mod(index.y,2.),0.) + jitter*.18)*spacing + pan;

  float z;
  gradientX = gradientY = vec3(0.);
  if (layer==2) {
    // Measured centre line of the bending pole. Its whole height has
    // the depth of its contact with the snow, independent of the slope.
    float t = float(gl_VertexID/cols)*spacing/(gateY.y-gateY.x);
    float across = (float(gl_VertexID%cols)+.5)/float(cols);
    p.x = mix(gateX.x,gateX.z,t) + 4.*t*(1.-t)*(gateX.y-.5*(gateX.x+gateX.z));
    p.x += (across-.5)*gateY.z;
    p.y = mix(gateY.x,gateY.y,t);
    vec2 uv = vec2(clamp(across,.063,.937)*8.,clamp(t,.002,.998));
    float width = float(textureSize(gates,0).x);
    vec3 ca = texture(gates,vec2((strip.x*8.+uv.x)/width,uv.y)).rgb;
    vec3 cb = texture(gates,vec2((strip.y*8.+uv.x)/width,uv.y)).rgb;
    colour = mix(ca,cb,fract(frame));
    z = clamp((gateY.y-92.)*.63+8.,-15.,70.);
  } else if (layer==1) {
    vec4 s = sampleFrame(p/pixels+.5);
    if (s.a==0. || s.g>.81) return;
    colour = s.rgb;
    z = (s.a*127.5-51.)*.72;
    // Local colour gradients soften the boundaries of neighbouring discs.
    vec2 uv = p/pixels+.5, d = .38*spacing/pixels;
    gradientX = texture(pose,uv+vec2(d.x,0.)).rgb-texture(pose,uv-vec2(d.x,0.)).rgb;
    gradientY = texture(pose,uv+vec2(0.,d.y)).rgb-texture(pose,uv-vec2(0.,d.y)).rgb;
  } else {
    float a = floor(frame), b = min(a+1.,63.);
    vec3 ca = piste(pisteA,a,p+offsetA);
    vec3 cb = piste(pisteB,b,p+offsetB);
    colour = mix(ca,cb,fract(frame));
    z = snowDepth(p);
    // Keep an irregular sampling of depth within a cell instead of
    // flattening every grain of snow onto an exactly coplanar grid.
    z += (hash(index+63.)-.5)*spacing*1.08;
  }
  vec2 cs = cos(angles), sn = sin(angles);
  float v = sn.x*p.x + cs.x*z;
  vec3 r = vec3(cs.x*p.x - sn.x*z,cs.y*p.y+sn.y*v,cs.y*v-sn.y*p.y);
  vec2 screen = centre + r.xy*zoom;
  gl_Position = vec4((2.*screen/viewport-1.)*vec2(1.,-1.),-r.z/3500.,1.);
  gl_PointSize = 1.52*spacing*zoom*size;
}`;

// Both the skier and the scenery are circular point sprites. No scene
// texture or screen-space colour is available to this shader.
export const discs = `#version 300 es
precision highp float;
in vec3 colour;
in vec3 gradientX, gradientY;
uniform bool depthOnly;
uniform vec2 angles;
out vec4 result;
void main() {
  vec2 local = gl_PointCoord*2.-1.;
  float r2 = dot(local,local);
  if (r2 >= 1.) discard;
  if (depthOnly) {
    gl_FragDepth = gl_FragCoord.z+.0015;
    result = vec4(0.);
    return;
  }
  float rim = smoothstep(.87,1.,r2);
  gl_FragDepth = gl_FragCoord.z + (rim>0. ? .15+.2*rim : 0.);
  float side = smoothstep(.02,.66,length(angles));
  vec3 c = colour + (gradientX*local.x + gradientY*local.y)*(1.-side)*.85;
  result = vec4(c*(1.-.35*side*r2),1.-rim);
}`;
