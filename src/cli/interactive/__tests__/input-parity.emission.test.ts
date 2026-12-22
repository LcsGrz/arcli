import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { JSON_FC, throughJson } from './input-parity.fixture';
import {
  EMIT,
  expectFinished,
  invoiceFlow,
  NO_OPTIONALS,
  runAssistant,
  runCommand,
  SERVICES,
  useOnePathFixture,
} from './one-path.fixture';

/** Lo que recibe ARCA por un dato que se puede escribir de varias formas: lo mismo por cada entrada. */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);

const profile = useOnePathFixture();

describe('el DNI que recibe ARCA', () => {
  const TYPED: ReadonlyArray<readonly [string, number]> = [
    ['05123456', 5_123_456],
    ['05.123.456', 5_123_456],
    ['5123456', 5_123_456],
    ['30-111-222', 30_111_222],
    ['30 111 222', 30_111_222],
  ];

  it.each(TYPED)('%s por --dni', async (typed, sent) => {
    const steps = [EMIT];
    const result = await runCommand(['fb', '--cs', '--ir-cf', '-m', '1000', `--dni=${typed}`], { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([expect.objectContaining({ DocNro: sent, DocTipo: 96 })]);
  });

  it.each(TYPED)('%s por la pregunta del asistente', async (typed, sent) => {
    const steps = [
      [/comprobante/, 'Factura B'],
      [/A quién/, 'DNI'],
      [/DNI del receptor/, typed],
      [/Condición frente al IVA/, 'Consumidor final'],
      ...SERVICES,
      NO_OPTIONALS,
      EMIT,
    ] as const;
    const result = await runAssistant(invoiceFlow, { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([expect.objectContaining({ DocNro: sent, DocTipo: 96 })]);
  });

  it('5123456 por --cargar, que lo lleva como número', async () => {
    const path = join(profile.temporaryDirectory('arcli-dni-'), 'comprobante.json');
    const steps = [EMIT];

    writeFileSync(path, JSON.stringify({ ...JSON_FC, numeroDocumento: 5_123_456, tipoDocumento: 'dni' }));

    const result = await runCommand(['fb', '--cargar', path], { steps });

    expectFinished(result, steps);
    expect(result.requests).toEqual([expect.objectContaining({ DocNro: 5_123_456, DocTipo: 96 })]);
  });

  it('un texto en --cargar sigue siendo un error de tipo', async () => {
    const message = await throughJson(profile, 'fb', { ...JSON_FC, numeroDocumento: '05123456', tipoDocumento: 'dni' });

    expect(message).toContain('"numeroDocumento" tiene que ser un número y llegó el texto "05123456"');
  });
});
