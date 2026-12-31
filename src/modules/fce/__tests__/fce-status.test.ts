import { describe, expect, it } from 'vitest';

import { type FceStatusVoucher, listFceStatus, resolveFceStatusQuery } from '../fce-status';

const NOW = new Date('2026-12-26T15:00:00.000Z');

const voucher = (numero: number, extra: Partial<FceStatusVoucher> = {}): FceStatusVoucher => ({
  contraparte: { cuit: '30709965812' },
  estado: 'Recepcionado',
  estadoDesde: '2026-12-20T15:00:00.000Z',
  fecha: '2026-12-20',
  moneda: 'PES',
  numero,
  puntoVenta: 3,
  tipo: 201,
  totalCentavos: 100,
  vencimiento: '2027-01-12',
  ...extra,
});

async function list(vouchers: FceStatusVoucher[], recibidas = false) {
  const query = resolveFceStatusQuery({ recibidas }, NOW);

  return (await listFceStatus({ listVouchers: async () => vouchers }, query, NOW)).vouchers;
}

describe('resolveFceStatusQuery', () => {
  it('sin fechas, las emitidas de los últimos 90 días, con el día de la Argentina', () => {
    expect(resolveFceStatusQuery({}, new Date('2026-12-27T01:00:00.000Z'))).toMatchObject({
      periodo: { desde: '2026-09-27', hasta: '2026-12-26' },
      rol: 'emisor',
    });
  });

  it('las fechas se escriben como en `comprobantes`; solo --desde va hasta hoy', () => {
    expect(resolveFceStatusQuery({ desde: '1/12/2026' }, NOW).periodo).toEqual({
      desde: '2026-12-01',
      hasta: '2026-12-26',
    });
    expect(() => resolveFceStatusQuery({ hasta: '1/12/2026' }, NOW)).toThrow('`--hasta` necesita `--desde`');
  });

  it('--estado acepta las cinco palabras, sin importar mayúsculas, y si no las nombra', () => {
    const states = ['pendiente', 'recibido', 'ACEPTADO', 'rechazado', 'informado'].map(
      (estado) => resolveFceStatusQuery({ estado }, NOW).estado,
    );

    expect(states).toEqual(['PendienteRecepcion', 'Recepcionado', 'Aceptado', 'Rechazado', 'InformadaAgDpto']);
    expect(() => resolveFceStatusQuery({ estado: 'pagado' }, NOW)).toThrow(
      '`--estado` "pagado" no es válido: usá pendiente, recibido, aceptado, rechazado, informado.',
    );
  });
});

describe('listFceStatus', () => {
  it('se puede contestar una recibida por el comprador hasta el día del vencimiento, incluido', async () => {
    const found = await list([
      voucher(4, { vencimiento: '2026-12-26' }),
      voucher(3, { vencimiento: '2026-12-25' }),
      voucher(2, { estado: 'Aceptado' }),
      voucher(1, { estado: 'PendienteRecepcion', vencimiento: undefined }),
    ]);

    expect(found.map(({ contestarHasta }) => contestarHasta)).toEqual(['2026-12-26', undefined, undefined, undefined]);
  });

  it('las emitidas van de la más nueva a la más vieja, aunque ARCA las mande sin orden', async () => {
    const found = await list([voucher(9), voucher(10), voucher(1, { fecha: '2026-12-24' })]);

    expect(found.map(({ numero }) => numero)).toEqual([1, 10, 9]);
  });

  it('las recibidas, primero las que vencen antes y al final las que no hay que contestar', async () => {
    const found = await list(
      [
        voucher(1, { estado: 'Rechazado', fecha: '2026-12-25' }),
        voucher(2, { vencimiento: '2027-01-17' }),
        voucher(3, { fecha: '2026-12-01', vencimiento: '2026-12-28' }),
      ],
      true,
    );

    expect(found.map(({ numero }) => numero)).toEqual([3, 2, 1]);
  });
});
