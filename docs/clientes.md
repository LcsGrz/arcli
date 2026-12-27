[← Documentación](README.md)

# Clientes

Una agenda de tus clientes en esta computadora: documento, razón social, condición de IVA, domicilio, emails y notas. Se maneja con `arcli clientes` y funciona sin certificado ni conexión, salvo para completar los datos desde el padrón. Para facturarle a un cliente guardado, `--cliente` (ver [abajo](#facturar-a-un-cliente-guardado)). En el asistente, en **Clientes** y en "¿A quién le facturás?" (ver [En el asistente](#en-el-asistente)).

```bash
arcli clientes agregar --cuit 30-54668997-9 --nombre "ACME S.A." --alias acme
arcli clientes                    # la lista
arcli clientes acme               # buscar por nombre, alias, documento o email
arcli clientes ver acme           # la ficha y sus últimos comprobantes
arcli clientes editar acme --email compras@example.com
arcli clientes eliminar acme
arcli clientes --exportar clientes.xlsx  # para abrirlos en Excel
```

## Agregar

Lo mínimo es la razón social (`--nombre`) o el documento (`--cuit`, `--cuil` o `--dni`). Lo demás es opcional:

- `--alias`: un nombre corto para encontrarlo (`acme`). No puede ser solo números. No es el `--alias` del CBU de la FCE.
- `--nombre-fantasia`, `--domicilio`, `--telefono`, `--contacto` y `--notas`.
- `--email`: se repite para guardar varios.
- La condición de IVA, con los mismos flags que al facturar: `--iva-receptor` (o `--ir`) con su valor, o un atajo como `--ir-ri` o `--ir-cf`.
- Un cliente del exterior va sin documento, con `--pais-destino` y, si los tenés, `--cuit-pais` y `--id-impositivo`. `--pais-destino` es el código de ARCA del país (`212` para Estados Unidos) o su nombre: con el código no se conecta a nada; con el nombre consulta la tabla de países en ARCA, como `arcli fe`, y necesita el certificado. Cargado por nombre, la ficha muestra el país con su nombre, "Estados Unidos (212)"; por código, solo el código.

```bash
arcli clientes agregar --dni 30123456 --nombre "Juan Pérez" --ir-cf --email juan@example.com
arcli clientes agregar --nombre "Globex Corp." --alias globex --pais-destino 212 --id-impositivo 98-7654321
arcli clientes agregar --nombre "Globex Corp." --alias globex --pais-destino "Estados Unidos"
```

**Valores habituales.** Lo que casi siempre le facturás, para no repetirlo: con `--cliente` se usa si no escribís otra cosa. Van con los mismos valores que al facturar:

- A un cliente de acá: `--concepto`, `--descripcion`, `--alicuota`, `--moneda`, `--condicion-venta` y `--cuenta` (la cuenta bancaria de la FCE).
- A uno del exterior: `--descripcion`, `--moneda`, `--tipo-expo`, `--idioma`, `--incoterm` y `--forma-pago`.

```bash
arcli clientes agregar --cuit 30-54668997-9 --nombre "ACME S.A." --alias acme --ir-ri --concepto servicios --alicuota 21 --condicion-venta Contado
arcli clientes agregar --nombre "Globex Corp." --alias globex --pais-destino 212 --moneda DOL --idioma 2 --incoterm FOB
```

Se ven en la ficha (`clientes ver`), en "Valores habituales". Un valor de la otra familia (`--incoterm` a un cliente de acá) es un error.

**La cuenta bancaria habitual.** `--cuenta <nombre|CBU>` elige una de las cuentas guardadas en la config (ver [Configuración](configuration.md)) y guarda su nombre, en minúsculas: `--cuenta Galicia` o `--cuenta` con el CBU de galicia guardan `galicia`. Una que no está guardada es `INPUT_VALIDATION_ERROR`, con las guardadas, y el cliente no se guarda. Al facturarle una FCE con `--cliente` va esa cuenta en lugar de la predeterminada; en las demás facturas no se usa. La ficha marca una que ya no está guardada (`bna (ya no está guardada)`); el `--json` trae solo el nombre. Si después eliminás esa cuenta de la config, `config eliminar cuenta` (y Eliminar en Configuración > Cuentas bancarias del asistente, antes de confirmar) te avisa a qué clientes les quedó y el cliente la conserva: facturarle una FCE es un error que lo dice, hasta que le elijas otra (`arcli clientes editar acme --cuenta nacion`) o se la saques con `--sin-cuenta`.

**El padrón.** Con `--cuit`, en producción y con `consultarPadron` prendido (ver [Configuración](configuration.md#al-facturar)), completa la razón social, la condición de IVA y el domicilio que no escribiste: lo que escribiste gana. Si el padrón no contesta o el certificado no tiene el servicio, lo guarda igual y te avisa. En testing no se consulta, porque sus datos son de prueba y la agenda es la misma para los dos entornos. `--sin-padron` lo saltea.

No puede haber dos clientes con el mismo documento ni con el mismo alias. Tampoco dos del exterior con el mismo país y el mismo ID impositivo o, si no lo tienen los dos (lo tiene uno solo o ninguno), el mismo nombre; con ID impositivo en los dos, otro ID es otro cliente.

**Uno que ya está guardado.** Si agregás un cliente que ya tenés (el mismo documento o, del exterior, el mismo país y el mismo ID impositivo o, si no lo tienen los dos, el mismo nombre), en una terminal te dice "Ese cliente ya está guardado como ACME S.A.", muestra lo guardado y lo nuevo lado a lado, solo con lo que cambia, y pregunta **¿Querés actualizarlo?**:

- **Sí, actualizarlo con lo nuevo** pasa todo lo distinto. Lo que no escribiste queda como estaba y los emails nuevos se suman a los guardados.
- **Elegir qué datos actualizar** te deja marcar cuáles pasan, incluidos los que el guardado no tenía.
- **No, dejarlo como está** no cambia nada (y no es un error).

Si lo nuevo no trae nada distinto, lo dice y no pregunta. Con `--json` o sin terminal (un script) no pregunta: da `CLIENT_ALREADY_EXISTS` y sugiere `arcli clientes editar` con cómo nombrarlo (a uno del exterior sin alias, por su id). El alias de otro cliente sigue siendo ese error, también en una terminal.

## Buscar y ver

`arcli clientes` lista primero los que usaste, del más reciente al más viejo, y después el resto por razón social. Con un texto, filtra por razón social, nombre de fantasía, alias, documento (con o sin guiones) o email, sin importar tildes ni mayúsculas.

`arcli clientes ver <cliente>` muestra la ficha. `<cliente>` es su alias, su documento (con o sin guiones) o su id. Si no está, `CLIENT_NOT_FOUND` sugiere hasta 3 parecidos.

Debajo de la ficha salen sus últimos 5 comprobantes guardados en esta computadora, buscando por su documento y por los que le facturaste con `--cliente` (así aparecen también sus facturas E): los que emitiste o consultaste con ARCLI en el entorno de la config (o el de `--testing` o `--produccion`). Lo emitido por fuera de ARCLI no está. Si la base de comprobantes no se puede leer (dañada, tomada), la ficha sale igual, sin ellos y con un aviso.

## Facturar a un cliente guardado

`--cliente <alias|documento>` factura a un cliente de la agenda sin escribir su documento, condición de IVA, nombre ni domicilio. En A, B y C, sin razón social, el nombre del receptor es su nombre de fantasía. Lo busca como `clientes ver`: por alias, documento (con o sin guiones) o id.

```bash
arcli clientes agregar --cuit 30546689979 --alias acme --ir-ri
arcli fc --cliente acme -m 15000 --cs
```

- **Dónde:** `fa`, `fb`, `fc` (y `factura a|b|c`), FCE, recibos, notas por período, `fe` y `nce`/`nde` sin asociado. En una nota sobre un comprobante asociado no va: el receptor sale de ese comprobante.
- **Lo escrito gana:** flags > `--cargar` > cliente guardado > config. `arcli fc --cliente acme --receptor-domicilio "Otra 123"` usa ese domicilio y lo demás de `acme`. Con `--cuit`, `--cuil`, `--dni`, `--pasaporte` o `--consumidor-final` son dos receptores: error.
- **Sus valores habituales:** también por debajo de lo escrito y por encima de la config. `arcli fa --cliente acme -m 1210` usa su concepto y su alícuota; `arcli fa --cliente acme -m 1210 --alicuota 10.5`, esa alícuota y su concepto. En una C la alícuota habitual no se usa y te avisa: la C no discrimina IVA. En una FCE va su cuenta habitual, salvo que escribas `--cuenta` o `--cbu` (`--alias` solo cambia el alias); si ya no está guardada es un error, no la predeterminada.
- **El padrón:** manda lo guardado y no se consulta. Solo si falta la condición de IVA o no sirve para la letra (un consumidor final en una A), en producción y con `consultarPadron`, la trae del padrón. Si falta y el padrón no la trae (o no se consulta: en testing o con `consultarPadron` apagado), va la de la config. Si no sirve para la letra y el padrón no trae una, nunca se reemplaza por la de la config: es un error que dice con qué comprobante va (`arcli fa --cliente acme`) o que pases la condición con `--ir-*`.
- **La E:** con un cliente del exterior, `arcli fe --cliente globex` completa nombre, domicilio, país, CUIT del país e ID impositivo (otro `--pais-destino` descarta el CUIT del país y el ID impositivo), y sus valores habituales de la E (descripción sin ítems, moneda, tipo, idioma, incoterm y forma de pago) en lo que no escribas. Con una moneda habitual, una `cotizacionMoneda` de `--cargar` sin `codigoMoneda` (que sería la del dólar) no va: va la oficial de su moneda. Un cliente con documento argentino se factura con `fa`, `fb` o `fc`, y uno del exterior no va en `fa`, `fb` ni `fc`.
- **En un lote:** la clave `cliente` de cada comprobante de `--cargar`, o `--cliente` para todos (ver [Lotes y JSON](lotes-y-json.md)). Si uno no está, no se emite ninguno.
- **Lo emitido:** queda vinculado al cliente (`clientes ver` lo muestra), anota su último uso (por eso la lista lo pone primero) y, con `--json`, sale con `clienteGuardado`. En la E guarda además el nombre del país como lo trajo ARCA, así la ficha dice "Estados Unidos (212)" aunque se haya cargado por código.
- Si la agenda no se puede leer, no se emite: `LOCAL_DATA_ERROR` con cómo volver a una copia. En la `E`, hasta la 3.0, `--cliente` se toma como el nombre del receptor, con un aviso.

La E pide el domicilio: si el cliente no lo tiene guardado, va por flag.

```bash
arcli fe --cliente globex --receptor-domicilio "1 Main St, Springfield" --item "Servicios|1|1500" --actividad 620100
```

Con un cliente guardado, el comando equivalente del asistente usa `--cliente` y solo los flags de lo que cambiaste a mano (ver [En el asistente](#en-el-asistente)).

## Guardar el receptor al facturar

Para no cargarlo dos veces, el receptor de lo que emitís se puede guardar en la agenda, solo si ARCA lo autorizó (con CAE): con `--guardar-cliente [alias]` al final del comando, la clave `guardarCliente` de `--cargar` o, en el asistente, respondiendo **Sí, guardarlo** a "¿Guardamos a ACME S.A. como cliente para la próxima?". Uno con pasaporte todavía no se guarda.

```bash
arcli fc --cuit 30711111111 --ir-ri -m 15000 --cs --emitir --guardar-cliente=acme
```

Guarda lo que usó el comprobante: documento, condición de IVA y, si estaban, nombre y domicilio (en la `E`, nombre, domicilio, país, CUIT del país e ID impositivo). Si ya es un cliente (por su documento o, en la `E`, por el mismo país y el mismo ID impositivo o, si no lo tienen los dos, el mismo nombre y, si los dos los tienen, el mismo domicilio y CUIT del país), no cambia sus datos (salvo sumarle el CUIT del país o el ID impositivo si no los tenía), lo avisa, vincula lo emitido y anota su último uso; con `--json`, `clienteGuardado` trae `nuevo: false`. Los detalles del flag y del lote están en [Guardar el cliente](cli-reference.md#guardar-el-cliente), y los de la pregunta del asistente en [Modo interactivo](modo-interactivo.md#guardar-el-receptor-como-cliente). Para que el asistente no lo pregunte más: **No volver a preguntar**, o `arcli config establecer asistente.ofrecerGuardarCliente no`.

## Editar

`arcli clientes editar <cliente>` cambia solo lo que pases, con los mismos flags de agregar (salvo `--sin-padron`: editar solo consulta el padrón con `--padron`):

- `--email` reemplaza la lista entera.
- `--sin-alias`, `--sin-nombre-fantasia`, `--sin-domicilio`, `--sin-email`, `--sin-telefono`, `--sin-contacto` y `--sin-notas` vacían ese dato.
- `--sin-concepto`, `--sin-descripcion`, `--sin-alicuota`, `--sin-moneda`, `--sin-condicion-venta`, `--sin-cuenta`, `--sin-tipo-expo`, `--sin-idioma`, `--sin-incoterm` y `--sin-forma-pago` le sacan ese valor habitual.
- `--padron` vuelve a traer del padrón la razón social, la condición de IVA y el domicilio, y pisa lo guardado. Si el padrón falla, no cambia nada.
- `--pais-destino` con otro país borra el CUIT del país anterior, que es de ese país, y lo avisa; pasá `--cuit-pais` con el del país nuevo si lo tiene. El ID impositivo no cambia.

```bash
arcli clientes editar acme --telefono "11 4444-5555" --sin-notas
arcli clientes editar acme --padron --produccion
```

Si otro ARCLI cambió el mismo cliente mientras tanto, no se pisa lo suyo: `CLIENT_CHANGED`, y lo volvés a editar.

## Eliminar

`arcli clientes eliminar <cliente>` muestra quién es y pregunta "¿Lo eliminamos?", con "No" marcado: un Enter de más no elimina nada. Sin terminal o con `--json` no se puede preguntar: hace falta `--confirmar`, o sale `CLIENT_DELETE_CONFIRMATION` sin tocar nada.

```bash
arcli clientes eliminar acme --confirmar
```

Se vacían sus datos y deja de aparecer en la lista. Lo emitido no cambia.

## En el asistente

`arcli` sin argumentos tiene **Clientes** en el menú principal, entre Consultas e Ítems, con lo mismo que los comandos ([Modo interactivo](modo-interactivo.md#clientes)):

- **Buscar un cliente:** la lista, los que usaste primero, que se filtra escribiendo como `arcli clientes <texto>`. Al elegir uno, la ficha de `clientes ver` y qué hacer: **Emitir una factura a este cliente** (la E, si es del exterior), **Editar** (cada dato con su valor y, aparte, sus valores habituales; **✓ Listo**, al pie, guarda y muestra la ficha con el pie GUARDADO) o **Eliminar** (pregunta con "No" marcado).
- **Agregar un cliente:** el documento (o "Del exterior, sin documento"), el padrón con CUIT en producción, el alias (propuesto desde la razón social, `acme-sa`; vacío, sin alias) y "¿Agregás más datos?" para el resto, también los **Valores habituales**. Un documento que ya está guardado lo dice apenas lo escribís: con CUIT y el padrón, compara lo guardado con lo que trae ARCA y pregunta si lo actualizás; sin padrón, ofrece editar el guardado o dejarlo. Uno del exterior que ya está se compara al final, con lo cargado (ver [Modo interactivo](modo-interactivo.md#clientes)).
- **Agregar desde tus comprobantes:** los receptores de lo que emitiste (los comprobantes guardados del entorno) que todavía no son clientes, del que tiene más comprobantes al que tiene menos. Solo los que se pueden guardar: con CUIT, CUIL o DNI, o una E con el nombre del cliente. Marcás uno o varios y se guardan con los datos de su último comprobante (en la E, con el nombre del país); lo que no marcás no se guarda. En producción consulta el padrón como al agregar uno; si no responde, lo dice una vez y guarda los demás con los datos de su comprobante. `Ctrl+C` a mitad deja guardados los anteriores. Sin comprobantes, o con todos ya como clientes, lo dice. No tiene un comando: cada uno se agrega con `arcli clientes agregar`.

Al facturar (A, B, C, FCE, recibos y notas por período), **Cliente guardado** aparece arriba de "¿A quién le facturás?" si hay alguno que sirva para la letra (en la A y la FCE, los que tienen CUIT; los del exterior, nunca). Elegir uno carga su documento, su condición de IVA, su nombre y su domicilio, y no pregunta el número ni la condición; todo se cambia desde "No, editar datos". Si su condición no va en esa letra, lo dice con la misma regla que `--cliente` y volvés a la lista. Si escribís a mano un documento que ya está guardado, pregunta "Es tu cliente ACME S.A. ¿Usamos sus datos?". En la E, la pregunta del cliente lista los del exterior: elegir uno carga domicilio, país, CUIT del país e ID impositivo. Sus valores habituales llegan precargados y se cambian antes de emitir sin tocar lo guardado (ver [Un cliente guardado](modo-interactivo.md#un-cliente-guardado)).

El comando equivalente usa `--cliente` y solo lo que cambiaste a mano (también un valor habitual que cambiaste, como `--moneda ARS` si el cliente factura en dólares): `arcli fa -m 1210 --cs --cliente acme --ir responsable-monotributo …`. Pegado en otra computadora hace falta la misma agenda. Lo emitido queda vinculado y anota el último uso, como con el flag. Si cambiás el receptor por otro CUIT, ya no es ese cliente: el comando vuelve a los datos escritos; lo mismo con uno sin documento al que le cargás el DNI del consumidor final (`--cliente` y `--dni` son dos receptores). En la E, otro domicilio, país, CUIT del país o ID impositivo sigue siendo el cliente, con esos flags sumados (otro país descarta su CUIT del país y su ID, que se vuelven a preguntar); vaciar un dato guardado, en cambio, lo desvincula, porque `--cliente` no lo puede vaciar. Si su país guardado no está en la tabla de ARCA, lo avisa y lo preguntás. En Consultas, "Datos de un CUIT" ofrece **Guardarlo como cliente** con lo que trajo el padrón o, si ya está, **Ver el cliente**.

Después de emitir a un receptor escrito a mano, el asistente ofrece guardarlo (ver [Guardar el receptor al facturar](#guardar-el-receptor-al-facturar)).

**Exportar tus clientes** los guarda en un Excel, un CSV o un JSON, como `arcli clientes --exportar` ([qué lleva](input-output.md#el-archivo-de---exportar)).

Si la agenda no se puede leer, el asistente lo avisa una vez, con cómo volver a una copia, y seguís cargando el receptor a mano. El menú Clientes no pide el certificado: lo pide recién al emitir o al consultar el padrón.

## Dónde quedan y privacidad

Son datos personales de tus clientes. ARCLI los guarda en una sola base para los dos entornos, `datos/<CUIT>/clientes.db`, dentro de la carpeta de la config (ver [Datos locales](configuration.md#datos-locales)), con permisos solo para tu usuario en macOS y Linux. No salen de esta computadora: no van a ARCA, salvo el CUIT que se consulta en el padrón, ni a los logs ni a `--bruto`. Con el [email configurado](email.md), el asistente propone el de la ficha al mandar un comprobante: solo sale de esta computadora si lo mandás. Y si [conectás un programa de IA](conectar-con-ia.md#qué-datos-le-llegan-al-servicio-de-ia), le llega lo que le preguntes o le pidas guardar.

- **Copias:** la base entra en las copias diarias, que quedan 7 días (ver [Datos locales](cli-reference.md#datos-locales)). Un cliente eliminado sigue en esas copias hasta que se borran, y en las 2 de antes de actualizar ARCLI hasta que haya otras más nuevas.
- **Carpetas sincronizadas:** si la carpeta de la config está dentro de iCloud, OneDrive, Dropbox o similar, tus clientes y sus copias se suben a la nube. `arcli datos` te dice dónde está.
- Para volver a una copia de la agenda: `arcli datos restaurar ultima --clientes`. En la misma base están los [ítems](items.md): también vuelven a como estaban en la copia.

## JSON

Todos aceptan `--json`. El formato de cada uno está en [Entrada y salida](input-output.md#clientes-clientes).
