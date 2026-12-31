import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import type { ItemData, StoredItem } from '../../../modules/items/item-store';
import { stripAnsi } from '../../../ui';
import { openLocalItems } from '../../local-clients';
import { runExportFlow } from '../export.flow';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { offerPdf } from '../pdf.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import {
  approvingSession,
  EMIT,
  historyOf,
  NO_EMIT,
  recordExportRequests,
  recordRequests,
} from './emission-edit.harness';
import { issuedInvoice } from './local-first.fixture';
import { damageClientsBase, emittedRecord, ISSUER_CUIT, removeLocalData } from './saved-clients.fixture';
import { createScreens, withoutTerminal } from './screens';
import { createExportGateway, NOW } from './screens.fixtures';
import { editing, KEEP, rejecting, type ScriptedAnswer, TAB } from './script';

/*
 * Elegir y guardar ítems al cargar un comprobante (PR de ítems guardados en el asistente): el flujo real con un guion
 * estricto y la base de ítems de verdad en la carpeta de datos del test. Todos los datos son ficticios.
 */

const originalTimeZone = process.env.TZ;

process.env.TZ = 'America/Argentina/Buenos_Aires';

let screens = createScreens([]);

vi.mock('../../version', () => ({ CLI_VERSION: '2.7.0' }));

vi.mock('../../../lib/shell/shell-argument', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/shell/shell-argument')>();

  return { ...actual, formatShellCommand: (args: readonly string[]) => actual.formatShellCommand(args, 'linux') };
});

vi.mock('../prompts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../prompts')>()),
  askText: async () => '',
  askTextStep: (...args: Parameters<typeof screens.prompts.askTextStep>) => screens.prompts.askTextStep(...args),
  chooseFromFilterList: (...args: Parameters<typeof screens.prompts.chooseFromFilterList>) =>
    screens.prompts.chooseFromFilterList(...args),
  chooseManyStep: (...args: Parameters<typeof screens.prompts.chooseManyStep>) =>
    screens.prompts.chooseManyStep(...args),
  chooseOrTypeStep: (...args: Parameters<typeof screens.prompts.chooseOrTypeStep>) =>
    screens.prompts.chooseOrTypeStep(...args),
  chooseOne: (...args: Parameters<typeof screens.prompts.chooseOne>) => screens.prompts.chooseOne(...args),
  chooseStep: (...args: Parameters<typeof screens.prompts.chooseStep>) => screens.prompts.chooseStep(...args),
  chooseStepWhileLoading: (...args: Parameters<typeof screens.prompts.chooseStepWhileLoading>) =>
    screens.prompts.chooseStepWhileLoading(...args),
  confirm: (...args: Parameters<typeof screens.prompts.confirm>) => screens.prompts.confirm(...args),
  editRowsStep: (...args: Parameters<typeof screens.prompts.editRowsStep>) => screens.prompts.editRowsStep(...args),
  eraseLastAnswer: () => undefined,
  fitPageSize: () => 12,
  isPromptCancellation: () => false,
}));

// El PDF no se genera: se mira con qué nombre y domicilio arrancan sus preguntas (la entrada que recibe).
vi.mock('../pdf.flow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../pdf.flow')>()),
  offerPdf: vi.fn(async () => undefined),
}));

const exportGateway = createExportGateway();

vi.mock('../../../services/arca/arca-client.factory', () => ({
  ArcaClientFactory: class {
    public createExportGateway() {
      return exportGateway;
    }
  },
}));

vi.mock('../../../modules/config/config.service', () => ({
  ConfigService: class {
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

const CAE = '86400940834693';
const store = () => openLocalItems({ copias: false, cuit: ISSUER_CUIT }).store;
const saved = async (): Promise<readonly StoredItem[]> => store().list();

const REMERA: ItemData = {
  alias: 'remera',
  descripcion: 'Remera lisa',
  moneda: 'PES',
  precio: 15000,
  unidad: 'unidad',
};
const YERBA: ItemData = { descripcion: 'Yerba suelta', moneda: 'PES', precio: 4500.5, unidad: 'kg' };
const CONSULTA: ItemData = { alias: 'consulta', descripcion: 'Consultoría', moneda: 'DOL', precio: 60, unidad: 'hora' };

async function seed(...items: ItemData[]): Promise<StoredItem[]> {
  const created: StoredItem[] = [];

  for (const item of items) {
    created.push(await store().create(item));
  }

  return created;
}

const PICK = /^Ítem \d+:$/;
const TOTAL = /^Importe total de/;
const EDITOR = /^Ítems de /;

const START: Steps = [
  [/comprobante/, 'Factura C'],
  [/A quién/, 'Consumidor final'],
  [/Qué estás facturando/, 'Productos'],
  [/Monto total/, TAB],
];
const END: Steps = [[/Agregamos/, []]];

let errors = '';

async function walk(steps: Steps, run: (session: InteractiveSession) => Promise<unknown> = runInvoiceFlow) {
  screens = createScreens(steps);

  const session = approvingSession();
  const requests = await recordRequests(screens, () => run(session));

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const transcript = () => stripAnsi(screens.transcript() + errors);

function equivalentCommand(shortcut: string): string | undefined {
  const line = screens
    .transcript()
    .split('\n')
    .findLast((candidate) => candidate.includes(`arcli ${shortcut} `));

  return line?.trimEnd();
}

/** Las filas de cada lista de ítems que se abrió. */
const pickRows = (): string[][] =>
  screens.script.chooseFromFilterList.mock.calls
    .filter(([message]) => PICK.test(message))
    .map(([, rows]) => rows.map((row) => stripAnsi(row.label)));

/** Por qué estaba deshabilitado "Confirmar" en cada total que se mostró; sin motivo, nada. */
const confirmReasons = (): unknown[] =>
  screens.script.chooseStep.mock.calls
    .filter(([message]) => TOTAL.test(message))
    .map(([, choices]) => choices.find((choice) => 'value' in choice && choice.value === 'confirmar'))
    .map((choice) => (choice && 'disabled' in choice ? choice.disabled : undefined));

let restoreTerminal: () => void;

beforeAll(() => {
  restoreTerminal = withoutTerminal();
});

afterAll(() => {
  restoreTerminal();

  if (originalTimeZone === undefined) {
    delete process.env.TZ;
  } else {
    process.env.TZ = originalTimeZone;
  }
});

beforeEach(() => {
  removeLocalData();
  errors = '';
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    errors += String(chunk);

    return true;
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(offerPdf).mockClear();
});

describe('elegir un ítem guardado', () => {
  it('pregunta solo la cantidad, emite con sus datos, anota el último uso y el comando usa `@`', async () => {
    await seed(REMERA, YERBA);

    const requests = await walk([
      ...START,
      [PICK, 'Remera lisa'],
      [/^Cantidad:/, '2'],
      [PICK, 'Listo'],
      [TOTAL, 'Confirmar'],
      ...END,
      EMIT,
    ]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 30000 });
    expect(screens.asked.filter((message) => /^(Descripción|Unidad|Importe\??$|Precio)/.test(message))).toEqual([]);
    expect(pickRows()[0]?.at(-1)).toBe('Otro ítem');
    expect(pickRows()[1]?.[0]).toBe('Listo, no agregar más');
    expect(equivalentCommand('fc')).toContain("--item '@remera|2'");
    expect((await emittedRecord(CAE))?.items).toEqual([
      expect.objectContaining({ cantidad: '2.000000', descripcion: 'Remera lisa', precioUnitario: '15000.000000' }),
    ]);
    expect((await saved())[0]).toMatchObject({ alias: 'remera', lastUsedAt: expect.any(String), precio: 15000 });
  });

  it('sin emitir no anota el último uso; sin alias, el comando usa la descripción', async () => {
    await seed(YERBA);
    await walk([
      ...START,
      [PICK, 'Yerba'],
      [/^Cantidad:/, KEEP],
      [PICK, 'Listo'],
      [TOTAL, 'Confirmar'],
      ...END,
      NO_EMIT,
    ]);

    expect(equivalentCommand('fc')).toContain("--item '@Yerba suelta|1'");
    expect((await saved())[0]?.lastUsedAt).toBeUndefined();
  });

  it('cambiar el precio conserva el vínculo y no toca lo guardado; cambiar la descripción lo vuelve escrito', async () => {
    await seed(REMERA);

    const requests = await walk([
      ...START,
      [PICK, 'Remera'],
      [/^Cantidad:/, '2'],
      [PICK, 'Listo'],
      [TOTAL, 'Modificar'],
      [EDITOR, editing({ edit: ['Remera'] })],
      [/^Descripción/, KEEP],
      [/^Cantidad:/, KEEP],
      [/^Unidad:/, ''],
      [/^Precio unitario/, '18.000'],
      [TOTAL, 'Confirmar'],
      ...END,
      EMIT,
    ]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 36000 });
    expect(equivalentCommand('fc')).toContain("--item '@remera|2|18000'");
    expect((await saved())[0]).toMatchObject({ lastUsedAt: expect.any(String), precio: 15000 });

    await walk([
      ...START,
      [PICK, 'Remera'],
      [/^Cantidad:/, '1'],
      [PICK, 'Listo'],
      [TOTAL, 'Modificar'],
      [EDITOR, editing({ edit: ['Remera'] })],
      [/^Descripción/, 'Remera estampada'],
      [/^Cantidad:/, KEEP],
      [/^Unidad:/, ''],
      [/^Importe/, KEEP],
      [TOTAL, 'Confirmar'],
      ...END,
      NO_EMIT,
    ]);

    expect(equivalentCommand('fc')).toContain("--item 'Remera estampada|1|15000'");
  });

  it('Esc vuelve de la cantidad a la lista, y de "Otro ítem" también, sin perder lo cargado', async () => {
    await seed(REMERA);

    const requests = await walk([
      ...START,
      [PICK, 'Remera'],
      [/^Cantidad:/, BACK],
      [PICK, 'Remera'],
      [/^Cantidad:/, '2'],
      [PICK, 'Otro ítem'],
      [/^Descripción del ítem 2/, BACK],
      [PICK, BACK],
      [/^Cantidad:/, KEEP],
      [PICK, 'Otro ítem'],
      [/^Descripción del ítem 2/, 'Envío'],
      [/^Cantidad:/, '1'],
      [/^Unidad:/, ''],
      [/^Importe/, '500'],
      [PICK, 'Listo'],
      [TOTAL, 'Confirmar'],
      ...END,
      NO_EMIT,
    ]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 30500 });
  });

  it('con guardados en otra moneda no los muestra y lo dice; solo en otra moneda, pregunta como siempre', async () => {
    await seed(REMERA, CONSULTA);
    await walk([
      ...START,
      [PICK, BACK],
      [/Monto total/, BACK],
      [/Qué estás/, BACK],
      [/A quién/, BACK],
      [/comprobante/, BACK],
    ]);

    const [, , options] = screens.script.chooseFromFilterList.mock.calls.at(-1) ?? [];

    expect(pickRows()[0]?.some((row) => row.includes('Consultoría'))).toBe(false);
    expect((options as { help?: string }).help).toContain('No se muestra 1 ítem en otra moneda.');
  });

  it('con la base ilegible avisa y pregunta como siempre', async () => {
    damageClientsBase();
    await walk([
      ...START,
      [/^Descripción del ítem 1:/, 'Remera'],
      [/^Cantidad:/, '1'],
      [/^Unidad:/, ''],
      [/^Importe/, '100'],
      [/^Descripción del ítem 2/, ''],
      [TOTAL, 'Confirmar'],
      ...END,
      NO_EMIT,
    ]);

    expect(transcript()).toContain('los ítems se cargan a mano');
  });

  it('también en una nota por período', async () => {
    await seed(REMERA);

    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, 'Consumidor final'],
        [/Qué concepto ajusta la nota/, 'Productos'],
        [/Monto de la nota de crédito/, TAB],
        [PICK, 'Remera'],
        [/^Cantidad:/, '1'],
        [PICK, 'Listo'],
        [TOTAL, 'Confirmar'],
        ...END,
        EMIT,
      ],
      (session) => runNoteFlow(session, 'credito'),
    );

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 15000 });
    expect(equivalentCommand('ncc')).toContain("--item '@remera|1'");
    expect((await saved())[0]?.lastUsedAt).toBeDefined();
  });
});

describe('guardar desde la fila', () => {
  const written: Steps = [
    ...START,
    [/^Descripción del ítem 1:/, 'Gorra'],
    [/^Cantidad:/, '2'],
    [/^Unidad:/, ''],
    [/^Precio unitario/, '900'],
    [/^Descripción del ítem 2/, ''],
    [TOTAL, 'Modificar'],
  ];

  it('queda en los ítems sin preguntar nada, lo emitido no cambia y ya no se puede marcar', async () => {
    const requests = await walk([
      ...written,
      [EDITOR, editing({ save: ['Gorra'] })],
      [TOTAL, 'Modificar'],
      [EDITOR, editing({})],
      [TOTAL, 'Confirmar'],
      ...END,
      EMIT,
    ]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1800 });
    expect(await saved()).toEqual([
      expect.objectContaining({ descripcion: 'Gorra', moneda: 'PES', precio: 900, unidad: 'unidad' }),
    ]);
    expect((await saved())[0]).not.toHaveProperty('alias');
    expect((await saved())[0]?.lastUsedAt).toBeDefined();
    expect(transcript()).toContain('Guardaste "Gorra" en tus ítems.');
    expect(screens.script.editRowsStep.mock.calls.at(-1)?.[1][0]).not.toHaveProperty('canSave');
    expect(equivalentCommand('fc')).toContain("--item '@Gorra|2'");
  });

  it('si no se puede guardar, avisa y la factura sigue', async () => {
    damageClientsBase();

    const requests = await walk([
      ...written,
      [EDITOR, editing({ save: ['Gorra'] })],
      [TOTAL, 'Confirmar'],
      ...END,
      EMIT,
    ]);

    expect(transcript()).toContain('No se guardó "Gorra"');
    expect(requests.at(-1)).toMatchObject({ ImpTotal: 1800 });
  });
});

describe('guardar uno que ya está', () => {
  /** La misma Remera escrita por "Otro ítem", en mayúsculas y sin el alias, marcada con G. */
  const typed = (price: string, ...marked: string[]): Steps => [
    ...START,
    [PICK, 'Otro ítem'],
    [/^Descripción del ítem 1:/, 'REMERA lisa'],
    [/^Cantidad:/, '2'],
    [/^Unidad:/, ''],
    [/^Precio unitario/, price],
    [PICK, 'Listo'],
    [TOTAL, 'Modificar'],
    [EDITOR, editing({ save: marked })],
    [TOTAL, 'Confirmar'],
    ...END,
    EMIT,
  ];

  it('no crea otro: avisa, y con los mismos datos la fila queda vinculada', async () => {
    await seed(REMERA);
    await walk(typed('15.000', 'REMERA'));

    expect(await saved()).toHaveLength(1);
    expect(transcript()).toContain('Ya tenés "Remera lisa" en tus ítems.');
    expect(transcript()).not.toContain('Guardaste');
    expect((await saved())[0]?.lastUsedAt).toBeDefined();
  });

  it('con otro precio no cambia el guardado y sale el escrito', async () => {
    await seed(REMERA);

    const requests = await walk(typed('18.000', 'REMERA'));

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 36000 });
    expect(await saved()).toEqual([expect.objectContaining({ precio: 15000 })]);
    expect(transcript()).toContain('Ya tenés "Remera lisa" en tus ítems, con otros datos: no lo cambié.');
    expect(equivalentCommand('fc')).toContain("--item 'REMERA lisa|2|18000'");
  });

  it('dos filas iguales marcadas juntas guardan uno solo, sin avisar que ya estaba', async () => {
    const row: Steps = [
      [/^Cantidad:/, '1'],
      [/^Unidad:/, ''],
      [/^Precio unitario|^Importe/, '900'],
    ];

    await walk([
      ...START,
      [/^Descripción del ítem 1:/, 'Gorra'],
      ...row,
      [/^Descripción del ítem 2/, 'Gorra'],
      ...row,
      [/^Descripción del ítem 3/, ''],
      [TOTAL, 'Modificar'],
      [EDITOR, editing({ save: ['Gorra', 'Gorra'] })],
      [TOTAL, 'Confirmar'],
      ...END,
      NO_EMIT,
    ]);

    expect(await saved()).toHaveLength(1);
    expect(transcript()).toContain('Guardaste "Gorra" en tus ítems.');
    expect(transcript()).not.toContain('Ya tenés');
  });

  it('también en "Repetir", sobre los ítems del comprobante que se repite', async () => {
    await walk([
      ...START,
      [/^Descripción del ítem 1:/, 'Remera lisa'],
      [/^Cantidad:/, '2'],
      [/^Unidad:/, ''],
      [/^Precio unitario/, '15.000'],
      [/^Descripción del ítem 2/, ''],
      [TOTAL, 'Confirmar'],
      ...END,
      EMIT,
    ]);

    const number = (await emittedRecord(CAE))?.numero ?? 0;

    await seed(REMERA);
    screens = createScreens([
      [/querés repetir/, 'Factura C'],
      [/Cuál repetimos/, `00003-${String(number).padStart(8, '0')}`],
      [/Mismo monto/, 'No'],
      [EDITOR, editing({ save: ['Remera lisa'] })],
      [TOTAL, 'Confirmar'],
      ...END,
      NO_EMIT,
    ]);

    const session = approvingSession(
      {},
      historyOf(11, [issuedInvoice(number, { cae: CAE, concept: 1, netAmount: 30000, total: 30000 })]),
    );

    await recordRequests(screens, () => runRepeatFlow(session));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);
    expect(await saved()).toHaveLength(1);
    expect(transcript()).toContain('Ya tenés "Remera lisa" en tus ítems.');
  });
});

describe('cambio de moneda en los opcionales de A, B y C', () => {
  it('vuelve al total, que no deja confirmar el precio en pesos, y sale el que se escribe', async () => {
    // Barata: en dólares no llega al tope del consumidor final, que se preguntaría antes.
    await seed({ ...REMERA, precio: 100 });

    const requests = await walk([
      ...START,
      [PICK, 'Remera'],
      [/^Cantidad:/, '2'],
      [PICK, 'Listo'],
      [TOTAL, 'Confirmar'],
      [/^¿Agregamos/, ['Moneda extranjera']],
      [/^Moneda del comprobante/, '(USD)'],
      [/^¿Cómo te pagan/, 'En pesos'],
      [/^Cotización de USD/, '1420'],
      [EDITOR, editing({})],
      [TOTAL, 'Modificar'],
      [EDITOR, editing({ edit: ['Remera'] })],
      [/^Descripción/, KEEP],
      [/^Cantidad:/, KEEP],
      [/^Unidad:/, ''],
      [/^Precio unitario/, rejecting('12', ['', /./])],
      [TOTAL, 'Confirmar'],
      NO_EMIT,
    ]);

    expect(requests.at(-1)).toMatchObject({ ImpTotal: 24, MonId: 'DOL' });
    expect(equivalentCommand('fc')).toContain("--item '@remera|2|12'");
    expect(confirmReasons()).toContainEqual(expect.stringContaining('tiene el precio guardado en'));
  });
});

describe('factura E y cambio de moneda', () => {
  const header: Steps = [
    [/Nombre o razón social/, 'ACME LLC'],
    [/Domicilio del cliente/, '123 Main St'],
    [/País de destino/, '212'],
    [/ID impositivo/, '12-3456789'],
    [/Qué exportás/, 'Servicios'],
  ];
  const rest: Steps = [
    [/Forma de pago/, ''],
    [/Actividad/, '620100'],
    [/Fecha de pago/, ''],
    [/Agregamos/, []],
  ];

  async function walkExport(steps: Steps) {
    screens = createScreens(steps);
    vi.spyOn(exportGateway, 'getUnits').mockResolvedValue([
      { id: 7, name: 'unidades' },
      { id: 98, name: 'otras unidades' },
    ]);

    const requests = await recordExportRequests(screens, () => runExportFlow(approvingSession()));

    expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

    return requests;
  }

  it('la unidad que ARCA no tiene va como 98, y el comando usa `@`', async () => {
    await seed(CONSULTA);

    const requests = await walkExport([
      ...header,
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En dólares'],
      [PICK, 'Consultoría'],
      [/^Cantidad:/, '10'],
      [PICK, 'Listo'],
      [TOTAL, 'Confirmar'],
      ...rest,
      NO_EMIT,
    ]);

    expect(requests.at(-1)?.Items.Item).toEqual([
      expect.objectContaining({ Pro_ds: 'Consultoría', Pro_precio_uni: 60, Pro_qty: 10, Pro_umed: 98 }),
    ]);
    expect(equivalentCommand('fe')).toContain("--item '@consulta|10'");
  });

  it('cambiar la moneda no deja confirmar el precio guardado hasta escribirlo', async () => {
    await seed(CONSULTA);

    const requests = await walkExport([
      ...header,
      [/Moneda del comprobante/, 'Dólares'],
      [/Cómo te pagan/, 'En dólares'],
      [PICK, 'Consultoría'],
      [/^Cantidad:/, '10'],
      [PICK, 'Listo'],
      [TOTAL, BACK],
      [/^Cantidad:/, BACK],
      [PICK, BACK],
      [/Cómo te pagan/, BACK],
      [/Moneda del comprobante/, 'Euros'],
      [/Cómo te pagan/, 'En euros'],
      [EDITOR, editing({})],
      [TOTAL, 'Modificar'],
      [EDITOR, editing({ edit: ['Consultoría'] })],
      [/^Descripción/, KEEP],
      [/^Cantidad:/, KEEP],
      [/^Unidad:/, ''],
      [/^Precio unitario/, rejecting('55', ['', /./])],
      [TOTAL, 'Confirmar'],
      ...rest,
      NO_EMIT,
    ]);

    expect(requests.at(-1)?.Items.Item).toEqual([expect.objectContaining({ Pro_precio_uni: 55, Pro_umed: 98 })]);
    expect(equivalentCommand('fe')).toContain("--item '@consulta|10|55'");

    expect(confirmReasons()).toContainEqual(expect.stringContaining('tiene el precio guardado en'));
  });
});
