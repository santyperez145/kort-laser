/**
 * Lectura de STEP con Open CASCADE compilado a WebAssembly (occt-import-js),
 * en un trabajador aparte (ver step-trabajador.js).
 *
 * Se carga recién cuando alguien abre un STEP: son ~8 MB de wasm que el
 * cotizador normal no tiene por qué bajar al arrancar. Todo se empaqueta en
 * web-dist/ y se sirve desde la máquina del taller: nada de CDN.
 *
 * Licencia: occt-import-js y Open CASCADE son LGPL-2.1. Se usan sin
 * modificar y como archivos aparte del resto de la interfaz, que es lo que
 * la LGPL pide para poder reemplazarlos.
 */
import { PARAMETROS_MALLA } from '@core/step-plano.js';

let trabajador = null;
let siguiente = 1;
const pendientes = new Map();

function obtener() {
  if (!trabajador) {
    trabajador = new Worker(new URL('./step-trabajador.js', import.meta.url), { type: 'module', name: 'step' });
    trabajador.onmessage = ({ data }) => {
      const p = pendientes.get(data.id);
      if (!p) return;
      pendientes.delete(data.id);
      if (data.error) p.reject(new Error(data.error));
      else p.resolve(data.resultado);
    };
    trabajador.onerror = (e) => {
      for (const p of pendientes.values()) p.reject(new Error(e.message || 'El lector de STEP no arrancó.'));
      pendientes.clear();
      trabajador?.terminate();
      trabajador = null;
    };
  }
  return trabajador;
}

/** @returns la salida de ReadStepFile: { success, meshes, root } */
export async function leerArchivoSTEP(file) {
  const bytes = await file.arrayBuffer();
  const id = siguiente++;
  return new Promise((resolve, reject) => {
    pendientes.set(id, { resolve, reject });
    obtener().postMessage({ id, bytes, parametros: PARAMETROS_MALLA }, [bytes]);
  });
}
