import { readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripVTControlCharacters } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { formatShellCommand } from '../../../lib/shell/shell-argument';
import { BACK } from '../../../modules/interactive/wizard';
import { openTaskSystem } from '../../../services/process/task-system';
import { createFakeTaskSystem } from '../../../testing/fake-task-system';
import { pendingDatabaseFile, readPendingRows } from '../../../testing/pending-database';
import { PROFILE_CUIT } from '../../__tests__/arca-profile.fixture';
import { CLIENT_CUIT, CLOCK_ASSISTANT_CONFIG } from '../../__tests__/clock.fixture';
import { dataDirectory } from '../../data-directory';
import { openLocalItems } from '../../local-clients';
import { runScheduledFlow } from '../scheduled.flow';
import { askRecipients } from '../send-email';

import { runAssistant, runCommand, useOnePathFixture } from './one-path.fixture';
import { ctrlC, type Steps } from './one-path.prompts';
import { editing, KEEP, rejecting } from './script';

/*
 * "Editar" en "Programados": cada dato que se cambia deja la misma fila que `arcli programadas editar` con sus flags, y
 * sin confirmar no se toca nada. Hoy es el 10/11/2026.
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
vi.mock('../send-email', async (original) => {
  const actual = await original<typeof import('../send-email')>();

  return { ...actual, askRecipients: vi.fn(actual.askRecipients) };
});

const profile = useOnePathFixture();

beforeEach(() => {
  vi.mocked(openTaskSystem).mockReturnValue(createFakeTaskSystem());
  const claveArchivo = join(profile.configDirectory, 'email.clave');

  writeFileSync(claveArchivo, 'contraseña-ficticia\n', { mode: 0o600 });
  profile.writeConfig(
    profile.configWith(profile.healthy, {
      ...CLOCK_ASSISTANT_CONFIG,
      email: { claveArchivo, servidor: 'smtp.ficticia.test', usuario: 'ana@ficticia.test' },
      emisor: { domicilio: 'Calle 123', inicioActividades: '20200301', razonSocial: 'Ana Gomez' },
    }),
  );
});

const location = () => ({ cuit: PROFILE_CUIT, dataDirectory: dataDirectory(), environment: 'testing' as const });
const rows = () => readPendingRows(location());

/** Lo programado, sin lo que cambia en cada corrida; después se borra, para la otra. */
function takeRows(): unknown[] {
  const found = rows().map((row) =>
    JSON.parse(
      JSON.stringify(row, (key, value: unknown) =>
        key === 'id' || /^(?:creado|actualizado)|_at$|_el$|El$/.test(key) ? undefined : value,
      ).replaceAll(/"serie":\{"id":"[^"]+"/g, '"serie":{"id":""'),
    ),
  );
  const directory = dataDirectory();

  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => /pendientes[^/]*\.db/.test(name))
    .forEach((name) => rmSync(join(directory, name)));

  return found;
}

async function program(args: readonly string[]): Promise<string> {
  const saved = await runCommand([...args, '--programar', '+5', '--testing', '--emitir'], { steps: [] });

  expect(saved.error).toBeUndefined();
  expect(rows()).toHaveLength(1);

  return (rows()[0] as { readonly id: string }).id;
}

const LIST = /Qué querés cambiar/;
const MENU = /Qué hacemos con los programados/;

/** Entrar a "Editar" del único programado, y lo que sigue. */
const inEditor = (...steps: Steps): Steps => [[MENU, '·'], [/Qué hacemos con este/, 'Editar'], ...steps, [MENU, BACK]];

const DONE = [
  [LIST, 'Listo'],
  [/Lo cambiamos/, 'Sí, cambiarlo'],
] as const;

const assist = (steps: Steps, onAsk?: (message: string) => void) =>
  runAssistant(() => runScheduledFlow({}), { ...(onAsk ? { onAsk } : {}), steps });

const output = (run: { readonly after: readonly string[]; readonly before: readonly string[] }) =>
  stripVTControlCharacters([...run.before, ...run.after].join(''));

const FA = ['fa', '-m', '1210', '--cs', '--cuit', String(CLIENT_CUIT), '--ir-ri', '--alicuota', '21'];
const FC = ['fc', '-m', '15000', '--cs', '--consumidor-final'];
const FE = [
  'factura',
  'e',
  '--receptor-nombre',
  'ACME LLC',
  '--receptor-domicilio',
  '1 Main St',
  '--pais-destino',
  'estados unidos',
  '--cuit-pais',
  '55000002126',
  '--item',
  'Consultoria|1|100|unidades',
  '--cm',
  '1450,25',
];

const FCE_A = [
  'fcea',
  '-m',
  '5000000',
  '--cs',
  '--cuit',
  String(CLIENT_CUIT),
  '--ir-ri',
  '--cbu',
  '0110599520000012345678',
];
const NCC = ['ncc', '-m', '1000', '--cs', '--consumidor-final', '--pd', '1/11', '--ph', '10/11'];

const FAMILIES: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['Factura A', FA],
  ['Factura B', ['fb', '-m', '1000', '--cs', '--consumidor-final']],
  ['Factura C', FC],
  ['Factura C todos los meses', [...FC, '--repetir', 'mensual']],
  ['FCE A', FCE_A],
  ['Recibo C', ['rc', '-m', '1000', '--cs', '--consumidor-final']],
  ['Factura E', FE],
  ['Nota de crédito C', NCC],
];

/** Un dato: lo que responde el asistente y los flags que dicen lo mismo. */
const EDITS: ReadonlyArray<readonly [string, { readonly flags: readonly string[]; readonly steps: Steps }]> = [
  [
    'el día',
    {
      flags: ['--programar', '17/11/2026'],
      steps: [
        [LIST, 'Sale el'],
        [/Qué día sale/, '17/11/2026'],
      ],
    },
  ],
  [
    'el monto',
    {
      flags: ['--monto', '18000'],
      steps: [
        [LIST, 'Monto'],
        [/Monto total/, '18000'],
      ],
    },
  ],
  [
    'el email',
    {
      flags: ['--email', 'cliente@ficticia.test'],
      steps: [
        [LIST, 'Email'],
        [/por email cuando salga/, 'Sí'],
        [/^Email \(/, 'cliente@ficticia.test'],
      ],
    },
  ],
];

const RECEIVER: Steps = [
  [LIST, 'Receptor'],
  [/A quién/, 'CUIT'],
  [/CUIT/, String(CLIENT_CUIT)],
  [/Condición frente al IVA/, 'Responsable inscripto'],
];

async function sameAsCommand(args: readonly string[], steps: Steps, flags: readonly string[]): Promise<void> {
  await program(args);

  const run = await assist(inEditor(...steps, ...DONE));

  expect(run.error).toBeUndefined();
  expect(run.requests).toEqual([]);
  expect(output(run)).toContain(`arcli programadas editar`);
  expect(output(run).replaceAll(/\s+/g, ' ')).toContain(formatShellCommand(flags, 'linux'));

  const edited = takeRows();
  const id = await program(args);
  const command = await runCommand(['programadas', 'editar', id, ...flags, '--testing', '--emitir'], { steps: [] });

  expect(command.error).toBeUndefined();
  expect(takeRows()).toEqual(edited);
}

describe.each(FAMILIES)('%s: editar un dato deja la misma fila que el comando', (name, args) => {
  // En la E no se escribe el monto: son sus ítems.
  it.each(EDITS.filter(([edit]) => name !== 'Factura E' || edit !== 'el monto'))('%s', async (_edit, edit) => {
    await sameAsCommand(args, edit.steps, edit.flags);
  });

  it.skipIf(name === 'Factura C todos los meses' || name.startsWith('Nota') || name === 'Factura E')(
    'si se repite',
    async () => {
      await sameAsCommand(
        args,
        [
          [LIST, 'Se repite'],
          [/Se repite/, 'Todos los meses'],
        ],
        ['--repetir', 'mensual'],
      );
    },
  );
});

describe('lo demás que se puede cambiar', () => {
  it('deja de repetirse', async () => {
    await sameAsCommand(
      [...FC, '--repetir', 'mensual'],
      [
        [LIST, 'Se repite'],
        [/Se repite/, 'Solo una vez'],
      ],
      ['--sin-repetir'],
    );
  });

  it('deja de mandarse por email', async () => {
    await sameAsCommand(
      [...FC, '--email', 'cliente@ficticia.test'],
      [
        [LIST, 'Email'],
        [/por email cuando salga/, 'No'],
      ],
      ['--sin-email'],
    );
  });

  it('el receptor', async () => {
    await sameAsCommand(FC, RECEIVER, ['--cuit', String(CLIENT_CUIT), '--ir', 'responsable-inscripto']);
  });

  it('varios datos de una vez', async () => {
    await sameAsCommand(
      FC,
      [...EDITS[0]![1].steps, ...EDITS[1]![1].steps],
      ['--programar', '17/11/2026', '--monto', '18000'],
    );
  });

  it('los ítems, sin perder el precio de ese día del que no se toca', async () => {
    const items = openLocalItems({ copias: false, cuit: PROFILE_CUIT }).store;

    await items.create({ alias: 'remera', descripcion: 'Remera lisa', moneda: 'PES', precio: 15000, unidad: 'unidad' });

    await sameAsCommand(
      ['fc', '--item', '@remera|2', '--item', 'Envio|1|500|unidad', '--cp', '--consumidor-final'],
      [
        [LIST, 'Ítems'],
        [/^Ítems de/, editing({ edit: ['Envio'] })],
        [/^Descripción del ítem 2/, KEEP],
        [/^Cantidad:/, KEEP],
        [/^Unidad:/, ''],
        [/^Importe:/, '900'],
        [/^Importe total de/, 'Confirmar'],
      ],
      ['--item', '@remera|2', '--item', 'Envio|1|900'],
    );
  });

  it('los ítems de la E', async () => {
    await sameAsCommand(
      FE,
      [
        [LIST, 'Ítems'],
        [/^Ítems de/, editing({ edit: ['Consultoria'] })],
        [/^Descripción del ítem 1/, KEEP],
        [/^Cantidad:/, KEEP],
        [/^Unidad:/, ''],
        [/^(?:Importe|Precio unitario)/, '150'],
        [/^Importe total/, 'Confirmar'],
      ],
      ['--item', 'Consultoria|1|150'],
    );
  });

  it('el cliente de la E', async () => {
    await sameAsCommand(
      FE,
      [
        [LIST, 'Cliente'],
        [/cliente del exterior/, 'Globex Inc'],
        [/Domicilio del cliente/, '2 Side St'],
        // Con otro cliente, su país y su ID impositivo, como al emitir.
        [/País de destino/, 'uruguay'],
        [/CUIT del país/, ''],
        [/ID impositivo/, 'UY-99'],
      ],
      [
        '--receptor-nombre',
        'Globex Inc',
        '--receptor-domicilio',
        '2 Side St',
        '--pais-destino',
        'URUGUAY',
        '--id-impositivo',
        'UY-99',
      ],
    );
  });

  it('el mismo cliente de la E con otro domicilio no vuelve a preguntar el país', async () => {
    await sameAsCommand(
      FE,
      [
        [LIST, 'Cliente'],
        [/cliente del exterior/, KEEP],
        [/Domicilio del cliente/, '2 Side St'],
      ],
      ['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '2 Side St'],
    );
  });
});

const amount = (typed: string | typeof KEEP): Steps => [
  [LIST, 'Monto'],
  [/Monto total/, typed],
];

describe('volver a entrar a un dato ya cambiado', () => {
  it('con Enter, el cambio queda', async () => {
    await sameAsCommand(FC, [...amount('18000'), ...amount(KEEP)], ['--monto', '18000']);
  });

  it('el receptor, con Enter en todo, queda cambiado y no se vuelve a escribir', async () => {
    await sameAsCommand(
      FC,
      [
        ...RECEIVER,
        [LIST, 'Receptor'],
        [/A quién/, 'CUIT'],
        [/CUIT/, KEEP],
        [/Condición frente al IVA/, 'Responsable inscripto'],
      ],
      ['--cuit', String(CLIENT_CUIT), '--ir', 'responsable-inscripto'],
    );
  });

  it('el cliente de la E, con Enter, queda cambiado', async () => {
    await sameAsCommand(
      FE,
      [
        [LIST, 'Cliente'],
        [/cliente del exterior/, KEEP],
        [/Domicilio del cliente/, '2 Side St'],
        [LIST, 'Cliente'],
        [/cliente del exterior/, KEEP],
        [/Domicilio del cliente/, KEEP],
      ],
      ['--receptor-nombre', 'ACME LLC', '--receptor-domicilio', '2 Side St'],
    );
  });

  it('volver a escribir lo programado ya no es un cambio', async () => {
    await program(FC);
    const before = rows();
    const run = await assist(inEditor(...amount('18000'), ...amount('15000'), [LIST, 'Listo']));

    expect(run.error).toBeUndefined();
    expect(output(run)).not.toContain('arcli programadas editar');
    expect(rows()).toEqual(before);
  });
});

/** Un dato de los de "más": lo programado, lo que se responde y los flags que dicen lo mismo. */
const MORE: ReadonlyArray<readonly [string, readonly string[], Steps, readonly string[]]> = [
  [
    'el concepto',
    FC,
    [
      [LIST, 'Concepto'],
      [/Qué estás facturando/, 'Productos'],
    ],
    ['--concepto', 'productos'],
  ],
  [
    'el período del servicio',
    FC,
    [
      [LIST, 'Período del servicio'],
      [/Servicio desde/, '01/11/2026'],
      [/Servicio hasta/, '30/11/2026'],
    ],
    ['--sd', '01/11/2026', '--sh', '30/11/2026'],
  ],
  [
    'el vencimiento',
    FC,
    [
      [LIST, 'Vencimiento del pago'],
      [/Vencimiento del pago/, '30/11/2026'],
    ],
    ['--vto', '30/11/2026'],
  ],
  [
    'la moneda',
    ['fc', '-m', '100', '--cs', '--consumidor-final'],
    [
      [LIST, 'Moneda'],
      [/Moneda/, 'Dólares'],
      [/Cómo te pagan/, 'En pesos'],
      [/cotización/i, '1500'],
    ],
    ['--moneda', 'USD', '--cm', '1500'],
  ],
  [
    'la alícuota',
    FA,
    [
      [LIST, 'Alícuota'],
      [/Alícuota de IVA/, '10,5'],
    ],
    ['--alicuota', '10.5'],
  ],
  [
    'el importe exento',
    FA,
    [
      [LIST, 'Importe exento'],
      [/Parte exenta/, '100'],
    ],
    ['--exento', '100'],
  ],
  [
    'el importe no gravado',
    FA,
    [
      [LIST, 'Importe no gravado'],
      [/Parte no gravada/, '100'],
    ],
    ['--nogravado', '100'],
  ],
  [
    'la descripción',
    FC,
    [
      [LIST, 'Descripción'],
      [/Descripción del comprobante/, 'Honorarios'],
    ],
    ['--descripcion', 'Honorarios'],
  ],
  [
    'la condición de venta',
    FC,
    [
      [LIST, 'Condición de venta'],
      [/Condición de venta/, 'Cheque'],
    ],
    ['--condicion-venta', 'cheque'],
  ],
  [
    'el punto de venta',
    FC,
    [
      [LIST, 'Punto de venta'],
      [/Punto de venta/, '5'],
    ],
    ['--punto-venta', '5'],
  ],
  [
    'la modalidad de la FCE',
    FCE_A,
    [
      [LIST, 'Modalidad de transferencia'],
      [/Modalidad de transferencia/, 'ADC'],
    ],
    ['--transferencia', 'adc'],
  ],
  [
    'el CBU de la FCE',
    FCE_A,
    [
      [LIST, 'CBU y alias'],
      [/CBU del emisor/, '2850590940090418135201'],
      [/Alias del CBU/, ''],
    ],
    ['--cbu', '2850590940090418135201'],
  ],
  [
    'el período de una nota',
    NCC,
    [
      [LIST, 'Período asociado'],
      [/Período desde/, '05/11/2026'],
      [/Período hasta/, KEEP],
    ],
    ['--pd', '05/11/2026', '--ph', '10/11/2026'],
  ],
  [
    'la forma de pago de la E',
    FE,
    [
      [LIST, 'Forma de pago'],
      [/Forma de pago/, 'Contado'],
    ],
    ['--forma-pago', 'Contado'],
  ],
  [
    'la moneda de la E',
    FE,
    [
      [LIST, 'Moneda'],
      [/Moneda del comprobante/, 'Pesos'],
    ],
    ['--moneda', 'PES'],
  ],
  [
    'el idioma de la E',
    FE,
    [
      [LIST, 'Idioma'],
      [/Idioma del comprobante/, 'Inglés'],
    ],
    ['--idioma', '2'],
  ],
  [
    'las observaciones de la E',
    FE,
    [
      [LIST, 'Observaciones'],
      [/^Observaciones \(/, 'Gracias'],
    ],
    ['--observaciones', 'Gracias'],
  ],
  [
    'las observaciones comerciales de la E',
    FE,
    [
      [LIST, 'Observaciones comerciales'],
      [/Observaciones comerciales/, 'Neto 30'],
    ],
    ['--obs-comerciales', 'Neto 30'],
  ],
  [
    'la actividad de la E',
    FE,
    [
      [LIST, 'Actividad'],
      [/Actividad de WSFEX/, '479100'],
    ],
    ['--actividad', '479100'],
  ],
  [
    'la fecha de pago de la E',
    FE,
    [
      [LIST, 'Fecha de pago'],
      [/Fecha de pago/, '30/11/2026'],
    ],
    ['--fecha-pago', '30/11/2026'],
  ],
  [
    'el ID impositivo de la E',
    FE,
    [
      [LIST, 'ID impositivo'],
      [/ID impositivo/, 'US-12'],
    ],
    ['--id-impositivo', 'US-12'],
  ],
  [
    'el destino de la E',
    FE,
    [
      [LIST, 'País de destino'],
      [/País de destino/, 'uruguay'],
      [/CUIT del país/, ''],
      [/ID impositivo/, 'UY-1'],
    ],
    ['--pais-destino', 'URUGUAY', '--id-impositivo', 'UY-1'],
  ],
];

describe('los demás datos: la misma fila que el comando', () => {
  it.each(MORE)('%s', async (_name, args, steps, flags) => {
    await sameAsCommand(args, steps, flags);
  });
});

describe('lo que ya se sabe no se vuelve a escribir', () => {
  it('programado con un CUIT, al email se le pasa de quién es: en producción propone el guardado', async () => {
    await sameAsCommand(
      FA,
      [
        [LIST, 'Email'],
        [/por email cuando salga/, 'Sí'],
        [/^Email \(/, 'cliente@ficticia.test'],
      ],
      ['--email', 'cliente@ficticia.test'],
    );

    expect(vi.mocked(askRecipients).mock.calls[0]?.[1]).toMatchObject({
      document: { number: CLIENT_CUIT, typeCode: 80 },
    });
  });

  it('al cambiar solo la condición de IVA, el CUIT queda', async () => {
    await sameAsCommand(
      FA,
      [
        [LIST, 'Receptor'],
        [/A quién/, 'CUIT'],
        [/CUIT/, KEEP],
        [/Condición frente al IVA/, 'Responsable monotributo'],
      ],
      ['--cuit', String(CLIENT_CUIT), '--ir', 'responsable-monotributo'],
    );
  });

  it('el nombre de un pasaporte es un cambio', async () => {
    await sameAsCommand(
      ['fb', '-m', '1000', '--cs', '--pasaporte', '123456', '--receptor-nombre', 'John Doe', '--ir-cf'],
      [
        [LIST, 'Receptor'],
        [/A quién/, 'pasaporte'],
        [/asaporte/, KEEP],
        [/Condición frente al IVA/, 'Consumidor final'],
        [/Nombre/, 'Jane Doe'],
      ],
      ['--pasaporte', '123456', '--ir-cf', '--receptor-nombre', 'Jane Doe'],
    );
  });

  it('un importe rechazado no nombra opciones del comando', async () => {
    await sameAsCommand(
      FC,
      [
        [LIST, 'Monto'],
        [/Monto total/, rejecting('18000', ['20000000', /requiere identificar al consumidor final\.$/])],
      ],
      ['--monto', '18000'],
    );
  });
});

describe('sin confirmar no se cambia nada', () => {
  const cases: ReadonlyArray<readonly [string, Steps]> = [
    ['volviendo desde la lista', [...EDITS[1]![1].steps, [LIST, BACK]]],
    [
      'volviendo desde una pregunta',
      [
        [LIST, 'Monto'],
        [/Monto total/, BACK],
        [LIST, BACK],
      ],
    ],
    ['con "No"', [...EDITS[1]![1].steps, [LIST, 'Listo'], [/Lo cambiamos/, 'No, dejarlo como estaba']]],
    [
      'volviendo desde la pregunta final',
      [...EDITS[1]![1].steps, [LIST, 'Listo'], [/Lo cambiamos/, BACK], [LIST, BACK]],
    ],
    ['con "Listo" sin cambiar nada', [[LIST, 'Listo']]],
    [
      'escribiendo lo mismo',
      [
        [LIST, 'Monto'],
        [/Monto total/, KEEP],
        [LIST, 'Listo'],
      ],
    ],
  ];

  it.each(cases)('%s', async (_name, steps) => {
    await program(FC);
    const before = rows();
    const run = await assist(inEditor(...steps));

    expect(run.error).toBeUndefined();
    expect(rows()).toEqual(before);
  });

  it.each([1, 2, 3, 4, 5, 6])('con Ctrl+C en la pregunta %i', async (cut) => {
    await program(FC);
    const before = rows();
    let asked = 0;
    const steps = inEditor(...EDITS[1]![1].steps, ...DONE).slice(0, cut - 1);
    const run = await assist(steps, () => {
      asked += 1;

      if (asked === cut) {
        throw ctrlC();
      }
    });

    expect(run.error).toBeDefined();
    expect(rows()).toEqual(before);
  });

  it('un dato que no se puede se dice y vuelve a la lista, sin perder el resto', async () => {
    // Con un vencimiento escrito, un día posterior a él no puede ser.
    await program([...FC, '--vto', '20/11/2026']);
    const run = await assist(
      inEditor(...EDITS[1]![1].steps, [LIST, 'Sale el'], [/Qué día sale/, '25/11/2026'], ...DONE),
    );

    expect(run.error).toBeUndefined();
    // Lo que rechaza el motor, con su texto.
    expect(stripVTControlCharacters(vi.mocked(process.stderr.write).mock.calls.join(''))).toMatch(/vencimiento/i);
    expect(rows()[0]).toMatchObject({ total_centavos: 1_800_000 });
    expect(rows()[0]?.contexto?.programada?.para).toBe('2026-11-15');
  });

  it('si sale mientras está abierta la lista, no se guarda nada y se dice', async () => {
    await program(FC);
    const before = rows();
    const run = await assist(inEditor(...EDITS[1]![1].steps, ...DONE), (message) => {
      if (/Lo cambiamos/.test(message)) {
        // Como si mientras tanto le hubiera tocado salir.
        const database = new DatabaseSync(pendingDatabaseFile(location()));

        database.exec("UPDATE pendientes SET estado = 'emitido'");
        database.close();
      }
    });

    expect(run.error).toBeUndefined();
    expect(stripVTControlCharacters(vi.mocked(process.stderr.write).mock.calls.join(''))).toContain(
      'No se cambió nada',
    );
    expect(rows()).toEqual([{ ...before[0], estado: 'emitido' }]);
  });
});
