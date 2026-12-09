/**
 * Orden de corte de una chapa: estabilidad térmica y piezas sueltas.
 *
 * El orden "por filas" (de arriba abajo, de izquierda a derecha) corta un
 * agujero y el vecino, el contorno y el de al lado: todo el calor queda en
 * una zona. En chapa fina eso se ve como una chapa ondulada que levanta, en
 * espesor como agujeros fuera de medida y rebaba, y en el peor caso una
 * pieza que se levanta y choca el cabezal.
 *
 * `ordenTermico()` elige la próxima operación con tres criterios:
 *
 *  1. **Reglas que no se negocian** (dependencias de `operacionesDeCorte`):
 *     los agujeros de una pieza antes que su contorno, y una pieza que vive
 *     dentro del agujero de otra antes que ese agujero. Se respetan siempre.
 *  2. **Calor**: un mapa de la chapa en celdas donde cada corte deja calor
 *     proporcional a su largo, que se disipa a medida que se sigue cortando.
 *     Se prefiere ir donde la chapa está fría.
 *  3. **Piezas sueltas**: un rápido que pasa por arriba de una pieza ya
 *     liberada (contorno exterior cortado) es donde el cabezal engancha una
 *     pieza levantada. Se penaliza fuerte.
 *
 * El calor es un ÍNDICE RELATIVO (milímetros de corte reciente cerca, con
 * peso), no grados: sirve para comparar dos órdenes de la misma chapa, no
 * para predecir una temperatura. Decirlo en °C sería inventar un número.
 *
 * El cotizador NO usa esto: cotiza el tiempo de corte y el de rápidos con su
 * propio modelo. Esto decide en qué orden se escriben los contornos en el
 * DXF de máquina.
 */
import { segStart, pathLength } from './geometry.js';

/* Parámetros del modelo. Medidos sobre una grilla de placas de 150 × 100
   con 5 agujeros (tests/run.js), contra el orden por filas: el calor medio
   que encuentra cada corte baja a la mitad, las pasadas sobre piezas sueltas
   bajan de 53 a 6 y el recorrido en vacío también baja. */
const CELDA_MM = 20;
const PESO_CALOR = 2.5; // mm de rápido que "vale" 1 mm de corte caliente cerca
const PENALIDAD_SUELTA = 4; // en diagonales de chapa: casi nunca conviene
const CANDIDATOS_FINOS = 24;

/** Largo de la zona que calienta un corte, según el espesor. */
const radioCalor = (espesor) => 25 + 6 * (Number(espesor) || 2);
/** Cuánto corte posterior hace falta para que el calor baje a 1/e. */
const disipacion = (espesor) => 1500 + 300 * (Number(espesor) || 2);

/** ¿El segmento a→b pasa por adentro del rectángulo? (Liang-Barsky) */
function cruzaCaja(ax, ay, bx, by, c) {
  const dx = bx - ax, dy = by - ay;
  let t0 = 0, t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [ax - c.minX, c.maxX - ax, ay - c.minY, c.maxY - ay];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
    }
  }
  return t1 - t0 > 1e-6;
}

/** La caja achicada un poco: apoyar el rápido en el borde no es pasar por arriba. */
const achicar = (b, mm) => ({ minX: b.minX + mm, minY: b.minY + mm, maxX: b.maxX - mm, maxY: b.maxY - mm });

class MapaCalor {
  constructor(w, h, espesor) {
    this.cols = Math.max(1, Math.ceil(w / CELDA_MM));
    this.filas = Math.max(1, Math.ceil(h / CELDA_MM));
    this.v = new Float64Array(this.cols * this.filas);
    this.L = radioCalor(espesor);
    this.tau = disipacion(espesor);
    this.alcance = Math.ceil((3 * this.L) / CELDA_MM);
  }
  celda(x, y) {
    return [
      Math.min(this.cols - 1, Math.max(0, Math.floor(x / CELDA_MM))),
      Math.min(this.filas - 1, Math.max(0, Math.floor(y / CELDA_MM))),
    ];
  }
  leer(x, y) {
    const [i, j] = this.celda(x, y);
    return this.v[j * this.cols + i];
  }
  /** Se corta `largo` mm en `(x, y)`: lo de antes se disipa y esto suma. */
  cortar(x, y, largo) {
    const f = Math.exp(-largo / this.tau);
    for (let k = 0; k < this.v.length; k++) this.v[k] *= f;
    const [ci, cj] = this.celda(x, y);
    const a = this.alcance;
    for (let j = Math.max(0, cj - a); j <= Math.min(this.filas - 1, cj + a); j++) {
      for (let i = Math.max(0, ci - a); i <= Math.min(this.cols - 1, ci + a); i++) {
        const d = Math.hypot((i + 0.5) * CELDA_MM - x, (j + 0.5) * CELDA_MM - y);
        this.v[j * this.cols + i] += largo / (1 + (d / this.L) ** 2);
      }
    }
  }
}

const puntoDe = (op) => {
  const s = op.path?.segs?.[0];
  return s ? segStart(s) : [op.centro.x, op.centro.y];
};

/**
 * Métricas de un orden ya decidido: recorrido en vacío, pico de calor que
 * encuentra un corte al empezar y cuántos rápidos pasan sobre una pieza
 * suelta. Es lo que se usa para comparar dos órdenes de la misma chapa.
 */
export function evaluarOrden(orden, { w, h, espesor = 2, origen = [0, 0] } = {}) {
  const mapa = new MapaCalor(w || 3000, h || 1500, espesor);
  let cur = origen, rapido = 0, calorPico = 0, calorTotal = 0, pasadas = 0;
  const calores = [];
  const sueltas = [];
  const diag = Math.hypot(w || 3000, h || 1500);
  for (const op of orden) {
    const p = puntoDe(op);
    rapido += Math.hypot(p[0] - cur[0], p[1] - cur[1]);
    if (sueltas.some((c) => cruzaCaja(cur[0], cur[1], p[0], p[1], c))) pasadas++;
    const calor = mapa.leer(op.centro.x, op.centro.y);
    calorPico = Math.max(calorPico, calor);
    calorTotal += calor;
    calores.push(calor);
    const largo = op.largo ?? pathLength(op.path);
    mapa.cortar(op.centro.x, op.centro.y, largo);
    if (op.tipo === 'exterior') sueltas.push(achicar(op.bbox, 1));
    cur = p;
  }
  return {
    rapidoMM: rapido,
    calorPico,
    calorMedio: orden.length ? calorTotal / orden.length : 0,
    // El 10 % más caliente: el pico solo lo marca casi siempre el contorno de
    // una pieza recién perforada, que no se puede evitar
    calorP90: calores.length ? [...calores].sort((a, b) => a - b)[Math.floor(0.9 * (calores.length - 1))] : 0,
    pasadasSobreSueltas: pasadas,
    operaciones: orden.length,
    diagonal: diag,
  };
}

/**
 * Orden con estabilidad térmica.
 *
 * @param {Array} ops   de `operacionesDeCorte` (con `deps`, `tipo`, `bbox`,
 *                      `centro`, `path`)
 * @param {Object} opts { w, h, espesor, origen }
 */
export function ordenTermico(ops, opts = {}) {
  const w = opts.w || Math.max(...ops.map((o) => o.bbox.maxX), 1);
  const h = opts.h || Math.max(...ops.map((o) => o.bbox.maxY), 1);
  const diag = Math.hypot(w, h);
  const mapa = new MapaCalor(w, h, opts.espesor);
  const pendientes = new Map(ops.map((op) => [op.id, { ...op, largo: op.largo ?? pathLength(op.path), inicio: puntoDe(op) }]));
  const hechos = new Set();
  const sueltas = [];
  const salida = [];
  let cur = opts.origen || [0, 0];

  while (pendientes.size) {
    const listos = [];
    for (const op of pendientes.values()) if ([...op.deps].every((id) => hechos.has(id))) listos.push(op);
    // Un ciclo de dependencias no debería existir; si existe, no se traba
    const pool = listos.length ? listos : [pendientes.values().next().value];

    // Primer filtro, barato: recorrido + calor
    const gruesos = pool.map((op) => ({
      op,
      costo: Math.hypot(op.inicio[0] - cur[0], op.inicio[1] - cur[1]) + PESO_CALOR * mapa.leer(op.centro.x, op.centro.y),
    })).sort((a, b) => a.costo - b.costo || (a.op.id < b.op.id ? -1 : 1)).slice(0, CANDIDATOS_FINOS);
    // Fino: pasar por arriba de una pieza suelta
    let mejor = null;
    for (const g of gruesos) {
      const cruza = sueltas.some((c) => cruzaCaja(cur[0], cur[1], g.op.inicio[0], g.op.inicio[1], c));
      const costo = g.costo + (cruza ? PENALIDAD_SUELTA * diag : 0);
      if (!mejor || costo < mejor.costo) mejor = { op: g.op, costo };
    }
    const op = mejor.op;
    pendientes.delete(op.id);
    hechos.add(op.id);
    salida.push(op);
    mapa.cortar(op.centro.x, op.centro.y, op.largo);
    if (op.tipo === 'exterior') sueltas.push(achicar(op.bbox, 1));
    cur = op.inicio;
  }
  return salida;
}

/** Que un orden respete las dependencias y no repita ni pierda nada. */
export function ordenValido(ops, orden) {
  if (orden.length !== ops.length) return false;
  const vistos = new Set();
  for (const op of orden) {
    if (vistos.has(op.id)) return false;
    if ([...op.deps].some((id) => !vistos.has(id))) return false;
    vistos.add(op.id);
  }
  return true;
}
