import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { describeInvalidInput } from '../../lib/errors/input-issue';
import { parsePassport, passportDigitsSuggestion } from '../../lib/identity/passport';
import { describeReceived, type JsonInputKeys, parseJsonInput } from '../../lib/json/json-input-issues';
import type { SaveClientFlag } from '../clients/client-to-save';
import { emailJsonSchema } from '../email/email-request';
import { associatedVoucherJsonSchema } from '../vouchers/associated-voucher.json-input';
import { ITEM_JSON_KEYS, writtenItemJsonSchema } from '../vouchers/voucher-item.json-input';

import type { BillingCommandInput } from './billing.schemas';

/**
 * Forma del JSON de `--cargar`, campo por campo. Solo valida tipos y claves: los valores (montos positivos,
 * alicuotas, conceptos...) los revisa despues `billingCommandSchema`, igual que si vinieran por flags.
 * Es `.strict()`: una clave que no esta aca es un error, para que un typo no se ignore en silencio.
 */
const ivaRateJsonSchema = z.union([z.string(), z.number()], {
  error: 'tiene que ser un texto ("general", "10.5") o un número (10.5)',
});

const associatedPeriodJsonSchema = z
  .object({
    desde: z.string().optional(),
    hasta: z.string().optional(),
  })
  .strict();

const ivaRateAmountJsonSchema = z
  .object({
    monto: z.number(),
    tasa: ivaRateJsonSchema,
  })
  .strict();

export const billingJsonInputSchema = z
  .object({
    aliasCbu: z.string().optional(),
    alicuotaIva: ivaRateJsonSchema.optional(),
    alicuotas: z.array(ivaRateAmountJsonSchema).optional(),
    anulacion: z.boolean().optional(),
    /** El asunto del email de `email`. */
    asunto: z.string().optional(),
    cbu: z.string().optional(),
    /** Un cliente guardado (alias, documento o id): completa el receptor (CLIENTES-1 PR 3). */
    cliente: z.string().optional(),
    codigoMoneda: z.string().optional(),
    comprobanteAsociado: associatedVoucherJsonSchema.optional(),
    concepto: z.string().optional(),
    condicionVenta: z.string().nullable().optional(),
    cotizacionMoneda: z.number().optional(),
    /** Una cuenta guardada (nombre o CBU): su CBU y su alias van en la factura FCE. */
    cuenta: z.string().optional(),
    descripcion: z.string().optional(),
    dia: z.number().optional(),
    /** A quién mandar el comprobante emitido: una dirección, varias separadas por coma o una lista. */
    email: emailJsonSchema.optional(),
    emitir: z.boolean().optional(),
    fechaComprobante: z.string().optional(),
    /** Guardar el receptor como cliente después del CAE: `true` sin alias, o el alias (CLIENTES-1 PR 5). */
    guardarCliente: z
      .union([z.boolean(), z.string()], { error: 'tiene que ser true, false o el alias ("acme")' })
      .optional(),
    importeExento: z.number().optional(),
    importeNoGravado: z.number().optional(),
    /** Los renglones del PDF. ARCA no los recibe: el total es su suma. */
    items: z.array(writtenItemJsonSchema).optional(),
    ivaReceptor: z.string().optional(),
    mismaMoneda: z.boolean().optional(),
    montoTotal: z.number().optional(),
    numeroDocumento: z.number().optional(),
    pdf: z.boolean().optional(),
    periodoAsociado: associatedPeriodJsonSchema.optional(),
    previsualizar: z.boolean().optional(),
    puntoVenta: z.number().optional(),
    receptorDomicilio: z.string().optional(),
    receptorNombre: z.string().optional(),
    servicioDesde: z.string().optional(),
    servicioHasta: z.string().optional(),
    tipoDocumento: z.string().optional(),
    transferencia: z.string().optional(),
    vencimientoPago: z.string().optional(),
  })
  .strict();

export type BillingJsonInput = z.infer<typeof billingJsonInputSchema>;

/** Los flags en la forma de `--cargar`: `--guardar-cliente` no puede valer `false` (es solo de la clave). */
export interface BillingFlagInput extends BillingJsonInput {
  readonly guardarCliente?: SaveClientFlag;
}

type BillingJsonKey = keyof typeof billingJsonInputSchema.shape;

/**
 * Campo de `BillingCommandInput` que alimenta cada clave del JSON; `null` si no tiene uno solo
 * (`emitir` y `previsualizar` deciden juntos `emit`). El tipo obliga a cubrir todas las claves.
 */
const BILLING_JSON_INTERNAL_KEYS = {
  aliasCbu: 'cbuAlias',
  alicuotaIva: 'ivaRate',
  alicuotas: 'ivaRateAmounts',
  anulacion: 'cancellation',
  asunto: 'emailSubject',
  cbu: 'cbu',
  cliente: 'savedClient',
  codigoMoneda: 'currencyCode',
  comprobanteAsociado: 'associatedVoucher',
  concepto: 'concept',
  condicionVenta: 'saleCondition',
  cotizacionMoneda: 'exchangeRate',
  cuenta: 'bankAccount',
  descripcion: 'pdfDescription',
  dia: 'dueDay',
  email: 'email',
  emitir: null,
  fechaComprobante: 'billingDate',
  guardarCliente: 'saveClient',
  importeExento: 'exemptAmount',
  importeNoGravado: 'untaxedAmount',
  items: 'items',
  ivaReceptor: 'ivaCondition',
  mismaMoneda: 'sameCurrency',
  montoTotal: 'totalAmount',
  numeroDocumento: 'documentNumber',
  pdf: 'pdf',
  periodoAsociado: 'associatedPeriod',
  previsualizar: null,
  puntoVenta: 'pointOfSale',
  receptorDomicilio: 'receiverAddress',
  receptorNombre: 'receiverName',
  servicioDesde: 'serviceStartDate',
  servicioHasta: 'serviceEndDate',
  tipoDocumento: 'documentType',
  transferencia: 'transferMode',
  vencimientoPago: 'paymentDueDate',
} as const satisfies Record<BillingJsonKey, keyof BillingCommandInput | null>;

/** Clave publica del JSON para cada campo interno; sirve para traducir las rutas de los errores de zod. */
export const BILLING_JSON_KEY_BY_INTERNAL_KEY: Readonly<Record<string, BillingJsonKey>> = Object.fromEntries(
  Object.entries(BILLING_JSON_INTERNAL_KEYS)
    .filter(([, internalKey]) => internalKey !== null)
    .map(([jsonKey, internalKey]): [string, BillingJsonKey] => [String(internalKey), jsonKey as BillingJsonKey]),
);

/** Lo mismo adentro de un objeto del JSON, por el campo interno que lo contiene; las que no estan se llaman igual. */
export const BILLING_JSON_NESTED_KEY_BY_INTERNAL_KEY: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  associatedVoucher: { shortcut: 'atajo' },
  ivaRateAmounts: { amount: 'monto', rate: 'tasa' },
};

/** Claves validas en cada objeto del JSON; las de un array (`alicuotas`) van sin indice. */
const KEYS_BY_PARENT: Readonly<Record<string, readonly string[]>> = {
  '': Object.keys(billingJsonInputSchema.shape),
  alicuotas: Object.keys(ivaRateAmountJsonSchema.shape),
  items: ITEM_JSON_KEYS,
  comprobanteAsociado: Object.keys(associatedVoucherJsonSchema.shape),
  periodoAsociado: Object.keys(associatedPeriodJsonSchema.shape),
};

/**
 * Nombres de flags (sin guiones) que alguien puede escribir en el JSON pensando que valen igual.
 * Solo los que no se parecen a su clave: el resto lo encuentra la comparacion por parecido.
 */
const FLAG_NAME_HINTS: Readonly<Record<string, string>> = {
  afecha: 'comprobanteAsociado.fecha',
  alias: 'aliasCbu',
  alicuota: 'alicuotaIva',
  cuil: 'tipoDocumento": "cuil" con "numeroDocumento',
  cuit: 'tipoDocumento": "cuit" con "numeroDocumento',
  dni: 'tipoDocumento": "dni" con "numeroDocumento',
  exento: 'importeExento',
  ir: 'ivaReceptor',
  nogravado: 'importeNoGravado',
  pasaporte: 'tipoDocumento": "pasaporte" con "numeroDocumento',
  pd: 'periodoAsociado.desde',
  periododesde: 'periodoAsociado.desde',
  periodohasta: 'periodoAsociado.hasta',
  ph: 'periodoAsociado.hasta',
  sd: 'servicioDesde',
  sh: 'servicioHasta',
  vencimiento: 'vencimientoPago',
  vto: 'vencimientoPago',
};

const JSON_KEYS: JsonInputKeys = { byParent: KEYS_BY_PARENT, flagHints: FLAG_NAME_HINTS };

/** Valida un comprobante del JSON de `--cargar` (`parseJsonInput`). */
export function parseBillingJsonInput(value: unknown): BillingJsonInput {
  assertPassportWithoutLetters(value);

  return parseJsonInput(billingJsonInputSchema, value, JSON_KEYS);
}

const writtenPassportSchema = z.object({ numeroDocumento: z.string(), tipoDocumento: z.literal('pasaporte') });

/** Un pasaporte con letras no se puede escribir como número: el error dice por qué, y no solo que no es un número. */
function assertPassportWithoutLetters(value: unknown): void {
  const written = writtenPassportSchema.safeParse(value);

  if (!written.success) {
    return;
  }

  const { numeroDocumento } = written.data;
  const passport = parsePassport(numeroDocumento);

  // Uno de solo dígitos, entre comillas: el error de tipo de siempre.
  if (passport.ok || /^\d*$/.test(numeroDocumento)) {
    return;
  }

  const mensaje = describeInvalidInput('"numeroDocumento"', passport.reason, numeroDocumento);

  throw new InputValidationError(
    `En el JSON de \`--cargar\`: ${mensaje}`,
    { campos: [{ mensaje, ruta: ['numeroDocumento'] }] },
    passport.digits && passportDigitsSuggestion(`"numeroDocumento": ${Number(passport.digits)}`),
  );
}

/** El JSON de `--cargar` es un comprobante (objeto) o un lote (array no vacio). Devuelve los items sin validar. */
export function readBillingJsonItems(source: unknown): unknown[] {
  if (Array.isArray(source)) {
    if (source.length === 0) {
      throw new InputValidationError('El JSON de `--cargar` es un lote vacío: no hay comprobantes para procesar.');
    }

    return source;
  }

  if (typeof source !== 'object' || source === null) {
    throw new InputValidationError(
      `El JSON de \`--cargar\` tiene que ser un objeto o un array de objetos y es ${describeReceived(source)}.`,
    );
  }

  return [source];
}
