// Puente WhatsApp Web (Evolution API v2) integrado dentro de Caja › Recibir
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { crearGestorQrBancos, WA_BANCOS } = require("./qr");
const { crearModuloOcr, compararPagoConPedido, compararPagoUsdtConPedido } = require("./ocr");
const { enviarPush, endpointSeguro, VAPID_PUBLICA_DEFECTO } = require("./push");

const EVO_URL = (process.env.EVOLUTION_API_URL || "http://evolution-api:8080").replace(/\/+$/, "");
const EVO_KEY = (process.env.EVOLUTION_API_KEY || "").trim();
const EVO_INSTANCE = (process.env.EVOLUTION_INSTANCE || "palantojo").trim();
const MAX_WA_MEDIA = 5 * 1024 * 1024;
const WA_MENU_URL = "https://palantojo.piramide.com.ve";
const WA_TEXTO_BIENVENIDA = `¡Hola! Bienvenido a Pa'l Antojo 🥟\nPara hacer tu pedido rápido, entra a nuestro menú y llena tus datos aquí 👇\n${WA_MENU_URL}\n\nAl tocar "Enviar pedido por WhatsApp" nos llega completo para atenderte al instante.`;

function obtenerWebhookSecret(dataDir) {
  const env = (process.env.EVOLUTION_WEBHOOK_SECRET || "").trim();
  if (env.length >= 16) return env;
  const f = path.join(dataDir, ".wa_webhook_secret");
  try {
    const s = fs.readFileSync(f, "utf8").trim();
    if (s.length >= 24) return s;
  } catch (_) {}
  const n = crypto.randomBytes(24).toString("hex");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(f, n, { mode: 0o600 });
  return n;
}

function igualSeguro(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (!ba.length || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function normalizarTelefono(raw) {
  let d = String(raw || "").split("@")[0].replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("0") && d.length === 11) d = "58" + d.slice(1);
  if (d.length === 10 && d.startsWith("4")) d = "58" + d;
  return d;
}

function jidDeTelefono(tel) {
  const s = String(tel || "").trim();
  if (s.includes("@")) return s;
  const d = normalizarTelefono(s);
  return d ? `${d}@s.whatsapp.net` : "";
}

function extraerClienteDeMenu(txt) {
  const s = String(txt || "");
  if (!/ID de venta:/i.test(s)) return "";
  const m = s.match(/Cliente:\s*(.+)/i);
  return m ? m[1].trim().slice(0, 80) : "";
}

function textoDeMensaje(msg) {
  if (!msg || typeof msg !== "object") return { tipo: "text", texto: "" };
  let m = msg;
  for (let depth = 0; depth < 5; depth++) {
    const inner = m.ephemeralMessage?.message
      || m.viewOnceMessage?.message
      || m.viewOnceMessageV2?.message
      || m.viewOnceMessageV2Extension?.message
      || m.documentWithCaptionMessage?.message
      || m.editedMessage?.message;
    if (!inner || inner === m) break;
    m = inner;
  }
  if (typeof m.conversation === "string") return { tipo: "text", texto: m.conversation };
  if (m.extendedTextMessage?.text) return { tipo: "text", texto: m.extendedTextMessage.text };
  if (m.imageMessage) return { tipo: "image", texto: m.imageMessage.caption || "", mime: m.imageMessage.mimetype || "image/jpeg" };
  if (m.videoMessage) return { tipo: "video", texto: m.videoMessage.caption || "🎥 Video" };
  if (m.audioMessage) return { tipo: "audio", texto: "🎤 Nota de voz", mime: m.audioMessage.mimetype || "audio/ogg" };
  if (m.documentMessage) {
    const dm = m.documentMessage;
    if (/^image\//i.test(dm.mimetype || "")) return { tipo: "image", texto: dm.caption || "", mime: dm.mimetype };
    return { tipo: "document", texto: `📄 ${dm.fileName || "Documento"}` };
  }
  if (m.locationMessage || m.liveLocationMessage) {
    const loc = m.locationMessage || m.liveLocationMessage;
    return {
      tipo: "location",
      texto: loc.name || loc.address || "📍 Ubicación compartida",
      ubicacion: { lat: Number(loc.degreesLatitude), lng: Number(loc.degreesLongitude), name: loc.name || "", address: loc.address || "" },
    };
  }
  if (m.stickerMessage) return { tipo: "sticker", texto: "🏷️ Sticker" };
  return { tipo: "text", texto: "" };
}

function crearModuloWa({ pool, dataDir, extraerBearer, conSesionPg, readJsonBody, sendJson, safeJoin, MIME }) {
  const waDir = path.join(dataDir, "wa");
  fs.mkdirSync(waDir, { recursive: true });
  const qrBancos = crearGestorQrBancos(waDir);
  const ocrMod = crearModuloOcr(waDir);
  const webhookSecret = obtenerWebhookSecret(dataDir);
  const suscriptores = new Set();
  const pfpChecked = new Map();
  const leidoEnCurso = new Set();
  let tablaPushLista = false;
  let colRemoteJidLista = false;
  let colBienvenidaLista = false;
  const autoBienvenidaLock = new Map();

  async function asegurarColumnaBienvenidaAuto() {
    if (colBienvenidaLista) return;
    await pool.query("alter table public.wa_config add column if not exists bienvenida_auto boolean not null default true");
    colBienvenidaLista = true;
  }

  async function enviarBienvenidaSiAuto({ jid, tel, texto, tipo }) {
    try {
      if (tipo !== "text" || !jid || !EVO_KEY) return false;
      const raw = String(texto || "").trim();
      if (!raw || /ID de venta:\s*\S+/i.test(raw)) return false;
      const ahora = Date.now();
      const ult = autoBienvenidaLock.get(jid) || 0;
      if (ahora - ult < 60000) return false;
      autoBienvenidaLock.set(jid, ahora);
      await asegurarColumnaBienvenidaAuto();
      const { rows: cfg } = await pool.query("select estado, bienvenida_auto from public.wa_config where id = 1");
      if (cfg[0]?.estado !== "open" || cfg[0]?.bienvenida_auto === false) return false;
      const { rows: salientes } = await pool.query(
        "select 1 from public.wa_mensajes where chat_jid = $1 and direccion = 'out' and creado > now() - interval '6 hours' limit 1",
        [jid]
      );
      if (salientes.length) return false;
      await enviarTextoAChat({ jid, telefono: tel, nombre: "", texto: WA_TEXTO_BIENVENIDA, creadoPor: "sistema" });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function asegurarTablaPush() {
    if (tablaPushLista) return;
    await pool.query(
      `create table if not exists public.wa_push_subs (
         endpoint text primary key,
         email text not null,
         sub jsonb not null,
         actualizado timestamptz not null default now()
       )`
    );
    tablaPushLista = true;
  }

  async function asegurarColumnaRemoteJid() {
    if (colRemoteJidLista) return;
    await pool.query("alter table public.wa_mensajes add column if not exists remote_jid text");
    colRemoteJidLista = true;
  }

  function telCorto(tel) {
    const d = String(tel || "").replace(/\D/g, "");
    if (d.startsWith("58") && d.length === 12) return "0" + d.slice(2);
    return d;
  }

  async function notificarPushWa({ jid, nombre, telefono, tipo, texto }) {
    try {
      const privada = (process.env.VAPID_PRIVADA || "").trim();
      const publica = (process.env.VAPID_PUBLICA || VAPID_PUBLICA_DEFECTO).trim();
      const contacto = (process.env.VAPID_CONTACTO || "mailto:avisos@piramide.com.ve").trim();
      if (!privada) return;
      await asegurarTablaPush();
      const { rows } = await pool.query(
        `select s.endpoint, s.sub
         from public.wa_push_subs s
         where exists (select 1 from public.administradores a where lower(a.email) = lower(s.email))
            or exists (select 1 from public.personal p where lower(p.email) = lower(s.email) and p.activo)`
      );
      if (!rows.length) return;

      const quien = nombre || telCorto(telefono) || "Cliente";
      const txt = String(texto || "").trim();
      let titulo, cuerpo;
      if (/ID de venta:/i.test(txt)) {
        titulo = `🛒 Nuevo pedido · ${quien}`;
        cuerpo = txt.slice(0, 140);
      } else if (tipo === "image") {
        titulo = `📷 Capture recibido · ${quien}`;
        cuerpo = txt && txt !== "📷 Imagen" ? txt.slice(0, 140) : "El cliente envió una imagen. Toca para validar.";
      } else if (tipo === "location") {
        titulo = `📍 Ubicación · ${quien}`;
        cuerpo = txt.slice(0, 140) || "El cliente compartió su ubicación.";
      } else if (tipo === "audio") {
        titulo = `🎤 Nota de voz · ${quien}`;
        cuerpo = "El cliente envió un audio.";
      } else {
        titulo = `💬 ${quien}`;
        cuerpo = txt.slice(0, 140) || "Mensaje nuevo.";
      }

      const payload = {
        titulo,
        cuerpo,
        tag: `wa-${jid}`,
        jid,
        url: `./?modulo=nuevo&jid=${encodeURIComponent(jid)}`,
      };
      for (const row of rows) {
        const sub = row.sub;
        if (!sub || !endpointSeguro(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) continue;
        try {
          const res = await enviarPush(sub, payload, { publica, privada, contacto });
          if (res.status === 404 || res.status === 410) {
            await pool.query("delete from public.wa_push_subs where endpoint = $1", [row.endpoint]).catch(() => {});
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  async function actualizarFotoPerfil(jid, tel) {
    if (!EVO_KEY || !jid) return;
    const prevCheck = pfpChecked.get(jid) || 0;
    if (Date.now() - prevCheck < 6 * 3600 * 1000) return;
    pfpChecked.set(jid, Date.now());
    try {
      const num = jid.endsWith("@lid") ? jid : normalizarTelefono(tel || jid);
      if (!num) return;
      const r = await evoFetch(`/chat/fetchProfilePictureUrl/${encodeURIComponent(EVO_INSTANCE)}`, {
        method: "POST",
        body: JSON.stringify({ number: num }),
      });
      const picUrl = r?.profilePictureUrl;
      let picHostOk = false;
      try {
        const pu = new URL(String(picUrl || ""));
        picHostOk = pu.protocol === "https:" && !pu.username && !pu.password && /(^|\.)(whatsapp\.net|fbcdn\.net|whatsapp\.com)$/i.test(pu.hostname);
      } catch (_) {}
      if (!picUrl || !picHostOk) {
        const clr = await pool.query("update public.wa_chats set foto_path = null where jid = $1 and foto_path is not null returning jid", [jid]);
        if (clr.rows[0]) emitir({ tipo: "avatar", jid, foto_path: null });
        return;
      }
      const jidHash = crypto.createHash("sha1").update(jid).digest("hex").slice(0, 10);
      const urlHash = crypto.createHash("sha1").update(picUrl).digest("hex").slice(0, 8);
      const existing = await pool.query("select foto_path from public.wa_chats where jid = $1", [jid]);
      const curName = existing.rows[0]?.foto_path || "";
      if (curName.includes(`_${urlHash}.`)) return;

      const ir = await fetch(picUrl, { redirect: "error", signal: AbortSignal.timeout(6000) });
      if (!ir.ok) return;
      const ct = String(ir.headers.get("content-type") || "");
      if (!/^image\//i.test(ct)) return;
      const buf = Buffer.from(await ir.arrayBuffer());
      if (!buf.length || buf.length > 1500 * 1024) return;
      const ext = /png/i.test(ct) ? ".png" : /webp/i.test(ct) ? ".webp" : ".jpg";
      const nombre = `pfp_${jidHash}_${urlHash}${ext}`;
      fs.writeFileSync(path.join(waDir, nombre), buf);
      if (curName && curName !== nombre) {
        try { fs.unlinkSync(path.join(waDir, curName)); } catch (_) {}
      }
      await pool.query("update public.wa_chats set foto_path = $1 where jid = $2", [nombre, jid]);
      emitir({ tipo: "avatar", jid, foto_path: nombre });
    } catch (_) {}
  }

  function emitir(evento) {
    const data = `event: wa\ndata: ${JSON.stringify(evento)}\n\n`;
    for (const sub of suscriptores) {
      try {
        sub.res.write(data);
      } catch (_) {
        clearInterval(sub.ping);
        suscriptores.delete(sub);
      }
    }
  }

  async function revocarUsuario(email) {
    const correo = String(email || "").trim().toLowerCase();
    if (!correo) return;
    await asegurarTablaPush().catch(() => {});
    await pool.query("delete from public.wa_push_subs where lower(email) = $1", [correo]).catch(() => {});
    for (const sub of [...suscriptores]) {
      if (sub.email === correo) {
        clearInterval(sub.ping);
        suscriptores.delete(sub);
        try { sub.res.end(); } catch (_) {}
      }
    }
  }

  function streamArchivo(file, res, status, headers) {
    const st = fs.createReadStream(file);
    st.on("open", () => {
      if (!res.headersSent) res.writeHead(status, headers);
      st.pipe(res);
    });
    st.on("error", () => {
      if (!res.headersSent) {
        sendJson(res, 404, { message: "Archivo no encontrado." });
      } else if (!res.destroyed) {
        res.destroy();
      }
    });
    res.on("close", () => { if (!st.destroyed) st.destroy(); });
  }

  async function evoFetch(ruta, opts = {}) {
    if (!EVO_KEY) throw Object.assign(new Error("Falta configurar EVOLUTION_API_KEY en Dokploy."), { status: 503 });
    const r = await fetch(`${EVO_URL}${ruta}`, {
      ...opts,
      signal: opts.signal || AbortSignal.timeout(15000),
      headers: { apikey: EVO_KEY, "content-type": "application/json", ...(opts.headers || {}) },
    });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch {}
    if (!r.ok) throw Object.assign(new Error((j && (j.message || j.error || JSON.stringify(j.response?.message))) || `Evolution ${r.status}`), { status: r.status });
    return j;
  }

  async function guardarBase64Media(b64, mime) {
    const clean = String(b64 || "").replace(/^data:[^;]+;base64,/, "");
    if (!clean) return null;
    const buf = Buffer.from(clean, "base64");
    if (!buf.length || buf.length > MAX_WA_MEDIA) return null;
    const ext = /png/i.test(mime) ? ".png" : /webp/i.test(mime) ? ".webp" : /ogg|opus/i.test(mime) ? ".ogg" : /mp3|mpeg/i.test(mime) ? ".mp3" : ".jpg";
    const nombre = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(waDir, nombre), buf);
    return nombre;
  }

  async function asegurarInstancia() {
    const webhookUrl = `http://app:${process.env.PORT || 3000}/api/wa/webhook?secreto=${encodeURIComponent(webhookSecret)}`;
    let existe = false;
    try {
      const lista = await evoFetch(`/instance/fetchInstances`);
      existe = Array.isArray(lista) && lista.some((x) => (x.name || x.instance?.instanceName) === EVO_INSTANCE);
    } catch (_) {}

    if (!existe) {
      return await evoFetch(`/instance/create`, {
        method: "POST",
        body: JSON.stringify({
          instanceName: EVO_INSTANCE,
          qrcode: true,
          integration: "WHATSAPP-BAILEYS",
          webhook: {
            enabled: true,
            url: webhookUrl,
            byEvents: false,
            base64: true,
            events: ["QRCODE_UPDATED", "CONNECTION_UPDATE", "MESSAGES_UPSERT", "MESSAGES_UPDATE"],
          },
        }),
      });
    }

    await evoFetch(`/webhook/set/${encodeURIComponent(EVO_INSTANCE)}`, {
      method: "POST",
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: webhookUrl,
          webhookByEvents: false,
          webhookBase64: true,
          events: ["QRCODE_UPDATED", "CONNECTION_UPDATE", "MESSAGES_UPSERT", "MESSAGES_UPDATE"],
        },
      }),
    }).catch(() => {});
    return null;
  }

  function parsearEstadoAck(raw) {
    if (raw == null) return null;
    if (typeof raw === "number" || /^\d+$/.test(String(raw))) {
      const n = Number(raw);
      return n >= 4 ? "read" : n === 3 ? "delivered" : n === 2 ? "sent" : null;
    }
    const s = String(raw).trim().toUpperCase();
    if (s === "READ" || s === "PLAYED") return "read";
    if (s === "DELIVERY_ACK" || s === "DELIVERED") return "delivered";
    if (s === "SERVER_ACK" || s === "SENT") return "sent";
    return null;
  }

  async function marcarChatLeidoEnEvolution(jid) {
    const destJid = jidDeTelefono(jid);
    if (!destJid || leidoEnCurso.has(destJid)) return;
    leidoEnCurso.add(destJid);
    try {
      await asegurarColumnaRemoteJid();
      const { rows } = await pool.query(
        `select id, chat_jid, remote_jid, wa_msg_id
           from public.wa_mensajes
          where chat_jid = $1 and direccion = 'in' and estado <> 'read' and wa_msg_id is not null
          order by id desc limit 25`,
        [destJid]
      );
      if (!rows.length) return;
      const readMessages = [...rows].reverse().map(r => ({
        remoteJid: r.remote_jid || r.chat_jid,
        fromMe: false,
        id: r.wa_msg_id,
      }));
      if (EVO_KEY) {
        const ruta = `/chat/markMessageAsRead/${encodeURIComponent(EVO_INSTANCE)}`;
        const payload = JSON.stringify({ readMessages });
        try {
          await evoFetch(ruta, { method: "POST", body: payload });
        } catch (err) {
          if (err && (err.status === 404 || err.status === 405)) {
            await evoFetch(ruta, { method: "PUT", body: payload });
          } else {
            throw err;
          }
        }
      }
      await pool.query(
        "update public.wa_mensajes set estado = 'read' where id = any($1::bigint[])",
        [rows.map(r => r.id)]
      );
    } catch (err) {
      console.warn("wa markMessageAsRead:", err.message);
    } finally {
      leidoEnCurso.delete(destJid);
    }
  }

  async function procesarWebhook(ev) {
    const tipoEv = String(ev.event || "").toUpperCase().replace(/\./g, "_");
    const data = ev.data || {};

    if (tipoEv === "QRCODE_UPDATED") {
      const qr = data.qrcode?.base64 || data.base64 || "";
      if (qr) {
        await pool.query("update public.wa_config set estado = 'connecting', qr_base64 = $1, actualizado = now() where id = 1", [qr]);
        emitir({ tipo: "estado", estado: "connecting", qr_base64: qr });
      }
      return;
    }

    if (tipoEv === "CONNECTION_UPDATE") {
      const st = String(data.state || data.status || "close");
      const num = normalizarTelefono(data.wuid || data.instance?.ownerJid || "");
      await pool.query(
        "update public.wa_config set estado = $1, qr_base64 = case when $1 = 'open' then null else qr_base64 end, numero = coalesce(nullif($2, ''), numero), actualizado = now() where id = 1",
        [st, num]
      );
      emitir({ tipo: "estado", estado: st, numero: num || undefined });
      return;
    }

    if (tipoEv === "MESSAGES_UPDATE") {
      const items = Array.isArray(data) ? data : [data];
      for (const it of items) {
        const msgId = it?.key?.id || it?.keyId || it?.messageId || null;
        const est = parsearEstadoAck(it?.update?.status ?? it?.status);
        if (msgId && est) {
          const { rows } = await pool.query(
            `update public.wa_mensajes
                set estado = $1
              where wa_msg_id = $2
                and (
                  ($1 = 'read' and estado <> 'read')
                  or ($1 = 'delivered' and estado not in ('delivered', 'read'))
                  or ($1 = 'sent' and estado not in ('sent', 'delivered', 'read'))
                )
              returning chat_jid, id`,
            [est, msgId]
          );
          if (rows[0]) emitir({ tipo: "ack", jid: rows[0].chat_jid, wa_msg_id: msgId, estado: est });
        }
      }
      return;
    }

    if (tipoEv === "MESSAGES_UPSERT") {
      const items = Array.isArray(data) ? data : [data];
      for (const m of items) {
        const key = m?.key || {};
        const rawRemoteJid = String(key.remoteJid || "");
        if (rawRemoteJid.endsWith("@g.us") || rawRemoteJid === "status@broadcast" || rawRemoteJid.endsWith("@newsletter")) continue;
        let jid = String(key.remoteJidAlt || key.senderPn || rawRemoteJid || "");
        if (!jid || jid.endsWith("@g.us") || jid === "status@broadcast" || jid.endsWith("@newsletter")) continue;
        if (jid.endsWith("@lid") && rawRemoteJid && !rawRemoteJid.endsWith("@lid")) jid = rawRemoteJid;

        const tel = normalizarTelefono(jid);
        if (!jid.includes("@")) jid = `${tel}@s.whatsapp.net`;
        const fromMe = Boolean(key.fromMe);
        const waMsgId = key.id ? String(key.id) : null;
        const parsed = textoDeMensaje(m.message || {});
        if (!parsed.texto && parsed.tipo === "text" && !parsed.ubicacion) continue;

        if (waMsgId) {
          const dup = await pool.query("select 1 from public.wa_mensajes where wa_msg_id = $1 limit 1", [waMsgId]);
          if (dup.rows.length) continue;
        }

        let mediaPath = null;
        if (parsed.tipo === "image" || parsed.tipo === "audio") {
          let b64 = m.message?.base64 || m.base64 || ev.base64 || "";
          if (!b64 && EVO_KEY) {
            try {
              const med = await evoFetch(`/chat/getBase64FromMediaMessage/${encodeURIComponent(EVO_INSTANCE)}`, {
                method: "POST",
                body: JSON.stringify({ message: { key, message: m.message }, convertToMp4: false }),
              });
              b64 = med?.base64 || "";
            } catch (err) {
              console.warn("wa media fetch:", err.message);
            }
          }
          if (b64) mediaPath = await guardarBase64Media(b64, parsed.mime || "image/jpeg");
        }

        const preview = parsed.texto || (parsed.tipo === "image" ? "📷 Imagen" : parsed.tipo === "audio" ? "🎤 Nota de voz" : "Mensaje");
        // No usar pushName de WhatsApp ("." o apodos): esperar el mensaje del menú con "Cliente:"
        const clienteMenu = !fromMe ? extraerClienteDeMenu(parsed.texto) : "";

        await asegurarColumnaRemoteJid();
        const client = await pool.connect();
        try {
          await client.query("begin");
          await client.query(
            `insert into public.wa_chats (jid, telefono, nombre, ultimo_mensaje, ultimo_at, no_leidos, actualizado)
             values ($1, $2, $3, $4, now(), 0, now())
             on conflict (jid) do nothing`,
            [jid, tel, clienteMenu, preview.slice(0, 200)]
          );

          const ins = await client.query(
            `insert into public.wa_mensajes (chat_jid, remote_jid, wa_msg_id, direccion, tipo, texto, media_path, ubicacion, estado)
             values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)
             on conflict (wa_msg_id) do nothing
             returning *`,
            [jid, rawRemoteJid || jid, waMsgId, fromMe ? "out" : "in", parsed.tipo, parsed.texto || preview, mediaPath, parsed.ubicacion ? JSON.stringify(parsed.ubicacion) : null, fromMe ? "sent" : "ok"]
          );

          if (ins.rows[0]) {
            await client.query(
              `update public.wa_chats set
                 telefono = $2,
                 nombre = case when $3 <> '' then $3 else nombre end,
                 ultimo_mensaje = $4,
                 ultimo_at = now(),
                 no_leidos = case when $5 then 0 else no_leidos + 1 end,
                 actualizado = now()
               where jid = $1`,
              [jid, tel, clienteMenu, preview.slice(0, 200), fromMe]
            );
          } else if (mediaPath) {
            try { fs.unlinkSync(path.join(waDir, mediaPath)); } catch (_) {}
          }
          await client.query("commit");

          if (ins.rows[0]) {
            emitir({ tipo: "mensaje", jid, nombre: clienteMenu, mensaje: ins.rows[0], fromMe });
            if (!fromMe) {
              let nombreChat = clienteMenu;
              if (!nombreChat) {
                const { rows: chRows } = await pool.query("select nombre from public.wa_chats where jid = $1 limit 1", [jid]).catch(() => ({ rows: [] }));
                nombreChat = chRows[0]?.nombre || "";
              }
              void notificarPushWa({ jid, nombre: nombreChat, telefono: tel, tipo: parsed.tipo, texto: parsed.texto || preview });
              void enviarBienvenidaSiAuto({ jid, tel, texto: parsed.texto || "", tipo: parsed.tipo });
            }
          }
          void actualizarFotoPerfil(jid, tel);
        } catch (err) {
          await client.query("rollback").catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      }
    }
  }

  async function enviarTextoAChat({ jid, telefono, nombre, texto, creadoPor, pedidoId }) {
    const destJid = jidDeTelefono(jid || telefono);
    const num = normalizarTelefono(destJid);
    if (!destJid || !num) throw Object.assign(new Error("Teléfono inválido para WhatsApp."), { status: 400 });
    const msgTxt = String(texto || "").trim();
    if (!msgTxt) throw Object.assign(new Error("Escribe un mensaje primero."), { status: 400 });
    if (msgTxt.length > 4096) throw Object.assign(new Error("El mensaje excede el límite de 4096 caracteres."), { status: 400 });

    const evoRes = await evoFetch(`/message/sendText/${encodeURIComponent(EVO_INSTANCE)}`, {
      method: "POST",
      body: JSON.stringify({ number: destJid.endsWith("@lid") ? destJid : num, text: msgTxt }),
    });
    const waMsgId = evoRes?.key?.id ? String(evoRes.key.id) : null;

    const client = await pool.connect();
    let msgRow;
    try {
      await client.query("begin");
      await client.query(
        `insert into public.wa_chats (jid, telefono, nombre, ultimo_mensaje, ultimo_at, no_leidos, ultimo_pedido_id, actualizado)
         values ($1, $2, $3, $4, now(), 0, $5, now())
         on conflict (jid) do update set
           nombre = case when excluded.nombre <> '' then excluded.nombre else public.wa_chats.nombre end,
           ultimo_mensaje = excluded.ultimo_mensaje,
           ultimo_at = now(),
           no_leidos = 0,
           ultimo_pedido_id = coalesce($5, public.wa_chats.ultimo_pedido_id),
           actualizado = now()`,
        [destJid, num, String(nombre || "").slice(0, 80), msgTxt.slice(0, 200), pedidoId || null]
      );
      const { rows } = await client.query(
        `insert into public.wa_mensajes (chat_jid, wa_msg_id, direccion, tipo, texto, estado, creado_por)
         values ($1, $2, 'out', 'text', $3, 'sent', $4)
         on conflict (wa_msg_id) do update set texto = excluded.texto, creado_por = coalesce(excluded.creado_por, public.wa_mensajes.creado_por) returning *`,
        [destJid, waMsgId, msgTxt, creadoPor || null]
      );
      msgRow = rows[0];
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    emitir({ tipo: "mensaje", jid: destJid, mensaje: msgRow, fromMe: true });
    void marcarChatLeidoEnEvolution(destJid);
    return { jid: destJid, mensaje: msgRow };
  }

  async function enviarImagenAChat({ jid, telefono, nombre, buffer, mime, fileName, mediaPath, caption, creadoPor, pedidoId }) {
    const destJid = jidDeTelefono(jid || telefono);
    const num = normalizarTelefono(destJid);
    if (!destJid || !num) throw Object.assign(new Error("Teléfono inválido para WhatsApp."), { status: 400 });
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(new Error("Falta la imagen a enviar."), { status: 400 });

    const capTxt = String(caption || "").trim();
    const evoRes = await evoFetch(`/message/sendMedia/${encodeURIComponent(EVO_INSTANCE)}`, {
      method: "POST",
      body: JSON.stringify({
        number: destJid.endsWith("@lid") ? destJid : num,
        mediatype: "image",
        mimetype: mime || "image/png",
        caption: capTxt,
        media: buffer.toString("base64"),
        fileName: fileName || "imagen.png",
      }),
    });
    const waMsgId = evoRes?.key?.id ? String(evoRes.key.id) : null;
    const preview = (capTxt || "📷 Imagen").slice(0, 200);

    const client = await pool.connect();
    let msgRow;
    try {
      await client.query("begin");
      await client.query(
        `insert into public.wa_chats (jid, telefono, nombre, ultimo_mensaje, ultimo_at, no_leidos, ultimo_pedido_id, actualizado)
         values ($1, $2, $3, $4, now(), 0, $5, now())
         on conflict (jid) do update set
           nombre = case when excluded.nombre <> '' then excluded.nombre else public.wa_chats.nombre end,
           ultimo_mensaje = excluded.ultimo_mensaje,
           ultimo_at = now(),
           no_leidos = 0,
           ultimo_pedido_id = coalesce($5, public.wa_chats.ultimo_pedido_id),
           actualizado = now()`,
        [destJid, num, String(nombre || "").slice(0, 80), preview, pedidoId || null]
      );
      const { rows } = await client.query(
        `insert into public.wa_mensajes (chat_jid, wa_msg_id, direccion, tipo, texto, media_path, estado, creado_por)
         values ($1, $2, 'out', 'image', $3, $4, 'sent', $5)
         on conflict (wa_msg_id) do update set texto = excluded.texto, media_path = coalesce(excluded.media_path, public.wa_mensajes.media_path), creado_por = coalesce(excluded.creado_por, public.wa_mensajes.creado_por) returning *`,
        [destJid, waMsgId, capTxt, mediaPath || null, creadoPor || null]
      );
      msgRow = rows[0];
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
    emitir({ tipo: "mensaje", jid: destJid, mensaje: msgRow, fromMe: true });
    void marcarChatLeidoEnEvolution(destJid);
    return { jid: destJid, mensaje: msgRow };
  }

  async function enviarPagoBancoAChat({ jid, telefono, nombre, banco, montoTexto, creadoPor, pedidoId }) {
    const qr = await qrBancos.obtenerQrBanco(banco);
    const montoClean = String(montoTexto || "").trim().slice(0, 200);
    const caption = montoClean
      ? `Pago Móvil · ${qr.banco.nombre} (${qr.banco.codigo})\n${montoClean}\nEnvíanos el capture apenas realices el pago.`
      : `Pago Móvil · ${qr.banco.nombre} (${qr.banco.codigo})`;
    const imgRes = await enviarImagenAChat({
      jid,
      telefono,
      nombre,
      buffer: qr.buffer,
      mime: qr.mime,
      fileName: qr.fileName,
      mediaPath: qr.mediaPath,
      caption,
      creadoPor,
      pedidoId,
    });
    const txtRes = await enviarTextoAChat({
      jid: imgRes.jid,
      telefono,
      nombre,
      texto: qr.banco.linea,
      creadoPor,
      pedidoId,
    });
    return {
      ok: true,
      jid: txtRes.jid,
      banco: qr.banco.id,
      mensajes: [imgRes.mensaje, txtRes.mensaje],
    };
  }

  async function avisarEstadoSiAuto(eid, estado) {
    try {
      const { rows: cfg } = await pool.query("select estado, avisos_auto from public.wa_config where id = 1");
      if (!cfg[0]?.avisos_auto || cfg[0]?.estado !== "open" || !EVO_KEY) return;
      const { rows: ents } = await pool.query("select cliente, telefono from public.entregas where id = $1 limit 1", [eid]);
      const e = ents[0];
      const tel = normalizarTelefono(e?.telefono || "");
      if (!tel || tel.length < 10) return;
      const texto = estado === "en_camino"
        ? `¡Hola ${e.cliente || ""}! Tu pedido #${eid} de Pa'l Antojo ya salió del local con el repartidor. 🛵`
        : estado === "entregado"
          ? `¡Gracias por tu compra! Tu pedido #${eid} fue entregado. ¡Buen provecho! 🥟`
          : "";
      if (!texto) return;
      await enviarTextoAChat({ telefono: tel, nombre: e.cliente || "", texto, creadoPor: "sistema", pedidoId: eid });
    } catch (_) {}
  }

  async function manejarWa(req, res, url) {
    if (!url.pathname.startsWith("/api/wa/")) return false;

    // 1. Webhook entrante desde Evolution API (red interna Docker)
    if (req.method === "POST" && url.pathname === "/api/wa/webhook") {
      const sec = req.headers["x-wa-secreto"] || url.searchParams.get("secreto") || "";
      if (!igualSeguro(sec, webhookSecret)) return sendJson(res, 401, { message: "Secreto inválido." });
      const ev = await readJsonBody(req, 8 * 1024 * 1024);
      await procesarWebhook(ev);
      return sendJson(res, 200, { ok: true });
    }

    // 2. Todas las demás rutas exigen usuario autenticado
    const user = extraerBearer(req);
    if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." });

    const { rol, esAdmin } = await conSesionPg(user, async (c) => {
      const r = await c.query("select public.mi_rol() as rol, public.es_admin() as adm");
      return { rol: r.rows[0]?.rol || null, esAdmin: Boolean(r.rows[0]?.adm) };
    });
    if (!rol) return sendJson(res, 403, { message: "Sin permiso para acceder a WhatsApp." });

    // Stream SSE en tiempo real (usa fetch streaming con Authorization Bearer)
    if (req.method === "GET" && url.pathname === "/api/wa/stream") {
      const emailSub = String(user.email || "").toLowerCase();
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      });
      const sub = { res, email: emailSub, ping: null };
      const cerrarSub = () => {
        clearInterval(sub.ping);
        suscriptores.delete(sub);
      };
      sub.ping = setInterval(() => {
        try { res.write(": ping\n\n"); } catch (_) { cerrarSub(); }
      }, 25000);
      suscriptores.add(sub);
      req.on("close", cerrarSub);
      res.on("error", cerrarSub);
      res.write(`event: wa\ndata: ${JSON.stringify({ tipo: "hola" })}\n\n`);
      return true;
    }

    if (req.method === "GET" && url.pathname === "/api/wa/chats") {
      await asegurarColumnaBienvenidaAuto();
      const [{ rows: chats }, { rows: cfg }] = await Promise.all([
        pool.query("select jid, telefono, nombre, foto_path, ultimo_mensaje, ultimo_at, no_leidos, ultimo_pedido_id from public.wa_chats order by ultimo_at desc limit 150"),
        pool.query("select estado, numero, avisos_auto, bienvenida_auto, instancia from public.wa_config where id = 1"),
      ]);
      const c = cfg[0] || { estado: "close", numero: null, avisos_auto: false, bienvenida_auto: true, instancia: EVO_INSTANCE };
      if (EVO_KEY && c.estado === "open") {
        chats.slice(0, 15).forEach(ch => { void actualizarFotoPerfil(ch.jid, ch.telefono); });
      }
      return sendJson(res, 200, {
        config: { estado: c.estado, numero: c.numero, avisos_auto: Boolean(c.avisos_auto), bienvenida_auto: c.bienvenida_auto !== false, instancia: c.instancia, habilitado: Boolean(EVO_KEY) },
        chats,
      }, { "Cache-Control": "no-store" });
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/wa/mensajes")) {
      const jid = jidDeTelefono(url.searchParams.get("jid") || "");
      if (!jid) return sendJson(res, 400, { message: "Falta el chat." });
      if (url.searchParams.get("leer") === "1") {
        await pool.query("update public.wa_chats set no_leidos = 0 where jid = $1 and no_leidos > 0", [jid]);
        void marcarChatLeidoEnEvolution(jid);
        emitir({ tipo: "leido", jid });
      }
      const { rows } = await pool.query(
        "select id, chat_jid, wa_msg_id, direccion, tipo, texto, media_path, ubicacion, estado, creado_por, creado from public.wa_mensajes where chat_jid = $1 order by id desc limit 150",
        [jid]
      );
      return sendJson(res, 200, { jid, mensajes: rows.reverse() }, { "Cache-Control": "no-store" });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/leer") {
      const body = await readJsonBody(req, 16 * 1024);
      const jid = jidDeTelefono(body.jid || "");
      if (jid) {
        await pool.query("update public.wa_chats set no_leidos = 0 where jid = $1", [jid]);
        void marcarChatLeidoEnEvolution(jid);
        emitir({ tipo: "leido", jid });
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/enviar") {
      const body = await readJsonBody(req, 128 * 1024);
      const resEnv = await enviarTextoAChat({
        jid: body.jid,
        telefono: body.telefono,
        nombre: body.nombre,
        texto: body.texto,
        creadoPor: user.email,
        pedidoId: body.pedidoId || null,
      });
      return sendJson(res, 200, resEnv);
    }

    if (req.method === "POST" && url.pathname === "/api/wa/enviar-pago") {
      const body = await readJsonBody(req, 64 * 1024);
      const resPago = await enviarPagoBancoAChat({
        jid: body.jid,
        telefono: body.telefono,
        nombre: body.nombre,
        banco: body.banco,
        montoTexto: body.montoTexto || "",
        creadoPor: user.email,
        pedidoId: body.pedidoId || null,
      });
      return sendJson(res, 200, resPago);
    }

    if (req.method === "GET" && url.pathname === "/api/wa/bancos") {
      return sendJson(res, 200, { bancos: await qrBancos.listarBancos() }, { "Cache-Control": "no-store" });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/bancos-qr") {
      if (!esAdmin) return sendJson(res, 403, { message: "Solo Administración puede configurar los QR de pago." });
      const body = await readJsonBody(req, 4 * 1024 * 1024);
      if (body.reset) {
        await qrBancos.borrarQrCustom(body.banco);
      } else {
        await qrBancos.guardarQrCustom(body.banco, body.base64, body.mime);
      }
      return sendJson(res, 200, { ok: true, bancos: await qrBancos.listarBancos() });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/ocr") {
      const body = await readJsonBody(req, 7 * 1024 * 1024);
      const tipo = String(body.tipo || "").toLowerCase() === "usdt" ? "usdt" : "pm";
      let resOcr;
      if (body.mediaPath) {
        resOcr = await ocrMod.leerImagenArchivo(String(body.mediaPath), { tipo });
      } else if (body.base64) {
        resOcr = await ocrMod.leerImagenBase64(body.base64, body.mime, { sinCache: Boolean(body.sinCache), tipo });
      } else {
        return sendJson(res, 400, { message: "Falta la imagen a analizar." });
      }
      let comparacion;
      if (tipo === "usdt") {
        comparacion = compararPagoUsdtConPedido(resOcr.datos, Number(body.esperadoUsd) || 0);
        if (comparacion.montoUsd) resOcr.datos.montoUsd = comparacion.montoUsd;
      } else {
        comparacion = compararPagoConPedido(resOcr.datos, Number(body.esperadoBs) || 0);
        if (comparacion.montoBs) resOcr.datos.montoBs = comparacion.montoBs;
      }
      return sendJson(res, 200, {
        ok: true,
        tipo,
        texto: resOcr.texto,
        datos: resOcr.datos,
        comparacion,
        motor: resOcr.motor,
        ms: resOcr.ms || 0,
      });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/ocr-factura") {
      const body = await readJsonBody(req, 7 * 1024 * 1024);
      if (!body.base64) return sendJson(res, 400, { message: "Falta la foto de la factura." });
      const catalogo = Array.isArray(body.catalogo) ? body.catalogo.slice(0, 300) : [];
      const resOcr = await ocrMod.leerFacturaBase64(body.base64, body.mime, {
        sinCache: Boolean(body.sinCache),
        catalogo,
      });
      return sendJson(res, 200, {
        ok: true,
        texto: resOcr.texto,
        datos: resOcr.datos,
        motor: resOcr.motor,
        ms: resOcr.ms || 0,
      });
    }

    if (req.method === "GET" && url.pathname === "/api/wa/push-clave") {
      return sendJson(res, 200, {
        publica: (process.env.VAPID_PUBLICA || VAPID_PUBLICA_DEFECTO).trim(),
        activo: Boolean((process.env.VAPID_PRIVADA || "").trim()),
      }, { "Cache-Control": "no-store" });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/push-sub") {
      const body = await readJsonBody(req, 16 * 1024);
      const sub = body.sub;
      if (!sub || !endpointSeguro(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) {
        return sendJson(res, 400, { message: "Suscripción de notificaciones inválida." });
      }
      await asegurarTablaPush();
      await pool.query(
        `insert into public.wa_push_subs (endpoint, email, sub, actualizado)
         values ($1, $2, $3::jsonb, now())
         on conflict (endpoint) do update set
           email = excluded.email,
           sub = excluded.sub,
           actualizado = now()`,
        [sub.endpoint, user.email, JSON.stringify(sub)]
      );
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "DELETE" && url.pathname === "/api/wa/push-sub") {
      const body = await readJsonBody(req, 16 * 1024);
      if (body.endpoint) {
        await asegurarTablaPush();
        await pool.query("delete from public.wa_push_subs where endpoint = $1 and email = $2", [String(body.endpoint), user.email]);
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/wa/vincular") {
      const body = await readJsonBody(req, 32 * 1024);
      const jid = jidDeTelefono(body.jid || body.telefono || "");
      const pid = String(body.pedidoId || "").trim().slice(0, 80);
      if (jid && pid) {
        await pool.query("update public.wa_chats set ultimo_pedido_id = $1, no_leidos = 0, actualizado = now() where jid = $2", [pid, jid]);
        emitir({ tipo: "vinculado", jid, pedidoId: pid });
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "DELETE" && url.pathname === "/api/wa/chat") {
      if (!esAdmin) return sendJson(res, 403, { message: "Solo Administración puede borrar chats." });
      const body = await readJsonBody(req, 16 * 1024);
      const jid = jidDeTelefono(body.jid || url.searchParams.get("jid") || "");
      if (!jid) return sendJson(res, 400, { message: "Falta indicar el chat." });

      let borrado = false;
      const posiblesArchivos = [];
      const client = await pool.connect();
      try {
        await client.query("begin");
        const ch = await client.query("select foto_path from public.wa_chats where jid = $1 for update", [jid]);
        if (ch.rows[0]?.foto_path) posiblesArchivos.push(ch.rows[0].foto_path);
        const ms = await client.query("select distinct media_path from public.wa_mensajes where chat_jid = $1 and media_path is not null", [jid]);
        ms.rows.forEach(r => { if (r.media_path) posiblesArchivos.push(r.media_path); });
        const del = await client.query("delete from public.wa_chats where jid = $1 returning jid", [jid]);
        borrado = del.rows.length > 0;
        await client.query("commit");
      } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
      } finally {
        client.release();
      }

      if (borrado) {
        pfpChecked.delete(jid);
        emitir({ tipo: "chat_borrado", jid });

        const protegidos = new Set();
        try {
          const bancos = await qrBancos.listarBancos();
          bancos.forEach(b => { if (b.mediaPath) protegidos.add(b.mediaPath); });
        } catch (_) {}

        for (const nombre of [...new Set(posiblesArchivos)]) {
          if (!nombre || /^qr[_-]/i.test(nombre) || protegidos.has(nombre)) continue;
          const ref = await pool.query(
            "select 1 where exists (select 1 from public.wa_mensajes where media_path = $1) or exists (select 1 from public.wa_chats where foto_path = $1)",
            [nombre]
          ).catch(() => ({ rows: [1] }));
          if (ref.rows.length) continue;
          const abs = safeJoin(waDir, nombre);
          if (abs) {
            try { fs.unlinkSync(abs); } catch (_) {}
          }
        }
      }

      return sendJson(res, 200, { ok: true, jid, borrado });
    }

    if (req.method === "DELETE" && url.pathname === "/api/wa/mensaje") {
      if (!esAdmin) return sendJson(res, 403, { message: "Solo Administración puede borrar mensajes." });
      const body = await readJsonBody(req, 16 * 1024).catch(() => ({}));
      const id = Number(body.id || url.searchParams.get("id"));
      if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { message: "ID de mensaje inválido." });

      const found = await pool.query(
        "select id, chat_jid, wa_msg_id, direccion, media_path from public.wa_mensajes where id = $1 limit 1",
        [id]
      );
      const msg = found.rows[0];
      if (!msg) return sendJson(res, 404, { message: "Mensaje no encontrado." });

      let revocadoWa = false;
      let waError = "";
      if (msg.direccion === "out" && msg.wa_msg_id && EVO_KEY) {
        try {
          await evoFetch(`/chat/deleteMessageForEveryone/${encodeURIComponent(EVO_INSTANCE)}`, {
            method: "DELETE",
            body: JSON.stringify({ id: msg.wa_msg_id, remoteJid: msg.chat_jid, fromMe: true }),
          });
          revocadoWa = true;
        } catch (err) {
          waError = err?.message || "No se pudo revocar en WhatsApp";
        }
      }

      let ultimoMensaje = "";
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("delete from public.wa_mensajes where id = $1", [id]);
        const ult = await client.query(
          "select texto, tipo from public.wa_mensajes where chat_jid = $1 order by creado desc, id desc limit 1",
          [msg.chat_jid]
        );
        if (ult.rows[0]) {
          ultimoMensaje = ult.rows[0].texto || (ult.rows[0].tipo === "image" ? "📷 Imagen" : "");
        }
        await client.query("update public.wa_chats set ultimo_mensaje = $1, actualizado = now() where jid = $2", [ultimoMensaje.slice(0, 500), msg.chat_jid]);
        await client.query("commit");
      } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
      } finally {
        client.release();
      }

      if (msg.media_path && !/^qr[_-]/i.test(msg.media_path)) {
        const protegidos = new Set();
        try {
          const bancos = await qrBancos.listarBancos();
          bancos.forEach(b => { if (b.mediaPath) protegidos.add(b.mediaPath); });
        } catch (_) {}
        if (!protegidos.has(msg.media_path)) {
          const ref = await pool.query(
            "select 1 where exists (select 1 from public.wa_mensajes where media_path = $1) or exists (select 1 from public.wa_chats where foto_path = $1)",
            [msg.media_path]
          ).catch(() => ({ rows: [1] }));
          if (!ref.rows.length) {
            const abs = safeJoin(waDir, msg.media_path);
            if (abs) {
              try { fs.unlinkSync(abs); } catch (_) {}
            }
          }
        }
      }

      emitir({ tipo: "mensaje_borrado", jid: msg.chat_jid, id: msg.id, ultimoMensaje });
      return sendJson(res, 200, { ok: true, id: msg.id, jid: msg.chat_jid, revocadoWa, waError });
    }

    if (req.method === "GET" && url.pathname.startsWith("/api/wa/media/")) {
      const nombre = decodeURIComponent(url.pathname.slice("/api/wa/media/".length));
      const file = safeJoin(waDir, nombre);
      if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return sendJson(res, 404, { message: "Archivo no encontrado." });
      }
      const ext = path.extname(file).toLowerCase();
      streamArchivo(file, res, 200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
      });
      return true;
    }

    if (url.pathname === "/api/wa/instancia") {
      if (!esAdmin) return sendJson(res, 403, { message: "Solo Administración puede configurar la conexión WhatsApp." });
      await asegurarColumnaBienvenidaAuto();
      if (req.method === "GET") {
        let evoInfo = null;
        if (EVO_KEY) {
          try { evoInfo = await evoFetch(`/instance/connectionState/${encodeURIComponent(EVO_INSTANCE)}`); } catch (_) {}
          const st = evoInfo?.instance?.state;
          if (st) await pool.query("update public.wa_config set estado = $1, qr_base64 = case when $1 = 'open' then null else qr_base64 end, actualizado = now() where id = 1", [st]);
        }
        const { rows } = await pool.query("select instancia, estado, qr_base64, numero, avisos_auto, bienvenida_auto from public.wa_config where id = 1");
        return sendJson(res, 200, { ...rows[0], bienvenida_auto: rows[0]?.bienvenida_auto !== false, habilitado: Boolean(EVO_KEY) }, { "Cache-Control": "no-store" });
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req, 32 * 1024);
        if (body.accion === "avisos_auto") {
          const on = Boolean(body.valor);
          await pool.query("update public.wa_config set avisos_auto = $1, actualizado = now() where id = 1", [on]);
          return sendJson(res, 200, { ok: true, avisos_auto: on });
        }
        if (body.accion === "bienvenida_auto") {
          const on = Boolean(body.valor);
          await pool.query("update public.wa_config set bienvenida_auto = $1, actualizado = now() where id = 1", [on]);
          return sendJson(res, 200, { ok: true, bienvenida_auto: on });
        }
        if (body.accion === "desconectar") {
          await evoFetch(`/instance/logout/${encodeURIComponent(EVO_INSTANCE)}`, { method: "DELETE" }).catch(() => {});
          await pool.query("update public.wa_config set estado = 'close', qr_base64 = null, actualizado = now() where id = 1");
          emitir({ tipo: "estado", estado: "close", qr_base64: null });
          return sendJson(res, 200, { estado: "close", qr_base64: null });
        }
        // conectar / generar QR
        const creado = await asegurarInstancia();
        let qr = creado?.qrcode?.base64 || "";
        let estado = creado?.instance?.state || "connecting";
        if (!qr) {
          const con = await evoFetch(`/instance/connect/${encodeURIComponent(EVO_INSTANCE)}`);
          qr = con?.base64 || con?.code || "";
          if (con?.instance?.state) estado = con.instance.state;
        }
        if (qr && !qr.startsWith("data:")) qr = qr.length > 200 ? "data:image/png;base64," + qr : qr;
        await pool.query("update public.wa_config set estado = $1, qr_base64 = nullif($2, ''), actualizado = now() where id = 1", [estado, qr]);
        const { rows } = await pool.query("select instancia, estado, qr_base64, numero, avisos_auto, bienvenida_auto from public.wa_config where id = 1");
        return sendJson(res, 200, { ...rows[0], bienvenida_auto: rows[0]?.bienvenida_auto !== false, habilitado: true });
      }
    }

    return sendJson(res, 404, { message: "Ruta de WhatsApp no encontrada." });
  }

  return { manejarWa, avisarEstadoSiAuto, revocarUsuario };
}

module.exports = { crearModuloWa, textoDeMensaje, normalizarTelefono, jidDeTelefono };
