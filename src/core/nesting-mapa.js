/**
 * Anidado por mapa de ocupación: la versión rasterizada del "no-fit polygon".
 *
 * El motor de forma real (`nestFormaReal`) apoya cada pieza desde ARRIBA
 * sobre un perfil de alturas por columna. Es rápido y bueno, pero no puede
 * meter una pieza por el costado en la boca de una C ni debajo de un ala que
 * sobresale: para el perfil, lo que está debajo de un techo ya está lleno.
 *
 * Acá la chapa es una grilla de celdas libres u ocupadas, y cada pieza (girada)
 * una máscara de celdas. Una posición vale si la máscara no pisa ninguna celda
 * ocupada; se elige la que deja la pieza más abajo y, a igualdad, más a la
 * izquierda (bottom-left fill). Es exactamente el conjunto de posiciones que da
 * el NFP, discretizado.
 *
 * Medido (2440×1220, 5 mm de separación): 45 piezas en C más 200 chapitas
 * de 70×60 entran en UNA chapa; el motor de perfil necesita dos. En piezas
 * en C solas, 57 → 64 por chapa. En piezas en L o T rinde menos que el
 * perfil: por eso no reemplaza a nada, es una candidata más de la búsqueda.
 *
 * ## Por qué nunca promete un encaje que no existe
 *
 * La máscara marca toda celda cuyo CENTRO esté a menos de
 * `separacion / 2 + media diagonal de celda` del contorno (o adentro). Todo
 * punto de la pieza dilatada media separación cae entonces en una celda
 * marcada, así que dos máscaras que no se pisan son dos piezas a la
 * separación o más. Es conservador en una media diagonal por lado. Y al final
 * se verifica igual con la geometría exacta (`verificarExacto`): si algo no
 * cierra, el resultado se descarta entero.
 */

import { flattenPath, shapeBBox, shapeArea, esMultiParte } from './geometry.js';

const rectanguloDe = (b) => [
  [b.minX, b.minY], [b.maxX, b.minY], [b.maxX, b.maxY], [b.minX, b.maxY],
];

function rotar(pts, grados) {
  const a = (grados * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const r = pts.map(([x, y]) => [x * c - y * s, x * s + y * c]);
  let minX = Infinity, minY = Infinity;
  for (const [x, y] of r) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  return r.map(([x, y]) => [x - minX, y - minY]);
}

function distSeg(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}

function dentro(px, py, P) {
  let d = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, yi] = P[i], [xj, yj] = P[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

/**
 * Máscara de una pieza ya girada y llevada al origen, como tramos por fila:
 * `runs[j] = [[desde, hasta), ...]` en celdas, con `off` celdas de borde.
 */
function mascara(pts, res, holgura) {
  let w = 0, h = 0;
  for (const [x, y] of pts) {
    if (x > w) w = x;
    if (y > h) h = y;
  }
  const off = Math.ceil(holgura / res);
  const cols = Math.ceil(w / res) + 2 * off;
  const filas = Math.ceil(h / res) + 2 * off;
  const n = pts.length;
  const runs = [];
  for (let j = 0; j < filas; j++) {
    const cy = (j - off + 0.5) * res;
    const fila = [];
    let ini = -1;
    for (let i = 0; i <= cols; i++) {
      let on = false;
      if (i < cols) {
        const cx = (i - off + 0.5) * res;
        on = dentro(cx, cy, pts);
        for (let k = 0; !on && k < n; k++) on = distSeg(cx, cy, pts[k], pts[(k + 1) % n]) <= holgura;
      }
      if (on && ini < 0) ini = i;
      if (!on && ini >= 0) {
        fila.push([ini, i]);
        ini = -1;
      }
    }
    runs.push(fila);
  }
  return { cols, filas, off, runs };
}

class ChapaMapa {
  constructor(chapa, margen, res) {
    this.chapa = chapa;
    this.margen = margen;
    this.res = res;
    this.C = Math.floor((chapa.w - 2 * margen) / res);
    this.R = Math.floor((chapa.h - 2 * margen) / res);
    // Por fila: ocupación y suma acumulada, para saber en O(1) si un tramo
    // de la máscara pisa algo
    this.occ = Array.from({ length: this.R }, () => new Uint8Array(this.C));
    this.acum = Array.from({ length: this.R }, () => new Int32Array(this.C + 1));
    this.piezas = [];
    this.areaUsada = 0;
  }

  libre(m, x, y) {
    for (let j = 0; j < m.filas; j++) {
      const p = this.acum[y + j];
      for (const [a, b] of m.runs[j]) if (p[x + b] !== p[x + a]) return false;
    }
    return true;
  }

  /** La posición más baja y, a igualdad, más a la izquierda. */
  buscar(m, mejor = null) {
    for (let x = 0; x + m.cols <= this.C; x++) {
      for (let y = 0; y + m.filas <= this.R; y++) {
        const tope = y + m.filas;
        if (mejor && (tope > mejor.tope || (tope === mejor.tope && x >= mejor.x))) break;
        if (this.libre(m, x, y)) {
          mejor = { x, y, tope, m };
          break;
        }
      }
    }
    return mejor;
  }

  marcar(m, x, y) {
    for (let j = 0; j < m.filas; j++) {
      const o = this.occ[y + j];
      for (const [a, b] of m.runs[j]) for (let i = a; i < b; i++) o[x + i] = 1;
      const p = this.acum[y + j];
      for (let i = 0; i < this.C; i++) p[i + 1] = p[i] + o[i];
    }
  }
}

/**
 * @param {Array}  items  como en `nest()`, con `shape`
 * @param {Object} chapa  { w, h }
 * @param {Object} opts   { margen, separacion, resolucion, orden, maxChapas }
 * @returns un anidado CRUDO (sin cerrar) igual al de `nestFormaReal`, o null
 *          si alguna pieza no tiene geometría
 */
export function anidarPorMapa(items, chapa, opts = {}) {
  const margen = opts.margen ?? 10;
  const sep = opts.separacion ?? 5;
  const res = opts.resolucion ?? 3;
  const maxChapas = opts.maxChapas ?? 200;
  const holgura = sep / 2 + res * Math.SQRT1_2;

  const catalogo = new Map();
  for (const it of items) {
    if (!it.shape) return null;
    // Igual que en el motor de perfil: una pieza de varias partes viaja por
    // su caja, que es lo único que se puede prometer
    const base = esMultiParte(it.shape)
      ? rectanguloDe(shapeBBox(it.shape))
      : flattenPath(it.shape.outer, Math.min(0.4, res / 4));
    const giros = it.rotable === false ? [0] : (it.giros?.length ? it.giros : (opts.rotacionesPorItem?.[it.id] || [0, 90, 180, 270]));
    const rots = giros.map((g) => {
      const pts = rotar(base, g);
      return { grados: g, pts, m: mascara(pts, res, holgura) };
    });
    catalogo.set(it.id, { rots, areaReal: it.areaReal ?? shapeArea(it.shape) });
  }

  const cola = [];
  for (const it of items) {
    for (let i = 0; i < (it.cantidad || 1); i++) cola.push({ id: it.id, nombre: it.nombre || it.id, w: it.w, h: it.h });
  }
  const area = (p) => p.w * p.h;
  cola.sort(opts.orden === 'lado'
    ? (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || area(b) - area(a)
    : (a, b) => area(b) - area(a) || Math.max(b.w, b.h) - Math.max(a.w, a.h));

  const chapas = [];
  const noEntran = [];
  const ubicar = (ch, pieza) => {
    const cat = catalogo.get(pieza.id);
    let mejor = null;
    let rot = null;
    for (const r of cat.rots) {
      const pos = ch.buscar(r.m, mejor);
      if (pos !== mejor) {
        mejor = pos;
        rot = r;
      }
    }
    if (!mejor) return false;
    ch.marcar(mejor.m, mejor.x, mejor.y);
    const ox = margen + (mejor.x + mejor.m.off) * res;
    const oy = margen + (mejor.y + mejor.m.off) * res;
    const poly = rot.pts.map(([x, y]) => [x + ox, y + oy]);
    let w = 0, h = 0;
    for (const [x, y] of rot.pts) {
      if (x > w) w = x;
      if (y > h) h = y;
    }
    ch.piezas.push({ id: pieza.id, nombre: pieza.nombre, rot: rot.grados, areaReal: cat.areaReal, x: ox, y: oy, w, h, poly });
    ch.areaUsada += cat.areaReal;
    return true;
  };

  for (const pieza of cola) {
    if (chapas.some((ch) => ubicar(ch, pieza))) continue;
    if (chapas.length >= maxChapas) {
      noEntran.push(pieza);
      continue;
    }
    const ch = new ChapaMapa(chapa, margen, res);
    if (!ubicar(ch, pieza)) {
      noEntran.push(pieza);
      continue;
    }
    chapas.push(ch);
  }

  return {
    metodo: 'forma real',
    resolucion: res,
    chapas: chapas.map((ch, i) => ({
      indice: i + 1,
      w: chapa.w,
      h: chapa.h,
      margen,
      piezas: ch.piezas,
      areaUsada: ch.areaUsada,
      alturaOcupada: Math.max(0, ...ch.piezas.flatMap((p) => p.poly.map((q) => q[1]))) + sep / 2,
    })),
    noEntran,
  };
}

/**
 * Verificación con la geometría exacta de lo que armó el mapa: todas las
 * piezas adentro del margen y a la separación o más entre sí (ninguna adentro
 * de otra). Barata frente al anidado: compara sólo pares cuyas cajas están
 * cerca.
 */
export function verificarExacto(r, chapa, { margen = 10, separacion = 5 } = {}) {
  const tol = 0.01;
  for (const ch of r.chapas) {
    const P = ch.piezas.map((p) => {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [x, y] of p.poly) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
      return { poly: p.poly, minX, minY, maxX, maxY };
    });
    for (const a of P) {
      if (a.minX < margen - tol || a.minY < margen - tol || a.maxX > chapa.w - margen + tol || a.maxY > chapa.h - margen + tol) return false;
    }
    for (let i = 0; i < P.length; i++) {
      for (let j = i + 1; j < P.length; j++) {
        const a = P[i], b = P[j];
        if (a.minX > b.maxX + separacion || b.minX > a.maxX + separacion || a.minY > b.maxY + separacion || b.minY > a.maxY + separacion) continue;
        if (dentro(a.poly[0][0], a.poly[0][1], b.poly) || dentro(b.poly[0][0], b.poly[0][1], a.poly)) return false;
        for (const [A, B] of [[a.poly, b.poly], [b.poly, a.poly]]) {
          for (const [x, y] of A) {
            for (let k = 0; k < B.length; k++) {
              if (distSeg(x, y, B[k], B[(k + 1) % B.length]) < separacion - tol) return false;
            }
          }
        }
      }
    }
  }
  return true;
}
