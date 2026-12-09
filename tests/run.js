/**
 * KORT - Suite de verificación del núcleo
 *
 * Comprueba que los cálculos den los valores correctos: geometría, tiempos de
 * corte, desarrollo de plegado, nesting, DXF de ida y vuelta, precios y PDF.
 *
 *   node tests/run.js
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import net from 'node:net';
import { execFileSync } from 'node:child_process';
import {
  esPedidoLocal, nombreDeHost, generarClave, normalizarClave, tokenDeAcceso, igualesSeguro,
  leerCookie, cargarClave, crearFreno,
} from '../src/server/acceso.js';

import {
  rect, circle, slot, polyline, makeShape, shapeArea, shapeCutLength,
  shapeBBox, shapePiercings, pathLength, pathArea, regularPolygon, TAU, rad,
  makeShapeMulti, partesDe, esMultiParte, firmaShape,
  flattenPath,
  pathBBox,
} from '../src/core/geometry.js';
import {
  DEFAULT_MATERIALS, interpTable, cuttingSpeed, pesoKg, findMaterial, GASES,
  gasRecomendado, gasesDisponibles, gasFlow, compararGases, proceso, espesorMaximo, boquilla,
} from '../src/core/materials.js';
import { tiempoCortePieza, tiempoCorteLote, recorridoRapido, DEFAULT_MACHINE, DEFAULT_PLEGADORA, calcularCostoHora, fmtTiempo } from '../src/core/cutting.js';
import {
  calcularEstructura, calcularCostoHoraMaquina, costoHoraOperario, puntoEquilibrio,
  evaluarGeneradorN2, revisarCostoHora, DEFAULT_ESTRUCTURA, TARIFAS_EDELAR, UOM_RAMA17,
  CARGAS_LABORALES,
} from '../src/core/costos.js';
import { calcularPliegue, calcularDesarrollo, matrizRecomendada, validarPlegado, tiempoPlegado } from '../src/core/bending.js';
import { nest, piezasPorChapa, compararMetodos, rellenoSinCosto, limpiarCacheNesting } from '../src/core/nesting.js';
import { rectanguloEnHueco, huecosDe, aprovecharHuecos } from '../src/core/huecos.js';
import { DEFAULT_GUILLOTINA, esRectangularPelada, puedeGuillotinarse, tiempoGuillotina, espesorMaximoGuillotina } from '../src/core/guillotina.js';
import { panelDecorativo, MOTIVOS, PATRONES, ligamentoMinimo, tamanioParaGrilla } from '../src/core/decorativo.js';
import { catalogo, variantes, resumenCatalogo, paramsDeVariante } from '../src/core/variantes.js';
import { generarDXF, generarDXFNesting, ubicarEnChapa } from '../src/core/dxf-write.js';
import { leerDXF } from '../src/core/dxf-read.js';
import { repararSegmentos, HUECO_MAXIMO } from '../src/core/reparar-dxf.js';
import { diseñarProducto, PRODUCTOS, paramsProducto } from '../src/core/productos.js';
import { piezasDesdeSTEP, PARAMETROS_MALLA } from '../src/core/step-plano.js';
import { createRequire } from 'node:module';
import { cotizarItem, cotizarPresupuesto, planificarNesting, DEFAULT_CONFIG, redondear, descuentoPorCantidad } from '../src/core/pricing.js';
import { construir, PIEZAS, paramsPorDefecto, getPieza } from '../src/core/library.js';
import { revisarDatos, SETUP_PROGRAMA_REF, CARGA_CHAPA_REF, APROVECHAMIENTO_REF } from '../src/core/salud.js';
import { evaluarVigencia, materialesQueSeMovieron, impactoMaterialRapido, carteraEnRiesgo, baseDeCosto, baseQueSeMovio } from '../src/core/vigencia.js';
import { frescuraDePrecios, explicarFrescura } from '../src/core/frescura.js';
import { rentabilidad, referenciaDelTaller, pisoDelTaller, evaluarTrabajo, ordenarPorRendimiento } from '../src/core/rentabilidad.js';
import { detectarLineasComunes, ahorroLineaComun, explicarLineaComun, evaluarLineaComun, contornoRectangular, ahorroDeCorte } from '../src/core/linea-comun.js';
import { costoConsumiblesHora, estadoConsumiblesPorHoras, revisarConsumiblesHora, CONSUMIBLES_LASER } from '../src/core/consumibles.js';
import {
  asignacionesRetazoDeItems,
  candidatosRetazo,
  contornoDeRetazo,
  zonasDeRetazo,
  areaRetazoMM2,
  normalizarRetazo,
  consumirRetazo,
  consumirRetazos,
  liberarRetazos,
  pesoRetazoKg,
  reservarRetazos,
  resumenStockRetazos,
  superficieRetazoM2,
  unidadesDisponibles,
} from '../src/core/retazos.js';
import { estimarConEncogimiento, pesoDeEvidencia, explicarEncogimiento, evidenciaSuficiente, mediana } from '../src/core/aprendizaje.js';
import { copiloto, resumenCopiloto } from '../src/core/copiloto.js';
import { entrenarProceso, ajustarRecta, statsVacios, sumar, ABSORTIVIDAD, correccionVacia, aprenderMedicion, factorCorreccion, velocidadCorregida, envejecerCorreccion } from '../src/core/modelo-corte.js';
const ln = Math.log;
import { radioMinimo, revisarPlegadoMetalurgico, distanciaMinimaAlPliegue, fuerzaPlegado } from '../src/core/metalurgia.js';
import { calibrar, factorPara, explicarFactor, MINIMO_TRABAJOS } from '../src/core/calibracion.js';
import { agendaProduccion, capacidadDiariaSegundos, segundosRestantesOrden, plazoParaTrabajo, explicarPlazo } from '../src/core/agenda.js';
import { diametroPunto, sangria, revisarCabezal, fichaOptica } from '../src/core/optica.js';
import { planificarMicroUniones, aplicarMicroUniones, anchoMicroUnion } from '../src/core/micro-uniones.js';
import { planReposicion, requerimientosDeCotizacion } from '../src/core/reposicion.js';
import { normalizarMuestra, resumirTelemetria, serieTelemetria, recorridoCabezal } from '../src/core/telemetria.js';
import { decodificar, anchoDe, armarMuestra, vaciarCola, EJEMPLO_BALIZA } from '../scripts/puente-maquina.js';
import { crearAdaptador } from '../scripts/pasarela/adaptadores/index.js';
import { FUNCION as MODBUS_FUNCION, textoAlarma, leerValor } from '../scripts/pasarela/adaptadores/modbus-tcp.js';
import { ColaPersistente } from '../scripts/pasarela/cola.js';
import { actividadMaquina, alarmasMaquina, horasEmision } from '../src/core/actividad-maquina.js';
import { huella, problemasDePieza, validarChapa, moverPieza, girarPieza, intentar, alternarBloqueo, claveManual, revisarManual } from '../src/core/nesting-manual.js';
import { crearPlanProduccion, aplicarEventoTaller, resumenTaller, retazoSeguroDePrograma } from '../src/core/produccion.js';
import { fotoCostoPrevisto, costoRealDeOrden, materialConsumido, tasasDeHoy } from '../src/core/costo-real.js';
import { aplicarEventoCalidad, evaluarMedicion, resumenCalidad } from '../src/core/calidad.js';
import { auditarFabricabilidad } from '../src/core/fabricabilidad.js';
import { segmentarPieza } from '../src/core/segmentacion.js';
import { explicarItem, explicarTarifa, explicacionEnTexto } from '../src/core/explicacion.js';
import { listaDeCompra, pedidoEnTexto } from '../src/core/compras.js';
import { telefonoWhatsApp, mensajePresupuesto, enlaceWhatsApp, enlaceMail } from '../src/core/envio.js';
import { vectorizar, aPieza, escalaDesdeReferencia } from '../src/core/vectorizar.js';
import { leerPlanoPDF, planoAPieza, MM_POR_PUNTO } from '../src/core/pdf-plano.js';
import { construirMesh } from '../src/core/mesh3d.js';
import { PDF, anchoTexto } from '../src/core/pdf.js';
import { generarPresupuestoPDF, generarEtiquetasPiezasPDF } from '../src/core/quote-pdf.js';
import { aplicarPreciosProveedor, importarPreciosProveedor, numeroProveedor } from '../src/core/importar-precios.js';
import { capacidades, hashClave, hashToken, motivoDenegado, verificarClave } from '../src/server/usuarios.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let ok = 0;
let fallos = 0;
const errores = [];

/* Un test que devuelve una promesa se ESPERA antes del resumen. Antes no:
   `fn()` devolvía la promesa, se contaba como superado en el acto y un
   rechazo posterior se perdía porque el proceso ya había salido con 0. Así
   estuvo escondido un fallo real del lector de PDF. */
const asincronos = [];

function test(nombre, fn) {
  const falla = (e) => {
    fallos++;
    errores.push({ nombre, e });
    console.log(`  \x1b[31m✗\x1b[0m ${nombre}`);
    console.log(`      ${e.message.split('\n')[0]}`);
  };
  const pasa = () => {
    ok++;
    console.log(`  \x1b[32m✓\x1b[0m ${nombre}`);
  };
  try {
    const r = fn();
    if (r && typeof r.then === 'function') asincronos.push(Promise.resolve(r).then(pasa, falla));
    else pasa();
  } catch (e) {
    falla(e);
  }
}

function grupo(t) {
  console.log(`\n\x1b[1m${t}\x1b[0m`);
}

const cerca = (a, b, tol = 1e-6, msg = '') =>
  assert.ok(Math.abs(a - b) <= tol, `${msg} esperado ${b}, obtenido ${a} (tolerancia ${tol})`);

/**
 * Texto visible de un PDF nuestro.
 *
 * Los flujos van sin comprimir, así que alcanza con juntar los strings de los
 * operadores `Tj` y deshacer los escapes octales de los acentos. Verificar
 * sobre el texto y no sobre el código es lo que permite atajar una línea
 * agregada más adelante que filtre lo que no debe.
 */
function textoDelPDF(bytes) {
  const crudo = Buffer.from(bytes).toString('latin1');
  const partes = crudo.match(/\(([^)]*)\)\s*Tj/g) || [];
  return partes
    .map((s) => s.slice(1, s.lastIndexOf(')')).replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))))
    .join('\n');
}

const acero = findMaterial(DEFAULT_MATERIALS, 'acero-sae1010');
const inox = findMaterial(DEFAULT_MATERIALS, 'inox-304');
const CTX = { materiales: DEFAULT_MATERIALS, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA], config: DEFAULT_CONFIG };

/* ================================================================== */
grupo('Geometría');

test('perímetro y área de un rectángulo', () => {
  const r = rect(0, 0, 100, 50);
  cerca(pathLength(r), 300, 1e-9);
  cerca(Math.abs(pathArea(r)), 5000, 1e-6);
});

test('rectángulo con esquinas redondeadas: perímetro correcto', () => {
  const r = rect(0, 0, 100, 50, 10);
  // 2(100-20) + 2(50-20) + circunferencia de r=10
  cerca(pathLength(r), 160 + 60 + TAU * 10, 1e-6);
});

test('círculo: perímetro y área', () => {
  const c = circle(0, 0, 25);
  cerca(pathLength(c), TAU * 25, 1e-6);
  cerca(Math.abs(pathArea(c)), Math.PI * 625, 1.5);
});

test('ranura (oblongo): perímetro = 2 rectas + 2 semicírculos', () => {
  const s = slot(0, 0, 50, 10);
  cerca(pathLength(s), 2 * 40 + TAU * 5, 1e-6);
});

test('área neta descuenta los agujeros', () => {
  const sh = makeShape(rect(0, 0, 100, 100), [circle(50, 50, 10)]);
  cerca(shapeArea(sh), 10000 - Math.PI * 100, 1);
});

test('longitud de corte suma contorno + agujeros', () => {
  const sh = makeShape(rect(0, 0, 100, 100), [circle(30, 30, 5), circle(70, 70, 5)]);
  cerca(shapeCutLength(sh), 400 + 2 * TAU * 5, 1e-6);
  assert.equal(shapePiercings(sh), 3);
});

test('polígono regular de 6 lados inscripto en r=50', () => {
  const p = regularPolygon(0, 0, 50, 6);
  cerca(pathLength(p), 6 * 50, 1e-6); // en el hexágono el lado = radio
});

test('bounding box', () => {
  const b = shapeBBox(makeShape(rect(10, 20, 100, 50)));
  cerca(b.minX, 10, 1e-9);
  cerca(b.w, 100, 1e-9);
  cerca(b.h, 50, 1e-9);
});

/* ================================================================== */
grupo('Materiales');

test('interpolación logarítmica entre espesores de tabla', () => {
  const tabla = acero.procesos.O2.speeds;
  const v3 = interpTable(tabla, 3);
  const v4 = interpTable(tabla, 4);
  const v35 = interpTable(tabla, 3.5);
  assert.ok(v35 < v3 && v35 > v4, 'debe caer entre los dos valores de tabla');
});

test('la velocidad crece con la potencia, sublinealmente', () => {
  const v3kW = cuttingSpeed(acero, 5, 3);
  const v6kW = cuttingSpeed(acero, 5, 6);
  assert.ok(v6kW > v3kW, 'más potencia = más velocidad');
  assert.ok(v6kW < v3kW * 2, 'no debe escalar linealmente');
});

test('peso de una chapa 3000x1500x2 de acero = 70,65 kg', () => {
  cerca(pesoKg(3000 * 1500, 2, 7.85), 70.65, 0.01);
});

test('interpreta precios argentinos de proveedor', () => {
  assert.equal(numeroProveedor('$ 3.850,50'), 3850.5);
  assert.equal(numeroProveedor('12,4'), 12.4);
  assert.equal(numeroProveedor('18.600'), 18600);
  assert.equal(numeroProveedor('22,000.75'), 22000.75);
});

test('importa una lista CSV de proveedor y matchea por nombre o id', () => {
  const csv = [
    'Codigo;Descripcion;$/kg',
    'acero-sae1010;SAE 1010 laminado;4.450',
    'x;Inoxidable 304 brillante;10.900',
    'zzz;Fantasia;1.000',
    'aluminio-5052;Aluminio 5052;0',
  ].join('\n');
  const r = importarPreciosProveedor(csv, DEFAULT_MATERIALS);
  assert.equal(r.cambios.length, 2);
  assert.equal(r.cambios[0].id, 'acero-sae1010');
  assert.equal(r.cambios[0].nuevo, 4450);
  assert.equal(r.cambios[1].id, 'inox-304');
  assert.ok(r.ignoradas.some((x) => /no reconocido/.test(x.motivo)));
  assert.ok(r.ignoradas.some((x) => /invalido/.test(x.motivo)));

  const actualizados = aplicarPreciosProveedor(DEFAULT_MATERIALS, r.cambios);
  assert.equal(actualizados.find((m) => m.id === 'acero-sae1010').precioKg, 4450);
  assert.equal(actualizados.find((m) => m.id === 'inox-304').precioKg, 10900);
});

/* ================================================================== */
grupo('Tiempo de corte');

test('una placa lisa corta a velocidad casi nominal', () => {
  const sh = makeShape(rect(0, 0, 1000, 1000));
  const r = tiempoCortePieza(sh, acero, 3, DEFAULT_MACHINE);
  assert.ok(r.vMediaEfectiva > r.vNominal * 0.85, `esperado >85 % de la nominal, obtenido ${((r.vMediaEfectiva / r.vNominal) * 100).toFixed(0)} %`);
});

test('las esquinas frenan la máquina: piezas chicas rinden menos', () => {
  const grande = tiempoCortePieza(makeShape(rect(0, 0, 500, 500)), acero, 3, DEFAULT_MACHINE);
  const chica = tiempoCortePieza(makeShape(rect(0, 0, 20, 20)), acero, 3, DEFAULT_MACHINE);
  assert.ok(chica.vMediaEfectiva < grande.vMediaEfectiva, 'la pieza chica debe tener menor velocidad media');
});

test('60 agujeros chicos cuestan mucho más que la misma longitud en recto', () => {
  const conAgujeros = makeShape(rect(0, 0, 300, 300), Array.from({ length: 60 }, (_, i) =>
    circle(30 + (i % 10) * 25, 30 + Math.floor(i / 10) * 45, 4)));
  const liso = makeShape(rect(0, 0, 300, 300));
  const a = tiempoCortePieza(conAgujeros, acero, 3, DEFAULT_MACHINE);
  const b = tiempoCortePieza(liso, acero, 3, DEFAULT_MACHINE);
  assert.equal(a.piercings, 61);
  assert.ok(a.tPieza > b.tPieza * 2, 'la pieza perforada debe llevar bastante más tiempo');
  assert.ok(a.tPierce > 0, 'debe contar el tiempo de perforación');
});

test('un arco de radio chico limita la velocidad más que uno grande', () => {
  const chico = tiempoCortePieza(makeShape(circle(0, 0, 3)), acero, 3, DEFAULT_MACHINE);
  const grande = tiempoCortePieza(makeShape(circle(0, 0, 200)), acero, 3, DEFAULT_MACHINE);
  assert.ok(chico.vMediaEfectiva < grande.vMediaEfectiva);
});

test('el lote incluye setup y carga de chapa una sola vez', () => {
  const sh = makeShape(rect(0, 0, 200, 100));
  const l1 = tiempoCorteLote(sh, acero, 2, DEFAULT_MACHINE, 1, 1, true);
  const l10 = tiempoCorteLote(sh, acero, 2, DEFAULT_MACHINE, 10, 1, true);
  assert.ok(l10.tTotal < l1.tTotal * 10, 'el setup se reparte entre las piezas');
  cerca(l10.tSetup, DEFAULT_MACHINE.tiempoSetupPrograma, 1e-9);
});

test('el inoxidable de 6 mm tarda más que el acero de 6 mm', () => {
  const sh = makeShape(rect(0, 0, 300, 200));
  const a = tiempoCortePieza(sh, acero, 6, DEFAULT_MACHINE);
  const i = tiempoCortePieza(sh, inox, 6, DEFAULT_MACHINE);
  assert.ok(i.tPieza > a.tPieza);
});

test('costo horario: suma de componentes', () => {
  const est = calcularEstructura(DEFAULT_ESTRUCTURA);
  const c = calcularCostoHoraMaquina(DEFAULT_MACHINE, est);
  const k = DEFAULT_MACHINE.costo;
  const esperado =
    k.valorEquipo / k.vidaUtilHoras +
    k.consumoKW * k.costoKWh +
    k.mantenimientoHora + k.consumiblesHora +
    (k.operarioHora * k.dedicacionOperario) / 100 +
    est.porHora * (DEFAULT_MACHINE.participacionEstructura / 100);
  cerca(c.total, esperado, 1e-6);
  assert.ok(c.total > 20000 && c.total < 60000, `costo horario fuera de rango creíble: ${c.total.toFixed(0)}`);
});

test('formato de tiempo legible', () => {
  assert.equal(fmtTiempo(3725), '1h 2m 5s');
  assert.equal(fmtTiempo(45), '45s');
});

/* ================================================================== */
grupo('Plegado');

test('matriz V recomendada ≈ 8×espesor en chapa fina', () => {
  assert.equal(matrizRecomendada(2), 16);
  assert.equal(matrizRecomendada(1), 8);
});

test('bend allowance de una L de 90° en 2 mm', () => {
  const p = calcularPliegue(2, 90, acero, 16, 500);
  cerca(p.radioInterno, 0.16 * 16, 1e-9);
  const BAesperado = rad(90) * (p.radioInterno + p.kFactor * 2);
  cerca(p.BA, BAesperado, 1e-9);
  cerca(p.BD, 2 * Math.tan(rad(45)) * (p.radioInterno + 2) - p.BA, 1e-9);
});

test('el desarrollo es menor que la suma de cotas exteriores', () => {
  const d = calcularDesarrollo([50, 50], [90], 2, acero, 16, 500);
  assert.ok(d.desarrollo < 100, 'debe descontar la deducción');
  assert.ok(d.desarrollo > 95, 'la deducción no puede ser desmedida');
  cerca(d.desarrollo, 100 - d.pliegues[0].BD, 1e-9);
});

test('tonelaje: F = 1,42·Rm·t²/V, la constante de la industria', () => {
  /* Era 1,33, que está en el extremo bajo del rango usado (1,33–1,42) y
     subestimaba el tonelaje ~7 %. Subestimar es la dirección peligrosa: el
     sistema decía que el pliegue entraba en la plegadora y no entraba.
     Verificado el 2026-08-28 contra la fórmula de plegado al aire a 90°. */
  const p = calcularPliegue(3, 90, acero, 24, 1000);
  const kN = (1.42 * acero.Rm * 9) / 24;
  cerca(p.toneladasPorMetro, kN / 9.80665, 1e-6);
  cerca(p.toneladas, p.toneladasPorMetro, 1e-9); // 1000 mm = 1 m
});

test('más espesor exige mucho más tonelaje (crece con el cuadrado)', () => {
  const p2 = calcularPliegue(2, 90, acero, 16, 1000);
  const p4 = calcularPliegue(4, 90, acero, 32, 1000);
  assert.ok(p4.toneladas > p2.toneladas * 1.5);
});

test('avisa si la pieza supera el tonelaje de la plegadora', () => {
  const p = calcularPliegue(12, 90, acero, 100, 3000);
  const avisos = validarPlegado({ t: 12, material: acero, pliegues: [p], largoMM: 3000, alas: [] }, DEFAULT_PLEGADORA);
  assert.ok(avisos.some((a) => a.nivel === 'error'), 'debería avisar que no alcanza el tonelaje');
});

test('avisa si el ala es menor al mínimo plegable', () => {
  const p = calcularPliegue(3, 90, acero, 24, 500);
  const avisos = validarPlegado({ t: 3, material: acero, pliegues: [p], largoMM: 500, alas: [8] }, DEFAULT_PLEGADORA);
  assert.ok(avisos.some((a) => a.nivel === 'error' && /ala/i.test(a.msg)));
});

test('el tiempo de plegado por pieza baja con la cantidad', () => {
  const t1 = tiempoPlegado(1, 4, 500, 2, DEFAULT_PLEGADORA);
  const t50 = tiempoPlegado(50, 4, 500, 2, DEFAULT_PLEGADORA);
  assert.ok(t50.tPieza < t1.tPieza, 'curva de aprendizaje');
  assert.ok(t50.tTotal > t1.tTotal);
});

/* ================================================================== */
grupo('Nesting');

test('piezas de 100×100 en chapa de 1000×1000', () => {
  const r = nest([{ id: 'a', w: 100, h: 100, cantidad: 50 }], { w: 1000, h: 1000 }, { margen: 10, separacion: 5 });
  assert.ok(r.cantidadChapas >= 1);
  assert.ok(r.chapas[0].piezas.length >= 60 || r.piezasColocadas === 50);
  assert.equal(r.piezasColocadas, 50);
});

test('el aprovechamiento está entre 0 y 1', () => {
  const r = nest([{ id: 'a', w: 300, h: 200, cantidad: 20 }], { w: 3000, h: 1500 }, {});
  assert.ok(r.aprovechamientoGlobal > 0 && r.aprovechamientoGlobal <= 1, `obtenido ${r.aprovechamientoGlobal}`);
});

test('reparte en varias chapas cuando no entra todo', () => {
  const r = nest([{ id: 'a', w: 1400, h: 900, cantidad: 10 }], { w: 3000, h: 1500 }, {});
  assert.ok(r.cantidadChapas > 1);
  assert.equal(r.piezasColocadas, 10);
});

test('una pieza más grande que la chapa no se coloca', () => {
  const r = nest([{ id: 'a', w: 5000, h: 200, cantidad: 1 }], { w: 3000, h: 1500 }, {});
  assert.equal(r.noEntran.length, 1);
});

test('la rotación permite acomodar más piezas', () => {
  const sinRot = nest([{ id: 'a', w: 1400, h: 400, cantidad: 6, rotable: false }], { w: 3000, h: 1500 }, {});
  const conRot = nest([{ id: 'a', w: 1400, h: 400, cantidad: 6, rotable: true }], { w: 3000, h: 1500 }, {});
  assert.ok(conRot.cantidadChapas <= sinRot.cantidadChapas);
});

test('ninguna pieza se sale de la chapa ni se superpone', () => {
  const r = nest([{ id: 'a', w: 220, h: 130, cantidad: 40 }], { w: 3000, h: 1500 }, { margen: 10, separacion: 5 });
  for (const ch of r.chapas) {
    for (const p of ch.piezas) {
      assert.ok(p.x >= 10 - 1e-9 && p.y >= 10 - 1e-9, 'respeta el margen');
      const w = p.rot ? p.h : p.w;
      const hh = p.rot ? p.w : p.h;
      assert.ok(p.x + w <= ch.w - 10 + 5, 'no se pasa del borde');
      assert.ok(p.y + hh <= ch.h - 10 + 5, 'no se pasa del borde');
    }
    for (let i = 0; i < ch.piezas.length; i++) {
      for (let j = i + 1; j < ch.piezas.length; j++) {
        const a = ch.piezas[i];
        const b = ch.piezas[j];
        const aw = a.rot ? a.h : a.w;
        const ah = a.rot ? a.w : a.h;
        const bw = b.rot ? b.h : b.w;
        const bh = b.rot ? b.w : b.h;
        const solapa = a.x < b.x + bw && b.x < a.x + aw && a.y < b.y + bh && b.y < a.y + ah;
        assert.ok(!solapa, `las piezas ${i} y ${j} se superponen`);
      }
    }
  }
});

/* ================================================================== */
grupo('DXF');

function entidadesDXF(dxf) {
  const inicio = dxf.indexOf('0\r\nSECTION\r\n2\r\nENTITIES');
  const fin = dxf.indexOf('0\r\nENDSEC', inicio);
  const toks = dxf.slice(inicio, fin).split(/\r?\n/);
  const entidades = [];
  let actual = null;
  for (let i = 0; i < toks.length - 1; i += 2) {
    const code = toks[i];
    const value = toks[i + 1];
    if (code === '0') {
      if (actual) entidades.push(actual);
      actual = value === 'LINE' || value === 'ARC' || value === 'CIRCLE' ? { tipo: value } : null;
    } else if (actual) {
      actual[code] = value;
    }
  }
  if (actual) entidades.push(actual);
  return entidades;
}

const entidadesCorte = (dxf) => entidadesDXF(dxf).filter((e) => e['8'] === 'CORTE' || e['8'] === 'CORTE_INTERIOR');

test('escribe un DXF válido con las secciones obligatorias', () => {
  const sh = makeShape(rect(0, 0, 100, 60, 8), [circle(50, 30, 10)]);
  const dxf = generarDXF([sh], { titulo: 'Prueba' });
  assert.ok(dxf.includes('SECTION'));
  assert.ok(dxf.includes('ENTITIES'));
  assert.ok(dxf.includes('EOF'));
  assert.ok(dxf.includes('CORTE'));
  assert.ok(dxf.includes('CIRCLE') || dxf.includes('ARC'));
});

test('el DXF de producción corta interiores antes que exteriores', () => {
  const sh = makeShape(rect(0, 0, 100, 60), [circle(50, 30, 10)]);
  const entidades = entidadesCorte(generarDXF([sh]));
  assert.equal(entidades[0]['8'], 'CORTE_INTERIOR', 'el agujero debe salir antes que el contorno exterior');
  assert.equal(entidades.at(-1)['8'], 'CORTE', 'el exterior libera la pieza al final');
});

test('una pieza anidada en un agujero se corta antes de abrir ese agujero', () => {
  const marco = makeShape(rect(0, 0, 200, 200), [rect(50, 50, 100, 100)]);
  const piezaAdentro = makeShape(rect(0, 0, 20, 20));
  const entidades = entidadesCorte(generarDXF([{ shape: marco }, { shape: piezaAdentro, dx: 90, dy: 90 }]));
  const primerCorte = entidades.findIndex((e) => e['8'] === 'CORTE');
  const primerInterior = entidades.findIndex((e) => e['8'] === 'CORTE_INTERIOR');
  assert.ok(primerCorte >= 0 && primerInterior >= 0);
  assert.ok(primerCorte < primerInterior, 'la pieza chica debe cortarse antes que el agujero que la rodea');
  assert.equal(Number(entidades[primerCorte]['10']), 90, 'el primer exterior es la pieza contenida, no el marco grande');
});

test('ida y vuelta: escribir y volver a leer conserva las medidas', () => {
  const sh = makeShape(rect(0, 0, 200, 120), [circle(60, 60, 15), circle(140, 60, 15)]);
  const dxf = generarDXF([sh]);
  const r = leerDXF(dxf);
  assert.equal(r.piezas.length, 1, 'debe reconocer una sola pieza');
  assert.equal(r.piezas[0].holes.length, 2, 'debe reconocer los dos agujeros');
  const b = shapeBBox(r.piezas[0]);
  cerca(b.w, 200, 0.05, 'ancho');
  cerca(b.h, 120, 0.05, 'alto');
  cerca(shapeCutLength(r.piezas[0]), shapeCutLength(sh), 0.5, 'longitud de corte');
});

test('ida y vuelta con arcos: rectángulo redondeado', () => {
  const sh = makeShape(rect(0, 0, 150, 80, 12));
  const r = leerDXF(generarDXF([sh]));
  assert.equal(r.piezas.length, 1);
  cerca(shapeCutLength(r.piezas[0]), shapeCutLength(sh), 0.5);
});

test('detecta varias piezas independientes en un mismo archivo', () => {
  const a = makeShape(rect(0, 0, 100, 100));
  const b = makeShape(rect(200, 0, 100, 100));
  const r = leerDXF(generarDXF([a, b]));
  assert.equal(r.piezas.length, 2);
});

test('lee LWPOLYLINE con bulge (arcos en polilínea)', () => {
  const dxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LWPOLYLINE', '8', 'CORTE', '90', '4', '70', '1',
    '10', '0', '20', '0', '42', '0',
    '10', '100', '20', '0', '42', '0.4142135',
    '10', '100', '20', '50', '42', '0',
    '10', '0', '20', '50', '42', '0',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\r\n');
  const r = leerDXF(dxf);
  assert.equal(r.piezas.length, 1);
  assert.ok(r.piezas[0].outer.segs.some((s) => s.t === 'A'), 'el bulge debe convertirse en arco');
});

test('convierte automáticamente un archivo en pulgadas', () => {
  const dxf = [
    '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '1', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '1', '21', '0',
    '0', 'LINE', '8', '0', '10', '1', '20', '0', '11', '1', '21', '1',
    '0', 'LINE', '8', '0', '10', '1', '20', '1', '11', '0', '21', '1',
    '0', 'LINE', '8', '0', '10', '0', '20', '1', '11', '0', '21', '0',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\r\n');
  const r = leerDXF(dxf);
  const b = shapeBBox(r.piezas[0]);
  cerca(b.w, 25.4, 0.01, '1 pulgada = 25,4 mm');
});

test('avisa cuando hay contornos abiertos', () => {
  const dxf = [
    '0', 'SECTION', '2', 'ENTITIES',
    '0', 'LINE', '8', '0', '10', '0', '20', '0', '11', '100', '21', '0',
    '0', 'LINE', '8', '0', '10', '100', '20', '0', '11', '100', '21', '50',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\r\n');
  const r = leerDXF(dxf);
  assert.ok(r.avisos.some((a) => /abierto/i.test(a.msg)));
});

test('la capa PLEGADO no se cuenta como corte', () => {
  const sh = makeShape(rect(0, 0, 100, 50));
  const dxf = generarDXF([sh], { lineasPlegado: [{ x1: 50, y1: 0, x2: 50, y2: 50, label: 'P1' }] });
  const r = leerDXF(dxf);
  assert.equal(r.piezas.length, 1);
  cerca(shapeCutLength(r.piezas[0]), 300, 0.1, 'el pliegue no suma longitud de corte');
  assert.ok(r.plegado.length > 0, 'debe recuperar las líneas de plegado');
});

/* ================================================================== */
grupo('Reparación de DXF');

const lineaDXF = (a, b, c, d) => ['0', 'LINE', '8', '0', '10', a, '20', b, '11', c, '21', d];
const circuloDXF = (x, y, r) => ['0', 'CIRCLE', '8', '0', '10', x, '20', y, '40', r];
const armarDXF = (ents) => ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\r\n');
const rect100x50 = () => [lineaDXF(0, 0, 100, 0), lineaDXF(100, 0, 100, 50), lineaDXF(100, 50, 0, 50), lineaDXF(0, 50, 0, 0)];

test('un contorno dibujado dos veces: lo avisa sin tocarlo y, reparado, se corta una vez', () => {
  const dxf = armarDXF([...rect100x50(), ...rect100x50()]);
  const sin = leerDXF(dxf);
  // Sin reparar: el lector NO arregla solo, pero tiene que decirlo.
  assert.ok(sin.avisos.some((a) => a.codigo === 'reparable'), 'debe avisar que hay repetidos');
  assert.equal(sin.reparacion.aplicada, false);
  assert.equal(sin.reparacion.resumen.duplicados, 4);
  const con = leerDXF(dxf, { reparar: true });
  assert.equal(con.reparacion.aplicada, true);
  assert.equal(con.piezas.length, 1);
  cerca(shapeCutLength(con.conjunto), 300, 1e-6, 'el corte no se cobra dos veces');
  cerca(shapeArea(con.conjunto), 5000, 1e-6);
});

test('una sola línea repetida ya no hace perder la pieza entera', () => {
  const dxf = armarDXF([...rect100x50(), lineaDXF(100, 0, 0, 0)]); // repetida y AL REVÉS
  assert.equal(leerDXF(dxf).piezas.length, 0, 'sin reparar quedaba abierta');
  const r = leerDXF(dxf, { reparar: true });
  assert.equal(r.piezas.length, 1);
  cerca(shapeCutLength(r.conjunto), 300, 1e-6);
});

test('tramos colineales pisados se unen; los que sólo se tocan quedan como están', () => {
  const pisados = armarDXF([lineaDXF(0, 0, 60, 0), lineaDXF(40, 0, 100, 0), lineaDXF(100, 0, 100, 50), lineaDXF(100, 50, 0, 50), lineaDXF(0, 50, 0, 0)]);
  const r = leerDXF(pisados, { reparar: true });
  assert.equal(r.reparacion.resumen.solapados, 1);
  cerca(shapeCutLength(r.conjunto), 300, 1e-6);
  const seguidos = armarDXF([lineaDXF(0, 0, 50, 0), lineaDXF(50, 0, 100, 0), lineaDXF(100, 0, 100, 50), lineaDXF(100, 50, 0, 50), lineaDXF(0, 50, 0, 0)]);
  const s = leerDXF(seguidos, { reparar: true });
  assert.equal(s.reparacion.reparaciones.length, 0, 'dos tramos seguidos son un dibujo válido');
  assert.equal(s.stats.entidades, 5, 'no se fusionan vértices que el CAM puede usar');
});

test('un duplicado casi horizontal con ruido, dibujado al revés, también se detecta', () => {
  const r = repararSegmentos([
    { t: 'L', x1: 0, y1: 0, x2: 100, y2: 1e-9 },
    { t: 'L', x1: 100, y1: 0, x2: 0, y2: 1e-9 },
  ]);
  assert.equal(r.resumen.duplicados, 1);
  assert.equal(r.segs.length, 1);
});

test('un círculo repetido no duplica el agujero; un arco corto y su complemento no son repetidos', () => {
  const r = leerDXF(armarDXF([...rect100x50(), circuloDXF(50, 25, 10), circuloDXF(50, 25, 10)]), { reparar: true });
  assert.equal(r.piezas[0].holes.length, 1);
  cerca(shapeCutLength(r.conjunto), 300 + 2 * Math.PI * 10, 1e-6);
  const corto = { t: 'A', cx: 0, cy: 0, r: 10, a1: 0, a2: Math.PI / 2, ccw: true };
  const largo = { t: 'A', cx: 0, cy: 0, r: 10, a1: Math.PI / 2, a2: 0, ccw: true };
  assert.equal(repararSegmentos([corto, largo]).resumen.duplicados, 0);
  const alReves = { t: 'A', cx: 0, cy: 0, r: 10, a1: Math.PI / 2, a2: 0, ccw: false };
  assert.equal(repararSegmentos([corto, alReves]).resumen.duplicados, 1, 'el mismo arco recorrido al revés es el mismo corte');
});

test('cierra un hueco chico con un puente recto, sin mover ningún vértice', () => {
  const dxf = armarDXF([lineaDXF(0, 0, 100, 0), lineaDXF(100, 0, 100, 50), lineaDXF(100, 50, 0, 50), lineaDXF(0, 50, 0, 0.3)]);
  const r = leerDXF(dxf, { reparar: true });
  assert.equal(r.piezas.length, 1);
  assert.equal(r.reparacion.resumen.huecos, 1);
  cerca(r.reparacion.resumen.largoAgregado, 0.3, 1e-9);
  const b = shapeBBox(r.conjunto);
  cerca(b.w, 100, 1e-9);
  cerca(b.h, 50, 1e-9);
});

test('un hueco grande NO se cierra: es diseño, no error de dibujo, y queda informado', () => {
  const dxf = armarDXF([lineaDXF(0, 0, 100, 0), lineaDXF(100, 0, 100, 50), lineaDXF(100, 50, 0, 50), lineaDXF(0, 50, 0, 5)]);
  const r = leerDXF(dxf, { reparar: true, tolHueco: 50 });
  assert.equal(r.reparacion.tolHueco, HUECO_MAXIMO, 'el techo no se puede pasar');
  assert.equal(r.piezas.length, 0);
  assert.equal(r.reparacion.pendientes.length, 2, 'los dos extremos sueltos se informan');
  assert.ok(r.avisos.some((a) => /abierto/.test(a.msg)));
});

test('un garabato de medio milímetro no se "cierra" sobre sí mismo', () => {
  const r = repararSegmentos([{ t: 'L', x1: 0, y1: 0, x2: 0.4, y2: 0 }], { tolHueco: 0.5 });
  assert.equal(r.resumen.huecos, 0);
});

test('un dibujo limpio sale idéntico y sin avisos de reparación', () => {
  const sh = makeShape(rect(0, 0, 150, 80, 12), [circle(40, 40, 8), slot(100, 40, 30, 8)]);
  const dxf = generarDXF([sh]);
  const a = leerDXF(dxf);
  const b = leerDXF(dxf, { reparar: true });
  assert.equal(a.reparacion.disponible, false);
  assert.ok(!b.avisos.some((x) => x.codigo === 'reparado'));
  cerca(shapeCutLength(b.conjunto), shapeCutLength(a.conjunto), 1e-9);
  cerca(shapeArea(b.conjunto), shapeArea(a.conjunto), 1e-9);
});

/* ================================================================== */
grupo('Diseñador de productos');

const aceroGab = DEFAULT_MATERIALS[0];

test('gabinete chico: cuerpo de una pieza, puerta y placa, todo piezas de la biblioteca', () => {
  const r = diseñarProducto('gabinete', { W: 600, H: 800, D: 300 }, { espesor: 1.5, material: aceroGab });
  assert.equal(r.construccion, 'monobloc');
  assert.equal(r.bloqueado, false);
  assert.deepEqual(r.componentes.map((c) => c.piezaId), ['bandeja', 'tapa-pestanas', 'placa']);
  // La puerta suma su pestaña: el cuerpo es la profundidad total menos esa pestaña.
  const cuerpo = r.componentes[0];
  assert.equal(cuerpo.params.H, 300 - 20);
  assert.equal(cuerpo.params.L, 600);
  assert.equal(cuerpo.params.A, 800);
  assert.ok(r.accesorios.some((a) => /Bisagras/.test(a.nombre)));
  assert.ok(r.accesorios.every((a) => a.precio === undefined), 'los accesorios no llevan un precio inventado');
});

test('el peso del producto sale de las mismas piezas que se cotizan, no de una fórmula aparte', () => {
  const r = diseñarProducto('gabinete', { W: 600, H: 800, D: 300 }, { espesor: 2, material: aceroGab });
  let kg = 0;
  for (const c of r.componentes) {
    const pz = construir(c.piezaId, c.params, { espesor: c.espesor, material: aceroGab });
    kg += pesoKg(shapeArea(pz.shape), c.espesor, aceroGab.densidad) * c.cantidad;
  }
  cerca(r.resumen.pesoKg, kg, 1e-9);
});

test('un gabinete hondo pasa a U + techo y piso porque el monobloc no entra en la mesa', () => {
  const r = diseñarProducto('gabinete', { W: 1000, H: 1400, D: 400 }, { espesor: 1.5, material: aceroGab });
  assert.equal(r.construccion, 'armado');
  assert.ok(r.avisos.some((a) => /no entra en la mesa/.test(a.msg) && a.nivel === 'info'), 'dice por qué');
  assert.equal(r.bloqueado, false);
  for (const c of r.componentes) {
    const enMesa = (c.ancho <= 3000 && c.alto <= 1500) || (c.alto <= 3000 && c.ancho <= 1500);
    assert.ok(enMesa, `${c.nombre} ${c.ancho}×${c.alto} no entra`);
  }
});

test('armado: la U entra adentro de las pestañas de las tapas con holgura', () => {
  const t = 1.5;
  const r = diseñarProducto('gabinete', { W: 600, H: 800, D: 300, construccion: 'armado' }, { espesor: t, material: aceroGab });
  const u = r.componentes.find((c) => c.piezaId === 'canal-u');
  const tapas = r.componentes.find((c) => c.rol === 'tapas');
  assert.equal(tapas.cantidad, 2);
  // Por fuera, la U mide lo que queda adentro de las pestañas, menos 0,5 por lado.
  cerca(u.params.alma, tapas.params.L - 2 * t - 1, 1e-9);
  cerca(u.params.ala, tapas.params.A - 2 * t - 1, 1e-9);
  cerca(u.params.largo, 800 - 2 * t, 1e-9, 'la altura total es U + dos espesores de tapa');
});

test('un gabinete que no entra ni armado queda bloqueado y lo dice', () => {
  const r = diseñarProducto('gabinete', { W: 2000, H: 2000, D: 600 }, { espesor: 1.5, material: aceroGab });
  assert.equal(r.bloqueado, true);
  assert.ok(r.avisos.some((a) => a.nivel === 'error' && /mesa/.test(a.msg)));
});

test('ningún producto da error con sus valores de fábrica en 1, 1,5 y 2 mm', () => {
  for (const pr of PRODUCTOS) {
    for (const t of [1, 1.5, 2]) {
      const r = diseñarProducto(pr.id, paramsProducto(pr.id), { espesor: t, material: aceroGab });
      const errores = r.avisos.filter((a) => a.nivel === 'error');
      assert.equal(errores.length, 0, `${pr.id} en ${t} mm: ${errores.map((e) => e.msg).join(' / ')}`);
    }
  }
});

test('la bandeja toma cotas EXTERIORES: el desarrollo es L + 2H − 2 deducciones', () => {
  const t = 2;
  const pz = construir('bandeja', { L: 300, A: 200, H: 60 }, { espesor: t, material: aceroGab });
  const bd = pz.desarrollo.pliegues[0].BD;
  cerca(shapeBBox(pz.shape).w, 300 + 2 * 60 - 2 * bd, 1e-6);
  assert.equal(getPieza('bandeja').params.find((x) => x.key === 'L').label, 'Largo exterior');
  assert.equal(pz.modelo3D.L, 300 - 2 * t, 'el visor recibe la medida interior y le suma las paredes');
});

/* ================================================================== */
grupo('Importación STEP (Open CASCADE)');

// El mismo lector que usa la interfaz, corriendo en Node. Los modelos de
// tests/step/ son inventados (ver LEEME.md).
const occt = await createRequire(import.meta.url)('occt-import-js')();
const leerSTEP = (nombre) => piezasDesdeSTEP(
  occt.ReadStepFile(new Uint8Array(fs.readFileSync(path.join(__dirname, 'step', nombre))), PARAMETROS_MALLA)
);
// 200 × 120 con esquinas R10, agujero Ø20 y agujero Ø8
const AREA_PLACA_STEP = 200 * 120 - (4 - Math.PI) * 100 - Math.PI * 100 - Math.PI * 16;
const CORTE_PLACA_STEP = 2 * (180 + 100) + 2 * Math.PI * 10 + 2 * Math.PI * 10 + 2 * Math.PI * 4;

test('una placa plana: espesor, medidas, área y corte EXACTOS (arcos reconstruidos)', () => {
  const r = leerSTEP('placa.step');
  assert.equal(r.cuerpos.length, 1);
  const c = r.cuerpos[0];
  assert.equal(c.plana, true);
  cerca(c.espesor, 2, 1e-6, 'espesor');
  const b = shapeBBox(c.shape);
  cerca(b.w, 200, 1e-3);
  cerca(b.h, 120, 1e-3);
  // Sin reconstruir arcos la malla subestima el área; el material se cobra con esto.
  cerca(shapeArea(c.shape), AREA_PLACA_STEP, AREA_PLACA_STEP * 1e-5, 'área');
  cerca(shapeCutLength(c.shape), CORTE_PLACA_STEP, 0.01, 'largo de corte');
  assert.equal(shapePiercings(c.shape), 3);
  assert.deepEqual(c.shape.holes.map((h) => h.segs.length), [1, 1], 'los agujeros vuelven a ser círculos');
  assert.equal(c.shape.outer.segs.length, 8, '4 lados y 4 radios, sin cuerdas sueltas');
  assert.equal(auditarFabricabilidad(c.shape, { espesor: 2 }).bloqueado, false);
});

test('la misma placa girada en el espacio sale igual y alineada con sus lados', () => {
  const c = leerSTEP('placa-girada.step').cuerpos[0];
  assert.equal(c.plana, true);
  cerca(c.espesor, 2, 1e-6);
  const b = shapeBBox(c.shape);
  cerca(Math.max(b.w, b.h), 200, 1e-3);
  cerca(Math.min(b.w, b.h), 120, 1e-3);
  cerca(shapeArea(c.shape), AREA_PLACA_STEP, AREA_PLACA_STEP * 1e-5);
});

test('una pieza plegada NO se despliega a ojo: se informa con su espesor', () => {
  const c = leerSTEP('escuadra.step').cuerpos[0];
  assert.equal(c.plana, false);
  assert.equal(c.motivo, 'plegada');
  cerca(c.espesor, 2, 1e-6);
  assert.equal(c.shape, undefined, 'no inventa un desarrollo');
  assert.ok(c.avisos.some((a) => a.nivel === 'error' && /desarrollo/.test(a.msg)));
});

test('un STEP ilegible no revienta: lo dice', () => {
  const r = piezasDesdeSTEP(occt.ReadStepFile(new TextEncoder().encode('esto no es un STEP'), PARAMETROS_MALLA));
  assert.equal(r.cuerpos.length, 0);
  assert.ok(r.avisos.some((a) => a.nivel === 'error'));
});

/* ================================================================== */
grupo('Biblioteca paramétrica');

test('la transición cuadrado-redondo conserva las longitudes verdaderas', () => {
  // Es la prueba que importa en un desarrollo: si los bordes desarrollados no
  // miden lo mismo que en el espacio, la pieza no cierra al rolarla y se tira
  // la chapa. Se verifica contra el perímetro de cada boca.
  for (const [lado, dia, h] of [[400, 250, 300], [600, 300, 400], [800, 200, 500]]) {
    const r = construir('transicion', { lado, dia, h, divisiones: 10 }, { espesor: 2, material: acero });
    const pts = flattenPath(r.shape.outer, 0.1);

    let inferior = 0;
    for (let i = 0; i < 4; i++) inferior += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    cerca(inferior, r.info.perimetroCuadrado, r.info.perimetroCuadrado * 0.01,
      'el borde de la boca cuadrada tiene que medir su perímetro');

    // El borde superior, descartando el segmento de la costura
    const seg = [];
    for (let i = 5; i < pts.length - 1; i++) seg.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
    seg.sort((a, b) => a - b);
    const superior = seg.slice(0, seg.length - 1).reduce((a, b) => a + b, 0);
    cerca(superior, r.info.perimetroRedondo, r.info.perimetroRedondo * 0.02,
      'el borde de la boca redonda tiene que medir su perímetro');
  }
});

test('el desarrollo de la abrazadera va por la fibra neutra, no por el diámetro', () => {
  /* Error clásico: desarrollar el arco con el diámetro exterior del caño. La
     abrazadera sale larga y no aprieta. El arco tiene que medir entre el
     semiperímetro del caño y el de la cara exterior de la chapa. */
  for (const [dia, t] of [[60, 2], [110, 2], [32, 1.5]]) {
    const r = construir('abrazadera-cano', { diaCano: dia, pata: 35 }, { espesor: t, material: acero });
    const interior = (Math.PI * dia) / 2;
    const exterior = (Math.PI * (dia + 2 * t)) / 2;
    assert.ok(
      r.info.arcoDesarrollado > interior && r.info.arcoDesarrollado < exterior,
      `Ø${dia} en ${t} mm: el arco dio ${r.info.arcoDesarrollado.toFixed(1)} y tiene que caer entre ${interior.toFixed(1)} y ${exterior.toFixed(1)}`
    );
    cerca(r.info.desarrollo, r.info.arcoDesarrollado + 2 * 35, 0.01, 'el desarrollo es el arco más las dos patas');
  }
});

test('el parante de rack y el estante comparten el paso de ranuras', () => {
  // Si el paso no se respeta, el estante no encastra: es el fallo que aparece
  // recién en el armado, con la chapa ya cortada.
  const paso = 50;
  const r = construir('parante-rack', { altura: 2000, paso, extremos: 60, perfil: 'L' },
    { espesor: 2, material: acero });
  // (2000 − 2×60) / 50 + 1 = 38,6 → 38 ranuras por ala, dos alas
  assert.equal(r.info.ranurasPorAla, 38, `dio ${r.info.ranurasPorAla} ranuras por ala`);
  assert.equal(r.info.ranuras, 76);

  // Y el perfil C tiene tres alas ranuradas, no dos
  const c = construir('parante-rack', { altura: 2000, paso, extremos: 60, perfil: 'C' },
    { espesor: 2, material: acero });
  assert.equal(c.info.ranuras, 38 * 3, 'el perfil C ranura las tres caras');
});

test('las piezas de estantería y racks se construyen en todos los espesores usables', () => {
  /* Mismo criterio que las plantillas de plegado: una pieza con cotas de
     fantasía compila igual y falla en la plegadora. Acá se verifica que el
     desarrollo exista, tenga área y que ninguna ala quede por debajo del ala
     mínima de su matriz. */
  const nuevas = ['parante-rack', 'estante-rack', 'mensula-pared', 'larguero-rack', 'peldano-escalera', 'abrazadera-cano'];
  for (const id of nuevas) {
    for (const t of [1.5, 2, 3]) {
      const r = construir(id, {}, { espesor: t, material: acero });
      const b = shapeBBox(r.shape);
      assert.ok(shapeArea(r.shape) > 0, `${id} en ${t} mm no tiene área`);
      assert.ok(b.w > 0 && b.h > 0, `${id} en ${t} mm no tiene desarrollo`);
      assert.ok(!(r.avisos || []).some((a) => a.nivel === 'error'),
        `${id} en ${t} mm da error: ${(r.avisos || []).find((a) => a.nivel === 'error')?.msg}`);
      // Nada puede quedar fuera de la chapa más grande que compra el taller
      assert.ok(Math.min(b.w, b.h) <= 1500, `${id} en ${t} mm no entra en ninguna chapa: ${b.w}×${b.h}`);
    }
  }
});

test('el estante avisa cuando la luz es demasiada para el ala', () => {
  const flojo = construir('estante-rack', { ancho: 1200, fondo: 400, ala: 20 }, { espesor: 1.5, material: acero });
  assert.ok(flojo.avisos.some((a) => a.nivel === 'aviso' && /pandear/.test(a.msg)),
    'un estante de 1200 mm con ala de 20 tiene que avisar');
  const firme = construir('estante-rack', { ancho: 600, fondo: 400, ala: 40 }, { espesor: 2, material: acero });
  assert.ok(!firme.avisos.some((a) => /pandear/.test(a.msg)), 'uno de 600 con ala de 40 no debe avisar');
  // Y la carga admisible tiene que crecer con el espesor y caer con la luz
  const grueso = construir('estante-rack', { ancho: 600, fondo: 400, ala: 40 }, { espesor: 3, material: acero });
  assert.ok(grueso.info.cargaAdmisibleKg > firme.info.cargaAdmisibleKg, 'más espesor tiene que aguantar más');
  const largo = construir('estante-rack', { ancho: 1200, fondo: 400, ala: 40 }, { espesor: 2, material: acero });
  assert.ok(largo.info.cargaAdmisibleKg < firme.info.cargaAdmisibleKg, 'más luz tiene que aguantar menos');
});

test('la tolva piramidal usa la altura inclinada, no la vertical', () => {
  // Error clásico: cortar el faldón con la altura de la tolva. Queda corto y
  // no llega, porque el retiro lateral alarga el faldón.
  const r = construir('tolva-piramidal',
    { supA: 600, supB: 600, infA: 200, infB: 200, h: 400, pestana: 0 },
    { espesor: 2, material: acero });
  const retiro = (600 - 200) / 2;
  const esperada = Math.sqrt(400 * 400 + retiro * retiro);
  cerca(r.info.alturaInclinada, esperada, 0.5);
  assert.ok(r.info.alturaInclinada > 400, 'la inclinada siempre supera a la vertical');
  const b = shapeBBox(r.shape);
  cerca(b.h, esperada, 1, 'el faldón cortado tiene que tener esa altura');
});

test('el piñón sale con el diámetro primitivo de norma', () => {
  // Dp = paso / sen(180/z)
  for (const [z, paso] of [[19, 12.7], [25, 15.875], [12, 9.525]]) {
    const r = construir('pinon', { z, paso: String(paso) }, { espesor: 4, material: acero });
    const esperado = paso / Math.sin(Math.PI / z);
    cerca(r.info.primitivo, esperado, 0.01, `z=${z} paso=${paso}`);
    assert.ok(r.info.exterior > r.info.primitivo, 'el exterior tiene que superar al primitivo');
  }
});

test('la brida cuadrada pone los pernos que se le piden', () => {
  const cuatro = construir('brida-cuadrada', { ochoPernos: false, diaInt: 80 }, { espesor: 3, material: acero });
  const ocho = construir('brida-cuadrada', { ochoPernos: true, diaInt: 80 }, { espesor: 3, material: acero });
  // agujero central + pernos
  assert.equal(cuatro.shape.holes.length, 5);
  assert.equal(ocho.shape.holes.length, 9);
});

test('el anillo partido es un solo contorno, sin agujero suelto', () => {
  const entero = construir('anillo', { partido: false }, { espesor: 3, material: acero });
  const partido = construir('anillo', { partido: true }, { espesor: 3, material: acero });
  assert.equal(entero.shape.holes.length, 1, 'el entero tiene su agujero interior');
  assert.equal(partido.shape.holes.length, 0,
    'el partido es una C: si dejara el agujero, el interior se caería como pieza suelta');
});

test('la bandeja portacables no perfora las alas', () => {
  const r = construir('bandeja-portacables',
    { ancho: 200, altura: 60, largo: 1000, perforada: true, diaUnion: 0 },
    { espesor: 1.5, material: acero });
  const bd = r.desarrollo.pliegues[0].BD;
  const x1 = 60 - bd / 2;
  const x2 = x1 + 200 - bd;
  for (const h of r.shape.holes) {
    const b = pathBBox(h);
    assert.ok(b.minX > x1 && b.maxX < x2,
      'perforar el ala la debilita justo donde trabaja: los agujeros van sólo en el fondo');
  }
});

test('todas las piezas se construyen sin error', () => {
  for (const def of PIEZAS) {
    const r = construir(def.id, paramsPorDefecto(def.id), { espesor: 2, material: acero });
    assert.ok(r.shape?.outer?.segs?.length, `${def.id} no generó contorno`);
    const b = shapeBBox(r.shape);
    assert.ok(b.w > 0 && b.h > 0, `${def.id} tiene bounding box nulo`);
    assert.ok(isFinite(shapeCutLength(r.shape)), `${def.id} longitud de corte inválida`);
  }
});

test('todas las piezas producen un modelo 3D con caras', () => {
  for (const def of PIEZAS) {
    const r = construir(def.id, paramsPorDefecto(def.id), { espesor: 2, material: acero });
    const mesh = construirMesh({ shape: r.shape, modelo3D: r.modelo3D }, 2, 1.6);
    assert.ok(mesh.faces.length > 0, `${def.id} no generó caras 3D`);
    for (const f of mesh.faces) {
      for (const p of f.pts) {
        assert.ok(p.every(Number.isFinite), `${def.id} tiene vértices inválidos`);
      }
    }
  }
});

test('el desarrollo del ángulo L coincide con el cálculo de plegado', () => {
  const r = construir('angulo-l', { a: 50, b: 40, largo: 500, angulo: 90, nAgujeros: 0 }, { espesor: 2, material: acero });
  const d = calcularDesarrollo([50, 40], [90], 2, acero, null, 500);
  const b = shapeBBox(r.shape);
  cerca(b.w, d.desarrollo, 0.01);
});

test('la bandeja tiene los 4 pliegues y el desarrollo esperado', () => {
  const r = construir('bandeja', { L: 300, A: 200, H: 60, esquina: 'redondo' }, { espesor: 2, material: acero });
  assert.equal(r.pliegues.length, 4);
  const b = shapeBBox(r.shape);
  assert.ok(b.w > 300 && b.w < 300 + 2 * 60, 'el desarrollo debe estar entre la base y base+2·altura');
  assert.ok(b.h > 200 && b.h < 200 + 2 * 60);
});

test('la virola desarrolla π×D', () => {
  const r = construir('virola', { dia: 300, alto: 500, referencia: 'medio', costura: 0, nAgujeros: 0 }, { espesor: 2, material: acero });
  const b = shapeBBox(r.shape);
  cerca(b.w, Math.PI * (300 - 2), 0.01);
});

test('el cono genera un sector con el ángulo correcto', () => {
  const r = construir('cono', { d1: 400, d2: 150, h: 300, costura: 0, partes: 1 }, { espesor: 1, material: acero });
  const d1 = 399;
  const d2 = 149;
  const L = Math.sqrt(300 ** 2 + ((d1 - d2) / 2) ** 2);
  const R1 = (L * d1) / (d1 - d2);
  cerca(r.info.generatriz, L, 0.01);
  cerca(r.info.radioMayor, R1, 0.01);
  cerca(r.info.anguloDesarrollo, (180 * (Math.PI * d1)) / (R1 * Math.PI), 0.01);
});

test('el engranaje tiene el diámetro primitivo m·z', () => {
  const r = construir('engranaje', { z: 20, modulo: 4, anguloPresion: 20, diaEje: 15 }, { espesor: 3, material: acero });
  cerca(r.info.primitivo, 80, 0.001);
  cerca(r.info.exterior, 88, 0.001);
  const b = shapeBBox(r.shape);
  cerca(b.w, 88, 0.6, 'el bounding box debe coincidir con el diámetro exterior');
});

test('la rejilla genera la cantidad de agujeros esperada', () => {
  const r = construir('rejilla', { w: 100, h: 100, margen: 10, dia: 5, paso: 10, tresbolillo: false, forma: 'circulo', r: 0 }, { espesor: 1.5, material: acero });
  assert.equal(r.shape.holes.length, 9 * 9);
});

test('el panel de rack mide 482,6 mm', () => {
  const r = construir('panel-rack', { u: 2, conVentilacion: false }, { espesor: 2, material: acero });
  const b = shapeBBox(r.shape);
  cerca(b.w, 482.6, 0.01);
  cerca(b.h, 88.9, 0.01);
});

test('los parámetros fuera de rango se corrigen solos', () => {
  const r = construir('placa', { w: -50, h: 200, r: 999 }, { espesor: 2, material: acero });
  const b = shapeBBox(r.shape);
  assert.ok(b.w > 0 && b.h > 0);
});

/* ================================================================== */
grupo('Precios');

test('cotiza una placa simple con todos los componentes', () => {
  const sh = makeShape(rect(0, 0, 200, 150), [circle(100, 75, 20)]);
  const r = cotizarItem({ nombre: 'Placa', shape: sh, materialId: 'acero-sae1010', espesor: 3, cantidad: 10 }, CTX);
  assert.ok(!r.error, r.error);
  assert.ok(r.costos.material > 0, 'material');
  assert.ok(r.costos.corte > 0, 'corte');
  assert.ok(r.costos.gas > 0, 'gas');
  assert.ok(r.precio.neto > r.costos.total, 'el precio debe cubrir el costo');
  cerca(r.precio.unitario * r.cantidad, r.precio.neto, 1e-6);
});

test('avisa cuando un componente del costo horario domina de forma absurda', () => {
  const est = calcularEstructura(DEFAULT_CONFIG.estructura);

  // El caso real: $150.000/h de consumibles contra los $2.800 de fábrica
  const rota = { ...DEFAULT_MACHINE, costo: { ...DEFAULT_MACHINE.costo, consumiblesHora: 150000 } };
  const avisos = revisarCostoHora(rota, est);
  assert.equal(avisos.length, 1, 'tiene que avisar');
  assert.equal(avisos[0].componente, 'consumibles');
  assert.ok(avisos[0].pct > 0.7 && avisos[0].nivel === 'error');

  // La máquina de fábrica no puede disparar el aviso, o nadie le da bola
  assert.equal(revisarCostoHora(DEFAULT_MACHINE, est).length, 0, 'los valores de fábrica son sanos');
});

test('el corte y la puesta a punto se cobran por separado', () => {
  // Una placa chica en chapa fina: cortarla son segundos, prepararla minutos.
  // Mezclarlos mostraba "corte láser 4m 42s", que es un tiempo que no existe.
  const sh = makeShape(rect(0, 0, 200, 150), [circle(20, 20, 4), circle(180, 130, 4)]);
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 1.2, cantidad: 1 }, CTX);

  assert.ok(r.corte.tPieza < 30, `cortar esta placa no puede tardar ${r.corte.tPieza.toFixed(0)}s`);
  cerca(r.costos.tPreparacion, r.corte.tSetup + r.corte.tChapas, 1e-9, 'preparación = setup + carga');

  // La suma no cambió: sigue siendo el tiempo de máquina completo
  const costoHora = r.costos.costoHoraLaser;
  cerca(r.costos.corte + r.costos.preparacion, (r.corte.tTotal / 3600) * costoHora, 1e-6);

  // Y en un trabajo de una pieza la preparación tiene que dominar
  assert.ok(r.costos.preparacionPct > 0.5, 'con una sola pieza el precio es casi todo preparación');
});

test('con más cantidad la preparación se diluye y el unitario se desploma', () => {
  const sh = makeShape(rect(0, 0, 200, 150));
  const base = { shape: sh, materialId: 'acero-sae1010', espesor: 1.2 };
  const uno = cotizarItem({ ...base, cantidad: 1 }, CTX);
  const cien = cotizarItem({ ...base, cantidad: 100 }, CTX);

  assert.ok(cien.costos.preparacionPct < uno.costos.preparacionPct / 5, 'la preparación se reparte');
  assert.ok(cien.precio.unitario < uno.precio.unitario / 3, 'el unitario tiene que caer fuerte');
  // Pero el tiempo de preparación en segundos es el mismo: un programa, una chapa
  cerca(cien.corte.tSetup, uno.corte.tSetup, 1e-9);
});

test('el precio unitario baja con la cantidad', () => {
  const sh = makeShape(rect(0, 0, 150, 100));
  const base = { nombre: 'X', shape: sh, materialId: 'acero-sae1010', espesor: 2 };
  const u1 = cotizarItem({ ...base, cantidad: 1 }, CTX).precio.unitario;
  const u100 = cotizarItem({ ...base, cantidad: 100 }, CTX).precio.unitario;
  assert.ok(u100 < u1, `unitario a 100 (${u100.toFixed(0)}) debe ser menor que a 1 (${u1.toFixed(0)})`);
});

test('el inoxidable sale bastante más caro que el acero', () => {
  const sh = makeShape(rect(0, 0, 200, 200));
  const a = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 5 }, CTX);
  const i = cotizarItem({ shape: sh, materialId: 'inox-304', espesor: 2, cantidad: 5 }, CTX);
  assert.ok(i.precio.neto > a.precio.neto * 1.5);
});

test('el plegado suma costo y tiempo', () => {
  const sh = makeShape(rect(0, 0, 200, 500));
  const sin = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 10 }, CTX);
  const con = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 10, plegado: { pliegues: 2, largoPliegue: 500, angulo: 90 } }, CTX);
  assert.ok(con.costos.plegado > 0);
  assert.ok(con.precio.neto > sin.precio.neto);
  assert.ok(con.datosPliegue.matrizV > 0);
});

test('los acabados se cobran según su base (peso o superficie)', () => {
  const sh = makeShape(rect(0, 0, 500, 500));
  const base = { shape: sh, materialId: 'acero-sae1010', espesor: 3, cantidad: 4 };
  const pintura = cotizarItem({ ...base, acabadoId: 'pintura-polvo' }, CTX);
  const galv = cotizarItem({ ...base, acabadoId: 'galvanizado' }, CTX);
  assert.ok(pintura.costos.acabado > 0 && galv.costos.acabado > 0);
  const vPintura = DEFAULT_CONFIG.acabados.find((a) => a.id === 'pintura-polvo').valor;
  const vGalv = DEFAULT_CONFIG.acabados.find((a) => a.id === 'galvanizado').valor;
  cerca(pintura.costos.acabado, pintura.costos.detalleAcabado.superficieM2 * vPintura, 1);
  cerca(galv.costos.acabado, galv.geometria.pesoTotal * vGalv, 1);
});

test('el recargo por urgencia se aplica sobre el precio', () => {
  const sh = makeShape(rect(0, 0, 300, 300));
  const normal = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 5 }, CTX);
  const express = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 5, urgencia: 'express' }, CTX);
  assert.ok(express.precio.neto > normal.precio.neto);
});

test('los descuentos por cantidad respetan los escalones', () => {
  assert.equal(descuentoPorCantidad(5, DEFAULT_CONFIG.comercial.descuentos), 0);
  assert.equal(descuentoPorCantidad(10, DEFAULT_CONFIG.comercial.descuentos), 5);
  assert.equal(descuentoPorCantidad(120, DEFAULT_CONFIG.comercial.descuentos), 18);
  assert.equal(descuentoPorCantidad(1000, DEFAULT_CONFIG.comercial.descuentos), 25);
});

test('el redondeo comercial va hacia arriba', () => {
  assert.equal(redondear(1234, 100), 1300);
  assert.equal(redondear(1200, 100), 1200);
});

test('el presupuesto suma los ítems, aplica IVA y respeta el mínimo', () => {
  const sh = makeShape(rect(0, 0, 400, 300), [circle(200, 150, 30)]);
  const p = cotizarPresupuesto({
    items: [
      { nombre: 'A', shape: sh, materialId: 'acero-sae1010', espesor: 3, cantidad: 12 },
      { nombre: 'B', shape: makeShape(rect(0, 0, 100, 100)), materialId: 'inox-304', espesor: 2, cantidad: 30 },
    ],
  }, CTX);
  assert.equal(p.items.length, 2);
  cerca(p.resumen.iva, p.resumen.subtotal * 0.21, 0.01);
  cerca(p.resumen.total, p.resumen.subtotal + p.resumen.iva, 0.01);
  assert.ok(p.resumen.subtotal >= DEFAULT_CONFIG.comercial.minimoFacturacion);
  assert.ok(p.resumen.piezasTotales === 42);
  assert.ok(p.resumen.utilidadPct > 0 && p.resumen.utilidadPct < 100);
});

test('una pieza que no entra en la chapa devuelve el error correspondiente', () => {
  const sh = makeShape(rect(0, 0, 4000, 200));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  assert.ok(r.nesting.error, 'debe informar que no entra');
});

test('un espesor por encima del máximo devuelve error explicativo', () => {
  const sh = makeShape(rect(0, 0, 100, 100));
  // El inoxidable a 3 kW llega hasta 12 mm: pedir 20 tiene que fallar claro
  const r = cotizarItem({ shape: sh, materialId: 'inox-304', espesor: 20, cantidad: 1 }, CTX);
  assert.ok(r.error, 'debería informar que no se puede cortar');
  assert.ok(/supera|no tiene datos/i.test(r.error), `mensaje poco claro: ${r.error}`);
});

/* ================================================================== */
/* ================================================================== */

grupo('Material puesto por el cliente');

const PLACA_MC = makeShape(rect(0, 0, 300, 200), [circle(150, 100, 15)]);
const ITEM_MC = { shape: PLACA_MC, materialId: 'acero-sae1010', espesor: 2, cantidad: 5 };

test('no se cobra la chapa', () => {
  const r = cotizarItem({ ...ITEM_MC, materialCliente: true }, CTX);
  assert.equal(r.costos.material, 0);
  assert.ok(/cliente/i.test(r.costos.modoMaterial));
  assert.ok(r.costos.materialDelCliente);
});

test('el tiempo de máquina se recarga, y el recargo es explícito', () => {
  const propio = cotizarItem(ITEM_MC, CTX);
  const cliente = cotizarItem({ ...ITEM_MC, materialCliente: true }, CTX);
  const pct = DEFAULT_CONFIG.comercial.recargoMaterialCliente;

  cerca(
    cliente.costos.corte + cliente.costos.preparacion,
    (propio.costos.corte + propio.costos.preparacion) * (1 + pct / 100),
    1e-6,
    'el recargo va sobre el tiempo de máquina'
  );
  cerca(
    cliente.costos.recargoMaterialCliente,
    (propio.costos.corte + propio.costos.preparacion) * (pct / 100),
    1e-6,
    'y se informa por separado para poder explicarlo'
  );
});

test('sale más barato que poniendo el material, pero no gratis', () => {
  const propio = cotizarItem(ITEM_MC, CTX);
  const cliente = cotizarItem({ ...ITEM_MC, materialCliente: true }, CTX);
  assert.ok(cliente.costos.total < propio.costos.total, 'sin chapa tiene que salir menos');
  assert.ok(cliente.costos.total > 0);
  // Y se puede decir cuánto se ahorra el cliente
  assert.ok(cliente.costos.materialSiLoPusieraElTaller > 0);
});

test('el peso y la geometría se siguen calculando', () => {
  // Hacen falta igual: para el acabado, para el plegado y para decirle al
  // cliente cuánta chapa tiene que traer.
  const r = cotizarItem({ ...ITEM_MC, materialCliente: true }, CTX);
  assert.ok(r.geometria.pesoTotal > 0);
  assert.ok(r.geometria.pesoPieza > 0);
  assert.ok(r.nesting.chapas >= 1, 'sigue diciendo cuántas chapas hacen falta');
});

test('con recargo en cero queda sólo el tiempo de máquina', () => {
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, recargoMaterialCliente: 0 } };
  const ctx = { ...CTX, config: cfg };
  const propio = cotizarItem(ITEM_MC, ctx);
  const cliente = cotizarItem({ ...ITEM_MC, materialCliente: true }, ctx);
  cerca(cliente.costos.corte, propio.costos.corte, 1e-9);
  assert.equal(cliente.costos.recargoMaterialCliente, 0);
});

test('sin la marca, nada cambia', () => {
  const a = cotizarItem(ITEM_MC, CTX);
  const b = cotizarItem({ ...ITEM_MC, materialCliente: false }, CTX);
  cerca(b.costos.total, a.costos.total, 1e-9);
  assert.equal(b.costos.recargoMaterialCliente, 0);
});

test('respeta la chapa que trae el cliente', () => {
  // La chapa es de él y vuelve con su recorte: no se anida en la estándar
  const chica = cotizarItem({ ...ITEM_MC, materialCliente: true, chapa: { w: 1000, h: 500 } }, CTX);
  const estandar = cotizarItem({ ...ITEM_MC, materialCliente: true }, CTX);
  assert.equal(chica.nesting.chapa.w, 1000);
  assert.ok(chica.nesting.chapas >= estandar.nesting.chapas, 'en una chapa más chica entran menos');
});

/* ================================================================== */

grupo('Micro-uniones');

const KF_MU = await import('../src/core/kerf.js');

test('una pieza chica en automático recibe micro-uniones', () => {
  const sh = makeShape(rect(0, 0, 35, 25));
  const plan = planificarMicroUniones(sh, { espesor: 1.2, material: acero, cantidad: 10 });
  assert.equal(plan.activa, true);
  assert.equal(plan.cantidadUniones, 2);
  assert.ok(plan.ancho >= 0.35 && plan.ancho <= 0.8);
  assert.equal(plan.segundosDesbarbado, 100);
});

test('una pieza grande no recibe puentes si no se fuerzan', () => {
  const sh = makeShape(rect(0, 0, 500, 300));
  const plan = planificarMicroUniones(sh, { espesor: 2, material: acero });
  assert.equal(plan.activa, false);
});

test('forzar micro-uniones funciona aunque la pieza sea grande', () => {
  const sh = makeShape(rect(0, 0, 500, 300));
  const plan = planificarMicroUniones(sh, { espesor: 2, material: acero, modo: 'si' });
  assert.equal(plan.activa, true);
});

test('aplicar micro-uniones abre el contorno exterior del DXF', () => {
  const sh = makeShape(rect(0, 0, 35, 25));
  const plan = planificarMicroUniones(sh, { espesor: 1.2, material: acero });
  const prod = aplicarMicroUniones(sh, plan);
  assert.ok(shapeCutLength(prod) < shapeCutLength(sh), 'deja tramos sin cortar');

  const dxf = generarDXF([prod]);
  const vuelta = leerDXF(dxf);
  assert.equal(vuelta.piezas.length, 0, 'el contorno queda abierto por los puentes');
  assert.ok(vuelta.abiertos.length >= 2, 'el CAM recibe segmentos de corte separados');
});

test('cotizar con micro-uniones suma el repaso manual y lo deja explicado', () => {
  const sh = makeShape(rect(0, 0, 35, 25));
  const sin = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 1.2, cantidad: 10, microUniones: 'no' }, CTX);
  const con = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 1.2, cantidad: 10, microUniones: 'auto' }, CTX);
  assert.equal(con.microUniones.activa, true);
  assert.ok(con.costos.microUniones > 0);
  assert.ok(con.costos.total > sin.costos.total);
  assert.equal(con.tiempos.microUniones, con.microUniones.segundosDesbarbado);
});

test('un disco o una arandela reciben puentes en el arco, enfrentados', () => {
  const disco = makeShape(circle(40, 40, 40), [circle(40, 40, 10)]);
  const plan = planificarMicroUniones(disco, { espesor: 2, material: acero });
  assert.equal(plan.activa, true, 'antes salía "no hay rectas suficientes"');
  assert.equal(plan.cantidadUniones, 2);
  const [a, b] = plan.uniones;
  assert.ok(Math.abs(Math.abs(b.offset - a.offset) - a.largo / 2) < 1e-9, 'a media vuelta uno del otro');
  const prod = aplicarMicroUniones(disco, plan);
  assert.equal(prod.outer.segs.length, 2, 'el círculo queda en dos arcos');
  assert.ok(Math.abs(shapeCutLength(disco) - shapeCutLength(prod) - 2 * plan.ancho) < 1e-9);
  assert.ok(prod.outer.segs.every((sg) => sg.t === 'A' && sg.r === 40), 'siguen siendo arcos del mismo radio');
});

test('el segundo puente va lejos del primero, no en el lado de al lado', () => {
  const sh = makeShape(rect(0, 0, 60, 40, 5));
  const plan = planificarMicroUniones(sh, { espesor: 2, material: acero, modo: 'si' });
  const pts = plan.uniones.map((u) => {
    const sg = sh.outer.segs[u.segIndex];
    return [(sg.x1 + sg.x2) / 2, (sg.y1 + sg.y2) / 2];
  });
  assert.ok(Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) >= 40 - 1e-9, JSON.stringify(pts));
});

test('compensar la sangría conserva los puentes de un disco', () => {
  const disco = makeShape(circle(40, 40, 40));
  const plan = planificarMicroUniones(disco, { espesor: 2, material: acero, modo: 'si' });
  const r = KF_MU.formaParaDXF(disco, { kerf: 0.2, microUniones: plan });
  assert.equal(r.errores.length, 0);
  assert.equal(r.shape.outer.segs.length, 2);
  assert.ok(r.shape.outer.segs.every((sg) => Math.abs(sg.r - 40.1) < 1e-12));
});

test('el ancho de la micro-unión crece con el espesor pero queda acotado', () => {
  assert.equal(anchoMicroUnion(0.8), 0.35);
  assert.equal(anchoMicroUnion(10), 0.8);
  assert.equal(anchoMicroUnion(2), 0.5);
});

/* ================================================================== */

grupo('Copiloto');

const CFG_COPILOTO = { estructura: { horasPorDia: 8, ocupacionProductiva: 60 }, comercial: { margen: 150, aprovechamientoObjetivo: 0.78, tipoCambio: 1550, minimoPorItem: 20000, minimoFacturacion: 30000 } };

test('un taller vacío pide cargar datos, no inventa hallazgos', () => {
  /* Lo más fácil de hacer mal: un tablero recién instalado que muestra
     "3 presupuestos en riesgo" cuando no hay ninguno. */
  const r = copiloto({ config: CFG_COPILOTO, maquinas: [], materiales: [], presupuestos: [], ordenes: [] });
  assert.equal(r.arranque, true);
  assert.ok(!r.sugerencias.some((s) => s.tipo === 'plata'), 'sin cartera no hay plata en riesgo');
  assert.ok(!r.sugerencias.some((s) => s.tipo === 'promesa'), 'sin órdenes no hay promesas rotas');
});

test('la plata va primero que un dato mal cargado', () => {
  const p = (id) => ({
    id, estado: 'enviado', resumen: { costo: 100000, subtotal: 105000 },
    items: [{ materialId: 'acero-sae1010', _pesoTotal: 40, _precioKgMaterial: 3800 }],
  });
  const r = copiloto({
    config: { ...CFG_COPILOTO, comercial: { ...CFG_COPILOTO.comercial, margen: 0 } }, // error de dato
    maquinas: [], materiales: [{ id: 'acero-sae1010', precioKg: 4200 }],
    presupuestos: [p('a')], ordenes: [],
  });
  assert.equal(r.sugerencias[0].tipo, 'plata', `primero: ${r.sugerencias[0].titulo}`);
});

test('el impacto en pesos es null cuando no se puede calcular, nunca cero', () => {
  /* Cero significa "no cuesta nada", que es una afirmación distinta de "no sé
     cuánto cuesta" y casi siempre falsa. */
  const r = copiloto({ config: CFG_COPILOTO, maquinas: [], materiales: [], presupuestos: [], ordenes: [] });
  for (const s of r.sugerencias) {
    assert.ok(s.impactoPesos === null || s.impactoPesos > 0, `${s.titulo}: ${s.impactoPesos}`);
  }
});

test('cada sugerencia trae evidencia y adónde ir', () => {
  const r = copiloto({ config: CFG_COPILOTO, maquinas: [{ id: 'l', tipo: 'laser' }], materiales: [], presupuestos: [], ordenes: [] });
  assert.ok(r.hay > 0);
  for (const s of r.sugerencias) {
    assert.ok(s.porque && s.porque.length > 20, `${s.titulo} sin evidencia`);
    assert.ok(s.accion, `${s.titulo} sin acción`);
    assert.ok(s.ruta, `${s.titulo} sin ruta`);
  }
});

test('el resumen distingue "nada urgente" de "no hay nada cargado"', () => {
  // Son dos estados distintos y confundirlos hace que el tablero deje de creerse.
  const vacio = { sugerencias: [], arranque: true, hay: 0 };
  const limpio = { sugerencias: [], arranque: false, hay: 0 };
  assert.ok(/no hay con qué operar/i.test(resumenCopiloto(vacio)));
  assert.ok(/Nada urgente/i.test(resumenCopiloto(limpio)));
  assert.equal(resumenCopiloto(null), null);
});

test('una orden vencida pesa más que una que sólo no entra en la carga', () => {
  const base = { estado: 'pendiente', resumen: { tiempoProduccion: 4 * 3600 } };
  const r = copiloto({
    config: CFG_COPILOTO, maquinas: [], materiales: [], presupuestos: [],
    ordenes: [
      { ...base, id: 'v', fechaEntrega: '2020-01-01' },
      { ...base, id: 'x', fechaEntrega: '2099-01-01' },
    ],
  });
  const vencida = r.sugerencias.find((s) => /vencida/.test(s.titulo));
  assert.ok(vencida, 'detecta la vencida');
  assert.equal(vencida.tipo, 'promesa');
});

test('el resumen no repite en el encabezado lo que ya está en la lista', () => {
  const r = copiloto({ config: CFG_COPILOTO, maquinas: [], materiales: [], presupuestos: [], ordenes: [] });
  const txt = resumenCopiloto(r, null);
  const veces = (txt.match(/estima el tiempo/g) || []).length;
  assert.ok(veces <= 1, `aparece ${veces} veces: ${txt}`);
});

grupo('Metalurgia y DFM de chapa');

const AL5052 = { id: 'alu-5052', nombre: 'Aluminio 5052', familia: 'aluminio' };
const AL6061 = { id: 'alu-6061', nombre: 'Aluminio 6061-T6', familia: 'aluminio' };

test('el 6061-T6 y el 5052 NO se doblan igual', () => {
  /* Es el caso que motivó el módulo. La regla que había —"aluminio con
     Ri < 2·t"— trataba igual a los dos: al 5052, que dobla a 1·t sin
     problema, y al 6061-T6, que necesita 3 a 6·t y se FISURA por debajo.
     Mismo aviso para el que está bien y para el que se rompe. */
  const a = radioMinimo(AL5052, 3);
  const b = radioMinimo(AL6061, 3);
  assert.ok(b.mm > a.mm * 3, `6061 pide ${b.mm} mm y 5052 ${a.mm} mm`);
  assert.ok(/fisura/i.test(b.nota), b.nota);
});

test('sin saber la dirección del grano se toma el peor caso', () => {
  /* El nesting rota piezas para aprovechar la chapa, y ahí se cambia la
     dirección del grano sin que nadie lo decida. Suponer la favorable sería
     mandar a producción algo que se fisura según cómo caiga. */
  const peor = radioMinimo(AL6061, 2);
  const bueno = radioMinimo(AL6061, 2, 'traves');
  assert.ok(peor.mm > bueno.mm);
  cerca(peor.mm, radioMinimo(AL6061, 2, 'favor').mm, 1e-9, 'null = a favor del grano');
});

test('un material fuera de tabla usa un mínimo conservador y lo dice', () => {
  const r = radioMinimo({ id: 'zz-desconocido', familia: 'raro' }, 2);
  assert.equal(r.conocido, false);
  assert.ok(r.mm >= 2 * 2, 'no se inventa un mínimo optimista');
});

test('el radio por debajo del mínimo es ERROR, no aviso', () => {
  // No es que la pieza salga fea: se fisura y hay que rehacerla.
  const h = revisarPlegadoMetalurgico({ material: AL6061, espesor: 3, radioInterno: 2 });
  const e = h.find((x) => x.codigo === 'radio-bajo-minimo');
  assert.ok(e, 'lo detecta');
  assert.equal(e.nivel, 'error');
  assert.ok(e.accion, 'y dice qué hacer');
});

test('un radio holgado no genera ningún hallazgo', () => {
  const h = revisarPlegadoMetalurgico({ material: AL5052, espesor: 2, radioInterno: 8 });
  assert.equal(h.length, 0, JSON.stringify(h));
});

test('la distancia al pliegue es 2·t + Ri, y 2,5 para agujeros grandes', () => {
  /* Verificado el 2026-08-28, y me corrigió: había puesto 1,5·t de memoria.
     El 1,5·t es agujero a BORDE, que es otra cosa; cerca de un pliegue hace
     falta más porque ahí el material se estira sobre el radio. */
  const chico = distanciaMinimaAlPliegue(3, 4, 10);
  cerca(chico.mm, 2 * 3 + 4, 1e-9);
  const grande = distanciaMinimaAlPliegue(3, 4, 40);
  cerca(grande.mm, 2.5 * 3 + 4, 1e-9);
  assert.ok(grande.mm > chico.mm);
});

test('avisa por un agujero demasiado cerca de la línea de plegado', () => {
  const h = revisarPlegadoMetalurgico({
    material: AL5052, espesor: 3, radioInterno: 5,
    agujerosCerca: [{ diametro: 8, distancia: 6 }], // hacen falta 11
  });
  const a = h.find((x) => x.codigo === 'agujero-cerca-del-pliegue');
  assert.ok(a, 'lo detecta');
  assert.ok(/ovalado/.test(a.msg), a.msg);
});

test('un agujero con margen suficiente no molesta', () => {
  const h = revisarPlegadoMetalurgico({
    material: AL5052, espesor: 3, radioInterno: 5,
    agujerosCerca: [{ diametro: 8, distancia: 20 }],
  });
  assert.ok(!h.some((x) => x.codigo === 'agujero-cerca-del-pliegue'));
});

test('el tonelaje usa 1,42 y crece con el cuadrado del espesor', () => {
  const a = fuerzaPlegado({ espesor: 2, Rm: 400, V: 16, largoMM: 1000 });
  const b = fuerzaPlegado({ espesor: 4, Rm: 400, V: 16, largoMM: 1000 });
  cerca(a.kNporMetro, (1.42 * 400 * 4) / 16, 1e-9);
  cerca(b.kNporMetro / a.kNporMetro, 4, 1e-9, 'doble espesor, cuádruple fuerza');
  assert.equal(a.constante, 1.42);
});

test('sin las tres entradas el tonelaje no se inventa', () => {
  assert.equal(fuerzaPlegado({ espesor: 0, Rm: 400, V: 16, largoMM: 1000 }), null);
  assert.equal(fuerzaPlegado({ espesor: 2, Rm: 0, V: 16, largoMM: 1000 }), null);
  assert.equal(fuerzaPlegado({ espesor: 2, Rm: 400, V: 0, largoMM: 1000 }), null);
});

grupo('Modelo de corte: física y corrección aprendida');

const MAT_ACERO = {
  id: 'zz-acero', nombre: 'ZZ Acero', familia: 'acero', densidad: 7.85,
  procesos: { N2: { maxEspesor: 6, speeds: { 1: 22000, 2: 11000, 3: 5500, 4: 2800, 5: 1500, 6: 900 } } },
};

test('recupera una ley de potencia exacta', () => {
  /* Si la tabla ES v = A·t^m, el ajuste tiene que devolver ese m. Sin esto no
     se puede confiar en ningún parámetro que el modelo diga después. */
  const speeds = {};
  for (const t of [1, 2, 3, 4, 6, 8]) speeds[t] = 10000 * t ** -1.4;
  const p = entrenarProceso({ id: 'x', familia: 'acero', densidad: 7.85 }, 'N2', { maxEspesor: 10, speeds });
  cerca(p.m, -1.4, 1e-9);
  cerca(p.r2, 1, 1e-9, 'ajuste perfecto sobre datos perfectos');
});

test('no ajusta con menos de tres puntos', () => {
  // Dos puntos definen una recta sin residuo: presentarla con error cero sería
  // afirmar una precisión que no existe.
  assert.equal(ajustarRecta(sumar(sumar(statsVacios(), 0, 1), 1, 2)), null);
});

test('ignora las filas por encima del espesor máximo del proceso', () => {
  const conBasura = {
    maxEspesor: 6,
    speeds: { 1: 22000, 2: 11000, 3: 5500, 4: 2800, 6: 900, 20: 5 },
  };
  const a = entrenarProceso(MAT_ACERO, 'N2', conBasura);
  const b = entrenarProceso(MAT_ACERO, 'N2', { ...conBasura, speeds: { 1: 22000, 2: 11000, 3: 5500, 4: 2800, 6: 900 } });
  cerca(a.m, b.m, 1e-9, 'la fila de 20 mm no entra al ajuste');
});

test('la banda de plausibilidad depende de la absortividad del metal', () => {
  /* El cobre refleja ~95 % de un haz de fibra: su acoplamiento es
     legítimamente diez veces menor que el del acero. Una banda única marcaría
     como error de carga justamente al material bien cargado. */
  assert.ok(ABSORTIVIDAD.cobre < ABSORTIVIDAD.acero / 4);
  const cobre = { id: 'zz-cu', familia: 'cobre', densidad: 8.96,
    procesos: { N2: { maxEspesor: 3, speeds: { 1: 3000, 1.5: 1800, 2: 1100, 2.5: 700, 3: 450 } } } };
  const p = entrenarProceso(cobre, 'N2', cobre.procesos.N2);
  assert.ok(p.fisica.plausible, `cobre con eta ${p.fisica.eta}: ${p.fisica.motivo}`);
});

test('detecta una tabla que no cierra con la física', () => {
  // Velocidad casi plana con el espesor: ninguna máquina hace eso.
  const rara = { maxEspesor: 10, speeds: { 1: 5000, 3: 4800, 6: 4600, 10: 4400 } };
  const p = entrenarProceso(MAT_ACERO, 'N2', rara);
  assert.equal(p.fisica.plausible, false);
  assert.ok(/no corresponde a ningún proceso real/.test(p.fisica.motivo), p.fisica.motivo);
});

test('la validación cruzada SACA el punto de verdad', () => {
  /* Éste es el test que hacía falta: `sumar` rechazaba pesos negativos, así
     que restar un punto no restaba nada y `validar()` medía error de ajuste
     llamándolo validación. El error real dio 13,7 % contra 11,2 %. */
  const st = [1, 2, 3, 4].reduce((a, t) => sumar(a, ln(t), ln(1000 / t)), statsVacios());
  const menos = sumar(st, ln(4), ln(250), -1);
  assert.ok(menos.n < st.n, `n bajó de ${st.n} a ${menos.n}`);
  cerca(menos.n, 3, 1e-9);
});

test('sin mediciones la corrección es exactamente 1', () => {
  /* La propiedad que hace seguro activar esto: mientras no haya evidencia, el
     sistema se comporta idéntico a hoy. */
  const f = factorCorreccion(correccionVacia(), 'zz-acero', 'N2', 3);
  assert.equal(f.factor, 1);
  assert.equal(f.n, 0);
  const v = velocidadCorregida(5500, correccionVacia(), 'zz-acero', 'N2', 3);
  assert.equal(v.v, 5500);
});

test('una sola medición mueve poco, varias mueven', () => {
  let c = correccionVacia();
  const medir = (esp, real, tabla) => { c = aprenderMedicion(c, { materialId: 'zz-acero', gas: 'N2', espesor: esp, velocidadReal: real, velocidadTabla: tabla }); };

  medir(3, 4400, 5500); // 20 % más lento de lo que dice la tabla
  const una = factorCorreccion(c, 'zz-acero', 'N2', 3).factor;
  assert.ok(una > 0.9 && una < 1, `una sola medición encoge: ${una}`);

  medir(3, 4400, 5500); medir(3, 4400, 5500); medir(3, 4400, 5500);
  const varias = factorCorreccion(c, 'zz-acero', 'N2', 3).factor;
  assert.ok(varias < una, 'con más evidencia se acerca a lo medido');
  assert.ok(varias < 0.9, `${varias} ya cerca de 0,8`);
});

test('la corrección puede depender del espesor', () => {
  // Una boquilla gastada afecta más al grueso que al fino.
  let c = correccionVacia();
  for (const [esp, f] of [[1, 1.0], [2, 0.95], [4, 0.85], [6, 0.75], [8, 0.65]]) {
    c = aprenderMedicion(c, { materialId: 'zz-acero', gas: 'N2', espesor: esp, velocidadReal: 1000 * f, velocidadTabla: 1000 });
  }
  const fino = factorCorreccion(c, 'zz-acero', 'N2', 1).factor;
  const grueso = factorCorreccion(c, 'zz-acero', 'N2', 8).factor;
  assert.ok(fino > grueso, `${fino} > ${grueso}: el grueso se castiga más`);
  assert.ok(fino > 0.95 && grueso < 0.75, 'y sigue la tendencia medida');
});

test('la corrección no se aplica a otro material', () => {
  let c = correccionVacia();
  for (let i = 0; i < 5; i++) c = aprenderMedicion(c, { materialId: 'zz-acero', gas: 'N2', espesor: 3, velocidadReal: 700, velocidadTabla: 1000 });
  assert.equal(factorCorreccion(c, 'inox-304', 'N2', 3).factor, 1, 'lo aprendido del acero no toca al inoxidable');
  assert.equal(factorCorreccion(c, 'zz-acero', 'O2', 3).factor, 1, 'ni el N2 al O2');
});

test('el olvido baja la evidencia, y con menos evidencia se cree menos', () => {
  /* Envejecer no borra lo aprendido: le baja el peso. Y como el factor se
     encoge hacia 1 según la evidencia, menos evidencia deja el factor MÁS
     CERCA de 1. Eso es lo correcto y no un efecto lateral: si las mediciones
     son viejas, el sistema tiene que dudar más de ellas. */
  let c = correccionVacia();
  for (let i = 0; i < 6; i++) c = aprenderMedicion(c, { materialId: 'zz-acero', gas: 'N2', espesor: 3, velocidadReal: 700, velocidadTabla: 1000 });
  const antes = factorCorreccion(c, 'zz-acero', 'N2', 3);
  const despues = factorCorreccion(envejecerCorreccion(c, 0.5), 'zz-acero', 'N2', 3);

  assert.ok(despues.n < antes.n, `la evidencia baja de ${antes.n} a ${despues.n}`);
  assert.ok(despues.factor > antes.factor, 'y el factor se acerca a 1');
  assert.ok(despues.factor < 1, 'sin cruzar al otro lado: lo medido sigue contando');
});

grupo('Aprendizaje con pocos datos');

test('sin ninguna evidencia devuelve la raíz sin tocarla', () => {
  /* Lo más importante del módulo: un taller que arranca no puede ver precios
     movidos por un modelo que no aprendió nada todavía. */
  const r = estimarConEncogimiento([{ id: 'a', valores: [] }, { id: 'b', valores: [] }]);
  assert.equal(r.valor, 1);
  assert.equal(r.evidencia, 0);
  assert.equal(estimarConEncogimiento([]).valor, 1);
});

test('la consistencia pesa más que la cantidad', () => {
  /* Seis mediciones iguales y seis desparramadas tienen la MISMA mediana y la
     misma cantidad. Un estimador que sólo cuente las trata igual; el correcto
     le cree a las primeras y desconfía de las segundas. */
  const iguales = [1.5, 1.5, 1.5, 1.5, 1.5, 1.5];
  const dispersas = [0.8, 2.2, 1.1, 1.9, 0.9, 2.0]; // mediana también 1,5
  cerca(mediana(iguales), mediana(dispersas), 1e-9, 'misma mediana');

  const a = estimarConEncogimiento([{ id: 'x', valores: iguales }]).valor;
  const b = estimarConEncogimiento([{ id: 'x', valores: dispersas }]).valor;
  assert.ok(a > 1.45, `las consistentes convencen: ${a}`);
  assert.ok(b < 1.2, `las dispersas no: ${b}`);
});

test('las mismas muestras en varios niveles no se encogen dos veces', () => {
  /* El bug que tenía la primera versión: con peso por cantidad, las mismas
     seis observaciones repetidas en tres niveles arrastraban el resultado a
     1,44 en vez de 1,5. */
  const seis = [1.5, 1.5, 1.5, 1.5, 1.5, 1.5];
  const r = estimarConEncogimiento([
    { id: 'taller', valores: seis },
    { id: 'banda', valores: seis },
    { id: 'grupo', valores: seis },
  ]);
  cerca(r.valor, 1.5, 0.001);
});

test('nunca confía del todo, ni con mediciones idénticas', () => {
  // El piso de dispersión: en un taller nadie cronometra mejor que ±5 %.
  const muchas = Array(50).fill(1.4);
  const r = estimarConEncogimiento([{ id: 'x', valores: muchas }]);
  assert.ok(r.valor < 1.4, 'queda un residuo hacia el modelo');
  assert.ok(r.valor > 1.39, 'pero mínimo con 50 mediciones');
});

test('un nivel específico corrige al general en vez de reemplazarlo', () => {
  const r = estimarConEncogimiento([
    { id: 'taller', valores: [1.2, 1.2, 1.2, 1.2, 1.2, 1.2, 1.2, 1.2] },
    { id: 'grupo', valores: [1.8, 1.8] }, // sólo dos: no manda solo
  ]);
  assert.ok(r.valor > 1.2 && r.valor < 1.8, `queda en el medio: ${r.valor}`);
  assert.ok(r.valor < 1.45, 'más cerca del general, que tiene más evidencia');
});

test('el peso crece con la evidencia y no da saltos', () => {
  /* Lo que arregla el umbral duro: agregar un trabajo mueve el número de a
     poco. Antes el quinto lo cambiaba de golpe. */
  const pesos = [1, 2, 3, 4, 5, 6, 8, 12].map((k) => pesoDeEvidencia(Array(k).fill(1.3)));
  for (let i = 1; i < pesos.length; i++) {
    assert.ok(pesos[i] >= pesos[i - 1], 'monótono');
  }
  assert.ok(pesos.at(-1) > pesos[0] * 3, 'y crece de verdad');
});

test('la composición explica de dónde salió cada parte', () => {
  const r = estimarConEncogimiento([
    { id: 'taller', valores: [1.2, 1.2, 1.2, 1.2] },
    { id: 'grupo', valores: [1.9, 1.9, 1.9, 1.9, 1.9, 1.9] },
  ]);
  const suma = r.composicion.reduce((s, c) => s + c.peso, 0);
  cerca(suma, 1, 0.02, 'los pesos reparten el 100 %');
  const txt = explicarEncogimiento(r, { taller: 'el taller', grupo: 'acero fino' });
  assert.ok(/acero fino/.test(txt), txt);
  assert.ok(/\d+ %/.test(txt), 'dice cuánto pesó');
});

test('sin evidencia el texto lo dice en vez de inventar', () => {
  const r = estimarConEncogimiento([]);
  assert.ok(/sin evidencia propia/i.test(explicarEncogimiento(r)));
  assert.equal(evidenciaSuficiente(r), false);
  assert.equal(explicarEncogimiento(null), null);
});

test('la evidencia mide observaciones que pesaron, no las que había', () => {
  // 40 mediciones desparramadas no son 40 de evidencia.
  const dispersas = Array.from({ length: 40 }, (_, i) => (i % 2 ? 0.6 : 2.4));
  const r = estimarConEncogimiento([{ id: 'x', valores: dispersas }]);
  assert.ok(r.evidencia < 40, `${r.evidencia} < 40`);
});

grupo('Calibración contra lo que tardó de verdad');

/** Órdenes de mentira: n trabajos con un ratio real/estimado dado. */
const ordenesCon = (ratios, extra = {}) =>
  ratios.map((r, i) => ({
    id: 'o' + i,
    numero: 'OT-' + i,
    resumen: { tiempoProduccion: 1000 },
    real: { segundos: 1000 * r, fecha: '2026-08-01' },
    items: [{ materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }],
    ...extra,
  }));

test('con pocos trabajos no corrige nada', () => {
  const c = calibrar(ordenesCon([1.3, 1.4, 1.35]));
  assert.ok(!c.activa, 'con tres mediciones no hay factor, hay ruido');
  assert.equal(factorPara(c, 'acero-sae1010', 2).factor, 1);
});

test('con suficientes trabajos saca el factor', () => {
  const c = calibrar(ordenesCon([1.3, 1.4, 1.35, 1.25, 1.45, 1.3]));
  assert.ok(c.activa);
  const f = factorPara(c, 'acero-sae1010', 2);
  assert.ok(f.factor > 1.25 && f.factor < 1.45, `factor ${f.factor}`);
  assert.ok(f.n >= MINIMO_TRABAJOS);
});

test('un trabajo absurdo no mueve el factor (mediana, no promedio)', () => {
  const sanos = [1.2, 1.25, 1.3, 1.2, 1.28, 1.22];
  const base = calibrar(ordenesCon(sanos));
  // Se agrega uno donde el operario dejó el cronómetro corriendo
  const conRuido = calibrar(ordenesCon([...sanos, 4.9]));
  const d = Math.abs(conRuido.global.factor - base.global.factor);
  assert.ok(d < 0.05, `la mediana se movió ${d.toFixed(3)}: con promedio se iría mucho más`);
});

test('lo imposible se descarta pero se informa', () => {
  const c = calibrar(ordenesCon([1.2, 1.3, 1.25, 1.28, 1.22, 90]));
  assert.equal(c.descartadas.length, 1, 'un ratio de 90 es minutos escritos donde iban horas');
  assert.equal(c.muestras.length, 5);
  assert.ok(/rango/.test(c.descartadas[0].motivo));
});

test('separa por material y banda de espesor cuando hay datos', () => {
  const finas = ordenesCon([1.1, 1.15, 1.12, 1.08, 1.1, 1.13]);
  const gruesas = ordenesCon([2.1, 2.0, 2.2, 2.05, 2.15, 2.1]).map((o) => ({
    ...o,
    id: o.id + 'g',
    items: [{ materialId: 'acero-sae1010', espesor: 12, cantidad: 1 }],
  }));
  const c = calibrar([...finas, ...gruesas]);
  const fFina = factorPara(c, 'acero-sae1010', 2);
  const fGruesa = factorPara(c, 'acero-sae1010', 12);
  assert.equal(fFina.origen, 'grupo');
  assert.equal(fGruesa.origen, 'grupo');
  assert.ok(fGruesa.factor > fFina.factor * 1.5, 'la chapa gruesa tarda bastante más de lo estimado');
});

test('una orden que mezcla materiales sólo cuenta para el factor global', () => {
  const mezcladas = ordenesCon([1.5, 1.5, 1.5, 1.5, 1.5, 1.5]).map((o) => ({
    ...o,
    items: [
      { materialId: 'acero-sae1010', espesor: 2, cantidad: 1 },
      { materialId: 'inox-304', espesor: 10, cantidad: 1 },
    ],
  }));
  const c = calibrar(mezcladas);
  assert.ok(c.activa, 'sirven para el global');
  assert.equal(Object.keys(c.grupos).length, 0, 'atribuirle el tiempo a un material sería inventar');
  assert.equal(factorPara(c, 'acero-sae1010', 2).origen, 'global');
});

test('cae al factor global cuando el grupo no juntó suficientes', () => {
  const c = calibrar(ordenesCon([1.3, 1.35, 1.28, 1.32, 1.3, 1.31]));
  const f = factorPara(c, 'inox-304', 6); // material sin muestras propias
  assert.equal(f.origen, 'global');
  assert.ok(f.factor > 1.2);
});

test('marca como poco confiable lo que está desparramado', () => {
  const disperso = calibrar(ordenesCon([0.5, 2.5, 0.6, 2.2, 1.0, 3.0, 0.4, 2.8]));
  assert.ok(disperso.global.suficiente, 'hay cantidad');
  assert.ok(!disperso.global.confiable, 'pero van de 0,4 a 3: eso no calibra nada');
});

test('sin calibración el precio no cambia en absoluto', () => {
  const sh = makeShape(rect(0, 0, 200, 150));
  const it = { shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 10 };
  const sinCal = cotizarItem(it, CTX);
  const conCalVacia = cotizarItem(it, { ...CTX, calibracion: calibrar([]) });
  cerca(conCalVacia.costos.total, sinCal.costos.total, 1e-9, 'una calibración sin datos no puede tocar el precio');
});

test('el factor corrige el tiempo y el precio, y queda explicado', () => {
  const sh = makeShape(rect(0, 0, 200, 150));
  const it = { shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 10 };
  const cal = calibrar(ordenesCon([1.5, 1.5, 1.5, 1.5, 1.5, 1.5]));

  const base = cotizarItem(it, CTX);
  const cor = cotizarItem(it, { ...CTX, calibracion: cal });

  /* No es 1,5 exacto y no debe serlo: el estimador nunca confía al 100 % en un
     nivel, porque `DISPERSION_PISO` impide que seis mediciones idénticas den
     certeza absoluta —en un taller nadie cronometra mejor que ±5 %—. Da
     1,49999, que es 1,5 a todos los efectos y honesto en el residuo. */
  cerca(cor.corte.tTotal, base.corte.tTotal * 1.5, base.corte.tTotal * 1e-4, 'el tiempo se corrige');
  assert.ok(cor.corte.calibracion.factor < 1.5, 'nunca llega a confiar del todo');
  assert.ok(cor.costos.corte > base.costos.corte, 'y con él el costo');
  // La suma tiene que seguir cerrando
  cerca(cor.corte.tProduccion + cor.corte.tChapas + cor.corte.tSetup, cor.corte.tTotal, 1e-6);
  // Y tiene que poder explicarse
  assert.ok(cor.corte.calibracion?.origen === 'grupo' || cor.corte.calibracion?.origen === 'global');
  const txt = explicarFactor(cor.corte.calibracion);
  assert.ok(/50 % más/.test(txt), txt);
});

test('el texto dice cuando la estimación ya daba bien', () => {
  const cal = calibrar(ordenesCon([1.0, 1.0, 1.0, 1.0, 1.0, 1.0]));
  const txt = explicarFactor(factorPara(cal, 'acero-sae1010', 2));
  assert.ok(/igual que la realidad/.test(txt), txt);
});

/* ================================================================== */

grupo('Vigencia del presupuesto');

const CFG_V = { comercial: { validezDias: 10, margen: 45, simbolo: '$' } };
const presu = (costo, subtotal, diasAtras) => ({
  fecha: new Date(Date.now() - diasAtras * 24 * 3600 * 1000).toISOString(),
  resumen: { costo, subtotal, total: subtotal * 1.21 },
});

test('sin movimiento de costos no alarma, aunque este vencido', () => {
  // Vencer una venta por tramite cuando el precio sigue siendo bueno es
  // perder plata, no cuidarla.
  const v = evaluarVigencia({ presupuesto: presu(100000, 180000, 40), costoHoy: 100200, config: CFG_V });
  assert.equal(v.nivel, 'ok');
  assert.ok(v.vencidoPorCalendario, 'por calendario si esta vencido');
  assert.ok(/casi no se movieron/.test(v.mensaje), v.mensaje);
});

test('avisa cuando el costo subio de verdad, aunque este dentro de la validez', () => {
  // Cinco dias, pero la chapa salto: el riesgo es real igual
  const v = evaluarVigencia({ presupuesto: presu(100000, 180000, 5), costoHoy: 118000, config: CFG_V });
  assert.ok(!v.vencidoPorCalendario, 'todavia esta en fecha');
  assert.equal(v.nivel, 'aviso');
  cerca(v.variacionPct, 18, 1e-6);
});

test('marca error cuando el precio prometido ya no cubre el costo', () => {
  const v = evaluarVigencia({ presupuesto: presu(100000, 180000, 20), costoHoy: 195000, config: CFG_V });
  assert.equal(v.nivel, 'error');
  assert.ok(v.utilidadHoy < 0);
  assert.ok(/por debajo del costo/.test(v.mensaje), v.mensaje);
});

test('el impacto se informa en pesos, no solo en porcentaje', () => {
  const v = evaluarVigencia({ presupuesto: presu(100000, 180000, 20), costoHoy: 195000, config: CFG_V });
  // 180.000 prometidos - 195.000 de costo = 15.000 de bolsillo
  cerca(v.utilidadHoy, -15000, 1e-6);
  assert.ok(/15000/.test(v.mensaje.replace(/\./g, '')), v.mensaje);
});

test('dice a cuanto habria que cotizarlo hoy para el mismo margen', () => {
  const v = evaluarVigencia({ presupuesto: presu(100000, 200000, 12), costoHoy: 120000, config: CFG_V });
  // margen original: (200.000-100.000)/200.000 = 50 %  ->  120.000/0,5 = 240.000
  cerca(v.precioParaMismoMargen, 240000, 1e-6);
});

test('el margen de hoy se mide contra el precio YA prometido', () => {
  // El precio no se puede mover: lo unico que cambia es cuanto queda
  const v = evaluarVigencia({ presupuesto: presu(100000, 200000, 3), costoHoy: 140000, config: CFG_V });
  cerca(v.margenEntonces, 50, 1e-6);
  cerca(v.margenHoy, 30, 1e-6);
});

test('sin datos suficientes devuelve null en vez de inventar', () => {
  assert.equal(evaluarVigencia({ presupuesto: { resumen: {} }, costoHoy: 1000, config: CFG_V }), null);
  assert.equal(evaluarVigencia({ presupuesto: presu(100000, 180000, 5), costoHoy: 0, config: CFG_V }), null);
});

test('explica cual material se movio y cuanto', () => {
  const items = [
    { material: { id: 'acero-sae1010', nombre: 'Acero', precioKg: 3800 } },
    { material: { id: 'inox-304', nombre: 'Inoxidable', precioKg: 8900 } },
  ];
  const hoy = [
    { id: 'acero-sae1010', precioKg: 4200 },
    { id: 'inox-304', precioKg: 8950 }, // 0,56 %: ruido, no se informa
  ];
  const m = materialesQueSeMovieron(items, hoy);
  assert.equal(m.length, 1, 'solo el que se movio de verdad');
  assert.equal(m[0].id, 'acero-sae1010');
  cerca(m[0].pct, (4200 - 3800) / 3800 * 100, 1e-6);
});

test('no repite un material usado en varios items', () => {
  const items = [
    { material: { id: 'acero-sae1010', nombre: 'Acero', precioKg: 3800 } },
    { material: { id: 'acero-sae1010', nombre: 'Acero', precioKg: 3800 } },
  ];
  const m = materialesQueSeMovieron(items, [{ id: 'acero-sae1010', precioKg: 4400 }]);
  assert.equal(m.length, 1);
});

test('el impacto rapido es exacto para el material', () => {
  // 20 kg de acero que paso de 3800 a 4200 = +8.000 de material, sin anidar nada
  const p = {
    estado: 'enviado',
    resumen: { costo: 100000, subtotal: 180000 },
    items: [{ materialId: 'acero-sae1010', _pesoTotal: 20, _precioKgMaterial: 3800 }],
  };
  const i = impactoMaterialRapido(p, [{ id: 'acero-sae1010', precioKg: 4200 }]);
  cerca(i.delta, 8000, 1e-6);
  cerca(i.costoEstimadoHoy, 108000, 1e-6);
  cerca(i.utilidadEstimadaHoy, 72000, 1e-6);
  assert.ok(!i.enRojo);
  assert.ok(!i.parcial);
});

test('marca en rojo cuando lo prometido ya no cubre', () => {
  const p = {
    estado: 'enviado',
    resumen: { costo: 100000, subtotal: 105000 },
    items: [{ materialId: 'acero-sae1010', _pesoTotal: 40, _precioKgMaterial: 3800 }],
  };
  const i = impactoMaterialRapido(p, [{ id: 'acero-sae1010', precioKg: 4200 }]);
  cerca(i.delta, 16000, 1e-6);       // 40 kg x 400
  assert.ok(i.enRojo, 'costo 116.000 contra 105.000 prometidos');
});

test('avisa cuando el calculo es parcial por presupuestos viejos', () => {
  const p = {
    resumen: { costo: 100000, subtotal: 180000 },
    items: [
      { materialId: 'acero-sae1010', _pesoTotal: 20, _precioKgMaterial: 3800 },
      { materialId: 'inox-304', _pesoTotal: 10 }, // sin precio guardado
    ],
  };
  const i = impactoMaterialRapido(p, [{ id: 'acero-sae1010', precioKg: 4200 }, { id: 'inox-304', precioKg: 9000 }]);
  assert.ok(i.parcial, 'un item quedo afuera y hay que decirlo');
  assert.equal(i.itemsConDato, 1);
  assert.equal(i.itemsTotales, 2);
});

test('sin ningun precio guardado devuelve null en vez de estimar', () => {
  const p = { resumen: { costo: 100000, subtotal: 180000 }, items: [{ materialId: 'acero-sae1010', _pesoTotal: 20 }] };
  assert.equal(impactoMaterialRapido(p, [{ id: 'acero-sae1010', precioKg: 4200 }]), null);
});

test('la cartera solo cuenta los presupuestos vivos', () => {
  const item = (peso) => [{ materialId: 'acero-sae1010', _pesoTotal: peso, _precioKgMaterial: 3800 }];
  const presus = [
    { estado: 'enviado',    resumen: { costo: 100000, subtotal: 105000 }, items: item(40) }, // en rojo
    { estado: 'borrador',   resumen: { costo: 100000, subtotal: 180000 }, items: item(20) }, // subio, no rojo
    // Estos NO se pueden ni sostener ni perder: no cuentan
    { estado: 'rechazado',  resumen: { costo: 100000, subtotal: 105000 }, items: item(40) },
    { estado: 'facturado',  resumen: { costo: 100000, subtotal: 105000 }, items: item(40) },
  ];
  const c = carteraEnRiesgo(presus, [{ id: 'acero-sae1010', precioKg: 4200 }]);
  assert.equal(c.vivos, 2, 'rechazado y facturado quedan afuera');
  assert.equal(c.enRojo, 1);
  assert.equal(c.subieron, 1);
  assert.ok(c.montoEnRiesgo > 0);
});

/* ------------------------------------------------------------------ */
grupo('Frescura de los precios de material');

const M4 = [
  { id: 'acero', nombre: 'Acero SAE 1010', precioKg: 2800 },
  { id: 'inox', nombre: 'Inoxidable 304', precioKg: 8900 },
  { id: 'alu', nombre: 'Aluminio 5052', precioKg: 9800 },
  { id: 'cobre', nombre: 'Cobre', precioKg: 22000 },
];
const HOY = new Date('2026-08-26T12:00:00Z');
const haceDias = (d) => new Date(HOY.getTime() - d * 86400000).toISOString();

test('encuentra el material que quedó atrás del resto', () => {
  /* El modo de falla real: se actualiza el acero porque entra chapa todas las
     semanas y el cobre queda con el precio de la carga inicial. */
  const h = [
    { material_id: 'acero', fecha: haceDias(2) },
    { material_id: 'inox', fecha: haceDias(5) },
    { material_id: 'alu', fecha: haceDias(9) },
    { material_id: 'cobre', fecha: haceDias(70) },
  ];
  const f = frescuraDePrecios(M4, h, { hoy: HOY });
  assert.equal(f.masReciente, 2);
  assert.deepEqual(f.atrasados.map((x) => x.id), ['cobre']);
  assert.ok(/Cobre/.test(explicarFrescura(f).msg));
});

test('un catálogo revisado parejo no dispara nada', () => {
  const h = M4.map((m, i) => ({ material_id: m.id, fecha: haceDias(2 + i) }));
  const f = frescuraDePrecios(M4, h, { hoy: HOY });
  assert.equal(f.atrasados.length, 0);
  assert.equal(f.catalogoViejo, false);
  assert.equal(explicarFrescura(f), null, 'sin hallazgo no se inventa un aviso');
});

test('la regla relativa sola NO ve el catálogo entero viejo', () => {
  /* Éste es el motivo de que haya dos reglas. Si todo está igual de viejo,
     ningún material está "atrás del resto" — y es el peor caso, porque cada
     cotización sale mal, no una. */
  const h = M4.map((m) => ({ material_id: m.id, fecha: haceDias(120) }));
  const f = frescuraDePrecios(M4, h, { hoy: HOY });
  assert.equal(f.atrasados.length, 0, 'la relativa no encuentra nada, y es correcto');
  assert.ok(f.catalogoViejo, 'la absoluta sí');
  assert.ok(/no se actualiza ningún precio/.test(explicarFrescura(f).msg));
});

test('un material sin historial se informa aparte, no como atrasado', () => {
  // No se puede saber de cuándo es: decir "hace 200 días" sería inventarlo.
  const h = [{ material_id: 'acero', fecha: haceDias(3) }];
  const f = frescuraDePrecios(M4, h, { hoy: HOY });
  assert.equal(f.sinDato.length, 3);
  assert.ok(f.sinDato.every((x) => !x.atrasado));
  assert.equal(f.porMaterial.find((x) => x.id === 'cobre').dias, null);
});

test('no confía en el orden del historial', () => {
  /* El endpoint devuelve ORDER BY fecha DESC hoy. Si alguien lo cambia y esto
     leyera la primera fila, diría que todo está viejo sin que nada lo note. */
  const h = [
    { material_id: 'acero', fecha: haceDias(90) },
    { material_id: 'acero', fecha: haceDias(1) },
    { material_id: 'acero', fecha: haceDias(45) },
  ];
  const f = frescuraDePrecios([M4[0]], h, { hoy: HOY });
  assert.equal(f.porMaterial[0].dias, 1, 'gana la más nueva, esté donde esté');
});

test('el material dado de baja no cuenta', () => {
  const mats = [...M4, { id: 'zz', nombre: 'Viejo', precioKg: 1, activo: false }];
  const h = M4.map((m) => ({ material_id: m.id, fecha: haceDias(3) }));
  const f = frescuraDePrecios(mats, h, { hoy: HOY });
  assert.ok(!f.porMaterial.some((x) => x.id === 'zz'), 'no se pide actualizar lo que no se vende');
});

test('una fecha rota no rompe el cálculo', () => {
  const h = [
    { material_id: 'acero', fecha: 'cualquier cosa' },
    { material_id: 'acero', fecha: haceDias(4) },
    { material_id: null, fecha: haceDias(1) },
  ];
  const f = frescuraDePrecios([M4[0]], h, { hoy: HOY });
  assert.equal(f.porMaterial[0].dias, 4);
});

/* ------------------------------------------------------------------ */

test('la base de costo detecta lo que el precio del material no ve', () => {
  /* El caso exacto que motivó esto: se corrigió el setup del programa de 0 a
     180 s y la pieza única subió 75 %. Ningún material se movió un peso, así
     que sin esto la cartera decía que estaba todo bien mientras cada
     presupuesto abierto quedaba por debajo del costo. */
  const entonces = { setup: 0, carga: 60, aprovechamiento: 0.9, margen: 150, costoHora: 25512 };
  const hoy = { setup: 180, carga: 60, aprovechamiento: 0.78, margen: 150, costoHora: 25512 };
  const c = baseQueSeMovio(entonces, hoy);
  assert.equal(c.length, 2, 'el setup y el aprovechamiento; el margen y la carga no');
  assert.deepEqual(c.map((x) => x.campo).sort(), ['aprovechamiento', 'setup']);
});

test('la base igual no reporta nada', () => {
  const b = { setup: 180, carga: 60, aprovechamiento: 0.78, margen: 150, costoHora: 25512 };
  assert.equal(baseQueSeMovio(b, { ...b }), null);
});

test('un peso de diferencia en el costo hora no es un cambio de base', () => {
  /* `costoHora` se redondea al peso, así que sin tolerancia cualquier
     recálculo dispararía el aviso. Un aviso que salta siempre enseña a
     ignorar los que importan. */
  const b = { setup: 180, carga: 60, aprovechamiento: 0.78, margen: 150, costoHora: 25512 };
  assert.equal(baseQueSeMovio(b, { ...b, costoHora: 25513 }), null, 'ruido de redondeo');
  assert.ok(baseQueSeMovio(b, { ...b, costoHora: 28000 }), 'un 10 % sí es un cambio real');
});

test('sin base guardada no se inventa un veredicto', () => {
  // Los presupuestos anteriores a la estampa no tienen `_baseCosto`. Decir
  // que "no cambió" sería afirmar algo que no se puede saber.
  const hoy = { setup: 180, carga: 60, aprovechamiento: 0.78, margen: 150, costoHora: 25512 };
  assert.equal(baseQueSeMovio(undefined, hoy), null);
  assert.equal(baseQueSeMovio(hoy, undefined), null);
});

test('la cartera cuenta la base cambiada aparte del material', () => {
  const base = { setup: 0, carga: 60, aprovechamiento: 0.9, margen: 150, costoHora: 25512 };
  const baseHoy = { ...base, setup: 180 };
  const item = [{ materialId: 'acero-sae1010', _pesoTotal: 20, _precioKgMaterial: 3800 }];
  const presus = [
    { estado: 'enviado',  resumen: { costo: 100000, subtotal: 180000 }, items: item, _baseCosto: base },
    { estado: 'borrador', resumen: { costo: 100000, subtotal: 180000 }, items: item, _baseCosto: baseHoy },
    { estado: 'borrador', resumen: { costo: 100000, subtotal: 180000 }, items: item }, // sin estampa
  ];
  // El material NO se movió: sin la base, esto daría todo en verde.
  const c = carteraEnRiesgo(presus, [{ id: 'acero-sae1010', precioKg: 3800 }], { baseHoy });
  assert.equal(c.vivos, 3);
  assert.equal(c.enRojo, 0, 'el acero no se movió');
  assert.equal(c.subieron, 0);
  assert.equal(c.baseCambiada, 1, 'sólo el que se cotizó con el setup viejo');
});

test('sin baseHoy la cartera se comporta como antes', () => {
  // Quien no pase la base de hoy no puede empezar a recibir un conteo nuevo.
  const item = [{ materialId: 'acero-sae1010', _pesoTotal: 20, _precioKgMaterial: 3800 }];
  const c = carteraEnRiesgo(
    [{ estado: 'borrador', resumen: { costo: 100000, subtotal: 180000 }, items: item, _baseCosto: { setup: 0 } }],
    [{ id: 'acero-sae1010', precioKg: 3800 }]
  );
  assert.equal(c.baseCambiada, 0);
});

test('el impacto rapido acompania a la cuenta completa', () => {
  // El rapido solo mira material; el completo mira todo. En un caso donde el
  // material es lo unico que cambio, los dos tienen que coincidir.
  const p = {
    fecha: new Date().toISOString(),
    resumen: { costo: 100000, subtotal: 180000 },
    items: [{ materialId: 'acero-sae1010', _pesoTotal: 25, _precioKgMaterial: 3800 }],
  };
  const rapido = impactoMaterialRapido(p, [{ id: 'acero-sae1010', precioKg: 4200 }]);
  const completo = evaluarVigencia({ presupuesto: p, costoHoy: rapido.costoEstimadoHoy, config: CFG_V });
  cerca(completo.variacionMonto, rapido.delta, 1e-6);
  cerca(completo.utilidadHoy, rapido.utilidadEstimadaHoy, 1e-6);
});

/* ================================================================== */

grupo('Rentabilidad por hora de maquina');

const coti = (subtotal, costo, horas, material = 0) => ({
  resumen: { subtotal, costo, utilidad: subtotal - costo, tiempoProduccion: horas * 3600 },
  items: [{ costos: { material } }],
});
const aprobado = (subtotal, costo, horas) => ({
  estado: 'aprobado',
  resumen: { subtotal, costo, utilidad: subtotal - costo, tiempoProduccion: horas * 3600 },
});

test('el trabajo chico y rapido puede ser mejor que el grande', () => {
  // Es el caso que motiva todo el modulo
  const grande = rentabilidad(coti(500000, 0, 12));
  const chico = rentabilidad(coti(80000, 0, 0.5));
  cerca(grande.utilidadPorHora, 500000 / 12, 1e-6);
  cerca(chico.utilidadPorHora, 160000, 1e-6);
  assert.ok(chico.utilidadPorHora > grande.utilidadPorHora * 3,
    'el chico rinde mucho mas por hora de maquina');
});

test('mide UTILIDAD por hora, no facturacion por hora', () => {
  // Mismo trabajo, mismas horas, pero uno con chapa cara que solo pasa de largo
  const barato = rentabilidad(coti(200000, 100000, 2, 60000));
  const caro = rentabilidad(coti(400000, 300000, 2, 260000));
  assert.ok(caro.facturacionPorHora > barato.facturacionPorHora, 'factura mas');
  cerca(caro.utilidadPorHora, barato.utilidadPorHora, 1e-6, 'pero deja exactamente lo mismo');
});

test('avisa cuanto material hay que poner antes de cobrar', () => {
  const r = rentabilidad(coti(400000, 300000, 2, 260000));
  cerca(r.material, 260000, 1e-6);
  cerca(r.materialPct, 65, 1e-6);
});

test('la referencia sale solo de los trabajos APROBADOS', () => {
  const presus = [
    aprobado(200000, 100000, 1),   // 100.000/h
    aprobado(300000, 150000, 1.5), // 100.000/h
    aprobado(180000, 120000, 1),   //  60.000/h
    aprobado(240000, 140000, 1),   // 100.000/h
    // Este no lo tomo el cliente: no dice nada sobre lo que el taller consigue
    { estado: 'rechazado', resumen: { subtotal: 900000, costo: 100000, utilidad: 800000, tiempoProduccion: 3600 } },
  ];
  const ref = referenciaDelTaller(presus);
  assert.ok(ref.hay);
  assert.equal(ref.n, 4, 'el rechazado queda afuera');
  cerca(ref.mediana, 100000, 1e-6);
});

test('sin suficientes trabajos no inventa una referencia', () => {
  const ref = referenciaDelTaller([aprobado(200000, 100000, 1), aprobado(300000, 150000, 1.5)]);
  assert.ok(!ref.hay);
  assert.equal(ref.n, 2);
});

test('el piso sale de la estructura, no de una opinion', () => {
  const piso = pisoDelTaller({ totalMes: 894000, horasProductivas: 100.8 });
  cerca(piso.porHora, 894000 / 100.8, 1e-6);
});

test('marca error cuando el trabajo no paga ni los gastos fijos', () => {
  const estructura = { totalMes: 894000, horasProductivas: 100.8 }; // 8.869/h
  // 6 horas de maquina que dejan 30.000: 5.000/h, por debajo del piso
  const e = evaluarTrabajo(coti(230000, 200000, 6), { estructura, presupuestos: [] });
  assert.equal(e.nivel, 'error');
  assert.ok(/no las paga/.test(e.mensaje), e.mensaje);
});

test('compara contra lo que el taller consigue, no contra un numero de manual', () => {
  const presus = [aprobado(200000,100000,1), aprobado(300000,150000,1.5), aprobado(240000,140000,1), aprobado(220000,120000,1)];
  const e = evaluarTrabajo(coti(150000, 100000, 1), { presupuestos: presus, estructura: { totalMes: 894000, horasProductivas: 100.8 } });
  assert.equal(e.origenVara, 'historial');
  assert.equal(e.nivel, 'aviso', '50.000/h contra ~100.000 habitual');
  assert.ok(e.precioParaLaVara > 150000, 'y dice a cuanto habria que cobrarlo');
});

test('dice a cuanto hay que cobrarlo para llegar a la vara', () => {
  const presus = [aprobado(200000,100000,1), aprobado(200000,100000,1), aprobado(200000,100000,1), aprobado(200000,100000,1)];
  // vara = 100.000/h. Trabajo de 2 h con costo 100.000 -> 100.000 + 100.000*2
  const e = evaluarTrabajo(coti(150000, 100000, 2), { presupuestos: presus });
  cerca(e.vara, 100000, 1e-6);
  cerca(e.precioParaLaVara, 300000, 1e-6);
});

test('destaca los trabajos que rinden bastante mas que lo habitual', () => {
  const presus = [aprobado(200000,100000,1), aprobado(200000,100000,1), aprobado(200000,100000,1), aprobado(200000,100000,1)];
  const e = evaluarTrabajo(coti(400000, 100000, 1), { presupuestos: presus });
  assert.equal(e.nivel, 'bueno');
  assert.ok(/priorizar/.test(e.mensaje), e.mensaje);
});

test('ordena por lo que deja por hora y no por el total', () => {
  const grande = aprobado(500000, 0, 12);
  const chico = aprobado(80000, 0, 0.5);
  const orden = ordenarPorRendimiento([grande, chico]);
  assert.equal(orden[0].presupuesto, chico, 'primero el que mas rinde por hora');
});

test('un trabajo de un minuto tambien se evalua', () => {
  // Regresion: el umbral estaba en 1 minuto y dejaba sin evaluar justo los
  // trabajos chicos, que son donde mas importa mirar la tasa por hora.
  const r = rentabilidad(coti(12000, 4500, 70 / 3600));
  assert.ok(r.utilidadPorHora != null, 'setenta segundos es un trabajo real');
  cerca(r.utilidadPorHora, 7500 / (70 / 3600), 1e-6);
});

test('sin horas de maquina no arriesga un numero', () => {
  const r = rentabilidad(coti(100000, 50000, 0));
  assert.equal(r.utilidadPorHora, null);
  assert.equal(evaluarTrabajo(coti(100000, 50000, 0), {}), null);
});

/* ================================================================== */

grupo('Cache de anidados');

const itemsCache = (cantidad = 40) => [{
  id: 'p', nombre: 'Placa', w: 300, h: 200, cantidad,
  shape: makeShape(rect(0, 0, 300, 200), [circle(150, 100, 15)]),
}];
const CHAPA_C = { w: 2440, h: 1220 };
const OPTS_C = { separacion: 5, margen: 10, formaReal: true };

test('acierta aunque la geometria se reconstruya desde cero', () => {
  // Es EL caso: el cotizador llama a construir() con cada tecla y devuelve un
  // objeto nuevo aunque los parametros no hayan cambiado. Comparar por
  // identidad de objeto no serviria y el cache nunca acertaria.
  limpiarCacheNesting();
  const a = nest(itemsCache(), CHAPA_C, OPTS_C);
  const b = nest(itemsCache(), CHAPA_C, OPTS_C); // items y shapes NUEVOS
  assert.equal(a, b, 'tiene que devolver el mismo objeto: es un acierto de cache');
});

test('cambiar la cantidad NO devuelve el anidado viejo', () => {
  limpiarCacheNesting();
  const a = nest(itemsCache(40), CHAPA_C, OPTS_C);
  const b = nest(itemsCache(80), CHAPA_C, OPTS_C);
  assert.notEqual(a, b);
  assert.ok(b.cantidadChapas >= a.cantidadChapas, 'el doble de piezas no puede entrar en menos chapas');
});

test('cambiar una opcion NO devuelve el anidado viejo', () => {
  limpiarCacheNesting();
  const a = nest(itemsCache(), CHAPA_C, OPTS_C);
  const b = nest(itemsCache(), CHAPA_C, { ...OPTS_C, separacion: 20 });
  assert.notEqual(a, b, 'con 20 mm de separacion el layout es otro');
});

test('cambiar la chapa NO devuelve el anidado viejo', () => {
  limpiarCacheNesting();
  const a = nest(itemsCache(), CHAPA_C, OPTS_C);
  const b = nest(itemsCache(), { w: 1500, h: 1000 }, OPTS_C);
  assert.notEqual(a, b);
});

test('cambiar la geometria NO devuelve el anidado viejo', () => {
  limpiarCacheNesting();
  const a = nest(itemsCache(), CHAPA_C, OPTS_C);
  const otros = [{ ...itemsCache()[0], shape: makeShape(rect(0, 0, 300, 260)) }];
  const b = nest(otros, CHAPA_C, OPTS_C);
  assert.notEqual(a, b, 'otra pieza es otro anidado');
});

test('el cache no cambia el resultado', () => {
  limpiarCacheNesting();
  const conCache = nest(itemsCache(), CHAPA_C, OPTS_C);
  const sinCache = nest(itemsCache(), CHAPA_C, { ...OPTS_C, sinCache: true });
  assert.equal(conCache.cantidadChapas, sinCache.cantidadChapas);
  cerca(conCache.aprovechamientoGlobal, sinCache.aprovechamientoGlobal, 1e-9);
  assert.equal(conCache.piezasColocadas, sinCache.piezasColocadas);
});

test('la firma distingue geometrias y sobrevive a la reconstruccion', () => {
  const a = makeShape(rect(0, 0, 300, 200), [circle(150, 100, 15)]);
  const b = makeShape(rect(0, 0, 300, 200), [circle(150, 100, 15)]);
  const c = makeShape(rect(0, 0, 300, 200), [circle(150, 100, 16)]);
  assert.equal(firmaShape(a), firmaShape(b), 'misma geometria, misma firma');
  assert.notEqual(firmaShape(a), firmaShape(c), 'un agujero de 1 mm mas ya es otra pieza');
});

/* ================================================================== */

grupo('Corte en linea comun');

/** Chapa de prueba: rectangulos pegados, con la luz que se le pase. */
const chapaPegada = (luz = 0.2) => ({
  w: 1000, h: 500,
  piezas: [
    { id: 'a', x: 0, y: 0, w: 300, h: 200, rot: 0 },
    { id: 'b', x: 300 + luz, y: 0, w: 300, h: 200, rot: 0 },
    { id: 'c', x: 0, y: 200 + luz, w: 300, h: 200, rot: 0 },
  ],
});

test('detecta los bordes que se pueden cortar una sola vez', () => {
  const r = detectarLineasComunes(chapaPegada(0.2), { separacion: 0.2 });
  // a|b comparten 200 mm de borde vertical; a|c comparten 300 de horizontal
  assert.equal(r.compartidos.length, 2);
  cerca(r.largoCompartido, 500, 1e-6);
});

test('con la separacion normal del nesting NO hay linea comun', () => {
  // Es la trampa del asunto: 5 mm entre piezas son dos cortes, no uno
  const r = detectarLineasComunes(chapaPegada(5), { separacion: 0 });
  assert.equal(r.compartidos.length, 0, 'a 5 mm no se comparte nada');
  cerca(r.largoCompartido, 0, 1e-9);
});

test('ignora bordes demasiado cortos para resolverlos como linea unica', () => {
  const chapa = { w: 1000, h: 500, piezas: [
    { id: 'a', x: 0, y: 0, w: 300, h: 10, rot: 0 },
    { id: 'b', x: 300.2, y: 0, w: 300, h: 10, rot: 0 },
  ] };
  const r = detectarLineasComunes(chapa, { separacion: 0.2 });
  assert.equal(r.compartidos.length, 0, '10 mm de borde no es una linea comun');
});

test('no cuenta piezas que apenas se rozan en una esquina', () => {
  const chapa = { w: 1000, h: 500, piezas: [
    { id: 'a', x: 0, y: 0, w: 200, h: 200, rot: 0 },
    { id: 'b', x: 200.2, y: 200.2, w: 200, h: 200, rot: 0 },
  ] };
  const r = detectarLineasComunes(chapa, { separacion: 0.2 });
  assert.equal(r.compartidos.length, 0, 'el solape es cero: no hay borde compartido');
});

test('respeta la rotacion al armar el rectangulo', () => {
  const chapa = { w: 1000, h: 500, piezas: [
    { id: 'a', x: 0, y: 0, w: 300, h: 200, rot: 0 },
    // rotada 90: ocupa 200 de ancho y 300 de alto
    { id: 'b', x: 300.2, y: 0, w: 300, h: 200, rot: 90 },
  ] };
  const r = detectarLineasComunes(chapa, { separacion: 0.2 });
  assert.equal(r.compartidos.length, 1);
  cerca(r.compartidos[0].largo, 200, 1e-6, 'comparten solo el alto de la mas baja');
});

test('un contorno irregular no ofrece linea comun', () => {
  // Poly triangular: sus vertices no caen todos en el borde de su caja
  const chapa = { w: 1000, h: 500, piezas: [
    { id: 'a', x: 0, y: 0, w: 300, h: 200, poly: [[0,0],[300,0],[150,200]] },
    { id: 'b', x: 300.2, y: 0, w: 300, h: 200, poly: [[300.2,0],[600.2,0],[450,200]] },
  ] };
  const r = detectarLineasComunes(chapa, { separacion: 0.2 });
  assert.equal(r.rectangulares, 0, 'no son rectangulos');
  assert.equal(r.compartidos.length, 0);
});

test('el ahorro nunca puede pasar la mitad del corte total', () => {
  const nesting = { layout: [chapaPegada(0.2)] };
  // Un largo total absurdamente chico: el tope tiene que actuar
  const a = ahorroLineaComun(nesting, 100, { separacion: 0.2 });
  assert.ok(a.ahorroMM <= 50, 'un ahorro mayor a la mitad seria imposible');
});

test('avisa cuando solo una parte de las piezas es rectangular', () => {
  const chapa = chapaPegada(0.2);
  chapa.piezas.push({ id: 'd', x: 700, y: 0, w: 100, h: 100, poly: [[700,0],[800,0],[750,100]] });
  const a = ahorroLineaComun({ layout: [chapa] }, 5000, { separacion: 0.2 });
  assert.ok(!a.aplicable, 'no todas son rectangulares');
  assert.ok(/3 de 4/.test(explicarLineaComun(a)), explicarLineaComun(a));
});

test('el texto dice el ahorro Y lo que se resigna', () => {
  const a = ahorroLineaComun({ layout: [chapaPegada(0.2)] }, 5000, { separacion: 0.2 });
  const t = explicarLineaComun(a);
  assert.ok(/se ahorrar/.test(t), 'tiene que decir cuanto se ahorra');
  assert.ok(/separarlas a mano/.test(t), 'y que salen pegadas');
  assert.ok(/sangr/.test(t), 'y que pierden media sangria');
});

test('evaluar compara el anidado normal contra el pegado', () => {
  const items = [{ id: 'p', nombre: 'Placa', w: 300, h: 200, cantidad: 8,
                   shape: makeShape(rect(0, 0, 300, 200)) }];
  const e = evaluarLineaComun(nest, items, { w: 2440, h: 1220 },
    { separacion: 5, margen: 10, formaReal: false });
  assert.ok(e, 'con ocho rectangulos iguales tiene que encontrar algo');
  assert.ok(e.largoCompartido > 0);
  assert.equal(e.piezasRectangulares, e.piezasTotales, 'son todas rectangulares');
  assert.ok(e.chapasPegado <= e.chapasNormal, 'pegado nunca puede necesitar mas chapas');
});

test('evaluar devuelve null cuando no hay nada que compartir', () => {
  // Una sola pieza no tiene con quien compartir borde
  const items = [{ id: 'p', nombre: 'Placa', w: 300, h: 200, cantidad: 1,
                   shape: makeShape(rect(0, 0, 300, 200)) }];
  const e = evaluarLineaComun(nest, items, { w: 2440, h: 1220 },
    { separacion: 5, margen: 10, formaReal: false });
  assert.equal(e, null);
});

test('evaluar funciona aunque el nesting normal sea por forma real', () => {
  // Regresion: el motor de forma real rasteriza a ~2,7 mm y no puede pegar
  // piezas borde contra borde, asi que la deteccion daba cero siempre.
  // Los dos anidados de la evaluacion van por el motor rectangular.
  const items = [{ id: 'p', nombre: 'Placa', w: 300, h: 200, cantidad: 12,
                   shape: makeShape(rect(0, 0, 300, 200)) }];
  const e = evaluarLineaComun(nest, items, { w: 2440, h: 1220 },
    { separacion: 5, margen: 10, formaReal: true });
  assert.ok(e, 'con formaReal:true tambien tiene que encontrar la oportunidad');
  assert.ok(e.largoCompartido > 1000, `solo ${e.largoCompartido} mm compartidos`);
});

/* ================================================================== */

grupo('DXF de nesting: cada pieza donde la puso el motor');

/** Esquina inferior izquierda real de la pieza ubicada vs la del layout. */
function desvioUbicacion(shape, p) {
  const u = ubicarEnChapa(shape, p);
  const pts = partesDe(u).flatMap((q) => flattenPath(q.outer, 0.2));
  const minX = Math.min(...pts.map((q) => q[0]));
  const minY = Math.min(...pts.map((q) => q[1]));
  const ref = p.poly
    ? [Math.min(...p.poly.map((q) => q[0])), Math.min(...p.poly.map((q) => q[1]))]
    : [p.x, p.y];
  return Math.hypot(minX - ref[0], minY - ref[1]);
}

test('una pieza girada 180 o 270 grados no sale girada 90 en el DXF', () => {
  // Regresion: el DXF giraba 90 cualquier rot distinto de cero. Un triangulo
  // a 180 salia encimado sobre el de al lado.
  const tri = makeShape(polyline([[0, 0], [240, 0], [0, 200]]));
  const r = nest([{ id: 'p', w: 240, h: 200, cantidad: 30, shape: tri }], { w: 3000, h: 1500 },
    { separacion: 5, margen: 10 });
  const rots = new Set(r.chapas[0].piezas.map((p) => p.rot));
  assert.ok(rots.has(180) || rots.has(270), 'el caso tiene que tener giros de 180 o 270');
  for (const p of r.chapas[0].piezas) assert.ok(desvioUbicacion(tri, p) < 0.01, `rot ${p.rot}`);
});

test('con giro libre (45, 135) tambien coincide', () => {
  const ele = makeShape(polyline([[0, 0], [220, 0], [220, 40], [40, 40], [40, 220], [0, 220]]));
  const r = nest([{ id: 'p', w: 220, h: 220, cantidad: 20, shape: ele }], { w: 3000, h: 1500 },
    { separacion: 5, margen: 10, rotaciones: [0, 45, 135], rotacionLibre: true });
  assert.ok(r.chapas[0].piezas.some((p) => p.rot % 90 !== 0), 'tiene que haber giros no rectos');
  for (const p of r.chapas[0].piezas) assert.ok(desvioUbicacion(ele, p) < 0.01, `rot ${p.rot}`);
});

test('multiparte y piezas metidas en un hueco van por su caja, en su lugar', () => {
  const multi = makeShapeMulti([{ outer: rect(0, 0, 80, 120), holes: [] }, { outer: rect(100, 0, 60, 60), holes: [] }]);
  const r = nest([{ id: 'p', w: 160, h: 120, cantidad: 12, shape: multi }], { w: 3000, h: 1500 }, { separacion: 5, margen: 10 });
  for (const p of r.chapas[0].piezas) assert.ok(desvioUbicacion(multi, p) < 0.01, `rot ${p.rot}`);
  const chapita = makeShape(rect(0, 0, 70, 50));
  for (const p of [{ x: 300, y: 400, w: 70, h: 50, rot: 0 }, { x: 300, y: 400, w: 70, h: 50, rot: 90 }]) {
    assert.ok(desvioUbicacion(chapita, p) < 1e-9, `rot ${p.rot}`);
  }
});

test('las lineas de plegado giran con su pieza', () => {
  const sh = { ...makeShape(rect(0, 0, 200, 100)), pliegues: [{ x1: 50, y1: 0, x2: 50, y2: 100 }] };
  const u = ubicarEnChapa(sh, { x: 1000, y: 500, w: 200, h: 100, rot: 90 });
  const l = u.pliegues[0];
  // A 90 la linea vertical pasa a horizontal y queda dentro de la pieza
  cerca(l.y1, l.y2, 1e-9, 'tiene que ser horizontal');
  assert.ok(l.x1 >= 1000 - 1e-9 && l.x1 <= 1100 + 1e-9 && l.y1 > 500 && l.y1 < 700);
});

grupo('Nesting editado a mano');

const PLACA_M = makeShape(rect(0, 0, 300, 200), [circle(150, 100, 20)]);
const autoPlaca = (cantidad = 20) => cotizarItem({ nombre: 'Placa', shape: PLACA_M, materialId: 'acero-sae1010', espesor: 3, cantidad }, CTX);
const OPTS_M = { separacion: DEFAULT_CONFIG.produccion.separacionPiezas, margen: DEFAULT_CONFIG.produccion.margenChapa };

test('el layout que arma el motor pasa la validacion exacta', () => {
  const r = autoPlaca(40);
  for (const ch of r.nesting.layout) assert.deepEqual(validarChapa(ch, { p: PLACA_M }, OPTS_M), []);
});

test('mover una pieza encima de otra se rechaza y devuelve la chapa de antes', () => {
  const ch = autoPlaca().nesting.layout[0];
  const [a, b] = ch.piezas;
  const res = intentar(ch, 1, (c) => moverPieza(c, 1, a.x - b.x + 50, a.y - b.y), { p: PLACA_M }, OPTS_M);
  assert.equal(res.ok, false);
  assert.equal(res.problemas[0].tipo, 'choque');
  assert.equal(res.chapa, ch, 'nunca se devuelve un layout roto');
});

test('acercar a menos de la separacion tambien se rechaza; justo en la separacion pasa', () => {
  const ch = { w: 3000, h: 1500, piezas: [
    { id: 'p', x: 100, y: 100, w: 300, h: 200, rot: 0 },
    { id: 'p', x: 600, y: 100, w: 300, h: 200, rot: 0 },
  ] };
  const sep = OPTS_M.separacion;
  const cerca2 = intentar(ch, 1, (c) => moverPieza(c, 1, -(200 - sep + 1), 0), { p: PLACA_M }, OPTS_M);
  assert.equal(cerca2.ok, false, 'a separacion - 1 mm choca');
  const justo = intentar(ch, 1, (c) => moverPieza(c, 1, -(200 - sep), 0), { p: PLACA_M }, OPTS_M);
  assert.equal(justo.ok, true, justo.problemas[0]?.msg);
});

test('sacar una pieza del margen de la chapa se rechaza', () => {
  const ch = autoPlaca().nesting.layout[0];
  const res = intentar(ch, 0, (c) => moverPieza(c, 0, -ch.piezas[0].x, 0), { p: PLACA_M }, OPTS_M);
  assert.equal(res.ok, false);
  assert.equal(res.problemas[0].tipo, 'borde');
});

test('una pieza chica puede ir adentro del agujero de otra, a la separacion del borde', () => {
  const brida = makeShape(circle(200, 200, 200), [circle(200, 200, 150)]);
  const disco = makeShape(circle(40, 40, 40));
  const ch = { w: 3000, h: 1500, piezas: [
    { id: 'b', x: 100, y: 100, w: 400, h: 400, rot: 0, poly: null },
    { id: 'd', x: 1000, y: 100, w: 80, h: 80, rot: 0, poly: null },
  ] };
  const formas = { b: brida, d: disco };
  // Centro del disco en el centro del agujero: holgura 150 - 40 = 110 mm
  const res = intentar(ch, 1, (c) => moverPieza(c, 1, 300 - 40 - 1000, 300 - 40 - 100), formas, OPTS_M);
  assert.equal(res.ok, true, res.problemas[0]?.msg);
  // Sobre el anillo de material: choque
  const mal = intentar(ch, 1, (c) => moverPieza(c, 1, 120 - 1000, 300 - 40 - 100), formas, OPTS_M);
  assert.equal(mal.ok, false);
});

test('girar 90 mantiene el DXF donde se ve la pieza', () => {
  const tri = makeShape(polyline([[0, 0], [240, 0], [0, 200]]));
  const r = nest([{ id: 'p', w: 240, h: 200, cantidad: 6, shape: tri }], { w: 3000, h: 1500 }, { separacion: 5, margen: 10 });
  const ch = r.chapas[0];
  const girada = girarPieza(ch, 5, { p: tri });
  const p = girada.piezas[5];
  assert.equal(p.rot, (ch.piezas[5].rot + 90) % 360);
  assert.ok(desvioUbicacion(tri, p) < 0.01, 'el contorno girado y el DXF tienen que coincidir');
});

test('una pieza bloqueada no se mueve', () => {
  const ch = alternarBloqueo(autoPlaca().nesting.layout[0], 0);
  const res = intentar(ch, 0, (c) => moverPieza(c, 0, 1, 0), { p: PLACA_M }, OPTS_M);
  assert.equal(res.ok, false);
  assert.equal(res.problemas[0].tipo, 'bloqueada');
});

test('mover piezas no cambia el precio y la OT recibe el layout editado', () => {
  const base = { nombre: 'Placa', shape: PLACA_M, materialId: 'acero-sae1010', espesor: 3, cantidad: 20 };
  const a = cotizarItem(base, CTX);
  const ch = a.nesting.layout[0];
  // La ultima pieza, a una zona libre de la chapa (arriba a la derecha)
  const i = ch.piezas.length - 1;
  const p = ch.piezas[i];
  // A la esquina superior derecha, contra el margen
  const caja = huella(p, PLACA_M).caja;
  const dx = ch.w - OPTS_M.margen - caja.maxX;
  const dy = ch.h - OPTS_M.margen - caja.maxY;
  const res = intentar(ch, i, (c) => moverPieza(c, i, dx, dy), { p: PLACA_M }, OPTS_M);
  assert.ok(res.ok, res.problemas[0]?.msg);
  const manual = { clave: claveManual({ shape: PLACA_M, cantidad: 20, chapa: a.nesting.chapa, ...OPTS_M }), layout: [res.chapa] };
  const b = cotizarItem({ ...base, nestingManual: manual }, CTX);
  assert.ok(b.nesting.editado, b.nesting.manualDescartado);
  assert.equal(b.precio.neto, a.precio.neto, 'mover a mano no puede mover el precio');
  cerca(b.nesting.layout[0].piezas[i].x, p.x + dx, 1e-9);
  const plan = crearPlanProduccion({ items: [b] }, [base]);
  cerca(plan.programas[0].layout[0].piezas[i].x, p.x + dx, 1e-9, 'la OT corta lo editado');
});

test('si cambia la cantidad, el layout manual se descarta y lo dice', () => {
  const base = { nombre: 'Placa', shape: PLACA_M, materialId: 'acero-sae1010', espesor: 3, cantidad: 20 };
  const a = cotizarItem(base, CTX);
  const manual = { clave: claveManual({ shape: PLACA_M, cantidad: 20, chapa: a.nesting.chapa, ...OPTS_M }), layout: a.nesting.layout };
  const b = cotizarItem({ ...base, cantidad: 21, nestingManual: manual }, CTX);
  assert.equal(b.nesting.editado, false);
  assert.ok(/cantidad/.test(b.nesting.manualDescartado), b.nesting.manualDescartado);
});

test('un layout manual guardado con un choque no se usa, aunque lo manden asi', () => {
  const base = { nombre: 'Placa', shape: PLACA_M, materialId: 'acero-sae1010', espesor: 3, cantidad: 20 };
  const a = cotizarItem(base, CTX);
  const roto = moverPieza(a.nesting.layout[0], 1, a.nesting.layout[0].piezas[0].x - a.nesting.layout[0].piezas[1].x, 0);
  const manual = { clave: claveManual({ shape: PLACA_M, cantidad: 20, chapa: a.nesting.chapa, ...OPTS_M }), layout: [roto, ...a.nesting.layout.slice(1)] };
  const b = cotizarItem({ ...base, nestingManual: manual }, CTX);
  assert.equal(b.nesting.editado, false);
  assert.ok(/menos de/.test(b.nesting.manualDescartado), b.nesting.manualDescartado);
});

test('una chapa compartida entre items tambien se edita, y se guarda en el presupuesto', () => {
  const a = { nombre: 'Placa', shape: PLACA_M, materialId: 'acero-sae1010', espesor: 3, cantidad: 6 };
  const b = { nombre: 'Chica', shape: makeShape(rect(0, 0, 120, 80)), materialId: 'acero-sae1010', espesor: 3, cantidad: 10 };
  const pres = { items: [a, b] };
  const c0 = cotizarPresupuesto(pres, CTX);
  const n = c0.items[0].nesting;
  assert.ok(n.compartido, 'el caso tiene que compartir chapa');
  const ch = n.layout[0];
  const formas = { i0: a.shape, i1: b.shape };
  const i = ch.piezas.findIndex((p) => p.id === 'i1');
  const caja = huella(ch.piezas[i], b.shape).caja;
  const res = intentar(ch, i, (c) => moverPieza(c, i, ch.w - OPTS_M.margen - caja.maxX, ch.h - OPTS_M.margen - caja.maxY), formas, OPTS_M);
  assert.ok(res.ok, res.problemas[0]?.msg);
  const clave = claveManual({ miembros: n.miembros.map((m) => ({ id: m.id, shape: pres.items[m.indice].shape, cantidad: m.cantidad })), chapa: n.chapa, ...OPTS_M });
  const c1 = cotizarPresupuesto({ ...pres, nestingManual: { [n.grupo]: { clave, layout: [res.chapa, ...n.layout.slice(1)] } } }, CTX);
  assert.ok(c1.items[0].nesting.editado && c1.items[1].nesting.editado, c1.items[0].nesting.manualDescartado);
  assert.equal(c1.resumen.total, c0.resumen.total, 'editar el grupo no mueve el precio');
  // Sacar un item del presupuesto invalida el layout del grupo
  const c2 = cotizarPresupuesto({ items: [a, { ...b, cantidad: 11 }], nestingManual: { [n.grupo]: { clave, layout: [res.chapa] } } }, CTX);
  assert.equal(c2.items[0].nesting.editado, false);
  assert.ok(c2.items[0].nesting.manualDescartado);
});

test('mover hacia abajo agranda el retazo que la OT da de alta', () => {
  const ch = { w: 3000, h: 1500, piezas: [
    { id: 'p', x: 100, y: 100, w: 300, h: 200, rot: 0 },
    { id: 'p', x: 600, y: 900, w: 300, h: 200, rot: 0 },
  ] };
  const res = intentar(ch, 1, (c) => moverPieza(c, 1, 0, -800), { p: PLACA_M }, OPTS_M);
  assert.ok(res.ok);
  cerca(res.chapa.alturaOcupada, 300, 1e-9);
});

grupo('Linea comun aplicada al precio');

const placaLC = (extra = {}) => ({
  nombre: 'Placa', materialId: 'acero-sae1010', espesor: 3, cantidad: 40,
  shape: makeShape(rect(0, 0, 300, 200), [circle(150, 100, 20)]), ...extra,
});

test('sin pedirla, el precio queda exactamente como estaba', () => {
  const a = cotizarItem(placaLC(), CTX);
  const b = cotizarItem(placaLC({ lineaComun: false }), CTX);
  assert.equal(a.precio.neto, b.precio.neto);
  assert.equal(a.lineaComun, null, 'sin pedirla no se informa nada');
});

test('pedida en rectangulos: descuenta el tramo compartido una sola vez', () => {
  const a = cotizarItem(placaLC(), CTX);
  const b = cotizarItem(placaLC({ lineaComun: true }), CTX);
  assert.ok(b.lineaComun.aplicada, b.lineaComun.motivo);
  const lc = b.lineaComun;
  cerca(a.corte.longitudTotal - b.corte.longitudTotal, lc.largoCompartidoMM, 1e-6,
    'el recorrido baja exactamente lo compartido, no el doble');
  cerca(a.corte.tProduccion - b.corte.tProduccion, lc.ahorroSegundos, 1e-6);
  assert.ok(b.costos.corte < a.costos.corte && b.costos.gas < a.costos.gas);
  assert.equal(b.corte.piercingsTotal, a.corte.piercingsTotal, 'las perforaciones no se descuentan');
  assert.ok(b.nesting.chapas <= a.nesting.chapas, 'pegadas nunca necesitan mas chapas');
  assert.ok(b.nesting.lineaComun.separacion > 0, 'la separacion es la sangria, no cero');
});

test('el descuento va a la velocidad de tabla: es un piso del ahorro real', () => {
  const b = cotizarItem(placaLC({ lineaComun: true }), CTX);
  const vMax = b.corte.vNominal / 60;
  const tMinimo = b.lineaComun.largoCompartidoMM / vMax / (DEFAULT_MACHINE.eficiencia || 1);
  cerca(b.lineaComun.ahorroSegundos, tMinimo, 1e-6);
  // Y nunca mas que lo que costaria a la velocidad media de la pieza
  const vMedia = b.corte.vMediaEfectiva / 60;
  assert.ok(b.lineaComun.ahorroSegundos <= b.lineaComun.largoCompartidoMM / vMedia / (DEFAULT_MACHINE.eficiencia || 1) + 1e-9);
});

test('el tope de la mitad del recorrido actua', () => {
  const corte = { vNominal: 6000, longitudTotal: 1000, gasCaudal: 10 };
  const a = ahorroDeCorte(5000, corte, { eficiencia: 1 });
  assert.equal(a.largoMM, 500);
  cerca(a.segundos, 500 / 100, 1e-9);
});

test('una esquina redondeada no es linea comun, y lo dice', () => {
  const b = cotizarItem(placaLC({ lineaComun: true, shape: makeShape(rect(0, 0, 300, 200, 10)) }), CTX);
  const a = cotizarItem(placaLC({ shape: makeShape(rect(0, 0, 300, 200, 10)) }), CTX);
  assert.equal(b.lineaComun.aplicada, false);
  assert.ok(/rect/.test(b.lineaComun.motivo), b.lineaComun.motivo);
  assert.equal(b.precio.neto, a.precio.neto, 'si no se aplica, el precio no se mueve');
});

test('los agujeros no impiden la linea comun; varias partes si', () => {
  assert.ok(contornoRectangular(makeShape(rect(0, 0, 100, 50), [circle(50, 25, 5)])).apta);
  const multi = makeShapeMulti([{ outer: rect(0, 0, 50, 50), holes: [] }, { outer: rect(60, 0, 50, 50), holes: [] }]);
  assert.equal(contornoRectangular(multi).apta, false);
});

test('una sola pieza no tiene con quien compartir', () => {
  const b = cotizarItem(placaLC({ lineaComun: true, cantidad: 1 }), CTX);
  assert.equal(b.lineaComun.aplicada, false);
});

test('un item en linea comun no se anida con el resto del presupuesto', () => {
  const items = [placaLC({ lineaComun: true }), placaLC({ nombre: 'Otra', cantidad: 5 }), placaLC({ nombre: 'Tercera', cantidad: 3 })];
  const plan = planificarNesting(items, CTX);
  assert.ok(!plan.has(0), 'el de linea comun va en su propio programa');
  assert.ok(plan.has(1) && plan.has(2), 'los otros dos siguen compartiendo');
});

test('el DXF del nesting marca los tramos compartidos sin abrir contornos', () => {
  const b = cotizarItem(placaLC({ lineaComun: true }), CTX);
  const chapa = b.nesting.layout[0];
  const con = generarDXFNesting(chapa, { p: placaLC().shape }, { lineaComun: b.nesting.lineaComun });
  const sin = generarDXFNesting(chapa, { p: placaLC().shape });
  const capa = (d) => (d.match(/\r\n8\r\nLINEA_COMUN\r\n/g) || []).length;
  const det = detectarLineasComunes(chapa, { separacion: b.nesting.lineaComun.separacion });
  assert.equal(capa(con), det.compartidos.length, 'una linea por tramo compartido');
  assert.equal(capa(sin), 0);
  const corte = (d) => (d.match(/\r\n8\r\nCORTE\r\n/g) || []).length;
  assert.equal(corte(con), corte(sin), 'los contornos de corte quedan completos');
  assert.ok(corte(con) > 0, 'tiene que haber contornos de corte');
});

test('la OT congela que el programa va en linea comun', () => {
  const b = cotizarItem(placaLC({ lineaComun: true }), CTX);
  const plan = crearPlanProduccion({ items: [b] }, [placaLC({ lineaComun: true })]);
  assert.deepEqual(plan.programas[0].lineaComun, b.nesting.lineaComun);
});

test('la explicacion del corte muestra la linea comun', () => {
  const b = cotizarItem(placaLC({ lineaComun: true }), CTX);
  const txt = explicacionEnTexto(explicarItem(b, CTX), { incluirInterno: true });
  assert.ok(/L[ií]nea com[uú]n/.test(txt), 'tiene que aparecer en el paso a paso');
});

/* ================================================================== */

grupo('Consumibles del láser');

test('el costo por hora sale de piezas con precio y vida útil', () => {
  const r = costoConsumiblesHora();
  assert.ok(r.total > 0);
  assert.equal(r.detalle.length, CONSUMIBLES_LASER.length);
  // Cada línea es precio ÷ vida: la cuenta tiene que poder rehacerse a mano
  for (const d of r.detalle) cerca(d.porHora, d.precio / d.vidaHoras, 1e-9, d.nombre);
  // Y el total es la suma de las líneas
  cerca(r.total, r.detalle.reduce((a, b) => a + b.porHora, 0), 1e-9);
});

test('reproduce el valor de referencia de la máquina de fábrica', () => {
  // Si esto se despega, el $2.800 del DEFAULT_MACHINE dejó de estar explicado
  // y vuelve a ser un número mágico.
  const r = costoConsumiblesHora();
  const referencia = DEFAULT_MACHINE.costo.consumiblesHora;
  assert.ok(Math.abs(r.total - referencia) / referencia < 0.1,
    `la lista da ${r.total.toFixed(0)} y la máquina tiene ${referencia}: se despegaron`);
});

test('con oxígeno la lente protectora dura menos y sale más caro', () => {
  const conO2 = costoConsumiblesHora(undefined, { gas: 'O2' }).total;
  const conN2 = costoConsumiblesHora(undefined, { gas: 'N2' }).total;
  assert.ok(conO2 > conN2, 'cortando con O₂ hay más salpicadura y la protectora se pica antes');
});

test('una pieza sin vida útil se ignora en vez de envenenar el total', () => {
  const lista = [...CONSUMIBLES_LASER, { id: 'x', nombre: 'Rota', precio: 1000, vidaHoras: 0 }];
  const r = costoConsumiblesHora(lista);
  assert.ok(isFinite(r.total), 'dividir por cero daría Infinity y arruinaría toda la hora de máquina');
  cerca(r.total, costoConsumiblesHora().total, 1e-9);
});

test('detecta un mensual puesto donde va un valor por hora', () => {
  const a = revisarConsumiblesHora(150000);
  assert.equal(a?.nivel, 'error');
  assert.ok(/mensual/i.test(a.msg), 'tiene que sugerir la causa probable');
  assert.equal(revisarConsumiblesHora(2800), null, 'el valor de referencia no puede disparar');
  assert.equal(revisarConsumiblesHora(4500), null, 'ni un taller que gasta algo más');
});

test('detecta un consumible tan bajo que no cubre ni las boquillas', () => {
  const a = revisarConsumiblesHora(200);
  assert.equal(a?.nivel, 'aviso');
});

test('la revisión de datos usa la lista real, no una proporción', () => {
  // Inflar consumibles Y mantenimiento a la vez: ninguno llega al 50 % del
  // total, así que el chequeo de dominancia no los ve. Éste sí.
  const rota = {
    ...DEFAULT_MACHINE,
    costo: { ...DEFAULT_MACHINE.costo, consumiblesHora: 45000, mantenimientoHora: 45000 },
  };
  const r = revisarDatos({ config: DEFAULT_CONFIG, maquinas: [rota], materiales: DEFAULT_MATERIALS });
  assert.ok(r.hallazgos.some((h) => /consumibles/i.test(h.msg)), 'lo tiene que atrapar igual');
});

test('no le pide lentes ni boquillas a la plegadora', () => {
  const r = revisarDatos({ config: DEFAULT_CONFIG, maquinas: [DEFAULT_PLEGADORA], materiales: DEFAULT_MATERIALS });
  assert.ok(!r.hallazgos.some((h) => /consumibles/i.test(h.msg)));
});

test('controla consumibles por horas reales acumuladas', () => {
  const ordenes = [
    { estado: 'terminada', real: { segundos: 45 * 3600, fecha: '2026-08-10' } },
    { estado: 'terminada', real: { segundos: 12 * 3600, fecha: '2026-08-11' } },
    { estado: 'pendiente', real: { segundos: 100 * 3600, fecha: '2026-08-12' } },
  ];
  const r = estadoConsumiblesPorHoras(ordenes, [{ id: 'boquilla', nombre: 'Boquilla', vidaHoras: 45 }]);
  assert.equal(r.items[0].nivel, 'error');
  assert.equal(r.vencidos, 1);
  assert.equal(r.horasTotales, 57);
});

test('el control de consumibles respeta el ultimo cambio cargado', () => {
  const ordenes = [
    { estado: 'terminada', real: { segundos: 80 * 3600, fecha: '2026-08-01' } },
    { estado: 'terminada', real: { segundos: 30 * 3600, fecha: '2026-08-10' } },
  ];
  const r = estadoConsumiblesPorHoras(
    ordenes,
    [{ id: 'lente', nombre: 'Lente', vidaHoras: 40 }],
    { ultimosCambios: { lente: '2026-08-05' } }
  );
  assert.equal(r.items[0].horas, 30);
  assert.equal(r.items[0].nivel, 'ok');
});

test('el control de consumibles informa cambios parciales', () => {
  const r = estadoConsumiblesPorHoras(
    [{ estado: 'terminada', real: { segundos: 3600, fecha: '2026-08-12' } }],
    CONSUMIBLES_LASER,
    { ultimosCambios: { boquilla: '2026-08-12' } }
  );
  assert.equal(r.sinCambiosCargados, false);
  assert.equal(r.cambiosCargados, 1);
  assert.equal(r.cambiosFaltantes, CONSUMIBLES_LASER.length - 1);
});

/* ================================================================== */
grupo('Stock de retazos');

const RETAZOS_PRUEBA = [
  { id: 'r1', materialId: 'acero-sae1010', espesor: 3, w: 500, h: 400, cantidad: 2, ubicacion: 'Rack A' },
  { id: 'r2', materialId: 'acero-sae1010', espesor: 3, w: 250, h: 900, cantidad: 1 },
  { id: 'r4', materialId: 'acero-sae1010', espesor: 3, w: 600, h: 600, cantidad: 1, estado: 'reservado' },
  { id: 'r3', materialId: 'inox-304', espesor: 2, w: 700, h: 300, cantidad: 1 },
];

test('calcula superficie y peso real de un retazo', () => {
  const r = RETAZOS_PRUEBA[0];
  cerca(superficieRetazoM2(r), 0.4, 1e-9);
  cerca(pesoRetazoKg(r, acero), 9.42, 0.01);
});

test('resume el stock por material y espesor sin mezclar reservas', () => {
  const resumen = resumenStockRetazos(RETAZOS_PRUEBA, DEFAULT_MATERIALS);
  const acero3 = resumen.find((x) => x.materialId === 'acero-sae1010' && x.espesor === 3);
  assert.ok(acero3);
  assert.equal(acero3.unidades, 4);
  assert.equal(acero3.disponibles, 3);
  cerca(acero3.superficieM2, 0.985, 1e-9);
});

test('encuentra retazos compatibles y prueba la rotacion', () => {
  const candidatos = candidatosRetazo(RETAZOS_PRUEBA, {
    materialId: 'acero-sae1010', espesor: 3, w: 380, h: 220,
  }, { margen: 10 });
  assert.ok(candidatos.length >= 2);
  assert.equal(candidatos[0].id, 'r1');
  assert.equal(candidatos[0].rotacion, 0);
  const girado = candidatosRetazo(RETAZOS_PRUEBA, {
    materialId: 'acero-sae1010', espesor: 3, w: 850, h: 220,
  }, { margen: 10 });
  assert.equal(girado[0].id, 'r2');
  assert.equal(girado[0].rotacion, 90);
  assert.equal(candidatosRetazo(RETAZOS_PRUEBA, {
    materialId: 'acero-sae1010', espesor: 3, w: 380, h: 220, cantidad: 3,
  }).length, 0, 'no debe prometer mas unidades que las que tiene el retazo');
});

test('consumir retazo descuenta unidades sin inventar el sobrante', () => {
  const r = consumirRetazo(RETAZOS_PRUEBA, 'r1', 1);
  assert.equal(r.encontrado, true);
  assert.equal(r.retazos.find((x) => x.id === 'r1').cantidad, 1);
  const reservado = consumirRetazo(RETAZOS_PRUEBA, 'r4', 1);
  assert.equal(reservado.retazos.find((x) => x.id === 'r4').cantidad, 1);
});

test('una cotizacion puede reservar un retazo y lo imputa por area', () => {
  const shape = makeShape(rect(0, 0, 300, 200));
  const ctxRetazo = { ...CTX, retazos: [{ id: 'r1', materialId: 'acero-sae1010', espesor: 3, w: 500, h: 400, cantidad: 1 }] };
  const r = cotizarItem({
    nombre: 'Placa desde retazo', shape, materialId: 'acero-sae1010', espesor: 3, cantidad: 1, retazoId: 'r1',
  }, ctxRetazo);
  assert.equal(r.retazo.id, 'r1');
  assert.equal(r.costos.modoMaterial, 'Retazo del stock');
  assert.equal(r.nesting.chapa.w, 500);
  assert.ok(r.costos.material > 0);
});

test('las reservas de retazo son parciales e idempotentes', () => {
  const base = [{ id: 'r1', materialId: 'acero-sae1010', espesor: 3, w: 500, h: 400, cantidad: 2 }];
  const asignaciones = asignacionesRetazoDeItems([
    { retazoId: 'r1', cantidad: 1 },
    { retazoId: 'r1', cantidad: 1 },
  ]);
  assert.deepEqual(asignaciones, [{ retazoId: 'r1', cantidad: 2 }]);

  const primera = reservarRetazos(base, [{ retazoId: 'r1', cantidad: 1 }], { ordenId: 'ot-1', presupuestoId: 'p-1' });
  assert.equal(primera.ok, true);
  assert.equal(unidadesDisponibles(primera.retazos[0]), 1);
  const repetida = reservarRetazos(primera.retazos, [{ retazoId: 'r1', cantidad: 1 }], { ordenId: 'ot-1', presupuestoId: 'p-1' });
  assert.equal(repetida.ok, true);
  assert.equal(unidadesDisponibles(repetida.retazos[0]), 1, 'reintentar no duplica la reserva');
  const ocupada = reservarRetazos(repetida.retazos, [{ retazoId: 'r1', cantidad: 2 }], { ordenId: 'ot-2' });
  assert.equal(ocupada.ok, false, 'no se pueden prometer unidades ya reservadas');
});

test('cancelar libera y entrar en corte consume la reserva', () => {
  const base = [{ id: 'r1', materialId: 'acero-sae1010', espesor: 3, w: 500, h: 400, cantidad: 2 }];
  const reserva = reservarRetazos(base, [{ retazoId: 'r1', cantidad: 1 }], { ordenId: 'ot-1' });
  const liberada = liberarRetazos(reserva.retazos, 'ot-1');
  assert.equal(unidadesDisponibles(liberada.retazos[0]), 2);
  const segunda = reservarRetazos(liberada.retazos, [{ retazoId: 'r1', cantidad: 1 }], { ordenId: 'ot-2' });
  const consumida = consumirRetazos(segunda.retazos, 'ot-2');
  assert.equal(consumida.consumidas, 1);
  assert.equal(consumida.retazos[0].cantidad, 1);
  assert.equal(unidadesDisponibles(consumida.retazos[0]), 1);
});

/* ================================================================== */
grupo('Retazos irregulares');

const { anidarEnRetazo } = await import('../src/core/nesting-retazo.js');
// Una L: 1000×800 al que le falta la esquina de arriba a la derecha (600×500)
const RET_L = { id: 'L1', materialId: 'acero-sae1010', espesor: 3, w: 1000, h: 800, cantidad: 1, recorte: { w: 600, h: 500, esquina: 'sup-der' } };
const caja = (z) => [[z.x, z.y], [z.x + z.w, z.y], [z.x + z.w, z.y + z.h], [z.x, z.y + z.h]];
const dentroPoly = ([px, py], poly) => {
  let d = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
};

test('una L mide su área real, no la de su caja', () => {
  assert.equal(areaRetazoMM2(RET_L), 1000 * 800 - 600 * 500);
  cerca(superficieRetazoM2(RET_L), 0.5, 1e-9);
  // Las cuatro esquinas dan la misma área y la caja no cambia
  for (const esquina of ['sup-der', 'sup-izq', 'inf-der', 'inf-izq']) {
    const c = contornoDeRetazo({ ...RET_L, recorte: { ...RET_L.recorte, esquina } });
    assert.equal(c.length, 6);
    assert.equal(Math.max(...c.map((p) => p[0])), 1000);
    assert.equal(Math.max(...c.map((p) => p[1])), 800);
    assert.equal(areaRetazoMM2({ ...RET_L, recorte: { ...RET_L.recorte, esquina } }), 500000);
  }
  // Un faltante que se come un lado entero no es una L: queda rectangular
  assert.equal(contornoDeRetazo({ ...RET_L, recorte: { w: 1000, h: 500 } }), null);
});

test('un contorno cargado se lleva al origen y define la caja', () => {
  const r = normalizarRetazo({ id: 'c', materialId: 'acero-sae1010', espesor: 3, w: 1, h: 1, contorno: [[100, 50], [700, 50], [400, 450]] });
  assert.equal(r.w, 600);
  assert.equal(r.h, 400);
  assert.deepEqual(r.contorno[0], [0, 0]);
  assert.equal(areaRetazoMM2(r), 600 * 400 / 2);
});

test('las zonas útiles quedan adentro, a margen del borde y separadas entre sí', () => {
  const zonas = zonasDeRetazo(RET_L, { margen: 10, separacion: 5 });
  assert.ok(zonas.length >= 2, 'una L tiene que dar las dos alas');
  const c = contornoDeRetazo(RET_L);
  for (const z of zonas) {
    assert.ok(dentroPoly([z.x + z.w / 2, z.y + z.h / 2], c));
    assert.ok(distanciaPolys(caja(z), c) >= 10 - 1e-6, `zona a ${distanciaPolys(caja(z), c)} mm del borde`);
  }
  for (let a = 0; a < zonas.length; a++) {
    for (let b = a + 1; b < zonas.length; b++) assert.ok(distanciaPolys(caja(zonas[a]), caja(zonas[b])) >= 5 - 1e-6);
  }
  // Más área útil que el mayor rectángulo solo
  const total = zonas.reduce((a, z) => a + z.w * z.h, 0);
  assert.ok(total > zonas[0].w * zonas[0].h * 1.4);
});

test('no se ofrece una L para una pieza que sólo entraría en su caja', () => {
  // 700×400 entra en la caja de 1000×800 pero en ninguna de las alas
  assert.equal(candidatosRetazo([RET_L], { materialId: 'acero-sae1010', espesor: 3, w: 700, h: 400 }, { margen: 10 }).length, 0);
  const ok = candidatosRetazo([RET_L], { materialId: 'acero-sae1010', espesor: 3, w: 300, h: 200 }, { margen: 10 });
  assert.equal(ok.length, 1);
  assert.equal(ok[0].irregular, true);
});

test('anidar en una L nunca pone piezas en el faltante', () => {
  const placa = makeShape(rect(0, 0, 150, 100));
  const r = anidarEnRetazo([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 60, shape: placa }], normalizarRetazo(RET_L), { margen: 10, separacion: 5 });
  const c = contornoDeRetazo(RET_L);
  assert.ok(r.chapas[0].piezas.length >= 20);
  for (const ch of r.chapas) {
    assert.deepEqual(ch.contorno, c);
    // La huella exacta (la misma que usa el editor a mano), no w/h: en el
    // motor de forma real w/h ya vienen girados
    const cajas = ch.piezas.map((p) => {
      const k = huella(p, placa).caja;
      return caja({ x: k.minX, y: k.minY, w: k.maxX - k.minX, h: k.maxY - k.minY });
    });
    for (const q of cajas) {
      assert.ok(q.every((v) => dentroPoly(v, c)), 'pieza fuera del material');
      assert.ok(distanciaPolys(q, c) >= 10 - 1e-6, 'pieza más cerca del borde que el margen');
    }
    for (let a = 0; a < cajas.length; a++) {
      for (let b = a + 1; b < cajas.length; b++) assert.ok(distanciaPolys(cajas[a], cajas[b]) >= 5 - 0.01);
    }
  }
});

test('cotizar desde una L: varias piezas por unidad y se reserva lo que usa el anidado', () => {
  const ctxL = { ...CTX, retazos: [RET_L] };
  const shape = makeShape(rect(0, 0, 150, 100));
  const r = cotizarItem({ nombre: 'Placa', shape, materialId: 'acero-sae1010', espesor: 3, cantidad: 12, retazoId: 'L1' }, ctxL);
  assert.equal(r.retazo.id, 'L1');
  assert.equal(r.retazo.irregular, true);
  assert.equal(r.retazo.unidades, 1, '12 placas chicas salen de UNA unidad');
  assert.equal(r.costos.modoMaterial, 'Retazo del stock');
  assert.ok(r.nesting.retazoIrregular);
  assert.ok(r.nesting.layout[0].contorno);
  assert.deepEqual(asignacionesRetazoDeItems([{ retazoId: 'L1', cantidad: 12, _retazoUnidades: r.retazo.unidades }]), [{ retazoId: 'L1', cantidad: 1 }]);
  // Sin el dato (presupuesto viejo) se reserva una por pieza, que es lo seguro
  assert.deepEqual(asignacionesRetazoDeItems([{ retazoId: 'L1', cantidad: 3 }]), [{ retazoId: 'L1', cantidad: 3 }]);
});

test('si el lote no entra en el retazo se cotiza con la chapa de siempre y se dice', () => {
  const ctxL = { ...CTX, retazos: [RET_L] };
  const shape = makeShape(rect(0, 0, 150, 100));
  const r = cotizarItem({ nombre: 'Placa', shape, materialId: 'acero-sae1010', espesor: 3, cantidad: 200, retazoId: 'L1' }, ctxL);
  assert.equal(r.retazo, null);
  assert.match(r.retazoDescartado, /no entra/);
  assert.notEqual(r.costos.modoMaterial, 'Retazo del stock');
  const normal = cotizarItem({ nombre: 'Placa', shape, materialId: 'acero-sae1010', espesor: 3, cantidad: 200 }, CTX);
  assert.equal(r.precio.neto, normal.precio.neto);
  // Un retazo descartado no reserva nada
  assert.deepEqual(asignacionesRetazoDeItems([{ retazoId: 'L1', cantidad: 200, _retazoUnidades: 0 }]), []);
});

test('lo que vuelve al stock de una L es un rectángulo adentro del material', () => {
  const c = contornoDeRetazo(RET_L);
  const programa = { layout: [{ w: 1000, h: 800, contorno: c, alturaOcupada: 150, piezas: [] }] };
  const r = retazoSeguroDePrograma(programa, 0, {}, { separacion: 5 });
  assert.equal(r.util, true);
  // Encima de 155 mm, el ala izquierda (400 de ancho) llega hasta 800; el
  // ancho completo sólo hasta 300. El mayor es 1000 × 145 o 400 × 645.
  assert.ok(r.w <= 400 + 1e-6 || r.h <= 145 + 1e-6, `franja ${r.w}×${r.h} se sale de la L`);
  assert.ok(r.w * r.h > 0.2e6);
});

test('el DXF de la chapa dibuja el contorno del retazo, no su caja', () => {
  const placa = makeShape(rect(0, 0, 150, 100));
  const n = anidarEnRetazo([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 4, shape: placa }], normalizarRetazo(RET_L), { margen: 10, separacion: 5 });
  const dxf = generarDXFNesting(n.chapas[0], [{ id: 'p', shape: placa }]);
  const aux = dxf.split(/\r?\n/).filter((l, i, a) => l.trim() === 'AUXILIAR' && a[i - 2]?.trim() === 'LINE').length;
  assert.equal(aux, 6, 'una L son seis lados');
});

grupo('Retazo medido desde una foto');

const RF = await import('../src/core/retazo-foto.js');
const { margenExtraRetazo } = await import('../src/core/retazos.js');
// Cámara simulada: una homografía con perspectiva fuerte (la chapa en el piso,
// foto sacada parado y en diagonal). Lleva mm del plano a píxeles.
const CAM = [[2.7, 0.75, 1200], [-0.15, 1.65, 900], [0.00004, 0.00018, 1]];
const foto = (p) => RF.aplicarHomografia(CAM, p);
// Hoja A4 apoyada sobre el retazo, torcida 20° respecto de sus bordes
const a4 = (() => {
  const c = Math.cos(0.35), s = Math.sin(0.35);
  return [[0, 0], [297, 0], [297, 210], [0, 210]].map(([x, y]) => [300 + x * c - y * s, 150 + x * s + y * c]);
})();
// Una L de 1200×700 a la que le falta 500×300 arriba a la derecha
const L_MM = [[0, 0], [1200, 0], [1200, 400], [700, 400], [700, 700], [0, 700]];
const lados = (pts) => pts.map((p, i) => Math.hypot(pts[(i + 1) % pts.length][0] - p[0], pts[(i + 1) % pts.length][1] - p[1]));

test('la homografía lleva cada punto exactamente a su lugar', () => {
  const H = RF.homografia(a4.map(foto), [[0, 0], [297, 0], [297, 210], [0, 210]]);
  assert.ok(H);
  // Cualquier otro punto del plano vuelve a su posición: es la inversa de la cámara
  const H2 = RF.homografia(L_MM.slice(0, 4).map(foto), L_MM.slice(0, 4));
  for (const p of [[50, 60], [1100, 650], [600, 20]]) {
    const q = RF.aplicarHomografia(H2, foto(p));
    cerca(q[0], p[0], 1e-6); cerca(q[1], p[1], 1e-6);
  }
  assert.equal(RF.homografia([[0, 0], [1, 1], [2, 2], [3, 3]], [[0, 0], [1, 0], [1, 1], [0, 1]]), null, 'cuatro puntos en línea no definen nada');
});

test('una L fotografiada en perspectiva sale con sus medidas reales', () => {
  const r = RF.medirRetazoEnFoto({ referencia: a4.map(foto), refW: 297, refH: 210, vertices: L_MM.map(foto) });
  assert.deepEqual(r.errores, []);
  // Enderezada al lado más largo: la caja vuelve a ser 1200×700
  cerca(r.w, 1200, 0.15); cerca(r.h, 700, 0.15);
  cerca(r.areaMM2, 1200 * 700 - 500 * 300, 200);
  const l = lados(r.contorno).sort((a, b) => a - b);
  const e = lados(L_MM).sort((a, b) => a - b);
  l.forEach((v, i) => cerca(v, e[i], 0.2));
  // Sale como retazo válido, antihorario y con la misma área
  const ret = normalizarRetazo({ id: 'f', materialId: 'acero-sae1010', espesor: 2, contorno: r.contorno, medicion: { incertidumbreMM: r.incertidumbreMM } });
  cerca(areaRetazoMM2(ret), r.areaMM2, 1);
  assert.ok(r.incertidumbreMM > 0 && r.incertidumbreMM < 50, `incertidumbre ${r.incertidumbreMM}`);
});

test('la foto nunca inventa: sin medida, en desorden o con la referencia cruzada, no mide', () => {
  const base = { referencia: a4.map(foto), refW: 297, refH: 210, vertices: L_MM.map(foto) };
  assert.ok(RF.medirRetazoEnFoto({ ...base, refW: 0 }).errores.some((x) => /referencia/.test(x)));
  const cruzada = [base.referencia[0], base.referencia[2], base.referencia[1], base.referencia[3]];
  assert.ok(RF.medirRetazoEnFoto({ ...base, referencia: cruzada }).errores.length);
  const desorden = [...base.vertices];
  [desorden[1], desorden[3]] = [desorden[3], desorden[1]];
  assert.ok(RF.medirRetazoEnFoto({ ...base, vertices: desorden }).errores.some((x) => /cruza/.test(x)));
  assert.equal(RF.medirRetazoEnFoto({ ...base, vertices: desorden }).contorno, null);
});

test('referencia chica = más incertidumbre, y el nesting la suma al margen', () => {
  const ref = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => [300 + x, 150 + y]).map(foto);
  const grande = RF.medirRetazoEnFoto({ referencia: a4.map(foto), refW: 297, refH: 210, vertices: L_MM.map(foto) });
  const peor = RF.medirRetazoEnFoto({ referencia: ref(150, 100), refW: 150, refH: 100, vertices: L_MM.map(foto) });
  assert.deepEqual(peor.errores, []);
  assert.ok(peor.incertidumbreMM > grande.incertidumbreMM * 1.5, `${peor.incertidumbreMM} vs ${grande.incertidumbreMM}`);
  assert.ok(peor.avisos.some((a) => a.nivel === 'aviso' && /corrida/.test(a.msg)));
  // Una tarjeta de 60×40 para medir 1,2 m: la duda pasa el cuarto del lado corto y no se mide
  const inutil = RF.medirRetazoEnFoto({ referencia: ref(60, 40), refW: 60, refH: 40, vertices: L_MM.map(foto) });
  assert.equal(inutil.contorno, null);
  assert.ok(inutil.errores.some((x) => /no sirve/.test(x)));
  // La misma L con 40 mm de duda: una pieza que entra justa con 10 mm de margen ya no se ofrece
  const exacta = { id: 'e', materialId: 'acero-sae1010', espesor: 2, contorno: L_MM, cantidad: 1 };
  const dudosa = { ...exacta, id: 'd', medicion: { metodo: 'foto', incertidumbreMM: 40 } };
  assert.equal(margenExtraRetazo(normalizarRetazo(dudosa)), 40, 'la medición sobrevive a normalizar');
  const pieza = { materialId: 'acero-sae1010', espesor: 2, w: 650, h: 650 };
  assert.equal(candidatosRetazo([exacta], pieza, { margen: 10 }).length, 1);
  assert.equal(candidatosRetazo([dudosa], pieza, { margen: 10 }).length, 0);
  const placa = makeShape(rect(0, 0, 200, 150));
  const n = anidarEnRetazo([{ id: 'p', nombre: 'p', w: 200, h: 150, cantidad: 40, shape: placa }], normalizarRetazo(dudosa), { margen: 10, separacion: 5 });
  for (const p of n.chapas[0].piezas) {
    const k = huella(p, placa).caja;
    const q = caja({ x: k.minX, y: k.minY, w: k.maxX - k.minX, h: k.maxY - k.minY });
    assert.ok(distanciaPolys(q, L_MM) >= 50 - 1e-6, 'margen + incertidumbre');
  }
});

/* ================================================================== */

grupo('Revisión de los datos cargados');

const DATOS_OK = { config: DEFAULT_CONFIG, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA], materiales: DEFAULT_MATERIALS };

test('los valores de fábrica no disparan NINGÚN aviso', () => {
  const r = revisarDatos(DATOS_OK);
  assert.ok(r.ok, 'un aviso que salta siempre enseña a ignorar los avisos: ' +
    r.hallazgos.map((h) => `[${h.nivel}] ${h.donde}: ${h.msg}`).join(' | '));
});

test('detecta el caso real: un componente que se come el costo horario', () => {
  const rota = { ...DEFAULT_MACHINE, costo: { ...DEFAULT_MACHINE.costo, consumiblesHora: 150000 } };
  const r = revisarDatos({ ...DATOS_OK, maquinas: [rota, DEFAULT_PLEGADORA] });
  assert.equal(r.errores, 1);
  assert.ok(/consumibles/.test(r.hallazgos[0].msg));
  assert.ok(/Máquinas/.test(r.hallazgos[0].donde), 'tiene que decir dónde se arregla');
});

test('detecta una densidad que no es la de un metal', () => {
  const mats = DEFAULT_MATERIALS.map((m) => (m.id === 'acero-sae1010' ? { ...m, densidad: 785 } : m));
  const r = revisarDatos({ ...DATOS_OK, materiales: mats });
  assert.ok(r.hallazgos.some((h) => h.nivel === 'error' && /densidad/i.test(h.msg)));
});

test('detecta un material sin precio por kilo', () => {
  const mats = DEFAULT_MATERIALS.map((m) => (m.id === 'inox-304' ? { ...m, precioKg: 0 } : m));
  const r = revisarDatos({ ...DATOS_OK, materiales: mats });
  assert.ok(r.hallazgos.some((h) => h.nivel === 'error' && /precio por kilo/i.test(h.msg)));
});

test('detecta los dos mínimos contradictorios', () => {
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, minimoPorItem: 90000, minimoFacturacion: 60000 } };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  assert.ok(r.hallazgos.some((h) => /mínimo por ítem/i.test(h.msg)));
});

test('detecta el aire más caro que el nitrógeno, que es imposible', () => {
  // El aire lo genera el compresor del taller: no puede salir más que un gas
  // comprado. Es la única relación entre gases que se sostiene siempre.
  const cfg = {
    ...DEFAULT_CONFIG,
    produccion: { ...DEFAULT_CONFIG.produccion, gases: { O2: 4500, N2: 1400, AIRE: 2000 } },
  };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  assert.ok(r.hallazgos.some((h) => /aire comprimido figura más caro/i.test(h.msg)));
});

test('NO se queja de que el oxígeno salga más que el nitrógeno', () => {
  // Es lo normal: el O2 va en cilindros a 1-3 m³/h y el N2 se compra líquido
  // a granel para consumir 25-95. Avisar acá sería inventar una regla.
  const r = revisarDatos(DATOS_OK);
  assert.ok(!r.hallazgos.some((h) => /nitrógeno/i.test(h.msg)));
});

test('NO se queja del operario dominante en la plegadora', () => {
  // Una plegadora es barata y el trabajo es casi todo mano de obra: el 52 %
  // de operario es correcto, no un error de carga.
  const r = revisarDatos({ ...DATOS_OK, maquinas: [DEFAULT_PLEGADORA] });
  assert.ok(!r.hallazgos.some((h) => /operario/i.test(h.msg)));
});

test('detecta un aprovechamiento objetivo inalcanzable', () => {
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, aprovechamientoObjetivo: 0.9 } };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  assert.ok(r.hallazgos.some((h) => /aprovechamiento objetivo está en 90/.test(h.msg)),
    'con 90 % el sistema cobra siempre por área y el retazo no lo paga nadie');
});

test('el hallazgo del aprovechamiento trae el arreglo, no sólo el reto', () => {
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, aprovechamientoObjetivo: 0.9 } };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  const h = r.hallazgos.find((x) => /aprovechamiento objetivo está en 90/.test(x.msg));
  assert.equal(h.arreglo.destino, 'comercial');
  assert.equal(h.arreglo.campos.aprovechamientoObjetivo, APROVECHAMIENTO_REF);
  // El valor propuesto tiene que resolver lo que el propio chequeo detecta, o
  // aplicarlo dejaría el aviso en pantalla y el botón parecería roto.
  const despues = revisarDatos({
    ...DATOS_OK,
    config: { ...cfg, comercial: { ...cfg.comercial, ...h.arreglo.campos } },
  });
  assert.ok(!despues.hallazgos.some((x) => /aprovechamiento objetivo está en/.test(x.msg)),
    'aplicar el arreglo tiene que apagar el aviso que lo propuso');
});

test('el setup en cero propone los segundos de referencia', () => {
  const laser = { ...DEFAULT_MACHINE, tiempoSetupPrograma: 0, tiempoCargaChapa: 0 };
  const r = revisarDatos({ ...DATOS_OK, maquinas: [laser] });
  const h = r.hallazgos.find((x) => /Está en cero/.test(x.msg));
  assert.equal(h.arreglo.destino, 'maquina');
  assert.equal(h.arreglo.id, laser.id);
  assert.equal(h.arreglo.campos.tiempoSetupPrograma, SETUP_PROGRAMA_REF);
  assert.equal(h.arreglo.campos.tiempoCargaChapa, CARGA_CHAPA_REF);
});

test('el arreglo NO pisa el campo que sí tiene un valor cargado', () => {
  /* Es la regla que hace que el botón sea seguro. Si alguien cronometró la
     carga de chapa de SU taller en 45 s, ese número es un dato medido y la
     referencia de 90 s sería peor. Se propone únicamente lo que está vacío. */
  const laser = { ...DEFAULT_MACHINE, tiempoSetupPrograma: 0, tiempoCargaChapa: 45 };
  const r = revisarDatos({ ...DATOS_OK, maquinas: [laser] });
  const h = r.hallazgos.find((x) => /Está en cero/.test(x.msg));
  assert.equal(h.arreglo.campos.tiempoSetupPrograma, SETUP_PROGRAMA_REF);
  assert.ok(!('tiempoCargaChapa' in h.arreglo.campos),
    'los 45 s medidos no se reemplazan por la referencia');
});

test('el margen NO trae arreglo: es una decisión del dueño', () => {
  /* La frontera del mecanismo. Los segundos que tarda subir una chapa son
     física; cuánto quiere ganar el taller no lo puede proponer el sistema, ni
     siquiera cuando el número parece un error de tipeo. */
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, margen: 1500 } };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  const h = r.hallazgos.find((x) => /margen de 1500/.test(x.msg));
  assert.ok(h, 'igual tiene que avisar');
  assert.ok(!h.arreglo, 'pero sin proponer un número');
});

test('los datos de fábrica no proponen ningún arreglo', () => {
  // Si la configuración correcta ofreciera correcciones, el botón enseñaría a
  // aplicar cambios sin leerlos.
  const r = revisarDatos(DATOS_OK);
  assert.ok(!r.hallazgos.some((h) => h.arreglo), 'nada que arreglar en lo que ya está bien');
});

test('detecta la puesta a punto en cero, que regala todos los trabajos chicos', () => {
  const sinSetup = { ...DEFAULT_MACHINE, tiempoSetupPrograma: 0, tiempoCargaChapa: 0 };
  const r = revisarDatos({ ...DATOS_OK, maquinas: [sinSetup, DEFAULT_PLEGADORA] });
  const h = r.hallazgos.find((x) => /en cero/.test(x.msg));
  assert.ok(h, 'nadie prepara un programa en cero segundos');
  assert.equal(h.nivel, 'error');
  assert.ok(/180 s/.test(h.msg), 'tiene que decir con qué valores arrancar');
});

test('detecta un mínimo por ítem que no cubre la puesta a punto', () => {
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, minimoPorItem: 2000 } };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  assert.ok(r.hallazgos.some((h) => /no cubre ni la puesta a punto/.test(h.msg)));
});

test('detecta el galvanizado más barato que el acero al carbono', () => {
  const mats = DEFAULT_MATERIALS.map((m) => (m.id === 'galvanizado' ? { ...m, precioKg: 3400 } : m));
  const r = revisarDatos({ ...DATOS_OK, materiales: mats });
  assert.ok(r.hallazgos.some((h) => /zincado/.test(h.msg)), 'es la misma chapa más el zincado');
});

test('NO se queja del F-24 al mismo precio que el laminado en frío', () => {
  // En teoría el caliente sale menos, pero comprando poco volumen pueden
  // salir iguales. Avisar de algo que puede ser correcto enseña a ignorar.
  const mats = DEFAULT_MATERIALS.map((m) => (m.id === 'acero-f24' ? { ...m, precioKg: 3800 } : m));
  const r = revisarDatos({ ...DATOS_OK, materiales: mats });
  assert.ok(!r.hallazgos.some((h) => /F-24|f24/i.test(h.msg)));
});

test('detecta el margen en cero, que sería vender al costo', () => {
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, margen: 0 } };
  const r = revisarDatos({ ...DATOS_OK, config: cfg });
  assert.ok(r.hallazgos.some((h) => h.nivel === 'error' && /margen/i.test(h.msg)));
});

test('los errores se listan antes que los avisos', () => {
  const rota = { ...DEFAULT_MACHINE, costo: { ...DEFAULT_MACHINE.costo, consumiblesHora: 150000 } };
  const cfg = { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, minimoPorItem: 90000, minimoFacturacion: 60000 } };
  const r = revisarDatos({ config: cfg, maquinas: [rota], materiales: DEFAULT_MATERIALS });
  assert.ok(r.errores >= 1 && r.avisos >= 1);
  assert.equal(r.hallazgos[0].nivel, 'error', 'lo que rompe va primero');
});

/* ================================================================== */

grupo('Piezas de varias partes (carteles, juegos, DXF de cliente)');

test('con una sola parte no se complica: es una pieza normal', () => {
  const sh = makeShapeMulti([{ outer: rect(0, 0, 100, 50), holes: [] }]);
  assert.ok(!sh.partes, 'con una sola parte no hace falta la lista');
  assert.ok(!esMultiParte(sh));
  cerca(shapeArea(sh), 100 * 50, 1e-6);
  assert.equal(partesDe(sh).length, 1);
});

test('el área, el corte y las perforaciones suman TODAS las partes', () => {
  const sh = makeShapeMulti([
    { outer: rect(0, 0, 100, 50), holes: [circle(50, 25, 10)] },
    { outer: rect(200, 0, 60, 40), holes: [] },
  ]);
  assert.ok(esMultiParte(sh));
  cerca(shapeArea(sh), 100 * 50 + 60 * 40 - Math.PI * 100, 1e-3, 'área neta');
  cerca(shapeCutLength(sh), 2 * (100 + 50) + 2 * Math.PI * 10 + 2 * (60 + 40), 1e-3, 'longitud de corte');
  // Un piercing por contorno cerrado: 2 exteriores + 1 agujero
  assert.equal(shapePiercings(sh), 3);
});

test('la caja envolvente cubre todas las partes, no sólo la más grande', () => {
  const sh = makeShapeMulti([
    { outer: rect(0, 0, 100, 50), holes: [] },
    { outer: rect(200, 0, 60, 40), holes: [] },
  ]);
  const b = shapeBBox(sh);
  cerca(b.minX, 0, 1e-6);
  cerca(b.maxX, 260, 1e-6);
  cerca(b.w, 260, 1e-6, 'si diera 100 estaría midiendo sólo una parte');
});

test('el recorrido de corte pasa por los contornos de todas las partes', () => {
  const sh = makeShapeMulti([
    { outer: rect(0, 0, 100, 50), holes: [circle(50, 25, 8)] },
    { outer: rect(200, 0, 60, 40), holes: [] },
  ]);
  const { orden } = recorridoRapido(sh);
  assert.equal(orden.length, 3, 'dos exteriores y un agujero');
  // El agujero de una parte va antes que su propio contorno, o la pieza se
  // suelta antes de terminar de cortarla
  assert.ok(orden.indexOf(sh.partes[0].holes[0]) < orden.indexOf(sh.partes[0].outer));
});

test('un DXF con dos contornos sueltos se importa como UNA pieza de dos partes', () => {
  const dxf = generarDXF([
    { shape: makeShape(rect(0, 0, 100, 50)) },
    { shape: makeShape(rect(0, 0, 60, 40)), dx: 200 },
  ]);
  const r = leerDXF(dxf);
  assert.ok(r.conjunto, 'tiene que venir el dibujo completo como una pieza');
  assert.equal(r.conjunto.partes.length, 2, 'las dos partes, con sus posiciones');
  cerca(shapeArea(r.conjunto), 100 * 50 + 60 * 40, 1, 'el área es la de las dos');
  // Y las piezas sueltas siguen disponibles por si de verdad son independientes
  assert.equal(r.piezas.length, 2);
});

test('un DXF con recuadro y contenido sigue siendo una pieza con agujeros', () => {
  const dxf = generarDXF([
    { shape: makeShape(rect(0, 0, 300, 200), [circle(80, 100, 20), circle(220, 100, 20)]) },
  ]);
  const r = leerDXF(dxf);
  assert.equal(r.piezas.length, 1, 'el recuadro con contenido es UNA pieza');
  assert.equal(r.piezas[0].holes.length, 2);
  assert.ok(!esMultiParte(r.conjunto), 'no hay varias partes acá');
});

test('una pieza de varias partes se anida por su rectángulo, sin prometer encastre', () => {
  // Dos cuadrados de 100 separados 200: el hueco del medio NO se puede usar
  // para meter otra pieza, porque las partes viajan juntas.
  const sh = makeShapeMulti([
    { outer: rect(0, 0, 100, 100), holes: [] },
    { outer: rect(300, 0, 100, 100), holes: [] },
  ]);
  const b = shapeBBox(sh);
  cerca(b.w, 400, 1e-6);
  const r = nest([{ id: 'm', w: b.w, h: b.h, cantidad: 8, shape: sh }], { w: 1000, h: 300 }, { separacion: 5, margen: 10 });
  // Por rectángulo entran 6 por chapa (2 × 3): 8 necesitan dos chapas.
  // Si anidara por el contorno de una sola parte, entrarían todas en una.
  assert.ok(r.cantidadChapas >= 2, `entraron todas en ${r.cantidadChapas} chapa(s): está prometiendo un encastre falso`);
});

test('el DXF de salida escribe los contornos de todas las partes', () => {
  const sh = makeShapeMulti([
    { outer: rect(0, 0, 100, 50), holes: [] },
    { outer: rect(200, 0, 60, 40), holes: [] },
  ]);
  const dxf = generarDXF([{ shape: sh }]);
  const releido = leerDXF(dxf);
  assert.equal(releido.piezas.length, 2, 'las dos partes tienen que llegar al CAM');
  cerca(shapeArea(releido.conjunto), shapeArea(sh), 1, 'y con la misma área');
});

/* ================================================================== */

grupo('Nesting por presupuesto');

/* El caso del ROADMAP 1.1, que es el que motivó todo esto: tres placas
   distintas del mismo material y espesor. La máquina las corta en UNA chapa
   con UN programa; el sistema reportaba tres de cada cosa. */
const TRES_PLACAS = [
  { nombre: 'A', shape: makeShape(rect(0, 0, 600, 400)), materialId: 'acero-sae1010', espesor: 3, cantidad: 4 },
  { nombre: 'B', shape: makeShape(rect(0, 0, 500, 300)), materialId: 'acero-sae1010', espesor: 3, cantidad: 4 },
  { nombre: 'C', shape: makeShape(rect(0, 0, 400, 250)), materialId: 'acero-sae1010', espesor: 3, cantidad: 4 },
];

test('tres piezas del mismo material y espesor comparten una sola chapa', () => {
  const r = cotizarPresupuesto({ items: TRES_PLACAS }, CTX);
  assert.equal(r.resumen.chapasTotal, 1, 'tienen que entrar en una chapa, no en tres');
  for (const it of r.items) assert.ok(it.nesting.compartido, `${it.nombre} debería compartir chapa`);
  assert.equal(r.items[0].nesting.itemsEnGrupo, 3);
});

test('el setup se cobra una vez, no una por ítem', () => {
  const r = cotizarPresupuesto({ items: TRES_PLACAS }, CTX);
  const setup = r.items.reduce((a, i) => a + i.corte.tSetup, 0);
  cerca(setup, DEFAULT_MACHINE.tiempoSetupPrograma, 1e-6, 'un programa, un setup');
});

test('las partes de chapa de cada ítem suman las chapas del grupo', () => {
  const r = cotizarPresupuesto({ items: TRES_PLACAS }, CTX);
  const suma = r.items.reduce((a, i) => a + i.nesting.chapas, 0);
  cerca(suma, r.items[0].nesting.chapasGrupo, 1e-9, 'el prorrateo no puede perder ni inventar chapa');
});

test('el área prorrateada suma exactamente el área anidada del grupo', () => {
  const plan = planificarNesting(TRES_PLACAS, { ...CTX, estructura: undefined });
  const areas = [...plan.values()].map((p) => p.areaConsumida);
  const fracciones = [...plan.values()].map((p) => p.fraccion);
  cerca(fracciones.reduce((a, b) => a + b, 0), 1, 1e-9, 'las fracciones tienen que sumar 1');
  assert.ok(areas.every((a) => a > 0), 'ningún ítem puede quedar con área cero');
});

test('agrupar baja el costo, nunca lo sube', () => {
  const r = cotizarPresupuesto({ items: TRES_PLACAS }, CTX);
  // Lo mismo cotizado de a uno, que es como se hacía antes
  const suelto = TRES_PLACAS.reduce((a, it) => a + cotizarItem(it, CTX).costos.total, 0);
  assert.ok(r.resumen.costo < suelto, `agrupado ${r.resumen.costo.toFixed(0)} debe ser menor que suelto ${suelto.toFixed(0)}`);
  // El ahorro viene del setup y la carga de chapa, no del material
  assert.ok(r.resumen.costo > suelto * 0.9, 'un ahorro mayor al 10 % sería sospechoso: revisar');
});

test('materiales distintos NO comparten chapa', () => {
  const items = [
    { nombre: 'A', shape: makeShape(rect(0, 0, 300, 200)), materialId: 'acero-sae1010', espesor: 2, cantidad: 2 },
    { nombre: 'B', shape: makeShape(rect(0, 0, 300, 200)), materialId: 'inox-304', espesor: 2, cantidad: 2 },
  ];
  const r = cotizarPresupuesto({ items }, CTX);
  for (const it of r.items) assert.ok(!it.nesting.compartido, `${it.nombre} no puede compartir chapa con otro material`);
  assert.equal(r.resumen.chapasTotal, 2);
});

test('espesores distintos NO comparten chapa', () => {
  const sh = makeShape(rect(0, 0, 300, 200));
  const items = [
    { nombre: 'A', shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 2 },
    { nombre: 'B', shape: sh, materialId: 'acero-sae1010', espesor: 5, cantidad: 2 },
  ];
  const r = cotizarPresupuesto({ items }, CTX);
  for (const it of r.items) assert.ok(!it.nesting.compartido, 'dos espesores no salen de la misma chapa');
});

test('gases distintos NO comparten chapa (es otro programa y otra boquilla)', () => {
  const disponibles = gasesDisponibles(acero, 3).map((g) => g.id);
  if (disponibles.length < 2) return; // el material no da para probarlo
  const sh = makeShape(rect(0, 0, 300, 200));
  const items = [
    { nombre: 'A', shape: sh, materialId: 'acero-sae1010', espesor: 3, cantidad: 2, gas: disponibles[0] },
    { nombre: 'B', shape: sh, materialId: 'acero-sae1010', espesor: 3, cantidad: 2, gas: disponibles[1] },
  ];
  const r = cotizarPresupuesto({ items }, CTX);
  for (const it of r.items) assert.ok(!it.nesting.compartido, 'distinto gas es distinto programa');
});

test('un ítem solo se cotiza igual que antes del cambio', () => {
  const it = TRES_PLACAS[0];
  const solo = cotizarItem(it, CTX);
  const enPresupuesto = cotizarPresupuesto({ items: [it] }, CTX).items[0];
  cerca(enPresupuesto.costos.total, solo.costos.total, 1e-9, 'no debe cambiar nada con un solo ítem');
  cerca(enPresupuesto.precio.neto, solo.precio.neto, 1e-9);
  assert.equal(enPresupuesto.nesting.chapas, solo.nesting.chapas);
  assert.ok(!enPresupuesto.nesting.compartido);
});

test('dice cuántas piezas más entran en la chapa sin costo de material', () => {
  const piezas = [
    { id: 'a', nombre: 'A', w: 600, h: 400, cantidad: 4, shape: makeShape(rect(0, 0, 600, 400)) },
    { id: 'b', nombre: 'B', w: 400, h: 250, cantidad: 4, shape: makeShape(rect(0, 0, 400, 250)) },
  ];
  const chapa = { w: 2440, h: 1220 };
  const opts = { separacion: DEFAULT_CONFIG.produccion.separacionPiezas, margen: DEFAULT_CONFIG.produccion.margenChapa };
  const base = nest(piezas, chapa, opts);
  const relleno = rellenoSinCosto(piezas, chapa, opts);

  assert.ok(relleno.length > 0, 'en una chapa a medio usar tiene que entrar algo más');
  // La pieza chica tiene que admitir al menos tantas extra como la grande
  const a = relleno.find((x) => x.id === 'a');
  const b = relleno.find((x) => x.id === 'b');
  if (a && b) assert.ok(b.extra >= a.extra, 'deberían entrar más piezas chicas que grandes');

  // Y lo que promete tiene que ser verdad: agregar esas piezas no suma chapa
  for (const s of relleno) {
    const con = nest(
      piezas.map((p) => (p.id === s.id ? { ...p, cantidad: p.cantidad + s.extra } : p)),
      chapa,
      opts
    );
    assert.equal(con.cantidadChapas, base.cantidadChapas, `${s.nombre}: +${s.extra} no debe agregar chapa`);
  }
});

test('si la chapa ya está llena no promete piezas extra', () => {
  const piezas = [{ id: 'a', nombre: 'A', w: 1200, h: 600, cantidad: 6, shape: makeShape(rect(0, 0, 1200, 600)) }];
  const chapa = { w: 2440, h: 1220 };
  const opts = { separacion: 5, margen: 10 };
  const relleno = rellenoSinCosto(piezas, chapa, opts);
  const base = nest(piezas, chapa, opts);
  for (const s of relleno) {
    const con = nest([{ ...piezas[0], cantidad: 6 + s.extra }], chapa, opts);
    assert.equal(con.cantidadChapas, base.cantidadChapas, 'no puede prometer lo que no entra');
  }
});

test('una pieza que no entra en la chapa no rompe el grupo', () => {
  const items = [
    { nombre: 'chica', shape: makeShape(rect(0, 0, 300, 200)), materialId: 'acero-sae1010', espesor: 2, cantidad: 2 },
    { nombre: 'gigante', shape: makeShape(rect(0, 0, 9000, 4000)), materialId: 'acero-sae1010', espesor: 2, cantidad: 1 },
  ];
  const r = cotizarPresupuesto({ items }, CTX);
  const gigante = r.items.find((i) => i.nombre === 'gigante');
  assert.ok(gigante.nesting.error, 'la pieza gigante tiene que seguir avisando que no entra');
  assert.ok(r.resumen.chapasTotal >= 1);
});

/* ================================================================== */

grupo('Gases de asistencia (3 kW)');

test('cada material declara sus gases con límite de espesor coherente', () => {
  for (const m of DEFAULT_MATERIALS) {
    assert.ok(Object.keys(m.procesos || {}).length > 0, `${m.id} no tiene procesos`);
    for (const [g, p] of Object.entries(m.procesos)) {
      assert.ok(GASES[g], `${m.id}: gas desconocido ${g}`);
      assert.ok(p.maxEspesor > 0, `${m.id}/${g} sin maxEspesor`);
      const maxTabla = Math.max(...Object.keys(p.speeds).map(Number));
      cerca(maxTabla, p.maxEspesor, p.maxEspesor * 0.35, `${m.id}/${g}: la tabla llega a ${maxTabla} y declara ${p.maxEspesor}`);
    }
    assert.ok(m.espesores.every((e) => e <= espesorMaximo(m) + 1e-9),
      `${m.id}: hay espesores en venta que no se pueden cortar a 3 kW`);
  }
});

test('la velocidad cae siempre al aumentar el espesor', () => {
  for (const m of DEFAULT_MATERIALS) {
    for (const [g, p] of Object.entries(m.procesos)) {
      const esp = Object.keys(p.speeds).map(Number).sort((a, b) => a - b);
      for (let i = 1; i < esp.length; i++) {
        assert.ok(p.speeds[esp[i]] < p.speeds[esp[i - 1]],
          `${m.id}/${g}: ${esp[i]} mm no es más lento que ${esp[i - 1]} mm`);
      }
    }
  }
});

test('con nitrógeno el acero fino corta más rápido que con oxígeno', () => {
  const vO2 = cuttingSpeed(acero, 2, 3, 'O2');
  const vN2 = cuttingSpeed(acero, 2, 3, 'N2');
  assert.ok(vN2 > vO2, 'en 2 mm el N2 a alta presión es más rápido');
});

test('con oxígeno el acero grueso corta más rápido que con nitrógeno', () => {
  const vO2 = cuttingSpeed(acero, 6, 3, 'O2');
  const vN2 = cuttingSpeed(acero, 6, 3, 'N2');
  assert.ok(vO2 > vN2, 'en 6 mm el aporte térmico del O2 gana');
});

test('el nitrógeno consume muchísimo más caudal que el oxígeno', () => {
  const fO2 = gasFlow(acero, 3, 'O2');
  const fN2 = gasFlow(acero, 3, 'N2');
  assert.ok(fN2 > fO2 * 20, `N2 ${fN2} m³/h vs O2 ${fO2} m³/h: la diferencia debe ser de un orden de magnitud`);
});

test('cortar inoxidable con aire sale muchísimo más barato que con nitrógeno', () => {
  const comp = compararGases(inox, 3, 3, DEFAULT_CONFIG.produccion.gases, 10000);
  const aire = comp.find((c) => c.gas === 'AIRE');
  const n2 = comp.find((c) => c.gas === 'N2');
  assert.ok(aire && n2);
  assert.ok(aire.costoGas < n2.costoGas / 5,
    `aire ${aire.costoGas.toFixed(0)} vs N2 ${n2.costoGas.toFixed(0)}: el ahorro debería ser grande`);
  assert.equal(comp[0].gas, 'AIRE', 'la comparativa debe venir ordenada de más barato a más caro');
});

test('el gas recomendado respeta el límite de espesor', () => {
  // El acero al carbono a 8 mm ya no se puede con N2 (máximo 6): debe caer a O2
  assert.equal(gasRecomendado(acero, 8), 'O2');
  assert.equal(gasRecomendado(inox, 3), 'N2');
  assert.ok(gasesDisponibles(acero, 12).every((g) => g.id === 'O2'));
});

test('la boquilla crece con el espesor', () => {
  assert.ok(boquilla(inox, 8, 'N2') > boquilla(inox, 1, 'N2'));
});

test('el costo del gas aparece en la cotización y pesa en inoxidable', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const conN2 = cotizarItem({ shape: sh, materialId: 'inox-304', espesor: 3, cantidad: 20, gas: 'N2' }, CTX);
  const conAire = cotizarItem({ shape: sh, materialId: 'inox-304', espesor: 3, cantidad: 20, gas: 'AIRE' }, CTX);
  assert.ok(conN2.costos.gas > conAire.costos.gas * 3, 'el N2 tiene que costar bastante más que el aire');
  assert.equal(conN2.corte.gasTipo, 'N2');
  assert.ok(conN2.alternativasGas.length >= 2, 'debe ofrecer las alternativas de gas');
});

/* ================================================================== */
grupo('Costos reales (La Rioja)');

test('el cuadro tarifario de EDELAR tiene la categoría del taller', () => {
  const t = TARIFAS_EDELAR.categorias.find((c) => c.id === 'T2-BT1');
  assert.ok(t, 'falta T2-BT1');
  cerca(t.cargoPotenciaKWMes, 9296.43, 0.01);
  cerca(t.energiaResto, 106.4609, 0.0001);
  assert.ok(t.energiaValle < t.energiaResto, 'el valle tiene que ser más barato');
});

test('la potencia contratada pesa más que la energía consumida', () => {
  const e = calcularEstructura(DEFAULT_ESTRUCTURA);
  const potencia = e.items.find((i) => i.id === 'potencia');
  assert.ok(potencia, 'falta el ítem de potencia contratada');
  // 14 kW de consumo × $106,46 = ~$1.490/h de energía variable
  const energiaVariableHora = DEFAULT_MACHINE.costo.consumoKW * DEFAULT_MACHINE.costo.costoKWh;
  assert.ok(potencia.porHora > energiaVariableHora,
    `el cargo por potencia (${potencia.porHora.toFixed(0)} $/h) debería superar a la energía variable (${energiaVariableHora.toFixed(0)} $/h)`);
});

test('si el taller trabaja menos horas, el costo por hora sube', () => {
  const ocupado = calcularEstructura({ ...DEFAULT_ESTRUCTURA, ocupacionProductiva: 85 });
  const flojo = calcularEstructura({ ...DEFAULT_ESTRUCTURA, ocupacionProductiva: 40 });
  assert.ok(flojo.porHora > ocupado.porHora * 1.8, 'la estructura se reparte entre menos horas');
  cerca(ocupado.totalMes, flojo.totalMes, 1e-6, 'el gasto fijo del mes no cambia');
});

test('el costo real del operario casi duplica el básico de convenio', () => {
  const cnc = UOM_RAMA17.categorias.find((c) => c.id === 'operador-cnc');
  const c = costoHoraOperario(cnc.basicoHora, CARGAS_LABORALES);
  assert.ok(c.multiplicador > 1.6 && c.multiplicador < 2.2,
    `multiplicador fuera de rango: ${c.multiplicador.toFixed(2)}`);
  cerca(c.total, DEFAULT_MACHINE.costo.operarioHora, DEFAULT_MACHINE.costo.operarioHora * 0.05,
    'el valor cargado en la máquina debe coincidir con el cálculo de convenio');
});

test('el punto de equilibrio es coherente con la estructura', () => {
  const est = calcularEstructura(DEFAULT_ESTRUCTURA);
  const pe = puntoEquilibrio(est, 45);
  assert.ok(pe.facturacionNecesaria > est.totalMes, 'hay que facturar más que el gasto fijo');
  assert.ok(pe.porDiaHabil > 0);
});

test('el generador de nitrógeno conviene con consumo alto y no con consumo bajo', () => {
  const mucho = evaluarGeneradorN2({ consumoM3Mes: 4000, precioM3Actual: 1400 });
  const poco = evaluarGeneradorN2({ consumoM3Mes: 100, precioM3Actual: 1400 });
  assert.ok(mucho.conviene, 'con 4.000 m³/mes tiene que convenir');
  assert.ok(!poco.conviene, 'con 100 m³/mes no tiene que convenir');
  assert.ok(mucho.mesesRepago < poco.mesesRepago);
});

test('ingresos brutos se refleja en el precio', () => {
  const sh = makeShape(rect(0, 0, 300, 200));
  const base = { shape: sh, materialId: 'acero-sae1010', espesor: 3, cantidad: 20 };
  const con = cotizarItem(base, CTX);
  const sin = cotizarItem(base, {
    ...CTX,
    config: { ...DEFAULT_CONFIG, comercial: { ...DEFAULT_CONFIG.comercial, aplicarIIBB: false } },
  });
  assert.ok(con.precio.iibb > 0, 'debe calcular IIBB');
  assert.equal(sin.precio.iibb, 0);
  assert.ok(con.precio.neto >= sin.precio.neto);
});

/* ================================================================== */
grupo('Nesting de forma real');

test('el anidado por forma real coloca todas las piezas y no se sale de la chapa', () => {
  const triangulo = makeShape(polyline([[0, 0], [200, 0], [100, 170]], true));
  const r = nest(
    [{ id: 't', nombre: 'Triángulo', w: 200, h: 170, cantidad: 24, shape: triangulo, areaReal: 200 * 170 / 2 }],
    { w: 3000, h: 1500 },
    { margen: 10, separacion: 5, formaReal: true }
  );
  assert.equal(r.metodo, 'forma real');
  assert.equal(r.piezasColocadas, 24);
  for (const ch of r.chapas) {
    for (const p of ch.piezas) {
      assert.ok(p.x >= 10 - 1e-6 && p.y >= 10 - 1e-6, `pieza fuera del margen: ${p.x},${p.y}`);
      assert.ok(p.x + p.w <= ch.w + 1e-6, 'se pasa a lo ancho');
      assert.ok(p.y + p.h <= ch.h + 1e-6, 'se pasa a lo alto');
    }
  }
});

test('los triángulos se encastran: la forma real gana material sobre el rectángulo', () => {
  const triangulo = makeShape(polyline([[0, 0], [240, 0], [120, 200]], true));
  const items = [{ id: 't', nombre: 'Triángulo', w: 240, h: 200, cantidad: 40, shape: triangulo, areaReal: 240 * 200 / 2 }];
  const c = compararMetodos(items, { w: 3000, h: 1500 }, { margen: 10, separacion: 5 });
  assert.ok(c.formaReal.chapas <= c.rectangular.chapas,
    `forma real usó ${c.formaReal.chapas} chapas y el rectangular ${c.rectangular.chapas}`);
  console.log(`      → rectangular: ${c.rectangular.chapas} chapa(s) · forma real: ${c.formaReal.chapas} chapa(s)`);
});

test('las piezas del layout traen su polígono real para dibujarlas', () => {
  const disco = makeShape(circle(50, 50, 50));
  const r = nest([{ id: 'd', w: 100, h: 100, cantidad: 12, shape: disco, areaReal: Math.PI * 2500 }],
    { w: 1000, h: 800 }, { formaReal: true });
  const p = r.chapas[0].piezas[0];
  assert.ok(Array.isArray(p.poly) && p.poly.length > 8, 'debe traer el contorno en coordenadas de chapa');
  const dentro = p.poly.every(([x, y]) => x >= 0 && y >= 0 && x <= 1000 && y <= 800);
  assert.ok(dentro, 'el polígono dibujado tiene que caer dentro de la chapa');
});

test('sin geometría cae al motor rectangular sin romperse', () => {
  const r = nest([{ id: 'a', w: 200, h: 100, cantidad: 10 }], { w: 3000, h: 1500 }, { formaReal: true });
  assert.equal(r.metodo, 'rectangular');
  assert.equal(r.piezasColocadas, 10);
});

/* ================================================================== */
grupo('Diseñador de plegado');

const {
  perfilNuevo, calcularPerfil, PLANTILLAS, desdePlantilla,
  agregarTramo, quitarTramo, invertirPliegue, secuenciaSugerida,
  optimizarSecuencia,
} = await import('../src/core/perfil-plegado.js');

const PLEG = DEFAULT_PLEGADORA;

test('el desarrollo es la suma de cotas menos las deducciones', () => {
  const p = { ...perfilNuevo(), tramos: [40, 100, 40], espesor: 2, ancho: 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'arriba' }] };
  const r = calcularPerfil(p, acero, PLEG);
  cerca(r.sumaCotas, 180, 1e-9);
  cerca(r.desarrollo, r.sumaCotas - r.sumaBD, 1e-9);
  assert.ok(r.desarrollo < r.sumaCotas, 'el desarrollo siempre es menor que la suma de cotas');
  assert.equal(r.pliegues.length, 2);
});

test('una chapa sin pliegues no tiene deducción', () => {
  const p = { ...perfilNuevo(), tramos: [200], angulos: [], espesor: 2, ancho: 500 };
  const r = calcularPerfil(p, acero, PLEG);
  cerca(r.desarrollo, 200, 1e-9);
  cerca(r.sumaBD, 0, 1e-9);
  assert.equal(r.lineas.length, 0);
});

test('las líneas de plegado caen dentro del desarrollo y en orden', () => {
  const r = calcularPerfil(desdePlantilla('omega', { espesor: 2, ancho: 500 }), acero, PLEG);
  assert.equal(r.lineas.length, r.pliegues.length);
  let anterior = 0;
  for (const l of r.lineas) {
    assert.ok(l.x > anterior, `las líneas tienen que ir creciendo, ${l.x} vino después de ${anterior}`);
    assert.ok(l.x < r.desarrollo, `la línea en ${l.x} cae fuera del desarrollo de ${r.desarrollo}`);
    anterior = l.x;
  }
});

test('el desarrollo generado es una pieza cortable con sus pliegues', () => {
  const r = calcularPerfil(desdePlantilla('u', { espesor: 2, ancho: 500 }), acero, PLEG);
  const b = shapeBBox(r.shape);
  cerca(b.w, r.desarrollo, 0.01);
  cerca(b.h, r.ancho, 0.01);
  assert.equal(r.shape.pliegues.length, r.pliegues.length);
});

test('a más espesor, más deducción', () => {
  const base = { ...perfilNuevo(), tramos: [50, 100, 50], ancho: 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'arriba' }] };
  const fino = calcularPerfil({ ...base, espesor: 1 }, acero, PLEG);
  const grueso = calcularPerfil({ ...base, espesor: 4 }, acero, PLEG);
  assert.ok(grueso.sumaBD > fino.sumaBD, 'la chapa gruesa consume más material en el pliegue');
  assert.ok(grueso.desarrollo < fino.desarrollo);
});

test('el sentido del pliegue cambia la forma pero no el desarrollo', () => {
  const u = desdePlantilla('u', { espesor: 2, ancho: 500 });
  const z = invertirPliegue(u, 1);
  const ru = calcularPerfil(u, acero, PLEG);
  const rz = calcularPerfil(z, acero, PLEG);
  cerca(rz.desarrollo, ru.desarrollo, 1e-9, 'plegar para el otro lado no cambia cuánta chapa hace falta');
  // En una U las dos alas vuelven sobre el mismo lado, así que la sección es
  // angosta; en una Z una se va para cada lado y la sección se ensancha.
  // La altura, que la fija el alma, no cambia.
  cerca(rz.seccion.bbox.h, ru.seccion.bbox.h, 0.01, 'el alma es la misma, la altura no cambia');
  assert.ok(rz.seccion.bbox.w > ru.seccion.bbox.w * 1.5,
    `la Z tiene que ser más ancha que la U: ${ru.seccion.bbox.w.toFixed(1)} contra ${rz.seccion.bbox.w.toFixed(1)}`);
});

test('avisa cuando el ala es menor que el mínimo plegable', () => {
  const p = { ...perfilNuevo(), tramos: [5, 100, 50], espesor: 3, ancho: 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'arriba' }] };
  const r = calcularPerfil(p, acero, PLEG);
  const err = r.avisos.filter((a) => a.nivel === 'error');
  assert.ok(err.some((a) => /ala/i.test(a.msg)), 'un ala de 5 mm en 3 mm de chapa no se puede plegar');
});

test('avisa cuando la pieza no entra en la plegadora', () => {
  const p = { ...perfilNuevo(), tramos: [50, 100, 50], espesor: 2, ancho: PLEG.largoUtil + 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'arriba' }] };
  const r = calcularPerfil(p, acero, PLEG);
  assert.ok(r.avisos.some((a) => a.nivel === 'error' && /largo útil/i.test(a.msg)));
});

test('detecta tramos que se cruzan al plegar', () => {
  // Dos alas paralelas NO chocan por más juntas que estén: la que choca es la
  // pieza sobrecerrada, donde los pliegues pasan de 90° y las alas convergen.
  const paralelas = { ...perfilNuevo(), tramos: [80, 12, 80], espesor: 2, ancho: 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'arriba' }] };
  assert.equal(calcularPerfil(paralelas, acero, PLEG).seccion.colisiones.length, 0,
    'dos alas paralelas a 12 mm no se tocan, no hay que avisar de más');

  const cerrada = { ...perfilNuevo(), tramos: [90, 30, 90], espesor: 2, ancho: 500,
    angulos: [{ grados: 150, sentido: 'arriba' }, { grados: 150, sentido: 'arriba' }] };
  const r = calcularPerfil(cerrada, acero, PLEG);
  assert.ok(r.seccion.colisiones.length > 0, 'con pliegues de 150° las alas se cruzan');
  assert.ok(r.avisos.some((a) => a.nivel === 'error' && /se cruzan/i.test(a.msg)));
});

test('todas las plantillas se pliegan sin error en 1,5 y 2 mm', () => {
  for (const esp of [1.5, 2]) {
    for (const pl of PLANTILLAS) {
      const r = calcularPerfil(desdePlantilla(pl.id, { espesor: esp, ancho: 500 }), acero, PLEG);
      const err = r.avisos.filter((a) => a.nivel === 'error');
      assert.equal(err.length, 0,
        `la plantilla "${pl.nombre}" da error en ${esp} mm: ${err.map((e) => e.msg).join(' / ')}`);
      assert.ok(r.desarrollo > 0);
    }
  }
});

test('la secuencia sugerida cubre todos los pliegues una sola vez', () => {
  const r = calcularPerfil(desdePlantilla('omega', { espesor: 2, ancho: 500 }), acero, PLEG);
  assert.equal(r.secuencia.length, r.pliegues.length);
  const vistos = new Set(r.secuencia.map((s) => s.pliegue));
  assert.equal(vistos.size, r.pliegues.length, 'no puede repetir ni saltear un pliegue');
  assert.equal(r.secuencia[0].paso, 1);
});

test('la secuencia empieza por el lado que menos sobresale', () => {
  // Tramos muy desparejos: el ala corta tiene que plegarse primero
  const s = secuenciaSugerida([20, 300, 400], [{ indice: 1 }, { indice: 2 }]);
  assert.equal(s[0].pliegue, 1, 'primero el pliegue del lado corto');
});

test('cada paso sugerido conserva una geometría intermedia sin cruces', () => {
  const perfil = { ...perfilNuevo(), tramos: [30, 120, 80, 25], angulos: [
    { grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'abajo' }, { grados: 90, sentido: 'arriba' },
  ], espesor: 2, ancho: 500 };
  const r = calcularPerfil(perfil, acero, PLEG);
  assert.equal(r.secuenciaValida, true);
  assert.equal(r.secuencia.length, 3);
  assert.ok(r.secuencia.every((p) => p.estado?.pts?.length > 1 && p.colisiones.length === 0));
});

test('la factibilidad no promete colisión de herramental sin su geometría 3D', () => {
  const r = calcularPerfil({ ...perfilNuevo(), tramos: [40, 100, 40] }, acero, PLEG);
  assert.equal(r.factibilidad.herramental3D, false);
  assert.ok(r.avisos.some((a) => /geometría real.*herramental/i.test(a.msg)));
});

test('agregar y quitar tramos mantiene la coherencia', () => {
  let p = perfilNuevo();
  assert.equal(p.angulos.length, p.tramos.length - 1);
  p = agregarTramo(p, 60, 90, 'abajo');
  assert.equal(p.tramos.length, 3);
  assert.equal(p.angulos.length, 2);
  p = quitarTramo(p, 1);
  assert.equal(p.angulos.length, p.tramos.length - 1, 'siempre un pliegue menos que tramos');
  // No se puede bajar de dos tramos: dejaría de ser un perfil
  const minimo = quitarTramo({ ...perfilNuevo() }, 0);
  assert.equal(minimo.tramos.length, 2);
});

test('cuenta los cambios de herramental por ángulos distintos', () => {
  const igual = calcularPerfil({ ...perfilNuevo(), tramos: [40, 100, 40], espesor: 2, ancho: 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'arriba' }] }, acero, PLEG);
  const distinto = calcularPerfil({ ...perfilNuevo(), tramos: [40, 100, 40], espesor: 2, ancho: 500,
    angulos: [{ grados: 90, sentido: 'arriba' }, { grados: 135, sentido: 'arriba' }] }, acero, PLEG);
  assert.equal(igual.plegado.herramentales, 1);
  assert.ok(distinto.plegado.herramentales > 1, 'dos ángulos distintos obligan a cambiar herramienta');
});

test('el perfil se puede cotizar como ítem', () => {
  const r = calcularPerfil(desdePlantilla('u', { espesor: 2, ancho: 500 }), acero, PLEG);
  const cot = cotizarItem({
    nombre: 'Canal U', shape: r.shape, materialId: 'acero-sae1010',
    espesor: r.espesor, cantidad: 20, plegado: r.plegado,
  }, CTX);
  assert.ok(!cot.error, cot.error);
  assert.ok(cot.costos.plegado > 0, 'el plegado tiene que costar algo');
  assert.equal(cot.plegado.nPliegues, 2);
});

/* ================================================================== */
grupo('Nesting: búsqueda de un anidado mejor');

const { optimizarNesting, intentosDeBusqueda } = await import('../src/core/nesting.js');
const CHAPA_B = { w: 1500, h: 1000 };
const OPTS_B = { margen: 10, separacion: 5 };
const TRAPECIO = makeShape(polyline([[0, 0], [300, 0], [220, 150], [80, 150]], true));
const ITEMS_TRAP = [{ id: 't', nombre: 'Trapecio', w: 300, h: 150, cantidad: 12, shape: TRAPECIO, areaReal: 220 * 150 }];

/** Lo que la búsqueda tiene que mejorar: chapas primero, después la última. */
const puntajeB = (r) => [r.noEntran?.length || 0, r.cantidadChapas, Math.round(r.chapas.at(-1)?.alturaOcupada || 0)];
const noPeor = (a, b) => {
  for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] < b[k];
  return true;
};

test('la búsqueda encuentra un anidado mejor y sigue siendo cortable', () => {
  // Medido: 12 trapecios en 1500×1000 dejan la última chapa ocupada hasta
  // 556 mm con nest(); la búsqueda la baja a 475 mm (más retazo entero).
  const base = nest(ITEMS_TRAP, CHAPA_B, { ...OPTS_B, calidad: 'maxima' });
  const r = optimizarNesting(ITEMS_TRAP, CHAPA_B, OPTS_B, { intentos: 12, semilla: 1 });
  assert.equal(r.busqueda.mejoro, true);
  assert.ok(noPeor(puntajeB(r), puntajeB(base)));
  assert.ok(r.chapas.at(-1).alturaOcupada < base.chapas.at(-1).alturaOcupada - 1);
  assert.equal(r.chapas.reduce((a, c) => a + c.piezas.length, 0), 12);
  // Mismo validador exacto que el editor manual: nada se toca ni se sale
  for (const ch of r.chapas) assert.deepEqual(validarChapa(ch, { t: TRAPECIO }, OPTS_B), []);
});

test('la búsqueda nunca devuelve algo peor que nest()', () => {
  const formas = [
    ['ele', makeShape(polyline([[0, 0], [300, 0], [300, 60], [60, 60], [60, 220], [0, 220]], true)), 300, 220, 27600, 12],
    ['tri', makeShape(polyline([[0, 0], [240, 0], [120, 200]], true)), 240, 200, 24000, 12],
  ];
  for (const [id, shape, w, h, areaReal, cantidad] of formas) {
    const items = [{ id, nombre: id, w, h, cantidad, shape, areaReal }];
    const base = nest(items, CHAPA_B, { ...OPTS_B, calidad: 'maxima' });
    const r = optimizarNesting(items, CHAPA_B, OPTS_B, { intentos: 6, semilla: 2 });
    assert.ok(noPeor(puntajeB(r), puntajeB(base)), `${id}: ${puntajeB(r)} contra ${puntajeB(base)}`);
    if (!r.busqueda.mejoro) assert.deepEqual(r.chapas, base.chapas, 'sin mejora devuelve el de nest()');
  }
});

test('la búsqueda es reproducible: misma semilla, mismo layout', () => {
  const a = optimizarNesting(ITEMS_TRAP, CHAPA_B, OPTS_B, { intentos: 6, semilla: 7 });
  const b = optimizarNesting(ITEMS_TRAP, CHAPA_B, OPTS_B, { intentos: 6, semilla: 7 });
  assert.deepEqual(a.chapas, b.chapas);
});

test('la búsqueda respeta las piezas que no se pueden girar', () => {
  const items = ITEMS_TRAP.map((i) => ({ ...i, rotable: false }));
  const r = optimizarNesting(items, CHAPA_B, OPTS_B, { intentos: 6, semilla: 1 });
  assert.ok(r.chapas.flatMap((c) => c.piezas).every((p) => !p.rot), 'ninguna pieza girada');
});

test('sin forma real o sin intentos no busca nada', () => {
  const rect = optimizarNesting(ITEMS_TRAP, CHAPA_B, { ...OPTS_B, formaReal: false }, { intentos: 6 });
  assert.deepEqual(rect.busqueda, { intentos: 0, mejoro: false });
  const cero = optimizarNesting(ITEMS_TRAP, CHAPA_B, OPTS_B, { intentos: 0 });
  assert.deepEqual(cero.busqueda, { intentos: 0, mejoro: false });
  // Lotes grandes, menos intentos: cada uno tarda más
  assert.ok(intentosDeBusqueda(100) > intentosDeBusqueda(300));
  assert.ok(intentosDeBusqueda(300) > intentosDeBusqueda(1000));
});

test('el layout buscado se guarda como manual y la cotización lo usa', () => {
  const item = { nombre: 'Trapecio', shape: TRAPECIO, materialId: 'acero-sae1010', espesor: 2, cantidad: 30 };
  const auto = cotizarItem(item, CTX);
  const chapa = auto.nesting.chapa;
  const opts = { separacion: DEFAULT_CONFIG.produccion.separacionPiezas, margen: DEFAULT_CONFIG.produccion.margenChapa };
  const r = optimizarNesting([{ id: 'p', nombre: 'Trapecio', w: 300, h: 150, cantidad: 30, shape: TRAPECIO, areaReal: 220 * 150 }],
    chapa, opts, { intentos: 4, semilla: 1 });
  const clave = claveManual({ shape: TRAPECIO, cantidad: 30, chapa, ...opts });
  const con = cotizarItem({ ...item, nestingManual: { clave, layout: r.chapas, origen: 'busqueda' } }, CTX);
  assert.equal(con.nesting.editado, true, con.nesting.manualDescartado);
  assert.equal(con.nesting.origenManual, 'busqueda');
  assert.equal(auto.nesting.origenManual, null);
});

/* ================================================================== */
grupo('Nesting por mapa de ocupación (NFP rasterizado)');

const { anidarPorMapa, verificarExacto } = await import('../src/core/nesting-mapa.js');
const PIEZA_C = makeShape(polyline([[0, 0], [200, 0], [200, 40], [40, 40], [40, 160], [200, 160], [200, 200], [0, 200]], true));
const CHAPITA = makeShape(rect(0, 0, 70, 60));
const CHAPA_M = { w: 2440, h: 1220 };
const OPTS_MAPA = { margen: 10, separacion: 5 };
const ITEMS_C = [
  { id: 'C', nombre: 'C', w: 200, h: 200, cantidad: 45, shape: PIEZA_C },
  { id: 'q', nombre: 'q', w: 70, h: 60, cantidad: 200, shape: CHAPITA },
];

test('las chapitas entran por el costado en la boca de las C: una chapa en vez de dos', () => {
  // Medido: el motor de perfil apoya desde arriba y necesita 2 chapas; con el
  // mapa las chapitas llenan las bocas de las C y entra todo en 1.
  const base = nest(ITEMS_C, CHAPA_M, { ...OPTS_MAPA, calidad: 'maxima' });
  const r = optimizarNesting(ITEMS_C, CHAPA_M, OPTS_MAPA, { intentos: 4, semilla: 1 });
  assert.equal(base.cantidadChapas, 2);
  assert.equal(r.cantidadChapas, 1);
  assert.equal(r.busqueda.parametros.motor, 'mapa');
  assert.equal(r.chapas[0].piezas.length, 245);
  // El validador exacto del editor a mano (contorno real, ubicado como en el DXF)
  assert.deepEqual(validarChapa(r.chapas[0], { C: PIEZA_C, q: CHAPITA }, OPTS_MAPA), []);
});

test('el DXF ubica cada pieza del mapa donde la dibuja el visor', () => {
  const r = anidarPorMapa(ITEMS_C.map((i) => ({ ...i, cantidad: 6 })), CHAPA_M, OPTS_MAPA);
  for (const p of r.chapas[0].piezas) {
    const k = huella(p, p.id === 'C' ? PIEZA_C : CHAPITA).caja;
    const xs = p.poly.map((q) => q[0]), ys = p.poly.map((q) => q[1]);
    cerca(k.minX, Math.min(...xs), 0.5);
    cerca(k.minY, Math.min(...ys), 0.5);
    cerca(k.maxX, Math.max(...xs), 0.5);
    cerca(k.maxY, Math.max(...ys), 0.5);
  }
});

test('la verificación exacta rechaza dos piezas encimadas o pegadas', () => {
  const r = anidarPorMapa([{ id: 'q', nombre: 'q', w: 70, h: 60, cantidad: 2, shape: CHAPITA }], CHAPA_M, OPTS_MAPA);
  assert.equal(verificarExacto(r, CHAPA_M, OPTS_MAPA), true);
  const [a, b] = r.chapas[0].piezas;
  const pegada = { ...b, poly: a.poly.map(([x, y]) => [x + 72, y]) }; // a 2 mm
  assert.equal(verificarExacto({ chapas: [{ piezas: [a, pegada] }] }, CHAPA_M, OPTS_MAPA), false);
  const afuera = { ...a, poly: a.poly.map(([x, y]) => [x - 8, y]) };
  assert.equal(verificarExacto({ chapas: [{ piezas: [afuera] }] }, CHAPA_M, OPTS_MAPA), false);
});

test('el mapa respeta las piezas que no se pueden girar', () => {
  const r = anidarPorMapa([{ id: 'C', nombre: 'C', w: 200, h: 200, cantidad: 10, shape: PIEZA_C, rotable: false }], CHAPA_M, OPTS_MAPA);
  assert.ok(r.chapas[0].piezas.every((p) => p.rot === 0));
});

/* ================================================================== */
grupo('Nesting: sentido de laminado');

const { girosDeLaminado, laminadoPorPliegues, giroPermitido, GIROS_LAMINADO } = await import('../src/core/laminado.js');
const CON_PLIEGUE_V = { ...makeShape(rect(0, 0, 300, 120)), pliegues: [{ x1: 150, y1: 0, x2: 150, y2: 120 }] };
const BANDEJA_LAM = { ...makeShape(rect(0, 0, 300, 200)), pliegues: [
  { x1: 20, y1: 0, x2: 20, y2: 200 }, { x1: 0, y1: 20, x2: 300, y2: 20 },
] };

test('los pliegues deciden el sentido: atravesado al grano, o se dice que no hay uno', () => {
  // Pliegue vertical: el grano tiene que correr en X para atravesarlo
  assert.equal(laminadoPorPliegues(CON_PLIEGUE_V).sentido, 'x');
  const bandeja = girosDeLaminado({ laminado: 'pliegues' }, BANDEJA_LAM);
  assert.equal(bandeja.giros, null);
  assert.match(bandeja.aviso, /dos direcciones/);
  assert.deepEqual(girosDeLaminado({ laminado: 'y' }).giros, [90, 270]);
  assert.equal(girosDeLaminado({}).giros, null);
  assert.equal(giroPermitido(true, GIROS_LAMINADO.y), true);
  assert.equal(giroPermitido(false, GIROS_LAMINADO.y), false);
  assert.equal(giroPermitido(180, GIROS_LAMINADO.x), true);
  assert.equal(giroPermitido(90, GIROS_LAMINADO.x), false);
});

test('el motor rectangular gira TODAS las piezas cuando el grano lo pide', () => {
  const r = nest([{ id: 'r', nombre: 'r', w: 400, h: 100, cantidad: 20, giros: GIROS_LAMINADO.y }],
    { w: 2440, h: 1220 }, { ...OPTS_B, formaReal: false });
  const ps = r.chapas.flatMap((c) => c.piezas);
  assert.equal(ps.length, 20);
  assert.ok(ps.every((p) => giroPermitido(p.rot, GIROS_LAMINADO.y)), 'todas giradas');
  const libre = nest([{ id: 'r', nombre: 'r', w: 400, h: 100, cantidad: 20 }], { w: 2440, h: 1220 }, { ...OPTS_B, formaReal: false });
  assert.ok(libre.chapas[0].piezas.some((p) => !giroPermitido(p.rot, GIROS_LAMINADO.y)), 'sin grano no las gira todas');
});

test('la forma real, la búsqueda y el mapa sólo usan los giros del grano', () => {
  const items = [{ id: 't', nombre: 't', w: 300, h: 150, cantidad: 40, shape: TRAPECIO, giros: GIROS_LAMINADO.x }];
  const fr = nest(items, CHAPA_B, { ...OPTS_B, calidad: 'maxima' });
  assert.ok(fr.chapas.flatMap((c) => c.piezas).every((p) => giroPermitido(p.rot, GIROS_LAMINADO.x)));
  const bus = optimizarNesting(items, CHAPA_B, OPTS_B, { intentos: 4, semilla: 3 });
  assert.ok(bus.chapas.flatMap((c) => c.piezas).every((p) => giroPermitido(p.rot, GIROS_LAMINADO.x)));
  const mapa = anidarPorMapa([{ ...items[0], giros: GIROS_LAMINADO.y }], CHAPA_M, OPTS_MAPA);
  assert.ok(mapa.chapas.flatMap((c) => c.piezas).every((p) => giroPermitido(p.rot, GIROS_LAMINADO.y)));
});

/* Regresiones: `aprovecharHuecos` recibía las piezas de forma real con su caja
   YA girada y las ponía con rot 0: en la chapa quedaban acostadas y se
   encimaban. Y el motor por perfil medía la luz contra el disco APLANADO:
   la cuerda queda adentro del arco y la plaquita de al lado quedaba a
   4,65 mm en vez de 5. */
const ARANDELA_G = makeShape(circle(200, 200, 200), [circle(200, 200, 150)]);
const PLAQUITA = makeShape(rect(0, 0, 90, 40));

test('las piezas que caen adentro de un agujero quedan orientadas como se dibujan', () => {
  const items = [
    { id: 'b', nombre: 'b', w: 400, h: 400, cantidad: 26, shape: ARANDELA_G },
    { id: 'q', nombre: 'q', w: 90, h: 40, cantidad: 150, shape: PLAQUITA },
  ];
  const r = nest(items, { w: 3000, h: 1500 }, { ...OPTS_B, calidad: 'maxima' });
  const enHuecos = r.chapas.flatMap((c) => c.piezas).filter((p) => p.enHueco);
  assert.ok(enHuecos.length > 0, 'algo entra en los agujeros');
  for (const ch of r.chapas) assert.deepEqual(validarChapa(ch, { b: ARANDELA_G, q: PLAQUITA }, OPTS_B), []);
});

test('en un agujero también manda el grano', () => {
  const items = [
    { id: 'b', nombre: 'b', w: 400, h: 400, cantidad: 26, shape: ARANDELA_G },
    { id: 'q', nombre: 'q', w: 90, h: 40, cantidad: 150, shape: PLAQUITA, giros: GIROS_LAMINADO.y },
  ];
  const r = nest(items, { w: 3000, h: 1500 }, { ...OPTS_B, calidad: 'maxima' });
  const qs = r.chapas.flatMap((c) => c.piezas).filter((p) => p.id === 'q');
  assert.equal(qs.length, 150);
  assert.ok(qs.some((p) => p.enHueco), 'algunas van adentro de las arandelas');
  assert.ok(qs.every((p) => giroPermitido(p.rot, GIROS_LAMINADO.y)), 'ninguna plaquita derecha');
  const giros = { q: GIROS_LAMINADO.y };
  for (const ch of r.chapas) assert.deepEqual(validarChapa(ch, { b: ARANDELA_G, q: PLAQUITA }, { ...OPTS_B, giros }), []);
});

test('el editor a mano no deja girar una pieza contra el grano', () => {
  const r = nest([{ id: 't', nombre: 't', w: 300, h: 150, cantidad: 4, shape: TRAPECIO, giros: GIROS_LAMINADO.x }], CHAPA_B, OPTS_B);
  const formas = { t: TRAPECIO };
  const opts = { ...OPTS_B, giros: { t: GIROS_LAMINADO.x } };
  const ch = r.chapas[0];
  const una = intentar(ch, 0, (c) => girarPieza(c, 0, formas), formas, opts);
  assert.equal(una.ok, false);
  assert.equal(una.problemas.some((p) => p.tipo === 'laminado'), true);
  // Sin grano el mismo giro sólo se juzga por choques y bordes
  const libre = intentar(ch, 0, (c) => girarPieza(c, 0, formas), formas, OPTS_B);
  assert.equal(libre.problemas.some((p) => p.tipo === 'laminado'), false);
});

test('la cotización anida con el grano pedido y lo informa', () => {
  const item = { nombre: 'Tira', shape: makeShape(rect(0, 0, 600, 80)), materialId: 'acero-sae1010', espesor: 2, cantidad: 30, laminado: 'y' };
  const r = cotizarItem(item, CTX);
  assert.equal(r.laminado.sentido, 'y');
  const ps = r.nesting.layout.flatMap((c) => c.piezas);
  assert.equal(ps.length, 30);
  assert.ok(ps.every((p) => giroPermitido(p.rot, GIROS_LAMINADO.y)));
  const amb = cotizarItem({ ...item, shape: BANDEJA_LAM, laminado: 'pliegues' }, CTX);
  assert.equal(amb.laminado.sentido, null);
  assert.match(amb.laminado.aviso, /dos direcciones/);
  assert.equal(cotizarItem({ ...item, laminado: null }, CTX).laminado, null);
});

test('un presupuesto con chapa compartida respeta el grano de cada ítem', () => {
  const tira = { nombre: 'Tira', shape: makeShape(rect(0, 0, 600, 80)), materialId: 'acero-sae1010', espesor: 2, cantidad: 12, laminado: 'y' };
  const plaq = { nombre: 'Plaq', shape: PLAQUITA, materialId: 'acero-sae1010', espesor: 2, cantidad: 20 };
  const plan = planificarNesting([tira, plaq], CTX);
  const g = plan.get(0);
  assert.ok(g?.compartido, 'comparten chapa');
  const tiras = g.layout.flatMap((c) => c.piezas).filter((p) => p.id === 'i0');
  assert.equal(tiras.length, 12);
  assert.ok(tiras.every((p) => giroPermitido(p.rot, GIROS_LAMINADO.y)));
});

/* ================================================================== */
grupo('Nesting: rotación y acomodado');

const { PESOS, angulosMinimaArea } = await import('../src/core/nesting.js');

/** Configuración equivalente a la del motor anterior, para comparar. */
const NEST_VIEJO = { rotacionLibre: false, orden: 'lado', pesos: { y: 1, hueco: 0, alto: 0 } };

function piezasEnUnaChapa(shape, w, h, areaReal, opts = {}) {
  const chapa = { w: 2440, h: 1220 };
  const r = nest([{ id: 'x', nombre: 'p', w, h, cantidad: 400, shape, areaReal }], chapa,
    { margen: 10, separacion: 5, maxChapas: 1, ...opts });
  return r.chapas[0]?.piezas.length || 0;
}

test('el ángulo de mínima área encuentra el giro de una pieza en diagonal', () => {
  // Un rectángulo girado 30°: el mejor giro tiene que devolverlo a la horizontal
  const a = rad(30);
  const pts = [[0, 0], [200, 0], [200, 80], [0, 80]].map(([x, y]) => [
    x * Math.cos(a) - y * Math.sin(a),
    x * Math.sin(a) + y * Math.cos(a),
  ]);
  const angulos = angulosMinimaArea(pts, 2);
  const bueno = angulos.some((g) => {
    const d = Math.abs(((g - 330) % 180 + 180) % 180);
    return d < 3 || Math.abs(d - 90) < 3;
  });
  assert.ok(bueno, `esperaba un giro cerca de 330° o 60°, dio ${angulos.map((x) => x.toFixed(0)).join(', ')}`);
});

test('el mayor rectángulo de un agujero redondo es su cuadrado inscripto', () => {
  /* Es la cota que define cuánto se puede meter adentro de un agujero. En un
     círculo de radio R el cuadrado inscripto tiene lado R·√2; con la holgura
     de corte queda un poco menos. Si diera más, se estaría prometiendo un
     encaje que no existe y las dos piezas se cortarían encima. */
  const R = 120;
  const poly = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    poly.push([300 + R * Math.cos(a), 300 + R * Math.sin(a)]);
  }
  const sep = 7.5;
  const r = rectanguloEnHueco(poly, sep, 2);
  const ladoIdeal = R * Math.SQRT2;
  assert.ok(r, 'tiene que encontrar un rectángulo');
  assert.ok(r.w <= ladoIdeal && r.h <= ladoIdeal,
    `dio ${r.w.toFixed(0)}×${r.h.toFixed(0)} y el cuadrado inscripto es ${ladoIdeal.toFixed(0)}: no puede pasarse`);
  assert.ok(r.w > ladoIdeal - 4 * sep, `dio ${r.w.toFixed(0)} y desperdicia demasiado`);

  // Y todo el rectángulo tiene que caer adentro del círculo con su holgura
  for (const [x, y] of [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]) {
    const d = Math.hypot(x - 300, y - 300);
    assert.ok(d <= R - sep + 2, `una esquina quedó a ${d.toFixed(1)} mm del centro y el borde útil es ${(R - sep).toFixed(1)}`);
  }
});

test('las piezas chicas se meten en el agujero de las grandes y ahorran una chapa', () => {
  /* El material de adentro de un agujero ya está comprado y ya se paga. Es lo
     que más ataca el desperdicio en un taller que corta bridas o tapas. */
  const brida = makeShape(rect(0, 0, 320, 320, 20), [circle(160, 160, 120)]);
  const chapita = makeShape(rect(0, 0, 70, 50, 4));
  const b1 = shapeBBox(brida);
  const b2 = shapeBBox(chapita);
  const items = () => [
    { id: 'brida', nombre: 'Brida', w: b1.w, h: b1.h, cantidad: 36, shape: brida },
    { id: 'chapita', nombre: 'Chapita', w: b2.w, h: b2.h, cantidad: 260, shape: chapita },
  ];
  const chapa = { w: 3000, h: 1500 };
  const opts = { separacion: 5, margen: 10, formaReal: true };

  const sinHuecos = nest(items(), chapa, { ...opts, usarHuecos: false });
  const conHuecos = nest(items(), chapa, opts);

  assert.ok(
    conHuecos.cantidadChapas < sinHuecos.cantidadChapas,
    `con huecos usó ${conHuecos.cantidadChapas} chapas y sin huecos ${sinHuecos.cantidadChapas}: tiene que ahorrar al menos una`
  );
  assert.ok(conHuecos.piezasEnHuecos > 0, 'tiene que informar cuántas piezas metió en agujeros');
  assert.ok(
    conHuecos.aprovechamientoGlobal > sinHuecos.aprovechamientoGlobal,
    'y el aprovechamiento tiene que subir'
  );
  // Todas las piezas pedidas siguen estando: no se puede perder ninguna
  const colocadas = conHuecos.chapas.reduce((a, c) => a + c.piezas.length, 0);
  assert.equal(colocadas, 36 + 260, `quedaron ${colocadas} piezas de 296`);
});

test('no se mete una pieza en un agujero donde no entra', () => {
  /* La regla que no se afloja: nunca prometer un encaje que no existe. Una
     brida de 320 no entra en un agujero de 240 por más que sobre chapa. */
  const brida = makeShape(rect(0, 0, 320, 320, 20), [circle(160, 160, 120)]);
  const b1 = shapeBBox(brida);
  const r = nest(
    [{ id: 'brida', nombre: 'Brida', w: b1.w, h: b1.h, cantidad: 78, shape: brida }],
    { w: 3000, h: 1500 },
    { separacion: 5, margen: 10, formaReal: true }
  );
  assert.ok(!r.piezasEnHuecos, 'no puede haber metido una brida adentro de otra brida');
  assert.equal(
    r.chapas.reduce((a, c) => a + c.piezas.length, 0), 78,
    'y no puede haber perdido ninguna'
  );
});

test('el aprovechamiento nunca puede pasar del 100 %', () => {
  /* Daba 114 % con un trapecio, y no era un detalle cosmético: se medía el
     área del RECTÁNGULO ENVOLVENTE en vez de la de la pieza. Un trapecio ocupa
     el 73 % de su envolvente, así que el anidado se veía mucho mejor de lo que
     era — y de ese número salen las chapas a comprar y el retazo que se
     promete guardar. Mentía para el lado peligroso. */
  const formas = {
    trapecio: makeShape(polyline([[0, 0], [300, 0], [220, 180], [80, 180]], true)),
    triangulo: makeShape(polyline([[0, 0], [280, 0], [140, 200]], true)),
    ele: makeShape(polyline([[0, 0], [240, 0], [240, 80], [80, 80], [80, 220], [0, 220]], true)),
    disco: makeShape(circle(100, 100, 90)),
  };
  for (const [nombre, sh] of Object.entries(formas)) {
    const bb = shapeBBox(sh);
    const r = nest(
      [{ id: 'p', nombre, w: bb.w, h: bb.h, cantidad: 120, shape: sh }],
      { w: 3000, h: 1500 },
      { separacion: 4, margen: 10, formaReal: true }
    );
    assert.ok(
      r.aprovechamientoGlobal > 0 && r.aprovechamientoGlobal <= 1,
      `${nombre}: dio ${(r.aprovechamientoGlobal * 100).toFixed(1)} % y no puede pasar de 100`
    );
    for (const ch of r.chapas) {
      assert.ok(ch.aprovechamiento <= 1, `${nombre}: una chapa dio ${(ch.aprovechamiento * 100).toFixed(1)} %`);
    }
    // Y el área consumida tiene que ser la de las piezas, no la del envolvente
    const areaPieza = shapeArea(sh);
    cerca(r.areaConsumidaTotal, areaPieza * 120, areaPieza * 0.5, `${nombre}: el área consumida`);
  }
});

test('el multi-arranque deja la última chapa lo más vacía posible', () => {
  /* El desempate era el área total usada, que es la MISMA en todas las
     variantes porque las piezas son las mismas: nunca desempataba y ganaba
     siempre la primera de la lista. Ahora desempata la última chapa, que es
     lo que deja un retazo grande y entero en vez de varios pedacitos. */
  const sh = makeShape(polyline([[0, 0], [300, 0], [220, 180], [80, 180]], true));
  const bb = shapeBBox(sh);
  const items = () => [{ id: 'p', nombre: 'trapecio', w: bb.w, h: bb.h, cantidad: 200, shape: sh }];
  const chapa = { w: 3000, h: 1500 };
  const base = { separacion: 4, margen: 10, formaReal: true };

  const conservador = nest(items(), chapa, { ...base, orden: 'lado', rotacionLibre: false, pesos: { y: 1, hueco: 0, alto: 0 } });
  const multi = nest(items(), chapa, base);

  assert.ok(
    multi.chapas[0].piezas.length >= conservador.chapas[0].piezas.length,
    `el multi-arranque metió ${multi.chapas[0].piezas.length} y el conservador ${conservador.chapas[0].piezas.length}: nunca puede ser menos`
  );
  assert.ok(multi.cantidadChapas <= conservador.cantidadChapas, 'ni usar más chapas');
});

test('la calidad máxima nunca queda peor que la equilibrada', () => {
  const sh = makeShape(polyline([[0, 0], [260, 0], [210, 80], [90, 190], [0, 130]], true));
  const bb = shapeBBox(sh);
  const items = [{ id:'p', nombre:'irregular', w:bb.w, h:bb.h, cantidad:72, shape:sh }];
  const chapa = { w:1500, h:1000 };
  const opts = { separacion:4, margen:10, formaReal:true };
  const equilibrada = nest(items, chapa, { ...opts, calidad:'equilibrada' });
  const maxima = nest(items, chapa, { ...opts, calidad:'maxima' });
  assert.ok(maxima.cantidadChapas <= equilibrada.cantidadChapas);
  if (maxima.cantidadChapas === equilibrada.cantidadChapas) {
    assert.ok(maxima.aprovechamientoUltima <= equilibrada.aprovechamientoUltima + 1e-9);
  }
  assert.ok(maxima.intentos > equilibrada.intentos);
});

test('el anidado nunca queda peor que el motor anterior', () => {
  const casos = [
    ['triángulo', makeShape(polyline([[0, 0], [240, 0], [120, 200]], true)), 240, 200, 24000],
    ['perfil L', makeShape(polyline([[0, 0], [200, 0], [200, 60], [70, 60], [70, 180], [0, 180]], true)), 200, 180, 200 * 60 + 70 * 120],
    ['trapecio', makeShape(polyline([[0, 0], [300, 0], [220, 150], [80, 150]], true)), 300, 150, ((300 + 140) / 2) * 150],
    ['escuadra', makeShape(polyline([[0, 0], [220, 0], [220, 50], [50, 50], [50, 220], [0, 220]], true)), 220, 220, 220 * 50 + 50 * 170],
    ['disco', makeShape(circle(90, 90, 90)), 180, 180, Math.PI * 8100],
    ['placa', makeShape(rect(0, 0, 300, 200)), 300, 200, 60000],
  ];
  let viejas = 0;
  let nuevas = 0;
  for (const [nombre, sh, w, h, area] of casos) {
    const antes = piezasEnUnaChapa(sh, w, h, area, NEST_VIEJO);
    const ahora = piezasEnUnaChapa(sh, w, h, area);
    assert.ok(ahora >= antes,
      `en ${nombre} entraban ${antes} piezas y ahora entran ${ahora}: el multi-arranque debe incluir la variante conservadora`);
    viejas += antes;
    nuevas += ahora;
  }
  assert.ok(nuevas > viejas, 'en el conjunto tiene que haber mejora');
  console.log(`      → ${viejas} piezas antes, ${nuevas} ahora (+${(((nuevas - viejas) / viejas) * 100).toFixed(1)} %)`);
});

/** Distancia mínima entre dos polígonos (vértice contra arista, en los dos sentidos). */
function distanciaPolys(P, Q) {
  const dps = (px, py, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
  };
  let m = Infinity;
  for (const [A, B] of [[P, Q], [Q, P]]) {
    for (const [x, y] of A) for (let j = 0; j < B.length; j++) m = Math.min(m, dps(x, y, B[j], B[(j + 1) % B.length]));
  }
  return m;
}

test('el anidado por forma real deja la separacion tambien arriba y abajo', () => {
  // Regresion: solo se dilataban las columnas. 40 placas de 300x200 salian en
  // filas de exactamente 200 mm, apoyadas una sobre otra con luz cero.
  for (const [nombre, sh, w, h] of [
    ['placa', makeShape(rect(0, 0, 300, 200)), 300, 200],
    ['triangulo', makeShape(polyline([[0, 0], [240, 0], [120, 200]], true)), 240, 200],
    ['escuadra', makeShape(polyline([[0, 0], [220, 0], [220, 40], [40, 40], [40, 220], [0, 220]])), 220, 220],
  ]) {
    for (const sep of [5, 8]) {
      const r = nest([{ id: 'p', w, h, cantidad: 40, shape: sh }], { w: 3000, h: 1500 }, { separacion: sep, margen: 10 });
      assert.equal(r.metodo, 'forma real');
      const ps = r.chapas.flatMap((c) => c.piezas.map((p) => p.poly));
      let min = Infinity;
      for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) min = Math.min(min, distanciaPolys(ps[i], ps[j]));
      assert.ok(min >= sep - 0.01, `${nombre} con ${sep} mm: dos piezas quedaron a ${min.toFixed(2)} mm`);
    }
  }
});

test('los triángulos ganan mucho al poder girarse', () => {
  const tri = makeShape(polyline([[0, 0], [240, 0], [120, 200]], true));
  const sinGiro = piezasEnUnaChapa(tri, 240, 200, 24000, NEST_VIEJO);
  const conGiro = piezasEnUnaChapa(tri, 240, 200, 24000);
  // Medido con la separación real (arriba y abajo también): 84 -> 88. Antes
  // del arreglo daba 73 -> 92, pero esas filas iban pegadas sin luz vertical.
  assert.ok(conGiro > sinGiro,
    `girar tiene que meter más triángulos por chapa, pasó de ${sinGiro} a ${conGiro}`);
});

test('las rotaciones repetidas se descartan: un disco no se prueba ocho veces', () => {
  // Si no se dedupliaran, un disco tardaría varias veces más que una placa de
  // área parecida. Se compara el tiempo relativo, no un umbral en ms.
  const disco = makeShape(circle(90, 90, 90));
  const placa = makeShape(rect(0, 0, 180, 180));
  const t0 = Date.now();
  piezasEnUnaChapa(disco, 180, 180, Math.PI * 8100);
  const tDisco = Date.now() - t0;
  const t1 = Date.now();
  piezasEnUnaChapa(placa, 180, 180, 32400);
  const tPlaca = Date.now() - t1;
  assert.ok(tDisco < tPlaca * 6 + 250,
    `el disco tardó ${tDisco} ms contra ${tPlaca} ms de la placa: parece que prueba rotaciones repetidas`);
});

test('una pieza marcada como no rotable se respeta', () => {
  const tri = makeShape(polyline([[0, 0], [240, 0], [120, 200]], true));
  const r = nest([{ id: 'x', nombre: 'p', w: 240, h: 200, cantidad: 20, shape: tri, areaReal: 24000, rotable: false }],
    { w: 2440, h: 1220 }, { margen: 10, separacion: 5 });
  for (const ch of r.chapas) for (const p of ch.piezas) {
    assert.equal(p.rot, 0, 'no se puede girar una pieza marcada como no rotable');
  }
});

test('los pesos del criterio de colocación están calibrados, no en cero', () => {
  assert.ok(PESOS.hueco > 0, 'sin el término de hueco las piezas dejan huecos atrapados');
  assert.ok(PESOS.y > 0);
});

/* ================================================================== */
/* ==================================================================
   Auditoría: cada fórmula de docs/CALCULOS.md contra la cuenta a mano.
   Si alguien cambia una fórmula sin querer, acá salta.
   ================================================================== */
grupo('Auditoría de los cálculos');

test('peso: área × espesor × densidad', () => {
  // Placa 400×300×2 mm en acero: 0,12 m² × 2 mm × 7,85 = 1,884 kg
  const sh = makeShape(rect(0, 0, 400, 300));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  cerca(r.geometria.pesoPieza, 1.884, 0.001, 'el peso tiene que dar 1,884 kg');
  cerca(r.geometria.pesoPieza, pesoKg(400 * 300, 2, acero.densidad), 1e-9);
});

test('longitud de corte: el perímetro, sin inventar nada', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  cerca(r.geometria.largoCorteMM, 2 * (400 + 300), 0.001, 'perímetro = 2×(400+300) = 1400 mm');
});

test('un círculo mide πD, no el polígono inscripto', () => {
  const sh = makeShape(circle(100, 100, 50));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  cerca(r.geometria.largoCorteMM, Math.PI * 100, 0.01, 'perímetro exacto del círculo');
  const areaExacta = Math.PI * 50 * 50;
  cerca(r.geometria.areaNetaMM2, areaExacta, areaExacta * 0.0005,
    'el área del disco tiene que ser exacta, no aproximada');
});

test('estructura: gasto fijo dividido las horas productivas', () => {
  const e = calcularEstructura(DEFAULT_ESTRUCTURA);
  const abiertas = DEFAULT_ESTRUCTURA.diasHabilesMes * DEFAULT_ESTRUCTURA.horasPorDia;
  cerca(e.horasAbiertas, abiertas, 1e-9);
  cerca(e.horasProductivas, (abiertas * DEFAULT_ESTRUCTURA.ocupacionProductiva) / 100, 1e-9);
  cerca(e.porHora, e.totalMes / e.horasProductivas, 1e-9);
  const pot = e.items.find((i) => i.id === 'potencia');
  cerca(pot.valor, DEFAULT_ESTRUCTURA.potenciaContratadaKW * DEFAULT_ESTRUCTURA.cargoPotenciaKWMes, 0.01);
});

test('costo horario: la suma de sus seis componentes', () => {
  const e = calcularEstructura(DEFAULT_ESTRUCTURA);
  const c = calcularCostoHoraMaquina(DEFAULT_MACHINE, e);
  const k = DEFAULT_MACHINE.costo;
  cerca(c.amortizacion, k.valorEquipo / k.vidaUtilHoras, 1e-9);
  cerca(c.energia, k.consumoKW * k.costoKWh, 1e-9);
  cerca(c.operario, (k.operarioHora * k.dedicacionOperario) / 100, 1e-9);
  cerca(c.estructura, e.porHora * (DEFAULT_MACHINE.participacionEstructura / 100), 1e-9);
  cerca(c.total, c.amortizacion + c.energia + c.mantenimiento + c.consumibles + c.operario + c.estructura, 1e-9);
});

test('el operario cuesta 1,86 veces el básico de convenio', () => {
  const cnc = UOM_RAMA17.categorias.find((c) => c.id === 'operador-cnc');
  const c = costoHoraOperario(cnc.basicoHora, CARGAS_LABORALES);
  const conAd = cnc.basicoHora * 1.1;
  const conCargas = conAd * (1 + (26.4 + 7 + 0.5) / 100);
  const conSac = conCargas * 1.0833;
  const final = conSac / 0.86;
  cerca(c.total, final, 1, 'la cuenta a mano tiene que dar lo mismo');
});

test('el tiempo simulado nunca es menor que el teórico', () => {
  for (const [w, h, esp] of [[400, 300, 2], [100, 80, 1.5], [800, 600, 3]]) {
    const sh = makeShape(rect(0, 0, w, h));
    const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: esp, cantidad: 1 }, CTX);
    const v = cuttingSpeed(acero, esp, 3, r.corte.gasTipo);
    const teorico = (r.geometria.largoCorteMM / v) * 60;
    assert.ok(r.corte.tCorte >= teorico * 0.98,
      w + 'x' + h + ' en ' + esp + ' mm: simulado ' + r.corte.tCorte.toFixed(1) + 's contra ' + teorico.toFixed(1) + 's teóricos');
    assert.ok(r.corte.tCorte < teorico * 3, 'tampoco puede ser absurdamente más lento');
  }
});

test('los agujeros chicos frenan la máquina; los grandes no', () => {
  // La velocidad en un arco está limitada por la aceleración centrípeta:
  //   v = sqrt(a * R)
  // Con 1,2 G y 8.500 mm/min de material, el límite recién aparece cuando
  // R < v²/a ≈ 1,7 mm. Un agujero de Ø6 NO frena; uno de Ø2,5 sí.
  const lisa = makeShape(rect(0, 0, 300, 200));
  const grandes = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 8; j++) grandes.push(circle(15 + i * 30, 12 + j * 24, 3));
  const conGrandes = cotizarItem({ shape: makeShape(rect(0, 0, 300, 200), grandes), materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  const holes = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 8; j++) holes.push(circle(15 + i * 30, 12 + j * 24, 1.25));
  const perforada = makeShape(rect(0, 0, 300, 200), holes);
  const a = cotizarItem({ shape: lisa, materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  const b = cotizarItem({ shape: perforada, materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }, CTX);
  const caidaChicos = 1 - b.corte.vMediaEfectiva / a.corte.vMediaEfectiva;
  const caidaGrandes = 1 - conGrandes.corte.vMediaEfectiva / a.corte.vMediaEfectiva;
  // Medido: Ø6 cae 5 %, Ø2,5 cae 12 %, Ø1 cae 19 %. La caída es gradual
  // porque el promedio incluye los 1.400 mm de perímetro recto, que se
  // recorren a velocidad plena.
  assert.ok(caidaChicos > 0.09,
    'con 80 agujeros de Ø2,5 la velocidad media tiene que caer al menos 9 %, cayó '
      + (caidaChicos * 100).toFixed(0) + ' %');
  assert.ok(caidaGrandes < 0.07,
    'un agujero de Ø6 está por encima del umbral de curvatura: no debería penalizar más de 7 %, penalizó '
      + (caidaGrandes * 100).toFixed(0) + ' %');
  assert.ok(caidaChicos > caidaGrandes * 1.8,
    'los agujeros chicos tienen que frenar bastante más que los grandes');
  assert.ok(b.corte.penalizacion > a.corte.penalizacion);
});

test('el gas sale del caudal por el tiempo con el haz encendido', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const r = cotizarItem({ shape: sh, materialId: 'inox-304', espesor: 3, cantidad: 10, gas: 'N2' }, CTX);
  const horasHaz = (r.corte.tCorte + r.corte.tPierce + r.corte.tEntradas) / 3600;
  cerca(r.corte.gasM3, r.corte.gasCaudal * horasHaz, r.corte.gasM3 * 0.02,
    'm3 = caudal por horas de haz encendido');
  cerca(r.costos.gas, r.costos.gasM3 * r.costos.precioGasM3, 0.01);
});

test('el kilo entregado es el comprado dividido el aprovechamiento', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 30 }, CTX);
  const porKgEntregado = r.costos.material / r.geometria.pesoTotal;
  assert.ok(porKgEntregado > acero.precioKg,
    'el kilo entregado siempre cuesta más que el comprado: el recorte lo paga el taller');
  const esperado = acero.precioKg / (r.nesting.aprovechamiento || 1);
  cerca(porKgEntregado, esperado, esperado * 0.5,
    'entregado ' + porKgEntregado.toFixed(0) + '/kg con ' + (r.nesting.aprovechamiento * 100).toFixed(0) + ' % de aprovechamiento');
});

test('el precio se arma en el orden documentado', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 30 }, CTX);
  const c = r.costos;
  cerca(c.total, c.material + c.corte + c.preparacion + c.gas + c.plegado + c.acabado + c.procesos + c.ingenieria, 0.01);
  cerca(r.precio.lista, c.total * (1 + r.precio.margen / 100), 0.01);
  const conDesc = r.precio.lista * (1 - r.precio.descuentoPct / 100);
  const conIIBB = conDesc * (1 + r.precio.iibbPct / 100);
  assert.ok(Math.abs(r.precio.neto - conIIBB) <= (DEFAULT_CONFIG.comercial.redondeo || 1) + 1,
    'neto ' + r.precio.neto + ' debería salir de ' + conIIBB.toFixed(0) + ' más el redondeo');
});

test('en chapa fina el material domina el costo', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const r = cotizarItem({ shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 30 }, CTX);
  const peso = r.costos.material / r.costos.total;
  assert.ok(peso > 0.85, 'el material debería ser >85 % del costo en 2 mm, dio ' + (peso * 100).toFixed(0) + ' %');
});

test('cambiar el precio de la chapa mueve el precio casi en la misma proporción', () => {
  const sh = makeShape(rect(0, 0, 400, 300));
  const base = { shape: sh, materialId: 'acero-sae1010', espesor: 2, cantidad: 30 };
  const caro = {
    ...CTX,
    materiales: CTX.materiales.map((m) => (m.id === 'acero-sae1010' ? { ...m, precioKg: m.precioKg * 1.1 } : m)),
  };
  const a = cotizarItem(base, CTX);
  const b = cotizarItem(base, caro);
  const subida = (b.precio.neto / a.precio.neto - 1) * 100;
  assert.ok(subida > 7 && subida < 11,
    'subir la chapa 10 % debería subir el precio entre 7 y 11 %, subió ' + subida.toFixed(1) + ' %');
});

test('el desarrollo plegado coincide con la cuenta a mano', () => {
  const r = calcularDesarrollo([40, 100, 40], [90, 90], 2, acero, 16, 500);
  cerca(r.sumaCotas, 180, 1e-9);
  cerca(r.desarrollo, 180 - r.sumaBD, 1e-9);
  cerca(r.desarrollo, 172.25, 0.5, 'el desarrollo documentado es 172,25 mm');
  const p = r.pliegues[0];
  cerca(p.BD, 2 * p.OSSB - p.BA, 1e-9);
});

test('el tonelaje sale de la fórmula de plegado al aire', () => {
  const p = calcularPliegue(2, 90, acero, 16, 1000);
  const kNporMetro = (1.42 * acero.Rm * 2 * 2) / 16;
  cerca(p.toneladasPorMetro, kNporMetro / 9.80665, 0.01);
  cerca(p.toneladas, (p.toneladasPorMetro * 1000) / 1000, 0.01);
});

/* ================================================================== */
grupo('Paneles decorativos');

test('el motivo se reparte parejo y con margenes iguales', () => {
  /* Margenes iguales es lo que hace que un panel se vea hecho a proposito y
     no cortado donde llego. Y ningun motivo puede quedar cortado por la
     mitad en el borde. */
  const r = panelDecorativo(
    { ancho: 1200, alto: 2400, motivo: 'rombo', tamMotivo: 60, margen: 50 },
    { espesor: 1.5 }
  );
  const bb = shapeBBox(r.shape);
  cerca(bb.w, 1200, 0.01, 'el panel mide lo que se pidio');
  cerca(bb.h, 2400, 0.01);
  assert.ok(r.info.cols > 1 && r.info.filas > 1, 'tiene que entrar mas de uno');
  assert.equal(r.info.motivos, r.info.cols * r.info.filas);

  // Todos los calados adentro del borde liso
  for (const h of r.shape.holes) {
    const b = pathBBox(h);
    assert.ok(b.minX >= r.info.margen - 0.01, `un calado se sale por la izquierda: ${b.minX.toFixed(1)}`);
    assert.ok(b.minY >= r.info.margen - 0.01, 'un calado se sale por abajo');
    assert.ok(b.maxX <= bb.w - r.info.margen + 0.01, 'un calado se sale por la derecha');
    assert.ok(b.maxY <= bb.h - r.info.margen + 0.01, 'un calado se sale por arriba');
  }
});

test('el ligamento minimo se respeta aunque se pida menos', () => {
  /* Si el ligamento es muy chico, el calor de dos cortes vecinos se suma, se
     ablanda y el panel sale ondulado. No hay forma de enderezarlo despues. */
  cerca(ligamentoMinimo(1.5), 3, 1e-9);
  cerca(ligamentoMinimo(3), 6, 1e-9);
  cerca(ligamentoMinimo(0.5), 1.5, 1e-9, 'nunca menos de 1,5 mm');

  const r = panelDecorativo(
    { ancho: 1200, alto: 2400, motivo: 'circulo', tamMotivo: 60, separacion: 0.5 },
    { espesor: 3 }
  );
  assert.ok(r.info.ligamento >= 6 - 1e-6,
    `dio ${r.info.ligamento.toFixed(1)} mm y el minimo en 3 mm de chapa es 6`);
  assert.ok(r.avisos.some((x) => x.nivel === 'aviso' && /ligamento/i.test(x.msg)),
    'y tiene que avisar que lo subio, no corregirlo en silencio');
});

test('todos los motivos generan un panel cortable', () => {
  for (const m of MOTIVOS) {
    for (const patron of PATRONES) {
      const r = panelDecorativo(
        { ancho: 900, alto: 900, motivo: m.id, tamMotivo: 70, patron: patron.id },
        { espesor: 2 }
      );
      assert.ok(shapeArea(r.shape) > 0, `${m.nombre} en ${patron.nombre}: area cero`);
      assert.ok(r.info.motivos > 0, `${m.nombre} en ${patron.nombre}: no puso ningun calado`);
      assert.ok(r.info.caladoPct > 0 && r.info.caladoPct < 100,
        `${m.nombre}: calado ${r.info.caladoPct.toFixed(1)} % imposible`);
      assert.ok(!r.avisos.some((x) => x.nivel === 'error'), `${m.nombre} en ${patron.nombre} da error`);
    }
  }
});

test('un panel imposible lo dice en vez de devolver una chapa lisa', () => {
  const r = panelDecorativo({ ancho: 100, alto: 100, motivo: 'circulo', tamMotivo: 200 }, { espesor: 2 });
  assert.equal(r.info.motivos, 0);
  assert.ok(r.avisos.some((x) => x.nivel === 'error'), 'tiene que dar error');
  assert.ok(shapeArea(r.shape) > 0, 'y devolver la chapa entera, no algo roto');
});

test('se puede pedir por cantidad de columnas en vez de por tamano', () => {
  /* Es como se pide en el mostrador: "quiero seis columnas a lo ancho". */
  const tam = tamanioParaGrilla({ ancho: 1200, alto: 2400, cols: 6, filas: 12, margen: 50, separacion: 8 });
  assert.ok(tam > 0);
  const r = panelDecorativo(
    { ancho: 1200, alto: 2400, motivo: 'gota', tamMotivo: tam, margen: 50, separacion: 8 },
    { espesor: 2 }
  );
  assert.equal(r.info.cols, 6, `pidio 6 columnas y entraron ${r.info.cols}`);
  assert.equal(r.info.filas, 12, `pidio 12 filas y entraron ${r.info.filas}`);
});

/* ================================================================== */
grupo('Catalogo de medidas normalizadas');

test('todas las medidas del catalogo se construyen de verdad', () => {
  /* Es lo unico que hace real a un catalogo grande: si una medida no
     construye, es una entrada que alguien va a elegir y le va a fallar en el
     mostrador. Se verifican TODAS, en tres espesores. */
  const todas = variantes();
  assert.ok(todas.length > 250, `el catalogo tiene ${todas.length} medidas`);

  const fallan = [];
  for (const x of todas) {
    try {
      const p = construir(x.piezaId, paramsDeVariante(x), { espesor: 2, material: acero });
      if (!(shapeArea(p.shape) > 0)) throw new Error('area cero');
      const b = shapeBBox(p.shape);
      if (!(b.w > 0 && b.h > 0)) throw new Error('sin medida');
      const err = (p.avisos || []).find((z) => z.nivel === 'error');
      if (err) throw new Error(err.msg.slice(0, 60));
    } catch (e) {
      fallan.push(`${x.nombre}: ${e.message}`);
    }
  }
  assert.equal(fallan.length, 0, `no construyen:\n  ${fallan.slice(0, 8).join('\n  ')}`);
});

test('cada medida apunta a una familia que existe', () => {
  for (const x of variantes()) {
    assert.ok(getPieza(x.piezaId), `"${x.nombre}" apunta a la pieza inexistente "${x.piezaId}"`);
    assert.ok(x.nombre && x.nombre.length > 3, 'toda medida necesita un nombre de catalogo');
  }
});

test('las bridas DIN 2576 salen con la medida de la norma', () => {
  /* Una brida con el diametro exterior mal es una brida que no calza contra
     la otra. Se verifica contra la tabla de la norma. */
  const casos = [['DN50', 165], ['DN100', 220], ['DN150', 285], ['DN300', 445]];
  for (const [dn, ext] of casos) {
    const va = variantes().find((x) => x.piezaId === 'disco' && x.nombre.includes(dn));
    assert.ok(va, `falta la brida circular ${dn}`);
    const p = construir(va.piezaId, paramsDeVariante(va), { espesor: 3, material: acero });
    const b = shapeBBox(p.shape);
    cerca(b.w, ext, 0.5, `${dn}: el diametro exterior`);
    cerca(b.h, ext, 0.5, `${dn}: tiene que ser redonda`);
  }
});

test('las abrazaderas usan el diametro EXTERIOR real del cano', () => {
  /* El nominal en pulgadas NO es el diametro: un cano de 2" mide 60,3 mm. Una
     abrazadera hecha con 50,8 mm no entra. */
  const dos = variantes().find((x) => x.piezaId === 'abrazadera-cano' && x.nombre.includes('2"') && !x.nombre.includes('1/2'));
  assert.ok(dos, 'falta la abrazadera de 2 pulgadas');
  assert.ok(/60/.test(dos.nombre), `el nombre tiene que decir el diametro real: "${dos.nombre}"`);
  const p = construir(dos.piezaId, paramsDeVariante(dos), { espesor: 2, material: acero });
  assert.ok(p.info.radioNeutro > 30, 'el radio neutro tiene que salir del diametro exterior');
});

test('el catalogo se resume por grupo sin perder ninguna entrada', () => {
  const r = resumenCatalogo();
  assert.equal(r.total, r.familias + r.medidas);
  assert.equal(r.total, catalogo().length);
  const suma = r.grupos.reduce((a, g) => a + g.n, 0);
  assert.equal(suma, r.total, 'la suma por grupo tiene que dar el total');
});

/* ================================================================== */
grupo('Guillotina');

test('sólo un rectángulo pelado va a la guillotina', () => {
  /* La guillotina corta de lado a lado, recto y pasante. Mandarle algo que no
     puede hacer es parar la producción con la chapa ya comprada, así que la
     decisión se toma sobre la GEOMETRÍA y no sobre una bandera que alguien
     puso a mano y quedó vieja. */
  const apta = esRectangularPelada(makeShape(rect(0, 0, 400, 250)));
  assert.ok(apta.apta, 'un rectángulo pelado sí');
  cerca(apta.ancho, 400, 0.01);
  cerca(apta.alto, 250, 0.01);

  const casos = [
    ['con un agujero', makeShape(rect(0, 0, 400, 250), [circle(200, 125, 20)]), /agujero/i],
    ['con esquinas redondeadas', makeShape(rect(0, 0, 400, 250, 15)), /esquina|vértice/i],
    ['un triángulo', makeShape(polyline([[0, 0], [400, 0], [200, 250]], true)), /vértice|rectángulo/i],
    ['una L', makeShape(polyline([[0, 0], [400, 0], [400, 100], [150, 100], [150, 250], [0, 250]], true)), /vértice|escotadura|rectángulo/i],
  ];
  for (const [nombre, sh, patron] of casos) {
    const r = esRectangularPelada(sh);
    assert.ok(!r.apta, `${nombre} NO puede ir a la guillotina`);
    assert.ok(patron.test(r.motivo), `${nombre}: el motivo "${r.motivo}" tiene que explicar por qué`);
  }
});

test('la capacidad de la guillotina baja con la resistencia del material', () => {
  /* La capacidad se publica en acero dulce. Lo que limita es la fuerza, y la
     fuerza va con la resistencia: un inoxidable de Rm 620 se corta hasta
     bastante menos espesor que un acero de Rm 370. Ignorarlo es prometer un
     corte que la máquina no da. */
  const dulce = espesorMaximoGuillotina({ Rm: 370 });
  const inox = espesorMaximoGuillotina({ Rm: 620 });
  cerca(dulce, 6, 0.01, 'en acero dulce es la capacidad nominal');
  assert.ok(inox < dulce * 0.7, `en inox dio ${inox.toFixed(1)} mm y tiene que ser bastante menos que ${dulce}`);

  const placa = makeShape(rect(0, 0, 300, 200));
  const r = puedeGuillotinarse(placa, 5, { Rm: 620, nombre: 'Inox 304' });
  assert.ok(!r.apta, 'inox de 5 mm no entra en una guillotina de 6 mm en dulce');
  assert.ok(/supera/.test(r.motivo));
});

test('la guillotina corta por tiras: la serie no cuesta un golpe por lado', () => {
  /* Es lo que la hace barata en serie. Se corta la chapa en tiras (un golpe
     por tira) y después cada tira al largo (un golpe por pieza). Cuarenta
     piezas de una tira son cuarenta golpes, no ciento sesenta. */
  const chapa = { w: 3000, h: 1500 };
  const una = tiempoGuillotina(400, 250, 1, chapa, DEFAULT_GUILLOTINA);
  const cuarenta = tiempoGuillotina(400, 250, 40, chapa, DEFAULT_GUILLOTINA);
  assert.ok(cuarenta.golpes < 40 * 4, `dio ${cuarenta.golpes} golpes: no puede ser cuatro por pieza`);
  assert.ok(cuarenta.tProduccion / 40 < una.tProduccion, 'el tiempo por pieza tiene que bajar con la cantidad');
  assert.ok(cuarenta.tiras >= 1 && cuarenta.tiras <= 40);
});

test('el desarrollo de un plegado va a la guillotina y ahorra plata', () => {
  /* El caso real: el desarrollo de una bandeja o un peldaño es un rectángulo
     pelado. Cortarlo con el láser es pagar fuente, gas y perforaciones para
     hacer cuatro líneas rectas. */
  const CTXG = { ...CTX, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA, DEFAULT_GUILLOTINA] };
  const r = construir('bandeja-portacables', { perforada: false, diaUnion: 0 },
    { espesor: 1.5, material: acero });
  const item = {
    nombre: 'Bandeja', shape: r.shape, materialId: 'acero-sae1010',
    espesor: 1.5, cantidad: 20, plegado: r.plegado,
  };
  const auto = cotizarItem(item, CTXG);
  const forzadoLaser = cotizarItem({ ...item, corte: 'laser' }, CTXG);

  assert.equal(auto.costos.proceso, 'guillotina', 'un desarrollo pelado va a la guillotina');
  assert.equal(forzadoLaser.costos.proceso, 'laser', 'y se puede forzar el láser');
  assert.equal(auto.costos.gas, 0, 'la guillotina no consume gas');
  assert.ok(auto.costos.total < forzadoLaser.costos.total, 'y tiene que salir más barato');
  assert.ok(auto.costos.guillotina.ahorroPct > 30,
    `el ahorro dio ${auto.costos.guillotina.ahorroPct.toFixed(0)} % y en un rectángulo pelado tiene que ser grande`);
});

test('una placa lisa que se entrega tal cual sigue yendo al láser', () => {
  /* En automático la guillotina es para el DESARROLLO de una pieza que se
     pliega, no para cualquier rectángulo. El canto de guillotina deja rebaba:
     adentro de un perfil plegado no se ve, en una placa que se entrega sí. */
  const CTXG = { ...CTX, maquinas: [DEFAULT_MACHINE, DEFAULT_PLEGADORA, DEFAULT_GUILLOTINA] };
  const placa = { nombre: 'Placa', shape: makeShape(rect(0, 0, 400, 250)),
    materialId: 'acero-sae1010', espesor: 2, cantidad: 20 };
  const r = cotizarItem(placa, CTXG);
  assert.equal(r.costos.proceso, 'laser', 'sin pliegues se corta con láser');
  assert.ok(r.costos.guillotina.apta, 'pero el sistema igual informa que se podría');
  assert.ok(r.costos.guillotina.ahorro > 0, 'y cuánto se ahorraría si se decide');

  // Forzándola, se usa
  const forzada = cotizarItem({ ...placa, corte: 'guillotina' }, CTXG);
  assert.equal(forzada.costos.proceso, 'guillotina');
});

/* ================================================================== */
test('una pieza multiparte perfora una vez por contorno de CADA parte', () => {
  /* Un cartel de dos letras sueltas, una con agujero: tres contornos, tres
     perforaciones. Contar sólo los agujeros de la pieza "principal" cobraba
     una perforación y una entrada por todo el cartel. */
  const sh = makeShapeMulti([
    { outer: rect(0, 0, 100, 100), holes: [] },
    { outer: rect(200, 0, 100, 100), holes: [circle(250, 50, 20)] },
  ]);
  const acero = findMaterial(DEFAULT_MATERIALS, 'acero-sae1010');
  const t = tiempoCortePieza(sh, acero, 2);
  assert.equal(t.piercings, 3);
  assert.equal(t.piercings, shapePiercings(sh), 'corte y geometría cuentan lo mismo');
});

grupo('Segmentación de piezas mayores que la mesa');

test('una pieza que ya entra en la mesa devuelve el mismo formato que una segmentada', () => {
  /* La interfaz lee `plan.instrucciones` y `plan.juntas` sin preguntar. Este
     caso los omitía, y como el diálogo se evalúa aunque esté cerrado, importar
     un DXF rectangular de líneas dejaba toda la aplicación en negro. */
  const plan=segmentarPieza(makeShape(rect(0,0,320,180)),{espesor:2,mesa:{w:3000,h:1500}});
  assert.equal(plan.error,null);
  assert.equal(plan.segmentos.length,1);
  assert.ok(Array.isArray(plan.instrucciones));
  assert.ok(Array.isArray(plan.juntas));
});

test('divide una placa XXL en segmentos que entran y conservan el área', () => {
  const original=makeShape(rect(0,0,6200,1000));
  const plan=segmentarPieza(original,{espesor:3,mesa:{w:3000,h:1500}});
  assert.equal(plan.error,null);
  assert.equal(plan.segmentos.length,3);
  for(const s of plan.segmentos)assert.equal(auditarFabricabilidad(s,{espesor:3,mesa:{w:3000,h:1500}}).bloqueado,false);
  cerca(plan.segmentos.reduce((a,s)=>a+shapeArea(s),0),shapeArea(original),1e-4);
});

test('las dos piezas vecinas comparten exactamente el perfil de junta', () => {
  const plan=segmentarPieza(makeShape(rect(0,0,4000,1000)),{espesor:2,mesa:{w:3000,h:1500},profundidad:8,paso:80});
  assert.equal(plan.segmentos.length,2);
  const x=plan.juntas[0].valor;
  const sobre=(sh)=>flattenPath(sh.outer,0.05).filter((p)=>Math.abs(p[0]-x)<=8.001).map((p)=>p.map((v)=>Math.round(v*1000)/1000));
  const a=sobre(plan.segmentos[0]),b=sobre(plan.segmentos[1]);
  assert.ok(a.length>10&&b.length>10);
  assert.deepEqual(new Set(a.map(JSON.stringify)),new Set(b.map(JSON.stringify)));
});

test('mueve la junta para no atravesar un agujero', () => {
  const original=makeShape(rect(0,0,4000,1000),[circle(2000,500,80)]);
  const plan=segmentarPieza(original,{espesor:2,mesa:{w:3000,h:1500},seguridad:20});
  assert.equal(plan.error,null);
  assert.ok(Math.abs(plan.juntas[0].desplazamiento)>=100,'la junta sale de la zona del agujero');
});

test('no aproxima una curva grande para poder segmentarla', () => {
  const plan=segmentarPieza(makeShape(circle(0,0,2000)),{mesa:{w:3000,h:1500}});
  assert.match(plan.error,/no aproxima curvas/);
});

test('no segmenta automáticamente un desarrollo que después se pliega', () => {
  const shape=makeShape(rect(0,0,4000,1000));
  shape.pliegues=[{x1:2000,y1:0,x2:2000,y2:1000,angulo:90}];
  const plan=segmentarPieza(shape,{mesa:{w:3000,h:1500}});
  assert.match(plan.error,/rediseño de ingeniería/);
});

grupo('Auditoría geométrica antes del CAM');

test('una placa válida con agujeros pasa la auditoría', () => {
  const r = auditarFabricabilidad(makeShape(rect(0,0,300,200),[circle(70,70,10),circle(230,130,10)]),{espesor:2});
  assert.equal(r.bloqueado,false);
  assert.equal(r.metricas.agujeros,2);
});

test('bloquea un contorno que se cruza sobre sí mismo', () => {
  const moño=polyline([[0,0],[100,100],[0,100],[100,0]]);
  const r=auditarFabricabilidad(makeShape(moño));
  assert.ok(r.errores.some((x)=>x.codigo==='autointerseccion'));
});

test('bloquea agujeros fuera de la pieza y agujeros superpuestos', () => {
  const r=auditarFabricabilidad(makeShape(rect(0,0,100,100),[circle(95,50,10),circle(50,50,15),circle(60,50,15)]));
  assert.ok(r.errores.some((x)=>x.codigo==='agujero-fuera'));
  assert.ok(r.errores.some((x)=>x.codigo==='agujeros-superpuestos'));
});

test('un agujero menor a 1,2 veces el espesor se advierte pero no se inventa', () => {
  const r=auditarFabricabilidad(makeShape(rect(0,0,100,100),[circle(50,50,1)]),{espesor:2});
  assert.equal(r.bloqueado,false);
  assert.ok(r.avisos.some((x)=>x.codigo==='agujero-chico'));
});

test('la pieza puede entrar en la mesa girada y se bloquea si no entra de ningún modo', () => {
  assert.equal(auditarFabricabilidad(makeShape(rect(0,0,1400,2900)),{mesa:{w:3000,h:1500}}).bloqueado,false);
  assert.ok(auditarFabricabilidad(makeShape(rect(0,0,1600,3100)),{mesa:{w:3000,h:1500}}).errores.some((x)=>x.codigo==='fuera-mesa'));
});

test('un contorno abierto o discontinuo nunca sale como listo para cortar', () => {
  const abierto=polyline([[0,0],[100,0],[100,100]],false);
  assert.ok(auditarFabricabilidad(makeShape(abierto)).errores.some((x)=>x.codigo==='abierto'));
});

grupo('Planos del cliente: imagen y PDF');

/** Dibuja un plano sintético: placa 400×250 con dos agujeros Ø40. */
function planoDePrueba({ escala = 2, grueso = 3, ruido = 0, sombra = false } = {}) {
  const w = 400 * escala + 200;
  const h = 250 * escala + 200;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x, y, v) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const p = (y * w + x) * 4;
    data[p] = data[p + 1] = data[p + 2] = v;
    data[p + 3] = 255;
  };
  if (sombra) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(x, y, 255 - Math.round((x / w) * 90));
  }
  const ox = 100, oy = 100, W = 400 * escala, H = 250 * escala;
  for (let t = 0; t < grueso; t++) {
    for (let x = 0; x <= W; x++) { set(ox + x, oy + t, 20); set(ox + x, oy + H - t, 20); }
    for (let y = 0; y <= H; y++) { set(ox + t, oy + y, 20); set(ox + W - t, oy + y, 20); }
  }
  for (const [cxmm, cymm] of [[100, 125], [300, 125]]) {
    const cx = ox + cxmm * escala, cy = oy + cymm * escala, r = 20 * escala;
    for (let a = 0; a < 3600; a++) {
      const th = (a / 3600) * Math.PI * 2;
      for (let t = 0; t < grueso; t++) {
        set(Math.round(cx + (r - t) * Math.cos(th)), Math.round(cy + (r - t) * Math.sin(th)), 20);
      }
    }
  }
  if (ruido) {
    let s = 12345;
    const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let i = 0; i < w * h * ruido; i++) {
      set((rnd() * w) | 0, (rnd() * h) | 0, rnd() < 0.5 ? 60 : 230);
    }
  }
  return { width: w, height: h, data, anchoPiezaPx: W };
}

test('una línea dibujada da UN contorno, no dos', () => {
  /* Es el error que hace que todo lo demás falle: una línea tiene grosor, así
     que el trazado devuelve el borde de afuera y el de adentro. Sin juntarlos,
     una placa con dos agujeros da seis contornos, los agujeros se convierten
     en piezas y el largo de corte sale al doble. */
  const img = planoDePrueba();
  const r = vectorizar(img);
  assert.equal(r.contornos.length, 3, `dieron ${r.contornos.length} contornos y son 3: la placa y dos agujeros`);
  assert.ok(r.grosorLineaPx >= 2, 'tiene que medir el grosor del trazo');
  // Los dos agujeros se reconocen como círculos y no como polígonos
  const circulos = r.contornos.filter((c) => c.circulo);
  assert.equal(circulos.length, 2, 'los agujeros redondos tienen que salir como círculos');
});

test('la pieza vectorizada mide lo que dice el plano', () => {
  /* La prueba que importa: si las medidas no salen, se corta otra pieza. Se
     verifica en cuatro condiciones distintas porque una foto de taller no es
     un escaneo de laboratorio. */
  const casos = [
    ['limpio', { }],
    ['con ruido', { ruido: 0.004 }],
    ['foto con sombra', { sombra: true }],
    ['baja resolución', { escala: 1 }],
    ['línea gruesa', { grueso: 6 }],
  ];
  for (const [nombre, opts] of casos) {
    const img = planoDePrueba(opts);
    const r = vectorizar(img);
    const mmPorPx = escalaDesdeReferencia(img.anchoPiezaPx, 400);
    const p = aPieza(r.contornos, mmPorPx, { altoImagen: img.height });
    const bb = shapeBBox(p.shape);

    cerca(bb.w, 400, 400 * 0.02, `${nombre}: el ancho`);
    cerca(bb.h, 250, 250 * 0.02, `${nombre}: el alto`);
    assert.equal(p.agujeros, 2, `${nombre}: tienen que salir los dos agujeros`);

    // Área: rectángulo menos los dos círculos
    const esperada = 400 * 250 - 2 * Math.PI * 20 * 20;
    cerca(shapeArea(p.shape), esperada, esperada * 0.04, `${nombre}: el área`);
  }
});

test('sin escala no hay pieza: no se inventa una medida', () => {
  /* Una imagen tiene píxeles, no milímetros. Inventar la escala sería cotizar
     una pieza que no es la que el cliente pidió, y eso se descubre con la
     chapa ya cortada. */
  const r = vectorizar(planoDePrueba());
  assert.throws(() => aPieza(r.contornos, 0), /escala/i);
  assert.throws(() => aPieza(r.contornos, undefined), /escala/i);
  assert.equal(escalaDesdeReferencia(0, 400), null);
  assert.equal(escalaDesdeReferencia(800, 0), null);
});

test('la pieza vectorizada sale derecha, no espejada', () => {
  /* El eje Y de una imagen crece hacia abajo y el de un plano hacia arriba.
     Sin espejar, una pieza asimétrica se corta al revés — y eso no se nota
     hasta que no encastra. Se verifica con un agujero descentrado. */
  const img = planoDePrueba();
  // El agujero de la izquierda está a 100 mm del borde izquierdo y a 125 del piso
  const r = vectorizar(img);
  const mmPorPx = escalaDesdeReferencia(img.anchoPiezaPx, 400);
  const p = aPieza(r.contornos, mmPorPx, { altoImagen: img.height });
  /* La pieza se lleva al origen al normalizarla, así que los agujeros se
     miden contra el borde de la PLACA (el contorno más grande) y no contra
     el borde de la imagen. */
  const placa = r.contornos[0].bbox;
  const centros = r.contornos
    .filter((c) => c.circulo)
    .map((c) => ({
      x: (c.circulo.cx - placa.x) * mmPorPx,
      // Desde abajo: es el sentido del plano, no el de la imagen
      y: (placa.y + placa.h - c.circulo.cy) * mmPorPx,
    }))
    .sort((a, b) => a.x - b.x);
  cerca(centros[0].x, 100, 8, 'el agujero izquierdo en X');
  cerca(centros[0].y, 125, 8, 'el agujero izquierdo en Y');
  cerca(centros[1].x, 300, 8, 'el agujero derecho en X');
});

test('la vectorización avisa cuando no encuentra nada', () => {
  const blanco = { width: 200, height: 200, data: new Uint8ClampedArray(200 * 200 * 4).fill(255) };
  const r = vectorizar(blanco);
  assert.equal(r.contornos.length, 0);
  assert.ok(r.avisos.some((a) => a.nivel === 'error'), 'una hoja en blanco tiene que dar error, no una pieza vacía');
});

test('el PDF vectorial da la medida exacta, sin calibrar', () => {
  /* Un PDF exportado del CAD trae la geometría en unidades reales. Ahí no hay
     que estimar nada: si el sistema no lo aprovechara, estaríamos degradando
     un dato exacto a uno medido a ojo. */
  const P = 1 / MM_POR_PUNTO;
  const doc = new PDF({ ancho: 595.28, alto: 841.89, margen: 20 });
  doc.hex('#000000', true);
  doc.rect(50, 50, 400 * P, 250 * P, 'S');
  doc.rect(50 + 80 * P, 50 + 105 * P, 40 * P, 40 * P, 'S');
  doc.rect(50 + 280 * P, 50 + 105 * P, 40 * P, 40 * P, 'S');

  return leerPlanoPDF(doc.save()).then((r) => {
    assert.ok(r.vectorial, 'tiene que reconocerlo como vectorial');
    assert.equal(r.contornos.length, 3);
    const p = planoAPieza(r.contornos);
    const bb = shapeBBox(p.shape);
    cerca(bb.w, 400, 0.01, 'el ancho sale exacto');
    cerca(bb.h, 250, 0.01, 'el alto sale exacto');
    assert.equal(p.agujeros, 2);
    /* El generador de PDF de prueba escribe coordenadas con 2 decimales de
       punto: ±0,005 pt = ±0,0018 mm por coordenada. Sobre el perímetro de la
       placa y los dos agujeros (~1.940 mm) eso da hasta ~3,5 mm² de área, así
       que pedir 0,1 mm² era exigirle al lector más precisión de la que trae el
       archivo. El fallo estuvo escondido porque `test()` no esperaba promesas.
       El lector sí es exacto: ancho y alto salen a 0,01 mm. */
    cerca(shapeArea(p.shape), 400 * 250 - 2 * 40 * 40, 3.5, 'el área sale exacta a la precisión del PDF');
  });
});

test('un PDF sin vectores lo dice en vez de devolver una pieza vacía', () => {
  const doc = new PDF({ ancho: 300, alto: 300, margen: 10 });
  doc.texto(20, 20, 'Esto es sólo texto', { size: 12 });
  return leerPlanoPDF(doc.save()).then((r) => {
    assert.equal(r.contornos.length, 0);
    assert.ok(!r.vectorial);
    assert.ok(
      r.avisos.some((a) => a.nivel === 'error' && /imagen/i.test(a.msg)),
      'tiene que mandar al camino de la imagen'
    );
  });
});

/* ================================================================== */
grupo('Envío del presupuesto');

test('el teléfono argentino se normaliza al formato de WhatsApp', () => {
  /* Es la parte que parece trivial y no lo es. Con el 15 puesto, el enlace
     abre un chat con un número que no existe y el mensaje se pierde SIN QUE
     NADIE SE ENTERE — peor que fallar, porque uno cree que lo mandó. */
  const casos = [
    ['0380 15 4123456', '5493804123456', 'La Rioja, como se escribe en una agenda'],
    ['380 15 4123456', '5493804123456', 'sin el 0 de larga distancia'],
    ['3804123456', '5493804123456', 'ya sin 15 ni 0'],
    ['+54 9 380 412-3456', '5493804123456', 'internacional completo'],
    ['54 9 380 4123456', '5493804123456', 'sin el +'],
    ['011 15 5555-4444', '5491155554444', 'área de 2 dígitos'],
    ['11 5555 4444', '5491155554444', 'CABA directo'],
    ['02954 15 456789', '5492954456789', 'área de 4 dígitos'],
    ['+55 11 91234-5678', '5511912345678', 'brasileño: no se toca'],
  ];
  for (const [entrada, esperado, nota] of casos) {
    assert.equal(telefonoWhatsApp(entrada), esperado, `${nota}: "${entrada}"`);
  }
  // Lo que no es un teléfono no puede devolver algo que parezca uno
  for (const basura of ['', null, undefined, 'hola', '123', '  ']) {
    assert.equal(telefonoWhatsApp(basura), null, `"${basura}" no es un teléfono`);
  }
});

test('el mensaje que se manda no revela nada nuestro', () => {
  /* Misma regla que el PDF: el mensaje sale hacia el cliente, así que no
     puede llevar costo, margen, tiempo de máquina ni chapas. */
  const coti = cotizarPresupuesto({
    items: [
      { nombre: 'Base', shape: makeShape(rect(0, 0, 300, 200)), materialId: 'acero-sae1010', espesor: 3, cantidad: 40 },
      { nombre: 'Tapa', shape: makeShape(rect(0, 0, 310, 210)), materialId: 'acero-sae1010', espesor: 3, cantidad: 20 },
    ],
  }, CTX);
  const msg = mensajePresupuesto({
    presupuesto: { numero: '2026-0007', cliente: { nombre: 'Metalúrgica del Sur SRL' } },
    cotizacion: coti, config: DEFAULT_CONFIG,
  });
  for (const palabra of ['margen', 'utilidad', 'costo', 'chapa', 'máquina', 'aprovecha']) {
    assert.ok(!msg.toLowerCase().includes(palabra), `el mensaje no puede decir "${palabra}"`);
  }
  const costoFmt = Math.round(coti.items[0].costos.total).toLocaleString('es-AR');
  assert.ok(!msg.includes(costoFmt), 'el costo no puede aparecer en el mensaje');

  // Y sí tiene que llevar lo que el cliente necesita para decidir
  assert.ok(msg.includes('2026-0007'), 'el número del presupuesto');
  assert.ok(msg.includes(Math.round(coti.resumen.total).toLocaleString('es-AR')), 'el total');
  assert.ok(/Metalúrgica/.test(msg), 'el saludo con el nombre del cliente');
});

test('el enlace de WhatsApp avisa cuando no pudo interpretar el teléfono', () => {
  /* Si no se puede armar el número, abrir WhatsApp igual sirve (se elige el
     contacto a mano) pero HAY que decirlo: si no, parece que el sistema eligió
     el contacto solo y el mensaje se manda a cualquiera. */
  const bueno = enlaceWhatsApp({ telefono: '0380 15 4123456', mensaje: 'hola' });
  assert.equal(bueno.telefono, '5493804123456');
  assert.equal(bueno.aviso, null);
  assert.ok(bueno.url.startsWith('https://wa.me/5493804123456?text='));

  const malo = enlaceWhatsApp({ telefono: 'no es un tel', mensaje: 'hola' });
  assert.equal(malo.telefono, null);
  assert.ok(malo.aviso, 'un teléfono ilegible tiene que avisar');
  assert.ok(malo.url.startsWith('https://wa.me/?text='), 'y aun así abrir WhatsApp con el mensaje');

  // El mensaje viaja escapado: un & o un # crudo cortarían la URL
  const raro = enlaceWhatsApp({ telefono: '3804123456', mensaje: 'Chapa #4 & plegado 90°' });
  assert.ok(!raro.url.includes('#') && !raro.url.includes(' '), 'el mensaje tiene que ir escapado');
  assert.equal(decodeURIComponent(raro.url.split('text=')[1]), 'Chapa #4 & plegado 90°');
});

/* ================================================================== */
grupo('Lista de compra de material');

test('las chapas a comprar coinciden con las que se van a cortar', () => {
  /* Si la lista de compra dice un número y el nesting otro, se para la
     máquina a mitad del trabajo. Los grupos compartidos se cuentan una sola
     vez, igual que en `cotizarPresupuesto()`. */
  const coti = cotizarPresupuesto({
    items: [
      { nombre: 'Base', shape: makeShape(rect(0, 0, 300, 200), [circle(30, 30, 6)]), materialId: 'acero-sae1010', espesor: 3, cantidad: 40 },
      { nombre: 'Tapa', shape: makeShape(rect(0, 0, 310, 210)), materialId: 'acero-sae1010', espesor: 3, cantidad: 20 },
      { nombre: 'Frente', shape: makeShape(rect(0, 0, 500, 400)), materialId: 'inox-304', espesor: 1.5, cantidad: 12 },
    ],
  }, CTX);
  const lista = listaDeCompra(coti, CTX);

  const suma = lista.lineas.reduce((a, l) => a + l.chapas, 0);
  assert.equal(suma, coti.resumen.chapasTotal,
    `la lista pide ${suma} chapas y el presupuesto cotiza ${coti.resumen.chapasTotal}`);

  // Base y Tapa comparten material, espesor y chapa: van en una sola línea
  assert.equal(lista.lineas.length, 2, 'dos materiales distintos, dos líneas de compra');
  const linea = lista.lineas.find((l) => l.espesor === 3);
  assert.equal(linea.items.length, 2, 'los dos ítems de 3 mm van en la misma compra');
});

test('la lista sólo pide chapas enteras y el costo cierra', () => {
  const coti = cotizarPresupuesto({
    items: [{ nombre: 'Chica', shape: makeShape(rect(0, 0, 100, 80)), materialId: 'acero-sae1010', espesor: 2, cantidad: 3 }],
  }, CTX);
  const lista = listaDeCompra(coti, CTX);
  const l = lista.lineas[0];
  assert.equal(l.chapas, Math.round(l.chapas), 'el proveedor no vende media chapa');
  assert.ok(l.chapas >= 1, 'aunque el trabajo sea chico hay que comprar una chapa');
  cerca(l.costoTotal, l.pesoChapa * l.precioKg * l.chapas, 0.01, 'el costo es peso × precio × chapas');
  cerca(lista.total, lista.lineas.reduce((a, x) => a + x.costoTotal, 0), 0.01);

  // Tres piezas chicas en una chapa entera: el retazo tiene que ser enorme
  assert.ok(l.retazoM2 > 2, `un trabajo chico deja retazo grande, dio ${l.retazoM2.toFixed(2)} m²`);
  /* Y para un trabajo así el consejo NO puede ser "comprá una chapa nueva":
     sale del retazero, que es exactamente por lo que el cotizador lo cobra
     por área consumida y no por chapa entera. */
  assert.ok(l.desdeRetazo, 'tres piezas chicas salen de un retazo');
  assert.ok(lista.avisos.some((a) => /retazero/.test(a.msg)), 'y el aviso tiene que mandarlo al retazero');
  assert.ok(l.costoConsumido < l.costoTotal / 10, 'consume una fracción mínima de la chapa');
});

test('la relación material/venta se mide contra lo consumido, no contra la chapa entera', () => {
  /* Medirlo contra la chapa entera daba 2.685 % en una pieza suelta. Un
     número así no lo mira nadie dos veces, y el dato que tiene que dar es si
     el anticipo alcanza para comprar el material. */
  const coti = cotizarPresupuesto({
    items: [{ nombre: 'Suelta', shape: makeShape(rect(0, 0, 200, 150)), materialId: 'acero-sae1010', espesor: 2, cantidad: 1 }],
  }, CTX);
  const lista = listaDeCompra(coti, CTX);
  assert.ok(lista.sobreVenta < 1.5, `dio ${(lista.sobreVenta * 100).toFixed(0)} %, sigue midiendo la chapa entera`);
  assert.ok(lista.consumido < lista.total, 'lo consumido tiene que ser menos que la chapa entera');
});

test('avisa cuando comprar el material se come la venta', () => {
  /* Es el dato que decide si el anticipo alcanza para comprar: con la compra
     al 80 % de la venta, un anticipo del 50 % no cubre la chapa. */
  const coti = cotizarPresupuesto({
    items: [{ nombre: 'Placa gruesa', shape: makeShape(rect(0, 0, 200, 150)), materialId: 'acero-sae1010', espesor: 12, cantidad: 2 }],
  }, CTX);
  const lista = listaDeCompra(coti, CTX);
  assert.ok(lista.sobreVenta > 0, 'tiene que informar la relación compra/venta');
  assert.ok(Number.isFinite(lista.pesoTotal) && lista.pesoTotal > 0);
});

/* ================================================================== */
grupo('Trazabilidad del precio');

test('la explicación cubre todos los costos que se cobran', () => {
  /* Si un costo se cobra pero no aparece en la explicación, el precio tiene
     una parte que no se puede defender ni auditar. La suma de los bloques
     tiene que dar exactamente el costo total. */
  const item = {
    nombre: 'Ménsula',
    shape: makeShape(rect(0, 0, 300, 200, 8), [circle(40, 40, 6), circle(260, 160, 6)]),
    materialId: 'inox-304', espesor: 2, cantidad: 25,
    plegado: { pliegues: 2, largoPliegue: 200, angulo: 90 },
    acabadoId: 'pulido',
    ingenieriaHoras: 1.5,
  };
  const r = cotizarItem(item, CTX);
  const exp = explicarItem(r, CTX);
  const suma = exp.bloques.filter((b) => b.importe > 0).reduce((a, b) => a + b.importe, 0);
  cerca(suma, r.costos.total, r.costos.total * 1e-9, 'los bloques tienen que sumar el costo total');

  // Y la cadena tiene que terminar en el precio que efectivamente se cobra
  const final = exp.cadena[exp.cadena.length - 1];
  cerca(final.valor, r.precio.neto, 0.01, 'la cadena tiene que cerrar en el neto');
  assert.ok(exp.resumen.participacion[0].pct >= exp.resumen.participacion.at(-1).pct,
    'la participación tiene que venir ordenada de mayor a menor');
});

test('la explicación no inventa números: sale toda del resultado ya cotizado', () => {
  // Se cotiza dos veces con parámetros distintos y la explicación tiene que
  // seguir a la cotización, no a un cálculo propio que se desincronice.
  for (const margen of [20, 45, 80]) {
    const r = cotizarItem({
      nombre: 'Placa', shape: makeShape(rect(0, 0, 200, 150)),
      materialId: 'acero-sae1010', espesor: 2, cantidad: 10, margen,
    }, CTX);
    const exp = explicarItem(r, CTX);
    const linea = exp.cadena.find((c) => c.etiqueta.startsWith('Margen'));
    assert.ok(linea.etiqueta.includes(String(margen)), `el margen ${margen} tiene que figurar tal cual`);
    cerca(linea.valor, r.precio.lista, 0.01);
  }
});

test('el texto exportable esconde el margen salvo que se lo pida explícitamente', () => {
  /* Es el mismo criterio que el PDF: la cuenta abierta es una herramienta de
     mostrador, no algo que salga hacia el cliente con la ganancia adentro. */
  const r = cotizarItem({
    nombre: 'Placa', shape: makeShape(rect(0, 0, 200, 150)),
    materialId: 'acero-sae1010', espesor: 2, cantidad: 10,
  }, CTX);
  const exp = explicarItem(r, CTX);
  const publico = explicacionEnTexto(exp, { incluirInterno: false });
  const interno = explicacionEnTexto(exp, { incluirInterno: true });
  assert.ok(!/Margen/i.test(publico), 'el texto público no puede nombrar el margen');
  assert.ok(/Margen/i.test(interno), 'el interno sí');
  assert.ok(publico.includes('Precio final'), 'el público igual muestra el precio');
});

/* ================================================================== */
grupo("Tarifario");

const {
  generarTarifario, evaluarTarifaPlana, techoDeTarifa, rangoRecomendado,
  sensibilidadChapa, sensibilidadAprovechamiento, BANDAS, BASES,
} = await import('../src/core/tarifario.js');

test('la explicación de la tarifa usa la base pedida', () => {
  const tar = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const fila = tar.filas.find((f) => !f.error);
  for (const [base, unidad, campo] of [['m2', 'm²', 'precioM2'], ['kg', 'kg', 'precioKg'], ['metro', 'm de corte', 'precioMetro']]) {
    const e = explicarTarifa(fila.bandas.simple, { base, espesor: fila.espesor, banda: 'simple', margen: tar.margen });
    assert.ok(e.titulo.includes(unidad), `${base}: el título tiene que decir "${unidad}"`);
    cerca(e.importe, fila.bandas.simple[campo], 0.01, `${base}: el importe tiene que ser el de esa base`);
    assert.ok(e.pasos.length >= 3, `${base}: la explicación quedó demasiado corta`);
  }
});


test('genera una fila por espesor y una columna por banda', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  assert.equal(t.filas.length, acero.espesores.length);
  for (const f of t.filas) {
    if (f.error) continue;
    for (const b of BANDAS) {
      assert.ok(f.bandas[b.id], `falta la banda ${b.id} en ${f.espesor} mm`);
      assert.ok(f.bandas[b.id].precioM2 > 0);
    }
  }
});

test('a más espesor, más caro el m²', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const validas = t.filas.filter((f) => !f.error);
  for (let i = 1; i < validas.length; i++) {
    assert.ok(
      validas[i].bandas.media.precioM2 > validas[i - 1].bandas.media.precioM2,
      `${validas[i].espesor} mm no es más caro que ${validas[i - 1].espesor} mm`
    );
  }
});

test('a más densidad de corte, más caro el m²', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const f = t.filas.find((x) => x.espesor === 2 && !x.error);
  assert.ok(f);
  assert.ok(f.bandas.simple.precioM2 < f.bandas.media.precioM2);
  assert.ok(f.bandas.media.precioM2 < f.bandas.compleja.precioM2);
  assert.ok(f.bandas.compleja.precioM2 < f.bandas.perforada.precioM2);
});

test('sin material el precio es menor que con material', () => {
  const con = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem, conMaterial: true });
  const sin = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem, conMaterial: false });
  const fc = con.filas.find((f) => f.espesor === 2);
  const fs = sin.filas.find((f) => f.espesor === 2);
  assert.ok(fs.bandas.media.precioM2 < fc.bandas.media.precioM2,
    'si el cliente trae la chapa tiene que salir más barato');
  // La diferencia tiene que ser del orden del material
  const dif = fc.bandas.media.precioM2 - fs.bandas.media.precioM2;
  cerca(dif, fc.bandas.media.materialM2 * 1.45 * 1.03, fc.bandas.media.materialM2 * 0.35,
    'la diferencia debería ser el material más su margen');
});

test('el material domina el costo en chapa fina', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const fino = t.filas.find((f) => f.espesor === 1.2);
  const d = fino.bandas.simple;
  const pesoMaterial = d.materialM2 / d.costoM2;
  assert.ok(pesoMaterial > 0.8,
    `en 1,2 mm simple el material debería ser >80 % del costo, dio ${(pesoMaterial * 100).toFixed(0)} %`);
});

test('una tarifa plana deja de convenir a partir de cierto espesor', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const ev = evaluarTarifaPlana(t, 90000);
  assert.ok(ev.primerEspesorAPerdida, 'con $90.000/m² tiene que haber un espesor donde se pierda');
  // En chapa fina y simple tiene que estar sano
  const fino = ev.filas.find((f) => f.espesor === 1.2);
  assert.equal(fino.bandas.simple.estado, 'sano');
  // En chapa gruesa tiene que estar en pérdida
  const grueso = ev.filas.find((f) => f.espesor === 6);
  assert.equal(grueso.bandas.simple.estado, 'perdida');
});

test('el techo de la tarifa baja cuando sube la densidad', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const techoSimple = techoDeTarifa(t, 90000, 'simple');
  const techoCompleja = techoDeTarifa(t, 90000, 'compleja');
  assert.ok(techoSimple != null, 'con $90.000 tiene que haber techo en simple');
  assert.ok(techoCompleja <= techoSimple,
    'una pieza compleja no puede tolerar más espesor que una simple a la misma tarifa');
});

test('una tarifa más alta corre el techo hacia arriba', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  assert.ok(techoDeTarifa(t, 200000, 'media') > techoDeTarifa(t, 90000, 'media'));
});

test('calcula las tres bases y son coherentes entre sí', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const f = t.filas.find((x) => x.espesor === 2 && !x.error);
  const d = f.bandas.simple;
  // costoM2 = costoKg × kg/m²  (la misma plata mirada de dos maneras)
  cerca(d.costoM2, d.costoKg * f.kgPorM2, d.costoM2 * 0.01,
    'el costo por m² y por kg tienen que ser el mismo número en otra unidad');
  // costoMetro × metros por m² = costoM2
  cerca(d.costoMetro * d.metrosCorteM2, d.costoM2, d.costoM2 * 0.08,
    'el costo por metro de corte tiene que cerrar con el costo por m²');
  for (const c of ['precioM2', 'precioKg', 'precioMetro', 'minimoM2', 'minimoKg', 'minimoMetro']) {
    assert.ok(d[c] > 0, `falta ${c}`);
  }
});

test('el precio siempre está por encima del piso', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem, margen: 45 });
  for (const f of t.filas.filter((x) => !x.error)) {
    for (const b of BANDAS) {
      const d = f.bandas[b.id];
      assert.ok(d.precioKg > d.minimoKg, `${f.espesor} mm ${b.id}: el precio no puede estar por debajo del piso`);
      assert.ok(d.precioM2 > d.minimoM2);
    }
  }
});

test('cobrar por kilo es estable con el espesor y por m² no', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const rKg = rangoRecomendado(t, 'kg', 'simple');
  const rM2 = rangoRecomendado(t, 'm2', 'simple');
  assert.ok(rKg.dispersion < 1.5,
    `el $/kg debería variar poco entre espesores, varió ${rKg.dispersion.toFixed(2)}×`);
  assert.ok(rM2.dispersion > 5,
    `el $/m² tiene que variar mucho entre espesores, varió ${rM2.dispersion.toFixed(2)}×`);
  assert.ok(rM2.dispersion > rKg.dispersion * 4,
    'la diferencia entre las dos bases es el hallazgo: una tarifa plana por kg es mucho más sostenible');
});

test('el kilo entregado cuesta más que el kilo comprado, por el recorte', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const d = t.filas.find((f) => f.espesor === 2 && !f.error).bandas.simple;
  assert.ok(d.materialKg > t.material.precioKg,
    `el material por kg entregado (${d.materialKg.toFixed(0)}) tiene que superar al de compra (${t.material.precioKg})`);
  // Y la diferencia tiene que explicarse por el aprovechamiento
  cerca(d.materialKg * (d.aprovechamiento ?? 1), t.material.precioKg, t.material.precioKg * 0.25,
    'la diferencia entre kilo comprado y kilo entregado es el aprovechamiento');
});

test('detecta una tarifa por kilo que no cubre el costo', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const barata = evaluarTarifaPlana(t, 3800, 'kg');
  assert.equal(barata.veredicto, 'todo-perdida',
    'con la chapa a 2.950 el kilo, cobrar 3.800 no cubre ni el material con su recorte');
  assert.equal(barata.casosEnPerdida, barata.casos);

  // A $12.000 el kilo ya cierra casi todo, pero todavía no la chapa perforada
  // gruesa: un kilo de rejilla de 20 mm lleva muchísimo corte por kilo.
  const casi = evaluarTarifaPlana(t, 12000, 'kg');
  assert.equal(casi.veredicto, 'parcial');
  assert.ok(casi.casosEnPerdida > 0 && casi.casosEnPerdida < casi.casos / 4);

  const sana = evaluarTarifaPlana(t, 20000, 'kg');
  assert.equal(sana.veredicto, 'sana');
  assert.equal(sana.casosEnPerdida, 0);
});

test('la sensibilidad al precio de la chapa va en el sentido correcto', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const s = sensibilidadChapa(t, 3800, 'kg', 'simple');
  assert.ok(s.length >= 4);
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].precioChapa > s[i - 1].precioChapa, 'la tabla va de más barato a más caro');
    assert.ok(s[i].utilidadPct < s[i - 1].utilidadPct, 'si la chapa sube, la utilidad baja');
  }
  assert.ok(s.some((x) => x.esActual), 'tiene que marcar el precio que está cargado hoy');
});

test('la sensibilidad al aprovechamiento va en el sentido correcto', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  const s = sensibilidadAprovechamiento(t, 3800, 'kg', 'simple');
  assert.ok(s.length >= 4);
  for (let i = 1; i < s.length; i++) {
    assert.ok(s[i].aprovechamiento > s[i - 1].aprovechamiento);
    assert.ok(s[i].utilidadPct > s[i - 1].utilidadPct,
      'aprovechar mejor la chapa tiene que mejorar la utilidad');
    assert.ok(s[i].material < s[i - 1].material, 'y bajar el material por unidad entregada');
  }
});

test('el techo de la tarifa funciona en las tres bases', () => {
  const t = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem });
  // Por m²: con 90.000 hay techo en chapa fina
  assert.ok(techoDeTarifa(t, 90000, 'simple', 30, 'm2') != null);
  // Por kg: con 3.800 no hay techo en ningún espesor
  assert.equal(techoDeTarifa(t, 3800, 'simple', 30, 'kg'), null,
    'una tarifa que no cubre el costo no puede tener techo');
  // Con un valor sano sí
  assert.ok(techoDeTarifa(t, 12000, 'simple', 30, 'kg') != null);
});

test('sin material el precio por kg baja', () => {
  const con = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem, conMaterial: true });
  const sin = generarTarifario(CTX, { materialId: 'acero-sae1010', cotizarItem, conMaterial: false });
  const dc = con.filas.find((f) => f.espesor === 2).bandas.media;
  const ds = sin.filas.find((f) => f.espesor === 2).bandas.media;
  assert.ok(ds.precioKg < dc.precioKg * 0.5,
    'si el cliente trae la chapa, el precio por kilo tiene que bajar muchísimo: el material es casi todo');
});

test('el tarifario no inventa espesores que la máquina no corta', () => {
  const t = generarTarifario(CTX, { materialId: 'inox-304', cotizarItem, espesores: [3, 12, 20] });
  const f20 = t.filas.find((x) => x.espesor === 20);
  assert.ok(f20.error, 'inox de 20 mm a 3 kW tiene que dar error, no precio');
  const f3 = t.filas.find((x) => x.espesor === 3);
  assert.ok(!f3.error && f3.bandas.media.precioM2 > 0);
});

/* ================================================================== */
/* ================================================================== */
grupo('Cadena óptica: fuente y cabezal');

test('el punto focal es la ampliación de la fibra, no una estimación', () => {
  /* Óptica geométrica pura: el cabezal proyecta la punta de la fibra sobre la
     chapa. 50 µm con colimador 100 y foco 150 dan 75 µm. */
  cerca(diametroPunto({ nucleoFibraUM: 50, colimadorMM: 100, focoMM: 150 }), 75, 1e-9);
  cerca(diametroPunto({ nucleoFibraUM: 100, colimadorMM: 100, focoMM: 125 }), 125, 1e-9);
  // Más foco, punto más grande: corta más grueso y pierde detalle fino.
  const corto = diametroPunto({ nucleoFibraUM: 50, colimadorMM: 100, focoMM: 125 });
  const largo = diametroPunto({ nucleoFibraUM: 50, colimadorMM: 100, focoMM: 200 });
  assert.ok(largo > corto);
});

test('sin los tres datos no se inventa un punto focal', () => {
  assert.equal(diametroPunto({ nucleoFibraUM: 50, colimadorMM: 100 }), null);
  assert.equal(diametroPunto({}), null);
  assert.equal(diametroPunto({ nucleoFibraUM: 0, colimadorMM: 100, focoMM: 150 }), null);
});

test('la sangría medida le gana siempre a la estimada', () => {
  /* La regla del proyecto: un número que alguien midió vale más que uno que
     el sistema dedujo, y hay que poder distinguirlos en pantalla. */
  const optica = { nucleoFibraUM: 50, colimadorMM: 100, focoMM: 150 };
  const est = sangria({ optica }, 3, 'N2');
  assert.equal(est.origen, 'estimada');
  const med = sangria({ optica: { ...optica, sangriaMedida: 0.18 } }, 3, 'N2');
  assert.equal(med.origen, 'medida');
  assert.equal(med.mm, 0.18);
});

test('sin óptica cargada la sangría dice que no sabe', () => {
  const r = sangria({}, 3, 'N2');
  assert.equal(r.mm, null);
  assert.equal(r.origen, 'sin datos');
});

test('la sangría nunca es menor que el punto focal y crece con el espesor', () => {
  const optica = { nucleoFibraUM: 50, colimadorMM: 100, focoMM: 150 }; // 75 µm
  const fino = sangria({ optica }, 1, 'N2').mm;
  const grueso = sangria({ optica }, 10, 'N2').mm;
  assert.ok(fino >= 0.075, 'el punto es el piso físico');
  assert.ok(grueso > fino);
  // El oxígeno ensancha más: la reacción quema fuera del punto.
  assert.ok(sangria({ optica }, 6, 'O2').mm > sangria({ optica }, 6, 'N2').mm);
});

test('avisa cuando el proceso pide más presión que la del cabezal', () => {
  const maq = { optica: { presionMaxBar: 15 } };
  const mats = [{
    nombre: 'Inox 304', activo: true,
    procesos: { N2: { maxEspesor: 6, presion: { 1: 12, 3: 15, 6: 18 } } },
  }];
  const r = revisarCabezal(maq, mats);
  assert.equal(r.length, 1);
  assert.equal(r[0].campo, 'presionMaxBar');
  assert.ok(/6 mm pide 18 bar/.test(r[0].msg));
});

test('NO avisa por un espesor que el propio proceso ya rechaza', () => {
  // Pedir presión para 10 mm cuando el material corta hasta 6 sería un aviso
  // falso, y un aviso falso enseña a ignorar los verdaderos.
  const maq = { optica: { presionMaxBar: 15 } };
  const mats = [{
    nombre: 'Inox 304', activo: true,
    procesos: { N2: { maxEspesor: 3, presion: { 1: 12, 3: 15, 10: 25 } } },
  }];
  assert.equal(revisarCabezal(maq, mats).length, 0);
});

test('avisa cuando la boquilla que hace falta no entra en el cabezal', () => {
  const maq = { optica: { boquillaMaxMM: 2 } };
  const mats = [{
    nombre: 'Acero', activo: true,
    procesos: { O2: { maxEspesor: 20, boquilla: { 1: 1, 10: 2, 20: 3 } } },
  }];
  const r = revisarCabezal(maq, mats);
  assert.equal(r[0].campo, 'boquillaMaxMM');
  assert.ok(/hasta 2/.test(r[0].msg));
});

test('sin límites de cabezal cargados no se revisa nada', () => {
  // No se supone un cabezal genérico: no saber es distinto de estar bien.
  const mats = [{ nombre: 'x', procesos: { N2: { presion: { 1: 99 } } } }];
  assert.equal(revisarCabezal({}, mats).length, 0);
  assert.equal(revisarCabezal({ optica: {} }, mats).length, 0);
});

test('el material dado de baja no genera avisos de cabezal', () => {
  const maq = { optica: { presionMaxBar: 10 } };
  const mats = [{ nombre: 'viejo', activo: false, procesos: { N2: { presion: { 1: 20 } } } }];
  assert.equal(revisarCabezal(maq, mats).length, 0);
});

grupo('Agenda de producción');

test('la capacidad diaria sale de horas abiertas por ocupación productiva', () => {
  const cfg = { estructura: { horasPorDia: 8, ocupacionProductiva: 62.5 } };
  cerca(capacidadDiariaSegundos(cfg), 5 * 3600, 1e-9);
});

test('los estados cerrados no cargan la máquina y corte queda como trabajo parcial', () => {
  assert.equal(segundosRestantesOrden({ estado: 'entregado', resumen: { tiempoProduccion: 3600 } }), 0);
  cerca(segundosRestantesOrden({ estado: 'corte', resumen: { tiempoProduccion: 3600 } }), 1980, 1e-9);
});

test('la agenda ordena urgentes primero y no promete sábados', () => {
  const cfg = { estructura: { horasPorDia: 8, ocupacionProductiva: 100 } };
  const plan = agendaProduccion([
    { id: 'normal', numero: 'OT-2', estado: 'pendiente', creado: '2026-08-01', resumen: { tiempoProduccion: 8 * 3600 } },
    { id: 'urgente', numero: 'OT-1', estado: 'pendiente', prioridad: 'urgente', creado: '2026-08-02', resumen: { tiempoProduccion: 8 * 3600 } },
  ], cfg, new Date('2026-08-14T12:00:00Z')); // viernes
  assert.equal(plan.ordenes[0].id, 'urgente');
  assert.equal(plan.ordenes[0].fechaPrometible, '2026-08-14');
  assert.equal(plan.ordenes[1].fechaPrometible, '2026-08-17', 'el segundo día hábil después del viernes es lunes');
});

test('marca atraso cuando la fecha comprometida no entra en la carga real', () => {
  const cfg = { estructura: { horasPorDia: 4, ocupacionProductiva: 50 } }; // 2 h productivas/día
  const plan = agendaProduccion([
    { id: 'a', numero: 'OT-1', estado: 'pendiente', fechaEntrega: '2026-08-14', resumen: { tiempoProduccion: 3 * 3600 } },
  ], cfg, new Date('2026-08-14T12:00:00Z'));
  assert.equal(plan.fechaDisponible, '2026-08-17');
  assert.equal(plan.ordenes[0].atrasada, true);
  assert.equal(plan.atrasadas, 1);
});

test('el plazo suma lo que hay en cola al trabajo nuevo', () => {
  const cfg = { estructura: { horasPorDia: 10, ocupacionProductiva: 50 } }; // 5 h/día
  const ag = agendaProduccion(
    [{ id: 'a', estado: 'pendiente', resumen: { tiempoProduccion: 10 * 3600 } }],
    cfg, new Date('2026-08-17T12:00:00Z') // lunes
  );
  // 10 h en cola + 5 h nuevas = 15 h a 5 h/día = 3 días hábiles
  const p = plazoParaTrabajo(ag, 5 * 3600, new Date('2026-08-17T12:00:00Z'));
  assert.equal(p.dias, 3);
  assert.equal(p.fecha, '2026-08-20');
  assert.equal(p.maquinaLibre, false);
  assert.ok(/10 h comprometidas/.test(explicarPlazo(p)));
});

test('con la máquina libre el plazo sale sólo del trabajo', () => {
  const cfg = { estructura: { horasPorDia: 10, ocupacionProductiva: 50 } };
  const ag = agendaProduccion([], cfg, new Date('2026-08-17T12:00:00Z'));
  const p = plazoParaTrabajo(ag, 5 * 3600, new Date('2026-08-17T12:00:00Z'));
  assert.equal(p.dias, 1);
  assert.equal(p.maquinaLibre, true);
  assert.ok(/no hay nada en cola/.test(explicarPlazo(p)),
    '"1 día" con la máquina libre y con 30 h adelante no son la misma promesa');
});

test('una orden abierta sin tiempo estimado se cuenta y se avisa', () => {
  /* Antes caía del filtro en silencio: 0 segundos, no entra en `abiertas`, y
     la fecha prometida salía optimista. Prometer y no cumplir es el error
     caro de los dos. */
  const cfg = { estructura: { horasPorDia: 10, ocupacionProductiva: 50 } };
  const ag = agendaProduccion([
    { id: 'a', estado: 'pendiente', resumen: { tiempoProduccion: 5 * 3600 } },
    { id: 'b', estado: 'pendiente' }, // sin estimación
    { id: 'c', estado: 'entregado' }, // cerrada: no cuenta
  ], cfg, new Date('2026-08-17T12:00:00Z'));
  assert.equal(ag.abiertas, 1);
  assert.equal(ag.sinEstimacion, 1, 'la cerrada no, la abierta sin dato sí');
  const p = plazoParaTrabajo(ag, 3600, new Date('2026-08-17T12:00:00Z'));
  assert.ok(/puede quedar corto/.test(explicarPlazo(p)));
});

test('el plazo nunca es cero días', () => {
  // Un trabajo de dos minutos igual pasa por la máquina: prometer "hoy" con
  // el programa sin hacer es prometer algo que no se cumple.
  const cfg = { estructura: { horasPorDia: 8, ocupacionProductiva: 100 } };
  const ag = agendaProduccion([], cfg, new Date('2026-08-17T12:00:00Z'));
  assert.equal(plazoParaTrabajo(ag, 120).dias, 1);
});

test('sin trabajo no se inventa un plazo', () => {
  const cfg = { estructura: { horasPorDia: 8, ocupacionProductiva: 100 } };
  const ag = agendaProduccion([], cfg, new Date('2026-08-17T12:00:00Z'));
  assert.equal(plazoParaTrabajo(ag, 0), null);
  assert.equal(plazoParaTrabajo(null, 3600), null);
  assert.equal(explicarPlazo(null), null);
});

grupo('PDF');

test('el generador produce un PDF con cabecera y EOF', () => {
  const doc = new PDF();
  doc.texto(40, 40, 'KORT · Prueba de acentos: ñ á é í ó ú °', { size: 12, bold: true });
  doc.rect(40, 60, 200, 30, 'f');
  const bytes = doc.save();
  const txt = Buffer.from(bytes).toString('latin1');
  assert.ok(txt.startsWith('%PDF-1.4'));
  assert.ok(txt.includes('%%EOF'));
  assert.ok(txt.includes('/Type /Catalog'));
  assert.ok(txt.includes('xref'));
});

test('el ancho de texto es coherente con el tamaño de fuente', () => {
  const a = anchoTexto('KORT', 10);
  const b = anchoTexto('KORT', 20);
  cerca(b, a * 2, 1e-9);
  assert.ok(anchoTexto('MMMM', 10) > anchoTexto('iiii', 10));
});

test('el presupuesto completo se genera y tiene tamaño razonable', () => {
  const sh = makeShape(rect(0, 0, 300, 200, 10), [circle(80, 100, 12), circle(220, 100, 12)]);
  const coti = cotizarPresupuesto({
    items: [
      { nombre: 'Base de soporte', shape: sh, materialId: 'acero-sae1010', espesor: 4, cantidad: 25, plegado: { pliegues: 2, largoPliegue: 200, angulo: 90 } },
      { nombre: 'Tapa', shape: makeShape(rect(0, 0, 305, 205)), materialId: 'inox-304', espesor: 1.5, cantidad: 25, acabadoId: 'pulido' },
    ],
  }, CTX);
  const bytes = generarPresupuestoPDF({
    presupuesto: {
      numero: '2026-0001',
      fecha: new Date('2026-08-11').toISOString(),
      cliente: { nombre: 'Metalúrgica del Sur S.R.L.', cuit: '30-12345678-9', telefono: '11 4444-5555', email: 'compras@ejemplo.com' },
      notas: 'Se cotiza según plano PL-2026-114 revisión B.',
      entregaDias: 10,
    },
    cotizacion: coti,
    config: DEFAULT_CONFIG,
  });
  assert.ok(bytes.length > 3000, `PDF demasiado chico: ${bytes.length} bytes`);
  const txt = Buffer.from(bytes).toString('latin1');
  assert.ok(txt.includes('%%EOF'));
  const salida = path.join(__dirname, 'salida-presupuesto.pdf');
  fs.writeFileSync(salida, bytes);
  console.log(`      → muestra guardada en tests/salida-presupuesto.pdf (${(bytes.length / 1024).toFixed(1)} kB)`);
});

test('el presupuesto del cliente no revela costo, margen ni tiempo de máquina', () => {
  /* Es una regla de negocio, no cosmética. Si el PDF muestra "18m 2s de
     máquina" al lado de un precio de seis cifras, la conversación pasa a ser
     el precio por minuto de máquina en vez del trabajo entregado — y de paso
     le revela al cliente el rendimiento de nuestro anidado.

     Este test corre sobre el TEXTO REAL del PDF, no sobre el código: es la
     única forma de que no se filtre por una línea agregada más adelante. */
  const coti = cotizarPresupuesto({
    items: [{ nombre: 'Placa', shape: makeShape(rect(0, 0, 300, 200), [circle(30, 30, 6)]),
      materialId: 'acero-sae1010', espesor: 3, cantidad: 40 }],
  }, CTX);
  const bytes = generarPresupuestoPDF({
    presupuesto: { numero: '2026-0002', cliente: { nombre: 'Cliente' } },
    cotizacion: coti,
    config: DEFAULT_CONFIG,
  });
  const txt = textoDelPDF(bytes);

  for (const palabra of ['margen', 'utilidad', 'ganancia', 'costo total', 'chapas a consumir', 'tiempo de m']) {
    assert.ok(!txt.toLowerCase().includes(palabra), `el presupuesto del cliente no puede decir "${palabra}"`);
  }
  // Y el número del costo tampoco puede aparecer escrito en ningún lado
  const costoFmt = Math.round(coti.items[0].costos.total).toLocaleString('es-AR');
  assert.ok(!txt.includes(costoFmt), `el costo (${costoFmt}) aparece impreso en el presupuesto`);

  // Lo que SÍ tiene que estar: qué recibe y cuánto paga
  assert.ok(txt.includes('TOTAL'), 'el presupuesto tiene que mostrar el total');
  assert.ok(/Peso total/i.test(txt), 'el peso sirve para el flete y sí va');
});

test('el DXF de una pieza de biblioteca se guarda como muestra', () => {
  const r = construir('bandeja', { L: 300, A: 200, H: 60 }, { espesor: 2, material: acero });
  const dxf = generarDXF([{ shape: r.shape }], {
    titulo: 'KORT - Bandeja 300x200x60',
    lineasPlegado: r.pliegues,
  });
  fs.writeFileSync(path.join(__dirname, 'salida-bandeja.dxf'), dxf, 'utf8');
  const rel = leerDXF(dxf);
  assert.equal(rel.piezas.length, 1, 'el DXF generado debe volver a leerse como una pieza');
  console.log(`      → muestra guardada en tests/salida-bandeja.dxf`);
});

test('las etiquetas de pieza imprimen datos de taller por ítem', () => {
  const coti = cotizarPresupuesto({
    items: [
      { nombre: 'Soporte A', shape: makeShape(rect(0, 0, 200, 120)), materialId: 'acero-sae1010', espesor: 3, cantidad: 12 },
      { nombre: 'Tapa B', shape: makeShape(rect(0, 0, 100, 80)), materialId: 'inox-304', espesor: 1.5, cantidad: 4 },
    ],
  }, CTX);
  const bytes = generarEtiquetasPiezasPDF({
    orden: { numero: '2026-0042', cliente: { nombre: 'Cliente de prueba' } },
    cotizacion: coti,
    config: DEFAULT_CONFIG,
    baseUrl: 'https://kort.local',
  });
  assert.ok(bytes.length > 2000, `PDF de etiquetas demasiado chico: ${bytes.length} bytes`);
  const txt = textoDelPDF(bytes);
  assert.ok(txt.includes('OT 2026-0042'));
  assert.ok(txt.includes('Soporte A'));
  assert.ok(txt.includes('Cliente de prueba'));
  assert.ok(txt.includes('Cantidad'));
  assert.ok(Buffer.from(bytes).toString('latin1').includes('%%EOF'));
});

/* ================================================================== */
grupo('Base de datos (SQLite)');

const { DB, fusionarMateriales, fusionarMaquinas, fusionarConfig, fusionarProfundo } = await import('../src/server/db.js');
const dirTmp = path.join(__dirname, '.tmp-db');
fs.rmSync(dirTmp, { recursive: true, force: true });
let dbt = null;

test('crea el esquema y siembra los datos de fábrica', () => {
  dbt = new DB(dirTmp);
  assert.ok(dbt.version >= 3, `versión de esquema inesperada: ${dbt.version}`);
  assert.equal(dbt.leerCrudo('materiales').length, DEFAULT_MATERIALS.length);
  assert.deepEqual(dbt.leerCrudo('retazos'), [], 'el retazero nuevo empieza vacio');
  assert.ok(dbt.leerCrudo('config').estructura, 'la config debe traer la estructura');
  assert.ok(
    dbt.db.all('PRAGMA table_info(bitacora)').some((c) => c.name === 'operario'),
    'la bitácora debe tener firma de operario'
  );
});

test('numeración correlativa por año, sin repetir', () => {
  const a = dbt.siguienteNumero('P');
  const b = dbt.siguienteNumero('P');
  assert.notEqual(a, b);
  assert.ok(/^\d{4}-\d{4}$/.test(a), `formato inesperado: ${a}`);
  assert.equal(Number(b.split('-')[1]), Number(a.split('-')[1]) + 1);
});

test('alta, lectura, modificación y baja de un cliente', () => {
  const c = dbt.crear('clientes', { nombre: 'Talleres Ñandú SRL', cuit: '30-11111111-1' });
  assert.equal(dbt.obtener('clientes', c.id).nombre, 'Talleres Ñandú SRL', 'los acentos deben sobrevivir');
  dbt.actualizar('clientes', c.id, { telefono: '3804-111111' });
  assert.equal(dbt.obtener('clientes', c.id).telefono, '3804-111111');
  assert.ok(dbt.borrar('clientes', c.id));
  assert.equal(dbt.obtener('clientes', c.id), null);
});

test('la bitácora firma los cambios con el operario actual', () => {
  const c = dbt.crear('clientes', { nombre: 'Corte Norte' }, 'Santiago');
  assert.equal(dbt.bitacora(1)[0].operario, 'Santiago');
  dbt.actualizar('clientes', c.id, { telefono: '3804-222222' }, 'Mariela');
  assert.equal(dbt.bitacora(1)[0].operario, 'Mariela');
  dbt.borrar('clientes', c.id, 'Taller');
  assert.equal(dbt.bitacora(1)[0].operario, 'Taller');
});

test('guarda un presupuesto y lo puede consultar por material', () => {
  const cli = dbt.crear('clientes', { nombre: 'Metalúrgica del Sur' });
  dbt.crear('presupuestos', {
    numero: dbt.siguienteNumero('P'), fecha: '2026-08-12', estado: 'aprobado',
    clienteId: cli.id, cliente: { nombre: cli.nombre },
    items: [{ nombre: 'Bandeja', materialId: 'inox-304', espesor: 2, gas: 'N2', cantidad: 20, _pesoTotal: 31.2, _precioNeto: 850000, _costoTotal: 600000 }],
    resumen: { total: 1028500, costo: 600000, utilidad: 250000, pesoTotal: 31.2, piezasTotales: 20, chapasTotal: 1 },
  });
  const porMat = dbt.porMaterial();
  assert.equal(porMat.length, 1);
  assert.equal(porMat[0].material_id, 'inox-304');
  cerca(porMat[0].kg, 31.2, 0.01);
  const st = dbt.estadisticas();
  assert.equal(st.aprobados, 1);
  cerca(st.tasaConversion, 100, 0.01);
});

test('el historial de precios registra cada cambio', () => {
  const antes = dbt.historialPrecios('acero-sae1010').length;
  const mats = dbt.leerCrudo('materiales');
  mats.find((m) => m.id === 'acero-sae1010').precioKg = 3500;
  dbt.escribir('materiales', mats);
  const hist = dbt.historialPrecios('acero-sae1010');
  assert.equal(hist.length, antes + 1, 'debe agregar una entrada');
  cerca(hist[0].precio_kg, 3500, 0.01);
  // Guardar sin cambiar el precio no debe ensuciar el historial
  dbt.escribir('materiales', dbt.leerCrudo('materiales'));
  assert.equal(dbt.historialPrecios('acero-sae1010').length, antes + 1);
});

test('la búsqueda de texto completo encuentra con acentos y parcial', () => {
  const r = dbt.buscar('metalur');
  assert.ok(r.length >= 1, 'debe encontrar al cliente o el presupuesto');
  assert.ok(r.some((x) => /Metal/i.test(x.titulo)));
});

test('respaldo y restauración conservan todo', () => {
  const backup = dbt.exportarTodo();
  const clientesAntes = dbt.lista('clientes').length;
  const presAntes = dbt.lista('presupuestos').length;
  dbt.importarTodo(backup);
  assert.equal(dbt.lista('clientes').length, clientesAntes);
  assert.equal(dbt.lista('presupuestos').length, presAntes);
  assert.ok(backup.historialPrecios.length > 0, 'el respaldo debe incluir el historial de precios');
  assert.deepEqual(backup.retazos, [], 'el respaldo debe incluir el retazero');
});

test('guardar una parte de la config no borra el resto', () => {
  // Regresión: el PUT reemplazaba el documento entero. Mandar sólo
  // {comercial:{margen:50}} borraba empresa, producción y estructura, y el
  // sistema seguía andando con los valores de fábrica sin avisar nada.
  const completa = dbt.leerCrudo('config');
  assert.ok(completa.empresa && completa.produccion && completa.estructura);

  const parcial = fusionarProfundo(completa, { comercial: { margen: 50 } });
  assert.equal(parcial.comercial.margen, 50, 'tiene que aplicar el cambio');
  assert.ok(parcial.empresa, 'no puede perder la empresa');
  assert.ok(parcial.produccion, 'no puede perder producción');
  assert.ok(parcial.estructura, 'no puede perder la estructura de costos');
  assert.equal(
    Object.keys(parcial.comercial).length,
    Object.keys(completa.comercial).length,
    'las demás claves de comercial tienen que seguir ahí'
  );
});

test('las listas se reemplazan enteras, no se mezclan', () => {
  // Si el usuario borra un acabado, tiene que desaparecer: fusionar elemento
  // por elemento lo dejaría resucitado.
  const base = { acabados: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] };
  const r = fusionarProfundo(base, { acabados: [{ id: 'a' }] });
  assert.equal(r.acabados.length, 1);
  assert.equal(r.acabados[0].id, 'a');
});

test('la fusión respeta valores nulos y falsos', () => {
  const r = fusionarProfundo(
    { comercial: { mostrarIVA: true, aplicarIIBB: true, redondeo: 500 } },
    { comercial: { mostrarIVA: false, aplicarIIBB: null } }
  );
  assert.equal(r.comercial.mostrarIVA, false, 'false es un valor, no un "sin dato"');
  assert.equal(r.comercial.aplicarIIBB, null);
  assert.equal(r.comercial.redondeo, 500, 'lo que no vino no se toca');
});

test('un perfil de plegado se guarda y se recupera entero', () => {
  const perfil = {
    tramos: [25, 40, 60, 40, 25],
    angulos: [
      { grados: 90, sentido: 'arriba' }, { grados: 90, sentido: 'abajo' },
      { grados: 90, sentido: 'abajo' }, { grados: 90, sentido: 'arriba' },
    ],
    ancho: 500, espesor: 2, materialId: 'acero-sae1010', matrizV: 0,
  };
  const p = dbt.crear('piezas', { nombre: 'Omega 25-40-60 · 2 mm', origen: 'plegado', perfil });
  const leida = dbt.obtener('piezas', p.id);
  assert.equal(leida.nombre, 'Omega 25-40-60 · 2 mm', 'el punto medio y los acentos tienen que sobrevivir');
  assert.deepEqual(leida.perfil.tramos, perfil.tramos);
  assert.equal(leida.perfil.angulos.length, 4);
  assert.equal(leida.perfil.angulos[1].sentido, 'abajo', 'el sentido de cada pliegue importa');

  // Y tiene que poder recalcularse tal cual quedó guardado
  const r = calcularPerfil(leida.perfil, acero, DEFAULT_PLEGADORA);
  assert.ok(r.desarrollo > 0);
  assert.equal(r.pliegues.length, 4);

  assert.ok(dbt.lista('piezas').some((x) => x.origen === 'plegado'), 'tiene que aparecer en la lista');
  dbt.borrar('piezas', p.id);
});

test('la migración del formato viejo conserva precios pero descarta tablas obsoletas', () => {
  const viejo = [{
    id: 'acero-sae1010', nombre: 'Acero SAE 1010', precioKg: 9999,
    chapaStd: { w: 2000, h: 1000 }, espesores: [2, 3, 99],
    speeds: { 2: 5200, 3: 3400 }, pierce: { 2: 0.3 }, // formato viejo
  }];
  const fusion = fusionarMateriales(DEFAULT_MATERIALS, viejo);
  const acero = fusion.find((m) => m.id === 'acero-sae1010');
  assert.equal(acero.precioKg, 9999, 'debe conservar el precio que cargó el usuario');
  assert.deepEqual(acero.chapaStd, { w: 2000, h: 1000 }, 'debe conservar la medida de chapa');
  assert.ok(acero.procesos?.O2, 'debe quedarse con la tabla nueva por gas');
  assert.ok(!acero.speeds, 'debe descartar la tabla vieja');
  assert.ok(!acero.espesores.includes(99), 'debe filtrar espesores imposibles');
});

test('la migración de máquinas descarta el overhead viejo', () => {
  const viejas = [{ tipo: 'laser', potenciaKW: 4, costo: { valorEquipo: 111, operarioHora: 5000, overheadHora: 3000 } }];
  const f = fusionarMaquinas([DEFAULT_MACHINE], viejas);
  assert.equal(f[0].potenciaKW, 4, 'conserva la potencia calibrada');
  assert.equal(f[0].costo.valorEquipo, 111);
  assert.equal(f[0].costo.overheadHora, undefined, 'el overhead ya no existe: ahora es la estructura');
  assert.ok(f[0].costo.dedicacionOperario > 0, 'debe traer los campos nuevos');
});

test('la migración de config no arrastra los precios de gas viejos', () => {
  const vieja = { comercial: { margen: 60, tipoCambio: 1200 }, produccion: { gases: { N2: 1400, O2: 900 }, separacionPiezas: 8 } };
  const f = fusionarConfig(DEFAULT_CONFIG, vieja);
  assert.equal(f.comercial.margen, 60, 'conserva el margen del usuario');
  assert.equal(f.produccion.separacionPiezas, 8);
  assert.equal(f.produccion.gases.O2, DEFAULT_CONFIG.produccion.gases.O2, 'los gases se recargan con el modelo nuevo');
  assert.ok(f.estructura, 'la estructura nueva tiene que estar');
});

/* ================================================================== */
grupo('Reposición de chapa');

test('el requerimiento cuenta una sola vez un nesting compartido', () => {
  const base = {
    material: { id: 'acero', nombre: 'Acero' }, espesor: 2,
    costos: { materialDelCliente: false }, nesting: {
      chapa: { w: 3000, h: 1500 }, compartido: true, grupo: 'g1', chapasGrupo: 2,
    },
  };
  const r = requerimientosDeCotizacion({ items: [base, { ...base }] });
  assert.equal(r.length, 1);
  assert.equal(r[0].chapas, 2, 'dos ítems del mismo programa no duplican sus chapas');
});

test('material del cliente y retazos elegidos no disparan compras', () => {
  const base = {
    material: { id: 'acero', nombre: 'Acero' }, espesor: 2,
    nesting: { chapa: { w: 3000, h: 1500 }, compartido: false, chapas: 1 },
  };
  const r = requerimientosDeCotizacion({ items: [
    { ...base, costos: { materialDelCliente: true } },
    { ...base, costos: { materialDelCliente: false }, retazo: { id: 'r1' } },
  ] });
  assert.equal(r.length, 0);
});

test('la reposición cubre órdenes abiertas más seguridad y descuenta stock libre', () => {
  const materiales = [{ id: 'acero', nombre: 'Acero', chapaStd: { w: 3000, h: 1500 } }];
  const req = { materialId: 'acero', material: 'Acero', espesor: 2, chapa: { w: 3000, h: 1500 }, chapas: 3 };
  const retazos = [{ materialId: 'acero', espesor: 2, w: 3000, h: 1500, cantidad: 5, estado: 'disponible', reservas: [{ cantidad: 1 }] }];
  const ordenes = [
    { estado: 'pendiente', requerimientosChapa: [req], creado: '2026-08-10' },
    { estado: 'entregado', requerimientosChapa: [{ ...req, chapas: 9 }], modificado: '2026-08-01' },
    { estado: 'cancelado', requerimientosChapa: [{ ...req, chapas: 99 }], modificado: '2026-08-01' },
  ];
  const [r] = planReposicion({ retazos, ordenes, materiales, hoy: new Date('2026-08-14T12:00:00Z'), diasHistorial: 90, plazoDias: 10 });
  assert.equal(r.disponibles, 4);
  assert.equal(r.comprometidas, 3);
  assert.equal(r.seguridad, 1, '9 chapas en 90 días requieren una de colchón para 10 días');
  assert.equal(r.comprar, 0);
  assert.equal(r.explicacion, '3 comprometidas + 1 de seguridad - 4 disponibles = 0 a comprar');
});

/* ================================================================== */
grupo('Puente Modbus');

test('decodifica los tipos con su escala', () => {
  const b = Buffer.from([0x00, 0x64, 0xff, 0x9c]); // 100 y -100 en int16
  cerca(decodificar(b, 0, { tipo: 'uint16' }), 100, 1e-9);
  cerca(decodificar(b, 1, { tipo: 'int16' }), -100, 1e-9);
  // Escala: el equipo manda décimas de grado.
  cerca(decodificar(b, 0, { tipo: 'int16', escala: 0.1 }), 10, 1e-9);
});

test('el orden de palabras de 32 bits cambia el número por completo', () => {
  /* ⚠️ El orden NO está en el estándar Modbus y cada fabricante elige. Un
     valor mal decodificado se ve perfectamente creíble —un contador de horas
     en millones— por eso es lo primero que hay que revisar cuando un número
     no cierra. */
  const b = Buffer.from([0x00, 0x01, 0x86, 0xa0]); // 100000 con palabra mayor primero
  cerca(decodificar(b, 0, { tipo: 'uint32' }), 100000, 1e-9);
  const invertido = decodificar(b, 0, { tipo: 'uint32', palabras: 'menor-primero' });
  assert.notEqual(invertido, 100000);
  cerca(invertido, 0x86a00001, 1e-9);
});

test('un campo de 32 bits ocupa dos registros', () => {
  assert.equal(anchoDe({ tipo: 'uint16' }), 1);
  assert.equal(anchoDe({}), 1, 'uint16 es el default');
  assert.equal(anchoDe({ tipo: 'int32' }), 2);
  assert.equal(anchoDe({ tipo: 'float32' }), 2);
});

test('un registro sin configurar queda en null, nunca en cero', () => {
  /* La misma regla que en el contrato: 0 mm es el cero de máquina y 0 W es el
     láser apagado. Publicar cero por un registro que no se leyó dibujaría una
     máquina que no existe. */
  const m = armarMuestra({ 'posicion.x': 1200, 'laser.potenciaW': 2400 }, { maquinaId: 'laser-3kw' });
  assert.equal(m.posicion.x, 1200);
  assert.equal(m.posicion.y, null, 'no configurado, no cero');
  assert.equal(m.laser.horasEmitiendo, null);
  assert.equal(m.fuente, 'modbus');
});

test('sin ningún registro de un bloque, el bloque entero va null', () => {
  // Tener posición no implica tener fuente: son dos equipos y dos buses.
  const m = armarMuestra({ 'posicion.x': 0, 'posicion.y': 0 }, {});
  assert.deepEqual(m.posicion, { x: 0, y: 0, z: null });
  assert.equal(m.laser, null);
});

test('sin registro de estado se deduce de la potencia óptica', () => {
  assert.equal(armarMuestra({ 'laser.potenciaW': 2400 }, {}).estado, 'produciendo');
  assert.equal(armarMuestra({ 'laser.potenciaW': 0 }, {}).estado, 'inactiva');
  // Y sin potencia tampoco se afirma que está produciendo.
  assert.equal(armarMuestra({}, {}).estado, 'inactiva');
});

test('el estado leído del equipo le gana a la deducción', () => {
  const m = armarMuestra({ _estado: 'alarma', 'laser.potenciaW': 2400 }, {});
  assert.equal(m.estado, 'alarma');
});

test('el puente no implementa ninguna función de escritura Modbus', () => {
  /* Garantía estructural y no una promesa en un comentario: si alguien agrega
     un código de escritura, este test lo frena. Escribir un registro de una
     fuente láser desde un tablero de sólo lectura no puede pasar por
     accidente. */
  const fuente = fs.readFileSync(new URL('../scripts/pasarela/adaptadores/modbus-tcp.js', import.meta.url), 'utf8');
  for (const prohibido of [/writeSingleCoil/i, /writeRegister/i, /forceCoil/i, /fn\s*=\s*(5|6|15|16)/]) {
    assert.ok(!prohibido.test(fuente), `el puente no debe contener ${prohibido}`);
  }
  // Y el mapa de funciones sólo tiene lectura.
  const mapa = fuente.match(/export const FUNCION = \{[^}]*\}/)[0];
  assert.ok(/holding: 3/.test(mapa) && /input: 4/.test(mapa));
  assert.ok(!/[:\s](5|6|15|16),/.test(mapa), 'ningún código de escritura en el mapa');
});

grupo('Telemetría de máquina');

test('un dato que falta queda en null y NUNCA en cero', () => {
  /* La diferencia decide qué se ve en la pantalla del taller: 0 W es "el
     láser está apagado" y 0 mm es "el cabezal está en el cero de máquina".
     Convertir "no lo sé" en 0 haría que una pasarela mal conectada dibuje el
     cabezal en la esquina y la fuente apagada, indistinguible de la verdad. */
  const m = normalizarMuestra({ estado: 'produciendo' });
  assert.equal(m.posicion, null);
  assert.equal(m.laser, null);

  const conCero = normalizarMuestra({ estado: 'produciendo', posicion: { x: 0, y: 0, z: 0 }, laser: { potenciaW: 0 } });
  assert.deepEqual(conCero.posicion, { x: 0, y: 0, z: 0 }, 'el cero de máquina es una posición real');
  assert.equal(conCero.laser.potenciaW, 0, 'y 0 W es una lectura real');
});

test('la posición no se recorta contra el área de trabajo', () => {
  /* Recortarla escondería el síntoma de un adaptador leyendo el registro
     equivocado, que es justo lo que hay que ver. */
  const m = normalizarMuestra({ estado: 'produciendo', posicion: { x: 99999, y: -500 } });
  assert.equal(m.posicion.x, 99999);
  assert.equal(m.posicion.y, -500);
});

test('posición y fuente son bloques independientes', () => {
  // El CNC y la fuente son dos equipos y dos buses: puede haber uno y no el otro.
  const soloPos = normalizarMuestra({ estado: 'produciendo', posicion: { x: 10, y: 20 } });
  assert.ok(soloPos.posicion);
  assert.equal(soloPos.laser, null);
  const soloLaser = normalizarMuestra({ estado: 'produciendo', laser: { tempC: 28.5 } });
  assert.equal(soloLaser.posicion, null);
  assert.equal(soloLaser.laser.tempC, 28.5);
  assert.equal(soloLaser.laser.potenciaW, null);
});

test('el recorrido se corta en el hueco y no inventa una línea recta', () => {
  /* Si la pasarela estuvo caída, unir el último punto con el siguiente
     dibujaría un movimiento que la máquina nunca hizo. Un trazo inventado en
     una pantalla de taller es peor que un hueco. */
  const p = (seg, x, y) => ({
    estado: 'produciendo', fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, seg)).toISOString(),
    posicion: { x, y },
  });
  const tramos = recorridoCabezal([p(0,0,0), p(1,10,0), p(2,20,0), p(300,500,500), p(301,510,500), p(302,520,500)]);
  assert.equal(tramos.length, 2, 'cinco minutos de silencio parten el trazo');
  assert.equal(tramos[0].length, 3);
  assert.equal(tramos[1].length, 3);
});

test('el recorrido distingue corte de posicionamiento', () => {
  const p = (seg, x, w) => ({
    estado: 'produciendo', fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, seg)).toISOString(),
    posicion: { x, y: 0 }, laser: { potenciaW: w },
  });
  const t = recorridoCabezal([p(0,0,0), p(1,10,2400), p(2,20,2400)])[0];
  assert.equal(t[0].emitiendo, false, '0 W es rápido, no corte');
  assert.equal(t[1].emitiendo, true);
});

test('sin potencia de fuente el corte se deduce del estado del CNC', () => {
  // Es lo único que se sabe cuando sólo está conectado el control numérico.
  const p = (seg, estado) => ({
    estado, fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, seg)).toISOString(),
    posicion: { x: seg * 10, y: 0 },
  });
  const t = recorridoCabezal([p(0,'preparando'), p(1,'produciendo'), p(2,'produciendo')])[0];
  assert.equal(t[0].emitiendo, false);
  assert.equal(t[1].emitiendo, true);
});

test('una muestra sin coordenadas corta el trazo en vez de saltearse', () => {
  const p = (seg, pos) => ({
    estado: 'produciendo', fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, seg)).toISOString(),
    ...(pos ? { posicion: pos } : {}),
  });
  const tramos = recorridoCabezal([
    p(0,{x:0,y:0}), p(1,{x:10,y:0}), p(2,null), p(3,{x:900,y:900}), p(4,{x:910,y:900}),
  ]);
  assert.equal(tramos.length, 2, 'saltear el hueco uniría dos puntos lejanos');
});

test('un tramo de un solo punto no es un recorrido', () => {
  const uno = recorridoCabezal([{ estado: 'produciendo', posicion: { x: 1, y: 1 } }]);
  assert.equal(uno.length, 0);
  assert.equal(recorridoCabezal([]).length, 0);
  assert.equal(recorridoCabezal(null).length, 0);
});


test('normaliza el dialecto del adaptador sin aceptar valores imposibles', () => {
  const m = normalizarMuestra({
    maquina_id: 'laser-3kw', estado: 'produciendo', progreso: 130,
    potencia_pct: -4, velocidad_mm_min: 7200, piezas_buenas: 8,
  }, new Date('2026-08-22T12:00:00Z'));
  assert.equal(m.maquinaId, 'laser-3kw');
  assert.equal(m.progreso, 100);
  assert.equal(m.potenciaPct, 0);
  assert.equal(m.velocidadMMMin, 7200);
  assert.equal(m.piezasBuenas, 8);
});

test('la disponibilidad se pondera por tiempo y no inventa OEE', () => {
  const muestras = [
    { fecha: '2026-08-22T12:00:00Z', estado: 'preparando' },
    { fecha: '2026-08-22T12:00:10Z', estado: 'produciendo' },
    { fecha: '2026-08-22T12:00:30Z', estado: 'inactiva' },
  ];
  const r = resumirTelemetria(muestras, new Date('2026-08-22T12:00:40Z'));
  cerca(r.disponibilidad, 0.5, 1e-9, '20 s produciendo sobre 40 s planificados');
  assert.equal(r.oee, null, 'sin ciclo ideal no hay rendimiento ni OEE');
  assert.equal(r.conectada, true);
});

test('una muestra vieja marca la pasarela desconectada', () => {
  const r = resumirTelemetria([{ fecha: '2026-08-22T12:00:00Z', estado: 'produciendo' }], new Date('2026-08-22T12:01:00Z'));
  assert.equal(r.conectada, false);
  assert.equal(r.segundosPorEstado.produciendo, 15, 'el silencio no se cuenta como producción eterna');
});

test('la serie larga se reduce sin perder el último estado', () => {
  const muestras = Array.from({ length: 1000 }, (_, i) => ({
    fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, i)).toISOString(),
    estado: 'produciendo', potenciaPct: i % 100, progreso: i / 10,
  }));
  const serie = serieTelemetria(muestras, 100);
  assert.ok(serie.length <= 100);
  assert.equal(serie.at(-1).fecha, muestras.at(-1).fecha);
});

test('SQLite persiste y recupera las muestras de máquina', () => {
  const m = normalizarMuestra({ maquinaId: 'laser-3kw', fecha: '2026-08-22T12:00:00Z', estado: 'produciendo', programa: 'NEST-42' });
  dbt.registrarTelemetria(m);
  const leidas = dbt.telemetria('laser-3kw', '2026-08-22T11:59:00Z', 10);
  assert.equal(leidas.length, 1);
  assert.equal(leidas[0].programa, 'NEST-42');
  assert.ok(dbt.exportarTodo().telemetria.length >= 1, 'el respaldo incluye una ventana de telemetría');
});

test('un dato ausente de telemetría queda null y no se vuelve cero', () => {
  // El puente manda null para cada registro sin configurar. Number(null) es 0:
  // antes el cabezal aparecía en el cero de máquina y la potencia en 0 W.
  const m = normalizarMuestra({
    estado: 'produciendo', posicion: { x: null, y: 120, z: '' },
    laser: { potenciaW: null, potencia_w: null, tempC: 24, horasEmitiendo: false },
    potenciaPct: null, velocidadMMMin: '', progreso: undefined, piezasBuenas: null,
  });
  assert.deepEqual(m.posicion, { x: null, y: 120, z: null });
  assert.equal(m.laser.potenciaW, null);
  assert.equal(m.laser.tempC, 24);
  assert.equal(m.laser.horasEmitiendo, null, 'un booleano no es una lectura');
  assert.equal(m.potenciaPct, null);
  assert.equal(m.velocidadMMMin, null);
  assert.equal(m.progreso, null);
  assert.equal(m.piezasBuenas, null);
  // Los ceros de verdad se conservan: 0 mm es el cero de máquina.
  const cero = normalizarMuestra({ estado: 'inactiva', posicion: { x: 0, y: '0' }, potenciaPct: 0 });
  assert.deepEqual(cero.posicion, { x: 0, y: 0, z: null });
  assert.equal(cero.potenciaPct, 0);
});

test('sin coordenadas no se dibuja un recorrido en el cero de máquina', () => {
  const muestras = [0, 1, 2].map((i) => ({
    fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, i)).toISOString(),
    estado: 'produciendo', posicion: { x: null, y: null, z: null },
  }));
  assert.equal(recorridoCabezal(muestras).length, 0);
});

test('la serie reducida promedia sólo las lecturas que existen', () => {
  const muestras = Array.from({ length: 4 }, (_, i) => ({
    fecha: new Date(Date.UTC(2026, 7, 22, 12, 0, i)).toISOString(),
    estado: 'produciendo', potenciaPct: i < 2 ? 60 : null, velocidadMMMin: null,
  }));
  const serie = serieTelemetria(muestras, 2);
  assert.equal(serie[0].potenciaPct, 60, 'promediar el null como 0 daría 30');
  assert.equal(serie[1].potenciaPct, null, 'sin lecturas queda el hueco');
  assert.equal(serie[0].velocidadMMMin, null);
});

test('sin contador de rechazadas no se inventa 100 % de calidad', () => {
  const r = resumirTelemetria([{ fecha: '2026-08-22T12:00:00Z', estado: 'produciendo', piezasBuenas: 10 }],
    new Date('2026-08-22T12:00:05Z'));
  assert.equal(r.calidad, null);
  const r2 = resumirTelemetria([{ fecha: '2026-08-22T12:00:00Z', estado: 'produciendo', piezasBuenas: 9, piezasRechazadas: 1 }],
    new Date('2026-08-22T12:00:05Z'));
  cerca(r2.calidad, 0.9);
});

grupo('Acceso a la API');

test('esta PC es loopback Y nombre local; un dominio ajeno no lo es aunque la IP sea local', () => {
  assert.equal(esPedidoLocal({ ip: '127.0.0.1', host: 'localhost:4321' }), true);
  assert.equal(esPedidoLocal({ ip: '::1', host: '[::1]:4321' }), true);
  assert.equal(esPedidoLocal({ ip: '::ffff:127.0.0.1', host: '127.0.0.1' }), true);
  assert.equal(esPedidoLocal({ ip: '127.0.0.1', host: 'atacante.example' }), false, 'DNS rebinding');
  assert.equal(esPedidoLocal({ ip: '192.168.1.20', host: 'localhost:4321' }), false);
  assert.equal(esPedidoLocal({ ip: '127.0.0.1', host: 'localhost', enVercel: true }), false);
  assert.equal(nombreDeHost('LocalHost:5173'), 'localhost');
});

test('la clave se tipea como venga y la cookie nunca la lleva', () => {
  const clave = generarClave();
  assert.match(clave, /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
  assert.equal(normalizarClave(' abcde-fghjk '), 'ABCDEFGHJK');
  assert.equal(tokenDeAcceso('abcde fghjk'), tokenDeAcceso('ABCDE-FGHJK'));
  assert.ok(!tokenDeAcceso(clave).includes(normalizarClave(clave)));
  assert.equal(igualesSeguro('a', 'a'), true);
  assert.equal(igualesSeguro('a', 'ab'), false);
  assert.equal(leerCookie('x=1; kort_acceso=abc; y=2', 'kort_acceso'), 'abc');
  assert.equal(leerCookie('', 'kort_acceso'), null);
});

test('la clave se genera una vez, se guarda y KORT_CLAVE manda', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kort-clave-'));
  try {
    const a = cargarClave(dir, {});
    assert.equal(a.origen, 'generada');
    assert.equal(cargarClave(dir, {}).clave, a.clave, 'reiniciar no cambia la clave de las tablets');
    assert.equal(cargarClave(dir, { KORT_CLAVE: 'MIA-123' }).clave, 'MIA-123');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('el freno corta después de 10 intentos y se libera con el tiempo', () => {
  let t = 0;
  const f = crearFreno({ maximo: 10, ventanaMs: 1000, ahora: () => t });
  for (let i = 0; i < 10; i++) f.fallo('ip');
  assert.equal(f.bloqueado('ip'), true);
  assert.equal(f.bloqueado('otra'), false);
  t = 2000;
  assert.equal(f.bloqueado('ip'), false);
});

/* El servidor real, en un proceso aparte: server.js decide en el import si
   está en Vercel. Lo que se fija acá es lo que le pasaba a la LAN antes:
   cualquiera podía reemplazar la base con POST /api/respaldo. */
const servidorTaller = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'acceso-servidor.mjs')],
  { env: { ...process.env, VERCEL: '', KORT_CLAVE: '' }, encoding: 'utf8' }));
const servidorVercel = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'acceso-servidor.mjs')],
  { env: { ...process.env, VERCEL: '1' }, encoding: 'utf8' }));

test('la LAN sin clave no lee, no escribe ni baja PDF; esta PC sí', () => {
  const t = servidorTaller;
  assert.equal(t.localGet.status, 200);
  assert.equal(t.escrituraLocal.status, 200);
  for (const k of ['lanGet', 'rebindGet', 'lanRespaldo', 'lanSalidas', 'lanCookieFalsa']) {
    assert.equal(t[k].status, 401, k);
    assert.equal(t[k].codigo, 'clave-requerida', k);
  }
  assert.equal(t.claveGenerada, true, 'sin KORT_CLAVE se genera una: la LAN nunca queda abierta');
});

test('con la clave la tablet entra con una cookie HttpOnly y SameSite=Strict', () => {
  const t = servidorTaller;
  assert.equal(t.claveMala.status, 401);
  assert.equal(t.claveBuena.status, 200);
  assert.match(t.claveBuena.cookie, /HttpOnly/);
  assert.match(t.claveBuena.cookie, /SameSite=Strict/);
  assert.equal(t.lanConCookie.status, 200);
  assert.equal(t.escrituraConCookie.status, 200);
  assert.equal(t.frenado.status, 429, 'diez errores seguidos frenan aunque después venga la buena');
});

test('la telemetría sólo entra desde el puente local y un vacío por HTTP sigue siendo null', () => {
  const t = servidorTaller;
  assert.equal(t.telemetriaLan.status, 403);
  assert.equal(t.telemetriaRebind.status, 403);
  assert.equal(t.telemetriaLocal.status, 201);
  assert.deepEqual(t.telemetriaLocal.json.posicion, { x: null, y: 120, z: null });
  assert.equal(t.telemetriaLocal.json.laser.potenciaW, null);
});

test('en Vercel no se guarda nada y nadie entra sin clave', () => {
  const v = servidorVercel;
  assert.equal(v.localGet.status, 401, 'en Vercel no existe "esta PC"');
  assert.equal(v.lanAcceso.json.escrituraEfimera, true);
  assert.equal(v.lanConCookie.status, 200, 'leer con clave sí');
  assert.equal(v.escrituraConCookie.status, 503);
  assert.equal(v.escrituraConCookie.codigo, 'almacenamiento-efimero');
});

test('usuarios: la contraseña se guarda con sal y se verifica en tiempo constante', () => {
  const a = hashClave('secreta1');
  const b = hashClave('secreta1');
  assert.notEqual(a, b, 'dos hashes de la misma clave difieren por la sal');
  assert.ok(verificarClave('secreta1', a));
  assert.ok(!verificarClave('secreta2', a));
  assert.ok(!verificarClave('secreta1', 'basura'));
  assert.ok(!verificarClave('secreta1', null));
  assert.equal(hashToken('x').length, 64);
});

test('permisos: el dueño todo, la oficina sin administración, el operario sólo el taller', () => {
  const puede = (rol, m, r) => motivoDenegado(rol, m, r) === null;
  for (const [m, r] of [['GET', '/usuarios'], ['POST', '/respaldo'], ['POST', '/restaurar'], ['PUT', '/maquinas'], ['PUT', '/seguridad']]) {
    assert.ok(puede('dueno', m, r), `dueño ${m} ${r}`);
    assert.ok(!puede('oficina', m, r), `oficina ${m} ${r}`);
    assert.ok(!puede('operario', m, r), `operario ${m} ${r}`);
  }
  assert.ok(!puede('oficina', 'GET', '/respaldo'), 'el respaldo es la base entera, costos incluidos');
  assert.ok(!puede('oficina', 'PUT', '/usuarios/abc'));
  for (const [m, r] of [['POST', '/presupuestos'], ['PUT', '/config'], ['PUT', '/materiales'], ['DELETE', '/clientes/1']]) {
    assert.ok(puede('oficina', m, r), `oficina ${m} ${r}`);
    assert.ok(!puede('operario', m, r), `operario ${m} ${r}`);
  }
  for (const [m, r] of [['PUT', '/ordenes/a1/taller'], ['PUT', '/ordenes/a1/calidad'], ['PUT', '/ordenes/a1'], ['PUT', '/tandas/t1/chapa'], ['POST', '/archivos'], ['GET', '/presupuestos']]) {
    assert.ok(puede('operario', m, r), `operario ${m} ${r}`);
  }
  // Una ruta que nadie previó queda cerrada para el operario, no abierta.
  assert.ok(!puede('operario', 'POST', '/algo-nuevo'));
  assert.ok(!puede('operario', 'DELETE', '/ordenes/a1'));
  assert.ok(!puede('visitante', 'GET', '/config'), 'rol desconocido no entra');
  assert.deepEqual(capacidades('operario'), { usuarios: false, respaldo: false, maquinas: false, config: false, materiales: false, cotizar: false, taller: true });
});

grupo('Producción y clasificación de taller');

const nestingPrueba = {
  items: [{
    nombre: 'Ménsula', cantidad: 2, material: { id: 'acero', nombre: 'Acero' }, espesor: 2,
    corte: { gasTipo: 'O2', tTotal: 80 }, costos: { proceso: 'laser' },
    nesting: { compartido: false, chapa: { w: 1000, h: 500 }, metodo: 'perfil', aprovechamiento: 0.42,
      layout: [{ w: 1000, h: 500, piezas: [{ id: 'p', x: 0, y: 0, w: 100, h: 60 }, { id: 'p', x: 105, y: 0, w: 100, h: 60 }] }] },
    plegado: { nPliegues: 2, largoPliegue: 100, tTotal: 45 }, datosPliegue: { V: 16, fuerzaKNm: 70 },
  }],
};

test('el plan de producción guarda geometría operativa pero no costos ni ganancia', () => {
  const plan = crearPlanProduccion(nestingPrueba, [{ nombre: 'Ménsula', plegado: { angulo: 90 } }]);
  assert.equal(plan.programas.length, 1);
  assert.equal(plan.programas[0].layout[0].piezas.length, 2);
  assert.equal(plan.operaciones[0].plegado.matrizV, 16);
  const texto = JSON.stringify(plan).toLowerCase();
  assert.ok(!texto.includes('costo'));
  assert.ok(!texto.includes('margen'));
  assert.ok(!texto.includes('ganancia'));
});

test('clasificar una pieza es persistente, reversible y genera reposición', () => {
  const planProduccion = crearPlanProduccion(nestingPrueba);
  let orden = { id: 'ot-1', planProduccion };
  orden = aplicarEventoTaller(orden, { tipo: 'clasificar', programaId: 'item:0', chapaIndice: 0, piezaIndice: 1, estado: 'rechazada' }, '2026-08-22T15:00:00Z');
  assert.deepEqual(resumenTaller(orden), { total: 2, retiradas: 0, rechazadas: 1, pendientes: 1, reposiciones: 1 });
  orden = aplicarEventoTaller(orden, { tipo: 'clasificar', programaId: 'item:0', chapaIndice: 0, piezaIndice: 1, estado: 'pendiente' });
  assert.equal(resumenTaller(orden).rechazadas, 0);
});

test('el avance de plegado se limita a la cantidad vendida', () => {
  const orden = aplicarEventoTaller(
    { id: 'ot-2', planProduccion: crearPlanProduccion(nestingPrueba) },
    { tipo: 'avance-plegado', itemIndice: 0, cantidadHecha: 99, primeraPiezaAprobada: true, herramientaConfirmada: true }
  );
  assert.equal(orden.taller.plegado.items[0].cantidadHecha, 2);
  assert.equal(orden.taller.plegado.items[0].primeraPiezaAprobada, true);
});

test('sólo registra como retazo la franja rectangular intacta', () => {
  const programa = crearPlanProduccion(nestingPrueba).programas[0];
  programa.layout[0].alturaOcupada = 120;
  const r = retazoSeguroDePrograma(programa, 0, { w: 1000, h: 500 }, { separacion: 5 });
  assert.equal(r.util, true);
  assert.equal(r.w, 1000);
  assert.equal(r.h, 375);
  assert.equal(r.areaM2, 0.375);
});

test('no acepta una chapa física menor que el nesting vendido', () => {
  const programa = crearPlanProduccion(nestingPrueba).programas[0];
  assert.throws(() => retazoSeguroDePrograma(programa, 0, { w: 900, h: 500 }), /menor/);
});

test('la chapa física se confirma una sola vez y conserva su trazabilidad', () => {
  const planProduccion = crearPlanProduccion(nestingPrueba);
  planProduccion.programas[0].layout[0].alturaOcupada = 120;
  const orden = aplicarEventoTaller({ id: 'ot-3', planProduccion }, {
    tipo: 'confirmar-chapa', programaId: 'item:0', chapaIndice: 0,
    origen: 'chapa-nueva', lote: 'COLADA-88', ubicacion: 'Rack A', guardarRetazo: true,
  }, '2026-08-22T16:00:00Z');
  const fisica = orden.taller.corte.programas['item:0'].chapas[0];
  assert.equal(fisica.lote, 'COLADA-88');
  assert.equal(fisica.retazo.h, 375);
  const repetida = aplicarEventoTaller(orden, {
    tipo: 'confirmar-chapa', programaId: 'item:0', chapaIndice: 0,
    origen: 'chapa-nueva', lote: 'COLADA-88', ubicacion: 'Rack A', guardarRetazo: true,
  });
  assert.equal(repetida.taller.corte.programas['item:0'].chapas[0].lote, 'COLADA-88', 'reintentar la misma confirmación es idempotente');
  assert.throws(() => aplicarEventoTaller(orden, {
    tipo: 'confirmar-chapa', programaId: 'item:0', chapaIndice: 0, origen: 'cliente',
  }), /ya fue confirmada/);
});

test('calidad evalúa tolerancias asimétricas e incluye sus límites', () => {
  assert.equal(evaluarMedicion({ nominal:100, toleranciaMas:0.2, toleranciaMenos:0.5, valor:99.5 }).estado, 'conforme');
  assert.equal(evaluarMedicion({ nominal:100, toleranciaMas:0.2, toleranciaMenos:0.5, valor:100.2 }).estado, 'conforme');
  assert.equal(evaluarMedicion({ nominal:100, toleranciaMas:0.2, toleranciaMenos:0.5, valor:99.49 }).estado, 'fuera');
  assert.throws(() => evaluarMedicion({ nominal:100, toleranciaMas:-1, toleranciaMenos:0.5, valor:100 }), /positivas/);
});

test('un lote sólo se libera con todas las cotas requeridas conformes', () => {
  let orden = { id:'ot-calidad', planProduccion:crearPlanProduccion(nestingPrueba) };
  orden = aplicarEventoCalidad(orden, { tipo:'definir-caracteristica', itemIndice:0, id:'ancho', nombre:'Ancho', nominal:100, toleranciaMas:0.2, toleranciaMenos:0.2 });
  assert.throws(() => aplicarEventoCalidad(orden, { tipo:'liberar-lote', itemIndice:0 }), /Falta medir/);
  orden = aplicarEventoCalidad(orden, { tipo:'registrar-medicion', itemIndice:0, caracteristicaId:'ancho', valor:100.3 });
  assert.throws(() => aplicarEventoCalidad(orden, { tipo:'liberar-lote', itemIndice:0 }), /fuera/);
  orden = aplicarEventoCalidad(orden, { tipo:'registrar-medicion', itemIndice:0, caracteristicaId:'ancho', valor:100.1 });
  orden = aplicarEventoCalidad(orden, { tipo:'liberar-lote', itemIndice:0 }, '2026-08-22T18:00:00Z');
  assert.equal(orden.calidad.items[0].liberacion.estado, 'liberado');
});

test('una no conformidad conserva el origen y alimenta la reposición', () => {
  let orden = { id:'ot-nc', planProduccion:crearPlanProduccion(nestingPrueba) };
  orden = aplicarEventoCalidad(orden, { tipo:'abrir-no-conformidad', id:'nc-1', itemIndice:0,
    programaId:'item:0', chapaIndice:0, piezaIndice:1, causa:'rebaba', accion:'recortar', cantidad:2, detalle:'Canto inferior' });
  assert.equal(orden.calidad.noConformidades['nc-1'].piezaIndice, 1);
  assert.equal(resumenCalidad(orden).reposiciones, 2);
  orden = aplicarEventoCalidad(orden, { tipo:'cerrar-no-conformidad', id:'nc-1', resolucion:'Recortadas y controladas' });
  assert.equal(resumenCalidad(orden).reposiciones, 0);
});

/* ================================================================== */
grupo('Costo real por OT');

const cotiReal = cotizarPresupuesto({
  items: [{ nombre: 'Ménsula', shape: makeShape(rect(0, 0, 300, 200, 10), [circle(80, 100, 12)]),
    materialId: 'acero-sae1010', espesor: 2, cantidad: 20, plegado: { pliegues: 2, largoPliegue: 200, angulo: 90 } }],
}, CTX);
const fotoReal = fotoCostoPrevisto(cotiReal);
const ordenBase = () => ({ id: 'ot-real', resumen: cotiReal.resumen, costoPrevisto: fotoReal, planProduccion: crearPlanProduccion(cotiReal) });
const confirmarTodas = (orden, origen = 'chapa-nueva', extra = {}) => {
  for (const p of orden.planProduccion.programas) {
    p.layout.forEach((_, ci) => { orden = aplicarEventoTaller(orden, { tipo: 'confirmar-chapa', programaId: p.id, chapaIndice: ci, origen, ...extra }); });
  }
  return orden;
};
const segPrevistos = (clave) => fotoReal.items.reduce((a, it) => a + it.segundos[clave], 0);

test('la foto del previsto suma lo mismo que la cotización', () => {
  const suma = fotoReal.items.reduce((a, it) => a + it.costos.material + it.costos.corte + it.costos.gas + it.costos.plegado + it.costos.manual + it.costos.externos, 0);
  assert.ok(Math.abs(suma - cotiReal.resumen.costo) < 0.01, `${suma} vs ${cotiReal.resumen.costo}`);
  assert.ok(fotoReal.tasas.precioKg['acero-sae1010'] > 0);
  assert.ok(fotoReal.items[0].programaId);
});

test('sin datos reales NO rellena con el previsto: queda incompleto y dice qué falta', () => {
  const r = costoRealDeOrden(ordenBase(), { materiales: DEFAULT_MATERIALS });
  assert.equal(r.completo, false);
  assert.equal(r.real, null);
  assert.ok(r.rubros.every((x) => x.real === null && x.fuente === 'sin-dato'));
  assert.ok(r.faltan.length >= 3);
});

test('tiempo real igual al previsto y precios iguales: desvío de consumo cero en horas', () => {
  let o = confirmarTodas(ordenBase());
  o.real = { segundos: segPrevistos('corte') + segPrevistos('plegado'),
    porProceso: { corte: segPrevistos('corte'), plegado: segPrevistos('plegado') } };
  const r = costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS });
  assert.equal(r.completo, true, r.faltan.join(' | '));
  for (const k of ['corte', 'gas', 'plegado']) {
    const x = r.rubros.find((y) => y.clave === k);
    assert.ok(Math.abs(x.desvioConsumo) < 0.01, k);
    assert.ok(Math.abs(x.desvioPrecio) < 0.01, k);
  }
  assert.equal(r.rubros.find((y) => y.clave === 'gas').fuente, 'derivado');
});

test('la inflación va al desvío de PRECIO, no al de consumo', () => {
  let o = confirmarTodas(ordenBase());
  o.real = { porProceso: { corte: segPrevistos('corte'), plegado: segPrevistos('plegado') }, segundos: 1 };
  const base = costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS });
  const hoy = { ...fotoReal.tasas, precioKg: { 'acero-sae1010': fotoReal.tasas.precioKg['acero-sae1010'] * 1.2 },
    costoHoraLaser: fotoReal.tasas.costoHoraLaser * 1.1 };
  const r = costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS, hoy });
  const mat = r.rubros.find((y) => y.clave === 'material');
  const mat0 = base.rubros.find((y) => y.clave === 'material');
  assert.equal(mat.desvioConsumo, mat0.desvioConsumo);
  assert.ok(Math.abs(mat.desvioPrecio - mat.real * 0.2) < 0.01);
  const corte = r.rubros.find((y) => y.clave === 'corte');
  assert.ok(Math.abs(corte.desvioConsumo) < 0.01);
  assert.ok(Math.abs(corte.desvioPrecio - corte.real * 0.1) < 0.01);
  assert.ok(r.real.desvioPrecio > 0);
  assert.equal(r.real.desvioConsumo, base.real.desvioConsumo);
});

test('más minutos de máquina es desvío de consumo y baja la utilidad por hora', () => {
  let o = confirmarTodas(ordenBase());
  const c = segPrevistos('corte') * 1.5, p = segPrevistos('plegado');
  o.real = { segundos: c + p, porProceso: { corte: c, plegado: p } };
  const r = costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS });
  const corte = r.rubros.find((y) => y.clave === 'corte');
  assert.ok(Math.abs(corte.desvioPct - 50) < 0.01);
  assert.ok(r.real.utilidadPorHora < r.previsto.utilidadPorHora);
});

test('la chapa del cliente cuenta cero y el retazo devuelto descuenta', () => {
  let o = confirmarTodas(ordenBase(), 'cliente');
  o.real = { porProceso: { corte: 1, plegado: 1 } };
  assert.equal(costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS }).rubros.find((y) => y.clave === 'material').real, 0);
  const sinGuardar = confirmarTodas(ordenBase());
  const guardando = confirmarTodas(ordenBase(), 'chapa-nueva', { guardarRetazo: true });
  const kg = (x) => materialConsumido(x, DEFAULT_MATERIALS).reduce((a, p) => a + p.kgNetos, 0);
  const devuelto = materialConsumido(guardando, DEFAULT_MATERIALS).reduce((a, p) => a + p.kgDevueltos, 0);
  if (devuelto > 0) assert.ok(Math.abs(kg(sinGuardar) - kg(guardando) - devuelto) < 1e-6);
  else assert.equal(kg(sinGuardar), kg(guardando));
});

test('el total suelto con corte y plegado no se reparte inventando proporciones', () => {
  let o = confirmarTodas(ordenBase());
  o.real = { segundos: 3600 };
  const r = costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS });
  assert.equal(r.rubros.find((y) => y.clave === 'corte').real, null);
  assert.equal(r.rubros.find((y) => y.clave === 'plegado').real, null);
  assert.equal(r.completo, false);
});

test('una chapa sin confirmar deja el material sin dato', () => {
  const o = ordenBase();
  o.real = { porProceso: { corte: 1, plegado: 1 } };
  assert.equal(costoRealDeOrden(o, { materiales: DEFAULT_MATERIALS }).rubros.find((y) => y.clave === 'material').real, null);
});

test('una OT vieja sin foto compara sólo horas y lo dice', () => {
  const r = costoRealDeOrden({ resumen: cotiReal.resumen, real: { segundos: 600 } });
  assert.equal(r.modo, 'parcial');
  assert.equal(r.completo, false);
  assert.equal(r.horasReales, 600 / 3600);
});

test('el resumen del taller: por rubro con lo medido, totales sólo con OT completas', async () => {
  const { resumenCostoReal, MINIMO_OT_PATRON } = await import('../src/core/costo-real.js');
  const ctx = { materiales: DEFAULT_MATERIALS };
  const completa = (factor, mes) => {
    const o = confirmarTodas(ordenBase());
    o.id = `ot-${factor}-${mes}`;
    o.real = { fecha: `${mes}-15T10:00:00Z`, sinExternos: true,
      porProceso: { corte: segPrevistos('corte') * factor, plegado: segPrevistos('plegado') } };
    return o;
  };
  // Una OT sin chapas confirmadas: sólo tiene tiempo medido
  const aMedias = ordenBase();
  aMedias.id = 'ot-medias';
  aMedias.real = { porProceso: { corte: segPrevistos('corte') * 3, plegado: segPrevistos('plegado') } };
  const ordenes = [completa(1.2, '2026-10'), completa(1.2, '2026-11'), completa(1.1, '2026-11'), completa(1.3, '2026-11'), aMedias, { id: 'vieja', resumen: { costo: 1 }, real: { segundos: 60 } }];
  const r = resumenCostoReal(ordenes, ctx);
  assert.equal(r.otsConFoto, 5);
  assert.equal(r.otsSinFoto, 1);
  assert.equal(r.totales.ots, 4, 'la OT a medias no entra en los totales');
  const corte = r.rubros.find((x) => x.clave === 'corte');
  assert.equal(corte.ots, 5, 'pero su corte medido sí cuenta en el rubro');
  assert.ok(Math.abs(corte.desvioTipicoPct - 20) < 0.01, `mediana ${corte.desvioTipicoPct}: el 200 % de la OT rara no la mueve`);
  assert.equal(corte.patron, corte.ots >= MINIMO_OT_PATRON);
  assert.ok(r.hallazgos.some((h) => h.rubro === 'corte' && /20 % más/.test(h.msg)));
  assert.deepEqual(r.meses.map((m) => [m.mes, m.ots]), [['2026-10', 1], ['2026-11', 3]]);
  const material = r.rubros.find((x) => x.clave === 'material');
  assert.equal(material.ots, 4, 'la OT sin chapas confirmadas no tiene material medido');
  // Con cuatro OT no hay patrón: se muestra, pero no se señala
  const pocas = resumenCostoReal(ordenes.slice(0, 4), ctx);
  assert.equal(pocas.hallazgos.length, 0);
  assert.ok(Math.abs(r.totales.desvioConsumo - (r.totales.real - r.totales.previsto)) < 1e-6);
  assert.equal(r.totales.desvioPrecio, 0, 'sin precios de hoy no hay desvío de precio');
});

/* ================================================================== */
grupo('Orden de corte: calor y piezas sueltas');

const OC = await import('../src/core/orden-corte.js');
const DW = await import('../src/core/dxf-write.js');
const PLACA_OC = makeShape(rect(0, 0, 150, 100), [circle(20, 20, 5), circle(130, 20, 5), circle(20, 80, 5), circle(130, 80, 5), circle(75, 50, 15)]);
function opsDeChapa(piezas, forma, chapa) {
  const r = nest([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: piezas, shape: forma }], chapa, OPTS_B);
  const ch = r.chapas[0];
  return { ch, ops: DW.operacionesDeCorte(ch.piezas.map((p) => ({ shape: DW.ubicarEnChapa(forma, p), dx: 0, dy: 0 }))) };
}

test('el orden térmico reparte el calor y casi no pasa sobre piezas sueltas', () => {
  const chapa = { w: 1500, h: 1000 };
  const { ops } = opsDeChapa(60, PLACA_OC, chapa);
  const termico = OC.ordenTermico(ops, { ...chapa, espesor: 2 });
  assert.equal(OC.ordenValido(ops, termico), true, 'agujeros antes que su contorno, todo una vez');
  const a = OC.evaluarOrden(DW.ordenPorFilas(ops), { ...chapa, espesor: 2 });
  const b = OC.evaluarOrden(termico, { ...chapa, espesor: 2 });
  // Medido: calor medio 45,7 → 21,0; pasadas 53 → 6; rápidos 66,9 m → 31,1 m
  assert.ok(b.calorMedio < 0.6 * a.calorMedio, `${a.calorMedio} → ${b.calorMedio}`);
  assert.ok(b.calorP90 < 0.6 * a.calorP90, `${a.calorP90} → ${b.calorP90}`);
  assert.ok(b.pasadasSobreSueltas * 3 <= a.pasadasSobreSueltas, `${a.pasadasSobreSueltas} → ${b.pasadasSobreSueltas}`);
  assert.ok(b.rapidoMM <= a.rapidoMM * 1.2, 'no se paga con recorrido en vacío');
});

test('una pieza anidada adentro de un agujero se corta antes que ese agujero', () => {
  const arandela = makeShape(circle(200, 200, 200), [circle(200, 200, 150)]);
  const plaquita = makeShape(rect(0, 0, 90, 40));
  const lista = [
    { shape: arandela, dx: 0, dy: 0 },
    { shape: plaquita, dx: 155, dy: 180 }, // adentro del agujero de la arandela
  ];
  const ops = DW.operacionesDeCorte(lista);
  const orden = OC.ordenTermico(ops, { w: 500, h: 500, espesor: 2 });
  assert.equal(OC.ordenValido(ops, orden), true);
  const pos = (pred) => orden.findIndex(pred);
  const plaquitaFuera = pos((o) => o.piezaIndex === 1 && o.tipo === 'exterior');
  const agujero = pos((o) => o.piezaIndex === 0 && o.tipo === 'interior');
  const arandelaFuera = pos((o) => o.piezaIndex === 0 && o.tipo === 'exterior');
  assert.ok(plaquitaFuera < agujero && agujero < arandelaFuera);
});

test('el DXF de nesting sale en orden térmico sin perder ni repetir contornos', () => {
  const chapa = { w: 1500, h: 1000 };
  const { ch } = opsDeChapa(30, PLACA_OC, chapa);
  const cuenta = (dxf) => (dxf.match(/\n(CIRCLE|LINE|ARC|LWPOLYLINE)\r?\n/g) || []).length;
  const termico = DW.generarDXFNesting(ch, { p: PLACA_OC }, { espesor: 2 });
  const filas = DW.generarDXFNesting(ch, { p: PLACA_OC }, { ordenCorte: 'filas' });
  assert.ok(cuenta(termico) > 150, 'cuenta entidades');
  assert.equal(cuenta(termico), cuenta(filas));
  assert.notEqual(termico, filas);
  const res = DW.resumenOrdenDeCorte(ch, { p: PLACA_OC }, { espesor: 2 });
  assert.ok(res.termico.pasadasSobreSueltas <= res.filas.pasadasSobreSueltas);
});

/* ================================================================== */
grupo('Entradas: dónde perfora y por dónde entra');

const EN = await import('../src/core/entradas.js');
const { segStart: inicioSeg, segEnd: finSeg } = await import('../src/core/geometry.js');

test('un agujero entra en arco tangente, perforando adentro del descarte', () => {
  const pieza = makeShape(rect(0, 0, 150, 100), [circle(40, 50, 6)]);
  const [ag] = EN.entradasDePieza(pieza, { largo: 4, espesor: 2 });
  assert.equal(ag.tipo, 'arco');
  // El arco va de la perforación al contorno, y llega TANGENTE: el radio en
  // el punto de llegada es perpendicular al radio del agujero
  const [px, py] = inicioSeg(ag.segs[0]);
  const [sx, sy] = finSeg(ag.segs[0]);
  cerca(px, ag.perforacion[0], 1e-6); cerca(py, ag.perforacion[1], 1e-6);
  cerca(Math.hypot(sx - 40, sy - 50), 6, 0.01);
  const s = ag.segs[0];
  const radioArco = [sx - s.cx, sy - s.cy];
  const radioAgujero = [sx - 40, sy - 50];
  const cruz = radioArco[0] * radioAgujero[1] - radioArco[1] * radioAgujero[0];
  assert.ok(Math.abs(cruz) < 1e-3 * 6 * s.r, 'llega tangente');
  // La perforación queda a más del cráter del canto
  assert.ok(Math.hypot(px - 40, py - 50) <= 6 - EN.radioCrater(2));
});

test('un agujero más chico que la entrada se perfora en el centro; uno menor que el cráter se avisa', () => {
  const chico = EN.entradaDeContorno(circle(0, 0, 1.5), { interior: true, largo: 4, espesor: 2 });
  assert.equal(chico.tipo, 'centro');
  assert.match(chico.aviso, /centro/);
  const imposible = EN.entradaDeContorno(circle(0, 0, 0.5), { interior: true, largo: 4, espesor: 2 });
  assert.equal(imposible.tipo, null);
  assert.match(imposible.aviso, /cráter/);
});

test('el contorno exterior entra desde afuera, por una esquina', () => {
  const pieza = makeShape(rect(10, 10, 100, 60));
  const e = EN.entradasDePieza(pieza, { largo: 4, espesor: 2 }).find((x) => !x.interior);
  assert.equal(e.tipo, 'recta');
  assert.equal(e.esquina, true);
  cerca(e.largo, 4, 1e-9);
  assert.ok(e.perforacion[0] < 10 && e.perforacion[1] < 10, 'perfora afuera de la pieza');
});

test('en una chapa apretada, la entrada que no tiene lugar se dice, no se inventa', () => {
  // Grilla de 3 × 3 a 1 mm: la pieza del medio no tiene dónde perforar
  const piezas = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) piezas.push(makeShape(rect(i * 101, j * 101, 100, 100)));
  const r = EN.entradasDeChapa(piezas, { largo: 4, espesor: 2, limites: { w: 302, h: 302 } });
  const medio = r.entradas.find((e) => e.pieza === 4 && !e.interior);
  assert.equal(medio.tipo, null);
  assert.ok(r.sinLugar >= 1);
  assert.equal(r.avisos[0].nivel, 'error');
  // Con 5 mm de separación todas tienen lugar
  const holgadas = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) holgadas.push(makeShape(rect(10 + i * 105, 10 + j * 105, 100, 100)));
  assert.equal(EN.entradasDeChapa(holgadas, { largo: 4, espesor: 2, limites: { w: 330, h: 330 } }).sinLugar, 0);
});

test('la capa ENTRADAS sale sólo si se pide', () => {
  const r = nest([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 6, shape: PLACA_OC }], { w: 1000, h: 600 }, OPTS_B);
  const sin = DW.generarDXFNesting(r.chapas[0], { p: PLACA_OC }, { espesor: 2 });
  const con = DW.generarDXFNesting(r.chapas[0], { p: PLACA_OC }, { espesor: 2, entradas: true });
  assert.equal(/\nENTRADAS\r?\n/.test(sin.split('ENTITIES')[1]), false);
  assert.equal(/\nENTRADAS\r?\n/.test(con.split('ENTITIES')[1]), true);
  assert.equal(DW.resumenOrdenDeCorte(r.chapas[0], { p: PLACA_OC }, { espesor: 2 }).entradas.sinLugar, 0);
});

/* ================================================================== */
grupo('Simulación de corte: rápidos, perforaciones y riesgos');

const SIM = await import('../src/core/simulacion-corte.js');

test('la simulación de una chapa usa el mismo modelo que cobra el cotizador', () => {
  const r = nest([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 40, shape: PLACA_OC }], { w: 1500, h: 1000 }, OPTS_B);
  const ch = r.chapas[0];
  const s = SIM.simularChapa(ch, { p: PLACA_OC }, { material: acero, espesor: 2 });
  assert.equal(s.error, undefined);
  const uni = tiempoCortePieza(PLACA_OC, acero, 2);
  const n = ch.piezas.length;
  // Corte y perforación son el mismo cálculo por pieza, sumado
  assert.ok(Math.abs(s.totales.corte - uni.tCorte * n) < 1e-6 * n, `${s.totales.corte} vs ${uni.tCorte * n}`);
  assert.ok(Math.abs(s.totales.perforacion - uni.tPierce * n) < 1e-6 * n);
  assert.equal(s.totales.perforaciones, uni.piercings * n);
  // Los eventos son contiguos y suman el total
  let t = 0;
  for (const e of s.eventos) { assert.ok(Math.abs(e.t0 - t) < 1e-9); t = e.t1; }
  assert.ok(Math.abs(t - s.totales.total) < 1e-9);
  assert.ok(Math.abs(s.totales.haz + s.totales.rapido - s.totales.total) < 1e-6);
  // Un corte por contorno, ninguno repetido
  const cortes = s.eventos.filter((e) => e.tipo === 'corte');
  assert.equal(cortes.length, uni.piercings * n);
  assert.equal(new Set(cortes.map((e) => e.opId)).size, cortes.length);
});

test('un rápido corto nunca llega a la velocidad máxima', () => {
  const v = 80000 / 60, a = 1.2 * 9806.65;
  assert.ok(SIM.tiempoRapido(10, v, a) > 10 / v * 3, 'arrancar y frenar pesa más que la distancia');
  assert.ok(Math.abs(SIM.tiempoRapido(3000, v, a) - (3000 / v + v / a)) < 1e-9);
  assert.equal(SIM.tiempoRapido(0, v, a), 0);
});

test('sin velocidad de tabla la simulación no inventa una', () => {
  const r = nest([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 2, shape: PLACA_OC }], { w: 1000, h: 600 }, OPTS_B);
  const s = SIM.simularChapa(r.chapas[0], { p: PLACA_OC }, { material: inox, espesor: 40 });
  assert.ok(s.error, 'inox de 40 mm en 3 kW');
});

test('piezas chicas: riesgo de vuelco, y choque si un rápido les pasa por encima', () => {
  const chica = makeShape(rect(0, 0, 40, 30), [circle(20, 15, 4)]);
  const r = nest([{ id: 'c', nombre: 'c', w: 40, h: 30, cantidad: 50, shape: chica }], { w: 500, h: 500 }, OPTS_B);
  const s = SIM.simularChapa(r.chapas[0], { c: chica }, { material: acero, espesor: 2 });
  assert.ok(s.riesgos.some((x) => x.tipo === 'caida'));
  const choques = s.riesgos.filter((x) => x.tipo === 'choque');
  // Cada choque corresponde a un rápido marcado
  assert.equal(s.eventos.some((e) => e.tipo === 'rapido' && e.choque), choques.length > 0);
  // Con micro-uniones quedan sujetas: no hay vuelco ni choque
  const conTabs = SIM.simularChapa(r.chapas[0], { c: chica }, { material: acero, espesor: 2, microUniones: ['c'] });
  assert.equal(conTabs.riesgos.length, 0);
  // Una placa que apoya en dos listones no tiene riesgo
  assert.equal(SIM.riesgoApoyo({ minX: 0, minY: 0, maxX: 300, maxY: 150 }, 100), null);
  assert.equal(SIM.riesgoApoyo({ minX: 0, minY: 0, maxX: 300, maxY: 60 }, 100), 'vuelco');
  assert.equal(SIM.riesgoApoyo({ minX: 0, minY: 0, maxX: 80, maxY: 60 }, 100), 'caida');
});

test('la posición del cabezal recorre la simulación de punta a punta', () => {
  const r = nest([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 4, shape: PLACA_OC }], { w: 1000, h: 600 }, OPTS_B);
  const s = SIM.simularChapa(r.chapas[0], { p: PLACA_OC }, { material: acero, espesor: 2 });
  const fin = SIM.posicionEn(s, s.totales.total);
  const ult = s.eventos.at(-1);
  assert.deepEqual(fin.punto, ult.pts.at(-1));
  const medio = SIM.posicionEn(s, s.totales.total / 2);
  assert.ok(medio.punto.every(Number.isFinite));
  const pts = [[0, 0], [10, 0], [10, 10]];
  assert.deepEqual(SIM.polilineaHasta(pts, 0.25), [[0, 0], [5, 0]]);
});

/* ================================================================== */
grupo('Compensación de sangría (kerf)');

const KF = await import('../src/core/kerf.js');
const GEO = await import('../src/core/geometry.js');

/** Distancia mínima y máxima de un contorno compensado al original. */
function distanciasAlOriginal(orig, comp) {
  const a = flattenPath(orig, 0.001), b = flattenPath(comp, 0.001);
  const dseg = (p, [ax, ay], [bx, by]) => {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l)) : 0;
    return Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy);
  };
  let min = Infinity, max = 0;
  for (const p of b) {
    let d = Infinity;
    for (let i = 0; i < a.length - 1; i++) d = Math.min(d, dseg(p, a[i], a[i + 1]));
    min = Math.min(min, d); max = Math.max(max, d);
  }
  return { min, max };
}

test('un rectángulo con agujero: la pieza crece y el agujero achica media sangría, exacto', () => {
  const pl = makeShape(rect(0, 0, 100, 50), [circle(50, 25, 5)]);
  const c = KF.compensarPieza(pl, 0.2);
  assert.equal(c.errores.length, 0);
  const b = pathBBox(c.shape.outer);
  assert.ok(Math.abs(b.w - 100.2) < 1e-9 && Math.abs(b.h - 50.2) < 1e-9);
  // Esquinas redondas de radio 0,1 (el haz es redondo): A + P·h + π·h²
  assert.ok(Math.abs(GEO.pathArea(c.shape.outer) - (5000 + 300 * 0.1 + Math.PI * 0.01)) < 1e-6);
  assert.ok(Math.abs(Math.abs(GEO.pathArea(c.shape.holes[0])) - Math.PI * 4.9 ** 2) < 1e-6);
  // Siguen siendo arcos: nada se aplanó
  assert.equal(c.shape.holes[0].segs.length, 1);
  assert.equal(c.shape.holes[0].segs[0].t, 'A');
});

test('esquinas cóncavas, radios, colisos y contornos horarios quedan a media sangría exacta', () => {
  const casos = [
    makeShape(polyline([[0, 0], [100, 0], [100, 30], [30, 30], [30, 80], [0, 80]])),
    makeShape(polyline([[0, 0], [0, 80], [30, 80], [30, 30], [100, 30], [100, 0]])), // horario
    makeShape(rect(0, 0, 100, 50, 8), [slot(50, 25, 40, 10, 30), polyline([[10, 10], [10, 40], [25, 40], [25, 25], [18, 25], [18, 10]])]),
    // Mordida semicircular cóncava en el lado de abajo
    makeShape({ closed: true, segs: [GEO.line(0, 0, 40, 0), GEO.arc(50, 0, 10, Math.PI, 0, false), GEO.line(60, 0, 100, 0), GEO.line(100, 0, 100, 50), GEO.line(100, 50, 0, 50), GEO.line(0, 50, 0, 0)] }),
  ];
  for (const sh of casos) {
    const c = KF.compensarPieza(sh, 0.3);
    assert.equal(c.errores.length, 0, JSON.stringify(c.errores));
    const ext = distanciasAlOriginal(sh.outer, c.shape.outer);
    assert.ok(Math.abs(ext.min - 0.15) < 2e-3 && Math.abs(ext.max - 0.15) < 2e-3, `exterior ${ext.min} ${ext.max}`);
    assert.ok(Math.abs(GEO.pathArea(c.shape.outer)) > Math.abs(GEO.pathArea(sh.outer)), 'el exterior crece');
    (sh.holes || []).forEach((h, k) => {
      const d = distanciasAlOriginal(h, c.shape.holes[k]);
      assert.ok(Math.abs(d.min - 0.15) < 2e-3 && Math.abs(d.max - 0.15) < 2e-3, `agujero ${k}: ${d.min} ${d.max}`);
      assert.ok(Math.abs(GEO.pathArea(c.shape.holes[k])) < Math.abs(GEO.pathArea(h)), 'el agujero achica');
    });
    assert.equal(auditarFabricabilidad(c.shape, { espesor: 2 }).bloqueado, false, 'la pieza compensada sigue siendo cortable');
  }
});

test('lo que no se puede compensar se bloquea, no se acomoda', () => {
  assert.ok(KF.compensarPieza(makeShape(rect(0, 0, 50, 50), [circle(25, 25, 0.08)]), 0.2).errores[0].msg.includes('radio'));
  assert.ok(KF.compensarPieza(makeShape(rect(0, 0, 50, 50), [rect(10, 10, 0.2, 20)]), 0.3).errores.length > 0, 'ranura más angosta que la sangría');
  assert.ok(KF.desplazarContorno({ closed: false, segs: [GEO.line(0, 0, 10, 0)] }, 0.1).error.includes('abierto'));
  assert.equal(KF.compensarPieza(makeShape(rect(0, 0, 50, 50), [circle(25, 25, 0.08)]), 0.2).shape, null);
});

test('una pieza de varias partes se compensa entera', () => {
  const dos = { ...makeShape(rect(0, 0, 50, 50)), partes: [{ outer: rect(0, 0, 50, 50), holes: [] }, { outer: rect(60, 0, 30, 30), holes: [circle(75, 15, 5)] }] };
  const c = KF.compensarPieza(dos, 0.2);
  assert.equal(c.shape.partes.length, 2);
  assert.ok(Math.abs(pathBBox(c.shape.partes[1].outer).w - 30.2) < 1e-9);
  assert.ok(Math.abs(c.shape.partes[1].holes[0].segs[0].r - 4.9) < 1e-12);
});

test('qué sangría usar: medida, interpolada, general o estimada, y nunca extrapolada', () => {
  const maq = { optica: { sangrias: [
    { materialId: 'acero-sae1010', gas: 'O2', espesor: 2, mm: 0.2 },
    { materialId: 'acero-sae1010', gas: 'O2', espesor: 6, mm: 0.4 },
  ] } };
  assert.deepEqual(KF.sangriaPara(maq, { materialId: 'acero-sae1010', espesor: 2, gas: 'O2' }).mm, 0.2);
  const i = KF.sangriaPara(maq, { materialId: 'acero-sae1010', espesor: 4, gas: 'O2' });
  assert.equal(i.origen, 'interpolada');
  assert.equal(i.mm, 0.3);
  assert.equal(KF.sangriaPara(maq, { materialId: 'acero-sae1010', espesor: 10, gas: 'O2' }).origen, 'sin datos', 'fuera de lo medido no se extrapola');
  assert.equal(KF.sangriaPara(maq, { materialId: 'acero-sae1010', espesor: 2, gas: 'N2' }).origen, 'sin datos', 'otro gas es otra sangría');
  assert.equal(KF.sangriaPara({ optica: { sangriaMedida: 0.18 } }, { materialId: 'x', espesor: 3 }).origen, 'medida general');
});

test('la sangría del cuadrado de prueba cancela el error de escala', () => {
  const r = KF.medirSangria({ nominal: 100, pieza: 99.85, agujero: 100.17 });
  assert.equal(r.mm, 0.16);
  assert.ok(Math.abs(r.escala - 1.0001) < 1e-9);
  assert.equal(KF.medirSangria({ nominal: 100, pieza: 99.85 }).mm, 0.15);
  assert.ok(KF.medirSangria({ nominal: 100, pieza: 101 }).error, 'una pieza más grande que el nominal no es sangría');
});

test('por defecto el DXF sale sin compensar y dice cuánto cargar en el CAM', () => {
  const maq = { optica: { sangrias: [{ materialId: 'a', gas: 'N2', espesor: 2, mm: 0.15 }] } };
  const sin = KF.kerfDeExportacion(maq, { materialId: 'a', espesor: 2, gas: 'N2' });
  assert.equal(sin.compensar, false);
  assert.equal(sin.kerf, 0);
  assert.match(sin.leyenda, /cargar kerf 0\.15 mm/);
  const con = KF.kerfDeExportacion({ optica: { ...maq.optica, compensarEnDXF: true } }, { materialId: 'a', espesor: 2, gas: 'N2' });
  assert.equal(con.kerf, 0.15);
  assert.match(con.leyenda, /NO compensar en el CAM/);
  // Sin valor conocido no se compensa aunque esté pedido
  assert.equal(KF.kerfDeExportacion({ optica: { compensarEnDXF: true } }, { materialId: 'a', espesor: 2 }).compensar, false);
  const r = nest([{ id: 'p', nombre: 'p', w: 150, h: 100, cantidad: 2, shape: PLACA_OC }], { w: 1000, h: 600 }, OPTS_B);
  assert.match(DW.generarDXFNesting(r.chapas[0], { p: PLACA_OC }, { espesor: 2, leyendaKerf: sin.leyenda }), /cargar kerf 0\.15 mm/);
});

test('las micro-uniones se ponen DESPUÉS de compensar, en los mismos lados', () => {
  const sh = makeShape(rect(0, 0, 60, 40), [circle(30, 20, 6)]);
  const plan = planificarMicroUniones(sh, { espesor: 1.5, material: acero, modo: 'si' });
  assert.ok(plan.activa);
  const sinKerf = KF.formaParaDXF(sh, { kerf: 0, microUniones: plan });
  assert.deepEqual(sinKerf.shape.outer, aplicarMicroUniones(sh, plan).outer, 'sin sangría queda igual que antes');
  const con = KF.formaParaDXF(sh, { kerf: 0.2, microUniones: plan });
  assert.equal(con.errores.length, 0);
  // Mismo número de tramos abiertos: cada puente parte una recta en dos
  const rectas = (p) => p.segs.filter((s) => s.t === 'L').length;
  assert.equal(rectas(con.shape.outer) - 4, rectas(sinKerf.shape.outer) - 4);
  // Y cada hueco del contorno abierto está sobre el contorno compensado (a 0,1 del original)
  const ext = distanciasAlOriginal(sh.outer, { closed: false, segs: con.shape.outer.segs });
  assert.ok(Math.abs(ext.max - 0.1) < 2e-3);
});

/* ================================================================== */
grupo('Tandas: varias OT en la misma chapa');

const T = await import('../src/core/tandas.js');
const PLACA_T = makeShape(rect(0, 0, 500, 400));
function otDePrueba(id, items, extra = {}) {
  const c = cotizarPresupuesto({ items }, CTX);
  return { id, numero: id, estado: 'pendiente', cliente: { nombre: 'Cliente ' + id },
    planProduccion: crearPlanProduccion(c, items, items.map((i) => i.shape)), ...extra };
}
const itemPlaca = (cantidad, extra = {}) => ({ nombre: 'Placa', shape: PLACA_T, materialId: 'acero-sae1010', espesor: 2, cantidad, ...extra });
const OPTS_T = { separacion: DEFAULT_CONFIG.produccion.separacionPiezas, margen: DEFAULT_CONFIG.produccion.margenChapa };

test('el plan congela la geometría con la que se anidó, y el grano', () => {
  const o = otDePrueba('A', [itemPlaca(10, { laminado: 'x' })]);
  const p = o.planProduccion.programas[0];
  assert.deepEqual(p.formas.p, PLACA_T);
  assert.deepEqual(p.giros.p, GIROS_LAMINADO.x);
  // Sin geometría (OT vieja) el programa no se puede juntar y se dice por qué
  const vieja = { ...o, planProduccion: { programas: [{ ...p, formas: undefined }] } };
  assert.match(T.programaCombinable(vieja, vieja.planProduccion.programas[0]).motivo, /anterior/);
});

test('dos OT con la última chapa a medias se cortan en una chapa menos', () => {
  // 8 placas por chapa: 10 + 10 son 2 + 2 chapas por separado y 3 juntas
  const a = otDePrueba('A', [itemPlaca(10)]);
  const b = otDePrueba('B', [itemPlaca(10)]);
  const [g] = T.gruposCombinables([a, b]);
  assert.equal(g.miembros.length, 2);
  const r = T.armarTanda(g.miembros, [a, b], OPTS_T);
  assert.equal(r.ok, true, r.motivo);
  assert.equal(r.chapasAntes, 4);
  assert.equal(r.chapasDespues, 3);
  // Cada posición vendida aparece UNA vez, en su OT
  const pos = r.tanda.layout.flatMap((c) => c.piezas.map((p) => `${p.ot.ordenId}:${p.ot.chapaIndice}:${p.ot.piezaIndice}`));
  assert.equal(pos.length, 20);
  assert.equal(new Set(pos).size, 20);
  const v = T.validarTanda({ miembros: g.miembros, layout: r.tanda.layout }, [a, b], [], OPTS_T);
  assert.equal(v.ok, true, v.motivo);
  for (let ci = 0; ci < r.tanda.layout.length; ci++) {
    cerca(Object.values(T.repartoDeChapa(r.tanda, ci)).reduce((x, y) => x + y, 0), 1, 1e-9);
  }
});

test('el servidor no acepta una tanda tocada a mano', () => {
  const a = otDePrueba('A', [itemPlaca(10)]);
  const b = otDePrueba('B', [itemPlaca(10)]);
  const [g] = T.gruposCombinables([a, b]);
  const { tanda } = T.armarTanda(g.miembros, [a, b], OPTS_T);
  const copia = JSON.parse(JSON.stringify(tanda.layout));
  // Una pieza duplicada
  copia[0].piezas.push({ ...copia[0].piezas[0] });
  assert.equal(T.validarTanda({ miembros: g.miembros, layout: copia }, [a, b], [], OPTS_T).ok, false);
  // Una pieza encimada sobre otra
  const encimada = JSON.parse(JSON.stringify(tanda.layout));
  const [p0, p1] = encimada[0].piezas;
  p1.x = p0.x; p1.y = p0.y; p1.rot = p0.rot;
  p1.poly = p0.poly.map((q) => [...q]);
  assert.match(T.validarTanda({ miembros: g.miembros, layout: encimada }, [a, b], [], OPTS_T).motivo, /menos de/);
  // Una pieza que falta
  const falta = JSON.parse(JSON.stringify(tanda.layout));
  falta[0].piezas.pop();
  assert.match(T.validarTanda({ miembros: g.miembros, layout: falta }, [a, b], [], OPTS_T).motivo, /faltan/);
});

test('no se junta lo empezado, lo del cliente, lo de otro material ni lo que no ahorra', () => {
  const base = otDePrueba('A', [itemPlaca(10)]);
  const pid = base.planProduccion.programas[0].id;
  const enCorte = { ...otDePrueba('B', [itemPlaca(10)]), estado: 'corte' };
  const empezada = otDePrueba('C', [itemPlaca(10)], { taller: { corte: { programas: { [pid]: { piezas: { '0:0': { estado: 'retirada' } } } } } } });
  const cliente = otDePrueba('D', [itemPlaca(10, { materialCliente: true })]);
  const inox = otDePrueba('E', [itemPlaca(10, { materialId: 'inox-304' })]);
  assert.deepEqual(T.gruposCombinables([base, enCorte, empezada, cliente, inox]), []);
  assert.match(T.programaCombinable(empezada, empezada.planProduccion.programas[0]).motivo, /empezó/);
  assert.match(T.programaCombinable(cliente, cliente.planProduccion.programas[0]).motivo, /cliente/);
  // Dos OT que juntas usan las mismas chapas: no se arma
  const x = otDePrueba('X', [itemPlaca(8)]);
  const y = otDePrueba('Y', [itemPlaca(8)]);
  const r = T.armarTanda(T.gruposCombinables([x, y])[0].miembros, [x, y], OPTS_T);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /las mismas/);
});

test('en la tanda manda el grano de cada OT', () => {
  const a = otDePrueba('A', [itemPlaca(14, { laminado: 'y' })]);
  const b = otDePrueba('B', [itemPlaca(10)]);
  const [g] = T.gruposCombinables([a, b]);
  const r = T.armarTanda(g.miembros, [a, b], OPTS_T);
  assert.equal(r.ok, true, r.motivo);
  const deA = r.tanda.layout.flatMap((c) => c.piezas).filter((p) => p.ot.ordenId === 'A');
  assert.equal(deA.length, 14);
  assert.ok(deA.every((p) => giroPermitido(p.rot, GIROS_LAMINADO.y)));
  assert.equal(T.validarTanda({ miembros: g.miembros, layout: r.tanda.layout }, [a, b], [], OPTS_T).ok, true);
});

test('el material de la tanda se reparte a cada OT por el área de sus piezas', () => {
  const a = otDePrueba('A', [itemPlaca(10)]);
  const b = otDePrueba('B', [itemPlaca(10)]);
  const [g] = T.gruposCombinables([a, b]);
  let { tanda } = T.armarTanda(g.miembros, [a, b], OPTS_T);
  tanda = { ...tanda, id: 't1', numero: 'TC-1' };
  const pid = a.planProduccion.programas[0].id;
  // La OT ya no confirma su chapa: se confirma en la tanda
  const enTanda = { ...a, taller: { corte: { programas: { [pid]: { tanda: { id: 't1', numero: 'TC-1' } } } } } };
  assert.throws(() => aplicarEventoTaller(enTanda, { tipo: 'confirmar-chapa', programaId: pid, chapaIndice: 0, origen: 'chapa-nueva' }), /tanda TC-1/);
  assert.throws(() => T.confirmarChapaTanda(tanda, { chapaIndice: 0, origen: 'cliente' }), /Origen/);

  for (let ci = 0; ci < tanda.layout.length; ci++) {
    tanda = T.confirmarChapaTanda(tanda, { chapaIndice: ci, origen: 'chapa-nueva', guardarRetazo: false });
  }
  // Repetir la misma confirmación no cambia nada; una distinta no se acepta
  assert.deepEqual(T.confirmarChapaTanda(tanda, { chapaIndice: 0, origen: 'chapa-nueva', guardarRetazo: false }).taller.chapas, tanda.taller.chapas);
  assert.throws(() => T.confirmarChapaTanda(tanda, { chapaIndice: 0, origen: 'retazo' }), /silencio/);

  const acero = DEFAULT_MATERIALS.find((m) => m.id === 'acero-sae1010');
  const kgChapa = (2440 * 1220 * 2 * acero.densidad) / 1e6;
  let total = 0;
  for (const o of [a, b]) {
    const ct = T.consumoTandaDeOrden(tanda, o.id, pid);
    const conTanda = { ...o, taller: { corte: { programas: { [pid]: { tanda: { id: 't1' }, consumoTanda: ct } } } } };
    const [m] = materialConsumido(conTanda, DEFAULT_MATERIALS);
    assert.equal(m.completo, true);
    total += m.kgNetos;
  }
  // Las dos OT juntas pagan exactamente las 3 chapas físicas, no las 4 vendidas
  cerca(total, 3 * kgChapa, 1e-6);
});

test('una tanda se deshace sólo si no pasó nada en el taller', () => {
  const a = otDePrueba('A', [itemPlaca(10)]);
  const b = otDePrueba('B', [itemPlaca(10)]);
  const [g] = T.gruposCombinables([a, b]);
  const { tanda } = T.armarTanda(g.miembros, [a, b], OPTS_T);
  assert.equal(T.puedeDeshacerTanda(tanda, [a, b]).ok, true);
  const conChapa = T.confirmarChapaTanda(tanda, { chapaIndice: 0, origen: 'chapa-nueva' });
  assert.match(T.puedeDeshacerTanda(conChapa, [a, b]).motivo, /confirmadas/);
});

/* ================================================================== */
grupo('Conexión con la máquina: actividad, cola y pasarela');

async function testAsync(nombre, fn) {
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

/** Una muestra por segundo desde `t0`, con el estado que diga `f(i)`. */
function serieMaquina(segundos, f, t0 = Date.UTC(2026, 11, 9, 12, 0, 0)) {
  return Array.from({ length: segundos }, (_, i) => ({
    fecha: new Date(t0 + i * 1000).toISOString(), ...f(i),
  }));
}
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
const enT = (seg) => new Date(T0 + seg * 1000);

test('los episodios suman lo mismo que el resumen del tablero', () => {
  // Si no, la misma pantalla mostraría dos totales distintos para el turno.
  const m = serieMaquina(600, (i) => ({ estado: i < 200 ? 'produciendo' : i < 400 ? 'inactiva' : 'pausada' }));
  const ahora = enT(605);
  const act = actividadMaquina(m, ahora);
  const res = resumirTelemetria(m, ahora);
  const sumaEp = act.episodios.reduce((s, e) => s + e.segundos, 0);
  assert.ok(Math.abs(sumaEp - res.tiempoConectado) < 1e-6, `${sumaEp} vs ${res.tiempoConectado}`);
  assert.equal(act.ocioso.inactiva, res.segundosPorEstado.inactiva);
  assert.equal(act.ocioso.pausada, res.segundosPorEstado.pausada);
  assert.deepEqual(act.episodios.map((e) => e.estado), ['produciendo', 'inactiva', 'pausada']);
});

test('un hueco de señal es "sin señal", no parada ni producción', () => {
  /* La pasarela se cae cuando se corta la luz: atribuirle esos minutos al
     último estado conocido diría que la máquina siguió cortando a oscuras. */
  const antes = serieMaquina(60, () => ({ estado: 'produciendo' }));
  const despues = serieMaquina(60, () => ({ estado: 'produciendo' }), T0 + 20 * 60000);
  const act = actividadMaquina([...antes, ...despues], new Date(T0 + 20 * 60000 + 61000));
  const sinSenal = act.episodios.filter((e) => e.estado === 'sin-senal');
  assert.equal(sinSenal.length, 1);
  // 20 min de hueco menos los 30 s de tope que cubre la última muestra previa.
  assert.ok(Math.abs(act.sinSenal.segundos - (20 * 60 - 59 - 30)) < 1, String(act.sinSenal.segundos));
  assert.equal(act.ocioso.segundos, 0, 'el hueco no se cuenta como ocio');
  assert.ok(act.emision.porEstado * 3600 < 200, 'ni como producción');
});

test('las paradas cortas suman al ocio pero no se listan', () => {
  const m = serieMaquina(900, (i) => ({
    estado: i < 60 ? 'inactiva' : i < 300 ? 'produciendo' : i < 600 ? 'pausada' : 'produciendo',
  }));
  const act = actividadMaquina(m, enT(900));
  assert.equal(act.ocioso.segundos, 60 + 300);
  assert.equal(act.ocioso.paradas.length, 1, 'sólo la de 5 min (≥ 2 min)');
  assert.equal(act.ocioso.paradas[0].estado, 'pausada');
  assert.equal(act.ocioso.paradas[0].segundos, 300);
});

test('preparar no es ocio, y apagada tampoco', () => {
  const m = serieMaquina(300, (i) => ({ estado: i < 100 ? 'apagada' : i < 200 ? 'preparando' : 'inactiva' }));
  const act = actividadMaquina(m, enT(300));
  assert.equal(act.ocioso.segundos, 100);
  assert.equal(act.ocioso.preparando, 100);
});

test('diez muestras con la misma alarma son UNA alarma; un texto nuevo abre otra', () => {
  const m = serieMaquina(40, (i) => (
    i < 10 ? { estado: 'produciendo' }
      : i < 20 ? { estado: 'alarma', alarma: 'Colisión del cabezal' }
        : i < 25 ? { estado: 'alarma', alarma: 'Presión de gas baja' }
          : { estado: 'inactiva' }
  ));
  const al = alarmasMaquina(m, enT(40));
  assert.equal(al.length, 2);
  assert.equal(al[0].texto, 'Colisión del cabezal');
  assert.equal(al[0].segundos, 10);
  assert.equal(al[1].segundos, 5);
  assert.ok(!al[0].abierta && !al[1].abierta);
});

test('una alarma de la FUENTE cuenta aunque el CNC esté en espera', () => {
  const m = serieMaquina(10, () => ({ estado: 'inactiva', laser: { alarma: 'Temperatura del chiller alta' } }));
  const al = alarmasMaquina(m, enT(10));
  assert.equal(al.length, 1);
  assert.equal(al[0].fuente, 'fuente');
  assert.ok(al[0].abierta, 'sigue activa en la última muestra y hay señal');
});

test('una alarma no se estira a través de un hueco de señal', () => {
  const a = serieMaquina(5, () => ({ estado: 'alarma', alarma: 'E-STOP' }));
  const b = serieMaquina(5, () => ({ estado: 'alarma', alarma: 'E-STOP' }), T0 + 3600000);
  const al = alarmasMaquina([...a, ...b], new Date(T0 + 3600000 + 5000));
  assert.equal(al.length, 2, 'son dos episodios: no sabemos qué pasó en la hora del medio');
  assert.ok(al.every((x) => x.segundos < 60));
});

test('horas de emisión: el contador de la fuente le gana al estado', () => {
  // 2 h de producción con el contador subiendo 1,5 h: los rápidos no emiten.
  const m = serieMaquina(7200, (i) => ({ estado: 'produciendo', laser: { horasEmitiendo: 1000 + (i / 7199) * 1.5 } }));
  const e = horasEmision(m, enT(7200));
  assert.equal(e.fuente, 'contador');
  assert.ok(Math.abs(e.horas - 1.5) < 1e-6, String(e.horas));
  assert.ok(e.porEstado > 1.99, 'el estado da la cota superior');
  assert.equal(e.cotaSuperior, false);
});

test('un contador de horas ENTERAS que salta 1 en un segundo no se descarta', () => {
  // Muchas fuentes cuentan horas enteras: 1203 → 1204 entre dos muestras.
  const m = serieMaquina(120, (i) => ({ estado: 'produciendo', laser: { horasEmitiendo: i < 60 ? 1203 : 1204 } }));
  const e = horasEmision(m, enT(120));
  assert.equal(e.descartes.length, 0);
  assert.equal(e.horas, 1);
  assert.equal(e.resolucionContador, 1, 'y se informa la resolución: en un turno es ± 1 h');
});

test('un salto imposible del contador se descarta y se cuenta, y un reinicio no resta', () => {
  /* Palabras invertidas en un uint32: 1203 h se lee como 78.839.808 h. Se ve
     creíble en un tablero y destruye cualquier total. */
  const m = [
    ...serieMaquina(10, () => ({ estado: 'produciendo', laser: { horasEmitiendo: 1203.0 } })),
    { fecha: enT(10).toISOString(), estado: 'produciendo', laser: { horasEmitiendo: 78839808 } },
    { fecha: enT(11).toISOString(), estado: 'produciendo', laser: { horasEmitiendo: 2 } },
    { fecha: enT(3611).toISOString(), estado: 'produciendo', laser: { horasEmitiendo: 2.5 } },
  ];
  const e = horasEmision(m, enT(3612));
  assert.equal(e.descartes.length, 1);
  assert.equal(e.reinicios, 1);
  assert.ok(Math.abs(e.horas - 0.5) < 1e-9, String(e.horas));
});

test('sin contador, la potencia; sin potencia, el estado marcado como cota superior', () => {
  const conPot = serieMaquina(100, (i) => ({ estado: 'produciendo', laser: { potenciaW: i % 2 ? 2400 : 0 } }));
  const a = horasEmision(conPot, enT(100));
  assert.equal(a.fuente, 'potencia');
  assert.ok(Math.abs(a.horas * 3600 - 50) < 1e-6);
  const b = horasEmision(serieMaquina(100, () => ({ estado: 'produciendo' })), enT(100));
  assert.equal(b.fuente, 'estado');
  assert.equal(b.cotaSuperior, true);
  const c = horasEmision([], enT(0));
  assert.equal(c.horas, null, 'sin muestras no hay número, ni siquiera cero');
});

test('la muestra lleva el id de la pasarela, y sin id sigue entrando', () => {
  assert.equal(normalizarMuestra({ estado: 'inactiva', id: 'abc' }).id, 'abc');
  assert.equal(normalizarMuestra({ estado: 'inactiva' }).id, null);
});

test('la pasarela fecha la muestra al LEER, no al enviar', () => {
  // Una muestra que pasó una hora en la cola tiene que caer en su minuto.
  const cuando = new Date('2026-12-09T08:00:00Z');
  const m = armarMuestra({ 'laser.potenciaW': 0 }, { maquinaId: 'laser-3kw' }, cuando);
  assert.equal(m.fecha, cuando.toISOString());
  assert.ok(m.id && m.id.length >= 16);
  assert.notEqual(armarMuestra({}, {}, cuando).id, m.id);
});

test('una alarma leída por código: de la fuente va al bloque láser, del CNC pone estado alarma', () => {
  const f = armarMuestra({ _alarma: 'Código de alarma 7', 'laser.potenciaW': 0 }, { alarma: { origen: 'fuente' } });
  assert.equal(f.laser.alarma, 'Código de alarma 7');
  assert.equal(f.estado, 'inactiva', 'la fuente en falla no inventa el estado del CNC');
  const c = armarMuestra({ _alarma: 'Fin de carrera X+' }, { alarma: { origen: 'cnc' } });
  assert.equal(c.estado, 'alarma');
  assert.equal(c.alarma, 'Fin de carrera X+');
  assert.equal(textoAlarma(0, {}), null, '0 es sin alarma');
  assert.equal(textoAlarma(12, { 12: 'Sobretemperatura' }), 'Sobretemperatura');
  assert.equal(textoAlarma(13, {}), 'Código de alarma 13', 'un código sin texto se informa igual');
});

test('OPC UA y MTConnect avisan qué falta en vez de fingir que andan', () => {
  for (const adaptador of ['opcua', 'mtconnect']) {
    assert.throws(() => crearAdaptador({ adaptador }), /todavía no está implementado/);
  }
  assert.throws(() => crearAdaptador({ adaptador: 'fanuc-magico' }), /desconocido/);
});

test('ningún archivo de la pasarela tiene códigos de escritura Modbus', () => {
  const dir = new URL('../scripts/pasarela/', import.meta.url);
  const archivos = [];
  const recorrer = (u) => {
    for (const e of fs.readdirSync(u, { withFileTypes: true })) {
      const hijo = new URL(e.name + (e.isDirectory() ? '/' : ''), u);
      if (e.isDirectory()) recorrer(hijo); else if (e.name.endsWith('.js')) archivos.push(hijo);
    }
  };
  recorrer(dir);
  archivos.push(new URL('../scripts/puente-maquina.js', import.meta.url));
  assert.ok(archivos.length >= 4);
  for (const a of archivos) {
    const fuente = fs.readFileSync(a, 'utf8');
    for (const prohibido of [/writeSingleCoil/i, /writeRegister/i, /writeMultiple/i, /forceCoil/i, /fn\s*=\s*(5|6|15|16)\b/, /writeUInt8\(\s*(5|6|15|16|0x0?[56fF]|0x10)\s*,\s*7\)/]) {
      assert.ok(!prohibido.test(fuente), `${a.pathname.split('/').pop()} no debe contener ${prohibido}`);
    }
  }
  // Las cuatro funciones de LECTURA del estándar y ninguna más.
  assert.deepEqual(MODBUS_FUNCION, { bobina: 1, discreta: 2, holding: 3, input: 4 });
});

const dirCola = fs.mkdtempSync(path.join(os.tmpdir(), 'kort-cola-'));

test('la cola guarda en disco y sobrevive a reabrirla', () => {
  const ruta = path.join(dirCola, 'a.jsonl');
  const c = new ColaPersistente({ ruta });
  for (let i = 0; i < 5; i++) c.agregar({ id: `m${i}`, programa: 'Señal ñandú' });
  const r = c.leer(3);
  assert.deepEqual(r.muestras.map((m) => m.id), ['m0', 'm1', 'm2']);
  c.confirmar(r.hasta);
  // Se "reinicia la PC": otra instancia sobre el mismo archivo.
  const c2 = new ColaPersistente({ ruta });
  assert.deepEqual(c2.leer(10).muestras.map((m) => m.id), ['m3', 'm4'], 'con acentos el desplazamiento en bytes sigue bien');
  c2.confirmar(c2.leer(10).hasta);
  assert.equal(c2.bytesPendientes, 0);
  assert.equal(fs.statSync(ruta).size, 0, 'vacía se trunca');
});

test('una línea cortada por un apagón no traba la cola', () => {
  const ruta = path.join(dirCola, 'b.jsonl');
  fs.writeFileSync(ruta, JSON.stringify({ id: 'ok1' }) + '\n{"id":"rot');
  const c = new ColaPersistente({ ruta });
  c.agregar({ id: 'ok2' });
  const r = c.leer(10);
  assert.deepEqual(r.muestras.map((m) => m.id), ['ok1']);
  assert.equal(c.corruptas, 1, 'la rota se salta y se cuenta (se pegó con la siguiente)');
});

test('con la cola llena se tiran las MÁS VIEJAS y se cuentan', () => {
  const ruta = path.join(dirCola, 'c.jsonl');
  const c = new ColaPersistente({ ruta, maxBytes: 2000 });
  for (let i = 0; i < 200; i++) c.agregar({ id: `m${String(i).padStart(3, '0')}` });
  assert.ok(c.bytesPendientes <= 2000);
  assert.ok(c.descartadas > 0);
  const ids = c.leer(1000).muestras.map((m) => m.id);
  assert.equal(ids.at(-1), 'm199', 'lo último leído se conserva');
  assert.equal(ids.length + c.descartadas, 200, 'nada se pierde sin contarse');
});

await testAsync('vaciar la cola: en orden, y si KORT no responde no se pierde nada', async () => {
  const c = new ColaPersistente({ ruta: path.join(dirCola, 'd.jsonl') });
  for (let i = 0; i < 1200; i++) c.agregar({ id: `m${i}` });
  const recibidas = [];
  let caido = true;
  const enviar = async (lote) => {
    if (caido) return { ok: false, status: 0, reintentar: true, detalle: 'ECONNREFUSED' };
    recibidas.push(...lote.map((m) => m.id));
    return { ok: true, status: 200 };
  };
  const r1 = await vaciarCola(c, enviar);
  assert.equal(r1.enviadas, 0);
  assert.ok(r1.error);
  assert.ok(c.bytesPendientes > 0, 'con KORT caído todo queda en la cola');
  caido = false;
  const r2 = await vaciarCola(c, enviar, { lote: 500 });
  assert.equal(r2.enviadas, 1200);
  assert.equal(recibidas[0], 'm0');
  assert.equal(recibidas.at(-1), 'm1199');
  assert.ok(recibidas.every((id, i) => id === `m${i}`), 'FIFO estricto');
});

await testAsync('el adaptador Modbus lee un equipo de prueba y reconecta si se corta', async () => {
  // Un "equipo" Modbus TCP mínimo: responde lecturas (3/4) y rechaza todo lo demás.
  const registros = new Map([[100, 2400], [101, 245], [200, 0], [201, 1203]]);
  const vistos = [];
  const servidor = net.createServer((s) => {
    s.on('data', (b) => {
      const tid = b.readUInt16BE(0), unidad = b.readUInt8(6), fn = b.readUInt8(7);
      vistos.push(fn);
      if (fn !== 3 && fn !== 4) {
        const r = Buffer.alloc(9); r.writeUInt16BE(tid, 0); r.writeUInt16BE(3, 4); r.writeUInt8(unidad, 6); r.writeUInt8(fn | 0x80, 7); r.writeUInt8(1, 8);
        return s.write(r);
      }
      const dir = b.readUInt16BE(8), cant = b.readUInt16BE(10);
      const r = Buffer.alloc(9 + cant * 2);
      r.writeUInt16BE(tid, 0); r.writeUInt16BE(3 + cant * 2, 4); r.writeUInt8(unidad, 6); r.writeUInt8(fn, 7); r.writeUInt8(cant * 2, 8);
      for (let i = 0; i < cant; i++) r.writeUInt16BE(registros.get(dir + i) ?? 0, 9 + i * 2);
      s.write(r);
    });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  const puerto = servidor.address().port;
  const cfg = {
    maquinaId: 'laser-3kw',
    modbus: { host: '127.0.0.1', puerto, timeoutMs: 1000 },
    campos: {
      'laser.potenciaW': { registro: 100 },
      'laser.tempC': { registro: 101, tipo: 'int16', escala: 0.1 },
      'laser.horasEmitiendo': { registro: 200, tipo: 'uint32' },
      'posicion.x': { registro: null },
    },
  };
  const ad = crearAdaptador(cfg);
  try {
    await ad.conectar();
    const v = await ad.leer();
    assert.equal(v['laser.potenciaW'], 2400);
    assert.ok(Math.abs(v['laser.tempC'] - 24.5) < 1e-9);
    assert.equal(v['laser.horasEmitiendo'], 1203);
    assert.ok(!('posicion.x' in v), 'un campo sin dirección no existe: null en la muestra, no cero');
    const m = armarMuestra(v, cfg);
    assert.equal(m.estado, 'produciendo');
    assert.equal(m.posicion, null);
    assert.ok(vistos.every((fn) => fn === 3 || fn === 4), 'sólo se pidieron lecturas');
    // El equipo corta la conexión (se reinició el switch).
    for (const s of await new Promise((ok) => servidor.getConnections(() => ok([])))) s.destroy();
    ad.cliente.sock.destroy();
    await new Promise((ok) => setTimeout(ok, 20));
    assert.equal(ad.conectado, false, 'el socket muerto se olvida para poder reconectar');
    await ad.conectar();
    assert.equal((await ad.leer())['laser.potenciaW'], 2400);
  } finally {
    ad.cerrar();
    await new Promise((ok) => servidor.close(ok));
  }
});

/** Un módulo de entradas digitales de prueba: responde la función 2 con los
    bits de `entradas` y rechaza cualquier otra cosa, que es lo que hace un
    módulo real ante una función que no tiene. */
async function moduloEntradas(entradas) {
  const vistos = [];
  const servidor = net.createServer((s) => {
    s.on('data', (b) => {
      const tid = b.readUInt16BE(0), unidad = b.readUInt8(6), fn = b.readUInt8(7);
      const dir = b.readUInt16BE(8), cant = b.readUInt16BE(10);
      vistos.push(fn);
      if (fn !== 2 || dir + cant > entradas.length) {
        const r = Buffer.alloc(9); r.writeUInt16BE(tid, 0); r.writeUInt16BE(3, 4); r.writeUInt8(unidad, 6); r.writeUInt8(fn | 0x80, 7); r.writeUInt8(2, 8);
        return s.write(r);
      }
      const nbytes = Math.ceil(cant / 8);
      const r = Buffer.alloc(9 + nbytes);
      r.writeUInt16BE(tid, 0); r.writeUInt16BE(3 + nbytes, 4); r.writeUInt8(unidad, 6); r.writeUInt8(fn, 7); r.writeUInt8(nbytes, 8);
      for (let i = 0; i < cant; i++) if (entradas[dir + i]) r[9 + (i >> 3)] |= 1 << (i & 7);
      s.write(r);
    });
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  return { servidor, vistos, puerto: servidor.address().port };
}

await testAsync('contactos secos de la fuente: falla NC invertida, y la falla le gana a "produciendo"', async () => {
  // Entrada 0: salida de falla NC (1 = sana). Entrada 1: emitiendo (NA).
  const entradas = [1, 1];
  const { servidor, vistos, puerto } = await moduloEntradas(entradas);
  const cfg = {
    modbus: { host: '127.0.0.1', puerto, timeoutMs: 1000 },
    campos: {},
    estado: { contactos: {
      alarma: { fn: 'discreta', registro: 0, invertido: true },
      produciendo: { fn: 'discreta', registro: 1 },
    } },
    alarma: { fn: 'discreta', registro: 0, invertido: true, origen: 'fuente', mapa: { 1: 'Falla de la fuente' } },
  };
  const ad = crearAdaptador(cfg);
  try {
    await ad.conectar();
    let v = await ad.leer();
    assert.equal(v._estado, 'produciendo', 'NC cerrado = sana; emitiendo');
    assert.equal(v._alarma, null);
    entradas[0] = 0; // se abre el contacto NC: falla (o cable cortado, que también es falla)
    v = await ad.leer();
    assert.equal(v._estado, 'alarma', 'la falla tapa al "produciendo"');
    assert.equal(armarMuestra(v, cfg).laser.alarma, 'Falla de la fuente');
    entradas[0] = 1; entradas[1] = 0;
    assert.equal((await ad.leer())._estado, 'inactiva');
    assert.ok(vistos.every((fn) => fn === 2), 'sólo se pidió leer entradas');
  } finally {
    ad.cerrar();
    await new Promise((ok) => servidor.close(ok));
  }
});

await testAsync('la baliza del XC3000S da el estado: rojo le gana a todo, apagada es inactiva', async () => {
  // Entradas 0, 1, 2 = rojo, amarillo, verde, en paralelo con las lámparas.
  const entradas = [0, 0, 1];
  const { servidor, vistos, puerto } = await moduloEntradas(entradas);
  const cfg = structuredClone(EJEMPLO_BALIZA);
  cfg.modbus = { host: '127.0.0.1', puerto, timeoutMs: 1000 };
  cfg.estado.contactos.alarma.registro = 0;
  cfg.estado.contactos.pausada.registro = 1;
  cfg.estado.contactos.produciendo.registro = 2;
  cfg.alarma.registro = 0;
  const ad = crearAdaptador(cfg);
  try {
    await ad.conectar();
    assert.equal((await ad.leer())._estado, 'produciendo');
    entradas[1] = 1; entradas[2] = 0;
    assert.equal((await ad.leer())._estado, 'pausada');
    entradas[0] = 1; entradas[2] = 1;
    const v = await ad.leer();
    assert.equal(v._estado, 'alarma', 'con rojo y verde a la vez, manda el rojo');
    const m = armarMuestra(v, cfg);
    assert.equal(m.alarma, 'Baliza roja: alarma del control');
    assert.equal(m.laser, null, 'la baliza no sabe nada de la fuente: no se inventa un bloque láser');
    entradas.fill(0);
    assert.equal((await ad.leer())._estado, 'inactiva');
    assert.ok(vistos.every((fn) => fn === 2));
  } finally {
    ad.cerrar();
    await new Promise((ok) => servidor.close(ok));
  }
});

await testAsync('si un contacto no se puede leer, el estado no se inventa', async () => {
  // El módulo tiene una sola entrada: la 5 no existe y responde excepción.
  const { servidor, puerto } = await moduloEntradas([1]);
  const ad = crearAdaptador({
    modbus: { host: '127.0.0.1', puerto, timeoutMs: 1000 },
    campos: {},
    estado: { contactos: { alarma: { fn: 'discreta', registro: 5 }, produciendo: { fn: 'discreta', registro: 0 } } },
  });
  try {
    await ad.conectar();
    await assert.rejects(ad.leer(), /ningún registro/, 'sin nada leído no hay muestra');
  } finally {
    ad.cerrar();
    await new Promise((ok) => servidor.close(ok));
  }
});

test('un bit dentro de un registro también es un contacto', async () => {
  const falso = { leer: async () => Buffer.from([0x00, 0b00000100]) };
  assert.equal(await leerValor(falso, { registro: 0, bit: 2 }), 1);
  assert.equal(await leerValor(falso, { registro: 0, bit: 1 }), 0);
  assert.equal(await leerValor(falso, { registro: 0, bit: 2, invertido: true }), 0);
});

fs.rmSync(dirCola, { recursive: true, force: true });

grupo('Seguimiento de presupuestos');

const SG = await import('../src/core/seguimiento.js');
const HOY_SG = new Date('2026-12-09T15:00:00Z');
const haceSG = (d) => new Date(HOY_SG.getTime() - d * 86400000).toISOString();
const presSG = (id, estado, envio, extra = {}) => ({
  id, numero: id, cliente: { nombre: extra.cliente || 'Metalúrgica Sur' }, estado,
  resumen: { total: extra.total ?? 100000 },
  historialEstados: [{ estado: 'borrador', fecha: haceSG(envio + 1) }, { estado: 'enviado', fecha: haceSG(envio) },
    ...(extra.cierre != null ? [{ estado, fecha: haceSG(envio - extra.cierre) }] : [])],
  ...extra,
});

test('a quién llamar hoy: agendado primero, después lo que vence, después lo que no contestó', () => {
  const lista = [
    presSG('nuevo', 'enviado', 1),
    presSG('callado', 'enviado', 4, { total: 50000 }),
    presSG('callado-grande', 'enviado', 5, { total: 900000 }),
    presSG('vence', 'enviado', 9),
    presSG('vencido', 'enviado', 14),
    presSG('agendado', 'enviado', 2, { proximoContacto: '2026-12-09' }),
    presSG('agendado-futuro', 'enviado', 8, { proximoContacto: '2026-12-20' }),
    presSG('contactado', 'enviado', 5, { seguimiento: [{ fecha: haceSG(1), nota: 'lo ve' }] }),
    presSG('ganado', 'aprobado', 6, { cierre: 2 }),
    { id: 'borrador', estado: 'borrador', fecha: haceSG(20) },
  ];
  const r = SG.pendientesDeSeguimiento(lista, { hoy: HOY_SG, validezDias: 10 });
  assert.deepEqual(r.map((x) => x.id), ['agendado', 'vence', 'callado-grande', 'callado', 'vencido']);
  assert.equal(r.find((x) => x.id === 'vencido').motivo, 'vencido');
  assert.match(r.find((x) => x.id === 'vencido').msg, /sigue cubriendo/);
  assert.ok(!r.some((x) => x.id === 'agendado-futuro'), 'con fecha elegida no se insiste antes');
  assert.ok(!r.some((x) => x.id === 'contactado'), 'un contacto ayer reinicia la cuenta');
});

test('sin historial usa la fecha del presupuesto y lo marca como aproximada', () => {
  const viejo = { id: 'v', estado: 'enviado', fecha: haceSG(5), resumen: { total: 1 } };
  const [r] = SG.pendientesDeSeguimiento([viejo], { hoy: HOY_SG, validezDias: 10 });
  assert.equal(r.motivo, 'sin-respuesta');
  assert.equal(r.fechaAproximada, true);
  // Sin ninguna fecha no se inventa una
  assert.equal(SG.pendientesDeSeguimiento([{ id: 'x', estado: 'enviado' }], { hoy: HOY_SG }).length, 0);
});

test('tasa de cierre: sobre los decididos, por cliente, y no se compara con pocos', () => {
  const lista = [
    presSG('g1', 'aprobado', 20, { cierre: 2, total: 300000 }),
    presSG('g2', 'facturado', 30, { cierre: 4, total: 200000, historialEstados: [{ estado: 'enviado', fecha: haceSG(30) }, { estado: 'aprobado', fecha: haceSG(26) }, { estado: 'facturado', fecha: haceSG(10) }] }),
    presSG('p1', 'rechazado', 15, { motivoPerdida: 'precio', total: 100000, cliente: 'Herrería Norte' }),
    presSG('p2', 'rechazado', 12, { motivoPerdida: 'precio', total: 100000, cliente: 'Herrería Norte' }),
    presSG('p3', 'vencido', 25, { total: 100000 }),
    presSG('abierto', 'enviado', 3, { total: 999999 }),
    { id: 'b', estado: 'borrador', resumen: { total: 5 } },
  ];
  const t = SG.tasaDeCierre(lista);
  assert.equal(t.enviados, 6, 'los borradores no cuentan');
  assert.equal(t.ganados, 2);
  assert.equal(t.perdidos, 3);
  cerca(t.tasa, 2 / 5, 1e-9);
  cerca(t.tasaMonto, 500000 / 800000, 1e-9);
  assert.equal(t.diasParaCerrar, 3, 'mediana de 2 y 4 días');
  assert.equal(t.confiable, true);
  assert.equal(t.motivos[0].id, 'precio');
  assert.equal(t.motivos.find((m) => m.id === 'sin-respuesta').cantidad, 1, 'un vencido sin motivo es que no respondió');
  assert.ok(t.hallazgos.some((h) => /precio/.test(h)));
  const norte = t.clientes.find((c) => c.cliente === 'Herrería Norte');
  assert.equal(norte.tasa, 0);
  assert.equal(norte.confiable, false);
  assert.equal(SG.tasaDeCierre(lista.slice(0, 3)).confiable, false);
  assert.equal(SG.tasaDeCierre([]).tasa, null, 'sin decididos es "—", no 0 %');
});

await Promise.all(asincronos);

if (dbt) {
  dbt.cerrar();
  fs.rmSync(dirTmp, { recursive: true, force: true });
}

/* ================================================================== */

console.log(`\n${'─'.repeat(54)}`);
if (fallos === 0) {
  console.log(`\x1b[32m\x1b[1m  ${ok} verificaciones superadas. Núcleo OK.\x1b[0m\n`);
  process.exit(0);
} else {
  console.log(`\x1b[31m\x1b[1m  ${fallos} fallo(s) de ${ok + fallos} verificaciones\x1b[0m\n`);
  for (const { nombre, e } of errores) {
    console.log(`\x1b[31m▸ ${nombre}\x1b[0m`);
    console.log(`  ${e.stack?.split('\n').slice(0, 4).join('\n  ')}\n`);
  }
  process.exit(1);
}
