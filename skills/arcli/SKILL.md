---
name: arcli
description: Facturar en ARCA (ex AFIP, Argentina) y responder sobre lo facturado con ARCLI. Usala cuando la persona quiera hacer una factura, un recibo o una nota de crédito o débito, programarla o que se repita todos los meses, ver un comprobante o un CAE, saber cuánto facturó o cuánto le queda del tope del monotributo, bajar e importar sus comprobantes de Mis Comprobantes, o sacar el certificado de ARCA, aunque no nombre ARCLI.
---

# ARCLI

ARCLI factura en ARCA desde la computadora de la persona. Ella pide en sus palabras: los comandos los corrés vos, y le contás el resultado sin jerga. Pedile que escriba un comando solo cuando tiene que confirmar algo en su terminal o cargar una contraseña.

## Antes de usarlo

1. **Cómo hablarle a ARCLI.** Si tenés las herramientas de `arcli mcp` (`resumen`, `comprobantes`, `emitir_comprobante`…), usalas. Si no, la terminal. Lo que las herramientas no cubren (Factura E, FCE, PDF, certificado) va por la terminal; si no tenés, dale el comando a la persona.
2. **La referencia.** Antes de emitir o de guardar algo, leé <https://arcli.com.ar/llms.txt>: tiene las reglas, los flags, las recetas y los errores. Para los flags de la versión instalada, `arcli <comando> --json --ayuda`.
3. **Si está listo.** `arcli config revisar --json`. Si `arcli` no existe, la instalación está en <https://arcli.com.ar/empezar/instalar/>. Si falta el certificado, seguí [certificado.md](referencias/certificado.md).

## Reglas que no se saltean

- **Nunca emitas sin que la persona haya visto la vista previa de ese comprobante y lo haya confirmado.** Un sí vale para un comprobante. Si cambia cualquier dato, mostrá la vista previa de nuevo.
- **Decí siempre si es producción o testing.** Lo que factura de verdad es `--produccion`; `--testing` son pruebas sin validez fiscal. En producción, una factura emitida no se borra: se compensa con una nota de crédito.
- **Una emisión en duda no se repite** (`EMISSION_UNCERTAIN`, o `emitido` con `no-se-sabe`): puede estar emitida. Seguila con `reintentar_pendiente` o, en la terminal, con la receta "La emisión quedó en duda" de llms.txt. Con qué fecha va y si es otra venta lo decide la persona.
- **Uno programado no está emitido, y está bien** (`programada: "si"`, o `estado: "programado"`): sale el día que toca. No lo emitas ni lo programes de nuevo. Que salgan solos (`arcli programadas activar`) lo decide ella: decile que hace falta, y no lo corras sin que te lo pida.
- **Nunca pidas la clave fiscal ni la escribas por la persona,** y no automatices la web de ARCA: la guiás y ella hace los clics. Tampoco le pidas contraseñas por el chat, ni abras o muestres archivos `.key`.
- Si falta un dato de un comprobante, preguntalo: no lo inventes.
- **Cómo se confirma lo elige la persona** (`mcp.confirmacion`): no lo cambies. Si una herramienta contesta `espera-confirmacion`, mostrale todos los datos y esperá su sí en un mensaje nuevo antes de repetirla con `codigoConfirmacion`; lo que dijo antes no cuenta. Con `por-comando`, pasale el comando y no lo corras vos.
- Si ARCLI o el cuadro de confirmación no lo hizo, no se hizo: no lo consigas por otro camino.
- En la terminal, usá siempre `--json`, el entorno y, al facturar, `--previsualizar` o `--emitir`. No corras `arcli` sin nada más ni `arcli interactivo`: son asistentes con preguntas.

## Pedidos de siempre

Para lo facturado y los comprobantes reales, producción: sumá `--produccion --json`.

| La persona pide                     | Terminal                                                    | Herramienta              |
| ----------------------------------- | ----------------------------------------------------------- | ------------------------ |
| "¿Cuánto facturé?" (mes, año)       | `arcli comprobantes --periodo <p>`                          | `comprobantes`           |
| "¿Cuánto me queda del tope?"        | `arcli resumen`                                             | `resumen`                |
| "Mostrame la factura C 12"          | `arcli consultar fc 12`                                     | `consultar_comprobante`  |
| "No sé el número, la última a Acme" | `arcli comprobantes --cliente acme --periodo año`           | `comprobantes`           |
| "Pasame el PDF"                     | `arcli pdf generar fc 12`                                   | no hay                   |
| "¿Qué categorías hay?"              | `arcli monotributo`                                         | `categorias_monotributo` |
| "¿Anda ARCA?"                       | `arcli estado`                                              | `estado_arca`            |
| "¿Quedó algo pendiente?"            | `arcli pendientes`                                          | `pendientes`             |
| "Facturale todos los meses, el 5"   | `arcli fc … --programar <fecha> --repetir mensual --emitir` | `emitir_comprobante`     |
| "¿Qué tengo programado?"            | `arcli programadas`                                         | `programadas`            |
| "Que la programada sea de 18.000"   | `arcli programadas editar <id> --monto 18000 --emitir`      | `editar_programada`      |
| "Cancelá la que tenía programada"   | `arcli programadas cancelar <id>`, con `--confirmar`        | `cancelar_programada`    |
| "¿A cuánto tengo la remera?"        | `arcli items remera`                                        | `items`                  |
| "Aumentá los precios un 10%"        | `arcli items aumentar 10`, con `--confirmar` si dijo que sí | `cambiar_precios`        |

- **Cuánto facturó:** `--periodo` acepta `hoy`, `ayer`, `semana`, `mes`, `mes-pasado`, `año`, `11/2026` o `2026`. Solo cuenta lo guardado en esta computadora: preguntá si también facturó en la web de ARCA o con otro programa y, si es así, primero [importá](referencias/importar-emitidos.md). Con `completo` en `false`, decí que puede faltar y qué falta.
- **Tope del monotributo:** con `completo` en `false` no hay resto, y no lo calcules vos. Que ya está todo importado lo afirma ella. En enero, febrero, julio y agosto cuenta el período cerrado: `--anterior`.

### Armar una factura

1. Juntá importe (total, con IVA) o lo que vendió (si está en `items`, el precio sale de ahí), si son productos o servicios, a quién y su condición de IVA. En servicios, el período. La letra depende de quien emite: un monotributista o exento hace C; un responsable inscripto, A o B.
2. Vista previa (`previsualizar_comprobante`, o el comando):

```bash
arcli fc -m 15.000 --cs --cfinal --produccion --previsualizar --json
```

3. Mostrale entorno, comprobante, receptor, total, fecha, punto de venta y, en servicios, período y vencimiento. Preguntá si la emitís.
4. Con su sí: `emitir_comprobante`, o el mismo comando con `--emitir` en lugar de `--previsualizar`.
5. Está emitida solo si hay `cae` y no es vista previa. Contale número y CAE.

La Factura E (`arcli fe`), la FCE y anular con una nota de crédito tienen datos propios: están en llms.txt.

## Trámites, de a un paso por mensaje

Leé el archivo solo si toca. Cada mensaje tuyo lleva un paso, y el siguiente sale cuando la persona contesta.

| Trámite                                                   | Archivo                                                  |
| --------------------------------------------------------- | -------------------------------------------------------- |
| Traer lo que facturó en la web de ARCA (Mis Comprobantes) | [importar-emitidos.md](referencias/importar-emitidos.md) |
| Sacar o renovar el certificado, o sumar un servicio       | [certificado.md](referencias/certificado.md)             |
| Lo mismo, cuando el trámite en ARCA lo hace su contador   | [para-tu-contador.md](referencias/para-tu-contador.md)   |
