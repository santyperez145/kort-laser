/**
 * Sentido de laminado en el nesting.
 *
 * La chapa sale del laminador con el grano estirado a lo LARGO (en la chapa
 * de proveedor, el lado de 2440 o de 3000). Hay piezas donde eso importa:
 *
 *  - las que se pliegan: la línea de plegado tiene que quedar ATRAVESADA al
 *    grano, o el radio mínimo sube y el aluminio duro se fisura
 *    (`metalurgia.js`);
 *  - las de acero inoxidable satinado o pulido, donde el cepillado tiene que
 *    ir para el mismo lado en todas las piezas de un frente.
 *
 * Al girar una pieza para que entre mejor se le gira el grano. Por eso el
 * ítem puede fijarlo:
 *
 *  - `'x'`: el eje X del dibujo va a lo largo de la chapa → giros 0° y 180°.
 *  - `'y'`: el eje Y del dibujo va a lo largo de la chapa → giros 90° y 270°.
 *  - `'pliegues'`: lo decide la geometría: el grano atravesado a TODOS los
 *    pliegues. Si hay pliegues en las dos direcciones (una bandeja), no hay
 *    un sentido que sirva para todos y se dice; no se elige uno en silencio.
 *
 * 180° no cambia el grano, así que siempre se permite: es lo que deja que dos
 * trapecios encastren de punta y cola.
 */

export const GIROS_LAMINADO = { x: [0, 180], y: [90, 270] };

const TOL_GRADOS = 5;

/**
 * El sentido de laminado que deja todos los pliegues atravesados al grano.
 * @returns {{ sentido: 'x'|'y'|null, motivo?: string }}
 */
export function laminadoPorPliegues(shape) {
  const pliegues = shape?.pliegues || [];
  if (!pliegues.length) return { sentido: null, motivo: 'la pieza no tiene pliegues' };
  let verticales = 0;
  let horizontales = 0;
  let otros = 0;
  for (const p of pliegues) {
    const ang = Math.abs((Math.atan2(p.y2 - p.y1, p.x2 - p.x1) * 180) / Math.PI) % 180;
    if (Math.abs(ang - 90) <= TOL_GRADOS) verticales++;
    else if (ang <= TOL_GRADOS || ang >= 180 - TOL_GRADOS) horizontales++;
    else otros++;
  }
  if (otros) return { sentido: null, motivo: 'hay pliegues en diagonal' };
  if (verticales && horizontales) return { sentido: null, motivo: 'hay pliegues en las dos direcciones: ningún sentido de grano los atraviesa a todos' };
  // Pliegue vertical (a lo largo de Y) → el grano tiene que ir en X
  return { sentido: verticales ? 'x' : 'y' };
}

/**
 * Los giros permitidos para un ítem, o `null` si puede girar libre.
 * @returns {{ giros: number[]|null, sentido: 'x'|'y'|null, aviso?: string }}
 */
export function girosDeLaminado(item, shape = item?.shape) {
  const pedido = item?.laminado;
  if (pedido === 'x' || pedido === 'y') return { giros: GIROS_LAMINADO[pedido], sentido: pedido };
  if (pedido === 'pliegues') {
    const r = laminadoPorPliegues(shape);
    if (r.sentido) return { giros: GIROS_LAMINADO[r.sentido], sentido: r.sentido, porPliegues: true };
    return { giros: null, sentido: null, aviso: `No se fija el sentido de laminado: ${r.motivo}.` };
  }
  return { giros: null, sentido: null };
}

/** ¿El giro `rot` (grados) respeta los giros permitidos? */
export function giroPermitido(rot, giros) {
  if (!giros?.length) return true;
  const g = (((rot === true ? 90 : Number(rot) || 0) % 360) + 360) % 360;
  return giros.some((x) => Math.abs(((x - g + 540) % 360) - 180) < 0.5);
}
