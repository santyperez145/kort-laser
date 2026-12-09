/**
 * KORT · Simulador de corte de una chapa
 *
 * Reproduce el recorrido en el orden en que se escribe el DXF de máquina:
 * rápidos (azul, punteado), perforaciones (punto), entradas (ámbar) y corte
 * (rojo). Abajo, en cuánto se va el tiempo — lo que se mira acá es cuánto de
 * la chapa es aire y perforación, que en una pieza con muchos agujeros chicos
 * es más que el corte mismo.
 *
 * Las zonas marcadas son piezas que pueden caer o inclinarse entre listones
 * (ámbar) y las que además reciben un rápido por encima (rojo): ahí es donde
 * la boquilla engancha una punta levantada.
 *
 * Todo el cálculo es del núcleo (`simulacion-corte.js`). Esto sólo dibuja, y
 * no manda nada a la máquina.
 *
 * Va en SVG, como RecorridoCabezal: los trazos terminados se memorizan una
 * vez por evento y en cada cuadro sólo cambia cuántos se muestran y el que
 * está en curso.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { simularChapa, posicionEn, polilineaHasta, piezasDeChapa, PASO_LISTONES_DEFAULT } from '@core/simulacion-corte.js';
import { fmtTiempo } from '@core/cutting.js';
import { Boton } from '@/componentes/ui/boton';

const MARGEN = 14;
const VELOCIDADES = [1, 5, 20, 60];
const COLOR = { rapido: '#3b82f6', entrada: '#f59e0b', corte: '#e4572e', perforacion: '#8a97a5', vuelco: '#f59e0b', choque: '#dc2626' };

const d = (pts, X, Y) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('');

export function SimuladorCorte({ chapa, shapesById, material, espesor, gas, maquina, microUniones = [], alto = 440, alSujetar = null }) {
  const sim = useMemo(() => {
    if (!chapa || !material) return null;
    try {
      return simularChapa(chapa, shapesById, { material, espesor, gas, maquina, microUniones });
    } catch (e) {
      return { error: e.message };
    }
  }, [chapa, shapesById, material, espesor, gas, maquina, microUniones]);
  const contornos = useMemo(() => (chapa ? piezasDeChapa(chapa, shapesById) : []), [chapa, shapesById]);

  const [t, setT] = useState(0);
  const [corriendo, setCorriendo] = useState(false);
  const [vel, setVel] = useState(20);
  const total = sim?.totales?.total || 0;

  // Una simulación nueva arranca de cero
  useEffect(() => { setT(0); setCorriendo(false); }, [sim]);

  const ref = useRef({ t: 0, vel });
  ref.current.vel = vel;
  ref.current.t = t;
  useEffect(() => {
    if (!corriendo) return undefined;
    let id, antes = performance.now();
    const paso = (ahora) => {
      const dt = (ahora - antes) / 1000;
      antes = ahora;
      const nuevo = Math.min(total, ref.current.t + dt * ref.current.vel);
      setT(nuevo);
      if (nuevo >= total) { setCorriendo(false); return; }
      id = requestAnimationFrame(paso);
    };
    id = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(id);
  }, [corriendo, total]);

  const ancho = 720; // viewBox: el SVG escala solo al contenedor
  const altoDibujo = alto - 8;
  const vista = useMemo(() => {
    if (!chapa) return null;
    const esc = Math.min((ancho - 2 * MARGEN) / chapa.w, (altoDibujo - 2 * MARGEN) / chapa.h);
    const ox = (ancho - chapa.w * esc) / 2, oy = (altoDibujo - chapa.h * esc) / 2;
    return { esc, X: (x) => ox + x * esc, Y: (y) => oy + (chapa.h - y) * esc, ox, oy };
  }, [chapa, altoDibujo]);

  // Cada evento, ya pasado a coordenadas de pantalla, una sola vez
  const trazos = useMemo(() => {
    if (!sim?.eventos || !vista) return [];
    const { X, Y } = vista;
    return sim.eventos.map((e, i) => {
      if (e.tipo === 'perforacion') return <circle key={i} cx={X(e.punto[0])} cy={Y(e.punto[1])} r={1.3} fill={COLOR.perforacion} />;
      if (e.tipo === 'rapido') return <path key={i} d={d([e.desde, e.hasta], X, Y)} stroke={e.choque ? COLOR.choque : COLOR.rapido} strokeWidth={e.choque ? 1.2 : 0.7} strokeDasharray="3 3" fill="none" opacity={0.8} />;
      return <path key={i} d={d(e.pts, X, Y)} stroke={COLOR[e.tipo]} strokeWidth={e.tipo === 'corte' ? 1.4 : 1.1} fill="none" />;
    });
  }, [sim, vista]);

  const pos = sim?.eventos?.length ? posicionEn(sim, t) : null;
  const enCurso = pos && pos.fraccion < 1 ? sim.eventos[pos.indice] : null;
  const hechos = pos ? (pos.fraccion >= 1 ? pos.indice + 1 : pos.indice) : 0;

  if (!chapa) return <div className="flex items-center justify-center text-[13px] text-tenue" style={{ height: alto }}>Sin nesting para simular</div>;
  if (sim?.error) return <div className="flex items-center justify-center px-6 text-center text-[13px] text-tenue" style={{ height: alto }}>No se puede simular: {sim.error}</div>;
  if (!sim || !vista) return null;
  const { X, Y } = vista;
  const tt = sim.totales;
  const parte = (s) => (tt.total > 0 ? `${Math.round((s / tt.total) * 100)} %` : '—');

  return (
    <div className="flex flex-col" data-prueba="simulador-corte">
      <svg viewBox={`0 0 ${ancho} ${altoDibujo}`} className="w-full bg-[#f7f9fb] dark:bg-[#0f141b]" style={{ height: altoDibujo }} role="img" aria-label="Simulación del recorrido de corte">
        <rect x={vista.ox} y={vista.oy} width={chapa.w * vista.esc} height={chapa.h * vista.esc} className="fill-white stroke-[#9aa8b8] dark:fill-[#1a212b] dark:stroke-[#3d4a5a]" strokeWidth={1} />
        {contornos.flatMap((pieza, i) => pieza.map((pts, k) => (
          <path key={`${i}-${k}`} d={d(pts, X, Y)} className="stroke-[#c3ccd6] dark:stroke-[#3d4a5a]" strokeWidth={0.6} fill="none" />
        )))}
        {sim.riesgos.map((r, i) => (
          <rect key={`r${i}`} x={X(r.caja.minX) - 2} y={Y(r.caja.maxY) - 2} width={(r.caja.maxX - r.caja.minX) * vista.esc + 4} height={(r.caja.maxY - r.caja.minY) * vista.esc + 4}
            fill={r.tipo === 'choque' ? 'rgba(220,38,38,.12)' : 'rgba(245,158,11,.10)'} stroke={COLOR[r.tipo === 'choque' ? 'choque' : 'vuelco']} strokeWidth={0.8} strokeDasharray={r.tipo === 'choque' ? undefined : '2 2'}>
            <title>{r.msg}</title>
          </rect>
        ))}
        {trazos.slice(0, hechos)}
        {enCurso && enCurso.tipo !== 'perforacion' ? (
          <path
            d={d(enCurso.tipo === 'rapido' ? [enCurso.desde, pos.punto] : polilineaHasta(enCurso.pts, pos.fraccion), X, Y)}
            stroke={enCurso.tipo === 'rapido' ? COLOR.rapido : COLOR[enCurso.tipo]} strokeWidth={1.6} fill="none" strokeDasharray={enCurso.tipo === 'rapido' ? '3 3' : undefined}
          />
        ) : null}
        {pos ? (
          <g>
            <circle cx={X(pos.punto[0])} cy={Y(pos.punto[1])} r={pos.tipo === 'perforacion' ? 6 : 4} fill={pos.tipo === 'rapido' ? 'none' : 'rgba(228,87,46,.35)'} stroke={pos.tipo === 'rapido' ? COLOR.rapido : COLOR.corte} strokeWidth={1.4} />
          </g>
        ) : null}
      </svg>

      <div className="flex flex-wrap items-center gap-2 border-t border-borde px-3 py-2 text-[12px]">
        <Boton tam="sm" tono={corriendo ? 'neutro' : 'corte'} data-prueba="simular-play" onClick={() => { if (t >= total) setT(0); setCorriendo((c) => !c); }}>
          {corriendo ? <Pause /> : <Play />}{corriendo ? 'Pausa' : 'Simular'}
        </Boton>
        <Boton tam="iconoSm" tono="fantasma" aria-label="Volver al principio" onClick={() => { setCorriendo(false); setT(0); }}><RotateCcw /></Boton>
        <input
          type="range" min={0} max={total} step={total / 1000 || 1} value={t}
          onChange={(e) => { setCorriendo(false); setT(Number(e.target.value)); }}
          className="min-w-[140px] flex-1 accent-[#e4572e]" aria-label="Momento de la simulación"
        />
        <span className="font-mono tabular text-suave">{fmtTiempo(t)} / {fmtTiempo(total)}</span>
        <select value={vel} onChange={(e) => setVel(Number(e.target.value))} className="rounded-md border border-borde bg-panel px-1.5 py-0.5" aria-label="Velocidad de reproducción">
          {VELOCIDADES.map((v) => <option key={v} value={v}>×{v}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-1 border-t border-borde px-3 py-2 text-[12px] sm:grid-cols-4" data-prueba="simulador-totales">
        <Dato color={COLOR.corte} txt="Corte" val={`${fmtTiempo(tt.corte)} · ${parte(tt.corte)}`} sub={`${(tt.largoCorte / 1000).toFixed(2)} m`} />
        <Dato color={COLOR.perforacion} txt="Perforaciones" val={`${fmtTiempo(tt.perforacion)} · ${parte(tt.perforacion)}`} sub={`${tt.perforaciones} perforaciones`} />
        <Dato color={COLOR.entrada} txt="Entradas" val={`${fmtTiempo(tt.entrada)} · ${parte(tt.entrada)}`} sub={`${(tt.largoEntradas / 1000).toFixed(2)} m`} />
        <Dato color={COLOR.rapido} txt="Rápidos (en vacío)" val={`${fmtTiempo(tt.rapido)} · ${parte(tt.rapido)}`} sub={`${(tt.distanciaRapida / 1000).toFixed(1)} m · ${tt.pasadasSobreSueltas} sobre piezas sueltas`} />
      </div>
      <div className="border-t border-borde px-3 py-1.5 text-[11.5px] text-tenue">
        Chapa simulada: {fmtTiempo(tt.total)} de movimiento ({fmtTiempo(tt.conEficiencia)} con la eficiencia de la máquina), sin carga ni setup.
        Haz encendido {fmtTiempo(tt.haz)} con {tt.gas}. Paso de listones {sim.pasoListones} mm{sim.pasoListones === PASO_LISTONES_DEFAULT ? ' (estimado: cargá el real en Máquinas)' : ''}.
      </div>
      {sim.avisos.length ? (
        <ul className="border-t border-borde px-3 py-1.5 text-[12px]" data-prueba="simulador-avisos">
          {sim.avisos.map((a, i) => (
            <li key={i} className={a.nivel === 'error' ? 'text-peligro-500' : a.nivel === 'aviso' ? 'text-amber-600 dark:text-amber-400' : 'text-tenue'}>{a.msg}</li>
          ))}
          {alSujetar && sim.riesgos.length ? (
            <li className="mt-1">
              <Boton tam="sm" data-prueba="simular-sujetar" onClick={alSujetar}>Poner micro-uniones en este ítem</Boton>
              <span className="ml-2 text-tenue">Suma el repaso manual al precio: es una decisión del ítem.</span>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

function Dato({ color, txt, val, sub }) {
  return (
    <div className="flex flex-col">
      <span className="flex items-center gap-1.5 text-tenue"><span className="size-2 rounded-full" style={{ background: color }} />{txt}</span>
      <span className="font-mono tabular">{val}</span>
      <span className="text-[11px] text-tenue">{sub}</span>
    </div>
  );
}
