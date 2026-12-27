import type { z } from 'zod';

import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatArgentineAmount, formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { toSingleLine } from '../../lib/text/single-line';
import { uiSymbol } from '../../ui/primitives';
import type { BillingJsonInput } from '../billing/billing.json-input';
import {
  conceptCode,
  conceptLabel,
  documentTypeCode,
  documentTypeLabel,
  ivaConditionCode,
} from '../catalog/arca-codes';
import { formatCurrencyLabel, formatDecimalLabel, formatIvaConditionLabel, formatMoneyLabel } from '../catalog/labels';
import {
  billingConceptValueSchema,
  billingDocumentTypeSchema,
  billingIvaConditionSchema,
  type BillingIvaRate,
} from '../catalog/voucher-values';
import type { SavedChangeText } from '../local-data/saved-changes';
import type { ItemJson } from '../vouchers/voucher-item.json-input';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import { documentText } from './pendings.presenter';
import type { ScheduledChange, ScheduledFact } from './scheduled-edit';

/* Qué cambia al editar un comprobante programado, en texto. */

/** El nombre de cada dato, en el orden en que se dicen. Uno nuevo de `--cargar` no compila hasta decidir el suyo. */
export const SCHEDULED_LABELS: Readonly<Record<ScheduledFact, string>> = {
  programadaPara: 'Sale el',
  repetir: 'Se repite',
  proximas: 'Los que siguen',
  total: 'Total',
  codigoMoneda: 'Moneda',
  cotizacionMoneda: 'Cotización',
  mismaMoneda: 'Se paga en la misma moneda',
  items: 'Ítems',
  preciosDelDia: 'Con el precio de ese día',
  alicuotaIva: 'Alícuota de IVA',
  alicuotas: 'Alícuotas de IVA',
  importeExento: 'Importe exento',
  importeNoGravado: 'Importe no gravado',
  tipoDocumento: 'Documento del receptor',
  numeroDocumento: 'Número de documento',
  ivaReceptor: 'IVA del receptor',
  receptorNombre: 'Nombre del receptor',
  receptorDomicilio: 'Domicilio del receptor',
  paisDestino: 'País de destino',
  cuitPais: 'CUIT del país',
  idImpositivo: 'ID impositivo',
  puntoVenta: 'Punto de venta',
  concepto: 'Concepto',
  descripcion: 'Descripción',
  servicioDesde: 'Servicio desde',
  servicioHasta: 'Servicio hasta',
  vencimientoPago: 'Vencimiento de pago',
  fechaPago: 'Fecha de pago',
  condicionVenta: 'Condición de venta',
  comprobanteAsociado: 'Comprobante asociado',
  periodoAsociado: 'Período asociado',
  anulacion: 'De anulación',
  cbu: 'CBU',
  aliasCbu: 'Alias del CBU',
  transferencia: 'Transferencia',
  tipoExpo: 'Tipo de exportación',
  actividad: 'Actividad',
  incoterm: 'Incoterm',
  descripcionIncoterm: 'Descripción del incoterm',
  idioma: 'Idioma',
  formaPago: 'Forma de pago',
  permisoExistente: 'Permiso de embarque existente',
  permisos: 'Permisos de embarque',
  observaciones: 'Observaciones',
  observacionesComerciales: 'Observaciones comerciales',
  email: 'Email',
  asunto: 'Asunto del email',
};

/** Todo lo que se compara (`scheduledChanges`). */
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- `SCHEDULED_LABELS` tiene todos, y solo esos
export const SCHEDULED_FACTS = Object.keys(SCHEDULED_LABELS) as ScheduledFact[];

const itemText = ({ cantidad, codigo, descripcion, precioUnitario, unidad }: ItemJson): string =>
  [codigo, `${descripcion},`, formatArgentineAmount(cantidad), unidad, `x ${formatArgentineAmount(precioUnitario)}`]
    .filter((part) => part !== undefined)
    .join(' ');

/** Un valor de `--cargar` con el nombre que se le muestra a la persona; escrito de otra forma, va como está. */
const named =
  <Value extends string>(
    schema: z.ZodType<Value>,
    codeOf: (value: Value) => number,
    labelOf: (code: number) => string,
  ) =>
  (written: string): string => {
    const { data } = schema.safeParse(written);

    return data === undefined ? written : labelOf(codeOf(data));
  };

/** Los que no son un texto tal cual. `currency`: la del comprobante de ese lado. */
const FORMATS: Readonly<
  Partial<Record<ScheduledFact, (value: never, currency: string | undefined) => string | undefined>>
> = {
  alicuotaIva: (rate: BillingIvaRate) => formatArgentinePercentage(rate),
  alicuotas: (rates: NonNullable<BillingJsonInput['alicuotas']>, currency) =>
    rates
      .map(({ monto, tasa }) => `${formatArgentinePercentage(tasa)}: ${formatMoneyLabel(monto, currency)}`)
      .join(', '),
  codigoMoneda: formatCurrencyLabel,
  comprobanteAsociado: ({
    atajo,
    cuit,
    fecha,
    numero,
    puntoVenta,
    tipo,
  }: NonNullable<BillingJsonInput['comprobanteAsociado']>) =>
    [
      [atajo ?? tipo, puntoVenta && numero && formatVoucherNumber(puntoVenta, numero)].filter(Boolean).join(' '),
      fecha && `del ${fecha}`,
      cuit && `de ${documentText(String(cuit))}`,
    ]
      .filter(Boolean)
      .join(', '),
  cotizacionMoneda: formatDecimalLabel,
  concepto: named(billingConceptValueSchema, conceptCode, conceptLabel),
  cuitPais: (value: number) => documentText(String(value)),
  fechaPago: formatArgentineDate,
  importeExento: (value: number, currency) => formatMoneyLabel(value, currency),
  importeNoGravado: (value: number, currency) => formatMoneyLabel(value, currency),
  ivaReceptor: named(billingIvaConditionSchema, ivaConditionCode, formatIvaConditionLabel),
  items: (items: readonly ItemJson[]) => items.map(itemText).join('; '),
  // El 0 es de consumidor final: no hay número.
  numeroDocumento: (value: number) => (value === 0 ? undefined : documentText(String(value))),
  periodoAsociado: ({ desde, hasta }: NonNullable<BillingJsonInput['periodoAsociado']>) => `${desde} al ${hasta}`,
  programadaPara: formatArgentineDate,
  proximas: (days: readonly string[]) => days.map(formatArgentineDate).join(', '),
  servicioDesde: formatArgentineDate,
  servicioHasta: formatArgentineDate,
  tipoDocumento: named(billingDocumentTypeSchema, documentTypeCode, documentTypeLabel),
  total: (value: number, currency) => formatMoneyLabel(value, currency),
  vencimientoPago: formatArgentineDate,
};

/** Un dato en texto, o `undefined` si no hay. */
function factText(dato: ScheduledFact, value: unknown, currency: string | undefined): string | undefined {
  if (dato === 'repetir') {
    return value === null ? 'no' : 'todos los meses';
  }

  if (value === null || value === '') {
    return undefined;
  }

  if (typeof value === 'boolean') {
    return value ? 'sí' : 'no';
  }

  const format = FORMATS[dato];
  const text = format
    ? // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- cada formato recibe el valor de su dato
      format(value as never, currency)
    : [value].flat().map(String).join(', ');

  return text && toSingleLine(text);
}

interface Sides {
  readonly after: { readonly moneda?: string };
  readonly before: { readonly moneda?: string };
}

/** Cada cambio con su nombre y sus valores en texto. */
export const scheduledChangeTexts = (
  changes: readonly ScheduledChange[],
  { after, before }: Sides,
): SavedChangeText[] =>
  changes.map(({ ahora, antes, dato }) => {
    const [old, next] = [factText(dato, antes, before.moneda), factText(dato, ahora, after.moneda)];

    return {
      dato: SCHEDULED_LABELS[dato],
      ...(old === undefined ? {} : { antes: old }),
      ...(next === undefined ? {} : { ahora: next }),
    };
  });

/** Un renglón por cambio: `Total: $ 15.000 → $ 18.000`. */
export const scheduledChangeLines = (changes: readonly ScheduledChange[], sides: Sides): string[] =>
  scheduledChangeTexts(changes, sides).map(({ ahora, antes, dato }) => {
    const change =
      antes === undefined
        ? `se suma ${ahora}`
        : ahora === undefined
          ? `se saca (${antes})`
          : `${antes} ${uiSymbol('arrow')} ${ahora}`;

    return `${dato}: ${change}`;
  });
