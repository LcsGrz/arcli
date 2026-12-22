[← Documentación](README.md)

# PDF de comprobantes

ARCLI puede generar el PDF de cada comprobante que emitís, con el QR de ARCA. Es el archivo que le mandás al cliente.

## Ejemplo: factura con PDF

### Cuándo usarlo

Cuando además de emitir querés el PDF con el QR de ARCA para mandarle al cliente.

### Requisitos

- datos del emisor en la config: `emisor.razonSocial`, `emisor.domicilio` y `emisor.inicioActividades`
- el plugin de PDF (`arcli pdf instalar`, o aceptar la descarga la primera vez en una terminal)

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

- faltan datos del emisor (`PDF_ISSUER_INCOMPLETE`): el comprobante se emite igual, sin PDF
- falta el plugin con `--json` o en un script (`PDF_PLUGIN_MISSING`): instalalo antes con `arcli pdf instalar`
- pasar `--descripcion` sin `--emitir`: en la vista previa no hay PDF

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

La primera vez, ARCLI ofrece descargar el plugin de PDF. El archivo queda en `~/arcli/comprobantes/testing/20123456786/factura-c_0003-00000125.pdf` (en producción, sin la carpeta `testing/`).

## El plugin de PDF

El PDF lo arma [`@arcasdk/pdf`](https://www.afipts.com/packages/pdf), que usa un navegador sin ventana (Chrome) para dibujarlo. Como pesa bastante, **no viene con ARCLI**: se descarga recién cuando alguien lo necesita. Si nunca generás un PDF, ARCLI sigue pesando lo mismo.

```bash
arcli pdf              # estado: instalado o no, versión, navegador
arcli pdf instalar     # descargar el plugin
arcli pdf desinstalar  # borrar el plugin y el navegador descargado
```

- **Tamaño:** unos 160 MB. Si no tenés Chrome, Chromium o Edge instalado, se descarga un navegador y se suman unos 200 MB.
- **El navegador descargado:** es chrome-headless-shell, de [Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/), siempre desde `storage.googleapis.com` (las variables `PUPPETEER_*_DOWNLOAD_BASE_URL` no lo cambian). ARCLI trae su SHA-256 para cada sistema y lo verifica: si no coincide, lo descarta sin dejar nada y `arcli pdf instalar` termina con `PDF_PLUGIN_INSTALL_ERROR`. Un navegador que ya había descargado una versión anterior de ARCLI, sin esa verificación, se sigue usando hasta que corras `arcli pdf instalar`, que lo vuelve a bajar, verificado.
- **Navegador:** ARCLI busca, en este orden, la config `pdfNavegador`, la variable `PUPPETEER_EXECUTABLE_PATH`, un Chrome, Chromium o Edge instalado en el sistema y, por último, el navegador que descargó ARCLI.
- **Dónde se instala:** en `plugins/pdf/`, junto al archivo de configuración (ver `arcli config ruta`). `arcli pdf desinstalar` borra esa carpeta entera.
- **Con qué se instala:** con `npm`, aunque hayas instalado ARCLI con pnpm, Yarn o bun: npm viene con Node, y así el plugin queda en una carpeta `node_modules` común que ARCLI sabe cargar.
- **Cuándo se descarga solo:** solo en una terminal interactiva, y siempre preguntando antes. Con `--json` o sin terminal (scripts, CI, agentes) **nunca** se descarga solo: el comprobante sale con el error `PDF_PLUGIN_MISSING` en `pdf.error` y hay que correr `arcli pdf instalar` antes.
- **Versión:** ARCLI usa una versión fija del plugin, probada con ARCLI, y también fija la de cada componente que el plugin necesita: instala exactamente esas, sin correr scripts de instalación. Si una versión nueva de ARCLI usa otra versión del plugin, `arcli pdf` lo indica y hay que correr `arcli pdf instalar`. Si la del plugin es la misma, el que ya tenías sigue andando y `arcli pdf` solo te recomienda reinstalarlo.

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

## Si el PDF falla, el comprobante ya está emitido

El PDF se arma **después** de emitir. En texto, en todos los comprobantes, primero se ve el resultado con su CAE y después va el PDF: la pregunta, la instalación del plugin y el archivo. Con `--json` la salida es un solo documento que incluye el PDF, así que sale recién cuando el PDF termina.

Con `Ctrl+C` (o `SIGTERM`) mientras se instala el plugin o se genera un PDF no se lo espera más: el resultado sale completo, con `PDF_GENERATION_ERROR` ("Se cortó antes de generar el PDF.") en cada PDF que faltaba, y el código de salida de siempre. En un lote, los que ya se generaron quedan. Otro `Ctrl+C` termina por la señal, después de escribir el resultado (si quien lee la salida no la lee, se espera hasta dos segundos y puede quedar cortada). Si se corta la instalación, el plugin no queda instalado y la próxima empieza de cero. En las preguntas del PDF, `Ctrl+C` es "No". Otra señal (`SIGTERM`, un `kill -INT`) con la pregunta de un lote abierta termina el proceso como siempre, pero antes dice en stderr lo emitido, con el comando para verificarlo, y el error si el lote se cortó. En el asistente, `Ctrl+C` mientras se genera también deja de generarlo, sin perder el CAE, y el asistente sigue hasta el menú. Si el proceso se termina de otra forma (la terminal que se cierra), el comprobante ya está emitido aunque no haya JSON: verificalo con `arcli ultimos` o `arcli consultar` antes de reintentar.

Si algo falla (falta el plugin, faltan datos del emisor, el navegador no arranca), el comprobante igual queda emitido: se muestra con su CAE, seguido de un aviso con el error y cómo resolverlo. No lo vuelvas a emitir para obtener el PDF: quedaría duplicado en ARCA. Arreglá la causa y generalo con [`arcli pdf generar`](#pdf-de-un-comprobante-ya-emitido). El código de salida no cambia. En JSON, el error va en `pdf.error`.

## PDF de un comprobante ya emitido

Si no generaste el PDF al emitir, si falló o si lo perdiste, `arcli pdf generar` lo vuelve a hacer. No emite nada.

```bash
arcli pdf generar fc 125
```

Busca el comprobante como `arcli consultar`: en producción, primero lo guardado en esta computadora; en testing o con `--arca`, siempre en ARCA. Sirve para todos los comprobantes: A, B y C, también FCE, notas y recibos, y la `E` con sus notas ([más abajo](#la-e-y-sus-notas)).

- **Emitido con ARCLI en esta computadora:** la descripción, el nombre y el domicilio del receptor y la condición de venta salen como quedaron guardados al emitir.
- **Emitido en otro sistema o en otra computadora:** ARCA no tiene esos datos. La condición de venta sale de la config; lo demás, de las opciones. ARCLI avisa cada dato que falta, y qué condición de venta tomó de la config, y genera el PDF igual. No consulta el padrón: con el CUIT y sin nombre, lo avisa. A un consumidor final sin identificar no le faltan el nombre ni el domicilio.
- **Tus datos de emisor:** salen como estaban al emitir si quedaron guardados con el comprobante, aunque después hayas cambiado la config; si no, los de la config de hoy. El logo es siempre el de hoy.

```bash
arcli pdf generar fb 14 --pv 3 --descripcion "Servicios de septiembre" \
  --receptor-nombre "Cliente SA" --receptor-domicilio "Calle 123" --condicion-venta contado
```

| Opción                              | Para qué                                                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| `--descripcion <texto>`             | Detalle del comprobante. Si no está guardado, "Según detalle"                          |
| `--receptor-nombre <texto>`         | Nombre o razón social del receptor                                                     |
| `--receptor-domicilio <texto>`      | Domicilio del receptor                                                                 |
| `--condicion-venta <tipo>` (`--cv`) | Condición de venta, salvo en la `E`. Si no se sabe con cuál se emitió, la de la config |
| `--pv`, `--arca`, `--json`, entorno | Como en [`arcli consultar`](cli-reference.md#consultar-comprobantes-emitidos)          |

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

| Clave                      | Obligatoria | Nota                                                                                           |
| -------------------------- | ----------- | ---------------------------------------------------------------------------------------------- |
| `emisor.razonSocial`       | sí          | Nombre o razón social                                                                          |
| `emisor.domicilio`         | sí          | Domicilio comercial                                                                            |
| `emisor.inicioActividades` | sí          | Fecha con año, por ejemplo `1/03/2020`                                                         |
| `emisor.iibb`              | no          | Número de Ingresos Brutos, o `Exento`. Si falta, sale "-"                                      |
| `emisor.condicionIva`      | no          | Por defecto sale de la letra: `A` y `B` → responsable inscripto, `C` → responsable monotributo |
| `emisor.logo`              | no          | Ruta a una imagen PNG o JPG                                                                    |

El CUIT es el de siempre (`cuit`). Si falta algún dato obligatorio, el PDF no se genera y el error `PDF_ISSUER_INCOMPLETE` lista los comandos para completarlos. En el modo interactivo se preguntan y se ofrece guardarlos.

### Del comprobante (flags opcionales)

| Flag                                | En el JSON de `--cargar` | Si no se pasa                                          |
| ----------------------------------- | ------------------------ | ------------------------------------------------------ |
| `--descripcion <texto>`             | `descripcion`            | "Según detalle"                                        |
| `--condicion-venta <tipo>` (`--cv`) | `condicionVenta`         | `condicionVenta` de la config; sin ella, no se muestra |
| `--sin-condicion-venta`             | `condicionVenta: null`   | Omite también el valor de la config                    |
| `--receptor-nombre <texto>`         | `receptorNombre`         | "Consumidor Final" o `- -`                             |
| `--receptor-domicilio <texto>`      | `receptorDomicilio`      | `- -`                                                  |

Al facturar con `--cuit` y sin `--ir` (con `consultarPadron` activo, como viene por defecto), el nombre y el domicilio del receptor que no pases salen del padrón de ARCA. Con `--ir` explícito no se consulta el padrón y valen los de la tabla.

Estos datos **solo van en el PDF**: ARCA no los recibe. Si los pasás y al final no se genera ningún PDF, ARCLI avisa que no quedaron en ningún lado.

La condición de venta es `contado`, `tarjeta-debito`, `tarjeta-credito`, `cuenta-corriente`, `cheque`, `transferencia`, `otros-medios-electronicos` u `otra`, que se imprimen con su nombre, o cualquier otro texto, que se imprime tal cual: así no se limitan automatizaciones ni valores que ARCA no cataloga. Para no pasarla siempre: `arcli config establecer condicionVenta contado`. Para omitir ese default en un comprobante, usá `--sin-condicion-venta` o `"condicionVenta": null` en el JSON. En el modo interactivo se elige de una lista con la de la config marcada, o se escribe otra en la misma lista.

Va en el renglón de la condición frente al IVA del receptor ("Cond. Venta: Contado"), seguida del vencimiento del pago si lo hay. Con la plantilla actual del plugin, el vencimiento solo se imprime junto a la condición de venta. `--vencimiento` viaja a ARCA en la solicitud; `--condicion-venta`, no.

El detalle del PDF tiene un renglón por alícuota de IVA con la descripción y su importe neto, o un solo renglón en las facturas `C`. Exento y no gravado van en renglones aparte.

Los recibos usan la misma plantilla que la factura de su letra con el título `RECIBO A`, `RECIBO B` o `RECIBO C`, el código (`COD.4`, `COD.9` o `COD.15`) y el QR con ese tipo. El Recibo A discrimina el IVA como la Factura A y el B lo deja incluido como la Factura B. No es el formato de recibo del portal de ARCA.

### Factura de exportación (E)

La `E` usa el diseño de exportación de `@arcasdk/pdf`, con los mismos datos que la E de Comprobantes en línea, y no discrimina IVA. Imprime:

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

ARCLI agrega al PDF las leyendas que pide la normativa y que la plantilla de `@arcasdk/pdf` no trae. Salen debajo del CAE, en la línea de "Observaciones":

- **Comprobantes B (RG 5614, Ley 27.743):** "Régimen de Transparencia Fiscal al Consumidor (Ley 27.743)", con el **IVA Contenido** del comprobante y **Otros Impuestos Nacionales Indirectos** en `$ 0,00` (ARCLI no informa tributos).
- **Comprobantes A a un monotributista (RG 5003):** "El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley Nº 27.618". Aplica si la condición IVA del receptor es responsable monotributo, monotributista social o monotributo trabajador independiente promovido.

Las facturas C no llevan ninguna de las dos.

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
      "codigo": "PDF_PLUGIN_MISSING",
      "mensaje": "Para generar PDFs falta instalar el plugin de PDF.",
      "sugerencia": "Instalalo con `arcli pdf instalar`."
    }
  }
}
```

Códigos posibles: `PDF_PLUGIN_MISSING`, `PDF_PLUGIN_INSTALL_ERROR`, `PDF_ISSUER_INCOMPLETE` y `PDF_GENERATION_ERROR`. Ver [Troubleshooting](troubleshooting.md#pdf).

## Qué no hace (todavía)

- **El PDF de un comprobante con otros tributos o con CAEA**, que emitió otro sistema.
- Ítems detallados en A, B y C (cantidad × precio unitario). La factura de exportación `E` sí los imprime porque WSFEX los recibe y los devuelve en la respuesta.
- Duplicado y triplicado, plantilla propia y envío por mail.
- Completar los datos del emisor desde el padrón de ARCA (los del receptor sí se completan; ver [Del comprobante](#del-comprobante-flags-opcionales)).
