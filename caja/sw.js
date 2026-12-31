// Caja Pa'l Antojo: funciona sin internet y recibe lo que se comparte desde WhatsApp (Android)
const CACHE = "caja-v191";
const ARCHIVOS = [
  "./", "./index.html", "./acceso.js", "./personal.js", "./gastos.js", "./deudas.js", "./facturar.js", "./facturar.css", "./pantallas.js", "./recibir.js", "./whatsapp.js", "../menu.js",
  "./manifest.webmanifest", "./icono-192.png", "./icono-512.png", "./inicio-caja-192.png", "./inicio-caja-512.png", "./inicio-caja-maskable.png",
  "./qrs/qr-venezuela.jpg", "./qrs/qr-bancamiga.jpg", "./qrs/qr-binance-usdt.jpg",
  "../fotos/empanada-real.jpg", "../fotos/pastelitos.jpg", "../fotos/tequenos.jpg", "../fotos/jugos-domo.jpg", "../fotos/frapes-domo.jpg",
  "../fotos/bebidas.jpg", "../fotos/cafe.jpg", "../fotos/cafe-frio-domo.jpg", "../fotos/postres.jpg", "../fotos/torta-tres-leches.jpg",
];

self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ARCHIVOS.map(u => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener("message", e => {
  if (e.data && e.data.tipo === "SALTAR_ESPERA") self.skipWaiting();
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("caja-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

function abrirDB() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open("pa-compartidos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: "t" });
    r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error);
  });
}
async function guardarCompartido(item) {
  const db = await abrirDB();
  await new Promise(ok => { const tx = db.transaction("items", "readwrite"); tx.objectStore("items").put(item); tx.oncomplete = ok; tx.onerror = ok; });
}

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method === "POST" && url.pathname.endsWith("/compartir")) {
    e.respondWith((async () => {
      try {
        const f = await e.request.formData();
        const text = ["title", "text", "url"].map(k => f.get(k)).filter(Boolean).join("\n");
        const files = f.getAll("captures").filter(x => x && x.size);
        await guardarCompartido({ t: Date.now(), text, files });
      } catch (_) { }
      return Response.redirect(new URL("./?compartido=1", self.registration.scope).href, 303);
    })());
    return;
  }
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (/^\/(api|auth|rest|storage)\//.test(url.pathname) || url.pathname === "/health" || url.pathname.endsWith(".mobileconfig")) return;
  if (url.pathname.endsWith("/sw.js")) { e.respondWith(fetch(e.request, { cache: "no-store" })); return; }
  if (url.pathname.startsWith("/fotos/")) {
    e.respondWith(
      caches.open(CACHE).then(cache => cache.match(e.request).then(cached => {
        const net = fetch(e.request, { cache: "no-cache" }).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => cached || Response.error());
        return cached || net;
      }))
    );
    return;
  }
  // Primero internet; si no hay, lo guardado
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(r => {
    if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (e.request.mode === "navigate" ? caches.match("./") : Response.error()))));
});
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { cuerpo: e.data ? e.data.text() : "" }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.titulo || "Pa'l Antojo · Mensaje", {
      body: d.cuerpo || "Llegó un mensaje nuevo.",
      tag: d.tag || "pa-wa",
      renotify: true,
      vibrate: [220, 100, 220],
      icon: "./inicio-caja-192.png",
      badge: "./icono-192.png",
      data: { url: d.url || "./?modulo=nuevo", jid: d.jid || "" },
    });
    const ws = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    ws.forEach(c => c.postMessage({ tipo: "wa-push", jid: d.jid || "", titulo: d.titulo || "", cuerpo: d.cuerpo || "" }));
  })());
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const data = e.notification.data || {};
  const dest = data.url || "./?modulo=nuevo";
  const jid = data.jid || "";
  e.waitUntil((async () => {
    const ws = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const w = ws.find(c => new URL(c.url).pathname.startsWith(new URL("./", self.registration.scope).pathname));
    if (w) {
      await w.focus();
      if (jid || dest.includes("modulo=nuevo")) w.postMessage({ tipo: "abrir-wa", jid });
      else if (dest.includes("modulo=vender")) w.postMessage({ tipo: "abrir-modulo", modulo: "vender" });
      else if (dest.includes("modulo=")) w.navigate(dest).catch(() => {});
    } else {
      await self.clients.openWindow(dest);
    }
  })());
});
