/**
 * Búsqueda de nesting en un hilo aparte.
 *
 * `optimizarNesting()` corre decenas de anidados completos: segundos de
 * cálculo. En el hilo de la interfaz congelaría el cotizador entero; acá el
 * mostrador sigue respondiendo y el botón muestra que está trabajando.
 * El núcleo es el mismo que corre en Node: este archivo sólo lo envuelve.
 */
import { optimizarNesting } from '@core/nesting.js';

self.onmessage = (e) => {
  const { items, chapa, opts, busqueda } = e.data;
  try {
    const r = optimizarNesting(items, chapa, opts, busqueda);
    self.postMessage({ ok: true, r });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err?.message || err) });
  }
};
