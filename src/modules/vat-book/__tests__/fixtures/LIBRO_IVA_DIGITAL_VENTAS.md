# Archivos esperados del Libro IVA Digital de ventas

`LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt` y `LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt` son lo que ARCLI tiene que escribir para los once comprobantes de noviembre de 2026 de `vat-book-records.ts`, en el mismo orden. Se escribieron a mano, campo por campo, desde las fuentes oficiales de ARCA, no con código del proyecto:

- **Diseño de registros** (Anexo I, `libro-iva-digital-diseno-registros.pdf`, del 14/01/2025): posiciones, largos y tipos de `LIBRO_IVA_DIGITAL_VENTAS_CBTE` (266) y `LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS` (62).
- **Especificaciones** (`Libro-IVA-Digital-Especificaciones.pdf`, revisión 30/07/2025): cómo se llena cada campo.
- **Tablas del sistema** (`Libro-IVA-Digital-Tablas-del-Sistema.pdf`, del 26/02/2025): comprobantes, documentos, monedas, alícuotas y códigos de operación.

Todo es ficticio: CUITs de prueba, DNIs y nombres inventados.

## Reglas comunes

- **Codificación:** ISO 8859-1 (Latin-1), un byte por carácter. Las especificaciones aceptan ISO 8859-1 y Windows-1252.
- **Fin de línea:** CRLF después de cada línea, también la última. **[S]** La fuente no lo dice; se confirma en la prueba manual en el Portal.
- **Numéricos** (tipo 2): ceros a la izquierda. **Alfanuméricos** (tipo 3) y **alfabéticos** (tipo 1): blancos a la derecha (Especificaciones, consideraciones generales 2).
- **Importes:** 15 posiciones, 13 enteros y 2 decimales, sin coma ni punto, en positivo, también en las notas de crédito (consideraciones generales 1).
- **Moneda:** los importes van en la moneda original del comprobante, la que autorizó ARCA, sin redondeos de ARCLI; al importar se elige "Los importes están expresados en la Moneda Original del Comprobante".
- **Tipo de cambio** (campo 18): 4 enteros y 6 decimales sin separador, también con `PES` (`0001000000`).
- **Campos 11, 13, 14, 15, 16 y 21** (percepciones, impuestos internos y otros tributos): siempre `000000000000000`. ARCLI no informa tributos y un comprobante con tributos no entra: la fuente no dice a cuál de estos campos va cada tipo de tributo.
- **Campo 20** (código de operación): en blanco si hay IVA gravado ("en caso contrario se informará en blanco o cero"; se eligió el blanco).
- **Campo 22** (fecha de vencimiento o pago): siempre `00000000` (Especificaciones, campo 22: obligatorio solo para los tipos 017 y 018, de servicios públicos, que ARCLI no emite).
- **Campo 5** (número hasta): igual al campo 4 ("en el resto de los casos se consignará el dato registrado en el campo 4").

En las tablas, `0…0` es un importe de 15 ceros.

## `LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt`

| Campo (pos.)                | 1. FA 3-101            | 2. FB 3-201          | 3. FB 3-202            | 4. NCA 3-15       | 5. FA 3-102 USD       | 6. FA 3-103 exenta |
| --------------------------- | ---------------------- | -------------------- | ---------------------- | ----------------- | --------------------- | ------------------ |
| 1 fecha (1-8)               | `20261103`             | `20261105`           | `20261106`             | `20261110`        | `20261112`            | `20261114`         |
| 2 tipo (9-11)               | `001`                  | `006`                | `006`                  | `003`             | `001`                 | `001`              |
| 3 PV (12-16)                | `00003`                | `00003`              | `00003`                | `00003`           | `00003`               | `00003`            |
| 4 y 5 número (17-56)        | `…0101` ×2             | `…0201` ×2           | `…0202` ×2             | `…0015` ×2        | `…0102` ×2            | `…0103` ×2         |
| 6 documento (57-58)         | `80` CUIT              | `99` sin identificar | `96` DNI               | `80`              | `80`                  | `80`               |
| 7 identificación (59-78)    | `00000000030711111111` | 20 ceros             | `00000000000012345678` | `…30711111111`    | `…20111111112`        | `…30711111111`     |
| 8 nombre (79-108)           | `ACME S.A.`            | `CONSUMIDOR FINAL`   | `Peña Martínez, José`  | `ACME S.A.`       | `Globo Servicios SRL` | `ACME S.A.`        |
| 9 total (109-123)           | `000000017625000`      | `000000001210000`    | `000000001000000`      | `000000000121000` | `000000000121000`     | `000000005000000`  |
| 10 no gravado (124-138)     | `0…0`                  | `0…0`                | `0…0`                  | `0…0`             | `0…0`                 | `0…0`              |
| 12 exentas (154-168)        | `0…0`                  | `0…0`                | `0…0`                  | `0…0`             | `0…0`                 | `000000005000000`  |
| 17 moneda (229-231)         | `PES`                  | `PES`                | `PES`                  | `PES`             | `DOL`                 | `PES`              |
| 18 tipo de cambio (232-241) | `0001000000`           | `0001000000`         | `0001000000`           | `0001000000`      | `1452123456`          | `0001000000`       |
| 19 alícuotas (242)          | `2`                    | `1`                  | `1`                    | `1`               | `1`                   | `1`                |
| 20 operación (243)          | blanco                 | blanco               | blanco                 | blanco            | blanco                | `E`                |

| Campo (pos.)                | 7. FCE A 3-7      | 8. RB 3-9              | 9. FE 4-31 USD         | 10. FA 3-104 nombre largo        | 11. FB 3-203 con € |
| --------------------------- | ----------------- | ---------------------- | ---------------------- | -------------------------------- | ------------------ |
| 1 fecha (1-8)               | `20261117`        | `20261120`             | `20261121`             | `20261125`                       | `20261128`         |
| 2 tipo (9-11)               | `201`             | `009`                  | `019`                  | `001`                            | `006`              |
| 3 PV (12-16)                | `00003`           | `00003`                | `00004`                | `00003`                          | `00003`            |
| 4 y 5 número (17-56)        | `…0007` ×2        | `…0009` ×2             | `…0031` ×2             | `…0104` ×2                       | `…0203` ×2         |
| 6 documento (57-58)         | `80`              | `96`                   | `80`                   | `80`                             | `80`               |
| 7 identificación (59-78)    | `…30711111111`    | `00000000000023456789` | `00000000055000002126` | `…30722222223`                   | `…27222222228`     |
| 8 nombre (79-108)           | `ACME S.A.`       | `Sosa, Ana`            | `Acme Inc.`            | `Compañía Industrial y Comercia` | `Café EUR Norte`   |
| 9 total (109-123)           | `000000242000000` | `000000000060500`      | `000000000250000`      | `000000000363000`                | `000000000024200`  |
| 10 no gravado (124-138)     | `0…0`             | `0…0`                  | `0…0`                  | `0…0`                            | `0…0`              |
| 12 exentas (154-168)        | `0…0`             | `0…0`                  | `0…0`                  | `0…0`                            | `0…0`              |
| 17 moneda (229-231)         | `PES`             | `PES`                  | `DOL`                  | `PES`                            | `PES`              |
| 18 tipo de cambio (232-241) | `0001000000`      | `0001000000`           | `1450500000`           | `0001000000`                     | `0001000000`       |
| 19 alícuotas (242)          | `1`               | `1`                    | `1`                    | `1`                              | `1`                |
| 20 operación (243)          | blanco            | blanco                 | `X`                    | blanco                           | blanco             |

De dónde sale cada valor:

1. **Factura A con dos alícuotas.** Total = 100.000,00 + 21.000,00 (21 %) + 50.000,00 + 5.250,00 (10,5 %) = 176.250,00. Campo 19 = `2` ("se deberá consignar la cantidad total de ellas").
2. **Factura B a consumidor final sin identificar.** Documento `99` "Sin identificar / Venta global diaria" (tabla de documentos); campo 7 en ceros ("podrá ser cero en el supuesto de que el campo 6 sea igual a '99'"); campo 8 la leyenda `CONSUMIDOR FINAL` en mayúsculas (Especificaciones, campo 8). La base no guarda nombre: lo pone ARCLI.
3. **Factura B a un DNI.** Documento `96` (DNI). El nombre va como está guardado; la `ñ` es el byte `0xF1` y la `í` y la `é`, `0xED` y `0xE9` (Latin-1).
4. **Nota de crédito A.** Tipo `003`; importes en positivo (consideraciones generales 1: el `-` es solo para campos que "resultaran negativos").
5. **Factura A en dólares.** Moneda `DOL` (tabla de monedas); tipo de cambio `1452.123456` → `1452123456`. Los importes, en dólares (moneda original).
6. **Factura A exenta.** Todo en el campo 12 (exentas). La base no tiene filas de alícuota: el campo 19 pide `1` como mínimo, así que va una alícuota `0003` en cero, y el código de operación `E` ("si la alícuota de IVA es igual a cero … E - Operaciones exentas").
7. **FCE A.** Tipo `201` (tabla de comprobantes). Tiene vencimiento de pago en la base (17/12/2026), pero el campo 22 va en `00000000` (ver el campo 22 arriba).
8. **Recibo B.** Tipo `009` (tabla de comprobantes: RECIBOS B).
9. **Factura E en dólares.** Tipo `019`; documento `80` con la CUIT del país en el campo 7 (Especificaciones, campo 7: "código 80 y … tabla CUIT PAIS"); código de operación `X` (Exportación al exterior). **[S]** El total va como neto gravado de una alícuota `0003` (ver abajo) y no en no gravado; y siempre `X`, porque la base no distingue la zona franca (`Z`).
10. **Nombre de 60 caracteres.** `Compañía Industrial y Comercial del Litoral Sociedad Anónima` se corta a los primeros 30: `Compañía Industrial y Comercia` (30 bytes en Latin-1).
11. **Nombre con `€`.** `Café € Norte`: el `€` no está en ISO 8859-1 y se escribe `EUR` **[S]**; queda `Café EUR Norte`.

## `LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt`

Un registro por fila de alícuota, en el orden de los comprobantes ("si el archivo cabeceras se informan los registros … 8, 3 y 567, entonces el archivo alícuotas debe mantener ese orden"). Tipo, punto de venta y número son los del comprobante. La alícuota, con el código de la tabla en 4 dígitos (`0003` 0 %, `0004` 10,5 %, `0005` 21 %). El impuesto es el guardado, sin recalcular.

| Línea | Comprobante     | 1 tipo | 2 PV    | 3 número | 4 neto gravado    | 5 alícuota | 6 impuesto        |
| ----- | --------------- | ------ | ------- | -------- | ----------------- | ---------- | ----------------- |
| 1     | FA 3-101        | `001`  | `00003` | `…0101`  | `000000010000000` | `0005`     | `000000002100000` |
| 2     | FA 3-101        | `001`  | `00003` | `…0101`  | `000000005000000` | `0004`     | `000000000525000` |
| 3     | FB 3-201        | `006`  | `00003` | `…0201`  | `000000001000000` | `0005`     | `000000000210000` |
| 4     | FB 3-202        | `006`  | `00003` | `…0202`  | `000000000826446` | `0005`     | `000000000173554` |
| 5     | NCA 3-15        | `003`  | `00003` | `…0015`  | `000000000100000` | `0005`     | `000000000021000` |
| 6     | FA 3-102 USD    | `001`  | `00003` | `…0102`  | `000000000100000` | `0005`     | `000000000021000` |
| 7     | FA 3-103 exenta | `001`  | `00003` | `…0103`  | `0…0`             | `0003`     | `0…0`             |
| 8     | FCE A 3-7       | `201`  | `00003` | `…0007`  | `000000200000000` | `0005`     | `000000042000000` |
| 9     | RB 3-9          | `009`  | `00003` | `…0009`  | `000000000050000` | `0005`     | `000000000010500` |
| 10    | FE 4-31 USD     | `019`  | `00004` | `…0031`  | `000000000250000` | `0003`     | `0…0`             |
| 11    | FA 3-104        | `001`  | `00003` | `…0104`  | `000000000300000` | `0005`     | `000000000063000` |
| 12    | FB 3-203        | `006`  | `00003` | `…0203`  | `000000000020000` | `0005`     | `000000000004200` |

- **B con sus alícuotas:** "aún tratándose de compradores consumidores finales, sujetos exentos y monotributistas igualmente deberá consignarse el IVA contenido" (Especificaciones, alícuotas, campo 6). Ver la contradicción anotada abajo.
- **E:** **[S]** una alícuota `0003` con el neto igual al total y el impuesto en 0. La alternativa es el neto en 0 y el total en "no gravado" (campo 10): lo define la prueba manual con una E, o un contador.

## Sin confirmar en la fuente oficial

- **CRLF** y CRLF al final del archivo: la fuente solo dice "formato ANSI".
- **Una alícuota `0003` en cero** para una A solo exenta: el campo 19 pide `1` como mínimo, pero no dice qué va en el registro de alícuotas.
- **La E:** cómo va el importe (neto `0003` o no gravado) y `X` contra `Z`.
- **Contradicción:** las Especificaciones, en "Consideraciones particulares", dicen "Para los comprobantes B o C, se debe informar en el campo 'CANTIDAD DE ALÍCUOTAS' el valor 0", sin aclarar si es para compras o para ventas. Para ventas, el campo 6 de alícuotas pide el IVA contenido también con consumidor final, y ARCLI manda las B con sus alícuotas. Estos archivos siguen ese criterio; la prueba manual con una B lo confirma.
- **`€` → `EUR`:** la fuente solo pide ISO 8859-1 o Windows-1252; el equivalente es una elección de ARCLI.
- **`CONSUMIDOR FINAL` con todo documento 99:** la fuente pide la leyenda para el consumidor final sin identificar; no dice qué hacer con un 99 que tiene nombre guardado. ARCLI escribe siempre la leyenda.
- **Alícuota `0003` con neto y sin exento ni no gravado:** el campo 20 pide un código cuando la alícuota es cero, pero no encontré en la fuente cuál corresponde a un neto al 0 % que no es exento ni no gravado. ARCLI no lo escribe (`sin-codigo-de-operacion`) hasta tener la respuesta de un contador.
