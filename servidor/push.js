// Envío de Web Push (RFC 8291 y 8292) para avisar al teléfono del repartidor
// sin librerías externas, usando WebCrypto nativo de Node.js.
"use strict";

const { webcrypto } = require("node:crypto");
const subtle = webcrypto.subtle;

const enc = new TextEncoder();
const VAPID_PUBLICA_DEFECTO = "BAy4t5Pa9p1yOlG-TMs-qkQDVF5nd8nFvvOwSFFMf5yZmszIIIjSu1km2qgfcYwd0YP3Onni4ub0_NWPxNvkWLw";
const PUSH_HOST_OK = /^([a-z0-9-]+\.)*(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com|push\.samsungosp\.com)$/i;

const b64u = (b) => Buffer.from(b).toString("base64url");
const deB64u = (s) => new Uint8Array(Buffer.from(String(s || ""), "base64url"));

function unir(...partes) {
  const out = new Uint8Array(partes.reduce((a, p) => a + p.length, 0));
  let i = 0;
  for (const p of partes) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

async function hmac(clave, datos) {
  const k = await subtle.importKey("raw", clave, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, datos));
}

function endpointSeguro(raw) {
  try {
    const u = new URL(String(raw || ""));
    return u.protocol === "https:" && !u.username && !u.password && !u.port && PUSH_HOST_OK.test(u.hostname);
  } catch {
    return false;
  }
}

async function vapidHeader(endpoint, publica, privada, contacto) {
  const pub = deB64u(publica);
  const jwk = { kty: "EC", crv: "P-256", d: privada, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  const k = await subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const cab = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const dat = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contacto })));
  const firma = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, enc.encode(`${cab}.${dat}`));
  return `vapid t=${cab}.${dat}.${b64u(firma)}, k=${publica}`;
}

async function cifrarPayload(sub, texto) {
  const uaPub = deB64u(sub.keys.p256dh);
  const auth = deB64u(sub.keys.auth);
  const par = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await subtle.exportKey("raw", par.publicKey));
  const uaKey = await subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const compartido = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: uaKey }, par.privateKey, 256));
  const prkKey = await hmac(auth, compartido);
  const ikm = (await hmac(prkKey, unir(enc.encode("WebPush: info\0"), uaPub, asPub, new Uint8Array([1])))).slice(0, 32);
  const sal = webcrypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(sal, ikm);
  const cek = (await hmac(prk, unir(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, unir(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const k = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cifrado = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, unir(enc.encode(texto), new Uint8Array([2]))));
  return unir(sal, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, cifrado);
}

async function enviarPush(sub, datos, env) {
  const cuerpo = await cifrarPayload(sub, JSON.stringify(datos));
  return fetch(sub.endpoint, {
    method: "POST",
    headers: {
      authorization: await vapidHeader(sub.endpoint, env.publica, env.privada, env.contacto),
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "120",
      urgency: "high",
    },
    body: cuerpo,
    signal: AbortSignal.timeout(10000),
  });
}

let drenando = false;
let drenarPendiente = false;
async function drenarColaPush(pool) {
  if (drenando) {
    drenarPendiente = true;
    return;
  }
  const privada = (process.env.VAPID_PRIVADA || "").trim();
  const publica = (process.env.VAPID_PUBLICA || VAPID_PUBLICA_DEFECTO).trim();
  const contacto = (process.env.VAPID_CONTACTO || "mailto:avisos@piramide.com.ve").trim();
  if (!privada) return;

  drenando = true;
  try {
    do {
      drenarPendiente = false;
      const { rows } = await pool.query(
        "delete from public.dlv_avisos_cola where id in (select id from public.dlv_avisos_cola order by id limit 25) returning *"
      );
      if (rows.length === 25) drenarPendiente = true;
      for (const a of rows) {
        const sub = a.sub;
        if (!sub || !endpointSeguro(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) continue;
        let res = null;
        let errUlt = null;
        for (let intento = 0; intento < 2; intento++) {
          try {
            res = await enviarPush(sub, { titulo: a.titulo, cuerpo: a.cuerpo, tag: a.etiqueta }, { publica, privada, contacto });
            errUlt = null;
            if (res.status < 500 && res.status !== 429) break;
          } catch (err) {
            errUlt = err;
            res = null;
          }
          if (intento === 0) await new Promise((r) => setTimeout(r, 1500));
        }
        if (res && (res.status === 404 || res.status === 410)) {
          await pool.query("update public.repartidores set push = null where email = $1 and push->>'endpoint' = $2", [a.para, sub.endpoint]).catch(() => {});
        } else if (res && !res.ok) {
          console.warn("[push] fallo envío:", res.status, a.etiqueta);
        } else if (errUlt) {
          console.warn("[push] error de red:", errUlt.message || errUlt, a.etiqueta);
        }
      }
    } while (drenarPendiente);
  } finally {
    drenando = false;
  }
}

module.exports = { drenarColaPush, enviarPush, endpointSeguro, VAPID_PUBLICA_DEFECTO };
