[← Documentación](README.md)

# Problemas frecuentes

Errores frecuentes agrupados por categoría: síntoma, causa y solución.

Si usás el asistente (`arcli` sin argumentos): Configuración → Revisar configuración te dice qué falta.

Si un comprobante quedó pendiente o no sabés si salió, no lo cargues de nuevo: mirá [Quedó un comprobante pendiente](#quedó-un-comprobante-pendiente).

## Instalación

### `npm install -g arcli` falla con `EACCES` (macOS o Linux)

- **Síntoma:** `npm ERR! code EACCES` o `permission denied` al instalar.
- **Causa:** npm quiere escribir en una carpeta del sistema.
- **Solución:** no uses `sudo`. Configurá una carpeta propia para los paquetes globales (`npm config set prefix ~/.npm-global` y sumá `~/.npm-global/bin` al `PATH`) o instalá Node con un gestor de versiones como `nvm`.

### PowerShell dice "la ejecución de scripts está deshabilitada"

- **Síntoma:** al correr `arcli` en PowerShell: `arcli.ps1 no se puede cargar porque la ejecución de scripts está deshabilitada en este sistema`.
- **Solución:** `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` y volvé a abrir PowerShell, o usá el "Símbolo del sistema" (`cmd`), o abrí ARCLI con el [acceso directo](cli-reference.md#acceso-directo).

### Un monto con coma da "no puede tener espacios entre los números"

- **Síntoma:** en PowerShell, `arcli fc -m 1500,50` dice `` `--monto` "1500 50" no es válido ``.
- **Causa:** PowerShell cambia la coma por un espacio antes de que ARCLI lea el monto.
- **Solución:** escribilo entre comillas: `arcli fc -m "1500,50"`. Hasta la 2.8.0 no daba error y ese monto se leía como 150.050: actualizá ARCLI y revisá lo que hayas emitido desde PowerShell con centavos.

### `arcli` no se reconoce como comando

- **Síntoma:** `command not found: arcli` o "'arcli' no se reconoce como un comando interno o externo".
- **Causa:** la terminal se abrió antes de instalar, o la carpeta de los paquetes globales de npm no está en el `PATH`.
- **Solución:** cerrá y abrí la terminal. Si sigue, `npm prefix -g` te dice la carpeta: sumala al `PATH`.

## Debug rápido

Si algo no cierra, estas son las tres corridas que más ayudan:

```bash
arcli config revisar
arcli fc ayuda
arcli fc -m 1000 --cs --consumidor-final --previsualizar --json --testing
```

Con eso normalmente ves:

- si falta configuración
- si el comando está mal armado
- si el problema viene de la solicitud o de ARCA

Si la salida humana no alcanza para entender qué pasó, agregá `--json`, `--bruto` o ambos al mismo comando.

Formatos: [Entrada y salida](input-output.md).

### Reportar un problema

Si no lo podés resolver, corré el mismo comando con `--debug` y abrí un [issue](https://github.com/LcsGrz/arcli/issues/new/choose) con esas líneas:

```bash
arcli ultimos fc --testing --debug
```

Las líneas que empiezan con `[debug]` cuentan qué hizo ARCLI, cuánto tardó ARCA y dónde falló. No traen claves, tickets, CUIT ni datos de tus clientes, así que las podés copiar tal cual. El resto de la salida sí puede traerlos: tapalos antes de compartirla.

- **Para guardarlo en un archivo:** `arcli ultimos fc --testing --debug 2> debug.txt`. Ahí queda también el mensaje de error.
- **En el modo interactivo:** abrilo con `arcli --debug`, repetí lo que falló y salí: te dice en qué archivo quedó.
- **En un script o un servidor:** definí `ARCLI_DEBUG=1`.

Qué dice cada línea: [`--debug`](cli-reference.md#--debug).

## Config

### Falta CUIT del emisor

- **Severidad:** frecuente
- **Síntoma:** error de configuración indicando que falta el CUIT.
- **Causa:** no existe `cuit` en la config persistente.
- **Solución:**

```bash
arcli config establecer cuit 20168598204
arcli config revisar
```

- **Documentación relacionada:** [Configuración](configuration.md)

### Falta punto de venta

- **Severidad:** frecuente
- **Síntoma:** el flujo corta antes de emitir con un mensaje sobre punto de venta.
- **Causa:** no llegó `puntoVenta` por flags ni por config.
- **Solución:**

```bash
arcli config establecer puntoVenta 3
```

o bien:

```bash
arcli fc -m 1000 --pv 3 --cs --consumidor-final
```

- **Documentación relacionada:** [Configuración](configuration.md), [Referencia del CLI](cli-reference.md)

### El punto de venta no existe o está bloqueado

- **Síntoma:** ARCA rechaza el comprobante por el punto de venta, o `arcli estado` dice que no existe, está bloqueado o dado de baja.
- **Causa:** el punto de venta tiene que estar dado de alta en ARCA para tu CUIT y para factura electrónica por web service.
- **Solución:** `arcli parametros puntos-venta --produccion` lista los habilitados. Guardá uno con `arcli config establecer puntoVenta <numero>`. En testing ARCA no informa puntos de venta y cualquier número sirve.

### Certificado o clave PEM inválidos

- **Severidad:** crítico
- **Síntoma:** error indicando que la ruta apunta a un archivo con formato PEM inválido.
- **Causa:** el archivo existe, pero el contenido no parece un PEM válido.
- **Solución:** hay dos formas, según cómo cargaste el certificado:
  - **Con `arcli certificado` (recomendada):** volvé a cargar el `.crt` que bajaste de ARCA. Valida el archivo antes de guardarlo.

    ```bash
    arcli certificado importar testing.crt
    ```

  - **Si lo hiciste con openssl:** volvé a guardar las rutas correctas.

    ```bash
    arcli config establecer cert.testing /ruta/al/certificado.crt
    arcli config establecer key.testing /ruta/a/la/clave.key
    ```

- **Documentación relacionada:** [Configuración](configuration.md), [Cómo obtener los certificados de ARCA](obtencion-certificados.md)

### Al importar: el certificado no corresponde a la clave

- **Severidad:** a veces
- **Síntoma:** `arcli certificado importar` corta con `El certificado no corresponde a la clave del último pedido` (`CERTIFICATE_KEY_MISMATCH`). No se toca la config.
- **Causa:** el `.crt` se creó en ARCA con otro CSR: uno de un pedido anterior que descartaste con `--reemplazar`, uno armado en otra computadora o uno hecho con `openssl`.
- **Solución:** en ARCA, creá el certificado con el CSR del último `arcli certificado generar` (está en `certificados/<CUIT>/<entorno>.nueva.csr`, junto a la config) y volvé a importar. Si el certificado es de un par que armaste con `openssl`, configuralo con `arcli config establecer cert.<entorno>` y `key.<entorno>`.
- **Si dice que no se pudo leer la clave privada:** la clave existe pero tu usuario no tiene permiso, o la ruta es una carpeta. Revisá los permisos de ese archivo y de su carpeta, y volvé a importar. Vale también para la clave del pedido pendiente (`<entorno>.nueva.key`); si el certificado es de la clave configurada, se importa igual.
- **Documentación relacionada:** [Comando `arcli certificado`](cli-reference.md#comando-arcli-certificado)

### Al importar: otros rechazos del certificado

- **Severidad:** a veces
- **Síntoma:** `arcli certificado generar` o `importar` corta sin tocar la config. El código del JSON dice cuál es:
  - `CERTIFICATE_REQUEST_PENDING` (`generar`): ya hay un pedido de ese entorno sin importar. Si además dice que no se pudo leer su clave, reponé el permiso de ese archivo y de su carpeta: `--reemplazar` no lo arregla.
  - `CERTIFICATE_INVALID`: el archivo no tiene un certificado X.509.
  - `CERTIFICATE_CUIT_MISMATCH`: el certificado es de otro CUIT que el de la config.
  - `CERTIFICATE_EXPIRED`: el `.crt` que querés cargar ya venció.
  - `CERTIFICATE_ENVIRONMENT_UNKNOWN`: ARCLI no reconoce al emisor como una autoridad de ARCA, así que no sabe de qué entorno es.
  - `CERTIFICATE_REPLACE_CONFIRMATION`: ya había otro certificado y, sin terminal o con `--json`, no se puede preguntar.
- **Solución:** importá el certificado del pedido pendiente o descartalo con `--reemplazar`; usá el `.crt` tal como lo bajaste de ARCA, sin abrirlo ni guardarlo con otro programa; bajalo con la clave fiscal del CUIT configurado; si está vencido, generá uno nuevo; si es de ARCA, indicá el entorno con `--testing` o `--produccion`; para reemplazar sin preguntar, sumá `--reemplazar`.
- **Documentación relacionada:** [Comando `arcli certificado`](cli-reference.md#comando-arcli-certificado), [códigos de error](input-output.md#códigos-de-error)

### Certificado por vencer o vencido

- **Severidad:** crítico, si ya venció (antes es un aviso)
- **Síntoma:** a menos de 30 días de vencer cualquiera de los certificados configurados (también el de producción si trabajás en testing), cada comando que va a ARCA empieza con el aviso `El certificado de <entorno> vence el dd/mm/aaaa (en N días)` (o `mañana`, `hoy`) (en stderr; en el modo interactivo, un recuadro debajo de la barra). Si ya venció el del entorno que usás, el comando corta con `Certificado vencido` (`CERTIFICATE_EXPIRED` en el JSON, con `detalles.entorno` y `detalles.vencimiento`) sin llegar a ARCA.
- **Causa:** los certificados de ARCA vencen (por defecto, a los 2 años). Vencido, WSAA rechaza el login, así que no se puede emitir ni consultar en ese entorno.
- **Solución:** renovalo con `arcli certificado generar` (o en el modo interactivo: Configuración → Certificados de ARCA). Arma una clave y un pedido nuevos sin tocar los actuales, así que seguís facturando hasta cargar el certificado nuevo. Subí el CSR en ARCA, bajá el `.crt` y cargalo; si usás un alias nuevo, autorizá de nuevo los servicios web:

```bash
arcli certificado generar --produccion
arcli certificado importar produccion.crt
arcli config revisar
```

Si lo renovaste a mano, también sirve `arcli config establecer cert.produccion /ruta/al/certificado-nuevo.crt`.

Si el aviso o el error dice "El certificado de exportación de <entorno>", es el propio de `wsfex`, que `arcli certificado` no renueva: sacá uno nuevo en ARCA, autorizalo a `wsfex` y cargalo con `arcli config establecer exportacion.cert.<entorno> <ruta>` (y `exportacion.key.<entorno>` si cambió la clave).

- **Documentación relacionada:** [Cómo obtener los certificados de ARCA](obtencion-certificados.md), [Formato de errores](input-output.md#certificado-vencido)

### `config.json` con JSON inválido

- **Severidad:** crítico
- **Síntoma:** cualquier comando falla con `Error de configuración` ("El archivo de configuración tiene JSON inválido y no se puede leer."), con la ruta del archivo en `Ruta` (`detalles.ruta` con `--json`).
- **Causa:** el `config.json` quedó mal escrito, casi siempre por una edición a mano (una coma de más, comillas sin cerrar) o un archivo vacío.
- **Solución:** corregir el JSON a mano en esa ruta, o renombrar el archivo y volver a cargar los datos. ARCLI no lo borra ni lo pisa: lo que tenía sigue ahí para recuperarlo.

```bash
mv "<ruta>" "<ruta>.bak"
arcli config establecer cuit 20168598204
```

Después, el certificado. Si lo tenés con `arcli certificado` (recomendado), está en `certificados/<CUIT>/`, junto al `config.json`: volvé a cargarlo con `arcli certificado importar <ruta>/testing.crt`. Si lo hiciste con openssl, cargá las rutas a mano:

```bash
arcli config establecer cert.testing /ruta/al/certificado.crt
arcli config establecer key.testing /ruta/a/la/clave.key
```

O abrí `arcli` y elegí "Configuración" para la configuración guiada.

- **Documentación relacionada:** [Configuración](configuration.md)

### La configuración guardada tiene datos inválidos

- **Severidad:** crítico
- **Síntoma:** cualquier comando falla con "La configuración guardada tiene un dato inválido", la clave y el motivo (`INPUT_VALIDATION_ERROR` con `--json`). Con un CBU, "El CBU guardado en la config no es válido".
- **Causa:** el `config.json` tiene un valor que ARCLI no acepta, casi siempre por una edición a mano.
- **Solución:** volvé a guardar esa clave o borrala. Con más de una mal, arreglalas de a una: cada `arcli config establecer` o `arcli config eliminar` guarda su cambio y avisa cuáles quedan.

```bash
arcli config establecer cuit 20168598204
arcli config eliminar entorno
```

- **Documentación relacionada:** [Configuración](configuration.md)

### No se pudo abrir, leer o escribir un archivo

- **Severidad:** a veces
- **Síntoma:** "No se pudo abrir .../arcli/config.json: no tenés permiso." o parecido (`UNEXPECTED_ERROR` con `--json`; en el PDF, `PDF_GENERATION_ERROR` en `pdf.error`).
- **Causa:** tu usuario no tiene permiso en ese archivo o carpeta (pasa si alguna vez corriste ARCLI con `sudo`), la ruta es una carpeta y tenía que ser un archivo, o el disco está lleno o es de solo lectura. Si dice que lo está usando otro programa y es `config.json` o `monotributo.json`, otro ARCLI lo tuvo ocupado más de 5 segundos, casi siempre uno pausado con Ctrl+Z.
- **Solución:** revisá la ruta que nombra el error y seguí la sugerencia. No corras ARCLI con `sudo`: deja archivos que después tu usuario no puede leer.
- **Documentación relacionada:** [Códigos de error](input-output.md#códigos-de-error)

## Validación

### Falta un dato obligatorio

- **Severidad:** frecuente
- **Síntoma:** `INPUT_VALIDATION_ERROR` o mensaje como `Falta el dato: monto.`
- **Causa:** falta un dato obligatorio en flags o JSON.
- **Solución:** revisar `ayuda` del comando puntual y completar los campos faltantes.

```bash
arcli fc ayuda
```

- **Documentación relacionada:** [Reglas de validación](validation-rules.md)

### Clave desconocida o tipo incorrecto en el JSON de `--cargar`

- **Severidad:** frecuente
- **Síntoma:** `INPUT_VALIDATION_ERROR` (o `BATCH_VALIDATION_ERROR` en un lote) con `La clave "montototal" no existe: ¿quisiste decir "montoTotal"?` o `"puntoVenta" tiene que ser un número y llegó el texto "3".`
- **Causa:** el JSON trae una clave que ARCLI no conoce (un typo o el nombre de un flag, como `vencimiento` en vez de `vencimientoPago`) o un valor con otro tipo (un número entre comillas, `"true"` en vez de `true`, `null`).
- **Solución:** usá la clave que sugiere el mensaje y escribí los números sin comillas. La lista completa está en [entrada y salida](input-output.md#campos-soportados).

### Se mezclan identidades del receptor

- **Severidad:** frecuente
- **Síntoma:** error pidiendo usar una sola identidad de receptor.
- **Causa:** se combinaron `--cuit`, `--cuil`, `--dni`, `--pasaporte` o `--consumidor-final`.
- **Solución:** dejar una sola forma de identificar al receptor.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md)

### Se mezclan formas de indicar IVA receptor

- **Severidad:** frecuente
- **Síntoma:** error pidiendo usar `--iva-receptor`, `--ir` o un solo `--ir-*`.
- **Causa:** se combinaron varias formas de indicar IVA receptor.
- **Solución:** dejar una sola fuente.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md)

### Un alias y su flag largo llegaron con valores distintos

- **Severidad:** ocasional
- **Síntoma:** `` `--punto-venta` y `--pv` son el mismo dato y llegaron con valores distintos (3 y 4): dejá uno. `` (`INPUT_VALIDATION_ERROR`).
- **Causa:** se pasó un flag y su alias (`--pv` y `--punto-venta`, `--ir` y `--iva-receptor`, `--mda` y `--moneda`, `--vto` y `--vencimiento`…) con datos distintos. Con el mismo dato valen, aunque esté escrito de otra forma (`usd` y `USD`, `hoy` y la fecha de hoy).
- **Solución:** dejar uno de los dos, típicamente el que agregó un script o un alias del shell.
- **Documentación relacionada:** [Flags globales](cli-reference.md#flags-globales)

### Falta la cotización en moneda extranjera

- **Severidad:** frecuente
- **Síntoma:** `Falta la cotización de USD.`
- **Causa:** se pasó `--moneda USD` con `--cm 1`. Sin `--cm`, ARCLI usa la cotización oficial de ARCA.
- **Solución:** pasar `--cm <cotización>` con la acordada, sacar `--cm` para usar la oficial, o `--misma-moneda` si te pagan en dólares.
- **Documentación relacionada:** [Moneda y cotización](validation-rules.md#moneda-y-cotización)

### El comprobante no admite el IVA receptor

- **Severidad:** frecuente
- **Síntoma:** `La factura B no admite IVA receptor "responsable-inscripto". Usá un comprobante letra A.`
- **Causa:** ARCA solo acepta ciertas condiciones IVA para cada letra. Por ejemplo, la `A` es para responsables inscriptos y monotributistas, y la `B` para el resto.
- **Solución:** usar la letra que sugiere el error, o corregir el IVA receptor.
- **Documentación relacionada:** [IVA receptor](validation-rules.md#iva-receptor)

### Consumidor final sin identificar desde $ 10.000.000

- **Severidad:** ocasional
- **Síntoma:** `... de $ 10.000.000 o más requiere identificar al consumidor final.`
- **Causa:** la RG 5700/2025 obliga a identificar al consumidor final desde ese monto.
- **Solución:** reemplazar `--consumidor-final` por `--dni`, `--cuit`, `--cuil` o, si es extranjero y no tiene, `--pasaporte`, manteniendo `--ir-cf`. En el modo interactivo no hace falta: desde ese monto el asistente pide el documento.
- **Documentación relacionada:** [Consumidor final](validation-rules.md#consumidor-final)

### Fecha del comprobante fuera de rango

- **Severidad:** ocasional
- **Síntoma:** `La fecha ... está fuera de rango ...` o `... es futura y cae en otro mes.`
- **Causa:** ARCA solo acepta fechas cercanas a hoy: ±5 días en productos, ±10 en servicios y de −5 a +1 en FCE.
- **Solución:** usar una fecha dentro de la ventana, o no pasar `--fecha` para usar la de hoy.
- **Documentación relacionada:** [Fecha del comprobante](validation-rules.md#fecha-del-comprobante)

### Vencimiento de pago anterior a la fecha

- **Severidad:** ocasional
- **Síntoma:** `El vencimiento de pago (...) no puede ser anterior al ...`
- **Causa:** `FchVtoPago` tiene que ser igual o posterior a la fecha del comprobante. En FCE, también a la de hoy.
- **Solución:** pasar un `--vencimiento` posterior.
- **Documentación relacionada:** [Vencimiento de pago](validation-rules.md#vencimiento-de-pago-fchvtopago)

### Factura FCE sin CBU

- **Severidad:** frecuente
- **Síntoma:** `La factura de crédito electrónica ... requiere el CBU del emisor.`
- **Causa:** ARCA exige el CBU del emisor en toda factura FCE (10168).
- **Solución:** pasar `--cbu <22 dígitos>` o configurarlo una vez con `arcli config establecer cuenta <CBU> [ALIAS]`.
- **Con cuentas guardadas:** si ninguna es la predeterminada (por ejemplo, después de eliminar la predeterminada con varias guardadas), el error lo dice y nombra las cuentas. Elegí una para esa factura con `--cuenta <nombre>` (o la clave `cuenta` de `--cargar`), o la predeterminada con `arcli config establecer cuenta <nombre>`, que conserva su alias, o desde Configuración → Cuentas bancarias en el asistente.
- **Documentación relacionada:** [Crédito electrónico (FCE)](validation-rules.md#crédito-electrónico-fce)

### CBU con el dígito verificador mal

- **Severidad:** ocasional
- **Síntoma:** `El CBU no es válido: no coincide el dígito verificador del bloque de banco y sucursal (los primeros 8 dígitos).` (o `del bloque de la cuenta (los últimos 14 dígitos)`).
- **Causa:** algún dígito del CBU está mal escrito o cambiado de lugar. ARCLI controla los dos dígitos verificadores antes de ir a ARCA.
- **Solución:** copiá el CBU de nuevo desde el home banking o la constancia del banco. El mensaje dice en qué bloque está el error.
- **Si está en la config:** cualquier comando frena con `El CBU guardado en la config no es válido: …` y el bloque que falla. Cambialo con `arcli config establecer cuenta <CBU> [ALIAS]` (sin el alias, se borra el guardado), que corre aunque la config tenga el CBU mal.
- **Documentación relacionada:** [Crédito electrónico (FCE)](validation-rules.md#crédito-electrónico-fce)

### NC/ND: ARCA no tiene el asociado

- **Severidad:** ocasional
- **Síntoma:** `ARCA no tiene la factura B 00003-00099999.` En NC/ND FCE sin `--afecha`: `ARCA no tiene la factura de crédito electrónica ..., así que no se puede tomar su fecha.`
- **Causa:** antes de la vista previa, arcli consulta en ARCA el asociado propio de la nota (A, B, C, FCE y `E`) y no existe en un punto de venta de web service tuyo. En NC/ND FCE, además, ARCA exige la fecha del asociado (10158) y sin `--afecha` arcli la toma de esa consulta. Hasta la 2.5.0, una nota A, B o C con un asociado inexistente se emitía: ARCA testing llega a aprobarla.
- **Solución:** revisar `--ac`, `--apv` y `--ar`: tienen que apuntar a un comprobante tuyo ya emitido (`arcli ultimos <atajo>` lista los últimos). En la `E`, si ARCA no respondió o contestó con un error o sin los datos, la nota frena. En A, B, C y FCE, si ARCA no respondió o contestó con un error, sale el aviso `No se pudo verificar en ARCA …` (o `No se pudo consultar … y el punto de venta … no es de web service`, si es de otro sistema) y la nota se puede emitir igual, pero una nota FCE sin `--afecha` frena: reintentar o pasar la fecha con `--afecha`.
- **Asociado de Comprobantes en línea o de un controlador fiscal (A, B, C y FCE):** si el punto de venta del asociado no es de web service, ARCA no lo tiene para consultar pero lo acepta como asociado. La nota no frena: sale el aviso `No se encontró la factura … en ARCA y el punto de venta … no es de web service`, sin controlar el tope de la NC. Pasá su fecha con `--afecha` (ARCA la exige para controlador fiscal y FactuWeb, error 10211; en NC/ND FCE ARCLI la pide siempre). En el modo interactivo, ingresá el número a mano: el asistente pregunta los datos que no puede copiar. En la 2.5.1 esto frenaba con `ARCA no tiene …`.
- **Documentación relacionada:** [Comprobantes asociados](validation-rules.md#comprobantes-asociados)

### La nota de crédito supera el total de la factura

- **Severidad:** ocasional
- **Síntoma:** `La nota de crédito por $ 150.000 no puede superar el total de la factura C 00003-00000045, de $ 120.000.`
- **Causa:** antes de la vista previa, arcli consulta el asociado en ARCA y la NC es mayor que su total (en la misma moneda). Pasa igual en A, B, C, FCE y `E`. No se emite nada.
- **Solución:** bajar `--monto` (la sugerencia trae el `--monto` para anularla entera) o revisar `--ar` y `--apv`, por si apuntan a otra factura.
- **Documentación relacionada:** [Crédito electrónico (FCE)](validation-rules.md#crédito-electrónico-fce)

### La suma de las alícuotas no coincide con el total

- **Severidad:** ocasional
- **Síntoma:** `La suma de las alícuotas (...) no coincide con lo gravado del monto total (...)`.
- **Causa:** con varias `--alicuota TASA:MONTO`, cada monto lleva el IVA incluido, y la suma más `--exento` y `--nogravado` tiene que dar `--monto`.
- **Solución:** sacar `--monto` (el total se calcula solo) o corregir los montos. En el asistente, la misma pantalla de las alícuotas ofrece **Usar $ X como monto total** (te lleva al monto con la suma escrita para confirmarla) y **Modificar o borrar alícuotas**.
- **Documentación relacionada:** [Varias alícuotas](validation-rules.md#varias-alícuotas-en-un-comprobante)

### Exento o no gravado mayor al total

- **Severidad:** ocasional
- **Síntoma:** `El importe exento más el no gravado no puede superar el monto total.`
- **Causa:** `--monto` es el total del comprobante, y `--exento` y `--nogravado` son partes de ese total.
- **Solución:** pasar en `--monto` el total, incluidos exento y no gravado.
- **Documentación relacionada:** [IVA automático](validation-rules.md#iva-automático)

### `wsfe` no autorizado

- **Severidad:** frecuente, la primera vez
- **Síntoma:** error `WSFE_SERVICE_NOT_AUTHORIZED` ("El certificado no está autorizado para facturar (servicio wsfe).") al facturar o con `ultimos`, `consultar` y `parametros`. Con `estado` es `ARCA_UNAVAILABLE` con el mismo texto.
- **Causa:** sacaste e importaste el certificado, pero falta autorizarlo a facturar en ARCA.
- **Solución:** en testing, WSASS → "Crear autorización a servicio" con el mismo nombre del certificado y el servicio `wsfe`; en producción, el Administrador de Relaciones de Clave Fiscal. Con un solo comprobante no se emitió nada: después de autorizarlo, reintentá igual. En un lote, mirá [El lote se interrumpió a mitad](#el-lote-se-interrumpió-a-mitad).
- **Documentación relacionada:** [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web)

### `wsfecred` no autorizado

- **Severidad:** frecuente, si usás `fce obligado`, `fce estado`, `verificarFce` o notas FCE con `--anulacion`
- **Síntoma:** `El certificado no está autorizado para el servicio wsfecred ...` (ARCA responde `coe.notAuthorized`). En una nota FCE con `--anulacion` sale como aviso en la vista previa y la nota se puede emitir igual.
- **Causa:** el certificado solo tiene autorizado `wsfe`. La consulta del régimen FCE y la del Registro de FCE usan otro servicio.
- **Solución:** crear la autorización para `wsfecred` igual que la de `wsfe`, en WSASS (testing) o en el Administrador de Relaciones (producción). Si no la necesitás, desactivá el chequeo con `arcli config eliminar verificarFce`.
- **Documentación relacionada:** [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web)

### `wscdc` no autorizado

- **Severidad:** frecuente, la primera vez que usás `arcli constatar`
- **Síntoma:** `arcli constatar` falla con `WSCDC_SERVICE_NOT_AUTHORIZED` (`El certificado no está autorizado para el servicio wscdc ...`). Puede venir de WSAA (`coe.notAuthorized`) o de WSCDC, con el error `600` o `601` en `detalles.errores`.
- **Causa:** el certificado solo tiene autorizado `wsfe`. La constatación usa otro servicio.
- **Solución:** crear la autorización para `wscdc` igual que la de `wsfe`, en WSASS (testing) o en el Administrador de Relaciones (producción), con tu CUIT como representado: se constata con tu certificado, no con el del emisor.
- **Documentación relacionada:** [Autorizar el servicio web](certificado-testing-completa.md#3-autorizar-el-servicio-web)

### `ws_sr_constancia_inscripcion` no autorizado

- **Severidad:** frecuente, si usás `arcli padron` o facturás con `--cuit` sin `--ir`
- **Síntoma:** `arcli padron` falla con `El certificado no está autorizado para el servicio ws_sr_constancia_inscripcion ...`. Al facturar no corta: aparece el aviso `No se pudo consultar el padrón de ARCA` y se usa el `ivaReceptor` de la config; sin él, es `INPUT_VALIDATION_ERROR` con `detalles.codigoCausa`.
- **Causa:** el certificado solo tiene autorizado `wsfe`. El padrón usa otro servicio.
- **Solución:** crear la autorización para `ws_sr_constancia_inscripcion` igual que la de `wsfe`. Si no la necesitás, desactivá la consulta con `arcli config establecer consultarPadron false`.
- **Documentación relacionada:** [IVA receptor desde el padrón](cli-reference.md#iva-receptor-desde-el-padrón)

## ARCA

### `dh key too small` en producción

- **Severidad:** a veces
- **Síntoma:** en una versión anterior de ARCLI, los comandos de producción fallan con `dh key too small` o `ERR_SSL_DH_KEY_TOO_SMALL`, con certificado, clave y punto de venta correctos. En testing andan.
- **Causa:** WSFE y WSFEX de producción prefieren un intercambio DHE con una clave de 1024 bits, y OpenSSL la rechaza con `SECLEVEL=2`, el nivel de Debian 13 y otras distros.
- **Solución:** actualizar ARCLI. Si no podés, corré el CLI con `node --tls-cipher-list='DEFAULT:!DHE' "$(which arcli)"` más los argumentos de siempre.
- **Documentación relacionada:** [Arquitectura](architecture.md)

### `coe.alreadyAuthenticated`

- **Severidad:** frecuente
- **Síntoma:** error WSAA con `coe.alreadyAuthenticated`.
- **Causa:** ya existe un ticket válido para ese servicio.
- **Solución:** esperar un par de minutos y reintentar sin cambiar la solicitud.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md), [Limitaciones actuales](limitations.md)

### `Transacción Activa`

- **Severidad:** frecuente
- **Síntoma:** error ARCA con referencia a transacción activa.
- **Causa:** ARCA informa una operación transitoria en curso.
- **Solución:** esperar unos segundos y reintentar antes de modificar el comprobante; si apareció en una consulta, repetir la consulta y no la emisión. Al emitir, se lance o venga en la respuesta (502), sale como `EMISSION_UNCERTAIN`: no reintentes, seguí los pasos de [No se pudo confirmar la emisión](#no-se-pudo-confirmar-la-emisión-emission_uncertain).
- **Documentación relacionada:** [Reglas de validación](validation-rules.md), [Limitaciones actuales](limitations.md)

### No se pudo confirmar la emisión (`EMISSION_UNCERTAIN`)

- **Severidad:** crítico
- **Síntoma:** "No se pudo confirmar la emisión: …" al emitir. Si dice "No se mandó nada: ya está emitida una venta igual…", es [otro caso](#ya-está-emitida-una-venta-igual).
- **Causa:** falló la llamada que emite en ARCA (red, 120 segundos sin contestar, transacción activa) o de lo que contestó no se puede saber si se emitió: una respuesta ilegible o vacía, un resultado aprobado sin CAE, un rechazo con CAE, o un error interno (500, 501 o 502; en la `E`, también 1000) o sin código, sin CAE; el mensaje dice qué contestó. En la `E`, también si ARCA contestó con otro comprobante, porque otro programa ya había usado ese ID de solicitud. ARCA pudo haber autorizado el comprobante y perderse la respuesta. ARCLI ya consultó el número en ARCA y no pudo confirmar que sea el tuyo: el mensaje dice si lo ocupa otro comprobante o si hay que revisarlo; si no dice nada, ARCA no contestó o todavía no lo muestra. También sale si falla o no contesta a tiempo el login que va en la misma llamada que emite, cuando el ticket vence justo antes: no se distingue de la emisión. También sale si cortás dos veces con `Ctrl+C` mientras se espera a ARCA. Si el error es del login previo en WSAA (certificado no autorizado; uno vencido corta antes con `CERTIFICATE_EXPIRED`) o del pedido del último número, no sale este error sino el original: ahí no se emitió nada y alcanza con corregir y reintentar.
- **Solución:** **no lo cargues de nuevo todavía.**
  1. En el asistente, entrá a **comprobantes pendientes**, arriba del menú, y elegilo. En la terminal, corré `arcli pendientes reintentar <id>`, con el id y el entorno que trae la sugerencia del error (también los muestra `arcli pendientes`).
  2. ARCLI lo busca en ARCA. Si ya está emitido, lo guarda con su CAE y listo. Si no existe, te pregunta antes de emitirlo, con el mismo número: ARCA no lo autoriza dos veces.
  3. Si ARCA no contesta, sigue pendiente: probá más tarde. Si ARCA tiene uno que puede ser el tuyo, compará el receptor y el total ([qué hacer](#quedó-un-comprobante-pendiente)).
- **Si no quedó entre los pendientes** (el error dice que no se pudo guardar): anotá el número y corré el `arcli consultar <tipo> <número> --pv <n> --<entorno>` de la sugerencia, con el entorno incluido.
  - Si figura y el receptor y el total son los tuyos, ya está emitido: no lo repitas. Si son de otro, el tuyo no salió con ese número. En la `E`, si figura, ya está emitido.
  - Si dice que no existe (`No existe la factura C N° …`, `VOUCHER_NOT_FOUND`), puede estar llegando tarde: esperá 5 minutos sin emitir nada más en ese punto de venta y consultalo otra vez. Si sigue sin estar, cargalo de nuevo y mirá el número con que sale: si es el mismo, quedó uno solo; si es más alto, consultá el anterior, porque puede ser la misma venta. En la `E` no hace falta esperar: cargala con el mismo `--numero` e `--id-solicitud` de la sugerencia; si el mensaje dice que ARCA contestó con otro comprobante, sin `--id-solicitud`.
  - Con cualquier otro error, por ejemplo sin red, todavía no se sabe: repetí la consulta, no la emisión.
- **Documentación relacionada:** [Comprobantes pendientes](cli-reference.md#comprobantes-pendientes) y [Entrada y salida](input-output.md#emisión-sin-confirmar)

### Quedó un comprobante pendiente

- **Severidad:** ocasional
- **Síntoma:** el asistente muestra **1 comprobante pendiente** arriba del menú, o `arcli pendientes` lista alguno.
- **Causa:** se envió a ARCA y no llegó la respuesta (puede estar emitido), ARCA lo rechazó, o ARCA no contestaba y elegiste dejarlo pendiente (no está emitido). La lista dice qué pasó con cada uno.
- **Solución:** no lo cargues de nuevo: ya tiene todos sus datos. Si se había enviado, ARCLI lo busca en ARCA antes de emitirlo. Si lo facturaste por otro lado, descartalo.

| Qué querés hacer                                      | En el asistente                            | En la terminal                                     |
| ----------------------------------------------------- | ------------------------------------------ | -------------------------------------------------- |
| Emitirlo, o saber si ya salió                         | **Emitir todos**, o elegilo y **Emitirlo** | `arcli pendientes reintentar <id>`                 |
| ARCA tiene uno que puede ser el tuyo, y es otra venta | Elegilo y **Es otra venta, emitirla**      | `arcli pendientes reintentar <id> --es-otra-venta` |
| No emitirlo, o ya lo hiciste por otro lado            | Elegilo y **Descartarlo**                  | `arcli pendientes descartar <id>`                  |

Si ARCA sigue sin contestar, queda en la lista: probá más tarde. Descartarlo no anula nada en ARCA: si ya estaba emitido, ARCLI te lo dice y lo guarda.

- **Documentación relacionada:** [Comprobantes pendientes en el asistente](modo-interactivo.md#comprobantes-pendientes) y [en la terminal](cli-reference.md#comprobantes-pendientes)

### Ya está emitida una venta igual

- **Severidad:** crítico
- **Síntoma:** al cargar de nuevo una venta que había quedado sin confirmar, "No se mandó nada: ya está emitida una venta igual…" (`EMISSION_UNCERTAIN` con `detalles.cae`), o en la terminal la pregunta **¿Es otra venta?**. En un lote, `BATCH_EMISSION_ERROR` con `detalles.ventasIguales`: si `procesados` es `0`, no se mandó ninguna.
- **Causa:** la primera sí se había emitido y se perdió la respuesta. ARCLI la consultó antes de mandar la nueva, la guardó con su CAE y la sacó de los pendientes.
- **Solución:** si es la misma, ya está: usá ese CAE y no la repitas (en un lote, sacala del archivo). Si es otra venta, repetí el comando y sale; en la `E`, sin `--numero` ni `--id-solicitud`. En un lote con `procesados` distinto de `0`, no lo mandes entero: los que ya salieron se emitirían dos veces. Si pasa con `arcli pendientes reintentar` ("Después de cargarlo se emitió una venta igual" o "Cuando lo cargaste había una venta igual pendiente"), sacalo con `arcli pendientes descartar <id>` o, si es otra venta, emitilo con `arcli pendientes reintentar <id> --es-otra-venta`. Si después de decir que es otra venta tampoco sale, es que hay una emitida más: compará también esa.
- **Documentación relacionada:** [Una venta igual que ya está emitida](input-output.md#una-venta-igual-que-ya-está-emitida) y [Reintentar los pendientes](cli-reference.md#reintentar-los-pendientes)

### ARCA o WSAA no contestó a tiempo

- **Severidad:** ocasional
- **Síntoma:** `ARCA no contestó en 30 segundos.`, `WSAA no contestó en 60 segundos.` o, al emitir, `No se pudo confirmar la emisión: ARCA no contestó en 120 segundos.` (o `WSAA no contestó en 60 segundos.`, si era el login de la misma llamada)
- **Causa:** ARCA está lenta o caída, o la conexión se quedó sin respuesta. ARCLI espera cada pedido hasta 30 segundos si es una consulta, 60 si es el login en WSAA y 120 si es la emisión, aunque la respuesta esté llegando de a poco. Son fijos y no se reintenta solo.
- **Solución:** si era una consulta o el login previo, sin ese texto, probá de nuevo en unos minutos; con `arcli estado` ves si ARCA responde. Si estabas emitiendo, podés [dejarlo pendiente](cli-reference.md#dejar-pendiente-lo-que-no-se-llegó-a-mandar) y emitirlo cuando ARCA conteste, sin cargarlo otra vez: contestá que sí a **¿Lo dejamos pendiente?** o sumá `--dejar-pendiente` a `--emitir` (si ARCA contesta, lo emite de verdad). Si estabas verificando una emisión, repetí la consulta y no la emisión. Si dice `No se pudo confirmar la emisión`, **no reintentes**: ARCLI dejó de esperar, pero ARCA pudo autorizarlo igual. Seguí los pasos de [No se pudo confirmar la emisión](#no-se-pudo-confirmar-la-emisión-emission_uncertain). Si solo avisa (régimen FCE, permiso de embarque, rango de la cotización, o una tabla de la `E` que no hace falta para emitir), el comprobante sigue sin ese control. Si la tabla es obligatoria, o vencen dos consultas de la `E` en la misma vista previa, corta antes de emitir. En el asistente, una tabla de la `E` que no contestó a tiempo no se vuelve a esperar en la vista previa del mismo comprobante, y un plazo vencido no cuenta para cortar: elegís **Seguir igual** o **Volver a consultar** (si la tabla es obligatoria, solo **Volver a consultar** o volver a la última pregunta) ([Factura E: no se pudo consultar una tabla de WSFEX](#factura-e-no-se-pudo-consultar-una-tabla-de-wsfex)).
- **Documentación relacionada:** [Códigos de error](input-output.md#códigos-de-error)

### ARCA contestó sin el último número

- **Severidad:** ocasional
- **Síntoma:** `ARCA contestó sin el último número de factura C del punto de venta 3 (sin errores).` al facturar, con `ultimos` o en el asistente, con el código `ARCA_LAST_VOUCHER_ERROR` (en la `E`, `ARCA_EXPORT_ERROR`), `detalles.errores` vacío y exit 1. Al facturar una `E` también puede decir `ARCA contestó sin el último ID de solicitud de WSFEX (sin errores).`
- **Causa:** ARCA contestó el pedido del último número (o, en la `E`, del último ID de solicitud) sin errores, pero sin el número o con algo que no es un entero de 0 en adelante. El 0 sí vale: es un punto de venta sin comprobantes de ese tipo. No hay un mensaje de ARCA para revisar: suele ser un problema pasajero de ARCA. Hasta la 2.6.0 se tomaba como 0: al facturar se pedía el 1 y ARCA lo rechazaba, y `ultimos` decía que no había comprobantes.
- **Solución:** al facturar no se emitió nada: reintentá en unos minutos (en un lote, los anteriores quedaron emitidos, con su CAE: no los repitas). Con `ultimos` o en el asistente, volvé a consultar en unos minutos; si estabas verificando una emisión, **no la reintentes** hasta saber si el comprobante existe. Si se repite, no insistas. En una nota, si el aviso dice `no se pudo consultar si el punto de venta … es de web service`, es por esto: la nota sigue con ese aviso, como cuando no se puede consultar el asociado.
- **Documentación relacionada:** [Códigos de error](input-output.md#códigos-de-error)

### No se pudo consultar un comprobante (`ARCA_VOUCHER_QUERY_ERROR`)

- **Severidad:** ocasional
- **Síntoma:** `ARCA devolvió un error al consultar el comprobante 00003-00000099 y no se sabe si existe: …` (o `una respuesta inesperada`) con `ultimos` o `consultar`, con el asociado de una nota `E` o en el asistente. En la `E` el texto y la sugerencia son los mismos, pero un error de ARCA sale con el código `ARCA_EXPORT_ERROR` (en el asociado de una nota `E` con `--ar` y en la vista previa del asistente, el texto dice `el comprobante asociado`; al elegirlo en el selector del asistente, `el comprobante 00004-…`, como en A, B y C). En una nota A, B, C o FCE sale como aviso, sin ese código: `No se pudo verificar en ARCA …`.
- **Causa:** ARCA contestó la consulta con un error que no es el 602 (el que dice que no existe; en la `E`, el 1020) o con una respuesta inesperada, sin los datos del comprobante (en la `E`, número, tipo de exportación o moneda). Hasta la 2.6.0, `consultar` daba `VOUCHER_NOT_FOUND` y `ultimos` mostraba una lista vacía o incompleta.
- **`El comprobante … existe, con el CAE …, pero ARCLI no pudo leer los datos`** (por ejemplo, sin fecha o, en la `E`, con un tipo de exportación que ARCLI no conoce): ya está emitido, no lo repitas. `ultimos` lo muestra en su lugar, con su número y su CAE, y avisa; las listas del asistente lo saltean con un aviso que lo nombra. Como asociado de una nota A, B, C o FCE, la nota sigue con un aviso de lo que queda sin controlar (una FCE sin `--afecha` frena y pide la fecha); el asistente pide otro o emitirla por comando.
- **Solución:** leer el mensaje de ARCA: si es pasajero, volver a consultar en unos minutos; si no, corregir lo que dice. Si se repite, no insistir. Si estabas verificando una emisión sin confirmar, **no la reintentes** hasta ver si el comprobante existe: se puede duplicar. En una nota A, B, C o FCE, si el punto de venta del asociado no es de web service, el aviso lo dice y la nota sigue: pasá su fecha con `--afecha`.
- **Documentación relacionada:** [Entrada y salida](input-output.md#códigos-de-error)

### El receptor coincide con el emisor

- **Severidad:** ocasional
- **Síntoma:** `El receptor no puede ser el mismo CUIT que emite (...): ARCA lo rechaza (error 10069).` Si llega a ARCA, el error es `Campo DocNro no puede ser igual al del emisor.`
- **Causa:** se está usando el mismo CUIT como emisor y receptor, casi siempre por copiar el CUIT de la config en `--cuit`.
- **Solución:** poné el CUIT de tu cliente. En testing, uno de los CUITs de prueba.
- **Documentación relacionada:** [Identidad del receptor](validation-rules.md#identidad-del-receptor)

### El comprobante excede el tope de tu categoría de Monotributo

- **Severidad:** ocasional, solo monotributistas y no es un rechazo
- **Síntoma:** el comprobante sale aprobado u observado con la observación `10236` ("El monto del comprobante emitido, excede el límite establecido para su categoría de Monotributo") o `10235` ("excede el límite establecido para la categoría máxima de Monotributo"). Con CAEA son la `817` y la `816`; en la `E`, la `15` y la `14`.
- **Causa:** ARCA compara el importe del comprobante con el tope de tu categoría (o de la máxima). No es un rechazo: el comprobante está emitido.
- **Solución:** con la `10236`, tenelo en cuenta para la próxima recategorización. Con la `10235`, ARCA avisa que quedarías excluido del Monotributo y que tendrías que darte de alta en el régimen general: consultalo con tu contador. Los topes de cada categoría están en `arcli monotributo`.
- **Documentación relacionada:** [Rechazos de ARCA por código](#rechazos-de-arca-por-código)

### Observaciones de padrón

- **Severidad:** frecuente
- **Síntoma:** el comprobante aprueba, pero devuelve observaciones como `10217` o `10017`.
- **Causa:** la condición del receptor en el padrón de ARCA:
  - `10217`: el receptor de una factura A está activo como monotributista. ARCA la aprueba con la leyenda "El crédito fiscal discriminado en el presente comprobante solo podrá ser computado a efectos del Procedimiento permanente de transición al Régimen General". En testing sale también con CUITs que no son monotributistas.
  - `10017`: el CUIT del receptor de una factura A no figura activo en el padrón de ARCA.
- **Solución:** no son rechazos: si el comprobante salió `observado`, está emitido. Revisá el receptor con `arcli padron <cuit>` y si le corresponde la letra.
- **Documentación relacionada:** [Limitaciones actuales](limitations.md)

### El receptor no está en los padrones de ARCA

- **Severidad:** frecuente, en testing
- **Síntoma:** el comprobante sale `rechazado` con la observación "… DocNro 20201797064 no se encuentra registrado en los padrones de AFIP …" (código `10015`) y `errores` vacío.
- **Causa:** ARCA no encuentra el documento del receptor. En testing, el padrón de facturación es otro que el de `arcli padron`, y muchos CUITs que este encuentra no están.
- **Solución:** revisar `--cuit`, `--cuil`, `--dni` o `--pasaporte` (o el documento del JSON de `--cargar`). En testing, usar un CUIT de prueba, como `20333333334`, o emitir a consumidor final. No se emitió nada.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md)

### ARCA rechaza por punto de venta

- **Severidad:** frecuente, en producción
- **Síntoma:** el comprobante sale `rechazado` con el error `10005` ("El punto de venta informado debe estar dado de alta y ser del tipo RECE"), y la sugerencia habla de un punto de venta para web service. `arcli estado --produccion` dice que el punto de venta no está habilitado para web service.
- **Causa:** el punto de venta configurado no es de web service. Pasa con los de Comprobantes en línea ("Factura en línea"), Facturador o talonarios manuales. Desde el 1/11/2026, por la RG 5893/2026, ARCA da de alta de oficio un punto de venta "Factura en línea - Monotributo" a los monotributistas que no tienen uno electrónico: ese tampoco sirve para ARCLI.
- **Solución:** `arcli parametros puntos-venta --produccion` lista los habilitados para web service. Si el tuyo no está, creá uno nuevo con sistema de web services en "Administración de puntos de venta y domicilios" y guardalo con `arcli config establecer puntoVenta <numero>`.
- **Documentación relacionada:** [Punto de venta para web service](certificado-produccion-completa.md#punto-de-venta-para-web-service)

### ARCA rechaza la nota FCE de anulación

- **Severidad:** frecuente, en notas FCE con `--anulacion`
- **Síntoma:** la NC o ND FCE con `--anulacion` sale `rechazada` con el error `10154` ("Comprobante electronico autorizado, NO rechazado por el Comprador"). Antes, la vista previa ya avisa que el comprador no rechazó el asociado en el Registro de FCE.
- **Causa:** una nota de anulación solo vale si el comprador rechazó antes el comprobante asociado en el Registro de Facturas de Crédito Electrónica. Si lo recibió y no lo rechazó, o ya lo aceptó, ARCA rechaza la nota. Una nota sobre otra nota FCE siempre es de anulación, así que la nota asociada también tiene que estar rechazada.
- **Solución:** pedile al comprador que rechace el comprobante en el Registro de FCE (en el servicio "Sistema de Cuentas Corrientes de Facturas de Crédito Electrónica MiPyMEs" de ARCA) y volvé a emitir. Si la nota no es una anulación (por ejemplo, un ajuste de precio sobre una factura aceptada), emitila sin `--anulacion`. Un rechazo no emite nada.
- **Documentación relacionada:** [Factura de Crédito Electrónica](fce.md)

### Rechazos de ARCA por código

Cuando ARCA rechaza o deja una observación con alguno de estos códigos, `sugerencias` del JSON (y el panel de la salida humana) dice qué pasó y qué hacer. Los que ARCLI valida antes de enviar (por ejemplo, la ventana de fechas o el IVA receptor por letra) casi nunca llegan a ARCA, pero si llegan, el texto es el mismo.

| Código          | Qué pasó                                                                                                                                                                       | Qué hacer                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `10005`/`11002` | El punto de venta no está habilitado para web service                                                                                                                          | Ver [ARCA rechaza por punto de venta](#arca-rechaza-por-punto-de-venta)                                                                                                                                  |
| `10016`         | El número no es el próximo a autorizar (otro comprobante del mismo tipo y punto de venta se emitió en el medio), o la fecha está fuera del rango o es anterior a la del último | Mirá el último con `arcli ultimos` y reintentá; si emitís varios, de a uno (ver [Limitaciones](limitations.md)). La fecha: [Fecha del comprobante fuera de rango](#fecha-del-comprobante-fuera-de-rango) |
| `10152`         | En productos o FCE, la fecha es futura y cae en otro mes                                                                                                                       | Ver [Fecha del comprobante fuera de rango](#fecha-del-comprobante-fuera-de-rango)                                                                                                                        |
| `10243`         | El IVA receptor no es válido para la letra                                                                                                                                     | Ver [El comprobante no admite el IVA receptor](#el-comprobante-no-admite-el-iva-receptor)                                                                                                                |
| `10154`         | La nota FCE de anulación necesita que el comprador haya rechazado antes el asociado, y no lo rechazó                                                                           | Ver [ARCA rechaza la nota FCE de anulación](#arca-rechaza-la-nota-fce-de-anulación)                                                                                                                      |
| `10174`         | El CBU de la factura FCE no está registrado a nombre del emisor                                                                                                                | Usá un CBU propio registrado en ARCA (`--cbu`, `--cuenta` o la clave `cuenta`)                                                                                                                           |
| `10119`         | La cotización está fuera del rango que acepta ARCA: entre el 2 % y el 500 % de la oficial                                                                                      | Revisá `--cotizacion-moneda` contra `arcli parametros cotizacion <moneda>`                                                                                                                               |
| `10038`         | Con `--misma-moneda`, la cotización enviada ya no es la oficial exacta                                                                                                         | Volvé a emitir: ARCLI consulta la oficial en ese momento                                                                                                                                                 |
| `10017`         | El CUIT del receptor de una A no figura activo en el padrón; el comprobante puede estar aprobado                                                                               | Ver [Observaciones de padrón](#observaciones-de-padrón)                                                                                                                                                  |
| `10217`         | El receptor de una A es monotributista: el crédito fiscal solo se computa por el Procedimiento permanente de transición. El comprobante está aprobado                          | Ver [Observaciones de padrón](#observaciones-de-padrón)                                                                                                                                                  |
| `10069`         | El receptor es el mismo CUIT que emite                                                                                                                                         | Ver [El receptor coincide con el emisor](#el-receptor-coincide-con-el-emisor)                                                                                                                            |
| `10236`/`817`   | El importe del comprobante excede el límite de tu categoría de Monotributo. El comprobante está emitido                                                                        | Ver [El comprobante excede el tope de tu categoría de Monotributo](#el-comprobante-excede-el-tope-de-tu-categoría-de-monotributo)                                                                        |
| `10235`/`816`   | El importe del comprobante excede el límite de la categoría máxima del Monotributo. El comprobante está emitido                                                                | Ver [El comprobante excede el tope de tu categoría de Monotributo](#el-comprobante-excede-el-tope-de-tu-categoría-de-monotributo)                                                                        |

También se reconocen por el mensaje, sin código: receptor igual al emisor (si llega sin el `10069`), `Transacción Activa`, receptor que no está en los padrones (ver [El receptor no está en los padrones de ARCA](#el-receptor-no-está-en-los-padrones-de-arca)), CUIT receptor inexistente y detalle de IVA obligatorio. Si ARCA rechaza con otro código, `sugerencias` pide revisar `errores` y `observaciones`.

- **Documentación relacionada:** [Reglas de validación](validation-rules.md), [Entrada y salida](input-output.md)

### Rechazos de la Factura E por código

Lo mismo para la `E` y sus notas (`fe`, `nce`, `nde`), con los códigos del manual de WSFEX: los de `errores` (de `FEXErr`) y los de `observaciones` (de `Motivos_Obs`). Con CAE, la `E` está emitida: los que piden corregir un dato no se sugieren, porque corregirlo sería emitirla de nuevo, y `sugerencias` dice que no la repitas. Se ven en `observaciones`.

| Código                      | Qué pasó                                                                                                                     | Qué hacer                                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `1535`                      | El número no es el próximo a autorizar para ese tipo y punto de venta, o la fecha es anterior a la de la última              | Ver [Factura E: el número no es el que sigue](#factura-e-el-número-no-es-el-que-sigue)                                            |
| `1510`                      | El punto de venta no es de exportación por web service (en producción, distinto de los de A, B y C)                          | Revisá `--punto-venta` o `puntoVenta` de la config                                                                                |
| `1749`/`2048`               | ARCA no encuentra autorizado el comprobante asociado, o su punto de venta no es de exportación                               | Revisá `--ar`, `--apv` y `--ac` con `arcli consultar`                                                                             |
| `1500`                      | La fecha está fuera de lo que acepta ARCA                                                                                    | Ver [Factura E: la fecha está fuera de rango](#factura-e-la-fecha-está-fuera-de-rango-o-es-anterior-a-la-de-la-última)            |
| `1570`/`1580`               | El CUIT del país no está en la tabla de WSFEX, o no va ni el CUIT del país ni el ID impositivo                               | Revisá `--cuit-pais` o pasá `--id-impositivo`                                                                                     |
| `1590`/`1667`               | La moneda no está en la tabla de WSFEX, o la cotización se aleja de la oficial (el manual pide entre el 2 % y el 400 %)      | Revisá `--moneda` y `--cotizacion-moneda`                                                                                         |
| `1604`                      | Con `--misma-moneda`, la cotización enviada no es la oficial exacta                                                          | Sacá `--cotizacion-moneda`: con `--misma-moneda`, ARCLI usa la oficial                                                            |
| `2053`                      | En servicios, la cotización no es la del día hábil anterior a la fecha (factura) o la del asociado (nota)                    | Sacá `--cotizacion-moneda`; ver [Factura E de servicios](#factura-e-de-servicios-la-cotización-es-la-del-día-anterior)            |
| `1640`/`1641`/`1642`        | Falta el incoterm en una factura de bienes, o la descripción va sin incoterm o pasa los 20 caracteres                        | Usá `--incoterm` (`FOB`, `CIF`, `EXW`, `FCA`…)                                                                                    |
| `1720`/`1730`/`1740`/`1750` | Los permisos de embarque faltan, sobran o no son válidos para el destino                                                     | Ver [Factura E: ARCA no reconoce el permiso de embarque](#factura-e-arca-no-reconoce-el-permiso-de-embarque)                      |
| `1668`                      | En una exportación de bienes, el emisor no está registrado como exportador                                                   | Revisá tu inscripción como exportador; si es un servicio, `--tipo-expo 2`                                                         |
| `2102`/`2105`               | La actividad no está en la tabla de WSFEX o no está activa para el emisor                                                    | Ver [Factura E: la actividad no está en la tabla de WSFEX](#factura-e-la-actividad-no-está-en-la-tabla-de-wsfex)                  |
| `2049`/`2050`/`2051`        | En una nota de servicios, el tipo de exportación, el destino o la moneda no son los del asociado (la moneda puede ser pesos) | Sacá los flags que cambian esos datos: ARCLI los toma del asociado                                                                |
| `2052`                      | En una nota de servicios, la fecha es anterior a la del asociado                                                             | Corregí `--fecha`: desde la del asociado                                                                                          |
| `15`                        | Observación: el importe excede el límite de tu categoría de Monotributo. La `E` está emitida                                 | Ver [El comprobante excede el tope de tu categoría de Monotributo](#el-comprobante-excede-el-tope-de-tu-categoría-de-monotributo) |
| `14`                        | Observación: el importe excede el límite de la categoría máxima del Monotributo. La `E` está emitida                         | Ver [El comprobante excede el tope de tu categoría de Monotributo](#el-comprobante-excede-el-tope-de-tu-categoría-de-monotributo) |
| `17`                        | Observación: la nota de crédito supera el importe del asociado. La nota está emitida                                         | Si el importe era un error, hacé el ajuste o la anulación que corresponda                                                         |

Los códigos de `observaciones` se leen del número con que empieza el motivo y de los que siguen a `;`, `,`, `|` u `Obs` (`14;15`, `Obs 15: …`): el formato real de `Motivos_Obs` no está verificado contra ARCA. Sin código, se reconocen por el mensaje la secuencia (`correlativo`), el punto de venta propio y el del asociado, el CUIT del país, la moneda o la cotización, el incoterm, los permisos y la actividad. Si ARCA rechaza con otro código, `sugerencias` pide revisar `errores` y `observaciones`. Si contesta sin CAE, sin resultado y sin errores (o con un error interno: 500, 501, 502 o 1000), no se sabe si la `E` quedó emitida: sale [`EMISSION_UNCERTAIN`](#no-se-pudo-confirmar-la-emisión-emission_uncertain), que sugiere verificarla con `arcli consultar` antes de reintentar.

- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e), [Entrada y salida](input-output.md)

### Factura E: el número no es el que sigue

- **Severidad:** ocasional, solo si pasás `--numero` a mano
- **Síntoma:** ARCA rechaza la `E` con un error de correlatividad del número.
- **Causa:** WSFEX numera por punto de venta y tipo de comprobante, y el número tiene que ser el siguiente al último autorizado.
- **Solución:** sacá `--numero`: ARCLI consulta el último en ARCA (`FEXGetLast_CMP`) y usa el siguiente. Para ver los últimos, `arcli ultimos fe` (o `nde`, `nce`). Un rechazo no emite nada.
- **Documentación relacionada:** [Referencia del CLI](cli-reference.md#factura-de-exportación-e-wsfex)

### Factura E: la fecha está fuera de rango o es anterior a la de la última

- **Severidad:** ocasional, con `--fecha`
- **Síntoma:** `La fecha del comprobante (...) está fuera de lo que acepta ARCA: del ... al ... (error 1500).`, o ARCA rechaza con el error 1535 una `E` con fecha anterior a la de la última del mismo punto de venta y tipo.
- **Causa:** la `E` y sus notas aceptan de 5 días antes a 5 días después de hoy y, en servicios, no después del fin de mes (error 1500). Además, ARCA controla la secuencia con la fecha: después de una `E` con fecha futura, las siguientes de ese punto de venta y tipo tienen que llevar esa fecha o una posterior (error 1535). La vista previa lo avisa.
- **Solución:** usá una fecha dentro de la ventana; si ya emitiste una con fecha futura, emití las siguientes con esa fecha o una posterior, o esperá a ese día.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e)

### Factura E: la actividad no está en la tabla de WSFEX

- **Severidad:** frecuente, la primera vez que se emite una `E` con actividad
- **Síntoma:** `La actividad 620900 no está en la tabla de actividades de WSFEX y ARCA la rechaza (error 2105).`
- **Causa:** la actividad es opcional (sin `--actividad` ni `exportacion.actividad`, la `E` va sin ella), pero si la informás, ARCA solo acepta los códigos de su propia tabla (`FEXGetPARAM_Actividades`), que **no es la del padrón y es más chica**: por ejemplo, `620900` (servicios de informática N.C.P.) no está; para informática están `620100` (consultores en informática y suministros de programas) y `620300` (consultores en tecnología de la información).
- **Solución:** elegí la que corresponda a tu actividad declarada (el error lista las que empiezan igual y `arcli parametros actividades`, todas) y guardala con `arcli config establecer exportacion.actividad <codigo>`, o pasala con `--actividad`.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e), [Configuración](configuration.md)

### Factura E: el certificado no está autorizado a `wsfex`

- **Severidad:** frecuente, la primera vez
- **Síntoma:** error `WSFEX_SERVICE_NOT_AUTHORIZED` ("El certificado no está autorizado para el servicio wsfex"), incluso con `--previsualizar`, con `ultimos` y `consultar` de `fe`, `nce` y `nde`, y con las tablas de exportación de `arcli parametros`.
- **Causa:** la vista previa ya consulta las tablas de WSFEX, y el certificado no tiene la relación con el servicio `wsfex`.
- **Solución:** autorizá el certificado a `wsfex` igual que a `wsfe` (WSASS en testing, Administrador de Relaciones en producción), o configurá uno propio con `exportacion.cert.*` y `exportacion.key.*`.
- **Documentación relacionada:** [Configuración](configuration.md#certificados-de-exportación-wsfex), [Obtención de certificados](obtencion-certificados.md)

### Factura E: la cotización no es la del día

- **Severidad:** frecuente, casi siempre con la fecha de hoy
- **Síntoma:** aviso `Sin --cm se usa la cotización oficial de ARCA para <moneda> (<valor>), la de aduana del <fecha anterior>: ARCA no publicó la del <fecha>`.
- **Causa:** la `E` usa la cotización de aduana de WSFEX (`FEXGetPARAM_MON_CON_COTIZACION`), que ARCA publica una vez por día. Mientras no sale la de hoy, se usa la última publicada.
- **Solución:** no hace falta hacer nada. Para fijar otra cotización, pasá `--cotizacion-moneda <valor>` (o `--cm`).
- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e)

### Factura E: no se pudo consultar una tabla de WSFEX

- **Severidad:** ocasional, con ARCA con demoras
- **Síntoma:** aviso `No se pudo consultar la tabla de <tabla> de WSFEX (<motivo>): …`, o el error de la consulta.
- **Causa:** esa tabla no respondió. Lo que dice `va sin validar` lo controla ARCA al emitir; el CUIT del país, revisalo vos. Si solo faltan nombres, la vista previa y `--json` muestran los códigos; el PDF sale sin el nombre de la moneda y del tipo de entidad del país, y con el código de la unidad. Si de la tabla sale algo que se emite, o si la conexión falla dos veces en la misma vista previa, corta. En el asistente, un plazo vencido (`ARCA no contestó en 30 segundos`) no cuenta como falla de conexión: no corta.
- **Solución:** con el comando, probá de nuevo en unos minutos. Si tenés que emitir igual, pasá `--cuit-pais`, `--incoterms-desc` y las unidades por código. En el asistente, si falló al preguntar, la pregunta deja escribir el código. Si una tabla no contestó a tiempo, después de la vista previa elegís **Seguir igual** (lo escrito va sin validar) o **Volver a consultar**, que la pide de nuevo y arma otra vista previa; si volvés a la pregunta de esa tabla, también se consulta de nuevo. Si la tabla es obligatoria (la de incoterms sin la descripción, la de CUIT de países sin el CUIT o, en las notas, la de países) y vence o WSFEX contesta con un error, no hay **Seguir igual**: **Volver a consultar** o volver a la última pregunta ([Modo interactivo](modo-interactivo.md#factura-de-exportación-e)).
- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e)

### Factura E: ARCA no reconoce el permiso de embarque

- **Severidad:** ocasional, en exportaciones de bienes
- **Síntoma:** `ARCA dice que el permiso de embarque <permiso> no es válido para el destino <país>: rechazaría el comprobante.` (`INPUT_VALIDATION_ERROR`, con los permisos en `detalles.permisos`), incluso con `--previsualizar`.
- **Causa:** antes de la vista previa, ARCLI consulta cada `--permiso` en ARCA (`FEXCheck_Permiso`) con el país de destino, y ARCA contestó que esa destinación no existe en la Aduana o es de otro destino. No se emitió nada.
- **Solución:** revisá el número del permiso (16 caracteres, como figura en la destinación de la Aduana) y que `--pais-destino` sea el de la mercadería.
- **Si en cambio sale el aviso** `No se pudo verificar el permiso de embarque…`, ARCA no respondió la consulta: el comprobante se puede emitir igual, pero revisá el permiso, porque si es incorrecto ARCA lo rechaza al emitir. En testing ARCA contesta `OK` a cualquier permiso, así que la verificación solo sirve en producción.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e), [Entrada y salida](input-output.md)

### Factura E de servicios: la cotización es la del día anterior

- **Severidad:** frecuente, en servicios (`--tipo-expo 2`, el default) y con `--misma-moneda`
- **Síntoma:** la vista previa trae la cotización del día anterior a la fecha del comprobante, o un aviso `En servicios ARCA exige la cotización de DOL del día hábil anterior…` con la del último día hábil. Con una versión anterior a la 2.5.2, ARCA rechazaba la `E` de servicios con el error 2053 ("Cotizacion informada no valida. (FechaCot utilizada: …)").
- **Causa:** en servicios ARCA exige la cotización del día hábil anterior a la fecha de emisión (error 2053), y con `--misma-moneda` también.
- **Solución:** no hace falta hacer nada: ARCLI ya pide esa. Con `--cotizacion-moneda` en servicios (o con `--misma-moneda`), tiene que ser exactamente esa cotización: si no coincide, ARCLI frena antes con `INPUT_VALIDATION_ERROR` y la que corresponde. Sacá `--cotizacion-moneda`.
- **Documentación relacionada:** [Reglas de validación](validation-rules.md#factura-de-exportación-e)

## Datos locales

Lo que se emite con CAE se guarda en esta computadora, en `datos/` de la carpeta de la config (ver [Datos locales](configuration.md#datos-locales)). Si no se puede guardar, la emisión no cambia: el comprobante está emitido, con el mismo CAE y exit code.

### El comprobante está emitido, pero no se pudo guardar en esta computadora

- **Severidad:** a veces
- **Síntoma:** después del comprobante, un aviso en stderr: "El comprobante está emitido (CAE …), pero no se pudo guardar en esta computadora: … No lo vuelvas a emitir." Con `--json`, el mismo texto en `avisos` y `guardadoLocal: { "guardado": false, "motivo": … }`.
- **Causa:** según `motivo`: `base-tomada` (otro ARCLI la tuvo tomada más de unos 35 s), `solo-lectura`, `disco-lleno`, `danada` (dañada y sin poder reponerse), `version-nueva` (la actualizó un ARCLI más nuevo), `otra-base` (es de otro CUIT o entorno), `ruta-larga` (Windows), `no-disponible` (no se pudo abrir la carpeta, o el CUIT de la config no es válido: el aviso dice cómo corregirlo con `arcli config establecer cuit`), `interrumpido` (cortaste dos veces con Ctrl+C mientras se guardaba: ARCLI se cierra ahí, sin PDF ni el resto del lote) o `inesperado`.
- **Solución:** no lo vuelvas a emitir: está en ARCA. Arreglá la causa (cerrá el otro ARCLI, liberá espacio, actualizá ARCLI) y consultalo con el comando del aviso (`arcli consultar …`): lo trae de ARCA y lo guarda. Lo que emitas después se guarda solo. En un lote, después de la primera falla que no se arregla sola no se vuelve a intentar: el aviso lista todos los que no se guardaron.
- **Documentación relacionada:** [Configuración](configuration.md#datos-locales)

### No se pudo guardar antes de enviar a ARCA, o quedó anotado como pendiente

- **Severidad:** a veces
- **Síntoma:** el comprobante sale bien y un aviso en stderr (con `--json`, también en `avisos`) dice "No se pudo guardar en esta computadora antes de enviar a ARCA: … Se emitió igual." o "El comprobante está emitido (CAE …), pero en esta computadora quedó anotado como pendiente: … No lo vuelvas a emitir."
- **Causa:** ARCLI guarda cada comprobante en `pendientes.db` antes de enviarlo, para no perderlo si se corta algo, y no pudo escribir: otro ARCLI la tuvo tomada más de unos 5 s, el disco está lleno o la carpeta es de solo lectura.
- **Solución:** no lo vuelvas a emitir: está en ARCA. Arreglá la causa para que el próximo quede guardado.
- **Documentación relacionada:** [Configuración](configuration.md#datos-locales)

### No se envió nada: pasó más de 1 minuto desde que se guardó

- **Severidad:** a veces
- **Síntoma:** el error `CANCELLED` (en un lote, `BATCH_EMISSION_ERROR` con `codigoCausa` `CANCELLED`): "No se envió nada de este comprobante a ARCA: pasó más de 1 minuto desde que se guardó en esta computadora."
- **Causa:** la computadora se suspendió justo antes de enviarlo. El número pedido puede haber quedado viejo.
- **Solución:** repetí la emisión. En un lote, solo los de `detalles.sinProcesar`.
- **Documentación relacionada:** [Entrada y salida](input-output.md#cortar-mientras-se-emite)

### `consultar` o `ultimos` avisan que no pudieron leer o guardar en esta computadora

- **Severidad:** a veces
- **Síntoma:** la consulta sale bien y un aviso en stderr (también con `--json`) dice "No se pudo leer lo guardado en esta computadora: …. Se consultó a ARCA." o "Lo que trajo ARCA no se pudo guardar en esta computadora: …".
- **Causa:** la base de `datos/` no se pudo usar, por los mismos motivos que al emitir: otro ARCLI la tiene tomada, el disco está lleno, la carpeta es de solo lectura, la actualizó un ARCLI más nuevo o está dañada.
- **Solución:** los datos que ves son los de ARCA: no hace falta repetir nada. Arreglá la causa y la próxima consulta vuelve a guardar.
- **Documentación relacionada:** [Consultas](consultas.md#comprobantes-emitidos)

### La base está dañada o se perdió algo: volver a una copia

- **Severidad:** ocasional
- **Síntoma:** `arcli datos` muestra una base con "No se puede leer" (con `--json`, `problema` distinto de `null`), o borraste o cambiaste algo que querés recuperar.
- **Causa:** el disco o un corte de luz dañaron la base, o la escribió un sincronizador (ver abajo).
- **Solución:** mirá las copias con `arcli datos copias` (con `--clientes` o `--recibidos` para esas bases) y volvé a una con `arcli datos restaurar <copia>` o `arcli datos restaurar ultima`, con el entorno de esa base (`--testing` o `--produccion`; sin él se usa el de la config) y, para esas bases, `--clientes` o `--recibidos`. Cerrá antes los otros ARCLI. La base actual queda apartada como `….reemplazada-<día>-<hora>.db`, no se borra. Lo que se guardó después de la copia queda solo en la apartada: los comprobantes se vuelven a traer de ARCA con `arcli consultar`, y los recibidos, importando de nuevo el archivo con `arcli comprobantes importar`. Si dice `LOCAL_DATA_ERROR` con motivo `danada`, esa copia también está dañada: probá con otra.
- **Documentación relacionada:** [Datos locales](cli-reference.md#datos-locales)

### La carpeta de datos está en Dropbox, iCloud u otra carpeta sincronizada

- **Severidad:** a veces
- **Síntoma:** avisos de base tomada o dañada sin otro ARCLI abierto, o copias `comprobantes (1).db` que aparecen solas.
- **Causa:** el sincronizador copia la base mientras ARCLI la escribe, o la escriben dos computadoras a la vez. SQLite no se lleva bien con eso.
- **Solución:** dejá la carpeta de la config fuera de la carpeta sincronizada (o no uses `ARCLI_CONFIG_DIR` apuntando ahí). Si querés un respaldo en la nube, subí los archivos de `datos/<CUIT>/<entorno>/copias/` (y los de clientes, en `datos/<CUIT>/copias/`) en vez de la base. Tené en cuenta que los clientes son datos personales de terceros.
- **Documentación relacionada:** [Configuración](configuration.md#datos-locales)

### La base sigue tomada y no hay otro ARCLI a la vista

- **Severidad:** ocasional
- **Síntoma:** después de esperar unos 40 s, el aviso o el error dice que la base la está usando otro ARCLI (`motivo: "base-tomada"`), y no ves otro abierto.
- **Causa:** un ARCLI pausado con Ctrl+Z en otra terminal (o en una computadora suspendida) sigue teniendo la base o su turno: ARCLI no se los saca a un programa vivo. En Windows también puede ser OneDrive o un antivirus que tiene abierto un archivo de la carpeta de datos.
- **Solución:** cerrá ese ARCLI, o retomalo con `fg` en su terminal y dejalo terminar, y probá de nuevo. En Windows, dejá la carpeta de la config fuera de OneDrive y, si el antivirus la revisa, agregala a sus excepciones. Si emitiste, no vuelvas a emitir: consultalo con el comando del aviso.
- **Documentación relacionada:** [Configuración](configuration.md#datos-locales)

### La carpeta de datos está en una carpeta de red (NFS)

- **Severidad:** ocasional
- **Síntoma:** dos computadoras usan la misma carpeta de la config en un disco de red y aparecen bases dañadas o comprobantes que faltan.
- **Causa:** SQLite y el turno de la base bloquean con el sistema de archivos. En NFS sin `lockd` (el servicio de bloqueos) ese bloqueo no llega al servidor: las dos computadoras pueden tener la base, y el turno que la crea o la repone, a la vez. Es el mismo límite que con una carpeta sincronizada.
- **Solución:** que cada computadora tenga su carpeta de la config en un disco propio. Si la carpeta tiene que estar en la red, que la use una sola computadora por vez.
- **Documentación relacionada:** [Configuración](configuration.md#datos-locales)

### Windows: la ruta de la carpeta de datos es demasiado larga

- **Severidad:** ocasional
- **Síntoma:** el aviso dice que la ruta de la carpeta de datos es demasiado larga para Windows (`motivo: "ruta-larga"`).
- **Causa:** la carpeta de la config está muy adentro (por ejemplo, con `ARCLI_CONFIG_DIR`) y la ruta de `datos\<CUIT>\<entorno>\comprobantes.db` pasa el largo que SQLite puede abrir.
- **Solución:** usá una carpeta de la config con una ruta más corta (sin `ARCLI_CONFIG_DIR`, va a la de siempre).
- **Documentación relacionada:** [Variables de entorno](configuration.md#variables-de-entorno)

## Batch

### El lote tiene comprobantes inválidos

- **Severidad:** frecuente
- **Síntoma:** `BATCH_VALIDATION_ERROR` con la lista de ítems inválidos (`#2: Falta el dato: monto.`…). No se emitió ninguno.
- **Causa:** ARCLI valida todo el lote antes de emitir el primero, incluidas las consultas al padrón (IVA receptor desde `--cuit`) y a la cotización oficial.
- **Solución:** corregir esos ítems en el JSON y volver a correr el lote completo. Si el motivo es una consulta a ARCA que no respondió, reintentá en unos minutos: con `--json`, cada ítem de `detalles.comprobantes` trae su `codigo` y `sugerencia` y, si falló una consulta, puede traer `codigoCausa` (por ejemplo, `UNEXPECTED_ERROR` sin red).
- **Documentación relacionada:** [Entrada y salida](input-output.md#validación-y-errores-del-lote)

### El lote se interrumpió a mitad

- **Severidad:** crítico
- **Síntoma:** se ve el resumen del lote con los procesados (cada uno con su PDF, si corresponde) y después `BATCH_EMISSION_ERROR` ("El lote se interrumpió en el comprobante #3…" o "Cortaste el lote con Ctrl+C.").
- **Causa:** la emisión falló a mitad del lote (red, ARCA, transacción activa) o se cortó con `Ctrl+C`.
- **Solución:** **no vuelvas a cargar los que ya se emitieron** (los procesados con CAE; un rechazado no se emitió), porque se duplicarían. Si el JSON trae `sinConfirmar`, el que falló puede haberse emitido igual: resolvelo con `arcli pendientes reintentar <id>`, que lo busca en ARCA y lo emite solo si no salió ([pasos](#no-se-pudo-confirmar-la-emisión-emission_uncertain)). Si no lo trae, no se emitió y está en "Sin procesar" (`sinProcesar`). Armá un lote con los de `sinProcesar`, sin el que quedó pendiente, y reintentá. Los que sacaste en la vista del lote no están en `Sin procesar`: van en la línea `No se emiten porque los sacaste`. Con `--json`, `detalles.codigoCausa` dice por qué se cortó (`UNEXPECTED_ERROR`, por ejemplo, sin red; `CANCELLED`, con `Ctrl+C`). Si el que falló fue por "Transacción Activa", esperá unos segundos.
- **Documentación relacionada:** [Entrada y salida](input-output.md#validación-y-errores-del-lote)

## Terminal

### Los bordes de los paneles se ven como `?` o cuadraditos

- **Severidad:** ocasional, en terminales viejas (como el `cmd` clásico de Windows) o fuentes sin caracteres de caja
- **Síntoma:** los bordes de los paneles muestran `?`, `�` o cuadrados en lugar de líneas.
- **Causa:** la terminal o la fuente no tiene los caracteres de caja Unicode que usa ARCLI (`╒`, `┃`, `╏`, `╓`, `╌`, `┈`, `━`, `▎`…).
- **Solución:** usar una terminal moderna (Windows Terminal, iTerm2, la de VS Code) o activar los bordes y símbolos ASCII con `ARCLI_ASCII=1`. También cambia los símbolos del modo interactivo (`✔`, `❯`, `↑↓`); las tildes y la `ñ` se mantienen.

```bash
ARCLI_ASCII=1 arcli fc -m 1000 --cs --cfinal
```

- **Documentación relacionada:** [Variables de entorno](configuration.md#variables-de-entorno)

### No se pudo escribir toda la salida (`OUTPUT_WRITE_ERROR`)

- **Severidad:** ocasional, crítico al emitir
- **Síntoma:** "No se pudo escribir toda la salida: no queda espacio en el disco." (o un código del sistema, como `EIO`), y el comando sale con `1`, o con `2` si hubo un rechazo. Si lo que falló es stderr, "No se pudieron escribir todos los avisos y errores: …". Con `--json` y stdout roto, `OUTPUT_WRITE_ERROR`, o el error que el comando ya daba con esto en su `sugerencia`. Si solo entró una parte, la salida puede quedar cortada sin ningún aviso.
- **Causa:** la salida va a un archivo en un disco lleno, o la terminal o el archivo dejaron de aceptar escrituras.
- **Solución:** el comando terminó igual lo que hacía (el asistente, en cambio, para: no emite nada más ni genera el PDF si falta preguntar sus datos, y el aviso dice de cuál no se generó: después lo generás con `arcli pdf generar`): si emitió, el aviso dice los números con CAE y el comando para verlos (`arcli ultimos <tipo> --pv <n> --cantidad <n> --<entorno>`), y cuál se quedó sin el PDF que elegiste. **No los vuelvas a emitir.** Liberá espacio y buscalos con ese comando. Si no hay aviso, o hay también un `EMISSION_UNCERTAIN` o un lote cortado con uno sin confirmar, no se sabe: mirá `arcli pendientes` y `arcli ultimos <tipo>` antes de reintentar.
- **Documentación relacionada:** [Entrada y salida](input-output.md#formato-de-errores)

## Acceso directo

### No se encontró el escritorio o la carpeta no existe

- **Síntoma:** "No se encontró el escritorio en …" o "La carpeta … no existe".
- **Causa:** el sistema no informa un escritorio (pasa en servidores o en Linux sin entorno gráfico) o la ruta que indicaste no existe. ARCLI no crea carpetas.
- **Solución:** indicá una carpeta que exista.

```bash
arcli acceso-directo ~/Documentos
```

### Ya existe y no lo creó ARCLI

- **Síntoma:** "… ya existe y no lo creó ARCLI".
- **Causa:** en macOS y Linux ARCLI solo reemplaza el `ARCLI.app` o `ARCLI.desktop` que creó él. En Windows reemplaza `ARCLI.lnk` sin preguntar.
- **Solución:** borrá ese archivo o creá el acceso directo en otra carpeta.

### `DESKTOP_SHORTCUT_ERROR`

- **Síntoma:** "No se pudo crear el acceso directo en …" (solo en Windows).
- **Causa:** el acceso directo `.lnk` lo crea PowerShell. Falla si no tenés permiso de escritura en la carpeta o si PowerShell está bloqueado.
- **Solución:** probá en una carpeta tuya, por ejemplo `arcli acceso-directo %USERPROFILE%\Documents`, o pedile a quien administra la máquina que habilite PowerShell.

### En Linux el escritorio dice que el lanzador no es confiable

- **Síntoma:** al hacer doble clic en `ARCLI.desktop` aparece "lanzador no confiable" o se abre como texto.
- **Causa:** ARCLI lo marca como confiable con `gio`. Si `gio` no está o el escritorio no lo respeta, queda sin marcar.
- **Solución:** clic derecho sobre el ícono y "Permitir ejecutar".

### El ícono dejó de abrir ARCLI

- **Síntoma:** la ventana dice "ARCLI terminó con un error" o se cierra enseguida.
- **Causa:** el acceso directo guarda las rutas de Node y de ARCLI del momento en que se creó. Si después moviste o reinstalaste Node (por ejemplo, con otra versión) o desinstalaste ARCLI, esas rutas ya no existen.
- **Solución:** volvé a crearlo con `arcli acceso-directo`. Reemplaza al anterior.
- **Documentación relacionada:** [Acceso directo](cli-reference.md#acceso-directo)

### El ícono dice "No se encontró ARCLI instalado"

- **Síntoma:** al abrir el ícono aparece "No se encontró ARCLI instalado".
- **Causa:** no hay un `arcli` instalado que el acceso directo pueda abrir. Pasa si lo creaste desde el código fuente (`bun run dev acceso-directo`) sin tener ARCLI instalado, o si cambiaste de versión de Node (por ejemplo con nvm) y ARCLI quedó instalado en la anterior.
- **Solución:** instalalo con `npm install -g arcli` y volvé a abrir el ícono. No hace falta recrear el acceso directo.
- **Documentación relacionada:** [Acceso directo](cli-reference.md#acceso-directo)

## Comprobantes programados

### Un programado no salió solo

- **Mirá** `arcli programadas`: dice si salen solos, cuándo miró ARCLI por última vez y qué pasó con cada uno.
- **"No salen solos":** falta `arcli programadas activar`.
- **"abre … que ya no está" o "no está activa":** se actualizó o se movió Node o ARCLI, o algo sacó la tarea. Corré `arcli programadas activar` de nuevo.
- **"Cuando ARCLI miró por última vez… no se pudo emitir":** dice el motivo. Al arreglarlo, sale en la vuelta que sigue. Si a mano anda y a la tarea le falta conexión, puede ser un proxy definido en `.zshrc` o `.bashrc`, que no le llega.
- **Todavía no son las 8, hora argentina:** solos salen desde esa hora.
- **La computadora estaba apagada o con la sesión cerrada:** sale cuando la abrís, hasta 3 días después y en el mismo mes.
- **Quedó en los pendientes:** ARCA no contestó o lo rechazó, y no se vuelve a mandar solo. `arcli pendientes reintentar`.
- **Salió, pero no viste la notificación:** en macOS aparece a nombre de Editor de Scripts. Permitila con ese nombre en Ajustes del Sistema > Notificaciones.
- **Qué hizo cada vez** está en `programadas/registro.log`, en la carpeta de `arcli config ruta`.

### `SCHEDULED_TASK_ERROR`

- **Qué significa:** el sistema no dejó crear o sacar la tarea que los emite sola. No queda nada a medias, y los programados siguen guardados.
- **En Linux sin systemd:** ARCLI no instala nada y muestra la línea para agregar con `crontab -e`. Con cron no se recupera lo de cuando la computadora estuvo apagada hasta la hora siguiente, y `arcli programadas` sigue diciendo que no salen solos.
- **En Windows,** una política de la empresa puede impedir crear tareas o correr scripts: pedile permiso a quien administra la computadora, o emitilos ese día con `arcli programadas correr`.

### Sacar la tarea a mano

Lo normal es `arcli programadas desactivar`, antes de desinstalar ARCLI. Si ya no lo tenés:

- **macOS:**

  ```bash
  launchctl bootout gui/$(id -u)/com.github.lcsgrz.arcli.programadas
  rm ~/Library/LaunchAgents/com.github.lcsgrz.arcli.programadas.plist
  ```

- **Windows:** abrí el Programador de tareas, entrá a "Biblioteca del Programador de tareas" y eliminá la que empieza con `ARCLI programadas`.
- **Linux:**

  ```bash
  systemctl --user disable --now arcli-programadas.timer
  rm ~/.config/systemd/user/arcli-programadas.{timer,service}
  systemctl --user daemon-reload
  ```

Si la activaste con `ARCLI_CONFIG_DIR`, el nombre termina en un guion y 8 letras o números más.

## PDF

Un error del PDF no deshace la emisión: el comprobante ya tiene CAE. **No lo vuelvas a emitir para obtener el PDF**, porque quedaría duplicado en ARCA. Arreglá la causa y generalo con `arcli pdf generar <tipo> <numero>`. Ver [PDF de un comprobante ya emitido](pdf.md#pdf-de-un-comprobante-ya-emitido).

### `PDF_PLUGIN_MISSING` y `PDF_PLUGIN_INSTALL_ERROR`

- **Síntoma:** ARCLI pide instalar el plugin de PDF, o no lo puede instalar.
- **Causa:** es la versión 2.8 o una anterior. Desde entonces los PDF se generan sin plugin ni navegador.
- **Solución:** actualizá ARCLI ([Instalar](instalar.md)) y generá el PDF con `arcli pdf generar <tipo> <numero>`. Si el plugin había quedado instalado, borralo con `arcli pdf desinstalar`.

### El PDF tiene recuadros en lugar de letras

- **Síntoma:** un aviso dice que el PDF tiene un recuadro en lugar de algunos caracteres.
- **Causa:** la fuente no tiene chino, japonés, árabe ni emojis.
- **Solución:** el comprobante emitido no cambia. Para otro PDF sin recuadros, pasá ese dato de otra forma: `arcli pdf generar <tipo> <numero> --receptor-nombre "…"` (también `--receptor-domicilio` y `--descripcion`).

### `PDF_ISSUER_INCOMPLETE`

- **Síntoma:** "Faltan datos del emisor para el PDF".
- **Causa:** ARCA no guarda el nombre, el domicilio ni el inicio de actividades del emisor, y el PDF los necesita.
- **Solución:** en una terminal, `arcli pdf generar` los pide y los guarda. O cargalos una vez con los comandos que muestra el error:

```bash
arcli config establecer emisor.razonSocial "Tu Nombre o Empresa"
arcli config establecer emisor.domicilio "Calle 123, Ciudad"
arcli config establecer emisor.inicioActividades 1/03/2020
```

### `PDF_GENERATION_ERROR`

- **Síntoma:** "No se pudo generar el PDF".
- **Causa habitual:** no se puede escribir en la carpeta de los PDF, o el logo no es una imagen PNG o JPG de verdad (por ejemplo, un WebP con la extensión cambiada). Si nombra un archivo o una carpeta: ver [No se pudo abrir, leer o escribir un archivo](#no-se-pudo-abrir-leer-o-escribir-un-archivo).
- **Con `arcli pdf generar`:** si dice que el comprobante tiene otros tributos o que está autorizado con CAEA, lo emitió otro sistema y ARCLI todavía no arma ese PDF: pedilo en ese sistema.
- **Solución:** arreglá lo que diga el error y generá el PDF con el comando que lo acompaña. Para seguir sin logo: `arcli config eliminar emisor.logo`.

## Email

Primero mirá cómo está con `arcli email`, y probá con `arcli email probar`. La guía: [Email](email.md).

Si falló al emitir, el comprobante **ya está emitido**: no lo emitas de nuevo. Arreglá la configuración para el próximo y mandá ese PDF desde tu correo.

### No se abrió el borrador

- **Síntoma:** `No se pudo abrir el borrador: …`, o ARCLI dice que quedó abierto y no ves nada.
- **Causa:** no hay un programa de correo elegido en la computadora (en Linux, tampoco anda sin `xdg-open`).
- **Solución:** elegí uno como programa de correo por defecto, o escribí el email desde tu correo y adjuntá el PDF: ARCLI te dice dónde está.

### `EMAIL_AUTH_ERROR`: no aceptó el usuario o la contraseña

- **Síntoma:** `smtp.gmail.com contestó, pero no aceptó el usuario … o su contraseña.`
- **Causa:** en Gmail, casi siempre es la contraseña de la cuenta en lugar de la de aplicación, o cambiaste la de la cuenta y Google borró las de aplicación. En Outlook, Hotmail y Microsoft 365, que Microsoft ya no acepta una contraseña desde otros programas.
- **Solución:** en Gmail, [creá otra](email.md#con-gmail) y escribila con `arcli email configurar`. Con Microsoft, usá una casilla de [otro proveedor](email.md#con-outlook-hotmail-o-microsoft-365).

### `EMAIL_CONNECTION_ERROR`: no se pudo conectar

- **Síntoma:** `No se encontró el servidor …`, `No se pudo conectar con …`, `… no contestó a tiempo` o `No se pudo cifrar la conexión con …`.
- **Causa:** el servidor o el puerto están mal escritos, no hay internet, o la red, un antivirus o el proveedor de internet no dejan salir por ese puerto.
- **Solución:** revisalos con `arcli email`. Si están bien, probá el otro puerto: `arcli config establecer email.puerto 465` (o `587`).

### El servidor no deja entrar con usuario y contraseña

- **Síntoma:** `… no deja entrar con usuario y contraseña, así que no se mandó nada.`
- **Causa:** es un servidor que solo recibe emails, o ese puerto no es para mandar desde otros programas.
- **Solución:** pedile a tu proveedor el servidor y el puerto para mandar (SMTP) desde otros programas.

### `EMAIL_UNCERTAIN`: puede haber salido

- **Síntoma:** `… recibió el email, pero no confirmó si lo mandó.`
- **Causa:** la conexión se cortó, o el servidor dejó de contestar, justo después de recibir el email entero.
- **Solución:** fijate si llegó antes de mandarlo de nuevo. Un comprobante ya emitido se manda con [`arcli email enviar`](email.md#mandar-uno-ya-emitido).

### El certificado del servidor de email no es válido

- **Síntoma:** `El certificado de … no es válido, así que no se le mandó la contraseña.`
- **Causa:** el nombre del servidor no es el que dice su certificado (pasa con el email de un hosting), el certificado venció, o un antivirus revisa las conexiones.
- **Solución:** pedile a tu proveedor el nombre exacto del servidor. ARCLI no tiene cómo saltear este control, a propósito: del otro lado podría haber alguien quedándose con tu contraseña.

### `EMAIL_SEND_ERROR`: no aceptó el email

- **Si dice que no puede mandarlo en este momento**, es pasajero: esperá unos minutos y probá de nuevo. No hace falta otra contraseña.
- **Causa:** muchos servidores solo dejan mandar desde la misma dirección del usuario. También puede ser un destinatario que no existe o el tope de envíos del día.
- **Solución:** revisá el remitente con `arcli email`. Para volver a usar el usuario, `arcli config eliminar email.remitente`.
