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
  let fold=sin(dot(p,vec2f(1.63,.88))+2.1*swell-.87*t);
  let steep=max(0.,m.w)+smoothstep(.31,1.14,a.x)*max(0.,m.z);
  return a.x+swell+min(.81,steep*(.40+.21*fold))+cap(p);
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
    let carry=saturate(max(0.,m.w)+smoothstep(.24,1.25,a.x)*max(0.,m.z));
    q+=.56*carry*a.yz/(.9+length(a.yz));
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
  // Advect plates and shear bands together. Hot channels remelt the edges
  // of older plates. Noise at the scale of the whole basin breaks up tiling.
  let base=q+adv;
  let warp=vec2f(fbm(.33*base+.061*t),fbm(.45*base.yx-.066*t))-.5;
  let curl=base+warp*2.6;
  let vent=fbm(curl*.152+vec2f(.029,-.021)*t);
  let strand=fbm(curl*vec2f(.73,1.33)+.45*warp);
  let grit=noise(curl*13.+warp*2.8);
  let chips=fbm(curl*3.1+strand*2.);
  let cells=basaltCells(.56*base+warp*1.52+chips*.22);
  let edge=1.-smoothstep(.007,.077,cells.x);
  let stress=select(0.,saturate(shell.z*.91+shell.w*.42),st>=5.);
  let banks=1.-smoothstep(0.,1.4,abs(land-f.forward.w));
  let overturn=smoothstep(.15,1.37,i.local.z)*(.23+.77*stress);
  let churn=clamp(heat-.63,-.31,.68)+.34*stress+.54*overturn;
  let split=(.25+.75*smoothstep(.33,.7,chips+.32*stress))*edge;
  let ridge=abs(strand+.12*chips-.57);
  let seam=1.-smoothstep(.003,.051,ridge);
  let cracks=split*(.15+.85*smoothstep(.29,.64,vent))+.38*seam;
  let score=.44*strand+.28*chips+.20*cells.y+.08*grit+.78*(vent-.5)-.27*churn;
  let scab=smoothstep(.385,.55,score-.17*cracks-.095*banks);
  var temp=.60+.33*churn+.34*cracks+.51*(.5-strand)+.64*(.5-vent)+.12*(grit-.5)+.19*banks;
  temp*=1.-.73*f.energy.y;
  let molten=magma(temp);
  let n=normalize(i.n+vec3f(warp.x,.0,warp.y)*1.12+vec3f(grit-.5,0.,chips-.5)*.49);
  let v=normalize(f.eye.xyz-i.p);
  let fresnel=pow(1.-saturate(dot(n,v)),4.);
  let shellLight=vec3f(.009,.007,.009)*(.15+grit+chips)+molten*(.008+.035*cracks);
  var color=mix(molten,shellLight,scab)+fresnel*vec3f(.20,.052,.009)*(.21+chips)+bounceAt(i.p)*.012;
  color+=magma(1.05)*overturn*(.13+.84*chips)*(1.-.86*scab);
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
fn soleShadow(p:vec3f,j:u32,bind:vec3f)->f32{
  let q=f.pose[j];let d=f.pose[j+1];
  let at=rot(q,bind)+2.*(q.w*d.xyz-d.w*q.xyz+cross(q.xyz,d.xyz))+f.smith.xyz;
  let gap=rot(vec4f(-q.xyz,q.w),p-at)/vec3f(.226,.14,.132);
  return 1.-.94*exp(-dot(gap,gap));
}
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
  let stoneUV=u.xz*.54;
  let cliffUV=vec2f(u.x+u.z*.81,u.y+.15*u.x-.11*u.z)*vec2f(.53,.79);
  let vertical=1.-smoothstep(.19,.81,abs(n.y));
  let stone=mix(textureSample(albedo,tile,stoneUV),textureSample(albedo,tile,cliffUV),vertical);
  let grainN=mix(textureSample(detail,tile,stoneUV),textureSample(detail,tile,cliffUV),vertical);
  // Back wall is beyond the lake. Avoid projecting the centimetre-scale
  // ledge relief onto an almost edge-on surface high above the smoke.
  if(kind<.5 && mat==1.){
    let axis=atan2(p.x,p.z);
    let folds=fbm(vec2f(axis*19.,p.y*.113)+.51*noise(p.xz*.87));
    let seams=smoothstep(.29,.76,folds);
    let flank=vec3f(.036,.012,.007)*(.14+.96*folds)*seams;
    let reflected=vec3f(.215,.054,.007)*exp(-abs(p.y-f.forward.w)*.47)*(.43+seams);
    return vec4f(select(flank+reflected,vec3f(.04,.06,.12),f.stages.w>.5),1.);
  }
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
    let seam=abs(fract(cliffUV.y*2.83+.27*grain+.22*noise(u.xz*1.6))-.5);
    let cleft=(1.-smoothstep(.011,.086,seam))*vertical;
    let bump=mix(vec3f(grit.x,0.,grit.y),vec3f(grit.x,grit.y+.39*cleft,.81*grit.x),vertical);
    n=normalize(n-(bump-dot(n,bump)*n)*.89);
    let ash=pow(max(0.,n.y),3.)*smoothstep(.45,.82,grain)*(1.-.87*front(p));
    base=mix(pow(stone.rgb,vec3f(1.49))*vec3f(.69,.78,.96),vec3f(.17,.14,.12),ash*.38);
    base*=(.29+.59*grain)*(.41+.59*smoothstep(.04,.8,stone.a));
    ao=(.12+.88*stone.a*stone.a)*(1.-.76*cleft);
    shine=.019+.094*(1.-grainN.w);
    if(film.w<0. && st>=5. && p.y<8.){
      let thickness=film.x+film.y;
      let cover=smoothstep(.004,.1,thickness*(.46+grain));
      base=mix(base,vec3f(.019,.011,.014),cover);
      shine+=cover*.14;
      let melt=min(1.17,film.z/max(.001,film.y))*(.55+.53*grain+.21*dust);
      glow+=magma(melt)*smoothstep(.003,.15,film.y)*smoothstep(.81,1.,-film.w);
    }
    let line=abs(p.y-f.forward.w);
    glow+=magma(.72+.21*grain)*exp(-line*3.5);
    if(mat>1.5){
      let fissure=min(length(p.xz-vec2f(-21.,-14.)),length(p.xz-vec2f(-10.,-28.)));
      let feed=f.lamps[6];
      let hot=abs(p.y-feed.y);
      let undercut=saturate(-n.y*.48+.52)*exp(-.51*hot);
      glow+=vec3f(.83,.19,.021)*exp(-.58*fissure)*(.12+1.81*grain*grain)*(.18+feed.w*undercut);
    }
    if(distance(p,vec3f(.0,6.2,.0))<1.8){
      ao*=.12+.88*smoothstep(.33,.69,length(p.xz-f.anvil.xz));
      ao*=soleShadow(p,22u,vec3f(.021,.012,.235))*soleShadow(p,28u,vec3f(.151,.012,-.24));
    }
  }else if(kind<1.5){
    // The stump, bands and forged faces have independent roughness.
    let pits=fbm(fine*65.+3.1*grain);
    let dent=vec2f(pits,grain)-.5;
    let edge=pow(1.-saturate(dot(n,view)),3.);
    let wear=smoothstep(.43,.69,grain*.62+.38*pits);
    base=vec3f(.042,.046,.054)*(.29+.76*pits+.37*wear);
    shine=.065+.16*wear;
    gloss=23.+31.*wear;
    n=normalize(n+vec3f(dent.x,.45-dust,dent.y)*.17);
    if(mat==2.){
      let stave=fract(atan2(u.x,u.z)*3.8197+.047*grain);
      let fiber=noise(vec2f(atan2(u.x,u.z)*91.,u.y*14.));
      base=vec3f(.084,.036,.018)*(.24+.62*fiber+.42*grain)*(.48+.52*smoothstep(0.,.11,stave));
      shine=.022;
    }else if(mat==1. && u.y>.916){
      // A radial impulse and its reflection at the heel disturb the oxide.
      // Accumulate grains near the nodes as the motion decays. The strike
      // point is in the stationary table's frame, not attached to the tongs.
      let t=f.gust.x;
      let m=floor(f.gust.w*.1);
      let lobes=f.gust.w-10.*m;
      let r=length(u.xz);
      let a=atan2(u.x,u.z+.00001);
      let lag=max(0.,t-.29*r);
      let echo=max(0.,t-.29*length(u.xz-vec2f(-.37,.45)));
      let hit=f.gust.y*exp(-.75*t);
      let vibration=hit*(.015*sin(79.*lag)*exp(-9.*lag)+.006*sin(68.*echo)*exp(-12.*echo));
      let skid=hit*(1.-exp(-15.*lag))*(.019+.013*grain);
      let local=u.xz*(1.-skid/max(.025,r));
      let grit=noise(local*271.);
      let rr=length(local)+vibration+.009*(noise(local*45.)-.5);
      let radial=cos(rr*(40.+6.*m)+.68*cos(lobes*a)*smoothstep(.055,.122,r));
      let spokes=sin(a*lobes+sin(rr*17.)*.45);
      let node=abs(radial*.76+.24*spokes);
      let scale=smoothstep(.55,.96,node)*(.48+.52*grit);
      let grainPile=scale*exp(-r*r*13.)*smoothstep(.0,.08,lag)*sqrt(hit);
      let broken=smoothstep(.33,.65,noise(local*64.+3.)+.09*grit);
      let sliver=(rr-.062-.002*sin(6.*a))/.005;
      let bead=exp(-sliver*sliver)*smoothstep(-.76,.12,sin(a+f.gust.z)+.49*grit);
      let vein=pow(node,9.)*broken*(.4+.6*grit)*exp(-r*r*11.);
      let fineLine=pow(noise(u.xz*vec2f(46.,470.)+grain*3.),4.);
      base=vec3f(.036,.039,.043)*(.29+.41*grain+.39*grit+.29*fineLine);
      base*=1.-.85*saturate(grainPile);
      shine=.019+.098*wear+.16*fineLine;
      n=normalize(n+vec3f(grit-.5,0.,pits-.5)*(.21+.49*grainPile));
      glow+=vec3f(2.4,.74,.071)*(bead+.68*vein)*hit*(.53+.47*broken);
    }else{
      glow+=vec3f(.071,.032,.011)*edge*wear;
    }
  }else{
    base=vec3f(.037,.045,.052);
    shine=.024;
    let soot=smoothstep(.21,.64,grain*.63+dust*.37);
    let seam=sin(u.y*143.+11.*grain)*.5+.5;
    n=normalize(n+vec3f(grain-.5,seam-.5,dust-.5)*.11);
    if(mat==2. || mat==3. || mat==5.){base=vec3f(.096,.037,.018)*(.51+.54*soot);shine=.038+.044*soot;}
    if(mat==4. || mat>11.5){
      base=vec3f(.34,.155,.066)*(.46+.51*soot+.12*dust);
      let eyes=vec2f((abs(u.z)-.038)/.031,(u.y-1.771)/.017);
      base*=1.-.71*exp(-dot(eyes,eyes));
    }
    if(mat==11.){base=vec3f(.024,.014,.011)*(.41+.99*noise(u.zy*vec2f(183.,23.)));}
    if(mat==9.){base=vec3f(.034,.026,.018);shine=.4;}
    if(mat>=6. && mat<=8.){base=select(vec3f(.117,.14,.16),vec3f(.30,.138,.032),mat==8.);shine=.23+.17*soot;gloss=39.;}
    if(i.info.z==5. && (mat==6. || mat==7.)){
      let wear=smoothstep(.35,.78,fbm(fine*56.)+.12*dust);
      let polish=select(.16+.51*wear,.56+.42*wear,mat==7.);
      let dings=vec3f(noise(fine*81.),dust,wear)-.5;
      n=normalize(n+dings*.23*(1.-.71*polish));
      base=vec3f(.061,.059,.063)*(.53+.81*wear);
      gloss=23.+59.*polish;
      shine=.113+.39*polish;
      glow+=vec3f(.97,.21,.019)*f.work.z*exp(-abs(u.y-1.159)*52.)*wear;
    }
    if(mat==1. && u.y>1.8){base=vec3f(.021,.016,.026);shine=.37;gloss=52.;}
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
  let key=-normalize(vec3f(f.shadow[0].z,f.shadow[1].z,f.shadow[2].z));
  let lit=visibility(p,n);
  let rim=pow(1.-saturate(dot(n,view)),3.6);
  let flicker=1.+.04*sin(8.*f.eye.w)+.03*cos(14.*f.eye.w);
  let fire=(1.+1.43*f.energy.x)*(1.-.8*f.energy.y)*flicker;
  let pool=fire*vec3f(1.62,.386,.092)*(.17+.85*saturate(-n.y))/(1.+.124*max(0.,p.y-f.forward.w));
  let fill=vec3f(.127,.151,.21)*(.49+.51*n.y)+bounceAt(p)*.31;
  let direct=lit*vec3f(1.68,.99,.54)*saturate(dot(n,key));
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
  color+=shine*ao*(glint+horizon+1.83*hot*highlight);
  if(kind==2.){
    let edge=pow(1.-saturate(dot(n,view)),2.);
    let sky=saturate(dot(n,normalize(vec3f(.65,.47,-.61))));
    color+=edge*sky*vec3f(.118,.067,.039)*(.52+.48*grain);
  }
  if(kind==1. && mat==1.){
    color*=1.-.76*exp(-dist2*114.);
    color+=vec3f(.59,.171,.026)*heat*exp(-63.*dist2)*(.53+.47*dust);
  }
  color+=rim*ao*(vec3f(.42,.114,.019)*fire*(.12+.78*saturate(dot(n,key)))+vec3f(.025,.027,.039));
  let farWall=smoothstep(35.,59.,length(p.xz));
  let rockFog=vec3f(.021,.007,.006)*(.09+1.23*grain);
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
    let jet=vec2f(cos(seed),sin(seed));
    let side=vec2f(-jet.y,jet.x);
    let wave=sin(seed*4.13+7.*u-3.1*phase);
    let neck=1.-.81*smoothstep(.33,1.08,phase)*exp(-pow(abs(u-.69-.061*wave)*8.,2.));
    let curl=smoothstep(.52,.98,u);
    // Bring the splitting end back to the authored ballistic release
    // point. Leave the lower column free to buckle under the falling cap.
    let attached=1.-smoothstep(.69,1.,phase)*smoothstep(.58,1.,u);
    r*=sqrt(max(0.,1.-u*u))*(1.12-.49*u+.31*wave+curl*.52)*neck;
    lean=jet*tilt*u+size*attached*(jet*(u*u*(.88+1.35*curl)+.32*sin(7.*u)*u)
         +side*u*(wave*.66+sin(11.*u+seed)*.24));
    ny=u*.61+.18*turn;
  }else if(tube.shape.y>.5){
    let neck=1.-.973*smoothstep(.46,.997,phase)*exp(-pow(abs(u-.38-.094*phase)*4.85,2.));
    let bulb=sqrt(saturate(1.-pow(abs(u-.79)/.21,2.)));
    let root=(1.-smoothstep(.0,.36,u))*(1.+.21*turn);
    let tether=.193*(1.-smoothstep(.63,.89,u));
    r*=(root+tether+bulb*(.77+.16*phase))*neck;
    lean=vec2f(.14,-.095)*size*u*u;ny=.79-u;
  }else{
    let wobble=.14*sin(phase*6.+seed+u*7.)+.071*cos(a*3.+phase*4.);
    r*=sqrt(saturate(1.-pow(abs(2.*u-1.),2.)))*(.45+.72*smoothstep(.04,.65,u)+wobble);
    lean=size*vec2f(.16*cos(u*5.+seed+phase*3.),.14*sin(phase*3.-u*4.));
    ny=1.-2.*u;
  }
  let xz=tube.span.xy+lean+r*ring.zw*vec2f(1.,.88);
  let edge=select(0.,size*u*(1.-u)*turn*.78,tube.shape.y<0.);
  let p=vec3f(xz.x,mix(tube.span.z,tube.span.w,u)+edge,xz.y);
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
    let at=u32(round(t*24.));
    let base=25u*(j+9u);
    p=links[base+at].now.xyz;
    let chord=links[base+min(24u,at+1u)].now.xyz-links[base+max(1u,at)-1u].now.xyz;
    let edge=rimPoint(s,ring,p,chord);
    p=edge.p;normal=edge.n;radius=vec2f();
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
  let film=(k>1.5 && k<2.5) || k==4.;
  let run=select(select(f.eye.w*1.28,.88*a,k==0.),0.,film);
  let seed=i.info.y;
  let q=vec2f(uv.x*6.-run+seed,uv.y*1.44+i.local.z*.61);
  let curl=fbm(q+noise(q*.82)*.81);
  let grit=noise(uv*vec2f(33.,8.)+vec2f(seed,a));
  let froth=fbm(uv*vec2f(16.,4.2)+vec2f(seed-1.6*a,2.1*curl));
  let blobs=noise(uv*vec2f(42.,6.)+vec2f(seed-curl,2.*froth));
  let torn=.31*curl+.38*froth+.08*grit+.23*blobs;
  if(k==0.){
    let ribs=abs(sin(uv.y*12.+seed+3.*curl));
    let holes=smoothstep(.15,.83,a)*(.51+.21*ribs);
    let border=max(abs(uv.y),smoothstep(.75,1.,uv.x));
    if(torn<max(holes,smoothstep(.59,1.,border)*.58)){discard;}
  }
  if(k==7. && i.p.y<14. && uv.x>.29 && torn<.41*smoothstep(.28,.92,uv.x)){discard;}
  let rind=smoothstep(.39,.73,curl*.65+froth*.35);
  let cool=select(.13,.0,film || k==1.);
  let temp=i.info.z*(.33+.48*curl+.21*grit+.18*froth+.22*rind-cool*(1.-rind));
  let hot=magma(temp*select(1.,.51+.82*torn,k==0.));
  let n=normalize(i.n+vec3f(curl-.5,grit-.5,froth-.5)*.8);let v=normalize(f.eye.xyz-i.p);
  let glint=pow(1.-abs(dot(v,n)),3.);
  let glass=vec3f(.007,.005,.006)+vec3f(.11,.055,.022)*glint+.017*bounceAt(i.p);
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
  let stretch=select(select(1.+min(1.9,length(vel)*.105),2.15+length(vel)*.27,spark),1.31,b.data.x>3.5);
  let scale=select(1.,select(.69,.39,b.data.x>2.5),spark && b.data.x<3.5);
  let d=(uv.x*vec2f(-axis.y,axis.x)+uv.y*axis*stretch)*b.pos.w*scale;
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
    let foot=(.085+.43*x*x)*(.31+1.12*run)*smoothstep(.25,.68,i.data.w);
    if(melt<.16 || y<foot || y>1.-.29*x*x*x-.13*run || x>.71+.36*run){discard;}
    let brim=fbm(i.uv*vec2f(15.,7.)+seed*3.+run*3.);
    if(melt+.45*brim<.53 || y>.58+.58*brim+.16*run){discard;}
    let islands=noise(i.uv*vec2f(7.,18.)+run*2.+seed*9.);
    if(melt+.45*islands<.62*fission || y>.72+.42*islands+.13*run){discard;}
    let heat=i.data.x*(.23+.46*run+.10*y+.35*brim+.22*islands);
    return vec4f(magma(heat),smoothstep(.21,.41,melt));
  }
  let spark=i.data.y>1.5;
  let grain=noise(i.uv*3.1+i.data.z*53.);
  let d=dot(i.uv,i.uv)+select(.59,.14,spark)*(.52-grain);
  if(d>1.){discard;}
  if(i.data.y>3.5){
    let scale=i.data.y<4.5;
    let clink=pow(saturate(1.-i.data.w),2.)*smoothstep(.59,.91,i.data.z)*f.gust.y;
    let c=select(vec3f(.29,.16,.082),vec3f(.011,.006,.003)+vec3f(2.4,.74,.12)*clink,scale);
    return vec4f(c,(1.-smoothstep(.13,1.,d))*select(.29,.92,scale));
  }
  let temp=clamp(i.data.x,.0,1.43)*(.57+.41*grain+.27*(1.-d));
  let oxide=select(1.,.31+.46*grain,i.data.y==3.);
  let radiance=select(magma(temp)+vec3f(.032,.014,.009),vec3f(6.6,1.73,.14)*temp*oxide,spark);
  return vec4f(radiance,1.-smoothstep(.48,1.,d));
}
