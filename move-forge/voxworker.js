/* Worker für Stimmbearbeitung (Auto-Tune, Harmonien, Vocoder), Beat-Erkennung und Time-Stretch. */
const base=new URL('./',self.location.href).href;let ready=false;
async function src(name,key){if(!key)return base+name;let r=null;try{r=await fetch(base+name,{cache:'no-cache'});if(!r.ok)r=null}catch(e){}if(!r){try{r=await caches.match(base+name)}catch(e){}}if(!r)throw new Error(name+' nicht verfügbar');return URL.createObjectURL(new Blob([await r.text()],{type:'text/javascript'}))}
async function load(m){if(ready)return;importScripts(await src('voxfx.js',m.key),await src('beatfx.js',m.key));ready=true}
self.onmessage=async e=>{const m=e.data;try{await load(m);
 if(m.t==='beats'){const o=BeatFX.onsetEnv(m.x,m.sr),on=BeatFX.onsets(o,m.sr),tp=BeatFX.tempo(o,m.sr);postMessage({t:'done',id:m.id,onsets:on.map(p=>p.s),tempo:tp});return}
 if(m.t==='stretch'){const out=BeatFX.wsola(m.chs,m.sr,m.factor).map(a=>a.slice());postMessage({t:'done',id:m.id,chs:out},out.map(a=>a.buffer));return}
 const ch=m.o.chords||[];m.o.chordsAt=t=>{if(!ch.length)return null;return ch[Math.floor(t/m.o.barSec)%ch.length]};
 const r=VoxFX.process(m.x,m.sr,m.o);postMessage({t:'done',id:m.id,L:r.L,R:r.R,curve:r.curve},[r.L.buffer,r.R.buffer])}
 catch(err){postMessage({t:'err',id:m.id,msg:String(err&&err.message||err)})}};
