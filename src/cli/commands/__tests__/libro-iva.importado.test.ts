import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { databaseSnapshot } from '../../../testing/database-snapshot';
import { issuedCsv } from '../../../testing/issued-csv';

import {
  ALICUOTAS_FILE,
  arcaCalls,
  CBTE_FILE,
  exportVoucher,
  json,
  libroIva,
  neighbors,
  outFolder,
  run,
  seed,
  useVatBookCommand,
  vouchersFile,
  writtenFile,
} from './libro-iva.fixture';

/** Importar el CSV de emitidos de ARCA no cambia el Libro IVA de lo que ya estaba completo. */
useVatBookCommand();

it.each(['exento', 'noGravado'])(
  'una E completa en pesos, con todo en %s en el archivo: la base y el libro quedan igual',
  async (column) => {
    const invoice = exportVoucher({
      cotizacion: '1.000000',
      fecha: '2026-11-10',
      moneda: 'PES',
      numero: 31,
      puntoVenta: 4,
      tipo: 19,
      totalCentavos: 100_000,
    });

    await seed([invoice, ...neighbors({ desde: 31, hasta: 31, puntoVenta: 4, tipo: 19 })]);

    const book = async (...args: readonly string[]) => {
      json(await libroIva('--periodo', '11/2026', '--json', ...args));

      return [CBTE_FILE, ALICUOTAS_FILE].map((name) => writtenFile(name).toString('latin1'));
    };
    const [before, saved] = [await book(), databaseSnapshot(vouchersFile())];
    const file = join(outFolder(), 'emitidos.csv');

    writeFileSync(
      file,
      issuedCsv([
        {
          [column]: 100_000,
          cae: invoice.cae,
          fecha: '2026-11-10',
          numero: 31,
          puntoVenta: 4,
          raw: { 'Nro. Doc. Receptor': '', 'Tipo Doc. Receptor': '' },
          tipo: 19,
          total: 100_000,
        },
      ]),
    );

    const imported = json(await run(['comprobantes', 'importar', file, '--confirmar', '--json']));

    expect.soft(imported).toMatchObject({ completados: 0, iguales: 1, importado: true });
    expect.soft(databaseSnapshot(vouchersFile())).toEqual(saved);
    expect(await book('--reemplazar')).toEqual(before);
    expect(arcaCalls.count).toBe(0);
  },
);
