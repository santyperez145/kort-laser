/**
 * Simulación del recorrido de corte de UNA chapa anidada.
 *
 * El cotizador cobra el tiempo de cada pieza por separado (cutting.js). Acá
 * se mira la chapa como la corta la máquina: en el orden que se escribe en
 * el DXF (`ordenTermico`), con la entrada que tiene lugar en el descarte
 * (`entradasDeChapa`) y separando cada movimiento por lo que es:
 *
 *  - **rápido**: cabezal arriba, haz apagado, sin gas. Perfil trapezoidal con
 *    la aceleración del pórtico: un rápido de 10 mm no llega nunca a 80 m/min.
 *  - **perforación**: el cabezal quieto, el haz atravesando la chapa.
 *  - **entrada**: del agujero de perforación al contorno, a velocidad reducida.
 *  - **corte**: el contorno, con el mismo planificador de esquinas y arcos
 *    que usa el cotizador (`simularContorno`). Mismo modelo, no otro número.
 *
 * Y marca dónde puede salir mal, que es lo que no se ve en un precio:
 *
 *  - **Vuelco**: una pieza ya liberada que no alcanza a apoyar en dos
 *    listones de la mesa puede caer o quedar inclinada con una punta arriba.
 *  - **Choque**: un rápido POSTERIOR que pasa por encima de una pieza con
 *    riesgo de vuelco. Ahí la boquilla engancha la punta levantada — es el
 *    choque típico de una fibra, y el que rompe la cerámica o el sensor.
 *    Un rápido sobre una pieza grande y bien apoyada se cuenta aparte, como
 *    pasada, porque casi nunca termina en choque.
 *
 * ⚠️ El paso de listones es un dato de la mesa y NO se conoce todavía (🟡):
 * por defecto 100 mm, que es lo habitual en una 3015 de fibra. Tampoco se
 * sabe dónde cae el primer listón respecto de la chapa, así que la cuenta es
 * conservadora: se mira el lado de la pieza, no su posición.
 *
 * Esto NO toca el precio. Es la vista de producción de lo que ya se cotizó;
 * si el total simulado se aleja mucho del cotizado, se dice, pero no se
 * corrige en silencio ninguno de los dos (para eso está la calibración contra
 * el tiempo real de las órdenes).
 */
import { segStart, pathLength, flattenPath, partesDe, pathBBox } from './geometry.js';
import { simularContorno, DEFAULT_MACHINE } from './cutting.js';
import { cuttingSpeed, pierceTime, gasRecomendado } from './materials.js';
import { operacionesDeCorte, ubicarEnChapa } from './dxf-write.js';
import { ordenTermico } from './orden-corte.js';
import { entradasDeChapa } from './entradas.js';

const G = 9806.65; // mm/s²

/** Paso entre listones de la mesa (mm). 🟡 Estimado: medirlo en la máquina. */
export const PASO_LISTONES_DEFAULT = 100;

/** Tiempo de un rápido que arranca y termina quieto (perfil trapezoidal). */
export function tiempoRapido(dist, vMax, accel) {
  if (!(dist > 0)) return 0;
  const dAcel = (vMax * vMax) / accel; // acelerar + frenar
  if (dist >= dAcel) return 2 * (vMax / accel) + (dist - dAcel) / vMax;
  return 2 * Math.sqrt(dist / accel);
}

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

const achicar = (b, mm) => ({ minX: b.minX + mm, minY: b.minY + mm, maxX: b.maxX - mm, maxY: b.maxY - mm });

/**
 * Cómo apoya una pieza liberada sobre los listones, por su caja.
 *  - 'caida': entra entera entre dos listones.
 *  - 'vuelco': el lado corto no llega a dos listones; según dónde caiga, apoya
 *    en uno solo y se inclina.
 *  - null: apoya en dos o más en cualquier posición.
 */
export function riesgoApoyo(bbox, pasoListones = PASO_LISTONES_DEFAULT) {
  const w = bbox.maxX - bbox.minX, h = bbox.maxY - bbox.minY;
  const corto = Math.min(w, h), largo = Math.max(w, h);
  if (largo < pasoListones) return 'caida';
  if (corto < pasoListones) return 'vuelco';
  return null;
}

/** El contorno aplanado arrancando en el punto más cercano a `inicio`. */
function puntosDesde(path, inicio) {
  const pts = flattenPath(path, 0.2);
  if (pts.length < 2) return pts;
  const cerrado = path.closed !== false;
  const base = cerrado && pts.length > 2 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 1e-6 ? pts.slice(0, -1) : pts;
  if (!inicio || !cerrado) return pts;
  let k = 0, d = Infinity;
  base.forEach((p, i) => {
    const di = Math.hypot(p[0] - inicio[0], p[1] - inicio[1]);
    if (di < d) { d = di; k = i; }
  });
  const rot = [...base.slice(k), ...base.slice(0, k)];
  rot.push(rot[0]);
  return rot;
}

/**
 * Simula una chapa.
 *
 * @param {Object} chapaLayout  un elemento de `nesting.layout`
 * @param {Object} shapesById   { [id]: shape }
 * @param {Object} opts { material, espesor, gas, maquina, pasoListones,
 *                        microUniones: Set|Array de ids con micro-uniones, origen }
 * @returns {{ eventos, totales, riesgos, avisos }} o `{ error }`
 */
export function simularChapa(chapaLayout, shapesById, opts = {}) {
  const maquina = { ...DEFAULT_MACHINE, ...(opts.maquina || {}) };
  const espesor = Number(opts.espesor) || 2;
  const material = opts.material;
  if (!material) return { error: 'falta el material' };
  const gas = opts.gas || gasRecomendado(material, espesor);
  const vTabla = cuttingSpeed(material, espesor, maquina.potenciaKW, gas);
  // Invariante 1: sin velocidad de tabla no se inventa una
  if (!vTabla) return { error: `${material.nombre} de ${espesor} mm no se corta con ${gas} a ${maquina.potenciaKW} kW` };

  const vCorte = vTabla / 60;
  const accel = (maquina.aceleracion || 1) * G;
  const delta = maquina.desviacionUnion || 0.08;
  const vRapida = (maquina.velocidadRapida || 80000) / 60;
  const vEntrada = vCorte * (maquina.factorEntrada || 0.6);
  const tPerforar = pierceTime(material, espesor, maquina.potenciaKW, gas);
  const paso = [opts.pasoListones, maquina.pasoListones].map(Number).find((v) => v > 0) || PASO_LISTONES_DEFAULT;
  const conUniones = new Set(opts.microUniones || []);

  const piezas = [];
  for (const p of chapaLayout.piezas || []) {
    const base = shapesById[p.id];
    if (base) piezas.push({ id: p.id, shape: ubicarEnChapa(base, p) });
  }
  if (!piezas.length) return { error: 'la chapa no tiene piezas con geometría' };

  const lista = piezas.map((x) => ({ shape: x.shape, dx: 0, dy: 0 }));
  const ops = operacionesDeCorte(lista);
  const dims = { w: chapaLayout.w, h: chapaLayout.h, espesor };
  const orden = ordenTermico(ops, dims);

  /* `entradasDeChapa` recorre las piezas igual que `operacionesDeCorte`
     (parte por parte, agujeros y después contorno), así que el índice de una
     es el de la otra. Si algún día dejan de coincidir, se simula sin
     entradas antes que asignarle a un contorno la entrada de otro. */
  const ent = entradasDeChapa(piezas.map((x) => x.shape), { largo: maquina.entradaMM, espesor, limites: { w: chapaLayout.w, h: chapaLayout.h } });
  const coinciden = ent.entradas.length === ops.length && ent.entradas.every((e, i) => e.pieza === ops[i].piezaIndex && e.parte === ops[i].parteIndex && e.interior === (ops[i].tipo === 'interior'));
  const entradaDe = new Map(coinciden ? ops.map((op, i) => [op.id, ent.entradas[i]]) : []);

  const eventos = [];
  const tot = { rapido: 0, perforacion: 0, entrada: 0, corte: 0, distanciaRapida: 0, largoCorte: 0, largoEntradas: 0, perforaciones: 0 };
  const liberadas = []; // { caja, pieza, riesgo }
  const riesgos = [];
  const marcadas = new Set();
  let pasadas = 0;
  let t = 0;
  let cur = opts.origen || [0, 0];

  const agregar = (ev) => { eventos.push({ ...ev, t0: t, t1: t + ev.dur }); t += ev.dur; };

  for (const op of orden) {
    const e = entradaDe.get(op.id);
    const inicioContorno = e?.inicio || segStart(op.path.segs[0]);
    const perforacion = e?.perforacion || inicioContorno;

    // Rápido hasta la perforación: ¿pasa por arriba de algo ya suelto?
    const dist = Math.hypot(perforacion[0] - cur[0], perforacion[1] - cur[1]);
    if (dist > 1e-6) {
      const dur = tiempoRapido(dist, vRapida, accel);
      const sobre = liberadas.filter((l) => cruzaCaja(cur[0], cur[1], perforacion[0], perforacion[1], l.caja));
      const choque = sobre.filter((l) => l.riesgo && !l.sujeta);
      if (sobre.length) pasadas++;
      for (const l of choque) {
        const clave = `${l.pieza}:${l.parte}`;
        if (marcadas.has(clave)) continue;
        marcadas.add(clave);
        riesgos.push({
          tipo: 'choque', nivel: 'error', pieza: l.pieza, parte: l.parte, caja: l.caja,
          punto: [(l.caja.minX + l.caja.maxX) / 2, (l.caja.minY + l.caja.maxY) / 2],
          msg: `Un rápido pasa sobre una pieza que puede quedar ${l.riesgo === 'caida' ? 'caída o trabada' : 'inclinada'} entre listones: riesgo de choque del cabezal.`,
        });
      }
      agregar({ tipo: 'rapido', dur, desde: cur, hasta: perforacion, opId: op.id, sobreSuelta: sobre.length > 0, choque: choque.length > 0 });
      tot.rapido += dur;
      tot.distanciaRapida += dist;
    }

    agregar({ tipo: 'perforacion', dur: tPerforar, punto: perforacion, opId: op.id });
    tot.perforacion += tPerforar;
    tot.perforaciones++;

    if (e?.segs?.length) {
      const largo = e.segs.reduce((s, sg) => s + pathLength({ closed: false, segs: [sg] }), 0);
      const dur = largo / Math.max(vEntrada, 1e-6);
      const pts = flattenPath({ closed: false, segs: e.segs }, 0.2);
      agregar({ tipo: 'entrada', dur, pts, opId: op.id });
      tot.entrada += dur;
      tot.largoEntradas += largo;
    }

    const sim = simularContorno(op.path, { vMax: vCorte, accel, delta });
    const pts = puntosDesde(op.path, inicioContorno);
    agregar({ tipo: 'corte', dur: sim.tiempo, pts, opId: op.id, interior: op.tipo === 'interior', pieza: op.piezaIndex });
    tot.corte += sim.tiempo;
    tot.largoCorte += sim.longitud;
    cur = pts.at(-1) || inicioContorno;

    if (op.tipo === 'exterior') {
      const caja = pathBBox(op.path);
      const riesgo = riesgoApoyo(caja, paso);
      const sujeta = conUniones.has(piezas[op.piezaIndex].id);
      liberadas.push({ caja: achicar(caja, 1), pieza: op.piezaIndex, parte: op.parteIndex, riesgo, sujeta });
      if (riesgo && !sujeta) {
        riesgos.push({
          tipo: riesgo, nivel: 'aviso', pieza: op.piezaIndex, parte: op.parteIndex, caja,
          punto: [(caja.minX + caja.maxX) / 2, (caja.minY + caja.maxY) / 2],
          msg: riesgo === 'caida'
            ? `Pieza más chica que el paso de listones (${paso} mm): se cae entre listones.`
            : `El lado corto no llega a dos listones (${paso} mm): puede quedar inclinada.`,
        });
      }
    }
  }

  const haz = tot.perforacion + tot.entrada + tot.corte;
  const totales = {
    ...tot,
    haz, // segundos con el haz encendido: lo que consume gas
    total: t,
    conEficiencia: t / (maquina.eficiencia || 1),
    pasadasSobreSueltas: pasadas,
    velocidadTabla: vTabla,
    gas,
  };

  const avisos = [...ent.avisos];
  const nChoque = riesgos.filter((r) => r.tipo === 'choque').length;
  const nApoyo = riesgos.filter((r) => r.tipo !== 'choque').length;
  if (nChoque) avisos.push({ nivel: 'error', msg: `${nChoque} pieza(s) con riesgo de choque: un rápido posterior pasa sobre ellas. Usá micro-uniones o cortalas al final de su zona.` });
  if (nApoyo) avisos.push({ nivel: 'aviso', msg: `${nApoyo} pieza(s) no apoyan en dos listones (paso ${paso} mm, estimado): pueden caer o inclinarse.` });
  if (!coinciden) avisos.push({ nivel: 'info', msg: 'Simulado sin entradas: no se pudo asociar cada entrada con su contorno.' });

  return { eventos, totales, riesgos, avisos, pasoListones: paso, piezas: piezas.length };
}

/**
 * Dónde está el cabezal en el segundo `t`, y qué está haciendo. Dentro de un
 * corte se interpola por largo recorrido: la velocidad real cambia en cada
 * esquina, pero para mirar el recorrido alcanza y no se usa para ningún número.
 */
export function posicionEn(sim, t) {
  const ev = sim.eventos;
  if (!ev.length) return null;
  if (t <= 0) return { punto: ev[0].desde || ev[0].punto || ev[0].pts?.[0], tipo: ev[0].tipo, indice: 0 };
  let lo = 0, hi = ev.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (ev[m].t1 < t) lo = m + 1; else hi = m;
  }
  const e = ev[lo];
  const f = e.dur > 0 ? Math.min(1, Math.max(0, (t - e.t0) / e.dur)) : 1;
  return { punto: puntoEnEvento(e, f), tipo: e.tipo, indice: lo, fraccion: f };
}

/** Punto a la fracción `f` (0..1) de un evento. */
export function puntoEnEvento(e, f) {
  if (e.tipo === 'perforacion') return e.punto;
  if (e.tipo === 'rapido') return [e.desde[0] + (e.hasta[0] - e.desde[0]) * f, e.desde[1] + (e.hasta[1] - e.desde[1]) * f];
  return puntoEnPolilinea(e.pts, f);
}

/** Tramo de polilínea hasta la fracción `f` del largo (para dibujar a medias). */
export function polilineaHasta(pts, f) {
  if (!pts?.length || f >= 1) return pts || [];
  const largos = [0];
  for (let i = 1; i < pts.length; i++) largos.push(largos[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const meta = largos.at(-1) * Math.max(0, f);
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (largos[i] <= meta) { out.push(pts[i]); continue; }
    const l = largos[i] - largos[i - 1];
    const k = l > 0 ? (meta - largos[i - 1]) / l : 0;
    out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k]);
    break;
  }
  return out;
}

function puntoEnPolilinea(pts, f) {
  const parcial = polilineaHasta(pts, f);
  return parcial.at(-1) || pts?.[0] || [0, 0];
}

/** Las piezas que la simulación ubicó, para dibujarlas igual que la máquina. */
export function piezasDeChapa(chapaLayout, shapesById) {
  return (chapaLayout.piezas || [])
    .filter((p) => shapesById[p.id])
    .map((p) => {
      const sh = ubicarEnChapa(shapesById[p.id], p);
      return partesDe(sh).flatMap((parte) => [flattenPath(parte.outer, 0.3), ...(parte.holes || []).map((h) => flattenPath(h, 0.3))]);
    });
}
