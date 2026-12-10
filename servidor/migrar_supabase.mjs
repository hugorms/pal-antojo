// Script de migración única desde Supabase hacia PostgreSQL + disco de Dokploy.
// Soporta:
//  1) SUPABASE_SERVICE_KEY (copia tablas, archivos de buckets 'menu' y 'facturas', y usuarios Auth)
//  2) O solo ADMIN_EMAIL + ADMIN_PASSWORD (copia registros, usuarios, delivery, menú público y fotos vía API)
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");

const SB_URL = (process.env.SUPABASE_URL || "https://ymzwomnzjfxznmpdouad.supabase.co").replace(/\/+$/, "");
const SB_ANON = process.env.SUPABASE_ANON_KEY || "sb_publishable_DMUusZtVlluniqfi0nrVxQ_pljUvIk5";
const SB_SERVICE = (process.env.SUPABASE_SERVICE_KEY || "").trim();
const DATABASE_URL = process.env.DATABASE_URL || "postgres://palantojo:palantojo@postgres:5432/palantojo";
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));

async function fetchJson(url, opts = {}) {
  const r = await fetch(url, opts);
  const txt = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}: ${txt.slice(0, 200)}`);
  return txt ? JSON.parse(txt) : null;
}

async function descargarArchivo(url, headers, destRel) {
  const full = path.resolve(DATA_DIR, destRel);
  if (!full.startsWith(DATA_DIR + path.sep)) return false;
  const r = await fetch(url, { headers });
  if (!r.ok) return false;
  const buf = Buffer.from(await r.arrayBuffer());
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buf);
  return true;
}

async function listarStorage(bucket, prefix, key) {
  const res = await fetchJson(`${SB_URL}/storage/v1/object/list/${bucket}`, {
    method: "POST",
    headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0 }),
  });
  const archivos = [];
  for (const item of res || []) {
    if (!item || !item.name) continue;
    const ruta = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id) archivos.push(ruta);
    else archivos.push(...await listarStorage(bucket, ruta, key));
  }
  return archivos;
}

async function main() {
  const pool = new Pool({ connectionString: DATABASE_URL });
  let token = "";

  if (!SB_SERVICE) {
    const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    const password = (process.env.ADMIN_PASSWORD || "").trim();
    if (!email || !password) {
      throw new Error("Define SUPABASE_SERVICE_KEY (recomendado) o ADMIN_EMAIL + ADMIN_PASSWORD para migrar.");
    }
    const ses = await fetchJson(`${SB_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: SB_ANON, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    token = ses.access_token;
  }

  const key = SB_SERVICE || SB_ANON;
  const authHeader = `Bearer ${SB_SERVICE || token}`;
  const H = { apikey: key, authorization: authHeader, "content-type": "application/json" };

  console.log("1. Migrando tabla public.registros...");
  let totalReg = 0;
  for (let off = 0; off < 100000; off += 500) {
    const filas = await fetchJson(`${SB_URL}/rest/v1/registros?select=id,datos,actualizado&order=id.asc&limit=500&offset=${off}`, { headers: H });
    if (!filas || !filas.length) break;
    for (const f of filas) {
      await pool.query(
        `insert into public.registros (id, datos, actualizado) values ($1, $2::jsonb, $3::timestamptz)
         on conflict (id) do update set datos = excluded.datos`,
        [f.id, JSON.stringify(f.datos), f.actualizado]
      );
      totalReg++;
    }
    if (filas.length < 500) break;
  }
  console.log(`   -> ${totalReg} registros copiados.`);

  console.log("2. Migrando usuarios y roles...");
  if (SB_SERVICE) {
    const admins = await fetchJson(`${SB_URL}/rest/v1/administradores?select=*`, { headers: H });
    for (const a of admins || []) {
      await pool.query(
        "insert into public.administradores (email, nombre, clave_cambiada_en) values ($1, $2, $3) on conflict (email) do update set nombre = excluded.nombre, clave_cambiada_en = excluded.clave_cambiada_en",
        [a.email.toLowerCase(), a.nombre || null, a.clave_cambiada_en || null]
      );
    }
    const pers = await fetchJson(`${SB_URL}/rest/v1/personal?select=*`, { headers: H });
    for (const p of pers || []) {
      await pool.query(
        "insert into public.personal (email, nombre, rol, activo, clave_cambiada_en) values ($1, $2, $3, $4, $5) on conflict (email) do update set nombre = excluded.nombre, rol = excluded.rol, activo = excluded.activo, clave_cambiada_en = excluded.clave_cambiada_en",
        [p.email.toLowerCase(), p.nombre || null, p.rol || "caja", p.activo !== false, p.clave_cambiada_en || null]
      );
    }
    const authRes = await fetchJson(`${SB_URL}/auth/v1/admin/users?page=1&per_page=1000`, { headers: H });
    const tempHash = await bcrypt.hash(process.env.TEMP_USER_PASSWORD || "PalAntojo2026!", 10);
    for (const u of authRes?.users || []) {
      if (!u.email) continue;
      const em = u.email.toLowerCase().trim();
      const adminPass = process.env.ADMIN_EMAIL && em === process.env.ADMIN_EMAIL.toLowerCase().trim() && process.env.ADMIN_PASSWORD
        ? await bcrypt.hash(process.env.ADMIN_PASSWORD, 10)
        : tempHash;
      await pool.query(
        "insert into auth_local.users (id, email, encrypted_password, email_confirmed_at, banned_until) values ($1, $2, $3, $4, $5) on conflict (email) do nothing",
        [u.id, em, adminPass, u.email_confirmed_at || new Date().toISOString(), u.banned_until || null]
      );
    }
  } else {
    const lista = await fetchJson(`${SB_URL}/rest/v1/rpc/usuarios_lista`, { method: "POST", headers: H, body: "{}" });
    const adminPass = await bcrypt.hash(process.env.ADMIN_PASSWORD, 10);
    const tempHash = await bcrypt.hash(process.env.TEMP_USER_PASSWORD || "PalAntojo2026!", 10);
    for (const u of lista || []) {
      const em = String(u.email || "").toLowerCase().trim();
      if (!em) continue;
      const isMe = em === String(process.env.ADMIN_EMAIL || "").toLowerCase().trim();
      if (u.rol === "admin" && u.activo) {
        await pool.query(
          "insert into public.administradores (email, nombre, clave_cambiada_en) values ($1, $2, $3) on conflict (email) do update set nombre = excluded.nombre",
          [em, u.nombre || null, isMe ? new Date().toISOString() : null]
        );
      } else {
        await pool.query(
          "insert into public.personal (email, nombre, rol, activo, clave_cambiada_en) values ($1, $2, $3, $4, null) on conflict (email) do update set nombre = excluded.nombre, rol = excluded.rol, activo = excluded.activo",
          [em, u.nombre || null, u.rol || "caja", u.activo !== false]
        );
      }
      await pool.query(
        "insert into auth_local.users (email, encrypted_password, email_confirmed_at) values ($1, $2, now()) on conflict (email) do nothing",
        [em, isMe ? adminPass : tempHash]
      );
    }
  }

  console.log("3. Migrando delivery...");
  if (SB_SERVICE) {
    const reps = await fetchJson(`${SB_URL}/rest/v1/repartidores?select=*`, { headers: H }).catch(() => []);
    for (const r of reps || []) {
      await pool.query(
        `insert into public.repartidores (email, nombre, telefono, activo, disponible, push, aprobado, borrado, solicitado)
         values ($1, $2, $3, $4, false, $5::jsonb, $6, $7, $8) on conflict (email) do nothing`,
        [r.email.toLowerCase(), r.nombre, r.telefono || null, r.activo !== false, r.push ? JSON.stringify(r.push) : null, r.aprobado !== false, !!r.borrado, r.solicitado || null]
      );
    }
    const ents = await fetchJson(`${SB_URL}/rest/v1/entregas?select=*`, { headers: H }).catch(() => []);
    for (const e of ents || []) {
      await pool.query(
        `insert into public.entregas (id, creado, cliente, telefono, direccion, ubicacion, dlat, dlng, resumen, nota, envio, cobrar, segundos, estado, repartidor, aceptado, salio, entregado, cobrado, liquidado, pedido_por, actualizado)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) on conflict (id) do nothing`,
        [e.id, e.creado, e.cliente, e.telefono, e.direccion, e.ubicacion, e.dlat, e.dlng, e.resumen, e.nota, e.envio, e.cobrar, e.segundos || 45, e.estado, e.repartidor, e.aceptado, e.salio, e.entregado, e.cobrado, e.liquidado, e.pedido_por, e.actualizado || e.creado]
      );
    }
    const pms = await fetchJson(`${SB_URL}/rest/v1/dlv_pago_movil?select=*`, { headers: H }).catch(() => []);
    for (const pm of pms || []) {
      await pool.query("insert into public.dlv_pago_movil (email, titular, banco, cedula, telefono) values ($1,$2,$3,$4,$5) on conflict (email) do nothing", [pm.email.toLowerCase(), pm.titular, pm.banco, pm.cedula, pm.telefono]);
    }
    const rets = await fetchJson(`${SB_URL}/rest/v1/dlv_retiros?select=*`, { headers: H }).catch(() => []);
    for (const rt of rets || []) {
      await pool.query("insert into public.dlv_retiros (id, email, creado, pagado, monto, entregas, destino) values ($1,$2,$3,$4,$5,$6,$7::jsonb) on conflict (id) do nothing", [rt.id, rt.email.toLowerCase(), rt.creado, rt.pagado, rt.monto, rt.entregas || [], JSON.stringify(rt.destino || {})]);
    }
  } else {
    const tab = await fetchJson(`${SB_URL}/rest/v1/rpc/dlv_tablero`, { method: "POST", headers: H, body: JSON.stringify({ dias: 120 }) }).catch(() => null);
    for (const r of tab?.repartidores || []) {
      await pool.query(
        "insert into public.repartidores (email, nombre, telefono, activo, aprobado, borrado, solicitado) values ($1,$2,$3,$4,$5,$6,$7) on conflict (email) do nothing",
        [r.email.toLowerCase(), r.nombre, r.telefono || null, r.activo !== false, r.aprobado !== false, !!r.borrado, r.solicitado || null]
      );
    }
    for (const e of tab?.entregas || []) {
      await pool.query(
        `insert into public.entregas (id, creado, cliente, telefono, direccion, ubicacion, resumen, nota, envio, cobrar, segundos, estado, repartidor, aceptado, salio, entregado, cobrado, liquidado, pedido_por, actualizado)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) on conflict (id) do nothing`,
        [e.id, e.creado, e.cliente, e.telefono, e.direccion, e.ubicacion, e.resumen, e.nota, e.envio, e.cobrar, e.segundos || 45, e.estado, e.repartidor, e.aceptado, e.salio, e.entregado, e.cobrado, e.liquidado, e.pedido_por, e.actualizado || e.creado]
      );
    }
  }

  console.log("4. Migrando archivos de Storage (menu y facturas)...");
  const reescribirUrl = (txt) => txt.replace(/https:\/\/ymzwomnzjfxznmpdouad\.supabase\.co\/storage\/v1\/object\/public\//g, "/storage/v1/object/public/");
  if (SB_SERVICE) {
    for (const r of await listarStorage("menu", "", SB_SERVICE)) {
      await descargarArchivo(`${SB_URL}/storage/v1/object/menu/${r}`, H, `menu/${r}`);
    }
    for (const r of await listarStorage("facturas", "", SB_SERVICE)) {
      await descargarArchivo(`${SB_URL}/storage/v1/object/authenticated/facturas/${r}`, H, `facturas/${r}`);
    }
  } else {
    await descargarArchivo(`${SB_URL}/storage/v1/object/public/menu/menu.json`, {}, "menu/menu.json");
    await descargarArchivo(`${SB_URL}/storage/v1/object/public/menu/pantalla.json`, {}, "menu/pantalla.json");
    const menuPath = path.join(DATA_DIR, "menu/menu.json");
    if (fs.existsSync(menuPath)) {
      const m = JSON.parse(fs.readFileSync(menuPath, "utf8"));
      for (const c of m || []) for (const it of c.items || []) {
        if (typeof it.foto === "string" && it.foto.includes("/storage/v1/object/public/menu/")) {
          const rel = it.foto.split("/storage/v1/object/public/menu/")[1].split("?")[0];
          await descargarArchivo(it.foto, {}, `menu/${rel}`);
        }
      }
    }
    const panPath = path.join(DATA_DIR, "menu/pantalla.json");
    if (fs.existsSync(panPath)) {
      const pj = JSON.parse(fs.readFileSync(panPath, "utf8"));
      const imgs = [];
      if (Array.isArray(pj?.laminas)) imgs.push(...pj.laminas);
      Object.values(pj?.tvs || {}).forEach((t) => Array.isArray(t?.laminas) && imgs.push(...t.laminas));
      for (const l of imgs) {
        const u = l?.img || l?.url || "";
        if (typeof u === "string" && u.includes("/storage/v1/object/public/menu/")) {
          const rel = u.split("/storage/v1/object/public/menu/")[1].split("?")[0];
          await descargarArchivo(u.split("?")[0], {}, `menu/${rel}`);
        }
      }
    }
  }

  for (const j of ["menu/menu.json", "menu/pantalla.json"]) {
    const p = path.join(DATA_DIR, j);
    if (fs.existsSync(p)) {
      fs.writeFileSync(p, reescribirUrl(fs.readFileSync(p, "utf8")), "utf8");
    }
  }

  console.log("Migración completada.");
  await pool.end();
}

main().catch((e) => {
  console.error("Error en migración:", e);
  process.exit(1);
});
