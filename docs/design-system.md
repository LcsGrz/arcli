[← Volver a la documentación](README.md)

# Design system de la terminal

Reglas para la salida humana de `arcli`: qué panel, color, símbolo y formato usar. Son para quien agrega o cambia una pantalla. La salida humana no es contrato y puede cambiar; el contrato es `--json`, que estas reglas no tocan.

El código vive en `src/ui`: tokens en [`theme/theme.ts`](../src/ui/theme/theme.ts), piezas básicas en `primitives/` y paneles en `components/`. Fuera de `src/ui`, importá desde los barrels. Para ver todo sin llamar a ARCA: `yarn dev storybook`.

## Principios

1. **Primero el dato.** Lo que no aporta no se muestra: una fila en cero que nadie cargó, un contador vacío, una etiqueta que repite el título.
2. **Se lee sin color.** El color refuerza, nunca es el único aviso. Con `NO_COLOR`, `TERM=dumb`, redirigida o en ASCII, la salida tiene que decir lo mismo.
3. **Un dato, un formato.** El mismo CUIT o importe se ve igual en todos los comandos.
4. **Funciona en cualquier terminal.** De 40 a 140 columnas, fondo claro u oscuro, Unicode o ASCII.

## Color

Solo tokens de `UI_THEME.colors`, cada uno con un significado. No se usan como adorno ni para distinguir cosas que no tienen ese significado. Fuera de `src/ui`, el lint no deja importar `boxen` ni `styleText`: se usan `colorize`, `bold` y los paneles.

| Token        | Significa                                             |
| ------------ | ----------------------------------------------------- |
| `success`    | Salió bien: aprobado, chequeo correcto                |
| `danger`     | Error o rechazo                                       |
| `warning`    | Requiere atención: observaciones, avisos, sugerencias |
| `info`       | Títulos de sección y barra de comandos                |
| `muted`      | Secundario: etiquetas de config, datos sin cargar     |
| `subtle`     | Títulos de datos crudos: se ven, sin competir         |
| `neutral`    | Color por defecto de la terminal                      |
| `highlight`  | Invita a una acción, como actualizar ARCLI            |
| `testing`    | El entorno de testing                                 |
| `production` | El entorno de producción                              |
| `logo`       | El celeste de la bandera, solo en el logo             |
| `mark`       | Fondo de la fila resaltada, como tu categoría         |
| `code`       | Un comando u opción dentro de un texto                |
| `debug`      | Solo storybook                                        |

**Comandos en un texto.** Un comando, una opción o un argumento va entre backticks en el texto (ver [Textos](#textos)). `codeSpans` pinta con `code` y sin los backticks solo lo que es claramente de ARCLI: `arcli` o lo que empieza con `arcli `, una opción con o sin valor (`--monto`, `--monto 1000`, `-m 300`, `-V`; el atajo de una letra en minúscula, así `-N` no es opción), una clave pública de config de `configPublicKeySchema` (`puntoVenta`, `json`; las registra la app al arrancar, porque la UI no conoce el dominio) y una variable de entorno de `DOCUMENTED_ENV_VARS` (`NO_COLOR`, `ARCLI_ASCII=1`). Lo demás entre backticks (un valor como `ultima` o `true`, un nombre, un domicilio o un mensaje de ARCA con backticks) queda igual, con sus backticks. Si un par no es de ARCLI, su segundo backtick puede abrir el siguiente, así el backtick suelto de un dato no se come el que abre un comando. Va sobre el texto ya pintado: al terminar el comando vuelve todo lo de alrededor (color, negrita), aunque el comando traiga sus estilos, y en un texto `muted` el comando no queda atenuado. Se pinta en el contenido de los paneles `note`, `attention`, `tip`, `error`, `checklist`, `warning`, `info`, `common` y `debug` (también con `noticePanel`), el subtítulo y el pie de cualquier panel, la leyenda de un listado, la descripción de la opción marcada en una lista del asistente y las descripciones de opciones, argumentos y subcomandos de `--ayuda`. No se pinta el contenido de `sheet`, `ticket`, `listing`, `data` ni `command`, salvo el resumen del resultado de un lote (`sheet`), que pinta sus líneas con `codeSpans` antes del panel por el comando para verificar lo emitido. Un texto que se parte se pinta antes de partirlo (`paintAndWrap`), para medir el ancho sin los backticks; sin nada que pintar, se parte y se pinta como siempre. Solo en una terminal con color: con `NO_COLOR`, `TERM=dumb`, `ARCLI_ASCII=1` o la salida redirigida (aunque `FORCE_COLOR` fuerce los colores), el texto sale igual que antes, byte por byte, y `--json` nunca cambia.

## Paneles

Se elige por lo que se muestra, no por cómo se ve. Cada rol tiene su función, que fija borde, ancho y color, y distingue el panel aunque no haya color. La factura y la de exportación se arman con los mismos paneles (`formatVoucherText`).

| Contenido                                                     | Función                              | Borde       | Color                         |
| ------------------------------------------------------------- | ------------------------------------ | ----------- | ----------------------------- |
| Comprobante: vista previa y resultado                         | `ticketPanel`                        | `ticket`    | Según estado                  |
| Errores del CLI                                               | `errorPanel`                         | `error`     | `danger`                      |
| Errores de ARCA, como lista                                   | `errorListPanel`                     | `error`     | `danger`                      |
| Observaciones y avisos                                        | `attentionPanel`                     | `attention` | `warning`                     |
| Sugerencias                                                   | `tipPanel`                           | `tip`       | `warning`                     |
| Fichas de consulta: config, padrón, FCE                       | `sheetPanel`                         | `sheet`     | Según estado                  |
| Resumen del resultado de un lote                              | `sheetPanel`                         | `sheet`     | Según estado                  |
| Revisión con veredicto al pie (`config revisar`, `--revisar`) | `checklistPanel`                     | `checklist` | Según veredicto               |
| Listados en tabla                                             | `listingPanel`                       | `listing`   | Sin color                     |
| Aviso de una o dos líneas                                     | `noticePanel`                        | `note`      | Según el aviso                |
| Banner de entorno o certificado por vencer                    | `testingBanner`, `certificateBanner` | `warning`   | `warning`; `danger` si venció |
| Aviso de pasar a producción                                   | `productionBanner`                   | `warning`   | `production`                  |
| Nueva versión                                                 | `renderUpdateNoticePanel`            | `info`      | `info`                        |
| JSON y respuesta bruta                                        | `dataPanel`                          | `data`      | `subtle`                      |
| Comando para copiar                                           | `renderPanel` con `command`          | `command`   | `info`                        |

- **Un comando va en `command`**, sin borde a la derecha: así se copia sin arrastrar caracteres.
- **Títulos** en mayúscula, los pone el panel. El pie lleva el estado o el veredicto.
- **Leyendas de un listado:** lo que explica la tabla (qué marca la fila resaltada, de dónde salen los datos, el comando que sigue) va en `legend` de `listingPanel`: afuera, debajo del borde y tras una línea en blanco, centrada, atenuada y una idea por línea; la que no entra se parte al ancho del panel con `visibleWidth`. Adentro del listado queda solo la tabla, sin divisor ni pie. Lo que ubica la tabla, como `1/2  sigue abajo: … ↓` o `columnas 1 a 3 de 5  →`, sí va adentro.
- **Fila resaltada:** la propia (tu categoría del monotributo) lleva `❯` (`>` en ASCII) y, con color, el fondo `mark` de punta a punta del contenido con `markRow`, que sin color no pinta ni rellena: la `❯` sola tiene que alcanzar. La leyenda lo dice una vez (`❯ tu categoría`), no al lado de la fila.
- **Mensajes de ARCA** como lista (`formatArcaMessages`), nunca JSON crudo. El JSON es para `--bruto`.

## Layout

- **Ancho:** los paneles miden 92 columnas y se achican con la terminal, con un mínimo de 24. El comprobante mide entre 68 y 80, según su contenido, y va centrado.
- **Filas etiqueta/valor:** con `renderKeyValueRows`, el valor en una columna alineada. La columna de etiquetas ocupa el 50% del panel en el comprobante y el 30% en el resto (`resolveKeyValueLabelWidth`), o lo que mida la etiqueta más larga. Si una fila no entra y su columna no deja lugar, todas las de esa columna ponen la etiqueta arriba y el valor debajo (`wrapPanelLines`). Una ficha con varias partes (`arcli datos`, `clientes ver`) va con `renderKeyValueSections`: el título de cada parte en `info` y sus filas corridas debajo, todas con el valor en la misma columna.
- **Palabras que no entran:** una que no entra en la columna del valor pero sí debajo (un nombre de archivo, una ruta) baja entera: esa fila pone la etiqueta arriba y el valor debajo. Si no entra en ninguna línea, se parte después de un guion, un punto o una barra (`comprobantes-2026-11-26-` y `120000.db`), no en cualquier letra.
- **Color al partir:** un valor con color que se parte cierra el color al final de cada línea y lo vuelve a abrir en la siguiente, así no pinta el borde ni el relleno.
- **Texto centrado** (leyendas, `noticePanel`): se parte en líneas parejas (`wrapBalancedText`), sin una palabra suelta en la última.
- **Ancho visible:** se mide con `visibleWidth` (columnas de la terminal, como boxen), nunca con `length`: un emoji o un carácter chino ocupan dos columnas y una `é` pegada desde macOS (NFD) ocupa una. Los cortes de una palabra larga caen entre grafemas, sin partir un emoji ni una letra de su acento.
- **Listas:** `• texto` o `1. texto`. Al partirse, la línea sigue alineada al texto.
- **Preguntas de texto del asistente:** lo que se puede escribir va como placeholder (`inputHelp` de `askTextStep`): en `muted` dentro del campo vacío y, sin color o con `ARCLI_ASCII`, entre paréntesis. No se muestra con un valor por defecto ni con algo escrito, y Enter no lo toma. `[esc] para volver` va en una línea `muted` debajo. Una aclaración de qué hace Enter vacío, como `(Enter para omitirlo)`, no es un placeholder: va en la pregunta (`hint`).
- **Paginador** (`pager`): para una lista que se ve de a uno. Arriba la posición en partes (`3 de 7 · 6 se emiten`), que baja a otra línea entre una parte y otra si no entra; debajo una marca por elemento, el actual con otra forma (y en `info`) para encontrarlo sin color. Va arriba de lo que se pagina, así no se mueve cuando eso cambia de alto, y centrado con espacios según `visibleWidth` (`align: 'left'` lo deja a la izquierda) en el `width` que le pasan: sobre un comprobante, `panelAreaWidth()`, el ancho de las cajas de ARCLI en el que va centrado el comprobante (el de la terminal si es menor), no el de una terminal ancha. Si las marcas no entran a lo ancho se ven las de alrededor del actual y, a cada costado con marcas afuera, cuántas quedan con su flecha (`← 12`, `25 →`, en `muted`), como lo que queda afuera a los costados en el resto de ARCLI. No sabe de qué es la lista: las marcas y el texto los pone quien lo usa, como la vista del lote. Ejemplos en `yarn dev storybook componentes`.
- **Barra de estado:** una línea; en una terminal angosta, una por lado. Nunca esconde el entorno. El estado de ARCA va en mayúscula y en su color; mientras se consulta, `COMPROBANDO ARCA` en `muted`, y si ya no se espera, `ARCA SIN VERIFICAR`.
- **Tablas que no entran a lo ancho:** se mide el lugar con `panelContentWidth` y, si las columnas no entran, cada fila se parte en líneas (como `arcli monotributo` en 40 columnas: el tope arriba y las cuotas abajo) en vez de dejar que la terminal la corte. Una tabla con muchas columnas se parte en bloques, con la columna que identifica la fila en cada uno: uno debajo del otro, con `1/2  sigue abajo: … ↓`, o de a uno con `←`/`→` en el modo interactivo. Ahí, un bloque que tampoco entra se ve por una ventana de columnas con la que identifica la fila fija: `←`/`→` la corren de a una, con la nueva pegada al lado hacia el que te moviste y completada hacia el otro con todas las que entran (puede crecer o achicarse), y abajo dice cuáles se ven (`←  columnas 2 a 4 de 5  →`). Si una columna no entra ni sola, o la ventana deja de entrar, el bloque va apilado y sin el indicador.
- **Tablas a todo el ancho:** la del monotributo y los bloques de `--completa` reparten el sobrante entre columnas en partes iguales si deja por lo menos 3 espacios entre cada una; si no, van con 2, y si tampoco entran, se parten como arriba. Las demás tablas, como las de `arcli parametros`, no se estiran: 2 espacios entre columnas.

## Símbolos

Se piden con `uiSymbol('check')`, nunca escritos a mano en un presenter. Cada uno tiene su respaldo para `ARCLI_ASCII=1`, que cambia bordes y símbolos pero no las tildes ni la `ñ`. Un símbolo nuevo se agrega en `UI_THEME.symbols`.

| Nombre                | Unicode | ASCII          | Para                                                             |
| --------------------- | ------- | -------------- | ---------------------------------------------------------------- |
| `check`               | `✓`     | `v`            | Chequeo correcto, botón que confirma                             |
| `cross`               | `✕`     | `x`            | Botón que deja como está                                         |
| `done`                | `✔`     | `v`            | Pregunta respondida                                              |
| `edit`                | `✎`     | `~`            | Botón que edita                                                  |
| `bullet`              | `•`     | `-`            | Listas                                                           |
| `separator`           | `·`     | `-`            | Datos en una línea                                               |
| `dash`                | `—`     | `-`            | Dato y su valor actual                                           |
| `ellipsis`            | `…`     | `...`          | Texto recortado                                                  |
| `arrow`               | `→`     | `->`           | Ruta en un menú                                                  |
| `back`                | `←`     | `<`            | Volver                                                           |
| `pointer`             | `❯`     | `>`            | Cursor en una lista                                              |
| `rule`                | `┈`     | `-`            | Regla de un listado                                              |
| `selected`            | `◉`     | `[x]`          | Opción seleccionada                                              |
| `unselected`          | `◯`     | `[ ]`          | Opción sin seleccionar                                           |
| `removeMark`          | `●`     | `[-]`          | Fila marcada para borrar                                         |
| `batchKept`           | `●`     | `*`            | Lote: se emite                                                   |
| `batchSkipped`        | `○`     | `-`            | Lote: sacado, no se emite; resultado: se sacó del lote (`muted`) |
| `batchCurrent`        | `◉`     | `[*]`          | Lote: el actual, se emite (en `info`)                            |
| `batchCurrentSkipped` | `◎`     | `[-]`          | Lote: el actual, sacado (en `info`)                              |
| `batchOk`             | `✓`     | `v`            | Resultado del lote: salió bien (`success`)                       |
| `batchWarning`        | `!`     | `!`            | Resultado del lote: con avisos (`warning`)                       |
| `batchProblem`        | `✕`     | `x`            | Resultado del lote: tuvo problemas (`danger`)                    |
| `batchPending`        | `◌`     | `o`            | Resultado del lote: quedó sin emitir (`muted`)                   |
| `keysMove`            | `↑↓`    | `arriba/abajo` | Ayuda de teclas                                                  |
| `keyEnter`            | `⏎`     | `enter`        | Ayuda de teclas                                                  |
| `keyBackspace`        | `⌫`     | `backspace`    | Ayuda de teclas                                                  |
| `moreAbove`           | `↑`     | `^`            | Opciones ocultas arriba                                          |
| `moreBelow`           | `↓`     | `v`            | Opciones ocultas abajo                                           |
| `moreLeft`            | `←`     | `<`            | Bloque a la izquierda; en el paginador, `← 12`                   |
| `moreRight`           | `→`     | `>`            | Bloque a la derecha; en el paginador, `25 →`                     |
| `squared`             | `²`     | `2`            | Metros cuadrados (`m²`)                                          |

**Estados del resultado de un lote.** Cada estado (salió bien, con avisos, con problemas, sin emitir, sacado) se dibuja con `batchOutcomeMark`: su ícono en su color, el mismo adelante de cada línea del resumen y en las marcas del paginador. Sin color, el ícono solo alcanza para distinguirlos. El actual del paginador va entre corchetes y en negrita (`[✓]`, `[!]`; `[v]`, `[!]` en ASCII), así sigue diciendo cómo salió. Un estado nuevo se suma en su mapa, no a mano en un presenter.

**Botones de acción.** Llevan ícono solo el botón que hace algo o termina el paso (emitir, guardar, eliminar, confirmar) y su "No" que deja todo como está. Un "Sí" o un "No" que abre otra pantalla, sigue con otra pregunta o responde un dato va sin ícono, como las opciones de un menú. El ícono va adelante del texto, en el mismo lugar que la flecha de `← Volver`, con `withIcon` (o `actionChoice` en una lista del asistente), nunca concatenado a mano. Sin color: el del texto.

| Botón                                                                  | Ícono   | Ejemplos                                                                                                        |
| ---------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| Hace algo o termina el paso, también lo que borra o reemplaza          | `✓`     | `Sí, emitir ahora`, `Sí, guardarlo`, `Confirmar`, `Listo`, `No, guardarlo así`, `Sí, eliminar`, `Sí, restaurar` |
| El "No" de esos botones, que deja todo como está                       | `✕`     | `No, dejar sin emitir`, `No, dejarlo`, `No, solo esta vez`, `No volver a preguntar`                             |
| Edita                                                                  | `✎`     | `No, editar datos`                                                                                              |
| Abre otra pantalla, sigue con otra pregunta, vuelve o responde un dato | ninguno | `Editar`, `Salir`, `Sí, agregar un cliente`, `No, volver`, `Sí, usar sus datos`, `Sí, es una nota de anulación` |

`confirm` pone `✓` en el "Sí" y `✕` en el "No". Si uno de los dos abre otra pantalla, sigue o vuelve, pasale `icons` (`null` es sin ícono), así nadie le pone `✕` a un "No, volver" sin querer: `{ icons: { no: null, yes: null } }` en "¿Usamos sus datos?", y `{ icons: { no: 'check', yes: null } }` en "¿Agregás más datos?", donde el que guarda es el "No".

La respuesta que queda escrita (`✔ ¿Emitimos? Sí, emitir ahora`) va sin el ícono: es el `short` de la opción.

**Teclas propias de una lista.** Una acción que no elige ni cierra la pregunta, como copiar el comando equivalente en "¿Emitimos?", va con una letra en minúscula (`ListSelectKey`, por la opción `keys` de `chooseOne`): la ayuda de teclas la muestra como las demás (`c copiar el comando`), y lo que devuelve queda en una línea debajo de las opciones hasta la próxima tecla, con `✓` y `success` si salió bien o en `warning` si no, con un texto que diga qué hacer. La letra no puede ser otra tecla de la misma lista; si la lista filtra al escribir, esa letra deja de filtrar, así que una pregunta con teclas propias va con `filter: false`.

## Formatos

Cada dato tiene su helper. Antes de escribir un formato, buscá si ya existe.

| Dato              | Se ve                          | Helper                              |
| ----------------- | ------------------------------ | ----------------------------------- |
| Pesos             | `$ 1.500`, `$ 1.500,50`        | `formatMoneyLabel`                  |
| Moneda extranjera | `1.500,50 USD`                 | `formatMoneyLabel`                  |
| Cotización        | `1.250,50`, hasta 6 decimales  | `formatExchangeRate`                |
| Porcentaje        | `21%`, `10,5%`                 | `resolveIvaRateLabel`               |
| CUIT o CUIL       | `20-33333333-4`                | `formatCuit`                        |
| DNI               | `12.345.678`                   | `formatNumericLabel`                |
| Comprobante       | `00001-00001234`               | `formatVoucherNumber`               |
| Fecha             | `20/03/2026`                   | `formatDateLabel`                   |
| Fecha y hora      | `01/12/2026 09:14` (Argentina) | `formatArgentineDateTime`           |
| Período (mes)     | `09/2013`                      | `formatArcaPeriodAsArgentinePeriod` |
| Entorno           | `producción`, `testing`        | `formatEnvironmentLabel`            |
| Tamaño de archivo | `830 B`, `56 KB`, `1,2 MB`     | `formatBytes`                       |

- **Centavos:** si hay, siempre dos (`12,50`, nunca `12,5`); si no hay, ninguno. El PDF queda aparte: su plantilla imprime siempre `$ 1.500,00`.
- **Punto de venta y número de comprobante:** sin separador de miles.

**Dato ausente:**

| Situación                                                     | Qué hacer                                         |
| ------------------------------------------------------------- | ------------------------------------------------- |
| Nadie lo cargó y queda en cero o vacío                        | No mostrar la fila                                |
| No hay dato y la fila no aporta (no aplica, ARCA no lo manda) | No mostrar la fila                                |
| La fila tiene que estar: es lo que se busca                   | Decir qué pasa: `sin CAE`, `ARCA no lo informa`   |
| Viene de una flag, la config o un default                     | Mostrarlo                                         |
| Falta en la config                                            | `sin configurar`                                  |
| Falta en la config y se usa un valor por defecto              | El valor con `(por defecto)`: `21% (por defecto)` |

En "Modificar configuración", las opciones para no guardar o borrar un dato dicen qué queda: con un valor por defecto, `Dejar el de por defecto (21%)` y `Volver al de por defecto (21%)` (y al elegirla, `Volvió al de por defecto (21%).`); sin uno, `Dejar sin configurar` y `Borrar (queda sin configurar)`.

Nunca `N/D`: no dice si falta, no aplica o falló. `renderKeyValueRows` no muestra una fila sin valor, así que una que tiene que estar lleva su texto. El `--json` no cambia: ahí el dato ausente es `null` o no está.

## Textos

- **Voseo y tildes:** `Revisá`, `Usá`, `¿Emitimos?`. Sí/no con tilde: `sí`.
- **Letra del comprobante en mayúscula:** `factura C`. Los atajos van en minúscula: `fc`.
- **ARCLI en mayúscula cuando se nombra el programa:** `Cerrar ARCLI`. En minúscula solo como comando, entre backticks: `` `arcli config revisar` ``.
- **Comandos, opciones y argumentos entre backticks:** `` `arcli config revisar` ``, `` `--monto` ``, no entre comillas. En una terminal con color se ven con el color `code` y sin los backticks ([Comandos en un texto](#color)).
- **El programa es ARCLI; el comando, `arcli`:** `ARCLI usa la versión…`, pero `` `arcli config` ``. Paquete, rutas, variables y `--json` no cambian.
- **Monto al pedir, importe al mostrar.** "Comprobante" donde también puede ser un recibo.
- **Un error dice qué pasó y qué hacer,** sin repetir: lo que va en la sugerencia no va en el mensaje.
- **Opción nueva en un menú:** `(nuevo)` al final del texto, en `highlight`, con `markIfNew`. La versión en que apareció va en `NEW_OPTION_SINCE` y la marca se apaga sola dos versiones menores después. Un submenú que se mira poco, como Configuración, la lleva mientras tenga alguna opción nueva adentro. La respuesta ("✔ pregunta respuesta") queda sin la marca.

## Salida

- **Resultados a stdout, errores y avisos a stderr.** Con `--json`, stdout queda solo para el JSON.
- **Siempre por `writeTerminal*`:** sanitizan el texto de afuera (observaciones de ARCA, datos del usuario). No uses `process.stdout.write` para contenido.
- **Preguntas que borran o reemplazan** (restaurar una copia, eliminar un cliente): arrancan en "No", así un Enter de más no toca nada. En un comando van con una sola línea en blanco debajo del panel que dice qué pasa (`confirmBelow`).
- **Para stderr se pasa una función:** `writeTerminalError(() => formatCliError(error))`. El color depende de si stderr es una terminal, y eso se decide mientras se arma el panel.

## Antes de sumar una pantalla

- [ ] Usa un panel por rol, tokens de color, `uiSymbol` y los helpers de formato.
- [ ] Se ve bien en `yarn dev storybook` y está agregada ahí.
- [ ] Se probó con 40 columnas, con `NO_COLOR` y con `ARCLI_ASCII=1`.
- [ ] Oculta lo que no aporta y `--json` sigue trayendo todo.
- [ ] Si le afecta a quien usa el CLI, está en `CHANGELOG.md`.

## Lo que todavía no se cumple

Estas reglas son el objetivo. Quedan excepciones conocidas:

- Los colores `production`, `testing` y `highlight` se leen mal sobre fondo claro, y el banner de testing usa `warning`.
- Al storybook le faltan los prompts, que son interactivos.
- Las secciones fijas de `--ayuda` (como "Errores frecuentes" de `arcli config --ayuda`) no pintan los comandos: se arman antes de saber adónde va la ayuda. Las descripciones de opciones, argumentos y subcomandos sí.
