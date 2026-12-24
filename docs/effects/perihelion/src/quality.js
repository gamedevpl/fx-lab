// Sampling changes only on explicit offline export. Live presets stay adaptive.
export function filmSampling(profile="standard") {
  switch(profile) {
    case "standard": return { shadow:2048, fog:.5, cells:[128,160,128], steps:220 };
    case "preview": return { shadow:4096, fog:.75, cells:[192,224,192], steps:384 };
    case "ultra": return { shadow:8192, fog:1, cells:[256,320,256], steps:512 };
    default: throw Error("Unknown film profile "+profile);
  }
}

// Centred, rotated low-discrepancy pattern. Same phase every frame.
export function pixelOffset(i,n) {
  if(n<=1) return [0,0];
  const k=Math.floor(i/2), a=(k+.5)*2.39996323;
  const r=Math.sqrt((2*k+1)/n)*.57*(i%2 ? -1 : 1);
  return i===n-1 && n%2 ? [0,0] : [r*Math.cos(a),r*Math.sin(a)];
}
