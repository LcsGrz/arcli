import { describe, expect, it, vi } from 'vitest';

import type { VatBookIncompleteDetails } from '../../../modules/vat-book/vat-book';
import type { VatBookJson } from '../../../modules/vat-book/vat-book.presenter';
import { recordFromIssuedVoucher } from '../../../modules/vouchers/voucher-record.mapping';
import { ArcaVoucherHistoryGateway } from '../../../services/arca/arca-voucher-history.gateway';

import {
  CBTE_FILE,
  json,
  jsonError,
  libroIva,
  linesOf,
  neighbors,
  seed,
  useVatBookCommand,
  without,
  writtenFile,
} from './libro-iva.fixture';

/**
 * La B a consumidor final que se emitió fuera de ARCLI (o en otra máquina) y se trajo de ARCA: la ida y vuelta entera,
 * de la respuesta de FECompConsultar (DocTipo 99, DocNro 0) al registro guardado en SQLite y al Libro IVA de ese mes.
 * Lo de ARCA lo arma el gateway de verdad con `genericService` simulado; el comando no va a ARCA.
 */

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public create(): never {
      throw new Error('El Libro IVA no va a ARCA.');
    }
  },
}));

useVatBookCommand();

/** El cliente de ARCA que recibe el gateway: acá solo `genericService.call`. */
type GatewayArca = ConstructorParameters<typeof ArcaVoucherHistoryGateway>[0];

const CAE = '86000000000001';

/** Lo que contesta FECompConsultar por la B 3-1 a consumidor final del 10/11/2026: $ 1.000 + 21 %. */
const FE_COMP_CONSULTAR_ROW = {
  CbteDesde: 1,
  CbteFch: '20261110',
  CbteHasta: 1,
  CodAutorizacion: CAE,
  Concepto: 1,
  CondicionIVAReceptorId: 5,
  DocNro: 0,
  DocTipo: 99,
  EmisionTipo: 'CAE',
  FchVto: '20261120',
  ImpIVA: 210,
  ImpNeto: 1000,
  ImpOpEx: 0,
  ImpTotConc: 0,
  ImpTotal: 1210,
  ImpTrib: 0,
  Iva: { AlicIva: [{ BaseImp: 1000, Id: 5, Importe: 210 }] },
  MonCotiz: 1,
  MonId: 'PES',
  Resultado: 'A',
};

/** La B traída de ARCA como la guarda `consultar` (`recordOfDetail`). */
async function fromArca() {
  const call = vi.fn(async () => ({ FECompConsultarResult: { ResultGet: FE_COMP_CONSULTAR_ROW } }));
  const gateway = new ArcaVoucherHistoryGateway({ genericService: { call } } as unknown as GatewayArca);
  const voucher = await gateway.getVoucher(1, 3, 6);

  if (!voucher) {
    throw new Error('El gateway no leyó el comprobante.');
  }

  return recordFromIssuedVoucher(voucher, { puntoVenta: 3, tipo: 6 });
}

describe('arcli libro-iva: una B a consumidor final traída de ARCA', () => {
  it('queda guardada con tipo 99 y documento 0, y el mes sale completo con ella', async () => {
    const record = await fromArca();

    expect(record).toMatchObject({ receptorNumeroDocumento: '0', receptorTipoDocumento: 99 });

    if (!record) {
      return;
    }

    await seed([record, ...neighbors({ desde: 1, hasta: 1, puntoVenta: 3, tipo: 6 })]);

    const book = json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'));

    expect(book).toMatchObject({ comprobantes: { cantidad: 1 } });

    const [line] = linesOf(writtenFile(CBTE_FILE));

    // Campos 6 y 7 del diseño de registro: código de documento 99 y número 0 (cero con el 99, como pide ARCA).
    expect(line?.slice(56, 58)).toBe('99');
    expect(line?.slice(58, 78)).toBe('0'.repeat(20));
  });

  // Lo guardado antes del arreglo quedó sin el documento: lo que sugiere el libro (`consultar --arca`) lo vuelve a
  // traer, y guardarlo de nuevo con el mismo CAE completa lo que faltaba (`already-saved`, evento `completado`).
  it('una ya guardada sin el documento se destraba al volver a traerla con consultar --arca', async () => {
    const record = await fromArca();

    if (!record) {
      throw new Error('No se guarda lo traído de ARCA.');
    }

    const before = without(without(record, 'receptorTipoDocumento'), 'receptorNumeroDocumento');

    await seed([before, ...neighbors({ desde: 1, hasta: 1, puntoVenta: 3, tipo: 6 })]);

    const error = jsonError<VatBookIncompleteDetails>(await libroIva('--periodo', '11/2026', '--json'));

    expect(error.codigo).toBe('VAT_BOOK_INCOMPLETE');
    expect(error.detalles.noRepresentables).toEqual([
      expect.objectContaining({
        comando: expect.stringMatching(/^arcli consultar fb 1 --pv 3 --arca\b/),
        motivo: 'sin-dato-de-cabecera',
        numero: 1,
      }),
    ]);

    const [outcome] = await seed([record]);

    expect(outcome).toMatchObject({ kind: 'already-saved' });
    expect(json<VatBookJson>(await libroIva('--periodo', '11/2026', '--json'))).toMatchObject({
      comprobantes: { cantidad: 1 },
    });
  });
});
