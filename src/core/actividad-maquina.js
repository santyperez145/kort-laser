/**
 * Qué hizo la máquina: episodios, paradas, alarmas y horas de emisión.
 *
 * Lee la telemetría ya normalizada (`telemetria.js`) y la convierte en las
 * preguntas que se hace el taller: cuánto estuvo parada y por qué, cuántas
 * alarmas hubo y cuánto duró cada una, cuántas horas emitió de verdad la
 * fuente.
 *
 * Tres reglas, las mismas que sostienen el resto de la telemetría:
 *
 *  1. **Un hueco de señal no es de nadie.** Si la pasarela estuvo caída
 *     veinte minutos, esos veinte minutos no son "parada" ni "producción":
 *     son "sin señal" y se informan así. Atribuirlos al último estado
 *     conocido es inventar — y casi siempre en la dirección equivocada,
 *     porque la pasarela se cae cuando se corta la luz.
 *  2. **El contador de la fuente le gana a todo lo demás, pero se audita.**
 *     `laser.horasEmitiendo` es tiempo real de haz, medido por el equipo. Un
 *     salto mayor que el tiempo transcurrido es un registro mal leído (orden
 *     de palabras, escala) y se descarta y se cuenta; un contador que baja es
 *     un reinicio y tampoco suma.
 *  3. **Nunca se rellena.** Sin contador ni potencia, las horas de emisión
 *     salen del estado y se marcan como COTA SUPERIOR: "produciendo" incluye
 *     los rápidos entre piezas, en los que el haz está apagado.
 *
 * Los intervalos se cortan igual que en `resumirTelemetria()` (mismo silencio
 * y mismo intervalo máximo): si no, la pantalla mostraría dos totales
 * distintos para el mismo turno.
 */

import { normalizarMuestra } from './telemetria.js';

const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const ms = (iso) => new Date(iso).getTime();
const iso = (t) => new Date(t).toISOString();

/** Estados en que la máquina está disponible y no produce. `apagada` no es
    ocio: es fuera de turno, y contarla hundiría cualquier indicador de un
    taller que trabaja un solo turno. */
export const ESTADOS_OCIOSOS = ['inactiva', 'pausada'];
export const SIN_SENAL = 'sin-senal';

function opcionesConDefecto(opciones = {}) {
  const silencioSeg = Math.max(3, n(opciones.silencioSeg, 15));
  return {
    silencioSeg,
    intervaloMaxSeg: Math.max(silencioSeg, n(opciones.intervaloMaxSeg, 30)),
    // Una parada de menos de dos minutos es cambiar de chapa o mirar la
    // pieza: listarlas todas tapa las que importan. Sí suman al total.
    paradaMinSeg: Math.max(0, n(opciones.paradaMinSeg, 120)),
    // Para ignorar ruido de muestreo en el contador: dos lecturas separadas
    // por menos de esto no se comparan entre sí.
    contadorMinSeg: Math.max(1, n(opciones.contadorMinSeg, 1)),
  };
}

/**
 * Tramos de tiempo continuos por estado.
 *
 * Cada muestra cubre desde su fecha hasta la siguiente, recortado a
 * `intervaloMaxSeg`. Lo que sobra de un hueco largo se vuelve un tramo
 * `sin-senal`. La última muestra cubre hasta `ahora`, recortado a
 * `silencioSeg` — igual que el resumen.
 */
export function episodiosMaquina(muestras = [], ahora = new Date(), opciones = {}) {
  const o = opcionesConDefecto(opciones);
  const lista = (muestras || []).map((m) => normalizarMuestra(m)).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const tAhora = ahora.getTime();
  const tramos = [];

  const empujar = (estado, desde, hasta, m) => {
    if (hasta <= desde) return;
    const ult = tramos.at(-1);
    const alarma = m?.alarma || '';
    // Se juntan tramos del mismo estado. Un programa distinto NO parte el
    // tramo: el ocio entre dos programas sigue siendo una sola parada.
    if (ult && ult.estado === estado && ult._hasta === desde) {
      ult._hasta = hasta;
      if (m?.programa) ult.programa = m.programa;
      return;
    }
    tramos.push({ estado, _desde: desde, _hasta: hasta, programa: m?.programa || '', ordenId: m?.ordenId || '', alarma });
  };

  for (let i = 0; i < lista.length; i++) {
    const m = lista[i];
    const desde = ms(m.fecha);
    const siguiente = i + 1 < lista.length ? ms(lista[i + 1].fecha) : null;
    const limite = siguiente ?? Math.max(desde, tAhora);
    const tope = siguiente != null ? o.intervaloMaxSeg : o.silencioSeg;
    const hasta = Math.min(limite, desde + tope * 1000);
    empujar(m.estado, desde, hasta, m);
    // El resto del hueco (si lo hay) no es de nadie.
    if (siguiente != null && siguiente > hasta) empujar(SIN_SENAL, hasta, siguiente, null);
  }

  return tramos.map(({ _desde, _hasta, ...t }) => ({
    ...t, desde: iso(_desde), hasta: iso(_hasta), segundos: (_hasta - _desde) / 1000,
  }));
}

/**
 * Las alarmas como episodios con principio y fin, no como una lista de
 * muestras. Diez muestras seguidas con la misma alarma son UNA alarma de
 * diez segundos. Un texto distinto abre otra: el controlador cambió de
 * diagnóstico y eso es información.
 *
 * Una alarma puede venir de dos lados: el estado `alarma` del CNC o el texto
 * de alarma de la fuente (`laser.alarma`), que puede estar en falla con el
 * CNC en espera. Las dos cuentan.
 */
export function alarmasMaquina(muestras = [], ahora = new Date(), opciones = {}) {
  const o = opcionesConDefecto(opciones);
  const lista = (muestras || []).map((m) => normalizarMuestra(m)).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const tAhora = ahora.getTime();
  const episodios = [];
  let actual = null;

  for (let i = 0; i < lista.length; i++) {
    const m = lista[i];
    const texto = [m.alarma, m.laser?.alarma].filter(Boolean).join(' · ');
    const enAlarma = m.estado === 'alarma' || texto !== '';
    const desde = ms(m.fecha);
    const siguiente = i + 1 < lista.length ? ms(lista[i + 1].fecha) : null;
    const tope = siguiente != null ? o.intervaloMaxSeg : o.silencioSeg;
    const hasta = Math.min(siguiente ?? Math.max(desde, tAhora), desde + tope * 1000);

    if (!enAlarma) { actual = null; continue; }
    const etiqueta = texto || 'Parada informada por el controlador';
    // Un hueco de señal también cierra la alarma: no sabemos qué pasó en
    // el medio, y unir los dos lados inventaría una alarma larguísima.
    if (actual && actual.texto === etiqueta && actual._hasta === desde) {
      actual._hasta = hasta;
    } else {
      actual = { texto: etiqueta, programa: m.programa, ordenId: m.ordenId, fuente: m.laser?.alarma ? 'fuente' : 'cnc', _desde: desde, _hasta: hasta };
      episodios.push(actual);
    }
    if (siguiente != null && siguiente > hasta) actual = null;
  }

  const ultima = lista.at(-1);
  const conectada = ultima ? (tAhora - ms(ultima.fecha)) / 1000 <= o.silencioSeg : false;
  return episodios.map(({ _desde, _hasta, ...a }, i) => ({
    ...a, desde: iso(_desde), hasta: iso(_hasta), segundos: (_hasta - _desde) / 1000,
    // Abierta = sigue activa en la última muestra y la señal está viva. Con
    // la pasarela caída no se puede afirmar que siga.
    abierta: i === episodios.length - 1 && conectada && episodios[i] === actual,
  }));
}

/**
 * Horas de haz.
 *
 * Tres fuentes, de la mejor a la peor, y se informa cuál se usó:
 *
 *  · `contador` — diferencias de `laser.horasEmitiendo`. Lo mide la fuente.
 *    Su resolución depende del equipo: muchos cuentan horas enteras, y en un
 *    turno eso es ± 1 h. Se informa la resolución observada.
 *  · `potencia` — tiempo con `laser.potenciaW > 0`, muestreado. Bueno, pero
 *    pierde los pulsos más cortos que el intervalo del puente.
 *  · `estado` — tiempo en `produciendo`. COTA SUPERIOR: incluye rápidos.
 */
export function horasEmision(muestras = [], ahora = new Date(), opciones = {}) {
  const o = opcionesConDefecto(opciones);
  const lista = (muestras || []).map((m) => normalizarMuestra(m)).sort((a, b) => a.fecha.localeCompare(b.fecha));

  // Contador.
  const lecturas = lista.filter((m) => m.laser?.horasEmitiendo != null)
    .map((m) => ({ t: ms(m.fecha), h: m.laser.horasEmitiendo, fecha: m.fecha }));
  // Resolución del contador: el menor salto positivo que sea creíble como
  // UN tic (≤ 1 h). Se calcula antes de auditar porque un contador de horas
  // enteras puede pasar de 1203 a 1204 en un segundo, y eso es legítimo;
  // un salto de millones no lo es y no puede contaminar la resolución.
  let resolucion = null;
  for (let i = 1; i < lecturas.length; i++) {
    const d = lecturas[i].h - lecturas[i - 1].h;
    if (d > 0 && d <= 1) resolucion = resolucion == null ? d : Math.min(resolucion, d);
  }
  let horasContador = 0;
  let reinicios = 0;
  const descartes = [];
  let pares = 0;
  for (let i = 1; i < lecturas.length; i++) {
    const a = lecturas[i - 1], b = lecturas[i];
    const transcurridoSeg = (b.t - a.t) / 1000;
    if (transcurridoSeg < o.contadorMinSeg) continue;
    const delta = b.h - a.h;
    if (delta < 0) { reinicios++; continue; }
    const tolerancia = (resolucion ?? 0) * 3600 + 1;
    if (delta * 3600 > transcurridoSeg + tolerancia) {
      descartes.push({ fecha: b.fecha, saltoHoras: delta, transcurridoSeg, motivo: 'salto mayor que el tiempo transcurrido' });
      continue;
    }
    horasContador += delta;
    pares++;
  }

  // Potencia y estado, ponderados por tiempo con los mismos topes que el resumen.
  let segPotencia = 0, segConPotencia = 0, segProduciendo = 0;
  for (const ep of episodiosConMuestra(lista, ahora, o)) {
    if (ep.m.estado === 'produciendo') segProduciendo += ep.seg;
    const w = ep.m.laser?.potenciaW;
    if (w != null) { segConPotencia += ep.seg; if (w > 0) segPotencia += ep.seg; }
  }

  const porContador = pares > 0 ? horasContador : null;
  const porPotencia = segConPotencia > 0 ? segPotencia / 3600 : null;
  const porEstado = segProduciendo / 3600;
  const fuente = porContador != null ? 'contador' : porPotencia != null ? 'potencia' : lista.length ? 'estado' : null;

  return {
    fuente,
    horas: fuente === 'contador' ? porContador : fuente === 'potencia' ? porPotencia : fuente === 'estado' ? porEstado : null,
    cotaSuperior: fuente === 'estado',
    porContador, porPotencia, porEstado,
    resolucionContador: resolucion,
    contadorActual: lecturas.at(-1)?.h ?? null,
    reinicios,
    descartes,
  };
}

/** Cada muestra con los segundos que cubre (mismos topes que el resumen). */
function episodiosConMuestra(lista, ahora, o) {
  const out = [];
  for (let i = 0; i < lista.length; i++) {
    const desde = ms(lista[i].fecha);
    const siguiente = i + 1 < lista.length ? ms(lista[i + 1].fecha) : null;
    const tope = siguiente != null ? o.intervaloMaxSeg : o.silencioSeg;
    const hasta = Math.min(siguiente ?? Math.max(desde, ahora.getTime()), desde + tope * 1000);
    out.push({ m: lista[i], seg: Math.max(0, (hasta - desde) / 1000) });
  }
  return out;
}

/**
 * Todo junto, que es lo que pide el tablero.
 *
 * `ocioso` es inactiva + pausada. `preparando` va aparte: cargar chapa y
 * centrar el cabezal es trabajo, no ocio, aunque tampoco sea corte.
 */
export function actividadMaquina(muestras = [], ahora = new Date(), opciones = {}) {
  const o = opcionesConDefecto(opciones);
  const episodios = episodiosMaquina(muestras, ahora, o);
  const suma = (estados) => episodios.filter((e) => estados.includes(e.estado)).reduce((s, e) => s + e.segundos, 0);

  const paradas = episodios
    .filter((e) => ESTADOS_OCIOSOS.includes(e.estado) && e.segundos >= o.paradaMinSeg)
    .slice(-30).reverse();

  return {
    episodios: episodios.slice(-200),
    ocioso: {
      segundos: suma(ESTADOS_OCIOSOS),
      inactiva: suma(['inactiva']),
      pausada: suma(['pausada']),
      preparando: suma(['preparando']),
      paradas,
      paradaMinSeg: o.paradaMinSeg,
    },
    sinSenal: {
      segundos: suma([SIN_SENAL]),
      cortes: episodios.filter((e) => e.estado === SIN_SENAL).length,
    },
    alarmas: alarmasMaquina(muestras, ahora, o).slice(-30).reverse(),
    emision: horasEmision(muestras, ahora, o),
  };
}
