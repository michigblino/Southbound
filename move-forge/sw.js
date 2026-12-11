// Move Forge – Offline-Cache. Bei Änderungen CORE-Version erhöhen.
const CORE='move-forge-core-v12',FILES='move-forge-files';
const CORE_LIST=['./','./index.html','./app.enc','./manifest.webmanifest','./sep.js','./sepworker.js','./gainfix.js','./vmworker.js','./voxfx.js','./voxworker.js','./beatfx.js','./icons/icon-192.png','./icons/icon-512.png','./icons/apple-touch-icon.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CORE).then(c=>c.addAll(CORE_LIST)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('move-forge-core-')&&k!==CORE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;const u=new URL(e.request.url);
 const fonts=u.host.endsWith('fonts.googleapis.com')||u.host.endsWith('fonts.gstatic.com');
 if(!fonts&&(u.origin!==location.origin||!u.pathname.startsWith(new URL('./',self.registration.scope).pathname)))return;
 const p=u.pathname,fresh=!fonts&&(p.endsWith('/')||/\/(index\.html|app\.enc|sep\.js|sepworker\.js|gainfix\.js|vmworker\.js|voxfx\.js|voxworker\.js|beatfx\.js|manifest\.webmanifest)$/.test(p));
 if(fresh){e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>{if(r.ok){const c=r.clone();caches.open(CORE).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('./index.html'))));return}
 e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(r=>r||fetch(e.request).then(n=>{if(n.ok||n.type==='opaque'){const c=n.clone();caches.open(FILES).then(x=>x.put(e.request,c))}return n})))});
