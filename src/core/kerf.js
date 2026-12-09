/**
 * Compensación de sangría (kerf).
 *
 * El haz se lleva un ancho de material —la sangría— y el cabezal recorre el
 * CENTRO de ese ancho. Si recorre el contorno tal como está dibujado, la
 * pieza sale media sangría más chica de cada lado y los agujeros media
 * sangría más grandes. En 3 mm con N₂ son ~0,15 mm por lado: un encastre de
 * 3,00 que sale 3,30 ya no aprieta.
 *
 * Hay dos lugares donde se compensa, y **sólo puede ser uno**:
 *
 *  - **En el CAM o el control** (G41/G42). Es lo habitual en las fibras que
 *    se venden acá: CypCut y FSCUT lo hacen con el valor que carga el
 *    operario. Por eso el DXF sale SIN compensar por defecto y lleva escrito
 *    el valor a cargar.
 *  - **En el DXF**, cuando el CAM no compensa. Se activa en Máquinas, a
 *    propósito, y el DXF lo dice en el título. Compensar en los dos lados
 *    deja la pieza una sangría entera más grande sin un solo aviso.
 *
 * La geometría se desplaza hacia el DESCARTE: el contorno exterior hacia
 * afuera y los agujeros hacia adentro. Las esquinas convexas salen redondas
 * con radio media sangría (es lo que hace el haz, que es redondo) y las
 * cóncavas se recortan en la intersección. Los arcos siguen siendo arcos:
 * nunca se aplana nada para compensarlo (invariante 4).
 *
 * Lo que no se puede compensar se dice y se bloquea, no se "acomoda": un
 * agujero o un radio interior más chico que media sangría no sale con láser.
 */
import { arcSweep, segStart, segEnd, pathArea, partesDe } from './geometry.js';
import { sangria } from './optica.js';
import { aplicarMicroUniones } from './micro-uniones.js';

const EPS = 1e-9;
const TOL_TANGENTE = 1e-4; // rad: uniones que ya son continuas

const n = (v) => (typeof v === 'number' && isFinite(v) ? v : Number(v));

/* ------------------------------------------------------------------ */
/* Qué sangría usar                                                    */
/* ------------------------------------------------------------------ */

/**
 * La sangría para un material, espesor y gas, con de dónde salió.
 *
 * Orden: la MEDIDA para ese material y gas (exacta o interpolada entre dos
 * espesores medidos) > una medida general de la máquina > la estimada por la
 * óptica. Fuera del rango medido no se extrapola: se cae a la siguiente.
 *
 * `maquina.optica.sangrias`: [{ materialId, gas, espesor, mm, fecha? }]
 */
export function sangriaPara(maquina = {}, { materialId, espesor, gas = 'N2' } = {}) {
  const t = n(espesor);
  const tabla = (maquina.optica?.sangrias || [])
    .filter((s) => s && s.materialId === materialId && s.gas === gas && n(s.mm) > 0 && n(s.espesor) > 0)
    .sort((a, b) => a.espesor - b.espesor);
  const exacta = tabla.find((s) => Math.abs(s.espesor - t) < 1e-6);
  if (exacta) return { mm: n(exacta.mm), origen: 'medida', fecha: exacta.fecha || null };
  for (let i = 0; i < tabla.length - 1; i++) {
    const a = tabla[i], b = tabla[i + 1];
    if (t > a.espesor && t < b.espesor) {
      const f = (t - a.espesor) / (b.espesor - a.espesor);
      return { mm: Math.round((n(a.mm) + f * (n(b.mm) - n(a.mm))) * 1000) / 1000, origen: 'interpolada', entre: [a.espesor, b.espesor] };
    }
  }
  const s = sangria(maquina, t, gas);
  return s.origen === 'medida' ? { ...s, origen: 'medida general' } : s;
}

/**
 * La sangría a partir de un cuadrado de prueba: se corta un cuadrado de lado
 * nominal L con un agujero cuadrado también de lado L adentro de otra pieza,
 * SIN compensación, y se miden los dos. La pieza sale L − k y el agujero
 * L + k, así que k = (agujero − pieza) / 2. Con las dos medidas se cancela
 * el error de escala de la máquina, que con una sola quedaría adentro de k.
 */
export function medirSangria({ nominal, pieza, agujero } = {}) {
  const L = n(nominal), p = n(pieza), a = n(agujero);
  if (!(L > 0)) return { error: 'falta la medida nominal' };
  let k = null, metodo = null;
  if (p > 0 && a > 0) { k = (a - p) / 2; metodo = 'pieza y agujero'; }
  else if (p > 0) { k = L - p; metodo = 'sólo la pieza (incluye el error de escala)'; }
  else if (a > 0) { k = a - L; metodo = 'sólo el agujero (incluye el error de escala)'; }
  else return { error: 'falta medir la pieza o el agujero' };
  if (!(k > 0) || k > 1.5) return { error: `da ${k.toFixed(3)} mm: revisá las medidas (una sangría de fibra está entre 0,05 y 1 mm)` };
  const escala = p > 0 && a > 0 ? (p + a) / 2 / L : null;
  return { mm: Math.round(k * 1000) / 1000, metodo, escala };
}

/* ------------------------------------------------------------------ */
/* Desplazamiento de contornos con rectas y arcos                      */
/* ------------------------------------------------------------------ */

function tangenteIni(s) {
  if (s.t === 'L') { const l = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1; return [(s.x2 - s.x1) / l, (s.y2 - s.y1) / l]; }
  const sg = Math.sign(arcSweep(s));
  return [-Math.sin(s.a1) * sg, Math.cos(s.a1) * sg];
}
function tangenteFin(s) {
  if (s.t === 'L') return tangenteIni(s);
  const sg = Math.sign(arcSweep(s));
  const a = s.a1 + arcSweep(s);
  return [-Math.sin(a) * sg, Math.cos(a) * sg];
}

/** Desplaza un tramo `d` hacia su IZQUIERDA (negativo: derecha). */
function desplazarTramo(s, d) {
  if (s.t === 'L') {
    const [tx, ty] = tangenteIni(s);
    const nx = -ty * d, ny = tx * d;
    return { t: 'L', x1: s.x1 + nx, y1: s.y1 + ny, x2: s.x2 + nx, y2: s.y2 + ny };
  }
  // Un arco antihorario tiene el centro a la izquierda: ir a la izquierda achica el radio
  const sweep = arcSweep(s);
  const r = s.r - (sweep > 0 ? d : -d);
  return { t: 'A', cx: s.cx, cy: s.cy, r, a1: s.a1, a2: s.a1 + sweep, ccw: sweep > 0, _sweep: sweep };
}

/** Intersecciones de las entidades (recta infinita o circunferencia) de dos tramos. */
function intersecciones(a, b) {
  if (a.t === 'L' && b.t === 'L') {
    const d1x = a.x2 - a.x1, d1y = a.y2 - a.y1, d2x = b.x2 - b.x1, d2y = b.y2 - b.y1;
    const den = d1x * d2y - d1y * d2x;
    if (Math.abs(den) < EPS) return [];
    const u = ((b.x1 - a.x1) * d2y - (b.y1 - a.y1) * d2x) / den;
    return [[a.x1 + u * d1x, a.y1 + u * d1y]];
  }
  if (a.t === 'A' && b.t === 'L') return intersecciones(b, a);
  if (a.t === 'L') {
    const dx = a.x2 - a.x1, dy = a.y2 - a.y1;
    const fx = a.x1 - b.cx, fy = a.y1 - b.cy;
    const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - b.r * b.r;
    let disc = B * B - 4 * A * C;
    if (disc < -1e-9 * A) return [];
    disc = Math.sqrt(Math.max(0, disc));
    return [(-B - disc) / (2 * A), (-B + disc) / (2 * A)].map((u) => [a.x1 + u * dx, a.y1 + u * dy]);
  }
  const dx = b.cx - a.cx, dy = b.cy - a.cy, D = Math.hypot(dx, dy);
  if (D < EPS || D > a.r + b.r + 1e-9 || D < Math.abs(a.r - b.r) - 1e-9) return [];
  const x = (D * D + a.r * a.r - b.r * b.r) / (2 * D);
  const h = Math.sqrt(Math.max(0, a.r * a.r - x * x));
  const mx = a.cx + (dx * x) / D, my = a.cy + (dy * x) / D;
  return [[mx - (dy * h) / D, my + (dx * h) / D], [mx + (dy * h) / D, my - (dx * h) / D]];
}

function ponerFin(s, p) {
  if (s.t === 'L') { s.x2 = p[0]; s.y2 = p[1]; return; }
  s.a2 = Math.atan2(p[1] - s.cy, p[0] - s.cx);
}
function ponerIni(s, p) {
  if (s.t === 'L') { s.x1 = p[0]; s.y1 = p[1]; return; }
  s.a1 = Math.atan2(p[1] - s.cy, p[0] - s.cx);
}

/** Barrido de un arco recortado, en el MISMO sentido que el original. */
function barridoEnSentido(s) {
  let w = s.a2 - s.a1;
  if (s.ccw) { while (w < -1e-9) w += 2 * Math.PI; } else { while (w > 1e-9) w -= 2 * Math.PI; }
  return w;
}

/**
 * Desplaza un contorno cerrado `d` hacia la izquierda de su recorrido.
 * @returns {{ path } | { error }}
 */
export function desplazarContorno(path, d) {
  // Un contorno abierto (micro-uniones ya aplicadas) no tiene lado de
  // descarte definido: se compensa ANTES de abrirlo.
  if (path.closed === false) return { error: 'contorno abierto: se compensa antes de poner micro-uniones' };
  const idxOrig = [];
  const orig = path.segs.filter((s, i) => {
    const ok = s.t === 'L' ? Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > EPS : s.r > EPS;
    if (ok) idxOrig.push(i);
    return ok;
  });
  if (!orig.length) return { error: 'contorno vacío' };
  if (Math.abs(d) < EPS) return { path: { closed: true, segs: orig.map((s) => ({ ...s })) }, indices: Object.fromEntries(idxOrig.map((k, i) => [k, i])) };

  const of = orig.map((s) => desplazarTramo(s, d));
  for (const s of of) if (s.t === 'A' && !(s.r > 1e-6)) return { error: `un radio de ${(s.r + Math.abs(d)).toFixed(2)} mm es más chico que media sangría: no sale con láser` };

  const m = orig.length;
  const uniones = []; // arcos de esquina, se insertan después del tramo i
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m;
    const t1 = tangenteFin(orig[i]), t2 = tangenteIni(orig[j]);
    const cruz = t1[0] * t2[1] - t1[1] * t2[0];
    const punto = t1[0] * t2[0] + t1[1] * t2[1];
    const V = segEnd(orig[i]);
    if (Math.abs(cruz) < TOL_TANGENTE && punto > 0) {
      // Continua: los extremos desplazados coinciden; se cierra exacto
      const p = segEnd(of[i]), q = segStart(of[j]);
      const med = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      ponerFin(of[i], med); ponerIni(of[j], med);
      continue;
    }
    if (cruz * d > 0) {
      // Esquina del lado del desplazamiento (cóncava): se recorta
      const cands = intersecciones(of[i], of[j]);
      if (!cands.length) return { error: 'un detalle es más chico que la sangría y desaparece al compensar' };
      let mejor = cands[0], dm = Infinity;
      for (const c of cands) { const dd = Math.hypot(c[0] - V[0], c[1] - V[1]); if (dd < dm) { dm = dd; mejor = c; } }
      ponerFin(of[i], mejor); ponerIni(of[j], mejor);
    } else {
      // Esquina convexa: el haz es redondo y la recorre en arco de radio |d|
      const p = segEnd(of[i]), q = segStart(of[j]);
      uniones[i] = { t: 'A', cx: V[0], cy: V[1], r: Math.abs(d), a1: Math.atan2(p[1] - V[1], p[0] - V[0]), a2: Math.atan2(q[1] - V[1], q[0] - V[0]), ccw: d < 0 };
    }
  }

  // Ningún tramo puede haberse dado vuelta por el recorte
  for (let i = 0; i < m; i++) {
    const s = of[i];
    if (s.t === 'L') {
      const o = orig[i];
      if ((s.x2 - s.x1) * (o.x2 - o.x1) + (s.y2 - s.y1) * (o.y2 - o.y1) <= 0) return { error: 'un tramo es más corto que la sangría y se invierte al compensar' };
    } else {
      const w = barridoEnSentido(s);
      if (Math.abs(s._sweep) >= 2 * Math.PI - 1e-9 && m === 1) { s.a2 = s.a1 + s._sweep; }
      else if (Math.abs(w) > Math.abs(s._sweep) + 1e-6 || Math.abs(w) < 1e-9) return { error: 'un arco es más corto que la sangría y se invierte al compensar' };
      else s.a2 = s.a1 + w;
    }
    delete s._sweep;
  }

  // `indices`: tramo original → su tramo desplazado, para trasladar lo que
  // está anclado a un tramo (las micro-uniones)
  const segs = [];
  const indices = {};
  for (let i = 0; i < m; i++) {
    indices[idxOrig[i]] = segs.length;
    segs.push(of[i]);
    if (uniones[i]) segs.push(uniones[i]);
  }
  return { path: { closed: true, segs }, indices };
}

/**
 * Compensa una pieza: cada contorno hacia su descarte, media sangría.
 *
 * @returns {{ shape, kerf, errores: [{msg, parte, agujero?}] }}
 *   Con errores, `shape` es null: una pieza compensada a medias no se corta.
 */
export function compensarPieza(shape, kerf) {
  const h = n(kerf) / 2;
  if (!(h > 0)) return { shape, kerf: 0, errores: [] };
  const errores = [];
  const indices = [];
  const partes = partesDe(shape).map((parte, k) => {
    // El material está adentro del exterior: el descarte queda a la derecha si es antihorario
    const ccw = pathArea(parte.outer) > 0;
    const ext = desplazarContorno(parte.outer, ccw ? -h : h);
    if (ext.error) errores.push({ parte: k, msg: `contorno: ${ext.error}` });
    indices.push(ext.indices || {});
    const holes = (parte.holes || []).map((hole, a) => {
      // En un agujero el descarte es su interior: a la izquierda si es antihorario
      const r = desplazarContorno(hole, pathArea(hole) > 0 ? h : -h);
      if (r.error) errores.push({ parte: k, agujero: a, msg: `agujero ${a + 1}: ${r.error}` });
      return r.path;
    });
    return { outer: ext.path, holes };
  });
  if (errores.length) return { shape: null, kerf: n(kerf), errores };
  const out = { ...shape, outer: partes[0].outer, holes: partes[0].holes };
  if (shape.partes) out.partes = partes;
  return { shape: out, kerf: n(kerf), errores, indices };
}

/**
 * Las micro-uniones del plan, ancladas a los tramos de la pieza compensada.
 * Cada una queda en el mismo tramo y a la misma fracción de su largo: el
 * tramo desplazado mide distinto (se recorta o se alarga en las esquinas).
 */
export function trasladarMicroUniones(plan, original, compensada) {
  if (!plan?.activa || !compensada?.indices) return plan;
  const partesO = partesDe(original);
  const partesC = partesDe(compensada.shape);
  const largo = (s) => (s?.t === 'L' ? Math.hypot(s.x2 - s.x1, s.y2 - s.y1) : 0);
  const uniones = plan.uniones.map((u) => {
    const nuevo = compensada.indices[u.parteIndex]?.[u.segIndex];
    if (nuevo == null) return null;
    const lo = largo(partesO[u.parteIndex]?.outer.segs[u.segIndex]);
    const ln = largo(partesC[u.parteIndex]?.outer.segs[nuevo]);
    if (!(lo > 0) || !(ln > 0)) return null;
    return { ...u, segIndex: nuevo, offset: (u.offset / lo) * ln, largo: ln };
  }).filter(Boolean);
  return { ...plan, uniones };
}

/**
 * La pieza como se manda al DXF: compensada si corresponde y con sus
 * micro-uniones, en ese orden.
 */
export function formaParaDXF(shape, { kerf = 0, microUniones = null } = {}) {
  const aplicar = aplicarMicroUniones;
  if (!(n(kerf) > 0)) return { shape: microUniones?.activa ? aplicar(shape, microUniones) : shape, errores: [] };
  const c = compensarPieza(shape, kerf);
  if (c.errores.length) return { shape: null, errores: c.errores };
  const plan = trasladarMicroUniones(microUniones, shape, c);
  return { shape: plan?.activa ? aplicar(c.shape, plan) : c.shape, errores: [] };
}

/**
 * Qué hacer con la sangría al exportar: compensar en el DXF sólo si la
 * máquina lo tiene pedido (`optica.compensarEnDXF`), y si no, decir cuánto
 * cargar en el CAM. Sin un valor conocido no se compensa nada.
 */
export function kerfDeExportacion(maquina = {}, datos = {}) {
  const s = sangriaPara(maquina, datos);
  const compensar = maquina?.optica?.compensarEnDXF === true && s.mm > 0;
  const valor = s.mm > 0 ? `${s.mm.toFixed(2)} mm (${s.origen})` : 'sin dato';
  return {
    ...s,
    compensar,
    kerf: compensar ? s.mm : 0,
    leyenda: compensar
      ? `COMPENSADO kerf ${valor}: NO compensar en el CAM`
      : s.mm > 0 ? `Sin compensar: cargar kerf ${valor} en el CAM` : 'Sin compensar: medir la sangria y cargarla en el CAM',
  };
}
