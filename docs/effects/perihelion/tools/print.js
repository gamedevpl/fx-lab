import { plates } from './nb3-stats.js';

// Take the tonal landmarks from the reference at a single time, then hold
// them across the shot. Never rematch the histogram of a moving flash.
function ramp(a,b,t){ const u=Math.min(1,Math.max(0,(t-a)/(b-a))); return u*u*(3-2*u); }
const stock = plates.map(({base:b,goal:g},i)=>{
  let w=[.82,.33,.32,.73,.48,.68,.55,.078,.099,.85][i];
  const x=[0,...b.q,255], y=[0,...g.q,255];
  const slope=x.slice(1).map((a,j)=>(y[j+1]-y[j])/(a-x[j]));
  const m=x.map((_,j)=>!j?slope[0]:j===7?slope[6]:2/(1/slope[j-1]+1/slope[j]));
  const curve=Array.from({length:256},(_,l)=>{
    let a=0;
    while(a<6&&l>x[a+1]) a++;
    const dx=x[a+1]-x[a], t=(l-x[a])/dx;
    const dest=y[a]+(y[a+1]-y[a])*t*t*(3-2*t)+dx*t*(1-t)*((1-t)*m[a]-t*m[a+1]);
    return (l+w*(dest-l))/255;
  });
  const chroma=g.chroma.map((v,k)=>(v-b.chroma[k])*(i===2?.18:i===4?.80:1)/255);
  const local=Math.min(1.02,Math.max(.31,.77*(g.detail[1]/b.detail[1]-1)+.09));
  return {curve,chroma,local};
});
export function printSettings(t) {
  let a,b,f=0,k=1;
  if (t<0) { a=0; k=.56; }
  else if (t<17.4) {
    a=t<10 ? 0:1; b=a+1; f=a===0?ramp(7.7,9.95,t):ramp(10.3,13.7,t);
    k=1-.75*ramp(15.,17.3,t);
  } else if(t<27.8){ a=3; k=(.63+.37*ramp(19.2,22,t))*(1-.83*ramp(24.2,25.69,t)); }
  else if(t<37.5){ a=4; k=.16+.84*ramp(29.6,31.6,t); }
  else if(t<46.5){ a=5; k=.55+.45*ramp(39,44,t); }
  else if(t<58.5){ a=6; k=.56+.44*ramp(51,55,t); }
  else if(t<71.1){ a=7; b=8; f=ramp(61,69,t); }
  else a=9;
  const lo=stock[a], hi=stock[b??a];
  const mix=(x,y)=>x+(y-x)*f;
  return {lut:lo.curve.map((v,j)=>j/255+k*(mix(v,hi.curve[j])-j/255)),
          dusk:t< -2?.34:t<0?.075:0,
          ash:a===7?.17:0,
          cast:lo.chroma.map((v,j)=>k*mix(v,hi.chroma[j])*(a===7?.28:1)),
          detail:mix(lo.local,hi.local)*(.55+.45*k)};
}
