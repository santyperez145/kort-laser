/**
 * KORT - Banco de casos
 *
 * Cotiza cada caso de `tests/casos/casos.json` leyendo el DXF de verdad (con
 * `leerDXF`, igual que el mostrador) y con los datos de fábrica, y compara
 * contra la foto guardada en `tests/casos/esperado.json`.
 *
 *   node tests/banco.js               compara y falla si algo se movió
 *   node tests/banco.js --actualizar  rehace la foto (después de un cambio
 *                                     de precio o de algoritmo QUERIDO)
 *
 * Para qué sirve: los tests del núcleo prueban piezas de juguete, una cosa
 * por vez. Acá entran trabajos enteros, y cualquier cambio en corte, nesting
 * o precios que mueva el número de un trabajo se ve como un diff legible en
 * vez de pasar desapercibido. "Mejoré el nesting" pasa a ser una afirmación
 * que se puede mostrar: chapas y aprovechamiento antes y después.
 *
 * Los casos `origen: "inventado"` sólo fijan regresiones. Los `"real"` además
 * comparan contra lo que el taller cobró y tardó, y eso NO hace fallar la
 * suite: informa el desvío, porque un desvío ahí es un dato para calibrar,
 * no un bug.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { leerDXF } from '../src/core/dxf-read.js';
import { DEFAULT_MATERIALS } from '../src/core/materials.js';
import { DEFAULT_MACHINE, DEFAULT_PLEGADORA } from '../src/core/cutting.js';
import { cotizarPresupuesto, DEFAULT_CONFIG } from '../src/core/pricing.js';
import { partesDe } from '../src/core/geometry.js';
import { limpiarCacheNesting } from '../src/core/nesting.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/* Dos bancos con el mismo formato. El público vive en el repo y sólo tiene
   casos inventados. El de trabajos REALES vive en `data/casos-reales/`, que
   está en .gitignore: el repositorio es público y ahí van clientes y lo que
   se les cobró. Se puede apuntar a otro lugar con KORT_CASOS_REALES. */
const BANCOS = [
  { nombre: 'público', dir: path.join(RAIZ, 'tests', 'casos') },
  { nombre: 'reales (privado)', dir: process.env.KORT_CASOS_REALES || path.join(RAIZ, 'data', 'casos-reales') },
].filter((b) => fs.existsSync(path.join(b.dir, 'casos.json')));
const ACTUALIZAR = process.argv.includes('--actualizar');

/* Tolerancia de regresión. El cálculo es determinístico; el margen sólo
   absorbe redondeos de coma flotante. Tiene que ser chica: con 0,5 % pasó
   sin aviso que un cartel de dos letras se cotizaba con una perforación de
   menos (+0,2 % de costo en ese caso, mucho más en un cartel de veinte). */
const TOLERANCIA = 0.0001;
/* Desvío contra un trabajo real a partir del cual se marca. No falla: avisa. */
const DESVIO_REAL = 0.15;

const CTX = { materiales: DEFAULT_MATERIALS, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA], config: DEFAULT_CONFIG };

/** Un ítem del banco → ítem del cotizador. El dibujo entra entero: nunca se separa de oficio. */
function itemDe(def, DIR) {
  const texto = fs.readFileSync(path.join(DIR, 'dxf', def.dxf), 'utf8');
  const lectura = leerDXF(texto, { espesor: def.espesor });
  if (!lectura.conjunto) throw new Error(`${def.dxf}: el DXF no tiene un contorno cerrado`);
  return {
    nombre: def.nombre || def.dxf.replace(/\.dxf$/i, ''),
    origen: 'dxf',
    shape: { ...lectura.conjunto, pliegues: [] },
    materialId: def.materialId,
    espesor: def.espesor,
    cantidad: def.cantidad,
    ...(def.gas ? { gas: def.gas } : {}),
    ...(def.lineaComun ? { lineaComun: true } : {}),
  };
}

const r2 = (x) => Math.round(x * 100) / 100;

/** Lo que se fija de cada caso: lo que se cobra y lo que se consume. */
function foto(coti, items) {
  return {
    subtotal: r2(coti.resumen.subtotal),
    costo: r2(coti.resumen.costo),
    utilidad: r2(coti.resumen.utilidad),
    segundosMaquina: r2(coti.resumen.tiempoProduccion),
    pesoKg: r2(coti.resumen.pesoTotal),
    chapas: r2(coti.resumen.chapasTotal),
    items: coti.items.map((it, i) => ({
      nombre: items[i].nombre,
      partes: partesDe(items[i].shape).length,
      gas: it.corte?.gasTipo ?? null,
      largoCorteMM: r2(it.geometria?.largoCorteMM ?? 0),
      perforaciones: it.geometria?.piercings ?? 0,
      aprovechamiento: r2(it.nesting?.aprovechamiento ?? 0),
      unitario: r2(it.precio?.unitario ?? 0),
      // Sólo aparece si el ítem la pidió, para no mover la foto de los demás
      ...(it.lineaComun?.aplicada ? { lineaComunMM: r2(it.lineaComun.largoCompartidoMM) } : {}),
    })),
  };
}

/** Diferencias numéricas fuera de tolerancia, con su ruta, para un diff legible. */
function diferencias(a, b, ruta = '') {
  if (typeof a === 'number' && typeof b === 'number') {
    const base = Math.max(Math.abs(a), Math.abs(b), 1e-9);
    return Math.abs(a - b) / base > TOLERANCIA ? [`${ruta}: ${b} → ${a}`] : [];
  }
  if (a && b && typeof a === 'object') {
    const claves = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...claves].flatMap((k) => diferencias(a[k], b[k], ruta ? `${ruta}.${k}` : k));
  }
  return a === b ? [] : [`${ruta}: ${JSON.stringify(b)} → ${JSON.stringify(a)}`];
}

let ok = 0;
let fallos = 0;
const pesos = (x) => '$ ' + Math.round(x).toLocaleString('es-AR');

for (const { nombre: nombreBanco, dir: DIR } of BANCOS) {
const ARCHIVO_ESPERADO = path.join(DIR, 'esperado.json');
const { casos } = JSON.parse(fs.readFileSync(path.join(DIR, 'casos.json'), 'utf8'));
const esperado = fs.existsSync(ARCHIVO_ESPERADO) ? JSON.parse(fs.readFileSync(ARCHIVO_ESPERADO, 'utf8')) : {};
const nuevo = {};
/* Un banco puede traer los datos de SU taller (un respaldo exportado desde
   Configuración, renombrado a contexto.json). Sin eso se usa lo de fábrica, y
   contra un trabajo real eso mide qué tan lejos están los valores de fábrica,
   no la calibración del taller. */
const archivoCtx = path.join(DIR, 'contexto.json');
const ctxBanco = fs.existsSync(archivoCtx)
  ? (() => { const r = JSON.parse(fs.readFileSync(archivoCtx, 'utf8'));
      return { materiales: r.materiales || CTX.materiales, maquinas: r.maquinas || CTX.maquinas, config: r.config || CTX.config }; })()
  : CTX;

console.log(`\n\x1b[1mBanco ${nombreBanco}\x1b[0m  (${casos.length} casos · ${casos.filter((c) => c.origen === 'real').length} reales · datos ${ctxBanco === CTX ? 'de fábrica' : 'del taller'})\n`);

for (const caso of casos) {
  limpiarCacheNesting?.();
  const marca = caso.origen === 'real' ? '\x1b[36m[real]\x1b[0m' : '\x1b[2m[inventado]\x1b[0m';
  try {
    const items = caso.items.map((def) => itemDe(def, DIR));
    let coti;
    let error = null;
    try {
      coti = cotizarPresupuesto({ items }, ctxBanco);
      if (coti.errores?.length) error = coti.errores.map((e) => e.msg || e.error || String(e)).join('; ');
    } catch (e) {
      error = e.message;
    }

    if (caso.debeFallar) {
      assert.ok(error, 'tenía que dar error y dio un precio: se estaría vendiendo un trabajo que la máquina no puede hacer');
      nuevo[caso.id] = { error: true };
      ok++;
      console.log(`  \x1b[32m✓\x1b[0m ${marca} ${caso.id} — rechazado como corresponde`);
      continue;
    }
    if (error) throw new Error('no se pudo cotizar: ' + error);

    const f = foto(coti, items);
    nuevo[caso.id] = f;

    // Invariantes que valen para cualquier caso, real o inventado.
    assert.ok(f.subtotal > 0, 'precio cero');
    assert.ok(f.subtotal >= f.costo, 'se cotiza por debajo del costo');
    for (const [i, def] of caso.items.entries()) {
      const partes = partesDe(items[i].shape).length;
      assert.ok(partes >= 1);
      if (def.gas) assert.equal(f.items[i].gas, def.gas, `${def.dxf}: se pidió ${def.gas}`);
    }

    const previo = esperado[caso.id];
    if (!ACTUALIZAR) {
      assert.ok(previo, 'caso nuevo sin foto: corré  node tests/banco.js --actualizar');
      const dif = diferencias(f, previo);
      assert.equal(dif.length, 0, 'cambió respecto de la foto guardada:\n        ' + dif.join('\n        '));
    }

    let linea = `${pesos(f.subtotal)} · ${Math.round(f.segundosMaquina)} s · ${f.chapas} chapa(s)`;
    if (caso.origen === 'real' && caso.real) {
      const cobrado = Number(caso.real.precioSinIva);
      const seg = Number(caso.real.segundosMaquina);
      const partes = [];
      if (cobrado > 0) {
        const d = f.subtotal / cobrado - 1;
        partes.push(`${Math.abs(d) > DESVIO_REAL ? '\x1b[33m' : ''}precio ${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)} % vs cobrado\x1b[0m`);
      }
      if (seg > 0) {
        const d = f.segundosMaquina / seg - 1;
        partes.push(`${Math.abs(d) > DESVIO_REAL ? '\x1b[33m' : ''}tiempo ${d >= 0 ? '+' : ''}${(d * 100).toFixed(1)} % vs real\x1b[0m`);
      }
      if (partes.length) linea += ' · ' + partes.join(' · ');
    }
    ok++;
    console.log(`  \x1b[32m✓\x1b[0m ${marca} ${caso.id} — ${linea}`);
  } catch (e) {
    fallos++;
    console.log(`  \x1b[31m✗\x1b[0m ${marca} ${caso.id}`);
    console.log(`      ${e.message}`);
  }
}

if (ACTUALIZAR) {
  fs.writeFileSync(ARCHIVO_ESPERADO, JSON.stringify(nuevo, null, 2) + '\n');
  console.log(`\n  Foto actualizada en ${path.relative(RAIZ, ARCHIVO_ESPERADO)} — revisá el diff antes de commitear.`);
}
}

console.log(`\n${'─'.repeat(54)}`);
if (fallos === 0) {
  console.log(`\x1b[32m\x1b[1m  ${ok} casos del banco superados.\x1b[0m\n`);
  process.exit(0);
}
console.log(`\x1b[31m\x1b[1m  ${fallos} caso(s) cambiaron o fallaron de ${ok + fallos}\x1b[0m\n`);
process.exit(1);
