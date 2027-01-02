// Servidor HTTP/API completo de Pa'l Antojo para Docker / Dokploy
// Implementa /auth/v1/*, /rest/v1/*, /storage/v1/object/*, Web Push y archivos estáticos
// manteniendo compatibilidad total con caja/, delivery/, admin/, pantalla/ y la carta pública.
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { drenarColaPush, enviarPush, endpointSeguro, VAPID_PUBLICA_DEFECTO } = require("./push");
const { crearModuloWa } = require("./wa");
const { crearModuloBancoAuto } = require("./banco-auto");

const PORT = Number(process.env.PORT || 3000);
const WEB_DIR = path.resolve(process.env.WEB_DIR || path.join(__dirname, ".."));
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const TOKEN_TTL_SEC = 3600;
const REFRESH_TTL_MS = 30 * 864e5;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' data: blob: https://ve.dolarapi.com",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const STATIC_ROOTS = new Set(["index.html", "menu.js", "admin", "app", "caja", "delivery", "pantalla", "fotos"]);
const ALLOWED_MIME_MEDIA = new Set(["application/json", "image/jpeg", "image/png", "image/webp"]);

fs.mkdirSync(path.join(DATA_DIR, "menu"), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "facturas"), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, "pagos"), { recursive: true });

function obtenerJwtSecret() {
  const env = (process.env.JWT_SECRET || "").trim();
  if (env.length >= 16) return env;
  const archivo = path.join(DATA_DIR, ".jwt_secret");
  try {
    const guardado = fs.readFileSync(archivo, "utf8").trim();
    if (guardado.length >= 32) return guardado;
  } catch (_) {}
  const nuevo = crypto.randomBytes(48).toString("hex");
  fs.writeFileSync(archivo, nuevo, { mode: 0o600 });
  return nuevo;
}
const JWT_SECRET = obtenerJwtSecret();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://palantojo:palantojo@postgres:5432/palantojo",
  max: 15,
});

const moduloWa = crearModuloWa({
  pool,
  dataDir: DATA_DIR,
  extraerBearer,
  conSesionPg,
  readJsonBody,
  sendJson,
  safeJoin,
  MIME,
});

const moduloBancoAuto = crearModuloBancoAuto({
  pool,
  dataDir: DATA_DIR,
  extraerBearer,
  conSesionPg,
  readJsonBody,
  sendJson,
});

function headersSeguridad(reqPath, ext = "") {
  const h = {
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "geolocation=(self), camera=(self), microphone=(), payment=(), usb=()",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Permitted-Cross-Domain-Policies": "none",
  };
  if (reqPath === "/caja/sw.js" || reqPath === "/delivery/sw.js" || reqPath === "/pantalla/sw.js" || ext === ".html") {
    h["Cache-Control"] = "no-store, must-revalidate";
  } else if ([".jpg", ".jpeg", ".png", ".webp", ".svg", ".ico"].includes(ext)) {
    h["Cache-Control"] = "public, no-cache";
  } else if (ext === ".js" || ext === ".json" || ext === ".webmanifest") {
    h["Cache-Control"] = "no-cache";
  }
  return h;
}

function sendJson(res, status, data, extraHeaders = {}) {
  if (!res.headersSent) {
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    });
    res.end(JSON.stringify(data));
  }
  return true;
}

function safeJoin(base, rel) {
  const clean = String(rel || "").replace(/^\/+/, "");
  if (!clean || clean.includes("\0") || clean.includes("\\")) return null;
  const full = path.resolve(base, clean);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

function streamArchivo(file, res, status, headers) {
  const st = fs.createReadStream(file);
  st.on("open", () => {
    if (!res.headersSent) res.writeHead(status, headers);
    st.pipe(res);
  });
  st.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
    } else if (!res.destroyed) {
      res.destroy();
    }
  });
  res.on("close", () => { if (!st.destroyed) st.destroy(); });
}

function readRawBody(req, maxBytes = MAX_MEDIA_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Archivo o petición demasiado grande."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  const buf = await readRawBody(req, maxBytes);
  if (!buf.length) return {};
  try {
    const val = JSON.parse(buf.toString("utf8"));
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      throw Object.assign(new Error("Se esperaba un objeto JSON."), { status: 400 });
    }
    return val;
  } catch (e) {
    if (e?.status === 400) throw e;
    throw Object.assign(new Error("JSON inválido."), { status: 400 });
  }
}

// Limitador de intentos contra fuerza bruta / abuso en endpoints públicos de auth
const rateBuckets = new Map();
function obtenerIpCliente(req) {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xff || req.socket?.remoteAddress || "desconocida";
}
function verificarRate(clave, maxIntentos, ventanaMs) {
  const ahora = Date.now();
  const prev = (rateBuckets.get(clave) || []).filter((t) => ahora - t < ventanaMs);
  if (prev.length >= maxIntentos) {
    rateBuckets.set(clave, prev);
    return false;
  }
  return true;
}
function registrarRate(clave, ventanaMs) {
  const ahora = Date.now();
  const prev = (rateBuckets.get(clave) || []).filter((t) => ahora - t < ventanaMs);
  prev.push(ahora);
  rateBuckets.set(clave, prev);
}
function limpiarRate(clave) {
  rateBuckets.delete(clave);
}

function extraerBearer(req) {
  const auth = req.headers.authorization || "";
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  try {
    const dec = jwt.verify(m[1], JWT_SECRET);
    if (!dec || !dec.sub || !dec.email) return null;
    return { uid: String(dec.sub), email: String(dec.email).toLowerCase() };
  } catch {
    return null;
  }
}

async function conSesionPg(user, fn) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (user) {
      await client.query("select set_config('app.uid', $1, true), set_config('app.email', $2, true)", [user.uid, user.email]);
    } else {
      await client.query("select set_config('app.uid', '', true), set_config('app.email', '', true)");
    }
    const res = await fn(client);
    await client.query("commit");
    return res;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function emitirSesion(client, userRow) {
  const access_token = jwt.sign(
    { sub: userRow.id, email: userRow.email, role: "authenticated" },
    JWT_SECRET,
    { expiresIn: TOKEN_TTL_SEC }
  );
  const refresh_token = crypto.randomBytes(36).toString("base64url");
  await client.query(
    "insert into auth_local.refresh_tokens (token, user_id, expira) values ($1, $2, now() + $3 * interval '1 millisecond')",
    [refresh_token, userRow.id, REFRESH_TTL_MS]
  );
  return {
    access_token,
    token_type: "bearer",
    expires_in: TOKEN_TTL_SEC,
    refresh_token,
    user: { id: userRow.id, email: userRow.email },
  };
}

function statusPorErrorPg(err) {
  if (err && err.code === "42501") return 403;
  if (err && (err.code === "22023" || err.code === "P0001" || err.code === "23514")) return 400;
  return err?.status || 500;
}

// Listado estricto de funciones RPC permitidas y firma de argumentos esperada
const ALLOWED_RPCS = {
  mi_rol: { args: [] },
  rol_actual: { sql: "mi_rol", args: [] },
  puede_entrar: { args: [] },
  es_admin: { args: [] },
  es_encargado_o_admin: { args: [] },
  dlv_puedo_entrar: { args: [] },
  estado_clave: { args: [] },
  registrar_cambio_clave: { args: [] },
  guardar_registros: { args: ["filas"], cast: ["jsonb"] },
  personal_turnos: { args: [] },
  usuarios_lista: { args: [] },
  usuarios_guardar: { args: ["p_email", "p_nombre", "p_rol", "p_activo"], cast: ["text", "text", "text", "boolean"] },
  usuarios_quitar: { args: ["p_email"], cast: ["text"] },
  dlv_pedir: { args: ["p"], cast: ["jsonb"] },
  dlv_cancelar: { args: ["eid"], cast: ["text"] },
  dlv_marcar_entregado: { args: ["eid", "efectivo"], cast: ["text", "numeric"], defaults: { efectivo: null } },
  dlv_tablero: { args: ["dias"], cast: ["int"], defaults: { dias: 35 } },
  dlv_liquidar: { args: ["quien"], cast: ["text"] },
  dlv_guardar_repartidor: { args: ["p"], cast: ["jsonb"] },
  dlv_borrar_repartidor: { args: ["quien"], cast: ["text"] },
  dlv_quien_soy: { args: [] },
  dlv_registrarme: { args: ["p"], cast: ["jsonb"] },
  dlv_yo: { args: ["p"], cast: ["jsonb"], defaults: { p: {} } },
  dlv_aceptar: { args: ["eid"], cast: ["text"] },
  dlv_rechazar: { args: ["eid"], cast: ["text"] },
  dlv_avance: { args: ["eid", "paso", "efectivo"], cast: ["text", "text", "numeric"], defaults: { efectivo: null } },
  dlv_push: { args: ["sub"], cast: ["jsonb"] },
  dlv_billetera: { args: ["accion", "p"], cast: ["text", "jsonb"], defaults: { accion: "ver", p: {} } },
  dlv_retiros_caja: { args: [] },
  dlv_pagar_retiro: { args: ["solicitud"], cast: ["uuid"] },
};

const DELIVERY_PUSH_RPCS = new Set(["dlv_pedir", "dlv_cancelar", "dlv_aceptar", "dlv_rechazar", "dlv_avance", "dlv_yo", "dlv_tablero", "dlv_guardar_repartidor", "dlv_borrar_repartidor", "dlv_pagar_retiro", "dlv_liquidar", "dlv_marcar_entregado"]);

async function manejarAuth(req, res, url) {
  if (!url.pathname.startsWith("/auth/v1/")) return false;
  if (req.method === "POST" && url.pathname === "/auth/v1/token") {
    const grant = url.searchParams.get("grant_type");
    const body = await readJsonBody(req, 64 * 1024);

    if (grant === "password") {
      const ip = obtenerIpCliente(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const keyIp = `login:ip:${ip}`;
      const keyMail = `login:mail:${ip}:${email}`;
      if (!verificarRate(keyIp, 30, 15 * 60e3) || (email && !verificarRate(keyMail, 10, 15 * 60e3))) {
        return sendJson(res, 429, { error: "too_many_requests", msg: "Demasiados intentos fallidos. Espera 15 minutos." });
      }
      if (!email || !password) {
        return sendJson(res, 400, { error: "invalid_grant", error_code: "invalid_credentials", msg: "Correo o contraseña incorrectos." });
      }
      const { rows } = await pool.query("select * from auth_local.users where email = $1 limit 1", [email]);
      const u = rows[0];
      const hashOk = u && await bcrypt.compare(password, u.encrypted_password).catch(() => false);
      if (!u || !hashOk) {
        registrarRate(keyIp, 15 * 60e3);
        registrarRate(keyMail, 15 * 60e3);
        return sendJson(res, 400, { error: "invalid_grant", error_code: "invalid_credentials", msg: "Correo o contraseña incorrectos." });
      }
      if (!u.email_confirmed_at || (u.banned_until && new Date(u.banned_until) >= new Date())) {
        return sendJson(res, 403, { error: "access_denied", msg: "Este usuario no está activo." });
      }
      limpiarRate(keyMail);
      const ses = await conSesionPg(null, (c) => emitirSesion(c, u));
      return sendJson(res, 200, ses);
    }

    if (grant === "refresh_token") {
      const rt = String(body.refresh_token || "").trim();
      if (!rt) return sendJson(res, 400, { error: "invalid_grant", msg: "Sesión expirada." });
      const ses = await conSesionPg(null, async (c) => {
        const { rows } = await c.query(
          "delete from auth_local.refresh_tokens where token = $1 and expira > now() returning user_id",
          [rt]
        );
        if (!rows.length) return null;
        const { rows: ur } = await c.query(
          "select * from auth_local.users where id = $1 and email_confirmed_at is not null and (banned_until is null or banned_until < now())",
          [rows[0].user_id]
        );
        if (!ur.length) return null;
        return emitirSesion(c, ur[0]);
      });
      if (!ses) return sendJson(res, 400, { error: "invalid_grant", msg: "Sesión expirada. Vuelve a entrar." });
      return sendJson(res, 200, ses);
    }

    return sendJson(res, 400, { error: "unsupported_grant_type", msg: "Tipo de acceso no soportado." });
  }

  if (req.method === "POST" && url.pathname === "/auth/v1/signup") {
    const ip = obtenerIpCliente(req);
    const keySignup = `signup:ip:${ip}`;
    if (!verificarRate(keySignup, 6, 60 * 60e3)) {
      return sendJson(res, 429, { msg: "Demasiados registros desde este equipo. Intenta más tarde." });
    }
    const body = await readJsonBody(req, 64 * 1024);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return sendJson(res, 400, { msg: "Escribe un correo válido." });
    }
    if (password.length < 6) {
      return sendJson(res, 422, { error_code: "weak_password", msg: "La contraseña debe tener al menos 6 caracteres." });
    }
    registrarRate(keySignup, 60 * 60e3);
    const ses = await conSesionPg(null, async (c) => {
      const { rows: equipo } = await c.query(
        "select 1 from public.administradores where lower(email) = $1 union all select 1 from public.personal where lower(email) = $1 limit 1",
        [email]
      );
      if (equipo.length) {
        throw Object.assign(new Error("Ese correo es del equipo de la tienda. Pide tu clave al dueño."), { status: 403 });
      }
      const { rows: prev } = await c.query("select 1 from auth_local.users where email = $1 limit 1", [email]);
      if (prev.length) {
        throw Object.assign(new Error("User already registered"), { status: 400 });
      }
      const hash = await bcrypt.hash(password, 10);
      const { rows: ins } = await c.query(
        "insert into auth_local.users (email, encrypted_password, email_confirmed_at) values ($1, $2, now()) returning *",
        [email, hash]
      );
      return emitirSesion(c, ins[0]);
    });
    return sendJson(res, 200, ses);
  }

  if (req.method === "PUT" && url.pathname === "/auth/v1/user") {
    const user = extraerBearer(req);
    if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." });
    const body = await readJsonBody(req, 32 * 1024);
    const nueva = String(body.password || "");
    if (nueva.length < 6) {
      return sendJson(res, 422, { error_code: "weak_password", msg: "Usa al menos 6 caracteres." });
    }
    await conSesionPg(user, async (c) => {
      const { rows } = await c.query("select encrypted_password from auth_local.users where id = $1 and email = $2", [user.uid, user.email]);
      if (!rows.length) throw Object.assign(new Error("Sesión no válida."), { status: 401 });
      if (await bcrypt.compare(nueva, rows[0].encrypted_password).catch(() => false)) {
        throw Object.assign(new Error("La nueva es igual a la actual."), { status: 422, error_code: "same_password" });
      }
      const hash = await bcrypt.hash(nueva, 10);
      await c.query("update auth_local.users set encrypted_password = $1, actualizado = now() where id = $2", [hash, user.uid]);
      await c.query("delete from auth_local.refresh_tokens where user_id = $1", [user.uid]);
    });
    return sendJson(res, 200, { id: user.uid, email: user.email });
  }

  return false;
}

function sanitizarPedidoParaInventario(datos) {
  if (!datos || typeof datos !== "object") return {};
  return {
    id: datos.id || "",
    fecha: datos.fecha || "",
    hora: datos.hora || "",
    creado: datos.creado || 0,
    actualizado: datos.actualizado || 0,
    devuelto: Boolean(datos.devuelto),
    merma: Boolean(datos.merma),
    estado: datos.estado || "",
    origen: datos.origen || "",
    rev: datos.rev || 1,
    items: Array.isArray(datos.items)
      ? datos.items.map(i => ({ q: Number(i && i.q) || 0, n: String((i && i.n) || ""), d: String((i && i.d) || "") }))
      : [],
  };
}

function parseRegistrosOr(rawOr) {
  if (!rawOr) return null;
  const inner = rawOr.trim().replace(/^\(/, "").replace(/\)$/, "");
  if (!inner) return null;
  const conds = [];
  const params = [];
  for (const part of inner.split(",")) {
    const p = part.trim();
    if (p.startsWith("id.eq.")) {
      params.push(p.slice(6));
      conds.push(`id = $${params.length}`);
    } else if (p.startsWith("id.like.")) {
      const pat = p.slice(8).replace(/\*/g, "%");
      params.push(pat);
      conds.push(`id like $${params.length}`);
    }
  }
  return conds.length ? { sql: `(${conds.join(" or ")})`, params } : null;
}

function fechaCaracasHoy() {
  return new Date(Date.now() - 4 * 3600 * 1000).toISOString().slice(0, 10);
}

function ahoraCaracasPartes() {
  const d = new Date(Date.now() - 4 * 3600 * 1000);
  return { fecha: d.toISOString().slice(0, 10), hora: d.getUTCHours() };
}

const BOT_MENU_RE = /bot|crawler|spider|curl|wget|python|go-http|scanner|zgrab|censys|shodan|nuclei|nmap|masscan|uptime|monitor|headless|facebookexternalhit|whatsapp|telegrambot/i;
let menuVisitasListo = false;
const menuVisitasDedup = new Map();

async function asegurarTablaMenuVisitas() {
  if (menuVisitasListo) return;
  await pool.query(`
    create table if not exists public.menu_visitas (
      id bigint generated always as identity primary key,
      fecha date not null,
      hora smallint not null check (hora between 0 and 23),
      tipo text not null check (tipo in ('visita', 'pedido_wa')),
      visitante_hash text not null,
      dispositivo text not null default 'otro' check (dispositivo in ('movil', 'pc', 'otro')),
      creado timestamptz not null default now()
    );
    create index if not exists menu_visitas_fecha_tipo_idx on public.menu_visitas (fecha desc, tipo);
    create index if not exists menu_visitas_creado_idx on public.menu_visitas (creado desc);
  `);
  menuVisitasListo = true;
}

async function manejarMenuVisitas(req, res, url) {
  if (url.pathname === "/api/menu/visita" && req.method === "POST") {
    const ip = obtenerIpCliente(req);
    const rateKey = "menu_vis:" + ip;
    if (!verificarRate(rateKey, 40, 10 * 60e3)) {
      return sendJson(res, 200, { ok: true, ignorado: true }, { "Cache-Control": "no-store" });
    }
    registrarRate(rateKey, 10 * 60e3);

    const ua = String(req.headers["user-agent"] || "").trim();
    if (!ua || BOT_MENU_RE.test(ua)) {
      return sendJson(res, 200, { ok: true, ignorado: true }, { "Cache-Control": "no-store" });
    }

    const body = await readJsonBody(req, 4096);
    const tipo = String(body.tipo || "").trim();
    if (tipo !== "visita" && tipo !== "pedido_wa") {
      return sendJson(res, 400, { ok: false, message: "Tipo inválido." }, { "Cache-Control": "no-store" });
    }
    const sidRaw = String(body.sid || "").trim();
    const sid = /^[A-Za-z0-9_-]{6,40}$/.test(sidRaw) ? sidRaw : "";
    const visitanteHash = crypto
      .createHash("sha256")
      .update(JWT_SECRET + "|" + (sid ? "s:" + sid : "i:" + ip + "|" + ua.slice(0, 80)))
      .digest("hex")
      .slice(0, 16);

    const dedupKey = tipo + "|" + visitanteHash;
    const ventanaMs = tipo === "visita" ? 30 * 60e3 : 60e3;
    const ahoraMs = Date.now();
    const prevMs = menuVisitasDedup.get(dedupKey) || 0;
    if (ahoraMs - prevMs < ventanaMs) {
      return sendJson(res, 200, { ok: true, dedup: true }, { "Cache-Control": "no-store" });
    }
    menuVisitasDedup.set(dedupKey, ahoraMs);

    const dispositivo = /android|iphone|ipad|ipod|mobile/i.test(ua)
      ? "movil"
      : /windows|macintosh|linux|cros/i.test(ua)
        ? "pc"
        : "otro";
    const { fecha, hora } = ahoraCaracasPartes();

    await asegurarTablaMenuVisitas();
    await pool.query(
      "insert into public.menu_visitas (fecha, hora, tipo, visitante_hash, dispositivo) values ($1::date, $2, $3, $4, $5)",
      [fecha, hora, tipo, visitanteHash, dispositivo]
    );
    return sendJson(res, 200, { ok: true }, { "Cache-Control": "no-store" });
  }

  if (url.pathname === "/api/menu/visitas" && req.method === "GET") {
    const user = extraerBearer(req);
    if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." });
    const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
    if (rol !== "admin" && rol !== "encargado") {
      return sendJson(res, 403, { message: "Solo Administración o Encargado puede ver visitas del menú." });
    }

    const hoyFecha = fechaCaracasHoy();
    const hastaRaw = String(url.searchParams.get("hasta") || "").trim();
    const hasta = /^\d{4}-\d{2}-\d{2}$/.test(hastaRaw) ? hastaRaw : hoyFecha;
    const hastaMs = Date.parse(hasta + "T12:00:00Z");
    const desdeDefecto = new Date(hastaMs - 6 * 864e5).toISOString().slice(0, 10);
    const desdeRaw = String(url.searchParams.get("desde") || "").trim();
    let desde = /^\d{4}-\d{2}-\d{2}$/.test(desdeRaw) ? desdeRaw : desdeDefecto;
    if (desde > hasta) desde = hasta;
    const minDesde = new Date(hastaMs - 89 * 864e5).toISOString().slice(0, 10);
    if (desde < minDesde) desde = minDesde;

    await asegurarTablaMenuVisitas();
    const [resQ, diaQ, horaQ, hoyQ] = await Promise.all([
      pool.query(
        `select
           count(*) filter (where tipo = 'visita')::int as visitas,
           count(distinct visitante_hash) filter (where tipo = 'visita')::int as unicos,
           count(*) filter (where tipo = 'pedido_wa')::int as pedidos_wa,
           count(distinct visitante_hash) filter (where tipo = 'pedido_wa')::int as unicos_pedido,
           count(distinct visitante_hash) filter (where tipo = 'visita' and dispositivo = 'movil')::int as movil,
           count(distinct visitante_hash) filter (where tipo = 'visita' and dispositivo = 'pc')::int as pc,
           count(distinct visitante_hash) filter (where tipo = 'visita' and dispositivo = 'otro')::int as otro
         from public.menu_visitas
         where fecha between $1::date and $2::date`,
        [desde, hasta]
      ),
      pool.query(
        `select
           to_char(fecha, 'YYYY-MM-DD') as fecha,
           count(*) filter (where tipo = 'visita')::int as visitas,
           count(distinct visitante_hash) filter (where tipo = 'visita')::int as unicos,
           count(*) filter (where tipo = 'pedido_wa')::int as pedidos_wa
         from public.menu_visitas
         where fecha between $1::date and $2::date
         group by fecha
         order by fecha asc`,
        [desde, hasta]
      ),
      pool.query(
        `select
           hora::int as hora,
           count(*) filter (where tipo = 'visita')::int as visitas,
           count(*) filter (where tipo = 'pedido_wa')::int as pedidos_wa
         from public.menu_visitas
         where fecha between $1::date and $2::date
         group by hora
         order by hora asc`,
        [desde, hasta]
      ),
      pool.query(
        `select
           count(*) filter (where tipo = 'visita')::int as visitas,
           count(distinct visitante_hash) filter (where tipo = 'visita')::int as unicos,
           count(*) filter (where tipo = 'pedido_wa')::int as pedidos_wa
         from public.menu_visitas
         where fecha = $1::date`,
        [hoyFecha]
      ),
    ]);

    return sendJson(res, 200, {
      ok: true,
      desde,
      hasta,
      hoy: hoyQ.rows[0] || { visitas: 0, unicos: 0, pedidos_wa: 0 },
      resumen: resQ.rows[0] || { visitas: 0, unicos: 0, pedidos_wa: 0, unicos_pedido: 0, movil: 0, pc: 0, otro: 0 },
      porDia: diaQ.rows,
      porHora: horaQ.rows,
    }, { "Cache-Control": "no-store" });
  }

  return false;
}

const MENU_ESTADO_ID = "cfg:menu_delivery";
const MENU_ESTADO_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Cache-Control": "no-store",
};
let menuEstadoCache = { ts: 0, data: null };

async function manejarMenuEstado(req, res, url) {
  if (url.pathname !== "/api/menu/estado") return false;
  if (req.method === "OPTIONS") {
    res.writeHead(204, MENU_ESTADO_CORS);
    res.end();
    return true;
  }
  if (req.method === "GET") {
    const ahora = Date.now();
    if (menuEstadoCache.data && ahora - menuEstadoCache.ts < 3000) {
      sendJson(res, 200, menuEstadoCache.data, MENU_ESTADO_CORS);
      return true;
    }
    const { rows } = await pool.query("select datos from public.registros where id = $1", [MENU_ESTADO_ID]);
    const d = (rows[0] && rows[0].datos && typeof rows[0].datos === "object") ? rows[0].datos : {};
    const data = {
      ok: true,
      activo: d.activo !== false,
      mensaje: typeof d.mensaje === "string" ? d.mensaje : "",
      actualizado: Number(d.actualizado || 0),
      por: String(d.por || ""),
    };
    menuEstadoCache = { ts: ahora, data };
    sendJson(res, 200, data, MENU_ESTADO_CORS);
    return true;
  }
  if (req.method === "POST") {
    const user = extraerBearer(req);
    if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." }, MENU_ESTADO_CORS);
    const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
    if (rol !== "admin" && rol !== "encargado") {
      return sendJson(res, 403, { message: "Solo Administración o Encargado puede activar o pausar el menú." }, MENU_ESTADO_CORS);
    }
    const body = await readJsonBody(req, 8 * 1024);
    const activo = body && body.activo !== false;
    const mensaje = String((body && body.mensaje) ?? "").replace(/[<>"`]/g, "").trim().slice(0, 220);
    const datos = { activo, mensaje, por: user.email, actualizado: Date.now() };
    await pool.query(
      "insert into public.registros (id, datos, actualizado) values ($1, $2::jsonb, now()) on conflict (id) do update set datos = excluded.datos, actualizado = now()",
      [MENU_ESTADO_ID, JSON.stringify(datos)]
    );
    const data = { ok: true, ...datos };
    menuEstadoCache = { ts: Date.now(), data };
    sendJson(res, 200, data, MENU_ESTADO_CORS);
    return true;
  }
  return false;
}

const MAPS_HOSTS_INICIO = new Set(["maps.app.goo.gl", "goo.gl", "maps.google.com", "www.google.com"]);
const MAPS_HOST_RE = /(?:^|\.)(?:google\.com|goo\.gl|google\.co\.ve)$/i;
const COORDS_RE = /(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/;

function extraerCoordsDeUrl(urlStr) {
  const s = String(urlStr || "");
  const pats = [
    /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/,
    /[?&](?:q|query|ll|destination)=(-?\d{1,2}\.\d+)(?:,|%2C)(-?\d{1,3}\.\d+)/i,
    /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/,
  ];
  for (const re of pats) {
    const m = s.match(re);
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

async function resolverCoordsUbicacion(raw) {
  const txt = String(raw || "").trim();
  if (!txt) return txt;
  const urlCoords = extraerCoordsDeUrl(txt);
  if (urlCoords) return `https://maps.google.com/?q=${urlCoords.lat},${urlCoords.lng}`;
  const directa = txt.match(COORDS_RE);
  if (directa) {
    const lat = Number(directa[1]);
    const lng = Number(directa[2]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return txt;
    }
  }

  let actual;
  try {
    const u = new URL(txt);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return txt;
    if (!MAPS_HOSTS_INICIO.has(u.hostname.toLowerCase())) return txt;
    actual = u.toString();
  } catch {
    return txt;
  }

  for (let i = 0; i < 3; i++) {
    try {
      const resp = await fetch(actual, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(4000) });
      const loc = resp.headers.get("location") || "";
      if (resp.body && typeof resp.body.cancel === "function") resp.body.cancel().catch(() => {});
      if (!loc) break;
      const nextUrl = new URL(loc, actual);
      if (nextUrl.protocol !== "https:" || nextUrl.username || nextUrl.password || nextUrl.port) break;
      if (!MAPS_HOST_RE.test(nextUrl.hostname.toLowerCase())) break;
      actual = nextUrl.toString();
      const c = extraerCoordsDeUrl(actual);
      if (c) return `https://maps.google.com/?q=${c.lat},${c.lng}`;
    } catch {
      break;
    }
  }
  return txt;
}

async function manejarDlvPushTest(req, res, url) {
  if (req.method !== "POST" || url.pathname !== "/api/dlv/push-test") return false;
  const user = extraerBearer(req);
  if (!user) return sendJson(res, 401, { ok: false, message: "Vuelve a entrar." });

  const info = await conSesionPg(user, async (c) => {
    const { rows: okR } = await c.query("select public.es_repartidor() as ok");
    if (!okR[0]?.ok) return { sinPermiso: true };
    const { rows } = await c.query("select push from public.repartidores where email = $1 limit 1", [user.email]);
    return { sinPermiso: false, sub: rows[0]?.push || null };
  });
  if (info.sinPermiso) return sendJson(res, 403, { ok: false, message: "Solo repartidores activos pueden probar avisos." });

  const privada = (process.env.VAPID_PRIVADA || "").trim();
  const publica = (process.env.VAPID_PUBLICA || VAPID_PUBLICA_DEFECTO).trim();
  const contacto = (process.env.VAPID_CONTACTO || "mailto:avisos@piramide.com.ve").trim();
  if (!privada) {
    return sendJson(res, 503, { ok: false, message: "Falta configurar VAPID_PRIVADA en el servidor." });
  }
  const sub = info.sub;
  if (!sub || !endpointSeguro(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
    return sendJson(res, 400, { ok: false, message: "Primero activa los avisos en este teléfono." });
  }
  try {
    const pr = await enviarPush(
      sub,
      { titulo: "Prueba de aviso · Pa'l Antojo 🛵", cuerpo: "Los avisos funcionan correctamente en este teléfono.", tag: "dlv-prueba" },
      { publica, privada, contacto }
    );
    if (pr.status === 404 || pr.status === 410) {
      await pool.query("update public.repartidores set push = null where email = $1 and push->>'endpoint' = $2", [user.email, sub.endpoint]).catch(() => {});
      return sendJson(res, 410, { ok: false, expirado: true, message: "La suscripción expiró. Toca 'Activar avisos' de nuevo." });
    }
    if (!pr.ok) {
      return sendJson(res, 502, { ok: false, message: `El servicio de notificaciones respondió ${pr.status}.` });
    }
    return sendJson(res, 200, { ok: true, message: "Aviso enviado. Deberías verlo en unos segundos." });
  } catch (e) {
    return sendJson(res, 502, { ok: false, message: "No se pudo conectar al servicio de notificaciones." });
  }
}

async function manejarEstadoCaja(req, res, url) {
  if (req.method !== "GET" || url.pathname !== "/api/caja/estado") return false;
  const user = extraerBearer(req);
  if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." });
  const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
  if (!rol) return sendJson(res, 403, { message: "Sin permiso." });
  const fParam = String(url.searchParams.get("fecha") || "").trim();
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(fParam) ? fParam : fechaCaracasHoy();
  const { rows } = await pool.query("select datos from public.registros where id = $1", ["dia:" + fecha]);
  const d = (rows[0] && rows[0].datos && typeof rows[0].datos === "object") ? rows[0].datos : {};
  const estado = d.estado === "abierto" ? "abierto" : d.estado === "cerrado" ? "cerrado" : "sin_abrir";
  return sendJson(res, 200, {
    ok: true,
    fecha,
    estado,
    abierta: estado === "abierto",
    abiertaPor: String((d.abrir && d.abrir.por) || ""),
    abiertaHora: String((d.abrir && d.abrir.hora) || ""),
    cerradaPor: String((d.cierre && d.cierre.por) || ""),
    cerradaHora: String((d.cierre && d.cierre.hora) || ""),
  }, { "Cache-Control": "no-store" });
}

async function manejarRest(req, res, url) {
  if (!url.pathname.startsWith("/rest/v1/")) return false;
  const user = extraerBearer(req);
  if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." });

  if (req.method === "GET" && url.pathname === "/rest/v1/registros") {
    const actGt = url.searchParams.get("actualizado") || "";
    const orRaw = url.searchParams.get("or") || "";
    const orderRaw = url.searchParams.get("order") || "actualizado.asc";
    const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 1000) || 1000, 1), 1000);
    const offset = Math.max(Number(url.searchParams.get("offset") || 0) || 0, 0);

    const rows = await conSesionPg(user, async (c) => {
      const { rows: authRows } = await c.query("select public.mi_rol() as rol");
      const rol = authRows[0] && authRows[0].rol;
      if (!rol) throw Object.assign(new Error("Sin permiso."), { status: 403 });

      const params = [rol];
      const where = ["public.rol_puede_ver_registro($1, id)"];

      if (actGt.startsWith("gt.")) {
        const ts = actGt.slice(3);
        if (!ts || Number.isNaN(Date.parse(ts))) {
          throw Object.assign(new Error("Fecha de filtro inválida."), { status: 400 });
        }
        params.push(ts);
        where.push(`actualizado > $${params.length}::timestamptz`);
      }
      const parsedOr = parseRegistrosOr(orRaw);
      if (parsedOr) {
        const offsetParams = parsedOr.params.map((_, i) => `$${params.length + i + 1}`);
        let idx = 0;
        const sqlReindexed = parsedOr.sql.replace(/\$\d+/g, () => offsetParams[idx++]);
        params.push(...parsedOr.params);
        where.push(sqlReindexed);
      }

      const orderCol = orderRaw.startsWith("id.") ? "id" : "actualizado";
      const orderDir = orderRaw.endsWith(".desc") ? "desc" : "asc";
      params.push(limit, offset);

      const q = `select id, datos, actualizado from public.registros
                 where ${where.join(" and ")}
                 order by ${orderCol} ${orderDir}
                 limit $${params.length - 1} offset $${params.length}`;
      const r = await c.query(q, params);
      if (rol === "cocina" || rol === "inventario") {
        return r.rows.map((row) => (
          row.id === "inv" || String(row.id || "").startsWith("mov:")
            ? row
            : { ...row, datos: sanitizarPedidoParaInventario(row.datos) }
        ));
      }
      return r.rows;
    });
    return sendJson(res, 200, rows, { "Cache-Control": "no-store" });
  }

  if (req.method === "POST" && url.pathname.startsWith("/rest/v1/rpc/")) {
    const fnName = url.pathname.slice("/rest/v1/rpc/".length);
    const spec = ALLOWED_RPCS[fnName];
    if (!spec) return sendJson(res, 404, { message: `Función desconocida: ${fnName}` });

    const body = await readJsonBody(req, 4 * 1024 * 1024);

    if (fnName === "dlv_pedir" && body.p && typeof body.p === "object" && typeof body.p.ubicacion === "string" && body.p.ubicacion.trim()) {
      body.p = { ...body.p, ubicacion: await resolverCoordsUbicacion(body.p.ubicacion) };
    }

    // Al guardar un usuario nuevo desde Ajustes en modo propio, crear su acceso inicial si se pasó p_clave (o clave temporal)
    let correoRevocar = "";
    const prevPorCobrar = new Map();
    const candidatosPorCobrar = (fnName === "guardar_registros" && Array.isArray(body.filas))
      ? body.filas.filter(f => {
          const fid = String(f && f.id || "");
          const d = f && f.datos;
          return fid && !fid.includes(":") && fid !== "inv" && fid !== "personal" && d && typeof d === "object" && d.estado === "por_cobrar" && !d.devuelto;
        })
      : [];
    let resultado = await conSesionPg(user, async (c) => {
      if (candidatosPorCobrar.length) {
        const ids = candidatosPorCobrar.map(f => String(f.id));
        const { rows: prevRows } = await c.query("select id, datos from public.registros where id = any($1::text[])", [ids]);
        prevRows.forEach(r => prevPorCobrar.set(String(r.id), r.datos));
      }
      if (fnName === "dlv_guardar_repartidor" && body.p && typeof body.p === "object" && body.p.email) {
        const claveDlv = String(body.p.clave || "").trim();
        const correoDlv = String(body.p.email || "").trim().toLowerCase();
        if (claveDlv) {
          const { rows: admCheck } = await c.query("select public.es_admin() as ok");
          if (admCheck[0]?.ok) {
            if (claveDlv.length < 6) {
              throw Object.assign(new Error("La contraseña inicial debe tener al menos 6 caracteres."), { status: 400 });
            }
            const hash = await bcrypt.hash(claveDlv, 10);
            const { rows: existeAuth } = await c.query("select id from auth_local.users where email = $1 limit 1", [correoDlv]);
            if (!existeAuth.length) {
              await c.query(
                "insert into auth_local.users (email, encrypted_password, email_confirmed_at) values ($1, $2, now()) on conflict (email) do nothing",
                [correoDlv, hash]
              );
            } else {
              await c.query("update auth_local.users set encrypted_password = $1, actualizado = now() where email = $2", [hash, correoDlv]);
              await c.query("delete from auth_local.refresh_tokens where user_id = $1", [existeAuth[0].id]);
            }
          }
        }
        const { clave: _claveOmit, ...pSinClave } = body.p;
        body.p = pSinClave;
      }
      if (fnName === "usuarios_guardar" && body.p_email) {
        const correo = String(body.p_email || "").trim().toLowerCase();
        const { rows: admCheck } = await c.query("select public.es_admin() as ok");
        if (admCheck[0]?.ok) {
          const claveInicial = String(body.p_clave || "").trim();
          const { rows: existeAuth } = await c.query("select id from auth_local.users where email = $1 limit 1", [correo]);
          if (!existeAuth.length && claveInicial.length >= 6) {
            const hash = await bcrypt.hash(claveInicial, 10);
            await c.query(
              "insert into auth_local.users (email, encrypted_password, email_confirmed_at) values ($1, $2, now()) on conflict (email) do nothing",
              [correo, hash]
            );
          } else if (existeAuth.length && claveInicial.length >= 6) {
            const hash = await bcrypt.hash(claveInicial, 10);
            await c.query("update auth_local.users set encrypted_password = $1, actualizado = now() where email = $2", [hash, correo]);
            await c.query("delete from auth_local.refresh_tokens where user_id = $1", [existeAuth[0].id]);
          } else if (body.p_activo === false) {
            if (existeAuth.length) await c.query("delete from auth_local.refresh_tokens where user_id = $1", [existeAuth[0].id]);
            if (correo !== user.email) correoRevocar = correo;
          }
        }
      }
      if (fnName === "usuarios_quitar" && body.p_email) {
        const correo = String(body.p_email || "").trim().toLowerCase();
        const { rows: admCheck } = await c.query("select public.es_admin() as ok");
        if (admCheck[0]?.ok && correo !== user.email) {
          await c.query("delete from auth_local.refresh_tokens rt using auth_local.users u where rt.user_id = u.id and u.email = $1", [correo]);
          correoRevocar = correo;
        }
      }

      const sqlName = spec.sql || fnName;
      const placeholders = spec.args.map((k, i) => `$${i + 1}::${spec.cast[i]}`);
      const values = spec.args.map((k, idx) => {
        const isJsonb = spec.cast[idx] === "jsonb";
        if (body[k] !== undefined) {
          if (body[k] === null) return null;
          return isJsonb ? JSON.stringify(body[k]) : body[k];
        }
        if (spec.defaults && k in spec.defaults) {
          if (spec.defaults[k] === null) return null;
          return isJsonb ? JSON.stringify(spec.defaults[k]) : spec.defaults[k];
        }
        return null;
      });
      const sql = `select public.${sqlName}(${placeholders.join(", ")}) as res`;
      const { rows } = await c.query(sql, values);
      return rows[0] ? rows[0].res : null;
    });

    if (correoRevocar && typeof moduloWa.revocarUsuario === "function") {
      moduloWa.revocarUsuario(correoRevocar).catch(() => {});
    }

    if (fnName === "guardar_registros" || DELIVERY_PUSH_RPCS.has(fnName)) {
      stockCache.ts = 0;
    }
    if (fnName === "guardar_registros" && Array.isArray(body.filas)) {
      const tocaInv = body.filas.some(f => {
        const fid = String(f && f.id || "");
        if (!fid) return false;
        const esMov = fid.startsWith("mov:");
        const esPed = !esMov && !fid.startsWith("dia:") && !fid.startsWith("per:") && !fid.startsWith("gf:") && !fid.startsWith("deu:") && fid !== "inv" && fid !== "personal";
        return esPed || (esMov && f.datos && f.datos.tipo === "merma");
      });
      if (tocaInv) revisarAlertasInventarioPush().catch(() => {});
      const idsPmAuto = [];
      for (const f of body.filas) {
        const fid = String(f && f.id || "");
        const d = f && f.datos;
        if (!fid || !d || typeof d !== "object") continue;
        if (fid.startsWith("deu:") && Array.isArray(d.abonos) && d.abonos.some(a => a && a.forma === "Pago móvil" && !a.anulado && !a.estadoBanco && !a.revisado)) {
          idsPmAuto.push(fid);
        } else if (!fid.includes(":") && fid !== "inv" && fid !== "personal" && !d.devuelto && Array.isArray(d.pagos) && d.pagos.some(x => x && x.forma === "Pago móvil" && !x.anulado && !x.estadoBanco && !x.revisado)) {
          idsPmAuto.push(fid);
        }
      }
      if (idsPmAuto.length) moduloBancoAuto.cruzarRegistrosGuardados(idsPmAuto).catch(() => {});
      if (candidatosPorCobrar.length) {
        const rechazados = new Set((resultado && Array.isArray(resultado.rechazados) ? resultado.rechazados : []).map(x => String(x && x.id || "")));
        const eventosPc = detectarEventosPorCobrar(candidatosPorCobrar, prevPorCobrar, rechazados);
        if (eventosPc.length) notificarCuentasPorCobrarPush(eventosPc, user.email).catch(() => {});
      }
    }
    if (DELIVERY_PUSH_RPCS.has(fnName)) {
      drenarColaPush(pool).catch(() => {});
    }
    if (fnName === "dlv_avance" && resultado === true && (body.paso === "en_camino" || body.paso === "entregado")) {
      moduloWa.avisarEstadoSiAuto(body.eid, body.paso).catch(() => {});
    }
    return sendJson(res, 200, resultado);
  }

  return false;
}

const stockCache = { ts: 0, hay: null, inv: null, consumoDe: null };

function normTxt(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

function numVal(v) {
  return Number(String(v == null ? "" : v).replace(",", ".")) || 0;
}

function nombreVentaMenu(c, it) {
  if (c.prefijo === "Empanada") {
    return `Empanada de ${String(it.name || "").toLowerCase()}`.replace("de pa'l antojo", "Pa'l Antojo");
  }
  if (c.prefijo === "Hamburguesa") return `Hamburguesa ${it.name}`;
  return it.name;
}

async function obtenerStockActual() {
  const ahora = Date.now();
  if (stockCache.hay && stockCache.inv && stockCache.consumoDe && ahora - stockCache.ts < 15000) {
    return stockCache;
  }
  const { rows } = await pool.query(
    "select id, datos from public.registros where id = 'inv' or id like 'mov:%' or (datos ? 'items' and datos ? 'creado')"
  );
  let inv = null;
  const movs = [];
  const pedidos = [];
  for (const r of rows) {
    if (r.id === "inv") inv = r.datos;
    else if (r.id.startsWith("mov:")) movs.push(r.datos);
    else if (r.datos && Array.isArray(r.datos.items) && r.datos.creado) pedidos.push(r.datos);
  }
  if (!inv || !Array.isArray(inv.insumos)) return { ts: ahora, hay: null, inv: null, consumoDe: null };

  const insMap = new Map(inv.insumos.map(x => [x.id, x]));
  const prepMap = new Map((inv.preps || []).map(x => [x.id, x]));
  const recetas = inv.recetas || {};
  const consumoDe = (n, d) => {
    const out = {};
    const sumar = (partes, factor) => (partes || []).forEach(x => {
      const c = numVal(x.c) * factor;
      if (!c) return;
      const pr = prepMap.get(x.i);
      if (pr) {
        if (numVal(pr.rinde) > 0) sumar(pr.partes, c / numVal(pr.rinde));
      } else if (insMap.has(x.i)) {
        out[x.i] = (out[x.i] || 0) + c;
      }
    });
    const r = recetas[normTxt(n)];
    if (r) sumar(r.partes, 1);
    String(d || "").split(" · ").map(normTxt).filter(Boolean).forEach(k => {
      const rd = recetas["+" + k];
      if (rd) sumar(rd.partes, 1);
    });
    return out;
  };

  const hay = {}, desde = {};
  inv.insumos.forEach(x => { hay[x.id] = 0; });
  const lista = movs.filter(m => m && !m.anulado && hay[m.ins] !== undefined).sort((a, b) => a.t - b.t);
  inv.insumos.forEach(x => {
    const m = lista.find(m => m.ins === x.id);
    desde[x.id] = m ? m.t - 1 : Infinity;
  });
  lista.forEach(m => { if (m.tipo === "conteo") { hay[m.ins] = numVal(m.c); desde[m.ins] = m.t; } });
  lista.forEach(m => {
    if (m.t > desde[m.ins]) {
      if (m.tipo === "entrada") hay[m.ins] += numVal(m.c);
      if (m.tipo === "merma") hay[m.ins] -= numVal(m.c);
    }
  });
  pedidos.forEach(p => {
    if (p.devuelto && !p.merma) return;
    p.items.forEach(i => Object.entries(consumoDe(i.n, i.d)).forEach(([id, c]) => {
      if (p.creado > desde[id]) hay[id] -= c * numVal(i.q);
    }));
  });
  inv.insumos.forEach(x => { if (desde[x.id] === Infinity) hay[x.id] = null; });

  stockCache.ts = ahora;
  stockCache.hay = hay;
  stockCache.inv = inv;
  stockCache.consumoDe = consumoDe;
  return stockCache;
}

const invPushSent = new Map();
let invPushUltGlobal = 0;

function totalItemsOrden(o) {
  return (o && Array.isArray(o.items) ? o.items : []).reduce((s, i) => s + (numVal(i && i.q) || 0), 0);
}
function totalUsdOrden(o) {
  return Math.round((o && Array.isArray(o.items) ? o.items : []).reduce((s, i) => s + (numVal(i && i.q) || 0) * (numVal(i && i.p) || 0), 0) * 100) / 100;
}
function detectarEventosPorCobrar(candidatos, prevMap, rechazadosSet) {
  const eventos = [];
  for (const f of (candidatos || [])) {
    const fid = String(f && f.id || "");
    const d = f && f.datos;
    if (!fid || !d || (rechazadosSet && rechazadosSet.has(fid))) continue;
    const prev = prevMap ? prevMap.get(fid) : null;
    if (!prev || prev.estado !== "por_cobrar" || prev.devuelto) {
      eventos.push({ tipo: "nueva", id: fid, datos: d });
    } else if (totalItemsOrden(d) > totalItemsOrden(prev) || totalUsdOrden(d) > totalUsdOrden(prev) + 0.005) {
      eventos.push({ tipo: "actualizada", id: fid, datos: d });
    }
  }
  return eventos;
}
async function notificarCuentasPorCobrarPush(eventos, emailEmisor) {
  try {
    const privada = (process.env.VAPID_PRIVADA || "").trim();
    const publica = (process.env.VAPID_PUBLICA || VAPID_PUBLICA_DEFECTO).trim();
    const contacto = (process.env.VAPID_CONTACTO || "mailto:avisos@piramide.com.ve").trim();
    if (!privada || !Array.isArray(eventos) || !eventos.length) return;
    const { rows } = await pool.query(
      `select s.endpoint, s.sub
       from public.wa_push_subs s
       where lower(s.email) <> lower($1)
         and exists (select 1 from public.personal p where lower(p.email) = lower(s.email) and p.activo and p.rol = 'caja')`,
      [String(emailEmisor || "")]
    );
    if (!rows.length) return;
    const fmtUsd = n => `${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace(".", ",")} $`;
    for (const ev of eventos.slice(0, 5)) {
      const d = ev.datos || {};
      const cli = String(d.cliente || ev.id).trim();
      const quien = String(d.atendio || d.por || "Equipo").trim();
      const tot = totalUsdOrden(d);
      const resumen = (Array.isArray(d.items) ? d.items : []).slice(0, 3).map(i => `${numVal(i.q)}× ${i.n}`).join(", ");
      const extra = Array.isArray(d.items) && d.items.length > 3 ? ` +${d.items.length - 3}` : "";
      const payload = JSON.stringify({
        titulo: ev.tipo === "actualizada" ? `Cuenta actualizada en Caja · ${cli}` : `Cuenta nueva en Caja · ${cli}`,
        cuerpo: `${quien} ${ev.tipo === "actualizada" ? "agregó a" : "pasó"} ${cli} (${fmtUsd(tot)})${resumen ? `: ${resumen}${extra}` : ""}`,
        tag: `pa-por-cobrar-${ev.id}`,
        url: "./?modulo=vender",
      });
      for (const row of rows) {
        const sub = typeof row.sub === "string" ? JSON.parse(row.sub) : row.sub;
        try {
          const res = await enviarPush(sub, payload, { publica, privada, contacto });
          if (res.status === 404 || res.status === 410) {
            await pool.query("delete from public.wa_push_subs where endpoint = $1", [row.endpoint]).catch(() => {});
          }
        } catch (_) {}
      }
    }
  } catch (_) {}
}

async function revisarAlertasInventarioPush() {
  try {
    const privada = (process.env.VAPID_PRIVADA || "").trim();
    const publica = (process.env.VAPID_PUBLICA || VAPID_PUBLICA_DEFECTO).trim();
    const contacto = (process.env.VAPID_CONTACTO || "mailto:avisos@piramide.com.ve").trim();
    if (!privada) return;
    stockCache.ts = 0;
    const stock = await obtenerStockActual();
    if (!stock || !stock.hay || !stock.inv || !Array.isArray(stock.inv.insumos)) return;

    const ahora = Date.now();
    const neg = [];
    for (const x of stock.inv.insumos) {
      if (x.modo === "solo_costo") continue;
      const q = stock.hay[x.id];
      if (q == null) continue;
      if (q >= -1e-6) {
        invPushSent.delete(x.id);
      } else {
        neg.push({ id: x.id, n: x.n || x.id, u: x.u || "", q });
      }
    }
    if (!neg.length) return;
    neg.sort((a, b) => a.q - b.q);

    const nuevos = neg.filter(x => {
      const prev = invPushSent.get(x.id);
      if (!prev) return true;
      if (ahora - prev.ts > 30 * 60 * 1000) return true;
      return prev.qty - x.q >= 1 && ahora - invPushUltGlobal > 5 * 60 * 1000;
    });
    if (!nuevos.length) return;

    const { rows } = await pool.query(
      `select s.endpoint, s.sub
       from public.wa_push_subs s
       where exists (select 1 from public.administradores a where lower(a.email) = lower(s.email))
          or exists (select 1 from public.personal p where lower(p.email) = lower(s.email) and p.activo and p.rol in ('encargado', 'admin'))`
    );
    if (!rows.length) return;

    const fmtQ = n => (Math.round(n * 100) / 100).toString().replace(".", ",");
    const listaTxt = neg.slice(0, 4).map(x => `${x.n} (${fmtQ(x.q)} ${x.u})`).join(", ");
    const extra = neg.length > 4 ? ` y ${neg.length - 4} más` : "";
    const payload = JSON.stringify({
      titulo: "⚠️ Inventario en negativo · Pa'l Antojo",
      cuerpo: `Stock en negativo (sigue descontando): ${listaTxt}${extra}.`,
      tag: "pa-stock-neg",
      url: "./?modulo=inventario",
    });

    for (const row of rows) {
      const sub = typeof row.sub === "string" ? JSON.parse(row.sub) : row.sub;
      try {
        const res = await enviarPush(sub, payload, { publica, privada, contacto });
        if (res.status === 404 || res.status === 410) {
          await pool.query("delete from public.wa_push_subs where endpoint = $1", [row.endpoint]).catch(() => {});
        }
      } catch (_) {}
    }
    neg.forEach(x => invPushSent.set(x.id, { ts: ahora, qty: x.q }));
    invPushUltGlobal = ahora;
  } catch (_) {}
}

function alcanzaStock(stock, n, d) {
  if (!stock || !stock.hay || !stock.consumoDe) return null;
  const c = Object.entries(stock.consumoDe(n, d)).filter(([id, q]) => q > 0 && stock.hay[id] != null);
  if (!c.length) return null;
  return Math.min(...c.map(([id, q]) => Math.floor((stock.hay[id] || 0) / q + 1e-9)));
}

function stockControladoItem(stock, cat, it) {
  if (!stock || !stock.hay || !stock.inv || !stock.consumoDe || !cat || !it) return null;
  const insMap = new Map((stock.inv.insumos || []).map(x => [x.id, x]));
  const n = nombreVentaMenu(cat, it);
  const cons = stock.consumoDe(n, "");
  const entries = Object.entries(cons).filter(([id, q]) => {
    const ins = insMap.get(id);
    if (!ins) return false;
    const modo = ins.modo || (String(ins.id || "").startsWith("r-") ? "relleno" : "basico");
    return (modo === "relleno" || modo === "cocina") && q > 0 && stock.hay[id] != null;
  });
  if (!entries.length) return null;
  return Math.max(0, Math.min(...entries.map(([id, q]) => Math.floor((stock.hay[id] || 0) / q + 1e-9))));
}

async function filtrarMenuPublicoPorStock(cats) {
  if (!Array.isArray(cats)) return cats;
  const stock = await obtenerStockActual().catch(() => null);
  return cats.map(c => {
    if (!c || typeof c !== "object" || !Array.isArray(c.items)) return c;
    const items = c.items.map(it => {
      if (!it || typeof it !== "object") return it;
      if (it.agotado) return { ...it, agotado: true, stockMax: 0 };
      const disp = stockControladoItem(stock, c, it);
      if (disp === 0) return { ...it, agotado: true, agotadoStock: true, stockMax: 0 };
      if (disp !== null && disp > 0) return { ...it, agotado: false, stockMax: disp };
      return it;
    });
    return {
      ...c,
      items,
      oculta: Boolean(c.oculta),
    };
  });
}

async function manejarStorage(req, res, url) {
  const p = url.pathname;
  if (!p.startsWith("/storage/v1/object/")) return false;
  const sub = p.slice("/storage/v1/object/".length);

  // Lectura pública de bucket menu (sin login)
  if (req.method === "GET" && sub.startsWith("public/menu/")) {
    const ruta = decodeURIComponent(sub.slice("public/menu/".length));
    const menuRoot = path.join(DATA_DIR, "menu");
    const file = safeJoin(menuRoot, ruta);
    if (!file || file === menuRoot || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return true;
    }
    const relNorm = path.relative(menuRoot, file).replace(/\\/g, "/");
    if (relNorm === "menu.json" && url.searchParams.get("publico") === "1") {
      try {
        const raw = fs.readFileSync(file, "utf8");
        const cats = JSON.parse(raw);
        const filtrado = await filtrarMenuPublicoPorStock(cats);
        const out = JSON.stringify(filtrado);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
          "Cross-Origin-Resource-Policy": "cross-origin",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'",
          "Content-Length": Buffer.byteLength(out),
        });
        res.end(out);
        return true;
      } catch (_) {}
    }
    const ext = path.extname(file).toLowerCase();
    const st = fs.statSync(file);
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    const baseHeaders = {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".json" ? "no-store" : "public, no-cache",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      "ETag": etag,
      "Content-Length": st.size,
    };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, baseHeaders);
      res.end();
      return true;
    }
    streamArchivo(file, res, 200, baseHeaders);
    return true;
  }

  // Todo lo demás en Storage exige sesión válida
  const user = extraerBearer(req);
  if (!user) return sendJson(res, 401, { message: "Vuelve a entrar." });

  if (req.method === "GET" && sub.startsWith("authenticated/facturas/")) {
    const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
    if (!["admin", "encargado", "cocina", "inventario"].includes(rol)) return sendJson(res, 403, { message: "Solo Cocina, Encargado o Administración puede ver facturas." });
    const ruta = decodeURIComponent(sub.slice("authenticated/facturas/".length));
    if ((rol === "cocina" || rol === "inventario") && ruta.replace(/\\/g, "/").startsWith("cierre/")) {
      return sendJson(res, 403, { message: "No tienes permiso para ver fotos de cierre." });
    }
    const file = safeJoin(path.join(DATA_DIR, "facturas"), ruta);
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return sendJson(res, 404, { message: "Archivo no encontrado." });
    }
    const ext = path.extname(file).toLowerCase();
    streamArchivo(file, res, 200, {
      "Content-Type": MIME[ext] || "image/jpeg",
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    });
    return true;
  }

  if (req.method === "GET" && sub.startsWith("authenticated/pagos/")) {
    const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
    if (!["admin", "encargado", "caja"].includes(rol)) return sendJson(res, 403, { message: "No tienes permiso para ver comprobantes de pago." });
    const ruta = decodeURIComponent(sub.slice("authenticated/pagos/".length));
    const file = safeJoin(path.join(DATA_DIR, "pagos"), ruta);
    if (!file || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      return sendJson(res, 404, { message: "Comprobante no encontrado." });
    }
    const ext = path.extname(file).toLowerCase();
    streamArchivo(file, res, 200, {
      "Content-Type": MIME[ext] || "image/jpeg",
      "Cache-Control": "private, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    });
    return true;
  }

  if ((req.method === "POST" || req.method === "PUT" || req.method === "DELETE") && sub.startsWith("menu/")) {
    const ruta = decodeURIComponent(sub.slice("menu/".length));
    const menuRoot = path.join(DATA_DIR, "menu");
    const file = safeJoin(menuRoot, ruta);
    if (!file || file === menuRoot) return sendJson(res, 400, { message: "Ruta inválida." });
    const relNorm = path.relative(menuRoot, file).replace(/\\/g, "/");

    const esAdmin = await conSesionPg(user, async (c) => {
      const r = await c.query("select public.es_admin() as a");
      return Boolean(r.rows[0]?.a);
    });
    const esPantalla = relNorm === "pantalla.json" || relNorm.startsWith("pantallas/");
    if (!esAdmin) {
      return sendJson(res, 403, {
        message: esPantalla
          ? "Solo Administración puede modificar las pantallas TV."
          : "Este usuario no tiene permiso para cambiar el menú.",
      });
    }
    if (req.method === "DELETE") {
      try { fs.unlinkSync(file); } catch (_) {}
      stockCache.ts = 0;
      return sendJson(res, 200, { ok: true });
    }
    const ctype = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_MIME_MEDIA.has(ctype)) {
      return sendJson(res, 400, { message: "Solo se permiten archivos JSON o imágenes JPG/PNG/WebP." });
    }
    const body = await readRawBody(req, MAX_MEDIA_BYTES);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    stockCache.ts = 0;
    return sendJson(res, 200, { Key: `menu/${relNorm}` });
  }

  if ((req.method === "POST" || req.method === "PUT") && sub.startsWith("facturas/")) {
    const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
    if (!["admin", "encargado", "cocina", "inventario"].includes(rol)) return sendJson(res, 403, { message: "Solo Cocina, Encargado o Administración puede subir facturas." });
    const ruta = decodeURIComponent(sub.slice("facturas/".length));
    if ((rol === "cocina" || rol === "inventario") && ruta.replace(/\\/g, "/").startsWith("cierre/")) {
      return sendJson(res, 403, { message: "No tienes permiso para subir fotos de cierre." });
    }
    const file = safeJoin(path.join(DATA_DIR, "facturas"), ruta);
    if (!file) return sendJson(res, 400, { message: "Ruta inválida." });
    const ctype = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(ctype)) {
      return sendJson(res, 400, { message: "Solo se permiten imágenes JPG/PNG/WebP." });
    }
    const body = await readRawBody(req, MAX_MEDIA_BYTES);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return sendJson(res, 200, { Key: `facturas/${ruta}` });
  }

  if ((req.method === "POST" || req.method === "PUT") && sub.startsWith("pagos/")) {
    const rol = await conSesionPg(user, async (c) => (await c.query("select public.mi_rol() as rol")).rows[0]?.rol);
    if (!["admin", "encargado", "caja"].includes(rol)) return sendJson(res, 403, { message: "No tienes permiso para subir comprobantes de pago." });
    const ruta = decodeURIComponent(sub.slice("pagos/".length));
    const file = safeJoin(path.join(DATA_DIR, "pagos"), ruta);
    if (!file) return sendJson(res, 400, { message: "Ruta inválida." });
    const ctype = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!["image/jpeg", "image/png", "image/webp"].includes(ctype)) {
      return sendJson(res, 400, { message: "Solo se permiten imágenes JPG/PNG/WebP." });
    }
    const body = await readRawBody(req, MAX_MEDIA_BYTES);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
    return sendJson(res, 200, { Key: `pagos/${ruta}` });
  }

  return sendJson(res, 404, { message: "Ruta de almacenamiento no soportada." });
}

let iosIconoB64Cache = null;
function construirPerfilIos(req) {
  const rawProto = String(req?.headers?.["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
  const rawHost = String(req?.headers?.["x-forwarded-host"] || req?.headers?.host || "").split(",")[0].trim();
  const host = /^[a-z0-9.\-:]+$/i.test(rawHost) ? rawHost : "palantojo.piramide.com.ve";
  const proto = (rawProto === "http" || rawProto === "https")
    ? rawProto
    : (/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(host) ? "http" : "https");
  const appUrl = `${proto}://${host}/caja/`;

  if (iosIconoB64Cache === null) {
    try {
      const iconoPath = path.join(WEB_DIR, "caja", "inicio-caja-192.png");
      iosIconoB64Cache = fs.existsSync(iconoPath) ? fs.readFileSync(iconoPath).toString("base64") : "";
    } catch (_) {
      iosIconoB64Cache = "";
    }
  }
  const iconXml = iosIconoB64Cache
    ? `\n      <key>Icon</key>\n      <data>${iosIconoB64Cache}</data>`
    : "";

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>FullScreen</key>
      <true/>${iconXml}
      <key>IgnoreManifestScope</key>
      <false/>
      <key>IsRemovable</key>
      <true/>
      <key>Label</key>
      <string>Pa'l Antojo</string>
      <key>PayloadDescription</key>
      <string>Acceso directo en pantalla completa a Caja Pa'l Antojo</string>
      <key>PayloadDisplayName</key>
      <string>Pa'l Antojo</string>
      <key>PayloadIdentifier</key>
      <string>ve.com.piramide.palantojo.caja.webclip</string>
      <key>PayloadType</key>
      <string>com.apple.webClip.managed</string>
      <key>PayloadUUID</key>
      <string>3C4D5E6F-7A8B-4C9D-8E0F-1A2B3C4D5E6F</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
      <key>Precomposed</key>
      <true/>
      <key>URL</key>
      <string>${appUrl}</string>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Instala el acceso directo en pantalla completa de Caja Pa'l Antojo en tu iPhone o iPad.</string>
  <key>PayloadDisplayName</key>
  <string>Pa'l Antojo · Caja</string>
  <key>PayloadIdentifier</key>
  <string>ve.com.piramide.palantojo.caja.profile</string>
  <key>PayloadOrganization</key>
  <string>Pa'l Antojo</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>7B2A8E40-4F92-4C1B-9A3D-1E5F6A7B8C90</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}

function servirEstatico(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let pathname = "/";
  try { pathname = decodeURIComponent(url.pathname); } catch { return false; }

  const seg = pathname.replace(/^\/+/, "").split("/")[0];
  if (pathname !== "/" && !STATIC_ROOTS.has(seg)) return false;

  let rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  let target = safeJoin(WEB_DIR, rel);
  if (!target || !fs.existsSync(target)) return false;
  if (fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return false;

  const st = fs.statSync(target);
  const ext = path.extname(target).toLowerCase();
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const respHeaders = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "ETag": etag,
    "Content-Length": st.size,
    ...headersSeguridad(pathname, ext),
  };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, respHeaders);
    res.end();
    return true;
  }
  if (req.method === "HEAD") { res.writeHead(200, respHeaders); res.end(); return true; }
  streamArchivo(target, res, 200, respHeaders);
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    if (url.pathname === "/health") {
      await pool.query("select 1");
      return sendJson(res, 200, { ok: true, servidor: "pal-antojo" });
    }
    if (await manejarAuth(req, res, url)) return;
    if (await moduloWa.manejarWa(req, res, url)) return;
    if (await moduloBancoAuto.manejarBancoAuto(req, res, url)) return;
    if (await manejarEstadoCaja(req, res, url)) return;
    if (await manejarDlvPushTest(req, res, url)) return;
    if (await manejarMenuEstado(req, res, url)) return;
    if (await manejarMenuVisitas(req, res, url)) return;
    if (await manejarRest(req, res, url)) return;
    if (await manejarStorage(req, res, url)) return;
    if (url.pathname === "/caja/pal-antojo-ios.mobileconfig" && (req.method === "GET" || req.method === "HEAD")) {
      const buf = Buffer.from(construirPerfilIos(req), "utf8");
      res.writeHead(200, {
        "Content-Type": "application/x-apple-aspen-config",
        "Content-Disposition": 'attachment; filename="Pal-Antojo-Caja.mobileconfig"',
        "Content-Length": buf.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : buf);
      return;
    }
    if (servirEstatico(req, res, url)) return;
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...headersSeguridad(url.pathname) });
    res.end("No encontrado");
  } catch (err) {
    const st = statusPorErrorPg(err);
    if (st >= 500) console.error("[HTTP 500]", err && err.message ? err.message : err);
    const body = { message: st >= 500 ? "Error interno del servidor." : (err.message || "Error de solicitud.") };
    if (st < 500 && err.error_code) body.error_code = err.error_code;
    if (!res.headersSent) sendJson(res, st, body);
  }
});

async function inicializarBD() {
  const esquema = fs.readFileSync(path.join(__dirname, "sql", "001_esquema.sql"), "utf8");
  await pool.query(esquema);

  const adminEmail = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const adminClave = (process.env.ADMIN_PASSWORD || "").trim();
  if (adminEmail && adminClave.length >= 6) {
    const { rows } = await pool.query("select count(*)::int as n from public.administradores");
    if ((rows[0]?.n || 0) === 0) {
      const hash = await bcrypt.hash(adminClave, 10);
      await pool.query(
        "insert into auth_local.users (email, encrypted_password, email_confirmed_at) values ($1, $2, now()) on conflict (email) do nothing",
        [adminEmail, hash]
      );
      await pool.query(
        "insert into public.administradores (email, nombre, clave_cambiada_en) values ($1, $2, now()) on conflict (email) do nothing",
        [adminEmail, process.env.ADMIN_NOMBRE || "Administración"]
      );
      console.log(`Administrador inicial creado: ${adminEmail}`);
    }
  }
}

function migrarCafeFrioV107(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const cf = cats.find(c => c && c.id === "cafe-frio");
        const tieneFrappe = cf && Array.isArray(cf.items) && cf.items.some(it => it && (it.id === "cf-frappe" || /frapp|frap/i.test(it.name || "")));
        if (tieneFrappe) {
          cf.items = [
            { id: "cf-frio", name: "Café frío clásico", desc: "12 oz · Nescafé, leche fría y hielo en cubos", price: 2.5, fotoUrl: "/fotos/cafe-frio/cf-frio.jpg" },
            { id: "cf-moka", name: "Moka frío", desc: "12 oz · Nescafé, chocolate Savoy/Toddy, leche fría y hielo", price: 3, fotoUrl: "/fotos/cafe-frio/cf-moka.jpg" },
            { id: "cf-bombon", name: "Café frío bombón", desc: "12 oz · Nescafé, leche condensada, leche fría y hielo", price: 3, fotoUrl: "/fotos/cafe-frio/cf-bombon.jpg" },
          ];
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Café frío 12 oz sin frappé ($2.50 / $3.00 / $3.00).");
        }
      }
    } catch (e) {
      console.warn("[migrarCafeFrioV107 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object" && !cfg.migCafeFrioV107) {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const cfr = p.laminas.find(l => l && (l.id === "base-cfr" || String(l.url || "").endsWith("6_Cafe_Frios.png")));
            if (cfr) {
              cfr.activa = true;
              cfr.titulo = "Café frío";
            } else {
              const idxWifi = p.laminas.findIndex(l => l && l.id === "base-wifi");
              const nueva = { id: "base-cfr", titulo: "Café frío", url: "./laminas/6_Cafe_Frios.png", activa: true, mostrarTitulo: false, segundos: 0 };
              if (idxWifi >= 0) p.laminas.splice(idxWifi, 0, nueva);
              else p.laminas.push(nueva);
            }
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migCafeFrioV107 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: lámina Café frío activada y recarga incrementada.");
      }
    } catch (e) {
      console.warn("[migrarCafeFrioV107 pantalla.json]", e && e.message ? e.message : e);
    }
  }
}

function migrarOcultarPastelitosTequenosV108(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v108_pas_teq.ok");
  if (fs.existsSync(marcaFile)) return;

  const ocultarIds = new Set(["pastelitos", "tequenos", "postres"]);
  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        cats.forEach((c) => {
          if (c && ocultarIds.has(c.id) && !c.oculta) {
            c.oculta = true;
            cambio = true;
          }
        });
        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Pastelitos, Tequeños y Postres desactivados.");
        }
      }
    } catch (e) {
      console.warn("[migrarOcultarPastelitosTequenosV108 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        let cambioPan = false;
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            p.laminas.forEach((l) => {
              if (!l) return;
              const u = String(l.url || "");
              const esDesact = ["base-pas", "base-teq", "base-pos"].includes(l.id)
                || u.endsWith("2b_Pastelitos.png")
                || u.endsWith("2_Tequenos_y_Pastelitos.png")
                || u.endsWith("4_Postres_y_Cafe.png");
              if (esDesact && l.activa !== false) {
                l.activa = false;
                cambioPan = true;
              }
            });
          });
        }
        if (cambioPan || !cfg.migPasTeqV108) {
          cfg.recarga = (Number(cfg.recarga) || 1) + 1;
          cfg.actualizado = Date.now();
          cfg.migPasTeqV108 = true;
          fs.writeFileSync(panFile, JSON.stringify(cfg));
          console.log("Pantallas TV (pantalla.json) actualizadas: láminas Pastelitos/Tequeños desactivadas.");
        }
      }
    } catch (e) {
      console.warn("[migrarOcultarPastelitosTequenosV108 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarEmpanadasV110(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v110_empanadas.ok");
  if (fs.existsSync(marcaFile)) return;

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const emp = p.laminas.find(l => l && (l.id === "base-emp" || String(l.url || "").endsWith("1_Empanadas.png")));
            if (emp) {
              emp.activa = true;
              emp.titulo = "Empanadas (1.500 Bs · 16 sabores)";
            } else {
              p.laminas.unshift({ id: "base-emp", titulo: "Empanadas (1.500 Bs · 16 sabores)", url: "./laminas/1_Empanadas.png", activa: true, mostrarTitulo: false, segundos: 0 });
            }
            const empReal = p.laminas.find(l => l && (l.id === "base-emp-real" || String(l.url || "").endsWith("1b_Empanadas_Real.png")));
            if (empReal) {
              empReal.activa = true;
              empReal.titulo = "Empanadas Especiales y del Mar (2.500 Bs)";
            } else {
              const idxEmp = p.laminas.findIndex(l => l && l.id === "base-emp");
              const nuevaReal = { id: "base-emp-real", titulo: "Empanadas Especiales y del Mar (2.500 Bs)", url: "./laminas/1b_Empanadas_Real.png", activa: true, mostrarTitulo: false, segundos: 0 };
              if (idxEmp >= 0) p.laminas.splice(idxEmp + 1, 0, nuevaReal);
              else p.laminas.push(nuevaReal);
            }
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migEmpanadasV110 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: ambas láminas de empanadas activadas (22 contornos).");
      }
    } catch (e) {
      console.warn("[migrarEmpanadasV110 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuitarLaminaTequenosV112(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v112_sin_tequenos.ok");
  if (fs.existsSync(marcaFile)) return;

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        const esTeqOPas = (l) => {
          if (!l || typeof l !== "object") return false;
          const u = String(l.url || "");
          return l.id === "base-teq" || l.id === "base-pas" || u.endsWith("2_Tequenos_y_Pastelitos.png") || u.endsWith("2b_Pastelitos.png");
        };
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const quitadosIds = new Set(p.laminas.filter(esTeqOPas).map((l) => l.id).filter(Boolean));
            p.laminas = p.laminas.filter((l) => !esTeqOPas(l));
            if (p.fijaId && quitadosIds.has(p.fijaId)) p.fijaId = "";
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migSinTequenosV112 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: láminas Tequeños y Pastelitos eliminadas y recarga incrementada.");
      }
    } catch (e) {
      console.warn("[migrarQuitarLaminaTequenosV112 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarCafeBombon3UsdV113(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v113_cafe_bombon_3.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const cf = cats.find(c => c && c.id === "cafe-frio");
        const bombon = cf && Array.isArray(cf.items) ? cf.items.find(it => it && it.id === "cf-bombon") : null;
        if (bombon && Number(bombon.price) !== 3) {
          bombon.price = 3;
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Café frío bombón a $3.00.");
        }
      }
    } catch (e) {
      console.warn("[migrarCafeBombon3UsdV113 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) recargadas tras actualizar Café frío bombón a $3.00.");
      }
    } catch (e) {
      console.warn("[migrarCafeBombon3UsdV113 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarFrapesV114(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v114_frapes.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const jug = cats.find(c => c && c.id === "jugos");
        if (jug) {
          jug.cat = "Jugos y frapés";
          if (Array.isArray(jug.items)) {
            jug.items.forEach((it) => {
              if (!it || typeof it !== "object") return;
              it.extras = [{ label: "Frapé (leche condensada)", price: 0.32, priceBs: 300 }];
            });
          }
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Frapés con leche condensada habilitados (1.300 / 1.800 Bs).");
        }
      }
    } catch (e) {
      console.warn("[migrarFrapesV114 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const fr = p.laminas.find(l => l && (l.id === "base-frape" || String(l.url || "").endsWith("3c_Frapes.png")));
            if (fr) {
              fr.activa = true;
              fr.titulo = "Frapés con leche condensada (1.300 / 1.800 Bs)";
            } else {
              const nuevaFrape = {
                id: "base-frape",
                titulo: "Frapés con leche condensada (1.300 / 1.800 Bs)",
                url: "./laminas/3c_Frapes.png",
                activa: true,
                mostrarTitulo: false,
                segundos: 0,
              };
              const idxJug = p.laminas.findIndex(l => l && (l.id === "base-jug" || String(l.url || "").endsWith("3_Jugo_o_Frape.png")));
              if (idxJug >= 0) p.laminas.splice(idxJug + 1, 0, nuevaFrape);
              else p.laminas.push(nuevaFrape);
            }
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migFrapesV114 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: lámina Frapés activada y recarga incrementada.");
      }
    } catch (e) {
      console.warn("[migrarFrapesV114 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarFrapesLaminaV41(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v41_frapes_comb.ok");
  if (fs.existsSync(marcaFile)) return;

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const comb = p.laminas.find(l => l && (l.id === "base-jug-comb" || String(l.url || "").endsWith("3b_Jugos_Combinaciones.png")));
            if (comb) {
              comb.activa = true;
              comb.titulo = "Combinaciones de la casa";
            } else {
              const nuevaComb = {
                id: "base-jug-comb",
                titulo: "Combinaciones de la casa",
                url: "./laminas/3b_Jugos_Combinaciones.png",
                activa: true,
                mostrarTitulo: false,
                segundos: 0,
              };
              const idxFrape = p.laminas.findIndex(l => l && (l.id === "base-frape" || String(l.url || "").endsWith("3c_Frapes.png")));
              const idxJug = p.laminas.findIndex(l => l && (l.id === "base-jug" || String(l.url || "").endsWith("3_Jugo_o_Frape.png")));
              const pos = idxFrape >= 0 ? idxFrape + 1 : (idxJug >= 0 ? idxJug + 1 : -1);
              if (pos >= 0) p.laminas.splice(pos, 0, nuevaComb);
              else p.laminas.push(nuevaComb);
            }
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migFrapesCombV41 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: Combinaciones activada y recarga incrementada para v41.");
      }
    } catch (e) {
      console.warn("[migrarFrapesLaminaV41 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarSepararFrapesV115(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v115_separar_frapes.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const jugIdx = cats.findIndex(c => c && c.id === "jugos");
        if (jugIdx >= 0) {
          cats[jugIdx].cat = "Jugos y combinaciones";
          if (Array.isArray(cats[jugIdx].items)) {
            cats[jugIdx].items.forEach((it) => {
              if (it && typeof it === "object") delete it.extras;
            });
          }
        }
        const frapesCat = {
          id: "frapes",
          cat: "Frapés",
          icono: "🍧",
          foto: "frapes",
          fotoUrl: "/fotos/frapes-domo.jpg",
          turnos: ["dia", "noche"],
          items: [
            {
              id: "frape-fruta",
              name: "Frapé con leche condensada",
              desc: "Granizado cremoso con leche condensada",
              flavors: ["Parchita", "Fresa", "Mora", "Guanábana", "Piña", "Durazno", "Lechosa", "Limonada"],
              sizes: [["12 oz", 1.6, 1500], ["16 oz", 2.13, 2000]],
            },
            {
              id: "frape-comb",
              name: "Frapé combinación",
              desc: "Mezclas cremosas con leche condensada",
              flavors: ["Mora-fresa", "Fresa-naranja", "Tropical Antojo (piña, naranja, parchita)", "Lechosa-naranja"],
              sizes: [["12 oz", 1.6, 1500], ["16 oz", 2.13, 2000]],
            },
          ],
        };
        const frIdx = cats.findIndex(c => c && c.id === "frapes");
        if (frIdx >= 0) cats[frIdx] = frapesCat;
        else if (jugIdx >= 0) cats.splice(jugIdx + 1, 0, frapesCat);
        else cats.push(frapesCat);

        fs.writeFileSync(menuFile, JSON.stringify(cats));
        stockCache.ts = 0;
        console.log("Menú live (menu.json) actualizado: Jugos y combinaciones separados de Frapés.");
      }
    } catch (e) {
      console.warn("[migrarSepararFrapesV115 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const esComb = l => l && (l.id === "base-jug-comb" || String(l.url || "").endsWith("3b_Jugos_Combinaciones.png"));
            const esFrape = l => l && (l.id === "base-frape" || String(l.url || "").endsWith("3c_Frapes.png"));
            const esJug = l => l && (l.id === "base-jug" || String(l.url || "").endsWith("3_Jugo_o_Frape.png"));

            const prevComb = p.laminas.find(esComb);
            const prevFrape = p.laminas.find(esFrape);
            const combObj = {
              ...(prevComb || {}),
              id: "base-jug-comb",
              titulo: "Combinaciones de jugos (1.000 / 1.500 Bs)",
              url: "./laminas/3b_Jugos_Combinaciones.png",
              activa: true,
              mostrarTitulo: Boolean(prevComb && prevComb.mostrarTitulo),
              segundos: Number(prevComb && prevComb.segundos) || 0,
            };
            const frapeObj = {
              ...(prevFrape || {}),
              id: "base-frape",
              titulo: "Frapés con leche condensada (1.500 / 2.000 Bs)",
              url: "./laminas/3c_Frapes.png",
              activa: true,
              mostrarTitulo: Boolean(prevFrape && prevFrape.mostrarTitulo),
              segundos: Number(prevFrape && prevFrape.segundos) || 0,
            };

            const baseList = p.laminas.filter(l => !esComb(l) && !esFrape(l));
            const jugObj = baseList.find(esJug);
            if (jugObj) jugObj.titulo = "Jugos naturales (1.000 / 1.500 Bs)";
            const idxJug = baseList.findIndex(esJug);
            if (idxJug >= 0) baseList.splice(idxJug + 1, 0, combObj, frapeObj);
            else baseList.push(combObj, frapeObj);
            p.laminas = baseList;
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migSepararFrapesV115 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: Jugos, Combinaciones y Frapés ordenados.");
      }
    } catch (e) {
      console.warn("[migrarSepararFrapesV115 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarFrapes1500y2000V116(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v116_frapes_1500_2000.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const fr = cats.find(c => c && c.id === "frapes");
        if (fr && Array.isArray(fr.items)) {
          fr.items.forEach((it) => {
            if (!it || typeof it !== "object") return;
            it.sizes = [["12 oz", 1.6, 1500], ["16 oz", 2.13, 2000]];
          });
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Frapés a 1.500 / 2.000 Bs.");
        }
      }
    } catch (e) {
      console.warn("[migrarFrapes1500y2000V116 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const frLam = p.laminas.find(l => l && (l.id === "base-frape" || String(l.url || "").endsWith("3c_Frapes.png")));
            if (frLam) frLam.titulo = "Frapés con leche condensada (1.500 / 2.000 Bs)";
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migFrapes1500V116 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) recargadas con Frapés 1.500 / 2.000 Bs.");
      }
    } catch (e) {
      console.warn("[migrarFrapes1500y2000V116 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarGatorade2UsdV121(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v121_gatorade_2usd.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const it = beb.items.find(x => x && (x.id === "gatorade" || String(x.name || "").toLowerCase().includes("gatorade")));
          if (it && typeof it === "object") {
            it.price = 2;
            delete it.priceBs;
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: Gatorade 500 ml a $2,00.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarGatorade2UsdV121 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarGatorade23UsdV121(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v121_gatorade_23usd.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const it = beb.items.find(x => x && (x.id === "gatorade" || String(x.name || "").toLowerCase().includes("gatorade")));
          if (it && typeof it === "object") {
            it.price = 2.3;
            delete it.priceBs;
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: Gatorade 500 ml a $2,30.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarGatorade23UsdV121 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuesilloV125(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v125_quesillo.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cat = cats.find(c => c && c.id === "postres");
        const fotoLive = fs.existsSync(path.join(menuDir, "postres-quesillo.jpg"))
          ? "/storage/v1/object/public/menu/postres-quesillo.jpg"
          : "/fotos/postres.jpg";
        const itemQuesillo = {
          id: "quesillo",
          name: "Quesillo",
          desc: "Quesillo casero cremoso con caramelo en vasito",
          price: 2.2,
        };
        if (cat) {
          delete cat.oculta;
          cat.icono = "🍮";
          cat.foto = "postres";
          cat.fotoUrl = fotoLive;
          cat.turnos = ["dia", "noche"];
          cat.items = [itemQuesillo];
        } else {
          cats.push({
            id: "postres",
            cat: "Postres",
            icono: "🍮",
            foto: "postres",
            fotoUrl: fotoLive,
            turnos: ["dia", "noche"],
            items: [itemQuesillo],
          });
        }
        fs.writeFileSync(menuFile, JSON.stringify(cats));
        stockCache.ts = 0;
        console.log("Menú live (menu.json) actualizado: Postres > Quesillo a $2,20.");
      }
    } catch (e) {
      console.warn("[migrarQuesilloV125 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarCafe4V129(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v129_cafe4.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const cafe = cats.find(c => c && c.id === "cafe");
        if (cafe && typeof cafe === "object") {
          cafe.items = [
            { id: "c-marron", name: "Marrón", sizes: [["4 oz", 1.1], ["8 oz", 1.6]] },
            { id: "c-leche", name: "Café con leche", sizes: [["4 oz", 1.3], ["8 oz", 2.1]] },
            { id: "c-capuchino", name: "Capuchino", sizes: [["4 oz", 1.3], ["8 oz", 2.1]] },
            { id: "c-moka", name: "Moka", sizes: [["4 oz", 1.6], ["8 oz", 2.3]] },
          ];
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Café caliente con 4 cafés.");
        }
      }
    } catch (e) {
      console.warn("[migrarCafe4V129 menu.json]", e && e.message ? e.message : e);
    }
  }

  const pantFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(pantFile)) {
    try {
      const p = JSON.parse(fs.readFileSync(pantFile, "utf8"));
      if (p && typeof p === "object") {
        p.recarga = (Number(p.recarga) || 0) + 1;
        p.actualizado = Date.now();
        fs.writeFileSync(pantFile, JSON.stringify(p));
        console.log("pantalla.json recarga incrementada para lámina de 4 cafés.");
      }
    } catch (e) {
      console.warn("[migrarCafe4V129 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuesilloLaminaV134(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v134_quesillo_tv.ok");
  if (fs.existsSync(marcaFile)) return;

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          const esQuesillo = l => l && (l.id === "base-quesillo" || String(l.url || "").endsWith("4c_Quesillo.png"));
          const esFrape = l => l && (l.id === "base-frape" || String(l.url || "").endsWith("3c_Frapes.png"));
          const esCaf = l => l && (l.id === "base-caf" || String(l.url || "").endsWith("5_Cafe_Calientes.png"));
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const prev = p.laminas.find(esQuesillo);
            const qObj = {
              ...(prev || {}),
              id: "base-quesillo",
              titulo: "Quesillo casero ($2,20)",
              url: "./laminas/4c_Quesillo.png",
              activa: true,
              mostrarTitulo: Boolean(prev && prev.mostrarTitulo),
              segundos: Number(prev && prev.segundos) || 0,
            };
            const baseList = p.laminas.filter(l => !esQuesillo(l));
            const idxFrape = baseList.findIndex(esFrape);
            const idxCaf = baseList.findIndex(esCaf);
            if (idxFrape >= 0) baseList.splice(idxFrape + 1, 0, qObj);
            else if (idxCaf >= 0) baseList.splice(idxCaf, 0, qObj);
            else baseList.push(qObj);
            p.laminas = baseList;
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migQuesilloLaminaV134 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: lámina Quesillo casero activada.");
      }
    } catch (e) {
      console.warn("[migrarQuesilloLaminaV134 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuesilloLaminaLimpiaV135(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v135_quesillo_tv_limpio.ok");
  if (fs.existsSync(marcaFile)) return;

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migQuesilloLaminaLimpiaV135 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) refrescadas para nueva lámina limpia de Quesillo.");
      }
    } catch (e) {
      console.warn("[migrarQuesilloLaminaLimpiaV135 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarEmpanadasSinDominoV135(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v135_emp_sin_domino_tv.ok");
  if (fs.existsSync(marcaFile)) return;

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p || !Array.isArray(p.laminas)) return;
            const emp = p.laminas.find(l => l && (l.id === "base-emp" || String(l.url || "").endsWith("1_Empanadas.png")));
            if (emp) emp.titulo = "Empanadas (1.500 Bs · 15 sabores)";
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migEmpanadasSinDominoV135 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: Empanadas sin Dominó (15 sabores).");
      }
    } catch (e) {
      console.warn("[migrarEmpanadasSinDominoV135 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarEmpanadasUsdTvV136(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v136_emp_usd_tv_sin_bs.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const menu = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(menu)) {
        const espIds = new Set(["e-cazon", "e-camaron", "e-calamar", "e-pulpo", "e-marinera", "e-gigante"]);
        const empCat = menu.find(c => c && c.id === "empanadas");
        if (empCat && Array.isArray(empCat.items)) {
          empCat.items.forEach(it => {
            if (!it || typeof it !== "object") return;
            delete it.priceBs;
            it.price = espIds.has(it.id) ? 2.6 : 1.6;
          });
          fs.writeFileSync(menuFile, JSON.stringify(menu));
          console.log("Menú live (menu.json) actualizado: Empanadas a $1,60 / $2,60 USD (sin Bs fijo).");
        }
      }
    } catch (e) {
      console.warn("[migrarEmpanadasUsdTvV136 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach((p) => {
            if (!p) return;
            p.mostrarBs = false;
            if (!Array.isArray(p.laminas)) return;
            p.laminas.forEach(l => {
              if (!l) return;
              const u = String(l.url || "");
              if (l.id === "base-emp" || u.endsWith("1_Empanadas.png")) l.titulo = "Empanadas ($1,60 · 15 sabores)";
              else if (l.id === "base-emp-real" || u.endsWith("1b_Empanadas_Real.png")) l.titulo = "Empanadas Especiales y del Mar ($2,60)";
              else if (l.id === "base-jug" || u.endsWith("3_Jugo_o_Frape.png")) l.titulo = "Jugos naturales (12 oz / 16 oz)";
              else if (l.id === "base-jug-comb" || u.endsWith("3b_Jugos_Combinaciones.png")) l.titulo = "Combinaciones de jugos (12 oz / 16 oz)";
              else if (l.id === "base-frape" || u.endsWith("3c_Frapes.png")) l.titulo = "Frapés con leche condensada (12 oz / 16 oz)";
            });
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        cfg.migEmpanadasUsdTvV136 = true;
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log("Pantallas TV (pantalla.json) actualizadas: sin precios en Bs.");
      }
    } catch (e) {
      console.warn("[migrarEmpanadasUsdTvV136 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

async function arrancar() {
  for (let i = 1; i <= 15; i++) {
    try {
      await inicializarBD();
      break;
    } catch (e) {
      if (i === 15) throw e;
      console.log(`Esperando PostgreSQL (${i}/15): ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  migrarCafeFrioV107();
  migrarOcultarPastelitosTequenosV108();
  migrarEmpanadasV110();
  migrarQuitarLaminaTequenosV112();
  migrarCafeBombon3UsdV113();
  migrarFrapesV114();
  migrarFrapesLaminaV41();
  migrarSepararFrapesV115();
  migrarFrapes1500y2000V116();
  migrarGatorade2UsdV121();
  migrarGatorade23UsdV121();
  migrarQuesilloV125();
  migrarCafe4V129();
  migrarQuesilloLaminaV134();
  migrarQuesilloLaminaLimpiaV135();
  migrarEmpanadasSinDominoV135();
  migrarEmpanadasUsdTvV136();
  migrarBebidasManuelFloresV138();
  migrarYukeryPorSaborV139();
  migrarRefrescosBotellaV140();
  migrarGlupJustyV141();
  migrarQuitarDominoMenuV144();
  migrarPreciosQuesilloGatoradeV145();
  migrarRefrescosBotella1UsdV149();
  migrarCocaPeq150V150();
  migrarQuesillo16UsdV151();
  migrarFotosJugosV157();
  migrarQuesillo13UsdV172();
  migrarTortaTresLeches15UsdV176();
  migrarQuitarSalchichaPatillaMelonV183();
  migrarQuitarMenuNocheV186();
  migrarMenuEspecialesDeMarYJugosV190();
  migrarTamanosVasos10y14V192();
  migrarQuitarLechosaYNombresCafeFrioV193();
  migrarPernil18UsdV194();

  // Cola de delivery y recordatorios de turno sin depender de pg_cron/pg_net
  setInterval(async () => {
    try {
      await pool.query("select public.dlv_revisar()");
      await drenarColaPush(pool);
    } catch (_) {}
  }, 5000);

  setInterval(async () => {
    try {
      await pool.query("select public.dlv_recordar_turnos()");
      await drenarColaPush(pool);
    } catch (_) {}
  }, 60000);

  // Limpiar tokens expirados y buckets viejos de rate limit cada 15 min
  setInterval(async () => {
    try { await pool.query("delete from auth_local.refresh_tokens where expira < now()"); } catch (_) {}
    const ahora = Date.now();
    for (const [k, ts] of rateBuckets.entries()) {
      const activos = ts.filter((t) => ahora - t < 60 * 60e3);
      if (activos.length) rateBuckets.set(k, activos);
      else rateBuckets.delete(k);
    }
    for (const [k, ts] of menuVisitasDedup.entries()) {
      if (ahora - ts >= 60 * 60e3) menuVisitasDedup.delete(k);
    }
    try { await pool.query("delete from public.menu_visitas where creado < now() - interval '180 days'"); } catch (_) {}
  }, 15 * 60000);

  server.listen(PORT, () => console.log(`Pa'l Antojo escuchando en puerto ${PORT}`));
}

if (require.main === module) {
  arrancar().catch((err) => {
    console.error("Error fatal al iniciar servidor:", err);
    process.exit(1);
  });
}

function migrarBebidasManuelFloresV138(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v138_bebidas_mflores.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const fotoUrlDe = id => fs.existsSync(path.join(menuDir, `bebidas-${id}.jpg`))
            ? `/storage/v1/object/public/menu/bebidas-${id}.jpg`
            : `/fotos/bebidas/${id}.jpg`;

          const upsertAntesDe = (item, refId) => {
            const idxExist = beb.items.findIndex(x => x && x.id === item.id);
            if (idxExist >= 0) {
              beb.items[idxExist] = Object.assign({}, beb.items[idxExist], item);
              return;
            }
            const idxRef = beb.items.findIndex(x => x && x.id === refId);
            if (idxRef >= 0) beb.items.splice(idxRef, 0, item);
            else beb.items.push(item);
          };

          const upsertDespuesDe = (item, refId) => {
            const idxExist = beb.items.findIndex(x => x && x.id === item.id);
            if (idxExist >= 0) {
              beb.items[idxExist] = Object.assign({}, beb.items[idxExist], item);
              return;
            }
            const idxRef = beb.items.findIndex(x => x && x.id === refId);
            if (idxRef >= 0) beb.items.splice(idxRef + 1, 0, item);
            else beb.items.push(item);
          };

          upsertAntesDe({
            id: "malta-botella",
            name: "Maltín Polar botella 1/4",
            desc: "Botella de vidrio 222 ml bien fría",
            price: 1,
            fotoUrl: fotoUrlDe("malta-botella"),
          }, "malta-250");

          const yuk = beb.items.find(x => x && x.id === "yukery-durazno");
          if (yuk && typeof yuk === "object") {
            yuk.flavors = ["Durazno", "Naranjada", "Sabor Manzana", "Sabor Pera"];
            yuk.price = 1.5;
            delete yuk.priceBs;
          }

          upsertDespuesDe({
            id: "yukery-lata-355",
            name: "Yukery Durazno lata 355 ml",
            desc: "Jugo de durazno en lata 355 ml bien frío",
            price: 1.7,
            fotoUrl: fotoUrlDe("yukery-lata-355"),
          }, "yukery-durazno");

          upsertDespuesDe({
            id: "agua-minalba",
            name: "Agua Minalba 355 ml",
            desc: "Agua mineral 355 ml bien fría",
            price: 1.2,
            fotoUrl: fotoUrlDe("agua-minalba"),
          }, "agua");

          const gat = beb.items.find(x => x && x.id === "gatorade");
          if (gat && typeof gat === "object") {
            gat.desc = "500 ml bien frío";
            gat.flavors = ["Frutos Tropicales", "Mandarina"];
            gat.price = 2.6;
            delete gat.priceBs;
          }

          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: bebidas Manuel Flores v138.");
        }
      }
    } catch (e) {
      console.warn("[migrarBebidasManuelFloresV138 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarYukeryPorSaborV139(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v139_yukery_sabores.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const fotoUrlDe = id => fs.existsSync(path.join(menuDir, `bebidas-${id}.jpg`))
            ? `/storage/v1/object/public/menu/bebidas-${id}.jpg?v=3`
            : `/fotos/bebidas/${id}.jpg`;

          const nuevos = [
            { id: "yukery-durazno", name: "Yukery Durazno 250 ml", desc: "Botella de vidrio 250 ml bien fría", price: 1.5, fotoUrl: fotoUrlDe("yukery-durazno") },
            { id: "yukery-naranjada", name: "Yukery Naranjada 250 ml", desc: "Botella de vidrio 250 ml bien fría", price: 1.5, fotoUrl: fotoUrlDe("yukery-naranjada") },
            { id: "yukery-manzana", name: "Yukery Manzana 250 ml", desc: "Botella de vidrio 250 ml bien fría", price: 1.5, fotoUrl: fotoUrlDe("yukery-manzana") },
            { id: "yukery-pera", name: "Yukery Pera 250 ml", desc: "Botella de vidrio 250 ml bien fría", price: 1.5, fotoUrl: fotoUrlDe("yukery-pera") },
          ];
          const idsNuevos = new Set(nuevos.map(x => x.id));
          const idxInsert = beb.items.findIndex(x => x && x.id === "yukery-durazno");
          const filtrados = beb.items.filter(x => !(x && idsNuevos.has(x.id)));
          if (idxInsert >= 0) filtrados.splice(idxInsert, 0, ...nuevos);
          else {
            const idxLata = filtrados.findIndex(x => x && x.id === "yukery-lata-355");
            if (idxLata >= 0) filtrados.splice(idxLata, 0, ...nuevos);
            else filtrados.push(...nuevos);
          }
          beb.items = filtrados;
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Yukery 250 ml separado por sabor v139.");
        }
      }
    } catch (e) {
      console.warn("[migrarYukeryPorSaborV139 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarRefrescosBotellaV140(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v140_refrescos_botella.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const fotoUrlDe = id => fs.existsSync(path.join(menuDir, `bebidas-${id}.jpg`))
            ? `/storage/v1/object/public/menu/bebidas-${id}.jpg?v=1`
            : `/fotos/bebidas/${id}.jpg`;

          const nuevos = [
            { id: "pepsi-botella", name: "Pepsi botella 350 ml", desc: "Botella de vidrio 350 ml bien fría", price: 1.6, fotoUrl: fotoUrlDe("pepsi-botella") },
            { id: "7up-botella", name: "7Up botella 350 ml", desc: "Botella de vidrio 350 ml bien fría", price: 1.6, fotoUrl: fotoUrlDe("7up-botella") },
            { id: "golden-kolita-botella", name: "Golden Kolita botella 350 ml", desc: "Botella de vidrio 350 ml bien fría", price: 1.6, fotoUrl: fotoUrlDe("golden-kolita-botella") },
            { id: "golden-naranja-botella", name: "Golden Naranja botella 350 ml", desc: "Botella de vidrio 350 ml bien fría", price: 1.6, fotoUrl: fotoUrlDe("golden-naranja-botella") },
            { id: "golden-uva-botella", name: "Golden Uva botella 350 ml", desc: "Botella de vidrio 350 ml bien fría", price: 1.6, fotoUrl: fotoUrlDe("golden-uva-botella") },
            { id: "golden-manzana-botella", name: "Golden Manzana botella 350 ml", desc: "Botella de vidrio 350 ml bien fría", price: 1.6, fotoUrl: fotoUrlDe("golden-manzana-botella") },
          ];
          const idsQuitar = new Set(["refresco-botella", ...nuevos.map(x => x.id)]);
          const idxInsert = beb.items.findIndex(x => x && idsQuitar.has(x.id));
          const filtrados = beb.items.filter(x => !(x && idsQuitar.has(x.id)));
          if (idxInsert >= 0) filtrados.splice(idxInsert, 0, ...nuevos);
          else filtrados.push(...nuevos);
          beb.items = filtrados;
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Refresco botella 350 ml separado por sabor v140.");
        }
      }
    } catch (e) {
      console.warn("[migrarRefrescosBotellaV140 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarGlupJustyV141(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v141_glup_justy.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const fotoUrlDe = id => fs.existsSync(path.join(menuDir, `bebidas-${id}.jpg`))
            ? `/storage/v1/object/public/menu/bebidas-${id}.jpg?v=1`
            : `/fotos/bebidas/${id}.jpg`;

          const nuevos = [
            { id: "glup-limon", name: "Glup Limón Fresh 400 ml", desc: "Refresco 400 ml bien frío", price: 1.1, fotoUrl: fotoUrlDe("glup-limon") },
            { id: "glup-kolita", name: "Glup Kolita 400 ml", desc: "Refresco 400 ml bien frío", price: 1.1, fotoUrl: fotoUrlDe("glup-kolita") },
            { id: "justy-manzana", name: "Justy Manzana 400 ml", desc: "Jugo 400 ml bien frío", price: 1.1, fotoUrl: fotoUrlDe("justy-manzana") },
            { id: "justy-naranjada", name: "Justy Naranjada 400 ml", desc: "Jugo 400 ml bien frío", price: 1.1, fotoUrl: fotoUrlDe("justy-naranjada") },
            { id: "justy-pera", name: "Justy Pera 400 ml", desc: "Jugo 400 ml bien frío", price: 1.1, fotoUrl: fotoUrlDe("justy-pera") },
          ];
          const idsQuitar = new Set(["glup-400", "yusty-peq", ...nuevos.map(x => x.id)]);
          const idxInsert = beb.items.findIndex(x => x && idsQuitar.has(x.id));
          const filtrados = beb.items.filter(x => !(x && idsQuitar.has(x.id)));
          if (idxInsert >= 0) filtrados.splice(idxInsert, 0, ...nuevos);
          else filtrados.push(...nuevos);
          beb.items = filtrados;
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Glup y Justy separados por sabor v141.");
        }
      }
    } catch (e) {
      console.warn("[migrarGlupJustyV141 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuitarDominoMenuV144(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v144_quitar_domino_menu.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const emp = cats.find(c => c && c.id === "empanadas");
        if (emp && Array.isArray(emp.items)) {
          const antes = emp.items.length;
          emp.items = emp.items.filter(x => !(x && x.id === "e-domino"));
          if (emp.items.length !== antes) {
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log(`Menú live (menu.json) actualizado: Dominó quitada (${antes} → ${emp.items.length} empanadas) v144.`);
          }
        }
      }
    } catch (e) {
      console.warn("[migrarQuitarDominoMenuV144 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarPreciosQuesilloGatoradeV145(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v145_quesillo_2_gatorade_28.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          const gat = beb.items.find(x => x && x.id === "gatorade");
          if (gat) {
            gat.price = 2.8;
            delete gat.priceBs;
            cambio = true;
          }
        }
        const pos = cats.find(c => c && c.id === "postres");
        if (pos && Array.isArray(pos.items)) {
          const que = pos.items.find(x => x && x.id === "quesillo");
          if (que) {
            que.price = 2;
            delete que.priceBs;
            cambio = true;
          }
        }
        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Quesillo a $2,00 y Gatorade 500 ml a $2,80 v145.");
        }
      }
    } catch (e) {
      console.warn("[migrarPreciosQuesilloGatoradeV145 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        let cambio = false;
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            const q = p.laminas.find(l => l && (l.id === "base-quesillo" || String(l.url || "").endsWith("4c_Quesillo.png")));
            if (q) {
              q.titulo = "Quesillo casero ($2,00)";
              cambio = true;
            }
          });
        }
        if (cambio) {
          cfg.recarga = (Number(cfg.recarga) || 1) + 1;
          cfg.actualizado = Date.now();
          fs.writeFileSync(panFile, JSON.stringify(cfg));
          console.log("Pantallas TV (pantalla.json) actualizadas: Quesillo casero ($2,00) v145.");
        }
      }
    } catch (e) {
      console.warn("[migrarPreciosQuesilloGatoradeV145 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarRefrescosBotella1UsdV149(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v149_refrescos_botella_1usd.ok");
  if (fs.existsSync(marcaFile)) return;

  const ids = new Set([
    "pepsi-botella", "7up-botella", "golden-kolita-botella",
    "golden-naranja-botella", "golden-uva-botella", "golden-manzana-botella",
    "cocacola-peq", "glup-limon", "glup-kolita",
  ]);
  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          let cambio = false;
          beb.items.forEach(x => {
            if (!x || !ids.has(x.id)) return;
            if (x.price !== 1 || x.priceBs !== undefined) {
              x.price = 1;
              delete x.priceBs;
              cambio = true;
            }
          });
          if (cambio) {
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: refrescos de botella a $1,00 v149.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarRefrescosBotella1UsdV149 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarCocaPeq150V150(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v150_cocacola_peq_150.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const beb = cats.find(c => c && c.id === "bebidas");
        if (beb && Array.isArray(beb.items)) {
          let cambio = false;
          beb.items.forEach(x => {
            if (!x || x.id !== "cocacola-peq") return;
            if (x.price !== 1.5 || x.priceBs !== undefined) {
              x.price = 1.5;
              delete x.priceBs;
              cambio = true;
            }
          });
          if (cambio) {
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: Coca-Cola pequeña a $1,50 v150.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarCocaPeq150V150 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuesillo16UsdV151(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v151_quesillo_16usd.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const pos = cats.find(c => c && c.id === "postres");
        if (pos && Array.isArray(pos.items)) {
          const que = pos.items.find(x => x && x.id === "quesillo");
          if (que && (que.price !== 1.6 || que.priceBs !== undefined)) {
            que.price = 1.6;
            delete que.priceBs;
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: Quesillo a $1,60 v151.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarQuesillo16UsdV151 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        let cambio = false;
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            const q = p.laminas.find(l => l && (l.id === "base-quesillo" || String(l.url || "").endsWith("4c_Quesillo.png")));
            if (q && q.titulo !== "Quesillo casero ($1,60)") {
              q.titulo = "Quesillo casero ($1,60)";
              cambio = true;
            }
          });
        }
        if (cambio) {
          cfg.recarga = (Number(cfg.recarga) || 1) + 1;
          cfg.actualizado = Date.now();
          fs.writeFileSync(panFile, JSON.stringify(cfg));
          console.log("Pantallas TV (pantalla.json) actualizadas: Quesillo casero ($1,60) v151.");
        }
      }
    } catch (e) {
      console.warn("[migrarQuesillo16UsdV151 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarFotosJugosV157(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v157_fotos_jugos.ok");
  if (fs.existsSync(marcaFile)) return;

  const mapaJugos = {
    jugoA: {
      "Parchita": "/fotos/jugos/parchita.jpg",
      "Patilla": "/fotos/jugos/patilla.jpg",
      "Melón": "/fotos/jugos/melon.jpg",
      "Piña": "/fotos/jugos/pina.jpg",
      "Lechosa": "/fotos/jugos/lechosa.jpg",
      "Tamarindo": "/fotos/jugos/tamarindo.jpg",
      "Guayaba": "/fotos/jugos/guayaba.jpg",
      "Limonada": "/fotos/jugos/limonada.jpg",
      "Papelón con limón": "/fotos/jugos/papelon-limon.jpg",
    },
    jugoB: {
      "Fresa": "/fotos/jugos/fresa.jpg",
      "Mora": "/fotos/jugos/mora.jpg",
      "Guanábana": "/fotos/jugos/guanabana.jpg",
      "Naranja": "/fotos/jugos/naranja.jpg",
      "Durazno": "/fotos/jugos/durazno.jpg",
    },
    jugoC: {
      "Tropical Antojo (piña, naranja, parchita)": "/fotos/jugos/tropical-antojo.jpg",
      "Tres en uno": "/fotos/jugos/tres-en-uno.jpg",
      "Fresa-naranja": "/fotos/jugos/fresa-naranja.jpg",
      "Lechosa-naranja": "/fotos/jugos/lechosa-naranja.jpg",
      "Patilla-limón": "/fotos/jugos/patilla-limon.jpg",
      "Mora-fresa": "/fotos/jugos/mora-fresa.jpg",
    },
  };

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const jug = cats.find(c => c && c.id === "jugos");
        if (jug && Array.isArray(jug.items)) {
          let cambio = false;
          if (!jug.fotoPorProducto) { jug.fotoPorProducto = true; cambio = true; }
          jug.items.forEach(it => {
            if (!it || !mapaJugos[it.id]) return;
            const dest = (it.flavorFotos && typeof it.flavorFotos === "object") ? { ...it.flavorFotos } : {};
            const base = mapaJugos[it.id];
            const lista = Array.isArray(it.flavors) && it.flavors.length ? it.flavors : Object.keys(base);
            for (const s of lista) {
              if (base[s] && dest[s] !== base[s]) {
                dest[s] = base[s];
                cambio = true;
              }
            }
            it.flavorFotos = dest;
          });
          if (cambio) {
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: fotos individuales por sabor en Jugos v157.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarFotosJugosV157 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuesillo13UsdV172(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v172_quesillo_13usd_tv.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const pos = cats.find(c => c && c.id === "postres");
        if (pos) {
          let cambio = false;
          if (pos.oculta) { delete pos.oculta; cambio = true; }
          if (Array.isArray(pos.items)) {
            const que = pos.items.find(x => x && x.id === "quesillo");
            if (que && (que.price !== 1.3 || que.priceBs !== undefined)) {
              que.price = 1.3;
              delete que.priceBs;
              cambio = true;
            }
          }
          if (cambio) {
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: Quesillo a $1,30 v172.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarQuesillo13UsdV172 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        let cambio = false;
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            const q = p.laminas.find(l => l && (l.id === "base-quesillo" || String(l.url || "").endsWith("4c_Quesillo.png")));
            if (q && (q.titulo !== "Quesillo casero ($1,30)" || q.activa !== true)) {
              q.titulo = "Quesillo casero ($1,30)";
              q.activa = true;
              cambio = true;
            }
          });
        }
        if (cambio) {
          cfg.recarga = (Number(cfg.recarga) || 1) + 1;
          cfg.actualizado = Date.now();
          fs.writeFileSync(panFile, JSON.stringify(cfg));
          console.log("Pantallas TV (pantalla.json) actualizadas: Quesillo casero ($1,30) activo en todas las pantallas v172.");
        }
      }
    } catch (e) {
      console.warn("[migrarQuesillo13UsdV172 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarTortaTresLeches15UsdV176(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v176_torta_tres_leches_15usd_tv.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const pos = cats.find(c => c && c.id === "postres");
        if (pos) {
          let cambio = false;
          if (pos.oculta) { delete pos.oculta; cambio = true; }
          if (!pos.fotoPorProducto) { pos.fotoPorProducto = true; cambio = true; }
          if (!Array.isArray(pos.items)) pos.items = [];
          const que = pos.items.find(x => x && x.id === "quesillo");
          if (que && !que.fotoUrl) {
            que.fotoUrl = pos.fotoUrl || "/fotos/postres.jpg";
            cambio = true;
          }
          const ttl = pos.items.find(x => x && x.id === "torta-tres-leches");
          if (ttl) {
            if (ttl.price !== 1.5 || ttl.priceBs !== undefined || ttl.fotoUrl !== "/fotos/torta-tres-leches.jpg" || ttl.agotado) {
              ttl.name = "Torta tres leches";
              ttl.desc = "Bizcocho esponjoso bañado en tres leches con merengue";
              ttl.price = 1.5;
              ttl.fotoUrl = "/fotos/torta-tres-leches.jpg";
              delete ttl.priceBs;
              delete ttl.agotado;
              cambio = true;
            }
          } else {
            pos.items.push({
              id: "torta-tres-leches",
              name: "Torta tres leches",
              desc: "Bizcocho esponjoso bañado en tres leches con merengue",
              price: 1.5,
              fotoUrl: "/fotos/torta-tres-leches.jpg",
            });
            cambio = true;
          }
          if (cambio) {
            fs.writeFileSync(menuFile, JSON.stringify(cats));
            stockCache.ts = 0;
            console.log("Menú live (menu.json) actualizado: Torta tres leches ($1,50) v176.");
          }
        }
      }
    } catch (e) {
      console.warn("[migrarTortaTresLeches15UsdV176 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        let cambio = false;
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            const ex = p.laminas.find(l => l && (l.id === "base-tres-leches" || String(l.url || "").endsWith("4d_Torta_Tres_Leches.png")));
            if (ex) {
              if (ex.titulo !== "Torta tres leches ($1,50)" || ex.activa !== true || ex.url !== "./laminas/4d_Torta_Tres_Leches.png") {
                ex.titulo = "Torta tres leches ($1,50)";
                ex.url = "./laminas/4d_Torta_Tres_Leches.png";
                ex.activa = true;
                cambio = true;
              }
            } else {
              const nueva = {
                id: "base-tres-leches",
                titulo: "Torta tres leches ($1,50)",
                url: "./laminas/4d_Torta_Tres_Leches.png",
                activa: true,
                mostrarTitulo: false,
                segundos: 0,
              };
              const idxQ = p.laminas.findIndex(l => l && (l.id === "base-quesillo" || String(l.url || "").endsWith("4c_Quesillo.png")));
              if (idxQ >= 0) p.laminas.splice(idxQ + 1, 0, nueva);
              else p.laminas.push(nueva);
              cambio = true;
            }
          });
        }
        if (cambio) {
          cfg.recarga = (Number(cfg.recarga) || 1) + 1;
          cfg.actualizado = Date.now();
          fs.writeFileSync(panFile, JSON.stringify(cfg));
          console.log("Pantallas TV (pantalla.json) actualizadas: Torta tres leches ($1,50) activa en todas las pantallas v176.");
        }
      }
    } catch (e) {
      console.warn("[migrarTortaTresLeches15UsdV176 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuitarSalchichaPatillaMelonV183(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v183_sin_salchicha_patilla_melon.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        const emp = cats.find(c => c && c.id === "empanadas");
        if (emp && Array.isArray(emp.items)) {
          const antes = emp.items.length;
          emp.items = emp.items.filter(x => !(x && (x.id === "e-salchicha" || /^salchicha$/i.test(String(x.name || "").trim()))));
          if (emp.items.length !== antes) cambio = true;
        }
        const jugos = cats.find(c => c && c.id === "jugos");
        if (jugos && Array.isArray(jugos.items)) {
          const jugoA = jugos.items.find(x => x && x.id === "jugoA");
          if (jugoA) {
            if (Array.isArray(jugoA.flavors)) {
              const antes = jugoA.flavors.length;
              jugoA.flavors = jugoA.flavors.filter(f => !/^(patilla|mel[oó]n)$/i.test(String(f || "").trim()));
              if (jugoA.flavors.length !== antes) cambio = true;
              const descNueva = jugoA.flavors.join(", ");
              if (jugoA.desc !== descNueva) { jugoA.desc = descNueva; cambio = true; }
            }
            if (jugoA.flavorFotos && typeof jugoA.flavorFotos === "object") {
              for (const k of Object.keys(jugoA.flavorFotos)) {
                if (/^(patilla|mel[oó]n)$/i.test(k.trim())) { delete jugoA.flavorFotos[k]; cambio = true; }
              }
            }
          }
          const jugoC = jugos.items.find(x => x && x.id === "jugoC");
          if (jugoC) {
            if (Array.isArray(jugoC.flavors)) {
              const antes = jugoC.flavors.length;
              jugoC.flavors = jugoC.flavors.filter(f => !/^patilla[- ]?lim[oó]n$/i.test(String(f || "").trim()));
              if (jugoC.flavors.length !== antes) cambio = true;
            }
            if (jugoC.flavorFotos && typeof jugoC.flavorFotos === "object") {
              for (const k of Object.keys(jugoC.flavorFotos)) {
                if (/^patilla[- ]?lim[oó]n$/i.test(k.trim())) { delete jugoC.flavorFotos[k]; cambio = true; }
              }
            }
          }
        }
        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Salchicha, Patilla, Melón y Patilla-limón quitados v183.");
        }
      }
    } catch (e) {
      console.warn("[migrarQuitarSalchichaPatillaMelonV183 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        let cambio = false;
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            const empLam = p.laminas.find(l => l && (l.id === "base-emp" || String(l.url || "").endsWith("1_Empanadas.png")));
            if (empLam && typeof empLam.titulo === "string" && empLam.titulo.includes("15 sabores")) {
              empLam.titulo = empLam.titulo.replace("15 sabores", "14 sabores");
              cambio = true;
            }
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log(`Pantallas TV (pantalla.json) actualizadas: recarga=${cfg.recarga}${cambio ? " (14 sabores)" : ""} v183.`);
      }
    } catch (e) {
      console.warn("[migrarQuitarSalchichaPatillaMelonV183 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuitarMenuNocheV186(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v186_sin_menu_noche.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        const quitar = new Set(["pastelitos", "hamburguesas", "papas-fritas", "tequenos", "ensaladas"]);
        const antes = cats.length;
        const nuevas = cats.filter(c => !(c && quitar.has(c.id)));
        if (nuevas.length !== antes) {
          fs.writeFileSync(menuFile, JSON.stringify(nuevas));
          stockCache.ts = 0;
          console.log(`Menú live (menu.json) actualizado: categorías de noche/tequeños/pastelitos quitadas (${antes} → ${nuevas.length}) v186.`);
        }
      }
    } catch (e) {
      console.warn("[migrarQuitarMenuNocheV186 menu.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarMenuEspecialesDeMarYJugosV190(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v190_especiales_demar_jugos.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        const emp = cats.find(c => c && c.id === "empanadas");
        if (emp && Array.isArray(emp.items)) {
          const marIds = new Set(["e-cazon", "e-camaron", "e-calamar", "e-pulpo", "e-marinera"]);
          const espDefs = [
            { id: "e-pernil", name: "Pernil", desc: "Pernil de cerdo desmechado", price: 2, grupo: "Especiales" },
            { id: "e-gigante", name: "Pa'l Antojo", desc: "Asado negro de la casa", price: 2, grupo: "Especiales" },
          ];
          const espIds = new Set(espDefs.map(d => d.id));
          const trads = [];
          const espsMap = new Map();
          const mares = [];
          emp.items.forEach(it => {
            if (!it || typeof it !== "object") return;
            if (espIds.has(it.id)) {
              const def = espDefs.find(d => d.id === it.id);
              const next = { ...it, name: def.name, desc: def.desc, price: 2, grupo: "Especiales" };
              delete next.agotado;
              delete next.priceBs;
              espsMap.set(it.id, next);
              cambio = true;
            } else if (marIds.has(it.id)) {
              const next = { ...it, price: 2.6, grupo: "De Mar" };
              delete next.priceBs;
              mares.push(next);
              cambio = true;
            } else {
              const next = { ...it, price: 1.6, grupo: "Tradicionales" };
              delete next.priceBs;
              trads.push(next);
              cambio = true;
            }
          });
          const esps = espDefs.map(def => espsMap.get(def.id) || { ...def });
          emp.items = [...trads, ...esps, ...mares];
        }

        const jugos = cats.find(c => c && c.id === "jugos");
        if (jugos && Array.isArray(jugos.items)) {
          const jugoA = jugos.items.find(x => x && x.id === "jugoA");
          if (jugoA) {
            const quitarA = /^(tamarindo|papel[oó]n con lim[oó]n|limonada)$/i;
            if (Array.isArray(jugoA.flavors)) {
              const antes = jugoA.flavors.length;
              jugoA.flavors = jugoA.flavors.filter(f => !quitarA.test(String(f || "").trim()));
              if (jugoA.flavors.length !== antes) cambio = true;
              const descNueva = jugoA.flavors.join(", ");
              if (jugoA.desc !== descNueva) { jugoA.desc = descNueva; cambio = true; }
            }
            if (jugoA.flavorFotos && typeof jugoA.flavorFotos === "object") {
              for (const k of Object.keys(jugoA.flavorFotos)) {
                if (quitarA.test(k.trim())) { delete jugoA.flavorFotos[k]; cambio = true; }
              }
            }
          }
          const jugoC = jugos.items.find(x => x && x.id === "jugoC");
          if (jugoC) {
            const quitarC = /^(lechosa[- ]?(con )?naranja|tres en uno|3 en 1)$/i;
            if (Array.isArray(jugoC.flavors)) {
              const antes = jugoC.flavors.length;
              jugoC.flavors = jugoC.flavors.filter(f => !quitarC.test(String(f || "").trim()));
              if (jugoC.flavors.length !== antes) cambio = true;
            }
            if (jugoC.flavorFotos && typeof jugoC.flavorFotos === "object") {
              for (const k of Object.keys(jugoC.flavorFotos)) {
                if (quitarC.test(k.trim())) { delete jugoC.flavorFotos[k]; cambio = true; }
              }
            }
          }
        }

        const frapes = cats.find(c => c && c.id === "frapes");
        if (frapes && Array.isArray(frapes.items)) {
          const frFruta = frapes.items.find(x => x && x.id === "frape-fruta");
          if (frFruta && Array.isArray(frFruta.flavors)) {
            const antes = frFruta.flavors.length;
            frFruta.flavors = frFruta.flavors.filter(f => !/^limonada$/i.test(String(f || "").trim()));
            if (frFruta.flavors.length !== antes) cambio = true;
          }
          const frComb = frapes.items.find(x => x && x.id === "frape-comb");
          if (frComb && Array.isArray(frComb.flavors)) {
            const antes = frComb.flavors.length;
            frComb.flavors = frComb.flavors.filter(f => !/^lechosa[- ]?(con )?naranja$/i.test(String(f || "").trim()));
            if (frComb.flavors.length !== antes) cambio = true;
          }
        }

        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Especiales ($2,00), De Mar ($2,60) y sabores de jugos/frapés v190.");
        }
      }
    } catch (e) {
      console.warn("[migrarMenuEspecialesDeMarYJugosV190 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            const empLam = p.laminas.find(l => l && (l.id === "base-emp" || String(l.url || "").endsWith("1_Empanadas.png")));
            if (empLam) empLam.titulo = "Empanadas ($1,60 · 13 sabores)";
            const marLam = p.laminas.find(l => l && (l.id === "base-emp-real" || String(l.url || "").endsWith("1b_Empanadas_Real.png")));
            if (marLam) marLam.titulo = "Empanadas de Mar ($2,60)";
            const espLam = { id: "base-emp-esp", titulo: "Empanadas Especiales ($2,00)", url: "./laminas/1c_Empanadas_Especiales.png", activa: true, mostrarTitulo: false, segundos: 0 };
            const idxEsp = p.laminas.findIndex(l => l && (l.id === "base-emp-esp" || String(l.url || "").endsWith("1c_Empanadas_Especiales.png")));
            if (idxEsp >= 0) {
              p.laminas[idxEsp] = { ...p.laminas[idxEsp], ...espLam };
            } else {
              const idxEmp = p.laminas.findIndex(l => l && (l.id === "base-emp" || String(l.url || "").endsWith("1_Empanadas.png")));
              p.laminas.splice(idxEmp >= 0 ? idxEmp + 1 : 0, 0, espLam);
            }
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log(`Pantallas TV (pantalla.json) actualizadas: Especiales + De Mar, recarga=${cfg.recarga} v190.`);
      }
    } catch (e) {
      console.warn("[migrarMenuEspecialesDeMarYJugosV190 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarTamanosVasos10y14V192(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v192_vasos_10_14.ok");
  if (fs.existsSync(marcaFile)) return;

  const idsObjetivo = new Set(["jugoA", "jugoB", "jugoC", "frape-fruta", "frape-comb"]);
  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        cats.forEach(c => {
          if (!c || !Array.isArray(c.items)) return;
          c.items.forEach(it => {
            if (!it || !idsObjetivo.has(it.id) || !Array.isArray(it.sizes)) return;
            it.sizes = it.sizes.map(sz => {
              if (!Array.isArray(sz)) return sz;
              const label = String(sz[0] || "").trim();
              if (/^12\s*oz$/i.test(label)) { cambio = true; return ["10 oz", ...sz.slice(1)]; }
              if (/^16\s*oz$/i.test(label)) { cambio = true; return ["14 oz", ...sz.slice(1)]; }
              return sz;
            });
          });
        });
        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: tamaños de vasos 10 oz / 14 oz v192.");
        }
      }
    } catch (e) {
      console.warn("[migrarTamanosVasos10y14V192 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            p.laminas.forEach(l => {
              if (!l) return;
              const u = String(l.url || "");
              if (l.id === "base-jug" || u.endsWith("3_Jugo_o_Frape.png")) l.titulo = "Jugos naturales (10 oz / 14 oz)";
              else if (l.id === "base-jug-comb" || u.endsWith("3b_Jugos_Combinaciones.png")) l.titulo = "Combinaciones de jugos (10 oz / 14 oz)";
              else if (l.id === "base-frape" || u.endsWith("3c_Frapes.png")) l.titulo = "Frapés con leche condensada (10 oz / 14 oz)";
            });
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log(`Pantallas TV (pantalla.json) actualizadas: vasos 10 oz / 14 oz, recarga=${cfg.recarga} v192.`);
      }
    } catch (e) {
      console.warn("[migrarTamanosVasos10y14V192 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarQuitarLechosaYNombresCafeFrioV193(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v193_lechosa_cafe_frio.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        const esLechosa = f => /^lechosa$/i.test(String(f || "").trim());

        const jugos = cats.find(c => c && c.id === "jugos");
        if (jugos && Array.isArray(jugos.items)) {
          const jugoA = jugos.items.find(x => x && x.id === "jugoA");
          if (jugoA) {
            if (Array.isArray(jugoA.flavors)) {
              const antes = jugoA.flavors.length;
              jugoA.flavors = jugoA.flavors.filter(f => !esLechosa(f));
              if (jugoA.flavors.length !== antes) cambio = true;
              const descNueva = jugoA.flavors.join(", ");
              if (jugoA.desc !== descNueva) { jugoA.desc = descNueva; cambio = true; }
            }
            if (jugoA.flavorFotos && typeof jugoA.flavorFotos === "object") {
              for (const k of Object.keys(jugoA.flavorFotos)) {
                if (esLechosa(k)) { delete jugoA.flavorFotos[k]; cambio = true; }
              }
            }
          }
        }

        const frapes = cats.find(c => c && c.id === "frapes");
        if (frapes && Array.isArray(frapes.items)) {
          const frFruta = frapes.items.find(x => x && x.id === "frape-fruta");
          if (frFruta && Array.isArray(frFruta.flavors)) {
            const antes = frFruta.flavors.length;
            frFruta.flavors = frFruta.flavors.filter(f => !esLechosa(f));
            if (frFruta.flavors.length !== antes) cambio = true;
          }
        }

        const nombresCafeFrio = {
          "cf-frio": "Ice Coffee Latte",
          "cf-moka": "Moka Latte",
          "cf-bombon": "Bombón Latte",
        };
        const cafeFrio = cats.find(c => c && c.id === "cafe-frio");
        if (cafeFrio && Array.isArray(cafeFrio.items)) {
          cafeFrio.items.forEach(it => {
            if (it && nombresCafeFrio[it.id] && it.name !== nombresCafeFrio[it.id]) {
              it.name = nombresCafeFrio[it.id];
              cambio = true;
            }
          });
        }

        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: sin Lechosa y Café frío (Ice Coffee Latte / Moka Latte / Bombón Latte) v193.");
        }
      }
    } catch (e) {
      console.warn("[migrarQuitarLechosaYNombresCafeFrioV193 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log(`Pantallas TV (pantalla.json) recargadas: sin Lechosa y Café frío Latte, recarga=${cfg.recarga} v193.`);
      }
    } catch (e) {
      console.warn("[migrarQuitarLechosaYNombresCafeFrioV193 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

function migrarPernil18UsdV194(dataDir = DATA_DIR) {
  const menuDir = path.join(dataDir, "menu");
  const marcaFile = path.join(menuDir, ".mig_v194_pernil_180.ok");
  if (fs.existsSync(marcaFile)) return;

  const menuFile = path.join(menuDir, "menu.json");
  if (fs.existsSync(menuFile)) {
    try {
      const cats = JSON.parse(fs.readFileSync(menuFile, "utf8"));
      if (Array.isArray(cats)) {
        let cambio = false;
        const emp = cats.find(c => c && c.id === "empanadas");
        if (emp && Array.isArray(emp.items)) {
          const pernil = emp.items.find(x => x && x.id === "e-pernil");
          if (pernil) {
            if (pernil.price !== 1.8) { pernil.price = 1.8; cambio = true; }
            if (pernil.grupo !== "Especiales") { pernil.grupo = "Especiales"; cambio = true; }
            if ("priceBs" in pernil) { delete pernil.priceBs; cambio = true; }
            if ("agotado" in pernil) { delete pernil.agotado; cambio = true; }
          }
        }
        if (cambio) {
          fs.writeFileSync(menuFile, JSON.stringify(cats));
          stockCache.ts = 0;
          console.log("Menú live (menu.json) actualizado: Pernil a $1,80 en Especiales v194.");
        }
      }
    } catch (e) {
      console.warn("[migrarPernil18UsdV194 menu.json]", e && e.message ? e.message : e);
    }
  }

  const panFile = path.join(menuDir, "pantalla.json");
  if (fs.existsSync(panFile)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(panFile, "utf8"));
      if (cfg && typeof cfg === "object") {
        if (Array.isArray(cfg.pantallas)) {
          cfg.pantallas.forEach(p => {
            if (!p || !Array.isArray(p.laminas)) return;
            p.laminas.forEach(l => {
              if (!l) return;
              if (l.id === "base-emp-esp" || String(l.url || "").endsWith("1c_Empanadas_Especiales.png")) {
                l.titulo = "Empanadas Especiales ($1,80 / $2,00)";
              }
            });
          });
        }
        cfg.recarga = (Number(cfg.recarga) || 1) + 1;
        cfg.actualizado = Date.now();
        fs.writeFileSync(panFile, JSON.stringify(cfg));
        console.log(`Pantallas TV (pantalla.json) actualizadas: Especiales ($1,80 / $2,00), recarga=${cfg.recarga} v194.`);
      }
    } catch (e) {
      console.warn("[migrarPernil18UsdV194 pantalla.json]", e && e.message ? e.message : e);
    }
  }

  try {
    fs.mkdirSync(menuDir, { recursive: true });
    fs.writeFileSync(marcaFile, "ok\n");
  } catch (_) {}
}

module.exports = { server, pool, inicializarBD, headersSeguridad, construirPerfilIos, sanitizarPedidoParaInventario, resolverCoordsUbicacion, moduloBancoAuto, manejarMenuVisitas, manejarMenuEstado, migrarCafeFrioV107, migrarOcultarPastelitosTequenosV108, migrarEmpanadasV110, migrarQuitarLaminaTequenosV112, migrarCafeBombon3UsdV113, migrarFrapesV114, migrarFrapesLaminaV41, migrarSepararFrapesV115, migrarFrapes1500y2000V116, migrarGatorade2UsdV121, migrarGatorade23UsdV121, migrarQuesilloV125, migrarCafe4V129, migrarQuesilloLaminaV134, migrarQuesilloLaminaLimpiaV135, migrarEmpanadasSinDominoV135, migrarBebidasManuelFloresV138, migrarYukeryPorSaborV139, migrarRefrescosBotellaV140, migrarGlupJustyV141, migrarQuitarDominoMenuV144, migrarPreciosQuesilloGatoradeV145, migrarRefrescosBotella1UsdV149, migrarCocaPeq150V150, migrarQuesillo16UsdV151, migrarFotosJugosV157, migrarQuesillo13UsdV172, migrarTortaTresLeches15UsdV176, migrarQuitarSalchichaPatillaMelonV183, migrarQuitarMenuNocheV186, migrarMenuEspecialesDeMarYJugosV190, migrarTamanosVasos10y14V192, migrarQuitarLechosaYNombresCafeFrioV193, migrarPernil18UsdV194 };
