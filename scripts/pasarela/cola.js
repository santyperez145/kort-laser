/**
 * Cola en disco de la pasarela: lo que se leyó de la máquina y todavía no
 * llegó a KORT.
 *
 * Por qué existe: la PC de KORT se reinicia, se actualiza, se corta la luz de
 * la oficina y no la del taller. Sin cola, todo lo que la máquina hizo en ese
 * rato se pierde y el turno aparece con un hueco — que el tablero informa
 * honestamente como "sin señal", pero que no hacía falta perder.
 *
 * Diseño:
 *
 *  · **JSONL de sólo agregar + un archivo de desplazamiento.** Confirmar un
 *    lote es escribir un número, no reescribir el archivo. Reescribir 35 MB
 *    (un día a 1 Hz) por cada lote de 500 haría que vaciar la cola tarde más
 *    que llenarla.
 *  · **Cada muestra lleva `id`.** Si KORT guardó el lote pero la respuesta se
 *    perdió, el reenvío no duplica: el servidor ignora los ids repetidos.
 *  · **Orden FIFO estricto.** Lo viejo sale primero; la muestra en vivo
 *    espera su turno. Así el servidor nunca ve el pasado después del presente.
 *  · **Tope de tamaño.** Si se llena, se descartan las MÁS VIEJAS y se
 *    cuentan. Llenar el disco de la PC del taller sería peor que perder
 *    telemetría de hace una semana. Se avisa, nunca en silencio.
 *  · **Una línea cortada no frena la cola.** Un corte de luz a mitad de una
 *    escritura deja una línea incompleta: se salta y se cuenta.
 */

import fs from 'node:fs';
import path from 'node:path';

const LIMITE_POR_DEFECTO = 200 * 1024 * 1024; // ~ 6 días a 1 Hz

export class ColaPersistente {
  constructor({ ruta, maxBytes = LIMITE_POR_DEFECTO } = {}) {
    if (!ruta) throw new Error('La cola necesita una ruta');
    this.ruta = ruta;
    this.rutaOffset = `${ruta}.offset`;
    this.maxBytes = maxBytes;
    this.descartadas = 0;
    this.corruptas = 0;
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    if (!fs.existsSync(ruta)) fs.writeFileSync(ruta, '');
    this.offset = this.#leerOffset();
  }

  #leerOffset() {
    try {
      const v = Number(fs.readFileSync(this.rutaOffset, 'utf8'));
      const tam = fs.statSync(this.ruta).size;
      return Number.isInteger(v) && v >= 0 && v <= tam ? v : 0;
    } catch {
      return 0;
    }
  }

  #guardarOffset(v) {
    // Escribir aparte y renombrar: un corte a mitad no deja un offset roto.
    const tmp = `${this.rutaOffset}.tmp`;
    fs.writeFileSync(tmp, String(v));
    fs.renameSync(tmp, this.rutaOffset);
    this.offset = v;
  }

  get bytesPendientes() {
    return Math.max(0, fs.statSync(this.ruta).size - this.offset);
  }

  agregar(muestra) {
    fs.appendFileSync(this.ruta, JSON.stringify(muestra) + '\n');
    if (this.bytesPendientes > this.maxBytes) this.#recortar();
  }

  /** Lee hasta `limite` muestras desde el principio, sin sacarlas.
      Devuelve también `hasta`: el byte donde termina la última leída, que
      es lo que se le pasa a `confirmar()`. Se trabaja en bytes y no en
      texto porque un carácter de varios bytes (una "ñ" en el nombre de un
      programa) movería el desplazamiento. */
  leer(limite = 500) {
    const tam = fs.statSync(this.ruta).size;
    if (this.offset >= tam) return { muestras: [], hasta: this.offset };
    const fd = fs.openSync(this.ruta, 'r');
    try {
      const muestras = [];
      let pendiente = Buffer.alloc(0);
      const buf = Buffer.alloc(256 * 1024);
      let leidoHasta = this.offset;
      while (muestras.length < limite && leidoHasta < tam) {
        const leidos = fs.readSync(fd, buf, 0, Math.min(buf.length, tam - leidoHasta), leidoHasta);
        if (!leidos) break;
        leidoHasta += leidos;
        pendiente = Buffer.concat([pendiente, buf.subarray(0, leidos)]);
        let inicio = 0;
        for (let i = pendiente.indexOf(10); i >= 0; i = pendiente.indexOf(10, inicio)) {
          const linea = pendiente.subarray(inicio, i).toString('utf8');
          inicio = i + 1;
          if (linea.trim()) {
            try { muestras.push(JSON.parse(linea)); } catch { this.corruptas++; }
          }
          if (muestras.length >= limite) {
            return { muestras, hasta: leidoHasta - pendiente.length + inicio };
          }
        }
        pendiente = pendiente.subarray(inicio);
      }
      // Lo que quedó en `pendiente` es una línea sin terminar: o se está
      // escribiendo o la cortó un apagón. No se consume.
      return { muestras, hasta: leidoHasta - pendiente.length };
    } finally {
      fs.closeSync(fd);
    }
  }

  /** Marca como entregado todo hasta `hasta` (el valor que devolvió `leer`). */
  confirmar(hasta) {
    const tam = fs.statSync(this.ruta).size;
    if (hasta >= tam) {
      // Vacía: se trunca y se empieza de cero, que es el caso normal en vivo.
      fs.writeFileSync(this.ruta, '');
      this.#guardarOffset(0);
      return;
    }
    this.#guardarOffset(hasta);
    // Compactar de vez en cuando para que el archivo no crezca para siempre
    // cuando la cola nunca llega a vaciarse del todo.
    if (hasta > 8 * 1024 * 1024 && hasta > tam / 2) this.#compactar();
  }

  #compactar() {
    const tmp = `${this.ruta}.tmp`;
    const fdIn = fs.openSync(this.ruta, 'r');
    const fdOut = fs.openSync(tmp, 'w');
    try {
      const buf = Buffer.alloc(1024 * 1024);
      let pos = this.offset;
      for (;;) {
        const leidos = fs.readSync(fdIn, buf, 0, buf.length, pos);
        if (!leidos) break;
        fs.writeSync(fdOut, buf, 0, leidos);
        pos += leidos;
      }
    } finally {
      fs.closeSync(fdIn);
      fs.closeSync(fdOut);
    }
    fs.renameSync(tmp, this.ruta);
    this.#guardarOffset(0);
  }

  /** Se pasó del tope: se tira lo más viejo hasta quedar en el 90 %. */
  #recortar() {
    const objetivo = this.maxBytes * 0.9;
    while (this.bytesPendientes > objetivo) {
      const { muestras, hasta } = this.leer(1000);
      if (hasta <= this.offset) break;
      this.descartadas += muestras.length;
      this.#guardarOffset(hasta);
    }
    this.#compactar();
  }
}
