/**
 * Seguimiento de presupuestos.
 *
 * Un presupuesto mandado y no seguido se pierde solo: el cliente pidió tres
 * precios, el que llamó primero se lo lleva. Y con validez de 10 días y esta
 * inflación, el que se aprueba tarde sin que nadie lo mire es un trabajo a
 * pérdida. Este módulo no manda nada: dice A QUIÉN hay que llamar hoy y por
 * qué, y después mide cuánto se cierra y por qué se pierde.
 *
 * Las fechas de cambio de estado las pone el SERVIDOR (`historialEstados`),
 * no el navegador: "sin respuesta hace 5 días" con un reloj de tablet mal
 * puesto sería un aviso inventado. Un presupuesto viejo sin historial usa su
 * fecha de creación y lo dice (`fechaAproximada`).
 */

const DIA = 86400000;

/** 🟡 Días sin noticias antes de sugerir llamar. Costumbre de mostrador, no un dato medido. */
export const DIAS_SIN_RESPUESTA = 3;
/** Cuántos días antes de vencer se avisa. */
export const DIAS_AVISO_VENCE = 2;
/** Con menos presupuestos decididos que esto, la tasa de cierre se muestra pero no se compara. */
export const MINIMO_DECIDIDOS = 5;

export const MOTIVOS_PERDIDA = [
  { id: 'precio', txt: 'Precio' },
  { id: 'plazo', txt: 'Plazo de entrega' },
  { id: 'otro-taller', txt: 'Lo hizo otro taller' },
  { id: 'proyecto', txt: 'Se cayó el proyecto' },
  { id: 'sin-respuesta', txt: 'Nunca respondió' },
  { id: 'otro', txt: 'Otro' },
];

const GANADOS = new Set(['aprobado', 'facturado']);
const PERDIDOS = new Set(['rechazado', 'vencido']);

const fechaValida = (v) => {
  if (!v) return null;
  const f = new Date(v);
  return Number.isFinite(f.getTime()) ? f : null;
};
const dias = (desde, hasta) => Math.floor((hasta.getTime() - desde.getTime()) / DIA);
const nombreCliente = (p) => String((typeof p?.cliente === 'string' ? p.cliente : p?.cliente?.nombre) || 'Sin cliente').trim();
const totalDe = (p) => Number(p?.resumen?.total) || 0;

function mediana(xs) {
  if (!xs.length) return null;
  const o = [...xs].sort((a, b) => a - b);
  const m = Math.floor(o.length / 2);
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
}

/** Cuándo entró por última vez a un estado, según el servidor. */
function entradaAEstado(p, estado) {
  const h = Array.isArray(p?.historialEstados) ? p.historialEstados : [];
  for (let i = h.length - 1; i >= 0; i--) {
    if (h[i]?.estado === estado) return fechaValida(h[i].fecha);
  }
  return null;
}

/**
 * Cuándo se mandó. Sin historial (presupuestos de antes de este cambio) se
 * toma la fecha del presupuesto, marcada como aproximada.
 */
export function fechaDeEnvio(p) {
  const exacta = entradaAEstado(p, 'enviado');
  if (exacta) return { fecha: exacta, aproximada: false };
  const vieja = fechaValida(p?.fecha) || fechaValida(p?.creado);
  return vieja ? { fecha: vieja, aproximada: true } : null;
}

function ultimoContacto(p) {
  const s = Array.isArray(p?.seguimiento) ? p.seguimiento : [];
  return s.map((x) => fechaValida(x?.fecha)).filter(Boolean).sort((a, b) => b - a)[0] || null;
}

const PRIORIDAD = { agendado: 0, 'vence-pronto': 1, 'sin-respuesta': 2, vencido: 3 };

/**
 * Los presupuestos enviados que hay que mirar hoy, del más urgente al menos.
 *
 * @param {Array} presupuestos
 * @param {{hoy?: Date, validezDias?: number, diasSinRespuesta?: number}} opts
 * @returns {Array<{id, numero, cliente, total, motivo, msg, dias, fechaAproximada, ultimoContacto, contactos}>}
 */
export function pendientesDeSeguimiento(presupuestos = [], opts = {}) {
  const hoy = opts.hoy || new Date();
  const validez = Number(opts.validezDias) > 0 ? Number(opts.validezDias) : 10;
  const sinResp = Number(opts.diasSinRespuesta) > 0 ? Number(opts.diasSinRespuesta) : DIAS_SIN_RESPUESTA;
  const salida = [];

  for (const p of presupuestos) {
    if ((p?.estado || 'borrador') !== 'enviado') continue;
    const envio = fechaDeEnvio(p);
    if (!envio) continue;
    const contacto = ultimoContacto(p);
    const ultimo = contacto && contacto > envio.fecha ? contacto : envio.fecha;
    const proximo = fechaValida(p.proximoContacto);
    const desdeEnvio = dias(envio.fecha, hoy);
    const desdeUltimo = dias(ultimo, hoy);
    const faltanVencer = validez - desdeEnvio;

    let motivo = null;
    let msg = '';
    if (proximo && proximo <= hoy) {
      motivo = 'agendado';
      msg = 'Quedaste en llamarlo hoy.';
    } else if (proximo) {
      continue; // Ya tiene fecha elegida por alguien: no se insiste antes
    } else if (faltanVencer < 0) {
      motivo = 'vencido';
      msg = `Venció hace ${-faltanVencer} día${faltanVencer === -1 ? '' : 's'}. Antes de sostener el precio, abrilo: te dice si sigue cubriendo el costo.`;
    } else if (faltanVencer <= DIAS_AVISO_VENCE) {
      motivo = 'vence-pronto';
      msg = faltanVencer === 0 ? 'Vence hoy.' : `Vence en ${faltanVencer} día${faltanVencer === 1 ? '' : 's'}.`;
    } else if (desdeUltimo >= sinResp) {
      motivo = 'sin-respuesta';
      msg = contacto ? `${desdeUltimo} días desde el último contacto.` : `Mandado hace ${desdeEnvio} días y sin noticias.`;
    }
    if (!motivo) continue;

    salida.push({
      id: p.id,
      numero: p.numero,
      cliente: nombreCliente(p),
      telefono: typeof p.cliente === 'object' ? p.cliente?.telefono || '' : '',
      total: totalDe(p),
      motivo,
      msg,
      dias: desdeEnvio,
      fechaAproximada: envio.aproximada,
      ultimoContacto: contacto ? contacto.toISOString() : null,
      contactos: Array.isArray(p.seguimiento) ? p.seguimiento.length : 0,
    });
  }
  // Mismo motivo: primero la plata más grande, que es la que más duele perder
  return salida.sort((a, b) => PRIORIDAD[a.motivo] - PRIORIDAD[b.motivo] || b.total - a.total);
}

function resumenGrupo(lista) {
  const ganados = lista.filter((p) => GANADOS.has(p.estado));
  const perdidos = lista.filter((p) => PERDIDOS.has(p.estado));
  const abiertos = lista.filter((p) => p.estado === 'enviado');
  const decididos = ganados.length + perdidos.length;
  const montoGanado = ganados.reduce((s, p) => s + totalDe(p), 0);
  const montoPerdido = perdidos.reduce((s, p) => s + totalDe(p), 0);
  const diasCierre = ganados
    .map((p) => {
      const e = fechaDeEnvio(p);
      const a = entradaAEstado(p, 'aprobado');
      return e && !e.aproximada && a ? Math.max(0, (a - e.fecha) / DIA) : null;
    })
    .filter((x) => x != null);
  return {
    enviados: lista.length,
    ganados: ganados.length,
    perdidos: perdidos.length,
    abiertos: abiertos.length,
    montoGanado,
    montoPerdido,
    montoAbierto: abiertos.reduce((s, p) => s + totalDe(p), 0),
    // Sobre los decididos: uno abierto todavía puede ir para cualquier lado
    tasa: decididos ? ganados.length / decididos : null,
    tasaMonto: montoGanado + montoPerdido > 0 ? montoGanado / (montoGanado + montoPerdido) : null,
    diasParaCerrar: mediana(diasCierre),
    confiable: decididos >= MINIMO_DECIDIDOS,
  };
}

/**
 * Cuánto se cierra, con quién y por qué se pierde.
 *
 * Los borradores no cuentan: nunca se mandaron. "Vencido" cuenta como
 * perdido. La tasa va sobre los decididos y se marca `confiable` recién con
 * `MINIMO_DECIDIDOS`: con tres presupuestos, un 33 % no dice nada.
 *
 * @param {Array} presupuestos
 * @param {{desde?: Date, hasta?: Date}} opts  filtra por fecha de envío
 */
export function tasaDeCierre(presupuestos = [], opts = {}) {
  const enRango = presupuestos.filter((p) => {
    const estado = p?.estado || 'borrador';
    if (estado === 'borrador') return false;
    const e = fechaDeEnvio(p);
    if (!e) return false;
    if (opts.desde && e.fecha < opts.desde) return false;
    if (opts.hasta && e.fecha > opts.hasta) return false;
    return true;
  });

  const motivos = new Map();
  for (const p of enRango.filter((x) => PERDIDOS.has(x.estado))) {
    // Un vencido sin motivo cargado es, de hecho, uno que no respondió
    const id = p.motivoPerdida || (p.estado === 'vencido' ? 'sin-respuesta' : 'sin-cargar');
    const m = motivos.get(id) || { id, txt: MOTIVOS_PERDIDA.find((x) => x.id === id)?.txt || 'Sin motivo cargado', cantidad: 0, monto: 0 };
    m.cantidad += 1;
    m.monto += totalDe(p);
    motivos.set(id, m);
  }

  const porNombre = new Map();
  for (const p of enRango) {
    const n = nombreCliente(p);
    if (!porNombre.has(n)) porNombre.set(n, []);
    porNombre.get(n).push(p);
  }
  const clientes = [...porNombre.entries()]
    .map(([cliente, lista]) => ({ cliente, ...resumenGrupo(lista) }))
    .sort((a, b) => b.montoGanado - a.montoGanado || b.enviados - a.enviados);

  const global = resumenGrupo(enRango);
  const hallazgos = [];
  const motivosOrden = [...motivos.values()].sort((a, b) => b.cantidad - a.cantidad);
  if (global.confiable && motivosOrden[0] && motivosOrden[0].id !== 'sin-cargar' && motivosOrden[0].cantidad / global.perdidos >= 0.5) {
    const m = motivosOrden[0];
    hallazgos.push(m.id === 'precio'
      ? `La mitad o más de lo perdido fue por precio (${m.cantidad} de ${global.perdidos}). Antes de bajar el margen, mirá en Rentabilidad qué trabajos rinden por hora de máquina.`
      : `El motivo de pérdida más común es "${m.txt}" (${m.cantidad} de ${global.perdidos}).`);
  }
  const sinCargar = motivos.get('sin-cargar')?.cantidad || 0;
  if (global.perdidos && sinCargar / global.perdidos > 0.3) {
    hallazgos.push(`${sinCargar} de ${global.perdidos} perdidos no tienen motivo cargado: sin eso no se puede saber qué corregir.`);
  }

  return { ...global, motivos: motivosOrden, clientes, hallazgos };
}
