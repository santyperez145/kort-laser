# Roadmap

Ordenado por **plata que mueve**, no por dificultad. Cada punto dice qué
problema real resuelve y cuánto cuesta hacerlo.

Estado: ✅ hecho · 🟡 parcial · 🔜 siguiente · 📋 planeado · 💭 idea

> Conciliado con el código el 2026-12-09: cada ✅ tiene su módulo en
> `src/core/` o su vista en `app/`, y lo que figuraba como pendiente pero ya
> existe está marcado como tal. Si cambiás el estado de un punto, que sea
> porque el código cambió.

---

## Paso 0 — Antes de cualquier código

**Nada de lo que sigue vale tanto como esto.** El sistema calcula bien; los
datos de entrada todavía son de referencia.

| Qué | Dónde | Por qué |
|---|---|---|
| Cargar tus gastos fijos reales | Costos | Son el 60 % del costo por hora |
| Verificar la potencia contratada en la factura | Costos → Energía | Si tenés de más, son ~$110.000/mes tirados |
| Pedir cotización de gases, sobre todo N₂ | Configuración → Gases | Es el número más incierto del sistema |
| Preguntarle al contador tu alícuota de IIBB | Configuración | La Rioja tiene exenciones industriales: son 3 puntos |
| Cronometrar 2-3 espesores | Materiales → ⚡ | Convierte la estimación en cálculo |
| **Revisar tu tarifa de $90.000/m²** | Tarifario | Con 4 mm o más **estás trabajando a pérdida**: ver abajo |

Después de esto, el cotizador deja de estimar y empieza a calcular. Recién ahí
tiene sentido agregarle funciones.

---

## Lo primero: tus precios

Hoy se cobra de dos formas y las dos están medidas contra el costo real:

### Por kilo — $3.800/kg de chapa lisa cortada ⛔

**No cubre el costo en ningún espesor.** Los 56 casos dan negativo, del −6 % en
6 mm simple al −326 % en chapa perforada gruesa.

La razón no es el corte, es el recorte: con 77 % de aprovechamiento, la chapa
de $2.950/kg se convierte en **$3.869 por kilo entregado antes de encender la
máquina**. Se está vendiendo por debajo del material.

| Para trabajos | Piso | Sugerido (45 %) |
|---|---|---|
| Simples (chapa lisa cortada) | $4.500/kg | **$6.500/kg** |
| Medios | $5.000/kg | $8.500/kg |
| Complejos | $6.500/kg | $12.500/kg |
| Perforados | $10.500/kg | $24.500/kg |

**La buena noticia: cobrar por kilo es la mejor base.** Varía sólo 1,08× entre
0,9 y 20 mm, contra 20× del $/m². Una tarifa única por kilo es sostenible; una
por m² no lo es.

### Por m² — $90.000/m² en 1,2 mm ⚠

Cierra bien en chapa fina (52 % en 1,2 mm) y **se rompe con el espesor**: a
partir de 3 mm se trabaja a pérdida. Techo real: 1,5 mm en trabajos simples,
1,2 mm en complejos.

### Antes de mover un precio

Todo esto depende de que la chapa cueste **$2.950/kg**, que es un valor de
referencia y no una factura. La vista *Tarifario* tiene las dos palancas:

| Si la chapa sale | Utilidad con $3.800/kg |
|---|---|
| $2.050/kg | ⚠ 20 % |
| $2.500/kg | ⚠ 5 % |
| **$2.950/kg** | **⛔ −11 %** |
| $3.400/kg | ⛔ −26 % |

| Con aprovechamiento | Utilidad con $3.800/kg |
|---|---|
| 70 % | ⛔ −20 % |
| **78 %** | **⛔ −9 %** |
| 90 % | ⚠ 5 % |
| 95 % | ⚠ 9 % |

Ni comprando muy barato ni aprovechando al 95 % los $3.800 llegan a un margen
sano. **Cargá tu precio real de chapa en Materiales y volvé a mirar la tabla
antes de decidir.**

---

## Fase 1 — Precisión de lo que ya existe

### ✅ 1.0b El plano del cliente entra por foto o PDF

`src/core/vectorizar.js` y `src/core/pdf-plano.js`, con el botón **Importar
plano** en el cotizador. El cliente manda una foto del plano por WhatsApp o un
PDF del CAD y sale una pieza cotizable, con su 2D, 3D, nesting y DXF. Antes eso
se redibujaba a mano: media hora por pieza.

Los dos caminos no son iguales y la interfaz lo dice:

- **PDF vectorial**: la geometría está adentro del archivo en unidades reales.
  Se usa 1:1, pero se puede marcar una cota y corregir un CAD exportado 1:2 o
  1:5. Medido: 400,00 × 250,00 mm.
- **PDF escaneado**: PDF.js 6 lo rasteriza localmente y lo manda al mismo
  vectorizador, sin obligar a exportar PNG ni subir el plano a internet.
- **Imagen**: son píxeles. Se marcan dos extremos de cualquier cota conocida y
  se carga su medida real, en vez de suponer que siempre sirve el ancho. El
  sistema **no lo adivina**, porque adivinarlo sería cotizar una pieza que no
  es la que el cliente pidió, y eso se descubre con la chapa ya cortada.

Antes de habilitar “Usar” o “Generar DXF”, el operador confirma que verificó
las cotas críticas contra el plano aprobado. Se guarda el original en
`salidas/planos-clientes`, y el ítem conserva tipo de fuente, referencia,
escala aplicada, fecha y ruta. El DXF sale además en `salidas/dxf-planos`.
PDF.js se carga sólo para un escaneo y está en 6.2.108: `npm audit` queda en
cero vulnerabilidades conocidas.

Medido contra una placa de 400×250 con dos agujeros Ø40, en cinco condiciones
(limpio, con ruido, foto con sombra lateral, baja resolución y línea gruesa):
error menor al 2 % en las cotas y al 4 % en el área, con los dos agujeros
reconocidos como círculos en todos los casos.

Tres cosas que costaron y quedaron documentadas en CLAUDE.md porque son
trampas de verdad: Douglas-Peucker colapsa un contorno cerrado; enderezar
segmentos aplana los lados verticales si se mide `ang % 90`; y una línea
dibujada tiene grosor, así que da DOS contornos que hay que juntar en su línea
media.

### ✅ 1.0c Auditoría geométrica antes del CAM

`src/core/fabricabilidad.js` es una barrera común para foto, PDF, DXF de
cliente, DXF de pieza y DXF de nesting. Bloquea contornos abiertos,
discontinuos, degenerados o autointersectados; agujeros fuera del material o
superpuestos; partes que se pisan; coordenadas inválidas; y piezas que no
entran en la mesa 3015 ni giradas.

Los límites que dependen del proceso se advierten sin fingir una certeza que
no existe: agujero menor a 1,2 × espesor, segmentos que el CAM puede filtrar y
ligamento menor a `max(1,5 mm; 2 × espesor)`. Una geometría muy compleja se
manda a revisión en el CAM en vez de congelar el navegador o declararla sana.

El DXF original también queda en `salidas/planos-clientes`, con material y
espesor heredados del ítem que se estaba cotizando. Así una importación sobre
inoxidable no vuelve silenciosamente al acero de fábrica.

### ✅ 1.0d Segmentación supervisada de piezas mayores que la mesa

`src/core/segmentacion.js` divide una pieza plana XXL en paneles que entran en
la 3015 y reemplaza cada corte recto por una **junta complementaria de
autoalineación**. Los dos segmentos comparten exactamente el mismo perfil: no
se inventa solape ni se pierde área. La dirección puede ser automática o
elegida, la junta se desplaza para no atravesar agujeros y cada panel vuelve a
pasar por la auditoría de fabricabilidad antes de habilitar sus DXF.

El flujo permite indicar si une KORT o el cliente. Si une KORT, las horas
totales de armado y soldadura se cobran una sola vez en el grupo, no una vez
por segmento. Los DXF se guardan todos antes de reemplazar la pieza original:
si falla un archivo, el presupuesto no queda a medio transformar.

La junta ayuda a posicionar; **no certifica una unión estructural ni elimina
la distorsión térmica**. La pantalla exige presentar y prensar en mesa plana,
verificar la medida global y puntear alternadamente desde el centro. Curvas,
contornos ambiguos, falta de zona libre y desarrollos con líneas de plegado se
bloquean para rediseño de ingeniería en vez de aproximarse en silencio.

Referencia industrial del concepto de autoalineación: SOLIDWORKS Tab and Slot,
que documenta el interbloqueo para facilitar soldadura y reducir dispositivos
de sujeción complejos.

### ✅ 1.0 Cada precio muestra de dónde sale

`src/core/explicacion.js`. El cotizador y el tarifario abren la cuenta completa
al lado del número: la geometría medida, el kilo de chapa, la velocidad de
tabla contra la velocidad media real, el desglose de la hora de máquina, el
gas con sus alternativas, y después la cadena costo → margen → descuento →
IIBB → precio.

Dos razones, y la segunda es la que importa:

1. Un precio sin explicación no se puede defender en el mostrador.
2. **Un precio sin explicación no se puede corregir.** Cuando un dato mal
   cargado multiplica todo —ya pasó, con consumibles a $150.000/h— la única
   forma de encontrarlo es ver de dónde salió el número.

El módulo **no calcula nada**: lee el resultado ya cotizado y lo narra. Si
tuviera cuentas propias, tarde o temprano diría algo distinto de lo que se
cobra, que es justo lo que tiene que evitar. Un test verifica que los bloques
sumen exactamente el costo total.

### ✅ 1.9 La chapa de un plegado se corta en guillotina

`src/core/guillotina.js`. El desarrollo de una pieza plegada es casi siempre
**un rectángulo pelado**: un ángulo, una U, una bandeja, un peldaño. Cortar eso
con el láser es pagar amortización de fuente, gas y perforaciones para hacer
cuatro líneas rectas.

Medido con piezas de la biblioteca, sobre el costo de corte:

| Pieza | Espesor | Cant. | Proceso | Ahorro |
|---|---|---|---|---|
| Bandeja portacables sin perforar | 1,5 mm | 20 | guillotina | **$10.507 (80 %)** |
| Peldaño sin antideslizante | 3 mm | 30 | guillotina | **$13.341 (80 %)** |
| Ángulo L con agujeros | 2 mm | 50 | láser | — |
| Parante de rack ranurado | 2 mm | 20 | láser | — |

Tres reglas:

- **La decisión se toma sobre la geometría**, no sobre una bandera que alguien
  puso a mano. Si la pieza cambió y la bandera quedó vieja, se manda a la
  guillotina algo que no puede cortar.
- **En automático sólo va el desarrollo de algo que se pliega.** El canto de
  guillotina deja rebaba: adentro de un perfil no se ve, en una placa que se
  entrega tal cual, sí. Se puede forzar en los dos sentidos.
- **La capacidad baja con la resistencia del material.** Se publica en acero
  dulce; un inoxidable de Rm 620 se corta hasta bastante menos espesor.

🔴 Los números de la guillotina (`DEFAULT_GUILLOTINA`) son de referencia:
**confirmá capacidad y tiempos con la máquina que tengas.**

### ✅ 1.10 Las piezas giran en cualquier ángulo

El anidado prueba un juego fino de ángulos (paso de 15° por defecto,
configurable con `pasoAngular`) además de los ocho de 45°.

⚠️ Va como **una variante completa más** del multi-arranque y no como libertad
por pieza, y eso se midió: darle a cada pieza 24 ángulos para elegir es óptimo
pieza por pieza y **peor en conjunto** — en un trapecio entran 74 piezas contra
85 con el paso grueso, porque la colocación es golosa y la rotación que mejor
apoya a una arruina el apoyo de la que sigue.

Como variante sólo puede ayudar, porque compite contra las demás y gana la que
usa menos chapa. Medido en una pieza tipo gota: **de 2 chapas a 1**, del 35,4 %
al 70,9 % de aprovechamiento.

### ✅ 1.1 Nesting por presupuesto, no por ítem

**Era la limitación más importante que tenía el sistema. Ya está hecho.**

Los ítems se agrupan por (material, espesor, gas, chapa) y se anidan juntos en
`planificarNesting()`. Lo que le toca a cada uno —chapas, material y setup— se
reparte **por el área que ocupa en el layout real**, no por cantidad de piezas:
una pieza grande consume más chapa y la paga.

Medido con el mismo caso de antes (tres placas de acero de 3 mm: 600×400,
500×300 y 400×250, cuatro de cada una, sobre chapa de 2440×1220):

| | Chapas | Aprovechamiento | Setup + carga | Costo |
|---|---|---|---|---|
| Antes (ítem por ítem) | **3** | 32 % / 20 % / 13 % | 13,5 min | $199.662 |
| Ahora (agrupado) | **1** | **65,8 %** | **4,5 min** | **$194.566** |

El 65,8 % es el techo teórico de ese lote: 1.960.000 mm² de piezas sobre una
chapa de 2.976.800 mm². El motor llega al máximo posible.

El ahorro es de $5.096, un 2,6 %. Coincide con lo que estimaba este documento
("9 minutos de máquina de más ≈ $5.100"), y viene del setup y la carga de
chapa, no del material — el modo automático ya cobraba por área consumida.

Lo que además se arregló y no era de plata: el **número de chapas** ahora sirve
para comprar material, y el **aprovechamiento** dejó de estar subestimado, que
es el número que dice si conviene ofrecerle más piezas al cliente.

Cubierto por 12 tests en `tests/run.js` → "Nesting por presupuesto", incluyendo
que un ítem solo se cotiza exactamente igual que antes del cambio.

**De yapa: "¿Qué más entra?"** (`rellenoSinCosto()` + botón en el visor de
nesting). Dice cuántas unidades más de cada pieza entran en esa chapa sin que
haya que comprar otra. El material ya está pagado, así que esas piezas sólo
cuestan tiempo de máquina y gas: es la oferta con mejor margen que puede hacer
el taller, y sirve para vender repuestos en la misma entrega o hacer stock.

Se calcula **a pedido y no con cada tecla**: cada tanteo es un nesting
completo. La búsqueda es por duplicación y después binaria (≈2·log n tanteos
por ítem en vez de n).

⚠️ **Distinto gas es distinto programa y distinta boquilla**, así que no
comparten chapa aunque el material y el espesor coincidan. Lo mismo si la
chapa estándar difiere. Y si el motor no logra colocar todas las piezas del
grupo, se cae a cotizar por ítem: un número conservador y verificable es mejor
que uno optimista que no se puede cortar.

### ✅ 1.1b El DXF del cliente ya no se parte solo

Un dibujo con varios contornos exteriores sueltos **se importa como una sola
pieza**, con las posiciones que dibujó el cliente. Antes se partía de oficio en
N piezas independientes, y eso rompe el diseño de un cartel o de un juego que
se entrega armado — además de cotizar mal en silencio, porque cada parte pasaba
a anidarse por su cuenta en otra posición.

Separar sigue estando, pero como decisión explícita: en el importador hay un
"¿En realidad son N piezas sueltas?" que muestra las tarjetas una por una.

Para eso el modelo de pieza pasó a admitir **varias partes** (`shape.partes`).
Área, longitud de corte, perforaciones, caja envolvente, recorrido, DXF de
salida, 3D y los dos visores suman todas las partes. Un recuadro con contenido
sigue siendo una pieza con agujeros, como antes.

Verificado con dos rectángulos sueltos (200×100 y 150×100 separados 100 mm):
mide 450×100 mm, 1,10 m de corte, 2 perforaciones y 0,550 kg — los tres a mano
dan lo mismo. 8 tests nuevos.

⚠️ En el nesting una pieza multiparte va por su **rectángulo envolvente**: las
partes viajan juntas, así que usar el contorno de una prometería un encastre
que en la chapa no existe.

### ✅ 1.5 El anidado rota y acomoda las piezas

Antes probaba sólo 0/90/180/270. Ahora prueba además 45° y **el giro que deja a
la pieza en su rectángulo envolvente más chico** (envolvente convexa + teorema
del rectángulo mínimo), y en vez de bajar la pieza a lo bruto puntúa la altura
y el hueco que deja atrapado debajo, así se mete en las concavidades.

| Pieza | Sin girar | Girando |
|---|---|---|
| Triángulo 240×200 | 84 por chapa | **88** (+5 %) |
| Escuadra 220×220 | 86 | **88** (+2 %) |

Ningún caso peor, porque el multi-arranque incluye siempre la variante
conservadora: si girar no ayuda, gana la de antes.

⚠️ **Remedido el 2026-12-09.** Las cifras anteriores (73 → 92 triángulos)
estaban infladas: el motor de forma real dejaba la separación entre piezas
sólo a los costados y las apilaba con luz CERO arriba y abajo. Corregido;
con la luz real la ganancia de girar es más chica.

### ✅ 1.6 Diseñador gráfico de plegado

Vista propia (`/plegado`) para armar piezas plegadas dibujando la sección
transversal tramo por tramo. De ahí salen juntos y coherentes el desarrollo, las
líneas de plegado, el 3D, el tonelaje, los avisos de fabricabilidad y el orden
en que hay que plegar. Incluye 7 plantillas (L, U, Z, omega, cajón, goterón,
canto rebatido), todas verificadas como plegables de verdad.

Detecta lo que arruina una pieza en la plegadora: alas por debajo del mínimo,
piezas más largas que la máquina y **tramos que se cruzan al cerrarse**.

Mejorado el 2026-08-22: explora órdenes alternativos hasta 8 pliegues, poda los
que hacen que la chapa se atraviese en un estado intermedio y muestra un gráfico
de la forma después de cada paso. La interfaz distingue geometría verificada de
colisión de herramental pendiente; para esta última faltan contornos reales de
punzón, matriz, tope y bastidor.

### ✅ 1.11 Optimización máxima al liberar el nesting

La vista previa permanece inmediata, pero al guardar un presupuesto se vuelve a
anidar con más multi-arranques, criterios de compactación y giro fino de 7,5°.
La variante conservadora siempre compite: máxima no puede usar más chapas ni
dejar peor última chapa que equilibrada. El plan ganador se congela con la OT.

Siguiente salto medible: estabilidad térmica y recorrido NC (la línea común ya está, ver 1.2; el orden térmico, ver 1.18).
No se mezclan con el encastre porque ahorrar milímetros de corte puede empeorar
la descarga o levantar una pieza; se implementarán como capa validada aparte.

### ✅ 1.12 Nesting editable a mano

En la pestaña Nesting, **Editar a mano**: arrastrar mueve una pieza, doble
clic la gira 90°, clic derecho la bloquea. Sirve para lo que el motor no
sabe: juntar piezas contra un borde para dejar un retazo entero, alejar una
pieza de una zona golpeada de la chapa, agrupar lo que conviene cortar junto.

- **Nunca deja una chapa rota.** `src/core/nesting-manual.js` valida con la
  geometría exacta (contorno y agujeros, no la caja): ninguna pieza a menos de
  la separación de otra ni fuera del margen. Una pieza puede ir adentro del
  agujero de otra si queda a la separación del borde. Si el movimiento no vale,
  la pieza vuelve a su lugar y se dice por qué.
- **No mueve el precio.** Mismas piezas, mismas chapas o menos. Si el
  automático pasa a usar menos chapas, o cambia una pieza, una cantidad, la
  chapa o la separación, el layout manual se descarta y el cotizador lo avisa.
- **Se corta lo editado.** La OT y el DXF de chapa reciben el layout manual,
  y la franja de retazo que la OT da de alta sigue a las piezas.
- Un ítem solo guarda su layout en el ítem; una chapa compartida, en el
  presupuesto, porque es de todos los ítems que la comparten.

No se puede mover una pieza a otra chapa ni editar un ítem en línea común.

### ✅ 1.13 Buscar un anidado mejor (segunda generación, paso 1 y 2)

En la pestaña Nesting, **Buscar mejor**. `optimizarNesting()` en
`src/core/nesting.js` parte del resultado de `nest()` en calidad máxima y
prueba variantes: qué giros se le permiten a cada pieza, en qué orden entran,
los pesos de colocación y la prioridad. Búsqueda local con reinicios, con
semilla fija y cantidad fija de intentos (nunca un límite por tiempo: daría
layouts distintos según la PC).

- **Nunca empeora.** Sólo reemplaza a `nest()` si gana en el puntaje entero:
  piezas que no entran, chapas, área de la última, altura de la última.
- **Corre en un Web Worker** (`app/src/trabajadores/optimizar-nesting.js`):
  son unos segundos y el mostrador no se congela.
- **Se guarda como un layout manual** con `origen: 'busqueda'`. Pasa por la
  misma revalidación exacta que el editor a mano, y llega igual a la OT y al
  DXF. Sólo se guarda si ahorra una chapa o deja más de 1 mm de retazo entero
  en la última.
- Medido con calidad máxima en 2440×1220: gota 216 → 227 piezas por chapa,
  escuadra 94 → 97. En lotes de una chapa la ganancia suele ser retazo: 12
  trapecios en 1500×1000 bajan la última de 556 a 475 mm.

El paso 4 (piezas cóncavas) está en 1.15.

### ✅ 1.14 Retazos irregulares (segunda generación, paso 3)

Lo que sobra de una chapa casi nunca es un rectángulo. En Stock un retazo se
carga **en L** (rectángulo al que le falta una esquina: se mide con un metro)
o con su `contorno` completo.

- **Se anida sólo donde hay material.** `nesting-retazo.js` busca hasta tres
  rectángulos inscriptos en el contorno (`huecos.js` →
  `rectangulosInscriptos`), a margen del borde y a separación entre sí, y
  anida adentro de cada uno con el motor de siempre. Una L de 1000×800 sin la
  esquina de 600×500 da las dos alas, no sólo la mayor.
- **El área es la del contorno**, no la de la caja: peso, valor y superficie
  del stock dejan de contar el faltante.
- **Se reservan las unidades que usa el anidado, no una por pieza.** Antes,
  4 placas desde un retazo reservaban 4 retazos. El cotizador guarda
  `_retazoUnidades`; los presupuestos viejos siguen reservando una por pieza.
- Si el lote no entra en las unidades libres, el ítem se cotiza con la chapa
  de siempre y lo dice (`retazoDescartado`).
- La OT, el DXF y el visor dibujan el contorno real. Lo que vuelve al stock
  de una L es el mayor rectángulo intacto ADENTRO del material.
- Un retazo irregular no se edita a mano ni pasa por "Buscar mejor": el
  validador manual mide contra un rectángulo.

### ✅ 1.15 Anidado por mapa de ocupación (segunda generación, paso 4)

El motor de forma real apoya cada pieza desde arriba sobre un perfil de
alturas: no puede meter una pieza por el costado en la boca de una C ni
debajo de un ala. `src/core/nesting-mapa.js` es la versión rasterizada del
no-fit polygon: la chapa es una grilla de celdas libres/ocupadas, cada pieza
girada una máscara, y se busca la posición más baja y más a la izquierda donde
la máscara no pisa nada.

- **Medido** (2440×1220, 5 mm): 45 piezas en C + 200 chapitas de 70×60 pasan
  de 2 chapas a 1. Piezas en C solas: 57 → 64 por chapa. En L o T rinde menos
  que el perfil, por eso no reemplaza a nada.
- **Es una candidata más de "Buscar mejor"** y entra sólo si gana el puntaje
  completo. Hasta 600 piezas: con más, el barrido de la grilla pasa los diez
  segundos.
- **No promete encajes que no existen.** La máscara está dilatada media
  separación más media diagonal de celda (conservador), y además el resultado
  se verifica con la geometría exacta (`verificarExacto`) antes de ofrecerlo.
  Después pasa, como todo "Buscar mejor", por la revalidación del layout
  manual.

Queda para más adelante un NFP poligonal exacto (sumas de Minkowski): ganaría
la media diagonal de celda que hoy se regala por lado.

### ✅ 1.16 Sentido de laminado

`src/core/laminado.js`. El ítem puede fijar el grano: `laminado: 'x'` (el
eje X del dibujo a lo largo de la chapa, giros 0°/180°), `'y'` (90°/270°) o
`'pliegues'` (el grano atravesado a todos los pliegues; si hay pliegues en las
dos direcciones se anida libre y se avisa, no se elige a ojo). Lo respetan
todos los caminos: motor rectangular (una caja que sólo puede ir girada se
busca traspuesta), forma real, "Buscar mejor", mapa de ocupación, huecos,
retazos y el editor a mano, que rechaza el giro y lo dice. La cotización lo
devuelve en `r.laminado`.

De paso se arreglaron dos promesas falsas del anidado:

- `aprovecharHuecos` ponía las piezas de forma real con la caja ya girada y
  `rot 0`: en el DXF quedaban acostadas y se encimaban.
- El motor por perfil medía la luz contra el contorno aplanado. La cuerda
  queda adentro del arco: junto a un disco de R200 la pieza vecina quedaba a
  4,65 mm en vez de 5. Ahora se aplana a 0,1 mm y esa flecha se suma a la
  media separación.

### ✅ 1.17 Tandas: varias OT en la misma chapa

`src/core/tandas.js`. Dos OT del mismo material, espesor, gas y chapa suelen
dejar cada una su última chapa a medias. En Producción, "Juntar OT en la
misma chapa" las propone, las anida juntas y sólo deja armar la tanda si
ahorra chapa (medido en el test: 2 + 2 chapas → 3).

- **El precio vendido no se toca.** Cada OT conserva su plan y su costo
  previsto; el material real se reparte por el área de sus piezas en cada
  chapa física confirmada (`consumoTanda` en la OT, que lee `costo-real.js`).
- **Trazabilidad por OT.** Cada pieza de la tanda guarda de qué OT, programa,
  chapa y posición viene; clasificarla escribe en esa OT.
- **Sólo programas sin empezar**, del taller (ni material del cliente, ni
  retazo reservado, ni línea común) y con la geometría congelada al guardar
  el presupuesto (`programa.formas`). Una OT anterior no se reconstruye.
- **El servidor no confía en la tanda que manda el navegador**: vuelve a
  sacar la geometría de las OT y revalida conteo, posiciones, grano y choques.
  Una OT en tanda no se borra ni se cancela, y su chapa se confirma en la
  tanda. Deshacer sólo sin chapas confirmadas ni piezas clasificadas.

Pendiente: la reposición sigue pidiendo la chapa de cada OT por separado
(conservador: compra de más, nunca de menos).

### ✅ 1.18 Orden de corte por calor y piezas sueltas

`src/core/orden-corte.js`. El DXF de cada chapa anidada (cotizador y
tandas) sale en orden térmico en vez de por filas:

- Siempre los agujeros antes que el contorno de su pieza, y una pieza anidada
  adentro de un agujero antes que ese agujero.
- Un mapa de calor de la chapa (cada corte suma calor por su largo, que se
  disipa a medida que se sigue cortando) hace que el próximo corte vaya a una
  zona fría.
- Se penaliza fuerte un rápido que pasa sobre una pieza ya suelta: es donde
  una pieza levantada engancha el cabezal.
- **Medido** (60 placas de 150 × 100 con 5 agujeros, chapa 1500 × 1000):
  calor medio 45,7 → 21,0 (índice relativo, no °C), pasadas sobre piezas
  sueltas 53 → 6, recorrido en vacío 66,9 → 31,1 m.

El precio no cambia: el cotizador ya tiene su modelo de rápidos. Al exportar,
el aviso dice qué ganó la primera chapa. Pendiente: dibujar la secuencia en
el visor y elegir el punto de entrada de cada contorno (va con las entradas
en arco, 1.4).

### ✅ 1.2 Corte en línea común

**Hecho el 2026-12-09.** El ítem tiene la opción *Cortar en línea común*,
apagada por defecto. Cuando se pide y la pieza la admite:

- Se anida **pegada**, con el motor rectangular y la **sangría** como
  separación (la medida de la óptica; si no hay, 0,3 mm de respaldo y avisa).
  Cada contorno se compensa media sangría hacia afuera, así que las dos
  trayectorias caen en el mismo lugar.
- El tramo compartido se descuenta **una vez** del recorrido, del tiempo y del
  gas, a la **velocidad de tabla** y no a la media: un borde recto se corta
  cerca de la nominal, y descontarlo a la media (que incluye esquinas y
  agujeros) daría un ahorro mayor que el real. Así el descuento es un piso.
  Las perforaciones **no** se descuentan: depende de cómo programe el CAM.
- El DXF de nesting deja los contornos **cerrados y completos** y marca los
  tramos compartidos en la capa `LINEA_COMUN`. Un CAM que no la use corta dos
  veces el mismo lugar y las medidas salen igual de bien; nunca recibe un
  contorno abierto.
- Va en su propio programa (no comparte chapa con otros ítems) y la OT congela
  la separación con el plan vendido.

Sólo piezas cuyo **contorno exterior** es un rectángulo de esquinas vivas, de
una parte y con más de una unidad. Los agujeros no molestan. Si no se puede
aplicar, el ítem dice por qué y el precio no se mueve.

Medido en el banco (placa de anclaje 200×200, 60 u. en acero 3 mm): recorrido
59,8 → 39,2 m (−34 %), corte 23m 46s → 18m 26s, precio −1,2 % porque el
material es el grueso del costo.

**Pendiente:** estabilidad térmica y orden de corte del programa pegado,
que hoy resuelve el CAM.

### ✅ 1.3 Micro-uniones y puentes

**Hecho: ver 5.1.** Se deja el texto original como contexto.

Las piezas chicas se caen a la parrilla y se pierden o se marcan. En la máquina
se resuelve dejando micro-uniones de 0,3-0,5 mm sin cortar.

Falta: parámetro por pieza, generarlas en el DXF, y sumar al presupuesto el
tiempo de desbarbar esa unión. Hoy el sistema no las modela, así que subestima
levemente el trabajo de piezas chicas.

**Esfuerzo:** bajo-medio.

### ✅ 1.4 Entradas en arco para agujeros chicos

`src/core/entradas.js`. Se perfora en el descarte y se entra con un tramo
del largo configurado en la máquina (`entradaMM`), el mismo que ya cobra el
cotizador, así que ningún precio se mueve.

- **Agujeros: cuarto de arco tangente**, sobre el arco real (no sobre la
  cuerda del aplanado) y con la perforación a más del cráter del canto. Un
  agujero donde no entra el arco se perfora en el centro y se dice; uno más
  chico que el cráter se avisa: no sale redondo con láser.
- **Contorno exterior: recta desde afuera, en una esquina** si se puede.
- **En la chapa anidada** cada entrada exterior busca un lugar que no toque
  otra pieza ni salga de la chapa; si no hay, se acorta, y si ni así entra,
  se avisa al exportar ("separá más las piezas o ubicala a mano en el CAM").
- La capa `ENTRADAS` del DXF es informativa y sólo sale si se pide
  (`entradas: true`): un CAM que importe todas las capas la cortaría.

🟡 El radio del cráter (0,5 mm + 0,2 × espesor) es una estimación: hay que
medirlo en la fibra del taller. Pendiente: que el tiempo de la entrada en
arco salga de su largo real en vez de `entradaMM` fijo.

---

### ✅ 1.7 Anidado dentro del hueco de otra pieza

`src/core/huecos.js`. El material de adentro de un agujero grande **ya está
comprado y ya se paga**: si ahí entra una pieza chica, esa pieza sale gratis en
material. Es lo que hace el software de nesting profesional y es lo que más
ataca el desperdicio en un taller que corta bridas, tapas o anillos.

Medido con 36 bridas de 320 mm con agujero de 240 más 260 chapitas de 70×50:

| | Chapas | Aprovechamiento | Última chapa |
|---|---|---|---|
| Antes | **2** | 32,8 % | 8,2 % |
| Ahora | **1** | **65,6 %** | — |

**Una chapa de 3000×1500 ahorrada**, con 106 piezas metidas en los agujeros.

Dos decisiones que no se aflojan:

- **Nunca prometer un encaje que no existe.** El agujero se rasteriza, se
  achica el borde por la separación de corte y adentro se busca el mayor
  rectángulo inscripto. Se anida dentro de ESE rectángulo, no del contorno del
  agujero. En un agujero con forma de riñón desperdicia un poco, pero lo que
  promete entra siempre. Un anidado optimista se descubre con la máquina
  cortando y la chapa arruinada.
- **La erosión mira los ocho vecinos, no los cuatro ortogonales.** Con cuatro
  come un rombo en vez de un cuadrado y la holgura en diagonal queda un 30 %
  más corta que la pedida. Poco, pero un parámetro que no vale lo que dice no
  sirve para decidir.

Sólo mueve piezas de la ÚLTIMA chapa: es la única que se puede llegar a
evitar, y tocar las demás sería reacomodar un anidado que ya está bien.

### ✅ 1.8 Anidar también los agujeros grandes

**Hecho dentro de 1.7** (`huecos.js`): es el mismo caso, una pieza chica en el
disco que queda adentro de una brida.

Una brida de Ø400 con agujero central de Ø250 deja adentro un disco de material
que hoy se tira. Si el agujero es más grande que la pieza más chica del
presupuesto, se podría cortar ahí adentro.

**Esfuerzo:** medio, y depende de 1.7.

---

## Fase 2 — Que el sistema aprenda de la producción

### ✅ 2.1 Tiempo real vs estimado

`src/core/calibracion.js`. Al marcar una orden como terminada, el taller carga
cuánto tardó de verdad. Con eso sale un factor de corrección que el cotizador
aplica, y que se puede ver en el desglose del precio.

Cuatro decisiones que hacen que sirva en un taller y no sólo en teoría:

- **Mediana, no promedio.** Un trabajo donde el operario paró a almorzar con el
  cronómetro corriendo arrastra el promedio y no mueve la mediana.
- **No corrige nada hasta tener 5 trabajos.** Con tres mediciones no hay un
  factor, hay ruido, y corregir con ruido da confianza falsa.
- **Lo imposible se descarta y se cuenta.** Un ratio de 200 es alguien que
  escribió minutos donde iban horas. Se saca, pero se informa: si se descarta
  la mitad de lo cargado, el problema es cómo se está midiendo.
- **Nunca corrige en silencio.** El resultado dice de dónde salió el factor y
  con cuántos trabajos.

Es el paso que convierte al sistema en algo que mejora solo.

### ✅ 2.0 Lista de compra de material

`src/core/compras.js`. Del presupuesto salen las chapas a comprar: cuántas de
cada material y espesor, cuánto pesan, cuánto salen y qué retazo queda. Se ve
en el cotizador, va al pie de la orden de trabajo (nunca al presupuesto del
cliente) y se copia como pedido para mandarle al proveedor.

El paso de "el cliente aprobó" a "voy a comprar" se hacía a mano con
calculadora. Comprar de menos para la máquina a mitad de trabajo; comprar de
más deja el capital en el depósito.

Dos decisiones que importan:

- **Las chapas se cuentan una vez por grupo**, igual que en el nesting por
  presupuesto. Sumar las fracciones de cada ítem daría casi lo mismo, pero
  este número se usa para comprar.
- **La relación material/venta se mide contra lo CONSUMIDO**, no contra las
  chapas enteras. Una pieza suelta que sale de un retazo daba 2.685 % y el
  número dejaba de servir para lo único que sirve: saber si el anticipo
  alcanza para comprar la chapa. Cuando el trabajo usa menos del 35 % de una
  chapa, en vez de mandar a comprar manda al retazero.

### ✅ 2.2 Stock de retazos

Hecho el 2026-08-14. `listaDeCompra()` sigue informando el retazo que queda en
cada programa, y ahora el stock persistente permite darlo de alta, editarlo,
seleccionarlo y buscar candidatos por material, espesor y rectángulo envolvente.
El cotizador puede seleccionar un retazo compatible y calcula el material por
el área consumida, sin compartirlo automáticamente con otro programa. Al
aprobar la orden, la API reserva por orden y cantidad dentro de una transacción
SQLite idempotente; una chapa de varias unidades puede reservar sólo las que
necesita ese trabajo. Al pasar la OT a `corte`, esas unidades se consumen y el
sobrante queda trazable; cancelar o borrar una OT libera sólo la reserva propia.

El ABM vive en `Stock de chapa`, con ubicación, lote, estado, cantidad, peso y
valor de referencia. La preselección es conservadora: el nesting sigue siendo
la autoridad final para la geometría real. La búsqueda también exige que la
cantidad del registro alcance la cantidad pedida, para no prometer producción
en un sobrante que sólo alcanza para una unidad.

**Esfuerzo:** medio-alto.

### ✅ 2.3 Stock de chapa y punto de reposición

Hecho el 2026-08-14. Cada presupuesto guarda la foto de las chapas que pidió
su nesting y la OT la hereda al aprobarse. Stock separa las chapas enteras de
los retazos y calcula por material, espesor y medida:

`OTs abiertas + seguridad para 10 días - stock libre = chapas a comprar`.

La seguridad sale del consumo real de los últimos 90 días. Sin historial no
inventa rotación: cubre sólo lo comprometido. Las reservas se descuentan del
stock libre y ni el material del cliente ni una pieza asignada a un retazo
generan una compra falsa. La pantalla muestra cada término de la cuenta.

---

## Fase 3 — Lo comercial

### ✅ 3.1 Enviar el presupuesto sin salir del sistema

`src/core/envio.js` + los botones **WhatsApp** y **Mail** en el cotizador.
Generan el PDF, arman el mensaje con el total y las condiciones, y abren la
conversación con el texto escrito.

El adjunto lo pone la persona: ni WhatsApp Web ni `mailto:` aceptan archivos
por URL, y la alternativa sería exponer la máquina del taller a internet. Por
eso el PDF se descarga ANTES de abrir el chat — cuando aparece la ventana, el
archivo ya está en Descargas listo para arrastrar.

La parte que parecía trivial y no lo era: **normalizar el teléfono argentino.**
Un celular se marca `0380 15 4123456` pero WhatsApp lo quiere como
`5493804123456` — sin el 0, sin el 15 y con un 9 después del 54. Con el 15
puesto, el enlace abre un chat con un número que no existe y el mensaje se
pierde sin que nadie se entere, que es peor que fallar. Hay nueve casos de
prueba, incluido el área de 4 dígitos y un número brasileño que no se toca.

El mensaje sigue la misma regla que el PDF: ni costo, ni margen, ni tiempo de
máquina, ni chapas. Un test lo verifica.

### ✅ 3.2 Actualización de precios desde lista del proveedor

Hecho el 2026-08-14. Materiales tiene **Importar lista**: se puede subir o pegar
un CSV exportado desde Excel, con columnas flexibles (`código`, `material`,
`descripción`, `$/kg`, `precio`). Reconoce formatos argentinos como `18.600` y
`3.850,50`, matchea por id o nombre, muestra vista previa de variación y lista
las filas ignoradas para que nada cambie en silencio.

Los cambios quedan preparados sobre la copia de trabajo y recién impactan al
tocar **Guardar cambios**, usando el mismo endpoint que ya registra el historial
de precios. No hay camino paralelo.

### ✅ 3.3 Seguimiento de presupuestos

Hecho el 2026-12-09: en Presupuestos, "Para llamar hoy" (agendados, por vencer,
sin respuesta, vencidos) con WhatsApp armado y registro de contacto con fecha
para volver a llamar; motivo obligatorio al marcar perdido; tasa de cierre por
cantidad, por plata y por cliente. El reajuste por inflación sigue siendo
abrir el presupuesto: `evaluarVigencia()` ya dice si cubre y a cuánto habría
que llevarlo.

Pedido original: avisar cuáles están por vencer, cuáles no tuvieron respuesta en X días, y
permitir reajustar por inflación con un clic (recalcular con los precios de hoy
manteniendo la geometría).

Con validez de 10 días y esta inflación, un presupuesto viejo aprobado tarde es
un trabajo a pérdida.

**Esfuerzo:** bajo-medio.

### 💭 3.4 Factura electrónica (ARCA/AFIP)

Emitir la factura desde el sistema cuando la orden se entrega. Requiere
certificado digital y el web service de ARCA. Es trabajo real pero elimina la
doble carga.

**Esfuerzo:** alto. Evaluarlo cuando el volumen lo justifique.

---

## Fase 4 — Alcance técnico

### 📋 4.1 Importar STEP y DWG

Hoy entra DXF. Los clientes con SolidWorks mandan STEP; los de AutoCAD viejo,
DWG. Cada formato que no leés es una cotización que hacés a mano o que perdés.

STEP requiere parsear geometría 3D y desplegar la chapa: es el más difícil y el
más valioso. DWG necesita una librería de terceros.

**Esfuerzo:** alto.

### ✅ 4.2 Catálogo de 362 piezas

**32 familias** parametrizadas para diseñar, y **330 medidas normalizadas**
listas para cotizar sin tocar un parámetro. En el mostrador nadie piensa en
parámetros: piensa en *"una brida DN100"* o *"una abrazadera para caño de 2
pulgadas"*.

| Grupo | Entradas | Fuente de las medidas |
|---|---|---|
| Chapa plana | 62 | discos, arandelas, tapas, pletinas, anillos |
| Decoración | 58 | 12 motivos × 4 formatos, más polígonos |
| Estanterías | 35 | parantes, estantes, ménsulas, largueros |
| Calderería | 30 | reducciones, virolas, codos de conducto |
| Perfiles | 29 | ángulos, U, Z y sombrero de obra |
| Bridas | 28 | 🟢 DIN 2576 / EN 1092-1 PN10 |
| Mecánica | 27 | piñones de cadena y engranajes módulo 2 |
| Estructura | 20 | cartelas, placas base, escuadras |
| Cañerías | 11 | 🟢 ASTM A53, diámetro exterior real |
| Electricidad | 8 | 🟢 bandejas IEC 61537 |
| Rack 19″ | 6 | 🟢 EIA-310, 1U = 44,45 mm |

**Por qué no son 300 `build()` escritos a mano.** Serían 300 formas de
equivocarse: una familia parametrizada se prueba una vez y anda para todas sus
medidas, mientras que trescientas funciones sueltas hay que probarlas de a una
y las que nadie usa se pudren en silencio hasta que alguien las elige. Un
catálogo hecho de familias verificadas es más grande **y** más confiable.

Hay un test que **construye las 330 medidas** y falla si una sola no da una
pieza con área. Ya atajó dos: un disco de Ø50 que salía con un agujero de Ø80
—área negativa— y un piñón de 11 dientes donde el cubo se come el disco. El
segundo no era un error del código sino un límite geométrico real: la tabla
arranca en 13 dientes.

### ✅ 4.4 Paneles decorativos

`src/core/decorativo.js`. El cliente trae una idea y una medida —"una celosía
de 1200 × 2400"— y el sistema reparte el motivo: **12 motivos** (círculo,
rombo, hexágono, gota, hoja, flor, estrella, cruz, onda…) en grilla, tresbolillo
o rombo, con márgenes iguales y sin ningún motivo cortado al borde.

Lo que hace que un panel se arruine no es el dibujo, es el **ligamento**: el
material entre dos calados. Si es muy chico, el calor de los dos cortes vecinos
se suma, se ablanda y la chapa sale ondulada — y no hay forma de enderezarla.
La regla es **2 × espesor y nunca menos de 1,5 mm**; si se pide menos, se sube
y se avisa.

También informa el **porcentaje de calado**, medido con el área exacta de cada
motivo y no con su rectángulo envolvente: una ranura llena menos de la mitad de
su caja, y con la envolvente un panel al 38 % se informaba al 60 %. Arriba del
40 % la chapa pierde rigidez de verdad, y eso decide si sirve para una celosía
o para una tapa que tiene que sostener algo.

### 💭 4.3 Generación de código G

Hoy el sistema entrega DXF y el CAM de la máquina hace el resto. Generar
directamente el programa de la máquina saltearía un paso, pero acopla el
sistema a un control específico y el riesgo de un error es alto (choques,
piezas arruinadas). **No hacerlo salvo que haya una razón fuerte.**

### 💭 4.5 Acceso desde el celular en el taller

Desde otra PC o una tablet ya se entra con la clave del taller (ver
`src/server/acceso.js`). Lo que sigue siendo idea es la vista reducida.

La interfaz es responsive pero está pensada para escritorio. Una vista reducida
para el celular —ver la orden, marcar avance, sacar la foto del trabajo
terminado— tendría sentido cuando haya más de una persona produciendo.

**Esfuerzo:** medio.

---

## Usuarios y permisos: por qué NO

Se evaluó armar una base de usuarios con login. **La conclusión es que hoy no
corresponde, y conviene dejar escrito el porqué para no volver a discutirlo.**

El sistema corre en **una máquina del taller**, servido desde Express en
`localhost`, y puede estar sin internet. Quien se sienta ahí ya tiene el
archivo `data/kort.db` a mano: un login no protege nada que el acceso físico
no entregue igual. Lo único que agrega es fricción diaria — y una contraseña
que se pide todas las mañanas termina en un papel pegado al monitor, que es
peor que no tenerla.

Pedir usuarios sin necesitarlos también cuesta: hay que mantener altas, bajas,
recuperación de contraseña y permisos por vista, y nada de eso mueve un peso.

**Lo que sí hace falta de todo eso es saber quién tocó qué**, y para eso no
hacen falta contraseñas:

### ✅ U.1 Firma en la bitácora

Hecho el 2026-08-14. La tabla `bitacora` tiene columna `operario`, el servidor
toma `X-KORT-Operario` en cada escritura y la barra superior tiene un selector
simple de firma. La interfaz anterior lo comparte por `localStorage`, así que
también firma cuando se abre una vista legacy aparte.

El panel muestra la bitácora reciente con fecha, entidad, detalle y operario.
No es login ni reemplaza permisos: es trazabilidad operativa para responder
*quién cambió este precio* o *quién cargó este tiempo real* sin fricción.

### 💭 U.2 Login de verdad

Recién tiene sentido si pasa alguna de estas tres cosas:

1. El sistema se publica fuera de la red del taller (ahí es obligatorio, y
   antes hay que revisar toda la superficie de la API).
2. Entra alguien que no debe ver precios de costo ni márgenes — un pasante, un
   cliente mirando el avance de su trabajo.
3. Hace falta responder legalmente por quién aprobó un presupuesto.

Mientras sean Santiago y un operario en la misma máquina, no.

**Actualización 2026-12:** lo que sí se hizo es una **clave del taller** para
todo lo que no viene de la propia PC (`src/server/acceso.js`): la LAN no queda
abierta, pero sigue sin haber usuarios. El operario de la barra superior es
una firma para la bitácora, no una identidad.

---

## Fase 5 — Producción y taller

Lo que sigue apunta al otro lado del negocio: hoy el sistema cotiza muy bien y
acompaña poco al que está parado frente a la máquina.

### ✅ 5.1 Micro-uniones y orden de corte seguro

Dos problemas de producción que hoy no se modelan y se pagan en chapa:

- Las piezas chicas **se caen entre los travesaños** de la mesa y se pierden o
  se rayan. La solución estándar son micro-uniones: dejar 0,3-0,5 mm sin
  cortar en dos o tres puntos del contorno.
- Una pieza que se suelta antes de tiempo **se levanta y golpea el cabezal**.
  Eso es una boquilla rota y, si hay mala suerte, la lente.

✅ **Micro-uniones hechas.** El ítem tiene modo automático / forzado / apagado.
En automático sólo actúa sobre piezas chicas o livianas; el DXF de producción
sale con los cortes interrumpidos y el presupuesto suma el repaso manual. No se
descuenta el milímetro sin cortar del tiempo de láser: es despreciable y es más
conservador cobrarlo como si se cortara.

Hecho el 2026-08-14. El DXF ya sale con orden de corte seguro: primero
interiores, después exteriores, y las piezas contenidas dentro de agujeros se
cortan antes de abrir el agujero que las rodea. En empates se prioriza de
arriba hacia abajo para reducir pasadas del cabezal sobre chapa ya liberada.

Esto vive en `src/core/dxf-write.js`, así aplica tanto al DXF de pieza como al
DXF de nesting y a cualquier desarrollo futuro que use el escritor común.

### ✅ 5.2 Etiquetas de pieza para el taller

Hecho el 2026-08-14. El cotizador genera un PDF de etiquetas de 90 × 55 mm,
una por ítem, con OT, cliente, material, espesor, cantidad, medida, entrega,
código de control y URL preparada para la ficha de la orden. Se guardan en
`salidas/etiquetas` además de descargarse.

El código visual de control sirve para no mezclar paquetes en el taller aunque
la etiqueta se imprima chica o se manche. Cuando Producción tenga ficha
individual navegable, se puede cambiar ese bloque por QR estándar sin tocar los
datos de la etiqueta.

### ✅ 5.3 Carga de la máquina y fecha de entrega realista

Hecho el 2026-08-14. `src/core/agenda.js` suma la carga pendiente de las órdenes
abiertas, calcula la capacidad diaria desde `estructura.horasPorDia ×
ocupacionProductiva`, saltea fines de semana y marca qué fecha es prometible
para cada OT. Las órdenes urgentes entran primero y una OT queda en riesgo si la
fecha comprometida no entra en la cola real.

El panel muestra horas comprometidas, capacidad real y fecha libre. Producción
agrega una banda de carga y cada tarjeta muestra fecha prometible y horas
restantes. Ya no se promete "7 días" por costumbre: se ve la cola.

### ✅ 5.4 Aviso de consumibles por horas de arco

Hecho el 2026-08-14. El panel cruza las órdenes terminadas con la vida útil de
`consumibles.js` y muestra estado preventivo por horas medidas: boquilla, lente
protectora, cerámica, filtros, lente de enfoque y varios. Marca vencido desde
100 % de vida y por vencer desde 80 %.

Si todavía no se cargó la fecha del último cambio, usa todo el historial medido
y lo dice explícitamente. El panel ahora permite marcar el cambio realizado
hoy por consumible; la fecha queda en `produccion.consumiblesUltimoCambio` y
las horas se recalculan desde ese hito, sin alterar el historial de órdenes.


---

## Fase 6 — Planta conectada y MES visual

Lineamiento completo: [`docs/LINEAMIENTOS_PRODUCTO.md`](docs/LINEAMIENTOS_PRODUCTO.md).
La referencia funcional combina Oseon, Lantek MES, SigmaNEST Shop Floor,
Paperless Parts y ProShop; no se copia una interfaz ni se ata KORT a una marca.

### ✅ 6.1 Pasarela de telemetría y máquina en vivo

Hecho el 2026-08-22. `src/core/telemetria.js` define el contrato versionado
`kort.telemetria.v1`; SQLite conserva 180 días de muestras y la vista React
`Máquina en vivo` actualiza estado, programa, OT, avance, potencia, velocidad,
gas, alarmas y tiempo por estado cada tres segundos.

La ingestión es local o autenticada con `KORT_MACHINE_TOKEN`, y es estrictamente
de sólo lectura. El simulador (`npm run simular-maquina`) valida el recorrido
completo sin conectarse al CNC. No se informa OEE hasta disponer de ciclo ideal
y calidad real: disponibilidad sola no se presenta con un nombre más grande.

**Para conectar el equipo real falta relevar:** fabricante y modelo del CNC,
versión de software, IP/red industrial, y disponibilidad/licencia de OPC UA,
MTConnect o API oficial. El adaptador será una pieza reemplazable.

### ✅ 6.2 Puesto de taller y clasificación visual

Convertir Producción a React con una ficha de OT por operación. Para corte:
nesting coloreado por OT/cliente, piezas pendientes/retiradas/rechazadas,
reposición automática del rechazo, selección de chapa real y alta del retazo.
Para plegado: herramienta, secuencia, primera pieza y avance por lote.

**Aceptación:** una persona puede terminar y clasificar un nesting desde una
tablet sin papel ni entrar a pantallas comerciales.

Avance del 2026-08-22: Producción ya es React y tiene ficha persistente de OT,
nesting táctil por chapa, clasificación pendiente/retirada/rechazada, cola de
reposición derivada del rechazo y avance de plegado con confirmación de
herramienta y primera pieza. El presupuesto guarda un `planProduccion`
inmutable y la OT lo hereda: nunca se recalcula en planta con parámetros que
cambiaron después de vender.

Cerrado el 2026-08-22: cada chapa del programa se confirma por origen, medida,
lote y ubicación. La franja rectangular intacta vuelve al Stock en la misma
transacción, con vínculo a OT/programa/chapa; el esqueleto irregular no se
ofrece como material porque no garantiza encastre. Repetir la misma operación
no duplica stock y una confirmación distinta se rechaza en vez de pisarla.

El plegado muestra además la secuencia vendida por pasos, sentido, ángulo y
ala, y mantiene herramienta, aprobación de primera pieza y avance del lote. El
tiempo real se pide al cerrar y alimenta la calibración existente.

### 📋 6.3 Adaptador del láser KORT

Implementar OPC UA Machine Tools/Laser Systems como primera opción y API del
fabricante como alternativa. Mapear estados y alarmas con archivos capturados
del equipo, probar reconexión y reloj, y desplegar el puente en la PC del taller.
No enviar programas en esta fase.

### ✅ 6.4 Calidad y retrabajo

La pantalla de Producción ya tiene un plan dimensional por ítem: nominal,
tolerancia superior/inferior y unidad salen del plano; cada medición calcula
sus límites, desviación y conformidad. Un lote sólo se libera cuando la última
medición de todas las características requeridas está dentro de tolerancia.

Los rechazos del nesting exigen causa y acción, y se guardan atómicamente con
la no conformidad: OT, programa, chapa, posición e ítem no se pueden separar
por una caída de red. Las acciones de recorte alimentan la reposición mientras
la NC está abierta; el cierre conserva el historial y la resolución.

La evidencia fotográfica JPG/PNG/WebP se guarda en la carpeta de salida de la
OT y la NC conserva sólo la ruta: no se infla SQLite con imágenes base64. El
servidor y la interfaz limitan cada archivo a 8 MB.

### 📋 6.5 Mantenimiento conectado

Unificar consumibles por horas de arco con alarmas, incidentes, preventivos,
repuestos y tiempo detenido. La predicción sólo se habilita cuando exista
historial suficiente; antes son reglas transparentes por horas/ciclos.

---

## Fase 7 — Ingeniería, PDM e IA supervisada

### 📋 7.1 Bandeja de pedidos y revisión de requisitos

Ingreso de RFQ con todos sus adjuntos, revisiones y conversación. Extracción
asistida de material, espesor, cantidad, tolerancias, acabados y fechas, siempre
con fuente/página, confianza y confirmación humana.

### 📋 7.2 Revisiones, BOM y conjuntos

Una pieza no es un archivo: tiene versión aprobada, adjuntos, sustituciones y
uso en conjuntos. Incorporar BOM multinivel y alerta si una OT usa una revisión
vieja.

### 📋 7.3 Evaluación de IA propia

Armar un set anonimizado de planos reales con respuesta esperada. Medir por
campo, guardar correcciones y bloquear modelos que empeoren. La IA sugiere;
los validadores determinísticos deciden si una geometría es cotizable/cortable.

---

## Fase 8 — ERP metalúrgico completo

- 📋 Seguimiento de presupuestos, tareas y reajuste por vigencia.
- 📋 Compras, recepción, proveedores, lotes y costo puesto en La Rioja.
- 📋 Remitos, embalaje y enlace con facturación ARCA cuando se justifique.
- 🟡 Costeo real por OT: material (chapas confirmadas), máquina, plegado, repaso y externos, con desvío de consumo y de precio separados. Falta: tiempo de corte desde la telemetría y un reporte de cartera de "trabajos que perdieron plata".
- 📋 QMS, mantenimiento, calibraciones y trazabilidad documental.
- 📋 Roles/permisos cuando haya terminales de taller o acceso externo.

---

## Migración de la interfaz

✅ **Terminada.** Todas las vistas están en React + Vite + Tailwind + Radix,
con Recharts, Konva y react-three-fiber. `web/` y la excepción de CSP de
`/legacy` ya se borraron. `src/core/` no se tocó en la migración: sigue siendo
ESM sin dependencias.

Queda un resto: el prefijo `--k-` de las variables CSS existía sólo para
convivir con la interfaz vieja y ya se puede simplificar.

---

## Deuda técnica

| | Qué | Riesgo |
|---|---|---|
| ✅ | ~~`cotizador.js` tiene 1.100 líneas y hace demasiado~~ | Partido en `app/src/vistas/cotizador/` |
| ✅ | ~~No hay tests de la interfaz, sólo del núcleo~~ | `tests/e2e.js` corre los flujos críticos en Chromium (no en jsdom: el cotizador dibuja en canvas) y `tests/api.js` el servidor. El primer pase encontró tres bugs: importar un DXF rectangular dejaba la app en negro, restaurar un respaldo daba 500 y las listas no se refrescaban al guardar |
| 🟡 | Banco de casos reales | `tests/banco.js` está andando con 6 casos inventados. Faltan trabajos reales de KORT en `data/casos-reales/` para el criterio de cierre "20 trabajos con desvíos justificados" |
| 📋 | El bundle son ~2,3 MB (620 kB gzip) en 4 trozos | Bajo: se sirve desde localhost, no por red |
| ✅ | ~~Node 21.7 no es LTS y BLOQUEA el build~~ | Resuelto: la máquina está en **Node 24 LTS**. El build exige ≥ 22.12 porque Vite 8 va sobre rolldown; el núcleo y los tests corren en cualquier Node |
| 💭 | El nesting por skyline no mete piezas en "cuevas" | Bajo: da del lado seguro, nunca promete un encastre falso |

---

## Cómo se decide qué sigue

La pregunta para cualquier función nueva es **¿cuánta plata mueve por mes?**

- Cotizar más rápido: ahorra tiempo tuyo, que es real pero acotado.
- Cotizar más preciso: evita trabajos a pérdida, que es lo que funde talleres.
- Ahorrar material: el material es el 60-90 % del costo. **Acá está la plata.**
- Ahorrar tiempo de máquina: importa cuando la máquina es el cuello de botella;
  hoy, con la ocupación en 60 %, no lo es.

Por eso el orden: primero que el nesting diga la verdad (1.1), después que
aprenda de la producción (2.1), después el retazo (2.2). Lo vistoso —STEP,
código G, app móvil— va último a propósito.
