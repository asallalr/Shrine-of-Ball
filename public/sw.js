/* Shrine of Ball — offline service worker.
   First online visit: saves a copy of the app on the phone.
   Offline: serves the saved copy, so the app opens and works.
   Online: serves the saved copy instantly AND fetches the newest
   version in the background, so the next launch shows the latest
   publish. Only the app shell is cached — live data (/api/*, voice)
   is never cached and still needs internet. Nothing here can change
   or break the page — any error falls back to the network. */
var CACHE = 'sob-v1';
var CORE = ['/', '/index.html', '/style.css', '/app.js', '/manifest.webmanifest',
  '/assets/app-icon-192.png', '/assets/app-icon-512.png', '/assets/app-icon-180.png'];

function isShell(url) {
  var p = url.pathname;
  if (p === '/' || p === '/index.html' || p === '/style.css' || p === '/app.js' || p === '/manifest.webmanifest') return true;
  if (p === '/assets/app-icon-192.png' || p === '/assets/app-icon-512.png' || p === '/assets/app-icon-180.png') return true;
  if (p.indexOf('/assets/') === 0) return true;
  return false;
}

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var url;
  try { url = new URL(e.request.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return; /* fonts/CDN: leave to the network */
  if (!isShell(url)) return; /* live data (/api/*, /voice/*): never cache, needs internet */
  e.respondWith((async function () {
    try {
      var cached = await caches.match(e.request, { ignoreSearch: true });
      var network = fetch(e.request).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () { return cached || Promise.reject(new Error('offline and nothing cached')); });
      return cached || network;
    } catch (err) {
      return fetch(e.request);
    }
  })());
});
