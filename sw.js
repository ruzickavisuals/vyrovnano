// Rychlý start i offline: soubory aplikace se berou rovnou z paměti zařízení a na pozadí se
// při každém otevření stáhne čerstvá verze. Vymění se celá najednou (nikdy napůl) a aplikace se na ni sama přepne.
// Ukládají se jen soubory aplikace – nikdy data účtu ani skupin ze serveru.
// Každá verze má vlastní, úplnou sadu souborů. Nová sada se nejdřív celá stáhne stranou a teprve pak se na ni
// přepne ukazatel; otevřená aplikace dál dostává soubory ze sady, se kterou začala. Staré a nové soubory se tak
// nikdy nesmíchají (smíchání znamenalo aplikaci, která po aktualizaci nenaběhla a zůstala prázdná obrazovka).
const VERSION = 'vyrovnano-v49'; // jen značka nasazení; sady souborů mají vlastní jména níže
const PREFIX = 'vyrovnano-sada-';
const META = 'vyrovnano-meta';
const ASSETS = [
  './', 'index.html', 'styles.css', 'boot.js', 'app.js', 'logic.js', 'sync.js', 'auth.js', 'push.js', 'import.js', 'emoji.js', 'config.js',
  'ui/base.js', 'ui/invite.js', 'ui/qr.js', 'ui/home.js', 'ui/group.js', 'ui/entry-form.js', 'ui/group-form.js', 'ui/pay.js', 'ui/share.js', 'ui/account.js',
  'vendor/preact-htm.js', 'vendor/qrcode.js', 'manifest.webmanifest', 'privacy.html',
  'brand/logo-dark.svg', 'brand/logo-light.svg', 'brand/icon-32.png', 'brand/icon-180.png', 'brand/icon-192.png', 'brand/icon-512.png',
];
const byClient = new Map(); // okno aplikace -> sada, se kterou se načetlo

async function current() {
  try {
    const r = await (await caches.open(META)).match('current');
    const name = r ? await r.text() : '';
    return name && (await caches.has(name)) ? name : '';
  } catch { return ''; }
}

let refreshing = null;
function refreshAll() {
  refreshing = refreshing || (async () => {
    const fresh = await Promise.all(ASSETS.map((u) => fetch(u, { cache: 'no-cache' })));
    if (!fresh.every((r) => r.ok)) return;
    const bodies = await Promise.all(fresh.map((r) => r.clone().arrayBuffer()));
    const old = await current();
    // Změnu poznáme porovnáním obsahu všech souborů se sadou, která právě platí.
    if (old) {
      const oc = await caches.open(old);
      const same = (await Promise.all(ASSETS.map(async (u, i) => {
        const r = await oc.match(u);
        if (!r) return false;
        const a = new Uint8Array(await r.arrayBuffer()), b = new Uint8Array(bodies[i]);
        if (a.length !== b.length) return false;
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
        return true;
      }))).every(Boolean);
      if (same) return;
    }
    const name = PREFIX + Date.now();
    const cache = await caches.open(name);
    try {
      await Promise.all(fresh.map((r, i) => cache.put(ASSETS[i], r)));
      // Kontrola, že je sada opravdu úplná, než na ni přepneme.
      if ((await cache.keys()).length < ASSETS.length) throw new Error('neúplná sada');
    } catch (err) { await caches.delete(name); throw err; }
    await (await caches.open(META)).put('current', new Response(name));
    // Úklid: zůstává nová sada, ta předchozí (může ji ještě používat otevřené okno) a nic dalšího.
    const keep = new Set([META, name, old, ...byClient.values()]);
    for (const k of await caches.keys()) if (!keep.has(k)) await caches.delete(k);
    // Otevřené aplikaci dáme vědět, že je připravená novější verze (jen když už nějakou měla).
    if (old) (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach((c) => c.postMessage({ type: 'updated' }));
  })().catch(() => {}).finally(() => { refreshing = null; });
  return refreshing;
}

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(refreshAll()); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// Když paměť zařízení neodpoví do tří vteřin (na iPhonu se to po dlouhém uspání stává), jde se rovnou na síť.
const soon = (p, ms) => Promise.race([p, new Promise((res) => setTimeout(() => res(undefined), ms))]);

async function answer(e) {
  const { request } = e;
  const nav = request.mode === 'navigate';
  try {
    const name = (!nav && byClient.get(e.clientId)) || await soon(current(), 3000);
    if (nav && name && e.resultingClientId) byClient.set(e.resultingClientId, name);
    if (name) {
      const hit = await soon(caches.open(name).then((c) => c.match(request, { ignoreSearch: nav })), 3000);
      if (hit) return hit;
    }
  } catch {}
  return fetch(request);
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  const own = request.url.startsWith(self.location.origin + '/');
  if (request.method !== 'GET' || !own) return;
  e.respondWith(answer(e));
  if (request.mode === 'navigate') e.waitUntil(refreshAll());
});

// Aplikace se po návratu z pozadí ptá, jestli není novější verze.
self.addEventListener('message', (e) => { if (e.data?.type === 'check') e.waitUntil(refreshAll()); });

// Notifikace: zobrazení zprávy ze serveru a otevření aplikace po klepnutí.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Vyrovnáno', {
    body: d.body || '', icon: 'brand/icon-192.png', badge: 'brand/icon-192.png', tag: d.tag || undefined,
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
