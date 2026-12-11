const CACHE_NAME = "splitsync-v2.7-pool-color";
const ASSETS = ["./","./index.html","./style.css?v=2.7","./app.js?v=2.7","./manifest.json","./favicon.png","./icon-192.png","./icon-512.png"];
const assetURLs = new Set(ASSETS.map(path => new URL(path,self.registration.scope).href));
self.addEventListener("install", event => {
  event.waitUntil((async()=>{const cache=await caches.open(CACHE_NAME);await cache.addAll(ASSETS.map(path=>new Request(new URL(path,self.registration.scope),{cache:"reload"})));await self.skipWaiting();})());
});
self.addEventListener("activate", event => {
  event.waitUntil((async()=>{for(const key of await caches.keys()){if(key.startsWith("splitsync-")&&key!==CACHE_NAME)await caches.delete(key);}await self.clients.claim();})());
});
self.addEventListener("fetch", event => {
  const request=event.request;
  if(request.method!=="GET" || !request.url.startsWith(self.registration.scope))return;
  if(request.mode==="navigate"){
    event.respondWith((async()=>{try{return await fetch(request,{cache:"no-cache"});}catch(error){const cache=await caches.open(CACHE_NAME);return await cache.match(new URL("./index.html",self.registration.scope)) || Response.error();}})());return;
  }
  if(!assetURLs.has(request.url))return;
  event.respondWith((async()=>{const cache=await caches.open(CACHE_NAME);return await cache.match(request)||fetch(request);})());
});
