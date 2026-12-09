/**
 * KORT - Micro-uniones
 *
 * Una pieza chica se cae entre los dientes de la parrilla, se marca con la
 * escoria o se pierde. En la máquina se resuelve dejando pequeños tramos sin
 * cortar (tabs / micro-joints) y quebrándolos después. Esto NO cambia el
 * diseño de la pieza: cambia el DXF de producción.
 */

import { partesDe, pathBBox, shapeArea, shapeBBox, shapeCutLength, shapePiercings, arcSweep, segLength, TAU } from './geometry.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const n = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);

export const MICRO_UNIONES_DEFAULT = {
  modo: 'auto',
  anchoMM: 0,
  segundosPorUnion: 5,
  maxPesoKg: 0.08,
  maxDimensionMM: 120,
  maxAreaMM2: 10000,
  minRectaMM: 18,
};

export function anchoMicroUnion(espesor, ancho = 0) {
  if (ancho > 0) return clamp(ancho, 0.25, 1.2);
  // Regla de taller para fibra fina: lo bastante chico para quebrar a mano,
  // lo bastante grande para que no se suelte con la vibración.
  return clamp(n(espesor, 1.5) * 0.25, 0.35, 0.8);
}

function pesoKg(areaMM2, espesor, densidad) {
  return (areaMM2 * n(espesor) * n(densidad, 7.85)) / 1e6;
}

export function necesitaMicroUniones(shape, { espesor = 1.5, material = null, cantidad = 1, opts = {} } = {}) {
  const cfg = { ...MICRO_UNIONES_DEFAULT, ...opts };
  const b = shapeBBox(shape);
  const area = shapeArea(shape);
  const peso = pesoKg(area, espesor, material?.densidad);
  const maxDim = Math.max(b.w, b.h);

  if (cantidad <= 0) return { necesita: false, motivo: 'sin cantidad' };
  if (peso <= cfg.maxPesoKg) return { necesita: true, motivo: `peso ${peso.toFixed(3)} kg` };
  if (maxDim <= cfg.maxDimensionMM) return { necesita: true, motivo: `pieza chica (${maxDim.toFixed(0)} mm)` };
  if (area <= cfg.maxAreaMM2) return { necesita: true, motivo: `área ${(area / 100).toFixed(0)} cm²` };
  return { necesita: false, motivo: 'pieza suficientemente grande' };
}

/** Punto a `offset` mm del inicio de un tramo (recta o arco). */
function puntoEnTramo(s, offset) {
  const L = segLength(s);
  const f = L > 0 ? offset / L : 0;
  if (s.t === 'L') return [s.x1 + (s.x2 - s.x1) * f, s.y1 + (s.y2 - s.y1) * f];
  const a = s.a1 + arcSweep(s) * f;
  return [s.cx + s.r * Math.cos(a), s.cy + s.r * Math.sin(a)];
}

/**
 * Dónde van los puentes de una parte.
 *
 * Antes sólo iban en rectas, así que una arandela, un disco o una brida
 * —las piezas que más se vuelcan, porque son chicas y redondas— quedaban sin
 * puentes con "no hay rectas suficientes". Ahora también van en arcos, y un
 * círculo entero recibe dos, enfrentados.
 *
 * El segundo puente se elige LEJOS del primero, no por largo: dos puentes en
 * lados vecinos dejan a la pieza colgando de una esquina, y gira sobre ellos
 * cuando el cabezal pasa cerca.
 */
function tabsPorParte(parte, ancho, minRecta) {
  const candidatos = [];
  const b = pathBBox(parte.outer);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const minimo = Math.max(minRecta, ancho * 6);

  parte.outer.segs.forEach((s, segIndex) => {
    const L = segLength(s);
    if (L < minimo) return;
    const entero = s.t === 'A' && Math.abs(arcSweep(s)) >= TAU - 1e-9;
    // Un círculo completo es un solo tramo: dos puntos enfrentados en él
    const offsets = entero ? [L / 4, (3 * L) / 4] : [L / 2];
    // En un arco, sólo si el radio no es tan chico que el puente quede en una curva cerrada
    if (s.t === 'A' && s.r < 3 * ancho) return;
    for (const offset of offsets) {
      const [mx, my] = puntoEnTramo(s, offset);
      // Una recta larga sostiene mejor que un arco del mismo largo: apoya plano
      const peso = s.t === 'L' ? 1 : 0.8;
      candidatos.push({ segIndex, largo: L, offset, punto: [mx, my], score: peso * L + Math.hypot(mx - cx, my - cy) * 0.35 });
    }
  });
  if (!candidatos.length) return [];

  candidatos.sort((a, b2) => b2.score - a.score);
  const primero = candidatos[0];
  const resto = candidatos.slice(1);
  if (!resto.length) return [{ ...sinPunto(primero), ancho }];
  let segundo = resto[0], mejor = -Infinity;
  for (const c of resto) {
    const v = Math.hypot(c.punto[0] - primero.punto[0], c.punto[1] - primero.punto[1]) + 0.25 * c.score;
    if (v > mejor) { mejor = v; segundo = c; }
  }
  return [primero, segundo].map((c) => ({ ...sinPunto(c), ancho }));
}

const sinPunto = ({ punto, ...resto }) => resto;

export function planificarMicroUniones(shape, { espesor = 1.5, material = null, cantidad = 1, modo = 'auto', anchoMM = 0 } = {}) {
  const cfg = MICRO_UNIONES_DEFAULT;
  if (modo === 'no' || modo === false) return { activa: false, motivo: 'desactivadas', uniones: [] };

  const necesidad =
    modo === 'si' || modo === true
      ? { necesita: true, motivo: 'forzado' }
      : necesitaMicroUniones(shape, { espesor, material, cantidad, opts: cfg });

  if (!necesidad.necesita) return { activa: false, motivo: necesidad.motivo, uniones: [] };

  const ancho = anchoMicroUnion(espesor, anchoMM);
  const uniones = [];
  for (const [parteIndex, parte] of partesDe(shape).entries()) {
    for (const u of tabsPorParte(parte, ancho, cfg.minRectaMM)) uniones.push({ parteIndex, ...u });
  }

  if (!uniones.length) {
    return { activa: false, motivo: 'no hay rectas suficientes para poner puentes', uniones: [] };
  }

  const largoAhorrado = uniones.reduce((a, u) => a + u.ancho, 0);
  const segundosDesbarbado = uniones.length * cfg.segundosPorUnion * Math.max(1, Math.round(cantidad));
  return {
    activa: true,
    motivo: necesidad.motivo,
    ancho,
    uniones,
    cantidadUniones: uniones.length,
    largoAhorrado,
    segundosDesbarbado,
  };
}

/** El trozo de un tramo entre `a` y `b` mm desde su inicio. */
function subTramo(s, a, b) {
  const L = segLength(s);
  if (s.t === 'L') {
    const p = (t) => [s.x1 + (s.x2 - s.x1) * (t / L), s.y1 + (s.y2 - s.y1) * (t / L)];
    const [x1, y1] = p(a), [x2, y2] = p(b);
    return { ...s, x1, y1, x2, y2 };
  }
  const sw = arcSweep(s);
  return { ...s, a1: s.a1 + (sw * a) / L, a2: s.a1 + (sw * b) / L };
}

/**
 * Saca de un tramo los intervalos de sus puentes. En un círculo entero el
 * tramo es un lazo: lo que queda antes del primer puente y después del
 * último es UN solo arco, no dos.
 */
function cortarTramo(s, tabs) {
  const L = segLength(s);
  if (L <= 0) return [s];
  const huecos = tabs
    .map((t) => [clamp(t.offset - t.ancho / 2, 0, L), clamp(t.offset + t.ancho / 2, 0, L)])
    .filter(([a, b]) => b - a > 1e-6)
    .sort((x, y) => x[0] - y[0]);
  if (!huecos.length) return [s];
  const quedan = [];
  let desde = 0;
  for (const [a, b] of huecos) {
    if (a - desde > 1e-6) quedan.push([desde, a]);
    desde = Math.max(desde, b);
  }
  if (L - desde > 1e-6) quedan.push([desde, L]);
  const lazo = s.t === 'A' && Math.abs(arcSweep(s)) >= TAU - 1e-9;
  if (lazo && quedan.length > 1 && quedan[0][0] < 1e-6 && quedan.at(-1)[1] > L - 1e-6) {
    const ultimo = quedan.pop();
    const sw = arcSweep(s);
    const a1 = s.a1 + (sw * ultimo[0]) / L;
    return [{ ...s, a1, a2: a1 + (sw * (L - ultimo[0] + quedan[0][1])) / L }, ...quedan.slice(1).map(([a, b]) => subTramo(s, a, b))];
  }
  return quedan.map(([a, b]) => subTramo(s, a, b));
}

function aplicarAPath(path, tabs = []) {
  if (!tabs.length) return path;
  const porSeg = new Map();
  for (const t of tabs) {
    if (!porSeg.has(t.segIndex)) porSeg.set(t.segIndex, []);
    porSeg.get(t.segIndex).push(t);
  }
  const segs = [];
  path.segs.forEach((s, segIndex) => {
    const tabsSeg = porSeg.get(segIndex);
    if (!tabsSeg?.length) segs.push(s);
    else segs.push(...cortarTramo(s, tabsSeg));
  });
  return { ...path, segs };
}

export function aplicarMicroUniones(shape, plan) {
  if (!plan?.activa || !plan.uniones?.length) return shape;
  const partes = partesDe(shape).map((parte, parteIndex) => ({
    outer: aplicarAPath(parte.outer, plan.uniones.filter((u) => u.parteIndex === parteIndex)),
    holes: parte.holes || [],
  }));
  return {
    ...shape,
    partes,
    outer: partes[0]?.outer || shape.outer,
    holes: partes[0]?.holes || shape.holes || [],
    microUnionesAplicadas: plan,
  };
}

export function explicarMicroUniones(plan) {
  if (!plan?.activa) return '';
  return `${plan.cantidadUniones} ${plan.cantidadUniones === 1 ? 'micro-unión' : 'micro-uniones'} de ${plan.ancho.toFixed(2)} mm`;
}

