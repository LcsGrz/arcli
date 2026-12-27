[← Documentación](README.md)

# Automatizar con IA

ARCLI está pensado para que un asistente con acceso a la terminal (Claude, ChatGPT, Copilot) pueda emitir por vos, con reglas claras y una salida `--json` que no cambia de forma.

## Qué leerle al asistente

- **[`llms.txt`](../llms.txt):** referencia condensada de comandos, flags y reglas, en un solo archivo. Es el punto de partida.
- **`llms-full.txt`:** toda la documentación junta, para el asistente que quiera leer todo. Está en el [sitio de documentación](https://arcli.com.ar/llms-full.txt).
- **[`arcli mcp`](conectar-con-ia.md):** para un programa de IA que no usa la terminal. Consulta, arma vistas previas y, con la confirmación de la persona, emite, programa, importa comprobantes, carga clientes e ítems, cambia precios y cambia la configuración.

## La skill: que ya sepa usarlo

[`skills/arcli`](../skills/arcli/SKILL.md) es una skill en formato Agent Skills. Con ella el asistente entiende pedidos como "¿cuánto me queda del tope?" o "haceme una factura" sin que nombres comandos, y te lleva paso a paso en dos trámites de la web de ARCA: [importar lo que facturaste ahí](../skills/arcli/referencias/importar-emitidos.md) y [sacar el certificado](../skills/arcli/referencias/certificado.md), con un [mensaje para mandarle a tu contador](../skills/arcli/referencias/para-tu-contador.md). Los clics en ARCA los hacés vos.

No viene en el paquete de npm: está en el [repo](https://github.com/LcsGrz/arcli). Copiá la carpeta `skills/arcli` entera donde tu programa guarda sus skills (en Claude Code, `~/.claude/skills/arcli`).

## Las reglas que siguen los agentes

- Siempre `--json` y el entorno explícito: `--testing` o `--produccion`.
- Primero la vista previa; `--emitir` solo cuando la persona confirmó ese comprobante.
- En producción, emitir es irreversible: nunca sin confirmación explícita.
- Se emitió si y solo si `previsualizacion` es `false` y `cae` no es `null`, aunque haya `errores`. La excepción es el error `EMISSION_UNCERTAIN`: puede haberse emitido. No se carga de nuevo, se resuelve con el `arcli pendientes reintentar` que trae `sugerencia` ([detalle](input-output.md#emisión-sin-confirmar)).
- Si `EMISSION_UNCERTAIN` trae `detalles.cae`, [esa venta ya está emitida](input-output.md#una-venta-igual-que-ya-está-emitida): no se repite salvo que la persona diga que es otra.
- Si ARCA no contesta antes de mandar el comprobante, `--dejar-pendiente` [lo guarda](input-output.md#dejar-pendiente-al-emitir) para emitirlo después con `arcli pendientes reintentar`. Si contesta, se emite.
- Al emitir, dale tiempo: si ARCA no contesta claro, el comando tarda hasta 30 segundos más mientras consulta el comprobante.
- `arcli <comando> --json --ayuda` devuelve [la ayuda en JSON](input-output.md#ayuda-en-json).

## Códigos de salida

| Código | Qué significa                                                                                                                                                                                                                           |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`    | Todo bien: aprobado, observado (tiene CAE) o vista previa                                                                                                                                                                               |
| `1`    | Error del comando: mirar `codigo` en el JSON ([tabla](input-output.md#códigos-de-error)). Con `--revisar`, algún comprobante con errores: la revisión va en stdout y stderr queda vacío ([detalle](input-output.md#revisar-sin-emitir)) |
| `2`    | ARCA rechazó el comprobante                                                                                                                                                                                                             |

Un `0` no garantiza que alguien haya leído la salida: si se cortó al emitir, buscá el comprobante antes de reintentar ([más](input-output.md#formato-de-errores)).

Si la salida no se puede escribir (por ejemplo, el disco lleno), ARCLI termina de emitir y, si el sistema informa el error, sale con `1`, o con `2` si ARCA rechazó alguno: con los dos puede haber comprobantes emitidos, y el error de stderr (`OUTPUT_WRITE_ERROR`) dice cuáles en `sugerencia`. Esos no se vuelven a emitir. Un código distinto de `0` sin ningún error en stderr, o un JSON cortado, tampoco dice que no se emitió: verificá antes de reintentar. La excepción es `--revisar`, que nunca emite: un `1` con la revisión en stdout dice que algún comprobante tiene errores.

## Un pedido de ejemplo

```text
Usá arcli para emitir una Factura C de $ 15.000 por servicios a consumidor final, en testing. Leé primero https://arcli.com.ar/llms.txt, mostrame la vista previa y esperá que te confirme antes de emitir.
```

Para lotes y scripts sin asistente, ver [lotes, JSON y automatización](lotes-y-json.md); para llamarlo desde tu sistema, [usar ARCLI desde tu backend](usar-desde-backend.md).
