// Lectura OCR (Tesseract) y extracción de datos de Pago Móvil venezolano (referencia, monto en Bs y banco)
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");

const MIME_PERMITIDOS = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
};

const MAX_OCR_BYTES = 5 * 1024 * 1024;
const MIN_OCR_BYTES = 100;

const CEDULAS_PROPIAS = new Set(["27853152"]);
const TELEFONOS_PROPIOS = new Set(["04127468217", "04127468216"]);
const CODIGOS_BANCOS = new Set([
  "0102", "0104", "0105", "0108", "0114", "0115", "0128", "0134", "0137", "0138",
  "0146", "0151", "0156", "0157", "0163", "0166", "0168", "0169", "0171", "0172",
  "0173", "0174", "0175", "0177", "0178", "0191",
]);

const BANCOS_PATRONES = [
  ["Venezuela", /\b(?:banco\s+de\s+venezuela|bdv|bdvenl[ií]nea|pagom[oó]vil\s*bdv|venezuela|0102)\b/i],
  ["Bancamiga", /\b(?:bancamiga(?:\s*suite)?|banca\s+amiga|0172)\b/i],
  ["Banesco", /\b(?:banesco(?:\s*m[oó]vil)?|0134)\b/i],
  ["Mercantil", /\b(?:mercantil|t-?pago|0105)\b/i],
  ["Provincial", /\b(?:provincial|bbva|dinero\s+r[aá]pido|0108)\b/i],
  ["BNC", /\b(?:bnc|banco\s+nacional\s+de\s+cr[eé]dito|0191)\b/i],
  ["Tesoro", /\b(?:tesoro|banco\s+del\s+tesoro|0163)\b/i],
  ["Bicentenario", /\b(?:bicentenario|bdt|banco\s+digital\s+de\s+los\s+trabajadores|0175)\b/i],
  ["Exterior", /\b(?:exterior|banco\s+exterior|0115)\b/i],
  ["Plaza", /\b(?:plaza|banco\s+plaza|0138)\b/i],
  ["Bancaribe", /\b(?:bancaribe|mi\s+pago\s+bancaribe|0114)\b/i],
  ["BFC", /\b(?:bfc|fondo\s+com[uú]n|0151)\b/i],
  ["Activo", /\b(?:banco\s+activo|activo|0171)\b/i],
  ["Banplus", /\b(?:banplus|0174)\b/i],
  ["Venezolano de Crédito", /\b(?:venezolano\s+de\s+cr[eé]dito|bvc|0104)\b/i],
  ["100% Banco", /\b(?:100%\s*banco|cien\s+por\s+ciento\s+banco|0156)\b/i],
  ["R4 / Mi Banco", /\b(?:mi\s*banco|r4|0169)\b/i],
  ["Sofitasa", /\b(?:sofitasa|0137)\b/i],
];

function parsearNumeroVe(raw) {
  let s = String(raw || "").replace(/[^\d.,]/g, "").replace(/^[.,]+|[.,]+$/g, "");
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
    if (dec === 1 || dec === 2) {
      s = s.slice(0, lastDot).replace(/\./g, "") + "." + s.slice(lastDot + 1);
    } else {
      s = s.replace(/\./g, "");
    }
  }
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

function esTelefonoVe(digitos) {
  return /^(?:0?4(?:12|14|24|16|26|22)\d{7}|584(?:12|14|24|16|26|22)\d{7})$/.test(digitos);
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

function extraerTelefonoOrigen(lineas) {
  const telRe = /(?:\+?58[\s.-]*)?(?:0?\s*)?4(?:12|14|24|16|26|22)(?:[\s.-]*\d){7}\b/g;
  const buscarEnLinea = linea => {
    const matches = String(linea || "").match(telRe) || [];
    for (const raw of matches) {
      const tel = normalizarTelefonoVe(raw);
      if (tel && !TELEFONOS_PROPIOS.has(tel)) return tel;
    }
    return "";
  };
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (/(?:tel[eé]fono|cel(?:ular)?|m[oó]vil|n[uú]mero)?\s*(?:de\s*)?(?:origen|emisor|remitente|cliente|desde)/i.test(l)
        && !/(?:destino|beneficiario|receptor|afiliado|comercio)/i.test(l)) {
      const tel = buscarEnLinea(l) || buscarEnLinea(lineas[i + 1] || "");
      if (tel) return tel;
    }
  }
  for (const l of lineas) {
    if (/(?:destino|beneficiario|receptor|afiliado|comercio)/i.test(l)) continue;
    const tel = buscarEnLinea(l);
    if (tel) return tel;
  }
  return "";
}

function esCedulaLinea(linea, digitos) {
  if (CEDULAS_PROPIAS.has(digitos)) return true;
  const re = new RegExp(`(?:\\b[VEJG]-?\\s*${digitos}|(?:c[eé]dula|c\\.?i\\.?|documento|rif|identificaci[oó]n)[:\\s-]*[VEJG]?-?\\s*${digitos})`, "i");
  return re.test(linea);
}

function detectarBancoEnTexto(texto) {
  const s = String(texto || "");
  for (const [nombre, re] of BANCOS_PATRONES) {
    if (re.test(s)) return nombre;
  }
  return "";
}

function extraerBancoOrigen(lineas) {
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (/banco\s*(?:de\s*)?origen|desde\s+el\s+banco|emisor/i.test(l)) {
      const b = detectarBancoEnTexto(l) || detectarBancoEnTexto(lineas[i + 1] || "");
      if (b) return b;
    }
  }
  const sinDestino = lineas.filter(l => !/(?:banco\s*)?(?:destino|beneficiario|receptor|afiliado)/i.test(l));
  for (const l of sinDestino) {
    const b = detectarBancoEnTexto(l);
    if (b) return b;
  }
  return detectarBancoEnTexto(lineas.join("\n"));
}

function extraerReferencia(lineas, textoCompleto) {
  const labelRe = /(?:n[uú]mero\s+de\s+)?(?:referencia|ref\.?|operaci[oó]n|nro\.?\s*op(?:eraci[oó]n)?|comprobante|recibo|confirmaci[oó]n|secuencia|transacci[oó]n|nro\.?\s*control)/i;

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (!labelRe.test(l)) continue;
    const mSame = l.match(/(?:referencia|ref\.?|operaci[oó]n|nro\.?\s*op(?:eraci[oó]n)?|comprobante|recibo|confirmaci[oó]n|secuencia|transacci[oó]n|control)[^\d]{0,16}(\d{6,16})/i);
    if (mSame && !esTelefonoVe(mSame[1]) && !esCedulaLinea(l, mSame[1])) {
      return { ref: mSame[1].slice(-6), refCompleta: mSame[1] };
    }
    const sig = (lineas[i + 1] || "").trim();
    const mNext = sig.match(/^[^\d]{0,6}(\d{6,16})\b/);
    if (mNext && !esTelefonoVe(mNext[1]) && !esCedulaLinea(sig, mNext[1])) {
      return { ref: mNext[1].slice(-6), refCompleta: mNext[1] };
    }
  }

  for (const l of lineas) {
    if (/(?:tel[eé]fono|cel(?:ular)?|m[oó]vil|c[eé]dula|c\.?i\.?|rif|documento|fecha|hora|bs\.?|ves|monto|total|cuenta|tarjeta)/i.test(l)) {
      continue;
    }
    const matches = l.match(/\b\d{6,14}\b/g) || [];
    for (const d of matches) {
      if (esTelefonoVe(d)) continue;
      if (esCedulaLinea(l, d)) continue;
      if (CODIGOS_BANCOS.has(d)) continue;
      return { ref: d.slice(-6), refCompleta: d };
    }
  }

  // Último respaldo: si el cliente escribió solo dígitos en un mensaje corto
  const limpio = String(textoCompleto || "").trim();
  if (/^\d{6,14}$/.test(limpio) && !esTelefonoVe(limpio) && !CEDULAS_PROPIAS.has(limpio)) {
    return { ref: limpio.slice(-6), refCompleta: limpio };
  }

  return { ref: "", refCompleta: "" };
}

function extraerMontosBs(lineas) {
  const ignorarRe = /(?:comisi[oó]n|saldo|disponible|iva|descuento|impuesto)/i;
  const monedaRe = /\b(?:bs\.?s?|ves|bol[ií]vares)(?![a-z])\s*[:.]?\s*(\d[\d.,]*)|(\d[\d.,]*)\s*(?:bs\.?s?|ves|bol[ií]vares)\b/ig;
  const labelMontoRe = /\b(?:monto|total|importe|valor)\s*(?:a\s+pagar|pagado|en\s+bs\.?)?\s*[:.]?\s*(?:bs\.?s?|ves)?\s*(\d[\d.,]*)/i;
  const labelSoloRe = /^(?:monto|total|importe|valor)(?:\s+pagado)?\s*[:.]?$/i;

  const prioritarios = [];
  const secundarios = [];

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (ignorarRe.test(l)) continue;

    let hubo = false;
    monedaRe.lastIndex = 0;
    let m;
    while ((m = monedaRe.exec(l)) !== null) {
      const val = parsearNumeroVe(m[1] || m[2]);
      if (val > 0) {
        prioritarios.push(val);
        hubo = true;
      }
    }

    const ml = l.match(labelMontoRe);
    if (ml) {
      const val = parsearNumeroVe(ml[1]);
      if (val > 0) {
        prioritarios.push(val);
        hubo = true;
      }
    }

    if (labelSoloRe.test(l.trim()) && lineas[i + 1]) {
      const mSig = lineas[i + 1].match(/\d[\d.,]*/);
      const val = mSig ? parsearNumeroVe(mSig[0]) : 0;
      if (val > 0) {
        prioritarios.push(val);
        hubo = true;
      }
    }

    if (!hubo && !/(?:fecha|hora|tel|c[eé]dula|ref|op|recibo|comprobante)/i.test(l)) {
      const mDec = l.match(/(?:^|\s)(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})(?:\s|$)/);
      if (mDec) {
        const val = parsearNumeroVe(mDec[1]);
        if (val > 0) secundarios.push(val);
      }
    }
  }

  const todos = [...new Set([...prioritarios, ...secundarios])];
  return {
    montoBs: todos.length ? todos[0] : null,
    montosCandidatos: todos,
  };
}

function extraerDatosPagoTexto(texto) {
  const raw = String(texto || "").replace(/\r/g, "");
  const lineas = raw.split("\n").map(l => l.trim()).filter(Boolean);
  const { ref, refCompleta } = extraerReferencia(lineas, raw);
  const { montoBs, montosCandidatos } = extraerMontosBs(lineas);
  const banco = extraerBancoOrigen(lineas);
  const telefono = extraerTelefonoOrigen(lineas);
  return { ref, refCompleta, montoBs, montosCandidatos, banco, telefono };
}

function compararPagoConPedido(datos, esperadoBs) {
  const esp = Number(esperadoBs) > 0 ? Math.round(Number(esperadoBs) * 100) / 100 : 0;
  const candidatos = Array.isArray(datos?.montosCandidatos) && datos.montosCandidatos.length
    ? datos.montosCandidatos
    : (datos?.montoBs > 0 ? [datos.montoBs] : []);

  if (!esp) {
    return {
      estado: "sin_total",
      esperadoBs: 0,
      montoBs: candidatos[0] || null,
      diferenciaBs: 0,
    };
  }
  if (!candidatos.length) {
    return {
      estado: "sin_monto",
      esperadoBs: esp,
      montoBs: null,
      diferenciaBs: 0,
    };
  }

  const tol = Math.max(1, esp * 0.01);
  let elegido = candidatos[0];
  const exacto = candidatos.find(v => Math.abs(v - esp) <= tol);
  if (exacto) elegido = exacto;

  const dif = Math.round((elegido - esp) * 100) / 100;
  const estado = Math.abs(dif) <= tol ? "coincide" : (dif < 0 ? "falta" : "sobra");
  return { estado, esperadoBs: esp, montoBs: elegido, diferenciaBs: dif };
}

function execBin(bin, args, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, {
      timeout,
      maxBuffer: 2 * 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        return reject(err);
      }
      resolve(String(stdout || ""));
    });
  });
}

async function execMagick(args, timeout = 10000) {
  try {
    return await execBin("magick", args, timeout);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return await execBin("convert", args, timeout);
    }
    throw err;
  }
}

async function preprocesarParaOcr(imgPath) {
  let tmpDir = "";
  try {
    const imgFrame0 = `${imgPath}[0]`;
    const meanRaw = await execMagick([imgFrame0, "-colorspace", "Gray", "-format", "%[fx:mean]", "info:"], 5000);
    const mean = parseFloat(String(meanRaw || "").trim());
    const modoOscuro = Number.isFinite(mean) && mean < 0.48;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pa-ocr-"));
    const tmpPre = path.join(tmpDir, "pre.png");
    const args = [imgFrame0, "-colorspace", "Gray", "-resize", "1400x1400<"];
    if (modoOscuro) args.push("-negate");
    args.push("-normalize", "-sharpen", "0x1", tmpPre);
    await execMagick(args, 10000);
    if (fs.existsSync(tmpPre)) return { tmpPre, tmpDir };
  } catch (_) {}
  if (tmpDir) {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
  return null;
}

function ejecutarTesseract(imgPath, lang, psm) {
  return execBin("tesseract", [imgPath, "stdout", "-l", lang, "--psm", String(psm)], 15000);
}

function mezclarDatos(base, extra) {
  if (!base.ref && extra.ref) { base.ref = extra.ref; base.refCompleta = extra.refCompleta; }
  if (!base.montoBs && extra.montoBs) base.montoBs = extra.montoBs;
  if (extra.montosCandidatos.length) {
    base.montosCandidatos = [...new Set([...base.montosCandidatos, ...extra.montosCandidatos])];
  }
  if (!base.banco && extra.banco) base.banco = extra.banco;
  if (!base.telefono && extra.telefono) base.telefono = extra.telefono;
}

async function correrOcrEnArchivo(imgPath) {
  const pre = await preprocesarParaOcr(imgPath);
  const rutaOcr = pre?.tmpPre || imgPath;
  try {
    let texto = "";
    try {
      texto = await ejecutarTesseract(rutaOcr, "spa+eng", 6);
    } catch (err) {
      if (err && err.code === "ENOENT") {
        throw Object.assign(new Error("OCR no disponible en este servidor (falta tesseract-ocr)."), { status: 503 });
      }
      texto = await ejecutarTesseract(rutaOcr, "eng", 6);
    }

    const datos = extraerDatosPagoTexto(texto);
    if (!datos.ref || !datos.montoBs) {
      try {
        const t2 = await ejecutarTesseract(rutaOcr, "spa+eng", 11).catch(() => ejecutarTesseract(rutaOcr, "eng", 11));
        mezclarDatos(datos, extraerDatosPagoTexto(t2));
        if (t2.trim().length > texto.trim().length) texto = t2;
      } catch (_) {}
    }

    if (pre && (!datos.ref || !datos.montoBs)) {
      try {
        const t3 = await ejecutarTesseract(imgPath, "spa+eng", 6).catch(() => ejecutarTesseract(imgPath, "eng", 6));
        mezclarDatos(datos, extraerDatosPagoTexto(t3));
      } catch (_) {}
    }

    return { ok: true, texto: texto.trim(), datos, motor: "tesseract" };
  } finally {
    if (pre?.tmpDir) {
      try { fs.rmSync(pre.tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

function crearModuloOcr(waDir) {
  const cache = new Map();

  function rutaSeguraWa(nombre) {
    const base = path.basename(String(nombre || ""));
    if (!base || base !== nombre || base.includes("..")) return null;
    const abs = path.resolve(waDir, base);
    const root = path.resolve(waDir) + path.sep;
    return abs.startsWith(root) ? abs : null;
  }

  async function leerImagenArchivo(mediaPath) {
    const abs = rutaSeguraWa(mediaPath);
    if (!abs || !fs.existsSync(abs)) {
      throw Object.assign(new Error("Imagen no encontrada para leer OCR."), { status: 404 });
    }
    if (cache.has(mediaPath)) {
      const hit = cache.get(mediaPath);
      return { ok: true, texto: hit.texto, datos: { ...hit.datos }, motor: hit.motor };
    }
    const res = await correrOcrEnArchivo(abs);
    if (cache.size >= 150) {
      const firstKey = cache.keys().next().value;
      cache.delete(firstKey);
    }
    cache.set(mediaPath, res);
    return { ok: true, texto: res.texto, datos: { ...res.datos }, motor: res.motor };
  }

  async function leerImagenBase64(base64, mime) {
    let cleanMime = String(mime || "").trim().toLowerCase();
    let rawB64 = String(base64 || "").trim();
    const m = rawB64.match(/^data:([^;]+);base64,(.+)$/i);
    if (m) {
      if (!cleanMime) cleanMime = m[1].toLowerCase();
      rawB64 = m[2];
    }
    const ext = MIME_PERMITIDOS[cleanMime] || ".png";
    if (!rawB64) throw Object.assign(new Error("Falta la imagen a analizar."), { status: 400 });
    const buf = Buffer.from(rawB64, "base64");
    if (buf.length < MIN_OCR_BYTES || buf.length > MAX_OCR_BYTES) {
      throw Object.assign(new Error("La imagen debe pesar entre 100 bytes y 5 MB."), { status: 400 });
    }
    const tmpFile = path.join(os.tmpdir(), `pa-ocr-${Date.now()}-${crypto.randomBytes(5).toString("hex")}${ext}`);
    fs.writeFileSync(tmpFile, buf);
    try {
      return await correrOcrEnArchivo(tmpFile);
    } finally {
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
  }

  return { leerImagenArchivo, leerImagenBase64 };
}

module.exports = { extraerDatosPagoTexto, compararPagoConPedido, crearModuloOcr };
