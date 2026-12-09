/**
 * Usuarios del taller: quién entra y con qué rol.
 *
 * Sólo la ve el dueño, y el servidor lo exige igual: esconder la pestaña no
 * protege nada. Lo que se puede romper desde acá (quedarse sin dueño, pedir
 * usuario en esta PC sin tener uno) lo frena el servidor con un mensaje.
 */

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { UserPlus, KeyRound, Power } from 'lucide-react';

import { api } from '@/lib/api';
import { usarEstado } from '@/lib/estado';
import { Panel, PanelCab, PanelTitulo, PanelCuerpo } from '@/componentes/ui/panel';
import { Boton } from '@/componentes/ui/boton';
import { Campo, Entrada, Selector, Opcion } from '@/componentes/ui/campos';
import { Insignia } from '@/componentes/ui/insignia';
import { Aviso, Dialogo, ContenidoDialogo } from '@/componentes/ui/varios';

const ROLES = [
  { id: 'dueno', txt: 'Dueño', detalle: 'Todo, incluido usuarios, respaldo y máquinas' },
  { id: 'oficina', txt: 'Oficina', detalle: 'Cotiza, presupuestos, clientes, precios y producción' },
  { id: 'operario', txt: 'Operario', detalle: 'Ve todo; anota sólo lo del taller' },
];
const NOMBRE_ROL = Object.fromEntries(ROLES.map((r) => [r.id, r.txt]));

const fecha = (iso) => (iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

export function PanelUsuarios() {
  const qc = useQueryClient();
  const acceso = usarEstado((s) => s.acceso);
  const cargarAcceso = usarEstado((s) => s.cargarAcceso);
  const { data: usuarios = [], isLoading } = useQuery({ queryKey: ['usuarios'], queryFn: () => api.get('usuarios') });
  const { data: seguridad } = useQuery({ queryKey: ['seguridad'], queryFn: () => api.get('seguridad') });

  const primero = usuarios.length === 0;
  const [nuevo, setNuevo] = useState({ usuario: '', nombre: '', rol: 'operario', clave: '' });
  const [claveDe, setClaveDe] = useState(null);
  const [claveNueva, setClaveNueva] = useState('');

  const refrescar = async () => {
    await qc.invalidateQueries({ queryKey: ['usuarios'] });
    await qc.invalidateQueries({ queryKey: ['seguridad'] });
    await cargarAcceso().catch(() => {});
  };

  const crear = useMutation({
    mutationFn: (cuerpo) => api.post('usuarios', cuerpo),
    onSuccess: async (u) => {
      toast.success(`Usuario ${u.usuario} creado`);
      setNuevo({ usuario: '', nombre: '', rol: 'operario', clave: '' });
      await refrescar();
    },
    onError: (e) => toast.error(e.message),
  });

  const cambiar = useMutation({
    mutationFn: ({ id, cambios }) => api.put('usuarios/' + id, cambios),
    onSuccess: refrescar,
    onError: (e) => toast.error(e.message),
  });

  const cambiarSeguridad = useMutation({
    mutationFn: (cuerpo) => api.put('seguridad', cuerpo),
    onSuccess: refrescar,
    onError: (e) => toast.error(e.message),
  });

  const rolNuevo = primero ? 'dueno' : nuevo.rol;

  return (
    <div className="space-y-4">
      <Aviso nivel="info">
        {primero ? (
          <>Todavía no hay usuarios: KORT funciona como siempre (esta PC sin clave, las tablets con la clave del
          taller). <strong>El primero tiene que ser el dueño.</strong> Desde que exista, la clave del taller
          entra como <strong>operario</strong>: para cotizar o cambiar precios desde otro equipo hace falta
          un usuario.</>
        ) : (
          <>Esta PC entra como dueño {seguridad?.loginEnEstaPC ? <strong>sólo con usuario</strong> : 'sin pedir nada'}.
          La clave del taller entra como <strong>operario</strong>. Cada uno entra con su usuario y su nombre
          firma la bitácora.</>
        )}
      </Aviso>

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Panel>
          <PanelCab><PanelTitulo>Usuarios</PanelTitulo></PanelCab>
          <PanelCuerpo sinPad>
            {isLoading ? <div className="p-4 text-sm text-suave">Cargando…</div> : usuarios.length === 0 ? (
              <div className="p-4 text-sm text-suave">Sin usuarios todavía.</div>
            ) : (
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="border-b border-borde text-left text-[10px] uppercase tracking-wider text-tenue">
                    <th className="px-4 py-2">Nombre</th>
                    <th className="px-2 py-2">Rol</th>
                    <th className="px-2 py-2">Último ingreso</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {usuarios.map((u) => (
                    <tr key={u.id} className={'border-b border-borde/60 ' + (u.activo ? '' : 'opacity-55')}>
                      <td className="px-4 py-2">
                        <div className="font-semibold">{u.nombre}</div>
                        <div className="text-[11px] text-tenue">
                          {u.usuario}{acceso?.usuario?.id === u.id ? ' · vos' : ''}
                          {u.sesiones ? ` · ${u.sesiones} ${u.sesiones === 1 ? 'equipo' : 'equipos'}` : ''}
                        </div>
                      </td>
                      <td className="px-2 py-2 w-[150px]">
                        {u.activo ? (
                          <Selector valor={u.rol} alCambiar={(rol) => cambiar.mutate({ id: u.id, cambios: { rol } })}>
                            {ROLES.map((r) => <Opcion key={r.id} valor={r.id}>{r.txt}</Opcion>)}
                          </Selector>
                        ) : <Insignia>{NOMBRE_ROL[u.rol]} · inactivo</Insignia>}
                      </td>
                      <td className="px-2 py-2 text-suave">{fecha(u.ultimoIngreso)}</td>
                      <td className="px-2 py-2">
                        <div className="flex justify-end gap-1">
                          <Boton tam="sm" tono="fantasma" title="Poner otra contraseña"
                            onClick={() => { setClaveDe(u); setClaveNueva(''); }}><KeyRound /></Boton>
                          <Boton tam="sm" tono="fantasma" title={u.activo ? 'Desactivar: no entra más y se cierran sus sesiones' : 'Volver a activar'}
                            onClick={() => cambiar.mutate({ id: u.id, cambios: { activo: !u.activo } })}><Power /></Boton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PanelCuerpo>
        </Panel>

        <Panel>
          <PanelCab><PanelTitulo>{primero ? 'Crear el usuario del dueño' : 'Nuevo usuario'}</PanelTitulo></PanelCab>
          <PanelCuerpo>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); crear.mutate({ ...nuevo, rol: rolNuevo }); }}>
              <Campo etiqueta="Nombre" ayuda="El que firma en la bitácora">
                <Entrada value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} />
              </Campo>
              <Campo etiqueta="Usuario" ayuda="Para entrar: minúsculas, sin espacios">
                <Entrada autoCapitalize="none" autoComplete="off" value={nuevo.usuario}
                  onChange={(e) => setNuevo({ ...nuevo, usuario: e.target.value.toLowerCase().replace(/\s+/g, '') })} />
              </Campo>
              <Campo etiqueta="Rol">
                <Selector valor={rolNuevo} disabled={primero} alCambiar={(rol) => setNuevo({ ...nuevo, rol })}>
                  {ROLES.map((r) => <Opcion key={r.id} valor={r.id} detalle={r.detalle}>{r.txt}</Opcion>)}
                </Selector>
              </Campo>
              <Campo etiqueta="Contraseña" ayuda="Al menos 6 caracteres. Después cada uno la cambia desde su nombre, arriba.">
                <Entrada type="password" autoComplete="new-password" value={nuevo.clave}
                  onChange={(e) => setNuevo({ ...nuevo, clave: e.target.value })} />
              </Campo>
              <Boton tono="corte" type="submit" className="w-full"
                disabled={crear.isPending || !nuevo.nombre.trim() || nuevo.usuario.length < 2 || nuevo.clave.length < 6}>
                <UserPlus />Crear usuario
              </Boton>
            </form>
          </PanelCuerpo>
        </Panel>
      </div>

      {!primero ? (
        <Panel>
          <PanelCab><PanelTitulo>Esta PC</PanelTitulo></PanelCab>
          <PanelCuerpo className="space-y-3">
            <p className="text-[12.5px] leading-relaxed text-suave">
              La PC donde corre KORT entra sin pedir nada, como dueño. Si la usa más gente, podés pedir
              usuario también acá. Para prenderlo tenés que haber entrado con tu usuario de dueño: si no,
              esta PC quedaría afuera sin nadie que sepa una contraseña.
            </p>
            <Boton
              tono={seguridad?.loginEnEstaPC ? 'peligro' : 'corte'}
              disabled={cambiarSeguridad.isPending || (!seguridad?.loginEnEstaPC && !(acceso?.usuario?.rol === 'dueno'))}
              onClick={() => cambiarSeguridad.mutate({ loginEnEstaPC: !seguridad?.loginEnEstaPC })}
            >
              {seguridad?.loginEnEstaPC ? 'Dejar de pedir usuario en esta PC' : 'Pedir usuario también en esta PC'}
            </Boton>
          </PanelCuerpo>
        </Panel>
      ) : null}

      <Dialogo open={!!claveDe} onOpenChange={(v) => !v && setClaveDe(null)}>
        <ContenidoDialogo titulo={`Otra contraseña para ${claveDe?.nombre || ''}`} ancho="max-w-sm">
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            cambiar.mutate({ id: claveDe.id, cambios: { clave: claveNueva } }, {
              onSuccess: () => { toast.success('Contraseña cambiada. Sus sesiones abiertas se cerraron.'); setClaveDe(null); },
            });
          }}>
            <Campo etiqueta="Contraseña nueva" ayuda="Al menos 6 caracteres. Pasásela en persona.">
              <Entrada type="password" autoComplete="new-password" value={claveNueva} onChange={(e) => setClaveNueva(e.target.value)} />
            </Campo>
            <div className="flex justify-end gap-2">
              <Boton type="button" onClick={() => setClaveDe(null)}>Cancelar</Boton>
              <Boton tono="corte" type="submit" disabled={claveNueva.length < 6}>Guardar</Boton>
            </div>
          </form>
        </ContenidoDialogo>
      </Dialogo>
    </div>
  );
}
