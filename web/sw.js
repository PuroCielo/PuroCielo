const V = 'puro-__VERSION__', FILES = ['./', 'index.html', 'css/styles.css', 'dist/app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil((async () => {
    const cache = await caches.open(V);
    await cache.addAll(FILES.map(path => new Request(new URL(path,self.registration.scope),{cache:'reload'})));
    await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
    for(const key of await caches.keys()){
        if(key!==V && /^puro-(?:web-)?\d+\.\d+\.\d+(?:-[a-f0-9]+)?$/.test(key))await caches.delete(key);
    }
    await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
    const req=e.request;
    if(req.method!=='GET'||!req.url.startsWith(self.registration.scope))return;
    const url=new URL(req.url);
    const path=FILES.find(f=>new URL(f,self.registration.scope).pathname===url.pathname);
    if(!path)return;
    const html=path==='./'||path==='index.html';
    const key=new URL(html?'index.html':path,self.registration.scope).href;
    e.respondWith((async()=>{
        const cache=await caches.open(V);
        try{
            const res=await fetch(req,html?{cache:'no-cache'}:{});
            if(res.ok && res.status===200)await cache.put(key,res.clone()).catch(()=>{});
            return res;
        }catch(error){
            const saved=await cache.match(key);
            if(saved)return saved;
            throw error;
        }
    })());
});
