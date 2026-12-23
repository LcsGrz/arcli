import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { isExportVoucherType, voucherKindOfType } from '../catalog/voucher-types';

import { readReceivedVouchers, type ReceivedRows } from './received-import';
import {
  type ImportedRow,
  integer,
  optional,
  readRow,
  type ReadTable,
  readTable,
  requireColumns,
} from './voucher-import.csv';
import type { VoucherRecord } from './voucher-record-store';

/*
 * El CSV de emitidos de "Mis Comprobantes" de ARCA, pasado a comprobantes para guardar. Sin base ni ARCA: lo que depende
 * de lo guardado está en voucher-import.plan.ts y de quién es el archivo, en voucher-import.owner.ts.
 */

/** Aparte: si no se entiende, el comprobante se guarda sin documento. */
const documentCells = z.object({
  'Nro. Doc. Receptor': optional(z.string().regex(/^\d+$/)),
  'Tipo Doc. Receptor': optional(integer(0, 999)),
});

/** Un archivo al que le falta una columna es un `InputValidationError`. */
function readIssuedVouchers({ columns, rows }: ReadTable): readonly ImportedRow[] {
  requireColumns(columns, 'emitidos');

  return rows.map((row) =>
    readRow(row, columns, {
      knowsType: (tipo) => voucherKindOfType(tipo) !== undefined,
      // ARCA avisa que exporta los montos en pesos, y la base los guarda en la moneda del comprobante. Si ya está
      // guardado lo dice `planImport`.
      problemOf: (moneda) => (moneda === '$' ? undefined : 'moneda-extranjera'),
      recordOf: ({ amounts, cotizacion, totalCentavos, voucher }, cells) => {
        const document = documentCells.safeParse(cells).data;

        return defined<VoucherRecord>({
          ...voucher,
          ...amounts,
          cotizacion,
          fuente: 'importado',
          moneda: 'PES',
          receptorNombre: cells['Denominación Receptor'] || undefined,
          receptorNumeroDocumento: document?.['Nro. Doc. Receptor'],
          receptorTipoDocumento: document?.['Tipo Doc. Receptor'],
          servicio: isExportVoucherType(voucher.tipo) ? 'wsfex' : 'wsfe',
          totalCentavos,
        });
      },
    }),
  );
}

/** Uno de los dos archivos, reconocido por sus columnas. */
export type ImportedFile =
  | ({ readonly archivo: 'recibidos' } & ReceivedRows)
  | { readonly archivo: 'emitidos'; readonly rows: readonly ImportedRow[] };

/** El contenido del archivo. Un ZIP y un Excel empiezan con los mismos bytes. */
export function readVouchersFile(content: Uint8Array): ImportedFile {
  const text = new TextDecoder().decode(content);

  if (text.startsWith('PK\u0003\u0004')) {
    throw new InputValidationError(
      'Es un ZIP o un Excel, y se importa el CSV.',
      undefined,
      'Si es el ZIP que baja ARCA, descomprimilo e importá el CSV que trae adentro. Si es un Excel, bajá de nuevo desde ARCA eligiendo CSV.',
    );
  }

  const table = readTable(text);

  return table.columns.includes('Denominación Emisor')
    ? { archivo: 'recibidos', ...readReceivedVouchers(table) }
    : { archivo: 'emitidos', rows: readIssuedVouchers(table) };
}
