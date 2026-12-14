// Gestión de códigos QR y datos de Pago Móvil para Banco de Venezuela (0102) y Bancamiga (0172)
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const WA_BANCOS = {
  venezuela: {
    id: "venezuela",
    nombre: "Banco de Venezuela",
    codigo: "0102",
    cedula: "27853152",
    telefono: "04127468217",
    linea: "27853152 0102 04127468217",
  },
  bancamiga: {
    id: "bancamiga",
    nombre: "Bancamiga",
    codigo: "0172",
    cedula: "27853152",
    telefono: "04127468217",
    linea: "27853152 0172 04127468217",
  },
};

const MIME_PERMITIDOS = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
};

const EXT_A_MIME = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const MAX_QR_BYTES = 2 * 1024 * 1024;
const MIN_QR_BYTES = 100;

function crearGestorQrBancos(waDir) {
  fs.mkdirSync(waDir, { recursive: true });
  const cfgPath = path.join(waDir, "qr_bancos.json");

  function leerCfg() {
    try {
      const raw = fs.readFileSync(cfgPath, "utf8");
      const data = JSON.parse(raw);
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch (_) {
      return {};
    }
  }

  function guardarCfg(cfg) {
    const tmp = `${cfgPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), "utf8");
    fs.renameSync(tmp, cfgPath);
  }

  function validarBanco(bancoId) {
    const key = String(bancoId || "").trim().toLowerCase();
    const banco = WA_BANCOS[key];
    if (!banco) {
      throw Object.assign(new Error("Banco inválido. Usa 'venezuela' o 'bancamiga'."), { status: 400 });
    }
    return banco;
  }

  function rutaSeguraWa(nombre) {
    const base = path.basename(String(nombre || ""));
    if (!base || base !== nombre || base.includes("..")) return null;
    const abs = path.resolve(waDir, base);
    const root = path.resolve(waDir) + path.sep;
    return abs.startsWith(root) ? abs : null;
  }

  async function obtenerQrBanco(bancoId) {
    const banco = validarBanco(bancoId);
    const cfg = leerCfg();
    const customName = cfg[banco.id];
    if (customName) {
      const abs = rutaSeguraWa(customName);
      if (abs && fs.existsSync(abs)) {
        const ext = path.extname(abs).toLowerCase() || ".png";
        const mime = EXT_A_MIME[ext] || "image/png";
        const buffer = fs.readFileSync(abs);
        return {
          banco,
          buffer,
          mime,
          ext,
          fileName: `pago-movil-${banco.id}${ext}`,
          mediaPath: customName,
          personalizado: true,
          oficial: false,
        };
      }
    }

    const oficialAbs = path.join(__dirname, "qrs", `qr-${banco.id}.jpg`);
    if (fs.existsSync(oficialAbs)) {
      const buffer = fs.readFileSync(oficialAbs);
      const hash = crypto.createHash("sha1").update(buffer).digest("hex").slice(0, 8);
      const mediaPath = `qr_oficial_${banco.id}_${hash}.jpg`;
      const destAbs = path.join(waDir, mediaPath);
      if (!fs.existsSync(destAbs)) {
        fs.writeFileSync(destAbs, buffer);
      }
      return {
        banco,
        buffer,
        mime: "image/jpeg",
        ext: ".jpg",
        fileName: `pago-movil-${banco.id}.jpg`,
        mediaPath,
        personalizado: false,
        oficial: true,
      };
    }

    const QRCode = require("qrcode");
    const buffer = await QRCode.toBuffer(banco.linea, {
      type: "png",
      width: 512,
      margin: 4,
      errorCorrectionLevel: "M",
      color: { dark: "#111111", light: "#FFFFFF" },
    });
    const hash = crypto.createHash("sha1").update(buffer).digest("hex").slice(0, 8);
    const mediaPath = `qr_auto_${banco.id}_${hash}.png`;
    const abs = path.join(waDir, mediaPath);
    if (!fs.existsSync(abs)) {
      fs.writeFileSync(abs, buffer);
    }

    return {
      banco,
      buffer,
      mime: "image/png",
      ext: ".png",
      fileName: `pago-movil-${banco.id}.png`,
      mediaPath,
      personalizado: false,
      oficial: false,
    };
  }

  async function guardarQrCustom(bancoId, base64, mime) {
    const banco = validarBanco(bancoId);
    let cleanMime = String(mime || "").trim().toLowerCase();
    let rawB64 = String(base64 || "").trim();

    const dataUriMatch = rawB64.match(/^data:([^;]+);base64,(.+)$/i);
    if (dataUriMatch) {
      if (!cleanMime) cleanMime = dataUriMatch[1].toLowerCase();
      rawB64 = dataUriMatch[2];
    }

    const ext = MIME_PERMITIDOS[cleanMime];
    if (!ext) {
      throw Object.assign(new Error("Formato de imagen inválido. Usa PNG, JPG o WEBP."), { status: 400 });
    }
    if (!rawB64) {
      throw Object.assign(new Error("Falta la imagen del código QR."), { status: 400 });
    }

    const buffer = Buffer.from(rawB64, "base64");
    if (buffer.length < MIN_QR_BYTES || buffer.length > MAX_QR_BYTES) {
      throw Object.assign(new Error("El QR debe pesar entre 100 bytes y 2 MB."), { status: 400 });
    }

    const hash = crypto.createHash("sha1").update(buffer).digest("hex").slice(0, 8);
    const nombre = `qr_custom_${banco.id}_${hash}${ext}`;
    fs.writeFileSync(path.join(waDir, nombre), buffer);

    const cfg = leerCfg();
    cfg[banco.id] = nombre;
    guardarCfg(cfg);

    return obtenerQrBanco(banco.id);
  }

  async function borrarQrCustom(bancoId) {
    const banco = validarBanco(bancoId);
    const cfg = leerCfg();
    if (Object.prototype.hasOwnProperty.call(cfg, banco.id)) {
      delete cfg[banco.id];
      guardarCfg(cfg);
    }
    return obtenerQrBanco(banco.id);
  }

  async function listarBancos() {
    const ids = ["venezuela", "bancamiga"];
    const lista = [];
    for (const id of ids) {
      const base = WA_BANCOS[id];
      try {
        const info = await obtenerQrBanco(id);
        lista.push({
          ...base,
          personalizado: info.personalizado,
          oficial: Boolean(info.oficial),
          mediaPath: info.mediaPath,
        });
      } catch (err) {
        if (err && err.code === "MODULE_NOT_FOUND") {
          lista.push({
            ...base,
            personalizado: false,
            oficial: false,
            mediaPath: null,
          });
        } else {
          throw err;
        }
      }
    }
    return lista;
  }

  return {
    obtenerQrBanco,
    guardarQrCustom,
    borrarQrCustom,
    listarBancos,
  };
}

module.exports = { WA_BANCOS, crearGestorQrBancos };
