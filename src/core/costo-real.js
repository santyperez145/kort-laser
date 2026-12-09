/**
 * KORT - Costo real por orden de trabajo
 *
 * El cotizador dice cuánto DEBERÍA costar un trabajo. Esto dice cuánto costó,
 * con lo que el taller registró al hacerlo: las chapas físicas que confirmó,
 * los minutos de máquina que anotó y lo que pagó afuera.
 *
 * ⚠️ **Dos desvíos, nunca uno.** Con la inflación argentina, "costó más de lo
 * previsto" puede querer decir dos cosas opuestas:
 *
 *   - CONSUMO: se gastó más chapa o más horas. Es eficiencia del taller (o
 *     una cotización optimista) y se corrige en el taller o en el cotizador.
 *   - PRECIO: se gastó lo mismo, pero la chapa o la hora subieron entre que
 *     se aprobó y se cerró. Se corrige con vigencia y anticipo, no en el taller.
 *
 * Mezclarlos hace que un mes de inflación parezca un taller que trabaja mal.
 * Por eso cada rubro se valoriza dos veces: las cantidades reales a los
 * precios CONGELADOS al aprobar (desvío de consumo) y las mismas cantidades a
 * los precios de HOY (desvío de precio, que es la diferencia entre las dos).
 *
 * ⚠️ **Un rubro sin dato es "—", no el previsto.** Rellenar con lo cotizado
 * daría desvío cero, que es exactamente la conclusión tranquilizadora que no
 * se puede sacar sin medir. El total queda marcado `completo: false` y dice
 * qué falta. Misma regla que el "—" de `vigencia.js`.
 *
 * Lo mismo que `explicacion.js` y `compras.js`: esto no cotiza nada. Lee la
 * foto que el cotizador guardó y la multiplica por cantidades medidas.
 */

const nz = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const pos = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0);

export const RUBROS = [
  ['material', 'Material'],
  ['corte', 'Corte (láser / guillotina)'],
  ['gas', 'Gas de asistencia'],
  ['plegado', 'Plegado'],
  ['manual', 'Repaso manual (micro-uniones)'],
  ['externos', 'Acabados, procesos e ingeniería'],
];

/* ------------------------------------------------------------------ */
/* Foto del costo previsto                                            */
/* ------------------------------------------------------------------ */

/**
 * Fotografía del costo previsto, por ítem y por rubro, con las tasas y
 * precios unitarios con que se calculó. Se guarda con el presupuesto y la OT
 * la hereda al aprobar, igual que `planProduccion`: cambiar después un precio
 * no puede mover lo que se previó para un trabajo ya vendido.
 *
 * Las TASAS se guardan aparte de los montos porque el costo real se arma con
 * cantidades reales × tasa de entonces. Sin la tasa sólo se podría escalar el
 * monto, y eso no distingue consumo de precio.
 *
 * @param {Object} cotizacion lo que devuelve `cotizarPresupuesto()`
 * @param {Array}  itemsOriginales los ítems tal como se cargaron
 */
export function fotoCostoPrevisto(cotizacion, itemsOriginales = []) {
  const items = [];
  const precioKg = {};
  const precioGasM3 = {};
  let costoHoraLaser = 0, costoHoraPlegadora = 0, costoHoraGuillotina = 0;

  (cotizacion?.items || []).forEach((r, indice) => {
    if (!r || r.error || !r.costos) return;
    const c = r.costos;
    const original = itemsOriginales[indice] || {};
    const guillotina = c.proceso === 'guillotina';
    const n = r.nesting;
    const materialId = r.material?.id || original.materialId || '';

    if (materialId && pos(r.material?.precioKg)) precioKg[materialId] = r.material.precioKg;
    if (c.gasTipo && pos(c.precioGasM3)) precioGasM3[c.gasTipo] = c.precioGasM3;
    if (pos(c.costoHoraLaser)) costoHoraLaser = c.costoHoraLaser;
    if (pos(r.plegado?.costoHora?.total)) costoHoraPlegadora = r.plegado.costoHora.total;
    if (pos(c.guillotina?.horaGuillotina)) costoHoraGuillotina = c.guillotina.horaGuillotina;

    const corte = nz(c.corte) + nz(c.preparacion);
    /* La guillotina no expone segundos comparables con el láser: se
       despejan del costo y su tasa, que es como se calcularon. */
    const tasaGuillotina = pos(c.guillotina?.horaGuillotina) || costoHoraGuillotina;
    const segundosCorte = guillotina
      ? (tasaGuillotina > 0 ? (corte / tasaGuillotina) * 3600 : 0)
      : nz(r.corte?.tTotal);

    items.push({
      itemIndice: indice,
      nombre: r.nombre || original.nombre || `Pieza ${indice + 1}`,
      cantidad: r.cantidad,
      materialId,
      espesor: r.espesor,
      materialCliente: c.materialDelCliente === true,
      proceso: guillotina ? 'guillotina' : 'laser',
      // Mismo criterio de clave que `crearPlanProduccion`: así el material
      // confirmado en el taller se encuentra con lo que se previó para él.
      programaId: !guillotina && n?.layout?.length ? (n.compartido ? `grupo:${n.grupo}` : `item:${indice}`) : null,
      gasTipo: guillotina ? null : c.gasTipo || null,
      segundos: {
        corte: segundosCorte,
        plegado: nz(r.plegado?.tTotal),
        manual: nz(r.tiempos?.microUniones),
      },
      costos: {
        material: nz(c.material),
        corte,
        gas: nz(c.gas),
        plegado: nz(c.plegado),
        manual: nz(c.microUniones),
        externos: nz(c.acabado) + nz(c.procesos) + nz(c.ingenieria),
        total: nz(c.total),
      },
    });
  });

  return {
    version: 1,
    creado: new Date().toISOString(),
    items,
    tasas: { precioKg, precioGasM3, costoHoraLaser, costoHoraPlegadora, costoHoraGuillotina },
    resumen: {
      costo: nz(cotizacion?.resumen?.costo),
      subtotal: nz(cotizacion?.resumen?.subtotal),
      tiempoProduccion: nz(cotizacion?.resumen?.tiempoProduccion),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Precios de hoy                                                     */
/* ------------------------------------------------------------------ */

/**
 * Las mismas tasas que guarda la foto, pero con los datos cargados hoy.
 * Recibe las tasas ya calculadas (el cotizador las tiene a mano) para no
 * duplicar acá la cuenta de costo horario.
 */
export function tasasDeHoy({ materiales = [], config = {}, costoHoraLaser, costoHoraPlegadora, costoHoraGuillotina } = {}) {
  const precioKg = {};
  for (const m of materiales) if (m?.id && pos(m.precioKg)) precioKg[m.id] = m.precioKg;
  const precioGasM3 = {};
  for (const [gas, v] of Object.entries(config?.produccion?.gases || {})) if (pos(v)) precioGasM3[gas] = v;
  return {
    precioKg, precioGasM3,
    costoHoraLaser: pos(costoHoraLaser),
    costoHoraPlegadora: pos(costoHoraPlegadora),
    costoHoraGuillotina: pos(costoHoraGuillotina),
  };
}

/* ------------------------------------------------------------------ */
/* Material consumido                                                 */
/* ------------------------------------------------------------------ */

/**
 * Kilos de chapa que salieron del stock del taller por cada programa, según
 * las chapas físicas confirmadas en el taller.
 *
 * - `chapa-nueva` y `retazo`: cuenta la chapa física entera que entró a la
 *   máquina. Lo que no vuelve al stock es consumo, aunque sea esqueleto: el
 *   esqueleto se vende como chatarra, no como chapa.
 * - Se descuenta sólo la franja que efectivamente volvió al stock
 *   (`guardarRetazo`). Una franja útil que nadie guardó también es consumo.
 * - `cliente`: no sale del taller y cuenta cero.
 *
 * Si falta confirmar alguna chapa del programa, el programa queda
 * incompleto: contar la mitad de las chapas daría un consumo menor al real.
 */
export function materialConsumido(orden, materiales = []) {
  const programas = [];
  for (const p of orden?.planProduccion?.programas || []) {
    const ep = orden?.taller?.corte?.programas?.[p.id];
    const confirmadas = ep?.chapas || {};
    const mat = materiales.find((m) => m.id === p.materialId);
    const densidad = nz(mat?.densidad);
    const esp = nz(p.espesor);
    /* Programa cortado en una tanda con otras OT: la OT consumió su parte de
       cada chapa física, por el área que ocupan sus piezas (`tandas.js`).
       Incompleto hasta que se confirmen todas las chapas de la tanda en las
       que tiene piezas. */
    if (ep?.tanda) {
      const ct = ep.consumoTanda || { chapas: 0, confirmadas: 0, partes: [] };
      let kgT = 0, devT = 0;
      for (const parte of ct.partes || []) {
        kgT += nz(parte.fraccion) * (nz(parte.medidas?.w) * nz(parte.medidas?.h) * esp * densidad) / 1e6;
        if (parte.guardarRetazo && parte.retazo?.util) {
          devT += nz(parte.fraccion) * (nz(parte.retazo.w) * nz(parte.retazo.h) * esp * densidad) / 1e6;
        }
      }
      programas.push({
        programaId: p.id, materialId: p.materialId, espesor: esp,
        chapas: nz(ct.chapas), confirmadas: nz(ct.confirmadas), delCliente: 0,
        kgBrutos: kgT, kgDevueltos: devT, kgNetos: Math.max(0, kgT - devT),
        completo: nz(ct.chapas) > 0 && nz(ct.confirmadas) === nz(ct.chapas),
        sinDensidad: !(densidad > 0),
        tanda: ep.tanda,
      });
      continue;
    }
    const total = (p.layout || []).length;
    let kg = 0, kgDevueltos = 0, confirmadasN = 0, delCliente = 0;
    for (let ci = 0; ci < total; ci++) {
      const ch = confirmadas[ci];
      if (!ch) continue;
      confirmadasN++;
      if (ch.origen === 'cliente') { delCliente++; continue; }
      kg += (nz(ch.medidas?.w) * nz(ch.medidas?.h) * esp * densidad) / 1e6;
      if (ch.guardarRetazo && ch.retazo?.util) {
        kgDevueltos += (nz(ch.retazo.w) * nz(ch.retazo.h) * esp * densidad) / 1e6;
      }
    }
    programas.push({
      programaId: p.id, materialId: p.materialId, espesor: esp,
      chapas: total, confirmadas: confirmadasN, delCliente,
      kgBrutos: kg, kgDevueltos, kgNetos: Math.max(0, kg - kgDevueltos),
      completo: total > 0 && confirmadasN === total,
      sinDensidad: !(densidad > 0),
    });
  }
  return programas;
}

/* ------------------------------------------------------------------ */
/* Tiempos reales                                                     */
/* ------------------------------------------------------------------ */

/**
 * Segundos reales por proceso. Prefiere el desglose (`real.porProceso`).
 *
 * Con sólo el total anotado al cerrar (lo que existía antes) se puede
 * atribuir únicamente si la OT tiene UN proceso con tiempo previsto: si tiene
 * corte y plegado, repartir el total en proporción a lo previsto daría
 * desvíos idénticos por construcción, y eso no es una medición.
 */
function tiemposReales(real, previstos) {
  const pp = real?.porProceso;
  const salida = {};
  if (pp && typeof pp === 'object') {
    for (const k of ['corte', 'plegado', 'manual']) {
      if (typeof pp[k] === 'number' && isFinite(pp[k]) && pp[k] >= 0) salida[k] = { segundos: pp[k], fuente: real?.fuente === 'telemetria' && k === 'corte' ? 'telemetria' : 'medido' };
    }
    return salida;
  }
  const total = pos(real?.segundos);
  if (!total) return salida;
  const conTiempo = Object.entries(previstos).filter(([, s]) => s > 0).map(([k]) => k);
  if (conTiempo.length === 1) salida[conTiempo[0]] = { segundos: total, fuente: 'medido' };
  return salida;
}

/* ------------------------------------------------------------------ */
/* Comparación                                                        */
/* ------------------------------------------------------------------ */

function rubro(clave, previsto, consumo, hoy, fuente, detalle = '') {
  const nombre = RUBROS.find(([k]) => k === clave)?.[1] || clave;
  const hay = consumo != null;
  return {
    clave, nombre, previsto,
    real: hay ? consumo : null,
    realHoy: hay ? hoy : null,
    desvioConsumo: hay ? consumo - previsto : null,
    desvioPrecio: hay ? hoy - consumo : null,
    desvioPct: hay && previsto > 0 ? ((consumo - previsto) / previsto) * 100 : null,
    fuente: hay ? fuente : 'sin-dato',
    detalle,
  };
}

const ratio = (hoy, entonces) => (entonces > 0 && hoy > 0 ? hoy / entonces : 1);

/**
 * Previsto vs real de una OT, por rubro.
 *
 * @param {Object} orden  con `costoPrevisto`, `planProduccion`, `taller`, `real`
 * @param {Object} ctx    { materiales, hoy: tasasDeHoy(...) }
 */
export function costoRealDeOrden(orden, { materiales = [], hoy = null } = {}) {
  const foto = orden?.costoPrevisto;
  const real = orden?.real || {};
  const horasReales = pos(real.segundos) / 3600 || null;
  const subtotal = nz(orden?.resumen?.subtotal);

  /* OT aprobada antes de que existiera la foto: sólo se puede comparar el
     total de horas. Se dice así en vez de inventar un desglose. */
  if (!foto?.items?.length) {
    const costo = nz(orden?.resumen?.costo);
    return {
      modo: 'parcial', completo: false, rubros: [],
      faltan: ['La OT se aprobó antes de guardar el costo previsto por rubro.'],
      previsto: { costo, utilidad: subtotal - costo, horas: nz(orden?.resumen?.tiempoProduccion) / 3600 },
      real: null, horasReales, subtotal,
    };
  }

  const t0 = foto.tasas || {};
  const th = hoy || t0;
  const items = foto.items;
  const suma = (f) => items.reduce((a, it) => a + nz(f(it)), 0);
  const faltan = [];
  const rubros = [];

  /* --- Material ------------------------------------------------------ */
  {
    const previsto = suma((it) => it.costos.material);
    const consumo = materialConsumido(orden, materiales);
    const enProgramas = new Set(consumo.map((p) => p.programaId));
    // Ítems que no pasan por un programa de láser (guillotina, sin layout):
    // no hay chapa confirmada con la que medirlos.
    const sueltos = items.filter((it) => !it.materialCliente && it.costos.material > 0 && !(it.programaId && enProgramas.has(it.programaId)));
    const incompletos = consumo.filter((p) => !p.completo || p.sinDensidad);
    if (sueltos.length) faltan.push(`Material de ${sueltos.map((x) => x.nombre).join(', ')}: no pasa por un programa de chapa confirmable.`);
    for (const p of incompletos) {
      faltan.push(p.sinDensidad
        ? `Material del programa ${p.programaId}: el material no tiene densidad cargada.`
        : `Material del programa ${p.programaId}: confirmadas ${p.confirmadas} de ${p.chapas} chapas.`);
    }
    if (!sueltos.length && !incompletos.length && (consumo.length || previsto === 0)) {
      let real = 0, realHoy = 0, kg = 0, devueltos = 0;
      for (const p of consumo) {
        const pk0 = nz(t0.precioKg?.[p.materialId]);
        const pkH = nz(th.precioKg?.[p.materialId], pk0);
        real += p.kgNetos * pk0;
        realHoy += p.kgNetos * pkH;
        kg += p.kgNetos; devueltos += p.kgDevueltos;
      }
      rubros.push(rubro('material', previsto, real, realHoy, 'medido',
        `${kg.toFixed(1)} kg netos de chapas confirmadas${devueltos > 0 ? ` (${devueltos.toFixed(1)} kg volvieron al stock como retazo)` : ''}`));
    } else {
      rubros.push(rubro('material', previsto, null, null));
    }
  }

  /* --- Tiempos de máquina y mano de obra ------------------------------ */
  const segPrev = {
    corte: suma((it) => it.segundos.corte),
    plegado: suma((it) => it.segundos.plegado),
    manual: suma((it) => it.segundos.manual),
  };
  const reales = tiemposReales(real, segPrev);

  /* La tasa efectiva sale de lo previsto: costo ÷ horas. Así incluye el
     recargo por material del cliente y la mezcla láser/guillotina tal como se
     cotizó, y el real queda valorizado con la misma vara. El precio de hoy se
     aplica como la variación del costo horario de la máquina. */
  const porTiempo = (clave, tasaEntonces, tasaHoy, etiqueta) => {
    const previsto = suma((it) => it.costos[clave]);
    const seg = segPrev[clave];
    const r = reales[clave];
    if (!(previsto > 0) && !(seg > 0) && !r) return null;
    if (!r) {
      faltan.push(`${etiqueta}: falta el tiempo real${pos(real.segundos) ? ' separado por proceso' : ''}.`);
      return rubro(clave, previsto, null, null);
    }
    if (!(seg > 0)) {
      faltan.push(`${etiqueta}: hay tiempo real pero no previsto para valorizarlo.`);
      return rubro(clave, previsto, null, null);
    }
    const tasa = previsto / (seg / 3600);
    const consumo = (r.segundos / 3600) * tasa;
    return rubro(clave, previsto, consumo, consumo * ratio(tasaHoy, tasaEntonces), r.fuente,
      `${(r.segundos / 60).toFixed(0)} min reales contra ${(seg / 60).toFixed(0)} previstos`);
  };

  const proporcionLaser = (() => {
    const l = suma((it) => (it.proceso === 'laser' ? it.costos.corte : 0));
    const tot = suma((it) => it.costos.corte);
    return tot > 0 ? l / tot : 1;
  })();
  // Corte mezcla láser y guillotina: la variación de precio se pondera por
  // cuánto de lo previsto era de cada una.
  const ratioCorte = proporcionLaser * ratio(th.costoHoraLaser, t0.costoHoraLaser) +
    (1 - proporcionLaser) * ratio(th.costoHoraGuillotina, t0.costoHoraGuillotina);
  const rCorte = porTiempo('corte', 1, ratioCorte, 'Corte');
  if (rCorte) rubros.push(rCorte);

  /* --- Gas ------------------------------------------------------------ */
  {
    const previsto = suma((it) => it.costos.gas);
    if (previsto > 0) {
      const r = reales.corte;
      if (r && segPrev.corte > 0) {
        /* No hay caudalímetro: el gas se deriva del tiempo real de corte.
           Queda marcado como derivado para que nadie lo lea como medición. */
        const f = r.segundos / segPrev.corte;
        let consumo = 0, consumoHoy = 0;
        for (const it of items) {
          const g = it.costos.gas * f;
          consumo += g;
          consumoHoy += g * ratio(th.precioGasM3?.[it.gasTipo], t0.precioGasM3?.[it.gasTipo]);
        }
        rubros.push(rubro('gas', previsto, consumo, consumoHoy, 'derivado', 'Proporcional al tiempo real de corte (no hay medición de caudal).'));
      } else {
        faltan.push('Gas: se deriva del tiempo real de corte, que falta.');
        rubros.push(rubro('gas', previsto, null, null));
      }
    }
  }

  const rPleg = porTiempo('plegado', t0.costoHoraPlegadora, th.costoHoraPlegadora, 'Plegado');
  if (rPleg) rubros.push(rPleg);
  // El repaso manual se valoriza a la hora de operario del láser.
  const rMan = porTiempo('manual', t0.costoHoraLaser, th.costoHoraLaser, 'Repaso manual');
  if (rMan) rubros.push(rMan);

  /* --- Externos ------------------------------------------------------- */
  {
    const previsto = suma((it) => it.costos.externos);
    const cargados = Array.isArray(real.externos) ? real.externos.filter((x) => typeof x?.monto === 'number' && isFinite(x.monto) && x.monto >= 0) : null;
    if (cargados && (cargados.length || real.sinExternos === true)) {
      const monto = cargados.reduce((a, x) => a + x.monto, 0);
      // Lo pagado afuera ya está a precio del día: no tiene desvío de precio.
      rubros.push(rubro('externos', previsto, monto, monto, 'medido',
        cargados.map((x) => x.concepto).filter(Boolean).join(', ')));
    } else if (previsto > 0) {
      faltan.push('Acabados/procesos/ingeniería: faltan los montos reales.');
      rubros.push(rubro('externos', previsto, null, null));
    }
  }

  const conDato = rubros.filter((r) => r.real != null);
  const completo = rubros.length > 0 && conDato.length === rubros.length;
  const costoPrevisto = rubros.reduce((a, r) => a + r.previsto, 0);
  const sumaReal = (k) => conDato.reduce((a, r) => a + r[k], 0);

  const realTot = completo ? sumaReal('real') : null;
  const realHoyTot = completo ? sumaReal('realHoy') : null;
  const horasPrev = (segPrev.corte + segPrev.plegado + segPrev.manual) / 3600;

  return {
    modo: 'completo',
    completo,
    faltan,
    rubros,
    subtotal,
    previsto: {
      costo: costoPrevisto,
      utilidad: subtotal - costoPrevisto,
      horas: horasPrev,
      utilidadPorHora: horasPrev > 0 ? (subtotal - costoPrevisto) / horasPrev : null,
    },
    real: completo ? {
      costo: realTot,
      costoHoy: realHoyTot,
      utilidad: subtotal - realTot,
      utilidadHoy: subtotal - realHoyTot,
      // Misma vara que `rentabilidad.js`: utilidad por hora de máquina.
      utilidadPorHora: horasReales ? (subtotal - realTot) / horasReales : null,
      desvioConsumo: realTot - costoPrevisto,
      desvioPrecio: realHoyTot - realTot,
    } : null,
    // Lo que sí se midió, aunque falte algún rubro: sirve para ver por dónde
    // se va la plata antes de terminar de cargar todo.
    parcial: {
      rubros: conDato.length,
      desvioConsumo: sumaReal('desvioConsumo'),
      desvioPrecio: sumaReal('desvioPrecio'),
    },
    horasReales,
  };
}

/* ------------------------------------------------------------------ */
/* El taller entero: dónde se va la plata, mes a mes                  */
/* ------------------------------------------------------------------ */

/** Menos de esto no es un patrón: la misma vara que `calibracion.js`. */
export const MINIMO_OT_PATRON = 5;

const mediana = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Previsto vs real de muchas OT juntas.
 *
 * Dos lecturas, a propósito distintas:
 *
 *  - **Por rubro**, cada OT cuenta en los rubros que TIENE medidos aunque le
 *    falte otro. Esperar a que una OT esté completa para mirar su material
 *    dejaría afuera justo las que tienen un problema de carga. El desvío
 *    típico es la MEDIANA de los desvíos por OT (un cronómetro olvidado no
 *    mueve la mediana) y no se llama patrón con menos de
 *    `MINIMO_OT_PATRON` OT.
 *  - **Totales y meses**, sólo con OT completas. Sumar el real de una OT a
 *    la que le falta el plegado contra el previsto que sí lo tiene daría un
 *    ahorro que no existe.
 *
 * Consumo y precio siguen separados (ver arriba): un mes de inflación tiene
 * que verse como precio, no como un taller que empeoró.
 *
 * @param {Array}  ordenes
 * @param {Object} ctx  { materiales, hoy } igual que `costoRealDeOrden`
 */
export function resumenCostoReal(ordenes = [], ctx = {}) {
  const porRubro = new Map(RUBROS.map(([clave, nombre]) => [clave, { clave, nombre, ots: 0, previsto: 0, real: 0, realHoy: 0, desviosPct: [] }]));
  const meses = new Map();
  const completas = [];
  let conFoto = 0, sinFoto = 0, conAlgo = 0;

  for (const o of ordenes) {
    const r = costoRealDeOrden(o, ctx);
    if (r.modo !== 'completo') { if (o?.real) sinFoto++; continue; }
    conFoto++;
    const medidos = r.rubros.filter((x) => x.real != null);
    if (medidos.length) conAlgo++;
    for (const x of medidos) {
      const acc = porRubro.get(x.clave);
      if (!acc) continue;
      acc.ots++;
      acc.previsto += x.previsto;
      acc.real += x.real;
      acc.realHoy += x.realHoy;
      if (x.desvioPct != null) acc.desviosPct.push(x.desvioPct);
    }
    if (!r.completo) continue;
    const fecha = String(o.real?.fecha || o.modificado || o.creado || '').slice(0, 7) || 'sin fecha';
    completas.push({ id: o.id, numero: o.numero, cliente: o.clienteNombre || o.cliente?.nombre || '', mes: fecha, ...r.real, previsto: r.previsto.costo, subtotal: r.subtotal, utilidadPrevista: r.previsto.utilidad });
    const m = meses.get(fecha) || { mes: fecha, ots: 0, subtotal: 0, previsto: 0, real: 0, realHoy: 0 };
    m.ots++; m.subtotal += r.subtotal; m.previsto += r.previsto.costo; m.real += r.real.costo; m.realHoy += r.real.costoHoy;
    meses.set(fecha, m);
  }

  const rubros = [...porRubro.values()].filter((x) => x.ots > 0).map((x) => ({
    clave: x.clave, nombre: x.nombre, ots: x.ots,
    previsto: x.previsto, real: x.real, realHoy: x.realHoy,
    desvioConsumo: x.real - x.previsto,
    desvioPrecio: x.realHoy - x.real,
    desvioTipicoPct: mediana(x.desviosPct),
    patron: x.ots >= MINIMO_OT_PATRON,
  }));

  const suma = (k) => completas.reduce((a, x) => a + x[k], 0);
  const totales = completas.length ? {
    ots: completas.length,
    subtotal: suma('subtotal'),
    previsto: suma('previsto'),
    real: suma('costo'),
    realHoy: suma('costoHoy'),
    desvioConsumo: suma('costo') - suma('previsto'),
    desvioPrecio: suma('costoHoy') - suma('costo'),
    utilidadPrevista: suma('utilidadPrevista'),
    utilidadReal: suma('utilidad'),
  } : null;

  // Lo que conviene mirar primero: el rubro con el peor desvío de consumo
  // que ya es un patrón. Un rubro con dos OT se muestra pero no se señala.
  const hallazgos = rubros
    .filter((x) => x.patron && x.desvioTipicoPct != null && Math.abs(x.desvioTipicoPct) >= 5)
    .sort((a, b) => Math.abs(b.desvioTipicoPct) - Math.abs(a.desvioTipicoPct))
    .map((x) => ({
      rubro: x.clave,
      nivel: x.desvioTipicoPct > 0 ? 'aviso' : 'info',
      msg: `${x.nombre}: la OT típica ${x.desvioTipicoPct > 0 ? 'consume' : 'ahorra'} ${Math.abs(x.desvioTipicoPct).toFixed(0)} % ${x.desvioTipicoPct > 0 ? 'más' : 'menos'} de lo cotizado (mediana de ${x.ots} OT).` + consejo(x),
    }));

  return {
    otsConFoto: conFoto,
    otsConDatos: conAlgo,
    otsSinFoto: sinFoto,
    rubros,
    totales,
    meses: [...meses.values()].sort((a, b) => a.mes.localeCompare(b.mes)),
    completas,
    hallazgos,
  };
}

/** Qué se toca según el rubro: el desvío de consumo se corrige en un lugar distinto cada vez. */
function consejo(x) {
  if (x.desvioTipicoPct <= 0) return '';
  switch (x.clave) {
    case 'corte': return ' El factor de calibración de tiempos lo corrige solo con las OT cerradas; si no, revisá velocidades o eficiencia.';
    case 'material': return ' Mirá rechazos, chapas confirmadas de más o el aprovechamiento real contra el anidado.';
    case 'gas': return ' Se deriva del tiempo de corte: sigue al desvío de corte.';
    case 'plegado': return ' Revisá tiempo por pliegue y setup de herramental en Máquinas.';
    case 'manual': return ' Revisá los segundos por micro-unión.';
    case 'externos': return ' Actualizá los precios de acabados y procesos en Configuración.';
    default: return '';
  }
}
