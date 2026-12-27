<!-- Generado por `bun run docs:comprobantes` desde scripts/docs/comprobantes.ts: se edita allá, no acá. -->

[← Comprobantes](README.md)

# Factura E

<!-- arcli: familia="Exportación · E" icono="mundo" orden="22" -->

Bienes o servicios a un cliente del exterior. Usa el servicio wsfex, con su propio certificado y punto de venta.

`arcli fe` | `arcli factura e`

## Ejemplo

```bash
arcli fe --item "Servicios de consultoría|1|1500" --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212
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

### Cliente del exterior

Con un cliente de `arcli clientes`, `--cliente` completa nombre, domicilio, país, CUIT del país e ID impositivo, y sus valores habituales (descripción, moneda, tipo, idioma, incoterm y forma de pago) en lo que no escribas. `--cliente` con un nombre y `--domicilio-cliente` siguen andando con un aviso hasta la 3.0.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--cliente <alias\|documento>` |  | Un cliente guardado del exterior: completa todo lo de esta sección |
| `--receptor-nombre <texto>` |  | Nombre o razón social |
| `--receptor-domicilio <texto>` |  | Domicilio en el exterior |
| `--guardar-cliente [alias]` |  | Con CAE, guardar el receptor en `arcli clientes` |

Ej.: `--receptor-nombre "ACME LLC"`

### País de destino

El CUIT del país sale solo de la tabla de ARCA.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--pais-destino <código\|nombre>` |  | Por código (212) o nombre ("Estados Unidos") |

Ej.: `--pais-destino "Estados Unidos"`

## Opcional

Más datos del comprobante, o cambiar lo que viene de la config.

<!-- arcli: opciones=opt -->

### Tipo de exportación

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--tipo-expo 1` |  | Bienes |
| `--tipo-expo 2` |  | Servicios (por defecto) |
| `--tipo-expo 4` |  | Otros |

Ej.: `--tipo-expo 1`

### Actividad

Sin actividad, la E va sin ella. Si la usás, mejor guardarla en la config (`exportacion.actividad`).

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--actividad <código>` |  | Código de la tabla de actividades de WSFEX |

Ej.: `--actividad 620100`

### Más datos del cliente

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--id-impositivo <texto>` |  | Su ID impositivo en su país |
| `--cuit-pais <número>` |  | CUIT del país, si no querés el de la tabla |

Ej.: `--id-impositivo 12-3456789`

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

### Permisos de embarque

Solo en bienes (`--tipo-expo 1`). Repetible. ARCLI consulta cada uno en ARCA antes de emitir: si ARCA dice que no es válido para el país de destino, frena con un error.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--permiso <id>` |  | Un permiso de embarque |
| `--permiso-existente` |  | El permiso ya existe en ARCA |

Ej.: `--permiso 26001EC01000123A`

### Moneda

Por defecto, dólares. Sin `--cm`, la cotización de aduana que publica ARCA.

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--moneda <código>` | `--mda` | ISO (USD, EUR) o de ARCA (DOL, 060) |
| `--cotizacion-moneda <número>` | `--cm` | Cotización |
| `--misma-moneda` |  | Te pagan en esa misma moneda |
| `--fecha-pago <fecha>` |  | Fecha de pago, solo en servicios y otros; por defecto, la del comprobante |

Ej.: `--moneda EUR`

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

### Todos los meses

Con `--programar`: [cómo funciona](../cli-reference.md#todos-los-meses).

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--repetir <cada-cuánto>` |  | Lo repite hasta que lo canceles, con las fechas de cada mes: `mensual`. En moneda extranjera, con la cotización oficial de cada mes |

Ej.: `--programar 26/12 --repetir mensual`

### Desde un archivo

| Largo | Corto | Qué es |
| --- | --- | --- |
| `--cargar <archivo>` |  | Los datos desde un JSON, también varios comprobantes |

Ej.: `--cargar facturas.json`

## Para tener en cuenta

- El CUIT del país de destino sale solo de la tabla de ARCA.
- Sin `--numero`, ARCLI toma el que sigue en ARCA para ese punto de venta.
- Si se corta al emitir, no lo cargues de nuevo sin mirar: [qué hacer](../consultas.md#si-se-cortó-al-emitir).

## No aplica

Estos flags no van en este comprobante: `--cuit`, `--ir`, `--concepto`.

Todas las reglas, en [reglas de validación](../validation-rules.md); todos los flags, en la [referencia del CLI](../cli-reference.md).
