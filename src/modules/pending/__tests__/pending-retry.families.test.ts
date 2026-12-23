import { describe, expect, it } from 'vitest';

import { isFceInvoice } from '../../catalog/voucher-kind-map';
import type { PendingRequest, StoredPending } from '../pending-store';

import {
  arca,
  arcaGateways,
  authorizedNumbers,
  deliver,
  EMISSIONS,
  emitFirst,
  expectIssuedOnce,
  ledger,
  LOOKS,
  NEXT,
  nextDay,
  OTHER_SALE,
  outcomeOf,
  retryOne,
  rowOf,
  rows,
  SALES,
  savedVoucher,
  sellElsewhere,
  unconfirmed,
  unsent,
  useRetries,
} from './pending-retry.fixture';

/**
 * Lo que tiene que ser igual en todos los comprobantes que se emiten: A, B, C, FCE, recibos, notas y la E. Lo demás del
 * reintento, en pending-retry.test.ts.
 */
useRetries();

const numberOf = (request: PendingRequest) => ('CbteTipo' in request ? request.CbteDesde : request.Cbte_nro);

/** Con qué se reintenta, y lo que recibió ARCA de cada una. */
function watchSent() {
  const { billing, exportation, ...others } = arcaGateways();
  const sent: PendingRequest[] = [];

  return {
    gateways: {
      ...others,
      billing: Object.assign(Object.create(billing) as typeof billing, {
        createVoucher: (request: Parameters<typeof billing.createVoucher>[0]) => {
          sent.push(request);

          return billing.createVoucher(request);
        },
      }),
      exportation: Object.assign(Object.create(exportation) as typeof exportation, {
        authorize: (request: Parameters<typeof exportation.authorize>[0]) => {
          sent.push(request);

          return exportation.authorize(request);
        },
      }),
    },
    sent,
  };
}

describe.each(SALES)('$name', (sale) => {
  it('la primera emisión pide el número y queda emitida una vez, sin consultarlo', async () => {
    await emitFirst(sale);

    expect(rows()).toHaveLength(1);
    await expectIssuedOnce(rows()[0] as unknown as StoredPending);
  });

  /** En la factura FCE el vencimiento de pago no puede ser anterior a hoy (10164): es lo único que cambia. */
  const isFce = sale.servicio === 'wsfe' && isFceInvoice(sale.kind);

  it('sin confirmar y libre: manda la solicitud guardada tal cual, con su número', async () => {
    const pending = await unconfirmed(sale);

    // Otro día: rearmarla desde la entrada le cambiaría la fecha.
    nextDay();

    const { gateways, sent } = watchSent();
    const result = await retryOne(pending, { gateways });

    expect(outcomeOf(result)).toBe('emitido');
    expect(sent).toEqual([{ ...pending.solicitud, ...(isFce && { FchVtoPago: '20261118' }) }]);
    await expectIssuedOnce(pending);
  });

  it('la solicitud vieja llega recién consultado el número: queda una sola, con ese CAE', async () => {
    const pending = await unconfirmed(sale);

    // Al otro día, ARCA rechazaría la vieja de una factura FCE por su vencimiento.
    if (!isFce) {
      nextDay();
    }

    const result = await retryOne(pending, {
      confirm: async () => {
        await deliver(pending);

        return true;
      },
    });

    await expectIssuedOnce(pending);
    expect(outcomeOf(result)).toBe('ya-emitido');
    expect(result).toMatchObject({ cae: ledger().authorizations[0]?.cae, voucher: { servicio: sale.servicio } });
  });

  it('el número es de otro: pide uno nuevo, y el del otro no se toma por propio', async () => {
    const pending = await unconfirmed(sale);

    sellElsewhere(pending.solicitud!, OTHER_SALE);
    nextDay();

    const result = await retryOne(pending);

    expect(outcomeOf(result)).toBe('emitido');
    expect(result.pending.hallazgo).toMatchObject({ cae: '76000000000001', numero: NEXT });
    expect(await savedVoucher('76000000000001')).toBeUndefined();
    await expectIssuedOnce(pending, NEXT + 1);
  });

  it('sin enviar: se rearma desde la entrada y toma el número que sigue', async () => {
    const pending = await unsent(sale);

    nextDay();

    const { gateways, sent } = watchSent();
    const result = await retryOne(pending, { gateways });

    expect(outcomeOf(result)).toBe('emitido');
    expect(sent.map(numberOf)).toEqual([NEXT]);
    // Lo mismo que habría mandado la primera vez, con la fecha escrita.
    const { totalCentavos } = pending;

    // Como se guarda: en JSON, sin los campos vacíos.
    expect(rowOf(pending.id)).toMatchObject({
      solicitud: JSON.parse(JSON.stringify(sent[0])) as object,
      tipo_arca: pending.tipo,
    });
    expect(result.pending).toMatchObject({ fecha: pending.fecha, totalCentavos });
    await expectIssuedOnce(pending);
  });
});

/** Lo que fija que la primera emisión no cambia: un rechazo se anota sin consultar el número. */
describe.each(SALES.filter(({ name }) => ['fc', 'fe'].includes(name)))('la primera emisión de $name', (sale) => {
  it('rechazada por ARCA: se descarta con el motivo, sin consultar el número', async () => {
    arca().respond((operation) => (operation === EMISSIONS[sale.servicio] ? { rechaza: 10_015 } : undefined));

    const looks = arca().count(LOOKS[sale.servicio]);

    await emitFirst(sale);

    expect(rows()).toMatchObject([{ error_codigo: '10015', estado: 'descartado', motivo: 'rechazado', numero: NEXT }]);
    expect(arca().count(LOOKS[sale.servicio])).toBe(looks);
    expect(authorizedNumbers()).toEqual([]);
  });
});
