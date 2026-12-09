/**
 * KORT · Pasarela de máquina → telemetría
 *
 * Lee el equipo con un adaptador (hoy Modbus TCP; OPC UA y MTConnect quedan
 * anotados hasta confirmar el controlador) y publica el contrato canónico de
 * KORT (`kort.telemetria.v2`) contra `/api/telemetria/lote`.
 *
 * Corre en la PC del taller o en una mini-PC al lado de la máquina. Si KORT
 * no responde —se reinició la PC, se cortó la red— las muestras se guardan
 * en una cola en disco con su hora de lectura y se mandan cuando vuelve. Cada
 * una lleva un id: reenviar un lote que ya había llegado no duplica nada.
 *
 * ── SÓLO LECTURA, y de verdad ──────────────────────────────────────────────
 *
 * Esta pasarela implementa **únicamente** los códigos de función 3 y 4 (leer
 * registros). Los códigos de escritura —5, 6, 15, 16— no están escritos en
 * ninguna parte de la pasarela (`scripts/pasarela/`), así que no hay forma de que un error de
 * configuración termine escribiendo un registro de una fuente láser. Es una
 * garantía estructural y no una promesa en un comentario: revisá el código.
 *
 * ── Por qué Modbus y no otra cosa ──────────────────────────────────────────
 *
 * Las fuentes de fibra (Max Photonics, Raycus, IPG) exponen su estado por
 * Modbus RTU sobre RS-485 o Modbus TCP sobre Ethernet, según el modelo. Es el
 * bus más accesible de la máquina y el único que se puede pinchar sin tocar
 * el lazo de control. El CNC —posición del cabezal, programa, avance— suele
 * hablar otro protocolo; para eso está el mismo contrato con otro adaptador.
 *
 * ⚠️ **Este archivo NO trae direcciones de registro.** El mapa lo define el
 * fabricante y cambia entre modelos y hasta entre versiones de firmware:
 * inventarlo daría lecturas plausibles y falsas, que es peor que no leer
 * nada. Las direcciones están en el manual de la fuente y se cargan en el
 * archivo de configuración.
 *
 * ── Uso ────────────────────────────────────────────────────────────────────
 *
 *   node scripts/puente-maquina.js puente-maquina.json
 *
 * El archivo de configuración se genera con:
 *
 *   node scripts/puente-maquina.js --ejemplo > puente-maquina.json
 *
 * Para explorar registros sin publicar nada (útil para encontrar cuál es cuál
 * comparando contra la pantalla del equipo):
 *
 *   node scripts/puente-maquina.js puente-maquina.json --leer 0 40
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { crearAdaptador } from './pasarela/adaptadores/index.js';
import { ModbusTCP, decodificar, anchoDe, camposConfigurados } from './pasarela/adaptadores/modbus-tcp.js';
import { ColaPersistente } from './pasarela/cola.js';

// Se reexportan: los tests y otras herramientas los importan desde acá.
export { decodificar, anchoDe };

/* ------------------------------------------------------------------ */
/* Configuración                                                       */
/* ------------------------------------------------------------------ */

const EJEMPLO = {
  _leeme: [
    'Las direcciones de registro las define el fabricante: sacalas del manual',
    'de TU fuente y de TU control. Este archivo no trae ninguna a propósito —',
    'una dirección inventada devuelve un número creíble y falso.',
    '',
    'Cada campo: { registro, tipo, escala, palabras, fn }',
    '  tipo    uint16 | int16 | uint32 | int32 | float32   (por defecto uint16)',
    '  escala  multiplicador (0.1 si el equipo manda décimas)',
    '  palabras  mayor-primero | menor-primero  (sólo para los de 32 bits)',
    '  fn      holding (código 3, por defecto) | input (código 4)',
    '',
    'adaptador: modbus-tcp (único implementado). opcua y mtconnect quedan',
    'pendientes hasta confirmar el modelo de controlador.',
    'cola: dónde se guardan las muestras si KORT no responde.',
  ],
  adaptador: 'modbus-tcp',
  kort: { url: 'http://localhost:4321', token: '' },
  maquinaId: 'laser-3kw',
  intervaloMs: 1000,
  cola: { ruta: 'data/pasarela/cola.jsonl', maxMB: 200 },
  modbus: { host: '192.168.1.50', puerto: 502, unidad: 1, timeoutMs: 3000 },
  campos: {
    'laser.potenciaW': { registro: null, tipo: 'uint16', escala: 1 },
    'laser.tempC': { registro: null, tipo: 'int16', escala: 0.1 },
    'laser.horasEncendida': { registro: null, tipo: 'uint32', escala: 1 },
    'laser.horasEmitiendo': { registro: null, tipo: 'uint32', escala: 1 },
    'posicion.x': { registro: null, tipo: 'int32', escala: 0.001 },
    'posicion.y': { registro: null, tipo: 'int32', escala: 0.001 },
    'posicion.z': { registro: null, tipo: 'int32', escala: 0.001 },
    'velocidadMMMin': { registro: null, tipo: 'uint32', escala: 1 },
    'potenciaPct': { registro: null, tipo: 'uint16', escala: 1 },
  },
  /* El estado sale de un registro cuyo valor se traduce a los estados que
     entiende KORT. Si el equipo no informa estado, se deduce de la potencia:
     con potencia óptica > 0 está produciendo. */
  estado: { registro: null, mapa: { 0: 'inactiva', 1: 'produciendo', 2: 'pausada', 3: 'alarma' } },
  /* Código de alarma: 0 = sin alarma. Los textos salen del manual; un código
     sin texto se informa igual, con su número. `origen` dice de qué equipo
     es: la fuente puede estar en falla con el CNC en espera. */
  alarma: { registro: null, origen: 'fuente', mapa: {} },
};

/**
 * Variante sin protocolo: un módulo de entradas digitales Modbus TCP (los hay
 * de 8 entradas aisladas por poco dinero) cableado a las salidas de contacto
 * seco de la fuente. La fuente MAX MFSC trae en su conector CTRL una salida de
 * FALLA y una de ESTADO (manual MFSC 3000-4000 W, págs. 28-29).
 *
 * Por qué este camino: no depende del protocolo de la fuente ni del control
 * —ninguno de los dos publica uno— y es de sólo lectura POR CONSTRUCCIÓN
 * ELÉCTRICA: una entrada digital no puede mandarle nada a la fuente.
 *
 * ⚠️ Antes de cablear: confirmar en el manual de TU fuente los pines, si el
 * contacto es NA o NC (`invertido`) y si el control CNC ya usa esa salida.
 * Lo hace un electricista, con la máquina sin tensión.
 */
const EJEMPLO_CONTACTOS = {
  _leeme: [
    'Módulo de entradas digitales Modbus TCP cableado a las salidas de',
    'contacto seco del conector CTRL de la fuente (falla y estado).',
    'registro = número de entrada del módulo (suele empezar en 0).',
    'invertido = true si el contacto es normalmente cerrado (NC).',
    'Sin protocolo de la fuente: sólo se sabe si emite y si está en falla.',
  ],
  adaptador: 'modbus-tcp',
  kort: { url: 'http://localhost:4321', token: '' },
  maquinaId: 'laser-3kw',
  intervaloMs: 1000,
  cola: { ruta: 'data/pasarela/cola.jsonl', maxMB: 200 },
  modbus: { host: '192.168.1.60', puerto: 502, unidad: 1, timeoutMs: 3000 },
  campos: {},
  estado: {
    contactos: {
      alarma: { fn: 'discreta', registro: null, invertido: false },
      produciendo: { fn: 'discreta', registro: null, invertido: false },
    },
  },
  alarma: { fn: 'discreta', registro: null, invertido: false, origen: 'fuente', mapa: { 1: 'Falla de la fuente (contacto CTRL)' } },
};

/**
 * La variante para el taller de KORT: control Raytools XC3000S. El control
 * maneja la baliza de tres colores con salidas de 24 V (manual de puesta en
 * marcha XC3000S, §7.6.12: rojo DO13, amarillo DO14, verde DO15, por
 * defecto). Un módulo de entradas digitales aisladas leyendo esas tres
 * salidas EN PARALELO con las lámparas da el estado de la máquina sin tocar
 * el control, la fuente ni ningún protocolo.
 *
 * ⚠️ Qué color significa qué lo configura el control (§7.6.12): confirmalo
 * mirando la baliza en cada situación antes de confiar en el mapa. Amarillo
 * suele ser "pausa o espera": por eso va como `pausada`, que suma a tiempo
 * ocioso igual que `inactiva`. Lo cablea un electricista, sin tensión,
 * verificando que el módulo tome 24 V y que no cargue las salidas del control.
 */
export const EJEMPLO_BALIZA = {
  _leeme: [
    'Raytools XC3000S: tres entradas del módulo en paralelo con la baliza.',
    'registro = número de entrada del módulo (suele empezar en 0).',
    'Confirmá qué color usa el control para cada estado antes de confiar.',
    'Sin luz encendida = inactiva. Rojo le gana a todo.',
  ],
  adaptador: 'modbus-tcp',
  kort: { url: 'http://localhost:4321', token: '' },
  maquinaId: 'laser-3kw',
  intervaloMs: 1000,
  cola: { ruta: 'data/pasarela/cola.jsonl', maxMB: 200 },
  modbus: { host: '192.168.1.60', puerto: 502, unidad: 1, timeoutMs: 3000 },
  campos: {},
  estado: {
    contactos: {
      alarma: { fn: 'discreta', registro: null, _color: 'rojo (DO13)' },
      pausada: { fn: 'discreta', registro: null, _color: 'amarillo (DO14)' },
      produciendo: { fn: 'discreta', registro: null, _color: 'verde (DO15)' },
    },
  },
  alarma: { fn: 'discreta', registro: null, origen: 'cnc', mapa: { 1: 'Baliza roja: alarma del control' } },
};

function cargarConfig(ruta) {
  const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));
  if ((cfg.adaptador || 'modbus-tcp') === 'modbus-tcp') {
    const hay = camposConfigurados(cfg).length
      || Number.isInteger(cfg.estado?.registro) || Number.isInteger(cfg.alarma?.registro)
      || Object.values(cfg.estado?.contactos || {}).some((d) => Number.isInteger(d?.registro));
    if (!hay) {
      throw new Error(
        `No hay ningún campo con dirección de registro en ${ruta}.\n` +
        'Cargá las direcciones del manual de tu equipo: sin eso este puente no tiene qué leer,\n' +
        'y publicar ceros sería peor que no publicar nada.'
      );
    }
  }
  return cfg;
}

/* ------------------------------------------------------------------ */
/* Muestra                                                             */
/* ------------------------------------------------------------------ */

/**
 * De valores por ruta al contrato. La fecha es la de LECTURA, no la de envío:
 * una muestra que pasó una hora en la cola tiene que caer en su minuto.
 */
export function armarMuestra(valores, cfg, ahora = new Date()) {
  const en = (ruta) => valores[ruta];
  const bloque = (prefijo, claves) => {
    const o = {};
    let hay = false;
    for (const k of claves) {
      const v = en(`${prefijo}.${k}`);
      // undefined = ese registro no está configurado. Va null y NUNCA 0: cero
      // es una lectura válida y confundirlas dibuja una máquina que no existe.
      o[k] = v === undefined ? null : v;
      if (v !== undefined) hay = true;
    }
    return hay ? o : null;
  };

  const alarma = valores._alarma || null;
  const deFuente = (cfg.alarma?.origen || 'fuente') === 'fuente';
  const potencia = en('laser.potenciaW');
  const estado =
    valores._estado ||
    (alarma && !deFuente ? 'alarma' : null) ||
    (potencia === undefined ? 'inactiva' : potencia > 0 ? 'produciendo' : 'inactiva');

  let laser = bloque('laser', ['potenciaW', 'tempC', 'horasEncendida', 'horasEmitiendo']);
  if (alarma && deFuente) laser = { ...(laser || { potenciaW: null, tempC: null, horasEncendida: null, horasEmitiendo: null }), alarma };

  return {
    id: randomUUID(),
    fecha: ahora.toISOString(),
    maquinaId: cfg.maquinaId || 'laser-3kw',
    estado,
    fuente: cfg.adaptador === 'modbus-tcp' || !cfg.adaptador ? 'modbus' : cfg.adaptador,
    potenciaPct: en('potenciaPct') ?? null,
    velocidadMMMin: en('velocidadMMMin') ?? null,
    ...(alarma && !deFuente ? { alarma } : {}),
    posicion: bloque('posicion', ['x', 'y', 'z']),
    laser,
  };
}

/* ------------------------------------------------------------------ */
/* Envío                                                               */
/* ------------------------------------------------------------------ */

export const LOTE_MAXIMO = 500;

/** Manda un lote. Devuelve { ok, status, reintentar, detalle }. */
export async function enviarLote(muestras, cfg, fetchImpl = fetch) {
  const base = cfg.kort?.url || 'http://localhost:4321';
  const token = process.env.KORT_MACHINE_TOKEN || cfg.kort?.token || '';
  try {
    const res = await fetchImpl(`${base}/api/telemetria/lote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { 'X-KORT-Machine-Token': token } : {}) },
      body: JSON.stringify({ muestras }),
    });
    const texto = await res.text();
    let cuerpo = null;
    try { cuerpo = JSON.parse(texto); } catch {}
    // 401/403: token o red mal configurados. Reintentar no lo arregla, pero
    // tampoco se tiran las muestras: se arregla la config y salen solas.
    return { ok: res.ok, status: res.status, reintentar: !res.ok, detalle: cuerpo || texto.slice(0, 200) };
  } catch (e) {
    return { ok: false, status: 0, reintentar: true, detalle: e.message };
  }
}

/**
 * Vacía la cola en orden, de a lotes. Para en el primer lote que no entra:
 * mandar el siguiente adelantaría el presente sobre el pasado.
 */
export async function vaciarCola(cola, enviar, { lote = LOTE_MAXIMO, maxLotes = 20 } = {}) {
  let enviadas = 0;
  let ultimo = null;
  for (let i = 0; i < maxLotes; i++) {
    const { muestras, hasta } = cola.leer(lote);
    if (!muestras.length) {
      if (hasta > cola.offset) cola.confirmar(hasta); // sólo había líneas rotas
      break;
    }
    ultimo = await enviar(muestras);
    if (!ultimo.ok) return { enviadas, pendiente: true, error: ultimo };
    cola.confirmar(hasta);
    enviadas += muestras.length;
  }
  return { enviadas, pendiente: cola.bytesPendientes > 0, error: null };
}

/* ------------------------------------------------------------------ */
/* Programa                                                            */
/* ------------------------------------------------------------------ */

async function explorar(cfg, desde, cantidad) {
  const cliente = new ModbusTCP(cfg.modbus || {});
  await cliente.conectar();
  console.log(`Leyendo ${cantidad} registros desde ${desde}. NO se publica nada.\n`);
  const buf = await cliente.leer('holding', desde, cantidad);
  for (let i = 0; i < cantidad; i++) {
    const u16 = buf.readUInt16BE(i * 2);
    const linea = [
      String(desde + i).padStart(6),
      String(u16).padStart(7),
      `0x${u16.toString(16).padStart(4, '0')}`,
    ];
    if (i + 1 < cantidad) {
      linea.push(`u32(mayor)=${String(buf.readUInt32BE(i * 2)).padStart(12)}`);
      const b = Buffer.alloc(4);
      buf.copy(b, 0, i * 2 + 2, i * 2 + 4);
      buf.copy(b, 2, i * 2, i * 2 + 2);
      linea.push(`u32(menor)=${String(b.readUInt32BE(0)).padStart(12)}`);
    }
    console.log(linea.join('  '));
  }
  console.log('\nCompará contra lo que muestra la pantalla del equipo para saber cuál es cuál.');
  cliente.cerrar();
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--ejemplo')) {
    const cual = args.includes('baliza') ? EJEMPLO_BALIZA : args.includes('contactos') ? EJEMPLO_CONTACTOS : EJEMPLO;
    console.log(JSON.stringify(cual, null, 2));
    return;
  }

  const ruta = args.find((a) => !a.startsWith('--'));
  if (!ruta) {
    console.error(
      'Uso:\n' +
      '  node scripts/puente-maquina.js --ejemplo > puente-maquina.json\n' +
      '  node scripts/puente-maquina.js --ejemplo contactos > puente-maquina.json\n' +
      '  node scripts/puente-maquina.js --ejemplo baliza > puente-maquina.json\n' +
      '  node scripts/puente-maquina.js puente-maquina.json\n' +
      '  node scripts/puente-maquina.js puente-maquina.json --leer 0 40\n'
    );
    process.exit(1);
  }

  const iLeer = args.indexOf('--leer');
  if (iLeer >= 0) {
    const cfg = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    await explorar(cfg, Number(args[iLeer + 1] || 0), Number(args[iLeer + 2] || 20));
    return;
  }

  const cfg = cargarConfig(ruta);
  const avisar = (texto) => process.stderr.write(`\n${texto}\n`);
  const adaptador = crearAdaptador(cfg, { alAvisar: avisar });
  const cola = new ColaPersistente({
    ruta: path.resolve(cfg.cola?.ruta || 'data/pasarela/cola.jsonl'),
    maxBytes: Math.max(1, Number(cfg.cola?.maxMB) || 200) * 1024 * 1024,
  });
  const enviar = (m) => enviarLote(m, cfg);

  console.log(`Adaptador ${adaptador.nombre}, cada ${cfg.intervaloMs || 1000} ms. Cola en ${cola.ruta}. Ctrl+C para cortar.\n`);
  const cerrar = () => { adaptador.cerrar(); process.exit(0); };
  process.on('SIGINT', cerrar);
  process.on('SIGTERM', cerrar);

  // Reconexión con espera creciente: un equipo apagado no se martilla cada
  // segundo, y uno que vuelve se retoma solo sin reiniciar la pasarela.
  let esperaConexion = 0;
  let proximoIntento = 0;
  let ocupado = false;
  let ultimoError = '';

  const tick = async () => {
    if (ocupado) return; // un ciclo lento no se pisa con el siguiente
    ocupado = true;
    try {
      if (!adaptador.conectado && Date.now() >= proximoIntento) {
        try {
          await adaptador.conectar();
          esperaConexion = 0;
          avisar('Conectado al equipo.');
        } catch (e) {
          esperaConexion = Math.min(60000, Math.max(2000, esperaConexion * 2));
          proximoIntento = Date.now() + esperaConexion;
          avisar(`Sin conexión con el equipo (${e.message}). Reintento en ${Math.round(esperaConexion / 1000)} s.`);
        }
      }
      if (adaptador.conectado) {
        try {
          cola.agregar(armarMuestra(await adaptador.leer(), cfg));
        } catch (e) {
          // Sin lectura no hay muestra. El tablero mostrará "sin señal", que
          // es la verdad; inventar un "inactiva" no.
          avisar(`Lectura fallida: ${e.message}`);
        }
      }
      const r = await vaciarCola(cola, enviar);
      const pendienteKB = Math.round(cola.bytesPendientes / 1024);
      if (r.error) {
        const msg = `KORT no recibe (${r.error.status || 'sin red'}): ${typeof r.error.detalle === 'string' ? r.error.detalle : JSON.stringify(r.error.detalle)}`;
        if (msg !== ultimoError) avisar(`${msg}. Guardando en la cola.`);
        ultimoError = msg;
      } else if (ultimoError) {
        avisar('KORT volvió a recibir. Cola enviada.');
        ultimoError = '';
      }
      process.stdout.write(
        `\r${adaptador.conectado ? 'equipo OK ' : 'equipo -- '}` +
        `${r.error ? 'KORT --' : 'KORT OK'}  cola ${pendienteKB} KB` +
        `${cola.descartadas ? `  (${cola.descartadas} descartadas por tope)` : ''}` +
        `${cola.corruptas ? `  (${cola.corruptas} líneas rotas)` : ''}   `
      );
    } finally {
      ocupado = false;
    }
  };

  await tick();
  setInterval(tick, Math.max(200, cfg.intervaloMs || 1000));
}

/* Sólo corre si se lo invocó directamente. Sin esta guarda, importarlo desde
   un test abriría un socket contra la máquina del taller. */
const invocadoDirecto =
  process.argv[1] && /puente-maquina\.js$/.test(process.argv[1].replace(/\\/g, '/'));

if (invocadoDirecto) {
  main().catch((e) => {
    console.error(`\n${e.message}`);
    process.exit(1);
  });
}
