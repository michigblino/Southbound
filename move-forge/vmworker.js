/* Video-Master: Lautheit ausgleichen und mastern mit ffmpeg (WebAssembly) im Hintergrund.
   Bild wird kopiert (nicht neu kodiert), nur der Ton wird bearbeitet. */
const base=new URL('./',self.location.href).href;
let core=null,KEY=null,logs=[],MS=null;
async function getBytes(url,prog){try{const r=await caches.match(url);if(r)return new Uint8Array(await r.arrayBuffer())}catch(e){}
 const r=await fetch(url);if(!r.ok)throw new Error('Download fehlgeschlagen ('+r.status+')');const tot=+r.headers.get('content-length')||32232419,rd=r.body.getReader(),parts=[];let got=0;
 for(;;){const{done,value}=await rd.read();if(done)break;parts.push(value);got+=value.length;if(prog)prog(got,tot)}const out=new Uint8Array(got);let o=0;for(const p of parts){out.set(p,o);o+=p.length}return out}
async function init(){const js=base+'ffmpeg/ffmpeg-core.js';
 if(KEY)importScripts(URL.createObjectURL(new Blob([await getBytes(js)],{type:'text/javascript'})),URL.createObjectURL(new Blob([await getBytes(base+'gainfix.js')],{type:'text/javascript'})));else importScripts(js,base+'gainfix.js');
 const wasmBinary=await getBytes(base+'ffmpeg/ffmpeg-core.wasm',(g,t)=>postMessage({t:'dl',got:g,tot:t}));
 core=await createFFmpegCore({wasmBinary});
 core.setLogger(m=>{if(m&&m.message!=null){const t=String(m.message);if(MS){const x=t.match(/ t: *([\d.]+).*? M: *(-?[\d.]+|-inf)/);if(x){MS.push({t:+x[1],m:x[2]==='-inf'?-Infinity:+x[2]});return}}logs.push(t);if(logs.length>4000)logs.splice(0,2000)}});
 core.setProgress(p=>{if(p&&isFinite(p.time))postMessage({t:'tick',time:p.time})})}
function run(args){logs=[];core.setTimeout(-1);core.exec(...args);const ret=core.ret;core.reset();return ret}
function loudJson(){const s=logs.join('\n'),a=s.lastIndexOf('{'),b=s.lastIndexOf('}');if(a<0||b<a)return null;try{return JSON.parse(s.slice(a,b+1))}catch(e){return null}}
self.onmessage=async e=>{const m=e.data;
 try{if(m.t!=='master')return;if(m.key)KEY=m.key;if(!core){postMessage({t:'stage',msg:'Lade Audio-Werkzeug …'});await init()}
  const FS=core.FS,name=m.file.name.replace(/[^\w.\-]/g,'_')||'in.mp4';
  try{FS.unmount('/in')}catch(_){}try{FS.mkdir('/in')}catch(_){}
  FS.mount(core.FS.filesystems.WORKERFS,{files:[new File([m.file],name)]},'/in');const inp='/in/'+name;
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
  MS=[];run(['-hide_banner','-nostats','-i',inp,'-map','0:a:0','-af','ebur128=peak=sample','-c:a','pcm_s16le',wav]);const series=MS;MS=null;const before=sumOf();
  if(!isFinite(before.i))throw new Error('Der Ton ist zu leise oder stumm');
  /* Mikro-Pegelsprünge erkennen und Korrekturkurve anlegen */
  let gf=null,gfMean=0;if(m.o.gainfix&&series.length>40){gf=GainFix.analyze(series);try{FS.unlink('/gf.txt')}catch(_){}FS.writeFile('/gf.txt',GainFix.cmds(gf)||'0.0 volume@gf volume 1;');pre.unshift('asendcmd=f=/gf.txt','volume@gf=volume=1:eval=frame');
   let e=0,n=0;series.forEach((x,i)=>{if(isFinite(x.m)&&x.m>before.i-20){e+=Math.pow(10,(x.m+gf.gain[i])/10);n++}});let e0=0;series.forEach(x=>{if(isFinite(x.m)&&x.m>before.i-20)e0+=Math.pow(10,x.m/10)});if(n&&e0)gfMean=10*Math.log10(e/e0)}
  if(gf){const step=Math.max(1,Math.floor(gf.t.length/600));postMessage({t:'gf',t0:gf.t.filter((_,i)=>i%step===0),ref:gf.ref.filter((_,i)=>i%step===0),gain:gf.gain.filter((_,i)=>i%step===0),jumps:gf.jumps,g:gf.g})}
  /* Durchgang 1: einmal mit geschätzter Verstärkung messen, dann nachkorrigieren */
  postMessage({t:'stage',msg:'Berechne Lautheit …',pass:1});
  let G=m.o.I-before.i-gfMean;
  for(let k=0;k<2;k++){run(['-hide_banner','-nostats','-i',wav,'-af',[...pre,`volume=${G.toFixed(2)}dB`,LIM,'ebur128'].join(','),'-f','null','-']);const I2=sumOf().i;
   if(!isFinite(I2))break;const d=m.o.I-I2;G=Math.max(G-12,Math.min(G+6,G+d));if(Math.abs(d)<.5)break}
  /* Durchgang 2: anwenden, Bild kopieren */
  postMessage({t:'stage',msg:'Mastere den Ton …',pass:2});
  const out='/out.mp4';try{FS.unlink(out)}catch(_){}
  const args=['-hide_banner','-nostats','-i',inp,'-i',wav,'-map','1:a:0'];if(hasV)args.push('-map','0:v:0','-c:v','copy');if(hevc)args.push('-tag:v','hvc1');
  args.push('-af',[...pre,`volume=${G.toFixed(2)}dB`,LIM,'aresample=48000','ebur128=peak=sample'].join(','),'-ar','48000','-c:a','aac','-b:a','192k','-movflags','+faststart','-shortest',out);
  const ret=run(args);const after=sumOf();if(ret!==0)throw new Error('Mastering fehlgeschlagen');
  const data=FS.readFile(out);try{FS.unlink(out)}catch(_){}try{FS.unlink(wav)}catch(_){}try{FS.unmount('/in')}catch(_){}
    postMessage({t:'done',data,before,after,hasV},[data.buffer])}
 catch(err){postMessage({t:'err',msg:String(err&&err.message||err)})}};
