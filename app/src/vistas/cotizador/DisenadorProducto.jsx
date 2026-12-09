import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Boxes, PackagePlus } from 'lucide-react';

import { usarCotizador, itemNuevo } from './contexto';
import { Dialogo, ContenidoDialogo, Aviso } from '@/componentes/ui/varios';
import { Boton } from '@/componentes/ui/boton';
import { Insignia } from '@/componentes/ui/insignia';
import { Entrada, Campo, Selector, Opcion } from '@/componentes/ui/campos';
import { miniatura } from '@/lib/miniatura';
import { usarEstado } from '@/lib/estado';
import { num } from '@/lib/formato';

import { PRODUCTOS, paramsProducto, diseñarProducto } from '@core/productos.js';

/**
 * Diseñador de productos: el cliente pide "un gabinete de 600 × 800 × 300" y
 * esto lo traduce a las piezas de la biblioteca que lo forman.
 *
 * No muestra precio: cada pieza se agrega como un ítem común y el precio lo
 * pone el cotizador, el mismo de siempre. Un precio calculado acá sería un
 * segundo cotizador que tarde o temprano diría otra cosa.
 */
export function DisenadorProducto({ abierto, alCerrar }) {
  const { doc, sel, agregarItem } = usarCotizador();
  const materiales = usarEstado((s) => s.materiales);
  const laser = usarEstado((s) => s.maquinas.find((m) => m.tipo === 'laser') || s.maquinas[0]);

  const productoId = PRODUCTOS[0].id;
  const def = PRODUCTOS.find((p) => p.id === productoId);
  const [params, setParams] = useState(() => paramsProducto(productoId));
  const actual = doc.items[sel];
  const [materialId, setMaterialId] = useState(actual?.materialId || materiales[0]?.id);
  const material = materiales.find((m) => m.id === materialId) || materiales[0];
  const [espesor, setEspesor] = useState(actual?.espesor || 1.5);

  // Se calcula sólo con el diálogo abierto: un componente montado evalúa su
  // cuerpo aunque el diálogo esté cerrado (ver SegmentarGrande en CLAUDE.md).
  const diseño = useMemo(() => {
    if (!abierto || !material) return null;
    try {
      return diseñarProducto(productoId, params, {
        espesor: Number(espesor), material,
        mesa: laser?.areaTrabajo || undefined,
      });
    } catch (e) {
      return { error: e.message };
    }
  }, [abierto, productoId, params, espesor, material, laser]);

  const set = (k) => (v) => setParams((p) => ({ ...p, [k]: v }));

  const agregar = () => {
    if (!diseño || diseño.error || diseño.bloqueado) return;
    // Un identificador común para saber, después, qué ítems son del mismo gabinete.
    const grupo = `${productoId}-${Date.now().toString(36)}`;
    const p = diseño.params;
    const etiqueta = `${def.nombre} ${Math.round(p.W)}×${Math.round(p.H)}×${Math.round(p.D)}`;
    for (const c of diseño.componentes) {
      agregarItem(itemNuevo(materiales, {
        origen: 'libreria',
        piezaId: c.piezaId,
        params: c.params,
        nombre: `${etiqueta} · ${c.nombre}`,
        materialId: material.id,
        espesor: c.espesor,
        cantidad: c.cantidad,
        producto: { id: productoId, grupo, rol: c.rol, params: diseño.params, construccion: diseño.construccion },
      }));
    }
    toast.success(`${diseño.componentes.length} piezas agregadas al presupuesto`);
    alCerrar();
  };

  const espesores = material?.espesores || [];

  return (
    <Dialogo open={abierto} onOpenChange={(v) => !v && alCerrar()}>
      <ContenidoDialogo
        titulo={`Diseñar un producto · ${def.nombre}`}
        descripcion="Cargá las medidas exteriores y KORT arma las piezas con sus desarrollos y pliegues. Cada pieza entra al presupuesto como un ítem y se cotiza como siempre."
        ancho="max-w-5xl"
      >
        <div className="grid gap-5 lg:grid-cols-[300px_1fr]" data-prueba="disenador-producto">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <Campo etiqueta="Material" className="col-span-2">
                <Selector valor={materialId} alCambiar={setMaterialId}>
                  {materiales.map((m) => <Opcion key={m.id} valor={m.id}>{m.nombre}</Opcion>)}
                </Selector>
              </Campo>
              <Campo etiqueta="Espesor" className="col-span-2">
                <Selector valor={String(espesor)} alCambiar={(v) => setEspesor(Number(v))}>
                  {[...new Set([...espesores, Number(espesor)])].sort((a, b) => a - b).map((e) => (
                    <Opcion key={e} valor={String(e)}>{num(e, 1)} mm</Opcion>
                  ))}
                </Selector>
              </Campo>
            </div>
            {def.params.map((d) => (
              <Campo key={d.key} etiqueta={d.label}>
                {d.tipo === 'num' && (
                  <Entrada
                    type="number" unidad={d.unidad} min={d.min} max={d.max}
                    value={params[d.key]}
                    aria-label={d.label}
                    onChange={(e) => set(d.key)(e.target.value === '' ? '' : Number(e.target.value))}
                  />
                )}
                {d.tipo === 'sel' && (
                  <Selector valor={params[d.key]} alCambiar={set(d.key)}>
                    {d.opciones.map((o) => <Opcion key={o.v} valor={o.v}>{o.t}</Opcion>)}
                  </Selector>
                )}
                {d.tipo === 'bool' && (
                  <label className="flex items-center gap-2 text-[13px]">
                    <input type="checkbox" className="size-4 accent-corte-500" checked={!!params[d.key]} onChange={(e) => set(d.key)(e.target.checked)} />
                    {params[d.key] ? 'Sí' : 'No'}
                  </label>
                )}
              </Campo>
            ))}
          </div>

          <div className="min-w-0">
            {diseño?.error && <Aviso nivel="error">{diseño.error}</Aviso>}
            {diseño && !diseño.error && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Insignia tono={diseño.bloqueado ? 'rojo' : 'verde'}>
                    {diseño.bloqueado ? 'No se puede fabricar así' : 'Fabricable'}
                  </Insignia>
                  <span className="text-[12.5px] text-suave">
                    {diseño.construccion === 'monobloc' ? 'Cuerpo de una pieza' : 'Cuerpo en U + techo y piso'} ·{' '}
                    {diseño.resumen.piezas} piezas · {num(diseño.resumen.areaM2, 2)} m² · {num(diseño.resumen.pesoKg, 1)} kg · {diseño.resumen.pliegues} pliegues
                  </span>
                </div>

                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {diseño.componentes.map((c) => (
                    <div key={c.rol} className="rounded-xl border border-borde bg-panel p-2.5">
                      <img src={miniatura(c.construida.shape, 240, 170)} alt="" className="w-full rounded-lg bg-white" />
                      <div className="mt-2 text-[13px] font-semibold">
                        {c.cantidad > 1 ? `${c.cantidad} × ` : ''}{c.nombre}
                      </div>
                      <div className="text-[11px] text-suave tabular">
                        Desarrollo {num(c.ancho, 1)} × {num(c.alto, 1)} mm · {num(c.espesor, 1)} mm · {num(c.pesoKg, 2)} kg
                      </div>
                    </div>
                  ))}
                </div>

                {diseño.accesorios.length > 0 && (
                  <div className="mt-3 rounded-xl border border-borde p-3">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-tenue">Accesorios a comprar (sin precio)</div>
                    <ul className="mt-1 text-[12px] text-suave">
                      {diseño.accesorios.map((a) => <li key={a.nombre}>• {a.nombre}: {num(a.cantidad, a.unidad === 'm' ? 1 : 0)} {a.unidad}</li>)}
                    </ul>
                  </div>
                )}

                {diseño.avisos.map((a, i) => (
                  <Aviso key={i} nivel={a.nivel} className="mt-2">{a.msg}</Aviso>
                ))}

                <Boton tono="corte" className="mt-4" ancho="completo" disabled={diseño.bloqueado} onClick={agregar}>
                  <PackagePlus />
                  Agregar las {diseño.componentes.length} piezas al presupuesto
                </Boton>
              </>
            )}
          </div>
        </div>
      </ContenidoDialogo>
    </Dialogo>
  );
}

export const IconoProducto = Boxes;
