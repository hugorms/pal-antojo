// Módulo WhatsApp Web integrado en Caja › Recibir (solo activo en servidor propio / Dokploy)
"use strict";

(function () {
  const WA_LOCAL = { lat: 10.0148284, lng: -68.1568891 };
  const WA_DELIV = { base: 1, kmBase: 3, porKm: 0.25, calles: 1.3 };

  let waCfg = { estado: "close", numero: "", avisos_auto: false, instancia: "palantojo", habilitado: false };
  let waChats = [];
  let waMsgs = new Map();
  let waActivoJid = sessionStorage.getItem("pa.wa.jid") || "";
  let waFiltro = "todos";
  let waBuscar = "";
  let waModoManual = false;
  let waCargado = false;
  let waCargando = false;
  let waEnviando = false;
  let waQrUrl = "";
  let waQrCargando = false;
  let waStreamAbort = null;
  let waStreamTimer = 0;
  let waMediaCache = new Map();

  const waActivo = () => typeof ES_LOCAL !== "undefined" && !!ES_LOCAL;
  const waNoLeidos = () => waChats.reduce((a, c) => a + (+c.no_leidos || 0), 0);

  function waKmLocal(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const R = 6371, r = d => d * Math.PI / 180;
    const dLat = r(lat - WA_LOCAL.lat), dLng = r(lng - WA_LOCAL.lng);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(r(WA_LOCAL.lat)) * Math.cos(r(lat)) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.asin(Math.sqrt(Math.min(1, a))) * WA_DELIV.calles;
  }

  function waDeliveryDeKm(km) {
    if (km == null) return 0;
    const extra = Math.max(0, km - WA_DELIV.kmBase) * WA_DELIV.porKm;
    return Math.round((WA_DELIV.base + extra) * 4) / 4;
  }

  function waTelCorto(tel) {
    const d = String(tel || "").replace(/\D/g, "");
    if (d.startsWith("58") && d.length === 12) return "0" + d.slice(2);
    return d || String(tel || "");
  }

  function waHora(iso) {
    if (!iso) return "";
    const f = new Date(iso);
    if (isNaN(f)) return "";
    const hoy = ahoraCaracas().fecha;
    const fecha = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(f);
    if (fecha === hoy) return f.toLocaleTimeString("es-VE", { timeZone: "America/Caracas", hour: "numeric", minute: "2-digit" }).toLowerCase();
    return f.toLocaleDateString("es-VE", { timeZone: "America/Caracas", day: "numeric", month: "short" });
  }

  async function waFetch(ruta, opts = {}) {
    const s = typeof sesionViva === "function" ? await sesionViva().catch(() => null) : null;
    if (!s || !s.access_token) throw new Error("Vuelve a entrar para conectar WhatsApp.");
    const r = await fetch(`${SB_URL}${ruta}`, {
      ...opts,
      headers: {
        authorization: "Bearer " + s.access_token,
        ...(opts.body && !(opts.body instanceof FormData) ? { "content-type": "application/json" } : {}),
        ...(opts.headers || {}),
      },
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error((d && d.message) || `Error WhatsApp (${r.status})`);
    return d;
  }

  async function waCargarMedia(nombre, forzar) {
    if (!nombre) return null;
    const cur = waMediaCache.get(nombre);
    if (cur && cur !== "loading" && cur !== "err") return cur;
    if (cur === "loading" && !forzar) return null;
    if (cur === "err" && !forzar) return null;
    waMediaCache.set(nombre, "loading");
    try {
      const s = typeof sesionViva === "function" ? await sesionViva().catch(() => null) : null;
      if (!s || !s.access_token) { waMediaCache.delete(nombre); return null; }
      const r = await fetch(`${SB_URL}/api/wa/media/${encodeURIComponent(nombre)}`, {
        headers: { authorization: "Bearer " + s.access_token },
      });
      if (!r.ok) throw new Error("http " + r.status);
      const url = URL.createObjectURL(await r.blob());
      waMediaCache.set(nombre, url);
      document.querySelectorAll(`img[data-wa-img="${CSS.escape(nombre)}"]`).forEach(el => { el.src = url; el.hidden = false; });
      document.querySelectorAll(`audio[data-wa-aud="${CSS.escape(nombre)}"]`).forEach(el => { el.src = url; el.hidden = false; });
      document.querySelectorAll(`[data-wa-wait="${CSS.escape(nombre)}"]`).forEach(el => { el.hidden = true; });
      return url;
    } catch (_) {
      waMediaCache.set(nombre, "err");
      setTimeout(() => { if (waMediaCache.get(nombre) === "err") waMediaCache.delete(nombre); }, 4000);
      if (tab === "nuevo" && !borrador && !waEscribiendo()) pintar();
      return null;
    }
  }

  async function waCargarChats(silencioso) {
    if (!waActivo() || waCargando) return;
    waCargando = true;
    try {
      const d = await waFetch("/api/wa/chats");
      if (d?.config) waCfg = d.config;
      if (Array.isArray(d?.chats)) {
        waChats = d.chats;
        waChats.forEach(c => { if (c.foto_path) waCargarMedia(c.foto_path); });
      }
      waCargado = true;
      if (!waActivoJid && waChats.length && matchMedia("(min-width: 900px)").matches) {
        waSeleccionarChat(waChats[0].jid, true);
      }
      pintarTabs();
      if (tab === "nuevo" && !borrador && !waModoManual && !waEscribiendo()) pintar();
    } catch (e) {
      if (!silencioso) toast(e.message);
    } finally {
      waCargando = false;
    }
  }

  async function waSeleccionarChat(jid, sinPintar) {
    waActivoJid = jid || "";
    try { sessionStorage.setItem("pa.wa.jid", waActivoJid); } catch (_) {}
    if (!jid) { if (!sinPintar) pintar(); return; }
    const ch = waChats.find(x => x.jid === jid);
    if (ch) ch.no_leidos = 0;
    if (!sinPintar) pintar();
    try {
      const d = await waFetch(`/api/wa/mensajes?jid=${encodeURIComponent(jid)}&leer=1`);
      if (Array.isArray(d?.mensajes)) {
        waMsgs.set(jid, d.mensajes);
        d.mensajes.forEach(m => { if (m.media_path) waCargarMedia(m.media_path); });
      }
      pintarTabs();
      if (tab === "nuevo" && !borrador && !waModoManual) {
        pintar();
        waBajarScroll();
      }
    } catch (e) {
      toast(e.message);
    }
  }

  function waBajarScroll() {
    requestAnimationFrame(() => {
      const el = $("#waMsgsScroll");
      if (el) el.scrollTop = el.scrollHeight;
    });
  }

  const waEscribiendo = () => {
    const a = document.activeElement;
    return !!(a && (a.id === "waTxt" || a.id === "waBuscar"));
  };

  function waConectarStream() {
    if (!waActivo() || waStreamAbort) return;
    clearTimeout(waStreamTimer);
    (async () => {
      const s = typeof sesionViva === "function" ? await sesionViva().catch(() => null) : null;
      if (!s || !s.access_token) { waStreamTimer = setTimeout(waConectarStream, 8000); return; }
      waStreamAbort = new AbortController();
      try {
        const r = await fetch(`${SB_URL}/api/wa/stream`, {
          headers: { authorization: "Bearer " + s.access_token },
          signal: waStreamAbort.signal,
        });
        if (!r.ok || !r.body) throw new Error("stream");
        const reader = r.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const partes = buf.split("\n\n");
          buf = partes.pop() || "";
          for (const p of partes) {
            const linea = p.split("\n").find(l => l.startsWith("data: "));
            if (!linea) continue;
            try { waProcesarEvento(JSON.parse(linea.slice(6))); } catch (_) {}
          }
        }
      } catch (_) {}
      waStreamAbort = null;
      waStreamTimer = setTimeout(waConectarStream, 4000);
    })();
  }

  function waProcesarEvento(ev) {
    if (!ev || !ev.tipo) return;
    if (ev.tipo === "hola") {
      waCargarChats(true);
      if (waActivoJid) waSeleccionarChat(waActivoJid, true);
      return;
    }
    if (ev.tipo === "estado") {
      if (ev.estado) waCfg.estado = ev.estado;
      if (ev.qr_base64 !== undefined) waQrUrl = ev.qr_base64 || "";
      if (ev.numero) waCfg.numero = ev.numero;
      if (ev.estado === "open") waCargarChats(true);
      if ((tab === "nuevo" && !borrador && !waModoManual) || tab === "ajustes") pintar();
      return;
    }
    if (ev.tipo === "ack" && ev.jid && waMsgs.has(ev.jid)) {
      const lista = waMsgs.get(ev.jid);
      const m = lista.find(x => x.wa_msg_id === ev.wa_msg_id);
      if (m) { m.estado = ev.estado; if (tab === "nuevo" && waActivoJid === ev.jid && !borrador && !waEscribiendo()) pintar(); }
      return;
    }
    if (ev.tipo === "avatar" && ev.jid) {
      const ch = waChats.find(x => x.jid === ev.jid);
      if (ch) {
        ch.foto_path = ev.foto_path || null;
        if (ch.foto_path) waCargarMedia(ch.foto_path);
        if (tab === "nuevo" && !borrador && !waModoManual && !waEscribiendo()) pintar();
      }
      return;
    }
    if (ev.tipo === "vinculado" && ev.jid) {
      const ch = waChats.find(x => x.jid === ev.jid);
      if (ch) ch.ultimo_pedido_id = ev.pedidoId;
      if (tab === "nuevo" && !borrador && !waModoManual && !waEscribiendo()) pintar();
      return;
    }
    if (ev.tipo === "mensaje" && ev.mensaje) {
      const m = ev.mensaje, jid = ev.jid;
      let ch = waChats.find(x => x.jid === jid);
      if (!ch) {
        ch = { jid, telefono: jid.split("@")[0], nombre: ev.nombre || "", ultimo_mensaje: m.texto, ultimo_at: m.creado, no_leidos: 0 };
        waChats.unshift(ch);
      } else {
        if (ev.nombre) ch.nombre = ev.nombre;
        ch.ultimo_mensaje = m.texto;
        ch.ultimo_at = m.creado;
        waChats = [ch, ...waChats.filter(x => x.jid !== jid)];
      }
      if (!ev.fromMe && (tab !== "nuevo" || waActivoJid !== jid || borrador)) {
        ch.no_leidos = (+ch.no_leidos || 0) + 1;
        if (typeof avisar === "function") avisar();
      } else if (tab === "nuevo" && waActivoJid === jid && !borrador && !ev.fromMe) {
        waFetch("/api/wa/leer", { method: "POST", body: JSON.stringify({ jid }) }).catch(() => {});
      }
      if (waMsgs.has(jid)) {
        const lista = waMsgs.get(jid);
        if (!lista.some(x => (m.wa_msg_id && x.wa_msg_id === m.wa_msg_id) || x.id === m.id)) {
          lista.push(m);
          if (m.media_path) waCargarMedia(m.media_path);
        }
      }
      pintarTabs();
      if (tab === "nuevo" && !borrador && !waModoManual) {
        if (!waEscribiendo()) {
          pintar();
          if (waActivoJid === jid) waBajarScroll();
        } else {
          // Si está escribiendo, solo refrescar lista lateral + burbujas sin tocar el textarea
          waCargarChats(true);
        }
      }
    }
  }

  async function waEnviar(texto) {
    const jid = waActivoJid;
    if (!jid || waEnviando) return;
    const msg = String(texto ?? ($("#waTxt")?.value || "")).trim();
    if (!msg) return;
    waEnviando = true;
    const ch = waChats.find(x => x.jid === jid);
    const prev = $("#waTxt")?.value || "";
    if ($("#waTxt")) $("#waTxt").value = "";
    try {
      const res = await waFetch("/api/wa/enviar", {
        method: "POST",
        body: JSON.stringify({ jid, nombre: ch?.nombre || "", texto: msg }),
      });
      if (res?.mensaje) waProcesarEvento({ tipo: "mensaje", jid, mensaje: res.mensaje, fromMe: true });
      waBajarScroll();
    } catch (e) {
      if ($("#waTxt")) $("#waTxt").value = prev;
      toast(e.message);
    } finally {
      waEnviando = false;
    }
  }

  async function waCargarPedidoDeChat(textoPedido, jid, mediaExtra) {
    const ch = waChats.find(x => x.jid === jid);
    const msgs = waMsgs.get(jid) || [];
    capturas.forEach(u => u.startsWith("blob:") && URL.revokeObjectURL(u));
    capturas = [];

    // Busca imágenes recientes del cliente en este chat (o la imagen específica tocada) para adjuntar como capture
    const imgs = mediaExtra ? [mediaExtra] : msgs.filter(m => m.direccion === "in" && m.tipo === "image" && m.media_path).slice(-2).map(m => m.media_path);
    for (const img of imgs) {
      let cached = waMediaCache.get(img);
      if (!cached || cached === "loading" || cached === "err") cached = await waCargarMedia(img, true);
      if (cached && cached !== "loading" && cached !== "err") {
        try {
          const blob = await (await fetch(cached)).blob();
          capturas.push(URL.createObjectURL(blob));
        } catch (_) {}
      }
    }

    // Busca última ubicación GPS enviada en el chat
    const locMsg = [...msgs].reverse().find(m => m.ubicacion && Number.isFinite(+m.ubicacion.lat));

    if (textoPedido && /ID de venta/i.test(textoPedido)) {
      leerTexto(textoPedido);
      if (borrador && borrador.pedido) {
        if (!borrador.pedido.telefono && ch) borrador.pedido.telefono = waTelCorto(ch.telefono);
        if (!borrador.pedido.cliente && ch?.nombre) borrador.pedido.cliente = ch.nombre;
        if (locMsg && !borrador.pedido.ubicacion) {
          const { lat, lng } = locMsg.ubicacion;
          borrador.pedido.ubicacion = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
          if (!borrador.pedido.delivery) borrador.pedido.delivery = waDeliveryDeKm(waKmLocal(lat, lng));
        }
        borrador.waJid = jid;
        guardarBorrador();
        pintar();
      }
      return;
    }

    // Pedido armado a mano desde el chat del cliente
    const p = pedidoVacio("enlace");
    p.cliente = ch?.nombre || "";
    p.telefono = ch ? waTelCorto(ch.telefono) : "";
    p.entrega = locMsg ? "Delivery" : "Delivery";
    if (locMsg) {
      const { lat, lng } = locMsg.ubicacion;
      p.ubicacion = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
      p.delivery = waDeliveryDeKm(waKmLocal(lat, lng));
      if (locMsg.ubicacion.address) p.direccion = locMsg.ubicacion.address;
    }
    abrirBorrador(p, "nuevo");
    if (borrador) {
      borrador.waJid = jid;
      guardarBorrador();
      pintar();
    }
  }

  function waChipsRapidos() {
    const t = tasaHoy();
    const msgPago = t
      ? `Nuestros datos de Pago Móvil (tasa ${String(t.toFixed(2)).replace(".", ",")} Bs/$): envíanos el capture apenas realices el pago para confirmar tu pedido.`
      : `Envíanos por favor el capture de tu Pago Móvil y los últimos 6 dígitos de la referencia.`;
    return [
      ["Datos Pago Móvil", msgPago],
      ["Pago verificado ✓", "¡Recibido! Ya verificamos tu pago y tu pedido pasó a preparación. 🥟"],
      ["Va en camino 🛵", "¡Tu pedido ya salió del local con el repartidor! En minutos llega. 🛵"],
      ["Pedir ubicación 📍", "¿Nos compartes tu ubicación actual de WhatsApp o punto de referencia para el delivery?"],
    ];
  }

  function waEstadoChip() {
    if (!waCfg.habilitado) return `<span class="pill">Sin API Evolution</span>`;
    if (waCfg.estado === "open") return `<span class="pill g">WhatsApp conectado</span>`;
    if (waCfg.estado === "connecting") return `<span class="pill w">Esperando QR</span>`;
    return `<span class="pill r">Desconectado</span>`;
  }

  function waAvatarHTML(c) {
    const ini = c?.nombre ? (c.nombre.trim().charAt(0).toUpperCase() || "👤") : "👤";
    const fp = c?.foto_path || "";
    const url = fp ? waMediaCache.get(fp) : "";
    if (fp && !url) setTimeout(() => waCargarMedia(fp), 0);
    const src = url && url !== "loading" && url !== "err" ? url : "";
    return `<span class="waAv">${esc(ini)}${fp ? `<img data-wa-img="${esc(fp)}" src="${esc(src)}"${src ? "" : " hidden"} alt="" onerror="this.hidden=true">` : ""}</span>`;
  }

  function waRenderRecibir() {
    if (!waCargado && !waCargando) setTimeout(() => { waCargarChats(true); waConectarStream(); }, 0);
    if (waModoManual) {
      return `
        <div class="acts" style="margin-bottom:10px">
          <button class="btn brand" data-wa="modo" data-k="chats">← Volver a WhatsApp Web</button>
          <button class="btn ghost" data-a="mostrador">+ Venta de mostrador</button>
        </div>
        <section class="drop" id="drop">
          <h2>Pegar pedido manual</h2>
          <p class="hint">Respaldo por si copias un mensaje de WhatsApp afuera o te comparten una captura.</p>
          <label for="pegar">Mensaje del pedido</label>
          <textarea id="pegar" rows="5" placeholder="Pega aquí el mensaje que llegó por WhatsApp (empieza con 'ID de venta')"></textarea>
          <div class="acts"><button class="btn brand big" data-a="leer">Leer pedido</button></div>
        </section>`;
    }

    const q = norm(waBuscar);
    const lista = waChats.filter(c => {
      if (waFiltro === "noleidos" && !(+c.no_leidos > 0)) return false;
      if (waFiltro === "pedidos" && !c.ultimo_pedido_id && !/ID de venta/i.test(c.ultimo_mensaje || "")) return false;
      if (!q) return true;
      return norm(`${c.nombre} ${c.telefono} ${waTelCorto(c.telefono)} ${c.ultimo_mensaje} ${c.ultimo_pedido_id || ""}`).includes(q);
    });

    const activo = waChats.find(c => c.jid === waActivoJid) || null;
    const msgs = activo ? (waMsgs.get(activo.jid) || []) : [];
    const pedActivo = activo?.ultimo_pedido_id ? pedidos[activo.ultimo_pedido_id] : null;
    const mov = waActivoJid && !matchMedia("(min-width: 900px)").matches;

    const listaHTML = `
      <aside class="waLista${mov && activo ? " oculta" : ""}">
        <div class="waTopBar">
          <div class="waTopTit">
            <div style="display:flex;align-items:center;gap:8px"><b>WhatsApp</b>${waEstadoChip()}</div>
            <div style="display:flex;align-items:center;gap:6px">
              <button class="btn ghost waIcoBtn" data-wa="refrescar" title="Actualizar chats" aria-label="Actualizar chats">↻</button>
              <button class="btn ghost waPillBtn" data-wa="modo" data-k="manual" title="Pegar pedido manual">Manual</button>
              <button class="btn brand waPillBtn" data-a="mostrador">+ Mostrador</button>
            </div>
          </div>
          ${!tasaHoy() ? `<div class="waWarnStrip">⚠️ Falta la tasa del día arriba para revisar Bs.</div>` : ""}
          <input type="search" id="waBuscar" value="${esc(waBuscar)}" placeholder="🔍 Buscar cliente o teléfono…">
          <div class="waFiltros">
            ${[["todos", "Todos"], ["noleidos", "Sin leer"], ["pedidos", "Con pedido"]].map(([k, l]) =>
              `<button data-wa="filtro" data-k="${k}" aria-pressed="${waFiltro === k}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="waChatsScroll">
          ${lista.length ? lista.map(c => {
            const p = c.ultimo_pedido_id ? pedidos[c.ultimo_pedido_id] : null;
            const nom = c.nombre || waTelCorto(c.telefono) || "Cliente";
            const sinLeer = +c.no_leidos > 0;
            return `<button class="waChatItem${c.jid === waActivoJid ? " on" : ""}${sinLeer ? " unread" : ""}" data-wa="abrir" data-jid="${esc(c.jid)}">
              ${waAvatarHTML(c)}
              <span class="waChatMid">
                <b><span>${esc(nom)}</span><small>${esc(waHora(c.ultimo_at))}</small></b>
                <span class="waPrev">${p ? `<i class="waTag">${esc(p.estado === "entregado" ? "Entregado" : p.estado === "listo" ? "Listo" : "En caja")}</i> ` : ""}${esc(c.ultimo_mensaje || "Sin mensajes")}</span>
              </span>
              ${sinLeer ? `<span class="waBadge">${+c.no_leidos}</span>` : ""}
            </button>`;
          }).join("") : `<div class="waVacioLista"><p class="note">${waCfg.estado === "open" ? "No hay chats todavía. Cuando te escriban por WhatsApp aparecerán aquí en tiempo real." : "Conecta tu WhatsApp Business en <b>Ajustes › WhatsApp Web</b> escaneando el QR."}</p>${esAdmin() && waCfg.estado !== "open" ? `<button class="btn brand" data-wa="irQr">Conectar WhatsApp (QR)</button>` : ""}</div>`}
        </div>
      </aside>`;

    let chatHTML = "";
    if (!activo) {
      chatHTML = `<section class="waPanelVacio${mov ? " oculta" : ""}"><div><h3>WhatsApp Web · Pa'l Antojo</h3><p class="note">Selecciona un chat a la izquierda para responder directo o pasar pedidos a Caja en 1 toque.</p></div></section>`;
    } else {
      const nom = activo.nombre || waTelCorto(activo.telefono);
      const tel = waTelCorto(activo.telefono);
      const burbujas = msgs.map(m => {
        const esPed = m.direccion === "in" && /ID de venta:\s*\S+/i.test(m.texto || "");
        const parsed = esPed ? leerPedido(m.texto) : null;
        const ya = parsed?.id && pedidos[parsed.id];
        const mUrl = m.media_path ? waMediaCache.get(m.media_path) : "";
        if (m.media_path && !mUrl) setTimeout(() => waCargarMedia(m.media_path), 0);
        let mediaHTML = "";
        if (m.tipo === "image" && m.media_path) {
          const src = mUrl && mUrl !== "loading" && mUrl !== "err" ? mUrl : "";
          const waitEl = src ? "" : mUrl === "err"
            ? `<button class="btn ghost" data-wa-wait="${esc(m.media_path)}" data-wa="reintentarImg" data-img="${esc(m.media_path)}">⚠️ No cargó · Toca para reintentar</button>`
            : `<span class="note" data-wa-wait="${esc(m.media_path)}">⏳ Cargando imagen…</span>`;
          mediaHTML = `<div class="waImgWrap">${waitEl}<img data-wa-img="${esc(m.media_path)}" src="${esc(src)}" alt="Imagen"${src ? "" : " hidden"} data-wa="zoom" data-img="${esc(m.media_path)}">${m.direccion === "in" ? `<button class="waUseBtn" data-wa="usarCap" data-img="${esc(m.media_path)}">📎 Usar como capture</button>` : ""}</div>`;
        } else if (m.tipo === "audio" && m.media_path) {
          const src = mUrl && mUrl !== "loading" && mUrl !== "err" ? mUrl : "";
          mediaHTML = `<audio controls data-wa-aud="${esc(m.media_path)}" src="${esc(src)}"${src ? "" : " hidden"}></audio>`;
        }
        let locHTML = "";
        if (m.ubicacion && Number.isFinite(+m.ubicacion.lat)) {
          const { lat, lng } = m.ubicacion;
          const km = waKmLocal(lat, lng), env = waDeliveryDeKm(km);
          const maps = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
          locHTML = `<div class="waLoc"><a href="${esc(maps)}" target="_blank" rel="noopener">📍 Ver ubicación en mapa ↗</a>${km != null ? `<small>A ~${km.toFixed(1).replace(".", ",")} km · envío sugerido ${fmt(env)}</small>` : ""}</div>`;
        }
        const ack = m.direccion === "out" ? `<i class="waAck${m.estado === "read" ? " leido" : ""}">${m.estado === "delivered" || m.estado === "read" ? "✓✓" : "✓"}</i>` : "";
        const pedCard = parsed && parsed.items.length ? `<div class="waPedCard">
          <b>Pedido detectado · ${esc(parsed.id || "Web")} (${parsed.items.length} ítem${parsed.items.length > 1 ? "s" : ""})</b>
          ${ya ? `<button class="btn ghost" data-wa="verPed" data-id="${esc(parsed.id)}">✓ Ya está en Caja · Ver / Cambiar</button>`
               : `<button class="btn brand" data-wa="cargarMsg" data-mid="${m.id}">🛒 Cargar en Caja (1 toque)</button>`}
        </div>` : "";
        return `<div class="waRow ${m.direccion}">
          <div class="waBubble">
            ${mediaHTML}${locHTML}
            ${m.texto ? `<div class="waMsgTxt">${esc(m.texto)}</div>` : ""}
            ${pedCard}
            <div class="waMeta">${esc(waHora(m.creado))}${ack}</div>
          </div>
        </div>`;
      }).join("") || `<p class="note" style="text-align:center;margin-top:24px">Cargando conversación…</p>`;

      chatHTML = `<section class="waChat${mov && !activo ? " oculta" : ""}">
        <header class="waChatHdr">
          <div class="waChatWho">
            ${mov ? `<button class="btn ghost waBack" data-wa="volverLista" aria-label="Volver a chats">←</button>` : ""}
            ${waAvatarHTML(activo)}
            <div class="waWhoTxt"><b>${esc(nom)}</b><small><a href="tel:${esc(tel)}">${esc(tel)}</a>${pedActivo ? ` · #${esc(pedActivo.id)} (${esc(pedActivo.estado)})` : ""}</small></div>
          </div>
          <div class="waChatBtns">
            ${pedActivo ? `<button class="btn ghost waPillBtn" data-wa="verPed" data-id="${esc(pedActivo.id)}">Ver</button>` : ""}
            <button class="btn brand waPillBtn" data-wa="armarPed">+ Pedido</button>
          </div>
        </header>
        <div class="waMsgsScroll" id="waMsgsScroll">${burbujas}</div>
        <footer class="waCompose">
          <div class="waRapidos">${waChipsRapidos().map(([tit, txt], idx) => `<button type="button" data-wa="rapido" data-k="${idx}">${esc(tit)}</button>`).join("")}</div>
          <div class="waInputRow">
            <textarea id="waTxt" rows="1" placeholder="Mensaje a ${esc(nom)}…"></textarea>
            <button class="btn brand waSendBtn" data-wa="enviar" id="waBtnEnviar" aria-label="Enviar">➤</button>
          </div>
        </footer>
      </section>`;
    }

    return `<div class="waWrap">${listaHTML}${chatHTML}</div>`;
  }

  function waAjustesHTML() {
    if (!waActivo() || !esAdmin()) return "";
    return `<section class="card"><h3>💬 WhatsApp Web (Evolution API)</h3>
      <div class="oh"><span>Estado de la línea</span>${waEstadoChip()}</div>
      ${!waCfg.habilitado ? `<p class="msg w">Falta configurar <b>EVOLUTION_API_KEY</b> en Dokploy para activar el escaneo QR.</p>` : `
      <p class="hint">Vincula tu WhatsApp Business una sola vez escaneando el QR desde tu teléfono (Dispositivos vinculados). Todos los mensajes llegarán directo a <b>Recibir</b>.</p>
      ${waCfg.numero ? `<p class="note">Número conectado: <b>+${esc(waCfg.numero)}</b></p>` : ""}
      ${waQrUrl && waCfg.estado !== "open" ? `<div class="waQrBox"><img src="${esc(waQrUrl)}" alt="Código QR WhatsApp"><p class="hint">Abre WhatsApp en tu teléfono › <b>Dispositivos vinculados</b> › <b>Vincular un dispositivo</b>.</p></div>` : ""}
      <div class="acts">
        ${waCfg.estado !== "open" ? `<button class="btn brand" data-wa="conectar">${waQrCargando ? "Generando QR…" : waQrUrl ? "Actualizar QR" : "Conectar / Ver código QR"}</button>` : `<button class="btn link" data-wa="desconectar">Desconectar WhatsApp</button>`}
        <button class="btn ghost" data-wa="estado">Comprobar estado</button>
      </div>
      <label class="chk" style="margin-top:10px"><input type="checkbox" data-wa-auto="1"${waCfg.avisos_auto ? " checked" : ""}> Avisar automáticamente por WhatsApp cuando un pedido pasa a Listo o En camino</label>`}
    </section>`;
  }

  async function waAvisarPedido(id, estado) {
    const p = pedidos[id];
    if (!p || !p.telefono || !waActivo()) return;
    const texto = estado === "listo"
      ? `¡Hola ${p.cliente || ""}! Tu pedido #${p.id} de Pa'l Antojo ya está listo.${p.entrega === "Retiro" ? " Puedes pasar a retirarlo." : " En breve sale con el repartidor."} 🥟`
      : estado === "en_camino"
        ? `¡Hola ${p.cliente || ""}! Tu pedido #${p.id} de Pa'l Antojo va en camino. 🛵`
        : `¡Hola ${p.cliente || ""}! Tu pedido #${p.id} de Pa'l Antojo está en preparación.`;
    try {
      await waFetch("/api/wa/enviar", { method: "POST", body: JSON.stringify({ telefono: p.telefono, nombre: p.cliente || "", texto, pedidoId: p.id }) });
      toast("Aviso enviado por WhatsApp.");
    } catch (e) {
      toast(e.message);
    }
  }

  // Eventos del módulo
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-wa]");
    if (!b) return;
    const a = b.dataset.wa;
    if (a === "modo") { waModoManual = b.dataset.k === "manual"; pintar(); return; }
    if (a === "refrescar") { waCargarChats(false); if (waActivoJid) waSeleccionarChat(waActivoJid, false); return; }
    if (a === "filtro") { waFiltro = b.dataset.k; pintar(); return; }
    if (a === "abrir") { waSeleccionarChat(b.dataset.jid); return; }
    if (a === "volverLista") { waActivoJid = ""; pintar(); return; }
    if (a === "enviar") { waEnviar(); return; }
    if (a === "rapido") {
      const chip = waChipsRapidos()[+b.dataset.k];
      if (chip) { const t = $("#waTxt"); if (t) { t.value = chip[1]; t.focus(); } }
      return;
    }
    if (a === "cargarMsg") {
      const msgs = waMsgs.get(waActivoJid) || [];
      const m = msgs.find(x => String(x.id) === b.dataset.mid);
      if (m) await waCargarPedidoDeChat(m.texto, waActivoJid);
      return;
    }
    if (a === "armarPed") { await waCargarPedidoDeChat("", waActivoJid); return; }
    if (a === "reintentarImg") { await waCargarMedia(b.dataset.img, true); pintar(); return; }
    if (a === "usarCap") {
      const img = b.dataset.img;
      if (borrador) {
        let cached = waMediaCache.get(img);
        if (!cached || cached === "loading" || cached === "err") cached = await waCargarMedia(img, true);
        if (cached && cached !== "loading" && cached !== "err") {
          capturas.push(URL.createObjectURL(await (await fetch(cached)).blob()));
          pintar();
        }
      } else {
        await waCargarPedidoDeChat("", waActivoJid, img);
      }
      return;
    }
    if (a === "zoom") {
      const u = waMediaCache.get(b.dataset.img);
      if (u && u !== "loading" && u !== "err" && typeof mostrarFoto === "function") mostrarFoto(u);
      return;
    }
    if (a === "verPed") {
      const p = pedidos[b.dataset.id];
      if (p) abrirBorrador(p, "editar");
      return;
    }
    if (a === "irQr") { tab = "ajustes"; LS.set("pa.tab", tab); pintar(); return; }
    if (a === "conectar") {
      waQrCargando = true; pintar();
      try {
        const d = await waFetch("/api/wa/instancia", { method: "POST", body: JSON.stringify({ accion: "conectar" }) });
        Object.assign(waCfg, d);
        waQrUrl = d.qr_base64 || "";
        if (d.estado === "open") toast("¡WhatsApp ya está conectado!");
      } catch (err) { toast(err.message); }
      finally { waQrCargando = false; pintar(); }
      return;
    }
    if (a === "desconectar") {
      if (!confirm("¿Desvincular este WhatsApp de Caja?")) return;
      try { await waFetch("/api/wa/instancia", { method: "POST", body: JSON.stringify({ accion: "desconectar" }) }); waCfg.estado = "close"; waQrUrl = ""; pintar(); }
      catch (err) { toast(err.message); }
      return;
    }
    if (a === "estado") {
      try { const d = await waFetch("/api/wa/instancia"); Object.assign(waCfg, d); if (d.qr_base64) waQrUrl = d.qr_base64; pintar(); }
      catch (err) { toast(err.message); }
      return;
    }
    if (a === "avisarPed") { await waAvisarPedido(b.dataset.id, b.dataset.est || "listo"); return; }
  });

  document.addEventListener("input", e => {
    if (e.target.id === "waBuscar") { waBuscar = e.target.value; pintar(); setTimeout(() => { const el = $("#waBuscar"); if (el) { el.focus(); el.setSelectionRange(waBuscar.length, waBuscar.length); } }, 0); }
    if (e.target.id === "waTxt") {
      e.target.style.height = "auto";
      e.target.style.height = Math.min(92, Math.max(40, e.target.scrollHeight)) + "px";
    }
  });

  document.addEventListener("focusin", e => {
    if (e.target.id === "waTxt") setTimeout(waBajarScroll, 180);
  });

  document.addEventListener("change", async e => {
    if (e.target.dataset && e.target.dataset.waAuto) {
      try {
        const d = await waFetch("/api/wa/instancia", { method: "POST", body: JSON.stringify({ accion: "avisos_auto", valor: e.target.checked }) });
        waCfg.avisos_auto = Boolean(d.avisos_auto);
        toast(waCfg.avisos_auto ? "Avisos automáticos por WhatsApp activados." : "Avisos automáticos desactivados.");
      } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
    }
  });

  document.addEventListener("keydown", e => {
    if (e.target.id === "waTxt" && e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      waEnviar();
    }
  });

  window.addEventListener("pa-sesion", () => {
    if (waActivo()) { waCargarChats(true); waConectarStream(); }
  });

  // Estilos estilo WhatsApp Web integrados
  document.head.insertAdjacentHTML("beforeend", `<style>
    .waWrap { --wa-bg:#efeae2; --wa-panel:#ffffff; --wa-hdr:#f0f2f5; --wa-in:#ffffff; --wa-out:#d9fdd3; --wa-line:#e2ded3; --wa-fg:#111b21; --wa-muted:#54656f; --wa-sel:#f0f2f5;
      display:grid; grid-template-columns:minmax(270px,340px) minmax(0,1fr); flex:1; height:100%; min-height:0;
      border:1px solid var(--line); border-radius:14px; overflow:hidden; background:var(--wa-panel); color:var(--wa-fg); }
    @media (prefers-color-scheme:dark) { .waWrap { --wa-bg:#0b141a; --wa-panel:#111b21; --wa-hdr:#202c33; --wa-in:#202c33; --wa-out:#005c4b; --wa-line:#2a3942; --wa-fg:#e9edef; --wa-muted:#8696a0; --wa-sel:#2a3942; } }
    @media (max-width:899px) { .waWrap { grid-template-columns:1fr; border:0; border-radius:0; } .waWrap .oculta { display:none !important; } }
    .waLista { display:flex; flex-direction:column; border-right:1px solid var(--wa-line); background:var(--wa-panel); height:100%; min-height:0; overflow:hidden; }
    .waTopBar { padding:10px 12px; background:var(--wa-hdr); display:grid; gap:8px; border-bottom:1px solid var(--wa-line); flex:none; }
    .waTopTit { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .waTopTit b { font:700 1.08rem var(--display); }
    .waIcoBtn { padding:5px 9px !important; font-size:.9rem !important; min-height:32px; border-radius:999px !important; }
    .waPillBtn { padding:6px 11px !important; font-size:.8rem !important; min-height:32px; border-radius:999px !important; white-space:nowrap; }
    .waWarnStrip { background:var(--warnbg); color:var(--fg); border-radius:8px; padding:5px 10px; font-size:.78rem; font-weight:700; }
    .waTopBar input { background:var(--wa-panel); color:var(--wa-fg); border:1px solid var(--wa-line); border-radius:999px; padding:8px 14px; font-size:.9rem; width:100%; }
    .waFiltros { display:flex; gap:6px; overflow-x:auto; scrollbar-width:none; }
    .waFiltros::-webkit-scrollbar, .waRapidos::-webkit-scrollbar { display:none; }
    .waFiltros button { border:0; border-radius:999px; padding:5px 12px; font:700 .8rem var(--body); background:var(--wa-panel); color:var(--wa-muted); cursor:pointer; flex:none; }
    .waFiltros button[aria-pressed="true"] { background:#00a884; color:#fff; }
    .waChatsScroll { flex:1; overflow-y:auto; min-height:0; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; }
    .waChatItem { width:100%; border:0; border-bottom:1px solid var(--wa-line); background:transparent; color:inherit; padding:11px 14px; display:flex; align-items:center; gap:12px; text-align:left; cursor:pointer; }
    .waChatItem:hover, .waChatItem.on { background:var(--wa-sel); }
    .waChatItem.unread .waChatMid b small { color:#25d366; font-weight:800; }
    .waAv { position:relative; overflow:hidden; width:44px; height:44px; border-radius:50%; background:linear-gradient(135deg,#00a884,#075e54); color:#fff; display:grid; place-items:center; font:800 1.05rem var(--display); flex:none; }
    .waAv img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; border-radius:50%; }
    .waChatMid { flex:1; min-width:0; display:grid; gap:3px; }
    .waChatMid b { display:flex; justify-content:space-between; align-items:baseline; gap:8px; font-size:.96rem; }
    .waChatMid b span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waChatMid b small { color:var(--wa-muted); font-weight:600; font-size:.74rem; flex:none; }
    .waPrev { color:var(--wa-muted); font-size:.83rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waTag { font-style:normal; background:#F2B705; color:#1A1A1A; border-radius:6px; padding:1px 6px; font-size:.72rem; font-weight:800; }
    .waBadge { background:#25d366; color:#111b21; border-radius:999px; min-width:22px; height:22px; display:grid; place-items:center; padding:0 6px; font:800 .76rem var(--body); flex:none; }
    .waVacioLista { padding:24px 16px; text-align:center; display:grid; gap:12px; justify-items:center; }
    .waPanelVacio { display:grid; place-items:center; padding:24px; text-align:center; background:var(--wa-bg); }
    .waChat { display:flex; flex-direction:column; height:100%; min-height:0; overflow:hidden; background:var(--wa-bg); background-image:radial-gradient(rgba(128,128,128,.08) 1px,transparent 0); background-size:18px 18px; }
    .waChatHdr { padding:8px 10px; background:var(--wa-hdr); border-bottom:1px solid var(--wa-line); display:flex; align-items:center; justify-content:space-between; gap:8px; flex:none; }
    .waChatWho { display:flex; align-items:center; gap:8px; min-width:0; flex:1; }
    .waChatWho .waAv { width:36px; height:36px; font-size:.92rem; }
    .waWhoTxt { min-width:0; }
    .waWhoTxt b { display:block; font-size:.94rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waWhoTxt small, .waWhoTxt small a { display:block; color:var(--wa-muted); text-decoration:none; font-size:.77rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waBack { padding:6px 10px !important; font-size:1.15rem !important; min-width:36px; border-radius:50% !important; line-height:1; }
    .waChatBtns { display:flex; gap:6px; flex:none; }
    .waMsgsScroll { flex:1; overflow-y:auto; padding:12px 10px; display:flex; flex-direction:column; gap:8px; min-height:0; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; }
    .waRow { display:flex; }
    .waRow.in { justify-content:flex-start; }
    .waRow.out { justify-content:flex-end; }
    .waBubble { max-width:min(86%, 520px); padding:8px 11px; border-radius:14px 14px 14px 4px; background:var(--wa-in); box-shadow:0 1px 2px rgba(0,0,0,.1); display:grid; gap:5px; }
    .waRow.out .waBubble { background:var(--wa-out); border-radius:14px 14px 4px 14px; }
    .waMsgTxt { white-space:pre-wrap; word-break:break-word; font-size:.93rem; line-height:1.35; }
    .waMeta { display:flex; justify-content:flex-end; align-items:center; gap:4px; font-size:.7rem; color:var(--wa-muted); }
    .waAck.leido { color:#53bdeb; font-weight:800; }
    .waImgWrap { display:grid; gap:6px; }
    .waImgWrap img { max-width:230px; max-height:230px; border-radius:10px; object-fit:cover; cursor:zoom-in; }
    .waUseBtn { border:0; border-radius:10px; padding:7px 11px; font:700 .8rem var(--body); background:#F2B705; color:#1A1A1A; cursor:pointer; }
    .waLoc { background:rgba(0,0,0,.08); border-radius:10px; padding:8px; display:grid; gap:3px; font-size:.84rem; }
    .waPedCard { background:rgba(242,183,5,.16); border:1.5px solid #F2B705; border-radius:10px; padding:9px; display:grid; gap:7px; font-size:.84rem; }
    .waCompose { background:var(--wa-hdr); border-top:1px solid var(--wa-line); padding:7px 8px calc(8px + env(safe-area-inset-bottom,0px)); display:grid; gap:6px; flex:none; }
    .waRapidos { display:flex; gap:6px; overflow-x:auto; scrollbar-width:none; -webkit-overflow-scrolling:touch; }
    .waRapidos button { flex:none; border:1px solid var(--wa-line); background:var(--wa-panel); color:var(--wa-fg); border-radius:999px; padding:6px 11px; font:700 .78rem var(--body); cursor:pointer; }
    .waInputRow { display:flex; gap:7px; align-items:flex-end; }
    .waInputRow textarea { flex:1; min-height:40px; max-height:92px; resize:none; border-radius:20px; border:1px solid var(--wa-line); background:var(--wa-panel); color:var(--wa-fg); padding:9px 14px; font:600 .95rem/1.3 var(--body); }
    .waSendBtn { width:42px; height:42px; padding:0 !important; border-radius:50% !important; display:grid; place-items:center; flex:none; font-size:1.05rem; }
    .waQrBox { margin:10px 0; display:grid; gap:8px; justify-items:center; background:#fff; color:#1a1a1a; padding:14px; border-radius:12px; max-width:280px; }
    .waQrBox img { width:220px; height:220px; object-fit:contain; }
  </style>`);

  window.PA_WA = {
    activo: waActivo,
    enManual: () => waModoManual,
    renderRecibir: waRenderRecibir,
    ajustesHTML: waAjustesHTML,
    noLeidos: waNoLeidos,
    avisarPedido: waAvisarPedido,
    avisosAuto: () => Boolean(waCfg.avisos_auto && waCfg.estado === "open"),
    vincular: (jid, pedidoId) => jid && pedidoId ? waFetch("/api/wa/vincular", { method: "POST", body: JSON.stringify({ jid, pedidoId }) }).catch(() => {}) : null,
  };
})();
