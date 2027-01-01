[← Volver a la documentación](README.md)

# Comandos y flags

Todos los comandos de ARCLI. Cada uno tiene su ayuda en la terminal: `arcli <comando> --ayuda`.

## Facturar

Un atajo por comprobante: `arcli fc` es lo mismo que `arcli factura c`. Cada uno lleva a su página, con todas sus opciones.

<!-- arcli: atajos -->

| Familia                       | A                                            | B                                            | C                                            | E                                       |
| ----------------------------- | -------------------------------------------- | -------------------------------------------- | -------------------------------------------- | --------------------------------------- |
| `factura`                     | [`fa`](comprobantes/factura-a.md)            | [`fb`](comprobantes/factura-b.md)            | [`fc`](comprobantes/factura-c.md)            | [`fe`](comprobantes/factura-e.md)       |
| `nota-credito`                | [`nca`](comprobantes/nota-credito-a.md)      | [`ncb`](comprobantes/nota-credito-b.md)      | [`ncc`](comprobantes/nota-credito-c.md)      | [`nce`](comprobantes/nota-credito-e.md) |
| `nota-debito`                 | [`nda`](comprobantes/nota-debito-a.md)       | [`ndb`](comprobantes/nota-debito-b.md)       | [`ndc`](comprobantes/nota-debito-c.md)       | [`nde`](comprobantes/nota-debito-e.md)  |
| `factura-credito-electronica` | [`fcea`](comprobantes/fce-a.md)              | [`fceb`](comprobantes/fce-b.md)              | [`fcec`](comprobantes/fce-c.md)              | –                                       |
| `nota-credito-electronica`    | [`ncea`](comprobantes/nota-credito-fce-a.md) | [`nceb`](comprobantes/nota-credito-fce-b.md) | [`ncec`](comprobantes/nota-credito-fce-c.md) | –                                       |
| `nota-debito-electronica`     | [`ndea`](comprobantes/nota-debito-fce-a.md)  | [`ndeb`](comprobantes/nota-debito-fce-b.md)  | [`ndec`](comprobantes/nota-debito-fce-c.md)  | –                                       |
| `recibo`                      | [`ra`](comprobantes/recibo-a.md)             | [`rb`](comprobantes/recibo-b.md)             | [`rc`](comprobantes/recibo-c.md)             | –                                       |

¿No sabés cuál? [¿Qué comprobante me toca?](comprobantes/README.md)

## Ver lo que facturaste

Ninguno emite nada.

| Comando                                 | Qué hace                                                                                                                         |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `arcli comprobantes [tipo]`             | Los de un día, un mes, un año o entre dos fechas, con su total y para exportar ([cómo](consultas.md#comprobantes-de-un-período)) |
| `arcli comprobantes importar <archivo>` | Sumar lo que hiciste en la web de ARCA ([paso a paso](consultas.md#importar-lo-que-facturaste-en-la-web-de-arca))                |
| `arcli comprobantes --recibidos`        | Los que te hicieron otros, importados de ARCA ([paso a paso](consultas.md#comprobantes-recibidos))                               |
| `arcli libro-iva`                       | Los archivos de ventas del Libro IVA Digital de un mes ([cómo](consultas.md#libro-iva-digital))                                  |
| `arcli cierre`                          | Lo de un mes en una carpeta: la lista, los PDF y el Libro IVA, y qué falta ([cómo](consultas.md#cierre-de-mes))                  |
| `arcli ultimos <tipo>`                  | Los últimos emitidos de un tipo                                                                                                  |
| `arcli consultar <tipo> <número>`       | El detalle de un comprobante emitido                                                                                             |
| `arcli pdf generar <tipo> <número>`     | El PDF de uno ya emitido ([PDF](pdf.md#pdf-de-un-comprobante-ya-emitido))                                                        |
| `arcli email enviar <tipo> <número>`    | Mandar uno ya emitido, con su PDF ([email](email.md#mandar-uno-ya-emitido))                                                      |
| `arcli whatsapp <tipo> <número>`        | Abrir el chat del cliente con el mensaje escrito y el PDF copiado, para pegarlo ([WhatsApp](whatsapp.md))                        |

## Si se cortó al emitir

No la cargues de nuevo sin mirar antes. [Qué hacer, paso a paso](consultas.md#si-se-cortó-al-emitir).

| Comando                               | Qué hace                                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `arcli pendientes`                    | Los que no se sabe si se emitieron y los que dejaste para después. No emite. Se exportan con `--exportar` |
| `arcli pendientes reintentar [id...]` | Los consulta en ARCA y **emite** los que no salieron, después de preguntarte                              |
| `arcli pendientes descartar <id...>`  | Los saca de la lista, si no están emitidos. No emite                                                      |
| `arcli programadas`                   | Los que programaste con `--programar`, de todos tus CUIT. No emite                                        |
| `arcli programadas ver <id>`          | Uno entero, con lo que se va a emitir. No emite                                                           |
| `arcli programadas editar <id>`       | Cambia un dato, como el importe o el día, después de preguntarte. No emite                                |
| `arcli programadas cancelar <id>`     | Lo cancela, para que no salga. No emite                                                                   |
| `arcli programadas correr`            | **Emite** los que tocan hoy, sin volver a preguntar                                                       |
| `arcli programadas activar`           | Deja una tarea que los **emite** sola el día que toca, después de preguntarte                             |
| `arcli programadas desactivar`        | Saca esa tarea. No emite, y los programados quedan                                                        |

## Consultar en ARCA

No emiten nada.

| Comando                              | Qué hace                                                     |
| ------------------------------------ | ------------------------------------------------------------ |
| `arcli padron <cuit>`                | Nombre, domicilio y condición IVA de un CUIT                 |
| `arcli fce obligado <cuit>`          | Si un receptor está obligado a recibir FCE                   |
| `arcli fce estado`                   | Si aceptaron o rechazaron tus FCE, y las que te hicieron     |
| `arcli constatar <tipo> <pv-número>` | Si un comprobante que recibiste existe en ARCA y coincide    |
| `arcli estado`                       | Si ARCA responde y tu punto de venta está habilitado         |
| `arcli parametros [tabla]`           | Tablas de ARCA: puntos de venta, monedas, cotización, países |
| `arcli monotributo`                  | Las categorías, con sus topes y cuotas                       |
| `arcli resumen`                      | Cuánto facturaste y cuánto te queda del tope (experimental)  |

Con ejemplos, en [consultas](consultas.md).

## Preparar

Se usan una vez, o cada tanto.

| Comando                | Qué hace                                                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `arcli temas`          | Elegir los colores de ARCLI: listar, probar y usar un tema ([temas](configuration.md#temas-de-colores))   |
| `arcli emisores`       | Tus CUIT: sumar otro, elegir con cuál facturar o eliminarlo ([varios CUIT](configuration.md#varios-cuit)) |
| `arcli config`         | Guardar valores por defecto y revisar si está todo listo ([configuración](configuration.md))              |
| `arcli certificado`    | Pedir el certificado de ARCA y cargarlo ([certificado de testing](certificado-testing.md))                |
| `arcli clientes`       | La agenda de clientes de esta computadora ([clientes](clientes.md))                                       |
| `arcli items`          | Lo que vendés siempre, con su precio ([ítems](items.md))                                                  |
| `arcli datos`          | Lo guardado en esta computadora, sus copias y cómo volver a una                                           |
| `arcli email`          | Configurar y probar el email desde el que manda ARCLI ([email](email.md))                                 |
| `arcli pdf`            | Con qué versión se generan los PDF ([PDF](pdf-en-corto.md))                                               |
| `arcli planilla`       | Crear una planilla para hacer varias facturas juntas ([planilla](lotes-y-json.md#desde-una-planilla))     |
| `arcli acceso-directo` | Un ícono para abrir ARCLI con doble clic                                                                  |
| `arcli mcp`            | Conectar ARCLI con Claude u otro programa de IA ([conectar](conectar-con-ia.md))                          |
| `arcli completado`     | Autocompletado con Tab en bash, zsh o fish                                                                |

## Ayuda

| Comando             | Qué hace                                                                         |
| ------------------- | -------------------------------------------------------------------------------- |
| `arcli interactivo` | El [asistente](formas-de-uso/asistente.md) paso a paso; también con `arcli` solo |
| `arcli ejemplos`    | Ejemplos listos para copiar de todos los comprobantes                            |
| `arcli ayuda`       | Todos los comandos; `--ayuda` en cualquiera                                      |

## Al ejecutar

Sirven en casi todos los comandos.

| Flags                           | Qué hacen                                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--previsualizar` \| `--emitir` | Solo la vista previa, o emitir sin preguntar. Sin ninguno, vista previa y pregunta                               |
| `--revisar`                     | Revisa el comprobante o el lote, sin emitir ni preguntar                                                         |
| `--dejar-pendiente`             | Al emitir, si ARCA no contesta, lo guarda para después; si contesta, se emite                                    |
| `--programar <fecha>`           | Lo deja aprobado para ese día; sale solo con `arcli programadas activar`, o al correr `arcli programadas correr` |
| `--repetir mensual`             | Con `--programar`, sale todos los meses hasta que lo canceles. No va en notas                                    |
| `--testing` \| `--produccion`   | El entorno, si no es el de la config                                                                             |
| `--json` \| `--bruto`           | Salida en JSON para scripts e IAs; `--bruto` suma la respuesta cruda de ARCA                                     |
| `--debug`                       | Cuenta en stderr qué hace ARCLI, sin datos privados, para reportar un problema                                   |

Todos los flags en un solo lugar, con sus valores y reglas, en la [referencia completa del CLI](cli-reference.md).
