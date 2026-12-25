import { describe, expect, it, vi } from 'vitest';

import type { RetryOptions } from '../pending-retry.types';

import {
  advance,
  authorizedNumbers,
  DAY,
  expectIssuedOnce,
  ledger,
  NEXT,
  nextDay,
  outcomeOf,
  retry,
  retryOne,
  rowOf,
  saleOf,
  sellElsewhere,
  SERVICES,
  SOLD_ON,
  STARTS,
  TODAY,
  unconfirmed,
  unsent,
  useRetries,
} from './pending-retry.fixture';

/** Qué fechas se ofrecen al reintentar y qué cambia con una nueva. Lo demás de las fechas, en pending-retry.test.ts. */
useRetries();

/** El 29/11: la fecha del 17/11 ya no la acepta ARCA. */
const LATE = 12 * DAY;
const NEW_DATE = '2026-11-29';
const chooser = (fecha: string | undefined = NEW_DATE) =>
  vi.fn<NonNullable<RetryOptions['chooseDate']>>().mockResolvedValue(fecha);

describe.each(STARTS)('$name: el vencimiento de pago con otra fecha', ({ start }) => {
  const PAYMENTS = [
    { field: 'FchVtoPago', key: 'vencimientoPago', sale: saleOf('fc') },
    { field: 'Fecha_pago', key: 'fechaPago', sale: saleOf('fe') },
  ] as const;

  it.each(PAYMENTS)('$sale.name: si queda antes, pasa a la fecha nueva y se muestra', async ({ field, key, sale }) => {
    const pending = await start(sale, { [key]: '20/11/2026' });

    advance(LATE);

    const { confirmed, results } = await retry([pending], { chooseDate: chooser() });

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(confirmed).toEqual([[expect.objectContaining({ fecha: NEW_DATE, vencimiento: NEW_DATE })]]);
    expect(rowOf(pending.id).solicitud).toMatchObject({ [field]: '20261129' });
  });

  it.each(PAYMENTS)('$sale.name: si no, no se toca ni se muestra', async ({ field, key, sale }) => {
    const pending = await start(sale, { [key]: '10/12/2026' });

    advance(LATE);

    const { confirmed, results } = await retry([pending], { chooseDate: chooser() });

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(confirmed[0]?.[0]).toMatchObject({ fecha: NEW_DATE });
    expect(confirmed[0]?.[0]).not.toHaveProperty('vencimiento');
    expect(rowOf(pending.id).solicitud).toMatchObject({ [field]: '20261210' });
  });
});

it('una FCE sin enviar no va con un vencimiento anterior a hoy, aunque conserve su fecha', async () => {
  const pending = await unsent(saleOf('fcea'));

  nextDay();

  const { confirmed, results } = await retry([pending]);

  expect(results.map(outcomeOf)).toEqual(['emitido']);
  expect(confirmed).toEqual([[expect.objectContaining({ fecha: SOLD_ON, vencimiento: TODAY })]]);
  expect(rowOf(pending.id).solicitud).toMatchObject({ CbteFch: '20261117', FchVtoPago: '20261118' });
});

describe.each(['fcea', 'fceb', 'fcec'])('%s sin confirmar, reintentada otro día', (name) => {
  it('con el vencimiento ya pasado: pasa a hoy, se muestra, y conserva el número y la fecha', async () => {
    const pending = await unconfirmed(saleOf(name));

    nextDay();

    const { confirmed, results } = await retry([pending]);

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(confirmed).toEqual([[expect.objectContaining({ fecha: SOLD_ON, vencimiento: TODAY })]]);
    expect(rowOf(pending.id).solicitud).toEqual({ ...pending.solicitud, FchVtoPago: '20261118' });
    await expectIssuedOnce(pending);
  });

  it('con un vencimiento que sirve: va tal cual', async () => {
    const pending = await unconfirmed(saleOf(name), { vencimientoPago: '20/11/2026' });

    nextDay();

    const { confirmed } = await retry([pending]);

    expect(confirmed[0]?.[0]).not.toHaveProperty('vencimiento');
    expect(rowOf(pending.id).solicitud).toEqual(pending.solicitud);
    await expectIssuedOnce(pending);
  });
});

it('uno sin enviar que cambia de fecha conserva el período de servicio, aunque no estuviera escrito', async () => {
  const pending = await unsent(saleOf('fc'));

  advance(LATE);
  await retryOne(pending, { chooseDate: chooser() });

  expect(rowOf(pending.id).solicitud).toMatchObject({
    CbteFch: '20261129',
    FchServDesde: '20261117',
    FchServHasta: '20261117',
  });
});

it.each(SERVICES)('$name: uno sin enviar sin fecha escrita va con la que se guardó, no con la de hoy', async (sale) => {
  const pending = await unsent(sale, { fechaComprobante: undefined });

  expect(pending.entrada).not.toHaveProperty('fechaComprobante');
  nextDay();

  const { confirmed } = await retry([pending]);

  expect(confirmed).toEqual([[expect.objectContaining({ fecha: SOLD_ON })]]);
  expect(ledger().authorizations).toMatchObject([{ date: '20261117' }]);
});

describe('la fecha mínima cuenta los que se mandan antes', () => {
  /** El que tiene número, del 18/11, va antes que el del 17/11. */
  const prepare = async (sale: (typeof SERVICES)[number]) => {
    const second = await unsent(sale);

    nextDay();

    return [await unconfirmed(sale, { fechaComprobante: '18/11/2026', montoTotal: 2000 }), second] as const;
  };

  it.each(SERVICES)('$name: uno anterior no se manda', async (sale) => {
    const [first, second] = await prepare(sale);
    const { results } = await retry([first, second]);

    expect(results.map(outcomeOf)).toEqual(['emitido', 'sin-emitir: fecha']);
    expect(results[1]).toMatchObject({ accepted: { from: TODAY } });
    await expectIssuedOnce(first);
  });

  it.each(SERVICES)('$name: se pregunta solo por ese, desde la fecha del otro', async (sale) => {
    const [first, second] = await prepare(sale);
    const chooseDate = chooser(TODAY);
    const { results } = await retry([first, second], { chooseDate });

    expect(chooseDate.mock.calls).toMatchObject([[{ accepted: { from: TODAY }, pendings: [{ id: second.id }] }]]);
    expect(results.map(outcomeOf)).toEqual(['emitido', 'emitido']);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
  });

  it('uno que servía queda antes que la fecha elegida para otro: no se manda, y ARCA no rechaza nada', async () => {
    const first = await unconfirmed(saleOf('fc'));

    advance(LATE - DAY);

    const second = await unsent(saleOf('fc'), { fechaComprobante: '25/11/2026' });

    const { results } = await retry([first, second], { chooseDate: chooser('2026-11-28') });

    expect(results.map(outcomeOf)).toEqual(['emitido', 'sin-emitir: fecha']);
    expect(results[1]).toMatchObject({ accepted: { from: '2026-11-28' } });
    expect(ledger().received).toHaveLength(1);
  });
});

describe('servicios y productos en la misma pregunta', () => {
  const prepare = async () => {
    const services = await unconfirmed(saleOf('fc'));
    const products = await unsent(saleOf('fc'), { concepto: 'productos', montoTotal: 2000 });

    return [services, products];
  };

  it('se ofrecen solo las fechas que sirven para todos', async () => {
    const pendings = await prepare();
    const chooseDate = chooser();

    advance(LATE);

    const { results } = await retry(pendings, { chooseDate });

    expect(chooseDate).toHaveBeenCalledTimes(1);
    expect(chooseDate.mock.calls[0]?.[0]).toMatchObject({ accepted: { from: '2026-11-24', to: '2026-11-30' } });
    expect(results.map(outcomeOf)).toEqual(['emitido', 'emitido']);
  });

  it('si ninguna sirve para todos no se pregunta, y cada uno dice las suyas', async () => {
    const pendings = await prepare();
    const other = await unconfirmed(saleOf('fc'));
    const chooseDate = chooser();

    advance(LATE);
    // El último, de otro programa, es de diciembre: uno de productos no puede ir con fecha de otro mes.
    sellElsewhere(other.solicitud!, { CbteFch: '20261202', ImpTotal: 99_999 });

    const { results } = await retry(pendings, { chooseDate });

    expect(chooseDate).not.toHaveBeenCalled();
    expect(results).toMatchObject([
      { accepted: { from: '2026-12-02', to: '2026-12-09' }, reason: 'fecha' },
      { accepted: undefined, reason: 'fecha' },
    ]);
    expect(ledger().received).toEqual([]);
  });
});
