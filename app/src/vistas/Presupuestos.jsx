/**
 * Presupuestos — la lista desde la que se decide.
 *
 * No es un historial: es la cartera abierta. Lo que hace falta saber al entrar
 * no es "cuántos hay" sino **cuáles hay que mirar hoy**, y con la inflación
 * argentina eso cambia solo aunque nadie toque nada: un presupuesto que se
 * mandó hace dos semanas puede haber quedado por debajo del costo porque
 * subió la chapa.
 *
 * Por eso arriba va el riesgo y no un contador.
 *
 * ⚠️ El riesgo de cada fila se calcula con `impactoMaterialRapido()`, que es
 * EXACTO para el material y no mira nada más. Recotizar cada presupuesto
 * significaría anidar cada uno: con cincuenta, varios segundos de pantalla
 * congelada para pintar una tabla. El número fino sale al abrirlo.
 */

import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Plus, Search, Pencil, Factory, Trash2, TriangleAlert, OctagonAlert, ArrowUpRight,
  Wrench,
} from 'lucide-react';

import { api } from '@/lib/api';
import { usarEstado } from '@/lib/estado';
import { money, num, fecha, ESTADOS_PRESUPUESTO } from '@/lib/formato';
import { Panel, PanelCab, PanelCuerpo, Vacio } from '@/componentes/ui/panel';
import { Boton } from '@/componentes/ui/boton';
import { Entrada, Selector, Opcion } from '@/componentes/ui/campos';
import { Insignia } from '@/componentes/ui/insignia';
import { Dialogo, ContenidoDialogo } from '@/componentes/ui/varios';
import { cn } from '@/lib/utils';
import { impactoMaterialRapido, carteraEnRiesgo, baseDeCosto, baseQueSeMovio } from '@core/vigencia.js';
import { calcularCostoHoraMaquina, calcularEstructura } from '@core/costos.js';
import { rentabilidad } from '@core/rentabilidad.js';
import { SeguimientoPresupuestos, DialogoPerdido } from './presupuestos/Seguimiento';

export function VistaPresupuestos() {
  const materiales = usarEstado((s) => s.materiales);
  const config = usarEstado((s) => s.config);
  const maquinas = usarEstado((s) => s.maquinas);
  const sim = usarEstado((s) => s.simbolo());
  const navegar = useNavigate();
  const qc = useQueryClient();

  const [busca, setBusca] = useState('');
  const [estado, setEstado] = useState('__todos__');
  const [soloRiesgo, setSoloRiesgo] = useState(false);
  const [orden, setOrden] = useState('fecha');
  const [aBorrar, setABorrar] = useState(null);
  const [perdiendo, setPerdiendo] = useState(null);

  const { data: presupuestos = [], isLoading } = useQuery({
    queryKey: ['presupuestos'],
    queryFn: () => api.get('presupuestos'),
  });

  const recargar = () => qc.invalidateQueries({ queryKey: ['presupuestos'] });

  /* La base con la que se cotizaría HOY. Se calcula una vez para toda la
     lista: es la misma para todos los presupuestos. */
  const baseHoy = useMemo(() => {
    const laser = (maquinas || []).find((m) => m.tipo === 'laser');
    if (!laser || !config) return null;
    const estructura = calcularEstructura(config.estructura);
    return baseDeCosto({
      config, maquinas,
      costoHoraLaser: calcularCostoHoraMaquina(laser, estructura).total,
    });
  }, [config, maquinas]);

  /* Riesgo por presupuesto. El catálogo de materiales es el mismo para todos,
     así que se recorre una vez por lista y no una vez por fila. */
  const conRiesgo = useMemo(
    () =>
      presupuestos.map((p) => ({
        p,
        riesgo: impactoMaterialRapido(p, materiales),
        // Distinto del riesgo de material: acá el acero puede no haberse
        // movido y el precio estar viejo igual.
        base: baseHoy ? baseQueSeMovio(p._baseCosto, baseHoy) : null,
        // `rentabilidad` espera la forma de una cotización; el presupuesto
        // guardado ya trae el resumen con lo que hace falta.
        rinde: rentabilidad({ resumen: p.resumen, items: [] }),
      })),
    [presupuestos, materiales, baseHoy]
  );

  const cartera = useMemo(
    () => carteraEnRiesgo(presupuestos, materiales, baseHoy ? { baseHoy } : {}),
    [presupuestos, materiales, baseHoy]
  );

  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return conRiesgo.filter(({ p, riesgo, base }) => {
      if (estado !== '__todos__' && (p.estado || 'borrador') !== estado) return false;
      if (soloRiesgo && !(riesgo?.enRojo || Math.abs(riesgo?.pct ?? 0) >= 1.5 || base)) return false;
      if (!q) return true;
      return (
        String(p.numero || '').toLowerCase().includes(q) ||
        String(p.cliente?.nombre || '').toLowerCase().includes(q) ||
        (p.items || []).some((i) => String(i.nombre || '').toLowerCase().includes(q))
      );
    });
  }, [conRiesgo, busca, estado, soloRiesgo]);

  /* Por fecha se ve qué pasó; por rendimiento se ve qué empujar. La segunda
     sólo importa cuando hay más trabajo que máquina, que es justo el momento
     en que ordenar por fecha no sirve para nada. */
  const listaOrdenada = useMemo(() => {
    const l = [...lista];
    if (orden === 'rendimiento') {
      return l.sort((a, b) => (b.rinde?.utilidadPorHora ?? -1) - (a.rinde?.utilidadPorHora ?? -1));
    }
    if (orden === 'total') {
      return l.sort((a, b) => (b.p.resumen?.total ?? 0) - (a.p.resumen?.total ?? 0));
    }
    return l.sort((a, b) =>
      String(b.p.creado || b.p.fecha || '').localeCompare(String(a.p.creado || a.p.fecha || ''))
    );
  }, [lista, orden]);

  const abrir = (p) => navegar(`/cotizador?id=${p.id}`);

  const aProduccion = async (p) => {
    try {
      const salida = await api.post('ordenes/aprobar', { presupuestoId: p.id });
      const ot = salida.orden || salida;
      const n = salida.reservadas;
      const detalle = n ? ` · ${n} unidad${n === 1 ? '' : 'es'} de retazo reservada${n === 1 ? '' : 's'}` : '';
      toast.success(`Orden ${ot.numero} creada${detalle}`);
      recargar();
      // La OT nueva tiene que estar en Producción al entrar, no 30 s después.
      qc.invalidateQueries({ queryKey: ['ordenes'] });
    } catch (e) {
      toast.error('No se pudo aprobar: ' + e.message);
    }
  };

  const cambiarEstado = async (p, nuevo, extra = {}) => {
    // Aprobar no es cambiar una etiqueta: crea la orden y reserva retazos.
    if (nuevo === 'aprobado' && p.estado !== 'aprobado') return aProduccion(p);
    // Perder un presupuesto sin decir por qué no deja nada que corregir
    if (nuevo === 'rechazado' && !extra.motivoPerdida) return setPerdiendo(p);
    try {
      await api.put('presupuestos/' + p.id, { estado: nuevo, ...extra });
      recargar();
      toast.success('Estado actualizado');
    } catch (e) {
      toast.error('No se pudo actualizar: ' + e.message);
    }
  };

  const borrar = async () => {
    const p = aBorrar;
    setABorrar(null);
    try {
      await api.del('presupuestos/' + p.id);
      recargar();
      toast.success('Presupuesto eliminado');
    } catch (e) {
      toast.error('No se pudo eliminar: ' + e.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-tinta">Presupuestos</h1>
          <p className="mt-0.5 text-[13px] text-suave">
            La cartera abierta y qué hay que revisar antes de sostener un precio
          </p>
        </div>
        <Boton tono="corte" comoHijo>
          <Link to="/cotizador"><Plus />Nuevo presupuesto</Link>
        </Boton>
      </div>

      {/* `baseCambiada` entra en la condición porque puede ser lo único que
          pasó: ningún material se movió y aun así el precio quedó viejo. */}
      {cartera.enRojo > 0 || cartera.subieron > 0 || cartera.baseCambiada > 0 ? (
        <Panel className={cn('border-l-4', cartera.enRojo ? 'border-l-peligro-500' : 'border-l-alerta-500')}>
          <PanelCuerpo className="flex flex-wrap items-center gap-x-6 gap-y-3">
            {cartera.enRojo > 0 ? (
              <div className="flex items-start gap-2">
                <OctagonAlert className="mt-0.5 size-4 shrink-0 text-peligro-500" />
                <div>
                  <div className="text-[13px] font-semibold">
                    {cartera.enRojo} presupuesto{cartera.enRojo === 1 ? '' : 's'}{' '}
                    {cartera.enRojo === 1 ? 'quedó' : 'quedaron'} por debajo del costo
                  </div>
                  <div className="tabular text-[11.5px] text-suave">
                    Sostenerlos cuesta {money(cartera.montoEnRiesgo, sim, 0)} de bolsillo
                  </div>
                </div>
              </div>
            ) : null}

            {cartera.subieron > 0 ? (
              <div className="flex items-start gap-2">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-alerta-500" />
                <div>
                  <div className="text-[13px] font-semibold">
                    {cartera.subieron} con el costo más alto que cuando se cotizó
                  </div>
                  <div className="text-[11.5px] text-suave">Todavía dejan ganancia, pero menos</div>
                </div>
              </div>
            ) : null}

            {cartera.baseCambiada > 0 ? (
              <div className="flex items-start gap-2">
                <Wrench className="mt-0.5 size-4 shrink-0 text-alerta-500" />
                <div>
                  <div className="text-[13px] font-semibold">
                    {cartera.baseCambiada} se cotizó{cartera.baseCambiada === 1 ? '' : 'saron'} con
                    otra base de cálculo
                  </div>
                  <div className="text-[11.5px] text-suave">
                    Cambió el setup, el aprovechamiento, el margen o el costo por hora. Abrilos para
                    ver el precio de hoy.
                  </div>
                </div>
              </div>
            ) : null}

            <Boton
              tam="sm"
              tono={soloRiesgo ? 'corte' : 'neutro'}
              className="ml-auto"
              onClick={() => setSoloRiesgo((v) => !v)}
            >
              {soloRiesgo ? 'Ver todos' : 'Ver sólo los que cambiaron'}
            </Boton>
          </PanelCuerpo>
        </Panel>
      ) : null}

      <SeguimientoPresupuestos presupuestos={presupuestos} config={config} sim={sim} alCambio={recargar} />

      <Panel>
        <PanelCab
          acciones={
            <span className="tabular text-[11px] text-tenue">
              {lista.length} de {presupuestos.length}
            </span>
          }
        >
          <div className="relative w-full max-w-[300px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-tenue" />
            <Entrada
              placeholder="Buscar por número, cliente o pieza…"
              className="h-8 pl-8"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
          <Selector valor={orden} alCambiar={setOrden} className="h-8 w-[190px]">
            <Opcion valor="fecha">Más recientes primero</Opcion>
            <Opcion valor="rendimiento" detalle="lo que deja cada hora de máquina">
              Los que más rinden
            </Opcion>
            <Opcion valor="total">Los de mayor total</Opcion>
          </Selector>
          <Selector valor={estado} alCambiar={setEstado} className="h-8 w-[168px]">
            <Opcion valor="__todos__">Todos los estados</Opcion>
            {Object.entries(ESTADOS_PRESUPUESTO).map(([k, v]) => (
              <Opcion key={k} valor={k}>{v.txt}</Opcion>
            ))}
          </Selector>
        </PanelCab>

        <PanelCuerpo sinPad>
          {isLoading ? (
            <div className="space-y-2 p-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-10 animate-pulse rounded bg-panel-alto" />
              ))}
            </div>
          ) : !lista.length ? (
            <Vacio
              icono={<Search />}
              titulo={presupuestos.length ? 'Ningún presupuesto coincide' : 'Todavía no hay presupuestos'}
              detalle={
                presupuestos.length
                  ? 'Probá con otro texto o sacá el filtro.'
                  : 'Cotizá el primero y va a aparecer acá.'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-borde">
                    {['N°', 'Cliente', 'Fecha', 'Ítems', 'Piezas', 'Peso', 'Total', '$/h máquina', 'Cambio', 'Estado', ''].map(
                      (t, i) => (
                        <th
                          key={t + i}
                          className={cn(
                            'whitespace-nowrap px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-tenue',
                            [3, 4, 5, 6, 7].includes(i) ? 'text-right' : 'text-left'
                          )}
                        >
                          {t}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {listaOrdenada.map(({ p, riesgo, rinde }) => {
                    const r = p.resumen || {};
                    return (
                      <tr
                        key={p.id}
                        className={cn(
                          'border-b border-borde transition-colors last:border-0 hover:bg-panel-alto',
                          riesgo?.enRojo && 'bg-peligro-500/5'
                        )}
                      >
                        <td className="px-3 py-2">
                          <button
                            onClick={() => abrir(p)}
                            className="cursor-pointer font-mono text-xs text-corte-500 hover:underline"
                          >
                            {p.numero || '—'}
                          </button>
                        </td>
                        <td className="max-w-[200px] truncate px-3 py-2">
                          <button onClick={() => abrir(p)} className="cursor-pointer text-left hover:underline">
                            {p.cliente?.nombre || '—'}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-xs text-suave">
                          {fecha(p.fecha || p.creado)}
                        </td>
                        <td className="tabular px-3 py-2 text-right">{p.items?.length || 0}</td>
                        <td className="tabular px-3 py-2 text-right">{r.piezasTotales ?? '—'}</td>
                        <td className="tabular whitespace-nowrap px-3 py-2 text-right">
                          {r.pesoTotal != null ? num(r.pesoTotal, 1) + ' kg' : '—'}
                        </td>
                        <td className="tabular whitespace-nowrap px-3 py-2 text-right font-semibold">
                          {money(r.total, sim, 0)}
                        </td>
                        <td
                          className="tabular whitespace-nowrap px-3 py-2 text-right"
                          title={
                            rinde?.utilidadPorHora != null
                              ? `${money(rinde.utilidad, sim, 0)} de utilidad en ${num(rinde.horas, 2)} h de máquina`
                              : 'Sin tiempo de producción guardado'
                          }
                        >
                          {rinde?.utilidadPorHora != null ? (
                            <span className={cn(orden === 'rendimiento' && 'font-semibold')}>
                              {money(rinde.utilidadPorHora, sim, 0)}
                            </span>
                          ) : (
                            <span className="text-[11px] text-tenue">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <CeldaCambio riesgo={riesgo} sim={sim} />
                        </td>
                        <td className="px-3 py-2">
                          <Selector
                            valor={p.estado || 'borrador'}
                            alCambiar={(v) => cambiarEstado(p, v)}
                            className="h-7 w-[132px] text-xs"
                          >
                            {Object.entries(ESTADOS_PRESUPUESTO).map(([k, v]) => (
                              <Opcion key={k} valor={k}>{v.txt}</Opcion>
                            ))}
                          </Selector>
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex gap-1">
                            <Boton tam="iconoSm" title="Abrir en el cotizador" onClick={() => abrir(p)}>
                              <Pencil />
                            </Boton>
                            <Boton tam="iconoSm" title="Pasar a producción" onClick={() => aProduccion(p)}>
                              <Factory />
                            </Boton>
                            <Boton tono="peligro" tam="iconoSm" title="Eliminar" onClick={() => setABorrar(p)}>
                              <Trash2 />
                            </Boton>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </PanelCuerpo>
      </Panel>

      {perdiendo ? <DialogoPerdido presupuesto={perdiendo} alCerrar={() => setPerdiendo(null)} alConfirmar={(motivo) => {
        const p = perdiendo;
        setPerdiendo(null);
        cambiarEstado(p, 'rechazado', { motivoPerdida: motivo });
      }} /> : null}

      <Dialogo open={!!aBorrar} onOpenChange={(v) => !v && setABorrar(null)}>
        <ContenidoDialogo titulo="Eliminar presupuesto" ancho="max-w-md">
          <p className="text-[13px] leading-relaxed">
            Se va a borrar el presupuesto <strong>{aBorrar?.numero || ''}</strong> de{' '}
            <strong>{aBorrar?.cliente?.nombre || 'sin cliente'}</strong>. No se puede deshacer.
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <Boton onClick={() => setABorrar(null)}>Cancelar</Boton>
            <Boton tono="peligro" onClick={borrar}>Eliminar</Boton>
          </div>
        </ContenidoDialogo>
      </Dialogo>
    </div>
  );
}

/**
 * Cuánto se movió el material desde que se cotizó.
 *
 * Un guión no es lo mismo que un cero: si el presupuesto es anterior a que se
 * guardara el precio por ítem, no se puede saber — y decir "0 %" sería mentir
 * para el lado tranquilizador.
 */
function CeldaCambio({ riesgo, sim }) {
  if (!riesgo) {
    return (
      <span
        className="text-[11px] text-tenue"
        title="Cotizado antes de que se guardara el precio del material: no se puede comparar"
      >
        —
      </span>
    );
  }

  if (riesgo.enRojo) {
    return (
      <Insignia
        tono="rojo"
        title={`Sostenerlo cuesta ${money(Math.abs(riesgo.utilidadEstimadaHoy || 0), sim, 0)} de bolsillo`}
      >
        <OctagonAlert className="size-3" />
        bajo costo
      </Insignia>
    );
  }

  if (riesgo.pct == null || Math.abs(riesgo.pct) < 1.5) {
    return <span className="text-[11px] text-tenue">sin cambios</span>;
  }

  const sube = riesgo.pct > 0;
  return (
    <Insignia
      tono={sube ? 'amarillo' : 'verde'}
      title={
        `${sube ? 'Más' : 'Menos'} costo de material: ${money(Math.abs(riesgo.delta), sim, 0)}` +
        (riesgo.parcial ? ' · parcial: hay ítems sin precio guardado' : '')
      }
    >
      <ArrowUpRight className={cn('size-3', !sube && 'rotate-90')} />
      {sube ? '+' : ''}
      {riesgo.pct.toFixed(1)} %
    </Insignia>
  );
}
