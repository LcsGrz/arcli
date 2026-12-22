import { describe, expect, it, vi } from 'vitest';

import { LocalDataError } from '../../local-data/local-data-error';
import { retryOtherSale } from '../pending-other-sale';
import type { RetryOptions, RetryResult } from '../pending-retry.types';
import type { StoredPending } from '../pending-store';

import {
  arca,
  arcaGateways,
  arcaIsDown,
  authorizedNumbers,
  expectIssuedOnce,
  HALF_MATCH,
  hookedQueue,
  NEXT,
  nextDay,
  outcomeOf,
  queue,
  retryOne,
  retryOptions,
  sellElsewhere,
  SERVICES,
  stateOf,
  unconfirmed,
  useRetries,
} from './pending-retry.fixture';

/**
 * Uno en duda que la persona dice que es otra venta: va con un número nuevo, y eso se anota recién al confirmar. Si no se
 * manda sigue en duda, o el próximo reintento sin ids lo emitiría sin que nadie lo nombre.
 */
useRetries();

const DOUBTFUL = 'a-revisar (dudoso)';

/** En su número ARCA tiene otro que coincide a medias, y ya se vio. */
async function doubtful(sale: (typeof SERVICES)[number]): Promise<StoredPending> {
  const pending = await unconfirmed(sale);

  nextDay();
  sellElsewhere(pending.solicitud!, HALF_MATCH);
  expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: dudoso');

  return (await queue().find(pending.id))!;
}

const retry = (pending: StoredPending, changes: Partial<RetryOptions> = {}): Promise<RetryResult> =>
  retryOtherSale(pending, retryOptions(changes));

describe.each(SERVICES)('$name', (sale) => {
  it('sale con el número que sigue', async () => {
    const pending = await doubtful(sale);

    expect(outcomeOf(await retry(pending))).toBe('emitido');
    await expectIssuedOnce(pending, NEXT + 1);
  });

  it('se anota después de confirmar, no antes', async () => {
    const pending = await doubtful(sale);
    const confirm = vi.fn(async () => {
      expect(stateOf(pending)).toEqual([DOUBTFUL, NEXT]);

      return true;
    });

    await retry(pending, { confirm });

    expect(confirm).toHaveBeenCalledOnce();
  });

  it('sin confirmar no se manda y sigue en duda, también en el resultado', async () => {
    const pending = await doubtful(sale);
    const result = await retry(pending, { confirm: async () => false });

    expect(outcomeOf(result)).toBe('sin-emitir: cancelado');
    expect(result.pending).toEqual(pending);
    expect(stateOf(pending)).toEqual([DOUBTFUL, NEXT]);
    expect(authorizedNumbers()).toEqual([]);
  });

  it('si ARCA no contesta antes de confirmar, sigue en duda', async () => {
    const pending = await doubtful(sale);

    arcaIsDown('FECompUltimoAutorizado', 'FEXGetLast_CMP');

    const result = await retry(pending);

    expect(outcomeOf(result)).toBe('sin-emitir: arca-no-contesta');
    expect(result.pending).toEqual(pending);
    expect(stateOf(pending)).toEqual([DOUBTFUL, NEXT]);
    expect(authorizedNumbers()).toEqual([]);
  });

  it('si no se puede anotar no se manda', async () => {
    const pending = await doubtful(sale);
    const store = hookedQueue({
      beforeRecord() {
        throw new LocalDataError('disk-full', 'No hay lugar.');
      },
    });

    expect(outcomeOf(await retry(pending, { store }))).toBe('sin-emitir: base-no-disponible');
    expect(stateOf(pending)).toEqual([DOUBTFUL, NEXT]);
    expect(authorizedNumbers()).toEqual([]);
  });

  it('si otro ARCLI lo descartó mientras se preguntaba, no se manda', async () => {
    const pending = await doubtful(sale);
    const result = await retry(pending, {
      async confirm() {
        await queue().record(pending, { hecho: 'descartado' });

        return true;
      },
    });

    expect(outcomeOf(result)).toBe('sin-emitir: ya-descartado');
    expect(authorizedNumbers()).toEqual([]);
  });

  it('dos ARCLI a la vez no lo emiten dos veces', async () => {
    const pending = await doubtful(sale);
    const results = await Promise.all([retry(pending), retry(pending)]);

    expect(authorizedNumbers()).toHaveLength(1);
    expect(results.filter(({ kind }) => kind === 'emitido')).toHaveLength(1);
  });
});

it('uno que no está en duda no es otra venta', async () => {
  const pending = await unconfirmed(SERVICES[0]);
  const before = arca().requests.length;

  await expect(retry(pending, { gateways: arcaGateways() })).rejects.toThrow('dudoso');
  expect(arca().requests).toHaveLength(before);
});
