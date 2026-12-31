[← Documentación](README.md)

# Entrada y salida

Contrato formal de entrada y salida de ARCLI.

Este documento asume el flujo descrito en [mental-model.md](mental-model.md) (`Input -> Validación -> Solicitud -> ARCA -> Output`, con prioridad `flags > JSON > config > defaults`) y se enfoca en el contrato concreto de cada formato.

## Formato de input: objeto

Cuando usás `--cargar`, ARCLI espera un objeto JSON o un array de objetos. En facturas A, B y C también una [planilla CSV](lotes-y-json.md#desde-una-planilla): cada fila es un comprobante de un lote.

```bash
arcli fc --cargar ./voucher.json
```

### Campos soportados

| Campo                 | Tipo             | Requerido                                        | Descripción                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------- | ---------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alicuotaIva`         | string, number   | no                                               | Alícuota de IVA: alias (`general`, `reducida`, `incrementada`, `cero`) o número (`0`, `2.5`, `5`, `10.5`, `21`, `27`); acepta `"10.5"` o `10.5`                                                                                                                                                                                                                                                                                                                                                                                 |
| `alicuotas`           | array            | no                                               | Varias alícuotas: `[{ "tasa": "general", "monto": 1210 }]`, monto con IVA incluido; con esto `montoTotal` es opcional                                                                                                                                                                                                                                                                                                                                                                                                           |
| `aliasCbu`            | string           | no                                               | Alias del CBU (facturas FCE)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `anulacion`           | boolean          | no                                               | NC/ND FCE de anulación                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `cbu`                 | string           | en facturas FCE, salvo `config.cbu`              | CBU del emisor (facturas FCE)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `cliente`             | string           | no                                               | Un cliente guardado (alias, documento o id, ver [Clientes](clientes.md#facturar-a-un-cliente-guardado)): completa documento, condición IVA, nombre y domicilio del receptor. No va con `tipoDocumento` ni `numeroDocumento`; `--cliente` en la línea de comandos gana                                                                                                                                                                                                                                                           |
| `comprobanteAsociado` | object           | no                                               | Comprobante asociado                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `concepto`            | string           | sí, salvo default por flags/config               | Concepto                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `codigoMoneda`        | string           | no                                               | Moneda: código ISO (`ARS`, `USD`, `UYU`…) o de ARCA (`PES`, `DOL`, `011`…)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cotizacionMoneda`    | number           | no                                               | Cotización de la moneda; en moneda extranjera, sin ella se usa la oficial de ARCA                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `cuenta`              | string           | no                                               | Una cuenta guardada (`arcli config agregar cuenta`), por nombre o CBU: van su CBU y su alias (facturas FCE). No va con `cbu` ni `aliasCbu`; en un lote, cada comprobante con la suya, y sin ella la predeterminada                                                                                                                                                                                                                                                                                                              |
| `mismaMoneda`         | boolean          | no                                               | El pago se cancela en la moneda extranjera                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `dia`                 | number           | no                                               | Deprecado: usá `vencimientoPago`. Vence el próximo día con ese número                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `emitir`              | boolean          | no                                               | Emisión real                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `fechaComprobante`    | string           | no                                               | Fecha del comprobante; vacía es la de hoy, con un aviso hasta la 3.0.0, que la va a rechazar                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `guardarCliente`      | boolean, string  | no                                               | Con CAE, guardar el receptor como cliente: `true` sin alias o el alias (ver [Guardar el cliente](cli-reference.md#guardar-el-cliente)); `--guardar-cliente` gana                                                                                                                                                                                                                                                                                                                                                                |
| `importeExento`       | number           | no                                               | Parte exenta del total (A y B)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `importeNoGravado`    | number           | no                                               | Parte no gravada del total (A y B)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ivaReceptor`         | string           | sí, salvo con CUIT (padrón) o default por config | Condición IVA del receptor; con CUIT y sin este campo, la del padrón                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `montoTotal`          | number           | sí, salvo con `alicuotas` o `items`              | Importe total                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `items`               | array            | no                                               | Los renglones del PDF, en lugar de `montoTotal`: `[{ "descripcion": "Remera", "cantidad": 2, "precioUnitario": 15000 }]`, con `codigo` y `unidad` (un texto, como `"kg"` u `"hora"`) opcionales. Uno [guardado](items.md#facturar-con-ítems-guardados) va como `{ "item": "remera", "cantidad": 2 }`, con `precioUnitario` opcional y sin `descripcion`, `codigo` ni `unidad`. En A y B el precio lleva el IVA incluido; el total es la suma; ARCA no los recibe. Ver [Ítems en A, B y C](validation-rules.md#ítems-en-a-b-y-c) |
| `periodoAsociado`     | object           | no                                               | `{ "desde": "01-09-2026", "hasta": "30-09-2026" }`; alternativa a `comprobanteAsociado` en notas comunes                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `numeroDocumento`     | number           | depende del tipo de documento                    | Número de documento                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pdf`                 | boolean          | no                                               | `true` genera el PDF y `false` no, como `--exportar-pdf` y `--sin-pdf`. Ver [PDF](pdf.md)                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `email`               | string, string[] | no                                               | A quién mandar el comprobante emitido, con su PDF: una dirección, varias separadas por coma o una lista. No va con `"pdf": false`. Ver [Email](email.md#mandar-un-comprobante)                                                                                                                                                                                                                                                                                                                                                  |
| `asunto`              | string           | no                                               | El asunto de ese email                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `descripcion`         | string           | no                                               | Detalle del comprobante en el PDF; ARCA no lo recibe                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `condicionVenta`      | string \| null   | no                                               | Condición de venta en el PDF (`contado`, `cuenta-corriente`… o un texto); `null` omite el valor de la config; ARCA no la recibe                                                                                                                                                                                                                                                                                                                                                                                                 |
| `receptorNombre`      | string           | no                                               | Nombre o razón social del receptor en el PDF; ARCA no lo recibe                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `receptorDomicilio`   | string           | no                                               | Domicilio del receptor en el PDF; ARCA no lo recibe                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `previsualizar`       | boolean          | no                                               | Preview sin emitir                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `puntoVenta`          | number           | no                                               | Punto de venta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `servicioDesde`       | string           | no                                               | Fecha inicio de servicio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `servicioHasta`       | string           | no                                               | Fecha fin de servicio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `vencimientoPago`     | string           | no                                               | Fecha de vencimiento del pago                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tipoDocumento`       | string           | no                                               | `consumidor-final`, `cuit`, `cuil`, `dni` o `pasaporte` (solo sus números)                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `transferencia`       | string           | no                                               | `sca` o `adc` (facturas FCE)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

### Claves desconocidas y tipos

Cada objeto se valida contra esta lista antes de mezclarlo con los flags y la config:

- **Una clave que no está en las tablas es un error** (`INPUT_VALIDATION_ERROR`) que la nombra y, si se parece a una válida o a un flag, sugiere la correcta: `"montototal"` → `montoTotal`, `"vencimiento"` → `vencimientoPago`, `"moneda"` → `codigoMoneda`. Vale también dentro de `comprobanteAsociado`, `periodoAsociado` y cada ítem de `alicuotas` y de `items`.
- **Un tipo incorrecto es un error**, no se descarta: `"puntoVenta": "3"` falla con "tiene que ser un número". Los números van sin comillas y los booleanos son `true` o `false`, no `"true"`. `null` tampoco vale (salvo en `condicionVenta`, donde omite el valor de la config): para no informar un campo, omití la clave. Solo aceptan texto o número la tasa de IVA (`alicuotaIva` y `tasa` en `alicuotas`) y la `unidad` de un ítem.
- **Las claves de fecha aceptan fechas relativas**, con las mismas reglas que sus flags: `hoy`, `ayer`, `mañana`, `+N` y `-N` (N días desde hoy) en `fechaComprobante`, `vencimientoPago`, `servicioDesde`, `servicioHasta`, `comprobanteAsociado.fecha` y `periodoAsociado`; `mes-actual` y `mes-pasado` solo en `servicioDesde`/`servicioHasta` y `periodoAsociado.desde`/`hasta`, donde dan el día 1 del mes en desde y el último día en hasta (`{"servicioDesde": "mes-pasado", "servicioHasta": "mes-pasado", "vencimientoPago": "+10"}`). La salida muestra la fecha resuelta. Detalle en [Fechas relativas](validation-rules.md#fechas-relativas).
- En un lote, cada ítem se valida por separado y el error sale en `BATCH_VALIDATION_ERROR` con su índice (ver [abajo](#validación-y-errores-del-lote)). Un array vacío también es error.
- Los avisos de `avisos` nombran la clave del JSON cuando el dato vino de `--cargar`, y el flag cuando vino de un flag: por ejemplo, `"descripcion"` o `"receptorNombre"` sin PDF, `"dia"` (deprecada) o `"descripcion"` con `"items"`.

Con un solo comprobante, en todas las familias (también la `E`), `detalles.campos` lista cada problema con su ruta en el JSON:

```json
{
  "codigo": "INPUT_VALIDATION_ERROR",
  "detalles": {
    "campos": [
      {
        "mensaje": "\"puntoVenta\" tiene que ser un número y llegó el texto \"3\". Escribilo sin comillas.",
        "ruta": ["puntoVenta"]
      },
      { "mensaje": "La clave \"vencimiento\" no existe: ¿quisiste decir \"vencimientoPago\"?", "ruta": ["vencimiento"] }
    ]
  },
  "error": "En el JSON de `--cargar`: ...",
  "sugerencia": null
}
```

### Flags y claves del JSON

Los nombres de las claves no siempre coinciden con los flags. Si pasás las dos cosas, gana el flag, que además puede descartar otros datos del archivo: ver [Datos del JSON que un flag descarta](validation-rules.md#datos-del-json-que-un-flag-descarta).

| Flag                                                                         | Clave del JSON                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `--monto`, `-m`                                                              | `montoTotal`                                                                   |
| `--item` (repetido)                                                          | `items: [{ "codigo", "descripcion", "cantidad", "precioUnitario", "unidad" }]` |
| `--item "@remera\|2"`, un ítem guardado                                      | `items: [{ "item", "cantidad", "precioUnitario" }]`                            |
| `--alicuota TASA`                                                            | `alicuotaIva`                                                                  |
| `--alicuota TASA:MONTO` (repetido)                                           | `alicuotas: [{ "tasa", "monto" }]`                                             |
| `--exento`                                                                   | `importeExento`                                                                |
| `--nogravado`                                                                | `importeNoGravado`                                                             |
| `--dia`                                                                      | `dia`                                                                          |
| `--punto-venta`, `--pv`                                                      | `puntoVenta`                                                                   |
| `--fecha`                                                                    | `fechaComprobante`                                                             |
| `--concepto`, `--cs`, `--cp`, `--csp`                                        | `concepto`                                                                     |
| `--moneda`, `--mda`                                                          | `codigoMoneda`                                                                 |
| `--cotizacion-moneda`, `--cm`                                                | `cotizacionMoneda`                                                             |
| `--misma-moneda`                                                             | `mismaMoneda`                                                                  |
| `--cliente`                                                                  | `cliente`                                                                      |
| `--guardar-cliente`                                                          | `guardarCliente`                                                               |
| `--cuit`, `--cuil`, `--dni`, `--pasaporte`, `--consumidor-final`, `--cfinal` | `tipoDocumento` y `numeroDocumento`                                            |
| `--iva-receptor`, `--ir`, `--ir-*`                                           | `ivaReceptor`                                                                  |
| `--servicio-desde`, `--sd`                                                   | `servicioDesde`                                                                |
| `--servicio-hasta`, `--sh`                                                   | `servicioHasta`                                                                |
| `--vencimiento`, `--vto`                                                     | `vencimientoPago`                                                              |
| `--ac`                                                                       | `comprobanteAsociado.atajo`                                                    |
| `--at`                                                                       | `comprobanteAsociado.tipo`                                                     |
| `--apv`, `--asociado-punto-venta`                                            | `comprobanteAsociado.puntoVenta`                                               |
| `--ar`                                                                       | `comprobanteAsociado.numero`                                                   |
| `--acuit`                                                                    | `comprobanteAsociado.cuit`                                                     |
| `--afecha`                                                                   | `comprobanteAsociado.fecha`                                                    |
| `--periodo-desde`, `--pd`                                                    | `periodoAsociado.desde`                                                        |
| `--periodo-hasta`, `--ph`                                                    | `periodoAsociado.hasta`                                                        |
| `--cbu`                                                                      | `cbu`                                                                          |
| `--alias`                                                                    | `aliasCbu`                                                                     |
| `--cuenta`                                                                   | `cuenta`                                                                       |
| `--transferencia`                                                            | `transferencia`                                                                |
| `--anulacion`                                                                | `anulacion`                                                                    |
| `--exportar-pdf`, `--pdf` / `--sin-pdf`                                      | `pdf: true` / `pdf: false`                                                     |
| `--email`                                                                    | `email`                                                                        |
| `--asunto`                                                                   | `asunto`                                                                       |
| `--descripcion`                                                              | `descripcion`                                                                  |
| `--condicion-venta`, `--cv`                                                  | `condicionVenta`                                                               |
| `--sin-condicion-venta`                                                      | `condicionVenta: null`                                                         |
| `--receptor-nombre`                                                          | `receptorNombre`                                                               |
| `--receptor-domicilio`                                                       | `receptorDomicilio`                                                            |
| `--emitir`                                                                   | `emitir`                                                                       |
| `--previsualizar`                                                            | `previsualizar`                                                                |

### Objeto `comprobanteAsociado`

| Campo        | Tipo   | Requerido     | Descripción                                                                                                  |
| ------------ | ------ | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `atajo`      | string | sí\*          | Atajo del comprobante asociado                                                                               |
| `cuit`       | string | no            | CUIT del comprobante asociado; por defecto, el emisor                                                        |
| `fecha`      | string | no            | Fecha del comprobante asociado; en NC/ND FCE, si falta, se toma de ARCA                                      |
| `numero`     | number | sí para notas | Número del comprobante asociado                                                                              |
| `puntoVenta` | number | no            | Punto de venta del comprobante asociado; por defecto, el de la nota. Obligatorio si `cuit` es de otro emisor |
| `tipo`       | number | sí\*          | Tipo ARCA del comprobante asociado                                                                           |

\* Hay que informar `atajo` o `tipo`, pero no hace falta enviar ambos.

### Ejemplo de input simple

```json
{
  "concepto": "servicios",
  "codigoMoneda": "ARS",
  "cotizacionMoneda": 1,
  "emitir": false,
  "ivaReceptor": "responsable-inscripto",
  "montoTotal": 15000,
  "numeroDocumento": 20168598204,
  "puntoVenta": 3,
  "tipoDocumento": "cuit"
}
```

### Ejemplo con asociado

```json
{
  "comprobanteAsociado": {
    "atajo": "fa",
    "cuit": "20333333334",
    "numero": 120,
    "puntoVenta": 3
  },
  "concepto": "servicios",
  "ivaReceptor": "responsable-inscripto",
  "montoTotal": 5000,
  "numeroDocumento": 20168598204,
  "tipoDocumento": "cuit"
}
```

## Factura de exportación (E)

La factura `E` (`arcli fe` o `arcli factura e`) y sus notas de crédito y débito (`arcli nce`, `arcli nde`) no comparten el JSON de facturación: no tiene concepto, IVA ni receptor con documento, y `--cargar` acepta **un objeto, nunca un array** (el lote de exportación no está soportado y responde `INPUT_VALIDATION_ERROR`). Una clave desconocida o un tipo incorrecto es error, con los mismos mensajes que en [A, B y C](#claves-desconocidas-y-tipos): qué llegó y, si hay una clave parecida, cuál es, también dentro de `items` y `comprobanteAsociado`, con cada problema en `detalles.campos`. Si el JSON no es un objeto, o trae `monto` y `montoTotal` juntos, `detalles` es `null`.

### Input de `--cargar`

| Campo                                       | Tipo              | Requerido                         | Descripción                                                                                                                                                                                                                                                                |
| ------------------------------------------- | ----------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receptorNombre`                            | string            | sí, salvo con un cliente guardado | Nombre del cliente del exterior, como en A, B y C                                                                                                                                                                                                                          |
| `receptorDomicilio`                         | string            | sí, salvo con un cliente guardado | Domicilio del cliente                                                                                                                                                                                                                                                      |
| `cliente`                                   | string            | no                                | Un cliente guardado del exterior (alias o id): completa nombre, domicilio, país, CUIT del país e ID impositivo. Hasta la 3.0, si no es un cliente guardado es el nombre, con un aviso de deprecado: usá `receptorNombre`                                                   |
| `guardarCliente`                            | boolean \| string | no                                | Con CAE, guardar el receptor como cliente: `true` sin alias o el alias; `--guardar-cliente` gana                                                                                                                                                                           |
| `domicilioCliente`                          | string            | no                                | Deprecada hasta la 3.0, con un aviso: usá `receptorDomicilio`                                                                                                                                                                                                              |
| `paisDestino`                               | string \| number  | sí                                | Código de ARCA o nombre del país (`212`, `"Estados Unidos"`)                                                                                                                                                                                                               |
| `montoTotal`                                | number            | sí, sin `items`                   | Deprecada: se saca en la 3.0.0, con `monto`, y el total sale de `items`. Hasta entonces anda, con un aviso en `avisos` y en `deprecado` que dice qué `items` usar; las dos juntas son un error. Con `items` es opcional: el total es su suma y, si va, tiene que coincidir |
| `numero`                                    | number            | no                                | Por defecto, el siguiente al último de ese tipo en el punto de venta, que ARCLI consulta en WSFEX                                                                                                                                                                          |
| `actividad`                                 | number            | no                                | Código de la tabla de actividades de WSFEX. Si falta, sale de `exportacion.actividad`; sin ninguna, la `E` va sin actividad                                                                                                                                                |
| `items`                                     | array             | no                                | Renglones (ver abajo). Sin ítems va uno solo con `descripcion` por el total                                                                                                                                                                                                |
| `idImpositivo`                              | string            | no                                | ID impositivo del cliente en su país                                                                                                                                                                                                                                       |
| `cuitPais`                                  | number            | no                                | CUIT del país del cliente; si falta sale de la tabla de ARCA, y si la tabla no trae el destino va solo `idImpositivo` (1580)                                                                                                                                               |
| `tipoExpo`                                  | `1` \| `2` \| `4` | no                                | `2` servicios (por defecto), `1` bienes, `4` otros                                                                                                                                                                                                                         |
| `incoterm`, `descripcionIncoterm`           | string            | no                                | Código y descripción del incoterm (`FOB`, `CIF`…)                                                                                                                                                                                                                          |
| `idioma`                                    | number            | no                                | `1` español (por defecto), `2` inglés, `3` portugués                                                                                                                                                                                                                       |
| `formaPago`                                 | string            | no                                | Por defecto `Transferencia Internacional`                                                                                                                                                                                                                                  |
| `permisos`, `permisoExistente`              | string[], boolean | no                                | IDs de permiso de embarque y si ya están informados en ARCA; solo con `tipoExpo: 1`                                                                                                                                                                                        |
| `idSolicitud`                               | number            | no                                | ID de la solicitud; si falta se pide a WSFEX                                                                                                                                                                                                                               |
| `puntoVenta`                                | number            | no                                | Por defecto, el de la config                                                                                                                                                                                                                                               |
| `fechaComprobante`, `fechaPago`             | string            | no                                | Formato argentino: `27/10/2026`, `27-10-26` o solo día y mes, o `hoy`, `ayer`, `mañana`, `+N`, `-N`. `fechaComprobante` vacía es la de hoy, con un aviso hasta la 3.0.0. `fechaPago` no va en bienes (`tipoExpo: 1`): se ignora con un aviso                               |
| `codigoMoneda`, `cotizacionMoneda`          | string, number    | no                                | `USD` viaja como `DOL` (por defecto); sin cotización se usa la de aduana que publica ARCA; escrita, hasta 6 decimales y distinta de 1 en moneda extranjera                                                                                                                 |
| `mismaMoneda`                               | boolean           | no                                | Pago en la misma moneda extranjera (`CanMisMonExt` en `S`). No cambia la cotización: sale de `cotizacionMoneda` o, sin ella, de la de aduana                                                                                                                               |
| `observaciones`, `observacionesComerciales` | string            | no                                | Van a `Obs` y `Obs_comerciales`                                                                                                                                                                                                                                            |
| `descripcion`                               | string            | no                                | Descripción del renglón único cuando no hay `items`; por defecto `Según detalle`                                                                                                                                                                                           |
| `pdf`, `emitir`, `previsualizar`            | boolean           | no                                | Igual que en el resto de los comprobantes: `"previsualizar": false` no emite, decide la config (y en una terminal pregunta)                                                                                                                                                |
| `email`                                     | string, string[]  | no                                | Igual que en el resto de los comprobantes                                                                                                                                                                                                                                  |
| `asunto`                                    | string            | no                                | Igual que en el resto de los comprobantes                                                                                                                                                                                                                                  |
| `comprobanteAsociado`                       | object            | notas                             | Solo en `nce` y `nde`: el comprobante que ajusta la nota (ver abajo). En `fe` es un error                                                                                                                                                                                  |

Cada ítem:

| Campo            | Tipo             | Requerido | Descripción                                                                                                                      |
| ---------------- | ---------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `cantidad`       | number           | sí        | `Pro_qty`, mayor a 0, con hasta 6 decimales                                                                                      |
| `descripcion`    | string           | sí        | `Pro_ds`                                                                                                                         |
| `precioUnitario` | number           | sí        | `Pro_precio_uni`, 0 o más, con hasta 6 decimales; negativo solo con la unidad `99` o `97`. El total del renglón lo calcula ARCLI |
| `codigo`         | string           | no        | `Pro_codigo`                                                                                                                     |
| `unidad`         | string \| number | no        | Código de ARCA, [nombre común](validation-rules.md#unidades-comunes) o de la tabla (`7`, `"kg"`); `99` y `97`, abajo             |

Un [ítem guardado](items.md#facturar-con-ítems-guardados) va con `item` (alias, descripción entera o id) y `cantidad`, y `precioUnitario` si querés otro precio: `{ "item": "consultoria", "cantidad": 10 }`. `descripcion`, `codigo` y `unidad` salen del guardado: con `item` son un error.

Un descuento va con `"unidad": 99` y el importe en negativo (`"cantidad": 1, "precioUnitario": -10`), y una seña o anticipo con `"unidad": 97`, con cualquier signo, como en [`--item`](cli-reference.md#ítems). ARCA los recibe con `Pro_qty` y `Pro_precio_uni` en 0 y el importe en `Pro_total_item`, y así salen en `exportacion.items` (`cantidad` y `precioUnitario` en 0, el importe en `total`).

`comprobanteAsociado` usa las mismas claves que en A, B y C:

| Campo        | Tipo   | Requerido | Descripción                                                           |
| ------------ | ------ | --------- | --------------------------------------------------------------------- |
| `numero`     | number | sí        | Número del comprobante asociado                                       |
| `puntoVenta` | number | no        | Por defecto, el punto de venta de la nota                             |
| `atajo`      | string | no        | `fe` (por defecto), `nde` o `nce`                                     |
| `tipo`       | number | no        | `19`, `20` o `21`; si va con `atajo`, tienen que coincidir            |
| `cuit`       | string | no        | Solo puede ser el CUIT emisor (error 2031 de ARCA)                    |
| `fecha`      | string | no        | No se usa: la fecha sale de ARCA. Si viene, sale un aviso en `avisos` |

En una nota, `receptorNombre`, `receptorDomicilio`, `paisDestino`, `actividad` y la moneda salen del asociado si faltan, y `fechaPago`, `mismaMoneda` y `permisoExistente` son un error, porque ARCA los rechaza en las notas. `permisos` es opcional en las notas de bienes (`tipoExpo: 1`) y va sin `permisoExistente`.

```json
{
  "items": [{ "descripcion": "Ajuste de precio", "cantidad": 1, "precioUnitario": 500 }],
  "comprobanteAsociado": { "atajo": "fe", "puntoVenta": 4, "numero": 1 },
  "previsualizar": true
}
```

Una factura:

```json
{
  "receptorNombre": "ACME LLC",
  "receptorDomicilio": "123 Main St",
  "paisDestino": 212,
  "actividad": 620100,
  "tipoExpo": 2,
  "incoterm": "FOB",
  "items": [
    {
      "codigo": "001",
      "descripcion": "Servicios de consultoría",
      "cantidad": 1,
      "precioUnitario": 1000,
      "unidad": "unidades"
    },
    { "codigo": "002", "descripcion": "Soporte", "cantidad": 2, "precioUnitario": 250, "unidad": "unidades" }
  ],
  "previsualizar": true,
  "pdf": true
}
```

### Output JSON

Es el mismo resumen que A, B y C (`atajo`, `cae`, `estado`, `errores`, `observaciones`, `pdf`…) con `atajo: "fe"` y `tipoArca: 19` (`nce` y `21`, `nde` y `20` en las notas), y `numero`, también en la vista previa: el de `numero` o, si falta, el siguiente que ARCLI consulta en WSFEX. Suma un bloque `exportacion` con lo que WSFEX tiene y `wsfe` no. `solicitud` es el `Cmp` de WSFEX, con los nombres de ARCA.

```json
{
  "atajo": "fe",
  "cae": "86120020284412",
  "comprobante": "Factura de exportación E",
  "estado": "aprobado",
  "exportacion": {
    "actividad": [620100],
    "cliente": "ACME LLC",
    "comprobanteAsociado": null,
    "cuitPaisCliente": 55000002126,
    "destino": { "codigo": 212, "nombre": "ESTADOS UNIDOS" },
    "domicilioCliente": "123 Main St",
    "formaPago": "Transferencia Internacional",
    "idImpositivo": null,
    "idioma": 1,
    "incoterm": null,
    "incotermDescripcion": null,
    "items": [
      {
        "cantidad": 1,
        "codigo": "001",
        "descripcion": "Servicios de consultoría",
        "precioUnitario": 1000,
        "total": 1000,
        "unidad": "unidades",
        "unidadCodigo": 7
      }
    ],
    "mismaMoneda": false,
    "permisos": [],
    "tipoExpo": 2,
    "verificacionPermisos": []
  },
  "solicitud": { "Cbte_Tipo": 19, "Imp_total": 1500 },
  "tipoArca": 19
}
```

`exportacion.comprobanteAsociado` es `null` en la factura. En las notas trae el comprobante que ajustan, con la fecha y el total que devolvió ARCA:

```json
{
  "comprobanteAsociado": {
    "atajo": "fe",
    "fecha": "20261030",
    "numero": 1,
    "puntoVenta": 4,
    "tipoArca": 19,
    "total": 1500
  }
}
```

En las notas, `solicitud` lleva `Cmps_asoc` con el asociado y `Permiso_existente` vacío (con `Permisos` solo si la nota de bienes los informa), y no lleva `Fecha_pago` ni `CanMisMonExt`. La factura de bienes (`tipoExpo: 1`) tampoco lleva `Fecha_pago`: ARCA la rechaza (error 1673). La factura en pesos (`PES`) no lleva `CanMisMonExt`: ARCA pide que no se informe (error 1605). Si la tabla de ARCA no trae CUIT para el destino y no se pasa `--cuit-pais`, `solicitud` no lleva `Cuit_pais_cliente` y `exportacion.cuitPaisCliente` es `null`: la `E` va solo con el ID impositivo (error 1580).

`exportacion.destino.nombre`, `exportacion.incotermDescripcion` y `exportacion.items[].unidad` salen de las tablas de WSFEX; si la tabla no trae el nombre, quedan en `null` y el código numérico sigue disponible. Si una tabla no respondió (sale en `avisos`), solo `unidad` queda en `null`: sin la de países o sin la descripción del incoterm, la vista previa corta. `exportacion.actividad` lista los códigos de actividad informados en `solicitud.Actividades` (de `--actividad` o de `exportacion.actividad`); sin actividad, `solicitud` no trae `Actividades` y la lista va vacía y `exportacion.mismaMoneda` indica si el pago se cancela en la misma moneda extranjera (`solicitud.CanMisMonExt` en `S`).

Una actividad que no está en la tabla de actividades de WSFEX es `INPUT_VALIDATION_ERROR` antes de ir a ARCA, porque ARCA la rechaza (error 2105). En `arcli factura e`, los flags de A, B y C que se saltean salen en `avisos`. En la factura, `solicitud` no trae `Cmps_asoc` ni `Opcionales`: ARCA rechaza esos bloques vacíos (error 1820 el primero).

`solicitud` no incluye `Permisos` cuando el comprobante no informa permisos de embarque: ARCA rechaza ese campo (error 1720) si `Permiso_existente` es `N`. En las exportaciones de servicios (`tipoExpo: 2`) y otros (`tipoExpo: 4`) ARCA exige ese campo **vacío** (error 1550), así que `solicitud.Permiso_existente` sale `""` y los permisos de embarque no se admiten.

`exportacion.verificacionPermisos` trae lo que contestó ARCA (`FEXCheck_Permiso`) de cada permiso de embarque, consultado antes de la vista previa: `[{ "permiso": "26001EC01000123A", "estado": "valido" }]`. `estado` es `valido` (ARCA contestó `OK`) o `sin-verificar` (la consulta falló o ARCA no contestó ni `OK` ni `NO`; el motivo va en `avisos`). Sin permisos es `[]`. Si ARCA contesta `NO`, el comando termina en `INPUT_VALIDATION_ERROR` con `detalles.permisos` (los permisos que ARCA no reconoce) y no se emite. En testing ARCA contesta `OK` a cualquier permiso: no lo compara con la Aduana.

## Formato de input: batch

Si el archivo contiene un array, ARCLI procesa un lote del mismo comando. **Un array es siempre un lote, aunque tenga un solo elemento**: la salida `--json` es un array y los errores son `BATCH_VALIDATION_ERROR` / `BATCH_EMISSION_ERROR` con el índice. Un objeto suelto es un solo comprobante: sale un objeto y los errores son los de siempre (`INPUT_VALIDATION_ERROR`, etc.).

```json
[
  {
    "concepto": "servicios",
    "ivaReceptor": "consumidor-final",
    "montoTotal": 1000,
    "numeroDocumento": 0,
    "tipoDocumento": "consumidor-final"
  },
  {
    "concepto": "servicios",
    "ivaReceptor": "responsable-inscripto",
    "montoTotal": 2000,
    "numeroDocumento": 20168598204,
    "tipoDocumento": "cuit"
  }
]
```

### Validación y errores del lote

**Antes de emitir el primer comprobante, ARCLI valida todos los del lote**: la forma del JSON, las consultas a ARCA que se hacen antes de emitir (IVA receptor desde el padrón, cotización oficial) y las reglas de negocio (IVA receptor por letra, fechas, FCE, montos…).

- Si alguno es inválido o falla su consulta, **no se emite ninguno** y el error `BATCH_VALIDATION_ERROR` lista **todos** los ítems con problemas, con su índice (desde 1), el motivo y los mismos `codigo` y `sugerencia` que daría ese comprobante solo. Con `TRANSIENT_ERROR` no hay nada que corregir en el archivo: esperá y reintentá. Con `UNEXPECTED_ERROR` tampoco, y si es la red alcanza con reintentar; pero si `error` habla del certificado o del login (`cms.cert.untrusted`, `LoginFault`), no reintentes: revisá el certificado. Si el error de ese comprobante solo traería `detalles.codigoCausa` (falló una consulta a ARCA), el ítem trae `codigoCausa` con el mismo valor; puede ser `UNEXPECTED_ERROR`, por ejemplo sin red. Los demás `detalles` no van. Si `--cargar` trajo una [planilla](lotes-y-json.md#desde-una-planilla), el ítem suma `fila`, la que se ve al abrirla (la 1 es la de los títulos). Un ítem con el documento del receptor o el punto de venta inválido no consulta a ARCA; los demás sí, para listar todo junto.
- Si la emisión se corta a mitad del lote (red, ARCA), ARCLI **muestra primero los comprobantes ya procesados** (en texto, con el [resumen del lote](lotes-y-json.md#el-resultado-del-lote-en-texto) arriba), con su PDF si corresponde (según `pdf` o `--exportar-pdf`, igual que en un lote completo; en `--json`, cada uno con su campo `pdf`), y después el error `BATCH_EMISSION_ERROR`, que indica en qué ítem falló y cuáles quedaron sin procesar. **No vuelvas a cargar los ya emitidos** (los que tienen CAE). Si viene `detalles.sinConfirmar`, el que falló puede haberse emitido igual: verificalo con el comando que trae `error` antes de reintentarlo; `detalles.numero` es el número que se le pidió a ARCA y `detalles.pendiente`, su id en los pendientes de esta computadora. En A, B y C, que ese número figure no alcanza: compará el receptor y el total ([por qué](#emisión-sin-confirmar)). Si no viene, el que falló no se emitió y está en `detalles.sinProcesar`. Después reintentá los de `sinProcesar`. `detalles.codigoCausa` es el `codigo` que daría solo el comprobante que falló, por ejemplo `EMISSION_UNCERTAIN`, `TRANSIENT_ERROR` o `UNEXPECTED_ERROR` (sin red). `sugerencia` dice qué hacer con el lote y es la misma que muestra el panel; la de la causa no se copia. Con una planilla, `detalles` suma `fila`, la de `fallo`, y en `error` y `sugerencia` cada uno se nombra por su fila y no por su `#`. En `error`, tres o más sin procesar salen como rango (`Sin procesar: #3 a #100 (98).`); `detalles.sinProcesar` trae siempre la lista completa.
- Si sacaste comprobantes en la [vista del lote](lotes-y-json.md#la-vista-del-lote-en-la-terminal) (solo en la terminal, sin `--json`), no se emiten ni quedan sin procesar: `Procesados: 1 de 2.` cuenta solo los que se iban a emitir, `Sin procesar` y `detalles.sinProcesar` no los traen, y una línea aparte los nombra (`No se emiten porque los sacaste: #2 a #5 (4).`). `detalles.total` sigue siendo el total del archivo.
- Si lo cortás con `Ctrl+C` (o con `SIGTERM`), sale el mismo error con lo emitido y lo que falta ([detalle](#cortar-mientras-se-emite)).

```json
{
  "codigo": "BATCH_VALIDATION_ERROR",
  "detalles": {
    "comprobantes": [
      { "codigo": "INPUT_VALIDATION_ERROR", "error": "Falta el dato: monto.", "indice": 2, "sugerencia": null },
      {
        "codigo": "INPUT_VALIDATION_ERROR",
        "error": "La factura B de $ 10.000.000 o más requiere identificar al consumidor final. Usá `--dni`, `--cuit`, `--cuil` o `--pasaporte`.",
        "indice": 3,
        "sugerencia": null
      },
      {
        "codigo": "INPUT_VALIDATION_ERROR",
        "error": "...",
        "indice": 4,
        "sugerencia": null,
        "codigoCausa": "UNEXPECTED_ERROR"
      }
    ]
  },
  "error": "3 de 4 comprobantes del lote tienen errores. No se emitió ninguno.\n\n#2: ...",
  "sugerencia": null
}
```

```json
{
  "codigo": "BATCH_EMISSION_ERROR",
  "detalles": {
    "procesados": 2,
    "fallo": 3,
    "sinProcesar": [4],
    "sinConfirmar": 3,
    "numero": 44,
    "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10",
    "total": 4,
    "codigoCausa": "EMISSION_UNCERTAIN"
  },
  "error": "El lote se interrumpió en el comprobante #3: ...\nProcesados: 2 de 4.\nSin procesar: #4.\nEl #3 puede haberse emitido.",
  "sugerencia": "Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. El #3 quedó entre los pendientes de esta computadora: no lo vuelvas a cargar. Con `arcli pendientes reintentar 3f0c1f5e --testing` lo buscamos en ARCA y, si no está emitido, te preguntamos antes de emitirlo (con `--json` o sin terminal, solo se emite si sumás `--emitir`). Después reintentá únicamente los que quedaron sin procesar."
}
```

Si antes de mandar el primero ARCA dice que [una venta igual ya está emitida](#una-venta-igual-que-ya-está-emitida), **no se manda ninguno**: `procesados` es `0`, `codigoCausa` es `EMISSION_UNCERTAIN` y `ventasIguales` trae cada una, con su lugar en el archivo, su número y su CAE. `fallo`, `sinConfirmar`, `numero` y `pendiente` son los de la primera:

```json
{
  "codigo": "BATCH_EMISSION_ERROR",
  "detalles": {
    "procesados": 0,
    "fallo": 2,
    "sinProcesar": [1, 3],
    "sinConfirmar": 2,
    "numero": 42,
    "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10",
    "ventasIguales": [
      { "cae": "75000000000001", "indice": 2, "numero": 42, "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10" }
    ],
    "total": 3,
    "codigoCausa": "EMISSION_UNCERTAIN"
  },
  "error": "No se mandó ninguno. Ya está emitida una venta igual a una del lote, que había quedado sin confirmar.\n\n#2: la factura C 00003-00000042 (CAE 75000000000001)",
  "sugerencia": "Si es la misma, ya está emitida: sacala del archivo. Si es otra venta, repetí el comando y salen todas."
}
```

Con un solo comprobante (sin lote) los errores son los de siempre.

### Revisar sin emitir

`--revisar` corre la misma validación que antes de emitir (la de arriba, con las consultas a ARCA que se hacen antes de emitir) y **nunca emite**: ni con `"emitir": true` en el archivo, ni con `--emitir` en la config (`emitirPorDefecto`), ni pregunta. Está en todos los comandos de comprobante: con un lote de `--cargar`, con un objeto o con los flags. La E y sus notas no aceptan lotes: revisan un objeto o los flags.

Con `--json` sale siempre un solo objeto en stdout, también si hay errores (no sale `BATCH_VALIDATION_ERROR` en stderr):

```json
{
  "resumen": { "validos": 1, "conAvisos": 1, "conErrores": 1 },
  "comprobantes": [
    { "indice": 1, "estado": "valido", "avisos": [], "errores": [] },
    {
      "indice": 2,
      "estado": "con-avisos",
      "avisos": ["La fecha del comprobante (25/11/2026) es futura: ..."],
      "errores": []
    },
    {
      "indice": 3,
      "estado": "con-errores",
      "avisos": [],
      "errores": [
        {
          "codigo": "INPUT_VALIDATION_ERROR",
          "error": "El monto \"0\" no es válido: tiene que ser mayor a 0.",
          "sugerencia": null
        }
      ]
    }
  ]
}
```

| Campo                    | Qué es                                                                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resumen`                | Cuántos hay de cada `estado`: `validos`, `conAvisos` y `conErrores` no se pisan y suman el total                                                                                                           |
| `comprobantes`           | Uno por comprobante, en el orden del archivo. Un objeto o los flags son uno solo, con `indice` 1                                                                                                           |
| `comprobantes[].indice`  | Su lugar en el archivo, desde 1                                                                                                                                                                            |
| `comprobantes[].estado`  | `valido` (sin avisos ni errores), `con-avisos` (se puede emitir; leé los avisos) o `con-errores` (no se emitiría)                                                                                          |
| `comprobantes[].avisos`  | Los mismos avisos que muestra la vista previa. Un comprobante con errores no trae avisos: la validación corta en su primer error                                                                           |
| `comprobantes[].fila`    | Solo con una [planilla](lotes-y-json.md#desde-una-planilla): su fila, como se ve al abrirla                                                                                                                |
| `comprobantes[].errores` | Lo mismo que un ítem de `BATCH_VALIDATION_ERROR` sin `indice`: `codigo`, `error`, `sugerencia` y, si falló una consulta a ARCA, `codigoCausa` ([detalle](#validación-y-errores-del-lote))                  |
| `avisos`                 | Solo si hay avisos que no son de un comprobante, como el del certificado por vencer o una columna de la planilla que no se usa: van una vez acá y no cambian el `estado` de ninguno. En texto salen aparte |

Sale con 0 si ninguno tiene errores (los avisos no son errores) y con 1, el de un lote inválido, si alguno tiene. Un problema que no es de un comprobante sale como siempre, con su error en stderr y nada en stdout: el archivo que no existe o no es JSON, un array en la E, un flag inválido, `"cliente"` con `"guardarCliente"`, y lo del entorno (la base de clientes ilegible o tomada, el login con ARCA o un token que WSFEX no acepta, la red, también la cotización oficial sin red, un servicio no autorizado, el certificado). Lo que depende de la entrada del comprobante (la validación, la cotización que ARCA no informa, el padrón, el asociado, un cliente guardado que no existe) va en sus `errores`; el padrón y el asociado, también si la consulta falló por la red: ese error trae `codigoCausa`, como en `BATCH_VALIDATION_ERROR`. En la E, una base de clientes que no se puede leer no corta: `--cliente` queda como el nombre del receptor, con un aviso, como al emitir. `--revisar` con `--emitir`, `--previsualizar`, `--exportar-pdf`, `--pdf`, `--guardar-cliente` o `--dejar-pendiente`, que solo sirven al emitir, es `INPUT_VALIDATION_ERROR`.

## Output humano

La salida humana está pensada para terminal y prioriza legibilidad.

Incluye, según el caso:

- banner de entorno
- solicitud amigable
- estado visual del resultado
- paneles secundarios para `Observaciones`, `Eventos de ARCA`, `Errores` y `Sugerencias`
- panel `Respuesta bruta` al final, además de todo lo anterior, cuando se usa `--bruto` y hubo emisión real (en una previsualización no hay respuesta de ARCA y no se muestra)

### Estabilidad del contrato

La salida humana no debe tratarse como contrato estable para automatización. Para eso existe `--json`.

Una clave del JSON no cambia sin aviso. Antes de sacarla o de cambiarle el tipo, sigue funcionando y la respuesta suma `deprecado`: una lista de frases con qué pasa y qué usar. Solo aparece si esa respuesta trae algo deprecado, o si la entrada usó un flag o una clave de `--cargar` que se saca, nunca es un error y no se muestra en la terminal (el de la entrada sí, como aviso).

| Clave deprecada                                   | Dónde                      | Qué usar                                                                                                                       |
| ------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `Code`, `Msg` en `errores` y `eventos`            | emisión de A, B y C        | `codigo`, `mensaje`                                                                                                            |
| `code`, `message` en `errores` y `eventos`        | emisión de la factura E    | `codigo`, `mensaje`                                                                                                            |
| `puntoVenta` como objeto                          | `estado`                   | `puntoVentaDetalle`; en la 3.0.0 `puntoVenta` es un número                                                                     |
| `cuit` como número                                | `padron`, `fce obligado`   | Leelo como texto: en la 3.0.0 es un string                                                                                     |
| `detalles.errors`                                 | errores de ARCA            | `detalles.errores`, con `codigo` y `mensaje`                                                                                   |
| `code` y `msg` en `detalles.errores`              | errores de ARCA por `wsfe` | `codigo`, `mensaje`                                                                                                            |
| `--monto`, y `montoTotal` o `monto` en `--cargar` | factura E y sus notas      | `--item` o `items`: el total es su suma. El aviso dice cuál, con el monto escrito, y sale también en `avisos` y en la terminal |
| `comprobantesPorLista`                            | `config --json`            | `filasPorLista`, que trae el mismo valor                                                                                       |

Todas se sacan en la 3.0.0.

## Output JSON

### Caso simple

ARCLI serializa un resumen del resultado. Con `--bruto` se agrega además el campo `respuesta` (ver [abajo](#output-con---bruto)); el resto no cambia.

| Campo              | Tipo                                                             | Descripción                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------ | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `atajo`            | `string`                                                         | Atajo del comprobante                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `avisos`           | `string[]`                                                       | Avisos de ARCLI: régimen FCE, padrón, [uno igual hecho hace pocos días](validation-rules.md#un-comprobante-igual-a-otro-reciente), certificado por vencer, cotización oficial usada por defecto, fecha futura, cotización de la `E` fuera de rango, letras de la `E` que ARCA no guarda, caracteres que el PDF no pudo dibujar, tablas de WSFEX que no respondieron, clave `cotizacion` deprecada o flags salteados (ver [abajo](#aviso-del-certificado))                                                                                                                      |
| `cae`              | `string \| null`                                                 | CAE informado por ARCA                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `clienteGuardado`  | `object`, opcional                                               | Solo si se facturó a un cliente guardado (`--cliente` o la clave `cliente`), también en la vista previa y en la `E`: `{ "id": "…", "alias": "acme" }`, con `alias: null` si el cliente no tiene. Con `--guardar-cliente` (o la clave `guardarCliente`), solo con CAE y con `"nuevo"`: `true` si se guardó con esta emisión y `false` si ya estaba guardado (por su documento o, en la `E`, por el país y el ID impositivo, o el nombre); si el guardado falla o el comprobante no quedó guardado en esta computadora, la clave no sale. Sin cliente guardado, la clave no sale |
| `caeVencimiento`   | `string \| null`                                                 | Vencimiento del CAE                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `comprobante`      | `string`                                                         | Nombre visible del comprobante                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `deprecado`        | `string[]`, opcional                                             | Claves de esta respuesta, o flags y claves de la entrada, que se sacan en la 3.0.0 (ver [Estabilidad del contrato](#estabilidad-del-contrato))                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `emisor`           | `object`, opcional                                               | Con cuál de tus CUIT se factura, solo si tenés [más de uno](configuration.md#varios-cuit): `{ "alias": "estudio", "cuit": "30709965812", "razonSocial": null }`. También en la raíz de `--revisar` y de `pendientes reintentar`; ahí, además, en cada `comprobante`, que es lo mismo que da emitirlo. En un lote, que es un array, va en cada comprobante                                                                                                                                                                                                                      |
| `entorno`          | `"testing" \| "produccion"`                                      | Entorno en que se emitió o previsualizó                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `errores`          | `object[]`                                                       | Errores de ARCA, con `codigo` y `mensaje`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `estado`           | `"aprobado" \| "observado" \| "rechazado" \| "previsualizacion"` | Estado normalizado que arma ARCLI; `previsualizacion` en la vista previa, sin emitir                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `eventos`          | `object[]`                                                       | Eventos de ARCA, con `codigo` y `mensaje`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `guardadoLocal`    | `object \| null`                                                 | Si quedó guardado en esta computadora (ver [Guardado local](#guardado-local)): `{ "guardado": true }`, o `{ "guardado": false, "motivo": … }` si no se pudo; `null` en la vista previa y en un rechazo sin CAE                                                                                                                                                                                                                                                                                                                                                                 |
| `numero`           | `number \| null`                                                 | Número del comprobante emitido; `null` en una vista previa, salvo en la `E`, que ya trae el que va a llevar                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `observaciones`    | `string[]`                                                       | Observaciones amigables                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `observacion`      | `string \| null`                                                 | Observaciones unidas en una sola cadena                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pdf`              | `object`, opcional                                               | Solo si se intentó generar el PDF: `{ ruta }` o `{ error: { codigo, mensaje, sugerencia } }`. Ver [PDF](pdf.md#salida)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `email`            | `object`, opcional                                               | Solo si se pidió mandarlo: `{ para, enviado, error? }`, con `error` como el de `pdf`. `enviado` es `false` en la vista previa, en un rechazado y si no salió, y `null` si no se sabe (`EMAIL_UNCERTAIN`). Con algún destinatario que el servidor no aceptó, `true` y `error` dice cuál. Ver [Email](email.md#mandar-un-comprobante)                                                                                                                                                                                                                                            |
| `previsualizacion` | `boolean`                                                        | `true` si no hubo emisión real                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `puntoVenta`       | `number`                                                         | Punto de venta del comprobante                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `resultado`        | `string \| null`                                                 | Resultado original de ARCA, por ejemplo `A` o `R`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `solicitud`        | `object`                                                         | Solicitud enviada o previsualizada; si se emitió, con el número en `CbteDesde` y `CbteHasta`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `sugerencias`      | `string[]`                                                       | Sugerencias generadas por ARCLI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `tipoArca`         | `number`                                                         | Tipo ARCA del comprobante                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### Guardado local

Cada comprobante emitido con CAE se guarda en esta computadora (ver [Datos locales](configuration.md#datos-locales)). Si no se puede, la emisión no cambia (`cae`, `estado` y exit code son los de ARCA): `guardadoLocal` dice por qué, `avisos` trae el texto, que dice que el comprobante está emitido y no hay que repetirlo, y el mismo aviso sale en **stderr**. En un lote, stderr lo dice una sola vez, con la lista.

Antes de enviarlo a ARCA también se guarda, en la base de pendientes. Eso no cambia `guardadoLocal`: si no se pudo, o si después del CAE no se pudo anotar que salió, se emite igual, con el mismo resultado y exit code, y el motivo va en `avisos` y en stderr. Si esa base estaba dañada y se empezó otra, el aviso sale solo en stderr.

| `motivo`        | Qué pasó                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `base-tomada`   | Otro ARCLI tuvo la base tomada más de unos 35 s                                                                          |
| `solo-lectura`  | No se puede escribir en la carpeta de datos                                                                              |
| `disco-lleno`   | No hay lugar en el disco                                                                                                 |
| `danada`        | La base está dañada y no se pudo reponer                                                                                 |
| `version-nueva` | La base la actualizó un ARCLI más nuevo                                                                                  |
| `otra-base`     | La base de la carpeta es de otro CUIT o entorno                                                                          |
| `ruta-larga`    | En Windows, la ruta de la carpeta de datos es demasiado larga                                                            |
| `no-disponible` | No se pudo abrir la carpeta de datos, o el CUIT de la config no es válido                                                |
| `interrumpido`  | Dos señales (Ctrl+C o `SIGTERM`) mientras se guardaba: la emisión se entrega y ARCLI corta, sin PDF ni el resto del lote |
| `inesperado`    | Falló algo que no es de la base                                                                                          |

En un lote, después de la primera falla que no se arregla sola (todas menos `danada`, `interrumpido` e `inesperado`) el resto no se intenta y sale con el mismo `motivo`. Que la copia diaria no se pudo hacer, o que la base dañada se repuso desde una copia, va en `avisos` con `guardado: true`.

Con un cliente guardado, lo guardado queda vinculado al cliente, y después del CAE se anota su último uso (también si no se pudo guardar el comprobante; no si ARCA lo rechaza) y, en la E, el nombre de su país como lo trajo la tabla de ARCA. Si no se puede anotar, el aviso sale solo en **stderr**: el `--json`, el CAE y el exit code no cambian.

### Aviso del certificado

Si a alguno de los certificados configurados (de testing o de producción, el general o el de exportación, sin importar con cuál se trabaja) le quedan menos de 30 días, el aviso sale al principio del comando en **stderr** (stdout queda solo para el JSON) y, en los comandos de facturación, también como un texto más en `avisos`:

```json
{
  "avisos": [
    "El certificado de producción vence el 20/11/2026 (en 10 días). Renovalo: https://arcli.com.ar/empezar/certificado-testing/"
  ],
  "...": "..."
}
```

En texto sale solo el banner del principio, no se repite en el panel de avisos. Si ya venció el del entorno que se usa, no hay resultado: sale el error [`CERTIFICATE_EXPIRED`](#certificado-vencido). Uno vencido de otro entorno solo se avisa.

### `estado` vs `resultado`

No significan lo mismo:

- `resultado` es el valor original que llega de ARCA
- `estado` es una normalización que hace ARCLI

Ejemplo:

- ARCA puede devolver `resultado: "A"`
- ARCLI puede devolver:
  - `estado: "aprobado"` si no hay observaciones
  - `estado: "observado"` si hubo observaciones, o si ARCA dio el CAE y además informó un error (va en `errores`)
- Sin CAE, `estado: "rechazado"` si `resultado` es `"R"`, si ARCA rechazó en la cabecera sin el detalle o si no mandó resultado y contestó con algún error con código que no es interno (en los dos últimos, `resultado` es `null`)
- Con CAE, `sugerencias` nunca propone emitir de nuevo (en la `E`, tampoco corregir un dato: sería emitirla otra vez). Qué dice ante cada código de ARCA: [A, B y C](troubleshooting.md#rechazos-de-arca-por-código) y [la `E`](troubleshooting.md#rechazos-de-la-factura-e-por-código)
- Sin CAE y sin nada de eso no hay resultado que mostrar: sale el error [`EMISSION_UNCERTAIN`](#emisión-sin-confirmar)
- En la vista previa no se emite: `estado: "previsualizacion"` y `resultado: null`

```json
{
  "atajo": "fb",
  "avisos": [],
  "cae": "86120020284412",
  "caeVencimiento": "20260329",
  "comprobante": "Factura B",
  "entorno": "testing",
  "errores": [],
  "estado": "aprobado",
  "eventos": [],
  "numero": 125,
  "puntoVenta": 3,
  "observaciones": [],
  "observacion": null,
  "previsualizacion": false,
  "resultado": "A",
  "solicitud": {
    "...": "..."
  },
  "sugerencias": [],
  "tipoArca": 6
}
```

## Output batch en JSON

Cuando `--cargar` trae un array, ARCLI devuelve un array, aunque tenga un solo elemento. Con flags o un objeto devuelve un objeto.

Cada ítem agrega:

| Campo         | Tipo     | Descripción                         |
| ------------- | -------- | ----------------------------------- |
| `atajo`       | `string` | Atajo del comprobante               |
| `comprobante` | `string` | Nombre visible del comprobante      |
| `indice`      | `number` | Posición en el lote, empezando en 1 |

Y después incluye el resto del resultado serializado.

## Output con `--bruto`

`--bruto` (o `bruto=true` en la config) **agrega** el campo `respuesta` al JSON de siempre: `cae`, `estado`, `errores` y los demás campos del [caso simple](#caso-simple) siguen igual. En un lote, cada ítem trae su `respuesta`.

| Campo       | Tipo     | Descripción                                   |
| ----------- | -------- | --------------------------------------------- |
| `respuesta` | `object` | Respuesta cruda del SDK o un mensaje amigable |

```json
{
  "atajo": "fb",
  "cae": "86120020284412",
  "estado": "aprobado",
  "errores": [],
  "...": "el resto del resumen",
  "respuesta": {
    "cae": "86120020284412",
    "caeFchVto": "20260329",
    "response": { "FeCabResp": { "...": "..." }, "FeDetResp": { "...": "..." } },
    "resultado": "A"
  }
}
```

En A, B y C, `respuesta` trae además `observaciones` y `errors` (`{ "err": [...] }`) si ARCA los mandó, con `code` y `msg`: son los mismos que están adentro de `response`.

### Sin emisión real

Si no hubo emisión real, `respuesta` no se serializa como `null`. En su lugar:

```json
{
  "mensaje": "Sin emisión real. Usá `--emitir` para obtener una respuesta de ARCA."
}
```

## Comprobantes emitidos (`ultimos` y `consultar`)

`arcli ultimos <tipo> --json` devuelve el tipo de comprobante y la lista, del más nuevo al más viejo. Uno que existe (vino con su número y su CAE) y ARCLI no pudo leer va en su lugar solo con `numero`, `cae` y `error` (`{ "cae": "86400940834444", "error": "No se pudieron leer los datos que devolvió ARCA.", "numero": 12 }`), sin los demás campos (más `origen`, que es `"arca"`); los que se leyeron no traen `error`. Además, un aviso en stderr, en texto, dice cuáles son (sin `--json` sale debajo de la lista):

```json
{
  "atajo": "fb",
  "comprobante": "Factura B",
  "tipoArca": 6,
  "comprobantes": [
    {
      "cae": "86400940834444",
      "caeVencimiento": "20261011",
      "concepto": 2,
      "cotizacion": 1,
      "fecha": "20261001",
      "importes": { "exento": 50, "iva": 105.05, "neto": 1000.45, "noGravado": 25, "total": 1180.5, "tributos": 0 },
      "moneda": "PES",
      "numero": 12,
      "numeroDocumento": 0,
      "resultado": "A",
      "tipoDocumento": 99,
      "alicuotasIva": [{ "baseImponible": 1000.45, "id": 4, "importe": 105.05 }],
      "comprobantesAsociados": [],
      "condicionIvaReceptor": 5,
      "mismaMoneda": null,
      "observaciones": [],
      "opcionales": [],
      "periodoAsociado": null,
      "servicioDesde": "20261001",
      "servicioHasta": "20261031",
      "tributos": [],
      "vencimientoPago": "20261011",
      "origen": "arca"
    }
  ],
  "entorno": "testing",
  "puntoVenta": 3
}
```

`arcli consultar <tipo> <numero> --json` devuelve un solo comprobante, con los mismos campos al primer nivel (sin el array `comprobantes`). En una nota, el asociado sale así:

```json
{
  "comprobantesAsociados": [
    { "atajo": "fb", "cuit": "20111111112", "fecha": "20261001", "numero": 12, "puntoVenta": 3, "tipoArca": 6 }
  ]
}
```

| Campo                            | Tipo              | Descripción                                                                                                                                                         |
| -------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fecha`, `caeVencimiento`        | `string`          | Formato ARCA `yyyymmdd`                                                                                                                                             |
| `concepto`                       | `number`          | `1` productos, `2` servicios, `3` productos y servicios                                                                                                             |
| `tipoDocumento`                  | `number`          | Código de ARCA: `80` CUIT, `86` CUIL, `94` pasaporte, `96` DNI, `99` consumidor final                                                                               |
| `moneda`                         | `string`          | Código de ARCA (`PES`, `DOL`…)                                                                                                                                      |
| `importes`                       | `object`          | `total`, `neto`, `iva`, `exento`, `noGravado` y `tributos`                                                                                                          |
| `resultado`                      | `string \| null`  | `A` aprobado, `R` rechazado                                                                                                                                         |
| `comprobantesAsociados`          | `object[]`        | Los que ajusta una nota: `tipoArca`, `atajo` (`null` si no es de ARCLI), `puntoVenta`, `numero`, `cuit` y `fecha` (`null` si ARCA no los informa); `[]` si no tiene |
| `periodoAsociado`                | `object \| null`  | `desde` y `hasta` (`yyyymmdd`) de una nota por período, en lugar de un comprobante                                                                                  |
| `servicioDesde`, `servicioHasta` | `string \| null`  | Período de servicio (`yyyymmdd`), en servicios o productos y servicios                                                                                              |
| `vencimientoPago`                | `string \| null`  | Vencimiento del pago (`yyyymmdd`)                                                                                                                                   |
| `mismaMoneda`                    | `boolean \| null` | `true` si se cobra en la misma moneda extranjera (`CanMisMonExt`); `null` si ARCA no lo informa                                                                     |
| `condicionIvaReceptor`           | `number \| null`  | Código de ARCA de la condición IVA del receptor (`1` responsable inscripto, `5` consumidor final…)                                                                  |
| `alicuotasIva`                   | `object[]`        | Cada alícuota: `id` (código de ARCA, `5` es 21%), `baseImponible` e `importe`                                                                                       |
| `tributos`                       | `object[]`        | Cada tributo: `id`, `descripcion`, `baseImponible`, `alicuota` e `importe`                                                                                          |
| `opcionales`                     | `object[]`        | Datos opcionales con `id` y `valor`: en FCE, `2101` CBU, `2102` alias, `27` transferencia y `22` anulación (`S`/`N`)                                                |
| `observaciones`                  | `string[]`        | Observaciones de ARCA al autorizarlo                                                                                                                                |

De `comprobantesAsociados` en adelante, las listas salen `[]` y el resto `null` cuando ARCA no los informa. La `E` (`fe`, `nce`, `nde`) tiene su propio formato; sus permisos de embarque salen en `permisos`, con la misma forma que en `exportacion.permisos` al emitir (`[{ "Dst_merc": 212, "Id_permiso": "26001EC01000001A" }]`, con `Dst_merc` en `null` si ARCA no informa el destino), y `[]` si no tiene.

**De dónde salió.** Cada comprobante (en `consultar`, en la raíz; en `ultimos`, en cada elemento de `comprobantes`) trae `origen`: `"local"` si salió de lo guardado en esta computadora o `"arca"` si se pidió a ARCA. Los locales traen además `guardadoEl`, cuándo se guardó (fecha y hora ISO, en UTC); los de ARCA no lo traen. El resto del JSON es el mismo venga de donde venga, también en la `E`. En testing y con `--arca` siempre es `"arca"`. Un `consultar` en producción de un comprobante guardado:

```json
{
  "atajo": "fb",
  "comprobante": "Factura B",
  "tipoArca": 6,
  "cae": "86400940834444",
  "numero": 12,
  "entorno": "produccion",
  "puntoVenta": 3,
  "origen": "local",
  "guardadoEl": "2026-11-18T15:00:00.000Z"
}
```

(Recortado: el resto de los campos va en el medio, como arriba. `origen` y `guardadoEl` van al final, también en cada elemento de `comprobantes` de `ultimos`.)

| Campo        | Tipo                | Descripción                                                                              |
| ------------ | ------------------- | ---------------------------------------------------------------------------------------- |
| `origen`     | `"local" \| "arca"` | De dónde salió el comprobante: lo guardado en esta computadora o ARCA                    |
| `guardadoEl` | `string`            | Solo si `origen` es `"local"`: cuándo se guardó, ISO en UTC (`2026-11-18T15:00:00.000Z`) |

## Padrón (`padron`)

`arcli padron <cuit> --json` devuelve los datos de la constancia de inscripción. Los campos que ARCA no informa salen en `null` (o `[]` en las listas):

```json
{
  "actividades": [{ "descripcion": "SERVICIOS DE CONSULTORES EN INFORMATICA", "id": 620100 }],
  "avisos": [],
  "categoriaMonotributo": null,
  "categoriaMonotributoLetra": null,
  "categoriaMonotributoDesde": null,
  "condicionIva": "responsable-inscripto",
  "cuit": 20201797064,
  "deprecado": ["`cuit` pasa a ser texto en la 3.0.0: leelo como texto para que no te afecte."],
  "domicilio": "AV SIEMPRE VIVA 742, CABA, CP 1000, CIUDAD AUTONOMA BUENOS AIRES",
  "entorno": "testing",
  "estadoClave": "ACTIVO",
  "impuestos": [{ "activo": true, "descripcion": "IVA", "id": 30 }],
  "nombre": "PEREZ JUAN",
  "tipoPersona": "fisica"
}
```

| Campo                       | Tipo                             | Descripción                                                                                                            |
| --------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `actividades`               | `{ descripcion, id }[]`          | Actividades, sin repetir; la primera es la principal                                                                   |
| `avisos`                    | `string[]`                       | Observaciones de ARCA sobre la constancia                                                                              |
| `categoriaMonotributo`      | `string \| null`                 | Categoría, si es monotributista                                                                                        |
| `categoriaMonotributoLetra` | `string \| null`                 | Letra de la categoría (`A` a `K`), sacada de `categoriaMonotributo`; `null` si no es monotributista o no se puede leer |
| `categoriaMonotributoDesde` | `string \| null`                 | Período desde el que rige la categoría, formato ARCA `yyyymm` (`201309`); `null` si ARCA no lo informa                 |
| `condicionIva`              | `string \| null`                 | `responsable-inscripto`, `responsable-monotributo` o `sujeto-exento`; `null` si no se puede deducir de los impuestos   |
| `cuit`                      | `number`                         | CUIT consultado                                                                                                        |
| `domicilio`                 | `string \| null`                 | Domicilio fiscal en una línea                                                                                          |
| `entorno`                   | `"testing" \| "produccion"`      | Entorno consultado                                                                                                     |
| `estadoClave`               | `string \| null`                 | Estado de la clave fiscal según ARCA, por ejemplo `ACTIVO`                                                             |
| `impuestos`                 | `{ activo, descripcion, id }[]`  | Impuestos inscriptos                                                                                                   |
| `nombre`                    | `string \| null`                 | Razón social, o apellido y nombre                                                                                      |
| `tipoPersona`               | `"fisica" \| "juridica" \| null` | Tipo de persona                                                                                                        |

Para un monotributista, la categoría sale así:

```json
{
  "categoriaMonotributo": "E VENTAS DE COSAS MUEBLES",
  "categoriaMonotributoLetra": "E",
  "categoriaMonotributoDesde": "201309",
  "condicionIva": "responsable-monotributo"
}
```

Si el CUIT no figura, es el error `TAXPAYER_NOT_FOUND` (ver [códigos](#códigos-de-error)).

## Régimen FCE (`fce obligado`)

`arcli fce obligado <cuit> --json`:

```json
{
  "cuit": 30546689979,
  "deprecado": ["`cuit` pasa a ser texto en la 3.0.0: leelo como texto para que no te afecte."],
  "entorno": "testing",
  "fecha": "20261019",
  "montoDesde": 3958316,
  "obligado": true
}
```

| Campo        | Tipo      | Descripción                                                    |
| ------------ | --------- | -------------------------------------------------------------- |
| `cuit`       | `number`  | CUIT consultado                                                |
| `fecha`      | `string`  | Fecha consultada, formato ARCA `yyyymmdd` (`--fecha` o hoy)    |
| `montoDesde` | `number`  | Monto en pesos desde el que corresponde FCE                    |
| `obligado`   | `boolean` | `true` si el receptor está obligado a recibir FCE en esa fecha |
| `entorno`    | `string`  | `testing` o `produccion`                                       |

## Estado de las FCE (`fce estado`)

`arcli fce estado --json`:

```json
{
  "comprobantes": [
    {
      "aceptacion": null,
      "atajo": "fcea",
      "comprobante": "Factura de crédito electrónica A",
      "contestarHasta": "2027-01-12",
      "receptor": { "cuit": "30709965812", "nombre": "Empresa de Ejemplo SA" },
      "estado": "recibido",
      "estadoDesde": "2026-12-20T15:00:00.000Z",
      "fecha": "2026-12-20",
      "moneda": "PES",
      "numero": 8,
      "puntoVenta": 3,
      "tipoArca": 201,
      "total": 6050000
    }
  ],
  "cuit": "20111111112",
  "entorno": "testing",
  "filtros": { "cuit": null, "estado": null },
  "periodo": { "desde": "2026-09-27", "hasta": "2026-12-26" },
  "recibidas": false
}
```

| Campo                           | Tipo             | Descripción                                                                                                  |
| ------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------ |
| `comprobantes`                  | `array`          | Todos los del período con esos filtros; `[]` si no hay                                                       |
| `comprobantes[].estado`         | `string`         | `pendiente`, `recibido`, `aceptado`, `rechazado` o `informado`, como en `--estado`                           |
| `comprobantes[].estadoDesde`    | `string`         | Desde cuándo está en ese estado, ISO en UTC                                                                  |
| `comprobantes[].contestarHasta` | `string \| null` | Último día para aceptarlo o rechazarlo; `null` si todavía no lo recibió, ya se contestó o venció             |
| `comprobantes[].aceptacion`     | `string \| null` | Cómo se aceptó: `expresa` o `tacita` (venció el plazo sin respuesta). En `aceptado` o `informado`            |
| `comprobantes[].receptor`       | `object`         | `cuit` (texto) y `nombre` (o `null`) del comprador. Con `--recibidas`, la clave es `emisor` y es el vendedor |
| `comprobantes[].atajo`          | `string \| null` | El atajo del tipo (`fcea`, `ncea`…)                                                                          |
| `comprobantes[].moneda`         | `string`         | Código de ARCA (`PES`, `DOL`)                                                                                |
| `comprobantes[].total`          | `number`         | En su moneda; negativo en una nota de crédito, como en `comprobantes`                                        |
| `cuit`                          | `string`         | El tuyo                                                                                                      |
| `filtros`, `periodo`            | `object`         | Lo que se pidió; `periodo`, con las dos fechas incluidas                                                     |
| `recibidas`                     | `boolean`        | `true` con `--recibidas`                                                                                     |

No trae el CBU ni el alias del emisor.

## Constatación (`constatar`)

`arcli constatar … --json` devuelve lo que se constató, tal como se mandó a ARCA (servicio WSCDC), y lo que contestó:

```json
{
  "atajo": "fa",
  "codigoAutorizacion": "76463926585341",
  "constatado": true,
  "emisor": "30709965812",
  "entorno": "testing",
  "errores": [],
  "eventos": [],
  "fecha": "20261110",
  "fechaProceso": "20261117120000",
  "importeTotal": 12100,
  "modo": "CAE",
  "numero": 1234,
  "observaciones": [],
  "puntoVenta": 3,
  "receptor": { "numero": "20111111112", "tipoDocumento": 80 },
  "resultado": "A",
  "tipoArca": 1
}
```

| Campo                | Tipo             | Descripción                                                                                                                                    |
| -------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `constatado`         | `boolean`        | `true` si ARCA lo constató (`resultado` `A`): existe y coincide con los datos                                                                  |
| `resultado`          | `string`         | `A` (constatado) o `R` (no constatado) de ARCA                                                                                                 |
| `atajo`              | `string \| null` | El atajo de ARCLI (`fa`, `ncb`…); `null` si no tiene, o si es un A sujeto a retención (51 a 54)                                                |
| `tipoArca`           | `number`         | El código del tipo de comprobante en ARCA                                                                                                      |
| `emisor`             | `string`         | CUIT de quien emitió el comprobante                                                                                                            |
| `puntoVenta`         | `number`         | Punto de venta del comprobante                                                                                                                 |
| `numero`             | `number`         | Número del comprobante                                                                                                                         |
| `fecha`              | `string`         | Fecha del comprobante, formato ARCA `yyyymmdd`                                                                                                 |
| `importeTotal`       | `number`         | Importe total que se constató                                                                                                                  |
| `modo`               | `string`         | `CAE` o `CAEA`                                                                                                                                 |
| `codigoAutorizacion` | `string`         | El CAE o CAEA, 14 dígitos                                                                                                                      |
| `receptor`           | `object \| null` | `numero` (texto, solo dígitos) y `tipoDocumento` (80 CUIT, 86 CUIL, 96 DNI); `null` si no se mandó                                             |
| `fechaProceso`       | `string \| null` | Cuándo lo procesó ARCA, `yyyymmddhhmmss`                                                                                                       |
| `observaciones`      | `array`          | `{ "codigo", "mensaje" }` de ARCA: el motivo de un no constatado (por ejemplo `100`, el CAE no existe) o un aviso de uno constatado (`200`)    |
| `eventos`            | `array`          | `{ "codigo", "mensaje" }`: avisos generales de ARCA, sin el código 0 vacío que manda siempre                                                   |
| `errores`            | `array`          | `{ "codigo", "mensaje" }`: errores que ARCA mandó junto a un constatado; con uno no constatado, un error corta como `ARCA_VOUCHER_CHECK_ERROR` |
| `entorno`            | `string`         | `testing` o `produccion`                                                                                                                       |

El código de salida dice el resultado: `0` constatado, `2` no constatado (no existe o no coincide: observaciones 100 y 102 a 112; el JSON sale igual, en stdout) y `1` un error (en stderr, como el resto: [códigos](#códigos-de-error)). Si ARCA rechaza un dato de la consulta (un error de formato 1 a 10, o las observaciones 101 y 113 a 118: falta el receptor, una fecha anterior a 2013), no es un no constatado, aunque venga con la 100: sale `INPUT_VALIDATION_ERROR`, con el código y el mensaje de ARCA en `error` y `detalles` en `null`. Lo que se sabe sin ARCA (el receptor según el tipo, la fecha, el formato del importe) lo pide ARCLI antes, también con `--qr`. Las observaciones 150 a 153 (`Opcionales`, que ARCLI no manda) salen como `ARCA_VOUCHER_CHECK_ERROR`. Un error de ARCA, de autenticación o sin conexión nunca es un "no constatado": sin un `resultado` de ARCA no se sabe nada del comprobante.

## Estado de ARCA (`estado`)

`arcli estado --json`:

```json
{
  "deprecado": ["`puntoVenta` pasa a ser un número en la 3.0.0: para el detalle usá `puntoVentaDetalle`."],
  "entorno": "produccion",
  "latenciaMs": 412,
  "listo": true,
  "puntoVenta": { "estado": "habilitado", "numero": 3, "tipoEmision": "CAE" },
  "puntoVentaDetalle": { "estado": "habilitado", "numero": 3, "tipoEmision": "CAE" },
  "servidores": { "aplicacion": "OK", "autenticacion": "OK", "baseDeDatos": "OK" },
  "servidoresExportacion": { "aplicacion": "OK", "autenticacion": "OK", "baseDeDatos": "OK" }
}
```

| Campo                    | Tipo             | Descripción                                                                                                              |
| ------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `listo`                  | `boolean`        | Se puede emitir: los tres de `servidores` en `OK` y el punto de venta `habilitado` o `sin-datos`                         |
| `latenciaMs`             | `number`         | Lo que tardó ARCA en responder el estado de los servidores                                                               |
| `servidores`             | `object`         | `aplicacion`, `baseDeDatos` y `autenticacion`, tal como los informa ARCA (`OK` si andan)                                 |
| `servidoresExportacion`  | `object \| null` | Lo mismo de WSFEX, los de la `E`; `null` si no respondió bien o a tiempo (5 segundos). No cambia `listo` ni el exit code |
| `puntoVentaDetalle`      | `object`         | Lo mismo que `puntoVenta`, que en la 3.0.0 pasa a ser un número. Se detalla abajo                                        |
| `puntoVenta.estado`      | `string`         | `habilitado`, `bloqueado`, `de-baja`, `no-encontrado`, `sin-datos` (testing) o `sin-configurar`                          |
| `puntoVenta.numero`      | `number \| null` | Punto de venta de la config; `null` si no hay                                                                            |
| `puntoVenta.tipoEmision` | `string \| null` | Tipo de emisión que informa ARCA, si encontró el punto de venta                                                          |
| `entorno`                | `string`         | `testing` o `produccion`                                                                                                 |

`listo: false` **no es un error**: el comando sale con exit code `0`. Revisá `listo` en el JSON. Si ARCA no responde, sí es error: `ARCA_UNAVAILABLE`, con exit code `1`.

## Tablas de ARCA (`parametros`)

`arcli parametros --json` lista las tablas (no consulta ARCA ni necesita config):

```json
{
  "tablas": [
    { "descripcion": "Alícuotas de IVA", "tabla": "alicuotas" },
    { "descripcion": "Cotización oficial de ARCA", "tabla": "cotizacion" }
  ]
}
```

`arcli parametros <tabla> --json` devuelve los valores vigentes:

```json
{
  "entorno": "testing",
  "tabla": "alicuotas",
  "valores": [{ "descripcion": "21%", "detalle": null, "id": "5", "vigenteHasta": null }]
}
```

| Campo                    | Tipo             | Descripción                                                                               |
| ------------------------ | ---------------- | ----------------------------------------------------------------------------------------- |
| `valores[].id`           | `string`         | Código de ARCA                                                                            |
| `valores[].descripcion`  | `string`         | Descripción de ARCA                                                                       |
| `valores[].detalle`      | `string \| null` | Dato propio de la tabla: clase de comprobante en `iva-receptor`, estado en `puntos-venta` |
| `valores[].vigenteHasta` | `string \| null` | Fin de vigencia, `yyyymmdd`; `null` si no vence                                           |

Las tablas de exportación (`paises`, `unidades`, `incoterms`, `idiomas`, `tipos-exportacion` y `actividades`) tienen la misma forma, con `detalle` en `null`. ARCA no informa la vigencia de `paises` ni de `actividades`: ahí `vigenteHasta` es siempre `null`.

En testing, `puntos-venta` sale con `valores: []`: ARCA no informa puntos de venta en ese entorno.

`arcli parametros cotizacion <moneda> --json`:

```json
{ "cotizacion": 1452.5, "entorno": "produccion", "fecha": "20261017", "moneda": "DOL" }
```

`moneda` es el código de ARCA (`USD` sale como `DOL`) y `fecha` (`yyyymmdd`) puede ser `null`.

## Categorías del monotributo (`monotributo`)

`arcli monotributo --json` devuelve la tabla de categorías que se usó (no necesita config ni certificado):

```json
{
  "vigenteDesde": "20260801",
  "fuente": "arca",
  "consultadaEl": "20261118",
  "url": "https://www.afip.gob.ar/monotributo/categorias.asp",
  "tuCategoria": "E",
  "categorias": [
    {
      "categoria": "A",
      "ingresosBrutosHasta": 12009410.45,
      "superficieHastaM2": 30,
      "energiaHastaKwh": 3330,
      "alquileresHasta": 2792886.15,
      "precioUnitarioMaximo": 716840.77,
      "impuestoIntegrado": { "servicios": 5585.77, "ventas": 5585.77 },
      "aporteSipa": 18246.86,
      "obraSocial": 25694.55,
      "cuotaMensual": { "servicios": 49527.18, "ventas": 49527.18 }
    }
  ],
  "avisos": []
}
```

| Campo                               | Tipo                                 | Descripción                                                                                                     |
| ----------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `vigenteDesde`                      | `string`                             | Desde cuándo rigen los valores, formato ARCA `yyyymmdd`                                                         |
| `fuente`                            | `"arca" \| "guardada" \| "incluida"` | `arca`: leída ahora de la página; `guardada`: la de una consulta anterior; `incluida`: la que viene con ARCLI   |
| `consultadaEl`                      | `string \| null`                     | Cuándo se leyó de ARCA, `yyyymmdd`; `null` para la incluida                                                     |
| `url`                               | `string`                             | Página de ARCA de donde sale la tabla                                                                           |
| `tuCategoria`                       | `string \| null`                     | Letra de la categoría del CUIT de la config según el padrón; `null` si no se pudo consultar o no es monotributo |
| `categorias[].categoria`            | `string`                             | Letra, de `A` a `K`                                                                                             |
| `categorias[].ingresosBrutosHasta`  | `number`                             | Tope de ingresos brutos anuales, en pesos                                                                       |
| `categorias[].superficieHastaM2`    | `number`                             | Superficie afectada máxima, en m²                                                                               |
| `categorias[].energiaHastaKwh`      | `number`                             | Energía eléctrica consumida por año, en kWh                                                                     |
| `categorias[].alquileresHasta`      | `number`                             | Alquileres devengados por año, en pesos                                                                         |
| `categorias[].precioUnitarioMaximo` | `number`                             | Precio unitario máximo, solo para venta de cosas muebles                                                        |
| `categorias[].impuestoIntegrado`    | `{ servicios, ventas }`              | Impuesto integrado mensual: locaciones y prestaciones de servicios, y venta de cosas muebles                    |
| `categorias[].aporteSipa`           | `number`                             | Aporte jubilatorio (SIPA) mensual                                                                               |
| `categorias[].obraSocial`           | `number`                             | Aporte de obra social mensual, por titular (cada adherente suma lo mismo)                                       |
| `categorias[].cuotaMensual`         | `{ servicios, ventas }`              | Total mensual: impuesto integrado + SIPA + obra social                                                          |
| `avisos`                            | `string[]`                           | Tabla vieja, sin conexión o página que cambió; los mismos textos que en la salida humana                        |

Los importes son números en pesos. Con `--categoria E`, `categorias` trae solo esa. Sin conexión o si la página no se pudo leer, no es un error: sale la tabla guardada o la incluida, con `fuente` y `avisos` que lo dicen. Una letra fuera de `A` a `K` en `--categoria` es `INPUT_VALIDATION_ERROR`.

## Resumen del monotributo (`resumen`)

`arcli resumen --json` devuelve lo facturado en los 12 meses que mira ARCA y, solo con `completo: true`, el tope:

```json
{
  "anterior": false,
  "avisos": [
    "Función experimental. Este número sale de los comprobantes guardados en esta computadora. Antes de tomar una decisión, comparalo con el del Portal Monotributo de ARCA."
  ],
  "cantidad": 3,
  "categoria": null,
  "comparacion": {
    "aviso": "No se compara con un año antes: el resumen no está completo.",
    "clientesNuevos": null,
    "diferencia": null,
    "motivo": "incompleto",
    "periodo": { "desde": "2025-01-01", "hasta": "2025-11-18" },
    "porcentaje": null,
    "total": null,
    "faltantes": []
  },
  "completo": false,
  "cuit": 20111111112,
  "entorno": "produccion",
  "faltantes": [
    {
      "comando": "arcli ultimos fc --pv 3 --cantidad 2",
      "desde": 3,
      "detalle": null,
      "hasta": 3,
      "motivo": "numeracion",
      "puntoVenta": 3,
      "tipoArca": 11
    }
  ],
  "mejorCliente": null,
  "periodo": { "cierre": "2026-12-31", "desde": "2026-01-01", "hasta": "2026-11-18" },
  "porcentaje": null,
  "posteriores": { "cantidad": 0, "total": 0 },
  "resto": null,
  "sinTope": "incompleto",
  "tope": null,
  "topeOrigen": null,
  "total": 1749999.5
}
```

| Campo                                                        | Tipo                                                                     | Descripción                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `anterior`                                                   | `boolean`                                                                | Si es el período que ya cerró (`--anterior`)                                                                                                                                                                                                                                                                               |
| `avisos`                                                     | `string[]`                                                               | Lo que hay que saber antes de usar el número; el primero es siempre que la función es experimental. Puede traer las [fechas del monotributo](consultas.md#fechas-del-monotributo)                                                                                                                                          |
| `cantidad`                                                   | `number`                                                                 | Cuántos comprobantes suma `total`                                                                                                                                                                                                                                                                                          |
| `categoria`                                                  | `string \| null`                                                         | Tu categoría, de `A` a `K`; `null` si no hay `tope`                                                                                                                                                                                                                                                                        |
| `comparacion.periodo`                                        | `{ desde, hasta }`                                                       | Las mismas fechas, un año antes                                                                                                                                                                                                                                                                                            |
| `comparacion.total`                                          | `number \| null`                                                         | Lo facturado en esas fechas, según lo guardado en esta computadora                                                                                                                                                                                                                                                         |
| `comparacion.diferencia`                                     | `number \| null`                                                         | `total` menos `comparacion.total`; negativo si facturaste menos                                                                                                                                                                                                                                                            |
| `comparacion.porcentaje`                                     | `number \| null`                                                         | La diferencia sobre `comparacion.total`, con su signo y 2 decimales; `null` también si ese total no es más que 0                                                                                                                                                                                                           |
| `comparacion.clientesNuevos`                                 | `number \| null`                                                         | Los que tienen comprobantes en el período y ninguno guardado de antes; `null` también si hay E importadas y no se sabe                                                                                                                                                                                                     |
| `comparacion.motivo`                                         | `string \| null`                                                         | Por qué no se compara: `incompleto` (el resumen), `anterior-incompleto` (falta algo de un año antes) o `anterior-sin-comprobantes` (no hay ninguno guardado de esas fechas). Los números van en `null`. No cambia `completo` ni el tope                                                                                    |
| `comparacion.faltantes`                                      | `object[]`                                                               | Lo que falta de un año antes, con la forma de `faltantes`; vacío con `incompleto`                                                                                                                                                                                                                                          |
| `comparacion.aviso`                                          | `string`                                                                 | Lo que hay que saber antes de usar la comparación, o por qué no hay                                                                                                                                                                                                                                                        |
| `completo`                                                   | `boolean`                                                                | Si se comprobó que no falta ninguno. Con `false`, `total` es parcial y `tope`, `porcentaje` y `resto` son `null`                                                                                                                                                                                                           |
| `faltantes[].motivo`                                         | `string`                                                                 | `numeracion`, `consulta-fallida`, `sin-confirmar`, `sin-cotizacion`, `sin-total` o `testing`                                                                                                                                                                                                                               |
| `faltantes[].comando`                                        | `string`                                                                 | El comando que lo trae o lo confirma                                                                                                                                                                                                                                                                                       |
| `faltantes[].tipoArca`, `faltantes[].puntoVenta`             | `number \| null`                                                         | De qué numeración. Con `consulta-fallida`: sin `tipoArca`, falló el punto de venta entero; con `19` y sin `puntoVenta`, la lista de los de exportación. `null` si no es de una                                                                                                                                             |
| `faltantes[].desde`, `faltantes[].hasta`                     | `number \| null`                                                         | Los números; con `hasta` en `null` y `desde` con valor, no se sabe hasta cuál                                                                                                                                                                                                                                              |
| `faltantes[].detalle`                                        | `string \| null`                                                         | Lo que contestó ARCA, si falló una consulta, o algo que hay que saber para traerlo (que hace falta un archivo que empiece antes, por ejemplo)                                                                                                                                                                              |
| `mejorCliente`                                               | `object \| null`                                                         | Al que más le facturaste en el período. `null` si no está completo, si no hay clientes identificados, si en el período hay una E importada o si el total no es más que 0                                                                                                                                                   |
| `mejorCliente.nombre`                                        | `string \| null`                                                         | El del comprobante más nuevo que lo tenga o, si no, el de tu agenda                                                                                                                                                                                                                                                        |
| `mejorCliente.tipoDocumento`, `mejorCliente.numeroDocumento` | `number \| string \| null`                                               | Como en [`comprobantes`](#comprobantes-de-un-período-comprobantes); en la E, el tipo es `null` y el número, el ID impositivo o el CUIT del país                                                                                                                                                                            |
| `mejorCliente.total`                                         | `number`                                                                 | Lo que le facturaste, con las notas de crédito restando                                                                                                                                                                                                                                                                    |
| `mejorCliente.porcentaje`                                    | `number \| null`                                                         | Qué parte de `total` es, con 2 decimales; `null` si es más que el total, porque otro cliente quedó en contra                                                                                                                                                                                                               |
| `periodo`                                                    | `{ cierre, desde, hasta }`                                               | `YYYY-MM-DD`. `hasta` es el último día sumado (hoy, o el cierre con `--anterior`) y `cierre`, el último de los 12 meses                                                                                                                                                                                                    |
| `porcentaje`                                                 | `number \| null`                                                         | Qué parte del tope usaste, con 2 decimales, redondeado para abajo                                                                                                                                                                                                                                                          |
| `posteriores`                                                | `{ cantidad, total }`                                                    | Los que tienen fecha posterior a hoy, dentro del período: no están en `total`, pero sí en `porcentaje` y `resto`                                                                                                                                                                                                           |
| `proyeccion`                                                 | `object`                                                                 | Una estimación de cómo cierra el período al ritmo de los últimos meses. Solo está si hay `tope` y `anterior` es `false`                                                                                                                                                                                                    |
| `proyeccion.resultado`                                       | `string`                                                                 | `se-pasa`, `no-se-pasa`, `ya-pasado` (el tope ya se pasó: no se estima el mes), `pocos-meses` (menos de 3 completos) o `recien-inscripto` (la categoría empezó dentro del período y no hay comprobantes de antes). Con los dos últimos no se estima nada: los demás son `null`, salvo `mesesPromediados` con `pocos-meses` |
| `proyeccion.mesDelTope`                                      | `string \| null`                                                         | El mes en que se pasaría el tope, `YYYY-MM`; solo con `se-pasa`                                                                                                                                                                                                                                                            |
| `proyeccion.mesesPromediados`                                | `number \| null`                                                         | Cuántos meses completos se promediaron, hasta 6; con `pocos-meses`, cuántos hay                                                                                                                                                                                                                                            |
| `proyeccion.promedioMensual`                                 | `number \| null`                                                         | Lo facturado por mes en esos meses                                                                                                                                                                                                                                                                                         |
| `proyeccion.total`                                           | `number \| null`                                                         | Lo que se habría facturado al `cierre`                                                                                                                                                                                                                                                                                     |
| `proyeccion.categoria`                                       | `string \| null`                                                         | La que correspondería por ese total; `null` también si pasa la `K`, la más alta (quedaría afuera del monotributo)                                                                                                                                                                                                          |
| `resto`                                                      | `number \| null`                                                         | Cuánto queda del tope; negativo si te pasaste                                                                                                                                                                                                                                                                              |
| `sinTope`                                                    | `"incompleto" \| "no-monotributista" \| "categoria-desconocida" \| null` | Por qué no hay tope                                                                                                                                                                                                                                                                                                        |
| `tope`                                                       | `number \| null`                                                         | El tope anual contra el que se mide                                                                                                                                                                                                                                                                                        |
| `topeOrigen`                                                 | `"categoria" \| "config" \| null`                                        | `config`: es `monotributo.tope`                                                                                                                                                                                                                                                                                            |
| `total`                                                      | `number`                                                                 | Lo facturado, con las notas de crédito restando y las otras monedas en pesos                                                                                                                                                                                                                                               |

Los importes son números en pesos. Sale con `0` aunque no esté completo: antes de usar `resto`, mirá `completo`. Con el tope, la estimación:

```json
{
  "proyeccion": {
    "categoria": "E",
    "mesDelTope": "2026-11",
    "mesesPromediados": 6,
    "promedioMensual": 3000000,
    "resultado": "se-pasa",
    "total": 36000000
  }
}
```

## Comprobantes de un período (`comprobantes`)

`arcli comprobantes --json` sale de lo guardado en esta computadora, sin ir a ARCA. Los comprobantes van por fecha, del más viejo al más nuevo. Por ejemplo, `arcli comprobantes fa --periodo 11/2026 --pv 3 --cliente loro --json`:

```json
{
  "completo": false,
  "comprobantes": [
    {
      "atajo": "fa",
      "cae": "86000000000001",
      "comprobante": "Factura A",
      "cotizacion": 1,
      "exento": 0,
      "fecha": "2026-11-03",
      "iva": 2100,
      "letra": "A",
      "moneda": "PES",
      "neto": 10000,
      "noGravado": 0,
      "numero": 101,
      "numeroDocumento": 30711111111,
      "puntoVenta": 3,
      "receptor": "ACME S.A.",
      "tipoArca": 1,
      "tipoDocumento": 80,
      "total": 12100,
      "tributos": 0
    }
  ],
  "cuit": 20111111112,
  "entorno": "produccion",
  "faltantes": [
    {
      "comando": "arcli consultar fa 102 --pv 3",
      "desde": 102,
      "hasta": 102,
      "puntoVenta": 3,
      "tipoArca": 1
    }
  ],
  "filtros": {
    "cliente": {
      "alias": "loro",
      "nombre": "Distribuidora Ñandú SRL",
      "numeroDocumento": 30711111111
    },
    "puntoVenta": 3,
    "tipoArca": 1
  },
  "periodo": {
    "desde": "2026-11-01",
    "hasta": "2026-11-30"
  },
  "totales": [
    {
      "cantidad": 1,
      "moneda": "PES",
      "total": 12100
    }
  ]
}
```

- `completo`: `true` si en los tipos y puntos de venta guardados no falta ningún número y ya no puede aparecer otro. Es `false` si hay `faltantes`, si el período no terminó, si todavía se puede emitir con fecha de esos días (hasta 10 días después del último) o si no hay nada guardado. Lo emitido por fuera de ARCLI con otro tipo o punto de venta no se ve, tampoco con `true`.
- `comprobantes`: `atajo` es el tipo como se escribe en los comandos (`fa`, `nca`, `fe`). `fecha`, `desde` y `hasta` del período en `AAAA-MM-DD`. Los importes van en la moneda del comprobante y **en negativo en las notas de crédito**. Un dato que no está guardado (por ejemplo, los importes de uno sin el detalle completo) es `null`, no `0`.
- `numeroDocumento`: un número en A, B y C. En la E es un texto, el ID impositivo del cliente o, si no tiene, la CUIT del país. En un consumidor final sin identificar es `null`.
- `totales`: uno por moneda, con las notas de crédito restando; los pesos, primero. `moneda` es `null` en los que se guardaron sin la moneda.
- `receptor`: el nombre guardado con el comprobante o, sin ese, el del cliente guardado con su documento. `null` si no está en ninguno.
- `filtros`: lo que se pidió, con `null` en lo que no. En `cliente`, `alias` es `null` si el cliente no tiene, y `nombre` y `alias` son `null` si el documento no es de un cliente guardado.
- `faltantes`: números que no están guardados y pueden ser del período, con el `comando` que los trae. Si son varios seguidos y ningún comando los trae juntos, en producción es `arcli comprobantes importar emitidos.csv`, con un archivo de Mis Comprobantes que vaya de `desde` a `hasta` (en la E, no). `hasta` es `null` si no se sabe hasta cuál llegan. Vacío no quiere decir que esté todo: para eso está `completo`.
- Sin comprobantes en el período: exit 0, con `comprobantes` y `totales` en `[]`.

Con `--exportar`, la salida es la misma y el archivo `.json` lleva ese mismo objeto. El `.csv` es UTF-8 con BOM, con `;` entre columnas y coma decimal, y una fila por comprobante: `Fecha` (`DD/MM/AAAA`), `Tipo`, `Letra`, `Punto de venta`, `Número`, `Documento`, `Receptor`, `Moneda`, `Cotización`, `Neto`, `No gravado`, `Exento`, `IVA`, `Tributos`, `Total` y `CAE`. Lo que no está guardado va vacío. Un receptor o documento que empieza con `=`, `+`, `-` o `@` lleva un apóstrofo adelante, para que la planilla no lo tome como una fórmula. El `.xlsx` lleva las mismas columnas, [con su tipo](#el-archivo-de---exportar).

### Recibidos

Con `--recibidos`, los [comprobantes recibidos](consultas.md#comprobantes-recibidos) que importaste. `arcli comprobantes --recibidos --periodo 11/2026 --produccion --json`:

```json
{
  "comprobantes": [
    {
      "atajo": "fa",
      "cae": "86000000000009",
      "comprobante": "Factura A",
      "cotizacion": null,
      "emisor": "PROVEEDOR DE PRUEBA SA",
      "exento": 0,
      "fecha": "2026-11-05",
      "iva": 2100,
      "letra": "A",
      "moneda": "PES",
      "monedaOriginal": null,
      "neto": 10000,
      "noGravado": 0,
      "numero": 7,
      "numeroDocumento": 30712345671,
      "puntoVenta": 4,
      "tipoArca": 1,
      "tipoDocumento": 80,
      "total": 12100,
      "tributos": 0
    }
  ],
  "cuit": 20111111112,
  "entorno": "produccion",
  "filtros": {
    "tipoArca": null
  },
  "periodo": {
    "desde": "2026-11-01",
    "hasta": "2026-11-30"
  },
  "recibidos": true,
  "totales": [
    {
      "cantidad": 1,
      "moneda": "PES",
      "total": 12100
    }
  ],
  "ultimoImportado": "2026-11-05"
}
```

- `recibidos`: siempre `true`. Sin el flag, la clave no está.
- No hay `completo` ni `faltantes`: ARCLI no sabe si falta alguno. `ultimoImportado` es la fecha del más nuevo que importaste, de cualquier período, o `null` si no hay ninguno.
- `emisor`, `tipoDocumento` y `numeroDocumento` son de quien lo hizo. No hay `receptor`: sos vos.
- `moneda` es siempre `PES`, porque el archivo de ARCA trae los importes en pesos. `monedaOriginal` y `cotizacion` dicen en qué moneda se hizo y a cuánto; en uno en pesos son `null`.
- `atajo` y `letra` son `null` en los que ARCLI no emite, por ejemplo un tique factura: `tipoArca` dice el código y `comprobante`, el nombre.
- Las notas de crédito, de cualquier tipo, van en negativo, y lo que el archivo no informa, en `null`, como en los emitidos.

En el `.csv` y el `.xlsx` va `Emisor` en lugar de `Receptor` y, al final, una columna más: `Moneda original`.

## Importar comprobantes de ARCA (`comprobantes importar`)

`arcli comprobantes importar emitidos.csv --confirmar --json`:

```json
{
  "archivo": "emitidos",
  "importado": true,
  "periodo": {
    "desde": "2026-10-01",
    "hasta": "2026-10-31"
  },
  "nuevos": 12,
  "completados": 1,
  "iguales": 3,
  "noImportados": [
    {
      "linea": 7,
      "comprobante": "Factura C 00003-00000020",
      "motivo": "moneda-extranjera",
      "comando": "arcli consultar fc 20 --pv 3 --arca"
    },
    {
      "linea": 10,
      "comprobante": null,
      "motivo": "ilegible",
      "comando": null
    }
  ],
  "avisos": []
}
```

- `archivo`: `emitidos` o `recibidos`, según las columnas del archivo.
- `importado`: `false` sin `--confirmar` (los números son lo que haría) o si no hay ninguno para guardar. Con `--confirmar` es `true` también si ya estaban todos.
- `periodo`: el que abarcan los nuevos, los completados y los iguales, en `AAAA-MM-DD`. `null` si no hay ninguno: los de `noImportados` no cuentan.
- `nuevos`, `completados` (les faltaba algo que el archivo trae) e `iguales` (no cambian). Uno en moneda extranjera que ya está guardado con ese CAE y ese número va en `iguales`.
- `noImportados`: `linea` es la del archivo. `comprobante` es `null` si no se pudo leer, y `comando`, si no hay uno que sirva.
- `avisos`: si no se pudo comprobar que el archivo sea de tu CUIT, si hay A o B nuevas con importes que no cierran (el Libro IVA va a pedir su detalle a ARCA, que puede no tenerlo) y cada uno que ya estaba con otro total u otra fecha. Van todos; en pantalla, hasta 10. En los recibidos, solo si ninguno trae el CUIT del receptor y cada uno que ya estaba con otro total u otra fecha.
- En los recibidos, `comando` es siempre `null`, y los motivos son `rango`, `tipo-desconocido` e `ilegible`.

| `motivo`             | Qué pasa                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------- |
| `otro-cae`           | Ese número ya tiene otro CAE, guardado o más arriba en el archivo                           |
| `cae-en-otro-numero` | Ese CAE ya está guardado con otro número                                                    |
| `codigo-repetido`    | El archivo trae el mismo código en varios números: puede ser un CAEA, y ARCLI no los guarda |
| `moneda-extranjera`  | No está guardado, y el archivo trae los importes en pesos y no en su moneda                 |
| `rango`              | Un solo comprobante con varios números                                                      |
| `tipo-desconocido`   | ARCLI no maneja ese tipo. En los recibidos, el código no está en la tabla de ARCA           |
| `ilegible`           | No se pudo leer la fila, por ejemplo porque el archivo se guardó con Excel                  |

Un archivo que no es el CSV de emitidos ni el de recibidos, uno de otro CUIT o el entorno de testing es `INPUT_VALIDATION_ERROR` (exit 1), sin guardar nada.

## Libro IVA Digital (`libro-iva`)

`arcli libro-iva --json` dice qué escribió. Los importes de `totales` están en pesos (lo extranjero, por la cotización de cada comprobante), con 2 decimales y con las notas de crédito restando, para compararlos con el Portal; en los archivos van en la moneda original (`monedaDeLosImportes`). Cada importe extranjero se pasa a pesos redondeado al centavo, con el medio centavo para arriba (USD 0,45 a 1.450,10 son $ 652,55). En cada comprobante, `total` e `iva` son su conversión directa, y `neto + iva + exento + noGravado` da el `total`: si al redondear el neto, el exento y el no gravado por su lado sobra o falta un centavo, lo absorbe la parte que más cerca estaba de redondear para el otro lado, y una parte que el comprobante no tiene queda en 0 (USD 0,01 exento y USD 0,01 no gravado a 1.450,50 son exento $ 14,51, no gravado $ 14,50, neto $ 0 y total $ 29,01).

```json
{
  "archivos": [
    {
      "bytes": 2948,
      "nombre": "LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt",
      "registros": 11,
      "ruta": "/Users/ana/libro-iva-20111111112-202611/LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt"
    },
    {
      "bytes": 768,
      "nombre": "LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt",
      "registros": 12,
      "ruta": "/Users/ana/libro-iva-20111111112-202611/LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt"
    }
  ],
  "avisos": [
    "Revisé facturas A y notas de crédito A del pv 3. Si emitiste con otro tipo o punto de venta (por ejemplo, desde Comprobantes en línea), traelo antes con `arcli comprobantes importar <archivo>`."
  ],
  "carpeta": "/Users/ana/libro-iva-20111111112-202611",
  "comprobantes": {
    "cantidad": 11,
    "porTipo": [
      { "cantidad": 10, "desde": 101, "hasta": 110, "puntoVenta": 3, "tipo": 1 },
      { "cantidad": 1, "desde": 15, "hasta": 15, "puntoVenta": 3, "tipo": 3 }
    ]
  },
  "cuit": 20111111112,
  "entorno": "produccion",
  "monedaDeLosImportes": "original",
  "periodo": "2026-11",
  "revisado": [
    { "puntoVenta": 3, "tipo": 1 },
    { "puntoVenta": 3, "tipo": 3 }
  ],
  "totales": { "exento": 0, "iva": 18900, "neto": 90000, "noGravado": 0, "total": 108900 }
}
```

- `revisado`: los tipos (código de ARCA) y puntos de venta que se controlaron. Lo emitido con otros no se ve: `avisos` lo dice siempre.
- `avisos`: también el de testing ("Son comprobantes de prueba…"), el de un mes sin comprobantes ("sin movimiento"), cuántos entraron con los importes del archivo importado de ARCA, el de una serie importada sin su último número confirmado, el de una numeración que no sigue a las fechas y el de un nombre que se escribió distinto (cortado a 30 caracteres o con un carácter que no entra en Latin-1).
- Sin comprobantes en el mes: exit 0, `archivos: []`, `comprobantes.cantidad: 0` y el aviso de informarlo como "Sin movimiento" en el Portal.

Si falta algo, el error es `VAT_BOOK_INCOMPLETE` y no se escribe nada. `detalles` trae todo junto; cada `comando` lleva `--testing` o `--produccion` si el libro es de otro entorno que el de la config:

```json
{
  "codigo": "VAT_BOOK_INCOMPLETE",
  "detalles": {
    "bordes": [{ "comando": "arcli ultimos fa --pv 3", "lado": "fin", "puntoVenta": 3, "tipo": 1 }],
    "huecos": [{ "comando": "arcli consultar fa 102 --pv 3", "desde": 102, "hasta": 102, "puntoVenta": 3, "tipo": 1 }],
    "noRepresentables": [{ "motivo": "documento-fuera-de-tabla", "numero": 15, "puntoVenta": 3, "tipo": 3 }],
    "periodo": "2026-11",
    "revisado": [
      { "puntoVenta": 3, "tipo": 1 },
      { "puntoVenta": 3, "tipo": 3 },
      { "puntoVenta": 3, "tipo": 6 }
    ],
    "sinDetalle": [{ "comando": "arcli consultar fb 201 --pv 3 --arca", "numero": 201, "puntoVenta": 3, "tipo": 6 }],
    "sinRevisar": [],
    "ultimosDespuesDel": "2026-12-10"
  },
  "error": "El libro de 11/2026 no está completo: no escribí ningún archivo. …",
  "sugerencia": "Corré esos comandos y volvé a `arcli libro-iva --periodo 11/2026 --carpeta /Users/ana`."
}
```

- `huecos`: números que faltan entre el primero y el último del mes (`desde` a `hasta`). Si son varios seguidos y ningún comando los trae juntos, en producción es `arcli comprobantes importar emitidos.csv`, con un archivo de Mis Comprobantes que vaya de `desde` a `hasta` (en la E, no).
- `bordes`: `inicio` (puede haber del mes antes del primero guardado), `fin` (después del último) o `mes` (un tipo y punto de venta conocido sin ninguno del mes, y no se sabe si emitiste). Con `fin` o `mes`, `ultimosDespuesDel`: `arcli ultimos` lo confirma si se corre desde el día siguiente (antes, todavía se podía emitir con fecha del mes). Si se sabe que faltan varios seguidos, `error` dice cuáles importar; `comando` no cambia.
- `sinDetalle`: guardados sin el detalle completo (de los importados, solo los que no cierran y las E); `consultar … --arca` lo completa.
- `sinRevisar`: series de la E con demasiados comprobantes seguidos cerca del mes para revisarlas desde ARCLI, con `motivo: "demasiados-comprobantes"`: hay que revisarlas en el Portal.
- `noRepresentables`: los que no se pueden escribir como pide ARCA, con `motivo`: `sin-nombre` (con `comando`: `arcli clientes agregar --cuit … --nombre "<nombre>"`, o `arcli clientes editar … --nombre "<nombre>"` si el cliente ya está guardado sin nombre), `documento-fuera-de-tabla`, `con-tributos`, `moneda-fuera-de-tabla`, `sin-codigo-de-operacion`, `total-no-cuadra`, `sin-dato-de-cabecera` (con `comando`), `sin-cuit-pais`, `alicuota-fuera-de-tabla`, `alicuota-repetida`, `importe-negativo`, `importe-fuera-de-rango`, `cotizacion-fuera-de-rango`, `punto-de-venta-fuera-de-rango`, `documento-invalido`, `fecha-invalida` o `numero-invalido`.

## Cierre de mes (`cierre`)

`arcli cierre --json` devuelve el resultado de cada paso y todo lo que falta:

```json
{
  "avisos": [],
  "carpeta": "/Users/ana/cierre-20111111112-202611",
  "completo": false,
  "cuit": 20111111112,
  "entorno": "produccion",
  "faltantes": [
    {
      "comando": "arcli consultar fc 2 --pv 3 --produccion",
      "mensaje": "No está en ARCLI: factura C 2 del pv 3: `arcli consultar fc 2 --pv 3 --produccion`",
      "paso": "numeracion"
    }
  ],
  "pasos": {
    "libroIva": { "archivos": [], "carpeta": null, "estado": "no-corresponde", "motivo": "…" },
    "lista": {
      "archivo": "/Users/ana/cierre-20111111112-202611/comprobantes-2026-11-01-a-2026-11-30.csv",
      "cantidad": 1,
      "estado": "escrito",
      "totales": [{ "moneda": "PES", "total": 1000 }]
    },
    "numeracion": {
      "estado": "incompleta",
      "faltantes": [
        {
          "comando": "arcli consultar fc 2 --pv 3 --produccion",
          "desde": 2,
          "detalle": null,
          "hasta": 2,
          "motivo": "numeracion",
          "puntoVenta": 3,
          "tipoArca": 11
        }
      ]
    },
    "pdf": {
      "carpeta": "/Users/ana/cierre-20111111112-202611/pdf",
      "enLaWeb": [],
      "fallidos": [],
      "nuevos": ["/Users/ana/cierre-20111111112-202611/pdf/factura-c_0003-00000001.pdf"],
      "yaEstaban": []
    },
    "pendientes": { "cantidad": 0, "error": null, "programados": 0 }
  },
  "periodo": "2026-11"
}
```

- `completo`: `true` si `faltantes` está vacío. Con algo faltante también sale con `0`.
- `emisor`: con cuál de tus CUIT se cerró el mes, solo si tenés [más de uno](configuration.md#varios-cuit): `{ "alias": "estudio", "cuit": "30709965812", "razonSocial": null }`.
- `faltantes[].paso`: `numeracion`, `pendientes`, `lista`, `pdf` o `libroIva`. `mensaje` ya trae el comando adentro.
- `pasos.numeracion.estado`: `completa`, `incompleta` o `sin-comprobar` (ARCA no contestó algo o falta confirmar, con `--todo-importado`, lo que no se emitió con ARCLI: puede faltar más de lo que se ve). `faltantes` tiene la forma de los de [`resumen`](#resumen-del-monotributo-resumen).
- `pasos.pendientes.programados`: los [programados](#comprobantes-programados-programadas) para ese mes que no salieron; no están en `cantidad`.
- `pasos.lista.estado`: `escrito`, `ya-estaba` (igual, no se reescribió), `distinto` (hay otra y falta `--reemplazar`: `archivo` es la que ya estaba), `no-escrito` (no se pudo guardar: el motivo está en `faltantes`) o `sin-comprobantes`.
- `pasos.libroIva.estado`: `escrito`, `ya-estaba`, `distinto`, `no-escrito`, `incompleto` (`motivo` dice por qué), `no-corresponde` o `sin-movimiento`.
- `pasos.pdf.enLaWeb`: los importados cuyo PDF se baja de la web de ARCA, con `tipoArca`, `puntoVenta` y `numero`. No cuentan como faltante.
- `pasos.pdf.fallidos`: cada uno con `tipoArca`, `puntoVenta`, `numero`, `comando` y el `codigo` y `mensaje` del error.

## Configuración (`config` y `config revisar`)

`arcli config --json` (y `config establecer` o `config eliminar` con `--json`, que devuelven la config resultante) muestra la config con las rutas enmascaradas. Las claves sin valor no aparecen:

```json
{
  "alicuota": "21",
  "asistente": { "comandoEquivalente": true, "ofrecerGuardarCliente": true },
  "cert": { "testing": ".../certs/testing.crt" },
  "concepto": "servicios",
  "consultarPadron": true,
  "copias": true,
  "cotizacion": 1,
  "cuit": "20333333334",
  "emisor": { "razonSocial": "Ana Gomez", "domicilio": "Calle 1, CABA" },
  "emitir": false,
  "entorno": "testing",
  "exportacion": { "cert": {}, "key": {} },
  "json": false,
  "key": { "testing": ".../certs/testing.key" },
  "moneda": "PES",
  "pdf": "preguntar",
  "pdfCarpeta": ".../arcli/comprobantes",
  "puntoVenta": 3,
  "bruto": false,
  "ticketPath": ".../arcli/tickets"
}
```

Las claves son las de [configuración](configuration.md), salvo que `cert.*`, `key.*`, `emisor.*`, `exportacion.*`, `email.*` y `whatsapp.*` van anidadas en los objetos `cert`, `key`, `emisor`, `exportacion`, `email` y `whatsapp` (`email` y `whatsapp`, solo si hay algo configurado; los demás, vacíos si no hay nada; `exportacion` trae a su vez `cert`, `key` y, si está, `actividad`). `asistente`, `copias`, `emitir`, `entorno`, `exportacion`, `json`, `bruto`, `pdf`, `pdfCarpeta`, `moneda`, `cotizacion`, `consultarPadron` y `ticketPath` siempre aparecen, con su valor por defecto si no se configuraron; el resto, solo si tiene valor. `asistente` trae `comandoEquivalente` y `ofrecerGuardarCliente`, cada una `true` si no se configuró. `monotributo` sale solo con `monotributo.tope` o `monotributo.avisos` configurado, y trae los que haya: `{ "avisos": false, "tope": 30000000 }`; `mcp`, solo con `mcp.confirmacion` configurada: `{ "confirmacion": "chat" }`. `pdfCuenta` es `no`, `predeterminada` o el nombre de una de `cuentas` (el CBU, si la cuenta se llama como una de esas dos opciones). `cuentas` sale solo si hay alguna cuenta bancaria guardada: una por cuenta, en el orden en que se agregaron, con `nombre`, `cbu`, `alias` (si tiene) y `predeterminada` (`true` en la que va por defecto, la misma que `cbu` y `aliasCbu`). Una config que solo tiene `cbu` trae esa, con su nombre automático: `[{ "nombre": "cuenta-5678", "cbu": "0110599520000012345678", "alias": "mi.alias.cbu", "predeterminada": true }]`. Si `filasPorLista` tiene valor (o el archivo tiene la clave vieja `comprobantesPorLista`), sale también `comprobantesPorLista` con el mismo valor, deprecada hasta la 3.0.0, y `deprecado` lo avisa (ver [Estabilidad del contrato](#estabilidad-del-contrato)).

Si en el archivo hay otras claves inválidas, `config establecer` y `config eliminar` guardan igual el cambio pedido, sin tocar el resto, y salen con exit code `0`. El JSON no trae las claves rotas y suma `avisos` (`string[]`), con un texto por cada una que queda y cómo arreglarla; sin `--json`, el aviso sale en stderr. Si la rota es `json`, manda el flag. Un valor inválido, o un cambio que produce un problema nuevo, se rechaza y no se guarda nada. Los demás comandos siguen frenando hasta que no quede ninguna.

`config establecer cuenta <CBU>` con el CBU de una cuenta guardada y sin alias le borra el alias y lo dice en `avisos`; con alias no avisa. Con otro CBU, la cuenta anterior sigue guardada con su alias y `avisos` dice cuál es la predeterminada ahora; lo mismo `config establecer cuenta <nombre>` y `config agregar cuenta --predeterminada`. La respuesta trae `cbu` y `aliasCbu` (la predeterminada) y `cuentas`, no `cuenta`. Con las claves deprecadas, que además avisan en stderr: `config establecer cbu` cambia la predeterminada sin tocar el alias de una cuenta guardada (otro CBU va sin alias, y `avisos` dice que la anterior sigue guardada); sin CBU guardado, el alias queda y `avisos` dice que se va a usar con ese CBU. `config eliminar cuenta` (con una sola guardada) y `config eliminar cbu` borran también `aliasCbu`, si había, y lo dicen en `avisos`; si se borra la predeterminada y queda otra, `avisos` dice cuál pasa a serlo, o cómo elegir una si quedan varias. `config establecer mcp.confirmacion chat` dice en `avisos` qué cambia. Eliminar la cuenta de `pdfCuenta` también sale en `avisos`, y lo mismo tenerla con `emisor.facturaA` en `cbu-informada`, al configurar cualquiera de las dos. Sin `--json`, estos avisos salen en stderr. Un nombre o un CBU que no está, uno repetido en `config agregar cuenta` o `config eliminar cuenta` sin cuál con varias guardadas son `INPUT_VALIDATION_ERROR`, con las guardadas en `sugerencia`.

`arcli config revisar --json`:

```json
{
  "chequeos": [
    { "categoria": "ok", "detalle": "Entorno por defecto: testing.", "etiqueta": "Entorno" },
    {
      "categoria": "warning",
      "detalle": "Configurá un punto de venta por defecto con `arcli config establecer puntoVenta <valor>`.",
      "etiqueta": "Punto de venta"
    },
    {
      "categoria": "error",
      "detalle": "Falta el CUIT. Configuralo con `arcli config establecer cuit <valor>`.",
      "etiqueta": "Validación testing"
    }
  ],
  "ok": false
}
```

`categoria` es `ok`, `warning` o `error`, y `ok` es `true` solo si todos los chequeos son `ok`. Una clave privada que pueden leer otros usuarios suma un `warning` (`Permisos clave testing`, `Permisos clave producción` o los de exportación) con el `chmod 600` en `detalle`; en Windows, el `warning` sale si la clave está fuera de tu carpeta de usuario, y `detalle` dice cómo resolverlo. Lo mismo el archivo de la contraseña del email (`Email`). El email sin configurar es `ok`, y a medias, un `warning`. `ok: false` **no es un error**: el comando sale con exit code `0`, y también queda en `false` por sugerencias opcionales (`warning`). Para saber si un entorno puede emitir, mirá que no haya chequeos `error`.

## Tus CUIT (`emisores`)

`arcli emisores --json`:

```json
{
  "conDatosGuardados": ["27111111114"],
  "emisores": [
    { "alias": null, "cuit": "20123456786", "enUso": true, "razonSocial": "Ana Pérez" },
    { "alias": "estudio", "cuit": "30709965812", "enUso": false, "razonSocial": null }
  ]
}
```

`conDatosGuardados` son los que ya no están configurados y conservan datos. Si `ARCLI_EMISOR` elige uno distinto del que está en uso, se suma `avisos`; también en `usar`.

`emisores ver` y `emisores agregar` devuelven uno, con lo que tiene guardado y lo que le falta para facturar (`dato` es `certificado`, `punto-de-venta`, `datos-del-pdf` o `entorno`). `agregar` suma `datosRecuperados`: `true` si ya había estado y volvió con lo suyo. Con `--copiar-de` suma `copia`: `{ "clientes": 12, "clientesSinCuenta": 0, "de": "20123456786", "items": 5, "resultado": "copiado" }`; `resultado` también puede ser `sin-datos` (el otro no tenía nada) o `ya-tiene` (el nuevo ya tenía y no se tocó), con los números en `0`. `clientesSinCuenta` son los que tenían una cuenta bancaria habitual, que no se copia.

```json
{
  "alias": "estudio",
  "cuit": "30709965812",
  "enUso": false,
  "razonSocial": null,
  "datos": {
    "certificados": 1,
    "claves": 1,
    "clientes": 12,
    "comprobantes": { "produccion": 40, "testing": 2 },
    "items": 5,
    "pendientes": { "produccion": 0, "testing": 0 },
    "programadas": { "produccion": 0, "testing": 0 },
    "recibidos": { "produccion": 0, "testing": 0 }
  },
  "entorno": "produccion",
  "faltaCargar": [
    { "comando": "arcli config --emisor 30709965812 establecer puntoVenta <número>", "dato": "punto-de-venta" }
  ],
  "puntoVenta": null
}
```

En `datos`, `null` es que esa base no se pudo leer. `pendientes` cuenta los que siguen sin resolver, y `programadas`, los que esperan su día.

`emisores usar` devuelve `{ "alias": "estudio", "cuit": "30709965812", "enUso": true }`. `emisores alias` devuelve lo mismo, con el alias nuevo (`null` con `--sin-alias`); si reemplaza a uno, `avisos` recuerda cambiarlo donde lo uses. `emisores eliminar`:

```json
{
  "alias": "estudio",
  "cuit": "30709965812",
  "datos": "conservados",
  "eliminado": null,
  "quedan": []
}
```

Con `--con-datos`, `datos` es `eliminados`, `eliminado` trae lo que se borró (como `datos` de `ver`) y `quedan`, cada archivo que no se borró: `{ "motivo", "ruta" }`, con `motivo` `fuera-de-arcli`, `enlace`, `lo-usa-otro-cuit`, `no-reconocido` o `copia-de-la-config`. Si se conservan los datos y quedan comprobantes pendientes, se suma `avisos`, con cuántos hay en cada entorno.

## Temas de colores (`temas`)

`arcli temas --json`:

```json
{
  "enUso": "dracula",
  "temas": [
    { "autor": "ARCLI", "enUso": false, "fondo": "terminal", "nombre": "arcli" },
    { "autor": "clach04 (https://github.com/clach04)", "enUso": true, "fondo": "oscuro", "nombre": "dracula" }
  ]
}
```

`fondo` es `claro`, `oscuro` o `terminal` (sigue los colores de la terminal). `temas` trae todos los incluidos.

`arcli temas usar <tema> --json` devuelve el nombre guardado y, si hay algo para avisar, `avisos`:

```json
{
  "tema": "dracula",
  "avisos": ["`dracula` es un tema oscuro: en una terminal clara se lee mal, porque ARCLI no pinta el fondo."]
}
```

`temas probar` no tiene `--json`.

## Estado del PDF (`pdf estado`)

`arcli pdf --json`, `arcli pdf estado --json` y `arcli pdf instalar --json` devuelven:

```json
{
  "avisos": [],
  "instalado": true,
  "navegador": null,
  "origenNavegador": null,
  "ruta": "/Users/ana/Library/Preferences/arcli/plugins/pdf",
  "version": "0.1.0",
  "versionInstalada": "0.1.0"
}
```

| Campo              | Tipo       | Descripción                                                                                                                                                                |
| ------------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `avisos`           | `string[]` | Si quedó el plugin de una versión anterior, cuánto ocupa y cómo borrarlo; si está guardada `pdfNavegador`, que no se usa; con `pdf instalar`, además, que ya no hace falta |
| `instalado`        | `boolean`  | Siempre `true`: los PDF se generan sin instalar nada                                                                                                                       |
| `navegador`        | `null`     | Siempre `null`: ya no se usa navegador                                                                                                                                     |
| `origenNavegador`  | `null`     | Siempre `null`                                                                                                                                                             |
| `ruta`             | `string`   | La carpeta del plugin de antes, exista o no: es la que borra `arcli pdf desinstalar`                                                                                       |
| `version`          | `string`   | Versión de `@arcli/pdf`, que dibuja los PDF                                                                                                                                |
| `versionInstalada` | `string`   | La misma que `version`                                                                                                                                                     |

Los campos de cuando había un plugin siguen hasta la 3.0.0. `arcli pdf desinstalar --json` devuelve `{ "desinstalado": true, "ruta": "..." }`.

## PDF de un comprobante emitido (`pdf generar`)

`arcli pdf generar <tipo> <numero> --json` devuelve qué comprobante es, de dónde salió y la ruta del PDF:

```json
{
  "atajo": "fb",
  "comprobante": "Factura B",
  "tipoArca": 6,
  "entorno": "produccion",
  "puntoVenta": 3,
  "numero": 14,
  "origen": "arca",
  "pdf": { "ruta": "/Users/ana/arcli/comprobantes/20123456786/factura-b_0003-00000014.pdf" },
  "avisos": ["Falta el domicilio del receptor: pasalo con `--receptor-domicilio`."]
}
```

`origen` y `guardadoEl` son los de [`consultar`](#comprobantes-emitidos-ultimos-y-consultar). `avisos` está siempre: un texto por cada dato que ARCA no tiene y no se sabe; en la `E`, uno por cada texto en el que ARCA puede haber cambiado letras por `¿` y uno si no contestó una tabla de nombres; uno si no se pudo leer lo guardado en esta computadora; y uno con los caracteres que el PDF no pudo dibujar; `[]` si no hay nada que avisar. Si el PDF no se genera, no hay salida en stdout: es el error del comando (ver [Errores del PDF](#errores-del-pdf)).

## Certificados (`certificado`)

`arcli certificado generar --json` devuelve el pedido y los pasos para ARCA:

```json
{
  "alias": "arcli",
  "csr": "-----BEGIN CERTIFICATE REQUEST-----\n...\n-----END CERTIFICATE REQUEST-----\n",
  "cuit": "20123456786",
  "entorno": "produccion",
  "guia": "https://arcli.com.ar/empezar/certificado-testing/",
  "pasos": ["1. Entrá a ARCA con tu clave fiscal y abrí \"Administración de Certificados Digitales\".", "..."],
  "rutaClave": "/Users/ana/Library/Preferences/arcli/certificados/20123456786/produccion.nueva.key",
  "rutaCsr": "/Users/ana/Library/Preferences/arcli/certificados/20123456786/produccion.nueva.csr"
}
```

`arcli certificado importar <archivo> --json` devuelve lo que cargó:

```json
{
  "alias": "arcli",
  "cuit": "20123456786",
  "entorno": "produccion",
  "reemplazado": false,
  "rutaCertificado": "/Users/ana/Library/Preferences/arcli/certificados/20123456786/produccion.crt",
  "rutaClave": "/Users/ana/Library/Preferences/arcli/certificados/20123456786/produccion.key",
  "vence": "2028-11-04T12:00:00.000Z"
}
```

| Campo         | Tipo             | Descripción                                                       |
| ------------- | ---------------- | ----------------------------------------------------------------- |
| `alias`       | `string \| null` | Nombre del certificado en ARCA (`CN` del certificado)             |
| `entorno`     | `string`         | `testing` o `produccion`, según quién firmó el certificado        |
| `reemplazado` | `boolean`        | Había otro certificado configurado para el entorno y se reemplazó |
| `vence`       | `string`         | Vencimiento, en ISO 8601                                          |

Los errores de los dos comandos son los `CERTIFICATE_*` de la [tabla de códigos](#códigos-de-error); ninguno toca la config ni los archivos.

## Email (`email`)

`arcli email --json` y `arcli email estado --json`:

```json
{
  "avisos": [],
  "claveArchivo": { "existe": true, "permisos": "600", "ruta": ".../arcli/email.clave" },
  "estado": "listo",
  "faltan": [],
  "puerto": 587,
  "remitente": "facturas@example.com",
  "seguridad": "starttls",
  "servidor": "smtp.gmail.com",
  "usuario": "facturas@example.com"
}
```

- `estado`: `listo`, `incompleto` o `sin-configurar`. No se conecta: `listo` quiere decir que están todos los datos, no que el servidor los acepte.
- `faltan`: las claves de la config sin valor.
- `claveArchivo`: el archivo, nunca la contraseña; `null` si no está configurado. `permisos` es `null` en Windows o si el archivo no existe.
- `seguridad`: `tls` con el puerto `465` y `starttls` con cualquier otro.
- `remitente`, `servidor` y `usuario`: `null` sin valor.

`arcli email probar --json`, si el servidor aceptó el email:

```json
{
  "enviado": true,
  "para": "facturas@example.com",
  "puerto": 587,
  "remitente": "facturas@example.com",
  "servidor": "smtp.gmail.com"
}
```

Si no, sale un [error](#códigos-de-error) `EMAIL_*`. Que lo haya aceptado no asegura que llegue: puede quedar en spam o volver.

`arcli email enviar <tipo> <numero> --email <emails> --json`: los campos de [`pdf generar`](#pdf-de-un-comprobante-emitido-pdf-generar) y `email`, con la forma que tiene al emitir:

```json
{
  "atajo": "fc",
  "comprobante": "Factura C",
  "tipoArca": 11,
  "entorno": "produccion",
  "puntoVenta": 3,
  "numero": 125,
  "origen": "local",
  "pdf": { "ruta": "/Users/ana/arcli/comprobantes/20123456786/factura-c_0003-00000125.pdf" },
  "email": { "para": ["cliente@example.com"], "enviado": true },
  "avisos": []
}
```

Si el servidor no aceptó alguna dirección y a otras sí, `enviado` es `true`, `email.error` dice cuál y el código de salida es `0`. Si no salió, o no se sabe, no hay salida en stdout: es el error del comando, con código de salida `1`, y `sugerencia` dice dónde quedó el PDF.

## WhatsApp (`whatsapp`)

`arcli whatsapp <tipo> <numero> --json`: los campos de [`pdf generar`](#pdf-de-un-comprobante-emitido-pdf-generar) y `whatsapp`. No abre ni copia nada ([guía](whatsapp.md)):

```json
{
  "atajo": "fc",
  "comprobante": "Factura C",
  "tipoArca": 11,
  "entorno": "produccion",
  "puntoVenta": 3,
  "numero": 125,
  "origen": "local",
  "pdf": { "ruta": "/Users/ana/arcli/comprobantes/20123456786/factura-c_0003-00000125.pdf" },
  "whatsapp": {
    "enlace": "https://wa.me/5491144445555?text=Hola...",
    "mensaje": "Hola. Te mando la factura C 00003-00000125 por $ 15.000.",
    "telefono": "5491144445555"
  },
  "avisos": []
}
```

Sin un número seguro (siempre en testing sin `--telefono`), `telefono` es `null`, `enlace` no lleva ninguno y `avisos` dice por qué.

## Datos locales (`datos`)

Las rutas van enmascaradas, como en `arcli config --json`: solo la carpeta y el archivo. Las fechas son ISO 8601 en UTC. `arcli datos --json`:

```json
{
  "bases": [
    {
      "apartadas": [],
      "base": "comprobantes",
      "bytes": 1258291,
      "entorno": "produccion",
      "existe": true,
      "problema": null,
      "registros": 148,
      "ultimaCopia": {
        "bytes": 1153434,
        "fecha": "2026-12-01T12:14:00.000Z",
        "nombre": "comprobantes-2026-12-01-091400.db",
        "tipo": "diaria"
      }
    },
    {
      "apartadas": [],
      "base": "comprobantes",
      "bytes": null,
      "entorno": "testing",
      "existe": false,
      "problema": null,
      "registros": 0,
      "ultimaCopia": null
    },
    {
      "apartadas": ["clientes.rota-2026-11-28-100200.db"],
      "base": "clientes",
      "bytes": 57344,
      "entorno": null,
      "existe": true,
      "problema": null,
      "registros": 12,
      "ultimaCopia": null
    }
  ],
  "carpeta": ".../datos/20123456789",
  "copias": true,
  "cuit": "20123456789"
}
```

| Campo                 | Tipo             | Descripción                                                                                                                                                                |
| --------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `carpeta`             | `string`         | `datos/<CUIT>/`, enmascarada                                                                                                                                               |
| `copias`              | `boolean`        | La clave `copias`: si se hace la copia diaria                                                                                                                              |
| `bases[]`             | `array`          | Comprobantes de producción y de testing (con `--testing` o `--produccion`, solo ese), clientes y, donde haya, recibidos y pendientes                                       |
| `bases[].base`        | `string`         | `comprobantes`, `clientes`, `recibidos` o `pendientes`                                                                                                                     |
| `bases[].entorno`     | `string \| null` | `produccion` o `testing`; `null` en clientes, que es una para los dos                                                                                                      |
| `bases[].existe`      | `boolean`        | Si hay base (se crea al emitir, consultar o guardar un cliente o un ítem)                                                                                                  |
| `bases[].bytes`       | `number \| null` | Tamaño del archivo; `null` si no hay base                                                                                                                                  |
| `bases[].registros`   | `number \| null` | Comprobantes vigentes o recibidos, clientes sin eliminar (sin los ítems) o pendientes sin resolver, con los programados; `null` si la base no se pudo leer                 |
| `bases[].problema`    | `string \| null` | Por qué no se pudo leer, con el vocabulario de `motivo` de [Guardado local](#guardado-local) (`danada`, `otra-base`, `version-nueva`, `base-tomada`, …); `null` si se leyó |
| `bases[].ultimaCopia` | `object \| null` | La copia más nueva: `nombre`, `fecha`, `tipo` (`diaria` o `antes-de-migrar`) y `bytes`; `null` si no hay, y siempre en `pendientes`                                        |
| `bases[].apartadas`   | `string[]`       | Los nombres de los archivos de las bases apartadas (`….rota-…`, `….reemplazada-…` y las `….danada-…` de antes de la 2.8), de la más vieja a la más nueva. Nunca se borran  |

`arcli datos copias --json` (con `--clientes`, `base: "clientes"` y `entorno: null`; con `--recibidos`, `base: "recibidos"`):

```json
{
  "base": "comprobantes",
  "copias": [
    {
      "bytes": 1153434,
      "fecha": "2026-12-01T12:14:00.000Z",
      "nombre": "comprobantes-2026-12-01-091400.db",
      "ruta": ".../copias/comprobantes-2026-12-01-091400.db",
      "tipo": "diaria"
    }
  ],
  "cuit": "20123456789",
  "entorno": "produccion"
}
```

Sin copias, `copias` es `[]`. `arcli datos restaurar <copia> --reemplazar --json`:

```json
{
  "apartada": ".../produccion/comprobantes.reemplazada-2026-12-02-101500.db",
  "base": "comprobantes",
  "entorno": "produccion",
  "guardadosDespues": 3,
  "restauradaDesde": ".../copias/comprobantes-2026-12-01-091400.db"
}
```

| Campo              | Tipo             | Descripción                                                                                                                                                      |
| ------------------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `restauradaDesde`  | `string`         | La copia, que no se mueve ni se borra                                                                                                                            |
| `apartada`         | `string \| null` | Donde quedó la base que estaba; `null` si no había                                                                                                               |
| `guardadosDespues` | `number \| null` | Comprobantes guardados (o clientes e ítems creados, cambiados o eliminados) después de la copia: quedan solo en la apartada. `null` si la actual no se pudo leer |

Los errores son `LOCAL_DATA_ERROR` (con `detalles.motivo`) y `LOCAL_DATA_RESTORE_CONFIRMATION`, de la [tabla de códigos](#códigos-de-error); sin CUIT en la config, `CONFIGURATION_ERROR`.

## Comprobantes pendientes (`pendientes`)

`arcli pendientes --json`, del más viejo al más nuevo. Todas las claves van siempre; lo que no hay, en `null`:

```json
{
  "entorno": "produccion",
  "pendientes": [
    {
      "id": "1a2b3c4d-0000-4000-8000-000000000001",
      "estado": "sin-confirmar",
      "motivo": null,
      "tipoArca": 11,
      "puntoVenta": 2,
      "numero": 41,
      "idSolicitud": null,
      "fecha": "2026-11-18",
      "receptor": "12345678",
      "total": 1234.35,
      "moneda": "PES",
      "creadoEl": "2026-11-18T14:39:56.000Z",
      "comprobantesAsociados": [],
      "periodoAsociado": null,
      "hallazgo": null,
      "error": { "codigo": null, "texto": "socket hang up" }
    }
  ],
  "avisos": []
}
```

| Campo                                | Tipo             | Descripción                                                                                                                                                                     |
| ------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pendientes[].estado`                | `string`         | `sin-confirmar` (se envió y no se sabe), `a-revisar` (lo tiene que mirar una persona) o `sin-enviar` (no está emitido)                                                          |
| `pendientes[].motivo`                | `string \| null` | En `a-revisar`: `dudoso` (ARCA tiene uno que puede ser este, o se emitió una venta igual) o `rechazado`                                                                         |
| `pendientes[].numero`                | `number \| null` | El número con que se envió; `null` si nunca se envió o si lo ocupó otro comprobante                                                                                             |
| `pendientes[].idSolicitud`           | `number \| null` | En la `E`, el de la solicitud                                                                                                                                                   |
| `pendientes[].receptor`              | `string \| null` | El documento en A, B y C, o el nombre en la `E`; `null` si no está identificado o, en una nota `E` sin enviar, si no se sabe                                                    |
| `pendientes[].total`                 | `number \| null` | En `moneda`, con el código de ARCA (`PES`, `DOL`); `moneda` es `null` en una nota `E` sin enviar que toma la del asociado                                                       |
| `pendientes[].comprobantesAsociados` | `object[]`       | Los que ajusta una nota: `atajo`, `numero`, `puntoVenta` y `tipoArca` (`null` en una nota sin enviar, si no se sabe si es el A común o el sujeto a retención); `[]` si no tiene |
| `pendientes[].periodoAsociado`       | `object \| null` | `desde` y `hasta` (`YYYY-MM-DD`) de una nota por período, en lugar de un comprobante                                                                                            |
| `pendientes[].hallazgo`              | `object \| null` | Lo que ARCA mostró en su número, si no era este o puede serlo: `numero`, `cae`, `fecha`, `receptor`, `total` y `moneda`, cada uno en `null` si no se sabe                       |
| `pendientes[].error`                 | `object \| null` | Lo último que falló                                                                                                                                                             |
| `avisos`                             | `string[]`       | Si hay pendientes en el otro entorno                                                                                                                                            |

`arcli pendientes descartar <id...> --confirmar --json`, siempre en stdout, con un resultado por pendiente:

```json
{
  "entorno": "produccion",
  "descartados": 0,
  "yaEmitidos": 1,
  "sinDescartar": 0,
  "resultados": [
    {
      "id": "1a2b3c4d-0000-4000-8000-000000000001",
      "tipoArca": 11,
      "puntoVenta": 2,
      "numero": 41,
      "resultado": "ya-emitido",
      "motivo": null,
      "cae": "75123456789012",
      "mensaje": "Factura C 00002-00000041: ya está emitido en ARCA (CAE 75123456789012), así que no se descartó y quedó guardado en esta computadora. No lo repitas."
    }
  ],
  "avisos": []
}
```

`resultado` es `descartado`, `ya-emitido` (con su `cae`) o `sin-descartar`, con el `motivo`:

| `motivo`               | Qué pasó                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `en-viaje`             | Se envió hace menos de 5 minutos, u otro pendiente se está enviando con el mismo número                               |
| `arca-no-contesta`     | No se pudo consultar su número                                                                                        |
| `dudoso`               | ARCA tiene un comprobante que puede ser este: quedó `a-revisar`                                                       |
| `otro-arcli-lo-cambio` | Otro ARCLI lo cambió mientras tanto                                                                                   |
| `programado`           | Está [programado](#comprobantes-programados-programadas) y todavía no salió: se saca con `arcli programadas cancelar` |
| `ya-descartado`        | Ya estaba descartado                                                                                                  |
| `cancelado`            | Se contestó que no (solo en una terminal, sin `--json`)                                                               |
| `no-existe`            | Ningún pendiente de ese entorno tiene ese id                                                                          |
| `ambiguo`              | Más de uno empieza así                                                                                                |
| `base-no-disponible`   | No se pudo usar la base de pendientes                                                                                 |

`numero` es el que tenía al pedirlo, aunque en ARCA sea de otro comprobante. `mensaje` es para leer, no para comparar. En `avisos` van los ids repetidos y lo que pasó al guardar uno ya emitido (también si habías pedido guardar el cliente: no se guarda, y dice cómo agregarlo). Si alguno quedó `sin-descartar`, el código de salida es `1` y en stderr va `PENDING_NOT_DISCARDED`; sin `--confirmar`, `INPUT_VALIDATION_ERROR` y nada en stdout.

`arcli pendientes reintentar [id...] --emitir --json`, con un resultado por pendiente, en el orden en que se pidieron:

```json
{
  "entorno": "produccion",
  "emitidos": 0,
  "yaEmitidos": 0,
  "sinEmitir": 1,
  "resultados": [
    {
      "id": "1a2b3c4d-0000-4000-8000-000000000001",
      "resultado": "sin-emitir",
      "motivo": "falta-emitir",
      "cae": null,
      "comprobante": null,
      "mensaje": "Factura C 00002-00000041: no está emitido y se puede emitir. Falta `--emitir`."
    }
  ],
  "avisos": []
}
```

`resultado` es `emitido` (ARCA lo autorizó en esta corrida), `ya-emitido` (ya lo estaba, y no se volvió a mandar) o `sin-emitir`. `comprobante` es el mismo objeto que da emitirlo con su comando y `--json`, con sus `avisos` y `guardadoLocal`; es `null` si no se emitió, y puede serlo en un `ya-emitido` (por ejemplo, si ARCA no contesta las tablas de la `E`): el `cae` va igual, si se sabe, y sus avisos salen en los `avisos` de arriba. En `sin-emitir`, el `motivo`:

| `motivo`               | Qué pasó                                                                                                                                                                       |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `falta-emitir`         | Se puede emitir, pero no se pasó `--emitir`: no se mandó                                                                                                                       |
| `fecha`                | ARCA no acepta su fecha, y no se pasó `--fecha` o la que se pasó tampoco sirve: no se mandó                                                                                    |
| `arca-no-contesta`     | No se pudo consultar lo que hacía falta: no se mandó, y puede estar emitido si ya se había enviado                                                                             |
| `sin-confirmar`        | No se sabe si salió: **puede estar emitido**                                                                                                                                   |
| `dudoso`               | ARCA tiene en su número uno que puede ser este, o se emitió una venta igual que puede ser la misma (`hallazgo` trae su número y su CAE en `pendientes`): lo decide una persona |
| `rechazado`            | ARCA lo rechazó; el código y el texto van en `mensaje`                                                                                                                         |
| `otro-arcli-lo-emite`  | Lo está emitiendo otro ARCLI                                                                                                                                                   |
| `otro-sin-confirmar`   | Uno anterior de su tipo y punto de venta quedó en duda, o una venta igual que puede ser la misma (`mensaje` dice cuál): no se mandó, primero hay que resolver ese              |
| `numero-tomado`        | Otro programa ocupó cada número con que se mandó                                                                                                                               |
| `entrada-invalida`     | Lo que se había cargado ya no pasa los controles: no se mandó                                                                                                                  |
| `distinto-del-enviado` | Con los datos de ahora quedaría con otro receptor o total que el que se había enviado: no se mandó                                                                             |
| `programado`           | Está [programado](#comprobantes-programados-programadas) y todavía no llegó su día: no se mandó                                                                                |
| `cancelado`            | Se cortó antes de mandarlo, se contestó que no o iría con otra cotización que la confirmada                                                                                    |
| `ya-descartado`        | Ya estaba descartado                                                                                                                                                           |
| `no-existe`            | Ningún pendiente de ese entorno tiene ese id                                                                                                                                   |
| `ambiguo`              | Más de uno empieza así                                                                                                                                                         |
| `base-no-disponible`   | No se pudo usar la base de pendientes: no se mandó                                                                                                                             |

Con `--json` no se pregunta nunca. En `avisos` van los ids repetidos, los que quedaron afuera porque hay que revisarlos, lo del certificado y lo de un `ya-emitido` que sale sin `comprobante`. Código de salida: `0` si no quedó ninguno `sin-emitir`; `2` si ARCA rechazó alguno; si no, `1`. En `1` y `2` va `PENDING_NOT_EMITTED` en stderr. Una `--fecha` que no se entiende, o `--es-otra-venta` sin un solo id dudoso, es `INPUT_VALIDATION_ERROR` y nada en stdout.

## Comprobantes programados (`programadas`)

Un comando de comprobante con `--programar <fecha> --emitir --json` lo guarda sin emitir:

```json
{
  "id": "9b2f6c1e-4a7d-4f8b-8f43-2d1f0c5a7e90",
  "emisor": { "alias": null, "cuit": "20123456786", "razonSocial": "Ana Ficticia" },
  "entorno": "testing",
  "programadaPara": "2026-12-26",
  "estado": "programado",
  "tipoArca": 11,
  "puntoVenta": 3,
  "numero": null,
  "cae": null,
  "receptor": null,
  "total": 15000,
  "moneda": "PES",
  "preciosDelDia": false,
  "repetir": null,
  "serie": null,
  "proximas": [],
  "email": null,
  "creadoEl": "2026-12-20T15:00:00.000Z",
  "error": null,
  "vistaPrevia": {},
  "avisos": []
}
```

`vistaPrevia` es el JSON de `--previsualizar`, como va a salir ese día. En `avisos` van los de la vista previa, si ya hay [una igual programada](validation-rules.md#una-venta-igual-a-una-programada), si el certificado vence antes y, sin la tarea de `programadas activar`, que no sale solo. `preciosDelDia` es `true` si lleva ítems guardados: el total es el de hoy y puede cambiar.

Con `--email`, `email` es a quién se va a mandar cuando salga: `{ "asunto": null, "para": ["cliente@example.com"] }`. No dice si ya se mandó. Si el email no está configurado, es `EMAIL_NOT_CONFIGURED` y no queda programado; si faltan los datos del emisor para el PDF, `PDF_ISSUER_INCOMPLETE`.

Con [`--repetir mensual`](cli-reference.md#todos-los-meses), `repetir` es `"mensual"`; `serie`, un id que es el mismo todos los meses (el `id` cambia), y `proximas`, los tres que siguen a este, con las fechas en ISO: `{ "fecha": "2027-02-28", "servicioDesde": "2027-02-01", "servicioHasta": "2027-02-28", "vencimientoPago": "2027-03-10" }`. Lo que el comprobante no lleva va en `null`. `proximas` está vacío si no se repite o si ese ya pasó su día.

`emisor` es de quién es el comprobante, igual en todos estos comandos y siempre, porque miran todos tus CUIT: `alias` y `razonSocial` van en `null` si no los cargaste. Con más de un CUIT es el mismo que va en `vistaPrevia` y en `comprobante`.

- **`arcli programadas --json`** da `{ "programadas": [], "salenSolas": false, "avisos": [] }`, con los de todos los CUIT y entornos y las mismas claves, sin `vistaPrevia` ni `avisos` en cada uno. `estado` es `programado` o, si ya pasó su día y no salió, el de los [pendientes](#comprobantes-pendientes-pendientes) o `enviando`; `error` dice qué pasó, y es `null` si se cortó antes de mandarlo. `salenSolas` dice si la tarea de `programadas activar` los va a emitir sola. En `avisos` van los certificados que vencen antes, los CUIT de los que no se pudo leer lo guardado si la tarea que permitiste no está o abre algo que ya no está y, hasta que una vuelta salga bien, por qué la última no pudo emitir. Lo de la tarea que no está o abre algo que ya no está también se avisa en stderr después de emitir cualquier comprobante, con el JSON entero en stdout.
- **`programadas ver <id> --json`** suma `datos`, lo que se cargó, con las claves de `--cargar`, y `avisos`.
- **`programadas editar <id> … --emitir --json`** da lo mismo que `ver`, ya cambiado, y suma `cambios`: `[{ "dato": "total", "antes": 15000, "ahora": 18000 }]`. `dato` es una clave de `--cargar` o de esta respuesta (`programadaPara`, `total`, `repetir`, `proximas`, `preciosDelDia`); `antes` y `ahora` van en `null` si no había o ya no hay. Si no cambia nada, `cambios` es `[]`, no guarda y sale con `0`.
- **`programadas cancelar <id> --confirmar --json`** lo devuelve con `estado` en `descartado` y `avisos`.
- **`programadas activar --confirmar --json`** da `{ "salenSolas": true, "resultado": "activada", "tarea": "/ruta/de/la/tarea", "registro": "/ruta/registro.log" }`. `resultado` es `activada`, `actualizada` (abría un ARCLI de otro lugar) o `sin-cambios` (se registró de nuevo, igual). `tarea` es el archivo que quedó; en Windows es el que abre la tarea `ARCLI programadas-…` del Programador. Sin `--confirmar` si todavía no estaba activa, o con un ARCLI que la tarea no puede abrir (el código fuente, `npx`, `pnpm dlx`, `bunx`), es `INPUT_VALIDATION_ERROR`; si el sistema no la dejó crear, `SCHEDULED_TASK_ERROR`, y queda como estaba antes.
- **`programadas desactivar --json`** da `{ "salenSolas": false, "resultado": "desactivada" }`, o `sin-tarea` si no había ninguna, también con código de salida `0`.

`arcli programadas correr --json` da un resultado por comprobante de hoy:

| Campo                                 | Qué es                                                                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `emitidos`, `yaEmitidos`, `sinEmitir` | Cuántos de cada uno                                                                                                                                                     |
| `resultados[]`                        | `emisor`, `entorno` y lo mismo que en [`pendientes reintentar`](#comprobantes-pendientes-pendientes): `id`, `resultado`, `motivo`, `cae`, `comprobante` y `mensaje`     |
| `fallas[]`                            | Un CUIT y entorno que no se pudo usar: `emisor`, `entorno`, `programadas` (cuántos siguen programados; `null` si no se pudieron leer), `codigo`, `error` y `sugerencia` |
| `avisos`                              | Los precios que cambiaron, lo que no salió y los de otros días sin resolver, con el comando de cada uno                                                                 |

Si se programó con `--email`, `comprobante` trae `pdf` y `email` como al emitir. Un email que no salió no cambia el código de salida: el comprobante está emitido, y `email.error.sugerencia` dice con qué mandarlo.

Además de los motivos de `pendientes reintentar`, `motivo` puede ser `a-destiempo` (pasaron más de 3 días o cambió el mes) o `item-guardado` (un ítem ya no está o cambió de moneda). Con `cancelado` o `base-no-disponible`, si no se llegó a mandar sigue programado y sale la próxima vez. Código de salida: `0` si salieron todos o no había ninguno; `2` si ARCA rechazó alguno; si no, `1`, también si queda uno de otro día sin enviar o sin confirmar. En `1` y `2` va `PENDING_NOT_EMITTED` en stderr.

## Clientes (`clientes`)

Los comandos de la [agenda de clientes](clientes.md). Un cliente (`Cliente`) tiene siempre todas sus claves, con lo vacío en `null` (los emails, en `[]`). Las fechas son ISO 8601 en UTC. `arcli clientes ver acme --json`:

```json
{
  "actualizadoEl": "2026-11-28T15:00:00.000Z",
  "alias": "acme",
  "condicionIva": "responsable-inscripto",
  "contacto": "María (compras)",
  "creadoEl": "2026-11-20T15:00:00.000Z",
  "documento": { "numero": "30546689979", "tipo": "cuit" },
  "domicilio": "Av. Siempreviva 742, CABA",
  "emails": ["compras@example.com", "pagos@example.com"],
  "exterior": null,
  "id": "6f1c2a4e-8b3d-4e5f-9a7b-1c2d3e4f5a6b",
  "nombre": "ACME S.A.",
  "nombreFantasia": "Acme",
  "notas": "Factura a 30 días",
  "padronConsultadoEl": "2026-11-20T15:00:00.000Z",
  "telefono": "11 4444-5555",
  "ultimoUsoEl": null,
  "ultimosComprobantes": [
    {
      "cae": "76100000000007",
      "comprobante": "Factura A",
      "fecha": "2026-11-27",
      "numero": 7,
      "puntoVenta": 2,
      "tipoArca": 1,
      "total": 121000
    }
  ],
  "valoresHabituales": {
    "abc": { "concepto": "servicios", "alicuotaIva": "21", "condicionVenta": "Contado" },
    "e": null
  },
  "avisos": []
}
```

| Campo                 | Tipo                                                                                                           | Descripción                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                  | `string`                                                                                                       | El id del cliente (UUID); también sirve como `<cliente>`                                                                                                                                                                                                                                                                                                                                            |
| `alias`               | `string \| null`                                                                                               | En minúsculas y sin tildes                                                                                                                                                                                                                                                                                                                                                                          |
| `nombre`              | `string \| null`                                                                                               | La razón social                                                                                                                                                                                                                                                                                                                                                                                     |
| `nombreFantasia`      | `string \| null`                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `documento`           | `{ tipo: "cuit" \| "cuil" \| "dni", numero: string } \| null`                                                  | El número, solo dígitos; `null` en uno del exterior                                                                                                                                                                                                                                                                                                                                                 |
| `condicionIva`        | `string \| null`                                                                                               | Con los valores de `--iva-receptor` (`responsable-inscripto`, `consumidor-final`…); `null` si no se sabe                                                                                                                                                                                                                                                                                            |
| `domicilio`           | `string \| null`                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `emails`              | `string[]`                                                                                                     | En el orden en que se cargaron                                                                                                                                                                                                                                                                                                                                                                      |
| `telefono`            | `string \| null`                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `contacto`            | `string \| null`                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `notas`               | `string \| null`                                                                                               |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `exterior`            | `{ pais: number, paisNombre: string \| null, cuitPais: string \| null, idImpositivo: string \| null } \| null` | Un cliente del exterior: `pais` es el código de ARCA y `paisNombre`, su nombre como lo informa ARCA (`ESTADOS UNIDOS`) si se cargó por nombre o se le facturó una E a ese país; si no, `null`                                                                                                                                                                                                       |
| `padronConsultadoEl`  | `string \| null`                                                                                               | Cuándo se completó desde el padrón                                                                                                                                                                                                                                                                                                                                                                  |
| `ultimoUsoEl`         | `string \| null`                                                                                               | La última vez que se le facturó; `null` si nunca                                                                                                                                                                                                                                                                                                                                                    |
| `creadoEl`            | `string`                                                                                                       |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `actualizadoEl`       | `string`                                                                                                       |                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ultimosComprobantes` | `array`                                                                                                        | Solo en `ver`: los últimos 5 guardados en esta computadora con su documento, del entorno, del más nuevo al más viejo                                                                                                                                                                                                                                                                                |
| `valoresHabituales`   | `{ abc: object \| null, e: object \| null }`                                                                   | Lo que se usa al facturarle con `--cliente` si no se escribe otra cosa, con las claves de `--cargar`: en `abc`, `concepto`, `descripcion`, `alicuotaIva`, `codigoMoneda`, `condicionVenta` y `cuenta` (el nombre de la cuenta bancaria, aunque ya no esté guardada); en `e`, `descripcion`, `codigoMoneda`, `tipoExpo`, `idioma`, `incoterm` y `formaPago`. Solo las que tiene; sin ninguna, `null` |

Cada uno de `ultimosComprobantes` trae `cae`, `comprobante` (`Factura A`), `fecha` (`AAAA-MM-DD`), `numero`, `puntoVenta`, `tipoArca` y `total`, en pesos (en otra moneda, con la cotización guardada; sin ella, `null`). Sin documento o sin comprobantes guardados, `[]`.

Lo que devuelve cada comando:

| Comando             | JSON                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `clientes [texto]`  | `{ "clientes": [Cliente] }`, en el orden de la lista; sin clientes (o sin coincidencias), `[]`                                                                                 |
| `clientes ver`      | `Cliente` con `ultimosComprobantes` y `avisos`: si la base de comprobantes no se pudo leer, `ultimosComprobantes` es `[]` y el aviso lo dice                                   |
| `clientes agregar`  | `Cliente` con `avisos`: el padrón que falló o que no se consultó, o la copia diaria que no se hizo                                                                             |
| `clientes editar`   | Igual que `agregar`                                                                                                                                                            |
| `clientes eliminar` | `{ "eliminado": { "id": "…", "alias": "acme", "nombre": "ACME S.A." }, "avisos": [] }`, con `alias` y `nombre` en `null` si no tenía; `avisos`, la copia diaria que no se hizo |

`avisos` es un `string[]` y está siempre en `ver`, `agregar`, `editar` y `eliminar`, vacío si no hay nada que avisar. En texto, los avisos salen en stderr.

Los errores son `CLIENT_NOT_FOUND`, `CLIENT_ALREADY_EXISTS` (con `detalles.campo`), `CLIENT_CHANGED`, `CLIENT_DELETE_CONFIRMATION`, `LOCAL_DATA_ERROR` (con `detalles.motivo`) e `INPUT_VALIDATION_ERROR` con `detalles.campo`, de la [tabla de códigos](#códigos-de-error); sin CUIT en la config, `CONFIGURATION_ERROR`.

## Ítems (`items`)

Los comandos de los [ítems guardados](items.md). Un ítem (`Item`) tiene siempre todas sus claves, con lo vacío en `null`. `arcli items agregar "Remera lisa" --precio 15000 --alias remera --json`:

```json
{
  "actualizadoEl": "2026-12-01T12:14:00.000Z",
  "alias": "remera",
  "avisos": [],
  "codigo": null,
  "creadoEl": "2026-12-01T12:14:00.000Z",
  "descripcion": "Remera lisa",
  "id": "0b7f5e2a-1c3d-4e5f-9a8b-7c6d5e4f3a2b",
  "moneda": "PES",
  "precio": 15000,
  "ultimoUsoEl": null,
  "unidad": "unidad"
}
```

| Campo                       | Tipo             | Descripción                                                                                                    |
| --------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------- |
| `id`                        | `string`         | UUID; sirve como `<item>`                                                                                      |
| `descripcion`               | `string`         | Cómo sale en el comprobante. Se puede repetir entre ítems                                                      |
| `precio`                    | `number`         | El precio final, con IVA incluido, de una `unidad`                                                             |
| `moneda`                    | `string`         | El código de ARCA (`PES`, `DOL`)                                                                               |
| `unidad`                    | `string`         | `unidad` si no se dijo otra; una [común](validation-rules.md#unidades-comunes), por su singular (`kg`, `hora`) |
| `alias`, `codigo`           | `string \| null` | El alias, en minúsculas y sin tildes                                                                           |
| `ultimoUsoEl`               | `string \| null` | Reservado: por ahora, `null`                                                                                   |
| `creadoEl`, `actualizadoEl` | `string`         | ISO 8601 en UTC                                                                                                |

Lo que devuelve cada comando:

| Comando                           | JSON                                                                                                                                                                                                             |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items [texto]`                   | `{ "items": [Item] }`, en el orden de la lista; sin ítems (o sin coincidencias), `[]`                                                                                                                            |
| `items ver`, `agregar` y `editar` | `Item` con `avisos`                                                                                                                                                                                              |
| `items eliminar`                  | `{ "eliminado": { "id": "…", "alias": "remera", "descripcion": "Remera lisa" }, "avisos": [] }`, con `alias` en `null` si no tenía                                                                               |
| `items aumentar` y `reducir`      | `{ "items": [Item], "porcentaje": 8.3, "redondeo": 100, "avisos": [] }`: los elegidos, cada uno con `precioAnterior`; si es igual a `precio`, ese no cambió ni se guardó. `redondeo` es `null` sin `--redondear` |

`avisos` es un `string[]`: la copia diaria que no se hizo y, en `aumentar` y `reducir`, cuántos ítems quedaron igual por ser de otra moneda. En texto, el de la copia sale en stderr.

Los errores son `ITEM_NOT_FOUND`, `ITEM_ALREADY_EXISTS`, `ITEM_CHANGED`, `ITEM_DELETE_CONFIRMATION`, `ITEM_PRICES_CONFIRMATION`, `LOCAL_DATA_ERROR` (con `detalles.motivo`) e `INPUT_VALIDATION_ERROR` (con `detalles.items` si la descripción es de varios), de la [tabla de códigos](#códigos-de-error); sin CUIT en la config, `CONFIGURATION_ERROR`.

## El archivo de `--exportar`

En `clientes`, `items`, `pendientes` y `resumen`, el `.json` es el mismo objeto de `--json`. El `.csv` es como el de [`comprobantes`](#comprobantes-de-un-período-comprobantes): UTF-8 con BOM, `;` entre columnas, importes con coma y sin `$`, fechas `DD/MM/AAAA`, lo vacío sin nada y un apóstrofo adelante de un texto que empieza con `=`, `+`, `-` o `@`.

El `.xlsx` lleva las mismas columnas y filas que el `.csv`, también en `comprobantes`, en una sola hoja con los títulos fijos y con filtro:

- **Número:** los importes (con dos decimales), el punto de venta, el número del comprobante, la cotización, las cantidades y el porcentaje. Las notas de crédito van en negativo.
- **Fecha:** `DD/MM/AAAA`.
- **Texto:** lo demás, también los documentos y el CAE, que se ven enteros. Uno que empieza con `=` va como es, sin apóstrofo: no se ejecuta.

Lo que no está queda como celda vacía, no como `0`.

| Comando      | Columnas                                                                                                                                                                                                                                                                                  |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clientes`   | `Razón social`, `Nombre de fantasía`, `Alias`, `Tipo de documento`, `Documento` (sin guiones ni puntos, como en `comprobantes`), `Condición de IVA`, `Domicilio`, `Emails`, `Teléfono`, `Contacto`, `Notas`, `País`, `CUIT del país`, `ID impositivo`, `Valores habituales`, `Último uso` |
| `items`      | `Descripción`, `Precio`, `Moneda` (código de ARCA), `Unidad`, `Alias`, `Código`, `Último uso`                                                                                                                                                                                             |
| `pendientes` | `Estado`, `Comprobante`, `Documento`, `Receptor`, `Moneda`, `Total`, `Fecha`, `Por qué no salió`                                                                                                                                                                                          |
| `resumen`    | `Dato` y `Valor`: una fila por cada dato de la pantalla, con sus avisos y lo que falta                                                                                                                                                                                                    |

## Acceso directo y autocompletado

`arcli acceso-directo --json` devuelve dónde quedó el acceso directo:

```json
{
  "reemplazado": false,
  "ruta": "/Users/ana/Desktop/ARCLI.app",
  "usaArcliInstalado": false
}
```

| Campo               | Tipo      | Descripción                                                                                        |
| ------------------- | --------- | -------------------------------------------------------------------------------------------------- |
| `reemplazado`       | `boolean` | Ya había un acceso directo de ARCLI en esa carpeta y se actualizó                                  |
| `ruta`              | `string`  | Ruta del acceso directo                                                                            |
| `usaArcliInstalado` | `boolean` | Se creó desde el código fuente (`bun run dev`): abre el `arcli` instalado en lugar del que lo creó |

`arcli completado --json`, `arcli completado instalar --json` y `arcli completado desinstalar --json` devuelven el estado del autocompletado:

```json
{
  "cambio": true,
  "instalado": true,
  "ruta": "/Users/ana/.zshrc",
  "shell": "zsh"
}
```

| Campo       | Tipo      | Descripción                                                                       |
| ----------- | --------- | --------------------------------------------------------------------------------- |
| `cambio`    | `boolean` | Solo en `instalar` y `desinstalar`: si se modificó el archivo de inicio del shell |
| `instalado` | `boolean` | El autocompletado queda instalado                                                 |
| `ruta`      | `string`  | Archivo de inicio del shell (`~/.zshrc`, `~/.bashrc`…)                            |
| `shell`     | `string`  | `bash`, `zsh` o `fish`                                                            |

## Ayuda en JSON

`arcli <comando> --json --ayuda` (o `--json ayuda`) devuelve la ayuda del comando en stdout, con exit `0`. Sin `--json` sale en texto; la clave `json` de la config no la cambia. La ayuda que acompaña un error de uso no cambia: el error ya sale en JSON por su lado. Para `arcli fc --json --ayuda` (recortado):

```json
{
  "argumentos": [],
  "comando": "arcli fc",
  "comandos": [],
  "descripcion": "Factura C por atajo, con ayuda guiada para previsualizar o emitir",
  "detalle": "Comprobante\n  - Factura C, tipo ARCA 11. Es lo mismo que arcli factura c.\n…",
  "opciones": [
    { "descripcion": "usar entorno de testing en esta ejecución", "flags": "--testing" },
    {
      "descripcion": "importe total del comprobante, por ejemplo 15000 o \"1.500,50\"",
      "flags": "-m, --monto <numero>"
    }
  ],
  "uso": "arcli fc [opciones]"
}
```

| Campo         | Tipo             | Descripción                                                                                        |
| ------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| `argumentos`  | `array`          | Argumentos posicionales: `nombre`, `descripcion` y `obligatorio`                                   |
| `comando`     | `string`         | El comando completo, desde `arcli`                                                                 |
| `comandos`    | `array`          | Subcomandos visibles: `nombre` y `descripcion`. Vacío si no tiene                                  |
| `descripcion` | `string`         | Qué hace el comando                                                                                |
| `detalle`     | `string \| null` | Lo que la ayuda en texto muestra después de las opciones (reglas, ejemplos), sin colores; o `null` |
| `opciones`    | `array`          | Opciones visibles (sin los alias ocultos): `flags` y `descripcion`                                 |
| `uso`         | `string`         | La línea de uso                                                                                    |

## Formato de errores

Los errores salen en JSON con `--json` o, sin el flag, si la config tiene `json=true`. Van a stderr y el proceso termina con exit code `1` (`PENDING_NOT_EMITTED`, con `2` si ARCA rechazó alguno).

Todos tienen las mismas cuatro claves:

| Campo        | Tipo                      | Descripción                                                                             |
| ------------ | ------------------------- | --------------------------------------------------------------------------------------- |
| `codigo`     | `string`                  | Código estable del error (ver [códigos](#códigos-de-error))                             |
| `detalles`   | `object \| array \| null` | Datos del error, según el código (ver la tabla de abajo): un objeto, una lista o `null` |
| `error`      | `string`                  | Mensaje para mostrar                                                                    |
| `sugerencia` | `string \| null`          | Qué hacer; `null` cuando no hay nada que sugerir                                        |

Si la entrada quedó incompleta porque falló una consulta a ARCA, el código es `INPUT_VALIDATION_ERROR` y `detalles.codigoCausa` trae el de la falla (`UNEXPECTED_ERROR`, `TRANSIENT_ERROR`, `PADRON_SERVICE_NOT_AUTHORIZED`, `WSFE_SERVICE_NOT_AUTHORIZED`, `ARCA_VOUCHER_QUERY_ERROR`…): podés pasar el dato o resolver la causa y reintentar. Sale al facturar con `--cuit` sin IVA receptor (ni en la config) si falla el padrón, y en una nota FCE sin `--afecha` si falla la consulta del asociado. Si ARCA contestó que no figura, que no lo tiene o no informa el dato, `detalles` es `null`.

En los errores de ARCA, `detalles.errores` trae cada error con `codigo` y `mensaje`. Si también están `detalles.errors`, o `code` y `msg` en cada error, `detalles.deprecado` avisa que se sacan en la 3.0.0.

Las formas de `detalles`, por código; los códigos que no están lo traen siempre en `null`. Una clave con un valor vacío (`null` o `""`) no sale: por ejemplo, `salida` si el instalador no escribió nada.

| `codigo`                        | `detalles`                                                                        | Cuándo                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INPUT_VALIDATION_ERROR`        | `null`                                                                            | Un flag, un argumento o una regla                                                                                                                                                                                                                                                                                                                                                        |
|                                 | `{ campos: [{ mensaje, ruta }] }`                                                 | El JSON de `--cargar`, con una clave o un tipo incorrecto, en todas las familias                                                                                                                                                                                                                                                                                                         |
|                                 | `[{ mensaje, ruta }]`                                                             | Un dato del comprobante o de la config guardada que no pasa su esquema                                                                                                                                                                                                                                                                                                                   |
|                                 | `{ codigoCausa }`                                                                 | Falta un dato porque falló una consulta a ARCA                                                                                                                                                                                                                                                                                                                                           |
|                                 | `{ ruta }` o `{ cause, ruta }`                                                    | El archivo de `--cargar` no existe, o no es un JSON válido                                                                                                                                                                                                                                                                                                                               |
|                                 | `{ permisos }`                                                                    | ARCA no reconoce los permisos de embarque de una `E`                                                                                                                                                                                                                                                                                                                                     |
|                                 | `{ campo }`                                                                       | El dato inválido: en `clientes agregar` y `editar`, `documento`, `cuit`, `dni`, `alias`, `emails`, `condicionIva`, `paisDestino`…; al facturar con un cliente guardado o guardarlo, `cliente`, `guardarCliente`, `receptorNombre` o `receptorDomicilio`. Puede venir con `codigoCausa`                                                                                                   |
| `CONFIGURATION_ERROR`           | `null`                                                                            | Falta un dato de la config                                                                                                                                                                                                                                                                                                                                                               |
|                                 | `{ ruta }`                                                                        | El archivo del certificado, de la clave o de la config con el problema                                                                                                                                                                                                                                                                                                                   |
|                                 | `{ faltan: [clave] }`                                                             | Las claves de la config que faltan para WSFEX                                                                                                                                                                                                                                                                                                                                            |
| `ARCA_LAST_VOUCHER_ERROR`       | `{ deprecado, errores: [{ code, codigo, mensaje, msg }] }`                        |                                                                                                                                                                                                                                                                                                                                                                                          |
|                                 | `{ errores: [] }`                                                                 | ARCA contestó sin errores, pero sin el último número                                                                                                                                                                                                                                                                                                                                     |
| `ARCA_PARAMETERS_ERROR`         | `{ deprecado, errores: [{ code, codigo, mensaje, msg }] }`                        |                                                                                                                                                                                                                                                                                                                                                                                          |
| `ARCA_VOUCHER_QUERY_ERROR`      | `{ deprecado, errores: [{ code, codigo, mensaje, msg }] }` o `{ errores: [] }`    | Vacío si ARCA no informó ninguno, y siempre en la `E`                                                                                                                                                                                                                                                                                                                                    |
| `ARCA_QUOTATION_ERROR`          | `{ deprecado, errores: [{ code, codigo, mensaje, msg }], errors }`                | A, B, C, FCE, recibo y `parametros cotizacion`; `errores` puede ser `[]` y `errors`, faltar                                                                                                                                                                                                                                                                                              |
|                                 | `{ errores: [] }`                                                                 | La `E`: WSFEX contestó, sin esa moneda                                                                                                                                                                                                                                                                                                                                                   |
| `ARCA_EXPORT_ERROR`             | `{ errores: [{ codigo, mensaje }] }`                                              |                                                                                                                                                                                                                                                                                                                                                                                          |
|                                 | `{ errores: [] }`                                                                 | WSFEX contestó sin errores, pero sin el último número o el último ID de solicitud                                                                                                                                                                                                                                                                                                        |
| `FCE_OBLIGATION_ERROR`          | `{ deprecado, errores: [{ codigo, mensaje }], errors }`                           |                                                                                                                                                                                                                                                                                                                                                                                          |
| `FCE_STATUS_ERROR`              | `{ errores: [{ codigo, mensaje }] }`                                              | Vacío si ARCA contestó sin errores, pero algo que no se puede leer                                                                                                                                                                                                                                                                                                                       |
| `EMISSION_UNCERTAIN`            | `{ causa, numero, entorno, puntoVenta, tipoArca }`                                | En la `E`, también `idSolicitud`. `pendiente`, si quedó guardado en esta computadora ([detalle](#emisión-sin-confirmar)). `cae`, solo si [una venta igual ya está emitida](#una-venta-igual-que-ya-está-emitida)                                                                                                                                                                         |
| `BATCH_VALIDATION_ERROR`        | `{ comprobantes: [{ codigo, error, indice, sugerencia }] }`                       | Cada uno suma `codigoCausa` si falló una consulta ([detalle](#validación-y-errores-del-lote)). `pendientes`, con [`--dejar-pendiente`](#dejar-pendiente-al-emitir)                                                                                                                                                                                                                       |
| `BATCH_EMISSION_ERROR`          | `{ procesados, fallo, sinProcesar, total, codigoCausa }`                          | Y `fila`, con una planilla; `sinConfirmar`, `numero` y `pendiente`, si hay que verificar; `ventasIguales`, si [alguna ya está emitida](#una-venta-igual-que-ya-está-emitida); `pendientes`, con [`--dejar-pendiente`](#dejar-pendiente-al-emitir). `codigoCausa` es `CANCELLED` si se cortó con una señal o si uno no se envió por la demora ([detalle](#validación-y-errores-del-lote)) |
| `CERTIFICATE_EXPIRED`           | `{ entorno, vencimiento }` o `null`                                               | `null` en `certificado importar`                                                                                                                                                                                                                                                                                                                                                         |
| `PDF_PLUGIN_INSTALL_ERROR`      | `{ salida }` o `{}`                                                               | Ya no sale; se saca en la 3.0.0                                                                                                                                                                                                                                                                                                                                                          |
| `CLIENT_ALREADY_EXISTS`         | `{ campo }`                                                                       | `documento` o `alias`: el dato que ya tiene otro cliente guardado. `documento` también para uno del exterior que ya está (el mismo país y el mismo ID impositivo o, si no lo tienen los dos, el mismo nombre)                                                                                                                                                                            |
| `ITEM_ALREADY_EXISTS`           | `{ campo }`                                                                       | `alias`: el dato que ya tiene otro ítem guardado                                                                                                                                                                                                                                                                                                                                         |
| `PDF_ISSUER_INCOMPLETE`         | `{ faltan: [clave] }`                                                             | Las claves `emisor.*` de la config que faltan                                                                                                                                                                                                                                                                                                                                            |
| `EMAIL_NOT_CONFIGURED`          | `{ faltan: [clave] }` o `null`                                                    | Las claves `email.*` que faltan. `null` si están todas y lo que falla es el archivo de la contraseña                                                                                                                                                                                                                                                                                     |
| `LOCAL_DATA_ERROR`              | `{ motivo }`                                                                      | Por qué no se pudo usar la base (la tabla de abajo dice cuáles)                                                                                                                                                                                                                                                                                                                          |
| `FILE_REPLACE_CONFIRMATION`     | `{ ruta }`                                                                        | El archivo que ya existe                                                                                                                                                                                                                                                                                                                                                                 |
| `VAT_BOOK_REPLACE_CONFIRMATION` | `{ ruta }`                                                                        | La carpeta que ya tiene los archivos                                                                                                                                                                                                                                                                                                                                                     |
| `VAT_BOOK_INCOMPLETE`           | `{ periodo, revisado, huecos, bordes, sinDetalle, sinRevisar, noRepresentables }` | Lo que falta del mes ([detalle](#libro-iva-digital-libro-iva))                                                                                                                                                                                                                                                                                                                           |
| `ARCA_VOUCHER_CHECK_ERROR`      | `{ errores: [{ codigo, mensaje }] }`                                              | `constatar`; `errores` puede ser `[]`                                                                                                                                                                                                                                                                                                                                                    |
| `WSCDC_SERVICE_NOT_AUTHORIZED`  | `{ errores: [{ codigo, mensaje }] }` o `null`                                     | `null` si lo rechazó el login en WSAA                                                                                                                                                                                                                                                                                                                                                    |
| `UNEXPECTED_ERROR`              | `null` o `{ ruta }`                                                               | `{ ruta }`: al escribir un archivo falló y no se pudo volver al anterior, que quedó en esa ruta                                                                                                                                                                                                                                                                                          |

Con [`--dejar-pendiente`](#dejar-pendiente-al-emitir), los `detalles` de un comprobante solo suman `pendiente`, el id con que quedó guardado (con un código que da `null`, pasan a ser un objeto).

Un comprobante **rechazado por ARCA no es un error del comando**: sale como resultado normal (stdout, `estado: "rechazado"`, con `errores` y `observaciones`), pero el exit code es `2`.

| Exit code | Cuándo                                                                                                                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`       | Todo bien: comprobantes aprobados (también `observado`, que tiene CAE), vista previa o, en `constatar`, constatado                                                                                                                                      |
| `1`       | Error: entrada inválida, configuración, red, ARCA sin respuesta o un lote cortado con `Ctrl+C` con algo pendiente. Con `--revisar`, algún comprobante con errores: la revisión sale en stdout y no hay error en stderr ([detalle](#revisar-sin-emitir)) |
| `2`       | ARCA rechazó al menos un comprobante. En un lote, revisá `estado` de cada uno. En `constatar`, no constatado: el motivo va en `observaciones`                                                                                                           |
| Señal     | Segundo `Ctrl+C` (o `SIGTERM`) mientras se emite: escribe lo que se sabe y termina por la señal (`130` o `143` en la mayoría de las shells). Sin nada enviado, también con la primera y sin salida                                                      |

Dos comandos de diagnóstico informan un problema sin que sea un error: `arcli config revisar` con `ok: false` y `arcli estado` con `listo: false` salen por stdout con exit code `0`. Para saber si está todo listo, leé `ok` o `listo` en el JSON, no el exit code.

El exit code dice cómo terminó el comando, no si alguien leyó la salida: si quien la lee la corta (`| head`, `less` y `q`), ARCLI termina igual, con su exit code. Si la salida se cortó al emitir, buscá el comprobante con `arcli ultimos` o `arcli consultar` antes de reintentar, aunque el exit code sea `0`.

Si no se puede escribir la salida por otro motivo, como el disco lleno, ARCLI también termina lo que estaba haciendo (la emisión, el PDF, el lote). Si el sistema informa el error, sale con `1`, o con `2` si hubo un rechazo (en un lote, los demás pueden estar emitidos), y lo avisa por la otra salida, con los números que se emitieron, el comando para verlos y, si un PDF que elegiste no se generó, de cuál. Si en el disco entró una parte, el sistema puede no informarlo: un JSON cortado con exit code `0` tampoco dice que no se emitió. El asistente no sigue preguntando ni emite si no puede escribir en stdout: si ya había emitido y elegiste el PDF, no lo genera cuando falta preguntar sus datos, y el aviso lo dice. Ahí el aviso va siempre en texto, también con `json=true` en la config.

- **Falló stdout:** el resultado puede faltar o estar cortado. Con `--json`, el aviso es un error en stderr con las cuatro claves de siempre: `codigo` `OUTPUT_WRITE_ERROR`, `detalles` en `null`, el motivo en `error` y lo emitido en `sugerencia` (`null` si no se emitió nada). Si el comando ya daba un error, como `BATCH_EMISSION_ERROR`, sale ese, con lo mismo al final de su `sugerencia`. Como con cualquier error, el [aviso del certificado](#aviso-del-certificado) puede ir antes, en texto.
- **Falló stderr:** sin `--json`, el aviso y el error del comando, si lo hubo, salen por stdout. Con `--json` no se escribe nada más, para que stdout sea solo el JSON del resultado: si el exit code no es `0` y no hay un error en stderr ni un resultado en stdout, buscá el comprobante antes de reintentar.

```json
{
  "codigo": "OUTPUT_WRITE_ERROR",
  "detalles": null,
  "error": "No se pudo escribir toda la salida: no queda espacio en el disco.",
  "sugerencia": "Se emitió: Factura C del punto de venta 3, 42. Verificalo con `arcli ultimos fc --pv 3 --cantidad 2 --testing`."
}
```

### Códigos de error

| Código                                | Comando                                                                                                                                                              | Qué pasó                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Qué hacer                                                                                                                                                                                                                                                                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INPUT_VALIDATION_ERROR`              | todos                                                                                                                                                                | Flags, argumentos o JSON de `--cargar` inválidos o incompletos, `--testing` con `--produccion` incluidos. En `constatar`, también un QR al que le falta un dato o un error de formato de ARCA (1 a 10) o una observación sobre un dato de la consulta (101, 113 a 118). También un dato guardado en `config.json` que no es válido (por ejemplo, un CUIT con otra cantidad de dígitos). Con `detalles.codigoCausa`, falló una consulta a ARCA                 | Corregí lo que indican `error` y `detalles`; con `detalles.codigoCausa`, alcanza con pasar el dato o reintentar; no se emitió nada                                                                                                                                                                                  |
| `CONFIGURATION_ERROR`                 | todos los que usan ARCA, `config`                                                                                                                                    | Falta un dato de la config (CUIT, certificado, clave), los archivos del certificado o la clave no se pueden usar, o `config.json` no es un JSON válido. Un dato guardado que no es válido sale como `INPUT_VALIDATION_ERROR`                                                                                                                                                                                                                                  | `arcli config revisar` y `arcli config establecer`                                                                                                                                                                                                                                                                  |
| `BATCH_VALIDATION_ERROR`              | facturación con lote                                                                                                                                                 | Algún comprobante del lote es inválido; no se emitió ninguno                                                                                                                                                                                                                                                                                                                                                                                                  | Según el `codigo` de cada ítem de `detalles.comprobantes`: corregí el archivo, reintentá (`TRANSIENT_ERROR`, la red; `codigoCausa` dice si falló una consulta) o, si `error` habla del certificado o del login, revisá el certificado; después corré el lote completo ([detalle](#validación-y-errores-del-lote))   |
| `BATCH_EMISSION_ERROR`                | facturación con lote                                                                                                                                                 | El lote se cortó a mitad; los procesados salen antes por stdout                                                                                                                                                                                                                                                                                                                                                                                               | No reemitas los que tienen CAE. Si viene `detalles.sinConfirmar`, verificalo con el comando que trae `error`; si no, el de `detalles.fallo` no se emitió. Después reintentá `detalles.sinProcesar`. `detalles.codigoCausa` dice por qué se cortó                                                                    |
| `EMISSION_UNCERTAIN`                  | facturación                                                                                                                                                          | Falló la llamada que emite o de su respuesta no se puede saber si se emitió (por ejemplo, sin CAE ni rechazo): puede haberse emitido igual. Con `detalles.cae`, no se mandó nada: una venta igual ya está emitida                                                                                                                                                                                                                                             | No lo cargues de nuevo: con `detalles.pendiente`, `arcli pendientes reintentar <id>`; sin él, seguí la `sugerencia` ([detalle](#emisión-sin-confirmar)). Con `detalles.cae`, fijate si es la misma ([detalle](#una-venta-igual-que-ya-está-emitida))                                                                |
| `CANCELLED` en `detalles.codigoCausa` | facturación con lote                                                                                                                                                 | El lote se cortó con una señal, o uno no se envió porque pasó más de 1 minuto desde que se guardó: lo de `sinProcesar` no se envió ([detalle](#cortar-mientras-se-emite))                                                                                                                                                                                                                                                                                     | No reemitas los que tienen CAE; reintentá los de `detalles.sinProcesar`                                                                                                                                                                                                                                             |
| `CANCELLED`                           | facturación y exportación, un comprobante                                                                                                                            | Pasó más de 1 minuto entre guardarlo en esta computadora y enviarlo (por ejemplo, se suspendió): no se envió nada a ARCA y se puede repetir                                                                                                                                                                                                                                                                                                                   | Repetí la emisión                                                                                                                                                                                                                                                                                                   |
| `TRANSIENT_ERROR`                     | los que usan ARCA, menos `estado`                                                                                                                                    | WSAA o ARCA informan un estado pasajero (ticket vigente, transacción activa). No sale si otro error lo envuelve: en `estado` es `ARCA_UNAVAILABLE`, en un lote `BATCH_VALIDATION_ERROR` o `BATCH_EMISSION_ERROR`, y en la llamada que emite `EMISSION_UNCERTAIN`                                                                                                                                                                                              | Esperá y reintentá sin cambiar nada: un par de minutos si es `coe.alreadyAuthenticated`, unos segundos si es una transacción activa. En una consulta, repetí la consulta y no la emisión                                                                                                                            |
| `UNEXPECTED_ERROR`                    | todos                                                                                                                                                                | Error sin código propio: red, ARCA que no contesta a tiempo (30 segundos; el login en WSAA, 60), login en WSAA (certificado rechazado o revocado; uno vencido corta antes con `CERTIFICATE_EXPIRED`), respuesta inesperada de ARCA o un archivo que no se pudo leer o escribir (permisos, es una carpeta, disco lleno)                                                                                                                                        | Leé `error`; si es de red o de ARCA, reintentá más tarde; si es de un archivo, seguí la `sugerencia`                                                                                                                                                                                                                |
| `OUTPUT_WRITE_ERROR`                  | todos                                                                                                                                                                | No se pudo escribir stdout (por ejemplo, el disco lleno). El comando terminó igual lo que hacía: al facturar, puede haberse emitido ([detalle](#formato-de-errores))                                                                                                                                                                                                                                                                                          | No reintentes sin verificar: `sugerencia` dice lo emitido y el comando para verlo; si es `null`, no se emitió nada                                                                                                                                                                                                  |
| `ARCA_UNAVAILABLE`                    | `estado`                                                                                                                                                             | ARCA no respondió a la consulta de estado                                                                                                                                                                                                                                                                                                                                                                                                                     | Reintentá en unos minutos; si persiste, ARCA está caído                                                                                                                                                                                                                                                             |
| `ARCA_PARAMETERS_ERROR`               | `parametros <tabla>`                                                                                                                                                 | ARCA devolvió un error al consultar una tabla o los puntos de venta (`detalles.errores`)                                                                                                                                                                                                                                                                                                                                                                      | Revisá el mensaje de ARCA; suele ser pasajero. Si el certificado no está autorizado a `wsfe`, no sale este código: `parametros` da `WSFE_SERVICE_NOT_AUTHORIZED` y `estado`, `ARCA_UNAVAILABLE`                                                                                                                     |
| `ARCA_QUOTATION_ERROR`                | `parametros cotizacion`, facturación en moneda extranjera sin `--cm`, `fe`                                                                                           | ARCA no devolvió una cotización válida para la moneda (`detalles.errores`, vacío si no informó ninguno)                                                                                                                                                                                                                                                                                                                                                       | Revisá el código de moneda (`arcli parametros monedas`; en `fe`, `error` lista las que tienen cotización) o pasá la cotización con `--cm` (sin `--misma-moneda`)                                                                                                                                                    |
| `ARCA_LAST_VOUCHER_ERROR`             | facturación, `ultimos`                                                                                                                                               | ARCA devolvió un error al pedir el último número (`detalles.errores`), o contestó sin un número que se pueda leer (`detalles.errores` vacío); al facturar, ese comprobante no se emitió                                                                                                                                                                                                                                                                       | Si es del punto de venta (11002), revisá `arcli parametros puntos-venta`; si no, el mensaje de ARCA y reintentá (con `detalles.errores` vacío no hay mensaje: reintentá en unos minutos); en `ultimos`, la consulta y no la emisión                                                                                 |
| `ARCA_VOUCHER_QUERY_ERROR`            | `ultimos`, `consultar` y `pdf generar`, `email enviar`, `whatsapp`, y el asociado de `nce` y `nde`                                                                   | ARCA contestó con un error o con una respuesta inesperada al consultar un comprobante (`detalles.errores`, vacío si no informó ninguno): no se sabe si existe. En `fe`, `nce` y `nde`, solo la respuesta sin los datos (número, tipo de exportación o moneda): un error es `ARCA_EXPORT_ERROR`. Si vino con su número y su CAE, `error` dice que existe y que ARCLI no pudo leer sus datos, y `ultimos` no falla: lo muestra en su lugar con `error`, y avisa | Si es pasajero, volvé a consultar; si no, corregí lo que dice ARCA. Si estabas verificando una emisión, no la reintentes hasta saberlo. En una nota A, B, C o FCE sale como aviso, con otro texto si el asociado es de un punto de venta que no es de web service (en FCE sin `--afecha`, `INPUT_VALIDATION_ERROR`) |
| `VOUCHER_NOT_FOUND`                   | `consultar`, `pdf generar`, `email enviar`, `whatsapp`                                                                                                               | El comprobante no existe en ese punto de venta y entorno, o está guardado en esta computadora sin el detalle y ARCA no lo da (`error` lo dice)                                                                                                                                                                                                                                                                                                                | Revisá tipo, número, `--pv` y entorno; `arcli ultimos` lista los emitidos                                                                                                                                                                                                                                           |
| `TAXPAYER_NOT_FOUND`                  | `padron`                                                                                                                                                             | El CUIT no figura en el padrón de ese entorno                                                                                                                                                                                                                                                                                                                                                                                                                 | Revisá el número; en testing el padrón tiene datos ficticios (`sugerencia` trae un CUIT de prueba)                                                                                                                                                                                                                  |
| `CLIENT_NOT_FOUND`                    | `clientes ver`, `editar` y `eliminar`, `comprobantes --cliente`, y facturación con `--cliente` o la clave `cliente` (en un lote, dentro de `BATCH_VALIDATION_ERROR`) | No hay un cliente guardado con ese id, alias o documento (tampoco uno eliminado)                                                                                                                                                                                                                                                                                                                                                                              | Revisá lo escrito                                                                                                                                                                                                                                                                                                   |
| `CLIENT_ALREADY_EXISTS`               | `clientes agregar` y `editar`                                                                                                                                        | Otro cliente guardado ya tiene ese documento o ese alias (`detalles.campo`), o el del exterior ya está guardado                                                                                                                                                                                                                                                                                                                                               | Usá otro alias, o editá el cliente que ya está                                                                                                                                                                                                                                                                      |
| `CLIENT_CHANGED`                      | `clientes editar` y `agregar`                                                                                                                                        | Otro ARCLI cambió el cliente mientras se editaba o, al agregar uno que ya estaba, mientras se comparaba: no se guardó nada                                                                                                                                                                                                                                                                                                                                    | Volvé a abrirlo y repetí el cambio; al agregar, volvé a agregarlo para compararlo con lo nuevo                                                                                                                                                                                                                      |
| `CLIENT_DELETE_CONFIRMATION`          | `clientes eliminar`                                                                                                                                                  | Eliminar un cliente necesita confirmación y, sin terminal o con `--json`, no se puede preguntar (o se contestó que no). No se tocó nada                                                                                                                                                                                                                                                                                                                       | Sumá `--confirmar` (en una terminal, se pregunta)                                                                                                                                                                                                                                                                   |
| `ITEM_NOT_FOUND`                      | `items ver`, `editar`, `eliminar`, `aumentar` y `reducir`, y facturación con un ítem guardado (antes de ARCA)                                                        | No hay un ítem guardado con ese alias, descripción o id (tampoco uno eliminado)                                                                                                                                                                                                                                                                                                                                                                               | Revisá lo escrito (la sugerencia trae hasta 3 parecidos) o miralos con `arcli items`                                                                                                                                                                                                                                |
| `ITEM_ALREADY_EXISTS`                 | `items agregar` y `editar`                                                                                                                                           | Otro ítem guardado ya tiene ese alias                                                                                                                                                                                                                                                                                                                                                                                                                         | Usá otro alias, o editá el que ya está                                                                                                                                                                                                                                                                              |
| `ITEM_CHANGED`                        | `items editar`, `aumentar` y `reducir`                                                                                                                               | Otro ARCLI cambió el ítem (o uno de los ítems) mientras tanto: no se guardó nada                                                                                                                                                                                                                                                                                                                                                                              | Repetí el comando                                                                                                                                                                                                                                                                                                   |
| `ITEM_DELETE_CONFIRMATION`            | `items eliminar`                                                                                                                                                     | Eliminar un ítem necesita confirmación y, sin terminal o con `--json`, no se puede preguntar (o se contestó que no). No se tocó nada                                                                                                                                                                                                                                                                                                                          | Sumá `--confirmar`                                                                                                                                                                                                                                                                                                  |
| `ITEM_PRICES_CONFIRMATION`            | `items aumentar` y `reducir`                                                                                                                                         | Cambiar los precios necesita confirmación y, sin terminal o con `--json`, no se puede preguntar (o se contestó que no). No se cambió ninguno                                                                                                                                                                                                                                                                                                                  | Sumá `--confirmar`                                                                                                                                                                                                                                                                                                  |
| `LOCAL_DATA_ERROR`                    | `datos`, `datos copias`, `datos restaurar`, `pendientes`, `clientes`, `items`, `comprobantes` y facturación con un cliente o un ítem guardado (antes de ARCA)        | No se pudo leer o restaurar una base de esta computadora; el motivo va en `detalles.motivo`: `danada`, `otra-base`, `version-nueva`, `base-tomada`, `solo-lectura`, `disco-lleno`, `no-disponible`, `ruta-larga` (el mismo vocabulario que `guardadoLocal.motivo` y `problema`) o `no-existe` (esa copia no está). Al restaurar, nada se toca                                                                                                                 | Lo que dice la sugerencia: elegir otra copia, actualizar ARCLI o cerrar los otros ARCLI                                                                                                                                                                                                                             |
| `LOCAL_DATA_RESTORE_CONFIRMATION`     | `datos restaurar`                                                                                                                                                    | Restaurar reemplaza la base actual y, sin terminal o con `--json`, no se puede preguntar (o se contestó que no). No se tocó nada                                                                                                                                                                                                                                                                                                                              | Sumá `--reemplazar` (en una terminal, se pregunta)                                                                                                                                                                                                                                                                  |
| `FILE_REPLACE_CONFIRMATION`           | `--exportar`, `planilla`                                                                                                                                             | El archivo (`detalles.ruta`) ya existe: no se tocó.                                                                                                                                                                                                                                                                                                                                                                                                           | Sumá `--reemplazar` para pisarlo, o elegí otra ruta                                                                                                                                                                                                                                                                 |
| `VAT_BOOK_INCOMPLETE`                 | `libro-iva`                                                                                                                                                          | Falta algo del mes (un número, un borde, el detalle completo o uno que no se puede escribir); no se escribió nada. `detalles` trae cada lista con su comando ([detalle](#libro-iva-digital-libro-iva))                                                                                                                                                                                                                                                        | Corré los comandos de `detalles` y volvé a generar el libro                                                                                                                                                                                                                                                         |
| `VAT_BOOK_NOT_APPLICABLE`             | `libro-iva`                                                                                                                                                          | No hay libro que armar: monotributo, sujeto exento, o solo comprobantes C sin `emisor.condicionIva`                                                                                                                                                                                                                                                                                                                                                           | Si la condición está mal, cambiala con `arcli config establecer emisor.condicionIva`                                                                                                                                                                                                                                |
| `VAT_BOOK_REPLACE_CONFIRMATION`       | `libro-iva`                                                                                                                                                          | La carpeta del libro (`detalles.ruta`) ya tiene los archivos de ese mes; no se tocaron                                                                                                                                                                                                                                                                                                                                                                        | Sumá `--reemplazar` o elegí otra carpeta con `--carpeta`                                                                                                                                                                                                                                                            |
| `PADRON_SERVICE_NOT_AUTHORIZED`       | `padron`                                                                                                                                                             | El certificado no está autorizado para `ws_sr_constancia_inscripcion`                                                                                                                                                                                                                                                                                                                                                                                         | Autorizalo como `wsfe` ([certificados](obtencion-certificados.md)). Al facturar no corta: se usa `ivaReceptor` de la config con un aviso                                                                                                                                                                            |
| `FCE_SERVICE_NOT_AUTHORIZED`          | `fce obligado`, `fce estado`                                                                                                                                         | El certificado no está autorizado para `wsfecred`                                                                                                                                                                                                                                                                                                                                                                                                             | Autorizalo como `wsfe` ([certificados](obtencion-certificados.md)). Con `verificarFce` o en una nota FCE con `--anulacion` no corta: sale como aviso                                                                                                                                                                |
| `WSFE_SERVICE_NOT_AUTHORIZED`         | facturación (A, B, C, FCE, recibo), `ultimos`, `consultar` y `parametros`                                                                                            | El certificado no está autorizado a facturar (`wsfe`). Al facturar, ese comprobante no se emitió                                                                                                                                                                                                                                                                                                                                                              | Autorizalo en WSASS (testing) o en el Administrador de Relaciones (producción): [certificados](certificado-testing-completa.md#3-autorizar-el-servicio-web)                                                                                                                                                         |
| `WSFEX_SERVICE_NOT_AUTHORIZED`        | `fe`, `nce`, `nde`, `factura e`, `nota-credito e`, `nota-debito e`, `ultimos` y `consultar` con `fe`, `nce` o `nde`, y `parametros` con una tabla de exportación     | El certificado no está autorizado para `wsfex`                                                                                                                                                                                                                                                                                                                                                                                                                | Autorizalo como `wsfe` ([certificados](obtencion-certificados.md)) o configurá `exportacion.cert.*`/`exportacion.key.*`                                                                                                                                                                                             |
| `ARCA_EXPORT_ERROR`                   | `fe`, `nce`, `nde`, `factura e`, `nota-credito e`, `nota-debito e`, `ultimos` y `consultar` con `fe`, `nce` o `nde`, y `parametros` con una tabla de exportación     | WSFEX devolvió un error al consultar una tabla, un número, un comprobante, el ID de solicitud o la cotización (`detalles.errores`), o contestó sin un último número o un ID de solicitud que se pueda leer (`detalles.errores` vacío)                                                                                                                                                                                                                         | Revisá el mensaje de ARCA. Al facturar sale antes de emitir: no se emitió nada. En `ultimos` y `consultar`, y por el asociado de una nota, no se sabe si el comprobante existe: si estabas verificando una emisión, no la reintentes hasta saberlo                                                                  |
| `FCE_OBLIGATION_ERROR`                | `fce obligado`                                                                                                                                                       | ARCA no pudo informar si el receptor está obligado a FCE (`detalles.errores`)                                                                                                                                                                                                                                                                                                                                                                                 | Revisá el CUIT y la fecha; los códigos de ARCA vienen en el mensaje. Al facturar sale como aviso                                                                                                                                                                                                                    |
| `FCE_STATUS_ERROR`                    | `fce estado`                                                                                                                                                         | ARCA no pudo informar el estado de las FCE (`detalles.errores`), o mandó algo incompleto o que no se puede leer                                                                                                                                                                                                                                                                                                                                               | Revisá el mensaje de ARCA y las fechas; si es pasajero, repetí en unos minutos                                                                                                                                                                                                                                      |
| `WSCDC_SERVICE_NOT_AUTHORIZED`        | `constatar`                                                                                                                                                          | El certificado no está autorizado para `wscdc` (WSAA lo rechaza, o WSCDC contesta 600 o 601, con `detalles.errores`)                                                                                                                                                                                                                                                                                                                                          | Autorizalo como `wsfe` ([certificados](obtencion-certificados.md))                                                                                                                                                                                                                                                  |
| `ARCA_VOUCHER_CHECK_ERROR`            | `constatar`                                                                                                                                                          | WSCDC contestó con un error (formato, CUIT no activa, error interno; `detalles.errores`) o sin decir si está constatado                                                                                                                                                                                                                                                                                                                                       | Revisá el mensaje de ARCA y el dato que nombra; si es pasajero, repetí en unos minutos. No es un "no constatado"                                                                                                                                                                                                    |
| `CERTIFICATE_REQUEST_PENDING`         | `certificado generar`                                                                                                                                                | Ya hay un pedido del entorno sin importar, aunque su clave no se pueda leer (el mensaje dice cuál)                                                                                                                                                                                                                                                                                                                                                            | Importá el certificado de ese pedido, o sumá `--reemplazar` para descartarlo y armar otro                                                                                                                                                                                                                           |
| `CERTIFICATE_INVALID`                 | `certificado importar`                                                                                                                                               | El archivo no tiene un certificado X.509                                                                                                                                                                                                                                                                                                                                                                                                                      | Usá el `.crt` que bajaste de ARCA, sin abrirlo ni guardarlo con otro programa                                                                                                                                                                                                                                       |
| `CERTIFICATE_CUIT_MISMATCH`           | `certificado importar`                                                                                                                                               | El certificado es de otro CUIT que el de la config                                                                                                                                                                                                                                                                                                                                                                                                            | Bajalo con la clave fiscal del CUIT configurado, o cambiá `cuit`                                                                                                                                                                                                                                                    |
| `CERTIFICATE_EXPIRED`                 | todos los que usan ARCA, `certificado importar`                                                                                                                      | El certificado del entorno ya venció ([detalle](#certificado-vencido)); en `importar`, el que se quiso cargar                                                                                                                                                                                                                                                                                                                                                 | Renovalo con `arcli certificado generar`                                                                                                                                                                                                                                                                            |
| `CERTIFICATE_ENVIRONMENT_UNKNOWN`     | `certificado importar`                                                                                                                                               | El emisor no es una autoridad de ARCA conocida                                                                                                                                                                                                                                                                                                                                                                                                                | Si es de ARCA, indicá el entorno con `--testing` o `--produccion`                                                                                                                                                                                                                                                   |
| `CERTIFICATE_KEY_MISMATCH`            | `certificado importar`                                                                                                                                               | El certificado no corresponde a la clave del pedido ni a la configurada, o esa clave no se pudo leer (también la del pedido pendiente, `<entorno>.nueva.key`)                                                                                                                                                                                                                                                                                                 | Bajá el certificado que creaste con el último CSR de `arcli certificado generar`                                                                                                                                                                                                                                    |
| `CERTIFICATE_REPLACE_CONFIRMATION`    | `certificado importar`                                                                                                                                               | Ya hay otro certificado configurado para ese entorno                                                                                                                                                                                                                                                                                                                                                                                                          | Sumá `--reemplazar` (en una terminal, se pregunta)                                                                                                                                                                                                                                                                  |
| `DESKTOP_SHORTCUT_ERROR`              | `acceso-directo`                                                                                                                                                     | Windows no pudo crear el `.lnk`. Sin permiso en la carpeta, macOS y Linux dan `UNEXPECTED_ERROR`                                                                                                                                                                                                                                                                                                                                                              | Revisá los permisos de la carpeta y que PowerShell esté disponible                                                                                                                                                                                                                                                  |
| `SCHEDULED_TASK_ERROR`                | `programadas activar`, `programadas desactivar`                                                                                                                      | El sistema no dejó crear o sacar la tarea que emite los programados, o acá no se puede (Linux sin systemd). `sugerencia` dice qué hacer                                                                                                                                                                                                                                                                                                                       |
| `PDF_PLUGIN_INSTALL_ERROR`            | ninguno                                                                                                                                                              | Ya no sale: no hay plugin que instalar. Se saca en la 3.0.0                                                                                                                                                                                                                                                                                                                                                                                                   | No hace falta                                                                                                                                                                                                                                                                                                       |
| `PDF_PLUGIN_MISSING`                  | ninguno                                                                                                                                                              | Ya no sale: los PDF se generan sin plugin. Se saca en la 3.0.0                                                                                                                                                                                                                                                                                                                                                                                                | No hace falta                                                                                                                                                                                                                                                                                                       |
| `PENDING_NOT_DISCARDED`               | `pendientes descartar`                                                                                                                                               | Alguno de los pedidos no se descartó                                                                                                                                                                                                                                                                                                                                                                                                                          | Mirá el `motivo` de cada uno en `resultados`, en stdout                                                                                                                                                                                                                                                             |
| `PENDING_NOT_EMITTED`                 | `pendientes reintentar`, `programadas correr`                                                                                                                        | Alguno de los pedidos no se emitió o no se sabe si se emitió; con exit code `2` si ARCA rechazó alguno. El resultado sale igual en stdout                                                                                                                                                                                                                                                                                                                     | Mirá el `motivo` de cada uno en `resultados`, en stdout; en `programadas correr`, también `fallas`                                                                                                                                                                                                                  |
| `PDF_ISSUER_INCOMPLETE`               | `pdf generar`, `email enviar`, `whatsapp`                                                                                                                            | Faltan datos del emisor                                                                                                                                                                                                                                                                                                                                                                                                                                       | Cargalos con los comandos de `sugerencia`                                                                                                                                                                                                                                                                           |
| `PDF_GENERATION_ERROR`                | `pdf generar`, `email enviar`, `whatsapp`                                                                                                                            | No se pudo generar o escribir el PDF, o lo emitió otro sistema con otros tributos o con CAEA, que ARCLI todavía no dibuja; el comprobante no cambia                                                                                                                                                                                                                                                                                                           | Lo que diga `error`. El de otro sistema, pedilo ahí                                                                                                                                                                                                                                                                 |
| `EMAIL_NOT_CONFIGURED`                | `email probar`, `email enviar`; al emitir, en `email.error`                                                                                                          | Falta una clave de `email.*` (`detalles.faltan`), o el archivo de la contraseña no está, no se puede leer o está vacío. No se conectó                                                                                                                                                                                                                                                                                                                         | Completalo con `arcli email configurar`                                                                                                                                                                                                                                                                             |
| `EMAIL_CONNECTION_ERROR`              | `email probar`, `email enviar`; al emitir, en `email.error`                                                                                                          | No se pudo conectar con el servidor, no contestó a tiempo, no cifró la conexión, su certificado no es válido, no deja entrar con usuario y contraseña o cortó antes de recibir el email. No salió                                                                                                                                                                                                                                                             | Lo que diga `sugerencia`                                                                                                                                                                                                                                                                                            |
| `EMAIL_AUTH_ERROR`                    | `email probar`, `email enviar`; al emitir, en `email.error`                                                                                                          | El servidor no aceptó el usuario o la contraseña                                                                                                                                                                                                                                                                                                                                                                                                              | Escribila de nuevo con `arcli email configurar`; en Gmail va la [de aplicación](email.md#con-gmail)                                                                                                                                                                                                                 |
| `EMAIL_SEND_ERROR`                    | `email probar`, `email enviar`; al emitir, en `email.error`                                                                                                          | El servidor no aceptó el email (remitente, destinatario, tope de envíos) o no puede en este momento, también si contesta un error pasajero al entrar. No salió                                                                                                                                                                                                                                                                                                | Lo que diga `sugerencia`: revisar las direcciones, o esperar y repetir                                                                                                                                                                                                                                              |
| `EMAIL_UNCERTAIN`                     | `email probar`, `email enviar`; al emitir, en `email.error`                                                                                                          | El servidor recibió el email entero, pero se cortó o no contestó antes de confirmarlo: puede haber salido                                                                                                                                                                                                                                                                                                                                                     | No lo repitas sin mirar si llegó                                                                                                                                                                                                                                                                                    |
| `PDF_*` en `pdf.error`                | facturación con PDF                                                                                                                                                  | No es un error del comando: el comprobante se emitió y falló solo el PDF                                                                                                                                                                                                                                                                                                                                                                                      | Ver [errores del PDF](#errores-del-pdf); no reemitas                                                                                                                                                                                                                                                                |

### Errores JSON de validación

Cuando el error viene de Zod o de validación de entrada:

```json
{
  "codigo": "INPUT_VALIDATION_ERROR",
  "detalles": [
    {
      "mensaje": "Falta el dato: monto.",
      "ruta": ["montoTotal"]
    }
  ],
  "error": "Hay parámetros inválidos o incompletos en la entrada.",
  "sugerencia": null
}
```

Si el dato inválido está en la config guardada, `error` lo dice con la clave pública y `sugerencia` trae cómo arreglarlo (con varios, de a uno). `detalles` usa el nombre del archivo:

```json
{
  "codigo": "INPUT_VALIDATION_ERROR",
  "detalles": [
    {
      "mensaje": "El CUIT debe tener 11 dígitos",
      "ruta": ["cuit"]
    }
  ],
  "error": "La configuración guardada tiene un dato inválido. `cuit`: el CUIT debe tener 11 dígitos.",
  "sugerencia": "Corregilo con `arcli config establecer cuit <valor>` o borralo con `arcli config eliminar cuit`."
}
```

Si el archivo de `--cargar` no es un JSON válido, `detalles.cause` trae el motivo, con línea y columna cuando se conocen y sin nada de su contenido:

```json
{
  "codigo": "INPUT_VALIDATION_ERROR",
  "detalles": {
    "cause": "el JSON está mal escrito en la línea 3, columna 1",
    "ruta": "/Users/ana/Documents/facturas/datos.json"
  },
  "error": "No se pudo leer el archivo JSON .../facturas/datos.json: el JSON está mal escrito en la línea 3, columna 1.",
  "sugerencia": null
}
```

### Errores JSON de uso

Una opción desconocida, un valor faltante o un comando que no existe también sale en JSON cuando corresponde (`--json` o `json=true` en la config), con exit code `1`. El mensaje es el de commander traducido al español, en una sola línea. `--ayuda` y `--version` no son errores; `-V` tampoco, pero solo así, exacto, y en cualquier lugar salvo que otro error salga antes (`arcli fc -x -V` da opción desconocida `-x`): un argumento como `-Vx` o `-Ventas.sa` es una opción desconocida. Si el comando lleva argumentos y uno empieza con `-` (un alias como `-Ventas.sa`), poné `--` antes de los valores, con los flags antes: `arcli config establecer --json -- cuenta <CBU> -Ventas.sa`. La `sugerencia` del error trae ese comando armado y la ayuda del comando, por si era un flag mal escrito. En PowerShell escribí `'--'`, entre comillas: sin ellas, PowerShell se lo queda al llamar a `arcli` y no llega; la sugerencia ya lo trae así en Windows.

```json
{
  "codigo": "INPUT_VALIDATION_ERROR",
  "detalles": null,
  "error": "opción desconocida `--montoo` (¿quisiste decir `--monto`?)",
  "sugerencia": "Usá `arcli ayuda` o `arcli <comando> --ayuda` para ver comandos y opciones."
}
```

### Errores JSON de configuración

```json
{
  "codigo": "CONFIGURATION_ERROR",
  "detalles": null,
  "error": "Falta la ruta del certificado para testing. Configurala con `arcli config establecer cert.testing <ruta>`.",
  "sugerencia": null
}
```

Si el `config.json` tiene JSON inválido, sale con el mismo código, la ruta del archivo y qué hacer:

```json
{
  "codigo": "CONFIGURATION_ERROR",
  "detalles": { "ruta": "/Users/ana/Library/Preferences/arcli/config.json" },
  "error": "El archivo de configuración tiene JSON inválido y no se puede leer.",
  "sugerencia": "Corregilo a mano, o renombralo (por ejemplo, a config.json.bak) y volvé a cargar los datos con `arcli config establecer` o desde \"Configuración\" en `arcli`. ARCLI no lo borra ni lo pisa."
}
```

### Certificado vencido

Con el certificado del entorno vencido, los comandos que van a ARCA cortan antes de autenticar en WSAA: no se envió nada y no hay que verificar. Con `--json` no sale el banner, solo este error en stderr:

```json
{
  "codigo": "CERTIFICATE_EXPIRED",
  "detalles": { "entorno": "produccion", "vencimiento": "20/11/2026" },
  "error": "El certificado de producción venció el 20/11/2026: ARCA no lo acepta.",
  "sugerencia": "Renovalo con `arcli certificado generar --produccion` y cargá el .crt de ARCA con `arcli certificado importar <archivo>`. Guía: https://arcli.com.ar/empezar/certificado-testing/"
}
```

Si el vencido es el propio de exportación (`exportacion.cert.<entorno>`), el `codigo` y los `detalles` son los mismos y cambian los textos:

```json
{
  "codigo": "CERTIFICATE_EXPIRED",
  "detalles": { "entorno": "produccion", "vencimiento": "20/11/2026" },
  "error": "El certificado de exportación de producción venció el 20/11/2026: ARCA no lo acepta.",
  "sugerencia": "Sacá uno nuevo en ARCA, autorizalo a `wsfex` y cargá el .crt con `arcli config establecer exportacion.cert.produccion <ruta>` (si cambió la clave, también `exportacion.key.produccion`). Guía: https://arcli.com.ar/referencia/configuracion/#certificados-de-exportación-wsfex"
}
```

### Emisión sin confirmar

Si falla la llamada que emite en ARCA (red, 120 segundos sin contestar, transacción activa, también si viene en la respuesta como error 502) o de lo que contestó no se puede saber si se emitió, no se sabe si el comprobante quedó autorizado: pudo emitirse y perderse la respuesta. **No reintentes sin verificar**, porque se duplicaría.

Antes de dar este error, ARCLI consulta en ARCA el número que mandó, sin volver a mandar nada:

| Lo que hay en ese número                                                           | Qué sale                                                                                                                                          |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tu comprobante                                                                     | El resultado de siempre, con su CAE y exit code `0`. Un aviso (en `avisos`) dice que se confirmó consultando a ARCA. Un lote sigue con el próximo |
| Otro comprobante                                                                   | Este error, y `error` dice que el número lo ocupa otro                                                                                            |
| Uno que puede ser el tuyo, que ARCA no informa como aprobado o que no se pudo leer | Este error, y `error` pide revisarlo                                                                                                              |
| Nada (se vuelve a mirar a los segundos)                                            | Este error, sin decir que no se emitió: ARCA puede tardar en mostrarlo                                                                            |
| ARCA no contesta la consulta                                                       | Este error                                                                                                                                        |

La consulta suma, como mucho, 30 segundos, con el login incluido. Un rechazo no se consulta. Con un consumidor final sin identificar, el aviso aclara que una venta igual de otro programa con ese número no se distingue de la tuya: si facturás con otro, revisalo. En una emisión confirmada así, con `--bruto`, `respuesta` trae solo un `mensaje`, porque la de ARCA no llegó; en la `E` tampoco salen las observaciones de ARCA.

También sale si ARCA contesta y no dice si emitió: con un CAE que no se puede leer; sin CAE (también en ceros), sin resultado y sin errores; con un resultado que no es un rechazo y sin CAE; rechazado y con CAE, que se contradice (el CAE va en `detalles.causa`); o sin CAE ni resultado y con errores internos (500, 501 y 502; en la `E`, también 1000) o sin código. `error` y `detalles.causa` dicen qué contestó, por ejemplo `ARCA contestó sin CAE, sin resultado y con errores: 501 Error interno de base de datos`. Cualquier otro error con código, sin CAE ni resultado, es un rechazo, aunque venga junto con uno interno.

Si el CAE se lee, no es este caso: el comprobante se muestra con su CAE aunque ARCA informe también un error (`estado: "observado"`, exit code `0`, con el error en `errores`) o aunque un evento, una observación o el vencimiento vengan con otra forma (`caeVencimiento` es `null` si no es una fecha; un texto suelto en `errores` o `eventos`, o en la `E` uno sin código, sale como `{"codigo": null, "mensaje": "…"}`).

`detalles` trae además `numero` (el que se le pidió a ARCA), `entorno`, `puntoVenta` y `tipoArca` (el código de ARCA del comprobante), para conciliarlo sin leer la `sugerencia`. `pendiente` es el id con que quedó guardado en los [datos locales](configuration.md#datos-locales); si no se pudo guardar, no está. En A, B y C ese número no queda reservado: si otro programa emitió a la vez, puede figurar con un comprobante suyo. Por eso, si no quedó `pendiente`, la `sugerencia` pide consultarlo con `arcli consultar` y comparar el receptor y el total: si son de otro, el tuyo no salió con ese número.

**Cómo resolverlo:** con `pendiente`, la `sugerencia` trae el comando, con el principio del id y su entorno. `arcli pendientes reintentar <pendiente>` hace esa consulta por vos: si está emitido, te da su CAE; si no existe en ARCA, lo emite con el mismo número (con `--json` o sin terminal, solo si sumás `--emitir`). No lo cargues además con su comando. Sin `pendiente`, seguí la `sugerencia`.

Los pasos previos no cuentan: si falla el login en WSAA (por ejemplo, un certificado no autorizado; uno vencido corta antes, con [`CERTIFICATE_EXPIRED`](#certificado-vencido)) o el pedido del último número, no se envió nada: sale como `ARCA_LAST_VOUCHER_ERROR` si ARCA devolvió errores, o como `UNEXPECTED_ERROR` o `TRANSIENT_ERROR` si falló o no contestó a tiempo la red o WSAA. Si el último número ya es el máximo de ARCA (99.999.999), tampoco se envía: es `INPUT_VALIDATION_ERROR`. La excepción es el ticket que vence justo entre esos pasos y la emisión: ese login va en la misma llamada que emite, y si falla o no contesta a tiempo sale `EMISSION_UNCERTAIN`: verificá antes de repetirla.

```json
{
  "codigo": "EMISSION_UNCERTAIN",
  "detalles": {
    "causa": "socket hang up",
    "numero": 42,
    "entorno": "testing",
    "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10",
    "puntoVenta": 3,
    "tipoArca": 11
  },
  "error": "No se pudo confirmar la emisión: socket hang up",
  "sugerencia": "Puede haberse emitido igual. Quedó entre los pendientes de esta computadora: no lo vuelvas a cargar. Con `arcli pendientes reintentar 3f0c1f5e --testing` lo buscamos en ARCA y, si no está emitido, te preguntamos antes de emitirlo (con `--json` o sin terminal, solo se emite si sumás `--emitir`)."
}
```

En la E el número ya está fijado en la solicitud, y ARCA no autoriza dos comprobantes con el mismo número. `detalles` suma `idSolicitud`. Con `pendiente`, la `sugerencia` es la misma. Sin él, manda a verificar ese número con `arcli consultar` y, si hay que reintentar, a usar los mismos `--numero` e `--id-solicitud` (sin `--id-solicitud` si `causa` dice que ARCA contestó con otro comprobante o con uno que ya había autorizado, como se explica abajo):

```json
{
  "codigo": "EMISSION_UNCERTAIN",
  "detalles": {
    "causa": "socket hang up",
    "idSolicitud": 42,
    "numero": 7,
    "entorno": "testing",
    "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10",
    "puntoVenta": 3,
    "tipoArca": 19
  },
  "error": "No se pudo confirmar la emisión: socket hang up",
  "sugerencia": "Puede haberse emitido igual. Quedó entre los pendientes de esta computadora: no lo vuelvas a cargar. Con `arcli pendientes reintentar 3f0c1f5e --testing` lo buscamos en ARCA y, si no está emitido, te preguntamos antes de emitirlo (con `--json` o sin terminal, solo se emite si sumás `--emitir`)."
}
```

El ID de la solicitud es de todo el emisor, no de un punto de venta: si dos programas emiten una E a la vez, pueden mandar el mismo, y ARCA le contesta al segundo con el comprobante del primero, aprobado y sin ningún error. ARCLI no lo toma como propio: si ARCA contesta con un CAE y otro tipo, punto de venta o número, o dice que ya lo había autorizado, consulta el número y, si no está el tuyo, sale este error. `causa` lo dice (`ARCA contestó con otro comprobante (tipo 19, punto de venta 4, número 72)`) y `arcli pendientes reintentar` lo manda con otro ID si hace falta. Si no quedó `pendiente`, la `sugerencia` manda a reintentar sin `--id-solicitud`: con el mismo, ARCA contestaría siempre lo mismo.

A mano, la verificación va con `consultar` y no con `ultimos`: si después se emitieron más comprobantes que las filas de la lista, el número no aparece y parece no emitido. Solo `VOUCHER_NOT_FOUND` dice que ARCA no lo tiene todavía; como el pedido puede llegar tarde, antes de cargarlo de nuevo seguí [estos pasos](usar-desde-backend.md#verificar-antes-de-reintentar). Con cualquier otro error (`ARCA_VOUCHER_QUERY_ERROR`, `ARCA_EXPORT_ERROR`, `TRANSIENT_ERROR` o uno de red) todavía no se sabe: repetí la consulta, no la emisión. La excepción es uno que existe y no se pudo leer: `error` lo dice, con su CAE, y ya está emitido.

En un lote, el mismo caso corta el lote sin reintentar y sale como `BATCH_EMISSION_ERROR` con `detalles.sinConfirmar` (el índice que hay que verificar), `detalles.numero` (el de ese comprobante) y `detalles.pendiente`.

### Una venta igual que ya está emitida

Si una emisión quedó sin confirmar y cargás la misma venta otra vez, antes de mandarla ARCLI consulta en ARCA el número de la que quedó pendiente en esta computadora. Si está emitida, **no manda nada**: guarda ese comprobante con su CAE, cierra su pendiente y sale `EMISSION_UNCERTAIN` con `detalles.cae` y exit code `1`:

```json
{
  "codigo": "EMISSION_UNCERTAIN",
  "detalles": {
    "causa": "una venta igual, que había quedado sin confirmar, ya está emitida",
    "cae": "75000000000001",
    "entorno": "testing",
    "numero": 42,
    "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10",
    "puntoVenta": 3,
    "tipoArca": 11
  },
  "error": "No se mandó nada: ya está emitida una venta igual, que había quedado sin confirmar. Es la factura C 00003-00000042 (CAE 75000000000001).",
  "sugerencia": "Si es la misma, ya está emitida: no la repitas. Si es otra venta, repetí el comando y sale."
}
```

- **Cuándo son iguales:** el mismo CUIT y entorno, tipo de comprobante, punto de venta, receptor, total y moneda. La fecha no cuenta.
- **Frena una sola vez** por cada una que quedó sin confirmar. Si es otra venta, repetí el comando y sale. En la `E`, sin `--numero` ni `--id-solicitud`: los de `detalles` son los de la que ya salió. Si el pendiente no se pudo cerrar (lo dice `sugerencia`), la próxima vez vuelve a frenar.
- **En una terminal, sin `--emitir`,** muestra el comprobante emitido y pregunta **¿Es otra venta?**: con "No, ya está emitida" (la marcada; también Esc y Ctrl+C) no se manda nada y el exit code es `0`; con "Sí, emitir otra" sale en la misma corrida. Con `--emitir`, o `emitir` en `true` en la config, no pregunta: es el error.
- **Si ARCA no la tiene, no contesta o ese número es de otro comprobante,** no frena y se emite como siempre. La consulta puede sumar unos segundos. Sin una igual pendiente no hay ninguna consulta de más.
- **En un lote** se miran todas antes de mandar la primera, y si alguna ya está emitida no se manda ninguna: sale [`BATCH_EMISSION_ERROR` con `ventasIguales`](#validación-y-errores-del-lote) y `procesados` en `0`. Si recién se ve con alguna ya mandada, el lote se corta ahí y `procesados` no es `0`: no lo mandes entero de nuevo, sino los de `sinProcesar` y, si es otra venta, también esa. Dos iguales adentro del mismo lote salen las dos.
- **La `E` con el mismo `--numero` y el mismo `--id-solicitud`** que la que quedó sin confirmar no frena, tampoco por otra igual, porque ARCA no la autoriza dos veces: sale con su CAE y un aviso.
- **No mira** las que se dejaron pendientes sin mandar (`sin-enviar`) ni las `a-revisar`, y tampoco se aplica a `pendientes reintentar`, `--revisar` ni `--previsualizar`.

### Dejar pendiente al emitir

Con `--dejar-pendiente`, si ARCA no contesta antes de mandar el comprobante (la vista previa, el login o el último número), queda en los [pendientes](#comprobantes-pendientes-pendientes) de esta computadora con sus datos, en estado `sin-enviar`. Cuando ARCA conteste se emite con `arcli pendientes reintentar`, sin cargarlo de nuevo. **Si ARCA contesta, `--emitir --dejar-pendiente` emite el comprobante de verdad:** no es una forma de guardarlo para después. El error, su `codigo` y el exit code son los de siempre, con el id en `detalles`:

```json
{
  "codigo": "UNEXPECTED_ERROR",
  "detalles": { "pendiente": "3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10" },
  "error": "socket hang up",
  "sugerencia": "Quedó pendiente en esta computadora (3f0c1f5e): no está emitido y no hace falta cargarlo de nuevo. Lo ves con `arcli pendientes --testing` y, cuando ARCA conteste, lo emitís con `arcli pendientes reintentar 3f0c1f5e --testing`."
}
```

- **La `sugerencia`** suma a la de siempre que quedó pendiente. En un lote dice cuáles quedaron, por su lugar en el archivo, en vez de mandar a reintentarlos, y aparte cuáles hay que volver a cargar.
- **Con un array en `--cargar`,** `detalles.pendientes` trae los ids de los que quedaron, en el orden del archivo, aunque sea uno. En `BATCH_VALIDATION_ERROR` son los válidos; en `BATCH_EMISSION_ERROR`, los que no se llegaron a mandar. El que quedó sin confirmar sigue en `detalles.pendiente`, y no se repite. No vuelvas a cargar los que quedaron pendientes sin descartarlos antes.
- **Si no se pudo guardar,** el id no está y el motivo va al final de `sugerencia`. En un lote dice cuáles no quedaron. Si no quedó ninguno, la `sugerencia` empieza con la de siempre.
- **Una E con un cliente guardado y el país por nombre** no queda si ARCA no llegó a confirmar qué país es: la `sugerencia` dice que lo escribas por código.
- **Sin el flag,** un script no guarda nada y la salida no cambia. Con otro error (un dato, el certificado, un rechazo) o cortado con `Ctrl+C`, tampoco se guarda.
- **Con `--revisar`, `--previsualizar` o sin nada que pida emitir,** es un `INPUT_VALIDATION_ERROR` antes de hablar con ARCA. No es una clave de `--cargar` ni de la config.

### Cortar mientras se emite

`Ctrl+C` (o `SIGTERM`) con un comprobante ya enviado a ARCA no corta en el momento: se espera la respuesta, para no dejar la emisión sin confirmar. En texto, un aviso en stderr lo dice; con `--json` no hay aviso. La llamada que emite nunca se cancela ni se repite. Si todavía no se envió nada (la vista previa, las preguntas, el login, el primer número, la espera si otro ARCLI tiene tomada la base de pendientes), corta como siempre.

- **Un comprobante:** si ARCA contesta, o si lo confirma la [consulta](#emisión-sin-confirmar) que sigue cuando no contesta claro, la salida y el exit code son los de siempre.
- **Un lote:** termina el que está en curso y no empieza el siguiente. Muestra los ya procesados y sale con `1` y `BATCH_EMISSION_ERROR`, con `detalles.codigoCausa` en `CANCELLED`: lo de `detalles.sinProcesar` (también una vista previa pendiente) no se emitió y se puede reintentar. Si no quedó ninguno pendiente, la salida y el exit code son los de siempre. En la terminal, los procesados salen seguidos debajo del resumen, sin abrir la vista del resultado.
- **Segundo `Ctrl+C`:** deja de esperar, también la consulta (a menos de medio segundo del primero cuenta como el mismo, porque `npx` lo reenvía). Un comprobante sale como [`EMISSION_UNCERTAIN`](#emisión-sin-confirmar), con su comando para verificarlo. Un lote, como `BATCH_EMISSION_ERROR`: si el que estaba en curso se había enviado, va en `detalles.sinConfirmar` con su `numero` y `codigoCausa` es `EMISSION_UNCERTAIN`; si no, `CANCELLED`. Los PDF no se generan (`pdf.error`), y después de escribir todo el proceso termina por la señal (`130` con `Ctrl+C` en la mayoría de las shells).
- **Más de 1 minuto sin enviarlo:** si entre guardar el comprobante en esta computadora y enviarlo pasa más de 1 minuto (se suspendió justo ahí), no se envía. Uno solo sale con `1` y `codigo` `CANCELLED`; en un lote, `BATCH_EMISSION_ERROR` con `codigoCausa` `CANCELLED`, `error` con el motivo y el resto en `detalles.sinProcesar`. Se puede repetir.

```json
{
  "codigo": "BATCH_EMISSION_ERROR",
  "detalles": { "procesados": 2, "fallo": 3, "sinProcesar": [3, 4, 5], "total": 5, "codigoCausa": "CANCELLED" },
  "error": "Cortaste el lote con Ctrl+C.\nYa se emitieron: #1 y #2.\nProcesados: 2 de 5.\nSin procesar: #3 a #5 (3).",
  "sugerencia": "Los procesados con CAE ya se emitieron: recordá no volver a cargarlos. El resto no se emitió: reintentá únicamente los que quedaron sin procesar."
}
```

Con todo contestado, mientras se genera el PDF o se manda el email:

- **Una señal:** no se lo espera más. El resultado sale completo: en `pdf.error`, o en un aviso en texto, `PDF_GENERATION_ERROR` ("Se cortó antes de generar el PDF.") para cada PDF que faltaba; los que ya se generaron salen con su archivo. El exit code es el de siempre: `0`, `2` con un rechazado, o `1` en un lote cortado.
- **Con [email](email.md#mandar-un-comprobante):** lo que todavía no se le entregó al servidor no sale, y `email.error` lo dice (`enviado: false`). Si el servidor ya lo había recibido, puede haber salido: `enviado: null` y `EMAIL_UNCERTAIN`. No cambia el exit code.
- **En `arcli email enviar`,** mientras se manda el email es igual, pero como es lo único que se pide, sale como error del comando, con `1`.
- **Otra, a medio segundo o más:** lo mismo, y después de escribir todo el proceso termina por la señal. Si quien lee la salida no la lee, se espera hasta dos segundos y puede quedar cortada.
- Con una sola señal y una salida que nadie lee, se espera hasta 30 segundos; después sale con `1` (o `2`, con un rechazado) y la salida queda cortada.
- Si una señal llegó mientras se esperaba a ARCA, los PDF de lo emitido se generan igual: la siguiente es la que no los espera.
- Con `npx` en Linux, npm puede terminar por la señal (`130`) aunque `arcli` haya salido con `0`: la salida igual está completa.
- En las preguntas del PDF, `Ctrl+C` es "No".

En el asistente, emitiendo, es lo mismo con dos diferencias para `Ctrl+C`: sin nada enviado (el último número, el login) no corta el proceso sino que vuelve al menú con "Cancelado. No se emitió nada.", y con una sola el asistente sigue hasta el menú. `SIGTERM` corta como en los comandos: sin nada enviado, enseguida; con algo enviado, espera la respuesta, la escribe y después termina el proceso, sin volver al menú. Mientras espera una consulta a ARCA, `Ctrl+C` corta la conexión y vuelve al menú y `SIGTERM` corta como siempre ([Volver, cancelar y salir](modo-interactivo.md#volver-cancelar-y-salir)).

### Errores transitorios o inesperados

```json
{
  "codigo": "TRANSIENT_ERROR",
  "detalles": null,
  "error": "ns1:coe.alreadyAuthenticated",
  "sugerencia": "ARCA todavía tiene abierta una sesión anterior. Esperá un par de minutos y probá de nuevo, con los mismos datos."
}
```

### Errores del PDF

Con `--json` el PDF se genera antes de escribir la salida, para ir en el mismo documento. Con `Ctrl+C` o `SIGTERM` en ese momento el JSON igual sale, con `pdf.error` ([Cortar mientras se emite](#cortar-mientras-se-emite)). Si el proceso se termina de otra forma no hay JSON, pero el comprobante ya está emitido: verificalo con `arcli ultimos` o `arcli consultar` antes de reintentar.

Un error del PDF **no** es un error del comando: el comprobante ya se emitió, así que el error va dentro del resultado, en `pdf.error`, y el código de salida no cambia. Los códigos son `PDF_ISSUER_INCOMPLETE` y `PDF_GENERATION_ERROR`, y `sugerencia` termina con el comando para generar el PDF después. Ver [PDF de comprobantes](pdf.md#salida).

Cuando no hay nadie que confirme la emisión y faltan los datos del emisor, cada comprobante que lleva PDF lo dice además en `avisos`, ya desde la vista previa ([detalle](pdf.md#si-faltan-los-datos-del-emisor)).

En `arcli pdf generar` y `arcli email enviar` el comprobante ya estaba emitido, así que esos mismos códigos sí son el error del comando: van a stderr, con stdout vacío y código de salida `1`. Si además pasó algo con la base de esta computadora (por ejemplo, estaba dañada y se apartó), va al final de `sugerencia`.

## Diferencias entre modos

| Modo              | Llama a ARCA   | Devuelve solicitud | Devuelve respuesta real                        | Contrato recomendado               |
| ----------------- | -------------- | ------------------ | ---------------------------------------------- | ---------------------------------- |
| texto             | depende        | sí                 | depende                                        | uso humano                         |
| `--json`          | depende        | sí                 | resumen serializado                            | automatización                     |
| `--json --bruto`  | depende        | sí                 | resumen + cruda (`respuesta`), si hubo emisión | automatización con detalle técnico |
| `--previsualizar` | solo consultas | sí                 | no                                             | revisión previa                    |
| `--emitir`        | sí             | sí                 | sí                                             | operación real                     |
