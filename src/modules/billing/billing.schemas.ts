import { z } from 'zod';

import { describeInvalidCbu, parseCbu } from '../../lib/identity/cbu';
import { describeInvalidCbuAlias, parseCbuAlias } from '../../lib/identity/cbu-alias';
import { CUIT_LENGTH_REASON, parseCuit } from '../../lib/identity/cuit';
import { DNI_LENGTH_REASON } from '../../lib/identity/dni';
import {
  AMOUNT_DECIMALS,
  amountReason,
  EXCHANGE_RATE_DECIMALS,
  formatArgentineAmount,
} from '../../lib/numbers/argentine-amount';
import { isPositiveInteger, POSITIVE_INTEGER_REASON } from '../../lib/numbers/strict-integer';
import { currencyCodeLengthReason } from '../../lib/text/currency-code';
import { DEFAULT_CURRENCY_CODE } from '../catalog/currency-defaults';
import { saleConditionSchema } from '../catalog/sale-condition';

import { PDF_DESCRIPTION_MAX } from './pdf-description';

const BILLING_CONCEPT_ALIASES = {
  p: 'productos',
  producto: 'productos',
  productos: 'productos',
  ps: 'productos-servicios',
  'productos-y-servicios': 'productos-servicios',
  'productos-servicios': 'productos-servicios',
  s: 'servicios',
  servicio: 'servicios',
  servicios: 'servicios',
} as const;

export const billingConceptValueSchema = z.enum(['productos', 'productos-servicios', 'servicios']);
const billingConceptSchema = z.preprocess((value) => {
  if (typeof value !== 'string') {
    return value;
  }

  const normalizedValue = value.trim().toLowerCase();

  return BILLING_CONCEPT_ALIASES[normalizedValue as keyof typeof BILLING_CONCEPT_ALIASES] ?? value;
}, billingConceptValueSchema);
/** @internal Exportado para los tests. */
export const billingDocumentTypeSchema = z.enum(['consumidor-final', 'cuil', 'cuit', 'dni']);
export const billingIvaConditionSchema = z.enum([
  'cliente-del-exterior',
  'consumidor-final',
  'iva-liberado',
  'iva-no-alcanzado',
  'monotributista-social',
  'monotributo-trabajador-independiente-promovido',
  'proveedor-del-exterior',
  'responsable-inscripto',
  'responsable-monotributo',
  'sujeto-exento',
  'sujeto-no-categorizado',
]);

const IVA_RATE_VALUES = ['0', '2.5', '5', '10.5', '21', '27'] as const;

/** Nombres con que ARCA llama a las alicuotas mas usadas; se aceptan igual que el numero. */
export const IVA_RATE_ALIASES: Readonly<Record<string, (typeof IVA_RATE_VALUES)[number]>> = {
  cero: '0',
  general: '21',
  incrementada: '27',
  reducida: '10.5',
};

export const IVA_RATE_HINT = 'general (21), reducida (10.5), incrementada (27), cero (0), 5 o 2.5';

/** Acepta el alias o el numero: "reducida", "10,5", "10.5" o "10.5%". Otro valor queda como se escribio, para el error. */
function normalizeIvaRateInput(value: unknown): unknown {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return value;
  }

  const normalized = String(value).trim().toLowerCase();
  const rate = IVA_RATE_ALIASES[normalized] ?? normalized.replace(',', '.').replace(/%$/, '');

  return IVA_RATE_VALUES.find((known) => known === rate) ?? value;
}

export const billingIvaRateSchema = z.preprocess(
  normalizeIvaRateInput,
  z.enum(IVA_RATE_VALUES, {
    error: (issue) => `La alícuota "${String(issue.input)}" no es válida. Usá ${IVA_RATE_HINT}.`,
  }),
);

/**
 * Un valor que no cumple su regla: el mensaje es solo el motivo (el de `src/lib`, el mismo que en los flags y en el
 * asistente), y `describeZodIssues` le pone el dato (`subject`, si depende de otro dato) y el valor.
 */
function invalidValueIssue(value: number | string, reason: string, subject?: string) {
  return { code: 'custom' as const, message: reason, params: { invalidValue: value, subject } };
}

/** Importe positivo con los decimales que acepta ARCA: 2 en importes y 6 en la cotizacion. */
function positiveAmountSchema(decimals = AMOUNT_DECIMALS) {
  return z.number().superRefine((value, context) => {
    const reason = amountReason(value, decimals);

    if (reason) {
      context.addIssue(invalidValueIssue(value, reason));
    }
  });
}

/** Tope de los importes de WSFEv1: Double (13+2), menos que 10^13. */
const WSFE_AMOUNT_LIMIT = 10_000_000_000_000;

/** PtoVta es Int (5) y va de 1 a 99.998 (WSFEv1, 10004; el del asociado, 10058). */
export const MAX_WSFE_POINT_OF_SALE = 99_998;

/** CbteDesde, CbteHasta y el Nro del asociado son Long (8): de 1 a 99.999.999 (WSFEv1, 10008 y 10059). */
export const MAX_WSFE_VOUCHER_NUMBER = 99_999_999;

/**
 * Importe de A, B, C, FCE o recibo: los importes de WSFEv1 (ImpTotal, ImpNeto, ImpIVA, BaseImp...) son Double (13+2),
 * hasta 13 enteros, y ARCA controla la precision con la 10056 ("Importes en general"). Los que arma ARCLI salen del
 * total o de las alicuotas, asi que alcanza con topear lo que entra.
 */
function billingAmountSchema(label: string) {
  return positiveAmountSchema().superRefine((value, context) => {
    const problem = amountLimitProblem(label, value);

    if (problem) {
      context.addIssue({ code: 'custom', message: problem });
    }
  });
}

/** Lo que dice un importe que no entra en 13 enteros, igual en la entrada y en las preguntas del asistente. */
export function amountLimitProblem(label: string, value: number): string | undefined {
  return value < WSFE_AMOUNT_LIMIT
    ? undefined
    : `${label} supera el máximo de ARCA: hasta 13 enteros (${formatArgentineAmount(WSFE_AMOUNT_LIMIT - 0.01)}).`;
}

/** Un punto de venta en cero o negativo: lo mismo al facturar, en la E y en las consultas. */
export const INVALID_POINT_OF_SALE_MESSAGE = `El punto de venta ${POSITIVE_INTEGER_REASON}.`;

/** Un punto de venta mayor al que acepta WSFEv1, igual en la entrada, en la config y en las preguntas del asistente. */
export function pointOfSaleLimitProblem(label: string, value: number, code: number): string | undefined {
  return value > MAX_WSFE_POINT_OF_SALE
    ? `${label} va de 1 a ${MAX_WSFE_POINT_OF_SALE}: ARCA rechaza ${value} (error ${code}).`
    : undefined;
}

/** El punto de venta del asociado de una nota, igual en la entrada y en la pregunta del asistente. */
export function associatedPointOfSaleLimitProblem(value: number): string | undefined {
  return pointOfSaleLimitProblem('El punto de venta del comprobante asociado', value, 10_058);
}

/** El numero del asociado de una nota, igual en la entrada y en la pregunta del asistente. */
export function associatedNumberLimitProblem(value: number): string | undefined {
  return value > MAX_WSFE_VOUCHER_NUMBER
    ? `El número del comprobante asociado va de 1 a ${MAX_WSFE_VOUCHER_NUMBER}: ARCA rechaza ${value} (error 10059).`
    : undefined;
}

/** Un entero mayor a 0. `limitProblem` es el tope de ARCA, con su mensaje: va antes, asi un numero enorme dice el tope. */
function positiveIntegerSchema(limitProblem: (value: number) => string | undefined = () => undefined) {
  return z.number().superRefine((value, context) => {
    const problem = Number.isInteger(value) ? limitProblem(value) : undefined;

    if (problem) {
      context.addIssue({ code: 'custom', message: problem });
    } else if (!isPositiveInteger(value) || !Number.isSafeInteger(value)) {
      context.addIssue(invalidValueIssue(value, POSITIVE_INTEGER_REASON));
    }
  });
}

/** Una alicuota con el importe que le corresponde, IVA incluido (igual que --monto). */
const billingIvaRateAmountSchema = z.object({
  amount: billingAmountSchema('El importe de la alícuota'),
  rate: billingIvaRateSchema,
});

const billingAssociatedVoucherSchema = z
  .object({
    cuit: z
      .string()
      .transform((value, context) => {
        const result = parseCuit(value);

        if (!result.ok) {
          context.addIssue({
            code: 'custom',
            message: `El CUIT del comprobante asociado no es válido: ${result.reason}.`,
          });

          return z.NEVER;
        }

        return result.value;
      })
      .optional(),
    fecha: z.string().trim().optional(),
    numero: positiveIntegerSchema(associatedNumberLimitProblem).optional(),
    puntoVenta: positiveIntegerSchema(associatedPointOfSaleLimitProblem).optional(),
    shortcut: z.string().trim().min(1).optional(),
    tipo: positiveIntegerSchema().optional(),
  })
  .optional();

const billingAssociatedPeriodSchema = z
  .object({
    desde: z.string().trim().optional(),
    hasta: z.string().trim().optional(),
  })
  .optional();

/** CBU de 22 dígitos con sus dos verificadores, el mismo en flags, `--cargar` y la config. */
export const cbuSchema = z.string().transform((value, context) => {
  const result = parseCbu(value);

  if (!result.ok) {
    context.addIssue({ code: 'custom', message: describeInvalidCbu(result.reason) });

    return z.NEVER;
  }

  return result.value;
});

/** Alias del CBU de la FCE, el mismo en flags, `--cargar` y la config. */
export const cbuAliasSchema = z.string().transform((value, context) => {
  const result = parseCbuAlias(value);

  if (!result.ok) {
    context.addIssue({ code: 'custom', message: describeInvalidCbuAlias(result.reason) });

    return z.NEVER;
  }

  return result.value;
});

/** Cómo se nombra el documento de cada tipo y su motivo, si no es un entero. */
const DOCUMENT_NUMBER_RULES: Readonly<Record<z.infer<typeof billingDocumentTypeSchema>, readonly [string, string]>> = {
  'consumidor-final': ['El número de documento', POSITIVE_INTEGER_REASON],
  cuil: ['El CUIL', CUIT_LENGTH_REASON],
  cuit: ['El CUIT', CUIT_LENGTH_REASON],
  dni: ['El DNI', DNI_LENGTH_REASON],
};

/** Los campos sin el control del documento, para elegir algunos: zod no deja `pick` en un esquema con `superRefine`. */
export const billingCommandFields = z.object({
  associatedPeriod: billingAssociatedPeriodSchema,
  associatedVoucher: billingAssociatedVoucherSchema,
  /**
   * La cuenta guardada que se eligió con `--cuenta` o la clave `cuenta`: en la factura FCE, su nombre (el CBU y el alias
   * ya están en `cbu` y `cbuAlias`); en otro comprobante, lo escrito, para que la validación diga que no la lleva.
   */
  bankAccount: z.string().optional(),
  billingDate: z.string().trim().optional(),
  cancellation: z.boolean().default(false),
  cbu: cbuSchema.optional(),
  cbuAlias: cbuAliasSchema.optional(),
  concept: billingConceptSchema,
  currencyCode: z
    .string()
    .trim()
    .superRefine((value, context) => {
      const reason = currencyCodeLengthReason(value);

      if (reason) {
        context.addIssue(invalidValueIssue(value, reason));
      }
    })
    .default(DEFAULT_CURRENCY_CODE),
  /** Que sea un entero se mira con el tipo de documento (`DOCUMENT_NUMBER_RULES`); su largo, en `validateDocumentIdentity`. */
  documentNumber: z.number().optional(),
  documentType: billingDocumentTypeSchema.default('consumidor-final'),
  emit: z.boolean().default(false),
  exchangeRate: positiveAmountSchema(EXCHANGE_RATE_DECIMALS).optional(),
  exemptAmount: billingAmountSchema('El importe exento').optional(),
  ivaRate: billingIvaRateSchema.optional(),
  ivaRateAmounts: z.array(billingIvaRateAmountSchema).min(1).optional(),
  dueDay: positiveIntegerSchema((value) =>
    value > 31 ? 'El día de vencimiento debe ser 31 o menos.' : undefined,
  ).optional(),
  ivaCondition: billingIvaConditionSchema,
  /**
   * De donde salio `ivaCondition`; sin definir, la indico el usuario (flag, JSON o modo interactivo). Con `default`
   * (la config) o `missing` y un CUIT, se consulta el padron antes de emitir
   * (`BillingService.resolveIvaConditionFromPadron`). `missing` todavia no tiene un valor real: no se puede emitir.
   */
  ivaConditionSource: z.enum(['default', 'missing', 'padron']).optional(),
  /**
   * La condición del cliente guardado no sirve para la letra y se espera al padrón (`missing`): si el padrón no trae una,
   * este es el error, nunca la de la config (CLIENTES-1 PR 3, decidido el 4/12).
   */
  ivaConditionUnfit: z.object({ error: z.string(), suggestion: z.string() }).optional(),
  /**
   * De donde salio `exchangeRate` si no la indico el usuario: `config` (la clave `cotizacion`, deprecada) o `arca`
   * (la oficial, que se consulta sin --cm). Solo arma los avisos.
   */
  exchangeRateSource: z.enum(['arca', 'config']).optional(),
  paymentDueDate: z.string().trim().optional(),
  /** `true` con --exportar-pdf, `false` con --sin-pdf; sin definir, decide la config. */
  pdf: z.boolean().optional(),
  /** Solo para el PDF: ARCA no guarda descripcion ni datos del receptor. */
  pdfDescription: z.string().trim().min(1).max(PDF_DESCRIPTION_MAX).optional(),
  pointOfSale: positiveIntegerSchema((value) => pointOfSaleLimitProblem('El punto de venta', value, 10_004)).optional(),
  receiverAddress: z.string().trim().min(1).max(200).optional(),
  /** Datos que salieron del JSON de `--cargar` y no de un flag: los avisos nombran la clave del JSON. */
  fromFile: z
    .array(
      z.enum([
        'billingDate',
        'dueDay',
        'exchangeRate',
        'pdfDescription',
        'receiverAddress',
        'receiverName',
        'saleCondition',
      ]),
    )
    .optional(),
  /**
   * Datos que completó el cliente guardado (sus valores habituales, y el nombre y el domicilio del receptor): no los
   * escribió quien factura (el aviso de lo que solo va en el PDF no los nombra).
   */
  fromSavedClient: z
    .array(
      z.enum([
        'concept',
        'currencyCode',
        'ivaRate',
        'pdfDescription',
        'receiverAddress',
        'receiverName',
        'saleCondition',
      ]),
    )
    .optional(),
  /** Valores habituales del cliente guardado que no sirven para este comprobante y no se usaron: se avisan. */
  savedClientIgnored: z.array(z.enum(['alicuotaIva'])).optional(),
  /** Que datos del receptor completo el padron (no los paso quien factura). */
  receiverFromPadron: z.array(z.enum(['address', 'name'])).optional(),
  receiverName: z.string().trim().min(1).max(200).optional(),
  /** Solo para el PDF: WSFE no recibe la condicion de venta. */
  saleCondition: saleConditionSchema.nullable().optional(),
  /**
   * El cliente guardado de `--cliente` o la clave `cliente` (CLIENTES-1 PR 3): ya completó el receptor; queda para el
   * `clienteGuardado` del `--json`, el `cliente_id` de lo guardado y el último uso.
   */
  savedClient: z.object({ alias: z.string().optional(), id: z.string().min(1) }).optional(),
  /**
   * Guardar el receptor como cliente después del CAE (`--guardar-cliente [alias]` o la clave `guardarCliente`,
   * CLIENTES-1 PR 5): ya validado (alias normalizado, no con `--cliente`, no consumidor final sin documento).
   */
  saveClient: z.object({ alias: z.string().optional() }).optional(),
  /**
   * En un lote con `--guardar-cliente` sin alias, por qué este comprobante no guarda su receptor (decidido el 5/12): se
   * saltea, sin cortar el lote, y se avisa.
   */
  saveClientSkipped: z.enum(['asociado', 'cliente', 'consumidor-final']).optional(),
  sameCurrency: z.boolean().default(false),
  serviceEndDate: z.string().trim().optional(),
  serviceStartDate: z.string().trim().optional(),
  shortcut: z.string().trim().min(1),
  totalAmount: billingAmountSchema('El monto'),
  untaxedAmount: billingAmountSchema('El importe no gravado').optional(),
  transferMode: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(['adc', 'sca']))
    .optional(),
});

export const billingCommandSchema = billingCommandFields.superRefine(({ documentNumber, documentType }, context) => {
  if (documentNumber === undefined || (Number.isSafeInteger(documentNumber) && documentNumber >= 0)) {
    return;
  }

  const [subject, reason] = DOCUMENT_NUMBER_RULES[documentType];

  context.addIssue({ ...invalidValueIssue(documentNumber, reason, subject), path: ['documentNumber'] });
});

export type BillingConcept = z.infer<typeof billingConceptSchema>;
export type BillingDocumentType = z.infer<typeof billingDocumentTypeSchema>;
export type BillingIvaCondition = z.infer<typeof billingIvaConditionSchema>;
export type BillingIvaRate = z.infer<typeof billingIvaRateSchema>;
export type BillingCommandInput = z.infer<typeof billingCommandSchema>;
