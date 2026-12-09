/** Tablero MES de sólo lectura: nunca envía órdenes ni movimientos al CNC. */

import { useQuery } from '@tanstack/react-query';
import {
  Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { Activity, AlertTriangle, Cpu, Gauge, CirclePause, PlayCircle, Radio, ShieldCheck, WifiOff, Zap } from 'lucide-react';
import { api } from '@/lib/api';
import { Panel, PanelCab, PanelTitulo, PanelCuerpo, Vacio } from '@/componentes/ui/panel';
import { Aviso } from '@/componentes/ui/varios';
import { Insignia } from '@/componentes/ui/insignia';
import { num, pct } from '@/lib/formato';
import { RecorridoCabezal } from '@/componentes/visores/RecorridoCabezal';
import { usarEstado } from '@/lib/estado';

const ESTADO = {
  apagada: ['Apagada', 'gris'], inactiva: ['En espera', 'gris'], preparando: ['Preparando', 'amarillo'],
  produciendo: ['Produciendo', 'verde'], pausada: ['Pausada', 'amarillo'], alarma: ['Alarma', 'rojo'],
};

function hora(iso) {
  return new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function duracion(seg) {
  if (!Number.isFinite(seg)) return '—';
  const h = Math.floor(seg / 3600);
  const m = Math.floor((seg % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}

/** De dónde salen las horas de haz. Se dice siempre: no es lo mismo el
    contador de la fuente que una deducción por el estado del CNC. */
const FUENTE_EMISION = {
  contador: 'contador de la fuente',
  potencia: 'potencia óptica muestreada',
  estado: 'cota superior: tiempo produciendo, incluye rápidos',
};

function horasTexto(h) {
  if (h == null) return '—';
  return h < 1 ? `${num(h * 60, 0)} min` : `${num(h, 2)} h`;
}

function Kpi({ titulo, valor, detalle, Icono }) {
  return <Panel><PanelCuerpo><div className="flex items-start justify-between"><div><div className="text-[10px] font-bold uppercase tracking-wide text-tenue">{titulo}</div><div className="mt-1 text-2xl font-bold tabular-nums text-tinta">{valor}</div><div className="mt-1 text-[11px] text-suave">{detalle}</div></div><Icono className="size-5 text-corte-500" /></div></PanelCuerpo></Panel>;
}

export function VistaMaquinaEnVivo() {
  // El área de trabajo sale de la máquina cargada, no de un número fijo: el
  // marco del visor tiene que ser el de ESTA máquina o los puntos "fuera del
  // área" serían mentira.
  const laser = usarEstado((s) => s.laser());
  const { data, isError, error } = useQuery({
    queryKey: ['telemetria', 'laser-3kw'],
    queryFn: () => api.get('telemetria?maquina=laser-3kw&horas=8'),
    refetchInterval: 3000,
    staleTime: 1000,
  });
  const muestras = (data?.muestras || []).map((m) => ({ ...m, hora: hora(m.fecha) }));
  const r = data?.resumen;
  const u = r?.ultima;
  const [estadoTexto, estadoTono] = ESTADO[u?.estado] || ['Sin datos', 'gris'];
  const act = data?.actividad;
  const em = act?.emision;
  const alarmas = act?.alarmas || [];

  return <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-xl font-bold tracking-tight">Máquina en vivo</h1><p className="text-[13px] text-suave">Estado, programa y comportamiento del láser de 3 kW</p></div>
      <div className="flex items-center gap-2"><Insignia tono={r?.conectada ? 'verde' : 'rojo'}><Radio className="mr-1 inline size-3" />{r?.conectada ? 'Datos en vivo' : 'Sin señal'}</Insignia><Insignia tono={estadoTono}>{estadoTexto}</Insignia></div>
    </div>

    {isError ? <Aviso nivel="error">No se pudo leer la máquina: {error.message}</Aviso> : null}
    {!muestras.length ? <Aviso nivel="info"><strong>Pasarela preparada, todavía sin controlador conectado.</strong> Corré <code>npm run simular-maquina</code> para validar el tablero. Para datos reales hay que relevar marca, modelo de CNC y si expone OPC UA, MTConnect o API del fabricante.</Aviso> : null}
    <Aviso nivel="info"><ShieldCheck className="mr-1 inline size-3.5" />Esta conexión es de sólo lectura. KORT no envía código, movimientos ni cambios de parámetros al CNC.</Aviso>

    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Kpi titulo="Estado actual" valor={estadoTexto} detalle={r?.conectada ? `última muestra hace ${num(r.edadSeg, 0)} s` : 'sin telemetría reciente'} Icono={Activity} />
      <Kpi titulo="Programa" valor={u?.programa || '—'} detalle={u?.ordenId ? `OT ${u.ordenId}` : 'sin OT asociada'} Icono={PlayCircle} />
      <Kpi titulo="Avance" valor={u?.progreso != null ? pct(u.progreso, 0) : '—'} detalle={u?.gas ? `gas ${u.gas}` : 'sin dato de proceso'} Icono={Gauge} />
      <Kpi titulo="Disponibilidad observada" valor={r?.disponibilidad == null ? '—' : pct(r.disponibilidad * 100, 1)} detalle="produciendo ÷ tiempo conectado planificado" Icono={Cpu} />
    </div>

    {act ? <div className="grid gap-3 sm:grid-cols-3">
      <Kpi
        titulo="Horas de haz"
        valor={horasTexto(em?.horas)}
        detalle={em?.fuente ? `${FUENTE_EMISION[em.fuente]}${em.fuente === 'contador' && em.resolucionContador >= 1 ? ' · cuenta horas enteras (± 1 h)' : ''}${em.descartes?.length ? ` · ${em.descartes.length} lectura(s) imposibles descartadas` : ''}` : 'sin datos'}
        Icono={Zap}
      />
      <Kpi titulo="Tiempo ocioso" valor={duracion(act.ocioso.segundos)} detalle={`en espera ${duracion(act.ocioso.inactiva)} · pausada ${duracion(act.ocioso.pausada)}`} Icono={CirclePause} />
      <Kpi titulo="Sin señal" valor={duracion(act.sinSenal.segundos)} detalle={act.sinSenal.cortes ? `${act.sinSenal.cortes} corte(s) de la pasarela: no se atribuyen a nadie` : 'la pasarela no se cortó'} Icono={WifiOff} />
    </div> : null}

    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <Panel className="xl:col-span-2">
        <PanelCab
          acciones={u?.laser ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-suave">
              {u.laser.potenciaW != null ? (
                <span className="tabular"><strong className="text-tinta">{num(u.laser.potenciaW, 0)} W</strong> ópticos</span>
              ) : null}
              {u.laser.tempC != null ? <span className="tabular">{num(u.laser.tempC, 1)} °C</span> : null}
              {u.laser.horasEmitiendo != null ? (
                <span className="tabular">{num(u.laser.horasEmitiendo, 0)} h emitiendo</span>
              ) : null}
              {u.laser.alarma ? <span className="font-semibold text-peligro-500">{u.laser.alarma}</span> : null}
            </div>
          ) : null}
        >
          <Radio className="size-3.5 text-corte-500" />
          <PanelTitulo>Recorrido del cabezal</PanelTitulo>
        </PanelCab>
        <PanelCuerpo>
          <RecorridoCabezal
            tramos={data?.recorrido || []}
            area={laser?.areaTrabajo}
            ultima={u?.posicion}
          />
        </PanelCuerpo>
      </Panel>

      <Panel>
        <PanelCab><Activity className="size-3.5 text-corte-500" /><PanelTitulo>Proceso — últimas 8 horas</PanelTitulo></PanelCab>
        <PanelCuerpo>
          {muestras.length ? <div className="h-[330px]"><ResponsiveContainer width="100%" height="100%"><AreaChart data={muestras} margin={{ top: 10, right: 18, bottom: 0, left: 0 }}>
            <defs><linearGradient id="potencia-maquina" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e4572e" stopOpacity=".45"/><stop offset="1" stopColor="#e4572e" stopOpacity=".02"/></linearGradient></defs>
            <CartesianGrid strokeDasharray="3 3" opacity={0.18}/><XAxis dataKey="hora" minTickGap={45} tick={{ fontSize: 10 }}/><YAxis yAxisId="pct" domain={[0, 100]} tick={{ fontSize: 10 }} unit=" %"/><YAxis yAxisId="vel" orientation="right" tick={{ fontSize: 10 }}/>
            <Tooltip labelFormatter={(x) => `Hora ${x}`} formatter={(v, nombre) => [num(v, 0), nombre]}/>
            <Area yAxisId="pct" type="monotone" dataKey="potenciaPct" name="Potencia %" stroke="#e4572e" fill="url(#potencia-maquina)" isAnimationActive={false}/>
            <Line yAxisId="pct" type="monotone" dataKey="progreso" name="Avance %" stroke="#3da56b" dot={false} strokeWidth={2} isAnimationActive={false}/>
            <Line yAxisId="vel" type="monotone" dataKey="velocidadMMMin" name="Velocidad mm/min" stroke="#4d83c3" dot={false} strokeWidth={1.5} isAnimationActive={false}/>
          </AreaChart></ResponsiveContainer></div> : <Vacio icono={<Activity />} titulo="Esperando muestras" detalle="El gráfico aparece cuando la pasarela recibe telemetría." />}
        </PanelCuerpo>
      </Panel>

      <Panel>
        <PanelCab><AlertTriangle className="size-3.5 text-alerta-500" /><PanelTitulo>Alarmas recientes</PanelTitulo></PanelCab>
        <PanelCuerpo sinPad>
          {alarmas.length ? <div>{alarmas.map((a) => <div key={`${a.desde}-${a.texto}`} className="border-b border-borde p-3 last:border-0"><div className="flex justify-between gap-2"><Insignia tono={a.abierta ? 'rojo' : 'amarillo'}>{a.abierta ? 'activa' : duracion(a.segundos)}</Insignia><span className="text-[10px] text-tenue">{hora(a.desde)}{a.abierta ? '' : ` – ${hora(a.hasta)}`}</span></div><div className="mt-1 text-[12px] text-tinta">{a.texto}</div><div className="mt-1 text-[10px] text-suave">{a.fuente === 'fuente' ? 'fuente láser' : 'control CNC'} · {a.programa || 'sin programa'}</div></div>)}</div> : <Vacio icono={<ShieldCheck />} titulo="Sin alarmas en el período" detalle="Las alarmas del controlador y de la fuente quedan trazadas con inicio, fin y programa." />}
        </PanelCuerpo>
      </Panel>
    </div>

    {r ? <Panel><PanelCab><PanelTitulo>Tiempo observado por estado</PanelTitulo></PanelCab><PanelCuerpo><div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">{Object.entries(r.segundosPorEstado || {}).map(([estado, seg]) => <div key={estado} className="rounded-lg border border-borde bg-panel-alto p-3"><div className="text-[10px] uppercase text-tenue">{ESTADO[estado]?.[0] || estado}</div><div className="mt-1 font-semibold tabular-nums">{duracion(seg)}</div></div>)}</div><p className="mt-3 text-[11px] text-suave">No se muestra OEE hasta disponer de ciclo ideal y piezas buenas/rechazadas confiables. La disponibilidad sola no se disfraza de OEE.</p></PanelCuerpo></Panel> : null}

    {act?.ocioso?.paradas?.length ? <Panel>
      <PanelCab><CirclePause className="size-3.5 text-alerta-500" /><PanelTitulo>Paradas de {Math.round(act.ocioso.paradaMinSeg / 60)} min o más</PanelTitulo></PanelCab>
      <PanelCuerpo sinPad>
        {act.ocioso.paradas.map((p) => <div key={p.desde} className="flex items-center justify-between gap-3 border-b border-borde px-4 py-2 text-[12px] last:border-0">
          <span className="tabular-nums text-suave">{hora(p.desde)} – {hora(p.hasta)}</span>
          <Insignia tono={ESTADO[p.estado]?.[1] || 'gris'}>{ESTADO[p.estado]?.[0] || p.estado}</Insignia>
          <span className="flex-1 truncate text-tenue">{p.programa ? `después de ${p.programa}` : ''}</span>
          <strong className="tabular-nums">{duracion(p.segundos)}</strong>
        </div>)}
      </PanelCuerpo>
    </Panel> : null}
  </div>;
}
