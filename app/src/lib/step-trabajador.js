/**
 * Trabajador que lee el STEP. Vive aparte de la página por dos razones:
 *
 *  1. **Seguridad.** occt-import-js arma sus funciones con `new Function`
 *     (embind), y eso exige 'unsafe-eval'. La página principal NO lo tiene:
 *     el servidor le da ese permiso sólo a ESTE archivo (ver server.js), que
 *     corre sin acceso al DOM ni a la pantalla del cotizador.
 *  2. **Fluidez.** Un STEP grande tarda: en un trabajador no congela el mostrador.
 */
import urlWasm from 'occt-import-js/dist/occt-import-js.wasm?url';
import fabrica from 'occt-import-js';

let occt = null;

self.onmessage = async ({ data }) => {
  try {
    if (!occt) occt = (fabrica.default || fabrica)({ locateFile: () => urlWasm });
    const o = await occt;
    const r = o.ReadStepFile(new Uint8Array(data.bytes), data.parametros);
    self.postMessage({ id: data.id, resultado: r });
  } catch (e) {
    occt = null;
    self.postMessage({ id: data.id, error: e?.message || String(e) });
  }
};
