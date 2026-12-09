/** Cliente de la API. Un error del servidor se propaga: nunca se traga. */

import { bytesABase64 } from './formato';

function operarioActual() {
  return (localStorage.getItem('kort-operario') || '').trim();
}

async function pedir(url, opciones = {}) {
  const operario = operarioActual();
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(operario ? { 'X-KORT-Operario': operario } : {}),
    },
    ...opciones,
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  if (!res.ok) {
    let msg = `Error ${res.status}`;
    let codigo = null;
    try {
      const cuerpo = await res.json();
      msg = cuerpo.error || msg;
      codigo = cuerpo.codigo || null;
    } catch {
      /* el servidor devolvió algo que no es JSON: queda el código */
    }
    const error = new Error(msg);
    error.status = res.status;
    error.codigo = codigo;
    // Se perdió el acceso a mitad de uso (cambiaron la clave): la app vuelve
    // a la pantalla de clave en vez de mostrar errores sueltos en cada vista.
    if (codigo === 'clave-requerida') window.dispatchEvent(new CustomEvent('kort-clave-requerida'));
    throw error;
  }
  return res.json();
}

export const api = {
  get: (r, q = '') => pedir(`/api/${r}${q}`),
  post: (r, body) => pedir(`/api/${r}`, { method: 'POST', body }),
  put: (r, body) => pedir(`/api/${r}`, { method: 'PUT', body }),
  del: (r) => pedir(`/api/${r}`, { method: 'DELETE' }),

  /** Guarda un archivo generado en la carpeta `salidas/` del proyecto. */
  guardarArchivo(nombre, datos, carpeta = '') {
    const cuerpo = { nombre, carpeta };
    if (typeof datos === 'string') cuerpo.texto = datos;
    else cuerpo.base64 = bytesABase64(datos);
    return pedir('/api/archivos', { method: 'POST', body: cuerpo });
  },
};
