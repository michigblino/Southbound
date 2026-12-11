/* Erkennt Pegelsprünge (z. B. durch automatische Gain-Regelung am Mikro wie RØDE GainAssist)
   aus dem Lautheitsverlauf (Momentary Loudness, alle 100 ms) und berechnet eine Korrekturkurve.
   Kurze Dynamik (Beats, Wörter) bleibt erhalten, nur der Grundpegel über mehrere Sekunden wird angeglichen. */
(function(root){
function median(a){if(!a.length)return NaN;const s=a.slice().sort((x,y)=>x-y),m=s.length>>1;return s.length%2?s[m]:(s[m-1]+s[m])/2}
/* M: Array von {t, m} (Sekunden, LUFS). Liefert {t[], ref[], gain[] (dB), jumps[], g} */
function analyze(M,opt){opt=opt||{};const dt=.1,W=Math.round((opt.win||1.5)/dt),MAX=opt.max||12;
 const v=M.map(x=>isFinite(x.m)?x.m:-70),top=median(v.filter(x=>x>-70).sort((a,b)=>b-a).slice(0,Math.max(1,Math.ceil(v.length*.5)))),gate=top-25;
 /* gleitender Energie-Mittelwert nur über hörbare Werte */
 const ref=v.map((_,i)=>{let e=0,n=0;for(let j=Math.max(0,i-W);j<=Math.min(v.length-1,i+W);j++)if(v[j]>gate){e+=Math.pow(10,v[j]/10);n++}return n>=W*.25?10*Math.log10(e/n):NaN});
 /* Lücken (Stille) mit Nachbarwerten füllen */
 let last=NaN;for(let i=0;i<ref.length;i++){if(isFinite(ref[i]))last=ref[i];else ref[i]=last}
 last=NaN;for(let i=ref.length-1;i>=0;i--){if(isFinite(ref[i]))last=ref[i];else ref[i]=last}
 const sr=ref.filter(isFinite).sort((a,b)=>a-b),g=sr.length?sr[Math.floor(sr.length*.7)]:NaN; /* Ziel: typischer „normaler“ Pegel (70. Perzentil) */
 /* Korrektur = Abstand zum Gesamtpegel, nur bei deutlichen Abweichungen (>1,5 dB), begrenzt */
 let gain=ref.map(r=>{if(!isFinite(r))return 0;let d=g-r;const dz=1;d=Math.abs(d)<dz?0:d-Math.sign(d)*dz;return Math.max(-MAX,Math.min(MAX,d))});
 /* glätten: ca. 1 s */
 const S=Math.round(.3/dt);gain=gain.map((_,i)=>{let s=0,n=0;for(let j=Math.max(0,i-S);j<=Math.min(gain.length-1,i+S);j++){s+=gain[j];n++}return s/n});
 /* Sprünge erkennen: Grundpegel ändert sich um >4 dB innerhalb von 1,5 s und bleibt mind. 2 s */
 const jumps=[],L=Math.round(1.5/dt),H=Math.round(2/dt);let i=L;
 while(i<ref.length-H){const d=ref[i]-ref[i-L];if(Math.abs(d)>4){let ok=true;for(let k=i;k<i+H;k++)if(Math.abs(ref[k]-ref[i])>3){ok=false;break}if(ok){jumps.push({t:M[i].t,db:d});i+=H;continue}}i++}
 return{t:M.map(x=>x.t),ref,gain,jumps,g}}
/* ffmpeg asendcmd-Befehle für volume@gf (alle 50 ms, linear interpoliert) */
function cmds(res){const out=[];const{t,gain}=res;let prev=null;
 for(let i=0;i<t.length;i++){const a=gain[i],b=i+1<t.length?gain[i+1]:a;for(const f of [0,.5]){const tt=t[i]-.05+f*.1,db=a+(b-a)*f;if(tt<0)continue;const lin=Math.pow(10,db/20).toFixed(4);if(lin!==prev){out.push(`${tt.toFixed(3)} volume@gf volume ${lin};`);prev=lin}}}
 return out.join('\n')}
/* --- Band-Analyse: unterscheidet Mikro-Gain-Regelung (alle Bänder gleich) von Musik (Filter, Mutes) --- */
function biq(type,fc,sr,Q){const w=2*Math.PI*fc/sr,c=Math.cos(w),al=Math.sin(w)/(2*(Q||.7071));let b0,b1,b2;
 if(type==='lp'){b0=(1-c)/2;b1=1-c;b2=(1-c)/2}else{b0=(1+c)/2;b1=-(1+c);b2=(1+c)/2}const a0=1+al;return{b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:-2*c/a0,a2:(1-al)/a0,x1:0,x2:0,y1:0,y2:0}}
function bq(f,x){const y=f.b0*x+f.b1*f.x1+f.b2*f.x2-f.a1*f.y1-f.a2*f.y2;f.x2=f.x1;f.x1=x;f.y2=f.y1;f.y1=y;return y}
/* Streaming: feed(Float32 mono) wiederholt aufrufen, dann done() -> {t[], E:[[low],[mid],[high],[all]]} in dB je 100 ms */
function bandMeter(sr){const lp=biq('lp',250,sr),hp1=biq('hp',250,sr),lp2=biq('lp',2500,sr),hp=biq('hp',2500,sr),hop=Math.round(sr*.1),E=[[],[],[],[]],t=[];let a=[0,0,0,0],n=0,k=0;
 return{feed(x){for(let i=0;i<x.length;i++){const v=x[i],l=bq(lp,v),m=bq(lp2,bq(hp1,v)),h=bq(hp,v);a[0]+=l*l;a[1]+=m*m;a[2]+=h*h;a[3]+=v*v;
   if(++n===hop){for(let b=0;b<4;b++)E[b].push(10*Math.log10(a[b]/n+1e-12));t.push((k+.5)*.1);k++;a=[0,0,0,0];n=0}}},done(){return{t,E}}}}
function analyzeBands(B,opt){opt=opt||{};const N=B.t.length,W=10,MAX=opt.max||12;
 const tops=[0,1,2,3].map(b=>{const s=B.E[b].slice().sort((x,y)=>y-x);return s[Math.floor(s.length*.05)]}),use=[0,1,2].filter(b=>tops[b]>tops[3]-30);
 const P=B.E.map(a=>a.map(v=>Math.pow(10,v/10))),cs=P.map(a=>{const c=new Float64Array(N+1);for(let i=0;i<N;i++)c[i+1]=c[i]+a[i];return c});
 const avg=(b,a,e)=>{a=Math.max(0,a);e=Math.min(N,e);return e>a?10*Math.log10((cs[b][e]-cs[b][a])/(e-a)+1e-12):NaN};
 /* 1) Sprungkandidaten: alle Bänder ändern sich im selben Moment um fast denselben Betrag (typisch für automatische Gain-Regelung) */
 const sc=new Float32Array(N),sz=new Float32Array(N);
 for(let i=W;i<N-W;i++){const d=use.map(b=>avg(b,i,i+W)-avg(b,i-W,i));if(d.some(x=>!isFinite(x)))continue;const m=d.reduce((x,y)=>x+y,0)/d.length,sp=Math.max(...d)-Math.min(...d);
  if(Math.abs(m)>=3&&d.every(x=>Math.sign(x)===Math.sign(m)&&Math.abs(x)>=2)&&sp<=Math.max(2.5,.3*Math.abs(m))){sc[i]=Math.abs(m)-sp;sz[i]=m}}
 const steps=[];for(let i=1;i<N-1;i++){if(sc[i]>0&&sc[i]>=sc[i-1]&&sc[i]>=sc[i+1]){let best=i;for(let k=i-W;k<=i+W;k++)if(k>=0&&k<N&&sc[k]>sc[best])best=k;if(best===i&&(!steps.length||i-steps[steps.length-1].i>=W))steps.push({i,t:B.t[i],db:sz[i]})}}
 /* 2) Nur echte Einbrüche korrigieren: Sprung runter und innerhalb von 1,5–30 s wieder hoch (ähnlich groß),
       und der Klang dazwischen hat dieselbe Balance wie davor. So bleiben Breaks, Drops und Filterfahrten unberührt. */
 const corr=new Float32Array(N),tilt=(a,e)=>use.map(b=>avg(b,a,e)),pairs=[];
 for(let k=0;k<steps.length;k++){const d=steps[k];if(d.db>-3)continue;const u=steps.slice(k+1).find(x=>x.db>0&&x.i>d.i+15&&x.i<d.i+300);if(!u)continue;
  const r=Math.abs(u.db)/Math.abs(d.db);if(r<.5||r>1.6)continue;
  const t0=tilt(d.i-W,d.i),t1=tilt(d.i+2,u.i-2),diff=t1.map((v,j)=>v-t0[j]),m=diff.reduce((x,y)=>x+y,0)/diff.length;if(Math.max(...diff)-Math.min(...diff)>4)continue;
  pairs.push(d,u);const amt=Math.min(MAX,(Math.abs(d.db)+Math.abs(u.db))/2);for(let i=d.i;i<u.i;i++)corr[i]=amt;k=steps.indexOf(u)}
 let gain=Array.from(corr,c=>Math.max(-MAX,Math.min(MAX,c)));
 const S=2;gain=gain.map((_,i)=>{let a=0,n=0;for(let j=Math.max(0,i-S);j<=Math.min(N-1,i+S);j++){a+=gain[j];n++}return a/n});
 const ref=B.E[3].map((_,i)=>avg(3,i-15,i+15)),srt=ref.filter(isFinite).sort((x,y)=>x-y);
 return{t:B.t,ref,gain,jumps:pairs.map(s=>({t:s.t,db:s.db})),g:srt[Math.floor(srt.length*.7)],bands:use.length}}
/* --- Ducking nach lauten Einsätzen ausgleichen (Mikro regelt nach einem Einsatz innerhalb von 1–3 s runter) ---
   Erkennung: Pegel steigt in Bass+Mitten schnell an (Einsatz), fällt dann in allen tragenden Bändern über 1–3 s
   wieder ab, ohne dass sich die Klangbalance stark ändert. Korrektur: Abfall nachzeichnen und umkehren,
   gehalten bis zum Ende des lauten Teils (nächster deutlicher Pegelabfall). */
function duckComp(B,opt){opt=opt||{};const N=B.t.length,MAX=opt.max||9,main=[0,1].filter(b=>B.E[b].some(v=>v>-90));
 const sm=(a,w)=>{const o=new Float32Array(a.length);let s=0;const q=[];for(let i=0;i<a.length;i++){const p=Math.pow(10,a[i]/10);q.push(p);s+=p;if(q.length>w)s-=q.shift();o[i]=10*Math.log10(s/q.length)}return o};
 const L=main.map(b=>B.E[b]),A=B.E[3],corr=new Float32Array(N),events=[];
 const lv=(arr,a,e)=>{a=Math.max(0,a);e=Math.min(N,e);let s=0,n=0;for(let i=a;i<e;i++){s+=Math.pow(10,arr[i]/10);n++}return n?10*Math.log10(s/n):NaN};
 for(let i=10;i<N-40;i++){
  /* Einsatz: Gesamtpegel steigt in 0,5 s um ≥5 dB gegenüber der Sekunde davor */
  const pre=lv(A,i-10,i),post=lv(A,i,i+5);if(!(post-pre>=5))continue;
  /* Abfall: Spitze in den ersten 0,8 s vs. Niveau 1,8–3,5 s danach, in allen tragenden Bändern */
  const drops=L.map(a=>lv(a,i+1,i+9)-lv(a,i+18,i+35));
  const d=Math.min(...drops);if(!(d>=2.5)||Math.max(...drops)-d>4){i+=4;continue}
  /* wie lange hält der laute Teil? bis der Gesamtpegel ≥6 dB unter das Niveau nach dem Abfall fällt (max. 60 s) */
  const held=lv(A,i+18,i+35);let end=Math.min(N,i+600);for(let k=i+35;k<Math.min(N,i+600);k+=5){if(lv(A,k,k+40)<held-6){end=k;break}} /* Ende erst, wenn es ≥4 s deutlich leiser bleibt (kurze Breaks überbrücken) */
  const amt=Math.min(MAX,d*1.0); /* vorsichtig: 75 % des gemessenen Abfalls, damit der erste Schlag nicht übertrieben wird */events.push({t:B.t[i],db:amt});
  for(let k=i;k<end;k++){const r=k<i+3?0:k<i+20?(k-i-3)/17:1;corr[k]=Math.max(corr[k],amt*r)}
  i+=40}
 return{corr,events}}
/* --- Leise Abschnitte (Breaks) näher an die lauten heranholen ---
   keep: wie viel dB Abstand zu den lauten Teilen bleiben darf; strength: Anteil, der darüber hinaus ausgeglichen wird. */
function macroLevel(B,base,opt){const N=B.t.length,keep=opt.keep,str=opt.strength,MAX=opt.max||12,W=15;
 const lev=B.E[3].map((v,i)=>v+(base?base[i]:0)),P=lev.map(v=>Math.pow(10,v/10)),cs=new Float64Array(N+1);for(let i=0;i<N;i++)cs[i+1]=cs[i]+P[i];
 const S=lev.map((_,i)=>{const a=Math.max(0,i-W),e=Math.min(N,i+W+1);return 10*Math.log10((cs[e]-cs[a])/(e-a)+1e-12)});
 const srt=S.slice().sort((a,b)=>a-b),loud=srt[Math.floor(srt.length*.75)],floor=loud-30;
 let g=S.map(v=>{if(v<floor)return 0;const d=loud-v-keep;return d>0?Math.min(MAX,d*str):0});
 const R=10;g=g.map((_,i)=>{let a=0,n=0;for(let j=Math.max(0,i-R);j<=Math.min(N-1,i+R);j++){a+=g[j];n++}return a/n});
 return{gain:g,max:Math.max(0,...g)}}
const api={analyze,cmds,median,bandMeter,analyzeBands,duckComp,macroLevel};
if(typeof module!=='undefined')module.exports=api;else root.GainFix=api;
})(this);
