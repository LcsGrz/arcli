import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openSqliteVoucherRecordStore } from '../../../services/data';
import { findSavedByCae } from '../../../testing/voucher-record-stores';
import type { ExportIssuedVoucher } from '../../export/export.types';
import { describeLocalSave } from '../../local-data/local-save.presenter';
import { lookupVoucher } from '../voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../voucher-query';
import { exportIssuedVoucherFromRecord } from '../voucher-record.mapping';
import { createLocalRecorder } from '../voucher-record-saving';

import { detailedExportRecord } from './voucher-record.fixtures';

/*
 * Una tabla hija borrada a mano (acá `permisos`) se vuelve a crear vacía al guardar (schema-repair.ts). Lo que ve quien
 * usa el CLI: el guardado avisa qué se repuso y cómo se recupera, y los comprobantes que la tabla perdida podía tener
 * dejan de contestarse desde la base con la lista vacía: la próxima consulta va a ARCA y los completa.
 */

const CUIT = '20111111112';
const FE = resolveQueryableVoucher('fe');
const FIRST = detailedExportRecord();
const SECOND = detailedExportRecord({ cae: '76111111111112', numero: 13 });

let dataDirectory: string;

afterEach(() => {
  rmSync(dataDirectory, { force: true, recursive: true });
});

const records = () =>
  openSqliteVoucherRecordStore({
    clock: { now: () => new Date('2026-12-07T15:00:00.000Z') },
    cuit: CUIT,
    dataDirectory,
    environment: 'produccion',
    version: '9.9.9-test',
  });

/** Una base con FIRST guardado y sin la tabla `table`. */
async function without(table: string): Promise<void> {
  dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-tabla-hija-'));
  await records().save(FIRST);

  const database = new DatabaseSync(join(dataDirectory, 'datos', CUIT, 'produccion', 'comprobantes.db'));

  try {
    database.exec(`DROP TABLE ${table}`);
  } finally {
    database.close();
  }
}

/** Consulta FIRST con un ARCA falso que contesta lo que se emitió, o `fromArca`. */
async function lookupFirst(fromArca: ExportIssuedVoucher = exportIssuedVoucherFromRecord(FIRST)) {
  const gateway = {
    getLastVoucherNumber: vi.fn(),
    getVoucher: vi.fn(async () => fromArca),
  };
  const queryArca = vi.fn();
  const query = async <T>(run: (source: VoucherSource) => Promise<T>): Promise<T> => {
    queryArca();

    return run({ ...FE, gateway } as VoucherSource);
  };
  const request = { environment: 'produccion', number: FIRST.numero, pointOfSale: FIRST.puntoVenta } as const;
  const result = await lookupVoucher(FE, request, { arcaOnly: false, queryArca: query, records: records() });

  return { queryArca, result };
}

/** Lo que contesta FEXGetCMP de FIRST, leído por services/arca: con sus permisos. */
const firstFromArca = (): ExportIssuedVoucher => ({
  ...exportIssuedVoucherFromRecord({ ...FIRST, permisos: undefined }),
  permits: [{ destination: 212, permit: '26001EC01000001A' }],
});

describe('una tabla hija que falta en la base de comprobantes', () => {
  it('guardar una E con permisos la repone, guarda y avisa qué se repuso y cómo se recupera', async () => {
    await without('permisos');

    const report = await createLocalRecorder(records()).save(() => SECOND);

    expect(report).toEqual({ kind: 'saved', restoredTables: ['permisos'] });
    expect(
      describeLocalSave({
        cae: SECOND.cae,
        environment: 'produccion',
        number: SECOND.numero,
        pointOfSale: SECOND.puntoVenta,
        report: report ?? { kind: 'failed', reason: 'unexpected' },
        shortcut: 'fe',
      }),
    ).toEqual([
      'Faltaba la tabla `permisos` en la base de comprobantes y se volvió a crear vacía. Lo que informa ARCA se completa la próxima vez que consultes cada comprobante; lo demás se recupera volviendo a una copia: mirá cuáles hay con `arcli datos copias --produccion` y volvé a una con `arcli datos restaurar <copia> --produccion`.',
    ]);
    await expect(findSavedByCae(records(), SECOND.cae)).resolves.toMatchObject({ permisos: SECOND.permisos });
  });

  // Si la primera escritura es la de una consulta, también avisa: si no, nadie se entera de que esa tabla se perdió.
  it('consultar con la base sin la tabla la repone al guardar lo de ARCA y avisa cuál', async () => {
    await without('permisos');

    const { result } = await lookupFirst(firstFromArca());

    expect(result.origin).toEqual({ kind: 'arca' });
    expect(result.local).toMatchObject({ restoredTables: ['permisos'] });
    await expect(findSavedByCae(records(), FIRST.cae)).resolves.toMatchObject({ permisos: FIRST.permisos });
  });

  // Sin reponer el detalle, la consulta contestaba desde la base con la lista vacía, como si no tuviera.
  it('después, consultar uno guardado antes va a ARCA en vez de contestar sin sus permisos', async () => {
    await without('permisos');
    await records().save(SECOND);

    const { queryArca, result } = await lookupFirst();

    expect(queryArca).toHaveBeenCalledOnce();
    expect(result.origin).toEqual({ kind: 'arca' });
  });

  // FEXGetCMP trae los permisos; antes ARCLI no los leía, y la consulta volvía sin ellos y no los guardaba.
  it('consultar uno guardado antes recupera sus permisos de ARCA, los muestra y los vuelve a guardar', async () => {
    await without('permisos');
    await records().save(SECOND);

    const { result } = await lookupFirst(firstFromArca());

    expect(result.origin).toEqual({ kind: 'arca' });
    expect(result.voucher).toMatchObject({ permits: [{ destination: 212, permit: '26001EC01000001A' }] });
    await expect(findSavedByCae(records(), FIRST.cae)).resolves.toMatchObject({ permisos: FIRST.permisos });
  });

  // Completar desde ARCA vuelve a marcar el detalle completo: las otras tablas (exportación, ítems) dicen lo mismo.
  it('después de recuperarlos, la próxima consulta contesta desde la base con los permisos', async () => {
    await without('permisos');
    await records().save(SECOND);
    await lookupFirst(firstFromArca());

    const again = await lookupFirst(firstFromArca());

    expect(again.queryArca).not.toHaveBeenCalled();
    expect(again.result.voucher).toMatchObject({ permits: [{ destination: 212, permit: '26001EC01000001A' }] });
  });

  // Lo que sí trae la consulta a ARCA (acá los ítems de la E) vuelve a quedar guardado.
  it('sin items, consultar uno guardado antes va a ARCA y vuelve a guardar sus ítems', async () => {
    await without('items');
    await expect(records().save(SECOND)).resolves.toMatchObject({ restoredTables: ['items'] });
    // Sin el detalle completo, la lista que no tiene filas es "no se sabe", no vacía.
    expect((await findSavedByCae(records(), FIRST.cae))?.items).toBeUndefined();

    const { queryArca, result } = await lookupFirst();

    expect(queryArca).toHaveBeenCalledOnce();
    expect(result.origin).toEqual({ kind: 'arca' });
    await expect(findSavedByCae(records(), FIRST.cae)).resolves.toMatchObject({ items: FIRST.items });
  });
});

/*
 * Lo que dejó la 2.7: una E de bienes traída de ARCA, guardada con el detalle completo y sin permisos (ARCLI no los
 * leía), así que la base contestaba `permisos: []`. La migración 1001 la deja para completar: va una vez a ARCA, trae
 * los permisos y después contesta desde la base.
 */
describe('una E de bienes guardada desde ARCA por la 2.7, sin sus permisos', () => {
  it('después de migrar va a ARCA una vez, trae los permisos y la siguiente consulta es local', async () => {
    dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-e-2-7-'));
    await records().save({ ...FIRST, fuente: 'arca', permisos: undefined });

    // La base como la dejaba la 2.7: en la v1.
    const database = new DatabaseSync(join(dataDirectory, 'datos', CUIT, 'produccion', 'comprobantes.db'));

    try {
      database.exec('DELETE FROM migraciones WHERE esquema > 1000; PRAGMA user_version = 1000');
    } finally {
      database.close();
    }

    const first = await lookupFirst(firstFromArca());

    expect(first.queryArca).toHaveBeenCalledOnce();
    expect(first.result.voucher).toMatchObject({ permits: [{ destination: 212, permit: '26001EC01000001A' }] });

    const again = await lookupFirst(firstFromArca());

    expect(again.queryArca).not.toHaveBeenCalled();
    expect(again.result.origin).toMatchObject({ kind: 'local' });
    expect(again.result.voucher).toMatchObject({ permits: [{ destination: 212, permit: '26001EC01000001A' }] });
  });
});
