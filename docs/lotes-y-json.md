[← Documentación](README.md)

# Lotes, JSON y automatización

Para emitir varios comprobantes juntos, desde una planilla, un script o un sistema propio: una [planilla](#desde-una-planilla) o datos en JSON con `--cargar`, y salida `--json` estable. El formato completo está en [entrada y salida](input-output.md). Si lo usás con un asistente de IA, ver [automatizar con IA](automatizar-con-ia.md); si lo llama tu sistema, [usar ARCLI desde tu backend](usar-desde-backend.md).

## Desde una planilla

### Cuándo usarlo

Cuando hacés varias facturas A, B o C y te resulta más cómodo completar una planilla que escribir un JSON.

### Cómo se usa

1. Creá la planilla:

   ```bash
   arcli planilla facturas.csv
   ```

2. Abrila con Excel, Numbers o Google Sheets. Borrá la fila de ejemplo, completá una fila por factura y guardala en CSV (en Excel, "CSV UTF-8").
3. Cargala. Ves cada factura antes de emitir, como en cualquier [lote](#la-vista-del-lote-en-la-terminal):

   ```bash
   arcli fc --cargar facturas.csv
   ```

Todas las facturas de una planilla son del tipo del comando: `fa`, `fb` o `fc`. En el asistente se carga con **Cargar un archivo**; la planilla se crea solo con el comando: es un archivo para completar.

### Las columnas

| Columna                       | Qué va                                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| **Cliente**                   | Un CUIT, un DNI, el alias de un [cliente guardado](clientes.md) o `consumidor final`. Obligatoria |
| **Monto**                     | El total, con coma para los decimales: `1500,50`. Obligatorio, salvo con un ítem                  |
| **Ítem** y **Cantidad**       | En lugar del monto, un [ítem guardado](items.md) y cuántos van                                    |
| **Descripción**               | Lo que se factura, para el PDF                                                                    |
| **Concepto**                  | `Productos`, `Servicios` o `Productos y servicios`; vacío, el de tu config                        |
| **Fecha**                     | La de la factura; vacía, la de hoy                                                                |
| **Servicio desde**, **hasta** | El período, si facturás servicios                                                                 |
| **Vencimiento**               | El del pago, si facturás servicios                                                                |
| **Email**                     | A quién mandarle el PDF al emitir; varios, separados por coma                                     |

- El orden no importa y las opcionales se pueden borrar. Una columna tuya, como "Notas", no se usa, y te avisa. Una que cambia la factura, como "Moneda" o "Punto de venta", es un error: esos datos van con un flag, iguales para todas, o en un JSON.
- Las fechas se escriben con el año: `15/12/2026`. También valen `hoy`, `ayer` y `mañana`.
- Si el CUIT o el DNI es de un [cliente guardado](clientes.md), la factura lleva sus datos, como con el alias.
- La condición de IVA del cliente no tiene columna: sale del padrón o de tu config, como siempre. Si falta, guardá el cliente con su condición.
- Un flag del comando vale para toda la planilla: `--cs` hace que todas sean de servicios.

Al revisar y al emitir, cada factura se nombra por su fila (`Factura C · Fila 5`), también si el lote se corta: así sabés cuáles volver a cargar.

### Errores comunes

Si algo está mal, ARCLI lista todos los errores con la fila y la columna, y no emite ninguna:

```text
Fila 3: columna "Monto": "1500.50" no es válido: usá coma para los decimales.
Fila 5: columna "Cliente": Excel cambió el número a "2,03E+10" y se perdieron dígitos. Escribilo con guiones (20-12345678-6): así Excel no lo cambia.
```

- la fila de ejemplo sin borrar: es un error, no una factura
- un CUIT que Excel cambió o cortó: escribilo con guiones
- una fecha que Excel cambió, como `10-ene`: poné la columna en formato Texto y escribila de nuevo, con el año
- los montos en otro formato: la planilla va con formato argentino, así que un Excel en inglés puede guardar mal los montos y las fechas
- el archivo guardado como Excel (`.xlsx`): guardalo en CSV

## Carga desde JSON

### Cuándo usarlo

Cuando ya tenés los datos preparados en un archivo o querés reutilizar payloads de prueba.

### Requisitos

- archivo JSON válido
- estructura compatible con el comando elegido

### Comando

```bash
arcli fc --cargar ./voucher.json
```

### Resultado esperado

- ARCLI mezcla flags, JSON y config usando esta prioridad:
  - flags
  - JSON
  - config
  - defaults internos
- Un flag que cambia a quién, qué comprobante o qué moneda descarta del JSON los datos que dependían del valor anterior: en un lote, solo en los comprobantes donde cambia. Por ejemplo, con `--cuit` de otro cliente no van el nombre, el domicilio ni el IVA del archivo. La lista está en [Datos del JSON que un flag descarta](validation-rules.md#datos-del-json-que-un-flag-descarta).

- Un [ítem guardado](items.md#facturar-con-ítems-guardados) va en `items` por su nombre: `{ "item": "remera", "cantidad": 2 }`. En un lote, los guardados se leen una sola vez para todos.

### Errores comunes

- nombres de campos incompatibles con el contrato JSON
- tipos inválidos
- lote con un ítem inválido que corta toda la ejecución

## Batch con JSON

### Cuándo usarlo

Cuando querés procesar varios comprobantes del mismo comando en una sola corrida.

### Requisitos

- archivo con un array JSON (un array de un solo elemento también es un lote)
- cada ítem debe ser válido

### Comando

```bash
arcli fc --cargar ./voucher-batch.json --json --bruto
```

### Resultado esperado

- en texto: un recuadro por ítem, con su lugar en el título (`Factura C · 3 de 7`), en la vista previa y en la emisión; en testing, el banner sale una sola vez, arriba de todos
- al emitir un lote de más de uno, en texto: el [resultado del lote](#el-resultado-del-lote-en-texto), con un resumen arriba y los avisos y problemas de cada uno debajo de su recuadro
- en una terminal, sin `--json`, `--emitir` ni `--previsualizar` y con más de un ítem: la [vista del lote](#la-vista-del-lote-en-la-terminal), un comprobante por vez, donde sacás los que no querés emitir antes de `¿Emitimos?`
- en JSON: un array de resultados con `indice`, `comprobante` y `atajo` (también con un solo elemento); con `--bruto`, cada uno suma `respuesta`

### Errores comunes

- un ítem inválido hace fallar el lote completo
- asumir que hay resultados parciales cuando la validación corta antes

### Si ARCA deja de contestar

- **Los que ya tienen CAE están emitidos:** no los vuelvas a cargar. El error `BATCH_EMISSION_ERROR` dice cuáles faltan ([detalle](input-output.md#validación-y-errores-del-lote)).
- **Uno sin confirmar** (`detalles.sinConfirmar`) puede haber salido: `arcli pendientes reintentar <id>`, con el id de `detalles.pendiente`, lo busca en ARCA y lo emite solo si no salió.
- **Los que no se mandaron** se guardan para después con `--dejar-pendiente`, y se emiten con `arcli pendientes reintentar` ([detalle](cli-reference.md#dejar-pendiente-lo-que-no-se-llegó-a-mandar)). Si ARCA contesta, este comando emite el lote de verdad:

```bash
arcli fc --cargar ./voucher-batch.json --emitir --dejar-pendiente --json
```

- **`detalles.ventasIguales`:** esas no se mandaron, porque una venta igual que había quedado sin confirmar ya está emitida. Fijate si es la misma. Si es otra y `procesados` es `0`, no se mandó ninguno y podés repetir el comando; si no es `0`, no mandes el archivo entero: los que ya salieron se emitirían dos veces ([detalle](input-output.md#una-venta-igual-que-ya-está-emitida)).

### Revisar un lote antes de emitir

`--revisar` corre la misma validación que antes de emitir y no emite nada, aunque el archivo diga `"emitir": true` o la config emita por defecto. Arriba sale un resumen (`2 de 10 son válidos.`, `8 tienen errores: #2 a #4 y #6 a #10.`) y después cada comprobante con avisos o errores, con su índice, su código y su mensaje:

```bash
arcli fc --cargar ejemplos/lote-con-errores.json --revisar --testing
```

Sale con `0` si ninguno tiene errores (los avisos no son errores) y con `1` si alguno tiene, así un script puede revisar antes de emitir. Con `--json`, un objeto con `resumen` y `comprobantes` ([detalle](input-output.md#revisar-sin-emitir)). También sirve con un solo comprobante y en la E, que no acepta lotes.

### La vista del lote en la terminal

Con un lote de más de un ítem en una terminal, y sin `--json`, `--emitir` ni `--previsualizar`, la vista previa muestra un comprobante por vez:

```text
                         6 se emiten
                         ● ● ◉ ○ ● ● ●

(el recuadro de la vista previa, "Factura C · 3 de 7")

←→ otro comprobante • espacio no emitir • ⏎ seguir • esc salir
```

Arriba va el paginador: cuántos se emiten (`6 se emiten`) y debajo una marca por comprobante, centrados sobre el recuadro (en el ancho de las cajas de ARCLI, o en el de la terminal si es más angosta), con dos líneas en blanco hasta el recuadro. Quedan siempre en el mismo lugar, aunque el recuadro de abajo cambie de alto. Cuál estás viendo lo dice el título del recuadro (`· 3 de 7`). En una terminal angosta, si las marcas no entran se ven las de alrededor del actual, y a cada costado cuántas quedan afuera (`← 12`, `25 →`; `< 12` y `25 >` con `ARCLI_ASCII=1`).

- `←` y `→` pasan de un comprobante a otro (no pasan del primero ni del último).
- `espacio` saca el comprobante actual del lote o lo vuelve a sumar. El pie del recuadro dice `SE EMITIRÁ` o, si lo sacaste, `NO SE EMITIRÁ` (y se ve atenuado). Una vista previa suelta o con `--previsualizar` sigue diciendo `SIN EMITIR`.
- Las marcas del paginador, arriba del recuadro (con color, la del actual va en cian para encontrarla en un lote largo):

  | Marca | `ARCLI_ASCII=1` | Qué es              |
  | ----- | --------------- | ------------------- |
  | `●`   | `*`             | Se emite            |
  | `○`   | `-`             | Sacado: no se emite |
  | `◉`   | `[*]`           | El actual, se emite |
  | `◎`   | `[-]`           | El actual, sacado   |

- `⏎` (`enter`) sigue con los marcados: pregunta `¿Emitimos los 2 comprobantes en testing?` (con uno solo, por ese comprobante) y emite solo esos, en el orden del archivo. Sin ninguno marcado no sigue: dice `Marcá al menos uno para emitir.`
- `esc` sale sin emitir nada, como `No` en `¿Emitimos?`; `Ctrl+C` corta igual que ahí.
- Si el recuadro no entra en la terminal, sale entero y se recorre con la rueda o la barra de la terminal, con el paginador repetido abajo, junto a las teclas. Cada vez que pasás de comprobante o lo sacás, lo que había queda completo en el historial de la terminal.
- Al seguir, queda una línea con los elegidos, con rangos: `✔ Lote: se emiten 99 de 100: #1 a #49 y #51 a #100`. La vista se borra: el resultado vuelve a mostrar cada comprobante con sus avisos.
- En testing, el banner sale una sola vez, arriba de la vista, no en cada recuadro.
- En el asistente, **Cargar un archivo** abre la misma vista y además edita el comprobante que se ve con `e` ([detalle](modo-interactivo.md#cargar-un-archivo)).

El resultado de cada uno lleva su lugar en el archivo (`Factura C · 3 de 7`), aunque hayas sacado otros o el lote se haya cortado. Si el lote se corta, los sacados no quedan en `Sin procesar`: una línea aparte dice cuáles sacaste (ver [Validación y errores del lote](input-output.md#validación-y-errores-del-lote)). Sin terminal, con `--json`, `--emitir` o `--previsualizar` no hay vista: el lote sale entero, como siempre.

### El resultado del lote en texto

Al emitir un lote de más de un ítem, sin `--json`, arriba sale un resumen (en testing, debajo del banner, que sale una sola vez):

```text
RESULTADO DEL LOTE
✓ 2 de 5 salieron bien.

! 1 tiene avisos: #4.

✕ 3 tuvieron problemas: #2, #3 y #5.
○ 1 se sacó del lote: #6.

Se emitieron: Factura C del punto de venta 3, del 42 al 45.
Verificalos con `arcli ultimos fc --pv 3 --cantidad 5 --testing`.
```

- Cuenta los procesados: no los que sacaste en la vista del lote ni los que quedaron sin procesar en un lote cortado. Una línea en 0 no sale, ni la línea en blanco de antes. Cada línea empieza con el ícono de su estado (ver la tabla de abajo), así se lee también sin color. Con color, el ícono va en el color de su estado, `avisos` en amarillo y `problemas` en rojo, y el comando para verificar se ve como comando.
- Debajo, lo que se emitió y el comando para verificarlo: es lo que queda en la terminal al cerrar la vista del resultado.
- En un lote que mezcla ítems con `"emitir": true` y sin él, los que no se emitieron no cuentan: van en su línea (`1 quedó sin emitir: #2.`) y su vista previa sale en su lugar.
- **Problemas:** ARCA lo rechazó, su PDF no se generó, o el receptor no se pudo guardar o vincular como cliente (`--guardar-cliente`). Lo que se emitió con CAE sigue emitido: no lo vuelvas a cargar.
- **Avisos:** los del comprobante (como una fecha futura), las observaciones de ARCA en uno aprobado, uno emitido que no se pudo guardar en esta computadora (el aviso con el motivo sale aparte, en stderr) y un receptor que `--guardar-cliente` saltea a propósito (un consumidor final sin documento, uno con pasaporte, una nota sobre un comprobante asociado, uno con la clave `cliente`). Un rechazado es un problema, no también un aviso por sus observaciones.
- Debajo del recuadro de cada comprobante van sus avisos, lo que pasó con su PDF y con su cliente, no todos juntos al final.

Si en la terminal pasaste por la vista previa del lote, el resultado se recorre uno por vez, con la misma vista, debajo del resumen y con el paginador arriba:

```text
RESULTADO DEL LOTE
(el resumen, como arriba)

                           ● ◉ ● ● ●

(el recuadro del resultado, "Factura C · 2 de 5", con sus avisos y problemas debajo)

←→ otro comprobante • ⏎ salir
```

| Ícono | `ARCLI_ASCII=1` | Color    | Qué es                                |
| ----- | --------------- | -------- | ------------------------------------- |
| `✓`   | `v`             | Verde    | Salió bien                            |
| `!`   | `!`             | Amarillo | Salió bien, con avisos                |
| `✕`   | `x`             | Rojo     | Tuvo problemas                        |
| `◌`   | `o`             | Atenuado | Quedó sin emitir (en un lote mixto)   |
| `○`   | `-`             | Atenuado | Se sacó del lote (solo en el resumen) |

Con color, el paginador marca cada comprobante con un punto del color de cómo salió (`●` verde, amarillo o rojo; el actual, `◉` en negrita), y los íconos de la tabla van adelante de cada línea del resumen, también en su color. Sin color (`NO_COLOR`) o con `ARCLI_ASCII=1`, el paginador va con los íconos, que se distinguen solos: `✓ [✕] ✕ ! ✕`, con el actual entre corchetes y en negrita (`[✓]`, `[!]`, `[✕]`, `[◌]`; `[v]`, `[!]`, `[x]`, `[o]` con `ARCLI_ASCII=1`). Los que sacaste no se recorren: no se emitieron. Cuál estás viendo lo dice el título de su recuadro (`· 2 de 5`).

`←` y `→` pasan de uno a otro y `⏎` (o `esc`) cierra la vista. Un recuadro más alto que la terminal sale entero y se recorre con la rueda o la barra de la terminal, como en la vista previa. Al cerrarla queda el resumen, con lo emitido: si algún recuadro fue más alto que la terminal, se vuelve a escribir, y lo recorrido sigue en el historial. Sale todo seguido, el resumen y después cada comprobante con lo suyo debajo, si no pasaste por la vista previa del lote (sin terminal, con `--emitir`, con `"emitir": true` o con una config que emite sin preguntar) y si llegó `Ctrl+C` o `SIGTERM` mientras se emitía o se generaban los PDF, aunque no haya cortado nada (con el último en curso, por ejemplo): así no queda esperando una tecla. El banner de testing sale una sola vez por corrida: si ya salió arriba de la vista previa del lote, el resultado no lo repite. Un lote de un solo ítem sale como siempre, sin resumen; `--json` no cambia.

### Lotes de ejemplo

En el repo, [`ejemplos/`](../ejemplos/README.md) tiene lotes de Factura C con datos de prueba para ver la vista y el resultado del lote en testing: uno de 3, uno de 50 y uno con errores, que ARCLI rechaza entero con `BATCH_VALIDATION_ERROR` sin llamar a ARCA. Su README dice qué tiene mal cada uno, y `--revisar` lo muestra sin emitir nada ([Revisar un lote antes de emitir](#revisar-un-lote-antes-de-emitir)).

```bash
arcli fc --cargar ejemplos/lote-facturas.json --testing
```

## Lote a clientes guardados

### Cuándo usarlo

Cuando facturás todos los meses a los mismos clientes y los tenés en [`arcli clientes`](clientes.md).

### Requisitos

- los clientes guardados, con su alias o documento
- en cada comprobante, la clave `cliente` en lugar de `tipoDocumento`, `numeroDocumento` e `ivaReceptor`

```json
[
  { "cliente": "acme", "concepto": "servicios", "montoTotal": 15000 },
  { "cliente": "30546689979", "concepto": "servicios", "montoTotal": 8000, "receptorDomicilio": "Otra 123" }
]
```

### Comando

```bash
arcli fc --cargar ./abonos.json --emitir --json
```

Con `--cliente` en la línea de comandos, el mismo cliente vale para todo el lote (y gana a la clave `cliente` de cada comprobante).

### Resultado esperado

- cada comprobante con el documento, la condición de IVA, el nombre y el domicilio de su cliente; lo que el comprobante escribe (`receptorDomicilio`, `ivaReceptor`…) gana a lo guardado
- cada comprobante con los valores habituales de su cliente (concepto, descripción, alícuota, moneda, condición de venta) en lo que no escribe, por encima de la config; un `codigoMoneda` del comprobante descarta la moneda habitual, y una `cotizacionMoneda` sin `codigoMoneda` no va con una moneda habitual distinta de la de la config (va la oficial)
- en JSON, cada resultado con `clienteGuardado: { id, alias }`

### Errores comunes

- un cliente que no está: `BATCH_VALIDATION_ERROR` con `CLIENT_NOT_FOUND` en su índice, y no se emite ninguno
- `cliente` junto con `tipoDocumento` o `numeroDocumento` en el mismo comprobante: son dos receptores
- en la `E`, la clave `cliente` es un cliente guardado; el nombre va en `receptorNombre` y el domicilio en `receptorDomicilio` (`cliente` con un nombre y `domicilioCliente` siguen andando con un aviso hasta la 3.0)

## Guardar los receptores de un lote como clientes

### Cuándo usarlo

Cuando facturás por primera vez a varios receptores y querés tenerlos en [`arcli clientes`](clientes.md) para la próxima.

### Requisitos

- cada receptor con su documento (un consumidor final sin documento no se guarda)
- la clave `guardarCliente` en cada comprobante a guardar: `true` sin alias, o el alias

```json
[
  {
    "concepto": "servicios",
    "guardarCliente": "acme",
    "ivaReceptor": "responsable-inscripto",
    "montoTotal": 15000,
    "numeroDocumento": 30711111111,
    "receptorNombre": "ACME S.A.",
    "tipoDocumento": "cuit"
  },
  {
    "concepto": "servicios",
    "guardarCliente": true,
    "ivaReceptor": "consumidor-final",
    "montoTotal": 8000,
    "numeroDocumento": 30123456,
    "tipoDocumento": "dni"
  }
]
```

### Comando

```bash
arcli fc --cargar ./nuevos.json --emitir --json
```

Con `--guardar-cliente` en la línea de comandos (al final), vale para todo el lote y gana a la clave `guardarCliente`, salvo `"guardarCliente": false`, que excluye ese comprobante. Sin alias guarda cada receptor distinto que no esté guardado, y los comprobantes que no se pueden guardar (un consumidor final sin documento, una nota sobre un comprobante asociado o uno con la clave `cliente`) se emiten igual: se saltean con un aviso en sus `avisos` y en stderr (`fc 43: no se guardó el receptor como cliente: es un consumidor final sin documento.`). Con alias, el lote tiene que ser de un solo receptor.

### Resultado esperado

- solo con CAE, cada receptor guardado con lo que usó su comprobante: documento, condición de IVA, nombre y domicilio
- en JSON, cada resultado con `clienteGuardado: { id, alias, nuevo }`: `nuevo: false` si el documento ya estaba guardado (no se cambian sus datos, se anota su último uso y se avisa; un receptor que se repite en el lote se guarda una vez)

### Errores comunes

Todos salen antes de emitir, con `BATCH_VALIDATION_ERROR` y el código de cada comprobante en su índice (`detalles.comprobantes[].codigo`), y no se emite ninguno:

- un alias inválido o de otro cliente, el mismo alias para dos receptores o un receptor con dos alias (un CUIT y un CUIL con el mismo número son el mismo receptor): `INPUT_VALIDATION_ERROR`
- con la clave `guardarCliente` en el comprobante, o con alias en `--guardar-cliente`: un comprobante con la clave `cliente`, una nota sobre un asociado o un consumidor final sin documento, `INPUT_VALIDATION_ERROR`
- `--cliente` y `--guardar-cliente` juntos en la línea de comandos no llegan al lote: `INPUT_VALIDATION_ERROR`, aunque el cliente no exista

## Caso de automatización

### Cuándo usarlo

Cuando querés consumir ARCLI desde un script o pipeline.

### Requisitos

- salida estructurada
- un formato fácil de parsear

### Comando

```bash
arcli fb -m 1 --cs --consumidor-final --emitir --json --bruto
```

### Ejemplo con `jq`

Cuando querés encadenar la salida con otros scripts, lo más práctico es combinar `--json` con `jq`:

```bash
arcli fb -m 1 --cs --consumidor-final --emitir --json \
  | jq '{estado, cae, comprobante, atajo, solicitud}'
```

### Resultado esperado

- JSON estable para scripts
- acceso directo a campos como `estado`, `cae`, `atajo` o `solicitud`

### Errores comunes

- intentar parsear la salida humana
- asumir que `--json` devuelve exactamente lo mismo que el modo texto
