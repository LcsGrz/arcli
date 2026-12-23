import { z } from 'zod';

import { InputValidationError } from '../../lib/errors/app-error';
import { defined } from '../../lib/objects/defined';
import { isExportVoucherType } from '../catalog/voucher-types';

import { type ImportedRow, integer, optional, readRow, readTable, requireColumns } from './voucher-import.csv';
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

/** Un archivo que no es el de emitidos, o al que le falta una columna, es un `InputValidationError`. */
export function readIssuedVouchers(text: string): readonly ImportedRow[] {
  const { columns, rows } = readTable(text);

  if (columns.includes('Denominación Emisor')) {
    throw new InputValidationError(
      'Es el archivo de comprobantes recibidos: solo se importan los emitidos.',
      undefined,
      'En Mis Comprobantes de ARCA entrá a Emitidos, bajá el CSV e importalo como viene, sin guardarlo desde Excel.',
    );
  }

  requireColumns(columns, 'emitidos');

  return rows.map((row) =>
    readRow(row, columns, {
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

/** El contenido del archivo. Un ZIP y un Excel empiezan con los mismos bytes. */
export function readIssuedVouchersFile(content: Uint8Array): readonly ImportedRow[] {
  const text = new TextDecoder().decode(content);

  if (text.startsWith('PK\u0003\u0004')) {
    throw new InputValidationError(
      'Es un ZIP o un Excel, y se importa el CSV.',
      undefined,
      'Si es el ZIP que baja ARCA, descomprimilo e importá el CSV que trae adentro. Si es un Excel, bajá de nuevo desde ARCA eligiendo CSV.',
    );
  }

  return readIssuedVouchers(text);
}
