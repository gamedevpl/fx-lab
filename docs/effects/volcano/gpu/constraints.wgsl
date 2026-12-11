@group(0) @binding(5) var<storage,read> ribbons:array<Contact>;
@group(0) @binding(6) var<storage,read_write> links:array<Link>;
@group(0) @binding(8) var<storage,read> luminous:array<u32>;
@group(0) @binding(7) var radiance:texture_storage_3d<rgba16float,write>;

struct Parcel { pos:vec4f, vel:vec4f }
@group(0) @binding(9) var<storage,read_write> spray:array<Parcel>;

// Integrate strips in local coordinates. Each invocation owns a chain. The
// XPBD multipliers are accumulated over the iterations of one fixed step.
@compute @workgroup_size(32)
fn constrain(@builtin(global_invocation_id) id:vec3u){
  let j=id.x;
  let cloth=j<9u;
  if(j>=9u+u32(f.smith.w)){return;}
  var s=Contact();
  if(!cloth){s=ribbons[j-9u]; if(s.info.x!=0.){return;}}
  let lane=f32(j)*.25-1.;
  let idKey=select(1.+s.info.w,1.,cloth);
  let dt=clamp(f.metal.w,.001,.05);
  let alpha=select(.00012,.000035,cloth)/(dt*dt);
  var p:array<vec3f,25>;
  var rest:array<vec3f,25>;
  var lambda:array<f32,25>;
  let first=select(sheetBase(s),25u*j,cloth);
  let waterline=water(s.a.xz);
  let lift=clamp(f.forward.w+waterline.x-s.a.y,-.75,.75);
  for(var i=0u;i<25u;i++){
    let u=f32(i)/24.;
    let state=links[first+i];
    let last=state.now.xyz;
    let inertia=(last-state.last.xyz)*exp(-dt*5.1);
    var force=vec3f(0.,-7.1,0.);
    if(cloth){
      rest[i]=vec3f(0.,-.48*u,.23*lane);
      let drive=sin(lane*1.1+f.eye.w*3.)*.52+f.detail.z*7.-f.detail.w*.35;
      force.x=drive+f.gust.y*exp(-f.gust.x*6.)*(6.+2.*lane);
      force.z=drive*.33;
    }else{
      rest[i]=mix(mix(s.a.xyz,s.b.xyz,u),mix(s.b.xyz,s.c.xyz,u),u);
      // Later parcels lose speed to the feeding pool. Roll the faster lip
      // over them, with no displacement of the contact or release nodes.
      let phase=s.info.z;
      let across=s.c.xz-s.a.xz;
      let bearing=across/max(.01,length(across));
      let tangent=vec2f(-bearing.y,bearing.x);
      let envelope=4.*u*(1.-u)*smoothstep(.0,.17,phase);
      let span=min(1.52*s.a.w,distance(s.c.xyz,s.a.xyz)*.15)*envelope;
      let bend=sin(u*5.2+phase*2.7+.35*sin(s.info.y));
      let ripple=sin(u*8.6+s.info.y-phase*5.);
      let delta=span*(bearing*(.84*bend-.32)+.55*tangent*ripple);
      rest[i]+=vec3f(delta.x,span*(u-.3)*1.3,delta.y);
      rest[i].y+=lift*(1.-u)*(1.-u)*(1.-phase);
      force+=vec3f(waterline.y,0.,waterline.z)*.65;
    }
    let fresh=state.now.w!=idKey || distance(rest[i],last)>select(1.3,.19,cloth);
    let goal=last+inertia+dt*dt*(force+(rest[i]-last)*select(181.,69.,cloth));
    p[i]=select(goal,rest[i],fresh || i==0u || (!cloth && i==24u));
    if(cloth){p[i].x=clamp(p[i].x,-.017,.12);}
  }
  for(var iter=0u;iter<6u;iter++){
    for(var i=1u;i<25u;i++){
      let axis=p[i]-p[i-1u]; let len=max(length(axis),.0001);
      let w0=select(1.,0.,i==1u);
      let w1=select(1.,0.,!cloth && i==24u);
      let delta=(distance(rest[i],rest[i-1u])-len-alpha*lambda[i])/(w0+w1+alpha);
      lambda[i]+=delta;
      p[i-1u]-=w0*delta*axis/len;
      p[i]+=w1*delta*axis/len;
    }
  }
  if(!cloth){
    // Rim material has its own inertia. A stretched bridge peels away,
    // a broken bridge cannot reattach until a new lobe takes its slot.
    for(var side=1u;side<=2u;side++){
      let row=first+25u*side;
      let sign=select(-1.,1.,side==2u);
      let tag=s.info.y+sign*2.7;
      var rim:array<vec3f,25>;
      var edge:array<vec3f,25>;
      var tear:array<f32,25>;
      var previous:array<vec3f,25>;
      for(var i=0u;i<25u;i++){
        let u=f32(i)/24.;
        let chord=p[min(24u,i+1u)]-p[max(1u,i)-1u];
        let bound=rimPoint(s,vec3f(u,sign,0.),p[i],chord);
        let old=links[row+i];
        let fresh=old.now.w!=idKey || distance(old.now.xyz,bound.p)>3.*s.a.w+1.;
        let weakness=.5+.3*sin(16.*u+tag)+.2*sin(31.*u-tag*.71);
        let strain=length(chord)/max(.18,s.a.w);
        let threshold=.69-.26*weakness-.18*min(1.,strain);
        let split=smoothstep(threshold,threshold+.24,s.info.z)*smoothstep(.08,.38,u);
        tear[i]=max(split,select(old.last.w,0.,old.now.w!=idKey));
        let inertia=(old.now.xyz-old.last.xyz)*exp(-dt*3.1);
        let fall=vec3f(0.,-13.,0.)+bound.n*(2.+weakness*4.);
        let follow=(bound.p-old.now.xyz)*mix(245.,18.,tear[i]);
        let free=old.now.xyz+inertia+dt*dt*(follow+fall*tear[i]);
        rim[i]=bound.p;
        edge[i]=select(mix(bound.p,free,tear[i]),bound.p,fresh);
        previous[i]=select(old.now.xyz,bound.p,fresh);
      }
      // Only pull on extended links. Compression is allowed to form folds.
      for(var iter=0;iter<4;iter++){
        for(var i=1u;i<25u;i++){
          let axis=edge[i]-edge[i-1u];
          let len=max(length(axis),.0001);
          let limit=max(.055,distance(rim[i],rim[i-1u])*1.15);
          let delta=axis*max(0.,1.-limit/len)*.46;
          edge[i-1u]+=delta*tear[i-1u];
          edge[i]-=delta*tear[i];
        }
      }
      for(var i=0u;i<25u;i++){
        // Each bridge can shed one large bead at pinch-off. A separate
        // range per flank prevents competing writers in this dispatch.
        let old=links[row+i];
        if(i>3u && i<24u && old.now.w==idKey && old.last.w<.49 && tear[i]>=.49 && f.metal.w<=.05){
          let slot=sheetSlot(s)*50u+(side-1u)*25u+i;
          if(spray[slot].pos.w==0.){
            let h=hash(vec2f(tag,f32(i)));
            let v=(edge[i]-previous[i])/dt;
            let vel=v*min(1.,18./max(.01,length(v)))+vec3f(sin(tag+h*7.),.7-h,cos(tag-h*5.))*2.3;
            let radius=min(.32,s.a.w*(.073+.165*h*h));
            spray[slot]=Parcel(vec4f(edge[i],radius),vec4f(vel,1.+.21*h));
          }
        }
        links[row+i]=Link(vec4f(edge[i],idKey),vec4f(previous[i],tear[i]));
      }
    }
  }
  for(var i=0u;i<25u;i++){
    let old=links[first+i].now;
    let reset=old.w!=idKey || distance(old.xyz,p[i])>select(1.3,.19,cloth);
    if(!cloth && !reset && f.metal.w>0. && f.metal.w<=.05 && i>4u && i<24u){
      // Each chain owns a disjoint range, also when the CPU compacts the
      // contact list. Never overwrite a live parcel from the FLIP solver.
      let count=(arrayLength(&links)/25u-9u)/3u;
      let slots=arrayLength(&spray)/count-50u;
      let offset=u32(floor(f.eye.w*60.))*23u+i;
      let slot=50u*count+slots*sheetSlot(s)+offset%slots;
      let key=vec2f(f32(offset),s.info.y);
      let breakup=smoothstep(.04,.31,s.info.z)*(1.-smoothstep(.75,.99,s.info.z));
      if(spray[slot].pos.w==0. && hash(key)<breakup*dt*7.2){
        let size=hash(key+7.);
        let y=select(-1.,1.,hash(key+4.)>.5);
        let edge=links[first+select(25u,50u,y>0.)+i];
        let momentum=(edge.now.xyz-edge.last.xyz)/dt;
        let normal=normalize(edge.now.xyz-p[i]+.0001);
        let v=momentum*min(1.,23./max(.01,length(momentum)))+normal*(1.9+3.1*size);
        let radius=.029+.114*size*size;
        spray[slot]=Parcel(vec4f(edge.now.xyz,radius),vec4f(v,.86+.36*hash(key+9.)));
      }
    }
    links[first+i]=Link(vec4f(p[i],idKey),select(old,vec4f(p[i],idKey),reset));
  }
}
// Irradiance from the surrounding lake, the brightest rivulets and the
// moving jets. Test terrain occlusion here once, then reuse it in the fog.
@compute @workgroup_size(4,4,4)
fn bounce(@builtin(global_invocation_id) id:vec3u){
  let uv=(vec3f(id)+.5)/vec3f(textureDimensions(radiance));
  let p=(uv-vec3f(.5,.28,.5))*vec3f(34.,19.,34.);
  var light=vec3f();
  for(var i=0;i<16;i++){
    var s=vec3f(); var power=0.;
    if(i<8){
      let angle=f32(i)*2.399963;
      let pos=vec2f(cos(angle),sin(angle))*(11.+f32(i%3)*3.1);
      let lava=water(pos);
      s=vec3f(pos.x,lava.x+f.forward.w+.7,pos.y);
      power=6.*lava.w*lava.w;
    }else{
      let l=f.lamps[i-8]; s=l.xyz; power=l.w*2.7;
    }
    if(power<=.001){continue;}
    var visibility=1.;
    for(var k=1;k<=5;k++){
      let q=mix(p,s,f32(k)/6.);
      visibility=min(visibility,smoothstep(-.4,.51,q.y-rock(q.xz)));
    }
    visibility*=blocked(p,s);
    let d=s-p;
    light+=vec3f(1.,.251,.051)*power*(.035+.965*visibility)/(1.+dot(d,d)*.33);
  }
  // A scatter pass bins emitted power for all visible hot parcels.
  // A compact 3x3x3 footprint keeps the work independent of the spray count.
  var flicker=0.;
  for(var k=0;k<27;k++){
    let off=vec3i(k%3,(k/3)%3,k/9)-1;
    let c=vec3i(id)+off;
    if(all(c>=vec3i()) && all(c<vec3i(32,16,32))){
      let index=c.x+32*(c.y+16*c.z);
      flicker+=f32(luminous[index])/(4096.*(1.+2.*dot(vec3f(off),vec3f(off))));
    }
  }
  light+=vec3f(1.7,.44,.066)*min(flicker,2.);
  textureStore(radiance,vec3i(id),vec4f(light,1.));
}
