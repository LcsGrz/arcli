import { generateInvoicePdf } from '@arcli/pdf';
import { describe, expect, it } from 'vitest';

import { readPdf } from '../../../../packages/pdf/src/__tests__/read-pdf';
import type { BillingExecutionResult } from '../../billing/billing.types.internal';
import type { UnnumberedVoucherRequest } from '../../billing/voucher-request';
import { getVoucherKindByShortcut, VOUCHER_KIND_MAP } from '../../catalog/voucher-kind-map';
import { PdfError } from '../pdf.errors';
import { mapBillingResultToPdfData } from '../pdf-data.mapper';
import { canHavePdf, planEmissionConfirmation, resolvePdfAfterConfirmation, resolvePdfDecision } from '../pdf-decision';
import { buildPdfFileName } from '../pdf-file-name';
import { listMissingIssuerKeys, resolvePdfIssuer } from '../pdf-issuer';

const ISSUER_CONFIG = {
  cuit: '20123456786',
  emisor: { domicilio: 'Calle 123, CABA', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
};

function createResult(
  shortcut: string,
  payload: Partial<UnnumberedVoucherRequest>,
  overrides: Partial<BillingExecutionResult> = {},
): BillingExecutionResult {
  const voucherKind = getVoucherKindByShortcut(shortcut);

  if (!voucherKind) {
    throw new Error(`Atajo desconocido: ${shortcut}`);
  }

  return {
    dryRun: false,
    environment: 'testing',
    payload: {
      CantReg: 1,
      CbteFch: '20261003',
      CbteTipo: voucherKind.arcaType,
      Concepto: 2,
      CondicionIVAReceptorId: 5,
      DocNro: 0,
      DocTipo: 99,
      ImpIVA: 0,
      ImpNeto: 0,
      ImpOpEx: 0,
      ImpTotConc: 0,
      ImpTotal: 0,
      ImpTrib: 0,
      MonCotiz: 1,
      MonId: 'PES',
      PtoVta: 3,
      ...payload,
    },
    response: {
      arcaNumber: 125,
      cae: '76123456789012',
      caeVencimiento: '20261013',
      errors: [],
      events: [],
      observaciones: [],
      observacion: null,
      raw: {
        cae: '76123456789012',
        caeFchVto: '20261013',
        response: { FeDetResp: { FECAEDetResponse: [{ CbteDesde: 125 }] } },
      },
      resultado: 'A',
      suggestions: [],
      status: 'aprobado',
    },
    voucherKind,
    ...overrides,
  };
}

describe('resolvePdfDecision', () => {
  it('lets the flag win over the config', () => {
    expect(resolvePdfDecision({ flag: true, interactive: false, mode: 'nunca' })).toBe('generar');
    expect(resolvePdfDecision({ flag: false, interactive: true, mode: 'siempre' })).toBe('omitir');
  });

  it('asks only when someone can answer', () => {
    expect(resolvePdfDecision({ interactive: true })).toBe('preguntar');
    expect(resolvePdfDecision({ interactive: false })).toBe('omitir');
    expect(resolvePdfDecision({ interactive: false, mode: 'siempre' })).toBe('generar');
    expect(resolvePdfDecision({ interactive: true, mode: 'nunca' })).toBe('omitir');
  });
});

describe('planEmissionConfirmation', () => {
  it('offers the PDF option whatever the config says', () => {
    expect(planEmissionConfirmation({ flags: [undefined] })).toEqual({ initial: 'emitir', offerPdf: true });
    expect(planEmissionConfirmation({ flags: [undefined], mode: 'preguntar' })).toEqual({
      initial: 'emitir',
      offerPdf: true,
    });
    expect(planEmissionConfirmation({ flags: [undefined], mode: 'nunca' })).toEqual({
      initial: 'emitir',
      offerPdf: true,
    });
  });

  it('starts on the PDF option with `siempre`', () => {
    expect(planEmissionConfirmation({ flags: [undefined], mode: 'siempre' })).toEqual({
      initial: 'emitir-con-pdf',
      offerPdf: true,
    });
  });

  it('only asks to emit when a flag already decided the PDF', () => {
    expect(planEmissionConfirmation({ flags: [true], mode: 'siempre' })).toEqual({
      initial: 'emitir',
      offerPdf: false,
    });
    expect(planEmissionConfirmation({ flags: [false], mode: 'nunca' })).toEqual({ initial: 'emitir', offerPdf: false });
  });

  it('offers the option in a batch when some voucher has no decision', () => {
    expect(planEmissionConfirmation({ flags: [true, undefined] }).offerPdf).toBe(true);
    expect(planEmissionConfirmation({ flags: [true, false] }).offerPdf).toBe(false);
  });
});

describe('resolvePdfAfterConfirmation', () => {
  it('lets the flag win and otherwise follows the choice', () => {
    expect(resolvePdfAfterConfirmation(false, 'emitir-con-pdf')).toBe(false);
    expect(resolvePdfAfterConfirmation(true, 'emitir')).toBe(true);
    expect(resolvePdfAfterConfirmation(undefined, 'emitir-con-pdf')).toBe(true);
    expect(resolvePdfAfterConfirmation(undefined, 'emitir')).toBe(false);
  });
});

describe('canHavePdf', () => {
  it('requires a real emission with CAE', () => {
    expect(canHavePdf(createResult('fc', {}))).toBe(true);
    expect(canHavePdf(createResult('fc', {}, { dryRun: true }))).toBe(false);

    const rejected = createResult('fc', {});

    expect(canHavePdf({ ...rejected, response: { ...rejected.response, cae: null, status: 'rechazado' } })).toBe(false);
  });
});

describe('buildPdfFileName', () => {
  it('pads point of sale and number', () => {
    const kind = getVoucherKindByShortcut('fc');
    const note = getVoucherKindByShortcut('ncea');

    expect(kind && buildPdfFileName(kind, 3, 125)).toBe('factura-c_0003-00000125.pdf');
    expect(note && buildPdfFileName(note, 12, 7)).toBe('nota-credito-electronica-a_0012-00000007.pdf');
  });

  it('names a recibo C', () => {
    const recibo = getVoucherKindByShortcut('rc');

    expect(recibo && buildPdfFileName(recibo, 1, 99)).toBe('recibo-c_0001-00000099.pdf');
  });
});

describe('resolvePdfIssuer', () => {
  it('lists the missing keys with the commands to set them', () => {
    expect(listMissingIssuerKeys({ emisor: {} })).toEqual([
      'cuit',
      'emisor.razonSocial',
      'emisor.domicilio',
      'emisor.inicioActividades',
    ]);

    try {
      resolvePdfIssuer({ cuit: '20123456786', emisor: { razonSocial: 'X' } }, 'c');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PdfError);
      expect((error as PdfError).code).toBe('PDF_ISSUER_INCOMPLETE');
      expect((error as PdfError).suggestion).toContain('arcli config establecer emisor.domicilio');
    }
  });

  it('derives the IVA condition from the letter and leaves IIBB blank when missing', () => {
    expect(resolvePdfIssuer(ISSUER_CONFIG, 'c')).toMatchObject({
      condicionIva: 'Responsable Monotributo',
      iibb: '-',
    });
    expect(resolvePdfIssuer({ ...ISSUER_CONFIG, emisor: { ...ISSUER_CONFIG.emisor, iibb: 'Exento' } }, 'c').iibb).toBe(
      'Exento',
    );
    expect(resolvePdfIssuer(ISSUER_CONFIG, 'a').condicionIva).toBe('Responsable Inscripto');
    expect(
      resolvePdfIssuer({ ...ISSUER_CONFIG, emisor: { ...ISSUER_CONFIG.emisor, condicionIva: 'sujeto-exento' } }, 'c')
        .condicionIva,
    ).toBe('Sujeto Exento');
  });
});

describe('mapBillingResultToPdfData', () => {
  const issuer = resolvePdfIssuer(ISSUER_CONFIG, 'c');

  it('maps a factura C to a single line with the total', () => {
    const data = mapBillingResultToPdfData(createResult('fc', { ImpNeto: 150000, ImpTotal: 150000 }), issuer, {
      condicionVenta: 'Otros medios de pago electrónico',
      descripcion: 'Servicios de septiembre',
    });

    expect(data).toMatchObject({
      cae: '76123456789012',
      cbteDesde: 125,
      cbteLetra: 'C',
      cbteTipo: 11,
      condicionVenta: 'Otros medios de pago electrónico',
      importeNetoGravado: 150000,
      importeTotal: 150000,
      items: [{ descripcion: 'Servicios de septiembre', subtotal: 150000 }],
      receptor: { documentoNro: '-', documentoTipo: 'Documento', domicilio: '-', razonSocial: 'Consumidor Final' },
    });
    expect(data.iva).toBeUndefined();
    expect(data.cbteDescripcion).toBeUndefined();
  });

  it('prints a single dash for an unidentified consumer without document nor address', () => {
    const data = mapBillingResultToPdfData(createResult('fc', { ImpNeto: 1000, ImpTotal: 1000 }), issuer, {
      receptorDomicilio: '   ',
    });

    // La plantilla pone "- -" si el domicilio llega vacio: siempre se manda un valor.
    expect(data.receptor).toEqual({
      condicionIva: 'Consumidor Final',
      documentoNro: '-',
      documentoTipo: 'Documento',
      domicilio: '-',
      razonSocial: 'Consumidor Final',
    });
  });

  it('prints a single dash for a recibo C to an unidentified consumer', () => {
    const data = mapBillingResultToPdfData(createResult('rc', { ImpNeto: 1000, ImpTotal: 1000 }), issuer);

    expect(data.receptor).toMatchObject({ documentoNro: '-', domicilio: '-', razonSocial: 'Consumidor Final' });
  });

  it('prints a single dash for an identified receiver without name nor address', () => {
    const data = mapBillingResultToPdfData(
      createResult('fc', { CondicionIVAReceptorId: 6, DocNro: 20111111112, DocTipo: 80, ImpTotal: 1000 }),
      issuer,
    );

    expect(data.receptor).toMatchObject({
      documentoNro: '20111111112',
      documentoTipo: 'CUIT',
      domicilio: '-',
      razonSocial: '-',
    });
  });

  it('keeps the document of an identified consumer', () => {
    const data = mapBillingResultToPdfData(
      createResult('fc', { DocNro: 30111222, DocTipo: 96, ImpTotal: 1000 }),
      issuer,
      { receptorDomicilio: ' Calle Falsa 123 ', receptorNombre: 'Juan Pérez' },
    );

    expect(data.receptor).toMatchObject({
      documentoNro: '30111222',
      documentoTipo: 'DNI',
      domicilio: 'Calle Falsa 123',
      razonSocial: 'Juan Pérez',
    });
  });

  it('titles a recibo C and keeps ARCA type 15 for the QR', () => {
    const data = mapBillingResultToPdfData(createResult('rc', { ImpNeto: 150000, ImpTotal: 150000 }), issuer);

    expect(data).toMatchObject({ cbteDescripcion: 'RECIBO', cbteLetra: 'C', cbteTipo: 15 });
    expect(data.iva).toBeUndefined();
  });

  it('titles a recibo A with its IVA (type 4) and a recibo B (type 9)', () => {
    const ra = mapBillingResultToPdfData(
      createResult('ra', {
        ImpIVA: 210,
        ImpNeto: 1000,
        ImpTotal: 1210,
        Iva: [{ BaseImp: 1000, Id: 5, Importe: 210 }],
      }),
      issuer,
    );
    const rb = mapBillingResultToPdfData(createResult('rb', { ImpIVA: 210, ImpNeto: 1000, ImpTotal: 1210 }), issuer);

    expect(ra).toMatchObject({
      cbteDescripcion: 'RECIBO',
      cbteLetra: 'A',
      cbteTipo: 4,
      iva: [{ id: 5, importe: 210 }],
    });
    expect(ra.iva).toHaveLength(1);
    expect(rb).toMatchObject({ cbteDescripcion: 'RECIBO', cbteLetra: 'B', cbteTipo: 9 });
    expect(buildPdfFileName(VOUCHER_KIND_MAP.ra, 3, 4)).toBe('recibo-a_0003-00000004.pdf');
  });

  it('prints a known sale condition by its name, and a free text as is', () => {
    const fc = createResult('fc', { ImpNeto: 1000, ImpTotal: 1000 });

    expect(mapBillingResultToPdfData(fc, issuer, { condicionVenta: 'cuenta-corriente' }).condicionVenta).toBe(
      'Cuenta Corriente',
    );
    expect(mapBillingResultToPdfData(fc, issuer, { condicionVenta: 'Billetera virtual' }).condicionVenta).toBe(
      'Billetera virtual',
    );
    expect(mapBillingResultToPdfData(fc, issuer).condicionVenta).toBeUndefined();
  });

  it('maps one line per IVA rate plus exempt in a factura A', () => {
    const data = mapBillingResultToPdfData(
      createResult('fa', {
        CondicionIVAReceptorId: 1,
        DocNro: 30712345671,
        DocTipo: 80,
        ImpIVA: 262.5,
        ImpNeto: 1500,
        ImpOpEx: 100,
        ImpTotal: 1862.5,
        Iva: [
          { BaseImp: 1000, Id: 5, Importe: 210 },
          { BaseImp: 500, Id: 4, Importe: 52.5 },
        ],
      }),
      issuer,
      { receptorDomicilio: 'Calle Falsa 123', receptorNombre: 'Cliente SA' },
    );

    expect(data.items).toEqual([
      expect.objectContaining({ alicuotaIva: 21, descripcion: 'Según detalle', subtotal: 1000 }),
      expect.objectContaining({ alicuotaIva: 10.5, subtotal: 500 }),
      expect.objectContaining({ descripcion: 'Según detalle (exento)', subtotal: 100 }),
    ]);
    expect(data.iva).toEqual([
      { descripcion: '21%', id: 5, importe: 210 },
      { descripcion: '10,5%', id: 4, importe: 52.5 },
    ]);
    expect(data.receptor).toEqual({
      condicionIva: 'Responsable Inscripto',
      documentoNro: '30712345671',
      documentoTipo: 'CUIT',
      domicilio: 'Calle Falsa 123',
      razonSocial: 'Cliente SA',
    });
  });

  it('includes the associated voucher of a credit note', () => {
    const data = mapBillingResultToPdfData(
      createResult('ncc', {
        CbtesAsoc: [{ CbteFch: '20261001', Cuit: '20123456786', Nro: 120, PtoVta: 3, Tipo: 11 }],
        ImpTotal: 500,
      }),
      issuer,
    );

    expect(data.cbtesAsociados).toEqual([{ fecha: '20261001', numero: 120, puntoVenta: 3, tipo: 11 }]);
  });

  it.each(['nca', 'ndb', 'ncc'])(
    'la %s por período lleva desde y hasta cuándo, sin comprobante asociado',
    (shortcut) => {
      const data = mapBillingResultToPdfData(
        createResult(shortcut, { ImpTotal: 500, PeriodoAsoc: { FchDesde: '20261001', FchHasta: '20261031' } }),
        issuer,
      );

      expect(data.periodoAsociado).toEqual({ desde: '20261001', hasta: '20261031' });
      expect(data.cbtesAsociados).toBeUndefined();
    },
  );

  it('una alícuota que ARCLI no conoce lleva su código en la descripción, no un porcentaje inventado', () => {
    const data = mapBillingResultToPdfData(
      createResult('fa', { ImpNeto: 100, ImpTotal: 107, Iva: [{ BaseImp: 100, Id: 77, Importe: 7 }] }),
      issuer,
    );

    expect(data.iva).toEqual([{ descripcion: 'código 77', id: 77, importe: 7 }]);
  });

  it('fails without CAE or voucher number', () => {
    const result = createResult('fc', { ImpTotal: 100 });

    expect(() => mapBillingResultToPdfData({ ...result, response: { ...result.response, cae: null } }, issuer)).toThrow(
      /no tiene CAE/,
    );
    expect(() =>
      mapBillingResultToPdfData(
        { ...result, response: { ...result.response, arcaNumber: undefined, raw: null } },
        issuer,
      ),
    ).toThrow(/número del comprobante/);
  });

  it('shows IVA-included amounts in a factura B', () => {
    const data = mapBillingResultToPdfData(
      createResult('fb', {
        ImpIVA: 26250,
        ImpNeto: 125000,
        ImpOpEx: 100,
        ImpTotal: 151350,
        Iva: [{ BaseImp: 125000, Id: 5, Importe: 26250 }],
      }),
      issuer,
    );

    expect(data.items).toEqual([
      expect.objectContaining({ alicuotaIva: undefined, subtotal: 151250 }),
      expect.objectContaining({ descripcion: 'Según detalle (exento)', subtotal: 100 }),
    ]);
    expect(data.importeNetoGravado).toBe(151350);
  });
});

describe('leyendas obligatorias en el PDF', () => {
  const issuer = resolvePdfIssuer(ISSUER_CONFIG, 'b');

  /** Todos los atajos de una letra: facturas, notas, recibos y FCE. */
  const shortcutsOf = (letter: string) =>
    Object.entries(VOUCHER_KIND_MAP).flatMap(([shortcut, kind]) => (kind.letter === letter ? [shortcut] : []));
  const legendsOf = (shortcut: string, payload: Parameters<typeof createResult>[1] = {}) => {
    const { leyendas, observaciones, transparenciaFiscal } = mapBillingResultToPdfData(
      createResult(shortcut, { ImpIVA: 1735.54, ImpNeto: 8264.46, ImpTotal: 10000, ...payload }),
      issuer,
    );

    return { leyendas, observaciones, transparenciaFiscal };
  };

  it('toda la clase B lleva la transparencia fiscal (RG 5614), con el IVA contenido y sin observaciones', () => {
    const shortcuts = shortcutsOf('b');

    expect(shortcuts.length).toBeGreaterThan(0);

    for (const shortcut of shortcuts) {
      expect(legendsOf(shortcut)).toEqual({
        transparenciaFiscal: { ivaContenido: 1735.54, otrosImpuestosNacionalesIndirectos: 0 },
      });
    }
  });

  it.each([6, 13, 16])(
    'toda la clase A a la condición de monotributo %i lleva la leyenda de la RG 5003',
    (condition) => {
      for (const shortcut of shortcutsOf('a')) {
        expect(legendsOf(shortcut, { CondicionIVAReceptorId: condition })).toEqual({
          leyendas: [
            'El crédito fiscal discriminado en el presente comprobante, sólo podrá ser computado a efectos del Régimen de Sostenimiento e Inclusión Fiscal para Pequeños Contribuyentes de la Ley Nº 27.618',
          ],
        });
      }
    },
  );

  it('una A a un responsable inscripto y toda la clase C no llevan ninguna', () => {
    for (const shortcut of [...shortcutsOf('a'), ...shortcutsOf('c')]) {
      expect(legendsOf(shortcut, { CondicionIVAReceptorId: 1 })).toEqual({});
    }
  });

  it.each([
    ['PES', '$'],
    ['DOL', 'US$'],
    ['002', 'US$'],
    ['060', 'EUR'],
    ['009', 'CHF'],
    // El oro no tiene código ISO en la lista de ARCLI.
    ['049', '049'],
  ])('en la moneda %s, los importes de la transparencia salen en %s', async (MonId, symbol) => {
    const invoice = createResult('fb', { ImpIVA: 1735.54, ImpNeto: 8264.46, ImpTotal: 10000, MonCotiz: 1000, MonId });
    const { texts } = readPdf(await generateInvoicePdf(mapBillingResultToPdfData(invoice, issuer)));

    expect(texts.map((entry) => entry.text)).toEqual(
      expect.arrayContaining([
        `IVA Contenido: ${symbol} 1.735,54`,
        `Otros Impuestos Nacionales Indirectos: ${symbol} 0,00`,
      ]),
    );
  });
});
