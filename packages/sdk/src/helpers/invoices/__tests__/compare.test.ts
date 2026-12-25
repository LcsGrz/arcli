import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ArcaError } from '../../../arca/transport/errors.js';
import { simularArca } from '../../../testing/index.js';
import type { Arca } from '../../client.js';

const serie = { puntoVenta: 4, tipo: 11 };
const quick = { pausaMs: 0 };
let arca: Arca;

const issue = async (...totals: readonly number[]) => {
  for (const precio of totals) await arca.facturas.emitir({ items: [{ precio }], letra: 'C', puntoVenta: 4 });
};
const numbers = (vouchers: readonly { readonly numero: number }[]) => vouchers.map(({ numero }) => numero);

beforeEach(() => {
  ({ arca } = simularArca());
});

describe('comparar', () => {
  it('uno que falta, uno que sobra y uno con otro importe', async () => {
    await issue(10, 20, 30, 40);

    const result = await arca.facturas.comparar(
      serie,
      [
        { numero: 5, total: 50 },
        { numero: 1, total: '10.00' },
        { numero: 3, total: 30.01 },
        { numero: 4, total: 40 },
      ],
      quick,
    );

    expect(result.coinciden).toEqual([1, 4]);
    expect(numbers(result.faltanEnTuLista)).toEqual([2]);
    expect(result.faltanEnArca).toEqual([{ numero: 5, total: 50 }]);
    expect(result.difieren).toMatchObject([{ arca: { total: 30 }, campos: ['total'], propio: { numero: 3 } }]);
    expect(result).not.toHaveProperty('sinRevisar');
  });

  it('compara la fecha y el CAE solo si están', async () => {
    await issue(10);
    const issued = await arca.facturas.consultar({ ...serie, numero: 1 });

    expect(
      await arca.facturas.comparar(serie, [{ autorizacion: '1', fecha: '2020-01-01', numero: 1, total: 10 }], quick),
    ).toMatchObject({ coinciden: [], difieren: [{ campos: ['autorizacion', 'fecha'] }] });
    expect(
      await arca.facturas.comparar(
        serie,
        [{ autorizacion: issued?.autorizacion ?? '', fecha: issued?.fecha ?? '', numero: 1, total: 10 }],
        quick,
      ),
    ).toMatchObject({ coinciden: [1], difieren: [] });
  });

  it('dos ventas iguales se muestran como parecidas, y coinciden', async () => {
    await issue(10, 20, 10);

    const result = await arca.facturas.comparar(
      serie,
      [1, 2, 3].map((numero) => ({ numero, total: numero === 2 ? 20 : 10 })),
      quick,
    );

    expect(result.parecidos.map(numbers)).toEqual([[1, 3]]);
    expect(result.coinciden).toEqual([1, 2, 3]);
  });

  it('si se corta, dice qué números faltaron y no opina de ellos', async () => {
    await issue(10, 20, 30, 40);

    const { wsfe } = arca.servicios;
    const consult = wsfe.FECompConsultar;
    const cut = new ArcaError('SIN_CONEXION', 'Se cortó.', { enviado: true });

    vi.spyOn(wsfe, 'FECompConsultar').mockImplementation(async (request, options) => {
      if (request?.FeCompConsReq?.CbteNro === 2) throw cut;

      return consult(request, options);
    });

    const result = await arca.facturas.comparar(
      serie,
      [
        { numero: 1, total: 99 },
        { numero: 3, total: 30 },
      ],
      quick,
    );

    expect(result).toMatchObject({
      coinciden: [3],
      difieren: [],
      faltanEnArca: [],
      sinRevisar: { desde: 1, error: { codigo: 'SIN_CONEXION' }, hasta: 2 },
    });
    expect(numbers(result.faltanEnTuLista)).toEqual([4]);
  });

  it('no mira antes del menor de la lista, salvo que se lo pidan', async () => {
    await issue(10, 20, 30);

    const own = [{ numero: 3, total: 30 }];

    expect((await arca.facturas.comparar(serie, own, quick)).faltanEnTuLista).toEqual([]);
    expect(numbers((await arca.facturas.comparar(serie, own, { ...quick, desdeNumero: 2 })).faltanEnTuLista)).toEqual([
      2,
    ]);
    expect(numbers((await arca.facturas.comparar(serie, [], { ...quick, desdeNumero: 1 })).faltanEnTuLista)).toEqual([
      1, 2, 3,
    ]);
  });

  it('un número repetido en tu lista se avisa', async () => {
    await issue(10);

    expect(
      await arca.facturas.comparar(
        serie,
        [
          { numero: 1, total: 10 },
          { numero: 1, total: 15 },
        ],
        quick,
      ),
    ).toMatchObject({
      coinciden: [1],
      difieren: [{ propio: { total: 15 } }],
      repetidosEnTuLista: [1],
    });
  });

  it.each([
    ['la lista vacía', [], {}],
    ['un número que no sirve', [{ numero: 0, total: 1 }], {}],
    ['un total con signo', [{ numero: 1, total: -1 }], {}],
    ['una fecha que no existe', [{ fecha: '2026-02-30', numero: 1, total: 1 }], {}],
    ['`desdeNumero` después de uno de la lista', [{ numero: 1, total: 1 }], { desdeNumero: 2 }],
  ])('frena %s', async (_name, own, options) => {
    await expect(arca.facturas.comparar(serie, own, options)).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
  });
});
