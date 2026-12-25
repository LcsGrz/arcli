import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';

import { detailedExportRecord, detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { issuerExtras, savedIssuerOf } from '../../../modules/vouchers/voucher-record-issuer';

import { CUIT, inspect, NOW, openStore, scalar, temporaryDataDirectory, vouchersFile } from './local-data.fixtures';

const CAE = '76123456789012';

/*
 * Lo que solo va en el PDF y ARCA no tiene, guardado con cada comprobante emitido: el emisor de la config de ese
 * momento (en `extras`, con espacio de nombres) y la condición de venta (su columna del esquema v1). Sin migración: las
 * dos ya estaban en la v1, así que una base de la 2.8 se abre igual y la 2.8 abre una de ahora.
 */

const EMISOR = {
  condicionIva: 'responsable-inscripto',
  domicilio: 'Calle 123, Ciudad',
  iibb: '901-123456-7',
  inicioActividades: '20200301',
  razonSocial: 'Empresa de Prueba SA',
} as const;

const emitted = () => detailedRecord({ condicionVenta: 'contado', extras: issuerExtras(EMISOR) });

describe('SqliteVoucherRecordStore: el emisor y la condición de venta del PDF', () => {
  it('se guardan y vuelven al leer, en extras y en la columna condicion_venta', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(emitted());

    const stored = await store.findByCae(emitted().cae);

    expect(stored).toMatchObject({ condicionVenta: 'contado' });
    expect(savedIssuerOf(stored ?? {})).toEqual(EMISOR);
    expect(
      inspect(vouchersFile(dataDirectory), (database) =>
        database
          .prepare(
            `SELECT condicion_venta, json_extract(extras, '$."arcli.emisor".domicilio') AS domicilio FROM comprobantes`,
          )
          .get(),
      ),
    ).toEqual({ condicion_venta: 'contado', domicilio: 'Calle 123, Ciudad' });
  });

  // Solo los tiene ARCLI: lo que llega después (ARCA, o la config de otro día) no pisa lo de ese momento.
  it('completar el mismo comprobante después no los pisa', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save(emitted());
    await store.save(
      detailedRecord({
        condicionVenta: 'cheque',
        extras: issuerExtras({ ...EMISOR, domicilio: 'Otra calle 456, Otra ciudad' }),
        fuente: 'arca',
      }),
    );

    const stored = await store.findByCae(emitted().cae);

    expect(stored).toMatchObject({ condicionVenta: 'contado' });
    expect(savedIssuerOf(stored ?? {})).toEqual(EMISOR);
  });

  // Una base como la deja la 2.8: el esquema de la v1 (el fixture), con el paso 1001 anotado y un comprobante escrito
  // a mano como lo escribía la 2.8, sin condición de venta ni emisor. Se abre, se lee entera y no cambia de versión.
  it('una base de la 2.8 se abre y su comprobante se lee entero, sin emisor ni condición de venta', async () => {
    const dataDirectory = temporaryDataDirectory();
    const file = vouchersFile(dataDirectory);

    mkdirSync(dirname(file), { recursive: true });
    inspect(file, (database) => {
      database.exec(readFileSync(new URL('fixtures/comprobantes-v1.sql', import.meta.url), 'utf8'));
      database.exec(`INSERT INTO metadatos (clave, valor) VALUES ('base', 'comprobantes'), ('emisor_cuit', '${CUIT}'),
          ('entorno', 'testing'), ('creada_el', '${NOW}'), ('creada_por_version', '2.8.1');
        INSERT INTO migraciones (esquema, aplicada_el, version_arcli) VALUES (1000, '${NOW}', '2.8.1'), (1001, '${NOW}', '2.8.1');
        PRAGMA user_version = 1001;
        INSERT INTO comprobantes (cae, servicio, tipo_arca, punto_venta, numero, fecha, total_centavos, descripcion,
          receptor_nombre, fuente, detalle_completo, extras, guardado_el, actualizado_el, version_arcli_guardado,
          version_arcli_actualizado, esquema_guardado, esquema_actualizado)
        VALUES ('76123456789012', 'wsfe', 11, 2, 1, '2026-12-01', 100000, 'Servicios', 'Cliente SA', 'emitido', 0,
          '{"wsfex":{"fechaPago":"2026-12-01"}}', '${NOW}', '${NOW}', '2.8.1', '2.8.1', 1001, 1001);`);
    });

    const stored = await openStore(dataDirectory).findByCae('76123456789012');

    expect(stored).toEqual({
      cae: '76123456789012',
      descripcion: 'Servicios',
      extras: { wsfex: { fechaPago: '2026-12-01' } },
      fecha: '2026-12-01',
      fuente: 'emitido',
      numero: 1,
      puntoVenta: 2,
      receptorNombre: 'Cliente SA',
      savedAt: NOW,
      servicio: 'wsfe',
      tipo: 11,
      totalCentavos: 100_000,
    });
    expect(savedIssuerOf(stored ?? {})).toBeUndefined();
    expect(inspect(file, (database) => scalar(database, 'PRAGMA user_version'))).toBe(1001);
  });
});

/*
 * Corregir lo de ARCLI (`correctArcliData`): el asistente pregunta lo del PDF después del CAE, y lo que quedó impreso
 * gana sobre lo guardado al emitir, aunque ya tuviera valor. Es otro camino que el de completar desde ARCA, que no pisa.
 */
describe('SqliteVoucherRecordStore: corregir lo de ARCLI después del PDF', () => {
  it('pisa lo indicado, vacía lo que viene en null y deja lo demás, con un evento corregido', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await store.save(detailedRecord({ condicionVenta: 'cheque', extras: { wsfex: { fechaPago: '2026-11-30' } } }));

    await expect(
      store.correctArcliData(CAE, {
        condicionVenta: 'transferencia',
        descripcion: null,
        extras: issuerExtras(EMISOR),
        receptorNombre: 'Otro nombre',
      }),
    ).resolves.toEqual({ corrected: true });

    const stored = await store.findByCae(CAE);

    expect(stored).toMatchObject({
      condicionVenta: 'transferencia',
      extras: { wsfex: { fechaPago: '2026-11-30' } },
      receptorDomicilio: 'Calle Falsa 123',
      receptorNombre: 'Otro nombre',
    });
    expect(stored).not.toHaveProperty('descripcion');
    expect(savedIssuerOf(stored ?? {})).toEqual(EMISOR);
    expect(
      inspect(vouchersFile(dataDirectory), (database) =>
        JSON.parse(String(scalar(database, "SELECT datos FROM eventos WHERE tipo = 'corregido'"))),
      ),
    ).toEqual({
      campos: {
        condicion_venta: { anterior: 'cheque', nuevo: 'transferencia' },
        descripcion: { anterior: 'Servicios de noviembre', nuevo: null },
        extras: { anterior: { wsfex: { fechaPago: '2026-11-30' } }, nuevo: expect.any(Object) },
        receptor_nombre: { anterior: 'Cliente de Prueba SA', nuevo: 'Otro nombre' },
      },
    });
  });

  // En la E el nombre y el domicilio los informa ARCA: no son de ARCLI.
  it('en la E no toca el nombre ni el domicilio del receptor', async () => {
    const store = openStore(temporaryDataDirectory());
    const record = detailedExportRecord();

    await store.save(record);

    await expect(
      store.correctArcliData(record.cae, { extras: issuerExtras(EMISOR), receptorNombre: 'Otro' }),
    ).resolves.toEqual({ corrected: true });
    await expect(store.findByCae(record.cae)).resolves.toMatchObject({ receptorNombre: record.receptorNombre });
  });

  it('lo mismo que ya estaba, un CAE que no está o sin base: corrected false y sin escribir', async () => {
    const dataDirectory = temporaryDataDirectory();
    const store = openStore(dataDirectory);

    await expect(store.correctArcliData(CAE, { condicionVenta: 'contado' })).resolves.toEqual({ corrected: false });
    expect(readdirSync(dataDirectory)).toEqual([]);

    await store.save(emitted());
    await expect(
      store.correctArcliData(CAE, { condicionVenta: 'contado', extras: issuerExtras(EMISOR) }),
    ).resolves.toEqual({ corrected: false });
    await expect(store.correctArcliData('76999999999999', { condicionVenta: 'x' })).resolves.toEqual({
      corrected: false,
    });
    expect(
      inspect(vouchersFile(dataDirectory), (database) =>
        scalar(database, "SELECT count(*) FROM eventos WHERE tipo = 'corregido'"),
      ),
    ).toBe(0);
  });

  it('un valor vacío, un CAE inválido o una clave de extras de ARCA es un error de entrada y no cambia nada', async () => {
    const store = openStore(temporaryDataDirectory());

    await store.save({ ...emitted(), extras: { ...emitted().extras, wsfex: { fechaPago: '2026-11-30' } } });

    await expect(store.correctArcliData(CAE, { condicionVenta: '' })).rejects.toThrow();
    // `wsfex.fechaPago` es de ARCA: una corrección no puede reemplazar esa clave.
    await expect(store.correctArcliData(CAE, { extras: { wsfex: {} } })).rejects.toThrow('correction.extras.wsfex');
    await expect(store.correctArcliData('abc', { condicionVenta: 'x' })).rejects.toThrow();
    await expect(store.findByCae(CAE)).resolves.toMatchObject({
      condicionVenta: 'contado',
      extras: { wsfex: { fechaPago: '2026-11-30' } },
    });
  });
});
