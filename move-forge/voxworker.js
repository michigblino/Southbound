/* Worker für die Stimmbearbeitung (Auto-Tune, Harmonien, Vocoder). */
const base=new URL('./',self.location.href).href;let ready=false;
async function load(m){if(ready)return;if(m.key){let r=null;try{r=await fetch(base+'voxfx.js',{cache:'no-cache'});if(!r.ok)r=null}catch(e){}if(!r){try{r=await caches.match(base+'voxfx.js')}catch(e){}}if(!r)throw new Error('voxfx.js nicht verfügbar');importScripts(URL.createObjectURL(new Blob([await r.text()],{type:'text/javascript'})))}else importScripts(base+'voxfx.js');ready=true}
self.onmessage=async e=>{const m=e.data;try{await load(m);const ch=m.o.chords||[];
 m.o.chordsAt=t=>{if(!ch.length)return null;const c=ch[Math.floor(t/m.o.barSec)%ch.length];return c};
 const r=VoxFX.process(m.x,m.sr,m.o);postMessage({t:'done',id:m.id,L:r.L,R:r.R,curve:r.curve},[r.L.buffer,r.R.buffer])}
 catch(err){postMessage({t:'err',id:m.id,msg:String(err&&err.message||err)})}};
