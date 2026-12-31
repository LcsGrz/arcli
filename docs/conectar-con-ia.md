[← Volver a la documentación](README.md)

# Conectar ARCLI con Claude u otro programa de IA

Conectás ARCLI una vez y le preguntás a tu programa de IA, en tus palabras, cuánto facturaste o qué dice ARCA de un CUIT. Contesta con lo mismo que ves en ARCLI.

También puede emitir un comprobante, importar los de ARCA, cargar clientes e ítems y cambiar datos de tu configuración, pero **antes ves qué va a hacer y lo confirmás vos**, en un cuadro o [como prefieras](#cómo-confirmás).

Sirve para cualquier programa de IA que abra servidores MCP locales (`stdio`). Están los pasos para [Claude Code](#conectarlo-a-claude-code), [Claude Desktop](#conectarlo-a-claude-desktop) y [ChatGPT](#conectarlo-a-chatgpt); para los demás, [el paso general](#conectarlo-a-otro-programa-de-ia). El resto de la guía usa Claude como ejemplo: [qué está probado](#qué-está-probado).

## Antes de empezar

Necesitás ARCLI [instalado y configurado](instalar.md) en la misma computadora, con tu certificado. Si `arcli estado` anda, está listo.

## Conectarlo a Claude Code

Una sola vez, en la terminal:

```bash
claude mcp add --scope user arcli -- arcli mcp
```

`claude mcp list` tiene que mostrar `arcli` conectado. Para sacarlo, `claude mcp remove arcli`.

## Conectarlo a Claude Desktop

1. En una terminal, pedí dónde están Node y ARCLI. En macOS y Linux:

   ```bash
   which node arcli
   ```

2. En Claude Desktop, abrí Configuración → Desarrollador → Editar configuración (**Settings → Developer → Edit Config**). Te lleva al archivo `claude_desktop_config.json`.
3. Dejá el archivo así, con las dos rutas que te dio la terminal:

   ```json
   {
     "mcpServers": {
       "arcli": {
         "command": "/usr/local/bin/node",
         "args": ["/usr/local/bin/arcli", "mcp"]
       }
     }
   }
   ```

   Si ya tenías otros programas en `mcpServers`, sumá `arcli` al lado, sin borrarlos.

4. Cerrá Claude Desktop del todo (no alcanza con cerrar la ventana) y volvé a abrirlo.

Las rutas van completas porque Claude Desktop puede no encontrar `arcli` por su nombre. Si después cambiás Node o ARCLI de lugar, hay que corregirlas.

## Conectarlo a ChatGPT

Con la aplicación de escritorio. La página web de ChatGPT no puede abrir programas de tu computadora.

1. En una terminal, pedí dónde están Node y ARCLI, como en el primer paso de [Claude Desktop](#conectarlo-a-claude-desktop).
2. En ChatGPT, abrí Configuración → Servidores MCP → Agregar servidor (**Settings → MCP servers → Add server**).
3. Ponele de nombre `arcli`, elegí **STDIO** y completá:
   - el comando, con la ruta de Node;
   - dos argumentos, cada uno en su renglón: la ruta de ARCLI y `mcp`.
4. Guardá y elegí **Restart** para reiniciarlo.

Si usás Codex en la terminal, comparte esa configuración con ChatGPT. También lo podés conectar desde ahí:

```bash
codex mcp add arcli -- arcli mcp
```

ChatGPT puede pedirte permiso para usar una herramienta de ARCLI. Ese permiso no emite nada: después aparece el cuadro con el comprobante, y ahí confirmás.

## Conectarlo a otro programa de IA

Buscá en su configuración dónde se agrega un servidor MCP local (`stdio`) y cargá lo mismo que para Claude Desktop: como comando, la ruta de Node; como argumentos, la ruta de ARCLI y `mcp`. Lo demás de esta guía es igual: donde dice Claude, es tu programa.

## Qué le podés preguntar

| Le preguntás                                                     | Qué mira                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------- |
| "¿Cuánto facturé y cuánto me queda del tope del monotributo?"    | Los 12 meses que cuentan, y si falta algún comprobante  |
| "¿Cuánto facturé en noviembre?"                                  | Los comprobantes guardados de ese período, con su total |
| "Mostrame la Factura C número 12"                                | Ese comprobante, con su detalle                         |
| "¿Qué condición de IVA tiene el CUIT 30-70996581-2?"             | Los datos de ese CUIT en ARCA                           |
| "¿Hasta cuánto puedo facturar en la categoría D?"                | La tabla de categorías del monotributo                  |
| "¿Anda ARCA?"                                                    | Los servidores de ARCA y tu punto de venta              |
| "¿Me quedó algún comprobante pendiente?"                         | Los que no se mandaron o no se sabe si salieron         |
| "¿Qué facturas tengo programadas?"                               | Las que van a salir otro día, y las que se repiten      |
| "¿Qué ítems tengo guardados?"                                    | Tus [ítems](items.md), con su precio y su unidad        |
| "Mostrame cómo quedaría una Factura C de $ 15.000 por servicios" | La vista previa. No la emite                            |

Dos cosas para tener en cuenta:

- **Producción o testing.** Claude lo elige en cada consulta y la respuesta lo dice. Para lo que facturaste de verdad, pedile producción.
- **El resumen puede salir incompleto.** Si hiciste comprobantes fuera de ARCLI, solo vos podés decir que ya están todos importados. Claude no puede: te va a pasar el comando `arcli resumen --todo-importado`, para que lo corras vos.

La vista previa sirve para facturas, notas y recibos A, B y C. La Factura E y la Factura de Crédito Electrónica se hacen con ARCLI.

## Cómo confirmás

Para emitir, programar o guardar algo hace falta tu sí. Elegís cómo lo das:

| Opción                  | Cómo es                                                                             | Para quién                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `dialogo` (por defecto) | Un cuadro corto, en tu programa de IA o en una ventana de ARCLI. Aceptás o rechazás | Para casi todos. Es lo más seguro: el cuadro lo arma ARCLI y lo contestás vos |
| `chat`                  | Tu programa de IA te muestra los datos en la conversación y le contestás que sí     | Si querés ver todo junto, con más detalle, y revisás bien lo que te muestra   |
| `comando`               | Te muestra los datos y el comando completo, y lo corrés vos en la terminal          | Si usás la terminal y no querés que se haga nada desde la IA                  |

```bash
arcli config establecer mcp.confirmacion chat
```

También está en el asistente, en Configuración → Modificar configuración → **Cómo confirmás lo que hace la IA**. Vale desde el próximo pedido, para todo lo que emite o guarda, en testing y en producción, y con cualquiera de tus CUIT. **La IA no la puede cambiar con las herramientas de ARCLI:** la elegís vos.

**Con `chat`, ARCLI no ve la conversación: le cree a la IA que dijiste que sí.** Un programa de IA que se equivoca puede dar por confirmado algo que no confirmaste, y en producción una factura emitida solo se arregla con una nota de crédito. Los datos también te los muestra ella, no ARCLI. Lo que sí controla ARCLI:

- Sin el código que da al mostrar los datos, no se hace nada. Sirve una sola vez, durante 10 minutos y solo para ese pedido.
- Se hace lo que se mostró. Si algo cambió, como la fecha, el precio o la cotización, no se hace y te lo muestra de nuevo.
- Si puede ser la misma venta que otra, te lo pregunta aparte.

Contestá en un mensaje nuevo, después de ver los datos, y con un sí claro. Si querés cambiar algo, decíselo: te los muestra de nuevo, con otro código.

Con `comando`, el que te pasa hace lo mismo que viste. En un comprobante, la terminal te muestra la vista previa y te pregunta antes de emitir, salvo que tengas `emitir true`.

Con `chat` y con `comando` [le llegan más datos](#qué-datos-le-llegan-al-servicio-de-ia) al servicio de IA. Lo que sigue en esta guía describe el cuadro.

## Si facturás con más de un CUIT

Decile con cuál, por su alias o su CUIT: "Haceme una Factura C de $ 15.000 con el estudio" o "¿Cuánto facturó el estudio en noviembre?". Vale para ese pedido y no cambia el que está en uso. También sirve para tus clientes, ítems, pendientes y configuración, que son de cada CUIT. Solo las filas por lista y las preguntas del asistente valen para todos. Si no sabés cuáles tenés, preguntale "¿Con qué CUIT puedo facturar?".

Si no le decís ninguno, usa el que estaba [en uso](configuration.md#varios-cuit) cuando se abrió. Si después lo cambiás con `arcli emisores usar`, sigue con el anterior: cerrá Claude del todo y volvé a abrirlo. Hacé lo mismo después de sumar tu segundo CUIT, para poder elegir.

Antes de emitir o de guardar algo de un CUIT, el cuadro dice con cuál en los primeros renglones: en la pregunta ("¿Emitimos en PRODUCCIÓN con estudio (30-70996581-2) la factura C…?") o, si guarda algo, en el segundo ("Con estudio (30-70996581-2)"). **Revisalo:** un sí vale solo para ese CUIT, aunque le pidas varias cosas a la vez.

Claude no puede cambiar cuál está en uso, ni agregar o eliminar uno: eso lo hacés vos con [`arcli emisores`](cli-reference.md#comando-arcli-emisores).

## Emitir un comprobante

Pedíselo con tus palabras: "Haceme una Factura C de $ 15.000 por servicios a consumidor final, en producción". Si falta un dato, te lo pregunta. También podés dictarle lo que vendiste ("2 remeras a $ 15.000 y el envío a $ 3.500"): los ítems salen en el PDF, el total es su suma y el cuadro dice cuántos son. Si lo tenés entre tus [ítems guardados](items.md), alcanza con nombrarlo ("2 remeras"): el precio sale solo. Después ves un cuadro como este, en tu programa de IA o en una [ventana de ARCLI](#si-tu-programa-de-ia-no-muestra-el-cuadro):

```text
¿Emitimos en PRODUCCIÓN la factura C por $ 15.000?
Para Consumidor final · punto de venta 3 · Servicios
Fecha 18/11/2026 · período 18/11/2026 al 18/11/2026 · vence 18/11/2026

Entorno: PRODUCCIÓN. Es un comprobante de verdad
Comprobante: Factura C
Concepto: Servicios
Punto de venta: 3
Fecha del comprobante: 18/11/2026
Receptor: Consumidor final
Moneda: Pesos argentinos (ARS)
Importe neto: $ 15.000
Importe total: $ 15.000
Servicio desde: 18/11/2026
Servicio hasta: 18/11/2026
Vencimiento del pago: 18/11/2026
```

Revisalo: **en producción no se puede deshacer**, solo ajustar con una nota de crédito. Para emitirlo, en Claude Code aceptá (**Accept**); en los demás programas, marcá **Sí, emitir** y aceptá. Si algo está mal, rechazá (**Decline**). En testing funciona igual, y el cuadro lo dice.

Los tres primeros renglones tienen lo que hace falta para decidir. **En Claude Code ves solo esos**, y los muy largos se cortan. El detalle de abajo, con cada ítem, lo ves en los programas que muestran el cuadro entero.

Antes del cuadro, le pedimos a tu programa de IA que te cuente en el chat qué se va a emitir y qué salió de tu configuración. Eso lo escribe la IA; el cuadro lo arma ARCLI con lo que se le manda a ARCA, y es el único sí que vale, salvo que hayas elegido [confirmar por chat](#cómo-confirmás).

El cuadro es un resumen. Para ver todo, pedíselo antes de emitir ("mostrame el detalle completo"): te muestra cada dato, los avisos y el comando para emitirlo vos en la terminal. Si el cuadro dice **Hay 1 aviso** y no lo ves, rechazá y pedile lo mismo.

- **Se emite lo que viste.** Si mientras tanto cambió algo, como la fecha, la cotización o el precio de un ítem guardado, no se emite y lo confirmás de nuevo.
- **Un sí vale para un comprobante.** No emite varios juntos. Si el pedido llega dos veces, sale uno solo.
- **Si ya hiciste uno igual ese día**, a la misma persona y por el mismo total, el cuadro te pregunta si es otra venta y te dice el número de la que ya hiciste. Aceptá solo si es otra.
- **Si ARCA no llega a contestar**, puede estar emitido o no. Claude no emite otro: [sigue ese](#seguir-un-comprobante-pendiente), que primero se busca en ARCA.
- **Si cerrás el programa mientras se emite**, el comprobante no se pierde: queda guardado en ARCLI o entre los [pendientes](cli-reference.md#comprobantes-pendientes).

### Si tu programa de IA no muestra el cuadro

Algunos programas no muestran cuadros de ARCLI, como el chat de Claude Desktop. Ahí **ARCLI abre su propia ventana**, con el mismo texto y dos botones: **No** y **Sí, emitir**. En Windows los botones son **Cancelar** y **Aceptar**, y el último renglón dice qué hace cada uno. La contestás vos: Claude no la ve ni puede apretarla.

- **No** (en Windows, **Cancelar**) es la opción por defecto. Si la cerrás, no contestás en 10 minutos o cerrás el programa de IA, no se emite nada.
- Algunos programas de IA esperan menos: si cancelan el pedido, la ventana se cierra. Pedíselo de nuevo.
- Si no entra todo, la ventana te dice cuántos datos faltan y dónde verlos. No confirmes: los de un comprobante están en la vista previa que te muestra Claude; los de uno que se programa, se cambia o se cancela, y los de un cambio de precios, en la terminal, con el comando que te pasa, que los muestra y te pregunta antes de hacerlo.
- En Linux hace falta tener `zenity` y que el programa de IA le pase a ARCLI la variable `DISPLAY` o `WAYLAND_DISPLAY`.

Vale también para lo que se guarda, como un cliente o un cambio en la configuración. Si la ventana no se puede abrir, por ejemplo porque entraste por SSH, no se hace nada y Claude te pasa el comando.

### Si no lo confirmás

Si no lo confirmás, no se emite, y Claude te pasa el comando por si lo querés correr vos. En la terminal ves la vista previa y te pregunta, salvo que hayas configurado `emitir true`: ahí emite sin preguntar.

## Programar un comprobante

También puede quedar para otro día, o repetirse todos los meses: "Facturale $ 50.000 a Acme el 5 de enero" o "Facturale el abono a Acme todos los meses, el 5". Ves el mismo cuadro, o la misma [ventana de ARCLI](#si-tu-programa-de-ia-no-muestra-el-cuadro), con el día:

```text
¿Programamos en PRODUCCIÓN la factura C por $ 50.000 para todos los meses, desde el 05/01/2027?
Para Acme SA (CUIT 30-70996581-2) · no sale solo: hay que activarlo · punto de venta 3 · Servicios
Todos los meses desde el 05/01/2027, hasta que lo canceles · período 01/01/2027 al 31/01/2027 · vence 15/01/2027

Ahora: no se emite nada
Sale el: 05/01/2027
Se repite: todos los meses, igual salvo las fechas, hasta que lo canceles
Después: 05/02/2027, período 01/02/2027 al 28/02/2027, vence el 15/02/2027
Después: 05/03/2027, período 01/03/2027 al 31/03/2027, vence el 15/03/2027
Después: 05/04/2027, período 01/04/2027 al 30/04/2027, vence el 15/04/2027
Entorno: PRODUCCIÓN. Es un comprobante de verdad
Comprobante: Factura C
…
```

Revisalo bien: **ese día sale sin volver a preguntarte.** Para dejarlo, en Claude Code aceptá (**Accept**); en los demás programas, marcá **Sí, programarla** (o **Sí, programarla todos los meses**) y aceptá.

- **Si ya hay una igual programada,** el cuadro empieza por eso y te pregunta si es otra venta. Aceptá solo si lo es: si no, salen las dos.
- **Para que salga solo,** tenés que activarlo vos, una sola vez, con [`arcli programadas activar`](cli-reference.md#que-salgan-solos). Claude no puede: te pasa el comando. El cuadro y la respuesta te dicen si sale solo. La computadora tiene que estar prendida.
- **Todavía no está emitido:** no tiene CAE hasta que llega su día. Lo ves con "¿Qué facturas tengo programadas?".
- **Para que no salga,** "Cancelá la factura programada de Acme". El cuadro te muestra cuál es. Si se repite, no sale ninguna más; las que ya salieron no cambian.
- **Para cambiar algo,** "La programada de Acme que sea de 60.000" o "Pasala para el 10". Ves qué cambia, antes y ahora, y hasta que aceptes queda como estaba. Se cambian el importe, los ítems, el receptor, la descripción y los demás datos, el día y si se repite; si se repite, vale para las que siguen. Si el cambio la deja igual a otra, te pregunta si es otra venta. El email al que se manda, y a quién va cuando se manda por email, los cambiás vos, con [`arcli programadas editar`](cli-reference.md#cambiar-uno-programado).
- **En moneda extranjera,** si se repite, lo que aprobás es el total en esa moneda y cada mes va la cotización oficial de ARCA. Una sola lleva la cotización que le digas o, si te pagan en esa moneda, la oficial de ese día.
- **Con ítems guardados,** cada uno sale con el precio de ese día: el total puede cambiar, y el cuadro lo dice en el tercer renglón.
- **No se repiten** las notas.

## Seguir un comprobante pendiente

Si ARCA no contestó, el comprobante queda entre los [pendientes](cli-reference.md#comprobantes-pendientes). Pedile a Claude "¿Qué pasó con la factura que quedó pendiente?". ARCLI la busca en ARCA:

- **Ya estaba emitida:** te da su CAE. No se manda nada.
- **No está emitida:** ves el cuadro con el comprobante y se emite solo si lo confirmás. Si mientras tanto la hiciste por otro lado, no la confirmes.
- **ARCA ya no acepta su fecha:** el cuadro te muestra la que tenía y la de hoy. Para elegir otra, usá el comando que te pasa Claude.
- **Ya hay una emitida que puede ser la misma:** el cuadro pregunta **¿Es otra venta?**, con el número de la que tiene ARCA. Aceptá solo si lo es (fuera de Claude Code, marcando **Es otra venta, emitirla**). Si es la misma, rechazá: Claude te pasa el comando para sacarla de los pendientes. Si está en dólares u otra moneda, o es una Factura de Crédito Electrónica, se resuelve en la terminal, donde ves con qué cotización o vencimiento va. Si además ARCA ya no acepta su fecha, también se termina en la terminal.
- **ARCA sigue sin contestar:** no se sabe. Pedíselo de nuevo en unos minutos.

Con qué fecha va, y si es otra venta, lo contestás vos en el cuadro o, si elegiste [confirmar por chat](#cómo-confirmás), en la conversación.

## Qué le podés pedir que guarde

| Le pedís                                                          | Qué hace                                                                  |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| "Importá el archivo de Mis Comprobantes que está en mi Descargas" | Guarda los comprobantes que falten, siempre en producción. No los duplica |
| "Agendá a Acme SA, CUIT 30-70996581-2, responsable inscripto"     | Agrega el cliente a tu agenda                                             |
| "Cambiale el teléfono a Acme"                                     | Cambia solo ese dato                                                      |
| "Guardá la remera lisa a $ 15.000"                                | Agrega el ítem, para facturarlo por su nombre                             |
| "La remera ahora sale $ 16.500"                                   | Cambia solo ese precio                                                    |
| "Aumentá todos los precios un 8,3% y redondeá a 100"              | Cambia los que están en pesos, todos o ninguno                            |
| "Usá el punto de venta 5"                                         | Cambia ese dato de tu configuración                                       |

Antes de guardar, tu programa de IA te muestra un cuadro con lo que va a cambiar: en un archivo, cuántos comprobantes son nuevos, de qué período y cuántos quedan afuera; en un cliente, un ítem o la configuración, el primer dato que cambia, con el de antes y el nuevo, y cuáles son los otros; al cambiar precios, cuántos ítems, el porcentaje, el redondeo y el primero. Debajo va cada cambio, que en Claude Code no se ve: ahí, pedile antes que te los muestre en el chat. Para guardarlo, en Claude Code aceptá; en los demás, marcá **Sí, lo confirmo** y aceptá.

**Si no lo confirmás, no se guarda nada.** Tampoco si cerrás el cuadro o la [ventana de ARCLI](#si-tu-programa-de-ia-no-muestra-el-cuadro), o si no se puede mostrar ninguno de los dos. En esos casos Claude te pasa el comando, por si lo querés correr vos en la terminal. Si el archivo, el cliente o un precio cambió mientras lo mirabas, tampoco se guarda y hay que pedirlo de nuevo. En Windows, pegalo en PowerShell y no en `cmd`, que lee distinto las comillas.

Si el cuadro falla, algunos programas cortan el pedido: tampoco se guarda ni se emite nada, pero Claude no recibe el comando.

Los clientes y los ítems no se eliminan desde acá: eso, en ARCLI.

Para importar, dale la ruta completa del CSV. Si ARCA te bajó un ZIP, descomprimilo antes. [Cómo bajarlo](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca).

De la configuración se pueden cambiar los datos comunes: punto de venta, concepto, alícuota, moneda, condición de IVA y de venta, tope propio del monotributo, cuándo se hace el PDF, filas por lista, preguntas del asistente, actividad de exportación y tus datos para el PDF. **No se cambian desde acá** los certificados y las claves, el CUIT, las cuentas bancarias, el entorno, emitir sin preguntar ni las carpetas. Eso lo cambiás vos en ARCLI.

## Qué datos le llegan al servicio de IA

Lo que ARCLI contesta queda en la conversación, así que **llega a la empresa del programa de IA que uses**, como cualquier cosa que le escribas.

- **Nunca salen** tu certificado, tu clave, los tickets de ARCA, en qué carpetas están ni tus cuentas bancarias.
- **Si facturás con más de un CUIT**, van el alias, el número y la razón social de cada uno.
- **De tus ítems guardados** van la descripción, el precio, la unidad, el alias y el código.
- **En las listas y los totales** van fechas, números e importes, sin decir de quién es cada comprobante. Si querés los nombres y documentos de tus clientes, pedíselos.
- **Si preguntás por un comprobante o un CUIT puntual, o pedís una vista previa**, sí van el nombre, el documento y el domicilio que tenga.
- **Lo que muestra el cuadro o la ventana para confirmar** lo ves vos. A Claude le llega el resultado: de lo que emitiste, el CAE, el número y los importes, con el documento de tu cliente; de un pendiente que seguiste, también puede ir su nombre; del cliente o del ítem que guardaste, sus datos; de un archivo importado, cuántos comprobantes entraron y los números de los que no.
- **Si elegiste [confirmar por `chat` o con `comando`](#cómo-confirmás)**, le llega además, aunque no lo confirmes, todo lo que mostraría el cuadro:
  - de un comprobante, también uno pendiente o programado: el nombre, el documento y el domicilio de tu cliente, los ítems, los importes y las fechas;
  - de un cliente, un ítem o un dato de la configuración que cambiás: lo que tenía antes y lo nuevo;
  - de un archivo de comprobantes recibidos: los avisos, que pueden nombrar a quien te los hizo.

  Los números de tus cuentas bancarias van tapados también ahí.

- Lo que vos escribís en el chat, como el nombre de un cliente, también le llega.

ARCLI no le manda nada por su cuenta: contesta solo cuando Claude le pregunta.

## Límite conocido

El límite es de esta conexión, no de tu computadora. Un asistente que además puede usar la terminal, como Claude Code, puede correr `arcli fc --emitir` por su cuenta, igual que cualquier otro comando. Claude Code te pide permiso antes, pero [se puede configurar](https://code.claude.com/docs/en/hooks) para que conteste solo. Eso también vale para el cuadro de confirmación, también el de emitir: protege de un error de la IA, no de una computadora configurada para contestarlo sola. También puede cambiar con un comando cómo se confirma, igual que el resto de tu configuración. Y si elegís `chat`, ARCLI no tiene forma de saber si el sí lo diste vos. Revisá qué le dejás hacer.

## Qué está probado

- **Claude Code en macOS:** lo probamos conversando: cuánto se facturó, los datos de un CUIT, el resumen, una vista previa y emitir, aceptando y rechazando. Las demás consultas, con un programa de prueba y un ARCA simulado.
- **Importar, clientes, ítems y configuración:** con un programa de prueba, confirmando, rechazando y sin cuadro. Todavía no lo probamos conversando con Claude.
- **Emitir:** con un programa de prueba y un ARCA simulado: confirmando, rechazando, sin cuadro, con pedidos repetidos y cerrando el programa a mitad. Aceptar y rechazar, también conversando con Claude Code.
- **Elegir el CUIT:** con un programa de prueba y un ARCA simulado, también con pedidos a la vez. Todavía no lo probamos conversando con Claude.
- **Seguir un pendiente:** con un programa de prueba y un ARCA simulado. Todavía no lo probamos conversando con Claude.
- **Programar y cancelar:** con un programa de prueba y un ARCA simulado. Todavía no lo probamos conversando con Claude.
- **Confirmar por `chat` o con `comando`:** con un programa de prueba y un ARCA simulado, en todas las herramientas que emiten o guardan. Todavía no lo probamos conversando con Claude.
- **Claude Desktop en macOS:** emitir en testing, conversando, con la ventana de ARCLI: confirmando, rechazando y cerrando el programa con la ventana abierta.
- **ChatGPT en macOS:** emitir en testing, conversando. Codex en la terminal, todavía sin probar: el comando sale de [su documentación](https://learn.chatgpt.com/docs/extend/mcp.md).
- **Windows y Linux:** todavía sin probar, tampoco la ventana de ARCLI.
- **Otros programas de IA:** los que abren servidores MCP locales (`stdio`) usan el mismo comando, `arcli mcp`. Todavía sin probar.

El detalle de cada herramienta, en la [referencia](cli-reference.md#conexión-con-ia). Si preferís que tu asistente emita con la terminal, [mirá cómo](formas-de-uso/con-ia.md).
