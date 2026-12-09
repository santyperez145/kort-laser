/**
 * Retazo medido desde una foto.
 *
 * Medir con un metro una L o un sobrante con forma rara lleva diez minutos y
 * se hace mal; sacarle una foto con el celular lleva diez segundos. El
 * problema es que una foto no tiene milímetros y, sacada a mano, tampoco
 * está derecha: lo que está más lejos sale más chico (perspectiva).
 *
 * Por eso la foto se mide contra una REFERENCIA en el mismo plano: un
 * rectángulo de medida conocida apoyado sobre la chapa (una hoja A4, una
 * escuadra, la propia chapa si dos lados son rectos y se midieron). Con sus
 * cuatro esquinas sale una homografía —la transformación exacta entre el
 * plano de la foto y el plano de la chapa— y con ella cada vértice que
 * marca la persona pasa a milímetros reales, corregida la perspectiva.
 *
 * Tres cosas que NO hace, a propósito:
 *  - No adivina la escala. Sin referencia no hay medida.
 *  - No detecta el borde sola. Una chapa sobre un piso de taller brilla, tiene
 *    óxido y sombras; un borde detectado mal da un retazo más grande que el
 *    real y el nesting promete piezas que no entran. Los vértices los marca
 *    alguien que está viendo la chapa.
 *  - No esconde el error. Un clic tiene un par de píxeles de error y un píxel
 *    lejos de la referencia vale varios milímetros. `incertidumbreMM` se
 *    estima moviendo cada esquina de la referencia y cada vértice, y el
 *    nesting la SUMA al margen del retazo (ver `nesting-retazo.js`).
 */

/* ── Álgebra mínima ───────────────────────────────────────────────────── */

/** Resuelve A·x = b (A n×n) por eliminación con pivoteo parcial. */
function resolver(A, b) {
  const n = b.length;
  const M = A.map((fila, i) => [...fila, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let f = c + 1; f < n; f++) if (Math.abs(M[f][c]) > Math.abs(M[p][c])) p = f;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let f = c + 1; f < n; f++) {
      const k = M[f][c] / M[c][c];
      for (let j = c; j <= n; j++) M[f][j] -= k * M[c][j];
    }
  }
  const x = new Array(n).fill(0);
  for (let f = n - 1; f >= 0; f--) {
    let s = M[f][n];
    for (let j = f + 1; j < n; j++) s -= M[f][j] * x[j];
    x[f] = s / M[f][f];
  }
  return x;
}

const mult = (A, B) => A.map((fila) => B[0].map((_, j) => fila.reduce((s, v, k) => s + v * B[k][j], 0)));

/**
 * Normalización de Hartley: centrar y escalar para que la distancia media sea
 * √2. Con píxeles de 4000 y milímetros de 3000 la matriz sin normalizar mezcla
 * números de 1 con números de 10⁷ y pierde dígitos.
 */
function normalizador(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
  const d = pts.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / pts.length || 1;
  const k = Math.SQRT2 / d;
  return { T: [[k, 0, -k * cx], [0, k, -k * cy], [0, 0, 1]], Tinv: [[1 / k, 0, cx], [0, 1 / k, cy], [0, 0, 1]] };
}

/**
 * Homografía que lleva los 4 puntos `origen` a los 4 `destino`.
 * @returns {number[][]|null} matriz 3×3, o null si los puntos son degenerados
 */
export function homografia(origen, destino) {
  if (origen?.length !== 4 || destino?.length !== 4) return null;
  const no = normalizador(origen);
  const nd = normalizador(destino);
  const ap = (T, [x, y]) => [T[0][0] * x + T[0][2], T[1][1] * y + T[1][2]];
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = ap(no.T, origen[i]);
    const [u, v] = ap(nd.T, destino[i]);
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = resolver(A, b);
  if (!h || h.some((v) => !Number.isFinite(v))) return null;
  const Hn = [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
  const H = mult(mult(nd.Tinv, Hn), no.T);
  const s = H[2][2];
  return Math.abs(s) < 1e-15 ? null : H.map((f) => f.map((v) => v / s));
}

/** Aplica la homografía. Devuelve null si el punto cae en el horizonte o detrás. */
export function aplicarHomografia(H, [x, y]) {
  const w = H[2][0] * x + H[2][1] * y + H[2][2];
  if (!(w > 1e-9)) return null;
  return [(H[0][0] * x + H[0][1] * y + H[0][2]) / w, (H[1][0] * x + H[1][1] * y + H[1][2]) / w];
}

/* ── Geometría del polígono ──────────────────────────────────────────── */

function areaFirmada(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return -a / 2;
}

/** Cuatro puntos que forman un cuadrilátero convexo, en cualquier sentido. */
export function esCuadrilateroConvexo(pts) {
  if (pts?.length !== 4) return false;
  let signo = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b, c] = [pts[i], pts[(i + 1) % 4], pts[(i + 2) % 4]];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) return false;
    if (signo && Math.sign(z) !== signo) return false;
    signo = Math.sign(z);
  }
  return true;
}

function cruzan(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** ¿Algún par de lados no vecinos se cruza? Un "moño" no es un retazo. */
export function seAutoCruza(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (cruzan(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

/**
 * Gira el contorno para que su lado más largo quede horizontal y lo lleva al
 * origen. La referencia puede estar torcida respecto del retazo; sin girarlo,
 * una franja larga quedaría en diagonal y su caja sería el doble de grande.
 */
function enderezarContorno(pts) {
  let mejor = 0;
  let ang = 0;
  for (let i = 0; i < pts.length; i++) {
    const [a, b] = [pts[i], pts[(i + 1) % pts.length]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > mejor) { mejor = l; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  }
  const c = Math.cos(-ang);
  const s = Math.sin(-ang);
  let girado = pts.map(([x, y]) => [x * c - y * s, x * s + y * c]);
  if (areaFirmada(girado) < 0) girado = girado.reverse();
  const minX = Math.min(...girado.map((p) => p[0]));
  const minY = Math.min(...girado.map((p) => p[1]));
  // Al décimo de milímetro: más decimales serían precisión que la foto no tiene
  return girado.map(([x, y]) => [Math.round((x - minX) * 10) / 10, Math.round((y - minY) * 10) / 10]);
}

/* ── API ──────────────────────────────────────────────────────────────── */

/** Error de un clic, en píxeles de la imagen. 🟡 estimado: dedo o mouse sobre una foto de celular. */
export const ERROR_CLIC_PX = 2;

/** Por encima de esto se avisa: el margen normal del retazo (10 mm) ya no lo cubre. */
export const INCERTIDUMBRE_ALTA_MM = 10;

/**
 * Mide un retazo en una foto.
 *
 * @param {Object} datos
 * @param {Array<[number,number]>} datos.referencia  4 esquinas en píxeles, en
 *   orden: abajo-izq, abajo-der, arriba-der, arriba-izq del rectángulo conocido
 * @param {number} datos.refW  ancho real de la referencia (mm), lado 1→2
 * @param {number} datos.refH  alto real de la referencia (mm), lado 2→3
 * @param {Array<[number,number]>} datos.vertices  esquinas del retazo, en píxeles, en orden
 * @param {number} [datos.errorClicPx]
 * @returns {{contorno, w, h, areaMM2, incertidumbreMM, avisos, errores}}
 */
export function medirRetazoEnFoto({ referencia, refW, refH, vertices, errorClicPx = ERROR_CLIC_PX } = {}) {
  const errores = [];
  const avisos = [];
  const fin = (extra = {}) => ({ contorno: null, w: 0, h: 0, areaMM2: 0, incertidumbreMM: null, avisos, errores, ...extra });

  if (!(refW > 0) || !(refH > 0)) errores.push('Falta la medida real de la referencia: sin ella la foto no tiene milímetros.');
  if (referencia?.length !== 4) errores.push('Marcá las 4 esquinas de la referencia.');
  else if (!esCuadrilateroConvexo(referencia)) errores.push('Las 4 esquinas de la referencia no forman un cuadrilátero: marcalas en orden, siguiendo el borde.');
  if (!(vertices?.length >= 3)) errores.push('Marcá al menos 3 esquinas del retazo.');
  if (errores.length) return fin();

  const plano = [[0, 0], [refW, 0], [refW, refH], [0, refH]];
  const H = homografia(referencia, plano);
  if (!H) { errores.push('No se pudo calcular la perspectiva con esa referencia.'); return fin(); }

  const enMM = (Hm) => vertices.map((p) => aplicarHomografia(Hm, p));
  const base = enMM(H);
  if (base.some((p) => !p)) {
    errores.push('Hay esquinas del retazo marcadas más allá del horizonte de la foto. Sacala más de arriba.');
    return fin();
  }
  if (seAutoCruza(base)) {
    errores.push('El contorno se cruza a sí mismo: marcá las esquinas en orden, siguiendo el borde.');
    return fin();
  }
  const area = Math.abs(areaFirmada(base));
  if (area < 100) { errores.push('El retazo marcado no tiene superficie.'); return fin(); }

  /* Incertidumbre: lo que se mueve cada vértice si una esquina de la
     referencia o el propio vértice se marcó `errorClicPx` corrido. Se toma
     el peor caso de cada fuente y se suman: es una cota, no un promedio. */
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let porReferencia = 0;
  for (let i = 0; i < 4; i++) {
    for (const [dx, dy] of dirs) {
      const ref = referencia.map((p, k) => (k === i ? [p[0] + dx * errorClicPx, p[1] + dy * errorClicPx] : p));
      const Hp = homografia(ref, plano);
      const movidos = Hp ? enMM(Hp) : null;
      if (!movidos || movidos.some((p) => !p)) { porReferencia = Infinity; continue; }
      for (let k = 0; k < base.length; k++) {
        porReferencia = Math.max(porReferencia, Math.hypot(movidos[k][0] - base[k][0], movidos[k][1] - base[k][1]));
      }
    }
  }
  let porVertice = 0;
  for (const v of vertices) {
    const o = aplicarHomografia(H, v);
    for (const [dx, dy] of dirs) {
      const m = aplicarHomografia(H, [v[0] + dx * errorClicPx, v[1] + dy * errorClicPx]);
      porVertice = m ? Math.max(porVertice, Math.hypot(m[0] - o[0], m[1] - o[1])) : Infinity;
    }
  }
  const incertidumbre = porReferencia + porVertice;
  if (!Number.isFinite(incertidumbre)) {
    errores.push('La perspectiva es demasiado fuerte para medir con esa referencia. Sacá la foto más de arriba.');
    return fin();
  }

  const contorno = enderezarContorno(base);
  const w = Math.max(...contorno.map((p) => p[0]));
  const h = Math.max(...contorno.map((p) => p[1]));
  const incertidumbreMM = Math.ceil(incertidumbre * 2) / 2;

  // Una duda de más de un cuarto del lado corto no es una medida: con el
  // margen sumado no quedaría nada útil, y lo que quedara sería de suerte.
  if (incertidumbreMM > Math.min(w, h) / 4) {
    errores.push(`Con esa referencia la medida puede estar corrida ${incertidumbreMM} mm: no sirve. ` +
      'Usá una referencia más grande (una hoja A4 o la escuadra larga) cerca del centro del retazo, o sacá la foto más de arriba.');
    return fin({ incertidumbreMM });
  }
  if (incertidumbreMM > INCERTIDUMBRE_ALTA_MM) {
    avisos.push({
      nivel: 'aviso',
      msg: `La medida puede estar corrida hasta ${incertidumbreMM} mm. Se suma al margen del retazo para no prometer piezas que no entran; ` +
        'con una referencia más grande o una foto más de arriba se pierde menos material.',
    });
  }
  const diagRef = Math.hypot(refW, refH);
  if (Math.max(w, h) > 4 * diagRef) {
    avisos.push({
      nivel: 'info',
      msg: `El retazo es más de cuatro veces la referencia: un error chico en las esquinas de la referencia se agranda en los bordes lejanos. Ya está contado en la incertidumbre.`,
    });
  }
  if (Math.max(w, h) > 3200) {
    avisos.push({ nivel: 'aviso', msg: `Salió de ${Math.round(w)} × ${Math.round(h)} mm, más grande que una chapa de 3000. Revisá la medida de la referencia.` });
  }
  avisos.push({
    nivel: 'info',
    msg: 'Medida tomada de una foto. Antes de cortar una pieza justa, verificá con el metro el lado que importa.',
  });

  return {
    contorno,
    w,
    h,
    areaMM2: Math.abs(areaFirmada(contorno)),
    incertidumbreMM,
    avisos,
    errores,
  };
}
