/**
 * KORT - Verificación de la API
 *
 * Levanta el servidor de verdad (Express + SQLite) sobre una carpeta temporal
 * y le pega por HTTP, como lo hace la interfaz. Lo que se prueba acá no es el
 * cálculo —eso es `tests/run.js`— sino lo que pasa entre el navegador y el
 * disco: que un guardado parcial no borre la calibración, que aprobar cree la
 * OT y reserve el retazo en una sola transacción, que dos tablets no se pisen
 * y que lo que entra de afuera (archivos, telemetría) no salga de su lugar.
 *
 *   node tests/api.js
 *
 * Nunca toca `data/` ni `salidas/`: las carpetas se crean en el temporal del
 * sistema y se borran al terminar, pase lo que pase.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';

import { makeShape, rect } from '../src/core/geometry.js';
import { DEFAULT_MATERIALS } from '../src/core/materials.js';
import { DEFAULT_MACHINE, DEFAULT_PLEGADORA } from '../src/core/cutting.js';
import { cotizarPresupuesto, DEFAULT_CONFIG } from '../src/core/pricing.js';
import { crearPlanProduccion } from '../src/core/produccion.js';
import { gruposCombinables, armarTanda } from '../src/core/tandas.js';
import { requerimientosDeCotizacion } from '../src/core/reposicion.js';

// Las rutas se fijan ANTES de importar el servidor: las lee al cargarse.
const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kort-api-'));
process.env.KORT_DATA_DIR = path.join(dirTmp, 'data');
process.env.KORT_SALIDAS_DIR = path.join(dirTmp, 'salidas');
delete process.env.KORT_MACHINE_TOKEN;
fs.mkdirSync(process.env.KORT_DATA_DIR, { recursive: true });

const { default: app } = await import('../server.js');
const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
const BASE = `http://127.0.0.1:${servidor.address().port}/api`;

let ok = 0;
let fallos = 0;
const errores = [];

async function test(nombre, fn) {
  try {
    await fn();
    ok++;
    console.log(`  \x1b[32m✓\x1b[0m ${nombre}`);
  } catch (e) {
    fallos++;
    errores.push({ nombre, e });
    console.log(`  \x1b[31m✗\x1b[0m ${nombre}`);
    console.log(`      ${e.message.split('\n')[0]}`);
  }
}

function grupo(t) {
  console.log(`\n\x1b[1m${t}\x1b[0m`);
}

/** Pedido JSON. Devuelve `{ status, body }` sin tirar en 4xx: eso es lo que se prueba. */
async function pedir(metodo, ruta, cuerpo, encabezados = {}) {
  const r = await fetch(BASE + ruta, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...encabezados },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let body;
  try { body = texto ? JSON.parse(texto) : null; } catch { body = texto; }
  return { status: r.status, body };
}

const CTX = { materiales: DEFAULT_MATERIALS, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA], config: DEFAULT_CONFIG };

/**
 * Un presupuesto armado igual que lo guarda `Cotizador.jsx`: precio, nesting,
 * requerimientos de chapa y plan de producción salen de la MISMA cotización.
 */
function presupuestoDePrueba({ retazoId } = {}) {
  const items = [
    { nombre: 'Placa base', origen: 'dxf', shape: makeShape(rect(0, 0, 300, 200)), materialId: 'acero-sae1010', espesor: 3, cantidad: 4, ...(retazoId ? { retazoId } : {}) },
    { nombre: 'Tapa', origen: 'dxf', shape: makeShape(rect(0, 0, 150, 100)), materialId: 'acero-sae1010', espesor: 3, cantidad: 6 },
  ];
  const coti = cotizarPresupuesto({ items }, CTX);
  return {
    cliente: 'Cliente de prueba',
    estado: 'enviado',
    items,
    resumen: coti.resumen,
    requerimientosChapa: requerimientosDeCotizacion(coti),
    planProduccion: crearPlanProduccion(coti, items),
  };
}

try {
  /* ================================================================== */
  grupo('Documentos de configuración');

  await test('la base nueva arranca con materiales, máquinas y config de fábrica', async () => {
    const mat = await pedir('GET', '/materiales');
    assert.equal(mat.status, 200);
    assert.ok(Array.isArray(mat.body) && mat.body.length > 0);
    assert.ok(mat.body.every((m) => m.procesos && Object.keys(m.procesos).length), 'todo material trae tablas por gas');
    const maq = await pedir('GET', '/maquinas');
    assert.ok(maq.body.some((m) => m.id === DEFAULT_MACHINE.id));
    const cfg = await pedir('GET', '/config');
    assert.equal(typeof cfg.body.comercial?.margen, 'number');
  });

  await test('PUT /config parcial FUSIONA: no borra empresa ni estructura', async () => {
    const antes = (await pedir('GET', '/config')).body;
    const r = await pedir('PUT', '/config', { comercial: { margen: 50 } });
    assert.equal(r.status, 200);
    const despues = (await pedir('GET', '/config')).body;
    assert.equal(despues.comercial.margen, 50);
    assert.deepEqual(despues.empresa, antes.empresa, 'la empresa sobrevive');
    assert.deepEqual(despues.estructura, antes.estructura, 'la estructura de costos sobrevive');
    assert.deepEqual(despues.produccion, antes.produccion, 'producción sobrevive');
    await pedir('PUT', '/config', { comercial: { margen: antes.comercial.margen } });
  });

  await test('PUT /config rechaza lo que no es un objeto', async () => {
    assert.equal((await pedir('PUT', '/config', [1, 2])).status, 400);
  });

  await test('materiales vacíos o sin id no se guardan', async () => {
    const antes = (await pedir('GET', '/materiales')).body.length;
    assert.equal((await pedir('PUT', '/materiales', [])).status, 400);
    assert.equal((await pedir('PUT', '/materiales', [{ nombre: 'sin id', procesos: { O2: [] } }])).status, 400);
    assert.equal((await pedir('GET', '/materiales')).body.length, antes, 'no se tocó nada');
  });

  await test('un material sin tablas por gas no se guarda (dejaría al cotizador sin calcular)', async () => {
    const mats = (await pedir('GET', '/materiales')).body;
    const roto = mats.map((m, i) => (i === 0 ? { ...m, procesos: {} } : m));
    const r = await pedir('PUT', '/materiales', roto);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /tablas de corte por gas/);
  });

  await test('restaurar de fábrica sólo acepta tablas conocidas', async () => {
    assert.equal((await pedir('POST', '/restaurar', { tabla: 'presupuestos' })).status, 400);
    assert.equal((await pedir('POST', '/restaurar', { tabla: 'maquinas' })).status, 200);
  });

  /* ================================================================== */
  grupo('Presupuestos y numeración');

  let presupuesto;
  await test('crear un presupuesto le asigna número correlativo del servidor', async () => {
    const a = await pedir('POST', '/presupuestos', presupuestoDePrueba());
    const b = await pedir('POST', '/presupuestos', presupuestoDePrueba());
    assert.equal(a.status, 201);
    assert.ok(a.body.id && a.body.numero);
    assert.notEqual(a.body.numero, b.body.numero);
    presupuesto = a.body;
    await pedir('DELETE', `/presupuestos/${b.body.id}`);
  });

  await test('el presupuesto vuelve igual: plan de producción y requerimientos intactos', async () => {
    const r = await pedir('GET', `/presupuestos/${presupuesto.id}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.planProduccion?.programas?.length >= 1);
    assert.ok(r.body.requerimientosChapa.length >= 1);
    assert.equal(r.body.resumen.total, presupuesto.resumen.total);
  });

  await test('un id inexistente da 404 y un recurso desconocido también', async () => {
    assert.equal((await pedir('GET', '/presupuestos/no-existe')).status, 404);
    assert.equal((await pedir('GET', '/facturas')).status, 404);
  });

  await test('no se puede aprobar un presupuesto "a mano" sin crear la OT', async () => {
    const r = await pedir('PUT', `/presupuestos/${presupuesto.id}`, { estado: 'aprobado' });
    assert.equal(r.status, 409);
    assert.equal((await pedir('GET', `/presupuestos/${presupuesto.id}`)).body.estado, 'enviado');
  });

  await test('el servidor fecha cada cambio de estado y el navegador no puede reescribirlo', async () => {
    const a = (await pedir('POST', '/presupuestos', { ...presupuestoDePrueba(), estado: 'borrador',
      historialEstados: [{ estado: 'enviado', fecha: '2020-01-01T00:00:00Z' }], seguimiento: [{ fecha: '2020-01-01', nota: 'falso' }] })).body;
    assert.deepEqual(a.historialEstados.map((h) => h.estado), ['borrador'], 'el historial lo arma el servidor');
    assert.equal(a.seguimiento, undefined);
    const b = (await pedir('PUT', `/presupuestos/${a.id}`, { estado: 'enviado', historialEstados: [] })).body;
    assert.deepEqual(b.historialEstados.map((h) => h.estado), ['borrador', 'enviado']);
    assert.ok(Date.now() - new Date(b.historialEstados[1].fecha) < 60000);
    // Guardar sin cambiar estado (el cotizador manda todo) no agrega nada
    const c = (await pedir('PUT', `/presupuestos/${a.id}`, { ...b, cliente: 'Otro nombre' })).body;
    assert.equal(c.historialEstados.length, 2);

    const s = await pedir('POST', `/presupuestos/${a.id}/seguimiento`, { nota: 'Dijo que lo ve el lunes', proximoContacto: '2026-12-14' });
    assert.equal(s.status, 200);
    assert.equal(s.body.seguimiento.length, 1);
    assert.equal(s.body.proximoContacto, '2026-12-14');
    // El cotizador guarda el presupuesto entero con una copia vieja: no borra el contacto
    const d = (await pedir('PUT', `/presupuestos/${a.id}`, { ...b, seguimiento: [] })).body;
    assert.equal(d.seguimiento.length, 1);
    assert.equal((await pedir('POST', `/presupuestos/${a.id}/seguimiento`, { proximoContacto: 'mañana' })).status, 400);
    assert.equal((await pedir('PUT', `/presupuestos/${a.id}`, { estado: 'rechazado', motivoPerdida: 'inventado' })).status, 400);
    const e = (await pedir('PUT', `/presupuestos/${a.id}`, { estado: 'rechazado', motivoPerdida: 'precio' })).body;
    assert.equal(e.proximoContacto, null, 'uno perdido ya no espera llamado');
    assert.equal(e.historialEstados.at(-1).estado, 'rechazado');
    await pedir('DELETE', `/presupuestos/${a.id}`);
  });

  await test('la búsqueda encuentra el presupuesto por cliente', async () => {
    const r = await pedir('GET', '/presupuestos?q=cliente%20de%20prueba');
    assert.ok(r.body.some((p) => p.id === presupuesto.id));
  });

  /* ================================================================== */
  grupo('Aprobación → orden de trabajo');

  let orden;
  await test('aprobar crea la OT con la foto del plan vendido y marca el presupuesto', async () => {
    const r = await pedir('POST', '/ordenes/aprobar', { presupuestoId: presupuesto.id });
    assert.equal(r.status, 201);
    orden = r.body.orden;
    assert.ok(orden.numero);
    assert.equal(orden.estado, 'pendiente');
    assert.deepEqual(orden.planProduccion, presupuesto.planProduccion, 'la OT no recalcula el trabajo vendido');
    assert.deepEqual(orden.requerimientosChapa, presupuesto.requerimientosChapa);
    assert.equal((await pedir('GET', `/presupuestos/${presupuesto.id}`)).body.estado, 'aprobado');
  });

  await test('la OT no guarda costos ni margen del presupuesto en sus ítems', async () => {
    for (const it of orden.items) {
      assert.equal(it.costos, undefined);
      assert.equal(it.precio, undefined);
    }
  });

  await test('aprobar dos veces (respuesta perdida, reintento) no duplica la OT', async () => {
    const r = await pedir('POST', '/ordenes/aprobar', { presupuestoId: presupuesto.id });
    assert.equal(r.status, 200);
    assert.equal(r.body.repetido, true);
    assert.equal(r.body.orden.id, orden.id);
    const ots = (await pedir('GET', '/ordenes')).body.filter((o) => o.presupuestoId === presupuesto.id);
    assert.equal(ots.length, 1);
  });

  await test('aprobar sin presupuestoId es 400 y uno inexistente es 404', async () => {
    assert.equal((await pedir('POST', '/ordenes/aprobar', {})).status, 400);
    assert.equal((await pedir('POST', '/ordenes/aprobar', { presupuestoId: 'nada' })).status, 404);
  });

  /* ================================================================== */
  grupo('Taller y calidad (una acción por pedido)');

  await test('clasificar una pieza persiste y queda firmada por el operario', async () => {
    const programa = orden.planProduccion.programas[0];
    const r = await pedir('PUT', `/ordenes/${orden.id}/taller`,
      { tipo: 'clasificar', programaId: programa.id, chapaIndice: 0, piezaIndice: 0, estado: 'retirada' },
      { 'x-kort-operario': '  Operario\t\tde   prueba ' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const guardada = (await pedir('GET', `/ordenes/${orden.id}`)).body;
    assert.ok(guardada.taller, 'el estado de taller quedó guardado');
    assert.match(JSON.stringify(guardada.taller), /"Operario de prueba"/, 'el operario queda saneado en una línea');
  });

  await test('dos acciones seguidas sobre piezas distintas no se pisan', async () => {
    const programa = orden.planProduccion.programas[0];
    const base = { tipo: 'clasificar', programaId: programa.id, chapaIndice: 0 };
    await pedir('PUT', `/ordenes/${orden.id}/taller`, { ...base, piezaIndice: 1, estado: 'retirada' });
    await pedir('PUT', `/ordenes/${orden.id}/taller`, { ...base, piezaIndice: 2, estado: 'retirada' });
    const piezas = (await pedir('GET', `/ordenes/${orden.id}`)).body.taller.corte.programas[programa.id].piezas;
    // Las tres clasificaciones (0, 1 y 2) tienen que seguir ahí.
    for (const clave of ['0:0', '0:1', '0:2']) assert.equal(piezas[clave]?.estado, 'retirada', clave);
  });

  await test('confirmar la chapa física guarda el retazo UNA vez aunque se reintente', async () => {
    const programa = orden.planProduccion.programas[0];
    const chapa = programa.layout[0];
    const evento = { tipo: 'confirmar-chapa', programaId: programa.id, chapaIndice: 0, origen: 'chapa-nueva',
      lote: 'L-1', ubicacion: 'Rack A', w: chapa.w, h: chapa.h, guardarRetazo: true };
    const a = await pedir('PUT', `/ordenes/${orden.id}/taller`, evento);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const b = await pedir('PUT', `/ordenes/${orden.id}/taller`, evento);
    assert.equal(b.status, 200, 'el reintento idéntico no es un error');
    const origen = `OT:${orden.id}:${programa.id}:0`;
    const deEsta = (await pedir('GET', '/retazos')).body.filter((r) => r.origen === origen);
    assert.ok(deEsta.length <= 1, 'nunca se da de alta dos veces la misma franja');
    if (b.body.taller.corte.programas[programa.id].chapas[0].guardarRetazo) assert.equal(deEsta.length, 1);
    const distinto = await pedir('PUT', `/ordenes/${orden.id}/taller`, { ...evento, lote: 'OTRO' });
    assert.equal(distinto.status, 400, 'una confirmación diferente exige corrección explícita');
  });

  await test('un evento de taller inválido es 400 y no rompe la orden', async () => {
    const r = await pedir('PUT', `/ordenes/${orden.id}/taller`, { tipo: 'inventado' });
    assert.equal(r.status, 400);
    assert.equal((await pedir('GET', `/ordenes/${orden.id}`)).status, 200);
  });

  await test('abrir una NC con posición rechaza la pieza en la MISMA transacción', async () => {
    const programa = orden.planProduccion.programas[0];
    const r = await pedir('PUT', `/ordenes/${orden.id}/calidad`, {
      tipo: 'abrir-no-conformidad', id: 'nc-api', itemIndice: 0, programaId: programa.id,
      chapaIndice: 0, piezaIndice: 3, causa: 'rebaba', accion: 'recortar', cantidad: 1, detalle: 'Canto',
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = (await pedir('GET', `/ordenes/${orden.id}`)).body;
    assert.ok(o.calidad.noConformidades['nc-api']);
    assert.match(JSON.stringify(o.taller), /rechazada/);
  });

  /* ================================================================== */
  grupo('Retazos: reserva, consumo y liberación');

  let retazoId;
  let ordenRetazo;
  await test('aprobar un presupuesto que usa un retazo lo reserva', async () => {
    retazoId = 'ret-api-1';
    const r = await pedir('PUT', '/retazos', [{ id: retazoId, materialId: 'acero-sae1010', espesor: 3, w: 1000, h: 800, cantidad: 4 }]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p = (await pedir('POST', '/presupuestos', presupuestoDePrueba({ retazoId }))).body;
    const a = await pedir('POST', '/ordenes/aprobar', { presupuestoId: p.id });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    // Se reserva una unidad de retazo por pieza del ítem (4 placas).
    assert.equal(a.body.reservadas, 4);
    ordenRetazo = a.body.orden;
    const ret = (await pedir('GET', '/retazos')).body.find((x) => x.id === retazoId);
    assert.equal(ret.reservas[0].ordenId, ordenRetazo.id);
  });

  await test('Stock no puede borrar ni achicar un retazo reservado', async () => {
    assert.equal((await pedir('PUT', '/retazos', [])).status, 409);
    const ret = (await pedir('GET', '/retazos')).body.find((x) => x.id === retazoId);
    assert.equal((await pedir('PUT', '/retazos', [{ ...ret, w: 500 }])).status, 409);
  });

  await test('un segundo presupuesto sobre el mismo retazo no se aprueba (409, sin OT)', async () => {
    const p = (await pedir('POST', '/presupuestos', presupuestoDePrueba({ retazoId }))).body;
    const a = await pedir('POST', '/ordenes/aprobar', { presupuestoId: p.id });
    assert.equal(a.status, 409);
    assert.equal((await pedir('GET', '/ordenes')).body.filter((o) => o.presupuestoId === p.id).length, 0);
    assert.notEqual((await pedir('GET', `/presupuestos/${p.id}`)).body.estado, 'aprobado');
  });

  await test('cancelar la OT libera el retazo y no vuelve a producción', async () => {
    const r = await pedir('PUT', `/ordenes/${ordenRetazo.id}`, { estado: 'cancelado' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ret = (await pedir('GET', '/retazos')).body.find((x) => x.id === retazoId);
    assert.equal(ret.reservas.length, 0);
    assert.equal((await pedir('PUT', `/ordenes/${ordenRetazo.id}`, { estado: 'corte' })).status, 409);
  });

  await test('pasar a corte consume el retazo reservado', async () => {
    const p = (await pedir('POST', '/presupuestos', presupuestoDePrueba({ retazoId }))).body;
    const a = (await pedir('POST', '/ordenes/aprobar', { presupuestoId: p.id })).body;
    const r = await pedir('PUT', `/ordenes/${a.orden.id}`, { estado: 'corte' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ret = (await pedir('GET', '/retazos')).body.find((x) => x.id === retazoId);
    // Las 4 unidades reservadas se descuentan del stock físico, no sólo de la reserva.
    assert.ok(!ret || ret.cantidad === 0, `quedaron ${ret?.cantidad} unidades en stock`);
  });

  await test('se reservan las unidades que usa el anidado, no una por pieza', async () => {
    const id = 'ret-api-L';
    const actuales = (await pedir('GET', '/retazos')).body;
    const r = await pedir('PUT', '/retazos', [...actuales, { id, materialId: 'acero-sae1010', espesor: 3, w: 1000, h: 800, cantidad: 3, recorte: { w: 600, h: 500, esquina: 'sup-der' } }]);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cuerpo = presupuestoDePrueba({ retazoId: id });
    cuerpo.items[0]._retazoUnidades = 1; // 4 placas en una sola unidad de la L
    const p = (await pedir('POST', '/presupuestos', cuerpo)).body;
    const a = await pedir('POST', '/ordenes/aprobar', { presupuestoId: p.id });
    assert.equal(a.status, 201, JSON.stringify(a.body));
    assert.equal(a.body.reservadas, 1);
    const ret = (await pedir('GET', '/retazos')).body.find((x) => x.id === id);
    assert.deepEqual(ret.recorte, { w: 600, h: 500, esquina: 'sup-der' }, 'la forma se guarda');
    // La forma de un retazo reservado tampoco se cambia desde Stock
    const todos = (await pedir('GET', '/retazos')).body.map((x) => (x.id === id ? { ...x, recorte: null } : x));
    assert.equal((await pedir('PUT', '/retazos', todos)).status, 409);
  });

  /* ================================================================== */
  grupo('Archivos generados');

  await test('un nombre con ../ no sale de la carpeta de salidas', async () => {
    const r = await pedir('POST', '/archivos', { nombre: '../../fuera.txt', carpeta: '../..', texto: 'x' });
    assert.equal(r.status, 200);
    assert.ok(!fs.existsSync(path.join(dirTmp, 'fuera.txt')));
    assert.ok(!fs.existsSync(path.join(dirTmp, '..', 'fuera.txt')));
    assert.ok(r.body.ruta.includes('salidas'), r.body.ruta);
  });

  await test('el archivo guardado aparece en la lista', async () => {
    await pedir('POST', '/archivos', { nombre: 'P-0001.dxf', carpeta: 'P-0001', texto: '0\nEOF\n' });
    const lista = (await pedir('GET', '/archivos')).body;
    assert.ok(lista.some((x) => x.nombre === 'P-0001/P-0001.dxf'));
  });

  /* ================================================================== */
  grupo('Telemetría');

  await test('acepta una muestra del puente local y la devuelve en el resumen', async () => {
    const r = await pedir('POST', '/telemetria', { estado: 'produciendo', potenciaPct: 80, programa: 'P-0001' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const t = (await pedir('GET', '/telemetria?horas=1')).body;
    assert.equal(t.contrato, 'kort.telemetria.v2');
    assert.ok(t.muestras.length >= 1);
  });

  await test('una lectura AUSENTE no se guarda como cero (posición y fuente)', async () => {
    // `null` = la pasarela dice "no lo sé". 0 mm es el cero de máquina y 0 W
    // es la fuente apagada: confundirlos dibuja el cabezal en la esquina.
    const r = await pedir('POST', '/telemetria', {
      estado: 'produciendo', posicion: { x: null, y: 120, z: null }, laser: { potenciaW: null, tempC: 24 },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.posicion.x, null);
    assert.equal(r.body.posicion.y, 120);
    assert.equal(r.body.laser.potenciaW, null);
  });

  await test('con token configurado, una muestra sin token se rechaza', async () => {
    process.env.KORT_MACHINE_TOKEN = 'secreto-de-prueba';
    try {
      assert.equal((await pedir('POST', '/telemetria', { estado: 'alarma' })).status, 403);
      const r = await pedir('POST', '/telemetria', { estado: 'inactiva' }, { 'X-KORT-Machine-Token': 'secreto-de-prueba' });
      assert.equal(r.status, 201);
    } finally {
      delete process.env.KORT_MACHINE_TOKEN;
    }
  });

  await test('un estado desconocido es 400, no una muestra inventada', async () => {
    assert.equal((await pedir('POST', '/telemetria', { estado: 'volando' })).status, 400);
  });

  await test('la pasarela reenvía un lote y NO se duplica', async () => {
    // La respuesta del primer envío "se perdió": la pasarela manda lo mismo.
    const base = Date.parse('2026-12-09T09:00:00Z');
    const muestras = Array.from({ length: 30 }, (_, i) => ({
      id: `pas-${i}`, fecha: new Date(base + i * 1000).toISOString(), estado: 'produciendo', maquinaId: 'laser-lote',
    }));
    const r1 = await pedir('POST', '/telemetria/lote', { muestras });
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body.nuevas, 30);
    const r2 = await pedir('POST', '/telemetria/lote', { muestras });
    assert.equal(r2.body.nuevas, 0);
    assert.equal(r2.body.duplicadas, 30);
  });

  await test('una muestra inválida no traba el lote entero', async () => {
    // Si se rechazara todo, la pasarela reintentaría la misma basura para
    // siempre y lo que viene detrás no llegaría nunca.
    const r = await pedir('POST', '/telemetria/lote', { muestras: [
      { id: 'v-1', estado: 'inactiva', maquinaId: 'laser-lote' },
      { id: 'v-2', estado: 'volando', maquinaId: 'laser-lote' },
      { id: 'v-3', estado: 'pausada', maquinaId: 'laser-lote' },
    ] });
    assert.equal(r.status, 200);
    assert.equal(r.body.nuevas, 2);
    assert.equal(r.body.rechazadas, 1);
    assert.equal(r.body.rechazos[0].indice, 1);
  });

  await test('el lote pide el mismo token que la muestra suelta, y tiene tope', async () => {
    process.env.KORT_MACHINE_TOKEN = 'secreto-de-prueba';
    try {
      assert.equal((await pedir('POST', '/telemetria/lote', { muestras: [{ estado: 'alarma' }] })).status, 403);
    } finally {
      delete process.env.KORT_MACHINE_TOKEN;
    }
    const muchas = Array.from({ length: 501 }, () => ({ estado: 'inactiva' }));
    assert.equal((await pedir('POST', '/telemetria/lote', { muestras: muchas })).status, 413);
    assert.equal((await pedir('POST', '/telemetria/lote', { otra: 1 })).status, 400);
  });

  await test('el tablero recibe paradas, alarmas y horas de haz', async () => {
    const t = (await pedir('GET', '/telemetria?horas=1')).body;
    assert.ok(t.actividad, 'falta el bloque de actividad');
    assert.ok(Array.isArray(t.actividad.episodios));
    assert.ok(Array.isArray(t.actividad.alarmas));
    assert.ok('fuente' in t.actividad.emision);
    assert.ok('segundos' in t.actividad.sinSenal);
  });

  /* ================================================================== */
  grupo('Respaldo, búsqueda y consultas');

  await test('el respaldo exporta e importa sin perder presupuestos', async () => {
    const resp = (await pedir('GET', '/respaldo')).body;
    const cuantos = (await pedir('GET', '/presupuestos')).body.length;
    assert.equal((await pedir('POST', '/respaldo', resp)).status, 200);
    assert.equal((await pedir('GET', '/presupuestos')).body.length, cuantos);
  });

  await test('los parámetros numéricos raros no rompen las consultas', async () => {
    for (const ruta of ['/bitacora?limite=abc', '/precios?limite=-5', '/precios/variacion?dias=1e9', '/buscar?q=placa&limite=0']) {
      assert.equal((await pedir('GET', ruta)).status, 200, ruta);
    }
  });

  await test('la página no tiene eval; sólo el trabajador de STEP lo tiene, y sin salir de esta máquina', async () => {
    const RAIZ_WEB = BASE.replace(/\/api$/, '');
    const pagina = await fetch(RAIZ_WEB + '/');
    const cspPagina = pagina.headers.get('content-security-policy') || '';
    assert.doesNotMatch(cspPagina, /unsafe-eval/, 'la página no puede evaluar código');
    const dirAssets = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web-dist', 'assets');
    const trabajador = fs.existsSync(dirAssets) && fs.readdirSync(dirAssets).find((f) => /^step-trabajador-.+\.js$/.test(f));
    if (!trabajador) return; // sin build no hay qué servir; el e2e lo prueba compilado
    const r = await fetch(RAIZ_WEB + '/assets/' + trabajador);
    assert.equal(r.status, 200);
    const csp = r.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'/);
    assert.match(csp, /connect-src 'self'/);
  });

  await test('estadísticas, estructura y agenda responden', async () => {
    for (const ruta of ['/estadisticas', '/estructura', '/agenda']) {
      assert.equal((await pedir('GET', ruta)).status, 200, ruta);
    }
  });
  /* ================================================================== */
  grupo('Tandas: varias OT en la misma chapa');

  const placaT = { nombre: 'Placa tanda', shape: makeShape(rect(0, 0, 500, 400)), materialId: 'acero-sae1010', espesor: 2, cantidad: 10 };
  async function otParaTanda() {
    const items = [placaT];
    const coti = cotizarPresupuesto({ items }, CTX);
    const pres = await pedir('POST', '/presupuestos', {
      cliente: { nombre: 'Tanda' }, estado: 'enviado', items,
      planProduccion: crearPlanProduccion(coti, items, items.map((i) => i.shape)),
      requerimientosChapa: requerimientosDeCotizacion(coti),
    });
    return (await pedir('POST', '/ordenes/aprobar', { presupuestoId: pres.body.id })).body.orden;
  }
  const otT1 = await otParaTanda();
  const otT2 = await otParaTanda();
  const opts = { separacion: DEFAULT_CONFIG.produccion.separacionPiezas, margen: DEFAULT_CONFIG.produccion.margenChapa };
  const grupoT = gruposCombinables([otT1, otT2])[0];
  const armada = armarTanda(grupoT.miembros, [otT1, otT2], opts);
  let tandaId;

  await test('una tanda tocada a mano se rechaza y no marca ninguna OT', async () => {
    const roto = JSON.parse(JSON.stringify(armada.tanda.layout));
    roto[0].piezas.pop();
    const r = await pedir('POST', '/tandas', { miembros: grupoT.miembros, layout: roto });
    assert.equal(r.status, 409);
    const o = (await pedir('GET', `/ordenes/${otT1.id}`)).body;
    assert.equal(o.taller?.corte?.programas?.[grupoT.miembros[0].programaId]?.tanda, undefined);
  });

  await test('armar la tanda marca las dos OT; reintentar no arma otra', async () => {
    const r = await pedir('POST', '/tandas', { miembros: grupoT.miembros, layout: armada.tanda.layout });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    tandaId = r.body.tanda.id;
    assert.equal(r.body.tanda.chapasDespues, 3);
    const o = (await pedir('GET', `/ordenes/${otT1.id}`)).body;
    assert.equal(o.taller.corte.programas[grupoT.miembros[0].programaId].tanda.id, tandaId);
    const otra = await pedir('POST', '/tandas', { miembros: grupoT.miembros, layout: armada.tanda.layout });
    assert.equal(otra.status, 200);
    assert.equal(otra.body.repetido, true);
    assert.equal((await pedir('GET', '/tandas')).body.filter((t) => t.estado !== 'deshecha').length, 1);
  });

  await test('una OT en tanda no se borra ni confirma su chapa por su cuenta', async () => {
    assert.equal((await pedir('DELETE', `/ordenes/${otT1.id}`)).status, 409);
    const r = await pedir('PUT', `/ordenes/${otT1.id}/taller`, { tipo: 'confirmar-chapa', programaId: grupoT.miembros[0].programaId, chapaIndice: 0, origen: 'chapa-nueva' });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /tanda/);
  });

  await test('confirmar la chapa de la tanda reparte el material y da de alta la franja una vez', async () => {
    const cuerpo = { chapaIndice: 2, origen: 'chapa-nueva', lote: 'L1', guardarRetazo: true };
    const r = await pedir('PUT', `/tandas/${tandaId}/chapa`, cuerpo);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await pedir('PUT', `/tandas/${tandaId}/chapa`, cuerpo); // respuesta perdida
    const retazos = (await pedir('GET', '/retazos')).body.filter((x) => x.origen === `TANDA:${tandaId}:2`);
    assert.equal(retazos.length, 1);
    const o = (await pedir('GET', `/ordenes/${otT1.id}`)).body;
    const ct = o.taller.corte.programas[grupoT.miembros[0].programaId].consumoTanda;
    assert.ok(ct.confirmadas <= 1 && ct.chapas >= 1);
  });

  await test('con chapa confirmada la tanda ya no se deshace', async () => {
    const r = await pedir('DELETE', `/tandas/${tandaId}`);
    assert.equal(r.status, 409);
  });

  /* ================================================================== */
  grupo('Usuarios, roles y la clave del taller');

  /* `http` y no `fetch`: fetch no deja elegir el Host, y "esta PC" se decide
     por IP + Host. Con Host de la LAN el pedido es de una tablet. */
  const LAN = 'kort.local:4321';
  function pedirLan(metodo, ruta, { cuerpo, cookie, host = LAN } = {}) {
    return new Promise((resolve, reject) => {
      const datos = cuerpo === undefined ? null : JSON.stringify(cuerpo);
      const req = http.request({
        host: '127.0.0.1', port: servidor.address().port, path: '/api' + ruta, method: metodo,
        headers: {
          Host: host,
          ...(datos ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(datos) } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
      }, (res) => {
        let texto = '';
        res.on('data', (c) => { texto += c; });
        res.on('end', () => {
          let body = null;
          try { body = JSON.parse(texto); } catch { body = texto; }
          resolve({ status: res.statusCode, body, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] || null, setCookie: res.headers['set-cookie']?.[0] || '' });
        });
      });
      req.on('error', reject);
      if (datos) req.write(datos);
      req.end();
    });
  }
  const claveTaller = fs.readFileSync(path.join(process.env.KORT_DATA_DIR, 'clave-taller.txt'), 'utf8').trim();
  const tablet = (await pedirLan('POST', '/acceso', { cuerpo: { clave: claveTaller } })).cookie;

  await test('sin usuarios todo sigue como antes: la clave del taller da acceso completo', async () => {
    const a = (await pedirLan('GET', '/acceso', { cookie: tablet })).body;
    assert.equal(a.hayUsuarios, false);
    assert.equal(a.rol, 'dueno');
    assert.equal((await pedirLan('PUT', '/config', { cuerpo: { comercial: {} }, cookie: tablet })).status, 200);
  });

  await test('el primer usuario tiene que ser dueño y la contraseña corta se rechaza', async () => {
    assert.equal((await pedir('POST', '/usuarios', { usuario: 'pepe', nombre: 'Pepe', rol: 'operario', clave: 'secreta1' })).status, 400);
    assert.equal((await pedir('POST', '/usuarios', { usuario: 'santi', nombre: 'Santiago', rol: 'dueno', clave: '123' })).status, 400);
    assert.equal((await pedir('POST', '/usuarios', { usuario: 'con espacio', nombre: 'X', rol: 'dueno', clave: 'secreta1' })).status, 400);
    const r = await pedir('POST', '/usuarios', { usuario: 'Santi', nombre: 'Santiago', rol: 'dueno', clave: 'secreta1' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.usuario, 'santi', 'el usuario se guarda en minúsculas');
    assert.equal(r.body.hash, undefined, 'el hash nunca sale de la base');
    assert.equal((await pedir('POST', '/usuarios', { usuario: 'santi', nombre: 'Otro', rol: 'dueno', clave: 'secreta1' })).status, 409);
    for (const [usuario, rol] of [['marta', 'oficina'], ['pepe', 'operario']]) {
      assert.equal((await pedir('POST', '/usuarios', { usuario, nombre: usuario, rol, clave: 'secreta1' })).status, 201);
    }
  });

  await test('con usuarios, esta PC sigue entrando como dueño y la clave del taller baja a operario', async () => {
    const local = (await pedir('GET', '/acceso')).body;
    assert.equal(local.rol, 'dueno');
    assert.equal(local.origen, 'local');
    const a = (await pedirLan('GET', '/acceso', { cookie: tablet })).body;
    assert.equal(a.rol, 'operario');
    assert.equal(a.origen, 'clave');
    assert.equal((await pedirLan('GET', '/presupuestos', { cookie: tablet })).status, 200, 'el operario lee');
    const r = await pedirLan('PUT', '/config', { cuerpo: { comercial: { margen: 1 } }, cookie: tablet });
    assert.equal(r.status, 403);
    assert.equal(r.body.codigo, 'sin-permiso');
  });

  await test('contraseña mala no entra y no dice si el usuario existe', async () => {
    const malaClave = await pedirLan('POST', '/sesion', { cuerpo: { usuario: 'santi', clave: 'nope-nope' } });
    const noExiste = await pedirLan('POST', '/sesion', { cuerpo: { usuario: 'nadie', clave: 'nope-nope' } });
    assert.equal(malaClave.status, 401);
    assert.equal(noExiste.status, 401);
    assert.equal(malaClave.body.error, noExiste.body.error);
  });

  const entrar = async (usuario) => {
    const r = await pedirLan('POST', '/sesion', { cuerpo: { usuario, clave: 'secreta1' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.setCookie, /HttpOnly/);
    assert.match(r.setCookie, /SameSite=Strict/);
    return r.cookie;
  };
  const duenio = await entrar('SANTI');
  const oficina = await entrar('marta');
  const operario = await entrar('pepe');

  await test('cada rol puede lo suyo: oficina cotiza, operario sólo el taller, dueño todo', async () => {
    const acceso = (await pedirLan('GET', '/acceso', { cookie: oficina })).body;
    assert.equal(acceso.usuario.nombre, 'marta');
    assert.equal(acceso.capacidades.usuarios, false);
    assert.equal(acceso.capacidades.cotizar, true);
    assert.equal((await pedirLan('PUT', '/config', { cuerpo: { comercial: {} }, cookie: oficina })).status, 200);
    assert.equal((await pedirLan('POST', '/clientes', { cuerpo: { nombre: 'Cliente de oficina' }, cookie: oficina })).status, 201);
    for (const [m, r, c] of [['GET', '/usuarios'], ['GET', '/respaldo'], ['POST', '/respaldo', {}], ['POST', '/restaurar', { tabla: 'config' }], ['PUT', '/maquinas', []]]) {
      assert.equal((await pedirLan(m, r, { cuerpo: c, cookie: oficina })).status, 403, `oficina ${m} ${r}`);
    }
    assert.equal((await pedirLan('POST', '/clientes', { cuerpo: { nombre: 'X' }, cookie: operario })).status, 403);
    assert.equal((await pedirLan('DELETE', '/presupuestos/x', { cookie: operario })).status, 403);
    assert.equal((await pedirLan('GET', '/usuarios', { cookie: duenio })).status, 200);
  });

  await test('el operario mueve la OT de etapa pero no reescribe ítems ni la cancela', async () => {
    const p = (await pedir('POST', '/presupuestos', presupuestoDePrueba())).body;
    const ot = (await pedir('POST', '/ordenes/aprobar', { presupuestoId: p.id })).body.orden;
    assert.equal((await pedirLan('PUT', `/ordenes/${ot.id}`, { cuerpo: { items: [] }, cookie: operario })).status, 403);
    assert.equal((await pedirLan('PUT', `/ordenes/${ot.id}`, { cuerpo: { estado: 'cancelado' }, cookie: operario })).status, 403);
    const r = await pedirLan('PUT', `/ordenes/${ot.id}`, { cuerpo: { estado: 'corte' }, cookie: operario });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // La bitácora firma con el usuario de verdad, aunque el navegador diga otro nombre.
    const b = (await pedir('GET', '/bitacora')).body;
    const fila = b.find((x) => x.entidad === 'ordenes' && x.entidad_id === ot.id && x.operario === 'pepe');
    assert.ok(fila, 'firma pepe');
    assert.ok(fila.usuario_id, 'con usuario_id');
  });

  await test('no se puede quedar sin dueño activo', async () => {
    const lista = (await pedir('GET', '/usuarios')).body;
    const santi = lista.find((u) => u.usuario === 'santi');
    assert.equal((await pedir('PUT', `/usuarios/${santi.id}`, { rol: 'oficina' })).status, 409);
    assert.equal((await pedir('PUT', `/usuarios/${santi.id}`, { activo: false })).status, 409);
  });

  await test('desactivar a un usuario o cambiarle la contraseña corta su sesión', async () => {
    const lista = (await pedir('GET', '/usuarios')).body;
    const pepe = lista.find((u) => u.usuario === 'pepe');
    assert.ok(pepe.sesiones >= 1);
    assert.equal((await pedir('PUT', `/usuarios/${pepe.id}`, { activo: false })).status, 200);
    assert.equal((await pedirLan('GET', '/presupuestos', { cookie: operario })).status, 401);
    assert.equal((await pedirLan('POST', '/sesion', { cuerpo: { usuario: 'pepe', clave: 'secreta1' } })).status, 401);
    const marta = lista.find((u) => u.usuario === 'marta');
    assert.equal((await pedir('PUT', `/usuarios/${marta.id}`, { clave: 'nueva-clave' })).status, 200);
    assert.equal((await pedirLan('GET', '/presupuestos', { cookie: oficina })).status, 401);
  });

  await test('cada uno cambia su contraseña sabiendo la actual, sin cerrar su propia sesión', async () => {
    assert.equal((await pedirLan('PUT', '/sesion/clave', { cuerpo: { actual: 'mal', nueva: 'otra-clave' }, cookie: duenio })).status, 401);
    assert.equal((await pedirLan('PUT', '/sesion/clave', { cuerpo: { actual: 'secreta1', nueva: 'otra-clave' }, cookie: duenio })).status, 200);
    assert.equal((await pedirLan('GET', '/usuarios', { cookie: duenio })).status, 200);
  });

  await test('pedir usuario en esta PC exige estar adentro como dueño, y después se cumple', async () => {
    assert.equal((await pedir('PUT', '/seguridad', { loginEnEstaPC: true })).status, 409, 'sin sesión, esta PC se dejaría afuera');
    const local = 'localhost';
    assert.equal((await pedirLan('PUT', '/seguridad', { cuerpo: { loginEnEstaPC: true }, cookie: duenio, host: local })).status, 200);
    const sinSesion = await pedirLan('GET', '/presupuestos', { host: local });
    assert.equal(sinSesion.status, 401);
    assert.equal((await pedirLan('GET', '/presupuestos', { host: local, cookie: duenio })).status, 200);
    assert.equal((await pedirLan('PUT', '/seguridad', { cuerpo: { loginEnEstaPC: false }, cookie: duenio, host: local })).status, 200);
    assert.equal((await pedir('GET', '/presupuestos')).status, 200);
  });

  await test('salir cierra la sesión en el servidor, no sólo la cookie', async () => {
    assert.equal((await pedirLan('DELETE', '/sesion', { cookie: duenio })).status, 200);
    assert.equal((await pedirLan('GET', '/usuarios', { cookie: duenio })).status, 401);
  });

  await test('el respaldo no lleva usuarios ni sesiones, y restaurarlo no los borra', async () => {
    const r = (await pedir('GET', '/respaldo')).body;
    assert.equal(r.usuarios, undefined);
    assert.equal(JSON.stringify(r).includes('scrypt$'), false);
    assert.equal((await pedir('POST', '/respaldo', r)).status, 200);
    assert.ok((await pedir('GET', '/usuarios')).body.length >= 3);
  });

} finally {
  await new Promise((ok) => servidor.close(ok));
  fs.rmSync(dirTmp, { recursive: true, force: true });
}

/* ================================================================== */

console.log(`\n${'─'.repeat(54)}`);
if (fallos === 0) {
  console.log(`\x1b[32m\x1b[1m  ${ok} verificaciones de API superadas.\x1b[0m\n`);
  process.exit(0);
} else {
  console.log(`\x1b[31m\x1b[1m  ${fallos} fallo(s) de ${ok + fallos} verificaciones de API\x1b[0m\n`);
  for (const { nombre, e } of errores) {
    console.log(`\x1b[31m▸ ${nombre}\x1b[0m`);
    console.log(`  ${e.stack?.split('\n').slice(0, 4).join('\n  ')}\n`);
  }
  process.exit(1);
}
