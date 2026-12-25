# @arcli/sdk

SDK de TypeScript para los web services de ARCA (ex AFIP), sin dependencias. **En construcción: todavía no está en npm.**

Habla directo con ARCA: la clave privada no sale de tu máquina. Necesita Node 22.22.1 o posterior.

Tiene dos partes:

- `@arcli/sdk/arca`: los servicios de ARCA tal como son, con sus nombres.
- `@arcli/sdk`: las ayudas de ARCLI, con nombres claros, armadas sobre la otra.

Hoy está la base: el pedido SOAP, el login, los plazos, la cancelación y los errores.

## Entrar a ARCA

```js
import { ArcaAccess, fileTickets } from '@arcli/sdk/arca';

const acceso = new ArcaAccess({
  certificado, // el .crt que dio ARCA, en PEM
  clave, // la clave privada, en PEM
  entorno: 'testing',
  tickets: fileTickets({ carpeta: './tickets' }),
});

const { token, sign } = await acceso.ticket('wsfe');
```

ARCA da un ticket por certificado y servicio, y no da otro hasta que vence (unas 12 horas). Por eso conviene guardarlos: sin `tickets` quedan en memoria y se pierden al terminar el programa. Los pedidos simultáneos comparten el login, y si otro programa que usa la misma carpeta lo sacó antes, se usa ese.

`fileTickets` los guarda solo para el dueño del archivo; con `claveDeCifrado` (32 bytes), además cifrados. Para otro lugar, como una base de datos, alcanza con un objeto con `leer` y `guardar`.

## Errores

Ninguno muestra la clave, el ticket ni el pedido. Todos son `ArcaError`, con un `codigo` que no cambia entre versiones:

| `codigo`                 | Qué pasó                                                             |
| ------------------------ | -------------------------------------------------------------------- |
| `ENTRADA_INVALIDA`       | Un dato del pedido no sirve. No se mandó nada                        |
| `CERTIFICADO_INVALIDO`   | No se puede leer, o ARCA no lo reconoce en ese entorno               |
| `CERTIFICADO_VENCIDO`    | Hay que sacar uno nuevo en ARCA                                      |
| `CLAVE_NO_COINCIDE`      | La clave privada no es la del certificado                            |
| `SERVICIO_NO_AUTORIZADO` | Falta autorizar el certificado a ese servicio en ARCA                |
| `TICKET_EN_USO`          | ARCA ya entregó un ticket y no está guardado acá                     |
| `SIN_CONEXION`           | No se pudo conectar, o la conexión se cortó                          |
| `PLAZO_VENCIDO`          | ARCA no terminó de contestar a tiempo                                |
| `CONSULTA_CANCELADA`     | La cancelaste con tu `AbortSignal`                                   |
| `ERROR_SOAP`             | ARCA contestó con un error SOAP: está en `falla`                     |
| `RESPUESTA_ILEGIBLE`     | Lo que llegó no es una respuesta de ARCA; `estadoHttp` dice cuál fue |

`enviado` dice si el pedido pudo haber llegado a ARCA. En una emisión, con `true` hay que consultar el comprobante antes de volver a emitir.
