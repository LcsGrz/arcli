# @arcli/sdk

SDK de TypeScript para los web services de ARCA (ex AFIP), sin dependencias. **En construcción: todavía no está en npm.**

Habla directo con ARCA: la clave privada no sale de tu máquina. Necesita Node 22.22.1 o posterior.

Tiene dos partes:

- `@arcli/sdk/arca`: los servicios de ARCA tal como son, con sus nombres.
- `@arcli/sdk`: las ayudas de ARCLI, con nombres claros, armadas sobre la otra.

Hoy está la base: el pedido SOAP, los plazos, la cancelación y los errores.

## Errores

Todos son `ArcaError`, con un `codigo` que no cambia entre versiones:

| `codigo`             | Qué pasó                                                             |
| -------------------- | -------------------------------------------------------------------- |
| `ENTRADA_INVALIDA`   | Un dato del pedido no sirve. No se mandó nada                        |
| `SIN_CONEXION`       | No se pudo conectar, o la conexión se cortó                          |
| `PLAZO_VENCIDO`      | ARCA no terminó de contestar a tiempo                                |
| `CONSULTA_CANCELADA` | La cancelaste con tu `AbortSignal`                                   |
| `ERROR_SOAP`         | ARCA contestó con un error SOAP: está en `falla`                     |
| `RESPUESTA_ILEGIBLE` | Lo que llegó no es una respuesta de ARCA; `estadoHttp` dice cuál fue |

`enviado` dice si el pedido pudo haber llegado a ARCA. En una emisión, con `true` hay que consultar el comprobante antes de volver a emitir.
