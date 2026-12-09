[← Documentación](README.md)

# Lotes, JSON y automatización

Para emitir desde un script, una planilla o un sistema propio: datos en JSON con `--cargar`, varios comprobantes en un lote y salida `--json` estable. El formato completo está en [entrada y salida](input-output.md). Si lo usás con un asistente de IA, ver [automatizar con IA](automatizar-con-ia.md).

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

- en texto: un recuadro por ítem, con su lugar en el título (`Factura C · 3 de 7`), en la vista previa y en la emisión; el PDF y los avisos de cada uno llevan el mismo rótulo
- en una terminal, sin `--json`, `--emitir` ni `--previsualizar` y con más de un ítem: la [vista del lote](#la-vista-del-lote-en-la-terminal), un comprobante por vez, donde sacás los que no querés emitir antes de `¿Emitimos?`
- en JSON: un array de resultados con `indice`, `comprobante` y `atajo` (también con un solo elemento); con `--bruto`, cada uno suma `respuesta`

### Errores comunes

- un ítem inválido hace fallar el lote completo
- asumir que hay resultados parciales cuando la validación corta antes

### La vista del lote en la terminal

Con un lote de más de un ítem en una terminal, y sin `--json`, `--emitir` ni `--previsualizar`, la vista previa muestra un comprobante por vez:

```text
(el recuadro de la vista previa, "Factura C · 3 de 7")

● ● ◉ ○ ● ● ●  3 de 7 · 6 se emiten

←→ otro comprobante · espacio no emitir · ⏎ seguir · esc salir
```

- `←` y `→` pasan de un comprobante a otro (no pasan del primero ni del último).
- `espacio` saca el comprobante actual del lote o lo vuelve a sumar. El sacado se ve atenuado y la tira dice `no se emite`.
- Las marcas de la tira, debajo del recuadro (con color, la del actual va en cian para encontrarla en un lote largo):

  | Marca | `ARCLI_ASCII=1` | Qué es              |
  | ----- | --------------- | ------------------- |
  | `●`   | `*`             | Se emite            |
  | `○`   | `-`             | Sacado: no se emite |
  | `◉`   | `[*]`           | El actual, se emite |
  | `◎`   | `[-]`           | El actual, sacado   |

- `⏎` (`enter`) sigue con los marcados: pregunta `¿Emitimos los 2 comprobantes en testing?` (con uno solo, por ese comprobante) y emite solo esos, en el orden del archivo. Sin ninguno marcado no sigue: dice `Marcá al menos uno para emitir.`
- `esc` sale sin emitir nada, como `No` en `¿Emitimos?`; `Ctrl+C` corta igual que ahí.
- Si el recuadro no entra en la terminal, `↑` y `↓` lo recorren. En una terminal muy baja se dejan de ver las líneas en blanco y, si hace falta, la de teclas.
- Al seguir, queda una línea con los elegidos, con rangos: `✔ Lote: se emiten 99 de 100: #1 a #49 y #51 a #100`. La vista se borra: el resultado vuelve a mostrar cada comprobante con sus avisos.

El resultado y el PDF de cada uno llevan su lugar en el archivo (`Factura C · 3 de 7`), aunque hayas sacado otros o el lote se haya cortado. Si el lote se corta, los sacados no quedan en `Sin procesar`: una línea aparte dice cuáles sacaste (ver [Validación y errores del lote](input-output.md#validación-y-errores-del-lote)). Sin terminal, con `--json`, `--emitir` o `--previsualizar` no hay vista: el lote sale entero, como siempre.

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
