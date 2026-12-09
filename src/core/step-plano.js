/**
 * KORT - Plano de corte desde un modelo 3D (STEP)
 *
 * El cliente manda el STEP que le sale de SolidWorks o Fusion en vez del DXF.
 * La lectura del STEP la hace Open CASCADE compilado a WebAssembly
 * (`occt-import-js`), en la interfaz y cargado sólo cuando hace falta. Lo que
 * entrega es una malla de triángulos agrupados por cara del sólido original.
 * Este módulo, sin dependencias, toma esa malla y decide:
 *
 *  1. **¿Es una chapa plana?** Dos caras planas paralelas (las tapas) y todo
 *     lo demás perpendicular a ellas (los cantos y las paredes de los
 *     agujeros). La distancia entre tapas es el espesor, y sale exacta.
 *  2. Si lo es, **el contorno**: el borde de la tapa superior, llevado a 2D y
 *     alineado con su lado recto más largo. Los arcos que la malla aproximó
 *     con cuerdas se reconstruyen como ARCOS: la malla subestima el área de
 *     un contorno con radios, y con el área se cobra el material
 *     (invariante 4). Un agujero redondo vuelve a ser un círculo exacto.
 *  3. Si NO es plana (una pieza plegada, un macizo), **lo dice y no inventa**:
 *     el desplegado de una pieza plegada depende del radio interno y del
 *     factor K del taller, y adivinarlo sería cotizar un desarrollo que no
 *     es el que se va a cortar. Se pide el DXF del desarrollo.
 *
 * Unidades: se piden en milímetros a Open CASCADE (`linearUnit`), que hace la
 * conversión desde lo que diga el archivo. No hay escala que adivinar.
 */

import { line, arc, makeShape, makeShapeMulti, shapeArea, shapeBBox, TAU } from './geometry.js';
import { clasificarContornos } from './dxf-read.js';

/** Parámetros de mallado que la interfaz le pasa a Open CASCADE. */
export const PARAMETROS_MALLA = {
  linearUnit: 'millimeter',
  linearDeflectionType: 'absolute_value',
  // 0,01 mm de flecha: muy por debajo de la sangría del láser, así que las
  // cuerdas ya casi no se distinguen del arco antes de reconstruirlo.
  linearDeflection: 0.01,
  angularDeflection: 0.1,
};

const TOL_PLANO = 1e-3; // coseno: 0,06° de tolerancia angular entre normales
const TOL_ARCO = 0.02; // mm: desvío máximo de un punto a su arco reconstruido

/* ------------------------------------------------------------------ */
/* Vectores                                                            */
/* ------------------------------------------------------------------ */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norma = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => {
  const n = norma(a);
  return n > 0 ? [a[0] / n, a[1] / n, a[2] / n] : [0, 0, 0];
};

/* ------------------------------------------------------------------ */
/* Caras de la malla                                                   */
/* ------------------------------------------------------------------ */

function carasDeMalla(m) {
  const pos = m.attributes.position.array;
  const idx = m.index.array;
  const P = (i) => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]];
  const grupos = m.brep_faces?.length ? m.brep_faces : [{ first: 0, last: idx.length / 3 - 1 }];

  return grupos.map((g) => {
    const tris = [];
    let area = 0;
    const suma = [0, 0, 0];
    for (let t = g.first; t <= g.last; t++) {
      const a = P(idx[3 * t]);
      const b = P(idx[3 * t + 1]);
      const c = P(idx[3 * t + 2]);
      const n = cross(sub(b, a), sub(c, a));
      const at = norma(n) / 2;
      if (!(at > 0)) continue;
      tris.push({ a, b, c, n: unit(n), area: at });
      area += at;
      suma[0] += n[0];
      suma[1] += n[1];
      suma[2] += n[2];
    }
    const normal = unit(suma);
    // Plana: todas las normales de sus triángulos coinciden con la media.
    const plana = tris.length > 0 && tris.every((t) => dot(t.n, normal) > 1 - TOL_PLANO);
    const offset = plana ? dot(normal, tris[0].a) : null;
    return { tris, area, normal, plana, offset };
  });
}

/* ------------------------------------------------------------------ */
/* Bordes de la tapa → lazos 2D                                        */
/* ------------------------------------------------------------------ */

function lazosDeBorde(tris, proyectar) {
  // Las caras del sólido tienen vértices propios: se identifican por su
  // posición proyectada redondeada, no por índice.
  const clave = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)}`;
  const aristas = new Map();
  const pts = new Map();
  for (const t of tris) {
    const q = [t.a, t.b, t.c].map(proyectar);
    const k = q.map(clave);
    q.forEach((p, i) => pts.set(k[i], p));
    for (let i = 0; i < 3; i++) {
      const a = k[i];
      const b = k[(i + 1) % 3];
      if (a === b) continue;
      const id = a < b ? `${a}|${b}` : `${b}|${a}`;
      const e = aristas.get(id);
      if (e) e.n++;
      else aristas.set(id, { a, b, n: 1 });
    }
  }
  // Borde = arista que usa un solo triángulo.
  const sig = new Map();
  for (const e of aristas.values()) {
    if (e.n !== 1) continue;
    if (!sig.has(e.a)) sig.set(e.a, []);
    if (!sig.has(e.b)) sig.set(e.b, []);
    sig.get(e.a).push(e.b);
    sig.get(e.b).push(e.a);
  }
  const usados = new Set();
  const lazos = [];
  for (const inicio of sig.keys()) {
    if (usados.has(inicio)) continue;
    const lazo = [inicio];
    usados.add(inicio);
    let prev = null;
    let cur = inicio;
    for (;;) {
      const nexts = (sig.get(cur) || []).filter((n) => n !== prev);
      const next = nexts.find((n) => !usados.has(n)) ?? (nexts.includes(inicio) ? inicio : null);
      if (next == null || next === inicio) break;
      lazo.push(next);
      usados.add(next);
      prev = cur;
      cur = next;
    }
    if (lazo.length >= 3) lazos.push(lazo.map((k) => pts.get(k)));
  }
  return lazos;
}

/* ------------------------------------------------------------------ */
/* Reconstrucción de arcos                                             */
/* ------------------------------------------------------------------ */

function circuloPor3(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] ** 2 + a[1] ** 2;
  const b2 = b[0] ** 2 + b[1] ** 2;
  const c2 = c[0] ** 2 + c[1] ** 2;
  const cx = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const cy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { cx, cy, r: Math.hypot(a[0] - cx, a[1] - cy) };
}

const giro = (a, b, c) => (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);

function anguloGiro(a, b, c) {
  const u = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const v = Math.atan2(c[1] - b[1], c[0] - b[0]);
  let d = v - u;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

/** ¿Los puntos pts[i..j] están sobre un mismo arco, girando siempre igual? */
function ajustarArco(pts, i, j) {
  const n = pts.length;
  const at = (k) => pts[((k % n) + n) % n];
  const c = circuloPor3(at(i), at(Math.floor((i + j) / 2)), at(j));
  if (!c || c.r > 1e5) return null;
  const signo = Math.sign(giro(at(i), at(i + 1), at(i + 2)));
  if (!signo) return null;
  // Las cuerdas de un mismo arco mallado salen de largo parecido. Un lado
  // recto tangente al radio entra "suave" (sin quiebre) y con tres puntos
  // siempre hay un círculo que pasa: sin esta prueba, el lado entero se
  // tragaba en un arco gigante.
  let cMin = Infinity;
  let cMax = 0;
  for (let k = i; k < j; k++) {
    const L = Math.hypot(at(k + 1)[0] - at(k)[0], at(k + 1)[1] - at(k)[1]);
    if (L < cMin) cMin = L;
    if (L > cMax) cMax = L;
  }
  if (cMax > 3 * cMin + 1e-9) return null;
  for (let k = i; k <= j; k++) {
    if (Math.abs(Math.hypot(at(k)[0] - c.cx, at(k)[1] - c.cy) - c.r) > TOL_ARCO) return null;
    if (k + 2 <= j) {
      const g = anguloGiro(at(k), at(k + 1), at(k + 2));
      // Un paso de más de 25° ya es una esquina, no una cuerda de un arco.
      if (Math.sign(g) !== signo || Math.abs(g) > (25 * Math.PI) / 180) return null;
    }
  }
  return { ...c, ccw: signo > 0 };
}

/** Un lazo de puntos → path de líneas y arcos. */
function lazoAPath(pts) {
  const n = pts.length;

  // ¿Es un círculo completo? (agujero redondo)
  if (n >= 8) {
    const cx = pts.reduce((s, p) => s + p[0], 0) / n;
    const cy = pts.reduce((s, p) => s + p[1], 0) / n;
    const rs = pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy));
    const r = rs.reduce((s, v) => s + v, 0) / n;
    if (rs.every((v) => Math.abs(v - r) <= Math.max(TOL_ARCO, r * 1e-3))) {
      // Las cuerdas quedan ADENTRO del círculo: el radio real es el de los
      // vértices (que están sobre el arco), no el promedio de la poligonal.
      const rReal = Math.max(...rs);
      return { closed: true, segs: [arc(cx, cy, rReal, 0, TAU, true)], arcos: 1 };
    }
  }

  // Arrancar donde termina un arco y empieza un lado (las cuerdas vecinas
  // cambian mucho de largo) o, si no hay, en la esquina más marcada. Si se
  // arranca en medio de un radio, el arco queda partido y sobra una cuerda.
  const largo = (k) => Math.hypot(pts[(k + 1) % n][0] - pts[k][0], pts[(k + 1) % n][1] - pts[k][1]);
  let inicio = 0;
  let mayor = -1;
  for (let k = 0; k < n; k++) {
    const a = largo((k - 1 + n) % n);
    const b = largo(k);
    const salto = Math.max(a, b) / Math.max(Math.min(a, b), 1e-12);
    const g = Math.abs(anguloGiro(pts[(k - 1 + n) % n], pts[k], pts[(k + 1) % n]));
    const puntaje = salto > 3 ? 10 + salto : g;
    if (puntaje > mayor) {
      mayor = puntaje;
      inicio = k;
    }
  }
  const P = Array.from({ length: n }, (_, k) => pts[(inicio + k) % n]);
  P.push(P[0]);

  const segs = [];
  let arcos = 0;
  let i = 0;
  while (i < n) {
    // Se busca el arco más largo que arranca en i (al menos 4 puntos).
    let mejor = null;
    let j = i + 3;
    while (j <= n) {
      const c = ajustarArco(P, i, j);
      if (!c) break;
      mejor = { j, c };
      j++;
    }
    if (mejor) {
      const a = P[i];
      const b = P[mejor.j];
      const { cx, cy, r, ccw } = mejor.c;
      segs.push(arc(cx, cy, r, Math.atan2(a[1] - cy, a[0] - cx), Math.atan2(b[1] - cy, b[0] - cx), ccw));
      arcos++;
      i = mejor.j;
    } else {
      segs.push(line(P[i][0], P[i][1], P[i + 1][0], P[i + 1][1]));
      i++;
    }
  }
  return { closed: true, segs: fundirVecinos(segs), arcos };
}

/**
 * Une tramos vecinos que son el mismo: dos rectas alineadas, o dos arcos del
 * mismo círculo. Pasa en la costura del lazo (el arranque cae en medio de un
 * radio) y cuando la malla parte un lado largo en varios triángulos.
 */
function fundirVecinos(segs) {
  const mismo = (a, b) => {
    if (a.t === 'L' && b.t === 'L') {
      const u = [a.x2 - a.x1, a.y2 - a.y1];
      const v = [b.x2 - b.x1, b.y2 - b.y1];
      const nu = Math.hypot(...u);
      const nv = Math.hypot(...v);
      return Math.abs(u[0] * v[1] - u[1] * v[0]) <= 1e-5 * nu * nv && u[0] * v[0] + u[1] * v[1] > 0;
    }
    if (a.t === 'A' && b.t === 'A') {
      return a.ccw === b.ccw && Math.abs(a.cx - b.cx) < TOL_ARCO && Math.abs(a.cy - b.cy) < TOL_ARCO && Math.abs(a.r - b.r) < TOL_ARCO;
    }
    return false;
  };
  const unir = (a, b) => (a.t === 'L' ? line(a.x1, a.y1, b.x2, b.y2) : arc(a.cx, a.cy, a.r, a.a1, b.a2, a.ccw));
  const out = [];
  for (const sgm of segs) {
    const ult = out.at(-1);
    if (ult && mismo(ult, sgm)) out[out.length - 1] = unir(ult, sgm);
    else out.push(sgm);
  }
  while (out.length > 2 && mismo(out.at(-1), out[0])) out[0] = unir(out.pop(), out[0]);
  return out;
}

/* ------------------------------------------------------------------ */
/* Análisis de un sólido                                               */
/* ------------------------------------------------------------------ */

/**
 * @param {Object} malla  una entrada de `meshes` de occt-import-js
 * @returns {{plana:boolean, espesor:number|null, shape?:Object, avisos:Array, motivo?:string, medidas:Object}}
 */
export function analizarSolido(malla) {
  const caras = carasDeMalla(malla);
  const avisos = [];
  const todas = caras.flatMap((c) => c.tris);
  if (!todas.length) return { plana: false, espesor: null, avisos: [{ nivel: 'error', msg: 'El sólido no tiene caras.' }], medidas: {} };

  // La cara plana más grande define el plano de la chapa.
  const planas = caras.filter((c) => c.plana);
  if (!planas.length) {
    return { plana: false, espesor: null, motivo: 'no-plana', avisos: [{ nivel: 'error', msg: 'El modelo no tiene ninguna cara plana: no es una pieza de chapa.' }], medidas: {} };
  }
  const base = planas.reduce((a, b) => (b.area > a.area ? b : a));
  const n = base.normal;

  // Alcance del sólido a lo largo de la normal.
  let min = Infinity;
  let max = -Infinity;
  for (const t of todas) for (const p of [t.a, t.b, t.c]) {
    const d = dot(n, p);
    if (d < min) min = d;
    if (d > max) max = d;
  }
  const espesor = max - min;

  // Chapa plana: todo triángulo es tapa (paralelo a n, en min o max) o canto (perpendicular).
  const tolD = Math.max(1e-3, espesor * 1e-3);
  let noCanto = 0;
  for (const c of caras) {
    for (const t of c.tris) {
      const k = Math.abs(dot(t.n, n));
      if (k > 1 - TOL_PLANO) {
        const d = dot(n, t.a);
        if (Math.abs(d - min) > tolD && Math.abs(d - max) > tolD) noCanto += t.area;
      } else if (k > TOL_PLANO) noCanto += t.area;
    }
  }

  // Base ortonormal del plano, alineada después con el lado recto más largo.
  const ref = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  let u = unit(cross(n, ref));
  let v = cross(n, u);
  const proyectar0 = (p) => [dot(u, p), dot(v, p)];

  if (noCanto > 1e-6) {
    // No es chapa plana. Si las caras planas grandes tienen dos o más
    // direcciones, es casi seguro una pieza plegada.
    const dirs = [];
    for (const c of planas) {
      if (c.area < base.area * 0.05) continue;
      if (!dirs.some((d) => Math.abs(dot(d, c.normal)) > 1 - TOL_PLANO)) dirs.push(c.normal);
    }
    // El espesor de una plegada sale de dos caras paralelas enfrentadas.
    let espPlegada = null;
    const offsBase = planas.filter((c) => Math.abs(dot(c.normal, n)) > 1 - TOL_PLANO).map((c) => dot(n, c.tris[0].a));
    for (const o of offsBase) {
      const d = Math.abs(o - dot(n, base.tris[0].a));
      if (d > 1e-3 && (espPlegada == null || d < espPlegada)) espPlegada = d;
    }
    const plegada = dirs.length >= 2;
    return {
      plana: false,
      espesor: plegada ? espPlegada : null,
      motivo: plegada ? 'plegada' : 'solido',
      avisos: [{
        nivel: 'error',
        msg: plegada
          ? `Es una pieza plegada${espPlegada ? ` de ${espPlegada.toFixed(2)} mm` : ''}. El desplegado automático todavía no está: depende del radio y del factor K del taller, y adivinarlo cotizaría un desarrollo que no es el que se corta. Pedí el DXF del desarrollo o dibujala en Plegado.`
          : 'No es una chapa de espesor constante (tiene caras inclinadas o escalones). Revisá que sea la pieza de corte y no el conjunto.',
      }],
      medidas: { alcanceNormal: espesor },
    };
  }

  // Tapa superior: triángulos paralelos en el extremo `max`.
  const tapa = todas.filter((t) => Math.abs(dot(t.n, n)) > 1 - TOL_PLANO && Math.abs(dot(n, t.a) - max) <= tolD);
  let lazos = lazosDeBorde(tapa, proyectar0);

  // Alinear con el lado recto más largo del contorno exterior: un STEP girado
  // en el espacio no puede dar una pieza torcida en la chapa.
  const exterior = lazos.reduce((a, b) => (Math.abs(areaPoli(b)) > Math.abs(areaPoli(a)) ? b : a), lazos[0] || []);
  let ang = 0;
  let largo = 0;
  for (let k = 0; k < exterior.length; k++) {
    const a = exterior[k];
    const b = exterior[(k + 1) % exterior.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L > largo) {
      largo = L;
      ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    }
  }
  const co = Math.cos(-ang);
  const si = Math.sin(-ang);
  lazos = lazos.map((l) => l.map(([x, y]) => [x * co - y * si, x * si + y * co]));
  let mx = Infinity;
  let my = Infinity;
  for (const l of lazos) for (const [x, y] of l) {
    if (x < mx) mx = x;
    if (y < my) my = y;
  }
  lazos = lazos.map((l) => l.map(([x, y]) => [x - mx, y - my]));

  let arcos = 0;
  const paths = lazos.map((l) => {
    const p = lazoAPath(l);
    arcos += p.arcos;
    return { closed: true, segs: p.segs };
  });
  const piezas = clasificarContornos(paths);
  const shape = piezas.length === 1 ? makeShape(piezas[0].outer, piezas[0].holes) : makeShapeMulti(piezas, { origen: 'step' });

  // Control: el área reconstruida no puede alejarse de la malla más que lo
  // que explica la flecha de mallado.
  const areaMalla = tapa.reduce((s, t) => s + t.area, 0);
  const areaShape = shapeArea(shape);
  const desvio = Math.abs(areaShape - areaMalla) / Math.max(areaMalla, 1e-9);
  if (desvio > 0.005) {
    avisos.push({ nivel: 'aviso', msg: `El área reconstruida difiere ${(desvio * 100).toFixed(2)} % de la del modelo. Revisá el contorno antes de cotizar.` });
  }
  if (piezas.length > 1) {
    avisos.push({ nivel: 'info', msg: `La tapa tiene ${piezas.length} contornos exteriores: se importa como una pieza de varias partes.` });
  }

  const bb = shapeBBox(shape);
  return {
    plana: true,
    espesor: Math.round(espesor * 1e4) / 1e4,
    shape,
    avisos,
    medidas: { ancho: bb.w, alto: bb.h, areaMalla, areaShape, arcosReconstruidos: arcos, contornos: paths.length },
  };
}

function areaPoli(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/**
 * Todo el archivo: un STEP puede traer varios cuerpos (un conjunto). Cada uno
 * se analiza por separado; los que no son chapa plana quedan informados.
 *
 * @param {{success:boolean, meshes:Array}} resultado  salida de occt-import-js
 */
export function piezasDesdeSTEP(resultado) {
  if (!resultado?.success) return { cuerpos: [], avisos: [{ nivel: 'error', msg: 'No se pudo leer el STEP.' }] };
  const cuerpos = (resultado.meshes || []).map((m, i) => ({ nombre: m.name || `Cuerpo ${i + 1}`, ...analizarSolido(m) }));
  const avisos = [];
  const planas = cuerpos.filter((c) => c.plana).length;
  if (!cuerpos.length) avisos.push({ nivel: 'error', msg: 'El STEP no tiene sólidos.' });
  else if (cuerpos.length > 1) {
    avisos.push({ nivel: 'info', msg: `El archivo trae ${cuerpos.length} cuerpos: ${planas} de chapa plana.` });
  }
  return { cuerpos, avisos };
}

