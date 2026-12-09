/**
 * Registro de adaptadores de la pasarela.
 *
 * Todos hablan el mismo idioma hacia adentro: `leer()` devuelve valores por
 * ruta y `armarMuestra()` los convierte en el contrato `kort.telemetria.v2`.
 * Ningún dialecto de controlador llega a la interfaz.
 *
 * Todos son de SÓLO LECTURA. Un adaptador que necesite escribir algo en el
 * CNC no entra en este registro.
 *
 * ⚠️ OPC UA y MTConnect están ANOTADOS y no implementados a propósito: el
 * modelo de controlador del taller todavía no está confirmado. Escribir el
 * cliente contra un servidor imaginario daría un adaptador que "anda" en los
 * tests y falla con la máquina real. Se implementan cuando haya controlador,
 * nodos/dispositivo y una sesión de prueba contra el equipo.
 */

import { crearAdaptadorModbus } from './modbus-tcp.js';

const pendiente = (nombre, falta) => () => {
  throw new Error(
    `El adaptador "${nombre}" todavía no está implementado.\n` +
    `Falta: ${falta}.\n` +
    'Mientras tanto, si la fuente expone Modbus TCP, usá "adaptador": "modbus-tcp".'
  );
};

export const ADAPTADORES = {
  'modbus-tcp': crearAdaptadorModbus,
  opcua: pendiente('opcua', 'confirmar marca/modelo del control, endpoint, política de seguridad y los NodeId de estado, programa y posición'),
  mtconnect: pendiente('mtconnect', 'confirmar que el control tiene agente MTConnect, su URL y los dataItemId del dispositivo'),
};

export function crearAdaptador(cfg, opciones) {
  const nombre = cfg.adaptador || 'modbus-tcp';
  const fabrica = ADAPTADORES[nombre];
  if (!fabrica) throw new Error(`Adaptador desconocido: "${nombre}". Opciones: ${Object.keys(ADAPTADORES).join(', ')}.`);
  return fabrica(cfg, opciones);
}
