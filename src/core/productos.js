/**
 * KORT - Diseñador paramétrico de productos
 *
 * El cliente no pide "una bandeja de 600 × 800 con paredes de 280 y una tapa
 * con pestañas de 20": pide "un gabinete de 600 × 800 × 300 en 1,5". Este
 * módulo traduce lo segundo a lo primero.
 *
 * Igual que `variantes.js`, NO crea piezas nuevas ni hace cuentas propias:
 * arma una lista de piezas de la biblioteca (`library.js`) con sus cotas, y
 * cada una se cotiza después como cualquier ítem. Si el diseñador calculara
 * su propio precio, tarde o temprano diría algo distinto de lo que se cobra.
 * Peso y superficie salen de construir esas mismas piezas, no de una fórmula
 * aparte.
 *
 * Lo que no se fabrica en el taller (bisagras, cerradura, burlete) va en una
 * lista de accesorios SIN precio: no tenemos esos precios, y uno inventado
 * se confunde con uno verificado.
 *
 * Sin dependencias de afuera: corre igual en Node y en el navegador.
 */

import { construir, paramsPorDefecto } from './library.js';
import { shapeArea, shapeBBox } from './geometry.js';
import { pesoKg } from './materials.js';
import { calcularPliegue } from './bending.js';

/** Mesa útil de la fibra 3015 y largo útil de la plegadora 100 t × 3200. */
export const MESA_DEFECTO = { w: 3000, h: 1500 };
export const LARGO_PLEGADORA_DEFECTO = 3200;

const P = (key, label, def, extra = {}) => ({ key, label, def, tipo: 'num', ...extra });
const S = (key, label, def, opciones) => ({ key, label, def, tipo: 'sel', opciones });
const B = (key, label, def) => ({ key, label, def, tipo: 'bool' });

/* ------------------------------------------------------------------ */
/* Gabinete metálico                                                   */
/* ------------------------------------------------------------------ */

/**
 * Holgura de encastre por lado, en mm. Medio milímetro es lo que deja entrar
 * una pieza plegada dentro de otra sin martillo, con la tolerancia angular
 * normal de una plegadora (±0,5°).
 */
const HOLGURA = 0.5;

/**
 * Dos construcciones, porque una sola no sirve para todos los tamaños:
 *
 *  · **Monobloc**: el cuerpo es UNA bandeja (fondo + 4 paredes) con alivios
 *    en las esquinas. Menos piezas, menos armado. Su desarrollo en cruz mide
 *    ancho + 2 × profundidad, así que un gabinete hondo no entra en la mesa.
 *  · **Armado**: el cuerpo es una U (fondo + laterales) y dos tapas con
 *    pestañas que la encierran arriba y abajo. Más piezas y más armado, pero
 *    cada desarrollo es mucho más chico.
 *
 * En automático se elige monobloc si su desarrollo entra en la mesa y su
 * pliegue en la plegadora, y si no, armado. Siempre se dice cuál y por qué.
 */
function gabinete(p, ctx) {
  const t = ctx.espesor;
  const avisos = [];
  const comps = [];

  const Hp = p.puerta ? p.alaPuerta : 0; // la puerta suma su pestaña a la profundidad
  const Dc = p.D - Hp; // profundidad del cuerpo

  /* --- Cuerpo monobloc: bandeja con cotas exteriores W × H, paredes Dc */
  const monobloc = [{
    rol: 'cuerpo',
    nombre: 'Cuerpo (fondo y 4 paredes)',
    piezaId: 'bandeja',
    params: { L: p.W, A: p.H, H: Dc, esquina: 'redondo', diaFijacion: p.diaFijacion, margenFijacion: 30 },
    cantidad: 1,
    espesor: t,
  }];

  /* --- Cuerpo armado: U adentro de dos tapas.
     Las tapas tienen la cota exterior del gabinete (W × Dc) y sus pestañas
     abrazan la U por afuera. La U, entonces, mide por fuera lo que queda
     adentro de las pestañas: W − 2t y Dc − 2t, menos la holgura. Su largo es
     la altura entre las dos tapas: H − 2t. */
  const armado = [
    {
      rol: 'cuerpo',
      nombre: 'Cuerpo en U (fondo y laterales)',
      piezaId: 'canal-u',
      params: {
        alma: p.W - 2 * t - 2 * HOLGURA,
        ala: Dc - 2 * t - 2 * HOLGURA,
        largo: p.H - 2 * t,
        angulo: 90,
        nAgujeros: p.diaFijacion > 0 ? 2 : 0,
        dia: p.diaFijacion || 9,
        agujerosAlas: false,
      },
      cantidad: 1,
      espesor: t,
    },
    {
      rol: 'tapas',
      nombre: 'Techo y piso (tapas con pestañas)',
      piezaId: 'tapa-pestanas',
      params: { L: p.W, A: Dc, pestana: p.alaTapa, diaAgujero: 0 },
      cantidad: 2,
      espesor: t,
    },
  ];

  const mesa = ctx.mesa || MESA_DEFECTO;
  const largoPlegadora = ctx.largoPlegadora || LARGO_PLEGADORA_DEFECTO;
  const entra = (lista) => lista.every((c) => {
    const r = construir(c.piezaId, c.params, { espesor: c.espesor, material: ctx.material });
    const b = shapeBBox(r.shape);
    const enMesa = (b.w <= mesa.w && b.h <= mesa.h) || (b.h <= mesa.w && b.w <= mesa.h);
    return enMesa && (r.plegado?.largoPliegue || 0) <= largoPlegadora;
  });

  let construccion = p.construccion;
  if (construccion === 'auto') {
    construccion = entra(monobloc) ? 'monobloc' : 'armado';
    avisos.push({
      nivel: 'info',
      msg: construccion === 'monobloc'
        ? 'Cuerpo de una sola pieza: su desarrollo entra en la mesa y en la plegadora.'
        : `El cuerpo de una sola pieza no entra en la mesa de ${mesa.w} × ${mesa.h} mm o en la plegadora: se arma con una U y dos tapas.`,
    });
  }
  comps.push(...(construccion === 'monobloc' ? monobloc : armado));

  if (p.puerta) {
    comps.push({
      rol: 'puerta',
      nombre: 'Puerta (con pestañas)',
      piezaId: 'tapa-pestanas',
      params: { L: p.W, A: p.H, pestana: p.alaPuerta, diaAgujero: 0 },
      cantidad: 1,
      espesor: t,
    });
  }

  if (p.placaMontaje) {
    // La placa de montaje va adentro, con margen para los cables y para
    // poder meterla en diagonal: 30 mm por lado contra la pared interior.
    const margen = 30;
    const tp = p.espesorPlaca || t;
    comps.push({
      rol: 'placa',
      nombre: 'Placa de montaje',
      piezaId: 'placa',
      params: {
        w: p.W - 2 * t - 2 * margen,
        h: p.H - 2 * t - 2 * margen,
        r: 0, patron: 'esquinas', dia: 7, margen: 15,
      },
      cantidad: 1,
      espesor: tp,
    });
  }

  const accesorios = [];
  if (p.puerta) {
    // Una bisagra cada ~60 cm de alto, nunca menos de dos: con una puerta
    // de más de un metro, dos bisagras dejan que se combe la esquina libre.
    accesorios.push({ nombre: 'Bisagras', cantidad: Math.max(2, Math.ceil(p.H / 600)), unidad: 'u' });
    accesorios.push({ nombre: 'Cerradura de cuarto de vuelta', cantidad: p.H > 1000 ? 2 : 1, unidad: 'u' });
    accesorios.push({ nombre: 'Burlete perimetral', cantidad: Math.round((2 * (p.W + p.H)) / 100) / 10, unidad: 'm' });
    avisos.push({
      nivel: 'aviso',
      msg: 'La puerta sale lisa: los agujeros de bisagras y cerradura dependen del modelo que se compre. Cargalos en la pieza antes de liberarla.',
    });
  }
  if (p.placaMontaje) accesorios.push({ nombre: 'Espárragos o separadores para la placa', cantidad: 4, unidad: 'u' });
  if (construccion === 'armado') {
    avisos.push({
      nivel: 'info',
      msg: 'Armado: techo y piso se fijan a la U con soldadura por puntos o remaches. Esas horas no están en el precio de las piezas.',
    });
  }

  // Lo que se pida por debajo del ala mínima, lo dice la biblioteca al construir.
  const ala = calcularPliegue(t, 90, ctx.material);
  if (Dc < ala.alaMinima) {
    avisos.push({ nivel: 'error', msg: `La profundidad del cuerpo (${Dc.toFixed(0)} mm) es menor que el ala mínima plegable (${ala.alaMinima.toFixed(1)} mm).` });
  }

  return { construccion, componentes: comps, accesorios, avisos };
}

/* ------------------------------------------------------------------ */
/* Catálogo                                                            */
/* ------------------------------------------------------------------ */

export const PRODUCTOS = [
  {
    id: 'gabinete',
    nombre: 'Gabinete metálico',
    descripcion: 'Gabinete de pared con puerta y placa de montaje. Se arma con piezas de la biblioteca.',
    params: [
      P('W', 'Ancho', 600, { min: 150, max: 3000, unidad: 'mm' }),
      P('H', 'Alto', 800, { min: 150, max: 3000, unidad: 'mm' }),
      P('D', 'Profundidad total', 300, { min: 60, max: 1000, unidad: 'mm' }),
      S('construccion', 'Construcción', 'auto', [
        { v: 'auto', t: 'Automática (según la mesa)' },
        { v: 'monobloc', t: 'Cuerpo de una pieza' },
        { v: 'armado', t: 'U + techo y piso' },
      ]),
      B('puerta', 'Con puerta', true),
      P('alaPuerta', 'Pestaña de la puerta', 20, { min: 10, max: 60, unidad: 'mm' }),
      P('alaTapa', 'Pestaña de techo y piso', 20, { min: 10, max: 60, unidad: 'mm' }),
      B('placaMontaje', 'Con placa de montaje', true),
      P('espesorPlaca', 'Espesor de la placa (0 = el mismo)', 0, { min: 0, max: 6, unidad: 'mm' }),
      P('diaFijacion', 'Ø agujeros para fijar a la pared (0 = sin)', 9, { min: 0, max: 20, unidad: 'mm' }),
    ],
    diseñar: gabinete,
  },
];

export function getProducto(id) {
  return PRODUCTOS.find((p) => p.id === id);
}

export function paramsProducto(id) {
  const def = getProducto(id);
  const o = {};
  for (const d of def?.params || []) o[d.key] = d.def;
  return o;
}

/**
 * Diseña un producto: lo traduce a piezas de la biblioteca y las construye
 * para validarlas y medirlas.
 *
 * @param {string} id
 * @param {Object} params
 * @param {{espesor:number, material:Object, mesa?:{w,h}, largoPlegadora?:number}} ctx
 * @returns {{
 *   producto, construccion, componentes:Array<{rol,nombre,piezaId,params,cantidad,espesor,
 *     construida:{shape, avisos, plegado, desarrollo}, pesoKg, areaMM2, ancho, alto}>,
 *   accesorios, avisos, resumen:{piezas, pesoKg, areaM2, pliegues}, bloqueado
 * }}
 */
export function diseñarProducto(id, params, ctx) {
  const def = getProducto(id);
  if (!def) throw new Error(`Producto desconocido: ${id}`);
  const p = { ...paramsProducto(id), ...params };
  for (const d of def.params) {
    if (d.tipo !== 'num') continue;
    let v = Number(p[d.key]);
    if (!Number.isFinite(v)) v = d.def;
    if (d.min != null) v = Math.max(d.min, v);
    if (d.max != null) v = Math.min(d.max, v);
    p[d.key] = v;
  }
  const espesor = Number(ctx?.espesor);
  if (!(espesor > 0)) throw new Error('Falta el espesor de la chapa.');
  if (!ctx?.material) throw new Error('Falta el material.');

  const base = def.diseñar(p, { ...ctx, espesor });
  const mesa = ctx.mesa || MESA_DEFECTO;
  const largoPlegadora = ctx.largoPlegadora || LARGO_PLEGADORA_DEFECTO;
  const avisos = [...base.avisos];

  const componentes = base.componentes.map((c) => {
    const r = construir(c.piezaId, c.params, { espesor: c.espesor, material: ctx.material });
    const b = shapeBBox(r.shape);
    const area = shapeArea(r.shape);
    for (const a of r.avisos || []) avisos.push({ ...a, msg: `${c.nombre}: ${a.msg}` });
    const enMesa = (b.w <= mesa.w && b.h <= mesa.h) || (b.h <= mesa.w && b.w <= mesa.h);
    if (!enMesa) {
      avisos.push({ nivel: 'error', msg: `${c.nombre}: el desarrollo mide ${b.w.toFixed(0)} × ${b.h.toFixed(0)} mm y no entra en la mesa de ${mesa.w} × ${mesa.h} mm.` });
    }
    const largo = r.plegado?.largoPliegue || 0;
    if (largo > largoPlegadora) {
      avisos.push({ nivel: 'error', msg: `${c.nombre}: un pliegue de ${largo.toFixed(0)} mm supera los ${largoPlegadora} mm de la plegadora.` });
    }
    return {
      ...c,
      // Con TODOS los parámetros de la pieza, no sólo los que fija el
      // producto: el formulario del ítem muestra cada campo, y uno vacío
      // parece un dato que falta aunque la biblioteca use el de fábrica.
      params: { ...paramsPorDefecto(c.piezaId), ...r.params },
      construida: { shape: r.shape, avisos: r.avisos || [], plegado: r.plegado || null, desarrollo: r.desarrollo || null },
      areaMM2: area,
      pesoKg: pesoKg(area, c.espesor, ctx.material.densidad),
      ancho: b.w,
      alto: b.h,
    };
  });

  const resumen = {
    piezas: componentes.reduce((s, c) => s + c.cantidad, 0),
    pesoKg: componentes.reduce((s, c) => s + c.pesoKg * c.cantidad, 0),
    areaM2: componentes.reduce((s, c) => s + (c.areaMM2 * c.cantidad) / 1e6, 0),
    pliegues: componentes.reduce((s, c) => s + (c.construida.plegado?.pliegues || 0) * c.cantidad, 0),
  };

  return {
    producto: id,
    nombre: def.nombre,
    params: p,
    construccion: base.construccion,
    componentes,
    accesorios: base.accesorios,
    avisos: avisos.filter(Boolean),
    resumen,
    bloqueado: avisos.some((a) => a?.nivel === 'error'),
  };
}
