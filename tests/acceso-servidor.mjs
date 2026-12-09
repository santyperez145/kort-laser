/**
 * Levanta el servidor real en una carpeta temporal y le pega por HTTP.
 * Lo corre `tests/run.js` en un proceso aparte, porque server.js decide en el
 * import si está en Vercel y la suite es sincrónica. Imprime un JSON con lo
 * que vio cada pedido; las aserciones viven en run.js.
 *
 *   node tests/acceso-servidor.mjs            # modo taller
 *   VERCEL=1 node tests/acceso-servidor.mjs   # modo Vercel
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kort-acceso-'));
process.env.KORT_DATA_DIR = path.join(dir, 'data');
process.env.KORT_SALIDAS_DIR = path.join(dir, 'salidas');
if (process.env.VERCEL === '1') process.env.KORT_CLAVE = 'PRUEBA-VERCEL';
delete process.env.KORT_MACHINE_TOKEN;

const { default: app } = await import('../server.js');
const servidor = app.listen(0, '127.0.0.1');
await new Promise((r) => servidor.once('listening', r));
const puerto = servidor.address().port;

/** `http` y no `fetch`: fetch no deja elegir el Host, que es justo lo que se prueba. */
function pedir(metodo, ruta, { host = `localhost:${puerto}`, cuerpo, cookie } = {}) {
  return new Promise((resolve, reject) => {
    const datos = cuerpo === undefined ? null : JSON.stringify(cuerpo);
    const req = http.request({
      host: '127.0.0.1', port: puerto, path: ruta, method: metodo,
      headers: {
        Host: host,
        ...(datos ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(datos) } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
    }, (res) => {
      let texto = '';
      res.on('data', (c) => { texto += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(texto); } catch { /* no era JSON */ }
        resolve({ status: res.statusCode, json, cookie: res.headers['set-cookie']?.[0] || null });
      });
    });
    req.on('error', reject);
    if (datos) req.write(datos);
    req.end();
  });
}

const r = {};
try {
  const lan = 'kort.local:4321';
  r.localGet = await pedir('GET', '/api/config');
  r.lanGet = await pedir('GET', '/api/config', { host: '192.168.1.20:4321' });
  r.rebindGet = await pedir('GET', '/api/respaldo', { host: 'atacante.example' });
  r.lanRespaldo = await pedir('POST', '/api/respaldo', { host: lan, cuerpo: {} });
  r.lanSalidas = await pedir('GET', '/salidas/x.pdf', { host: lan });
  r.lanAcceso = await pedir('GET', '/api/acceso', { host: lan });
  r.claveMala = await pedir('POST', '/api/acceso', { host: lan, cuerpo: { clave: 'NOPE' } });
  const archivoClave = path.join(process.env.KORT_DATA_DIR, 'clave-taller.txt');
  const clave = process.env.KORT_CLAVE || fs.readFileSync(archivoClave, 'utf8').trim();
  r.claveGenerada = !process.env.KORT_CLAVE && fs.existsSync(archivoClave);
  // Minúsculas y sin guion: se tipea como venga.
  r.claveBuena = await pedir('POST', '/api/acceso', { host: lan, cuerpo: { clave: clave.toLowerCase().replace('-', '') } });
  const cookie = r.claveBuena.cookie?.split(';')[0];
  r.lanConCookie = await pedir('GET', '/api/config', { host: lan, cookie });
  r.lanCookieFalsa = await pedir('GET', '/api/config', { host: lan, cookie: 'kort_acceso=abc' });
  r.telemetriaLan = await pedir('POST', '/api/telemetria', { host: lan, cuerpo: { estado: 'produciendo' } });
  r.telemetriaRebind = await pedir('POST', '/api/telemetria', { host: 'atacante.example', cuerpo: { estado: 'produciendo' } });
  r.telemetriaLocal = await pedir('POST', '/api/telemetria', {
    cuerpo: { estado: 'produciendo', posicion: { x: null, y: 120, z: '' }, laser: { potenciaW: null, tempC: 24 } },
  });
  r.escrituraLocal = await pedir('PUT', '/api/config', { cuerpo: { comercial: {} }, cookie });
  r.escrituraConCookie = await pedir('PUT', '/api/config', { host: lan, cuerpo: { comercial: {} }, cookie });
  for (let i = 0; i < 10; i++) await pedir('POST', '/api/acceso', { host: lan, cuerpo: { clave: 'MAL' } });
  r.frenado = await pedir('POST', '/api/acceso', { host: lan, cuerpo: { clave } });
} finally {
  servidor.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

const resumen = Object.fromEntries(Object.entries(r).map(([k, v]) =>
  [k, typeof v === 'object' ? { status: v.status, codigo: v.json?.codigo ?? null, cookie: v.cookie, json: k.startsWith('telemetria') || k === 'lanAcceso' ? v.json : undefined } : v]));
process.stdout.write(JSON.stringify(resumen));
process.exit(0);
