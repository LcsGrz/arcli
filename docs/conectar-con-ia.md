[← Volver a la documentación](README.md)

# Conectar ARCLI con Claude

Conectás ARCLI una vez y le preguntás a Claude, en tus palabras, cuánto facturaste o qué dice ARCA de un CUIT. Contesta con lo mismo que ves en ARCLI.

Desde esta conexión se consulta y se arman vistas previas. **No se emite, no se importa y no se cambia tu configuración.** Para emitir, usá ARCLI como siempre.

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

## Qué le podés preguntar

| Le preguntás                                                        | Qué mira                                                |
| ------------------------------------------------------------------- | ------------------------------------------------------- |
| "¿Cuánto facturé y cuánto me queda del tope del monotributo?"       | Los 12 meses que cuentan, y si falta algún comprobante  |
| "¿Cuánto facturé en noviembre?"                                     | Los comprobantes guardados de ese período, con su total |
| "Mostrame la Factura C número 12"                                   | Ese comprobante, con su detalle                         |
| "¿Qué condición de IVA tiene el CUIT 30-70996581-2?"                | Los datos de ese CUIT en ARCA                           |
| "¿Hasta cuánto puedo facturar en la categoría D?"                   | La tabla de categorías del monotributo                  |
| "¿Anda ARCA?"                                                       | Los servidores de ARCA y tu punto de venta              |
| "Armame una Factura C de $ 15.000 por servicios a consumidor final" | La vista previa. No la emite                            |

Dos cosas para tener en cuenta:

- **Producción o testing.** Claude lo elige en cada consulta y la respuesta lo dice. Para lo que facturaste de verdad, pedile producción.
- **El resumen puede salir incompleto.** Si hiciste comprobantes fuera de ARCLI, solo vos podés decir que ya están todos importados. Claude no puede: te va a pasar el comando `arcli resumen --todo-importado`, para que lo corras vos.

La vista previa sirve para facturas, notas y recibos A, B y C. La Factura E y la Factura de Crédito Electrónica se hacen con ARCLI.

## Qué datos le llegan al servicio de IA

Lo que ARCLI contesta queda en la conversación, así que **llega a la empresa del programa de IA que uses**, como cualquier cosa que le escribas.

- **Nunca salen** tu certificado, tu clave, los tickets de ARCA, en qué carpetas están ni tus cuentas bancarias.
- **En las listas y los totales** van fechas, números e importes, sin decir de quién es cada comprobante. Si querés los nombres y documentos de tus clientes, pedíselos.
- **Si preguntás por un comprobante o un CUIT puntual**, sí van el nombre, el documento y el domicilio que tenga.
- Lo que vos escribís en el chat, como el nombre de un cliente, también le llega.

ARCLI no le manda nada por su cuenta: contesta solo cuando Claude le pregunta.

## Límite conocido

El límite es de esta conexión, no de tu computadora. Un asistente que además puede usar la terminal, como Claude Code, puede correr `arcli fc --emitir` por su cuenta, igual que cualquier otro comando. Claude Code te pide permiso antes, pero [se puede configurar](https://code.claude.com/docs/en/hooks) para que conteste solo. Si le diste permiso para todo, no hay un cuadro que te frene: revisá qué le dejás hacer.

## Qué está probado

- **Claude Code en macOS:** lo probamos conversando en testing: cuánto se facturó, los datos de un CUIT, el resumen y una vista previa. Le pedimos que emitiera y no emitió. Las demás consultas, con un programa de prueba y un ARCA simulado.
- **Claude Desktop, Windows y Linux:** todavía sin probar. Los pasos salen de la [documentación de MCP](https://modelcontextprotocol.io/docs/develop/connect-local-servers).
- **Otros programas de IA:** los que abren servidores MCP locales (`stdio`) usan el mismo comando, `arcli mcp`. Sin probar.

El detalle de cada herramienta, en la [referencia](cli-reference.md#conexión-con-ia). Si preferís que tu asistente emita con la terminal, [mirá cómo](formas-de-uso/con-ia.md).
