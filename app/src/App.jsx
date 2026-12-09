import { useEffect, useState } from 'react';
import { HashRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster, toast } from 'sonner';

import { Estructura } from '@/componentes/Estructura';
import { usarEstado, usarTema } from '@/lib/estado';
import { VistaPanel } from '@/vistas/Panel';
import { VistaCotizador } from '@/vistas/Cotizador';
import { VistaPlegado } from '@/vistas/Plegado';
import { VistaTarifario } from '@/vistas/Tarifario';
import { VistaMateriales } from '@/vistas/Materiales';
import { VistaStock } from '@/vistas/Stock';
import { VistaMaquinaEnVivo } from '@/vistas/MaquinaEnVivo';
import { VistaProduccion } from '@/vistas/Produccion';
import { VistaPresupuestos } from '@/vistas/Presupuestos';
import { VistaCostos } from '@/vistas/Costos';
import { VistaMaquinas } from '@/vistas/Maquinas';
import { VistaConfiguracion } from '@/vistas/Configuracion';
import { VistaClientes } from '@/vistas/Clientes';
import { Aviso } from '@/componentes/ui/varios';
import { Boton } from '@/componentes/ui/boton';
import { Campo, Entrada } from '@/componentes/ui/campos';
import { api } from '@/lib/api';

const cliente = new QueryClient({
  defaultOptions: {
    queries: {
      // Los datos del taller los cambia quien está sentado acá, no un proceso
      // de fondo: no hace falta refrescar al volver a la pestaña.
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: 1,
    },
  },
});

/* Se usa el hash y no el historial del navegador porque la aplicación se abre
   con doble clic desde la máquina del taller: con rutas reales, recargar en
   /cotizador dependería de que el servidor devuelva el index, y el enlace
   `#/cotizador?id=…` que ya guardaban las vistas anteriores sigue andando. */

function Contenido() {
  return (
    <Estructura>
      <Routes>
        <Route path="/" element={<VistaPanel />} />
        <Route path="/cotizador" element={<VistaCotizador />} />
        <Route path="/plegado" element={<VistaPlegado />} />
        <Route path="/tarifario" element={<VistaTarifario />} />
        <Route path="/presupuestos" element={<VistaPresupuestos />} />
        <Route path="/ordenes" element={<VistaProduccion />} />
        <Route path="/clientes" element={<VistaClientes />} />
        <Route path="/materiales" element={<VistaMateriales />} />
        <Route path="/stock" element={<VistaStock />} />
        <Route path="/maquina-en-vivo" element={<VistaMaquinaEnVivo />} />
        <Route path="/maquinas" element={<VistaMaquinas />} />
        <Route path="/costos" element={<VistaCostos />} />
        <Route path="/config" element={<VistaConfiguracion />} />
        <Route path="*" element={<VistaPanel />} />
      </Routes>
    </Estructura>
  );
}

function SinConexion({ mensaje, alReintentar }) {
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="panel-kort max-w-md p-6">
        <h1 className="text-lg font-bold">No se pudo conectar con el servidor</h1>
        <p className="mt-1 text-[13px] text-suave">
          La interfaz cargó, pero la API no responde. Revisá que el servidor esté corriendo.
        </p>
        <Aviso nivel="error" className="mt-4">
          {mensaje}
        </Aviso>
        <Boton tono="corte" className="mt-4" onClick={alReintentar}>
          Reintentar
        </Boton>
      </div>
    </div>
  );
}

/**
 * La puerta de entrada de un equipo que no es la PC del taller.
 *
 * Mientras no hay usuarios, es la clave del taller de siempre: se pide una vez
 * y el servidor deja una cookie que dura un año. Desde que el dueño crea
 * usuarios, lo normal es entrar con el propio; la clave del taller sigue
 * sirviendo para la tablet compartida de la máquina, que entra como operario.
 */
function PantallaIngreso({ alEntrar }) {
  const acceso = usarEstado((s) => s.acceso);
  const cargarAcceso = usarEstado((s) => s.cargarAcceso);
  const hayUsuarios = Boolean(acceso?.hayUsuarios);
  const [modo, setModo] = useState(null);
  const [usuario, setUsuario] = useState('');
  const [clave, setClave] = useState('');
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => { cargarAcceso().catch(() => {}); }, [cargarAcceso]);
  const conUsuario = (modo ?? (hayUsuarios ? 'usuario' : 'clave')) === 'usuario';

  const entrar = async (ev) => {
    ev.preventDefault();
    setEnviando(true);
    setError(null);
    try {
      if (conUsuario) await api.post('sesion', { usuario, clave });
      else await api.post('acceso', { clave });
      await alEntrar();
    } catch (e) {
      setError(e.message);
    } finally {
      setEnviando(false);
    }
  };

  const cambiarModo = () => {
    setModo(conUsuario ? 'clave' : 'usuario');
    setClave('');
    setError(null);
  };

  return (
    <div className="grid h-full place-items-center p-6">
      <form className="panel-kort w-full max-w-sm p-6" onSubmit={entrar}>
        <h1 className="text-lg font-bold">{conUsuario ? 'Entrar a KORT' : 'Clave del taller'}</h1>
        <p className="mt-1 text-[13px] text-suave">
          {conUsuario
            ? 'Entrá con tu usuario. Si no tenés, pedíselo al dueño del taller.'
            : hayUsuarios
              ? 'Para la tablet compartida del taller: entra como operario. Para cotizar o cambiar precios, entrá con tu usuario.'
              : 'Este equipo no es la PC del taller. Cargá la clave que aparece en la ventana del servidor al arrancar KORT. Se pide una sola vez por equipo.'}
        </p>
        {conUsuario ? (
          <Campo etiqueta="Usuario" className="mt-4">
            <Entrada
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              value={usuario}
              onChange={(e) => setUsuario(e.target.value)}
            />
          </Campo>
        ) : null}
        <Campo etiqueta={conUsuario ? 'Contraseña' : 'Clave'} className="mt-4">
          <Entrada
            autoFocus={!conUsuario}
            type={conUsuario ? 'password' : 'text'}
            autoComplete={conUsuario ? 'current-password' : 'off'}
            autoCapitalize={conUsuario ? 'none' : 'characters'}
            value={clave}
            onChange={(e) => setClave(e.target.value)}
            placeholder={conUsuario ? '' : 'XXXXX-XXXXX'}
          />
        </Campo>
        {error ? <Aviso nivel="error" className="mt-3">{error}</Aviso> : null}
        <Boton tono="corte" className="mt-4 w-full" type="submit"
          disabled={enviando || !clave.trim() || (conUsuario && !usuario.trim())}>
          {enviando ? 'Verificando…' : 'Entrar'}
        </Boton>
        {hayUsuarios ? (
          <button type="button" onClick={cambiarModo}
            className="mt-3 w-full text-center text-[12px] text-suave underline-offset-2 hover:underline">
            {conUsuario ? 'Es la tablet del taller: usar la clave del taller' : 'Entrar con mi usuario'}
          </button>
        ) : null}
        {acceso?.autorizado ? (
          // Vino desde "Entrar" estando ya adentro (esta PC o la tablet con la
          // clave): puede volver sin tipear nada.
          <button type="button" onClick={() => alEntrar()}
            className="mt-1 w-full text-center text-[12px] text-suave underline-offset-2 hover:underline">
            Seguir sin usuario
          </button>
        ) : null}
      </form>
    </div>
  );
}

export function App() {
  const cargar = usarEstado((s) => s.cargar);
  const listo = usarEstado((s) => s.listo);
  const error = usarEstado((s) => s.errorConexion);
  const requiereClave = usarEstado((s) => s.requiereClave);
  const iniciarTema = usarTema((s) => s.iniciar);

  useEffect(() => {
    iniciarTema();
    cargar().catch((e) => {
      // Sin clave no es una falla de conexión: la pantalla de clave ya lo dice.
      if (e.codigo !== 'clave-requerida') toast.error('No se pudo conectar con el servidor: ' + e.message);
    });
  }, [cargar, iniciarTema]);

  /**
   * Las vistas que todavía están en la interfaz anterior viven en un iframe y
   * guardan por su cuenta. Esta app tiene su propia copia de config,
   * materiales y máquinas —la carga una sola vez porque el cotizador la lee en
   * cada tecla—, así que sin este puente cambiabas un precio en Materiales y
   * el cotizador seguía calculando con el viejo hasta recargar la página.
   * Parecía que el cambio no se había guardado, y en realidad sí se guardaba.
   */
  useEffect(() => {
    const alMensaje = (ev) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data?.tipo !== 'kort-datos-cambiados') return;
      cargar()
        .then(() => toast.success(`${ev.data.que || 'Los datos'} actualizado, el cotizador ya usa el valor nuevo`))
        .catch(() => {});
    };
    window.addEventListener('message', alMensaje);
    return () => window.removeEventListener('message', alMensaje);
  }, [cargar]);

  useEffect(() => {
    const alPerderAcceso = () => usarEstado.setState({ listo: false, requiereClave: true });
    window.addEventListener('kort-clave-requerida', alPerderAcceso);
    return () => window.removeEventListener('kort-clave-requerida', alPerderAcceso);
  }, []);

  return (
    <QueryClientProvider client={cliente}>
      {requiereClave && !listo ? (
        <PantallaIngreso alEntrar={() => cargar()} />
      ) : error && !listo ? (
        <SinConexion mensaje={error} alReintentar={() => cargar().catch(() => {})} />
      ) : (
        <HashRouter>
          <Contenido />
        </HashRouter>
      )}
      <Toaster
        position="bottom-right"
        richColors
        closeButton
        toastOptions={{ style: { fontFamily: 'Segoe UI, system-ui, sans-serif' } }}
      />
    </QueryClientProvider>
  );
}
