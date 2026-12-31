import { z } from 'zod';

import { describeInvalidCbu, parseCbu } from '../../lib/identity/cbu';
import { describeInvalidCbuAlias, parseCbuAlias } from '../../lib/identity/cbu-alias';

/*
 * Los valores que ARCLI acepta en un comprobante de A, B o C: concepto, documento, condición de IVA, alícuota y CBU. Los
 * mismos al facturar, en la config y en los clientes guardados. Sus códigos de ARCA, en `arca-codes.ts`.
 */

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
export const billingConceptSchema = z.preprocess((value) => {
  if (typeof value !== 'string') {
    return value;
  }

  const normalizedValue = value.trim().toLowerCase();

  return BILLING_CONCEPT_ALIASES[normalizedValue as keyof typeof BILLING_CONCEPT_ALIASES] ?? value;
}, billingConceptValueSchema);
export const billingDocumentTypeSchema = z.enum(['consumidor-final', 'cuil', 'cuit', 'dni', 'pasaporte']);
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

/**
 * Qué factura A hace quien emite (RG 5762/2025), la clave `emisor.facturaA`. Lo define ARCA para cada CUIT y no lo
 * informa por web service. Con `sujeta-a-retencion` los A salen con otro código (`WITHHELD_KINDS`, voucher-kind-map.ts);
 * con `cbu-informada`, con el de siempre y una leyenda en el PDF.
 */
export const facturaASchema = z.enum(['comun', 'cbu-informada', 'sujeta-a-retencion']);

export type FacturaA = z.infer<typeof facturaASchema>;

export const FACTURA_A_LABELS: Readonly<Record<FacturaA, string>> = {
  'cbu-informada': 'Con pago en CBU informada',
  comun: 'Común',
  'sujeta-a-retencion': 'Sujeta a retención',
};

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

export const DEFAULT_IVA_RATE: BillingIvaRate = '21';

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

export type BillingConcept = z.infer<typeof billingConceptSchema>;
export type BillingDocumentType = z.infer<typeof billingDocumentTypeSchema>;
export type BillingIvaCondition = z.infer<typeof billingIvaConditionSchema>;
export type BillingIvaRate = z.infer<typeof billingIvaRateSchema>;
