/**
 * Rescate de usuarios desde la PC del taller, sin interfaz.
 *
 * Para el día en que el dueño se olvida la contraseña y además había pedido
 * usuario también en esta PC: sin esto, la única salida sería borrar la base.
 * Corre directo sobre data/kort.db, así que hace falta estar sentado en la
 * PC del taller (o tener sus archivos), que es justamente el control.
 *
 *   node scripts/usuarios.js listar
 *   node scripts/usuarios.js restablecer <usuario>    nueva contraseña al azar
 *   node scripts/usuarios.js abrir-esta-pc             deja de pedir usuario acá
 *
 * Con el servidor andando también funciona: SQLite con WAL aguanta las dos
 * conexiones. La sesión abierta del usuario restablecido se cierra.
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB } from '../src/server/db.js';
import { hashClave, normalizarUsuario, NOMBRE_ROL } from '../src/server/usuarios.js';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new DB(process.env.KORT_DATA_DIR || path.join(RAIZ, 'data'));
const [orden, arg] = process.argv.slice(2);

try {
  if (orden === 'listar') {
    const lista = db.usuarios();
    if (!lista.length) console.log('No hay usuarios: KORT anda con la clave del taller, como siempre.');
    for (const u of lista) {
      console.log(`${u.usuario.padEnd(20)} ${u.nombre.padEnd(24)} ${NOMBRE_ROL[u.rol].padEnd(9)} ${u.activo ? 'activo' : 'INACTIVO'}`);
    }
  } else if (orden === 'restablecer' && arg) {
    const u = db.usuarioPorNombre(normalizarUsuario(arg));
    if (!u) throw new Error(`No existe el usuario ${arg}. Probá: node scripts/usuarios.js listar`);
    // Sin I, O, 0 ni 1, igual que la clave del taller: se dicta y se tipea.
    const alfabeto = 'abcdefghjkmnpqrstuvwxyz23456789';
    const clave = Array.from(crypto.randomBytes(10), (b) => alfabeto[b % alfabeto.length]).join('');
    db.actualizarUsuario(u.id, { hash: hashClave(clave), activo: true }, 'rescate desde la PC del taller');
    console.log(`Contraseña nueva para ${u.usuario}: ${clave}`);
    console.log('Entrá con ella y cambiala desde tu nombre, arriba a la derecha.');
  } else if (orden === 'abrir-esta-pc') {
    db.escribir('seguridad', { ...(db.leerCrudo('seguridad') || {}), loginEnEstaPC: false }, 'rescate desde la PC del taller');
    console.log('Listo: esta PC vuelve a entrar sin pedir usuario.');
  } else {
    console.log('Uso:\n  node scripts/usuarios.js listar\n  node scripts/usuarios.js restablecer <usuario>\n  node scripts/usuarios.js abrir-esta-pc');
    process.exitCode = 1;
  }
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  db.cerrar();
}
