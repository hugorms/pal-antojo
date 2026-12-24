// Conciliación automática de Pago Móvil desde correos Gmail (Google Apps Script -> Webhook VPS)
// Soporta Banco de Venezuela (BDV), Bancamiga y otros bancos venezolanos.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const TELEFONOS_PROPIOS = new Set(["04127468217", "04127468216"]);
const CEDULAS_PROPIAS = new Set(["27853152"]);
const TOLERANCIA_BS = 1.01;
const MAX_CORREOS_LOTE = 30;
const MAX_CUERPO_LEN = 16000;

const BANCOS_CORREO = [
  ["Venezuela", /\b(?:banco\s+de\s+venezuela|bdvenl[ií]nea|pagom[oó]vil\s*bdv|bancodevenezuela|bdv|0102)\b/i],
  ["Bancamiga", /\b(?:bancamiga(?:\s*suite)?|0172)\b/i],
  ["Banesco", /\b(?:banesco(?:\s*m[oó]vil)?|0134)\b/i],
  ["Mercantil", /\b(?:mercantil|t-?pago|0105)\b/i],
  ["Provincial", /\b(?:provincial|bbva|dinero\s+r[aá]pido|0108)\b/i],
  ["BNC", /\b(?:bnc|banco\s+nacional\s+de\s+cr[eé]dito|0191)\b/i],
  ["Tesoro", /\b(?:banco\s+del\s+tesoro|tesoro|0163)\b/i],
  ["Bicentenario", /\b(?:bicentenario|bdt|banco\s+digital\s+de\s+los\s+trabajadores|0175)\b/i],
  ["Bancaribe", /\b(?:bancaribe|0114)\b/i],
  ["BFC", /\b(?:bfc|fondo\s+com[uú]n|0151)\b/i],
  ["Exterior", /\b(?:banco\s+exterior|exterior|0115)\b/i],
  ["Plaza", /\b(?:banco\s+plaza|plaza|0138)\b/i],
  ["Activo", /\b(?:banco\s+activo|activo|0171)\b/i],
  ["Banplus", /\b(?:banplus|0174)\b/i],
];

function secretDesdeEnv() {
  const env = (process.env.BANCO_WEBHOOK_SECRET || "").trim();
  return env.length >= 16 ? env : "";
}

function rutaArchivoSecret(dataDir) {
  return path.join(dataDir, ".banco_webhook_secret");
}

function obtenerBancoSecret(dataDir) {
  const env = secretDesdeEnv();
  if (env) return { secret: env, desdeEnv: true };
  const f = rutaArchivoSecret(dataDir);
  try {
    const s = fs.readFileSync(f, "utf8").trim();
    if (s.length >= 24) return { secret: s, desdeEnv: false };
  } catch (_) {}
  const nuevo = crypto.randomBytes(24).toString("hex");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(f, nuevo, { mode: 0o600 });
  return { secret: nuevo, desdeEnv: false };
}

function rotarBancoSecret(dataDir) {
  if (secretDesdeEnv()) return { secret: secretDesdeEnv(), desdeEnv: true, rotado: false };
  const nuevo = crypto.randomBytes(24).toString("hex");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(rutaArchivoSecret(dataDir), nuevo, { mode: 0o600 });
  return { secret: nuevo, desdeEnv: false, rotado: true };
}

function igualSeguro(a, b) {
  const ba = Buffer.from(String(a || ""));
  const bb = Buffer.from(String(b || ""));
  if (!ba.length || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function decodificarEntidadesHtml(s) {
  return String(s || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&aacute;/gi, "á").replace(/&eacute;/gi, "é").replace(/&iacute;/gi, "í").replace(/&oacute;/gi, "ó").replace(/&uacute;/gi, "ú")
    .replace(/&ntilde;/gi, "ñ").replace(/&deg;/gi, "°").replace(/&ordm;/gi, "º")
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 65535 ? String.fromCharCode(code) : " ";
    });
}

function limpiarTextoCorreo(raw) {
  let s = String(raw || "").slice(0, MAX_CUERPO_LEN);
  if (/<[a-z][\s\S]*>/i.test(s)) {
    s = s
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
      .replace(/<\/(?:td|th)\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, " ");
  }
  s = decodificarEntidadesHtml(s)
    .replace(/\r/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return s;
}

function parsearNumeroBs(raw) {
  let s = String(raw || "").replace(/\s+/g, "").replace(/[^\d.,]/g, "").replace(/^[.,]+|[.,]+$/g, "");
  if (!s) return 0;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      s = s.slice(0, lastComma).replace(/[.,]/g, "") + "." + s.slice(lastComma + 1);
    } else {
      s = s.slice(0, lastDot).replace(/[.,]/g, "") + "." + s.slice(lastDot + 1);
    }
  } else if (lastComma > -1) {
    const dec = s.length - lastComma - 1;
    if (dec === 1 || dec === 2) s = s.slice(0, lastComma).replace(/,/g, "") + "." + s.slice(lastComma + 1);
    else s = s.replace(/,/g, "");
  } else if (lastDot > -1) {
    const dec = s.length - lastDot - 1;
    if (dec === 1 || dec === 2) s = s.slice(0, lastDot).replace(/\./g, "") + "." + s.slice(lastDot + 1);
    else s = s.replace(/\./g, "");
  }
  const n = parseFloat(s);
  if (!Number.isFinite(n) || n <= 0 || n > 1e10) return 0;
  return Math.round(n * 100) / 100;
}

function fmtBs(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " Bs";
}

function normalizarTelefonoVe(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  let m = d.match(/^58(4(?:12|14|24|16|26|22)\d{7})$/);
  if (m) return "0" + m[1];
  m = d.match(/^(4(?:12|14|24|16|26|22)\d{7})$/);
  if (m) return "0" + m[1];
  m = d.match(/^(04(?:12|14|24|16|26|22)\d{7})$/);
  return m ? m[1] : "";
}

function esTelefonoODocumento(dig) {
  if (/^(?:0?4(?:12|14|24|16|26|22)\d{7}|584(?:12|14|24|16|26|22)\d{7})$/.test(dig)) return true;
  if (CEDULAS_PROPIAS.has(dig)) return true;
  if (/^(?:202\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])202\d)$/.test(dig)) return true;
  return false;
}

function detectarBanco(meta) {
  for (const [nombre, re] of BANCOS_CORREO) {
    if (re.test(meta)) return nombre;
  }
  return "Banco";
}

function extraerMontoBs(texto) {
  const numTok = "(\\d{1,3}(?:[.,]\\d{3})*(?:[.,]\\d{1,2})|\\d+(?:[.,]\\d{1,2})?)";
  const patrones = [
    new RegExp(`(?:monto|importe|valor|total|por\\s+un\\s+monto\\s+de|por\\s+la\\s+cantidad\\s+de|acreditad[oa]|abonad[oa]|recibid[oa])[^\\d\\n]{0,28}(?:bs\\.?s?\\.?|ves)?\\s*${numTok}`, "i"),
    new RegExp(`(?:bs\\.?s?\\.?|ves)\\s*${numTok}`, "i"),
    new RegExp(`${numTok}\\s*(?:bs\\.?s?\\.?|ves)\\b`, "i"),
  ];
  for (const re of patrones) {
    const m = texto.match(re);
    if (m && m[1]) {
      const val = parsearNumeroBs(m[1]);
      if (val > 0) return val;
    }
  }
  return 0;
}

function extraerReferencia(texto, montoBs) {
  const montoDigs = montoBs > 0 ? String(Math.round(montoBs)) : "";
  const reEtiq = /(?:referencia|nro\.?\s*(?:de\s*)?(?:referencia|operaci[oó]n|comprobante|transacci[oó]n)|n[uú]mero\s*(?:de\s*)?(?:referencia|operaci[oó]n|comprobante)|ref\.?|operaci[oó]n|comprobante)\s*(?:n[°º#.:]*)?\s*[:#\-]?\s*([0-9][0-9\-\s]{3,22})/gi;
  let m;
  while ((m = reEtiq.exec(texto)) !== null) {
    const d = String(m[1] || "").replace(/\D/g, "");
    if (d.length >= 4 && d.length <= 20 && !esTelefonoODocumento(d) && d !== montoDigs) {
      return d;
    }
  }
  const tokens = texto.match(/\b\d{6,16}\b/g) || [];
  for (const tok of tokens) {
    if (!esTelefonoODocumento(tok) && tok !== montoDigs && !/^0+$/.test(tok)) {
      return tok;
    }
  }
  return "";
}

function extraerTelefonoOrigen(texto) {
  const matches = texto.match(/(?:\+?58[\s.-]*)?\(?0?4(?:12|14|24|16|26|22)\)?(?:[\s.-]*\d){7}\b/g) || [];
  for (const raw of matches) {
    const tel = normalizarTelefonoVe(raw);
    if (tel && !TELEFONOS_PROPIOS.has(tel)) return tel;
  }
  return "";
}

function ultimosDigitosRef(ref, n = 6) {
  const d = String(ref || "").replace(/\D/g, "");
  return d.length >= n ? d.slice(-n) : d;
}

function parsearCorreoPagoMovil({ remitente = "", asunto = "", cuerpo = "", fecha = "" } = {}) {
  const rem = String(remitente || "").trim().slice(0, 240);
  const asu = limpiarTextoCorreo(asunto).slice(0, 280);
  const cue = limpiarTextoCorreo(cuerpo);
  const texto = [asu, cue].filter(Boolean).join("\n");
  const meta = [rem, asu, cue].filter(Boolean).join("\n");
  const banco = detectarBanco(meta);
  const resumen = texto.replace(/\s+/g, " ").trim().slice(0, 260);

  const esEntrante = /(?:recibid[oa]|recibiste|ha\s+recibido|abono|acreditad[oa]|cr[eé]dito\s+(?:en\s+cuenta|por\s+pago)|te\s+(?:han\s+)?enviad[oa]|pago\s+m[oó]vil\s+recibido|p2c\s+recibid|ingreso\s+(?:por\s+)?pago\s*m[oó]vil)/i.test(texto);
  const esSaliente = /(?:has\s+realizad[oa]|realizaste|enviaste|enviad[oa]\s+exitosamente|pago\s+m[oó]vil\s+enviad[oa]|d[eé]bito\s+(?:en\s+cuenta|por\s+pago)|cargo\s+en\s+cuenta|compra\s+con\s+tarjeta|punto\s+de\s+venta|biopago|clave\s+din[aá]mica|c[oó]digo\s+de\s+(?:verificaci[oó]n|seguridad)|inicio\s+de\s+sesi[oó]n|acceso\s+a\s+tu\s+cuenta|transferencia\s+enviada|retiro\s+por)/i.test(texto);

  if (esSaliente && !esEntrante) {
    return {
      banco,
      refCompleta: "",
      ref6: "",
      montoBs: 0,
      telefono: "",
      fechaCorreo: String(fecha || "").slice(0, 80),
      remitente: rem,
      asunto: asu,
      resumen,
      ignorado: true,
      estadoInicial: "ignorado",
      motivo: "Operación saliente o aviso de seguridad",
    };
  }

  const montoBs = extraerMontoBs(texto);
  const refCompleta = extraerReferencia(texto, montoBs);
  const ref6 = ultimosDigitosRef(refCompleta, 6);
  const telefono = extraerTelefonoOrigen(texto);
  const sinDatos = !(montoBs > 0 && ref6.length >= 4);

  return {
    banco,
    refCompleta,
    ref6,
    montoBs,
    telefono,
    fechaCorreo: String(fecha || "").slice(0, 80),
    remitente: rem,
    asunto: asu,
    resumen,
    ignorado: false,
    estadoInicial: sinDatos ? "sin_datos" : "sin_cruzar",
    motivo: sinDatos ? "No se pudo extraer monto Bs y referencia" : "",
  };
}

function pagoMontoBs(pago) {
  if (!pago || typeof pago !== "object") return 0;
  const bs = Number(pago.bs) || 0;
  if (bs > 0) return Math.round(bs * 100) / 100;
  const usd = Number(pago.usd) || 0;
  const tasa = Number(pago.tasa) || 0;
  if (usd > 0 && tasa > 0) return Math.round(usd * tasa * 100) / 100;
  return 0;
}

function refsCoinciden(refCorreo, refPago) {
  const a = String(refCorreo || "").replace(/\D/g, "");
  const b = String(refPago || "").replace(/\D/g, "");
  if (a.length < 4 || b.length < 4) return { ok: false, exacta6: false };
  if (a.length >= 6 && b.length >= 6) {
    if (a === b || a.slice(-6) === b.slice(-6)) return { ok: true, exacta6: true };
    return { ok: false, exacta6: false };
  }
  const larga = a.length >= b.length ? a : b;
  const corta = a.length >= b.length ? b : a;
  if (larga.endsWith(corta)) return { ok: true, exacta6: false };
  return { ok: false, exacta6: false };
}

function evaluarCrucePago({ montoCorreo, refCorreo, pago }) {
  if (!pago || typeof pago !== "object") return { coincide: false };
  if (pago.forma !== "Pago móvil" || pago.anulado) return { coincide: false };
  if (pago.estadoBanco === "verificado" || pago.estadoBanco === "rechazado" || pago.revisado) {
    return { coincide: false };
  }
  const mRef = refsCoinciden(refCorreo, pago.ref);
  if (!mRef.ok) return { coincide: false };

  const correoBs = Math.round((Number(montoCorreo) || 0) * 100) / 100;
  const pBs = pagoMontoBs(pago);
  if (correoBs <= 0) return { coincide: false };

  if (pBs <= 0) {
    if (!mRef.exacta6) return { coincide: false };
    return {
      coincide: true,
      accion: "verificado",
      estadoBanco: "verificado",
      revisado: true,
      motivoBanco: "",
      detalle: "Coincide referencia (registro sin monto Bs)",
    };
  }

  const diff = Math.round((correoBs - pBs) * 100) / 100;
  if (Math.abs(diff) <= TOLERANCIA_BS) {
    return {
      coincide: true,
      accion: "verificado",
      estadoBanco: "verificado",
      revisado: true,
      motivoBanco: "",
      detalle: "Monto y referencia exactos",
    };
  }
  if (diff > TOLERANCIA_BS) {
    if (!mRef.exacta6) return { coincide: false };
    return {
      coincide: true,
      accion: "verificado",
      estadoBanco: "verificado",
      revisado: true,
      motivoBanco: "",
      detalle: `En banco cayó más (${fmtBs(correoBs)} vs ${fmtBs(pBs)})`,
    };
  }
  // diff < -TOLERANCIA_BS (en banco cayó menos de lo anotado)
  if (!mRef.exacta6) return { coincide: false };
  return {
    coincide: true,
    accion: "monto_menor",
    estadoBanco: "rechazado",
    revisado: false,
    motivoBanco: `En banco cayó ${fmtBs(correoBs)} (anotado: ${fmtBs(pBs)})`,
    detalle: `Monto menor en banco (${fmtBs(correoBs)} vs ${fmtBs(pBs)})`,
  };
}

function esIdPedido(id) {
  const s = String(id || "");
  if (!s || s.includes(":")) return false;
  return s !== "inv" && s !== "personal";
}

function construirAppsScript({ webhookUrl, secret }) {
  const urlEsc = String(webhookUrl || "https://palantojo.piramide.com.ve/api/banco/correo").replace(/"/g, '\\"');
  const secEsc = String(secret || "PEGA_AQUI_TU_CLAVE_SECRETA").replace(/"/g, '\\"');
  return `// Pa'l Antojo · Verificación automática de Pago Móvil desde Gmail (100% gratis)
// Pega este código en https://script.google.com y ejecuta: instalarActivadorCadaMinuto()

const WEBHOOK_URL = "${urlEsc}";
const BANCO_SECRET = "${secEsc}";
const ETIQUETA_PROCESADO = "PalAntojoProcesado";
const BUSQUEDA = 'newer_than:2d ("pago movil" OR "pago móvil" OR "pagomovil" OR "bdvenlinea" OR "bancodevenezuela" OR "bancamiga" OR "p2p" OR "p2c") -label:' + ETIQUETA_PROCESADO;

function obtenerEtiqueta_() {
  return GmailApp.getUserLabelByName(ETIQUETA_PROCESADO) || GmailApp.createLabel(ETIQUETA_PROCESADO);
}

function leerProcesados_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty("pa_msg_ids") || "[]";
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function guardarProcesados_(lista) {
  const recorte = lista.slice(-300);
  PropertiesService.getScriptProperties().setProperty("pa_msg_ids", JSON.stringify(recorte));
}

function revisarCorreosPagoMovil() {
  const etiqueta = obtenerEtiqueta_();
  const threads = GmailApp.search(BUSQUEDA, 0, 25);
  if (!threads.length) return;

  const vistosArr = leerProcesados_();
  const vistos = {};
  vistosArr.forEach(function (id) { vistos[id] = true; });

  const correos = [];
  const hilosAfectados = [];

  threads.forEach(function (thread) {
    let tieneNuevos = false;
    thread.getMessages().forEach(function (msg) {
      const id = msg.getId();
      if (vistos[id]) return;
      tieneNuevos = true;
      const cuerpoPlano = (msg.getPlainBody() || "").trim();
      const cuerpo = cuerpoPlano || (msg.getBody() || "");
      correos.push({
        msgId: id,
        remitente: msg.getFrom() || "",
        asunto: msg.getSubject() || "",
        cuerpo: cuerpo.slice(0, 8000),
        fecha: msg.getDate() ? msg.getDate().toISOString() : "",
      });
    });
    if (tieneNuevos) hilosAfectados.push(thread);
  });

  if (!correos.length) {
    threads.forEach(function (t) { t.addLabel(etiqueta); });
    return;
  }

  for (let i = 0; i < correos.length; i += 20) {
    const lote = correos.slice(i, i + 20);
    const resp = UrlFetchApp.fetch(WEBHOOK_URL, {
      method: "post",
      contentType: "application/json",
      headers: { "X-Banco-Secret": BANCO_SECRET },
      payload: JSON.stringify({ correos: lote }),
      muteHttpExceptions: true,
    });
    const code = resp.getResponseCode();
    if (code < 200 || code >= 300) {
      Logger.log("Error enviando a Pa'l Antojo (" + code + "): " + resp.getContentText());
      return;
    }
    const json = JSON.parse(resp.getContentText() || "{}");
    if (!json.ok) {
      Logger.log("Respuesta inválida de Pa'l Antojo: " + resp.getContentText());
      return;
    }
    lote.forEach(function (c) {
      if (!vistos[c.msgId]) {
        vistos[c.msgId] = true;
        vistosArr.push(c.msgId);
      }
    });
  }

  guardarProcesados_(vistosArr);
  hilosAfectados.forEach(function (t) { t.addLabel(etiqueta); });
  Logger.log("Procesados " + correos.length + " correo(s) en Pa'l Antojo.");
}

function instalarActivadorCadaMinuto() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === "revisarCorreosPagoMovil") {
      ScriptApp.deleteTrigger(tr);
    }
  });
  ScriptApp.newTrigger("revisarCorreosPagoMovil").timeBased().everyMinutes(1).create();
  revisarCorreosPagoMovil();
  Logger.log("Listo: activador instalado cada 1 minuto.");
}
`;
}

function construirWebhookUrl(req) {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "palantojo.piramide.com.ve").split(",")[0].trim();
  const protoHdr = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const esLocal = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host);
  const proto = protoHdr || (esLocal ? "http" : "https");
  return `${proto}://${host}/api/banco/correo`;
}

function crearModuloBancoAuto({ pool, dataDir, extraerBearer, conSesionPg, readJsonBody, sendJson }) {
  async function exigirAdmin(req, res) {
    const user = extraerBearer(req);
    if (!user) {
      sendJson(res, 401, { ok: false, message: "Vuelve a entrar." });
      return null;
    }
    const ok = await conSesionPg(user, async (c) => {
      const { rows } = await c.query("select public.es_admin() as ok");
      return Boolean(rows[0] && rows[0].ok);
    });
    if (!ok) {
      sendJson(res, 403, { ok: false, message: "Solo Administración puede configurar la verificación automática." });
      return null;
    }
    return user;
  }

  async function aplicarCruceTransaccional(correoRow, registroId, tipo, pagoId, evalRes) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const { rows: cRows } = await client.query(
        "select id, estado, banco from public.banco_correos where id = $1 for update",
        [correoRow.id]
      );
      if (!cRows.length || cRows[0].estado !== "sin_cruzar") {
        await client.query("rollback");
        return null;
      }
      const { rows: rRows } = await client.query(
        "select id, datos from public.registros where id = $1 for update",
        [registroId]
      );
      if (!rRows.length || !rRows[0].datos || typeof rRows[0].datos !== "object") {
        await client.query("rollback");
        return null;
      }
      const datos = rRows[0].datos;
      if (tipo === "pedido" && (datos.devuelto || datos.estado === "devuelto")) {
        await client.query("rollback");
        return null;
      }
      const lista = tipo === "deuda" ? datos.abonos : datos.pagos;
      if (!Array.isArray(lista)) {
        await client.query("rollback");
        return null;
      }
      const item = lista.find((y) => y && y.id === pagoId);
      const recheck = evaluarCrucePago({
        montoCorreo: Number(correoRow.monto_bs) || 0,
        refCorreo: correoRow.ref_completa || correoRow.ref6,
        pago: item,
      });
      if (!recheck.coincide) {
        await client.query("rollback");
        return null;
      }
      const ahora = Date.now();
      const bancoNombre = cRows[0].banco || correoRow.banco || "Correo";
      item.revisado = recheck.revisado;
      item.estadoBanco = recheck.estadoBanco;
      item.motivoBanco = recheck.motivoBanco;
      item.revisadoPor = `Auto · ${bancoNombre}`;
      item.revisadoT = ahora;
      datos.rev = (Number(datos.rev) || 0) + 1;
      datos.actualizado = ahora;

      await client.query("update public.registros set datos = $2::jsonb where id = $1", [
        registroId,
        JSON.stringify(datos),
      ]);
      await client.query(
        `update public.banco_correos
         set estado = $2, cruzado_tipo = $3, cruzado_id = $4, cruzado_pid = $5, detalle = $6, cruzado_en = now()
         where id = $1`,
        [correoRow.id, recheck.accion, tipo, registroId, pagoId, recheck.detalle || evalRes.detalle || ""]
      );
      await client.query("commit");
      return {
        accion: recheck.accion,
        tipo,
        cruzadoId: registroId,
        cruzadoPid: pagoId,
        detalle: recheck.detalle,
      };
    } catch (e) {
      await client.query("rollback").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  async function intentarCruzarCorreo(correoRow) {
    if (!correoRow || correoRow.estado !== "sin_cruzar") return null;
    const refCorreo = correoRow.ref_completa || correoRow.ref6 || "";
    if (String(refCorreo).replace(/\D/g, "").length < 4 || !(Number(correoRow.monto_bs) > 0)) return null;

    const { rows } = await pool.query(
      `select id, datos from public.registros
       where actualizado > now() - interval '48 hours'
         and (id like 'deu:%' or (id not like '%:%' and id not in ('inv', 'personal')))
       order by actualizado desc
       limit 400`
    );

    const pedidosRows = [];
    const deudasRows = [];
    for (const r of rows) {
      if (String(r.id).startsWith("deu:")) deudasRows.push(r);
      else if (esIdPedido(r.id)) pedidosRows.push(r);
    }

    for (const r of pedidosRows) {
      const d = r.datos;
      if (!d || d.devuelto || !Array.isArray(d.pagos)) continue;
      for (const p of d.pagos) {
        const ev = evaluarCrucePago({ montoCorreo: correoRow.monto_bs, refCorreo, pago: p });
        if (ev.coincide) {
          const applied = await aplicarCruceTransaccional(correoRow, r.id, "pedido", p.id, ev);
          if (applied) return applied;
        }
      }
    }

    for (const r of deudasRows) {
      const d = r.datos;
      if (!d || !Array.isArray(d.abonos)) continue;
      for (const ab of d.abonos) {
        const ev = evaluarCrucePago({ montoCorreo: correoRow.monto_bs, refCorreo, pago: ab });
        if (ev.coincide) {
          const applied = await aplicarCruceTransaccional(correoRow, r.id, "deuda", ab.id, ev);
          if (applied) return applied;
        }
      }
    }

    return null;
  }

  async function cruzarRegistrosGuardados(ids) {
    const lista = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x || "")).filter((id) => id.startsWith("deu:") || esIdPedido(id)))];
    if (!lista.length) return { verificados: 0, montoMenor: 0 };

    const { rows: correos } = await pool.query(
      `select id, banco, ref_completa, ref6, monto_bs, estado
       from public.banco_correos
       where estado = 'sin_cruzar' and recibido_en > now() - interval '48 hours'
       order by recibido_en desc
       limit 150`
    );
    if (!correos.length) return { verificados: 0, montoMenor: 0 };

    const { rows: regs } = await pool.query(
      "select id, datos from public.registros where id = any($1::text[])",
      [lista]
    );
    const usados = new Set();
    let verificados = 0;
    let montoMenor = 0;

    for (const r of regs) {
      const d = r.datos;
      if (!d || typeof d !== "object") continue;
      const tipo = String(r.id).startsWith("deu:") ? "deuda" : "pedido";
      if (tipo === "pedido" && d.devuelto) continue;
      const items = tipo === "deuda" ? d.abonos : d.pagos;
      if (!Array.isArray(items)) continue;
      for (const item of items) {
        if (!item || item.forma !== "Pago móvil" || item.anulado || item.estadoBanco || item.revisado) continue;
        for (const c of correos) {
          if (usados.has(c.id)) continue;
          const ev = evaluarCrucePago({
            montoCorreo: c.monto_bs,
            refCorreo: c.ref_completa || c.ref6,
            pago: item,
          });
          if (ev.coincide) {
            const applied = await aplicarCruceTransaccional(c, r.id, tipo, item.id, ev);
            if (applied) {
              usados.add(c.id);
              if (applied.accion === "verificado") verificados++;
              else if (applied.accion === "monto_menor") montoMenor++;
              break;
            }
          }
        }
      }
    }
    return { verificados, montoMenor };
  }

  async function reintentarSinCruzar() {
    const { rows } = await pool.query(
      `select id, banco, ref_completa, ref6, monto_bs, estado
       from public.banco_correos
       where estado = 'sin_cruzar' and recibido_en > now() - interval '48 hours'
       order by recibido_en asc
       limit 150`
    );
    let verificados = 0;
    let montoMenor = 0;
    for (const row of rows) {
      const res = await intentarCruzarCorreo(row);
      if (res && res.accion === "verificado") verificados++;
      else if (res && res.accion === "monto_menor") montoMenor++;
    }
    return { revisados: rows.length, verificados, montoMenor };
  }

  async function manejarBancoAuto(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith("/api/banco/")) return false;

    if (p === "/api/banco/correo" && req.method === "POST") {
      const { secret } = obtenerBancoSecret(dataDir);
      const provisto = String(req.headers["x-banco-secret"] || "").trim();
      if (!igualSeguro(provisto, secret)) {
        sendJson(res, 401, { ok: false, message: "Clave secreta inválida." });
        return true;
      }
      const body = await readJsonBody(req, 512 * 1024);
      const crudos = Array.isArray(body.correos) ? body.correos : [body];
      const lote = crudos.slice(0, MAX_CORREOS_LOTE);
      const resumen = { ok: true, procesados: 0, verificados: 0, montoMenor: 0, sinCruzar: 0, ignorados: 0, duplicados: 0, resultados: [] };

      for (const item of lote) {
        if (!item || typeof item !== "object") continue;
        const remitente = String(item.remitente || item.from || "").trim();
        const asunto = String(item.asunto || item.subject || "").trim();
        const cuerpo = String(item.cuerpo || item.body || item.texto || "").trim();
        const fecha = String(item.fecha || item.date || "").trim();
        if (!asunto && !cuerpo) continue;

        let msgId = String(item.msgId || item.id || "").trim().slice(0, 120);
        if (!msgId) {
          msgId = "h_" + crypto.createHash("sha256").update([remitente, asunto, fecha, cuerpo.slice(0, 500)].join("|")).digest("hex").slice(0, 32);
        }

        const parsed = parsearCorreoPagoMovil({ remitente, asunto, cuerpo, fecha });
        const { rows: ins } = await pool.query(
          `insert into public.banco_correos
            (msg_id, banco, ref_completa, ref6, monto_bs, telefono, fecha_correo, remitente, asunto, resumen, estado, detalle)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           on conflict (msg_id) do nothing
           returning id, banco, ref_completa, ref6, monto_bs, estado`,
          [
            msgId,
            parsed.banco,
            parsed.refCompleta,
            parsed.ref6,
            parsed.montoBs,
            parsed.telefono,
            parsed.fechaCorreo,
            parsed.remitente,
            parsed.asunto,
            parsed.resumen,
            parsed.estadoInicial,
            parsed.motivo || "",
          ]
        );
        if (!ins.length) {
          resumen.duplicados++;
          resumen.resultados.push({ msgId, duplicado: true });
          continue;
        }
        resumen.procesados++;
        const row = ins[0];
        if (row.estado === "ignorado" || row.estado === "sin_datos") {
          resumen.ignorados++;
          resumen.resultados.push({ msgId, estado: row.estado, banco: row.banco, ref6: row.ref6, montoBs: Number(row.monto_bs) });
          continue;
        }
        const cruce = await intentarCruzarCorreo(row);
        if (cruce && cruce.accion === "verificado") {
          resumen.verificados++;
          resumen.resultados.push({ msgId, estado: "verificado", banco: row.banco, ref6: row.ref6, montoBs: Number(row.monto_bs), cruzadoId: cruce.cruzadoId });
        } else if (cruce && cruce.accion === "monto_menor") {
          resumen.montoMenor++;
          resumen.resultados.push({ msgId, estado: "monto_menor", banco: row.banco, ref6: row.ref6, montoBs: Number(row.monto_bs), cruzadoId: cruce.cruzadoId });
        } else {
          resumen.sinCruzar++;
          resumen.resultados.push({ msgId, estado: "sin_cruzar", banco: row.banco, ref6: row.ref6, montoBs: Number(row.monto_bs) });
        }
      }

      sendJson(res, 200, resumen);
      return true;
    }

    if (p === "/api/banco/auto/config" && req.method === "GET") {
      if (!(await exigirAdmin(req, res))) return true;
      const { secret, desdeEnv } = obtenerBancoSecret(dataDir);
      const webhookUrl = construirWebhookUrl(req);
      const scriptCodigo = construirAppsScript({ webhookUrl, secret });

      const { rows: statsRows } = await pool.query(
        `select
           count(*) filter (where estado = 'verificado' and recibido_en > now() - interval '48 hours')::int as verificados,
           count(*) filter (where estado = 'monto_menor' and recibido_en > now() - interval '48 hours')::int as monto_menor,
           count(*) filter (where estado = 'sin_cruzar' and recibido_en > now() - interval '48 hours')::int as sin_cruzar,
           count(*) filter (where recibido_en > now() - interval '48 hours')::int as total,
           max(recibido_en) as ultimo_recibido
         from public.banco_correos`
      );
      const { rows: recientes } = await pool.query(
        `select id, banco, ref_completa, ref6, monto_bs, telefono, asunto, estado, cruzado_tipo, cruzado_id, detalle, recibido_en
         from public.banco_correos
         where estado <> 'ignorado'
         order by recibido_en desc
         limit 25`
      );
      const st = statsRows[0] || {};
      sendJson(res, 200, {
        ok: true,
        webhookUrl,
        secret,
        desdeEnv,
        scriptCodigo,
        resumen: {
          verificados: st.verificados || 0,
          montoMenor: st.monto_menor || 0,
          sinCruzar: st.sin_cruzar || 0,
          total: st.total || 0,
          ultimoRecibido: st.ultimo_recibido || null,
        },
        recientes: recientes.map((r) => ({
          id: r.id,
          banco: r.banco,
          refCompleta: r.ref_completa,
          ref6: r.ref6,
          montoBs: Number(r.monto_bs) || 0,
          telefono: r.telefono,
          asunto: r.asunto,
          estado: r.estado,
          cruzadoTipo: r.cruzado_tipo,
          cruzadoId: r.cruzado_id,
          detalle: r.detalle,
          recibidoEn: r.recibido_en,
        })),
      }, { "Cache-Control": "no-store" });
      return true;
    }

    if (p === "/api/banco/auto/probar" && req.method === "POST") {
      if (!(await exigirAdmin(req, res))) return true;
      const body = await readJsonBody(req, 64 * 1024);
      const resultado = parsearCorreoPagoMovil({
        remitente: body.remitente || "",
        asunto: body.asunto || "",
        cuerpo: body.cuerpo || body.texto || "",
        fecha: new Date().toISOString(),
      });
      sendJson(res, 200, { ok: true, resultado }, { "Cache-Control": "no-store" });
      return true;
    }

    if (p === "/api/banco/auto/reintentar" && req.method === "POST") {
      if (!(await exigirAdmin(req, res))) return true;
      const out = await reintentarSinCruzar();
      sendJson(res, 200, { ok: true, ...out }, { "Cache-Control": "no-store" });
      return true;
    }

    if (p === "/api/banco/auto/rotar" && req.method === "POST") {
      if (!(await exigirAdmin(req, res))) return true;
      const r = rotarBancoSecret(dataDir);
      if (!r.rotado) {
        sendJson(res, 400, { ok: false, message: "La clave viene de BANCO_WEBHOOK_SECRET en el servidor." });
        return true;
      }
      const webhookUrl = construirWebhookUrl(req);
      sendJson(res, 200, {
        ok: true,
        secret: r.secret,
        scriptCodigo: construirAppsScript({ webhookUrl, secret: r.secret }),
      }, { "Cache-Control": "no-store" });
      return true;
    }

    return false;
  }

  return { manejarBancoAuto, cruzarRegistrosGuardados, reintentarSinCruzar };
}

module.exports = {
  crearModuloBancoAuto,
  parsearCorreoPagoMovil,
  parsearNumeroBs,
  ultimosDigitosRef,
  refsCoinciden,
  evaluarCrucePago,
  construirAppsScript,
};
