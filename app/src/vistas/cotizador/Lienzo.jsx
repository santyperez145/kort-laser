/**
 * El plano de la pieza: 2D, 3D y nesting.
 *
 * Debajo van los avisos de fabricabilidad, que son la parte que evita
 * vender lo que no se puede entregar: una pieza más grande que la mesa, un
 * ala más corta que el mínimo de la matriz, un espesor fuera de tabla.
 */

import { useEffect, useMemo, useState } from 'react';
import { Ruler, Box, Grid3x3, Download, Route, Frame, Grid2x2, Gift, Loader2, Combine, Puzzle, Move, RotateCcw, ChevronLeft, ChevronRight, Sparkles, PlayCircle } from 'lucide-react';
import { toast } from 'sonner';

import { usarCotizador } from './contexto';
import { descargarDXFItem, descargarDXFNesting } from './acciones';
import { rellenoSinCosto, nest, intentosDeBusqueda } from '@core/nesting.js';
import { evaluarLineaComun, explicarLineaComun } from '@core/linea-comun.js';
import { intentar, moverPieza, girarPieza, alternarBloqueo, claveManual } from '@core/nesting-manual.js';
import { girosDeLaminado } from '@core/laminado.js';
import { Visor2D } from '@/componentes/visores/Visor2D';
import { Visor3D } from '@/componentes/visores/Visor3D';
import { VisorNesting } from '@/componentes/visores/VisorNesting';
import { SimuladorCorte } from '@/componentes/visores/SimuladorCorte';
import { Panel, PanelCab, PanelCuerpo, Vacio } from '@/componentes/ui/panel';
import { Boton } from '@/componentes/ui/boton';
import {
  Pestanias, ListaPestanias, Pestania, ContenidoPestania, Aviso,
} from '@/componentes/ui/varios';
import { usarEstado } from '@/lib/estado';
import { num, pct } from '@/lib/formato';

import { construirMesh } from '@core/mesh3d.js';
import { radioInterno, matrizRecomendada, validarPlegado } from '@core/bending.js';
import { revisarCostoHora } from '@core/costos.js';
import { shapeBBox } from '@core/geometry.js';
import { SegmentarGrande } from './SegmentarGrande';

const ALTO = 400;

export function Lienzo() {
  const { doc, item, resuelto, resueltos, coti, r, sel, actualizarItem, actualizarDoc } = usarCotizador();
  const materiales = usarEstado((s) => s.materiales);
  const config = usarEstado((s) => s.config);
  const laser = usarEstado((s) => s.laser());
  const plegadora = usarEstado((s) => s.plegadora());

  const [pestania, setPestania] = useState('2d');
  const [ops, setOps] = useState({ grilla: true, cotas: true, recorrido: false });
  const [relleno, setRelleno] = useState(null);
  const [lineaComun, setLineaComun] = useState(null);
  const [calculandoLC, setCalculandoLC] = useState(false);
  const [calculandoRelleno, setCalculandoRelleno] = useState(false);
  const [segmentando,setSegmentando]=useState(false);

  // La sugerencia deja de valer apenas cambia el lote: se borra sola.
  useEffect(() => {
    setRelleno(null);
  }, [r?.nesting?.chapasGrupo, r?.nesting?.aprovechamiento, doc.items.length]);

  const material = materiales.find((m) => m.id === item?.materialId) || materiales[0];
  const bbActual=resuelto?.shape?shapeBBox(resuelto.shape):null;
  const mesa=laser?.areaTrabajo||{w:3000,h:1500};
  const fueraMesa=bbActual&&!((bbActual.w<=mesa.w&&bbActual.h<=mesa.h)||(bbActual.h<=mesa.w&&bbActual.w<=mesa.h));

  const modelo3D = useMemo(() => {
    if (pestania !== '3d' || !resuelto?.shape || !material) return null;
    try {
      const Ri = radioInterno(item.plegado?.matrizV || matrizRecomendada(item.espesor), material);
      return construirMesh({ shape: resuelto.shape, modelo3D: resuelto._meta?.modelo3D }, item.espesor, Ri);
    } catch {
      return null;
    }
  }, [pestania, resuelto, material, item]);

  /* ---------------- Avisos de fabricabilidad ---------------- */
  const avisos = useMemo(() => {
    if (!item) return [];
    const out = [...(resuelto?._avisos || [])];

    if (r?.datosPliegue && plegadora) {
      out.push(
        ...validarPlegado(
          {
            t: item.espesor,
            material,
            pliegues: [r.datosPliegue],
            largoMM: item.plegado?.largoPliegue || 0,
            alas: resuelto?._meta?.alas || [],
          },
          plegadora
        )
      );
    }
    if (r?.nesting?.error) {
      out.push({ nivel: 'error', msg: r.nesting.error + '. Reducí la medida o cambiá la chapa.' });
    }
    if (r?.nesting?.manualDescartado) {
      out.push({
        nivel: 'aviso',
        msg: `El anidado editado a mano no se usa: ${r.nesting.manualDescartado}. Se corta y se cobra el automático.`,
      });
    }
    if (fueraMesa) {
      out.push({ nivel: 'error', msg: 'La pieza excede el área de trabajo de la máquina. Podés segmentarla con juntas de autoalineación.' });
    }
    if (r?.nesting?.aprovechamientoUltima != null && r.nesting.aprovechamientoUltima < 0.45 && r.nesting.chapas >= 1) {
      out.push({
        nivel: 'info',
        msg: `La última chapa queda al ${pct(r.nesting.aprovechamientoUltima * 100, 0)} de uso. Ofrecerle más piezas al cliente casi no aumenta el costo de material.`,
      });
    }

    // Un costo horario mal cargado multiplica el precio de TODOS los trabajos.
    // El aviso va acá, sobre el precio, y no escondido en Máquinas: es donde
    // se mira antes de mandar un presupuesto.
    if (laser && coti?.estructura) out.push(...revisarCostoHora(laser, coti.estructura));

    return out;
  }, [item, resuelto, r, coti, material, plegadora, laser, fueraMesa]);

  /**
   * "¿Qué más entra en esta chapa sin que aumente el material?"
   *
   * Se calcula a pedido y no con cada tecla: cada tanteo es un nesting
   * completo, y en el camino del precio dejaría la pantalla pegajosa.
   */
  const calcularRelleno = () => {
    if (!r?.nesting || r.nesting.error) return;
    setCalculandoRelleno(true);
    // Un cuadro para que el botón alcance a pintarse antes de bloquear el hilo
    setTimeout(() => {
      try {
        const prod = config.produccion;
        const opts = {
          separacion: prod.separacionPiezas,
          margen: prod.margenChapa,
          formaReal: prod.nestingFormaReal !== false,
        };
        // Los ids del layout son 'i' + índice del ítem: de ahí sale quién está
        // en el grupo sin tener que volver a agruparlos acá.
        const indices = r.nesting.compartido
          ? [...new Set(r.nesting.layout.flatMap((ch) => ch.piezas.map((p) => Number(String(p.id).slice(1)))))]
          : [doc.items.indexOf(item)];

        const piezas = indices
          .filter((i) => i >= 0 && resueltos[i]?.shape)
          .map((i) => {
            const b = shapeBBox(resueltos[i].shape);
            return {
              id: 'i' + i,
              nombre: doc.items[i].nombre || 'Pieza',
              w: b.w,
              h: b.h,
              cantidad: Math.max(1, Math.round(doc.items[i].cantidad || 1)),
              shape: resueltos[i].shape,
            };
          });

        setRelleno(piezas.length ? rellenoSinCosto(piezas, r.nesting.chapa, opts) : []);
      } catch {
        setRelleno([]);
      } finally {
        setCalculandoRelleno(false);
      }
    }, 30);
  };



  /** Las piezas que comparten chapa con el item actual, para volver a anidar. */
  const piezasDelGrupo = () => {
    // Los ids del layout son 'i' + indice del item: de ahi sale quien esta en
    // el grupo sin tener que volver a agruparlos aca.
    const indices = r?.nesting?.compartido
      ? [...new Set(r.nesting.layout.flatMap((ch) => ch.piezas.map((p) => Number(String(p.id).slice(1)))))]
      : [doc.items.indexOf(item)];
    return indices
      .filter((i) => i >= 0 && resueltos[i]?.shape)
      .map((i) => {
        const b = shapeBBox(resueltos[i].shape);
        return {
          id: 'i' + i,
          nombre: doc.items[i].nombre || 'Pieza',
          w: b.w,
          h: b.h,
          cantidad: Math.max(1, Math.round(doc.items[i].cantidad || 1)),
          shape: resueltos[i].shape,
        };
      });
  };

  /**
   * "Y si las anido pegadas?"
   *
   * El corte en linea comun comparte el trazo entre dos piezas vecinas: se
   * corta una vez donde antes se cortaba dos. Se calcula a pedido porque es un
   * anidado extra completo, y NO se aplica solo al precio: anidar pegado es
   * una decision de produccion, y cotizar el ahorro sin que el taller lo haga
   * seria cotizar por debajo del costo.
   */
  /* ---------------- Edición manual del nesting ----------------
     El núcleo decide si un movimiento vale; acá sólo se guarda el layout
     que devolvió. Sólo para ítems que se anidan solos: el layout de un grupo
     es de todos los ítems y moverlo desde uno sería pisar a los demás. */
  const [editando, setEditando] = useState(false);

  /* Las formas que van en la chapa simulada. En una chapa compartida el
     layout trae piezas de otros ítems ('i' + índice): sin sus formas la
     simulación mostraría la chapa a medio cortar. Sin micro-uniones aplicadas
     a propósito: se pasan aparte para que el simulador sepa qué pieza queda
     sujeta, y el contorno sigue cerrado para ubicar su entrada. */
  const simulacion = useMemo(() => {
    if (!r?.nesting?.layout?.length || !resuelto?.shape) return { formas: {}, microUniones: [] };
    if (!r.nesting.compartido) return { formas: { p: resuelto.shape }, microUniones: r.microUniones?.activa ? ['p'] : [] };
    const formas = {}, microUniones = [];
    (resueltos || []).forEach((x, k) => {
      if (!x?.shape) return;
      formas['i' + k] = x.shape;
      if (coti?.items?.[k]?.microUniones?.activa) microUniones.push('i' + k);
    });
    return { formas, microUniones };
  }, [r, resuelto, resueltos, coti]);
  const [chapaVista, setChapaVista] = useState(0);
  const totalChapasVista = r?.nesting?.layout?.length || 0;
  useEffect(() => {
    if (chapaVista >= totalChapasVista) setChapaVista(0);
  }, [chapaVista, totalChapasVista]);
  const puedeEditar = Boolean(r?.nesting?.layout?.length && !r.nesting.lineaComun && !r.nesting.retazoIrregular && resuelto?.shape &&
    (!r.nesting.compartido || r.nesting.miembros?.length));
  // Un ítem solo guarda su layout en el ítem; una chapa compartida, en el
  // presupuesto, porque es de todos los ítems que la comparten.
  const hayManual = r?.nesting?.compartido
    ? Boolean(doc.nestingManual?.[r.nesting.grupo])
    : Boolean(item?.nestingManual);
  const volverAlAutomatico = () => {
    if (r?.nesting?.compartido) {
      const { [r.nesting.grupo]: _fuera, ...resto } = doc.nestingManual || {};
      actualizarDoc({ nestingManual: resto });
    } else {
      actualizarItem(sel, { nestingManual: null });
    }
    setEditando(false);
  };
  useEffect(() => {
    if (!puedeEditar) setEditando(false);
  }, [puedeEditar]);

  /** Las piezas del programa que se está mirando: el ítem solo o su grupo. */
  const miembrosDelPrograma = () => {
    const n = r.nesting;
    const conForma = resueltos.filter((x) => x.shape);
    return n.compartido
      ? n.miembros.map((m) => ({ id: m.id, shape: conForma[m.indice]?.shape, cantidad: m.cantidad, nombre: conForma[m.indice]?.nombre, giros: girosDeLaminado(conForma[m.indice] || {}).giros }))
      : [{ id: 'p', shape: resuelto.shape, cantidad: r.cantidad, nombre: item.nombre, giros: girosDeLaminado({ ...item, shape: resuelto.shape }).giros }];
  };

  const guardarLayout = (miembros, layout, origen) => {
    const prod = config.produccion;
    const opts = { separacion: prod.separacionPiezas, margen: prod.margenChapa };
    const n = r.nesting;
    const guardado = { clave: claveManual({ miembros, chapa: n.chapa, ...opts }), layout, origen };
    if (n.compartido) actualizarDoc({ nestingManual: { ...(doc.nestingManual || {}), [n.grupo]: guardado } });
    else actualizarItem(sel, { nestingManual: guardado });
  };

  /* Búsqueda de un anidado mejor, en un Web Worker: son segundos de cálculo.
     El resultado se guarda como un layout manual, así pasa por la MISMA
     revalidación exacta y llega igual a la OT y al DXF. Si no mejora, no se
     guarda nada. */
  const [buscando, setBuscando] = useState(false);
  const buscarMejor = () => {
    if (!r?.nesting?.layout?.length || buscando) return;
    const miembros = miembrosDelPrograma();
    const prod = config.produccion;
    const total = miembros.reduce((a, m) => a + m.cantidad, 0);
    const antes = { chapas: r.nesting.compartido ? r.nesting.chapasGrupo : r.nesting.chapas, alto: r.nesting.layout.at(-1)?.alturaOcupada };
    setBuscando(true);
    const w = new Worker(new URL('../../trabajadores/optimizar-nesting.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      w.terminate();
      setBuscando(false);
      if (!e.data.ok) return toast.error('La búsqueda falló: ' + e.data.error);
      const res = e.data.r;
      const chapasAhora = res.cantidadChapas;
      const mejoroChapas = chapasAhora < antes.chapas;
      const mejoroRetazo = chapasAhora === antes.chapas && (res.chapas.at(-1)?.alturaOcupada ?? Infinity) < (antes.alto ?? 0) - 1;
      if (!res.busqueda?.mejoro || !(mejoroChapas || mejoroRetazo) || res.noEntran?.length) {
        return toast.info('No encontré un anidado mejor que el actual.');
      }
      guardarLayout(miembros, res.chapas, 'busqueda');
      toast.success(mejoroChapas
        ? `Anidado mejor: ${antes.chapas - chapasAhora} chapa(s) menos.`
        : `Anidado mejor: la última chapa deja ${Math.round((antes.alto - res.chapas.at(-1).alturaOcupada))} mm más de retazo entero.`);
    };
    w.onerror = () => { w.terminate(); setBuscando(false); toast.error('La búsqueda falló.'); };
    w.postMessage({
      items: miembros.map((m) => {
        const b = shapeBBox(m.shape);
        return { id: m.id, nombre: m.nombre || 'Pieza', w: b.w, h: b.h, cantidad: m.cantidad, shape: m.shape, giros: m.giros };
      }),
      chapa: r.nesting.chapa,
      opts: { separacion: prod.separacionPiezas, margen: prod.margenChapa, formaReal: prod.nestingFormaReal !== false, calidad: 'maxima' },
      busqueda: { intentos: intentosDeBusqueda(total), semilla: 1 },
    });
  };

  const editarChapa = (accion, i) => {
    const prod = config.produccion;
    const opts = { separacion: prod.separacionPiezas, margen: prod.margenChapa };
    const n = r.nesting;
    const miembros = miembrosDelPrograma();
    const formas = Object.fromEntries(miembros.map((m) => [m.id, m.shape]));
    opts.giros = Object.fromEntries(miembros.map((m) => [m.id, m.giros]));
    const layout = n.layout;
    const chapa = layout[chapaVista];
    let nueva;
    if (accion.tipo === 'bloquear') {
      nueva = alternarBloqueo(chapa, i);
    } else {
      const res = intentar(chapa, i, accion.tipo === 'girar'
        ? (c) => girarPieza(c, i, formas)
        : (c) => moverPieza(c, i, accion.dx, accion.dy), formas, opts);
      if (!res.ok) {
        toast.error(`No se puede: ${res.problemas[0].tipo === 'bloqueada' ? 'la pieza está bloqueada (clic derecho la libera)' : 'la pieza ' + res.problemas[0].msg}.`);
        return;
      }
      nueva = res.chapa;
    }
    guardarLayout(miembros, layout.map((c, k) => (k === chapaVista ? nueva : c)), 'manual');
  };

  const calcularLineaComun = () => {
    if (!r?.nesting || r.nesting.error) return;
    setCalculandoLC(true);
    setTimeout(() => {
      try {
        const prod = config.produccion;
        const piezas = piezasDelGrupo();
        const e = piezas.length
          ? evaluarLineaComun(nest, piezas, r.nesting.chapa, {
              separacion: prod.separacionPiezas,
              margen: prod.margenChapa,
              formaReal: prod.nestingFormaReal !== false,
            })
          : null;

        if (!e) return setLineaComun({ vacio: true });

        // El ahorro se mide contra el corte del LOTE, que es lo que se cotiza
        const largoLote = (r.geometria?.largoCorteMM || 0) * (r.cantidad || 1);
        const ahorroMM = Math.min(e.largoCompartido, largoLote * 0.5);
        setLineaComun({
          ...e,
          ahorroMM,
          pct: largoLote > 0 ? (ahorroMM / largoLote) * 100 : 0,
        });
      } catch {
        setLineaComun({ vacio: true });
      } finally {
        setCalculandoLC(false);
      }
    }, 30);
  };

  if (!item) {
    return (
      <Panel>
        <Vacio
          icono={<Frame />}
          titulo="Agregá una pieza para empezar"
          detalle="Elegila de la biblioteca o importá el DXF que te mandó el cliente."
        />
      </Panel>
    );
  }

  const alternar = (k) => setOps((o) => ({ ...o, [k]: !o[k] }));

  return (
    <>
      <Panel>
        <Pestanias value={pestania} onValueChange={setPestania}>
          <PanelCab
            acciones={
              <>
                {fueraMesa?<Boton tam="sm" tono="corte" onClick={()=>setSegmentando(true)}><Puzzle/> Segmentar</Boton>:null}
                {pestania === 'nest' && puedeEditar ? (
                  <Boton tam="sm" tono={editando ? 'corte' : 'neutro'} data-prueba="editar-nesting" onClick={() => setEditando((v) => !v)}>
                    <Move />
                    {editando ? 'Listo' : 'Editar a mano'}
                  </Boton>
                ) : null}
                {pestania === 'nest' && puedeEditar ? (
                  <Boton tam="sm" data-prueba="buscar-nesting" onClick={buscarMejor} disabled={buscando}>
                    {buscando ? <Loader2 className="animate-spin" /> : <Sparkles />}
                    {buscando ? 'Buscando…' : 'Buscar mejor'}
                  </Boton>
                ) : null}
                {pestania === 'nest' && hayManual ? (
                  <Boton tam="sm" data-prueba="nesting-automatico" onClick={volverAlAutomatico}>
                    <RotateCcw />
                    Volver al automático
                  </Boton>
                ) : null}
                {pestania === 'nest' && r?.nesting && !r.nesting.error ? (
                  <Boton tam="sm" onClick={calcularRelleno} disabled={calculandoRelleno}>
                    {calculandoRelleno ? <Loader2 className="animate-spin" /> : <Gift />}
                    ¿Qué más entra?
                  </Boton>
                ) : null}
                {pestania === 'nest' && r?.nesting && !r.nesting.error ? (
                  <Boton tam="sm" onClick={calcularLineaComun} disabled={calculandoLC}>
                    {calculandoLC ? <Loader2 className="animate-spin" /> : <Combine />}
                    ¿Y si van pegadas?
                  </Boton>
                ) : null}
                <Boton
                  tam="sm"
                  onClick={() =>
                    pestania === 'nest'
                      ? descargarDXFNesting(item, resuelto, r)
                      : descargarDXFItem(item, resuelto)
                  }
                >
                  <Download />
                  {pestania === 'nest' ? 'DXF de chapa' : 'DXF'}
                </Boton>
              </>
            }
          >
            <ListaPestanias>
              <Pestania value="2d"><Ruler />Plano 2D</Pestania>
              <Pestania value="3d"><Box />Modelo 3D</Pestania>
              <Pestania value="nest"><Grid3x3 />Nesting</Pestania>
              <Pestania value="sim" data-prueba="pestania-simulacion"><PlayCircle />Simulación</Pestania>
            </ListaPestanias>
          </PanelCab>

          <PanelCuerpo sinPad>
            <ContenidoPestania value="2d" className="relative">
              <Visor2D shape={resuelto?.shape} alto={ALTO} opciones={ops} />
              <div className="absolute right-2.5 top-2.5 flex gap-1">
                <Boton
                  tam="sm" tono={ops.recorrido ? 'corte' : 'neutro'}
                  className={ops.recorrido ? '' : 'bg-panel/90 backdrop-blur'}
                  onClick={() => alternar('recorrido')}
                >
                  <Route />Recorrido
                </Boton>
                <Boton
                  tam="sm" tono={ops.cotas ? 'corte' : 'neutro'}
                  className={ops.cotas ? '' : 'bg-panel/90 backdrop-blur'}
                  onClick={() => alternar('cotas')}
                >
                  <Ruler />Cotas
                </Boton>
                <Boton
                  tam="sm" tono={ops.grilla ? 'corte' : 'neutro'}
                  className={ops.grilla ? '' : 'bg-panel/90 backdrop-blur'}
                  onClick={() => alternar('grilla')}
                >
                  <Grid2x2 />Grilla
                </Boton>
              </div>
              {r ? (
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-lg bg-black/65 px-2.5 py-1 font-mono text-[11px] text-white tabular">
                  {num(r.geometria.ancho, 1)} × {num(r.geometria.alto, 1)} mm · corte{' '}
                  {num(r.geometria.largoCorteMM / 1000, 2)} m · {r.geometria.piercings} perforaciones
                </div>
              ) : null}
            </ContenidoPestania>

            <ContenidoPestania value="3d">
              <Visor3D modelo={modelo3D} alto={ALTO} />
            </ContenidoPestania>

            <ContenidoPestania value="nest" className="relative">
              <VisorNesting
                nesting={r?.nesting}
                alto={ALTO}
                indiceChapa={chapaVista < totalChapasVista ? chapaVista : 0}
                idResaltado={r?.nesting?.compartido ? r.nesting.idEnLayout : null}
                editable={editando}
                alMover={(i, dx, dy) => editarChapa({ tipo: 'mover', dx, dy }, i)}
                alGirar={(i) => editarChapa({ tipo: 'girar' }, i)}
                alBloquear={(i) => editarChapa({ tipo: 'bloquear' }, i)}
              />
              {totalChapasVista > 1 ? (
                <div className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-lg bg-panel/90 px-1 py-0.5 text-[11.5px] backdrop-blur">
                  <Boton tam="sm" tono="fantasma" aria-label="Chapa anterior" onClick={() => setChapaVista((k) => (k - 1 + totalChapasVista) % totalChapasVista)}><ChevronLeft /></Boton>
                  <span className="tabular">Chapa {chapaVista + 1} de {totalChapasVista}</span>
                  <Boton tam="sm" tono="fantasma" aria-label="Chapa siguiente" onClick={() => setChapaVista((k) => (k + 1) % totalChapasVista)}><ChevronRight /></Boton>
                </div>
              ) : null}
              {editando ? (
                <div className="pointer-events-none absolute left-2.5 top-2.5 rounded-lg bg-black/65 px-2.5 py-1 text-[11px] text-white">
                  Arrastrá para mover · doble clic gira 90° · clic derecho bloquea
                </div>
              ) : null}
              {r?.nesting?.chapas != null ? (
                <div className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-lg bg-black/65 px-2.5 py-1 font-mono text-[11px] text-white tabular">
                  {r.nesting.piezasPorChapa} piezas por chapa ·{' '}
                  {r.nesting.compartido
                    ? `${r.nesting.chapasGrupo} chapa(s) entre ${r.nesting.itemsEnGrupo} ítems`
                    : `${num(r.nesting.chapas, 0)} chapa(s)`} ·
                  aprovechamiento {pct(r.nesting.aprovechamiento * 100, 1)} · anidado por{' '}
                  {r.nesting.metodo || 'rectángulo'}
                  {r.nesting.editado ? (r.nesting.origenManual === 'busqueda' ? ' · optimizado por búsqueda' : ' · editado a mano') : ''}
                </div>
              ) : null}
              {r?.nesting?.compartido ? (
                <div className="pointer-events-none absolute right-2.5 bottom-2.5 flex flex-col gap-1 rounded-lg bg-black/65 px-2.5 py-1.5 text-[11px] text-white">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2.5 rounded-sm bg-[#e4572e]" />
                    {item.nombre || 'Este ítem'}
                  </span>
                  <span className="flex items-center gap-1.5 text-white/70">
                    <span className="size-2.5 rounded-sm bg-[#7a8ea5]" />
                    Otros {r.nesting.itemsEnGrupo - 1} ítem(s) de la misma chapa
                  </span>
                </div>
              ) : null}
            </ContenidoPestania>

            <ContenidoPestania value="sim">
              {pestania === 'sim' ? (
                <SimuladorCorte
                  chapa={r?.nesting?.layout?.[chapaVista < totalChapasVista ? chapaVista : 0]}
                  shapesById={simulacion.formas}
                  microUniones={simulacion.microUniones}
                  material={material}
                  espesor={item?.espesor}
                  gas={r?.gasTipo || undefined}
                  maquina={laser}
                  alto={ALTO}
                  alSujetar={!r?.nesting?.compartido && item?.microUniones !== 'si' && !r?.microUniones?.activa
                    ? () => { actualizarItem(sel, { microUniones: 'si' }); toast.success('Micro-uniones forzadas en este ítem: el precio ya incluye el repaso.'); }
                    : null}
                />
              ) : null}
            </ContenidoPestania>
          </PanelCuerpo>
        </Pestanias>
      </Panel>
      <SegmentarGrande abierto={segmentando} alCerrar={()=>setSegmentando(false)} item={item} shape={resuelto?.shape} indice={doc.items.indexOf(item)}/>

      {/* Anidar pegado NO se aplica solo al precio: es una decisión de
          producción y cotizar el ahorro sin hacerlo sería cotizar de menos. */}
      {lineaComun ? (
        <Aviso nivel={lineaComun.vacio ? 'aviso' : 'info'}>
          {lineaComun.vacio ? (
            'En este lote no hay bordes rectos que se puedan compartir. El corte en línea común sirve con piezas rectangulares vecinas.'
          ) : (
            <>
              <strong>Anidando pegadas se ahorran {(lineaComun.ahorroMM / 1000).toFixed(2)} m de corte</strong>{' '}
              ({lineaComun.pct.toFixed(0)} % de este ítem)
              {lineaComun.chapasAhorradas > 0
                ? `, y ${lineaComun.chapasAhorradas} chapa(s) menos`
                : ''}
              .
              <p className="mt-1.5 opacity-80">
                A cambio, las piezas salen pegadas y hay que separarlas a mano, y cada una queda
                media sangría más chica si el CAM no lo compensa.
                {!lineaComun.aplicable
                  ? ` Sólo ${lineaComun.piezasRectangulares} de ${lineaComun.piezasTotales} piezas son rectangulares.`
                  : ''}
              </p>
              <p className="mt-1.5 opacity-70 text-[11px]">
                {r?.lineaComun?.aplicada
                  ? 'Ya está aplicado al precio de este ítem.'
                  : 'No está aplicado al precio: activá «Cortar en línea común» en el ítem cuando el taller confirme que lo va a hacer así.'}
              </p>
            </>
          )}
        </Aviso>
      ) : null}

      {/* El material de esa chapa ya está pagado: lo que entre de más sólo
          cuesta tiempo de máquina y gas. Es la oferta con mejor margen que
          puede hacer el taller. */}
      {relleno ? (
        <Aviso nivel={relleno.length ? 'info' : 'aviso'}>
          {relleno.length ? (
            <>
              <strong>En esta chapa todavía entra más, sin pagar más material:</strong>
              <ul className="mt-1.5 space-y-0.5">
                {relleno.map((s) => (
                  <li key={s.id} className="tabular">
                    · <strong>{s.extra}</strong> unidad{s.extra === 1 ? '' : 'es'} más de{' '}
                    {s.nombre}
                    {s.tope ? ' o más' : ''}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 opacity-80">
                Sólo suman tiempo de máquina y gas. Sirve para ofrecer repuestos en la misma
                entrega o para hacer stock.
              </p>
            </>
          ) : (
            'La chapa ya está aprovechada: no entra ninguna pieza más sin comprar otra.'
          )}
        </Aviso>
      ) : null}

      {avisos.length ? (
        <div className="space-y-2">
          {avisos.map((a, i) => (
            <Aviso key={i} nivel={a.nivel}>
              {a.msg}
            </Aviso>
          ))}
        </div>
      ) : null}
    </>
  );
}
