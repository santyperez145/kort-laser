/**
 * Anidar sobre un retazo IRREGULAR.
 *
 * Lo que sobra de una chapa casi nunca es un rectángulo: es una L, una chapa
 * con una esquina comida. Tratarlo como su caja promete piezas donde no hay
 * material; tratarlo sólo como su mayor rectángulo tira una de las alas.
 *
 * Se hace igual que con los agujeros de una pieza (`huecos.js`): adentro del
 * contorno se buscan varios rectángulos INSCRIPTOS, ya a `margen` del borde y
 * a `separacion` entre sí, y se anida adentro de cada uno con el motor de
 * siempre. Lo que se promete entra siempre. Un anidado optimista se descubre
 * con la máquina cortando y el retazo arruinado.
 *
 * Al final se verifica pieza por pieza que su huella exacta quede adentro de
 * una zona. No debería fallar nunca; si falla, la pieza va a `noEntran`, que
 * es lo conservador.
 */

import { nest } from './nesting.js';
import { contornoDeRetazo, margenExtraRetazo, zonasDeRetazo } from './retazos.js';
import { huella } from './nesting-manual.js';

const TOL = 0.05;

function trasladar(p, dx, dy) {
  return {
    ...p,
    x: p.x + dx,
    y: p.y + dy,
    ...(p.poly ? { poly: p.poly.map(([x, y]) => [x + dx, y + dy]) } : {}),
  };
}

const adentro = (c, z) =>
  c.minX >= z.x - TOL && c.minY >= z.y - TOL && c.maxX <= z.x + z.w + TOL && c.maxY <= z.y + z.h + TOL;

/**
 * @param {Array}  items   como en `nest()`
 * @param {Object} retazo  con `w`, `h` y `recorte` o `contorno`
 * @param {Object} opts    { margen, separacion, maxChapas, ... } como en `nest()`
 * @returns el mismo objeto que `nest()`. Cada chapa trae `contorno` y `zonas`.
 */
export function anidarEnRetazo(items, retazo, opts = {}) {
  const contorno = contornoDeRetazo(retazo);
  // Un retazo medido de una foto trae su error: se suma al margen para que
  // ninguna pieza dependa de un milímetro que la foto no garantiza.
  const margen = (opts.margen ?? 10) + margenExtraRetazo(retazo);
  const separacion = opts.separacion ?? 5;
  const maxChapas = opts.maxChapas ?? 200;
  const zonas = zonasDeRetazo(retazo, { margen, separacion });
  const areaChapa = (() => {
    let a = 0;
    for (let i = 0, j = contorno.length - 1; i < contorno.length; j = i++) {
      a += (contorno[j][0] + contorno[i][0]) * (contorno[j][1] - contorno[i][1]);
    }
    return Math.abs(a / 2);
  })();
  const formas = new Map(items.filter((i) => i.shape).map((i) => [i.id, i.shape]));
  const restan = new Map(items.map((i) => [i.id, i.cantidad || 1]));
  const quedan = () => [...restan.values()].reduce((a, b) => a + b, 0);

  const chapas = [];
  let metodo = 'rectangular';
  while (quedan() > 0 && chapas.length < maxChapas && zonas.length) {
    const piezas = [];
    for (const z of zonas) {
      const pendientes = items
        .map((i) => ({ ...i, cantidad: restan.get(i.id) }))
        .filter((i) => i.cantidad > 0);
      if (!pendientes.length) break;
      // La zona ya está a `margen` del contorno: adentro no va otro margen.
      const r = nest(pendientes, { w: z.w, h: z.h }, { ...opts, margen: 0, maxChapas: 1 });
      if (r.metodo) metodo = r.metodo;
      for (const p of r.chapas[0]?.piezas || []) {
        const q = trasladar(p, z.x, z.y);
        if (!adentro(huella(q, formas.get(q.id)).caja, z)) continue;
        piezas.push(q);
        restan.set(q.id, restan.get(q.id) - 1);
      }
    }
    if (!piezas.length) break;
    const areaUsada = piezas.reduce((a, p) => a + (p.areaReal ?? p.w * p.h), 0);
    chapas.push({
      indice: chapas.length + 1,
      w: retazo.w,
      h: retazo.h,
      margen,
      contorno,
      zonas,
      piezas,
      areaUsada,
      aprovechamiento: areaUsada / areaChapa,
      alturaOcupada: Math.min(retazo.h, Math.max(0, ...piezas.map((p) => huella(p, formas.get(p.id)).caja.maxY)) + margen),
    });
  }

  const noEntran = [];
  for (const it of items) {
    for (let k = 0; k < (restan.get(it.id) || 0); k++) noEntran.push({ id: it.id, nombre: it.nombre, w: it.w, h: it.h });
  }
  const areaConsumidaTotal = chapas.reduce((a, c) => a + c.areaUsada, 0);
  return {
    metodo,
    retazoIrregular: true,
    chapas,
    cantidadChapas: chapas.length,
    piezasColocadas: chapas.reduce((a, c) => a + c.piezas.length, 0),
    noEntran,
    aprovechamientoGlobal: chapas.length ? areaConsumidaTotal / (chapas.length * areaChapa) : 0,
    aprovechamientoUltima: chapas.length ? chapas[chapas.length - 1].areaUsada / areaChapa : 0,
    areaChapa,
    areaConsumidaTotal,
    piezasPedidas: items.reduce((a, i) => a + (i.cantidad || 1), 0),
    zonas,
  };
}
