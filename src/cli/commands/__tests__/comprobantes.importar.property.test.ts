import fc from 'fast-check';
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { expectNothingLost } from '../../../testing/database-snapshot';
import type { CsvVoucher } from '../../../testing/issued-csv';

import { base, emitted, importAll, store, vouchersFile } from './comprobantes.importar.fixture';
import { usePendingCommands, writeConfig } from './pendientes.fixture';

/**
 * Para cualquier archivo y cualquier base: importar no cambia nada de lo que estaba guardado, y la segunda vez no cambia
 * nada. Pocos números y pocos CAE, para que choquen seguido: el mismo CAE en otro número, otro CAE en el mismo, filas
 * repetidas, reemplazados y filas que no se importan.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

usePendingCommands();

beforeEach(() => writeConfig({ entornoPorDefecto: 'produccion' }));

/** Está en la base y en el archivo de todos los casos: así no hay que preguntarle a ARCA de quién es. */
const OWNER: CsvVoucher = { cae: '86499999999999', numero: 999, total: 100 };

const voucher: fc.Arbitrary<CsvVoucher> = fc.record(
  {
    cae: fc.integer({ max: 8, min: 1 }).map((id) => String(86_400_000_000_000 + id)),
    cotizacion: fc.constantFrom('1', '1450,5'),
    exento: fc.nat({ max: 1000 }),
    fecha: fc.constantFrom('2026-09-30', '2026-10-01', '2026-02-30'),
    iva: fc.constantFrom(0, 2100),
    moneda: fc.constantFrom('$', '$', '$', 'USD'),
    neto: fc.constantFrom(0, 10_000),
    numero: fc.integer({ max: 5, min: 1 }),
    receptorNombre: fc.constantFrom('', 'UNO', 'DOS; "Y" CIA'),
    receptorNumero: fc.constantFrom('0', '30712345671'),
    receptorTipo: fc.constantFrom(80, 99),
    tipo: fc.constantFrom(1, 6, 11, 13, 19, 51),
    total: fc.nat({ max: 100_000 }),
  },
  { requiredKeys: ['cae', 'numero', 'total'] },
);

/** Lo guardado, con datos que pueden faltar y de cualquier fuente: de ARCA puede reemplazar a otro. */
const record: fc.Arbitrary<VoucherRecord> = fc
  .record({
    changes: fc.record(
      {
        cotizacion: fc.constant(undefined),
        detalleCompleto: fc.boolean(),
        moneda: fc.constant(undefined),
        netoCentavos: fc.constant(undefined),
        receptorNombre: fc.constant('GUARDADO'),
        receptorNumeroDocumento: fc.constant(undefined),
      },
      { requiredKeys: [] },
    ),
    fuente: fc.constantFrom('emitido', 'arca', 'importado'),
    voucher: voucher.filter(({ fecha, tipo }) => fecha !== '2026-02-30' && tipo !== 51),
  })
  .map(({ changes, fuente, voucher: from }) =>
    emitted(from, { fuente, ...(from.tipo === 19 ? { servicio: 'wsfex' } : {}), ...changes }),
  );

// Tests primero: pasa a it() al implementarlo.
it.fails(
  'nada de lo guardado cambia, y la segunda vez no cambia nada',
  async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(record, { maxLength: 8 }),
        fc.array(voucher, { maxLength: 12 }),
        async (records, vouchers) => {
          rmSync(dirname(vouchersFile()), { force: true, recursive: true });
          await store().saveAll([emitted(OWNER), ...records]);

          const before = base();
          const file = [OWNER, ...vouchers];
          const first = await importAll(file);
          const after = base();

          expectNothingLost(before, after);
          expect(first.nuevos).toBe((after?.comprobantes ?? []).length - (before?.comprobantes ?? []).length);

          const second = await importAll(file);

          expect(base()).toEqual(after);
          expect([second.nuevos, second.completados]).toEqual([0, 0]);
          expect(second.noImportados.length).toBe(first.noImportados.length);
        },
      ),
      { numRuns: 40, seed: 20_261_222 },
    );
  },
  30_000,
);
