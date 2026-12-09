/**
 * KORT - Flujos críticos de la interfaz, en un navegador de verdad
 *
 * Levanta el servidor sobre una carpeta temporal, abre el bundle compilado
 * (`web-dist/`) en Chromium y recorre lo que se hace en el mostrador y en el
 * taller: cotizar, importar un DXF, guardar, pasar a producción y restaurar
 * un respaldo. Se prueba con el navegador y no con un DOM simulado porque el
 * cotizador dibuja en canvas (Konva, three) y eso en jsdom no existe: habría
 * que mockear justo lo que se quiere ver andando.
 *
 *   npm run build          (la interfaz tiene que estar compilada)
 *   npm run test:e2e
 *
 * La primera vez en una máquina nueva hace falta el navegador de Playwright:
 *   npx playwright install chromium
 * Si ya hay un Chromium instalado, se puede usar con KORT_CHROMIUM=/ruta.
 *
 * No entra en `npm test` a propósito: el núcleo y la API tienen que poder
 * correr en cualquier PC del taller, con o sin navegador de pruebas.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { generarDXF } from '../src/core/dxf-write.js';
import { makeShape, rect, circle } from '../src/core/geometry.js';
import { cotizarPresupuesto, DEFAULT_CONFIG } from '../src/core/pricing.js';
import { crearPlanProduccion } from '../src/core/produccion.js';
import { DEFAULT_MATERIALS } from '../src/core/materials.js';
import { DEFAULT_MACHINE, DEFAULT_PLEGADORA } from '../src/core/cutting.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!fs.existsSync(path.join(RAIZ, 'web-dist', 'index.html'))) {
  console.error('\n  Falta compilar la interfaz: corré  npm run build  y volvé a probar.\n');
  process.exit(1);
}

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error('\n  Falta Playwright: corré  npm install  (y la primera vez  npx playwright install chromium).\n');
  process.exit(1);
}

const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kort-e2e-'));
process.env.KORT_DATA_DIR = path.join(dirTmp, 'data');
process.env.KORT_SALIDAS_DIR = path.join(dirTmp, 'salidas');
fs.mkdirSync(process.env.KORT_DATA_DIR, { recursive: true });

const { default: app } = await import('../server.js');
const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
const URL_APP = `http://127.0.0.1:${servidor.address().port}/`;
const api = async (ruta, init) => (await fetch(URL_APP + 'api/' + ruta, init)).json();

/* `kort.local` apunta a esta misma máquina, pero con otro nombre: para el
   servidor es una tablet de la LAN (no es "esta PC"). */
const navegador = await chromium.launch({
  ...(process.env.KORT_CHROMIUM ? { executablePath: process.env.KORT_CHROMIUM } : {}),
  args: ['--host-resolver-rules=MAP kort.local 127.0.0.1'],
});
const pagina = await navegador.newPage({ viewport: { width: 1440, height: 900 } });
pagina.setDefaultTimeout(15000);

/* Un error de JavaScript o un 500 de la API es un fallo aunque la pantalla
   "se vea bien": así se escondió durante meses que restaurar un respaldo no
   andaba. Se juntan acá y cada test verifica que no haya nuevos. */
const erroresPagina = [];
pagina.on('pageerror', (e) => erroresPagina.push('JS: ' + e.message));
pagina.on('console', (m) => { if (m.type() === 'error') erroresPagina.push('consola: ' + m.text()); });
pagina.on('response', (r) => { if (r.status() >= 500) erroresPagina.push(`HTTP ${r.status()} ${r.url()}`); });

let ok = 0;
let fallos = 0;
const errores = [];

async function test(nombre, fn) {
  erroresPagina.length = 0;
  try {
    await fn();
    assert.deepEqual(erroresPagina, [], 'la página tiró errores');
    ok++;
    console.log(`  \x1b[32m✓\x1b[0m ${nombre}`);
  } catch (e) {
    fallos++;
    errores.push({ nombre, e });
    console.log(`  \x1b[31m✗\x1b[0m ${nombre}`);
    console.log(`      ${e.message.split('\n')[0]}`);
    const archivo = path.join(dirTmp, '..', `kort-e2e-${nombre.replace(/[^\w]+/g, '_').slice(0, 50)}.png`);
    await pagina.screenshot({ path: archivo }).catch(() => {});
    console.log(`      captura: ${archivo}`);
  }
}

function grupo(t) {
  console.log(`\n\x1b[1m${t}\x1b[0m`);
}

async function ir(ruta) {
  await pagina.goto(URL_APP + '#' + ruta);
  await pagina.locator('main').first().waitFor();
}

/** El toast de sonner: la única confirmación visible de que algo se guardó. */
async function esperarAviso(texto) {
  await pagina.locator('[data-sonner-toast]').filter({ hasText: texto }).first().waitFor();
}

/**
 * El input que va debajo de una etiqueta de `Campo`. No se usa getByLabel
 * porque `Campo` no asocia la etiqueta con el control (no hay htmlFor): para
 * Playwright, y para un lector de pantalla, el campo no tiene nombre.
 */
const campo = (etiqueta) => pagina.locator(
  `xpath=//label[normalize-space(.)="${etiqueta}"]/following-sibling::*[1]/descendant-or-self::*[self::input or self::textarea][1]`
).first();

const campoEn = (raiz, etiqueta) => raiz.locator(
  `xpath=.//label[normalize-space(.)="${etiqueta}"]/following-sibling::*[1]/descendant-or-self::*[self::input or self::textarea][1]`
).first();

/** "$ 12.000" → 12000 */
const pesos = (s) => Number(String(s).replace(/[^\d,]/g, '').replace(',', '.'));

try {
  /* ================================================================== */
  grupo('Todas las vistas abren');

  const VISTAS = ['/', '/cotizador', '/plegado', '/tarifario', '/presupuestos', '/ordenes', '/clientes',
    '/materiales', '/stock', '/maquina-en-vivo', '/maquinas', '/costos', '/config'];
  for (const ruta of VISTAS) {
    await test(`${ruta} se dibuja sin errores`, async () => {
      await ir(ruta);
      await pagina.waitForTimeout(400);
      const texto = (await pagina.locator('main').innerText()).trim();
      assert.ok(texto.length > 40, 'la vista quedó vacía');
    });
  }

  /* ================================================================== */
  grupo('Cotizador');

  const subtotal = () => pagina.getByText('Subtotal del ítem').locator('xpath=..').innerText().then(pesos);

  await test('arranca con una pieza cotizada y un precio mayor a cero', async () => {
    await ir('/cotizador');
    await pagina.getByText('Subtotal del ítem').waitFor();
    assert.ok((await subtotal()) > 0);
  });

  await test('subir la cantidad sube el subtotal y baja el unitario', async () => {
    const unitario = async () => pesos(await pagina.getByText(/c\/u$/).first().innerText());
    const antes = { sub: await subtotal(), uni: await unitario() };
    await campo('Cantidad').fill('10');
    await pagina.waitForTimeout(800);
    const despues = { sub: await subtotal(), uni: await unitario() };
    assert.ok(despues.sub > antes.sub, `subtotal ${antes.sub} → ${despues.sub}`);
    assert.ok(despues.uni < antes.uni, `la puesta a punto se reparte: unitario ${antes.uni} → ${despues.uni}`);
  });

  await test('un DXF sucio se diagnostica y se repara sólo con el botón', async () => {
    // Rectángulo con un lado repetido al revés y un hueco de 0,3 mm: sin
    // reparar, la pieza entera queda como contorno abierto.
    const L = (a, b, c, d) => ['0', 'LINE', '8', '0', '10', a, '20', b, '11', c, '21', d];
    const ents = [L(0, 0, 240, 0), L(240, 0, 240, 120), L(240, 120, 0, 120), L(0, 120, 0, 0.3), L(240, 0, 0, 0)];
    const archivo = path.join(dirTmp, 'plano-sucio.dxf');
    fs.writeFileSync(archivo, ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\r\n'));
    await pagina.getByRole('button', { name: 'Importar DXF' }).click();
    await pagina.locator('input[type=file][accept=".dxf"]').setInputFiles(archivo);
    const panel = pagina.locator('[data-prueba="reparacion-dxf"]');
    await panel.getByText('El dibujo se puede reparar').waitFor();
    const importar = pagina.getByRole('button', { name: 'Importar el dibujo completo' });
    assert.ok((await importar.count()) === 0 || !(await importar.isEnabled()), 'sin reparar no hay pieza que importar');
    await panel.getByRole('button', { name: 'Reparar dibujo' }).click();
    await panel.getByText('Dibujo reparado').waitFor();
    await pagina.getByText('240,0 × 120,0 mm').first().waitFor();
    assert.equal(await pagina.getByRole('button', { name: 'Importar el dibujo completo' }).isEnabled(), true);
    await pagina.keyboard.press('Escape');
    await pagina.locator('[data-prueba="reparacion-dxf"]').waitFor({ state: 'detached' });
  });

  await test('importar un DXF agrega la pieza con su medida real', async () => {
    const dxf = generarDXF([makeShape(rect(0, 0, 320, 180), [circle(40, 40, 8), circle(280, 140, 8)])]);
    const archivo = path.join(dirTmp, 'placa-cliente.dxf');
    fs.writeFileSync(archivo, dxf);
    await pagina.getByRole('button', { name: 'Importar DXF' }).click();
    await pagina.locator('input[type=file][accept=".dxf"]').setInputFiles(archivo);
    await pagina.getByRole('button', { name: /pieza|conjunto|importar/i }).filter({ hasNotText: 'Importar DXF' }).last().click();
    await esperarAviso('importado');
    await pagina.getByText('320,0 × 180,0 mm').first().waitFor();
    assert.match(await pagina.locator('main').innerText(), /placa-cliente/);
  });

  let presupuestoId;
  await test('guardar crea el presupuesto con plan de producción y el mismo total', async () => {
    await campo('Nombre / Razón social').fill('Metalúrgica de prueba');
    await pagina.getByRole('button', { name: 'Guardar presupuesto' }).click();
    await esperarAviso('guardado');
    const lista = await api('presupuestos');
    assert.equal(lista.length, 1);
    const p = await api('presupuestos/' + lista[0].id);
    presupuestoId = p.id;
    assert.equal(p.items.length, 2);
    assert.ok(p.resumen.total > 0);
    assert.ok(p.planProduccion?.programas?.length >= 1, 'sin plan de producción la OT no sabe qué cortar');
    assert.ok(p.requerimientosChapa?.length >= 1);
    // El DXF original del cliente se guarda aparte para auditoría.
    const archivos = await api('archivos');
    assert.ok(archivos.some((a) => a.nombre.startsWith('planos-clientes/') && a.nombre.endsWith('placa-cliente.dxf')));
  });

  await test('cortar en línea común un lote rectangular lo descuenta y lo explica', async () => {
    // La placa importada es un rectángulo con agujeros: los agujeros no la impiden
    await campo('Cantidad').fill('20');
    await pagina.waitForTimeout(800);
    const antes = await subtotal();
    await pagina.locator('[data-prueba="linea-comun"]').check();
    await pagina.getByText(/una sola vez/).first().waitFor();
    const despues = await subtotal();
    assert.ok(despues <= antes, `con línea común el subtotal no puede subir: ${antes} → ${despues}`);
    await pagina.locator('[data-prueba="linea-comun"]').uncheck();
    await pagina.waitForTimeout(500);
    assert.equal(await subtotal(), antes, 'apagarla vuelve exactamente al precio anterior');
  });

  await test('el nesting se edita a mano: rechaza encimar piezas y acepta moverlas a un lugar libre', async () => {
    await pagina.getByRole('tab', { name: /Nesting/ }).click();
    await pagina.locator('[data-prueba="editar-nesting"]').click();
    await pagina.getByText(/Arrastrá para mover/).waitFor();
    // Las piezas arrastrables del visor visible, en coordenadas de la página
    const geo = await pagina.evaluate(() => {
      const st = window.Konva.stages.find((x) => x.container().offsetParent && x.find((n) => n.draggable()).length);
      const caja = st.container().getBoundingClientRect();
      const piezas = st.find((n) => n.draggable()).map((n) => {
        const r = n.getClientRect();
        return { x: caja.left + r.x + r.width / 2, y: caja.top + r.y + r.height / 2, w: r.width, h: r.height };
      });
      const chapa = st.find('Rect')[1].getClientRect();
      return { piezas, chapa: { x: caja.left + chapa.x, y: caja.top + chapa.y, w: chapa.width, h: chapa.height } };
    });
    assert.ok(geo.piezas.length > 1, 'tiene que haber piezas arrastrables');
    const arrastrar = async (de, a) => {
      await pagina.mouse.move(de.x, de.y);
      await pagina.mouse.down();
      await pagina.mouse.move((de.x + a.x) / 2, (de.y + a.y) / 2, { steps: 4 });
      await pagina.mouse.move(a.x, a.y, { steps: 4 });
      await pagina.mouse.up();
    };
    const [a, b] = geo.piezas;
    await arrastrar(b, a);
    await esperarAviso('No se puede');
    assert.doesNotMatch(await pagina.locator('main').innerText(), /editado a mano/, 'el rechazo no guarda nada');

    // La última pieza, a la esquina superior derecha de la chapa (libre con 20 piezas chicas)
    const ultima = geo.piezas[geo.piezas.length - 1];
    const destino = { x: geo.chapa.x + geo.chapa.w - ultima.w / 2 - 12, y: geo.chapa.y + ultima.h / 2 + 12 };
    await arrastrar(ultima, destino);
    await pagina.getByText(/editado a mano/).first().waitFor();

    await pagina.locator('[data-prueba="nesting-automatico"]').click();
    await pagina.waitForTimeout(400);
    assert.doesNotMatch(await pagina.locator('main').innerText(), /editado a mano/);
  });

  await test('"Buscar mejor" corre en un Web Worker y contesta sin colgar la vista', async () => {
    // Prueba que el worker se compila, lo deja pasar la CSP y vuelve con algo.
    // Con placas rectangulares lo normal es que no haya mejora, y está bien.
    await pagina.locator('[data-prueba="buscar-nesting"]').click();
    await pagina.getByText(/Anidado mejor|No encontré un anidado mejor/).first().waitFor({ timeout: 60000 });
    if (/optimizado por búsqueda/.test(await pagina.locator('main').innerText())) {
      await pagina.locator('[data-prueba="nesting-automatico"]').click();
    }
  });

  await test('la simulación de corte reproduce la chapa y reparte el tiempo', async () => {
    await pagina.locator('[data-prueba="pestania-simulacion"]').click();
    const totales = pagina.locator('[data-prueba="simulador-totales"]');
    await totales.waitFor();
    const txt = await totales.innerText();
    assert.match(txt, /Corte/);
    assert.match(txt, /\d+ perforaciones/);
    assert.match(txt, /Rápidos/);
    // Reproducir avanza el reloj y dibuja trazos
    await pagina.locator('[data-prueba="simular-play"]').click();
    await pagina.waitForTimeout(700);
    const trazos = await pagina.locator('[data-prueba="simulador-corte"] svg path').count();
    assert.ok(trazos > 0, 'tiene que haber trazos dibujados');
    await pagina.locator('[data-prueba="simular-play"]').click();
    await pagina.getByRole('tab', { name: /Nesting/ }).click();
  });

  await test('un STEP de chapa plana se lee en el navegador y entra con su espesor', async () => {
    const antes = await pagina.getByText(/^Ítems \(\d+\)$/).innerText().then((t) => Number(t.match(/\d+/)[0]));
    await pagina.getByRole('button', { name: /Importar modelo 3D/ }).click();
    await pagina.locator('input[type=file][accept=".step,.stp"]').setInputFiles(fileURLToPath(new URL('./step/placa.step', import.meta.url)));
    const cuerpos = pagina.locator('[data-prueba="cuerpos-step"]');
    // Carga el wasm desde esta máquina en un trabajador con su propia CSP: si el
    // servidor no le da 'unsafe-eval' a ese archivo, falla acá.
    await cuerpos.getByText('Chapa plana').waitFor({ timeout: 30000 });
    await cuerpos.getByText(/200,00 × 120,00 mm · espesor 2,00 mm/).waitFor();
    await cuerpos.getByRole('button', { name: 'Importar esta pieza' }).click();
    await esperarAviso('importada desde el STEP');
    const despues = await pagina.getByText(/^Ítems \(\d+\)$/).innerText().then((t) => Number(t.match(/\d+/)[0]));
    assert.equal(despues - antes, 1);
    assert.ok((await subtotal()) > 0);
  });

  await test('el diseñador de gabinetes agrega sus piezas como ítems cotizados', async () => {
    const antes = await pagina.getByText(/^Ítems \(\d+\)$/).innerText().then((t) => Number(t.match(/\d+/)[0]));
    await pagina.getByRole('button', { name: /Diseñar un producto/ }).click();
    const dlg = pagina.locator('[data-prueba="disenador-producto"]');
    await dlg.getByText('Fabricable').waitFor();
    await dlg.getByText(/Cuerpo de una pieza/).first().waitFor();
    // Más hondo de lo que entra en la mesa como una pieza: tiene que pasar a armado.
    await dlg.getByLabel('Profundidad total').fill('450');
    await dlg.getByLabel('Ancho').fill('1000');
    await dlg.getByLabel('Alto').fill('1400');
    await dlg.getByText(/Cuerpo en U/).first().waitFor();
    await dlg.getByRole('button', { name: /Agregar las \d+ piezas/ }).click();
    await esperarAviso('piezas agregadas');
    const despues = await pagina.getByText(/^Ítems \(\d+\)$/).innerText().then((t) => Number(t.match(/\d+/)[0]));
    assert.equal(despues - antes, 4, 'cuerpo en U, tapas, puerta y placa');
    assert.match(await pagina.locator('main').innerText(), /Gabinete metálico 1000×1400×450 · Techo y piso/);
    assert.ok((await subtotal()) > 0);
  });

  /* ================================================================== */
  grupo('Presupuesto → orden de trabajo');

  await test('"Pasar a producción" crea la OT y aparece en la cola del taller', async () => {
    await ir('/presupuestos');
    await pagina.getByText('Metalúrgica de prueba').first().waitFor();
    await pagina.getByTitle('Pasar a producción').first().click();
    await esperarAviso('creada');
    const ordenes = await api('ordenes');
    assert.equal(ordenes.length, 1);
    assert.equal(ordenes[0].presupuestoId, presupuestoId);
    assert.equal((await api('presupuestos/' + presupuestoId)).estado, 'aprobado');
    await ir('/ordenes');
    await pagina.getByText('Metalúrgica de prueba').first().waitFor();
  });

  await test('la OT simula el corte con la geometría que se vendió', async () => {
    await pagina.getByText('Metalúrgica de prueba').first().click();
    await pagina.locator('[data-prueba="ot-simular"]').click();
    const totales = pagina.locator('[data-prueba="simulador-totales"]');
    await totales.waitFor();
    assert.match(await totales.innerText(), /\d+ perforaciones/);
    await pagina.locator('[data-prueba="ot-simular"]').click();
  });

  await test('el costo real del taller aparece con la primera OT medida', async () => {
    const [ot] = await api('ordenes');
    const corte = (ot.costoPrevisto?.items || []).reduce((a, it) => a + (it.segundos?.corte || 0), 0);
    assert.ok(corte > 0, 'la OT trae la foto del previsto');
    await api('ordenes/' + ot.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ real: { porProceso: { corte: Math.round(corte * 1.2) }, fecha: new Date().toISOString() } }) });
    await pagina.reload();
    const panel = pagina.locator('[data-prueba="costo-real-taller"]');
    await panel.waitFor();
    await panel.getByText(/Corte \(láser/).waitFor();
    assert.match(await panel.innerText(), /\+20/);
  });

  /* ================================================================== */
  grupo('Stock de retazos');

  await test('un retazo en L se carga con su forma y se guarda', async () => {
    await ir('/stock');
    await pagina.getByRole('button', { name: /Nuevo retazo/ }).click();
    const dlg = pagina.getByRole('dialog');
    await dlg.getByRole('combobox').nth(2).click();
    await pagina.getByRole('option', { name: /en L/ }).click();
    await dlg.getByText(/Se anida sólo adentro del material/).waitFor();
    assert.equal(await dlg.locator('svg polygon').count(), 1);
    await dlg.getByRole('button', { name: /Guardar retazo/ }).click();
    await pagina.getByRole('button', { name: /Guardar cambios/ }).click();
    await esperarAviso('guardado');
    const lista = await api('retazos');
    assert.ok(lista.some((r) => r.recorte?.esquina === 'sup-der'), 'la L tiene que llegar al servidor');
    await pagina.getByText('irregular').first().waitFor();
  });

  await test('un retazo se mide desde una foto contra una referencia y dice cuánto puede errar', async () => {
    // PNG gris de 1600×1200 armado a mano: la medida sale de los clics, no del dibujo
    const zlib = await import('node:zlib');
    const W = 1600, H = 1200;
    const crudo = Buffer.alloc((W * 3 + 1) * H, 0x80);
    for (let y = 0; y < H; y++) crudo[y * (W * 3 + 1)] = 0;
    const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
    const bloque = (tipo, datos) => { const t = Buffer.from(tipo); const l = Buffer.alloc(4); l.writeUInt32BE(datos.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, datos]))); return Buffer.concat([l, t, datos, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), bloque('IHDR', ihdr), bloque('IDAT', zlib.deflateSync(crudo)), bloque('IEND', Buffer.alloc(0))]);
    const archivo = path.join(dirTmp, 'retazo.png');
    fs.writeFileSync(archivo, png);

    await ir('/stock');
    await pagina.locator('[data-prueba="retazo-desde-foto"]').click();
    await pagina.locator('[data-prueba="retazo-foto-archivo"]').setInputFiles(archivo);
    const lienzo = pagina.locator('[data-prueba="retazo-foto-lienzo"]');
    await lienzo.waitFor();
    // 1 px = 1 mm: una escuadra de 600×400 y una L de 1200×700 sin 500×300.
    // La foto se ve achicada: cada clic tiene un par de píxeles de error.
    await pagina.locator('[data-prueba="retazo-foto-ref-w"]').fill('600');
    await pagina.locator('[data-prueba="retazo-foto-ref-h"]').fill('400');
    const clics = [[300, 500], [900, 500], [900, 100], [300, 100],
      [200, 1100], [1400, 1100], [1400, 800], [900, 800], [900, 400], [200, 400]];
    for (const [x, y] of clics) {
      const p = await lienzo.evaluate((el, [px, py]) => { const q = new DOMPoint(px, py).matrixTransform(el.getScreenCTM()); return [q.x, q.y]; }, [x, y]);
      await pagina.mouse.click(p[0], p[1]);
    }
    const res = pagina.locator('[data-prueba="retazo-foto-resultado"]');
    await res.waitFor();
    const texto = await res.innerText();
    const [, ancho, alto] = texto.match(/([\d.]+) × ([\d.]+) mm/);
    const duda = Number(texto.match(/± ([\d,]+) mm/)[1].replace(',', '.'));
    // Lo que importa: la medida real cae dentro de la incertidumbre que se informa
    assert.ok(Math.abs(Number(ancho.replace('.', '')) - 1200) <= duda && Math.abs(Number(alto) - 700) <= duda, `${ancho} × ${alto} ± ${duda}`);
    await pagina.getByRole('button', { name: /Usar este contorno/ }).click();
    const dlg = pagina.getByRole('dialog');
    await dlg.getByText(/Medido de una foto/).waitFor();
    await dlg.getByRole('button', { name: /Guardar retazo/ }).click();
    await pagina.getByRole('button', { name: /Guardar cambios/ }).click();
    await esperarAviso('guardado');
    const r = (await api('retazos')).find((x) => x.origen === 'foto');
    assert.ok(r, 'el retazo de la foto tiene que llegar al servidor');
    assert.equal(r.contorno.length, 6);
    assert.equal(r.medicion?.incertidumbreMM, duda, 'la incertidumbre viaja con el retazo');
  });

  /* ================================================================== */
  grupo('Máquinas: sangría');

  await test('la sangría se mide con el cuadrado de prueba y se guarda con la máquina', async () => {
    await ir('/maquinas');
    const tarjeta = pagina.locator('[data-prueba="sangria-maquina"]').first();
    await tarjeta.waitFor();
    await tarjeta.locator('[data-prueba="sangria-pieza"]').fill('99.85');
    await tarjeta.locator('[data-prueba="sangria-agujero"]').fill('100.17');
    await tarjeta.locator('[data-prueba="sangria-resultado"]').getByText('0,160 mm').waitFor();
    await tarjeta.getByRole('button', { name: /Guardar medición/ }).click();
    await tarjeta.locator('table').getByText('0,160 mm').waitFor();
    await pagina.getByRole('button', { name: 'Guardar cambios' }).click();
    await pagina.waitForTimeout(600);
    const laser = (await api('maquinas')).find((m) => m.tipo === 'laser');
    assert.equal(laser.optica?.sangrias?.[0]?.mm, 0.16);
    assert.notEqual(laser.optica?.compensarEnDXF, true, 'por defecto compensa el CAM');
  });

  /* ================================================================== */
  grupo('Respaldo');

  await test('restaurar un respaldo desde Configuración funciona', async () => {
    const respaldo = await api('respaldo');
    const archivo = path.join(dirTmp, 'respaldo.json');
    fs.writeFileSync(archivo, JSON.stringify(respaldo));
    await ir('/config');
    await pagina.getByRole('tab', { name: /Respaldo/ }).click();
    await pagina.locator('input[type=file]').first().setInputFiles(archivo);
    await esperarAviso('Respaldo restaurado');
    assert.equal((await api('presupuestos')).length, 1);
    assert.equal((await api('ordenes')).length, 1);
  });
  /* ================================================================== */
  grupo('Seguimiento de presupuestos');

  await test('el presupuesto agendado aparece para llamar, se registra el contacto y se pierde con motivo', async () => {
    const json = { 'Content-Type': 'application/json' };
    const p = await api('presupuestos', { method: 'POST', headers: json,
      body: JSON.stringify({ cliente: { nombre: 'Cliente seguimiento e2e', telefono: '0380 15 4123456' }, estado: 'enviado', items: [], resumen: { total: 123456 } }) });
    const hoy = new Date().toISOString().slice(0, 10);
    await api(`presupuestos/${p.id}/seguimiento`, { method: 'POST', headers: json, body: JSON.stringify({ nota: 'Llamar hoy', proximoContacto: hoy }) });

    await ir('/presupuestos');
    const fila = pagina.locator('[data-prueba="seguimiento-fila"]', { hasText: 'Cliente seguimiento e2e' });
    await fila.waitFor();
    assert.match(await fila.innerText(), /Agendado/);
    await fila.locator('[data-prueba="registrar-contacto"]').click();
    await pagina.locator('[data-prueba="contacto-nota"]').fill('Lo ve con el ingeniero');
    await pagina.getByRole('button', { name: '+5 días' }).click();
    await pagina.getByRole('button', { name: /Guardar contacto/ }).click();
    await esperarAviso('Contacto registrado');
    await fila.waitFor({ state: 'detached' });
    const guardado = await api(`presupuestos/${p.id}`);
    assert.equal(guardado.seguimiento.length, 2);
    assert.equal(guardado.seguimiento[1].nota, 'Lo ve con el ingeniero');
    assert.ok(guardado.proximoContacto > hoy);

    await pagina.locator('[data-prueba="ver-cierre"]').click();
    await pagina.locator('[data-prueba="cierre"]').getByText('Cliente seguimiento e2e').waitFor();

    // Marcarlo perdido pide el motivo
    const filaLista = pagina.locator('tr', { hasText: 'Cliente seguimiento e2e' });
    await filaLista.getByRole('combobox').click();
    await pagina.getByRole('option', { name: 'Rechazado' }).click();
    await pagina.locator('[data-prueba="confirmar-perdido"]').click();
    await esperarAviso('Estado actualizado');
    const perdido = await api(`presupuestos/${p.id}`);
    assert.equal(perdido.estado, 'rechazado');
    assert.equal(perdido.motivoPerdida, 'precio');
    await api(`presupuestos/${p.id}`, { method: 'DELETE' });
  });

  /* ================================================================== */
  grupo('Producción: tandas de varias OT');

  await test('dos OT con chapas a medias se juntan en una tanda desde Producción', async () => {
    const ctx = { materiales: DEFAULT_MATERIALS, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA], config: DEFAULT_CONFIG };
    for (const nombre of ['Tanda uno', 'Tanda dos']) {
      const items = [{ nombre: 'Placa e2e', shape: makeShape(rect(0, 0, 500, 400)), materialId: 'acero-sae1010', espesor: 2, cantidad: 10 }];
      const coti = cotizarPresupuesto({ items }, ctx);
      const pres = await api('presupuestos', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cliente: { nombre }, estado: 'enviado', items, planProduccion: crearPlanProduccion(coti, items, items.map((x) => x.shape)) }) });
      await api('ordenes/aprobar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ presupuestoId: pres.id }) });
    }
    await ir('/ordenes');
    await pagina.reload(); // las OT se crearon por la API: la lista en caché no las tiene
    const panel = pagina.locator('[data-prueba="panel-tandas"]');
    await panel.getByRole('button', { name: 'Probar' }).first().click();
    const [antes, despues] = (await panel.getByText(/\d+ → \d+ chapas/).innerText()).match(/\d+/g).map(Number);
    assert.ok(despues < antes, `${antes} → ${despues}`);
    await panel.getByRole('button', { name: 'Armar tanda' }).click();
    await esperarAviso('armada');
    await pagina.getByRole('heading', { name: /^Tanda / }).waitFor();
    await pagina.getByText('Confirmar chapa física antes de cortar').waitFor();
    const tandas = await api('tandas');
    assert.equal(tandas.filter((t) => t.estado !== 'deshecha').length, 1);
    await pagina.getByRole('button', { name: 'Deshacer' }).click();
    await pagina.getByText('Cola de taller').waitFor();
    await pagina.waitForTimeout(500);
    assert.equal((await api('tandas')).filter((t) => t.estado !== 'deshecha').length, 0);
  });

  /* ================================================================== */
  grupo('Usuarios y login');

  await test('el dueño crea su usuario en esta PC y una tablet entra con él', async () => {
    await ir('/config');
    await pagina.getByRole('tab', { name: /Usuarios/ }).click();
    await pagina.getByText('Crear el usuario del dueño').waitFor();
    const form = pagina.locator('form').filter({ hasText: 'Crear usuario' });
    await campoEn(form, 'Nombre').fill('Santiago Prueba');
    await campoEn(form, 'Usuario').fill('santi');
    await campoEn(form, 'Contraseña').fill('secreta1');
    await form.getByRole('button', { name: 'Crear usuario' }).click();
    await esperarAviso('Usuario santi creado');
    assert.equal((await api('usuarios')).length, 1);

    // Otro equipo: ve la pantalla de ingreso, entra y su nombre queda arriba.
    const ctx = await navegador.newContext({ viewport: { width: 1280, height: 860 } });
    const tablet = await ctx.newPage();
    const erroresTablet = [];
    tablet.on('pageerror', (e) => erroresTablet.push(e.message));
    const lan = URL_APP.replace('127.0.0.1', 'kort.local');
    await tablet.goto(lan);
    await tablet.getByRole('heading', { name: 'Entrar a KORT' }).waitFor();
    await campoEn(tablet, 'Usuario').fill('santi');
    await campoEn(tablet, 'Contraseña').fill('mala-clave');
    await tablet.getByRole('button', { name: 'Entrar' }).click();
    await tablet.getByText('Usuario o contraseña incorrectos').waitFor();
    await campoEn(tablet, 'Contraseña').fill('secreta1');
    await tablet.getByRole('button', { name: 'Entrar' }).click();
    await tablet.locator('header').getByText('Santiago Prueba').waitFor();
    // Salir vuelve a pedir usuario: la tablet no tenía la clave del taller.
    await tablet.locator('header').getByText('Santiago Prueba').click();
    await tablet.getByRole('button', { name: 'Salir' }).click();
    await tablet.getByRole('heading', { name: 'Entrar a KORT' }).waitFor();
    await ctx.close();
    assert.deepEqual(erroresTablet, []);
  });

} finally {
  await navegador.close();
  await new Promise((ok) => servidor.close(ok));
  fs.rmSync(dirTmp, { recursive: true, force: true });
}

/* ================================================================== */

console.log(`\n${'─'.repeat(54)}`);
if (fallos === 0) {
  console.log(`\x1b[32m\x1b[1m  ${ok} flujos de interfaz superados.\x1b[0m\n`);
  process.exit(0);
} else {
  console.log(`\x1b[31m\x1b[1m  ${fallos} fallo(s) de ${ok + fallos} flujos de interfaz\x1b[0m\n`);
  for (const { nombre, e } of errores) {
    console.log(`\x1b[31m▸ ${nombre}\x1b[0m`);
    console.log(`  ${e.stack?.split('\n').slice(0, 4).join('\n  ')}\n`);
  }
  process.exit(1);
}
