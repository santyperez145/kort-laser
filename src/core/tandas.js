/**
 * Tandas: un programa de corte que junta piezas de VARIAS órdenes de trabajo
 * en la misma chapa.
 *
 * Cada OT trae su nesting congelado, el que se vendió (`planProduccion`). Dos
 * OT del mismo material, espesor, gas y chapa suelen dejar cada una su última
 * chapa a medias: juntas, muchas veces entran en una chapa menos. Eso es
 * plata del taller, no del cliente:
 *
 *  - **El precio vendido no se toca.** La tanda es una decisión de producción;
 *    la OT conserva su plan y su costo previsto. Lo que cambia es cuánta chapa
 *    física se consume, y eso entra al costo real repartido por área.
 *  - **La trazabilidad sigue siendo por OT.** Cada pieza de la tanda sabe de
 *    qué OT, programa, chapa y posición viene (`p.ot`). Retirar o rechazar una
 *    pieza en la tanda escribe en la OT, en la posición original.
 *  - **Sólo programas que no se empezaron.** Una chapa confirmada o una pieza
 *    clasificada ya es historia: no se reorganiza.
 *  - **No se mezcla lo que no es del taller ni lo que va distinto**: material
 *    del cliente, retazos reservados y programas en línea común quedan fuera.
 *  - **Sólo si ahorra chapa.** Juntar sin ahorrar mezcla trazabilidad a
 *    cambio de nada.
 *
 * La geometría sale de `programa.formas`, congelada al guardar el
 * presupuesto. Una OT anterior a eso no se puede juntar: reconstruir sus
 * piezas con la biblioteca de hoy sería cortar algo que no se vendió.
 */
import { nest } from './nesting.js';
import { shapeBBox, shapeArea } from './geometry.js';
import { validarChapa } from './nesting-manual.js';
import { retazoSeguroDePrograma } from './produccion.js';

/** Etapas en las que todavía no se cortó nada. */
export const ESTADOS_LIBRES = ['pendiente', 'material'];

export const claveDePrograma = (p) =>
  `${p.materialId}|${Number(p.espesor)}|${p.gas || '-'}|${p.chapa?.w}x${p.chapa?.h}`;

const copiar = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const contarIds = (layout) => {
  const c = {};
  for (const ch of layout || []) for (const p of ch.piezas || []) c[p.id] = (c[p.id] || 0) + 1;
  return c;
};

/** Las tandas que todavía cuentan (una deshecha libera sus programas). */
export const tandasActivas = (tandas) => (tandas || []).filter((t) => t && t.estado !== 'deshecha');

/**
 * ¿Este programa de esta OT se puede juntar con otros?
 * @param {Array} tandas  las tandas existentes; `excepto` ignora una (al validar)
 * @returns {{ ok: boolean, motivo?: string }}
 */
export function programaCombinable(orden, programa, tandas = [], excepto = null) {
  if (!orden || !programa) return { ok: false, motivo: 'el programa no existe' };
  if (!ESTADOS_LIBRES.includes(orden.estado || 'pendiente')) return { ok: false, motivo: `la OT ya está en ${orden.estado}` };
  if (programa.retazoId) return { ok: false, motivo: 'sale de un retazo reservado' };
  if (programa.lineaComun) return { ok: false, motivo: 'va en línea común: se corta pegado' };
  if (programa.materialCliente) return { ok: false, motivo: 'el material lo pone el cliente' };
  if (!programa.layout?.length) return { ok: false, motivo: 'no tiene nesting guardado' };
  const ids = Object.keys(contarIds(programa.layout));
  if (!ids.length || ids.some((id) => !programa.formas?.[id])) {
    return { ok: false, motivo: 'la OT es anterior a la geometría congelada: reabrí y guardá el presupuesto' };
  }
  const ep = orden.taller?.corte?.programas?.[programa.id];
  if (ep?.tanda && ep.tanda.id !== excepto) return { ok: false, motivo: `ya está en la tanda ${ep.tanda.numero || ep.tanda.id}` };
  if (Object.keys(ep?.chapas || {}).length || Object.keys(ep?.piezas || {}).length) {
    return { ok: false, motivo: 'ya se empezó a cortar' };
  }
  const otra = tandasActivas(tandas).find((t) => t.id !== excepto &&
    (t.miembros || []).some((m) => m.ordenId === orden.id && m.programaId === programa.id));
  if (otra) return { ok: false, motivo: `ya está en la tanda ${otra.numero || otra.id}` };
  return { ok: true };
}

/**
 * Programas de distintas OT que comparten material, espesor, gas y chapa.
 * Sólo grupos con dos OT o más: dentro de una misma OT el cotizador ya los
 * anidó juntos.
 */
export function gruposCombinables(ordenes, tandas = []) {
  const grupos = new Map();
  for (const orden of ordenes || []) {
    for (const programa of orden?.planProduccion?.programas || []) {
      if (!programaCombinable(orden, programa, tandas).ok) continue;
      const clave = claveDePrograma(programa);
      if (!grupos.has(clave)) {
        grupos.set(clave, {
          clave, materialId: programa.materialId, material: programa.material, espesor: programa.espesor,
          gas: programa.gas, chapa: copiar(programa.chapa), miembros: [],
        });
      }
      grupos.get(clave).miembros.push({
        ordenId: orden.id, numero: orden.numero, cliente: orden.cliente?.nombre || '',
        fechaEntrega: orden.fechaEntrega || '', programaId: programa.id,
        chapas: programa.layout.length,
        piezas: programa.layout.reduce((a, c) => a + (c.piezas?.length || 0), 0),
      });
    }
  }
  return [...grupos.values()].filter((g) => new Set(g.miembros.map((m) => m.ordenId)).size >= 2);
}

/** Geometría, giros y micro-uniones de los miembros, con ids de tanda. */
function piezasDeMiembros(miembros, ordenes) {
  const formas = {}, giros = {}, microUniones = {}, items = [], posiciones = {};
  miembros.forEach((m, k) => {
    const orden = (ordenes || []).find((o) => o.id === m.ordenId);
    const programa = orden?.planProduccion?.programas?.find((p) => p.id === m.programaId);
    if (!programa) throw new Error(`El programa ${m.programaId} de la OT ${m.numero || m.ordenId} no existe.`);
    for (const [idL, cantidad] of Object.entries(contarIds(programa.layout))) {
      const id = `m${k}:${idL}`;
      formas[id] = programa.formas[idL];
      if (programa.giros?.[idL]) giros[id] = programa.giros[idL];
      if (programa.microUniones?.[idL]) microUniones[id] = programa.microUniones[idL];
      const b = shapeBBox(programa.formas[idL]);
      const item = programa.items?.find((x) => x.idEnLayout === idL);
      items.push({
        id, nombre: `OT ${orden.numero || ''} · ${item?.nombre || 'Pieza'}`.trim(),
        w: b.w, h: b.h, cantidad, shape: programa.formas[idL], giros: giros[id],
      });
      // Las posiciones originales, en el orden del nesting vendido
      posiciones[id] = [];
      programa.layout.forEach((ch, ci) => (ch.piezas || []).forEach((p, pi) => {
        if (p.id === idL) posiciones[id].push({ ordenId: orden.id, programaId: programa.id, chapaIndice: ci, piezaIndice: pi });
      }));
    }
  });
  return { formas, giros, microUniones, items, posiciones };
}

/**
 * Anida juntos los programas de varias OT.
 *
 * @param {Array} miembros  [{ ordenId, programaId }] (de `gruposCombinables`)
 * @param {Array} ordenes   las OT completas
 * @param {Object} opts     { separacion, margen, formaReal, calidad }
 * @returns {{ ok: boolean, motivo?: string, tanda?: Object, chapasAntes?: number, chapasDespues?: number }}
 */
export function armarTanda(miembros, ordenes, opts = {}) {
  if (!miembros?.length || new Set(miembros.map((m) => m.ordenId)).size < 2) {
    return { ok: false, motivo: 'hacen falta programas de al menos dos OT' };
  }
  const programas = miembros.map((m) => {
    const orden = (ordenes || []).find((o) => o.id === m.ordenId);
    return { orden, programa: orden?.planProduccion?.programas?.find((p) => p.id === m.programaId) };
  });
  for (const { orden, programa } of programas) {
    const c = programaCombinable(orden, programa, opts.tandas || []);
    if (!c.ok) return { ok: false, motivo: `OT ${orden?.numero || '?'}: ${c.motivo}` };
  }
  const clave = claveDePrograma(programas[0].programa);
  if (programas.some((x) => claveDePrograma(x.programa) !== clave)) {
    return { ok: false, motivo: 'los programas no comparten material, espesor, gas y chapa' };
  }

  const datos = piezasDeMiembros(miembros.map((m, k) => ({ ...m, numero: programas[k].orden.numero })), ordenes);
  const chapa = copiar(programas[0].programa.chapa);
  const r = nest(datos.items, chapa, {
    separacion: opts.separacion ?? 5, margen: opts.margen ?? 10,
    formaReal: opts.formaReal !== false, calidad: opts.calidad || 'maxima',
  });
  const pedidas = datos.items.reduce((a, i) => a + i.cantidad, 0);
  if (!r?.cantidadChapas || r.noEntran?.length || r.piezasColocadas < pedidas) {
    return { ok: false, motivo: 'el anidado conjunto no pudo colocar todas las piezas' };
  }
  const chapasAntes = programas.reduce((a, x) => a + x.programa.layout.length, 0);
  if (r.cantidadChapas >= chapasAntes) {
    return { ok: false, motivo: `juntas usan ${r.cantidadChapas} chapa(s), las mismas que por separado`, chapasAntes, chapasDespues: r.cantidadChapas };
  }

  // Cada pieza de la tanda toma la siguiente posición libre de su OT
  const cola = Object.fromEntries(Object.entries(datos.posiciones).map(([id, ps]) => [id, [...ps]]));
  const layout = r.chapas.map((ch) => ({
    ...copiar(ch),
    piezas: ch.piezas.map((p) => ({ ...copiar(p), ot: cola[p.id].shift() })),
  }));

  return {
    ok: true,
    chapasAntes,
    chapasDespues: r.cantidadChapas,
    tanda: {
      clave, materialId: programas[0].programa.materialId, material: programas[0].programa.material,
      espesor: programas[0].programa.espesor, gas: programas[0].programa.gas, chapa,
      metodo: r.metodo, aprovechamiento: r.aprovechamientoGlobal, layout,
      miembros: miembros.map((m, k) => ({
        ordenId: m.ordenId, programaId: m.programaId, numero: programas[k].orden.numero,
        cliente: programas[k].orden.cliente?.nombre || '', chapas: programas[k].programa.layout.length,
      })),
      chapasAntes, chapasDespues: r.cantidadChapas,
      formas: datos.formas, giros: datos.giros, microUniones: datos.microUniones,
    },
  };
}

/**
 * Revalida una tanda que llega para guardarse. El servidor no confía en la
 * geometría que manda el navegador: la vuelve a sacar de las OT.
 *
 * @returns {{ ok: boolean, motivo?: string, tanda?: Object }}  `tanda` con
 *   formas, giros y micro-uniones recién tomadas de las OT.
 */
export function validarTanda(tanda, ordenes, tandas = [], opts = {}) {
  const miembros = tanda?.miembros || [];
  if (new Set(miembros.map((m) => m.ordenId)).size < 2) return { ok: false, motivo: 'hacen falta programas de al menos dos OT' };
  const programas = [];
  for (const m of miembros) {
    const orden = (ordenes || []).find((o) => o.id === m.ordenId);
    const programa = orden?.planProduccion?.programas?.find((p) => p.id === m.programaId);
    const c = programaCombinable(orden, programa, tandas, tanda.id);
    if (!c.ok) return { ok: false, motivo: `OT ${orden?.numero || m.ordenId}: ${c.motivo}` };
    programas.push({ orden, programa });
  }
  const clave = claveDePrograma(programas[0].programa);
  if (programas.some((x) => claveDePrograma(x.programa) !== clave)) {
    return { ok: false, motivo: 'los programas no comparten material, espesor, gas y chapa' };
  }
  const chapa = programas[0].programa.chapa;
  let datos;
  try {
    datos = piezasDeMiembros(miembros.map((m, k) => ({ ...m, numero: programas[k].orden.numero })), ordenes);
  } catch (e) {
    return { ok: false, motivo: e.message };
  }

  // Cada posición original, exactamente una vez, con el mismo id de pieza
  const vistas = new Set();
  for (const ch of tanda.layout || []) {
    if (ch.w !== chapa.w || ch.h !== chapa.h) return { ok: false, motivo: 'una chapa de la tanda no es la del programa' };
    for (const p of ch.piezas || []) {
      const k = Number(String(p.id).match(/^m(\d+):/)?.[1]);
      const idL = String(p.id).replace(/^m\d+:/, '');
      const m = miembros[k];
      const o = p.ot;
      if (!m || !o || o.ordenId !== m.ordenId || o.programaId !== m.programaId) return { ok: false, motivo: 'una pieza no dice de qué OT viene' };
      const original = programas[k].programa.layout?.[o.chapaIndice]?.piezas?.[o.piezaIndice];
      if (!original || original.id !== idL) return { ok: false, motivo: 'una pieza apunta a una posición que no existe en su OT' };
      const llave = `${k}:${o.chapaIndice}:${o.piezaIndice}`;
      if (vistas.has(llave)) return { ok: false, motivo: 'una pieza de una OT aparece dos veces' };
      vistas.add(llave);
    }
  }
  const total = programas.reduce((a, x) => a + x.programa.layout.reduce((b, c) => b + (c.piezas?.length || 0), 0), 0);
  if (vistas.size !== total) return { ok: false, motivo: 'faltan piezas de alguna OT' };
  const chapasAntes = programas.reduce((a, x) => a + x.programa.layout.length, 0);
  if ((tanda.layout || []).length >= chapasAntes) return { ok: false, motivo: 'la tanda no ahorra chapa' };

  for (const ch of tanda.layout) {
    const mal = validarChapa(ch, datos.formas, { separacion: opts.separacion ?? 5, margen: opts.margen ?? 10, giros: datos.giros });
    if (mal.length) return { ok: false, motivo: `una pieza ${mal[0].msg}` };
  }
  return {
    ok: true,
    tanda: {
      ...tanda, clave, chapa: copiar(chapa), chapasAntes, chapasDespues: tanda.layout.length,
      materialId: programas[0].programa.materialId, material: programas[0].programa.material,
      espesor: programas[0].programa.espesor, gas: programas[0].programa.gas,
      formas: datos.formas, giros: datos.giros, microUniones: datos.microUniones,
      miembros: miembros.map((m, k) => ({
        ordenId: m.ordenId, programaId: m.programaId, numero: programas[k].orden.numero,
        cliente: programas[k].orden.cliente?.nombre || '', chapas: programas[k].programa.layout.length,
      })),
    },
  };
}

/**
 * Qué parte de una chapa de la tanda es de cada OT: por el área que ocupan
 * sus piezas, igual que el reparto del nesting compartido de un presupuesto.
 * @returns {Object} `${ordenId}|${programaId}` -> fracción (suman 1)
 */
export function repartoDeChapa(tanda, chapaIndice) {
  const ch = tanda?.layout?.[chapaIndice];
  const areas = {};
  let total = 0;
  for (const p of ch?.piezas || []) {
    const a = Number(p.areaReal) || (tanda.formas?.[p.id] ? shapeArea(tanda.formas[p.id]) : p.w * p.h) || 0;
    const k = `${p.ot?.ordenId}|${p.ot?.programaId}`;
    areas[k] = (areas[k] || 0) + a;
    total += a;
  }
  return Object.fromEntries(Object.entries(areas).map(([k, a]) => [k, total > 0 ? a / total : 0]));
}

/**
 * Lo que una OT consumió de las chapas confirmadas de su tanda. Se guarda en
 * la OT (`taller.corte.programas[id].consumoTanda`) para que su costo real
 * se lea igual que siempre, sin tener que ir a buscar la tanda.
 */
export function consumoTandaDeOrden(tanda, ordenId, programaId) {
  const partes = [];
  for (const [ci, ch] of Object.entries(tanda?.taller?.chapas || {})) {
    const fraccion = repartoDeChapa(tanda, Number(ci))[`${ordenId}|${programaId}`] || 0;
    if (!fraccion) continue;
    partes.push({
      chapaIndice: Number(ci), fraccion, origen: ch.origen, medidas: copiar(ch.medidas),
      guardarRetazo: ch.guardarRetazo === true, retazo: copiar(ch.retazo),
    });
  }
  // Las chapas de la tanda en las que esta OT tiene piezas
  const chapas = (tanda?.layout || []).filter((ch) => (ch.piezas || []).some((p) => p.ot?.ordenId === ordenId && p.ot?.programaId === programaId)).length;
  return { tandaId: tanda.id, chapas, confirmadas: partes.length, partes };
}

/** Confirmar la chapa física de una tanda. Mismas reglas que en la OT. */
export function confirmarChapaTanda(tanda, evento, fecha = new Date().toISOString()) {
  const ci = Number(evento?.chapaIndice);
  if (!Number.isInteger(ci) || !tanda?.layout?.[ci]) throw new Error('La chapa no existe en la tanda.');
  // El material de una tanda es del taller: el del cliente no se mezcla
  if (!['chapa-nueva', 'retazo'].includes(evento.origen)) throw new Error('Origen de chapa inválido.');
  const medidas = { w: Number(evento.w || tanda.layout[ci].w), h: Number(evento.h || tanda.layout[ci].h) };
  const retazo = retazoSeguroDePrograma(tanda, ci, medidas, { separacion: evento.separacion });
  const siguiente = copiar(tanda);
  siguiente.taller ||= { chapas: {} };
  siguiente.taller.chapas ||= {};
  const nueva = {
    origen: evento.origen, lote: String(evento.lote || '').slice(0, 100),
    ubicacion: String(evento.ubicacion || '').slice(0, 100), medidas,
    guardarRetazo: evento.guardarRetazo === true && retazo.util,
    retazo, fecha, operario: String(evento.operario || '').slice(0, 80),
  };
  const existente = siguiente.taller.chapas[ci];
  if (existente) {
    const igual = existente.origen === nueva.origen && existente.lote === nueva.lote &&
      existente.ubicacion === nueva.ubicacion && existente.medidas.w === medidas.w &&
      existente.medidas.h === medidas.h && existente.guardarRetazo === nueva.guardarRetazo;
    if (igual) return siguiente;
    throw new Error('Esta chapa física ya fue confirmada y no se puede reemplazar en silencio.');
  }
  siguiente.taller.chapas[ci] = nueva;
  siguiente.taller.actualizado = fecha;
  return siguiente;
}

/** ¿Se puede deshacer? Sólo si todavía no pasó nada en el taller. */
export function puedeDeshacerTanda(tanda, ordenes) {
  if (Object.keys(tanda?.taller?.chapas || {}).length) return { ok: false, motivo: 'ya hay chapas confirmadas' };
  for (const m of tanda?.miembros || []) {
    const orden = (ordenes || []).find((o) => o.id === m.ordenId);
    const ep = orden?.taller?.corte?.programas?.[m.programaId];
    if (Object.keys(ep?.piezas || {}).length) return { ok: false, motivo: `la OT ${orden.numero || orden.id} ya tiene piezas clasificadas` };
  }
  return { ok: true };
}
