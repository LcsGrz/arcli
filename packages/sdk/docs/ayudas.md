<!-- Generado por `bun run --filter @arcli/sdk referencia`. No se edita a mano. -->

# Referencia de las ayudas de ARCLI

Todo lo de esta página es de ARCLI, armado sobre los servicios de ARCA. Lo que hace ARCA, con sus nombres, está en la [referencia de los servicios](arca.md). Los ejemplos están en el [README](../README.md).

## `arca.caea`

Pedir el CAEA de cada quincena, para facturar cuando ARCA no anda.

### `arca.caea.consultar`

El CAEA de la quincena de esa fecha (hoy, si no va), o `undefined` si no se pidió.

```ts
consultar: (fecha?: string, opciones?: QueryOptions) => Promise<Caea | undefined>;
```

### `arca.caea.pedir`

El CAEA de la quincena de esa fecha (hoy, si no va). Si ya se había pedido, trae ese: hay uno solo por CUIT.

```ts
pedir: (fecha?: string) => Promise<Caea>;
```

## `arca.cola`

Emite con una clave por venta, guarda cada una y reintenta sin emitir dos veces.

```ts
cola: (guardado: GuardadoVentas) => Cola;
```

## `arca.exportacion`

Facturas y notas E.

### `arca.exportacion.consultar`

Uno ya emitido, o `undefined` si ARCA no lo tiene.

```ts
consultar: (comprobante: IdentidadComprobante, opciones?: QueryOptions) => Promise<ExportacionEmitida | undefined>;
```

### `arca.exportacion.emitir`

Pide el número y el ID que siguen, y emite. Las de un mismo CUIT esperan su turno, porque comparten el ID. Un rechazo o una duda no son una excepción: se mira `estado`. Si lanza un error, no se emitió nada.

```ts
emitir: (venta: VentaExportacion, opciones?: OpcionesEmisionExportacion) => Promise<ResultadoExportacion>;
```

### `arca.exportacion.existePermiso`

Si ARCA tiene ese permiso de embarque para ese país. En testing contesta que sí a cualquiera.

```ts
existePermiso: (permiso: string, pais: number, opciones?: QueryOptions) => Promise<boolean>;
```

### `arca.exportacion.prepararAnulacion`

Consulta el original y arma la nota que lo anula, entero o por una parte. No emite nada: revisala y pasala a `emitir`. ARCA guarda algunas letras con acento como `¿`: mirá los textos antes.

```ts
prepararAnulacion: (comprobante: IdentidadComprobante, opciones?: OpcionesAnulacionExportacion) =>
  Promise<VentaExportacion>;
```

### `arca.exportacion.prepararPdf`

Los datos para el PDF de una recién emitida, con la venta. Le pide a ARCA los nombres del país, la moneda y las unidades.

```ts
prepararPdf: (resultado: ResultadoExportacion, venta: VentaExportacion, extras: { readonly emisor: EmisorPdf }) =>
  Promise<DatosPdfExportacion>;
```

### `arca.exportacion.recorrer`

Como `arca.facturas.recorrer`.

```ts
recorrer: (serie: Serie, opciones?: OpcionesRecorrido) => AsyncIterableIterator<ExportacionEmitida>;
```

### `arca.exportacion.ultimoNumero`

El último autorizado; 0 si no hay ninguno.

```ts
ultimoNumero: (serie: Serie) => Promise<number>;
```

## `arca.facturas`

Emitir y consultar facturas, recibos y notas A, B, C, M y FCE.

### `arca.facturas.comparar`

Compara tu lista de un punto de venta y tipo con lo que tiene ARCA, hasta el último. Un pedido por comprobante. Si se corta en el medio, devuelve lo que alcanzó a revisar y dice qué números faltaron.

```ts
comparar: (
  serie: Omit<IdentidadComprobante, 'numero'>,
  propios: readonly ComprobantePropio[],
  opciones?: OpcionesComparacion,
) => Promise<Comparacion>;
```

### `arca.facturas.consultar`

Uno ya emitido, o `undefined` si ARCA no lo tiene. Solo conoce lo emitido por web service.

```ts
consultar: (comprobante: IdentidadComprobante, opciones?: QueryOptions) => Promise<ComprobanteEmitido | undefined>;
```

### `arca.facturas.emitir`

Pide el número que sigue y emite. Dos a la vez del mismo punto de venta y tipo esperan su turno, dentro de este programa. Un rechazo o una duda no son una excepción: se mira `estado`. Si lanza un error, no se emitió nada.

```ts
emitir: (venta: Venta, opciones?: WriteOptions) => Promise<Resultado>;
```

### `arca.facturas.emitirLote`

Emite varias, con un resultado por cada una y en el mismo orden. Las revisa todas antes de mandar la primera y las parte según el máximo de ARCA.

```ts
emitirLote: (ventas: readonly Venta[], opciones?: WriteOptions) => Promise<readonly ResultadoLote[]>;
```

### `arca.facturas.prepararAnulacion`

Arma la nota que anula un comprobante, entero o en parte: de crédito, o de débito si el original es una nota de crédito. No la emite: se revisa y se le pasa a `emitir`. ARCA no dice si el original ya tenía una nota.

```ts
prepararAnulacion: (comprobante: IdentidadComprobante, opciones?: OpcionesAnulacion) => Promise<Venta>;
```

### `arca.facturas.prepararPdf`

Los datos para `@arcli/pdf` de uno ya emitido, con lo que tiene ARCA. `faltan` dice lo que ARCA no guarda, como los ítems: sale un renglón por alícuota. Para uno recién emitido, `datosPdf`.

```ts
prepararPdf: (comprobante: IdentidadComprobante, extras: ExtrasPdf, opciones?: QueryOptions) => Promise<ResultadoPdf>;
```

### `arca.facturas.recorrer`

Los emitidos de un punto de venta y tipo, del último para atrás. ARCA no los lista: es un pedido por cada uno, y se piden a medida que se recorren. Si falla uno, el error dice cuál y se puede retomar con `desdeNumero`.

```ts
recorrer: (serie: Omit<IdentidadComprobante, 'numero'>, opciones?: OpcionesRecorrido) =>
  AsyncIterableIterator<ComprobanteEmitido>;
```

### `arca.facturas.ultimoNumero`

El último autorizado; 0 si no hay ninguno.

```ts
ultimoNumero: (serie: Omit<IdentidadComprobante, 'numero'>) => Promise<number>;
```

## `arca.fce`

Seguir las Facturas de Crédito Electrónicas, y contestar las recibidas.

### `arca.fce.aceptar`

Acepta la factura con las notas que no se rechazaron. No se puede deshacer.

```ts
aceptar: (factura: IdentidadFce, aceptacion: AceptacionFce, opciones?: WriteOptions) => Promise<ResultadoFce>;
```

### `arca.fce.corresponde`

Si a ese receptor, por ese monto en pesos, hay que hacerle FCE.

```ts
corresponde: (
  datos: { readonly cuit: number | string; readonly fecha?: string; readonly monto: number },
  opciones?: QueryOptions,
) => Promise<ObligacionFce>;
```

### `arca.fce.cuenta`

El estado de una factura con su cuenta corriente: notas, saldo y retenciones. `undefined` si ARCA no la tiene.

```ts
cuenta: (factura: IdentidadFce, opciones?: QueryOptions) => Promise<CuentaFce | undefined>;
```

### `arca.fce.emitidas`

Las que hiciste, facturas y notas, de a una página de ARCA.

```ts
emitidas: (filtro?: FiltroFce, opciones?: QueryOptions) => AsyncIterableIterator<ComprobanteFce>;
```

### `arca.fce.informarPagoTotal`

Avisa que se pagó del todo una factura ya aceptada.

```ts
informarPagoTotal: (factura: IdentidadFce, pago: PagoFce, opciones?: WriteOptions) => Promise<ResultadoFce>;
```

### `arca.fce.rechazar`

Rechaza la factura entera. No se puede deshacer.

```ts
rechazar: (factura: IdentidadFce, motivos: readonly MotivoRechazo[], opciones?: WriteOptions) => Promise<ResultadoFce>;
```

### `arca.fce.rechazarNota`

Rechaza una nota, mientras la factura no esté aceptada: deja de contar en el saldo.

```ts
rechazarNota: (nota: IdentidadFce, motivos: readonly MotivoRechazo[], opciones?: WriteOptions) => Promise<ResultadoFce>;
```

### `arca.fce.recibidas`

Las que te hicieron.

```ts
recibidas: (filtro?: FiltroFce, opciones?: QueryOptions) => AsyncIterableIterator<ComprobanteFce>;
```

## `arca.paraCuit`

Lo mismo por otro CUIT que haya autorizado a este certificado. Comparte los tickets.

```ts
paraCuit: (cuit: number | string) => Arca;
```

## `arca.padron`

Los datos de un contribuyente, según ARCA.

### `arca.padron.consultar`

Los datos de un CUIT, o `undefined` si no está en el padrón.

```ts
consultar: (cuit: number | string, opciones?: QueryOptions) => Promise<Persona | undefined>;
```

### `arca.padron.consultarVarios`

Los de varios, en el orden en que se pidieron. `persona` falta si ARCA no la devolvió.

```ts
consultarVarios: (cuits: readonly (number | string)[], opciones?: QueryOptions) =>
  Promise<readonly { readonly cuit: string; readonly persona?: Persona }[]>;
```

### `arca.padron.cuitsPorDni`

Los CUIT o CUIL de un DNI: puede haber más de uno, o ninguno. Usa `ws_sr_padron_a13`.

```ts
cuitsPorDni: (dni: number | string, opciones?: QueryOptions) => Promise<readonly string[]>;
```

## `arca.tablas`

Los códigos que usa ARCA, con su descripción, y la cotización.

```ts
actividades: LeerTabla;
alicuotasIva: LeerTabla;
comprobantes: LeerTabla;
conceptos: LeerTabla;
condicionesIva: LeerTabla;
documentos: LeerTabla;
monedas: LeerTabla;
opcionales: LeerTabla;
paises: LeerTabla;
puntosDeVenta: LeerTabla<PuntoDeVenta>;
tributos: LeerTabla;
```

### `arca.tablas.constatacion`

Las de WSCDC, para constatar.

```ts
constatacion: Readonly<Record<'comprobantes' | 'documentos' | 'modalidades', LeerTabla>>;
```

### `arca.tablas.cotizacion`

La oficial que ARCA pide si se cobra en esa moneda (error 10038): para un comprobante con fecha pasada, la del día hábil anterior a esa fecha; si no, la vigente. `moneda` es el código de ARCA, como `DOL`. No se guarda.

```ts
cotizacion: (moneda: string, opciones?: OpcionesCotizacion) => Promise<Cotizacion>;
```

### `arca.tablas.exportacion`

Las de WSFEX, que tiene las suyas: no todas coinciden con las de las facturas A, B y C.

```ts
exportacion: Readonly<
    Record<
      | 'actividades'
      | 'comprobantes'
      | 'cuitsPaises'
      | 'idiomas'
      | 'incoterms'
      | 'monedas'
      | 'opcionales'
      | 'paises'
      | 'tipos'
      | 'unidades',
      LeerTabla
    >
  > & { readonly puntosDeVenta: LeerTabla<PuntoDeVenta> }
```

## Funciones de `@arcli/sdk`

### `ArcaError`

Los mensajes no llevan el pedido ni la respuesta: ahí viajan el token y la firma.

```ts
class ArcaError extends Error {
  codigo: ArcaErrorCode;
  /**
   * Si el pedido pudo haber llegado a ARCA. Con `false` seguro que no llegó. En una emisión, `true` quiere decir que no
   * se sabe si se autorizó: se consulta el comprobante, no se vuelve a mandar.
   */
  enviado: boolean;
  estadoHttp: number | undefined;
  falla: ArcaFault | undefined;
  constructor(codigo: ArcaErrorCode, mensaje: string, options: ArcaErrorOptions);
}
```

### `armarQr`

El enlace que va adentro del QR (RG 4892/2020). Dibujarlo queda para quien lo usa.

```ts
function armarQr(comprobante: ComprobanteQr): string;
```

### `calcularImportes`

Los importes que pide ARCA a partir de los precios. El IVA se calcula una vez por alícuota, no por ítem, y las partes suman siempre el total. Redondea a centavos con la mitad al par, como dice el manual.

```ts
function calcularImportes(venta: VentaConIva | VentaSinIva): Importes;
```

### `constatar`

Le pregunta a ARCA (WSCDC) si autorizó un comprobante. Recibe sus datos o el enlace de su QR.

```ts
function constatar(
  arca: Pick<ReadOnlyArcaServices, 'wscdc'>,
  comprobante: ComprobanteQr | string,
  opciones: QueryOptions = {},
): Promise<Constatacion>;
```

### `crearArca`

Todo lo que hace falta para facturar con un certificado y un CUIT. No se conecta hasta el primer pedido.

```ts
function crearArca(opciones: OpcionesArca & { readonly soloLectura: true }): ArcaSoloLectura;
function crearArca(opciones: OpcionesArca & { readonly soloLectura?: false }): Arca;
function crearArca(opciones: OpcionesArca): Arca | ArcaSoloLectura;
```

### `datosPdf`

Los datos del PDF de lo que se acaba de emitir, con los ítems de la venta. No habla con ARCA.

```ts
function datosPdf(resultado: Resultado, venta: Venta, extras: ExtrasPdf): ResultadoPdf;
```

### `diagnosticar`

Qué falta para facturar: si el certificado sirve, qué servicios puede usar y cuáles contestan. Para saber si uno está autorizado entra a ese servicio: conviene pasar los mismos `tickets` que usa el programa, porque ARCA no da otro enseguida. No emite ni cambia nada.

```ts
function diagnosticar(opciones: OpcionesArca, servicios: readonly ServicioDiagnosticable[]): Promise<Diagnostico>;
```

### `explicar`

Qué quiere decir un rechazo o un aviso de ARCA. Los códigos cambian de sentido según el servicio. No sabe si el comprobante salió: con uno aprobado no se emite de nuevo, diga lo que diga `siguiente`.

```ts
function explicar(motivo: Motivo, servicio: 'wsfe' | 'wsfex' = 'wsfe'): Explicacion;
```

### `fechasValidas`

Entre qué fechas ARCA acepta un comprobante emitido `hoy` (errores 10016 y 10152): sirve para un selector. Los productos llegan a 5 días para cada lado, y para adelante sin pasar de mes; con servicios son 10.

```ts
function fechasValidas(
  concepto: NonNullable<Venta['concepto']> = 'productos',
  hoy: string = todayInArgentina(Date.now()),
): { readonly desde: string; readonly hasta: string };
```

### `guardarClave`

Guarda la clave en PEM, legible solo por quien corre el programa. No pisa un archivo que ya existe: la clave de un certificado en uso no se recupera. En Windows valen los permisos de la carpeta.

```ts
function guardarClave(clave: KeyObject, ruta: string): Promise<void>;
```

### `leerQr`

Los datos del enlace de un QR. No lo abre ni consulta nada: que se lea no quiere decir que el comprobante exista.

```ts
function leerQr(enlace: string): ComprobanteQr;
```

### `letraPara`

La letra que le corresponde a una venta. `undefined` si con esas condiciones no se sabe: no se supone. No distingue a quien ARCA obliga a hacer una A sujeta a retención (`letra: 'M'`).

```ts
function letraPara(emisor: CondicionIva | undefined, receptor: CondicionIva | undefined): 'A' | 'B' | 'C' | undefined;
```

### `pedirCertificado`

Crea una clave RSA de 2048 bits y el pedido de certificado (CSR) que se sube a ARCA, con el sujeto que ARCA espera. No se conecta: subir el pedido y bajar el certificado se hace en la página de ARCA.

```ts
function pedirCertificado({ cuit, nombre, organizacion }: DatosCertificado): Promise<PedidoCertificado>;
```

### `quincenaCaea`

A qué quincena pertenece una fecha (hoy en Argentina, si no va) y sus plazos. No consulta a ARCA.

```ts
function quincenaCaea(fecha: string = todayInArgentina(Date.now())): QuincenaCaea;
```

### `revisarFactura`

Junta lo que ARCA sabe de una factura que te dieron, desde sus datos o el enlace de su QR. Si un servicio falla o el certificado no está autorizado, esa parte queda sin revisar y las demás salen igual.

```ts
function revisarFactura(
  arca: Pick<ReadOnlyArcaServices, 'ws_sr_constancia_inscripcion' | 'ws_sr_padron_a13' | 'wsapoc' | 'wscdc'>,
  comprobante: ComprobanteQr | string,
  opciones: QueryOptions = {},
): Promise<RevisionFactura>;
```

### `tiposAsociables`

Los tipos de comprobante que puede corregir una nota de esa letra (error 10040): los de la misma.

```ts
const tiposAsociables: (letra: 'A' | 'B' | 'M' | 'C') => readonly number[];
```

### `validar`

Revisa una venta sin hablar con ARCA y devuelve todo lo que está mal; vacío si no encontró nada. Mira la forma de los datos y las reglas fijas. Lo que depende de ARCA no: el punto de venta, la numeración, la cotización del día o si el CUIT existe.

```ts
function validar(venta: Venta, opciones: OpcionesValidar = {}): readonly Problema[];
```

### `ventasEnArchivo`

En una base SQLite, que se crea sola. `archivo` tiene que estar en un disco de esta máquina: en una carpeta de red el turno entre programas no es seguro. Tiene los datos de tus clientes, y los guarda solo para el dueño.

```ts
function ventasEnArchivo(archivo: string): GuardadoVentas;
```

### `ventasEnMemoria`

Se pierde al cerrar el programa: para probar.

```ts
function ventasEnMemoria(): GuardadoVentas;
```

## Funciones de `@arcli/sdk/pruebas`

### `simularArca`

Una ARCA de mentira en memoria, sin red ni certificado. Emite, numera y consulta como wsfe y wsfex, y todo lo demás del SDK es lo mismo que corre de verdad. Cada una empieza vacía.

```ts
function simularArca({ alPedir, cuit = DEFAULT_CUIT, respuestas = {} }: OpcionesSimulada = {}): ArcaSimulada;
```

## Tipos

### `AccessOptions`

```ts
interface AccessOptions {
  /** Para salir por un proxy. */
  readonly agente?: Agent;
  /** Avisa cuándo empieza y cómo termina cada login en ARCA. Con un ticket guardado no hay login. */
  readonly alPedir?: ArcaListener;
  /** El `.crt` que dio ARCA, en PEM. */
  readonly certificado: string;
  /** La clave privada con la que se pidió el certificado, en PEM. Solo firma: no sale de este programa. */
  readonly clave: KeyObject | string;
  readonly entorno: ArcaEnvironment;
  /** Por defecto, en memoria: se pierden al terminar el programa, y ARCA no da otro enseguida. */
  readonly tickets?: TicketStore;
  /** Otra dirección de WSAA, para probar contra una ARCA simulada. */
  readonly urlLogin?: string;
}
```

### `AceptacionFce`

```ts
interface AceptacionFce {
  /** Ajuste por diferencia de cambio, si la cotización no es la de la factura. */
  readonly ajuste?: number;
  /** La de quien compra, para que se le pueda cobrar. Solo si la factura es `SCA`. */
  readonly cbu?: string;
  /** Pesos de una unidad. Obligatoria si la factura no es en pesos. */
  readonly cotizacion?: number;
  readonly embargo?: number;
  /** Lo que ya se pagó. `total` si con eso queda cancelada. */
  readonly pago?: PagoFce & { readonly total?: boolean };
  readonly retenciones?: readonly RetencionFce[];
  /** Con cuánto queda: el saldo menos pagos, retenciones y embargo. ARCA lo controla. */
  readonly saldoAceptado: number;
}
```

### `AlicuotaIva`

En por ciento. Las que admite ARCA.

```ts
type AlicuotaIva = 0 | 2.5 | 5 | 10.5 | 21 | 27;
```

### `AnswerOf`

```ts
type AnswerOf<Operation> = Operation extends (...parameters: never) => Promise<infer Answer>
  ? Partially<Answer> | Promise<Partially<Answer>>
  : never;
```

### `Arca`

```ts
interface Arca {
  /** Pedir el CAEA de cada quincena, para facturar cuando ARCA no anda. */
  readonly caea: CodigosCaea;
  /** Emite con una clave por venta, guarda cada una y reintenta sin emitir dos veces. */
  readonly cola: (guardado: GuardadoVentas) => Cola;
  /** Facturas y notas E. */
  readonly exportacion: Exportacion;
  /** Emitir y consultar facturas, recibos y notas A, B, C, M y FCE. */
  readonly facturas: Facturas;
  /** Seguir las Facturas de Crédito Electrónicas, y contestar las recibidas. */
  readonly fce: Fce;
  /** Lo mismo por otro CUIT que haya autorizado a este certificado. Comparte los tickets. */
  readonly paraCuit: (cuit: number | string) => Arca;
  /** Los datos de un contribuyente, según ARCA. */
  readonly padron: Padron;
  /** Los servicios de ARCA tal como son, con el mismo acceso. */
  readonly servicios: ArcaServices;
  /** Los códigos que usa ARCA, con su descripción, y la cotización. */
  readonly tablas: Tablas;
}
```

### `ArcaEnvironment`

```ts
type ArcaEnvironment = 'produccion' | 'testing';
```

### `ArcaErrorCode`

Estable entre versiones: es lo que mira el programa de quien usa el SDK.

```ts
type ArcaErrorCode =
  | 'CERTIFICADO_INVALIDO'
  | 'CERTIFICADO_VENCIDO'
  | 'CLAVE_NO_COINCIDE'
  | 'COMPROBANTE_PARECIDO'
  | 'CONSULTA_CANCELADA'
  | 'ANTERIOR_DUDOSO'
  | 'CUIT_NO_AUTORIZADO'
  | 'ENTRADA_INVALIDA'
  | 'ERROR_ARCA'
  | 'ERROR_INESPERADO'
  | 'ERROR_SOAP'
  | 'PLAZO_VENCIDO'
  | 'RESPUESTA_ILEGIBLE'
  | 'SERVICIO_NO_AUTORIZADO'
  | 'SIN_CONEXION'
  | 'SOLICITUD_USADA'
  | 'SOLO_LECTURA'
  | 'TICKET_EN_USO'
  | 'TICKETS_SIN_LEER'
  | 'VENTA_DISTINTA'
  | 'VENTAS_SIN_GUARDAR';
```

### `ArcaErrorOptions`

```ts
interface ArcaErrorOptions {
  readonly causa?: unknown;
  readonly enviado: boolean;
  readonly estadoHttp?: number | undefined;
  readonly falla?: ArcaFault;
}
```

### `ArcaEvent`

Un pedido a ARCA que empieza o termina. No lleva el pedido, la respuesta ni la credencial.

```ts
type ArcaEvent =
  | (EventBase & {
      readonly duracionMs: number;
      /** Si el pedido pudo llegar a ARCA: ver `ArcaError`. */
      readonly enviado: boolean;
      /** `ok` si ARCA contestó, aunque haya rechazado el comprobante: eso viene en la respuesta. */
      readonly resultado: 'ok' | ArcaErrorCode;
      readonly tipo: 'fin';
    })
  | (EventBase & { readonly tipo: 'inicio' });
```

### `ArcaFault`

El `Fault` de SOAP tal como lo mandó ARCA, por ejemplo `ns1:coe.alreadyAuthenticated`.

```ts
interface ArcaFault {
  readonly codigo: string;
  readonly mensaje: string;
}
```

### `ArcaListener`

```ts
type ArcaListener = (evento: ArcaEvent) => unknown;
```

### `ArcaSender`

Hace el pedido y devuelve el elemento de la respuesta, como `callSoap`.

```ts
type ArcaSender = (
  pedido: SoapRequest,
  destino: { readonly operacion: string; readonly servicio: string },
) => Promise<XmlElement>;
```

### `ArcaSimulada`

```ts
interface ArcaSimulada {
  /** Se usa igual que la de `crearArca`. */
  readonly arca: Arca;
  /** Procesa las emisiones que quedaron en camino por `llega tarde`, en orden. */
  readonly entregarDemorados: () => void;
  /** Le pasa cada falla a una emisión, en orden, desde la próxima. Un lote cuenta como una por pedido. */
  readonly provocar: (...fallas: readonly Falla[]) => void;
}
```

### `ArcaSoloLectura`

```ts
interface ArcaSoloLectura {
  readonly caea: ConsultasCaea;
  readonly exportacion: ConsultasExportacion;
  readonly facturas: ConsultasFacturas;
  readonly fce: ConsultasFce;
  readonly paraCuit: (cuit: number | string) => ArcaSoloLectura;
  readonly padron: Padron;
  readonly servicios: ReadOnlyArcaServices;
  readonly tablas: Tablas;
}
```

### `Asociado`

El comprobante que corrige una nota, o el período si corrige varios.

```ts
type Asociado =
  | { readonly periodo: Periodo }
  | {
      /** `AAAA-MM-DD`. */
      readonly fecha?: string;
      readonly numero: number;
      readonly puntoVenta: number;
      /** El código de ARCA: 1 factura A, 6 B, 11 C. */
      readonly tipo: number;
    };
```

### `AsociadoExportacion`

El comprobante que corrige una nota.

```ts
type AsociadoExportacion = IdentidadComprobante;
```

### `Caea`

```ts
interface Caea extends Pick<QuincenaCaea, 'desde' | 'hasta' | 'orden' | 'periodo'> {
  readonly caea: string;
  /** Lo que dijo ARCA, que manda sobre el cálculo de `quincenaCaea`. */
  readonly informarHasta: string;
}
```

### `Clase`

```ts
type Clase = 'factura' | 'nota de credito' | 'nota de debito' | 'recibo';
```

### `CodigosCaea`

```ts
interface CodigosCaea extends ConsultasCaea {
  /** El CAEA de la quincena de esa fecha (hoy, si no va). Si ya se había pedido, trae ese: hay uno solo por CUIT. */
  readonly pedir: (fecha?: string) => Promise<Caea>;
}
```

### `Cola`

```ts
interface Cola {
  /**
   * Se olvida de una venta, para resolverla a mano. Si estaba en duda y la volvés a emitir, puede salir dos veces.
   */
  readonly descartar: (clave: string) => Promise<void>;
  /**
   * Emite una venta con una clave tuya, como el número de pedido. Con la misma clave y la misma venta devuelve el mismo
   * comprobante, las veces que se llame; con otra venta falla, salvo que ARCA haya rechazado la anterior.
   */
  readonly emitir: {
    (
      clave: string,
      venta: VentaExportacion,
      opciones?: WriteOptions,
    ): Promise<ConGuardado<Pendiente | ResultadoExportacion>>;
    (clave: string, venta: Venta, opciones?: WriteOptions): Promise<ConGuardado<Pendiente | Resultado>>;
  };
  /** En el orden en que se cargaron. */
  readonly listar: () => Promise<readonly VentaDeLaCola[]>;
  /** Las que quedaron en duda o no salieron. Las rechazadas no: hay que corregirlas. */
  readonly reintentar: (opciones?: WriteOptions) => Promise<ReadonlyMap<string, ResultadoDeCola>>;
  /** Reintenta cada tanto, mientras el programa siga abierto. Devuelve cómo pararlo. */
  readonly reintentarCada: (opciones: OpcionesReintento) => () => void;
}
```

### `Comparacion`

```ts
interface Comparacion {
  /** Los números que están igual en los dos lados. */
  readonly coinciden: readonly number[];
  readonly difieren: readonly {
    readonly arca: ComprobanteEmitido;
    readonly campos: readonly ('autorizacion' | 'fecha' | 'total')[];
    readonly propio: ComprobantePropio;
  }[];
  /** Están en tu lista y ARCA no los tiene. */
  readonly faltanEnArca: readonly ComprobantePropio[];
  /** Los tiene ARCA y no están en tu lista. */
  readonly faltanEnTuLista: readonly ComprobanteEmitido[];
  /**
   * Los que en ARCA tienen la misma fecha, el mismo total y el mismo receptor. Puede ser una venta emitida dos veces, o
   * dos ventas iguales: ARCA no lo distingue.
   */
  readonly parecidos: readonly (readonly ComprobanteEmitido[])[];
  /** Los números que están más de una vez en tu lista. */
  readonly repetidosEnTuLista: readonly number[];
  /** Los que no se pudieron consultar: no están en ninguna de las otras listas. Falta si se revisó todo. */
  readonly sinRevisar?: { readonly desde: number; readonly error: ArcaError; readonly hasta: number };
}
```

### `ComprobanteEmitido`

Lo que tiene ARCA de un comprobante. Un dato que no mandó, falta.

```ts
interface ComprobanteEmitido extends IdentidadComprobante {
  /** El CAE o el CAEA. */
  readonly autorizacion?: string;
  readonly documentoReceptor?: { readonly numero: string; readonly tipo: number };
  /** `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly moneda?: string;
  readonly total?: number;
  /** El del CAE o el CAEA, `AAAA-MM-DD`. */
  readonly vencimiento?: string;
}
```

### `ComprobanteFce`

Una factura o una nota del Registro de FCE. Las fechas van `AAAA-MM-DD`.

```ts
interface ComprobanteFce extends IdentidadComprobante {
  /** Si se aceptó sola, por el paso del tiempo, o la aceptó el comprador. */
  readonly aceptacion?: 'expresa' | 'tácita';
  /** El CAE o el CAEA. */
  readonly autorizacion: string;
  /** La factura que corrige una nota. */
  readonly corrige?: IdentidadFce;
  readonly cotizacion: number;
  /** El código de su cuenta corriente: la factura y sus notas comparten una. */
  readonly cuenta: number;
  readonly emisor: Parte;
  readonly estado: EstadoFce;
  /** Fecha y hora desde la que está en ese estado, como la da ARCA. */
  readonly estadoDesde: string;
  readonly fecha: string;
  readonly moneda: string;
  readonly motivosRechazo: readonly MotivoRechazo[];
  readonly receptor: Parte;
  readonly total: number;
  /** Cómo se puede negociar: `SCA`, circulación abierta, o `ADC`, agente de depósito colectivo. */
  readonly transferencia?: 'ADC' | 'SCA';
  /** Hasta cuándo se puede aceptar o rechazar: después se acepta sola. */
  readonly vencimientoAceptacion?: string;
  readonly vencimientoPago?: string;
}
```

### `ComprobantePropio`

Un comprobante como lo tiene tu sistema. Lo que falta no se compara.

```ts
interface ComprobantePropio {
  /** El CAE o el CAEA. */
  readonly autorizacion?: string;
  /** `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly numero: number;
  readonly total: Importe;
}
```

### `ComprobanteQr`

Lo que dice el QR de un comprobante.

```ts
interface ComprobanteQr {
  readonly autorizacion: { readonly codigo: string; readonly tipo: 'CAE' | 'CAEA' };
  /** Falta si el QR no la trae. */
  readonly cotizacion?: number;
  /** El de quien lo emitió, 11 números. */
  readonly cuit: string;
  /** `AAAA-MM-DD`. */
  readonly fecha: string;
  /** El código de ARCA, como `PES` o `DOL`. Falta si el QR no la trae. */
  readonly moneda?: string;
  readonly numero: number;
  readonly puntoVenta: number;
  /** Falta si es un consumidor final sin identificar. `tipo` es el código de ARCA: 80 CUIT, 86 CUIL, 96 DNI. */
  readonly receptor?: { readonly numero: string; readonly tipo: number };
  /** El código de ARCA: 1 factura A, 6 B, 11 C. */
  readonly tipo: number;
  /** En la moneda del comprobante. */
  readonly total: number;
}
```

### `ConGuardado`

```ts
type ConGuardado<Result> = Result & {
  /**
   * Pasó esto con ARCA, pero no se pudo anotar en el guardado. La próxima vez se averigua consultando: no se emite de
   * nuevo.
   */
  readonly sinGuardar?: ArcaError;
};
```

### `Concepto`

Un servicio lleva su período y cuándo vence el pago.

```ts
type Concepto =
  | {
      readonly concepto: 'productos y servicios' | 'servicios';
      readonly servicio: Periodo & {
        /** `AAAA-MM-DD`. A una nota FCE no se le informa: ARCA no la acepta con él. */
        readonly vencimientoPago: string;
      };
    }
  | { readonly concepto?: 'productos'; readonly servicio?: never };
```

### `CondicionIva`

```ts
type CondicionIva =
  | 'cliente del exterior'
  | 'consumidor final'
  | 'exento'
  | 'iva liberado'
  | 'iva no alcanzado'
  | 'monotributista social'
  | 'monotributo promovido'
  | 'monotributo'
  | 'no categorizado'
  | 'proveedor del exterior'
  | 'responsable inscripto';
```

### `Constatacion`

```ts
interface Constatacion {
  readonly comprobante: ComprobanteQr;
  /**
   * - `autorizado`: ARCA lo autorizó con estos datos.
   * - `no coincide`: no existe, o algún dato es otro. Los motivos dicen cuál.
   * - `sin revisar`: ARCA no aceptó la consulta. No dice nada del comprobante.
   */
  readonly estado: 'autorizado' | 'no coincide' | 'sin revisar';
  /** Con las palabras de ARCA. Un autorizado puede traer un aviso. */
  readonly motivos: readonly Motivo[];
}
```

### `ConsultasCaea`

```ts
interface ConsultasCaea {
  /** El CAEA de la quincena de esa fecha (hoy, si no va), o `undefined` si no se pidió. */
  readonly consultar: (fecha?: string, opciones?: QueryOptions) => Promise<Caea | undefined>;
}
```

### `ConsultasExportacion`

```ts
interface ConsultasExportacion {
  /** Uno ya emitido, o `undefined` si ARCA no lo tiene. */
  readonly consultar: (
    comprobante: IdentidadComprobante,
    opciones?: QueryOptions,
  ) => Promise<ExportacionEmitida | undefined>;
  /** Si ARCA tiene ese permiso de embarque para ese país. En testing contesta que sí a cualquiera. */
  readonly existePermiso: (permiso: string, pais: number, opciones?: QueryOptions) => Promise<boolean>;
  /**
   * Consulta el original y arma la nota que lo anula, entero o por una parte. No emite nada: revisala y pasala a
   * `emitir`. ARCA guarda algunas letras con acento como `¿`: mirá los textos antes.
   */
  readonly prepararAnulacion: (
    comprobante: IdentidadComprobante,
    opciones?: OpcionesAnulacionExportacion,
  ) => Promise<VentaExportacion>;
  /**
   * Los datos para el PDF de una recién emitida, con la venta. Le pide a ARCA los nombres del país, la moneda y las
   * unidades.
   */
  readonly prepararPdf: (
    resultado: ResultadoExportacion,
    venta: VentaExportacion,
    extras: { readonly emisor: EmisorPdf },
  ) => Promise<DatosPdfExportacion>;
  /** Como `arca.facturas.recorrer`. */
  readonly recorrer: (serie: Serie, opciones?: OpcionesRecorrido) => AsyncIterableIterator<ExportacionEmitida>;
  /** El último autorizado; 0 si no hay ninguno. */
  readonly ultimoNumero: (serie: Serie) => Promise<number>;
}
```

### `ConsultasFacturas`

```ts
interface ConsultasFacturas {
  /**
   * Compara tu lista de un punto de venta y tipo con lo que tiene ARCA, hasta el último. Un pedido por comprobante. Si
   * se corta en el medio, devuelve lo que alcanzó a revisar y dice qué números faltaron.
   */
  readonly comparar: (
    serie: Omit<IdentidadComprobante, 'numero'>,
    propios: readonly ComprobantePropio[],
    opciones?: OpcionesComparacion,
  ) => Promise<Comparacion>;
  /** Uno ya emitido, o `undefined` si ARCA no lo tiene. Solo conoce lo emitido por web service. */
  readonly consultar: (
    comprobante: IdentidadComprobante,
    opciones?: QueryOptions,
  ) => Promise<ComprobanteEmitido | undefined>;
  /**
   * Arma la nota que anula un comprobante, entero o en parte: de crédito, o de débito si el original es una nota de
   * crédito. No la emite: se revisa y se le pasa a `emitir`. ARCA no dice si el original ya tenía una nota.
   */
  readonly prepararAnulacion: (comprobante: IdentidadComprobante, opciones?: OpcionesAnulacion) => Promise<Venta>;
  /**
   * Los datos para `@arcli/pdf` de uno ya emitido, con lo que tiene ARCA. `faltan` dice lo que ARCA no guarda, como los
   * ítems: sale un renglón por alícuota. Para uno recién emitido, `datosPdf`.
   */
  readonly prepararPdf: (
    comprobante: IdentidadComprobante,
    extras: ExtrasPdf,
    opciones?: QueryOptions,
  ) => Promise<ResultadoPdf>;
  /**
   * Los emitidos de un punto de venta y tipo, del último para atrás. ARCA no los lista: es un pedido por cada uno, y se
   * piden a medida que se recorren. Si falla uno, el error dice cuál y se puede retomar con `desdeNumero`.
   */
  readonly recorrer: (
    serie: Omit<IdentidadComprobante, 'numero'>,
    opciones?: OpcionesRecorrido,
  ) => AsyncIterableIterator<ComprobanteEmitido>;
  /** El último autorizado; 0 si no hay ninguno. */
  readonly ultimoNumero: (serie: Omit<IdentidadComprobante, 'numero'>) => Promise<number>;
}
```

### `ConsultasFce`

```ts
interface ConsultasFce {
  /** Si a ese receptor, por ese monto en pesos, hay que hacerle FCE. */
  readonly corresponde: (
    datos: { readonly cuit: number | string; readonly fecha?: string; readonly monto: number },
    opciones?: QueryOptions,
  ) => Promise<ObligacionFce>;
  /** El estado de una factura con su cuenta corriente: notas, saldo y retenciones. `undefined` si ARCA no la tiene. */
  readonly cuenta: (factura: IdentidadFce, opciones?: QueryOptions) => Promise<CuentaFce | undefined>;
  /** Las que hiciste, facturas y notas, de a una página de ARCA. */
  readonly emitidas: (filtro?: FiltroFce, opciones?: QueryOptions) => AsyncIterableIterator<ComprobanteFce>;
  /** Las que te hicieron. */
  readonly recibidas: (filtro?: FiltroFce, opciones?: QueryOptions) => AsyncIterableIterator<ComprobanteFce>;
}
```

### `Cotizacion`

```ts
interface Cotizacion {
  /** De qué día es, `AAAA-MM-DD`. */
  readonly fecha?: string;
  readonly moneda: string;
  /** Cuántos pesos vale una unidad. */
  readonly valor: number;
}
```

### `CuentaFce`

Lo que se debe por una factura, con sus notas.

```ts
interface CuentaFce {
  readonly codigo: number;
  readonly cotizacion: number;
  readonly embargo: number;
  readonly estado: EstadoCuentaFce;
  readonly estadoDesde: string;
  readonly factura: ComprobanteFce;
  readonly moneda: string;
  readonly notas: readonly ComprobanteFce[];
  readonly pagado: number;
  readonly retenciones: readonly RetencionFce[];
  /** La factura, más las notas de débito y menos las de crédito que no se rechazaron. */
  readonly saldo: number;
  /** Lo que aceptó el comprador, ya sin retenciones, embargo ni pagos. Falta si todavía no se aceptó. */
  readonly saldoAceptado?: number;
}
```

### `Datos`

```ts
interface Datos {
  /** `AAAA-MM-DD`. Hoy en Argentina, si no va. */
  readonly fecha?: string;
  /** Pesos, si no va. `cotizacion` son los pesos de una unidad. */
  readonly moneda?: {
    readonly codigo: string;
    readonly cotizacion: number;
    /** Si se cobra en esa moneda. */
    readonly seCobraEnElla?: boolean;
  };
  /** Los datos opcionales de ARCA, con sus códigos. */
  readonly opcionales?: readonly { readonly id: string; readonly valor: string }[];
  readonly puntoVenta: number;
  /** Se suman al total. `id` es el código de ARCA. */
  readonly tributos?: readonly {
    readonly alicuota: number;
    readonly base: Importe;
    readonly descripcion: string;
    readonly id: number;
    readonly importe: Importe;
  }[];
}
```

### `DatosCertificado`

```ts
interface DatosCertificado {
  readonly cuit: string;
  /** El que le vas a poner al certificado en ARCA: letras, números y guiones. */
  readonly nombre: string;
  /** La razón social. */
  readonly organizacion?: string;
}
```

### `DatosExportacion`

```ts
interface DatosExportacion {
  /** El código de la actividad, si tenés que informarla. */
  readonly actividad?: number;
  readonly cliente: {
    /** El del país, de `arca.tablas.exportacion.cuitsPaises()`. Hace falta este o `idImpositivo`. */
    readonly cuitPais?: number | string;
    readonly domicilio: string;
    /** Su número de contribuyente en su país. */
    readonly idImpositivo?: string;
    readonly nombre: string;
  };
  /** `AAAA-MM-DD`. Hoy en Argentina, si no va. */
  readonly fecha?: string;
  /** Hasta 50 letras, como `Transferencia internacional`. */
  readonly formaPago: string;
  /** Español si no va. */
  readonly idioma?: 'español' | 'inglés' | 'portugués';
  readonly items: readonly ItemExportacion[];
  /** `cotizacion` son los pesos de una unidad: 1 si es en pesos (`PES`). */
  readonly moneda: {
    readonly codigo: string;
    readonly cotizacion: number;
    /** Si se cobra en esa moneda. En una nota no va. */
    readonly seCobraEnElla?: boolean;
  };
  readonly observaciones?: string;
  readonly observacionesComerciales?: string;
  /** El de destino, de `arca.tablas.exportacion.paises()`. */
  readonly pais: number;
  readonly puntoVenta: number;
}
```

### `DatosFacturaFce`

Lo que lleva una Factura de Crédito Electrónica. Va a un receptor con CUIT, y no es M ni recibo.

```ts
interface DatosFacturaFce {
  /** Letras y números, de 6 a 20. */
  readonly alias?: string;
  /** Donde te pagan: 22 números. */
  readonly cbu: string;
  /** Cómo se puede negociar: `SCA`, circulación abierta, o `ADC`, agente de depósito colectivo. */
  readonly transferencia: 'ADC' | 'SCA';
  /** `AAAA-MM-DD`. En productos, donde no hay `servicio.vencimientoPago`. */
  readonly vencimientoPago?: string;
}
```

### `DatosNotaFce`

```ts
interface DatosNotaFce {
  /**
   * Si la nota anula un comprobante que el comprador ya rechazó en el Registro de FCE: sin ese rechazo, ARCA no la
   * acepta. Las demás notas, que ajustan el saldo, van con `false`.
   */
  readonly anula: boolean;
}
```

### `DatosPdf`

Con los nombres de `@arcli/pdf`: se le pasa tal cual a `generateInvoicePdf`. El SDK no depende de ese paquete.

```ts
interface DatosPdf {
  readonly cae: string;
  readonly caeFechaVencimiento: string;
  /** El título, si no es el del tipo. */
  readonly cbteDescripcion?: string;
  readonly cbteDesde: number;
  readonly cbteFecha: string;
  readonly cbteLetra: string;
  readonly cbteTipo: number;
  readonly cbtesAsociados?: readonly {
    readonly fecha?: string;
    readonly numero: number;
    readonly puntoVenta: number;
    readonly tipo: number;
  }[];
  readonly concepto: number;
  readonly condicionVenta?: string;
  readonly cotizacion: number;
  readonly emisor: {
    readonly condicionIva: string;
    readonly cuit: string;
    readonly domicilioComercial: string;
    readonly fechaInicioActividades: string;
    readonly iibb: string;
    readonly razonSocial: string;
  };
  readonly fce?: {
    readonly anulacion?: boolean;
    readonly cbu?: string;
    readonly cbuAlias?: string;
    readonly transferencia?: string;
  };
  readonly fechaServicioDesde?: string;
  readonly fechaServicioHasta?: string;
  readonly fechaVtoPago?: string;
  readonly importeExento?: number;
  readonly importeNetoGravado: number;
  readonly importeNetoNoGravado?: number;
  readonly importeTotal: number;
  readonly importeTributos: number;
  readonly items: readonly ItemPdf[];
  readonly iva?: readonly { readonly descripcion: string; readonly id: number; readonly importe: number }[];
  readonly moneda: string;
  readonly observaciones?: string;
  readonly periodoAsociado?: { readonly desde: string; readonly hasta: string };
  readonly puntoVenta: number;
  readonly receptor: {
    readonly condicionIva: string;
    readonly documentoNro: string;
    readonly documentoTipo: string;
    readonly domicilio: string;
    readonly razonSocial: string;
  };
  readonly tributos?: readonly {
    readonly alicuota?: number;
    readonly descripcion: string;
    readonly importe: number;
  }[];
}
```

### `DatosPdfExportacion`

Con los nombres de `@arcli/pdf`: se le pasa tal cual a `generateInvoicePdf`.

```ts
interface DatosPdfExportacion extends Omit<DatosPdf, 'importeTributos' | 'items' | 'receptor'> {
  readonly condicionIvaExportacion: string;
  readonly destinoComprobante: string;
  readonly divisa: string;
  readonly fechaPago?: string;
  readonly formaPago: string;
  readonly incoterms?: string;
  readonly items: readonly {
    readonly cantidad: number;
    readonly codigo?: string;
    readonly descripcion: string;
    readonly precioUnitario: number;
    readonly subtotal: number;
    readonly unidadMedida: string;
  }[];
  readonly receptor: DatosPdf['receptor'] & { readonly cuitPais?: string; readonly idImpositivo?: string };
}
```

### `Descuento`

```ts
type Descuento =
  | { readonly importe: Importe; readonly porcentaje?: never }
  | { readonly importe?: never; readonly porcentaje: Importe };
```

### `Diagnostico`

```ts
interface Diagnostico {
  readonly certificado: DiagnosticoCertificado;
  readonly servicios: readonly DiagnosticoServicio[];
}
```

### `DiagnosticoCertificado`

```ts
interface DiagnosticoCertificado {
  /** Por qué no sirve, o qué parte no se puede leer: el certificado o la clave. */
  readonly error?: ArcaError;
  readonly estado: 'clave de otro certificado' | 'no se puede leer' | 'vencido' | 'vigente';
  /** Hasta cuándo sirve, ISO 8601. Falta si no se puede leer. */
  readonly vence?: string;
}
```

### `DiagnosticoServicio`

```ts
interface DiagnosticoServicio {
  /**
   * Si el certificado puede usarlo por ese CUIT. `sin revisar` si no se llegó a saber: el certificado no sirve, no se pudo entrar o
   * otro programa tiene el ticket. `error` dice por qué.
   */
  readonly autorizado: 'no' | 'sí' | 'sin revisar';
  /** Por qué no está autorizado o no se pudo revisar. */
  readonly error?: ArcaError;
  /** Si ARCA contesta en ese servicio, sin mirar el certificado. */
  readonly funciona: boolean;
  readonly servicio: ServicioDiagnosticable;
}
```

### `EmisorPdf`

Quién emite, como sale en el encabezado.

```ts
interface EmisorPdf {
  readonly condicionIva: CondicionIva;
  readonly domicilio: string;
  /** El número, o `Exento`. */
  readonly ingresosBrutos: string;
  /** `AAAA-MM-DD`. */
  readonly inicioActividades: string;
  readonly razonSocial: string;
}
```

### `Emitido`

```ts
interface Emitido {
  /** Sirve para armar el QR. */
  readonly comprobante: Omit<ComprobanteQr, 'autorizacion'>;
  /** `total` incluye los tributos. */
  readonly importes: Importes;
  readonly numero: number;
}
```

### `EstadoCuentaFce`

```ts
type EstadoCuentaFce =
  | 'aceptada'
  /** Pagada del todo. */
  | 'cancelada'
  /** Uno nuevo de ARCA, que esta versión no conoce. */
  | 'desconocida'
  | 'informada al agente de depósito'
  /** Todavía se puede aceptar o rechazar. */
  | 'modificable'
  | 'rechazada';
```

### `EstadoFce`

```ts
type EstadoFce =
  | 'aceptado'
  /** Uno nuevo de ARCA, que esta versión no conoce. */
  | 'desconocido'
  | 'informado al agente de depósito'
  | 'pendiente de recepción'
  | 'recibido'
  | 'rechazado';
```

### `EventBase`

```ts
interface EventBase {
  /** `escritura` es lo que emite, informa o acepta algo. */
  readonly clase: 'consulta' | 'escritura' | 'login';
  readonly entorno: 'produccion' | 'testing';
  /** El mismo en el inicio y el fin de un pedido. No se repite en el programa. */
  readonly id: number;
  /** La operación de ARCA, como `FECAESolicitar`. */
  readonly operacion: string;
  readonly servicio: string;
}
```

### `Explicacion`

```ts
type Explicacion =
  | {
      /** El dato de la venta que lo causó, si es uno. */
      readonly campo?: string;
      readonly conocido: true;
      readonly queHacer: string;
      readonly quePaso: string;
      /**
       * - `corregir`: tal como está, ARCA la va a rechazar siempre.
       * - `reintentar`: la misma venta puede salir, después de lo que dice `queHacer`. No es para repetir en un bucle.
       * - `nada`: es un aviso. No es la causa de un rechazo.
       */
      readonly siguiente: 'corregir' | 'nada' | 'reintentar';
    }
  /** El SDK no lo tiene explicado: `quePaso` es lo que dijo ARCA. */
  | { readonly conocido: false; readonly quePaso: string };
```

### `Exportacion`

```ts
interface Exportacion extends ConsultasExportacion {
  /**
   * Pide el número y el ID que siguen, y emite. Las de un mismo CUIT esperan su turno, porque comparten el ID. Un
   * rechazo o una duda no son una excepción: se mira `estado`. Si lanza un error, no se emitió nada.
   */
  readonly emitir: (venta: VentaExportacion, opciones?: OpcionesEmisionExportacion) => Promise<ResultadoExportacion>;
}
```

### `ExportacionEmitida`

```ts
interface ExportacionEmitida extends ComprobanteEmitido {
  readonly cliente?: string;
  /** El de la solicitud con la que se emitió. */
  readonly idSolicitud?: number;
  /** El código del país de destino. */
  readonly pais?: number;
}
```

### `ExtrasPdf`

Lo que ARCA no tiene y va en el papel.

```ts
interface ExtrasPdf {
  readonly cliente?: {
    /** Solo si ARCA no la tiene: en los comprobantes viejos no se informaba. */
    readonly condicionIva?: CondicionIva;
    readonly domicilio?: string;
    readonly nombre?: string;
  };
  /** `Contado`, `Cuenta corriente`. */
  readonly condicionVenta?: string;
  readonly emisor: EmisorPdf;
  /** Se agregan a las leyendas obligatorias. */
  readonly observaciones?: string;
}
```

### `FacturaExportacion`

En bienes va el incoterm, y los permisos de embarque si ya los tenés. En lo demás, cuándo se paga.

```ts
type FacturaExportacion = { readonly asociado?: never; readonly clase?: 'factura' } & (
  | {
      readonly exporta: 'bienes';
      readonly fechaPago?: never;
      readonly incoterm: Incoterm;
      readonly permisos?: readonly string[];
    }
  | {
      readonly exporta: 'otros' | 'servicios';
      /** `AAAA-MM-DD`. */
      readonly fechaPago: string;
      readonly incoterm?: Incoterm;
      readonly permisos?: never;
    }
);
```

### `Facturas`

```ts
interface Facturas extends ConsultasFacturas {
  /**
   * Pide el número que sigue y emite. Dos a la vez del mismo punto de venta y tipo esperan su turno, dentro de este
   * programa. Un rechazo o una duda no son una excepción: se mira `estado`. Si lanza un error, no se emitió nada.
   */
  readonly emitir: (venta: Venta, opciones?: WriteOptions) => Promise<Resultado>;
  /**
   * Emite varias, con un resultado por cada una y en el mismo orden. Las revisa todas antes de mandar la primera y las
   * parte según el máximo de ARCA.
   */
  readonly emitirLote: (ventas: readonly Venta[], opciones?: WriteOptions) => Promise<readonly ResultadoLote[]>;
}
```

### `Falla`

Lo que le pasa a la próxima emisión.

```ts
type Falla =
  /** Llega más tarde: ARCA no la tiene hasta `entregarDemorados()`. Si no se llama, es una que no llegó nunca. */
  | { readonly tipo: 'llega tarde' }
  /** Otro sistema emite con ese número entre que el SDK lo pide y lo usa. */
  | { readonly tipo: 'numero tomado' }
  /** ARCA la procesa, y la conexión se corta antes de la respuesta. */
  | { readonly tipo: 'respuesta perdida' }
  /** No hay conexión: no sale. */
  | { readonly tipo: 'sin conexion' }
  /** ARCA rechaza el primer comprobante del pedido, y con él los que van detrás. */
  | { readonly codigo: number; readonly mensaje?: string; readonly tipo: 'rechazo' };
```

### `Faltante`

Lo que no se sabía y salió con un texto genérico.

```ts
type Faltante = 'cliente.condicionIva' | 'cliente.domicilio' | 'cliente.nombre' | 'items';
```

### `Fce`

Contesta quien compra. Un rechazo de ARCA o una duda no son una excepción: se mira `estado`.

```ts
interface Fce extends ConsultasFce {
  /** Acepta la factura con las notas que no se rechazaron. No se puede deshacer. */
  readonly aceptar: (
    factura: IdentidadFce,
    aceptacion: AceptacionFce,
    opciones?: WriteOptions,
  ) => Promise<ResultadoFce>;
  /** Avisa que se pagó del todo una factura ya aceptada. */
  readonly informarPagoTotal: (factura: IdentidadFce, pago: PagoFce, opciones?: WriteOptions) => Promise<ResultadoFce>;
  /** Rechaza la factura entera. No se puede deshacer. */
  readonly rechazar: (
    factura: IdentidadFce,
    motivos: readonly MotivoRechazo[],
    opciones?: WriteOptions,
  ) => Promise<ResultadoFce>;
  /** Rechaza una nota, mientras la factura no esté aceptada: deja de contar en el saldo. */
  readonly rechazarNota: (
    nota: IdentidadFce,
    motivos: readonly MotivoRechazo[],
    opciones?: WriteOptions,
  ) => Promise<ResultadoFce>;
}
```

### `FiltroFce`

```ts
interface FiltroFce {
  /** El de la otra parte. */
  readonly cuit?: number | string;
  readonly estado?: Exclude<EstadoFce, 'desconocido'>;
  /** `AAAA-MM-DD`. */
  readonly fecha?: {
    readonly desde: string;
    readonly hasta: string;
    /** De qué fecha. `emisión` si no va. */
    readonly tipo?: 'aceptación' | 'emisión' | 'vencimiento de aceptación' | 'vencimiento de pago';
  };
  /** El código de ARCA: 201, 206 y 211 son las facturas A, B y C. */
  readonly tipo?: number;
}
```

### `GuardadoVentas`

Dónde quedan las ventas de una cola. Guarda textos por clave: puede ser cualquier base de datos. Lo usan a la vez todos los programas que comparten la cola.

```ts
interface GuardadoVentas {
  borrar(clave: string): Promise<void>;
  /**
   * Corre `tarea` sin que corra otra de este guardado, tampoco desde otro programa. Si el programa se corta en el medio,
   * tiene que quedar libre.
   */
  exclusivo<T>(tarea: () => Promise<T>): Promise<T>;
  /** Cuando termina, tiene que estar en el disco: con lo guardado se sabe si una venta pudo haber salido. */
  guardar(clave: string, texto: string): Promise<void>;
  leer(clave: string): Promise<string | undefined>;
  /** En el orden en que se guardaron por primera vez. */
  listar(): Promise<ReadonlyArray<{ readonly clave: string; readonly texto: string }>>;
}
```

### `IdentidadComprobante`

Cómo se nombra un comprobante. `tipo` es el código de ARCA: 1 factura A, 6 B, 11 C.

```ts
interface IdentidadComprobante {
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}
```

### `IdentidadFce`

El comprobante y quién lo emitió.

```ts
interface IdentidadFce extends IdentidadComprobante {
  readonly cuitEmisor: number | string;
}
```

### `Importe`

Un importe: `1500.5` o `'1500.50'`. Con texto no hay sorpresas de punto flotante si viene de una cuenta.

```ts
type Importe = number | string;
```

### `Importes`

```ts
interface Importes {
  /** Una por alícuota, de menor a mayor. Vacía si no hay nada gravado. */
  readonly alicuotas: readonly { readonly importe: number; readonly iva: AlicuotaIva; readonly neto: number }[];
  readonly exento: number;
  /** El importe de cada ítem, en el orden en que vinieron y antes del descuento sobre el total. */
  readonly items: readonly number[];
  readonly iva: number;
  readonly neto: number;
  readonly noGravado: number;
  readonly total: number;
}
```

### `Incoterm`

```ts
interface Incoterm {
  /** Como `FOB`. */
  readonly codigo: string;
  readonly descripcion?: string;
}
```

### `IsQuery`

```ts
type IsQuery<Operation> = Operation extends (...parameters: infer Parameters) => unknown
  ? 'senal' extends keyof NonNullable<Parameters[1]>
    ? true
    : false
  : false;
```

### `ItemConIva`

```ts
interface ItemConIva extends ItemSinIva {
  readonly iva: AlicuotaIva | 'exento' | 'no gravado';
}
```

### `ItemExportacion`

```ts
interface ItemExportacion {
  /** 1 si no va. Hasta 6 decimales. */
  readonly cantidad?: Importe;
  readonly codigo?: string;
  readonly descripcion: string;
  readonly descuento?: Descuento;
  /** El de una unidad. Hasta 6 decimales. */
  readonly precio: Importe;
  /** El código de `arca.tablas.exportacion.unidades()`. 7, unidades, si no va. */
  readonly unidad?: number;
}
```

### `ItemPdf`

```ts
interface ItemPdf {
  readonly alicuotaIva?: number;
  readonly bonificacion?: number;
  readonly cantidad: number;
  readonly descripcion: string;
  readonly importeBonificacion?: number;
  readonly precioUnitario: number;
  readonly subtotal: number;
  readonly unidadMedida: string;
}
```

### `ItemSinIva`

```ts
interface ItemSinIva {
  /** 1 si no va. Hasta 6 decimales. */
  readonly cantidad?: Importe;
  /** Para el PDF: ARCA no la recibe. */
  readonly descripcion?: string;
  /** Sobre este ítem. */
  readonly descuento?: Descuento;
  /** El de una unidad. Hasta 6 decimales. */
  readonly precio: Importe;
  /** Para el PDF, como `hora` o `kg`. */
  readonly unidad?: string;
}
```

### `LeerTabla`

```ts
type LeerTabla<Fila = Valor> = (opciones?: OpcionesTabla) => Promise<Tabla<Fila>>;
```

### `Motivo`

```ts
interface Motivo {
  /** El de ARCA. */
  readonly codigo: number;
  readonly mensaje: string;
}
```

### `Motivo`

```ts
interface Motivo {
  /** El de ARCA. */
  readonly codigo: number;
  readonly mensaje: string;
}
```

### `MotivoRechazo`

```ts
interface MotivoRechazo {
  /** El de `arca.servicios.wsfecred.consultarTiposMotivosRechazo()`. */
  readonly codigo: number;
  readonly justificacion: string;
}
```

### `NotaExportacion`

```ts
type NotaExportacion = {
  readonly clase: 'nota de credito' | 'nota de debito';
  readonly fechaPago?: never;
  readonly incoterm?: Incoterm;
} & (
  | { readonly asociado: AsociadoExportacion; readonly exporta: 'servicios'; readonly permisos?: never }
  | { readonly asociado?: AsociadoExportacion; readonly exporta: 'bienes'; readonly permisos?: readonly string[] }
  | { readonly asociado?: AsociadoExportacion; readonly exporta: 'otros'; readonly permisos?: never }
);
```

### `ObligacionFce`

```ts
interface ObligacionFce {
  /** Si por ese receptor y monto va FCE. Es así cuando quien factura es MiPyME: eso no lo dice. */
  readonly corresponde: boolean;
  /** Desde qué monto, en pesos. Falta si no está obligado. */
  readonly desde?: number;
  /** Si está obligado a recibir FCE. */
  readonly obligado: boolean;
}
```

### `OpcionesAnulacion`

```ts
interface OpcionesAnulacion extends QueryOptions {
  /**
   * Solo para una FCE, y obligatorio: `true` si el comprador ya rechazó ese comprobante en el Registro de FCE, `false` si
   * la nota nueva ajusta el saldo de la factura. Se ve con `arca.fce.cuenta`.
   */
  readonly anulaFce?: boolean;
  /** La del receptor, si ARCA no la tiene: en los comprobantes viejos no se informaba. */
  readonly condicionIva?: CondicionIva;
  /** Para anular una parte: cuánto, con IVA y tributos, en la moneda del comprobante. Si falta, todo. */
  readonly importe?: Importe;
}
```

### `OpcionesAnulacionExportacion`

```ts
interface OpcionesAnulacionExportacion extends QueryOptions {
  /** Para anular una parte: cuánto, en la moneda del comprobante. Si falta, todo. */
  readonly importe?: Importe;
}
```

### `OpcionesArca`

```ts
interface OpcionesArca extends AccessOptions, Pick<ServicesOptions, 'direcciones'> {
  /** El CUIT que factura: el del certificado, u otro que lo haya autorizado. */
  readonly cuit: number | string;
  /** Con `true` no se puede emitir ni cambiar nada en ARCA. */
  readonly soloLectura?: boolean;
}
```

### `OpcionesComparacion`

```ts
interface OpcionesComparacion extends QueryOptions {
  /** Desde qué número se compara. Si falta, el menor de tu lista. */
  readonly desdeNumero?: number;
  /** Entre un pedido y el siguiente, para no saturar a ARCA. 200 si no va. */
  readonly pausaMs?: number;
}
```

### `OpcionesCotizacion`

```ts
interface OpcionesCotizacion extends QueryOptions {
  /** La del comprobante, `AAAA-MM-DD`. Si falta, hoy. */
  readonly fecha?: string;
}
```

### `OpcionesEmisionExportacion`

```ts
interface OpcionesEmisionExportacion extends WriteOptions {
  /**
   * La de un resultado dudoso, para repetirlo con la misma venta: si aquel salió, devuelve ese comprobante; si no, lo
   * emite. Nunca salen dos. Si vuelve a fallar la conexión, queda otra vez en duda.
   */
  readonly solicitud?: SolicitudExportacion;
}
```

### `OpcionesRecorrido`

```ts
interface OpcionesRecorrido extends QueryOptions {
  /** Desde qué número se va para atrás. Para retomar, el anterior al último que se recibió. Si falta, el último. */
  readonly desdeNumero?: number;
  /** Se detiene al pasar esta fecha, `AAAA-MM-DD`: ARCA no deja emitir con una anterior a la del último. */
  readonly fechaDesde?: string;
  /** Los posteriores no se entregan, pero hay que pedirlos igual para llegar. `AAAA-MM-DD`. */
  readonly fechaHasta?: string;
  /** Cuántos entregar como mucho. */
  readonly maximo?: number;
  /** Entre un pedido y el siguiente, para no saturar a ARCA. 200 si no va. */
  readonly pausaMs?: number;
}
```

### `OpcionesReintento`

```ts
interface OpcionesReintento {
  /** Recibe lo que pasó en cada vuelta en la que hubo algo para reintentar. */
  readonly alTerminar?: (resultados: ReadonlyMap<string, ResultadoDeCola>) => void;
  /** Falló el guardado: los de ARCA vienen en los resultados. */
  readonly alFallar?: (error: unknown) => void;
  readonly minutos: number;
}
```

### `OpcionesSimulada`

```ts
interface OpcionesSimulada extends Pick<ServicesOptions, 'alPedir'> {
  /** Uno de prueba si no va. */
  readonly cuit?: number | string;
  /** Para lo que la simulada no trae, como el padrón o las tablas, o para cambiar lo que trae. */
  readonly respuestas?: RespuestasSimuladas;
}
```

### `OpcionesTabla`

```ts
interface OpcionesTabla extends QueryOptions {
  /** Pedirla de nuevo aunque esté guardada: por ejemplo, después de dar de alta un punto de venta. */
  readonly actualizar?: boolean;
}
```

### `OpcionesValidar`

```ts
interface OpcionesValidar {
  /** El CUIT que factura, para ver que el receptor sea otro. */
  readonly cuit?: number | string;
  /** El día en que se va a emitir, `AAAA-MM-DD`. Hoy en Argentina, si no va. */
  readonly hoy?: string;
}
```

### `Padron`

```ts
interface Padron {
  /** Los datos de un CUIT, o `undefined` si no está en el padrón. */
  readonly consultar: (cuit: number | string, opciones?: QueryOptions) => Promise<Persona | undefined>;
  /** Los de varios, en el orden en que se pidieron. `persona` falta si ARCA no la devolvió. */
  readonly consultarVarios: (
    cuits: readonly (number | string)[],
    opciones?: QueryOptions,
  ) => Promise<readonly { readonly cuit: string; readonly persona?: Persona }[]>;
  /** Los CUIT o CUIL de un DNI: puede haber más de uno, o ninguno. Usa `ws_sr_padron_a13`. */
  readonly cuitsPorDni: (dni: number | string, opciones?: QueryOptions) => Promise<readonly string[]>;
}
```

### `PagoFce`

```ts
interface PagoFce {
  /** Los códigos de `arca.servicios.wsfecred.consultarTiposFormasCancelacion()`: 2 es transferencia. */
  readonly formas: readonly number[];
  readonly importe: number;
}
```

### `Parte`

```ts
interface Parte {
  readonly cuit: string;
  readonly nombre: string;
}
```

### `Partially`

Con cualquier parte de menos: sirve para un pedido, una respuesta o la mitad de una.

```ts
type Partially<T> = T extends boolean | number | string
  ? T
  : T extends readonly (infer Item)[]
    ? readonly Partially<Item>[]
    : { readonly [Key in keyof T]?: Partially<T[Key]> | undefined };
```

### `PedidoCertificado`

```ts
interface PedidoCertificado {
  /** Se le puede pasar tal cual a `crearArca`. Al mostrarla no aparece: para guardarla, `guardarClave`. */
  readonly clave: KeyObject;
  /** Lo que se sube a ARCA, en PEM. No es secreto. */
  readonly pedido: string;
}
```

### `Pendiente`

No salió, y queda guardada para `reintentar`.

```ts
interface Pendiente {
  readonly error: ArcaError;
  readonly estado: 'pendiente';
}
```

### `Periodo`

```ts
interface Periodo {
  /** `AAAA-MM-DD`. */
  readonly desde: string;
  /** `AAAA-MM-DD`. */
  readonly hasta: string;
}
```

### `Persona`

Lo que dice la constancia de inscripción. Un dato que ARCA no mandó, falta.

```ts
interface Persona {
  readonly actividades: readonly { readonly codigo: number; readonly descripcion: string }[];
  /** Problemas que informa la constancia, con las palabras de ARCA: por ejemplo, un domicilio sin confirmar. */
  readonly avisos: readonly string[];
  /** Falta si con sus impuestos no alcanza para saberla. No quiere decir que sea consumidor final. */
  readonly condicionIva?: CondicionIva;
  readonly cuit: string;
  readonly domicilio?: {
    readonly codigoPostal?: string;
    readonly direccion?: string;
    readonly localidad?: string;
    readonly provincia?: string;
  };
  /** Como lo dice ARCA: `ACTIVO`, `INACTIVO`. */
  readonly estado?: string;
  /** La razón social, o el apellido y el nombre. */
  readonly nombre?: string;
}
```

### `PorClase`

Una nota dice qué corrige. Con `fce`, es de una Factura de Crédito Electrónica.

```ts
type PorClase =
  | {
      readonly asociado: Asociado;
      readonly clase: 'nota de credito' | 'nota de debito';
      readonly fce?: DatosNotaFce;
    }
  | { readonly asociado?: never; readonly clase: 'recibo'; readonly fce?: never }
  | { readonly asociado?: never; readonly clase?: 'factura'; readonly fce?: DatosFacturaFce };
```

### `PorLetra`

Una A o una M van siempre a alguien identificado. Las demás, a un consumidor final si no se dice.

```ts
type PorLetra =
  | ((VentaConIva & { readonly letra: 'B' }) & { readonly receptor?: Receptor })
  | ((VentaConIva & { readonly letra: 'A' | 'M' }) & { readonly receptor: Receptor })
  | (VentaSinIva & { readonly receptor?: Receptor });
```

### `Problema`

```ts
interface Problema {
  /** Dónde está, como se escribe en la venta: `servicio.hasta`. Vacío si no es de un dato solo. */
  readonly campo: string;
  /** El error con el que ARCA la rechazaría. Falta si ni siquiera se podría mandar. */
  readonly codigo?: number;
  readonly mensaje: string;
}
```

### `PuntoDeVenta`

```ts
interface PuntoDeVenta {
  /** Desde cuándo está de baja, `AAAA-MM-DD`. */
  readonly baja?: string;
  readonly bloqueado: boolean;
  /** Cómo emite, con las palabras de ARCA. Falta en los de exportación. */
  readonly emision?: string;
  readonly numero: number;
}
```

### `QueryOptions`

```ts
interface QueryOptions extends WriteOptions {
  readonly senal?: AbortSignal;
}
```

### `QuincenaCaea`

Los plazos son los de la RG 5782/2025, artículos 4 y 6.

```ts
interface QuincenaCaea {
  readonly desde: string;
  readonly hasta: string;
  /** Hasta cuándo se informa lo emitido y los puntos de venta sin uso: ocho días corridos después de `hasta`. */
  readonly informarHasta: string;
  readonly orden: 1 | 2;
  /** Cinco días corridos antes de `desde`. Se puede pedir hasta el último día de la quincena. */
  readonly pedirDesde: string;
  /** `AAAA-MM`. */
  readonly periodo: string;
}
```

### `ReadOnlyArcaServices`

Los servicios sin las operaciones que cambian algo en ARCA.

```ts
type ReadOnlyArcaServices = {
  readonly [Service in keyof ArcaServices]: {
    readonly [
      Operation in keyof ArcaServices[Service] as IsQuery<ArcaServices[Service][Operation]> extends true
        ? Operation
        : never
    ]: ArcaServices[Service][Operation];
  };
};
```

### `Receptor`

```ts
interface Receptor {
  readonly condicionIva: CondicionIva;
  readonly documento: {
    /** Solo números, o con puntos y guiones. */
    readonly numero: string;
    readonly tipo: 'CUIL' | 'CUIT' | 'DNI';
  };
}
```

### `RequestOf`

```ts
type RequestOf<Operation> = Operation extends (...parameters: infer Parameters) => unknown
  ? NonNullable<Parameters[0]>
  : never;
```

### `RespuestasSimuladas`

Qué contesta cada operación, con los nombres de ARCA. Para simular una falla, que lance un `ArcaError`.

```ts
type RespuestasSimuladas = {
  readonly [Service in keyof ArcaServices]?: {
    readonly [Operation in keyof ArcaServices[Service]]?: (
      pedido: RequestOf<ArcaServices[Service][Operation]>,
    ) => AnswerOf<ArcaServices[Service][Operation]>;
  };
};
```

### `Resultado`

```ts
type Resultado =
  | (Emitido & {
      readonly cae: string;
      readonly estado: 'aprobado';
      /** Avisos de ARCA: el comprobante vale igual. */
      readonly observaciones: readonly Motivo[];
      /** `AAAA-MM-DD`. Falta si ARCA no lo dijo. */
      readonly vencimientoCae?: string;
    })
  | (Emitido & {
      readonly error: ArcaError;
      /** No se sabe si salió. Se consulta el número antes de volver a emitir. */
      readonly estado: 'dudoso';
    })
  | (Emitido & {
      /** No se emitió: el número queda libre. */
      readonly estado: 'rechazado';
      /** Vacío si la rechazó por ir en un lote detrás de otra rechazada: ARCA no lo aclara. */
      readonly motivos: readonly Motivo[];
    });
```

### `ResultadoDeCola`

```ts
type ResultadoDeCola = ConGuardado<Pendiente | Resultado | ResultadoExportacion>;
```

### `ResultadoExportacion`

Como el de las demás facturas, y además la solicitud.

```ts
type ResultadoExportacion = Resultado & { readonly solicitud: SolicitudExportacion };
```

### `ResultadoFce`

```ts
type ResultadoFce =
  | {
      /** No se sabe si llegó. Se mira con `cuenta` antes de repetir. */
      readonly error: ArcaError;
      readonly estado: 'dudoso';
    }
  | { readonly estado: 'aprobado'; readonly observaciones: readonly Motivo[] }
  | { readonly estado: 'rechazado'; readonly motivos: readonly Motivo[] };
```

### `ResultadoLote`

En un lote, además, lo que no se llegó a mandar porque algo cortó antes.

```ts
type ResultadoLote = Resultado | { readonly error: ArcaError; readonly estado: 'sin enviar' };
```

### `ResultadoPdf`

```ts
interface ResultadoPdf {
  readonly datos: DatosPdf;
  readonly faltan: readonly Faltante[];
}
```

### `RetencionFce`

```ts
interface RetencionFce {
  readonly importe: number;
  /** Si el porcentaje no es el de la tabla. */
  readonly motivo?: string;
  readonly porcentaje: number;
  /** 1 nacional, 2 provincial, 3 municipal. */
  readonly tipo: number;
}
```

### `Revision`

Un dato que no se pudo revisar no dice nada: `error` cuenta por qué.

```ts
type Revision<Servicio extends string, Datos> =
  | (Datos & { readonly revisado: true; readonly servicio: Servicio })
  | { readonly error: ArcaError; readonly revisado: false; readonly servicio: Servicio };
```

### `RevisionFactura`

Lo que dice ARCA de una factura y de quien la hizo. Son hechos: no dice si conviene pagarla.

```ts
interface RevisionFactura {
  /** Si el emisor está en la base de facturas apócrifas. Las fechas y el texto, como los manda ARCA. */
  readonly apocrifo: Revision<
    'wsapoc',
    {
      readonly figura: boolean;
      readonly publicaciones: readonly {
        readonly descripcion?: string;
        readonly detectado?: string;
        readonly publicado?: string;
      }[];
    }
  >;
  /** Si ARCA autorizó el comprobante, y si no, qué dato no coincide. */
  readonly autorizacion: Revision<'wscdc', { readonly coincide: boolean; readonly motivos: Constatacion['motivos'] }>;
  readonly comprobante: ComprobanteQr;
  /** `persona` falta si el CUIT no está en el padrón. */
  readonly emisor: Revision<'ws_sr_constancia_inscripcion', { readonly persona?: Persona }>;
}
```

### `Serie`

```ts
type Serie = Omit<IdentidadComprobante, 'numero'>;
```

### `ServicesOptions`

```ts
interface ServicesOptions {
  /** De dónde salen los tickets. Sin él solo andan las consultas de estado (`FEDummy`, `dummy`…). */
  readonly acceso?: Pick<ArcaAccess, 'entorno' | 'ticket'>;
  /** Para salir por un proxy. */
  readonly agente?: Agent;
  /** Avisa cuándo empieza y cómo termina cada pedido, sin sus datos. Lo que haga no afecta al pedido. */
  readonly alPedir?: ArcaListener;
  /** El CUIT que factura o consulta: el del certificado, u otro que lo haya autorizado. */
  readonly cuit?: number | string;
  /** Otras direcciones, para probar contra una ARCA simulada. */
  readonly direcciones?: Partial<Record<keyof ArcaServices, string>>;
  readonly entorno: ArcaEnvironment;
  /** Reemplaza la conexión con ARCA, para las pruebas. El login no pasa por acá: es de `acceso`. */
  readonly enviar?: ArcaSender;
  /** Con `true`, lo que emite, informa o acepta algo en ARCA falla antes de salir, y no figura en los tipos. */
  readonly soloLectura?: boolean;
}
```

### `ServicioDiagnosticable`

```ts
type ServicioDiagnosticable = Exclude<keyof ArcaServices, 'wsaa'>;
```

### `SoapCall`

```ts
interface SoapCall {
  /** El `soapAction` del WSDL. */
  readonly action: string;
  readonly agent?: Agent;
  /** El elemento del pedido, con su `xmlns`. Falta si el WSDL no declara ninguno, como el `dummy` de wsfecred. */
  readonly body?: XmlNode;
  readonly endpoint: SoapEndpoint;
  /** La hora de ARCA, también si contestó con un error. */
  readonly onServerDate?: (date: Date) => void;
  readonly timeoutMs?: number;
}
```

### `SoapEndpoint`

```ts
interface SoapEndpoint {
  /** `1.1` es la de los servicios en Java, como el padrón; los .NET aceptan las dos. */
  readonly soapVersion: '1.1' | '1.2';
  readonly url: string;
  /** Solo para `servicios1.afip.gov.ar`, donde viven los servicios de facturación en producción. */
  readonly withoutDhe?: boolean;
}
```

### `SoapQuery`

Solo lee: se puede cancelar.

```ts
interface SoapQuery extends SoapCall {
  readonly kind: 'query';
  readonly signal?: AbortSignal;
}
```

### `SoapRequest`

```ts
type SoapRequest = SoapQuery | SoapWrite;
```

### `SoapWrite`

Emite, informa o acepta algo en ARCA. No admite `signal`: cortarla no la deshace, y deja sin saber si ARCA la tomó. Al vencer el plazo se deja de esperar, y el error lo dice en `enviado`.

```ts
interface SoapWrite extends SoapCall {
  readonly kind: 'write';
  readonly signal?: never;
}
```

### `SolicitudExportacion`

Con qué se mandó una exportación. Guardalo: con él se repite sin emitir dos veces.

```ts
interface SolicitudExportacion {
  readonly fecha: string;
  readonly id: number;
  readonly numero: number;
}
```

### `Tabla`

```ts
interface Tabla<Fila> {
  /** Si está, no se pudo actualizar: las filas son las que había en `leida`. */
  readonly error?: ArcaError;
  readonly filas: readonly Fila[];
  /** Cuándo las mandó ARCA. */
  readonly leida: Date;
}
```

### `Tablas`

Las tablas de ARCA. Se guardan una hora en memoria. Si ARCA falla y hay una guardada, vuelve esa con el `error`.

```ts
interface Tablas {
  readonly actividades: LeerTabla;
  readonly alicuotasIva: LeerTabla;
  readonly comprobantes: LeerTabla;
  readonly conceptos: LeerTabla;
  readonly condicionesIva: LeerTabla;
  /** Las de WSCDC, para constatar. */
  readonly constatacion: Readonly<Record<'comprobantes' | 'documentos' | 'modalidades', LeerTabla>>;
  /**
   * La oficial que ARCA pide si se cobra en esa moneda (error 10038): para un comprobante con fecha pasada, la del día
   * hábil anterior a esa fecha; si no, la vigente. `moneda` es el código de ARCA, como `DOL`. No se guarda.
   */
  readonly cotizacion: (moneda: string, opciones?: OpcionesCotizacion) => Promise<Cotizacion>;
  readonly documentos: LeerTabla;
  /** Las de WSFEX, que tiene las suyas: no todas coinciden con las de las facturas A, B y C. */
  readonly exportacion: Readonly<
    Record<
      | 'actividades'
      | 'comprobantes'
      | 'cuitsPaises'
      | 'idiomas'
      | 'incoterms'
      | 'monedas'
      | 'opcionales'
      | 'paises'
      | 'tipos'
      | 'unidades',
      LeerTabla
    >
  > & { readonly puntosDeVenta: LeerTabla<PuntoDeVenta> };
  readonly monedas: LeerTabla;
  readonly opcionales: LeerTabla;
  readonly paises: LeerTabla;
  readonly puntosDeVenta: LeerTabla<PuntoDeVenta>;
  readonly tributos: LeerTabla;
}
```

### `Ticket`

Lo que da WSAA. Con el ticket se entra a ARCA como el CUIT del certificado hasta que vence.

```ts
interface Ticket {
  readonly sign: string;
  readonly token: string;
  /** Fecha y hora ISO. */
  readonly vence: string;
}
```

### `TicketStore`

Dónde quedan los tickets. ARCA no da otro hasta que pasa un rato (en testing, 10 minutos), así que conviene uno que sobreviva al programa y que compartan todos los que usan el mismo certificado. `clave` sirve como nombre de archivo.

```ts
interface TicketStore {
  guardar(clave: string, ticket: Ticket): Promise<void>;
  leer(clave: string): Promise<Ticket | undefined>;
}
```

### `Valor`

Una fila de una tabla de ARCA, con la misma forma venga del servicio que venga.

```ts
interface Valor {
  /** En las condiciones de IVA, las clases de comprobante en las que vale: `A/M/C`. */
  readonly clases?: string;
  /** Siempre texto: hay códigos con ceros adelante, como la moneda `060`. */
  readonly codigo: string;
  readonly descripcion: string;
  /** `AAAA-MM-DD`. */
  readonly desde?: string;
  /** El último día en que vale, `AAAA-MM-DD`. */
  readonly hasta?: string;
  /** ARCA también manda los que ya dio de baja. */
  readonly vigente: boolean;
}
```

### `Venta`

Lo que hace falta para emitir. El número lo pide el SDK.

```ts
type Venta = Concepto & Datos & PorClase & PorLetra;
```

### `VentaBase`

```ts
interface VentaBase<Item> {
  /** Sobre el total. Con varias alícuotas se reparte según lo que pesa cada una. */
  readonly descuento?: Descuento;
  readonly items: readonly Item[];
}
```

### `VentaConIva`

Un comprobante que discrimina el IVA.

```ts
interface VentaConIva extends VentaBase<ItemConIva> {
  readonly letra: 'A' | 'B' | 'M';
  /** Si los precios y los descuentos en pesos ya tienen el IVA adentro. */
  readonly preciosConIva: boolean;
}
```

### `VentaDeCola`

```ts
type VentaDeCola = Venta | VentaExportacion;
```

### `VentaDeLaCola`

```ts
interface VentaDeLaCola {
  readonly clave: string;
  readonly estado: ResultadoDeCola['estado'];
  /** Por qué está así, si no salió bien. */
  readonly mensaje?: string;
  /** El último con el que se mandó. */
  readonly numero?: number;
  readonly venta: VentaDeCola;
}
```

### `VentaExportacion`

Una factura o nota E. El número y el ID de la solicitud los pone el SDK.

```ts
type VentaExportacion = DatosExportacion & (FacturaExportacion | NotaExportacion);
```

### `VentaSinIva`

Una C no lleva IVA, exento ni no gravado: todo va como neto.

```ts
interface VentaSinIva extends VentaBase<ItemSinIva> {
  readonly letra: 'C';
}
```

### `WriteOptions`

```ts
interface WriteOptions {
  /** Cuánto se espera la respuesta. Vencido no anula nada: ver `enviado` en `ArcaError`. */
  readonly plazoMs?: number;
}
```

### `XmlElement`

Un elemento leído. Los nombres van sin prefijo: ARCA usa uno distinto en cada servicio.

```ts
interface XmlElement {
  /** Con el nombre entero, como `xsi:nil`. */
  readonly attributes: ReadonlyMap<string, string>;
  readonly children: readonly XmlElement[];
  readonly name: string;
  /** Lo que va antes de los dos puntos, o vacío. */
  readonly prefix: string;
  /** El texto propio, sin el de los hijos. */
  readonly text: string;
}
```

### `XmlNode`

Un elemento para mandar. El orden de `children` es el del pedido: los WSDL de ARCA lo exigen.

```ts
interface XmlNode {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly children?: readonly XmlNode[];
  readonly name: string;
  readonly text?: string;
}
```
