import type { LocalDataErrorReason } from '../local-data/local-data-error';

import type { ImportCandidate, ImportOutcome } from './voucher-import.plan';

/**
 * El puerto de los comprobantes guardados en esta computadora (ARQ-12). El adaptador sobre SQLite está en
 * src/services/data; lo usa LIBRO-1. Un comprobante se identifica por su CAE, y tipo + punto de venta + número es
 * único entre los que no fueron reemplazados.
 */

/** Tipo, punto de venta y número: lo que ARCA numera. */
export interface VoucherNumber {
  readonly numero: number;
  readonly puntoVenta: number;
  /** El código de ARCA del tipo de comprobante (`11` es Factura C). */
  readonly tipo: number;
}

/** Una fila de `alicuotas_iva`; `orden` es la posición en la lista. */
interface RecordIvaAliquot {
  /** El código de ARCA de la alícuota (`5` es 21%). */
  readonly alicuotaId: number;
  readonly baseCentavos: number;
  readonly importeCentavos: number;
}

/** Una fila de `tributos`. `alicuota` en texto decimal (`"3.5"`). */
interface RecordTax {
  readonly alicuota?: string;
  readonly baseCentavos?: number;
  readonly descripcion?: string;
  readonly importeCentavos: number;
  readonly tributoId: number;
}

/** Una fila de `opcionales`. */
interface RecordOptional {
  readonly opcionalId: string;
  readonly valor?: string;
}

/** Una fila de `asociados`: el comprobante que ajusta una nota. `fecha` en `YYYY-MM-DD`. */
interface RecordAssociated {
  readonly cuit?: string;
  readonly fecha?: string;
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Una fila de `items`: cantidad, precio, bonificación y total en texto decimal con 6 decimales (`"2.500000"`). */
export interface RecordItem {
  readonly alicuotaIvaId?: number;
  readonly bonificacion?: string;
  readonly cantidad?: string;
  readonly codigo?: string;
  readonly descripcion?: string;
  /** Si el ítem fue a ARCA (los de la E) o solo lo tiene ARCLI (los de A/B/C, para el PDF). */
  readonly enviadoAArca: boolean;
  readonly precioUnitario?: string;
  readonly total?: string;
  readonly unidad?: number;
}

/** La fila de `exportacion` (solo la E). */
interface RecordExport {
  readonly formaPago?: string;
  /** El `Id` de la solicitud a `FEXAuthorize`. */
  readonly idSolicitud?: number;
  readonly idioma?: number;
  readonly incoterm?: string;
  readonly incotermDescripcion?: string;
  readonly observaciones?: string;
  readonly observacionesComerciales?: string;
  readonly permisoExistente?: string;
  readonly tipoExpo?: number;
}

/** Una fila de `permisos` (solo la E). */
interface RecordPermit {
  readonly destino?: number;
  readonly permiso: string;
}

/**
 * Un crudo para `documentos`, en JSON: `entrada`, `solicitud`, `respuesta`, `consulta`, `pdf-entrada` (lista abierta).
 * Nunca el `Auth` (token y sign): el adaptador lo saca igual si viene.
 */
export interface RecordDocument {
  readonly clase: string;
  readonly contenido: unknown;
  /** La operación de ARCA (`FECAESolicitar`, `FEXAuthorize`), si es una solicitud o una respuesta. */
  readonly operacion?: string;
}

/**
 * Un comprobante para guardar. Lo mínimo (CAE, número, fecha, total) es obligatorio; el detalle (LIBRO-1) es opcional y
 * lo que no viene queda NULL: "no se sabe". Cada nombre es el de su columna del esquema v1 en camelCase. Fechas
 * `YYYY-MM-DD`, dinero en centavos enteros y cotización en texto con 6 decimales (`"1515.500000"`).
 */
export interface VoucherRecord extends VoucherNumber {
  readonly cae: string;
  /** `YYYY-MM-DD`. */
  readonly fecha: string;
  /** Cómo entró: `emitido`, `arca`, `importado` (lista abierta). */
  readonly fuente: string;
  /** `wsfe` o `wsfex` (lista abierta). */
  readonly servicio: string;
  readonly totalCentavos: number;

  /** Los códigos de actividad de la E. */
  readonly actividades?: readonly number[];
  readonly alicuotasIva?: readonly RecordIvaAliquot[];
  readonly asociados?: readonly RecordAssociated[];
  readonly caeVencimiento?: string;
  readonly concepto?: number;
  /**
   * La que va en el PDF (una clave de `SALE_CONDITION_LABELS` o texto libre, como se escribió). Solo la tiene ARCLI: ARCA
   * nunca la pisa.
   */
  readonly condicionVenta?: string;
  readonly cotizacion?: string;
  readonly cotizacionFecha?: string;
  /** Solo la tiene ARCLI: ARCA nunca la pisa. */
  readonly descripcion?: string;
  /**
   * `true`: las listas (alícuotas, tributos, opcionales, asociados, ítems, permisos) están enteras, y una vacía es "no
   * tiene". Sin indicar, "no se sabe": completar desde ARCA las escribe.
   */
  readonly detalleCompleto?: boolean;
  /** Solo para guardar: leer no los devuelve. */
  readonly documentos?: readonly RecordDocument[];
  readonly exentoCentavos?: number;
  readonly exportacion?: RecordExport;
  /**
   * Lo que no tiene columna, con espacio de nombres (`{ "wsfex": { "fechaPago": "2026-11-30" } }`). El emisor de la
   * config al emitir va en `arcli.emisor` (voucher-record-issuer.ts) y los nombres que imprime el PDF de la E, en
   * `arcli.exportacion` (voucher-record-export-extras.ts).
   */
  readonly extras?: Readonly<Record<string, unknown>>;
  readonly items?: readonly RecordItem[];
  readonly ivaCentavos?: number;
  /** El mismo para todos los comprobantes de un `--cargar` con varios. */
  readonly loteId?: string;
  /**
   * El cliente guardado al que se facturó (`--cliente`, CLIENTES-1 PR 3): su id en clientes.db. Solo lo tiene ARCLI;
   * `findByReceiver` encuentra por él lo que no tiene documento (la E).
   */
  readonly clienteId?: string;
  readonly mismaMoneda?: boolean;
  readonly moneda?: string;
  readonly netoCentavos?: number;
  readonly noGravadoCentavos?: number;
  readonly observacionesArca?: readonly string[];
  readonly opcionales?: readonly RecordOptional[];
  readonly periodoAsociadoDesde?: string;
  readonly periodoAsociadoHasta?: string;
  readonly permisos?: readonly RecordPermit[];
  readonly receptorCondicionIva?: number;
  readonly receptorCuitPais?: string;
  /** En A/B/C solo lo tiene ARCLI: ARCA nunca lo pisa. */
  readonly receptorDomicilio?: string;
  readonly receptorIdImpositivo?: string;
  /** En A/B/C solo lo tiene ARCLI: ARCA nunca lo pisa. */
  readonly receptorNombre?: string;
  /** Solo dígitos. */
  readonly receptorNumeroDocumento?: string;
  readonly receptorPais?: number;
  readonly receptorTipoDocumento?: number;
  readonly resultado?: string;
  readonly servicioDesde?: string;
  readonly servicioHasta?: string;
  readonly tributos?: readonly RecordTax[];
  readonly tributosCentavos?: number;
  readonly vencimientoPago?: string;
}

/** Lo guardado, con cuándo se guardó (ISO UTC). Trae el detalle que haya, sin `documentos`. */
export interface StoredVoucherRecord extends Omit<VoucherRecord, 'documentos'> {
  readonly savedAt: string;
}

/**
 * Un dato que ARCA informó distinto de lo guardado: vale el de ARCA (`arca`) y el anterior (`previous`) queda en el
 * evento `diferencia`. `field` es el nombre del campo de `VoucherRecord`.
 */
interface RecordDifference {
  readonly arca: unknown;
  readonly field: string;
  readonly previous: unknown;
}

/**
 * Qué pasó al guardar:
 *
 * - `saved`: era nuevo.
 * - `already-saved`: ya estaba con el mismo CAE y número. Se completa sin pisar: lo que faltaba se llena (evento
 *   `completado`), lo que solo tiene ARCLI no se toca y, si lo que llega es de ARCA (`fuente = 'arca'`) y no coincide
 *   con lo guardado, vale lo de ARCA y vuelve en `differences` (evento `diferencia` con lo anterior), salvo un texto que
 *   solo cambió en las letras que ARCA no guarda (`isArcaRewrite`): queda el guardado. Las listas solo se
 *   escriben si lo guardado no tenía el detalle completo. Si ese CAE fue reemplazado, no se toca y `replacedBy` es el
 *   CAE vigente de ese número: el reemplazado no vuelve a valer. Lo mismo, sin guardar nada, si llega de un archivo
 *   (`fuente = 'importado'`) otro CAE para un número guardado: un archivo no reemplaza.
 * - `cae-on-other-number`: el CAE ya estaba con otro número; no se pisa (queda un evento `conflicto-numero`, uno por
 *   CAE y número aunque llegue varias veces).
 * - `replaced`: el número tenía otro CAE; el anterior queda marcado como reemplazado (evento `reemplazo`).
 */
export type SaveOutcome = (
  | { readonly kind: 'already-saved'; readonly replacedBy?: string }
  | { readonly kind: 'cae-on-other-number'; readonly saved: VoucherNumber }
  | { readonly kind: 'replaced'; readonly previousCae: string }
  | { readonly kind: 'saved' }
) &
  SaveDifferences &
  SaveSideEffects;

/**
 * Lo que ARCA cambió de lo guardado. Solo puede estar en `already-saved` (completar uno guardado), y solo si cambió
 * algo; está en todas las formas para leerlo sin mirar `kind` antes.
 */
interface SaveDifferences {
  readonly differences?: readonly RecordDifference[];
}

/**
 * Lo que pasó además al guardar, para que quien llama avise (LIBRO-1). Cada clave está solo si pasó:
 *
 * - `recovered`: la base estaba dañada; se apartó y se repuso antes de guardar.
 * - `backupFailed`: lo guardado quedó, pero la copia diaria no se pudo hacer (`reason`, la de `LocalDataError`).
 * - `restoredTables`: a la base le faltaban esas tablas (alguien las borró) y se volvieron a crear vacías. Lo que
 *   tenían de cada comprobante se completa desde ARCA al consultarlo; lo demás, solo volviendo a una copia.
 */
export interface SaveSideEffects {
  readonly recovered?: LocalDataRecovery;
  readonly restoredTables?: readonly string[];
  readonly backupFailed?: { readonly reason: LocalDataErrorReason };
}

/**
 * Una base dañada que se apartó y se repuso, o una que faltaba y se repuso porque había copias o una apartada al lado
 * (ARQ-12 PR 4b). Nada se borra.
 */
export interface LocalDataRecovery {
  /** `true` si la base no estaba (no se apartó nada ahora); si estaba dañada, no está. */
  readonly missing?: true;
  /**
   * Donde quedó la dañada: `comprobantes.rota-<día>-<hora>.db`, en la carpeta de la base (con su `-journal`). Si la
   * base faltaba (`missing`), la apartada más nueva que había, que puede ser vieja; sin ninguna, no está.
   */
  readonly setAside?: string;
  /** La copia desde la que se repuso (queda donde estaba); sin copia sana, no está y la base nueva salió vacía. */
  readonly restoredFrom?: string;
}

/** Un vecino de un período: un comprobante vigente fuera del período, por su número y su fecha (`YYYY-MM-DD`). */
export interface PeriodNeighbor {
  readonly fecha: string;
  readonly fuente: string;
  readonly numero: number;
}

/**
 * Un tipo y punto de venta con algún comprobante vigente guardado, y sus vecinos fuera de un período, para controlar
 * los bordes del Libro IVA Digital (`voucher-series.ts`). Cada vecino está solo si lo hay.
 */
export interface PeriodBoundary {
  readonly puntoVenta: number;
  readonly tipo: number;
  /** El vigente de número más alto con fecha anterior al período. */
  readonly previous?: PeriodNeighbor;
  /** El vigente de número más bajo con fecha posterior al período. */
  readonly next?: PeriodNeighbor;
}

/** Una fila de `ultimos_numeros`: el último número que informó ARCA y cuándo se le preguntó (ISO UTC). */
export interface LastNumber {
  readonly consultadoEl: string;
  /** 0 es "todavía ninguno". */
  readonly numero: number;
  readonly puntoVenta: number;
  readonly tipo: number;
}

/** Las tres lecturas del Libro IVA de un período, de la misma base (`readPeriod`). */
export interface VoucherPeriod {
  readonly boundaries: readonly PeriodBoundary[];
  readonly lastNumbers: readonly LastNumber[];
  readonly records: readonly StoredVoucherRecord[];
}

/**
 * Lo que se sabe del receptor de un comprobante guardado, y cuál es ese comprobante: los datos del receptor como
 * quedaron en él.
 */
export type ReceiverVoucher = Pick<
  StoredVoucherRecord,
  | 'cae'
  | 'fecha'
  | 'numero'
  | 'puntoVenta'
  | 'receptorCondicionIva'
  | 'receptorCuitPais'
  | 'receptorDomicilio'
  | 'receptorIdImpositivo'
  | 'receptorNombre'
  | 'receptorNumeroDocumento'
  | 'receptorPais'
  | 'receptorTipoDocumento'
  | 'servicio'
  | 'tipo'
>;

/** Un receptor de lo guardado (`listReceivers`): cuántos vigentes tiene y su último. */
export interface VoucherReceiver {
  /** Cuántos vigentes tiene, de cualquier tipo (facturas, notas, recibos). */
  readonly cantidad: number;
  /** Los clientes guardados con que se le facturó (`cliente_id`), sin repetir y en ningún orden fijo. */
  readonly clienteIds: readonly string[];
  /** El vigente más nuevo por fecha del comprobante y, en la misma fecha, por número. */
  readonly ultimo: ReceiverVoucher;
}

/**
 * Lo que solo tiene ARCLI de un comprobante ya guardado, corregido después de emitir: el asistente pregunta lo del PDF
 * después del CAE, y lo que quedó impreso gana sobre lo que se guardó al emitir. Cada campo sin indicar no se toca;
 * `null` lo vacía. No es "completar desde ARCA" (`save`), que nunca pisa nada.
 */
export interface ArcliDataCorrection {
  readonly condicionVenta?: string | null;
  readonly descripcion?: string | null;
  /** Solo en A/B/C: en la E lo informa ARCA, y no se toca. */
  readonly receptorDomicilio?: string | null;
  /** Solo en A/B/C: en la E lo informa ARCA, y no se toca. */
  readonly receptorNombre?: string | null;
  /** Claves de `extras` que reemplazan enteras a las que estaban (`arcli.emisor`); las demás quedan. */
  readonly extras?: Readonly<Record<string, unknown>>;
}

/** Los errores de la base son `LocalDataError` (src/modules/local-data/local-data-error.ts). */
export interface VoucherRecordStore {
  save(record: VoucherRecord): Promise<SaveOutcome>;
  /**
   * Varios en una sola transacción (lo que trae ARCA para `ultimos`): un resultado por registro, en el mismo orden. Si
   * uno es inválido o falla, no queda ninguno.
   */
  saveAll(records: readonly VoucherRecord[]): Promise<readonly SaveOutcome[]>;
  /** Solo entre los que no fueron reemplazados. */
  findByNumber(number: VoucherNumber): Promise<StoredVoucherRecord | undefined>;
  /** Una sola lectura: los vigentes de esos números (los que no están no vienen, sin un orden fijo). */
  findByNumbers(tipo: number, puntoVenta: number, numeros: readonly number[]): Promise<readonly StoredVoucherRecord[]>;
  /**
   * Los vigentes con ese número de documento del receptor (solo dígitos), del más nuevo al más viejo por fecha del
   * comprobante y, en la misma fecha, por número; hasta `limit` (CLIENTES-1 PR 2: los últimos de `clientes ver`). No
   * mira el tipo de documento: el número de un CUIT y el de un DNI no se cruzan (11 dígitos contra 6 a 8); el de un pasaporte
   * podría. Con `clienteId`, también los facturados a ese cliente guardado (`--cliente`, CLIENTES-1 PR 3), aunque no tengan su
   * documento (la E); cada uno una vez. Sin documento ni cliente, `[]`.
   */
  findByReceiver(
    numeroDocumento: string | undefined,
    limit: number,
    clienteId?: string,
  ): Promise<readonly StoredVoucherRecord[]>;
  /**
   * Una sola lectura: los receptores de los vigentes, con cuántos tiene cada uno y su último (para "Agregar desde tus
   * comprobantes" de Clientes): solo los que se pueden guardar como cliente. Uno de A, B o C es su número de
   * documento, sin mirar si es CUIT, CUIL o DNI (como `findByReceiver` y como clientes.db: un CUIT y un CUIL con el
   * mismo número son el mismo); los comprobantes con otro documento (CDI, pasaporte) o a consumidor final sin
   * identificar (tipo 99 o número 0) no cuentan. Uno sin documento (la E) tiene que tener país y nombre: es su país y su
   * ID impositivo (sin espacios ni guiones y en mayúsculas) o, sin ID, su país, su nombre (en minúsculas) y su CUIT del
   * país; quien lo usa junta los que son el mismo según `findSameForeignClient`. Del que tiene más al que tiene menos
   * y, con la misma cantidad, del último más nuevo al más viejo (fecha, número, punto de venta y tipo). Sin base, `[]`.
   */
  listReceivers(): Promise<readonly VoucherReceiver[]>;
  /**
   * Lo que usa el Libro IVA Digital de un mes, en una sola lectura que ve la base como estaba en un momento (otro
   * proceso no puede guardar en el medio). Sin base, las tres listas vacías. Un período inválido o al revés es un
   * error de entrada.
   * - `records`: los vigentes con fecha entre `desde` y `hasta` (`YYYY-MM-DD`, los dos incluidos), con su detalle, por
   *   tipo, punto de venta y número. Vienen todos, también los que no tienen el detalle completo.
   * - `boundaries`: cada tipo y punto de venta con algún vigente guardado, por tipo y punto de venta, con el último
   *   antes de `desde` y el primero después de `hasta`. Los del período no son vecinos.
   * - `lastNumbers`: lo que se anotó con `recordLastNumber`, por tipo y punto de venta.
   */
  readPeriod(desde: string, hasta: string): Promise<VoucherPeriod>;
  /**
   * Vincula un comprobante ya guardado con un cliente guardado después de emitir (`cliente_id`, CLIENTES-1 PR 5: el
   * asistente guarda el receptor después del PDF). Solo si no tenía cliente: uno ya vinculado no se pisa. `linked` dice
   * si quedó vinculado ahora; un CAE que no está, `false`. Es una escritura: devuelve lo que pasó además, como `save`.
   */
  linkClient(cae: string, clienteId: string): Promise<SaveSideEffects & { readonly linked: boolean }>;
  /**
   * Corrige lo que solo tiene ARCLI de un comprobante vigente (`ArcliDataCorrection`), con un evento `corregido` que
   * guarda lo anterior. `corrected` dice si cambió algo: un CAE que no está, uno reemplazado o lo mismo que ya estaba,
   * `false`, sin escribir (sin base no la crea). Es una escritura: devuelve lo que pasó además, como `save`.
   */
  correctArcliData(
    cae: string,
    correction: ArcliDataCorrection,
  ): Promise<SaveSideEffects & { readonly corrected: boolean }>;
  /**
   * El último número que informó ARCA para ese tipo y punto de venta (`ultimos_numeros`), con la hora del reloj. Es
   * una escritura: devuelve lo que pasó además (`recovered`, `backupFailed`), como `save`.
   */
  recordLastNumber(tipo: number, puntoVenta: number, numero: number): Promise<SaveSideEffects>;
}

/**
 * Lo que usa importar un archivo (`fuente = 'importado'`), del mismo adaptador. Cada comprobante se crea o se completa:
 * ninguno cambia un dato guardado ni reemplaza a otro (`planImport`).
 */
export interface VoucherImportStore {
  /**
   * Lo que haría `importAll`, sin escribir. Sin base, no hay nada guardado y no se crea. `repeated`, los códigos que el
   * archivo trae en varios números (`repeatedCodes`).
   */
  previewImport(
    candidates: readonly ImportCandidate[],
    repeated: ReadonlySet<string>,
  ): Promise<readonly ImportOutcome[]>;
  /** Todos en una transacción: si uno falla, no queda ninguno. Decide de nuevo, con lo que haya en ese momento. */
  importAll(
    candidates: readonly ImportCandidate[],
    repeated: ReadonlySet<string>,
  ): Promise<SaveSideEffects & { readonly outcomes: readonly ImportOutcome[] }>;
  /** Si alguno de esos CAE está guardado, aunque esté reemplazado. */
  hasAnyCae(caes: readonly string[]): Promise<boolean>;
}
