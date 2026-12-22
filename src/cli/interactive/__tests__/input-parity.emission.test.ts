import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it, vi } from 'vitest';

import {
  checkDniByAssistant,
  checkDniByFlag,
  FC,
  FE,
  JSON_FC,
  JSON_FE,
  NCC,
  throughJson,
} from './input-parity.fixture';
import {
  DO_NOT_EMIT,
  EMIT,
  expectFinished,
  invoiceFlow,
  NO_OPTIONALS,
  noteEArgs,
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

describe('el DNI que recibe ARCA al constatar', () => {
  // El comando manda lo escrito sin separadores, con el cero; el asistente, el número.
  it.each([
    ['05123456', '05123456', '5123456'],
    ['05.123.456', '05123456', '5123456'],
    ['30-111-222', '30111222', '30111222'],
    ['30 111 222', '30111222', '30111222'],
  ])('%s', async (typed, byFlag, byAssistant) => {
    expect((await checkDniByFlag(typed)).sent).toBe(byFlag);
    expect((await checkDniByAssistant(typed)).sent).toBe(byAssistant);
  });
});

describe('la fecha del comprobante vacía', () => {
  const warning = (where: string, remove: string) =>
    `La fecha del comprobante vino vacía en ${where}: va la de hoy (10/11/2026). En la 3.0.0 va a ser un error: para usar la de hoy, sacá ${remove}.`;
  const FLAG = warning('`--fecha`', '`--fecha`');
  const FILE = warning('"fechaComprobante" del JSON de `--cargar`', 'la clave');
  const json = (voucher: object) => {
    const path = join(profile.temporaryDirectory('arcli-fecha-'), 'comprobante.json');

    writeFileSync(path, JSON.stringify(voucher));

    return path;
  };
  const CASES: ReadonlyArray<readonly [string, () => string[], string | undefined]> = [
    ['--fecha "" en una C', () => [...FC, '--fecha', ''], FLAG],
    ['--fecha "" en una E', () => [...FE, '--fecha', ''], FLAG],
    ['--fecha con espacios en una C', () => [...FC, '--fecha', '  '], FLAG],
    ['--fecha con espacios en una E', () => [...FE, '--fecha', '  '], FLAG],
    ['la clave vacía en una C', () => ['fc', '--cargar', json({ ...JSON_FC, fechaComprobante: '' })], FILE],
    ['la clave vacía en una E', () => ['fe', '--cargar', json({ ...JSON_FE, fechaComprobante: '' })], FILE],
    ['la clave con espacios en una C', () => ['fc', '--cargar', json({ ...JSON_FC, fechaComprobante: '  ' })], FILE],
    ['la clave con espacios en una E', () => ['fe', '--cargar', json({ ...JSON_FE, fechaComprobante: '  ' })], FILE],
    ['--fecha con espacios en una nota C', () => [...NCC, '--ar', '41', '--fecha', '  '], FLAG],
    ['--fecha con espacios en una nota E', () => [...noteEArgs('nce'), '--fecha', '  '], FLAG],
    [
      '--fecha "" sobre la fecha del JSON',
      () => ['fc', '--cargar', json({ ...JSON_FC, fechaComprobante: '09/11/2026' }), '--fecha', ''],
      FLAG,
    ],
    [
      'la clave vacía con --fecha escrita',
      () => ['fc', '--cargar', json({ ...JSON_FC, fechaComprobante: '' }), '--fecha', '10/11/2026'],
      undefined,
    ],
    ['una C sin fecha', () => FC, undefined],
    ['una E sin fecha', () => FE, undefined],
  ];

  it.each(CASES)('%s, en --json', async (_name, args, expected) => {
    const result = await runCommand([...args(), '--previsualizar', '--json'], { steps: [] });
    const { avisos = [], solicitud } = JSON.parse(
      stripVTControlCharacters([...result.before, ...result.after].join('')),
    ) as {
      readonly avisos?: readonly string[];
      readonly solicitud: { readonly CbteFch?: string; readonly Fecha_cbte?: string };
    };

    expect(result.error).toBeUndefined();
    expect(solicitud.CbteFch ?? solicitud.Fecha_cbte).toBe('20261110');
    expect(avisos.filter((aviso) => aviso.includes('vino vacía'))).toEqual(expected === undefined ? [] : [expected]);
  });

  it.each(CASES)('%s, en la vista previa', async (_name, args, expected) => {
    const steps = [DO_NOT_EMIT];
    const result = await runCommand(args(), { steps });
    const shown = result.before.join('').replace(/[│\s]+/g, ' ');

    expectFinished(result, steps);
    expect(shown.includes('vino vacía')).toBe(expected !== undefined);
  });

  it('en un lote avisa solo por el comprobante que la trae vacía', async () => {
    const path = json([
      { ...JSON_FC, fechaComprobante: '' },
      { ...JSON_FC, fechaComprobante: '10/11/2026' },
      JSON_FC,
      { ...JSON_FC, fechaComprobante: '  ' },
    ]);
    const { after, before, error } = await runCommand(['fc', '--cargar', path, '--previsualizar', '--json'], {
      steps: [],
    });
    const comprobantes = JSON.parse(stripVTControlCharacters([...before, ...after].join(''))) as ReadonlyArray<{
      readonly avisos?: readonly string[];
    }>;

    expect(error).toBeUndefined();
    expect(comprobantes.map(({ avisos = [] }) => avisos.filter((aviso) => aviso.includes('vino vacía')))).toEqual([
      [FILE],
      [],
      [],
      [FILE],
    ]);
  });
});
