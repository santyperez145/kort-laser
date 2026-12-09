/**
 * Usuarios, roles y qué puede hacer cada uno.
 *
 * Hasta acá había una sola clave para todo el taller: quien la tenía podía
 * cambiar márgenes, restaurar un respaldo encima de la base o borrar órdenes.
 * Alcanza para un taller de tres personas; no alcanza para darle una tablet
 * al operario sin darle también la lista de precios, ni para vender KORT a
 * otro taller.
 *
 * Tres roles, a propósito pocos:
 *
 *   - **dueno**   todo, incluido usuarios, respaldo y valores de fábrica.
 *   - **oficina** cotizar, presupuestos, clientes, materiales, config
 *                 comercial, producción. No toca usuarios, respaldo ni
 *                 máquinas (sus costos horarios son la base de todo precio).
 *   - **operario** lee todo y escribe sólo lo del taller: clasificación de
 *                 piezas, calidad, tandas, chapas confirmadas, estado y
 *                 tiempo real de la OT, retazos y archivos de corte.
 *
 * ⚠️ El permiso se decide por MÉTODO + RUTA en el servidor, no en la
 * interfaz. Esconder un botón no protege nada: cualquiera puede mandar el
 * pedido a mano. Lo que no está en la tabla de operario se le niega: una ruta
 * nueva queda cerrada para el taller hasta que alguien decida abrirla.
 *
 * Este archivo no habla con la base: hash, tokens y reglas son funciones puras
 * que los tests prueban sin levantar nada.
 */

import crypto from 'node:crypto';

export const ROLES = ['dueno', 'oficina', 'operario'];
export const NOMBRE_ROL = { dueno: 'Dueño', oficina: 'Oficina', operario: 'Operario' };
export const COOKIE_SESION = 'kort_sesion';
/* Seis meses: una tablet del taller no puede pedir la contraseña cada semana,
   o el operario la termina pegando en la pared. Desactivar al usuario o
   cambiarle la contraseña corta sus sesiones en el acto. */
export const DURACION_SESION_MS = 180 * 24 * 3600_000;
export const CLAVE_MINIMA = 6;

/* ------------------------------------------------------------------ */
/* Contraseñas                                                          */
/* ------------------------------------------------------------------ */

/* scrypt viene con Node: nada que compilar en la PC del taller (ver la
   trampa de better-sqlite3 en CLAUDE.md). N=16384 tarda ~50 ms: imperceptible
   al entrar, caro para quien prueba millones. */
const SCRYPT = { N: 16384, r: 8, p: 1 };

export function hashClave(clave) {
  const sal = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(clave), sal, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${sal.toString('base64')}$${h.toString('base64')}`;
}

export function verificarClave(clave, guardado) {
  const partes = String(guardado || '').split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, N, r, p, sal, h] = partes;
  const esperado = Buffer.from(h, 'base64');
  let obtenido;
  try {
    obtenido = crypto.scryptSync(String(clave ?? ''), Buffer.from(sal, 'base64'), esperado.length,
      { N: Number(N), r: Number(r), p: Number(p) });
  } catch { return false; }
  return obtenido.length === esperado.length && crypto.timingSafeEqual(obtenido, esperado);
}

/** Un hash cualquiera para comparar cuando el usuario no existe: así tarda
    lo mismo y la respuesta no dice qué nombres de usuario son válidos. */
export const HASH_SEÑUELO = hashClave(crypto.randomBytes(12).toString('hex'));

/* ------------------------------------------------------------------ */
/* Sesiones                                                             */
/* ------------------------------------------------------------------ */

/** El token viaja en la cookie; en la base se guarda sólo su SHA-256. Quien
    se lleve una copia de kort.db no se lleva sesiones abiertas. */
export function nuevoToken() {
  return crypto.randomBytes(32).toString('base64url');
}
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

/* ------------------------------------------------------------------ */
/* Validación de datos de usuario                                       */
/* ------------------------------------------------------------------ */

/** Nombre de usuario: minúsculas, sin espacios. Se tipea en una tablet. */
export function normalizarUsuario(s) {
  return String(s || '').trim().toLowerCase();
}
export const USUARIO_VALIDO = /^[a-z0-9][a-z0-9._-]{1,39}$/;

export function problemaDeClave(clave) {
  const c = String(clave ?? '');
  if (c.length < CLAVE_MINIMA) return `La contraseña tiene que tener al menos ${CLAVE_MINIMA} caracteres.`;
  if (c.length > 200) return 'La contraseña es demasiado larga.';
  return null;
}

/* ------------------------------------------------------------------ */
/* Permisos                                                             */
/* ------------------------------------------------------------------ */

/*
 * Escrituras permitidas al operario. Todo lo demás que escriba, se niega.
 * Cada línea es algo que pasa al pie de la máquina, no en la oficina.
 */
const ESCRITURAS_OPERARIO = [
  ['PUT', /^\/ordenes\/[^/]+\/taller$/],    // clasificar piezas, confirmar chapa
  ['PUT', /^\/ordenes\/[^/]+\/calidad$/],   // mediciones y no conformidades
  ['PUT', /^\/ordenes\/[^/]+$/],            // estado y tiempo real de la OT
  ['POST', /^\/tandas$/],
  ['PUT', /^\/tandas\/[^/]+\/chapa$/],
  ['DELETE', /^\/tandas\/[^/]+$/],
  ['PUT', /^\/retazos$/],                   // alta de retazos en el stock
  ['POST', /^\/archivos$/],                 // DXF y hojas de taller generados
  ['PUT', /^\/sesion\/clave$/],             // su propia contraseña
];

/* Sólo el dueño: lo que cambia quién entra, reemplaza la base entera o
   mueve el costo horario sobre el que se calcula todo precio. */
const SOLO_DUENO = [
  ['*', /^\/usuarios(\/|$)/],
  ['GET', /^\/respaldo$/],                  // la base entera, costos incluidos
  ['POST', /^\/respaldo$/],
  ['POST', /^\/restaurar$/],
  ['PUT', /^\/maquinas$/],
  ['PUT', /^\/seguridad$/],
];

const coincide = (reglas, metodo, ruta) => reglas.some(([m, re]) => (m === '*' || m === metodo) && re.test(ruta));

/**
 * ¿Puede este rol hacer este pedido? `ruta` es relativa a `/api`.
 * Devuelve `null` si puede, o el motivo si no.
 */
export function motivoDenegado(rol, metodo, ruta) {
  const m = String(metodo || 'GET').toUpperCase();
  const r = String(ruta || '/').replace(/\/+$/, '') || '/';
  if (!ROLES.includes(rol)) return 'Rol desconocido.';
  if (rol === 'dueno') return null;
  if (coincide(SOLO_DUENO, m, r)) return 'Esto lo puede hacer sólo el dueño.';
  if (m === 'GET' || m === 'HEAD') return null;
  if (rol === 'oficina') return null;
  if (coincide(ESCRITURAS_OPERARIO, m, r)) return null;
  return 'Con un usuario de operario no se puede cambiar esto. Pedíselo a la oficina.';
}

/** Lo que la interfaz necesita saber para no ofrecer lo que el servidor va a negar. */
export function capacidades(rol) {
  const puede = (metodo, ruta) => motivoDenegado(rol, metodo, ruta) === null;
  return {
    usuarios: puede('GET', '/usuarios'),
    respaldo: puede('POST', '/respaldo'),
    maquinas: puede('PUT', '/maquinas'),
    config: puede('PUT', '/config'),
    materiales: puede('PUT', '/materiales'),
    cotizar: puede('POST', '/presupuestos'),
    taller: puede('PUT', '/ordenes/x/taller'),
  };
}

/** Lo que sale de la base hacia el navegador: nunca el hash. */
export function usuarioPublico(u) {
  if (!u) return null;
  return {
    id: u.id,
    usuario: u.usuario,
    nombre: u.nombre,
    rol: u.rol,
    activo: Boolean(u.activo),
    tallerId: u.taller_id,
    creado: u.creado,
    ultimoIngreso: u.ultimo_ingreso || null,
  };
}
