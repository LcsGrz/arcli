import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { readPendingRows } from '../../../testing/pending-database';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { BEFORE_MIDNIGHT, CLIENT_CUIT, CLOCK_ASSISTANT_CONFIG, sdk, setClock } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { openLocalItems } from '../../local-clients';
import { createProgram } from '../../program';
import { runEmailSetup } from '../email.flow';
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
  NOTE_E_STEPS,
  noteFlow,
  over,
  productionInvoiceFlow,
  receiptFlow,
  runAssistant,
  runCommand,
  SERVICES,
  TO_INVOICE,
  useOnePathFixture,
} from './one-path.fixture';
import type { Steps } from './one-path.prompts';
import { KEEP, rejecting } from './script';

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
vi.mock('../email.flow', () => ({ runEmailSetup: vi.fn() }));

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

const EMAIL_QUESTION = /por email cuando salga/;

const schedule = (date: string, repeats?: boolean): Steps => [
  [/Emitimos/, SCHEDULE_LABEL],
  [/Qué día sale/, date],
  ...(repeats === undefined ? [] : [[/Se repite/, repeats ? 'Todos los meses' : 'Solo una vez'] as const]),
  [EMAIL_QUESTION, 'No'],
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

const TO = 'cliente@ficticia.test';
const SENDER = 'ana@ficticia.test';

/** Con la cuenta de email configurada (`email: true`) y, sin `emisor`, sin los datos del PDF. */
function writeEmailConfig({ email = true, emisor = true } = {}): void {
  const claveArchivo = join(profile.configDirectory, 'email.clave');

  writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_ASSISTANT_CONFIG,
      ...(emisor
        ? { emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Ana Gomez' } }
        : {}),
      ...(email ? { email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: SENDER } } : {}),
    }),
  );
}

/** Los mismos pasos, diciendo que sí al email y escribiendo (o dejando) la dirección. */
const byEmail = (steps: Steps, address: string = TO): Steps =>
  steps.flatMap((step) =>
    step[0] === EMAIL_QUESTION
      ? ([
          [EMAIL_QUESTION, 'Sí'],
          [ADDRESS, address],
        ] as const)
      : [step],
  );

const ADDRESS = /^Email \(/;

const emails = () => rows().map((row) => row.contexto?.programada?.email);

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

/** Factura C en dólares, cobrada en pesos a `rate`, o sin escribir la cotización. */
const usdSteps = (rate: string | undefined): Steps => [
  ...FC_STEPS.slice(0, -1),
  [/Agregamos/, ['Moneda extranjera']],
  [/Moneda del comprobante/, '(USD)'],
  [/Cómo te pagan/, 'En pesos'],
  // Sin escribirla queda la oficial que se propone.
  [/Cotización de USD/, rate ?? KEEP],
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

  it('una nota E que no es de servicios, sin la cotización escrita: se dice antes de preguntar el día y sin flags', async () => {
    const steps: Steps = [
      ...NOTE_E_STEPS.slice(0, 5),
      [/En qué moneda va la nota/, KEEP],
      [/Cotización de USD/, KEEP],
      ...NOTE_E_STEPS.slice(5, -1),
      NO_OPTIONALS,
      [/Emitimos/, SCHEDULE_LABEL],
      DO_NOT_EMIT,
    ];
    const errors = vi.spyOn(process.stderr, 'write');
    const assistant = await runAssistant(noteFlow('credito'), {
      prepare: () => {
        const answer = sdk.wsfex.getCmp.getMockImplementation()!;

        sdk.wsfex.getCmp.mockImplementation(async (...args: unknown[]) => {
          const found = structuredClone(await answer(...args)) as {
            readonly FEXGetCMPResult: { readonly FEXResultGet: object };
          };

          Object.assign(found.FEXGetCMPResult.FEXResultGet, { Moneda_ctz: 1400, Moneda_Id: 'DOL', Tipo_expo: 4 });

          return found;
        });
      },
      steps,
    });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(shownOn(errors)).toContain('hay que escribir la cotización');
    expect(shownOn(errors)).not.toContain('--');
    expect(rows()).toEqual([]);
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

  it('cobrada en dólares, una sola vez: dice que va la oficial de ese día, y guarda lo mismo que el comando', async () => {
    const steps: Steps = [
      ...FC_STEPS.slice(0, -1),
      [/Agregamos/, ['Moneda extranjera']],
      [/Moneda del comprobante/, '(USD)'],
      [/Cómo te pagan/, 'En dólares'],
      [/Monto total en USD/, '10'],
      ...schedule('+5', false),
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });
    const shown = stripVTControlCharacters(allOutput(assistant).join('')).replaceAll(/[\s│╏┃]+/g, ' ');

    expect(assistant.error).toBeUndefined();
    expect(shown).toContain('ese día va la cotización oficial de ARCA');

    const stored = takeRows();

    expect(stored[0]).toMatchObject({ entrada: { mismaMoneda: true }, estado: 'programado', moneda: 'DOL' });
    await runCommand(shownCommand(allOutput(assistant), 'fc'), { steps: [] });
    expect(takeRows()).toEqual(stored);
  });

  it('E de servicios, una sola vez: dice que va la oficial de ese día, y guarda lo mismo que el comando', async () => {
    const steps: Steps = [
      ...FE_STEPS.flatMap((step): Steps =>
        String(step[0]) === String(/Moneda del comprobante/)
          ? [
              [step[0], '(USD)'],
              [/Cómo te pagan/, 'En pesos'],
            ]
          : [step],
      ),
      ...schedule('+5', false),
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });
    const shown = stripVTControlCharacters(allOutput(assistant).join('')).replaceAll(/[\s│╏┃]+/g, ' ');

    expect(assistant.error).toBeUndefined();
    expect(shown).toContain('ese día va la cotización oficial de ARCA');

    const stored = takeRows();

    expect(stored[0]).toMatchObject({ estado: 'programado', moneda: 'DOL' });
    expect(JSON.stringify(stored)).not.toContain('cotizacionMoneda');
    await runCommand(shownCommand(allOutput(assistant), 'fe'), { steps: [] });
    expect(comparable(takeRows(), false)).toEqual(comparable(stored, false));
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
      [EMAIL_QUESTION, 'No'],
      [/Lo programamos/, BACK],
      [EMAIL_QUESTION, BACK],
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
    const steps: Steps = [...FC_STEPS, ...schedule('+5', false).slice(0, 4), [/Lo programamos/, 'No'], DO_NOT_EMIT];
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

describe('con el email', () => {
  beforeEach(() => writeEmailConfig());

  it.each(FAMILIES)('%s: la misma fila que el comando, con `--email`', async (_name, { flow, shortcut, steps }) => {
    const withEmail = byEmail(steps);
    const assistant = await runAssistant(flow, { steps: withEmail });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(withEmail.length);
    expect(assistant.requests).toEqual([]);

    const stored = takeRows();
    const args = shownCommand(allOutput(assistant), shortcut);

    expect(stored).toHaveLength(1);
    expect(JSON.stringify(stored)).toContain(`"email":{"para":["${TO}"]}`);
    expect(args).toContain('--email');
    expect(args).toContain(TO);

    const exactInput = !['fe', 'ncc'].includes(shortcut);

    await runCommand(args, { steps: [] });
    expect(comparable(takeRows(), exactInput)).toEqual(comparable(stored, exactInput));
  });

  it('dice a quién se manda antes de confirmar y en testing propone la propia', async () => {
    const assistant = await runAssistant(invoiceFlow, {
      steps: byEmail([...FC_STEPS, ...schedule('+5', false)], KEEP),
    });
    const shown = stripVTControlCharacters(allOutput(assistant).join('')).replaceAll(/[\s│╏┃╎]+/g, ' ');

    expect(assistant.error).toBeUndefined();
    expect(shown).toContain(`Cuando salga se manda por email a ${SENDER}, con su PDF.`);
    expect(emails()).toEqual([{ para: [SENDER] }]);
  });

  it('en producción propone la de la ficha del cliente', async () => {
    await createProgram().parseAsync(
      ['node', 'arcli', 'clientes', 'agregar', '--cuit', String(CLIENT_CUIT), '--nombre', 'ACME SA', '--ir-ri'].concat(
        '--email',
        TO,
      ),
    );

    const steps = byEmail(
      [...FA_STEPS.slice(0, 3), [/¿Usamos sus datos\?/, 'Sí'], ...SERVICES, NO_OPTIONALS, ...schedule('+5', false)],
      KEEP,
    );
    const assistant = await runAssistant(productionInvoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(
      readPendingRows({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory(), environment: 'produccion' })[0]?.contexto
        ?.programada?.email,
    ).toEqual({ para: [TO] });
  });

  it('con Esc vuelve de la dirección a la pregunta, y de ahí a "¿Se repite?"', async () => {
    const steps: Steps = [
      ...FC_STEPS,
      [/Emitimos/, SCHEDULE_LABEL],
      [/Qué día sale/, '+5'],
      [/Se repite/, 'Solo una vez'],
      [EMAIL_QUESTION, 'Sí'],
      [ADDRESS, BACK],
      [EMAIL_QUESTION, 'Sí'],
      [ADDRESS, TO],
      [/Lo programamos/, BACK],
      [ADDRESS, KEEP],
      [/Lo programamos/, 'Sí, programarlo'],
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(emails()).toEqual([{ para: [TO] }]);
  });

  it.each([
    ['sin el email configurado', { email: false }, /todavía no está configurado/, /configurar tu email/],
    ['sin los datos del emisor', { emisor: false }, /Domicilio comercial/, /completar tus datos/],
  ])('%s y sin completarlo, vuelve a la pregunta sin perder lo cargado', async (_name, config, asked, notice) => {
    writeEmailConfig(config);

    const steps: Steps = [
      ...FC_STEPS,
      [/Emitimos/, SCHEDULE_LABEL],
      [/Qué día sale/, '+5'],
      [/Se repite/, 'Solo una vez'],
      [EMAIL_QUESTION, 'Sí'],
      ...('emisor' in config
        ? [[/Razón social/, 'Ana Gomez'] as const, [asked, BACK] as const]
        : [[asked, 'Ahora no'] as const]),
      [EMAIL_QUESTION, 'No'],
      [/Lo programamos/, 'Sí, programarlo'],
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(stripVTControlCharacters(allOutput(assistant).join('')).replaceAll(/[\s│╏┃╎]+/g, ' ')).toMatch(notice);
    expect(emails()).toEqual([undefined]);
    expect(runEmailSetup).not.toHaveBeenCalled();
  });

  it('sin el email configurado, se configura ahí y se programa con el email', async () => {
    writeEmailConfig({ email: false });
    vi.mocked(runEmailSetup).mockImplementationOnce(() => {
      writeEmailConfig();

      return Promise.resolve();
    });

    const steps: Steps = [
      ...FC_STEPS,
      [/Emitimos/, SCHEDULE_LABEL],
      [/Qué día sale/, '+5'],
      [/Se repite/, 'Solo una vez'],
      [EMAIL_QUESTION, 'Sí'],
      [/todavía no está configurado/, 'Sí, configurarlo'],
      [ADDRESS, TO],
      [/Lo programamos/, 'Sí, programarlo'],
    ];
    const assistant = await runAssistant(invoiceFlow, { steps });

    expect(assistant.error).toBeUndefined();
    expect(assistant.asked).toHaveLength(steps.length);
    expect(emails()).toEqual([{ para: [TO] }]);
  });

  const FILE = {
    asunto: 'Va {numero}',
    concepto: 'servicios',
    email: TO,
    ivaReceptor: 'consumidor-final',
    montoTotal: 1500,
  };
  const fileSteps = (answers: Steps): Steps => {
    const path = join(profile.temporaryDirectory('arcli-archivo-'), 'factura.json');

    writeFileSync(path, JSON.stringify(FILE));

    return [
      [/Qué comprobante querés emitir/, 'Facturas'],
      [/Qué factura/, 'Factura C'],
      [/archivo/i, path],
      [/Emitimos/, SCHEDULE_LABEL],
      [/Qué día sale/, '+5'],
      [/Se repite/, 'Solo una vez'],
      ...answers,
      [/Lo programamos/, 'Sí, programarlo'],
    ];
  };
  const loadFile = (steps: Steps) => runAssistant(() => runFileLoadFlow(createInteractiveSession({})), { steps });

  it('el email de un archivo se propone y queda igual que con el comando', async () => {
    const assistant = await loadFile(
      fileSteps([
        [EMAIL_QUESTION, 'Sí'],
        [ADDRESS, KEEP],
      ]),
    );

    expect(assistant.error).toBeUndefined();
    expect(emails()).toEqual([{ asunto: 'Va {numero}', para: [TO] }]);

    const stored = takeRows();

    await runCommand(shownCommand(allOutput(assistant), 'fc'), { steps: [] });
    expect(takeRows()).toEqual(stored);
  });

  it('sacarle el email a un archivo no tiene comando equivalente, y no lo guarda', async () => {
    const assistant = await loadFile(fileSteps([[EMAIL_QUESTION, 'No']]));

    expect(assistant.error).toBeUndefined();
    expect(emails()).toEqual([undefined]);
    expect(stripVTControlCharacters(allOutput(assistant).join(''))).not.toContain('--programar');
  });
});
