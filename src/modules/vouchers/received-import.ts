import { z } from 'zod';

import { defined } from '../../lib/objects/defined';
import { isArcaVoucherType } from '../catalog/voucher-types';

import type { ReceivedVoucher } from './received-store';
import { type ImportedRow, integer, readRow, type ReadTable, requireColumns } from './voucher-import.csv';

/* El CSV de recibidos de "Mis Comprobantes" de ARCA: los comprobantes y a quién dice que se los hicieron. */

/** Sin el emisor no se sabe cuál es: la numeración es de cada uno. */
const issuerCells = z.object({
  'Nro. Doc. Emisor': z.string().regex(/^\d+$/),
  'Tipo Doc. Emisor': integer(0, 999),
});

const RECEIVER_COLUMN = 'Nro. Doc. Receptor';
const OWN_COLUMNS = [...Object.keys(issuerCells.shape), RECEIVER_COLUMN];

export interface ReceivedRows {
  /** Los CUIT que el archivo da como receptor, sin repetir. Una celda vacía o con otro documento no dice de quién es. */
  readonly receptores: readonly string[];
  readonly rows: ReadonlyArray<ImportedRow<ReceivedVoucher>>;
}

export function readReceivedVouchers({ columns, rows }: ReadTable): ReceivedRows {
  requireColumns(columns, 'recibidos', OWN_COLUMNS);

  const receiver = columns.indexOf(RECEIVER_COLUMN);
  const receptores = rows.flatMap(({ cells }) => {
    const document = cells.length === columns.length ? cells[receiver]?.trim() : undefined;

    return document !== undefined && /^\d{11}$/.test(document) ? [document] : [];
  });

  return {
    receptores: [...new Set(receptores)],
    rows: rows.map((row) =>
      readRow(row, columns, {
        knowsType: isArcaVoucherType,
        recordOf: ({ amounts, cotizacion, moneda, totalCentavos, voucher }, cells) => {
          const issuer = issuerCells.safeParse(cells).data;

          return (
            issuer &&
            defined<ReceivedVoucher>({
              ...voucher,
              ...amounts,
              // El archivo trae los importes en pesos: la moneda y su cotización solo se anotan.
              ...(moneda === '$' ? {} : { cotizacion, monedaOriginal: moneda }),
              emisorNombre: cells['Denominación Emisor'] || undefined,
              emisorNumeroDocumento: issuer['Nro. Doc. Emisor'],
              emisorTipoDocumento: issuer['Tipo Doc. Emisor'],
              totalCentavos,
            })
          );
        },
      }),
    ),
  };
}
