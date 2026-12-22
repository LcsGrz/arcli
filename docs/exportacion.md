[← Documentación](README.md)

# Exportación: Factura E y sus notas

La factura de exportación **E** usa otro servicio de ARCA (`wsfex`), con su propio certificado autorizado y su propio punto de venta. Lleva cliente y país de destino en vez de receptor con CUIT, y no discrimina IVA.

| Comprobante       | Atajo | Familia                |
| ----------------- | ----- | ---------------------- |
| Factura E         | `fe`  | `arcli factura e`      |
| Nota de crédito E | `nce` | `arcli nota-credito e` |
| Nota de débito E  | `nde` | `arcli nota-debito e`  |

Todos los flags están en la [referencia del CLI](cli-reference.md#factura-de-exportación-e-wsfex) y las reglas en [validaciones](validation-rules.md#factura-de-exportación-e).

## Factura de exportación E

### Cuándo usarlo

Cuando le vendés servicios o bienes a un cliente del exterior. Va por el servicio `wsfex`, que hay que autorizar en ARCA aparte de `wsfe`.

### Requisitos

- certificado autorizado a `wsfex` (ver [certificados](obtencion-certificados.md))
- opcional: la actividad de la tabla de WSFEX, por flag o en `exportacion.actividad`

### Comando

```bash
arcli fe --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 203 \
  --actividad 620100 --item "001|Servicios de consultoría|1|1500|unidad"
```

Si el cliente está guardado en [`arcli clientes`](clientes.md), `--cliente` trae su nombre, domicilio, país, CUIT del país e ID impositivo:

```bash
arcli fe --cliente acme-us --actividad 620100 --item "001|Servicios de consultoría|1|1500|unidad"
```

Hasta la 3.0, `--cliente` con un nombre que no es un cliente guardado y `--domicilio-cliente` siguen andando, con un aviso de deprecado: usá `--receptor-nombre` y `--receptor-domicilio`.

### Resultado esperado

- los apóstrofos, comillas, rayas y espacios copiados de una web o de Word van a ARCA como los simples (`O’Neill` como `O'Neill`)
- si un texto tiene letras que ARCA no guarda (`Ł`, `€`, otros alfabetos), un aviso dice cuáles y en qué dato: se puede emitir igual, pero en ARCA quedan como `¿`
- va en dólares (`DOL`) con la cotización de aduana que publica ARCA, salvo `--moneda` o `--cotizacion-moneda`
- la vista previa muestra cliente, destino, ítems y la solicitud de WSFEX: primero los datos hasta las fechas, después los ítems con su importe a la derecha y al pie el importe total (en una terminal angosta, cada ítem va con la descripción arriba y el importe debajo)

### El detalle de la E: rápido o por ítems

ARCA pide al menos un renglón (ítem) en cada comprobante `E`. El CLI lo carga de dos formas. La rápida, con `-m` (`--monto`), está deprecada y se saca en la 3.0.0: el total va a salir siempre de los ítems. Hasta entonces anda igual, con un aviso que dice qué `--item` usar en su lugar (en `--cargar`, lo mismo con `montoTotal`: el aviso sugiere `items`).

| Forma              | Flags                                                                        | Qué le manda a ARCA                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rápida (deprecada) | `-m` y, si querés, `--descripcion`                                           | Un solo renglón: la descripción (por defecto "Según detalle"), cantidad 1, unidad "unidades" (código 7) y el monto como precio                                            |
| Detallada          | uno o más `--item "descripcion\|cantidad\|precio\|unidad"`; `-m` es opcional | Un renglón por `--item`. El total es la suma de los renglones (cada uno redondeado a dos decimales); con `-m`, tiene que dar lo mismo: si no, es error antes de ir a ARCA |

Un solo renglón, para un servicio: lo mismo que la rápida con `-m 1500 --descripcion "Consultoría de software"`.

```bash
arcli fe --item "Consultoría de software|1|1500" --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" \
  --pais-destino 212 --previsualizar
```

Detallada, con bienes en litros: 1.000 litros de jugo de naranja a 1,50 USD.

```bash
arcli fe --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212 \
  --tipo-expo 1 --incoterm FOB --item "Jugo de naranja|1000|1,50|litros" --previsualizar
```

Detallada, con varios renglones (1.500 + 500 + 100 = 2.100):

```bash
arcli fe --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212 \
  --tipo-expo 1 --incoterm FOB --item "Jugo de naranja|1000|1,50|litros" \
  --item "Flete|1|500" --item "Seguro|1|100" --previsualizar
```

Con un anticipo que ya facturaste, una muestra sin cargo y un descuento: el anticipo se descuenta con la unidad `97` (seña o anticipo) en negativo, la muestra va a precio 0 y el descuento, con la `99` (bonificación), también en negativo. Total: 1.530 + 0 − 10 − 500 = 1.020.

```bash
arcli fe --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212 \
  --tipo-expo 1 --incoterm FOB --item "Jugo de naranja|1000|1,53|litros" --item "Muestra sin cargo|1|0" \
  --item "Descuento|1|-10|99" --item "Anticipo del 1/12|1|-500|97" --previsualizar
```

Con `--item`, `--descripcion` no se usa (avisa). El formato completo de `--item`, con código, y las unidades que se aceptan están en la [referencia](cli-reference.md#ítems).

En el [modo interactivo](modo-interactivo.md#ítems-de-la-e) no se pregunta el monto: el asistente arranca con un ítem con esos mismos valores por defecto ("Según detalle", cantidad 1, unidades) y el total es la suma de los que cargues. Su comando equivalente va siempre con `--item`, sin `-m`: el total es la suma.

### Errores comunes

- con `--monto` (deprecado) y `--item`, la suma de los ítems no da `--monto` (sin `--monto`, el total es la suma)
- la actividad no está en la tabla de WSFEX (no es la del padrón)

Detalle de flags: [Factura de exportación `E`](cli-reference.md#factura-de-exportación-e-wsfex).

## Nota de crédito o débito E

### Cuándo usarlo

Para ajustar una factura de exportación ya emitida: un descuento o una devolución (`nce`) o un cargo adicional (`nde`).

### Requisitos

- el número de la factura E (y su punto de venta, si es otro que el de la nota). En bienes y otros (`--tipo-expo 1` o `4`) es opcional: sin `--ar`, cliente, domicilio y destino van por flag, y va solo por comando (el asistente siempre pide el asociado)

### Comando

```bash
arcli nce --item "Ajuste de precio|1|500" --ar 1 --apv 4
```

### Resultado esperado

- cliente, destino, moneda, cotización y actividad salen de la factura, que ARCLI consulta en ARCA; los textos, de lo guardado en esta computadora si está. Si no, y ARCA los devuelve con `¿`, un aviso dice cuáles revisar
- la vista previa muestra la factura asociada con su fecha y su total

### Errores comunes

- ARCA no tiene la factura: revisá `--ar` y `--apv`
- la nota de crédito supera el total de la factura
- en servicios, otra cotización, moneda o destino que la factura: ARCA los rechaza

Detalle: [Notas de crédito y débito de exportación](cli-reference.md#notas-de-crédito-y-débito-de-exportación-e).
