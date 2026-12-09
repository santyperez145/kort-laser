/**
 * Seguimiento comercial: a quién llamar hoy y cuánto se cierra.
 *
 * No manda nada solo: arma el WhatsApp con el mensaje escrito y registra el
 * contacto con una acción propia del servidor (`POST .../seguimiento`), que
 * pone la fecha. Las cuentas salen de `@core/seguimiento.js`.
 */

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CalendarClock, MessageCircle, PhoneCall, Target, X, Check } from 'lucide-react';

import { api } from '@/lib/api';
import { money, num } from '@/lib/formato';
import { Panel, PanelCab, PanelTitulo, PanelCuerpo } from '@/componentes/ui/panel';
import { Boton } from '@/componentes/ui/boton';
import { Campo, Entrada, Selector, Opcion, AreaTexto } from '@/componentes/ui/campos';
import { Aviso, Dialogo, ContenidoDialogo, CerrarDialogo } from '@/componentes/ui/varios';
import { Insignia } from '@/componentes/ui/insignia';
import { pendientesDeSeguimiento, tasaDeCierre, MOTIVOS_PERDIDA } from '@core/seguimiento.js';
import { enlaceWhatsApp } from '@core/envio.js';

const TONO_MOTIVO = { agendado: 'azul', 'vence-pronto': 'amarillo', 'sin-respuesta': 'gris', vencido: 'rojo' };
const TEXTO_MOTIVO = { agendado: 'Agendado', 'vence-pronto': 'Vence', 'sin-respuesta': 'Sin respuesta', vencido: 'Vencido' };

const pct = (x) => (x == null ? '—' : `${num(x * 100, 0)} %`);
const diaISO = (d) => d.toISOString().slice(0, 10);
const enDias = (n) => diaISO(new Date(Date.now() + n * 86400000));

export function SeguimientoPresupuestos({ presupuestos, config, sim, alCambio }) {
  const [contactando, setContactando] = useState(null);
  const [verCierre, setVerCierre] = useState(false);
  const validezDias = config?.comercial?.validezDias;
  const pendientes = useMemo(() => pendientesDeSeguimiento(presupuestos, { validezDias }), [presupuestos, validezDias]);
  const cierre = useMemo(() => tasaDeCierre(presupuestos), [presupuestos]);

  const whatsapp = (x) => {
    const nombre = x.cliente && x.cliente !== 'Sin cliente' ? ` ${x.cliente}` : '';
    const mensaje = `Hola${nombre}, ¿cómo va? Te escribo por el presupuesto ${x.numero || ''} que te mandamos. ¿Pudiste verlo? Cualquier duda te la resolvemos.`;
    const e = enlaceWhatsApp({ telefono: x.telefono, mensaje });
    if (e.aviso) toast.info(e.aviso);
    window.open(e.url, '_blank', 'noopener');
  };

  return <>
    <Panel data-prueba="seguimiento">
      <PanelCab acciones={<Boton tam="sm" tono="fantasma" onClick={() => setVerCierre((v) => !v)} data-prueba="ver-cierre"><Target />{verCierre ? 'Ocultar cierre' : `Cierre ${pct(cierre.tasa)}`}</Boton>}>
        <PhoneCall className="size-3.5 text-corte-500" />
        <PanelTitulo>Para llamar hoy</PanelTitulo>
        <Insignia tono={pendientes.length ? 'amarillo' : 'verde'}>{pendientes.length}</Insignia>
      </PanelCab>
      <PanelCuerpo sinPad>
        {pendientes.length ? <ul className="divide-y divide-borde/60">
          {pendientes.slice(0, 8).map((x) => <li key={x.id} data-prueba="seguimiento-fila" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[12.5px]">
            <Insignia tono={TONO_MOTIVO[x.motivo]}>{TEXTO_MOTIVO[x.motivo]}</Insignia>
            <span className="font-mono text-suave">{x.numero}</span>
            <strong className="min-w-[140px] flex-1 truncate">{x.cliente}</strong>
            <span className="tabular-nums">{money(x.total, sim, 0)}</span>
            <span className="w-full text-[11.5px] text-suave sm:w-auto sm:flex-[2]">{x.msg}{x.fechaAproximada ? ' (fecha de envío aproximada)' : ''}{x.contactos ? ` · ${x.contactos} contacto${x.contactos === 1 ? '' : 's'}` : ''}</span>
            <div className="flex gap-1">
              <Boton tam="sm" tono="fantasma" title="Escribirle por WhatsApp" onClick={() => whatsapp(x)}><MessageCircle />WhatsApp</Boton>
              <Boton tam="sm" onClick={() => setContactando(x)} data-prueba="registrar-contacto"><CalendarClock />Registrar</Boton>
            </div>
          </li>)}
          {pendientes.length > 8 ? <li className="px-3 py-2 text-[11px] text-tenue">y {pendientes.length - 8} más</li> : null}
        </ul> : <div className="px-3 py-3 text-[12px] text-suave">Nadie para llamar hoy: los enviados están al día o tienen fecha de contacto.</div>}
        {verCierre ? <Cierre cierre={cierre} sim={sim} /> : null}
      </PanelCuerpo>
    </Panel>
    {contactando ? <DialogoContacto item={contactando} alCerrar={() => setContactando(null)} alGuardar={async (datos) => {
      try {
        await api.post(`presupuestos/${contactando.id}/seguimiento`, datos);
        toast.success('Contacto registrado');
        setContactando(null);
        alCambio();
      } catch (e) {
        toast.error('No se pudo registrar: ' + e.message);
      }
    }} /> : null}
  </>;
}

function Cierre({ cierre, sim }) {
  return <div className="space-y-3 border-t border-borde p-3" data-prueba="cierre">
    <div className="grid gap-2 text-[12px] sm:grid-cols-4">
      <Dato titulo="Cierre (cantidad)" valor={pct(cierre.tasa)} detalle={`${cierre.ganados} ganados de ${cierre.ganados + cierre.perdidos} decididos`} />
      <Dato titulo="Cierre (plata)" valor={pct(cierre.tasaMonto)} detalle={`${money(cierre.montoGanado, sim, 0)} ganados`} />
      <Dato titulo="Días para cerrar" valor={cierre.diasParaCerrar == null ? '—' : num(cierre.diasParaCerrar, 1)} detalle="mediana, de enviado a aprobado" />
      <Dato titulo="En la calle" valor={money(cierre.montoAbierto, sim, 0)} detalle={`${cierre.abiertos} enviados sin respuesta final`} />
    </div>
    {!cierre.confiable ? <Aviso nivel="info">Con menos de 5 presupuestos decididos el porcentaje se muestra pero todavía no dice nada.</Aviso> : null}
    {cierre.hallazgos.map((h, i) => <Aviso key={i} nivel="aviso">{h}</Aviso>)}
    {cierre.motivos.length ? <div className="text-[12px]"><div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-tenue">Por qué se pierde</div>
      <div className="flex flex-wrap gap-2">{cierre.motivos.map((m) => <span key={m.id} className="rounded-md bg-panel-alto px-2 py-1">{m.txt}: <strong>{m.cantidad}</strong> · {money(m.monto, sim, 0)}</span>)}</div>
    </div> : null}
    {cierre.clientes.length ? <div className="overflow-x-auto"><table className="w-full text-[12px]">
      <thead><tr className="border-b border-borde">{['Cliente', 'Enviados', 'Ganados', 'Perdidos', 'Cierre', 'Ganado', 'Días'].map((h, i) => <th key={h} className={`px-2 py-1.5 text-[10px] uppercase tracking-wide text-tenue ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
      <tbody>{cierre.clientes.slice(0, 12).map((c) => <tr key={c.cliente} className="border-b border-borde/60 last:border-0">
        <td className="px-2 py-1.5 font-semibold">{c.cliente}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{c.enviados}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{c.ganados}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{c.perdidos}</td>
        <td className="px-2 py-1.5 text-right tabular-nums" title={c.confiable ? '' : 'Pocos decididos todavía'}>{pct(c.tasa)}{c.confiable ? '' : '*'}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{money(c.montoGanado, sim, 0)}</td>
        <td className="px-2 py-1.5 text-right tabular-nums">{c.diasParaCerrar == null ? '—' : num(c.diasParaCerrar, 1)}</td>
      </tr>)}</tbody>
    </table><div className="mt-1 text-[10.5px] text-tenue">* menos de 5 decididos: el porcentaje no compara todavía.</div></div> : null}
  </div>;
}

function Dato({ titulo, valor, detalle }) {
  return <div className="rounded-lg bg-panel-alto p-2.5"><div className="text-[10px] font-bold uppercase tracking-wide text-tenue">{titulo}</div><div className="mt-0.5 text-lg font-bold tabular-nums text-tinta">{valor}</div><div className="text-[10.5px] text-suave">{detalle}</div></div>;
}

function DialogoContacto({ item, alCerrar, alGuardar }) {
  const [nota, setNota] = useState('');
  const [proximo, setProximo] = useState(enDias(3));
  return <Dialogo open onOpenChange={(v) => !v && alCerrar()}>
    <ContenidoDialogo titulo={`Contacto · ${item.numero || ''} ${item.cliente}`} descripcion="Qué te dijo y cuándo volver a llamar. La fecha de hoy la pone el sistema." ancho="max-w-lg">
      <div className="space-y-3">
        <Campo etiqueta="Qué te dijo"><AreaTexto data-prueba="contacto-nota" rows={3} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Lo ve con el ingeniero el lunes…" /></Campo>
        <Campo etiqueta="Volver a llamar">
          <div className="flex flex-wrap gap-2">
            <Entrada type="date" value={proximo} onChange={(e) => setProximo(e.target.value)} className="w-[170px]" />
            {[2, 5, 10].map((d) => <Boton key={d} tam="sm" tono="fantasma" onClick={() => setProximo(enDias(d))}>+{d} días</Boton>)}
            <Boton tam="sm" tono="fantasma" onClick={() => setProximo('')}>Sin fecha</Boton>
          </div>
        </Campo>
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <CerrarDialogo asChild><Boton><X />Cancelar</Boton></CerrarDialogo>
        <Boton tono="corte" onClick={() => alGuardar({ nota, proximoContacto: proximo || null })}><Check />Guardar contacto</Boton>
      </div>
    </ContenidoDialogo>
  </Dialogo>;
}

/** Al marcar un presupuesto como perdido se pregunta por qué: sin eso no hay qué corregir. */
export function DialogoPerdido({ presupuesto, alCerrar, alConfirmar }) {
  const [motivo, setMotivo] = useState('precio');
  return <Dialogo open onOpenChange={(v) => !v && alCerrar()}>
    <ContenidoDialogo titulo={`¿Por qué se perdió el ${presupuesto.numero || 'presupuesto'}?`} descripcion="Sirve para saber qué corregir: precio, plazo o a quién se le cotiza." ancho="max-w-md">
      <Campo etiqueta="Motivo">
        <Selector valor={motivo} alCambiar={setMotivo}>{MOTIVOS_PERDIDA.map((m) => <Opcion key={m.id} valor={m.id}>{m.txt}</Opcion>)}</Selector>
      </Campo>
      <div className="mt-4 flex justify-end gap-2">
        <CerrarDialogo asChild><Boton><X />Cancelar</Boton></CerrarDialogo>
        <Boton tono="corte" onClick={() => alConfirmar(motivo)} data-prueba="confirmar-perdido"><Check />Marcar como rechazado</Boton>
      </div>
    </ContenidoDialogo>
  </Dialogo>;
}
