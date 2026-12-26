import { ARCA_DOLLAR_CODE } from './currency-codes';

/*
 * Los valores de ARCA de la E (WSFEX): tipos de exportación, idiomas, unidades y topes, con los que ARCLI pone si no se
 * indica otro.
 */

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

/** Otras unidades (`FEXGetPARAM_UMed`): la de una que ARCA no tiene, como la hora. */
export const EXPORT_OTHER_UNIT_CODE = 98;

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
