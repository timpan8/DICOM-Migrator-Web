'use strict';
// Keeps the page on this computer, so it works without a network. It only ever asks for the files in this list.
// A new version is used at once, not first when every tab is closed. A page that is already open has read all its files.
// VERSION follows the content of the files. tests/run.mjs says when it has to be changed.
const VERSION = 'ed392bc82823';
const FILES = ['./', 'app.js', 'catalog.js', 'engine.js', 'film.js', 'arrow-dark.svg', 'arrow.svg', 'icon.svg', 'manifest.webmanifest', 'memory.js', 'pixels.js', 'repair.js', 'style.css', 'ui.js', 'wash.js', 'worker.js'];
const NAME = 'dicom-migrator-' + VERSION, urls = FILES.map(f => new URL(f, self.registration.scope).href);
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(urls.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('dicom-migrator-') && n !== NAME).map(n => caches.delete(n))))));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); u.search = ''; u.hash = ''; if (u.pathname.endsWith('/index.html')) u.pathname = u.pathname.slice(0, -10); if (e.request.method !== 'GET' || !urls.includes(u.href)) return;
  e.respondWith(caches.open(NAME).then(c => c.match(u.href)).then(r => r || fetch(u.href)));
});
