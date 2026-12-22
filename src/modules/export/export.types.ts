import type { EmitDecisionSource } from '../billing/billing.emit-decision';
import { ARCA_DOLLAR_CODE } from '../billing/currency-codes';
import type { EmissionRejection } from '../billing/emission-response';
import type { EmittedClientSave, SaveClientRequest } from '../clients/client-to-save';
import type { SavedClientLink } from '../clients/saved-client';
import type { PdfOutcome } from '../pdf/pdf.types';
import type { PendingSaveReport } from '../pending/pending-recorder';
import type { LocalSaveReport } from '../vouchers/voucher-record-saving';

import type { ExportFreeTextValue } from './export.free-texts';
import type { ExportVoucherKind } from './export.kinds';

/** Tabla FEXGetPARAM_Tipo_Expo. */
export const EXPORT_TYPES = {
  1: 'Exportación definitiva de bienes',
  2: 'Servicios',
  4: 'Otros',
} as const;

export type ExportType = keyof typeof EXPORT_TYPES;

/** Exportacion definitiva de bienes: lleva incoterm (error 1640) y permisos de embarque. */
export const BILLS_EXPORT_TYPE: ExportType = 1;

/** Exportacion de servicios: la cotizacion es la del dia habil anterior (error 2053). */
export const SERVICES_EXPORT_TYPE: ExportType = 2;

/** Otros (tabla FEXGetPARAM_Tipo_Expo). */
export const OTHER_EXPORT_TYPE: ExportType = 4;

export const EXPORT_TYPE_VALUES: readonly ExportType[] = [BILLS_EXPORT_TYPE, SERVICES_EXPORT_TYPE, OTHER_EXPORT_TYPE];

/**
 * Los tipos 2 (servicios) y 4 (otros) no llevan permisos de embarque: ARCA exige `Permiso_existente`
 * vacio en esos comprobantes (error 1550).
 */
export const EXPORT_TYPES_WITHOUT_PERMITS: readonly ExportType[] = [SERVICES_EXPORT_TYPE, OTHER_EXPORT_TYPE];

/**
 * Solo las facturas de servicios (2) y otros (4) llevan fecha de pago: en las de bienes (1) ARCA la rechaza
 * (error 1673), igual que en las notas.
 */
export const EXPORT_TYPES_WITH_PAYMENT_DATE: readonly ExportType[] = [SERVICES_EXPORT_TYPE, OTHER_EXPORT_TYPE];

/**
 * Tipo de exportacion por defecto: la exportacion de servicios no lleva permisos de embarque ni bienes
 * fisicos, asi que es la que menos datos pide. Los bienes van con `--tipo-expo 1`.
 *
 * @alias Es otro nombre de `SERVICES_EXPORT_TYPE` a proposito: el default puede cambiar, el tipo no.
 */
export const DEFAULT_EXPORT_TYPE: ExportType = SERVICES_EXPORT_TYPE;

/** Moneda por defecto de la factura de exportacion: en WSFEX el dolar es `DOL`. */
export const DEFAULT_EXPORT_CURRENCY_CODE = ARCA_DOLLAR_CODE;

/** Codigo de unidad de medida de ARCA que se usa cuando el item no indica otra. 7 = Unidad. */
export const DEFAULT_EXPORT_UNIT_CODE = 7;

/** Idioma por defecto del comprobante. 1 = Espanol. */
export const DEFAULT_EXPORT_LANGUAGE = 1;

/**
 * Los idiomas del comprobante E por codigo, en el orden de la tabla de ARCA (`FEXGetPARAM_Idiomas`): la ficha, el
 * asistente y la ayuda los nombran de aca. La E igual los valida contra la tabla al emitir.
 */
export const EXPORT_LANGUAGES: Readonly<Record<number, string>> = { 1: 'Español', 2: 'Inglés', 3: 'Portugués' };

/** `1 español, 2 inglés, 3 portugués`, para la ayuda y las sugerencias. */
export const EXPORT_LANGUAGE_HINT = Object.entries(EXPORT_LANGUAGES)
  .map(([code, name]) => `${code} ${name.toLowerCase()}`)
  .join(', ');

/** Tope del numero de comprobante: de 1 a 99.999.999 (1520, WSFEX v3.1.0). */
export const MAX_EXPORT_VOUCHER_NUMBER = 99_999_999;

/** Tope del punto de venta de la E: de 1 a 99.998 (1510, WSFEX v3.1.0). */
export const MAX_EXPORT_POINT_OF_SALE = 99_998;

/** Tope del ID de la solicitud: `Id` es `Long (N15)` en la tabla de campos de WSFEX v3.1.0. */
export const MAX_EXPORT_REQUEST_ID = 999_999_999_999_999;

/** Sena o anticipo: el importe puede ser negativo (el anticipo que se descuenta), 0 o positivo (1810, WSFEX v3.1.0). */
export const EXPORT_ADVANCE_UNIT_CODE = 97;

/** Bonificacion: el importe tiene que ser negativo (1810, WSFEX v3.1.0; Ejemplo Request 4, "Descuento"). */
export const EXPORT_DISCOUNT_UNIT_CODE = 99;

/**
 * Unidades "solo importe" que ARCLI acepta: van a ARCA con cantidad y precio en 0 y el importe en `Pro_total_item`
 * (1775, WSFEX v3.1.0). En `--item`, `items` y el asistente se escriben como cualquier otra: cantidad x precio es el
 * importe del renglon.
 */
export const EXPORT_AMOUNT_ONLY_UNIT_CODES: readonly number[] = [EXPORT_ADVANCE_UNIT_CODE, EXPORT_DISCOUNT_UNIT_CODE];

/**
 * Sus nombres, como los da `FEXGetPARAM_UMed` (visto en testing el 13/12/2026): el detalle de un comprobante guardado
 * los nombra sin consultar la tabla.
 */
export const EXPORT_AMOUNT_ONLY_UNIT_NAMES: Readonly<Record<number, string>> = {
  [EXPORT_ADVANCE_UNIT_CODE]: 'seña/anticipo',
  [EXPORT_DISCOUNT_UNIT_CODE]: 'bonificación',
};

/**
 * La unidad 0 tambien va sin cantidad ni precio (1775), pero el manual no dice que signo lleva su importe (la 1810 solo
 * nombra la 97 y la 99), asi que ARCLI no la acepta.
 */
export const EXPORT_UNSUPPORTED_UNIT_CODE = 0;

interface ExportPermitPayload {
  readonly Dst_merc: number;
  readonly Id_permiso: string;
}

/** Cada entrada de `Actividades`: el codigo de la tabla de actividades de ARCA. */
interface ExportActivityPayload {
  readonly Id: number;
}

/** Fila de `Cmps_asoc` (`ClsFEX_Cmp_asoc`): el comprobante asociado, con los nombres de ARCA. */
export interface ExportAssociatedVoucherPayload {
  readonly Cbte_cuit: number;
  readonly Cbte_nro: number;
  readonly Cbte_punto_vta: number;
  readonly Cbte_tipo: number;
}

export interface ExportItemPayload {
  readonly Pro_bonificacion: number;
  readonly Pro_codigo: string;
  readonly Pro_ds: string;
  readonly Pro_precio_uni: number;
  readonly Pro_qty: number;
  readonly Pro_total_item: number;
  readonly Pro_umed: number;
}

/**
 * El `Cmp` que recibe `FEXAuthorize`, con los mismos nombres que ARCA: es lo que sale en `solicitud` del JSON,
 * asi que no se traduce.
 */
export interface ExportVoucherPayload {
  /** Opcional: sin actividad no va (ARCA rechaza el bloque vacio, error 2100). */
  readonly Actividades?: { Actividad: ExportActivityPayload[] };
  /** Solo en la factura: en las notas ARCA lo rechaza (error 1605). */
  readonly CanMisMonExt?: 'N' | 'S';
  readonly Cbte_nro: number;
  readonly Cbte_Tipo: number;
  readonly Cliente: string;
  /**
   * Solo en las notas, con la factura o nota E que ajustan. ARCA rechaza el bloque vacio (error 1820) y en la
   * factura no lo acepta (error 1755).
   */
  readonly Cmps_asoc?: { Cmp_asoc: ExportAssociatedVoucherPayload[] };
  /** CUIT del pais del cliente. Sin el, ARCA pide `Id_impositivo` (error 1580). */
  readonly Cuit_pais_cliente?: number;
  readonly Domicilio_cliente: string;
  readonly Dst_cmp: number;
  readonly Fecha_cbte: string;
  /** Solo en la factura de servicios u otros: en bienes y en las notas ARCA lo rechaza (error 1673). */
  readonly Fecha_pago?: string;
  readonly Forma_pago: string;
  readonly Id: number;
  readonly Id_impositivo: string;
  readonly Idioma_cbte: number;
  readonly Imp_total: number;
  readonly Incoterms: string;
  readonly Incoterms_Ds: string;
  readonly Items: { Item: ExportItemPayload[] };
  readonly Moneda_ctz: number;
  readonly Moneda_Id: string;
  readonly Obs: string;
  readonly Obs_comerciales: string;
  /**
   * Vacio en los tipos de exportacion 2 y 4: ARCA pide el campo asi (error 1550). En el resto va `N` sin
   * permisos de embarque y `S` cuando el comprobante los informa.
   */
  readonly Permiso_existente: '' | 'N' | 'S';
  /**
   * ARCA rechaza el campo (error 1720) cuando `Permiso_existente` es `N` y tampoco lo acepta en los tipos 2 y 4
   * (error 1550), asi que solo va en el `Cmp` cuando el comprobante informa permisos de embarque.
   */
  readonly Permisos?: { Permiso: ExportPermitPayload[] };
  readonly Punto_vta: number;
  readonly Tipo_expo: ExportType;
}

export interface ExportCountry {
  readonly code: number;
  readonly name: string;
}

export interface ExportCountryCuit {
  readonly countryName: string;
  readonly cuit: number;
}

/** Una fila de `FEXGetPARAM_MON`: codigo de moneda de WSFEX (`DOL`, `060`) y su nombre. */
export interface ExportCurrency {
  readonly code: string;
  readonly name: string;
}

export interface ExportIncoterm {
  readonly code: string;
  readonly name: string;
}

export interface ExportLanguage {
  readonly id: number;
  readonly name: string;
}

export interface ExportUnit {
  readonly id: number;
  readonly name: string;
}

/** Una fila de `FEXGetPARAM_Actividades`: la tabla de actividades de WSFEX, que no es la del padron. */
export interface ExportActivity {
  readonly id: number;
  readonly name: string;
}

/**
 * Una fila de `FEXGetPARAM_MON_CON_COTIZACION`: la cotizacion de aduana que WSFEX tiene publicada para una moneda
 * a una fecha. La de la fecha pedida aparece cuando ARCA la publica, asi que hasta entonces viene la anterior.
 */
export interface ExportQuotation {
  readonly code: string;
  /** Fecha de la cotizacion en formato ARCA (`yyyymmdd`), anterior a la pedida si ese dia no hubo. */
  readonly date?: string;
  readonly rate: number;
}

/** `Moneda_Id`, `Moneda_ctz` y `CanMisMonExt` ya resueltos. En pesos no hay `CanMisMonExt` (error 1605). */
interface ExportCurrencyFields {
  readonly CanMisMonExt?: 'N' | 'S';
  readonly Moneda_ctz: number;
  readonly Moneda_Id: string;
}

export interface ExportCurrencyResolution {
  readonly fields: ExportCurrencyFields;
  /** `true` si hay que pedir la cotizacion del dia a ARCA: no vino por flag ni por config. */
  readonly needsQuotation: boolean;
}

/**
 * Lo que dijo `FEXCheck_Permiso` de un permiso de embarque: `valido` si ARCA contesto `OK`, `invalido` si contesto
 * `NO` y `sin-verificar` si fallo la consulta o la respuesta no fue ninguna de las dos.
 */
export type ExportPermitCheckStatus = 'invalido' | 'sin-verificar' | 'valido';

export interface ExportPermitCheck {
  readonly permit: string;
  readonly status: ExportPermitCheckStatus;
}

/** Nombres de las tablas de ARCA que se muestran en texto, PDF y JSON. */
export interface ExportDisplayInfo {
  /** Solo en las notas: el comprobante que ajustan, con lo que trajo `FEXGetCMP`. */
  readonly associatedVoucher?: ExportAssociatedVoucherDisplay;
  /** Nombre de la fila de DST_CUIT del CUIT del pais, con el tipo de entidad: "POLONIA - Persona Jurídica". */
  readonly countryCuitName?: string;
  readonly countryName?: string;
  /** Nombre de la moneda en la tabla de WSFEX ("Dólar Estadounidense"): el PDF lo muestra como divisa. */
  readonly currencyName?: string;
  readonly incotermName?: string;
  readonly languageName?: string;
  /** Solo si el comprobante lleva permisos de embarque: lo que contesto ARCA de cada uno en la vista previa. */
  readonly permitChecks?: readonly ExportPermitCheck[];
  readonly unitNames: Readonly<Record<number, string>>;
}

/** Lo que se guarda de `ExportDisplayInfo` con el comprobante. */
export interface ExportSavedDisplay extends Omit<ExportDisplayInfo, 'associatedVoucher'> {
  readonly associatedVoucher?: Pick<ExportAssociatedVoucherDisplay, 'date'>;
}

/** Que comprobante E pedirle a `FEXGetCMP`. */
export interface ExportVoucherQuery {
  readonly arcaType: number;
  readonly number: number;
  readonly pointOfSale: number;
}

/** Un renglon de `Items` de un comprobante E ya autorizado, como lo devuelve `FEXGetCMP`. */
export interface ExportIssuedItem {
  readonly code?: string;
  readonly description: string;
  /** `Pro_bonificacion`: el CLI no la informa, asi que un item con bonificacion no se puede repetir tal cual. */
  readonly discount: number;
  readonly quantity: number;
  readonly total: number;
  readonly unit: number;
  readonly unitPrice: number;
}

/** Un permiso de embarque de un comprobante E ya autorizado (`Id_permiso` y `Dst_merc` de `FEXGetCMP`). */
export interface ExportIssuedPermit {
  /** `Dst_merc`: el país de destino de la mercadería. */
  readonly destination?: number;
  readonly permit: string;
}

/**
 * Lo que el PDF de la E imprime y `FEXGetCMP` no trae: los nombres de las tablas de ARCA y la fecha del asociado. Al
 * emitir ya se consultaron; de uno traído de ARCA los agrega `withPrintedNames` (export.printed-names.ts).
 */
export interface ExportPrintedNames {
  /** yyyymmdd. Solo en las notas. */
  readonly associatedDate?: string;
  readonly country?: string;
  readonly countryCuit?: string;
  readonly currency?: string;
  /** Solo las de los ítems. */
  readonly units?: Readonly<Record<number, string>>;
}

/**
 * Un comprobante E ya autorizado, como lo devuelve `FEXGetCMP`. La nota toma de aca los datos del cliente, el
 * destino y la moneda, y ARCA compara varios contra los del asociado (errores 2049 a 2053).
 */
export interface ExportIssuedVoucher {
  /** Solo en los que no se pudieron leer (`UnreadableVoucher`). */
  readonly unreadable?: undefined;
  readonly activities: readonly number[];
  readonly arcaType: number;
  /** El comprobante que este ajusta, si es una nota: ARCA mira su tipo en la ND de servicios (error 2055). */
  readonly associatedVoucher?: ExportVoucherQuery & { readonly cuit?: number };
  readonly cae?: string;
  /** yyyymmdd */
  readonly caeExpiration?: string;
  readonly clientAddress: string;
  readonly clientCountryCuit?: number;
  readonly clientName: string;
  readonly clientTaxId?: string;
  readonly commercialObservations?: string;
  readonly currencyCode: string;
  /** yyyymmdd */
  readonly date: string;
  readonly destinationCountry: number;
  /** Los textos que quedaron con `¿`. Solo si se buscaron los guardados (`completeWithSavedTexts`). */
  readonly doubtfulTexts?: readonly ExportFreeTextValue[];
  readonly exchangeRate: number;
  readonly exportType: ExportType;
  readonly incoterm?: string;
  readonly incotermDescription?: string;
  /** Los renglones del comprobante: al repetir una factura E se copian. */
  readonly items?: readonly ExportIssuedItem[];
  readonly language?: number;
  readonly number: number;
  readonly observations?: string;
  /** `Fecha_pago`, yyyymmdd. Solo en la factura de servicios u otros. */
  readonly paymentDate?: string;
  readonly paymentTerms?: string;
  /**
   * Los permisos de embarque (`Permisos.Permiso`): vacío si no tiene. Sin indicar, no se sabe (un guardado sin el
   * detalle).
   */
  readonly permits?: readonly ExportIssuedPermit[];
  readonly pointOfSale: number;
  /** Solo si se pidieron o quedaron guardados al emitir. */
  readonly printedNames?: ExportPrintedNames;
  /** `Id`: el de la solicitud con que se emitió. Sin definir si ARCA no lo informa o si sale de lo guardado. */
  readonly requestId?: number;
  /** `A` aprobado, `R` rechazado. */
  readonly result?: string;
  /** `CanMisMonExt`: `true` si se cobro en la misma moneda extranjera. Solo en la factura. */
  readonly sameCurrency?: boolean;
  readonly total: number;
}

/** El asociado de una nota, para la vista previa y el JSON. */
interface ExportAssociatedVoucherDisplay {
  readonly currencyCode: string;
  /** yyyymmdd */
  readonly date: string;
  readonly displayName: string;
  readonly total: number;
}

export interface ExportItemInput {
  readonly code?: string;
  readonly description: string;
  readonly quantity: number;
  /** Codigo numerico de ARCA o nombre de la tabla de unidades ("unidades", "kilogramos"). */
  readonly unit?: number | string;
  readonly unitPrice: number;
}

/** Qué decidió emitir en la E: la misma regla que en A, B y C. */
export type ExportModeSource = EmitDecisionSource;

/** El comprobante que ajusta una nota E, como llega de `--ac`/`--at`, `--apv`, `--ar` y `--acuit`. */
export interface ExportAssociatedVoucherInput {
  readonly arcaType?: number;
  readonly cuit?: string;
  /** `--afecha`: en la E la fecha sale de ARCA, asi que solo se avisa que no se usa. */
  readonly date?: string;
  readonly number?: number;
  readonly pointOfSale?: number;
  /** Atajo: `fe`, `nde` o `nce`. */
  readonly shortcut?: string;
}

/** Lo que la vista previa ya leyó de ARCA: si después falla, es lo que se sabe del comprobante. */
export interface ExportReadSoFar {
  readonly associated?: ExportIssuedVoucher;
  /** El código del destino, ya buscado en la tabla de países. */
  readonly destinationCountry?: number;
}

/** El país del cliente guardado y qué datos de ese país salieron de él (no se escribieron). */
export interface ExportSavedClientCountry {
  readonly code: number;
  readonly countryCuit: boolean;
  readonly taxId: boolean;
}

/**
 * Sin el CUIT del país ni el ID impositivo que el cliente guardado trajo para otro país que el destino resuelto (CLIENTES-1
 * PR 3): un nombre de país se compara con el código del guardado recién con la tabla de ARCA.
 */
export function withoutOtherCountryData(input: ExportVoucherInput, destinationCode: number): ExportVoucherInput {
  const saved = input.savedClientCountry;

  if (saved === undefined || saved.code === destinationCode) {
    return input;
  }

  return {
    ...input,
    clientCountryCuit: saved.countryCuit ? undefined : input.clientCountryCuit,
    clientTaxId: saved.taxId ? undefined : input.clientTaxId,
    savedClientCountry: undefined,
  };
}

/** Lo que llega de los flags o del JSON de `--cargar`; sin defaults de config todavia. */
export interface ExportVoucherInput {
  /** Codigo de la tabla de actividades de WSFEX; sin flag sale de `exportacion.actividad`. */
  readonly activity?: number;
  readonly amount?: number;
  /** Solo en las notas. */
  readonly associatedVoucher?: ExportAssociatedVoucherInput;
  readonly clientAddress?: string;
  readonly clientCountryCuit?: number;
  readonly clientName?: string;
  readonly clientTaxId?: string;
  readonly commercialObservations?: string;
  readonly currencyCode?: string;
  /**
   * Lo escrito que se saca en la 3.0.0 (`--monto`, `montoTotal`): las frases van también en los avisos, y en el
   * resultado salen en `deprecado` del `--json`.
   */
  readonly deprecations?: readonly string[];
  readonly description?: string;
  readonly destinationCountry?: string;
  readonly emit: boolean;
  readonly exchangeRate?: number;
  readonly exportType?: ExportType;
  /** Datos que salieron del JSON de `--cargar` y no de un flag: los mensajes nombran la clave, como en A, B y C. */
  readonly fromFile?: ReadonlyArray<'exchangeRate'>;
  readonly incoterm?: string;
  readonly incotermDescription?: string;
  readonly items?: readonly ExportItemInput[];
  readonly language?: number;
  readonly modeSource?: ExportModeSource;
  readonly observations?: string;
  readonly paymentDate?: string;
  readonly paymentTerms?: string;
  readonly pdf?: boolean;
  readonly permits?: readonly string[];
  readonly permitsExisting?: boolean;
  readonly pointOfSale?: number;
  readonly requestId?: number;
  readonly sameCurrency?: boolean;
  /**
   * Guardar el receptor como cliente después del CAE (`--guardar-cliente [alias]` o la clave `guardarCliente`,
   * CLIENTES-1 PR 5): ya validado (alias normalizado, no con un cliente guardado, no en una nota con asociado).
   */
  readonly saveClient?: SaveClientRequest;
  /** El cliente guardado de `--cliente` (CLIENTES-1 PR 3): ya completó el receptor; queda para el JSON y lo guardado. */
  readonly savedClient?: SavedClientLink;
  /**
   * El país del cliente guardado, si el destino se escribió por nombre y el CUIT del país o el ID impositivo salieron del
   * guardado: valen solo si el destino, ya resuelto con la tabla, es ese país (`ExportService`).
   */
  readonly savedClientCountry?: ExportSavedClientCountry;
  readonly voucherDate?: string;
  /** Factura, nota de debito o nota de credito E. Sin esto, factura. */
  readonly voucherKind?: ExportVoucherKind;
  readonly voucherNumber?: number;
}

export interface ExportResponseError {
  readonly code?: number;
  readonly message: string;
}
export interface ExportResponseSummary {
  /** El numero que informo ARCA, si lo informo. Se lee al pedirlo: ver `AuthorizationAnswer`. */
  readonly arcaNumber?: number;
  readonly cae: string | null;
  readonly caeVencimiento: string | null;
  readonly errors: readonly ExportResponseError[];
  readonly events: readonly ExportResponseError[];
  readonly observacion: string | null;
  readonly observaciones: readonly string[];
  readonly raw: unknown;
  /** Por qué lo rechazó ARCA, para guardarlo. Solo en un rechazo. */
  readonly rejection?: EmissionRejection;
  readonly resultado: string | null;
  readonly status: 'aprobado' | 'observado' | 'previsualizacion' | 'rechazado';
  readonly suggestions: readonly string[];
}

export interface ExportExecutionResult {
  /** Las de la entrada (`ExportVoucherInput.deprecations`): suman a `deprecado` del `--json`. */
  readonly deprecations?: readonly string[];
  readonly display: ExportDisplayInfo;
  readonly dryRun: boolean;
  readonly environment: 'produccion' | 'testing';
  /** Si se guardó en esta computadora (LIBRO-1), como en A, B y C (`BillingExecutionResult.localRecord`). */
  readonly localRecord?: LocalSaveReport;
  readonly payload: ExportVoucherPayload;
  /** Solo si se intento generar el PDF. */
  readonly pdf?: PdfOutcome;
  /** Lo que no se pudo hacer en la cola de pendientes con uno que se mandó: solo para avisarlo. */
  readonly pendingRecord?: PendingSaveReport;
  readonly response: ExportResponseSummary;
  /** El cliente guardado al que se facturó (`--cliente`): `clienteGuardado` en el `--json`, como en A, B y C. */
  readonly savedClient?: SavedClientLink;
  /** El nombre del país no se pudo guardar en el cliente después del CAE (`rememberSavedClientCountry`). */
  readonly savedClientCountryFailed?: unknown;
  /** Al guardar el receptor (`--guardar-cliente`): como `BillingExecutionResult.savedClientSave`. */
  readonly savedClientSave?: EmittedClientSave;
  /** El último uso no se pudo anotar después del CAE: como `BillingExecutionResult.savedClientUseFailed`. */
  readonly savedClientUseFailed?: unknown;
  readonly voucherKind: ExportVoucherKind;
  readonly warnings?: readonly string[];
  /** De `warnings`, los que aparecieron al emitir y no estaban en la vista previa. */
  readonly warningsOnEmission?: readonly string[];
}

/** Lo que se manda a `authorize`, con los nombres de las tablas resueltos para mostrar. */
export interface ResolvedExportVoucher {
  readonly display: ExportDisplayInfo;
  readonly payload: ExportVoucherPayload;
  readonly voucherKind: ExportVoucherKind;
  /** Avisos de la resolucion, como la cotizacion tomada de un dia anterior. */
  readonly warnings?: readonly string[];
}
