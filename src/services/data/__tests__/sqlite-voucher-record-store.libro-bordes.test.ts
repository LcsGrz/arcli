import { readdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { detailedExportRecord, detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import {
  recordFromExportIssuedVoucher,
  recordFromIssuedVoucher,
} from '../../../modules/vouchers/voucher-record.mapping';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';

import {
  expectLocalDataError,
  inspect,
  makeOld,
  movableClock,
  NOW,
  openStore,
  scalar,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/*
 * LIBRO-1 PR 1, bordes de la revisión: lo que ARCA no puede haber dicho no pisa lo guardado, una fecha inválida no
 * tira abajo un lote, los efectos de la base no se pierden, y la ida y vuelta por SQLite real da lo mismo.
 */

const CAE = '76123456789012';
const LATER = '2026-11-27T10:00:00.000Z';

function rows(dataDirectory: string, sql: string): Array<Record<string, unknown>> {
  return inspect(vouchersFile(dataDirectory), (database) =>
    database
      .prepare(sql)
      .all()
      .map((row) => ({ ...row })),
  );
}

const count = (dataDirectory: string, sql: string) =>
  Number(inspect(vouchersFile(dataDirectory), (database) => scalar(database, sql)));

/** Una base sana con una copia diaria y después rota (un JSON en su lugar, con fecha vieja). */
async function damagedWithBackup(): Promise<string> {
  const dataDirectory = temporaryDataDirectory();

  await openStore(dataDirectory, { backups: { enabled: true } }).save(voucherRecord());

  const file = vouchersFile(dataDirectory);

  writeFileSync(file, JSON.stringify({ relleno: 'x'.repeat(600) }));
  makeOld(file);

  return dataDirectory;
}

/** Una Factura A de FECompConsultar, ya mapeada por services/arca. */
function issuedVoucher(overrides: Partial<IssuedVoucher> = {}): IssuedVoucher {
  return {
    cae: '76000000000001',
    date: '20261126',
    documentNumber: 20111111112,
    documentTypeCode: 80,
    emissionType: 'CAE',
    ivaAmount: 0,
    netAmount: 100,
    number: 1,
    total: 100,
    ...overrides,
  };
}

describe('los efectos de la base no se pierden (LIBRO-1)', () => {
  it('recordLastNumber sobre una base dañada con copias informa que se repuso', async () => {
    const dataDirectory = await damagedWithBackup();

    await expect(openStore(dataDirectory).recordLastNumber(11, 2, 5)).resolves.toMatchObject({
      recovered: { restoredFrom: expect.any(String), setAside: expect.stringMatching(/rota/) },
    });
  });

  it('los efectos de saveAll van repetidos en cada resultado', async () => {
    const dataDirectory = await damagedWithBackup();
    const outcomes = await openStore(dataDirectory).saveAll([
      voucherRecord({ cae: '76000000000002', numero: 2 }),
      voucherRecord({ cae: '76000000000003', numero: 3 }),
    ]);

    expect(outcomes).toHaveLength(2);
    expect(outcomes[0]?.recovered).toEqual(expect.objectContaining({ setAside: expect.stringMatching(/rota/) }));
    expect(outcomes[1]?.recovered).toEqual(outcomes[0]?.recovered);
  });
});

describe('lo que ARCA no puede haber dicho no pisa (LIBRO-1)', () => {
  it('la E de ARCA con país y cotización en 0 (los defaults del gateway) no pisa lo guardado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const saved = detailedExportRecord();
    const fromArca = recordFromExportIssuedVoucher(
      {
        activities: [620100],
        arcaType: 0,
        cae: saved.cae,
        clientAddress: '123 Main St',
        clientName: 'ACME LLC',
        currencyCode: 'DOL',
        date: '20261030',
        destinationCountry: 0,
        exchangeRate: 0,
        exportType: 1,
        number: 12,
        pointOfSale: 0,
        total: 1500,
      },
      { puntoVenta: 4, tipo: 19 },
    );

    await store.save(saved);

    const outcome = await store.save(fromArca as VoucherRecord);

    expect(outcome).toMatchObject({ kind: 'already-saved' });
    expect(outcome.differences).toBeUndefined();
    await expect(store.findByCae(saved.cae)).resolves.toMatchObject({
      cotizacion: '1174.500000',
      puntoVenta: 4,
      receptorPais: 212,
      tipo: 19,
    });
  });

  it('un vencimiento de pago 00000000 de ARCA no tira abajo un saveAll de varios', async () => {
    const dataDirectory = temporaryDataDirectory();
    const scope = { puntoVenta: 2, tipo: 1 };
    const records = [
      recordFromIssuedVoucher(issuedVoucher({ cae: '76000000000001', number: 1 }), scope),
      recordFromIssuedVoucher(
        issuedVoucher({ cae: '76000000000002', number: 2, paymentDueDate: '00000000', serviceTo: '20261131' }),
        scope,
      ),
      recordFromIssuedVoucher(issuedVoucher({ cae: '76000000000003', number: 3 }), scope),
    ] as VoucherRecord[];

    const outcomes = await openStore(dataDirectory).saveAll(records);

    expect(outcomes.map(({ kind }) => kind)).toEqual(['saved', 'saved', 'saved']);
    expect(rows(dataDirectory, 'SELECT vencimiento_pago, servicio_hasta FROM comprobantes WHERE numero = 2')).toEqual([
      { servicio_hasta: null, vencimiento_pago: null },
    ]);
  });
});

describe('completar: bordes (LIBRO-1)', () => {
  it('extras se mezcla en profundidad sin pisar lo que estaba', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(detailedExportRecord({ extras: { wsfex: { fechaPago: '2026-10-30' } } }));
    await store.save(
      detailedExportRecord({ extras: { wsfex: { fechaPago: '2026-11-01', otraClave: 'x' } }, fuente: 'arca' }),
    );

    await expect(store.findByCae(detailedExportRecord().cae)).resolves.toMatchObject({
      extras: { wsfex: { fechaPago: '2026-10-30', otraClave: 'x' } },
    });
  });

  // Una tabla salteada porque ya tenía filas deja el detalle incompleto: si no, después no se puede completar nunca.
  it('una hija salteada porque ya tenía filas no marca el detalle completo ni cuenta como completada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const minimal = voucherRecord({ cae: CAE, numero: 1, puntoVenta: 2, tipo: 1, totalCentavos: 1_245_000 });

    await store.save({ ...minimal, alicuotasIva: [{ alicuotaId: 4, baseCentavos: 1, importeCentavos: 1 }] });
    await store.save(detailedRecord({ fuente: 'arca' }));

    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 0 }]);
    expect(rows(dataDirectory, 'SELECT alicuota_id FROM alicuotas_iva')).toEqual([{ alicuota_id: 4 }]);
    expect(count(dataDirectory, 'SELECT count(*) FROM tributos')).toBe(1);

    const [event] = rows(dataDirectory, "SELECT datos FROM eventos WHERE tipo = 'completado'");
    const campos = (JSON.parse(String(event?.datos)) as { campos: string[] }).campos;

    expect(campos).toContain('tributos');
    expect(campos).not.toContain('alicuotas_iva');
    expect(campos).not.toContain('detalle_completo');
  });

  // Lo de una tabla repuesta o de la migración 1001: las otras tablas ya tenían todo, y lo que trae ARCA dice lo mismo.
  it('una hija con filas que dicen lo mismo que ARCA no impide marcar el detalle completo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const minimal = voucherRecord({ cae: CAE, numero: 1, puntoVenta: 2, tipo: 1, totalCentavos: 1_245_000 });
    const full = detailedRecord({ fuente: 'arca' });

    await store.save({ ...minimal, alicuotasIva: full.alicuotasIva });
    await store.save(full);

    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 1 }]);

    const [event] = rows(dataDirectory, "SELECT datos FROM eventos WHERE tipo = 'completado'");
    const campos = (JSON.parse(String(event?.datos)) as { campos: string[] }).campos;

    expect(campos).toContain('detalle_completo');
    expect(campos).not.toContain('alicuotas_iva');
  });

  // Lo que solo guarda ARCLI (el ID de la solicitud, el permiso existente) no lo trae ARCA: no cuenta como distinto.
  it('una E con exportación e ítems guardados y la misma respuesta de ARCA queda completa', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const emitted = detailedExportRecord({
      detalleCompleto: undefined,
      exportacion: { ...detailedExportRecord().exportacion, idSolicitud: 41 },
    });

    await store.save(emitted);
    await store.save(
      detailedExportRecord({
        exportacion: { ...detailedExportRecord().exportacion, permisoExistente: undefined },
        fuente: 'arca',
      }),
    );

    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 1 }]);
  });

  it('un ítem distinto del de ARCA deja el detalle incompleto', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const [item] = detailedExportRecord().items ?? [];

    await store.save(detailedExportRecord({ detalleCompleto: undefined }));
    await store.save(detailedExportRecord({ fuente: 'arca', items: item ? [{ ...item, cantidad: '3.000000' }] : [] }));

    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 0 }]);
  });

  /** Guarda `stored` sin el detalle completo y después `fromArca`: lo que queda en `detalle_completo`. */
  async function completenessAfter(stored: Partial<VoucherRecord>, fromArca: Partial<VoucherRecord>) {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedExportRecord({ ...stored, detalleCompleto: undefined }));
    await store.save(detailedExportRecord({ ...fromArca, fuente: 'arca' }));

    return rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')[0]?.detalle_completo;
  }

  const ITEM = (detailedExportRecord().items ?? [])[0] as NonNullable<VoucherRecord['items']>[number];
  const OTHER_ITEM = { ...ITEM, codigo: 'P-2', descripcion: 'Otro producto' };

  // Lo que dice "lo mismo" es estricto: ante la duda, sigue incompleto y va a ARCA (nunca completo algo que no lo es).
  it.each<[string, Partial<VoucherRecord>, Partial<VoucherRecord>]>([
    ['las mismas filas en otro orden', { items: [ITEM, OTHER_ITEM] }, { items: [OTHER_ITEM, ITEM] }],
    ['menos filas guardadas que las de ARCA', { items: [ITEM] }, { items: [ITEM, OTHER_ITEM] }],
    ['más filas guardadas que las de ARCA', { items: [ITEM, OTHER_ITEM] }, { items: [ITEM] }],
    [
      'la primera fila igual y la segunda distinta',
      { items: [ITEM, OTHER_ITEM] },
      { items: [ITEM, { ...OTHER_ITEM, cantidad: '3.000000' }] },
    ],
    ['un dato guardado en NULL que ARCA informa', { items: [{ ...ITEM, codigo: undefined }] }, { items: [ITEM] }],
  ])('%s deja el detalle incompleto', async (_name, stored, fromArca) => {
    await expect(completenessAfter(stored, fromArca)).resolves.toBe(0);
  });

  it('un CAE reemplazado que vuelve con más detalle y otro importe no se completa', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const number = { numero: 1, puntoVenta: 2, tipo: 1 };

    await store.save(voucherRecord({ ...number, cae: CAE }));
    await store.save(voucherRecord({ ...number, cae: '76999999999999' }));

    const outcome = await store.save(detailedRecord({ ...number, fuente: 'arca', totalCentavos: 1 }));

    expect(outcome).toEqual({ kind: 'already-saved', replacedBy: '76999999999999' });
    await expect(store.findByCae(CAE)).resolves.not.toHaveProperty('netoCentavos');
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ totalCentavos: 1_210_050 });
    expect(count(dataDirectory, "SELECT count(*) FROM eventos WHERE tipo IN ('completado', 'diferencia')")).toBe(0);
  });

  it('el CAE con otro número y con detalle no pisa nada', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord());

    const outcome = await store.save(detailedRecord({ fuente: 'arca', numero: 2, totalCentavos: 1, moneda: 'DOL' }));

    expect(outcome).toEqual({ kind: 'cae-on-other-number', saved: { numero: 1, puntoVenta: 2, tipo: 1 } });
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ moneda: 'PES', numero: 1, totalCentavos: 1_245_000 });
    expect(count(dataDirectory, "SELECT count(*) FROM eventos WHERE tipo IN ('completado', 'diferencia')")).toBe(0);
  });
});

/** Los campos del evento `completado` de un CAE (el primero). */
function completedFields(dataDirectory: string): string[] {
  const [event] = rows(dataDirectory, "SELECT datos FROM eventos WHERE tipo = 'completado' ORDER BY id");

  return event === undefined ? [] : (JSON.parse(String(event.datos)) as { campos: string[] }).campos;
}

/** Lo mínimo de 4a para el mismo comprobante que `detailedRecord` (Factura A 2-1). */
const minimalA = (overrides: Partial<VoucherRecord> = {}) =>
  voucherRecord({ cae: CAE, numero: 1, puntoVenta: 2, tipo: 1, totalCentavos: 1_245_000, ...overrides });

describe('completar: qué se llena y qué queda en el evento (LIBRO-1, revisión de mutantes)', () => {
  // Llenar lo que estaba vacío no es una diferencia con ARCA: no hay `differences` ni evento `diferencia`.
  it('completar lo mínimo con lo de ARCA llena lo vacío sin diferencias y marca el detalle completo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(minimalA());

    const outcome = await store.save(detailedRecord({ fuente: 'arca' }));

    expect(outcome).toEqual({ kind: 'already-saved' });
    expect(count(dataDirectory, "SELECT count(*) FROM eventos WHERE tipo = 'diferencia'")).toBe(0);
    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 1 }]);
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ detalleCompleto: true, netoCentavos: 1_000_000 });
  });

  // El evento dice qué se llenó: columnas, tablas hijas y el detalle completo; no las listas vacías ni lo que no vino.
  it('el evento completado lista las columnas, las hijas con filas y el detalle completo, y nada más', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(minimalA());
    await store.save(detailedRecord({ fuente: 'arca' }));

    const campos = completedFields(dataDirectory);

    expect(campos).toEqual(expect.arrayContaining(['neto_centavos', 'moneda', 'alicuotas_iva', 'tributos']));
    expect(campos.at(-1)).toBe('detalle_completo');
    // `asociados` y `opcionales` llegan vacíos; `items`, `exportacion` y `permisos` no llegan.
    for (const absent of ['asociados', 'opcionales', 'items', 'exportacion', 'permisos', 'total_centavos', 'fecha']) {
      expect(campos).not.toContain(absent);
    }
  });

  // Lo que no viene de ARCA no manda sobre lo distinto, pero sí llena lo que estaba vacío.
  it('un segundo guardado que no es de ARCA también llena lo vacío', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(minimalA());
    await store.save(detailedRecord());

    await expect(store.findByCae(CAE)).resolves.toMatchObject({ moneda: 'PES', netoCentavos: 1_000_000 });
  });

  // Los ítems los tiene solo ARCLI: que ARCA no los mande no deja el detalle incompleto para siempre.
  it('una hija con filas que no llega en lo nuevo no impide marcar el detalle completo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);
    const items = [{ cantidad: '1.000000', descripcion: 'Hora', enviadoAArca: false, total: '10000.000000' }];

    await store.save(minimalA({ items }));
    await store.save(detailedRecord({ fuente: 'arca', items: undefined }));

    expect(rows(dataDirectory, 'SELECT detalle_completo FROM comprobantes')).toEqual([{ detalle_completo: 1 }]);
    expect(completedFields(dataDirectory)).toContain('detalle_completo');
  });

  // Con el detalle completo, una tabla hija vacía no se llena después (el diseño: "vacía es no tiene").
  it('con el detalle completo, una lista vacía no se llena con lo que llega después', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord());
    await store.save(
      detailedRecord({
        asociados: [{ cuit: '20111111112', numero: 7, puntoVenta: 2, tipo: 1 }],
        fuente: 'arca',
      }),
    );

    expect(count(dataDirectory, 'SELECT count(*) FROM asociados')).toBe(0);
  });

  it('los extras que se suman quedan en el evento completado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedExportRecord());
    await store.save(detailedExportRecord({ extras: { wsfex: { fechaPago: '2026-10-30' } }, fuente: 'arca' }));

    expect(completedFields(dataDirectory)).toEqual(['extras']);
  });
});

describe('completar: cuándo se toca la fila (LIBRO-1, revisión de mutantes)', () => {
  const actualizado = (dataDirectory: string) =>
    rows(dataDirectory, 'SELECT actualizado_el FROM comprobantes')[0]?.actualizado_el;

  // Guardar lo mismo no cambia nada: tampoco la fecha de actualización.
  it('lo mismo dos veces, también con extras, no toca actualizado_el ni deja eventos', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openStore(dataDirectory, { clock });
    const record = detailedExportRecord({ extras: { lista: [1, 2], wsfex: { fechaPago: '2026-10-30' } } });

    await store.save(record);
    clock.set(LATER);

    await expect(store.save(record)).resolves.toEqual({ kind: 'already-saved' });
    expect(actualizado(dataDirectory)).toBe(NOW);
    expect(count(dataDirectory, 'SELECT count(*) FROM eventos')).toBe(0);
  });

  // Un documento nuevo es un cambio del comprobante: la fila dice cuándo.
  it('un documento nuevo, sin otro cambio, actualiza actualizado_el', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openStore(dataDirectory, { clock });

    await store.save(detailedRecord());
    clock.set(LATER);
    await store.save(detailedRecord({ documentos: [{ clase: 'respuesta', contenido: { CbteDesde: 1 } }] }));

    expect(actualizado(dataDirectory)).toBe(LATER);
    expect(count(dataDirectory, 'SELECT count(*) FROM documentos')).toBe(1);
  });

  // Llenar solo una tabla hija (sin columnas ni detalle completo) también es un cambio del comprobante.
  it('sumar solo filas de una tabla hija actualiza actualizado_el', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openStore(dataDirectory, { clock });

    await store.save(minimalA());
    clock.set(LATER);
    await store.save(
      minimalA({ alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1_000_000, importeCentavos: 210_000 }] }),
    );

    expect(completedFields(dataDirectory)).toEqual(['alicuotas_iva']);
    expect(actualizado(dataDirectory)).toBe(LATER);
  });

  // Una diferencia de ARCA sola (sin nada que llenar) también se escribe.
  it('una diferencia de ARCA sin nada que llenar actualiza el valor y actualizado_el', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = openStore(dataDirectory, { clock });

    await store.save(detailedRecord({ fuente: 'arca' }));
    clock.set(LATER);
    await store.save(detailedRecord({ fuente: 'arca', moneda: 'DOL' }));

    expect(rows(dataDirectory, 'SELECT moneda, actualizado_el FROM comprobantes')).toEqual([
      { actualizado_el: LATER, moneda: 'DOL' },
    ]);
  });
});

describe('extras: lo que se suma y lo que no (LIBRO-1, revisión de mutantes)', () => {
  it('extras vacío no se guarda, ni al guardar ni al completar', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord({ extras: {} }));
    await store.save(detailedRecord({ extras: {}, fuente: 'arca' }));

    expect(rows(dataDirectory, 'SELECT extras FROM comprobantes')).toEqual([{ extras: null }]);
    await expect(store.findByCae(CAE)).resolves.not.toHaveProperty('extras');
    expect(count(dataDirectory, "SELECT count(*) FROM eventos WHERE tipo = 'completado'")).toBe(0);
  });

  // Una lista o un texto que ya estaba no se mezcla con lo que llega: queda como estaba.
  it('una lista, un null o un valor que ya estaba en extras no se mezcla con lo nuevo', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(
      detailedExportRecord({ extras: { lista: [1], nulo: null, otro: 'texto', wsfex: { fechaPago: '2026-10-30' } } }),
    );
    await store.save(
      detailedExportRecord({
        extras: { lista: [7, 8], nulo: { dato: 2 }, otro: { dato: 1 }, wsfex: 'pisado' },
        fuente: 'arca',
      }),
    );

    await expect(store.findByCae(detailedExportRecord().cae)).resolves.toMatchObject({
      extras: { lista: [1], nulo: null, otro: 'texto', wsfex: { fechaPago: '2026-10-30' } },
    });
  });
});

describe('documentos: qué cuenta como repetido (LIBRO-1, revisión de mutantes)', () => {
  // La huella es de la operación y el contenido: lo mismo de otra operación, o otro contenido, es otro documento.
  it('el mismo contenido con otra operación, u otro contenido de la misma clase, se guarda aparte', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(
      detailedRecord({
        documentos: [
          { clase: 'respuesta', contenido: { Resultado: 'A' }, operacion: 'FECAESolicitar' },
          { clase: 'respuesta', contenido: { Resultado: 'A' }, operacion: 'FECompConsultar' },
          { clase: 'respuesta', contenido: { Resultado: 'A' } },
          { clase: 'respuesta', contenido: { Resultado: 'O' } },
        ],
      }),
    );

    expect(count(dataDirectory, 'SELECT count(*) FROM documentos')).toBe(4);
  });
});

describe('validación de lo que entra (LIBRO-1, revisión de mutantes)', () => {
  it('un documento sin contenido lanza un error de entrada con el campo y no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(
      openStore(dataDirectory).save(detailedRecord({ documentos: [{ clase: 'solicitud', contenido: undefined }] })),
    ).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR', details: { campos: ['documentos.0.contenido'] } });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // El mensaje dice qué se quería guardar y cada campo con su motivo; `campos` lleva la ruta de cada uno.
  it('el error dice qué se guardaba, cada campo con su motivo y la ruta en campos', async () => {
    const store = openStore(temporaryDataDirectory());

    await expect(
      store.save(detailedRecord({ alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1.5, importeCentavos: 0 }] })),
    ).rejects.toMatchObject({
      details: { campos: ['alicuotasIva.0.baseCentavos'] },
      message: expect.stringMatching(/^El comprobante a guardar no es válido: alicuotasIva\.0\.baseCentavos \(.+\)\.$/),
    });
    await expect(store.recordLastNumber(11, 2, -1)).rejects.toMatchObject({
      details: { campos: ['numero'] },
      message: expect.stringMatching(/^El último número a guardar no es válido: numero \(.+\)\.$/),
    });
  });

  it('con varios campos inválidos, los lista separados por coma', async () => {
    await expect(
      openStore(temporaryDataDirectory()).save(detailedRecord({ cotizacion: '1.5', moneda: '' })),
    ).rejects.toMatchObject({
      details: { campos: ['cotizacion', 'moneda'] },
      message: expect.stringMatching(/cotizacion \(.+\), moneda \(.+\)\.$/),
    });
  });
});

describe('operaciones del puerto: bordes (LIBRO-1, revisión de mutantes)', () => {
  // Los números se piden de a tandas: con más de una tanda, cada vigente aparece una vez.
  it('findByNumbers con más de 500 números trae cada vigente una sola vez', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.saveAll([
      voucherRecord({ cae: '76000000000001', numero: 1 }),
      voucherRecord({ cae: '76000000000600', numero: 600 }),
      voucherRecord({ cae: '76000000001200', numero: 1200 }),
    ]);

    const numbers = Array.from({ length: 1200 }, (_, index) => index + 1);
    const found = await store.findByNumbers(11, 2, numbers);

    expect(found.map(({ numero }) => numero).sort((a, b) => a - b)).toEqual([1, 600, 1200]);
  });

  // Sin números no hay nada que buscar: ni se abre la base (una dañada no da error).
  it('findByNumbers sin números no abre la base: con una dañada devuelve una lista vacía', async () => {
    const dataDirectory = await damagedWithBackup();

    await expect(openStore(dataDirectory).findByNumbers(11, 2, [])).resolves.toEqual([]);
  });

  it('saveAll sin registros no crea la base', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(openStore(dataDirectory).saveAll([])).resolves.toEqual([]);
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  // Lo que pasó además (`recovered`, `backupFailed`) aparece solo si pasó.
  it('un guardado sin efectos devuelve solo el resultado, sin claves de más', async () => {
    const store = openStore(temporaryDataDirectory());

    expect(Object.keys(await store.save(voucherRecord()))).toEqual(['kind']);
    expect(Object.keys(await store.recordLastNumber(11, 2, 1))).toEqual([]);
  });
});

describe('leer una fila dañada (LIBRO-1, revisión de mutantes)', () => {
  // Otro programa puede escribir la base con los CHECK apagados: lo que no tiene la forma esperada es una base dañada,
  // no un dato inventado. Hoy lo frena el quick_check al abrir; decodeRecord repite los controles por si acaso.
  function corrupt(dataDirectory: string, sql: string): void {
    inspect(vouchersFile(dataDirectory), (database) => {
      database.exec('PRAGMA ignore_check_constraints = ON');
      database.exec(sql);
    });
  }

  it.each([
    ['un booleano que no es 0 ni 1', 'UPDATE comprobantes SET misma_moneda = 2'],
    ['un JSON roto', "UPDATE comprobantes SET observaciones_arca = '[no es json'"],
    ['extras que son una lista', "UPDATE comprobantes SET extras = '[1]'"],
    ['extras que son un texto', `UPDATE comprobantes SET extras = '"texto"'`],
    ['extras en null de JSON', "UPDATE comprobantes SET extras = 'null'"],
  ])('%s da damaged al leer', async (_, sql) => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord());
    corrupt(dataDirectory, sql);

    await expectLocalDataError(store.findByCae(CAE), 'damaged');
  });

  // Un error de SQLite mientras se lee (acá, una tabla hija que otro programa borró) llega a quien llama: no se
  // confunde con "no está guardado".
  it('un error al leer el detalle no se pierde como si no hubiera nada guardado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord());
    inspect(vouchersFile(dataDirectory), (database) => database.exec('DROP TABLE permisos'));

    await expect(store.findByCae(CAE)).rejects.toThrow(/permisos/);
  });
});

describe('las listas al leer: vacía es "no tiene", ausente es "no se sabe" (LIBRO-1, revisión de mutantes)', () => {
  // Con el detalle completo, una lista sin filas que aplica a ese servicio vuelve vacía; las del otro servicio y lo de
  // una sola fila (exportación) no aparecen.
  it('A/B/C con el detalle completo: las listas sin filas vuelven vacías y las de la E no aparecen', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(detailedRecord());

    const saved = await store.findByCae(CAE);

    expect(saved).toMatchObject({ asociados: [], items: [], opcionales: [] });
    expect(saved).not.toHaveProperty('permisos');
    expect(saved).not.toHaveProperty('exportacion');
  });

  it('la E con el detalle completo: asociados vacío, y sin alícuotas, tributos ni opcionales de A/B/C', async () => {
    const store = openStore(temporaryDataDirectory());
    const record = detailedExportRecord();

    await store.save(record);

    const saved = await store.findByCae(record.cae);

    expect(saved).toMatchObject({ asociados: [] });
    for (const absent of ['alicuotasIva', 'tributos', 'opcionales']) {
      expect(saved).not.toHaveProperty(absent);
    }
  });

  // Sin el detalle completo, una lista con filas vuelve con ellas y una sin filas no aparece (no se sabe).
  it('sin el detalle completo: lo que tiene filas vuelve y lo vacío no aparece', async () => {
    const store = openStore(temporaryDataDirectory());
    const items = [{ cantidad: '1.000000', descripcion: 'Hora', enviadoAArca: false, total: '10000.000000' }];

    await store.save(minimalA({ items }));

    const saved = await store.findByCae(CAE);

    expect(saved).toMatchObject({ items });
    for (const absent of ['alicuotasIva', 'asociados', 'opcionales', 'tributos']) {
      expect(saved).not.toHaveProperty(absent);
    }
  });
});

describe('ARCA no pisa lo que solo tiene ARCLI, tampoco en la E (LIBRO-1, revisión de mutantes)', () => {
  it('en la E, ARCA no pisa el lote ni la descripción guardados', async () => {
    const store = openStore(temporaryDataDirectory());
    const record = detailedExportRecord({ descripcion: 'Exportación de noviembre', loteId: 'lote-de-prueba-1' });

    await store.save(record);

    const outcome = await store.save({ ...record, descripcion: 'Otra', fuente: 'arca', loteId: 'lote-de-prueba-2' });

    expect(outcome.differences).toBeUndefined();
    await expect(store.findByCae(record.cae)).resolves.toMatchObject({
      descripcion: 'Exportación de noviembre',
      loteId: 'lote-de-prueba-1',
    });
  });
});

describe('ida y vuelta por SQLite real (LIBRO-1)', () => {
  it('un A/B/C completo: save y findByCae dan lo mismo', async () => {
    const store = openStore(temporaryDataDirectory());
    const record = detailedRecord({
      asociados: [{ cuit: '20111111112', fecha: '2026-11-01', numero: 7, puntoVenta: 2, tipo: 1 }],
      extras: { otro: { dato: 1 } },
      items: [{ cantidad: '1.000000', descripcion: 'Hora', enviadoAArca: false, total: '10000.000000' }],
      loteId: '3f2c8a51-1111-4222-8333-944444444444',
      observacionesArca: ['Observación de prueba'],
      opcionales: [{ opcionalId: '2101', valor: '0110599520000012345678' }],
      periodoAsociadoDesde: '2026-10-01',
      periodoAsociadoHasta: '2026-10-31',
    });

    await store.save(record);

    await expect(store.findByCae(record.cae)).resolves.toEqual({ ...record, savedAt: NOW });
  });

  it('una E completa: save y findByCae dan lo mismo', async () => {
    const store = openStore(temporaryDataDirectory(), { clock: movableClock() });
    const record = detailedExportRecord({
      asociados: [{ cuit: '20111111112', numero: 11, puntoVenta: 4, tipo: 19 }],
      extras: { wsfex: { fechaPago: '2026-10-30' } },
    });

    await store.save(record);

    await expect(store.findByCae(record.cae)).resolves.toEqual({ ...record, savedAt: NOW });
  });
});
