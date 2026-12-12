// Sagittal balance of the smith and his tool. The hip translates, the loaded
// trunk pitches about it, and the rib cage can twist independently of the belt.
import {clamp, smoothstep} from "../../src/gl-utils.js";
import {makeSpring, stepSpring} from "../../src/joint-physics.js";

const rearHeel=-.18, frontToe=.35;
export function createSmithBalance() {
  const hips=makeSpring(), lean=makeSpring(), twist=makeSpring(), sway=makeSpring();
  // Powered clavicle and elbow pole follow with separate inertia. Limit the
  // angular excursions before applying IK so a hot hand cannot invert a joint.
  const scapula=makeSpring(), elbow=makeSpring();
  function limit(joint,lo,hi){
    const value=clamp(joint.v,lo,hi);
    if(value!==joint.v){joint.v=value;joint.vel*=-.12;}
  }
  let rear=0, heel=0, start=0, end=0, phase=1, stanceTime=0;
  let load=.5, projected=0;
  function stepTo(offset) {
    start=rear; end=offset; phase=0; stanceTime=0;
  }
  function advance(dt,stroke,guard,toolX) {
    const {coil,drive,sweep}=stroke;
    // Weighted projection of the pelvis, upper body and hammer. The capture
    // point includes their momentum so a step starts before balance is lost.
    const center=hips.v+.08-.27*Math.sin(lean.v)+.065*toolX;
    projected=center+(hips.vel-.27*Math.cos(lean.v)*lean.vel)*.24;
    const back=rearHeel+rear;
    load=clamp((center-back)/(frontToe-back),0,1);
    if(phase===1){
      stanceTime+=dt;
      if(rear===0 && projected<back+.035)stepTo(-.19);
      else if(rear<0 && stanceTime>1.25 && guard<.12 && stroke.work<.08 && projected>rearHeel+.12)stepTo(0);
    }
    const leaning=.31*coil-.52*drive+.33*guard;
    const springCorrection=clamp(projected,back+.045,frontToe-.05)-projected;
    const targetHip=.12*drive-.105*coil-.11*guard+springCorrection*.75;
    // Torso and pelvis exchange angular/linear momentum while the legs drive
    // the pelvis towards the loaded boot. Soft limits come from foot support.
    const coupling=(lean.v-leaning)*8;
    stepSpring(hips,targetHip,85,14,dt,coupling);
    stepSpring(lean,leaning,102,13,dt,-hips.vel*3.1);
    stepSpring(twist,-.55*sweep+.50*drive,82,12,dt,-lean.vel*.36);
    // Load the back leg before the lift. The waist leads the change of
    // support, while the thorax lags and then rolls over the front boot.
    const transfer=.088*stroke.gather+.061*coil-.091*drive-.043*stroke.finish;
    stepSpring(sway,transfer,91,14,dt,-.042*twist.vel);
    limit(sway,-.137,.123);
    stepSpring(scapula,.21*coil-.16*drive+.29*guard,98,12,dt,-.21*twist.vel);
    stepSpring(elbow,.34*sweep-.25*drive+.44*guard,65,9,dt,-.51*scapula.vel);
    limit(scapula,-.24,.39);limit(elbow,-.49,.72);
    limit(lean,-.74,.65);limit(twist,-.84,.85);
    if(phase===1)return false;
    phase=Math.min(1,phase+dt/(end<start?.34:.39));
    rear=start+(end-start)*smoothstep(0,1,phase);
    heel=.105*Math.sin(Math.PI*phase)**2;
    if(phase===1){rear=end;heel=0;return true;}
    return false;
  }
  function impulse(power,vx,vz){
    sway.vel-=power*(.16+.19*vz);
    scapula.vel+=power*1.63;elbow.vel-=power*2.35;
    hips.vel-=power*(.25+.32*vx);
    lean.vel+=power*(1.12+.32*vx);
    twist.vel+=power*(.29-.82*vz);
  }
  function flinch(strength,side){
    sway.vel-=strength*side*.46;
    scapula.vel+=strength*2.15;elbow.vel+=strength*2.67;
    hips.vel-=1.33*strength;
    lean.vel+=1.75*strength;
    twist.vel+=1.85*strength*side;
  }
  return {hips,lean,twist,sway,scapula,elbow,advance,impulse,flinch,
    get rear(){return rear;},get heel(){return heel;},get load(){return load;},
    state:()=>({hip:hips.v,lean:lean.v,twist:twist.v,sway:sway.v,projected,scapula:scapula.v,elbow:elbow.v,frontLoad:load,rearOffset:rear,heel})};
}
