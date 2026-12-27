import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { readPendingRows } from '../../../testing/pending-database';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { BEFORE_MIDNIGHT, CLOCK_ASSISTANT_CONFIG, setClock } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { openLocalItems } from '../../local-clients';
import { SCHEDULE_LABEL } from '../emission-prompt';
import { runFileLoadFlow } from '../file-load.flow';
import { createInteractiveSession } from '../session';

import { splitCommand } from './equivalent-command.parse';
import {
  DO_NOT_EMIT,
  FA_STEPS,
  FC_STEPS,
  FE_STEPS,
  invoiceFlow,
  NO_OPTIONALS,
  noteFlow,
  over,
  receiptFlow,
  runAssistant,
  runCommand,
  TO_INVOICE,
  useOnePathFixture,
} from './one-path.fixture';
import type { Steps } from './one-path.prompts';
import { rejecting } from './script';

/*
 * "No, programar para otro día": lo guardado tiene que ser lo mismo que guarda el comando equivalente que se muestra, y
 * nunca emite. Hoy es el 10/11/2026.
 */

vi.mock('@arcasdk/core', async (original) =>
  (await import('../../__tests__/clock.fixture')).fakeArcaSdk(await original<Record<string, unknown>>()),
);
vi.mock('../../spinner', async (original) => ({
  ...(await original<typeof import('../../spinner')>()),
  startSpinner: () => null,
}));
vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});
vi.mock('../prompts', async (original) =>
  (await import('./one-path.prompts')).scriptedPrompts(await original<typeof import('../prompts')>()),
);
vi.mock('../../../services/process/installed-arcli', () => ({ installedArcli: () => ({}) }));
vi.mock('../../../services/process/task-system', () => ({ openTaskSystem: vi.fn() }));

const profile = useOnePathFixture();

beforeEach(() => {
  vi.mocked(openTaskSystem).mockReturnValue(createFakeTaskSystem());
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_ASSISTANT_CONFIG,
      emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
    }),
  );
});

const rows = () => readPendingRows({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory(), environment: 'testing' });

/** Lo programado, sin lo que cambia en cada corrida; después se borra, para la otra. */
function takeRows(): unknown[] {
  const found = rows().map((row) =>
    JSON.parse(
      JSON.stringify(row, (key, value: unknown) =>
        key === 'id' || /^(?:creado|actualizado)|_at$|_el$|El$/.test(key) ? undefined : value,
      ),
    ),
  );
  const directory = dataDirectory();

  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => /pendientes[^/]*\.db/.test(name))
    .forEach((name) => rmSync(join(directory, name)));

  return found;
}

const schedule = (date: string, repeats?: boolean): Steps => [
  [/Emitimos/, SCHEDULE_LABEL],
  [/Qué día sale/, date],
  ...(repeats === undefined ? [] : [[/Se repite/, repeats ? 'Todos los meses' : 'Solo una vez'] as const]),
  [/Lo programamos/, 'Sí, programarlo'],
];

const FAMILIES: ReadonlyArray<
  readonly [string, { readonly flow: () => Promise<unknown>; readonly shortcut: string; readonly steps: Steps }]
> = [
  ['Factura A', { flow: invoiceFlow, shortcut: 'fa', steps: [...FA_STEPS, ...schedule('+5', false)] }],
  [
    'Factura B',
    {
      flow: invoiceFlow,
      shortcut: 'fb',
      steps: [
        [/comprobante/, 'Factura B'],
        [/A quién/, 'Consumidor final'],
        ...FC_STEPS.slice(2),
        ...schedule('mañana', false),
      ],
    },
  ],
  ['Factura C', { flow: invoiceFlow, shortcut: 'fc', steps: [...FC_STEPS, ...schedule('hoy', false)] }],
  [
    'Factura C todos los meses',
    { flow: invoiceFlow, shortcut: 'fc', steps: [...FC_STEPS, ...schedule('31/12', true)] },
  ],
  [
    'FCE A',
    {
      flow: invoiceFlow,
      shortcut: 'fcea',
      steps: [
        [/comprobante/, 'Factura de crédito electrónica A'],
        ...FA_STEPS.slice(1, 5),
        [/Monto total/, '5000000'],
        [/^CBU/, '0110599520000012345678'],
        [/Alias del CBU/, ''],
        NO_OPTIONALS,
        ...schedule('+5', false),
      ],
    },
  ],
  [
    'Recibo C',
    {
      flow: receiptFlow,
      shortcut: 'rc',
      steps: [
        [/Qué recibo/, 'Recibo C'],
        [/A quién le hacés el recibo/, 'Consumidor final'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1000'],
        NO_OPTIONALS,
        ...schedule('+5', false),
      ],
    },
  ],
  ['Factura E', { flow: invoiceFlow, shortcut: 'fe', steps: [...FE_STEPS, ...schedule('+5', false)] }],
  [
    'Nota de crédito C, que no pregunta si se repite',
    {
      flow: noteFlow('credito'),
      shortcut: 'ncc',
      steps: [
        ...over('Factura C', TO_INVOICE),
        [/Total o parcial/, 'Anular el total'],
        NO_OPTIONALS,
        ...schedule('+5'),
      ],
    },
  ],
];

/** El comando equivalente del día programado: el último que se mostró. */
function shownCommand(output: readonly string[], shortcut: string): string[] {
  const text = stripVTControlCharacters(output.join(''));
  const line = text
    .split('\n')
    .findLast((candidate) => candidate.includes(`arcli ${shortcut} `) && candidate.includes('--programar'))
    ?.trim();
  const [, ...args] = splitCommand(line?.slice(line.indexOf('arcli ')) ?? '', 'linux');

  return args;
}

const allOutput = (run: { readonly after: readonly string[]; readonly before: readonly string[] }) => [
  ...run.before,
  ...run.after,
];

/** Lo que manda a ARCA `programadas correr` el día de lo programado, y vuelve a hoy. */
async function sentThatDay(): Promise<unknown[]> {
  const day = rows()[0]?.contexto?.programada as { readonly para: string };

  setClock(new Date(`${day.para}T15:00:00.000Z`));
  const run = await runCommand(['programadas', 'correr'], { steps: [] });

  expect(run.error).toBeUndefined();
  setClock(BEFORE_MIDNIGHT);

  return run.requests.map(
    (request) => JSON.parse(JSON.stringify(request).replaceAll(/"Id":\d+/g, '"Id":0')) as unknown,
  );
}

/** La serie lleva un id al azar, y la entrada de la E y de una nota puede decir lo mismo de otra forma. */
const comparable = (stored: unknown[], exactInput: boolean): unknown =>
  JSON.parse(
    JSON.stringify(stored, (key, value: unknown) => (key === 'entrada' && !exactInput ? undefined : value)).replaceAll(
      /"serie":\{"id":"[^"]+"/g,
      '"serie":{"id":""',
    ),
  );

describe('programar desde el asistente guarda lo mismo que su comando equivalente', () => {
  it.each(FAMILIES)('%s', async (_name, { flow, shortcut, steps }) => {
    const assistant = await runAssistant(flow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(assistant.requests).toEqual([]);

    const sent = await sentThatDay();
    const args = shownCommand(allOutput(assistant), shortcut);

    expect(sent).toHaveLength(1);
    takeRows();

    // El mismo comando dos veces: una para comparar lo guardado y otra para lo que manda ese día.
    const again = await runCommand(args, { steps: [] });

    expect(again.error).toBeUndefined();
    expect(again.requests).toEqual([]);
    expect(await sentThatDay()).toEqual(sent);
  });

  it.each(FAMILIES)('%s: la misma fila', async (_name, { flow, shortcut, steps }) => {
    const exactInput = !['fe', 'ncc'].includes(shortcut);
    const assistant = await runAssistant(flow, { steps });
    const stored = takeRows();

    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ estado: 'programado' });
    await runCommand(shownCommand(allOutput(assistant), shortcut), { steps: [] });
    expect(comparable(takeRows(), exactInput)).toEqual(comparable(stored, exactInput));
  });

  it('con un ítem guardado, que toma el precio de ese día', async () => {
    await openLocalItems({ copias: false, cuit: PROFILE_CUIT }).store.create({
      alias: 'remera',
      descripcion: 'Remera lisa',
      moneda: 'PES',
      precio: 15000,
      unidad: 'unidad',
    });

    const steps: Steps = [
      [/comprobante/, 'Factura C'],
      [/A quién/, 'Consumidor final'],
      [/Qué estás facturando/, 'Productos'],
      [/Monto total/, '\t'],
      [/^Ítem 1:/, 'Remera'],
      [/^Cantidad:/, '2'],
      [/^Ítem 2:/, 'Listo'],
      [/^Importe total de/, 'Confirmar'],
      NO_OPTIONALS,
      ...schedule('+5', false),
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();

    const stored = takeRows();
    const args = shownCommand(allOutput(assistant), 'fc');

    expect(args.join(' ')).toContain('@remera|');
    expect(JSON.stringify(stored)).toContain('preciosDelDia');

    await runCommand(args, { steps: [] });
    expect(takeRows()).toEqual(stored);
  });

  it('desde "Cargar un archivo" con un comprobante', async () => {
    const path = join(profile.temporaryDirectory('arcli-archivo-'), 'factura.json');

    writeFileSync(path, JSON.stringify({ concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1500 }));

    const steps: Steps = [
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, 'Factura C'],
      [/archivo/i, path],
      ...schedule('+5', false),
    ];
    const assistant = await runAssistant(() => runFileLoadFlow(createInteractiveSession({})), { steps });

    expect(assistant.error).toBeUndefined();

    const stored = takeRows();

    await runCommand(shownCommand(allOutput(assistant), 'fc'), { steps: [] });
    expect(takeRows()).toEqual(stored);
  });
});

/** Factura C en dólares, cobrada en pesos a `rate`, o en dólares (sin cotización escrita). */
const usdSteps = (rate: string | undefined): Steps => [
  ...FC_STEPS.slice(0, -1),
  [/Agregamos/, ['Moneda extranjera']],
  [/Moneda del comprobante/, '(USD)'],
  ...(rate === undefined
    ? [[/Cómo te pagan/, 'En dólares'] as const]
    : [[/Cómo te pagan/, 'En pesos'] as const, [/Cotización de USD/, rate] as const]),
  [/Monto total en USD/, '10'],
];

const shownOn = (spy: { readonly mock: { readonly calls: ReadonlyArray<readonly unknown[]> } }): string =>
  stripVTControlCharacters(spy.mock.calls.map(([chunk]) => String(chunk)).join('')).replaceAll(/[\s│╏┃]+/g, ' ');

/** "¿Se repite?" con la respuesta que no va: se dice por qué, vuelve a preguntar y de ahí, con Esc, a "¿Emitimos?". */
const refusedRepetition = (answer: string): Steps => [
  [/Emitimos/, SCHEDULE_LABEL],
  [/Qué día sale/, '+5'],
  [/Se repite/, answer],
  [/Se repite/, BACK],
  [/Qué día sale/, BACK],
  DO_NOT_EMIT,
];

describe('en moneda extranjera', () => {
  it('sin la cotización escrita, una sola vez no va: se dice sin flags y no guarda', async () => {
    const steps: Steps = [...usdSteps(undefined), ...refusedRepetition('Solo una vez')];
    const errors = vi.spyOn(process.stderr, 'write');
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(shownOn(errors)).toContain('hay que escribir la cotización');
    expect(shownOn(errors)).not.toContain('--cotizacion-moneda');
    expect(rows()).toEqual([]);
  });

  it('sin la cotización escrita se repite con la oficial de cada mes, igual que el comando', async () => {
    const assistant = await runAssistant(invoiceFlow, { steps: [...usdSteps(undefined), ...schedule('+5', true)] });
    const shown = stripVTControlCharacters(allOutput(assistant).join('')).replaceAll(/[\s│╏┃]+/g, ' ');

    expect(assistant.error).toBeUndefined();
    expect(shown).toContain('de referencia');
    expect(shown).toContain('cada mes va la cotización oficial de ARCA');

    const stored = takeRows();

    expect(stored[0]).toMatchObject({ estado: 'programado', moneda: 'DOL' });
    expect(JSON.stringify(stored)).not.toContain('cotizacionMoneda');

    await runCommand(shownCommand(allOutput(assistant), 'fc'), { steps: [] });
    expect(comparable(takeRows(), false)).toEqual(comparable(stored, false));
  });

  it('con la cotización escrita no se puede repetir: se dice sin flags y no guarda', async () => {
    const steps: Steps = [...usdSteps('1420'), ...refusedRepetition('Todos los meses')];
    const errors = vi.spyOn(process.stderr, 'write');
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(shownOn(errors)).toContain('Con una cotización escrita no se puede repetir');
    expect(shownOn(errors)).not.toContain('--repetir');
    expect(rows()).toEqual([]);
  });

  it('con la cotización escrita guarda lo mismo que el comando', async () => {
    const assistant = await runAssistant(invoiceFlow, { steps: [...usdSteps('1420'), ...schedule('+5', false)] });

    expect(assistant.error).toBeUndefined();

    const stored = takeRows();

    expect(stored[0]).toMatchObject({ estado: 'programado', moneda: 'DOL' });
    await runCommand(shownCommand(allOutput(assistant), 'fc'), { steps: [] });
    expect(takeRows()).toEqual(stored);
  });

  it.each([
    ['sin la cotización no guarda', {}, 0],
    ['con la cotización guarda', { cotizacionMoneda: 1420 }, 1],
  ])('desde "Cargar un archivo", %s', async (_name, rate, saved) => {
    const path = join(profile.temporaryDirectory('arcli-archivo-'), 'dolares.json');

    writeFileSync(
      path,
      JSON.stringify({
        concepto: 'servicios',
        ivaReceptor: 'consumidor-final',
        codigoMoneda: 'USD',
        montoTotal: 10,
        ...rate,
      }),
    );

    const steps: Steps = [
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, 'Factura C'],
      [/archivo/i, path],
      ...(saved ? schedule('+5', false) : refusedRepetition('Solo una vez')),
    ];
    const assistant = await runAssistant(() => runFileLoadFlow(createInteractiveSession({})), { steps });
    expect(assistant.error).toBeUndefined();
    expect(rows()).toHaveLength(saved);
  });
});

describe('volver y lo que no se puede', () => {
  it('con Esc desde cada paso se llega a "¿Emitimos?" con la factura como estaba', async () => {
    const steps: Steps = [
      ...FC_STEPS,
      [/Emitimos/, SCHEDULE_LABEL],
      [
        /Qué día sale/,
        rejecting('+5', ['09/11/2026', /Tiene que ser hoy o un día posterior/], ['ayer', /hoy o un día posterior/]),
      ],
      [/Se repite/, 'Solo una vez'],
      [/Lo programamos/, BACK],
      [/Se repite/, BACK],
      [/Qué día sale/, BACK],
      DO_NOT_EMIT,
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(assistant.requests).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it('con "No" vuelve a "¿Emitimos?" con la factura como estaba', async () => {
    const steps: Steps = [...FC_STEPS, ...schedule('+5', false).slice(0, 3), [/Lo programamos/, 'No'], DO_NOT_EMIT];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(assistant.requests).toEqual([]);
    expect(rows()).toEqual([]);
  });

  it('un lote no se programa: dice por qué, como el comando', async () => {
    const path = join(profile.temporaryDirectory('arcli-archivo-'), 'lote.json');
    const item = { concepto: 'servicios', ivaReceptor: 'consumidor-final', montoTotal: 1500 };

    writeFileSync(path, JSON.stringify([item]));

    const steps: Steps = [
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, 'Factura C'],
      [/archivo/i, path],
      [/Emitimos/, SCHEDULE_LABEL],
      DO_NOT_EMIT,
    ];
    const assistant = await runAssistant(() => runFileLoadFlow(createInteractiveSession({})), { steps });

    expect(assistant.error).toBeUndefined();
    expect(rows()).toEqual([]);
  });
});
