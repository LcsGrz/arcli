import { describe, expect, it } from 'vitest';

import type { ClsFEXRequest } from '../../arca/services/wsfex/types.js';
import type { Arca } from '../../helpers/client.js';
import type { VentaExportacion } from '../../helpers/exports/types.js';
import { addDays, toArcaDate, todayInArgentina } from '../../helpers/validation/dates.js';

const today = (): string => todayInArgentina(Date.now());

/** Lo mismo que `describeArca`, para exportación. */
export function describeExports(name: string, open: () => Arca, puntoVenta: number): void {
  const serie = { puntoVenta, tipo: 19 };
  const base = {
    cliente: { domicilio: 'Rua 1, San Pablo', idImpositivo: 'X-1', nombre: 'Cliente de prueba' },
    exporta: 'servicios',
    formaPago: 'Transferencia',
    items: [{ cantidad: 2, descripcion: 'Horas', descuento: { importe: 10 }, precio: 50.125 }],
    moneda: { codigo: 'PES', cotizacion: 1 },
    pais: 203,
    puntoVenta,
  } as const;
  const sale = (): VentaExportacion => ({ ...base, fechaPago: addDays(today(), 5) });

  describe(name, () => {
    it('emite, consulta, repite sin duplicar, suma una nota de débito y anula', async () => {
      const { exportacion, servicios } = open();
      const last = await exportacion.ultimoNumero(serie);
      const result = await exportacion.emitir(sale());

      expect(result).toMatchObject({ cae: expect.stringMatching(/^\d{14}$/), estado: 'aprobado', numero: last + 1 });
      expect(await exportacion.consultar({ ...serie, numero: last + 1 })).toMatchObject({
        autorizacion: result.estado === 'aprobado' ? result.cae : '',
        cliente: 'Cliente de prueba',
        fecha: today(),
        idSolicitud: result.solicitud.id,
        moneda: 'PES',
        pais: 203,
        total: 90.25,
      });

      const again = await exportacion.emitir(sale(), { solicitud: result.solicitud });

      expect(again).toEqual(result);
      expect(await exportacion.ultimoNumero(serie)).toBe(last + 1);

      const other = { ...base, fechaPago: addDays(today(), 5), items: [{ descripcion: 'Otra', precio: 7 }] };

      expect(await exportacion.emitir(other, { solicitud: result.solicitud })).toMatchObject({
        error: { codigo: 'SOLICITUD_USADA' },
        estado: 'dudoso',
      });

      // Reconoce el ID antes de mirar lo demás: repetir una dudosa días después no la rechaza por la fecha.
      const { FEXAuthorizeResult: late } = await servicios.wsfex.FEXAuthorize({
        Cmp: {
          Cbte_nro: last + 1,
          Cbte_Tipo: 19,
          Cliente: 'Otro',
          Cuit_pais_cliente: 0,
          Domicilio_cliente: 'Rua 1',
          Dst_cmp: 203,
          Fecha_cbte: '20200101',
          Id: result.solicitud.id,
          Idioma_cbte: 1,
          Imp_total: 1,
          Items: {},
          Moneda_ctz: 1,
          Moneda_Id: 'PES',
          Punto_vta: puntoVenta,
          Tipo_expo: 2,
        },
      });

      expect(late?.FEXResultAuth).toMatchObject({ Cbte_nro: last + 1, Reproceso: 'S', Resultado: 'A' });

      const nota = { ...base, asociado: { ...serie, numero: last + 1 } } as const;

      expect(await exportacion.emitir({ ...nota, clase: 'nota de debito' })).toMatchObject({
        comprobante: { tipo: 20, total: 90.25 },
        estado: 'aprobado',
      });

      const anulacion = await exportacion.prepararAnulacion({ ...serie, numero: last + 1 });
      const anulada = await exportacion.emitir(anulacion);

      expect(anulacion).toEqual({
        ...nota,
        clase: 'nota de credito',
        idioma: 'español',
        items: [{ ...base.items[0], unidad: 7 }],
      });
      expect(anulada).toMatchObject({ comprobante: { tipo: 21, total: 90.25 }, estado: 'aprobado' });

      // Anular la nota de crédito es una de débito sobre la factura.
      const vuelta = await exportacion.prepararAnulacion(
        { ...serie, numero: anulada.numero, tipo: 21 },
        { importe: 5 },
      );

      expect(vuelta).toMatchObject({ asociado: { ...serie, numero: last + 1 }, clase: 'nota de debito' });
      expect(await exportacion.emitir(vuelta)).toMatchObject({
        comprobante: { tipo: 20, total: 5 },
        estado: 'aprobado',
      });
    });

    it('un número que todavía no existe no se encuentra', async () => {
      const { exportacion } = open();
      const numero = (await exportacion.ultimoNumero(serie)) + 1000;

      expect(await exportacion.consultar({ ...serie, numero })).toBeUndefined();
    });

    it.each<[string, Partial<ClsFEXRequest>, number]>([
      ['un número salteado', { Cbte_nro: 99_999_999 }, 1535],
      ['una fecha fuera de plazo', { Fecha_cbte: '20200101' }, 1500],
      ['un total que no es la suma', { Imp_total: 101 }, 1610],
    ])('rechaza %s', async (_name, change, code) => {
      const { exportacion, servicios } = open();
      const last = await exportacion.ultimoNumero(serie);
      const { FEXGetLast_IDResult: id } = await servicios.wsfex.FEXGetLast_ID();
      const { FEXAuthorizeResult: answer } = await servicios.wsfex.FEXAuthorize({
        Cmp: {
          Cbte_nro: last + 1,
          Cbte_Tipo: 19,
          Cliente: 'Cliente de prueba',
          Cuit_pais_cliente: 0,
          Domicilio_cliente: 'Rua 1',
          Dst_cmp: 203,
          Fecha_cbte: toArcaDate(today()),
          Fecha_pago: toArcaDate(addDays(today(), 5)),
          Forma_pago: 'Transferencia',
          Id: (id?.FEXResultGet?.Id ?? 0) + 1,
          Id_impositivo: 'X-1',
          Idioma_cbte: 1,
          Imp_total: 100,
          Items: {
            Item: [
              {
                Pro_bonificacion: 0,
                Pro_ds: 'Horas',
                Pro_precio_uni: 100,
                Pro_qty: 1,
                Pro_total_item: 100,
                Pro_umed: 7,
              },
            ],
          },
          Moneda_ctz: 1,
          Moneda_Id: 'PES',
          Permiso_existente: '',
          Punto_vta: puntoVenta,
          Tipo_expo: 2,
          ...change,
        },
      });

      expect({ cae: answer?.FEXResultAuth?.Cae, code: answer?.FEXErr?.ErrCode }).toEqual({ cae: undefined, code });
      expect(await exportacion.ultimoNumero(serie)).toBe(last);
    });
  });
}
