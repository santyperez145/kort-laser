# Banco de casos

`node tests/banco.js` cotiza trabajos completos leyendo el DXF como lo hace
el mostrador, y compara contra una foto guardada (`esperado.json`). Si un
cambio en corte, nesting o precios mueve el número de un trabajo, falla y
muestra qué se movió:

```
✗ [inventado] gabinete-presupuesto-mixto
    cambió respecto de la foto guardada:
      chapas: 1 → 2
      subtotal: 184500 → 211000
```

Si el cambio era querido (mejoraste el nesting, subió la chapa), se rehace la
foto con `node tests/banco.js --actualizar` y el diff de `esperado.json` queda
en el commit como evidencia de qué cambió y cuánto.

## Los casos de este directorio son INVENTADOS

Los seis casos de `casos.json` (`origen: "inventado"`) los armó Claude para
tener un banco andando. Las piezas son típicas de un taller de chapa, pero
**no son trabajos de KORT, ni los precios son de mercado**: cotizan con los
valores de fábrica. Sirven para atrapar regresiones; **no sirven para
calibrar** y no hay que leerlos como "lo que cuesta una brida".

| Caso | Qué fija |
| --- | --- |
| `placa-anclaje-lote` | Trabajo de serie en acero con O₂ |
| `brida-inox` | Todo arcos: el área (peso, precio) tiene que ser exacta — invariante 4 |
| `cartel-multiparte` | Un DXF con partes sueltas se cotiza como UNA pieza — invariante 5 |
| `escuadra-aluminio` | Aluminio con N₂ |
| `gabinete-presupuesto-mixto` | Tres ítems del mismo material comparten chapa — invariante 6 |
| `inox-fuera-de-capacidad` | Inox de 20 mm en 3 kW da error, nunca un precio — invariante 1 |

## Trabajos reales: van en `data/casos-reales/`, nunca acá

**El repositorio es público.** Un trabajo real lleva cliente, plano y lo que
se cobró. Por eso el banco real vive en `data/casos-reales/`, que está en
`.gitignore`, con el mismo formato:

```
data/casos-reales/
  casos.json        los trabajos (formato abajo)
  dxf/              el DXF de cada uno
  contexto.json     opcional: un respaldo exportado desde Configuración
  esperado.json     lo genera  node tests/banco.js --actualizar
```

Con `contexto.json` se cotiza con los precios y máquinas del taller; sin él,
con los de fábrica, y el desvío mide qué tan lejos están los de fábrica.

```json
{
  "casos": [
    {
      "id": "2026-11-ménsulas-cliente-a",
      "origen": "real",
      "descripcion": "Ménsulas para estantería, cliente A (no poner nombres reales si el banco se comparte)",
      "items": [
        { "dxf": "mensula.dxf", "materialId": "acero-sae1010", "espesor": 2, "gas": "O2", "cantidad": 40 }
      ],
      "real": {
        "fecha": "2026-11-20",
        "precioSinIva": 185000,
        "segundosMaquina": 1260,
        "chapasUsadas": 1,
        "notas": "Tiempo del cronómetro de la máquina, sin carga de chapa"
      }
    }
  ]
}
```

Los ids de material son los de la vista Materiales (`acero-sae1010`,
`inox-304`, `galvanizado`, `alu-5052`, …). `gas` es opcional: sin él se usa
el recomendado.

En los casos reales el banco además informa el desvío contra lo cobrado y lo
que tardó la máquina, y lo marca en amarillo pasado el 15 %. **Eso no hace
fallar la suite**: un desvío contra la realidad es un dato para calibrar
(`src/core/calibracion.js`), no un bug. Ojo con comparar precios de fechas
distintas: con la inflación, lo cobrado hace tres meses no es comparable con
el precio de hoy sin ajustar.

## Qué hace falta de cada trabajo real

Lo mínimo: el **DXF**, **material**, **espesor**, **cantidad** y el **precio
sin IVA** que se cobró. Lo que más sirve para calibrar: el **tiempo real de
máquina** (del contador del CNC, no del reloj de pared) y el **gas** con el
que se cortó. Con 5 trabajos el calibrador empieza a corregir; con 20 el
criterio de cierre de la fase 1 del plan se puede medir.
