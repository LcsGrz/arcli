import { describe, expect, it, vi } from 'vitest';

import { readTag } from '../../../testing/arca-soap';
import { LocalDataError } from '../../local-data/local-data-error';
import { createPendingRecorder, PendingNotTakenError } from '../pending-recorder';
import type { NewPending, StoredPending } from '../pending-store';
import { MAX_RETRY_SENDS } from '../pending-times';

import {
  arca,
  arcaIsDown,
  authorizedNumbers,
  EMISSIONS,
  expectIssuedOnce,
  expire,
  ledger,
  LOOKS,
  NEXT,
  nextDay,
  OTHER_SALE,
  outcomeOf,
  queue,
  retry,
  retryOne,
  rowOf,
  saleOf,
  savedVoucher,
  sellElsewhere,
  SERVICES,
  stateOf,
  TODAY,
  unconfirmed,
  unsent,
  useRetries,
} from './pending-retry.fixture';

/** Cuándo el número de uno frena a los demás, cuándo se deja de pedir otro y qué se hace si la cola falla en el medio. */
useRetries();

describe.each(SERVICES)('$name: uno que queda sin confirmar', (sale) => {
  const prepare = async () => {
    const doubtful = await unconfirmed(sale);
    const next = await unsent(sale, { montoTotal: 2000 });
    const elsewhere = await unsent(sale, { puntoVenta: 4 });

    nextDay();

    return [doubtful, next, elsewhere] as const;
  };

  it('al mandarlo: los que siguen de su tipo y punto de venta no se mandan', async () => {
    const pendings = await prepare();

    arca().respond((operation, _call, body) =>
      operation === EMISSIONS[sale.servicio] && /<(?:\w+:)?(?:PtoVta|Punto_vta)>3</.test(body)
        ? { corta: () => undefined }
        : undefined,
    );

    const { results } = await retry(pendings);

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: sin-confirmar', 'sin-emitir: otro-sin-confirmar', 'emitido']);
    expect(stateOf(pendings[1])).toEqual(['sin-enviar', null]);
    expect(ledger().authorizations).toHaveLength(1);
  });

  it('porque no se lo pudo consultar: tampoco, ni se confirman', async () => {
    const pendings = await prepare();

    arca().respond((operation, _call, body) =>
      operation === LOOKS[sale.servicio] && new RegExp(`<(?:\\w+:)?(?:CbteNro|Cbte_nro)>${NEXT}<`).test(body)
        ? { corta: () => undefined }
        : undefined,
    );

    const { confirmed, results } = await retry(pendings);

    expect(results.map(outcomeOf)).toEqual([
      'sin-emitir: arca-no-contesta',
      'sin-emitir: otro-sin-confirmar',
      'emitido',
    ]);
    expect(confirmed.map((items) => items.map(({ pending }) => pending.id))).toEqual([[pendings[2].id]]);
  });

  it('un rechazo no los frena', async () => {
    const [rejected, next] = await prepare();
    const first = arca().count(EMISSIONS[sale.servicio]) + 1;

    arca().respond((operation, call) =>
      operation === EMISSIONS[sale.servicio] && call === first ? { rechaza: 10_015 } : undefined,
    );

    const { results } = await retry([rejected, next]);

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: rechazado', 'emitido']);
  });
});

describe.each(SERVICES)('$name: otro programa sigue tomando los números', (sale) => {
  /** Toma cada número justo antes de que ARCA procese el nuestro, hasta `times` veces. */
  const takeNumbers = ({ solicitud }: StoredPending, times: number) => {
    let taken = 0;

    arca().respond((operation, _call, body) => {
      if (operation !== EMISSIONS[sale.servicio] || taken >= times) {
        return undefined;
      }

      taken += 1;

      const number = Number(readTag(body, 'CbteTipo' in solicitud! ? 'CbteDesde' : 'Cbte_nro'));
      const request =
        'CbteTipo' in solicitud! ? { ...solicitud, CbteDesde: number } : { ...solicitud!, Cbte_nro: number };

      sellElsewhere(request, OTHER_SALE, `7600000000000${taken}`);

      return undefined;
    });
  };

  it('a las cuatro veces queda sin enviar, con su motivo', async () => {
    const pending = await unconfirmed(sale);

    nextDay();
    takeNumbers(pending, Infinity);

    const result = await retryOne(pending);

    expect(MAX_RETRY_SENDS).toBe(4);
    expect(outcomeOf(result)).toBe('sin-emitir: numero-tomado');
    expect(ledger().received.map(({ number }) => number)).toEqual([NEXT, NEXT + 1, NEXT + 2, NEXT + 3]);
    expect(result.pending.hallazgo).toMatchObject({ numero: NEXT + 3 });
    expect(stateOf(pending)).toEqual(['sin-enviar', null]);
    expect(authorizedNumbers()).toEqual([]);
  });

  it('si la cuarta sale, queda emitido', async () => {
    const pending = await unconfirmed(sale);

    nextDay();
    takeNumbers(pending, 3);

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    await expectIssuedOnce(pending, NEXT + 3);
  });
});

describe.each(SERVICES)('$name: otro programa tomó el número justo antes', (sale) => {
  /** Lo toma cuando llega el nuestro, con esos cambios; `then`, después de tomarlo. */
  const takeOnce = ({ solicitud }: StoredPending, changes: object, then: () => void = () => undefined) => {
    const first = arca().count(EMISSIONS[sale.servicio]) + 1;

    arca().respond((operation, call) => {
      if (operation === EMISSIONS[sale.servicio] && call === first) {
        sellElsewhere(solicitud!, { ...OTHER_SALE, ...changes });
        then();
      }

      return undefined;
    });
  };

  it('con una fecha posterior: no se manda con la suya, y dice desde cuál', async () => {
    const pending = await unconfirmed(sale);

    nextDay();
    takeOnce(pending, { CbteFch: '20261118', Fecha_cbte: '20261118' });

    expect(await retryOne(pending)).toMatchObject({ accepted: { from: TODAY }, kind: 'sin-emitir', reason: 'fecha' });
    expect(stateOf(pending)).toEqual(['sin-enviar', null]);
    expect(ledger().received).toHaveLength(1);
  });

  it('y se cortó con Ctrl+C: no se manda otra ni se le consulta nada más a ARCA', async () => {
    const pending = await unconfirmed(sale);
    const lastNumbers = () => arca().count('FECompUltimoAutorizado') + arca().count('FEXGetLast_CMP');
    let asked = 0;
    let isStopped = false;

    nextDay();
    takeOnce(pending, {}, () => {
      asked = lastNumbers();
      isStopped = true;
    });

    expect(outcomeOf(await retryOne(pending, { shouldStop: () => isStopped }))).toBe('sin-emitir: cancelado');
    expect(lastNumbers()).toBe(asked);
    expect(ledger().received).toHaveLength(1);
  });
});

describe.each(SERVICES)('$name: la cola falla en el medio', (sale) => {
  it('sin poder leer cómo quedó, no se manda de nuevo y se dice que no se sabe', async () => {
    const pending = await unsent(sale);
    const first = arca().count(EMISSIONS[sale.servicio]) + 1;
    const store = {
      ...queue(),
      find: () => Promise.reject(new LocalDataError('locked', 'base falsa: locked')),
    };

    nextDay();
    arca().respond((operation, call) =>
      operation === EMISSIONS[sale.servicio] && call === first ? { rechaza: 10_015 } : undefined,
    );

    expect(outcomeOf(await retryOne(pending, { store }))).toBe('sin-emitir: sin-confirmar');
    expect(ledger().received).toHaveLength(1);
  });

  it('uno emitido que no se pudo cerrar sale con su CAE, y el próximo reintento lo cierra', async () => {
    const pending = await unconfirmed(sale);
    const real = queue();
    const store: typeof real = {
      ...real,
      record: (ref, event) =>
        event.hecho === 'emitido'
          ? Promise.reject(new LocalDataError('locked', 'base falsa: locked'))
          : real.record(ref, event),
    };

    nextDay();

    const result = await retryOne(pending, { store });

    expect(outcomeOf(result)).toBe('emitido');
    expect(result).toMatchObject({ voucher: { result: { pendingRecord: { closing: 'locked' } } } });
    expire();
    expect(outcomeOf(await retryOne(pending))).toBe('ya-emitido');
    await expectIssuedOnce(pending);
  });
});

it.each(SERVICES)('$name: el comprobante guardado conserva su cliente y su lote', async (sale) => {
  const { atajo, contexto, entrada, puntoVenta, servicio, solicitud, tipo } = await unconfirmed(sale);
  const store = queue();
  const created = await store.create({
    atajo,
    contexto: { ...contexto, clienteId: 'cliente-1' },
    entrada,
    lote: { id: 'lote-1', orden: 2 },
    origen: 'emision',
    puntoVenta,
    servicio,
    solicitud,
    tipo,
  } as NewPending);

  await store.record(created, { error: { texto: 'socket hang up' }, hecho: 'sin-respuesta' });
  nextDay();
  await retryOne(created);

  expect(await savedVoucher(rowOf(created.id).cae!)).toMatchObject({
    clienteId: 'cliente-1',
    ...(sale.servicio === 'wsfe' ? { loteId: 'lote-1' } : {}),
  });
});

describe('tomar uno de la cola antes de mandarlo', () => {
  const dead = async () => {
    const { atajo, entrada, puntoVenta, servicio, solicitud, tipo } = await unconfirmed(saleOf('fc'));
    const created = await queue().create({
      atajo,
      entrada,
      origen: 'emision',
      puntoVenta,
      servicio,
      solicitud,
      tipo,
    } as NewPending);

    return { created, sent: { ...created, origen: 'emision' } as NewPending };
  };

  it('si no se puede, tira, y el corte no lo descarta: el proceso que lo mandó pudo haber muerto esperando', async () => {
    const { created, sent } = await dead();
    const sending = createPendingRecorder(queue(), { clock: { now: () => new Date() } }).track(created);

    // Sigue `enviando` y nadie vio su número libre: no se puede tomar.
    await expect(sending.save(() => sent)).rejects.toThrow(PendingNotTakenError);
    await sending.cut();

    expect(rowOf(created.id)).toMatchObject({ estado: 'enviando', intento: 1, numero: NEXT });
  });

  it('si la cola falla, tira con esa falla', async () => {
    const { created, sent } = await dead();
    const cause = new LocalDataError('disk-full', 'base falsa: disk-full');
    const store = { ...queue(), take: vi.fn().mockRejectedValue(cause) };
    const sending = createPendingRecorder(store, { clock: { now: () => new Date() } }).track(created);

    await expect(sending.save(() => sent)).rejects.toMatchObject({ cause, name: 'PendingNotTakenError' });
  });
});

it('ARCA no da el número nuevo de uno sin enviar: no se manda y sigue como estaba', async () => {
  const pendings = [await unsent(saleOf('fc')), await unsent(saleOf('fe'))];

  nextDay();

  const { results } = await retry(pendings, {
    confirm: async () => {
      arcaIsDown('FECompUltimoAutorizado', 'FEXGetLast_CMP');

      return true;
    },
  });

  expect(results.map(outcomeOf)).toEqual(['sin-emitir: arca-no-contesta', 'sin-emitir: arca-no-contesta']);
  expect(pendings.map(stateOf)).toEqual([
    ['sin-enviar', null],
    ['sin-enviar', null],
  ]);
  expect(ledger().received).toEqual([]);
});
