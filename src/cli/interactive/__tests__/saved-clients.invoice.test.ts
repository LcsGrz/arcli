import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BACK } from '../../../modules/interactive/wizard';
import { WSFE_POINT_3 } from '../../../testing/arca-gateways';
import { stripAnsi } from '../../../ui';
import { runInvoiceFlow } from '../invoice.flow';
import { runNoteFlow } from '../note.flow';
import { offerPdf } from '../pdf.flow';
import { runRepeatFlow } from '../repeat.flow';
import type { InteractiveSession } from '../session';

import {
  approvingSession,
  EDIT,
  editLists,
  EMIT,
  emitted,
  NO_EMIT,
  recordRequests,
  WHAT_TO_EDIT,
} from './emission-edit.harness';
import {
  ACME,
  ACME_US,
  COOP,
  damageClientsBase,
  emittedRecord,
  EXENTO_SIN_DOC,
  JUAN,
  KIOSCO,
  occurrences,
  removeLocalData,
  savedClient,
  seedClients,
  SIN_DOC,
  UNREADABLE_CLIENTS,
} from './saved-clients.fixture';
import { createScreens, withoutTerminal } from './screens';
import { createExportGateway, NOW } from './screens.fixtures';
import type { ScriptedAnswer } from './script';

/*
 * CLIENTES-1 PR 4, tests primero (docs/backlog/diseno-clientes-1-4.md §2 y §4, "Decidido el 4/12"): "Cliente
 * guardado…" al facturar (A, B, C, FCE, recibos y notas por período), el documento escrito que ya está guardado (P4 b),
 * "No, editar datos" sobre lo precargado, el PDF, el comando equivalente con `--cliente` (P1 a), lo emitido con el
 * vínculo y el último uso, y la base que no se puede leer (§5). El flujo real con un guion estricto y la base de
 * clientes de verdad en la carpeta de datos del test.
 *
 * Lo que el diseño no fija y estos tests suponen (ver el informe de la tarea):
 * - "Cliente guardado…" es una opción más de "¿A quién le facturás?" (`chooseStep`), arriba de todo.
 * - La lista de clientes es `chooseFromFilterList`, con una pregunta que nombra "cliente", y cada fila tiene la razón
 *   social.
 * - La pregunta del documento ya guardado es "Es tu cliente ACME S.A. ¿Usamos sus datos?", con "Sí, usar sus datos" y
 *   "No, seguir a mano".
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
    public close() {}
    public changeValues() {}
  },
}));

type Steps = ReadonlyArray<readonly [RegExp, ScriptedAnswer]>;

/** El CAE con que aprueba `approvingSession`. */
const CAE = '86400940834693';
/** "Cliente guardado…" en "¿A quién…?" (la opción, por el comienzo de su nombre). */
const SAVED_CLIENT = 'Cliente guardado';
/** La lista de clientes guardados que abre esa opción. */
const CLIENT_LIST = /cliente/i;

let errors = '';

/** Corre el flujo con el guion: las solicitudes para ARCA, y lo escrito en stdout (la transcripción) y en stderr. */
async function walk(steps: Steps, run: () => Promise<unknown>) {
  screens = createScreens(steps);

  const requests = await recordRequests(screens, run);

  expect(screens.remaining(), 'quedaron respuestas del guion sin preguntar').toBe(0);

  return requests;
}

const invoice = (session: InteractiveSession) => () => runInvoiceFlow(session);
const receipt = (session: InteractiveSession) => () => runInvoiceFlow(session, true);

/** Las opciones de cada "¿A quién…?" que se preguntó, sin color. */
function receiverOptions(): string[][] {
  return screens.script.chooseStep.mock.calls
    .filter(([message]) => /^¿A quién/.test(message))
    .map(([, choices]) =>
      choices.flatMap((choice) =>
        'name' in choice && typeof choice.name === 'string' ? [stripAnsi(choice.name)] : [],
      ),
    );
}

/** Las filas de cada lista de clientes que se abrió, sin color. */
function clientLists(): string[][] {
  return screens.script.chooseFromFilterList.mock.calls
    .filter(([message]) => CLIENT_LIST.test(message))
    .map(([, rows]) => rows.map((row) => stripAnsi(row.label)));
}

/** Las líneas con el comando equivalente que se mostró en cada vista previa. */
function equivalentCommands(shortcut: string): string[] {
  return screens
    .transcript()
    .split('\n')
    .flatMap((line) => {
      const start = line.indexOf(`arcli ${shortcut} `);

      return start < 0 ? [] : [line.slice(start).trimEnd()];
    });
}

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

describe('"Cliente guardado…" en "¿A quién le facturás?" (CLIENTES-1 PR 4)', () => {
  it('va arriba de todo, solo si hay un cliente que sirva para la letra (la A, con CUIT y no del exterior)', async () => {
    await seedClients(JUAN, ACME_US);
    await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, BACK],
        [/comprobante/, BACK],
      ],
      invoice(approvingSession()),
    );

    // Un DNI y uno del exterior no sirven para la A: no se ofrece.
    expect(receiverOptions()[0]?.some((name) => name.startsWith(SAVED_CLIENT))).toBe(false);

    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, BACK],
        [/comprobante/, BACK],
      ],
      invoice(approvingSession()),
    );

    // En la C sirve el del DNI.
    expect(receiverOptions()[0]?.[0]).toMatch(/^Cliente guardado…/);
  });

  it('sin clientes guardados no se ofrece', async () => {
    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, BACK],
        [/comprobante/, BACK],
      ],
      invoice(approvingSession()),
    );

    expect(receiverOptions()[0]?.some((name) => name.startsWith(SAVED_CLIENT))).toBe(false);
  });

  it('se ofrece en la FCE A, en los recibos y en las notas por período', async () => {
    await seedClients(ACME);
    await walk(
      [
        [/comprobante/, 'Factura de crédito electrónica A'],
        [/A quién/, BACK],
        [/comprobante/, BACK],
      ],
      invoice(approvingSession()),
    );
    expect(receiverOptions()[0]).toContain('Con CUIT');
    expect(receiverOptions()[0]?.[0]).toMatch(/^Cliente guardado/);

    await walk(
      [
        [/recibo querés/, 'Recibo C'],
        [/A quién le hacés el recibo/, BACK],
        [/recibo querés/, BACK],
      ],
      receipt(approvingSession()),
    );
    expect(receiverOptions()[0]?.[0]).toMatch(/^Cliente guardado/);

    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A un período'],
        [/Período desde/, '01/10/2026'],
        [/Período hasta/, '31/10/2026'],
        [/A quién va la nota/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué concepto ajusta la nota/, 'Servicios'],
        [/Monto de la nota de crédito/, '1.000'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runNoteFlow(approvingSession(), 'credito'),
    ).then((requests) => {
      expect(requests.at(-1)).toMatchObject({ CondicionIVAReceptorId: 1, DocNro: 30712222227, DocTipo: 80 });
    });
  });

  it('la lista solo tiene los que sirven para la letra; elegir uno carga el receptor y saltea el número y la condición', async () => {
    await seedClients(ACME, COOP, JUAN, ACME_US);

    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué estás facturando/, 'Productos y servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );
    const [rows = []] = clientLists();

    // A: con CUIT y no del exterior. El del DNI y el del exterior no están.
    expect(rows.some((row) => row.includes('ACME S.A.'))).toBe(true);
    expect(rows.some((row) => row.includes('Cooperativa Exenta Ltda'))).toBe(true);
    expect(rows.some((row) => row.includes('Juan Pérez') || row.includes('ACME LLC'))).toBe(false);
    expect(screens.asked.some((message) => /CUIT del receptor|Condición frente al IVA/.test(message))).toBe(false);
    expect(requests.at(-1)).toMatchObject({ CondicionIVAReceptorId: 1, DocNro: 30712222227, DocTipo: 80 });
  });

  it('un cliente con una condición que no sirve para la letra: la regla del comando y vuelve a la lista', async () => {
    await seedClients(ACME, COOP);

    const requests = await walk(
      [
        [/comprobante/, 'Factura A'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Cooperativa Exenta Ltda'],
        [CLIENT_LIST, 'ACME S.A.'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );

    // La misma regla que `fa --cliente coop` (billing.saved-client.ts, decidida el 4/12): no va en la A.
    expect(stripAnsi(screens.transcript() + errors)).toMatch(
      /Cooperativa Exenta Ltda\)? es .*exento.*no va en una Factura A/is,
    );
    expect(clientLists()).toHaveLength(2);
    expect(requests.at(-1)).toMatchObject({ DocNro: 30712222227 });
  });

  it('en el recibo C, uno con DNI va como consumidor final identificado', async () => {
    await seedClients(JUAN);

    const requests = await walk(
      [
        [/recibo querés/, 'Recibo C'],
        [/A quién le hacés el recibo/, SAVED_CLIENT],
        [CLIENT_LIST, 'Juan Pérez'],
        [/Qué estás cobrando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      receipt(approvingSession()),
    );

    expect(requests.at(-1)).toMatchObject({ CondicionIVAReceptorId: 5, DocNro: 12345678, DocTipo: 96 });
  });
});

describe('lo emitido a un cliente elegido de la lista (CLIENTES-1 PR 4)', () => {
  const acmeInvoiceA: Steps = [
    [/comprobante/, 'Factura A'],
    [/A quién/, SAVED_CLIENT],
    [CLIENT_LIST, 'ACME S.A.'],
    [/Qué estás facturando/, 'Productos y servicios'],
    [/Monto total/, '1.210'],
    [/Agregamos/, []],
  ];

  it('el comando equivalente usa --cliente y no repite el receptor (P1 a)', async () => {
    await seedClients(ACME);
    await walk([...acmeInvoiceA, NO_EMIT], invoice(approvingSession()));

    const [command] = equivalentCommands('fa');

    expect(command).toMatch(/ --cliente acme( |$)/);
    expect(command).not.toMatch(/--cuit|--ir|--receptor-nombre|--receptor-domicilio/);
  });

  it('emite con el documento y la condición guardados, y queda con el vínculo y el último uso', async () => {
    await seedClients(ACME);

    const session = approvingSession();

    await walk([...acmeInvoiceA, EMIT], invoice(session));

    const client = await savedClient('acme');

    expect(emitted(session)).toEqual([
      expect.objectContaining({ CondicionIVAReceptorId: 1, DocNro: 30712222227, DocTipo: 80 }),
    ]);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
    expect(client?.lastUsedAt).toBeDefined();
  });

  it('el PDF arranca con el nombre y el domicilio del cliente', async () => {
    await seedClients(ACME);
    await walk([...acmeInvoiceA, EMIT], invoice(approvingSession()));

    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({
      receiverAddress: 'Av. Siempreviva 742, CABA',
      receiverName: 'ACME S.A.',
    });
  });

  it('"No, editar datos": el receptor y la condición están en la lista; cambiar la condición deja --cliente y suma --ir', async () => {
    await seedClients(ACME);

    const requests = await walk(
      [
        ...acmeInvoiceA,
        EDIT,
        [WHAT_TO_EDIT, ['Condición frente al IVA']],
        [/Condición frente al IVA/, 'Responsable monotributo'],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );

    expect(editLists(screens)[0]?.labels).toEqual(expect.arrayContaining(['Receptor', 'Condición frente al IVA']));
    expect(requests.at(-1)).toMatchObject({ CondicionIVAReceptorId: 6, DocNro: 30712222227 });

    const command = equivalentCommands('fa').at(-1);

    // Solo lo cambiado a mano, encima del cliente (los flags ganan).
    expect(command).toMatch(/ --cliente acme /);
    expect(command).toMatch(/ --ir responsable-monotributo( |$)/);
    expect(command).not.toMatch(/--cuit|--receptor-nombre/);
  });

  it('"No, editar datos" con otro receptor escrito a mano: ya no es el cliente', async () => {
    await seedClients(ACME);

    const session = approvingSession();
    const requests = await walk(
      [
        ...acmeInvoiceA,
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién/, 'Con CUIT'],
        [/CUIT del receptor/, '20-20179706-4'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        EMIT,
        // Ya no es el cliente: se ofrece guardar el escrito (CLIENTES-1 PR 5).
        [/^¿Guardamos a CUIT 20-20179706-4 como cliente para la próxima\?/, 'No'],
      ],
      invoice(session),
    );

    expect(requests.at(-1)).toMatchObject({ DocNro: 20201797064 });
    expect(equivalentCommands('fa').at(-1)).toMatch(/ --cuit 20201797064 /);
    expect(equivalentCommands('fa').at(-1)).not.toContain('--cliente');
    expect(await emittedRecord(CAE)).toMatchObject({ receptorNumeroDocumento: '20201797064' });
    expect((await emittedRecord(CAE))?.clienteId).toBeUndefined();
    expect((await savedClient('acme'))?.lastUsedAt).toBeUndefined();
  });
});

describe('un documento escrito a mano que ya está guardado (CLIENTES-1 PR 4, P4 b)', () => {
  const typedAcme: Steps = [
    [/comprobante/, 'Factura A'],
    [/A quién/, 'Con CUIT'],
    [/CUIT del receptor/, '30-71222222-7'],
  ];
  const ASKS_TO_USE = /^Es tu cliente ACME S\.A\.\s+¿Usamos sus datos\?/;

  it('"Sí, usar sus datos" es como elegirlo de la lista: saltea la condición, --cliente y el vínculo', async () => {
    await seedClients(ACME);

    const session = approvingSession();

    await walk(
      [
        ...typedAcme,
        [ASKS_TO_USE, 'Sí, usar sus datos'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(session),
    );

    const client = await savedClient('acme');

    expect(emitted(session)).toEqual([expect.objectContaining({ CondicionIVAReceptorId: 1, DocNro: 30712222227 })]);
    expect(equivalentCommands('fa')[0]).toMatch(/ --cliente acme( |$)/);
    expect((await emittedRecord(CAE))?.clienteId).toBe(client?.id);
    expect(client?.lastUsedAt).toBeDefined();
    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({ receiverName: 'ACME S.A.' });
  });

  it('"No, seguir a mano" pregunta la condición, como siempre, y no lo vincula', async () => {
    await seedClients(ACME);

    const session = approvingSession();

    await walk(
      [
        ...typedAcme,
        [ASKS_TO_USE, 'No, seguir a mano'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(session),
    );

    const command = equivalentCommands('fa')[0];

    expect(command).toMatch(/ --cuit 30712222227 /);
    expect(command).not.toContain('--cliente');
    expect(await emittedRecord(CAE)).toMatchObject({ receptorNumeroDocumento: '30712222227' });
    expect((await emittedRecord(CAE))?.clienteId).toBeUndefined();
    expect((await savedClient('acme'))?.lastUsedAt).toBeUndefined();
  });
});

describe('la base de clientes que no se puede leer (CLIENTES-1 PR 4, §5)', () => {
  it('avisa una sola vez, con qué hacer, y la factura sigue a mano', async () => {
    damageClientsBase();

    const requests = await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, 'Consumidor final'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        EDIT,
        [WHAT_TO_EDIT, ['Receptor']],
        [/A quién/, 'Consumidor final'],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );
    const written = screens.transcript() + errors;

    expect(occurrences(written, UNREADABLE_CLIENTS)).toBe(1);
    expect(stripAnsi(written)).toContain('--clientes');
    expect(
      receiverOptions()
        .flat()
        .some((name) => name.startsWith(SAVED_CLIENT)),
    ).toBe(false);
    expect(requests.at(-1)).toMatchObject({ DocTipo: 99 });
  });
});

/*
 * Lo que no cambia (diseño §2, "No aplica"): en Repetir y en las notas sobre una factura el receptor viene de ARCA. Con
 * un cliente guardado con el mismo CUIT que el receptor de la Factura A 3-8, no se ofrece la lista ni se pregunta si es
 * el cliente. Pasan hoy: fijan que la implementación no los toque.
 */
describe('Repetir y las notas sobre una factura no usan los clientes guardados (CLIENTES-1 PR 4)', () => {
  it('Repetir la Factura A 3-8 no ofrece el cliente ni pregunta si es él', async () => {
    await seedClients(ACME, COOP);

    const requests = await walk(
      [
        [/Qué comprobante querés repetir/, 'Factura A'],
        [/Cuál repetimos/, '00003-00000008'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Mismo monto/, 'Sí'],
        [/Período del servicio/, 'Este mes'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runRepeatFlow(approvingSession()),
    );

    expect(screens.asked.some((message) => /cliente/i.test(message))).toBe(false);
    expect(requests.at(-1)).toMatchObject({ DocNro: 30709965812 });
  });

  it('una nota de crédito sobre la Factura A 3-8 tampoco', async () => {
    await seedClients(ACME, COOP);

    const requests = await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura A'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura A/, '00003-00000008'],
        [/Total o parcial/, 'Anular el total'],
        [/Condición frente al IVA/, 'Responsable inscripto'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runNoteFlow(approvingSession(), 'credito'),
    );

    expect(screens.asked.some((message) => /cliente/i.test(message))).toBe(false);
    expect(requests.at(-1)).toMatchObject({ DocNro: 30709965812 });
  });
});

/** Revisión de #367: lo que el asistente arma con un cliente guardado se repite con el comando equivalente. */
describe('clientes guardados, revisión de #367', () => {
  // 2: `--cliente` y `--dni` son dos receptores, así que con el DNI del consumidor final el comando va expandido.
  it('un cliente sin documento con el DNI del consumidor final: el equivalente lleva el DNI y no --cliente', async () => {
    await seedClients(SIN_DOC);

    const session = approvingSession();
    const requests = await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Cliente Sin Documento'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, ['Datos del consumidor final']],
        [/Documento del consumidor final/, 'DNI'],
        [/DNI del consumidor final/, '30.123.456'],
        EMIT,
      ],
      invoice(session),
    );
    const command = equivalentCommands('fc').at(-1);

    expect(requests.at(-1)).toMatchObject({ DocNro: 30123456, DocTipo: 96 });
    expect(command).toMatch(/ --dni 30123456 /);
    expect(command).toMatch(/ --receptor-nombre 'Cliente Sin Documento' /);
    expect(command).not.toContain('--cliente');
    // Lo emitido no se repite con `--cliente`: no queda vinculado.
    expect((await emittedRecord(CAE))?.clienteId).toBeUndefined();
  });

  // 3: el nombre del receptor es la razón social o, sin ella, el nombre de fantasía, como con `--cliente`.
  it('un cliente con solo nombre de fantasía lo lleva como nombre del receptor, y el equivalente no lo repite', async () => {
    await seedClients(KIOSCO);
    await walk(
      [
        [/comprobante/, 'Factura C'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Kiosco Fantasía'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.000'],
        [/Agregamos/, []],
        EMIT,
      ],
      invoice(approvingSession()),
    );

    expect(vi.mocked(offerPdf).mock.calls[0]?.[1]).toMatchObject({ receiverName: 'Kiosco Fantasía' });
    expect(equivalentCommands('fc')[0]).toMatch(/ --cliente kiosco( |$)/);
    expect(equivalentCommands('fc')[0]).not.toContain('--receptor-nombre');
  });

  // 7: sobre una factura de otro sistema la nota lleva comprobante asociado, y `--cliente` no va con uno.
  it('una nota sobre una factura de otro sistema no ofrece "Cliente guardado…" ni pregunta si es el cliente', async () => {
    await seedClients(ACME, JUAN);

    const session = Object.assign(approvingSession(), {
      salesPoints: WSFE_POINT_3,
      arca: {
        electronicBillingService: {
          getSalesPoints: async () => ({
            resultGet: { ptoVenta: [{ bloqueado: 'N', emisionTipo: 'CAE', nro: 3 }] },
          }),
        },
      },
    });

    await walk(
      [
        [/Sobre qué comprobante/, 'Facturas'],
        [/Qué factura\?/, 'Factura C'],
        [/A qué la asociamos/, 'A una factura'],
        [/Sobre qué factura C/, 'Ingresar el número a mano'],
        [/Punto de venta/, '50'],
        [/^Número/, '99'],
        [/^Fecha de la factura C 00050-00000099/, '10/11/2026'],
        [/A quién va la nota/, 'Con DNI'],
        [/DNI del receptor/, '12345678'],
        [/concepto ajusta/, 'Servicios'],
        [/Monto de la nota de crédito/, '100'],
        [/Condición frente al IVA/, 'Consumidor final'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      () => runNoteFlow(session, 'credito'),
    );

    expect(
      receiverOptions()
        .flat()
        .some((name) => name.startsWith(SAVED_CLIENT)),
    ).toBe(false);
    expect(screens.asked.some((message) => /Es tu cliente/.test(message))).toBe(false);
  });

  // 8: sin documento va como consumidor final, que solo admite esa condición (`validateDocumentIdentity`), así que con
  // otra guardada `fb --cliente exento` no se emite: no se fuerza consumidor final, se dice por qué y vuelve a la lista.
  it('un cliente exento sin documento en una B: no se fuerza consumidor final, dice por qué y vuelve a la lista', async () => {
    await seedClients(EXENTO_SIN_DOC, SIN_DOC);

    const requests = await walk(
      [
        [/comprobante/, 'Factura B'],
        [/A quién/, SAVED_CLIENT],
        [CLIENT_LIST, 'Asociación Exenta'],
        [CLIENT_LIST, 'Cliente Sin Documento'],
        [/Qué estás facturando/, 'Servicios'],
        [/Monto total/, '1.210'],
        [/Agregamos/, []],
        NO_EMIT,
      ],
      invoice(approvingSession()),
    );

    expect(stripAnsi(screens.transcript())).toMatch(/Asociación Exenta\)? no tiene documento.*consumidor final/s);
    // El que sí va, con su condición guardada (consumidor final) y `--cliente`.
    expect(requests.at(-1)).toMatchObject({ CondicionIVAReceptorId: 5, DocTipo: 99 });
    expect(equivalentCommands('fb').at(-1)).toMatch(/ --cliente sin-doc( |$)/);
  });
});
