import { describe, expect, it } from 'vitest';

import type { Arca } from '../../helpers/client.js';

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

    it.each([
      ['un número salteado', { skip: 5, total: 100 }, 10016],
      ['un total que no es la suma', { skip: 1, total: 101 }, 10048],
    ])('rechaza %s, y no gasta el número', async (_name, { skip, total }, code) => {
      const { facturas, servicios } = open();
      const last = await facturas.ultimoNumero(serie);
      const { FECAESolicitarResult: answer } = await servicios.wsfe.FECAESolicitar({
        FeCAEReq: {
          FeCabReq: { CantReg: 1, CbteTipo: 11, PtoVta: puntoVenta },
          FeDetReq: {
            FECAEDetRequest: [
              {
                CbteDesde: last + skip,
                CbteHasta: last + skip,
                Concepto: 1,
                CondicionIVAReceptorId: 5,
                DocNro: 0,
                DocTipo: 99,
                ImpIVA: 0,
                ImpNeto: 100,
                ImpOpEx: 0,
                ImpTotal: total,
                ImpTotConc: 0,
                ImpTrib: 0,
                MonCotiz: 1,
                MonId: 'PES',
              },
            ],
          },
        },
      });
      const [detail] = answer?.FeDetResp?.FECAEDetResponse ?? [];

      expect(detail?.Resultado).toBe('R');
      expect(detail?.Observaciones?.Obs.map(({ Code }) => Code)).toContain(code);
      expect(await facturas.ultimoNumero(serie)).toBe(last);
    });
  });
}
