import { describe, expect, it } from 'vitest';

import type { FECAEDetRequest } from '../../arca/services/wsfe/types.js';
import type { Arca } from '../../helpers/client.js';
import { toArcaDate, todayInArgentina } from '../../helpers/validation/dates.js';

/** Lo que tiene que cumplir ARCA, la simulada y la de testing: si una cambia, la otra deja de servir para probar. */
export function describeArca(name: string, open: () => Arca, puntoVenta: number): void {
  const serie = { puntoVenta, tipo: 11 };
  const sale = { items: [{ precio: 1500.5 }], letra: 'C', puntoVenta } as const;

  describe(name, () => {
    it('emite con el número que sigue, y lo emitido se consulta', async () => {
      const { facturas } = open();
      const last = await facturas.ultimoNumero(serie);
      const result = await facturas.emitir(sale);

      expect(result).toMatchObject({ cae: expect.stringMatching(/^\d{14}$/), estado: 'aprobado', numero: last + 1 });
      expect(await facturas.ultimoNumero(serie)).toBe(last + 1);
      expect(await facturas.consultar({ ...serie, numero: last + 1 })).toEqual({
        ...serie,
        autorizacion: result.estado === 'aprobado' ? result.cae : '',
        documentoReceptor: { numero: '0', tipo: 99 },
        fecha: result.comprobante.fecha,
        moneda: 'PES',
        numero: last + 1,
        total: 1500.5,
        vencimiento: result.estado === 'aprobado' ? result.vencimientoCae : '',
      });
    });

    it('anula lo emitido con una nota por el mismo total', async () => {
      const { facturas } = open();
      const { numero } = await facturas.emitir(sale);
      const nota = await facturas.prepararAnulacion({ ...serie, numero });

      expect(await facturas.emitir(nota)).toMatchObject({
        comprobante: { tipo: 13, total: 1500.5 },
        estado: 'aprobado',
      });
    });

    it('un número que todavía no existe no se encuentra', async () => {
      const { facturas } = open();

      expect(await facturas.consultar({ ...serie, numero: (await facturas.ultimoNumero(serie)) + 1000 })).toBe(
        undefined,
      );
    });

    /** Uno por cada cambio, con los números que siguen. */
    const request = async ({ facturas, servicios }: Arca, changes: readonly Partial<FECAEDetRequest>[]) => {
      const last = await facturas.ultimoNumero(serie);
      const { FECAESolicitarResult: answer } = await servicios.wsfe.FECAESolicitar({
        FeCAEReq: {
          FeCabReq: { CantReg: changes.length, CbteTipo: 11, PtoVta: puntoVenta },
          FeDetReq: {
            FECAEDetRequest: changes.map((change, index) => ({
              CbteDesde: last + 1 + index,
              CbteFch: toArcaDate(todayInArgentina(Date.now())),
              CbteHasta: last + 1 + index,
              Concepto: 1,
              CondicionIVAReceptorId: 5,
              DocNro: 0,
              DocTipo: 99,
              ImpIVA: 0,
              ImpNeto: 100,
              ImpOpEx: 0,
              ImpTotal: 100,
              ImpTotConc: 0,
              ImpTrib: 0,
              MonCotiz: 1,
              MonId: 'PES',
              ...change,
            })),
          },
        },
      });

      expect(await facturas.ultimoNumero(serie)).toBe(last);

      return {
        details: (answer?.FeDetResp?.FECAEDetResponse ?? []).map(({ Observaciones, Resultado }) => ({
          codes: Observaciones?.Obs.map(({ Code }) => Code) ?? [],
          result: Resultado,
        })),
        errors: answer?.Errors?.Err.map(({ Code }) => Code) ?? [],
      };
    };

    it.each<[string, Partial<FECAEDetRequest>]>([
      ['un número salteado', { CbteDesde: 99_999_999, CbteHasta: 99_999_999 }],
      ['una fecha fuera de plazo', { CbteFch: '20200101' }],
      ['uno sin fecha', { CbteFch: '' }],
    ])('rechaza %s en `Errors`, y no gasta el número', async (_name, change) => {
      expect(await request(open(), [change])).toEqual({ details: [{ codes: [], result: 'R' }], errors: [10016] });
    });

    it('rechaza un total que no es la suma en `Observaciones`, y sin motivo los que van detrás', async () => {
      expect(await request(open(), [{ ImpTotal: 101 }, {}])).toEqual({
        details: [
          { codes: [10048], result: 'R' },
          { codes: [], result: 'R' },
        ],
        errors: [],
      });
    });
  });
}
