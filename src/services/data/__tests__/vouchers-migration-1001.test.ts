import { describe, expect, it } from 'vitest';

import { detailedExportRecord, detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';

import { inspect, openStore, scalar, SCHEMA_V1, temporaryDataDirectory, vouchersFile } from './local-data.fixtures';

/*
 * La menor 1001 de comprobantes.db: hasta la 2.7, una E traída de ARCA se guardaba con el detalle completo pero sin sus
 * permisos de embarque (ARCLI no los leía). Las de bienes quedan sin el detalle completo para traerlos de ARCA una vez.
 */

/** Una E de bienes traída de ARCA por la 2.7: detalle completo y sin permisos. */
const goodsFromArca = (overrides: Partial<VoucherRecord> = {}): VoucherRecord =>
  detailedExportRecord({ fuente: 'arca', permisos: [], ...overrides });

/** Guarda `records` y deja la base como la dejaba la 2.7: en la v1, sin el paso 1001 anotado. */
async function baseOf27(records: readonly VoucherRecord[]): Promise<string> {
  const dataDirectory = temporaryDataDirectory();
  const store = openStore(dataDirectory);

  for (const record of records) {
    await store.save(record);
  }

  inspect(vouchersFile(dataDirectory), (database) =>
    database.exec(`DELETE FROM migraciones WHERE esquema > ${SCHEMA_V1}; PRAGMA user_version = ${SCHEMA_V1}`),
  );

  return dataDirectory;
}

const completeness = (dataDirectory: string) =>
  inspect(vouchersFile(dataDirectory), (database) =>
    Object.fromEntries(
      database
        .prepare('SELECT cae, detalle_completo FROM comprobantes ORDER BY cae')
        .all()
        .map(({ cae, detalle_completo }) => [String(cae), detalle_completo]),
    ),
  );

describe('comprobantes.db 1001: las E de bienes traídas de ARCA sin permisos', () => {
  it('al abrirla, solo las de bienes traídas de ARCA y sin permisos quedan sin el detalle completo', async () => {
    const dataDirectory = await baseOf27([
      goodsFromArca({ cae: '76100000000001', numero: 1 }),
      // Una nota de débito de bienes también puede llevar permisos.
      goodsFromArca({ cae: '76100000000002', numero: 1, tipo: 20 }),
      // Servicios: no lleva permisos (error 1550).
      goodsFromArca({ cae: '76100000000003', exportacion: { tipoExpo: 2 }, numero: 3 }),
      // Emitida con ARCLI: se guardó con los permisos de la solicitud.
      detailedExportRecord({ cae: '76100000000004', numero: 4, permisos: [] }),
      // Ya tiene permisos.
      goodsFromArca({ cae: '76100000000005', numero: 5, permisos: [{ destino: 212, permiso: '26001EC01000001A' }] }),
      // A, B y C no tienen permisos.
      detailedRecord({ cae: '76100000000006', fuente: 'arca' }),
    ]);

    await openStore(dataDirectory).findByCae('76100000000001');

    expect(completeness(dataDirectory)).toEqual({
      '76100000000001': 0,
      '76100000000002': 0,
      '76100000000003': 1,
      '76100000000004': 1,
      '76100000000005': 1,
      '76100000000006': 1,
    });
    expect(inspect(vouchersFile(dataDirectory), (database) => scalar(database, 'PRAGMA user_version'))).toBe(1001);
  });

  it('sin la tabla de permisos (se perdió) migra igual, sin fallar; al reponerla, la E queda para completar', async () => {
    const dataDirectory = await baseOf27([goodsFromArca()]);

    inspect(vouchersFile(dataDirectory), (database) => database.exec('DROP TABLE permisos'));
    // Guardar repone la tabla después de migrar, y eso ya la deja sin el detalle completo.
    await openStore(dataDirectory).recordLastNumber(19, 4, 12);

    expect(inspect(vouchersFile(dataDirectory), (database) => scalar(database, 'PRAGMA user_version'))).toBe(1001);
    expect(completeness(dataDirectory)).toEqual({ [goodsFromArca().cae]: 0 });
  });
});
