# @arcli/sdk

SDK de TypeScript para los web services de ARCA (ex AFIP), sin dependencias. **En construcción: todavía no está en npm.**

Habla directo con ARCA: la clave privada no sale de tu máquina. Necesita Node 22.22.1 o posterior.

Tiene tres entradas:

- `@arcli/sdk/arca`: los servicios de ARCA tal como son, con sus nombres.
- `@arcli/sdk`: las ayudas de ARCLI, con nombres claros, armadas sobre la otra.
- `@arcli/sdk/pruebas`: una ARCA simulada, para probar tu programa sin conexión.

Esta página tiene los ejemplos. Cada método, con lo que recibe y devuelve, está en la [referencia de las ayudas](docs/ayudas.md) y en la [de los servicios de ARCA](docs/arca.md). Para Next.js, serverless o varias máquinas, mirá [cómo usarlo en un servidor](docs/plataformas.md). Si programás con un asistente de IA, pasale [llms.txt](llms.txt).

Hoy está la parte de ARCA: el login, los plazos, la cancelación, los errores y 45 servicios con sus tipos. De las ayudas están emitir A, B, C, M, E y FCE, anularlas, el PDF, la cola para no duplicar, el cálculo de importes, el QR, la constatación, el padrón, las tablas y el certificado. El login, todas las consultas de facturación y las emisiones andan contra ARCA testing; el padrón todavía no se pudo probar ahí.

## Emitir una factura

```js
import { crearArca } from '@arcli/sdk';
import { fileTickets } from '@arcli/sdk/arca';

const arca = crearArca({
  certificado, // el .crt que dio ARCA, en PEM
  clave, // la clave privada, en PEM
  cuit: '20333333334',
  entorno: 'testing',
  tickets: fileTickets({ carpeta: './tickets' }),
});

const resultado = await arca.facturas.emitir({
  letra: 'B',
  puntoVenta: 4,
  preciosConIva: true,
  items: [{ precio: 12100, cantidad: 2, iva: 21 }],
});
```

El número lo pide el SDK, y la fecha es la de hoy en Argentina si no la pasás. `resultado.estado` dice qué pasó:

| `estado`    | Qué quiere decir                                                               | Qué trae                                 |
| ----------- | ------------------------------------------------------------------------------ | ---------------------------------------- |
| `aprobado`  | ARCA lo autorizó                                                               | `cae`, `vencimientoCae`, `observaciones` |
| `rechazado` | No se emitió                                                                   | `motivos`, con el código y texto de ARCA |
| `dudoso`    | No se sabe si salió: se cortó después de mandarlo, o la respuesta no lo aclara | `error`                                  |

Los tres traen `numero`, `importes` (el `total` incluye los tributos) y `comprobante`. **Uno dudoso no se vuelve a emitir sin mirar antes** `arca.facturas.consultar({ puntoVenta, tipo, numero })`: si ARCA no lo tiene, no salió. Si lo tiene, fijate que el CAE no sea el de otro de tus resultados y compará el total y el receptor, porque otra emisión pudo usar ese número. El SDK no reintenta nunca una emisión. Si `emitir` lanza un error, no se emitió nada.

- Una nota lleva `clase: 'nota de credito'` y el comprobante o el período que corrige en `asociado`. Un servicio lleva `concepto: 'servicios'` y sus fechas en `servicio`. Si falta algo, no compila.
- Dos emisiones a la vez del mismo punto de venta y tipo esperan su turno dentro del programa. Si una queda dudosa, las que ya esperaban no salen (`ANTERIOR_DUDOSO`), para no tomar su número. Entre dos programas no: usá un punto de venta para cada uno.
- `emitirLote(ventas)` revisa todas antes de mandar la primera, las parte según el máximo de ARCA y devuelve un resultado por cada una. Si algo corta en el medio, las que no salieron quedan `sin enviar`. Si ARCA rechaza una, puede rechazar también las que iban detrás en el mismo pedido, y esas vienen con `motivos` vacío: se pueden volver a emitir.
- Una exportación se emite con [`arca.exportacion`](#exportar), y una FCE lleva los datos de [`fce`](#facturas-de-crédito-electrónicas-fce).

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

ARCA da un ticket por certificado y servicio, que dura 12 horas, y no da otro enseguida: en testing hay que esperar unos 10 minutos. Por eso conviene guardarlos: sin `tickets` quedan en memoria y se pierden al terminar el programa. Los pedidos simultáneos comparten el login, y si otro programa que usa la misma carpeta lo sacó antes, se usa ese.

`fileTickets` los guarda solo para el dueño del archivo; con `claveDeCifrado` (32 bytes), además cifrados. Para otro lugar, como una base de datos, alcanza con un objeto con `leer` y `guardar`.

### Varios CUIT con un certificado

Un estudio o un sistema con muchos clientes usa un solo certificado, y cada cliente le autoriza el servicio en ARCA. El ticket es del certificado, así que se comparte:

```js
const cliente = arca.paraCuit('30500010912');
const resultado = await cliente.facturas.emitir(venta);
```

`cliente` tiene todo lo de `arca`, con su propia numeración. Si ese CUIT no autorizó al certificado, el error es `CUIT_NO_AUTORIZADO` y los demás siguen andando.

El ticket lleva adentro los CUIT que ya habían autorizado al certificado cuando se pidió. Uno que autoriza después puede seguir con `CUIT_NO_AUTORIZADO` hasta el próximo ticket.

## Sacar el certificado y ver qué falta

```js
import { diagnosticar, guardarClave, pedirCertificado } from '@arcli/sdk';

const { clave, pedido } = await pedirCertificado({
  cuit: '20333333334',
  nombre: 'mi-sistema',
  organizacion: 'Mi Empresa',
});

await guardarClave(clave, './arca.clave'); // legible solo para tu usuario; no pisa un archivo que ya existe
```

El texto de `pedido` se sube en la página de ARCA, que devuelve el certificado. Autorizarlo a cada servicio también se hace ahí: el SDK no entra a la página.

`diagnosticar` recibe lo mismo que `crearArca` y los servicios que vas a usar. Dice si el certificado está `vigente`, `vencido`, es `clave de otro certificado` o `no se puede leer`, si cada servicio está autorizado para ese CUIT y si ARCA contesta. Lo que no está bien trae su `error`. No emite nada, pero entra a cada servicio: pasale los mismos `tickets` que a tu programa.

```js
const diagnostico = await diagnosticar({ certificado, clave, cuit, entorno, tickets }, ['wsfe', 'wscdc']);
```

## Usar un servicio

```js
import { createServices } from '@arcli/sdk/arca';

const arca = createServices({ acceso, cuit: '20111111112', entorno: 'testing' });

const { FECompUltimoAutorizadoResult } = await arca.wsfe.FECompUltimoAutorizado({ PtoVta: 4, CbteTipo: 11 });
```

Las operaciones y los campos son los de ARCA, y la credencial la agrega el SDK. Un pedido con un campo que falta, sobra o es de otro tipo no compila, y desde JavaScript falla antes de mandarse.

En la respuesta todo es opcional, porque ARCA no siempre manda lo que dice su WSDL; las listas están siempre, aunque vacías. Lo que ARCA rechaza viene ahí (`Errors`, `Observaciones`), no como error.

Una consulta se puede cancelar con `{ senal }`. Lo que emite, informa o acepta algo no se puede cancelar ni se reintenta solo.

| Servicio                                                                       | Qué es                                                    | Probado contra ARCA testing   |
| ------------------------------------------------------------------------------ | --------------------------------------------------------- | ----------------------------- |
| `wsfe`                                                                         | Factura electrónica A, B, C, M y FCE, con CAE y CAEA      | Todo, menos informar con CAEA |
| `wsfex`                                                                        | Factura de exportación                                    | Todo                          |
| `wscdc`                                                                        | Constatar comprobantes                                    | Todo                          |
| `wsfecred`                                                                     | Registro de Facturas de Crédito Electrónicas              | Las consultas                 |
| `ws_sr_constancia_inscripcion`                                                 | Constancia de inscripción                                 | Solo el estado                |
| `ws_sr_padron_a4`, `ws_sr_padron_a10`, `ws_sr_padron_a13`, `ws_sr_padron_a100` | Padrón                                                    | Solo el estado                |
| `wsmtxca`                                                                      | Factura con detalle de ítems                              | Todo, menos CAEA              |
| `wsbfe`                                                                        | Bonos fiscales                                            | Todo                          |
| `wsct`                                                                         | Comprobantes de turismo                                   | Todo, menos las monedas       |
| `wslpg`                                                                        | Liquidación de granos y certificados de depósito          | Solo el estado                |
| `wscpe`                                                                        | Carta de porte electrónica                                | Solo el estado                |
| `wslsp`                                                                        | Liquidaciones de hacienda, carne y aves                   | Solo el estado                |
| `wslum`                                                                        | Liquidación mensual de leche                              | Solo el estado                |
| `wslca`                                                                        | Liquidación de caña de azúcar                             | Solo el estado                |
| `wsltv`                                                                        | Liquidación de tabaco verde                               | Solo el estado                |
| `wstabaco`                                                                     | Régimen tabacalero                                        | Solo el estado                |
| `wsremcarne`, `wsremharina`, `wsremazucar`                                     | Remitos de carne, harina y azúcar                         | Solo el estado                |
| `wsseg`                                                                        | Seguros de caución                                        | Solo el estado                |
| `sire-ws`                                                                      | Certificados de retención de IVA (SIRE)                   | Solo el estado                |
| `wsagr`                                                                        | Situación de un proveedor para retenerle (Reproweb)       | Solo el estado                |
| `djprocessorcontribuyente`                                                     | Presentar declaraciones juradas                           | Solo el estado                |
| `wsapoc`                                                                       | Contribuyentes apócrifos                                  | Todo                          |
| `veconsumerws`                                                                 | Comunicaciones del Domicilio Fiscal Electrónico           | Todo, menos leer una          |
| `wsrgiva`                                                                      | Percepción de IVA en plataformas digitales                | Nada                          |
| `wsicdb`                                                                       | Beneficios del impuesto a los débitos y créditos          | Solo el estado                |
| `wsjaza`                                                                       | Juegos de azar                                            | Solo el estado                |
| `miargentina-ws`                                                               | Información laboral de un trabajador                      | Solo el estado                |
| `wscec`                                                                        | Exportaciones de economía del conocimiento                | Nada                          |
| `wscta`                                                                        | Certificados de transferencia de automotores              | Nada                          |
| `wgestiendaslibres`                                                            | Aduana: tiendas libres                                    | Solo el estado                |
| `wGesTabRef`                                                                   | Aduana: tablas de referencia                              | Solo el estado                |
| `wdepMovimientos`                                                              | Aduana: movimientos de depósitos                          | Solo el estado                |
| `wconsdepfiel`, `wDigDepFiel`                                                  | Aduana: legajos y digitalización del depositario fiel     | Solo el estado                |
| `wdiautides`, `wgesprecintosdepfis`                                            | Aduana: precintos electrónicos de tránsito y de depósitos | Solo el estado                |
| `wssv`                                                                         | Aduana: seguimiento de vehículos                          | Solo el estado                |
| `wEnysa`                                                                       | Aduana: vehículos que entran y salen del país             | Solo el estado                |
| `wgesinv`                                                                      | Aduana: despachos que aprueba el INV                      | Solo el estado                |
| `wsaa`                                                                         | Login: lo usa `ArcaAccess`                                | Todo                          |

"Solo el estado" quiere decir que ARCA contestó la consulta de estado del servicio. En `wDigDepFiel`, `wEnysa`, `wGesTabRef`, `wconsdepfiel`, `wdepMovimientos`, `wdiautides`, `wgesinv` y `wgesprecintosdepfis` contestó que la aplicación y la base andan, pero su login no (26/12/2026). El resto no se pudo probar, porque cada servicio necesita su autorización en testing. Muchos son de un rubro, y ARCA los habilita solo a quien está inscripto en él.

"Nada" es que ni el estado contestó en testing (26/12/2026). Esos tres salen del WSDL de producción, y `wssv`, del de testing: ARCA no publica el otro. En producción, `wssv` puede no andar: cada pedido lleva la dirección de testing, y su servidor nos cortó la conexión sin contestar.

`wsicdb`, `wsjaza`, `miargentina-ws`, `wscec`, `wscta` y los de aduana son para organismos, bancos o agentes habilitados. En casi todos los de aduana va además el tipo de agente y el rol, junto a la credencial que agrega el SDK (en `wEnysa` se llaman `tipoAgente` y `usuRol`, y `wssv` no los lleva): `arca.wGesTabRef.ListaEmpresas({ Autentica: { TipoAgente: 'IMEX', Rol: 'EXTE' } })`.

En `veconsumerws`, **leer una comunicación con `consumirComunicacion` equivale a notificarse** (RG 4280, art. 7) y puede hacer correr plazos legales. `consultarComunicaciones` las lista sin abrirlas, y con `soloLectura` no se puede leer ninguna. Ojo: aunque nadie la abra, queda notificada el lunes siguiente a la publicación.

En `wsapoc`, `GetAll` y `GetAllByPublicacion` pueden tardar cerca de un minuto: pasales un `plazoMs` de 90 segundos o más.

En `djprocessorcontribuyente`, el archivo de la declaración va en `presentacionDataHandler`, en base64. ARCA recomienda mandarlo comprimido con gzip y esperar al menos 60 segundos (`plazoMs`). Si no contesta, `consulta` dice si quedó presentada.

### Solo lectura

Con `soloLectura: true`, lo que emite, informa o acepta algo en ARCA falla antes de salir, y no figura en los tipos. Sirve para conectar un tablero, un script de consulta o una IA sin riesgo de emitir.

```js
const consultas = createServices({ acceso, cuit: '20111111112', entorno: 'testing', soloLectura: true });
```

### Registrar cada pedido

`alPedir` recibe un aviso cuando empieza un pedido y otro cuando termina, con el servicio, la operación, cuánto tardó y el resultado. También se le puede pasar a `ArcaAccess`, para los logins. El SDK no guarda ni manda nada.

```js
const arca = createServices({
  acceso,
  cuit: '20111111112',
  entorno: 'testing',
  alPedir: (evento) => console.log(evento),
});
// { clase: 'escritura', servicio: 'wsfe', operacion: 'FECAESolicitar', tipo: 'fin', resultado: 'ok', duracionMs: 840, … }
```

Los avisos no llevan la clave, el ticket ni ningún dato del pedido o de la respuesta. Si tu función falla, el pedido sigue igual.

## Usar un servicio que no está

ARCA tiene otros servicios, y publica nuevos. Con `createService` se usa cualquiera a partir de su WSDL. Este ejemplo corre tal como está, sin certificado, con uno que el SDK ya trae:

```js
import { createService } from '@arcli/sdk/arca';

const respuesta = await fetch('https://fwshomo.afip.gov.ar/wsicdb/IcdbService?wsdl');
const registro = createService({ nombre: 'wsicdb', wsdl: await respuesta.text(), consultas: ['dummy'] });

console.log(registro.operaciones);
console.log(await registro.llamar('dummy'));
```

Para el resto de las operaciones se agregan `acceso` y `cuit`, como en `createServices`. `nombre` es el que usa ARCA para dar el ticket, y dónde va la credencial sale del WSDL.

- Los pedidos se controlan contra el WSDL antes de mandarse, pero sin tipos de TypeScript.
- En `consultas` van las operaciones que solo leen, que son las que se pueden cancelar. Las demás se tratan como una emisión.
- El WSDL tiene que ser del mismo entorno que `acceso`. Conviene guardarlo con tu programa: si se baja cada vez, un cambio de ARCA llega sin aviso.

## Calcular los importes

`calcularImportes` pasa de los precios a los importes que pide ARCA. No habla con ARCA ni necesita certificado.

```js
import { calcularImportes } from '@arcli/sdk';

const { total, neto, iva, exento, noGravado, alicuotas } = calcularImportes({
  letra: 'B',
  preciosConIva: true,
  items: [
    { precio: 12100, cantidad: 2, iva: 21 },
    { precio: '5500.50', iva: 'exento', descuento: { porcentaje: 10 } },
  ],
  descuento: { importe: 1000 },
});
```

- `iva` es la alícuota (0, 2.5, 5, 10.5, 21 o 27), `'exento'` o `'no gravado'`. Con `letra: 'C'` no va, ni tampoco `preciosConIva`.
- Los precios y las cantidades llevan hasta 6 decimales, con punto. Un precio o un descuento negativo es un error.
- El descuento sobre el total se reparte entre las alícuotas según lo que pesa cada una. Si los precios tienen el IVA adentro, el descuento en pesos también.
- El IVA se calcula una vez por alícuota, no por ítem. Las partes suman siempre el total, y la mitad exacta de un centavo redondea al par, como dice el manual de ARCA.

## Revisar una venta antes de emitirla

```js
import { validar } from '@arcli/sdk';

const problemas = validar(venta, { cuit: '20333333334' });
// [{ campo: 'servicio.vencimientoPago', codigo: 10036, mensaje: 'El pago no puede vencer antes…' }]
```

Devuelve todo lo que está mal de una vez, sin hablar con ARCA. `codigo` es el error con el que ARCA la rechazaría, y falta si el dato está tan mal que ni se podría mandar. `emitir` no corre estas reglas: frena lo que no se puede armar, y del resto decide ARCA.

Que no encuentre nada no asegura que ARCA la apruebe: no mira el punto de venta, la cotización del día ni si el CUIT existe. Para armar un formulario están `fechasValidas(concepto)` y `tiposAsociables(letra)`.

## Anular un comprobante

ARCA no tiene "anular": se emite una nota de crédito. `prepararAnulacion` consulta el original y arma la nota, sin emitirla.

```js
const nota = await arca.facturas.prepararAnulacion({ tipo: 11, puntoVenta: 4, numero: 7 });
// Se revisa, y recién después:
const resultado = await arca.facturas.emitir(nota);
```

Conviene emitirla el mismo día en que se prepara: en un servicio, el vencimiento del pago puede quedar viejo. Con `{ importe: 500 }` anula solo una parte. En un comprobante viejo ARCA puede no tener la condición de IVA del receptor, y entonces va en `{ condicionIva }`.

Para una de exportación, `arca.exportacion.prepararAnulacion` arma la nota y `arca.exportacion.emitir` la emite. También acepta `{ importe }`. No lleva permisos de embarque, ni las observaciones. ARCA guarda algunas letras con acento como `¿`: revisá el nombre, el domicilio y las descripciones antes de emitir. En servicios, ARCA testing rechaza la nota de crédito sobre una de débito (error 2055), aunque esté bien armada.

Una FCE además pide `{ anulaFce }`: `true` si el comprador ya rechazó ese comprobante, `false` si la nota ajusta el saldo. Para anular una nota FCE que nadie rechazó, la nueva corrige la factura, como pide ARCA. No copia los datos opcionales. ARCA no dice si el original ya tenía una nota: eso lo tiene que saber tu sistema.

## Hacer el PDF

El SDK arma los datos y [`@arcli/pdf`](https://github.com/LcsGrz/arcli/tree/main/packages/pdf) hace el archivo. Se instala aparte: si no hacés PDF, no lo necesitás.

```js
import { generateInvoicePdf } from '@arcli/pdf';
import { datosPdf } from '@arcli/sdk';

const { datos } = datosPdf(resultado, venta, {
  emisor: {
    razonSocial: 'Mi Empresa SA',
    domicilio: 'Avenida 123, Rosario',
    condicionIva: 'responsable inscripto',
    ingresosBrutos: '20333333334',
    inicioActividades: '2020-01-01',
  },
  cliente: { nombre: 'Cliente SA', domicilio: 'Calle 456, Córdoba' },
});
const pdf = await generateInvoicePdf(datos);
```

Los ítems pueden llevar `descripcion` y `unidad`, que ARCA no recibe. Las leyendas de transparencia fiscal en la B y de monotributo en la A se agregan solas.

Para un comprobante viejo, `arca.facturas.prepararPdf({ puntoVenta, tipo, numero }, { emisor, cliente })` usa lo que tiene ARCA. ARCA no guarda los ítems ni el nombre del cliente: sale un renglón por alícuota, y `faltan` dice qué quedó genérico. Si ARCA no tiene la condición frente al IVA, va en `cliente.condicionIva`.

Si la venta que pasás no es la de ese resultado (otro receptor, otros importes, otra moneda), falla en vez de armar un PDF equivocado.

La factura M ya no existe: desde el 1/12/2025 es una A con la leyenda "OPERACIÓN SUJETA A RETENCIÓN" (RG 5762/2025), con los mismos códigos, 51 a 54. En el SDK se sigue pidiendo con `letra: 'M'`, y el PDF sale con la letra A y la leyenda.

Para una de exportación, con el resultado y la venta. Los nombres del país, la moneda y las unidades salen de las tablas de ARCA:

```js
const datos = await arca.exportacion.prepararPdf(exportada, ventaExportacion, { emisor });
const pdf = await generateInvoicePdf(datos);
```

## Emitir sin duplicar, y reintentar

Una cola guarda cada venta con una clave tuya, como el número de pedido, y nunca emite dos veces la misma:

```js
import { crearArca, ventasEnArchivo } from '@arcli/sdk';

const cola = arca.cola(ventasEnArchivo('./datos/ventas.db'));
const resultado = await cola.emitir('pedido-1024', venta);
```

- Con la misma clave y la misma venta devuelve el mismo comprobante, aunque se llame dos veces, se corte la luz o corran dos programas. Con la misma clave y otra venta, falla.
- Sirve para `arca.facturas` y para `arca.exportacion`. El resultado es el mismo, con un `estado` más: `pendiente`, que no salió y se puede reintentar.
- `cola.reintentar()` resuelve las que quedaron pendientes o en duda. Si una en duda había salido, queda aprobada con su CAE; si no, va otra vez, con otro número si el suyo ya lo tomó otro.
- Una rechazada no se reintenta sola: corregila y emitila con la misma clave.
- `cola.reintentarCada({ minutos: 10, alTerminar, alFallar })` lo hace solo mientras tu programa siga abierto, y devuelve cómo pararlo.
- `cola.listar()` muestra todas, y `cola.descartar(clave)` se olvida de una para que la resuelvas a mano.

Si ARCA tiene con ese número un comprobante parecido pero no igual, la venta queda en duda con `COMPROBANTE_PARECIDO`: tiene que mirarla una persona. Si se factura en el mismo punto de venta **sin** esta cola, una venta idéntica no se distingue de la tuya: pasa con otro programa, y también si llamás a `arca.facturas.emitir` por tu cuenta. Usá un punto de venta para la cola.

`ventasEnArchivo` usa el SQLite de Node, que en la versión 22 avisa que es experimental. El archivo tiene datos de tus clientes y va en un disco de esa máquina, no en una carpeta de red. Para otra base de datos, implementá `GuardadoVentas`; `ventasEnMemoria()` es para probar.

## Exportar

`arca.exportacion` emite facturas y notas E:

```js
const venta = {
  puntoVenta: 5,
  exporta: 'servicios', // o 'bienes', 'otros'
  pais: 203, // de arca.tablas.exportacion.paises()
  cliente: { nombre: 'Cliente Ltda', domicilio: 'Rua 1, San Pablo', idImpositivo: '12.345.678/0001-95' },
  moneda: { codigo: 'DOL', cotizacion: 1450.5, seCobraEnElla: true },
  items: [{ descripcion: 'Desarrollo', cantidad: 10, precio: 50 }],
  formaPago: 'Transferencia internacional',
  fechaPago: '2026-12-31',
};
let resultado = await arca.exportacion.emitir(venta);

if (resultado.estado === 'dudoso') {
  resultado = await arca.exportacion.emitir(venta, { solicitud: resultado.solicitud });
}
```

- El resultado es como el de `arca.facturas.emitir`, y además trae `solicitud`. Con ella y la misma venta se repite una dudosa: si aquella salió, vuelve ese comprobante; si no, se emite. Nunca salen dos.
- El ID de la solicitud es uno solo por CUIT, aunque los puntos de venta sean distintos. Si dos programas exportan a la vez, uno puede recibir `SOLICITUD_USADA`: esa venta no salió, y se vuelve a emitir. La [cola](#emitir-sin-duplicar-y-reintentar) lo hace sola.
- En **bienes** va `incoterm`, y `permisos` si ya los tenés. En **servicios** y **otros**, `fechaPago`.
- Una nota lleva `clase` (`nota de credito` o `nota de debito`), sin `fechaPago` ni `seCobraEnElla`. `asociado` es la factura que corrige: en servicios es obligatorio.
- El cliente se identifica con `cuitPais` o con `idImpositivo`.
- El punto de venta tiene que ser de exportación, distinto del de las demás facturas.

También están `consultar`, `ultimoNumero` y `recorrer`, y `existePermiso(permiso, pais)` para un permiso de embarque.

## Facturas de Crédito Electrónicas (FCE)

Se emiten como cualquier factura, con `fce`:

```js
await arca.facturas.emitir({
  letra: 'A',
  puntoVenta: 3,
  preciosConIva: false,
  items: [{ precio: 6000000, iva: 21 }],
  receptor: { condicionIva: 'responsable inscripto', documento: { tipo: 'CUIT', numero: '30500010912' } },
  fce: { cbu: '0110599520000012345678', transferencia: 'SCA', vencimientoPago: '2027-01-31' },
});
```

En servicios, el vencimiento va en `servicio.vencimientoPago`. Una nota lleva `fce: { anula: false }` si ajusta el saldo. Va `true` solo si anula una factura que el comprador ya rechazó; si no la rechazó, ARCA no acepta la nota (error 10154). `prepararAnulacion` lo pide en `anulaFce`.

Para saber si corresponde y en qué anda cada una:

```js
// ¿A este cliente, por este monto en pesos, va FCE?
const { corresponde, desde } = await arca.fce.corresponde({ cuit: '30500010912', monto: 6000000 });

// En qué anda una, con sus notas y lo que se debe
const factura = { cuitEmisor: '20333333334', puntoVenta: 3, tipo: 201, numero: 1 };
const cuenta = await arca.fce.cuenta(factura); // { estado, saldo, saldoAceptado, factura, notas, retenciones, … }

// Las que te hicieron y todavía podés contestar
for await (const recibida of arca.fce.recibidas({ estado: 'recibido' })) {
  console.log(recibida.emisor.nombre, recibida.total, recibida.vencimientoAceptacion);
}
```

`corresponde` mira al receptor y el monto. La FCE va si además quien factura es MiPyME: eso ARCA no lo contesta. `emitidas` funciona igual que `recibidas`.

Quien compra contesta con `aceptar`, `rechazar`, `rechazarNota` e `informarPagoTotal`. **Nada de eso se deshace**, y si no se contesta antes de `vencimientoAceptacion`, la factura se acepta sola.

```js
const resultado = await arca.fce.aceptar(factura, {
  saldoAceptado: 4249900, // el saldo menos pagos, retenciones y embargo
  retenciones: [{ tipo: 1, porcentaje: 15, importe: 750000 }],
  pago: { formas: [2], importe: 100 },
});
```

- `saldoAceptado` lo ponés vos, y ARCA rechaza si no le da igual.
- Acepta también las notas que no rechazaste antes con `rechazarNota`.
- En una factura `SCA`, `cbu` es la de quien compra; si no va, se le avisa a ARCA que no la informás.
- El `estado` puede ser `aprobado`, `rechazado` o `dudoso`. Si es dudoso, mirá `cuenta` antes de repetir.

## Pedir el CAEA para cuando ARCA no anda

El CAEA es un código que se pide **antes**, sirve para una quincena y permite facturar sin conexión. Desde el 1/8/2026 es solo para contingencias (RG 5782/2025 y 5852/2026), va en un punto de venta propio y no sirve para exportación ni FCE.

```js
import { quincenaCaea } from '@arcli/sdk';

const { pedirDesde, hasta } = quincenaCaea('2026-12-25'); // '2026-12-11' y '2026-12-31'
const { caea, informarHasta } = await arca.caea.pedir(); // el de la quincena de hoy
```

- Hay uno solo por CUIT y quincena: `pedir` trae el que ya estaba, si lo había. `consultar` solo mira.
- Después hay que informar lo emitido y los puntos de venta CAEA sin uso, hasta `informarHasta`. El de `pedir` es el que dice ARCA; el de `quincenaCaea` sale de la norma (ocho días corridos). En testing ARCA da menos.
- Informar todavía no tiene ayuda: está en `arca.servicios.wsfe`, con `FECAEARegInformativo` y `FECAEASinMovimientoInformar`.

## Recorrer lo emitido

```js
for await (const comprobante of arca.facturas.recorrer({ puntoVenta: 4, tipo: 11 }, { fechaDesde: '2026-12-01' })) {
  console.log(comprobante.numero, comprobante.total);
}
```

ARCA no lista comprobantes: va del último para atrás, con un pedido por cada uno. Se corta con `break`, `maximo` o una `senal`, y se retoma con `desdeNumero`. Si uno falla, el error dice cuál. Solo ve lo emitido por web service.

## Comparar tus ventas con ARCA

```js
const { faltanEnArca, faltanEnTuLista, difieren, parecidos, sinRevisar } = await arca.facturas.comparar(
  { puntoVenta: 4, tipo: 11 },
  [
    { numero: 120, total: 1500.5, fecha: '2026-12-01' },
    { numero: 121, total: 900 },
  ],
);
```

Compara desde el menor número de tu lista (o `desdeNumero`) hasta el último que tiene ARCA. `parecidos` agrupa los que tienen la misma fecha, total y receptor: puede ser una venta emitida dos veces o dos ventas iguales, y eso lo tenés que mirar vos. Si algo falla en el medio, `sinRevisar` dice qué números faltaron, y esos no figuran en ninguna lista.

## Entender un rechazo

```js
import { explicar } from '@arcli/sdk';

if (resultado.estado === 'rechazado') {
  for (const motivo of resultado.motivos) console.log(explicar(motivo));
}
// { conocido: true, campo, quePaso, queHacer, siguiente: 'corregir' }
```

`siguiente` dice si hay que `corregir` algo, si la misma venta puede salir al `reintentar` (después de lo que dice `queHacer`, no en un bucle), o `nada` si es un aviso y no la causa. Con `conocido: false`, `quePaso` es el texto de ARCA. Los de exportación van con `explicar(motivo, 'wsfex')`. En las `observaciones` de un aprobado también sirve, pero ahí no hay que volver a emitir, diga lo que diga `siguiente`.

## Consultar el padrón y saber qué letra va

```js
import { letraPara } from '@arcli/sdk';

const cliente = await arca.padron.consultar('30500010912'); // undefined si no está en el padrón
const letra = letraPara('responsable inscripto', cliente?.condicionIva);
```

`consultarVarios` recibe una lista de CUIT, y `cuitsPorDni` da los que tiene un DNI. El certificado tiene que estar autorizado a `ws_sr_constancia_inscripcion`, y para el DNI, a `ws_sr_padron_a13`.

`condicionIva` falta si los impuestos de esa persona no alcanzan para saberla, y entonces `letraPara` devuelve `undefined`: no supone que sea consumidor final. Tampoco sabe si ARCA te obliga a hacer M en vez de A.

## Las tablas de ARCA y la cotización

```js
const { filas, leida, error } = await arca.tablas.monedas();
const cotizacion = await arca.tablas.cotizacion('DOL', { fecha: '2026-12-09' });
```

Cada tabla se guarda una hora en memoria; con `{ actualizar: true }` se pide de nuevo. Si ARCA falla y hay una guardada, vuelve esa, con el `error` y la hora en que se leyó. Las de exportación están en `arca.tablas.exportacion` y las de constatación en `arca.tablas.constatacion`, porque cada servicio tiene las suyas.

`cotizacion` da la oficial que ARCA pide si la factura se cobra en esa moneda: para una fecha pasada, la del día hábil anterior. Es la de las facturas A, B y C; la de exportación es otra.

## Saber si una factura es real

`constatar` le pregunta a ARCA si autorizó un comprobante. Alcanza con el enlace de su QR, que se lee sin abrirlo. El certificado tiene que estar autorizado a `wscdc`.

```js
import { constatar } from '@arcli/sdk';

const { estado, motivos } = await constatar(arca.servicios, enlaceDelQr);
```

| `estado`      | Qué quiere decir                                                               |
| ------------- | ------------------------------------------------------------------------------ |
| `autorizado`  | ARCA lo autorizó con estos datos                                               |
| `no coincide` | No existe, o algún dato es otro: `motivos` dice cuál, con las palabras de ARCA |
| `sin revisar` | ARCA no aceptó la consulta. No dice nada del comprobante                       |

En testing, ARCA dio por `autorizado` un comprobante con una diferencia de hasta cerca del 1 % en el total, y a un consumidor final con el documento de otro. Si te importa el importe exacto, compará el del QR con el que te pasaron.

`revisarFactura` junta eso con quién es el emisor y si figura en la base de facturas apócrifas:

```js
const { autorizacion, emisor, apocrifo } = await revisarFactura(arca.servicios, enlaceDelQr);

if (apocrifo.revisado) console.log(apocrifo.figura);
else console.log(apocrifo.error.message); // no se sabe: no es lo mismo que "no figura"
```

Cada parte dice de qué `servicio` salió. Si uno falla o no está autorizado (`wscdc`, `ws_sr_constancia_inscripcion` y `wsapoc`), esa queda con `revisado: false` y las demás salen igual. No dice si conviene pagarla.

`leerQr(enlace)` devuelve los datos del QR sin consultar nada, y `armarQr(comprobante)` arma el enlace para imprimirlo.

## Probar tu programa sin ARCA

`simularArca` da una ARCA en memoria, sin red ni certificado. `arca` se usa igual que la de `crearArca`: emite, numera, consulta y anula, también exportación.

```js
import { simularArca } from '@arcli/sdk/pruebas';

const { arca, provocar, entregarDemorados } = simularArca();

provocar({ tipo: 'respuesta perdida' });
const resultado = await arca.facturas.emitir(venta); // estado: 'dudoso', y ARCA sí la tiene
```

`provocar` recibe una o más fallas, y cada una le toca a una emisión, en orden:

| `tipo`              | Qué pasa                                                                                                   |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| `rechazo`           | ARCA la rechaza con el `codigo` y el `mensaje` que le pases                                                |
| `respuesta perdida` | ARCA la autoriza, pero la conexión se corta antes de la respuesta                                          |
| `llega tarde`       | Queda dudosa, y ARCA no la procesa hasta `entregarDemorados()`. Si no lo llamás, es una que no llegó nunca |
| `numero tomado`     | Otro sistema usa el número antes: ARCA la rechaza (en exportación, `SOLICITUD_USADA`)                      |
| `sin conexion`      | No sale, y `emitir` lanza el error                                                                         |

De las reglas de ARCA controla solo el número, la fecha y que los importes sumen el total: que la simulada apruebe no quiere decir que ARCA lo haga. Tampoco trae el padrón, las tablas ni los demás servicios. Para eso, o para cambiar lo que trae, `respuestas` recibe qué contesta cada operación, con los nombres de ARCA:

```js
const { arca } = simularArca({
  respuestas: {
    wsfe: {
      FEParamGetCotizacion: ({ MonId }) => ({
        FEParamGetCotizacionResult: { ResultGet: { MonId, MonCotiz: 1450.5, FchCotiz: '20261209' } },
      }),
    },
  },
});
```

## Lo que no hace

- **Listar por fecha.** ARCA contesta de a un comprobante: `recorrer` va número por número, desde el último.
- **Entrar al portal de ARCA** con clave fiscal. Los puntos de venta y las autorizaciones se dan de alta ahí, a mano.
- **Reintentar una emisión** por su cuenta. Para eso está la [cola](#emitir-sin-duplicar-y-reintentar), que consulta antes.
- **Informar comprobantes con CAEA**: por ahora, con las operaciones de `wsfe`.
- **Funcionar en el navegador.** Necesita Node, y ahí la clave privada quedaría a la vista.

## Errores

Ninguno muestra la clave, el ticket ni el pedido. Todos son `ArcaError`, con un `codigo` que no cambia entre versiones:

| `codigo`                 | Qué pasó                                                                |
| ------------------------ | ----------------------------------------------------------------------- |
| `ENTRADA_INVALIDA`       | Un dato del pedido no sirve. No se mandó nada                           |
| `CERTIFICADO_INVALIDO`   | No se puede leer, o ARCA no lo reconoce en ese entorno                  |
| `CERTIFICADO_VENCIDO`    | Hay que sacar uno nuevo en ARCA                                         |
| `CLAVE_NO_COINCIDE`      | La clave privada no es la del certificado                               |
| `CUIT_NO_AUTORIZADO`     | Ese CUIT no autorizó al certificado a usar el servicio en su nombre     |
| `SERVICIO_NO_AUTORIZADO` | Falta autorizar el certificado a ese servicio en ARCA                   |
| `TICKET_EN_USO`          | ARCA ya entregó un ticket hace poco y no está guardado acá              |
| `TICKETS_SIN_LEER`       | Falló el lugar donde guardás los tickets: el motivo está en `cause`     |
| `ANTERIOR_DUDOSO`        | Una emisión anterior de la misma serie quedó en duda. Esta no se mandó  |
| `ERROR_INESPERADO`       | Falló algo que no es de ARCA: el motivo está en `cause`                 |
| `SIN_CONEXION`           | No se pudo conectar, o la conexión se cortó                             |
| `PLAZO_VENCIDO`          | ARCA no terminó de contestar a tiempo                                   |
| `CONSULTA_CANCELADA`     | La cancelaste con tu `AbortSignal`                                      |
| `COMPROBANTE_PARECIDO`   | En la cola: ARCA tiene con ese número uno parecido, pero no igual       |
| `VENTA_DISTINTA`         | En la cola: esa clave ya la tiene otra venta. No se mandó nada          |
| `VENTAS_SIN_GUARDAR`     | En la cola: falló el guardado, o lo tiene ocupado otro programa         |
| `SOLICITUD_USADA`        | Otra venta ya había usado ese ID. Con `enviado: false`, esta no salió   |
| `SOLO_LECTURA`           | La operación cambia algo en ARCA y pediste `soloLectura`. No salió nada |
| `ERROR_ARCA`             | Una consulta que ARCA contestó con un error: el mensaje lo dice         |
| `ERROR_SOAP`             | ARCA contestó con un error SOAP: está en `falla`                        |
| `RESPUESTA_ILEGIBLE`     | Lo que llegó no es una respuesta de ARCA; `estadoHttp` dice cuál fue    |

`enviado` dice si el pedido pudo haber llegado a ARCA. En una emisión, con `true` hay que consultar el comprobante antes de volver a emitir.
