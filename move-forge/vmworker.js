/* Video-Master: Lautheit ausgleichen und mastern mit ffmpeg (WebAssembly) im Hintergrund.
   Bild wird kopiert (nicht neu kodiert), nur der Ton wird bearbeitet. */
const base=new URL('./',self.location.href).href;
let core=null,KEY=null,logs=[],MS=null;
async function getBytes(url,prog){/* Skripte zuerst frisch aus dem Netz, große Dateien zuerst aus dem Offline-Speicher */
 const js=/\.js$/.test(url);let r=null;if(js){try{r=await fetch(url,{cache:'no-cache'});if(!r.ok)r=null}catch(e){r=null}}
 if(!r){try{const c=await caches.match(url);if(c)return new Uint8Array(await c.arrayBuffer())}catch(e){}}
 if(r){const b=new Uint8Array(await r.arrayBuffer());if(prog)prog(b.length,b.length);return b}
 r=await fetch(url);if(!r.ok)throw new Error('Download fehlgeschlagen ('+r.status+')');const tot=+r.headers.get('content-length')||32232419,rd=r.body.getReader(),parts=[];let got=0;
 for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);got+=value.length;if(prog)prog(got,tot)}const out=new Uint8Array(got);let o=0;for(const p of parts){out.set(p,o);o+=p.length}return out}
async function init(){const js=base+'ffmpeg/ffmpeg-core.js';
 if(KEY)importScripts(URL.createObjectURL(new Blob([await getBytes(js)],{type:'text/javascript'})),URL.createObjectURL(new Blob([await getBytes(base+'gainfix.js')],{type:'text/javascript'})));else importScripts(js,base+'gainfix.js');
 const wasmBinary=await getBytes(base+'ffmpeg/ffmpeg-core.wasm',(g,t)=>postMessage({t:'dl',got:g,tot:t}));
 core=await createFFmpegCore({wasmBinary});
 core.setLogger(m=>{if(m&&m.message!=null){const t=String(m.message);if(MS){const x=t.match(/ t: *([\d.]+).*? M: *(-?[\d.]+|-inf)/);if(x){MS.push({t:+x[1],m:x[2]==='-inf'?-Infinity:+x[2]});return}}logs.push(t);if(logs.length>4000)logs.splice(0,2000)}});
 core.setProgress(p=>{if(p&&isFinite(p.time))postMessage({t:'tick',time:p.time})})}
/* Korrekturkurve direkt auf die WAV-Datei im Speicher anwenden (stückweise, sampelgenau, ohne Steuerdatei) */
function wavInfo(FS,st,path){const hd=new Uint8Array(4096);FS.read(st,hd,0,4096,0);const dv=new DataView(hd.buffer);let p=12,ch=2,sr=48000,data=-1,len=0;
 while(p+8<=hd.length){const id=String.fromCharCode(hd[p],hd[p+1],hd[p+2],hd[p+3]),sz=dv.getUint32(p+4,true);if(id==='fmt '){ch=dv.getUint16(p+10,true);sr=dv.getUint32(p+12,true)}if(id==='data'){data=p+8;len=sz;break}p+=8+sz+(sz&1)}
 if(data<0)throw new Error('WAV ohne Daten');const total=FS.stat(path).size;if(!len||len===0xFFFFFFFF||data+len>total)len=total-data;return{ch,sr,data,frames:Math.floor(len/(2*ch))}}
/* Bänder-Pegel aus der WAV (Mono-Summe), stückweise */
function wavBands(FS,path){const st=FS.open(path,'r'),w=wavInfo(FS,st,path),bm=GainFix.bandMeter(w.sr),CH=262144,buf=new Uint8Array(CH*2*w.ch),bv=new DataView(buf.buffer),x=new Float32Array(CH);
 for(let f0=0;f0<w.frames;f0+=CH){const n=Math.min(CH,w.frames-f0);FS.read(st,buf,0,n*2*w.ch,w.data+f0*2*w.ch);for(let i=0;i<n;i++){let v=0;for(let c=0;c<w.ch;c++)v+=bv.getInt16((i*w.ch+c)*2,true);x[i]=v/(32768*w.ch)}bm.feed(x.subarray(0,n))}
 FS.close(st);return bm.done()}
function applyGain(FS,path,gf){const st=FS.open(path,'r+'),hd=new Uint8Array(4096);FS.read(st,hd,0,4096,0);const dv=new DataView(hd.buffer);
 let p=12,ch=2,sr=48000,data=-1,len=0;while(p+8<=hd.length){const id=String.fromCharCode(hd[p],hd[p+1],hd[p+2],hd[p+3]),sz=dv.getUint32(p+4,true);
  if(id==='fmt '){ch=dv.getUint16(p+10,true);sr=dv.getUint32(p+12,true)}if(id==='data'){data=p+8;len=sz;break}p+=8+sz+(sz&1)}
 if(data<0){FS.close(st);throw new Error('WAV ohne Daten')}
 const total=FS.stat(path).size;if(!len||len===0xFFFFFFFF||data+len>total)len=total-data;
 const T=gf.t.map(t=>t-(gf.shift||0)),G=gf.gain,frames=Math.floor(len/(2*ch)),CH=262144,buf=new Uint8Array(CH*2*ch),bv=new DataView(buf.buffer);let k=0;
 for(let f0=0;f0<frames;f0+=CH){const n=Math.min(CH,frames-f0),bytes=n*2*ch;FS.read(st,buf,0,bytes,data+f0*2*ch);
  for(let i=0;i<n;i++){const t=(f0+i)/sr;while(k+1<T.length&&T[k+1]<=t)k++;let db;if(t<=T[0])db=G[0];else if(k+1>=T.length)db=G[T.length-1];else{const a=(t-T[k])/(T[k+1]-T[k]);db=G[k]+(G[k+1]-G[k])*a}
   const g=Math.pow(10,db/20);for(let c=0;c<ch;c++){const o=(i*ch+c)*2;let v=bv.getInt16(o,true)*g;v=v>32767?32767:v<-32768?-32768:v;bv.setInt16(o,v|0,true)}}
  FS.write(st,buf,0,bytes,data+f0*2*ch)}
 FS.close(st)}
function run(args){logs=[];core.setTimeout(-1);core.exec(...args);const ret=core.ret;core.reset();return ret}
function loudJson(){const s=logs.join('\n'),a=s.lastIndexOf('{'),b=s.lastIndexOf('}');if(a<0||b<a)return null;try{return JSON.parse(s.slice(a,b+1))}catch(e){return null}}
self.onmessage=async e=>{const m=e.data;
 try{if(m.t!=='master')return;if(m.key)KEY=m.key;if(!core){postMessage({t:'stage',msg:'Lade Audio-Werkzeug …'});await init()}
  const FS=core.FS,name=m.file.name.replace(/[^\w.\-]/g,'_')||'in.mp4';
  try{FS.unmount('/in')}catch(_){}try{FS.mkdir('/in')}catch(_){}
  /* Video einmal komplett in den Arbeitsspeicher kopieren: Auf Android ist jeder einzelne Lesezugriff auf eine
     hochgeladene Datei sehr langsam, und ffmpeg liest Paket für Paket (bei 120-fps-Videos zehntausende Zugriffe). */
  const inp='/in/'+name;try{FS.unlink(inp)}catch(_){}
  if(m.file.size<900e6){postMessage({t:'stage',msg:'Lese Video …',pass:-1});const buf=new Uint8Array(m.file.size),rd=m.file.stream().getReader();let got=0,last=0;
   for(;;){const{done,value}=await rd.read();if(done)break;buf.set(value,got);got+=value.length;const now=Date.now();if(now-last>300){last=now;postMessage({t:'read',got,tot:m.file.size})}}
   const st=FS.open(inp,'w');FS.write(st,buf,0,got,0,true);FS.close(st)}
  else{try{FS.unmount('/in')}catch(_){}FS.mount(core.FS.filesystems.WORKERFS,{files:[new File([m.file],name)]},'/in')}
  /* Infos: Video-Codec, Dauer, Ton vorhanden? */
  run(['-hide_banner','-i',inp]);const info=logs.join('\n');
  if(!/Audio:/.test(info))throw new Error('Die Datei hat keine Tonspur');
  const hasV=/Video:/.test(info),hevc=/Video: hevc/.test(info),dm=info.match(/Duration: (\d+):(\d+):(\d+\.\d+)/),dur=dm?(+dm[1])*3600+(+dm[2])*60+(+dm[3]):0;
  postMessage({t:'info',dur,hasV});
  /* Durchgang 0: Original messen */
  const pre=[];if(m.o.rumble)pre.push('highpass=f=70');if(m.o.denoise)pre.push('afftdn=nf=-28');
  /* Ausgleichen: Kompression der kurzen Dynamik (Aus / Sanft / Stark) */
  if(m.o.level===1)pre.push('acompressor=threshold=0.125:ratio=2:attack=15:release=200:makeup=1');
  if(m.o.level===2)pre.push('acompressor=threshold=0.06:ratio=3:attack=10:release=150:makeup=1');
  const LIM='alimiter=limit=0.84:attack=5:release=50:level=disabled';
  /* Durchgang 0: Ton einmal dekodieren (als WAV im Speicher) und dabei den Verlauf analysieren */
  postMessage({t:'stage',msg:'Analysiere Lautstärkeverlauf …',pass:0});
  const sumOf=()=>{const s=logs.join('\n'),i=s.match(/Integrated loudness:\s*I:\s*(-?[\d.]+)/),p=s.match(/(?:True|Sample) peak:\s*Peak:\s*(-?[\d.]+|-inf)/);return{i:i?+i[1]:NaN,tp:p?+p[1]:NaN}};
  const wav='/a.wav';try{FS.unlink(wav)}catch(_){}
  MS=[];run(['-hide_banner','-stats_period','0.5','-i',inp,'-map','0:a:0','-af','ebur128=peak=sample','-c:a','pcm_s16le',wav]);const series=MS;MS=null;const before=sumOf();
  if(!isFinite(before.i))throw new Error('Der Ton ist zu leise oder stumm');
  /* Mikro-Pegelsprünge erkennen und Korrekturkurve anlegen */
  let gf=null,gfMean=0;
  if((m.o.gainfix||m.o.level>0)&&series.length>40){postMessage({t:'stage',msg:m.o.gainfix?'Suche Mikro-Pegelsprünge …':'Analysiere Abschnitte …',pass:0.9});const B=wavBands(FS,wav);
   if(m.o.gainfix){gf=GainFix.analyzeBands(B);const dk=GainFix.duckComp(B);gf.ducks=dk.events;if(dk.events.length)gf.gain=gf.gain.map((g,i)=>Math.min(12,g+dk.corr[i]))}
   else gf={t:B.t,ref:B.E[3].slice(),gain:new Array(B.t.length).fill(0),jumps:[],ducks:[],g:0};
   /* Breaks anheben (nur bei Ausgleichen Sanft/Stark) */
   if(m.o.level>0){const ml=GainFix.macroLevel(B,gf.gain,m.o.level===2?{keep:2,strength:.9}:{keep:4,strength:.75});gf.lift=ml.max;gf.gain=gf.gain.map((g,i)=>Math.min(18,g+ml.gain[i]))}
   if(gf.jumps.length||gf.ducks.length||gf.lift>.5){applyGain(FS,wav,gf);let e=0,e0=0;const top=Math.max(...B.E[3]);B.E[3].forEach((v,i)=>{if(v>top-30){e+=Math.pow(10,(v+gf.gain[i])/10);e0+=Math.pow(10,v/10)}});if(e0)gfMean=10*Math.log10(e/e0)}}
  if(gf){const step=Math.max(1,Math.floor(gf.t.length/600));postMessage({t:'gf',t0:gf.t.filter((_,i)=>i%step===0),ref:gf.ref.filter((_,i)=>i%step===0),gain:gf.gain.filter((_,i)=>i%step===0),jumps:gf.jumps,ducks:gf.ducks||[],lift:gf.lift||0,g:gf.g})}
  /* Durchgang 1: einmal mit geschätzter Verstärkung messen, dann nachkorrigieren */
  postMessage({t:'stage',msg:'Berechne Lautheit …',pass:1});
  let G=m.o.I-before.i-gfMean;
  for(let k=0;k<2;k++){run(['-hide_banner','-stats_period','0.5','-i',wav,'-af',[...pre,`volume=${G.toFixed(2)}dB`,LIM,'ebur128'].join(','),'-f','null','-']);const I2=sumOf().i;
   if(!isFinite(I2))break;const d=m.o.I-I2;G=Math.max(G-12,Math.min(G+6,G+d));if(Math.abs(d)<.5)break}
  /* Durchgang 2: anwenden, Bild kopieren */
  postMessage({t:'stage',msg:'Mastere den Ton …',pass:2});
  const out='/out.mp4';try{FS.unlink(out)}catch(_){}
  const args=['-hide_banner','-stats_period','0.5','-i',inp,'-i',wav,'-map','1:a:0'];if(hasV)args.push('-map','0:v:0','-c:v','copy');if(hevc)args.push('-tag:v','hvc1');
  args.push('-af',[...pre,`volume=${G.toFixed(2)}dB`,LIM,'aresample=48000','ebur128=peak=sample'].join(','),'-ar','48000','-c:a','aac','-aac_coder','fast','-b:a','192k','-movflags','+faststart','-shortest',out);
  const ret=run(args);const after=sumOf();if(ret!==0)throw new Error('Mastering fehlgeschlagen');
  const data=FS.readFile(out);try{FS.unlink(out)}catch(_){}try{FS.unlink(wav)}catch(_){}try{FS.unlink(inp)}catch(_){}try{FS.unmount('/in')}catch(_){}
    postMessage({t:'done',data,before,after,hasV},[data.buffer])}
 catch(err){postMessage({t:'err',msg:String(err&&err.message||err)})}};
