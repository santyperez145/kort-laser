/**
 * Tandas: cortar piezas de varias OT en la misma chapa.
 *
 * El cálculo vive en `@core/tandas.js`; acá sólo se propone, se arma y se
 * corta. La clasificación de cada pieza se escribe en SU OT, en la posición
 * del nesting vendido: la tanda no tiene estados propios de pieza.
 */
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Download, Layers3, Merge, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { descargar, pct } from '@/lib/formato';
import { usarEstado } from '@/lib/estado';
import { Panel, PanelCab, PanelCuerpo, PanelTitulo } from '@/componentes/ui/panel';
import { Boton } from '@/componentes/ui/boton';
import { Insignia } from '@/componentes/ui/insignia';
import { Aviso } from '@/componentes/ui/varios';
import { Campo, Entrada, Selector, Opcion } from '@/componentes/ui/campos';
import { VisorNesting } from '@/componentes/visores/VisorNesting';
import { gruposCombinables, armarTanda, tandasActivas, puedeDeshacerTanda } from '@core/tandas.js';
import { retazoSeguroDePrograma } from '@core/produccion.js';
import { generarDXFNesting, resumenOrdenDeCorte } from '@core/dxf-write.js';
import { textoOrdenDeCorte } from '../cotizador/acciones';
import { aplicarMicroUniones } from '@core/micro-uniones.js';

export function usarTandas() {
  return useQuery({ queryKey: ['tandas'], queryFn: () => api.get('tandas'), refetchInterval: 15000 });
}

/** Lista de propuestas y de tandas armadas, para la columna de la cola. */
export function PanelTandas({ ordenes, tandas, tandaVista, alVer }) {
  const qc = useQueryClient();
  const config = usarEstado((s) => s.config);
  const [pruebas, setPruebas] = useState({});
  const grupos = useMemo(() => gruposCombinables(ordenes, tandas), [ordenes, tandas]);
  const activas = tandasActivas(tandas);
  const armar = useMutation({
    mutationFn: (cuerpo) => api.post('tandas', cuerpo),
    onSuccess: async (r) => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['tandas'] }), qc.invalidateQueries({ queryKey: ['ordenes'] })]);
      toast.success(`Tanda ${r.tanda.numero} armada: ${r.tanda.chapasAntes} → ${r.tanda.chapasDespues} chapas.`);
      alVer(r.tanda.id);
    },
    onError: (e) => toast.error(e.message),
  });
  const probar = (g) => {
    const prod = config?.produccion || {};
    const r = armarTanda(g.miembros, ordenes, {
      separacion: prod.separacionPiezas ?? 5, margen: prod.margenChapa ?? 10,
      formaReal: prod.nestingFormaReal !== false, calidad: 'maxima', tandas,
    });
    setPruebas((x) => ({ ...x, [g.clave]: r }));
    if (!r.ok) toast.info(`No conviene juntarlas: ${r.motivo}.`);
  };
  if (!grupos.length && !activas.length) return null;
  return <Panel data-prueba="panel-tandas">
    <PanelCab><Merge className="size-4 text-corte-500"/><PanelTitulo>Juntar OT en la misma chapa</PanelTitulo></PanelCab>
    <PanelCuerpo className="space-y-2">
      {grupos.map((g) => {
        const r = pruebas[g.clave];
        return <div key={g.clave} className="rounded-lg border border-borde p-2 text-xs">
          <div className="font-semibold">{g.material} {g.espesor} mm · {g.gas} · {g.chapa.w}×{g.chapa.h}</div>
          <div className="text-tenue">{g.miembros.map((m) => `OT ${m.numero} (${m.chapas})`).join(' + ')}</div>
          <div className="mt-2 flex items-center justify-between gap-2">
            {r?.ok
              ? <span className="text-chapa-500"><b>{r.chapasAntes} → {r.chapasDespues} chapas</b></span>
              : <span className="text-tenue">{r ? r.motivo : 'Sin probar'}</span>}
            {r?.ok
              ? <Boton tam="sm" tono="corte" disabled={armar.isPending} onClick={() => armar.mutate({ miembros: r.tanda.miembros.map(({ ordenId, programaId }) => ({ ordenId, programaId })), layout: r.tanda.layout })}><Check/> Armar tanda</Boton>
              : <Boton tam="sm" onClick={() => probar(g)}>Probar</Boton>}
          </div>
        </div>;
      })}
      {activas.map((t) => <button key={t.id} onClick={() => alVer(t.id)}
        className={`w-full rounded-lg border p-2 text-left text-xs ${t.id === tandaVista ? 'border-corte-500 bg-corte-500/10' : 'border-borde hover:bg-panel-alto'}`}>
        <div className="flex items-center justify-between"><b>Tanda {t.numero}</b><Insignia tono={t.estado === 'corte' ? 'naranja' : 'gris'}>{t.estado === 'corte' ? 'en corte' : 'pendiente'}</Insignia></div>
        <div className="text-tenue">{t.miembros.map((m) => `OT ${m.numero}`).join(' + ')} · {t.chapasAntes} → {t.chapasDespues} chapas</div>
      </button>)}
    </PanelCuerpo>
  </Panel>;
}

/** La tanda en el área principal: visor, chapa física, DXF y deshacer. */
export function VistaTanda({ tanda, ordenes, alCerrar }) {
  const qc = useQueryClient();
  const [chapa, setChapa] = useState(0);
  const layout = tanda.layout[chapa] || tanda.layout[0];
  const refrescar = () => Promise.all([qc.invalidateQueries({ queryKey: ['tandas'] }), qc.invalidateQueries({ queryKey: ['ordenes'] })]);
  const mut = useMutation({
    mutationFn: ({ metodo, ruta, cuerpo }) => (metodo === 'del' ? api.del(ruta) : api.put(ruta, cuerpo)),
    onSuccess: refrescar,
    onError: (e) => toast.error(e.message),
  });

  // El estado de cada pieza vive en su OT, en la posición del nesting vendido
  const estados = useMemo(() => {
    const out = {};
    (layout?.piezas || []).forEach((p, pi) => {
      const o = ordenes.find((x) => x.id === p.ot?.ordenId);
      const e = o?.taller?.corte?.programas?.[p.ot?.programaId]?.piezas?.[`${p.ot?.chapaIndice}:${p.ot?.piezaIndice}`];
      if (e) out[`${chapa}:${pi}`] = e;
    });
    return out;
  }, [layout, ordenes, chapa]);

  const alPieza = (_p, indice, clave) => {
    const p = layout.piezas[indice];
    const actual = estados[clave]?.estado || 'pendiente';
    if (actual === 'rechazada') return toast.info('Las piezas rechazadas se resuelven desde su OT, con la no conformidad.');
    mut.mutate({ ruta: `ordenes/${p.ot.ordenId}/taller`, cuerpo: {
      tipo: 'clasificar', programaId: p.ot.programaId, chapaIndice: p.ot.chapaIndice, piezaIndice: p.ot.piezaIndice,
      estado: actual === 'retirada' ? 'pendiente' : 'retirada',
    } });
  };

  const exportar = () => {
    const formas = Object.fromEntries(Object.entries(tanda.formas || {}).map(([id, f]) => {
      const mu = tanda.microUniones?.[id];
      return [id, mu?.activa ? aplicarMicroUniones(f, mu) : f];
    }));
    for (const ch of tanda.layout) {
      const dxf = generarDXFNesting(ch, formas, { espesor: tanda.espesor, titulo: `KORT - Tanda ${tanda.numero} - Chapa ${ch.indice} - ${ch.w}x${ch.h} mm` });
      const nombre = `tanda-${tanda.numero}-chapa${ch.indice}.dxf`;
      descargar(nombre, dxf, 'application/dxf');
      api.guardarArchivo(nombre, dxf, 'dxf').catch(() => {});
    }
    toast.success(`${tanda.layout.length} chapa(s) exportada(s) en orden de corte térmico`, { description: textoOrdenDeCorte(resumenOrdenDeCorte(tanda.layout[0], formas, { espesor: tanda.espesor })) });
  };

  const deshacer = puedeDeshacerTanda(tanda, ordenes);
  const deQuien = [...new Set((layout?.piezas || []).map((p) => p.ot?.ordenId))]
    .map((id) => tanda.miembros.find((m) => m.ordenId === id)?.numero).filter(Boolean);

  return <div className="space-y-4">
    <Panel><PanelCuerpo><div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold">Tanda {tanda.numero}</h1>
        <p className="text-sm text-suave">{tanda.material} {tanda.espesor} mm · {tanda.gas} · {tanda.chapa.w}×{tanda.chapa.h} · {tanda.chapasAntes} → {tanda.chapasDespues} chapas · aprovechamiento {pct((tanda.aprovechamiento || 0) * 100, 0)}</p>
        <p className="text-xs text-tenue">{tanda.miembros.map((m) => `OT ${m.numero}${m.cliente ? ` (${m.cliente})` : ''}`).join(' · ')}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Boton tam="sm" onClick={exportar}><Download/> DXF de la tanda</Boton>
        <Boton tam="sm" tono="fantasma" disabled={!deshacer.ok || mut.isPending} title={deshacer.motivo || ''}
          onClick={() => mut.mutate({ metodo: 'del', ruta: `tandas/${tanda.id}` }, { onSuccess: alCerrar })}><Undo2/> Deshacer</Boton>
        <Boton tam="sm" tono="fantasma" onClick={alCerrar}>Volver a las OT</Boton>
      </div>
    </div></PanelCuerpo></Panel>
    <Panel><PanelCab><PanelTitulo>Clasificación de la tanda</PanelTitulo></PanelCab><PanelCuerpo className="space-y-3">
      <Aviso nivel="info">Cada pieza se anota en su OT, en la posición del nesting que se vendió. Esta chapa lleva piezas de {deQuien.map((n) => `OT ${n}`).join(' y ')}.</Aviso>
      <div className="flex flex-wrap gap-2">{tanda.layout.map((_, i) => <Boton key={i} tam="sm" tono={i === chapa ? 'acero' : 'fantasma'} onClick={() => setChapa(i)}>Chapa {i + 1}</Boton>)}</div>
      <VisorNesting nesting={{ layout: tanda.layout }} indiceChapa={chapa} estados={estados} alPieza={alPieza} alto={440}/>
      <ChapaDeTanda tanda={tanda} chapa={chapa} guardar={(cuerpo) => mut.mutate({ ruta: `tandas/${tanda.id}/chapa`, cuerpo })}/>
      <p className="text-xs text-tenue">Tocá una pieza para retirarla. Un rechazo se abre desde la OT, para cargar causa y acción.</p>
    </PanelCuerpo></Panel>
  </div>;
}

function ChapaDeTanda({ tanda, chapa, guardar }) {
  const layout = tanda.layout[chapa];
  const confirmada = tanda.taller?.chapas?.[chapa];
  const [form, setForm] = useState({ origen: 'chapa-nueva', lote: '', ubicacion: '', w: layout.w, h: layout.h, guardarRetazo: true });
  if (confirmada) return <Aviso nivel="info"><b>Chapa física confirmada.</b> {confirmada.origen === 'chapa-nueva' ? 'Chapa nueva' : 'Retazo del stock'} · {confirmada.medidas.w} × {confirmada.medidas.h} mm{confirmada.lote ? ` · lote ${confirmada.lote}` : ''}. El material se repartió entre las OT por el área de sus piezas.</Aviso>;
  let sobrante;
  try { sobrante = retazoSeguroDePrograma(tanda, chapa, form, { separacion: 5 }); } catch (e) { sobrante = { util: false, motivo: e.message, w: 0, h: 0, areaM2: 0 }; }
  return <div className="rounded-xl border border-borde bg-panel-alto/35 p-3">
    <div className="mb-3 flex items-center gap-2"><Layers3 className="size-4 text-corte-500"/><b className="text-sm">Confirmar chapa física antes de cortar</b></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <Campo etiqueta="Origen"><Selector valor={form.origen} alCambiar={(v) => setForm({ ...form, origen: v })}><Opcion valor="chapa-nueva">Chapa nueva</Opcion><Opcion valor="retazo">Retazo del stock</Opcion></Selector></Campo>
      <Campo etiqueta="Ancho real"><Entrada type="number" min={layout.w} unidad="mm" value={form.w} onChange={(e) => setForm({ ...form, w: Number(e.target.value) })}/></Campo>
      <Campo etiqueta="Alto real"><Entrada type="number" min={layout.h} unidad="mm" value={form.h} onChange={(e) => setForm({ ...form, h: Number(e.target.value) })}/></Campo>
      <Campo etiqueta="Lote / colada"><Entrada value={form.lote} onChange={(e) => setForm({ ...form, lote: e.target.value })} placeholder="Opcional"/></Campo>
      <Campo etiqueta="Ubicación retazo"><Entrada value={form.ubicacion} onChange={(e) => setForm({ ...form, ubicacion: e.target.value })} placeholder="Ej. Rack A"/></Campo>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <label className="flex items-center gap-2 text-xs text-suave"><input type="checkbox" checked={form.guardarRetazo && sobrante.util} disabled={!sobrante.util} onChange={(e) => setForm({ ...form, guardarRetazo: e.target.checked })}/>{sobrante.util ? `Guardar franja intacta ${Math.round(sobrante.w)} × ${Math.round(sobrante.h)} mm (${sobrante.areaM2.toFixed(2)} m²)` : sobrante.motivo}</label>
      <Boton tono="corte" tam="sm" disabled={form.w < layout.w || form.h < layout.h} onClick={() => guardar({ chapaIndice: chapa, ...form, guardarRetazo: form.guardarRetazo && sobrante.util })}><Check/> Confirmar chapa</Boton>
    </div>
  </div>;
}
