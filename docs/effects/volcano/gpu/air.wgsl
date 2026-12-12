@group(0) @binding(5) var radiance:texture_3d<f32>;
@group(0) @binding(6) var smoke:texture_3d<f32>;
@group(0) @binding(7) var depth:texture_depth_2d;
@group(0) @binding(8) var scene:texture_2d<f32>;
@group(0) @binding(9) var fog:texture_2d<f32>;
@group(0) @binding(10) var bloom:texture_2d<f32>;
@group(0) @binding(11) var shimmer:texture_2d<f32>;
struct Quad { @builtin(position) pos:vec4f, @location(0) uv:vec2f }
@vertex fn full(@builtin(vertex_index) j:u32)->Quad{
  let uv=vec2f(f32((j<<1u)&2u),f32(j&2u));
  return Quad(vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),0.,1.),uv);
}
fn viewZ(uv:vec2f)->f32{
  let z=textureLoad(depth,clamp(vec2i(uv*f.screen.xy),vec2i(),vec2i(f.screen.xy)-1),0);
  return min(210.,f.screen.z*f.screen.w/(f.screen.w-z*(f.screen.w-f.screen.z)));
}
struct Media { @location(0) fog:vec4f, @location(1) refraction:vec4f }
@fragment fn integrate(i:Quad)->Media{
  let uv=i.uv; let r=ray(uv);let z=viewZ(uv);
  let rayLength=length(r);
  let extent=min(z,65.);
  // Keep the first metre of steam sampled even on rays that miss the
  // silhouette and travel all the way to the back wall.
  let nearForge=(1.-smoothstep(4.,12.,f.anvil.w))*smoothstep(1.,9.,extent);
  let split=mix(extent*.50,min(5.,extent*.43),nearForge);
  let jitter=.5+(.21-.17*nearForge)*(hash(i.pos.xy)-.5);
  var scatter=vec3f();var trans=1.;var wind=vec2f();
  let time=f.eye.w;
  for(var k=0;k<20;k++){
    let ds=select(split,extent-split,k>=10)*.1;
    let offset=select(0.,split,k>=10);
    let p=f.eye.xyz+r*(offset+ds*(f32(k%10)+jitter));
    let at=(p+vec3f(40.,6.,40.))/vec3f(80.,44.,80.);
    let gas=textureSampleLevel(smoke,linear,at,0.)*select(0.,1.,all(at>=vec3f()) && all(at<=vec3f(1.)));
    let height=max(0.,p.y-f.forward.w);
    let local=textureSampleLevel(radiance,linear,bounceUV(p),0.).rgb;
    let dustFront=front(p);
    var dust=0.;
    if(dustFront>0. && length(p.xz)<14.){
      let above=p.y-rock(p.xz);
      let billow=noise(p.xz*1.52-vec2f(time*1.8,p.y*1.7));
      dust=dustFront*exp(-abs(above-.13-.38*billow)*4.7)*(.48+billow*2.);
    }
    let veil=exp(-height*.095);
    let eddy=sin(.73*p.x+.83*p.z+.7*p.y-time*1.55);
    let towardFire=textureSampleLevel(smoke,linear,at-vec3f(.009,.058,.018),0.);
    let shadow=exp(-1.6*towardFire.w);
    let lamp=f.iron.xyz-p;
    let iron=f.iron.w/(1.+8.*dot(lamp,lamp));
    let strata=noise(p.xz*.19+p.y*.23-vec2f(.11,.046)*time);
    let roll=noise(p.xz*.56-p.y*.29+.27*gas.xy+strata*2.);
    let soot=smoothstep(.22,.79,.64*strata+.36*roll);
    let chimney=f.lamps[6].xyz-p;
    let updraft=exp(-dot(chimney.xz,chimney.xz)*.26)*smoothstep(-2.,1.,-chimney.y)
      *exp(-abs(chimney.y)*.24)*f.lamps[6].w;
    let billow=gas.w*smoothstep(.12,.79,soot+.17*eddy);
    let incandescent=smoothstep(1.13,1.97,gas.z)*smoothstep(3.,11.,height);
    let plumeLight=smoothstep(.15,.83,gas.z)*billow*shadow;
    let fire=incandescent*smoothstep(.36,.88,roll+.23*eddy)*billow*(.51+.72*shadow);
    // Hot air detaches from the billet, carrying fine scale up through
    // the near field. The surface depth cuts each plume off at the smith.
    var fumes=0.;
    var cinder=0.;
    if(abs(p.x)<4. && abs(p.z)<4. && p.y>5.6 && p.y<12.){
      let h=p.y-7.12;
      let age=f.gust.x;
      let rise=h-age*1.14;
      let drift=vec2f(.38*h+.21*age,.29*sin(h*2.7+time*1.2));
      let q=p.xz-f.iron.xz-drift+.32*vec2f(roll-.5,soot-.5);
      let wake=p.xz-vec2f(.62,0.)-drift;
      let coil=noise(q*3.1+vec2f(2.4*h,-3.3*h)+time*vec2f(-1.9,2.4));
      let fine=smoothstep(.19,.81,coil*.64+.42*soot+.13*eddy);
      let wisp=exp(-dot(q,q)/(.053+.19*max(0.,h))-1.29*abs(h));
      let plume=exp(-dot(wake,wake)/(.16+.48*age)-2.4*rise*rise/(.21+age));
      cinder=f.gust.y*plume*exp(-age*.68)*smoothstep(0.,.11,age);
      fumes=fine*(.85*cinder+.75*f.iron.w*wisp)*smoothstep(-.05,.17,h);
    }
    let roof=gas.w*smoothstep(12.,28.,height)*soot*smoothstep(.18,.76,roll+.19*eddy);
    let haze=gas.w*smoothstep(.16,.76,soot+.13*eddy)*smoothstep(.2,2.,height);
    // Narrow layers slide between the first headlands. Extinction
    // follows the lighted banks without hiding the silhouette at centre.
    let bank=smoothstep(22.,48.,length(p.xz))*exp(-abs(height-3.-5.*strata)*.145);
    let lowMist=bank*soot*(.32+.68*roll);
    let hotBank=smoothstep(24.,52.,length(p.xz))*exp(-height*.125);
    let ash=hotBank*smoothstep(.21,.76,.33*strata+.67*roll);
    let upwell=smoothstep(.47,.86,strata+.21*eddy)*ash;
    let extinction=.004+.013*veil+.045*lowMist+.064*ash+.055*gas.w+.145*billow+fire*.085+dust*.54+updraft*soot*.14
      +.11*haze+.14*roof+.76*fumes;
    let stepAlpha=1.-exp(-extinction*ds*rayLength);
    let sky=vec3f(.011,.006,.009)+veil*vec3f(.156,.032,.006)*(.28+.86*soot);
    let reflectedLake=vec3f(.67,.163,.027)*lowMist*(1.-.81*f.energy.y);
    let ambient=reflectedLake+(vec3f(1.58,.44,.036)*upwell-vec3f(.06,.018,.002)*ash)*(1.-.88*f.energy.y)+sky*(.81+.75*f.energy.x)*(.68+.32*shadow)+local*.032
      +vec3f(.29,.084,.015)*gas.z*shadow*(.23+1.23*soot)+vec3f(.68,.178,.026)*plumeLight+vec3f(.25,.154,.092)*dust
      +vec3f(1.82,.38,.034)*fire+vec3f(1.7,.58,.093)*iron+vec3f(.89,.18,.019)*updraft*soot;
    let reflected=vec3f(.56,.231,.082)*(.26+.48*cinder+.37*iron)+vec3f(.074,.062,.054);
    let glow=mix(ambient+vec3f(.44,.108,.012)*roof,reflected,saturate(fumes*3.6));
    scatter+=trans*stepAlpha*glow;
    trans*=1.-stepAlpha;
    let aboveIron=p-f.iron.xyz;
    let plume=exp(-34.*dot(aboveIron.xz,aboveIron.xz)-abs(aboveIron.y)*2.)*step(0.,aboveIron.y);
    wind+=vec2f(sin(p.y*16.-time*8.),cos(p.x*11.+time*5.))*plume*f.iron.w*ds*8.;
    wind+=vec2f(eddy,roll-.5)*fumes*ds*3.;
    wind+=(gas.xy+.41*vec2f(eddy,cos(p.y*2.+time*3.)))*(.69*gas.z+.08*veil+.5*dust)*ds;
  }
  // Integrate the long path outside the gas grid separately. Truncate
  // against the first opaque cliff and preserve near-field sample spacing.
  if(z>extent){
    let ds=(z-extent)*.25;
    for(var k=0;k<4;k++){
      let p=f.eye.xyz+r*(extent+ds*(f32(k)+.5));
      let h=max(0.,p.y-f.forward.w);
      let band=noise(.069*p.xz+vec2f(.038*time-.07*h,.09*h-.085*time));
      let shred=noise(.154*p.xz+band*1.38-.18*h+.075*time);
      let furnace=smoothstep(.32,.83,band*.68+shred*.32)*exp(-.073*h);
      let fog=exp(-h*.077);
      let alpha=1.-exp(-ds*rayLength*(.0049+.022*fog+.036*furnace));
      let tint=vec3f(.013,.009,.012)+vec3f(.57,.142,.024)*(.09*fog+1.12*furnace)
        *(1.-.8*f.energy.y)*(1.+.69*f.energy.x);
      scatter+=trans*alpha*tint;
      trans*=1.-alpha;
    }
  }
  return Media(vec4f(scatter,trans),vec4f(wind,z,1.));
}
// Generate packed stone mip levels once, with the AO and roughness channels
// treated as independent data (no premultiplication).
@fragment fn reduce(i:Quad)->@location(0) vec4f{
  return textureSampleLevel(scene,linear,i.uv,0.);
}
@fragment fn downsample(i:Quad)->@location(0) vec4f{
  let step=2./f.screen.xy;
  var sum=vec3f();
  for(var j=0;j<9;j++){
    let at=vec2f(f32(j%3-1),f32(j/3-1));
    let color=textureSampleLevel(scene,linear,i.uv+step*at,0.).rgb;
    sum+=min(vec3f(8.),max(color-.72,vec3f()));
  }
  return vec4f(sum/9.,1.);
}
fn aces(x:vec3f)->vec3f{return saturate((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14));}
@fragment fn composite(i:Quad)->@location(0) vec4f{
  let uv=i.uv; let z=viewZ(uv);
  let heat=textureSampleLevel(shimmer,linear,uv,0.);
  let st=stage(i.pos.x);
  let world=f.eye.xyz+ray(uv)*z;
  let warp=vec2f(noise(world.xz*2.7+world.y-f.eye.w*3.),noise(world.zy*1.85+f.eye.w*2.4))-.5;
  let distanceToSource=length(world-f.iron.xyz);
  let iron=exp(-distanceToSource*4.)*max(0.,f.iron.w);
  let delta=clamp(heat.xy*.00049+warp*(length(heat.xy)*.002+iron*.009),vec2f(-.009),vec2f(.009));
  let test=uv+delta*f.energy.w;
  let offset=select(uv,test,st>=4. && f.stages.w<.5 && abs(viewZ(test)-z)<.12*z+.025);
  var c=textureSampleLevel(scene,linear,offset,0.).rgb;
  if(f.stages.w>.5){return vec4f(saturate(c),1.);}
  if(st>=4.){
    // Circle of confusion in screen space, using the orbit pivot as the
    // focal plane. Reject foreground taps to keep silhouettes in focus.
    let focus=max(.32,f.anvil.w);
    let closeFocus=1.-smoothstep(3.,12.,focus);
    let tracking=smoothstep(12.,24.,f.eye.y)*(1.-smoothstep(10.,15.,focus));
    let coc=min(1.,abs(z-focus)/max(.4,z)*1.3)*max(closeFocus,tracking*.79);
    if(coc>.073){
      var sum=c;
      var weight=1.;
      let radius=coc*(f.screen.y*.0075);
      for(var j=1;j<=12;j++){
        let angle=f32(j)*2.399963;
        let tap=offset+radius*sqrt(f32(j)/12.)*vec2f(cos(angle),sin(angle))/f.screen.xy;
        let tz=viewZ(tap);
        let w=smoothstep(-.21,-.05,(tz-z)/z)*smoothstep(.0,.13,abs(tz-focus)/tz);
        sum+=textureSampleLevel(scene,linear,tap,0.).rgb*w;
        weight+=w;
      }
      c=sum/weight;
    }
    var haze=textureSampleLevel(fog,linear,uv,0.);
    if(abs(z-heat.z)>.08*z){
      // Choose the closest depth tap at silhouettes instead of cutting a
      // dark rim from the rock where the half-size volume sees the sky.
      let dims=vec2i(textureDimensions(fog));
      let at=vec2i(floor(uv*vec2f(dims)-.5));
      var best=1e6;
      for(var j=0;j<4;j++){
        let cell=clamp(at+vec2i(j%2,j/2),vec2i(0),dims-1);
        let diff=abs(textureLoad(shimmer,cell,0).z-z);
        if(diff<best){best=diff;haze=textureLoad(fog,cell,0);}
      }
    }
    c=c*haze.w+haze.rgb;
    var glow=vec3f();
    for(var k=0;k<13;k++){
      let a=f32(k)*2.399963;
      let d=vec2f(cos(a),sin(a))*pow(f32(k)*.0833,1.6)*39./f.screen.xy;
      glow+=textureSampleLevel(bloom,linear,uv+d,0.).rgb;
    }
    c+=glow*vec3f(.021,.017,.011)*(.48+.52*haze.w);
    c+=vec3f(.054,.017,.005)*f.energy.z;
  }
  let vignette=1.-.84*dot(uv-.5,uv-.5);
  let graded=aces(max(vec3f(),c)*vignette*(.82-.29*f.energy.x));
  let grain=(hash(i.pos.xy+floor(f.eye.w*24.))-.5)*.009;
  return vec4f(pow(graded,vec3f(.46))+grain,1.);
}
