// Módulo WhatsApp Web integrado en Caja › Recibir (solo activo en servidor propio / Dokploy)
"use strict";

(function () {
  // ---------- 1. Constantes y comandos rápidos ----------
  const waIco = k => (typeof icono === "function" ? icono(k) : "");
  const WA_LOCAL = { lat: 10.0148284, lng: -68.1568891 };
  const WA_DELIV = { base: 1, kmBase: 3, porKm: 0.25, kmMax: 10, calles: 1.3 };

  const WA_MENU_URL = "https://palantojo.piramide.com.ve";
  function waPrimerNombre(c) {
    const raw = String((c && c.nombre) || "").trim();
    if (!raw || /^\+?\d[\d\s\-()]+$/.test(raw)) return "";
    const first = raw.split(/\s+/)[0].replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ'-]/g, "");
    if (first.length < 2) return "";
    return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase();
  }

  const WA_COMANDOS = [
    {
      cmd: "/hola",
      aliases: ["/saludo", "/bienvenida", "/buenas", "/pedir", "/orden", "/ordenar", "/web"],
      grupo: "Atención",
      tipo: "texto",
      etiqueta: "Saludar + Menú",
      desc: "Saludo con enlace del menú para que el cliente llene sus datos",
      texto: `¡Hola! Bienvenido a Pa'l Antojo 🥟\nPara hacer tu pedido rápido, entra a nuestro menú y llena tus datos aquí 👇\n${WA_MENU_URL}\n\nAl tocar "Enviar pedido por WhatsApp" nos llega completo para atenderte al instante.`,
    },
    {
      cmd: "/menu",
      aliases: ["/enlace", "/carta", "/link"],
      grupo: "Atención",
      tipo: "texto",
      etiqueta: "Link menú",
      desc: "Envía el enlace corto para pedir directo",
      texto: `Haz tu pedido directo en nuestro menú 👇\n${WA_MENU_URL}`,
    },
    {
      cmd: "/ubicacion",
      aliases: ["/ubi", "/gps"],
      grupo: "Atención",
      tipo: "texto",
      etiqueta: "Pedir ubicación",
      desc: "Solicita la ubicación actual o punto de referencia",
      texto: "Por favor envíanos tu ubicación actual de WhatsApp o punto de referencia. 📍",
    },
    {
      cmd: "/horario",
      aliases: ["/hora", "/abierto"],
      grupo: "Atención",
      tipo: "texto",
      etiqueta: "Horario de atención",
      desc: "Envía los horarios de día y noche más el enlace del menú",
      texto: `Horario Pa'l Antojo 🥟\n• Día (Empanadas): todos los días, 6:00 am – 3:00 pm\n• Noche (Hamburguesas): jue a dom, 3:00 pm – 12:00 am\nPide directo en nuestro menú 👇\n${WA_MENU_URL}`,
    },
    {
      cmd: "/espera",
      aliases: ["/momento", "/ya"],
      grupo: "Atención",
      tipo: "texto",
      etiqueta: "Un momento",
      desc: "Avisa rápido que ya lo vas a atender",
      texto: "¡Un momento por favor! Ya te atendemos.",
    },
    {
      cmd: "/venezuela",
      aliases: ["/bdv", "/0102", "/vzla"],
      grupo: "Pago Móvil (QR)",
      tipo: "banco",
      banco: "venezuela",
      etiqueta: "Banco de Venezuela (0102)",
      desc: "Envía QR + 27853152 0102 04127468217",
    },
    {
      cmd: "/bancamiga",
      aliases: ["/bancaamiga", "/ba", "/0172"],
      grupo: "Pago Móvil (QR)",
      tipo: "banco",
      banco: "bancamiga",
      etiqueta: "Bancamiga (0172)",
      desc: "Envía QR + 27853152 0172 04127468217",
    },
    {
      cmd: "/verificado",
      aliases: ["/ok", "/confirmado"],
      grupo: "Pedido",
      tipo: "texto",
      etiqueta: "Pago verificado",
      desc: "Confirma el pago y avisa que pasó a preparación",
      texto: "¡Pago verificado! Tu pedido ya pasó a preparación. 🥟",
    },
    {
      cmd: "/listo",
      aliases: ["/retiro"],
      grupo: "Pedido",
      tipo: "texto",
      etiqueta: "Pedido listo",
      desc: "Avisa que el pedido está listo para retirar o salir",
      texto: "¡Tu pedido ya está listo! 🥟 Puedes pasar a retirarlo o en breve sale con el delivery.",
    },
    {
      cmd: "/camino",
      aliases: ["/delivery", "/moto"],
      grupo: "Pedido",
      tipo: "texto",
      etiqueta: "Va en camino",
      desc: "Avisa que el pedido salió con el repartidor",
      texto: "¡Tu pedido va en camino con el repartidor! 🛵",
    },
  ];

  // ---------- 2. Estado ----------
  let waCfg = { estado: "close", numero: "", avisos_auto: false, bienvenida_auto: true, instancia: "palantojo", habilitado: false };
  let waChats = [];
  let waMsgs = new Map();
  let waActivoJid = (() => {
    const qJid = new URLSearchParams(location.search).get("jid");
    if (qJid) {
      try { sessionStorage.setItem("pa.wa.jid", qJid); } catch (_) {}
      return qJid;
    }
    return sessionStorage.getItem("pa.wa.jid") || "";
  })();
  let waFiltro = "todos";
  let waBuscar = "";
  let waModoManual = false;
  let waCargado = false;
  let waCargando = false;
  let waEnviando = false;
  let waEnviandoPago = "";
  let waQrUrl = "";
  let waQrCargando = false;
  let waStreamAbort = null;
  let waStreamTimer = 0;
  let waMediaCache = new Map();
  let waOcrCache = new Map();
  let waBancos = [];
  let waBancosCargado = false;
  let waBancosCargando = false;
  let waDrafts = new Map();
  let waCmdIdx = 0;
  let waCmdForzado = false;
  let waPendienteBanco = null;
  let waPushActivo = false;
  const waUltNotif = new Map();
  let waPollTimer = 0;
  const waEsPantallaAncha = () => matchMedia("(min-width: 1080px)").matches;
  let waPushAvisoOculto = (() => {
    try { return localStorage.getItem("pa.wa.pushOff") === "1"; } catch (_) { return false; }
  })();
  let waBannerTimer = 0;

  const waActivo = () => typeof ES_LOCAL !== "undefined" && !!ES_LOCAL;
  const waEstaMontado = () => !!document.getElementById("waWrap");
  const waEnVistaChat = () => tab === "nuevo" && (!borrador || (window.PA_RECIBIR && PA_RECIBIR.estaPausado())) && !waModoManual;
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
    return WA_DELIV.base + Math.max(0, Math.ceil(km - WA_DELIV.kmBase)) * WA_DELIV.porKm;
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

  function waHoraCorta(iso) {
    if (!iso) return "";
    const f = new Date(iso);
    if (isNaN(f)) return "";
    return f.toLocaleTimeString("es-VE", { timeZone: "America/Caracas", hour: "numeric", minute: "2-digit" }).toLowerCase();
  }

  function waFechaClave(iso) {
    if (!iso) return "";
    const f = new Date(iso);
    if (isNaN(f)) return "";
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(f);
  }

  function waFechaEtiqueta(iso) {
    const fk = waFechaClave(iso);
    if (!fk) return "";
    const hoy = ahoraCaracas().fecha;
    if (fk === hoy) return "Hoy";
    const ayerF = new Date(Date.now() - 86400000);
    const ayer = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(ayerF);
    if (fk === ayer) return "Ayer";
    const f = new Date(iso);
    return f.toLocaleDateString("es-VE", { timeZone: "America/Caracas", day: "numeric", month: "short" });
  }

  // ---------- 3. Red y media ----------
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
    if ((cur === "loading" || cur === "err") && !forzar) return null;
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
      return null;
    }
  }

  async function waCargarBancos(forzar) {
    if (!waActivo() || waBancosCargando || (waBancosCargado && !forzar)) return;
    waBancosCargando = true;
    try {
      const d = await waFetch("/api/wa/bancos");
      if (Array.isArray(d?.bancos)) {
        waBancos = d.bancos;
        waBancos.forEach(b => { if (b.mediaPath) waCargarMedia(b.mediaPath, !!forzar); });
      }
      waBancosCargado = true;
      if (tab === "ajustes") {
        const box = document.getElementById("waBancosAjustes");
        if (box) box.innerHTML = waBancosTarjetasHTML();
      }
    } catch (_) {
    } finally {
      waBancosCargando = false;
    }
  }

  async function waCargarChats(silencioso) {
    if (!waActivo() || waCargando) return;
    waCargando = true;
    const yaCargado = waCargado;
    const prevMap = new Map(waChats.map(c => [c.jid, { nl: +c.no_leidos || 0, at: String(c.ultimo_at || "") }]));
    try {
      const d = await waFetch("/api/wa/chats");
      if (d?.config) waCfg = d.config;
      if (Array.isArray(d?.chats)) {
        waChats = d.chats;
        waChats.forEach(c => { if (c.foto_path) waCargarMedia(c.foto_path); });
        if (yaCargado) {
          const nuevos = waChats.filter(c => {
            const chatVisible = waEnVistaChat() && waActivoJid === c.jid && !document.hidden;
            if (chatVisible) return false;
            const prev = prevMap.get(c.jid);
            const nl = +c.no_leidos || 0;
            const at = String(c.ultimo_at || "");
            if (!prev) return nl > 0;
            return nl > prev.nl && at !== prev.at;
          });
          if (nuevos.length) {
            const top = nuevos[0];
            const nomAviso = top.nombre || waTelCorto(top.telefono) || "Cliente";
            waNotificarEntrante(top.jid, nomAviso, top.ultimo_mensaje || "Mensaje nuevo", "text", String(top.ultimo_at || top.no_leidos));
          }
        }
      }
      waCargado = true;
      if (waActivoJid && !waMsgs.has(waActivoJid)) {
        waSeleccionarChat(waActivoJid, false);
      } else if (!waActivoJid && waChats.length && waEsPantallaAncha()) {
        waSeleccionarChat(waChats[0].jid, false);
      }
      pintarTabs();
      if (waEnVistaChat()) {
        if (waEstaMontado()) waActualizarLista();
        else pintar();
      }
    } catch (e) {
      if (!silencioso) toast(e.message);
    } finally {
      waCargando = false;
    }
  }

  async function waSeleccionarChat(jid, sinPintar) {
    if (waActivoJid && waActivoJid !== jid) {
      const txt = $("#waTxt");
      if (txt) waDrafts.set(waActivoJid, txt.value);
    }
    waActivoJid = jid || "";
    waCmdForzado = false;
    waCmdIdx = 0;
    waPendienteBanco = null;
    try { sessionStorage.setItem("pa.wa.jid", waActivoJid); } catch (_) {}
    if (!jid) {
      if (!sinPintar) {
        if (waEstaMontado()) {
          waActualizarLista();
          waActualizarChat({ cambioChat: true });
          if (typeof actualizarNavMovil === "function") actualizarNavMovil();
        } else pintar();
      }
      return;
    }
    const ch = waChats.find(x => x.jid === jid);
    if (ch) ch.no_leidos = 0;
    if (!sinPintar) {
      if (waEstaMontado()) {
        waActualizarLista();
        waActualizarChat({ cambioChat: true, forzarAbajo: true });
        if (typeof actualizarNavMovil === "function") actualizarNavMovil();
      } else pintar();
    }
    try {
      const d = await waFetch(`/api/wa/mensajes?jid=${encodeURIComponent(jid)}&leer=1`);
      if (Array.isArray(d?.mensajes)) {
        waMsgs.set(jid, d.mensajes);
        d.mensajes.forEach(m => { if (m.media_path) waCargarMedia(m.media_path); });
      }
      pintarTabs();
      if (waEnVistaChat() && waActivoJid === jid) {
        if (waEstaMontado()) { waActualizarLista(); waActualizarChat({ soloMensajes: !!$("#waMsgsScroll"), forzarAbajo: true }); }
        else { pintar(); waBajarScroll(true); }
      }
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------- 4. Scroll inteligente ----------
  function waCercaDeAbajo() {
    const el = $("#waMsgsScroll");
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  function waBajarScroll(instantaneo) {
    requestAnimationFrame(() => {
      const el = $("#waMsgsScroll");
      if (el) {
        el.scrollTo({ top: el.scrollHeight, behavior: instantaneo ? "auto" : "smooth" });
      }
      const btn = $("#waNuevosBtn");
      if (btn) btn.hidden = true;
    });
  }

  function waMostrarBotonNuevos(mostrar) {
    const btn = $("#waNuevosBtn");
    if (btn) btn.hidden = !mostrar;
  }

  // ---------- 5. SSE Tiempo real ----------
  function waConectarStream() {
    if (!waActivo() || waStreamAbort) return;
    clearTimeout(waStreamTimer);
    const ctrl = new AbortController();
    waStreamAbort = ctrl;
    (async () => {
      try {
        const s = typeof sesionViva === "function" ? await sesionViva().catch(() => null) : null;
        if (ctrl.signal.aborted) return;
        if (!s || !s.access_token) {
          if (waStreamAbort === ctrl) {
            waStreamAbort = null;
            waStreamTimer = setTimeout(waConectarStream, 8000);
          }
          return;
        }
        const r = await fetch(`${SB_URL}/api/wa/stream`, {
          headers: { authorization: "Bearer " + s.access_token },
          signal: ctrl.signal,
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
      if (waStreamAbort === ctrl) {
        waStreamAbort = null;
        if (!ctrl.signal.aborted) waStreamTimer = setTimeout(waConectarStream, 4000);
      }
    })();
  }

  function waAgregarMensajeLocal(jid, m) {
    if (!waMsgs.has(jid)) waMsgs.set(jid, []);
    const lista = waMsgs.get(jid);
    const existe = lista.some(x => (m.wa_msg_id && x.wa_msg_id === m.wa_msg_id) || (m.id && x.id === m.id));
    if (!existe) {
      lista.push(m);
      if (m.media_path) waCargarMedia(m.media_path);
    }
  }

  function waQuitarChatLocal(jid) {
    if (!jid) return;
    waChats = waChats.filter(x => x.jid !== jid);
    waMsgs.delete(jid);
    waDrafts.delete(jid);
    if (waActivoJid === jid) {
      waActivoJid = "";
      waCmdForzado = false;
      waCmdIdx = 0;
      try { sessionStorage.removeItem("pa.wa.jid"); } catch (_) {}
    }
    pintarTabs();
    if (waEnVistaChat()) {
      if (waEstaMontado()) {
        waActualizarLista();
        waActualizarChat({ cambioChat: true });
        if (typeof actualizarNavMovil === "function") actualizarNavMovil();
      } else {
        pintar();
      }
    }
  }

  function waQuitarMensajeLocal(jid, id, ultimoMensaje) {
    if (!jid || !id) return;
    const lista = waMsgs.get(jid);
    if (Array.isArray(lista)) {
      const next = lista.filter(x => Number(x.id) !== Number(id));
      waMsgs.set(jid, next);
      if (ultimoMensaje === undefined) {
        const u = next[next.length - 1];
        ultimoMensaje = u ? (u.texto || (u.tipo === "image" ? "📷 Imagen" : "")) : "";
      }
    }
    const ch = waChats.find(x => x.jid === jid);
    if (ch && ultimoMensaje !== undefined) ch.ultimo_mensaje = ultimoMensaje;
    if (waEnVistaChat()) {
      if (waEstaMontado()) {
        waActualizarLista();
        if (waActivoJid === jid) waActualizarChat({ soloMensajes: true, mantenerScroll: true });
      } else {
        pintar();
      }
    }
  }

  function waProcesarEvento(ev) {
    if (!ev || !ev.tipo) return;
    if (ev.tipo === "chat_borrado" && ev.jid) {
      waQuitarChatLocal(ev.jid);
      return;
    }
    if (ev.tipo === "mensaje_borrado" && ev.jid && ev.id) {
      waQuitarMensajeLocal(ev.jid, ev.id, ev.ultimoMensaje);
      return;
    }
    if (ev.tipo === "hola") {
      waCargarChats(true);
      if (waActivoJid) waSeleccionarChat(waActivoJid, false);
      return;
    }
    if (ev.tipo === "estado") {
      if (ev.estado) waCfg.estado = ev.estado;
      if (ev.qr_base64 !== undefined) waQrUrl = ev.qr_base64 || "";
      if (ev.numero) waCfg.numero = ev.numero;
      if (ev.estado === "open") waCargarChats(true);
      if (waEnVistaChat()) {
        if (waEstaMontado()) waActualizarLista();
        else pintar();
      } else if (tab === "ajustes") {
        pintar();
      }
      return;
    }
    if (ev.tipo === "leido" && ev.jid) {
      const ch = waChats.find(x => x.jid === ev.jid);
      if (ch && ch.no_leidos) {
        ch.no_leidos = 0;
        pintarTabs();
        if (waEnVistaChat() && waEstaMontado()) waActualizarLista();
      }
      return;
    }
    if (ev.tipo === "ack" && ev.jid && waMsgs.has(ev.jid)) {
      const lista = waMsgs.get(ev.jid);
      const m = lista.find(x => x.wa_msg_id === ev.wa_msg_id);
      if (m) {
        m.estado = ev.estado;
        if (waEnVistaChat() && waActivoJid === ev.jid && waEstaMontado()) {
          waActualizarChat({ soloMensajes: true, mantenerScroll: true });
        }
      }
      return;
    }
    if (ev.tipo === "avatar" && ev.jid) {
      const ch = waChats.find(x => x.jid === ev.jid);
      if (ch) {
        ch.foto_path = ev.foto_path || null;
        if (ch.foto_path) waCargarMedia(ch.foto_path);
        if (waEnVistaChat() && waEstaMontado()) waActualizarLista();
      }
      return;
    }
    if (ev.tipo === "vinculado" && ev.jid) {
      const ch = waChats.find(x => x.jid === ev.jid);
      if (ch) ch.ultimo_pedido_id = ev.pedidoId;
      if (waEnVistaChat() && waEstaMontado()) {
        waActualizarLista();
        if (waActivoJid === ev.jid) waActualizarChat({ soloHeader: true });
      }
      return;
    }
    if (ev.tipo === "mensaje" && ev.mensaje) {
      const m = ev.mensaje, jid = ev.jid;
      const preview = m.texto || (m.tipo === "image" ? "📷 Imagen" : m.tipo === "audio" ? "🎤 Nota de voz" : "Mensaje");
      let ch = waChats.find(x => x.jid === jid);
      if (!ch) {
        ch = { jid, telefono: jid.split("@")[0], nombre: ev.nombre || "", ultimo_mensaje: preview, ultimo_at: m.creado, no_leidos: 0 };
        waChats.unshift(ch);
      } else {
        if (ev.nombre) ch.nombre = ev.nombre;
        ch.ultimo_mensaje = preview;
        ch.ultimo_at = m.creado;
        waChats = [ch, ...waChats.filter(x => x.jid !== jid)];
      }
      const chatAbierto = waEnVistaChat() && waActivoJid === jid && !document.hidden;
      if (!ev.fromMe && !chatAbierto) {
        ch.no_leidos = (+ch.no_leidos || 0) + 1;
        const nomAviso = ch.nombre || waTelCorto(ch.telefono) || "Cliente";
        waNotificarEntrante(jid, nomAviso, preview, m.tipo, String(m.wa_msg_id || m.id || m.creado || ""));
      } else if (chatAbierto && !ev.fromMe) {
        waFetch("/api/wa/leer", { method: "POST", body: JSON.stringify({ jid }) }).catch(() => {});
      }
      if (waMsgs.has(jid) || chatAbierto) {
        waAgregarMensajeLocal(jid, m);
      }
      pintarTabs();
      if (waEnVistaChat()) {
        if (waEstaMontado()) {
          waActualizarLista();
          if (waActivoJid === jid) {
            const estabaAbajo = ev.fromMe || waCercaDeAbajo();
            waActualizarChat({ soloMensajes: true, forzarAbajo: estabaAbajo, mantenerScroll: !estabaAbajo });
            if (!estabaAbajo && !ev.fromMe) waMostrarBotonNuevos(true);
          }
        } else {
          pintar();
        }
      }
    }
  }

  // ---------- 5b. Notificaciones Web Push + banner en tiempo real ----------
  const waB64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));

  async function waActivarPush(silencioso) {
    if (!waActivo()) return false;
    if (typeof Notification === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      if (!silencioso) toast("Este navegador no admite notificaciones push.");
      return false;
    }
    try {
      let perm = Notification.permission;
      if (perm !== "granted") {
        if (silencioso) return false;
        perm = await Notification.requestPermission();
      }
      if (perm !== "granted") {
        if (!silencioso) toast("Permiso de notificaciones no concedido.");
        return false;
      }
      const cfgPush = await waFetch("/api/wa/push-clave");
      if (!cfgPush?.publica) return false;
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: waB64u(cfgPush.publica),
        });
      }
      const pushSrvOk = Boolean(cfgPush.activo);
      await waFetch("/api/wa/push-sub", {
        method: "POST",
        body: JSON.stringify({ sub: sub.toJSON() }),
      });
      waPushActivo = pushSrvOk;
      const strip = $("#waPushStrip");
      if (strip) strip.hidden = true;
      if (!silencioso) toast(pushSrvOk ? "Notificaciones de mensajes activadas 🔔" : "Avisos activados en este equipo 🔔");
      if (tab === "ajustes") pintar();
      return true;
    } catch (err) {
      if (!silencioso) toast("No se pudieron activar las notificaciones: " + (err.message || ""));
      return false;
    }
  }

  function waAbrirChatDesdeAviso(jid) {
    const banner = $("#waMsgBanner");
    if (banner) banner.hidden = true;
    if (window.PA_RECIBIR && PA_RECIBIR.estaPausado && borrador && !PA_RECIBIR.estaPausado()) {
      PA_RECIBIR.pausar();
    }
    tab = "nuevo";
    LS.set("pa.tab", tab);
    waModoManual = false;
    if (jid) waSeleccionarChat(jid);
    else pintar();
  }

  function waMostrarBannerMensaje(jid, nombre, preview, tipo) {
    let el = $("#waMsgBanner");
    if (!el) {
      el = document.createElement("div");
      el.id = "waMsgBanner";
      el.className = "waMsgBanner";
      el.hidden = true;
      document.body.appendChild(el);
    }
    const ico = /ID de venta/i.test(preview || "") ? "🛒" : tipo === "image" ? "📷" : tipo === "audio" ? "🎤" : "💬";
    el.dataset.jid = jid || "";
    el.innerHTML = `
      <div class="waMsgBannerBody" data-wa="abrirBanner">
        <b>${ico} ${esc(nombre || "Cliente")}</b>
        <span>${esc(String(preview || "Nuevo mensaje").slice(0, 90))}</span>
      </div>
      <button type="button" class="btn brand waPillBtn" data-wa="abrirBanner">Abrir</button>
      <button type="button" class="x" data-wa="cerrarBanner" aria-label="Cerrar">×</button>`;
    el.hidden = false;
    clearTimeout(waBannerTimer);
    waBannerTimer = setTimeout(() => { el.hidden = true; }, 7500);
  }

  function waNotificarEntrante(jid, nombre, preview, tipo, claveUnica) {
    if (claveUnica) {
      if (waUltNotif.get(jid) === claveUnica) return;
      waUltNotif.set(jid, claveUnica);
      if (waUltNotif.size > 120) {
        const firstKey = waUltNotif.keys().next().value;
        if (firstKey !== undefined) waUltNotif.delete(firstKey);
      }
    }
    if (typeof avisar === "function") avisar();
    try { if (navigator.vibrate) navigator.vibrate([200, 80, 200]); } catch (_) {}
    waMostrarBannerMensaje(jid, nombre, preview, tipo);
    waNotificarMensajeSistema(jid, nombre, preview, tipo);
  }

  function waNotificarMensajeSistema(jid, nombre, preview, tipo) {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    if (waPushActivo && document.hidden) return;
    const titulo = /ID de venta/i.test(preview || "") ? `🛒 Nuevo pedido · ${nombre}`
      : tipo === "image" ? `📷 Capture recibido · ${nombre}`
      : `💬 ${nombre}`;
    const body = String(preview || "Nuevo mensaje.").slice(0, 140);
    const opts = {
      body,
      tag: `wa-${jid}`,
      renotify: true,
      vibrate: [220, 100, 220],
      icon: "./inicio-caja-192.png",
      badge: "./icono-192.png",
      data: { url: `./?modulo=nuevo&jid=${encodeURIComponent(jid)}`, jid },
    };
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then(reg => reg.showNotification(titulo, opts))
        .catch(() => {
          try { new Notification(titulo, { body, tag: `wa-${jid}`, icon: "./inicio-caja-192.png" }); } catch (_) {}
        });
    } else {
      try { new Notification(titulo, { body, tag: `wa-${jid}`, icon: "./inicio-caja-192.png" }); } catch (_) {}
    }
  }

  function waIniciarPoll() {
    if (waPollTimer || !waActivo()) return;
    waPollTimer = setInterval(() => {
      if (document.hidden || !waActivo()) return;
      waConectarStream();
      waCargarChats(true);
    }, 25000);
  }

  function waDetenerPoll() {
    if (waPollTimer) { clearInterval(waPollTimer); waPollTimer = 0; }
  }

  // ---------- 6. Comandos slash y envío ----------
  function waBuscarComandoExacto(raw) {
    const q = String(raw || "").trim().toLowerCase();
    if (!q.startsWith("/")) return null;
    return WA_COMANDOS.find(c => c.cmd === q || c.aliases.includes(q)) || null;
  }

  function waCoincidirComandos(raw) {
    const val = String(raw || "");
    if (!val.startsWith("/") && !waCmdForzado) return [];
    const q = val.trim().toLowerCase();
    if (q === "/" || (!q && waCmdForzado)) return WA_COMANDOS;
    return WA_COMANDOS.filter(c => {
      if (c.cmd.includes(q)) return true;
      if (c.aliases.some(a => a.includes(q))) return true;
      if (norm(c.etiqueta).includes(norm(q.slice(1)))) return true;
      return false;
    });
  }

  function waRenderPendBanco() {
    const box = $("#waPendBanco");
    if (!box) return;
    if (!waPendienteBanco) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    const dis = waEnviando ? " disabled" : "";
    const lblEnv = waEnviandoPago === waPendienteBanco.banco ? "Enviando QR…" : "Enviar QR";
    box.hidden = false;
    box.innerHTML = `
      <span class="waPendBancoTxt">🏦 ¿Enviar QR + datos de <b>${esc(waPendienteBanco.etiqueta)}</b>?</span>
      <div class="waPendBancoActs">
        <button type="button" class="btn brand waPillBtn" data-wa="confirmarBanco"${dis}>${lblEnv}</button>
        <button type="button" class="btn ghost waPillBtn" data-wa="cancelarBanco">Cancelar</button>
      </div>`;
  }

  function waRenderCmdMenu() {
    const menu = $("#waCmdMenu");
    const txt = $("#waTxt");
    const cmdBtn = $("#waCmdBtn");
    if (!menu || !txt) return;
    const lista = waCoincidirComandos(txt.value);
    const abierto = lista.length > 0 && (txt.value.startsWith("/") || waCmdForzado);
    if (cmdBtn) {
      cmdBtn.setAttribute("aria-expanded", String(abierto));
      cmdBtn.classList.toggle("on", abierto);
    }
    if (!abierto) {
      menu.hidden = true;
      menu.innerHTML = "";
      return;
    }
    if (waCmdIdx >= lista.length) waCmdIdx = 0;
    if (waCmdIdx < 0) waCmdIdx = lista.length - 1;
    menu.hidden = false;
    const html = [`<div class="waCmdHint">Toca una respuesta para escribirla antes de enviar</div>`];
    let ultGrupo = "";
    lista.forEach((c, idx) => {
      const grp = c.grupo || "";
      if (grp && grp !== ultGrupo) {
        html.push(`<div class="waCmdGrp">${esc(grp)}</div>`);
        ultGrupo = grp;
      }
      html.push(`<button type="button" class="waCmdItem${idx === waCmdIdx ? " on" : ""}" data-wa="ejCmd" data-cmd="${esc(c.cmd)}">
        <span class="waCmdTop"><b>${esc(c.cmd)}</b><small>${esc(c.etiqueta)}</small></span>
        <span class="waCmdDesc">${esc(c.desc)}</span>
      </button>`);
    });
    menu.innerHTML = html.join("");
  }

  function waEjecutarComando(cmd) {
    if (!cmd) return;
    const txt = $("#waTxt");
    waCmdForzado = false;
    waCmdIdx = 0;
    if (cmd.tipo === "banco") {
      if (txt && txt.value.trim().startsWith("/")) {
        txt.value = "";
        txt.style.height = "42px";
        if (waActivoJid) waDrafts.delete(waActivoJid);
      }
      waPendienteBanco = { banco: cmd.banco, etiqueta: cmd.etiqueta };
      waRenderCmdMenu();
      waRenderPendBanco();
      return;
    }
    waPendienteBanco = null;
    waRenderPendBanco();
    const activo = waChats.find(x => x.jid === waActivoJid) || null;
    const body = typeof cmd.texto === "function" ? cmd.texto(activo) : cmd.texto;
    if (txt) {
      txt.value = body;
      txt.style.height = "auto";
      txt.style.height = Math.min(110, Math.max(42, txt.scrollHeight)) + "px";
      if (waActivoJid) waDrafts.set(waActivoJid, body);
      txt.focus();
      try { txt.setSelectionRange(body.length, body.length); } catch (_) {}
    }
    waRenderCmdMenu();
  }

  async function waEnviarPagoBanco(bancoId, opts = {}) {
    const jid = waActivoJid;
    if (!jid || waEnviando) return;
    waEnviando = true;
    waEnviandoPago = bancoId;
    waActualizarComposerEstado();
    const ch = waChats.find(x => x.jid === jid);
    try {
      const res = await waFetch("/api/wa/enviar-pago", {
        method: "POST",
        body: JSON.stringify({
          jid,
          nombre: ch?.nombre || "",
          banco: bancoId,
          montoTexto: opts.montoTexto || "",
          pedidoId: opts.pedidoId || null,
        }),
      });
      if (Array.isArray(res?.mensajes)) {
        res.mensajes.forEach(m => waProcesarEvento({ tipo: "mensaje", jid, mensaje: m, fromMe: true }));
      }
      waBajarScroll(false);
      toast(bancoId === "venezuela" ? "Enviado Pago Móvil Venezuela + QR" : "Enviado Pago Móvil Bancamiga + QR");
    } catch (e) {
      toast(e.message);
    } finally {
      waEnviando = false;
      waEnviandoPago = "";
      waActualizarComposerEstado();
    }
  }

  async function waEnviar(textoOpcional) {
    const jid = waActivoJid;
    if (!jid || waEnviando) return;
    const txtEl = $("#waTxt");
    const msgRaw = String(textoOpcional ?? (txtEl ? txtEl.value : "")).trim();
    if (!msgRaw) return;

    const cmdExacto = waBuscarComandoExacto(msgRaw);
    if (cmdExacto) {
      waEjecutarComando(cmdExacto);
      return;
    }

    waEnviando = true;
    waActualizarComposerEstado();
    const ch = waChats.find(x => x.jid === jid);
    const usarInput = textoOpcional === undefined;
    const prev = txtEl ? txtEl.value : "";
    if (usarInput && txtEl) {
      txtEl.value = "";
      txtEl.style.height = "40px";
      waDrafts.delete(jid);
      waCmdForzado = false;
      waRenderCmdMenu();
    }
    try {
      const res = await waFetch("/api/wa/enviar", {
        method: "POST",
        body: JSON.stringify({ jid, nombre: ch?.nombre || "", texto: msgRaw }),
      });
      if (res?.mensaje) waProcesarEvento({ tipo: "mensaje", jid, mensaje: res.mensaje, fromMe: true });
      waBajarScroll(false);
    } catch (e) {
      if (usarInput && txtEl) {
        txtEl.value = prev;
        waDrafts.set(jid, prev);
      }
      toast(e.message);
    } finally {
      waEnviando = false;
      waActualizarComposerEstado();
    }
  }

  function waActualizarComposerEstado() {
    const sendBtn = $("#waBtnEnviar");
    if (sendBtn) sendBtn.disabled = waEnviando;
    const confBancoBtn = document.querySelector("#waPendBanco [data-wa='confirmarBanco']");
    if (confBancoBtn) {
      confBancoBtn.disabled = waEnviando;
      if (waPendienteBanco) {
        confBancoBtn.textContent = waEnviandoPago === waPendienteBanco.banco ? "Enviando QR…" : "Enviar QR";
      }
    }
  }

  async function waOcrMedia(mediaPath, esperadoBs = 0) {
    if (!mediaPath) return null;
    const hit = waOcrCache.get(mediaPath);
    if (hit && hit.datos) {
      const cmp = window.PA_RECIBIR ? PA_RECIBIR.compararPagoConPedido(hit.datos, esperadoBs) : null;
      return { ok: true, texto: hit.texto, datos: hit.datos, comparacion: cmp };
    }
    const res = await waFetch("/api/wa/ocr", {
      method: "POST",
      body: JSON.stringify({ mediaPath, esperadoBs: Number(esperadoBs) || 0 }),
    });
    if (res?.datos) {
      waOcrCache.set(mediaPath, { texto: res.texto || "", datos: res.datos });
    }
    return res;
  }

  function waVisorOcrHTML(res, esperadoBs) {
    if (!res || !res.datos) return "";
    const d = res.datos;
    const cmp = window.PA_RECIBIR ? PA_RECIBIR.compararPagoConPedido(d, esperadoBs) : res.comparacion;
    const m = cmp?.montoBs || d.montoBs;
    const dupHTML = window.PA_RECIBIR?.alertaRefRepetidaHTML ? PA_RECIBIR.alertaRefRepetidaHTML(d.ref, "") : "";
    let estadoHTML = "";
    if (cmp) {
      if (cmp.estado === "coincide") estadoHTML = `<div class="msg ok" style="margin:0">✅ Monto coincide exacto (${fbs(cmp.montoBs)})</div>`;
      else if (cmp.estado === "falta") estadoHTML = `<div class="msg bad" style="margin:0">❌ No coincide · Leyó ${fbs(cmp.montoBs)} y faltan ${fbs(Math.abs(cmp.diferenciaBs))}</div>`;
      else if (cmp.estado === "sobra") estadoHTML = `<div class="msg w" style="margin:0">⚠️ Pagó de más · Leyó ${fbs(cmp.montoBs)} (+${fbs(cmp.diferenciaBs)})</div>`;
      else if (cmp.estado === "sin_monto") estadoHTML = `<div class="msg w" style="margin:0">⚠️ No se detectó el monto — verifica en la imagen</div>`;
    }
    return `${dupHTML}${estadoHTML}<div class="visorOcrChips">
      <span class="visorOcrChip">Ref: ${d.ref ? esc(d.ref) : "—"}</span>
      <span class="visorOcrChip">Monto: ${m ? fbs(m) : "—"}</span>
      <span class="visorOcrChip">Banco: ${d.banco ? esc(d.banco) : "—"}</span>
    </div>`;
  }

  // ---------- 7. Estado de pedido y carga inteligente ----------
  const waEsCancelado = p => !!(p && (p.devuelto || p.estado === "devuelto"));
  let waDescartados = (() => {
    try {
      const raw = JSON.parse(localStorage.getItem("pa.wa.descartados") || "[]");
      return new Set(Array.isArray(raw) ? raw : []);
    } catch (_) { return new Set(); }
  })();
  function waGuardarDescartados() {
    try { localStorage.setItem("pa.wa.descartados", JSON.stringify([...waDescartados].slice(-200))); } catch (_) {}
  }
  function waMarcarDescartado(id) { if (!id) return; waDescartados.add(id); waGuardarDescartados(); waActualizarLista(); }
  function waDesmarcarDescartado(id) { if (!id || !waDescartados.has(id)) return; waDescartados.delete(id); waGuardarDescartados(); }

  function waDetectarEfectivoTexto(texto) {
    const raw = String(texto || "").trim();
    if (!raw || /ID de venta:\s*\S+/i.test(raw)) return null;
    const t = norm(raw);
    if (/\b(?:no\s+tengo\s+efectivo|sin\s+efectivo|pago\s*movil|transferencia)\b/i.test(t)) return null;
    if (/\b(?:punto(?:\s+de\s+venta)?|tarjeta|debito)\b/i.test(t) && !/\befectivo\b/i.test(t)) {
      return { forma: "Punto", etiqueta: "Punto de venta" };
    }
    const diceEfectivo = /\b(?:efectivo|cash|divisa|divisas|billete|billetes|dolar|dolares|en\s+fisico)\b/i.test(t) || /\$\s*en\s+efectivo/i.test(t);
    if (!diceEfectivo) return null;
    const enBs = /\b(?:bs|bolivares?|soberanos?|en\s+bs)\b/i.test(t) && !/(\$|dolar|dolares|divisa|divisas)/i.test(t);
    if (enBs) return { forma: "Efectivo Bs", etiqueta: "Efectivo Bs" };
    return { forma: "Efectivo $", etiqueta: "Efectivo $" };
  }

  function waEstadoPedidoChat(jid, msgsOpt) {
    const msgs = msgsOpt || waMsgs.get(jid) || [];
    let orderIdx = -1;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (msgs[i].direccion === "in" && /ID de venta:\s*\S+/i.test(msgs[i].texto || "")) {
        orderIdx = i;
        break;
      }
    }
    if (orderIdx < 0) return null;
    const orderMsg = msgs[orderIdx];
    const parsed = leerPedido(orderMsg.texto);
    if (!parsed || !parsed.items || !parsed.items.length) return null;
    const totUsd = totalDe(parsed);
    const t = tasaHoy();
    const totBs = t ? totUsd * t : 0;
    if (parsed.id && pedidos[parsed.id]) {
      const ped = pedidos[parsed.id];
      return { estado: waEsCancelado(ped) ? "cancelado" : "en_caja", pedido: ped, orderMsg, parsed, totUsd, totBs };
    }
    if (parsed.id && waDescartados.has(parsed.id)) {
      return { estado: "cancelado", descartado: true, orderMsg, parsed, totUsd, totBs };
    }
    const despues = msgs.slice(orderIdx + 1);
    let capIdx = -1;
    for (let i = despues.length - 1; i >= 0; i--) {
      if (despues[i].direccion === "in" && despues[i].tipo === "image" && despues[i].media_path) {
        capIdx = i;
        break;
      }
    }
    const capMsg = capIdx >= 0 ? despues[capIdx] : null;
    let efIdx = -1;
    let efObj = null;
    for (let i = despues.length - 1; i >= 0; i--) {
      const em = despues[i];
      if (em.direccion === "in" && em.tipo === "text" && em.texto) {
        const ef = waDetectarEfectivoTexto(em.texto);
        if (ef) { efIdx = i; efObj = ef; break; }
      }
    }
    const envioPago = despues.some(m => m.direccion === "out" && /Pago M[oó]vil|27853152/i.test(m.texto || ""));
    if (capMsg && !(efObj && efIdx > capIdx)) return { estado: "capture_recibido", orderMsg, parsed, capMsg, totUsd, totBs };

    if (window.PA_RECIBIR && PA_RECIBIR.extraerDatosPagoTexto) {
      const refMsgs = [...despues].reverse().filter(m => m.direccion === "in" && m.tipo === "text" && m.texto && !/ID de venta/i.test(m.texto));
      for (const rm of refMsgs) {
        const d = PA_RECIBIR.extraerDatosPagoTexto(rm.texto);
        if (d && d.ref) {
          return { estado: "ref_recibida", orderMsg, parsed, refMsg: rm, refDatos: d, totUsd, totBs };
        }
      }
    }

    if (efObj && efIdx > capIdx && capIdx >= 0) {
      return { estado: "cobrar_entrega", formaSugerida: efObj.forma, efectivoMsg: despues[efIdx], orderMsg, parsed, totUsd, totBs };
    }
    if (/(efectivo|punto)/i.test(parsed.pago || "")) {
      const formaSug = /efectivo \$/i.test(parsed.pago) ? "Efectivo $" : /efectivo/i.test(parsed.pago) ? "Efectivo Bs" : /punto/i.test(parsed.pago) ? "Punto" : "Efectivo $";
      return { estado: "cobrar_entrega", formaSugerida: formaSug, orderMsg, parsed, totUsd, totBs };
    }
    if (efObj) {
      return { estado: "cobrar_entrega", formaSugerida: efObj.forma, efectivoMsg: despues[efIdx], orderMsg, parsed, totUsd, totBs };
    }
    if (envioPago) return { estado: "esperando_pago", orderMsg, parsed, totUsd, totBs };
    return { estado: "falta_cobrar", orderMsg, parsed, totUsd, totBs };
  }

  function waEtiquetaChat(c) {
    const p = c.ultimo_pedido_id ? pedidos[c.ultimo_pedido_id] : null;
    if (p && !waEsCancelado(p)) {
      const txt = p.estado === "entregado" ? "Entregado" : p.estado === "listo" ? "Listo" : "En caja";
      return `<i class="waTag">${esc(txt)}</i> `;
    }
    const est = waMsgs.has(c.jid) ? waEstadoPedidoChat(c.jid, waMsgs.get(c.jid)) : null;
    if (est) {
      if (est.estado === "en_caja" && est.pedido) {
        const txt = est.pedido.estado === "entregado" ? "Entregado" : est.pedido.estado === "listo" ? "Listo" : "En caja";
        return `<i class="waTag">${esc(txt)}</i> `;
      }
      if (est.estado === "capture_recibido") return `<i class="waTag ok">Mandó capture</i> `;
      if (est.estado === "ref_recibida") return `<i class="waTag ok">Ref. ${esc(est.refDatos.ref)}</i> `;
      if (est.estado === "esperando_pago") return `<i class="waTag info">Esperando capture</i> `;
      if (est.estado === "falta_cobrar") return `<i class="waTag warn">Falta cobrar</i> `;
      if (est.estado === "cobrar_entrega") return `<i class="waTag warn">Por pasar</i> `;
      if (est.estado === "cancelado") return `<i class="waTag bad">Cancelado</i> `;
    }
    if (p && waEsCancelado(p)) {
      return `<i class="waTag bad">Cancelado</i> `;
    }
    if (/ID de venta/i.test(c.ultimo_mensaje || "")) {
      return `<i class="waTag warn">Pedido nuevo</i> `;
    }
    return "";
  }

  async function waUsarCaptureInteligente(img) {
    if (!img || !waActivoJid) return;
    if (borrador) {
      if (borrador.waJid && borrador.waJid !== waActivoJid) {
        toast("Tienes un borrador pausado de otro chat. Termínalo o descártalo primero.");
        return;
      }
      let cached = waMediaCache.get(img);
      if (!cached || cached === "loading" || cached === "err") cached = await waCargarMedia(img, true);
      if (cached && cached !== "loading" && cached !== "err") {
        const blobUrl = URL.createObjectURL(await (await fetch(cached)).blob());
        capturas.push(blobUrl);
        if (window.PA_RECIBIR && PA_RECIBIR.registrarCapturaMeta) {
          const ocrHit = waOcrCache.get(img);
          PA_RECIBIR.registrarCapturaMeta(blobUrl, {
            mediaPath: img,
            ocr: ocrHit ? { cargando: false, texto: ocrHit.texto, datos: ocrHit.datos } : null,
          });
        }
        if (borrador.modo !== "devolver" && !(borrador.pagos || []).some(y => y.forma === "Pago móvil")) {
          const pg = pagoNuevo("Pago móvil", totalDe(borrador.pedido));
          const unico = borrador.pagos?.length === 1 ? borrador.pagos[0] : null;
          if (unico && !unico._editado) borrador.pagos = [pg];
          else borrador.pagos.push(pg);
          guardarBorrador();
        }
        if (window.PA_RECIBIR) PA_RECIBIR.reanudar();
        else pintar();
      }
      return;
    }
    const est = waEstadoPedidoChat(waActivoJid);
    if (est && est.estado !== "en_caja" && est.estado !== "cancelado" && est.orderMsg) {
      await waCargarPedidoDeChat(est.orderMsg.texto, waActivoJid, img);
    } else {
      await waCargarPedidoDeChat("", waActivoJid, img);
    }
  }

  async function waCargarPedidoDeChat(textoPedido, jid, mediaExtra, datosTextoPago, formaForzada) {
    const ch = waChats.find(x => x.jid === jid);
    const msgs = waMsgs.get(jid) || [];
    capturas.forEach(u => u.startsWith("blob:") && URL.revokeObjectURL(u));
    capturas = [];

    const esFisico = !mediaExtra && (
      Boolean(formaForzada && /(efectivo|punto)/i.test(formaForzada))
      || (!formaForzada && Boolean(textoPedido && /Forma de pago:\s*[^\n]*(?:efectivo|punto)/i.test(textoPedido)))
    );
    const imgs = mediaExtra
      ? [mediaExtra]
      : (datosTextoPago || esFisico
        ? []
        : msgs.filter(m => m.direccion === "in" && m.tipo === "image" && m.media_path).slice(-2).map(m => m.media_path));
    for (const img of imgs) {
      let cached = waMediaCache.get(img);
      if (!cached || cached === "loading" || cached === "err") cached = await waCargarMedia(img, true);
      if (cached && cached !== "loading" && cached !== "err") {
        try {
          const blob = await (await fetch(cached)).blob();
          const blobUrl = URL.createObjectURL(blob);
          capturas.push(blobUrl);
          if (window.PA_RECIBIR && PA_RECIBIR.registrarCapturaMeta) {
            const ocrHit = waOcrCache.get(img);
            PA_RECIBIR.registrarCapturaMeta(blobUrl, {
              mediaPath: img,
              ocr: ocrHit ? { cargando: false, texto: ocrHit.texto, datos: ocrHit.datos } : null,
            });
          }
        } catch (_) {}
      }
    }

    const orderIdxLoc = [...msgs].reverse().findIndex(m => m.direccion === "in" && /ID de venta:\s*\S+/i.test(m.texto || ""));
    const orderPosLoc = orderIdxLoc >= 0 ? (msgs.length - 1 - orderIdxLoc) : -1;
    const hoyLoc = ahoraCaracas().fecha;
    const msgsParaLoc = orderPosLoc >= 0 ? msgs.slice(orderPosLoc) : msgs.filter(m => m.creado && new Intl.DateTimeFormat("en-CA", { timeZone: "America/Caracas", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(m.creado)) === hoyLoc);
    const locMsg = [...msgsParaLoc].reverse().find(m => m.ubicacion && Number.isFinite(+m.ubicacion.lat));

    if (textoPedido && /ID de venta/i.test(textoPedido)) {
      leerTexto(textoPedido);
      if (borrador && borrador.pedido) {
        if (!borrador.pedido.telefono && ch) borrador.pedido.telefono = waTelCorto(ch.telefono);
        if (!borrador.pedido.cliente && ch?.nombre) borrador.pedido.cliente = ch.nombre;
        const delivPrev = borrador.pedido.delivery || 0;
        if (borrador.pedido.entrega !== "Delivery") {
          borrador.pedido.delivery = 0;
        } else if (locMsg && !borrador.pedido.ubicacion) {
          const { lat, lng } = locMsg.ubicacion;
          borrador.pedido.ubicacion = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
          if (!borrador.pedido.delivery) borrador.pedido.delivery = waDeliveryDeKm(waKmLocal(lat, lng));
        }
        if ((borrador.pedido.delivery || 0) !== delivPrev && borrador.modo === "nuevo" && borrador.pagos?.length === 1 && !borrador.pagos[0]._editado && !borrador.pagos[0]._bsEditado) {
          const pgUpd = pagoNuevo(borrador.pagos[0].forma, totalDe(borrador.pedido));
          pgUpd.cobrado = borrador.pagos[0].cobrado;
          borrador.pagos = [pgUpd];
        }
        borrador.waJid = jid;
        if (formaForzada) {
          const pg = pagoNuevo(formaForzada, totalDe(borrador.pedido));
          if (formaForzada === "Efectivo $" || formaForzada === "Efectivo Bs" || formaForzada === "Punto") {
            pg.cobrado = borrador.pedido.entrega === "Mostrador";
          }
          borrador.pagos = [pg];
          borrador.pedido.pago = formaForzada;
        }
        if (datosTextoPago) borrador.datosTextoPago = datosTextoPago;
        guardarBorrador();
        pintar();
        if (datosTextoPago?.datos && window.PA_RECIBIR?.aplicarDatosPago) {
          PA_RECIBIR.aplicarDatosPago(datosTextoPago.datos, { forzar: true });
        }
      }
      return;
    }

    const p = pedidoVacio("enlace");
    p.cliente = ch?.nombre || "";
    p.telefono = ch ? waTelCorto(ch.telefono) : "";
    p.entrega = "Delivery";
    if (locMsg) {
      const { lat, lng } = locMsg.ubicacion;
      p.ubicacion = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
      p.delivery = waDeliveryDeKm(waKmLocal(lat, lng));
      if (locMsg.ubicacion.address) p.direccion = locMsg.ubicacion.address;
    }
    abrirBorrador(p, "nuevo", formaForzada ? { forma: formaForzada } : {});
    if (borrador) {
      borrador.waJid = jid;
      if (datosTextoPago) borrador.datosTextoPago = datosTextoPago;
      guardarBorrador();
      pintar();
      if (datosTextoPago?.datos && window.PA_RECIBIR?.aplicarDatosPago) {
        PA_RECIBIR.aplicarDatosPago(datosTextoPago.datos, { forzar: true });
      }
    }
  }

  // ---------- 8. Renderizado quirúrgico del DOM ----------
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

  function waEsPorCobrarChat(c) {
    const p = c.ultimo_pedido_id ? pedidos[c.ultimo_pedido_id] : null;
    if (p && !waEsCancelado(p)) return false;
    const est = waMsgs.has(c.jid) ? waEstadoPedidoChat(c.jid, waMsgs.get(c.jid)) : null;
    if (est && (est.estado === "en_caja" || est.estado === "cancelado")) return false;
    if (p && waEsCancelado(p) && !est) return false;
    return !!est || /ID de venta/i.test(c.ultimo_mensaje || "");
  }

  function waConteosFiltros() {
    return {
      noleidos: waChats.filter(c => +c.no_leidos > 0).length,
      porcobrar: waChats.filter(waEsPorCobrarChat).length,
    };
  }

  function waListaFiltrada() {
    const q = norm(waBuscar);
    return waChats.filter(c => {
      if (waFiltro === "noleidos" && !(+c.no_leidos > 0)) return false;
      if (waFiltro === "porcobrar" && !waEsPorCobrarChat(c)) return false;
      if (waFiltro === "pedidos" && !c.ultimo_pedido_id && !/ID de venta/i.test(c.ultimo_mensaje || "")) return false;
      if (!q) return true;
      return norm(`${c.nombre} ${c.telefono} ${waTelCorto(c.telefono)} ${c.ultimo_mensaje} ${c.ultimo_pedido_id || ""}`).includes(q);
    });
  }

  function waListaItemsHTML() {
    const lista = waListaFiltrada();
    if (!lista.length) {
      return `<div class="waVacioLista"><p class="note">${waCfg.estado === "open" ? "No hay chats todavía. Cuando te escriban por WhatsApp aparecerán aquí en tiempo real." : "Conecta tu WhatsApp Business en <b>Ajustes › WhatsApp Web</b> escaneando el QR."}</p>${esAdmin() && waCfg.estado !== "open" ? `<button class="btn brand" data-wa="irQr">Conectar WhatsApp (QR)</button>` : ""}</div>`;
    }
    return lista.map(c => {
      const nom = c.nombre || waTelCorto(c.telefono) || "Cliente";
      const sinLeer = +c.no_leidos > 0;
      return `<button class="waChatItem${c.jid === waActivoJid ? " on" : ""}${sinLeer ? " unread" : ""}" data-wa="abrir" data-jid="${esc(c.jid)}">
        ${waAvatarHTML(c)}
        <span class="waChatMid">
          <b><span>${esc(nom)}</span><small>${esc(waHora(c.ultimo_at))}</small></b>
          <span class="waPrev">${waEtiquetaChat(c)}${esc(c.ultimo_mensaje || "Sin mensajes")}</span>
        </span>
        ${sinLeer ? `<span class="waBadge">${+c.no_leidos}</span>` : ""}
      </button>`;
    }).join("");
  }

  function waPedCardHTML(m, parsed, estChat) {
    const ya = parsed?.id && pedidos[parsed.id];
    const totUsd = totalDe(parsed);
    const t = tasaHoy();
    const totBs = t ? totUsd * t : 0;
    const totLinea = `${fmt(totUsd)}${totBs ? ` · ${fbs(totBs)}` : ""}`;

    if (ya && waEsCancelado(ya)) {
      return `<div class="waPedCard bad">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")}</b><span>${esc(totLinea)}</span></div>
        <span class="waPedSub bad">❌ Pedido cancelado (no está en Caja)</span>
      </div>`;
    }

    if (ya) {
      return `<div class="waPedCard ok">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")}</b><span>${esc(totLinea)}</span></div>
        <button class="btn ghost" data-wa="verPed" data-id="${esc(parsed.id)}">✓ Ya está en Caja · Ver / Cambiar</button>
      </div>`;
    }

    if (parsed?.id && waDescartados.has(parsed.id)) {
      return `<div class="waPedCard bad">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")}</b><span>${esc(totLinea)}</span></div>
        <span class="waPedSub bad">❌ Pedido descartado</span>
        <button class="btn link waPedLink" data-wa="cargarMsg" data-mid="${m.id}">Reabrir en Caja →</button>
      </div>`;
    }

    const esUltimo = estChat && estChat.orderMsg && estChat.orderMsg.id === m.id;
    const estado = esUltimo ? estChat.estado : (/(efectivo|punto)/i.test(parsed.pago || "") ? "cobrar_entrega" : "falta_cobrar");

    if (estado === "capture_recibido") {
      return `<div class="waPedCard ok">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")} (${parsed.items.length} ítem${parsed.items.length > 1 ? "s" : ""})</b><b>${esc(totLinea)}</b></div>
        <span class="waPedSub ok">🟢 El cliente ya mandó capture</span>
        <button class="btn brand" data-wa="usarCap" data-img="${esc(estChat.capMsg.media_path)}">✅ Validar pago y pasar a Caja</button>
      </div>`;
    }

    if (estado === "ref_recibida") {
      const d = estChat.refDatos || {};
      const cmp = window.PA_RECIBIR?.compararPagoConPedido ? PA_RECIBIR.compararPagoConPedido(d, totBs) : null;
      const cmpTxt = cmp && cmp.montoBs
        ? (cmp.estado === "coincide" ? ` · ${fbs(cmp.montoBs)} ✅` : cmp.estado === "falta" ? ` · ${fbs(cmp.montoBs)} (faltan ${fbs(Math.abs(cmp.diferenciaBs))})` : ` · ${fbs(cmp.montoBs)}`)
        : "";
      return `<div class="waPedCard ok">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")} (${parsed.items.length} ítem${parsed.items.length > 1 ? "s" : ""})</b><b>${esc(totLinea)}</b></div>
        <span class="waPedSub ok">🟢 Ref. recibida: ${esc(d.ref)}${d.banco ? ` · ${esc(d.banco)}` : ""}${esc(cmpTxt)}</span>
        <button class="btn brand" data-wa="usarRef" data-mid="${estChat.refMsg.id}">✅ Confirmar pago (Ref. ${esc(d.ref)})</button>
      </div>`;
    }

    if (estado === "cobrar_entrega") {
      const forma = (esUltimo && estChat.formaSugerida) || (/efectivo \$/i.test(parsed.pago || "") ? "Efectivo $" : /efectivo/i.test(parsed.pago || "") ? "Efectivo Bs" : /punto/i.test(parsed.pago || "") ? "Punto" : "Efectivo $");
      return `<div class="waPedCard">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")} (${parsed.items.length} ítem${parsed.items.length > 1 ? "s" : ""})</b><b>${esc(totLinea)}</b></div>
        <span class="waPedSub">💵 ${esc(forma)} · cobra al entregar</span>
        <button class="btn brand" data-wa="usarEfectivo" data-mid="${m.id}" data-forma="${esc(forma)}">💵 Pasar a Caja (${esc(forma)})</button>
      </div>`;
    }

    if (estado === "esperando_pago") {
      return `<div class="waPedCard info">
        <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")} (${parsed.items.length} ítem${parsed.items.length > 1 ? "s" : ""})</b><b>${esc(totLinea)}</b></div>
        <span class="waPedSub info">⏳ Datos enviados · esperando capture del cliente</span>
        <div class="waPedGrid">
          <button class="btn ghost waMini" data-wa="cobrarPedido" data-banco="venezuela" data-mid="${m.id}">↻ Venezuela</button>
          <button class="btn ghost waMini" data-wa="cobrarPedido" data-banco="bancamiga" data-mid="${m.id}">↻ Bancamiga</button>
        </div>
        <div class="waPedLinks">
          <button class="btn link waPedLink" data-wa="cargarMsg" data-mid="${m.id}">Pasar sin capture →</button>
          <button class="btn link waPedLink" data-wa="usarEfectivo" data-mid="${m.id}" data-forma="Efectivo $">💵 Efectivo $</button>
        </div>
      </div>`;
    }

    return `<div class="waPedCard">
      <div class="waPedTop"><b>Pedido · ${esc(parsed.id || "Web")} (${parsed.items.length} ítem${parsed.items.length > 1 ? "s" : ""})</b><b>${esc(totLinea)}</b></div>
      <span class="waPedSub">Paso 1 · Envíale el QR y el monto al cliente:</span>
      <div class="waPedGrid">
        <button class="btn brand" data-wa="cobrarPedido" data-banco="venezuela" data-mid="${m.id}">🏦 Cobrar Venezuela</button>
        <button class="btn brand" data-wa="cobrarPedido" data-banco="bancamiga" data-mid="${m.id}">🏦 Cobrar Bancamiga</button>
      </div>
      <div class="waPedLinks">
        <button class="btn link waPedLink" data-wa="cargarMsg" data-mid="${m.id}">Ya pagó →</button>
        <button class="btn link waPedLink" data-wa="usarEfectivo" data-mid="${m.id}" data-forma="Efectivo $">💵 Efectivo $</button>
        <button class="btn link waPedLink" data-wa="usarEfectivo" data-mid="${m.id}" data-forma="Efectivo Bs">Efectivo Bs</button>
      </div>
    </div>`;
  }

  function waBurbujasHTML(msgs) {
    if (!msgs.length) return `<p class="note" style="text-align:center;margin-top:24px">Sin mensajes todavía en este chat.</p>`;
    const estChat = waEstadoPedidoChat(waActivoJid, msgs);
    const hayPendiente = !!(estChat && estChat.estado !== "en_caja" && estChat.estado !== "cancelado");
    let ultFecha = "";
    return msgs.map(m => {
      const fClave = waFechaClave(m.creado);
      const sepHTML = fClave && fClave !== ultFecha
        ? `<div class="waDateSep"><span>${esc(waFechaEtiqueta(m.creado))}</span></div>`
        : "";
      if (fClave) ultFecha = fClave;
      const esPed = m.direccion === "in" && /ID de venta:\s*\S+/i.test(m.texto || "");
      const parsed = esPed ? leerPedido(m.texto) : null;
      const mUrl = m.media_path ? waMediaCache.get(m.media_path) : "";
      if (m.media_path && !mUrl) setTimeout(() => waCargarMedia(m.media_path), 0);
      let mediaHTML = "";
      if (m.tipo === "image" && m.media_path) {
        const src = mUrl && mUrl !== "loading" && mUrl !== "err" ? mUrl : "";
        const waitEl = src ? "" : mUrl === "err"
          ? `<button class="btn ghost" data-wa-wait="${esc(m.media_path)}" data-wa="reintentarImg" data-img="${esc(m.media_path)}">No cargó · Reintentar</button>`
          : `<span class="note" data-wa-wait="${esc(m.media_path)}">Cargando imagen…</span>`;
        const btnTxt = hayPendiente
          ? (estChat.estado === "cobrar_entrega" ? "Usar como capture (Pago móvil)" : "Validar pago con este capture")
          : "Usar como capture";
        mediaHTML = `<div class="waImgWrap">${waitEl}<img data-wa-img="${esc(m.media_path)}" src="${esc(src)}" alt="Imagen"${src ? "" : " hidden"} data-wa="zoom" data-dir="${esc(m.direccion)}" data-img="${esc(m.media_path)}">${m.direccion === "in" ? `<button class="waUseBtn" data-wa="usarCap" data-img="${esc(m.media_path)}">${btnTxt}</button>` : ""}</div>`;
      } else if (m.tipo === "audio" && m.media_path) {
        const src = mUrl && mUrl !== "loading" && mUrl !== "err" ? mUrl : "";
        mediaHTML = `<audio controls data-wa-aud="${esc(m.media_path)}" src="${esc(src)}"${src ? "" : " hidden"}></audio>`;
      }
      let locHTML = "";
      if (m.ubicacion && Number.isFinite(+m.ubicacion.lat)) {
        const { lat, lng } = m.ubicacion;
        const km = waKmLocal(lat, lng), env = waDeliveryDeKm(km);
        const maps = `https://maps.google.com/?q=${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
        locHTML = `<div class="waLoc"><a href="${esc(maps)}" target="_blank" rel="noopener">Ver ubicación en mapa ↗</a>${km != null ? `<small>A ~${km.toFixed(1).replace(".", ",")} km · envío sugerido ${fmt(env)}</small>` : ""}</div>`;
      }
      const ack = m.direccion === "out" ? `<i class="waAck${m.estado === "read" ? " leido" : ""}">${m.estado === "delivered" || m.estado === "read" ? "✓✓" : "✓"}</i>` : "";
      const delMsgBtn = typeof esAdmin === "function" && esAdmin() && m.id
        ? `<button type="button" class="waDelMsgBtn" data-wa="borrarMsg" data-mid="${m.id}" data-dir="${esc(m.direccion)}" title="${m.direccion === "out" ? "Borrar para todos en WhatsApp" : "Borrar mensaje de Caja"}" aria-label="Borrar mensaje">${waIco("basura")}</button>`
        : "";
      const pedCard = parsed && parsed.items.length ? waPedCardHTML(m, parsed, estChat) : "";
      let refBtn = "";
      if (hayPendiente && m.direccion === "in" && m.tipo === "text" && !esPed && m.texto) {
        if (window.PA_RECIBIR?.extraerDatosPagoTexto) {
          const dRef = PA_RECIBIR.extraerDatosPagoTexto(m.texto);
          if (dRef && dRef.ref) {
            refBtn = `<button class="waUseBtn ok" data-wa="usarRef" data-mid="${m.id}">Confirmar pago · Ref. ${esc(dRef.ref)}${dRef.montoBs ? ` (${fbs(dRef.montoBs)})` : ""}</button>`;
          }
        }
        if (!refBtn) {
          const dEf = waDetectarEfectivoTexto(m.texto);
          if (dEf) {
            refBtn = `<button class="waUseBtn" data-wa="usarEfectivo" data-mid="${estChat.orderMsg ? estChat.orderMsg.id : m.id}" data-forma="${esc(dEf.forma)}">Cargar pedido en ${esc(dEf.etiqueta)}</button>`;
          }
        }
      }
      return `${sepHTML}<div class="waRow ${m.direccion}">
        <div class="waBubble">
          ${mediaHTML}${locHTML}
          ${m.texto ? `<div class="waMsgTxt">${esc(m.texto)}</div>` : ""}
          ${pedCard}${refBtn}
          <div class="waMeta">${delMsgBtn}<span>${esc(waHoraCorta(m.creado))}</span>${ack}</div>
        </div>
      </div>`;
    }).join("");
  }

  function waChatHeaderHTML(activo) {
    const nom = activo.nombre || waTelCorto(activo.telefono);
    const tel = waTelCorto(activo.telefono);
    const pedReg = activo.ultimo_pedido_id ? pedidos[activo.ultimo_pedido_id] : null;
    const pedActivo = pedReg && !waEsCancelado(pedReg) ? pedReg : null;
    const pedCancelado = pedReg && waEsCancelado(pedReg) ? pedReg : null;
    const mov = !waEsPantallaAncha();
    return `
      <div class="waChatWho">
        ${mov ? `<button class="btn ghost waBack" data-wa="volverLista" aria-label="Volver a chats">‹</button>` : ""}
        ${waAvatarHTML(activo)}
        <div class="waWhoTxt"><b>${esc(nom)}</b><small><a href="tel:${esc(tel)}">${esc(tel)}</a>${pedActivo ? ` · #${esc(pedActivo.id)} (${esc(pedActivo.estado)})` : pedCancelado ? ` · #${esc(pedCancelado.id)} (cancelado)` : ""}</small></div>
      </div>
      <div class="waChatBtns">
        ${pedActivo ? `<button class="btn ghost waPillBtn" data-wa="verPed" data-id="${esc(pedActivo.id)}">Ver</button>` : ""}
        <button class="btn brand waPillBtn" data-wa="armarPed">+ Pedido</button>
        ${typeof esAdmin === "function" && esAdmin() ? `<button type="button" class="waDelBtn" data-wa="borrarChat" data-jid="${esc(activo.jid)}" title="Borrar chat (solo Administración)" aria-label="Borrar chat">${waIco("basura")}</button>` : ""}
      </div>`;
  }

  function waChatPaneHTML(activo) {
    if (!activo) {
      return `<div class="waEmptyCard"><div class="waEmptyIco">${waIco("chat")}</div><h3>WhatsApp · Pa'l Antojo</h3><p class="note">Selecciona un chat.</p></div>`;
    }
    const msgs = waMsgs.has(activo.jid) ? (waMsgs.get(activo.jid) || []) : null;
    const draft = waDrafts.get(activo.jid) || "";
    const dis = waEnviando ? " disabled" : "";
    return `
      <header class="waChatHdr" id="waChatHdr">${waChatHeaderHTML(activo)}</header>
      <div class="waMsgsWrap">
        <div class="waMsgsScroll" id="waMsgsScroll">${msgs ? waBurbujasHTML(msgs) : `<p class="note" style="text-align:center;margin-top:24px">Cargando conversación…</p>`}</div>
        <button type="button" class="waNuevosBtn" id="waNuevosBtn" data-wa="bajarScroll" hidden>↓ Mensajes nuevos</button>
      </div>
      <footer class="waCompose">
        <div class="waCmdMenu" id="waCmdMenu" hidden></div>
        <div class="waPendBanco" id="waPendBanco" hidden></div>
        <div class="waInputRow">
          <button type="button" class="btn ghost waCmdBtn" data-wa="abrirCmds" id="waCmdBtn" title="Respuestas rápidas y Pago Móvil" aria-label="Respuestas rápidas" aria-expanded="false">${waIco("rayo")}</button>
          <textarea id="waTxt" rows="1" placeholder="Escribe un mensaje…">${esc(draft)}</textarea>
          <button type="button" class="btn brand waSendBtn" data-wa="enviar" id="waBtnEnviar" aria-label="Enviar"${dis}>${waIco("enviar")}</button>
        </div>
      </footer>`;
  }

  function waActualizarLista() {
    const slotEstado = $("#waEstadoSlot");
    if (slotEstado) slotEstado.innerHTML = waEstadoChip();
    const cnt = waConteosFiltros();
    const lbls = {
      todos: "Todos",
      noleidos: cnt.noleidos ? `Sin leer (${cnt.noleidos})` : "Sin leer",
      porcobrar: cnt.porcobrar ? `Por cobrar (${cnt.porcobrar})` : "Por cobrar",
      pedidos: "Con pedido",
    };
    document.querySelectorAll("[data-wa='filtro']").forEach(btn => {
      const k = btn.dataset.k;
      btn.setAttribute("aria-pressed", k === waFiltro ? "true" : "false");
      if (lbls[k]) btn.textContent = lbls[k];
    });
    const scroll = $("#waChatsScroll");
    if (!scroll) return;
    const prevTop = scroll.scrollTop;
    scroll.innerHTML = waListaItemsHTML();
    scroll.scrollTop = prevTop;
  }

  function waActualizarChat(opts = {}) {
    const wrap = $("#waWrap");
    const listaEl = $("#waLista");
    const pane = $("#waChatPane");
    if (!wrap || !pane || !listaEl) return;

    const activo = waChats.find(c => c.jid === waActivoJid) || null;
    const esMovil = !waEsPantallaAncha();
    const ocultarLista = esMovil && Boolean(activo);
    const ocultarPane = esMovil && !activo;
    listaEl.classList.toggle("oculta", ocultarLista);
    pane.className = activo ? `waChat${ocultarPane ? " oculta" : ""}` : `waPanelVacio${ocultarPane ? " oculta" : ""}`;

    if (opts.soloHeader && activo) {
      const hdr = $("#waChatHdr");
      if (hdr) hdr.innerHTML = waChatHeaderHTML(activo);
      return;
    }

    if (opts.soloMensajes && activo) {
      const msgsScroll = $("#waMsgsScroll");
      if (msgsScroll) {
        const prevTop = msgsScroll.scrollTop;
        const msgs = waMsgs.get(activo.jid) || [];
        msgsScroll.innerHTML = waBurbujasHTML(msgs);
        if (opts.forzarAbajo) waBajarScroll(true);
        else if (opts.mantenerScroll) msgsScroll.scrollTop = prevTop;
        const hdr = $("#waChatHdr");
        if (hdr) hdr.innerHTML = waChatHeaderHTML(activo);
        return;
      }
    }

    pane.innerHTML = waChatPaneHTML(activo);
    if (activo && (opts.forzarAbajo || opts.cambioChat)) waBajarScroll(true);
    waRenderCmdMenu();
    waRenderPendBanco();
  }

  let waDescartarArmado = false;
  let waDescartarTimer = null;

  function waBorradorBarHTML() {
    const rec = window.PA_RECIBIR;
    if (!rec || !rec.estaPausado()) return "";
    const res = rec.resumenBorrador();
    if (!res) return "";
    return `<div class="waBorradorBar" id="waBorradorBar">
      <span>📝 Tienes un pedido abierto <b>#${esc(res.id)}</b>${res.cliente ? ` · ${esc(res.cliente)}` : ""} (${res.items} ítem${res.items === 1 ? "" : "s"})</span>
      <div class="waBorradorActs">
        <button type="button" class="btn brand waPillBtn" data-wa="reanudarBorrador">Continuar pedido →</button>
        <button type="button" class="btn ghost waPillBtn waBarDescartar${waDescartarArmado ? " confirmar" : ""}" data-wa="descartarBorrador">${waDescartarArmado ? "Confirmar descartar" : "Descartar"}</button>
      </div>
    </div>`;
  }

  function waRenderRecibir() {
    if (!waCargado && !waCargando) setTimeout(() => { waCargarChats(true); waConectarStream(); waActivarPush(true); waIniciarPoll(); }, 0);
    if (waModoManual) {
      return `
        ${waBorradorBarHTML()}
        <div class="acts" style="margin-bottom:10px">
          <button class="btn brand" data-wa="modo" data-k="chats">← Volver a WhatsApp Web</button>
        </div>
        <section class="drop" id="drop">
          <h2>Pegar pedido manual</h2>
          <label for="pegar">Mensaje del pedido</label>
          <textarea id="pegar" rows="5" placeholder="Pega aquí el mensaje que llegó por WhatsApp (empieza con 'ID de venta')"></textarea>
          <div class="acts"><button class="btn brand big" data-a="leer">Leer pedido</button></div>
        </section>`;
    }

    const activo = waChats.find(c => c.jid === waActivoJid) || null;
    const esMovil = !waEsPantallaAncha();
    const ocultarLista = esMovil && Boolean(activo);
    const ocultarPane = esMovil && !activo;
    const cnt = waConteosFiltros();
    const fLbls = [
      ["todos", "Todos"],
      ["noleidos", cnt.noleidos ? `Sin leer (${cnt.noleidos})` : "Sin leer"],
      ["porcobrar", cnt.porcobrar ? `Por cobrar (${cnt.porcobrar})` : "Por cobrar"],
      ["pedidos", "Con pedido"],
    ];

    const listaHTML = `
      <aside class="waLista${ocultarLista ? " oculta" : ""}" id="waLista">
        <div class="waTopBar">
          <div class="waTopTit">
            <div style="display:flex;align-items:center;gap:8px"><b>WhatsApp</b><span id="waEstadoSlot">${waEstadoChip()}</span></div>
            <div style="display:flex;align-items:center;gap:6px">
              <button type="button" class="btn ghost waIcoBtn" data-wa="refrescar" title="Actualizar chats" aria-label="Actualizar chats">${waIco("recargar")}</button>
              <button type="button" class="btn ghost waPillBtn" data-wa="modo" data-k="manual" title="Pegar pedido manual">Manual</button>
            </div>
          </div>
          ${!tasaHoy() ? `<div class="waWarnStrip">Falta la tasa del día arriba para revisar Bs.</div>` : ""}
          ${typeof Notification !== "undefined" && !waPushActivo && !waPushAvisoOculto && Notification.permission !== "denied" ? `<div class="waPushStrip" id="waPushStrip"><span>Activa avisos para enterarte al instante cuando escriban</span><div style="display:flex;gap:4px;align-items:center"><button type="button" class="btn brand waPillBtn" data-wa="activarPush">Activar</button><button type="button" class="x" data-wa="ocultarPushAviso" aria-label="Ocultar">×</button></div></div>` : ""}
          <div class="waBuscarWrap">
            <span class="waBuscarIco">${waIco("lupa")}</span>
            <input type="search" id="waBuscar" value="${esc(waBuscar)}" placeholder="Buscar cliente o teléfono…" autocomplete="off">
            <button type="button" class="waBuscarClr" id="waBuscarClr" data-wa="limpiarBuscar" aria-label="Limpiar búsqueda"${waBuscar ? "" : " hidden"}>×</button>
          </div>
          <div class="waFiltros">
            ${fLbls.map(([k, l]) =>
              `<button type="button" data-wa="filtro" data-k="${k}" aria-pressed="${waFiltro === k}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="waChatsScroll" id="waChatsScroll">${waListaItemsHTML()}</div>
      </aside>`;

    const paneCls = activo ? `waChat${ocultarPane ? " oculta" : ""}` : `waPanelVacio${ocultarPane ? " oculta" : ""}`;
    setTimeout(() => { if (activo) waBajarScroll(true); }, 0);
    return `<div class="waShell">${waBorradorBarHTML()}<div class="waWrap" id="waWrap">${listaHTML}<section class="${paneCls}" id="waChatPane">${waChatPaneHTML(activo)}</section></div></div>`;
  }

  // ---------- 9. Ajustes de WhatsApp y QRs bancarios ----------
  function waBancosTarjetasHTML() {
    if (!waBancos.length) return `<p class="note">Cargando datos de Pago Móvil…</p>`;
    return `<div class="waBancosGrid">${waBancos.map(b => {
      const mUrl = b.mediaPath ? waMediaCache.get(b.mediaPath) : "";
      if (b.mediaPath && !mUrl) setTimeout(() => waCargarMedia(b.mediaPath), 0);
      const src = mUrl && mUrl !== "loading" && mUrl !== "err" ? mUrl : "";
      return `<div class="waBancoCard">
        <div class="waBancoInfo">
          <div class="oh"><b>${esc(b.nombre)} (${esc(b.codigo)})</b><span class="pill ${b.personalizado || b.oficial ? "g" : ""}">${b.personalizado ? "QR personalizado" : b.oficial ? "QR oficial" : "QR automático"}</span></div>
          <code>${esc(b.linea)}</code>
          <small class="note">Comando: <b>/${esc(b.id)}</b>${b.id === "venezuela" ? " · /bdv · /0102" : " · /ba · /0172"}</small>
        </div>
        <div class="waBancoQr">
          ${b.mediaPath ? `<img data-wa-img="${esc(b.mediaPath)}" src="${esc(src)}"${src ? "" : " hidden"} alt="QR ${esc(b.nombre)}" class="waBancoImg">` : `<span class="note">Sin QR</span>`}
          <div class="acts">
            <label class="btn ghost waPillBtn subir">${waIco("camara")} Subir QR<input type="file" accept="image/png,image/jpeg,image/webp" data-wa-qr-banco="${esc(b.id)}"></label>
            ${b.personalizado ? `<button type="button" class="btn link" data-wa="resetBancoQr" data-banco="${esc(b.id)}">Restaurar oficial</button>` : ""}
          </div>
        </div>
      </div>`;
    }).join("")}</div>`;
  }

  function waAjustesHTML() {
    if (!waActivo() || !esAdmin()) return "";
    if (!waBancosCargado && !waBancosCargando) setTimeout(() => waCargarBancos(false), 0);
    return `<section class="card"><h3 class="icoTxt">${waIco("chat")}<span>WhatsApp Web (Evolution API)</span></h3>
      <div class="oh"><span>Estado de la línea</span>${waEstadoChip()}</div>
      ${!waCfg.habilitado ? `<p class="msg w">Falta configurar <b>EVOLUTION_API_KEY</b> en Dokploy para activar el escaneo QR.</p>` : `
      ${waCfg.estado !== "open" ? `<p class="hint">Escanea el QR desde WhatsApp › Dispositivos vinculados.</p>` : ""}
      ${waCfg.numero ? `<p class="note">Número conectado: <b>+${esc(waCfg.numero)}</b></p>` : ""}
      ${waQrUrl && waCfg.estado !== "open" ? `<div class="waQrBox"><img src="${esc(waQrUrl)}" alt="Código QR WhatsApp"><p class="hint">Abre WhatsApp en tu teléfono › <b>Dispositivos vinculados</b> › <b>Vincular un dispositivo</b>.</p></div>` : ""}
      <div class="acts">
        ${waCfg.estado !== "open" ? `<button class="btn brand" data-wa="conectar">${waQrCargando ? "Generando QR…" : waQrUrl ? "Actualizar QR" : "Conectar / Ver código QR"}</button>` : `<button class="btn link" data-wa="desconectar">Desconectar WhatsApp</button>`}
        <button class="btn ghost" data-wa="estado">Comprobar estado</button>
      </div>
      <label class="chk" style="margin-top:10px"><input type="checkbox" data-wa-auto="1"${waCfg.avisos_auto ? " checked" : ""}> Avisar automáticamente por WhatsApp cuando el delivery salga en camino o entregue</label>
      <label class="chk" style="margin-top:6px"><input type="checkbox" data-wa-bienvenida="1"${waCfg.bienvenida_auto !== false ? " checked" : ""}> Responder automáticamente con el saludo y link del menú cuando escriba un cliente nuevo (1 vez cada 6 h)</label>`}
      <div class="acts" style="margin-top:8px">
        <button type="button" class="btn ${waPushActivo ? "ghost" : "brand"}" data-wa="activarPush">${waIco("campana")} ${waPushActivo ? "Avisos de mensajes activos en este equipo" : "Activar avisos cuando llegue un mensaje"}</button>
      </div>
      <hr style="border:0;border-top:1px dashed var(--line);margin:8px 0">
      <h3 class="icoTxt">${waIco("banco")}<span>Pago Móvil · Códigos QR (/venezuela y /bancamiga)</span></h3>
      <div id="waBancosAjustes">${waBancosTarjetasHTML()}</div>
    </section>`;
  }

  async function waAvisarPagoVerificado(jid, p) {
    if (!waActivo() || p?.origen === "mostrador" || (!jid && !p?.telefono)) return;
    const pc = typeof porCobrarDe === "function" ? porCobrarDe(p) : 0;
    const nombre = p?.cliente ? `, ${p.cliente}` : "";
    const tienePm = typeof vivos === "function" && vivos(p).some(x => x.forma === "Pago móvil");
    const texto = pc > 0.01
      ? `¡Recibido${nombre}! Tu pedido #${p.id} pasó a preparación (pagas ${fmt(pc)} al entregar). 🥟`
      : tienePm
        ? `¡Recibido${nombre}! Ya verificamos tu pago del pedido #${p.id} y pasó a preparación. 🥟`
        : `¡Recibido${nombre}! Recibimos tu pago en físico del pedido #${p.id} y pasó a preparación. 🥟`;
    try {
      await waFetch("/api/wa/enviar", {
        method: "POST",
        body: JSON.stringify({ jid: jid || undefined, telefono: p?.telefono || undefined, nombre: p?.cliente || "", texto, pedidoId: p?.id }),
      });
    } catch (_) {}
  }

  async function waAvisarCancelacion(jid, p, opts = {}) {
    if (!waActivo() || p?.origen === "mostrador" || (!jid && !p?.telefono)) return;
    const nombre = p?.cliente ? ` ${p.cliente}` : "";
    const partes = [`Hola${nombre}, tu pedido #${p.id} de Pa'l Antojo fue cancelado.`];
    if (opts.deliveryCancelado || p?.entrega === "Delivery") {
      partes.push("El delivery también fue cancelado.");
    }
    if (opts.conDevolucion) {
      partes.push("Ya registramos la devolución de tu pago.");
    }
    partes.push("Si necesitas ayuda o quieres hacer otro pedido, escríbenos por aquí.");
    const texto = partes.join(" ");
    try {
      await waFetch("/api/wa/enviar", {
        method: "POST",
        body: JSON.stringify({
          jid: jid || undefined,
          telefono: p?.telefono || undefined,
          nombre: p?.cliente || "",
          texto,
          pedidoId: p?.id,
        }),
      });
    } catch (_) {}
  }

  async function waAvisarPedido(id, estado) {
    const p = pedidos[id];
    if (!p || p.origen === "mostrador" || !p.telefono || !waActivo()) return;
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

  // ---------- 10. Eventos ----------
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-wa]");
    if (!b) {
      if (waCmdForzado && !e.target.closest("#waCmdMenu, #waCmdBtn, #waTxt")) {
        waCmdForzado = false;
        waRenderCmdMenu();
      }
      return;
    }
    const a = b.dataset.wa;

    if (a === "modo") { waModoManual = b.dataset.k === "manual"; pintar(); return; }
    if (a === "activarPush") { await waActivarPush(false); return; }
    if (a === "ocultarPushAviso") {
      waPushAvisoOculto = true;
      try { localStorage.setItem("pa.wa.pushOff", "1"); } catch (_) {}
      const s = $("#waPushStrip"); if (s) s.hidden = true;
      return;
    }
    if (a === "limpiarBuscar") {
      waBuscar = "";
      const inp = $("#waBuscar");
      if (inp) { inp.value = ""; inp.focus(); }
      const clr = $("#waBuscarClr");
      if (clr) clr.hidden = true;
      waActualizarLista();
      return;
    }
    if (a === "abrirBanner") { waAbrirChatDesdeAviso($("#waMsgBanner")?.dataset.jid || ""); return; }
    if (a === "cerrarBanner") { const bn = $("#waMsgBanner"); if (bn) bn.hidden = true; return; }
    if (a === "refrescar") { waCargarChats(false); if (waActivoJid) waSeleccionarChat(waActivoJid, false); return; }
    if (a === "filtro") { waFiltro = b.dataset.k; waActualizarLista(); return; }
    if (a === "abrir") { waSeleccionarChat(b.dataset.jid); return; }
    if (a === "volverLista") { waSeleccionarChat(""); return; }
    if (a === "bajarScroll") { waBajarScroll(false); return; }
    if (a === "reanudarBorrador") {
      waDescartarArmado = false;
      if (waDescartarTimer) { clearTimeout(waDescartarTimer); waDescartarTimer = null; }
      if (window.PA_RECIBIR) PA_RECIBIR.reanudar();
      return;
    }
    if (a === "descartarBorrador") {
      if (!waDescartarArmado) {
        waDescartarArmado = true;
        if (waDescartarTimer) clearTimeout(waDescartarTimer);
        b.textContent = "Confirmar descartar";
        b.classList.add("confirmar");
        waDescartarTimer = setTimeout(() => {
          waDescartarArmado = false;
          waDescartarTimer = null;
          const btn = document.querySelector('#waBorradorBar [data-wa="descartarBorrador"]');
          if (btn) { btn.textContent = "Descartar"; btn.classList.remove("confirmar"); }
        }, 4000);
        return;
      }
      waDescartarArmado = false;
      if (waDescartarTimer) { clearTimeout(waDescartarTimer); waDescartarTimer = null; }
      if (window.PA_RECIBIR && PA_RECIBIR.descartar) PA_RECIBIR.descartar();
      return;
    }
    if (a === "enviar") { waEnviar(); return; }
    if (a === "confirmarBanco") {
      const pend = waPendienteBanco;
      if (!pend) return;
      await waEnviarPagoBanco(pend.banco);
      waPendienteBanco = null;
      waRenderPendBanco();
      return;
    }
    if (a === "cancelarBanco") {
      waPendienteBanco = null;
      waRenderPendBanco();
      return;
    }
    if (a === "abrirCmds") {
      waCmdForzado = !waCmdForzado;
      waCmdIdx = 0;
      const t = $("#waTxt");
      if (t) {
        if (waCmdForzado && !t.value.trim()) t.focus();
      }
      waRenderCmdMenu();
      return;
    }
    if (a === "ejCmd") {
      const cmd = waBuscarComandoExacto(b.dataset.cmd);
      if (cmd) waEjecutarComando(cmd);
      return;
    }
    if (a === "rapidoCmd") {
      const cmd = waBuscarComandoExacto(b.dataset.cmd);
      if (cmd) waEjecutarComando(cmd);
      return;
    }
    if (a === "cobrarPedido") {
      const banco = b.dataset.banco;
      if (b.dataset.armado !== "1") {
        b.dataset.origHtml = b.innerHTML;
        b.dataset.armado = "1";
        b.classList.add("confirmar");
        b.textContent = banco === "venezuela" ? "¿Enviar Venezuela?" : "¿Enviar Bancamiga?";
        setTimeout(() => {
          if (!b.isConnected || b.dataset.armado !== "1") return;
          delete b.dataset.armado;
          b.classList.remove("confirmar");
          if (b.dataset.origHtml) b.innerHTML = b.dataset.origHtml;
        }, 4000);
        return;
      }
      delete b.dataset.armado;
      b.classList.remove("confirmar");
      if (b.dataset.origHtml) b.innerHTML = b.dataset.origHtml;
      const msgs = waMsgs.get(waActivoJid) || [];
      const m = msgs.find(x => String(x.id) === b.dataset.mid);
      const parsed = m ? leerPedido(m.texto) : null;
      if (parsed && parsed.items.length) {
        const totUsd = totalDe(parsed), t = tasaHoy(), totBs = t ? totUsd * t : 0;
        const montoTexto = totBs ? `Total a pagar: ${fbs(totBs)} (${fmt(totUsd)})` : `Total a pagar: ${fmt(totUsd)}`;
        await waEnviarPagoBanco(banco, { montoTexto, pedidoId: parsed.id || null });
      } else {
        await waEnviarPagoBanco(banco);
      }
      return;
    }
    if (a === "cargarMsg") {
      const msgs = waMsgs.get(waActivoJid) || [];
      const m = msgs.find(x => String(x.id) === b.dataset.mid);
      if (m) {
        const parsed = /ID de venta/i.test(m.texto || "") ? leerPedido(m.texto) : null;
        if (parsed?.id) waDesmarcarDescartado(parsed.id);
        await waCargarPedidoDeChat(m.texto, waActivoJid);
      }
      return;
    }
    if (a === "usarEfectivo") {
      const msgs = waMsgs.get(waActivoJid) || [];
      const m = msgs.find(x => String(x.id) === b.dataset.mid);
      const est = waEstadoPedidoChat(waActivoJid, msgs);
      const texto = (m && /ID de venta/i.test(m.texto || "")) ? m.texto : (est?.orderMsg?.texto || "");
      const parsed = /ID de venta/i.test(texto || "") ? leerPedido(texto) : null;
      if (parsed?.id) waDesmarcarDescartado(parsed.id);
      await waCargarPedidoDeChat(texto, waActivoJid, null, null, b.dataset.forma || "Efectivo $");
      return;
    }
    if (a === "armarPed") { await waCargarPedidoDeChat("", waActivoJid); return; }
    if (a === "reintentarImg") { await waCargarMedia(b.dataset.img, true); waActualizarChat({ soloMensajes: true, mantenerScroll: true }); return; }
    if (a === "usarCap") {
      await waUsarCaptureInteligente(b.dataset.img);
      return;
    }
    if (a === "usarRef") {
      const msgs = waMsgs.get(waActivoJid) || [];
      const rm = msgs.find(x => String(x.id) === b.dataset.mid);
      const datos = rm && window.PA_RECIBIR?.extraerDatosPagoTexto ? PA_RECIBIR.extraerDatosPagoTexto(rm.texto) : null;
      const est = waEstadoPedidoChat(waActivoJid, msgs);
      const datosTxt = { texto: rm?.texto || "", datos: datos || {} };
      if (est && est.estado !== "en_caja" && est.estado !== "cancelado" && est.orderMsg) {
        await waCargarPedidoDeChat(est.orderMsg.texto, waActivoJid, null, datosTxt);
      } else {
        await waCargarPedidoDeChat("", waActivoJid, null, datosTxt);
      }
      return;
    }
    if (a === "zoom") {
      const img = b.dataset.img;
      const u = waMediaCache.get(img);
      if (u && u !== "loading" && u !== "err" && typeof mostrarFoto === "function") {
        if (b.dataset.dir === "in") {
          const est = waEstadoPedidoChat(waActivoJid);
          const hayPendiente = !!(est && est.estado !== "en_caja" && est.estado !== "cancelado");
          const espBs = est?.totBs || 0;
          const visor = mostrarFoto(u, {
            infoHTML: `<div style="font-weight:700">🔎 Leyendo datos y monto del capture (OCR)…</div>`,
            accionLabel: hayPendiente ? "✅ Validar pago con este capture" : "📎 Usar como capture",
            onAccion: () => waUsarCaptureInteligente(img),
          });
          if (visor) {
            waOcrMedia(img, espBs).then(res => {
              if (!visor.el.isConnected) return;
              visor.setInfo(waVisorOcrHTML(res, espBs) || `<div class="note">No se pudo leer texto en la imagen.</div>`);
              if (res?.datos?.ref) {
                visor.setAccion(hayPendiente ? `✅ Validar con Ref. ${res.datos.ref}` : `📎 Usar capture (Ref. ${res.datos.ref})`);
              }
            }).catch(err => {
              if (!visor.el.isConnected) return;
              visor.setInfo(`<div class="msg w" style="margin:0">⚠️ ${esc(err.message || "No se pudo ejecutar OCR.")}</div>`);
            });
          }
        } else {
          mostrarFoto(u);
        }
      }
      return;
    }
    if (a === "verPed") {
      const p = pedidos[b.dataset.id];
      if (!p) return;
      if (waEsCancelado(p)) {
        toast("Este pedido ya fue cancelado.");
        waActualizarLista();
        waActualizarChat({ soloMensajes: true, mantenerScroll: true });
        return;
      }
      abrirBorrador(p, "editar");
      return;
    }
    if (a === "borrarChat") {
      if (typeof esAdmin === "function" && !esAdmin()) {
        toast("Solo Administración puede borrar chats.");
        return;
      }
      const jidDel = b.dataset.jid || waActivoJid;
      if (!jidDel) return;
      if (b.dataset.armado !== "1") {
        b.dataset.armado = "1";
        b.classList.add("confirmar");
        b.textContent = "¿Borrar chat?";
        setTimeout(() => {
          if (!b.isConnected || b.dataset.armado !== "1") return;
          delete b.dataset.armado;
          b.classList.remove("confirmar");
          b.innerHTML = waIco("basura");
        }, 4000);
        return;
      }
      delete b.dataset.armado;
      b.disabled = true;
      try {
        await waFetch("/api/wa/chat", { method: "DELETE", body: JSON.stringify({ jid: jidDel }) });
        waQuitarChatLocal(jidDel);
        toast("Chat borrado.");
      } catch (err) {
        if (b.isConnected) {
          b.disabled = false;
          b.classList.remove("confirmar");
          b.innerHTML = waIco("basura");
        }
        toast(err.message);
      }
      return;
    }
    if (a === "borrarMsg") {
      if (typeof esAdmin === "function" && !esAdmin()) {
        toast("Solo Administración puede borrar mensajes.");
        return;
      }
      const mid = Number(b.dataset.mid);
      const dir = b.dataset.dir || "out";
      if (!mid) return;
      if (b.dataset.armado !== "1") {
        b.dataset.armado = "1";
        b.classList.add("confirmar");
        b.textContent = dir === "out" ? "¿Para todos?" : "¿Borrar?";
        setTimeout(() => {
          if (!b.isConnected || b.dataset.armado !== "1") return;
          delete b.dataset.armado;
          b.classList.remove("confirmar");
          b.innerHTML = waIco("basura");
        }, 4000);
        return;
      }
      delete b.dataset.armado;
      b.disabled = true;
      try {
        const d = await waFetch("/api/wa/mensaje", { method: "DELETE", body: JSON.stringify({ id: mid }) });
        waQuitarMensajeLocal(waActivoJid, mid);
        if (dir === "out") {
          toast(d?.revocadoWa ? "Mensaje borrado para todos en WhatsApp." : `Borrado en Caja (WhatsApp no permitió revocarlo${d?.waError ? `: ${d.waError}` : ""}).`);
        } else {
          toast("Mensaje borrado de Caja.");
        }
      } catch (err) {
        if (b.isConnected) {
          b.disabled = false;
          b.classList.remove("confirmar");
          b.innerHTML = waIco("basura");
        }
        toast(err.message);
      }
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
    if (a === "resetBancoQr") {
      try {
        const d = await waFetch("/api/wa/bancos-qr", { method: "POST", body: JSON.stringify({ banco: b.dataset.banco, reset: true }) });
        if (Array.isArray(d?.bancos)) waBancos = d.bancos;
        waBancos.forEach(x => { if (x.mediaPath) waCargarMedia(x.mediaPath, true); });
        const box = $("#waBancosAjustes");
        if (box) box.innerHTML = waBancosTarjetasHTML();
        toast("QR automático restaurado.");
      } catch (err) { toast(err.message); }
      return;
    }
    if (a === "avisarPed") {
      if (b.dataset.armado !== "1") {
        b.dataset.origHtml = b.innerHTML;
        b.dataset.armado = "1";
        b.classList.add("confirmar");
        b.textContent = "¿Avisar por WA?";
        setTimeout(() => {
          if (!b.isConnected || b.dataset.armado !== "1") return;
          delete b.dataset.armado;
          b.classList.remove("confirmar");
          if (b.dataset.origHtml) b.innerHTML = b.dataset.origHtml;
        }, 4000);
        return;
      }
      delete b.dataset.armado;
      b.classList.remove("confirmar");
      if (b.dataset.origHtml) b.innerHTML = b.dataset.origHtml;
      await waAvisarPedido(b.dataset.id, b.dataset.est || "listo");
      return;
    }
  });

  document.addEventListener("input", e => {
    if (e.target.id === "waBuscar") {
      waBuscar = e.target.value;
      const clr = $("#waBuscarClr");
      if (clr) clr.hidden = !waBuscar;
      waActualizarLista();
      return;
    }
    if (e.target.id === "waTxt") {
      e.target.style.height = "auto";
      e.target.style.height = Math.min(92, Math.max(40, e.target.scrollHeight)) + "px";
      if (waActivoJid) waDrafts.set(waActivoJid, e.target.value);
      if (!e.target.value.startsWith("/")) waCmdForzado = false;
      waCmdIdx = 0;
      waRenderCmdMenu();
    }
  });

  document.addEventListener("scroll", e => {
    if (e.target && e.target.id === "waMsgsScroll" && waCercaDeAbajo()) {
      waMostrarBotonNuevos(false);
    }
  }, true);

  document.addEventListener("focusin", e => {
    if (e.target.id === "waTxt") setTimeout(() => waBajarScroll(true), 180);
  });

  document.addEventListener("change", async e => {
    if (e.target.dataset && e.target.dataset.waAuto) {
      try {
        const d = await waFetch("/api/wa/instancia", { method: "POST", body: JSON.stringify({ accion: "avisos_auto", valor: e.target.checked }) });
        waCfg.avisos_auto = Boolean(d.avisos_auto);
        toast(waCfg.avisos_auto ? "Avisos automáticos por WhatsApp activados." : "Avisos automáticos desactivados.");
      } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
      return;
    }
    if (e.target.dataset && e.target.dataset.waBienvenida) {
      try {
        const d = await waFetch("/api/wa/instancia", { method: "POST", body: JSON.stringify({ accion: "bienvenida_auto", valor: e.target.checked }) });
        waCfg.bienvenida_auto = Boolean(d.bienvenida_auto);
        toast(waCfg.bienvenida_auto ? "Bienvenida automática con el menú activada." : "Bienvenida automática desactivada.");
      } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
      return;
    }
    if (e.target.dataset && e.target.dataset.waQrBanco) {
      const banco = e.target.dataset.waQrBanco;
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const d = await waFetch("/api/wa/bancos-qr", {
            method: "POST",
            body: JSON.stringify({ banco, base64: String(reader.result || ""), mime: f.type || "image/png" }),
          });
          if (Array.isArray(d?.bancos)) waBancos = d.bancos;
          waBancos.forEach(x => { if (x.mediaPath) waCargarMedia(x.mediaPath, true); });
          const box = $("#waBancosAjustes");
          if (box) box.innerHTML = waBancosTarjetasHTML();
          toast("QR guardado.");
        } catch (err) { toast(err.message); }
      };
      reader.readAsDataURL(f);
    }
  });

  document.addEventListener("keydown", e => {
    if (e.target.id !== "waTxt") return;
    const menu = $("#waCmdMenu");
    const menuAbierto = menu && !menu.hidden;
    if (menuAbierto) {
      const lista = waCoincidirComandos(e.target.value);
      if (e.key === "ArrowDown" && lista.length) {
        e.preventDefault();
        waCmdIdx = (waCmdIdx + 1) % lista.length;
        waRenderCmdMenu();
        return;
      }
      if (e.key === "ArrowUp" && lista.length) {
        e.preventDefault();
        waCmdIdx = (waCmdIdx - 1 + lista.length) % lista.length;
        waRenderCmdMenu();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        waCmdForzado = false;
        menu.hidden = true;
        return;
      }
      if ((e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) && lista.length) {
        const exacto = waBuscarComandoExacto(e.target.value);
        const sel = exacto || lista[waCmdIdx] || lista[0];
        if (sel && (e.key === "Tab" || e.target.value.trim().startsWith("/"))) {
          e.preventDefault();
          if (e.key === "Tab") {
            e.target.value = sel.cmd;
            if (waActivoJid) waDrafts.set(waActivoJid, sel.cmd);
            waRenderCmdMenu();
          } else {
            waEjecutarComando(sel);
          }
          return;
        }
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      waEnviar();
    }
  });

  window.addEventListener("pa-sesion", e => {
    const email = (e?.detail?.email || "").trim();
    if (!email) {
      waDetenerPoll();
      clearTimeout(waStreamTimer);
      if (waStreamAbort) { waStreamAbort.abort(); waStreamAbort = null; }
      waChats = [];
      waMsgs.clear();
      waCargado = false;
      return;
    }
    if (waActivo()) { waCargarChats(true); waConectarStream(); waActivarPush(true); waIniciarPoll(); }
  });
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", e => {
      const d = e.data;
      if (!d) return;
      if (d.tipo === "abrir-wa") {
        waAbrirChatDesdeAviso(d.jid || "");
        waCargarChats(true);
      } else if (d.tipo === "wa-push") {
        waCargarChats(true);
        const chatVisible = waEnVistaChat() && d.jid && waActivoJid === d.jid && !document.hidden;
        if (!chatVisible && (d.titulo || d.cuerpo)) {
          const nom = String(d.titulo || "").replace(/^[^\p{L}\p{N}]+/u, "").replace(/^.*·\s*/, "").trim() || "Cliente";
          waMostrarBannerMensaje(d.jid || "", nom, d.cuerpo || "Nuevo mensaje", "text");
        }
      }
    });
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && waActivo()) {
      waConectarStream();
      waCargarChats(true);
      if (waEnVistaChat() && waActivoJid) {
        const ch = waChats.find(x => x.jid === waActivoJid);
        if (ch) ch.no_leidos = 0;
        waFetch("/api/wa/leer", { method: "POST", body: JSON.stringify({ jid: waActivoJid }) }).catch(() => {});
      }
    }
  });
  window.addEventListener("online", () => {
    if (waActivo()) {
      waConectarStream();
      waCargarChats(true);
    }
  });
  const waMqAncha = matchMedia("(min-width: 1080px)");
  if (waMqAncha && typeof waMqAncha.addEventListener === "function") {
    waMqAncha.addEventListener("change", () => { if (waEnVistaChat() && waEstaMontado()) waActualizarChat(); });
  }

  // ---------- 11. Estilos ----------
  document.head.insertAdjacentHTML("beforeend", `<style>
    .waShell { display:flex; flex-direction:column; flex:1; min-height:0; min-width:0; width:100%; max-width:100%; gap:8px; }
    .waBorradorBar { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; padding:8px 12px; border-radius:12px; background:var(--warnbg); border:1.5px solid #F2B705; font-size:.86rem; flex:none; min-width:0; max-width:100%; }
    .waBorradorActs { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
    .waBarDescartar.confirmar { background:var(--badbg) !important; color:var(--bad) !important; border-color:var(--bad) !important; font-weight:800; }
    .waWrap { --wa-bg:#efeae2; --wa-panel:#ffffff; --wa-hdr:#f6f7f9; --wa-in:#ffffff; --wa-out:#d9fdd3; --wa-line:#e6e2d8; --wa-fg:#111b21; --wa-muted:#5c6b75; --wa-sel:#eef4f2;
      display:grid; grid-template-columns:minmax(260px,330px) minmax(0,1fr); flex:1; height:100%; width:100%; min-height:0; min-width:0; max-width:100%;
      border:1px solid var(--line); border-radius:16px; overflow:hidden; background:var(--wa-panel); color:var(--wa-fg); box-shadow:0 8px 28px -14px rgba(0,0,0,.22); }
    @media (prefers-color-scheme:dark) { .waWrap { --wa-bg:#0d1419; --wa-panel:#141d24; --wa-hdr:#1d2830; --wa-in:#1f2c34; --wa-out:#0c5243; --wa-line:#283640; --wa-fg:#ecf0f2; --wa-muted:#8fa0ab; --wa-sel:#1f3038; } }
    @media (max-width:1079px) { .waWrap { grid-template-columns:minmax(0,1fr); grid-template-rows:minmax(0,1fr); } .waWrap .oculta { display:none !important; } .waLista { border-right:0; } }
    @media (max-width:899px) { .waWrap { border:0; border-radius:0; box-shadow:none; } .waBorradorBar { border-radius:0; border-left:0; border-right:0; } }
    .waLista { display:flex; flex-direction:column; border-right:1px solid var(--wa-line); background:var(--wa-panel); height:100%; min-height:0; min-width:0; max-width:100%; overflow:hidden; }
    .waTopBar { padding:11px 12px 10px; background:var(--wa-hdr); display:grid; grid-template-columns:minmax(0,1fr); gap:9px; border-bottom:1px solid var(--wa-line); flex:none; min-width:0; }
    .waTopTit { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
    .waTopTit b { font:700 1.1rem var(--display); letter-spacing:.01em; }
    .waIcoBtn { width:34px; height:34px; padding:0 !important; display:grid; place-items:center; border-radius:999px !important; }
    .waIcoBtn .ico { width:17px; height:17px; }
    .waPillBtn { padding:6px 12px !important; font-size:.8rem !important; min-height:34px; border-radius:999px !important; white-space:nowrap; }
    .waDelBtn { width:34px; height:34px; padding:0; border:1px solid var(--wa-line); border-radius:999px; background:var(--wa-panel); color:var(--wa-muted); display:inline-grid; place-items:center; cursor:pointer; transition:background .15s, color .15s, border-color .15s; flex:none; }
    .waDelBtn .ico { width:16px; height:16px; }
    .waDelBtn:hover { background:var(--badbg); color:var(--bad); border-color:var(--bad); }
    .waDelBtn.confirmar { width:auto; padding:0 11px; background:var(--badbg) !important; color:var(--bad) !important; border:1.5px solid var(--bad) !important; font:800 .78rem var(--body); white-space:nowrap; }
    .waDelMsgBtn { border:0; background:transparent; color:var(--wa-muted); opacity:0; cursor:pointer; padding:2px 4px; border-radius:6px; line-height:1; display:inline-flex; align-items:center; transition:opacity .15s, color .15s, background .15s; }
    .waDelMsgBtn .ico { width:13px; height:13px; }
    .waRow:hover .waDelMsgBtn, .waDelMsgBtn:focus-visible, .waDelMsgBtn.confirmar { opacity:.9; }
    @media (hover:none) { .waDelMsgBtn { opacity:.42; } }
    .waDelMsgBtn:hover { opacity:1; color:var(--bad); background:var(--badbg); }
    .waDelMsgBtn.confirmar { opacity:1; background:var(--badbg); color:var(--bad); border:1px solid var(--bad); font:800 .7rem var(--body); padding:2px 7px; }
    .waWarnStrip { background:var(--warnbg); color:var(--fg); border-radius:10px; padding:6px 10px; font-size:.78rem; font-weight:700; }
    .waPushStrip { display:flex; align-items:center; justify-content:space-between; gap:8px; background:rgba(0,168,132,.12); border:1px solid rgba(0,168,132,.55); color:var(--wa-fg); border-radius:10px; padding:6px 9px; font-size:.78rem; font-weight:700; }
    .waPushStrip[hidden] { display:none !important; }
    .waMsgBanner { position:fixed; top:calc(var(--topH, 52px) + 8px); left:50%; transform:translateX(-50%); width:min(460px, calc(100vw - 20px)); z-index:96; background:var(--surface); color:var(--fg); border:2px solid #00a884; border-radius:14px; padding:9px 11px; box-shadow:0 12px 30px rgba(0,0,0,.28); display:flex; align-items:center; gap:9px; animation:pop .35s ease; }
    .waMsgBanner[hidden] { display:none !important; }
    .waMsgBannerBody { flex:1; min-width:0; display:grid; gap:2px; cursor:pointer; }
    .waMsgBannerBody b { font-size:.88rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waMsgBannerBody span { font-size:.8rem; color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waBuscarWrap { position:relative; display:flex; align-items:center; }
    .waBuscarIco { position:absolute; left:11px; pointer-events:none; color:var(--wa-muted); display:inline-flex; }
    .waBuscarIco .ico { width:16px; height:16px; }
    .waTopBar input { background:var(--wa-panel); color:var(--wa-fg); border:1px solid var(--wa-line); border-radius:999px; padding:8px 34px 8px 34px; font-size:.9rem; width:100%; transition:border-color .15s; }
    .waTopBar input:focus { outline:none; border-color:#00a884; }
    .waTopBar input::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; }
    .waBuscarClr { position:absolute; right:6px; width:26px; height:26px; border:0; border-radius:999px; background:var(--wa-line); color:var(--wa-fg); font:800 .95rem/1 var(--body); cursor:pointer; display:grid; place-items:center; }
    .waBuscarClr[hidden] { display:none !important; }
    .waFiltros { display:flex; gap:6px; overflow-x:auto; scrollbar-width:none; min-width:0; max-width:100%; }
    .waFiltros::-webkit-scrollbar { display:none; }
    .waFiltros button { border:1px solid transparent; border-radius:999px; padding:5px 12px; font:700 .78rem var(--body); background:var(--wa-panel); color:var(--wa-muted); cursor:pointer; flex:none; transition:background .15s, color .15s, border-color .15s; }
    .waFiltros button:hover { border-color:#00a884; color:var(--wa-fg); }
    .waFiltros button[aria-pressed="true"] { background:#00a884; color:#fff; border-color:#00a884; }
    .waChatsScroll { flex:1; overflow-y:auto; min-height:0; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; }
    .waChatItem { width:100%; border:0; border-bottom:1px solid var(--wa-line); background:transparent; color:inherit; padding:12px 14px; display:flex; align-items:center; gap:12px; text-align:left; cursor:pointer; transition:background .14s; }
    .waChatItem:hover { background:var(--wa-sel); }
    .waChatItem.on { background:var(--wa-sel); box-shadow:inset 3px 0 0 #00a884; }
    .waChatItem.unread .waChatMid b small { color:#00a884; font-weight:800; }
    .waAv { position:relative; overflow:hidden; width:44px; height:44px; border-radius:50%; background:linear-gradient(135deg,#00a884,#075e54); color:#fff; display:grid; place-items:center; font:800 1.05rem var(--display); flex:none; }
    .waAv img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; border-radius:50%; }
    .waChatMid { flex:1; min-width:0; display:grid; gap:3px; }
    .waChatMid b { display:flex; justify-content:space-between; align-items:baseline; gap:8px; font-size:.95rem; }
    .waChatMid b span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waChatMid b small { color:var(--wa-muted); font-weight:600; font-size:.73rem; flex:none; }
    .waPrev { color:var(--wa-muted); font-size:.82rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waTag { font-style:normal; background:#F2B705; color:#1A1A1A; border-radius:6px; padding:1px 6px; font-size:.71rem; font-weight:800; }
    .waTag.ok { background:var(--okbg); color:var(--ok); }
    .waTag.info { background:#dbeafe; color:#1e40af; }
    .waTag.warn { background:var(--warnbg); color:var(--fg); border:1px solid #F2B705; }
    .waTag.bad { background:var(--badbg); color:var(--bad); }
    @media (prefers-color-scheme:dark) { .waTag.info { background:#1e3a8a; color:#bfdbfe; } }
    .waBadge { background:#00a884; color:#ffffff; border-radius:999px; min-width:22px; height:22px; display:grid; place-items:center; padding:0 6px; font:800 .74rem var(--body); flex:none; }
    .waVacioLista { padding:26px 18px; text-align:center; display:grid; gap:12px; justify-items:center; }
    .waPanelVacio { display:grid; place-items:center; padding:28px; text-align:center; background:var(--wa-bg); }
    .waEmptyCard { max-width:340px; display:grid; gap:10px; justify-items:center; padding:24px 20px; border-radius:18px; background:var(--wa-panel); border:1px solid var(--wa-line); box-shadow:0 6px 20px -14px rgba(0,0,0,.22); }
    .waEmptyIco { width:54px; height:54px; border-radius:50%; background:rgba(0,168,132,.14); color:#00a884; display:grid; place-items:center; }
    .waEmptyIco .ico { width:28px; height:28px; }
    .waChat { display:flex; flex-direction:column; height:100%; min-height:0; min-width:0; max-width:100%; overflow:hidden; background:var(--wa-bg); background-image:radial-gradient(rgba(128,128,128,.075) 1px,transparent 0); background-size:18px 18px; }
    .waChatHdr { padding:9px 12px; background:var(--wa-hdr); border-bottom:1px solid var(--wa-line); display:flex; align-items:center; justify-content:space-between; gap:10px; flex:none; min-width:0; max-width:100%; }
    .waChatWho { display:flex; align-items:center; gap:9px; min-width:0; flex:1; }
    .waChatWho .waAv { width:38px; height:38px; font-size:.94rem; }
    .waWhoTxt { min-width:0; overflow:hidden; }
    .waWhoTxt b { display:block; font-size:.95rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waWhoTxt small, .waWhoTxt small a { display:block; color:var(--wa-muted); text-decoration:none; font-size:.76rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .waBack { padding:0 !important; width:36px; height:36px; font-size:1.45rem !important; min-width:36px; border-radius:50% !important; line-height:1; display:grid; place-items:center; }
    .waChatBtns { display:flex; align-items:center; gap:6px; flex:none; }
    .waMsgsWrap { position:relative; flex:1; min-height:0; display:flex; flex-direction:column; }
    .waMsgsScroll { flex:1; overflow-y:auto; padding:14px 12px; display:flex; flex-direction:column; gap:7px; min-height:0; overscroll-behavior:contain; -webkit-overflow-scrolling:touch; }
    .waDateSep { display:flex; justify-content:center; margin:6px 0 4px; }
    .waDateSep span { background:var(--wa-panel); color:var(--wa-muted); border:1px solid var(--wa-line); border-radius:999px; padding:3px 11px; font:700 .72rem var(--body); box-shadow:0 1px 2px rgba(0,0,0,.05); }
    .waNuevosBtn { position:absolute; bottom:10px; right:14px; border:0; border-radius:999px; padding:7px 14px; background:#00a884; color:#fff; font:800 .8rem var(--body); box-shadow:0 4px 12px rgba(0,0,0,.22); cursor:pointer; z-index:4; }
    .waRow { display:flex; }
    .waRow.in { justify-content:flex-start; }
    .waRow.out { justify-content:flex-end; }
    .waBubble { max-width:min(88%, 520px); padding:9px 12px 6px; border-radius:16px 16px 16px 4px; background:var(--wa-in); box-shadow:0 1px 2.5px rgba(0,0,0,.09); display:grid; grid-template-columns:minmax(0,1fr); gap:5px; min-width:0; overflow-wrap:anywhere; }
    .waRow.out .waBubble { background:var(--wa-out); border-radius:16px 16px 4px 16px; }
    .waMsgTxt { white-space:pre-wrap; word-break:break-word; font-size:.93rem; line-height:1.42; }
    .waMeta { display:flex; justify-content:flex-end; align-items:center; gap:5px; font-size:.7rem; color:var(--wa-muted); margin-top:1px; }
    .waAck.leido { color:#0284c7; font-weight:800; }
    @media (prefers-color-scheme:dark) { .waAck.leido { color:#53bdeb; } }
    .waImgWrap { display:grid; gap:6px; min-width:0; }
    .waImgWrap img { width:100%; max-width:min(236px, 100%); max-height:236px; border-radius:10px; object-fit:cover; cursor:zoom-in; }
    .waUseBtn { border:0; border-radius:10px; padding:8px 11px; font:700 .8rem var(--body); background:#F2B705; color:#1A1A1A; cursor:pointer; }
    .waUseBtn.ok { background:var(--okbg); color:var(--ok); border:1px solid var(--ok); }
    .waLoc { background:rgba(0,0,0,.06); border-radius:10px; padding:8px 10px; display:grid; gap:3px; font-size:.84rem; }
    .waLoc a { font-weight:800; }
    .waPedCard { background:rgba(242,183,5,.13); border:1.5px solid #F2B705; border-radius:12px; padding:10px; display:grid; gap:7px; font-size:.84rem; }
    .waPedCard.ok { background:var(--okbg); border-color:var(--ok); }
    .waPedCard.info { background:rgba(37,99,235,.09); border-color:#3b82f6; }
    .waPedCard.bad { background:var(--badbg); border-color:var(--bad); }
    .waPedTop { display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap; }
    .waPedSub { font-size:.79rem; font-weight:700; color:var(--wa-muted); }
    .waPedSub.ok { color:var(--ok); }
    .waPedSub.info { color:#2563eb; }
    .waPedSub.bad { color:var(--bad); }
    @media (prefers-color-scheme:dark) { .waPedSub.info { color:#93c5fd; } }
    .waPedGrid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:6px; }
    @media (max-width:380px) { .waPedGrid { grid-template-columns:minmax(0, 1fr); } }
    .waPedGrid .btn { padding:9px 8px; font-size:.82rem; }
    .waPedGrid .waMini { padding:7px 8px; font-size:.78rem; }
    .waPedGrid .btn.confirmar, .btn.confirmar { background:var(--warnbg) !important; color:var(--fg) !important; border:1.5px solid #F2B705 !important; font-weight:800; }
    .waPedLinks { display:flex; flex-wrap:wrap; gap:6px 14px; align-items:center; }
    .waPedLink { justify-self:start; padding:2px 0 !important; font-size:.79rem !important; color:var(--wa-muted) !important; }
    .waCompose { position:relative; background:var(--wa-hdr); border-top:1px solid var(--wa-line); padding:8px 10px calc(9px + env(safe-area-inset-bottom,0px)); display:grid; grid-template-columns:minmax(0,1fr); gap:7px; flex:none; min-width:0; max-width:100%; }
    .waCmdMenu { position:absolute; left:10px; right:10px; bottom:100%; margin-bottom:6px; background:var(--wa-panel); border:1.5px solid var(--wa-line); border-radius:14px; box-shadow:0 10px 28px rgba(0,0,0,.18); padding:6px; display:grid; gap:3px; max-height:min(320px, 52dvh); overflow-y:auto; z-index:20; }
    .waCmdMenu[hidden] { display:none !important; }
    .waCmdHint { font-size:.74rem; font-weight:700; color:var(--wa-muted); padding:4px 10px 6px; border-bottom:1px solid var(--wa-line); margin-bottom:2px; }
    .waCmdGrp { font-size:.7rem; font-weight:800; text-transform:uppercase; letter-spacing:.06em; color:var(--wa-muted); padding:7px 10px 2px; }
    .waCmdItem { width:100%; border:0; background:transparent; color:var(--wa-fg); text-align:left; padding:8px 10px; border-radius:10px; cursor:pointer; display:grid; gap:2px; }
    .waCmdItem:hover, .waCmdItem.on { background:var(--wa-sel); }
    .waCmdTop { display:flex; align-items:center; justify-content:space-between; gap:8px; }
    .waCmdTop b { color:#00a884; font-size:.88rem; }
    .waCmdTop small { color:var(--wa-muted); font-weight:700; font-size:.76rem; }
    .waCmdDesc { color:var(--wa-muted); font-size:.78rem; }
    .waPendBanco { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; background:rgba(242,183,5,.15); border:1.5px solid #F2B705; border-radius:12px; padding:8px 10px; font-size:.84rem; min-width:0; }
    .waPendBanco[hidden] { display:none !important; }
    .waPendBancoTxt { min-width:0; flex:1 1 180px; }
    .waPendBancoActs { display:flex; align-items:center; gap:6px; flex:none; }
    .waInputRow { display:flex; gap:8px; align-items:flex-end; min-width:0; max-width:100%; }
    .waCmdBtn { width:42px; height:42px; padding:0 !important; border-radius:50% !important; display:grid; place-items:center; flex:none; border:1px solid var(--wa-line) !important; background:var(--wa-panel) !important; color:var(--wa-fg) !important; }
    .waCmdBtn .ico { width:19px; height:19px; }
    .waCmdBtn.on { border-color:#00a884 !important; background:rgba(0,168,132,.14) !important; color:#00a884 !important; }
    .waInputRow textarea { flex:1 1 auto; min-width:0; min-height:42px; max-height:110px; resize:none; border-radius:21px; border:1px solid var(--wa-line); background:var(--wa-panel); color:var(--wa-fg); padding:10px 15px; font:600 .95rem/1.3 var(--body); transition:border-color .15s; }
    .waInputRow textarea:focus { outline:none; border-color:#00a884; }
    .waSendBtn { width:42px; height:42px; padding:0 !important; border-radius:50% !important; display:grid; place-items:center; flex:none; }
    .waSendBtn .ico { width:19px; height:19px; }
    .waQrBox { margin:10px 0; display:grid; gap:8px; justify-items:center; background:#fff; color:#1a1a1a; padding:14px; border-radius:12px; max-width:280px; }
    .waQrBox img { width:220px; height:220px; object-fit:contain; }
    .waBancosGrid { display:grid; gap:10px; grid-template-columns:repeat(auto-fit, minmax(min(100%, 260px), 1fr)); }
    .waBancoCard { border:1px solid var(--line); border-radius:12px; padding:10px; display:grid; gap:8px; min-width:0; }
    .waBancoInfo { display:grid; gap:4px; }
    .waBancoInfo code { font-size:.92rem; font-weight:800; background:var(--line); padding:4px 8px; border-radius:8px; width:fit-content; }
    .waBancoQr { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
    .waBancoImg { width:72px; height:72px; object-fit:contain; background:#fff; border-radius:8px; border:1px solid var(--line); padding:3px; }
    @media (max-width:899px), (pointer:coarse) {
      .waInputRow textarea, .waTopBar input { font-size:16px !important; }
      .waBack, .waSendBtn { min-height:42px; touch-action:manipulation; }
    }
  </style>`);

  window.PA_WA = {
    activo: waActivo,
    enManual: () => waModoManual,
    estaMontado: waEstaMontado,
    chatAbierto: () => Boolean(waActivoJid),
    deliveryDeKm: waDeliveryDeKm,
    refrescarEstados: waActualizarLista,
    renderRecibir: waRenderRecibir,
    ajustesHTML: waAjustesHTML,
    noLeidos: waNoLeidos,
    avisarPedido: waAvisarPedido,
    avisarPagoVerificado: waAvisarPagoVerificado,
    avisarCancelacion: waAvisarCancelacion,
    activarPush: waActivarPush,
    avisosAuto: () => Boolean(waCfg.avisos_auto && waCfg.estado === "open"),
    detectarEfectivoTexto: waDetectarEfectivoTexto,
    marcarDescartado: waMarcarDescartado,
    desmarcarDescartado: waDesmarcarDescartado,
    vincular: (jid, pedidoId) => jid && pedidoId ? waFetch("/api/wa/vincular", { method: "POST", body: JSON.stringify({ jid, pedidoId }) }).catch(() => {}) : null,
  };
})();
