import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { compareAssociated } from '../../../modules/billing/billing.associated-lookup';
import {
  detailedExportRecord,
  detailedRecord,
  withoutRawData,
} from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { issuedVoucherFromRecord } from '../../../modules/vouchers/voucher-record.mapping';
import type { VoucherRecord } from '../../../modules/vouchers/voucher-record-store';

import {
  inspect,
  type InspectableVoucherRecordStore,
  movableClock,
  NOW,
  openStore,
  scalar,
  temporaryDataDirectory,
  voucherRecord,
  vouchersFile,
} from './local-data.fixtures';

/*
 * LIBRO-1 PR 1 (docs/backlog/diseno-libro-1.md, 2.2): el detalle del comprobante, "completar sin pisar" y las
 * operaciones nuevas del puerto, sobre una base real en una carpeta temporal. Lo que quedó en el archivo se mira con
 * SQLite crudo: los nombres de las columnas son los del esquema v1, que no cambian.
 */

const CAE = '76123456789012';
const LATER = '2026-11-27T10:00:00.000Z';

function libroStore(dataDirectory: string, clock = movableClock()): InspectableVoucherRecordStore {
  return openStore(dataDirectory, { clock });
}

/** Las filas de una consulta, como objetos planos. */
function rows(dataDirectory: string, sql: string): Array<Record<string, unknown>> {
  return inspect(vouchersFile(dataDirectory), (database) =>
    database
      .prepare(sql)
      .all()
      .map((row) => ({ ...row })),
  );
}

function count(dataDirectory: string, sql: string): number {
  return Number(inspect(vouchersFile(dataDirectory), (database) => scalar(database, sql)));
}

function eventCount(dataDirectory: string, type: string): number {
  return count(dataDirectory, `SELECT count(*) FROM eventos WHERE tipo = '${type}'`);
}

/** Lo que ARCA devuelve de la misma Factura A: sin lo que solo tiene ARCLI (nombre, domicilio, descripción). */
function fromArca(overrides: Partial<VoucherRecord> = {}): VoucherRecord {
  const onlyArcli = new Set(['descripcion', 'receptorDomicilio', 'receptorNombre']);
  const arca = Object.fromEntries(
    Object.entries(detailedRecord({ fuente: 'arca' })).filter(([key]) => !onlyArcli.has(key)),
  ) as VoucherRecord;

  return { ...arca, ...overrides };
}

describe('SqliteVoucherRecordStore: el detalle del comprobante (LIBRO-1)', () => {
  it('guarda y devuelve el detalle de A/B/C entero: receptor, importes, IVA, tributos y período', async () => {
    const store = libroStore(temporaryDataDirectory());
    const record = detailedRecord({
      asociados: [{ cuit: '20111111112', fecha: '2026-11-01', numero: 7, puntoVenta: 2, tipo: 1 }],
      opcionales: [{ opcionalId: '2101', valor: '0110599520000012345678' }],
      periodoAsociadoDesde: '2026-10-01',
      periodoAsociadoHasta: '2026-10-31',
    });

    await expect(store.save(record)).resolves.toMatchObject({ kind: 'saved' });

    expect(withoutRawData((await store.findByCae(CAE)) ?? {})).toMatchObject(withoutRawData(record));
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ savedAt: NOW });
  });

  it('guarda y devuelve el detalle de la E: exportación, ítems, permisos, país y actividades', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);
    const record = detailedExportRecord();

    await store.save(record);

    expect(withoutRawData((await store.findByCae(record.cae)) ?? {})).toMatchObject(withoutRawData(record));
    expect(rows(dataDirectory, 'SELECT tipo_expo, incoterm, idioma, forma_pago FROM exportacion')).toEqual([
      { forma_pago: 'Transferencia', idioma: 1, incoterm: 'FOB', tipo_expo: 1 },
    ]);
    expect(rows(dataDirectory, 'SELECT orden, permiso, destino FROM permisos')).toEqual([
      { destino: 212, orden: 1, permiso: '26001EC01000001A' },
    ]);
  });

  // Los importes van en centavos INTEGER y la cotización en TEXT con 6 decimales: nada de REAL (esquema, principio 2).
  it('los importes quedan en centavos enteros y la cotización como texto con 6 decimales', async () => {
    const dataDirectory = temporaryDataDirectory();

    await libroStore(dataDirectory).save(detailedRecord({ cotizacion: '1515.500000', moneda: 'DOL' }));

    expect(
      rows(
        dataDirectory,
        `SELECT typeof(neto_centavos) AS neto, typeof(iva_centavos) AS iva, cotizacion, typeof(cotizacion) AS tipo
        FROM comprobantes`,
      ),
    ).toEqual([{ cotizacion: '1515.500000', iva: 'integer', neto: 'integer', tipo: 'text' }]);
    expect(
      rows(dataDirectory, 'SELECT orden, alicuota_id, base_centavos, importe_centavos FROM alicuotas_iva'),
    ).toEqual([{ alicuota_id: 5, base_centavos: 1_000_000, importe_centavos: 210_000, orden: 1 }]);
  });

  // Validado en el borde, como los campos de 4a: un error con el campo, no un CHECK crudo de SQLite.
  it('una cotización sin 6 decimales lanza un error con el campo y no crea nada', async () => {
    const dataDirectory = temporaryDataDirectory();

    await expect(libroStore(dataDirectory).save(detailedRecord({ cotizacion: '1515.5' }))).rejects.toMatchObject({
      code: 'INPUT_VALIDATION_ERROR',
      message: expect.stringContaining('cotizacion'),
    });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it('guarda lote_id y detalle_completo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await store.save(detailedRecord({ loteId: '3f2c8a51-1111-4222-8333-944444444444' }));
    await store.save(voucherRecord({ cae: '76999999999999', numero: 2 }));

    expect(rows(dataDirectory, 'SELECT cae, lote_id, detalle_completo FROM comprobantes ORDER BY cae')).toEqual([
      { cae: CAE, detalle_completo: 1, lote_id: '3f2c8a51-1111-4222-8333-944444444444' },
      { cae: '76999999999999', detalle_completo: 0, lote_id: null },
    ]);
    await expect(store.findByCae(CAE)).resolves.toMatchObject({
      detalleCompleto: true,
      loteId: '3f2c8a51-1111-4222-8333-944444444444',
    });
  });

  // Los crudos van a `documentos` como JSON; el mismo crudo dos veces es una fila (documentos_sin_repetir).
  it('guarda los documentos como JSON, sin repetir el mismo crudo', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);
    const documentos = [
      { clase: 'solicitud', contenido: { CbteTipo: 1, ImpTotal: 12_450 }, operacion: 'FECAESolicitar' },
      { clase: 'entrada', contenido: { tipo: 'fa', total: 12_450 } },
    ];

    await store.save(detailedRecord({ documentos }));
    await store.save(detailedRecord({ documentos, fuente: 'arca' }));

    const saved = rows(dataDirectory, 'SELECT clase, operacion, contenido FROM documentos ORDER BY clase');

    expect(saved).toEqual([
      { clase: 'entrada', contenido: expect.any(String), operacion: null },
      { clase: 'solicitud', contenido: expect.any(String), operacion: 'FECAESolicitar' },
    ]);
    expect(JSON.parse(String(saved[1]?.contenido))).toEqual({ CbteTipo: 1, ImpTotal: 12_450 });
  });
});

describe('SqliteVoucherRecordStore: completar sin pisar (LIBRO-1)', () => {
  // Lo guardado con lo mínimo (4a) se completa con lo que llega después del mismo CAE.
  it('el mismo CAE con más detalle completa lo que faltaba y deja un evento completado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);
    const minimal = voucherRecord({ cae: CAE, numero: 1, puntoVenta: 2, tipo: 1, totalCentavos: 1_245_000 });

    await store.save({ ...minimal, fecha: '2026-11-26' });

    await expect(store.save(fromArca())).resolves.toMatchObject({ kind: 'already-saved' });
    await expect(store.findByCae(CAE)).resolves.toMatchObject({
      alicuotasIva: [{ alicuotaId: 5, baseCentavos: 1_000_000, importeCentavos: 210_000 }],
      moneda: 'PES',
      netoCentavos: 1_000_000,
      receptorNumeroDocumento: '20111111112',
      savedAt: NOW,
    });
    expect(eventCount(dataDirectory, 'completado')).toBe(1);
  });

  // Lo de ARCA que no trae un campo no lo borra (coalesce): NULL es "no se sabe".
  it('lo que el segundo no trae no se borra', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(detailedRecord());
    await store.save(fromArca({ caeVencimiento: undefined, moneda: undefined, vencimientoPago: undefined }));

    await expect(store.findByCae(CAE)).resolves.toMatchObject({
      caeVencimiento: '2026-12-06',
      moneda: 'PES',
      vencimientoPago: '2026-12-10',
    });
  });

  // Descripción, nombre y domicilio del receptor en A/B/C: solo los tiene ARCLI, ARCA nunca los pisa.
  it('ARCA no pisa la descripción ni el nombre y domicilio del receptor de A/B/C', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(detailedRecord());
    await store.save(
      fromArca({ descripcion: 'Otra cosa', receptorDomicilio: 'Otra calle 1', receptorNombre: 'Otro nombre' }),
    );

    await expect(store.findByCae(CAE)).resolves.toMatchObject({
      descripcion: 'Servicios de noviembre',
      receptorDomicilio: 'Calle Falsa 123',
      receptorNombre: 'Cliente de Prueba SA',
    });
  });

  // ARCA manda (decisión 2 del esquema): vale su importe, lo anterior queda en eventos y quien llama se entera.
  it('un importe distinto de ARCA: vale el de ARCA, evento diferencia con el anterior y differences', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = libroStore(dataDirectory, clock);

    await store.save(detailedRecord());
    clock.set(LATER);

    const outcome = await store.save(fromArca({ totalCentavos: 1_300_000 }));

    expect(outcome.kind).toBe('already-saved');
    expect(outcome.differences?.map(({ field }) => field)).toEqual(['totalCentavos']);
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ totalCentavos: 1_300_000 });
    expect(eventCount(dataDirectory, 'diferencia')).toBe(1);
    expect(rows(dataDirectory, "SELECT datos FROM eventos WHERE tipo = 'diferencia'")[0]?.datos).toContain('1245000');
  });

  it('una fecha distinta de ARCA: vale la de ARCA y queda la anterior en eventos', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await store.save(detailedRecord());

    const outcome = await store.save(fromArca({ fecha: '2026-11-25' }));

    expect(outcome.differences?.map(({ field }) => field)).toEqual(['fecha']);
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ fecha: '2026-11-25' });
    expect(rows(dataDirectory, "SELECT datos FROM eventos WHERE tipo = 'diferencia'")[0]?.datos).toContain(
      '2026-11-26',
    );
  });

  // Lo que no es de ARCA no manda: un segundo guardado de ARCLI con otro importe no pisa lo guardado.
  it('un importe distinto que no viene de ARCA no pisa lo guardado de ARCA', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(fromArca());
    await store.save(detailedRecord({ totalCentavos: 999 }));

    await expect(store.findByCae(CAE)).resolves.toMatchObject({ totalCentavos: 1_245_000 });
  });

  // Guardar dos veces lo mismo no deja rastro: ni diferencias ni eventos de más.
  it('lo mismo dos veces: sin differences y sin eventos diferencia ni completado', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await store.save(detailedRecord());

    const outcome = await store.save(detailedRecord());

    expect(outcome).toEqual({ kind: 'already-saved' });
    expect(eventCount(dataDirectory, 'diferencia') + eventCount(dataDirectory, 'completado')).toBe(0);
    // Y que el primero sí guardó el detalle: si no, "sin eventos" pasa sin guardar nada.
    await expect(store.findByCae(CAE)).resolves.toMatchObject({ netoCentavos: 1_000_000 });
  });

  // Las hijas de un comprobante con el detalle completo no se tocan (diseño 2.2): ni se duplican ni se pisan.
  it('con detalle_completo = 1, las tablas hijas no se reescriben', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await store.save(detailedRecord());
    await store.save(
      fromArca({ alicuotasIva: [{ alicuotaId: 4, baseCentavos: 1_000_000, importeCentavos: 105_000 }] }),
    );

    expect(rows(dataDirectory, 'SELECT orden, alicuota_id FROM alicuotas_iva')).toEqual([{ alicuota_id: 5, orden: 1 }]);
    expect(count(dataDirectory, 'SELECT count(*) FROM tributos')).toBe(1);
  });

  // LIBRO-1 PR 3b (decisión 11): al verificar el asociado guardado de una nota, lo de ARCA se guarda. Lo que la base no
  // corrige (alícuotas de un registro completo, un dato que ARCA no informa) no puede contar como diferencia: si no,
  // cada nota repetiría el aviso y la consulta.
  it('lo de ARCA con otras alícuotas y sin condición de IVA: leído de vuelta, compareAssociated no ve diferencias', async () => {
    const store = libroStore(temporaryDataDirectory());
    const arca = fromArca({
      alicuotasIva: [{ alicuotaId: 4, baseCentavos: 1_000_000, importeCentavos: 105_000 }],
      receptorCondicionIva: undefined,
    });

    await store.save(detailedRecord());
    await store.save(arca);

    const saved = await store.findByNumber({ numero: 1, puntoVenta: 2, tipo: 1 });

    expect(saved?.alicuotasIva).toEqual([{ alicuotaId: 5, baseCentavos: 1_000_000, importeCentavos: 210_000 }]);
    expect(saved?.receptorCondicionIva).toBe(1);
    expect(compareAssociated(issuedVoucherFromRecord(saved!), issuedVoucherFromRecord(arca))).toEqual([]);
  });

  it('lo de ARCA con otra fecha: la base la corrige y, leída de vuelta, ya coincide', async () => {
    const store = libroStore(temporaryDataDirectory());
    const arca = fromArca({ fecha: '2026-11-25' });

    await store.save(detailedRecord());
    await store.save(arca);

    const saved = await store.findByNumber({ numero: 1, puntoVenta: 2, tipo: 1 });

    expect(saved?.fecha).toBe('2026-11-25');
    expect(compareAssociated(issuedVoucherFromRecord(saved!), issuedVoucherFromRecord(arca))).toEqual([]);
  });

  it('con detalle_completo = 0, las tablas hijas se escriben con lo que llega', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await store.save(voucherRecord({ cae: CAE, numero: 1, puntoVenta: 2, tipo: 1, totalCentavos: 1_245_000 }));
    await store.save(fromArca());

    expect(rows(dataDirectory, 'SELECT orden, alicuota_id, importe_centavos FROM alicuotas_iva')).toEqual([
      { alicuota_id: 5, importe_centavos: 210_000, orden: 1 },
    ]);
    expect(rows(dataDirectory, 'SELECT orden, tributo_id, importe_centavos FROM tributos')).toEqual([
      { importe_centavos: 35_000, orden: 1, tributo_id: 2 },
    ]);
  });

  // Los ítems de A/B/C solo los tiene ARCLI: ARCA no los manda y no se borran.
  it('los ítems que guardó ARCLI siguen después de completar con ARCA', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);
    const items = [
      { cantidad: '1.000000', descripcion: 'Hora de consultoría', enviadoAArca: false, total: '10000.000000' },
    ];

    await store.save(detailedRecord({ items }));
    await store.save(fromArca({ items: undefined }));

    await expect(store.findByCae(CAE)).resolves.toMatchObject({ items });
  });

  // En la E el nombre y el domicilio del cliente los informa ARCA (FEXGetCMP): ahí ARCA manda, a diferencia de A/B/C.
  it('en la E, un nombre del cliente distinto de ARCA vale el de ARCA', async () => {
    const store = libroStore(temporaryDataDirectory());
    const record = detailedExportRecord();

    await store.save(record);

    const outcome = await store.save({ ...record, fuente: 'arca', receptorNombre: 'ACME Corp' });

    expect(outcome.differences).toEqual([{ arca: 'ACME Corp', field: 'receptorNombre', previous: 'ACME LLC' }]);
    await expect(store.findByCae(record.cae)).resolves.toMatchObject({ receptorNombre: 'ACME Corp' });
  });

  // Lo que ya estaba en extras no se pisa; una clave nueva se suma.
  it('extras suma las claves que faltaban sin pisar las que estaban', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(detailedExportRecord({ extras: { wsfex: { fechaPago: '2026-10-30' } } }));
    await store.save(
      detailedExportRecord({ extras: { otro: { dato: 1 }, wsfex: { fechaPago: '2026-11-01' } }, fuente: 'arca' }),
    );

    await expect(store.findByCae(detailedExportRecord().cae)).resolves.toMatchObject({
      extras: { otro: { dato: 1 }, wsfex: { fechaPago: '2026-10-30' } },
    });
  });

  // El adaptador saca el Auth aunque el mapeo no lo haya hecho: nunca se guardan token ni sign.
  it('un documento con Auth se guarda sin token ni sign', async () => {
    const dataDirectory = temporaryDataDirectory();

    await libroStore(dataDirectory).save(
      detailedRecord({
        documentos: [
          {
            clase: 'respuesta',
            contenido: { Auth: { Sign: 'FIRMA-DE-PRUEBA', Token: 'TOKEN-DE-PRUEBA' }, CbteDesde: 1 },
            operacion: 'FECAESolicitar',
          },
        ],
      }),
    );

    expect(rows(dataDirectory, 'SELECT contenido FROM documentos')).toEqual([{ contenido: '{"CbteDesde":1}' }]);
  });
});

describe('SqliteVoucherRecordStore: operaciones de LIBRO-1', () => {
  // `ultimos` pide de una vez los números de la página; los que faltan no vienen y los reemplazados tampoco.
  it('findByNumbers devuelve los vigentes de ese tipo y punto de venta, sin los que faltan', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(voucherRecord({ cae: '76000000000001', numero: 1 }));
    await store.save(voucherRecord({ cae: '76000000000003', numero: 3 }));
    await store.save(voucherRecord({ cae: '76000000000033', numero: 3 }));
    await store.save(voucherRecord({ cae: '76000000000004', numero: 4, tipo: 6 }));
    await store.save(voucherRecord({ cae: '76000000000005', numero: 5, puntoVenta: 9 }));

    const found = await store.findByNumbers(11, 2, [1, 2, 3, 4, 5]);

    expect(found.map(({ cae, numero }) => ({ cae, numero })).sort((a, b) => a.numero - b.numero)).toEqual([
      { cae: '76000000000001', numero: 1 },
      { cae: '76000000000033', numero: 3 },
    ]);
  });

  it('findByNumbers sin base ni números no crea nada y devuelve una lista vacía', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await expect(store.findByNumbers(11, 2, [1, 2])).resolves.toEqual([]);
    await expect(store.findByNumbers(11, 2, [])).resolves.toEqual([]);
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it('saveAll guarda todos y devuelve un resultado por registro, en orden', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(voucherRecord({ cae: '76000000000002', numero: 2 }));

    const outcomes = await store.saveAll([
      voucherRecord({ cae: '76000000000001', numero: 1 }),
      voucherRecord({ cae: '76000000000002', numero: 2 }),
      voucherRecord({ cae: '76000000000022', numero: 2 }),
    ]);

    expect(outcomes.map(({ kind }) => kind)).toEqual(['saved', 'already-saved', 'replaced']);
    await expect(store.findByCae('76000000000001')).resolves.toMatchObject({ numero: 1 });
  });

  // Una transacción: si el segundo falla al escribirse, el primero tampoco queda. El trigger es solo del test (en
  // producción están prohibidos); simula un error de SQLite a mitad de camino.
  it('saveAll es una sola transacción: si uno falla, no queda ninguno', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await store.save(voucherRecord({ cae: '76000000000009', numero: 9 }));
    inspect(vouchersFile(dataDirectory), (database) =>
      database.exec(`CREATE TRIGGER falla_en_test BEFORE INSERT ON comprobantes WHEN NEW.cae = '76000000000002'
        BEGIN SELECT RAISE(ABORT, 'falla del test'); END`),
    );
    // El armado: el trigger hace fallar ese CAE también con save.
    await expect(store.save(voucherRecord({ cae: '76000000000002', numero: 2 }))).rejects.toThrow();

    await expect(
      store.saveAll([
        voucherRecord({ cae: '76000000000001', numero: 1 }),
        voucherRecord({ cae: '76000000000002', numero: 2 }),
      ]),
    ).rejects.toThrow();
    expect(count(dataDirectory, 'SELECT count(*) FROM comprobantes')).toBe(1);
  });

  it('saveAll con uno inválido lanza el error del campo y no guarda ninguno', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = libroStore(dataDirectory);

    await expect(
      store.saveAll([voucherRecord({ cae: '76000000000001', numero: 1 }), voucherRecord({ cae: '76ABC', numero: 2 })]),
    ).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    expect(readdirSync(dataDirectory)).toEqual([]);
  });

  it('recordLastNumber escribe ultimos_numeros, y otra vez actualiza la misma fila', async () => {
    const dataDirectory = temporaryDataDirectory();
    const clock = movableClock();
    const store = libroStore(dataDirectory, clock);

    await store.recordLastNumber(11, 2, 0);
    clock.set(LATER);
    await store.recordLastNumber(11, 2, 42);
    await store.recordLastNumber(6, 2, 7);

    expect(
      rows(
        dataDirectory,
        'SELECT tipo_arca, punto_venta, numero, consultado_el FROM ultimos_numeros ORDER BY tipo_arca',
      ),
    ).toEqual([
      { consultado_el: LATER, numero: 7, punto_venta: 2, tipo_arca: 6 },
      { consultado_el: LATER, numero: 42, punto_venta: 2, tipo_arca: 11 },
    ]);
  });

  it('recordLastNumber con un número negativo o con decimales lanza un error de entrada', async () => {
    const store = libroStore(temporaryDataDirectory());

    await expect(store.recordLastNumber(11, 2, -1)).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
    await expect(store.recordLastNumber(11, 2, 1.5)).rejects.toMatchObject({ code: 'INPUT_VALIDATION_ERROR' });
  });
});

describe('los ítems de un A, B o C, que ARCA no tiene', () => {
  const item = { cantidad: '2.000000', descripcion: 'Remera', enviadoAArca: false, precioUnitario: '100.000000' };

  it('se agregan a uno que ya tenía todo lo de ARCA', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(fromArca());
    await store.save(detailedRecord({ items: [item] }));

    expect(await store.findByCae(CAE)).toMatchObject({ detalleCompleto: true, items: [item] });
  });

  it('no pisan ni se suman a los que ya estaban', async () => {
    const store = libroStore(temporaryDataDirectory());

    await store.save(detailedRecord({ items: [item] }));
    await store.save(detailedRecord({ items: [{ ...item, descripcion: 'Otra' }, item] }));

    expect((await store.findByCae(CAE))?.items).toMatchObject([item]);
    expect((await store.findByCae(CAE))?.items).toHaveLength(1);
  });
});
