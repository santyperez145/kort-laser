/**
 * KORT - Servidor
 *
 * Express + Helmet + Zod. Sirve el bundle de React (`web-dist/`), expone la
 * API REST de datos y guarda los archivos generados (PDF, DXF) en `salidas/`,
 * ordenados por presupuesto, para que el taller los encuentre sin abrir el
 * sistema.
 *
 * Arranque:  npm start        (compila el front si hace falta y levanta)
 *            node server.js   (levanta con lo que ya esté compilado)
 *            o doble clic en INICIAR.bat
 *
 * Nota de diseño: el cálculo NO pasa por acá. `src/core/` corre en el
 * navegador para que el cotizador responda mientras se escribe; el servidor
 * sólo persiste, sirve y valida la forma de lo que entra.
 */

import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fileURLToPath } from 'node:url';
import { DB, fusionarProfundo, nuevoId } from './src/server/db.js';
import {
  asignacionesRetazoDeItems,
  consumirRetazos,
  liberarRetazos,
  normalizarRetazo,
  reservarRetazos,
} from './src/core/retazos.js';
import { MOTIVOS_PERDIDA } from './src/core/seguimiento.js';
import { normalizarMuestra, resumirTelemetria, serieTelemetria, recorridoCabezal } from './src/core/telemetria.js';
import { actividadMaquina } from './src/core/actividad-maquina.js';
import { aplicarEventoTaller } from './src/core/produccion.js';
import { validarTanda, confirmarChapaTanda, consumoTandaDeOrden, puedeDeshacerTanda, tandasActivas } from './src/core/tandas.js';
import { aplicarEventoCalidad } from './src/core/calidad.js';
import {
  COOKIE_ACCESO, cargarClave, crearFreno, esPedidoLocal, igualesSeguro, leerCookie,
  normalizarClave, tokenDeAcceso,
} from './src/server/acceso.js';
import {
  COOKIE_SESION, DURACION_SESION_MS, HASH_SEÑUELO, ROLES, USUARIO_VALIDO, capacidades, hashClave, hashToken,
  motivoDenegado, normalizarUsuario, nuevoToken, problemaDeClave, usuarioPublico, verificarClave,
} from './src/server/usuarios.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUERTO = Number(process.env.PORT) || 4321;
const RAIZ = __dirname;
const EN_VERCEL = process.env.VERCEL === '1';
const DIR_DATOS = EN_VERCEL ? path.join('/tmp', 'kort-data') : (process.env.KORT_DATA_DIR || path.join(RAIZ, 'data'));
const DIR_SALIDAS = EN_VERCEL ? path.join('/tmp', 'kort-salidas') : (process.env.KORT_SALIDAS_DIR || path.join(RAIZ, 'salidas'));
const DIR_WEB = path.join(RAIZ, 'web-dist');
/* En Vercel la base vive en /tmp, que se borra cada vez que la plataforma
   recicla la función: un presupuesto guardado ahí desaparece sin aviso. Por
   eso las escrituras se rechazan salvo que alguien lo habilite a sabiendas
   (una demo con datos de prueba). Guardar "a medias" es peor que no guardar. */
const ESCRITURA_EFIMERA_PERMITIDA = EN_VERCEL && process.env.KORT_PERMITIR_EFIMERO === '1';

const db = new DB(DIR_DATOS);
const ACCESO = cargarClave(DIR_DATOS);
const TOKEN_ACCESO = tokenDeAcceso(ACCESO.clave);
/* Quién hace el pedido en curso, para que la bitácora guarde el usuario_id
   sin tener que pasarlo por cada una de las cien llamadas a la base. */
const contextoPedido = new AsyncLocalStorage();
db.usuarioActual = () => contextoPedido.getStore()?.usuarioId || null;
const frenoClave = crearFreno();
db.limpiarTelemetria(new Date(Date.now() - 180 * 86400000).toISOString());
fs.mkdirSync(DIR_SALIDAS, { recursive: true });

const hayBundle = fs.existsSync(path.join(DIR_WEB, 'index.html'));

/* ------------------------------------------------------------------ */
/* Esquemas                                                            */
/*                                                                     */
/* Los documentos del taller (materiales, config, presupuestos) son     */
/* JSON libre a propósito: el motor de cálculo evoluciona más rápido    */
/* que cualquier esquema que escribamos acá, y una validación estricta  */
/* rompería presupuestos guardados con una versión anterior. Lo que sí  */
/* se valida es todo lo que toca el disco o construye una ruta.         */
/* ------------------------------------------------------------------ */

const COLECCIONES = ['clientes', 'presupuestos', 'ordenes', 'piezas'];
const DOCUMENTOS = ['config', 'materiales', 'maquinas', 'retazos'];

const esquemaArchivo = z.object({
  nombre: z.string().min(1).max(180).default('archivo.bin'),
  carpeta: z.string().max(120).default(''),
  // 8 MiB binarios ≈ 10,7 MiB base64. El límite evita que una foto enorme
  // bloquee la PC del taller al parsear JSON, sin guardar la imagen en SQLite.
  base64: z.string().max(11_200_000).optional(),
  texto: z.string().optional(),
});

const esquemaRestaurar = z.object({
  tabla: z.enum(['materiales', 'maquinas', 'config']),
});

const esquemaRespaldo = z.record(z.string(), z.unknown());

const esquemaTanda = z.object({
  miembros: z.array(z.object({ ordenId: z.string().min(1).max(80), programaId: z.string().min(1).max(200) })).min(2).max(40),
  layout: z.array(z.record(z.string(), z.unknown())).min(1).max(200),
});

const esquemaAprobar = z.object({
  presupuestoId: z.string().min(1),
});

/* `z.coerce.number()` hace `Number('')`, que es 0: un campo vacío del puente
   entraba como cero de máquina antes de llegar al núcleo. Vacío es "no sé". */
const lecturaOpcional = (esquema) => z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
  esquema.nullable().optional(),
);

const esquemaTelemetria = z.object({
  id: z.string().min(1).max(80).optional(),
  maquinaId: z.string().min(1).max(80).optional(),
  fecha: z.string().datetime().optional(),
  estado: z.enum(['apagada', 'inactiva', 'preparando', 'produciendo', 'pausada', 'alarma']),
  modo: z.string().max(60).optional(),
  programa: z.string().max(180).optional(),
  ordenId: z.string().max(80).optional(),
  progreso: lecturaOpcional(z.coerce.number().min(0).max(100)),
  potenciaPct: lecturaOpcional(z.coerce.number().min(0).max(100)),
  velocidadMMMin: lecturaOpcional(z.coerce.number().min(0).max(200000)),
  gas: z.string().max(16).optional(),
  alarma: z.string().max(500).optional(),
  piezasBuenas: lecturaOpcional(z.coerce.number().int().nonnegative()),
  piezasRechazadas: lecturaOpcional(z.coerce.number().int().nonnegative()),
  fuente: z.string().max(60).optional(),
  /* Posición y fuente van como bloques opcionales: el CNC y la fuente láser
     son dos equipos distintos y pueden estar conectados uno sí y otro no.
     `nullable` porque la pasarela informa explícitamente "no lo sé", que es
     distinto de cero. */
  posicion: z.object({
    x: lecturaOpcional(z.coerce.number().finite()),
    y: lecturaOpcional(z.coerce.number().finite()),
    z: lecturaOpcional(z.coerce.number().finite()),
  }).nullable().optional(),
  laser: z.object({
    potenciaW: lecturaOpcional(z.coerce.number().finite().nonnegative()),
    tempC: lecturaOpcional(z.coerce.number().finite()),
    horasEncendida: lecturaOpcional(z.coerce.number().finite().nonnegative()),
    horasEmitiendo: lecturaOpcional(z.coerce.number().finite().nonnegative()),
    alarma: z.string().max(200).nullable().optional(),
  }).nullable().optional(),
});

const esquemaEntero = (def, max) =>
  z.coerce.number().int().positive().max(max).catch(def).default(def);

/** Convierte un fallo de Zod en un 400 legible en vez de un 500 opaco. */
function validar(esquema, valor) {
  const r = esquema.safeParse(valor);
  if (!r.success) {
    const detalle = r.error.issues.map((i) => `${i.path.join('.') || 'cuerpo'}: ${i.message}`).join('; ');
    const e = new Error('Datos inválidos — ' + detalle);
    e.status = 400;
    throw e;
  }
  return r.data;
}

/**
 * Nombre de archivo seguro. Se hace en dos pasos porque `..` sobrevive a un
 * reemplazo de caracteres: primero se sacan los separadores y los puntos
 * dobles, después se filtra el resto.
 */
function nombreSeguro(s) {
  return String(s)
    .replace(/[\\/]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/[^\w.\-áéíóúñÁÉÍÓÚÑ ]/g, '_')
    .slice(0, 180);
}

function operarioSeguro(s) {
  const limpio = String(s || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return limpio || null;
}

/* ------------------------------------------------------------------ */
/* Aplicación                                                          */
/* ------------------------------------------------------------------ */

const app = express();
app.disable('x-powered-by');

/**
 * CSP sin `unsafe-inline` para scripts.
 *
 * No hay ningún script inline en la aplicación: el arranque del tema vive en
 * `/tema.js`, servido desde acá. Se intentó primero autorizarlo por hash y no
 * vale la pena — un hash mal calculado deja la página muda, y para saber por
 * qué hay que leer la consola.
 *
 * `style-src` sí necesita 'unsafe-inline': Radix, Recharts y Konva escriben
 * estilos en el elemento, y para eso no existe el equivalente del hash.
 */
const directivasBase = {
  defaultSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  // Los visores 2D y las miniaturas del PDF salen de canvas como data:
  imgSrc: ["'self'", 'data:', 'blob:'],
  fontSrc: ["'self'", 'data:'],
  workerSrc: ["'self'", 'blob:'],
  objectSrc: ["'none'"],
  // Sin CDN: nada sale de esta máquina. El taller puede estar sin internet.
  connectSrc: ["'self'"],
  upgradeInsecureRequests: null,
};

const cspEstricta = helmet.contentSecurityPolicy({
  useDefaults: true,
  directives: { ...directivasBase, scriptSrc: ["'self'"] },
});

/* La única excepción, y acotada a un archivo: el trabajador que lee STEP.
   occt-import-js (Open CASCADE en wasm) arma funciones con `new Function`, y
   eso pide 'unsafe-eval'. Un trabajador toma la CSP de SU propia respuesta,
   no la de la página: así el permiso queda en un contexto sin DOM, sin la
   pantalla del cotizador, y la página sigue sin eval. Todo lo demás igual:
   nada fuera de esta máquina (connect-src 'self'). */
const ES_TRABAJADOR_STEP = /^step-trabajador-[\w-]+\.js$/;
const CSP_TRABAJADOR_STEP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'",
  "connect-src 'self'",
  "object-src 'none'",
].join('; ');

/* Una sola política para la página, sin excepciones. La que se afloja para `unsafe-inline`
   desapareció con la interfaz anterior: ya no hay ningún script inline que
   autorizar. */
app.use(cspEstricta);

app.use(
  helmet({
    contentSecurityPolicy: false, // ya la puso el middleware de arriba
    // El sistema se sirve por HTTP en la red del taller: HSTS lo dejaría
    // inaccesible desde cualquier navegador que lo haya visitado una vez.
    hsts: false,
    crossOriginEmbedderPolicy: false,
  })
);

app.use(compression());
app.use(express.json({ limit: '60mb' }));
app.use((req, _res, siguiente) => {
  req.esLocal = esPedidoLocal({ ip: req.socket.remoteAddress, host: req.get('host'), enVercel: EN_VERCEL });
  // Con una sesión de usuario, firma el usuario y el encabezado se ignora.
  const token = leerCookie(req.get('cookie'), COOKIE_SESION);
  req.tokenHash = token ? hashToken(token) : null;
  req.usuario = req.tokenHash ? db.sesion(req.tokenHash) : null;
  // Sin sesión: etiqueta declarada por el navegador, NO identidad (ver src/server/acceso.js).
  req.operario = req.usuario ? req.usuario.nombre : operarioSeguro(req.get('x-kort-operario'));
  contextoPedido.run({ usuarioId: req.usuario?.id || null }, siguiente);
});

function seguridad() {
  return { loginEnEstaPC: false, ...(db.leerCrudo('seguridad') || {}) };
}

/**
 * Quién es y con qué rol, o null si no entra. Las reglas, en orden:
 *
 *   1. Una sesión de usuario manda siempre, también en esta PC: así el dueño
 *      puede probar cómo ve la pantalla un operario.
 *   2. Esta PC sin sesión entra como dueño, como hasta ahora — salvo que el
 *      dueño haya pedido usuario también acá. Ese pedido se ignora si no queda
 *      ningún dueño activo: sería dejar el taller sin nadie que administre.
 *   3. La clave del taller: mientras no hay usuarios, da acceso completo
 *      (exactamente lo de antes). Desde que hay al menos uno, la tablet
 *      compartida queda como OPERARIO: sigue andando al pie de la máquina,
 *      pero los precios y la configuración piden un usuario con nombre.
 */
function identidad(req) {
  if (req.usuario) return { rol: req.usuario.rol, origen: 'usuario' };
  if (req.esLocal && !(seguridad().loginEnEstaPC && db.cantidadDuenosActivos() > 0)) {
    return { rol: 'dueno', origen: 'local' };
  }
  const cookie = leerCookie(req.get('cookie'), COOKIE_ACCESO);
  if (cookie && igualesSeguro(cookie, TOKEN_ACCESO)) {
    return { rol: db.hayUsuarios() ? 'operario' : 'dueno', origen: 'clave' };
  }
  return null;
}

function tieneAcceso(req) {
  return identidad(req) !== null;
}

/** Corta todo lo que no sea esta PC, un usuario o un equipo con la clave del taller. */
function exigirAcceso(req, res, siguiente) {
  const id = identidad(req);
  if (id) { req.rol = id.rol; req.origen = id.origen; return siguiente(); }
  res.status(401).json({ error: 'Este equipo necesita la clave del taller o un usuario.', codigo: 'clave-requerida' });
}

function cookieSegura(req) {
  return EN_VERCEL || req.secure ? '; Secure' : '';
}

/* ---------------- API ---------------- */

const api = express.Router();

// --- Acceso. Va antes del control: es la puerta para entrar.
api.get('/acceso', (req, res) => {
  const id = identidad(req);
  res.json({
    autorizado: id !== null,
    local: req.esLocal,
    escrituraEfimera: EN_VERCEL && !ESCRITURA_EFIMERA_PERMITIDA,
    hayUsuarios: db.hayUsuarios(),
    rol: id?.rol || null,
    origen: id?.origen || null,
    usuario: usuarioPublico(req.usuario),
    capacidades: id ? capacidades(id.rol) : null,
    loginEnEstaPC: seguridad().loginEnEstaPC,
  });
});

api.post('/acceso', (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (frenoClave.bloqueado(ip)) {
    return res.status(429).json({ error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' });
  }
  const { clave } = validar(z.object({ clave: z.string().max(100) }), req.body);
  if (!igualesSeguro(normalizarClave(clave), normalizarClave(ACCESO.clave))) {
    frenoClave.fallo(ip);
    return res.status(401).json({ error: 'La clave no es correcta.', codigo: 'clave-incorrecta' });
  }
  frenoClave.exito(ip);
  res.setHeader('Set-Cookie',
    `${COOKIE_ACCESO}=${TOKEN_ACCESO}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000${cookieSegura(req)}`);
  res.json({ ok: true });
});

// --- Ingreso con usuario. Comparte el freno con la clave del taller: probar
// contraseñas acá no puede ser un atajo para saltear el límite de allá.
api.post('/sesion', (req, res) => {
  const ip = String(req.socket.remoteAddress || '');
  if (frenoClave.bloqueado(ip)) {
    return res.status(429).json({ error: 'Demasiados intentos. Esperá unos minutos y probá de nuevo.' });
  }
  const datos = validar(z.object({ usuario: z.string().max(60), clave: z.string().max(200) }), req.body);
  const u = db.usuarioPorNombre(normalizarUsuario(datos.usuario));
  // Se verifica igual contra un hash señuelo: tardar distinto diría qué usuarios existen.
  const valida = verificarClave(datos.clave, u?.hash || HASH_SEÑUELO) && u && u.activo;
  if (!valida) {
    frenoClave.fallo(ip);
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos.', codigo: 'ingreso-incorrecto' });
  }
  frenoClave.exito(ip);
  const token = nuevoToken();
  db.crearSesion(hashToken(token), u.id, DURACION_SESION_MS, req.get('user-agent'));
  contextoPedido.run({ usuarioId: u.id }, () => db.log('ingreso', 'usuarios', u.id, null, u.nombre));
  res.setHeader('Set-Cookie',
    `${COOKIE_SESION}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(DURACION_SESION_MS / 1000)}${cookieSegura(req)}`);
  res.json({ ok: true, usuario: usuarioPublico(u) });
});

api.delete('/sesion', (req, res) => {
  if (req.tokenHash) db.cerrarSesion(req.tokenHash);
  res.setHeader('Set-Cookie', `${COOKIE_SESION}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${cookieSegura(req)}`);
  res.json({ ok: true });
});

// La telemetría tiene su propio control por token de máquina (más abajo): el
// puente no es un navegador y no maneja cookies.
api.use((req, res, siguiente) => {
  if (req.method === 'POST' && (req.path === '/telemetria' || req.path === '/telemetria/lote')) return siguiente();
  return exigirAcceso(req, res, siguiente);
});

// Qué puede hacer cada rol: se decide acá, por método y ruta, y no en la
// interfaz. Ver src/server/usuarios.js.
api.use((req, res, siguiente) => {
  if (!req.rol) return siguiente(); // telemetría: tiene su propio control
  const motivo = motivoDenegado(req.rol, req.method, req.path);
  if (!motivo) return siguiente();
  res.status(403).json({ error: motivo, codigo: 'sin-permiso' });
});

api.use((req, res, siguiente) => {
  if (!EN_VERCEL || ESCRITURA_EFIMERA_PERMITIDA || req.method === 'GET' || req.method === 'HEAD') return siguiente();
  res.status(503).json({
    error: 'Este despliegue no guarda datos: en Vercel la base vive en /tmp y se borra sola. ' +
      'Usá KORT en la PC del taller, o configurá una base persistente antes de cargar datos reales.',
    codigo: 'almacenamiento-efimero',
  });
});

/* ---------------- Usuarios (sólo el dueño; ver usuarios.js) ---------------- */

const esquemaUsuarioNuevo = z.object({
  usuario: z.string().max(60),
  nombre: z.string().trim().min(1).max(60),
  rol: z.enum(ROLES),
  clave: z.string().max(200),
});
const esquemaUsuarioCambio = z.object({
  nombre: z.string().trim().min(1).max(60).optional(),
  rol: z.enum(ROLES).optional(),
  activo: z.boolean().optional(),
  clave: z.string().max(200).optional(),
});

function listaUsuarios() {
  const abiertas = db.sesionesAbiertas();
  return db.usuarios().map((u) => ({ ...usuarioPublico(u), sesiones: abiertas[u.id] || 0 }));
}

api.get('/usuarios', (_req, res) => res.json(listaUsuarios()));

api.post('/usuarios', (req, res) => {
  const d = validar(esquemaUsuarioNuevo, req.body);
  const usuario = normalizarUsuario(d.usuario);
  if (!USUARIO_VALIDO.test(usuario)) {
    return res.status(400).json({ error: 'El usuario va en minúsculas, sin espacios: letras, números, punto o guion (2 a 40).' });
  }
  const problema = problemaDeClave(d.clave);
  if (problema) return res.status(400).json({ error: problema });
  // El primero tiene que ser dueño: si fuera operario, al crearlo la clave
  // del taller pasaría a operario y no quedaría nadie que pueda administrar
  // desde otro equipo.
  if (!db.hayUsuarios() && d.rol !== 'dueno') {
    return res.status(400).json({ error: 'El primer usuario tiene que ser el dueño.' });
  }
  if (db.usuarioPorNombre(usuario)) return res.status(409).json({ error: `Ya existe el usuario ${usuario}.` });
  const u = db.crearUsuario({ usuario, nombre: d.nombre, rol: d.rol, hash: hashClave(d.clave) }, req.operario);
  res.status(201).json(usuarioPublico(u));
});

api.put('/usuarios/:id', (req, res) => {
  const actual = db.usuarioPorId(req.params.id);
  if (!actual) return res.status(404).json({ error: 'No existe ese usuario.' });
  const d = validar(esquemaUsuarioCambio, req.body);
  const cambios = {};
  if (d.nombre !== undefined) cambios.nombre = d.nombre;
  if (d.rol !== undefined) cambios.rol = d.rol;
  if (d.activo !== undefined) cambios.activo = d.activo;
  if (d.clave !== undefined) {
    const problema = problemaDeClave(d.clave);
    if (problema) return res.status(400).json({ error: problema });
    cambios.hash = hashClave(d.clave);
  }
  const dejaDeSerDuenoActivo = actual.rol === 'dueno' && actual.activo
    && ((cambios.rol && cambios.rol !== 'dueno') || cambios.activo === false);
  if (dejaDeSerDuenoActivo && db.cantidadDuenosActivos() <= 1) {
    return res.status(409).json({ error: 'Tiene que quedar al menos un dueño activo. Creá otro dueño antes.' });
  }
  const propio = req.usuario?.id === actual.id ? req.tokenHash : null;
  res.json(usuarioPublico(db.actualizarUsuario(actual.id, cambios, req.operario, propio)));
});

// Cada uno cambia su propia contraseña, sabiendo la actual.
api.put('/sesion/clave', (req, res) => {
  if (!req.usuario) return res.status(400).json({ error: 'Entraste sin usuario: no hay contraseña propia que cambiar.' });
  const d = validar(z.object({ actual: z.string().max(200), nueva: z.string().max(200) }), req.body);
  if (!verificarClave(d.actual, req.usuario.hash)) return res.status(401).json({ error: 'La contraseña actual no es correcta.' });
  const problema = problemaDeClave(d.nueva);
  if (problema) return res.status(400).json({ error: problema });
  db.actualizarUsuario(req.usuario.id, { hash: hashClave(d.nueva) }, req.operario, req.tokenHash);
  res.json({ ok: true });
});

api.get('/seguridad', (_req, res) => res.json(seguridad()));

api.put('/seguridad', (req, res) => {
  const d = validar(z.object({ loginEnEstaPC: z.boolean() }), req.body);
  // Prenderlo sin estar adentro con un usuario dueño dejaría esta PC afuera
  // en el próximo pedido, sin nadie que sepa una contraseña.
  if (d.loginEnEstaPC && !(req.usuario && req.usuario.rol === 'dueno')) {
    return res.status(409).json({ error: 'Para pedir usuario también en esta PC, primero entrá con tu usuario de dueño.' });
  }
  res.json(db.escribir('seguridad', { ...seguridad(), ...d }, req.operario));
});

function validarEdicionRetazos(lista) {
  const normalizados = lista.map(normalizarRetazo);
  const ids = new Set();
  const actuales = new Map((db.leer('retazos') || []).map((r) => [r.id, normalizarRetazo(r)]));
  const errores = [];
  const reservadas = (r) => r.reservas.reduce((total, x) => total + x.cantidad, 0);

  for (const r of normalizados) {
    if (!r.id) errores.push('Hay un retazo sin id.');
    if (ids.has(r.id)) errores.push(`El id de retazo ${r.id} está repetido.`);
    ids.add(r.id);
    if (reservadas(r) > r.cantidad) errores.push(`El retazo ${r.id} tiene más unidades reservadas que físicas.`);
    if (r.estado === 'descartado' && r.reservas.length) errores.push(`El retazo ${r.id} no puede descartarse mientras una OT lo reserva.`);

    const anterior = actuales.get(r.id);
    if (!anterior?.reservas.length) continue;
    const nuevasPorOrden = new Map(r.reservas.map((x) => [x.ordenId, x.cantidad]));
    for (const reserva of anterior.reservas) {
      if ((nuevasPorOrden.get(reserva.ordenId) || 0) < reserva.cantidad) {
        errores.push(`No se puede quitar la reserva de la orden ${reserva.ordenId} desde Stock.`);
      }
    }
    if (r.materialId !== anterior.materialId || r.espesor !== anterior.espesor || r.w !== anterior.w || r.h !== anterior.h
      || JSON.stringify(r.recorte) !== JSON.stringify(anterior.recorte) || JSON.stringify(r.contorno) !== JSON.stringify(anterior.contorno)) {
      errores.push(`No se pueden cambiar medidas o material del retazo ${r.id} mientras está reservado.`);
    }
  }
  for (const anterior of actuales.values()) {
    if (anterior.reservas.length && !ids.has(anterior.id)) errores.push(`No se puede borrar el retazo ${anterior.id} mientras está reservado.`);
  }
  return errores.length ? { ok: false, motivo: errores.join(' ') } : { ok: true };
}

// --- Documentos únicos (config, materiales, máquinas)
api.get('/:recurso', (req, res, siguiente) => {
  const { recurso } = req.params;
  if (!DOCUMENTOS.includes(recurso)) return siguiente();
  res.json(db.leer(recurso));
});

/**
 * Guardado de los documentos de configuración.
 *
 * ⚠️ Acá había una bomba: el PUT reemplazaba el documento entero por lo que
 * viniera en el cuerpo. Un cliente que mandara sólo `{comercial:{margen:50}}`
 * **borraba la empresa, la producción y la estructura de costos**, y el
 * sistema seguía andando con los valores de fábrica como si nada. Se pierde
 * la calibración del taller sin un solo mensaje de error.
 *
 * Ahora se fusiona sobre lo que ya estaba y, en las listas, se valida que
 * tengan forma de lista antes de pisar nada.
 */
api.put('/:recurso', (req, res, siguiente) => {
  const { recurso } = req.params;
  if (!DOCUMENTOS.includes(recurso)) return siguiente();
  const cuerpo = req.body;

  if (recurso === 'materiales' || recurso === 'maquinas' || recurso === 'retazos') {
    if (!Array.isArray(cuerpo) || (recurso !== 'retazos' && cuerpo.length === 0)) {
      return res.status(400).json({
        error: `${recurso} tiene que ser una lista con al menos un elemento. No se guardó nada.`,
      });
    }
    const sinId = cuerpo.filter((x) => !x || typeof x !== 'object' || !x.id);
    if (sinId.length) {
      return res.status(400).json({ error: `Hay ${sinId.length} ${recurso} sin id. No se guardó nada.` });
    }
    if (recurso === 'retazos') {
      const control = validarEdicionRetazos(cuerpo);
      if (!control.ok) return res.status(409).json({ error: control.motivo });
    }
    if (recurso === 'materiales') {
      const sinProcesos = cuerpo.filter((m) => !m.procesos || !Object.keys(m.procesos).length);
      if (sinProcesos.length) {
        return res.status(400).json({
          error: `Estos materiales no tienen tablas de corte por gas: ${sinProcesos.map((m) => m.id).join(', ')}. `
            + 'Guardarlos dejaría al cotizador sin poder calcular. No se guardó nada.',
        });
      }
    }
    return res.json(db.escribir(recurso, cuerpo, req.operario));
  }

  // config: se fusiona sobre lo guardado, nunca se reemplaza a ciegas
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) {
    return res.status(400).json({ error: 'La configuración tiene que ser un objeto. No se guardó nada.' });
  }
  const actual = db.leer('config') || {};
  return res.json(db.escribir('config', fusionarProfundo(actual, cuerpo), req.operario));
});

// --- Colecciones
api.get('/:recurso', (req, res, siguiente) => {
  const { recurso } = req.params;
  if (!COLECCIONES.includes(recurso)) return siguiente();
  const q = String(req.query.q || '').toLowerCase();
  const estado = req.query.estado;
  let out = db.lista(recurso);
  if (q) out = out.filter((x) => JSON.stringify(x).toLowerCase().includes(q));
  if (estado) out = out.filter((x) => x.estado === estado);
  res.json(out);
});

api.get('/:recurso/:id', (req, res, siguiente) => {
  const { recurso, id } = req.params;
  if (!COLECCIONES.includes(recurso)) return siguiente();
  const o = db.obtener(recurso, id);
  if (!o) return res.status(404).json({ error: 'No existe' });
  res.json(o);
});

function asignacionesDeOrden(orden) {
  if (Array.isArray(orden?.retazos) && orden.retazos.length) {
    return orden.retazos
      .filter((x) => x.estado !== 'liberado' && x.estado !== 'consumido')
      .map((x) => ({ retazoId: x.retazoId || x.id, cantidad: x.cantidad }));
  }
  return asignacionesRetazoDeItems(orden?.items || []);
}

function marcasRetazoOrden(asignaciones, estado) {
  const fecha = new Date().toISOString();
  return (asignaciones || []).map((x) => ({
    retazoId: x.retazoId || x.id,
    cantidad: x.cantidad,
    estado,
    fecha,
  }));
}

/**
 * Aprueba un presupuesto y crea su OT en una sola transaccion. El cliente no
 * decide el numero de OT ni escribe el stock: ambos salen de la base.
 */
api.post('/ordenes/aprobar', (req, res) => {
  const { presupuestoId } = validar(esquemaAprobar, req.body);
  const presupuesto = db.obtener('presupuestos', presupuestoId);
  if (!presupuesto) return res.status(404).json({ error: 'El presupuesto no existe.' });

  const existente = db.lista('ordenes').find((x) => x.presupuestoId === presupuestoId);
  if (existente) {
    return res.json({ orden: existente, repetido: true, reservadas: (existente.retazos || []).filter((x) => x.estado === 'reservado').reduce((a, x) => a + Number(x.cantidad || 0), 0) });
  }

  const id = nuevoId();
  const asignaciones = asignacionesRetazoDeItems(presupuesto.items || []);
  const orden = {
    id,
    presupuestoId: presupuesto.id,
    cliente: presupuesto.cliente,
    items: (presupuesto.items || []).map((item) => ({
      nombre: item.nombre,
      cantidad: item.cantidad,
      materialId: item.materialId,
      espesor: item.espesor,
      materialCliente: item.materialCliente === true,
      retazoId: item.retazoId || null,
    })),
    resumen: presupuesto.resumen,
    planProduccion: presupuesto.planProduccion || null,
    // Costo previsto por rubro: se congela igual que el plan, para comparar
    // contra lo consumido sin que un cambio de precio posterior lo mueva.
    costoPrevisto: presupuesto.costoPrevisto || null,
    // Queda congelado al aprobar: producción necesita lo que pidió ese
    // nesting, aunque después cambien precios o medidas predeterminadas.
    requerimientosChapa: presupuesto.requerimientosChapa || [],
    retazos: marcasRetazoOrden(asignaciones, 'reservado'),
    estado: 'pendiente',
    fechaEntrega: '',
    prioridad: 'normal',
  };

  try {
    const salida = db.transaccion(() => {
      const reserva = reservarRetazos(db.leer('retazos') || [], asignaciones, {
        ordenId: id,
        presupuestoId: presupuesto.id,
      });
      if (!reserva.ok) {
        const error = new Error(reserva.motivo);
        error.status = 409;
        throw error;
      }
      orden.numero = db.siguienteNumero('OT');
      db.escribir('retazos', reserva.retazos, req.operario);
      const creada = db.crear('ordenes', orden, req.operario);
      db.actualizar('presupuestos', presupuesto.id, cambiosDePresupuesto(presupuesto, { estado: 'aprobado' }), req.operario);
      return { orden: creada, reservadas: reserva.reservadas };
    });
    res.status(201).json(salida);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

/** Una acción por transacción: dos tablets no se pisan el estado completo. */
api.put('/ordenes/:id/taller', (req, res, siguiente) => {
  const { id } = req.params;
  if (!db.obtener('ordenes', id)) return siguiente();
  try {
    const salida = db.transaccion(() => {
      const actual = db.obtener('ordenes', id);
      const evento = { ...req.body, operario: req.operario || req.body?.operario || '' };
      const actualizado = aplicarEventoTaller(actual, evento);
      if (evento.tipo === 'confirmar-chapa') {
        const confirmada = actualizado.taller?.corte?.programas?.[evento.programaId]?.chapas?.[Number(evento.chapaIndice)];
        if (confirmada?.guardarRetazo && confirmada.retazo?.util) {
          const origen = `OT:${id}:${evento.programaId}:${Number(evento.chapaIndice)}`;
          const retazos = db.leer('retazos') || [];
          // La clave de origen vuelve idempotente el alta aunque la respuesta
          // HTTP se pierda después de haber confirmado la transacción.
          if (!retazos.some((r) => r.origen === origen)) {
            const programa = actualizado.planProduccion.programas.find((p) => p.id === evento.programaId);
            retazos.push(normalizarRetazo({
              id: nuevoId(), materialId: programa.materialId, espesor: programa.espesor,
              w: confirmada.retazo.w, h: confirmada.retazo.h, cantidad: 1,
              estado: 'disponible', ubicacion: confirmada.ubicacion,
              lote: confirmada.lote, origen,
              notas: `Franja intacta recuperada de OT ${actualizado.numero || id}, chapa ${Number(evento.chapaIndice) + 1}`,
              creado: new Date().toISOString(),
            }));
            db.escribir('retazos', retazos, req.operario);
          }
        }
      }
      return db.actualizar('ordenes', id, { taller: actualizado.taller }, req.operario);
    });
    res.json(salida);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

/** Calidad también se guarda como evento: una medición nunca pisa otra tablet. */
api.put('/ordenes/:id/calidad', (req, res, siguiente) => {
  const { id } = req.params;
  if (!db.obtener('ordenes', id)) return siguiente();
  try {
    const salida = db.transaccion(() => {
      const actual = db.obtener('ordenes', id);
      const evento = { ...req.body, operario:req.operario || req.body?.operario || '' };
      // Un rechazo visual y su NC son una sola decisión de taller: si se
      // guardaran por separado, una caída entre ambos dejaría una reposición
      // sin causa o una NC cuya pieza todavía figura conforme.
      const conClasificacion = evento.tipo === 'abrir-no-conformidad' && evento.programaId &&
        Number.isInteger(Number(evento.chapaIndice)) && Number.isInteger(Number(evento.piezaIndice))
        ? aplicarEventoTaller(actual, { tipo:'clasificar', programaId:evento.programaId,
            chapaIndice:evento.chapaIndice, piezaIndice:evento.piezaIndice, estado:'rechazada',
            motivo:evento.detalle || evento.causa, operario:evento.operario })
        : actual;
      const actualizado = aplicarEventoCalidad(conClasificacion, evento);
      return db.actualizar('ordenes', id, { calidad:actualizado.calidad,
        ...(actualizado.taller ? { taller:actualizado.taller } : {}) }, req.operario);
    });
    res.json(salida);
  } catch (error) { res.status(400).json({ error:error.message }); }
});

/** La tanda activa en la que está esta OT, si hay una. */
const tandaDeOrden = (ordenId) => tandasActivas(db.leer('tandas') || [])
  .find((t) => (t.miembros || []).some((m) => m.ordenId === ordenId));

/* ------------------------------------------------------------------ */
/* Tandas: programas que juntan varias OT en la misma chapa (tandas.js)  */
/* ------------------------------------------------------------------ */

const mismosMiembros = (a, b) => {
  const k = (ms) => ms.map((m) => `${m.ordenId}|${m.programaId}`).sort().join(';');
  return k(a) === k(b);
};

api.get('/tandas', (_req, res) => res.json(db.leer('tandas') || []));

api.post('/tandas', (req, res) => {
  const cuerpo = validar(esquemaTanda, req.body);
  try {
    const salida = db.transaccion(() => {
      const tandas = db.leer('tandas') || [];
      // Una respuesta perdida no arma dos tandas con los mismos programas
      const repetida = tandasActivas(tandas).find((t) => mismosMiembros(t.miembros, cuerpo.miembros));
      if (repetida) return { tanda: repetida, repetido: true };
      const ordenes = db.lista('ordenes');
      const prod = (db.leer('config') || {}).produccion || {};
      const v = validarTanda({ miembros: cuerpo.miembros, layout: cuerpo.layout }, ordenes, tandas, {
        separacion: prod.separacionPiezas ?? 5, margen: prod.margenChapa ?? 10,
      });
      if (!v.ok) {
        const error = new Error(`No se puede armar la tanda: ${v.motivo}.`);
        error.status = 409;
        throw error;
      }
      const tanda = { ...v.tanda, id: nuevoId(), numero: db.siguienteNumero('TC'), estado: 'pendiente', creado: new Date().toISOString() };
      for (const m of tanda.miembros) {
        const orden = db.obtener('ordenes', m.ordenId);
        const taller = orden.taller || { version: 1, corte: { programas: {} }, plegado: { items: {} } };
        taller.corte ||= { programas: {} };
        taller.corte.programas ||= {};
        taller.corte.programas[m.programaId] = {
          ...(taller.corte.programas[m.programaId] || {}),
          tanda: { id: tanda.id, numero: tanda.numero },
          consumoTanda: consumoTandaDeOrden(tanda, m.ordenId, m.programaId),
        };
        db.actualizar('ordenes', m.ordenId, { taller }, req.operario);
      }
      db.escribir('tandas', [...tandas, tanda], req.operario);
      return { tanda, repetido: false };
    });
    res.status(salida.repetido ? 200 : 201).json(salida);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

/** Confirmar la chapa física de la tanda: reparte el consumo a cada OT. */
api.put('/tandas/:id/chapa', (req, res) => {
  try {
    const salida = db.transaccion(() => {
      const tandas = db.leer('tandas') || [];
      const i = tandas.findIndex((t) => t.id === req.params.id && t.estado !== 'deshecha');
      if (i < 0) {
        const error = new Error('La tanda no existe.');
        error.status = 404;
        throw error;
      }
      const evento = { ...req.body, operario: req.operario || req.body?.operario || '' };
      const tanda = { ...confirmarChapaTanda(tandas[i], evento), estado: 'corte' };
      tandas[i] = tanda;
      const ci = Number(evento.chapaIndice);
      const confirmada = tanda.taller.chapas[ci];
      if (confirmada.guardarRetazo && confirmada.retazo?.util) {
        const origen = `TANDA:${tanda.id}:${ci}`;
        const retazos = db.leer('retazos') || [];
        if (!retazos.some((r) => r.origen === origen)) {
          retazos.push(normalizarRetazo({
            id: nuevoId(), materialId: tanda.materialId, espesor: tanda.espesor,
            w: confirmada.retazo.w, h: confirmada.retazo.h, cantidad: 1,
            estado: 'disponible', ubicacion: confirmada.ubicacion, lote: confirmada.lote, origen,
            notas: `Franja intacta recuperada de la tanda ${tanda.numero}, chapa ${ci + 1}`,
            creado: new Date().toISOString(),
          }));
          db.escribir('retazos', retazos, req.operario);
        }
      }
      for (const m of tanda.miembros) {
        const orden = db.obtener('ordenes', m.ordenId);
        if (!orden?.taller?.corte?.programas?.[m.programaId]) continue;
        const taller = orden.taller;
        taller.corte.programas[m.programaId].consumoTanda = consumoTandaDeOrden(tanda, m.ordenId, m.programaId);
        db.actualizar('ordenes', m.ordenId, { taller }, req.operario);
      }
      db.escribir('tandas', tandas, req.operario);
      return tanda;
    });
    res.json(salida);
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

/** Deshacer: sólo si no se confirmó chapa ni se clasificó ninguna pieza. */
api.delete('/tandas/:id', (req, res) => {
  try {
    const salida = db.transaccion(() => {
      const tandas = db.leer('tandas') || [];
      const i = tandas.findIndex((t) => t.id === req.params.id && t.estado !== 'deshecha');
      if (i < 0) {
        const error = new Error('La tanda no existe.');
        error.status = 404;
        throw error;
      }
      const ordenes = db.lista('ordenes');
      const ok = puedeDeshacerTanda(tandas[i], ordenes);
      if (!ok.ok) {
        const error = new Error(`No se puede deshacer: ${ok.motivo}.`);
        error.status = 409;
        throw error;
      }
      for (const m of tandas[i].miembros) {
        const orden = db.obtener('ordenes', m.ordenId);
        const ep = orden?.taller?.corte?.programas?.[m.programaId];
        if (!ep) continue;
        delete ep.tanda;
        delete ep.consumoTanda;
        db.actualizar('ordenes', m.ordenId, { taller: orden.taller }, req.operario);
      }
      // Queda en la lista como deshecha: la bitácora no pierde que existió
      tandas[i] = { ...tandas[i], estado: 'deshecha', deshecha: new Date().toISOString() };
      db.escribir('tandas', tandas, req.operario);
      return { ok: true };
    });
    res.json(salida);
  } catch (error) {
    res.status(error.status || 400).json({ error: error.message });
  }
});

api.post('/:recurso', (req, res, siguiente) => {
  const { recurso } = req.params;
  if (!COLECCIONES.includes(recurso)) return siguiente();
  const body = { ...req.body };
  if (recurso === 'presupuestos' && !body.numero) body.numero = db.siguienteNumero('P');
  if (recurso === 'presupuestos') {
    delete body.seguimiento;
    Object.assign(body, cambiosDePresupuesto(null, body));
  }
  if (recurso === 'ordenes' && !body.numero) body.numero = db.siguienteNumero('OT');
  res.status(201).json(db.crear(recurso, body, req.operario));
});

/** Cambios de etapa con movimiento real del retazero. */
api.put('/ordenes/:id', (req, res, siguiente) => {
  const { id } = req.params;
  const actual = db.obtener('ordenes', id);
  if (!actual) return siguiente();
  const nuevoEstado = req.body?.estado;
  // El operario mueve la OT de etapa y anota el tiempo real; no reescribe
  // los ítems ni la cancela. Eso es una decisión comercial.
  if (req.rol === 'operario') {
    const ajenos = Object.keys(req.body || {}).filter((k) => !['estado', 'real'].includes(k));
    if (ajenos.length || nuevoEstado === 'cancelado') {
      return res.status(403).json({ error: 'Con un usuario de operario sólo se cambia la etapa y el tiempo real de la OT.', codigo: 'sin-permiso' });
    }
  }
  if (!nuevoEstado || nuevoEstado === actual.estado) {
    return res.json(db.actualizar('ordenes', id, req.body, req.operario));
  }
  if (nuevoEstado === 'cancelado' && tandaDeOrden(id)) {
    return res.status(409).json({ error: `La OT se corta en la tanda ${tandaDeOrden(id).numero}: deshacé la tanda antes de cancelarla.` });
  }
  if (actual.estado === 'cancelado' && nuevoEstado !== 'cancelado') {
    return res.status(409).json({ error: 'Una orden cancelada no vuelve a producción. Creá una nueva OT.' });
  }

  try {
    const salida = db.transaccion(() => {
      let retazos = db.leer('retazos') || [];
      let cambios = { ...req.body };
      const asignaciones = asignacionesDeOrden(actual);

      if (nuevoEstado === 'corte' && actual.estado !== 'corte') {
        // Las OTs antiguas no tienen la marca de reserva. Se intenta reservar
        // antes de consumirlas para que nunca se descuente stock sin respaldo.
        const reserva = reservarRetazos(retazos, asignaciones, {
          ordenId: id,
          presupuestoId: actual.presupuestoId,
        });
        if (!reserva.ok) {
          const error = new Error(reserva.motivo);
          error.status = 409;
          throw error;
        }
        retazos = reserva.retazos;
        const consumo = consumirRetazos(retazos, id);
        if (!consumo.ok) {
          const error = new Error(consumo.motivo);
          error.status = 409;
          throw error;
        }
        if (consumo.consumidas > 0) {
          retazos = consumo.retazos;
          cambios.retazos = marcasRetazoOrden(asignaciones, 'consumido');
        }
        if (consumo.consumidas > 0 || reserva.reservadas > 0) db.escribir('retazos', retazos, req.operario);
      }

      if (nuevoEstado === 'cancelado') {
        const liberacion = liberarRetazos(retazos, id);
        if (!liberacion.ok) {
          const error = new Error(liberacion.motivo);
          error.status = 409;
          throw error;
        }
        if (liberacion.liberadas > 0) {
          db.escribir('retazos', liberacion.retazos, req.operario);
          cambios.retazos = marcasRetazoOrden(asignaciones, 'liberado');
        }
      }

      return db.actualizar('ordenes', id, cambios, req.operario);
    });
    res.json(salida);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

/**
 * Las fechas de cambio de estado las pone el servidor y nadie más: el
 * seguimiento ("sin respuesta hace 5 días") sale de acá, y un reloj de tablet
 * mal puesto no puede inventar urgencias. Por lo mismo, `historialEstados` y
 * `seguimiento` que vengan del navegador se ignoran: el cotizador guarda el
 * presupuesto entero y pisaría los contactos cargados desde la lista.
 */
function cambiosDePresupuesto(actual, cuerpo = {}) {
  const { historialEstados: _h, seguimiento: _s, ...cambios } = cuerpo || {};
  const antes = actual?.estado || null;
  const despues = cambios.estado ?? antes ?? 'borrador';
  const historial = Array.isArray(actual?.historialEstados) ? actual.historialEstados : [];
  if (despues !== antes) {
    cambios.historialEstados = [...historial, { estado: despues, fecha: new Date().toISOString() }];
  }
  // Un presupuesto que deja de estar enviado ya no espera llamado
  if (despues !== 'enviado' && actual?.proximoContacto) cambios.proximoContacto = null;
  return cambios;
}

// Una aprobacion sin OT dejaria el presupuesto vendido pero sin material
// reservado. La unica entrada valida es "Pasar a produccion".
api.put('/presupuestos/:id', (req, res, siguiente) => {
  const actual = db.obtener('presupuestos', req.params.id);
  if (!actual) return siguiente();
  if (req.body?.estado === 'aprobado' && actual.estado !== 'aprobado') {
    const tieneOrden = db.lista('ordenes').some((x) => x.presupuestoId === actual.id);
    if (!tieneOrden) return res.status(409).json({ error: 'Aprobá desde "Pasar a producción" para crear la OT y reservar el material.' });
  }
  if (req.body?.motivoPerdida != null && !MOTIVOS_PERDIDA.some((m) => m.id === req.body.motivoPerdida)) {
    return res.status(400).json({ error: 'Motivo de pérdida desconocido.' });
  }
  res.json(db.actualizar('presupuestos', actual.id, cambiosDePresupuesto(actual, req.body), req.operario));
});

const esquemaSeguimiento = z.object({
  nota: z.string().trim().max(500).default(''),
  proximoContacto: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

/** Un contacto con el cliente es UNA acción: no se manda el presupuesto entero. */
api.post('/presupuestos/:id/seguimiento', (req, res) => {
  const actual = db.obtener('presupuestos', req.params.id);
  if (!actual) return res.status(404).json({ error: 'No existe' });
  const body = validar(esquemaSeguimiento, req.body);
  const contacto = { fecha: new Date().toISOString(), nota: body.nota, operario: req.operario || null };
  const cambios = {
    seguimiento: [...(Array.isArray(actual.seguimiento) ? actual.seguimiento : []), contacto],
    proximoContacto: body.proximoContacto ?? null,
  };
  res.json(db.actualizar('presupuestos', actual.id, cambios, req.operario));
});

api.put('/:recurso/:id', (req, res, siguiente) => {
  const { recurso, id } = req.params;
  if (!COLECCIONES.includes(recurso)) return siguiente();
  const o = db.actualizar(recurso, id, req.body, req.operario);
  if (!o) return res.status(404).json({ error: 'No existe' });
  res.json(o);
});

/** Borrar una OT tambien libera lo que seguia reservado. */
api.delete('/ordenes/:id', (req, res, siguiente) => {
  const { id } = req.params;
  const actual = db.obtener('ordenes', id);
  if (!actual) return siguiente();
  if (tandaDeOrden(id)) {
    return res.status(409).json({ error: `La OT se corta en la tanda ${tandaDeOrden(id).numero}: deshacé la tanda antes de borrarla.` });
  }
  const salida = db.transaccion(() => {
    const liberacion = liberarRetazos(db.leer('retazos') || [], id);
    if (liberacion.ok && liberacion.liberadas > 0) db.escribir('retazos', liberacion.retazos, req.operario);
    return { ok: db.borrar('ordenes', id, req.operario), liberadas: liberacion.liberadas || 0 };
  });
  res.json(salida);
});

api.delete('/:recurso/:id', (req, res, siguiente) => {
  const { recurso, id } = req.params;
  if (!COLECCIONES.includes(recurso)) return siguiente();
  res.json({ ok: db.borrar(recurso, id, req.operario) });
});

// --- Numeración correlativa
api.get('/numero', (req, res) => {
  const tipo = z.enum(['P', 'OT']).catch('P').parse(req.query.tipo);
  res.json({ numero: db.siguienteNumero(tipo) });
});

// --- Guardado de archivos generados (PDF / DXF)
api.post('/archivos', (req, res) => {
  const body = validar(esquemaArchivo, req.body);
  const nombre = nombreSeguro(body.nombre);
  const carpeta = body.carpeta ? nombreSeguro(body.carpeta) : '';
  const dir = carpeta ? path.join(DIR_SALIDAS, carpeta) : DIR_SALIDAS;
  const destino = path.join(dir, nombre);
  // Cinturón y tiradores: aunque el nombre ya venga saneado, la ruta final
  // tiene que caer adentro de salidas/ o no se escribe.
  if (!path.normalize(destino).startsWith(DIR_SALIDAS)) {
    return res.status(400).json({ error: 'Ruta inválida' });
  }
  fs.mkdirSync(dir, { recursive: true });
  const datos = body.base64
    ? Buffer.from(body.base64, 'base64')
    : Buffer.from(String(body.texto ?? ''), 'utf8');
  fs.writeFileSync(destino, datos);
  res.json({ ok: true, ruta: path.relative(RAIZ, destino).replace(/\\/g, '/') });
});

api.get('/archivos', (_req, res) => {
  const listar = (dir, base = '') => {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...listar(path.join(dir, e.name), rel));
      else {
        const st = fs.statSync(path.join(dir, e.name));
        out.push({ nombre: rel, tam: st.size, fecha: st.mtime.toISOString() });
      }
    }
    return out;
  };
  try {
    res.json(listar(DIR_SALIDAS).sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 300));
  } catch {
    res.json([]);
  }
});

// --- Respaldo completo
api.get('/respaldo', (_req, res) => res.json(db.exportarTodo()));

api.post('/respaldo', (req, res) => {
  const body = validar(esquemaRespaldo, req.body);
  // Acá había un `db.cache.clear()` sobre una caché que la base ya no tiene:
  // tiraba un 500 y restaurar un respaldo desde Configuración no andaba nunca.
  db.importarTodo(body);
  res.json({ ok: true });
});

// --- Restaurar valores de fábrica de una tabla
api.post('/restaurar', async (req, res) => {
  const { tabla } = validar(esquemaRestaurar, req.body);
  const { DEFAULT_MATERIALS } = await import('./src/core/materials.js');
  const { DEFAULT_MACHINE, DEFAULT_PLEGADORA } = await import('./src/core/cutting.js');
  const { DEFAULT_CONFIG } = await import('./src/core/pricing.js');
  if (tabla === 'materiales') return res.json(db.escribir('materiales', DEFAULT_MATERIALS, req.operario));
  if (tabla === 'maquinas') return res.json(db.escribir('maquinas', [DEFAULT_MACHINE, DEFAULT_PLEGADORA], req.operario));
  res.json(db.escribir('config', DEFAULT_CONFIG, req.operario));
});

// --- Estadísticas para el panel (consultas SQL, no recorriendo arrays)
api.get('/estadisticas', (_req, res) => res.json(db.estadisticas()));

// --- Búsqueda de texto completo (FTS5) sobre todo el sistema
api.get('/buscar', (req, res) => {
  res.json(db.buscar(String(req.query.q || ''), validar(esquemaEntero(40, 300), req.query.limite)));
});

// --- Historial y variación de precios de material
api.get('/precios/variacion', (req, res) => {
  res.json(db.variacionPrecios(validar(esquemaEntero(90, 3650), req.query.dias)));
});

api.get('/precios', (req, res) => {
  const material = req.query.material ? String(req.query.material) : null;
  res.json(db.historialPrecios(material, validar(esquemaEntero(500, 5000), req.query.limite)));
});

// --- Bitácora de cambios
api.get('/bitacora', (req, res) => {
  res.json(db.bitacora(validar(esquemaEntero(100, 1000), req.query.limite)));
});

// --- Costo de estructura calculado en el servidor
api.get('/estructura', async (_req, res) => {
  const { calcularEstructura, puntoEquilibrio } = await import('./src/core/costos.js');
  const cfg = db.leer('config');
  const est = calcularEstructura(cfg.estructura);
  res.json({ ...est, equilibrio: puntoEquilibrio(est, cfg.comercial?.margen ?? 45) });
});

// --- Carga de taller y fecha prometible
api.get('/agenda', async (_req, res) => {
  const { agendaProduccion } = await import('./src/core/agenda.js');
  res.json(agendaProduccion(db.lista('ordenes'), db.leer('config') || {}));
});

// --- Máquina en vivo ----------------------------------------------------

api.get('/telemetria', (req, res) => {
  const maquinaId = String(req.query.maquina || 'laser-3kw').slice(0, 80);
  const horas = Math.max(0.1, Math.min(168, Number(req.query.horas) || 8));
  const desde = new Date(Date.now() - horas * 3600000).toISOString();
  const muestras = db.telemetria(maquinaId, desde, 12000);
  res.json({
    maquinaId, desde, muestras: serieTelemetria(muestras),
    resumen: resumirTelemetria(muestras),
    /* Sobre las muestras CRUDAS y no sobre la serie reducida: `serieTelemetria`
       promedia, y el promedio de dos posiciones es un punto por el que el
       cabezal nunca pasó. Se acota el recorrido a lo último porque dibujar
       ocho horas de trazo tapa la pantalla y no se ve nada. */
    recorrido: recorridoCabezal(muestras.slice(-2000)),
    // Paradas, alarmas como episodios, huecos de señal y horas de haz.
    actividad: actividadMaquina(muestras),
    contrato: 'kort.telemetria.v2',
  });
});

/** Sin token sólo escucha a la pasarela instalada en esta PC. Abrir una
    entrada anónima en la LAN permitiría falsificar alarmas y métricas de
    producción. `req.esLocal` mira también el Host, así que una página con DNS
    rebinding tampoco puede inventar telemetría desde el navegador de esta PC. */
function origenTelemetriaValido(req) {
  const tokenConfigurado = process.env.KORT_MACHINE_TOKEN || '';
  const tokenRecibido = String(req.get('X-KORT-Machine-Token') || '');
  return tokenConfigurado ? igualesSeguro(tokenRecibido, tokenConfigurado) : req.esLocal;
}

api.post('/telemetria', (req, res) => {
  if (!origenTelemetriaValido(req)) return res.status(403).json({ error: 'Origen de telemetría no autorizado.' });
  const muestra = normalizarMuestra(validar(esquemaTelemetria, req.body));
  db.registrarTelemetria(muestra);
  res.status(201).json(muestra);
});

/* Lo que la pasarela juntó en su cola mientras KORT no respondía, o el envío
   normal de cada segundo. Una muestra inválida NO rechaza el lote: si lo
   rechazara, la pasarela reintentaría para siempre la misma basura y todo lo
   que viene detrás quedaría trabado. Se cuenta y se devuelve el motivo. */
const LOTE_TELEMETRIA_MAX = 500;
api.post('/telemetria/lote', (req, res) => {
  if (!origenTelemetriaValido(req)) return res.status(403).json({ error: 'Origen de telemetría no autorizado.' });
  const muestras = Array.isArray(req.body?.muestras) ? req.body.muestras : null;
  if (!muestras) return res.status(400).json({ error: 'Se espera { muestras: [...] }.' });
  if (muestras.length > LOTE_TELEMETRIA_MAX) {
    return res.status(413).json({ error: `Hasta ${LOTE_TELEMETRIA_MAX} muestras por lote.` });
  }
  const validas = [];
  const rechazos = [];
  muestras.forEach((m, i) => {
    const r = esquemaTelemetria.safeParse(m);
    if (r.success) validas.push(normalizarMuestra(r.data));
    else if (rechazos.length < 10) rechazos.push({ indice: i, error: r.error.issues[0]?.message || 'inválida' });
  });
  const { nuevas, duplicadas } = validas.length ? db.registrarLoteTelemetria(validas) : { nuevas: 0, duplicadas: 0 };
  res.json({ recibidas: muestras.length, nuevas, duplicadas, rechazadas: muestras.length - validas.length, rechazos });
});

api.use((req, res) => {
  res.status(404).json({ error: 'Recurso desconocido: ' + req.path.split('/')[1] });
});

app.use('/api', api);

/* ---------------- Estáticos ---------------- */

// Los archivos generados: se listan y se abren desde el navegador.
// Son PDF de presupuestos de clientes: piden la misma clave que la API.
app.use('/salidas', exigirAcceso, express.static(DIR_SALIDAS, { index: false, dotfiles: 'deny' }));


if (hayBundle) {
  // Los assets de Vite llevan hash en el nombre: se pueden cachear fuerte.
  app.use(express.static(DIR_WEB, { index: false, maxAge: '7d', setHeaders: (res, f) => {
    if (f.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    if (ES_TRABAJADOR_STEP.test(path.basename(f))) res.setHeader('Content-Security-Policy', CSP_TRABAJADOR_STEP);
  } }));

  /* Un pedido de archivo que no existe: cualquier ruta cuyo último tramo
     tenga extensión y no sea `.html`. Se responde 404 y no el index.

     La diferencia importa cuando el navegador tiene cacheada una versión
     vieja de la página y pide un chunk que el build nuevo ya no genera. Si
     le devolvemos el index, recibe HTML donde esperaba un módulo y tira
     "Failed to load module script: MIME type text/html", que manda a buscar
     el problema al lugar equivocado. Un 404 dice lo que pasó: ese archivo
     no está. */
  const PARECE_ARCHIVO = /\/[^/]+\.[a-z0-9]{1,8}$/i;

  // SPA: cualquier ruta que no sea API ni archivo devuelve el index.
  // HEAD entra también: si no, un chequeo de salud recibe un 404 y parece
  // que el sistema está caído cuando está andando.
  app.use((req, res, siguiente) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return siguiente();
    if (PARECE_ARCHIVO.test(req.path) && !req.path.endsWith('.html')) {
      return res.status(404).type('text/plain; charset=utf-8').send('No existe: ' + req.path);
    }
    res.sendFile(path.join(DIR_WEB, 'index.html'));
  });
} else {
  app.use((_req, res) => {
    res.status(503).type('text/plain; charset=utf-8').send(
      'El front todavía no está compilado.\n\n' +
        'Ejecutá:  npm run build\n' +
        'O para desarrollar con recarga en vivo:  npm run dev\n'
    );
  });
}

/* ---------------- Errores ---------------- */

// Cuatro argumentos: es así como Express reconoce el manejador de errores.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _siguiente) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Error interno' });
});

/* ------------------------------------------------------------------ */

export function iniciarServidor() {
  const servidor = app.listen(PUERTO, () => {
    const linea = '─'.repeat(52);
    console.log(`\n┌${linea}┐`);
    console.log('│  KORT · Sistema de corte láser y plegado CNC       │');
    console.log(`├${linea}┤`);
    console.log(`│  Abrí en el navegador:  http://localhost:${PUERTO}${' '.repeat(Math.max(0, 9 - String(PUERTO).length))}│`);
    console.log(`│  Datos:    ./data                                 │`);
    console.log(`│  Salidas:  ./salidas  (PDF y DXF generados)        │`);
    console.log(`├${linea}┤`);
    console.log(`│  Clave para tablets y otras PC:  ${ACCESO.clave.padEnd(18)}│`);
    if (db.hayUsuarios()) {
      console.log('│  (con usuarios: la clave entra como operario)      │');
      console.log(seguridad().loginEnEstaPC
        ? '│  (esta PC también pide usuario)                    │'
        : '│  (esta PC entra sin clave)                         │');
    } else {
      console.log('│  (esta PC entra sin clave)                         │');
    }
    if (!hayBundle) {
      console.log(`├${linea}┤`);
      console.log('│  ⚠  Front sin compilar — corré:  npm run build     │');
    }
    console.log(`├${linea}┤`);
    console.log('│  Para cerrar: Ctrl+C                              │');
    console.log(`└${linea}┘\n`);
  });

  servidor.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      console.error(`\n  El puerto ${PUERTO} ya está en uso.`);
      console.error(`  Puede que el sistema ya esté abierto en http://localhost:${PUERTO}`);
      console.error(`  O arrancalo en otro puerto:  set PORT=4322 && node server.js\n`);
    } else console.error(e);
    process.exit(1);
  });

  return servidor;
}

if (path.resolve(process.argv[1] || '') === __filename) iniciarServidor();

export default app;
