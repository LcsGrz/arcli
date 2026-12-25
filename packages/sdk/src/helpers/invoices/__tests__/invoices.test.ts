import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ArcaServices } from '../../../arca/services/index.js';
import type { FECAEDetRequest } from '../../../arca/services/wsfe/types.js';
import { ArcaError } from '../../../arca/transport/errors.js';
import { createInvoices } from '../invoices.js';
import type { Venta } from '../types.js';

type Wsfe = ArcaServices['wsfe'];
type Answer = Awaited<ReturnType<Wsfe['FECAESolicitar']>>;
type Detail = NonNullable<
  NonNullable<NonNullable<Answer['FECAESolicitarResult']>['FeDetResp']>['FECAEDetResponse']
>[number];

const cut = () => new ArcaError('SIN_CONEXION', 'Se cortó.', { enviado: true });
const wrap = (details: readonly Detail[]): Answer => ({
  FECAESolicitarResult: { FeDetResp: { FECAEDetResponse: details } },
});
const approve = (detail: FECAEDetRequest): Detail => ({
  CAE: `7512345678${String(detail.CbteDesde).padStart(4, '0')}`,
  CAEFchVto: '20261211',
  CbteDesde: detail.CbteDesde,
  Resultado: 'A',
});

/** Una ARCA que lleva la numeración: rechaza un número que no sigue, y tarda, para que se vean las carreras. */
class FakeArca {
  public answer: ((details: readonly FECAEDetRequest[]) => Answer) | undefined;
  public readonly issued = new Map<string, FECAEDetRequest[]>();
  public readonly requests: { readonly details: readonly FECAEDetRequest[]; readonly tipo: number }[] = [];
  public readonly wsfe = {
    FECAESolicitar: async ({
      FeCAEReq,
    }: {
      FeCAEReq: Parameters<Wsfe['FECAESolicitar']>[0] extends infer T
        ? T extends { FeCAEReq?: infer R }
          ? R
          : never
        : never;
    }) => {
      await this.pause();

      const { CbteTipo = 0, PtoVta = 0 } = FeCAEReq?.FeCabReq ?? {};
      const details = FeCAEReq?.FeDetReq?.FECAEDetRequest ?? [];
      const series = this.series(PtoVta, CbteTipo);

      this.requests.push({ details, tipo: CbteTipo });

      if (this.answer) return this.answer(details);

      return wrap(
        details.map((detail) => {
          if (detail.CbteDesde !== series.length + 1) {
            return {
              CbteDesde: detail.CbteDesde,
              Observaciones: { Obs: [{ Code: 10016, Msg: 'El número no es el que sigue' }] },
              Resultado: 'R',
            };
          }

          series.push(detail);

          return approve(detail);
        }),
      );
    },
    FECompTotXRequest: async () => Promise.resolve({ FECompTotXRequestResult: { RegXReq: 3 } }),
    FECompUltimoAutorizado: vi.fn<Wsfe['FECompUltimoAutorizado']>(async ({ CbteTipo, PtoVta }) => {
      await this.pause();

      return { FECompUltimoAutorizadoResult: { CbteNro: this.series(PtoVta, CbteTipo).length } };
    }),
  };

  private async pause(): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, 1);
    });
  }

  private series(pointOfSale: number, type: number): FECAEDetRequest[] {
    const key = `${pointOfSale}-${type}`;
    const series = this.issued.get(key) ?? [];

    this.issued.set(key, series);

    return series;
  }
}

let arca: FakeArca;

const invoices = (extra: Partial<Record<keyof Wsfe, unknown>> = {}) =>
  createInvoices({ wsfe: { ...arca.wsfe, ...extra } as unknown as Wsfe }, { cuit: '20333333334', entorno: 'testing' });
const sale = { items: [{ precio: 1500.5 }], letra: 'C', puntoVenta: 4 } as const satisfies Venta;
const customer = {
  condicionIva: 'responsable inscripto',
  documento: { numero: '30-50001091-2', tipo: 'CUIT' },
} as const;
const lastRequest = () => arca.requests.at(-1)?.details[0];

beforeEach(() => {
  arca = new FakeArca();
  vi.useFakeTimers({ now: new Date('2026-12-02T01:30:00Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('emitir', () => {
  it('una C con solo los datos de la venta: el número y la fecha los pone el SDK', async () => {
    const result = await invoices().emitir(sale);

    expect(result).toMatchObject({
      cae: '75123456780001',
      comprobante: { cuit: '20333333334', fecha: '2026-12-01', numero: 1, puntoVenta: 4, tipo: 11, total: 1500.5 },
      estado: 'aprobado',
      numero: 1,
      observaciones: [],
      vencimientoCae: '2026-12-11',
    });
    // Entero, porque es lo que recibe ARCA.
    expect(lastRequest()).toEqual({
      CbteDesde: 1,
      CbteFch: '20261201',
      CbteHasta: 1,
      Concepto: 1,
      CondicionIVAReceptorId: 5,
      DocNro: 0,
      DocTipo: 99,
      ImpIVA: 0,
      ImpNeto: 1500.5,
      ImpOpEx: 0,
      ImpTotal: 1500.5,
      ImpTotConc: 0,
      ImpTrib: 0,
      MonCotiz: 1,
      MonId: 'PES',
    });
  });

  it('una nota de crédito A en dólares, con servicio, IVA, tributos y el comprobante que corrige', async () => {
    await invoices().emitir({
      asociado: { fecha: '2026-11-20', numero: 9, puntoVenta: 4, tipo: 1 },
      clase: 'nota de credito',
      concepto: 'servicios',
      items: [
        { iva: 21, precio: 121 },
        { iva: 'exento', precio: 50 },
      ],
      letra: 'A',
      moneda: { codigo: 'DOL', cotizacion: 1450.5, seCobraEnElla: true },
      preciosConIva: true,
      puntoVenta: 4,
      receptor: customer,
      servicio: { desde: '2026-11-01', hasta: '2026-11-30', vencimientoPago: '2026-12-10' },
      tributos: [{ alicuota: 3, base: 100, descripcion: 'IIBB', id: 2, importe: 3 }],
    });

    expect(arca.requests[0]?.tipo).toBe(3);
    expect(lastRequest()).toMatchObject({
      CanMisMonExt: 'S',
      CbtesAsoc: { CbteAsoc: [{ CbteFch: '20261120', Nro: 9, PtoVta: 4, Tipo: 1 }] },
      Concepto: 2,
      CondicionIVAReceptorId: 1,
      DocNro: 30_500_010_912,
      DocTipo: 80,
      FchServDesde: '20261101',
      FchServHasta: '20261130',
      FchVtoPago: '20261210',
      ImpIVA: 21,
      ImpNeto: 100,
      ImpOpEx: 50,
      ImpTotal: 174,
      ImpTrib: 3,
      Iva: { AlicIva: [{ BaseImp: 100, Id: 5, Importe: 21 }] },
      MonCotiz: 1450.5,
      MonId: 'DOL',
      Tributos: { Tributo: [{ Alic: 3, BaseImp: 100, Desc: 'IIBB', Id: 2, Importe: 3 }] },
    });
  });

  it('diez a la vez del mismo punto de venta y tipo salen con números correlativos', async () => {
    const one = invoices();
    // Otro cliente del mismo CUIT en el mismo programa.
    const other = invoices();
    const results = await Promise.all(
      Array.from({ length: 10 }, async (_, index) => (index % 2 ? one : other).emitir(sale)),
    );

    expect(results.every(({ estado }) => estado === 'aprobado')).toBe(true);
    expect(results.map(({ estado, ...result }) => ('numero' in result ? result.numero : estado))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it('un rechazo no es una excepción', async () => {
    arca.answer = ([detail]) =>
      wrap([
        {
          CbteDesde: detail?.CbteDesde ?? 0,
          Observaciones: { Obs: [{ Code: 10048, Msg: 'El total no da' }] },
          Resultado: 'R',
        },
      ]);

    expect(await invoices().emitir(sale)).toMatchObject({
      estado: 'rechazado',
      motivos: [{ codigo: 10048, mensaje: 'El total no da' }],
    });
  });

  it('si se corta después de mandarlo es dudoso, trae el número y no se manda de nuevo', async () => {
    arca.answer = () => {
      throw cut();
    };

    const result = await invoices().emitir(sale);

    expect(result).toMatchObject({ error: { codigo: 'SIN_CONEXION', enviado: true }, estado: 'dudoso', numero: 1 });
    expect(arca.requests).toHaveLength(1);
  });

  it.each<[string, (detail: Detail) => Answer]>([
    ['viene vacía', () => ({})],
    ['no nombra el comprobante', ({ CbteDesde: _number, ...detail }) => wrap([{ ...detail, CbteDesde: 99 }])],
    ['aprueba sin CAE', (detail) => wrap([{ ...detail, CAE: '' }])],
    ['aprueba con un CAE en ceros', (detail) => wrap([{ ...detail, CAE: '00000000000000' }])],
    ['rechaza con CAE', (detail) => wrap([{ ...detail, Resultado: 'R' }])],
    [
      'es un error interno de ARCA',
      () => ({ FECAESolicitarResult: { Errors: { Err: [{ Code: 501, Msg: 'Base de datos' }] } } }),
    ],
  ])('si la respuesta %s, es dudoso', async (_case, respond) => {
    arca.answer = ([detail]) => respond(detail ? approve(detail) : { CbteDesde: 0 });
    expect(await invoices().emitir(sale)).toMatchObject({ estado: 'dudoso', numero: 1 });
  });

  it('un aprobado con avisos es aprobado, aunque falte el vencimiento', async () => {
    arca.answer = ([detail]) =>
      wrap([
        { CAE: '75123456789012', CbteDesde: detail?.CbteDesde ?? 0, Observaciones: { Obs: [{ Code: 1, Msg: 'x' }] } },
      ]);

    const result = await invoices().emitir(sale);

    expect(result).toMatchObject({ estado: 'aprobado', observaciones: [{ codigo: 1, mensaje: 'x' }] });
    expect(result).not.toHaveProperty('vencimientoCae');
  });

  it('lo que ya esperaba detrás de uno dudoso no sale: tomaría su número', async () => {
    arca.answer = () => {
      arca.answer = undefined;
      throw cut();
    };

    const facturas = invoices();
    const [doubtful, waiting] = await Promise.allSettled([facturas.emitir(sale), facturas.emitir(sale)]);

    expect(doubtful).toMatchObject({ value: { estado: 'dudoso', numero: 1 } });
    expect(waiting).toMatchObject({ reason: { codigo: 'ANTERIOR_DUDOSO', enviado: false }, status: 'rejected' });
    expect(arca.requests).toHaveLength(1);
    // La que se pide después, sabiendo lo que pasó, sale.
    expect(await facturas.emitir(sale)).toMatchObject({ estado: 'aprobado', numero: 1 });
  });

  it('un error que no es del SDK al mandarlo también es dudoso', async () => {
    arca.answer = () => {
      throw new Error('cualquiera');
    };

    expect(await invoices().emitir(sale)).toMatchObject({ error: { codigo: 'ERROR_INESPERADO' }, estado: 'dudoso' });
  });

  it('en pesos no dice si se cobra en otra moneda', async () => {
    await invoices().emitir({ ...sale, moneda: { codigo: 'PES', cotizacion: 1 } });
    expect(lastRequest()).not.toHaveProperty('CanMisMonExt');
  });

  it('un error al pedir el número dice que no se mandó nada, y la siguiente sale igual', async () => {
    arca.wsfe.FECompUltimoAutorizado.mockRejectedValueOnce(cut());

    const facturas = invoices();
    const [failed, issued] = await Promise.allSettled([facturas.emitir(sale), facturas.emitir(sale)]);

    expect(failed).toMatchObject({ reason: { codigo: 'SIN_CONEXION', enviado: false }, status: 'rejected' });
    expect(issued).toMatchObject({ status: 'fulfilled', value: { estado: 'aprobado', numero: 1 } });
  });

  it('un error de ARCA al pedir el número, con su texto', async () => {
    arca.wsfe.FECompUltimoAutorizado.mockResolvedValueOnce({
      FECompUltimoAutorizadoResult: { CbteNro: 0, Errors: { Err: [{ Code: 11002, Msg: 'Punto de venta' }] } },
    } as Awaited<ReturnType<Wsfe['FECompUltimoAutorizado']>>);

    await expect(invoices().emitir(sale)).rejects.toMatchObject({
      codigo: 'ERROR_ARCA',
      enviado: false,
      message: 'ARCA contestó con un error: 11002 Punto de venta',
    });
    expect(arca.requests).toHaveLength(0);
  });
});

describe('una venta mal armada no llega a ARCA', () => {
  it.each<[string, object, string]>([
    ['punto de venta 0', { puntoVenta: 0 }, 'El punto de venta tiene que ser'],
    ['una fecha que no existe', { fecha: '2026-02-30' }, 'La fecha tiene que ser una fecha que exista'],
    [
      'una A sin receptor',
      { items: [{ iva: 21, precio: 1 }], letra: 'A', preciosConIva: true },
      'va a un receptor con CUIT',
    ],
    ['una nota sin asociado', { clase: 'nota de credito' }, 'Una nota lleva'],
    ['una factura con asociado', { asociado: { numero: 1, puntoVenta: 1, tipo: 11 } }, 'Solo una nota'],
    ['un servicio sin período', { concepto: 'servicios' }, 'Un servicio lleva su período'],
    [
      'un CUIT con el dígito mal',
      { receptor: { ...customer, documento: { numero: '30500010913', tipo: 'CUIT' } } },
      'El CUIT del receptor no es válido.',
    ],
    [
      'una condición de IVA que no hay',
      { receptor: { ...customer, condicionIva: 'constructor' } },
      'tiene que ser uno de',
    ],
    ['un receptor sin condición de IVA', { receptor: { documento: customer.documento } }, 'tiene que ser uno de'],
    ['una moneda sin cotización', { moneda: { codigo: 'DOL' } }, 'Una moneda lleva su `cotizacion`'],
    ['una letra que no hay', { letra: 'X' }, 'La letra tiene que ser'],
  ])('%s', async (_case, changes, message) => {
    const error: unknown = await invoices()
      .emitir({ ...sale, ...changes } as Venta)
      .catch((reason: unknown) => reason);

    expect(error).toMatchObject({ codigo: 'ENTRADA_INVALIDA', enviado: false });
    expect((error as Error).message).toContain(message);
    expect(arca.wsfe.FECompUltimoAutorizado).not.toHaveBeenCalled();
  });
});

describe('emitirLote', () => {
  const batch = (length: number) => Array.from({ length }, () => sale);
  const numbers = (results: readonly object[]) => results.map((result) => ('numero' in result ? result.numero : null));

  it('más grande que el máximo de ARCA, sale entero y en orden', async () => {
    const results = await invoices().emitirLote(batch(7));

    expect(numbers(results)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(arca.requests.map(({ details }) => details.length)).toEqual([3, 3, 1]);
  });

  it('de tipos mezclados, cada uno con su numeración y en su lugar', async () => {
    const receipt = { ...sale, clase: 'recibo' } as const;
    const results = await invoices().emitirLote([sale, receipt, sale, receipt]);

    expect(numbers(results)).toEqual([1, 1, 2, 2]);
    expect(results.map((result) => 'comprobante' in result && result.comprobante.tipo)).toEqual([11, 15, 11, 15]);
  });

  it('si se corta en el medio, lo emitido queda, lo mandado es dudoso y el resto no sale', async () => {
    arca.answer = (details) => {
      if (arca.requests.length === 2) throw cut();

      return wrap(details.map(approve));
    };

    const results = await invoices().emitirLote(batch(8));

    expect(results.map(({ estado }) => estado)).toEqual([
      ...Array.from({ length: 3 }, () => 'aprobado'),
      ...Array.from({ length: 3 }, () => 'dudoso'),
      ...Array.from({ length: 2 }, () => 'sin enviar'),
    ]);
    expect(results.at(-1)).toMatchObject({ error: { enviado: false } });
    expect(arca.requests).toHaveLength(2);
  });

  it('un error entre dos pedidos no pierde lo ya emitido', async () => {
    arca.wsfe.FECompUltimoAutorizado.mockResolvedValueOnce({
      FECompUltimoAutorizadoResult: { CbteNro: 0 },
    } as Awaited<ReturnType<Wsfe['FECompUltimoAutorizado']>>).mockRejectedValueOnce(cut());

    expect((await invoices().emitirLote(batch(4))).map(({ estado }) => estado)).toEqual([
      'aprobado',
      'aprobado',
      'aprobado',
      'sin enviar',
    ]);
  });

  it('un error de otro lado, como la base de los tickets, no se lleva lo emitido, tampoco el de otra serie', async () => {
    const receipt = { ...sale, clase: 'recibo' } as const;
    const lastNumber = arca.wsfe.FECompUltimoAutorizado.getMockImplementation();
    let queries = 0;

    arca.wsfe.FECompUltimoAutorizado.mockImplementation(async (request, options) => {
      if (request.CbteTipo === 11) queries += 1;
      if (queries === 2 && request.CbteTipo === 11) throw new Error('la base no contesta');

      return lastNumber?.(request, options) ?? {};
    });

    const results = await invoices().emitirLote([...batch(7), receipt, receipt]);

    expect(results.map(({ estado }) => estado)).toEqual([
      ...Array.from({ length: 3 }, () => 'aprobado'),
      ...Array.from({ length: 4 }, () => 'sin enviar'),
      'aprobado',
      'aprobado',
    ]);
    expect(results[3]).toMatchObject({ error: { codigo: 'ERROR_INESPERADO', enviado: false } });
  });

  it('un rechazo arrastra a los que iban en el mismo pedido, y el lote sigue', async () => {
    arca.answer = (details) => {
      arca.answer = undefined;

      return wrap(
        details.map(({ CbteDesde }, index) => ({
          CbteDesde,
          Observaciones: { Obs: [{ Code: index === 0 ? 10015 : 10016, Msg: 'x' }] },
          Resultado: 'R',
        })),
      );
    };

    const results = await invoices().emitirLote(batch(4));

    expect(results.map(({ estado }) => estado)).toEqual(['rechazado', 'rechazado', 'rechazado', 'aprobado']);
    expect(results.at(-1)).toMatchObject({ numero: 1 });
  });

  it.each([
    ['un número que no es', { asociado: { numero: Number.NaN, puntoVenta: 1, tipo: 11 }, clase: 'nota de credito' }],
    ['un carácter que no se puede mandar', { opcionales: [{ id: '1', valor: 'a\u0001' }] }],
    ['un tributo sin alícuota', { tributos: [{ alicuota: Number.NaN, base: 1, descripcion: 'x', id: 1, importe: 1 }] }],
  ])('%s en el cuarto se ve antes de mandar los tres primeros', async (_case, changes) => {
    await expect(invoices().emitirLote([...batch(3), { ...sale, ...changes } as Venta])).rejects.toMatchObject({
      codigo: 'ENTRADA_INVALIDA',
      enviado: false,
    });
    expect(arca.requests).toHaveLength(0);
  });

  it('uno mal armado frena todo antes de mandar el primero, y dice cuál', async () => {
    await expect(invoices().emitirLote([sale, { ...sale, puntoVenta: 0 }])).rejects.toThrow('Comprobante 2: El punto');
    expect(arca.requests).toHaveLength(0);
  });

  it('vacío no hace nada', async () => {
    expect(await invoices().emitirLote([])).toEqual([]);
  });
});

describe('consultar', () => {
  const asking = (result: object | undefined) =>
    invoices({ FECompConsultar: async () => Promise.resolve({ FECompConsultarResult: result }) }).consultar({
      numero: 7,
      puntoVenta: 4,
      tipo: 11,
    });

  it('uno que está', async () => {
    expect(
      await asking({
        ResultGet: {
          CbteFch: '20261201',
          CodAutorizacion: '75123456789012',
          DocNro: 0,
          DocTipo: 99,
          FchVto: '20261211',
          ImpTotal: 1500.5,
          MonId: 'PES',
        },
      }),
    ).toEqual({
      autorizacion: '75123456789012',
      documentoReceptor: { numero: '0', tipo: 99 },
      fecha: '2026-12-01',
      moneda: 'PES',
      numero: 7,
      puntoVenta: 4,
      tipo: 11,
      total: 1500.5,
      vencimiento: '2026-12-11',
    });
  });

  it('solo el 602 quiere decir que no está', async () => {
    expect(await asking({ Errors: { Err: [{ Code: 602, Msg: 'Sin resultados' }] } })).toBeUndefined();
    await expect(asking({ Errors: { Err: [{ Code: 501, Msg: 'x' }] } })).rejects.toMatchObject({
      codigo: 'ERROR_ARCA',
    });
    await expect(asking(undefined)).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
  });
});

it('los tipos: lo que ARCA no aprobaría no compila', () => {
  const { emitir } = invoices();
  // Nada de esto corre: lo controla el typecheck.
  const check = () => [
    // @ts-expect-error Una nota dice qué corrige.
    emitir({ ...sale, clase: 'nota de credito' }),
    // @ts-expect-error Un servicio lleva su período.
    emitir({ ...sale, concepto: 'servicios' }),
    // @ts-expect-error Una A va a alguien identificado.
    emitir({ items: [{ iva: 21, precio: 1 }], letra: 'A', preciosConIva: true, puntoVenta: 1 }),
    // @ts-expect-error Una emisión no se cancela.
    emitir(sale, { senal: AbortSignal.abort() }),
  ];

  expect(check).toBeTypeOf('function');
});
