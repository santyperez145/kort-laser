/**
 * KORT - Edición manual del nesting
 *
 * El motor anida bien, pero quien está al lado de la máquina sabe cosas que
 * el motor no: que conviene juntar las piezas contra un borde para que quede
 * un retazo entero, que una pieza va mejor lejos de la zona donde la chapa
 * viene golpeada, que esas dos conviene cortarlas juntas. Este módulo deja
 * mover y girar piezas a mano SIN permitir lo que arruina una chapa:
 *
 * 1. **Ninguna pieza puede quedar a menos de la separación de otra.** El
 *    chequeo es con la geometría EXACTA (contorno y agujeros, aplanados fino),
 *    no con la caja: dos escuadras pueden encastrar y eso es justamente lo
 *    que alguien quiere hacer a mano. Una pieza puede ir adentro del agujero
 *    de otra, siempre que quede a la separación del borde del agujero.
 * 2. **Ninguna pieza puede salir del margen de la chapa.**
 * 3. **Mover no cambia el precio.** El layout manual tiene que usar las mismas
 *    chapas o menos que el automático; si el automático mejora (otra calidad,
 *    otra cantidad), el manual se descarta y el ítem lo dice. Un anidado a
 *    mano no puede convertirse en una chapa extra que nadie cobró.
 *
 * El layout editado se guarda en el ítem (`item.nestingManual`) y se vuelve a
 * VALIDAR entero cada vez que se cotiza: si cambió la pieza, la cantidad, la
 * chapa o la separación, deja de valer solo. Nunca se "arregla" moviendo
 * piezas de oficio: o vale tal cual, o se vuelve al automático y se avisa.
 */

import { partesDe, flattenPath, firmaShape } from './geometry.js';
import { ubicarEnChapa } from './dxf-write.js';
import { giroPermitido } from './laminado.js';

/** Tolerancia para no rechazar por redondeo un layout que el motor armó. */
export const TOLERANCIA_MM = 0.05;

/** Aplanado fino: con 0,2 mm un arco no "come" separación que no existe. */
const TOL_APLANADO = 0.2;

const nz = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);

/* ------------------------------------------------------------------ */
/* Geometría de una pieza ya colocada                                  */
/* ------------------------------------------------------------------ */

/**
 * Contornos exteriores y agujeros de una pieza colocada, en coordenadas de
 * chapa. Si no hay forma (layout sin shapes), va por su caja: del lado seguro.
 */
export function huella(p, shape) {
  if (shape) {
    const u = ubicarEnChapa(shape, p);
    const partes = partesDe(u).map((q) => ({
      outer: flattenPath(q.outer, TOL_APLANADO),
      holes: (q.holes || []).map((h) => flattenPath(h, TOL_APLANADO)),
    }));
    return conCaja(partes);
  }
  const rot90 = p.rot === 90 || p.rot === 270 || p.rot === true;
  const w = rot90 ? p.h : p.w;
  const h = rot90 ? p.w : p.h;
  return conCaja([{ outer: [[p.x, p.y], [p.x + w, p.y], [p.x + w, p.y + h], [p.x, p.y + h]], holes: [] }]);
}

function conCaja(partes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const q of partes) {
    for (const [x, y] of q.outer) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  return { partes, caja: { minX, minY, maxX, maxY } };
}

/* ------------------------------------------------------------------ */
/* Distancias                                                          */
/* ------------------------------------------------------------------ */

function distPuntoSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function orient(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function seCruzan(a, b, c, d) {
  const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
  const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
  const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
  const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function distSegSeg(a, b, c, d) {
  if (seCruzan(a, b, c, d)) return 0;
  return Math.min(
    distPuntoSeg(a[0], a[1], c[0], c[1], d[0], d[1]),
    distPuntoSeg(b[0], b[1], c[0], c[1], d[0], d[1]),
    distPuntoSeg(c[0], c[1], a[0], a[1], b[0], b[1]),
    distPuntoSeg(d[0], d[1], a[0], a[1], b[0], b[1])
  );
}

/** Distancia mínima entre dos polilíneas cerradas, con corte temprano. */
function distPoligonos(P, Q, corte = Infinity) {
  let min = Infinity;
  for (let i = 0; i < P.length; i++) {
    const a = P[i];
    const b = P[(i + 1) % P.length];
    const sMinX = Math.min(a[0], b[0]) - corte, sMaxX = Math.max(a[0], b[0]) + corte;
    const sMinY = Math.min(a[1], b[1]) - corte, sMaxY = Math.max(a[1], b[1]) + corte;
    for (let j = 0; j < Q.length; j++) {
      const c = Q[j];
      const d = Q[(j + 1) % Q.length];
      // Descarte rápido por caja: la mayoría de los pares está lejos
      if (Math.max(c[0], d[0]) < sMinX || Math.min(c[0], d[0]) > sMaxX) continue;
      if (Math.max(c[1], d[1]) < sMinY || Math.min(c[1], d[1]) > sMaxY) continue;
      const dd = distSegSeg(a, b, c, d);
      if (dd < min) {
        min = dd;
        if (min === 0) return 0;
      }
    }
  }
  return min;
}

function dentro(px, py, poly) {
  let d = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi) d = !d;
  }
  return d;
}

/**
 * ¿Choca la parte `a` con la parte `b`, considerando la separación?
 *
 * Tres casos: separadas (alcanza con la distancia entre contornos), una
 * adentro de un AGUJERO de la otra (vale si queda a la separación del borde
 * del agujero) o una adentro del material de la otra (choque).
 */
function choquePartes(a, b, sep) {
  const tol = sep - TOLERANCIA_MM;
  if (distPoligonos(a.outer, b.outer, sep) < tol) return true;
  const [ax, ay] = a.outer[0];
  const [bx, by] = b.outer[0];
  for (const [inner, host] of [[a, b], [b, a]]) {
    const [px, py] = inner === a ? [ax, ay] : [bx, by];
    if (!dentro(px, py, host.outer)) continue;
    // Está adentro del contorno del otro: sólo vale si cae en un agujero
    const agujero = host.holes.find((h) => dentro(px, py, h));
    if (!agujero) return true;
    if (distPoligonos(inner.outer, agujero, sep) < tol) return true;
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Validación                                                          */
/* ------------------------------------------------------------------ */

/**
 * Problemas de UNA pieza contra la chapa y contra las demás.
 *
 * @param {Object} chapa       un elemento de `nesting.layout`
 * @param {number} i           índice de la pieza en `chapa.piezas`
 * @param {Object} shapesById  id del layout -> forma original
 * @param {Object} opts        { separacion, margen, huellas }
 */
export function problemasDePieza(chapa, i, shapesById = {}, opts = {}) {
  const sep = nz(opts.separacion, 5);
  const margen = nz(opts.margen, 10);
  const huellas = opts.huellas || [];
  const hDe = (k) => huellas[k] || (huellas[k] = huella(chapa.piezas[k], shapesById[chapa.piezas[k].id]));
  const yo = hDe(i);
  const out = [];

  const c = yo.caja;
  if (c.minX < margen - TOLERANCIA_MM || c.minY < margen - TOLERANCIA_MM ||
      c.maxX > chapa.w - margen + TOLERANCIA_MM || c.maxY > chapa.h - margen + TOLERANCIA_MM) {
    out.push({ tipo: 'borde', msg: `sale del margen de ${margen} mm de la chapa` });
  }
  // Sentido de laminado: girarla a mano no puede atravesar el grano
  const giros = opts.giros?.[chapa.piezas[i].id];
  if (!giroPermitido(chapa.piezas[i].rot, giros)) {
    out.push({ tipo: 'laminado', msg: `quedaría girada contra el sentido de laminado (sólo admite ${giros.join('° / ')}°)` });
  }

  for (let k = 0; k < chapa.piezas.length; k++) {
    if (k === i) continue;
    const otro = hDe(k);
    const o = otro.caja;
    // Cajas a más de la separación: no hay nada que mirar
    if (o.minX - c.maxX >= sep || c.minX - o.maxX >= sep || o.minY - c.maxY >= sep || c.minY - o.maxY >= sep) continue;
    const choca = yo.partes.some((a) => otro.partes.some((b) => choquePartes(a, b, sep)));
    if (choca) out.push({ tipo: 'choque', con: k, msg: `queda a menos de ${sep} mm de otra pieza` });
  }
  return out;
}

/** Todos los problemas de una chapa. Se usa para revalidar lo guardado. */
export function validarChapa(chapa, shapesById = {}, opts = {}) {
  const huellas = [];
  const out = [];
  for (let i = 0; i < (chapa?.piezas || []).length; i++) {
    for (const p of problemasDePieza(chapa, i, shapesById, { ...opts, huellas })) {
      // Cada choque aparece desde las dos piezas: se cuenta una vez
      if (p.tipo === 'choque' && p.con < i) continue;
      out.push({ ...p, pieza: i });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Movimientos                                                         */
/* ------------------------------------------------------------------ */

const copiarChapa = (ch) => ({ ...ch, piezas: ch.piezas.map((p) => ({ ...p, poly: p.poly ? p.poly.map((q) => [...q]) : p.poly })) });

/** Pieza desplazada `dx, dy` mm. No valida: para eso está `intentar`. */
export function moverPieza(chapa, i, dx, dy) {
  const out = copiarChapa(chapa);
  const p = out.piezas[i];
  p.x = nz(p.x) + dx;
  p.y = nz(p.y) + dy;
  if (p.poly) p.poly = p.poly.map(([x, y]) => [x + dx, y + dy]);
  return out;
}

/**
 * Pieza girada 90° en sentido antihorario, alrededor del centro de su caja.
 *
 * Con contorno, se gira `poly` como cuerpo rígido y se suma 90 a `rot`: así
 * `colocacionDePieza()` sigue deduciendo la traslación del primer punto y el
 * DXF sale donde se ve. Sin contorno, la caja cambia de lado y se mantiene
 * el centro.
 */
export function girarPieza(chapa, i, shapesById = {}) {
  const out = copiarChapa(chapa);
  const p = out.piezas[i];
  const { caja } = huella(p, shapesById[p.id]);
  const cx = (caja.minX + caja.maxX) / 2;
  const cy = (caja.minY + caja.maxY) / 2;
  const rotAntes = p.rot === true ? 90 : nz(Number(p.rot), 0);
  p.rot = (rotAntes + 90) % 360;
  if (p.poly) {
    p.poly = p.poly.map(([x, y]) => [cx - (y - cy), cy + (x - cx)]);
    // `x, y` del motor de forma real son la esquina del perfil: se recalculan
    // como la esquina de la caja nueva para que el resto los lea coherentes.
    p.x = Math.min(...p.poly.map((q) => q[0]));
    p.y = Math.min(...p.poly.map((q) => q[1]));
  } else {
    const anchoNuevo = caja.maxY - caja.minY;
    const altoNuevo = caja.maxX - caja.minX;
    p.x = cx - anchoNuevo / 2;
    p.y = cy - altoNuevo / 2;
  }
  return out;
}

/**
 * Aplica un cambio y lo acepta sólo si la pieza tocada queda sana.
 *
 * @returns {{ ok: boolean, chapa: Object, problemas: Array }}
 *   si no es ok, `chapa` es la de ANTES: nunca se devuelve un layout roto.
 */
export function intentar(chapa, i, cambio, shapesById = {}, opts = {}) {
  if (chapa.piezas[i]?.bloqueada) {
    return { ok: false, chapa, problemas: [{ tipo: 'bloqueada', msg: 'la pieza está bloqueada' }] };
  }
  const nueva = cambio(chapa);
  const problemas = problemasDePieza(nueva, i, shapesById, opts);
  if (problemas.length) return { ok: false, chapa, problemas };
  return { ok: true, chapa: recalcularAltura(nueva, shapesById), problemas: [] };
}

/** Bloquear / desbloquear: una pieza bloqueada no se mueve por error. */
export function alternarBloqueo(chapa, i) {
  const out = copiarChapa(chapa);
  out.piezas[i].bloqueada = !out.piezas[i].bloqueada;
  return out;
}

/**
 * Hasta dónde llega la pieza más alta. De este número sale la franja de
 * retazo que la OT da de alta sola (`retazoSeguroDePrograma`), así que tiene
 * que seguir a las piezas cuando se mueven: juntarlas abajo es justamente lo
 * que agranda el retazo.
 */
export function recalcularAltura(chapa, shapesById = {}) {
  let alto = 0;
  for (const p of chapa.piezas) alto = Math.max(alto, huella(p, shapesById[p.id]).caja.maxY);
  return { ...chapa, alturaOcupada: alto };
}

/* ------------------------------------------------------------------ */
/* Guardar y revalidar                                                 */
/* ------------------------------------------------------------------ */

/**
 * Las piezas de un programa: `[{ id, shape, cantidad }]`. Un ítem solo es un
 * programa de un miembro con id `p`; un grupo del presupuesto usa los ids del
 * layout (`i0`, `i3`...), que salen del índice del ítem.
 */
function miembrosDe(ctx) {
  return ctx.miembros || [{ id: 'p', shape: ctx.shape, cantidad: ctx.cantidad }];
}

/**
 * Lo que tiene que seguir igual para que un layout manual valga. Si cambia
 * cualquiera de estas cosas —una pieza, una cantidad, qué ítem está en qué
 * posición, la chapa, la separación o el margen— las posiciones guardadas ya
 * no dicen nada.
 */
export function claveManual(ctx) {
  const miembros = miembrosDe(ctx)
    .map((m) => `${m.id}:${firmaShape(m.shape)}:${Math.round(nz(m.cantidad, 1))}`)
    .join(';');
  return [miembros, `${ctx.chapa?.w}x${ctx.chapa?.h}`, nz(ctx.separacion), nz(ctx.margen)].join('|');
}

/**
 * ¿Se puede usar el layout manual guardado en lugar del automático?
 *
 * @param {Object} manual    { clave, layout }
 * @param {Object} auto      el `nest()` automático del mismo programa
 * @param {Object} contexto  { shape, cantidad } o { miembros }, más
 *                           { chapa, separacion, margen }
 * @returns {{ usar: boolean, layout?: Array, motivo?: string }}
 */
export function revisarManual(manual, auto, contexto) {
  if (!manual?.layout?.length) return { usar: false, motivo: null };
  if (manual.clave !== claveManual(contexto)) {
    return { usar: false, motivo: 'cambió una pieza, una cantidad, la chapa o la separación' };
  }
  const miembros = miembrosDe(contexto);
  const formas = Object.fromEntries(miembros.map((m) => [m.id, m.shape]));
  const cuenta = {};
  for (const ch of manual.layout) for (const p of ch.piezas || []) cuenta[p.id] = (cuenta[p.id] || 0) + 1;
  for (const m of miembros) {
    if ((cuenta[m.id] || 0) !== Math.round(nz(m.cantidad, 1))) {
      return { usar: false, motivo: 'no tiene todas las piezas pedidas' };
    }
  }
  if (Object.keys(cuenta).some((id) => !formas[id])) return { usar: false, motivo: 'tiene piezas que ya no están en el presupuesto' };
  if (auto?.cantidadChapas && manual.layout.length > auto.cantidadChapas) {
    return { usar: false, motivo: `el anidado automático ahora usa ${auto.cantidadChapas} chapa(s), menos que el manual` };
  }
  for (const ch of manual.layout) {
    if (ch.w !== contexto.chapa.w || ch.h !== contexto.chapa.h) return { usar: false, motivo: 'cambió la medida de la chapa' };
    const mal = validarChapa(ch, formas, contexto);
    if (mal.length) return { usar: false, motivo: `una pieza ${mal[0].msg}` };
  }
  return { usar: true, layout: manual.layout };
}
