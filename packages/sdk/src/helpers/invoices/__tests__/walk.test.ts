import { describe, expect, it, vi } from 'vitest';

import type { ArcaServices } from '../../../arca/services/index.js';
import { ArcaError } from '../../../arca/transport/errors.js';
import { createInvoices } from '../invoices.js';
import type { OpcionesRecorrido } from '../walk.js';

const serie = { puntoVenta: 4, tipo: 11 };
/** Del 1 al 6, dos por día desde el 1 de diciembre. */
const dates = ['20261201', '20261201', '20261202', '20261202', '20261203', '20261203'];

const setUp = (failing: Readonly<Record<number, () => unknown>> = {}) => {
  const asked: number[] = [];
  const last = vi.fn(async () => Promise.resolve({ FECompUltimoAutorizadoResult: { CbteNro: dates.length } }));
  const wsfe = {
    FECompConsultar: async (
      { FeCompConsReq: { CbteNro } }: { readonly FeCompConsReq: { readonly CbteNro: number } },
      { senal }: { readonly senal?: AbortSignal },
    ) => {
      if (senal?.aborted) throw new ArcaError('CONSULTA_CANCELADA', 'Se canceló.', { enviado: false });

      asked.push(CbteNro);

      return Promise.resolve({
        FECompConsultarResult: failing[CbteNro]?.() ?? {
          ResultGet: { CbteFch: dates[CbteNro - 1], ImpTotal: CbteNro },
        },
      });
    },
    FECompUltimoAutorizado: last,
  } as unknown as ArcaServices['wsfe'];
  const { recorrer } = createInvoices({ wsfe }, { cuit: '20333333334', entorno: 'testing' });
  const numbers = async (opciones: OpcionesRecorrido = {}) => {
    const received: number[] = [];

    for await (const { numero } of recorrer(serie, { pausaMs: 0, ...opciones })) received.push(numero);

    return received;
  };

  return { asked, last, numbers, recorrer };
};

describe('recorrer', () => {
  it('todos, del último al primero', async () => {
    expect(await setUp().numbers()).toEqual([6, 5, 4, 3, 2, 1]);
  });

  it('un rango de fechas, con los bordes, y sin pedir de más', async () => {
    const { asked, numbers } = setUp();

    expect(await numbers({ fechaDesde: '2026-12-02', fechaHasta: '2026-12-02' })).toEqual([4, 3]);
    // El 2 es el que avisa que ya pasó.
    expect(asked).toEqual([6, 5, 4, 3, 2]);
  });

  it('con un máximo no pide el que sigue', async () => {
    const { asked, numbers } = setUp();

    expect(await numbers({ maximo: 2 })).toEqual([6, 5]);
    expect(asked).toEqual([6, 5]);
  });

  it('al cortar y retomar no se vuelve a pedir lo que ya vino', async () => {
    const { asked, last, numbers, recorrer } = setUp();
    let received = 0;

    for await (const { numero } of recorrer(serie, { pausaMs: 0 })) {
      received = numero;

      if (numero === 4) break;
    }

    expect(await numbers({ desdeNumero: received - 1 })).toEqual([3, 2, 1]);
    expect(asked).toEqual([6, 5, 4, 3, 2, 1]);
    expect(last).toHaveBeenCalledTimes(1);
  });

  it('con una señal se detiene', async () => {
    const { recorrer } = setUp();
    const controller = new AbortController();
    const received: number[] = [];

    await expect(async () => {
      for await (const { numero } of recorrer(serie, { pausaMs: 0, senal: controller.signal })) {
        received.push(numero);
        controller.abort();
      }
    }).rejects.toMatchObject({ codigo: 'CONSULTA_CANCELADA' });
    expect(received).toEqual([6]);
  });

  it.each<[string, () => unknown, string, string]>([
    [
      'un corte',
      () => {
        throw new ArcaError('SIN_CONEXION', 'Se cortó.', { enviado: true });
      },
      'SIN_CONEXION',
      'Comprobante 4: Se cortó.',
    ],
    ['uno que falta', () => ({ Errors: { Err: [{ Code: 602, Msg: 'x' }] } }), 'ERROR_ARCA', 'Comprobante 4: ARCA dice'],
    ['uno sin fecha', () => ({ ResultGet: { ImpTotal: 1 } }), 'RESPUESTA_ILEGIBLE', 'Comprobante 4: ARCA no mandó'],
  ])('%s no se saltea: el error dice cuál', async (_case, fail, codigo, message) => {
    const { numbers } = setUp({ 4: fail });
    const error: unknown = await numbers({ fechaDesde: '2026-12-01' }).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ codigo });
    expect((error as Error).message).toContain(message);
  });

  it('sin ninguno emitido no pide nada, y una fecha mal escrita tampoco', async () => {
    const { asked, last, numbers } = setUp();

    last.mockResolvedValueOnce({ FECompUltimoAutorizadoResult: { CbteNro: 0 } });
    expect(await numbers()).toEqual([]);
    for (const wrong of [{ fechaDesde: '1/12/2026' }, { maximo: Number.NaN }, { maximo: -1 }, { desdeNumero: -1 }]) {
      await expect(numbers(wrong)).rejects.toMatchObject({ codigo: 'ENTRADA_INVALIDA' });
    }

    expect(asked).toEqual([]);
  });
});
