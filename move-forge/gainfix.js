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
const api={analyze,cmds,median};
if(typeof module!=='undefined')module.exports=api;else root.GainFix=api;
})(this);
