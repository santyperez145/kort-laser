import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Box, FileUp, Loader2 } from 'lucide-react';

import { usarCotizador, itemNuevo } from './contexto';
import { Dialogo, ContenidoDialogo, Aviso } from '@/componentes/ui/varios';
import { Boton } from '@/componentes/ui/boton';
import { Insignia } from '@/componentes/ui/insignia';
import { miniatura } from '@/lib/miniatura';
import { usarEstado } from '@/lib/estado';
import { num } from '@/lib/formato';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { leerArchivoSTEP } from '@/lib/step';

import { piezasDesdeSTEP } from '@core/step-plano.js';
import { shapeBBox } from '@core/geometry.js';
import { auditarFabricabilidad } from '@core/fabricabilidad.js';

const LIMITE = 8 * 1024 * 1024;

/**
 * Importar un STEP. El modelo se lee en esta PC con Open CASCADE (wasm);
 * nada sale del taller. Sólo las chapas PLANAS se convierten en pieza: una
 * plegada se informa con su espesor y se pide el desarrollo, porque
 * desplegarla depende del radio y del factor K del taller.
 */
export function ImportarSTEP({ abierto, alCerrar }) {
  const { doc, sel, agregarItem } = usarCotizador();
  const materiales = usarEstado((s) => s.materiales);
  const laser = usarEstado((s) => s.maquinas.find((m) => m.tipo === 'laser') || s.maquinas[0]);
  const entrada = useRef(null);
  const [archivo, setArchivo] = useState(null);
  const [leyendo, setLeyendo] = useState(false);
  const [lectura, setLectura] = useState(null);

  const procesar = async (file) => {
    if (!/\.(step|stp)$/i.test(file.name)) return setLectura({ error: 'El archivo debe ser STEP (.step o .stp).' });
    if (file.size > LIMITE) return setLectura({ error: 'El STEP supera 8 MB. Exportá sólo la pieza, no el conjunto entero.' });
    setArchivo(file);
    setLectura(null);
    setLeyendo(true);
    try {
      const r = await leerArchivoSTEP(file);
      setLectura(piezasDesdeSTEP(r));
    } catch (e) {
      setLectura({ error: `No se pudo leer el STEP: ${e.message}` });
    } finally {
      setLeyendo(false);
    }
  };

  const auditoria = (c) => auditarFabricabilidad(c.shape, { espesor: c.espesor, mesa: laser?.areaTrabajo || { w: 3000, h: 1500 } });

  const importar = async (c, i) => {
    const audit = auditoria(c);
    if (audit.bloqueado) return toast.error(`Bloqueada: ${audit.errores[0].msg}`);
    let rutaOriginal = '';
    try {
      const g = await api.guardarArchivo(
        `${Date.now()}-${archivo.name.replace(/[^\w.áéíóúñÁÉÍÓÚÑ-]/g, '_')}`,
        new Uint8Array(await archivo.arrayBuffer()), 'planos-clientes'
      );
      rutaOriginal = g.ruta;
    } catch (e) {
      return toast.error(`No se guardó el STEP original: ${e.message}`);
    }
    const base = archivo.name.replace(/\.(step|stp)$/i, '');
    const nCuerpos = lectura.cuerpos.length;
    const it = itemNuevo(materiales, {
      origen: 'plano',
      nombre: nCuerpos > 1 ? `${base} · ${c.nombre || i + 1}` : base,
      shape: { ...c.shape, pliegues: [] },
      archivo: archivo.name,
      ...(doc.items[sel] ? { materialId: doc.items[sel].materialId } : {}),
      // El espesor sale del modelo, exacto: no del ítem que estaba abierto.
      espesor: c.espesor,
      meta: {
        modelo3D: { tipo: 'plano' },
        planoImportado: {
          tipo: 'step', archivo: archivo.name, rutaOriginal, cuerpo: c.nombre,
          espesorModelo: c.espesor, medidas: c.medidas, fecha: new Date().toISOString(),
        },
      },
    });
    delete it.piezaId;
    delete it.params;
    agregarItem(it);
    toast.success('Pieza importada desde el STEP');
    cerrar();
  };

  const cerrar = () => {
    setArchivo(null);
    setLectura(null);
    setLeyendo(false);
    alCerrar();
  };

  const material = materiales.find((m) => m.id === doc.items[sel]?.materialId) || materiales[0];

  return (
    <Dialogo open={abierto} onOpenChange={(v) => !v && cerrar()}>
      <ContenidoDialogo
        titulo="Importar modelo 3D (STEP)"
        descripcion="Se lee en esta PC con Open CASCADE, sin internet. Las chapas planas se convierten en pieza con su espesor exacto; las plegadas se informan, y para esas hace falta el desarrollo."
        ancho="max-w-4xl"
      >
        <input ref={entrada} type="file" accept=".step,.stp" className="hidden" onChange={(e) => e.target.files?.[0] && procesar(e.target.files[0])} />
        <button
          type="button"
          onClick={() => entrada.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (e.dataTransfer.files[0]) procesar(e.dataTransfer.files[0]);
          }}
          className="flex w-full cursor-pointer flex-col items-center rounded-xl border-2 border-dashed border-borde bg-panel-alto px-6 py-9 text-suave transition-colors hover:border-borde-fuerte"
        >
          {leyendo ? <Loader2 className="mb-2 size-7 animate-spin" /> : <Box className="mb-2 size-7" />}
          <strong className="text-sm">{leyendo ? 'Leyendo el modelo…' : 'Soltá acá el STEP del cliente'}</strong>
          <span className="mt-1 text-xs text-tenue">
            {leyendo ? 'La primera vez tarda unos segundos: se carga el lector 3D.' : 'o hacé clic para elegir el archivo (.step / .stp)'}
          </span>
        </button>

        {lectura?.error && <Aviso nivel="error" className="mt-4">{lectura.error}</Aviso>}
        {lectura?.avisos?.map((a, i) => <Aviso key={i} nivel={a.nivel} className="mt-3">{a.msg}</Aviso>)}

        <div className="mt-4 grid gap-3 sm:grid-cols-2" data-prueba="cuerpos-step">
          {(lectura?.cuerpos || []).map((c, i) => {
            const audit = c.plana ? auditoria(c) : null;
            const b = c.shape ? shapeBBox(c.shape) : null;
            const fueraDeLista = c.plana && material && !material.espesores?.some((e) => Math.abs(e - c.espesor) < 0.01);
            return (
              <div key={i} className={cn('rounded-xl border p-3', c.plana ? 'border-borde' : 'border-peligro-500/40')}>
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[13px] font-semibold">{c.nombre}</span>
                  <Insignia tono={c.plana ? 'verde' : 'rojo'}>
                    {c.plana ? 'Chapa plana' : c.motivo === 'plegada' ? 'Plegada' : 'No es chapa'}
                  </Insignia>
                </div>
                {c.shape && <img src={miniatura(c.shape, 320, 200)} alt="" className="mt-2 w-full rounded-lg bg-white" />}
                {c.plana && (
                  <p className="mt-2 text-[12px] text-suave tabular">
                    {num(b.w, 2)} × {num(b.h, 2)} mm · espesor {num(c.espesor, 2)} mm · {c.medidas.contornos} contornos · {c.medidas.arcosReconstruidos} arcos
                  </p>
                )}
                {fueraDeLista && (
                  <p className="mt-1 text-[11.5px] text-alerta-500">
                    {num(c.espesor, 2)} mm no está en la lista de {material.nombre}: cargalo en Materiales o elegí otro material antes de cotizar.
                  </p>
                )}
                {c.avisos.map((a, k) => <p key={k} className={cn('mt-1 text-[11.5px]', a.nivel === 'error' ? 'text-peligro-500' : 'text-suave')}>• {a.msg}</p>)}
                {audit && [...audit.errores, ...audit.avisos].map((a, k) => (
                  <p key={`a${k}`} className={cn('mt-1 text-[11px]', k < audit.errores.length ? 'text-peligro-500' : 'text-tenue')}>• {a.msg}</p>
                ))}
                {c.plana && (
                  <Boton tono="corte" className="mt-3" ancho="completo" disabled={audit?.bloqueado} onClick={() => importar(c, i)}>
                    <FileUp /> Importar esta pieza
                  </Boton>
                )}
              </div>
            );
          })}
        </div>
      </ContenidoDialogo>
    </Dialogo>
  );
}
