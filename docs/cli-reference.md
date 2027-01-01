[← Documentación](README.md)

# Referencia del CLI

## TL;DR

Si solo querés un ejemplo mínimo funcional para arrancar:

```bash
arcli fc -m 300000 --cs --consumidor-final
```

Eso crea una `Factura C` con:

- monto
- concepto `servicios`
- receptor consumidor final
- IVA receptor consumidor final

Asume que ya configuraste CUIT, credenciales y punto de venta (`arcli config revisar` lo verifica). Sin `--emitir` (y con `emitir` en `false` en la config, el valor por defecto) solo muestra la vista previa.

¿Preferís que te pregunte paso a paso? Corré `arcli` sin argumentos y se abre el [modo interactivo](modo-interactivo.md). Antes de emitir te muestra el comando equivalente.

Si querés entender más, este orden sirve: [Cómo pensar los comprobantes](#cómo-pensar-los-comprobantes-en-arcli) → [Parámetros por familia](#parámetros-por-familia-de-comprobantes) → [Cómo funcionan los flags](#cómo-funcionan-los-flags) → [Ejemplos útiles](#ejemplos-útiles). Si ya conocés el CLI, las tablas de flags sirven como referencia rápida.

## Cómo pensar rápido un comando

Si querés armar un comando sin perderte, este orden suele funcionar bien:

1. elegí el comprobante: `fc`, `fa`, `nca`, `ndb`, `fcec`, etc
2. definí el importe: `--monto`, o un `--item` por renglón
3. elegí el concepto: `--cs`, `--cp`, `--csp` o `--concepto`
4. definí la identidad del receptor: `--cuit`, `--cuil`, `--dni`, `--pasaporte`, `--consumidor-final`
5. definí el IVA receptor: `--ir-*`, `--ir` o `--iva-receptor`

Con eso ya tenés la base. Después sumás fechas de servicio, JSON, salida estructurada o asociado solo si ese caso lo necesita.

## Cómo pensar los comprobantes en ARCLI

ARCLI trabaja con dos ideas al mismo tiempo:

- **familias**, como `factura` o `nota-credito`
- **letras**, como `a`, `b` o `c`

Entonces:

- `arcli factura c` y `arcli fc` representan el mismo comprobante
- `arcli nota-credito a` y `arcli nca` también

Los shortcuts existen para escribir menos. Las familias existen para que el comando sea más explícito o más fácil de descubrir.

En todos los casos, la estructura base se parece bastante:

- importe
- concepto
- identidad del receptor
- IVA del receptor
- punto de venta
- modo de ejecución

Después cambian algunas cosas según la familia:

- las **facturas** no usan comprobante asociado
- las **notas** sí lo usan
- las **electrónicas** mantienen la misma forma general, pero cambian el tipo ARCA

### Familias

| Comando                       | Argumentos     | Descripción                                                        |
| ----------------------------- | -------------- | ------------------------------------------------------------------ |
| `factura`                     | `<a\|b\|c\|e>` | Emite o previsualiza Factura A, B, C o la de exportación E (WSFEX) |
| `nota-credito`                | `<a\|b\|c\|e>` | Emite o previsualiza Nota de crédito A, B, C o la de exportación E |
| `nota-debito`                 | `<a\|b\|c\|e>` | Emite o previsualiza Nota de débito A, B, C o la de exportación E  |
| `factura-credito-electronica` | `<a\|b\|c>`    | Emite o previsualiza Factura de crédito electrónica A, B o C       |
| `nota-credito-electronica`    | `<a\|b\|c>`    | Emite o previsualiza Nota de crédito electrónica A, B o C          |
| `nota-debito-electronica`     | `<a\|b\|c>`    | Emite o previsualiza Nota de débito electrónica A, B o C           |
| `recibo`                      | `<a\|b\|c>`    | Emite o previsualiza Recibo A, B o C                               |

### Shortcuts

| Shortcut | Comando largo                   |
| -------- | ------------------------------- |
| `fa`     | `factura a`                     |
| `fb`     | `factura b`                     |
| `fc`     | `factura c`                     |
| `nca`    | `nota-credito a`                |
| `ncb`    | `nota-credito b`                |
| `ncc`    | `nota-credito c`                |
| `nda`    | `nota-debito a`                 |
| `ndb`    | `nota-debito b`                 |
| `ndc`    | `nota-debito c`                 |
| `fe`     | `factura e`                     |
| `nce`    | `nota-credito e`                |
| `nde`    | `nota-debito e`                 |
| `fcea`   | `factura-credito-electronica a` |
| `fceb`   | `factura-credito-electronica b` |
| `fcec`   | `factura-credito-electronica c` |
| `ncea`   | `nota-credito-electronica a`    |
| `nceb`   | `nota-credito-electronica b`    |
| `ncec`   | `nota-credito-electronica c`    |
| `ndea`   | `nota-debito-electronica a`     |
| `ndeb`   | `nota-debito-electronica b`     |
| `ndec`   | `nota-debito-electronica c`     |
| `ra`     | `recibo a`                      |
| `rb`     | `recibo b`                      |
| `rc`     | `recibo c`                      |

`arcli factura e` y `arcli fe` son la misma Factura de exportación `E`: la letra `E` de la familia `factura` se resuelve por WSFEX, con sus propios flags (ver [Factura de exportación](#factura-de-exportación-e-wsfex)). Lo mismo pasa con `nota-credito e` (`nce`) y `nota-debito e` (`nde`): ver [Notas de crédito y débito de exportación](#notas-de-crédito-y-débito-de-exportación-e).

## Cómo funcionan los flags

Antes de ver parámetro por parámetro, hay cuatro reglas que te conviene tener presentes:

- **prioridad:** `flags > JSON > config > defaults`
- **los flags pisan todo**: si algo viene por CLI, manda eso
- **hay flags excluyentes**: no todo se puede combinar
- **`--json` y `--bruto` cambian la salida, no el sentido del comprobante**

Ejemplo simple de prioridad:

- si en config guardaste `puntoVenta = 3`
- en `voucher.json` mandás `puntoVenta = 5`
- y en CLI ejecutás `--pv 7`

ARCLI usa `7`, porque el flag explícito siempre pisa JSON y config.

Si el flag cambia a quién, qué comprobante o qué moneda, además descarta del JSON los datos que dependían del valor anterior: con `--cuit` de otro cliente no van el nombre, el domicilio ni el IVA del que trae el archivo. La lista está en [Datos del JSON que un flag descarta](validation-rules.md#datos-del-json-que-un-flag-descarta).

Las rutas (`--cargar`, `--exportar`, `--carpeta`, el archivo o la carpeta de un comando y las claves de config) aceptan `~` como tu carpeta personal, también entre comillas o pegado al flag: `--exportar=~/ventas.csv`.

### Exclusividades importantes

Hay varias combinaciones de flags que no podés usar juntas (entorno, modo de ejecución, concepto, IVA receptor, identidad del receptor, tipo de asociado). El detalle completo vive en [Flags mutuamente excluyentes](validation-rules.md#flags-mutuamente-excluyentes).

## Flags globales

Usalos cuando necesitás controlar el entorno, la salida o el modo de inspección del resultado. [`--debug`](#--debug) va con cualquier comando; de los demás, cada uno acepta solo los que usa:

| Comando                                                                                                                           | Flags globales que acepta                        |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| comprobantes (`fa`, `fc`, `nca`, `factura`, ...)                                                                                  | `--testing`, `--produccion`, `--json`, `--bruto` |
| `padron`, `fce obligado`, `fce estado`, `constatar`, `ultimos`, `consultar`, `parametros`, `estado`, `monotributo`, `resumen`     | `--testing`, `--produccion`, `--json`            |
| `comprobantes`, `comprobantes importar`, `libro-iva`, `cierre`, `datos`, `pendientes` y `programadas` (y sus subcomandos)         | `--testing`, `--produccion`, `--json`            |
| `programadas activar`, `programadas desactivar`                                                                                   | `--json`                                         |
| `pdf generar`, `email enviar`, `whatsapp`, `clientes ver`, `clientes agregar`, `clientes editar`                                  | `--testing`, `--produccion`, `--json`            |
| `certificado generar`, `certificado importar`                                                                                     | `--testing`, `--produccion`, `--json`            |
| `interactivo`                                                                                                                     | `--testing`, `--produccion`                      |
| `config`, `completado` (y sus subcomandos), `pdf`, `clientes`, `clientes eliminar`, `items` (y sus subcomandos), `acceso-directo` | `--json`                                         |

### Emisión en producción

El entorno y la decisión de emitir son independientes:

- **Entorno:** `--testing` o `--produccion`; sin flag, `config.entorno` (`testing` por defecto).
- **Emitir:** `--emitir` o `--previsualizar`; sin flag, `emitir`/`previsualizar` del JSON de `--cargar`; si tampoco, `config.emitir` (`false` por defecto). Si nada pide emitir, en una terminal se muestra la vista previa y se pregunta, nombrando el entorno: `¿Emitimos la factura B en PRODUCCIÓN?`, con las opciones **Sí, emitir ahora**, **Sí, emitir y generar el PDF** y **No, dejar sin emitir** (la del PDF no aparece con `--exportar-pdf` o `--sin-pdf`; ver [PDF](pdf.md#cuándo-se-genera)). Al confirmar sale lo que mostró la vista previa, con las mismas fechas aunque ya sea otro día. Esc cuenta como no, igual que en el modo interactivo, y también en las preguntas del PDF. Ctrl+C en esa pregunta cancela sin emitir y sale con código `1`; en las del PDF, con el comprobante ya emitido, cuenta como no. Con un lote de `--cargar` de más de un comprobante, antes de la pregunta se ve la [vista del lote](lotes-y-json.md#la-vista-del-lote-en-la-terminal): un comprobante por vez, para sacar los que no se emiten; Esc ahí no emite nada. Con `--json` o sin terminal no se emite.

Así, `--produccion --emitir` emite en producción sin preguntar, y también lo hace un comando sin flags si la config tiene `entorno produccion` y `emitir true`. Es a propósito, para quien no quiere confirmar cada vez. Para no depender de la config (scripts, agentes), pasá siempre el entorno y `--emitir` o `--previsualizar`.

### Si se corta al emitir

Si ARCA no contesta claro después de recibir un comprobante, ARCLI consulta ese número: si es el tuyo, sale el resultado de siempre con su CAE, exit `0` y un aviso, y un lote sigue. Si no lo puede confirmar, da `EMISSION_UNCERTAIN`, queda en [`arcli pendientes`](#comprobantes-pendientes) y la sugerencia trae el `arcli pendientes reintentar <id>` que lo resuelve. La consulta suma hasta 30 segundos: revisá el plazo de tus scripts.

Si cargás de nuevo una venta que quedó sin confirmar y ya estaba emitida, no se manda. Formato y casos: [Emisión sin confirmar](input-output.md#emisión-sin-confirmar) y [Una venta igual que ya está emitida](input-output.md#una-venta-igual-que-ya-está-emitida). Paso a paso: [Consultas](consultas.md#si-se-cortó-al-emitir).

### `--debug`

Con `--debug`, o con `ARCLI_DEBUG=1`, ARCLI escribe en stderr qué va haciendo, una línea por paso, para ver dónde falló algo o para [reportarlo](troubleshooting.md#reportar-un-problema). La salida, el `--json` y el código de salida no cambian.

```text
[debug] +0ms inicio arcli=2.11.0 node=v24.11.0 sistema=darwin-arm64
[debug] +31ms comando comando=ultimos flags=--testing,--debug entorno=testing
[debug] +34ms ticket servicio=wsfe origen=guardado
[debug] +5120ms pedido servicio=wsfe operacion=FECompUltimoAutorizado ms=5086 resultado=error clase=Error codigoExterno=ECONNRESET
[debug] +5121ms error clase=Error codigoExterno=ECONNRESET
[debug] +5121ms en funcion=TLSSocket.socketOnEnd lugar=node:_http_client:599:25
```

Cada línea lleva el tiempo desde que empezó, el paso y sus datos:

| Paso              | Qué cuenta                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inicio`          | La versión de ARCLI y de Node, y el sistema                                                                                                                     |
| `comando`         | El comando, los nombres de sus flags (sin lo que les pasaste) y el entorno                                                                                      |
| `ticket`          | Si el permiso de acceso de ARCA estaba guardado o se pidió uno nuevo                                                                                            |
| `pedido`          | Cada pedido a ARCA: servicio, operación, cuánto tardó, cómo salió y los códigos de error de ARCA. También la lectura de la página de categorías del monotributo |
| `espera`          | Una espera antes de volver a consultar                                                                                                                          |
| `datos`           | Las bases de esta computadora: si se abrieron, crearon, migraron o repusieron, y los reintentos                                                                 |
| `email`           | Si el email salió y, si no, por qué                                                                                                                             |
| `error` y `causa` | Qué clase de error fue y sus códigos, y el error que lo causó                                                                                                   |
| `en`              | En qué parte de ARCLI, o de una librería, nació el error                                                                                                        |

Nunca muestra claves, certificados, tickets, contraseñas, CBU, CUIT, lo que se le manda a ARCA ni lo que contesta, ni datos de tus clientes. Tampoco los mensajes de error, que pueden traerlos: el mensaje está en el error de siempre, así que revisalo antes de compartirlo.

En el [modo interactivo](modo-interactivo.md) (`arcli --debug`) no se escribe en la pantalla: va a un archivo `debug-<número>.log`, en la [carpeta de la config](configuration.md#ubicación-del-archivo), y al salir te dice dónde quedó. Hay uno por cada asistente abierto y, al abrir otro con `--debug`, se borran los de los que ya cerraste. Ninguno pasa de 2 MB y solo los puede leer tu usuario. Con `arcli mcp --debug` va por stderr, también lo de los comandos que corre tu programa de IA.

### Flags de entorno y salida

| Flag           | Alias   | Tipo      | Valor por defecto                    | Descripción                                   |
| -------------- | ------- | --------- | ------------------------------------ | --------------------------------------------- |
| `--testing`    | ninguno | `boolean` | `false`                              | Fuerza entorno `testing` en esta ejecución    |
| `--produccion` | ninguno | `boolean` | `false`                              | Fuerza entorno `produccion` en esta ejecución |
| `--json`       | ninguno | `boolean` | `config.json` (`false` por defecto)  | Devuelve salida estructurada                  |
| `--bruto`      | ninguno | `boolean` | `config.bruto` (`false` por defecto) | Agrega respuesta cruda de ARCA cuando exista  |
| `--debug`      | ninguno | `boolean` | `ARCLI_DEBUG` (apagado por defecto)  | Cuenta en stderr qué hace ARCLI paso a paso   |

`arcli --testing` o `arcli --produccion` sin comando hacen lo mismo que `arcli` solo, en ese entorno: en una terminal abren el [modo interactivo](modo-interactivo.md) y, sin terminal, muestran la ayuda.

#### Con cuál de tus CUIT

`--emisor <alias|CUIT>` elige con qué CUIT trabajar en esa ejecución, si tenés [varios](configuration.md#varios-cuit); sin él, vale `ARCLI_EMISOR` y, si no está, el que está en uso. Lo aceptan todos los comandos que usan la config de un CUIT, con sus subcomandos (`arcli config ruta --emisor estudio`), y también va antes del comando (`arcli --emisor estudio fc 1`). No lo aceptan `acceso-directo`, `completado`, `ejemplos`, `emisores` ni `temas`. Con más de un CUIT, los comandos que ARCLI muestra para copiar ya lo llevan.

En `constatar`, `--emisor` después del comando es el CUIT de quien emitió el comprobante: para elegir el tuyo, ponelo antes (`arcli --emisor estudio constatar …`) o usá `ARCLI_EMISOR`.

Si pasás `--testing`, `--produccion`, `--json` o `--bruto` a un comando que no lo usa (por ejemplo `arcli padron 20201797064 --bruto`), el comando corre igual y en stderr aparece una caja `AVISOS` que dice `` `--bruto` no aplica a `arcli padron`, se ignora. ``

Todos los comandos con `--json` lo resuelven igual: el flag o, si no está, la clave de config `json`. También los errores de uso (opción desconocida, valor faltante, comando que no existe): con `--json` o `json=true` salen como `INPUT_VALIDATION_ERROR` en el [formato de error JSON](input-output.md#errores-json-de-uso); sin JSON, en el mismo panel que el resto de los errores. La sugerencia manda a la ayuda; si la opción desconocida tiene un solo guion y el comando lleva argumentos (`arcli padron 20333333334 -j`), además muestra el comando con `--` antes de los valores, por si era un valor (ver [Errores JSON de uso](input-output.md#errores-json-de-uso)).

La ayuda también: `arcli fc --json --ayuda` (o `arcli fc --json ayuda`) la devuelve en JSON por stdout, con el formato de [Ayuda en JSON](input-output.md#ayuda-en-json). Acá cuenta solo el flag, no la clave `json`: la ayuda que pedís en la terminal sigue en texto.

Un alias y su flag largo (`--pv` y `--punto-venta`, `--ir` y `--iva-receptor`, `--mda` y `--moneda`…) son el mismo dato: juntos valen si traen el mismo valor, aunque esté escrito de otra forma (`usd` y `USD`, `hoy` y la fecha de hoy); con valores distintos, en cualquier comando, es `INPUT_VALIDATION_ERROR` y el mensaje nombra los dos.

## Flags de comprobantes

Esta sección describe qué existe. Más abajo vas a encontrar qué hace falta en cada familia.

### Ejecución

Estos flags controlan si ARCLI previsualiza o emite de verdad.

| Flag                | Alias   | Tipo      | Valor por defecto                                             | Descripción                                                                                                                                                                     |
| ------------------- | ------- | --------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--previsualizar`   | ninguno | `boolean` | lo contrario de `emitir`, resuelto desde flags, JSON o config | Muestra la solicitud sin emitir                                                                                                                                                 |
| `--emitir`          | ninguno | `boolean` | `config.emitir` (`false` por defecto)                         | Emite realmente en ARCA                                                                                                                                                         |
| `--revisar`         | ninguno | `boolean` | `false`                                                       | Revisa el comprobante o el lote de `--cargar` con la validación de antes de emitir, sin emitir nada ni preguntar                                                                |
| `--dejar-pendiente` | ninguno | `boolean` | `false`                                                       | Al emitir, si ARCA no contesta antes de mandar el comprobante, lo deja pendiente sin preguntar; si contesta, se emite ([detalle](#dejar-pendiente-lo-que-no-se-llegó-a-mandar)) |

`--revisar` muestra arriba un resumen (válidos, con avisos, con errores) y después cada comprobante con avisos o errores, con su índice, su código y su mensaje. Sale con `0` si ninguno tiene errores y con `1` si alguno tiene. No va con `--emitir`, `--previsualizar`, `--exportar-pdf`, `--email`, `--guardar-cliente` ni `--dejar-pendiente`, que solo sirven al emitir. La salida `--json` está en [Revisar sin emitir](input-output.md#revisar-sin-emitir).

Lo que se emite con CAE se guarda en esta computadora, con la descripción, la condición de venta y el nombre y domicilio del receptor que pasaste, y los datos del emisor de tu config (ver [Datos locales](configuration.md#datos-locales)); un lote de `--cargar` queda con un mismo identificador de lote. Si no se puede guardar, la emisión sale igual, con un aviso en stderr (con `--json`, también en `avisos` y en `guardadoLocal`, ver [Guardado local](input-output.md#guardado-local)): no la repitas. Si otro ARCLI tiene la base tomada, después del primer intento (que puede tardar hasta 5 s) el spinner dice que espera, hasta unos 35 s en total. Con dos `Ctrl+C` mientras se guarda, deja de esperar: el comprobante queda emitido, se ve el aviso de no guardado y ARCLI corta ahí, sin PDF ni el resto del lote.

### Identidad e IVA receptor

Estos flags definen a quién le emitís y bajo qué condición de IVA.

En la práctica, siempre necesitás:

- una identidad
- una condición de IVA receptor

| Flag                           | Alias         | Tipo                                                                                                                                                                                                                                                                                                     | Valor por defecto                                        | Descripción                                                                                                                                                                        |
| ------------------------------ | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--cliente <alias\|documento>` | ninguno       | `string`                                                                                                                                                                                                                                                                                                 | ninguno                                                  | Cliente guardado: completa el receptor (ver [Cliente guardado](#cliente-guardado))                                                                                                 |
| `--guardar-cliente [alias]`    | ninguno       | `boolean \| string`                                                                                                                                                                                                                                                                                      | ninguno                                                  | Con CAE, guarda el receptor como cliente (ver [Guardar el cliente](#guardar-el-cliente))                                                                                           |
| `--cuit <numero>`              | ninguno       | `string`                                                                                                                                                                                                                                                                                                 | ninguno                                                  | CUIT del receptor: 11 dígitos, con o sin guiones, puntos o espacios                                                                                                                |
| `--cuil <numero>`              | ninguno       | `string`                                                                                                                                                                                                                                                                                                 | ninguno                                                  | CUIL del receptor: 11 dígitos, con o sin guiones, puntos o espacios                                                                                                                |
| `--dni <numero>`               | ninguno       | `string`                                                                                                                                                                                                                                                                                                 | ninguno                                                  | DNI del receptor: de 6 a 8 dígitos, con o sin puntos o espacios                                                                                                                    |
| `--pasaporte <numero>`         | ninguno       | `string`                                                                                                                                                                                                                                                                                                 | ninguno                                                  | Pasaporte del receptor: de 1 a 11 dígitos. ARCA no recibe letras: con ellas, un error dice con qué dígitos quedaría. En la `B`, sumá `--receptor-nombre`: el Libro IVA lo necesita |
| `--consumidor-final`           | `--cfinal`    | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Documento `0` e IVA receptor `consumidor-final`                                                                                                                                    |
| `--iva-receptor <tipo>`        | `--ir <tipo>` | `'cliente-del-exterior' \| 'consumidor-final' \| 'iva-liberado' \| 'iva-no-alcanzado' \| 'monotributista-social' \| 'monotributo-trabajador-independiente-promovido' \| 'proveedor-del-exterior' \| 'responsable-inscripto' \| 'responsable-monotributo' \| 'sujeto-exento' \| 'sujeto-no-categorizado'` | Con `--cuit`, la del padrón; si no, `config.ivaReceptor` | Condición IVA del receptor                                                                                                                                                         |
| `--ir-ce`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Cliente del exterior                                                                                                                                                               |
| `--ir-cf`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Consumidor final                                                                                                                                                                   |
| `--ir-il`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | IVA liberado                                                                                                                                                                       |
| `--ir-ina`                     | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | IVA no alcanzado                                                                                                                                                                   |
| `--ir-ms`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Monotributista social                                                                                                                                                              |
| `--ir-mtip`                    | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Monotributo trabajador independiente promovido                                                                                                                                     |
| `--ir-pe`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Proveedor del exterior                                                                                                                                                             |
| `--ir-ri`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Responsable inscripto                                                                                                                                                              |
| `--ir-rm`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Responsable monotributo                                                                                                                                                            |
| `--ir-se`                      | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Sujeto exento                                                                                                                                                                      |
| `--ir-snc`                     | ninguno       | `boolean`                                                                                                                                                                                                                                                                                                | `false`                                                  | Sujeto no categorizado                                                                                                                                                             |

El IVA receptor tiene que ser válido para la letra del comprobante. Por ejemplo, `fa` no admite `--ir-cf` y `fb` no admite `--ir-ri`. Ver [IVA receptor](validation-rules.md#iva-receptor).

#### Cliente guardado

`--cliente <alias|documento>` factura a un cliente de [`arcli clientes`](clientes.md): lo busca por alias, documento (con o sin guiones) o id, y completa documento, condición de IVA, nombre y domicilio del receptor. Vale en `fa`, `fb`, `fc` (y `factura a|b|c`), FCE, recibos, notas por período, `fe` y `nce`/`nde` sin asociado (ver [Factura E](#factura-de-exportación-e-wsfex)).

```bash
arcli fc --cliente acme -m 15000 --cs
```

- **Lo escrito gana:** flags > `--cargar` > cliente guardado > config. `--cliente acme --receptor-domicilio "Otra 123"` usa ese domicilio y lo demás de `acme`.
- **Valores habituales:** si el cliente los tiene (`clientes agregar` o `editar` con `--concepto`, `--alicuota`, `--moneda`…, ver [Clientes](#clientes)), cada uno va cuando no lo dicen un flag ni el archivo, por encima de la config, clave por clave: `arcli fa --cliente acme -m 1210` usa su concepto y su alícuota; `--alicuota 10.5` (o `alicuotas` en el archivo) pisa la suya. Otra `--moneda` descarta la habitual; una `--cotizacion` sola va con la habitual. En una C (y en recibos y notas C) la alícuota habitual no va a ARCA y sale un aviso: la C no discrimina IVA. La descripción y la condición de venta habituales van al PDF. En la E, con `fe --cliente`, lo mismo con descripción (sin ítems), moneda, tipo de exportación, idioma, incoterm y forma de pago.
- **Un solo receptor:** no va con `--cuit`, `--cuil`, `--dni`, `--pasaporte` ni `--consumidor-final` (`INPUT_VALIDATION_ERROR`, antes de ARCA).
- **No aplica** a una nota sobre un comprobante asociado (el receptor sale de ese comprobante) ni a las notas FCE. Un cliente del exterior se factura con `arcli fe --cliente`, y una A o una FCE piden un cliente con CUIT.
- **Padrón:** manda lo guardado. Solo si falta la condición de IVA o no sirve para la letra, se consulta el padrón (en producción y con `consultarPadron`); si contesta una, va la del padrón. Si falta la guardada y el padrón no la trae (o no se consulta: en testing o con `consultarPadron` apagado), va la de la config. Si la guardada no sirve para la letra y el padrón no trae una (falla, no lo tiene, no la informa o no se consulta), es `INPUT_VALIDATION_ERROR` con la regla, nunca la de la config: `El cliente "acme" (ACME S.A.) es responsable inscripto: no va en una factura B.`, con la sugerencia de `arcli fa --cliente acme` o de pasar la condición con `--ir-*`.
- Un cliente que no está es `CLIENT_NOT_FOUND` con los parecidos; una base de clientes que no se puede leer, `LOCAL_DATA_ERROR` con cómo volver a una copia (`arcli datos restaurar ultima --clientes`). Los dos antes de ARCA.
- Lo emitido sale con `clienteGuardado` en el `--json` ([Entrada y salida](input-output.md)), queda vinculado al cliente (`arcli clientes ver` lo muestra) y anota su último uso.
- Sin `--cliente` ni la clave `cliente` de `--cargar`, ARCLI no abre la base de clientes.

#### Guardar el cliente

`--guardar-cliente [alias]` guarda el receptor en [`arcli clientes`](clientes.md) después de emitir, solo si ARCA autorizó (con CAE): sin `--emitir` o con un rechazo no guarda nada. Vale en los mismos comprobantes que `--cliente`. El alias es opcional: va al final del comando o como `--guardar-cliente=acme`, para que no tome el siguiente argumento como alias.

```bash
arcli fc --cuit 30711111111 --ir-ri -m 15000 --cs --emitir --guardar-cliente=acme
```

- **Qué guarda:** lo que usó el comprobante: documento, condición de IVA y, si estaban, nombre y domicilio (los escritos o los que ya trajo el padrón, sin consultarlo de nuevo). En la `E`, nombre, domicilio, país, CUIT del país e ID impositivo.
- **Ya guardado:** si el receptor ya es un cliente (por su documento; en la `E`, por el mismo país y, si los dos tienen ID impositivo, el mismo; si lo tiene uno solo o ninguno, el mismo nombre y, si los dos los tienen, el mismo CUIT del país y domicilio; si sirven varios, el que coincide en más), no cambia sus datos (para eso está `arcli clientes editar`), avisa "Ya es tu cliente …: no se guardó de nuevo", vincula lo emitido y anota su último uso. La excepción es el CUIT del país y el ID impositivo: si el cliente de la `E` no lo tenía y el emitido lo trae, se le suma y el aviso lo dice ("se le sumó el CUIT del país", "se le sumó el ID impositivo").
- **Con pasaporte no se guarda:** el comprobante sale igual y un aviso lo dice. En la `B`, pasá también `--receptor-nombre`: sin el nombre, un aviso dice que después no se arma el Libro IVA de ese mes.
- **`--json`:** `clienteGuardado: { id, alias, nuevo }`, con `nuevo: true` si se creó y `false` si ya estaba. Primero se guarda el comprobante en esta computadora y después el cliente, que se vincula por el CAE: si el guardado del cliente falla, o el comprobante no quedó guardado, sale sin la clave, con un aviso en stderr: lo emitido no cambia.
- **Antes de ARCA** (`INPUT_VALIDATION_ERROR`): junto con `--cliente` (aunque ese cliente no exista), con un alias inválido o de otro cliente, con un consumidor final sin documento o en una nota sobre un comprobante asociado. Una base de clientes que no se puede leer es `LOCAL_DATA_ERROR`.
- **En un lote:** sin alias guarda cada receptor distinto que no esté guardado, y saltea con un aviso los que no se pueden guardar (consumidor final sin documento, nota con asociado, comprobante con la clave `cliente`); con alias y más de un receptor, o un receptor con dos alias, `BATCH_VALIDATION_ERROR`. Cada comprobante puede traer la clave `guardarCliente` (`true` o el alias); el flag le gana, salvo `false`, que excluye ese comprobante (ver [Lotes y JSON](lotes-y-json.md)).

### Contenido

Estos flags arman el contenido del comprobante.

En casi todos los casos te va a interesar mirar primero:

- `--monto`
- `--concepto`
- `--fecha`
- `--punto-venta`

| Flag                           | Alias           | Tipo                                                  | Valor por defecto                        | Descripción                                                                             |
| ------------------------------ | --------------- | ----------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------- |
| `--cargar <ruta>`              | ninguno         | `string`                                              | ninguno                                  | Carga datos base desde un JSON o una [planilla CSV](lotes-y-json.md#desde-una-planilla) |
| `--monto <numero>`             | `-m`            | `number`                                              | requerido, salvo con `--item`            | Importe total del comprobante, hasta 13 enteros                                         |
| `--item <partes>`              | ninguno         | repetible                                             | ninguno                                  | Un renglón del PDF, en lugar de `--monto`: el total es la suma                          |
| `--alicuota <tasa>`            | ninguno         | `'0' \| '2.5' \| '5' \| '10.5' \| '21' \| '27'`       | `config.alicuota` o `21`                 | Alícuota de IVA (solo `A` y `B`)                                                        |
| `--alicuota <tasa>:<monto>`    | ninguno         | repetible                                             | ninguno                                  | Varias alícuotas: monto con IVA de cada una                                             |
| `--exento <numero>`            | ninguno         | `number`                                              | `0`                                      | Parte exenta del monto (solo `A` y `B`)                                                 |
| `--nogravado <numero>`         | ninguno         | `number`                                              | `0`                                      | Parte no gravada del monto (solo `A` y `B`)                                             |
| `--fecha <fecha>`              | `-f`            | `string`                                              | hoy                                      | Fecha del comprobante                                                                   |
| `--dia <numero>`               | `-d`            | `integer`                                             | ninguno                                  | Deprecado: usá `--vencimiento` o `--vto`                                                |
| `--punto-venta <numero>`       | `--pv`          | `integer`                                             | `config.puntoVenta`                      | Punto de venta, de 1 a 99.998 (error 10004)                                             |
| `--concepto <tipo>`            | `-c`            | `'productos' \| 'servicios' \| 'productos-servicios'` | `config.concepto`                        | `productos`, `servicios` o `productos-servicios`                                        |
| `--cs`                         | ninguno         | `boolean`                                             | `false`                                  | Equivale a `--concepto servicios`                                                       |
| `--cp`                         | ninguno         | `boolean`                                             | `false`                                  | Equivale a `--concepto productos`                                                       |
| `--csp`                        | ninguno         | `boolean`                                             | `false`                                  | Equivale a `--concepto productos-servicios`                                             |
| `--moneda <codigo>`            | `--mda`         | `string(3)`                                           | `config.moneda` o `ARS`                  | Moneda del comprobante: ISO o código de ARCA                                            |
| `--cotizacion-moneda <numero>` | `--cm`          | `number`                                              | oficial de ARCA                          | Cotización de la moneda                                                                 |
| `--misma-moneda`               | ninguno         | `boolean`                                             | `false`                                  | El pago se cancela en la moneda extranjera                                              |
| `--servicio-desde <fecha>`     | `--sd <fecha>`  | `string`                                              | ninguno                                  | Fecha de inicio del servicio                                                            |
| `--servicio-hasta <fecha>`     | `--sh <fecha>`  | `string`                                              | ninguno                                  | Fecha de fin del servicio                                                               |
| `--vencimiento <fecha>`        | `--vto <fecha>` | `string`                                              | fin del servicio o fecha del comprobante | Vencimiento del pago (`FchVtoPago`)                                                     |

En moneda extranjera (`--moneda USD`) hay dos formas de informar la cotización:

- **Te pagan en pesos** (default): pasá `--cotizacion-moneda` con la cotización acordada. Sin ella, ARCLI usa la oficial de ARCA y lo avisa en "Avisos". No puede ser `1`, y tiene que estar entre el 2 % y el 500 % de la oficial: la vista previa la compara (error 10119 de ARCA).
- **Te pagan en la moneda extranjera**: pasá `--misma-moneda`. ARCLI consulta la cotización oficial a ARCA y la muestra en la vista previa: con una `--fecha` pasada, la del día hábil anterior a esa fecha, como pide ARCA. No se combina con `--cotizacion-moneda`.

En pesos la cotización siempre es `1` y `--misma-moneda` no aplica. Detalle en [Moneda y cotización](validation-rules.md#moneda-y-cotización).

`--moneda` acepta el código ISO o el de ARCA, en mayúsculas o minúsculas: `ARS` y `PES` son lo mismo, como `USD` y `DOL`, `EUR` y `060` o `UYU` y `011`. ARCLI traduce el ISO al código de ARCA antes de enviar y la vista previa muestra el nombre con el ISO (`Pesos uruguayos (UYU)`). Están todas las monedas de la tabla de ARCA (`arcli parametros monedas`) que tienen código ISO; un código que no está en esa tabla se busca en la de ARCA antes de la vista previa (en la `E`, en la de WSFEX): si ARCA no la tiene, es `INPUT_VALIDATION_ERROR` (ARCA la rechazaría con 10037, en la `E` con 1590), con o sin `--cm`. Si la tabla no se puede consultar, sigue y decide ARCA. Lo mismo vale para `codigoMoneda` en el JSON y la clave `moneda` de la config.

`--alicuota` acepta alias: `general` (21), `reducida` (10.5), `incrementada` (27) y `cero` (0). Para una factura con ítems a distintas alícuotas, repetí `--alicuota TASA:MONTO` (por ejemplo `--alicuota general:1210 --alicuota "reducida:552,50"`); el total se calcula solo. Ver [Varias alícuotas](validation-rules.md#varias-alícuotas-en-un-comprobante).

`--monto` siempre es el total del comprobante. Si informás `--exento` o `--nogravado`, ARCLI los descuenta del total y calcula neto e IVA sobre el resto. Ejemplo: `fb -m 1196 --exento 50 --nogravado 25` da neto 926,45 e IVA 194,55. El flag es `--nogravado`, sin guion, porque el CLI interpreta cualquier `--no-*` como la negación de otro flag.

Para que el PDF detalle lo que vendiste, usá `--item` en lugar de `--monto`, uno por renglón. Es el mismo formato que en la `E`, `codigo|descripcion|cantidad|precio|unidad` (el código y la unidad son opcionales), con el precio final, como `--monto` (en A y B, **con IVA incluido**):

```bash
arcli fc --item "Remera|2|15000" --item "Envío|1|3500" --cs --cfinal
```

Un [ítem guardado](items.md#facturar-con-ítems-guardados) va con `@` y la cantidad, `--item "@remera|2"`, o también con otro precio solo para ese comprobante, `--item "@remera|2|18000"`. Vale en todos los comprobantes, también en la `E`. Para una descripción que empieza con `@`, escribí las cinco partes con el código vacío: `"|@texto|1|100|unidad"`.

En [el asistente](modo-interactivo.md#ítems-en-a-b-y-c) se cargan con Tab en "Monto total:", y la [conexión con IA](#conexión-con-ia) los recibe en `items`. El total es la suma y ARCA recibe lo mismo que con `--monto`: los ítems son solo del PDF. No van junto con `--monto`, `--exento`, `--nogravado` ni `--alicuota TASA:MONTO`. Las reglas, en [Ítems en A, B y C](validation-rules.md#ítems-en-a-b-y-c).

Los montos usan formato argentino: el punto separa miles y la coma separa decimales. `15000`, `15.000`, `1500,50` y `1.500,50` son válidos; `1500.50` da error, igual que el texto sobrante (`12abc`) y más de 2 decimales. La cotización acepta hasta 6. Vale para `--monto`, el precio de `--item`, `--exento`, `--nogravado`, `--cotizacion-moneda` y el monto de `--alicuota TASA:MONTO`. En PowerShell, un monto con coma va entre comillas (`-m "1500,50"`): sin ellas, la coma llega como un espacio, y un espacio entre los números da error. Con comillas anda en cualquier terminal. En el JSON de `--cargar` los montos son números, también con 2 decimales como máximo (la cotización, 6).

#### Las fechas de un comprobante

Un comprobante puede llevar hasta cuatro fechas, y cada una responde a una pregunta distinta:

| Fecha                    | Flag                                                 | Responde                       | Sin el flag                                     |
| ------------------------ | ---------------------------------------------------- | ------------------------------ | ----------------------------------------------- |
| Del comprobante          | `-f`, `--fecha`                                      | ¿Qué día se emite?             | hoy                                             |
| Período del servicio     | `--sd`/`--servicio-desde`, `--sh`/`--servicio-hasta` | ¿Qué período cubre la factura? | la fecha del comprobante                        |
| Vencimiento              | `--vto`, `--vencimiento`                             | ¿Cuándo vence el pago?         | el fin del servicio, o la fecha del comprobante |
| Período asociado (notas) | `--pd`/`--periodo-desde`, `--ph`/`--periodo-hasta`   | ¿Qué facturas ajusta la nota?  | no va: se usa el comprobante asociado (`--ac`…) |

- `--servicio-*` y `--vencimiento` son de facturas (y notas) de servicios. `--periodo-*` es solo de notas: en lugar de ajustar una factura puntual, ajustan todo lo facturado en ese período.
- `--dia` está deprecado: usá `--vencimiento` o `--vto`.

Ejemplos:

```bash
# Servicio del 1 de este mes a hoy, facturado hoy, que vence en 10 días
arcli fc -m 1000 --cs --cfinal --sd 1 --sh hoy --vto +10

# Nota de crédito por un descuento sobre todo lo facturado en octubre de 2026
arcli ncc -m 500 --cs --cfinal --pd 1/10/2026 --ph 31/10/2026
```

Un `--fecha` vacío (por ejemplo, `--fecha "$FECHA"` sin valor) usa hoy y lo avisa en `avisos`; desde la 3.0.0 va a ser un error.

Para facturar con otra fecha, sumá `-f`: por ejemplo, `-f 31/10` el 3/11 (en servicios, hasta 10 días antes o después de hoy).

Las cuatro se escriben igual: formato argentino (día primero), con mes y año opcionales; sin año se toma la fecha más cercana a hoy. Detalle completo en [Fechas aceptadas](validation-rules.md#fechas-aceptadas).

También aceptan fechas relativas: `hoy`, `ayer`, `mañana`, `+N` y `-N` (N días desde hoy) en todas, y `mes-actual` y `mes-pasado` solo en desde y hasta (`--sd`/`--sh`, `--pd`/`--ph`): en desde dan el día 1 del mes y en hasta, el último día. La vista previa y el `--json` muestran la fecha resuelta. Las preguntas de fecha del modo interactivo aceptan las de un día. La excepción es la fecha de inicio de actividades (`emisor.inicioActividades`), que se escribe completa (D/MM/YYYY) y no acepta relativas: es una fecha vieja y fija. Detalle en [Fechas relativas](validation-rules.md#fechas-relativas).

```bash
# Vence en 10 días; se emitió ayer
arcli fc -m 1000 --cs --cfinal -f ayer --vto +10
```

#### Abono mensual por cron

Con las palabras de mes, el mismo comando sirve todos los meses. Por ejemplo, para facturar el 1 de cada mes el servicio del mes anterior, con vencimiento a 10 días:

```bash
arcli fc -m 50.000 --cs --cfinal --sd mes-pasado --sh mes-pasado --vto +10 --emitir
```

En `crontab -e`, a las 9 del día 1 (sin terminal no pregunta: `--emitir` es lo que hace que emita; sumá `--json` para guardar la respuesta):

```bash
0 9 1 * * arcli fc -m 50.000 --cs --cfinal --sd mes-pasado --sh mes-pasado --vto +10 --emitir --json >> ~/abono.log 2>&1
```

"Hoy" es la fecha argentina aunque el servidor esté en otra zona horaria, pero cron dispara en la hora del equipo: en un servidor en UTC, `0 12 1 * *` son las 9 en Argentina.

### Asociados

Estos flags importan solo para notas. Si estás emitiendo una factura, podés ignorarlos.

Dicho más directo: **no aplican a `factura`, `factura-credito-electronica`, `recibo`, `fa`, `fb`, `fc`, `fcea`, `fceb`, `fcec`, `ra`, `rb` ni `rc`**.

| Flag                              | Alias            | Tipo         | Valor por defecto | Descripción                                                                                        |
| --------------------------------- | ---------------- | ------------ | ----------------- | -------------------------------------------------------------------------------------------------- |
| `--ac <atajo>`                    | ninguno          | `string`     | ninguno           | Atajo del comprobante asociado                                                                     |
| `--at <numero>`                   | ninguno          | `integer`    | ninguno           | Tipo ARCA del comprobante asociado                                                                 |
| `--asociado-punto-venta <numero>` | `--apv <numero>` | `integer`    | el de la nota     | Punto de venta del asociado, hasta 99.998 (error 10058); con `--acuit` de otro CUIT es obligatorio |
| `--ar <numero>`                   | ninguno          | `integer`    | ninguno           | Número del comprobante asociado, hasta 99.999.999 (error 10059)                                    |
| `--acuit <numero>`                | ninguno          | `string(11)` | el CUIT emisor    | CUIT del comprobante asociado                                                                      |
| `--afecha <fecha>`                | ninguno          | `string`     | ninguno           | Fecha del comprobante asociado                                                                     |
| `--periodo-desde <fecha>`         | `--pd <fecha>`   | `string`     | ninguno           | Inicio del período asociado                                                                        |
| `--periodo-hasta <fecha>`         | `--ph <fecha>`   | `string`     | ninguno           | Fin del período asociado                                                                           |

### Crédito electrónico (FCE)

Estos flags solo aplican a comprobantes de crédito electrónica. En cualquier otro comprobante dan error, porque ARCA los rechaza (10169).

| Flag                          | Alias   | Tipo             | Valor por defecto | Aplica a    | Descripción                                                                                                               |
| ----------------------------- | ------- | ---------------- | ----------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| `--cbu <cbu>`                 | ninguno | `string(22)`     | `config.cbu`      | Factura FCE | CBU del emisor (obligatorio)                                                                                              |
| `--alias <alias>`             | ninguno | `string(6..20)`  | `config.aliasCbu` | Factura FCE | Alias del CBU (opcional). Sin él, va el de la cuenta guardada con ese CBU, si la hay                                      |
| `--cuenta <nombre\|CBU>`      | ninguno | `string`         | la predeterminada | Factura FCE | Una cuenta guardada: van su CBU y su alias. No va con `--cbu` ni `--alias`; un nombre o CBU que no está guardado es error |
| `--transferencia <modalidad>` | ninguno | `'sca' \| 'adc'` | `sca`             | Factura FCE | Modalidad de transferencia                                                                                                |
| `--anulacion`                 | ninguno | `boolean`        | `false`           | NC/ND FCE   | La nota anula una factura rechazada                                                                                       |

### PDF

Estos flags controlan el PDF del comprobante emitido. Los datos que se pasan acá **solo van en el PDF**: ARCA no los recibe. Detalle en [PDF de comprobantes](pdf.md).

| Flag                           | Alias   | Tipo      | Valor por defecto       | Descripción                                                                                                              |
| ------------------------------ | ------- | --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `--exportar-pdf`               | `--pdf` | `boolean` | según `config.pdf`      | Genera el PDF después de emitir                                                                                          |
| `--sin-pdf`                    | ninguno | `boolean` | según `config.pdf`      | No genera el PDF                                                                                                         |
| `--email <emails>`             | ninguno | `string`  | sin valor               | Manda el comprobante emitido, con su PDF; varias direcciones, separadas por coma. [Guía](email.md#mandar-un-comprobante) |
| `--asunto <texto>`             | ninguno | `string`  | `config.email.asunto`   | El asunto de ese email                                                                                                   |
| `--descripcion <texto>`        | ninguno | `string`  | `Según detalle`         | Detalle del comprobante en el PDF, sin `--item`                                                                          |
| `--condicion-venta <tipo>`     | `--cv`  | `string`  | `config.condicionVenta` | Condición de venta en el PDF                                                                                             |
| `--sin-condicion-venta`        | ninguno | `boolean` | ninguno                 | Omite la condición aunque esté configurada                                                                               |
| `--receptor-nombre <texto>`    | ninguno | `string`  | ninguno                 | Nombre o razón social del receptor en el PDF                                                                             |
| `--receptor-domicilio <texto>` | ninguno | `string`  | ninguno                 | Domicilio del receptor en el PDF                                                                                         |

Con `--email` y el [email](email.md) sin configurar, en una terminal ofrece configurarlo antes de **¿Emitimos?**. Sin terminal, con `--json` o emitiendo sin preguntar no pregunta: emite y lo dice en `avisos`.

`--condicion-venta` acepta `contado`, `tarjeta-debito`, `tarjeta-credito`, `cuenta-corriente`, `cheque`, `transferencia`, `otros-medios-electronicos` u `otra`, que se imprimen con su nombre (`cuenta-corriente` sale "Cuenta Corriente"). Cualquier otro texto se imprime tal cual: `--cv "Billetera virtual"`. `--sin-condicion-venta` permite omitirla en un comprobante aunque exista un valor en la config; no se combina con `--condicion-venta` ni `--cv`. Solo en A, B y C; en la factura `E` va `--forma-pago`, que sí viaja a ARCA.

`--exportar-pdf` y `--sin-pdf` no se combinan. Sin ninguno de los dos, si confirmás la emisión a mano lo decide la opción que elijas (**Sí, emitir ahora** o **Sí, emitir y generar el PDF**); si se emite sin confirmar, decide `config.pdf` (`preguntar` por defecto: en una terminal pregunta después de emitir, con `--json` o sin terminal no genera). Si el PDF va y faltan datos del emisor, se piden antes de emitir o se avisa en `avisos` ([detalle](pdf.md#si-faltan-los-datos-del-emisor)).

### Comando `arcli pdf`

Genera el PDF de un comprobante ya emitido y dice con qué se dibujan. No hay que instalar nada: los PDF salen con ARCLI, sin navegador.

| Comando                             | Descripción                                                                |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `arcli pdf`                         | Con qué versión se generan los PDF y si quedó el plugin de antes           |
| `arcli pdf estado`                  | Igual que `arcli pdf`                                                      |
| `arcli pdf instalar`                | Ya no hace falta: no descarga nada (deprecado, se saca en la 3.0.0)        |
| `arcli pdf desinstalar`             | Borra el plugin de una versión anterior y el navegador que haya descargado |
| `arcli pdf generar <tipo> <numero>` | Genera el PDF de un comprobante ya emitido, sin emitir nada                |

Todos aceptan `--json`. El formato está en [Entrada y salida](input-output.md#estado-del-pdf-pdf-estado).

#### `arcli pdf generar`

```bash
arcli pdf generar fc 125
arcli pdf generar fb 14 --pv 3 --receptor-nombre "Cliente SA" --descripcion "Servicios de septiembre"
arcli pdf generar fe 12
```

- `<tipo>` es el atajo o el código de ARCA, como en [`consultar`](#consultar-comprobantes-emitidos).
- Flags: `--pv` / `--punto-venta`, `--arca`, `--descripcion <texto>`, `--condicion-venta <tipo>` (`--cv`), `--receptor-nombre <texto>`, `--receptor-domicilio <texto>`, `--testing`, `--produccion` y `--json`.
- Busca el comprobante como `consultar`. Los datos del PDF son los guardados al emitir; los flags ganan y van solo a ese PDF.
- Si falta algún dato que ARCA no tiene, lo avisa y genera el PDF igual. Si el PDF no sale, termina con error.
- En una terminal, si faltan datos del emisor los pide y los guarda en la config.
- Con más de un ítem, `--descripcion` es un error: no se sabe cuál cambia.
- En la `E` y sus notas, `--condicion-venta` es un error (llevan forma de pago). Avisa los textos en los que ARCA puede haber cambiado letras por `¿`.
- Uno que otro sistema emitió con otros tributos o con CAEA todavía no: es `PDF_GENERATION_ERROR`.

Detalle en [PDF de un comprobante ya emitido](pdf.md#pdf-de-un-comprobante-ya-emitido).

### Comando `arcli certificado`

Arma el pedido del certificado de ARCA y carga el certificado que te devuelve, sin `openssl`. Los pasos en ARCA, con capturas, están en [Cómo obtener los certificados](obtencion-certificados.md).

| Comando                                                                 | Descripción                                                                                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `arcli certificado generar [--testing\|--produccion] [--alias <alias>]` | Crea la clave privada y el CSR para subir a ARCA, y muestra los pasos del entorno              |
| `arcli certificado importar <archivo> [--testing\|--produccion]`        | Valida el `.crt` que bajaste de ARCA, lo guarda y configura `cert.<entorno>` y `key.<entorno>` |

- Los archivos van a `certificados/<CUIT>/`, junto al archivo de config: `<entorno>.key` (permisos `0600`), `<entorno>.crt` y `<entorno>.csr`.
- `generar` usa el entorno de `--testing`/`--produccion` o, sin flag, el de la config. `--alias` es el nombre del certificado en ARCA (por defecto `arcli`).
- **Renovar sin cortar la facturación:** `generar` deja la clave nueva como pendiente (`<entorno>.nueva.key`) y no toca la activa: seguís facturando con el certificado actual hasta que `importar` valida el nuevo. Recién ahí la pendiente pasa a ser la activa, y el par anterior queda como `<entorno>.anterior.*`. Si ya hay un pedido pendiente, o no lo puede leer por falta de permiso, `generar` frena sin tocar nada; `--reemplazar` lo descarta y arma otro, también si la carpeta del CUIT no tiene permiso (lo repone). Si lo que no se puede leer es la clave pendiente, o no hay permiso en `certificados/`, frena igual: reponé el permiso.
- `importar` saca el entorno del certificado (ARCA firma los de testing con "Computadores Test" y los de producción con "Computadores"). Antes de tocar nada valida que sea un certificado, que sea de tu CUIT, que no esté vencido y que corresponda a la clave del pedido. Acepta archivos con BOM o finales de línea de Windows. Al terminar, dice qué cargó: entorno, CUIT, alias y vencimiento.
- Si ya había otro certificado configurado para ese entorno, `importar` muestra la caja **REEMPLAZAR CERTIFICADO** con el que está y pregunta antes de reemplazarlo, con el cursor en **No, dejar el actual**; sin terminal o con `--json`, hace falta `--reemplazar`.
- Las rutas configuradas a mano con `arcli config establecer cert.*`/`key.*` siguen andando igual: `importar` solo las cambia al cargar un certificado nuevo.
- En la terminal, el título va con el color del entorno y la carpeta, el CSR y la clave son links: con un clic se abren (en terminales que los soportan, como la de VS Code, iTerm2 o Windows Terminal; `FORCE_HYPERLINK=0` los apaga).
- Los dos aceptan `--json`. El formato está en [Entrada y salida](input-output.md#certificados-certificado).

### Comandos `arcli estado` y `arcli parametros`

Consultan a ARCA sin emitir nada. Usan el entorno y el punto de venta de la config (o `--testing` / `--produccion`) y aceptan `--json`.

| Comando                                | Descripción                                                                                                                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arcli estado`                         | Si los servidores de ARCA responden, también los de exportación (WSFEX), cuánto tardan y si el punto de venta está habilitado                                                                                                   |
| `arcli parametros`                     | Lista las tablas disponibles (no consulta ARCA)                                                                                                                                                                                 |
| `arcli parametros <tabla>`             | `puntos-venta`, `comprobantes`, `documentos`, `alicuotas`, `iva-receptor`, `monedas`, `conceptos`, `opcionales` o `tributos`; de exportación, `paises`, `unidades`, `incoterms`, `idiomas`, `tipos-exportacion` o `actividades` |
| `arcli parametros cotizacion <moneda>` | Cotización oficial de ARCA, por ejemplo `USD`                                                                                                                                                                                   |

- Las tablas muestran solo los valores vigentes hoy, salvo `puntos-venta`, que también lista los bloqueados o dados de baja, con su estado.
- En texto, cada tabla tiene una fila de encabezado (`CÓDIGO`, o `NÚMERO` en `puntos-venta`, la descripción y, en `iva-receptor` y `puntos-venta`, una tercera columna) y, debajo de la tabla, para qué sirve el código en ARCLI, por ejemplo que `--moneda` acepta el código o el ISO. El `--json` no cambia.
- **Las de exportación** dan los códigos de los flags de la `E`: `paises` (`--pais-destino`), `unidades` (la última parte de `--item`), `incoterms` (`--incoterm`), `idiomas` (`--idioma`), `tipos-exportacion` (`--tipo-expo`) y `actividades` (`--actividad`). Salen de WSFEX: el certificado tiene que estar autorizado a `wsfex` y, si no, el error es `WSFEX_SERVICE_NOT_AUTHORIZED`. Las demás no lo necesitan. En `unidades` no está la `0` y en `paises` no está Argentina (`200`), que ARCLI no acepta.
- **Puntos de venta en testing:** ARCA no los informa, así que `parametros puntos-venta` sale vacío y `estado` no puede verificar el punto de venta. En testing cualquier número sirve.
- En producción, `estado` avisa si el punto de venta configurado no existe para tu CUIT, está bloqueado o dado de baja.
- `estado` con `listo: false` sale con exit code `0`: es un diagnóstico, no un error. Si ARCA no responde, el error es `ARCA_UNAVAILABLE`.
- El JSON de cada uno está en [Entrada y salida](input-output.md#estado-de-arca-estado) y [tablas de ARCA](input-output.md#tablas-de-arca-parametros).

### Comando `arcli emisores`

Tus CUIT: con cuáles podés facturar y cuál está en uso. No consulta ARCA. Cómo se guarda cada uno y qué se borra al eliminarlo: [varios CUIT](configuration.md#varios-cuit).

| Comando                                                                       | Descripción                                                                                                                                                |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `arcli emisores`                                                              | Lista los CUIT, con el que está en uso, y los que se sacaron conservando sus datos                                                                         |
| `arcli emisores agregar <cuit> [--alias <alias>] [--copiar-de <alias\|CUIT>]` | Suma un CUIT y dice qué falta para facturar. Si ya había estado, vuelve con lo que tenía guardado. `--copiar-de` le copia los clientes y los ítems de otro |
| `arcli emisores alias <alias\|CUIT> <alias nuevo>`                            | Le pone o le cambia el alias; con `--sin-alias` en lugar del nuevo, se lo saca. Solo si ya separaste la config en varios CUIT                              |
| `arcli emisores usar <alias\|CUIT>`                                           | Lo deja en uso. Lo ya abierto (el asistente, `arcli mcp`) sigue con el anterior; en el asistente se cambia con **Cambiar de CUIT**                         |
| `arcli emisores ver [alias\|CUIT]`                                            | Qué tiene guardado y qué le falta para facturar; sin argumento, el que está en uso                                                                         |
| `arcli emisores eliminar <alias\|CUIT> [--conservar-datos] [--con-datos]`     | Lo saca. Sin flag pregunta; sin terminal o con `--json`, hace falta uno de los dos. El que está en uso no se elimina                                       |

Todos aceptan `--json` ([formato](input-output.md#tus-cuit-emisores)). Los errores salen con `INPUT_VALIDATION_ERROR`: un CUIT que no está configurado o ya estaba, un alias que ya tiene otro, eliminar el que está en uso, eliminar sin decir qué hacer con los datos, o borrarlos con un comprobante pendiente.

### Comando `arcli temas`

Los colores de los comandos y del asistente. No consulta ARCA. Cómo se ven y qué temas hay: [configuración](configuration.md#temas-de-colores).

| Comando                     | Descripción                                                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `arcli temas`               | Lista los temas, con su muestra, si son para fondo claro u oscuro y cuál está en uso. Con `--json`, ver [Temas de colores](input-output.md#temas-de-colores-temas) |
| `arcli temas probar <tema>` | Pantallas de ejemplo con ese tema, sin guardarlo                                                                                                                   |
| `arcli temas usar <tema>`   | Lo guarda en la clave `tema`                                                                                                                                       |

Un nombre que no existe sale con `INPUT_VALIDATION_ERROR` y los disponibles.

## Parámetros por familia de comprobantes

Acá está la parte más práctica del documento: qué necesitás para emitir cada familia y qué cambia entre una y otra.

### Facturas `A`, `B` y `C`

Las facturas comparten la misma base.

#### Qué necesitás para emitir este comprobante

**Obligatorio**

- importe: `--monto`, o un `--item` por renglón
- concepto: `--concepto`, `--cs`, `--cp` o `--csp`
- IVA del receptor: `--iva-receptor`, `--ir` o un solo `--ir-*` (con `--cuit` se puede omitir: sale del padrón)

**Opcional**

- identidad del receptor: `--cuit`, `--cuil`, `--dni`, `--pasaporte`, `--consumidor-final` o `--cfinal`. Sin ninguna, es consumidor final (documento 0)
- punto de venta si no está en config: `--punto-venta` o `--pv`
- fecha del comprobante: `--fecha`
- moneda y cotización: `--moneda`, `--mda`, `--cotizacion-moneda`, `--cm`, `--misma-moneda`
- carga JSON: `--cargar`
- fechas de servicio y vencimiento: `--servicio-desde`, `--servicio-hasta`, `--vencimiento` (y `--dia`, deprecado)
- modo de ejecución: `--previsualizar`, `--emitir`
- salida: `--json`, `--bruto`

#### Ejemplo mínimo funcional

Factura C simple:

```bash
arcli fc -m 300000 --cs --consumidor-final
```

Factura A con CUIT:

```bash
arcli fa -m 1 --cs --cuit 20168598204 --ir-ri
```

#### Resumen rápido de parámetros

| Parámetro                                                                                                | Alias           | Tipo                                                  | Requerido   | Cuándo usarlo                                             |
| -------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------- | ----------- | --------------------------------------------------------- |
| `--monto <numero>`                                                                                       | `-m`            | `number`                                              | Sí          | Siempre, salvo con `--item`                               |
| `--concepto <tipo>`                                                                                      | `-c`            | `'productos' \| 'servicios' \| 'productos-servicios'` | Sí          | Siempre                                                   |
| `--cs`, `--cp`, `--csp`                                                                                  | ninguno         | `boolean`                                             | Condicional | Si preferís el atajo en lugar de `--concepto`             |
| `--cuit <numero>` / `--cuil <numero>` / `--dni <numero>` / `--pasaporte <numero>` / `--consumidor-final` | `--cfinal`      | `string` / `boolean`                                  | No          | Sin ninguna, consumidor final; una sola identidad         |
| `--iva-receptor <tipo>` / `--ir <tipo>` / `--ir-*`                                                       | ninguno         | unión de IVA receptor o `boolean`                     | Sí          | Una sola forma; con `--cuit`, sin el flag sale del padrón |
| `--punto-venta <numero>`                                                                                 | `--pv <numero>` | `integer`                                             | Condicional | Si no está en config                                      |
| `--fecha <fecha>`                                                                                        | `-f`            | `string`                                              | No          | Si querés fijar una fecha específica                      |
| `--dia <numero>`                                                                                         | `-d`            | `integer`                                             | No          | Deprecado: usá `--vencimiento` o `--vto`                  |
| `--servicio-desde <fecha>`                                                                               | `--sd <fecha>`  | `string`                                              | Condicional | Si el concepto usa servicio                               |
| `--servicio-hasta <fecha>`                                                                               | `--sh <fecha>`  | `string`                                              | Condicional | Si el concepto usa servicio                               |
| `--vencimiento <fecha>`                                                                                  | `--vto <fecha>` | `string`                                              | No          | Servicios y facturas FCE                                  |

#### Qué no aplica

Las facturas no usan comprobante asociado, así que no aplican:

- `--ac`
- `--at`
- `--apv`
- `--asociado-punto-venta`
- `--ar`
- `--acuit`

### Recibo A, B y C

`arcli ra`, `arcli rb` y `arcli rc` (o `arcli recibo a`, `b` o `c`) emiten el recibo de un cobro: tipos ARCA 4, 9 y 15. Cada uno usa los mismos flags y validaciones que la factura de su letra: el A discrimina IVA y va a un CUIT, el B lleva el IVA incluido y el C no lleva IVA. Ninguno lleva comprobante asociado ni es FCE. Una nota de crédito o débito de la misma letra lo puede asociar con `--ac ra`, `--ac rb` o `--ac rc`. Detalle en [Reglas de validación](validation-rules.md#recibo-a-b-y-c).

```bash
arcli ra -m 121000 --cs --cuit 20168598204
arcli rb -m 12100 --cs --cfinal
arcli rc -m 15000 --cs --cfinal
```

### Notas de crédito y débito `A`, `B` y `C`

Las notas heredan todo lo de una factura, pero suman una regla importante: **siempre requieren un comprobante asociado o un período asociado**.

#### Diferencias clave con facturas

- siempre requieren asociado: un comprobante puntual (`--ac` y `--ar`, del punto de venta de la nota salvo `--apv`) o un período (`--periodo-desde` y `--periodo-hasta`)
- el asociado debe ser una factura compatible, otra nota de la misma letra (`--ac ndc`, `--ac nca`…) o un recibo de la misma letra (`--ac ra`, `--ac rb`, `--ac rc`)
- la letra del asociado debe coincidir con la de la nota
- `--ac` y `--at` son excluyentes

#### Qué necesitás para emitir este comprobante

**Obligatorio**

- todo lo base de una factura
- además:
  - un comprobante asociado: `--ac` o `--at` y `--ar`; `--asociado-punto-venta` (o `--apv`) solo si es de otro punto de venta que la nota, y `--acuit` solo si es de otro CUIT (sin él, el tuyo)
  - o un período asociado: `--periodo-desde` y `--periodo-hasta` (entonces no van `--ac`, `--apv`, `--ar` ni `--acuit`)

**Opcional**

- el resto de flags base de facturas

#### Ejemplo mínimo funcional

```bash
arcli nca -m 1 --cs --cuit 20168598204 --ir-ri --ac fa --apv 3 --ar 6
```

#### Nota por período

Si la nota ajusta un período entero y no una factura puntual (por ejemplo, un descuento sobre todo lo facturado en el mes), usá el período en lugar del bloque `--ac`:

```bash
arcli ncb -m 5000 --cs --cfinal --periodo-desde 01-09-2026 --periodo-hasta 30-09-2026
```

El período no puede terminar después de la fecha de la nota. Las notas FCE no lo aceptan.

#### Resumen rápido de parámetros asociados

| Parámetro                         | Alias            | Tipo         | Requerido   | Cuándo usarlo                                                                                              |
| --------------------------------- | ---------------- | ------------ | ----------- | ---------------------------------------------------------------------------------------------------------- |
| `--ac <atajo>`                    | ninguno          | `string`     | Condicional | Si querés identificar el asociado por shortcut                                                             |
| `--at <numero>`                   | ninguno          | `integer`    | Condicional | Si querés identificar el asociado por tipo ARCA                                                            |
| `--asociado-punto-venta <numero>` | `--apv <numero>` | `integer`    | No          | Si el asociado es de otro punto de venta; sin él, el de la nota. Con `--acuit` de otro CUIT es obligatorio |
| `--ar <numero>`                   | ninguno          | `integer`    | Condicional | Con `--ac`/`--at`                                                                                          |
| `--acuit <numero>`                | ninguno          | `string(11)` | No          | Si el asociado es de otro CUIT; sin él, el CUIT emisor; no con período                                     |

### Factura de crédito electrónica `A`, `B` y `C`

La base es la de una factura común, más los datos de cobro que exige el régimen MiPyMEs.

#### Qué cambia respecto a una factura común

- cambia el tipo ARCA
- no usa comprobante asociado
- lleva el CBU del emisor y la modalidad de transferencia
- siempre lleva vencimiento de pago, incluso con concepto productos
- la fecha del comprobante puede ir de 5 días antes a 1 día después de hoy

#### Qué necesitás para emitir este comprobante

**Obligatorio**

- lo mismo que en una factura común
- CBU: `--cbu`, o configurado una vez con su alias: `arcli config establecer cuenta <CBU> [ALIAS]`. Sin alias, si ese CBU ya estaba guardado le borra el alias y lo avisa. Se pueden guardar varias cuentas (`arcli config agregar cuenta`) y elegir una con `--cuenta <nombre|CBU>`: sin `--cbu` ni `--cuenta` va la predeterminada. Ver [Cuenta bancaria](configuration.md#cuenta-bancaria)

**Opcional**

- `--alias`, `--transferencia` (por defecto `sca`) y `--vencimiento`

#### Ejemplo mínimo funcional

```bash
arcli fcea -m 1 --cs --cuit 20168598204 --ir-ri --cbu 0110599520000012345678
```

### Nota de crédito electrónica y nota de débito electrónica `A`, `B` y `C`

Acá se combinan las dos reglas anteriores:

- base de factura
- tipo ARCA electrónico
- comprobante asociado obligatorio, con su fecha

#### Qué necesitás para emitir este comprobante

**Obligatorio**

- todo lo base de una factura
- bloque de asociado: `--ac` o `--at` y `--ar`; `--apv` solo si es de otro punto de venta que la nota
- el asociado tiene que ser del propio emisor: `--acuit` se puede omitir y toma el CUIT configurado

**Opcional**

- `--afecha`: sin ella, arcli consulta el asociado en ARCA y toma su fecha; la vista previa ya la muestra
- `--anulacion` si la nota anula una factura que el comprador rechazó

No llevan CBU, alias, transferencia ni vencimiento de pago.

#### Ejemplo mínimo funcional

```bash
arcli ncea -m 1 --cs --cuit 20168598204 --ir-ri --ac fcea --apv 3 --ar 6
```

### Factura de exportación `E` (WSFEX)

`arcli fe` y `arcli factura e` hacen lo mismo: emiten o previsualizan una Factura de exportación `E` con el servicio `wsfex`, que tiene sus propios datos y su propio certificado autorizado. No es una letra más de la familia de facturas: no lleva concepto, IVA ni receptor con CUIT/CUIL/DNI, y en cambio lleva país de destino, incoterm, permisos de embarque e ítems reales.

Las notas de crédito y débito `E` tienen su propia sección: [Notas de crédito y débito de exportación](#notas-de-crédito-y-débito-de-exportación-e).

#### Credenciales

WSFEX pide un certificado autorizado al servicio `wsfex`. ARCLI usa `exportacion.cert.<entorno>` y `exportacion.key.<entorno>` si están configurados; si no, cae en `cert.<entorno>` y `key.<entorno>`. El par se resuelve junto: si configurás solo una de las dos claves de exportación, el comando corta antes de ir a ARCA. Ver [Configuración](configuration.md#certificados-de-exportación-wsfex).

#### Qué necesitás para emitir este comprobante

**Obligatorio**

- ítems: uno o más `--item`; el total es su suma. `--monto` está deprecado y se saca en la 3.0.0: hasta entonces anda, con un aviso que dice qué `--item` usar
- cliente y domicilio en el exterior: `--receptor-nombre`, `--receptor-domicilio`
- país de destino: `--pais-destino`, por código (`212`) o por nombre (`Estados Unidos`)

Con un cliente del exterior guardado en [`arcli clientes`](clientes.md), `--cliente <alias>` completa nombre, domicilio, país, CUIT del país e ID impositivo; lo escrito en esos flags gana a lo guardado:

```bash
arcli fe --cliente acme-us --item "Servicios de consultoría|1|1500" --actividad 620100 --previsualizar
```

Un cliente guardado con documento argentino no va en la `E` (se le factura con `fa`, `fb` o `fc`). En `nce`/`nde` sobre un comprobante asociado el receptor sale de ese comprobante, así que no llevan un cliente guardado; sin asociado (bienes u otros), sí, como en A, B y C. Como en A, B y C, lo escrito pisa lo guardado (flags > `--cargar` > cliente guardado > config): `receptorDomicilio`, `domicilioCliente` o `idImpositivo` en `--cargar` reemplazan ese dato del cliente. Un nombre propio en `--cargar` (`receptorNombre`, o `cliente` como nombre con `--cliente` en la línea) junto con un cliente guardado son dos receptores: `INPUT_VALIDATION_ERROR`; para cambiar el nombre del guardado, `--receptor-nombre`. Otro `--pais-destino` que el del cliente (por código o por nombre: se compara con la tabla de países de ARCA) descarta su CUIT del país y su ID impositivo.

**Hasta la 3.0, `--cliente` con un nombre sigue andando.** Si lo que escribís no es un cliente guardado (alias, documento o id), se toma como el nombre del receptor, como antes, con un aviso de deprecado: usá `--receptor-nombre`. Lo mismo con `--domicilio-cliente`, que pasa a `--receptor-domicilio`. Si la base de clientes no se puede leer, `--cliente` se toma como nombre, con un aviso de la base. `--cliente` con un nombre y `--receptor-nombre` juntos son dos nombres, y `--receptor-domicilio` con `--domicilio-cliente` dos domicilios: `INPUT_VALIDATION_ERROR` (en `--cargar`, lo mismo con sus claves).

**Opcional**

- actividad: `--actividad` o la clave `exportacion.actividad` de la config, con un código de la tabla de actividades de WSFEX. Sin ninguna, la `E` va sin el bloque `Actividades`
- `--id-impositivo` y `--cuit-pais` (sin `--cuit-pais` se resuelve desde el país de destino; si ARCA no
  publica un CUIT para ese país —Irlanda, Alemania, las zonas francas…—, la `E` va solo con `--id-impositivo`:
  ARCA pide uno de los dos, error 1580)
- `--tipo-expo` (`1` bienes, `2` servicios, `4` otros; por defecto `2`)
- el detalle: un `--item` por renglón, y el total es su suma ([ítems de la E](exportacion.md#el-detalle-de-la-e-los-ítems)). Sin `--item`, con el `--monto` deprecado, va un solo renglón con `--descripcion` (por defecto "Según detalle"), cantidad 1 y unidad `unidades`
- `--incoterm` y `--incoterms-desc`, `--idioma`, `--forma-pago` (por defecto `Transferencia Internacional`)
- `--permiso` y `--permiso-existente` para permisos de embarque (solo con `--tipo-expo 1`; en `2` y `4` ARCA exige `Permiso_existente` vacío)
- `--numero` y `--id-solicitud` si los querés fijar a mano (por defecto, los siguientes de WSFEX)
- punto de venta si no está en config: `--punto-venta` o `--pv`
- moneda y cotización: `--moneda` (por defecto `DOL`), `--mda`, `--cotizacion-moneda`, `--cm`, `--misma-moneda`
- PDF: `--exportar-pdf`, `--pdf` o `--sin-pdf`
- email: `--email` y `--asunto` ([guía](email.md#mandar-un-comprobante))
- modo y salida: `--previsualizar`, `--emitir`, `--json`, `--bruto`

Sin `--tipo-expo`, `--moneda` ni `--forma-pago`, la `E` sale de servicios (`Tipo_expo` `2`), en dólares (`DOL`) y con forma de pago `Transferencia Internacional`. Las claves `moneda` y `cotizacion` de la config son de los comprobantes locales y no aplican a exportación.

La actividad es opcional y no tiene default: cada emisor tiene la suya. Si no la informás, la `E` va sin actividad, que ARCA no exige. La tabla de actividades de WSFEX (`FEXGetPARAM_Actividades`) no es la del padrón y es más chica (por ejemplo, `620900` no está y `620100` sí), así que un código que no está es error de validación antes de ir a ARCA, con las actividades que empiezan igual. Si ARCA devuelve la tabla vacía o la consulta falla, el código va sin validar, con un aviso en `avisos`, y lo controla ARCA al emitir; en el asistente, la actividad se escribe.

El pago de una exportación se hace en la moneda extranjera del comprobante (`Moneda_Id`/`Moneda_ctz`). Si además se cobra en esa misma moneda, `--misma-moneda` manda `CanMisMonExt` en `S`, que es el campo de WSFEX que lo declara; sin el flag va en `N`, salvo en pesos, donde ARCA pide que el campo no vaya (error 1605).

La factura `E` no lleva comprobantes asociados ni datos opcionales, así que `solicitud` no incluye `Cmps_asoc` ni `Opcionales`: ARCA rechaza esos bloques vacíos (error 1820 el primero) y no acepta asociados en la factura (error 1755).

#### Ejemplo mínimo funcional

```bash
arcli fe --item "Servicios de consultoría|1|1500" --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" \
  --pais-destino 212 --actividad 620100
```

Con los datos del receptor del exterior (CUIT del país, ID impositivo, razón social y domicilio), ítems, incoterm y
salida JSON:

```bash
arcli fe --receptor-nombre "ACME LLC" --id-impositivo "12-3456789" --receptor-domicilio "123 Main St" \
  --pais-destino 212 --cuit-pais 55000002126 --tipo-expo 1 --incoterm FOB --actividad 620100 \
  --item "001|Bienes varios|1|1500|unidad" --emitir --json
```

Cobrando en dólares, con la cotización de aduana de ARCA (sin `--cm`) y el pago en la misma moneda (`--misma-moneda`):

```bash
arcli fe --item "Servicios de consultoría|1|1500" --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" \
  --pais-destino 212 --actividad 620100 --misma-moneda --previsualizar
```

#### Resumen rápido de parámetros

| Parámetro                         | Alias           | Tipo                                 | Requerido   | Cuándo usarlo                                                                                                                                                                                                                                                  |
| --------------------------------- | --------------- | ------------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--monto <numero>`                | `-m`            | `number`                             | No          | Deprecado, se saca en la 3.0.0: usá `--item`. Hasta entonces anda con un aviso; con `--item`, tiene que dar la suma                                                                                                                                            |
| `--receptor-nombre <texto>`       | ninguno         | `string`                             | Sí          | Siempre: nombre o razón social del cliente del exterior, salvo con `--cliente`                                                                                                                                                                                 |
| `--receptor-domicilio <texto>`    | ninguno         | `string`                             | Sí          | Siempre, salvo con `--cliente`                                                                                                                                                                                                                                 |
| `--cliente <alias\|documento>`    | ninguno         | `string`                             | No          | Un cliente guardado del exterior: completa nombre, domicilio, país, CUIT del país e ID impositivo. Con un nombre, deprecado hasta la 3.0: `--receptor-nombre`                                                                                                  |
| `--guardar-cliente [alias]`       | ninguno         | `boolean \| string`                  | No          | Con CAE, guarda el receptor como cliente (ver [Guardar el cliente](#guardar-el-cliente)); no en `nce`/`nde` con asociado                                                                                                                                       |
| `--domicilio-cliente <texto>`     | ninguno         | `string`                             | No          | Deprecado hasta la 3.0: `--receptor-domicilio`                                                                                                                                                                                                                 |
| `--pais-destino <codigo\|nombre>` | ninguno         | `string`                             | Sí          | Siempre: código de ARCA o nombre tal como lo informa ARCA (`arcli parametros paises`)                                                                                                                                                                          |
| `--id-impositivo <texto>`         | ninguno         | `string`                             | No          | ID fiscal del cliente en su país                                                                                                                                                                                                                               |
| `--cuit-pais <numero>`            | ninguno         | `integer`                            | No          | CUIT del país del cliente, con o sin guiones; sin el flag sale de la tabla de ARCA, y si la tabla no trae el destino va solo `--id-impositivo` (1580)                                                                                                          |
| `--tipo-expo <1\|2\|4>`           | ninguno         | `1` bienes, `2` servicios, `4` otros | No          | Por defecto `2` (servicios)                                                                                                                                                                                                                                    |
| `--actividad <codigo>`            | ninguno         | `integer`                            | No          | Código de la tabla de WSFEX (`arcli parametros actividades`); por defecto `exportacion.actividad`. Sin ninguno, la `E` va sin actividad                                                                                                                        |
| `--item <partes>`                 | ninguno         | `string` repetible                   | Sí          | `codigo\|descripcion\|cantidad\|precio\|unidad`; el total es la suma de los ítems                                                                                                                                                                              |
| `--incoterm <codigo>`             | ninguno         | `string`                             | Condicional | Obligatorio en bienes (`--tipo-expo 1`, error 1640). Por ejemplo `FOB`; los ves con `arcli parametros incoterms`                                                                                                                                               |
| `--incoterms-desc <texto>`        | ninguno         | `string`                             | No          | Por defecto, la descripción de la tabla de ARCA. Solo con `--incoterm` (error 1641) y hasta 20 caracteres (1642)                                                                                                                                               |
| `--idioma <codigo>`               | ninguno         | `integer`                            | No          | `1` español (por defecto), `2` inglés, `3` portugués                                                                                                                                                                                                           |
| `--forma-pago <texto>`            | ninguno         | `string`                             | No          | Por defecto `Transferencia Internacional`                                                                                                                                                                                                                      |
| `--permiso <id>`                  | ninguno         | `string` repetible                   | No          | Permiso de embarque ya existente; solo con `--tipo-expo 1`. En la factura requiere `--permiso-existente`                                                                                                                                                       |
| `--permiso-existente`             | ninguno         | `boolean`                            | No          | Marca que los permisos informados ya están en ARCA                                                                                                                                                                                                             |
| `--numero <numero>`               | ninguno         | `integer`                            | No          | Por defecto, el siguiente al último de ese tipo en el punto de venta. Hasta 99.999.999 (error 1520)                                                                                                                                                            |
| `--id-solicitud <numero>`         | ninguno         | `integer`                            | No          | Por defecto, el siguiente de WSFEX. Hasta 15 dígitos                                                                                                                                                                                                           |
| `--punto-venta <numero>`          | `--pv <numero>` | `integer`                            | Condicional | Si no está en config. Hasta 99.998 (error 1510)                                                                                                                                                                                                                |
| `--fecha <fecha>`                 | `-f`            | `string`                             | No          | De 5 días antes a 5 días después de hoy; en servicios, no después del fin de mes (error 1500). También `hoy`, `ayer`, `mañana`, `+N` o `-N` ([fechas relativas](validation-rules.md#fechas-relativas))                                                         |
| `--fecha-pago <fecha>`            | ninguno         | `string`                             | No          | Solo en servicios y otros; por defecto, la fecha del comprobante, y no anterior a ella (error 1674). En bienes no se usa (error 1673). También `hoy`, `ayer`, `mañana`, `+N` o `-N`                                                                            |
| `--moneda <codigo>`               | `--mda`         | `string`                             | No          | Código ISO o de ARCA, por ejemplo `USD` o `DOL`; por defecto `DOL`                                                                                                                                                                                             |
| `--cotizacion-moneda <numero>`    | `--cm`          | `number`                             | No          | Sin flag se usa la cotización de aduana de ARCA. En moneda extranjera no puede ser `1`. En servicios y con `--misma-moneda`, ARCA exige la del día hábil anterior a la fecha del comprobante (errores 2053 y 1604): si la pasás, tiene que ser esa, o es error |
| `--misma-moneda`                  | ninguno         | `boolean`                            | No          | El pago se cancela en la misma moneda extranjera: manda `CanMisMonExt` en `S`                                                                                                                                                                                  |
| `--observaciones <texto>`         | ninguno         | `string`                             | No          | Observaciones del comprobante                                                                                                                                                                                                                                  |
| `--obs-comerciales <texto>`       | ninguno         | `string`                             | No          | Observaciones comerciales                                                                                                                                                                                                                                      |
| `--descripcion <texto>`           | ninguno         | `string`                             | No          | Solo con `--monto`, sin `--item`: el renglón único (por defecto `Según detalle`); también va al PDF                                                                                                                                                            |
| `--cargar <ruta>`                 | ninguno         | `string`                             | No          | Un objeto con un comprobante, no un lote                                                                                                                                                                                                                       |

Los flags globales (`--testing`, `--produccion`, `--json`, `--bruto`) y los de modo (`--previsualizar`, `--emitir`) funcionan igual que en el resto de los comprobantes.

#### Ítems

Cada `--item` se separa con `|` para no pelear con las comas de los importes. La forma completa es `codigo|descripcion|cantidad|precio|unidad`; con cuatro partes se omite el código y con tres la unidad, que queda en `unidad` (código `7` de ARCA). La unidad puede ser el código numérico, un [nombre común](validation-rules.md#unidades-comunes) (`kg`, `litros`, `m2`) o el nombre de la tabla de unidades, que se compara sin mayúsculas y acepta singular o plural (`unidad` o `unidades`). `hora` va como `98` (otras unidades), con un aviso antes de emitir, porque ARCA no tiene horas. Un nombre desconocido es error. Un [ítem guardado](items.md#facturar-con-ítems-guardados) va como `"@item|cantidad"` o `"@item|cantidad|precio"`; si ARCA no tiene su unidad, va como `98` con un aviso. El precio puede ser 0 (un ítem sin cargo, error 1800 si es negativo). El código va hasta 50 caracteres y la descripción hasta 4000.

Un descuento va con la unidad `99` (bonificación) y una seña o anticipo, con la `97`, escritos como cualquier ítem: cantidad por precio es el importe del renglón. La bonificación va en negativo y la seña o anticipo, con cualquier signo: en negativo es el anticipo que se descuenta en la factura final (error 1810). ARCA recibe esos dos renglones sin cantidad ni precio, solo con el importe (error 1775), y así salen en la vista previa, el `--json` y el PDF. La unidad `0`, que también va sin cantidad ni precio, no se acepta. El total, la suma de todos los renglones, tiene que quedar mayor a 0.

```bash
arcli fe --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212 \
  --actividad 620100 --tipo-expo 1 --incoterm FOB --item "Producto|10|153|unidades" \
  --item "Muestra sin cargo|1|0" --item "Descuento|1|-10|99" --item "Anticipo del 1/12|1|-500|97" --previsualizar
```

```bash
arcli fe --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" --pais-destino 212 \
  --actividad 620100 --item "001|Servicio de consultoría|1|1000|unidad" \
  --item "002|Soporte|2|250|unidades" --previsualizar
```

Hay dos formas, y con las dos ARCA recibe al menos un ítem. La **rápida**, `-m` con `--descripcion`, manda un renglón por el total en unidades (código `7`); está deprecada y se saca en la 3.0.0: hasta entonces anda, con un aviso que sugiere el `--item` equivalente (`--item "<descripción>|1|<monto>"`). La **detallada**, un `--item` por renglón, no necesita `-m`: el total es la suma de los ítems, cada renglón redondeado a dos decimales. Si además pasás `-m`, tiene que dar lo mismo: WSFEX no controla que `Imp_total` coincida con los ítems, así que ARCLI lo valida antes de ir a ARCA y, si no coinciden, el comando corta con un error de validación (la regla 1610 del manual). Sin `-m` ni `--item` falta el monto. En `--cargar` es igual con `montoTotal` e `items`.

#### Qué no aplica

Estos flags de facturación no existen en `fe`, que los rechaza como opción desconocida. `arcli factura e` comparte el comando con A, B y C, así que los acepta pero los saltea con un aviso en "Avisos" (y en `avisos` del JSON); lo mismo pasa al revés con los flags de la `E` en `arcli factura a`, `b` o `c`:

- concepto (`--concepto`, `--cs`, `--cp`, `--csp`) y fechas de servicio (`--servicio-desde`, `--servicio-hasta`, `--vencimiento` y `--dia`, deprecado)
- identidad del receptor (`--cuit`, `--cuil`, `--dni`, `--pasaporte`, `--consumidor-final`) e `--iva-receptor`
- IVA y alícuotas (`--alicuota`, `--exento`, `--nogravado`; tampoco `alicuotas` en el JSON)
- comprobante asociado (`--ac`, `--at`, `--apv`, `--ar`, `--acuit`, `--afecha`, `--anulacion`, `--periodo-desde`, `--periodo-hasta`)
- datos de cobro FCE (`--cbu`, `--cuenta`, `--alias`, `--transferencia`); el régimen FCE (`verificarFce` en la config) tampoco se consulta

Los defaults de config de esos campos (concepto, IVA receptor, alícuota, CBU) no se usan al emitir una `E`.

#### Vista previa, numeración y PDF

- La vista previa consulta las tablas de WSFEX (países, monedas, unidades, incoterms, idiomas, actividades), la cotización y el ID de la solicitud, pero no emite.
- ARCA cambia por `¿` las letras que no guarda. Las comillas, apóstrofos y rayas tipográficos van como los simples; de las demás avisa antes de emitir ([detalle](exportacion.md#resultado-esperado)).
- WSFEX numera por punto de venta y tipo de comprobante. Sin `--numero`, ARCLI consulta el último (`FEXGetLast_CMP`) y usa el siguiente, también en la vista previa; si pasás otro, ARCA rechaza el comprobante. El ID de la solicitud también se consulta (`FEXGetLast_ID`). Fijá los dos con `--numero` e `--id-solicitud` si emitís en paralelo.
- El PDF se genera después de emitir, como en el resto de los comprobantes. Se guarda como `factura-e_<pv>-<numero>.pdf` y usa el diseño de exportación: ítems reales, país de destino, CUIT del país, ID impositivo, divisa, forma y fecha de pago, incoterm y la leyenda de IVA exento. Ver [PDF](pdf.md#factura-de-exportación-e).
- Un comprobante rechazado por WSFEX sale como respuesta válida con exit code `2`, igual que en las letras A, B y C.

El JSON de salida y el de `--cargar` están en [Entrada y salida](input-output.md#factura-de-exportación-e).

### Notas de crédito y débito de exportación `E`

`arcli nce` (`nota-credito e`, tipo ARCA `21`) y `arcli nde` (`nota-debito e`, tipo `20`) ajustan una Factura de exportación `E` ya emitida por WSFEX. Usan el mismo servicio, credenciales y flags que `fe`, más el comprobante asociado.

Antes de armar la nota, ARCLI consulta el asociado en ARCA (`FEXGetCMP`) y toma de ahí lo que no venga por flag: cliente, domicilio, ID impositivo, país de destino, CUIT del país, tipo de exportación, moneda y cotización, idioma, incoterm, forma de pago y actividad. Por eso alcanza con los `--item` (el total es su suma; `-m`, deprecado, sigue andando hasta la 3.0.0) y el asociado (el número de la nota también sale de ARCA):

```bash
arcli nce --item "Ajuste de precio|1|500" --ar 1
```

Los textos (nombre, domicilio, ID impositivo, incoterm y forma de pago) salen primero de lo guardado en esta computadora, porque ARCA cambia por `¿` las letras que no guarda. Si el asociado no está guardado, van los de ARCA y, si traen `¿`, un aviso dice cuáles y con qué flag corregirlos.

En bienes y otros (`--tipo-expo 1` o `4`) el asociado es opcional, por ejemplo para un descuento por volumen sobre varias facturas: sin `--ar` la nota no hereda nada y cliente, domicilio, país de destino y lo demás van por flag, como en `fe`. Se emite solo por comando: el asistente siempre pide el asociado. En servicios, ARCA lo exige (error 2047).

```bash
arcli nce --item "Descuento por volumen|1|300" --tipo-expo 1 --receptor-nombre "ACME LLC" --receptor-domicilio "123 Main St" \
  --pais-destino 212 --incoterm FOB --actividad 620100 --previsualizar
```

#### Comprobante asociado

| Parámetro          | Alias                             | Tipo      | Requerido   | Cuándo usarlo                                                                                                                         |
| ------------------ | --------------------------------- | --------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `--ar <numero>`    | ninguno                           | `integer` | Condicional | Número del comprobante que ajusta la nota. Obligatorio en servicios (error 2047); en bienes y otros (`--tipo-expo 1` o `4`), opcional |
| `--apv <numero>`   | `--asociado-punto-venta <numero>` | `integer` | No          | Punto de venta del asociado; por defecto, el de la nota                                                                               |
| `--ac <atajo>`     | ninguno                           | `string`  | No          | `fe` (por defecto), `nde` o `nce`, para ajustar otra nota `E`                                                                         |
| `--at <numero>`    | ninguno                           | `integer` | No          | Lo mismo por tipo ARCA: `19`, `20` o `21`                                                                                             |
| `--acuit <numero>` | ninguno                           | `string`  | No          | No hace falta: el asociado de una `E` siempre es del CUIT emisor (error 2031)                                                         |

`--afecha` no se usa: la fecha del asociado sale de ARCA.

#### Qué valida antes de emitir

- en servicios, que haya asociado (`--ar`, error 2047);
- que el asociado exista en ARCA y esté aprobado;
- que la nota no sea anterior al asociado;
- que una nota de crédito no supere el total del asociado, si van en la misma moneda;
- si la nota es de servicios (`--tipo-expo 2`), lo que ARCA compara contra el asociado: mismo tipo de exportación (2049), mismo país de destino (2050), misma moneda o pesos (2051) y la misma cotización (2053). Además, una nota de débito solo ajusta una factura (2041, 2042) y una nota de crédito, una factura o una nota de débito (2045).

#### Qué no aplica

Las notas `E` no llevan fecha de pago (ARCA la rechaza, error 1673), `--misma-moneda` (1605) ni `--permiso-existente` (`Permiso_existente` va vacío, 1550): `nce` y `nde` no tienen esos flags. En las de bienes (`--tipo-expo 1`), los permisos de embarque son opcionales y van con `--permiso`, sin `--permiso-existente`. En `arcli nota-credito e` y `nota-debito e` los flags de A, B y C se saltean con un aviso, igual que en `factura e`.

#### Ejemplos

```bash
arcli nde --ar 1 --apv 4 --item "001|Ajuste de precio|1|200|unidades" --previsualizar
arcli nce --item "Ajuste|1|100" --ac nde --ar 1 --emitir --json
```

El PDF se guarda como `nota-credito-e_<pv>-<numero>.pdf` o `nota-debito-e_<pv>-<numero>.pdf`, con el comprobante asociado.

## Ejemplos útiles

### `arcli ejemplos`

Muestra ejemplos seguros y listos para copiar de todos los comprobantes soportados.

```bash
arcli ejemplos
```

La salida incluye versión mínima, versión completa, forma larga y forma corta para cada comprobante. Todos usan `--previsualizar` para evitar emisiones reales por error.

### `arcli planilla`

Crea una planilla CSV para completar y hacer varias facturas A, B o C juntas ([cómo se usa](lotes-y-json.md#desde-una-planilla)).

```bash
arcli planilla
arcli planilla facturas.csv --reemplazar
```

Sin ruta, crea `planilla.csv` en la carpeta actual. Si el archivo ya existe no lo toca (`FILE_REPLACE_CONFIRMATION`), salvo con `--reemplazar`. No usa ARCA ni la config.

### Básico (manual)

```bash
arcli fc -m 300000 --cs --consumidor-final
```

### Desde JSON

```bash
arcli fc --cargar ./voucher.json --json
```

### Usando config

Si ya guardaste `cuit`, `puntoVenta`, `concepto` e `ivaReceptor` en config:

```bash
arcli config establecer concepto servicios
arcli config establecer ivaReceptor consumidor-final
arcli fc -m 300000
```

### Debug

```bash
arcli fa -m 1 --cs --cuit 20168598204 --ir-ri --emitir --json --bruto
```

## Consultar comprobantes emitidos

Dos comandos para ver lo que ya está emitido, sin abrir el modo interactivo. No emiten nada: usan primero lo guardado en esta computadora y guardan lo que traen de ARCA.

```bash
arcli ultimos fb                  # últimas 15 facturas B del punto de venta configurado
arcli ultimos nca --cantidad 25   # últimas 25 notas de crédito A
arcli consultar fb 14             # detalle de la factura B número 14
arcli consultar fb 14 --json      # lo mismo, en JSON
arcli consultar fb 14 --arca      # en ARCA, aunque esté guardado en esta computadora
```

| Comando                           | Argumentos                                                                                       | Flags                                                                                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `arcli ultimos <tipo>`            | `tipo`: atajo del comprobante (`fa`, `fb`, `nca`, `fcea`…) o su código de ARCA (`1`, `6`, `51`…) | `--cantidad <n>` (1 a 50; por defecto `config.filasPorLista` o 15), `--pv` / `--punto-venta`, `--arca`, `--json`, `--testing`, `--produccion` |
| `arcli consultar <tipo> <numero>` | `tipo` y número del comprobante                                                                  | `--pv` / `--punto-venta`, `--arca`, `--json`, `--testing`, `--produccion`                                                                     |

`consultar` muestra el CAE, el receptor, los importes con sus alícuotas y tributos, y, si los tiene, el período de servicio, el vencimiento del pago, el comprobante asociado de una nota (o su período asociado), si se cobra en la misma moneda extranjera, los datos de FCE (CBU, alias, transferencia, anulación) y las observaciones de ARCA. En la `E` muestra lo mismo que su vista previa al emitir: el país de destino con su nombre, el tipo de exportación, la actividad, los permisos de embarque, el incoterm, el idioma, la forma de pago, la moneda con su cotización, si se cobra en la misma moneda y los ítems, solo lo que el comprobante tiene. El nombre del país sale de la tabla de WSFEX, que en texto se consulta junto con el comprobante (con `--json` no, y si no contesta va el código); si contesta lo guardado en esta computadora no se consulta y va el código.

El código de ARCA sirve cuando el atajo no alcanza: `fa` puede ser la factura A común (1) o la [sujeta a retención](configuration.md#qué-factura-a-emitís) (51). Vale para los comprobantes que emite ARCLI.

`ultimos` muestra una tabla con número, fecha, receptor y total; el CAE no va en la tabla, y debajo dice el `consultar` que lo muestra. En una terminal angosta, cada comprobante va en dos líneas. Sin `--pv` usan el punto de venta de la config. Aceptan también la `E` (`fe`, `nde`, `nce`), que se consulta en WSFEX con su certificado. Si el comprobante no existe, `consultar` termina con el error `VOUCHER_NOT_FOUND`; si está guardado en esta computadora sin el detalle (uno importado) y ARCA no lo da, es el mismo error, pero lo dice y sugiere el comando que lo muestra. Si ARCA contesta con un error o sin los datos del comprobante, los dos comandos terminan con `ARCA_VOUCHER_QUERY_ERROR` (en la `E`, un error es `ARCA_EXPORT_ERROR`): no se sabe si el comprobante existe, y `ultimos` no muestra una lista incompleta. Uno que existe (vino con su número y su CAE) y ARCLI no pudo leer es la excepción: `consultar` falla diciendo que existe, y `ultimos` lo muestra en su lugar con su número y su CAE (en `--json`, solo `numero`, `cae` y `error`) y avisa. El formato del JSON está en [Entrada y salida](input-output.md#comprobantes-emitidos-ultimos-y-consultar).

**Primero lo guardado.** En producción, `consultar` contesta con lo guardado en esta computadora (lo emitido con ARCLI y lo ya consultado), sin ir a ARCA ni leer el certificado, y lo dice al pie ("Guardado en esta computadora el DD/MM/AAAA"); si no está, lo pide a ARCA y lo guarda. `ultimos` pide siempre a ARCA el último número y, de la lista, solo lo que no está guardado, y lo guarda; si en esa consulta guardó alguno que no estaba, debajo de la lista dice cuántos (si todo salió de lo guardado, no). `--arca` va siempre a ARCA (y guarda lo que trae); en testing van siempre a ARCA. Con `--arca` o en testing, lo que ya estaba guardado no cuenta en esa línea. Con `--json`, cada comprobante trae `origen` (`"local"` o `"arca"`) y, si es local, `guardadoEl`. Si la base no se puede leer o guardar, la consulta sale igual con un aviso en stderr. Un CAEA no se guarda.

## Comprobantes de un período

`arcli comprobantes [tipo]` lista los comprobantes de un período con su total por moneda y los exporta, desde lo guardado en esta computadora, sin ir a ARCA ni leer el certificado. Cómo se usa: [Consultas](consultas.md#comprobantes-de-un-período).

```bash
arcli comprobantes
arcli comprobantes --periodo ayer --json
arcli comprobantes fb --periodo 11/2026 --pv 3
arcli comprobantes --desde 1/10/2026 --hasta 15/11/2026 --cliente acme
arcli comprobantes --periodo 2026 --exportar 2026.csv --reemplazar
arcli comprobantes --recibidos --periodo 11/2026
```

| Flag                                  | Alias   | Descripción                                                                                                                                                                                                                                |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--periodo <periodo>`                 | ninguno | `hoy`, `ayer`, `semana`, `mes` (o `mes-actual`), `mes-pasado`, `año` (o `anio`), un día (`15/11/2026`), un mes (`11/2026`, `2026-11` o `202611`) o un año (`2026`), del 2000 en adelante. Por defecto, el mes en curso (hora de Argentina) |
| `--desde <fecha>`                     | ninguno | Primer día, en lugar de `--periodo`. Acepta las mismas [fechas](input-output.md#campos-soportados) que al facturar: `hoy`, `ayer`, `-N`, `mes-actual`, `mes-pasado`                                                                        |
| `--hasta <fecha>`                     | ninguno | Último día, con `--desde`. Por defecto, hoy                                                                                                                                                                                                |
| `--punto-venta <n>`                   | `--pv`  | Solo ese punto de venta. Por defecto, todos: no usa el de la config                                                                                                                                                                        |
| `--cliente <cliente>`                 | ninguno | Solo los de un cliente guardado (alias o documento) o de un CUIT, CUIL o DNI, esté o no en tus clientes                                                                                                                                    |
| `--recibidos`                         | ninguno | Los que te hicieron otros, importados de ARCA, en lugar de los emitidos. No va con `--pv` ni `--cliente`                                                                                                                                   |
| `--exportar <archivo>`                | ninguno | Escribirlos en un `.xlsx`, un `.csv` o un `.json`, según la extensión                                                                                                                                                                      |
| `--reemplazar`                        | ninguno | Pisar el archivo de `--exportar` si ya existe. Sin `--exportar` es un error                                                                                                                                                                |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                                                                                                                                                             |

- **Tipo:** el atajo del comprobante (`fb`, `nca`, `rc`, `fcea`, `fe`…). Sin él, todos.
- **Período:** la semana va de lunes a domingo. `--periodo` no se combina con `--desde` ni `--hasta`. Un período mal escrito es `INPUT_VALIDATION_ERROR` y no se abre la base.
- **Total:** uno por moneda, sin convertir a pesos. Las notas de crédito restan.
- **Lo que puede faltar:** números sin guardar entre los del período, o antes del primero y después del último, con el comando que los trae. Si son varios seguidos y ningún comando los trae juntos, en producción manda a [importarlos](#importar-comprobantes-de-arca) y dice de qué número a qué número (en la E, no). Es un aviso: el listado y el archivo salen igual (exit 0). Los comandos llevan `--testing` o `--produccion` si el entorno no es el de la config. En un período que no terminó, el final se avisa solo si ARCA ya informó un número mayor. Desde que termina, hace falta que `arcli ultimos` haya dicho el último después; pasados 10 días del final (hasta ahí se puede emitir con fecha del período), que lo haya dicho después de ese plazo, como en el [Libro IVA](#libro-iva-digital). Si está todo, el `--json` trae `completo: true`. Con `--cliente` se controla la numeración entera, porque de un número que no está no se sabe el receptor.
- **Exportar:** en pantalla van los totales y dónde quedó el archivo, sin la lista. Un período sin comprobantes escribe el archivo igual y lo dice. Se escribe entero o nada, con permiso solo para tu usuario; si la carpeta no existe, la crea. Si el archivo ya existe, `FILE_REPLACE_CONFIRMATION` (con la ruta en `detalles.ruta`), sin tocarlo.
- **Cliente:** un alias que no está guardado es `CLIENT_NOT_FOUND`. De uno del exterior entran también las `E` traídas de ARCA con su país y su ID impositivo o, sin ese, su nombre. Una que puede ser de otro no entra: por ejemplo, si hay dos clientes guardados con ese nombre.
- **Receptor:** en A, B y C, ARCA no informa el nombre: va el del [cliente guardado](clientes.md) con ese documento.
- **Recibidos:** con `--recibidos`, los que importaste con el [CSV de Recibidos](#importar-comprobantes-de-arca), con su emisor. Van aparte: sin el flag no aparecen, y nunca suman en lo emitido ni en el Libro IVA. No se controla la numeración: dice siempre que son los importados y hasta qué fecha llega el último. El total va en pesos, también el de los hechos en moneda extranjera, como los trae el archivo. `--pv` y `--cliente` filtran los emitidos: con `--recibidos` son `INPUT_VALIDATION_ERROR`. Uno que ARCLI no emite va con su código de ARCA en lugar del atajo, con el nombre debajo de la lista. Se importan en producción, así que en testing la lista sale vacía.
- El JSON y las columnas del CSV y del Excel están en [Entrada y salida](input-output.md#comprobantes-de-un-período-comprobantes).

## Exportar una lista

`--exportar <archivo>` guarda lo que muestra el comando en un Excel (`.xlsx`), un `.csv` o un `.json`, según cómo termina el nombre. Vale en `comprobantes`, `clientes`, `items`, `pendientes` y `resumen`, con sus filtros:

```bash
arcli clientes --exportar clientes.xlsx
arcli items remera --exportar remeras.csv
arcli pendientes --produccion --exportar pendientes.xlsx
arcli resumen --exportar resumen.json --reemplazar
```

- **Si el archivo ya existe** es `FILE_REPLACE_CONFIRMATION` y no se toca. `--reemplazar` lo pisa; sin `--exportar` es un error.
- **El archivo** se escribe entero o nada, con permiso solo para tu usuario, porque tiene datos de tus clientes. Si la lista está vacía se crea igual y lo dice.
- **Va con la lista:** en un subcomando (`clientes ver`, `items agregar`, `pendientes reintentar`…) es `INPUT_VALIDATION_ERROR`.
- Clientes e ítems no se pueden volver a importar desde el archivo. Para pasarlos a otro CUIT, `arcli emisores agregar --copiar-de`.
- Qué lleva cada uno: [Entrada y salida](input-output.md#el-archivo-de---exportar). En el asistente, la opción **Exportar** está donde se ve cada lista.

## Importar comprobantes de ARCA

`arcli comprobantes importar <archivo>` guarda en esta computadora los comprobantes de un CSV de Mis Comprobantes: el de emitidos, con lo que hiciste en la web de ARCA, o el de recibidos, con lo que te hicieron otros. Paso a paso: [Consultas](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca).

```bash
arcli comprobantes importar emitidos.csv
arcli comprobantes importar emitidos.csv --produccion
arcli comprobantes importar emitidos.csv --confirmar --json
arcli comprobantes importar recibidos.csv
```

| Flag                                  | Alias   | Descripción                                                                                                   |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| `--confirmar`                         | ninguno | Importar sin preguntar. Sin terminal o con `--json` hace falta: sin él, muestra lo que haría y no guarda nada |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales. Solo importa en producción: en testing es un error                                            |

- **Archivo:** el CSV de emitidos o el de recibidos, como lo baja ARCA. Cuál es sale de sus columnas, que se buscan por su nombre, y lo primero que muestra es eso. Un ZIP, un Excel u otro archivo es `INPUT_VALIDATION_ERROR`, con lo que hay que hacer.
- **Recibidos:** van a una base aparte (`recibidos.db`) y se ven con [`arcli comprobantes --recibidos`](#comprobantes-de-un-período). No consulta ARCA. Lo que sigue vale para los dos, salvo esto:
  - **De quién es:** el archivo trae el CUIT del receptor. Si algún comprobante dice otro CUIT, no importa nada (`INPUT_VALIDATION_ERROR`). Los que no traen un CUIT no frenan; si ninguno lo trae, avisa.
  - **Lo guardado:** dos son el mismo si coinciden el emisor, el tipo, el punto de venta y el número. No se compara el código de autorización: varios con el mismo se importan.
  - **Moneda extranjera:** se importan, con los pesos que trae el archivo; la moneda y la cotización quedan anotadas.
  - **Importes:** si no suman el total, por ejemplo en una B o C con el neto y el IVA en 0, queda solo el total.
  - **Tipos:** todos los de la [tabla de comprobantes de ARCA](https://www.arca.gob.ar/fe/documentos/TABLACOMPROBANTES.xls) y los que suma la del Libro IVA Digital, también los que ARCLI no emite (tiques, liquidaciones). Las notas de crédito de cualquier tipo restan. Si un tipo no estaba en una versión anterior, volvé a importar el archivo: se suma sin duplicar el resto.
  - **No se importan** los que abarcan varios números, los de un código que no está en esa tabla, porque no se sabe si suman o restan, y las filas que no se pudieron leer.
- **Lo guardado no cambia:** uno nuevo se guarda; en uno que ya estaba con ese CAE se llena solo lo que faltaba. Si estaba con otro total u otra fecha, no se usa nada de esa fila: queda como estaba y avisa. En moneda extranjera los importes no se comparan, porque el archivo los trae en pesos: si el CAE ya está con ese número, cuenta como que ya estaba.
- **No se importan**, y dice por qué: los de un número que ya tiene otro CAE, los de un CAE que ya está guardado en otro número, los de un código que el archivo repite en varios números (puede ser un CAEA, y ARCLI no los guarda), los de moneda extranjera que no estén guardados, los que abarcan varios números, los de un tipo que ARCLI no maneja y las filas que no se pudieron leer. Los demás se importan igual (exit 0). Cuando sirve, va el `arcli consultar` para pedirlo a ARCA.
- **De quién es:** si ningún CAE del archivo está guardado de tu CUIT, consulta uno en ARCA con tu certificado. Si ARCA lo tiene con otro CAE, o no lo tiene y es de un punto de venta que ARCA informa como tuyo, no importa nada y sale con error. Si no se puede comprobar, avisa: en la terminal decidís al confirmar, y en un script `--confirmar` lo importa igual.
- **Todos o ninguno:** se guardan juntos. Si algo falla al guardar, no queda ninguno.
- **Importes:** el neto, el IVA y los demás se guardan solo si suman el total. Si no, queda solo el total: por ejemplo, en una B o C que el archivo trae con el neto y el IVA en 0. De una E se guarda siempre solo el total.
- **Receptor:** un documento que no es un número no frena la fila: se guarda sin él.
- **Sin el detalle completo:** para el PDF hace falta el resto, que `arcli consultar` le pide a ARCA. ARCA puede no tenerlo. El [Libro IVA](#libro-iva-digital) usa los importes del archivo si cierran; si importás A o B que no cierran, avisa antes de confirmar que va a pedir su detalle. Cuando ARCA lo da, valen sus alícuotas y no las del archivo.
- **Los flags de `arcli comprobantes`** (`--periodo`, `--desde`, `--hasta`, `--pv`, `--cliente`, `--recibidos`, `--exportar`, `--reemplazar`) no van con `importar`: es `INPUT_VALIDATION_ERROR`.
- El JSON y los motivos están en [Entrada y salida](input-output.md#importar-comprobantes-de-arca-comprobantes-importar).

## Consultar el régimen FCE

`arcli fce obligado <cuit>` le pregunta a ARCA si un receptor está obligado a recibir Factura de Crédito Electrónica y desde qué monto. Con eso sabés si corresponde `fa/fb/fc` o `fcea/fceb/fcec`.

```bash
arcli fce obligado 30546689979
arcli fce obligado 30546689979 --fecha 15/10 --json
```

| Flag                                  | Alias   | Descripción                                                                                 |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `--fecha <fecha>`                     | `-f`    | Fecha de emisión a consultar; por defecto hoy. También `hoy`, `ayer`, `mañana`, `+N` o `-N` |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                              |

Usa el servicio `wsfecred`, que hay que autorizar aparte de `wsfe`. Ver [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web).

Si activás `arcli config establecer verificarFce true`, la misma consulta corre en cada factura con CUIT del receptor y deja un aviso si el comprobante no coincide con el régimen. Por ejemplo, una `fa` a un receptor obligado por encima del mínimo. El aviso no frena la emisión. Ver [Régimen FCE del receptor](validation-rules.md#régimen-fce-del-receptor).

El nombre anterior, `arcli fce-obligado`, sigue andando igual.

El JSON está en [Entrada y salida](input-output.md#régimen-fce-fce-obligado).

## Consultar el estado de las FCE

`arcli fce estado` muestra qué pasó en el Registro de FCE con las que emitiste: si el comprador las recibió, las aceptó o las rechazó, y hasta cuándo puede contestar. Con `--recibidas`, las que te hicieron a vos. Solo consulta: aceptar o rechazar se hace en la web de ARCA.

```bash
arcli fce estado
arcli fce estado --recibidas
arcli fce estado --desde 1/12/2026 --hasta 31/12/2026 --estado rechazado
arcli fce estado --cuit 30546689979 --json
```

| Flag                                  | Alias   | Descripción                                                                                                     |
| ------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `--recibidas`                         | ninguno | Las que te hicieron, en lugar de las que emitiste                                                               |
| `--desde <fecha>`                     | ninguno | Desde qué fecha de emisión; por defecto, hace 90 días. También `hoy`, `ayer`, `-N`, `mes-actual` o `mes-pasado` |
| `--hasta <fecha>`                     | ninguno | Último día, con `--desde`; por defecto, hoy                                                                     |
| `--estado <estado>`                   | ninguno | `pendiente` (de recepción), `recibido`, `aceptado`, `rechazado` o `informado` (al agente de depósito)           |
| `--cuit <cuit>`                       | ninguno | Las de ese comprador o, con `--recibidas`, las de ese vendedor                                                  |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                                  |

- Trae todas las del período, con sus notas de crédito y débito, y dice cuántas son.
- Las emitidas van de la más nueva a la más vieja. Las recibidas, primero las que hay que contestar, por vencimiento.
- "Recibido" es que ya está a disposición del comprador, que puede contestar. Si el plazo vence sin respuesta, ARCA la da por aceptada, y se ve como "Aceptado por vencerse el plazo".

Usa el servicio `wsfecred`, como [`fce obligado`](#consultar-el-régimen-fce). El JSON está en [Entrada y salida](input-output.md#estado-de-las-fce-fce-estado).

## Consultar el padrón

`arcli padron <cuit>` muestra lo que ARCA tiene de un CUIT: nombre o razón social, domicilio fiscal, condición frente al IVA, impuestos, categoría de monotributo (la letra, el tipo de actividad y desde qué mes rige) y actividad principal.

```bash
arcli padron 20201797064
arcli padron 20201797064 --json
```

| Flag                                  | Alias   | Descripción    |
| ------------------------------------- | ------- | -------------- |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales |

La condición IVA sale de los impuestos activos: monotributo es `responsable-monotributo`, IVA es `responsable-inscripto` e IVA exento es `sujeto-exento`. Con otros datos queda sin informar (`condicionIva: null`). Si el CUIT no está en el padrón, termina con el error `TAXPAYER_NOT_FOUND`. En testing el padrón tiene datos ficticios: `20201797064` devuelve datos completos y `20333333334` es un monotributista. El JSON está en [Entrada y salida](input-output.md#padrón-padron).

Usa el servicio `ws_sr_constancia_inscripcion`, que hay que autorizar aparte de `wsfe`. Ver [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web).

### IVA receptor desde el padrón

Al facturar con `--cuit` sin `--ir` (ni `ivaReceptor` en el JSON), ARCLI consulta el padrón y usa esa condición IVA, aunque la config tenga un `ivaReceptor` por defecto. También completa el nombre y el domicilio del receptor para el PDF, si no los pasaste. La vista previa lo marca: `IVA receptor   Responsable inscripto (padrón)`.

| Caso                                            | Resultado                                                   |
| ----------------------------------------------- | ----------------------------------------------------------- |
| `--ir`, `--ir-*` o `ivaReceptor` en el JSON     | Se usa ese valor; no se consulta el padrón                  |
| El padrón informa la condición                  | Se usa la del padrón                                        |
| El padrón no responde o no informa la condición | Se usa `ivaReceptor` de la config, con un aviso en `avisos` |
| Lo mismo, sin `ivaReceptor` en la config        | Error `INPUT_VALIDATION_ERROR`: indicala con `--ir`         |

Para no consultarlo: `arcli config establecer consultarPadron false`. El modo interactivo hace la misma consulta al cargar un CUIT y propone esa condición, marcada "(según el padrón)".

## Constatar un comprobante recibido

`arcli constatar` le pregunta a ARCA (servicio WSCDC) si un comprobante que te entregaron existe y coincide con lo que dice: emisor, tipo, número, fecha, importe y código de autorización. Sirve para cualquier comprobante, también los que ARCLI no emite, y se consulta con tu certificado: el del emisor no hace falta. Solo consulta; no emite ni modifica nada.

```bash
arcli constatar fa 3-1234 --emisor 30709965812 -f 10/11/2026 -m 12.100 --cae 76463926585341 --cuit 20111111112
arcli constatar fb 00003-00001234 --emisor 30709965812 -f 10/11 -m "1.500,50" --cae 76463926585341
arcli constatar --qr "https://www.arca.gob.ar/fe/qr/?p=eyJ2ZXIiOjEs…" --json
```

| Argumento o flag                      | Alias   | Descripción                                                                                                                                                                                                 |
| ------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<tipo>`                              | ninguno | Atajo (`fa`, `fb`, `nca`, `fcea`…) o código de ARCA (`1`, `6`, `51`…): también se constatan los que ARCLI no emite, como el tique factura A (81). `fa` es siempre el 1: la A sujeta a retención va con `51` |
| `<comprobante>`                       | ninguno | Punto de venta y número separados por un guion: `3-1234` o `00003-00001234`                                                                                                                                 |
| `--emisor <cuit>`                     | ninguno | CUIT de quien emitió el comprobante                                                                                                                                                                         |
| `--fecha <fecha>`                     | `-f`    | Fecha del comprobante; los mismos formatos que al emitir, también `hoy`, `ayer`, `mañana`, `+N` o `-N`                                                                                                      |
| `--monto <numero>`                    | `-m`    | Importe total, en formato argentino; acá vale `0`. ARCA lo da por bueno si difiere hasta $ 1 o un 0,01 %                                                                                                    |
| `--cae <codigo>`, `--caea <codigo>`   | ninguno | El código de autorización del comprobante, 14 dígitos: uno de los dos                                                                                                                                       |
| `--cuit`, `--cuil`, `--dni <numero>`  | ninguno | Documento del receptor. En clase A, A con leyenda (51 a 54) y FCE va siempre, y con `--cuit`; en B y C comunes, solo si el importe supera $ 10.000.000                                                      |
| `--qr <url>`                          | ninguno | La dirección que trae el QR del comprobante (`www.arca.gob.ar/fe/qr/` o `www.afip.gob.ar/fe/qr/`), en vez del tipo, el comprobante y los flags                                                              |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                                                                                                                              |

El punto de venta es el del comprobante que recibiste: no sale de la config. Con `--qr` no se pasa nada más; si el QR es de un consumidor final (documento 99 y número 0), se constata sin receptor. Si al QR le falta un dato que su tipo necesita (el CUIT del receptor en una A o una FCE, el documento en una B de más de $ 10.000.000), corta antes con `INPUT_VALIDATION_ERROR`: constatá con los datos. La ficha muestra el importe en la moneda del QR; con los datos, solo el número.

El resultado tiene su código de salida: `0` constatado, `2` no constatado (no existe o no coincide; el motivo de ARCA sale en las observaciones) y `1` un error. Lo que el comprobante necesita según su tipo (el receptor, una fecha desde 2013) se pide antes de consultar, también en tipos que ARCLI no emite, como la T; si ARCA igual rechaza un dato de la consulta (errores 1 a 10, observaciones 101 y 113 a 118), es `INPUT_VALIDATION_ERROR`, no un no constatado. Detalle campo por campo en [reglas de validación](validation-rules.md#constatación-constatar). Un error nunca es un "no constatado": si el certificado no está autorizado es `WSCDC_SERVICE_NOT_AUTHORIZED`, y si ARCA contesta con un error, `ARCA_VOUCHER_CHECK_ERROR`. Un CAEA que el emisor todavía no rindió sale constatado, con la observación `200` de aviso. El JSON está en [Entrada y salida](input-output.md#constatación-constatar).

Usa el servicio `wscdc`, que hay que autorizar aparte de `wsfe`. Ver [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web).

## Categorías del monotributo

`arcli monotributo` muestra las 11 categorías (A a K) con el tope de ingresos anuales y la cuota mensual de servicios y de ventas. La tabla ocupa el ancho de la terminal. Si el CUIT de la config es monotributista, su fila sale marcada con `❯` y, con color, resaltada de punta a punta; debajo de la tabla, `❯ tu categoría` lo explica junto con qué incluye la cuota, de dónde salió la tabla y los comandos para ver más.

```bash
arcli monotributo
arcli monotributo --categoria E
arcli monotributo --completa
arcli monotributo --actualizar
arcli monotributo --json
```

| Flag                                  | Alias   | Descripción                                                                                     |
| ------------------------------------- | ------- | ----------------------------------------------------------------------------------------------- |
| `--categoria <letra>`                 | ninguno | Una categoría completa: límites anuales, cuota mensual con su desglose y la categoría siguiente |
| `--completa`                          | ninguno | Todas las columnas, en tres bloques: límites anuales, desglose de la cuota mensual y total      |
| `--actualizar`                        | ninguno | Vuelve a leer la tabla en la página de ARCA y tu categoría en el padrón                         |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                  |

`--categoria` acepta una letra de la A a la K, en mayúscula o minúscula; otra cosa es `INPUT_VALIDATION_ERROR`. No se usa junto con `--completa`.

**De dónde sale la tabla.** ARCA no tiene un web service con las categorías: ARCLI lee la [página de categorías](https://www.afip.gob.ar/monotributo/categorias.asp), que es pública y no usa el certificado, y la guarda en la carpeta de config (`monotributo.json`) con la fecha de consulta y la de vigencia. La lee la primera vez que corrés el comando y después solo con `--actualizar` (o "Actualizar desde ARCA" en el modo interactivo). ARCLI trae además una tabla incluida, con los valores vigentes al publicarse la versión: se usa si no hay conexión, si la página cambió y no se puede leer, o si es más nueva que la guardada.

Antes de usar lo leído, ARCLI lo controla: 11 filas de la A a la K, topes que crecen y cuotas que son la suma de impuesto integrado, aporte jubilatorio (SIPA) y obra social. Si algo no da, descarta la lectura, avisa y sigue con la guardada o la incluida. Los avisos salen arriba de la tabla, en stderr:

| Situación                                               | Aviso                                                                                                                 |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Sin conexión, ARCA no respondió a tiempo o dio un error | "No se pudo consultar la tabla en ARCA (sin conexión). Se muestra la incluida en ARCLI x.y.z, vigente desde el …"     |
| La página cambió y no pasa el control                   | "La página de ARCA cambió y ARCLI no pudo leer la tabla. Se usa la guardada el …. Si sigue, avisanos en GitHub: …"    |
| Ya pasó el 1/2 o el 1/8 y la tabla rige desde antes     | "ARCA actualiza las categorías en febrero y agosto. La tabla guardada es del … y puede haber una nueva. Actualizala…" |

**Tu categoría.** Sale del padrón (`ws_sr_constancia_inscripcion`) con el CUIT y el certificado de la config, en el entorno activo. Se consulta una vez y se guarda junto con la tabla; se vuelve a leer después de cada corte de febrero y agosto (la recategorización es en enero y julio) o con `--actualizar`. Sin certificado, sin el servicio autorizado o si el CUIT no es monotributista, no se marca ninguna fila y el comando sigue igual. En testing el padrón tiene datos ficticios, así que tu CUIT real no aparece.

**Tu tope.** Con `monotributo.tope` en la config (ver [Configuración](configuration.md)), la tabla lo muestra debajo, junto a la fuente.

En una terminal angosta, cada categoría ocupa dos líneas: el tope arriba y las dos cuotas abajo. El JSON está en [Entrada y salida](input-output.md#categorías-del-monotributo-monotributo).

## Resumen del monotributo

`arcli resumen` muestra cuánto facturaste en los 12 meses que ARCA mira en la recategorización y, solo si comprobó que no falta ningún comprobante, cuánto te queda del tope de tu categoría. Es una función experimental: antes de decidir, compará el número con el del Portal Monotributo. Qué suma y qué 12 meses son: [Consultas](consultas.md#cuánto-te-queda-del-tope-del-monotributo).

```bash
arcli resumen
arcli resumen --anterior
arcli resumen --todo-importado --json
```

| Flag                                  | Alias   | Descripción                                                                                                                                                                                                                                                              |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--anterior`                          | ninguno | Los 12 meses que cerraron con el último semestre, enteros, en lugar de los que están en curso                                                                                                                                                                            |
| `--todo-importado`                    | ninguno | Afirma que ya está guardado todo lo que no emitiste con ARCLI en esta computadora (web de ARCA, otro programa, otra computadora, controlador fiscal) en el último año y en el período, sin que te lo pregunte. Lo que la importación dejó afuera no cuenta como guardado |
| `--exportar <archivo>`                | ninguno | Además de mostrarlo, escribirlo en un `.xlsx`, un `.csv` o un `.json` ([qué lleva](input-output.md#el-archivo-de---exportar))                                                                                                                                            |
| `--reemplazar`                        | ninguno | Pisar el archivo de `--exportar` si ya existe                                                                                                                                                                                                                            |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                                                                                                                                                                                           |

**Qué consulta.** Lee la base de esta computadora, sin escribirla, y le pide a ARCA la lista de puntos de venta de web service y la de exportación, el último número de cada comprobante C (factura, notas, recibo y FCE) y de cada E (factura y notas) en los suyos, y el de cada tipo y punto de venta guardado, también A y B. Si el certificado no está autorizado para `wsfex` y no hay ninguna E guardada, o todas son importadas, sigue sin la exportación. Tu categoría sale del padrón, y queda guardada para el [aviso al emitir](consultas.md#cuánto-te-queda-del-tope-del-monotributo); el tope, de la tabla de [`arcli monotributo`](#categorías-del-monotributo); con `monotributo.tope` en la [config](configuration.md), de ahí.

**Qué pregunta.** En una terminal, si tenés comprobantes que no emitiste con ARCLI en esta computadora (web de ARCA, otro programa, otra computadora, controlador fiscal) y, si decís que sí, si ya están todos guardados. No lo recuerda. Esc en cualquiera de las dos es no contestar: queda sin confirmar. Con `--json` o sin terminal no pregunta: sin `--todo-importado`, no está completo.

**Si no se pudo comprobar.** El total es parcial y no salen el tope, el porcentaje ni lo que queda. Cada cosa que falta va con su comando:

| Qué falta                                                  | Comando                                                                                                          |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Números que no están guardados                             | `arcli consultar`, `arcli ultimos` o `arcli comprobantes importar`                                               |
| ARCA no contestó una consulta                              | El que la repite, o `arcli parametros puntos-venta` si rechaza un punto de venta que lista (bloqueado o de baja) |
| Confirmar lo que no emitiste con ARCLI en esta computadora | `arcli comprobantes importar` o `arcli resumen --todo-importado`                                                 |
| Un comprobante guardado sin cotización o sin total         | `arcli consultar … --arca`                                                                                       |
| Es testing, donde ARCA no informa los puntos de venta      | `arcli resumen --produccion`                                                                                     |

Si faltan varios seguidos y ningún comando los trae juntos, en producción manda a [importarlos](#importar-comprobantes-de-arca) y dice de qué número a qué número tiene que traer el archivo de Mis Comprobantes. En la E sugiere `arcli consultar` o `arcli ultimos`: el archivo no sirve para las que están en moneda extranjera. Uno con fecha posterior a hoy no está en el total, pero sí en el porcentaje y en lo que queda.

**Estimación.** Con el tope y sin `--anterior`, dice cómo cerrarías el período al ritmo de los últimos 6 meses completos y en qué mes pasarías el tope. Con menos de 3 meses completos no estima y dice por qué; tampoco si tu categoría empezó dentro del período y no hay comprobantes de antes. Si ya lo pasaste, no estima el mes. Cómo hace la cuenta: [Consultas](consultas.md#cuánto-te-queda-del-tope-del-monotributo).

**Fechas.** Si sos monotributista, los avisos recuerdan cuándo vence la cuota y hasta cuándo podés recategorizarte, en los días previos. Se apagan con `monotributo.avisos` en la [config](configuration.md#monotributo). Detalle: [Consultas](consultas.md#fechas-del-monotributo).

**Contra un año antes.** Con el resumen completo, compara el total con el de las mismas fechas de un año antes y dice tu mejor cliente y cuántos son nuevos. Si a esas fechas les falta algo o no hay nada guardado, no compara y dice por qué, sin tocar el tope. Detalle: [Consultas](consultas.md#cuánto-te-queda-del-tope-del-monotributo).

Si en el padrón no figurás como monotributista, o no se pudo saber tu categoría, muestra el total sin tope y dice por qué. Sale con `0` esté completo o no: lo dice `completo` en el [JSON](input-output.md#resumen-del-monotributo-resumen). Sale con `1` si no se pudo hacer.

## Libro IVA Digital

`arcli libro-iva` arma los dos archivos de ventas del Libro IVA Digital de un mes desde los comprobantes guardados en esta computadora, sin ir a ARCA ni leer el certificado. Cómo se usa y cómo se suben al Portal IVA: [Consultas](consultas.md#libro-iva-digital).

```bash
arcli libro-iva
arcli libro-iva --periodo 11/2026
arcli libro-iva --periodo 2026-11 --carpeta ~/Documentos
arcli libro-iva --periodo 11/2026 --reemplazar
arcli libro-iva --testing --json
```

| Flag                                  | Alias   | Descripción                                                                                                   |
| ------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------- |
| `--periodo <mes>`                     | ninguno | El mes: `MM/AAAA`, `AAAA-MM`, `AAAAMM` o `mes-pasado`. Por defecto, el anterior al de hoy (hora de Argentina) |
| `--carpeta <ruta>`                    | ninguno | Dónde crear la carpeta del libro. Por defecto, la actual                                                      |
| `--reemplazar`                        | ninguno | Vuelve a escribir los archivos si la carpeta del libro ya los tiene                                           |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                                |

- **Qué escribe:** `libro-iva-<CUIT>-<AAAAMM>/` (con `-testing` en testing) con `LIBRO_IVA_DIGITAL_VENTAS_CBTE.txt` (266 caracteres por línea) y `LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS.txt` (62), en Latin-1, con CRLF, los importes en centavos y en la moneda de cada comprobante, como pide el [diseño de registro](https://www.arca.gob.ar/iva/documentos/libro-iva-digital-diseno-registros.pdf). Los archivos quedan con permisos solo para tu usuario (`0600`).
- **Qué entra:** los comprobantes vigentes con fecha del mes, de A y B (facturas, notas, recibos y FCE) y de la E con sus notas. Las notas de crédito van en positivo: el tipo dice que es nota. Un receptor sin nombre guardado (lo traído de ARCA en A y B no lo trae) lo toma de tus [clientes](clientes.md) por su documento.
- **El período:** un mes que todavía no terminó en la Argentina, o uno mal escrito, es `INPUT_VALIDATION_ERROR`, y no se abre la base.
- **Si falta algo** (un número, el anterior o el siguiente del mes, el detalle completo de uno, o uno que no se puede escribir), no escribe nada y sale con `VAT_BOOK_INCOMPLETE` (exit 1): todo lo que falta junto, con el comando que lo completa. Si faltan varios números seguidos y ningún comando los trae juntos, en producción manda a [importarlos](#importar-comprobantes-de-arca) y dice de qué número a qué número (en la E, no). Los comandos llevan `--testing` o `--produccion` si el libro es de otro entorno que el de la config. Para confirmar que no hubo más comprobantes después del último guardado, `arcli ultimos` sirve corrido después de que pasa el plazo para fechar en ese mes (10 días después del último día).
- **Lo importado de ARCA:** una A o B importada sin el detalle completo entra si sus importes cierran al centavo: las alícuotas suman el neto y el IVA, y neto, IVA, exento, no gravado y tributos suman el total. Un aviso dice cuántas son. Si no cierra, si el total es 0 o si es una E, falta el detalle. Cuando todo lo leído de un tipo y punto de venta (lo del mes y el anterior al mes) es importado, no hay ninguno guardado después del mes y ARCA nunca informó su último número, o informó 0, el final sin confirmar es un aviso y no frena: compará con Mis Comprobantes, porque los que no se importaron (como los que están en moneda extranjera) no están en el libro. Con uno guardado después, un número faltante en el medio o el anterior al primero sin guardar, frena. Si todo es importado, el texto de un borde sin confirmar manda a importar un archivo con los días o los números que faltan, salvo que ARCA ya haya informado el último número y no haya ninguno guardado después: ahí se confirma con `arcli ultimos`. En `detalles.bordes`, `comando` sigue siendo `arcli consultar` o `arcli ultimos`.
- **La E:** WSFEX deja fechar hasta 5 días antes o después del envío, así que las fechas pueden bajar con el número. Por eso ARCLI sigue los números guardados seguidos hacia atrás desde el primero del mes y hacia adelante desde el último, hasta uno con fecha a más de 10 días del mes (o el número 1); si en esa cadena falta uno, pide ese. Hacia adelante también alcanza con que `arcli ultimos`, corrido después de ese plazo, diga como último justo el último guardado de la cadena; si dice uno mayor, pide traer los que faltan, y si dice uno menor (la homologación de testing se reinició), pide volver a correr `arcli ultimos`. Un número guardado de antes de un reinicio de la homologación no cierra la cadena. Si hay demasiados comprobantes seguidos cerca del mes para revisarlos, esa serie sale en `detalles.sinRevisar` y hay que revisarla en el Portal. Un mes sin comprobantes de la E se revisa igual de los dos lados. Una E de otro mes con un número del medio no es un hueco: el libro sale con un aviso que dice qué número tiene qué fecha. En las demás, un número de otro mes no tapa un hueco (pasa en testing, cuando la homologación se reinicia).
- **Ya existe:** con los archivos ya escritos en esa carpeta y sin `--reemplazar`, `VAT_BOOK_REPLACE_CONFIRMATION` (con la carpeta en `detalles.ruta`), sin tocarlos. Los dos archivos se escriben como un juego: si uno no se puede escribir (por ejemplo, abierto en otro programa), quedan los dos como estaban. Si además el anterior no se puede devolver a su lugar, queda una copia `LIBRO_IVA_DIGITAL_VENTAS_….txt.anterior-<letras>` en la misma carpeta, y el error dice dónde (en `detalles.ruta`) y cómo recuperarlo. Si después de escribir no se puede borrar una copia así, el libro queda escrito y un aviso dice cuál sobra.
- **Monotributo:** con `emisor.condicionIva` de monotributo, o sin configurar y con solo comprobantes C en el mes, `VAT_BOOK_NOT_APPLICABLE` (los monotributistas no presentan el Libro IVA, RG 4597). Con `sujeto-exento`, también: el libro de los exentos todavía no está.
- **Sin movimiento:** un mes sin comprobantes sale bien (exit 0), sin escribir archivos y con el aviso de informarlo como "Sin movimiento" en el Portal (cuenta solo lo emitido o consultado con ARCLI). Si un inscripto tiene solo comprobantes C en el mes, también sale sin archivos, pero el aviso dice que las C no van en el libro, no que no hubo movimiento.
- **Lo que revisó:** la salida dice siempre qué tipos y puntos de venta revisó; lo emitido con otros no lo ve.
- El JSON está en [Entrada y salida](input-output.md#libro-iva-digital-libro-iva).

## Cierre de mes

`arcli cierre` junta en una carpeta lo de un mes (la lista, los PDF y, si te corresponde, el Libro IVA) y dice qué falta. Le pregunta a ARCA por la numeración y por lo que no esté completo en esta computadora. No emite ni manda nada. Cómo se usa: [Consultas](consultas.md#cierre-de-mes).

```bash
arcli cierre
arcli cierre --periodo 11/2026 --carpeta ~/Documentos
arcli cierre --email contador@ejemplo.com
arcli cierre --periodo 11/2026 --reemplazar
arcli cierre --todo-importado --json
```

| Flag                                  | Alias   | Descripción                                                                                                                                                                       |
| ------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--periodo <mes>`                     | ninguno | El mes: `MM/AAAA`, `AAAA-MM`, `AAAAMM` o `mes-pasado`. Por defecto, el anterior al de hoy (hora de Argentina)                                                                     |
| `--carpeta <ruta>`                    | ninguno | Dónde crear la carpeta del cierre. Por defecto, la actual                                                                                                                         |
| `--email <emails>`                    | ninguno | Abre un borrador con los archivos, sin mandarlo. Varias direcciones, separadas por coma. Solo en una terminal, sin `--json`                                                       |
| `--reemplazar`                        | ninguno | Vuelve a escribir lo que ya está en la carpeta del cierre                                                                                                                         |
| `--todo-importado`                    | ninguno | Afirma que ya está guardado todo lo del mes que no emitiste con ARCLI en esta computadora (web de ARCA, otro programa, otra computadora, controlador fiscal), sin que se pregunte |
| `--json`, `--testing`, `--produccion` | ninguno | Flags globales                                                                                                                                                                    |

- **Qué deja:** `cierre-<CUIT>-<AAAAMM>/` (con `-testing` en testing) con la lista en CSV (la de `arcli comprobantes --exportar`), los PDF en `pdf/` y el Libro IVA en su carpeta, la misma que arma `arcli libro-iva`.
- **Numeración:** le pregunta a ARCA el último número de cada tipo que podés emitir y punto de venta, como `arcli resumen`, y lo compara con lo guardado. Un tipo que nunca pasó por esta computadora también aparece. En testing ARCA no informa los puntos de venta: mira los que ya usaste.
- **Lo que no emitiste con ARCLI:** en una terminal lo pregunta, como [`arcli resumen`](#resumen-del-monotributo), por los días del mes. Sin una respuesta o sin `--todo-importado`, queda como faltante. En testing no se pregunta.
- **PDF:** si ya hay uno en tu [carpeta de PDF](pdf.md), se copia el último que se generó; si no, se genera ahí, como con `arcli pdf generar`, y se copia. Lo que le falte a uno recién hecho sale en los avisos, con cómo rehacerlo. El de un comprobante importado que ARCA no da por web service se baja de su web: es un aviso, no un faltante.
- **Libro IVA:** solo si te corresponde, y nunca incompleto. Antes del día 11 del mes siguiente todavía se puede emitir con fecha del mes, así que puede quedar para después: lo dice, con la fecha.
- **Si falta algo,** arma lo demás, lo dice arriba de todo con el comando para resolverlo y sale con `0`, como `resumen`: mirá `completo` en el [JSON](input-output.md#cierre-de-mes-cierre). Sale con `1` si no se pudo hacer.
- **Si no se puede escribir la lista o el Libro IVA** (en Windows, por ejemplo, con la lista abierta en Excel), queda como faltante y sigue con lo demás.
- **Repetirlo:** no reescribe lo que está igual y completa lo que falta. Una lista o un Libro IVA que dicen otra cosa quedan como están, y te lo dice, salvo con `--reemplazar`.
- **`--email`:** lleva solo lo que está al día. Si los archivos pesan más de 15 MB, abre el borrador sin adjuntos y te dice dónde están. En qué programas los adjunta solo: [Email](email.md).

## Autocompletado

Completa con Tab comandos, flags y valores en bash, zsh y fish: atajos (`arcli ultimos nc<Tab>`, también `fe`, `nde` y `nce`), flags (`arcli fc --ir-<Tab>`), valores de `--iva-receptor`, `--concepto`, `--alicuota`, `--moneda`, `--transferencia` y `--ac` (solo los comprobantes que esa nota puede asociar: en `nce` y `nde`, `fe`, `nde` y `nce`), claves de config y sus valores (`arcli config establecer entorno <Tab>`), tablas de `parametros` y letras de las familias. Donde va una ruta (`--cargar`), completa archivos.

```bash
arcli completado instalar        # con el shell de $SHELL; o: arcli completado instalar zsh
arcli completado                 # ¿está instalado?
arcli completado desinstalar
```

`arcli completado instalar` agrega al archivo de inicio del shell una línea marcada con un comentario `# arcli` y `desinstalar` saca solo eso:

| Shell | Archivo                                                                                                                                             |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| zsh   | `~/.zshrc` (o `$ZDOTDIR/.zshrc`)                                                                                                                    |
| bash  | `~/.bashrc`; en macOS, el primero que exista de `~/.bash_profile`, `~/.bash_login` y `~/.profile`                                                   |
| fish  | `~/.config/fish/completions/arcli.fish`, o `$XDG_CONFIG_HOME/fish/completions/arcli.fish` si está definida (archivo propio; `desinstalar` lo borra) |

Pedir el comando ya es la confirmación: no vuelve a preguntar. Con `--json` devuelve `{ "cambio", "instalado", "ruta", "shell" }`. Si no se puede saber el shell, da `INPUT_VALIDATION_ERROR` y hay que indicarlo. No necesita la config: con la config rota instala igual (y, sin `--json`, sale en texto). Un programa no puede cambiar la terminal que ya está abierta: después de instalar, abrí una nueva.

`arcli completado <bash|zsh|fish>` solo imprime el script, para instalarlo a mano. Cada Tab le pregunta a la versión instalada qué sigue, así que después de actualizar ARCLI no hay que reinstalar nada. En el modo interactivo está en Configuración → Autocompletado.

## Acceso directo

Crea un ícono que abre ARCLI en su modo interactivo con doble clic, sin escribir comandos:

```bash
arcli acceso-directo                # en el escritorio
arcli acceso-directo ~/Documentos   # en otra carpeta, que tiene que existir
```

| Sistema | Qué crea        | Dónde quedan el lanzador y el ícono              |
| ------- | --------------- | ------------------------------------------------ |
| macOS   | `ARCLI.app`     | Dentro de la `.app`                              |
| Windows | `ARCLI.lnk`     | En `acceso-directo/`, junto al archivo de config |
| Linux   | `ARCLI.desktop` | En `acceso-directo/`, junto al archivo de config |

Abre una terminal con ARCLI. Si termina con un error, la ventana espera un Enter para que se pueda leer. Con `--json` devuelve `{ "reemplazado", "ruta", "usaArcliInstalado" }`.

- **Creado desde el código fuente** (`bun run dev acceso-directo`): abre el `arcli` instalado en lugar del `.ts` del repo, que Node no puede correr sin el cargador de `bun run dev`. Lo avisa al crearlo y en `usaArcliInstalado`. Si no hay un `arcli` instalado, el ícono avisa que falta instalarlo.

- **Repetirlo:** actualiza el acceso directo de esa carpeta. En macOS y Linux, si ya hay un archivo con ese nombre que no creó ARCLI, da `INPUT_VALIDATION_ERROR` y no lo toca.
- **Si cambiás Node o ARCLI de lugar:** el acceso directo guarda sus rutas al crearse. Si ya no están, prueba con el `arcli` del `PATH`; si tampoco anda, volvé a correr el comando.
- **Quitarlo:** borrá el ícono como cualquier archivo.
- En el modo interactivo está en Configuración → Acceso directo en el escritorio.

## Conexión con IA

`arcli mcp` conecta ARCLI con Claude u otro programa de IA de esta computadora. No se usa a mano: lo abre ese programa y le habla con [MCP](https://modelcontextprotocol.io) por la entrada y la salida (`stdio`). Cómo conectarlo y qué datos salen: [Conectar ARCLI con Claude](conectar-con-ia.md).

```bash
claude mcp add --scope user arcli -- arcli mcp
```

No tiene flags. Cada herramienta corre un comando de ARCLI con `--json`.

Las que consultan contestan directo:

| Herramienta                 | Comando                        | Datos, además de `entorno`                                                                                                                                                                                        |
| --------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resumen`                   | `arcli resumen`                | `anterior`                                                                                                                                                                                                        |
| `comprobantes`              | `arcli comprobantes`           | `cliente`, `conDatosDeClientes`, `desde`, `hasta`, `periodo`, `puntoVenta`, `recibidos`, `soloTotales`, `tipo`                                                                                                    |
| `consultar_comprobante`     | `arcli consultar`              | `tipo`, `numero`, `puntoVenta`. Lo que trae de ARCA queda guardado, como con el comando                                                                                                                           |
| `consultar_cuit`            | `arcli padron`                 | `cuit`                                                                                                                                                                                                            |
| `categorias_monotributo`    | `arcli monotributo`            | ninguno                                                                                                                                                                                                           |
| `estado_arca`               | `arcli estado`                 | ninguno                                                                                                                                                                                                           |
| `items`                     | `arcli items`                  | `texto`, opcional: busca en la descripción, el alias y el código                                                                                                                                                  |
| `pendientes`                | `arcli pendientes`             | `conDatosDeClientes`                                                                                                                                                                                              |
| `programadas`               | `arcli programadas`            | `conDatosDeClientes`. Las del CUIT y el entorno del pedido                                                                                                                                                        |
| `previsualizar_comprobante` | `arcli <tipo> --previsualizar` | `tipo` (A, B o C: factura, nota o recibo) y `comprobante`, con las claves de [`--cargar`](input-output.md) de A, B y C, `items` incluida, con ítems escritos o [guardados](items.md#facturar-con-ítems-guardados) |

`previsualizar_comprobante` suma `datos`, una lista de `{dato, valor}` con lo mismo que ve la persona al confirmar.

Las que emiten o guardan se confirman según `mcp.confirmacion`, que la persona cambia con `arcli config establecer` y ninguna herramienta puede tocar:

| Valor                   | Qué contesta la herramienta la primera vez                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `dialogo` (por defecto) | Pregunta en un cuadro o en una ventana, como se explica abajo, y contesta con lo que pasó                                                                                            |
| `chat`                  | No hace nada: `motivo: "espera-confirmacion"`, los datos y `codigoConfirmacion`. Con el sí de la persona en un mensaje nuevo, se repite el mismo pedido con ese `codigoConfirmacion` |
| `comando`               | No hace nada: `motivo: "por-comando"`, los datos y `comando`, que hace lo que se mostró. Lo corre la persona                                                                         |

Con `chat` y con `comando`, la respuesta trae `mensaje` (qué hacer), `pregunta`, `resumen` (los renglones cortos del cuadro), `datos` (lista de `{dato, valor}`, con `antes` si había otro valor), `avisos`, `notas` y `comando`, además de `emitido: "no"`, `programada: "no"`, `cancelada: "no"` o `guardado: false`. En `reintentar_pendiente`, `emitido` puede ser `"no-se-sabe"`, si no es seguro que el pendiente no haya salido antes: también ahí se sigue `mensaje`. Con más de un CUIT, el primer dato es `Emisor`. Los números de cuenta van tapados.

El `codigoConfirmacion` sirve una vez, por 10 minutos y para ese pedido: antes de hacerlo se vuelve a mirar y, si los datos no son los mismos, contesta `motivo: "cambio"`. Uno usado, vencido o inventado es `INPUT_VALIDATION_ERROR`, y con `dialogo` y con `comando`, cualquiera: no se hace nada, y hay que pedirlo de nuevo sin él. Lo demás de esta sección describe `dialogo`.

Las que emiten le muestran antes a la persona el comprobante, en un cuadro del programa de IA, y emiten solo si lo acepta, en testing y en producción. Si el programa no muestra cuadros, ARCLI abre [su propia ventana](conectar-con-ia.md#si-tu-programa-de-ia-no-muestra-el-cuadro), que se contesta igual. En Claude Code se acepta o se rechaza; en los demás programas hay que marcar además el sí, porque algunos aceptan solos un cuadro sin nada para marcar. Sus tres primeros renglones alcanzan para decidir (algunos programas muestran solo esos):

| Herramienta            | Comando                                     | Datos                                                                                                                                                                               |
| ---------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `emitir_comprobante`   | `arcli <tipo> --emitir`                     | `entorno`, `tipo` y `comprobante`, los de `previsualizar_comprobante`. De a uno: sin lotes. Con `programar` y `repetir`, lo deja [programado](#comprobantes-programados) y no emite |
| `reintentar_pendiente` | `arcli pendientes reintentar <id> --emitir` | `entorno` e `id`, el de `pendientes` o sus 8 primeros caracteres. De a uno                                                                                                          |
| `editar_programada`    | `arcli programadas editar <id> --emitir`    | `entorno`, `id` y solo lo que cambia. No emite: cambia uno [programado](#cambiar-uno-programado)                                                                                    |

La respuesta dice `emitido`:

- **`si`:** con `cae`, `caeVencimiento`, `numero`, `estado`, `solicitud`, `avisos` y, si se hizo, `pdf` (`guardado` o `no se pudo hacer`, sin la ruta).
- **`no`:** ARCA lo rechazó (`estado: "rechazado"`, con `observaciones` y `errores`), hubo un error antes de mandarlo, ya hay una venta igual emitida (`codigo: "EMISSION_UNCERTAIN"`) o la persona no lo confirmó: ahí trae `motivo` y `comando`, como las que guardan. El `comando` va sin `--emitir`: en la terminal muestra la vista previa y pregunta, salvo que la config tenga `emitir true`: ahí emite sin preguntar, y el `mensaje` lo avisa. Con `motivo: "cambio"` (la fecha, la cotización, el cliente, un ítem guardado o la config, o ya se emitió uno igual) no va `comando`: hay que pedirlo de nuevo.
- **`no-se-sabe`:** se mandó y ARCA no contestó, o ya había una venta igual sin confirmar. No se vuelve a emitir: se sigue con `reintentar_pendiente` y el id de `pendiente`, si viene. `comando` es lo mismo para la terminal.

`reintentar_pendiente` consulta primero en ARCA, sin mandar nada, y según el [`motivo`](input-output.md#comprobantes-pendientes-pendientes):

| Qué pasa                             | Qué hace                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ya estaba emitido                    | `emitido: "si"` con su `cae`. No pregunta                                                                                                                                               |
| `falta-emitir`                       | El cuadro con el comprobante                                                                                                                                                            |
| `fecha`                              | El cuadro con la fecha que tenía y la de hoy. Si hoy no sirve, no pregunta                                                                                                              |
| `dudoso`                             | El cuadro con el pendiente y el ya emitido: se emite, con otro número, solo si la persona acepta que es otra venta. Si no, `comando` lo descarta. En otra moneda o una FCE, no pregunta |
| `sin-confirmar` o `arca-no-contesta` | `emitido: "no-se-sabe"`: se puede pedir de nuevo en unos minutos                                                                                                                        |
| Los demás                            | El `mensaje` de ARCLI y el `comando`. No pregunta                                                                                                                                       |

Un dudoso con la fecha vencida se termina en la terminal, con el `comando`. No recibe `--fecha` ni `--es-otra-venta`: los contesta la persona en el cuadro. Las respuestas llevan `pendiente` (el id), `mensaje` y, si no se emitió, `motivo` y `comando`. `emitido` es `no` solo si nunca se mandó, si ARCA lo rechazó o si su número lo ocupó otro: uno que se mandó hace poco todavía puede llegar, y es `no-se-sabe`.

**Programar.** `emitir_comprobante` con `programar` (el día, como en [`--programar`](#comprobantes-programados)) corre `arcli <tipo> --programar <fecha> --emitir`: no emite nada. Con `repetir: "mensual"`, además, se repite [todos los meses](#todos-los-meses). Los tres primeros renglones del cuadro dicen el importe con su moneda, a quién, qué día sale, si se repite y si sale solo; si ya hay una venta igual programada, la pregunta empieza por eso. Abajo va el detalle, con las fechas, el período y el vencimiento de los tres que siguen. Donde hay casilla, es **Sí, programarla**, **Sí, programarla todos los meses** o, si ya hay una igual, **Sí, es otra venta**.

La respuesta nunca dice que se emitió: `emitido` es `"no"`, y `programada`:

- **`si`:** quedó, con `id`, `programadaPara`, `repetir`, `proximas`, `total`, `preciosDelDia`, `avisos` y `salenSolas`. Si `salenSolas` es `false`, `comando` es `arcli programadas activar`, para que lo corra la persona. Los programados no son un error ni hay que emitirlos.
- **`no`:** hubo un error o la persona no lo confirmó, con `motivo` y `comando`. Con una venta igual sin confirmar tampoco se programa: `emitido` es `"no-se-sabe"` por esa, y se sigue con `reintentar_pendiente`.
- **`no-se-sabe`:** el comando se cortó antes de contestar. No se emitió; se mira en `programadas` antes de pedirlo de nuevo.

`editar_programada` (`arcli programadas editar <id>`, como en [Cambiar uno programado](#cambiar-uno-programado)) recibe `entorno`, `id` y solo lo que cambia: `comprobante` (las claves de `emitir_comprobante`, sin `dia` ni `fechaComprobante`; `numeroDocumento` va con `tipoDocumento`), `programar` y `repetir` (`mensual`, o `no` para que salga una sola vez). No emite nada. Los tres primeros renglones del cuadro dicen qué cambia (antes y ahora), a quién, el total y el día en que sale; si se repite, que vale para los que siguen. La casilla dice **Sí, cambiarla** (o **cambiarlo**). Contesta `cambiada: "si"`, con `id`, `programadaPara`, `repetir`, `total`, `moneda` y `avisos`; sin el sí, `cambiada: "no"`, con `motivo` y, si no cambió nada más, `comando`. Si el cambio deja una venta igual a otra programada o ya emitida con esa fecha, el cuadro pregunta si es otra venta y la casilla dice **Sí, es otra venta**. Si nada cambia, `guardado: false` sin preguntar. Si cambia a quién va y se manda por email, tampoco pregunta: `guardado: false` con el `comando`, porque el email podría llegarle al anterior. Lo que no se puede sacar al cambiarlo (`importeExento` o `importeNoGravado` en 0, `mismaMoneda: false`, listas vacías, `numeroDocumento` con consumidor final) es un error. Si la modificaron mientras se mostraba, no se guarda (`motivo: "cambio"`). Las FCE y las E se cambian en la terminal: contesta el `comando`. No cambia el email al que se manda, ni en el cuadro aparecen las direcciones.

`cancelar_programada` (`arcli programadas cancelar <id>`) recibe `entorno` e `id`, muestra cuál es y, con el sí, contesta `cancelada: "si"`. Si se repite, no sale ninguno más. Sin el sí es `cancelada: "no"`, con `motivo` y `comando`.

Ninguna herramienta corre `arcli programadas correr`, `activar` ni `desactivar`.

Las que guardan le muestran antes a la persona, en ese cuadro o ventana, qué cambia, y guardan solo si lo acepta:

| Herramienta             | Comando                            | Datos                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `importar_comprobantes` | `arcli comprobantes importar`      | `archivo`: la ruta completa del CSV. Siempre en producción                                                                                                                                                             |
| `agregar_cliente`       | `arcli clientes agregar`           | `entorno`, `cuit`, `cuil` o `dni`, `nombre`, `nombreFantasia`, `alias`, `condicionIva`, `domicilio`, `telefono`, `emails`, `contacto`, `notas` y, del exterior, `paisDestino`, `cuitPais` e `idImpositivo`. Sin padrón |
| `editar_cliente`        | `arcli clientes editar`            | `cliente`, `entorno`, los mismos datos sin los del exterior, y `vaciar`                                                                                                                                                |
| `agregar_item`          | `arcli items agregar`              | `descripcion`, `precio`, `alias`, `unidad`, `moneda` y `codigo`                                                                                                                                                        |
| `editar_item`           | `arcli items editar`               | `item`, los mismos datos y `vaciar` (`alias`, `codigo`)                                                                                                                                                                |
| `cambiar_precios`       | `arcli items aumentar` o `reducir` | `sentido` (`aumentar` o `reducir`), `porcentaje`, `items` o `moneda`, y `redondear`. Sin `items`, los que están en pesos                                                                                               |
| `cambiar_configuracion` | `arcli config establecer`          | `clave` y `valor`                                                                                                                                                                                                      |

- **Claves que se pueden cambiar:** `alicuota`, `asistente.comandoEquivalente`, `asistente.ofrecerGuardarCliente`, `concepto`, `condicionVenta`, `emisor.condicionIva`, `emisor.domicilio`, `emisor.facturaA`, `emisor.iibb`, `emisor.inicioActividades`, `emisor.razonSocial`, `exportacion.actividad`, `filasPorLista`, `ivaReceptor`, `moneda`, `monotributo.tope`, `pdf` y `puntoVenta`. Ninguna otra, tampoco `mcp.confirmacion`.
- **Si no se guardó**, la respuesta trae `guardado: false`, `mensaje`, `comando` (para que la persona lo corra en su terminal; en Windows, en PowerShell) y `motivo`: `rechazado` (dijo que no, o cerró la ventana de ARCLI), `cancelado` (cerró el cuadro del programa, venció el tiempo o se cortó el pedido), `sin-cuadro` (el programa no lo muestra y tampoco se pudo abrir la ventana), `fallo` (con la revisión 2026-07-28 del protocolo el programa corta el pedido y no llega respuesta) o `cambio` (el archivo, el cliente, el ítem o la config cambiaron mientras se confirmaba; sin `comando`).
- **Los precios** se guardan todos o ninguno, y tienen que ser los que mostró el cuadro: si uno cambia justo antes de guardar, sale `ITEM_CHANGED`.
- **Los clientes y los ítems** no se eliminan desde la IA.
- **Los avisos de un archivo de recibidos** nombran a otros: van en el cuadro, y en la respuesta va solo cuántos son (`avisosSinMostrar`).

En todas:

- **`entorno` es obligatorio** (`testing` o `produccion`) y vuelve en cada respuesta, salvo en `importar_comprobantes`, que es siempre producción, y en `cambiar_configuracion`, que vale para los dos.
- **`emisor`**, opcional y solo si tenés más de un CUIT al abrirse: el alias o el CUIT propio con el que trabaja ese pedido, como [`--emisor`](configuration.md#varios-cuit). No es el del cliente ni cambia cuál está en uso. Sin él va el que estaba en uso al abrirse. Uno que no está configurado es `INPUT_VALIDATION_ERROR`, con los que hay. La herramienta `emisores` (`arcli emisores`) los lista: `alias`, `cuit`, `razonSocial` y `enUso`, el que va sin `emisor`. Con un solo CUIT no están ni el campo ni la herramienta. Usar otro por defecto, agregarlo o eliminarlo se hace en la terminal. Al emitir o programar, y en `pendientes`, `programadas` y `reintentar_pendiente`, la respuesta dice con cuál en `emisor`: un pendiente se sigue con el mismo.
- **La respuesta** es el JSON del comando, solo con los campos que cada herramienta muestra. `comprobantes`, `pendientes` y `programadas` no dicen de quién es cada uno, salvo con `conDatosDeClientes: true`. `resumen` trae cuánto le facturaste a tu mejor cliente, sin decir quién es.
- **`previsualizar_comprobante`** suma `comando`: el mismo comprobante para la terminal, sin `--emitir`. Lo corre la persona.
- **Un error** trae `codigo`, `error` y `sugerencia`, como en [`--json`](input-output.md#formato-de-errores), sin rutas de archivos ni números de cuenta.
- **`comprobante` no acepta** `emitir`, `pdf`, `guardarCliente`, `anulacion` ni los datos de la cuenta bancaria. Por eso no están la FCE ni sus notas; la Factura E tampoco.
- **`resumen` no acepta `--todo-importado`:** eso lo afirma la persona, en su terminal.
- Los pedidos se contestan de a uno. Cancelar uno, o cerrar el programa, corta el comando en curso. Si ya se mandó un comprobante a ARCA, espera la respuesta y lo guarda; en Windows se corta igual y queda entre los [pendientes](#comprobantes-pendientes).

## Clientes

Una agenda de clientes en esta computadora (`datos/<CUIT>/clientes.db`, una para los dos entornos). No consulta ARCA, salvo el padrón al agregar. Usan el CUIT de la config; sin CUIT, `CONFIGURATION_ERROR`. Guía: [Clientes](clientes.md).

| Comando                                                      | Descripción                                                                                                                            |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `arcli clientes [texto]`                                     | La lista: primero los usados, después por razón social. El texto filtra por razón social, nombre de fantasía, alias, documento o email |
| `arcli clientes [texto] --exportar <archivo> [--reemplazar]` | La lista, en un `.xlsx`, un `.csv` o un `.json` ([Exportar](#exportar-una-lista))                                                      |
| `arcli clientes ver <cliente> [--testing\|--produccion]`     | La ficha y sus últimos 5 comprobantes guardados en esta computadora, del entorno, buscando por su documento                            |
| `arcli clientes agregar [flags]`                             | Guarda un cliente y muestra la ficha. Hace falta la razón social o el documento                                                        |
| `arcli clientes editar <cliente> [flags] [--sin-<dato>]`     | Cambia solo lo que se pasa                                                                                                             |
| `arcli clientes eliminar <cliente> [--confirmar]`            | Pregunta y, si se confirma, vacía sus datos y deja de aparecer. Lo emitido no cambia                                                   |

`<cliente>` es su alias, su documento (con o sin guiones) o su id. Si no está, `CLIENT_NOT_FOUND`, con hasta 3 parecidos en la sugerencia.

Flags de `agregar` y `editar`:

| Flag                                                                                                                                                                                      | Descripción                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `--cuit`, `--cuil` o `--dni <numero>`                                                                                                                                                     | El documento, con o sin guiones. Uno solo                                                               |
| `--nombre <texto>`                                                                                                                                                                        | La razón social, o nombre y apellido                                                                    |
| `--nombre-fantasia <texto>`                                                                                                                                                               | El nombre de fantasía                                                                                   |
| `--alias <texto>`                                                                                                                                                                         | Un nombre corto para encontrarlo; no puede ser solo números. No es el alias del CBU de la FCE           |
| `--iva-receptor`, `--ir <tipo>` y `--ir-*`                                                                                                                                                | La condición de IVA, con los valores de facturar                                                        |
| `--domicilio <texto>`                                                                                                                                                                     | El domicilio                                                                                            |
| `--email <direccion>`                                                                                                                                                                     | Un email; se repite para varios. En `editar`, reemplaza la lista                                        |
| `--telefono <texto>`                                                                                                                                                                      | El teléfono                                                                                             |
| `--contacto <texto>`                                                                                                                                                                      | La persona de contacto                                                                                  |
| `--notas <texto>`                                                                                                                                                                         | Notas propias                                                                                           |
| `--pais-destino <pais>`                                                                                                                                                                   | Un cliente del exterior: el código de ARCA del país (`212`) o su nombre (con nombre consulta ARCA)      |
| `--cuit-pais <numero>`                                                                                                                                                                    | Un cliente del exterior: el CUIT del país                                                               |
| `--id-impositivo <texto>`                                                                                                                                                                 | Un cliente del exterior: su ID impositivo                                                               |
| `--sin-padron`                                                                                                                                                                            | Solo `agregar`: no completar desde el padrón                                                            |
| `--padron`                                                                                                                                                                                | Solo `editar`: vuelve a traer del padrón razón social, condición de IVA y domicilio, y pisa lo guardado |
| `--sin-alias`, `--sin-nombre-fantasia`, `--sin-domicilio`, `--sin-email`, `--sin-telefono`, `--sin-contacto`, `--sin-notas`                                                               | Solo `editar`: vacían ese dato                                                                          |
| `--concepto <tipo>`, `--descripcion <texto>`, `--alicuota <tasa>`, `--moneda <codigo>`, `--condicion-venta <texto>`, `--cuenta <nombre\|CBU>`                                             | Valores habituales de un cliente de acá, para `--cliente` (ver abajo)                                   |
| `--descripcion <texto>`, `--moneda <codigo>`, `--tipo-expo <1\|2\|4>`, `--idioma <codigo>`, `--incoterm <codigo>`, `--forma-pago <texto>`                                                 | Valores habituales de un cliente del exterior, para `fe --cliente`                                      |
| `--sin-concepto`, `--sin-descripcion`, `--sin-alicuota`, `--sin-moneda`, `--sin-condicion-venta`, `--sin-cuenta`, `--sin-tipo-expo`, `--sin-idioma`, `--sin-incoterm`, `--sin-forma-pago` | Solo `editar`: le sacan ese valor habitual                                                              |
| `--testing` o `--produccion`                                                                                                                                                              | El entorno del padrón (y en `ver`, el de los comprobantes)                                              |

```bash
arcli clientes agregar --cuit 30-54668997-9 --nombre "ACME S.A." --alias acme --ir-ri
arcli clientes agregar --nombre "Globex Corp." --alias globex --pais-destino 212
arcli clientes acme
arcli clientes ver acme --json
arcli clientes editar acme --email compras@example.com --email pagos@example.com
arcli clientes editar acme --sin-notas
arcli clientes editar acme --concepto servicios --alicuota 21 --condicion-venta Contado
arcli clientes editar acme --cuenta galicia
arcli clientes eliminar acme --confirmar --json
```

- **Valores habituales:** lo que casi siempre se le factura a ese cliente, con los mismos valores que al facturar. Van a la familia del cliente: uno de acá guarda concepto, descripción, alícuota, moneda, condición de venta y la cuenta bancaria de la FCE (`--cuenta`: el nombre de una cuenta guardada; si después no está, facturarle una FCE es `INPUT_VALIDATION_ERROR`); uno del exterior (sin documento), descripción, moneda, tipo de exportación, idioma, incoterm y forma de pago. Un flag de la otra familia es `INPUT_VALIDATION_ERROR` con `detalles.campo`. Al facturar con `--cliente`, cada uno va si no lo dicen un flag ni el archivo de `--cargar`, y le gana a la config. En una C (y en recibos y notas C) la alícuota habitual no se usa y se avisa, porque la C no discrimina IVA.

- **El padrón al agregar:** con `--cuit`, en producción y con `consultarPadron` prendido, completa razón social, condición de IVA y domicilio que no se escribieron (lo escrito gana). Si falla, guarda igual y lo dice en `avisos` (en texto, en stderr). En testing no se consulta y también se avisa. Con DNI, CUIL o sin documento no hay padrón.
- **`editar --padron`** consulta aunque `consultarPadron` esté apagado. Si el padrón falla, corta con su error y no cambia nada. En testing no consulta y lo avisa.
- **Agregar uno que ya está** (el mismo documento o, del exterior, el mismo país y el mismo ID impositivo o, si no lo tienen los dos, el mismo nombre, como en [Ya guardado](#guardar-el-cliente)): en una terminal y sin `--json`, muestra lo guardado y lo nuevo lado a lado, solo lo distinto, y pregunta **¿Querés actualizarlo?** con **Sí, actualizarlo con lo nuevo** (lo que no se escribió queda; los emails nuevos se suman), **Elegir qué datos actualizar** y **No, dejarlo como está** (arranca ahí y sale sin error). Lo actualizado sale como `editar`, con la ficha y `GUARDADO`. Si no hay nada distinto, lo dice sin preguntar. Sin terminal o con `--json`, `CLIENT_ALREADY_EXISTS` sin preguntar, con la sugerencia `arcli clientes editar <cliente>` (a uno del exterior sin alias, con su id, porque la lista no lo muestra). Compara lo escrito en los flags: no consulta el padrón para un cliente que ya está.
- **Eliminar** en una terminal muestra la ficha, que lo emitido no cambia y que las copias de esta computadora lo guardan hasta 7 días, y pregunta. Sin terminal o con `--json`, hace falta `--confirmar`; si no (o si se contesta que no), `CLIENT_DELETE_CONFIRMATION` y no toca nada.
- **Errores:** un dato inválido (documento, email, alias solo de números, `--cuit` y `--dni` juntos) es `INPUT_VALIDATION_ERROR` con `detalles.campo`; un documento o alias que ya tiene otro, o uno del exterior que ya está, `CLIENT_ALREADY_EXISTS` (al agregar en una terminal, pregunta si actualizarlo); si otro ARCLI cambió el cliente mientras se editaba (o, al agregar uno que ya está, mientras se comparaba), `CLIENT_CHANGED`; una base dañada, tomada o de solo lectura, `LOCAL_DATA_ERROR` con la sugerencia `arcli datos restaurar ultima --clientes` si se arregla volviendo a una copia.
- **`--pais-destino`** con el código no se conecta a nada; con el nombre consulta la tabla de países de ARCA (WSFEX, como `arcli fe`) y necesita el certificado. Un nombre que no está, `INPUT_VALIDATION_ERROR` con `detalles.campo: "paisDestino"`.
- **`ver`** con la base de comprobantes dañada o tomada no corta: la ficha sale sin comprobantes y con un aviso (en `--json`, en `avisos`).
- Listar o ver sin la base no la crea. Si otro ARCLI la tiene tomada, la espera hasta unos 35 s con un aviso en la terminal (sin aviso con `--json`).
- Todos aceptan `--json`; `ver`, `agregar`, `editar` y `eliminar` traen siempre `avisos`. El formato está en [Entrada y salida](input-output.md#clientes-clientes).
- Para facturarle a un cliente guardado: `--cliente <alias|documento>` en cualquier comprobante (ver [Cliente guardado](#cliente-guardado)). En el asistente es [Clientes](modo-interactivo.md#clientes).

## Ítems

Lo que se vende siempre, guardado en esta computadora con su precio, en la misma base que los clientes (`datos/<CUIT>/clientes.db`). No consulta ARCA. Usan el CUIT de la config; sin CUIT, `CONFIGURATION_ERROR`. Guía: [Ítems](items.md).

| Comando                                                       | Descripción                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `arcli items [texto]`                                         | La lista. El texto filtra por descripción, alias o código                            |
| `arcli items [texto] --exportar <archivo> [--reemplazar]`     | La lista, en un `.xlsx`, un `.csv` o un `.json` ([Exportar](#exportar-una-lista))    |
| `arcli items ver <item>`                                      | La ficha                                                                             |
| `arcli items agregar <descripcion> --precio <numero> [flags]` | Guarda un ítem y muestra la ficha                                                    |
| `arcli items editar <item> [flags] [--sin-<dato>]`            | Cambia solo lo que se pasa                                                           |
| `arcli items eliminar <item> [--confirmar]`                   | Pregunta y, si se confirma, vacía sus datos y deja de aparecer. Lo emitido no cambia |
| `arcli items aumentar <porcentaje> [items...] [flags]`        | Muestra los precios de antes y los nuevos, pregunta y los guarda, todos o ninguno    |
| `arcli items reducir <porcentaje> [items...] [flags]`         | Igual, para abajo                                                                    |

`<item>` es su alias, su descripción entera o su id, sin importar tildes ni mayúsculas; una `@` adelante se ignora. Si es el alias de uno y la descripción de otro, gana el alias: al otro se llega por su id, que está en `--json`, o poniéndole un alias. Si no está, `ITEM_NOT_FOUND`, con hasta 3 parecidos en la sugerencia. Una descripción que tienen varios es `INPUT_VALIDATION_ERROR`, con cada uno en `detalles.items`.

| Flag                          | En                                | Descripción                                                                                                                                    |
| ----------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `--precio <numero>`           | `agregar`, `editar`               | El precio final, con IVA incluido: `15000`, `"15.000"` o `"1.500,50"`. De 0 en adelante, con hasta 2 decimales. Al agregar es obligatorio      |
| `--descripcion <texto>`       | `editar`                          | Cómo sale en el comprobante (en `agregar` es el argumento)                                                                                     |
| `--alias <texto>`             | `agregar`, `editar`               | Un nombre corto, único. No puede ser solo números                                                                                              |
| `--unidad <texto>`            | `agregar`, `editar`               | Por qué unidad es el precio (`kg`, `hora`); sin indicar, `unidad`. Una [común](validation-rules.md#unidades-comunes) se guarda por su singular |
| `--moneda <codigo>`           | `agregar`, `editar`               | La moneda del precio, código ISO o de ARCA; sin indicar, pesos. Cambiarla no convierte el precio                                               |
| `--codigo <texto>`            | `agregar`, `editar`               | El código del producto                                                                                                                         |
| `--sin-alias`, `--sin-codigo` | `editar`                          | Vacían ese dato                                                                                                                                |
| `--moneda <codigo>`           | `aumentar`, `reducir`             | Sin nombrar ítems, los de esta moneda; sin indicar, pesos. Con ítems nombrados no va                                                           |
| `--redondear <numero>`        | `aumentar`, `reducir`             | Al múltiplo más cercano de ese número; la mitad, para arriba. Sin indicar, al centavo                                                          |
| `--confirmar`                 | `eliminar`, `aumentar`, `reducir` | Sin preguntar. Sin terminal o con `--json`, hace falta                                                                                         |

```bash
arcli items agregar "Remera lisa" --precio 15000 --alias remera
arcli items agregar "Yerba suelta" --precio "4.500,50" --unidad kg --codigo YER-1
arcli items agregar "Hora de consultoría" --precio 60 --moneda USD --unidad hora --alias consultoria
arcli items ver remera --json
arcli items editar remera --precio 16500 --sin-codigo
arcli items aumentar "8,3" --redondear 100
arcli items reducir 5 remera "Yerba suelta" --confirmar --json
arcli items eliminar remera --confirmar
```

- **El porcentaje** es mayor a 0, con hasta 2 decimales; para reducir, menor a 100. Si un precio mayor a 0 quedaría en 0, o si no cambiaría ninguno, es `INPUT_VALIDATION_ERROR` y no se guarda nada.
- **Un precio que queda igual** (por el redondeo, o porque está en 0) sale como `sin cambios`, y ese ítem no se guarda ni se cuenta.
- **Sin nombrar ítems** cambian los de una moneda; cuántos quedan igual por ser de otra se dice debajo de la tabla (en `--json`, en `avisos`).
- **Sin confirmar** (sin terminal, con `--json` o contestando que no), `aumentar` y `reducir` dan `ITEM_PRICES_CONFIRMATION` y `eliminar`, `ITEM_DELETE_CONFIRMATION`. No tocan nada.
- **Si otro ARCLI** cambió o eliminó uno de los ítems después de mostrar la tabla, `ITEM_CHANGED` y no se guarda ninguno.
- Un alias que ya tiene otro ítem es `ITEM_ALREADY_EXISTS`; una base dañada, tomada o de solo lectura, `LOCAL_DATA_ERROR`, como en [Clientes](#clientes).
- Todos aceptan `--json`. El formato está en [Entrada y salida](input-output.md#ítems-items).

## Email

Desde qué casilla manda ARCLI, y mandar un comprobante ya emitido. Al emitir se mandan con [`--email`](#pdf). La guía, con los pasos de Gmail: [Email](email.md).

```bash
arcli email                                   # cómo está configurado y qué falta (también `arcli email estado`)
arcli email configurar                        # paso a paso; pide la contraseña sin mostrarla
arcli email probar                            # manda una prueba a tu remitente
arcli email probar --email otro@example.com   # o a otra dirección, una sola
arcli email enviar fc 125 --email ana@example.com   # manda uno ya emitido, con su PDF
arcli email enviar fc 125 --email ana@example.com --borrador   # lo deja en tu programa de correo
```

- **`estado`** no se conecta: revisa que estén los datos y el archivo de la contraseña. Sale con `0` aunque falte algo.
- **`configurar`** hace preguntas: sin terminal o con `--json` da `INPUT_VALIDATION_ERROR` y dice cómo cargar las claves [`email.*`](configuration.md#email) con `config establecer`.
- **`probar`** se conecta, entra con el usuario y la contraseña y manda un texto fijo, sin datos tuyos ni de tus clientes. Si algo falla, el error dice en qué paso ([errores](input-output.md#códigos-de-error)).

- **`enviar <tipo> <numero>`** no emite nada: hace el PDF como [`pdf generar`](#arcli-pdf-generar), con sus mismos flags, y lo manda. `--email` es obligatorio (varias direcciones, separadas por coma) y `--asunto <texto>` cambia el asunto. Controla los dos y, para mandarlo, la configuración antes de buscar el comprobante. Si el email no sale, termina con error y dice dónde quedó el PDF ([guía](email.md#mandar-uno-ya-emitido)).
- **`enviar --borrador`** no lo manda: abre un [borrador](email.md#sin-dar-tu-contraseña) en tu programa de correo. En una terminal y sin el email configurado, es lo que hace `enviar`. Sin terminal o con `--json`, `--borrador` es `INPUT_VALIDATION_ERROR` y, sin configurar, sigue `EMAIL_NOT_CONFIGURED`.

Todos aceptan `--json` ([formato](input-output.md#email-email)).

## WhatsApp

```bash
arcli whatsapp <tipo> <numero> [--telefono <numero>]
```

Hace el PDF de un comprobante ya emitido y abre el chat del cliente con el mensaje escrito y el PDF copiado para pegarlo, sin enviarlo: [guía](whatsapp.md). Acepta las opciones de [`pdf generar`](#comando-arcli-pdf) (`--pv`, `--arca`, `--descripcion`, `--receptor-nombre`…), `--testing`, `--produccion` y `--json`.

| Flag                  | Descripción                                                                        |
| --------------------- | ---------------------------------------------------------------------------------- |
| `--telefono <numero>` | A qué número, solo esta vez (no se guarda). Sin él, el de la ficha (no en testing) |

## Datos locales

Lo que ARCLI guarda en esta computadora (ver [Datos locales](configuration.md#datos-locales)): dónde está, cuánto ocupa, sus copias y cómo volver a una. No consulta ARCA. Usan el CUIT de la config; sin CUIT, `CONFIGURATION_ERROR`.

| Comando                                                                                                    | Descripción                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `arcli datos [--testing\|--produccion]`                                                                    | La carpeta, si las copias diarias están prendidas y, por base, su tamaño, cuántos registros tiene, su última copia y las apartadas |
| `arcli datos copias [--testing\|--produccion] [--clientes\|--recibidos]`                                   | Las copias de una base, de la más nueva a la más vieja: nombre, fecha y hora, tipo y tamaño (las de comprobantes, por tipo)        |
| `arcli datos restaurar <copia\|ultima> [--testing\|--produccion] [--clientes\|--recibidos] [--reemplazar]` | Vuelve a una copia: la base actual queda apartada como `….reemplazada-<día>-<hora>.db`, no se borra                                |

```bash
arcli datos
arcli datos copias
arcli datos copias --clientes
arcli datos copias --recibidos
arcli datos restaurar ultima
arcli datos restaurar comprobantes-2026-11-26-120000.db --testing --reemplazar
```

- **Las bases:** comprobantes, una por entorno (`datos/<CUIT>/<entorno>/comprobantes.db`), y clientes, una para los dos entornos (`datos/<CUIT>/clientes.db`), que tiene también los [ítems](#ítems). `arcli datos` muestra las tres y, donde haya, la de comprobantes recibidos (`recibidos.db`) y la de [comprobantes pendientes](#comprobantes-pendientes) (`pendientes.db`), una por entorno. La de pendientes no tiene copias. `--testing` o `--produccion` deja solo las de ese entorno (clientes sale siempre). Mirar no crea nada.
- **Las copias:** una diaria (la primera vez que ARCLI guarda algo en el día) y otra antes de actualizar ARCLI; quedan las últimas 7 diarias y 2 de antes de actualizar. La diaria se apaga con `arcli config establecer copias no`.
- `datos copias` y `datos restaurar` usan los comprobantes del entorno de `--testing`/`--produccion` o, sin flag, el de la config. Con `--clientes`, la base de clientes e ítems; con `--recibidos`, la de recibidos. Los dos juntos son `INPUT_VALIDATION_ERROR`. Una base que no se puede leer no corta `arcli datos`: sale con el motivo y, debajo del panel, un aviso con cuál es y cómo volver a una copia.
- **Restaurar** es por el nombre de una copia de `datos copias` (no una ruta) o `ultima`, la más nueva. Sin flag, con un nombre `clientes-….db` o `recibidos-….db` la base sale del nombre; `ultima` es de comprobantes salvo con `--clientes` o `--recibidos`. Restaurar en testing no toca producción.
- Antes de restaurar, en una terminal muestra la fecha de la copia, que la actual queda apartada, cuántos comprobantes se guardaron después de la copia (quedan solo en la apartada; se vuelven a traer con `arcli consultar`) y que hay que cerrar los otros ARCLI, y pregunta con "No" marcado: un Enter de más no restaura. Sin terminal o con `--json`, hace falta `--reemplazar`; si no, `LOCAL_DATA_RESTORE_CONFIRMATION` y no toca nada.
- Una copia que no está da `LOCAL_DATA_ERROR` con `detalles.motivo: "no-existe"`; una dañada, de otra base o de un ARCLI más nuevo, `LOCAL_DATA_ERROR` con su motivo, sin tocar la base.
- Los tres aceptan `--json`, con las rutas enmascaradas como en `arcli config --json`. El formato está en [Entrada y salida](input-output.md#datos-locales-datos).
- Si otro ARCLI tiene una base tomada, `datos` y `datos restaurar` la esperan hasta unos 35 s, con un aviso en la terminal (sin aviso con `--json`); si sigue tomada, la base sale con `problema` o el error es `LOCAL_DATA_ERROR` con motivo `base-tomada`.
- En el modo interactivo está en Configuración → Datos locales.

## Comprobantes pendientes

Los comprobantes que se enviaron a ARCA sin una respuesta clara (se cortó internet o la luz, ARCA no contestó) quedan guardados en esta computadora: pueden estar emitidos, así que no hay que repetirlos sin revisarlos. También están los que [dejaste pendientes](#dejar-pendiente-lo-que-no-se-llegó-a-mandar) porque ARCA no contestó antes de mandarlos: esos no están emitidos. Usan el CUIT de la config; sin CUIT, `CONFIGURATION_ERROR`.

| Comando                                                                                                        | Descripción                                                                                           |
| -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `arcli pendientes [--testing\|--produccion]`                                                                   | La lista, del más viejo al más nuevo: id, comprobante, receptor, fecha, total y qué pasó con cada uno |
| `arcli pendientes [--testing\|--produccion] --exportar <archivo> [--reemplazar]`                               | La lista, en un `.xlsx`, un `.csv` o un `.json` ([Exportar](#exportar-una-lista))                     |
| `arcli pendientes reintentar [id...] [--testing\|--produccion] [--emitir] [--fecha <fecha>] [--es-otra-venta]` | Consulta cada uno en ARCA y emite los que no están emitidos, con una sola confirmación                |
| `arcli pendientes descartar <id...> [--testing\|--produccion] [--confirmar]`                                   | Consulta cada uno en ARCA y, si no está emitido, lo saca de la lista                                  |

```bash
arcli pendientes
arcli pendientes --produccion --json
arcli pendientes reintentar
arcli pendientes reintentar 1a2b3c4d
arcli pendientes reintentar --emitir --fecha hoy --json
arcli pendientes descartar 1a2b3c4d
arcli pendientes descartar 1a2b3c4d 5e6f7a8b --confirmar --json
```

- **La lista** mira solo esta computadora: no consulta ARCA ni necesita el certificado. Es del entorno de `--testing`/`--produccion` o del de la config; si hay pendientes en el otro, un aviso lo dice. Uno que se está enviando aparece a los 5 minutos, si no hubo respuesta.
- **Reintentar** emite en ARCA, y va aparte más abajo: [Reintentar los pendientes](#reintentar-los-pendientes).
- **Descartar** acepta varios ids, enteros o su principio (si alcanza para saber cuál es). Uno que falla no frena a los demás. Antes consulta el número de cada uno en ARCA, con el certificado:

| Lo que hay en su número                       | Qué hace                                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| Es el tuyo                                    | No lo descarta: lo guarda como emitido, con su CAE, y sale de los pendientes |
| Nada, y pasaron 5 minutos desde que se envió  | Pregunta y lo descarta                                                       |
| Nada, y se envió hace menos                   | No lo descarta y dice cuánto falta: todavía puede llegar a ARCA              |
| Otro comprobante, o uno que puede ser el tuyo | Muestra qué hay y pregunta                                                   |
| ARCA no contesta                              | No lo descarta                                                               |
| Nunca se envió                                | No consulta: pregunta y lo descarta                                          |

- **Preguntas:** una por cada uno, con "No" marcado; `Ctrl+C` corta las que faltan. Si otro ARCLI lo cambia mientras tanto, no se descarta y lo dice.
- **Sin terminal o con `--json`** hace falta `--confirmar`; si no, `INPUT_VALIDATION_ERROR` sin consultar nada. Con `--confirmar`, uno que recién ahora puede estar emitido no se descarta: queda para revisar, y se descarta si lo volvés a pedir.
- **Código de salida:** `0` si todos se descartaron o ya estaban emitidos; si no, `1`, y con `--json` también `PENDING_NOT_DISCARDED` en stderr. El formato está en [Entrada y salida](input-output.md#comprobantes-pendientes-pendientes).
- **Base dañada:** los tres comandos dan `LOCAL_DATA_ERROR` y no la tocan. No tiene copias: revisá en ARCA los que no se confirmaron.
- Descartar no anula nada: en ARCA no cambia nada.

### Dejar pendiente lo que no se llegó a mandar

Si ARCA (o su login) no contesta antes de mandar el comprobante, no se emitió nada. Después del error, la terminal pregunta **¿Lo dejamos pendiente?** y, si decís que sí, lo guarda en esta computadora con todos sus datos y su fecha. Cuando ARCA conteste, lo emitís con [`arcli pendientes reintentar`](#reintentar-los-pendientes), sin cargarlo de nuevo. En un lote pregunta una sola vez por los que faltan, también los que fallaron porque ARCA no contestó. No van los ya emitidos, los sin confirmar ni los que tienen un error para corregir: el mensaje dice cuáles hay que volver a cargar.

```bash
arcli fc -m 15000 --cs --consumidor-final --emitir --dejar-pendiente
arcli pendientes reintentar
```

- **`--dejar-pendiente`** va con `--emitir`: si ARCA contesta, lo emite de verdad; si no, lo guarda sin preguntar. En un script (con `--json` o sin terminal) hace falta: sin el flag no se guarda nada. El error y el código de salida son los mismos, y el id va en `detalles` ([formato](input-output.md#dejar-pendiente-al-emitir)).
- **Solo si ARCA no contesta:** sin conexión, un plazo vencido o ARCA caída. Un dato inválido, un problema del certificado, un rechazo o un comprobante sin confirmar no se dejan pendientes así.
- **Pide emitir:** con `--revisar`, con `--previsualizar` o sin nada que pida emitir, es un `INPUT_VALIDATION_ERROR`.
- **Lo que no se pudo consultar no se inventa:** el número y la cotización oficial se piden al emitirlo.
- **En la E, un cliente guardado con el país escrito por nombre** (`--cliente acme --pais-destino "Estados Unidos"`): si ARCA no llegó a confirmar qué país es, no se deja pendiente, porque de eso dependen su ID impositivo y su CUIT del país. Con el flag, lo dice: escribí el país por código.
- Si no se pudo guardar, lo dice.

### Reintentar los pendientes

`arcli pendientes reintentar` consulta en ARCA el número de cada uno que ya se había enviado, muestra los que va a emitir con el total de cada moneda (las notas de crédito, aparte) y la cotización de los que van en moneda extranjera, y pregunta **una sola vez** para todos, con "Volver" marcado. Si mientras tanto los facturaste por otro lado (la web de ARCA u otro programa), no los emitas de nuevo.

| Cómo está                                              | Qué hace                                                                           |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Ya está emitido                                        | No lo manda: lo guarda con su CAE y sale de los pendientes                         |
| Se había enviado y ARCA no lo tiene                    | Lo manda con el mismo número: ARCA no autoriza dos veces el mismo                  |
| Nunca se envió, o su número es de otro comprobante     | Lo manda con un número nuevo                                                       |
| ARCA tiene en su número uno que puede ser este         | No lo manda: hay que compararlo, y después `--es-otra-venta` o `descartar`         |
| Se emitió una venta igual, que puede ser la misma      | No lo manda. Muestra su número y su CAE, y después `--es-otra-venta` o `descartar` |
| Una venta igual, que puede ser la misma, está en duda  | No lo manda y dice cuál es: primero hay que resolver esa                           |
| ARCA lo rechaza                                        | Muestra el código y el texto de ARCA, y queda para revisar                         |
| ARCA no contesta, o lo está emitiendo otro ARCLI       | No lo manda y sigue pendiente                                                      |
| Uno anterior de su tipo y punto de venta quedó en duda | No lo manda: primero hay que saber qué pasó con ese                                |

- **Cuáles:** los de los ids que nombres, enteros o su principio. Sin ids, los que quedaron sin confirmar o sin enviar; los que hay que revisar (rechazados o que ARCA puede tener) van solo por su id, y un aviso dice cuántos quedaron afuera. Los de testing y producción no se mezclan.
- **Quién confirma:** en una terminal, la pregunta. Sin terminal o con `--json` hace falta `--emitir`, que no pregunta nada; sin él solo consulta y dice qué emitiría. `emitir true` en la config no alcanza.
- **Fechas:** si ARCA ya no acepta la fecha de alguno (por vieja, o porque después se emitió otro con una fecha posterior), pregunta una vez por tipo y punto de venta: hoy, otra o dejarlos pendientes. `--fecha` da la fecha para esos, sin preguntar (se escribe como las demás: `15/11/2026`, `hoy`, `ayer`, `mañana`, `+N` o `-N`); los demás conservan la suya. Sin `--fecha` y sin quien conteste, quedan pendientes y dice qué fechas sirven. El vencimiento de pago se corre solo si quedaba antes de lo que ARCA acepta, y se ve antes de confirmar. El período de servicio no cambia.
- **Cotización:** el que ARCA rechazó en moneda extranjera, sin `--cotizacion-moneda`, se reintenta con la oficial de ese momento. Uno sin confirmar va con la misma con que se envió.
- **Una venta igual** tiene el mismo tipo, punto de venta, receptor, total y moneda, con cualquier fecha. Puede ser la misma si la cargaste después que el pendiente, o si cuando lo cargaste seguía sin resolver: por ejemplo, se cortó una factura que sí salió y, con ARCA caída, dejaste pendiente la misma. Una que ya estaba emitida cuando lo cargaste es otra venta y no lo frena. Si hay varios pendientes que pueden ser la emitida, quedan todos y decidís por cada uno. `--es-otra-venta` vale para la emitida que se mostró: si hay otra que también puede ser la misma, no sale y pregunta por esa. Varios que dejaste pendientes sin haber mandado ninguno salen todos.
- **`--es-otra-venta`:** con el id de uno solo que ARCA puede tener ya emitido, o que ya cargaste de nuevo y se emitió, para decir que no es el mismo. Va con un número nuevo. Sin emitirlo sigue para revisar.
- **`Ctrl+C`:** en una pregunta, no emite nada. Mientras se emite, el primero espera la respuesta de ARCA y no manda los que siguen; el segundo deja de esperar, y ese sigue sin confirmar con su número.
- **Lo que no hace:** no genera el PDF (dice con qué `arcli pdf generar`), no guarda el cliente que habías pedido guardar (avisa y dice cómo agregarlo) ni anota su último uso.
- **Código de salida:** `0` si no quedó ninguno de los pedidos; `2` si ARCA rechazó alguno; `1` si alguno sigue pendiente. Con `--json`, en `1` y `2` va `PENDING_NOT_EMITTED` en stderr y el resultado sale igual en stdout. El formato está en [Entrada y salida](input-output.md#comprobantes-pendientes-pendientes).

## Comprobantes programados

`--programar <fecha>`, en cualquier comando que emite, lo deja aprobado para que salga ese día. Muestra la vista previa como va a salir, pregunta una vez y lo guarda en esta computadora, sin emitir nada.

En el [asistente](modo-interactivo.md#programar-para-otro-día) se programa al final de la factura y se ven en **Programados**.

> **Sale solo si lo activás.** La primera vez que programás en una terminal, ARCLI pregunta si querés que salgan solos; también se prende con [`arcli programadas activar`](#que-salgan-solos). Si no, ese día, o hasta 3 días después en el mismo mes, hay que correr `arcli programadas correr`.

```bash
arcli fc --monto 15000 --cs --cfinal --programar 26/12
arcli fc --monto 15000 --cs --cfinal --programar 26/12/2026 --emitir --json
arcli fc --monto 15000 --cs --cfinal --programar 26/12 --repetir mensual
arcli programadas
arcli programadas ver 1a2b3c4d
arcli programadas editar 1a2b3c4d --monto 18000
arcli programadas cancelar 1a2b3c4d
arcli programadas correr
arcli programadas activar
```

| Comando                                         | Qué hace                                                                                                                                |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `arcli programadas`                             | La lista, con el CUIT y el entorno de cada uno, y los que no salieron ese día                                                           |
| `arcli programadas ver <id>`                    | Uno entero, con lo que se va a emitir                                                                                                   |
| `arcli programadas editar <id> [opciones]`      | [Cambia un dato](#cambiar-uno-programado) sin cancelarlo. Pregunta antes; sin terminal o con `--json`, hace falta `--emitir`            |
| `arcli programadas cancelar <id> [--confirmar]` | Lo cancela. Pregunta antes; sin terminal o con `--json`, hace falta `--confirmar`                                                       |
| `arcli programadas correr`                      | Emite los que tocan hoy, sin preguntar                                                                                                  |
| `arcli programadas activar [--confirmar]`       | Deja una tarea en esta computadora que los emite el día que toca. Pregunta antes; sin terminal o con `--json`, hace falta `--confirmar` |
| `arcli programadas desactivar`                  | Saca esa tarea. Los programados siguen guardados                                                                                        |

Los cinco primeros miran todos tus CUIT, en testing y en producción. Con `--emisor`, `--testing` o `--produccion`, solo esos. La tarea es una sola y vale para todos.

- **La fecha** es la del comprobante, y se escribe como las otras: `hoy`, `mañana`, `+5`, `26`, `26/12` o `26/12/2026`. Una que ya pasó se rechaza. Las demás fechas relativas, como `--vto +10`, se cuentan desde ese día.
- **Sin terminal o con `--json`,** hace falta `--emitir` junto con `--programar`: es la aprobación, y no emite en el momento. El `emitir` de la config no alcanza.
- **Cada uno queda atado a su CUIT y a su entorno:** sale con esos aunque después uses otros.
- **Sale lo que viste,** con la fecha del día en que sale. Si con los datos o las reglas de ese día quedaría distinto, no se emite y queda dicho por qué.
- **Con ítems guardados (`@`),** va el precio que tengan ese día, y lo avisa. Uno que se borró, o que cambió de moneda, no deja salir el comprobante.
- **Si lo corrés tarde,** sale hasta 3 días después, con la fecha de ese día. Pasados los 3 días, o si ya es otro mes, no sale.
- **Si mientras espera emitís o programás otra igual,** un aviso te lo dice, con su id, y no frena nada. Si es a consumidor final sin documento, la programada sale igual ese día; con el receptor identificado queda para que decidas si es la misma. Ver [Una venta igual a una programada](validation-rules.md#una-venta-igual-a-una-programada).
- **Lo que no sale** queda en los [pendientes](#comprobantes-pendientes) con el motivo, y `arcli pendientes reintentar` te pregunta antes de emitirlo. No se vuelve a mandar solo, y `correr` lo recuerda hasta que lo resuelvas.
- **Si se corta mientras corre,** termina el que se estaba mandando y los demás siguen programados: salen la próxima vez que lo corras.
- **Si el certificado está vencido** o falta algo de la config de un CUIT, los suyos siguen programados y los de los otros salen. Lo mismo si no se puede leer lo guardado de uno: se avisa y se sigue. Al programar y en la lista se avisa si el certificado vence antes.
- **Una sola vez:** se puede correr varias veces, o en dos ventanas a la vez.
- **Con `--email`,** ese día se manda con su PDF, una sola vez, a esas direcciones. Tiene que estar configurado al programarlo. Si falla, el comprobante queda emitido y dice cómo mandarlo. Ver [Email](email.md#uno-programado).
- **No va con** `--fecha`, `--exportar-pdf` sin `--email`, `--guardar-cliente`, `--numero`, `--id-solicitud` ni un lote.
- **En moneda extranjera** hace falta `--cotizacion-moneda`: la de ARCA de ese día no sería la que viste. No se escribe donde ARCA solo acepta la suya, en una E de servicios o con `--misma-moneda`: aprobás el total en esa moneda y ese día va la cotización oficial (la de la vista previa es la de hoy, de referencia). Una nota E de servicios lleva la de su asociado. Con [`--repetir`](#todos-los-meses) va siempre la oficial de cada mes.
- **Código de salida de `correr`:** `0` si salieron todos o no había ninguno; `2` si ARCA rechazó alguno; `1` si alguno no salió, o si queda uno de otro día sin resolver: sin enviar, sin confirmar o para revisar. El formato está en [Entrada y salida](input-output.md#comprobantes-programados-programadas).

### Cambiar uno programado

`arcli programadas editar <id>` cambia lo que le pases y deja lo demás como estaba. Muestra la vista previa entera y, aparte, qué cambia; hasta que digas que sí, sigue programado el de antes.

```bash
arcli programadas editar 1a2b3c4d --monto 18000
arcli programadas editar 1a2b3c4d --programar 28/12
arcli programadas editar 1a2b3c4d --email otra@ejemplo.com
arcli programadas editar 1a2b3c4d --sin-email
```

- **Van las mismas opciones que al emitirlo,** con los mismos nombres cortos: `--monto`, `--item`, `--cliente`, `--descripcion`, `--vto` y las demás de ese comprobante. Una que no va en ese comprobante es un error. Todas, en `arcli programadas editar --ayuda`.
- **No se cambian** el CUIT, el entorno ni el tipo de comprobante: para eso, cancelalo y programalo de nuevo.
- **Para sacar algo,** `--sin-email` y `--sin-repetir`.
- **El ID impositivo de una E es del país:** con otro `--pais-destino`, el guardado no va; escribí el nuevo con `--id-impositivo`.
- **Lo que depende de lo que cambiaste también cambia,** y se ve en lo que cambia:
  - `--monto`, o varias `--alicuota` con su monto, reemplaza los ítems, y `--item`, los importes escritos. En exportación los ítems se cambian con `--item`.
  - `--cliente` reemplaza los datos del receptor y, en una FCE, la cuenta donde te pagan: va la de ese cliente o la predeterminada. La descripción, el concepto, la moneda, la condición de venta y la alícuota quedan como estaban, aunque ese cliente tenga otras habituales.
  - Pasar una E a servicios (`--tipo-expo 2`) saca la cotización escrita: ese día va la de ARCA. De servicios a otro tipo hace falta `--cotizacion-moneda`.
  - Con otro comprobante asociado, la actividad de una nota de exportación es la de ese, salvo que pases `--actividad`.
  - `--cp` saca el período y, salvo en una FCE, el vencimiento.
- **Si cambiás el día,** el período y el vencimiento que habías escrito quedan igual; los que salieron de la fecha se calculan de nuevo.
- **Si se repite,** vale para el que sigue y los de después: los que ya salieron no cambian. Si no tocás las fechas, los próximos salen los mismos días. No se puede cambiar un solo mes.
- **Los ítems guardados (`@`)** que no toques siguen con el precio del día en que sale.
- **Si sale o lo cancelás en otra terminal mientras lo mirás,** no se cambia nada y lo dice.
- **Solo uno que todavía espera su día.** Si ya salió, se canceló o quedó en los pendientes, el error dice cómo está. Si pasó su día y nadie lo corrió, hace falta también `--programar`.

El `id` es el mismo. Con `--json`, qué cambió va en `cambios`: ver [Entrada y salida](input-output.md#comprobantes-programados-programadas).

### Todos los meses

`--repetir mensual`, junto con `--programar`, lo repite todos los meses hasta que lo canceles: un abono, un alquiler, una cuota. Va en facturas, recibos, FCE y exportación. No va en notas de crédito o débito. `mensual` es el único valor.

```bash
arcli fc --monto 15000 --cs --dni 12345678 --ir-cf --programar 31/01/2027 --sd mes-actual --sh mes-actual --vto +10 --repetir mensual
```

`mes-actual` y `+10` se cuentan desde el día en que sale el primero. Antes de preguntar se ven ese y las fechas de los tres que siguen. Con el ejemplo:

| Sale el    | Período                 | Vence el   |
| ---------- | ----------------------- | ---------- |
| 31/01/2027 | 01/01/2027 a 31/01/2027 | 10/02/2027 |
| 28/02/2027 | 01/02/2027 a 28/02/2027 | 10/03/2027 |
| 31/03/2027 | 01/03/2027 a 31/03/2027 | 10/04/2027 |
| 30/04/2027 | 01/04/2027 a 30/04/2027 | 10/05/2027 |

- **Las fechas se cuentan desde el primero.** Si un mes no tiene ese día, va el último: el 31 pasa a 28 de febrero y vuelve a 31 en marzo. Un período de meses enteros sigue siendo de meses enteros.
- **El último día del mes no tiene margen.** Los 3 días para emitir tarde no pasan de mes: si sale el 28, 29, 30 o 31 y la computadora está apagada ese día, puede no emitirse y quedar en los pendientes. Para tener margen, programalo hasta el 25.
- **En moneda extranjera,** lo que aprobás es el total en esa moneda. Cada mes va la cotización oficial de ARCA de ese momento, así que el importe en pesos cambia; la de la vista previa es la de hoy, de referencia. Por eso no va con `--cotizacion-moneda`, y la de la config no se usa. Si ARCA no la informa ese día, el comprobante no sale con otra: queda en los pendientes. Si con la cotización de un mes una Factura B a consumidor final pasa el importe desde el que hay que identificarlo, ese mes tampoco sale.
- **Lo demás no cambia:** receptor, importe, ítems, textos y las direcciones de `--email` quedan como los aprobaste. Si la descripción nombra el mes ("Abono enero"), va a decir enero siempre: ponela sin el mes. Para cambiar el importe, [`arcli programadas editar`](#cambiar-uno-programado).
- **Hay uno solo programado por vez:** cuando le toca a uno, queda programado el del mes que viene. En `arcli programadas` ves ese, y cuándo es el siguiente.
- **Si uno no sale,** queda en los pendientes con el motivo, y el del mes que viene sale igual. Descartarlo no corta la serie: si lo cargás de nuevo con `--repetir`, cancelá antes la que sigue, o vas a tener dos.
- **Si la computadora estuvo apagada varios meses,** los que se perdieron quedan en los pendientes, uno por mes, y no se emite ninguno atrasado sin preguntarte.
- **Para cortarlo,** `arcli programadas cancelar <id>`: no sale ninguno más, y los que ya salieron no cambian. El id es el del que sigue, y cambia cada mes.

### Que salgan solos

`arcli programadas activar` muestra qué deja y dónde, y pregunta. Es una tarea de tu usuario, sin ser administrador, que corre `arcli programadas correr` una vez por hora, desde las 8, hora argentina:

| Sistema | Qué deja                                                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| macOS   | `~/Library/LaunchAgents/com.github.lcsgrz.arcli.programadas.plist`                                                                                                 |
| Windows | La tarea `ARCLI programadas-…`, una por usuario, en el Programador de tareas, que abre `programadas\correr.js` de la carpeta de datos, sin mostrar ninguna ventana |
| Linux   | `arcli-programadas.timer` y `.service` en `~/.config/systemd/user/`                                                                                                |

- **La computadora tiene que estar prendida y con tu sesión abierta.** Si estaba apagada o suspendida, salen cuando la prendés, hasta 3 días después y en el mismo mes.
- **Si ya hay uno para hoy,** la pregunta lo dice, y sale en la próxima hora, desde las 8. Si lo querés antes, `arcli programadas correr` lo emite a cualquier hora.
- **Si no se llega a ARCA no se toca ninguno:** siguen programados y prueba de nuevo a la hora. Si ARCA contesta pero falla, quedan en los pendientes, como al correrlo a mano.
- **Te avisa con una notificación** qué se emitió o qué no: tipo, número y total, nunca a quién. Con varios CUIT, también con cuál. Si el email que pediste no salió, lo dice. Lo que sigue sin resolver lo recuerda una vez por día. Si el sistema no la muestra, el comprobante sale igual.
- **En macOS la notificación sale a nombre de Editor de Scripts,** el programa del sistema que la muestra. Se permite o se silencia con ese nombre, en Ajustes del Sistema > Notificaciones.
- **Si no pudo emitir** (falta el certificado, no hay conexión), `arcli programadas` dice por qué, hasta que una vuelta salga bien.
- **Vale para todos tus CUIT,** aunque tengas `ARCLI_EMISOR` definida en la computadora.
- **Las variables de `.zshrc` o `.bashrc` no le llegan,** como las de un proxy o los certificados de una empresa: tienen que estar definidas para todo el sistema.
- **Lo que hizo** queda en `programadas/registro.log`, en la [carpeta de datos](configuration.md#ubicación-del-archivo), sin claves ni datos de tus clientes y con un tope de tamaño.
- **No lleva claves:** la tarea guarda solo las rutas de ARCLI y de Node, y la de la carpeta de datos.
- **Si actualizás o movés Node o ARCLI** y esas rutas ya no están, lo avisan `arcli programadas`, el menú del asistente y cada comprobante que emitís. Lo mismo si la tarea dejó de estar. Se arregla con `arcli programadas activar`, o solo la próxima vez que programes en una terminal.
- **Desde `npx`, `pnpm dlx` o `bunx` no se puede activar:** es una copia que se borra sola. [Instalá ARCLI](instalar.md) primero.
- **Antes de desinstalar ARCLI,** `arcli programadas desactivar`. Si ya lo desinstalaste, [sacala a mano](troubleshooting.md#sacar-la-tarea-a-mano).
- **Si decís que no,** no se vuelve a preguntar: queda como hasta ahora, y se puede activar cuando quieras.
- **Sin terminal o con `--json`,** `--programar` nunca crea la tarea: avisa que no sale solo.
- **En Linux sin systemd** no instala nada, y dice qué línea agregar con `crontab -e`.

## Configuración

Comandos `config` y claves disponibles: [Configuración](configuration.md).

`arcli config revisar` revisa la config sin ir a ARCA: credenciales, vencimientos, el [email](email.md), la validación de cada entorno y si otros usuarios pueden leer una clave privada: en macOS y Linux, con el `chmod 600` para dejarla solo tuya; en Windows, si está fuera de tu carpeta de usuario. Sale con `0` aunque encuentre problemas. Ver [Revisar configuración activa](configuration.md#revisar-configuración-activa).

`arcli config agregar cuenta <CBU> [ALIAS]` guarda otra cuenta bancaria para la FCE sin borrar las guardadas: `--nombre <nombre>` le pone un nombre corto (sin él, `cuenta-` y los últimos 4 dígitos) y `--predeterminada` la usa por defecto (la primera ya lo es). Acepta `--json`. Ver [Cuenta bancaria](configuration.md#cuenta-bancaria).

## Estabilidad

Todos los comandos de esta referencia son estables, salvo `storybook`, una herramienta interna de desarrollo que no aparece en la ayuda ni en `llms.txt`.

## Ver también

- Cada comprobante, con sus opciones: [¿qué comprobante me toca?](comprobantes/README.md). Casos completos paso a paso: [monotributo](comprobantes-monotributo.md), [responsable inscripto](comprobantes-responsable-inscripto.md), [notas](notas-credito-debito.md), [FCE](fce.md), [exportación](exportacion.md) y [lotes](lotes-y-json.md).
- [Reglas de validación](validation-rules.md) y [Troubleshooting](troubleshooting.md): qué rechaza el CLI y cómo resolverlo.
