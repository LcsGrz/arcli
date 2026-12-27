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

describe('volver y lo que no se puede', () => {
  it('con Esc desde cada paso se llega a "¿Emitimos?" con la factura como estaba', async () => {
    const steps: Steps = [
      ...FC_STEPS,
      [/Emitimos/, SCHEDULE_LABEL],
      [/Qué día sale/, rejecting('+5', ['09/11/2026', /ya pasó/])],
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

  it('con "No" no se programa ni se emite', async () => {
    const steps: Steps = [...FC_STEPS, ...schedule('+5', false).slice(0, 3), [/Lo programamos/, 'No']];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(stripVTControlCharacters(allOutput(assistant).join(''))).toContain('No se programó nada.');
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
