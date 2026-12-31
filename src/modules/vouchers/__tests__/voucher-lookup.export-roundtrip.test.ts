import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ArcaExportGateway } from '../../../services/arca/arca-export.gateway';
import { openSqliteVoucherRecordStore } from '../../../services/data';
import { voucherWithoutCountryCuit } from '../../../testing/export-without-country-cuit';
import { findSavedByCae } from '../../../testing/voucher-record-stores';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { serializeExportVoucherDetail } from '../../export/export.history.presenter';
import type { ExportIssuedVoucher } from '../../export/export.types';
import { lookupVoucher } from '../voucher-lookup';
import { resolveQueryableVoucher, type VoucherSource } from '../voucher-query';
import { recordFromExportEmission, recordFromExportIssuedVoucher } from '../voucher-record.mapping';
import type { VoucherRecord } from '../voucher-record-store';

import { exportResult } from './voucher-record.fixtures';

/*
 * "Dice lo mismo" con datos con la forma real: la respuesta cruda de FEXGetCMP (como la deja el SDK, con una sola fila
 * sin array) pasa por services/arca y por los mapeos, y lo que ARCLI guardó antes (desde ARCA por la 2.7, o al emitir)
 * se compara con eso. Si algún dato no coincidiera, la E nunca volvería a quedar completa y cada consulta iría a ARCA.
 * Armado con la E 4-51 de homologación (bienes, FOB, permiso 26001EC01000123A a 212, un ítem, DOL).
 */

const CUIT = '20111111112';
const FE = resolveQueryableVoucher('fe');
const NUMBER = 51;

/** Lo que devuelve FEXGetCMP de la E 4-51: el permiso, el ítem y la actividad llegan sin array, como uno solo. */
const GOODS_ROW = {
  Actividades: { Actividad: { Id: 620100 } },
  Cae: '76501234567890',
  CanMisMonExt: 'N',
  Cbte_nro: NUMBER,
  Cbte_tipo: 19,
  Cliente: 'ACME LLC',
  Cmps_asoc: null,
  Cuit_pais_cliente: 55000002126,
  Domicilio_cliente: '123 Main St, Miami, FL',
  Dst_cmp: 212,
  Fch_venc_Cae: '20261219',
  Fecha_cbte: '20261209',
  Fecha_cbte_cae: '20261209',
  Fecha_pago: '',
  Forma_pago: 'Transferencia Internacional',
  Id: 77,
  Id_impositivo: '12-3456789',
  Idioma_cbte: 1,
  Imp_total: 100,
  Incoterms: 'FOB',
  Incoterms_Ds: 'Free on Board',
  Items: {
    Item: {
      Pro_bonificacion: 0,
      Pro_codigo: '001',
      Pro_ds: 'Mercadería de prueba',
      Pro_precio_uni: 100,
      Pro_qty: 1,
      Pro_total_item: 100,
      Pro_umed: 7,
    },
  },
  Moneda_Id: 'DOL',
  Moneda_ctz: 1450.25,
  Motivos_Obs: '',
  Obs: '',
  Obs_comerciales: '',
  Opcionales: null,
  Permiso_existente: 'S',
  Permisos: { Permiso: { Dst_merc: 212, Id_permiso: '26001EC01000123A' } },
  Punto_vta: 4,
  Resultado: 'A',
  Tipo_expo: 1,
};

/** Una de servicios: sin incoterm (ARCA devuelve `Incoterms_Ds` en "0"), sin permisos y con fecha de pago. */
const SERVICES_ROW = {
  ...GOODS_ROW,
  Cae: '76501234567891',
  CanMisMonExt: 'S',
  Cbte_nro: NUMBER + 1,
  Fecha_pago: '20261231',
  Imp_total: 1500,
  Incoterms: '',
  Incoterms_Ds: '0',
  Items: {
    Item: {
      Pro_bonificacion: 0,
      Pro_codigo: '002',
      Pro_ds: 'Servicios de consultoría',
      Pro_precio_uni: 750,
      Pro_qty: 2,
      Pro_total_item: 1500,
      Pro_umed: 7,
    },
  },
  Permiso_existente: '',
  Permisos: null,
  Tipo_expo: 2,
};

const ROWS: Readonly<Record<number, Record<string, unknown>>> = { [NUMBER]: GOODS_ROW, [NUMBER + 1]: SERVICES_ROW };

let dataDirectory: string;

afterEach(() => {
  rmSync(dataDirectory, { force: true, recursive: true });
});

const records = () =>
  openSqliteVoucherRecordStore({
    clock: { now: () => new Date('2026-12-09T15:00:00.000Z') },
    cuit: CUIT,
    dataDirectory,
    environment: 'produccion',
    version: '9.9.9-test',
  });

const vouchersDatabase = () => new DatabaseSync(join(dataDirectory, 'datos', CUIT, 'produccion', 'comprobantes.db'));

function sql(statements: string): void {
  const database = vouchersDatabase();

  try {
    database.exec(statements);
  } finally {
    database.close();
  }
}

function detailComplete(cae: string): unknown {
  const database = vouchersDatabase();

  try {
    return database.prepare('SELECT detalle_completo FROM comprobantes WHERE cae = :cae').get({ cae })
      ?.detalle_completo;
  } finally {
    database.close();
  }
}

/** El gateway de verdad, con el SDK falso que contesta la fila cruda de cada número. */
function gateway(): { readonly gateway: ArcaExportGateway; readonly getCmp: ReturnType<typeof vi.fn> } {
  const getCmp = vi.fn(async ({ Cmp }: { Cmp: { Cbte_nro: number } }) => ({
    FEXGetCMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResultGet: ROWS[Cmp.Cbte_nro] },
  }));
  const service = { getCmp };

  return {
    gateway: new ArcaExportGateway(
      { wsfexService: service } as unknown as ConstructorParameters<typeof ArcaExportGateway>[0],
      async () => ({
        Cuit: 20111111112,
        Sign: 'firma',
        Token: 'token',
      }),
    ),
    getCmp,
  };
}

async function lookup(number: number) {
  const arca = gateway();
  const queryArca = <T>(run: (source: VoucherSource) => Promise<T>): Promise<T> =>
    run({ ...FE, gateway: arca.gateway } as VoucherSource);
  const result = await lookupVoucher(
    FE,
    { environment: 'produccion', number, pointOfSale: 4 },
    { arcaOnly: false, queryArca, records: records() },
  );

  return { askedArca: arca.getCmp.mock.calls.length > 0, result };
}

/** Lo que guardaba la 2.7 al consultar: lo mismo que ahora, sin los permisos. */
async function savedBy27(number: number): Promise<VoucherRecord> {
  const voucher = await gateway().gateway.getVoucher({ arcaType: 19, number, pointOfSale: 4 });
  const record = voucher && recordFromExportIssuedVoucher(voucher, { puntoVenta: 4, tipo: 19 });

  if (!record) {
    throw new Error('El mapeo no dio un registro.');
  }

  return { ...record, permisos: undefined };
}

describe('una E guardada desde ARCA por la 2.7, con la respuesta real de FEXGetCMP', () => {
  it('la de bienes: después de migrar va a ARCA una vez, queda completa con su permiso y contesta desde la base', async () => {
    dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-e-real-'));

    const goods = await savedBy27(NUMBER);

    await records().save(goods);
    sql('DELETE FROM migraciones WHERE esquema > 1000; PRAGMA user_version = 1000');

    const first = await lookup(NUMBER);

    expect(first.askedArca).toBe(true);
    expect(first.result.voucher).toMatchObject({ permits: [{ destination: 212, permit: '26001EC01000123A' }] });
    expect(detailComplete(goods.cae)).toBe(1);

    const again = await lookup(NUMBER);

    expect(again.askedArca).toBe(false);
    expect(again.result.voucher).toMatchObject({ permits: [{ destination: 212, permit: '26001EC01000123A' }] });
  });

  it('la de servicios no se toca: sigue contestando desde la base, sin permisos', async () => {
    dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-e-real-'));

    await records().save(await savedBy27(NUMBER + 1));
    sql('DELETE FROM migraciones WHERE esquema > 1000; PRAGMA user_version = 1000');

    const { askedArca, result } = await lookup(NUMBER + 1);

    expect(askedArca).toBe(false);
    expect(result.voucher).toMatchObject({ permits: [] });
  });
});

describe('una E emitida con ARCLI, contra lo que devuelve FEXGetCMP', () => {
  /** La solicitud de la E 4-51 (`FEXAuthorize`), como la arma ARCLI. */
  const emitted = () =>
    recordFromExportEmission(
      exportResult(
        {
          Actividades: { Actividad: [{ Id: 620100 }] },
          CanMisMonExt: 'N',
          Cbte_nro: NUMBER,
          Cbte_Tipo: 19,
          Cliente: 'ACME LLC',
          Cuit_pais_cliente: 55000002126,
          Domicilio_cliente: '123 Main St, Miami, FL',
          Dst_cmp: 212,
          Fecha_cbte: '20261209',
          Forma_pago: 'Transferencia Internacional',
          Id: 77,
          Id_impositivo: '12-3456789',
          Idioma_cbte: 1,
          Imp_total: 100,
          Incoterms: 'FOB',
          Incoterms_Ds: 'Free on Board',
          Items: {
            Item: [
              {
                Pro_bonificacion: 0,
                Pro_codigo: '001',
                Pro_ds: 'Mercadería de prueba',
                Pro_precio_uni: 100,
                Pro_qty: 1,
                Pro_total_item: 100,
                Pro_umed: 7,
              },
            ],
          },
          Moneda_ctz: 1450.25,
          Moneda_Id: 'DOL',
          Obs: '',
          Obs_comerciales: '',
          Permiso_existente: 'S',
          Permisos: { Permiso: [{ Dst_merc: 212, Id_permiso: '26001EC01000123A' }] },
          Punto_vta: 4,
          Tipo_expo: 1,
        },
        { response: { ...exportResult().response, cae: '76501234567890', caeVencimiento: '20261219' } },
      ),
    );

  // Con la tabla de permisos perdida y repuesta, la E queda sin el detalle completo: la consulta a ARCA la completa
  // solo si su exportación y su ítem dicen lo mismo que lo emitido.
  it('con los permisos repuestos, la consulta los recupera y la E vuelve a quedar completa', async () => {
    dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-e-emitida-'));

    const record = emitted();

    if (!record) {
      throw new Error('El mapeo no dio un registro.');
    }

    await records().save(record);
    sql('DROP TABLE permisos');
    // Guardar otro repone la tabla vacía y deja la E sin el detalle completo.
    await records().save(await savedBy27(NUMBER + 1));
    expect(detailComplete(record.cae)).toBe(0);

    const first = await lookup(NUMBER);

    expect(first.askedArca).toBe(true);
    expect(detailComplete(record.cae)).toBe(1);
    await expect(findSavedByCae(records(), record.cae)).resolves.toMatchObject({
      exportacion: { idSolicitud: 77, permisoExistente: 'S' },
      permisos: [{ destino: 212, permiso: '26001EC01000123A' }],
    });
    expect((await lookup(NUMBER)).askedArca).toBe(false);
  });
});

describe('una E que ARCA devuelve con el CUIT de país en 0', () => {
  it('no se guarda con un 0', async () => {
    const record = recordFromExportIssuedVoucher(await voucherWithoutCountryCuit(), { puntoVenta: 4, tipo: 19 });

    expect(record).toMatchObject({ receptorIdImpositivo: '12-3456789' });
    expect(record?.receptorCuitPais).toBeUndefined();
  });

  // Hasta la 2.10 se guardaba el 0 tal cual.
  it('guardada con un 0 por una versión anterior, se lee sin CUIT: la consulta, el --json y la ficha del cliente', async () => {
    dataDirectory = mkdtempSync(join(tmpdir(), 'arcli-e-sin-cuit-'));

    const record = recordFromExportIssuedVoucher(await voucherWithoutCountryCuit(), { puntoVenta: 4, tipo: 19 });

    if (!record) {
      throw new Error('El mapeo no dio un registro.');
    }

    await records().save({ ...record, receptorCuitPais: '0' });

    const { askedArca, result } = await lookup(1);
    const voucher = result.voucher as ExportIssuedVoucher;

    expect(askedArca).toBe(false);
    expect(voucher.clientCountryCuit).toBeUndefined();
    expect(
      serializeExportVoucherDetail({
        environment: 'produccion',
        pointOfSale: 4,
        voucher,
        voucherKind: EXPORT_VOUCHER_KIND,
      }),
    ).toMatchObject({ cuitPaisCliente: null, idImpositivo: '12-3456789' });

    const [receiver] = await records().listReceivers();

    expect(receiver?.ultimo).toMatchObject({ receptorIdImpositivo: '12-3456789' });
    expect(receiver?.ultimo).not.toHaveProperty('receptorCuitPais');
  });
});
