[← Documentación](README.md)

# PDF de comprobantes

ARCLI puede generar el PDF de cada comprobante que emitís, con el QR de ARCA. Es el archivo que le mandás al cliente.

## Ejemplo: factura con PDF

### Cuándo usarlo

Cuando además de emitir querés el PDF con el QR de ARCA para mandarle al cliente.

### Requisitos

- datos del emisor en la config: `emisor.razonSocial`, `emisor.domicilio` y `emisor.inicioActividades`

### Comando

```bash
arcli fc -m 150000 --cs --cfinal --emitir --exportar-pdf \
  --descripcion "Servicios de septiembre" --condicion-venta contado --receptor-nombre "Cliente SA"
```

Si siempre querés el PDF, guardalo en la config y no hace falta el flag:

```bash
arcli config establecer pdf siempre
```

### Resultado esperado

- el comprobante emitido, con su CAE
- debajo, `PDF guardado en ~/arcli/comprobantes/20123456786/factura-c_0003-00000125.pdf` (una subcarpeta por CUIT; en testing, dentro de `testing/`)
- con `--json`, la clave `pdf` con la `ruta`

### Errores comunes

- faltan datos del emisor: en una terminal ARCLI los [pide antes de emitir](#si-faltan-los-datos-del-emisor); sin nadie que responda, el comprobante se emite igual, sin PDF (`PDF_ISSUER_INCOMPLETE`)
- pedir el PDF con `--previsualizar`: la vista previa no genera PDF, y ARCLI avisa que `--descripcion` y los demás datos del PDF no quedaron en ningún lado

Detalle completo en [PDF de comprobantes](pdf.md).

## Resumen

```bash
# Una sola vez: datos del emisor que ARCA no guarda
arcli config establecer emisor.razonSocial "Tu Nombre o Empresa"
arcli config establecer emisor.domicilio "Calle 123, Ciudad"
arcli config establecer emisor.inicioActividades 1/03/2020

# Emitir y generar el PDF
arcli fc -m 150000 --cs --cfinal --emitir --exportar-pdf --descripcion "Servicios de septiembre"
```

El archivo queda en `~/arcli/comprobantes/testing/20123456786/factura-c_0003-00000125.pdf` (en producción, sin la carpeta `testing/`).

## Con qué se dibuja

Con [`@arcli/pdf`](../packages/pdf/README.md), que viene con ARCLI: no hay que instalar nada y anda sin conexión. Se carga recién al generar un PDF, así que no demora los demás comandos.

- **Letras:** dibuja latín (con todas las tildes, también las del polaco o el checo), griego, cirílico y hebreo. Lo que la fuente no tiene, como chino, japonés, árabe o emojis, sale como un recuadro. El PDF se genera igual, y un aviso dice qué caracteres fueron y en qué dato; con `--json` va también en `avisos`. El comprobante emitido y su QR no cambian.
- **En la `E`, además:** ARCA cambia algunas letras que no guarda, y ese es otro aviso, del momento de emitir. El PDF recién emitido las lleva como las escribiste.

### Si tenías el plugin

Si en la computadora quedó el plugin de PDF de una versión anterior a la 2.9, no se usa. `arcli pdf` y `arcli config revisar` dicen cuánto ocupa, y se borra con:

```bash
arcli pdf desinstalar
```

Eso borra la carpeta `plugins/pdf/`, junto al archivo de configuración, con el navegador que haya descargado. No toca los PDF ni tu Chrome.

Lo que se usaba con el plugin se acepta hasta la 3.0.0, para no romper scripts:

- `arcli pdf instalar` no descarga nada: dice que ya no hace falta y sale con `0`.
- La clave `pdfNavegador` no cambia nada, y al guardarla sale un aviso. Si ya la tenías, `arcli pdf` y `arcli config revisar` lo dicen. Para sacarla: `arcli config eliminar pdfNavegador`. La variable `PUPPETEER_EXECUTABLE_PATH` tampoco se usa.
- Los errores `PDF_PLUGIN_MISSING` y `PDF_PLUGIN_INSTALL_ERROR` ya no salen.

## Cuándo se genera

Los flags ganan siempre:

- `--exportar-pdf` (alias `--pdf`): genera el PDF.
- `--sin-pdf`: no lo genera.

Sin flags, depende de si confirmás la emisión a mano.

### Si confirmás antes de emitir

Sin `--emitir` ni `--previsualizar` (y sin `emitir true` en la config), en una terminal ARCLI muestra la vista previa y pregunta "¿Emitimos la factura C en testing?" con tres opciones (en el asistente, cuatro: ver abajo), diga lo que diga la config `pdf`:

- **Sí, emitir ahora**: emite sin PDF.
- **Sí, emitir y generar el PDF**: emite y genera el PDF.
- **No, dejar sin emitir**.

Lo que elegís decide: después de emitir no se pregunta nada más del PDF. Con `pdf siempre` la opción marcada al empezar es **Sí, emitir y generar el PDF**; con `preguntar` o `nunca`, **Sí, emitir ahora**. Con `--exportar-pdf` o `--sin-pdf` el PDF ya está decidido y la pregunta solo ofrece **Sí, emitir ahora** y **No, dejar sin emitir**. Vale para todos los comprobantes y también en el [modo interactivo](modo-interactivo.md#pdf), donde todos los comprobantes, también la `E` y sus notas, suman una cuarta opción, **No, editar datos**, antes de **No, dejar sin emitir**.

### Si se emite sin confirmar

Con `--emitir`, con `emitir true` en la config, con `--json` o sin terminal, decide la config `pdf`:

| `pdf`                     | En una terminal            | Con `--json` o sin terminal |
| ------------------------- | -------------------------- | --------------------------- |
| `preguntar` (por defecto) | Pregunta después de emitir | No genera                   |
| `siempre`                 | Genera                     | Genera                      |
| `nunca`                   | No genera                  | No genera                   |

```bash
arcli config establecer pdf siempre
```

Nunca se genera un PDF de una vista previa (sin `--emitir`) ni de un comprobante rechazado, porque no tienen CAE. Un comprobante **observado** sí tiene CAE y sí lleva PDF.

En un lote (`--cargar` con un array) se genera un PDF por comprobante. La respuesta a "¿Emitimos?", o a la pregunta del PDF después de emitir, vale para todo el lote. Cada ítem del JSON puede traer `"pdf": true` o `"pdf": false`, que le gana a esa respuesta.

## Si faltan los datos del emisor

Si el comprobante va con PDF y faltan la razón social, el domicilio o el inicio de actividades, ARCLI los resuelve antes de emitir. La condición de IVA, Ingresos Brutos y el logo no son obligatorios y no se piden.

- **Cuando confirmás la emisión** (en una terminal, o en el asistente): pide solo los que faltan, con las mismas reglas que la config, y los guarda en ella sin preguntar. Con `--exportar-pdf`, `"pdf": true` o `pdf siempre` los pide antes de "¿Emitimos…?"; si el PDF lo elegís en esa pregunta, justo después, todavía sin emitir. Un lote los pide una sola vez.
- **Esc antes de "¿Emitimos…?"** sigue sin PDF: no guarda ninguno, "¿Emitimos…?" ya no ofrece el PDF (tampoco en un lote) y, si emitís, el resultado dice cómo generarlo después. Si volvés atrás y llegás otra vez a la pregunta, no los vuelve a pedir; en el comprobante o el archivo siguiente, sí.
- **Esc después de elegir "Sí, emitir y generar el PDF"** vuelve a "¿Emitimos…?" sin emitir ni guardar nada, con las mismas opciones. Si elegís otra vez con PDF, los vuelve a pedir. `Ctrl+C` corta sin emitir.
- **Sin nadie que confirme** (`--json`, sin terminal, `--emitir`, `emitir true` o `--previsualizar`) no pregunta: cada comprobante que lleva PDF lo dice en `avisos`, ya desde la vista previa, y al emitir `pdf.error` es `PDF_ISSUER_INCOMPLETE`. La excepción es `pdf preguntar` en una terminal: si después de emitir decís que sí al PDF, los pide ahí, y quedan también con lo guardado del comprobante.
- **[`arcli pdf generar`](#pdf-de-un-comprobante-ya-emitido)** en una terminal también los pide y los guarda; con Esc, `--json` o sin terminal da `PDF_ISSUER_INCOMPLETE`.

Si no se pueden guardar en la config, un aviso lo dice y valen hasta que cierres ARCLI, sin volver a pedirlos. `--revisar` no avisa que faltan: no genera nada.

## Si el PDF falla, el comprobante ya está emitido

El PDF se arma **después** de emitir. En texto, en todos los comprobantes, primero se ve el resultado con su CAE y después va el PDF: la pregunta y el archivo. Con `--json` la salida es un solo documento que incluye el PDF, así que sale recién cuando el PDF termina.

Con `Ctrl+C` (o `SIGTERM`) mientras se genera un PDF no se lo espera más: el resultado sale completo, con `PDF_GENERATION_ERROR` ("Se cortó antes de generar el PDF.") en cada PDF que faltaba, y el código de salida de siempre. En un lote, los que ya se generaron quedan. Otro `Ctrl+C` termina por la señal, después de escribir el resultado (si quien lee la salida no la lee, se espera hasta dos segundos y puede quedar cortada). En las preguntas del PDF, `Ctrl+C` es "No". Otra señal (`SIGTERM`, un `kill -INT`) con la pregunta de un lote abierta termina el proceso como siempre, pero antes dice en stderr lo emitido, con el comando para verificarlo, y el error si el lote se cortó. En el asistente, `Ctrl+C` mientras se genera también deja de generarlo, sin perder el CAE, y el asistente sigue hasta el menú. Si el proceso se termina de otra forma (la terminal que se cierra), el comprobante ya está emitido aunque no haya JSON: verificalo con `arcli ultimos` o `arcli consultar` antes de reintentar.

Si algo falla (quedaron sin completar los datos del emisor, no se puede escribir en la carpeta, el logo no es una imagen PNG o JPG), el comprobante igual queda emitido: se muestra con su CAE, seguido de un aviso con el error, cómo resolverlo y el comando para generar el PDF después. No lo vuelvas a emitir para obtener el PDF: quedaría duplicado en ARCA. Arreglá la causa y generalo con [`arcli pdf generar`](#pdf-de-un-comprobante-ya-emitido). El código de salida no cambia. En JSON, el error va en `pdf.error`.

## PDF de un comprobante ya emitido

Si no generaste el PDF al emitir, si falló o si lo perdiste, `arcli pdf generar` lo vuelve a hacer. No emite nada.

```bash
arcli pdf generar fc 125
```

Busca el comprobante como `arcli consultar`: en producción, primero lo guardado en esta computadora; en testing o con `--arca`, siempre en ARCA. Sirve para todos los comprobantes: A, B y C, también FCE, notas y recibos, y la `E` con sus notas ([más abajo](#la-e-y-sus-notas)).

- **Emitido con ARCLI en esta computadora:** los ítems o la descripción, el nombre y el domicilio del receptor y la condición de venta salen como quedaron guardados al emitir.
- **Emitido en otro sistema o en otra computadora:** ARCA no tiene esos datos. La condición de venta sale de la config; lo demás, de las opciones. ARCLI avisa cada dato que falta, y qué condición de venta tomó de la config, y genera el PDF igual. No consulta el padrón: con el CUIT y sin nombre, lo avisa. A un consumidor final sin identificar no le faltan el nombre ni el domicilio.
- **Tus datos de emisor:** salen como estaban al emitir si quedaron guardados con el comprobante, aunque después hayas cambiado la config; si no, los de la config de hoy. El logo es siempre el de hoy.

```bash
arcli pdf generar fb 14 --pv 3 --descripcion "Servicios de septiembre" \
  --receptor-nombre "Cliente SA" --receptor-domicilio "Calle 123" --condicion-venta contado
```

| Opción                              | Para qué                                                                                                             |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--descripcion <texto>`             | Detalle del comprobante. Si no está guardado, "Según detalle". Con un ítem, cambia su descripción; con más, es error |
| `--receptor-nombre <texto>`         | Nombre o razón social del receptor                                                                                   |
| `--receptor-domicilio <texto>`      | Domicilio del receptor                                                                                               |
| `--condicion-venta <tipo>` (`--cv`) | Condición de venta, salvo en la `E`. Si no se sabe con cuál se emitió, la de la config                               |
| `--pv`, `--arca`, `--json`, entorno | Como en [`arcli consultar`](cli-reference.md#consultar-comprobantes-emitidos)                                        |

Lo que pasás por opción gana y va solo a este PDF: lo guardado no cambia. El PDF se guarda en la misma carpeta y con el mismo nombre que al emitir, sin pisar el que ya esté. Si el PDF no se puede generar, el comando termina con error.

Si lo guardado en esta computadora no se puede leer (por ejemplo, porque la base está tomada por otro ARCLI), el PDF sale igual con lo de ARCA y la config, y un aviso lo dice.

Si lo emitió otro sistema con otros tributos (percepciones, por ejemplo) o con CAEA, no se genera: `PDF_GENERATION_ERROR` dice por qué. ARCLI no emite ninguno de los dos, y el PDF diría algo distinto de lo que ARCA autorizó.

En el modo interactivo está en [Mis comprobantes](modo-interactivo.md#mis-comprobantes), al ver el detalle.

### La E y sus notas

```bash
arcli pdf generar fe 12
```

El cliente, los ítems, la forma de pago y las observaciones van en el comprobante, así que salen de lo guardado o de ARCA sin que tengas que pasarlos.

- **Emitida con ARCLI en esta computadora:** el PDF dice lo mismo que al emitir, sin consultar a ARCA en producción. Una emitida con una versión anterior a la 2.9 se consulta una vez, para completar los nombres del país, la moneda y las unidades. Si ARCA no contesta, el PDF sale igual, con los códigos en lugar de esos nombres y un aviso; con `--arca` es un error.
- **Traída de ARCA:** ARCA cambia por `¿` las letras que no guarda (las que no son Latin-1, como `Ł` o `’`): `Łódź` vuelve como `¿ód¿`. Si un texto viene con `¿`, ARCLI avisa cuál es. El nombre y el domicilio del cliente se corrigen con `--receptor-nombre` y `--receptor-domicilio`, y la descripción, si hay un solo ítem, con `--descripcion`. Los demás textos no tienen opción. En Mis comprobantes, ARCLI pregunta esos mismos tres; si los dejás como están, avisa igual.
- **Si ARCA no contesta una de sus tablas:** el PDF sale con el código en lugar del nombre (`212` por el país), y un aviso lo dice. Volvé a generarlo más tarde.

`--condicion-venta` no va en la `E`, que lleva forma de pago: es un error. Los permisos de embarque y el idioma no se imprimen, igual que al emitir.

## Datos que ARCA no guarda

ARCA solo guarda números: no tiene el nombre del emisor, ni el del cliente, ni el detalle de lo que vendiste. Para el PDF hacen falta algunos datos más.

### Del emisor (config)

| Clave                      | Obligatoria | Nota                                                                                                                                 |
| -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `emisor.razonSocial`       | sí          | Nombre o razón social                                                                                                                |
| `emisor.domicilio`         | sí          | Domicilio comercial                                                                                                                  |
| `emisor.inicioActividades` | sí          | Fecha con año, por ejemplo `1/03/2020`                                                                                               |
| `emisor.iibb`              | no          | Número de Ingresos Brutos, o `Exento`. Si falta, sale "-"                                                                            |
| `emisor.condicionIva`      | no          | Por defecto sale de la letra: `A` y `B` → responsable inscripto, `C` → responsable monotributo                                       |
| `emisor.facturaA`          | no          | La factura A que emitís: decide [la leyenda junto a la letra](#leyenda-junto-a-la-letra-de-los-a). Por defecto, `comun`, sin leyenda |
| `emisor.logo`              | no          | Ruta a una imagen PNG o JPG. Se mira el contenido: un WebP llamado `logo.png` no se acepta                                           |

El CUIT es el de siempre (`cuit`). En una terminal los que falten [se piden antes de emitir](#si-faltan-los-datos-del-emisor); si quedan sin completar, el PDF no se genera y el error `PDF_ISSUER_INCOMPLETE` lista los comandos para cargarlos.

### La cuenta para cobrar

Si querés que tu cliente vea en el PDF a dónde transferirte, elegí una de tus [cuentas guardadas](configuration.md#cuenta-bancaria):

```bash
arcli config establecer pdfCuenta galicia
```

Sale en un recuadro propio, "Para pagar por transferencia", arriba del detalle, con el alias, el CBU y el nombre que le pusiste a la cuenta (el automático, como `cuenta-7370`, no sale). Sin configurar no sale ninguna, y el PDF es el de siempre.

| `pdfCuenta`                  | Qué sale en el PDF                                             |
| ---------------------------- | -------------------------------------------------------------- |
| `no`                         | ninguna cuenta (por defecto)                                   |
| `predeterminada`             | la predeterminada del momento: si elegís otra, cambia con ella |
| el nombre, el CBU o el alias | esa cuenta, que tiene que estar guardada                       |

- **Dónde va:** en las facturas y las notas de débito `A`, `B` y `C`, también en las sujetas a retención. No va en notas de crédito ni en recibos, porque ahí no se cobra, ni en la `E`. Una factura FCE ya imprime su CBU y no cambia; sus notas de débito sí la llevan.
- **Siempre con los datos de ahora:** ARCLI guarda qué cuenta elegiste, no su CBU. Si le cambiás el alias, el próximo PDF sale con el nuevo, también al rehacer uno viejo.
- **Si eliminás esa cuenta,** el PDF sale sin ninguna y un aviso lo dice (con `--json`, en `avisos`). `arcli config revisar` también.
- **Con `emisor.facturaA` en `cbu-informada`,** la cuenta del PDF tiene que ser la que le informaste a ARCA: tu cliente tiene que pagarte en esa. ARCLI no sabe cuál es, así que te lo recuerda al configurarla.
- **No es un dato fiscal:** ARCA no la recibe. Es distinta de la cuenta de las FCE, que sí viaja en el comprobante.

En el asistente: Configuración → Modificar configuración → PDF → **Cuenta para cobrar en el PDF**, que se elige de la lista.

### Del comprobante (flags opcionales)

| Flag                                | En el JSON de `--cargar` | Si no se pasa                                          |
| ----------------------------------- | ------------------------ | ------------------------------------------------------ |
| `--item <partes>`                   | `items`                  | Un renglón por alícuota, con `--descripcion`           |
| `--descripcion <texto>`             | `descripcion`            | "Según detalle"                                        |
| `--condicion-venta <tipo>` (`--cv`) | `condicionVenta`         | `condicionVenta` de la config; sin ella, no se muestra |
| `--sin-condicion-venta`             | `condicionVenta: null`   | Omite también el valor de la config                    |
| `--receptor-nombre <texto>`         | `receptorNombre`         | "Consumidor Final" o `-`                               |
| `--receptor-domicilio <texto>`      | `receptorDomicilio`      | `-`                                                    |

Al facturar con `--cuit` y sin `--ir` (con `consultarPadron` activo, como viene por defecto), el nombre y el domicilio del receptor que no pases salen del padrón de ARCA. Con `--ir` explícito no se consulta el padrón y valen los de la tabla.

Estos datos **solo van en el PDF**: ARCA no los recibe. Si los pasás y al final no se genera ningún PDF, ARCLI avisa que no quedaron en ningún lado. Los ítems además definen el total, y quedan guardados con el comprobante.

La condición de venta es `contado`, `tarjeta-debito`, `tarjeta-credito`, `cuenta-corriente`, `cheque`, `transferencia`, `otros-medios-electronicos` u `otra`, que se imprimen con su nombre, o cualquier otro texto, que se imprime tal cual: así no se limitan automatizaciones ni valores que ARCA no cataloga. Para no pasarla siempre: `arcli config establecer condicionVenta contado`. Para omitir ese default en un comprobante, usá `--sin-condicion-venta` o `"condicionVenta": null` en el JSON. En el modo interactivo se elige de una lista con la de la config marcada, o se escribe otra en la misma lista.

Va en los datos del receptor, seguida del vencimiento del pago si lo hay. Sin condición de venta, el vencimiento sale solo. `--vencimiento` viaja a ARCA en la solicitud; `--condicion-venta`, no.

Para detallar lo que vendiste, usá `--item` en lugar de `--monto`, uno por renglón, con el precio final (en A y B, con IVA incluido):

```bash
arcli fc --item "Remera|2|15000" --item "Envío|1|3500" --cs --cfinal --emitir --exportar-pdf
```

En la `A`, el PDF muestra cada renglón sin IVA, y suman exacto el neto del comprobante; el precio unitario lleva de 2 a 6 decimales, los que hagan falta para que cantidad por precio dé el renglón. Las reglas, en [Ítems en A, B y C](validation-rules.md#ítems-en-a-b-y-c).

Sin ítems, el detalle del PDF tiene un renglón por alícuota de IVA con la descripción y su importe neto, o un solo renglón en las facturas `C`. Exento y no gravado van en renglones aparte.

Los recibos usan el mismo encabezado y los mismos totales que la factura de su letra, con el título `RECIBO A`, `RECIBO B` o `RECIBO C`, el código (`COD.4`, `COD.9` o `COD.15`) y el QR con ese tipo. El Recibo A discrimina el IVA como la Factura A y el B lo deja incluido como la Factura B. En vez de la tabla dicen "Recibí(mos) la suma de …", con el importe en letras, "en concepto de:" y la descripción. Con ítems, va un renglón por ítem con su cantidad, su precio y su total, con el IVA incluido también en el `A`.

En moneda extranjera, los importes en dólares salen con `US$` y los demás con su código ISO (`EUR 1.500,00`), nunca con el código de ARCA. Las notas dicen qué ajustan: el comprobante asociado o, si las emitiste con `--periodo-desde` y `--periodo-hasta`, el período (`Período asociado: 01/10/2026 al 31/10/2026`). Las FCE imprimen además el CBU, el alias y la modalidad de transferencia; sus notas, si son de anulación.

### Factura de exportación (E)

La `E` usa un diseño propio de exportación, con los mismos datos que la E de Comprobantes en línea, y no discrimina IVA. Imprime:

- los ítems que viajaron a WSFEX (código, descripción con su unidad, cantidad, precio unitario y total);
- el título `FACTURA DE EXPORTACIÓN`, `NOTA DE CRÉDITO DE EXPORTACIÓN` o `NOTA DE DÉBITO DE EXPORTACIÓN`;
- en las notas, el comprobante asociado;
- el cliente con su domicilio, el CUIT del país con su descripción de ARCA (`55000004242 (POLONIA - Persona Jurídica)`) y el ID impositivo;
- la divisa con su código ISO y su nombre (`USD - Dólar Estadounidense`; WSFEX la llama `DOL`) y el destino del comprobante;
- una tabla con la forma de pago, la fecha de pago (las notas y la factura de bienes no la llevan) y el incoterm;
- el tipo de cambio y el importe total en la moneda del comprobante;
- la leyenda `IVA EXENTO OPERACIÓN DE EXPORTACIÓN` debajo de la condición frente al IVA del emisor;
- las observaciones comerciales y las observaciones, debajo del CAE;
- el QR de ARCA, con el CUIT del país como documento del receptor. Sin CUIT del país (la `E` va solo con el ID impositivo), el documento del receptor es el ID impositivo.

- El nombre y el domicilio del cliente no son datos solo del PDF: en la `E`, `--receptor-nombre` y `--receptor-domicilio` (o un cliente guardado con `--cliente`) van a ARCA, que los guarda.
- `--descripcion` es la descripción del renglón único que arma ARCLI cuando no pasás `--item` (por defecto "Según detalle"). Con ítems, los renglones son los `--item`.
- `emisor.condicionIva` sin configurar sale como "Responsable Inscripto", igual que en `A` y `B`.

## Leyendas obligatorias

ARCLI agrega al PDF las leyendas que pide la normativa. Estas salen solas:

- **Comprobantes B (RG 5614, Ley 27.743):** "Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)", con el **IVA Contenido** del comprobante y **Otros Impuestos Nacionales Indirectos** en `$ 0,00` (ARCLI no informa tributos). Va en un recuadro propio, debajo de los totales.
- **Comprobantes A a un monotributista (RG 5003):** "El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley Nº 27.618". Aplica si la condición IVA del receptor es responsable monotributo, monotributista social o monotributo trabajador independiente promovido. Va debajo del CAE.

Las facturas C no llevan ninguna de las dos.

### Leyenda junto a la letra de los A

La RG 5762/2025 pide una leyenda junto a la letra según [qué factura A emitís](configuration.md#qué-factura-a-emitís):

- **"PAGO EN CBU INFORMADA"** (art. 21), con `emisor.facturaA` en `cbu-informada`: en la factura, las notas y el recibo `A`, y en la FCE `A` con sus notas. La norma pide solo la leyenda: la CBU se imprime si elegís [la cuenta para cobrar](#la-cuenta-para-cobrar), que tiene que ser la informada. No es la cuenta de las FCE (`cuenta`).
- **"OPERACIÓN SUJETA A RETENCIÓN"** (art. 10), en los comprobantes 51 a 54, los que salen con `sujeta-a-retencion`.

Nunca van las dos, y en `B`, `C` y `E` no va ninguna.

**Al rehacer un PDF** con `arcli pdf generar` o desde Mis comprobantes, la de la retención sale siempre, por el código del comprobante. La del CBU sale si tenías `cbu-informada` al emitir o si la tenés ahora: si te olvidaste, configurala y volvé a generarlo. Por eso, si rehacés un A de antes de estar en esa opción, también sale con la leyenda.

## Carpeta y nombre del archivo

- **Carpeta:** la config `pdfCarpeta`. Por defecto es `~/arcli/comprobantes`, una ruta fija para que los PDFs no queden repartidos según desde dónde corriste el comando.
- **Una subcarpeta por CUIT emisor:** `~/arcli/comprobantes/20123456786/`. Así dos emisores con el mismo punto de venta y número no se pisan.
- **Testing:** los PDFs de testing van a `testing/<CUIT>/` y llevan al pie "COMPROBANTE DE PRUEBA - SIN VALIDEZ FISCAL".
- **Nombre:** `<tipo>-<letra>_<punto de venta>-<número>.pdf`, con el punto de venta en 4 dígitos y el número en 8. Por ejemplo, `factura-c_0003-00000125.pdf`, `nota-credito-a_0003-00000007.pdf`, `recibo-c_0003-00000003.pdf`, `factura-e_0003-00000012.pdf` o `nota-credito-e_0004-00000001.pdf`.
- **Nunca se pisa un PDF:** si el archivo ya existe, el nuevo se guarda como `factura-c_0003-00000125-2.pdf`, `-3` y así.

```bash
arcli config establecer pdfCarpeta ~/Documentos/facturas
```

## Salida

En la terminal, debajo del comprobante:

```text
PDF guardado en /Users/vos/arcli/comprobantes/20123456786/factura-c_0003-00000125.pdf
```

En un lote de más de uno, va debajo del recuadro de su comprobante, en el [resultado del lote](lotes-y-json.md#el-resultado-del-lote-en-texto); un PDF que no se generó cuenta como problema en el resumen de arriba.

En JSON, el resultado suma la clave `pdf` **solo si se intentó generar** el PDF:

```json
{ "pdf": { "ruta": "/Users/vos/arcli/comprobantes/20123456786/factura-c_0003-00000125.pdf" } }
```

```json
{
  "pdf": {
    "error": {
      "codigo": "PDF_GENERATION_ERROR",
      "mensaje": "El logo (~/logo.webp) no es una imagen PNG o JPG.",
      "sugerencia": "Exportalo de nuevo como PNG o JPG y elegilo con `arcli config establecer emisor.logo <ruta>`.\nDespués, generalo con `arcli pdf generar fc 125 --pv 3 --produccion`."
    }
  }
}
```

Códigos posibles: `PDF_ISSUER_INCOMPLETE` y `PDF_GENERATION_ERROR`. Los códigos `PDF_PLUGIN_*` no salen; siguen en la lista de códigos hasta la 3.0.0. Ver [Troubleshooting](troubleshooting.md#pdf).

## Qué no hace (todavía)

- **El PDF de un comprobante con otros tributos o con CAEA**, que emitió otro sistema.
- Ítems con distintas alícuotas, exentos o no gravados en A y B: van todos con la misma.
- Duplicado y triplicado, diseño propio y envío por mail.
- Completar los datos del emisor desde el padrón de ARCA (los del receptor sí se completan; ver [Del comprobante](#del-comprobante-flags-opcionales)).
