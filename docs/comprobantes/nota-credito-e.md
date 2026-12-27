<!-- Generado por `bun run docs:comprobantes` desde scripts/docs/comprobantes.ts: se edita allá, no acá. -->

[← Comprobantes](README.md)

# Nota de crédito E

<!-- arcli: familia="Exportación · E" icono="menos" orden="23" -->

Resta sobre una Factura E: un descuento, una devolución o una anulación. Cliente, destino, moneda y actividad salen de la factura, que ARCLI consulta en ARCA.

`arcli nce` | `arcli nota-credito e`

## Ejemplo

```bash
arcli nce --item "Ajuste de precio|1|500" --ar 1 --apv 4
```

Sin `--emitir` muestra la vista previa y pregunta antes de emitir. También se emite desde el [asistente](../modo-interactivo.md), sin recordar flags.

## Obligatorio

Sin esto no se puede emitir. Lo que guardaste en la config no hace falta repetirlo.

<!-- arcli: opciones=req -->

### Ítems

Repetible. El total es la suma de los ítems, en formato argentino: punto para miles y coma para decimales. `--monto` sigue andando hasta la 3.0.0 con un aviso que dice qué `--item` usar; con ítems, si va, tiene que coincidir con la suma.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--item <partes>` |  | "código\|descripción\|cantidad\|precio\|unidad"; el código y la unidad son opcionales. Uno guardado con `arcli items`: "@item\|cantidad", o "@item\|cantidad\|precio" con otro precio |
| `--monto <número>` | `-m` | Deprecado: se saca en la 3.0.0 |
| `--descripcion <texto>` |  | Detalle del renglón de `--monto` |

Ej.: `--item "Servicios de consultoría|1|1500"`

### Factura que ajusta

Cliente, destino, moneda y actividad salen de ella. Obligatoria en servicios; en bienes y otros (`--tipo-expo 1` o `4`) es opcional, y sin ella los datos del cliente van por flag.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--ar <número>` |  | Su número |
| `--asociado-punto-venta <número>` | `--apv` | Su punto de venta; por defecto, el de la nota |
| `--ac <atajo>` |  | fe (por defecto), nde o nce |
| `--at <número>` |  | Tipo ARCA: 19, 20 o 21 |

Ej.: `--ar 1 --apv 4`

## Opcional

Más datos del comprobante, o cambiar lo que viene de la config.

<!-- arcli: opciones=opt -->

### Permisos de embarque

Solo si la factura es de bienes. Repetible.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--permiso <id>` |  | Un permiso de embarque |

Ej.: `--permiso 26001EC01000123A`

### Datos del comprobante

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--incoterm <código>` |  | Obligatorio en bienes, por ejemplo FOB |
| `--incoterms-desc <texto>` |  | Descripción del incoterm, hasta 20 caracteres |
| `--idioma <1\|2\|3>` |  | Español (por defecto), inglés o portugués |
| `--forma-pago <texto>` |  | Por defecto, "Transferencia Internacional" |
| `--observaciones <texto>` |  | Observaciones |
| `--obs-comerciales <texto>` |  | Observaciones comerciales |

Ej.: `--idioma 2`

### Punto de venta

Si no es el de la config.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--punto-venta <número>` | `--pv` | Un punto de venta para web service |

Ej.: `--pv 3`

### Fecha

Si no es hoy.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--fecha <fecha>` | `-f` | D, D/M, D/M/AA o D/M/AAAA, o hoy, ayer, mañana, +N o -N (días desde hoy) |

Ej.: `-f 31/10`

### Numeración

Por defecto, la que sigue en ARCA.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--numero <número>` |  | Número del comprobante |
| `--id-solicitud <número>` |  | ID de la solicitud |

Ej.: `--numero 12`

## Al ejecutar

No cambian el comprobante: cómo corre ARCLI esta vez. Son los mismos en todos los comprobantes.

<!-- arcli: opciones=run -->

### Vista previa o emisión

Sin ninguno, muestra la vista previa y pregunta antes de emitir.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--previsualizar` |  | Solo la vista previa: no emite |
| `--emitir` |  | Emite sin preguntar |
| `--revisar` |  | Revisa el comprobante, sin emitir ni preguntar |
| `--dejar-pendiente` |  | Al emitir, si ARCA no contesta antes de mandarlo, lo deja pendiente sin preguntar; si contesta, se emite |
| `--programar <fecha>` |  | Lo deja aprobado para que salga con esa fecha: solo, con `arcli programadas activar`, o al correr `arcli programadas correr` ese día; sin terminal, con `--emitir` |

Ej.: `--emitir`

### Entorno

Si no es el de la config.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--testing` |  | Homologación: no vale fiscalmente |
| `--produccion` |  | Comprobantes reales |

Ej.: `--produccion`

### PDF

Aunque la config diga otra cosa. El de uno ya emitido sale con `arcli pdf generar`.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--exportar-pdf` | `--pdf` | Genera el PDF |
| `--sin-pdf` |  | No lo genera |

Ej.: `--pdf`

### Email

Antes hay que [configurar desde dónde se manda](../email.md). Uno ya emitido se manda con `arcli email enviar`, que en una terminal, sin configurar nada, abre un borrador en tu correo.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--email <dir>[,<dir>]` |  | Lo manda al emitir, con su PDF |
| `--asunto <texto>` |  | El asunto, con variables como `{numero}` |

Ej.: `--email compras@ejemplo.com`

### Salida

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--json` |  | JSON, para scripts e IAs |
| `--bruto` |  | Suma la respuesta cruda de ARCA |

Ej.: `--json`

### Desde un archivo

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--cargar <archivo>` |  | Los datos desde un JSON, también varios comprobantes |

Ej.: `--cargar facturas.json`

## Para tener en cuenta

- La nota de crédito no puede superar el total del comprobante que ajusta, si van en la misma moneda: ARCLI lo revisa antes de emitir.
- Los permisos de embarque van solo si la factura es de bienes (`--tipo-expo 1`).
- Si se corta al emitir, no lo cargues de nuevo sin mirar: [qué hacer](../consultas.md#si-se-cortó-al-emitir).

## No aplica

Estos flags no van en este comprobante: `--fecha-pago`, `--misma-moneda`, `--permiso-existente`.

Todas las reglas, en [reglas de validación](../validation-rules.md); todos los flags, en la [referencia del CLI](../cli-reference.md).
