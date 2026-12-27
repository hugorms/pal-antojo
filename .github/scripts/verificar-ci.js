"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const assert = require("node:assert");

const ROOT = path.resolve(__dirname, "..", "..");

function listarJs(dir) {
  const res = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === "node_modules" || ent.name.startsWith(".")) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) res.push(...listarJs(p));
    else if (ent.isFile() && ent.name.endsWith(".js")) res.push(p);
  }
  return res;
}

// 1. Verificar sintaxis de todos los .js en servidor/, caja/, delivery/ y menu.js
const archivosJs = [
  ...listarJs(path.join(ROOT, "servidor")),
  ...listarJs(path.join(ROOT, "caja")),
  path.join(ROOT, "delivery", "cuenta.js"),
  path.join(ROOT, "delivery", "sw.js"),
  path.join(ROOT, "menu.js"),
];

for (const archivo of archivosJs) {
  const src = fs.readFileSync(archivo, "utf8");
  new vm.Script(src, { filename: path.relative(ROOT, archivo) });
}
console.log(`PASS (1/4): Sintaxis JS válida en ${archivosJs.length} archivos.`);

// 2. Verificar sintaxis de scripts inline en index.html y caja/index.html
function verificarHtmlInline(relPath) {
  const html = fs.readFileSync(path.join(ROOT, relPath), "utf8");
  const blocks = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(m => !/\bsrc\s*=/i.test(m[1]));
  assert(blocks.length > 0, `No se encontró <script> inline en ${relPath}`);
  blocks.forEach((m, i) => {
    const code = m[2].trim();
    if (code) new vm.Script(code, { filename: `${relPath}#inline-${i}` });
  });
}

verificarHtmlInline("index.html");
verificarHtmlInline("caja/index.html");
verificarHtmlInline("delivery/index.html");
console.log("PASS (2/4): Scripts inline válidos en index.html, caja/index.html y delivery/index.html.");

// 3. Verificar orden exacto de carga del navegador en Caja (antes de definir LS/pedidos/tab/cfg)
const store = new Map();
const fakeStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: k => { store.delete(k); },
};

const sb = {
  console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
  Date, Math, Set, Map, RegExp, JSON, URL, URLSearchParams,
  location: { search: "", origin: "https://x.test", href: "https://x.test/caja/", pathname: "/caja/" },
  history: { replaceState() {} },
  Notification: { permission: "default" },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  localStorage: fakeStorage,
  matchMedia: () => ({ matches: false }),
  navigator: { userAgent: "CI-Verifier/1.0" },
  addEventListener() {}, removeEventListener() {},
  document: {
    readyState: "loading",
    hidden: false,
    head: { insertAdjacentHTML() {}, appendChild() {} },
    body: { insertAdjacentHTML() {}, appendChild() {}, classList: { toggle() {} } },
    documentElement: { classList: { add() {}, remove() {}, toggle() {} }, style: { setProperty() {} } },
    createElement: () => ({ textContent: "", style: {}, setAttribute() {}, appendChild() {} }),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  },
};
sb.window = sb;
sb.self = sb;
sb.globalThis = sb;
vm.createContext(sb);

const ordenCaja = [
  "caja/acceso.js",
  "caja/personal.js",
  "caja/gastos.js",
  "caja/deudas.js",
  "caja/facturar.js",
  "caja/pantallas.js",
  "caja/recibir.js",
  "caja/whatsapp.js",
  "menu.js",
];
for (const rel of ordenCaja) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), sb, { filename: rel });
}
assert(sb.PA_RECIBIR && typeof sb.PA_RECIBIR.descartar === "function", "PA_RECIBIR no se inicializó");
assert(sb.PA_WA && typeof sb.PA_WA.renderRecibir === "function", "PA_WA no se inicializó");
assert.strictEqual(typeof sb.PA_WA.chatAbierto, "function", "PA_WA.chatAbierto faltante");
assert.strictEqual(typeof sb.pGastosNomina, "function", "pGastosNomina no se inicializó");
assert.strictEqual(typeof sb.pDeudas, "function", "pDeudas no se inicializó");
assert.strictEqual(typeof sb.pVender, "function", "pVender no se inicializó");
assert.strictEqual(typeof sb.cuentasPorCobrarLista, "function", "cuentasPorCobrarLista no se inicializó");
assert.strictEqual(typeof sb.abrirVistaPorCobrar, "function", "abrirVistaPorCobrar no se inicializó");
console.log("PASS (3/4): Orden de carga de Caja limpio (PA_RECIBIR y PA_WA activos sin LS previo).");

// 4. Verificar coincidencia de versión entre caja/index.html <-> caja/sw.js y delivery/index.html <-> delivery/sw.js
const cajaHtml = fs.readFileSync(path.join(ROOT, "caja", "index.html"), "utf8");
const swJs = fs.readFileSync(path.join(ROOT, "caja", "sw.js"), "utf8");
const mVer = cajaHtml.match(/const APP_VERSION\s*=\s*"([^"]+)"/);
const mCache = swJs.match(/const CACHE\s*=\s*"([^"]+)"/);
assert(mVer && mCache, "No se encontró APP_VERSION o CACHE en Caja.");
assert.strictEqual(
  mCache[1],
  `caja-${mVer[1]}`,
  `Desfase de versión: caja/index.html tiene "${mVer[1]}" pero caja/sw.js tiene "${mCache[1]}"`
);
const dlvHtml = fs.readFileSync(path.join(ROOT, "delivery", "index.html"), "utf8");
const dlvSwJs = fs.readFileSync(path.join(ROOT, "delivery", "sw.js"), "utf8");
const mDlvVer = dlvHtml.match(/const DLV_VERSION\s*=\s*"([^"]+)"/);
const mDlvCache = dlvSwJs.match(/const CACHE\s*=\s*"([^"]+)"/);
assert(mDlvVer && mDlvCache, "No se encontró DLV_VERSION o CACHE en Delivery.");
assert.strictEqual(
  mDlvCache[1],
  `delivery-${mDlvVer[1]}`,
  `Desfase de versión: delivery/index.html tiene "${mDlvVer[1]}" pero delivery/sw.js tiene "${mDlvCache[1]}"`
);
console.log(`PASS (4/4): Versiones sincronizadas (${mVer[1]} === ${mCache[1]}, ${mDlvVer[1]} === ${mDlvCache[1]}).`);
