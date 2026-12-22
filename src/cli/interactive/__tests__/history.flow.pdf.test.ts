import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { LocalDataError } from '../../../modules/local-data/local-data-error';
import type { InvoicePdfData } from '../../../modules/pdf/pdf.types';
import type { IssuedVoucher } from '../../../modules/vouchers/voucher-history';
import { issuerExtras } from '../../../modules/vouchers/voucher-record-issuer';
import type { StoredVoucherRecord } from '../../../modules/vouchers/voucher-record-store';
import { PdfPlugin } from '../../../services/pdf/pdf-plugin';
import { at } from '../../../testing/indices';
import { memoryVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { runHistoryFlow } from '../history.flow';

import {
  arcaHistory,
  createLocalFirstSession,
  CUIT,
  issuedInvoice,
  localData,
  storedEmittedInvoice,
  storedInvoice,
  useTerminalCapture,
} from './local-first.fixture';
import { createScript, type ScriptedAnswer } from './script';

/*
 * Consultas > Mis comprobantes: el PDF del comprobante que se está viendo. Después del detalle se pregunta, con los
 * textos de la pregunta que ya existe al emitir, y se vuelve a la lista.
 */

/** La pregunta propuesta, en un solo lugar: la de siempre del PDF. */
const PDF_QUESTION = /¿Generamos el PDF/;
const MAKE_PDF = 'Sí, generar el PDF';
const NO_PDF = 'No';

let script = createScript([]);

vi.mock('../prompts', async () => {
  const { BACK: back } = await vi.importActual<typeof import('../../../modules/interactive/wizard')>(
    '../../../modules/interactive/wizard',
  );

  return {
    askText: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    askTextStep: (...args: Parameters<typeof script.askTextStep>) => script.askTextStep(...args),
    chooseOrTypeStep: (...args: Parameters<typeof script.chooseOrTypeStep>) => script.chooseOrTypeStep(...args),
    chooseStep: (...args: Parameters<typeof script.chooseStep>) => script.chooseStep(...args),
    chooseStepWhileLoading: (...args: Parameters<typeof script.chooseStepWhileLoading>) =>
      script.chooseStepWhileLoading(...args),
    // La confirmación es una lista de dos botones, y Esc es "No".
    confirm: async (message: string, yes: string, no = 'Cancelar') => {
      const answer = await script.chooseStep(message, [
        { name: yes, value: true },
        { name: no, value: false },
      ]);

      return answer !== back && answer;
    },
    eraseLastAnswer: () => undefined,
    fitPageSize: () => 12,
    isPromptCancellation: () => false,
  };
});
vi.mock('../../../services/data', async (original) =>
  (await import('./local-first.fixture')).withLocalData(await original()),
);
vi.mock('ora', async () => (await import('./fake-ora')).fakeOra());

const terminal = useTerminalCapture();

const ISSUER = { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Empresa de Prueba SA' };
const INVOICES = [1, 2, 3].map((number) => issuedInvoice(number));

/** Lo guardado al emitir, con todo lo que lleva el PDF: no falta nada para preguntar. */
const EMITTED = INVOICES.map((invoice) => ({
  ...storedEmittedInvoice(invoice),
  condicionVenta: 'contado',
  descripcion: `Servicios del comprobante ${invoice.number}`,
  extras: issuerExtras(ISSUER),
  receptorDomicilio: 'Calle Falsa 123',
  receptorNombre: 'Cliente de Prueba SA',
}));

let drawn: InvoicePdfData[] = [];

const pdfFolder = () => join(String(process.env.ARCLI_CONFIG_DIR), 'pdf');
const savedPdfs = () =>
  existsSync(pdfFolder())
    ? readdirSync(pdfFolder(), { encoding: 'utf8', recursive: true })
        .filter((path) => path.endsWith('.pdf'))
        .map((path) => path.replaceAll('\\', '/'))
    : [];

beforeEach(() => {
  drawn = [];
  vi.spyOn(PdfPlugin.prototype, 'getStatus').mockReturnValue({ installed: true } as never);
  vi.spyOn(PdfPlugin.prototype, 'load').mockReturnValue({
    render: async (data) => {
      drawn.push(data);

      return new Uint8Array([1]);
    },
  });
});

afterEach(() => {
  expect(script.remaining()).toBe(0);
});

interface ViewOptions {
  readonly faults?: Parameters<typeof memoryVoucherRecordStore>[1];
  /** Lo guardado en esta computadora: por defecto, todo lo que lleva el PDF. */
  readonly saved?: readonly StoredVoucherRecord[];
  readonly steps?: ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;
}

/** Mira la factura C 2, contesta la pregunta del PDF (y las que sigan, `steps`) y vuelve de la lista. */
async function viewSecondInvoice(answer: string, { faults, saved = EMITTED, steps = [] }: ViewOptions = {}) {
  const gateway = arcaHistory(INVOICES);
  const session = createLocalFirstSession('produccion', gateway, {
    config: { emisor: ISSUER, pdfCarpeta: pdfFolder() },
  });
  const store = memoryVoucherRecordStore(saved, faults);

  localData.store = () => store;
  script = createScript([
    [/Qué comprobantes querés consultar/, 'Factura C'],
    [/Qué factura C querés ver/, '00003-00000002'],
    [PDF_QUESTION, answer],
    ...steps,
    [/Qué factura C querés ver/, BACK],
  ]);

  await runHistoryFlow(session);

  return { gateway, session, store };
}

describe('Mis comprobantes: el PDF del que se está viendo', () => {
  it('lo genera con lo guardado, sin emitir ni pedirlo a ARCA, dice dónde quedó y vuelve a la lista', async () => {
    const { gateway, session } = await viewSecondInvoice(MAKE_PDF);

    expect(drawn).toHaveLength(1);
    expect(at(drawn, 0)).toMatchObject({
      cae: at(INVOICES, 1).cae,
      cbteDesde: 2,
      emisor: { razonSocial: ISSUER.razonSocial },
      receptor: { domicilio: 'Calle Falsa 123', razonSocial: 'Cliente de Prueba SA' },
    });
    expect(at(at(drawn, 0).items, 0).descripcion).toBe('Servicios del comprobante 2');
    expect(savedPdfs()).toEqual([`${CUIT}/factura-c_0003-00000002.pdf`]);
    expect(terminal.text()).toContain('PDF guardado en');
    expect(gateway.getVoucher).not.toHaveBeenCalled();
    expect(session.billingGateway.createVoucher).not.toHaveBeenCalled();
  });

  it('con "No" vuelve a la lista sin generarlo', async () => {
    await viewSecondInvoice(NO_PDF);

    expect(terminal.text()).toContain(at(INVOICES, 1).cae);
    expect(drawn).toEqual([]);
    expect(savedPdfs()).toEqual([]);
  });

  it('pregunta solo lo que falta, como al emitir, y no lo guarda', async () => {
    const saved = EMITTED.map((record) => ({
      ...record,
      descripcion: undefined,
      receptorDomicilio: undefined,
      receptorNumeroDocumento: '30111222',
      receptorTipoDocumento: 96,
    }));
    const { store } = await viewSecondInvoice(MAKE_PDF, {
      saved,
      steps: [
        [/^Descripción del comprobante/, 'Lo escrito ahora'],
        [/^Domicilio del receptor/, 'Avenida Nueva 456'],
      ],
    });

    expect(at(drawn, 0).receptor).toMatchObject({
      domicilio: 'Avenida Nueva 456',
      razonSocial: 'Cliente de Prueba SA',
    });
    expect(at(at(drawn, 0).items, 0).descripcion).toBe('Lo escrito ahora');
    expect(await store.findByNumber({ numero: 2, puntoVenta: 3, tipo: 11 })).toEqual(at(saved, 1));
  });

  // Traído de ARCA: no se sabe la descripción ni la condición de venta. El nombre y el domicilio, a consumidor final sin
  // identificar, no faltan.
  it('de uno que vino de ARCA pregunta también la condición de venta', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      saved: INVOICES.map((invoice) => storedInvoice({ ...invoice, caeExpiration: '20261115' })),
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, 'Cheque'],
      ],
    });

    expect(at(drawn, 0)).toMatchObject({ condicionVenta: 'Cheque', receptor: { razonSocial: 'Consumidor Final' } });
  });

  it('si no se puede leer lo guardado, lo dice antes de volver a preguntar', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      faults: { findByNumber: new LocalDataError('unavailable', 'falla de prueba') },
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, 'Cheque'],
      ],
    });

    expect(terminal.text()).toContain('No se pudieron leer los datos guardados en esta computadora');
    expect(drawn).toHaveLength(1);
  });

  it.each<[string, Partial<IssuedVoucher>, RegExp]>([
    ['con otros tributos', { taxesAmount: 50 }, /otros tributos.* \$ 50\./],
    ['con CAEA', { emissionType: 'CAEA' }, /CAEA/],
  ])('uno %s: no ofrece el PDF y dice por qué', async (_name, fields, reason) => {
    script = createScript([
      [/Qué comprobantes querés consultar/, 'Factura C'],
      [/Qué factura C querés ver/, '00003-00000002'],
      [/Qué factura C querés ver/, BACK],
    ]);

    await runHistoryFlow(
      createLocalFirstSession('produccion', arcaHistory(INVOICES.map((invoice) => ({ ...invoice, ...fields }))), {
        config: { emisor: ISSUER, pdfCarpeta: pdfFolder() },
      }),
    );

    expect(terminal.text()).toMatch(reason);
    expect(drawn).toEqual([]);
  });

  it('Esc en una pregunta vuelve a la lista sin generarlo', async () => {
    await viewSecondInvoice(MAKE_PDF, {
      saved: INVOICES.map((invoice) => storedInvoice(invoice)),
      steps: [
        [/^Descripción del comprobante/, ''],
        [/^Condición de venta/, BACK],
      ],
    });

    expect(drawn).toEqual([]);
    expect(terminal.text()).toContain('No se generó el PDF.');
  });

  it('si no se puede generar, lo dice y sigue en la lista', async () => {
    vi.spyOn(PdfPlugin.prototype, 'load').mockReturnValue({
      render: async () => {
        throw new Error('el navegador no arranca');
      },
    });

    await viewSecondInvoice(MAKE_PDF);

    expect(terminal.text()).toContain('el navegador no arranca');
    expect(savedPdfs()).toEqual([]);
  });
});
