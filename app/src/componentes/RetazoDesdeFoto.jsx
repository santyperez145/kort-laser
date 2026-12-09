/**
 * Medir un retazo con una foto del celular.
 *
 * La persona marca las 4 esquinas de un rectángulo conocido apoyado sobre la
 * chapa (una hoja A4, una escuadra) y después las esquinas del retazo. El
 * núcleo (`retazo-foto.js`) corrige la perspectiva y estima cuánto puede
 * estar corrida la medida. La foto no se guarda: sólo el contorno en mm y
 * cómo se midió.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, RotateCcw, Undo2, X } from 'lucide-react';

import { Boton } from '@/componentes/ui/boton';
import { Campo, Entrada } from '@/componentes/ui/campos';
import { Aviso, Dialogo, ContenidoDialogo, CerrarDialogo } from '@/componentes/ui/varios';
import { num } from '@/lib/formato';
import { medirRetazoEnFoto } from '@core/retazo-foto.js';

const TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
const MAXIMO = 8 * 1024 * 1024;
const NOMBRES_REF = ['abajo a la izquierda', 'abajo a la derecha', 'arriba a la derecha', 'arriba a la izquierda'];

export function RetazoDesdeFoto({ alCerrar, alListo }) {
  const [imagen, setImagen] = useState(null);
  const [error, setError] = useState('');
  const [referencia, setReferencia] = useState([]);
  const [vertices, setVertices] = useState([]);
  const [refW, setRefW] = useState(297);
  const [refH, setRefH] = useState(210);
  // Un clic tiene ~1,5 px de PANTALLA de error; con la foto achicada para
  // entrar en el diálogo, eso son varios píxeles de la imagen.
  const [errorClic, setErrorClic] = useState(2);
  const svg = useRef(null);

  useEffect(() => () => imagen && URL.revokeObjectURL(imagen.url), [imagen]);

  const abrir = (archivo) => {
    setError('');
    if (!archivo) return;
    if (!TIPOS.includes(archivo.type)) return setError('Usá una foto JPG, PNG o WebP.');
    if (archivo.size > MAXIMO) return setError('La foto pesa más de 8 MB: mandala en calidad normal.');
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => { setImagen({ url, w: img.naturalWidth, h: img.naturalHeight }); setReferencia([]); setVertices([]); setErrorClic(2); };
    img.onerror = () => { URL.revokeObjectURL(url); setError('No se pudo abrir la foto.'); };
    img.src = url;
  };

  const marcar = (e) => {
    const el = svg.current;
    if (!el || !imagen) return;
    const ctm = el.getScreenCTM();
    if (!ctm) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    const caja = el.getBoundingClientRect();
    const pxImagenPorPantalla = Math.max(imagen.w / caja.width, imagen.h / caja.height);
    setErrorClic((x) => Math.max(x, 1.5 * pxImagenPorPantalla));
    const punto = [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
    if (referencia.length < 4) setReferencia((r) => [...r, punto]);
    else setVertices((v) => [...v, punto]);
  };

  const deshacer = () => (vertices.length ? setVertices((v) => v.slice(0, -1)) : setReferencia((r) => r.slice(0, -1)));

  const medida = useMemo(
    () => (referencia.length === 4 && vertices.length >= 3 ? medirRetazoEnFoto({ referencia, refW: +refW, refH: +refH, vertices, errorClicPx: errorClic }) : null),
    [referencia, vertices, refW, refH, errorClic],
  );

  const paso = referencia.length < 4
    ? `Marcá la esquina ${NOMBRES_REF[referencia.length]} de la referencia (${referencia.length + 1} de 4).`
    : 'Ahora marcá las esquinas del retazo, en orden, siguiendo el borde. Con 3 o más ya se mide.';

  // Grosor de trazo proporcional a la foto: 2 px en una de 4000 no se ve
  const g = imagen ? Math.max(imagen.w, imagen.h) / 400 : 1;
  const usar = () => alListo({
    contorno: medida.contorno,
    medicion: { metodo: 'foto', incertidumbreMM: medida.incertidumbreMM, referencia: `${refW} × ${refH} mm`, fecha: new Date().toISOString() },
  });

  return <Dialogo open onOpenChange={(v) => !v && alCerrar()}>
    <ContenidoDialogo titulo="Retazo desde una foto" descripcion="Apoyá sobre la chapa algo de medida conocida (una hoja A4 sirve) y sacá la foto lo más de arriba que puedas." ancho="max-w-4xl">
      <div className="space-y-3 overflow-y-auto" data-prueba="retazo-foto">
        <div className="grid gap-3 sm:grid-cols-[1fr_140px_140px]">
          <Campo etiqueta="Foto del retazo">
            <input data-prueba="retazo-foto-archivo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => abrir(e.target.files?.[0])}
              className="block w-full text-[12px] text-suave file:mr-3 file:rounded-md file:border-0 file:bg-panel-alto file:px-3 file:py-1.5 file:text-[12px] file:text-tinta" />
          </Campo>
          <Campo etiqueta="Referencia: ancho" ayuda="De la 1ª a la 2ª esquina"><Entrada data-prueba="retazo-foto-ref-w" type="number" min="1" value={refW} onChange={(e) => setRefW(e.target.value)} unidad="mm" /></Campo>
          <Campo etiqueta="Referencia: alto" ayuda="De la 2ª a la 3ª"><Entrada data-prueba="retazo-foto-ref-h" type="number" min="1" value={refH} onChange={(e) => setRefH(e.target.value)} unidad="mm" /></Campo>
        </div>
        {error ? <Aviso nivel="error">{error}</Aviso> : null}
        {imagen ? <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-suave" data-prueba="retazo-foto-paso"><Camera className="mr-1 inline size-3.5" />{paso}</span>
            <div className="flex gap-2">
              <Boton tam="sm" onClick={deshacer} disabled={!referencia.length}><Undo2 />Deshacer</Boton>
              <Boton tam="sm" onClick={() => { setReferencia([]); setVertices([]); }} disabled={!referencia.length}><RotateCcw />Empezar de nuevo</Boton>
            </div>
          </div>
          <svg ref={svg} data-prueba="retazo-foto-lienzo" viewBox={`0 0 ${imagen.w} ${imagen.h}`} className="max-h-[52vh] w-full cursor-crosshair rounded-lg bg-black" preserveAspectRatio="xMidYMid meet" onClick={marcar}>
            <image href={imagen.url} width={imagen.w} height={imagen.h} />
            {referencia.length ? <polygon points={referencia.map((p) => p.join(',')).join(' ')} fill="rgba(56,189,248,0.18)" stroke="#38bdf8" strokeWidth={g} /> : null}
            {vertices.length ? <polygon points={vertices.map((p) => p.join(',')).join(' ')} fill="rgba(249,115,22,0.22)" stroke="#f97316" strokeWidth={g} /> : null}
            {referencia.map((p, i) => <g key={`r${i}`}><circle cx={p[0]} cy={p[1]} r={g * 3} fill="#38bdf8" /><text x={p[0] + g * 4} y={p[1] - g * 4} fontSize={g * 10} fill="#38bdf8">{i + 1}</text></g>)}
            {vertices.map((p, i) => <circle key={`v${i}`} cx={p[0]} cy={p[1]} r={g * 3} fill="#f97316" />)}
          </svg>
        </> : <Aviso nivel="info">La foto no se guarda: queda sólo el contorno en milímetros y con qué referencia se midió.</Aviso>}

        {medida?.errores?.length ? <Aviso nivel="error">{medida.errores[0]}</Aviso> : null}
        {medida?.contorno ? <div data-prueba="retazo-foto-resultado" className="grid gap-2 rounded-lg bg-panel-alto p-3 text-[12px] sm:grid-cols-3">
          <div><div className="text-[10px] uppercase tracking-wide text-tenue">Caja</div><strong className="font-mono">{num(medida.w, 0)} × {num(medida.h, 0)} mm</strong></div>
          <div><div className="text-[10px] uppercase tracking-wide text-tenue">Superficie real</div><strong className="font-mono">{num(medida.areaMM2 / 1e6, 3)} m²</strong></div>
          <div><div className="text-[10px] uppercase tracking-wide text-tenue">Puede estar corrida</div><strong className="font-mono">± {num(medida.incertidumbreMM, 1)} mm</strong><div className="text-[10.5px] text-tenue">se suma al margen de anidado</div></div>
        </div> : null}
        {medida?.avisos?.map((a, i) => <Aviso key={i} nivel={a.nivel}>{a.msg}</Aviso>)}
      </div>
      <div className="mt-4 flex justify-end gap-2">
        <CerrarDialogo asChild><Boton><X />Cancelar</Boton></CerrarDialogo>
        <Boton tono="corte" disabled={!medida?.contorno} onClick={usar}><Check />Usar este contorno</Boton>
      </div>
    </ContenidoDialogo>
  </Dialogo>;
}
