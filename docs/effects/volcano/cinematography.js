// Absolute-time camera marks. Pivot, lens distance and angle are interpolated
// together so a replay and a real-time take travel the same path.
const shots = [
  // time, yaw, pitch, radius, target x/y/z
  [[0,-.28,.19,32,0,4,0],[4.4,.02,.08,22,0,4.6,0]],
  [[4.4,.87,.23,13,13,.4,15],[8.65,1.29,.115,9,14,1.5,12]],
  [[8.65,-.53,.125,26,-9,4,-10],[12,.05,.22,29,-4,4,-7]],
  [[12,.21,.56,22,1,2,-2],[16.4,.72,.32,17,0,3.8,0]],
  // Follow the first pendant from its fissure down to the catch basin.
  [[16.4,.46,-.26,9,-21,34.4,-14],[17.95,.32,-.12,9.5,-21,34,-14],
   [18.8,.22,.11,11,-20.71,26.8,-14],[19.6,.12,.19,13,-20.42,11.8,-14],
   [20.04,.16,.29,13.3,-20.23,.1,-14],[20.33,.18,.31,13.5,-20.2,-2.36,-14],
   [21.5,.24,.21,17,-20,-2.27,-14]],
  [[21.5,.65,.14,4.2,-.12,7.04,0],[24.25,1.02,.08,3.1,-.05,7.27,0]],
  [[24.25,.82,.055,3.75,.12,7.47,0],[26.54,1.01,.14,3.47,.15,7.29,0]],
  [[26.54,1.3,.54,16,.6,3.3,1],[28.17,1.49,.47,21,.8,2,1]],
  [[28.17,.73,.11,2.52,.25,7.45,.01],[29.58,.85,.15,2.86,.19,7.4,0]],
  [[29.58,-.41,.054,3.93,.12,7.56,0],[31.42,-.22,.095,3.6,.15,7.38,0]],
  [[31.42,.51,.24,1.02,.6,7.21,0],[32.65,.31,.139,.82,.61,7.165,0],
   [33.92,.17,.40,1.07,.61,7.19,0]],
  [[33.92,1.2,-.08,1.60,-.16,7.7,0],[34.95,1.08,-.035,1.42,-.13,7.74,0]],
  [[34.95,-.31,.68,1.45,.61,7.17,0],[36.28,.19,.54,1.32,.62,7.17,0]],
  // One continuous crane move through the last strike and the breaking wall.
  [[36.28,.67,.085,4.35,.17,7.52,0],[37.56,.80,.19,5.25,.24,7.12,0],
   [38.24,.86,.46,13,.41,5.44,0],[39.96,.65,.42,32,0,3.3,-1],
   [42.4,.37,.22,35,0,4,-1],[47,-.28,.19,32,0,4,0]]
];
export function getForgeCameraTarget(t) {
  const shot=shots.findLast(s=>t>=s[0][0])??shots[0];
  const i=Math.max(0,Math.min(shot.length-2,shot.findLastIndex(row=>row[0]<=t)));
  const a=shot[i],b=shot[i+1],span=b[0]-a[0];
  const u=Math.min(1,Math.max(0,(t-a[0])/span));
  const tangent=(k,j)=>{
    if(!k || k===shot.length-1)return 0;
    const prev=shot[k-1], here=shot[k], next=shot[k+1];
    const l=(here[j]-prev[j])/(here[0]-prev[0]),r=(next[j]-here[j])/(next[0]-here[0]);
    return l*r>0?2*l*r/(l+r):0;
  };
  const at=j=>a[j]+(b[j]-a[j])*u*u*(3-2*u)+span*u*(1-u)*((1-u)*tangent(i,j)-u*tangent(i+1,j));
  return {yaw:at(1),pitch:at(2),dist:at(3),lookY:at(5),pivot:[at(4),at(5),at(6)],cut:true};
}
