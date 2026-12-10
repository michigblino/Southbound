/* Vocal-Trennung (MDX-Net, UVR-Modell) – STFT/iSTFT und Chunking, ohne Abhängigkeiten.
   Wird im Browser als Skript geladen und in Node zum Testen per require. */
(function(root){
const NF=7680,HOP=1024,DF=3072,DT=256,NB=NF/2+1,CH=HOP*(DT-1),TRIM=NF/2,GEN=CH-2*TRIM;
const COS=new Float64Array(NF),SIN=new Float64Array(NF),WIN=new Float64Array(NF);
for(let j=0;j<NF;j++){COS[j]=Math.cos(2*Math.PI*j/NF);SIN[j]=-Math.sin(2*Math.PI*j/NF);WIN[j]=.5-.5*Math.cos(2*Math.PI*j/NF)}
/* Gemischte Radix-FFT (2,3,5) für N=7680, vorwärts. inRe/inIm mit Offset und Schrittweite, Ergebnis in outRe/outIm. */
const FAC=(()=>{const f=[];let m=NF;for(const p of [2,3,5])while(m%p===0){f.push(p);m/=p}return f})();
const tr=new Float64Array(8),ti=new Float64Array(8);
function rec(xr,xi,io,st,yr,yi,oo,N,lvl){
 if(N===1){yr[oo]=xr[io];yi[oo]=xi[io];return}
 const p=FAC[lvl],M=N/p,s0=NF/N,sp=NF/p;
 for(let r=0;r<p;r++)rec(xr,xi,io+r*st,st*p,yr,yi,oo+r*M,M,lvl+1);
 for(let k=0;k<M;k++){
  for(let r=0;r<p;r++){const a=yr[oo+r*M+k],b=yi[oo+r*M+k],t=(r*k*s0)%NF,c=COS[t],s=SIN[t];tr[r]=a*c-b*s;ti[r]=a*s+b*c}
  for(let q=0;q<p;q++){let sr=0,si=0;for(let r=0;r<p;r++){const t=(r*q*sp)%NF,c=COS[t],s=SIN[t];sr+=tr[r]*c-ti[r]*s;si+=tr[r]*s+ti[r]*c}yr[oo+k+q*M]=sr;yi[oo+k+q*M]=si}}}
const zr=new Float64Array(NF),zi=new Float64Array(NF),fr=new Float64Array(NF),fi=new Float64Array(NF);
function fft(xr,xi,yr,yi){rec(xr,xi,0,1,yr,yi,0,NF,0)}
/* Fensterquadrat-Summe für einen Chunk (gleich für alle Chunks) */
const WS=(()=>{const L=NF+HOP*(DT-1),w=new Float64Array(L);for(let i=0;i<DT;i++)for(let j=0;j<NF;j++)w[i*HOP+j]+=WIN[j]*WIN[j];return w})();
/* x: Float32Array der Länge CH (ein Kanal). Schreibt Re/Im der ersten DF Bins in inp (Float32Array 4*DF*DT) ab Kanal-Offset c0 */
function stftInto(x,inp,c0){const P=NF/2;
 for(let f=0;f<DT;f++){const base=f*HOP-P;
  for(let j=0;j<NF;j++){let i=base+j;if(i<0)i=-i;else if(i>=CH)i=2*(CH-1)-i;zr[j]=x[i]*WIN[j];zi[j]=0}
  fft(zr,zi,fr,fi);
  for(let k=0;k<DF;k++){inp[(c0*DF+k)*DT+f]=fr[k];inp[((c0+1)*DF+k)*DT+f]=fi[k]}}}
/* out: Float32Array 4*DF*DT (Modell-Ausgabe), Kanal c0. Liefert Float32Array der Länge GEN (ohne Rand) */
function istftFrom(out,c0){const L=NF+HOP*(DT-1),acc=new Float64Array(L),res=new Float32Array(GEN);
 for(let f=0;f<DT;f++){zr.fill(0);zi.fill(0);
  for(let k=0;k<DF;k++){const re=out[(c0*DF+k)*DT+f],im=out[((c0+1)*DF+k)*DT+f];zr[k]=re;zi[k]=-im;if(k>0){zr[NF-k]=re;zi[NF-k]=im}}
  fft(zr,zi,fr,fi); /* inverse über konjugierte Vorwärts-FFT: Realteil von conj(FFT(conj X))/N */
  const o=f*HOP;for(let j=0;j<NF;j++)acc[o+j]+=fr[j]/NF*WIN[j]}
 const P=NF/2;for(let j=0;j<GEN;j++){const i=P+TRIM+j;res[j]=acc[i]/Math.max(WS[i],1e-8)}return res}
/* Hauptfunktion: L, R = Float32Array gleicher Länge. run(Float32Array)->Promise<Float32Array>. onProg(i,n) */
async function separate(L,R,run,onProg,comp){comp=comp||1.009;const n=L.length,pad=GEN-n%GEN,tot=TRIM+n+pad+TRIM;
 const mp=[new Float32Array(tot),new Float32Array(tot)];mp[0].set(L,TRIM);mp[1].set(R,TRIM);
 const voc=[new Float32Array(n+pad),new Float32Array(n+pad)],steps=Math.ceil((n+pad)/GEN),inp=new Float32Array(4*DF*DT);let k=0;
 for(let i=0;i<n+pad;i+=GEN,k++){
  for(let c=0;c<2;c++)stftInto(mp[c].subarray(i,i+CH),inp,c*2);
  const out=await run(inp);
  for(let c=0;c<2;c++){const r=istftFrom(out,c*2);for(let j=0;j<GEN&&i+j<n+pad;j++)voc[c][i+j]=r[j]*comp}
  if(onProg)await onProg(k+1,steps)}
 return[voc[0].subarray(0,n),voc[1].subarray(0,n)]}
const api={separate,NF,HOP,DF,DT,CH,GEN,fft,steps:n=>Math.ceil((n+GEN-n%GEN)/GEN)};
if(typeof module!=='undefined')module.exports=api;else root.VocalSep=api;
})(this);
