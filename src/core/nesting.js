/**
 * KORT - Anidado (nesting) de piezas en chapa
 *
 * Dos motores:
 *
 *  1. RECTANGULAR (MaxRects + rotación). Rápido, seguro, y lo correcto
 *     cuando las piezas SON rectángulos.
 *
 *  2. FORMA REAL (perfil + skyline). Rasteriza el contorno de cada pieza en
 *     perfiles de altura por columna y las baja hasta donde tocan, como si
 *     las apoyaras contra las que ya están. Dos triángulos se encastran, los
 *     discos se meten en los huecos y una L abraza a la siguiente.
 *
 * Por qué importa tanto: en las cotizaciones reales el material es el 60 al
 * 90 % del costo. Ganar 8 puntos de aprovechamiento es ganar más plata que
 * cortar 8 % más rápido, y no cuesta nada.
 *
 * El resultado siempre queda del lado seguro: el perfil por columna trata a
 * la pieza como si estuviera llena entre su punto más bajo y el más alto de
 * cada columna, así que nunca promete un encastre que no entra.
 */

import { flattenPath, pathBBox, shapeBBox, shapeArea, esMultiParte, firmaShape } from './geometry.js';
import { aprovecharHuecos } from './huecos.js';
import { anidarPorMapa, verificarExacto } from './nesting-mapa.js';

/** El rectángulo envolvente como polígono, para anidar del lado seguro. */
const rectanguloDe = (b) => [
  [b.minX, b.minY],
  [b.maxX, b.minY],
  [b.maxX, b.maxY],
  [b.minX, b.maxY],
];

/* ================================================================== */
/* Motor 1 · Rectangular (MaxRects, Best-Short-Side-Fit)              */
/* ================================================================== */

const R = (x, y, w, h) => ({ x, y, w, h });

function contiene(a, b) {
  return b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
}

class ChapaRect {
  constructor(w, h, margen) {
    this.w = w;
    this.h = h;
    this.margen = margen;
    this.libres = [R(margen, margen, w - 2 * margen, h - 2 * margen)];
    this.piezas = [];
    this.areaUsada = 0;
  }

  buscarPosicion(w, h, rotable) {
    let best = null;
    for (const f of this.libres) {
      if (f.w >= w && f.h >= h) {
        const l = [f.w - w, f.h - h];
        const shortFit = Math.min(...l);
        const longFit = Math.max(...l);
        if (!best || shortFit < best.shortFit || (shortFit === best.shortFit && longFit < best.longFit)) {
          best = { x: f.x, y: f.y, w, h, rot: false, shortFit, longFit };
        }
      }
      if (rotable && f.w >= h && f.h >= w) {
        const l = [f.w - h, f.h - w];
        const shortFit = Math.min(...l);
        const longFit = Math.max(...l);
        if (!best || shortFit < best.shortFit || (shortFit === best.shortFit && longFit < best.longFit)) {
          best = { x: f.x, y: f.y, w: h, h: w, rot: true, shortFit, longFit };
        }
      }
    }
    return best;
  }

  colocar(p) {
    const nuevos = [];
    for (const f of this.libres) if (!this.dividir(f, p, nuevos)) nuevos.push(f);
    this.libres = nuevos.filter((a, i) => !nuevos.some((b, j) => i !== j && contiene(b, a)));
    this.piezas.push(p);
    this.areaUsada += p.w * p.h;
  }

  dividir(f, p, out) {
    if (p.x >= f.x + f.w || p.x + p.w <= f.x || p.y >= f.y + f.h || p.y + p.h <= f.y) return false;
    if (p.x > f.x) out.push(R(f.x, f.y, p.x - f.x, f.h));
    if (p.x + p.w < f.x + f.w) out.push(R(p.x + p.w, f.y, f.x + f.w - (p.x + p.w), f.h));
    if (p.y > f.y) out.push(R(f.x, f.y, f.w, p.y - f.y));
    if (p.y + p.h < f.y + f.h) out.push(R(f.x, p.y + p.h, f.w, f.y + f.h - (p.y + p.h)));
    return true;
  }
}

const puedeDerecha = (giros) => giros.some((g) => (((g % 180) + 180) % 180) === 0);
const puedeGirada = (giros) => giros.some((g) => (((g % 180) + 180) % 180) === 90);

/** Una pieza que sólo puede ir girada se busca con la caja traspuesta. */
function buscarRect(ch, pieza) {
  if (!pieza.soloGirada) return ch.buscarPosicion(pieza.w, pieza.h, pieza.rotable);
  const pos = ch.buscarPosicion(pieza.h, pieza.w, false);
  return pos ? { ...pos, rot: true } : null;
}

function nestRectangular(items, chapa, opts) {
  const margen = opts.margen ?? 10;
  const sep = opts.separacion ?? 5;
  const maxChapas = opts.maxChapas ?? 200;

  const cola = [];
  for (const it of items) {
    for (let i = 0; i < (it.cantidad || 1); i++) {
      cola.push({
        id: it.id,
        nombre: it.nombre || it.id,
        wReal: it.w,
        hReal: it.h,
        w: it.w + sep,
        h: it.h + sep,
        /* Sentido de laminado: a una caja le da lo mismo 0° que 180°, así que
           alcanza con saber si puede ir derecha, girada o las dos. */
        rotable: it.rotable !== false && (!it.giros || (puedeDerecha(it.giros) && puedeGirada(it.giros))),
        soloGirada: it.rotable !== false && !!it.giros && !puedeDerecha(it.giros) && puedeGirada(it.giros),
      });
    }
  }
  // El orden en que se colocan cambia mucho el resultado y no hay uno que gane
  // siempre. Se prueban varios y se queda el mejor (ver `nest`).
  const ORDENES = {
    lado: (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
    area: (a, b) => b.w * b.h - a.w * a.h || Math.max(b.w, b.h) - Math.max(a.w, a.h),
    alto: (a, b) => b.h - a.h || b.w - a.w,
    ancho: (a, b) => b.w - a.w || b.h - a.h,
  };
  cola.sort(ORDENES[opts.orden] || ORDENES.lado);

  const chapas = [];
  const noEntran = [];

  for (const pieza of cola) {
    let colocada = false;
    for (const ch of chapas) {
      const pos = buscarRect(ch, pieza);
      if (pos) {
        ch.colocar({ ...pos, id: pieza.id, nombre: pieza.nombre, wReal: pieza.wReal, hReal: pieza.hReal });
        colocada = true;
        break;
      }
    }
    if (colocada) continue;
    if (chapas.length >= maxChapas) {
      noEntran.push(pieza);
      continue;
    }
    const ch = new ChapaRect(chapa.w, chapa.h, margen);
    const pos = buscarRect(ch, pieza);
    if (!pos) {
      noEntran.push(pieza);
      continue;
    }
    ch.colocar({ ...pos, id: pieza.id, nombre: pieza.nombre, wReal: pieza.wReal, hReal: pieza.hReal });
    chapas.push(ch);
  }

  return {
    metodo: 'rectangular',
    chapas: chapas.map((ch, i) => ({
      indice: i + 1,
      w: chapa.w,
      h: chapa.h,
      margen,
      piezas: ch.piezas.map((p) => ({
        id: p.id, nombre: p.nombre, x: p.x, y: p.y, w: p.wReal, h: p.hReal, rot: p.rot ? 90 : 0,
      })),
      areaUsada: ch.areaUsada,
    })),
    noEntran,
  };
}

/* ================================================================== */
/* Motor 2 · Forma real (perfiles + skyline)                          */
/* ================================================================== */

/** Rota una polilínea y la reubica en el origen. */
function rotarPoly(pts, gradosCCW) {
  const a = (gradosCCW * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const rot = pts.map(([x, y]) => [x * c - y * s, x * s + y * c]);
  let minX = Infinity;
  let minY = Infinity;
  for (const [x, y] of rot) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
  }
  return rot.map(([x, y]) => [x - minX, y - minY]);
}

/** Envolvente convexa (marcha de Andrew). Base para el ángulo de mínima área. */
function envolventeConvexa(pts) {
  if (pts.length < 4) return pts.slice();
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cruz = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const abajo = [];
  for (const q of p) {
    while (abajo.length >= 2 && cruz(abajo[abajo.length - 2], abajo[abajo.length - 1], q) <= 0) abajo.pop();
    abajo.push(q);
  }
  const arriba = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (arriba.length >= 2 && cruz(arriba[arriba.length - 2], arriba[arriba.length - 1], q) <= 0) arriba.pop();
    arriba.push(q);
  }
  abajo.pop();
  arriba.pop();
  return abajo.concat(arriba);
}

/** Un disco no gana nada rotando: se detecta por caja casi cuadrada y radio estable. */
function esCasiCircular(pts) {
  if (pts.length < 12) return false;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const lado = Math.max(w, h);
  if (lado <= 0 || Math.abs(w - h) / lado > 0.025) return false;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  let minR = Infinity, maxR = -Infinity, suma = 0;
  for (const [x, y] of pts) {
    const r = Math.hypot(x - cx, y - cy);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
    suma += r;
  }
  const medio = suma / pts.length;
  return medio > 0 && (maxR - minR) / medio < 0.035;
}

/**
 * Pesos del criterio de colocación. Están afuera y con nombre porque se
 * calibraron midiendo cuántas piezas entran en una chapa, no a ojo.
 */
export const PESOS = { y: 1, hueco: 0.45, alto: 0.08 };

/**
 * Descarta las rotaciones que dan el mismo perfil.
 *
 * Un disco es igual girado en cualquier ángulo, y un rectángulo se repite cada
 * 180°: probar ocho rotaciones de un disco es hacer ocho veces exactamente la
 * misma búsqueda. Acá estaba el costo real del anidado, no en el barrido — con
 * 120 discos el cálculo pasó de un segundo a menos de doscientos milisegundos.
 */
function dedupRotaciones(rots) {
  const vistos = new Map();
  const salida = [];
  for (const r of rots) {
    const p = r.perfil;
    // Firma del perfil: dimensiones más unas muestras del piso y del techo.
    // Dos rotaciones con la misma firma se comportan igual al anidar.
    const m = [];
    for (let k = 0; k < 8; k++) {
      const i = Math.min(p.cols - 1, Math.floor((k * p.cols) / 8));
      m.push(p.bottom[i].toFixed(1), p.top[i].toFixed(1));
    }
    const firma = `${p.cols}|${p.w.toFixed(1)}|${p.h.toFixed(1)}|${m.join(',')}`;
    if (vistos.has(firma)) continue;
    vistos.set(firma, true);
    salida.push(r);
  }
  return salida;
}

/** Qué fracción de su rectángulo envolvente ocupa el polígono (0 a 1). */
function llenadoDelRectangulo(pts) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    area += x1 * y2 - x2 * y1;
    if (x1 < minX) minX = x1;
    if (x1 > maxX) maxX = x1;
    if (y1 < minY) minY = y1;
    if (y1 > maxY) maxY = y1;
  }
  const rect = (maxX - minX) * (maxY - minY);
  return rect > 0 ? Math.abs(area / 2) / rect : 1;
}

/**
 * Ángulos que dejan a la pieza en su rectángulo envolvente más chico.
 *
 * Es el mejor candidato de rotación que existe y ninguna tabla de 0/90/180/270
 * lo encuentra: una pieza en diagonal, un ángulo o una escuadra ocupan mucho
 * menos rectángulo girados unos grados. Por el teorema del rectángulo mínimo,
 * ese giro siempre deja un lado de la envolvente convexa apoyado en el borde,
 * así que alcanza con probar el ángulo de cada arista del casco.
 */
export function angulosMinimaArea(pts, cuantos = 2) {
  const casco = envolventeConvexa(pts);
  if (casco.length < 3) return [0];
  const candidatos = [];
  for (let i = 0; i < casco.length; i++) {
    const a = casco[i];
    const b = casco[(i + 1) % casco.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const gradosCCW = -(ang * 180) / Math.PI; // girar la arista a la horizontal
    const c = Math.cos(-ang);
    const s = Math.sin(-ang);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of casco) {
      const X = x * c - y * s;
      const Y = x * s + y * c;
      if (X < minX) minX = X;
      if (X > maxX) maxX = X;
      if (Y < minY) minY = Y;
      if (Y > maxY) maxY = Y;
    }
    candidatos.push({ grados: ((gradosCCW % 360) + 360) % 360, area: (maxX - minX) * (maxY - minY) });
  }
  candidatos.sort((a, b) => a.area - b.area);
  // Se descartan los casi repetidos: girar 0,3° no cambia nada y cuesta igual
  const salida = [];
  for (const c of candidatos) {
    if (salida.some((g) => Math.abs(((g - c.grados + 540) % 360) - 180) > 177)) continue;
    salida.push(c.grados);
    if (salida.length >= cuantos) break;
  }
  return salida;
}

/**
 * Perfil de una pieza: para cada columna de `res` mm, el punto más bajo y el
 * más alto que ocupa. Es la representación que permite "apoyar" una pieza
 * sobre las que ya están colocadas.
 */
function perfilar(pts, res, gapPx, medioSepY = 0) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  const cols = Math.max(1, Math.ceil((maxX - minX) / res));
  const bottom = new Float64Array(cols).fill(Infinity);
  const top = new Float64Array(cols).fill(-Infinity);

  // Se recorre cada arista y se registra su altura en las columnas que cruza.
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const n = Math.max(2, Math.ceil(Math.abs(x2 - x1) / (res / 2)) + 2);
    for (let k = 0; k <= n; k++) {
      const f = k / n;
      const x = x1 + (x2 - x1) * f - minX;
      const y = y1 + (y2 - y1) * f - minY;
      const c = Math.min(cols - 1, Math.max(0, Math.floor(x / res)));
      if (y < bottom[c]) bottom[c] = y;
      if (y > top[c]) top[c] = y;
    }
  }
  // Columnas que ninguna arista tocó (piezas muy finas): se rellenan
  for (let c = 0; c < cols; c++) {
    if (bottom[c] === Infinity) {
      let izq = c - 1;
      let der = c + 1;
      while (izq >= 0 && bottom[izq] === Infinity) izq--;
      while (der < cols && bottom[der] === Infinity) der++;
      const ref = izq >= 0 ? izq : der < cols ? der : -1;
      if (ref < 0) {
        bottom[c] = 0;
        top[c] = maxY - minY;
      } else {
        bottom[c] = bottom[ref];
        top[c] = top[ref];
      }
    }
  }

  // Dilatación por la separación entre piezas: se ensancha el perfil gapPx
  // columnas a cada lado tomando el mínimo del piso y el máximo del techo.
  let bot = bottom;
  let tp = top;
  let colsFinal = cols;
  if (gapPx > 0) {
    colsFinal = cols + 2 * gapPx;
    bot = new Float64Array(colsFinal).fill(Infinity);
    tp = new Float64Array(colsFinal).fill(-Infinity);
    for (let c = 0; c < colsFinal; c++) {
      for (let d = -gapPx; d <= gapPx; d++) {
        const src = c - gapPx + d;
        if (src < 0 || src >= cols) continue;
        if (bottom[src] < bot[c]) bot[c] = bottom[src];
        if (top[src] > tp[c]) tp[c] = top[src];
      }
      if (bot[c] === Infinity) {
        bot[c] = 0;
        tp[c] = 0;
      }
    }
  }

  /* ⚠️ La separación también va hacia ARRIBA y ABAJO. Sólo se dilataban las
     columnas: dos piezas quedaban a la separación de costado pero apoyadas
     una sobre otra con luz CERO. 40 placas de 300×200 salían en filas de
     exactamente 200 mm. El nesting prometía piezas que con 5 mm de luz no
     entran, y el DXF las mandaba pegadas: un corte común que nadie pidió,
     con el calor de las dos piezas sumado. */
  if (medioSepY > 0) {
    for (let c = 0; c < colsFinal; c++) {
      bot[c] -= medioSepY;
      tp[c] += medioSepY;
    }
  }

  return {
    cols: colsFinal,
    bottom: bot,
    top: tp,
    w: maxX - minX,
    h: maxY - minY,
    offsetX: gapPx * res, // dónde queda el origen real de la pieza dentro del perfil
    pts,
  };
}

class ChapaForma {
  constructor(w, h, margen, res, pesos) {
    this.pesos = pesos || PESOS;
    this.w = w;
    this.h = h;
    this.margen = margen;
    this.res = res;
    this.cols = Math.floor((w - 2 * margen) / res);
    this.skyline = new Float64Array(this.cols).fill(0); // altura ocupada por columna
    this.piezas = [];
    this.areaUsada = 0;
    this.altoUtil = h - 2 * margen;
  }

  /**
   * Busca dónde apoyar la pieza.
   *
   * No alcanza con "lo más abajo posible": esa regla sola deja huecos debajo de
   * las piezas irregulares y después nada entra ahí. Se puntúa combinando dos
   * cosas:
   *
   *   · la altura a la que queda (que sea baja),
   *   · el hueco que deja atrapado debajo (que sea chico).
   *
   * Así una pieza prefiere meterse en la concavidad que dejó la anterior antes
   * que apoyarse plana un poco más abajo, que es exactamente lo que hace un
   * operario acomodando piezas a mano.
   */
  buscar(perfil) {
    if (perfil.cols > this.cols) return null;
    return this._barrer(perfil);
  }

  /**
   * Barrido completo, columna por columna.
   *
   * Se probaron dos atajos y los dos se descartaron con medición:
   *   · barrido grueso + refinado: no ahorraba tiempo (el corte temprano de
   *     abajo ya hace ese trabajo) y perdía hasta 9 % de piezas por chapa;
   *   · probar sólo los escalones del perfil: rápido, pero perdía 10 % en
   *     piezas en L y en escuadras, que son las que más importan.
   * El costo real no estaba acá sino en probar rotaciones repetidas: ver
   * `dedupRotaciones`.
   */
  _barrer(perfil) {
    let mejor = null;
    const sky = this.skyline;
    const bot = perfil.bottom;
    const top = perfil.top;
    const n = perfil.cols;

    for (let x = 0; x + perfil.cols <= this.cols; x++) {
      let y = 0;
      for (let i = 0; i < n; i++) {
        const necesita = sky[x + i] - bot[i];
        if (necesita > y) y = necesita;
      }
      // ¿Entra a lo alto? y ¿cuánto hueco deja atrapado debajo?
      let cabe = true;
      let alturaResultante = 0;
      let hueco = 0;
      for (let i = 0; i < n; i++) {
        const techo = y + top[i];
        if (techo > this.altoUtil) {
          cabe = false;
          break;
        }
        if (techo > alturaResultante) alturaResultante = techo;
        hueco += y + bot[i] - sky[x + i];
      }
      if (!cabe) continue;

      const P = this.pesos;
      const puntaje = P.y * y + P.hueco * (hueco / n) + P.alto * alturaResultante;
      if (!mejor || puntaje < mejor.puntaje - 1e-9) mejor = { x, y, puntaje };
      // Apoya en el piso y sin hueco: no existe mejor lugar que ese
      if (mejor.puntaje <= 0.02 * perfil.h) break;
    }
    return mejor;
  }

  colocar(perfil, pos, meta) {
    for (let i = 0; i < perfil.cols; i++) {
      const nueva = pos.y + perfil.top[i];
      if (nueva > this.skyline[pos.x + i]) this.skyline[pos.x + i] = nueva;
    }
    const px = this.margen + pos.x * this.res + perfil.offsetX;
    const py = this.margen + pos.y;
    this.piezas.push({
      ...meta,
      x: px,
      y: py,
      w: perfil.w,
      h: perfil.h,
      poly: perfil.pts.map(([x, y]) => [x + px, y + py]),
    });
    this.areaUsada += meta.areaReal ?? perfil.w * perfil.h;
  }
}

/**
 * El giro y la traslación que llevan la forma ORIGINAL a donde quedó en la
 * chapa: `rotar(grados)` alrededor del origen y después sumar `(dx, dy)`.
 *
 * ⚠️ Vive acá, al lado del motor, a propósito. El DXF de nesting giraba toda
 * pieza con `rot` distinto de cero como si fueran 90°: una pieza que el motor
 * había puesto a 180° o 270° salía en el DXF girada 90°, encimada sobre la de
 * al lado. Con giros libres (45°, 7,5°) era peor. Se corta lo que dice el
 * DXF, no lo que dibuja el visor.
 *
 * Con contorno (`poly`, motor de forma real) la traslación se deduce de un
 * punto que el motor ya colocó: el primero de `poly` es el primero del
 * contorno que se anidó, girado y movido. Recalcularla repitiendo la cuenta
 * del motor sería tener dos cuentas que tarde o temprano dicen cosas
 * distintas. El primer punto de `flattenPath` es el inicio del primer
 * segmento, así que no depende de la tolerancia con que se aplanó.
 *
 * Sin contorno (motor rectangular, piezas metidas en un hueco) la pieza va
 * por su caja: se gira y se apoya la caja exacta en `(x, y)`.
 */
export function colocacionDePieza(shape, p) {
  const grados = p.rot === true ? 90 : Number(p.rot) || 0;
  const a = (grados * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const rotar = ([x, y]) => [x * c - y * s, x * s + y * c];

  if (p.poly?.length) {
    // Misma base que usa `nestFormaReal`: la caja si es multiparte, el
    // contorno exterior si no.
    const ref = esMultiParte(shape) ? rectanguloDe(shapeBBox(shape))[0] : flattenPath(shape.outer, 1)[0];
    const [rx, ry] = rotar(ref);
    return { grados, dx: p.poly[0][0] - rx, dy: p.poly[0][1] - ry };
  }

  const b = shapeBBox(shape);
  const esquinas = rectanguloDe(b).map(rotar);
  // La caja de un contorno girado no es la caja girada salvo a múltiplos de
  // 90°, que es lo único que producen estos dos caminos.
  const minX = Math.min(...esquinas.map((q) => q[0]));
  const minY = Math.min(...esquinas.map((q) => q[1]));
  return { grados, dx: (Number(p.x) || 0) - minX, dy: (Number(p.y) || 0) - minY };
}

function nestFormaReal(items, chapa, opts) {
  const margen = opts.margen ?? 10;
  const sep = opts.separacion ?? 5;
  const maxChapas = opts.maxChapas ?? 200;
  // Resolución del perfil: fina para piezas chicas, gruesa para chapas
  // grandes. 2 mm da buen encastre sin que el cálculo se note.
  const res = opts.resolucion ?? Math.max(1.5, Math.min(4, chapa.w / 900));
  /* Media separación por pieza, hacia los costados (en columnas) Y hacia
     arriba y abajo (en mm). Con `round` la de los costados podía quedar
     corta (8 mm a 3,3 mm por columna daba 6,7); con `ceil` nunca es menos. */
  /* El contorno se aplana en cuerdas, y una cuerda queda ADENTRO del arco: en
     un disco de R200 aplanado a 0,4 mm la pieza de al lado quedaba a 4,65 mm
     en vez de 5. Se aplana fino y se suma esa flecha a la media separación:
     así la luz se cumple contra el arco real, no contra el polígono. */
  const tolAplanado = Math.min(0.1, res / 4);
  const gapPx = Math.max(1, Math.ceil((sep / 2 + tolAplanado) / res - 1e-9));
  const medioSepY = sep / 2 + tolAplanado;

  /**
   * Ángulos a probar. Los múltiplos de 90 son los que el taller acepta sin
   * discutir (la fibra del laminado queda alineada). Los de 45 y los de mínima
   * área encastran mucho mejor las piezas irregulares, pero giran la pieza
   * respecto de la dirección de laminación: se usan sólo si el llamador lo
   * habilita, porque en piezas que se pliegan eso importa.
   */
  const rotaciones = opts.rotaciones ?? (opts.rotacionLibre ? [0, 45, 90, 135, 180, 225, 270, 315] : [0, 90, 180, 270]);

  // Perfiles por pieza y rotación (se calculan una sola vez)
  const catalogo = new Map();
  for (const it of items) {
    // Una pieza de varias partes (un cartel de letras sueltas, un juego que se
    // entrega junto) se anida por su rectángulo envolvente y no por el
    // contorno de una de sus partes: usar sólo `outer` prometería un encastre
    // que en la chapa no existe, porque las otras partes se pisarían con la
    // pieza vecina. Del lado seguro, siempre.
    const base = it.poly
      ? it.poly
      : esMultiParte(it.shape)
        ? rectanguloDe(shapeBBox(it.shape))
        : it.shape
          ? flattenPath(it.shape.outer, tolAplanado)
          : null;
    if (!base) return null; // sin geometría no hay forma real

    // ¿Qué tan "rectangular" es la pieza? Si llena casi todo su rectángulo
    // envolvente, girarla no gana nada y probar ocho ángulos es tiempo tirado.
    const llenado = llenadoDelRectangulo(base);
    const esCasiRectangular = llenado > 0.93;
    const esCircular = esCasiCircular(base);

    let angulos;
    let elegidos = opts.rotacionesPorItem?.[it.id];
    // Sentido de laminado: manda sobre todo lo demás, también sobre los giros
    // que pruebe la búsqueda
    if (it.giros?.length && it.rotable !== false) {
      const sirven = (elegidos || []).filter((g) => it.giros.includes(g));
      elegidos = sirven.length ? sirven : [...it.giros];
    }
    if (it.rotable === false) angulos = [0];
    else if (it.giros?.length) angulos = [...elegidos];
    else if (esCircular) angulos = [0];
    // La búsqueda de `optimizarNesting` prueba juegos de giros por pieza
    else if (elegidos?.length) angulos = [...elegidos];
    else if (esCasiRectangular) angulos = [0, 90];
    else {
      angulos = [...rotaciones];
      if (opts.rotacionLibre) {
        // El giro que deja a la pieza en su rectángulo envolvente más chico, y
        // el mismo girado 90°. En piezas en diagonal o en L esto solo cambia
        // el aprovechamiento más que todo el resto junto.
        for (const a of angulosMinimaArea(base, 2)) {
          for (const extra of [a, (a + 90) % 360]) {
            if (!angulos.some((g) => Math.abs(g - extra) < 3)) angulos.push(extra);
          }
        }
      }
    }

    const rots = dedupRotaciones(angulos.map((g) => ({
      grados: g,
      perfil: perfilar(rotarPoly(base, g), res, gapPx, medioSepY),
    })));
    catalogo.set(it.id, { rots, areaReal: it.areaReal });
  }

  const cola = [];
  for (const it of items) {
    for (let i = 0; i < (it.cantidad || 1); i++) {
      cola.push({ id: it.id, nombre: it.nombre || it.id, w: it.w, h: it.h });
    }
  }
  // El orden en que se colocan cambia mucho el resultado y no hay uno que gane
  // siempre. Se prueban varios y se queda el mejor (ver `nest`).
  const ORDENES = {
    lado: (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h) || b.w * b.h - a.w * a.h,
    area: (a, b) => b.w * b.h - a.w * a.h || Math.max(b.w, b.h) - Math.max(a.w, a.h),
    alto: (a, b) => b.h - a.h || b.w - a.w,
    ancho: (a, b) => b.w - a.w || b.h - a.h,
  };
  const orden = ORDENES[opts.orden] || ORDENES.lado;
  // Con `prioridad` (de la búsqueda) primero va el tipo de pieza que se pide;
  // adentro de cada tipo, el orden de siempre.
  cola.sort(opts.prioridad
    ? (a, b) => (opts.prioridad[a.id] ?? 0) - (opts.prioridad[b.id] ?? 0) || orden(a, b)
    : orden);

  const chapas = [];
  const noEntran = [];

  for (const pieza of cola) {
    const cat = catalogo.get(pieza.id);
    let colocada = false;

    for (const ch of chapas) {
      let mejor = null;
      for (const r of cat.rots) {
        const pos = ch.buscar(r.perfil);
        if (!pos) continue;
        if (!mejor || pos.puntaje < mejor.pos.puntaje - 1e-9) mejor = { pos, r };
      }
      if (mejor) {
        ch.colocar(mejor.r.perfil, mejor.pos, {
          id: pieza.id, nombre: pieza.nombre, rot: mejor.r.grados, areaReal: cat.areaReal,
        });
        colocada = true;
        break;
      }
    }
    if (colocada) continue;
    if (chapas.length >= maxChapas) {
      noEntran.push(pieza);
      continue;
    }

    const ch = new ChapaForma(chapa.w, chapa.h, margen, res, opts.pesos);
    let mejor = null;
    for (const r of cat.rots) {
      const pos = ch.buscar(r.perfil);
      if (!pos) continue;
      if (!mejor || pos.puntaje < mejor.pos.puntaje - 1e-9) mejor = { pos, r };
    }
    if (!mejor) {
      noEntran.push(pieza);
      continue;
    }
    ch.colocar(mejor.r.perfil, mejor.pos, {
      id: pieza.id, nombre: pieza.nombre, rot: mejor.r.grados, areaReal: cat.areaReal,
    });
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
      // Altura realmente ocupada: sirve para saber cuánto retazo útil queda
      alturaOcupada: Math.max(0, ...ch.skyline) + margen,
    })),
    noEntran,
  };
}

/* ================================================================== */
/* Caché de anidados                                                   */
/* ================================================================== */

/**
 * El cotizador recalcula el precio con CADA TECLA, y anidar es lo caro: en un
 * lote de 200 piezas son ~900 ms, contra menos de 1 ms de todo el resto del
 * cálculo. Escribir el nombre del cliente, tocar el margen o agregar una nota
 * no cambia una sola pieza del layout, pero volvía a anidar todo igual.
 *
 * El caché no cambia ningún resultado: ante las mismas entradas devuelve
 * exactamente lo que habría calculado. Sirve para que las teclas que NO tocan
 * la geometría salgan gratis.
 *
 * La clave se arma con TODAS las opciones, no con una lista elegida a mano.
 * Si mañana alguien agrega una opción que cambia el layout y la clave no la
 * mirara, el caché devolvería un anidado viejo con la opción nueva puesta —
 * un error silencioso sobre el número que decide cuántas chapas se compran.
 */
const CACHE_MAX = 80;
const cacheNest = new Map();

/** Firma de un ítem: lo que lo hace distinto a los ojos del anidador. */
function firmaItem(i) {
  const geo = i.shape ? firmaShape(i.shape) : i.poly ? 'p' + i.poly.length + ':' + i.poly.flat().join(',') : '-';
  return [i.id, i.w, i.h, i.cantidad, i.rotable, i.areaReal, geo, (i.giros || []).join(',')].join('|');
}

function claveDeAnidado(items, chapa, opts) {
  // Una función entre las opciones no se puede serializar: sin clave no hay
  // caché, que es lo correcto — mejor lento que devolver algo que no es.
  for (const v of Object.values(opts)) if (typeof v === 'function') return null;
  try {
    return JSON.stringify([items.map(firmaItem), chapa.w, chapa.h, opts]);
  } catch {
    return null; // referencias circulares u otra cosa rara: se calcula y listo
  }
}

/** LRU simple: el más usado se conserva, el más viejo se cae. */
function delCache(clave) {
  if (!cacheNest.has(clave)) return null;
  const v = cacheNest.get(clave);
  cacheNest.delete(clave);
  cacheNest.set(clave, v);
  return v;
}

function alCache(clave, valor) {
  cacheNest.set(clave, valor);
  if (cacheNest.size > CACHE_MAX) cacheNest.delete(cacheNest.keys().next().value);
}

/** Para los tests y para medir. */
export function limpiarCacheNesting() {
  cacheNest.clear();
}

/* ================================================================== */
/* API                                                                 */
/* ================================================================== */

/**
 * @param {Array}  items  [{ id, nombre, w, h, cantidad, rotable, shape?, areaReal? }]
 * @param {Object} chapa  { w, h }
 * @param {Object} opts   { margen, separacion, maxChapas, formaReal, resolucion }
 */
export function nest(items, chapa, opts = {}) {
  const clave = opts.sinCache ? null : claveDeAnidado(items, chapa, opts);
  if (clave) {
    const guardado = delCache(clave);
    if (guardado) return guardado;
  }
  const r = nestSinCache(items, chapa, opts);
  if (clave) alCache(clave, r);
  return r;
}

function nestSinCache(items, chapa, opts = {}) {
  /**
   * El área REAL de cada pieza, para medir el aprovechamiento.
   *
   * ⚠️ Sin esto se usaba el rectángulo envolvente, y el aprovechamiento salía
   * **por encima del 100 %** con cualquier pieza que no fuera rectangular: un
   * trapecio ocupa el 73 % de su envolvente, así que 84 % real se mostraba
   * como 114 %. Un número imposible que además mentía para el lado peligroso
   * — hacía ver el anidado mejor de lo que es, y de ese número salen las
   * chapas a comprar y el retazo que se promete guardar.
   *
   * Se calcula acá y no en cada llamador porque la forma ya está en el ítem:
   * pedirle al que llama que además mande el área es pedirle que se acuerde,
   * y el cotizador no se acordaba.
   */
  items = items.map((i) =>
    i.areaReal != null || !i.shape ? i : { ...i, areaReal: shapeArea(i.shape) }
  );

  const usarForma = opts.formaReal !== false && items.some((i) => i.shape || i.poly);

  /**
   * Multi-arranque: el orden en que se van colocando las piezas cambia el
   * resultado y no hay un orden que gane siempre. Se corre el anidado con
   * varios y se queda el mejor. Cuesta unas milésimas y a veces ahorra una
   * chapa entera, que es plata de verdad.
   *
   * El presupuesto de intentos se recorta con la cantidad de piezas para que
   * el cotizador siga respondiendo mientras se escribe.
   */
  const totalPiezas = items.reduce((a, i) => a + (i.cantidad || 1), 0);

  /**
   * Las variantes SIEMPRE incluyen la conservadora (orden por lado mayor, sólo
   * giros de 90°, criterio de altura pura). Es la que corría antes, y tenerla
   * en la lista garantiza que agregar rotación libre y encaje **nunca deje un
   * resultado peor** que el anterior: si en una pieza no ayudan, gana la vieja.
   *
   * Se midió por qué hace falta: en un trapecio, la elección de rotación pieza
   * por pieza es óptima localmente y peor en el conjunto — entraban 59 piezas
   * contra 69 de la conservadora.
   */
  const conservadora = { orden: 'lado', rotacionLibre: false, pesos: { y: 1, hueco: 0, alto: 0 } };
  const libre = { rotacionLibre: opts.rotacionLibre !== false };

  /**
   * Giro fino: la pieza puede quedar en CUALQUIER ángulo, no sólo en los ocho
   * de 45°.
   *
   * ⚠️ Va como una variante más y no como el comportamiento por defecto, y
   * eso se midió. Darle a cada pieza la libertad de elegir entre 24 ángulos
   * es óptimo pieza por pieza y **peor en conjunto**: en un trapecio entran
   * 74 piezas con paso de 15° contra 85 con paso de 45°, porque la colocación
   * es golosa y la rotación que mejor apoya a una arruina el apoyo de la que
   * sigue.
   *
   * Como variante completa, en cambio, sólo puede ayudar: el anidado entero
   * se corre con ese juego de ángulos y compite contra los demás. Si gana, es
   * porque metió más piezas de verdad.
   */
  const calidad = opts.calidad || 'equilibrada';
  const pasoFino = opts.pasoAngular ?? (calidad === 'maxima' ? 7.5 : 15);
  const anguloFino = [];
  for (let g = 0; g < 360; g += pasoFino) anguloFino.push(g);
  const fina = { ...libre, orden: 'lado', rotaciones: anguloFino };

  let variantes;
  if (opts.orden || opts.pesos) {
    variantes = [{}]; // el llamador fijó la estrategia: se respeta
  } else if (totalPiezas > 400) {
    // Con muchas piezas el giro fino cuesta segundos y el cotizador recalcula
    // con cada tecla: no entra en el presupuesto de tiempo.
    variantes = [conservadora, { ...libre, orden: 'lado' }];
  } else if (totalPiezas > 120) {
    variantes = [conservadora, { ...libre, orden: 'lado' }, { ...libre, orden: 'area' }, fina];
  } else {
    variantes = [
      conservadora,
      { ...libre, orden: 'lado' },
      { ...libre, orden: 'area' },
      { ...libre, orden: 'alto' },
      fina,
    ];
  }

  /* Calidad máxima imita el enfoque de los motores industriales por tiempo:
     no confía en un único orden goloso, compite con más corridas completas.
     Agregar candidatos no puede empeorar el resultado porque `mejorDe`
     conserva siempre la variante conservadora. Se limita por cantidad para
     que 500 piezas no congelen el cotizador. */
  if (calidad === 'maxima' && !opts.orden && !opts.pesos) {
    variantes.push(
      { ...libre, orden: 'ancho' },
      { ...libre, orden: 'alto', pesos: { y: 1, hueco: 0.7, alto: 0.14 } },
      { ...libre, orden: 'area', pesos: { y: 1, hueco: 0.25, alto: 0.18 } },
    );
    if (totalPiezas <= 180) variantes.push({ ...fina, orden: 'area' });
  }

  /**
   * Elige la mejor variante. El orden de criterios importa:
   *
   * 1. Que entren todas las piezas.
   * 2. La menor cantidad de chapas: es plata directa.
   * 3. **Que la ÚLTIMA chapa quede lo más vacía posible.**
   *
   * El tercero es el que hace la diferencia en el taller y antes no existía:
   * el desempate era el área total usada, que es la misma en todas las
   * variantes —las piezas son las mismas— así que nunca desempataba nada y
   * siempre ganaba la primera de la lista.
   *
   * Concentrar las piezas en las primeras chapas y dejar la última lo más
   * libre posible deja **un retazo grande y entero** en vez de varios
   * pedacitos repartidos. Un retazo grande se usa en el próximo trabajo; tres
   * chicos se oxidan en el fondo del taller. Y es exactamente el número que
   * `compras.js` informa como material reutilizable.
   */
  const mejorDe = (cands) => {
    let mejor = null;
    for (const c of cands) {
      if (!c) continue;
      const ultima = c.chapas.length ? c.chapas[c.chapas.length - 1].areaUsada : 0;
      const puntaje =
        (c.noEntran?.length || 0) * 1e15 + c.chapas.length * 1e9 + ultima;
      if (!mejor || puntaje < mejor.puntaje) mejor = { r: c, puntaje };
    }
    return mejor?.r || null;
  };

  let r = null;
  if (usarForma) {
    try {
      r = mejorDe(variantes.map((v) => nestFormaReal(items, chapa, { ...opts, ...v })));
    } catch (e) {
      r = null; // ante cualquier problema, se cae al motor rectangular
    }
  }
  if (!r) {
    r = mejorDe(variantes.map((v) => nestRectangular(items, chapa, { ...opts, ...v })))
      || nestRectangular(items, chapa, opts);
  }

  return cerrarAnidado(r, items, chapa, opts, { calidad, intentos: variantes.length });
}

/**
 * Del resultado crudo de un motor al anidado que usa el resto del sistema:
 * aprovechamientos, área consumida y, al final, las piezas sueltas de la
 * última chapa metidas en los agujeros de las demás.
 */
function cerrarAnidado(r, items, chapa, opts, { calidad, intentos }) {
  const areaChapa = chapa.w * chapa.h;
  const totalPedidas = items.reduce((a, i) => a + (i.cantidad || 1), 0);
  const colocadas = r.chapas.reduce((a, c) => a + c.piezas.length, 0);
  const areaUsadaTotal = r.chapas.reduce((a, c) => a + c.areaUsada, 0);

  const base = {
    metodo: r.metodo,
    resolucion: r.resolucion,
    chapas: r.chapas.map((c) => ({ ...c, aprovechamiento: c.areaUsada / areaChapa })),
    cantidadChapas: r.chapas.length,
    piezasColocadas: colocadas,
    noEntran: (r.noEntran || []).map((p) => ({ id: p.id, nombre: p.nombre, w: p.wReal ?? p.w, h: p.hReal ?? p.h })),
    aprovechamientoGlobal: r.chapas.length ? areaUsadaTotal / (r.chapas.length * areaChapa) : 0,
    // Aprovechamiento de la última chapa: sirve para avisar "agregá 12 piezas
    // más y no te cuesta una chapa extra".
    aprovechamientoUltima: r.chapas.length ? r.chapas[r.chapas.length - 1].areaUsada / areaChapa : 0,
    areaChapa,
    areaConsumidaTotal: areaUsadaTotal,
    piezasPedidas: totalPedidas,
    calidad,
    intentos,
  };

  /**
   * Último paso: meter en los agujeros de las piezas ya colocadas lo que
   * quedó suelto en la chapa final.
   *
   * El material de adentro de un agujero grande **ya está comprado y ya se
   * paga**: si ahí entra una pieza chica, esa pieza sale gratis en material.
   * Medido con 36 bridas de 320 con agujero de 240 más 260 chapitas: de 2
   * chapas a 1, y el aprovechamiento del 32,8 % al 65,6 %.
   *
   * Va al final y no adentro del anidado porque necesita las piezas ya
   * ubicadas para saber dónde caen los agujeros. Y sólo mueve piezas de la
   * ÚLTIMA chapa: es la única que se puede llegar a evitar, y tocar las
   * demás sería reacomodar un anidado que ya está bien.
   */
  if (opts.usarHuecos === false || !items.some((i) => i.shape)) return base;
  try {
    const formas = new Map(items.filter((i) => i.shape).map((i) => [i.id, i.shape]));
    const girosPorItem = Object.fromEntries(items.filter((i) => i.giros?.length).map((i) => [i.id, i.giros]));
    const { resultado } = aprovecharHuecos(base, formas, {
      girosPorItem,
      separacion: opts.separacion,
      resolucion: opts.resolucionHuecos ?? 2,
      minLado: opts.minLadoHueco ?? 25,
    });
    return resultado;
  } catch {
    // Un fallo acá no puede tirar abajo un anidado que ya está bien
    return base;
  }
}

/**
 * Cuántas piezas más entran en la última chapa antes de tener que comprar
 * otra. Es la sugerencia comercial más rentable que puede dar el sistema.
 */
export function piezasExtraSinCosto(items, chapa, opts = {}) {
  if (items.length !== 1) return null;
  const base = items[0];
  const n = base.cantidad || 1;
  const chapasBase = nest([{ ...base, cantidad: n }], chapa, opts).cantidadChapas;
  for (let extra = 1; extra < 300; extra++) {
    const r = nest([{ ...base, cantidad: n + extra }], chapa, opts);
    if (r.cantidadChapas > chapasBase || r.noEntran.length) return extra - 1;
  }
  return 300;
}

/**
 * Lo mismo pero para un lote de varias piezas distintas: cuántas unidades más
 * de CADA una entran sin que haya que comprar otra chapa.
 *
 * Es el número que más plata deja: el material de esa chapa ya está pagado, así
 * que esas piezas extra sólo cuestan tiempo de máquina y gas. Sirve para
 * ofrecerle repuestos al cliente en la misma entrega, o para hacer stock.
 *
 * ⚠️ **No va en el camino del cálculo del precio.** Cada tanteo es un nesting
 * completo, y el cotizador recalcula con cada tecla: metido ahí abajo dejaría
 * la pantalla pegajosa. Se llama a pedido, desde el visor de nesting.
 *
 * La búsqueda es por duplicación y después binaria (≈2·log n tanteos por ítem
 * en vez de n): probar de a uno hasta encontrar el tope costaba cientos de
 * nestings en lotes de piezas chicas.
 */
export function rellenoSinCosto(items, chapa, opts = {}) {
  const tope = opts.maxExtra ?? 500;
  const base = nest(items, chapa, opts);
  if (!base.cantidadChapas || base.noEntran?.length) return [];

  const entra = (k, extra) => {
    const prueba = items.map((it, i) =>
      i === k ? { ...it, cantidad: (it.cantidad || 1) + extra } : it
    );
    const r = nest(prueba, chapa, opts);
    return r.cantidadChapas <= base.cantidadChapas && !r.noEntran?.length;
  };

  const out = [];
  for (let k = 0; k < items.length; k++) {
    if (!entra(k, 1)) continue;

    // Duplicar hasta pasarse, para acotar el rango
    let bajo = 1;
    let alto = 2;
    while (alto <= tope && entra(k, alto)) {
      bajo = alto;
      alto *= 2;
    }
    if (alto > tope) {
      out.push({ id: items[k].id, nombre: items[k].nombre, extra: bajo, tope: true });
      continue;
    }
    // Binaria entre el último que entró y el primero que no
    while (alto - bajo > 1) {
      const medio = Math.floor((bajo + alto) / 2);
      if (entra(k, medio)) bajo = medio;
      else alto = medio;
    }
    out.push({ id: items[k].id, nombre: items[k].nombre, extra: bajo, tope: false });
  }
  return out.sort((a, b) => b.extra - a.extra);
}

/** Cantidad máxima de piezas por chapa. */
export function piezasPorChapa(w, h, chapa, opts = {}) {
  const r = nest([{ id: 'x', w, h, cantidad: 400, ...opts.item }], chapa, { ...opts, maxChapas: 1 });
  return r.chapas[0]?.piezas.length || 0;
}

/**
 * Compara los dos motores sobre el mismo lote. Se usa en la interfaz para
 * mostrar cuánto material ahorra el anidado por forma real.
 */
export function compararMetodos(items, chapa, opts = {}) {
  const rect = nest(items, chapa, { ...opts, formaReal: false });
  const forma = nest(items, chapa, { ...opts, formaReal: true });
  return {
    rectangular: { chapas: rect.cantidadChapas, aprovechamiento: rect.aprovechamientoGlobal },
    formaReal: { chapas: forma.cantidadChapas, aprovechamiento: forma.aprovechamientoGlobal },
    chapasAhorradas: rect.cantidadChapas - forma.cantidadChapas,
    mejoraPct: rect.aprovechamientoGlobal > 0
      ? ((forma.aprovechamientoGlobal - rect.aprovechamientoGlobal) / rect.aprovechamientoGlobal) * 100
      : 0,
  };
}

/* ------------------------------------------------------------------ */
/* Segunda generación: búsqueda sobre el motor de siempre              */
/* ------------------------------------------------------------------ */

/**
 * Generador pseudoaleatorio con semilla (mulberry32). La búsqueda TIENE que
 * ser reproducible: el mismo presupuesto con los mismos datos tiene que dar
 * el mismo layout hoy y mañana, o el número de chapas que se cotizó no es el
 * que la OT corta. Nada de `Math.random()` ni de cortar por reloj.
 */
function azar(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Puntaje de un anidado crudo, de más importante a menos: piezas que no
 * entraron, chapas, área de la última chapa (que quede lo más vacía posible,
 * igual que en `mejorDe`) y, a igualdad de todo eso, la altura que ocupa la
 * última chapa: más baja es una franja de retazo entera más grande.
 */
function puntajeCrudo(r) {
  const ultima = r.chapas[r.chapas.length - 1];
  const alto = ultima ? ultima.alturaOcupada ?? 0 : 0;
  return [r.noEntran?.length || 0, r.chapas.length, Math.round(ultima?.areaUsada ?? 0), Math.round(alto * 10) / 10];
}

function mejorQue(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return true;
    if (a[i] > b[i]) return false;
  }
  return false;
}

const GIROS = [0, 90, 180, 270, 45, 135, 225, 315];

/**
 * Anidado con búsqueda: además de las variantes fijas de `nest()`, prueba
 * combinaciones de giros por pieza, pesos de colocación y orden de los tipos
 * de pieza, y se queda con la mejor. Es el lugar del "algoritmo genético" o
 * del "recocido simulado" de los motores comerciales, hecho como búsqueda
 * local con reinicios sobre el decodificador que ya existe.
 *
 * Tres reglas que no se aflojan:
 *
 * 1. **Nunca peor que `nest()`.** El punto de partida es el resultado de
 *    `nest()` con la misma calidad, y sólo se reemplaza si la búsqueda lo
 *    supera en el puntaje completo. Es la misma garantía que la variante
 *    conservadora en el multi-arranque.
 * 2. **Reproducible.** Semilla fija y cantidad fija de intentos; nunca un
 *    límite por tiempo, que daría layouts distintos según la PC.
 * 3. **Respeta `rotable: false`.** Una pieza que no se puede girar (laminado,
 *    grabado con sentido) no gira por más que la búsqueda lo pida.
 *
 * @param {Object} busqueda  { intentos = 24, semilla = 1 }
 * @returns el mismo objeto que `nest()`, más `busqueda: { intentos, mejoro }`
 */
export function optimizarNesting(items, chapa, opts = {}, busqueda = {}) {
  const intentos = Math.max(0, Math.round(busqueda.intentos ?? 24));
  const base = nest(items, chapa, { ...opts, calidad: opts.calidad || 'maxima' });
  const sinCambio = { ...base, busqueda: { intentos: 0, mejoro: false } };
  if (!intentos || base.metodo !== 'forma real' || opts.formaReal === false) return sinCambio;

  const conArea = items.map((i) =>
    i.areaReal != null || !i.shape ? i : { ...i, areaReal: shapeArea(i.shape) }
  );
  const ids = conArea.map((i) => i.id);
  const rnd = azar(busqueda.semilla ?? 1);
  const elegir = (arr) => arr[Math.floor(rnd() * arr.length)];

  /* Una "solución" son los parámetros con que se corre el decodificador:
     qué giros prueba cada tipo de pieza, los pesos de colocación y en qué
     orden entran los tipos. */
  const aleatoria = () => ({
    giros: Object.fromEntries(ids.map((id) => [id, subconjuntoGiros()])),
    pesos: { y: 1, hueco: Math.round(rnd() * 100) / 100, alto: Math.round(rnd() * 30) / 100 },
    prioridad: Object.fromEntries(ids.map((id) => [id, rnd()])),
    orden: elegir(['lado', 'area', 'alto', 'ancho']),
  });
  function subconjuntoGiros() {
    const n = 1 + Math.floor(rnd() * 4);
    const set = new Set([0]);
    while (set.size < n) set.add(elegir(GIROS));
    return [...set].sort((a, b) => a - b);
  }
  const mutar = (s) => {
    const t = { ...s, giros: { ...s.giros }, pesos: { ...s.pesos }, prioridad: { ...s.prioridad } };
    const que = rnd();
    if (que < 0.45) {
      t.giros[elegir(ids)] = subconjuntoGiros();
    } else if (que < 0.75) {
      t.pesos.hueco = Math.max(0, Math.min(1, Math.round((t.pesos.hueco + (rnd() - 0.5) * 0.4) * 100) / 100));
      t.pesos.alto = Math.max(0, Math.min(0.3, Math.round((t.pesos.alto + (rnd() - 0.5) * 0.12) * 100) / 100));
    } else if (que < 0.9 && ids.length > 1) {
      t.prioridad[elegir(ids)] = rnd();
    } else {
      t.orden = elegir(['lado', 'area', 'alto', 'ancho']);
    }
    return t;
  };
  const correr = (s) => {
    try {
      return nestFormaReal(conArea, chapa, {
        ...opts, rotacionLibre: true, orden: s.orden, pesos: s.pesos,
        rotacionesPorItem: s.giros, prioridad: ids.length > 1 ? s.prioridad : null,
      });
    } catch {
      return null;
    }
  };

  /* Búsqueda local con reinicios: se mejora una solución mutándola de a un
     aspecto; si se estanca, se arranca otra al azar. Se aceptan empates para
     poder cruzar mesetas, que en nesting son la regla: muchas combinaciones
     dan la misma cantidad de chapas. */
  let mejor = null;
  let actual = null;
  let estancado = 0;
  for (let k = 0; k < intentos; k++) {
    const cand = !actual || estancado >= 5 ? aleatoria() : mutar(actual.s);
    if (!actual || estancado >= 5) estancado = 0;
    const r = correr(cand);
    if (!r) continue;
    const p = puntajeCrudo(r);
    if (!actual || !mejorQue(actual.p, p)) {
      if (actual && !mejorQue(p, actual.p)) estancado++;
      else estancado = 0;
      actual = { s: cand, r, p };
    } else {
      estancado++;
    }
    if (!mejor || mejorQue(p, mejor.p)) mejor = { s: cand, r, p };
  }
  /* Además, el motor por mapa de ocupación (`nesting-mapa.js`): mete piezas
     por el costado en la boca de una C, donde el perfil de alturas no llega.
     Es otra candidata, nunca un reemplazo, y sólo cuenta si la geometría
     exacta confirma que nada se toca. */
  const candidatas = [];
  if (mejor) candidatas.push({ r: mejor.r, parametros: mejor.s });
  // Con lotes muy grandes el barrido de la grilla pasa los diez segundos: ahí
  // la búsqueda se queda con el motor de perfil, que escala mejor.
  const totalPiezas = conArea.reduce((a, i) => a + (i.cantidad || 1), 0);
  if (busqueda.mapa !== false && intentos >= 4 && totalPiezas <= 600) {
    const resMapa = Math.max(3, Math.round(chapa.w / 800));
    for (const orden of ['area', 'lado']) {
      try {
        const r = anidarPorMapa(conArea, chapa, { ...opts, orden, resolucion: resMapa });
        if (r && verificarExacto(r, chapa, { margen: opts.margen ?? 10, separacion: opts.separacion ?? 5 })) {
          candidatas.push({ r, parametros: { motor: 'mapa', orden, resolucion: resMapa } });
        }
      } catch {
        // Un fallo del mapa no puede tirar abajo la búsqueda
      }
    }
  }
  if (!candidatas.length) return sinCambio;

  let elegida = null;
  for (const c of candidatas) {
    const cerrado = cerrarAnidado(c.r, conArea, chapa, opts, {
      calidad: base.calidad, intentos: base.intentos + intentos,
    });
    // Se compara ya cerrado (con los huecos aprovechados)
    const p = puntajeCrudo({ chapas: cerrado.chapas, noEntran: cerrado.noEntran });
    if (!elegida || mejorQue(p, elegida.p)) elegida = { cerrado, p, parametros: c.parametros };
  }
  const pb = puntajeCrudo({ chapas: base.chapas, noEntran: base.noEntran });
  if (!mejorQue(elegida.p, pb)) return { ...sinCambio, busqueda: { intentos, mejoro: false } };
  return { ...elegida.cerrado, busqueda: { intentos, mejoro: true, parametros: elegida.parametros } };
}

/**
 * Cuántos intentos de búsqueda según el tamaño del lote. Fijo por cantidad
 * de piezas, nunca por tiempo: así el resultado es el mismo en cualquier PC.
 */
export function intentosDeBusqueda(totalPiezas) {
  if (totalPiezas <= 150) return 40;
  if (totalPiezas <= 400) return 24;
  return 12;
}
