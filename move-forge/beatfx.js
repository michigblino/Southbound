/* Schläge erkennen, Tempo schätzen und Time-Stretch (WSOLA) – reines JavaScript, läuft im Worker. */
(function(root){
function biq(type,fc,sr){const w=2*Math.PI*fc/sr,c=Math.cos(w),al=Math.sin(w)/(2*.7071);let b0,b1,b2;if(type==='lp'){b0=(1-c)/2;b1=1-c;b2=b0}else{b0=(1+c)/2;b1=-(1+c);b2=b0}const a0=1+al;
 return{b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:-2*c/a0,a2:(1-al)/a0,x1:0,x2:0,y1:0,y2:0}}
const bq=(f,x)=>{const y=f.b0*x+f.b1*f.x1+f.b2*f.x2-f.a1*f.y1-f.a2*f.y2;f.x2=f.x1;f.x1=x;f.y2=f.y1;f.y1=y;return y};
/* Einsatz-Funktion (10 ms Raster): Summe der positiven Energieanstiege in drei Bändern */
function onsetEnv(x,sr){const hop=Math.round(sr*.01),n=Math.floor(x.length/hop),F=[biq('lp',200,sr),biq('hp',200,sr),biq('lp',3000,sr),biq('hp',3000,sr)],E=[new Float32Array(n),new Float32Array(n),new Float32Array(n)];
 for(let k=0;k<n;k++){let a=0,b=0,c=0;for(let j=0;j<hop;j++){const v=x[k*hop+j],l=bq(F[0],v),m=bq(F[2],bq(F[1],v)),h=bq(F[3],v);a+=l*l;b+=m*m;c+=h*h}E[0][k]=Math.log10(a/hop+1e-10);E[1][k]=Math.log10(b/hop+1e-10);E[2][k]=Math.log10(c/hop+1e-10)}
 const env=new Float32Array(n);for(let k=1;k<n;k++){let s=0;for(let b=0;b<3;b++){const d=E[b][k]-E[b][k-1];if(d>0)s+=d}env[k]=s}
 return{hop,env}}
/* Einsätze als Spitzen über einer gleitenden Schwelle; min. Abstand minGap (s) */
function onsets(o,sr,minGap){const{env,hop}=o,n=env.length,W=50,g=Math.max(1,Math.round((minGap||.07)*sr/hop)),out=[];
 for(let k=1;k<n-1;k++){if(env[k]<env[k-1]||env[k]<env[k+1])continue;let s=0,c=0;for(let j=Math.max(0,k-W);j<Math.min(n,k+W);j++){s+=env[j];c++}const thr=s/c*1.5+.02;if(env[k]<thr)continue;
  if(out.length&&k-out[out.length-1].k<g){if(env[k]>out[out.length-1].v)out[out.length-1]={k,v:env[k]};continue}out.push({k,v:env[k]})}
 return out.map(p=>({t:p.k*hop/sr,s:p.k*hop,v:p.v}))}
/* Tempo per Autokorrelation (70–180 BPM, bevorzugt 85–160) und Phase des Rasters */
function tempo(o,sr){const{env,hop}=o,n=env.length,fps=sr/hop,lo=Math.floor(fps*60/180),hi=Math.ceil(fps*60/70);if(n<hi*3)return null;
 let m=0;for(const v of env)m+=v;m/=n;const e=Array.from(env,v=>v-m);let best=0,bl=lo;
 for(let L=lo;L<=hi;L++){let s=0;for(let k=0;k+L<n;k++)s+=e[k]*e[k+L];s/=(n-L);const bpm=60*fps/L,w=bpm>=85&&bpm<=160?1:.8;if(s*w>best){best=s*w;bl=L}}
 /* Feinwert: Parabel um das Maximum */
 const ac=L=>{let s=0;for(let k=0;k+L<n;k++)s+=e[k]*e[k+L];return s/(n-L)},a=ac(bl-1),b=ac(bl),c=ac(bl+1),den=a-2*b+c,Lf=bl+(den?(a-c)/(2*den):0),bpm=60*fps/Lf;
 /* Phase: Versatz mit der größten Summe an Rasterpunkten */
 const P=Lf;let bp=0,bs=-1;for(let ph=0;ph<P;ph++){let s=0;for(let t=ph;t<n;t+=P)s+=env[Math.round(t)]||0;if(s>bs){bs=s;bp=ph}}
 return{bpm,beat:60/bpm,phase:bp*hop/sr}}
/* WSOLA Time-Stretch: factor = neue Länge / alte Länge. Arbeitet auf allen Kanälen mit denselben Versätzen. */
function wsola(chs,sr,factor){const N=Math.round(sr*.04),Hs=N>>1,Ha=Hs/factor,tol=Math.round(sr*.012),L=chs[0].length,outLen=Math.round(L*factor)+N,out=chs.map(()=>new Float32Array(outLen)),wsum=new Float32Array(outLen);
 const win=new Float32Array(N);for(let i=0;i<N;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/N);
 const mono=chs.length>1?chs[0].map((v,i)=>(v+chs[1][i])*.5):chs[0];let prev=0,k=0;
 for(let os=0;os+N<outLen;os+=Hs,k++){const nominal=Math.round(k*Ha);if(nominal+N+tol>=L)break;let best=nominal;
  if(k>0){const tgt=prev+Hs;let bc=-Infinity;for(let d=-tol;d<=tol;d+=2){const p=nominal+d;if(p<0||p+N>=L)continue;let c=0;for(let i=0;i<N;i+=4)c+=mono[p+i]*mono[tgt+i];if(c>bc){bc=c;best=p}}}
  for(let ch=0;ch<chs.length;ch++){const s=chs[ch],o=out[ch];for(let i=0;i<N;i++)o[os+i]+=s[best+i]*win[i]}for(let i=0;i<N;i++)wsum[os+i]+=win[i];prev=best}
 const len=Math.round(L*factor);for(let ch=0;ch<out.length;ch++){const o=out[ch];for(let i=0;i<len;i++)if(wsum[i]>1e-3)o[i]/=wsum[i]}
 return out.map(o=>o.subarray(0,len))}
const api={onsetEnv,onsets,tempo,wsola};
if(typeof module!=='undefined')module.exports=api;else root.BeatFX=api;
})(this);
