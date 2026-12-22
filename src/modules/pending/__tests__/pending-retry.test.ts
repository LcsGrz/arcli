import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';

import { readTag } from '../../../testing/arca-soap';
import { pendingDatabaseFile } from '../../../testing/pending-database';
import { LocalDataError } from '../../local-data/local-data-error';
import type { RetryOptions } from '../pending-retry';
import type { PendingEvent, StoredPending } from '../pending-store';
import { MAX_SENDING_DELAY_MS } from '../pending-times';

import {
  advance,
  arca,
  arcaIsDown,
  authorizedNumbers,
  DAY,
  deliver,
  EMISSIONS,
  expectIssuedOnce,
  expire,
  HALF_MATCH,
  hookedQueue,
  ledger,
  location,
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
  SOLD_ON,
  STARTS,
  stateOf,
  TODAY,
  unconfirmed,
  unsent,
  useRetries,
  vouchers,
} from './pending-retry.fixture';

/**
 * El motor del reintento, por servicio (WSFE y WSFEX). Lo que no puede pasar es que una venta quede con dos CAE, o que se
 * dé por emitida una que no lo está: cada test mira lo que ARCA autorizó. Las familias, en pending-retry.families.test.ts;
 * los procesos que mueren y los que corren a la vez, en pending-retry.crash.test.ts.
 */
useRetries();

const noConfirm = () => vi.fn<RetryOptions['confirm']>().mockResolvedValue(true);
/** El número que muestra una fila de uno en cada punto de partida, si no se mandó. */
const UNTOUCHED = { 'sin confirmar': ['sin-confirmar', NEXT], 'sin enviar': ['sin-enviar', null] } as const;

describe.each(SERVICES)('$name: antes de mandar uno sin confirmar se consulta su número', (sale) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('ARCA no contesta: sigue sin confirmar y no se manda', async () => {
    const pending = await unconfirmed(sale);
    const confirm = noConfirm();

    nextDay();
    arcaIsDown(LOOKS[sale.servicio]);

    expect(outcomeOf(await retryOne(pending, { confirm }))).toBe('sin-emitir: arca-no-contesta');
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(ledger().received).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('es el nuestro: guarda el comprobante, después lo cierra y no manda nada', async () => {
    const pending = await unconfirmed(sale);
    const confirm = noConfirm();
    const steps: string[] = [];
    const store = hookedQueue({ beforeRecord: ({ hecho }) => void steps.push(hecho) });
    const local = vouchers();
    const records = {
      ...local,
      save: (...args: Parameters<typeof local.save>) => {
        steps.push('comprobante');

        return local.save(...args);
      },
    };

    await deliver(pending);
    nextDay();

    const result = await retryOne(pending, { confirm, records, store });

    expect(outcomeOf(result)).toBe('ya-emitido');
    expect(result).toMatchObject({ voucher: { result: { dryRun: false }, servicio: sale.servicio } });
    expect(steps).toEqual(['comprobante', 'emitido']);
    expect(ledger().received, 'solo la primera').toHaveLength(1);
    expect(confirm).not.toHaveBeenCalled();
    await expectIssuedOnce(pending);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('coincide a medias: queda a revisar y no se manda', async () => {
    const pending = await unconfirmed(sale);
    const confirm = noConfirm();

    sellElsewhere(pending.solicitud!, HALF_MATCH);
    nextDay();

    expect(outcomeOf(await retryOne(pending, { confirm }))).toBe('sin-emitir: dudoso');
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
    expect(ledger().received).toEqual([]);
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe.each(SERVICES)('$name: ARCA lo rechaza al reintentar', (sale) => {
  const emission = EMISSIONS[sale.servicio];
  /** Lo que contesta a la primera emisión que llegue; `meanwhile` pasa justo antes de que la procese. */
  const rejectFirst = (rechaza: number | undefined, meanwhile: () => Promise<void> | void = () => undefined) =>
    arca().respond((operation, call) => {
      if (operation !== emission || call !== first) {
        return undefined;
      }

      return { demora: Promise.resolve(meanwhile()), ...(rechaza === undefined ? {} : { rechaza }) };
    });
  let first = 0;

  const prepared = async (start = unconfirmed) => {
    const pending = await start(sale);

    nextDay();
    first = arca().count(emission) + 1;

    return pending;
  };

  // `undefined` es el código de ARCA: 10016 o 1535.
  const CODES = [undefined, 10_015] as const;

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(CODES)('la vieja llegó justo antes (código %s): se reconoce y queda una sola', async (code) => {
    const pending = await prepared();

    rejectFirst(code, () => deliver(pending));

    const result = await retryOne(pending);

    await expectIssuedOnce(pending);
    expect(outcomeOf(result)).toBe('ya-emitido');
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(CODES)('otro programa tomó el número (código %s): avisa cuál y sigue con uno nuevo', async (code) => {
    const pending = await prepared();

    rejectFirst(code, () => sellElsewhere(pending.solicitud!, OTHER_SALE));

    const result = await retryOne(pending);

    expect(outcomeOf(result)).toBe('emitido');
    expect(result.pending.hallazgo).toMatchObject({ cae: '76000000000001', numero: NEXT });
    await expectIssuedOnce(pending, NEXT + 1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('lo que hay en su número coincide a medias: queda a revisar y no se manda otra', async () => {
    const pending = await prepared();

    rejectFirst(undefined, () => sellElsewhere(pending.solicitud!, HALF_MATCH));

    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: dudoso');
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
    expect(ledger().received).toHaveLength(1);
    expect(authorizedNumbers()).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(STARTS)('$name y el número libre: queda a revisar, con el motivo de ARCA', async ({ start }) => {
    const pending = await prepared(start);

    rejectFirst(10_015);

    const result = await retryOne(pending);

    expect(outcomeOf(result)).toBe('sin-emitir: rechazado');
    expect(result.pending.error).toMatchObject({ codigo: '10015' });
    expect(stateOf(pending)).toEqual(['a-revisar (rechazado)', NEXT]);
    expect(ledger().received).toHaveLength(1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(STARTS)(
    '$name y no se puede consultar: no se da por rechazado, sigue sin confirmar',
    async ({ start }) => {
      const pending = await prepared(start);

      arca().respond((operation, call) => {
        if (operation === emission && call === first) {
          return { rechaza: 10_015 };
        }

        return operation === LOOKS[sale.servicio] && arca().count(emission) >= first
          ? { corta: () => undefined }
          : undefined;
      });

      expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: sin-confirmar');
      expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
      expect(ledger().received).toHaveLength(1);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno rechazado que se reintenta sale con su mismo número', async () => {
    const pending = await prepared();

    rejectFirst(10_015);
    await retryOne(pending);
    arca().respond(() => undefined);

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    await expectIssuedOnce(pending);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('si ARCA contesta con el CAE que ya tenía, no hay dos', async () => {
    const pending = await prepared();

    ledger().repeatCae();
    rejectFirst(undefined, () => deliver(pending));

    expect((await retryOne(pending)).kind).toMatch(/emitido$/);
    await expectIssuedOnce(pending);
  });
});

describe.each(SERVICES)('$name: ARCA no contesta al reintentar', (sale) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(STARTS)('$name y la autorizó: se confirma al consultar y queda emitida', async ({ start }) => {
    const pending = await start(sale);

    nextDay();
    arca().respond((operation) =>
      operation === EMISSIONS[sale.servicio] ? { corta: (voucher) => voucher } : undefined,
    );

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    await expectIssuedOnce(pending);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(STARTS)(
    '$name y no le llegó: queda sin confirmar, y el próximo reintento usa el mismo número',
    async (from) => {
      const pending = await from.start(sale);

      nextDay();
      arcaIsDown(EMISSIONS[sale.servicio]);

      expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: sin-confirmar');
      expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);

      arca().respond(() => undefined);
      expire();

      expect(outcomeOf(await retryOne(pending))).toBe('emitido');
      await expectIssuedOnce(pending);
    },
  );
});

describe.each(STARTS)('$name: si no se puede tomar en la cola, no se manda', ({ name, start }) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name, con la base tomada por otro', async (sale) => {
    const pending = await start(sale);

    nextDay();

    let holder: DatabaseSync | undefined;

    try {
      const result = await retryOne(pending, {
        confirm: async () => {
          holder = new DatabaseSync(pendingDatabaseFile(location()));
          holder.exec('BEGIN EXCLUSIVE');

          return true;
        },
      });

      expect(result).toMatchObject({ failure: 'locked', kind: 'sin-emitir', reason: 'base-no-disponible' });
    } finally {
      holder?.close();
    }

    expect(ledger().received).toEqual([]);
    expect(stateOf(pending)).toEqual(UNTOUCHED[name]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name, con el disco lleno', async (sale) => {
    const pending = await start(sale);
    const store = hookedQueue({
      beforeTake: () => {
        throw new LocalDataError('disk-full', 'base falsa: disk-full');
      },
    });

    nextDay();

    expect(await retryOne(pending, { store })).toMatchObject({
      failure: 'disk-full',
      kind: 'sin-emitir',
      reason: 'base-no-disponible',
    });
    expect(ledger().received).toEqual([]);
    expect(stateOf(pending)).toEqual(UNTOUCHED[name]);
  });
});

describe.each(STARTS)('$name: cortado entre tomarlo y mandarlo', ({ name, start }) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name, con la computadora suspendida: no se manda y vuelve a como estaba', async (sale) => {
    const pending = await start(sale);
    const store = hookedQueue({ afterTake: () => void advance(MAX_SENDING_DELAY_MS + 1) });

    nextDay();

    expect(outcomeOf(await retryOne(pending, { store }))).toBe('sin-emitir: cancelado');
    expect(stateOf(pending)).toEqual(UNTOUCHED[name]);
    expect(ledger().received).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name, con Ctrl+C: no se manda y vuelve a como estaba', async (sale) => {
    const pending = await start(sale);
    let isStopped = false;
    const store = hookedQueue({ afterTake: () => void (isStopped = true) });

    nextDay();

    expect(outcomeOf(await retryOne(pending, { shouldStop: () => isStopped, store }))).toBe('sin-emitir: cancelado');
    expect(stateOf(pending)).toEqual(UNTOUCHED[name]);
    expect(ledger().received).toEqual([]);
  });
});

describe('Ctrl+C', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: si se deja de esperar a ARCA, queda sin confirmar con su número', async (sale) => {
    const pending = await unconfirmed(sale);
    let looks = 0;
    let abandon: () => void = () => undefined;
    const abandoned = new Promise<void>((resolve) => {
      abandon = resolve;
    });

    nextDay();
    arca().respond((operation) => {
      if (operation !== EMISSIONS[sale.servicio]) {
        return undefined;
      }

      looks = arca().count(LOOKS[sale.servicio]);
      abandon();

      return 'cuelga';
    });

    expect(outcomeOf(await retryOne(pending, { abandoned }))).toBe('sin-emitir: sin-confirmar');
    expect(stateOf(pending)).toEqual(['sin-confirmar', NEXT]);
    expect(arca().count(LOOKS[sale.servicio]), 'no se consulta de nuevo').toBe(looks);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('después de uno, los que faltan no se mandan', async () => {
    const first = await unconfirmed(saleOf('fc'));
    const second = await unconfirmed(saleOf('fb'));
    let isStopped = false;

    nextDay();
    arca().respond((operation) => {
      isStopped ||= operation === EMISSIONS.wsfe;

      return undefined;
    });

    const { results } = await retry([first, second], { shouldStop: () => isStopped });

    expect(results.map(outcomeOf).toSorted()).toEqual(['emitido', 'sin-emitir: cancelado']);
    expect(ledger().authorizations).toHaveLength(1);
  });
});

describe('la confirmación', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(STARTS)('$name: sin confirmar no se manda nada, y todo queda como estaba', async ({ name, start }) => {
    const pendings = [await start(saleOf('fc')), await start(saleOf('fe'))];

    nextDay();

    const { confirmed, results } = await retry(pendings, { confirm: async () => false });

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: cancelado', 'sin-emitir: cancelado']);
    expect(confirmed).toHaveLength(1);
    expect(ledger().received).toEqual([]);
    expect(pendings.map(stateOf)).toEqual([UNTOUCHED[name], UNTOUCHED[name]]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('se pide una sola vez, solo por los que se van a mandar, y antes de mandar el primero', async () => {
    const issued = await unconfirmed(saleOf('fb'));
    const free = await unconfirmed(saleOf('fc'));
    const fresh = await unsent(saleOf('fe'));

    await deliver(issued);
    nextDay();

    let receivedAtConfirm = -1;
    const { confirmed } = await retry([issued, free, fresh], {
      confirm: async () => {
        receivedAtConfirm = ledger().received.length;

        return true;
      },
    });

    expect(receivedAtConfirm, 'solo la que ya estaba').toBe(1);
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]?.map(({ fecha, pending }) => [pending.id, fecha]).toSorted()).toEqual(
      [
        [free.id, SOLD_ON],
        [fresh.id, SOLD_ON],
      ].toSorted(),
    );
    expect(ledger().authorizations).toHaveLength(3);
  });
});

describe('la fecha', () => {
  /** Las que acepta ARCA 12 días después, el 29/11: 10 días para servicios; en la E, 5 y hasta fin de mes. */
  const LATE = 12 * DAY;
  const ACCEPTED = {
    wsfe: { from: '2026-11-19', to: '2026-12-09' },
    wsfex: { from: '2026-11-24', to: '2026-11-30' },
  } as const;
  const NEW_DATE = '2026-11-29';

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: fuera de la ventana de ARCA, no se manda y dice cuáles acepta', async (sale) => {
    const pendings = [await unconfirmed(sale), await unsent(sale)];

    advance(LATE);

    const { confirmed, results } = await retry(pendings);
    const expected = { accepted: ACCEPTED[sale.servicio], kind: 'sin-emitir', reason: 'fecha' };

    expect(results).toMatchObject([expected, expected]);
    expect(confirmed).toEqual([]);
    expect(ledger().received).toEqual([]);
    expect(pendings.map(stateOf)).toEqual([UNTOUCHED['sin confirmar'], UNTOUCHED['sin enviar']]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: anterior a la del último autorizado, no se manda', async (sale) => {
    const pending = await unsent(sale);
    const later = await unconfirmed(sale);

    // El último es de hoy, de otro programa.
    sellElsewhere(later.solicitud!, { ...OTHER_SALE, CbteFch: '20261118', Fecha_cbte: '20261118' });
    nextDay();

    expect(await retryOne(pending)).toMatchObject({ accepted: { from: TODAY }, kind: 'sin-emitir', reason: 'fecha' });
    expect(stateOf(pending)).toEqual(UNTOUCHED['sin enviar']);
    expect(ledger().received).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: la misma del último autorizado sirve', async (sale) => {
    const pending = await unsent(sale);
    const later = await unconfirmed(sale);

    sellElsewhere(later.solicitud!, { ...OTHER_SALE, CbteFch: '20261117', Fecha_cbte: '20261117' });
    nextDay();

    expect(outcomeOf(await retryOne(pending))).toBe('emitido');
    await expectIssuedOnce(pending, NEXT + 1);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('a los 6 días, uno de servicios sale y uno de productos no', async () => {
    const services = await unconfirmed(saleOf('fc'));
    const products = await unconfirmed(saleOf('fb'), { concepto: 'productos' });

    advance(6 * DAY);

    const { results } = await retry([services, products]);

    expect(results.map(outcomeOf)).toEqual(['emitido', 'sin-emitir: fecha']);
    await expectIssuedOnce(services);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('se pregunta una vez por tipo y punto de venta, con todos los suyos', async () => {
    const invoices = [await unconfirmed(saleOf('fc')), await unsent(saleOf('fc'))];
    const exported = await unconfirmed(saleOf('fe'));
    const chooseDate = vi.fn<NonNullable<RetryOptions['chooseDate']>>().mockResolvedValue(NEW_DATE);

    advance(LATE);

    const { results } = await retry([...invoices, exported], { chooseDate });
    const asked = chooseDate.mock.calls.map(([{ accepted, pendings }]) => ({
      accepted,
      ids: pendings.map(({ id }) => id).toSorted(),
    }));

    expect(asked).toHaveLength(2);
    expect(asked).toContainEqual({ accepted: ACCEPTED.wsfe, ids: invoices.map(({ id }) => id).toSorted() });
    expect(asked).toContainEqual({ accepted: ACCEPTED.wsfex, ids: [exported.id] });
    expect(results.map(outcomeOf)).toEqual(['emitido', 'emitido', 'emitido']);
    expect(ledger().authorizations.every(({ date }) => date === '20261129')).toBe(true);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con otra fecha, uno sin confirmar conserva su número y el período de servicio', async () => {
    const pending = await unconfirmed(saleOf('fc'));

    advance(LATE);

    const { confirmed, results } = await retry([pending], { chooseDate: async () => NEW_DATE });

    expect(results.map(outcomeOf)).toEqual(['emitido']);
    expect(confirmed[0]).toMatchObject([{ fecha: NEW_DATE, pending: { id: pending.id } }]);
    expect(rowOf(pending.id).solicitud).toMatchObject({
      CbteDesde: NEXT,
      CbteFch: '20261129',
      FchServDesde: '20261117',
      FchServHasta: '20261117',
    });
    await expectIssuedOnce(pending);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('con otra fecha, una E sin confirmar conserva su número y su Id', async () => {
    const pending = await unconfirmed(saleOf('fe'));

    advance(LATE);

    expect(outcomeOf(await retryOne(pending, { chooseDate: async () => NEW_DATE }))).toBe('emitido');
    expect(rowOf(pending.id)).toMatchObject({
      id_solicitud: pending.idSolicitud,
      solicitud: { Cbte_nro: NEXT, Fecha_cbte: '20261129' },
    });
    await expectIssuedOnce(pending);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)(
    '$name: con otra fecha, si la vieja llega igual, no hay dos: queda a revisar',
    async (sale) => {
      const pending = await unconfirmed(sale);

      advance(LATE);

      const result = await retryOne(pending, {
        chooseDate: async () => NEW_DATE,
        confirm: async () => {
          // La recibió ARCA antes de que se venciera la fecha: la autoriza con la que tenía.
          await deliver(pending);

          return true;
        },
      });

      expect(authorizedNumbers()).toEqual([NEXT]);
      expect(outcomeOf(result)).toBe('sin-emitir: dudoso');
      expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: si la elegida tampoco sirve, no se manda', async (sale) => {
    const pending = await unconfirmed(sale);

    advance(LATE);

    expect(outcomeOf(await retryOne(pending, { chooseDate: async () => '2026-11-18' }))).toBe('sin-emitir: fecha');
    expect(ledger().received).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)('$name: uno que ya estaba emitido se cierra sin preguntar la fecha', async (sale) => {
    const pending = await unconfirmed(sale);
    const chooseDate = vi.fn<NonNullable<RetryOptions['chooseDate']>>().mockResolvedValue(NEW_DATE);

    await deliver(pending);
    advance(LATE);

    expect(outcomeOf(await retryOne(pending, { chooseDate }))).toBe('ya-emitido');
    expect(chooseDate).not.toHaveBeenCalled();
    await expectIssuedOnce(pending);
  });
});

describe('el orden', () => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails.each(SERVICES)(
    '$name: primero el que tiene número y después por fecha, sin ningún rechazo',
    async (sale) => {
      const last = await unsent(sale, { fechaComprobante: '18/11/2026', montoTotal: 3000 });
      const second = await unsent(sale, { fechaComprobante: '17/11/2026', montoTotal: 2000 });
      const first = await unconfirmed(sale);

      nextDay();

      const { results } = await retry([last, second, first]);

      expect(results.map(outcomeOf)).toEqual(['emitido', 'emitido', 'emitido']);
      // Los resultados, en el orden en que se pidieron.
      expect(results.map(({ pending }) => pending.id)).toEqual([last.id, second.id, first.id]);
      expect([first, second, last].map(({ id }) => rowOf(id).numero)).toEqual([NEXT, NEXT + 1, NEXT + 2]);
      expect(ledger().received).toHaveLength(3);
    },
  );

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que falla no frena a los de otro tipo ni a los de otro punto de venta', async () => {
    const failing = await unconfirmed(saleOf('fc'));
    const others = [
      await unconfirmed(saleOf('fb')),
      await unconfirmed(saleOf('fc'), { puntoVenta: 4 }),
      await unsent(saleOf('fe')),
    ];

    nextDay();
    arca().respond((operation, _call, body) =>
      operation === EMISSIONS.wsfe && readTag(body, 'CbteTipo') === '11' && readTag(body, 'PtoVta') === '3'
        ? { corta: () => undefined }
        : undefined,
    );

    const { results } = await retry([failing, ...others]);

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: sin-confirmar', 'emitido', 'emitido', 'emitido']);
    expect(ledger().authorizations).toHaveLength(3);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que ya no pasa los controles tampoco: vuelve con el error y sin mandarse', async () => {
    const good = await unsent(saleOf('fc'));
    // El CUIT no tiene bien el dígito verificador.
    const bad = await queue().create({
      atajo: 'fb',
      entrada: {
        concepto: 'servicios',
        fechaComprobante: '17/11/2026',
        ivaReceptor: 'sujeto-exento',
        montoTotal: 1000,
        numeroDocumento: 20_111_111_113,
        puntoVenta: 3,
        tipoDocumento: 'cuit',
      },
      fecha: SOLD_ON,
      origen: 'cola',
      puntoVenta: 3,
      servicio: 'wsfe',
      tipo: 6,
    });

    nextDay();

    const { results } = await retry([bad, good]);

    expect(results.map(outcomeOf)).toEqual(['sin-emitir: entrada-invalida', 'emitido']);
    expect(results[0]).toMatchObject({ cause: { code: 'INPUT_VALIDATION_ERROR' } });
    expect(stateOf(bad)).toEqual(['sin-enviar', null]);
    await expectIssuedOnce(good);
  });
});

describe.each(SERVICES)('$name: dos pendientes con el mismo número', (sale) => {
  // Tests primero: pasa a it() al implementarlo.
  it.fails('dos ventas distintas: cada una sale una vez, con su número', async () => {
    const pendings = [await unconfirmed(sale), await unconfirmed(sale, { montoTotal: 2000 })];

    nextDay();

    const { results } = await retry(pendings);
    const saved = pendings.map(({ id }) => rowOf(id));

    expect(results.map(outcomeOf)).toEqual(['emitido', 'emitido']);
    expect(authorizedNumbers()).toEqual([NEXT, NEXT + 1]);
    expect(new Set(saved.map(({ cae }) => cae)).size).toBe(2);
    expect(await Promise.all(saved.map(({ cae }) => savedVoucher(cae!)))).toMatchObject(
      saved.map(({ cae, numero }) => ({ cae, numero })),
    );
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('dos iguales: sale una, y la otra la decide la persona', async () => {
    const pendings = [await unconfirmed(sale), await unconfirmed(sale)];

    nextDay();

    const { results } = await retry(pendings);

    expect(results.map(outcomeOf).toSorted()).toEqual(['emitido', 'sin-emitir: dudoso']);
    expect(pendings.map((pending) => stateOf(pending)[0]).toSorted()).toEqual(['a-revisar (dudoso)', 'emitido']);
    expect(authorizedNumbers()).toEqual([NEXT]);
  });
});

describe('los que no se mandan', () => {
  const HALF = { hallazgo: { cae: '76000000000001', diferencias: ['date'] }, hecho: 'dudoso' } as const;
  const record = async (pending: StoredPending, ...events: readonly PendingEvent[]) => {
    for (const event of events) {
      expect(await queue().record(pending, event)).toMatchObject({ kind: 'done' });
    }
  };

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno dudoso, aunque su número figure libre', async () => {
    const pending = await unconfirmed(saleOf('fc'));

    await record(pending, HALF);
    nextDay();

    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: dudoso');
    expect(stateOf(pending)).toEqual(['a-revisar (dudoso)', NEXT]);
    expect(ledger().received).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno descartado', async () => {
    const pending = await unconfirmed(saleOf('fc'));

    await record(pending, { hecho: 'numero-libre' }, { hecho: 'descartado' });
    nextDay();

    expect(outcomeOf(await retryOne(pending))).toBe('sin-emitir: ya-descartado');
    expect(ledger().received).toEqual([]);
  });

  // Tests primero: pasa a it() al implementarlo.
  it.fails('uno que ya se emitió, con el CAE que tiene', async () => {
    const pending = await unconfirmed(saleOf('fc'));

    await record(pending, { cae: '75999999999999', fuente: 'respuesta', hecho: 'emitido', numero: NEXT });
    nextDay();

    expect(await retryOne(pending)).toMatchObject({ cae: '75999999999999', kind: 'ya-emitido' });
    expect(ledger().received).toEqual([]);
  });
});
