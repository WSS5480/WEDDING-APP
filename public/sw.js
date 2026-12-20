/* Pass-through service worker. It exists only because Chrome/Edge want a service worker with a fetch handler
   before they offer "Install app" (beforeinstallprompt). It caches NOTHING and never answers a request itself:
   every request goes to the network exactly as without it, so auto-update (/api/version), pull-to-refresh and
   new deploys behave the same. Served from /sw.js with Cache-Control: no-cache (server.js). */
'use strict';
self.addEventListener('install', () => { self.skipWaiting(); });
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Clean up any caches an older version might ever have made.
    try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch (e) { /* ignore */ }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  // Not calling event.respondWith() → the browser fetches from the network as usual.
  if (event.request.method !== 'GET') return;
});
