// Module service worker: app shell cache, pushes, and notification actions.
import { enqueue, flush } from './api.js';

// Stale-while-revalidate: opens instantly from cache, picks up a new deploy on the next open.
const C = 'ignition-shell';
const SHELL = ['./', 'index.html', 'app.js', 'loop.js', 'copy.js', 'schedule.js', 'api.js', 'idb.js', 'modes/standard.js',
  'manifest.webmanifest', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(C).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => {
    const net = fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(C).then(c => c.put(req, copy)); }
      return res;
    });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});

const tell = async msg => { for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage(msg); };
const LOUD = new Set(['window-open', 'ladder-1', 'ladder-2', 'ladder-3', 'reentry-offer']);

self.addEventListener('push', e => {
  const d = e.data ? e.data.json() : {};
  e.waitUntil(Promise.all([
    // one tag: a new push replaces the old one, never a stack
    self.registration.showNotification(d.title || 'Ignition', {
      tag: 'ignition', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png', data: d,
      actions: d.actions || [], requireInteraction: LOUD.has(d.kind), vibrate: [300, 100, 300],
    }),
    tell('refresh'),
  ]));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const d = e.notification.data || {};
  if (e.action === 'started' || e.action === 'yes' || e.action === 'no') {
    // answer without opening the app: never interrupt work in progress
    const ev = e.action === 'started' ? { type: 'started', at: Date.now() } : { type: 'hold', yes: e.action === 'yes' };
    e.waitUntil(enqueue(ev).then(flush).then(() => tell('refresh')));
    return;
  }
  const msg = d.kind === 'test' ? 'tested' : 'refresh';
  e.waitUntil((async () => {
    const [c] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (c) { await c.focus(); c.postMessage(msg); }
    else await self.clients.openWindow('./?m=' + msg);
  })());
});
