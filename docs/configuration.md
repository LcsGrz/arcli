[← Documentación](README.md)

# Configuración

Cómo funciona la configuración persistente de ARCLI y qué conviene dejar guardado.

## Propósito

La config persistente existe para guardar:

- credenciales por entorno
- defaults funcionales
- defaults de salida

Eso evita repetir siempre el mismo `cuit`, `puntoVenta`, concepto, IVA receptor o flags de salida.

## Ubicación del archivo

La config es un `config.json` en la carpeta de datos de ARCLI. La carpeta depende del sistema operativo: en macOS, `~/Library/Preferences/arcli/`; en Linux, `~/.config/arcli/`; en Windows, `%APPDATA%\arcli\Config\`; con [`ARCLI_CONFIG_DIR`](#variables-de-entorno), la que digas. Para ver la exacta:

```bash
arcli config ruta
```

Si el archivo no existe, `arcli config` lo crea automáticamente.

En macOS y Linux, `config.json` (tu CUIT y tus cuentas bancarias) y `monotributo.json` quedan solo para vos (permisos `600`) cada vez que ARCLI los guarda. Al emitir y en `arcli config revisar`, ARCLI también deja la carpeta de datos en `700` y un `config.json` de una versión vieja en `600`, sin reescribirlo. En Windows no cambia nada.

ARCLI escribe `config.json` al guardar un cambio (`arcli config establecer`, `eliminar`, `agregar cuenta`, `arcli certificado` cuando guarda `cert.<entorno>` y `key.<entorno>`, o el asistente) y para completar los valores por defecto que le falten. Abrir ARCLI o mirar la config no lo toca. Las claves que tu versión no conoce (por ejemplo, las de una más nueva, si volviste a una anterior) quedan en el archivo al guardar otro cambio, también las de adentro de cada cuenta de `cuentas`, aunque no salgan en `arcli config` ni en `--json`. Ojo: con una versión anterior a la 2.8.0, alcanza con abrir el asistente o `arcli config` para perderlas.

Si dos ARCLI cambian la config a la vez (por ejemplo, la terminal y `arcli mcp`), se esperan y quedan los dos cambios. Para eso ARCLI crea al lado `.turno-config.db` y `.turno-monotributo.db`, vacíos: no tienen datos tuyos. Si el archivo sigue ocupado a los 5 segundos, el comando falla sin cambiar la config y dice que lo está usando otro programa.

En esa carpeta también quedan `certificados/<CUIT>/` (con la clave privada), `tickets/`, `datos/` (ver [Datos locales](#datos-locales)), `programadas/` (si activaste que [salgan solos](cli-reference.md#que-salgan-solos): el permiso y lo que hizo la tarea) y `monotributo.json` (la tabla de categorías que guarda [`arcli monotributo`](cli-reference.md#categorías-del-monotributo); y tu categoría, que también guarda `arcli resumen`; si lo borrás, se vuelve a leer). Si abriste el asistente con [`--debug`](cli-reference.md#--debug), también hay un `debug-<número>.log` con lo que hizo, sin datos privados: lo podés borrar. **Respaldala:** si perdés la clave privada, el certificado deja de servir y hay que sacar otro.

`arcli config` muestra los datos agrupados en secciones: cuenta, certificados, al facturar, FCE, factura de exportación (E), monotributo, datos del emisor (PDF), PDF, salida y listados, asistente y conexión con IA. Son las mismas secciones, en el mismo orden, que "Modificar configuración" del [modo interactivo](modo-interactivo.md). Cada dato se muestra igual en las dos pantallas: lo guardado o, si no guardaste nada, el valor que se usa con "(por defecto)" al lado (`21% (por defecto)`), o "sin configurar" si no hay uno. Los que no tienen un valor fijo dicen qué se usa: "según la letra" (condición de IVA) y "el de tu categoría" (tope del monotributo). `--json` no cambia: trae lo guardado, o el valor por defecto donde ya lo traía.

## Varios CUIT

ARCLI puede tener la config de más de un CUIT en la misma instalación. Con uno solo no hay nada distinto: todo está en el `config.json`.

```bash
arcli emisores                                  # los que tenés y cuál está en uso
arcli emisores agregar 30709965812 --alias estudio
arcli emisores alias 20123456786 personal       # el alias del que ya estaba
arcli emisores ver estudio                      # qué tiene guardado y qué le falta para facturar
arcli emisores usar estudio                     # desde ahora facturás con ese
arcli emisores eliminar estudio                 # pregunta si conservar sus datos
```

Cada CUIT necesita su propio certificado y su punto de venta: `agregar` dice qué falta y con qué comando se carga. El alias es optativo y sirve para no escribir el CUIT. Se pone al agregarlo o después con `arcli emisores alias <alias|CUIT> <alias nuevo>`, también al primero; con `--sin-alias` en lugar del nuevo, se saca.

**Con cuál facturás se ve siempre.** Con más de un CUIT, la vista previa y el resultado empiezan con "Facturás con estudio (30-70996581-2)." y la pregunta antes de emitir también lo dice. Va el alias; si no tiene, la razón social de `emisor.razonSocial`. En un lote sale una sola vez, arriba. El `--json` suma [`emisor`](input-output.md#caso-simple).

**Para no cargar de nuevo clientes e ítems**, `arcli emisores agregar <CUIT> --copiar-de <alias|CUIT>` copia los de otro. Es una copia: después, lo que cambies en uno no cambia en el otro. No se copian los comprobantes, los pendientes, los certificados, la contraseña del email ni la cuenta bancaria habitual de cada cliente, que es de la configuración del otro: si alguno tenía, te dice cuántos. Si el nuevo ya tenía clientes o ítems guardados, no se toca nada y lo dice. Si se corta, repetí el mismo comando.

Con varios, la config se reparte:

| Dónde                      | Qué guarda                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `config.json`              | Lo tuyo, igual con cualquier CUIT: `tema`, `filasPorLista`, `json`, `bruto`, `copias`, `asistente.*` y `mcp.confirmacion`. También la lista (`emisores`) y cuál está en uso (`emisorEnUso`) |
| `datos/<CUIT>/config.json` | Todo lo demás: `entorno`, `puntoVenta`, certificados, cuentas, `emisor.*`, lo que se usa al facturar, `emitir`, `exportacion.*`, `monotributo.*`, `pdf*` y `email.*`                        |

`arcli config` las muestra juntas y `arcli config establecer` y `eliminar` guardan cada clave donde va. `arcli config ruta` da la del CUIT elegido. El `cuit` de cada una no se cambia ni se borra, tampoco si después queda uno solo: para usar otro, sumalo con `arcli emisores agregar` y elegilo con `arcli emisores usar`. La contraseña que guarda `arcli email configurar` también es de cada CUIT (`datos/<CUIT>/email.clave`).

**Con cuál se trabaja**, en este orden:

1. `--emisor <alias|CUIT>`, solo para esa ejecución
2. la variable `ARCLI_EMISOR`
3. el que está en uso

Uno que no está configurado es un error (`INPUT_VALIDATION_ERROR`) que dice cuáles hay. Con un solo CUIT, vale el suyo. `--cuit` sigue siendo el del receptor. Un comando, el asistente o `arcli mcp` ya abiertos siguen con el CUIT con el que empezaron, aunque en otra terminal cambie el que está en uso: para pasarlos al nuevo, cerralos y volvé a abrirlos. En el asistente además se puede [cambiar sin salir](modo-interactivo.md#varios-cuit), y a tu programa de IA le podés [decir con cuál](conectar-con-ia.md#si-facturás-con-más-de-un-cuit) en cada pedido.

**Al sumar el segundo**, ARCLI copia el `config.json` como estaba a `config.antes-de-varios-cuit.json`, al lado, y después lo separa. Es todo o nada: si se corta, queda el `config.json` de antes.

Con más de un CUIT, los comandos que ARCLI te muestra para copiar llevan `--emisor` con el suyo, así hacen lo mismo aunque después cambie el que está en uso.

### Eliminar un CUIT

`arcli emisores eliminar <alias|CUIT>` pregunta qué hacer con sus datos. Sin terminal o con `--json` hay que decirlo con un flag. El que está en uso no se elimina: primero elegí otro con `arcli emisores usar`.

- **Conservarlos** (`--conservar-datos`): sale de la lista y no se borra ningún archivo. Con `arcli emisores agregar <CUIT>` vuelve con su configuración, sus certificados y todo lo guardado; el alias se elige de nuevo. Si tiene comprobantes pendientes, avisa cuántos y en qué entorno: se resuelven agregándolo de nuevo. Los programados tampoco salen mientras no esté, y también lo avisa.
- **Borrarlos** (`--con-datos`): muestra cuánto se pierde y pide escribir el CUIT; sin terminal o con `--json`, el comando tiene que llevar el CUIT y no el alias. No se puede deshacer. Si hay un comprobante pendiente sin resolver o uno programado, en testing o en producción, no se borra nada.

| Se borra con `--con-datos`                                                                                             | No se borra                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Su configuración y la contraseña del email (`datos/<CUIT>/`)                                                           | Lo emitido, que sigue en ARCA, y los PDF                                                                                          |
| Comprobantes emitidos y recibidos, pendientes ya resueltos, clientes e ítems, con sus copias diarias (`datos/<CUIT>/`) | Certificados, claves y contraseñas que estén fuera de la carpeta de ARCLI: el comando los nombra                                  |
| Sus certificados y claves (`certificados/<CUIT>/`)                                                                     | Enlaces a otra carpeta, archivos que ARCLI no reconoce y los que también usa otro de tus CUIT: el comando los nombra              |
|                                                                                                                        | La copia `config.antes-de-varios-cuit.json`, que el comando nombra si era de ese CUIT                                             |
|                                                                                                                        | El ticket de acceso a ARCA, que vence solo a las 12 horas, su categoría en `monotributo.json` y los archivos vacíos `.turno-*.db` |

Si se corta mientras borra, el CUIT ya no está en la lista y `arcli emisores` dice que quedan datos: `arcli emisores eliminar <CUIT> --con-datos` termina de borrarlos.

Si te queda uno solo, la config sigue repartida en los dos archivos y todo se ve como con un solo CUIT.

### Volver a una versión anterior

**Si volvés a una versión anterior** con varios CUIT, esa versión no encuentra el CUIT ni los certificados: el `config.json` ya no los tiene. No se pierde nada de `datos/` ni de `certificados/`. Para seguir con el CUIT de antes, guardá aparte el `config.json` y poné en su lugar la copia `config.antes-de-varios-cuit.json`; para volver a la versión nueva, devolvé el que guardaste. Lo que la versión anterior guarde en el `config.json` no pasa a la config de ningún CUIT. Con una anterior a la 2.8.0, alcanza con abrirla para que se borre la lista de CUIT: guardá el `config.json` antes. Si cambiás el `config.json` con el asistente abierto y la lista ya no está, no sigue con el CUIT de la copia: salvo que sea el mismo, da error hasta que lo cierres y lo vuelvas a abrir.

## Claves soportadas

### Cuenta

Quién factura y dónde.

| Clave        | Tipo                    | Valor por defecto | Descripción                |
| ------------ | ----------------------- | ----------------- | -------------------------- |
| `cuit`       | string                  | ninguno           | CUIT del emisor            |
| `entorno`    | `testing \| produccion` | `testing`         | Entorno por defecto        |
| `puntoVenta` | number                  | ninguno           | Punto de venta por defecto |

### Certificados

Los arma `arcli certificado`: casi nunca hace falta tocarlas.

| Clave             | Tipo   | Valor por defecto | Descripción                           |
| ----------------- | ------ | ----------------- | ------------------------------------- |
| `cert.testing`    | string | ninguno           | Ruta al certificado de testing        |
| `cert.produccion` | string | ninguno           | Ruta al certificado de producción     |
| `key.testing`     | string | ninguno           | Ruta a la clave privada de testing    |
| `key.produccion`  | string | ninguno           | Ruta a la clave privada de producción |

En macOS y Linux, si otros usuarios de la computadora pueden leer la clave privada (permisos de grupo u otros, como el `644` con que se crean muchos archivos), `config establecer key.*` la guarda igual y avisa con el comando para dejarla solo tuya, por ejemplo `chmod 600 '/ruta/a/mi clave.key'` (en `avisos` con `--json`); `config revisar` lo repite mientras siga así. En Windows, avisa si la clave está fuera de tu carpeta de usuario (como `C:\certificados`), donde la podrían leer otros usuarios de la computadora: copiala a una carpeta tuya, configurá esa ruta y borrá la original. Conviene copiarla y no moverla, porque un archivo que se mueve en el mismo disco conserva los permisos que tenía. Adentro de tu carpeta no avisa. Las claves que genera `arcli certificado` ya quedan solo para vos.

En `cert.*` y `key.*` va la ruta del archivo, no su contenido. Si pegás el contenido por error, ARCLI no lo guarda ni lo repite en el error.

### Al facturar

Valores por defecto, para no repetir flags. Al facturarle a un cliente guardado con `--cliente`, sus valores habituales (concepto, alícuota, moneda, condición de venta) le ganan a estos (ver [Clientes](clientes.md#agregar)).

| Clave             | Tipo                                           | Valor por defecto | Descripción                                                                                                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `alicuota`        | string                                         | `21`              | Alícuota de IVA por defecto: alias (`general`, `reducida`, `incrementada`, `cero`) o número (solo letras A y B)                                                                                                                                                                            |
| `consultarPadron` | boolean                                        | `true`            | Completar el IVA receptor desde el padrón al facturar con `--cuit` y sin `--ir`. Ver [IVA receptor desde el padrón](cli-reference.md#iva-receptor-desde-el-padrón). También completa los datos al guardar un cliente con `arcli clientes agregar --cuit` ([Clientes](clientes.md#agregar)) |
| `concepto`        | string                                         | ninguno           | Concepto por defecto: `productos`, `servicios` o `productos-servicios`                                                                                                                                                                                                                     |
| `cotizacion`      | number                                         | `1`               | **Deprecada, se saca en la 3.0.0.** Cotización por defecto en moneda extranjera; `1` es no tenerla. Si está, cada factura que la usa lo avisa. Sin ella, en moneda extranjera se usa la cotización oficial de ARCA salvo `--cm`                                                            |
| `emisor.facturaA` | `comun \| cbu-informada \| sujeta-a-retencion` | `comun`           | Qué factura A emitís, según lo que te habilitó ARCA. Ver [Qué factura A emitís](#qué-factura-a-emitís)                                                                                                                                                                                     |
| `emitir`          | boolean                                        | `false`           | Emisión por defecto                                                                                                                                                                                                                                                                        |
| `ivaReceptor`     | string                                         | ninguno           | IVA receptor por defecto: uno de los valores de `--iva-receptor` (ver [referencia](cli-reference.md)), por ejemplo `consumidor-final`                                                                                                                                                      |
| `moneda`          | string                                         | `PES`             | Moneda por defecto de A, B, C y FCE: código ISO o de ARCA, indistinto (`ARS`/`PES`, `USD`/`DOL`, `UYU`/`011`…). Ver [moneda y cotización](validation-rules.md#moneda-y-cotización). `arcli fe` va en `DOL` salvo `--moneda`                                                                |
| `condicionVenta`  | string                                         | ninguno           | Condición de venta del PDF de A, B y C si el comprobante no la sobrescribe, hasta 100 caracteres; `--sin-condicion-venta` o JSON `null` la omiten para ese comprobante. Ver [PDF](pdf.md#del-comprobante-flags-opcionales)                                                                 |

#### Qué factura A emitís

La RG 5762/2025 tiene tres formas de emitir A, y ARCA define cuál te corresponde. ARCLI no lo puede saber, porque ARCA no lo informa por web service: si no sabés, consultalo con tu contador.

| `emisor.facturaA`    | Qué sale con `fa`, `ra` y las notas por período                      | Leyenda junto a la letra, en el PDF |
| -------------------- | -------------------------------------------------------------------- | ----------------------------------- |
| `comun`              | Los A de siempre: 1, 2, 3 y 4                                        | ninguna                             |
| `cbu-informada`      | Los mismos códigos                                                   | "PAGO EN CBU INFORMADA"             |
| `sujeta-a-retencion` | Otros códigos: 51 (factura), 52 (débito), 53 (crédito) y 54 (recibo) | "OPERACIÓN SUJETA A RETENCIÓN"      |

```bash
arcli config establecer emisor.facturaA sujeta-a-retencion
```

- **Los comandos no cambian:** se piden con los mismos atajos y flags, y ARCA recibe lo mismo con otro código. B, C, E y FCE no cambian (la FCE A lleva la leyenda del CBU con `cbu-informada`).
- **Una nota sobre un comprobante sigue a ese comprobante, no a esta clave:** sobre un A común sale 3 o 2, y sobre uno sujeto a retención, 53 o 52. ARCA rechaza los cruces.
- **ARCA los numera aparte:** la primera sujeta a retención de cada punto de venta es la número 1, aunque ya tengas facturas A.
- **Si la cambiás, los ya emitidos no cambian:** `consultar`, `pdf generar`, `email enviar`, las notas y los pendientes usan el código con que salió cada uno. Si un número existe en las dos numeraciones, ARCLI no adivina: en una nota pide `--at 1` o `--at 51`, y para verlo, hacer su PDF o mandarlo pide el código en lugar del atajo: `arcli consultar 51 5`, `arcli pdf generar 51 5`.
- **Con el atajo, si configuraste esta clave, ARCLI busca en las dos numeraciones:** en producción, aunque tenga uno guardado, consulta en ARCA si existe el otro. Con el código va directo.
- `ultimos fa` lista la numeración que emitís hoy, y `ultimos 1` o `ultimos 51`, la que pidas; `comprobantes fa` muestra las dos.

### FCE

Solo si emitís Factura de Crédito Electrónica.

| Clave          | Tipo    | Valor por defecto | Descripción                                                                                                                                                                  |
| -------------- | ------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cuenta`       | string  | ninguno           | CBU del emisor y, si lo tiene, su alias (solo facturas FCE). Se pueden guardar varias, con una predeterminada. Ver [Cuenta bancaria](#cuenta-bancaria)                       |
| `cbu`          | string  | ninguno           | **Para guardarla, deprecada hasta la 3.0.0: usá `cuenta`.** CBU del emisor. Se validan los 22 dígitos y sus [dos verificadores](validation-rules.md#crédito-electrónico-fce) |
| `aliasCbu`     | string  | ninguno           | **Para guardarla, deprecada hasta la 3.0.0: usá `cuenta`.** Alias del CBU. Se informa solo si el CBU del comprobante es el de `cbu`                                          |
| `verificarFce` | boolean | `false`           | Consultar el régimen FCE del receptor al facturar                                                                                                                            |

#### Cuenta bancaria

`cuenta` guarda el CBU y su alias juntos. Es la única clave con dos valores: el alias es opcional. Se pueden guardar varias cuentas, cada una con un nombre corto; una es la **predeterminada**, la que va en una factura FCE sin `--cbu` ni `--cuenta`. Para facturar con otra, `--cuenta <nombre|CBU>` o la clave `cuenta` de `--cargar` (ver [Facturas de crédito electrónica](fce.md)).

```bash
arcli config establecer cuenta 0110599520000012345678 mi.alias.cbu
arcli config establecer cuenta 0110599520000012345678
arcli config agregar cuenta 0170099220000067797370 otro.alias --nombre galicia
arcli config establecer cuenta galicia
arcli config eliminar cuenta galicia
arcli config eliminar cuenta
```

- `establecer cuenta <CBU> [ALIAS]` es "esta es mi cuenta": la deja predeterminada. Si el CBU ya está guardado, le cambia el alias (**sin alias, le borra el que tenía** y lo avisa); si no, la suma. La anterior sigue guardada, con su alias, y el aviso lo dice.
- `agregar cuenta <CBU> [ALIAS]` suma una sin cambiar la predeterminada. La primera que se guarda es la predeterminada; otra, con `--predeterminada`. `--nombre` le pone un nombre corto; sin él, es `cuenta-` y los últimos 4 dígitos del CBU (`cuenta-7370`). Un CBU o un nombre que ya está es `INPUT_VALIDATION_ERROR`.
- `establecer cuenta <nombre>` usa por defecto una guardada. El nombre se escribe como el alias de un cliente: sin importar mayúsculas ni tildes, y no puede ser solo números (se leería como un CBU). Con un alias es error: el alias va con el CBU.
- `eliminar cuenta <nombre|CBU>` borra esa. Si era la predeterminada y queda una sola, esa pasa a serlo; si quedan varias, ninguna, el aviso dice cómo elegir y `config revisar` lo recuerda. Si era la cuenta habitual de algún cliente guardado ([Clientes](clientes.md)), se borra igual y un aviso (en `avisos` con `--json`) dice a cuáles, con `arcli clientes editar <cliente> --cuenta <nombre>` para elegirles otra (o `--sin-cuenta` para sacársela, lo único si era la última): el cliente la conserva y facturarle una FCE es un error hasta que la cambies. Si la agenda no se puede leer, la cuenta se borra igual y el aviso dice que no se pudo revisar. Sin cuál, con una sola guardada la borra con su alias, como antes; con varias es error con la lista.
- Una cuenta guardada también puede salir en el PDF de tus facturas, para que te transfieran: `pdfCuenta` ([PDF](pdf.md#la-cuenta-para-cobrar)).
- Si el CBU o el alias no son válidos, no se guarda nada.
- Un alias que empieza con guion va después de `--`, para que no se lea como una opción: `arcli config establecer -- cuenta 0110599520000012345678 -mi.alias`. Los flags, como `--json`, van antes.
- En el archivo y en `arcli config --json`, `cbu` y `aliasCbu` siguen siendo la predeterminada: leerlos no está deprecado. La lista va en `cuentas` (`nombre`, `cbu`, `alias`), solo si hay más de una o una con nombre propio: con una sola, el archivo queda como antes. `arcli config --json` trae la lista en `cuentas`, con `predeterminada`, si hay alguna cuenta (también la de una config que solo tiene `cbu`).
- Una factura FCE sin `--cbu` ni `--cuenta`, con cuentas guardadas y ninguna predeterminada, es `INPUT_VALIDATION_ERROR`: la sugerencia nombra las cuentas y cómo elegir una.
- En el asistente, Configuración → **Cuentas bancarias** deja agregar una cuenta o elegir una de la lista, ver su ficha, cambiarle el alias, eliminarla o elegirla como predeterminada ([Modo interactivo](modo-interactivo.md#configuración)).

`config establecer` y `config eliminar` todavía aceptan `cbu` y `aliasCbu`, con un aviso, hasta la 3.0.0. `establecer cbu` cambia la predeterminada como `establecer cuenta`, pero sin tocar el alias de una cuenta guardada: otro CBU queda sin alias y la anterior sigue guardada con el suyo; sin CBU guardado, el alias suelto queda y el aviso dice que se va a usar. `eliminar cbu` borra la predeterminada con su alias, como `eliminar cuenta <predeterminada>`, y `eliminar aliasCbu`, solo el alias de la predeterminada.

### Exportación

Solo si emitís la Factura E.

| Clave                         | Tipo   | Valor por defecto | Descripción                                                                                                                       |
| ----------------------------- | ------ | ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `exportacion.cert.testing`    | string | ninguno           | Ruta al certificado del servicio `wsfex` para testing; si falta, se usa `cert.testing`                                            |
| `exportacion.cert.produccion` | string | ninguno           | Ruta al certificado del servicio `wsfex` para producción; si falta, se usa `cert.produccion`                                      |
| `exportacion.key.testing`     | string | ninguno           | Ruta a la clave privada del servicio `wsfex` para testing; si falta, se usa `key.testing`                                         |
| `exportacion.key.produccion`  | string | ninguno           | Ruta a la clave privada del servicio `wsfex` para producción; si falta, se usa `key.produccion`                                   |
| `exportacion.actividad`       | number | ninguno           | Código de la tabla de actividades de WSFEX que informa la factura de exportación `E`, por ejemplo `620100`; `--actividad` lo pisa |

### Monotributo

| Clave                | Tipo    | Valor por defecto  | Descripción                                                                                                                                                                                                         |
| -------------------- | ------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monotributo.tope`   | number  | el de tu categoría | Tope de ingresos anuales propio, en pesos (`30.000.000` o `30000000`); pisa el de tu categoría. `arcli monotributo` lo muestra debajo de la tabla, y `arcli resumen` y el aviso de la vista previa miden contra ese |
| `monotributo.avisos` | boolean | `true`             | Recordar cuándo vencen la cuota y la recategorización, en el inicio del asistente y en `arcli resumen` ([cuándo](consultas.md#fechas-del-monotributo))                                                              |

### PDF y datos del emisor

Lo que va impreso en el PDF y dónde se guarda.

| Clave                      | Tipo                            | Valor por defecto      | Descripción                                                                                                                                                                                                                                     |
| -------------------------- | ------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pdf`                      | `siempre \| preguntar \| nunca` | `preguntar`            | Cuándo generar el PDF del comprobante emitido. Ver [PDF](pdf.md)                                                                                                                                                                                |
| `pdfCarpeta`               | string                          | `~/arcli/comprobantes` | Carpeta donde se guardan los PDFs                                                                                                                                                                                                               |
| `pdfCuenta`                | string                          | `no`                   | La cuenta para cobrar que sale en el PDF: una guardada, `predeterminada` o `no`. Ver [La cuenta para cobrar](pdf.md#la-cuenta-para-cobrar)                                                                                                      |
| `pdfNavegador`             | string                          | no se usa              | Deprecada: se acepta y se ignora hasta la 3.0.0, porque los PDF ya no usan navegador ([PDF](pdf.md#si-tenías-el-plugin))                                                                                                                        |
| `emisor.razonSocial`       | string                          | ninguno                | Nombre o razón social del emisor (solo PDF)                                                                                                                                                                                                     |
| `emisor.domicilio`         | string                          | ninguno                | Domicilio comercial del emisor (solo PDF)                                                                                                                                                                                                       |
| `emisor.inicioActividades` | fecha                           | ninguno                | Inicio de actividades, con año: `1/03/2020` (solo PDF)                                                                                                                                                                                          |
| `emisor.iibb`              | string                          | sin valor (`-` en PDF) | Ingresos Brutos del emisor (solo PDF)                                                                                                                                                                                                           |
| `emisor.condicionIva`      | string                          | según la letra         | Condición de IVA del emisor (solo PDF): los mismos valores que `ivaReceptor`, por ejemplo `responsable-inscripto`, `responsable-monotributo` o `sujeto-exento`. Sin valor, sale de la letra: `A` y `B`, responsable inscripto; `C`, monotributo |
| `emisor.logo`              | string                          | ninguno                | Ruta a un logo PNG o JPG (solo PDF)                                                                                                                                                                                                             |

### Salida y listados

Para scripts, automatización y las listas.

| Clave                  | Tipo    | Valor por defecto | Descripción                                                                                                                                                                                                                                           |
| ---------------------- | ------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `json`                 | boolean | `false`           | Salida JSON por defecto                                                                                                                                                                                                                               |
| `bruto`                | boolean | `false`           | Respuesta bruta por defecto                                                                                                                                                                                                                           |
| `filasPorLista`        | number  | `15`              | Cuántas filas muestran `arcli ultimos` (si no pasás `--cantidad`) y las listas del modo interactivo (comprobantes, tablas de ARCA y monedas), de 1 a 50                                                                                               |
| `comprobantesPorLista` | number  | `15`              | **Deprecada, se saca en la 3.0.0:** el nombre viejo de `filasPorLista`. Si está en el archivo se sigue leyendo (si están las dos, gana `filasPorLista`); `config establecer` y `config eliminar` la aceptan con un aviso y la pasan a `filasPorLista` |
| `ticketPath`           | string  | ver abajo         | Carpeta donde se guarda el ticket WSAA                                                                                                                                                                                                                |
| `tema`                 | string  | `arcli`           | Los colores de los comandos y del asistente (ver [Temas de colores](#temas-de-colores))                                                                                                                                                               |

> Para claves booleanas, ARCLI acepta `true` / `false`, `sí` / `no` o `1` / `0`.

#### Temas de colores

`arcli`, el de siempre, usa los colores de tu terminal. Los otros 10 traen los suyos: `arcli-oscuro`, `dracula`, `catppuccin-mocha`, `github-dark` y `gruvbox-dark-hard` para una terminal oscura, y `arcli-claro`, `github`, `precious-light-white`, `dayfox` y `measured-light` para una clara. ARCLI no pinta el fondo: un tema claro en una terminal oscura se lee mal, y al revés.

```bash
arcli temas
arcli temas probar dracula
arcli temas usar dracula
arcli config eliminar tema
```

- Todo texto de un tema llega a 4,5:1 de contraste contra su fondo: si un color no llega, ARCLI le mueve la luminosidad sin cambiarle el tono.
- Testing y producción se distinguen en todos.
- Con 24 bits se ven los colores del tema; en una terminal de 256, los más parecidos; en una de 16, los de tu terminal, y ahí los temas no se notan (`arcli temas` y `temas usar` lo dicen). Con `NO_COLOR` no hay colores, y `--json` no cambia con el tema.
- Si la config trae un tema que esta versión no conoce, o mal escrito a mano (vacío, un número), se usa `arcli` y `arcli config revisar` lo dice. Las mayúsculas no importan.

Autores y licencias: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

### Asistente

Lo que solo cambia el [modo interactivo](modo-interactivo.md), no los comandos con flags.

| Clave                             | Tipo    | Valor por defecto | Descripción                                                                                                                                                                      |
| --------------------------------- | ------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `asistente.comandoEquivalente`    | boolean | `true`            | Mostrar el comando equivalente ("Esto equivale a:") antes de "¿Emitimos…?". Con `false`, el asistente muestra la vista previa y pregunta si emitir, sin el comando               |
| `asistente.ofrecerGuardarCliente` | boolean | `true`            | Después de emitir con CAE a un receptor escrito a mano, preguntar "¿Guardamos a … como cliente para la próxima?". Con `false`, no se pregunta ("No volver a preguntar" la apaga) |

```bash
arcli config establecer asistente.comandoEquivalente no
arcli config establecer asistente.ofrecerGuardarCliente no
```

### Conexión con IA

| Clave              | Tipo   | Valor por defecto | Descripción                                                                                                                                                                                                                                                  |
| ------------------ | ------ | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `mcp.confirmacion` | string | `dialogo`         | Cómo confirmás lo que emite o guarda [`arcli mcp`](conectar-con-ia.md#cómo-confirmás): `dialogo` (un cuadro), `chat` (en la conversación) o `comando` (lo corrés vos). Con `chat`, ARCLI le cree a la IA que dijiste que sí. Desde la IA no se puede cambiar |

```bash
arcli config establecer mcp.confirmacion comando
```

Vale desde el próximo pedido, sin cerrar el programa de IA. Un valor que no es ninguno de los tres vale como `dialogo`.

### Email

La casilla desde la que manda ARCLI. `arcli email configurar` carga las de la cuenta; la guía está en [Email](email.md).

| Clave                | Tipo    | Valor por defecto | Descripción                                                                                                   |
| -------------------- | ------- | ----------------- | ------------------------------------------------------------------------------------------------------------- |
| `email.servidor`     | string  | sin valor         | El servidor de tu proveedor, como `smtp.gmail.com`, sin `https://` ni el puerto                               |
| `email.puerto`       | number  | `587`             | `587` (pasa a cifrado antes de mandar la contraseña) o `465` (cifrado desde el principio)                     |
| `email.usuario`      | string  | sin valor         | Con qué usuario se entra: casi siempre, tu email                                                              |
| `email.claveArchivo` | string  | sin valor         | Ruta de un archivo que tiene solo la contraseña. La contraseña no va en la config                             |
| `email.remitente`    | string  | `email.usuario`   | Desde qué dirección sale. Hace falta si el usuario no es un email                                             |
| `email.asunto`       | string  | el de ARCLI       | El asunto de los comprobantes que mandás, con [variables](email.md#el-asunto-y-el-cuerpo). `--asunto` le gana |
| `email.cuerpo`       | string  | el de ARCLI       | El cuerpo, con las mismas variables                                                                           |
| `email.copia`        | boolean | `false`           | `si` le manda también una copia oculta (BCC) al remitente: el cliente no la ve                                |

```bash
arcli config establecer email.servidor smtp.miempresa.com
arcli config establecer email.puerto 465
```

### WhatsApp

| Clave              | Tipo   | Valor por defecto | Descripción                                                                                    |
| ------------------ | ------ | ----------------- | ---------------------------------------------------------------------------------------------- |
| `whatsapp.mensaje` | string | el de ARCLI       | El texto que [`arcli whatsapp`](whatsapp.md#el-mensaje) deja escrito en el chat, con variables |

### Datos locales

Cada comprobante que se emite con CAE, con flags o en el asistente, se guarda en esta computadora: en `datos/<CUIT>/<entorno>/comprobantes.db`, dentro de la carpeta de la config (ver [Ubicación del archivo](#ubicación-del-archivo)). Testing y producción van en bases separadas. Con cada uno quedan también los datos del emisor que van en el PDF (razón social, domicilio, ingresos brutos, inicio de actividades y condición de IVA) como estaban en la config al emitir (con lo que hayas completado cuando ARCLI te lo pidió para el PDF, también si fue después de emitir), aunque después la cambies. La vista previa y lo que ARCA rechaza no se guardan ahí. Lo que `consultar`, `ultimos` y el asistente (Mis comprobantes, Repetir y Notas) traen de ARCA también se guarda, y lo que importás con [`arcli comprobantes importar`](cli-reference.md#importar-comprobantes-de-arca). En producción `consultar` contesta con lo guardado sin ir a ARCA (ver [Consultas](consultas.md#comprobantes-emitidos)); el asistente, igual (ver [Lo guardado en esta computadora](modo-interactivo.md#lo-guardado-en-esta-computadora)).

| Clave    | Tipo    | Valor por defecto | Descripción                                                                                                                                                                                                                                           |
| -------- | ------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `copias` | boolean | `true`            | Hacer la copia diaria de la base (la primera vez que se guarda algo cada día), en `datos/<CUIT>/<entorno>/copias/` (la de clientes, en `datos/<CUIT>/copias/`). Apagarla no borra las que ya hay; la copia de antes de actualizar ARCLI se hace igual |

```bash
arcli config establecer copias no
```

- Se guardan las últimas 7 copias diarias y las 2 de antes de actualizar ARCLI.
- Para ver qué hay guardado, sus copias y volver a una: `arcli datos`, `arcli datos copias` y `arcli datos restaurar` (ver [Datos locales](cli-reference.md#datos-locales) en la referencia), o Configuración → Datos locales en el modo interactivo. Las copias de los comprobantes recibidos no están en el modo interactivo: se ven con `arcli datos copias --recibidos` y se restauran con `arcli datos restaurar <copia> --recibidos`.
- La base tiene los datos de tus receptores (nombre, CUIT, domicilio) y los importes. La carpeta y los archivos se crean solo para tu usuario (permisos `0700` y `0600` en macOS y Linux).
- Antes de enviarlo a ARCA, cada comprobante se guarda también en `datos/<CUIT>/<entorno>/pendientes.db`, para que un corte de luz o de internet no lo pierda: lo que cargaste, lo que se envía, el número y qué contestó ARCA (también si lo rechazó). No lleva el certificado, la clave ni el ticket de acceso. Tiene datos de tus receptores, como la otra, y no tiene copias. Si no se puede guardar, se emite igual y un aviso lo dice. Los que quedan sin confirmar, y los que dejaste pendientes, se ven con `arcli pendientes` y se emiten con `arcli pendientes reintentar` (ver [Comprobantes pendientes](cli-reference.md#comprobantes-pendientes)). A los 30 días de resueltos se borran sus datos, la próxima vez que emitís o mirás los pendientes; quedan el tipo, el número y el CAE.
- Los comprobantes que te hicieron otros, si los [importás](consultas.md#comprobantes-recibidos), van en `datos/<CUIT>/<entorno>/recibidos.db`, con sus copias en la misma carpeta que las de comprobantes. No se mezclan con los que emitís.
- Los clientes que guardás con `arcli clientes` y los ítems de `arcli items` van en otra base, una para los dos entornos: `datos/<CUIT>/clientes.db`, con sus copias en `datos/<CUIT>/copias/`. Los clientes son datos personales de terceros: un cliente eliminado sigue en las copias hasta 7 días y, si la carpeta de la config está dentro de una carpeta sincronizada (iCloud, OneDrive, Dropbox), se suben a la nube. Ver [Clientes](clientes.md#dónde-quedan-y-privacidad) e [Ítems](items.md#dónde-quedan).
- Si no se puede guardar (la base la usa otro ARCLI, el disco está lleno, la carpeta es de solo lectura), la emisión sale igual, con el mismo CAE y el mismo exit code, y un aviso que dice que el comprobante está emitido y no hay que repetirlo. Ver [Datos locales](troubleshooting.md#datos-locales) en la solución de problemas.

### Certificados con `arcli certificado`

`arcli certificado generar` y `arcli certificado importar` guardan la clave y el certificado en `certificados/<CUIT>/`, junto a `config.json`, y configuran `cert.<entorno>` y `key.<entorno>` apuntando ahí. Si ya tenés las rutas configuradas a mano, siguen andando igual. Ver [Comando `arcli certificado`](cli-reference.md#comando-arcli-certificado).

### Certificados de exportación (WSFEX)

La factura de exportación `E` (`arcli fe`) usa el servicio `wsfex`, que ARCA autoriza por separado de `wsfe`. El certificado general puede no estar autorizado a `wsfex`, así que podés guardar uno propio:

```bash
arcli config establecer exportacion.cert.testing /ruta/al/certificado-exportacion.crt
arcli config establecer exportacion.key.testing /ruta/a/la/clave-exportacion.key
arcli config establecer exportacion.cert.produccion /ruta/al/certificado-exportacion.crt
arcli config establecer exportacion.key.produccion /ruta/a/la/clave-exportacion.key
```

Reglas:

- si `exportacion.cert.<entorno>` y `exportacion.key.<entorno>` están los dos, se usan esos;
- si no hay ninguno de los dos, ARCLI usa `cert.<entorno>` y `key.<entorno>`;
- si configurás solo la mitad del par (por ejemplo, el certificado pero no la clave), el comando de exportación corta antes de ir a ARCA con un error de configuración.

Las claves aparecen en la sección **Certificados** de `arcli config`, se validan como PEM al guardarlas y `arcli config revisar` avisa si el par quedó incompleto, si el certificado de exportación está por vencer o si otros usuarios pueden leer la clave (en Windows, si está fuera de tu carpeta de usuario), como con `key.*`.

El par propio también entra en el aviso de vencimiento de los comandos y del asistente, como "El certificado de exportación de testing vence…". Con él, los comandos de la `E` no avisan por el general de ese entorno. Para renovarlo, sacá uno nuevo en ARCA, autorizalo a `wsfex` y cargalo con `config establecer exportacion.cert.<entorno>` (y `exportacion.key.<entorno>` si cambió la clave): `arcli certificado` renueva el general.

Cómo autorizar el servicio: [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web).

La actividad que informa la `E` se guarda una vez con `arcli config establecer exportacion.actividad <codigo>` (sección **Factura de exportación (E)** de `arcli config`); `--actividad` la pisa. Tiene que ser un código de la tabla de actividades de WSFEX, que no es la del padrón: por ejemplo, `620100` para servicios de consultores en informática.

Si el certificado no está autorizado a `wsfex`, la primera llamada falla con `WSFEX_SERVICE_NOT_AUTHORIZED`. Pasa incluso con `--previsualizar`, porque la vista previa consulta las tablas de WSFEX: autorizá el servicio en WSASS (testing) o creá la relación en el Administrador de Relaciones (producción) antes de reintentar.

### Ticket WSAA (`ticketPath`)

Para autenticarse contra ARCA, el SDK pide un ticket de acceso (WSAA) que dura 12 horas y tiene rate limit estricto (1 request cada 2 minutos en producción, cada 10 minutos en testing). Ese ticket se guarda en disco para reutilizarlo entre corridas.

Por defecto, ARCLI lo guarda en una carpeta `tickets/` junto al `config.json` (ver `arcli config ruta`), para que sobreviva a reinstalaciones o actualizaciones del paquete. Si preferís otra ubicación:

```bash
arcli config establecer ticketPath /ruta/que/prefieras
arcli config eliminar ticketPath
```

El ticket permite operar en ARCA como tu CUIT mientras dure, así que ARCLI le saca a la carpeta los permisos de grupo y otros (`0755` pasa a `0700`, solo tu usuario). Los tuyos no los toca: una carpeta que dejaste de solo lectura sigue así. Si elegís otra ubicación, que no sea una carpeta compartida.

### PDF y datos del emisor

Las claves `pdf`, `pdfCarpeta`, `pdfCuenta`, `condicionVenta` y `emisor.*` solo se usan para generar el PDF. ARCA no recibe los datos del emisor: van impresos en el PDF. Si un comprobante va con PDF y faltan la razón social, el domicilio o el inicio de actividades, ARCLI los pide antes de emitir y los guarda ([cuándo](pdf.md#si-faltan-los-datos-del-emisor)). Cómo completarlos y qué hace cada clave: [PDF de comprobantes](pdf.md#datos-que-arca-no-guarda).

## Prioridad de fuentes

ARCLI resuelve los datos en este orden:

1. flags
2. JSON cargado con `--cargar`
3. config persistente
4. defaults internos

Ejemplo:

- si pasás `--moneda USD`, gana eso
- si no pasás `--moneda` pero el JSON trae `codigoMoneda`, gana el JSON
- si no hay JSON, usa `moneda` de config
- si tampoco hay config, cae en el default interno

Un flag que cambia a quién, qué comprobante o qué moneda descarta del JSON los datos que dependían del valor anterior: ver [Datos del JSON que un flag descarta](validation-rules.md#datos-del-json-que-un-flag-descarta).

En `arcli fe` la moneda no sale de `moneda`: sin `--moneda` la exportación va en dólares (`DOL`).

## Comandos de configuración

### Ver configuración actual

```bash
arcli config
```

### Ver ruta del archivo

```bash
arcli config ruta
arcli config ruta --json   # {"ruta": "..."}
```

### Revisar configuración activa

```bash
arcli config revisar
arcli config revisar --json
```

`config revisar` combina:

- el estado de la config persistente
- el vencimiento de los certificados de los dos entornos
- la validación real (CUIT, certificado y clave legibles) del entorno por defecto y de cualquier otro que tenga `cert` o `key` configurados
- los permisos de las claves privadas (`key.*` y `exportacion.key.*`): en macOS y Linux, un aviso por cada una que pueden leer otros usuarios, con el `chmod 600` exacto; en Windows, uno por cada una que está fuera de tu carpeta de usuario. Si no hay nada que avisar, no suma chequeos
- si quedó el plugin de PDF de una versión anterior, que ARCLI ya no usa: cuánto ocupa y que se borra con `arcli pdf desinstalar`. Es solo informativo, igual que si quedó guardada `pdfNavegador`, que ya no se usa
- la cuenta para cobrar en el PDF (`pdfCuenta`): un aviso si ya no está guardada, porque los PDF salen sin ella
- el logo (`emisor.logo`): un aviso si el archivo no está, no se puede leer o no es una imagen PNG o JPG de verdad, porque con ese logo los PDF no salen

No recibe `--testing` ni `--produccion`: revisa los dos entornos de una vez.

En `arcli config`, las rutas (certificados, claves, tickets, PDFs) se abren con un clic en terminales que soportan links, como la de VS Code, iTerm2 o Windows Terminal; `FORCE_HYPERLINK=0` los apaga. La sección Certificados muestra también la carpeta donde `arcli certificado` guarda los suyos.

En la terminal agrupa los chequeos por sección (Cuenta, Al facturar, Certificados, Salida, PDF y Validaciones), con lo que falta en amarillo o rojo. El JSON trae los mismos chequeos, sin las secciones. Si falta el CUIT, la terminal lo muestra una sola vez, en rojo; el JSON trae los dos chequeos (`CUIT` y `Validación testing`).

Con problemas sale igual con exit code `0`. `ok` es `true` solo si todos los chequeos están bien, y también queda en `false` por sugerencias opcionales (concepto o IVA receptor por defecto sin configurar, sin certificado de producción): para saber si un entorno puede emitir, mirá que no haya chequeos `error`. Revisa la config localmente: no prueba el certificado contra ARCA (para eso, `arcli estado`). La forma del JSON de `config` y `config revisar` está en [Entrada y salida](input-output.md#configuración-config-y-config-revisar).

`arcli config --ayuda` y `arcli config establecer --ayuda` listan todas las claves con sus valores.

### Guardar o eliminar valores

```bash
arcli config establecer puntoVenta 3
arcli config establecer cuenta 0110599520000012345678 mi.alias.cbu
arcli config agregar cuenta 0170099220000067797370 --nombre galicia
arcli config eliminar puntoVenta
```

Las claves llevan un valor; `cuenta`, dos: el CBU y su alias (opcional). `config agregar cuenta` suma otra cuenta bancaria sin borrar las guardadas ([Cuenta bancaria](#cuenta-bancaria)).

Un valor inválido no se guarda y es `INPUT_VALIDATION_ERROR`: el mensaje nombra la clave, el valor recibido y, en las claves con una lista cerrada, los valores válidos (por ejemplo, `` `emisor.condicionIva` no acepta "Inscripto". Valores válidos: … ``), y la sugerencia lleva a `arcli config establecer --ayuda`. Una clave que no existe también es `INPUT_VALIDATION_ERROR`.

Si el archivo ya tenía otras claves inválidas (por una edición a mano), el cambio se guarda igual y un aviso dice cuáles quedan: se arreglan [de a una](troubleshooting.md#la-configuración-guardada-tiene-datos-inválidos).

### Validación al guardar credenciales

Cuando se guarda `cert.*`, `key.*`, `exportacion.cert.*` o `exportacion.key.*`, ARCLI valida:

- que la ruta exista
- que el archivo tenga formato PEM válido

La ruta se guarda absoluta, así que podés pasarla relativa a la carpeta donde estás o con `~`, tu carpeta personal.

¿Todavía no tenés el certificado y la clave? Ver
[Cómo obtener los certificados de ARCA](obtencion-certificados.md).

## Variables de entorno

No son claves de config. Las de color, `FORCE_HYPERLINK` y `ARCLI_ASCII` cambian solo cómo se ve la salida humana; el JSON no cambia.

| Variable             | Efecto                                                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NO_COLOR`           | Desactiva los colores                                                                                                                                                                                                                                                 |
| `FORCE_COLOR`        | `1` fuerza los colores aunque la salida no sea una terminal (por defecto, con la salida redirigida no hay colores); `0` o `false` los apaga. Los comandos entre backticks se pintan solo en una terminal: forzados a un pipe o a un archivo, quedan con los backticks |
| `TERM=dumb`          | Desactiva los colores, como en terminales que no entienden códigos de escape (Emacs `M-x shell`, algunas consolas de CI). `FORCE_COLOR` gana sobre `TERM=dumb` y `NO_COLOR` gana sobre los dos                                                                        |
| `ARCLI_ASCII=1`      | Dibuja los paneles y los símbolos con ASCII puro (`+`, `-`, `\|`), para terminales o fuentes que no muestran los caracteres de caja Unicode. Las tildes y la `ñ` se mantienen. Los comandos dentro de un texto quedan entre backticks, sin su color                   |
| `ARCLI_DEBUG=1`      | Lo mismo que `--debug` en cada comando: cuenta en stderr qué hace ARCLI, sin datos privados. Ver [`--debug`](cli-reference.md#--debug)                                                                                                                                |
| `FORCE_HYPERLINK=0`  | Apaga los links clickeables en las rutas (con `1` los fuerza). Por defecto se usan en terminales que los soportan, como VS Code, iTerm2, Warp o Windows Terminal                                                                                                      |
| `ARCLI_CONFIG_DIR`   | Usa otra carpeta de config, con su `config.json`, tickets, certificados y datos locales. Sirve para tener una config aparte (otro CUIT, pruebas) sin tocar la de siempre. `arcli config ruta` muestra la que se está usando                                           |
| `ARCLI_EMISOR`       | Con cuál de tus CUIT trabajar (alias o CUIT), si tenés [varios](#varios-cuit). `--emisor` le gana. Vacía, es como si no estuviera                                                                                                                                     |
| `NO_UPDATE_NOTIFIER` | Desactiva el aviso de nueva versión, también en el modo interactivo. Tampoco aparece con `CI`, con `--json` ni si stderr no es una terminal                                                                                                                           |

## Qué conviene guardar

Guardá en config lo que se repite en el uso diario: `cuit`, `puntoVenta`, `concepto`, `ivaReceptor`, `cuenta` (el CBU y su alias, si emitís facturas FCE) y `alicuota` (si casi siempre facturás con una alícuota distinta de 21%). Un flag siempre pisa lo guardado. Para una configuración inicial, ver [Configurar](instalar.md#configurar).

## Advertencias

### `emitir=true`

Si guardás:

```bash
arcli config establecer emitir true
```

ARCLI va a emitir por defecto cuando no pases `--previsualizar`, sin preguntar. Vale para los comandos de emisión: el asistente y `arcli pendientes reintentar` piden confirmación igual. Es cómodo, pero también hace más fácil emitir sin querer en flujos repetitivos. Si no estás seguro, dejalo en `false`.

Combinado con `entorno produccion`, un comando sin flags emite un comprobante real en producción. Si usás esa combinación, pasá `--previsualizar` cuando solo quieras ver la solicitud.
