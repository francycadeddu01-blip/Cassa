// Cassa giornaliera: funziona offline e mostra i promemoria delle spese ricorrenti.
const CACHE = "cassa-v12";
const DATA = "cassa-dati"; // copia delle spese ricorrenti scritta dall'app, letta qui per le notifiche
const FILES = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== DATA).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.endsWith("/__dati.json") || url.pathname.endsWith("/__notificati.json")) return;
  if (url.origin === location.origin) {
    // Prima la rete, chiedendo sempre la versione più recente al sito; se sei offline usa la copia salvata.
    e.respondWith(
      fetch(req, { cache: "no-cache" }).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match("./index.html")))
    );
  } else if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    // Solo i caratteri di Google: copia salvata se c'è, altrimenti rete.
    // Tutto il resto (per esempio la sincronizzazione con GitHub) passa diretto, senza copie.
    e.respondWith(
      caches.match(req).then(r => r || fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
        return res;
      }))
    );
  }
});

/* ---------- promemoria ---------- */
const pad = n => String(n).padStart(2, "0");
const dstr = x => x.getFullYear() + "-" + pad(x.getMonth() + 1) + "-" + pad(x.getDate());
const today = () => dstr(new Date());
const ymOf = s => s.slice(0, 7);
const addDays = (k, n) => { const [y, m, d] = k.split("-").map(Number); return dstr(new Date(y, m - 1, d + n)); };
const dim = (y, m) => new Date(y, m, 0).getDate();
const recDue = (r, m) => { const [y, mo] = m.split("-").map(Number); return m + "-" + pad(Math.min(r.giorno | 0 || 1, dim(y, mo))); };
const eur = new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" });
const fmt = c => eur.format(c / 100);

function notices(recs, regs, td) {
  const out = [], tm = addDays(td, 1), cm = ymOf(td);
  for (const r of recs) {
    if (!r.not || r.pausa || (r.da && r.da > td)) continue;
    const amt = fmt(r.importo | 0), rg = regs[r.id] || [];
    if (r.mode === "fisso") {
      if (recDue(r, cm) === td) out.push({ k: r.id + "-" + td + "-oggi", t: "Scade oggi: " + r.nome, b: amt + " · apri Cassa per vederla" });
      else if (recDue(r, ymOf(tm)) === tm) out.push({ k: r.id + "-" + td + "-domani", t: "Domani scade: " + r.nome, b: amt });
    } else if (r.reg !== "auto") {
      const n = rg.filter(d => ymOf(d) === cm).length;
      if (n < (r.volte | 0) && !rg.includes(td)) out.push({ k: r.id + "-" + td + "-tocco", t: "Oggi hai fatto " + r.nome + "?", b: amt + " · " + n + " di " + (r.volte | 0) + " giorni. Apri Cassa e tocca Segna oggi." });
    }
  }
  return out;
}

async function check() {
  if (Notification.permission !== "granted") return;
  const c = await caches.open(DATA);
  let data = null, seen = [];
  try { data = await (await c.match("./__dati.json")).json(); } catch { return; }
  try { seen = await (await c.match("./__notificati.json")).json(); } catch {}
  const fresh = notices(data.recs || [], data.regs || {}, today()).filter(n => !seen.includes(n.k));
  for (const n of fresh) await self.registration.showNotification(n.t, { body: n.b, tag: n.k, icon: "icon-192.png", badge: "icon-192.png", data: { url: "./#oggi" } });
  if (fresh.length) await c.put("./__notificati.json", new Response(JSON.stringify(seen.concat(fresh.map(n => n.k)).slice(-300))));
}

self.addEventListener("periodicsync", e => { if (e.tag === "cassa-promemoria") e.waitUntil(check()); });

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    for (const w of list) if (w.url.startsWith(self.registration.scope) && "focus" in w) { w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
