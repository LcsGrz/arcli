[← Volver a la documentación](README.md)

# Design system de la terminal

Reglas para la salida humana de `arcli`: qué panel, color, símbolo y formato usar. Son para quien agrega o cambia una pantalla. La salida humana no es contrato y puede cambiar; el contrato es `--json`, que estas reglas no tocan.

El código vive en `src/ui`: tokens en [`theme/theme.ts`](../src/ui/theme/theme.ts), piezas básicas en `primitives/` y componentes en `components/` (ver [Componentes](#componentes)). Fuera de `src/ui`, importá desde los barrels. Para ver todo sin llamar a ARCA: `bun run dev storybook`.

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
| `info`       | Títulos de sección y paneles informativos             |
| `muted`      | Secundario: etiquetas de fichas, datos sin cargar     |
| `subtle`     | Títulos de datos crudos: se ven, sin competir         |
| `neutral`    | Color por defecto de la terminal                      |
| `highlight`  | Invita a una acción, como actualizar ARCLI            |
| `testing`    | El entorno de testing                                 |
| `production` | El entorno de producción                              |
| `logo`       | El celeste de la bandera, solo en el logo             |
| `mark`       | Fondo de la fila resaltada, como tu categoría         |
| `code`       | Un comando u opción, y la barra del que se copia      |
| `caption`    | El texto que presenta un comando para copiar          |
| `debug`      | Solo storybook                                        |

**Temas.** Los tokens son los mismos con cualquier tema (`tema` en la config): cambia su color, y se resuelve en un solo lugar, `themeColor` (`theme/active-theme.ts`). Sin tema (`arcli`) son los ANSI de `UI_THEME.colors`. Los demás salen de una paleta base16 (`src/lib/themes/themes.ts`) con `themeColors` (`theme/base16.ts`): texto en 4,5:1 o más contra `base00`, `mark` como fondo (`base02`) y `testing` y `production` distintos. Con 16 colores quedan los de la terminal (`code`, en magenta, y `caption`, atenuado, también sin tema), y el JSON no cambia. Nada de ARCLI se pinta al cargar un módulo: el color se pide al armar el texto, porque el tema puede cambiar.

**Tipos de archivo en el selector.** El selector de archivos usa `info` para las carpetas, `success` para los archivos del formato que lee y `muted` para los demás: son los mismos significados (título de sección, ok y secundario) aplicados a lo que se puede elegir, sin tokens nuevos; sin color se distinguen por la barra final de las carpetas.

**Comandos en un texto.** Un comando, una opción o un argumento va entre backticks en el texto (ver [Textos](#textos)). `codeSpans` pinta con `code` y sin los backticks solo lo que es claramente de ARCLI: `arcli` o lo que empieza con `arcli `, una opción con o sin valor (`--monto`, `--monto 1000`, `-m 300`, `-V`; el atajo de una letra en minúscula, así `-N` no es opción), una clave pública de config de `configPublicKeySchema` (`puntoVenta`, `json`; las registra la app al arrancar, porque la UI no conoce el dominio) y una variable de entorno de `DOCUMENTED_ENV_VARS` (`NO_COLOR`, `ARCLI_ASCII=1`). Lo demás entre backticks (un valor como `ultima` o `true`, un nombre, un domicilio o un mensaje de ARCA con backticks) queda igual, con sus backticks. Si un par no es de ARCLI, su segundo backtick puede abrir el siguiente, así el backtick suelto de un dato no se come el que abre un comando. Va sobre el texto ya pintado: al terminar el comando vuelve todo lo de alrededor (color, negrita), aunque el comando traiga sus estilos, y en un texto `muted` el comando no queda atenuado. Se pinta en el contenido de los paneles `note`, `attention`, `tip`, `error`, `checklist`, `warning`, `info`, `common` y `debug` (también con `noticePanel`), el subtítulo y el pie de cualquier panel, la leyenda de un listado, la descripción de la opción marcada en una lista del asistente y las descripciones de opciones, argumentos y subcomandos de `--ayuda`. No se pinta el contenido de `sheet`, `ticket`, `listing`, `data` ni `command`, salvo el resumen del resultado de un lote (`sheet`), que pinta sus líneas con `codeSpans` antes del panel por el comando para verificar lo emitido. Un texto que se parte se pinta antes de partirlo (`paintAndWrap`), para medir el ancho sin los backticks; sin nada que pintar, se parte y se pinta como siempre. Solo en una terminal con color: con `NO_COLOR`, `TERM=dumb`, `ARCLI_ASCII=1` o la salida redirigida (aunque `FORCE_COLOR` fuerce los colores), el texto sale igual que antes, byte por byte, y `--json` nunca cambia.

## Paneles

Se elige por lo que se muestra, no por cómo se ve. Cada rol tiene su función, que fija borde, ancho y color, y distingue el panel aunque no haya color. La factura y la de exportación se arman con los mismos paneles (`formatVoucherText`).

| Contenido                                                       | Función                              | Borde       | Color                         |
| --------------------------------------------------------------- | ------------------------------------ | ----------- | ----------------------------- |
| Comprobante: vista previa y resultado                           | `ticketPanel`                        | `ticket`    | Según estado                  |
| Errores del CLI                                                 | `errorPanel`                         | `error`     | `danger`                      |
| Errores de ARCA, como lista                                     | `errorListPanel`                     | `error`     | `danger`                      |
| Avisos que acompañan un resultado                               | `attentionNoticesPanel`              | `attention` | `warning`                     |
| Confirmaciones, observaciones y eventos de ARCA                 | `attentionPanel`                     | `attention` | `warning`                     |
| Sugerencias                                                     | `tipPanel`                           | `tip`       | `warning`                     |
| Fichas de consulta: config, padrón, FCE                         | `sheetPanel`                         | `sheet`     | Según estado                  |
| Resumen del resultado de un lote                                | `sheetPanel`                         | `sheet`     | Según estado                  |
| Revisión con veredicto al pie (`config revisar`, `--revisar`)   | `checklistPanel`                     | `checklist` | Según veredicto               |
| Listados en tabla                                               | `listingPanel`                       | `listing`   | Sin color                     |
| Aviso corto entre preguntas del asistente; resultado sin objeto | `noticePanel`                        | `note`      | Según el aviso                |
| Banner de entorno o certificado por vencer                      | `testingBanner`, `certificateBanner` | `warning`   | `warning`; `danger` si venció |
| Aviso de pasar a producción                                     | `productionBanner`                   | `warning`   | `production`                  |
| Nueva versión                                                   | `renderUpdateNoticePanel`            | `info`      | `info`                        |
| JSON y respuesta bruta                                          | `dataPanel`                          | `data`      | `subtle`                      |
| Comando para copiar                                             | `commandPanel`                       | `command`   | `code`, también el comando    |

- **Un comando va en `command`**, sin borde a la derecha: así se copia sin arrastrar caracteres.
- **Títulos** en mayúscula, los pone el panel. Si no entran en el borde, el panel saca los tramos del final separados por `·` (`ÚLTIMAS FACTURAS C · PV 4 · TESTING` queda `ÚLTIMAS FACTURAS C`) y, si tampoco, los recorta con `…`. El pie lleva el estado o el veredicto.
- **Leyendas de un listado:** lo que explica la tabla (qué marca la fila resaltada, de dónde salen los datos, el comando que sigue) va en `legend` de `listingPanel`: afuera, debajo del borde y tras una línea en blanco, centrada, atenuada y una idea por línea; la que no entra se parte al ancho del panel con `visibleWidth`. Adentro del listado queda solo la tabla, sin divisor ni pie. Lo que ubica la tabla, como `1/2  sigue abajo: … ↓` o `columnas 1 a 3 de 5  →`, sí va adentro.
- **Fila resaltada:** la propia (tu categoría del monotributo) lleva `❯` (`>` en ASCII) y, con color, el fondo `mark` de punta a punta del contenido con `markRow`, que sin color no pinta ni rellena: la `❯` sola tiene que alcanzar. La leyenda lo dice una vez (`❯ tu categoría`), no al lado de la fila.
- **Mensajes de ARCA** como lista (`formatArcaMessages`), nunca JSON crudo. El JSON es para `--bruto`.

## Un tipo, un componente

Cada tipo de dato se muestra con un solo componente, igual en el comando y en el asistente. Una pantalla nueva arranca por acá. Lo que el código todavía no cumple está en [Lo que todavía no se cumple](#lo-que-todavía-no-se-cumple).

| Tipo                                                    | Componente                                                                                                                                               | Tono                                          |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Aviso que acompaña un resultado                         | `attentionNoticesPanel`, con título de dónde viene (`Avisos`, `Padrón`, `Datos locales`): un párrafo por aviso                                           | `warning`                                     |
| Aviso corto entre preguntas del asistente               | `noticePanel`; con dos textos, una sola caja con un párrafo cada uno                                                                                     | `warning`; `info` si dice por qué no pregunta |
| Eventos de ARCA                                         | `attentionPanel('Eventos de ARCA')`, en el comprobante y en `constatar`                                                                                  | `warning`                                     |
| Error que corta o viene de ARCA                         | `errorPanel` por `formatCliError` o `formatAppError`; la lista de ARCA, `errorListPanel`                                                                 | `danger`                                      |
| Error de una línea que vuelve a la pregunta             | `noticePanel`, también si falló una consulta de apoyo y se sigue a mano (puntos de venta, tablas de WSFEX)                                               | `warning`                                     |
| Ficha: un objeto con sus datos                          | `sheetPanel`; el comprobante, `ticketPanel`. Lo elegido en el asistente (padrón, factura asociada), `noticePanel`                                        | Etiquetas `muted`; en `ticketPanel`, negrita  |
| Lista                                                   | Un comando, `listingPanel` con `formatTableRows`; el asistente, `pointerRow` con `scrollWindow`                                                          | Sin color                                     |
| Lista vacía                                             | `noticePanel`                                                                                                                                            | `muted`                                       |
| Confirmación de algo que borra o reemplaza              | `attentionPanel` titulado con la acción y la pregunta en "No" (`confirmBelow`; en el asistente, `confirmChange`, que con "No" avisa que no se hizo nada) | `warning`                                     |
| Resultado de algo con ficha (salvo las excepciones)     | Su `sheetPanel` con pie `GUARDADO`; en `config establecer`, `eliminar` y `agregar cuenta`, la config entera                                              | Pie en `success`                              |
| Resultado sin objeto (borrar, instalar, guardar el PDF) | `noticePanel`                                                                                                                                            | `success`                                     |
| Cancelado, no se hizo nada                              | `noticePanel`                                                                                                                                            | `muted`                                       |
| Comando para copiar                                     | `commandPanel`, con un solo aspecto: el texto arriba y el comando pegado debajo, sin línea en blanco ni negrita                                          | Texto `caption`; barra y comando, `code`      |
| Leyenda                                                 | `legend` de `listingPanel` o `withLegend`; en una lista del asistente, `legendLines`                                                                     | `muted`                                       |
| Fecha                                                   | `formatDateLabel` si viene de ARCA; `formatArgentineDate` si es un instante                                                                              | Sin color                                     |
| Dinero                                                  | `formatMoneyLabel`, con `$` en cada celda, también en las tablas de importes                                                                             | Sin color                                     |

- **El tono de la etiqueta lo pone el panel donde van las filas,** no el presenter: `renderKeyValueRows` las atenúa por defecto, las de una ficha, para que se lea primero el valor; con `panel: 'ticket'`, las del comprobante, las deja en negrita porque es un documento y la etiqueta ordena la lectura. El presenter solo dice en qué panel van, nunca el tono.
- **Una lista dentro de un aviso:** los mensajes de ARCA, numerados con `formatArcaMessages`; los avisos de ARCLI, con las viñetas de `attentionNoticesPanel`.

**Excepciones**, cada una con su motivo:

- **Monotributo:** su tabla es propia, a todo el ancho y partida en bloques (ver [Layout](#layout)), porque tiene más columnas que cualquier otra. Va en `listingPanel` y con `$` en cada importe; para que entre como tabla, `--completa` y "Ver todas las columnas" parten la cuota mensual en dos bloques, el desglose y el total.
- **`clientes` e `items`:** su lista se arma con `savedRecordLines`, con dos líneas por fila y sin encabezado, porque no es una tabla. Sigue en `listingPanel`.
- **PDF:** sigue su plantilla, no la terminal: imprime siempre `$ 1.500,00` y no usa paneles ni tonos.
- **Validaciones sin moneda:** un mensaje que compara importes sin conocer la moneda (la suma de las alícuotas contra lo gravado, el máximo de 13 enteros de ARCA, el importe de `constatar`) muestra el número solo, sin inventar un `$`.
- **Lo guardado en la config desde el asistente** (Modificar configuración, Configuración guiada, Cuentas bancarias, el CBU y el receptor que se guardan después del CAE): `noticePanel` en `success`, no la ficha con `GUARDADO`. Se vuelve a la lista (o, en Cuentas bancarias, a la ficha de la cuenta, que ya muestra el valor), y la config entera taparía la pantalla.
- **Menús del asistente:** los grupos de opciones llevan un título en negrita dentro de la lista, no `sectionHeading`: ordenan lo que se elige, no son una sección de la salida.

## Layout

- **Ancho:** los paneles miden 92 columnas y se achican con la terminal, con un mínimo de 24. El comprobante mide entre 68 y 80, según su contenido, y va centrado.
- **Filas etiqueta/valor:** con `renderKeyValueRows`, el valor en una columna alineada. Las filas del comprobante van con `panel: 'ticket'` (etiquetas en negrita); sin eso, son de una ficha (atenuadas): quien arma las filas no elige el tono. La columna de etiquetas ocupa el 50% del panel en el comprobante y el 30% en el resto (`resolveKeyValueLabelWidth`), o lo que mida la etiqueta más larga. Si una fila no entra y su columna no deja lugar, todas las de esa columna ponen la etiqueta arriba y el valor debajo (`wrapPanelLines`). Una ficha con varias partes (`arcli datos`, `clientes ver`) va con `renderKeyValueSections`: el título de cada parte en `info` y sus filas corridas debajo, todas con el valor en la misma columna.
- **Palabras que no entran:** una que no entra en la columna del valor pero sí debajo (un nombre de archivo, una ruta) baja entera: esa fila pone la etiqueta arriba y el valor debajo. Si no entra en ninguna línea, se parte después de un guion, un punto o una barra (`comprobantes-2026-11-26-` y `120000.db`), no en cualquier letra.
- **Color al partir:** un valor con color que se parte cierra el color al final de cada línea y lo vuelve a abrir en la siguiente, así no pinta el borde ni el relleno.
- **Texto centrado** (leyendas, `noticePanel`): se parte en líneas parejas (`wrapBalancedText`), sin una palabra suelta en la última.
- **Ancho visible:** se mide con `visibleWidth` (columnas de la terminal, como boxen), nunca con `length`: un emoji o un carácter chino ocupan dos columnas y una `é` pegada desde macOS (NFD) ocupa una. Los cortes de una palabra larga caen entre grafemas, sin partir un emoji ni una letra de su acento.
- **Listas:** `• texto` o `1. texto`. Al partirse, la línea sigue alineada al texto.
- **Preguntas de texto del asistente:** lo que se puede escribir va como placeholder (`inputHelp` de `askTextStep`): en `muted` dentro del campo vacío y, sin color o con `ARCLI_ASCII`, entre paréntesis. No se muestra con un valor por defecto ni con algo escrito, y Enter no lo toma. `[esc] para volver` va en una línea `muted` debajo. Una aclaración de qué hace Enter vacío, como `(Enter para omitirlo)`, no es un placeholder: va en la pregunta (`hint`). Una pregunta que se puede responder de otra forma (el monto total, que también se carga como ítems) ofrece esa salida con Tab (`tab` de `askTextStep`): la línea de ayuda la dice antes que Esc (`[tab] para cargar ítems (cantidad y precio) • [esc] para volver`) y, respondida, se lee lo que se eligió. Así no suma un paso a quien escribe.
- **Contraseñas:** `askSecretStep`, nunca `askTextStep`. Se ve un `*` por letra; al responder queda `escrita (no se muestra)` y, si no es válida, el campo se vacía. Lo escrito no va en ningún mensaje, tampoco en el error de validación.
- **Selector de archivos** (`pathInput`, `cli/interactive/path-input.ts`): el campo de una ruta, con las pistas de la carpeta escrita debajo, entre una línea en blanco arriba y otra abajo. Las carpetas van en `info` y negrita, con la barra al final (`Descargas/`), que las distingue también sin color; los archivos del formato que lee el campo, en `success`; los demás, `muted`. Las flechas `↑` `↓` marcan una pista con `pointerRow` (la lista se desplaza con `scrollWindow` y `scrollHint`; pasadas las puntas, no queda ninguna marcada), `Enter` entra a la carpeta marcada o elige el archivo, `Tab` completa y escribir suelta la marca. Sin pista marcada, `Enter` usa lo escrito. No para elegir entre opciones fijas: la lista de selección.
- **Paginador** (`pager`): para una lista que se ve de a uno. Una marca por elemento, el actual con otra forma (y en `info`) para encontrarlo sin color, y arriba, si hace falta, un texto (`6 se emiten`). No repite dónde se está (`3 de 7`): lo dice el título de lo que se pagina. Va arriba de lo que se pagina, así no se mueve cuando eso cambia de alto (en la vista del lote, si lo paginado no entra en la terminal, sale entero y el paginador se repite abajo), y centrado con espacios según `visibleWidth` (`align: 'left'` lo deja a la izquierda) en el `width` que le pasan: sobre un comprobante, `panelAreaWidth()`, el ancho de las cajas de ARCLI en el que va centrado el comprobante (el de la terminal si es menor), no el de una terminal ancha. Si las marcas no entran a lo ancho se ven las de alrededor del actual y, a cada costado con marcas afuera, cuántas quedan con su flecha (`← 12`, `25 →`, en `muted`), con `moreHint`, como lo que queda afuera en el resto de ARCLI. No sabe de qué es la lista: las marcas y el texto los pone quien lo usa, como la vista del lote. Ejemplos en `bun run dev storybook componentes`.
- **Barra de estado:** una línea; en una terminal angosta, una por lado. Nunca esconde el entorno. El estado de ARCA va en mayúscula y en su color; mientras se consulta, `COMPROBANDO ARCA` en `muted`, y si ya no se espera, `ARCA SIN VERIFICAR`. Con `note`, un aviso de una línea pegado debajo, alineado con el primer dato y en `warning` (las fechas del monotributo): ocupa una de las líneas en blanco de antes del menú, así Inicio no crece y entra en 80x24. Un aviso que no puede esperar o lleva un link va en su recuadro, como el del certificado.
- **Tablas que no entran a lo ancho:** se mide el lugar con `panelContentWidth` y, si las columnas no entran, cada fila se parte en líneas (como `arcli monotributo` en 40 columnas: el tope arriba y las cuotas abajo) en vez de dejar que la terminal la corte. Una tabla con muchas columnas se parte en bloques, con la columna que identifica la fila en cada uno: uno debajo del otro, con `1/2  sigue abajo: … ↓`, o de a uno con `←`/`→` en el modo interactivo. Ahí, un bloque que tampoco entra se ve por una ventana de columnas con la que identifica la fila fija: `←`/`→` la corren de a una, con la nueva pegada al lado hacia el que te moviste y completada hacia el otro con todas las que entran (puede crecer o achicarse), y abajo dice cuáles se ven (`←  columnas 2 a 4 de 5  →`). Si una columna no entra ni sola, o la ventana deja de entrar, el bloque va apilado y sin el indicador. Una fila del selector de comprobantes no se parte: el nombre del receptor se recorta con `…` y, si le quedaría muy poco lugar, primero sale el CAE y después la fecha; el número y el total quedan siempre (`alignCells`).
- **Tablas a todo el ancho:** la del monotributo y los bloques de `--completa` reparten el sobrante entre columnas en partes iguales si deja por lo menos 3 espacios entre cada una; si no, van con 2, y si tampoco entran, se parten como arriba. Las demás tablas, como las de `arcli parametros`, no se estiran: 2 espacios entre columnas.

## Componentes

Lo que exporta `src/ui/components` con valor en ejecución (funciones y constantes): los tipos e interfaces son la forma de sus parámetros y no se listan. Antes de armar algo de pantalla, buscalo acá: si hay uno para eso, se usa ese, y si le falta algo, se le suma a él en vez de armar otro. Uno nuevo entra en este catálogo en el mismo PR (`components-catalog.test.ts` falla si falta o si sobra, y `components-catalog-scenes.test.ts` si no se usa en la escena que nombra). La escena es la de `bun run dev storybook <escena>`.

**Avisos y banners**

- **`testingBanner`** (`testingBanner.ts`): el banner de que estás en testing. Usalo arriba de lo que emite o consulta ARCA en testing. No para otros avisos: `noticePanel`. Escena: `componentes`.
- **`certificateBanner`** (`certificateBanner.ts`): el certificado de producción por vencer o vencido, con la guía para renovarlo. Usalo cuando el chequeo del certificado da aviso. No para un error del certificado al emitir: es un error del CLI (`formatAppError`). Escena: `componentes`.
- **`productionBanner`** (`productionBanner.ts`): el aviso de pasar a producción, con el estado del certificado y la clave. Usalo en el paso a producción. No como banner del entorno en cada comando. Escena: `configuracion`.
- **`noticePanel`** (`noticePanel.ts`): un aviso de una o dos líneas, centrado y en el color del aviso. Usalo para el aviso corto entre preguntas del asistente (con dos textos, una sola caja con un párrafo cada uno), un resultado sin objeto (algo se guardó, no hay nada que hacer) o un error de una línea que vuelve a la pregunta. No para un aviso que acompaña un resultado (`attentionNoticesPanel`) ni para un error que corta (`errorPanel`). Escenas: `clientes`, `componentes`.

**Paneles por rol** (cuál va con cada contenido está en [Paneles](#paneles))

- **`ticketPanel`** (`rolePanels.ts`): el comprobante, en su vista previa y su resultado. Usalo solo para un comprobante (factura, nota, recibo, E). No para una ficha de consulta: `sheetPanel`. Escenas: `componentes`, `comprobantes`.
- **`sheetPanel`** (`rolePanels.ts`): una ficha de etiqueta y valor (config, padrón, FCE, resumen de un lote). Usalo para un objeto con sus datos. No para una tabla de varias filas: `listingPanel`. Escenas: `componentes`, `configuracion`.
- **`checklistPanel`** (`rolePanels.ts`): una revisión con el veredicto al pie, como `arcli config revisar`. Usalo cuando hay chequeos y un veredicto. Sin veredicto, `sheetPanel`. Escena: `configuracion`.
- **`listingPanel`** (`rolePanels.ts`): un listado en tabla, con la leyenda afuera del borde. Usalo para varias filas con las mismas columnas. No para una ficha: `sheetPanel`. Escenas: `consultas`, `clientes`, `datos`.
- **`withLegend`** (`rolePanels.ts`): la leyenda debajo de un panel ya armado, afuera del borde. Usalo cuando un panel que no es `listingPanel` explica de dónde salen sus datos. Con `listingPanel`, su opción `legend`. Escena: `datos`.
- **`legendLines`** (`legendLines.ts`): las líneas de una leyenda, atenuadas, partidas en líneas parejas y centradas en un ancho. Usalo para la leyenda de una lista del asistente (el selector de comprobantes), así corta y centra igual que la de un comando. Debajo de un panel, `withLegend` o la opción `legend` de `listingPanel`, que la usan. Escenas: `consultas`, `datos`.
- **`themeSwatch`** (`themeSwatch.ts`): la muestra de un tema, un cuadrado por color. Usalo al listar temas. Sin color va vacía. Escena: `colores`.
- **`commandPanel`** (`commandPanel.ts`): un comando para copiar con el texto que lo presenta arriba, sin borde a la derecha, como "Esto equivale a:" del asistente y cómo actualizar, con un solo aspecto: el texto en `caption` (un gris más claro que `muted` en fondos oscuros) y el comando pegado debajo, en `code` como los de un texto y la barra. No para un comando dentro de un texto: va entre backticks. Escenas: `bordes`, `componentes`.
- **`attentionPanel`** (`rolePanels.ts`): lo que hay que mirar pero no corta y no es un aviso de un resultado: una confirmación de algo que borra o reemplaza, las observaciones y los eventos de ARCA. Los avisos que acompañan un resultado van en `attentionNoticesPanel`; un error, en `errorPanel` o `errorListPanel`. Escenas: `componentes`, `clientes`.
- **`attentionNoticesPanel`** (`rolePanels.ts`): los avisos que acompañan un resultado, aunque sea uno, en un panel de atención con un título que dice de dónde vienen: un párrafo por aviso (un texto solo, o con su lista en viñetas). Usalo en vez de juntar párrafos o viñetas a mano en un `attentionPanel`, que queda para lo que no es un aviso: una confirmación o los eventos de ARCA. Escenas: `componentes`, `clientes`, `configuracion`.
- **`tipPanel`** (`rolePanels.ts`): sugerencias de qué revisar o probar. No para contar lo que pasó: `attentionPanel`. Escena: `componentes`.
- **`errorListPanel`** (`rolePanels.ts`): errores como lista, como los que devuelve ARCA. No para un error del CLI: `errorPanel`. Escena: `componentes`.
- **`errorPanel`** (`errorPanel.ts`): un error del CLI, con detalles y sugerencia. Para un error con código, pasá por `formatAppError` o `formatCliError`, que eligen el título y la sugerencia; directo, cuando el error tiene su propio título, como "PDF no generado" en `pdf.presenter.ts`. No para errores de ARCA: `errorListPanel`. Escena: `errores`.
- **`dataPanel`** (`rolePanels.ts`): JSON y respuesta bruta (`--bruto`). No para datos que se leen: `sheetPanel`. Escenas: `componentes`, `json`.

**Títulos y barras**

- **`sectionHeading`** (`sectionHeading.ts`): un título de sección de una línea, sin caja, como en `arcli ejemplos`. Usalo para agrupar contenido sin encerrarlo. No como título de un panel: lo pone el panel. Escenas: `bordes`, `clientes`.
- **`statusBar`** (`statusBar.ts`): la barra de estado (CUIT, punto de venta, entorno, estado de ARCA): una línea, o una por lado si la terminal es angosta; con `note`, un aviso corto debajo. Usalo arriba de una pantalla del asistente. No para datos de un comprobante: `sheetPanel` o `ticketPanel`. Escena: `bordes`.
- **`statusBarWidth`** (`statusBar.ts`): el ancho de la barra de estado. Usalo para alinear con la barra lo que va debajo, como las filas del selector de comprobantes. No para el ancho de un panel: `panelContentWidth`. No se ve solo; la barra, en `bordes`.

**Listas, tablas y lo que queda afuera**

- **`savedRecordLines`** (`savedRecordLines.ts`): las filas de una lista de guardados para reusar: alias, nombre y un dato a la derecha, y el detalle con el último uso debajo; lo que coincide con la búsqueda, en negrita. Usalo adentro de `listingPanel` para clientes e ítems. No para filas con las mismas columnas: `formatTableRows`. Escena: `clientes`.
- **`pointerRow`** (`pointerRow.ts`): una fila de lista con el cursor `❯` (`>` en ASCII) en la marcada. Usalo en cada lista del asistente que se dibuja a mano. No para la fila resaltada de una tabla: `markRow`. Escena: `componentes`.
- **`scrollWindow`** (`scrollWindow.ts`): qué filas se ven de una lista que no entra en la página, con la marcada en el medio. Usalo con `scrollHint` en una lista de varias filas a la vez. No para algo que se ve de a uno: `pager`. Escena: `componentes` (lo que queda afuera).
- **`withScrollHints`** (`scrollWindow.ts`): las filas de la página entre los avisos de arriba y abajo, que salen solo si la lista se desplaza. Es lo que usan las listas del asistente en vez de armar los dos `scrollHint` a mano. Escena: `componentes` (lo que queda afuera).
- **`scrollHint`** (`scrollWindow.ts`): la línea `↑ 3 más` o `↓ 12 más` arriba y abajo de una lista que se desplaza; en blanco si no queda nada de ese lado, así la lista no salta. No para lo que queda a un costado: `moreHint`. Escena: `componentes` (lo que queda afuera).
- **`moreHint`** (`moreHint.ts`): la flecha de lo que queda afuera en cualquier dirección, con la cantidad y un texto opcionales (`← 12`, `25 →`, `cuota mensual →`), sin color. Usalo cada vez que avisás que hay más de un lado: es el único que pide `moreAbove`, `moreBelow`, `moreLeft` y `moreRight`, y un test no deja pedirlos fuera de él. No para la ayuda de teclas: `keysMove` y `keysSide`. Escena: `componentes` (lo que queda afuera).
- **`pager`** (`pager.ts`): el paginador de algo que se ve de a uno: una marca por elemento y un texto opcional (ver [Layout](#layout)). Usalo cuando se recorre un elemento por vez, como la vista del lote. No para una lista de varias filas a la vez: `scrollWindow`. Escena: `componentes`.
- **`batchOutcomeMark`** (`batchOutcome.ts`): el ícono y el color de cada estado de un lote (salió bien, con avisos, con problemas, sin emitir, sacado). Usalo en el resumen del lote y, con `dot`, en las marcas del paginador. No para otros estados: `uiSymbol('check')` y los tonos. Escena: `componentes`.
- **`renderRowActionsList`** (`rowActionsList.ts`): una lista con una acción por fila (modificar, borrar), la fila de agregar y "Volver", como los ítems de un comprobante. La fila marcada para guardar (tecla G) suma `+ guardar` y se cuenta en el resumen. Usalo cuando cada fila se edita o se borra. Para elegir una opción, la lista del asistente con `pointerRow`. Escena: `componentes`.
- **`formatTableRows`** (`tableRows.ts`): filas en columnas alineadas con su encabezado, separadas por dos espacios, sin estirarse. Con `width` y `shrink`, la columna `shrink` (un nombre) se recorta con `…` para que la fila entre. El encabezado sale en negrita: no se lo pongas vos. Usalo en tablas cortas de texto (`arcli parametros`, `ultimos`, listas filtrables). No para una tabla a todo el ancho que se parte en bloques, como la del monotributo. Escena: `consultas`.
- **`alignCells`** (`tableRows.ts`): la función de filas de `formatTableRows` y de los selectores de comprobantes: columnas alineadas por `visibleWidth` (un carácter chino ocupa dos, una tilde NFD ninguna), con el separador que le pases y, con `width`, la columna `shrink` recortada con `…` y nada más ancho que `width`; con `stretch`, los separadores se agrandan hasta `width`. Usalo para filas en columnas sin encabezado, como las de un selector. Para una tabla con encabezado, `formatTableRows`. Escena: `componentes`.
- **`formatSalesPointRows`** (`salesPointRows.ts`): las filas de los puntos de venta de ARCA, con su tipo y si están bloqueados o de baja. Usalo en cualquier lista de puntos de venta, así el texto sale de un solo lugar. Escena: `componentes`.
- **`formatSalesPointsFailed`** (`salesPointRows.ts`): el aviso amarillo (`noticePanel` en `warning`) de que la lista de puntos de venta no se pudo traer, con qué hacer. Usalo antes de pedir el número a mano. Escena: `componentes`.

## Símbolos

Se piden con `uiSymbol('check')`, nunca escritos a mano en un presenter. Cada uno tiene su respaldo para `ARCLI_ASCII=1`, que cambia bordes y símbolos pero no las tildes ni la `ñ`. Un símbolo nuevo se agrega en `UI_THEME.symbols`, con su descripción en la escena `bun run dev storybook iconos`, que los muestra todos juntos con un ejemplo de cada uno (no compila sin ella).

| Nombre                | Unicode | ASCII          | Para                                                             |
| --------------------- | ------- | -------------- | ---------------------------------------------------------------- |
| `check`               | `✓`     | `v`            | Chequeo correcto, botón que confirma                             |
| `cross`               | `✕`     | `x`            | Botón que deja como está                                         |
| `done`                | `✔`     | `v`            | Pregunta respondida                                              |
| `edit`                | `✎`     | `~`            | Botón que edita                                                  |
| `add`                 | `+`     | `+`            | Botón o fila que suma algo                                       |
| `download`            | `↓`     | `\/`           | Botón que deja un archivo                                        |
| `retry`               | `↻`     | `@`            | Botón que vuelve a intentar                                      |
| `bullet`              | `•`     | `-`            | Listas y entre teclas en la ayuda (`keysHelpSeparator`)          |
| `separator`           | `·`     | `-`            | Datos en una línea                                               |
| `dash`                | `—`     | `-`            | Dato y su valor actual                                           |
| `ellipsis`            | `…`     | `...`          | Texto recortado                                                  |
| `arrow`               | `→`     | `->`           | Ruta en un menú, botón que lleva a otro lado                     |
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
| `keysSide`            | `←→`    | `<>`           | Ayuda de teclas                                                  |
| `keyEnter`            | `⏎`     | `enter`        | Ayuda de teclas                                                  |
| `keyBackspace`        | `⌫`     | `backspace`    | Ayuda de teclas                                                  |
| `keyCommand`          | `⌘`     | `Cmd+`         | Tecla Comando en una Mac, pegada a la otra (`⌘V`)                |
| `moreAbove`           | `↑`     | `^`            | Hay más arriba, solo con `moreHint`                              |
| `moreBelow`           | `↓`     | `v`            | Hay más abajo, solo con `moreHint`                               |
| `moreLeft`            | `←`     | `<`            | Hay más a la izquierda, solo con `moreHint`                      |
| `moreRight`           | `→`     | `>`            | Hay más a la derecha, solo con `moreHint`                        |
| `squared`             | `²`     | `2`            | Metros cuadrados (`m²`)                                          |

**Estados del resultado de un lote.** Cada estado (salió bien, con avisos, con problemas, sin emitir, sacado) se dibuja con `batchOutcomeMark`: su ícono en su color adelante de cada línea del resumen, también con color. En el paginador del resultado (`{ dot: true }`), con color, cada comprobante es un punto del color de cómo salió (`●` verde, amarillo o rojo; el actual, `◉` en negrita), y los íconos quedan en el resumen; sin emitir y sacado conservan su forma (`◌`, `○`). Sin color (`NO_COLOR`) o con `ARCLI_ASCII=1`, el paginador también va con los íconos, que se distinguen solos, y el actual entre corchetes y en negrita (`[✓]`, `[!]`; `[v]`, `[!]` en ASCII). Un estado nuevo se suma en su mapa, no a mano en un presenter.

**Botones de acción.** Todo botón lleva ícono: cada opción de un `confirm`, de un "Sí" o "No" en una lista y de una pregunta que decide cómo sigue ("¿Qué hacemos?"). Las opciones de un menú o de una lista de datos (un cliente, una moneda, un tipo de comprobante) no son botones y van sin ícono. El ícono va adelante del texto, en el mismo lugar que la flecha de `← Volver`, con `withIcon` (o `actionChoice` en una lista del asistente), nunca concatenado a mano. Sin color: el del texto.

| Botón                                                               | Ícono | Ejemplos                                                                                                                         |
| ------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------- |
| Confirma, termina el paso o sigue; también lo que borra o reemplaza | `✓`   | `Sí, emitir ahora`, `Sí, emitir y generar el PDF`, `Guardar`, `Confirmar`, `Listo`, `Emitir todos`, `No, seguir`, `Sí, eliminar` |
| El "No" que deja todo como está, vuelve o lo deja para después      | `✕`   | `No, dejar sin emitir`, `No, dejarlo`, `No, volver a la lista`, `No, volver`, `Después`, `Ahora no`, `No volver a preguntar`     |
| Edita, suma datos a lo que se está cargando o pide otro             | `✎`   | `No, editar datos`, `Modificar los ítems`, `Sí, agregar más datos`, `Sí, agregar otra alícuota`, `No, ingresar otro monto`       |
| Lleva a otro lado: otra pantalla, el correo, WhatsApp o solo ver    | `→`   | `Mandar por email`, `Mandar por WhatsApp`, `Abrir un borrador en tu correo`, `Emitir una factura a este CUIT`, `Ver el cliente`  |
| Deja un archivo                                                     | `↓`   | `Generar el PDF`, `Exportar`                                                                                                     |
| Suma algo: a tus datos guardados o a la lista                       | `+`   | `Importar de ARCA`, `Traer de ARCA los que faltan`, `Guardarlo como cliente`, `Agregar ítem`, `Cargar más…`                      |
| Vuelve a intentar lo que falló, como una consulta a ARCA            | `↻`   | `Volver a consultar`                                                                                                             |
| Vuelve a la pantalla anterior, al pie de una lista                  | `←`   | `Volver`, `Volver al menú`                                                                                                       |

`confirm` pone `✓` en el "Sí" y `✕` en el "No". Si un lado lleva otro ícono, pasale `icons`, que cambia el ícono pero no lo saca: `{ icons: { no: 'check', yes: 'edit' } }` en "¿Agregás más datos?", donde el que guarda es el "No". Una lista con botones los arma con `actionChoice`, y el test `button-icons.test.ts` frena un botón sin ícono.

La respuesta que queda escrita (`✔ ¿Emitimos? Sí, emitir ahora`) va sin el ícono: es el `short` de la opción.

**Teclas propias de una lista.** Una acción que no elige ni cierra la pregunta, como copiar el comando equivalente en "¿Emitimos?", va con una letra en minúscula (`ListSelectKey`, por la opción `keys` de `chooseOne`): la ayuda de teclas la muestra como las demás (`c copiar el comando`), y lo que devuelve queda en una línea debajo de las opciones hasta la próxima tecla, con `✓` y `success` si salió bien o en `warning` si no, con un texto que diga qué hacer. La letra no puede ser otra tecla de la misma lista; si la lista filtra al escribir, esa letra deja de filtrar, así que una lista con teclas propias no filtra (sin `filter: true`).

**Listas que se filtran.** Escribir filtra solo en las listas de datos: clientes, monedas, comprobantes (los tipos para emitir, repetir, cargar o anotar, y los emitidos de "+ Cargar más…"), cuentas bancarias, copias de los datos locales y tipos de ARCA (condiciones frente al IVA, alícuotas, incoterms, idiomas, tablas de ARCA, categorías del monotributo). Solo ahí la ayuda de teclas dice `escribí para filtrar`. Un menú de acciones ("¿Qué querés hacer?", "¿Qué hacemos con …?") y una pregunta con botones (Sí o No, "¿Total o parcial?", "¿Qué estás facturando?") no filtran nunca, aunque sean largos: escribir no hace nada. En `chooseOne` y `chooseStep` el default es no filtrar; una lista de datos lo pide con `filter: true`. `chooseFromFilterList` y `chooseOrTypeStep` son siempre de datos y filtran siempre.

## Formatos

Cada dato tiene su helper. Antes de escribir un formato, buscá si ya existe.

| Dato                                | Se ve                          | Helper                              |
| ----------------------------------- | ------------------------------ | ----------------------------------- |
| Pesos                               | `$ 1.500`, `$ 1.500,50`        | `formatMoneyLabel`                  |
| Moneda extranjera                   | `1.500,50 USD`                 | `formatMoneyLabel`                  |
| Cotización                          | `1.250,50`, hasta 6 decimales  | `formatExchangeRate`                |
| Porcentaje                          | `21%`, `10,5%`                 | `formatArgentinePercentage`         |
| CUIT o CUIL                         | `20-33333333-4`                | `formatCuit`                        |
| DNI                                 | `12.345.678`                   | `formatDocumentNumber`              |
| Pasaporte                           | `123456`                       | `formatDocumentNumber`              |
| Comprobante                         | `00001-00001234`               | `formatVoucherNumber`               |
| Fecha                               | `20/03/2026`                   | `formatDateLabel`                   |
| Fecha de un instante o `AAAA-MM-DD` | `28/11/2026` (Argentina)       | `formatArgentineDate`               |
| Fecha y hora                        | `01/12/2026 09:14` (Argentina) | `formatArgentineDateTime`           |
| Período (mes)                       | `09/2013`                      | `formatArcaPeriodAsArgentinePeriod` |
| Entorno                             | `producción`, `testing`        | `formatEnvironmentLabel`            |
| Tamaño de archivo                   | `830 B`, `56 KB`, `1,2 MB`     | `formatBytes`                       |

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

- **Las preguntas de texto, número, ruta o fecha terminan en `:`** (`CUIT del emisor:`), salvo las que preguntan (`¿Desde qué fecha?`). No se escriben: se pasa solo el texto y los pone `textQuestion` (`src/cli/interactive/text-question.ts`), que usan `askText`, `askTextStep`, `askSecretStep`, `askPathStep` y `chooseOrTypeStep`; la aclaración que se ve solo mientras se responde va como `hint`. El test `text-questions.test.ts` frena un `:` escrito a mano.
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
- **Preguntas que borran o reemplazan** (restaurar una copia, eliminar un cliente, reemplazar un certificado o un libro IVA): arrancan en "No", así un Enter de más no toca nada. Van con una sola línea en blanco debajo del panel que dice qué pasa (`confirmBelow`; en el asistente, `confirmChange`, que con "No" o Esc avisa que no se hizo nada).
- **Para stderr se pasa una función:** `writeTerminalError(() => formatCliError(error))`. El color depende de si stderr es una terminal, y eso se decide mientras se arma el panel.

## Antes de sumar una pantalla

- [ ] Buscaste en [Componentes](#componentes) y usa el que corresponde; si hizo falta uno nuevo, está en el catálogo.
- [ ] Usa un panel por rol, tokens de color, `uiSymbol` y los helpers de formato.
- [ ] Se ve bien en `bun run dev storybook` y está agregada ahí.
- [ ] Se probó con 40 columnas, con `NO_COLOR` y con `ARCLI_ASCII=1`.
- [ ] Oculta lo que no aporta y `--json` sigue trayendo todo.
- [ ] Si le afecta a quien usa el CLI, está en `CHANGELOG.md`.

## Lo que todavía no se cumple

Estas reglas son el objetivo. Quedan excepciones conocidas:

- Los colores `production`, `testing` y `highlight` se leen mal sobre fondo claro, y el banner de testing usa `warning`.
- Al storybook le faltan los prompts, que son interactivos.
- Las secciones fijas de `--ayuda` (como "Errores frecuentes" de `arcli config --ayuda`) no pintan los comandos: se arman antes de saber adónde va la ayuda. Las descripciones de opciones, argumentos y subcomandos sí.
