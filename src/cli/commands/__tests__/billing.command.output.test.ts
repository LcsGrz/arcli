import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { BillingExecutionResult } from '../../../modules/billing/billing.types.internal';
import {
  formatBillingOutputs,
  writeBillingCommandResults,
  writePartialResultsFailure,
  writePdfOutcomes,
} from '../billing.command.output';

vi.mock('../../../ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../ui')>();

  return {
    ...actual,
    writeTerminalError: vi.fn(),
    writeTerminalJson: vi.fn(),
    writeTerminalOutput: vi.fn(),
  };
});

import { stripAnsi, writeTerminalError, writeTerminalJson, writeTerminalOutput } from '../../../ui';

function createResult(overrides: Partial<BillingExecutionResult> = {}): BillingExecutionResult {
  return {
    dryRun: false,
    environment: 'produccion',
    payload: {
      CbteTipo: 1,
      ImpTotal: 15000,
      PtoVta: 3,
    } as never,
    response: {
      cae: '12345678901234',
      caeVencimiento: '20260331',
      errors: [],
      events: [],
      observaciones: [],
      observacion: null,
      raw: null,
      resultado: 'A',
      suggestions: [],
      status: 'aprobado',
    },
    voucherKind: {
      arcaType: 1,
      displayName: 'Factura A',
      family: 'factura',
      isElectronicCredit: false,
      letter: 'a',
      shortcut: 'fa',
    },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('formatBillingOutputs', () => {
  it('un comprobante solo no lleva su lugar en el titulo', () => {
    const output = stripAnsi(formatBillingOutputs([createResult()], { environment: 'produccion', raw: false }));

    expect(output).toContain('FACTURA A');
    expect(output).not.toContain(' DE 1');
    expect(output).not.toContain('Lote');
  });

  it('en un lote, la emision lleva "· N de M" en el titulo de cada recuadro, sin linea suelta', () => {
    const output = stripAnsi(
      formatBillingOutputs([createResult(), createResult()], {
        environment: 'produccion',
        raw: false,
      }),
    );

    expect(output).toContain('FACTURA A · 1 DE 2');
    expect(output).toContain('FACTURA A · 2 DE 2');
    expect(output).not.toContain('Lote');
    // El titulo va en el borde (el recuadro del comprobante lo pasa a mayusculas): cada linea con el numero es parte de un recuadro, no una linea suelta.
    for (const line of output.split('\n').filter((text) => text.includes(' DE 2'))) {
      expect(line.trimStart()).toMatch(/^[╒╭┌┏+]/);
    }
  });

  it('en un lote, la vista previa lleva el mismo titulo que la emision', () => {
    const output = stripAnsi(
      formatBillingOutputs(
        [
          createResult({ dryRun: true, response: { ...createResult().response, status: 'previsualizacion' } }),
          createResult({ dryRun: true, response: { ...createResult().response, status: 'previsualizacion' } }),
          createResult({ dryRun: true, response: { ...createResult().response, status: 'previsualizacion' } }),
        ],
        { environment: 'produccion', raw: false },
      ),
    );

    expect(output).toContain('FACTURA A · 1 DE 3');
    expect(output).toContain('FACTURA A · 3 DE 3');
    expect(output).not.toContain('Lote');
  });

  it('con la vista previa ya mostrada, el recuadro del resultado lleva el numero', () => {
    const output = stripAnsi(
      formatBillingOutputs([createResult(), createResult()], {
        environment: 'produccion',
        previewShown: true,
        raw: false,
      }),
    );

    expect(output.match(/FACTURA A · \d DE 2/g)).toEqual(['FACTURA A · 1 DE 2', 'FACTURA A · 2 DE 2']);
  });
});

describe('writeBillingCommandResults', () => {
  it('writes a single json object, not an array, for a single result', () => {
    writeBillingCommandResults([createResult()], { environment: 'produccion', outputJson: true, raw: false });

    expect(writeTerminalJson).toHaveBeenCalledTimes(1);
    expect(writeTerminalOutput).not.toHaveBeenCalled();

    const [jsonPayload] = vi.mocked(writeTerminalJson).mock.calls[0]!;

    expect(jsonPayload).toMatchObject({ cae: '12345678901234' });
    expect(jsonPayload).not.toBeInstanceOf(Array);
  });

  it('writes a json array when there is more than one result', () => {
    writeBillingCommandResults([createResult(), createResult()], {
      environment: 'produccion',
      outputJson: true,
      raw: false,
    });

    const [jsonPayload] = vi.mocked(writeTerminalJson).mock.calls[0]!;

    expect(jsonPayload).toBeInstanceOf(Array);
    expect(jsonPayload).toHaveLength(2);
  });

  it('writes a json array for a one-item batch', () => {
    writeBillingCommandResults([createResult()], {
      batch: true,
      environment: 'produccion',
      outputJson: true,
      raw: false,
    });

    const [jsonPayload] = vi.mocked(writeTerminalJson).mock.calls[0]!;

    expect(jsonPayload).toBeInstanceOf(Array);
    expect(jsonPayload).toHaveLength(1);
    expect((jsonPayload as unknown[])[0]).toMatchObject({ indice: 1 });
  });

  it('writes plain text output instead of json when outputJson is false', () => {
    writeBillingCommandResults([createResult()], { environment: 'produccion', outputJson: false, raw: false });

    expect(writeTerminalOutput).toHaveBeenCalledTimes(1);
    expect(writeTerminalJson).not.toHaveBeenCalled();
  });
});

describe('formatBillingOutputs con un lote de uno', () => {
  it('lleva "· 1 de 1" aunque sea uno solo, si entro un array en `--cargar`', () => {
    const output = stripAnsi(
      formatBillingOutputs([createResult()], { batch: true, environment: 'produccion', raw: false }),
    );

    expect(output).toContain('FACTURA A · 1 DE 1');
    expect(output).not.toContain('Lote');
  });
});

describe('writeBillingCommandResults en texto', () => {
  it('un lote en texto lleva el rotulo de cada resultado', () => {
    writeBillingCommandResults([createResult()], {
      batch: true,
      environment: 'testing',
      outputJson: false,
      raw: false,
    });

    expect(stripAnsi(String(vi.mocked(writeTerminalOutput).mock.calls[0]?.[0]))).toContain('FACTURA A · 1 DE 1');
  });
});

describe('writePdfOutcomes', () => {
  const printed = () =>
    stripAnsi(
      vi
        .mocked(writeTerminalOutput)
        .mock.calls.map(([chunk]) => String(chunk))
        .join('\n'),
    ).replace(/[│┃╏\s]+/g, ' ');

  it('sin PDF ni avisos nuevos no escribe nada', () => {
    const before = [createResult({ warnings: ['Aviso viejo'] })];

    writePdfOutcomes(before, before);

    expect(writeTerminalOutput).not.toHaveBeenCalled();
  });

  it('con un solo comprobante muestra el PDF y solo los avisos que no estaban', () => {
    writePdfOutcomes(
      [createResult({ warnings: ['Aviso viejo'] })],
      [createResult({ pdf: { path: '/tmp/fa-3-1.pdf' }, warnings: ['Aviso viejo', 'Faltan datos del emisor'] })],
    );

    expect(writeTerminalOutput).toHaveBeenCalledTimes(1);
    expect(printed()).toContain('PDF guardado en /tmp/fa-3-1.pdf');
    expect(printed()).toContain('Faltan datos del emisor');
    expect(printed()).not.toContain('Aviso viejo');
    expect(printed()).not.toContain('Lote');
  });

  it('si antes no habia resultado para esa posicion, todos sus avisos son nuevos', () => {
    writePdfOutcomes([], [createResult({ warnings: ['Nuevo'] })]);

    expect(printed()).toContain('Nuevo');
  });

  it('los avisos nuevos van en una sola caja AVISOS, alineada a la izquierda y debajo del PDF', () => {
    writePdfOutcomes(
      [createResult()],
      [createResult({ pdf: { path: '/tmp/fa-3-1.pdf' }, warnings: ['Faltan datos del emisor', 'Falta el logo'] })],
    );

    const lines = stripAnsi(String(vi.mocked(writeTerminalOutput).mock.calls[0]?.[0])).split('\n');
    const boxes = lines.filter((line) => line.includes('AVISOS'));

    expect(boxes).toHaveLength(1);
    // Alineada a la izquierda: el borde arranca en la primera columna, no centrado.
    expect(boxes[0]).toMatch(/^╭/);
    expect(lines.findIndex((line) => line.includes('/tmp/fa-3-1.pdf'))).toBeLessThan(
      lines.findIndex((line) => line.includes('AVISOS')),
    );
    expect(printed()).toMatch(/AVISOS[^]*Faltan datos del emisor[^]*Falta el logo/);
  });
});

describe('writePartialResultsFailure', () => {
  it('cada grupo emitido es un aviso de la caja AVISOS, con el comando entero en su propia línea', () => {
    writePartialResultsFailure([
      createResult({ voucherNumber: 42 }),
      createResult({ voucherNumber: 43 }),
      createResult({
        payload: { CbteTipo: 1, ImpTotal: 15000, PtoVta: 7 } as never,
        voucherNumber: 8,
      }),
    ]);

    const render = vi.mocked(writeTerminalError).mock.calls[0]?.[0] as () => string;
    // Sin aplanar: el texto de cada línea del panel, sin bordes.
    const lines = stripAnsi(render())
      .split('\n')
      .map((line) => line.replace(/^[│┃╏]\s*|\s*[│┃╏]$/g, '').trim());
    const box = lines.filter((line) => line.includes('AVISOS'));

    expect(box).toHaveLength(1);
    expect(lines).toContain('No se pudieron mostrar todos los datos de los 3 comprobantes ya procesados.');

    for (const [emitted, command] of [
      ['Se emitieron: Factura A del punto de venta 3, 42 y 43.', 'arcli ultimos fa --pv 3'],
      ['Se emitió: Factura A del punto de venta 7, 8.', 'arcli ultimos fa --pv 7'],
    ] as const) {
      const at = lines.indexOf(emitted);

      expect(at, emitted).toBeGreaterThan(-1);
      // El comando va en la línea de abajo, entero y solo en ella.
      expect(lines[at + 1]).toMatch(/^Verificalos? con `arcli ultimos fa .*--produccion`\.$/);
      expect(lines[at + 1]).toContain(command);
    }
  });
});
