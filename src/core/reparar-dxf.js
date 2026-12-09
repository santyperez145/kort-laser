/**
 * KORT - Reparación de la geometría de un DXF
 *
 * El DXF que llega por WhatsApp casi nunca está limpio: el dibujante copió el
 * contorno dos veces, dejó un tramo pisado sobre otro, o cerró el rectángulo
 * "a ojo" y quedó un hueco de dos décimas. Medido sobre el lector:
 *
 *  · un rectángulo dibujado dos veces se leía como DOS partes encimadas y la
 *    longitud de corte salía al doble (600 mm en vez de 300). La máquina lo
 *    cortaría dos veces y el presupuesto lo cobraba dos veces;
 *  · UNA línea duplicada en un rectángulo dejaba toda la pieza como
 *    "contorno abierto": se perdía la pieza entera por un tramo repetido;
 *  · dos líneas colineales que se pisan, lo mismo;
 *  · un hueco de 0,3 mm en una esquina, lo mismo.
 *
 * Reglas, que son las mismas que las del auditor de fabricabilidad:
 *
 *  1. **No mueve geometría existente.** Saca lo repetido y agrega puentes
 *     rectos cortos donde faltan; nunca desplaza un vértice ni aplana un arco.
 *  2. **Nunca repara en silencio.** Cada cambio queda en `reparaciones` con
 *     su ubicación, y lo que no se pudo reparar se informa aparte. Quien
 *     cotiza decide aplicarlo; el lector sólo diagnostica por defecto.
 *  3. **El hueco que se cierra tiene techo.** Más de `HUECO_MAXIMO` mm ya no es
 *     un error de dibujo, es una decisión de diseño (una ranura, un corte
 *     abierto a propósito) y unirlo sería inventar la pieza.
 *
 * Sin dependencias de afuera: corre igual en Node y en el navegador.
 */

import { line, segStart, segEnd, segLength, arcSweep, TAU } from './geometry.js';

/** Hasta dónde se considera "el mismo punto" al comparar repetidos. */
export const TOL_DUPLICADO = 0.01;
/** Hueco que se cierra por defecto: bastante menos que una sangría típica. */
export const HUECO_DEFECTO = 0.5;
/** Por encima de esto un hueco no es un error de dibujo. */
export const HUECO_MAXIMO = 2;

const TOL_UNION = 0.05; // la misma del lector: dos extremos a menos de esto ya están unidos

const fmt = (v) => (Math.round(v * 100) / 100).toLocaleString('es-AR');
const punto = (p) => ({ x: Math.round(p[0] * 1000) / 1000, y: Math.round(p[1] * 1000) / 1000 });

/* ------------------------------------------------------------------ */
/* 1. Segmentos degenerados                                            */
/* ------------------------------------------------------------------ */

function degenerado(s) {
  if (s.t === 'L') return !(segLength(s) > 1e-6);
  if (!(s.r > 1e-6)) return true;
  return !(Math.abs(arcSweep(s)) * s.r > 1e-6);
}

/* ------------------------------------------------------------------ */
/* 2. Líneas repetidas o pisadas (colineales que se superponen)        */
/* ------------------------------------------------------------------ */

/**
 * Agrupa las líneas por recta soporte y une los tramos que se SUPERPONEN.
 * Los que sólo se tocan en un extremo quedan como están: dos tramos seguidos
 * de un mismo lado son un dibujo válido, y unirlos cambiaría los vértices que
 * el CAM usa para las entradas.
 */
function unirColineales(lineas, tol) {
  const info = lineas.map((s, i) => {
    let dx = s.x2 - s.x1;
    let dy = s.y2 - s.y1;
    const L = Math.hypot(dx, dy);
    dx /= L;
    dy /= L;
    // Dirección canónica: ángulo en [0, π) para que A→B y B→A caigan juntas.
    if (dy < -1e-12 || (Math.abs(dy) <= 1e-12 && dx < 0)) {
      dx = -dx;
      dy = -dy;
    }
    // Casi horizontal dibujada al revés cae cerca de π en vez de 0: se
    // devuelve al lado del 0 para que el duplicado con ruido no se escape.
    if (Math.atan2(dy, dx) > Math.PI - 1e-5) {
      dx = -dx;
      dy = -dy;
    }
    const ang = Math.atan2(dy, dx);
    const off = s.x1 * dy - s.y1 * dx; // distancia con signo de la recta al origen
    return { i, s, dx, dy, ang, off };
  });
  info.sort((a, b) => a.ang - b.ang || a.off - b.off);

  const salida = [];
  const hallazgos = [];
  const tolAng = 1e-5;

  let k = 0;
  while (k < info.length) {
    // Racimo de rectas casi iguales: mismo ángulo y misma distancia.
    let m = k + 1;
    while (m < info.length && info[m].ang - info[k].ang < tolAng) m++;
    const mismaDir = info.slice(k, m).sort((a, b) => a.off - b.off);
    // Dentro de la misma dirección, se separa por distancia a la recta.
    const grupos = [];
    for (const it of mismaDir) {
      const g = grupos.at(-1);
      if (g && Math.abs(it.off - g.at(-1).off) <= tol) g.push(it);
      else grupos.push([it]);
    }
    k = m;

    for (const g of grupos) {
      if (g.length === 1) {
        salida.push(g[0].s);
        continue;
      }
      const { dx, dy } = g[0];
      const tramos = g
        .map((it) => {
          const t1 = it.s.x1 * dx + it.s.y1 * dy;
          const t2 = it.s.x2 * dx + it.s.y2 * dy;
          return { a: Math.min(t1, t2), b: Math.max(t1, t2), it };
        })
        .sort((p, q) => p.a - q.a);

      // Se juntan sólo los que se pisan más que la tolerancia.
      const bloques = [];
      for (const t of tramos) {
        const bl = bloques.at(-1);
        if (bl && t.a < bl.b - tol) {
          bl.b = Math.max(bl.b, t.b);
          bl.miembros.push(t);
        } else bloques.push({ a: t.a, b: t.b, miembros: [t] });
      }

      for (const bl of bloques) {
        if (bl.miembros.length === 1) {
          salida.push(bl.miembros[0].it.s);
          continue;
        }
        const iguales = bl.miembros.every((t) => Math.abs(t.a - bl.a) <= tol && Math.abs(t.b - bl.b) <= tol);
        // Se conserva la línea original más larga, extendida si hace falta:
        // así un duplicado exacto no cambia ni una coordenada.
        const base = bl.miembros.reduce((p, q) => (q.b - q.a > p.b - p.a ? q : p));
        let nueva = base.it.s;
        if (!(Math.abs(base.a - bl.a) <= 1e-9 && Math.abs(base.b - bl.b) <= 1e-9)) {
          const s = base.it.s;
          const t1 = s.x1 * dx + s.y1 * dy;
          const ref = [s.x1 - t1 * dx, s.y1 - t1 * dy]; // pie de la recta
          nueva = line(ref[0] + bl.a * dx, ref[1] + bl.a * dy, ref[0] + bl.b * dx, ref[1] + bl.b * dy);
        }
        salida.push(nueva);
        const largoSobrante = bl.miembros.reduce((acc, t) => acc + (t.b - t.a), 0) - (bl.b - bl.a);
        hallazgos.push({
          tipo: iguales ? 'duplicado' : 'solapado',
          cantidad: bl.miembros.length - 1,
          largo: largoSobrante,
          en: punto([nueva.x1, nueva.y1]),
        });
      }
    }
  }
  return { salida, hallazgos };
}

/* ------------------------------------------------------------------ */
/* 3. Arcos y círculos repetidos                                       */
/* ------------------------------------------------------------------ */

function claveArco(s, tol) {
  const q = (v) => Math.round(v / tol);
  const completo = Math.abs(arcSweep(s)) >= TAU - 1e-6;
  if (completo) return `C|${q(s.cx)}|${q(s.cy)}|${q(s.r)}`;
  // Mismo arco recorrido al revés = mismo corte. Se ordenan los extremos.
  const ext = [segStart(s), segEnd(s)].map((p) => `${q(p[0])},${q(p[1])}`).sort();
  // El punto medio distingue el arco corto del largo entre los mismos extremos.
  const sw = arcSweep(s);
  const am = s.a1 + sw / 2;
  const medio = `${q(s.cx + s.r * Math.cos(am))},${q(s.cy + s.r * Math.sin(am))}`;
  return `A|${q(s.cx)}|${q(s.cy)}|${q(s.r)}|${ext.join('|')}|${medio}`;
}

function quitarArcosRepetidos(arcos, tol) {
  const vistos = new Map();
  const salida = [];
  const hallazgos = [];
  for (const s of arcos) {
    const k = claveArco(s, tol);
    if (vistos.has(k)) {
      const h = vistos.get(k);
      if (!h.hallazgo) {
        h.hallazgo = { tipo: 'duplicado', cantidad: 0, largo: 0, en: punto([s.cx, s.cy]), arco: true };
        hallazgos.push(h.hallazgo);
      }
      h.hallazgo.cantidad++;
      h.hallazgo.largo += segLength(s);
      continue;
    }
    vistos.set(k, { hallazgo: null });
    salida.push(s);
  }
  return { salida, hallazgos };
}

/* ------------------------------------------------------------------ */
/* 4. Huecos: extremos sueltos que casi se tocan                       */
/* ------------------------------------------------------------------ */

/**
 * Busca los extremos que no tocan ningún otro y une de a pares los que están
 * más cerca que `tolHueco`, empezando por el par más cercano.
 *
 * Se une con un puente recto, no moviendo un vértice: mover cambiaría la
 * cota de un lado y, si el extremo era de un arco, deformaría el arco.
 */
function cerrarHuecos(segs, tolHueco) {
  // Nodos: extremos fusionados a TOL_UNION, como hace el encadenado.
  const nodos = [];
  // Índice por grilla para no ser cuadrático en planos con miles de tramos.
  const celda = Math.max(TOL_UNION * 4, 1);
  const grilla = new Map();
  const nodoRapido = (p) => {
    const cx = Math.floor(p[0] / celda);
    const cy = Math.floor(p[1] / celda);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iy = cy - 1; iy <= cy + 1; iy++) {
        for (const i of grilla.get(`${ix},${iy}`) || []) {
          const n = nodos[i];
          if (Math.abs(n.p[0] - p[0]) <= TOL_UNION && Math.abs(n.p[1] - p[1]) <= TOL_UNION) return i;
        }
      }
    }
    nodos.push({ p, grado: 0, segs: [] });
    const k = `${cx},${cy}`;
    if (!grilla.has(k)) grilla.set(k, []);
    grilla.get(k).push(nodos.length - 1);
    return nodos.length - 1;
  };

  // Unión de conjuntos para saber qué tramos forman la misma cadena.
  const padre = segs.map((_, i) => i);
  const raiz = (i) => (padre[i] === i ? i : (padre[i] = raiz(padre[i])));
  const unir = (a, b) => {
    const ra = raiz(a);
    const rb = raiz(b);
    if (ra !== rb) padre[ra] = rb;
  };

  const completos = new Set();
  segs.forEach((s, i) => {
    if (s.t === 'A' && Math.abs(arcSweep(s)) >= TAU - 1e-6) {
      completos.add(i);
      return;
    }
    for (const p of [segStart(s), segEnd(s)]) {
      const n = nodoRapido(p);
      nodos[n].grado++;
      for (const j of nodos[n].segs) unir(i, j);
      nodos[n].segs.push(i);
    }
  });

  const largoCadena = new Map();
  segs.forEach((s, i) => {
    if (completos.has(i)) return;
    const r = raiz(i);
    largoCadena.set(r, (largoCadena.get(r) || 0) + segLength(s));
  });

  const sueltos = nodos
    .map((n, i) => ({ i, p: n.p, cadena: raiz(n.segs[0]) }))
    .filter((x) => nodos[x.i].grado === 1);

  const pares = [];
  for (let a = 0; a < sueltos.length; a++) {
    for (let b = a + 1; b < sueltos.length; b++) {
      const d = Math.hypot(sueltos[a].p[0] - sueltos[b].p[0], sueltos[a].p[1] - sueltos[b].p[1]);
      if (!(tolHueco > 0) || d > tolHueco) continue;
      // Los dos extremos de un mismo tramo cortito no se cierran entre sí:
      // un garabato de medio milímetro no es un contorno que faltó cerrar.
      if (sueltos[a].cadena === sueltos[b].cadena && (largoCadena.get(sueltos[a].cadena) || 0) < 10 * tolHueco) continue;
      pares.push({ a, b, d });
    }
  }
  pares.sort((p, q) => p.d - q.d);

  const usados = new Set();
  const puentes = [];
  const hallazgos = [];
  for (const { a, b, d } of pares) {
    if (usados.has(a) || usados.has(b)) continue;
    usados.add(a);
    usados.add(b);
    const pa = sueltos[a].p;
    const pb = sueltos[b].p;
    puentes.push(line(pa[0], pa[1], pb[0], pb[1]));
    hallazgos.push({ tipo: 'hueco', cantidad: 1, largo: d, en: punto(pa) });
  }

  const pendientes = sueltos.filter((_, k) => !usados.has(k)).map((x) => punto(x.p));
  return { puentes, hallazgos, pendientes };
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

/**
 * Limpia los segmentos de corte de un dibujo.
 *
 * @param {Array} segs  segmentos sueltos (line/arc), en mm
 * @param {{tolHueco?:number, tolDuplicado?:number}} opts
 * @returns {{
 *   segs: Array,                       // segmentos ya limpios
 *   reparaciones: Array<{tipo, cantidad, largo, en:{x,y}, msg}>,
 *   pendientes: Array<{x,y}>,          // extremos sueltos que NO se unieron
 *   resumen: {degenerados, duplicados, solapados, huecos, largoQuitado, largoAgregado},
 *   tolHueco: number,
 * }}
 */
export function repararSegmentos(segs, opts = {}) {
  const tol = opts.tolDuplicado ?? TOL_DUPLICADO;
  const pedido = Number(opts.tolHueco ?? HUECO_DEFECTO);
  const tolHueco = Math.max(0, Math.min(HUECO_MAXIMO, Number.isFinite(pedido) ? pedido : HUECO_DEFECTO));

  const validos = [];
  let degenerados = 0;
  for (const s of segs || []) {
    if (degenerado(s)) degenerados++;
    else validos.push(s);
  }

  const lineas = validos.filter((s) => s.t === 'L');
  const arcos = validos.filter((s) => s.t !== 'L');
  const L = unirColineales(lineas, tol);
  const A = quitarArcosRepetidos(arcos, tol);
  const limpios = [...L.salida, ...A.salida];

  // Con tolHueco 0 no se une nada, pero igual se listan los extremos sueltos.
  const H = cerrarHuecos(limpios, tolHueco);

  const reparaciones = [];
  if (degenerados) {
    reparaciones.push({
      tipo: 'degenerado', cantidad: degenerados, largo: 0, en: null,
      msg: `Se quitaron ${degenerados} tramo(s) de longitud cero.`,
    });
  }
  for (const h of [...L.hallazgos, ...A.hallazgos]) {
    const que = h.arco ? 'arco/círculo' : 'línea';
    h.msg = h.tipo === 'duplicado'
      ? `${h.cantidad} ${que}(s) repetida(s) encima de otra en (${fmt(h.en.x)}; ${fmt(h.en.y)}): se cortaría dos veces.`
      : `${h.cantidad} línea(s) pisada(s) sobre otra en (${fmt(h.en.x)}; ${fmt(h.en.y)}): se unen en un solo tramo.`;
    reparaciones.push(h);
  }
  for (const h of H.hallazgos) {
    h.msg = `Hueco de ${fmt(h.largo)} mm en (${fmt(h.en.x)}; ${fmt(h.en.y)}): se cierra con un tramo recto.`;
    reparaciones.push(h);
  }

  const suma = (tipo) => reparaciones.filter((r) => r.tipo === tipo).reduce((a, r) => a + r.cantidad, 0);
  const largoQuitado = reparaciones.filter((r) => r.tipo === 'duplicado' || r.tipo === 'solapado').reduce((a, r) => a + r.largo, 0);
  const largoAgregado = H.hallazgos.reduce((a, r) => a + r.largo, 0);

  return {
    segs: [...limpios, ...H.puentes],
    reparaciones,
    pendientes: H.pendientes,
    resumen: {
      degenerados,
      duplicados: suma('duplicado'),
      solapados: suma('solapado'),
      huecos: suma('hueco'),
      largoQuitado,
      largoAgregado,
    },
    tolHueco,
  };
}

/** Texto corto para un aviso: qué se encontró (o qué se hizo). */
export function resumenReparacion(r, { aplicada = false } = {}) {
  const { duplicados, solapados, huecos, degenerados } = r.resumen;
  const partes = [];
  if (duplicados) partes.push(`${duplicados} tramo(s) repetido(s)`);
  if (solapados) partes.push(`${solapados} tramo(s) pisado(s)`);
  if (huecos) partes.push(`${huecos} hueco(s) de hasta ${fmt(r.tolHueco)} mm`);
  if (degenerados) partes.push(`${degenerados} tramo(s) de largo cero`);
  if (!partes.length) return '';
  return aplicada
    ? `Dibujo reparado: ${partes.join(', ')}. Revisá la vista previa antes de cotizar.`
    : `El dibujo tiene ${partes.join(', ')}. Se puede reparar sin mover la geometría.`;
}
