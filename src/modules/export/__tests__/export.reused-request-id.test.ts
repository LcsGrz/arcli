import { describe, expect, it } from 'vitest';

import { systemClock } from '../../../services/time/system-clock';
import { exportAnswer } from '../../../testing/arca-answers';
import { EXPORT_VOUCHER_KIND } from '../../catalog/export-kinds';
import { arcliConfigSchema } from '../../config/config.schemas';
import { ExportService } from '../export.service';
import type { ExportVoucherPayload } from '../export.types';

/** Con un `Id` ya usado, ARCA contesta aprobado y con el CAE del comprobante que lo usó (probado en testing). */
const SENT = { Cbte_nro: 15, Cbte_Tipo: 19, Id: 155, Punto_vta: 3 } as ExportVoucherPayload;
const OWN = {
  Cae: '75123456789012',
  Cbte_nro: 15,
  Cbte_tipo: 19,
  Fch_venc_Cae: '20261127',
  Id: 155,
  Punto_vta: 3,
  Reproceso: 'N',
  Resultado: 'A',
};

const emit = (authorization: unknown) =>
  new ExportService({ clock: systemClock }).execute({
    gateway: {
      authorize: () =>
        exportAnswer({
          FEXAuthorizeResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResultAuth: authorization },
        }),
    },
    resolved: { display: { unitNames: {} }, payload: SENT, voucherKind: EXPORT_VOUCHER_KIND, warnings: [] },
    runtime: { config: arcliConfigSchema.parse({}), cuit: 20111111112, environment: 'testing' },
  });

describe('ARCA contesta con otro comprobante', () => {
  it.each([
    ['otro tipo', { Cbte_tipo: 21 }, 'tipo 21, punto de venta 3, número 15'],
    ['otro punto de venta', { Punto_vta: 4 }, 'tipo 19, punto de venta 4, número 15'],
    ['otro número', { Cbte_nro: 72 }, 'tipo 19, punto de venta 3, número 72'],
    ['otro número, como texto y sin lo demás', { Cbte_nro: '72', Cbte_tipo: undefined, Punto_vta: 0 }, 'número 72'],
  ])('%s: no se sabe si se emitió', async (_name, changes, other) => {
    await expect(emit({ ...OWN, Reproceso: 'S', ...changes })).rejects.toMatchObject({
      code: 'EMISSION_UNCERTAIN',
      details: { causa: `ARCA contestó con otro comprobante (${other})`, idSolicitud: 155, numero: 15 },
    });
  });

  it('en una lista: igual', async () => {
    await expect(emit([{ ...OWN, Punto_vta: 4 }])).rejects.toMatchObject({ code: 'EMISSION_UNCERTAIN' });
  });

  it('el mismo número, pero ya autorizado antes: tampoco se sabe', async () => {
    await expect(emit({ ...OWN, Reproceso: 'S' })).rejects.toMatchObject({
      code: 'EMISSION_UNCERTAIN',
      details: { causa: 'ARCA contestó con un comprobante que ya había autorizado con ese ID de solicitud' },
    });
  });

  it('no sugiere repetir con ese Id: ARCA contestaría siempre lo mismo', async () => {
    await expect(emit({ ...OWN, Punto_vta: 4 })).rejects.toMatchObject({
      suggestion: expect.stringContaining(
        'reintentá con el mismo número y sin `--id-solicitud` (`--numero 15 --pv 3 --testing`)',
      ) as string,
    });
  });
});

describe('ARCA contesta con el que se mandó', () => {
  it.each([
    ['con todos los datos', {}],
    ['con los números como texto', { Cbte_nro: '15', Cbte_tipo: '19', Punto_vta: '3' }],
    ['sin decir cuál es', { Cbte_nro: undefined, Cbte_tipo: undefined, Punto_vta: undefined, Reproceso: undefined }],
    ['con ceros', { Cbte_nro: 0, Cbte_tipo: 0, Punto_vta: 0 }],
  ])('%s: sale con su CAE', async (_name, changes) => {
    expect((await emit({ ...OWN, ...changes })).response).toMatchObject({ cae: OWN.Cae, status: 'aprobado' });
  });

  it('un rechazo marcado como repetido sigue siendo un rechazo', async () => {
    expect((await emit({ ...OWN, Cae: '', Reproceso: 'S', Resultado: 'R' })).response.status).toBe('rechazado');
  });
});
