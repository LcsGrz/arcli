import { describe, expect, it } from 'vitest';

import { emitWithBillingAnswer } from '../../billing/__tests__/billing-answer.fixture';
import { serializeBillingResult } from '../../billing/billing.serialize';
import { createDryRunResponse } from '../../billing/billing-response';
import { VOUCHER_KIND_MAP } from '../../billing/voucher-kind-map';
import type { UnnumberedVoucherRequest } from '../../billing/voucher-request';
import { emitWithExportAnswer } from '../../export/__tests__/export-answer.fixture';
import { EXPORT_VOUCHER_KIND } from '../../export/export.kinds';
import { createDryRunExportResponse } from '../../export/export.response';
import { serializeExportResult } from '../../export/export.serialize';
import type { ExportVoucherPayload } from '../../export/export.types';
import type { PdfOutcome } from '../../pdf/pdf.types';

/** Lo que sale de una emisión, con los mismos casos en las dos familias. */

interface Shared {
  readonly dryRun?: boolean;
  readonly pdf?: PdfOutcome;
  readonly savedClient?: { readonly alias?: string; readonly id: string };
  readonly warnings?: readonly string[];
}

interface ResponseCase {
  readonly errors?: ReadonlyArray<readonly [code: number, message: string]>;
  readonly events?: ReadonlyArray<readonly [code: number, message: string]>;
}

const common = { dryRun: true, environment: 'testing' as const };

const FAMILIES = {
  'A, B y C': {
    emit: emitWithBillingAnswer,
    json: (shared: Shared, { errors = [], events = [] }: ResponseCase = {}, raw = false) =>
      serializeBillingResult(
        {
          ...common,
          payload: { PtoVta: 3 } as UnnumberedVoucherRequest,
          response: {
            ...createDryRunResponse(),
            errors: errors.map(([Code, Msg]) => ({ Code, Msg })),
            events: events.map(([Code, Msg]) => ({ Code, Msg })),
          },
          voucherKind: VOUCHER_KIND_MAP.fc,
          ...shared,
        },
        { raw },
      ),
    noEmission: createDryRunResponse,
    voucher: { atajo: 'fc', comprobante: 'Factura C' },
  },
  E: {
    emit: emitWithExportAnswer,
    json: (shared: Shared, { errors = [], events = [] }: ResponseCase = {}, raw = false) =>
      serializeExportResult(
        {
          ...common,
          display: { unitNames: {} },
          payload: { Items: { Item: [] }, Punto_vta: 3 } as unknown as ExportVoucherPayload,
          response: {
            ...createDryRunExportResponse(),
            errors: errors.map(([code, message]) => ({ code, message })),
            events: events.map(([code, message]) => ({ code, message })),
          },
          voucherKind: EXPORT_VOUCHER_KIND,
          ...shared,
        },
        { raw },
      ),
    noEmission: createDryRunExportResponse,
    voucher: { atajo: 'fe', comprobante: 'Factura de exportación E' },
  },
};

describe.each(Object.entries(FAMILIES))('%s', (_family, { emit, json, noEmission, voucher }) => {
  it('sin emisión: todo vacío y el estado lo dice', () => {
    expect(noEmission()).toStrictEqual({
      cae: null,
      caeVencimiento: null,
      errors: [],
      events: [],
      observacion: null,
      observaciones: [],
      raw: null,
      resultado: null,
      status: 'previsualizacion',
      suggestions: [],
    });
  });

  // Por eso `respuesta` solo puede ser lo que contestó ARCA o `null`: con otra cosa vacía no hay resultado que mostrar.
  it.each([
    ['', 'texto vacío'],
    [0, 'cero'],
    [false, 'false'],
    [null, 'nulo'],
    [undefined, 'nada'],
  ])('una respuesta vacía (%j, %s) no llega a --bruto: es una emisión sin confirmar', async (answer, _name) => {
    await expect(emit(answer)).rejects.toMatchObject({ code: 'EMISSION_UNCERTAIN' });
  });

  it.each([
    [true, 'Sin emisión real. Usá `--emitir` para obtener una respuesta de ARCA.'],
    [false, 'La respuesta de ARCA a la emisión no llegó completa: el CAE sale de consultar el número.'],
  ])('--bruto sin respuesta de ARCA (dryRun %s) dice por qué', (dryRun, mensaje) => {
    expect(json({ dryRun }, {}, true).respuesta).toEqual({ mensaje });
  });

  it('el encabezado del JSON, en orden y con lo opcional', () => {
    const header = Object.entries(
      json(
        {
          pdf: { missingCharacters: { itemCount: 1, texts: [] }, path: '/tmp/x.pdf' } as unknown as PdfOutcome,
          savedClient: { id: 'cliente-1' },
          warnings: ['uno', 'dos'],
        },
        { errors: [[10016, 'Fecha']], events: [[39, 'Corte']] },
      ),
    ).slice(0, 11);

    expect(header.map(([key]) => key)).toEqual([
      'atajo',
      'avisos',
      'cae',
      'caeVencimiento',
      'clienteGuardado',
      'comprobante',
      'deprecado',
      'entorno',
      'errores',
      'estado',
      'eventos',
    ]);
    expect(Object.fromEntries(header)).toMatchObject({
      ...voucher,
      avisos: expect.arrayContaining(['uno', 'dos']) as unknown,
      clienteGuardado: { alias: null, id: 'cliente-1' },
      deprecado: [expect.stringContaining('se sacan en la 3.0.0')],
      entorno: 'testing',
      errores: [{ codigo: 10016, mensaje: 'Fecha' }],
      estado: 'previsualizacion',
      eventos: [{ codigo: 39, mensaje: 'Corte' }],
    });
  });

  it('sin errores, eventos ni cliente guardado, sus claves opcionales no van', () => {
    expect(Object.keys(json({})).slice(0, 9)).toEqual([
      'atajo',
      'avisos',
      'cae',
      'caeVencimiento',
      'comprobante',
      'entorno',
      'errores',
      'estado',
      'eventos',
    ]);
  });

  it.each<[string, ResponseCase]>([
    ['un error', { errors: [[1, 'x']] }],
    ['un evento', { events: [[1, 'x']] }],
  ])('con solo %s ya avisa las claves deprecadas', (_case, response) => {
    expect(json({}, response).deprecado).toHaveLength(1);
  });
});
