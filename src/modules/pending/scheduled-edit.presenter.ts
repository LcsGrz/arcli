import { formatArgentineDate } from '../../lib/dates/argentine-date-time';
import { formatArgentineAmount, formatArgentinePercentage } from '../../lib/numbers/argentine-amount';
import { toSingleLine } from '../../lib/text/single-line';
import { uiSymbol } from '../../ui/primitives';
import type { BillingJsonInput } from '../billing/billing.json-input';
import { formatCurrencyLabel, formatDecimalLabel, formatMoneyLabel } from '../catalog/labels';
import type { BillingIvaRate } from '../catalog/voucher-values';
import type { ItemJson } from '../vouchers/voucher-item.json-input';
import { formatVoucherNumber } from '../vouchers/voucher-number';

import { documentText } from './pendings.presenter';
import type { ScheduledChange, ScheduledFact } from './scheduled-edit';

/* Qué cambia al editar un comprobante programado, en texto. */

/** El nombre de cada dato, en el orden en que se dicen. Uno nuevo de `--cargar` no compila hasta decidir el suyo. */
const LABELS: Readonly<Record<ScheduledFact, string>> = {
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
// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- `LABELS` tiene todos, y solo esos
export const SCHEDULED_FACTS = Object.keys(LABELS) as ScheduledFact[];

const itemText = ({ cantidad, codigo, descripcion, precioUnitario, unidad }: ItemJson): string =>
  [codigo, `${descripcion},`, formatArgentineAmount(cantidad), unidad, `x ${formatArgentineAmount(precioUnitario)}`]
    .filter((part) => part !== undefined)
    .join(' ');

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
  cuitPais: (value: number) => documentText(String(value)),
  fechaPago: formatArgentineDate,
  importeExento: (value: number, currency) => formatMoneyLabel(value, currency),
  importeNoGravado: (value: number, currency) => formatMoneyLabel(value, currency),
  items: (items: readonly ItemJson[]) => items.map(itemText).join('; '),
  numeroDocumento: (value: number) => documentText(String(value)),
  periodoAsociado: ({ desde, hasta }: NonNullable<BillingJsonInput['periodoAsociado']>) => `${desde} al ${hasta}`,
  programadaPara: formatArgentineDate,
  proximas: (days: readonly string[]) => days.map(formatArgentineDate).join(', '),
  servicioDesde: formatArgentineDate,
  servicioHasta: formatArgentineDate,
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

/** Un renglón por cambio: `Total: $ 15.000 → $ 18.000`. */
export const scheduledChangeLines = (
  changes: readonly ScheduledChange[],
  { after, before }: { readonly after: { readonly moneda?: string }; readonly before: { readonly moneda?: string } },
): string[] =>
  changes.map(({ ahora, antes, dato }) => {
    const [old, next] = [factText(dato, antes, before.moneda), factText(dato, ahora, after.moneda)];
    const change =
      old === undefined
        ? `se suma ${next}`
        : next === undefined
          ? `se saca (${old})`
          : `${old} ${uiSymbol('arrow')} ${next}`;

    return `${LABELS[dato]}: ${change}`;
  });
