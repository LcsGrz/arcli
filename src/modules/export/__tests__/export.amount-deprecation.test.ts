import { describe, expect, it, vi } from 'vitest';

import { exportAnswer } from '../../../testing/arca-answers';
import { fakeExportGateway } from '../../../testing/arca-gateways';
import { EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import { exportAmountDeprecations } from '../export.amount-deprecation';
import { emitExport, previewExport } from '../export.emission';
import type { ExportGateway, ExportPreviewGateway } from '../export.gateway';
import { resolveExportInput } from '../export.input';
import { serializeExportResult } from '../export.serialize';
import type { ExportIssuedVoucher } from '../export.types';

/**
 * `--monto` de la E y `montoTotal` (o la vieja `monto`) de `--cargar` se sacan en la 3.0.0: el total sale de los ítems.
 * Hasta entonces andan igual y avisan qué usar, en la terminal (avisos) y en `deprecado` del `--json`.
 */

const now = new Date('2026-12-20T15:00:00.000Z');
const resolve = (options: Omit<Parameters<typeof resolveExportInput>[0], 'now'>) =>
  resolveExportInput({ now, ...options });

describe('exportAmountDeprecations', () => {
  it('--monto con --descripcion: sugiere un --item con esa descripción y el monto escrito', () => {
    expect(
      exportAmountDeprecations({ file: {}, flags: { descripcion: 'Consultoría', montoTotal: 1500.5 } }, undefined),
    ).toEqual([
      '`--monto` está deprecado y se saca en la 3.0.0: el total sale de los ítems. En lugar de `--monto` y `--descripcion`, usá `--item "Consultoría|1|1500,50"`.',
    ]);
  });

  it('--monto sin descripción, o con una que no entra en el flag: el molde', () => {
    expect(exportAmountDeprecations({ file: {}, flags: { montoTotal: 1500 } }, undefined)).toEqual([
      expect.stringContaining('En lugar de `--monto`, usá `--item "<descripción>|1|1500"`.'),
    ]);
    expect(exportAmountDeprecations({ file: {}, flags: { descripcion: 'A|B', montoTotal: 1500 } }, undefined)).toEqual([
      expect.stringContaining('`--item "<descripción>|1|1500"`'),
    ]);
  });

  it('--monto con ítems: alcanza con sacarlo', () => {
    expect(exportAmountDeprecations({ file: {}, flags: { montoTotal: 1500 } }, 'flag')).toEqual([
      '`--monto` está deprecado y se saca en la 3.0.0: el total sale de los ítems. Con `--item` sacá `--monto`: el total ya es su suma.',
    ]);
    expect(exportAmountDeprecations({ file: {}, flags: { montoTotal: 1500 } }, 'file')).toEqual([
      expect.stringContaining('Con "items" sacá `--monto`'),
    ]);
  });

  it('montoTotal y monto de --cargar: sugieren "items" con ese monto, no otra clave de monto', () => {
    expect(
      exportAmountDeprecations({ file: { descripcion: 'Horas "extra"', montoTotal: 1500.5 }, flags: {} }, undefined),
    ).toEqual([
      'La clave "montoTotal" de `--cargar` está deprecada y se saca en la 3.0.0: el total sale de los ítems. En lugar de "montoTotal" y "descripcion", usá "items": [{ "descripcion": "Horas \\"extra\\"", "cantidad": 1, "precioUnitario": 1500.5 }].',
    ]);
    expect(exportAmountDeprecations({ file: { monto: 10 }, flags: {} }, undefined)).toEqual([
      'La clave "monto" de `--cargar` está deprecada y se saca en la 3.0.0: el total sale de los ítems. En lugar de "monto", usá "items": [{ "descripcion": "<descripción>", "cantidad": 1, "precioUnitario": 10 }].',
    ]);
    expect(exportAmountDeprecations({ file: { montoTotal: 10 }, flags: {} }, 'file')).toEqual([
      expect.stringContaining('Con "items" sacala: el total ya es su suma.'),
    ]);
  });

  it('sin monto escrito, nada', () => {
    expect(exportAmountDeprecations({ file: { descripcion: 'x' }, flags: { descripcion: 'y' } }, 'flag')).toEqual([]);
  });
});

describe('resolveExportInput con el monto deprecado', () => {
  it.each([undefined, EXPORT_CREDIT_NOTE_KIND, EXPORT_DEBIT_NOTE_KIND])(
    '--monto sigue andando (%s) y su aviso va en los avisos y en deprecations',
    (voucherKind) => {
      const plan = resolve({ flags: { descripcion: 'Consultoría', montoTotal: 1500 }, voucherKind });

      expect(plan.input.amount).toBe(1500);
      expect(plan.input.description).toBe('Consultoría');
      expect(plan.input.deprecations).toEqual([expect.stringContaining('`--item "Consultoría|1|1500"`')]);
      expect(plan.warnings).toEqual(plan.input.deprecations);
    },
  );

  it('--item descarta el montoTotal del archivo, pero la clave igual avisa', () => {
    const plan = resolve({
      file: { montoTotal: 20 },
      flags: { items: [{ cantidad: 2, descripcion: 'Horas', precioUnitario: 10 }] },
    });

    expect(plan.input.amount).toBeUndefined();
    expect(plan.input.deprecations).toEqual([expect.stringContaining('"montoTotal"')]);
    expect(plan.input.deprecations?.[0]).toContain('Con `--item` sacala');
  });

  it('con solo ítems no hay nada deprecado', () => {
    const plan = resolve({ flags: { items: [{ cantidad: 1, descripcion: 'Horas', precioUnitario: 10 }] } });

    expect(plan.input).not.toHaveProperty('deprecations');
    expect(plan.warnings).toEqual([]);
  });
});

const runtime = {
  config: arcliConfigSchema.parse({ cuit: '20111111112', puntoVentaPorDefecto: 3 }),
  cuit: 20111111112,
  environment: 'testing' as const,
};

const ISSUED: ExportIssuedVoucher = {
  activities: [],
  arcaType: 19,
  clientAddress: '123 Main St',
  clientCountryCuit: 55000002126,
  clientName: 'ACME LLC',
  currencyCode: 'PES',
  date: '20261220',
  destinationCountry: 212,
  exchangeRate: 1,
  exportType: 2,
  language: 1,
  number: 1,
  pointOfSale: 3,
  result: 'A',
  total: 1500,
};

function approvingGateway(): ExportGateway {
  return fakeExportGateway({
    authorize: vi.fn(async (payload) =>
      exportAnswer({
        FEXAuthorizeResult: {
          FEXErr: { ErrCode: 0, ErrMsg: '' },
          FEXEvents: { EventCode: 0, EventMsg: '' },
          FEXResultAuth: {
            Cae: '75123456789012',
            Cbte_nro: payload.Cbte_nro,
            Cbte_tipo: payload.Cbte_Tipo,
            Cuit: 20111111112,
            Fch_cbte: payload.Fecha_cbte,
            Fch_venc_Cae: '20261230',
            Id: payload.Id,
            Motivos_Obs: '',
            Punto_vta: payload.Punto_vta,
            Reproceso: 'N',
            Resultado: 'A',
          },
        },
      }),
    ),
    getVoucher: vi.fn(async () => ISSUED),
  });
}

function readsOnly({ authorize: _authorize, ...reads }: ExportGateway): ExportPreviewGateway {
  return reads;
}

describe('--json de la E con --monto', () => {
  const plan = resolve({
    flags: {
      codigoMoneda: 'PES',
      descripcion: 'Consultoría',
      emitir: true,
      montoTotal: 1500,
      paisDestino: '212',
      receptorDomicilio: '123 Main St',
      receptorNombre: 'ACME LLC',
    },
  });

  it('la vista previa y lo emitido traen el aviso en avisos y en deprecado; ARCA recibe el mismo total', async () => {
    const gateway = approvingGateway();
    const { preview, resolved, warnings } = await previewExport({
      clock: { now: () => now },
      extraWarnings: plan.warnings,
      gateway: readsOnly(gateway),
      input: plan.input,
      runtime,
    });
    const outcome = await emitExport({
      clock: { now: () => now },
      gateway,
      input: plan.input,
      resolved,
      runtime,
      warnings,
    });
    const [emitted] = 'error' in outcome ? [] : outcome.results;
    const phrase = expect.stringContaining('`--monto` está deprecado');

    for (const json of [serializeExportResult(preview), serializeExportResult(emitted!)]) {
      expect(json.deprecado).toEqual([phrase]);
      expect(json.avisos).toEqual(expect.arrayContaining([phrase]));
    }

    expect(gateway.authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        Imp_total: 1500,
        Items: { Item: [expect.objectContaining({ Pro_ds: 'Consultoría', Pro_qty: 1, Pro_total_item: 1500 })] },
      }),
    );
  });

  it('sin nada deprecado, el --json no trae deprecado', async () => {
    const { preview } = await previewExport({
      clock: { now: () => now },
      gateway: readsOnly(approvingGateway()),
      input: { ...plan.input, deprecations: undefined },
      runtime,
    });

    expect(serializeExportResult(preview)).not.toHaveProperty('deprecado');
  });
});
