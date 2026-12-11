@group(0) @binding(5) var irradiance:texture_3d<f32>;
@group(0) @binding(6) var shadow:texture_depth_2d;
@group(0) @binding(7) var compare:sampler_comparison;
@group(0) @binding(8) var albedo:texture_2d<f32>;
@group(0) @binding(9) var detail:texture_2d<f32>;
@group(0) @binding(10) var tile:sampler;
@group(0) @binding(11) var<storage,read> links:array<Link>;
@group(0) @binding(12) var<storage,read> ribbons:array<Contact>;
struct Tube { span:vec4f, shape:vec4f }
@group(0) @binding(13) var<storage,read> tubes:array<Tube>;
struct Sprite { pos:vec4f, vel:vec4f, data:vec4f }
@group(0) @binding(14) var<storage,read> beads:array<Sprite>;
struct Surface {
  @builtin(position) clipPos:vec4f,
  @location(0) p:vec3f,
  @location(1) n:vec3f,
  @location(2) local:vec3f,
  @location(3) info:vec4f,
}
fn bounceAt(p:vec3f)->vec3f{
  let uv=bounceUV(p);
  let edge=max(abs(uv.x-.5),abs(uv.z-.5));
  return textureSampleLevel(irradiance,linear,uv,0.).rgb*(1.-smoothstep(.38,.56,edge));
}
fn visibility(p:vec3f,n:vec3f)->f32{
  let proj=clip(f.shadow*vec4f(p+.012*n,1.));
  let uv=proj.xy*vec2f(.5,-.5)+.5;
  if(any(uv<vec2f(.003)) || any(uv>vec2f(.997)) || proj.z<0. || proj.z>1.){return 1.;}
  let s=vec2f(.0012,.0012);
  return .25*(textureSampleCompareLevel(shadow,compare,uv+s,proj.z-.0011)
             +textureSampleCompareLevel(shadow,compare,uv-s,proj.z-.0011)
             +textureSampleCompareLevel(shadow,compare,uv+vec2f(-s.x,s.y),proj.z-.0011)
             +textureSampleCompareLevel(shadow,compare,uv+vec2f(s.x,-s.y),proj.z-.0011));
}
fn cap(p:vec2f)->f32{
  let c=floor(.17*p);
  var h=(bitcast<u32>(i32(c.x))*1664525u) ^ (bitcast<u32>(i32(c.y))*1013904223u);
  h=(h^(h>>16u))*2246822519u; h=h^(h>>13u);
  let seed=vec2f(f32(h&1023u),f32((h>>10u)&1023u))/1024.;
  if(seed.x<=.62){return 0.;}
  let rate=.18+seed.y*.14;
  let phase=fract(f.eye.w*rate+seed.x*7.);
  let r=length(p-(c+.25+seed*.5)/.17);
  let age=(phase-.72)/rate;
  let radius=.54+.52*seed.y;
  let dome=.56*radius*smoothstep(.18,.69,phase)*(1.-smoothstep(-.046,.065,age))*sqrt(saturate(1.-r*r/(radius*radius)));
  let wake=r-.18-1.25*age;
  return dome+select(0.,(.22*exp(-wake*wake*12.)-.36*exp(-r*r*3.))*exp(-max(0.,age)*3.9),age>=0.);
}
fn height(p:vec2f)->f32{
  let a=water(p);
  let m=skin(p);
  let t=f.eye.w;
  let swell=.085*sin(.78*p.x+sin(.52*p.y+t*.6)+t)+.056*cos(.73*p.y-t*.77);
  return a.x+swell+min(.42,max(0.,m.w)*.34)+cap(p);
}
@vertex fn seaVS(@location(0) v:vec4f)->Surface {
  var q=v.xy;
  let a=water(q); let m=skin(q);
  let c=project(vec3f(q.x,f.forward.w,q.y));
  let s=stage((.5+.5*c.x/c.w)*f.screen.x);
  var y=0.; var n=vec3f(0,1,0);
  if(s>=5.){
    y=height(q);
    let dx=height(q+vec2f(.17,0))-height(q-vec2f(.17,0));
    let dz=height(q+vec2f(0,.17))-height(q-vec2f(0,.17));
    n=normalize(vec3f(-dx,.34,-dz));
    q+=.21*saturate(m.w)*a.yz/(.9+length(a.yz));
  } else if(s>=3.) {y=.09*sin(q.x+f.eye.w)*cos(.6*q.y+f.eye.w);}
  let p=vec3f(q.x,f.forward.w+y,q.y);
  return Surface(project(p),p,n,vec3f(v.xy,y),a);
}
fn basaltCells(p:vec2f)->vec3f{
  let cell=floor(p); let uv=fract(p);
  var d=vec2f(10.);var tag=0.;
  for(var i=0;i<9;i++){
    let k=vec2f(f32(i%3-1),f32(i/3-1));
    let seed=hash(cell+k);
    let delta=k+.12+.76*vec2f(seed,hash(cell+k+5.9))-uv;
    let dist=dot(delta,delta);
    if(dist<d.x){tag=seed; d=vec2f(dist,d.x);}
    else{d.y=min(d.y,dist);}
  }
  return vec3f(sqrt(d.y)-sqrt(d.x),tag,d.x);
}
@fragment fn seaFS(i:Surface)->@location(0) vec4f{
  let st=stage(i.clipPos.x);
  let q=i.local.xy; let t=f.eye.w;
  let flow=water(q);let shell=skin(q);
  let land=rock(q);
  let heat=select(.68,flow.w,st>=5.);
  let adv=select(vec2f(.19,-.13)*t,shell.xy,st>=5.);
  let base=q+adv;
  let warp=vec2f(fbm(.34*base+.07*t),fbm(.45*base.yx-.08*t));
  let curl=base+(warp-.5)*2.12;
  let strand=fbm(curl*vec2f(.73,1.26)+.24*warp);
  let grit=noise(q*13.+warp*1.8+adv*.28);
  let chips=fbm((q+.28*adv)*3.1+strand*2.);
  let cells=basaltCells((q+.47*adv)*.57+warp*.88+chips*.12);
  let edge=1.-smoothstep(.014,.081,cells.x);
  let stress=select(0.,saturate(shell.z*.75+shell.w*.34),st>=5.);
  let churn=clamp(heat-.53,-.25,.78)+.41*stress;
  let crustMask=smoothstep(.39,.56,strand*.48+.32*chips+.19*cells.y+.076*grit-.12*churn-.17*edge);
  let banks=1.-smoothstep(0.,1.4,abs(land-f.forward.w));
  let veins=edge*(.24+.76*smoothstep(.29,.68,chips));
  var temp=.58+.24*churn+.33*veins+.64*(.48-strand)+.074*grit+.18*banks;
  temp*=1.-.73*f.energy.y;
  let molten=magma(temp);
  let n=normalize(i.n+vec3f(warp.x-.5,.0,warp.y-.5)*.81+vec3f(grit-.5,0.,chips-.5)*.16);
  let v=normalize(f.eye.xyz-i.p);
  let fresnel=pow(1.-saturate(dot(n,v)),4.);
  let scab=vec3f(.018,.012,.014)*(.27+grit+chips)+molten*(.016+.11*veins);
  var color=mix(molten,scab,crustMask)+fresnel*vec3f(.31,.085,.023)+bounceAt(i.p)*.019;
  color+=magma(.94)*smoothstep(.19,1.56,i.local.z)*(.19+.57*stress)*(1.-.79*crustMask);
  color*=1.+f.energy.x*.2;
  if(st<2.){
    let u=q+.51*t;
    let a=fract(.15*t);let b=fract(.15*t+.5);
    let flowA=q+(warp-.5)*a*3.;
    let flowB=q+(warp-.5)*b*3.;
    let pattern=mix(noise(flowA*1.67)*noise(flowA*.8),noise(flowB*1.67)*noise(flowB*.8),abs(2.*a-1.));
    color=magma(.99-.76*select(noise(u*1.67)*noise(u*.8),pattern,st>=1.));
  }
  if(f.stages.w>0.){color=vec3f(heat,.07*length(flow.yz),stress);}
  return vec4f(color,1.);
}

struct Mesh {
  @location(0) p:vec3f, @location(1) n:vec3f, @location(2) uv:vec2f,
  @location(3) mat:f32, @builtin(instance_index) kind:u32
}
fn rot(q:vec4f,v:vec3f)->vec3f{return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
fn model(i:Mesh)->Surface{
  var p=i.p;var n=i.n;
  if(i.kind==1u){
    p+=f.anvil.xyz;
    p.y+=.0011*exp(-f.gust.x*18.)*smoothstep(.41,.90,i.p.y)*sin(114.*f.gust.x-length(i.p.xz)*3.);
  }else if(i.kind==2u){
    if(i.mat==10.){
      let compression=1.-f.work.x*smoothstep(-.196,-.097,p.z);
      let spread=pow(max(.1,compression),-.54);
      p.y=1.118+(p.y-1.118)*compression;
      p.x=.85+(p.x-.85)*spread;
      p.z+=max(0.,p.z+.183)*f.work.y/.098;
      n=normalize(n/vec3f(spread,compression,1.+f.work.y/.098));
    }else if(i.mat==4. || i.mat==11.){
      let jaw=(1.-smoothstep(1.65,1.705,p.y))*smoothstep(.062,.13,p.x);
      p.y-=.016*jaw*f.detail.y;
      p.x-=.004*jaw*f.detail.y;
    }else if(i.mat==9.){p.y=mix(p.y,1.767+(p.y-1.767)*.1,f.detail.x);}
    else if(i.mat==0.){p+=n*.009*smoothstep(1.,1.24,p.y)*(1.-smoothstep(1.4,1.55,p.y))*f.detail.w;}
    else if(i.mat==2. && i.uv.x==0.){
      let u=saturate((.985-p.y)/.48)*24.;
      let lane=saturate(p.z/.46+.5)*8.;
      let k=u32(u)+25u*u32(lane);
      let rightK=k+select(25u,0u,lane>=8.);
      let next=select(1u,0u,u>=24.);
      let a=mix(links[k].now.xyz,links[k+next].now.xyz,fract(u));
      let b=mix(links[rightK].now.xyz,links[rightK+next].now.xyz,fract(u));
      p+=(mix(a,b,fract(lane))-vec3f(0.,-.02*u,(lane-4.)*.0575))*smoothstep(0.,4.,u);
    }
    let base=2u*u32(i.uv.x+.5);let other=2u*u32(i.uv.y);
    let weight=fract(i.uv.y)*(256./255.);
    var q=f.pose[base];var d=f.pose[base+1];
    let bend=1.-abs(dot(q,f.pose[other]));
    if(weight>0.){
      if(i.mat<3.){
        let tension=4.*weight*(1.-weight)*sqrt(max(0.,bend));
        p+=n*tension*(.013+.011*cos(6.*atan2(p.x-.04,p.z)+31.*p.y+f.detail.z));
      }
      let signQ=select(-1.,1.,dot(q,f.pose[other])>=0.);
      q=mix(q,signQ*f.pose[other],weight);
      d=mix(d,signQ*f.pose[other+1],weight);
    }
    let norm=inverseSqrt(dot(q,q));q*=norm;d*=norm;
    p=rot(q,p)+2.*(q.w*d.xyz-d.w*q.xyz+cross(q.xyz,d.xyz))+f.smith.xyz;
    n=rot(q,n);
  }else if(i.mat<.5){p+=n*.008*front(p)*smoothstep(.55,1.8,length(p.xz));}
  return Surface(project(p),p,n,i.p,vec4f(i.mat,f32(i.kind),i.uv));
}
@vertex fn meshVS(i:Mesh)->Surface{return model(i);}
@vertex fn shadowVS(i:Mesh)->@builtin(position) vec4f{
  return clip(f.shadow*vec4f(model(i).p,1.));
}
@fragment fn meshFS(i:Surface)->@location(0) vec4f{
  let p=i.p; let u=i.local;
  let st=stage(i.clipPos.x);
  let mat=i.info.x;let kind=i.info.y;
  let view=normalize(f.eye.xyz-p);
  var n=normalize(i.n);
  let fine=vec2f(u.x+u.y*.57,u.z+u.y*1.41);
  let grain=fbm(fine*12.7);
  let dust=noise(fine*156.);
  let stoneUV=(u.xz+u.y*vec2f(.43,.62))*.5+.011*view.xz/max(.33,abs(view.y));
  let stone=textureSample(albedo,tile,stoneUV);
  let grainN=textureSample(detail,tile,stoneUV);
  var base=vec3f(.035,.032,.037);
  var shine=.07;
  var glow=vec3f();
  var gloss=18.;
  var ao=1.;
  let delta=f.iron.xyz-p;
  let heat=clamp(f.iron.w,0.,2.);
  let dist2=dot(delta,delta);
  let blast=f.energy.z*exp(-.77*dot(p-vec3f(.62,7.14,0.),p-vec3f(.62,7.14,0.)));
  if(kind<.5){
    let film=skin(p.xz);
    let grit=grainN.xy*2.-1.;
    n=normalize(n+vec3f(-grit.x,0.,-grit.y)*.68);
    let ash=pow(max(0.,n.y),3.)*smoothstep(.45,.82,grain)*(1.-.87*front(p));
    base=mix(pow(stone.rgb,vec3f(1.49))*vec3f(.69,.78,.96),vec3f(.17,.14,.12),ash*.38);
    base*=.67+.55*grain;
    ao=.19+.81*stone.a*stone.a;
    shine=.019+.094*(1.-grainN.w);
    if(film.w<0. && st>=5. && p.y<8.){
      let thickness=film.x+film.y;
      let cover=smoothstep(.004,.1,thickness*(.46+grain));
      base=mix(base,vec3f(.019,.011,.014),cover);
      shine+=cover*.14;
      glow+=magma(min(1.18,film.z/max(.001,film.y)))*smoothstep(.003,.09,film.y)*smoothstep(.87,1.,-film.w);
    }
    let line=abs(p.y-f.forward.w);
    glow+=magma(.72+.21*grain)*exp(-line*3.5);
    if(mat>1.5){
      let fissure=min(length(p.xz-vec2f(-21.,-14.)),length(p.xz-vec2f(-10.,-28.)));
      glow+=vec3f(1.,.165,.019)*exp(-1.22*fissure)*(.14+grain*grain)*f.lamps[6].w;
    }
    ao*=.52+.48*smoothstep(.26,.64,length(p.xz-f.anvil.xz));
  }else if(kind<1.5){
    let rim=pow(1.-saturate(dot(n,view)),3.);
    base=vec3f(.104,.111,.131)*(.37+.72*grain+.27*dust);
    gloss=36.; shine=.46;
    if(u.y<.30){
      let stave=fract(atan2(u.x,u.z)*5.73);
      base=vec3f(.133,.048,.019)*(.62+.52*grain)*(.46+.54*smoothstep(0.,.16,stave));shine=.048;
    }
    let t=f.gust.x;
    let r=length(u.xz);
    let a=atan2(u.x,u.z);
    let ring=cos(r*55.+sin(6.*a+f.gust.z)+.49*grain);
    let modes=cos(r*29.+.5*cos(6.*a+f.gust.z))*cos(a*5.);
    let vib=exp(-max(0.,t-.29*r)*7.)*sin(76.*(t-.29*r));
    let nodal=1.-smoothstep(.0,.21,abs(mix(ring,modes,.58)+.19*vib));
    let ash=smoothstep(.42,.81,dust*.61+.38*grain+.18*ring)*smoothstep(.88,.92,u.y);
    let response=f.gust.y*exp(-t*1.8);
    glow+=vec3f(.44,.16,.026)*response*ash*nodal;
    let scratches=pow(noise(u.xz*vec2f(57.,530.)+grain*5.),4.);
    base*=.61+.56*grain+.22*scratches;
    shine*=.41+.38*grain+.64*scratches;
    n=normalize(n+.044*vec3f(grain-.5,0.,dust-.5));
    base*=1.-ash*.6;
    glow+=vec3f(.48,.12,.021)*ash*exp(-4.*t)+vec3f(.13,.04,.019)*rim;
  }else{
    base=vec3f(.044,.094,.145);
    if(mat==2. || mat==3. || mat==5.){base=vec3f(.185,.061,.023);shine=.11;}
    if(mat==4. || mat>11.5){
      base=vec3f(.39,.19,.102)*(.62+.47*grain);
      let eyes=vec2f((abs(u.z)-.038)/.031,(u.y-1.771)/.017);
      base*=1.-.71*exp(-dot(eyes,eyes));
    }
    if(mat==11.){base=vec3f(.044,.023,.013)*(.64+.82*noise(u.zy*vec2f(183.,23.)));}
    if(mat==9.){base=vec3f(.034,.026,.018);shine=.4;}
    if(mat>=6. && mat<=8.){base=select(vec3f(.117,.14,.16),vec3f(.41,.216,.054),mat==8.);shine=.44;gloss=42.;}
    if(mat==1. && u.y>1.8){base=vec3f(.021,.016,.026);shine=.74;gloss=48.;}
    if(mat==10.){
      let end=smoothstep(-.193,-.082,u.z);
      let billet=mix(f.metal.y,f.metal.x,end*.74);
      let peel=smoothstep(.52,.78,grain*.47+dust*.53);
      glow=magma(.16+billet*(.48+.65*end)-.23*peel*(1.-.7*f.work.z)+.13*f.work.z);
    }
    base*=.69+.38*grain+.22*dust;
    if(i.info.z==5. || i.info.z==8.){base*=1.-.6*abs(f.metal.z);}
  }
  if(f.stages.w>0.){return vec4f(vec3f(.04,.06,.12)+glow,1.);}
  if(st<3.){return vec4f(base*(.17+.29*saturate(n.y)),1.);}
  let key=normalize(vec3f(-.65,.78,-.42));
  let lit=visibility(p,n);
  let rim=pow(1.-saturate(dot(n,view)),3.6);
  let flicker=1.+.04*sin(8.*f.eye.w)+.03*cos(14.*f.eye.w);
  let fire=(1.+1.43*f.energy.x)*(1.-.8*f.energy.y)*flicker;
  let pool=fire*vec3f(1.62,.386,.092)*(.17+.85*saturate(-n.y))/(1.+.124*max(0.,p.y-f.forward.w));
  let fill=vec3f(.235,.233,.31)*(.54+.46*n.y)+bounceAt(p)*.49;
  let direct=lit*vec3f(1.38,.83,.49)*saturate(dot(n,key));
  let reflection=reflect(-view,n);
  let glint=lit*vec3f(1.,.73,.54)*pow(saturate(dot(key,reflection)),gloss);
  let horizon=vec3f(1.21,.38,.085)*pow(saturate(-reflection.y+.1),3.)*fire;
  let iron=delta*inverseSqrt(dist2+.0001);
  var hot=vec3f(1.,.304,.063)*heat/(.18+dist2*7.);
  if(dist2<4. && f.stages.w<.5 && st>=4.){
    hot*=.19+.81*blocked(p+n*.013,f.iron.xyz);
  }
  let highlight=pow(saturate(dot(iron,reflection)),gloss*.43);
  var color=base*ao*(pool+fill+direct+hot*(.37+saturate(dot(n,iron)))+vec3f(2.4,.74,.19)*blast);
  color+=shine*(glint+horizon+2.2*hot*highlight);
  color+=rim*(vec3f(.33,.087,.014)*fire*(.12+.78*saturate(dot(n,key)))+vec3f(.025,.027,.039));
  let farWall=smoothstep(35.,59.,length(p.xz));
  let rockFog=vec3f(.050,.012,.008)*(.24+.87*fbm(p.xy*.14+p.z*.17));
  if(kind<.5 && mat>1.5){color*=.27;}
  return vec4f(mix(color,rockFog,farWall)+glow,1.);
}

@vertex fn tubeVS(@location(0) ring:vec4f,@builtin(instance_index) index:u32)->Surface{
  let tube=tubes[index];let size=tube.shape.x;let seed=tube.shape.w;
  let u=ring.y;let a=ring.x;let phase=tube.shape.z;
  let turn=sin(a*3.+seed+u*7.)+.39*cos(a*7.+u*13.);
  var r=size*(1.+.139*turn);var lean=vec2f();var ny=0.;
  if(tube.shape.y<0.){
    let tilt=max(0.,-tube.shape.y-2.);
    let neck=1.-.91*smoothstep(.57,1.1,phase)*exp(-pow(abs(u-.77)*8.,2.));
    r*=sqrt(max(0.,1.-u*u))*(1.-.41*u)*neck;
    lean=vec2f(cos(seed),sin(seed))*tilt*u+u*u*size*vec2f(sin(seed+phase),cos(seed-.8*phase))*.66;
    ny=u*.61;
  }else if(tube.shape.y>.5){
    let neck=1.-.973*smoothstep(.46,.997,phase)*exp(-pow(abs(u-.38-.094*phase)*4.85,2.));
    let bulb=sqrt(saturate(1.-pow(abs(u-.79)/.21,2.)));
    r*=mix(.78*(1.-smoothstep(.0,.42,u))+.36*(1.-smoothstep(.69,.94,u)),bulb,.98*smoothstep(.58,.8,u))*neck;
    lean=vec2f(.19,-.11)*size*u*u;ny=.79-u;
  }else{
    r*=sqrt(saturate(1.-pow(abs(2.*u-1.),2.)))*(.33+.89*smoothstep(.04,.65,u));ny=1.-2.*u;
  }
  let xz=tube.span.xy+lean+r*ring.zw*vec2f(1.,.88);
  let p=vec3f(xz.x,mix(tube.span.z,tube.span.w,u),xz.y);
  return Surface(project(p),p,normalize(vec3f(ring.z,ny,ring.w)),vec3f(u,ring.zw),vec4f(7.,seed,1.09,phase));
}
@vertex fn stripVS(@location(0) ring:vec3f,@builtin(instance_index) j:u32)->Surface{
  let s=ribbons[j];let kind=s.info.x;let seed=s.info.y;
  let t=ring.x;let crossSection=sqrt(saturate(4.*t*(1.-t)));
  let deposit=(kind>1.5 && kind<2.5) || kind==4.;
  var b=select(s.b.xyz,(s.a.xyz+s.c.xyz)*.5,deposit);
  var p=mix(mix(s.a.xyz,b,t),mix(b,s.c.xyz,t),t);
  var referenceAxis=vec3f(0.,1.,0.);
  if(deposit){referenceAxis=vec3f(s.info.z,sqrt(max(0.,1.-dot(s.info.zw,s.info.zw))),s.info.w);}
  if(kind==2.25){referenceAxis.y=-referenceAxis.y;}
  let dir=normalize(mix(b-s.a.xyz,s.c.xyz-b,t)+vec3f(.0001));
  if(abs(dot(dir,referenceAxis))>.985){referenceAxis=vec3f(1.,0.,0.);}
  var side=normalize(cross(dir,referenceAxis)+vec3f(.0001,0.,0.));
  var n=normalize(cross(side,dir));
  var normal=normalize(ring.y*side+ring.z*n);
  var radius=vec2f(s.a.w,s.b.w)*crossSection;
  if(kind==0.){
    p=links[25u*(j+9u)+u32(round(t*24.))].now.xyz;
    let fold=sin(9.*t+seed+ring.y*4.+s.info.z*6.);
    // Use a continuous bearing through the apex. A projected velocity can
    // reverse in one tick, turning a broad folded sheet into a needle.
    let axis=s.c.xz-s.a.xz;
    let across=normalize(vec3f(-axis.y,.0,axis.x)+vec3f(.0001,0.,0.));
    let twist=.53*fold+.32*ring.y;
    side=across*cos(twist)+normalize(cross(across,dir)+vec3f(.00001))*sin(twist);
    n=normalize(cross(side,dir)+vec3f(.00001));
    let tip=exp(-pow(abs(t-.87)*9.,2.));
    let neck=1.-.69*exp(-pow(abs(t-.67)*8.,2.))*smoothstep(.15,.55,s.info.z);
    let ripple=sin(ring.y*6.8+seed)+.48*cos(ring.y*13.+seed*.8);
    let rim=smoothstep(.35,1.,t)*smoothstep(0.,.26,s.info.z);
    p+=dir*s.a.w*ripple*rim+n*s.a.w*(.22*fold+.21*ring.y*ring.y)*crossSection;
    p+=side*s.a.w*(.17*sin(8.*t+seed)+.09*sin(17.*t+seed*.4))*crossSection;
    radius.x=s.a.w*(1.09+.36*sin(t*4.4+seed)+.21*fold)*neck*(1.-.36*rim);
    radius.y=s.b.w*(crossSection*neck+tip*(.65+.32*fold));
    normal=normalize(ring.y*side*max(radius.y,.001)+ring.z*n*max(radius.x,.001)+dir*.01);
  }else if(deposit){
    let bead=.72+.25*cos(t*17.+seed)+.08*sin(t*31.-seed);
    radius*=vec2f(bead,.45+.44*bead);
    p+=side*s.a.w*(.16*sin(t*8.+seed)+.06*sin(t*17.-seed))*crossSection;
  }else if(kind==3.){
    let inland=-s.b.xy; let span=(2.*t-1.)*s.b.z;
    let edge=.25*sin(2.4*span+seed)+.11*sin(span*5.);
    let uv=s.a.xz+vec2f(-inland.y,inland.x)*span+inland*(edge+crossSection*s.a.w*(.51+.56*ring.y+.38*ring.z));
    p=vec3f(uv.x,s.a.y+crossSection*s.b.w*(.56+.86*ring.z)-.12,uv.y);
    normal=vec3f(inland.x*ring.y,ring.z,inland.y*ring.y);
    radius=vec2f();
  }else if(kind==6.){radius=vec2f(1.,.24)*mix(s.a.w,s.b.w,t);}
  else if(kind==5.){radius*=1.-.89*smoothstep(.4,.99,s.info.z)*exp(-pow(abs(t-.43)*5.,2.));}
  p+=ring.y*side*radius.x+ring.z*n*radius.y;
  let temp=select(s.c.w,mix(s.b.x,s.c.w,.31),deposit);
  return Surface(project(p),p,normal,ring,vec4f(kind,seed,temp,s.info.z));
}
@fragment fn streamFS(i:Surface)->@location(0) vec4f{
  let st=stage(i.clipPos.x);
  let k=i.info.x;
  if(st<5. || (st<6. && k==7.)){discard;}
  let uv=i.local.xy;
  let a=i.info.w;
  let run=select(f.eye.w*1.6,0.,k>1.5 && k<4.5);
  let q=vec2f(uv.x*6.-run+i.info.y,uv.y*1.44+i.local.z*.61);
  let curl=fbm(q+noise(q*.82)*.81);
  let grit=noise(uv*vec2f(31.,8.)+vec2f(i.info.y,a));
  if(k==0. && abs(uv.y)<.94 && curl+.19*grit+.18*abs(sin(uv.y*16.+i.info.y))<.68*smoothstep(.26,.86,a)){discard;}
  let rind=smoothstep(.48,.69,curl*.83+grit*.17);
  let temp=i.info.z*(.45+.53*curl+.13*grit+.24*rind);
  let hot=magma(temp);
  let n=normalize(i.n);let v=normalize(f.eye.xyz-i.p);
  let glint=pow(1.-abs(dot(v,n)),3.);
  let glass=vec3f(.032,.023,.023)+vec3f(.16,.091,.058)*glint+.066*bounceAt(i.p);
  if(f.stages.w>0.){return vec4f(temp,.1,.1,1.);}
  return vec4f(hot*(1.+glint*.34)+glass,1.);
}
struct SpriteOut {
  @builtin(position) pos:vec4f,
  @location(0) uv:vec2f,
  @location(1) data:vec4f,
}
fn corner(i:u32)->vec2f{
  return array(vec2f(-1,-1),vec2f(1,-1),vec2f(-1,1),vec2f(-1,1),vec2f(1,-1),vec2f(1,1))[i];
}
@vertex fn particleVS(@builtin(vertex_index) i:u32,@builtin(instance_index) j:u32)->SpriteOut{
  let b=beads[j];
  let uv=corner(i);
  if(b.data.x<-.5){
    let piece=i32(-1.-b.data.x);
    let lane=f32(piece%4);
    let u=(lane+.5+.5*uv.x)*.25;
    let y=(f32(piece/4)+.5+.5*uv.y)*.5;
    let phase=b.data.z;
    let seed=b.data.y;
    let dir=normalize(b.vel.xz+.0001);
    let tear=smoothstep(.35+.12*seed,.79,phase)*smoothstep(.26,.85,y);
    let slip=sin(lane*2.37+seed*9.);
    let spread=smoothstep(0.,.20,phase);
    let width=b.pos.w*(.2+.8*spread);
    let x=2.*u-1.;
    let tangent=x*(.73+.38*y)+tear*(.18*(lane-1.5)+.07*slip);
    let crest=sin(u*8.+seed*21.)+.42*cos(u*18.+seed*8.);
    let along=.35*x*x+.48*y*y*sin(phase*4.7+seed*2.)+.20*y*crest+tear*slip*.72;
    let up=(y-.36)*(1.26+.54*spread)+y*y*(.31*crest-.84*phase)+tear*slip*.38-.27*(1.-y)*abs(x);
    let carry=1.-.72*(1.-smoothstep(.04,.72,y))*(1.-smoothstep(.18,.56,phase));
    let age=b.data.w;
    let side=width*(vec2f(-dir.y,dir.x)*tangent+dir*along);
    let p=b.pos.xyz+carry*age*(b.vel.xyz-vec3f(0.,9.75*age,0.))+vec3f(side.x,width*up,side.y);
    return SpriteOut(project(p),vec2f(u,y),vec4f(b.vel.w,b.data.xyz));
  }
  let vel=vec2f(dot(f.right.xyz,b.vel.xyz),dot(f.up.xyz,b.vel.xyz));
  let axis=normalize(vel+vec2f(.001));
  let spark=b.data.x>1.5;
  let stretch=select(1.+min(1.9,length(vel)*.105),2.6+length(vel)*.32,spark);
  let d=(uv.x*vec2f(-axis.y,axis.x)+uv.y*axis*stretch)*b.pos.w;
  let p=b.pos.xyz+f.up.xyz*d.y+f.right.xyz*d.x;
  return SpriteOut(project(p),uv,vec4f(b.vel.w,b.data.xyz));
}
@fragment fn particleFS(i:SpriteOut)->@location(0) vec4f{
  if(stage(i.pos.x)<5.){discard;}
  if(i.data.y<-.5){
    let y=i.uv.y; let seed=i.data.z;
    let fission=smoothstep(.23,.83,i.data.w);
    let run=fbm(i.uv*vec2f(5.,2.8)+seed*14.);
    let thread=abs(sin(i.uv.x*33.+run*5.+seed*7.));
    let ligament=(1.-smoothstep(.72,.99,thread))*.28;
    let melt=run+ligament-.81*fission*y;
    let x=2.*abs(i.uv.x-.5);
    let foot=(.13+.39*x*x)*(.55+.55*run)*smoothstep(.31,.77,i.data.w);
    if(melt<.16 || y<foot || y>1.-.29*x*x*x-.13*run || x>.71+.36*run){discard;}
    let heat=i.data.x*(.52+.58*run+.12*y);
    return vec4f(magma(heat),smoothstep(.15,.26,melt));
  }
  let d=dot(i.uv,i.uv);
  if(d>1.){discard;}
  let spark=i.data.y>1.5;
  let grain=noise(i.uv*3.1+i.data.z*53.);
  let temp=clamp(i.data.x,.0,1.43)*(.74+.31*grain+.21*(1.-d));
  let radiance=select(magma(temp)+vec3f(.032,.014,.009),vec3f(6.,2.3,.28)*temp,spark);
  return vec4f(radiance,1.-smoothstep(.48,1.,d));
}
