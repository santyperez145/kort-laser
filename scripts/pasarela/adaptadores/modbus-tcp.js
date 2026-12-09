/**
 * Adaptador Modbus TCP, mínimo y de SÓLO LECTURA.
 *
 * Implementa **únicamente** los códigos de función 3 y 4 (leer registros).
 * Los códigos de escritura —5, 6, 15, 16— no están escritos en ninguna parte
 * de este archivo, así que no hay forma de que un error de configuración
 * termine escribiendo un registro de una fuente láser. Es una garantía
 * estructural: hay un test que revisa el texto de toda la pasarela.
 *
 * ⚠️ No trae direcciones de registro. El mapa lo define el fabricante y cambia
 * entre modelos y hasta entre versiones de firmware: inventarlo daría
 * lecturas plausibles y falsas, que es peor que no leer nada.
 */

import net from 'node:net';

/* Las cuatro funciones de LECTURA del estándar. `bobina` (1) y `discreta` (2)
   leen bits: son las que usa un módulo de entradas digitales para informar
   un contacto seco, por ejemplo la salida de falla de la fuente. */
export const FUNCION = { bobina: 1, discreta: 2, holding: 3, input: 4 };
const ES_BIT = new Set(['bobina', 'discreta']);

export class ModbusTCP {
  constructor({ host, puerto = 502, unidad = 1, timeoutMs = 3000 } = {}) {
    Object.assign(this, { host, puerto, unidad, timeoutMs });
    this.sock = null;
    this.transaccion = 0;
  }

  get conectado() { return !!this.sock; }

  conectar() {
    return new Promise((resolve, reject) => {
      const s = new net.Socket();
      s.setNoDelay(true);
      const alFallar = (e) => { s.destroy(); reject(e); };
      s.once('error', alFallar);
      s.setTimeout(this.timeoutMs, () => alFallar(new Error('timeout al conectar')));
      s.connect(this.puerto, this.host, () => {
        s.setTimeout(0);
        s.off('error', alFallar);
        s.on('error', () => { /* se maneja por operación */ });
        // Si el equipo corta (se apagó, se reinició el switch), se olvida el
        // socket para que el próximo ciclo reconecte. Sin esto el puente
        // quedaba leyendo un socket muerto hasta que alguien lo reiniciaba.
        s.once('close', () => { if (this.sock === s) this.sock = null; });
        this.sock = s;
        resolve();
      });
    });
  }

  cerrar() {
    if (this.sock) { this.sock.destroy(); this.sock = null; }
  }

  /** Lee `cantidad` registros de 16 bits (o bits, si el tipo es de bits).
      Devuelve el Buffer de datos tal como viene: los bits empaquetados de a
      ocho, el primero en el bit menos significativo del primer byte. */
  leer(tipo, direccion, cantidad) {
    const fn = FUNCION[tipo];
    if (!fn) return Promise.reject(new Error(`Tipo de registro desconocido: ${tipo}`));
    const maximo = ES_BIT.has(tipo) ? 2000 : 125;
    if (cantidad < 1 || cantidad > maximo) return Promise.reject(new Error(`Modbus lee entre 1 y ${maximo} por vez`));

    return new Promise((resolve, reject) => {
      if (!this.sock) return reject(new Error('sin conexión'));
      const tid = (this.transaccion = (this.transaccion + 1) & 0xffff);

      const pedido = Buffer.alloc(12);
      pedido.writeUInt16BE(tid, 0);      // transacción
      pedido.writeUInt16BE(0, 2);        // protocolo (0 = Modbus)
      pedido.writeUInt16BE(6, 4);        // largo del resto
      pedido.writeUInt8(this.unidad, 6);
      pedido.writeUInt8(fn, 7);
      pedido.writeUInt16BE(direccion, 8);
      pedido.writeUInt16BE(cantidad, 10);

      let acumulado = Buffer.alloc(0);
      const sock = this.sock;
      const limpiar = () => {
        clearTimeout(reloj);
        sock.off('data', alRecibir);
        sock.off('error', alError);
      };
      const alError = (e) => { limpiar(); reject(e); };
      const reloj = setTimeout(() => { limpiar(); reject(new Error('timeout de lectura')); }, this.timeoutMs);

      const alRecibir = (chunk) => {
        acumulado = Buffer.concat([acumulado, chunk]);
        // Cabecera MBAP: 6 bytes + el largo declarado.
        while (acumulado.length >= 6) {
          const largo = acumulado.readUInt16BE(4);
          if (acumulado.length < 6 + largo) return;
          const marco = acumulado.subarray(0, 6 + largo);
          acumulado = acumulado.subarray(6 + largo);
          if (marco.readUInt16BE(0) !== tid) continue; // respuesta de otro pedido
          const funcion = marco.readUInt8(7);
          if (funcion & 0x80) {
            limpiar();
            return reject(new Error(`excepción Modbus ${marco.readUInt8(8)} (función ${funcion & 0x7f})`));
          }
          const bytes = marco.readUInt8(8);
          limpiar();
          return resolve(marco.subarray(9, 9 + bytes));
        }
      };

      sock.on('data', alRecibir);
      sock.once('error', alError);
      sock.write(pedido);
    });
  }
}

/**
 * ⚠️ El orden de palabras de un valor de 32 bits NO está en el estándar
 * Modbus, y los fabricantes eligen distinto. Si un contador de horas da un
 * número absurdo (millones), es esto: probá con `"palabras": "menor-primero"`.
 * Un valor mal decodificado se ve perfectamente creíble, por eso es lo primero
 * que hay que revisar. (El núcleo descarta los saltos imposibles del contador
 * de emisión, pero mejor no llegar ahí.)
 */
export function decodificar(buf, desplazamiento, campo) {
  const tipo = campo.tipo || 'uint16';
  const invertir = (campo.palabras || 'mayor-primero') === 'menor-primero';
  const o = desplazamiento * 2;

  const leer32 = (metodo) => {
    if (!invertir) return buf[metodo](o);
    const b = Buffer.alloc(4);
    buf.copy(b, 0, o + 2, o + 4);
    buf.copy(b, 2, o, o + 2);
    return b[metodo](0);
  };

  let crudo;
  switch (tipo) {
    case 'uint16': crudo = buf.readUInt16BE(o); break;
    case 'int16': crudo = buf.readInt16BE(o); break;
    case 'uint32': crudo = leer32('readUInt32BE'); break;
    case 'int32': crudo = leer32('readInt32BE'); break;
    case 'float32': crudo = leer32('readFloatBE'); break;
    default: throw new Error(`Tipo desconocido: ${tipo}`);
  }
  const escala = typeof campo.escala === 'number' ? campo.escala : 1;
  return crudo * escala;
}

/** Cuántos registros ocupa un campo. */
export const anchoDe = (campo) => (ES_BIT.has(campo.fn) ? 1 : /32$/.test(campo.tipo || 'uint16') ? 2 : 1);

/**
 * Lee un valor según su definición: un número decodificado, o 0/1 si es un
 * contacto (`fn: bobina|discreta`, o `bit` dentro de un registro).
 *
 * `invertido: true` es para contactos normalmente CERRADOS. Muchas salidas de
 * falla son NC a propósito —un cable cortado tiene que leerse como falla, no
 * como "todo bien"— y leerlas sin invertir mostraría alarma permanente con la
 * máquina sana, o peor, nada con la máquina en falla.
 */
export async function leerValor(cliente, def) {
  const fn = def.fn || 'holding';
  const buf = await cliente.leer(fn, def.registro, anchoDe(def));
  let v;
  if (ES_BIT.has(fn)) v = buf[0] & 1;
  else if (Number.isInteger(def.bit)) v = (buf.readUInt16BE(0) >> def.bit) & 1;
  else return decodificar(buf, 0, def);
  return def.invertido ? 1 - v : v;
}

/* Si el estado sale de contactos, gana el primero activo en este orden: una
   falla tapa todo lo demás, y "produciendo" sólo cuenta si no hay falla. */
const PRIORIDAD_CONTACTOS = ['alarma', 'pausada', 'produciendo', 'preparando'];

/**
 * Traduce un código de alarma a texto. 0 es "sin alarma" en todos los equipos
 * que conocemos; cualquier otro código sin traducción se informa con su
 * número — nunca se calla, porque una alarma sin nombre sigue siendo alarma.
 */
export function textoAlarma(crudo, mapa = {}) {
  if (!Number.isFinite(crudo) || crudo === 0) return null;
  return mapa[crudo] || mapa[String(crudo)] || `Código de alarma ${crudo}`;
}

/** Campos del config con dirección cargada; los demás no existen. */
export function camposConfigurados(cfg) {
  return Object.entries(cfg.campos || {})
    .filter(([, c]) => c && Number.isInteger(c.registro))
    .map(([nombre, c]) => ({ nombre, ...c }));
}

/**
 * El adaptador: { conectar, leer, cerrar }. `leer()` devuelve un objeto plano
 * de valores por ruta (`laser.potenciaW`, `posicion.x`…), más `_estado` y
 * `_alarma` si están configurados. Un campo que falla NO aparece: ausente es
 * null en la muestra, nunca cero.
 */
export function crearAdaptadorModbus(cfg, { alAvisar = () => {} } = {}) {
  const cliente = new ModbusTCP(cfg.modbus || {});
  const campos = camposConfigurados(cfg);

  return {
    nombre: 'modbus-tcp',
    cliente,
    get conectado() { return cliente.conectado; },
    conectar: () => cliente.conectar(),
    cerrar: () => cliente.cerrar(),
    async leer() {
      const valores = {};
      /* Una lectura por campo. Es más lento que agrupar en bloques contiguos,
         pero un rango que cruza un registro reservado hace que algunos equipos
         devuelvan excepción para TODO el bloque, y ahí se pierden también los
         campos que sí andaban. A 1 Hz sobra el tiempo. */
      let fallas = 0;
      for (const c of campos) {
        try {
          valores[c.nombre] = await leerValor(cliente, c);
        } catch (e) {
          fallas++;
          alAvisar(`[${c.nombre}] registro ${c.registro}: ${e.message}`);
        }
      }
      for (const [clave, def] of [['_estado', cfg.estado], ['_alarma', cfg.alarma]]) {
        if (!def || !Number.isInteger(def.registro)) continue;
        try {
          const crudo = await leerValor(cliente, def);
          valores[clave] = clave === '_estado'
            ? (def.mapa?.[crudo] || def.mapa?.[String(crudo)] || null)
            : textoAlarma(crudo, def.mapa);
        } catch (e) {
          fallas++;
          alAvisar(`[${clave.slice(1)}] registro ${def.registro}: ${e.message}`);
        }
      }

      // Estado armado con contactos sueltos (un módulo de entradas digitales
      // cableado a las salidas de la fuente). Si UN contacto no se pudo leer,
      // no se decide el estado: "inactiva" por un cable flojo sería mentir.
      const contactos = Object.entries(cfg.estado?.contactos || {})
        .filter(([estado, d]) => PRIORIDAD_CONTACTOS.includes(estado) && d && Number.isInteger(d.registro));
      if (contactos.length && valores._estado === undefined) {
        const activos = new Set();
        let completo = true;
        for (const [estado, d] of contactos) {
          try {
            if (await leerValor(cliente, d)) activos.add(estado);
          } catch (e) {
            completo = false;
            fallas++;
            alAvisar(`[estado.${estado}] registro ${d.registro}: ${e.message}`);
          }
        }
        if (completo) valores._estado = PRIORIDAD_CONTACTOS.find((e) => activos.has(e)) || 'inactiva';
      }

      // Si no salió NADA, no hay muestra: publicar un "inactiva" sin datos
      // sería decir que la máquina está en espera cuando no sabemos nada.
      const leidos = Object.keys(valores).length;
      if (!leidos && fallas) throw new Error('no se pudo leer ningún registro');
      return valores;
    },
  };
}
