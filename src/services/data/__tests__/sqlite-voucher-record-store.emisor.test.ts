import { describe, expect, it } from 'vitest';

import { detailedRecord } from '../../../modules/vouchers/__tests__/voucher-record.fixtures';
import { issuerExtras, savedIssuerOf } from '../../../modules/vouchers/voucher-record-issuer';

import { inspect, openStore, temporaryDataDirectory, vouchersFile } from './local-data.fixtures';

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

  // Como los guardaba la 2.8: sin emisor ni condición de venta. Se leen igual y quien rehace el PDF sigue con la config.
  it('uno guardado sin ellos se lee como antes, sin emisor ni condición de venta', async () => {
    const store = openStore(temporaryDataDirectory());
    const before = detailedRecord();

    await store.save(before);

    const stored = await store.findByCae(before.cae);

    expect(stored).toMatchObject({ descripcion: 'Servicios de noviembre', totalCentavos: 1_245_000 });
    expect(stored).not.toHaveProperty('condicionVenta');
    expect(savedIssuerOf(stored ?? {})).toBeUndefined();
  });
});
