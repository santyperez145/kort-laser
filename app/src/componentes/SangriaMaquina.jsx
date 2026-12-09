/**
 * Sangría de la fibra: dónde se compensa y cuánto mide de verdad.
 *
 * Dos cosas en una tarjeta porque van juntas:
 *
 *  - **Dónde se compensa.** Por defecto, en el CAM (CypCut, FSCUT…), y el DXF
 *    sale sin compensar con el valor a cargar escrito. Si el CAM del taller no
 *    compensa, se tilda y KORT desplaza la geometría. Las dos a la vez dejan la
 *    pieza una sangría entera más grande.
 *  - **Cuánto mide.** Cortando un cuadrado de prueba y midiendo pieza y
 *    agujero, por material, gas y espesor. La cuenta la hace el núcleo
 *    (`medirSangria`): esta tarjeta sólo guarda la medición.
 */
import { useMemo, useState } from 'react';
import { Trash2, Plus } from 'lucide-react';
import { Boton } from '@/componentes/ui/boton';
import { Campo, Entrada, Selector, Opcion } from '@/componentes/ui/campos';
import { Aviso } from '@/componentes/ui/varios';
import { medirSangria } from '@core/kerf.js';
import { GASES } from '@core/materials.js';

const coma = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d).replace('.', ',') : '—');

export function SangriaMaquina({ maquina, materiales = [], alCambiarOptica }) {
  const optica = maquina.optica || {};
  const sangrias = Array.isArray(optica.sangrias) ? optica.sangrias : [];
  const [f, setF] = useState({ materialId: materiales[0]?.id || '', gas: 'N2', espesor: 2, nominal: 100, pieza: '', agujero: '' });
  const medicion = useMemo(
    () => (f.pieza || f.agujero ? medirSangria({ nominal: Number(f.nominal), pieza: Number(f.pieza) || 0, agujero: Number(f.agujero) || 0 }) : null),
    [f]
  );
  const nombreMat = (id) => materiales.find((m) => m.id === id)?.nombre || id;

  const guardar = () => {
    if (!medicion?.mm) return;
    const otra = (s) => !(s.materialId === f.materialId && s.gas === f.gas && Number(s.espesor) === Number(f.espesor));
    alCambiarOptica('sangrias', [
      ...sangrias.filter(otra),
      { materialId: f.materialId, gas: f.gas, espesor: Number(f.espesor), mm: medicion.mm, fecha: new Date().toISOString().slice(0, 10) },
    ].sort((a, b) => a.materialId.localeCompare(b.materialId) || a.gas.localeCompare(b.gas) || a.espesor - b.espesor));
    setF({ ...f, pieza: '', agujero: '' });
  };

  return (
    <div className="mt-4" data-prueba="sangria-maquina">
      <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-tenue">Sangría (kerf)</div>

      <label className="flex items-start gap-2 text-[12.5px]">
        <input
          type="checkbox" className="mt-0.5" checked={optica.compensarEnDXF === true}
          onChange={(e) => alCambiarOptica('compensarEnDXF', e.target.checked)}
        />
        <span>
          El CAM de esta máquina <strong>no</strong> compensa la sangría: compensarla en el DXF.
          <span className="block text-[11px] text-tenue">
            Dejalo sin tildar si el CAM o el control la compensan (lo habitual): el DXF sale con la geometría del plano y
            el valor a cargar escrito en el título.
          </span>
        </span>
      </label>
      {optica.compensarEnDXF ? (
        <Aviso nivel="aviso" className="mt-2">
          Con esto tildado, apagá la compensación en el CAM. Compensar en los dos lados deja cada pieza una sangría entera más grande.
        </Aviso>
      ) : null}

      <div className="mt-3 rounded-lg border border-borde p-3">
        <p className="mb-2 text-[11.5px] text-suave">
          Medila: cortá SIN compensar un cuadrado de {f.nominal} mm con un agujero cuadrado de {f.nominal} mm en otra pieza y medí los dos con calibre.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          <Campo etiqueta="Material">
            <Selector valor={f.materialId} alCambiar={(v) => setF({ ...f, materialId: v })}>
              {materiales.map((m) => <Opcion key={m.id} valor={m.id}>{m.nombre}</Opcion>)}
            </Selector>
          </Campo>
          <Campo etiqueta="Gas">
            <Selector valor={f.gas} alCambiar={(v) => setF({ ...f, gas: v })}>
              {Object.keys(GASES).map((g) => <Opcion key={g} valor={g}>{GASES[g].nombre}</Opcion>)}
            </Selector>
          </Campo>
          <Campo etiqueta="Espesor">
            <Entrada type="number" step="any" unidad="mm" value={f.espesor} onChange={(e) => setF({ ...f, espesor: e.target.value })} />
          </Campo>
          <Campo etiqueta="Lado nominal">
            <Entrada type="number" step="any" unidad="mm" value={f.nominal} onChange={(e) => setF({ ...f, nominal: e.target.value })} />
          </Campo>
          <Campo etiqueta="Pieza medida">
            <Entrada type="number" step="any" unidad="mm" value={f.pieza} placeholder="99,85" data-prueba="sangria-pieza" onChange={(e) => setF({ ...f, pieza: e.target.value })} />
          </Campo>
          <Campo etiqueta="Agujero medido">
            <Entrada type="number" step="any" unidad="mm" value={f.agujero} placeholder="100,15" data-prueba="sangria-agujero" onChange={(e) => setF({ ...f, agujero: e.target.value })} />
          </Campo>
        </div>
        {medicion ? (
          medicion.error ? (
            <p className="mt-2 text-[12px] text-peligro-500">{medicion.error}</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px]">
              <span data-prueba="sangria-resultado">Sangría <strong className="tabular">{coma(medicion.mm)} mm</strong> ({medicion.metodo})
                {medicion.escala ? ` · escala de la máquina ${coma((medicion.escala - 1) * 100, 2)} %` : ''}</span>
              <Boton tam="sm" tono="verde" onClick={guardar}><Plus />Guardar medición</Boton>
            </div>
          )
        ) : null}
      </div>

      {sangrias.length ? (
        <table className="mt-2 w-full text-[12px]">
          <thead className="text-left text-tenue">
            <tr><th className="py-1 font-medium">Material</th><th className="font-medium">Gas</th><th className="font-medium">Espesor</th><th className="font-medium">Sangría</th><th className="font-medium">Medida</th><th /></tr>
          </thead>
          <tbody>
            {sangrias.map((s, k) => (
              <tr key={`${s.materialId}-${s.gas}-${s.espesor}`} className="border-t border-borde">
                <td className="py-1">{nombreMat(s.materialId)}</td>
                <td>{s.gas}</td>
                <td className="tabular">{coma(Number(s.espesor), 1)} mm</td>
                <td className="tabular">{coma(Number(s.mm))} mm</td>
                <td className="text-tenue">{s.fecha || '—'}</td>
                <td className="text-right">
                  <Boton tam="iconoSm" tono="fantasma" aria-label="Borrar medición" onClick={() => alCambiarOptica('sangrias', sangrias.filter((_, j) => j !== k))}><Trash2 /></Boton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="mt-2 text-[11px] text-tenue">Sin mediciones: se usa la sangría estimada por la óptica, y el DXF lo dice.</p>
      )}
    </div>
  );
}
