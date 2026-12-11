/* Stimmbearbeitung: Tonhöhe erkennen (YIN), Tonhöhe verschieben ohne Micky-Maus-Effekt (PSOLA),
   Auto-Tune auf eine Tonleiter, Harmonien und Vocoder. Reines JavaScript, läuft im Worker. */
(function(root){
const midi=f=>69+12*Math.log2(f/440),hzOf=m=>440*Math.pow(2,(m-69)/12);
/* Tonhöhenverlauf alle 10 ms. Liefert {hop (Samples bei sr), f0: Float32Array (0 = stimmlos)} */
function pitchTrack(x,sr){const d=Math.max(1,Math.round(sr/11025)),fs=sr/d,n=Math.floor(x.length/d),y=new Float32Array(n);
 for(let i=0;i<n;i++){let s=0;for(let k=0;k<d;k++)s+=x[i*d+k];y[i]=s/d}
 const W=Math.round(fs*.04),tmin=Math.floor(fs/1000),tmax=Math.ceil(fs/70),hop=Math.round(fs*.01),F=Math.max(0,Math.floor((n-W-tmax)/hop)+1);
 let pk=0;for(let i=0;i<n;i++)pk=Math.max(pk,Math.abs(y[i]));const gate=pk*.02;
 const f0=new Float32Array(F),dif=new Float64Array(tmax+2);
 for(let f=0;f<F;f++){const o=f*hop;let e=0;for(let j=0;j<W;j++)e+=y[o+j]*y[o+j];if(Math.sqrt(e/W)<gate){f0[f]=0;continue}
  dif[0]=1;let run=0,best=-1;
  for(let t=1;t<=tmax;t++){let s=0;for(let j=0;j<W;j++){const v=y[o+j]-y[o+j+t];s+=v*v}run+=s;dif[t]=run>0?s*t/run:1}
  for(let t=tmin;t<tmax;t++){if(dif[t]<.15){while(t+1<tmax&&dif[t+1]<dif[t])t++;best=t;break}}
  if(best<0){f0[f]=0;continue}
  const a=dif[best-1],b=dif[best],c=dif[best+1],den=a-2*b+c,tt=best+(den?(a-c)/(2*den):0);f0[f]=fs/tt}
 /* Ausreißer glätten (Median aus 5) */
 const g=new Float32Array(F);for(let f=0;f<F;f++){const w=[];for(let k=f-2;k<=f+2;k++)if(k>=0&&k<F&&f0[k]>0)w.push(f0[k]);g[f]=f0[f]>0&&w.length>=3?w.sort((p,q)=>p-q)[w.length>>1]:f0[f]}
 return{hop:hop*d,off:Math.round(W*d/2),f0:g}}
const f0At=(pt,t)=>{const k=Math.round((t-pt.off)/pt.hop);return k>=0&&k<pt.f0.length?pt.f0[k]:0};
/* PSOLA: x mono, ratioAt(t,f0) -> Verhältnis (1 = gleich). voicedOnly: stimmlose Teile weglassen (für Harmonien) */
function psola(x,sr,pt,ratioAt,voicedOnly){const N=x.length,out=new Float32Array(N),marks=[];let t=0;
 while(t<N){const f=f0At(pt,t),P=Math.max(16,Math.round(f>0?sr/f:sr/200));marks.push(t,P,f);t+=P}
 const M=marks.length/3,near=ts=>{let lo=0,hi=M-1;while(lo<hi){const mid=(lo+hi)>>1;if(marks[mid*3]<ts)lo=mid+1;else hi=mid}if(lo>0&&ts-marks[(lo-1)*3]<marks[lo*3]-ts)lo--;return lo};
 let ts=0;
 while(ts<N){const k=near(ts),ta=marks[k*3],P=marks[k*3+1],f=marks[k*3+2],r=f>0?ratioAt(ts,f):1;
  if(!(voicedOnly&&f<=0)){const g=1/Math.max(1,r);for(let j=-P;j<=P;j++){const si=ta+j,di=ts+j;if(si<0||si>=N||di<0||di>=N)continue;out[di]+=x[si]*(.5+.5*Math.cos(Math.PI*j/P))*g}}
  ts+=Math.max(8,Math.round(P/r))}
 return out}
/* Tonleiter: key 0..11, scale 'maj'|'min'|'chr' */
const SCL={maj:[0,2,4,5,7,9,11],min:[0,2,3,5,7,8,10],chr:[0,1,2,3,4,5,6,7,8,9,10,11]};
function snap(m,key,scale){const s=SCL[scale]||SCL.chr;let best=m,bd=1e9;for(let o=-1;o<=1;o++){const base=Math.floor(m/12)*12+o*12;for(const p of s){const c=base+((p+key)%12);const d=Math.abs(c-m);if(d<bd){bd=d;best=c}}}return best}
function stepScale(note,steps,key,scale){const s=(SCL[scale]||SCL.chr).map(p=>(p+key)%12).sort((a,b)=>a-b),L=s.length;
 const pc=((note%12)+12)%12;let idx=s.indexOf(pc);if(idx<0){idx=0;let bd=99;s.forEach((p,i)=>{const d=Math.min(Math.abs(p-pc),12-Math.abs(p-pc));if(d<bd){bd=d;idx=i}})}
 const tot=idx+steps,oct=Math.floor(tot/L),ni=((tot%L)+L)%L;return note-pc+s[ni]+12*oct+(s[ni]<s[idx]&&steps>0?0:0)}
/* Zielverlauf (Halbtöne) je Frame: Auto-Tune mit Stärke und Geschwindigkeit, plus Transponieren */
function targets(pt,o){const F=pt.f0.length,src=new Float32Array(F),tgt=new Float32Array(F),note=new Float32Array(F);const a=o.speed;let d=0;
 for(let f=0;f<F;f++){const v=pt.f0[f];if(v<=0){src[f]=NaN;tgt[f]=NaN;note[f]=NaN;continue}const m=midi(v),n=snap(m,o.key,o.scale),want=(n-m)*o.strength;d+=a*(want-d);src[f]=m;tgt[f]=m+d+o.transpose;note[f]=n+o.transpose}
 return{src,tgt,note}}
/* Biquad-Bandpass (RBJ) */
function bp(x,sr,fc,Q){const w=2*Math.PI*fc/sr,al=Math.sin(w)/(2*Q),a0=1+al,b0=al/a0,b2=-al/a0,a1=-2*Math.cos(w)/a0,a2=(1-al)/a0,y=new Float32Array(x.length);let x1=0,x2=0,y1=0,y2=0;
 for(let i=0;i<x.length;i++){const v=b0*x[i]+b2*x2-a1*y1-a2*y2;x2=x1;x1=x[i];y2=y1;y1=v;y[i]=v}return y}
/* Vocoder: Stimme (mod) prägt den Klang eines Synths (car) in 20 Bändern */
function vocoder(mod,car,sr){const N=mod.length,out=new Float32Array(N),B=20,lo=120,hi=7000,att=Math.exp(-1/(sr*.004)),rel=Math.exp(-1/(sr*.03));
 for(let b=0;b<B;b++){const fc=lo*Math.pow(hi/lo,b/(B-1)),m=bp(mod,sr,fc,5),c=bp(car,sr,fc,5);let e=0;for(let i=0;i<N;i++){const v=Math.abs(m[i]);e=v>e?att*e+(1-att)*v:rel*e+(1-rel)*v;out[i]+=c[i]*e}}
 /* Zischlaute der Stimme leicht dazumischen, damit Wörter verständlich bleiben */
 const hs=bp(mod,sr,7500,.7);for(let i=0;i<N;i++)out[i]+=hs[i]*.5;return out}
/* Synth-Träger: Sägezahn-Akkord. notesAt(t)-> Array von MIDI-Noten (oder null = Rauschen) */
function carrier(N,sr,notesAt){const out=new Float32Array(N),ph=new Float64Array(8);let cur=[];
 for(let i=0;i<N;i++){if(i%256===0)cur=notesAt(i)||[];let s=0;if(cur.length){for(let k=0;k<cur.length&&k<8;k++){ph[k]+=hzOf(cur[k])/sr;ph[k]-=Math.floor(ph[k]);s+=(2*ph[k]-1)*.35}}else s=(Math.random()*2-1)*.25;out[i]=s}return out}
function norm(a,peak){let m=0;for(const v of a)m=Math.max(m,Math.abs(v));if(m>0)for(let i=0;i<a.length;i++)a[i]*=peak/m}
/* Hauptfunktion. x mono. o: key, scale, strength 0..1, speed 0..1, transpose, harm: Array von Tonleiter-Schritten, voc: 'off'|'follow'|'chords', chordsAt(tSec)->MIDI[], mix 0..1 (Vocoder-Anteil) */
function process(x,sr,o){const pt=pitchTrack(x,sr),T=targets(pt,o),fr=t=>{const k=Math.round((t-pt.off)/pt.hop);return k>=0&&k<T.tgt.length?k:-1};
 const lead=psola(x,sr,pt,(t,f)=>{const k=fr(t);return k<0||!isFinite(T.tgt[k])?Math.pow(2,o.transpose/12):Math.pow(2,(T.tgt[k]-midi(f))/12)},false);
 const L=new Float32Array(x.length),R=new Float32Array(x.length);
 (o.harm||[]).forEach((st,h)=>{const v=psola(x,sr,pt,(t,f)=>{const k=fr(t);if(k<0||!isFinite(T.note[k]))return 1;const hn=stepScale(Math.round(T.note[k]),st,o.key,o.scale);return Math.pow(2,(hn+(T.tgt[k]-T.note[k])-midi(f))/12)},true);
  const pan=h%2?.75:-.75,gl=.55*(1-pan)/2*2*.7,gr=.55*(1+pan)/2*2*.7;for(let i=0;i<v.length;i++){L[i]+=v[i]*gl;R[i]+=v[i]*gr}});
 let voc=null;if(o.voc&&o.voc!=='off'){const notesAt=i=>{if(o.voc==='chords')return o.chordsAt(i/sr);const k=fr(i);if(k<0||!isFinite(T.note[k]))return null;const n=Math.round(T.note[k]);return[n,stepScale(n,2,o.key,o.scale),stepScale(n,4,o.key,o.scale),n-12]};
  voc=vocoder(lead,carrier(x.length,sr,notesAt),sr);norm(voc,.9)}
 const dry=o.voc&&o.voc!=='off'?1-o.mix:1;let pl=0;for(const v of lead)pl=Math.max(pl,Math.abs(v));const lg=pl>0?.8/pl:1;
 for(let i=0;i<x.length;i++){const d=lead[i]*lg*dry+(voc?voc[i]*o.mix:0);L[i]+=d;R[i]+=d}
 const both=new Float32Array(x.length*2);both.set(L);both.set(R,x.length);norm(both,.95);
 const step=Math.max(1,Math.floor(T.src.length/800));return{L:both.slice(0,x.length),R:both.slice(x.length),curve:{hop:pt.hop*step/sr,src:Array.from(T.src.filter((_,i)=>i%step===0)),tgt:Array.from(T.tgt.filter((_,i)=>i%step===0))}}}
const api={pitchTrack,psola,process,snap,stepScale,midi,hzOf,SCL};
if(typeof module!=='undefined')module.exports=api;else root.VoxFX=api;
})(this);
