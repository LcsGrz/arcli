import { describe, expect, it } from 'vitest';

import { LAST_NUMBER } from '../../../testing/arca-ledger';
import { confirmedExportResponse } from '../../export/export.response';
import type { ExportVoucherPayload } from '../../export/export.types';
import { recordFromExportEmission } from '../../vouchers/voucher-record.mapping';
import type { NewPending, StoredPending } from '../pending-store';

import {
  advance,
  arca,
  arcaGateways,
  arcaIsDown,
  authorizedNumbers,
  DAY,
  emitFirst,
  expectIssuedOnce,
  ledger,
  NEXT,
  nextDay,
  OTHER_SALE,
  outcomeOf,
  queue,
  retry,
  retryOne,
  rowOf,
  rows,
  saleOf,
  savedVoucher,
  sellElsewhere,
  stateOf,
  unconfirmed,
  unsent,
  useRetries,
  vouchers,
} from './pending-retry.fixture';

/**
 * Lo propio de la E al mandarla: el `Id` de la solicitud, que es del emisor y no del punto de venta, y los textos que
 * ARCA cambia.
 */
useRetries();

const fe = saleOf('fe');
const FOREIGN_CAE = '76000000000072';
const requestOf = ({ solicitud }: StoredPending) => solicitud as ExportVoucherPayload;

/** Otro programa emitió una E con ese `Id`, en el punto de venta 4: no ocupa el número de la nuestra. */
const useRequestId = (id: number) =>
  ledger().keep(
    'wsfex',
    { number: 72, pointOfSale: 4, type: 19 },
    { Cae: FOREIGN_CAE, Cbte_nro: 72, Cbte_tipo: 19, Fecha_cbte: '20261117', Id: id, Imp_total: 9, Punto_vta: 4 },
  );

/** Pasa cuando llega a ARCA la próxima E, antes de que la procese. */
function beforeNext(happen: (body: string) => void): void {
  const next = arca().count('FEXAuthorize') + 1;

  arca().respond((operation, call, body) => {
    if (operation === 'FEXAuthorize' && call === next) {
      happen(body);
    }

    return undefined;
  });
}

/** Sin confirmar, mandada con esos cambios en la solicitud. */
async function sentAs(sale: typeof fe, changes: Partial<ExportVoucherPayload>): Promise<StoredPending> {
  const { atajo, contexto, entrada, puntoVenta, servicio, solicitud, tipo } = await unconfirmed(sale);
  const created = await queue().create({
    atajo,
    contexto,
    entrada,
    origen: 'emision',
    puntoVenta,
    servicio,
    solicitud: { ...(solicitud as ExportVoucherPayload), ...changes },
    tipo,
  } as NewPending);

  await queue().record(created, { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' });

  return created;
}

/** Lo que no puede pasar: que quede como propio el CAE de otra. */
async function expectNotTaken(cae = FOREIGN_CAE): Promise<void> {
  expect(rows().map((row) => row.cae)).not.toContain(cae);
  expect(await savedVoucher(cae)).toBeUndefined();
}

describe('la primera emisión, con el Id que justo usó otra E', () => {
  const NEXT_ID = 1001;

  it('de otro punto de venta: queda sin confirmar, no se guarda el CAE de la otra, y se reintenta con otro Id', async () => {
    beforeNext(() => useRequestId(NEXT_ID));
    await emitFirst(fe);

    const [row] = rows();

    expect(row).toMatchObject({ estado: 'sin-confirmar', id_solicitud: NEXT_ID, numero: NEXT });
    expect(row?.error_texto).toContain('ARCA contestó con otro comprobante (tipo 19, punto de venta 4, número 72)');
    await expectNotTaken();
    nextDay();

    const pending = row as unknown as StoredPending;

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    await expectIssuedOnce(pending);
    expect(rowOf(pending.id)).toMatchObject({ id_solicitud: NEXT_ID + 1 });
  });

  it('y además el mismo número: se consulta y no se toma por propia', async () => {
    const { solicitud } = await unconfirmed(fe, {}, NEXT);

    beforeNext(() => sellElsewhere(solicitud!, OTHER_SALE, FOREIGN_CAE));
    await emitFirst(fe);

    expect(rows()[1]).toMatchObject({ estado: 'sin-enviar', numero: null });
    await expectNotTaken();
  });
});

describe('al reintentar una E sin confirmar', () => {
  it.each([
    ['antes de reintentarla', false],
    ['mientras se confirma', true],
  ])('otra usó su Id %s: va con su número y otro Id', async (_when, isWhileConfirming) => {
    const pending = await unconfirmed(fe);
    const { Id } = requestOf(pending);

    nextDay();

    if (!isWhileConfirming) {
      useRequestId(Id);
    }

    const result = await retryOne(pending, {
      confirm: async () => {
        if (isWhileConfirming) {
          useRequestId(Id);
        }

        return true;
      },
    });

    expect(outcomeOf(result)).toBe('emitido');
    await expectIssuedOnce(pending);
    await expectNotTaken();
    expect(rowOf(pending.id)).toMatchObject({ id_solicitud: Id + 1, solicitud: { ...requestOf(pending), Id: Id + 1 } });
  });

  it('el último de ARCA es menor que el suyo: va con el mismo Id', async () => {
    const pending = await sentAs(fe, { Id: 1005 });

    nextDay();

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    expect(ledger().received).toMatchObject([{ number: NEXT, requestId: 1005 }]);
  });

  it('otra lo usa justo al mandarla: sigue sin confirmar, y el próximo reintento la emite', async () => {
    const pending = await unconfirmed(fe);

    nextDay();
    beforeNext(() => useRequestId(requestOf(pending).Id));

    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: sin-confirmar');
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(authorizedNumbers()).toEqual([]);
    await expectNotTaken();

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    await expectIssuedOnce(pending);
  });

  it('sale con su CAE aunque no se pueda leer el número de la respuesta', async () => {
    const pending = await unconfirmed(fe);
    const { exportation, ...others } = arcaGateways();
    const unreadable = Object.assign(Object.create(exportation) as typeof exportation, {
      authorize: async (request: ExportVoucherPayload) => {
        const { cae, caeExpiration, result } = await exportation.authorize(request);

        return {
          cae,
          caeExpiration,
          errors: undefined,
          events: undefined,
          observations: undefined,
          raw: null,
          result,
          get voucherNumber(): number {
            throw new Error('ilegible');
          },
        };
      },
    });

    nextDay();

    const result = await retryOne(pending, { gateways: { ...others, exportation: unreadable } });

    expect(result).toMatchObject({ cae: ledger().authorizations[0]?.cae, kind: 'emitido' });
  });

  it('si ARCA no dice el último Id, no se manda', async () => {
    const pending = await unconfirmed(fe);

    nextDay();

    const result = await retryOne(pending, {
      confirm: async () => {
        arcaIsDown('FEXGetLast_ID');

        return true;
      },
    });

    expect(outcomeOf(result)).toBe('sin-emitir: arca-no-contesta');
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(ledger().received).toEqual([]);
  });

  it('se mandó con otro Id y aparece la primera solicitud, con el nombre cambiado: la decide la persona', async () => {
    const pending = await unconfirmed(fe);
    const { Id } = requestOf(pending);

    nextDay();
    // Otra E usó uno posterior: el de la primera sigue sin usar.
    useRequestId(Id + 5);
    arcaIsDown('FEXAuthorize');
    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: sin-confirmar');
    expect(rowOf(pending.id)).toMatchObject({ id_solicitud: Id + 6 });

    arca().respond(() => undefined);
    sellElsewhere(pending.solicitud!, { Cliente: 'ACME L.L.C. (USA)' }, '76000000000099');

    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: dudoso');
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
    expect(authorizedNumbers()).toEqual([]);
  });

  it('lo mismo, si aparece justo al mandarla con el otro Id', async () => {
    const pending = await unconfirmed(fe);
    const { Id } = requestOf(pending);

    nextDay();
    useRequestId(Id + 5);
    beforeNext(() => sellElsewhere(pending.solicitud!, { Cliente: 'ACME L.L.C. (USA)' }, '76000000000099'));

    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: dudoso');
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
  });
});

describe('una nota cuyo cliente sale del asociado, con letras que ARCA cambia', () => {
  const nce = saleOf('nce');
  const note = {
    ...nce,
    entrada: { ...nce.entrada, receptorDomicilio: undefined, receptorNombre: undefined },
  } as typeof nce;
  const NEW_DATE = '2026-11-29';

  /** La factura que ajusta, emitida desde esta computadora: ARCA devuelve `¿ód¿`. */
  async function associate(): Promise<void> {
    const associated = await unconfirmed(fe, {}, 12);
    const payload = { ...requestOf(associated), Cliente: 'Łódź SA', Id: 12 };

    await vouchers().save(
      recordFromExportEmission(
        {
          display: { associatedVoucher: undefined, countryName: 'ESTADOS UNIDOS', unitNames: {} },
          dryRun: false,
          payload,
          response: confirmedExportResponse('74000000000012', '20261127'),
        },
        { clienteId: undefined, emisor: undefined },
      )!,
    );
    sellElsewhere(payload, { Cliente: '¿ód¿ SA', Imp_total: 5_000_000 }, '74000000000012');
  }

  /** Sin confirmar, como la mandó el comando, que sí lee lo guardado. */
  const sentNote = () => sentAs(note, { Cliente: 'Łódź SA' });

  it.each([
    ['sin enviar', () => unsent(note)],
    ['sin confirmar', sentNote],
  ])('%s y con otra fecha: va con el nombre guardado', async (_name, start) => {
    await associate();
    await expectRetried(await start());
  });

  async function expectRetried(pending: StoredPending): Promise<void> {
    advance(12 * DAY);

    const { results } = await retry([pending], { chooseDate: async () => NEW_DATE });

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(rowOf(pending.id)).toMatchObject({ solicitud: { Cliente: 'Łódź SA', Fecha_cbte: '20261129' } });
    expect(authorizedNumbers()).toEqual([LAST_NUMBER + 1]);
  }

  it('sin confirmar y sin la factura guardada: no se manda, y no dice que la emite otro ARCLI', async () => {
    await associate();

    const created = await sentNote();

    advance(12 * DAY);

    const result = await retryOne(created, { chooseDate: async () => NEW_DATE, records: undefined });

    expect(outcomeOf(result)).toBe('sin-emitir: distinto-del-enviado');
    expect(stateOf(created)).toEqual(['sin-confirmar', NEXT]);
    expect(ledger().received).toEqual([]);
  });
});
