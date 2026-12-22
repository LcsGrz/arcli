import { z } from 'zod';

import { defined } from '../../lib/objects/defined';
import type { ExportPrintedNames } from '../export/export.types';

import { arcaDate, isoDate } from './voucher-record.values';
import type { VoucherRecord } from './voucher-record-store';

/*
 * Lo de la E que no tiene columna, en `extras`: `wsfex.fechaPago` (`Fecha_pago` no es el vencimiento del pago de WSFE) y
 * `arcli.exportacion`, los nombres de las tablas de ARCA que imprime el PDF, para rehacerlo sin consultarlas.
 */

/** Lo que tienen en común lo emitido y lo traído de ARCA. */
export interface ExportExtras {
  /** yyyymmdd */
  readonly paymentDate?: string;
  readonly printedNames?: ExportPrintedNames;
}

/** Para `extras` del comprobante: solo lo que se sabe. */
export function exportExtras({ paymentDate, printedNames = {} }: ExportExtras): Record<string, unknown> {
  const names = defined({
    asociadoFecha: isoDate(printedNames.associatedDate),
    cuitPais: printedNames.countryCuit,
    moneda: printedNames.currency,
    pais: printedNames.country,
    unidades: printedNames.units,
  });
  const fechaPago = isoDate(paymentDate);

  return {
    ...(Object.keys(names).length > 0 ? { 'arcli.exportacion': names } : {}),
    ...(fechaPago === undefined ? {} : { wsfex: { fechaPago } }),
  };
}

/** `extras` es JSON libre: un dato que no tiene la forma esperada no está, y los demás sí. */
const text = z.string().min(1).optional().catch(undefined);
const date = z.iso.date().optional().catch(undefined);
const namesSchema = z.object({
  asociadoFecha: date,
  cuitPais: text,
  moneda: text,
  pais: text,
  unidades: z.record(z.string(), z.string()).optional().catch(undefined),
});
const extrasSchema = z.object({
  'arcli.exportacion': namesSchema.optional().catch(undefined),
  wsfex: z.object({ fechaPago: date }).optional().catch(undefined),
});

export function exportExtrasOf(record: Pick<VoucherRecord, 'extras'>): ExportExtras {
  const { 'arcli.exportacion': names, wsfex } = extrasSchema.parse(record.extras ?? {});

  return {
    paymentDate: arcaDate(wsfex?.fechaPago),
    printedNames:
      names &&
      defined({
        associatedDate: arcaDate(names.asociadoFecha),
        country: names.pais,
        countryCuit: names.cuitPais,
        currency: names.moneda,
        units: names.unidades,
      }),
  };
}
