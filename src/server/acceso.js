/**
 * Quién puede usar la API.
 *
 * KORT corre en la PC del taller y se abre también desde tablets y otras PC
 * de la red. Hasta acá cualquiera en la LAN podía reemplazar la base entera
 * con `POST /api/respaldo`, volver a fábrica los materiales o borrar órdenes:
 * no había ningún control salvo en la telemetría.
 *
 * La regla, a propósito simple:
 *
 *   - **Esta PC** (IP de loopback Y nombre de host local) entra sin clave.
 *     Es el mostrador; pedir clave ahí sólo agrega un paso.
 *   - **Cualquier otro equipo** necesita la clave del taller una vez. A cambio
 *     recibe una cookie HttpOnly y SameSite=Strict que dura un año.
 *
 * ⚠️ El nombre de host importa tanto como la IP. Con DNS rebinding una página
 * cualquiera puede hacer que el navegador de esta misma PC le pegue a
 * 127.0.0.1 bajo un dominio ajeno: la IP es local pero el `Host` no. Mirar
 * sólo la IP le regalaría a esa página toda la base.
 *
 * ⚠️ `X-KORT-Operario` NO es identidad. Lo escribe el navegador y cualquiera
 * puede poner otro nombre. Sirve para la bitácora del taller ("quién dijo que
 * hizo esto"), no para controlar acceso. La clave es del taller, no de cada
 * persona.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const COOKIE_ACCESO = 'kort_acceso';
export const ARCHIVO_CLAVE = 'clave-taller.txt';

// Sin I, O, 0 ni 1: la clave se dicta en voz alta y se tipea en una tablet.
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const IPS_LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const HOSTS_LOCALES = new Set(['localhost', '127.0.0.1', '[::1]']);

/** `localhost:4321` → `localhost`; `[::1]:4321` → `[::1]`. */
export function nombreDeHost(host) {
  const h = String(host || '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

/**
 * ¿El pedido sale de esta misma PC y apunta a ella por su nombre local?
 * En Vercel nunca: ahí no hay "esta PC", y la IP que ve la función es la de
 * la infraestructura.
 */
export function esPedidoLocal({ ip, host, enVercel = false }) {
  if (enVercel) return false;
  return IPS_LOOPBACK.has(String(ip || '')) && HOSTS_LOCALES.has(nombreDeHost(host));
}

/** Diez caracteres en dos bloques: 50 bits, suficiente con el freno de intentos. */
export function generarClave() {
  const bytes = crypto.randomBytes(10);
  const c = Array.from(bytes, (b) => ALFABETO[b % ALFABETO.length]).join('');
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

/** Mayúsculas y sin espacios ni guiones: se tipea como venga. */
export function normalizarClave(s) {
  return String(s || '').toUpperCase().replace(/[\s-]+/g, '');
}

/**
 * La clave sale de `KORT_CLAVE` si está; si no, del archivo en la carpeta de
 * datos; si tampoco, se genera y se guarda. Generarla y no dejar la LAN
 * abierta es deliberado: una clave que nadie configuró igual protege, y se
 * muestra al arrancar para cargarla en las tablets.
 */
export function cargarClave(dirDatos, env = process.env) {
  if (normalizarClave(env.KORT_CLAVE)) return { clave: String(env.KORT_CLAVE).trim(), origen: 'entorno' };
  const archivo = path.join(dirDatos, ARCHIVO_CLAVE);
  try {
    const guardada = fs.readFileSync(archivo, 'utf8').trim();
    if (normalizarClave(guardada)) return { clave: guardada, origen: 'archivo', archivo };
  } catch { /* no existe todavía */ }
  const clave = generarClave();
  fs.mkdirSync(dirDatos, { recursive: true });
  fs.writeFileSync(archivo, clave + '\n', { mode: 0o600 });
  return { clave, origen: 'generada', archivo };
}

/** Lo que viaja en la cookie: un HMAC de la clave, nunca la clave. Cambiar
    la clave invalida todas las cookies sin tener que guardar sesiones. */
export function tokenDeAcceso(clave) {
  return crypto.createHmac('sha256', normalizarClave(clave)).update('kort-acceso-v1').digest('hex');
}

/** Comparación en tiempo constante, aunque los largos difieran. */
export function igualesSeguro(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? '')).digest();
  const hb = crypto.createHash('sha256').update(String(b ?? '')).digest();
  return crypto.timingSafeEqual(ha, hb) && String(a ?? '').length === String(b ?? '').length;
}

export function leerCookie(cabecera, nombre) {
  for (const parte of String(cabecera || '').split(';')) {
    const i = parte.indexOf('=');
    if (i < 0) continue;
    if (parte.slice(0, i).trim() === nombre) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

/**
 * Freno de intentos por IP: 10 fallidos en 10 minutos y se bloquea hasta que
 * pase la ventana. Con 50 bits de clave no hace falta más, y no se bloquea a
 * nadie para siempre por tipear mal.
 */
export function crearFreno({ maximo = 10, ventanaMs = 10 * 60_000, ahora = () => Date.now() } = {}) {
  const fallos = new Map();
  const vigente = (ip) => {
    const f = fallos.get(ip);
    if (f && ahora() - f.desde > ventanaMs) { fallos.delete(ip); return null; }
    return f || null;
  };
  return {
    bloqueado: (ip) => (vigente(ip)?.n || 0) >= maximo,
    fallo(ip) {
      const f = vigente(ip) || { n: 0, desde: ahora() };
      f.n += 1;
      fallos.set(ip, f);
    },
    exito: (ip) => fallos.delete(ip),
  };
}
