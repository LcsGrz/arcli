<!-- Generado por `bun run docs:comprobantes` desde scripts/docs/comprobantes.ts: se edita allá, no acá. -->

[← Comprobantes](README.md)

# Nota de crédito B

<!-- arcli: familia="Responsable inscripto · B" icono="menos" orden="16" -->

Resta sobre una Factura B, un Recibo B u otra nota B: un descuento, una devolución o una anulación.

`arcli ncb` | `arcli nota-credito b`

## Ejemplo

```bash
arcli ncb -m 1210 --cs --cfinal --ac fb --apv 3 --ar 9
```

Sin `--emitir` muestra la vista previa y pregunta antes de emitir. También se emite desde el [asistente](../modo-interactivo.md), sin recordar flags.

## Obligatorio

Sin esto no se puede emitir. Lo que guardaste en la config no hace falta repetirlo.

<!-- arcli: opciones=req -->

### Importe

El total del comprobante, con IVA incluido y en formato argentino: punto para miles y coma para decimales. Con `--item`, repetible, el total es la suma.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--monto <número>` | `-m` | 15000, 15.000 o "1.500,50" |
| `--item <partes>` |  | En lugar de `--monto`, un renglón del PDF: "código\|descripción\|cantidad\|precio\|unidad"; el código y la unidad son opcionales. Uno guardado con `arcli items`: "@item\|cantidad", o "@item\|cantidad\|precio" con otro precio |

Ej.: `-m 15000`

### Concepto

Qué facturás. `-c` es el corto de `--concepto`. Si lo guardás en la config (`concepto`), no hace falta.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--concepto servicios` | `--cs` | Servicios |
| `--concepto productos` | `--cp` | Productos |
| `--concepto productos-servicios` | `--csp` | Productos y servicios |

Ej.: `--cs`

### Condición IVA del receptor

Cómo está inscripto a quien le facturás. `--ir` es el corto de `--iva-receptor`. Con `--cuit` sale sola del padrón de ARCA; si no, va una de estas o la de la config (`ivaReceptor`).

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--iva-receptor consumidor-final` | `--ir-cf` | Consumidor final |
| `--iva-receptor sujeto-exento` | `--ir-se` | Exento |
| `--iva-receptor sujeto-no-categorizado` | `--ir-snc` | Sujeto no categorizado |
| `--iva-receptor cliente-del-exterior` | `--ir-ce` | Cliente del exterior |
| `--iva-receptor proveedor-del-exterior` | `--ir-pe` | Proveedor del exterior |
| `--iva-receptor iva-liberado` | `--ir-il` | IVA liberado |
| `--iva-receptor iva-no-alcanzado` | `--ir-ina` | IVA no alcanzado |

Ej.: `--ir-cf`

### Comprobante que ajusta

Atajo, punto de venta y número del comprobante: una factura u otra nota de la misma letra. O un período entero, con `--pd` y `--ph`.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--ac <atajo>` |  | Atajo del comprobante: fc, rc, ndc… |
| `--asociado-punto-venta <número>` | `--apv` | Su punto de venta; por defecto, el de la nota |
| `--ar <número>` |  | Su número |
| `--acuit <cuit>` |  | El CUIT de quien lo emitió; sin él, el tuyo |
| `--at <número>` |  | Tipo ARCA, en vez de --ac |

Ej.: `--ac fc --apv 3 --ar 142`

## Opcional

Más datos del comprobante, o cambiar lo que viene de la config.

<!-- arcli: opciones=opt -->

### Período, en vez de un comprobante

Para ajustar un período entero, por ejemplo un descuento sobre el mes. No va con `--ac`.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--periodo-desde <fecha>` | `--pd` | Inicio del período; mes-actual o mes-pasado dan el día 1 |
| `--periodo-hasta <fecha>` | `--ph` | Fin del período; mes-actual o mes-pasado dan el último día |

Ej.: `--pd 1/9 --ph 30/9`

### Receptor

A quién le facturás. Sin ninguno, consumidor final. Desde $ 10.000.000 hay que identificarlo.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--consumidor-final` | `--cfinal` | Consumidor final, sin identificar |
| `--cuit <número>` |  | Con CUIT: la condición IVA sale del padrón |
| `--cuil <número>` |  | Con CUIL |
| `--dni <número>` |  | Con DNI |
| `--pasaporte <número>` |  | Con pasaporte, solo los números |

Ej.: `--cuit 20168598204`

### Cliente guardado

Solo en una nota por período: sobre un comprobante asociado, el receptor sale de ese comprobante.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--cliente <alias\|documento>` |  | Un cliente de `arcli clientes`, por alias, documento o id |
| `--guardar-cliente [alias]` |  | Con CAE, guardar el receptor en `arcli clientes` |

Ej.: `--cliente acme`

### IVA

El monto es el total con IVA: ARCLI calcula el neto y el IVA.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--alicuota <tasa>` |  | general (21, por defecto), reducida (10.5), incrementada (27), cero (0), 5 o 2.5. Varias: TASA:MONTO |
| `--exento <número>` |  | La parte exenta del total |
| `--nogravado <número>` |  | La parte no gravada del total |

Ej.: `--alicuota 10.5`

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

### Período del servicio

Solo con servicios. Sin estos flags, el mes en curso.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--servicio-desde <fecha>` | `--sd` | Inicio del servicio; mes-actual o mes-pasado dan el día 1 |
| `--servicio-hasta <fecha>` | `--sh` | Fin del servicio; mes-actual o mes-pasado dan el último día |
| `--vencimiento <fecha>` | `--vto` | Vencimiento del pago; por defecto, el fin del servicio |

Ej.: `--sd 1/10 --sh 31/10`

### Moneda extranjera

Sin `--cm`, la cotización oficial de ARCA.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--moneda <código>` | `--mda` | ISO (USD, EUR) o de ARCA (DOL, 060) |
| `--cotizacion-moneda <número>` | `--cm` | Cotización, por ejemplo "1.452,50" |
| `--misma-moneda` |  | Te pagan en esa misma moneda |

Ej.: `--moneda USD`

### Datos del PDF

Solo cambian el PDF, no lo que se informa a ARCA.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--descripcion <texto>` |  | Detalle, si no usás `--item`; por defecto, "Según detalle" |
| `--condicion-venta <tipo>` | `--cv` | contado, transferencia, tarjeta-debito, tarjeta-credito, cuenta-corriente, cheque, otros-medios-electronicos, otra o un texto |
| `--sin-condicion-venta` |  | Sin condición de venta, aunque esté en la config |
| `--receptor-nombre <texto>` |  | Nombre o razón social del receptor |
| `--receptor-domicilio <texto>` |  | Domicilio del receptor |

Ej.: `--cv transferencia`

## Al ejecutar

No cambian el comprobante: cómo corre ARCLI esta vez. Son los mismos en todos los comprobantes.

<!-- arcli: opciones=run -->

### Vista previa o emisión

Sin ninguno, muestra la vista previa y pregunta antes de emitir.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--previsualizar` |  | Solo la vista previa: no emite |
| `--emitir` |  | Emite sin preguntar |
| `--revisar` |  | Revisa el comprobante o el lote, sin emitir ni preguntar |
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
- El comprobante que ajusta también puede ser un Recibo B: `--ac rb`.
- Con un período (`--pd` y `--ph`) en vez de un comprobante, el período no puede terminar después de la fecha de la nota.
- Si se corta al emitir, no lo cargues de nuevo sin mirar: [qué hacer](../consultas.md#si-se-cortó-al-emitir).

## No aplica

Estos flags no van en este comprobante: `--cbu`.

Todas las reglas, en [reglas de validación](../validation-rules.md); todos los flags, en la [referencia del CLI](../cli-reference.md).
