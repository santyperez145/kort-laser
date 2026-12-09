/**
 * Entradas (lead-in): dónde perfora el láser y cómo llega al contorno.
 *
 * La perforación deja un cráter más ancho que la sangría. Si se perfora
 * SOBRE el contorno, ese cráter queda en el canto de la pieza; por eso se
 * perfora en el material que se descarta y se entra con un tramo corto.
 *
 *  - **Agujeros: entrada en arco tangente.** Una entrada recta llega en
 *    ángulo y deja una marca en el canto, que en un agujero chico (un pasante
 *    de bulón) se nota y se siente. El arco llega tangente.
 *  - **Contorno exterior: entrada recta desde afuera**, preferentemente en
 *    una esquina, donde la marca no se ve.
 *  - **Agujero más chico que la entrada**: se perfora en el centro y se dice;
 *    si ni siquiera el cráter entra, el agujero no sale redondo con láser.
 *
 * En una chapa anidada la entrada de un contorno exterior cae en la
 * separación entre piezas. Con piezas a 5 mm y una entrada de 4 mm cabe
 * justo; si la separación es menor que la entrada, la perforación cae
 * encima de la pieza vecina. `entradasDeChapa` busca para cada contorno un
 * lugar donde la entrada quede en el descarte y avisa los que no tienen.
 *
 * El largo es el de la máquina (`entradaMM`): el mismo que ya cobra el
 * cotizador por perforación, así esto no mueve ningún precio. Lo que se gana
 * es saber ANTES de cortar si las entradas tienen lugar.
 */
import { flattenPath, pathArea, partesDe, arc, line, arcSweep } from './geometry.js';

/** Radio del cráter de perforación: estimado (🟡), crece con el espesor. */
export const radioCrater = (espesor) => 0.5 + 0.2 * (Number(espesor) || 2);
const ENTRADA_MINIMA = 1; // mm: más corta, la perforación ya toca el canto

function distPuntoSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distPuntoPoly(px, py, pts) {
  let d = Infinity;
  for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distPuntoSeg(px, py, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
  return d;
}

function dentro(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Candidatos de inicio: esquinas y mitades de tramos, con tangente y normal al descarte. */
function candidatos(pts, descarteIzq) {
  const out = [];
  const n = pts.length - 1; // el último repite el primero
  const tang = (i) => {
    const a = pts[i], b = pts[(i + 1) % n];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, l];
  };
  // Normal hacia el descarte: a la izquierda del avance si `descarteIzq`
  const normal = ([tx, ty]) => (descarteIzq ? [-ty, tx] : [ty, -tx]);
  for (let i = 0; i < n; i++) {
    const [tx, ty, l] = tang(i);
    if (l < 0.5) continue;
    const a = pts[i];
    // Mitad del tramo
    out.push({ punto: [a[0] + tx * l / 2, a[1] + ty * l / 2], t: [tx, ty], n: normal([tx, ty]), esquina: false, tramo: l });
    // Esquina: entre el tramo anterior y éste, normal = bisectriz
    const [px, py] = tang((i - 1 + n) % n);
    const na = normal([px, py]), nb = normal([tx, ty]);
    const bx = na[0] + nb[0], by = na[1] + nb[1];
    const lb = Math.hypot(bx, by);
    const giro = px * ty - py * tx; // signo del quiebre
    // Una esquina "hacia el descarte" es la que se puede abordar desde afuera
    const convexa = descarteIzq ? giro < -0.2 : giro > 0.2;
    if (lb > 1e-6 && convexa) out.push({ punto: a, t: [tx, ty], n: [bx / lb, by / lb], esquina: true, tramo: l });
  }
  return out;
}

/**
 * Entrada de UN contorno.
 *
 * @param {Object} path
 * @param {Object} opts { interior, largo, espesor, obstaculos: [pts], limites: {w,h}, propios: [pts] }
 *   `obstaculos`: contornos ajenos (aplanados) que la entrada no puede tocar.
 * @returns {{ tipo: 'arco'|'recta'|'centro'|null, perforacion, inicio, largo, segs, aviso? }}
 */
export function entradaDeContorno(path, opts = {}) {
  const largo = Math.max(ENTRADA_MINIMA, Number(opts.largo) || 4);
  const crater = radioCrater(opts.espesor);
  const pts = flattenPath(path, 0.05);
  if (pts.length < 3) return { tipo: null, aviso: 'contorno sin geometría' };
  const ccw = pathArea(path) > 0;
  // El descarte de un agujero es su interior; el de un contorno exterior, afuera
  const descarteIzq = opts.interior ? ccw : !ccw;
  const obst = opts.obstaculos || [];
  const lim = opts.limites;

  const libre = (x, y, holgura) => {
    if (opts.interior) {
      if (!dentro(x, y, pts) || distPuntoPoly(x, y, pts) < holgura) return false;
    } else {
      if (dentro(x, y, pts)) return false;
      if (lim && (x < holgura || y < holgura || x > lim.w - holgura || y > lim.h - holgura)) return false;
    }
    for (const o of obst) if (dentro(x, y, o) || distPuntoPoly(x, y, o) < holgura) return false;
    return true;
  };

  /* En un arco el inicio va sobre el arco REAL, no sobre la cuerda del
     aplanado: la cuerda queda adentro y la entrada llegaría corrida. */
  const sobreArcos = [];
  for (const sg of path.segs || []) {
    if (sg.t !== 'A') continue;
    const sw = arcSweep(sg);
    for (const f of [0.5, 0.25, 0.75]) {
      const a = sg.a1 + sw * f;
      const t = [Math.sign(sw) * -Math.sin(a), Math.sign(sw) * Math.cos(a)];
      sobreArcos.push({
        punto: [sg.cx + sg.r * Math.cos(a), sg.cy + sg.r * Math.sin(a)], t,
        n: descarteIzq ? [-t[1], t[0]] : [t[1], -t[0]], esquina: false, tramo: Math.abs(sw) * sg.r,
      });
    }
  }
  const lista = [...sobreArcos, ...candidatos(pts, descarteIzq)]
    // Exterior: esquinas primero (la marca no se ve). Agujero: tramos largos
    // primero (lejos de las esquinas el arco entra tangente de verdad).
    .sort((a, b) => (opts.interior ? b.tramo - a.tramo : (b.esquina - a.esquina) || (b.tramo - a.tramo)));

  for (const L of [largo, largo * 0.66, largo * 0.4, ENTRADA_MINIMA]) {
    if (L < ENTRADA_MINIMA - 1e-9) continue;
    for (const c of lista) {
      const [sx, sy] = c.punto;
      if (opts.interior && !c.esquina) {
        // Cuarto de arco tangente: centro a r del contorno, hacia adentro
        const r = (2 * L) / Math.PI;
        const cx = sx + c.n[0] * r, cy = sy + c.n[1] * r;
        const px = cx - c.t[0] * r, py = cy - c.t[1] * r;
        // El arco entero tiene que quedar adentro del descarte
        let ok = libre(px, py, crater);
        for (let k = 1; ok && k < 4; k++) {
          const a = (k / 4) * (Math.PI / 2);
          const qx = cx - c.t[0] * r * Math.cos(a) - c.n[0] * r * Math.sin(a);
          const qy = cy - c.t[1] * r * Math.cos(a) - c.n[1] * r * Math.sin(a);
          ok = dentro(qx, qy, pts);
        }
        if (!ok) continue;
        const a1 = Math.atan2(py - cy, px - cx), a2 = Math.atan2(sy - cy, sx - cx);
        // Antihorario si el descarte queda a la izquierda del avance
        const giro = (c.t[0] * c.n[1] - c.t[1] * c.n[0]) > 0;
        return {
          tipo: 'arco', perforacion: [px, py], inicio: [sx, sy], largo: (Math.PI / 2) * r,
          segs: [arc(cx, cy, r, a1, a2, giro)],
          ...(L < largo - 1e-9 ? { aviso: `entrada acortada a ${L.toFixed(1)} mm` } : {}),
        };
      }
      if (!opts.interior) {
        const px = sx + c.n[0] * L, py = sy + c.n[1] * L;
        if (!libre(px, py, crater)) continue;
        // El tramo no puede cruzar otra pieza
        let cruza = false;
        for (let k = 1; !cruza && k < 4; k++) {
          const qx = sx + c.n[0] * L * (k / 4), qy = sy + c.n[1] * L * (k / 4);
          cruza = obst.some((o) => dentro(qx, qy, o));
        }
        if (cruza) continue;
        return {
          tipo: 'recta', perforacion: [px, py], inicio: [sx, sy], largo: L, segs: [line(px, py, sx, sy)],
          esquina: c.esquina,
          ...(L < largo - 1e-9 ? { aviso: `entrada acortada a ${L.toFixed(1)} mm: hay poco lugar entre piezas` } : {}),
        };
      }
    }
  }

  if (opts.interior) {
    // No entra un arco: se perfora en el centro del agujero
    let cx = 0, cy = 0;
    for (let i = 0; i < pts.length - 1; i++) { cx += pts[i][0]; cy += pts[i][1]; }
    cx /= pts.length - 1; cy /= pts.length - 1;
    const d = distPuntoPoly(cx, cy, pts);
    if (dentro(cx, cy, pts) && d >= crater) {
      return { tipo: 'centro', perforacion: [cx, cy], inicio: null, largo: d, segs: [],
        aviso: `agujero chico: se perfora en el centro, a ${d.toFixed(1)} mm del canto` };
    }
    return { tipo: null, aviso: `el agujero es más chico que el cráter de perforación (${(2 * crater).toFixed(1)} mm): no sale redondo con láser` };
  }
  return { tipo: null, aviso: 'no hay lugar para la entrada: la perforación caería sobre otra pieza' };
}

/** La entrada de cada contorno de una pieza suelta. */
export function entradasDePieza(shape, opts = {}) {
  const out = [];
  for (const parte of partesDe(shape)) {
    for (const h of parte.holes || []) out.push({ interior: true, ...entradaDeContorno(h, { ...opts, interior: true }) });
    out.push({ interior: false, ...entradaDeContorno(parte.outer, { ...opts, interior: false }) });
  }
  return out;
}

/**
 * Entradas de una chapa anidada: cada contorno exterior busca un lugar
 * donde su entrada no toque otra pieza ni salga de la chapa.
 *
 * @param {Array} piezasUbicadas  formas ya ubicadas en la chapa
 * @returns {{ entradas, sinLugar, acortadas, centro, avisos }}
 */
export function entradasDeChapa(piezasUbicadas, opts = {}) {
  const exteriores = piezasUbicadas.map((sh) => partesDe(sh).map((p) => {
    const pts = flattenPath(p.outer, 0.2);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    return { pts, caja: { minX, minY, maxX, maxY } };
  }));
  const alcance = (Number(opts.largo) || 4) + radioCrater(opts.espesor) + 1;
  const entradas = [];
  piezasUbicadas.forEach((sh, i) => {
    const partes = partesDe(sh);
    partes.forEach((parte, k) => {
      const propia = exteriores[i][k].caja;
      // Sólo los vecinos que pueden quedar al alcance de la entrada
      const obstaculos = [];
      exteriores.forEach((ps, j) => ps.forEach((e, kk) => {
        if (j === i && kk === k) return;
        const c = e.caja;
        if (c.minX > propia.maxX + alcance || c.maxX < propia.minX - alcance || c.minY > propia.maxY + alcance || c.maxY < propia.minY - alcance) return;
        obstaculos.push(e.pts);
      }));
      for (const h of parte.holes || []) entradas.push({ pieza: i, parte: k, interior: true, ...entradaDeContorno(h, { ...opts, interior: true }) });
      entradas.push({ pieza: i, parte: k, interior: false, ...entradaDeContorno(parte.outer, { ...opts, interior: false, obstaculos, limites: opts.limites }) });
    });
  });
  const sinLugar = entradas.filter((e) => !e.tipo).length;
  const acortadas = entradas.filter((e) => e.tipo && e.aviso && /acortada/.test(e.aviso)).length;
  const centro = entradas.filter((e) => e.tipo === 'centro').length;
  const avisos = [];
  if (sinLugar) avisos.push({ nivel: 'error', msg: `${sinLugar} contorno(s) sin lugar para la entrada: la perforación caería sobre otra pieza o sobre el canto.` });
  if (acortadas) avisos.push({ nivel: 'aviso', msg: `${acortadas} entrada(s) más cortas de lo configurado por falta de lugar.` });
  if (centro) avisos.push({ nivel: 'info', msg: `${centro} agujero(s) chicos se perforan en el centro.` });
  return { entradas, sinLugar, acortadas, centro, avisos };
}
