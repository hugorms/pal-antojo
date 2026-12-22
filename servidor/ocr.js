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
  ["Venezuela", /\b(?:banco\s+de\s+venezuela|bdv|bdvenl[ií]nea|pagom[oó]vil\s*bdv|venezue[l1]a|0102)\b/i],
  ["Bancamiga", /\b(?:[8b]ancamiga(?:\s*suite)?|[8b]anca\s*amiga|0172)\b/i],
  ["Banesco", /\b(?:[8b]anesc[o0](?:\s*m[oó]vil)?|0134)\b/i],
  ["Mercantil", /\b(?:mercanti[l1]|t-?pago|0105)\b/i],
  ["Provincial", /\b(?:prov[i1]ncia[l1]|bbva|dinero\s+r[aá]pido|0108)\b/i],
  ["BNC", /\b(?:[8b]nc|banco\s+nacional\s+de\s+cr[eé]dito|0191)\b/i],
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

function limpiarDigitosOcr(raw) {
  return String(raw || "")
    .replace(/[OoQq]/g, "0")
    .replace(/[Iil|!]/g, "1")
    .replace(/[Ss]/g, "5")
    .replace(/[Zz]/g, "2")
    .replace(/[Bb]/g, "8");
}

function parsearNumeroVe(raw) {
  let s = limpiarDigitosOcr(String(raw || "").replace(/\s+/g, "")).replace(/[^\d.,]/g, "").replace(/^[.,]+|[.,]+$/g, "");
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
  const s = String(raw || "");
  if (/[*•xX]{2,}/.test(s)) return "";
  const d = limpiarDigitosOcr(s).replace(/\D/g, "");
  let m = d.match(/^58(4(?:12|14|24|16|26|22)\d{7})$/);
  if (m) return "0" + m[1];
  m = d.match(/^(4(?:12|14|24|16|26|22)\d{7})$/);
  if (m) return "0" + m[1];
  m = d.match(/^(04(?:12|14|24|16|26|22)\d{7})$/);
  return m ? m[1] : "";
}

function esTelefonoPropio(tel) {
  if (!tel) return false;
  if (TELEFONOS_PROPIOS.has(tel)) return true;
  if (tel.length !== 11) return false;
  for (const propio of TELEFONOS_PROPIOS) {
    if (propio.length !== 11) continue;
    let dif = 0;
    for (let i = 0; i < 11; i++) {
      if (tel[i] !== propio[i]) {
        dif++;
        if (dif > 2) break;
      }
    }
    if (dif <= 2) return true;
  }
  return false;
}

function extraerTelefonoOrigen(lineas) {
  const tok = "[\\dOoQqIil|!SsZzBb]";
  const telRe = new RegExp(`(?:\\+?58[\\s.-]*)?(?:\\(?[0OoQq]?\\s*)?4(?:12|14|24|16|26|22)\\)?(?:[\\s.-]*${tok}){7}\\b`, "g");
  const buscarEnLinea = linea => {
    const matches = String(linea || "").match(telRe) || [];
    for (const raw of matches) {
      const tel = normalizarTelefonoVe(raw);
      if (tel && !esTelefonoPropio(tel)) return tel;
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
  const labelRe = /(?:(?:n[uú]mero|n[°ºo]\.?|c[oó]digo)\s*(?:de\s*)?)?(?:referencia|ref\.?|[oe]peraci[oó]n?|nro\.?\s*op(?:eraci[oó]n)?|comprobante|recibo|confirmaci[oó]n|secuencia|transacci[oó]n|(?:nro\.?\s*)?control)/i;
  const digOcrRe = "([0-9OoQqIil|!SsZzBb](?:[0-9OoQqIil|!SsZzBb-]|(?:\\s+(?=\\d{2}))){5,20})";
  const sepRe = "(?:[:.#°\\s-][^0-9A-Za-z]{0,12}|(?=\\d))";
  const limpiarRefTok = (raw, linea) => {
    let base = String(raw || "").trim();
    const sinCola = base.replace(/[A-Za-z|!]+$/, "");
    if ((sinCola.match(/\d/g) || []).length >= 6) base = sinCola;
    const clean = limpiarDigitosOcr(base.replace(/[\s-]/g, "")).replace(/\D/g, "");
    if (!/^\d{6,16}$/.test(clean)) return "";
    if (esTelefonoVe(clean) || esCedulaLinea(linea, clean) || CODIGOS_BANCOS.has(clean)) return "";
    return clean;
  };

  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (!labelRe.test(l)) continue;
    const mSame = l.match(new RegExp(`(?:referencia|ref\\.?|[oe]peraci[oó]n?|nro\\.?\\s*op(?:eraci[oó]n)?|comprobante|recibo|confirmaci[oó]n|secuencia|transacci[oó]n|control)${sepRe}${digOcrRe}`, "i"));
    const cSame = mSame && limpiarRefTok(mSame[1], l);
    if (cSame) return { ref: cSame.slice(-6), refCompleta: cSame };
    const sig = (lineas[i + 1] || "").trim();
    const mNext = sig.match(new RegExp(`^[^0-9A-Za-z]{0,6}${digOcrRe}\\b`));
    const cNext = mNext && limpiarRefTok(mNext[1], sig);
    if (cNext) return { ref: cNext.slice(-6), refCompleta: cNext };
  }

  for (const l of lineas) {
    if (/(?:tel[eé]fono|cel(?:ular)?|m[oó]vil|c[eé]dula|c\.?i\.?|rif|documento|fecha|hora|bs\.?|b5\.?|8s\.?|ves|monto|total|cuenta|tarjeta)/i.test(l)) {
      continue;
    }
    const matches = l.match(/\b[0-9OoQqIil|!SsZzBb]{6,14}\b/g) || [];
    for (const raw of matches) {
      if (!/\d{3}/.test(raw)) continue; // requiere al menos 3 dígitos reales para no confundir palabras
      const d = limpiarRefTok(raw, l);
      if (d) return { ref: d.slice(-6), refCompleta: d };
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
  const t = "[0-9OoQqIil|!SsZzBb]";
  const numCap = `(?<![A-Za-z\\d.,])(\\d${t}{0,2}(?:[.,]${t}{3})+(?:[.,]${t}{1,2})?|\\d${t}{0,2}(?:\\s${t}{3})+(?:,\\s*${t}{1,2})?|\\d${t}*(?:[.,]${t}{1,2})?)`;
  const monedaRe = new RegExp(`\\b(?:bs\\.?s?|b5\\.?|8s\\.?|ves|bol[ií]vares)(?![a-z])\\s*[:.]?\\s*${numCap}|${numCap}\\s*(?:bs\\.?s?|b5\\.?|8s\\.?|ves|bol[ií]vares)\\b`, "ig");
  const labelMontoRe = new RegExp(`\\b(?:monto|total|importe|valor)\\s*(?:a\\s+pagar|pagado|en\\s+(?:bs\\.?|b5\\.?|8s\\.?))?\\s*[:.]?\\s*(?:bs\\.?s?|b5\\.?|8s\\.?|ves)?\\s*${numCap}`, "i");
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
      const mDec = l.match(/(?:^|\s)(\d{1,3}(?:[.\s]\d{3})*,\s*\d{2}|\d+,\s*\d{2})(?:\s|$)/);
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

function execBin(bin, args, timeout = 9000, extraEnv = null) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, {
      timeout,
      maxBuffer: 2 * 1024 * 1024,
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    }, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        return reject(err);
      }
      resolve(String(stdout || ""));
    });
  });
}

async function execMagick(args, timeout = 5000) {
  try {
    return await execBin("magick", args, timeout);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return await execBin("convert", args, timeout);
    }
    throw err;
  }
}

function ejecutarTesseract(imgPath, lang, psm, timeout = 6500) {
  return execBin(
    "tesseract",
    [imgPath, "stdout", "-l", lang, "--oem", "1", "--psm", String(psm)],
    timeout,
    { OMP_THREAD_LIMIT: "2" }
  );
}

async function leerTesseract(imgPath, psm, timeout = 6500) {
  try {
    return await ejecutarTesseract(imgPath, "spa", psm, timeout);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      throw Object.assign(new Error("OCR no disponible en este servidor (falta tesseract-ocr)."), { status: 503 });
    }
    return await ejecutarTesseract(imgPath, "eng", psm, timeout);
  }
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

const faltanDatosClave = d => !d.ref || !d.montoBs;

async function correrOcrEnArchivo(imgPath, opts = {}) {
  const t0 = Date.now();
  const maxMs = Math.max(3000, Number(opts.maxMs) || 9000);
  const deadline = t0 + maxMs;
  const tiempoRestante = () => deadline - Date.now();

  const imgFrame0 = `${imgPath}[0]`;
  let tmpDir = "";
  let modoOscuro = false;
  let meanBrillo = NaN;
  let magickOk = true;
  try {
    // Mide brillo sobre miniatura 128x128 (muy rápido, evita procesar píxeles innecesarios)
    const meanRaw = await execMagick(
      [imgFrame0, "-auto-orient", "-thumbnail", "128x128", "-gravity", "Center", "-crop", "50%x50%+0+0", "+repage", "-colorspace", "Gray", "-format", "%[fx:mean]", "info:"],
      2500
    );
    const mean = parseFloat(String(meanRaw || "").trim());
    meanBrillo = mean;
    modoOscuro = Number.isFinite(mean) && mean < 0.42;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pa-ocr-"));
  } catch (_) {
    magickOk = false;
  }

  let texto = "";
  const datos = { ref: "", refCompleta: "", montoBs: null, montosCandidatos: [], banco: "", telefono: "" };
  const absorber = t => {
    const s = String(t || "").trim();
    if (!s) return 0;
    if (s.length > texto.length) texto = s;
    mezclarDatos(datos, extraerDatosPagoTexto(s));
    return s.length;
  };

  try {
    if (magickOk && tmpDir) {
      // Pasada 1 (rápida): PGM sin compresión PNG, tope 1280px sin agrandar, Tesseract spa + oem 1
      const pStd = path.join(tmpDir, "std.pgm");
      let txtLen1 = 0;
      let mejorNegate = modoOscuro;
      let mejorTxtLen = 0;
      try {
        const a1 = [imgFrame0, "-auto-orient", "-resize", "1280x1280>", "-colorspace", "Gray"];
        if (modoOscuro) a1.push("-negate");
        a1.push("-contrast-stretch", "1%x1%", pStd);
        await execMagick(a1, Math.min(4000, Math.max(1500, tiempoRestante())));
        if (fs.existsSync(pStd) && tiempoRestante() > 1000) {
          txtLen1 = absorber(await leerTesseract(pStd, 6, Math.min(6000, Math.max(1500, tiempoRestante()))));
          mejorTxtLen = txtLen1;
        }
      } catch (err) { if (err && err.status === 503) throw err; }

      // Salida temprana: si ya se obtuvieron referencia y monto en Bs, terminar de inmediato
      if (!faltanDatosClave(datos)) {
        return { ok: true, texto, datos, motor: "tesseract", ms: Date.now() - t0 };
      }

      // Pasada 1b: polaridad opuesta si salió poco texto o el brillo está en zona ambigua
      const polaridadDudosa = txtLen1 < 140 || (Number.isFinite(meanBrillo) && meanBrillo >= 0.22 && meanBrillo <= 0.52);
      if (faltanDatosClave(datos) && polaridadDudosa && tiempoRestante() > 2600) {
        const altNegate = !modoOscuro;
        const pStdAlt = path.join(tmpDir, "std_alt.pgm");
        try {
          const a1b = [imgFrame0, "-auto-orient", "-resize", "1280x1280>", "-colorspace", "Gray"];
          if (altNegate) a1b.push("-negate");
          a1b.push("-contrast-stretch", "1%x1%", pStdAlt);
          await execMagick(a1b, Math.min(3500, Math.max(1500, tiempoRestante())));
          if (fs.existsSync(pStdAlt) && tiempoRestante() > 1200) {
            const txtLenAlt = absorber(await leerTesseract(pStdAlt, 6, Math.min(5000, Math.max(1500, tiempoRestante()))));
            if (txtLenAlt > mejorTxtLen) {
              mejorTxtLen = txtLenAlt;
              mejorNegate = altNegate;
            }
          }
        } catch (err) { if (err && err.status === 503) throw err; }
      }

      if (!faltanDatosClave(datos)) {
        return { ok: true, texto, datos, motor: "tesseract", ms: Date.now() - t0 };
      }

      // Pasada 2: zoom al centro (74%x82%) con la polaridad que produjo más texto útil
      if (faltanDatosClave(datos) && tiempoRestante() > 2200) {
        const pCrop = path.join(tmpDir, "crop.pgm");
        try {
          const a2 = [imgFrame0, "-auto-orient", "-gravity", "Center", "-crop", "74%x82%+0+0", "+repage", "-resize", "1280x1280>", "-colorspace", "Gray"];
          if (mejorNegate) a2.push("-negate");
          a2.push("-contrast-stretch", "2%x2%", "-sharpen", "0x1", pCrop);
          await execMagick(a2, Math.min(3500, Math.max(1500, tiempoRestante())));
          if (fs.existsSync(pCrop) && tiempoRestante() > 1200) {
            absorber(await leerTesseract(pCrop, 6, Math.min(5000, Math.max(1500, tiempoRestante()))));
            if (faltanDatosClave(datos) && tiempoRestante() > 2200) {
              absorber(await leerTesseract(pCrop, 11, Math.min(4500, Math.max(1500, tiempoRestante()))).catch(() => ""));
            }
          }
        } catch (err) { if (err && err.status === 503) throw err; }
      }
    }

    // Pasada 3 (respaldo directo si falló ImageMagick o todavía falta ref/montoBs y queda tiempo)
    if (faltanDatosClave(datos) && (!magickOk || tiempoRestante() > 2200)) {
      const psmRespaldo = magickOk ? 11 : 6;
      const to = Math.min(4500, Math.max(1800, tiempoRestante()));
      absorber(await leerTesseract(imgPath, psmRespaldo, to).catch(err => {
        if (err && err.status === 503) throw err;
        return "";
      }));
    }

    return { ok: true, texto, datos, motor: "tesseract", ms: Date.now() - t0 };
  } finally {
    if (tmpDir) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }
}

function crearModuloOcr(waDir) {
  const cache = new Map();
  const cacheB64 = new Map();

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
      return { ok: true, texto: hit.texto, datos: { ...hit.datos }, motor: hit.motor, ms: 0 };
    }
    const res = await correrOcrEnArchivo(abs);
    if (cache.size >= 150) {
      const firstKey = cache.keys().next().value;
      cache.delete(firstKey);
    }
    cache.set(mediaPath, res);
    return { ok: true, texto: res.texto, datos: { ...res.datos }, motor: res.motor, ms: res.ms };
  }

  async function leerImagenBase64(base64, mime, opts = {}) {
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
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    if (!opts.sinCache && cacheB64.has(hash)) {
      const hit = cacheB64.get(hash);
      cacheB64.delete(hash);
      cacheB64.set(hash, hit);
      return { ok: true, texto: hit.texto, datos: { ...hit.datos }, motor: hit.motor, ms: 0 };
    }
    const tmpFile = path.join(os.tmpdir(), `pa-ocr-${Date.now()}-${crypto.randomBytes(5).toString("hex")}${ext}`);
    fs.writeFileSync(tmpFile, buf);
    try {
      const res = await correrOcrEnArchivo(tmpFile);
      if (cacheB64.size >= 60) {
        const firstKey = cacheB64.keys().next().value;
        cacheB64.delete(firstKey);
      }
      cacheB64.set(hash, res);
      return { ok: true, texto: res.texto, datos: { ...res.datos }, motor: res.motor, ms: res.ms };
    } finally {
      try { fs.unlinkSync(tmpFile); } catch (_) {}
    }
  }

  return { leerImagenArchivo, leerImagenBase64 };
}

module.exports = { extraerDatosPagoTexto, compararPagoConPedido, crearModuloOcr, limpiarDigitosOcr, correrOcrEnArchivo };
