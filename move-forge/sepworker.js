/* Hintergrund-Worker für die Vocal-Trennung: lädt Modell + ONNX Runtime, trennt Audio in Abschnitten.
   Ohne Schlüssel (claude.ai): Modellteile *.wasm, Cache API.
   Mit Schlüssel (eigenständige Version): verschlüsselte Teile *.enc, alles zuerst aus dem Offline-Cache. */
const TOTAL=66759214,CACHE='mf-model-v2',base=new URL('./',self.location.href).href;
let sess=null,ep='',KEY=null;
async function getRes(url){if(/\.js$/.test(url)){try{const r=await fetch(url,{cache:'no-cache'});if(r.ok)return r}catch(e){}}try{const r=await caches.match(url);if(r)return r}catch(e){}const r=await fetch(url);if(!r.ok)throw new Error('Download fehlgeschlagen ('+r.status+'): '+url.split('/').pop());return r}
async function getBytes(url){return new Uint8Array(await (await getRes(url)).arrayBuffer())}
async function blobUrl(url,type){return URL.createObjectURL(new Blob([await getBytes(url)],{type}))}
async function decrypt(u8){const k=await crypto.subtle.importKey('raw',KEY,'AES-GCM',false,['decrypt']);return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:u8.subarray(0,12)},k,u8.subarray(12)))}
async function fetchModel(){const out=new Uint8Array(TOTAL);let got=0;
 if(KEY){for(let i=0;i<3;i++){const p=await decrypt(await getBytes(base+'model/kim'+i+'.enc'));out.set(p,got);got+=p.length;postMessage({t:'dl',got,tot:TOTAL})}}
 else{let c=null;try{c=await caches.open(CACHE)}catch(e){}
  for(let i=0;i<3;i++){const url=base+'model/kim'+i+'.wasm';let r=null;if(c){try{r=await c.match(url)}catch(e){}}
   if(!r){r=await fetch(url);if(!r.ok)throw new Error('Modell-Download fehlgeschlagen ('+r.status+')');if(c){try{await c.put(url,r.clone())}catch(e){}}}
   const rd=r.body.getReader();for(;;){const{done,value}=await rd.read();if(done)break;out.set(value,got);got+=value.length;postMessage({t:'dl',got,tot:TOTAL})}}}
 if(got!==TOTAL)throw new Error('Modell unvollständig geladen');return out}
async function init(){let gpu=false;try{gpu=!!(self.navigator&&navigator.gpu&&await navigator.gpu.requestAdapter())}catch(e){}
 const lib=gpu?'ort/ort.webgpu.min.js':'ort/ort.wasm.min.js',stem=gpu?'ort/ort-wasm-simd-threaded.asyncify':'ort/ort-wasm-simd-threaded';
 if(KEY){importScripts(await blobUrl(base+'sep.js','text/javascript'),await blobUrl(base+lib,'text/javascript'));
  ort.env.wasm.wasmPaths={mjs:await blobUrl(base+stem+'.mjs','text/javascript'),wasm:await blobUrl(base+stem+'.wasm','application/wasm')}}
 else{importScripts(base+'sep.js',base+lib);ort.env.wasm.wasmPaths=base+'ort/'}
 ort.env.wasm.numThreads=self.crossOriginIsolated?Math.min(4,navigator.hardwareConcurrency||1):1;
 const buf=await fetchModel();postMessage({t:'stage',msg:'Starte Modell …'});
 if(gpu){try{sess=await ort.InferenceSession.create(buf,{executionProviders:['webgpu']});ep='webgpu';return}catch(e){sess=null}}
 sess=await ort.InferenceSession.create(buf,{executionProviders:['wasm']});ep='wasm'}
self.onmessage=async e=>{const m=e.data;
 try{if(m.t!=='sep')return;if(m.key)KEY=m.key;if(!sess)await init();
  let fallback=false;
  const run=async x=>{try{const o=await sess.run({input:new ort.Tensor('float32',x,[1,4,3072,256])});return o.output.data}
   catch(err){if(ep==='webgpu'&&!fallback){fallback=true;sess=null;const buf=await fetchModel();sess=await ort.InferenceSession.create(buf,{executionProviders:['wasm']});ep='wasm';
     const o=await sess.run({input:new ort.Tensor('float32',x,[1,4,3072,256])});return o.output.data}throw err}};
  const[vl,vr]=await VocalSep.separate(m.L,m.R,run,async(i,n)=>{postMessage({t:'prog',i,n,ep})});
  const L=vl.slice(),R=vr.slice();postMessage({t:'done',L,R,ep},[L.buffer,R.buffer])}
 catch(err){postMessage({t:'err',msg:String(err&&err.message||err)})}};
