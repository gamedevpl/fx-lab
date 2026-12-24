import { printSettings } from "./print.js";
// Sample the scene clock inside the requested shutter angle. Never carry light
// across an edit. Slow shots need fewer taps than timber crossing the lens.
export function shutter(t, fps, end, profile="standard", angle=180) {
  if (!Number.isFinite(angle) || angle<=0 || angle>360) throw RangeError("Invalid shutter angle");
  const film = fps === 24;
  const hit = (t >= 13 && t < 16.25) || (t >= 24.9 && t < 27.6);
  const close = (t >= 14.15 && t < 14.68) || (t>=25.76 && t<26.28);
  const travel = t < 5.2 || (t >= 71.1 && t < 82.1);
  const fast = t>=25.12 && t<25.98;
  const base = film && t>=0 && t<1.46 ? 12 : film && ((t>=37.5 && t<39.05)||(t>=49.75 && t<51.67)) ? 6 : film && fast ? 18 : film && t>=65.5 && t<71.1 ? 9 : close ? (film ? 16 : 9) : hit ? (film ? 7 : fast ? 8 : 4) :
    film ? (travel ? 4 : 3) : (fast || (t>=0 && t<1.46) ? 7 : travel || (t>65.4 && t<71.1) ? 4 : 2);
  const action = fast || close || (t>=0 && t<1.46);
  const flash = (t>=37.5 && t<38.35) || (t>=46.5 && t<48);
  const n = Math.max(base, profile==="ultra" ? (action ? 32 : hit || flash ? 16 : 8) :
    profile==="preview" ? (action ? 18 : hit ? 10 : flash ? 8 : travel ? 6 : 4) : 1);
  const span = Math.min(angle/(360*fps), Math.max(0,end-t-1e-6));
  return Array.from({length:n}, (_,j) => t+(n===1 ? 0 : (j+.5)/n*span));
}

// Integrate display-referred samples in linear light. Only read the finished
// exposure back to the CPU. Labels go on the print after the shutter closes.
export function exposure(width,height) {
  const canvas = new OffscreenCanvas(width,height);
  const gl = canvas.getContext("webgl2",{alpha:false, antialias:false,preserveDrawingBuffer:true});
  if (!gl?.getExtension("EXT_color_buffer_float")) throw Error("Need a 16-bit shutter buffer");
  const prog = gl.createProgram();
  function attach(type, text) {
    const s = gl.createShader(type);
    gl.shaderSource(s,"#version 300 es\n"+text);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
    gl.attachShader(prog,s); gl.deleteShader(s);
  }
  attach(gl.VERTEX_SHADER,`void main(){
    gl_Position=vec4(vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.),0.,1.);
  }`);
  attach(gl.FRAGMENT_SHADER,`precision highp float;
    uniform highp sampler2D frame;
    uniform float k;
    uniform highp sampler2D curve;
    uniform vec3 biasRGB;
    uniform float lift;
    uniform float dusk;
    uniform float ash;
    const vec3 luma=vec3(.2126,.7152,.0722);
    out vec4 col;
    float level(vec2 uv, float radius) {
      return pow(max(.000001,dot(textureLod(frame,uv,radius).rgb,luma)),1./2.2);
    }
    void main() {
      vec3 rgb=texelFetch(frame,ivec2(gl_FragCoord.xy),0).rgb;
      if(k>0.){col=vec4(pow(rgb,vec3(2.2))*k,1.);return;}
      rgb=pow(max(rgb,vec3(0.)),vec3(1./2.2));
      vec2 uv=gl_FragCoord.xy/vec2(textureSize(frame,0));
      float y=dot(luma,rgb);
      vec2 delta=vec2(3.6,1.1)/vec2(textureSize(frame,0));
      float fine=level(uv,1.22);
      float field=.25*(level(uv+delta,2.38)+level(uv-delta,2.38)+
                         level(uv+vec2(-delta.y,delta.x),2.38)+level(uv+vec2(delta.y,-delta.x),2.38));
      float micro=y-fine;
      float local=fine-field;
      // Compress large gradients to avoid ringing around the treeline.
      float grain=lift*(.93*micro/(1.+135.*micro*micro)+.61*local/(1.+177.*local*local));
      float v=texture(curve,vec2((255.*y+.5)/256.,.5)).r;
      float on=smoothstep(.011,.142,y)*(1.-smoothstep(.85,1.,y));
      vec3 printRGB=rgb*mix(1.,v/max(.003,y),.66)+.34*(v-y)+
        (biasRGB*1.04+grain)*on;
      if(dusk>0.){
        float cool=smoothstep(.008,.066,printRGB.b-printRGB.r);
        printRGB=mix(printRGB,vec3(dot(printRGB,luma)),dusk*cool);
        printRGB*=1.+dusk*.25*cool;
      }
      // Restore night exposure in the snow while keeping live coals luminous.
      float cold=1.-smoothstep(.01,.20,printRGB.r-printRGB.b);
      printRGB*=1.-ash*cold*smoothstep(.04,.26,y);
      col=vec4(max(vec3(0.),printRGB),1.);
    }`);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const k=gl.getUniformLocation(prog,"k");
  function tex(format) {
    const buf=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,buf);
    gl.texStorage2D(gl.TEXTURE_2D,format===gl.RGBA16F?5:1,format,width,height);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    return buf;
  }
  const src=tex(gl.RGBA8), sum=tex(gl.RGBA16F), fbo=gl.createFramebuffer();
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAX_LEVEL,4);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE1);
  const lookup=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,lookup);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.R16F,256,1);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(prog,"curve"),1);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,sum,0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error("Shutter framebuffer incomplete");
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,true);
  gl.blendFunc(gl.ONE,gl.ONE);
  return {
    add(source,index,count) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
      if (!index) gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.bindTexture(gl.TEXTURE_2D,src);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,source);
      gl.uniform1f(k,1/count); gl.drawArrays(gl.TRIANGLES,0,3);
    },
    finish(e) {
      const mode=printSettings(e);
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,256,1,gl.RED,gl.FLOAT,new Float32Array(mode.lut));
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform3fv(gl.getUniformLocation(prog,"biasRGB"),mode.cast);
      gl.uniform1f(gl.getUniformLocation(prog,"lift"),mode.detail);
      gl.uniform1f(gl.getUniformLocation(prog,"dusk"),mode.dusk);
      gl.uniform1f(gl.getUniformLocation(prog,"ash"),mode.ash);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.disable(gl.BLEND); gl.bindTexture(gl.TEXTURE_2D,sum);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1f(k,0); gl.drawArrays(gl.TRIANGLES,0,3);
      if(gl.getError()!==gl.NO_ERROR) throw Error("Shutter failed");
      return canvas;
    },
  };
}
